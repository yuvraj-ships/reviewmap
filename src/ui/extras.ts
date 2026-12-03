/** Report tabs for the PR description, the split plan and the scope check. */
import { describeChanges, suggestTitle } from '../core/describe.js';
import { checkScope, scopePrompt } from '../core/scope.js';
import { planSplit, splitCommands } from '../core/split.js';
import { LEVEL_LABEL } from '../core/summary.js';
import type { Report } from '../core/types.js';
import { h } from './dom.js';

type Copy = (text: string, what: string) => Promise<void> | void;
const fmt = (n: number) => n.toLocaleString('en-US');

export function describePanel(r: Report, copy: Copy): HTMLElement {
  const title = suggestTitle(r);
  const body = describeChanges(r);
  const copyBody = h('button', { className: 'btn small primary', type: 'button' }, 'Copy description');
  copyBody.addEventListener('click', () => void copy(body, 'Description'));
  const copyTitle = h('button', { className: 'btn small', type: 'button' }, 'Copy title');
  copyTitle.addEventListener('click', () => void copy(title, 'Title'));
  return h(
    'section',
    { className: 'file-panel extra' },
    h('header', { className: 'fp-head' }, h('p', { className: 'muted small' }, 'A draft written from the diff. It says what changed; add why before you post it.'), h('div', { className: 'btn-row' }, copyTitle, copyBody)),
    h('p', { className: 'extra-title' }, h('span', { className: 'label' }, 'Title '), title),
    h('pre', { className: 'md-draft' }, body),
  );
}

export function splitPanel(r: Report, copy: Copy, branches: { base?: string; head?: string }): HTMLElement {
  const plan = planSplit(r);
  const cmds = h('button', { className: 'btn small', type: 'button' }, 'Copy git commands');
  cmds.addEventListener('click', () => void copy(splitCommands(plan, branches.base ?? 'main', branches.head ?? 'your-branch'), 'Commands'));
  const multi = plan.parts.length > 1;
  const parts = h(
    'ol',
    { className: 'split-parts' },
    plan.parts.map((p) =>
      h(
        'li',
        {},
        h('div', { className: 'split-head' }, h('b', {}, p.title), h('span', { className: 'mono small muted' }, `${p.files.length} file${p.files.length === 1 ? '' : 's'} · ${fmt(p.lines)} lines · ${LEVEL_LABEL[p.level]}`)),
        h('p', { className: 'muted small' }, p.why),
        h('p', { className: 'mono small split-files' }, p.files.slice(0, 10).join('  ') + (p.files.length > 10 ? `  +${p.files.length - 10} more` : '')),
      ),
    ),
  );
  const note = h('p', { className: 'muted small' }, 'Each part starts from the one before, so they can be reviewed and merged in order. The commands copy files from your branch; run them from a clean working tree.');
  return h(
    'section',
    { className: 'file-panel extra' },
    h('header', { className: 'fp-head' }, h('div', {}, h('p', { className: 'extra-verdict' }, plan.worth ? 'Worth splitting.' : 'No need to split.'), h('p', { className: 'muted small' }, plan.reason)), plan.worth ? cmds : null),
    multi && plan.worth ? [parts, note] : null,
    multi && !plan.worth ? h('details', { className: 'split-anyway' }, h('summary', {}, 'Split it anyway'), parts, h('div', { className: 'btn-row' }, cmds), note) : null,
  );
}

export function scopePanel(r: Report, copy: Copy, task: string, onTask: (t: string) => void): HTMLElement {
  const area = h('textarea', { className: 'scope-task', rows: 3, placeholder: 'What was this change meant to do? Paste the issue, the PR description, or the prompt you gave your AI agent.', 'aria-label': 'What the change was meant to do' }) as HTMLTextAreaElement;
  area.value = task;
  const go = h('button', { className: 'btn small primary', type: 'button' }, 'Check scope');
  go.addEventListener('click', () => onTask(area.value));
  area.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') onTask(area.value);
  });

  let result: HTMLElement | null = null;
  if (task.trim()) {
    const s = checkScope(r, task);
    const send = h('button', { className: 'btn small', type: 'button' }, 'Copy message for your agent');
    send.addEventListener('click', () => void copy(scopePrompt(s), 'Message'));
    result = h(
      'div',
      { className: 'scope-result' },
      h('p', { className: `extra-verdict${s.unrelated.length ? ' warn' : ''}` }, s.headline),
      s.unrelated.length ? h('ul', { className: 'scope-list' }, s.unrelated.map((f) => h('li', {}, h('span', { className: 'mono' }, f.path), h('span', { className: 'muted small' }, ` ${f.why}`)))) : null,
      s.unrelated.length ? send : null,
      !s.noMatch
        ? h(
            'details',
            { className: 'scope-related' },
            h('summary', {}, `Related (${s.related.length}) and supporting (${s.supporting.length})`),
            h('ul', { className: 'scope-list' }, [...s.related, ...s.supporting].map((f) => h('li', {}, h('span', { className: 'mono' }, f.path), h('span', { className: 'muted small' }, ` ${f.why}`)))),
          )
        : null,
      h('p', { className: 'muted small' }, `Matched on: ${s.words.slice(0, 14).join(', ')}. Word matching, not AI, so a file can be needed even if it shares no words with the task.`),
    );
  }
  return h(
    'section',
    { className: 'file-panel extra' },
    h('header', { className: 'fp-head' }, h('p', { className: 'muted small' }, 'Did the change stay on task? Files that share nothing with the task, and that nothing related uses, are listed here.')),
    area,
    h('div', { className: 'btn-row' }, go),
    result,
  );
}
