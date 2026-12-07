import { describe, expect, it } from 'vitest';
import { decodeShared, encodeShared, shareTitle, toShared } from '../src/core/share.js';
import { runShip } from '../src/core/ship/index.js';
import { vibeApp } from '../src/samples/vibeapp.js';

const report = runShip(vibeApp());
const day = new Date('2026-12-07T10:00:00Z');

describe('share links', () => {
  it('round-trips a launch check summary', async () => {
    const s = toShared(report, false, day);
    const back = await decodeShared(await encodeShared(s));
    expect(back).toMatchObject({ score: report.score, verdict: report.verdict, date: '2026-12-07', scanned: report.scanned });
    expect(back!.findings).toHaveLength(report.findings.length);
    expect(back!.checks.map((c) => c.n)).toEqual(report.checks.map((c) => c.name));
  });

  it('leaves out file paths and routes unless asked', async () => {
    const plain = toShared(report, false, day);
    const json = JSON.stringify(plain);
    expect(plain.project).toBeUndefined();
    expect(plain.findings.every((f) => f.p === undefined && f.l === undefined)).toBe(true);
    for (const f of report.findings) if (f.path?.includes('/')) expect(json).not.toContain(f.path);
    expect(json).not.toMatch(/\/api\//);

    const team = toShared(report, true, day);
    expect(team.project).toBe(report.project);
    expect(team.findings.some((f) => f.p)).toBe(true);
  });

  it('never carries code or anything that looks like a key', () => {
    const json = JSON.stringify(toShared(report, true, day));
    for (const f of report.findings) if (f.excerpt) expect(json).not.toContain(f.excerpt);
    // Built at runtime so the repo never holds key-shaped text.
    const fakeKey = ['sk', 'live', '51H' + 'abcdefghij'.repeat(2)].join('_');
    expect(shareTitle({ title: `Key ${fakeKey} in code`, path: 'a.ts' }, true)).toBe('Key … in code');
    expect(shareTitle({ title: '.env.local isn’t ignored by git', path: '.env.local' }, false)).toBe('A file isn’t ignored by git');
    expect(shareTitle({ title: 'Admin route with no login check: /api/admin/users', path: 'app/api/admin/users/route.ts' }, false)).toBe('Admin route with no login check');
  });

  it('stays short enough to post', async () => {
    const data = await encodeShared(toShared(report, true, day));
    expect(data).toMatch(/^[\w-]+$/);
    expect(data.length).toBeLessThan(3000);
  });

  it('rejects broken or made-up links', async () => {
    expect(await decodeShared('not-a-real-link')).toBeUndefined();
    expect(await decodeShared('abc$%')).toBeUndefined();
    const good = await encodeShared(toShared(report, false, day));
    expect(await decodeShared(good.slice(0, good.length / 2))).toBeUndefined();
  });

  it('cleans what a hand-made link says', async () => {
    const evil = await encodeShared({
      v: 1,
      score: 900,
      verdict: 'x'.repeat(5000),
      stack: [],
      scanned: -5,
      date: '<script>',
      findings: [{ s: 'urgent' as never, t: 'bad' }, { s: 'low', t: 'ok' }],
      checks: [{ n: 'c', st: 'maybe' as never, c: 1 }],
    });
    const s = (await decodeShared(evil))!;
    expect(s.score).toBe(100);
    expect(s.verdict.length).toBe(200);
    expect(s.scanned).toBe(0);
    expect(s.date).toBe('');
    expect(s.findings).toEqual([{ s: 'low', t: 'ok', p: undefined, l: undefined }]);
    expect(s.checks).toEqual([]);
  });
});
