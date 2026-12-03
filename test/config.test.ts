// reviewmap-ignore-file: holds example diffs with shortcuts in them.
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/core/analyze.js';
import { detectCheats } from '../src/core/cheat.js';
import { globToRegExp, loadConfig, NO_CONFIG } from '../src/core/config.js';
import { formatDiff, sinceReview } from '../src/core/interdiff.js';
import { parseDiff } from '../src/core/diff.js';
import { diff } from '../src/samples/index.js';

const cfg = (o: object) => loadConfig(JSON.stringify(o));

describe('.reviewmap.json', () => {
  it('matches globs the way .gitignore does', () => {
    const t = (g: string, p: string) => globToRegExp(g).test(p);
    expect(t('*.snap', 'src/a/__snapshots__/x.snap')).toBe(true);
    expect(t('docs/**', 'docs/guide/intro.md')).toBe(true);
    expect(t('docs/**', 'src/docs/x.md')).toBe(false);
    expect(t('docs/', 'docs/a.md')).toBe(true);
    expect(t('src/*.ts', 'src/a.ts')).toBe(true);
    expect(t('src/*.ts', 'src/deep/a.ts')).toBe(false);
    expect(t('src/**/*.ts', 'src/a.ts')).toBe(true);
    expect(t('src/**/*.ts', 'src/deep/er/a.ts')).toBe(true);
    expect(t('generated', 'lib/generated/x.js')).toBe(true);
    expect(t('a.b', 'axb')).toBe(false);
  });

  it('returns nothing for an empty file and reports broken ones', () => {
    expect(loadConfig('')).toBe(NO_CONFIG);
    expect(loadConfig('{ nope').errors[0]).toContain('not valid JSON');
    expect(loadConfig('[]').errors[0]).toContain('JSON object');
    const c = cfg({ ignores: [], rules: { 'todo-added': 'loud' }, watch: { 'x/**': 'huge' }, custom: [{ id: 'a' }, { id: 'b', title: 'B', pattern: '(' }] });
    expect(c.errors.join('\n')).toMatch(/Unknown setting "ignores"/);
    expect(c.errors.join('\n')).toMatch(/rules\.todo-added/);
    expect(c.errors.join('\n')).toMatch(/watch\."x\/\*\*"/);
    expect(c.errors.join('\n')).toMatch(/custom\[0\] needs/);
    expect(c.errors.join('\n')).toMatch(/custom\[1\] \(b\)/);
  });

  const d = diff([
    { path: 'src/api/users.ts', hunks: [{ at: [10, 10], lines: [' export async function list() {', '+  // TODO: paginate', '+  const rows = await db.query(`select * from users`);', '   return rows;'] }] },
    { path: 'docs/notes.md', content: ['# Notes', '', 'eval(x) is mentioned here'] },
    { path: 'src/billing/plan.ts', hunks: [{ at: [3, 3], lines: ['-const NAME = "Pro";', '+const NAME = "Pro plan";'] }] },
  ]);

  it('ignores paths, turns rules off, changes severity, watches paths and runs custom rules', () => {
    const plain = analyze(d);
    expect(plain.files.find((f) => f.file.path === 'src/api/users.ts')!.findings.map((f) => f.rule)).toContain('todo-added');

    const r = analyze(
      d,
      cfg({
        ignore: ['docs/**'],
        rules: { 'todo-added': 'off', 'network-call': 'high' },
        watch: { 'src/billing/**': 'critical' },
        custom: [{ id: 'no-direct-db', title: 'Talks to the database directly', pattern: 'db\\.query\\(', paths: ['src/api/**'], severity: 'high' }],
      }),
    );
    const docs = r.files.find((f) => f.file.path === 'docs/notes.md')!;
    expect(docs.level).toBe('skip');
    expect(docs.noise).toBe('ignored');
    expect(docs.findings).toEqual([]);

    const users = r.files.find((f) => f.file.path === 'src/api/users.ts')!;
    const ids = users.findings.map((f) => f.rule);
    expect(ids).not.toContain('todo-added');
    expect(ids).toContain('no-direct-db');
    expect(users.findings.find((f) => f.rule === 'no-direct-db')!.severity).toBe(3);

    const billing = r.files.find((f) => f.file.path === 'src/billing/plan.ts')!;
    expect(billing.findings.map((f) => f.rule)).toContain('watched-path');
    expect(billing.level).toBe('critical');
  });

  it('applies to the cheat check too', () => {
    const t = diff([{ path: 'test/a.test.ts', hunks: [{ at: [1, 1], lines: ["-it('works', () => {", "+it.skip('works', () => {", '   expect(1).toBe(1);'] }] }]);
    expect(detectCheats(t).findings.map((f) => f.id)).toContain('test-skipped');
    expect(detectCheats(t, cfg({ rules: { 'test-skipped': 'off' } })).findings.map((f) => f.id)).not.toContain('test-skipped');
    expect(detectCheats(t, cfg({ ignore: ['test/'] })).findings).toEqual([]);
  });
});

describe('since last review', () => {
  const reviewed = diff([
    { path: 'src/a.ts', hunks: [{ at: [1, 1], lines: [' one', '-two', '+TWO', ' three'] }] },
    { path: 'src/b.ts', hunks: [{ at: [5, 5], lines: [' x', '+added in review', ' y'] }] },
    { path: 'src/gone.ts', content: ['export {}'] },
  ]);

  it('round-trips a diff', () => {
    const files = parseDiff(reviewed);
    expect(parseDiff(formatDiff(files)).map((f) => [f.path, f.additions, f.deletions])).toEqual(files.map((f) => [f.path, f.additions, f.deletions]));
  });

  it('ignores a rebase that only moved lines', () => {
    // Same changes, but the base moved so line numbers shifted.
    const rebased = diff([
      { path: 'src/a.ts', hunks: [{ at: [40, 40], lines: [' one', '-two', '+TWO', ' three'] }] },
      { path: 'src/b.ts', hunks: [{ at: [90, 90], lines: [' x', '+added in review', ' y'] }] },
      { path: 'src/gone.ts', content: ['export {}'] },
    ]);
    const s = sinceReview(reviewed, rebased);
    expect(s.files).toEqual([]);
    expect(s.diff).toBe('');
    expect(s.unchanged.sort()).toEqual(['src/a.ts', 'src/b.ts', 'src/gone.ts']);
  });

  it('keeps only new work: new files, changed hunks, undone changes and dropped files', () => {
    const now = diff([
      { path: 'src/a.ts', hunks: [{ at: [1, 1], lines: [' one', '-two', '+TWO', ' three'] }, { at: [20, 20], lines: [' a', '+fixed after review', ' b'] }] },
      { path: 'src/b.ts', hunks: [] },
      { path: 'src/new.ts', content: ['export const n = 1;'] },
    ]);
    const s = sinceReview(reviewed, now);
    expect(s.files).toEqual([
      { path: 'src/a.ts', status: 'changed' },
      { path: 'src/b.ts', status: 'changed' },
      { path: 'src/new.ts', status: 'new' },
    ]);
    expect(s.dropped).toEqual(['src/gone.ts']);
    const a = parseDiff(s.diff).find((f) => f.path === 'src/a.ts')!;
    expect(a.hunks).toHaveLength(1);
    expect(a.additions).toBe(1);
    expect(s.diff).toContain('+fixed after review');
    expect(s.diff).not.toContain('+TWO');
    expect(analyze(s.diff).files.map((f) => f.file.path).sort()).toEqual(['src/a.ts', 'src/b.ts', 'src/new.ts']);
  });
});
