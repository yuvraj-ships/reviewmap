import { describe, expect, it } from 'vitest';
import { analyze } from '../src/core/analyze.js';
import { groupAreas, stemOf } from '../src/core/areas.js';
import { declared, dependencyChanges, describeChanges, suggestTitle } from '../src/core/describe.js';
import { checkScope, scopePrompt, wordsOf } from '../src/core/scope.js';
import { planSplit, splitCommands } from '../src/core/split.js';
import { parseDiff } from '../src/core/diff.js';
import { diff } from '../src/samples/index.js';

const lines = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `export const ${prefix}${i} = ${i};`);

// A feature branch that also drifted into other places.
const branch = diff([
  { path: 'src/billing/refund.ts', content: ['export async function refundOrder(orderId: string) {', '  return stripe.refunds.create({ payment_intent: orderId });', '}', ...lines(260, 'r')] },
  { path: 'src/billing/refund.test.ts', content: ["import { refundOrder } from './refund';", "it('refunds', async () => {", "  expect(await refundOrder('o1')).toBeTruthy();", '});'] },
  { path: 'src/orders/OrderPage.tsx', hunks: [{ at: [1, 1], lines: ["+import { refundOrder } from '../billing/refund';", ' export function OrderPage() {', '+  const onRefund = () => refundOrder(id);', '   return null;'] }] },
  { path: 'src/profile/avatar.ts', content: ['export function resizeAvatar(img: Blob) {', '  return img;', '}', ...lines(200, 'a')] },
  { path: 'src/utils/format.ts', hunks: [{ at: [3, 3], lines: ['-export const x=1', '+export const x = 1'] }] },
  { path: 'package.json', hunks: [{ at: [10, 10], lines: ['   "dependencies": {', '-    "stripe": "^14.0.0",', '+    "stripe": "^15.2.0",', '+    "zod": "^3.23.0",', '     "react": "^18.2.0"'] }] },
  { path: 'package-lock.json', hunks: [{ at: [1, 1], lines: ['-  "version": "1"', '+  "version": "2"'] }] },
  { path: 'db/migrations/0042_refunds.sql', content: ['CREATE TABLE refunds (id uuid primary key, order_id uuid not null);'] },
  { path: '.github/workflows/ci.yml', hunks: [{ at: [5, 5], lines: ['-    runs-on: ubuntu-22.04', '+    runs-on: ubuntu-24.04'] }] },
  { path: 'docs/refunds.md', content: ['# Refunds', '', 'How refunds work.'] },
]);
const r = analyze(branch);

describe('areas', () => {
  it('names files the way people do', () => {
    expect(stemOf('src/billing/refund.test.ts')).toBe('refund');
    expect(stemOf('tests/test_refund.py')).toBe('refund');
    expect(stemOf('pkg/refund_test.go')).toBe('refund');
    expect(stemOf('RefundTests.cs')).toBe('refund');
  });

  it('groups by feature, keeps tests with their code and pulls out deps, db, config and docs', () => {
    const a = groupAreas(r);
    const by = Object.fromEntries(a.map((x) => [x.key, x.files.map((f) => f.file.path).sort()]));
    expect(by.billing).toEqual(['src/billing/refund.test.ts', 'src/billing/refund.ts']);
    expect(by.deps).toEqual(['package-lock.json', 'package.json']);
    expect(by.db).toEqual(['db/migrations/0042_refunds.sql']);
    expect(by.config).toEqual(['.github/workflows/ci.yml']);
    expect(by.docs).toEqual(['docs/refunds.md']);
    expect(by.moves).toEqual(['src/utils/format.ts']);
  });
});

describe('split', () => {
  it('suggests parts in a sensible order', () => {
    const p = planSplit(r);
    expect(p.worth).toBe(true);
    const titles = p.parts.map((x) => x.title);
    expect(titles[0]).toBe('Moves and formatting');
    expect(titles.indexOf('Dependencies')).toBeLessThan(titles.indexOf('Changes in billing'));
    expect(titles.indexOf('Database changes')).toBeLessThan(titles.indexOf('Changes in billing'));
    expect(titles[titles.length - 1]).toBe('Docs');
    expect(p.parts.flatMap((x) => x.files).sort()).toEqual(r.files.map((f) => f.file.path).sort());
  });

  it('says a small change needs no split', () => {
    const p = planSplit(analyze(diff([{ path: 'src/a.ts', hunks: [{ at: [1, 1], lines: ['-a', '+b'] }] }])));
    expect(p.worth).toBe(false);
    expect(p.reason).toContain('small enough');
  });

  it('writes stacked git commands, removing deleted and renamed-away files', () => {
    const d = diff([
      { path: 'src/a/new name.ts', from: 'src/a/old.ts', status: 'renamed', hunks: [{ at: [1, 1], lines: ['-x', '+y'] }] },
      { path: 'src/b/gone.ts', status: 'deleted', hunks: [{ at: [1, 0], lines: ['-bye'] }] },
    ]);
    const cmds = splitCommands(planSplit(analyze(d)), 'main', 'feat');
    expect(cmds).toContain("git checkout feat -- 'src/a/new name.ts'");
    expect(cmds).toContain('git rm -q --ignore-unmatch -- src/a/old.ts');
    expect(cmds).toContain('git rm -q --ignore-unmatch -- src/b/gone.ts');
    expect(cmds).not.toContain('git checkout feat -- src/b/gone.ts');
    expect(cmds).toMatch(/git switch -c split\/2-\S+ split\/1-/);
  });
});

describe('PR description', () => {
  it('finds declared names and leaves changed ones out', () => {
    const [f] = parseDiff(diff([{ path: 'a.ts', hunks: [{ at: [1, 1], lines: ['-export function keep(a) {', '+export function keep(a, b) {', '+export const added = 1;', '-def gone():'] }] }]));
    expect(declared(f!)).toEqual([['added'], ['gone']]);
  });

  it('reads dependency changes', () => {
    const d = dependencyChanges(r.files.map((f) => f.file));
    expect(d).toContainEqual({ name: 'stripe', from: '^14.0.0', to: '^15.2.0', file: 'package.json' });
    expect(d).toContainEqual({ name: 'zod', to: '^3.23.0', file: 'package.json' });
    expect(d.find((x) => x.name === 'react')).toBeUndefined();
    const py = dependencyChanges(parseDiff(diff([{ path: 'requirements.txt', hunks: [{ at: [1, 1], lines: ['-requests==2.31.0', '+requests==2.32.3', '+httpx>=0.27'] }] }])));
    expect(py.map((x) => `${x.name} ${x.from ?? ''}>${x.to ?? ''}`)).toEqual(['requests ==2.31.0>==2.32.3', 'httpx >>=0.27']);
  });

  it('writes a description that says what the diff shows', () => {
    const md = describeChanges(r);
    expect(md).toContain('## Why');
    expect(md).toMatch(/\*\*billing\*\*: adds `refund\.ts`.*New: `refundOrder`/);
    expect(md).toContain('(with 1 test file)');
    expect(md).toContain('Updates `stripe` ^14.0.0 → ^15.2.0');
    expect(md).toContain('Adds `zod` ^3.23.0');
    expect(md).toContain('## Database');
    expect(md).toContain('Adds `refund.test.ts`');
    expect(md).not.toMatch(/\n{3}/);
    expect(suggestTitle(r)).toMatch(/^Add /);
  });
});

describe('scope', () => {
  it('splits words like code does', () => {
    expect(wordsOf('refundOrder in OrderPage')).toEqual(['pay', 'cart', 'page']);
    expect(wordsOf('Add a login page')).toContain('auth');
  });

  it('flags files unrelated to the task and keeps tests, imports and deps', () => {
    const s = checkScope(r, 'Let customers refund an order from the order page');
    const out = s.unrelated.map((f) => f.path);
    expect(out).toContain('src/profile/avatar.ts');
    expect(out).toContain('src/utils/format.ts');
    expect(out).toContain('.github/workflows/ci.yml');
    for (const p of ['src/billing/refund.ts', 'src/billing/refund.test.ts', 'src/orders/OrderPage.tsx', 'package.json', 'package-lock.json', 'db/migrations/0042_refunds.sql', 'docs/refunds.md'])
      expect(out, p).not.toContain(p);
    expect(s.unrelated.find((f) => f.path === 'src/utils/format.ts')!.why).toContain('reformatted');
    expect(scopePrompt(s)).toContain('src/profile/avatar.ts');
  });

  it('flags nothing when the task matches no file at all', () => {
    const s = checkScope(r, 'Improve the onboarding wizard copy');
    expect(s.noMatch).toBe(true);
    expect(s.unrelated).toEqual([]);
    expect(checkScope(r, 'fix').headline).toContain('more words');
  });
});
