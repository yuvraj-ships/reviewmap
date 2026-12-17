/**
 * What your AI coding agent can break. Claude Code, Cursor, Codex, Copilot and the rest act with
 * whatever the project hands them: database tools, cloud and payment tokens, "run anything without
 * asking" settings and the live keys in your local .env. A rule in a prompt doesn't stop an agent
 * that guesses wrong (agents have deleted live databases, and the backups next to them, in seconds);
 * settings do. This check reads those settings and says in plain words what the agent could destroy.
 * Token values are never shown.
 */
import type { Check, Ctx, Scanned } from './checks.js';
import { isEnvFile, isEnvTemplate } from './project.js';
import type { ShipFinding, ShipSeverity } from './types.js';

const code = (p: string) => `\`${p}\``;
const at = (p: string, line?: number) => `${code(p)}${line ? ` (line ${line})` : ''}`;

/** Files that show a coding agent works in this project. */
const AGENT_SIGN = /(^|\/)(\.claude\/|CLAUDE\.md$|AGENTS\.md$|GEMINI\.md$|\.cursor\/|\.cursorrules$|\.windsurfrules$|\.windsurf\/|\.codex\/|\.clinerules|\.roo\/|\.mcp\.json$|\.vscode\/mcp\.json$|\.github\/copilot-instructions\.md$)/;
/** Files that list the tools (MCP servers) an agent can use. */
const MCP_FILE = /(^|\/)(\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/mcp\.json|\.windsurf\/mcp_config\.json|\.roo\/mcp\.json|claude_desktop_config\.json|mcp\.json)$/;
const CODEX_FILE = /(^|\/)\.codex\/config\.toml$/;
const CLAUDE_SETTINGS = /(^|\/)\.claude\/settings(\.local)?\.json$/;
const SEATBELT = /reviewmap(@[\w.-]+)?\s+seatbelt/;
const DB_URL = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?):\/\/[^\s'"`]+/i;

interface Server {
  name: string;
  file: Scanned;
  line?: number;
  /** Command, arguments and URL in one string, with ${VAR} filled in from the local .env files. */
  text: string;
  /** Values of the server's env and headers, filled in the same way. */
  values: string[];
}

/** Parse JSON with comments and trailing commas (VS Code and Cursor allow both). */
function parseJsonc(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    try {
      const plain = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s: string | undefined) => s ?? '').replace(/,(\s*[}\]])/g, '$1');
      return JSON.parse(plain);
    } catch {
      return undefined;
    }
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : isObj(v) ? Object.values(v).flatMap(strings) : []);

/** KEY=value from every real (not example) .env file. */
function localEnv(c: Ctx): { vars: Map<string, string>; files: Scanned[] } {
  const vars = new Map<string, string>();
  const files = c.files.filter((f) => isEnvFile(f.path) && !isEnvTemplate(f.path));
  for (const f of files) {
    for (const l of f.lines) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*)$/.exec(l);
      if (m && m[2]!.trim() && !vars.has(m[1]!)) vars.set(m[1]!, m[2]!.trim().replace(/^(['"])(.*)\1$/, '$2'));
    }
  }
  return { vars, files };
}

const fill = (s: string, vars: Map<string, string>) => s.replace(/\$\{(?:env:)?([A-Za-z_]\w*)\}|\$([A-Z_][A-Z0-9_]*)/g, (all, a?: string, b?: string) => vars.get((a ?? b)!) ?? all);

function serversIn(c: Ctx, vars: Map<string, string>): Server[] {
  const out: Server[] = [];
  const lineOf = (f: Scanned, name: string) => {
    const i = f.lines.findIndex((l) => l.includes(`"${name}"`) || l.includes(`.${name}]`) || l.includes(`."${name}"]`));
    return i < 0 ? undefined : i + 1;
  };
  for (const f of c.files) {
    if (MCP_FILE.test(f.path)) {
      const data = parseJsonc(f.text);
      if (!isObj(data)) continue;
      const lists = [data.mcpServers, data.servers, isObj(data.mcp) ? data.mcp.servers : undefined].filter(isObj);
      for (const list of lists) {
        for (const [name, s] of Object.entries(list)) {
          if (!isObj(s)) continue;
          const text = fill([s.command, ...strings(s.args), s.url, s.serverUrl].filter((x) => typeof x === 'string').join(' '), vars);
          out.push({ name, file: f, line: lineOf(f, name), text, values: [...strings(s.env), ...strings(s.headers)].map((v) => fill(v, vars)) });
        }
      }
    } else if (CODEX_FILE.test(f.path)) {
      // [mcp_servers.name] with command = "...", args = [...], url = "..."; [mcp_servers.name.env] KEY = "...".
      let cur: Server | undefined;
      f.lines.forEach((l, i) => {
        const head = /^\s*\[mcp_servers\.("?)([\w-]+)\1(\.(env|http_headers))?\]/.exec(l);
        if (head) {
          if (!head[3]) {
            cur = { name: head[2]!, file: f, line: i + 1, text: '', values: [] };
            out.push(cur);
          }
          return;
        }
        if (/^\s*\[/.test(l)) {
          cur = undefined;
          return;
        }
        if (!cur) return;
        const kv = /^\s*([\w-]+)\s*=\s*(.+)$/.exec(l);
        if (!kv) return;
        const vals = [...kv[2]!.matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'/g)].map((m) => fill(m[1] ?? m[2] ?? '', vars));
        if (['command', 'args', 'url'].includes(kv[1]!)) cur.text += ' ' + vals.join(' ');
        else cur.values.push(...vals);
      });
    }
  }
  return out;
}

/** Whether a database address points at a real server (not this computer or a local Docker container). */
function remoteDb(url: string): boolean | undefined {
  const m = /:\/\/(?:[^@/\s]*@)?([^/:?\s]+)/.exec(url);
  if (!m) return undefined;
  const host = m[1]!.toLowerCase();
  if (/^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|host\.docker\.internal|db|database|postgres|mysql|mongo|mongodb|supabase_db\w*)$/.test(host)) return false;
  if (host.startsWith('$')) return undefined;
  return true;
}

interface Tool {
  id: string;
  name: string;
  test: RegExp;
  /** The server is set up so it can only read. */
  readOnly?: RegExp;
  /** What the agent can do with it, finishing "Your agent can ...". */
  can: string;
  /** The same, short, for the title. */
  short: string;
  severity: ShipSeverity;
  /** How to make it safe. */
  safer: string;
  /** Uses a database address, so a local one is fine. */
  db?: boolean;
}

const TOOLS: Tool[] = [
  {
    id: 'supabase',
    short: 'change or delete your Supabase data',
    name: 'Supabase',
    test: /mcp-server-supabase|mcp\.supabase\.com/i,
    readOnly: /--read-only\b|read_only=true/i,
    can: 'change or delete the data in your Supabase database and change its settings',
    severity: 'high',
    safer: 'Add --read-only to the Supabase MCP server (or ?read_only=true to its URL), and point it at a development project or branch with --project-ref, not your live one.',
  },
  {
    id: 'neon',
    short: 'delete your Neon databases',
    name: 'Neon',
    test: /mcp-server-neon|mcp\.neon\.tech/i,
    can: 'run any SQL on your Neon databases and delete whole databases and branches',
    severity: 'high',
    safer: 'Use a Neon API key that only reaches a development project, and keep the live project out of the agent’s reach.',
  },
  {
    id: 'postgres',
    short: 'change or delete your database',
    name: 'database',
    test: /postgres-mcp|mcp-server-postgres|mongodb-mcp-server|mcp-server-mongo|pg-mcp-server|@planetscale\/mcp|mcp-server-turso/i,
    readOnly: /--access-mode[= ]restricted|--read-?only\b|readonly=true|READ_ONLY=(true|1)|MDB_MCP_READ_ONLY=(true|1)/i,
    can: 'change or delete rows and drop tables in that database',
    severity: 'high',
    safer: 'Give the database tool a read-only database user or its read-only mode (for example --access-mode=restricted or --readOnly), and connect it to a local or development database, not the live one.',
    db: true,
  },
  {
    id: 'railway',
    short: 'delete your Railway databases and services',
    name: 'Railway',
    test: /@railway\/mcp|railway-mcp|mcp\.railway\.(app|com)/i,
    can: 'delete services, databases and volumes on Railway, which is how one agent erased a company’s database and its backups in 9 seconds',
    severity: 'medium',
    safer: 'Remove the Railway tool when you’re not using it, or give it a token for a staging project only. Keep backups somewhere the token can’t reach.',
  },
  {
    id: 'vercel',
    short: 'change your live Vercel deployments',
    name: 'Vercel',
    test: /mcp\.vercel\.com|vercel-mcp|@vercel\/mcp/i,
    can: 'change your deployments, domains and environment variables on Vercel',
    severity: 'medium',
    safer: 'Remove the Vercel tool when you’re not using it, or use a token scoped to one non-production team.',
  },
  {
    id: 'cloud',
    short: 'change or delete your cloud resources',
    name: 'cloud',
    test: /mcp\.cloudflare\.com|@cloudflare\/mcp|awslabs\.|aws-mcp|mcp-server-aws|@google-cloud\/mcp|gcloud-mcp|render-mcp|mcp\.render\.com|fly-mcp|flyctl\s+mcp|@digitalocean\/mcp|firebase-tools.*mcp|firebase\s+(experimental:)?mcp/i,
    can: 'change or delete cloud resources (servers, storage, databases) on that account',
    severity: 'medium',
    safer: 'Use credentials that only reach a test project or are read-only, and remove the tool when you’re not using it.',
  },
  {
    id: 'stripe',
    short: 'refund and create Stripe payments',
    name: 'Stripe',
    test: /@stripe\/mcp|mcp\.stripe\.com|stripe-mcp/i,
    can: 'refund payments, cancel subscriptions and create charges',
    severity: 'medium',
    safer: 'Give the Stripe tool a test-mode key (sk_test_) or a restricted key with only the read permissions it needs.',
  },
];

const LIVE_STRIPE = /\b[sr]k_live_[A-Za-z0-9]{8,}/;
const TEST_STRIPE = /\b[sr]k_test_[A-Za-z0-9]{8,}/;

const RUN_ANYTHING = 'Your coding agent can run any command without asking you';

export const agent: Check = {
  id: 'agent',
  name: 'What your AI agent can break',
  passed: 'Your coding agent has no write access to live databases, cloud or payments, and still asks before running commands.',
  applies: (c) => c.files.some((f) => AGENT_SIGN.test(f.path)),
  run(c) {
    const out: ShipFinding[] = [];
    const { vars, files: envFiles } = localEnv(c);
    const remoteEnvDb = [...vars].find(([k, v]) => DB_URL.test(v) && remoteDb(v) === true && /DATABASE|DB_|POSTGRES|MONGO|MYSQL|DIRECT_URL/i.test(k));

    // ---- tools (MCP servers) with write access to live things
    for (const s of serversIn(c, vars)) {
      const all = [s.text, ...s.values].join(' ');
      const tool = TOOLS.find((t) => t.test.test(all));
      if (!tool) {
        if (/@modelcontextprotocol\/server-postgres/.test(all)) c.fine.push({ title: `${s.name}: read-only database tool`, text: `The official Postgres MCP server in ${code(s.file.path)} only runs read-only queries, so the agent can look at data but not change it.` });
        continue;
      }
      if (tool.readOnly?.test(all)) {
        c.fine.push({ title: `${s.name}: read-only`, text: `The ${tool.name} tool in ${code(s.file.path)} is set to read-only, so your agent can look but not change anything.` });
        continue;
      }
      let sev = tool.severity;
      let can = tool.can;
      let short = tool.short;
      let extra = '';
      if (tool.db) {
        const url = DB_URL.exec(all)?.[0];
        const remote = url ? remoteDb(url) : undefined;
        if (remote === false) {
          c.fine.push({ title: `${s.name}: local database`, text: `The database tool in ${code(s.file.path)} points at a database on your own computer, which is the safe way to let an agent work with data.` });
          continue;
        }
        if (remote === undefined) extra = ' We couldn’t see which database it connects to; this matters if it’s your live one.';
      }
      if (tool.id === 'stripe') {
        if (TEST_STRIPE.test(all) && !LIVE_STRIPE.test(all)) {
          c.fine.push({ title: `${s.name}: Stripe test mode`, text: `The Stripe tool in ${code(s.file.path)} uses a test key, so nothing it does touches real money.` });
          continue;
        }
        if (LIVE_STRIPE.test(all)) {
          sev = 'high';
          can = 'refund real payments, cancel real subscriptions and create real charges, because it has a live key';
          short = 'move real money in Stripe';
        }
      }
      out.push({
        check: 'agent',
        severity: sev,
        title: `Your coding agent can ${short} (MCP server “${s.name}”)`,
        what: `${at(s.file.path, s.line)} gives your coding agent the ${tool.name} tool with full access, so it can ${can}. Agents follow instructions most of the time, not all of the time: one wrong guess and it can’t be undone.${extra}`,
        fix: [tool.safer, 'Turn on the agent seatbelt (npx reviewmap seatbelt --install) so commands that can’t be undone are stopped before they run.', 'Make sure you have a recent backup that this tool can’t delete.'],
        prompt: `${at(s.file.path, s.line)} gives my coding agent the ${tool.name} MCP server "${s.name}" with full access, so it could ${can}. Please change that entry so it is safe: ${tool.safer} Don't remove the server unless there's no safe setting, and never print token values. Tell me what you changed and anything I need to do in the ${tool.name} dashboard myself.`,
        path: s.file.path,
        line: s.line,
        confidence: tool.db && extra ? 'maybe' : 'likely',
      });
    }

    // ---- permission settings: "run anything without asking"
    let seatbelt = false;
    let readsEnvBlocked = false;
    for (const f of c.files) {
      if (CLAUDE_SETTINGS.test(f.path)) {
        if (SEATBELT.test(f.text)) seatbelt = true;
        const data = parseJsonc(f.text);
        const perms = isObj(data) && isObj(data.permissions) ? data.permissions : undefined;
        if (!perms) continue;
        const deny = strings(perms.deny);
        if (deny.some((d) => /^Read\(.*\.env/.test(d))) readsEnvBlocked = true;
        const bypass = perms.defaultMode === 'bypassPermissions';
        const anyBash = strings(perms.allow).find((a) => /^(Bash|PowerShell)(\((\*|:\*|\*:\*)?\))?$/.test(a.trim()));
        if (bypass || anyBash) {
          const line = f.lines.findIndex((l) => (bypass ? /bypassPermissions/ : /"(Bash|PowerShell)(\([*:]*\))?"/).test(l)) + 1 || undefined;
          out.push(runAnything(f, line, bypass ? '"defaultMode": "bypassPermissions" turns off every permission question' : `"${anyBash}" in the allow list lets every shell command through`));
        }
      } else if (CODEX_FILE.test(f.path)) {
        if (/^\s*approval_policy\s*=\s*"never"/m.test(f.text) && /^\s*sandbox_mode\s*=\s*"danger-full-access"/m.test(f.text)) {
          out.push(runAnything(f, f.lines.findIndex((l) => /approval_policy/.test(l)) + 1 || undefined, 'approval_policy = "never" with sandbox_mode = "danger-full-access" lets Codex run anything, anywhere on your computer, without asking'));
        }
      } else if (/(^|\/)package\.json$/.test(f.path) || /\.(sh|bash|zsh|ps1)$/.test(f.path) || /(^|\/)Makefile$/.test(f.path)) {
        const i = f.lines.findIndex((l) => /--dangerously-skip-permissions|--dangerously-bypass-approvals-and-sandbox|\bcodex\b.*--yolo\b/.test(l));
        if (i >= 0) out.push(runAnything(f, i + 1, 'this script starts the agent with its permission questions switched off'));
      }
    }

    // ---- live keys the agent can read in your local .env
    const live: string[] = [];
    if (remoteEnvDb) live.push(`${remoteEnvDb[0]} (a database on a real server, probably your live one)`);
    for (const [k, v] of vars) {
      if (LIVE_STRIPE.test(v)) live.push(`${k} (live Stripe payments)`);
      else if (/SERVICE_ROLE/i.test(k) && v.length > 20) live.push(`${k} (full access to your Supabase data, skipping every rule)`);
    }
    const uncommitted = envFiles.filter((f) => f.tracked !== true && c.project.source !== 'github');
    if (live.length && uncommitted.length && !readsEnvBlocked) {
      const f = uncommitted[0]!;
      out.push({
        check: 'agent',
        severity: 'medium',
        title: 'Your coding agent can read your live keys',
        what: `Your local ${code(f.path)} has ${live.slice(0, 4).join(', ')}${live.length > 4 ? ` and ${live.length - 4} more` : ''}. Your coding agent reads this file like any other, so a wrong guess (a “cleanup”, a test run, a migration) happens on your real data and real money.`,
        fix: [
          'Use a separate development database (or a Supabase branch) and Stripe test keys (sk_test_) in your local .env.',
          'Keep the live keys only in your hosting dashboard (Vercel, Netlify, Railway…), where the live site reads them.',
          'Or, in Claude Code, stop the agent reading the file: add "Read(./.env*)" to permissions.deny in .claude/settings.json.',
        ],
        prompt: `My local ${code(f.path)} holds live keys (${live.map((l) => l.split(' ')[0]).join(', ')}), so my coding agent works against my real database and payments. Please help me set up a safe local setup: create a .env.development (or update .env.example) that uses a local or development database and Stripe test keys, make the app load it for local development, and add "Read(./.env*)" and "Read(./.env.*)" to permissions.deny in .claude/settings.json. Don't print or copy any key values; I'll move the live keys to my hosting dashboard myself.`,
        path: f.path,
        confidence: 'likely',
      });
    }

    // ---- scripts that wipe the database the .env points at
    if (remoteEnvDb) {
      for (const f of c.files) {
        if (!/(^|\/)package\.json$/.test(f.path)) continue;
        const i = f.lines.findIndex((l) => /prisma\s+migrate\s+reset|--accept-data-loss|--force-reset|supabase\s+db\s+reset\s+--linked|drizzle-kit\s+drop|DROP\s+(TABLE|DATABASE|SCHEMA)\b|TRUNCATE\s+\w/i.test(l));
        if (i < 0) continue;
        const script = /"([^"]+)"\s*:/.exec(f.lines[i]!)?.[1];
        out.push({
          check: 'agent',
          severity: 'medium',
          title: `${script ? `npm run ${script}` : 'A script'} wipes the database your .env points at`,
          what: `${at(f.path, i + 1)} deletes or resets a database, and your local ${code(remoteEnvDb[0])} points at a real server, probably your live database. Agents run scripts like this to “fix” a failing migration, and you or the agent may not notice which database it hits.`,
          fix: ['Point your local DATABASE_URL at a local or development database.', 'Keep reset scripts for that local database only, and take a backup before any migration on the live one.'],
          prompt: `${at(f.path, i + 1)} has a script that resets or deletes the database, and my local ${remoteEnvDb[0]} points at my live database. Please make this safe: have the script refuse to run unless the database host is localhost (or an explicit ALLOW_DB_RESET=1 is set), and set up a local development database for everyday work. Don't run the script.`,
          path: f.path,
          line: i + 1,
          confidence: 'likely',
        });
      }
    }

    // ---- the seatbelt
    const claude = c.files.some((f) => /(^|\/)(\.claude\/|CLAUDE\.md$)/.test(f.path));
    if (seatbelt) c.fine.push({ title: 'Agent seatbelt is on', text: 'Claude Code checks every command against the Review Map seatbelt, so commands that can’t be undone are stopped before they run.' });
    else if (claude) {
      out.push({
        check: 'agent',
        severity: 'low',
        title: 'Claude Code runs without a seatbelt',
        what: 'Nothing stops Claude Code from running a command that can’t be undone (deleting a folder, dropping a table, a force push) when it guesses wrong. Instructions in CLAUDE.md help, but agents don’t always follow them.',
        fix: ['Run npx reviewmap seatbelt --install in the project. It adds a hook that stops those commands, explains why, and lets everything else through.'],
        prompt: 'Please run `npx -y reviewmap seatbelt --install` in this project and commit the change to .claude/settings.json, so destructive commands are stopped before they run.',
        confidence: 'sure',
      });
    }

    if (out.some((f) => f.severity !== 'low') || remoteEnvDb) {
      c.manual.push({
        title: 'Keep a backup your agent can’t delete',
        text: 'Turn on daily backups (Supabase: Database → Backups; Neon, Railway and others have the same). Keep at least one copy somewhere your agent’s tokens can’t reach, because backups stored with the data can be deleted along with it. Then try a restore once, so you know it works.',
      });
    }
    return out;
  },
};

function runAnything(f: Scanned, line: number | undefined, how: string): ShipFinding {
  return {
    check: 'agent',
    severity: 'high',
    title: RUN_ANYTHING,
    what: `In ${at(f.path, line)}, ${how}. Your coding agent can delete files, wipe a database or push to production without stopping to ask, and it will sometimes guess wrong.`,
    fix: [
      'Turn the permission questions back on, and allow only the specific commands you trust (for example "Bash(npm test:*)").',
      'If you want the agent to work alone, run it in a container or a fresh copy of the project, with no live keys.',
      'Turn on the agent seatbelt (npx reviewmap seatbelt --install). It stops commands that can’t be undone even when everything else is allowed.',
    ],
    prompt: `In ${at(f.path, line)}, ${how}. Please change it so my coding agent asks before running commands again, and allow only these safe, specific commands: running tests, the linter, the type checker and the dev server. Keep everything else in the file as it is.`,
    path: f.path,
    line,
    confidence: 'sure',
  };
}
