/** Terminal and Markdown output for "Will it break?". */
import { SHIP_LABEL } from '../core/ship/index.js';
import type { ResilienceReport } from '../core/ship/resilience.js';
import { paint, wrap } from './ship.js';

export function formatBreakText(r: ResilienceReport, o: { color: boolean }): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const green = paint(o.color, '32');
  const sev = { critical: paint(o.color, '1;97;41'), high: paint(o.color, '1;30;43'), medium: paint(o.color, '33'), low: paint(o.color, '34') };
  const out: string[] = [];
  out.push(bold(r.findings.length ? `Will it break? ${r.findings.length} thing${r.findings.length === 1 ? '' : 's'} to fix` : 'Will it break? Nothing found in the code'));
  out.push(dim('Double taps, repeated webhooks, slow networks, phones going to sleep. Not security: these break the app for real people.'));
  for (const [i, f] of r.findings.entries()) {
    out.push('');
    out.push(`${dim(`${i + 1}.`)} ${sev[f.severity](` ${SHIP_LABEL[f.severity].toUpperCase()} `)} ${bold(f.title)}`);
    if (f.path) out.push(dim(`   ${f.path}${f.line ? `:${f.line}` : ''}`));
    if (f.excerpt) out.push(dim(`   │ ${f.excerpt}`));
    out.push(wrap(f.what, 88, '   '));
    f.fix.forEach((step, k) => out.push((k === 0 ? `   ${green('Fix')} ` : '       ') + wrap(`${k + 1}. ${step}`, 84, '       ').trimStart()));
  }
  out.push('', bold('Try these by hand before you launch'));
  for (const t of r.tryIt) out.push(`   ${green('□')} ${bold(t.title)}`, dim(wrap(t.how, 86, '     ')));
  if (r.findings.length) out.push('', `${bold('Fix it with AI:')} run ${bold('npx reviewmap break --format prompt')} and paste the result into your AI tool.`);
  return out.join('\n') + '\n';
}

export function formatBreakMarkdown(r: ResilienceReport): string {
  const out = ['## Will it break?', ''];
  if (!r.findings.length) out.push('Nothing found in the code.', '');
  for (const f of r.findings) {
    out.push(`### ${SHIP_LABEL[f.severity]}: ${f.title}`, '', f.path ? `\`${f.path}${f.line ? `:${f.line}` : ''}\`` : '', '', f.what, '', ...f.fix.map((s, i) => `${i + 1}. ${s}`), '');
  }
  out.push('### Try these by hand', '', ...r.tryIt.map((t) => `- [ ] **${t.title}.** ${t.how}`));
  return out.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n') + '\n';
}

export function breakPrompt(r: ResilienceReport): string {
  if (!r.findings.length) return 'A check of my app found nothing that breaks on slow networks, double taps or repeated webhooks. Look for anything it might have missed: buttons that can be pressed twice while saving, requests with no error handling or timeout, and work that runs twice when retried.';
  return [
    'Please fix these reliability problems in my app, one at a time, most important first. Keep each change small and tell me what you changed.',
    '',
    ...r.findings.map((f, i) => `## ${i + 1}. ${f.title} (${SHIP_LABEL[f.severity]})\n${f.prompt}\n`),
  ].join('\n');
}
