import { describe, expect, it } from 'vitest';
import { runShip, type Project, type ProjectFile } from '../src/core/ship/index.js';
import { wanted } from '../src/core/ship/project.js';

// Key- and password-shaped values are assembled at runtime so no literal sits in the repo.
const rnd = (n: number, seed = 5) => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = seed;
  return Array.from({ length: n }, () => abc[(s = (s * 48271) % 2147483647) % abc.length]).join('');
};
const LIVE = ['sk', 'live', rnd(32)].join('_');
const TEST = ['sk', 'test', rnd(32, 7)].join('_');
const PASS = rnd(16, 11);
const REMOTE_DB = `postgresql://postgres:${PASS}@db.abcdefgh.supabase.co:5432/postgres`;
const LOCAL_DB = `postgresql://postgres:${PASS}@localhost:5432/app`;

const project = (files: ProjectFile[], extra: Partial<Project> = {}): Project => ({ name: 't', files, gitKnown: false, source: 'folder', ...extra });
const mcp = (servers: Record<string, unknown>, path = '.mcp.json') => ({ path, text: JSON.stringify({ mcpServers: servers }, null, 2) });
const agentFindings = (p: Project) => runShip(p).findings.filter((f) => f.check === 'agent');
const titles = (p: Project) => agentFindings(p).map((f) => `${f.severity}: ${f.title}`);

describe('what your AI agent can break', () => {
  it('stays quiet when no coding agent is set up', () => {
    const r = runShip(project([{ path: '.env', text: `DATABASE_URL=${REMOTE_DB}` }, { path: 'package.json', text: '{"scripts":{"reset":"prisma migrate reset"}}' }]));
    expect(r.checks.find((c) => c.id === 'agent')?.status).toBe('skip');
  });

  it('flags a Supabase MCP server with full access, and accepts read-only', () => {
    const full = mcp({ supabase: { command: 'npx', args: ['-y', '@supabase/mcp-server-supabase@latest', '--project-ref=abc'] } });
    const f = agentFindings(project([full]));
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('high');
    expect(f[0]!.title).toMatch(/change or delete your Supabase data/);
    expect(f[0]!.line).toBeGreaterThan(1);
    expect(f[0]!.prompt).toMatch(/--read-only/);

    const ro = mcp({ supabase: { command: 'npx', args: ['-y', '@supabase/mcp-server-supabase@latest', '--read-only'] } });
    const r = runShip(project([ro]));
    expect(r.findings.filter((x) => x.check === 'agent')).toEqual([]);
    expect(r.fine.some((n) => /read-only/.test(n.title))).toBe(true);

    const hosted = mcp({ supabase: { url: 'https://mcp.supabase.com/mcp?read_only=true' } }, '.cursor/mcp.json');
    expect(agentFindings(project([hosted]))).toEqual([]);
  });

  it('only flags a database tool when it may reach a real server', () => {
    const remote = mcp({ db: { command: 'uvx', args: ['postgres-mcp', '--access-mode=unrestricted'], env: { DATABASE_URI: REMOTE_DB } } });
    expect(titles(project([remote]))).toEqual(['high: Your coding agent can change or delete your database (MCP server “db”)']);

    const local = mcp({ db: { command: 'uvx', args: ['postgres-mcp', '--access-mode=unrestricted'], env: { DATABASE_URI: LOCAL_DB } } });
    expect(agentFindings(project([local]))).toEqual([]);

    const restricted = mcp({ db: { command: 'uvx', args: ['postgres-mcp', '--access-mode=restricted'], env: { DATABASE_URI: REMOTE_DB } } });
    expect(agentFindings(project([restricted]))).toEqual([]);

    // ${VAR} is filled in from the local .env, so we know where it points.
    const viaEnv = mcp({ db: { command: 'uvx', args: ['postgres-mcp'], env: { DATABASE_URI: '${DATABASE_URL}' } } });
    expect(agentFindings(project([viaEnv, { path: '.env', text: `DATABASE_URL=${LOCAL_DB}` }]))).toEqual([]);
    const unknown = agentFindings(project([viaEnv]));
    expect(unknown).toHaveLength(1);
    expect(unknown[0]!.confidence).toBe('maybe');

    // The official Postgres server only reads.
    const official = mcp({ pg: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-postgres', REMOTE_DB] } });
    expect(agentFindings(project([official]))).toEqual([]);
  });

  it('treats a live Stripe key as real money and a test key as fine', () => {
    const live = mcp({ stripe: { command: 'npx', args: ['-y', '@stripe/mcp', '--tools=all'], env: { STRIPE_SECRET_KEY: LIVE } } });
    const f = agentFindings(project([live]));
    expect(f[0]!.severity).toBe('high');
    expect(f[0]!.title).toMatch(/real money/);
    expect(JSON.stringify(f)).not.toContain(LIVE);

    const test = mcp({ stripe: { command: 'npx', args: ['-y', '@stripe/mcp', `--api-key=${TEST}`] } });
    expect(agentFindings(project([test]))).toEqual([]);
  });

  it('reads VS Code (servers, comments) and Codex config files', () => {
    expect(wanted('.vscode/mcp.json')).toBe('read');
    expect(wanted('.vscode/x.ts')).not.toBe('skip');
    expect(wanted('.vscode/settings.json')).toBe('skip');
    expect(wanted('node_modules/x/.vscode/mcp.json')).toBe('skip');

    const vscode = { path: '.vscode/mcp.json', text: '{\n  // tools\n  "servers": {\n    "railway": { "command": "npx", "args": ["-y", "@railway/mcp-server"] },\n  }\n}' };
    expect(titles(project([vscode]))).toEqual(['medium: Your coding agent can delete your Railway databases and services (MCP server “railway”)']);

    const codex = { path: '.codex/config.toml', text: '[mcp_servers.neon]\ncommand = "npx"\nargs = ["-y", "@neondatabase/mcp-server-neon", "start"]\n\n[mcp_servers.neon.env]\nNEON_API_KEY = "x"\n' };
    const f = agentFindings(project([codex]));
    expect(f.map((x) => x.title)).toEqual(['Your coding agent can delete your Neon databases (MCP server “neon”)']);
    expect(f[0]!.line).toBe(1);
  });

  it('flags “run anything without asking” in Claude Code, Codex and scripts', () => {
    const bypass = { path: '.claude/settings.json', text: JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }, null, 2) };
    expect(titles(project([bypass]))).toContain('high: Your coding agent can run any command without asking you');

    const allowAll = { path: '.claude/settings.local.json', text: JSON.stringify({ permissions: { allow: ['Bash(*)'] } }) };
    expect(titles(project([allowAll]))).toContain('high: Your coding agent can run any command without asking you');

    const specific = { path: '.claude/settings.json', text: JSON.stringify({ permissions: { allow: ['Bash(npm test:*)', 'Bash(git status)'] } }) };
    expect(titles(project([specific]))).not.toContain('high: Your coding agent can run any command without asking you');

    const codex = { path: '.codex/config.toml', text: 'approval_policy = "never"\nsandbox_mode = "danger-full-access"\n' };
    expect(titles(project([codex]))).toEqual(['high: Your coding agent can run any command without asking you']);

    const script = { path: 'package.json', text: '{\n  "scripts": {\n    "agent": "claude --dangerously-skip-permissions"\n  }\n}' };
    const f = agentFindings(project([script, { path: 'CLAUDE.md', text: '# notes' }]));
    expect(f.find((x) => /run any command/.test(x.title))?.line).toBe(3);
  });

  it('notices the seatbelt, and suggests it to Claude Code users without one', () => {
    const none = titles(project([{ path: 'CLAUDE.md', text: '# notes' }]));
    expect(none).toEqual(['low: Claude Code runs without a seatbelt']);

    const on = { path: '.claude/settings.json', text: JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'npx -y reviewmap seatbelt' }] }] } }) };
    const r = runShip(project([on]));
    expect(r.findings.filter((x) => x.check === 'agent')).toEqual([]);
    expect(r.fine.some((n) => n.title === 'Agent seatbelt is on')).toBe(true);
    expect(r.checks.find((c) => c.id === 'agent')?.status).toBe('pass');
  });

  it('warns that the agent can read live keys in the local .env, never showing them', () => {
    const env = { path: '.env.local', text: `DATABASE_URL=${REMOTE_DB}\nSTRIPE_SECRET_KEY=${LIVE}\nNEXT_PUBLIC_SITE=x` };
    const f = agentFindings(project([env, { path: 'AGENTS.md', text: '# rules' }]));
    const keys = f.find((x) => x.title === 'Your coding agent can read your live keys')!;
    expect(keys.severity).toBe('medium');
    expect(keys.what).toMatch(/DATABASE_URL .*STRIPE_SECRET_KEY/);
    expect(JSON.stringify(f)).not.toContain(PASS);
    expect(JSON.stringify(f)).not.toContain(LIVE);

    // Local database and test keys: nothing to say.
    const safe = { path: '.env.local', text: `DATABASE_URL=${LOCAL_DB}\nSTRIPE_SECRET_KEY=${TEST}` };
    expect(agentFindings(project([safe, { path: 'AGENTS.md', text: '# rules' }]))).toEqual([]);

    // Claude Code told not to read .env files.
    const deny = { path: '.claude/settings.json', text: JSON.stringify({ permissions: { deny: ['Read(./.env*)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'npx -y reviewmap seatbelt' }] }] } }) };
    expect(agentFindings(project([env, deny]))).toEqual([]);

    // A committed .env is the .env check's job, not this one's.
    const committed = { ...env, tracked: true };
    expect(agentFindings(project([committed, { path: 'AGENTS.md', text: '#' }], { gitKnown: true })).map((x) => x.title)).not.toContain('Your coding agent can read your live keys');
  });

  it('flags reset scripts only when the .env points at a real server', () => {
    const pkg = { path: 'package.json', text: '{\n  "scripts": {\n    "db:reset": "prisma migrate reset --force"\n  }\n}' };
    const sign = { path: 'AGENTS.md', text: '#' };
    const f = agentFindings(project([pkg, sign, { path: '.env', text: `DATABASE_URL=${REMOTE_DB}` }]));
    const reset = f.find((x) => /wipes the database/.test(x.title))!;
    expect(reset.title).toBe('npm run db:reset wipes the database your .env points at');
    expect(reset.line).toBe(3);
    expect(agentFindings(project([pkg, sign, { path: '.env', text: `DATABASE_URL=${LOCAL_DB}` }]))).toEqual([]);
  });

  it('adds the backup reminder when something risky is found', () => {
    const r = runShip(project([mcp({ railway: { command: 'npx', args: ['@railway/mcp-server'] } })]));
    expect(r.manual.some((n) => /backup your agent can’t delete/.test(n.title))).toBe(true);
  });
});
