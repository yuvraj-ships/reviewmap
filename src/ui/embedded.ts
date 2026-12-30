/** Parts only the HTML export has: the team's verdict, and problems found by checks that need the whole project. */
import { SHIP_LABEL, type ShipFinding } from '../core/ship/index.js';
import { h } from './dom.js';

export function blockedBanner(blocked: string[]): HTMLElement | null {
  return blocked.length ? h('p', { className: 'blocked-banner' }, h('b', {}, 'Blocked: '), `${blocked.join('; ')}.`) : null;
}

export function checksPanel(
  checks: { launch: ShipFinding[]; breaks: ShipFinding[] },
  copy: (text: string, what: string) => Promise<void>,
  open: (path: string) => (() => void) | undefined,
  words: (text: string) => string,
): HTMLElement {
  const card = (f: ShipFinding) => {
    const prompt = h('button', { className: 'btn small', type: 'button' }, 'Copy prompt for your AI tool');
    prompt.addEventListener('click', () => void copy(f.prompt, 'Prompt'));
    const show = f.path ? open(f.path) : undefined;
    const showBtn = show && h('button', { className: 'btn small', type: 'button' }, 'Show the file');
    if (showBtn) showBtn.addEventListener('click', show);
    return h(
      'article',
      { className: `issue issue-${f.severity}` },
      h('div', { className: 'issue-head' }, h('span', { className: `lvl lvl-${f.severity}` }, SHIP_LABEL[f.severity]), h('h3', {}, f.title)),
      f.path ? h('p', { className: 'issue-where mono' }, f.path, f.line ? h('span', { className: 'muted' }, `:${f.line}`) : null) : null,
      f.excerpt ? h('pre', { className: 'issue-code' }, h('code', {}, f.excerpt)) : null,
      h('p', { className: 'issue-what' }, f.what),
      f.fix.length ? h('ol', { className: 'muted small' }, f.fix.map((s) => h('li', {}, s))) : null,
      h('div', { className: 'issue-actions' }, prompt, showBtn),
    );
  };
  const group = (title: string, list: ShipFinding[]) => (list.length ? [h('h2', { className: 'label checks-group' }, title), h('div', { className: 'checks-list' }, list.map(card))] : []);
  return h(
    'section',
    { className: 'file-panel' },
    h('header', { className: 'fp-head' }, h('p', { className: 'muted small' }, words('Problems in the files this pull request changes. Other files were left out.'))),
    group('Launch check', checks.launch),
    group('Will it break?', checks.breaks),
    checks.launch.length + checks.breaks.length ? null : h('p', { className: 'muted' }, 'Nothing found.'),
  );
}
