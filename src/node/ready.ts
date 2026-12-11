/** Terminal and Markdown output for "Ready to launch?". */
import { readyTitle, readyVerdict, type ReadyReport } from '../core/ship/ready.js';
import { paint, wrap } from './ship.js';

export function formatReadyText(r: ReadyReport, o: { color: boolean }): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const green = paint(o.color, '32');
  const red = paint(o.color, '31');
  const out: string[] = [];
  out.push(`${bold(`${readyTitle(r)} ${r.percent}%`)}  ${readyVerdict(r)}`);
  out.push(dim(r.kind === 'mobile' ? 'What Google Play and App Review check, plus what people notice in the first minute.' : 'Not security: the things people notice in the first minute. Title, link preview, privacy policy, 404 page, knowing when it breaks.'));
  const show = r.items.filter((i) => i.status !== 'skip');
  for (const i of show.filter((x) => x.status === 'fail')) {
    out.push('', `${red('✗')} ${bold(i.title)}`, dim(wrap(i.found, 86, '   ')), wrap(i.why, 88, '   '), `   ${green('Fix')} ${i.fix}`);
  }
  const done = show.filter((x) => x.status === 'pass');
  if (done.length) out.push('', bold('Already done'), ...done.map((i) => `${green('✓')} ${i.title} ${dim(`(${i.found})`)}`));
  if (show.some((x) => x.status === 'fail')) out.push('', `${bold('Add them with AI:')} run ${bold('npx reviewmap ready --format prompt')} and paste the result into your AI tool.`);
  return out.join('\n') + '\n';
}

export function formatReadyMarkdown(r: ReadyReport): string {
  const out = [`## ${readyTitle(r)} ${r.percent}%`, '', readyVerdict(r), ''];
  for (const i of r.items.filter((x) => x.status !== 'skip')) {
    out.push(`- [${i.status === 'pass' ? 'x' : ' '}] **${i.title}.** ${i.status === 'pass' ? i.found : `${i.found} ${i.fix}`}`);
  }
  return out.join('\n') + '\n';
}
