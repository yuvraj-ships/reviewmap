// reviewmap-ignore-file: holds example diffs with shortcuts in them.
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/core/analyze.js';
import { detectCheats } from '../src/core/cheat.js';
import { runShip } from '../src/core/ship/index.js';
import { vibeApp } from '../src/samples/vibeapp.js';
import { SAMPLES, diff } from '../src/samples/index.js';
import { cheatNotes, reviewKey, reviewNotes, shipNotes, statusText } from '../vscode/src/model.js';

const refundDiff = SAMPLES.find((s) => s.id === 'refund')!.diff;
const refund = analyze(refundDiff);

describe('VS Code extension model', () => {
  it('puts review flags on added lines, filtered by level', () => {
    const all = reviewNotes(refund, 'low');
    const medium = reviewNotes(refund, 'medium');
    const high = reviewNotes(refund, 'high');
    expect(all.length).toBeGreaterThan(medium.length);
    expect(medium.length).toBeGreaterThanOrEqual(high.length);
    expect(high.every((n) => n.level === 'warning')).toBe(true);
    expect(all.every((n) => n.line > 0 && n.path && n.code)).toBe(true);
    expect(reviewNotes(refund, 'off')).toEqual([]);
    // Removed lines have no place in the working copy.
    const removedOnly = analyze(diff([{ path: 'src/a.ts', hunks: [{ at: [1, 1], lines: ['-  if (!user) throw new Error("no");', '   go();'] }] }]));
    expect(reviewNotes(removedOnly, 'low')).toEqual([]);
  });

  it('shows cheat findings and launch problems', () => {
    const t = diff([{ path: 'test/a.test.ts', hunks: [{ at: [1, 1], lines: ["-it('works', () => {", "+it.skip('works', () => {", '   expect(1).toBe(1);'] }] }]);
    const notes = cheatNotes(detectCheats(t));
    expect(notes.map((n) => n.code)).toContain('test-skipped');
    expect(notes[0]!.message).toMatch(/^Did the AI cheat\?/);
    expect(cheatNotes(undefined)).toEqual([]);
    const ship = shipNotes(runShip(vibeApp()));
    expect(ship.some((n) => n.level === 'error')).toBe(true);
    expect(ship.every((n) => n.line >= 1)).toBe(true);
  });

  it('writes the status bar', () => {
    expect(statusText(undefined).text).toBe('$(map) Review Map');
    expect(statusText(analyze('')).text).toBe('$(map) No changes');
    const s = statusText(refund, detectCheats(refundDiff));
    expect(s.text).toMatch(/^\$\(map\) Critical · \d+ to review \$\(warning\) cheated$/);
    expect(s.tooltip).toContain('Did the AI cheat?');
  });

  it('forgets "reviewed" when a file changes again', () => {
    const a = analyze(diff([{ path: 'src/a.ts', hunks: [{ at: [1, 1], lines: ['-x', '+y'] }] }])).files[0]!;
    const b = analyze(diff([{ path: 'src/a.ts', hunks: [{ at: [1, 1], lines: ['-x', '+z'] }] }])).files[0]!;
    const c = analyze(diff([{ path: 'src/a.ts', hunks: [{ at: [9, 9], lines: ['-x', '+y'] }] }])).files[0]!;
    expect(reviewKey(a)).not.toBe(reviewKey(b));
    expect(reviewKey(a)).toBe(reviewKey(c));
  });
});

describe('VS Code notes', () => {
  it('shows one note per line when the cheat check and a review rule agree', async () => {
    const { mergeNotes } = await import('../vscode/src/model.js');
    const t = diff([{ path: 'test/a.test.ts', hunks: [{ at: [1, 1], lines: ["-it('works', () => {", "+it.skip('works', () => {", '   expect(1).toBe(1);'] }] }]);
    const merged = mergeNotes(reviewNotes(analyze(t), 'low'), cheatNotes(detectCheats(t)));
    expect(merged.filter((n) => n.line === 1)).toHaveLength(1);
    expect(merged[0]!.message).toMatch(/^Did the AI cheat\?/);
  });
});
