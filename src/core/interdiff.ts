/**
 * "What changed since my last review?" Compares the patch you reviewed with the patch as it is
 * now, file by file, so a rebase or a merge from main doesn't show up as new work. The result is
 * a smaller diff with only the hunks that hold something you haven't seen.
 */
import { parseDiff } from './diff.js';
import type { DiffLine, FileDiff, Hunk } from './types.js';

export interface SinceReport {
  /** A unified diff of only what's new since the review. Feed it to analyze(). */
  diff: string;
  /** Files with something new, and how. */
  files: { path: string; status: 'new' | 'changed' }[];
  /** Files in the review that are no longer in the change at all. */
  dropped: string[];
  /** Files that are exactly as they were when reviewed. */
  unchanged: string[];
}

const key = (l: DiffLine) => `${l.type === 'add' ? '+' : '-'}${l.text.trim().replace(/\s+/g, ' ')}`;

function counts(f: FileDiff): Map<string, number> {
  const m = new Map<string, number>();
  for (const h of f.hunks) for (const l of h.lines) if (l.type !== 'ctx') m.set(key(l), (m.get(key(l)) ?? 0) + 1);
  return m;
}

/** Write files back out as a unified diff that parseDiff() reads. */
export function formatDiff(files: FileDiff[]): string {
  const out: string[] = [];
  for (const f of files) {
    out.push(`diff --git a/${f.oldPath} b/${f.newPath}`);
    if (f.status === 'added') out.push('new file mode 100644');
    if (f.status === 'deleted') out.push('deleted file mode 100644');
    if (f.status === 'renamed') out.push(`rename from ${f.oldPath}`, `rename to ${f.newPath}`);
    if (f.binary) {
      out.push(`Binary files a/${f.oldPath} and b/${f.newPath} differ`);
      continue;
    }
    if (!f.hunks.length) continue;
    out.push(`--- ${f.status === 'added' ? '/dev/null' : `a/${f.oldPath}`}`, `+++ ${f.status === 'deleted' ? '/dev/null' : `b/${f.newPath}`}`);
    for (const h of f.hunks) {
      const oldCount = h.lines.filter((l) => l.type !== 'add').length;
      const newCount = h.lines.filter((l) => l.type !== 'del').length;
      out.push(`@@ -${h.oldStart},${oldCount} +${h.newStart},${newCount} @@${h.section ? ` ${h.section}` : ''}`);
      for (const l of h.lines) out.push(`${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '}${l.text}`);
    }
  }
  return out.length ? out.join('\n') + '\n' : '';
}

/** Compare the reviewed patch with the current one. Both are full diffs against the base branch. */
export function sinceReview(reviewedDiff: string | FileDiff[], currentDiff: string | FileDiff[]): SinceReport {
  const before = typeof reviewedDiff === 'string' ? parseDiff(reviewedDiff) : reviewedDiff;
  const now = typeof currentDiff === 'string' ? parseDiff(currentDiff) : currentDiff;
  const old = new Map(before.map((f) => [f.path, f]));
  const kept: FileDiff[] = [];
  const files: SinceReport['files'] = [];
  const unchanged: string[] = [];

  for (const f of now) {
    const prev = old.get(f.path) ?? old.get(f.oldPath);
    old.delete(f.path);
    old.delete(f.oldPath);
    if (!prev) {
      kept.push(f);
      files.push({ path: f.path, status: 'new' });
      continue;
    }
    const seen = counts(prev);
    const isNew = (l: DiffLine) => {
      if (l.type === 'ctx') return false;
      const n = seen.get(key(l)) ?? 0;
      if (n > 0) {
        seen.set(key(l), n - 1);
        return false;
      }
      return true;
    };
    // Keep hunks with at least one line that wasn't in the reviewed patch.
    const hunks: Hunk[] = f.hunks.filter((h) => h.lines.map(isNew).some(Boolean));
    // Lines that were in the reviewed patch and are gone now (a change was undone) count too.
    const undone = [...seen.values()].some((n) => n > 0);
    if (!hunks.length && !undone && f.binary === prev.binary) {
      unchanged.push(f.path);
      continue;
    }
    const lines = hunks.flatMap((h) => h.lines);
    kept.push({ ...f, hunks, additions: lines.filter((l) => l.type === 'add').length, deletions: lines.filter((l) => l.type === 'del').length });
    files.push({ path: f.path, status: 'changed' });
  }
  return { diff: formatDiff(kept), files, dropped: [...new Set([...old.values()].map((f) => f.path))], unchanged };
}
