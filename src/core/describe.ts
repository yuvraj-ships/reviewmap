/**
 * A pull request description written from the diff: what changed in each area, dependency and
 * database changes, tests, and where a reviewer should start. No AI: it only says what the diff
 * shows, and leaves a spot for the author to say why.
 */
import { groupAreas, stemOf } from './areas.js';
import { LEVEL_RANK } from './analyze.js';
import { SITE } from './summary.js';
import type { FileDiff, FileReport, Report } from './types.js';

export interface DepChange {
  name: string;
  from?: string;
  to?: string;
  file: string;
}

const DECL: RegExp[] = [
  /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/,
  /^\s*class\s+([A-Za-z_]\w*)/,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/,
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/,
  /^\s*(?:public|protected)\s+(?:static\s+)?(?:async\s+)?[\w<>[\],\s]+?\s+([A-Za-z_]\w*)\s*\(/,
];

/** Names declared on changed lines: [added, removed]. */
export function declared(f: FileDiff): [string[], string[]] {
  const add = new Set<string>();
  const del = new Set<string>();
  for (const h of f.hunks)
    for (const l of h.lines) {
      if (l.type === 'ctx') continue;
      for (const re of DECL) {
        const m = re.exec(l.text);
        if (m?.[1] && !/^(if|for|while|switch|return|new)$/.test(m[1])) {
          (l.type === 'add' ? add : del).add(m[1]);
          break;
        }
      }
    }
  // A name both removed and added was changed, not added or removed.
  return [[...add].filter((n) => !del.has(n)), [...del].filter((n) => !add.has(n))];
}

const NPM_DEP = /^\s*"(@?[\w.-]+(?:\/[\w.-]+)?)"\s*:\s*"((?:[\^~<>=]*\s*\d|workspace:|npm:|file:|link:|github:|git\+|https?:|latest|next|\*)[^"]*)"/;
const PY_DEP = /^\s*"?([A-Za-z][\w.-]*)(?:\[[^\]]*\])?\s*(==|>=|~=|<=|>|<|!=)\s*([\w.*+-]+)/;
const GO_DEP = /^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/[\w./-]+)\s+(v[\w.+-]+)/;

/** Dependencies added, removed or updated, read from manifest files in the diff. */
export function dependencyChanges(files: FileDiff[]): DepChange[] {
  const out = new Map<string, DepChange>();
  for (const f of files) {
    const base = f.path.slice(f.path.lastIndexOf('/') + 1);
    const re = base === 'package.json' ? NPM_DEP : base === 'go.mod' ? GO_DEP : /^requirements[^/]*\.txt$|^pyproject\.toml$/.test(base) ? PY_DEP : undefined;
    if (!re) continue;
    for (const h of f.hunks)
      for (const l of h.lines) {
        if (l.type === 'ctx') continue;
        const m = re.exec(l.text);
        if (!m) continue;
        const name = m[1]!;
        if (base === 'package.json' && ['version', 'node', 'npm'].includes(name)) continue;
        const version = re === PY_DEP ? `${m[2]}${m[3]}` : m[2]!;
        const key = `${f.path}:${name.toLowerCase()}`;
        const e = out.get(key) ?? { name, file: f.path };
        if (l.type === 'add') e.to = version;
        else e.from = version;
        out.set(key, e);
      }
  }
  return [...out.values()].filter((d) => d.from !== d.to);
}

const list = (xs: string[], max = 4) => {
  const shown = xs.slice(0, max).map((x) => `\`${x}\``);
  const more = xs.length - shown.length;
  const all = more > 0 ? [...shown, `${more} more`] : shown;
  return all.length <= 1 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const name = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/** One line about one area: which files were added, changed or removed, and what was declared. */
function areaLine(files: FileReport[]): string {
  const added = files.filter((f) => f.file.status === 'added').map((f) => name(f.file.path));
  const removed = files.filter((f) => f.file.status === 'deleted').map((f) => name(f.file.path));
  const renamed = files.filter((f) => f.file.status === 'renamed').map((f) => `${name(f.file.oldPath)} → ${name(f.file.newPath)}`);
  const changed = files.filter((f) => f.file.status === 'modified').map((f) => name(f.file.path));
  const newNames = files.flatMap((f) => declared(f.file)[0]);
  const goneNames = files.flatMap((f) => declared(f.file)[1]);
  const bits: string[] = [];
  if (added.length) bits.push(`adds ${list(added)}`);
  if (changed.length) bits.push(`changes ${list(changed)}`);
  if (renamed.length) bits.push(`renames ${list(renamed, 2)}`);
  if (removed.length) bits.push(`removes ${list(removed)}`);
  let s = bits.join('; ');
  if (newNames.length) s += `. New: ${list([...new Set(newNames)], 5)}`;
  if (goneNames.length) s += `. Removed: ${list([...new Set(goneNames)], 5)}`;
  return s;
}

export interface DescribeOptions {
  /** Add a footer saying where the description came from. Default true. */
  credit?: boolean;
}

/** A Markdown pull request description for this change. */
export function describeChanges(r: Report, o: DescribeOptions = {}): string {
  const areas = groupAreas(r);
  const code = areas.filter((a) => a.kind === 'code').sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || b.lines - a.lines);
  const out: string[] = [];

  const names = code.map((a) => a.title);
  out.push(
    '## Why',
    '',
    '<!-- One or two sentences: what problem this solves, or link the issue. -->',
    '',
    '## What changed',
    '',
    names.length
      ? `${plural(r.totals.files, 'file')} (+${r.totals.additions} −${r.totals.deletions}) in ${names.length === 1 ? `\`${names[0]}\`` : `${names.length} areas`}.`
      : `${plural(r.totals.files, 'file')} (+${r.totals.additions} −${r.totals.deletions}).`,
    '',
  );
  for (const a of code.slice(0, 8)) {
    const src = a.files.filter((f) => f.kind !== 'test');
    const tests = a.files.filter((f) => f.kind === 'test');
    const line = areaLine(src.length ? src : a.files);
    // A lone file named after itself: just say what happened to it, with its full path.
    if (a.files.length === 1 && a.title === name(a.files[0]!.file.path)) {
      const p = a.files[0]!.file.path;
      out.push(`- ${line.replace(`\`${name(p)}\``, `\`${p}\``).replace(/^./, (c) => c.toUpperCase())}.`);
      continue;
    }
    out.push(`- **${a.title}**: ${line}${src.length && tests.length ? ` (with ${plural(tests.length, 'test file')})` : ''}.`);
  }
  if (code.length > 8) out.push(`- …and small changes in ${list(code.slice(8).map((a) => a.title), 5).replace(/`/g, '')}.`);
  const docs = areas.find((a) => a.kind === 'docs');
  if (docs) out.push(`- **Docs**: ${areaLine(docs.files)}.`);
  const config = areas.find((a) => a.kind === 'config');
  if (config) out.push(`- **Config and CI**: ${areaLine(config.files)}.`);

  const deps = dependencyChanges(r.files.map((f) => f.file));
  if (deps.length) {
    out.push('', '## Dependencies', '');
    for (const d of deps.slice(0, 12)) out.push(`- ${d.from && d.to ? `Updates \`${d.name}\` ${d.from} → ${d.to}` : d.to ? `Adds \`${d.name}\` ${d.to}` : `Removes \`${d.name}\``}`);
    if (deps.length > 12) out.push(`- …and ${deps.length - 12} more`);
  }

  const db = areas.find((a) => a.kind === 'db');
  if (db) {
    out.push('', '## Database', '', `- ${areaLine(db.files).replace(/^./, (c) => c.toUpperCase())}.`);
    const destructive = db.files.flatMap((f) => f.findings).filter((f) => f.rule === 'destructive-sql');
    if (destructive.length) out.push(`- Deletes data or drops something (${list([...new Set(destructive.map((f) => name(f.path ?? '')))])}). It can't be undone; check there's a backup and a way back.`);
  }

  const tests = r.files.filter((f) => f.kind === 'test' && f.noise !== 'ignored');
  const noTests = r.prFindings.find((f) => f.rule === 'no-tests');
  out.push('', '## Tests', '');
  if (tests.length) {
    const added = tests.filter((f) => f.file.status === 'added');
    const removed = tests.filter((f) => f.file.status === 'deleted');
    const changed = tests.filter((f) => f.file.status !== 'added' && f.file.status !== 'deleted');
    if (added.length) out.push(`- Adds ${list(added.map((f) => name(f.file.path)))}`);
    if (changed.length) out.push(`- Changes ${list(changed.map((f) => name(f.file.path)))}`);
    if (removed.length) out.push(`- Removes ${list(removed.map((f) => name(f.file.path)))}`);
  } else out.push(noTests ? `- No test changes, with ${noTests.title.split(' lines')[0]} lines of new code.` : '- No test changes.');
  out.push('- [ ] I ran the tests', '- [ ] I tried it by hand');

  const careful = r.files.filter((f) => LEVEL_RANK[f.level] >= 3).slice(0, 4);
  if (careful.length) {
    out.push('', '## Where to look first', '');
    for (const f of careful) out.push(`- \`${f.file.path}\`${f.findings[0] ? `: ${f.findings[0].title.replace(/\.$/, '')}` : ''}`);
  }
  const skipped = r.files.filter((f) => f.level === 'skip');
  if (skipped.length) out.push('', `${skipped.length === 1 ? '1 file is' : `${skipped.length} files are`} safe to skim: lockfiles, generated files, moves or formatting only.`);

  if (o.credit !== false) out.push('', `<sub>Drafted from the diff by [Review Map](${SITE}). Edit it before posting.</sub>`);
  return out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

/** A short title for the pull request, from the biggest areas. */
export function suggestTitle(r: Report): string {
  const code = groupAreas(r).filter((a) => a.kind === 'code').sort((a, b) => b.lines - a.lines);
  const top = code[0];
  if (!top) return r.files.some((f) => f.kind === 'docs') ? 'Update docs' : 'Update config';
  const f = top.files.find((x) => x.kind !== 'test') ?? top.files[0]!;
  const verb = top.files.every((x) => x.file.status === 'added') ? 'Add' : top.files.every((x) => x.file.status === 'deleted') ? 'Remove' : 'Update';
  const main = `${verb} ${top.files.length === 1 ? stemOf(f.file.path) : top.title}`;
  if (code.length === 1) return main;
  return code.length === 2 ? `${main}, update ${code[1]!.title}` : `${main} and update ${code.length - 1} other areas`;
}
