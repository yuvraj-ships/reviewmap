/** `reviewmap ship`: the launch check for a project folder. */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { CONFIDENCE_LABEL, MAX_FILES, MAX_READ_BYTES, SEVERITY_ORDER, SHIP_LABEL, allFixesPrompt, confidenceOf, wanted, type FileChange, type Project, type ProjectFile, type ShipFinding, type ShipReport, type ShipSeverity } from '../core/ship/index.js';
import { CONFIG_FILE, type AllowRule, type Config } from '../core/config.js';
import { SITE } from '../core/summary.js';

function gitList(dir: string, args: string[]): string[] | undefined {
  try {
    return execFileSync('git', ['ls-files', '-z', ...args], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\u0000')
      .filter(Boolean);
  } catch {
    return undefined;
  }
}

function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    if (out.length > MAX_FILES * 4) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      const rel = relative(root, full).split(sep).join('/');
      if (e.isDirectory()) {
        if (wanted(rel + '/x.ts') !== 'skip') visit(full);
      } else if (e.isFile()) out.push(rel);
    }
  };
  visit(root);
  return out;
}

/** Read a project from disk. Uses git (when available) to know what's committed and what's ignored. */
export function collectProject(dirArg: string): Project {
  const dir = resolve(dirArg);
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Not a folder: ${dirArg}`);
  const tracked = gitList(dir, []);
  const gitKnown = tracked !== undefined;
  const trackedSet = new Set(tracked ?? []);
  let paths: string[];
  const ignoredEnv = new Set<string>();
  if (gitKnown) {
    paths = gitList(dir, ['-co', '--exclude-standard']) ?? [];
    // Ignored .env files still matter: a VITE_ or NEXT_PUBLIC_ secret in them ships to the browser.
    for (const p of gitList(dir, ['-o', '-i', '--exclude-standard', '--', '.env*', '**/.env*']) ?? []) {
      if (!/(^|\/)node_modules\//.test(p)) {
        ignoredEnv.add(p);
        paths.push(p);
      }
    }
  } else paths = walk(dir);

  const files: ProjectFile[] = [];
  for (const path of [...new Set(paths)]) {
    if (files.length >= MAX_FILES) break;
    const want = wanted(path);
    if (want === 'skip') continue;
    let text = '';
    if (want === 'read') {
      try {
        const full = join(dir, path);
        if (statSync(full).size > MAX_READ_BYTES) continue;
        text = readFileSync(full, 'utf8');
        if (text.includes('\u0000')) continue; // binary
      } catch {
        continue;
      }
    }
    files.push({
      path,
      text,
      tracked: gitKnown ? trackedSet.has(path) : undefined,
      ignored: gitKnown ? ignoredEnv.has(path) : undefined,
    });
  }
  return { name: basename(dir), files, gitKnown, source: 'cli' };
}

// ----------------------------------------------------------------------------- output

const ESC = '\u001b[';
export const paint = (on: boolean, code: string) => (s: string) => (on ? `${ESC}${code}m${s}${ESC}0m` : s);

export function wrap(text: string, width: number, indent: string): string {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > width) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines.map((l) => indent + l).join('\n');
}

/**
 * Writes the changes to disk. A file that changed since we read it is left alone, so a fix never
 * overwrites someone's work.
 */
export function applyFixes(dirArg: string, changes: FileChange[]): { written: string[]; skipped: string[] } {
  const dir = resolve(dirArg);
  const written: string[] = [];
  const skipped: string[] = [];
  for (const ch of changes) {
    const file = join(dir, ...ch.path.split('/'));
    const now = existsSync(file) ? readFileSync(file, 'utf8') : null;
    if (now !== ch.before) {
      skipped.push(ch.path);
      continue;
    }
    const crlf = now !== null && now.includes('\r\n');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, crlf ? ch.after.replace(/\r?\n/g, '\r\n') : ch.after);
    written.push(ch.path);
  }
  return { written, skipped };
}

export function formatShipText(r: ShipReport, o: { color: boolean; all?: boolean; fixable?: Set<ShipFinding> }): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const sev: Record<ShipSeverity, (s: string) => string> = {
    critical: paint(o.color, '1;97;41'),
    high: paint(o.color, '1;30;43'),
    medium: paint(o.color, '33'),
    low: paint(o.color, '34'),
  };
  const green = paint(o.color, '32');
  const n = (s: ShipSeverity) => r.findings.filter((f) => f.severity === s).length;
  const out: string[] = [];
  const headline = r.findings.some((f) => f.severity === 'critical') ? sev.critical(' NOT SAFE TO LAUNCH ') : r.findings.some((f) => f.severity === 'high') ? sev.high(' FIX FIRST ') : green(bold(' READY '));

  out.push(`${headline} ${bold(r.verdict)}`);
  out.push(dim([r.project, r.stack.join(', '), `${r.scanned} files checked`].filter(Boolean).join(' · ')));
  out.push(`${bold(`Score ${r.score}/100`)}${r.findings.length ? dim(' · ' + SEVERITY_ORDER.filter((s) => n(s)).map((s) => `${n(s)} ${s}`).join(' · ')) : ''}`);

  const shown = o.all ? r.findings : r.findings.slice(0, 15);
  for (const [i, f] of shown.entries()) {
    out.push('');
    out.push(`${dim(`${i + 1}.`)} ${sev[f.severity](` ${SHIP_LABEL[f.severity].toUpperCase()} `)} ${bold(f.title)} ${dim(`· ${CONFIDENCE_LABEL[confidenceOf(f)].toLowerCase()}`)}`);
    if (f.path) out.push(dim(`   ${f.path}${f.line ? `:${f.line}` : ''}`));
    if (f.excerpt) out.push(dim(`   │ ${f.excerpt}`));
    out.push(wrap(f.what, 88, '   '));
    f.fix.forEach((step, i) => out.push((i === 0 ? `   ${green('Fix')} ` : '       ') + wrap(`${i + 1}. ${step}`, 84, '       ').trimStart()));
    if (o.fixable?.has(f)) out.push(`   ${green('✓ Ready-made fix:')} ${dim('npx reviewmap ship --fix')}`);
  }
  if (shown.length < r.findings.length) out.push('', dim(`+ ${r.findings.length - shown.length} more (use --all)`));

  const passed = r.checks.filter((c) => c.status === 'pass');
  if (passed.length) {
    out.push('', bold('Passed'));
    for (const c of passed) out.push(`   ${green('✓')} ${c.name}`);
  }
  if (r.allowed.length) {
    out.push('', bold(`Marked as fine (${r.allowed.length})`));
    for (const a of r.allowed) out.push(wrap(`${a.title}${a.path ? ` (${a.path})` : ''}: ${a.reason}`, 88, '   '));
  }
  if (r.fine.length) {
    out.push('', bold('Looks scary, but it’s fine'));
    for (const n of r.fine) out.push(wrap(`${n.title}: ${n.text}`, 88, '   '));
  }
  if (r.manual.length) {
    out.push('', bold('Check these by hand'));
    for (const n of r.manual) out.push(wrap(`${n.title}. ${n.text}`, 88, '   '));
  }
  if (o.fixable?.size) {
    out.push('', `${bold(`${o.fixable.size === 1 ? '1 of these has' : `${o.fixable.size} of these have`} a ready-made fix.`)} See it with ${bold('npx reviewmap ship --format patch')}, or apply it with ${bold('npx reviewmap ship --fix')}.`);
  }
  if (r.findings.length) {
    out.push('', `${bold('Fix it with AI:')} run ${bold('npx reviewmap ship --format prompt')} and paste the result into Claude, Cursor or Lovable.`);
    out.push(`${bold('Checked one and it’s fine?')} run ${bold('npx reviewmap ship --fine 1 --reason "why"')} (use its number). It goes in ${CONFIG_FILE}.`);
  }
  out.push(dim(`Rule-based, nothing uploaded. ${SITE}#/ship`));
  return out.join('\n') + '\n';
}

export function formatShipMarkdown(r: ShipReport): string {
  const out: string[] = [`### Launch check: ${r.verdict}`, '', `**Score ${r.score}/100** · ${r.scanned} files checked${r.stack.length ? ` · ${r.stack.join(', ')}` : ''}`, ''];
  for (const f of r.findings) {
    out.push(`#### ${SHIP_LABEL[f.severity]}: ${f.title} (${CONFIDENCE_LABEL[confidenceOf(f)].toLowerCase()})`);
    if (f.path) out.push(`\`${f.path}${f.line ? `:${f.line}` : ''}\``);
    out.push('', f.what, '', ...f.fix.map((s, i) => `${i + 1}. ${s}`), '', '<details><summary>Prompt for your AI</summary>', '', '```text', f.prompt, '```', '</details>', '');
  }
  const passed = r.checks.filter((c) => c.status === 'pass');
  if (passed.length) out.push('**Passed:** ' + passed.map((c) => c.name).join(' · '), '');
  if (r.allowed.length) out.push('**Marked as fine:**', ...r.allowed.map((a) => `- ${a.title}${a.path ? ` (\`${a.path}\`)` : ''}: ${a.reason}`), '');
  if (r.fine.length) out.push('**Looks scary, but it’s fine:**', ...r.fine.map((n) => `- ${n.title}: ${n.text}`), '');
  if (r.manual.length) out.push('**Check by hand:**', ...r.manual.map((n) => `- ${n.title}. ${n.text}`), '');
  return out.join('\n').trimEnd() + '\n';
}

/** For coding agents: every problem with exact instructions, then what's left for the human. */
export function formatShipForAgent(r: ShipReport): string {
  if (!r.findings.length) return `Launch check of ${r.project}: no problems found (score 100/100). ${r.manual.map((n) => `${n.title}: ${n.text}`).join(' ')}`;
  return [
    `Launch check of ${r.project}: ${r.verdict} Score ${r.score}/100.`,
    '',
    allFixesPrompt(r, 50),
    '',
    r.manual.length ? `Also tell the user to check these by hand:\n${r.manual.map((n) => `- ${n.title}. ${n.text}`).join('\n')}` : '',
  ]
    .join('\n')
    .trim();
}

export function shipJson(r: ShipReport): string {
  return JSON.stringify(r, null, 2) + '\n';
}

/** The .reviewmap.json rule that marks this finding as fine: the check, in this file, with this title. */
export function allowRuleFor(f: ShipFinding, reason: string): AllowRule {
  return { check: f.check, ...(f.path && !/^https?:/.test(f.path) ? { path: f.path } : {}), title: f.title.replace(/`/g, ''), reason };
}

/** Add a rule to the project's .reviewmap.json, creating it if needed. Other settings are kept. */
export function addAllowRule(dir: string, rule: AllowRule): string {
  const file = join(resolve(dir), CONFIG_FILE);
  let config: Config = {};
  if (existsSync(file)) {
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    try {
      config = text.trim() ? (JSON.parse(text) as Config) : {};
    } catch {
      throw new Error(`${CONFIG_FILE} isn’t valid JSON, so it wasn’t changed. Fix it and try again.`);
    }
  }
  const allow = (config.allow ??= []);
  const same = allow.findIndex((a) => a.check === rule.check && a.path === rule.path && a.title === rule.title);
  if (same >= 0) allow[same] = rule;
  else allow.push(rule);
  writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
  return file;
}
