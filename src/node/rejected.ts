/** Terminal and Markdown output for "Why was my app rejected?". */
import { REJECT_LABEL, rejectHeadline, storeName, type Evidence, type RejectReport, type RejectVerdict } from '../core/ship/rejected.js';
import { paint, wrap } from './ship.js';

const where = (e: Evidence) => (e.path ? `${e.path}${e.line ? `:${e.line}` : ''}` : '');

export function formatRejectedText(r: RejectReport, o: { color: boolean }): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const green = paint(o.color, '32');
  const tag: Record<RejectVerdict, (s: string) => string> = { found: paint(o.color, '31'), probably: paint(o.color, '33'), store: dim, unchecked: dim };
  const out = [bold(rejectHeadline(r)), dim(`${r.store ? `${storeName(r.store)}. ` : ''}Rules last read on ${r.checkedOn}. Only the reviewer knows for sure.`)];
  if (r.notAnApp) out.push('', wrap('This folder doesn’t look like a phone app (Flutter, React Native, Expo, Android or iOS), so its code wasn’t used. Run it in your app’s folder.', 90, ''));
  const show = (e: Evidence) => {
    out.push('', `   ${bold(e.title)}`);
    if (e.path) out.push(`   ${dim(where(e))}`);
    if (e.excerpt) out.push(`   ${dim(`> ${e.excerpt}`)}`);
    out.push(wrap(e.what, 88, '   '), wrap(`${green('Fix')} ${e.fix}`, 88, '   '));
  };
  r.reasons.forEach((x, i) => {
    out.push('', `${bold(`${i + 1}. ${x.title}`)}  ${tag[x.verdict](`[${REJECT_LABEL[x.verdict]}]`)}`, dim(`   ${x.ref}  ${x.url}`), wrap(x.meaning, 88, '   '));
    x.evidence.forEach(show);
    out.push('', `   ${bold(x.evidence.length ? 'Then, by hand' : 'What to do')}`, ...x.steps.map((s) => `   - ${s}`));
  });
  if (r.hasMessage && !r.reasons.length) out.push('', wrap('Give the whole message, including lines like “Guideline 2.1” or “Issue found”. You can also say which store with --store apple or --store google.', 90, ''));
  if (r.also.length) {
    out.push('', bold(r.reasons.length ? 'Look at these too, before you send it again' : 'What could get it rejected'));
    r.also.forEach(show);
  }
  if (!r.hasMessage) out.push('', dim('Have the rejection message? Save it to a file and add: --message message.txt'));
  if (r.reply) out.push('', `${bold('Draft answer to the reviewer:')} the same command with --format reply`);
  if (r.also.length || r.reasons.some((x) => x.evidence.length)) out.push(`${bold('One prompt for your AI tool:')} the same command with --format prompt`);
  return out.join('\n') + '\n';
}

export function formatRejectedMarkdown(r: RejectReport): string {
  const out = [`## ${rejectHeadline(r)}`, ''];
  const line = (e: Evidence) => `- **${e.title}**${e.path ? ` (\`${where(e)}\`)` : ''}. ${e.what} **Fix:** ${e.fix}`;
  for (const x of r.reasons) out.push(`### ${x.title}`, '', `${REJECT_LABEL[x.verdict]} · [${x.ref}](${x.url})`, '', x.meaning, '', ...x.evidence.map(line), ...x.steps.map((s) => `- [ ] ${s}`), '');
  if (r.also.length) out.push(`### ${r.reasons.length ? 'Look at these too' : 'What could get it rejected'}`, '', ...r.also.map(line), '');
  if (r.reply) out.push('### Draft answer', '', ...r.reply.split('\n').map((l) => `> ${l}`.trimEnd()), '');
  return out.join('\n');
}
