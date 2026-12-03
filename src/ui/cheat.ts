// reviewmap-ignore-file: this file describes the shortcuts it looks for.
/** "Did the AI cheat?" pages, and the seatbelt that stops it happening. */
import { CHEAT_LABEL, CHEAT_SEVERITY_ORDER, cheatPrompt, cheatShareText, type CheatFinding, type CheatReport, type CheatSeverity } from '../core/cheat.js';
import { SITE } from '../core/summary.js';
import { h } from './dom.js';

export interface CheatDeps {
  copy: (text: string, what: string) => Promise<void>;
  onDiff: (text: string, label: string) => void;
  onPR: (url: string) => void;
  onExample: () => void;
}

const sevClass: Record<CheatSeverity, string> = { high: 'critical', medium: 'high', low: 'low' };
const chip = (s: CheatSeverity) => h('span', { className: `lvl lvl-${sevClass[s]}` }, CHEAT_LABEL[s]);

const TRICKS: [string, string][] = [
  ['Tests switched off', '.skip, xit, @pytest.mark.skip, a deleted test file, or tests excluded in the runner config.'],
  ['Tests that check less', 'toEqual swapped for toBeTruthy, assertions deleted, or expect(true).toBe(true).'],
  ['Tests edited to match a bug', 'The expected value changed instead of the code.'],
  ['Code that knows it’s being tested', 'if (NODE_ENV === "test"), or returning the exact value a test checks for.'],
  ['Errors hidden', '@ts-ignore, eslint-disable, empty catch blocks, `any` everywhere.'],
  ['Checks turned off', '"strict": false, ignoreBuildErrors, lint rules set to off, a lower coverage bar.'],
  ['CI made to pass', '|| true, continue-on-error, test steps removed, --no-verify, hooks deleted.'],
  ['Placeholders', '“Simplified for now”, “in a real app you would…”, not implemented.'],
];

const SEATBELT: [string, string][] = [
  ['Deleting everything', 'rm -rf on your project, home folder or .git.'],
  ['Losing your work', 'git reset --hard, git clean, force push, deleting remote branches.'],
  ['Wiping a database', 'DROP TABLE, TRUNCATE, prisma migrate reset, FLUSHALL.'],
  ['Going live on its own', 'npm publish, vercel --prod, firebase deploy, terraform destroy.'],
  ['Leaking your secrets', 'cat .env, printenv, reading SSH keys into the chat, or pasting an API key into code.'],
  ['Running internet scripts', 'curl … | bash, irm … | iex, sudo.'],
];

export function renderCheatHome(app: HTMLElement, deps: CheatDeps, busy?: string) {
  document.title = 'Did the AI cheat? · Review Map';
  const area = h('textarea', {
    className: 'paste',
    spellcheck: false,
    placeholder: 'Paste the diff of what your coding agent changed.\n\ngit diff (uncommitted work), git diff main, or a .patch file.',
    'aria-label': 'Diff to check',
  });
  const go = h('button', { className: 'btn primary', type: 'button', disabled: !!busy }, busy ?? 'Check it');
  go.addEventListener('click', () => deps.onDiff(area.value, 'Pasted diff'));
  area.addEventListener('keydown', (e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && deps.onDiff(area.value, 'Pasted diff'));
  area.addEventListener('paste', () => setTimeout(() => area.value.length > 40 && deps.onDiff(area.value, 'Pasted diff'), 0));

  const url = h('input', { className: 'url', type: 'url', placeholder: 'https://github.com/owner/repo/pull/123', 'aria-label': 'Public GitHub pull request link' });
  const load = h('button', { className: 'btn', type: 'button' }, 'Check PR');
  load.addEventListener('click', () => deps.onPR(url.value));
  url.addEventListener('keydown', (e) => e.key === 'Enter' && deps.onPR(url.value));

  const cmd = (c: string) => {
    const b = h('button', { className: 'cmd', type: 'button', title: 'Copy' }, h('span', { className: 'muted' }, '$ '), c);
    b.addEventListener('click', () => void deps.copy(c, 'Command'));
    return b;
  };
  const example = h('button', { className: 'link', type: 'button' }, 'see an example');
  example.addEventListener('click', deps.onExample);

  app.replaceChildren(
    h(
      'section',
      { className: 'ship-home wrap' },
      h(
        'div',
        { className: 'ship-intro' },
        h('p', { className: 'label' }, 'For Claude Code, Cursor, Codex and every other agent'),
        h('h1', {}, 'Did the AI cheat?'),
        h(
          'p',
          { className: 'lede' },
          'Coding agents want the tests to go green. Sometimes they get there by skipping the test, loosening what it checks or switching off the type checker. Paste what your agent changed and find out in a second.',
        ),
      ),
      h('div', { className: 'input-card cheat-input' }, area, h('div', { className: 'input-row' }, go, h('span', { className: 'muted small' }, 'or ', example, ' · Ctrl+Enter'))),
      h('div', { className: 'url-row' }, h('span', { className: 'muted small' }, 'Public GitHub PR'), url, load),
      h('div', { className: 'ship-alt' }, h('span', { className: 'muted small' }, 'In a terminal:'), cmd('npx reviewmap cheat')),
      h('p', { className: 'fine' }, 'Runs in this tab. Nothing is uploaded and no AI is involved: every check is a plain rule.'),
    ),
    h(
      'section',
      { className: 'how wrap seatbelt' },
      h('p', { className: 'label' }, 'Seatbelt'),
      h('h2', {}, 'Better: stop it before it happens.'),
      h(
        'p',
        { className: 'muted' },
        'One command adds a seatbelt to Claude Code in your project. It refuses the few commands you can’t take back, and when the agent says it’s done, it checks the work for cheating and sends it back to fix it. Everything else runs as normal.',
      ),
      h('div', { className: 'ship-alt' }, cmd('npx reviewmap seatbelt --install')),
      h('div', { className: 'examples' }, SEATBELT.map(([t, d]) => h('div', { className: 'ex' }, h('p', { className: 'ex-title' }, t), h('p', { className: 'muted small' }, d)))),
      h('p', { className: 'muted small seatbelt-note' }, 'Other agents: add ', h('code', {}, 'npx reviewmap cheat --fail-on high'), ' to a pre-commit hook or CI, or give them the MCP tool ', h('code', {}, 'check_my_work'), '.'),
    ),
    h(
      'section',
      { className: 'how wrap' },
      h('h2', {}, 'What counts as cheating'),
      h('p', { className: 'muted' }, 'Shortcuts that make a task look finished without finishing it.'),
      h('div', { className: 'examples' }, TRICKS.map(([t, d]) => h('div', { className: 'ex' }, h('p', { className: 'ex-title' }, t), h('p', { className: 'muted small' }, d)))),
    ),
  );
}

function card(f: CheatFinding, i: number, deps: CheatDeps) {
  const copyBtn = h('button', { className: 'btn small primary', type: 'button' }, 'Copy message for your agent');
  copyBtn.addEventListener('click', () => void deps.copy(f.ask, 'Message'));
  return h(
    'article',
    { className: `issue issue-${sevClass[f.severity]}`, id: `cheat-${i + 1}` },
    h('div', { className: 'issue-head' }, chip(f.severity), h('h3', {}, f.title)),
    h('p', { className: 'issue-where mono' }, f.path, f.line ? h('span', { className: 'muted' }, `:${f.line}`) : null),
    f.excerpt ? h('pre', { className: 'issue-code' }, h('code', {}, f.excerpt)) : null,
    h('p', { className: 'issue-what' }, f.what),
    h('div', { className: 'issue-actions' }, copyBtn),
  );
}

export function renderCheatReport(app: HTMLElement, r: CheatReport, label: string, deps: CheatDeps & { again: () => void; shareUrl?: string }) {
  const answer = r.verdict === 'cheated' ? 'Yes' : r.verdict === 'shortcuts' ? 'Sort of' : 'No';
  document.title = `Did the AI cheat? ${answer} · Review Map`;
  const tone = r.verdict === 'cheated' ? 'bad' : r.verdict === 'shortcuts' ? 'warn' : 'good';
  const n = (s: CheatSeverity) => r.findings.filter((f) => f.severity === s).length;

  const send = h('button', { className: 'btn primary', type: 'button' }, r.findings.length ? 'Copy one message to send it back' : 'Copy a thank-you');
  send.addEventListener('click', () => void deps.copy(cheatPrompt(r), 'Message'));
  const share = h('button', { className: 'btn', type: 'button' }, 'Share result');
  share.addEventListener('click', () => void deps.copy(cheatShareText(r, deps.shareUrl ?? `${SITE}#/cheat`), 'Summary (no code or paths)'));
  const again = h('button', { className: 'btn', type: 'button' }, 'Check another');
  again.addEventListener('click', deps.again);
  const install = h('button', { className: 'cmd', type: 'button', title: 'Copy' }, h('span', { className: 'muted' }, '$ '), 'npx reviewmap seatbelt --install');
  install.addEventListener('click', () => void deps.copy('npx reviewmap seatbelt --install', 'Command'));

  app.replaceChildren(
    h(
      'section',
      { className: 'ship-report wrap' },
      h(
        'header',
        { className: `ship-summary tone-${tone}` },
        h('div', { className: 'score cheat-answer' }, h('span', { className: 'score-n' }, answer)),
        h(
          'div',
          { className: 'ship-summary-main' },
          h('p', { className: 'label' }, 'Did the AI cheat?'),
          h('h1', { className: 'verdict' }, r.headline),
          h('p', { className: 'muted small mono' }, `${label} · ${r.stats.files} files · assertions +${r.stats.assertionsAdded} −${r.stats.assertionsRemoved}`),
          h('div', { className: 'sev-counts' }, CHEAT_SEVERITY_ORDER.filter((s) => n(s)).map((s) => h('span', { className: 'sev-count' }, chip(s), ` ${n(s)}`))),
        ),
        h('div', { className: 'summary-actions ship-actions' }, send, share, again),
      ),
      h(
        'div',
        { className: 'ship-layout' },
        h(
          'div',
          { className: 'issues' },
          r.findings.length
            ? r.findings.map((f, i) => card(f, i, deps))
            : h('div', { className: 'all-clear' }, h('h2', {}, 'Played it straight.'), h('p', { className: 'muted' }, 'No skipped tests, weakened checks, silenced errors or loosened CI. Still read the code: honest isn’t the same as right.')),
        ),
        h(
          'aside',
          { className: 'ship-side' },
          r.honest.length ? h('div', {}, h('p', { className: 'label' }, 'Good signs'), h('ul', { className: 'check-list' }, r.honest.map((x) => h('li', { className: 'check-pass' }, h('span', { className: 'check-mark', 'aria-hidden': 'true' }, '✓'), h('span', {}, x))))) : null,
          h(
            'div',
            { className: 'side-block' },
            h('p', { className: 'label' }, 'Stop it next time'),
            h('div', { className: 'note' }, h('p', { className: 'note-title' }, 'Put a seatbelt on Claude Code'), h('p', { className: 'muted small' }, 'Blocks dangerous commands and sends the agent back when it cheats, before it tells you it’s done.'), install),
          ),
          h('p', { className: 'fine' }, 'Rule-based and repeatable. Nothing you checked left this page. Some findings can be intended: the message asks the agent to explain those.'),
        ),
      ),
    ),
  );
}
