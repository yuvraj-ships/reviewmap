/** Text and Markdown output for the split plan and the scope check. */
import { LEVEL_LABEL, SITE } from '../core/summary.js';
import type { ScopeReport } from '../core/scope.js';
import type { SplitPlan } from '../core/split.js';
import { paint, wrap } from './ship.js';

const fmt = (n: number) => n.toLocaleString('en-US');

export function formatSplitText(p: SplitPlan, o: { color: boolean; label: string }): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const out = [bold(p.worth ? 'Worth splitting.' : 'No need to split.'), wrap(p.reason, 88, ''), dim(o.label)];
  if (p.worth) {
    out.push('');
    for (const part of p.parts) {
      out.push(`${bold(`${part.n}. ${part.title}`)}  ${dim(`${part.files.length} file${part.files.length === 1 ? '' : 's'} · ${fmt(part.lines)} lines · ${LEVEL_LABEL[part.level]}`)}`);
      out.push(wrap(part.why, 88, '   '));
      for (const f of part.files.slice(0, 8)) out.push(dim(`   ${f}`));
      if (part.files.length > 8) out.push(dim(`   + ${part.files.length - 8} more`));
    }
    out.push('', `Make the branches: ${bold('npx reviewmap split --commands')}`);
  }
  return out.join('\n') + '\n';
}

export function formatSplitMarkdown(p: SplitPlan): string {
  const out = [`### ${p.worth ? 'Could be split' : 'No need to split'}`, '', p.reason, ''];
  if (p.worth)
    for (const part of p.parts) {
      out.push(`${part.n}. **${part.title}** (${part.files.length} file${part.files.length === 1 ? '' : 's'}, ${fmt(part.lines)} lines). ${part.why}`);
      out.push(`   ${part.files.slice(0, 6).map((f) => `\`${f}\``).join(', ')}${part.files.length > 6 ? ` +${part.files.length - 6} more` : ''}`);
    }
  return out.join('\n') + '\n';
}

export function formatScopeText(s: ScopeReport, o: { color: boolean; label: string }): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const yellow = paint(o.color, '1;30;43');
  const green = paint(o.color, '32');
  const out = [`${s.unrelated.length ? yellow(' CHECK ') : green(bold(' IN SCOPE '))} ${bold(s.headline)}`, dim(`${o.label} · task words: ${s.words.slice(0, 12).join(', ')}`)];
  if (s.unrelated.length) {
    out.push('');
    for (const f of s.unrelated) out.push(`   ${bold(f.path)} ${dim(`(${fmt(f.lines)} lines)`)}`, dim(`     ${f.why}`));
  }
  if (!s.noMatch) {
    out.push('', bold('Related'), ...s.related.slice(0, 10).map((f) => `   ${green('✓')} ${f.path} ${dim(f.why)}`));
    if (s.related.length > 10) out.push(dim(`   + ${s.related.length - 10} more`));
    if (s.supporting.length) out.push(dim(`   + ${s.supporting.length} supporting (tests, imports, dependency files)`));
  }
  if (s.unrelated.length) out.push('', `${bold('Send it back:')} add ${bold('--format prompt')} and paste the result into your agent.`);
  out.push(dim(`Word matching, not AI: a file can be needed even if it shares no words with the task. ${SITE}`));
  return out.join('\n') + '\n';
}

export function formatScopeMarkdown(s: ScopeReport): string {
  const out = [`### Scope: ${s.headline}`, ''];
  if (s.unrelated.length) {
    out.push('Checked against the pull request title and description. These files share no words with it, and nothing related uses them:', '');
    for (const f of s.unrelated.slice(0, 15)) out.push(`- \`${f.path}\`: ${f.why}`);
    if (s.unrelated.length > 15) out.push(`- …and ${s.unrelated.length - 15} more`);
    out.push('', 'If they belong here, say why in the description. If not, a separate pull request is easier to review.');
  }
  return out.join('\n') + '\n';
}
