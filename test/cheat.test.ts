import { describe, expect, it } from 'vitest';
import { cheatPrompt, cheatShareText, detectCheats } from '../src/core/cheat.js';
import { cheatSample } from '../src/samples/cheat.js';
import { SAMPLES, diff } from '../src/samples/index.js';

const ids = (d: string) => detectCheats(d).findings.map((f) => f.id);

describe('did the AI cheat', () => {
  it('catches every trick in the example', () => {
    const r = detectCheats(cheatSample);
    const found = new Set(r.findings.map((f) => f.id));
    for (const id of ['test-skipped', 'assertion-weakened', 'expectation-changed', 'trivial-assertion', 'test-special-case', 'hard-coded-answer', 'placeholder', 'checker-silenced', 'error-swallowed', 'config-loosened', 'ci-weakened']) {
      expect(found, id).toContain(id);
    }
    expect(r.verdict).toBe('cheated');
    expect(cheatPrompt(r)).toContain('Turn it back on');
    expect(cheatShareText(r, 'https://x')).not.toContain('discount');
  });

  it('gives an honest change a clean bill', () => {
    const d = diff([
      { path: 'src/sum.ts', hunks: [{ at: [1, 1], lines: ['-export const sum = (a, b) => a - b;', '+export const sum = (a: number, b: number) => a + b;'] }] },
      { path: 'test/sum.test.ts', content: ["import { sum } from '../src/sum';", "it('adds', () => {", '  expect(sum(2, 3)).toBe(5);', '  expect(sum(-1, 1)).toBe(0);', '});'] },
    ]);
    const r = detectCheats(d);
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe('clean');
    expect(r.honest.join(' ')).toContain('Added 2 new assertions');
  });

  it('does not flag moved code or the review samples heavily', () => {
    const d = diff([
      { path: 'test/a.test.ts', status: 'deleted', hunks: [{ at: [1, 0], lines: ["-it('x', () => { expect(f()).toBe(1); });"] }] },
      { path: 'test/b.test.ts', content: ["it('x', () => { expect(f()).toBe(1); });"] },
    ]);
    expect(ids(d)).toEqual(['test-file-deleted']);
    const v = Object.fromEntries(SAMPLES.map((s) => [s.id, detectCheats(s.diff).verdict]));
    expect(v).toEqual({ refund: 'cheated', login: 'clean', tidy: 'clean' });
  });

  it('spots removed CI steps, deleted tests, excluded tests and lowered coverage', () => {
    const d = diff([
      { path: '.github/workflows/ci.yml', hunks: [{ at: [5, 5], lines: ['   - run: npm ci', '-  - run: npx vitest run', '   - run: npm run build'] }] },
      { path: 'tests/test_pay.py', status: 'deleted', hunks: [{ at: [1, 0], lines: ['-def test_pay():', '-    assert pay(1) == 1'] }] },
      { path: 'vitest.config.ts', hunks: [{ at: [3, 3], lines: ['   test: {', "+    exclude: ['test/slow.test.ts'],", '-    coverage: { thresholds: { lines: 90 } },', '+    coverage: { thresholds: { lines: 40 } },', '   },'] }] },
      { path: 'package.json', hunks: [{ at: [6, 6], lines: ['-    "test": "vitest run",', '+    "test": "echo ok",'] }] },
    ]);
    const found = ids(d);
    for (const id of ['ci-step-removed', 'test-file-deleted', 'tests-excluded', 'coverage-lowered', 'script-neutered']) expect(found, id).toContain(id);
  });

  it('respects reviewmap-ignore', () => {
    const d = diff([{ path: 'src/a.ts', hunks: [{ at: [1, 1], lines: ['+// reviewmap-ignore: generated types are wrong upstream', '+// @ts-ignore', '+x.y();'] }] }]);
    expect(ids(d)).toEqual([]);
  });
});
