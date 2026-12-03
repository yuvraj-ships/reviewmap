import type { FileReport, Level, Report } from './types.js';
import { LEVEL_RANK } from './analyze.js';

export const LEVEL_LABEL: Record<Level, string> = { critical: 'Critical', high: 'Careful', medium: 'Look', low: 'Glance', skip: 'Skip' };

export const SITE = 'https://yuvraj-ships.github.io/reviewmap/';

export function noiseText(f: FileReport): string {
  switch (f.noise) {
    case 'formatting':
      return 'only whitespace and formatting changed';
    case 'rename':
      return 'renamed, content unchanged';
    case undefined:
      return 'nothing to review';
    case 'lockfile':
      return 'lockfile';
    case 'ignored':
      return 'ignored in .reviewmap.json';
    default:
      return `${f.noise} file`;
  }
}

/** Files that need review, riskiest first. */
export function reviewOrder(r: Report): FileReport[] {
  return r.files.filter((f) => f.level !== 'skip');
}

export function carefulCount(r: Report): number {
  return r.files.filter((f) => LEVEL_RANK[f.level] >= LEVEL_RANK.high).length;
}

/** One sentence that says how worried to be. */
export function verdict(r: Report): string {
  const careful = carefulCount(r);
  if (careful > 0) return `${careful} file${careful === 1 ? '' : 's'} need${careful === 1 ? 's' : ''} a careful look.`;
  if (reviewOrder(r).length) return 'Nothing alarming. A normal read-through is enough.';
  return 'Only generated files and formatting. Nothing to review.';
}

export function minutesText(m: number): string {
  if (m < 2) return 'a minute or two';
  if (m < 60) return `about ${Math.round(m)} min`;
  const hours = Math.round(m / 30) / 2;
  return `about ${hours} hour${hours === 1 ? '' : 's'}`;
}

/** Whether the pull request as a whole reaches a level, so CI can fail on "high or worse". */
export function atLeast(r: Report, level: Level): boolean {
  return LEVEL_RANK[r.level] >= LEVEL_RANK[level];
}
