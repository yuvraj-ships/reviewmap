import { describe, expect, it } from 'vitest';
import { parseDiff } from '../src/core/diff.js';
import { analyze, checklistMarkdown } from '../src/core/analyze.js';
import { kindOf } from '../src/core/classify.js';
import { SAMPLES } from '../src/samples/index.js';

const sample = (id: string) => SAMPLES.find((s) => s.id === id)!.diff;
const rulesIn = (path: string, d: string) => analyze(d).files.find((f) => f.file.path === path)!.findings.map((f) => f.rule);

describe('parseDiff', () => {
  it('reads a git diff with new, deleted, renamed and binary files', () => {
    const files = parseDiff(
      [
        'commit abc123',
        'Author: Someone',
        '',
        '    message line that looks like --- a/fake',
        'diff --git a/old.txt b/new.txt',
        'similarity index 90%',
        'rename from old.txt',
        'rename to new.txt',
        'diff --git a/gone.js b/gone.js',
        'deleted file mode 100644',
        '--- a/gone.js',
        '+++ /dev/null',
        '@@ -1,2 +0,0 @@',
        '-const a = 1;',
        '-const b = 2;',
        'diff --git a/logo.png b/logo.png',
        'Binary files a/logo.png and b/logo.png differ',
        'diff --git a/src/x.ts b/src/x.ts',
        '--- a/src/x.ts',
        '+++ b/src/x.ts',
        '@@ -10,3 +10,4 @@ function run() {',
        ' keep',
        '-old',
        '+new',
        '+--- not a header, just content',
        ' keep2',
        '\\ No newline at end of file',
      ].join('\n'),
    );
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ['new.txt', 'renamed'],
      ['gone.js', 'deleted'],
      ['logo.png', 'modified'],
      ['src/x.ts', 'modified'],
    ]);
    expect(files[2]!.binary).toBe(true);
    const x = files[3]!;
    expect([x.additions, x.deletions]).toEqual([2, 1]);
    expect(x.hunks[0]!.section).toBe('function run() {');
    expect(x.hunks[0]!.lines.map((l) => [l.type, l.oldNo, l.newNo])).toEqual([
      ['ctx', 10, 10],
      ['del', 11, undefined],
      ['add', undefined, 11],
      ['add', undefined, 12],
      ['ctx', 12, 13],
    ]);
  });

  it('reads a plain diff -u without git headers', () => {
    const files = parseDiff('--- a.txt\t2026-01-01\n+++ b.txt\t2026-01-02\n@@ -1 +1 @@\n-x\n+y\n');
    expect(files).toHaveLength(1);
    expect(files[0]!.path).toBe('b.txt');
  });

  it('handles Windows line endings', () => {
    expect(parseDiff('--- a/f.js\r\n+++ b/f.js\r\n@@ -1 +1 @@\r\n-a\r\n+b\r\n')[0]!.additions).toBe(1);
  });
});

describe('classify', () => {
  const k = (path: string) => kindOf({ path, oldPath: path, newPath: path, status: 'modified', binary: false, hunks: [], additions: 0, deletions: 0 });
  it.each([
    ['package-lock.json', 'lockfile'],
    ['go.sum', 'lockfile'],
    ['dist/app.min.js', 'generated'],
    ['src/__snapshots__/a.snap', 'generated'],
    ['src/user.test.ts', 'test'],
    ['pkg/user_test.go', 'test'],
    ['tests/test_login.py', 'test'],
    ['db/migrations/001_init.sql', 'migration'],
    ['.github/workflows/ci.yml', 'config'],
    ['Dockerfile', 'config'],
    ['README.md', 'docs'],
    ['src/server/app.py', 'code'],
    ['public/logo.png', 'asset'],
  ])('%s → %s', (path, kind) => expect(k(path)).toBe(kind));
});

describe('rules on the refund sample', () => {
  const d = sample('refund');
  it('flags the risky endpoint', () => {
    expect(rulesIn('src/api/payments/refund.ts', d)).toEqual(
      expect.arrayContaining(['payment-code', 'sql-built-from-strings', 'money-float', 'empty-catch', 'debug-leftover', 'any-type', 'todo-added', 'network-call', 'copy-paste']),
    );
  });
  it('notices the removed permission check', () => {
    expect(rulesIn('src/middleware/auth.ts', d)).toEqual(expect.arrayContaining(['auth-code', 'checks-disabled']));
  });
  it('catches destructive and unsafe migrations', () => {
    expect(rulesIn('db/migrations/20261203_add_refunds.sql', d)).toEqual(expect.arrayContaining(['migration', 'destructive-sql', 'not-null-no-default']));
  });
  it('catches skipped tests and removed assertions', () => {
    expect(rulesIn('tests/payments.test.ts', d)).toEqual(expect.arrayContaining(['test-skipped', 'assertion-removed']));
  });
  it('catches the install script and the new package, but not existing ones', () => {
    const r = analyze(d).files.find((f) => f.file.path === 'package.json')!;
    expect(r.findings.map((f) => f.rule)).toEqual(expect.arrayContaining(['install-script', 'new-dependency']));
    expect(r.findings.filter((f) => f.rule === 'new-dependency')).toHaveLength(1);
  });
  it('skips the lockfile and ranks the riskiest files first', () => {
    const r = analyze(d);
    expect(r.files.find((f) => f.file.path === 'package-lock.json')!.level).toBe('skip');
    expect(r.level).toBe('critical');
    expect(r.files[0]!.level).toBe('critical');
    expect(r.files.at(-1)!.level).toBe('skip');
  });
  it('warns about new code without tests and builds a checklist', () => {
    const r = analyze(d);
    expect(r.checklist.length).toBeGreaterThan(5);
    const md = checklistMarkdown(r);
    expect(md).toContain('- [ ]');
    expect(md).toContain('`src/api/payments/refund.ts`');
  });
});

describe('rules on the login sample', () => {
  const d = sample('login');
  it('finds the auth problems', () => {
    expect(rulesIn('server/auth/session.py', d)).toEqual(expect.arrayContaining(['auth-code', 'weak-random', 'weak-hash', 'error-handling-removed']));
    expect(rulesIn('server/app.py', d)).toContain('cors-wide-open');
    expect(rulesIn('server/views/profile.py', d)).toContain('raw-html');
    expect(rulesIn('.github/workflows/deploy.yml', d)).toEqual(expect.arrayContaining(['ci-workflow', 'pull-request-target']));
  });
});

describe('noise on the tidy sample', () => {
  const r = analyze(sample('tidy'));
  it('skips formatting, renames, lockfiles and leaves little to review', () => {
    const level = (p: string) => r.files.find((f) => f.file.path === p)!;
    expect(level('src/utils/format.ts').noise).toBe('formatting');
    expect(level('src/components/Card.tsx').noise).toBe('rename');
    expect(level('pnpm-lock.yaml').level).toBe('skip');
    expect(r.totals.skippedFiles).toBe(3);
    expect(r.level === 'low' || r.level === 'medium').toBe(true);
  });
});

describe('false positives stay quiet', () => {
  const one = (path: string, line: string) =>
    analyze(`diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,0 +1,1 @@\n+${line}\n`).files[0]!.findings.map((f) => f.rule);
  it.each([
    ['src/config.ts', 'const apiKey = process.env.API_KEY;'],
    ['src/a.ts', "const label = 'Select a plan';"],
    ['src/b.py', 'items = [x for x in rows if x.price > 0]'],
    ['src/c.ts', 'export const PAGE_SIZE = 20;'],
  ])('%s: %s', (path, line) => {
    expect(one(path, line).filter((r) => !['time-zone', 'regex-change'].includes(r))).toEqual([]);
  });
  it('still catches a real key', () => {
    // reviewmap-ignore: a made-up key to test detection
    expect(one('src/d.ts', "const key = 'AKIAIOSFODNN7EXAMPLQ';")).toContain('secret-in-code');
  });
});
