/** Pieces of the home page that aren't shared with other pages: the example report card and "Use it anywhere". */
import type { ShipReport } from '../core/ship/index.js';
import { chip, launchPicker, type ShipDeps } from './ship.js';
import { h } from './dom.js';

/** The top of the home page: the launch check itself, next to what a report looks like. */
export function launchHero(deps: ShipDeps, example: ShipReport): HTMLElement {
  const top = example.findings.slice(0, 4);
  return h(
    'section',
    { className: 'home wrap' },
    h(
      'div',
      { className: 'home-copy' },
      h('h1', {}, 'Check your app', h('br'), 'before you launch.'),
      h(
        'p',
        { className: 'lede' },
        'Drop your project folder. In a few seconds you’ll see the leaked keys, open databases and payments people could fake, in plain words, with a ready-made fix or a prompt for your AI tool.',
      ),
      launchPicker(deps),
      h(
        'a',
        { className: 'ship-callout', href: '#/rejected' },
        h('span', { className: 'label' }, 'App Store and Google Play'),
        h('span', { className: 'ship-callout-title' }, 'Why was my app rejected?'),
        h('span', { className: 'muted small' }, 'Paste the message and add your code. See what it means, what could cause it, and what to answer.'),
      ),
    ),
    h(
      'div',
      { className: 'home-side' },
      h('p', { className: 'label' }, 'Example report'),
      h(
        'a',
        { className: 'report-card', href: '#/ship/example' },
        h(
          'span',
          { className: 'report-score' },
          h('span', { className: 'report-n' }, String(example.score)),
          h('span', { className: 'muted small' }, '/100'),
          h('span', { className: 'report-counts muted small' }, example.project),
        ),
        ...top.map((f) =>
          h('span', { className: 'report-row' }, chip(f.severity), h('span', {}, h('span', { className: 'report-title' }, f.title), f.path ? h('span', { className: 'mono muted report-path' }, `${f.path}${f.line ? `:${f.line}` : ''}`) : null)),
        ),
        h('span', { className: 'report-more' }, `See all ${example.findings.length} problems and their fixes →`),
      ),
      h('p', { className: 'muted small' }, 'A made-up web app, checked on this page just now.'),
    ),
  );
}

const WORKFLOW = `name: Review Map
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  map:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: yuvraj-ships/reviewmap@v1
`;

export function anywhereSection(copy: ShipDeps['copy']): HTMLElement {
  const cmd = (shown: string, what: string, text = shown) => {
    const b = h('button', { className: 'cmd', type: 'button', title: 'Copy' }, shown);
    b.addEventListener('click', () => void copy(text, what));
    return b;
  };
  const card = (title: string, text: string, action: HTMLElement, ...note: (string | HTMLElement)[]) =>
    h('div', { className: 'ex' }, h('p', { className: 'ex-title' }, title), h('p', { className: 'muted small' }, text), action, h('p', { className: 'muted small' }, ...note));
  return h(
    'section',
    { className: 'how wrap', id: 'anywhere' },
    h('h2', {}, 'Use it anywhere'),
    h('p', { className: 'muted' }, 'The same checks, wherever you work. All free. Click a command to copy it.'),
    h(
      'div',
      { className: 'examples anywhere' },
      card('In a terminal', 'Run it in your project folder. Nothing to install first, only Node.js.', cmd('npx reviewmap ship', 'Command'), 'Add --fix to apply the ready-made fixes.'),
      card('On every pull request', 'One comment says what to read first and what could go wrong, and updates on every push.', cmd('Copy the GitHub workflow', 'Workflow', WORKFLOW), 'Save it as .github/workflows/reviewmap.yml'),
      card('In your coding agent', 'Claude Code, Cursor and others can check their own work before they say they’re done.', cmd('claude mcp add reviewmap -- npx -y reviewmap mcp', 'Command'), 'That’s for Claude Code. ', h('a', { href: 'https://github.com/yuvraj-ships/reviewmap#mcp-server', target: '_blank', rel: 'noopener' }, 'Setup for the others'), '.'),
      card(
        'In VS Code',
        'Check your project without leaving the editor.',
        h('a', { className: 'btn small', href: 'https://marketplace.visualstudio.com/items?itemName=yuvraj-ships.reviewmap', target: '_blank', rel: 'noopener' }, 'Get the extension'),
        'Free on the VS Code Marketplace.',
      ),
    ),
  );
}
