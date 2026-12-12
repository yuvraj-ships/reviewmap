import { describe, expect, it } from 'vitest';
import { analyze } from '../src/core/analyze.js';
import { atLeast, verdict } from '../src/core/summary.js';
import { SAMPLES } from '../src/samples/index.js';
import { formatJson, formatMarkdown, formatSarif, formatText } from '../src/node/format.js';
import { handle } from '../src/node/mcp.js';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const refund = analyze(SAMPLES.find((s) => s.id === 'refund')!.diff);
const tidy = analyze(SAMPLES.find((s) => s.id === 'tidy')!.diff);

describe('summary', () => {
  it('says how worried to be', () => {
    expect(verdict(refund)).toMatch(/files? needs? a careful look/);
    expect(verdict(tidy)).toBe('Nothing alarming. A normal read-through is enough.');
  });
  it('compares levels for --fail-on', () => {
    expect(atLeast(refund, 'critical')).toBe(true);
    expect(atLeast(tidy, 'high')).toBe(false);
    expect(atLeast(tidy, 'low')).toBe(true);
  });
});

describe('formats', () => {
  it('prints plain text without colour codes when asked', () => {
    const t = formatText(refund, { color: false });
    expect(t).not.toContain('\u001b[');
    expect(t).toContain('src/api/payments/refund.ts');
    expect(t).toContain('(use --all)');
  });
  it('writes a PR comment with links, checklist and marker', () => {
    const md = formatMarkdown(refund, { marker: '<!-- m -->', blobBase: 'https://github.com/o/r/blob/abc/', mapUrl: 'https://x/#/pr/o/r/1' });
    expect(md.startsWith('<!-- m -->')).toBe(true);
    expect(md).toContain('| Critical | [`src/api/payments/refund.ts`](https://github.com/o/r/blob/abc/src/api/payments/refund.ts#L');
    expect(md).toContain('<summary>Review checklist');
    expect(md).toContain('[Open the full map](https://x/#/pr/o/r/1)');
  });
  it('never says "Nothing flagged" next to a file another check has a problem with', () => {
    const quiet = tidy.files.find((f) => f.level === 'low' && !f.findings.length)!.file.path;
    const skipped = tidy.files.find((f) => f.level === 'skip')!.file.path;
    const row = (md: string, path: string) => md.split('\n').find((l) => l.startsWith('|') && l.includes(`\`${path}\``));
    const before = structuredClone(tidy);
    expect(row(formatMarkdown(tidy), quiet)).toMatch(/^\| Glance .*Nothing flagged/);

    const md = formatMarkdown(tidy, { blobBase: 'https://x/', problems: [{ path: quiet, line: 5, title: 'Small thing', severity: 'low' }, { path: quiet, line: 7, title: 'Can be debugged | by anyone', severity: 'high' }, { path: skipped, title: 'Bad file', severity: 'medium' }] });
    expect(row(md, quiet)).toMatch(/^\| Careful .*#L7\) \| Can be debugged \\\| by anyone; Small thing \|$/);
    expect(row(md, skipped)).toMatch(/^\| Look .*Bad file/);
    expect(md).toContain('1 file needs a careful look.');
    expect(md.indexOf(quiet)).toBeLessThan(md.indexOf(skipped));
    // Only the comment changes. fail-on and the outputs still use the report itself.
    expect(tidy).toEqual(before);
  });
  it('writes detailed Markdown for agents', () => {
    const md = formatMarkdown(refund, { detail: true });
    expect(md).toContain('Check:');
    expect(md).not.toContain('<details>');
  });
  it('writes valid-looking JSON and SARIF', () => {
    const j = JSON.parse(formatJson(refund)) as { level: string; files: unknown[] };
    expect(j.level).toBe('critical');
    expect(j.files.length).toBe(refund.files.length);
    const s = JSON.parse(formatSarif(refund, '1.0.0')) as { version: string; runs: { results: { ruleIndex: number; locations: { physicalLocation: { region?: { startLine: number } } }[] }[]; tool: { driver: { rules: unknown[] } } }[] };
    expect(s.version).toBe('2.1.0');
    const run = s.runs[0]!;
    expect(run.results.length).toBeGreaterThan(5);
    for (const r of run.results) expect(r.ruleIndex).toBeLessThan(run.tool.driver.rules.length);
    expect(run.results.some((r) => r.locations[0]?.physicalLocation.region?.startLine)).toBe(true);
  });
});

describe('MCP server', () => {
  const call = (method: string, params?: Record<string, unknown>, notify = false) => handle({ jsonrpc: '2.0', ...(notify ? {} : { id: 1 }), method, params }, '1.0.0') as Record<string, any> | undefined;

  it('initializes and lists tools', () => {
    const init = call('initialize', { protocolVersion: '2025-06-18' })!;
    expect(init.result.serverInfo.name).toBe('reviewmap');
    expect(init.result.protocolVersion).toBe('2025-06-18');
    expect(init.result.capabilities.tools).toBeDefined();
    expect(call('notifications/initialized', undefined, true)).toBeUndefined();
    expect(call('tools/list')!.result.tools.map((t: { name: string }) => t.name)).toEqual(['review_changes', 'review_diff', 'check_launch', 'estimate_bill', 'check_will_it_break', 'check_launch_ready', 'check_my_work', 'check_scope', 'describe_changes', 'plan_split', 'list_rules']);
  });
  it('reviews a diff', () => {
    const res = call('tools/call', { name: 'review_diff', arguments: { diff: SAMPLES[0]!.diff } })!;
    expect(res.result.isError).toBe(false);
    expect(res.result.content[0].text).toContain('need a careful look');
  });
  it('reports bad input as a tool error and unknown methods as protocol errors', () => {
    expect(call('tools/call', { name: 'review_diff', arguments: {} })!.result.isError).toBe(true);
    expect(call('tools/call', { name: 'nope', arguments: {} })!.error.code).toBe(-32602);
    expect(call('resources/list')!.error.code).toBe(-32601);
    expect(call('tools/call', { name: 'review_changes', arguments: { path: '/definitely/not/a/repo' } })!.result.isError).toBe(true);
  });
  it('checks scope, describes and plans a split in a real repo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reviewmap-mcp-'));
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    mkdirSync(join(dir, 'src/billing'), { recursive: true });
    mkdirSync(join(dir, 'src/profile'), { recursive: true });
    writeFileSync(join(dir, 'README.md'), '# app\n');
    git('add', '.');
    git('commit', '-qm', 'init');
    writeFileSync(join(dir, 'src/billing/refund.ts'), 'export function refundOrder(id: string) {\n  return id;\n}\n');
    writeFileSync(join(dir, 'src/profile/avatar.ts'), 'export function resizeAvatar(x: number) {\n  return x;\n}\n');
    try {
      const tool = (name: string, args: Record<string, unknown>) => call('tools/call', { name, arguments: { path: dir, base: 'HEAD', ...args } })!.result;
      const scope = tool('check_scope', { task: 'Let customers refund an order' });
      expect(scope.content[0].text).toContain('src/profile/avatar.ts');
      expect(scope.content[0].text).not.toContain('src/billing/refund.ts:');
      expect(tool('check_scope', {}).isError).toBe(true);
      expect(tool('describe_changes', {}).content[0].text).toMatch(/^Title: /);
      expect(tool('plan_split', {}).content[0].text).toContain('No need to split');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
