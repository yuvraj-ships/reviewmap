/** The launch check pages: pick a project, then the report. */
import { SEVERITY_ORDER, SHIP_LABEL, allFixesPrompt, shareText, type ShipFinding, type ShipReport, type ShipSeverity } from '../core/ship/index.js';
import { SITE } from '../core/summary.js';
import { h } from './dom.js';

export interface ShipDeps {
  copy: (text: string, what: string) => Promise<void>;
  onFolder: (list: FileList) => void;
  onRepo: (url: string) => void;
  onExample: () => void;
}

const sevClass: Record<ShipSeverity, string> = { critical: 'lvl-critical', high: 'lvl-high', medium: 'lvl-medium', low: 'lvl-low' };
const chip = (s: ShipSeverity) => h('span', { className: `lvl ${sevClass[s]}` }, SHIP_LABEL[s]);

const ABOUT: [string, string][] = [
  ['Leaked keys', 'OpenAI, Anthropic, Stripe, Supabase, AWS and 15 more, in code or in public env vars like NEXT_PUBLIC_ and VITE_.'],
  ['.env files', 'Committed to git, or not covered by .gitignore yet.'],
  ['Open databases', 'Supabase tables without Row Level Security, policies that let anyone write, Firebase rules left in test mode.'],
  ['Unprotected API routes', 'Routes that change data, send email or call paid AI with no login check.'],
  ['Fake payments', 'Stripe webhooks that don’t check the signature, so anyone can mark an order as paid.'],
  ['Surprise AI bills', 'AI calls from the browser, and AI routes with no rate limit.'],
  ['Surprise cloud bills', 'Requests on every render, fast polling, database triggers that set themselves off, every-minute cron jobs.'],
  ['Made-up packages', 'Packages that don’t exist, are brand new, or are one letter off a popular one. AI tools invent these; attackers register them.'],
  ['Injection', 'SQL built from user input, and raw HTML that could run someone else’s script.'],
  ['Logins', 'Hard-coded passwords, admin checks that only happen in the browser, unverified tokens, weak password hashing.'],
  ['Risky settings', 'Debug mode on, HTTPS checks off, CORS open to every site.'],
  ['Data in the wrong place', 'Database files, dumps and private keys in the repo or in a public folder.'],
];

export function renderShipHome(app: HTMLElement, deps: ShipDeps, busy?: string) {
  document.title = 'Is your app safe to launch? · Review Map';
  const input = h('input', { type: 'file', hidden: true, multiple: true });
  input.webkitdirectory = true;
  input.addEventListener('change', () => input.files?.length && deps.onFolder(input.files));
  const pick = h('button', { className: 'btn primary', type: 'button' }, 'Choose your project folder');
  pick.addEventListener('click', () => input.click());

  const url = h('input', { className: 'url', type: 'url', placeholder: 'https://github.com/you/your-app', 'aria-label': 'Public GitHub repository link' });
  const go = h('button', { className: 'btn', type: 'button' }, 'Check repo');
  go.addEventListener('click', () => deps.onRepo(url.value));
  url.addEventListener('keydown', (e) => e.key === 'Enter' && deps.onRepo(url.value));

  const cmd = 'npx reviewmap ship';
  const cmdBtn = h('button', { className: 'cmd', type: 'button', title: 'Copy' }, h('span', { className: 'muted' }, '$ '), cmd);
  cmdBtn.addEventListener('click', () => void deps.copy(cmd, 'Command'));
  const example = h('button', { className: 'link', type: 'button' }, 'see an example report');
  example.addEventListener('click', deps.onExample);

  app.replaceChildren(
    h(
      'section',
      { className: 'ship-home wrap' },
      h(
        'div',
        { className: 'ship-intro' },
        h('p', { className: 'label' }, 'Launch check'),
        h('h1', {}, 'Is your app safe', h('br'), 'to put online?'),
        h(
          'p',
          { className: 'lede' },
          'Built it with Lovable, Bolt, Cursor, Claude or by hand? Drop the project folder. In a few seconds you’ll see leaked keys, open databases and unprotected routes, explained in plain words, with a prompt that tells your AI exactly how to fix each one.',
        ),
      ),
      h(
        'div',
        { className: `drop-zone${busy ? ' busy' : ''}`, 'aria-busy': busy ? 'true' : 'false' },
        busy
          ? h('div', { className: 'drop-busy' }, h('span', { className: 'spinner', 'aria-hidden': 'true' }), h('p', {}, busy))
          : h(
              'div',
              { className: 'drop-inner' },
              h('p', { className: 'drop-title' }, 'Drop your project folder here'),
              h('p', { className: 'muted small' }, 'node_modules, builds and images are skipped. Nothing is uploaded.'),
              h('div', { className: 'drop-actions' }, pick, input),
            ),
      ),
      h('div', { className: 'url-row' }, h('span', { className: 'muted small' }, 'Public GitHub repo'), url, go),
      h('div', { className: 'ship-alt' }, h('span', { className: 'muted small' }, 'In a terminal:'), cmdBtn, h('span', { className: 'muted small' }, 'or ', example, '.')),
      h('p', { className: 'fine' }, 'Everything runs in this tab. Your files never leave your computer; a GitHub link downloads the public repo straight from GitHub to this page. Package names (and nothing else) are looked up on npm and PyPI. No AI, no account.'),
    ),
    h(
      'section',
      { className: 'how wrap' },
      h('h2', {}, 'What it looks for'),
      h('p', { className: 'muted' }, 'The mistakes behind most “my app got hacked” and “my API bill is $4,000” stories. Every check is a plain rule you can read.'),
      h(
        'div',
        { className: 'examples' },
        ABOUT.map(([t, d]) => h('div', { className: 'ex' }, h('p', { className: 'ex-title' }, t), h('p', { className: 'muted small' }, d))),
      ),
    ),
  );
}

function findingCard(f: ShipFinding, i: number, deps: ShipDeps) {
  const copyBtn = h('button', { className: 'btn small primary', type: 'button' }, 'Copy fix prompt');
  copyBtn.addEventListener('click', () => void deps.copy(f.prompt, 'Prompt'));
  return h(
    'article',
    { className: `issue issue-${f.severity}`, id: `issue-${i + 1}` },
    h('div', { className: 'issue-head' }, chip(f.severity), h('h3', {}, f.title)),
    f.path ? h('p', { className: 'issue-where mono' }, f.path, f.line ? h('span', { className: 'muted' }, `:${f.line}`) : null) : null,
    f.excerpt ? h('pre', { className: 'issue-code' }, h('code', {}, f.excerpt)) : null,
    h('p', { className: 'issue-what' }, f.what),
    h('ol', { className: 'issue-fix' }, f.fix.map((s) => h('li', {}, s))),
    h(
      'div',
      { className: 'issue-actions' },
      copyBtn,
      h('details', { className: 'prompt-peek' }, h('summary', {}, 'Show prompt'), h('pre', {}, f.prompt)),
    ),
  );
}

export function renderShipReport(app: HTMLElement, r: ShipReport, deps: ShipDeps & { again: () => void; shareUrl?: string }) {
  const n = (s: ShipSeverity) => r.findings.filter((f) => f.severity === s).length;
  const worst = SEVERITY_ORDER.find((s) => n(s));
  document.title = `${r.score}/100: ${r.project} · Launch check`;

  const fixAll = h('button', { className: 'btn primary', type: 'button' }, r.findings.length ? 'Copy one prompt to fix everything' : 'Copy a double-check prompt');
  fixAll.addEventListener('click', () => void deps.copy(allFixesPrompt(r), 'Prompt'));
  const share = h('button', { className: 'btn', type: 'button' }, 'Share result');
  share.addEventListener('click', () => void deps.copy(shareText(r, deps.shareUrl ?? `${SITE}#/ship`), 'Summary (no code or paths)'));
  const again = h('button', { className: 'btn', type: 'button' }, 'Check another');
  again.addEventListener('click', deps.again);

  const tone = worst === 'critical' ? 'bad' : worst === 'high' ? 'warn' : 'good';
  const meter = h('div', { className: 'meter', role: 'img', 'aria-label': `Score ${r.score} out of 100` }, h('span', { className: `meter-fill ${tone}`, style: `width:${Math.max(2, r.score)}%` }));

  const checks = h(
    'ul',
    { className: 'check-list' },
    r.checks.map((c) =>
      h(
        'li',
        { className: `check-${c.status}` },
        h('span', { className: 'check-mark', 'aria-hidden': 'true' }, c.status === 'pass' ? '✓' : c.status === 'fail' ? String(c.count) : '–'),
        h('span', {}, c.name, c.status === 'skip' ? h('span', { className: 'muted' }, ' (not used)') : null),
      ),
    ),
  );

  app.replaceChildren(
    h(
      'section',
      { className: 'ship-report wrap' },
      h(
        'header',
        { className: `ship-summary tone-${tone}` },
        h(
          'div',
          { className: 'score' },
          h('span', { className: 'score-n' }, String(r.score)),
          h('span', { className: 'score-of' }, '/100'),
        ),
        h(
          'div',
          { className: 'ship-summary-main' },
          h('h1', { className: 'verdict' }, r.verdict),
          h('p', { className: 'muted small mono' }, [r.project, r.stack.join(', '), `${r.scanned} files checked`].filter(Boolean).join(' · ')),
          meter,
          h(
            'div',
            { className: 'sev-counts' },
            SEVERITY_ORDER.filter((s) => n(s)).map((s) => h('span', { className: 'sev-count' }, chip(s), ` ${n(s)}`)),
          ),
        ),
        h('div', { className: 'summary-actions ship-actions' }, fixAll, share, again),
      ),
      h(
        'div',
        { className: 'ship-layout' },
        h(
          'div',
          { className: 'issues' },
          r.findings.length
            ? r.findings.map((f, i) => findingCard(f, i, deps))
            : h(
                'div',
                { className: 'all-clear' },
                h('h2', {}, 'Nothing to fix.'),
                h('p', { className: 'muted' }, 'None of the checks found a problem. Have a look at the “check by hand” list, then ship it.'),
              ),
        ),
        h(
          'aside',
          { className: 'ship-side' },
          h('p', { className: 'label' }, 'Checks'),
          checks,
          r.fine.length ? h('div', { className: 'side-block' }, h('p', { className: 'label' }, 'Looks scary, but it’s fine'), r.fine.map((x) => h('div', { className: 'note' }, h('p', { className: 'note-title' }, x.title), h('p', { className: 'muted small' }, x.text)))) : null,
          r.manual.length ? h('div', { className: 'side-block' }, h('p', { className: 'label' }, 'Check these by hand'), r.manual.map((x) => h('div', { className: 'note' }, h('p', { className: 'note-title' }, x.title), h('p', { className: 'muted small' }, x.text)))) : null,
          h('p', { className: 'fine' }, 'Rule-based and repeatable: the same project always gets the same result. Nothing you checked left this page.'),
        ),
      ),
    ),
  );
}
