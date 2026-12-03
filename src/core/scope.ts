/**
 * "Did it only change what it was asked to?" Compares the task (an issue, a PR description or the
 * prompt you gave an agent) with the files it changed. Files that share words with the task are
 * related; tests, imports and dependency files that go with them are supporting; the rest is
 * flagged as possibly out of scope. Plain word matching, so it explains every call it makes.
 */
import { isManifest, stemOf } from './areas.js';
import { declared } from './describe.js';
import type { FileReport, Report } from './types.js';

export interface ScopeFile {
  path: string;
  why: string;
  lines: number;
}

export interface ScopeReport {
  related: ScopeFile[];
  supporting: ScopeFile[];
  unrelated: ScopeFile[];
  /** The words taken from the task, for showing what was matched. */
  words: string[];
  /** True when no file matched the task at all, so nothing is flagged. */
  noMatch: boolean;
  headline: string;
}

const STOP = new Set(
  (
    'the and for with from into onto this that these those then than there their them they you your our out not but are was were will would should could can cant ' +
    'have has had its it’s also just only some any all each every when where which while what who why how please make makes made making add adds added adding ' +
    'fix fixes fixed fixing update updates updated updating change changes changed changing use uses used using new old way like want need needs needed ' +
    'sure dont doesnt don’t doesn’t get gets got set sets one two more less very much many work works working thing things stuff code file files issue bug ' +
    'json yaml yml toml tsx jsx mjs cjs txt src lib index main app spec test tests readme ' +
    'feature task able against between without within across around after before about again because being both does doing done here more most other same such too under until upon well '
  ).split(/\s+/),
);

/** Words that mean the same thing in code. */
const SAME: string[][] = [
  ['auth', 'login', 'logout', 'signin', 'signup', 'session', 'password', 'oauth', 'jwt', 'authenticate', 'authentication', 'credential', 'sso'],
  ['pay', 'payment', 'billing', 'invoice', 'charge', 'stripe', 'checkout', 'refund', 'subscription', 'price', 'pricing', 'plan'],
  ['user', 'account', 'profile', 'member'],
  ['mail', 'email', 'smtp', 'notification', 'notify', 'inbox'],
  ['database', 'db', 'sql', 'migration', 'schema', 'table'],
  ['style', 'css', 'theme', 'color', 'colour', 'dark'],
  ['upload', 'file', 'attachment', 'storage', 's3', 'bucket'],
  ['search', 'filter', 'sort'],
  ['cart', 'basket', 'order'],
  ['i18n', 'translation', 'locale', 'language', 'l10n'],
];
const CANON = new Map<string, string>();
for (const g of SAME) for (const w of g) CANON.set(w, g[0]!);

function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Words of a text or identifier: camelCase and snake_case split, stemmed, synonyms merged. */
export function wordsOf(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 && raw !== 'db' && raw !== 'ui' && raw !== 's3') continue;
    if (STOP.has(raw) || /^\d+$/.test(raw)) continue;
    const s = stem(raw);
    if (STOP.has(s)) continue;
    out.add(CANON.get(raw) ?? CANON.get(s) ?? s);
  }
  return [...out];
}

const IMPORT = /(?:import\s[^'"]*from\s*|import\s*\(\s*|require\s*\(\s*|^\s*import\s+|^\s*from\s+)['"]?([^'"\s;)]+)/;

/** Module paths newly imported on added lines. */
function importsIn(f: FileReport): string[] {
  const out: string[] = [];
  for (const h of f.file.hunks) for (const l of h.lines) if (l.type === 'add') {
    const m = IMPORT.exec(l.text);
    if (m?.[1]) out.push(m[1]);
  }
  return out;
}

function fileWords(f: FileReport): Set<string> {
  const w = new Set(wordsOf(f.file.path));
  for (const n of wordsOf(f.file.oldPath)) w.add(n);
  for (const h of f.file.hunks) for (const n of wordsOf(h.section)) w.add(n);
  const [a, d] = declared(f.file);
  for (const n of [...a, ...d]) for (const x of wordsOf(n)) w.add(x);
  return w;
}

const changed = (f: FileReport) => f.file.additions + f.file.deletions;

/** Check which changed files fit the task. */
export function checkScope(r: Report, task: string): ScopeReport {
  const words = wordsOf(task);
  const files = r.files.filter((f) => f.noise !== 'ignored');
  const empty = (headline: string): ScopeReport => ({ related: [], supporting: [], unrelated: [], words, noMatch: true, headline });
  if (words.length < 2) return empty('Describe the task in a few more words to check the scope.');

  const taskSet = new Set(words);
  const related = new Map<string, ScopeFile>();
  const supporting = new Map<string, ScopeFile>();
  for (const f of files) {
    if (f.noise === 'formatting' || f.noise === 'generated') continue;
    const hits = [...fileWords(f)].filter((w) => taskSet.has(w));
    if (hits.length) related.set(f.file.path, { path: f.file.path, why: `Matches “${hits.slice(0, 3).join('”, “')}”`, lines: changed(f) });
  }
  if (!related.size) return empty('None of the changed files obviously match the task. The task may use different words than the code, so nothing is flagged.');

  const byStem = new Map<string, string>();
  for (const p of related.keys()) byStem.set(stemOf(p), p);
  // Tests and dependency files don't pull more files in.
  const relatedFiles = () => files.filter((f) => (related.has(f.file.path) || supporting.has(f.file.path)) && f.kind !== 'test' && f.kind !== 'lockfile' && !isManifest(f.file.path));
  const isIn = (p: string) => related.has(p) || supporting.has(p);
  const anyNewDeps = files.some((f) => isManifest(f.file.path) && f.file.additions > 0);

  // Two passes, so a helper of a helper still counts.
  for (let pass = 0; pass < 2; pass++) {
    const inStems = new Map<string, string>();
    for (const f of relatedFiles()) inStems.set(stemOf(f.file.path), f.file.path);
    for (const f of files) {
      const p = f.file.path;
      if (isIn(p)) continue;
      const s = stemOf(p);
      if (f.kind === 'test' && inStems.has(s)) supporting.set(p, { path: p, why: `Tests for ${inStems.get(s)}`, lines: changed(f) });
      else if (f.kind === 'lockfile' || (isManifest(p) && anyNewDeps)) supporting.set(p, { path: p, why: 'Dependency files', lines: changed(f) });
      else if (f.noise === 'generated') supporting.set(p, { path: p, why: 'Generated', lines: changed(f) });
      else if (/(^|\/)(CHANGELOG|CHANGES|HISTORY)[^/]*$/i.test(p)) supporting.set(p, { path: p, why: 'Changelog', lines: changed(f) });
      else {
        const usedBy = relatedFiles().find((x) => importsIn(x).some((m) => stemOf(m) === s));
        const uses = importsIn(f).map(stemOf).find((m) => inStems.has(m) && m !== 'index');
        if (usedBy) supporting.set(p, { path: p, why: `Used by ${usedBy.file.path}`, lines: changed(f) });
        else if (uses && f.kind !== 'test') supporting.set(p, { path: p, why: `Uses ${inStems.get(uses)}`, lines: changed(f) });
      }
    }
  }

  const unrelated: ScopeFile[] = [];
  for (const f of files) {
    const p = f.file.path;
    if (isIn(p)) continue;
    unrelated.push({
      path: p,
      lines: changed(f),
      why:
        f.noise === 'formatting'
          ? 'Only reformatted. Often an editor or formatter, not the task.'
          : f.noise === 'rename'
            ? 'Moved or renamed, and the task doesn’t mention it.'
            : f.kind === 'test'
              ? 'A test for something the task doesn’t mention.'
              : f.kind === 'config'
                ? 'Config the task doesn’t mention.'
                : 'Nothing in it matches the task.',
    });
  }
  unrelated.sort((a, b) => b.lines - a.lines);
  const n = unrelated.length;
  return {
    related: [...related.values()],
    supporting: [...supporting.values()],
    unrelated,
    words,
    noMatch: false,
    headline: n ? `${n} file${n === 1 ? '' : 's'} ${n === 1 ? 'doesn’t' : 'don’t'} look related to the task.` : 'Every changed file looks related to the task.',
  };
}

/** Text to hand back to an agent that wandered off. */
export function scopePrompt(s: ScopeReport): string {
  if (!s.unrelated.length) return '';
  return [
    'You changed files that don’t look related to the task:',
    ...s.unrelated.map((f) => `- ${f.path}: ${f.why}`),
    '',
    'Undo the changes that aren’t needed for the task. If one is needed, say why.',
  ].join('\n');
}
