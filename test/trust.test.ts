import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { badgeMarkdown, checkSite, confidenceOf, findingKey, markFine, runShip, unmarkFine, type Fetched } from '../src/core/ship/index.js';
import { addAllowRule, allowRuleFor, formatShipText } from '../src/node/ship.js';
import { vibeApp } from '../src/samples/vibeapp.js';
import { shipFindingsIn } from '../vscode/src/model.js';

const withConfig = (allow: unknown) => {
  const p = vibeApp();
  p.files.push({ path: '.reviewmap.json', text: JSON.stringify({ allow }) });
  return p;
};

describe('confidence', () => {
  const r = runShip(vibeApp());
  const of = (title: RegExp) => r.findings.find((f) => title.test(f.title))?.confidence;

  it('labels every finding', () => {
    expect(r.findings.every((f) => f.confidence)).toBe(true);
  });

  it('is certain about keys and open tables, less sure about patterns', () => {
    expect(of(/Stripe secret key/)).toBe('sure');
    expect(of(/Row Level Security/)).toBe('sure');
    expect(of(/Stripe webhook/)).toBe('sure');
    expect(of(/price comes from the shopper/)).toBe('likely');
    expect(of(/raw HTML/)).toBe('maybe');
    expect(of(/only in the browser/)).toBe('maybe');
    expect(of(/AI’s instructions/)).toBe('maybe');
  });

  it('is less sure about a route when middleware may protect it', () => {
    expect(confidenceOf({ check: 'api-auth', severity: 'medium', title: 'API route with no login check', what: 'Your middleware.ts may already protect it; if so, you can ignore this.', fix: [], prompt: '' })).toBe('maybe');
  });
});

describe('marking a finding as fine', () => {
  it('in .reviewmap.json, with a reason, by check, path and title', () => {
    const before = runShip(vibeApp());
    const r = runShip(withConfig([{ check: 'money', path: 'app/api/checkout/route.ts', title: 'price comes from', reason: 'Checked by hand' }]));
    expect(r.findings.some((f) => /price comes from/.test(f.title))).toBe(false);
    expect(r.findings.some((f) => /Coupons/.test(f.title))).toBe(true); // same check, other title
    expect(r.allowed).toEqual([expect.objectContaining({ check: 'money', path: 'app/api/checkout/route.ts', reason: 'Checked by hand' })]);
    expect(r.findings.length).toBe(before.findings.length - 1);
  });

  it('a whole check, anywhere', () => {
    const r = runShip(withConfig([{ check: 'money', reason: 'Payments are not live yet' }]));
    expect(r.findings.some((f) => f.check === 'money')).toBe(false);
    expect(r.allowed.length).toBe(3);
    expect(r.checks.find((c) => c.id === 'money')!.status).toBe('pass');
  });

  it('also covers findings added later, like the live site check', async () => {
    const get = async (url: string): Promise<Fetched> => (new URL(url).pathname === '/.git/HEAD' ? { status: 200, url, type: 'text/plain', text: 'ref: refs/heads/main\n' } : { status: 200, url, type: 'text/html', text: '<html></html>' });
    const r = await checkSite(runShip(withConfig([{ check: 'live-site', title: '.git', reason: 'Staging only' }])), 'x.example', get);
    expect(r.findings.some((f) => f.check === 'live-site')).toBe(false);
    expect(r.allowed.map((a) => a.reason)).toContain('Staging only');
  });

  it('needs a reason', () => {
    const c = loadConfig(JSON.stringify({ allow: [{ check: 'money' }, { check: 'idor', reason: ' ' }] }));
    expect(c.errors).toEqual(['allow[0] needs "check" and a "reason".', 'allow[1] needs "check" and a "reason".']);
  });

  it('in the browser, with undo', () => {
    const r = runShip(vibeApp());
    const original = [...r.findings];
    const target = r.findings.find((f) => /Login codes/.test(f.title))!;
    markFine(r, [{ key: findingKey(target), reason: 'ok' }]);
    expect(r.findings).not.toContain(target);
    expect(r.allowed.map(findingKey)).toEqual([findingKey(target)]);
    unmarkFine(r, [findingKey(target)], original);
    expect(r.findings).toContain(target);
    expect(r.allowed).toEqual([]);
  });

  it('writes the rule into .reviewmap.json and keeps other settings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rm-fine-'));
    writeFileSync(join(dir, '.reviewmap.json'), JSON.stringify({ ignore: ['docs/**'] }));
    const f = runShip(vibeApp()).findings.find((x) => x.check === 'packages' && /axois/.test(x.title))!;
    addAllowRule(dir, allowRuleFor(f, 'We really mean axois'));
    addAllowRule(dir, allowRuleFor(f, 'Changed my mind about why'));
    const saved = JSON.parse(readFileSync(join(dir, '.reviewmap.json'), 'utf8'));
    expect(saved.ignore).toEqual(['docs/**']);
    expect(saved.allow).toEqual([{ check: 'packages', path: 'package.json', title: 'axois looks like a misspelling of axios', reason: 'Changed my mind about why' }]);
    // And the saved rule really does silence it.
    const p = vibeApp();
    p.files.push({ path: '.reviewmap.json', text: JSON.stringify(saved) });
    expect(runShip(p).findings.some((x) => /axois/.test(x.title))).toBe(false);
  });

  it('shows up in the text report', () => {
    const text = formatShipText(runShip(withConfig([{ check: 'uploads', reason: 'Only admins upload' }])), { color: false, all: true });
    expect(text).toMatch(/Marked as fine \(1\)\n {3}Uploads accept any kind of file \(app\/api\/avatar\/route\.ts\): Only admins upload/);
    expect(text).toMatch(/^1\. {2}CRITICAL .* · (certain|likely|worth a look)$/m);
  });

  it('finds the problems on the lines a VS Code quick fix covers', () => {
    const r = runShip(vibeApp());
    expect(shipFindingsIn(r.findings, 'app/api/login-code/route.ts', 6, 6).map((f) => f.check)).toEqual(['brute-force']);
    expect(shipFindingsIn(r.findings, 'app/api/login-code/route.ts', 1, 5)).toEqual([]);
  });
});

describe('badge', () => {
  it('shows the score and colour, linking to the launch check', () => {
    expect(badgeMarkdown(runShip(vibeApp()))).toBe('[![Launch check: 0/100](https://img.shields.io/badge/launch_check-0%2F100-red)](https://yuvraj-ships.github.io/reviewmap/#/ship)');
    const clean = runShip({ name: 'x', files: [], gitKnown: false, source: 'folder' });
    expect(badgeMarkdown(clean, 'https://example.com')).toBe('[![Launch check: passed 100/100](https://img.shields.io/badge/launch_check-passed_100%2F100-brightgreen)](https://example.com)');
  });
});
