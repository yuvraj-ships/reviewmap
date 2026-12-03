/**
 * "Should this be split, and how?" Proposes smaller pull requests from one big change: pure moves
 * first, then dependencies, database changes, shared code, each feature area with its tests, and
 * config and docs last. Each part builds on the one before, so they can be stacked.
 */
import { groupAreas, isShared, type Area } from './areas.js';
import type { Level, Report } from './types.js';

export interface SplitPart {
  n: number;
  title: string;
  why: string;
  files: string[];
  /** Paths to take from the finished branch. */
  checkout: string[];
  /** Paths that this part deletes (deleted files and the old side of renames). */
  removes: string[];
  lines: number;
  level: Level;
}

export interface SplitPlan {
  /** True when splitting would clearly help. */
  worth: boolean;
  reason: string;
  /** Lines to review (added plus removed), noise excluded. */
  lines: number;
  parts: SplitPart[];
}

/** Above this many lines to review, people skim instead of reading. */
export const SPLIT_LINES = 400;
const MAX_PARTS = 7;

const WHY: Record<Area['kind'], string> = {
  moves: 'No behaviour change, so it can be approved in a minute and gets the noise out of the way.',
  deps: 'Dependency changes on their own are easy to check and easy to revert.',
  db: 'Schema changes go in before the code that needs them, and get a reviewer who knows the data.',
  code: '',
  config: 'Build, CI and config changes, for whoever owns them.',
  docs: 'Docs only. Quick to read.',
};
const ORDER: Record<Area['kind'], number> = { moves: 0, deps: 1, db: 2, code: 3, config: 5, docs: 6 };

const fmt = (n: number) => n.toLocaleString('en-US');

export function planSplit(r: Report): SplitPlan {
  let areas = groupAreas(r);
  const reviewLines = r.files.filter((f) => f.level !== 'skip').reduce((s, f) => s + f.file.additions + f.file.deletions, 0);

  // Too many small feature areas: fold the smallest into one "everything else" part.
  const code = areas.filter((a) => a.kind === 'code').sort((a, b) => b.lines - a.lines);
  const room = MAX_PARTS - (areas.length - code.length);
  if (code.length > Math.max(1, room)) {
    const keep = code.slice(0, Math.max(1, room - 1));
    const rest = code.slice(keep.length);
    const files = rest.flatMap((a) => a.files);
    const merged: Area = { key: 'other', title: 'Smaller changes', kind: 'code', files, lines: rest.reduce((s, a) => s + a.lines, 0), level: rest.map((a) => a.level).sort((x, y) => rank(y) - rank(x))[0] ?? 'low' };
    areas = [...areas.filter((a) => a.kind !== 'code'), ...keep, merged];
  }

  areas.sort((a, b) => ORDER[a.kind] + (isShared(a) ? -0.5 : 0) - (ORDER[b.kind] + (isShared(b) ? -0.5 : 0)) || b.lines - a.lines);

  const riskiest = areas.filter((a) => a.kind === 'code' && rank(a.level) >= 3).sort((a, b) => rank(b.level) - rank(a.level) || b.lines - a.lines)[0];
  const parts: SplitPart[] = areas.map((a, i) => ({
    n: i + 1,
    title: a.kind === 'code' && a.key !== 'other' ? `Changes in ${a.title}` : a.title,
    why:
      a.kind !== 'code'
        ? WHY[a.kind]
        : a.key === 'other'
          ? 'The remaining small changes, together.'
          : isShared(a)
            ? 'Other parts use this code, so it goes first.'
            : a === riskiest
              ? 'The riskiest part. Give it a reviewer who knows this area.'
              : a.files.some((f) => f.kind === 'test') && a.files.some((f) => f.kind !== 'test')
                ? 'One area, with its tests.'
                : 'One area on its own.',
    files: a.files.map((f) => f.file.path),
    checkout: a.files.filter((f) => f.file.status !== 'deleted').map((f) => f.file.newPath),
    removes: a.files.flatMap((f) => (f.file.status === 'deleted' ? [f.file.oldPath] : f.file.status === 'renamed' ? [f.file.oldPath] : [])),
    lines: a.lines,
    level: a.level,
  }));

  const real = parts.filter((p) => p.lines > 0);
  const big = reviewLines > SPLIT_LINES || r.totals.reviewFiles > 25;
  const worth = big && real.length >= 2;
  const reason = !big
    ? `${fmt(reviewLines)} lines to review. That's small enough to review in one go.`
    : real.length < 2
      ? `${fmt(reviewLines)} lines to review, but it's all one area, so there's no obvious place to split it.`
      : `${fmt(reviewLines)} lines to review in ${r.totals.reviewFiles} files. Past about ${SPLIT_LINES} lines, reviewers skim instead of reading. These ${parts.length} parts can each be reviewed on their own.`;
  return { worth, reason, lines: reviewLines, parts };
}

function rank(l: Level): number {
  return { skip: 0, low: 1, medium: 2, high: 3, critical: 4 }[l];
}

const q = (p: string) => (/^[\w./@+-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`);
const slug = (s: string) => s.toLowerCase().replace(/^changes in /, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'part';

/**
 * Git commands that build the parts as stacked branches (each starts from the one before).
 * `base` is where the work started (e.g. main), `head` the branch with all the changes.
 */
export function splitCommands(plan: SplitPlan, base: string, head: string): string {
  const out: string[] = [`# Run from a clean working tree. Each branch starts from the one before it.`];
  let from = base;
  for (const p of plan.parts) {
    const branch = `split/${p.n}-${slug(p.title)}`;
    out.push('', `# ${p.n}. ${p.title} (${p.files.length} file${p.files.length === 1 ? '' : 's'}, ${fmt(p.lines)} lines)`);
    out.push(`git switch -c ${branch} ${q(from)}`);
    if (p.checkout.length) out.push(`git checkout ${q(head)} -- ${p.checkout.map(q).join(' ')}`);
    if (p.removes.length) out.push(`git rm -q --ignore-unmatch -- ${p.removes.map(q).join(' ')}`);
    out.push(`git commit -m ${q(`${p.title} (part ${p.n} of ${plan.parts.length})`)}`);
    from = branch;
  }
  out.push('', `# The last branch should now match ${head}. Check with:`, `git diff ${q(from)} ${q(head)} --stat`);
  return out.join('\n');
}
