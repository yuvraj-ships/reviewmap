/**
 * A small Model Context Protocol server over stdio (newline-delimited JSON-RPC 2.0), so coding
 * agents can check their own changes before handing them over. No dependencies.
 */
import { createInterface } from 'node:readline';
import { analyze } from '../core/analyze.js';
import { RULES } from '../core/rules.js';
import { formatMarkdown } from './format.js';
import { changes, patchAt, repoRoot } from './git.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE, loadConfig, NO_CONFIG, type LoadedConfig } from '../core/config.js';
import { sinceReview } from '../core/interdiff.js';
import { runShip } from '../core/ship/index.js';
import { collectProject, formatShipForAgent } from './ship.js';
import { cheatPrompt, detectCheats } from '../core/cheat.js';

interface Request {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const INSTRUCTIONS =
  'Review Map ranks code changes by how carefully a person should review them, with plain reasons (removed auth checks, ' +
  'destructive migrations, disabled tests, secrets, swallowed errors and more). It is rule-based and fast. ' +
  'Call review_changes after you finish editing and before you hand work back. Fix what you can, and tell the user about the rest. ' +
  'Before you say a task is done, call check_my_work: it catches shortcuts like skipped tests, weakened assertions, silenced type errors and loosened CI, which the user will see as cheating. ' +
  'Before an app goes live (or when the user asks if it is safe), call check_launch: it finds leaked keys, open databases, unprotected API routes and unverified webhooks, with exact fix instructions.';

const TOOLS = [
  {
    name: 'review_changes',
    title: 'Review my changes',
    description:
      'Rank the changes in a git repository by review risk. By default compares the current branch (commits and uncommitted edits) with the default branch. Returns each risky file with what was found, why it matters and what to check.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Repository folder. Defaults to the folder the server was started in.' },
        base: { type: 'string', description: 'Branch, tag or commit to compare with. Defaults to the default branch.' },
        staged: { type: 'boolean', description: 'Only review staged changes.' },
        since: { type: 'string', description: 'Only what changed since this commit was reviewed (compares the patches, so rebases are fine).' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'review_diff',
    title: 'Review a diff',
    description: 'Rank a unified diff (git diff or .patch text) by review risk, with reasons and what to check.',
    inputSchema: {
      type: 'object',
      properties: { diff: { type: 'string', description: 'Unified diff text.' } },
      required: ['diff'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'check_launch',
    title: 'Launch check',
    description:
      'Check a whole project for the security mistakes that get apps hacked or billed: API keys in browser code or public env vars, committed .env files, Supabase tables without Row Level Security, open Firebase rules, API routes without a login check, unverified Stripe webhooks, AI calls from the browser, SQL injection and more. Returns each problem with exact fix instructions. Never returns secret values.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Project folder. Defaults to the folder the server was started in.' } },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'check_my_work',
    title: 'Did I cheat?',
    description:
      'Check your own uncommitted changes (or a branch) for shortcuts that make work look done without doing it: skipped or deleted tests, removed or weakened assertions, expected values edited to match the code, code that behaves differently under test, hard-coded answers, placeholders, @ts-ignore and eslint-disable, strict mode off, CI steps removed or set to ignore failures. Call it before you report a task as done, and undo anything it finds.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Repository folder. Defaults to the folder the server was started in.' },
        base: { type: 'string', description: 'Compare with this branch, tag or commit. Defaults to HEAD (only uncommitted changes).' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'list_rules',
    title: 'List rules',
    description: 'List every check Review Map runs, with its severity and why it matters.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

function text(s: string, isError = false) {
  return { content: [{ type: 'text', text: s }], isError };
}

function configAt(dir: string): LoadedConfig {
  const file = join(repoRoot(dir), CONFIG_FILE);
  return existsSync(file) ? loadConfig(readFileSync(file, 'utf8')) : NO_CONFIG;
}

function review(diff: string, label: string, config: LoadedConfig = NO_CONFIG) {
  const r = analyze(diff, config);
  if (!r.files.length) return text(`No changes found (${label}).`);
  return text(`Reviewed ${label}.\n\n` + formatMarkdown(r, { detail: true }));
}

function callTool(name: string, args: Record<string, unknown>, cwd: string) {
  try {
    switch (name) {
      case 'review_changes': {
        const c = changes({
          cwd: typeof args.path === 'string' && args.path ? args.path : cwd,
          base: typeof args.base === 'string' && args.base ? args.base : undefined,
          staged: args.staged === true,
        });
        const root = typeof args.path === 'string' && args.path ? args.path : cwd;
        const config = configAt(root);
        if (typeof args.since === 'string' && args.since) {
          const s = sinceReview(patchAt(root, args.since, typeof args.base === 'string' && args.base ? args.base : undefined), c.diff);
          if (!s.files.length) return text(`Nothing changed since ${args.since}: the changes are as they were then.`);
          return review(s.diff, `changes since ${args.since} (${s.files.length} files changed, ${s.unchanged.length} unchanged)`, config);
        }
        return review(c.diff, c.label, config);
      }
      case 'review_diff':
        if (typeof args.diff !== 'string') return text('Pass the diff text as "diff".', true);
        return review(args.diff, 'the diff');
      case 'check_launch':
        return text(formatShipForAgent(runShip(collectProject(typeof args.path === 'string' && args.path ? args.path : cwd))));
      case 'check_my_work': {
        const c = changes({ cwd: typeof args.path === 'string' && args.path ? args.path : cwd, base: typeof args.base === 'string' && args.base ? args.base : 'HEAD' });
        const r = detectCheats(c.diff, configAt(typeof args.path === 'string' && args.path ? args.path : cwd));
        if (!r.findings.length) return text(`No shortcuts found in ${c.label}. ${r.honest.join(' ')}`);
        return text(`${r.headline} (${c.label})

${r.findings.map((f) => `- [${f.severity}] ${f.title} at ${f.path}${f.line ? ':' + f.line : ''}: ${f.ask}`).join('\n')}

Undo these and fix the real problem. If one is truly intended, explain it to the user.`);
      }
      case 'list_rules':
        return text(RULES.map((r) => `- ${r.id} (${r.category}, severity ${r.severity}): ${r.title}. ${r.why}`).join('\n'));
      default:
        return undefined;
    }
  } catch (err) {
    return text(err instanceof Error ? err.message : String(err), true);
  }
}

/** Handle one JSON-RPC message. Returns the response, or undefined for notifications. */
export function handle(msg: Request, version: string, cwd = process.cwd()): object | undefined {
  const reply = (result: object) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  const isNotification = msg.id === undefined;

  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '2025-06-18',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'reviewmap', title: 'Review Map', version },
        instructions: INSTRUCTIONS,
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const result = callTool(name, (msg.params?.arguments as Record<string, unknown>) ?? {}, cwd);
      return result ? reply(result) : fail(-32602, `Unknown tool: ${name}`);
    }
    default:
      return isNotification ? undefined : fail(-32601, `Method not found: ${msg.method}`);
  }
}

export function serve(version: string): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (o: object) => process.stdout.write(JSON.stringify(o) + '\n');
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg: Request;
    try {
      msg = JSON.parse(line) as Request;
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    const res = handle(msg, version);
    if (res) send(res);
  });
  process.stderr.write(`reviewmap MCP server ${version} ready on stdio\n`);
}
