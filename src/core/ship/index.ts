/** The launch check: is this app safe to put on the internet? */
import { CHECKS, type Ctx, type Scanned } from './checks.js';
import { detectStack, isDocs, isTest, sideOf } from './project.js';
import type { Project, ShipFinding, ShipNote, ShipReport, ShipSeverity } from './types.js';
import { declaredDeps, lookupPackage, POPULAR_NPM, POPULAR_PYPI, type Dep, type Ecosystem, type RegistryInfo } from '../packages.js';
import { registryFindings } from './extra.js';
import { CONFIG_FILE, loadConfig, type LoadedConfig } from '../config.js';
import { checkLive, type Get } from './live.js';
import { findTargets, probeTargets, type Http } from './probe.js';
import { confidenceOf } from './confidence.js';
import { SITE } from '../summary.js';
import { findKeys, maskLine } from './secrets.js';

export { CONFIDENCE_LABEL, CONFIDENCE_TEXT, confidenceOf } from './confidence.js';

export { canFix, fixFindings, unifiedDiff, type FileChange, type FixResult } from './patches.js';
export { checkLive, scriptsIn, siteUrl, type Fetched, type Get, type LiveResult } from './live.js';
export { fetchHttp, findTargets, probeTargets, type Http, type ProbeResponse, type ProbeTarget } from './probe.js';

export * from './types.js';
export { wanted, MAX_FILES, MAX_READ_BYTES } from './project.js';

export const SEVERITY_ORDER: ShipSeverity[] = ['critical', 'high', 'medium', 'low'];
const IGNORE = /reviewmap-ignore\b/;
const COST: Record<ShipSeverity, number> = { critical: 30, high: 12, medium: 5, low: 1 };

export const SHIP_LABEL: Record<ShipSeverity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

function dedupeNotes(notes: ShipNote[]): ShipNote[] {
  const seen = new Set<string>();
  return notes.filter((n) => (seen.has(n.title) ? false : (seen.add(n.title), true)));
}

export function verdictOf(findings: ShipFinding[]): string {
  const n = (s: ShipSeverity) => findings.filter((f) => f.severity === s).length;
  const blockers = n('critical') + n('high');
  if (n('critical')) return `Not safe to launch yet. ${blockers} thing${blockers === 1 ? '' : 's'} to fix first.`;
  if (n('high')) return `Fix ${blockers} thing${blockers === 1 ? '' : 's'} before you launch.`;
  if (findings.length) return 'Nearly there. Nothing blocks launch, but a few things are worth fixing.';
  return 'No launch blockers found.';
}

export function runShip(project: Project, config: LoadedConfig = loadConfig(project.files.find((f) => f.path === CONFIG_FILE)?.text)): ShipReport {
  const stack = detectStack(project.files);
  const files: Scanned[] = project.files.filter((f) => !config.ignored(f.path)).map((f) => ({
    path: f.path,
    text: f.text,
    lines: f.text ? f.text.split(/\r?\n/) : [],
    side: sideOf(f.path, f.text, stack),
    tracked: f.tracked,
    ignored: f.ignored,
    test: isTest(f.path),
    docs: isDocs(f.path),
  }));
  const ctx: Ctx = { project, stack, files, fine: [], manual: [] };

  // "// reviewmap-ignore: reason" on the line, or the line above, silences that line.
  const byPath = new Map(files.map((f) => [f.path, f]));
  const ignoredLine = (f: ShipFinding) => {
    const file = f.path ? byPath.get(f.path) : undefined;
    if (!file || !f.line) return false;
    return IGNORE.test(file.lines[f.line - 1] ?? '') || IGNORE.test(file.lines[f.line - 2] ?? '');
  };

  const findings: ShipFinding[] = [];
  const checks = CHECKS.map((check) => {
    const setting = config.severity(check.id);
    if (setting === null || (check.applies && !check.applies(ctx))) return { id: check.id, name: check.name, passed: check.passed, status: 'skip' as const, count: 0 };
    const found = check.run(ctx).filter((f) => !ignoredLine(f));
    if (setting) for (const f of found) f.severity = SEVERITY_ORDER[4 - setting]!;
    findings.push(...found);
    return { id: check.id, name: check.name, passed: check.passed, status: found.length ? ('fail' as const) : ('pass' as const), count: found.length };
  });

  // The same problem on several lines of one file is one thing to fix: keep the first, list the rest.
  const grouped = new Map<string, { first: ShipFinding; lines: number[] }>();
  for (const f of findings) {
    const key = `${f.check}|${f.title}|${f.path ?? ''}`;
    const g = grouped.get(key);
    if (g) {
      if (f.line) g.lines.push(f.line);
    } else grouped.set(key, { first: f, lines: [] });
  }
  findings.length = 0;
  for (const { first, lines } of grouped.values()) {
    if (lines.length) first.what += ` The same thing appears on line${lines.length === 1 ? '' : 's'} ${lines.slice(0, 8).join(', ')}${lines.length > 8 ? ` and ${lines.length - 8} more` : ''} of this file.`;
    if (lines.length) first.prompt += ` The same problem is also on line${lines.length === 1 ? '' : 's'} ${lines.join(', ')} of that file; fix those too.`;
    findings.push(first);
  }
  for (const c of checks) if (c.status === 'fail') c.count = findings.filter((f) => f.check === c.id).length;

  // Whatever check found it, an excerpt never shows a key.
  for (const f of findings) if (f.excerpt) f.excerpt = maskLine(f.excerpt, findKeys(f.excerpt).map((k) => k.value));
  findings.sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0));

  if (stack.next || stack.spa || stack.mobile) {
    ctx.manual.push({
      title: 'Check the variables in your hosting dashboard',
      text: 'Variables set in Vercel, Netlify or Expo aren’t in your code, so we can’t see them. Any secret you put in a NEXT_PUBLIC_, VITE_ or EXPO_PUBLIC_ variable there is public.',
    });
  }
  if (stack.ai) {
    ctx.manual.push({ title: 'Set a spending limit with your AI provider', text: 'A monthly budget cap in the OpenAI, Anthropic or Google dashboard turns a leaked key or a runaway loop into a small bill instead of a huge one.' });
  }
  if (project.source === 'github') {
    ctx.manual.push({ title: 'Only committed files were checked', text: 'Files that aren’t in the GitHub repo (your local .env, settings in your hosting dashboard) weren’t checked. Run npx reviewmap ship in the project folder for the full picture.' });
  }

  config.errors.forEach((e, i) => ctx.manual.push({ title: `Problem in ${CONFIG_FILE}${config.errors.length > 1 ? ` (${i + 1})` : ''}`, text: e }));
  const report: ShipReport = {
    project: project.name,
    source: project.source,
    findings,
    checks,
    fine: dedupeNotes(ctx.fine),
    manual: dedupeNotes(ctx.manual),
    score: 0,
    verdict: '',
    stack: stack.names,
    scanned: files.length,
    allowed: [],
  };
  CONFIGS.set(report, config);
  return rescore(report);
}

/** The settings each report was made with, so findings added later (registry, live site) follow the same allow list. */
const CONFIGS = new WeakMap<ShipReport, LoadedConfig>();

/** A stable name for a finding: the same problem in the same place gets the same key on every run. */
export const findingKey = (f: { check: string; title: string; path?: string }) => `${f.check}|${f.path ?? ''}|${f.title}`;

/** Move findings into "marked as fine" (from the browser, where there's no config file to write). */
export function markFine(r: ShipReport, marks: { key: string; reason: string }[]): ShipReport {
  const reasons = new Map(marks.map((m) => [m.key, m.reason]));
  const keep: ShipFinding[] = [];
  for (const f of r.findings) {
    const reason = reasons.get(findingKey(f));
    if (reason === undefined) keep.push(f);
    else r.allowed.push({ check: f.check, title: f.title, path: f.path, line: f.line, reason });
  }
  r.findings = keep;
  return rescore(r);
}

/** Put findings back that were marked as fine in the browser. */
export function unmarkFine(r: ShipReport, keys: string[], original: ShipFinding[]): ShipReport {
  const back = new Set(keys);
  r.allowed = r.allowed.filter((a) => !back.has(findingKey(a)));
  for (const f of original) if (back.has(findingKey(f)) && !r.findings.includes(f)) r.findings.push(f);
  return rescore(r);
}

function rescore(r: ShipReport): ShipReport {
  const config = CONFIGS.get(r);
  if (config) {
    r.findings = r.findings.filter((f) => {
      const reason = config.allowed(f);
      if (reason === undefined) return true;
      r.allowed.push({ check: f.check, title: f.title, path: f.path, line: f.line, reason });
      return false;
    });
  }
  for (const f of r.findings) f.confidence = confidenceOf(f);
  r.findings.sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0));
  for (const c of r.checks) {
    if (c.status === 'skip') continue;
    c.count = r.findings.filter((f) => f.check === c.id).length;
    c.status = c.count ? 'fail' : 'pass';
  }
  r.score = Math.max(0, 100 - r.findings.reduce((s, f) => s + COST[f.severity], 0));
  r.verdict = verdictOf(r.findings);
  return r;
}

export type Lookup = (name: string, eco: Ecosystem) => Promise<RegistryInfo>;

/**
 * Ask npm and PyPI about every dependency (and every import that isn't declared), and add a
 * finding for packages that don't exist, are brand new or barely used. Only package names are sent.
 */
export async function checkRegistries(r: ShipReport, project: Project, o: { lookup?: Lookup; max?: number; progress?: (done: number, total: number) => void; now?: number } = {}): Promise<ShipReport> {
  const lookup = o.lookup ?? ((n, e) => lookupPackage(n, e));
  const deps: Dep[] = declaredDeps(project.files);
  const known = new Set(deps.map((d) => `${d.eco}:${d.name}`));
  // Undeclared imports, as found by the offline check.
  for (const f of r.findings) {
    const m = f.check === 'packages' && /^Imports `([^`]+)`/.exec(f.title);
    if (m && !known.has(`npm:${m[1]}`)) {
      deps.push({ name: m[1]!, eco: 'npm', path: f.path ?? '', line: f.line });
      known.add(`npm:${m[1]}`);
    }
  }
  const todo = [...new Map(deps.filter((d) => !(d.eco === 'npm' ? POPULAR_NPM : POPULAR_PYPI).has(d.name)).map((d) => [`${d.eco}:${d.name}`, d])).values()].slice(0, o.max ?? 150);
  const infos = new Map<string, RegistryInfo>();
  let done = 0;
  const queue = [...todo];
  const worker = async () => {
    for (let d = queue.shift(); d; d = queue.shift()) {
      infos.set(`${d.eco}:${d.name}`, await lookup(d.name, d.eco));
      o.progress?.(++done, todo.length);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));

  const extra = registryFindings(deps, infos, o.now);
  // A real, popular package isn't a misspelling after all.
  const popular = (name: string) => [...infos].some(([k, v]) => k.endsWith(`:${name}`) && (v.weekly ?? 0) > 5000);
  const nameOf = (f: ShipFinding) => /`([^`]+)`/.exec(f.title)?.[1];
  const missing = new Set(extra.filter((f) => f.severity === 'critical').map((f) => f.excerpt));
  r.findings = r.findings.filter((f) => {
    if (f.check !== 'packages') return true;
    const name = nameOf(f);
    if (!name) return true;
    if (missing.has(name)) return false; // "doesn't exist" says more
    if (/misspelling|lookalike/.test(f.title)) return !popular(name);
    return !extra.some((x) => x.excerpt === name);
  });
  // A misspelling warning already explains a rarely-used lookalike.
  const lookalikes = new Set(r.findings.filter((f) => f.check === 'packages' && /misspelling|lookalike/.test(f.title)).map(nameOf));
  r.findings.push(...extra.filter((f) => f.severity === 'critical' || !lookalikes.has(f.excerpt)));
  const checked = todo.length;
  if (checked) r.fine.push({ title: 'Packages checked with the registry', text: `${checked} package name${checked === 1 ? ' was' : 's were'} looked up on npm and PyPI (popular ones are skipped). Only the names were sent.` });
  return rescore(r);
}

/** Add a check of the deployed site (exposed .env and .git, keys in its JavaScript) to a report. */
export async function checkSite(r: ShipReport, site: string, get: Get): Promise<ShipReport> {
  const live = await checkLive(site, get);
  r.findings.push(...live.findings);
  r.checks.push({ id: 'live-site', name: 'Your live site', passed: 'Your .env files and .git folder can’t be downloaded, and no secret key is in the JavaScript your pages load.', status: 'pass', count: 0 });
  for (const n of live.notes) (/^Live site checked/.test(n.title) ? r.fine : r.manual).push(n);
  return rescore(r);
}

export const BREAK_IN_PASSED = 'Not logged in, a stranger with your public key couldn’t read your tables, files or database.';

/**
 * Add the break-in test to a report: ask the project's own Supabase or Firebase what a stranger could
 * read with the public key it already ships. Counts only. Only run it on projects you own.
 */
export async function checkProbe(r: ShipReport, project: Project, http: Http): Promise<ShipReport> {
  const targets = findTargets(project);
  if (!targets.length) {
    r.manual.push({ title: 'Nothing to break into', text: 'We didn’t find a Supabase URL and public key, or a Firebase config, in this project.' });
    return rescore(r);
  }
  const res = await probeTargets(targets, http);
  r.findings = r.findings.filter((f) => f.check !== 'break-in');
  r.findings.push(...res.findings);
  r.checks = r.checks.filter((c) => c.id !== 'break-in');
  // Nothing answered (offline, paused project): the test didn't run, so it can't pass.
  r.checks.push({ id: 'break-in', name: 'Break-in test', passed: BREAK_IN_PASSED, status: res.tested.length ? 'pass' : 'skip', count: 0 });
  for (const n of res.notes) (n.title === 'Break-in test' ? r.fine : r.manual).push(n);
  return rescore(r);
}

/** The badge's text and colour: the score, and how bad the worst problem is. */
function badgeParts(r: ShipReport): { message: string; color: string } {
  const worst = SEVERITY_ORDER.find((s) => r.findings.some((f) => f.severity === s));
  const color = !worst || worst === 'low' ? 'brightgreen' : worst === 'medium' ? 'green' : worst === 'high' ? 'orange' : 'red';
  const message = worst === 'critical' || worst === 'high' ? `${r.score}/100` : `passed ${r.score}/100`;
  return { message, color };
}

/** A Markdown badge for a README: the score, linking to the launch check. It's what the check found, not a guarantee. */
export function badgeMarkdown(r: ShipReport, link = `${SITE}#/ship`): string {
  const { message, color } = badgeParts(r);
  const esc = (t: string) => encodeURIComponent(t.replace(/-/g, '--').replace(/_/g, '__').replace(/ /g, '_'));
  return `[![Launch check: ${message}](https://img.shields.io/badge/${esc('launch check')}-${esc(message)}-${color})](${link})`;
}

/** The badge as shields.io endpoint JSON, so a badge can update itself from a file the Action keeps current. */
export function badgeJson(r: ShipReport): string {
  const { message, color } = badgeParts(r);
  return JSON.stringify({ schemaVersion: 1, label: 'launch check', message, color }, null, 2) + '\n';
}

/** The branch and file the Action writes the live badge to. */
export const BADGE_BRANCH = 'reviewmap-badge';
export const BADGE_FILE = 'badge.json';

/** README Markdown for the live badge of a public GitHub repo. */
export function liveBadgeMarkdown(owner: string, repo: string, link = `${SITE}#/ship`): string {
  const raw = `https://raw.githubusercontent.com/${owner}/${repo}/${BADGE_BRANCH}/${BADGE_FILE}`;
  return `[![Launch check](https://img.shields.io/endpoint?url=${encodeURIComponent(raw)})](${link})`;
}

/** One prompt that hands every fix to an AI coding tool, most important first. */
export function allFixesPrompt(r: ShipReport, max = 25): string {
  const list = r.findings.slice(0, max);
  if (!list.length) return 'A launch check of my app found no security problems. Please double-check that every API route that changes data checks the logged-in user, and that no secret is in browser code.';
  return [
    `I'm about to launch my app${r.stack.length ? ` (${r.stack.join(', ')})` : ''}. A security check found ${r.findings.length} problem${r.findings.length === 1 ? '' : 's'}. Please fix them one at a time, most important first. Keep the app working, don't add new features, and after each fix tell me in one line what you changed.`,
    '',
    ...list.map((f, i) => `## ${i + 1}. ${f.title} (${SHIP_LABEL[f.severity]})\n${f.prompt}\n`),
    r.findings.length > max ? `\n(There are ${r.findings.length - max} more smaller issues. I'll send them after these are fixed.)` : '',
    '',
    'When you are done, list every key or password I need to rotate myself, and where to do it. Never print secret values.',
  ]
    .join('\n')
    .trim();
}

/** A share-friendly summary. Never includes paths, secrets or code. */
export function shareText(r: ShipReport, url: string): string {
  const n = (s: ShipSeverity) => r.findings.filter((f) => f.severity === s).length;
  const counts = SEVERITY_ORDER.filter((s) => n(s)).map((s) => `${n(s)} ${s}`);
  return r.findings.length
    ? `I ran a free launch check on my app: ${r.score}/100, ${counts.join(', ')}. It explains each problem and gives a prompt to fix it with AI. Runs in your browser, nothing uploaded: ${url}`
    : `My app passed a free launch check: ${r.score}/100, no launch blockers. It looks for leaked keys, open databases, unprotected API routes and more. Runs in your browser: ${url}`;
}
