/**
 * The parts of the VS Code extension that don't need VS Code: turning reports into line notes for
 * the Problems panel and text for the status bar. Kept apart so they can be tested with vitest.
 */
import type { CheatReport } from '../../src/core/cheat.js';
import { CONFIDENCE_LABEL, confidenceOf, type ShipFinding, type ShipReport } from '../../src/core/ship/index.js';
import { reviewOrder, verdict } from '../../src/core/summary.js';
import type { FileReport, Level, Report, Severity } from '../../src/core/types.js';

export type NoteLevel = 'error' | 'warning' | 'info' | 'hint';

/** One flag on one line of one file, ready to become a VS Code diagnostic. */
export interface LineNote {
  /** Repo-relative path. */
  path: string;
  /** 1-based line. */
  line: number;
  level: NoteLevel;
  message: string;
  code: string;
}

export type MinSetting = 'off' | 'low' | 'medium' | 'high' | 'critical';
const MIN: Record<MinSetting, number> = { off: 99, low: 1, medium: 2, high: 3, critical: 4 };

const reviewLevel = (s: Severity): NoteLevel => (s >= 3 ? 'warning' : s === 2 ? 'info' : 'hint');

/** Review flags on lines that exist in the working copy (removed lines have nowhere to go). */
export function reviewNotes(r: Report, min: MinSetting = 'medium'): LineNote[] {
  const out: LineNote[] = [];
  for (const f of r.files)
    for (const x of f.findings) {
      if (!x.line || x.lineType === 'del' || x.severity < MIN[min]) continue;
      out.push({ path: x.path ?? f.file.path, line: x.line, level: reviewLevel(x.severity), message: `${x.title}. ${x.why} Check: ${x.check}`, code: x.rule });
    }
  return out;
}

/** "Did the AI cheat?" findings. These are always shown: they're the ones agents hide. */
export function cheatNotes(c: CheatReport | undefined): LineNote[] {
  if (!c) return [];
  return c.findings
    .filter((f) => f.line)
    .map((f) => ({ path: f.path, line: f.line!, level: f.severity === 'low' ? 'info' : 'warning', message: `Did the AI cheat? ${f.title}. ${f.what}`, code: f.id }));
}

/** Review and cheat notes together; where both flag the same line, the cheat note says it better. */
export function mergeNotes(review: LineNote[], cheat: LineNote[]): LineNote[] {
  const taken = new Set(cheat.map((n) => `${n.path}:${n.line}`));
  return [...cheat, ...review.filter((n) => !taken.has(`${n.path}:${n.line}`))];
}

/** Launch check findings. Critical ones are errors: they get apps hacked. */
export function shipNotes(s: ShipReport): LineNote[] {
  return s.findings
    .filter((f) => f.path)
    .map((f) => ({
      path: f.path!,
      line: f.line ?? 1,
      level: f.severity === 'critical' ? 'error' : f.severity === 'high' ? 'warning' : 'info',
      message: `${f.title.replace(/`/g, '')} (${CONFIDENCE_LABEL[confidenceOf(f)].toLowerCase()}). ${f.what} Fix: ${f.fix.join(' ')}`,
      code: f.check,
    }));
}

const LABEL: Record<Level, string> = { critical: 'Critical', high: 'Careful', medium: 'Look', low: 'Glance', skip: 'Skip' };

/** Status bar text and tooltip. */
export function statusText(r: Report | undefined, cheat?: CheatReport): { text: string; tooltip: string } {
  if (!r) return { text: '$(map) Review Map', tooltip: 'Review Map: no changes yet' };
  if (!r.files.length) return { text: '$(map) No changes', tooltip: 'Review Map: nothing changed compared with the base' };
  const n = reviewOrder(r).length;
  const cheatBit = cheat && cheat.verdict !== 'clean' ? ` $(warning) ${cheat.verdict === 'cheated' ? 'cheated' : 'shortcuts'}` : '';
  return {
    text: `$(map) ${LABEL[r.level]} · ${n} to review${cheatBit}`,
    tooltip: `Review Map: ${verdict(r)} About ${r.minutes} min.${cheat && cheat.verdict !== 'clean' ? `\nDid the AI cheat? ${cheat.headline}` : ''}`,
  };
}

/** A key for "I reviewed this file" that resets when the file's changes do. */
export function reviewKey(f: FileReport): string {
  let hash = 0;
  for (const h of f.file.hunks) for (const l of h.lines) if (l.type !== 'ctx') for (let i = 0; i < l.text.length; i++) hash = (hash * 31 + l.text.charCodeAt(i)) | 0;
  return `${f.file.path}#${f.file.additions}-${f.file.deletions}-${hash >>> 0}`;
}

/** Launch check findings on these lines of a file (1-based, inclusive): what a quick fix on those lines can mark as fine. */
export function shipFindingsIn(findings: ShipFinding[], path: string, from: number, to: number): ShipFinding[] {
  return findings.filter((f) => f.path === path && (f.line ?? 1) >= from && (f.line ?? 1) <= to);
}
