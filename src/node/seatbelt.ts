/**
 * The agent seatbelt as a Claude Code hook, plus "Did the AI cheat?" output for the terminal.
 *
 *   PreToolUse  → block dangerous shell commands and risky file writes (exit 2 tells the agent why)
 *   Stop        → before the agent says it's done, check its changes for cheating
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { CHEAT_LABEL, CHEAT_SEVERITY_ORDER, cheatPrompt, detectCheats, type CheatReport, type CheatSeverity } from '../core/cheat.js';
import { checkCommand, checkWrite } from '../core/seatbelt.js';
import { SITE } from '../core/summary.js';
import { changes } from './git.js';
import { paint, wrap } from './ship.js';

export interface HookResult {
  code: number;
  stderr?: string;
  stdout?: string;
}

interface HookInput {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  cwd?: string;
  stop_hook_active?: boolean;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** git check-ignore: true if ignored, false if not, undefined outside a repo. */
function gitIgnores(file: string, cwd: string): boolean | undefined {
  try {
    execFileSync('git', ['check-ignore', '-q', '--no-index', file], { cwd, stdio: 'ignore' });
    return true;
  } catch (err) {
    return (err as { status?: number }).status === 1 ? false : undefined;
  }
}

export function runHook(raw: string, fallbackCwd = process.cwd()): HookResult {
  let input: HookInput;
  try {
    input = JSON.parse(raw) as HookInput;
  } catch {
    return { code: 0 }; // Not hook input: never block on our own mistake.
  }
  const cwd = input.cwd || fallbackCwd;
  const event = input.hook_event_name ?? '';
  const tool = input.tool_name ?? '';
  const ti = input.tool_input ?? {};

  if (event === 'PreToolUse' || (!event && tool)) {
    if (/^(Bash|PowerShell|shell|run_shell_command)$/i.test(tool)) {
      const stop = checkCommand(str(ti.command));
      return stop ? { code: 2, stderr: stop.reason } : { code: 0 };
    }
    if (/^(Write|Edit|MultiEdit|NotebookEdit|write_file|replace)$/i.test(tool)) {
      const path = str(ti.file_path) || str(ti.notebook_path) || str(ti.path);
      if (!path) return { code: 0 };
      const edits = Array.isArray(ti.edits) ? (ti.edits as { new_string?: unknown }[]).map((e) => str(e.new_string)).join('\n') : '';
      const content = [str(ti.content), str(ti.new_string), str(ti.new_source), edits].join('\n');
      const abs = isAbsolute(path) ? path : resolve(cwd, path);
      const isEnv = /(^|[\\/])\.env(\.[\w.-]+)?$/.test(path) && !/\.env\.(example|sample|template|defaults?|dist)$/i.test(path);
      const stop = checkWrite(path, content, isEnv ? gitIgnores(abs, dirname(abs)) : undefined);
      return stop ? { code: 2, stderr: stop.reason } : { code: 0 };
    }
    return { code: 0 };
  }

  if (event === 'Stop' || event === 'SubagentStop') {
    if (input.stop_hook_active) return { code: 0 }; // Already sent back once; don't loop.
    let r: CheatReport;
    try {
      r = detectCheats(changes({ cwd, base: 'HEAD' }).diff);
    } catch {
      return { code: 0 };
    }
    const serious = r.findings.filter((f) => f.severity === 'high');
    if (!serious.length) return { code: 0 };
    return {
      code: 2,
      stderr: [
        `reviewmap seatbelt: your changes look done but ${serious.length === 1 ? 'one thing makes' : `${serious.length} things make`} them only look done. Fix ${serious.length === 1 ? 'it' : 'them'} before you finish:`,
        ...serious.map((f, i) => `${i + 1}. ${f.ask}`),
        'Do not skip, weaken or delete tests, silence the type checker or change CI to make things pass. If one of these is really intended, explain why to the user in your final message.',
      ].join('\n'),
    };
  }
  return { code: 0 };
}

// ---------------------------------------------------------------- install into Claude Code

const HOOK_CMD = 'npx -y reviewmap seatbelt';
const MARK = /reviewmap(@[\w.-]+)?\s+seatbelt/;

interface HookEntry {
  matcher?: string;
  hooks: { type: string; command: string; timeout?: number }[];
}
type Settings = { hooks?: Record<string, HookEntry[]> } & Record<string, unknown>;

export function settingsPath(cwd: string, user: boolean): string {
  return user ? join(homedir(), '.claude', 'settings.json') : join(cwd, '.claude', 'settings.json');
}

export function installHooks(file: string, remove = false): 'installed' | 'already' | 'removed' | 'absent' {
  let s: Settings = {};
  if (existsSync(file)) {
    const text = readFileSync(file, 'utf8').trim();
    if (text) s = JSON.parse(text) as Settings;
  }
  const hooks = (s.hooks ??= {});
  const has = Object.values(hooks).some((list) => list.some((e) => e.hooks?.some((h) => MARK.test(h.command))));
  if (remove) {
    if (!has) return 'absent';
    for (const [ev, list] of Object.entries(hooks)) {
      const kept = list.map((e) => ({ ...e, hooks: e.hooks.filter((h) => !MARK.test(h.command)) })).filter((e) => e.hooks.length);
      if (kept.length) hooks[ev] = kept;
      else delete hooks[ev];
    }
    if (!Object.keys(hooks).length) delete s.hooks;
  } else {
    if (has) return 'already';
    (hooks.PreToolUse ??= []).push({ matcher: 'Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: HOOK_CMD, timeout: 30 }] });
    (hooks.Stop ??= []).push({ hooks: [{ type: 'command', command: HOOK_CMD, timeout: 60 }] });
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
  return remove ? 'removed' : 'installed';
}

// ---------------------------------------------------------------- "Did the AI cheat?" output

export function formatCheatText(r: CheatReport, o: { color: boolean; label: string; all?: boolean }): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const green = paint(o.color, '32');
  const sev: Record<CheatSeverity, (s: string) => string> = { high: paint(o.color, '1;97;41'), medium: paint(o.color, '1;30;43'), low: paint(o.color, '34') };
  const badge = r.verdict === 'cheated' ? sev.high(' CHEATED ') : r.verdict === 'shortcuts' ? sev.medium(' SHORTCUTS ') : green(bold(' CLEAN '));
  const out = [`${badge} ${bold(r.headline)}`, dim(`${o.label} · ${r.stats.files} files · assertions +${r.stats.assertionsAdded} −${r.stats.assertionsRemoved}`)];
  const shown = o.all ? r.findings : r.findings.slice(0, 20);
  for (const f of shown) {
    out.push('', `${sev[f.severity](` ${CHEAT_LABEL[f.severity].toUpperCase()} `)} ${bold(f.title)}`, dim(`   ${f.path}${f.line ? `:${f.line}` : ''}`));
    if (f.excerpt) for (const l of f.excerpt.split('\n')) out.push(dim(`   │ ${l}`));
    out.push(wrap(f.what, 88, '   '));
  }
  if (shown.length < r.findings.length) out.push('', dim(`+ ${r.findings.length - shown.length} more (use --all)`));
  if (r.honest.length) out.push('', bold('Good signs'), ...r.honest.map((h) => `   ${green('✓')} ${h}`));
  if (r.findings.some((f) => f.severity !== 'low')) out.push('', `${bold('Send it back:')} run ${bold('npx reviewmap cheat --format prompt')} and paste the result into your agent.`);
  out.push(dim(`Rule-based, nothing uploaded. Stop it happening: npx reviewmap seatbelt --install · ${SITE}#/cheat`));
  return out.join('\n') + '\n';
}

export function formatCheatMarkdown(r: CheatReport): string {
  const out = [`### Did the AI cheat? ${r.headline}`, ''];
  for (const f of r.findings) {
    out.push(`- **${CHEAT_LABEL[f.severity]}: ${f.title}** \`${f.path}${f.line ? `:${f.line}` : ''}\`  `, `  ${f.what}`);
  }
  if (r.honest.length) out.push('', ...r.honest.map((h) => `- ✓ ${h}`));
  return out.join('\n') + '\n';
}

export { cheatPrompt, CHEAT_SEVERITY_ORDER };
