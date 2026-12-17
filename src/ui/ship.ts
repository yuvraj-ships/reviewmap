/** The launch check pages: pick a project, then the report. */
import { CONFIDENCE_LABEL, CONFIDENCE_TEXT, SEVERITY_ORDER, SHIP_LABEL, allFixesPrompt, badgeMarkdown, confidenceOf, findingKey, fixFindings, shareText, unifiedDiff, type AllowedFinding, type Project, type ShipFinding, type ShipReport, type ShipSeverity } from '../core/ship/index.js';
import { SITE } from '../core/summary.js';
import { checkResilience, type ResilienceReport } from '../core/ship/resilience.js';
import { checkReadiness, readyPrompt, readyTitle, readyVerdict, type ReadyReport } from '../core/ship/ready.js';
import { callMonthly, findAiCalls, money, PRICES_CHECKED, type BillCall } from '../core/ship/bill.js';
import { encodeShared, SHARE_PREFIX, toShared, type SharedShip } from '../core/share.js';
import { CARD_HEIGHT, CARD_WIDTH, shareCardSvg } from '../core/card.js';
import { findTargets } from '../core/ship/probe.js';
import { h } from './dom.js';

export interface ShipDeps {
  copy: (text: string, what: string) => Promise<void>;
  onFolder: (list: FileList) => void;
  onRepo: (url: string) => void;
  onExample: () => void;
  onAppExample: () => void;
}

const sevClass: Record<ShipSeverity, string> = { critical: 'lvl-critical', high: 'lvl-high', medium: 'lvl-medium', low: 'lvl-low' };
export const chip = (s: ShipSeverity) => h('span', { className: `lvl ${sevClass[s]}` }, SHIP_LABEL[s]);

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
  ['Supabase, Next.js, Stripe', 'Views that skip Row Level Security, roles in user_metadata, an old Next.js whose middleware can be skipped, plans unlocked by the success page.'],
  ['Risky settings', 'Debug mode on, HTTPS checks off, CORS open to every site.'],
  ['Data in the wrong place', 'Database files, dumps and private keys in the repo or in a public folder.'],
  ['Python apps', 'Django, Flask and FastAPI: hard-coded secret keys, open CORS, views left on AllowAny, and user input passed to eval, pickle, the shell or a template.'],
  ['Phone apps', 'Flutter, React Native and native apps: keys and .env files packed into the app, HTTPS checks turned off, logins in plain storage, purchases unlocked without checking, exported components.'],
  ['What your AI agent can break', 'Claude Code, Cursor and Codex settings: database, cloud and payment tools with full access, “run anything without asking”, live keys the agent can read, and reset scripts aimed at your live database.'],
  ['Ready for the stores?', 'Apps: com.example IDs, debug-signed releases, Google Play’s API level, no account deletion, no Sign in with Apple, missing iOS permission messages and privacy manifest.'],
  ['Ready to launch?', 'A real page title, a link preview image, a privacy policy, a 404 page, error tracking and the rest of what people notice in the first minute.'],
];

type How = 'code' | 'live' | 'hand';
const HOW: Record<How, string> = { code: 'Checked in your code', live: 'Checked on your live site', hand: 'Try it yourself' };

/** What a curious stranger tries in the first hour after you post your app, and how each is covered. */
const TRIES: [string, string, How, string][] = [
  ['They type /admin after your address.', 'If the page loads and its buttons work, they’re the admin now.', 'code', 'Admin routes with no login check, and admin checks done only in the browser. With --url we also tell you if /admin opens for a stranger.'],
  ['They change the number in the URL.', 'Order 1041 becomes 1042, and now they’re reading someone else’s order, invoice or messages.', 'code', 'Routes that load a record by its ID without checking it belongs to the person asking.'],
  ['They look for your keys in the page.', 'Your website’s JavaScript is public. A key in it is everyone’s key.', 'code', 'Keys written in code and secrets in NEXT_PUBLIC_ or VITE_ variables. With --url we also scan the JavaScript your live site sends.'],
  ['They edit the price before paying.', 'If the browser sends the price, they choose the price.', 'code', 'Payment code that takes a price or total from the request.'],
  ['They order −1 of something.', 'A negative quantity can turn a charge into a refund or a free order.', 'code', 'Quantities used without a check for whole numbers in a sensible range.'],
  ['They fake a “payment succeeded” message.', 'Your payment webhook is just a URL. Without a signature check, anyone can call it.', 'code', 'Stripe and other webhooks that don’t verify the signature.'],
  ['They use one coupon a hundred times.', 'The code is checked, but nobody writes down that it was used.', 'code', 'Coupon, promo and referral codes with no record of redemptions.'],
  ['They sign up with "role": "admin".', 'If sign-up saves whatever the browser sends, they pick their own role, plan or credits.', 'code', 'Database writes that save the whole request, and requests that set role, plan or credits.'],
  ['They guess the 6-digit login code.', 'A million options sounds like a lot. A script tries them in minutes.', 'code', 'Login, code and password checks with no rate limit or lockout.'],
  ['They tell your AI to ignore its instructions.', 'If their text lands in your system prompt, they can rewrite it.', 'code', 'System prompts built from user input, and AI answers run as code or SQL. Also try it yourself: ask your bot for its instructions.'],
  ['They put a script in their username.', 'If you show it as HTML, it runs for everyone who sees it.', 'code', 'Raw HTML on the page (innerHTML, dangerouslySetInnerHTML, v-html) without cleaning.'],
  ['They upload something that isn’t a photo.', 'A web page, a program or a 2 GB file, saved on your storage and served from your domain.', 'code', 'Uploads with no file type check or no size limit.'],
  ['They download your .env or .git folder.', 'Bots request these on every site, all day. One mistake in your deploy and every key is theirs.', 'live', 'npx reviewmap ship --url your-site.com requests them and tells you if they’re really there.'],
  ['They read your database with the public key.', 'Your Supabase or Firebase key is public by design. The rules are all that stand between it and your data.', 'code', 'Tables without Row Level Security, views and functions that skip it, policies that let anyone write, Firebase rules in test mode, service keys in the wrong place.'],
];

/** Choose a folder, paste a repo link or copy the command. Used on the home page and the launch check page. */
export function launchPicker(deps: ShipDeps, busy?: string): HTMLElement[] {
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
  const appExample = h('button', { className: 'link', type: 'button' }, 'a Flutter app');
  appExample.addEventListener('click', deps.onAppExample);

  return [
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
    h('div', { className: 'ship-alt' }, h('span', { className: 'muted small' }, 'In a terminal:'), cmdBtn, h('span', { className: 'muted small' }, 'or ', example, ' for a web app or ', appExample, '.')),
    h('p', { className: 'fine' }, 'Everything runs in this tab. Your files never leave your computer; a GitHub link downloads the public repo straight from GitHub to this page. Package names (and nothing else) are looked up on npm and PyPI. No AI, no account.'),
  ];
}

export function renderShipHome(app: HTMLElement, deps: ShipDeps, busy?: string) {
  document.title = 'Is your app safe to launch? · Review Map';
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
          'Built it with Lovable, Bolt, Cursor, Claude or by hand? A website, an API or a phone app (Flutter, React Native, Android, iOS)? Drop the project folder. In a few seconds you’ll see leaked keys, open databases and unprotected routes, explained in plain words, with a ready-made fix or a prompt that tells your AI exactly how to fix each one.',
        ),
      ),
      ...launchPicker(deps, busy),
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
    h(
      'section',
      { className: 'how wrap', id: 'tries' },
      h('h2', {}, `${TRIES.length} things people try on a new app`),
      h('p', { className: 'muted' }, 'Post your app anywhere and someone will poke at it within the hour, usually just to see what happens. None of this needs hacking skills. Here’s each one, and how the launch check covers it.'),
      h(
        'ol',
        { className: 'tries' },
        TRIES.map(([doing, why, how, check], i) =>
          h(
            'li',
            {},
            h('span', { className: 'try-n' }, String(i + 1).padStart(2, '0')),
            h('div', {}, h('p', { className: 'ex-title' }, doing), h('p', { className: 'muted small' }, why)),
            h('div', {}, h('span', { className: `try-how how-${how}` }, HOW[how]), h('p', { className: 'muted small' }, check)),
          ),
        ),
      ),
    ),
  );
}

/** Text with `names` shown as code. */
const withCode = (text: string) => text.split(/`([^`]+)`/).map((part, i) => (i % 2 ? h('code', {}, part) : part));

export interface ShipReportDeps extends ShipDeps {
  again: () => void;
  shareUrl?: string;
  /** Mark a finding as fine in this browser. */
  onFine?: (f: ShipFinding) => void;
  /** Undo a mark made in this browser. */
  onUnfine?: (key: string) => void;
  /** Keys of findings marked as fine in this browser (the rest came from .reviewmap.json). */
  markedHere?: Set<string>;
  /** The checked files, so ready-made fixes can be built. */
  project?: Project;
  /** Save a file to the person's computer. */
  download?: (name: string, text: string) => void;
  /** Show a short message. */
  notify?: (msg: string, bad?: boolean) => void;
  /** Run the break-in test against the project's own database, then show the report again. */
  onProbe?: () => Promise<void>;
}

/** Draw the share card to a PNG, in this tab. */
export function cardPng(svg: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = CARD_WIDTH;
      canvas.height = CARD_HEIGHT;
      canvas.getContext('2d')!.drawImage(img, 0, 0);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Couldn’t make the image.'))), 'image/png');
    };
    img.onerror = () => reject(new Error('Couldn’t make the image.'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

const PATCH_FILE = 'reviewmap-fixes.patch';

/** A patch, with added and removed lines coloured. */
const diffView = (patch: string) =>
  h(
    'pre',
    { className: 'diff-view' },
    patch
      .replace(/\n$/, '')
      .split('\n')
      .map((l) => h('span', { className: /^\+(?!\+\+)/.test(l) ? 'd-add' : /^-(?!--)/.test(l) ? 'd-del' : /^(@@|diff |new file|--- |\+\+\+ )/.test(l) ? 'd-meta' : '' }, l || ' ')),
  );

/** The .reviewmap.json lines that keep these findings marked as fine for everyone. */
export function allowJson(list: AllowedFinding[]): string {
  const allow = list.map((a) => ({ check: a.check, ...(a.path && !/^https?:/.test(a.path) ? { path: a.path } : {}), title: a.title.replace(/`/g, ''), reason: a.reason }));
  return JSON.stringify({ allow }, null, 2);
}

function findingCard(f: ShipFinding, i: number, deps: ShipReportDeps, patch?: { text: string; after: string[] }) {
  const copyBtn = h('button', { className: patch ? 'btn small' : 'btn small primary', type: 'button' }, 'Copy fix prompt');
  copyBtn.addEventListener('click', () => void deps.copy(f.prompt, 'Prompt'));
  const conf = confidenceOf(f);
  const fineBtn = deps.onFine ? h('button', { className: 'btn small', type: 'button', title: 'Checked it yourself? Hide it here and copy the line for .reviewmap.json from the side panel.' }, 'It’s fine') : null;
  fineBtn?.addEventListener('click', () => deps.onFine!(f));
  return h(
    'article',
    { className: `issue issue-${f.severity}`, id: `issue-${i + 1}` },
    h('div', { className: 'issue-head' }, chip(f.severity), h('h3', {}, ...withCode(f.title)), h('span', { className: `conf conf-${conf}`, title: CONFIDENCE_TEXT[conf] }, CONFIDENCE_LABEL[conf])),
    f.path ? h('p', { className: 'issue-where mono' }, f.path, f.line ? h('span', { className: 'muted' }, `:${f.line}`) : null) : null,
    f.excerpt ? h('pre', { className: 'issue-code' }, h('code', {}, f.excerpt)) : null,
    h('p', { className: 'issue-what' }, ...withCode(f.what)),
    h('ol', { className: 'issue-fix' }, f.fix.map((s) => h('li', {}, s))),
    patch ? readyFix(patch, deps) : null,
    h(
      'div',
      { className: 'issue-actions' },
      copyBtn,
      fineBtn,
      h('details', { className: 'prompt-peek' }, h('summary', {}, 'Show prompt'), h('pre', {}, f.prompt)),
    ),
  );
}

function readyFix(patch: { text: string; after: string[] }, deps: ShipReportDeps) {
  const copy = h('button', { className: 'btn small primary', type: 'button' }, 'Copy patch');
  copy.addEventListener('click', () => void deps.copy(patch.text, 'Patch'));
  return h(
    'details',
    { className: 'ready-fix' },
    h('summary', {}, h('span', { className: 'ready-tag' }, 'Ready-made fix'), ' Show the change'),
    diffView(patch.text),
    patch.after.length ? h('ul', { className: 'muted small ready-after' }, patch.after.map((a) => h('li', {}, a))) : null,
    h('div', { className: 'issue-actions' }, copy, h('span', { className: 'muted small' }, `Save it as a .patch file and run git apply, or use npx reviewmap ship --fix.`)),
  );
}

/** "Will it break?": problems for real users, and things to try by hand. Doesn't change the score. */
function breakSection(rz: ResilienceReport, deps: ShipReportDeps) {
  const cardDeps: ShipReportDeps = { ...deps, onFine: undefined };
  return h(
    'section',
    { className: 'break-section', id: 'will-it-break' },
    h('h2', { className: 'break-title' }, 'Will it break?'),
    h('p', { className: 'muted' }, 'Not security: the things that go wrong for real people on real phones. Double taps, repeated webhooks, slow networks, a phone going to sleep. They don’t change the score.'),
    rz.findings.length ? rz.findings.map((f, i) => findingCard(f, 1000 + i, cardDeps)) : h('p', { className: 'muted small' }, 'Nothing found in the code. Still worth trying the list below.'),
    h('p', { className: 'label break-try-label' }, 'Try these by hand before you launch'),
    h(
      'ul',
      { className: 'try-list' },
      rz.tryIt.map((t) => h('li', {}, h('label', {}, h('input', { type: 'checkbox' }), h('span', {}, h('strong', {}, t.title), h('span', { className: 'muted small' }, t.how))))),
    ),
  );
}

/** "Ready to launch?": title, link preview, privacy policy and the rest. Doesn't change the score. */
function readySection(rd: ReadyReport, deps: ShipReportDeps) {
  const shown = rd.items.filter((i) => i.status !== 'skip');
  const missing = shown.filter((i) => i.status === 'fail');
  const all = missing.length ? h('button', { className: 'btn small primary', type: 'button' }, `Copy one prompt to add all ${missing.length}`) : null;
  all?.addEventListener('click', () => void deps.copy(readyPrompt(rd), 'Prompt'));
  return h(
    'section',
    { className: 'break-section ready-section', id: 'ready-to-launch' },
    h('h2', { className: 'break-title' }, `${readyTitle(rd)} `, h('span', { className: `ready-pct ${rd.percent >= 75 ? 'good' : rd.percent >= 50 ? 'warn' : 'bad'}` }, `${rd.percent}%`)),
    h('p', { className: 'muted' }, `${readyVerdict(rd)} ${rd.kind === 'mobile' ? 'What Google Play and App Review check, and what people notice in the first minute.' : 'Not security: the things people notice in the first minute.'} They don’t change the score.`),
    all,
    h(
      'ul',
      { className: 'ready-list' },
      [...missing, ...shown.filter((i) => i.status === 'pass')].map((i) => {
        if (i.status === 'pass') return h('li', { className: 'ready-item done' }, h('span', { className: 'ready-mark' }, '✓'), h('div', {}, h('strong', {}, i.title), h('span', { className: 'muted small' }, i.found)));
        const copy = h('button', { className: 'btn small', type: 'button' }, 'Copy prompt');
        copy.addEventListener('click', () => void deps.copy(i.prompt, 'Prompt'));
        return h(
          'li',
          { className: 'ready-item' },
          h('span', { className: 'ready-mark' }, '✗'),
          h(
            'details',
            {},
            h('summary', {}, h('strong', {}, i.title), h('span', { className: 'muted small' }, i.found)),
            h('p', { className: 'small' }, i.why),
            h('p', { className: 'small' }, h('b', {}, 'Fix: '), i.fix),
            copy,
          ),
        );
      }),
    ),
    h('p', { className: 'fine' }, 'In a terminal: ', h('code', {}, 'npx reviewmap ready')),
  );
}

/** The rough AI bill, with traffic you can change. */
/** "Try to break in": shown when the project has a Supabase or Firebase config, before the test has run. */
function breakInCard(r: ShipReport, deps: ShipReportDeps) {
  const targets = deps.project ? findTargets(deps.project) : [];
  if (!targets.length || !deps.onProbe || r.checks.some((c) => c.id === 'break-in' && c.status !== 'skip')) return null;
  const example = deps.project?.source === 'sample';
  const fromGitHub = deps.project?.source === 'github';
  const where = targets.map((t) => (t.kind === 'supabase' ? `your Supabase database (${t.url.replace(/^https:\/\//, '')})` : `your Firebase project (${t.projectId})`)).join(' and ');
  const mine = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const go = h('button', { className: 'btn primary', type: 'button', disabled: !example }, 'Try to break in') as HTMLButtonElement;
  mine.addEventListener('change', () => (go.disabled = !mine.checked));
  go.addEventListener('click', () => {
    go.disabled = true;
    go.textContent = 'Asking your database…';
    void deps.onProbe!().catch((e: Error) => {
      deps.notify?.(e.message, true);
      go.disabled = false;
      go.textContent = 'Try to break in';
    });
  });
  return h(
    'section',
    { className: 'bill-card break-in-card' },
    h('p', { className: 'label' }, 'Break-in test'),
    h('h2', { className: 'break-in-title' }, 'Can a stranger read your data?'),
    fromGitHub
      ? h('p', { className: 'muted' }, 'This test asks your database directly, so it only runs on your own project: drop your project folder here, or run ', h('code', {}, 'npx reviewmap ship --probe'), ' in it.')
      : [
          h('p', { className: 'muted' }, `We’ll ask ${where}, from this tab, what someone who isn’t logged in could read, using only the public key your app already ships. We only count rows: nothing is downloaded or changed, and the requests go straight from this tab to your database.`),
          example
            ? h('p', { className: 'muted small' }, 'This is a made-up app, so its database is simulated.')
            : h('label', { className: 'share-opt muted small' }, mine, ' This is my project, and I’m allowed to test it'),
          h('div', { className: 'issue-actions' }, go),
        ],
  );
}

function billCard(calls: BillCall[]) {
  const users = h('input', { type: 'number', min: '0', step: '10', value: '100', className: 'bill-in', 'aria-label': 'Users a day' }) as HTMLInputElement;
  const uses = h('input', { type: 'number', min: '0', step: '1', value: '3', className: 'bill-in', 'aria-label': 'Times each user uses each AI feature a day' }) as HTMLInputElement;
  const total = h('span', { className: 'bill-total' });
  const rows = h('ul', { className: 'bill-rows' });
  const abuse = calls.filter((c) => c.perCall !== undefined && (c.browser || c.unlimited)).reduce((n, c) => n + c.perCall! * (c.loop ? 10 : 1) * 86_400, 0);
  const update = () => {
    const u = Math.max(0, Number(users.value) || 0);
    const k = Math.max(0, Number(uses.value) || 0);
    total.textContent = money(calls.reduce((n, c) => n + callMonthly(c, u, k), 0));
    rows.replaceChildren(
      ...calls.map((c) =>
        h(
          'li',
          {},
          h('span', { className: 'mono small' }, `${c.path}:${c.line}`),
          h('span', { className: 'bill-model' }, c.model ?? (c.modelFrom ? `set by ${c.modelFrom}` : 'model not found')),
          h('span', { className: 'bill-cost' }, c.perCall === undefined ? 'price unknown' : `${money(callMonthly(c, u, k))} a month`),
        ),
      ),
    );
  };
  users.addEventListener('input', update);
  uses.addEventListener('input', update);
  update();
  const notes = [...new Set(calls.flatMap((c) => c.notes))];
  return h(
    'section',
    { className: 'bill-card' },
    h('p', { className: 'label' }, 'Rough AI bill'),
    h('p', { className: 'bill-line' }, total, h('span', { className: 'muted' }, ' a month')),
    h('p', { className: 'muted small bill-inputs' }, 'At ', users, ' users a day, each using every AI feature ', uses, ' times a day.'),
    rows,
    abuse > 0 ? h('p', { className: 'bill-abuse' }, `If someone abuses it: up to ${money(abuse)} a day.`, h('span', { className: 'muted small' }, ' One script, one request a second, on AI calls with no rate limit or a key in the browser.')) : null,
    notes.length ? h('ul', { className: 'muted small bill-notes' }, notes.map((x) => h('li', {}, x))) : null,
    h('p', { className: 'fine' }, `Standard prices, checked ${PRICES_CHECKED}. Assumes about 500 tokens in and 400 out per call. In a terminal: `, h('code', {}, 'npx reviewmap bill --users 1000')),
  );
}

export function renderShipReport(app: HTMLElement, r: ShipReport, deps: ShipReportDeps) {
  const aiCalls = deps.project ? findAiCalls(deps.project) : [];
  const rz = deps.project ? checkResilience(deps.project) : undefined;
  const rd = deps.project ? checkReadiness(deps.project) : undefined;
  const all = deps.project ? fixFindings(deps.project, r.findings) : undefined;
  const patches = new Map<ShipFinding, { text: string; after: string[] }>();
  if (deps.project && all)
    for (const f of all.fixed) {
      const one = fixFindings(deps.project, [f]);
      patches.set(f, { text: unifiedDiff(one.changes), after: one.after });
    }
  const fixesBtn = all?.changes.length && deps.download ? h('button', { className: 'btn', type: 'button', title: 'One patch with every ready-made fix. Apply it with git apply.' }, `Download ${all.fixed.length} fix${all.fixed.length === 1 ? '' : 'es'}`) : null;
  fixesBtn?.addEventListener('click', () => deps.download!(PATCH_FILE, unifiedDiff(all!.changes)));
  const n = (s: ShipSeverity) => r.findings.filter((f) => f.severity === s).length;
  const worst = SEVERITY_ORDER.find((s) => n(s));
  document.title = `${r.score}/100: ${r.project} · Launch check`;

  const fixAll = h('button', { className: 'btn primary', type: 'button' }, r.findings.length ? 'Copy one prompt to fix everything' : 'Copy a double-check prompt');
  fixAll.addEventListener('click', () => void deps.copy(allFixesPrompt(r), 'Prompt'));
  // A link that opens this result. It's built in the browser and lives after the #, so nothing is uploaded.
  const details = h('input', { type: 'checkbox' });
  const link = async () => `${SITE}${SHARE_PREFIX}${await encodeShared(toShared(r, details.checked))}`;
  const share = h('button', { className: 'btn', type: 'button', title: 'A link that opens this result. No code is in it.' }, 'Copy share link');
  share.addEventListener('click', () => void link().then((url) => deps.copy(url, details.checked ? 'Link (with file names)' : 'Link (no code or file names)')));
  const post = h('button', { className: 'btn', type: 'button' }, 'Post on X');
  post.addEventListener('click', () =>
    void link().then((url) => window.open(`https://x.com/intent/post?text=${encodeURIComponent(shareText(r, url))}`, '_blank', 'noopener')),
  );
  const shareOpts = h(
    'label',
    { className: 'share-opt muted small' },
    details,
    ' Include the project and file names (for your team, not for posting)',
  );
  // The share image: score, verdict and counts, drawn here. The project name only goes on it with the box ticked.
  const card = () => cardPng(shareCardSvg(r, { project: details.checked }));
  const saveImg = h('button', { className: 'btn', type: 'button', title: 'A picture of your score for X, Threads or LinkedIn. No code is in it.' }, 'Save image');
  saveImg.addEventListener('click', () =>
    void card()
      .then((b) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = 'launch-check.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        deps.notify?.('Saved launch-check.png. Attach it to your post.');
      })
      .catch((e: Error) => deps.notify?.(e.message, true)),
  );
  const canCopyImg = typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;
  const copyImg = canCopyImg ? h('button', { className: 'btn', type: 'button', title: 'Copy the picture, then paste it into your post' }, 'Copy image') : null;
  copyImg?.addEventListener('click', () =>
    // Safari needs the ClipboardItem made inside the click, with the image still on its way.
    void navigator.clipboard
      .write([new ClipboardItem({ 'image/png': card() })])
      .then(() => deps.notify?.('Image copied. Paste it into your post.'))
      .catch(() => deps.notify?.('Couldn’t copy the image here. Use Save image instead.', true)),
  );
  const badge = h('button', { className: 'btn', type: 'button', title: 'Markdown for your README, showing this score' }, 'Copy badge');
  badge.addEventListener('click', () => void deps.copy(badgeMarkdown(r), 'Badge'));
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
        h('div', { className: 'summary-actions ship-actions' }, fixAll, fixesBtn, share, post, saveImg, copyImg, badge, again, shareOpts),
      ),
      h(
        'div',
        { className: 'ship-layout' },
        h(
          'div',
          { className: 'issues' },
          breakInCard(r, deps),
          aiCalls.length ? billCard(aiCalls) : null,
          r.findings.length
            ? r.findings.map((f, i) => findingCard(f, i, deps, patches.get(f)))
            : h(
                'div',
                { className: 'all-clear' },
                h('h2', {}, 'Nothing to fix.'),
                h('p', { className: 'muted' }, 'None of the checks found a problem. Have a look at the “check by hand” list, then ship it.'),
              ),
          rd ? readySection(rd, deps) : null,
          rz ? breakSection(rz, deps) : null,
        ),
        h(
          'aside',
          { className: 'ship-side' },
          h('p', { className: 'label' }, 'Checks'),
          checks,
          r.allowed.length ? allowedBlock(r.allowed, deps) : null,
          r.fine.length ? h('div', { className: 'side-block' }, h('p', { className: 'label' }, 'Looks scary, but it’s fine'), r.fine.map((x) => h('div', { className: 'note' }, h('p', { className: 'note-title' }, x.title), h('p', { className: 'muted small' }, x.text)))) : null,
          r.manual.length ? h('div', { className: 'side-block' }, h('p', { className: 'label' }, 'Check these by hand'), r.manual.map((x) => h('div', { className: 'note' }, h('p', { className: 'note-title' }, x.title), h('p', { className: 'muted small' }, x.text)))) : null,
          h('p', { className: 'fine' }, 'Rule-based and repeatable: the same project always gets the same result. Nothing you checked left this page.'),
        ),
      ),
    ),
  );
}

function allowedBlock(list: AllowedFinding[], deps: ShipReportDeps) {
  const copyJson = h('button', { className: 'btn small', type: 'button' }, 'Copy for .reviewmap.json');
  copyJson.addEventListener('click', () => void deps.copy(allowJson(list), '.reviewmap.json settings'));
  return h(
    'div',
    { className: 'side-block' },
    h('p', { className: 'label' }, `Marked as fine (${list.length})`),
    list.map((a) => {
      const key = findingKey(a);
      const undo = deps.markedHere?.has(key) && deps.onUnfine ? h('button', { className: 'link small', type: 'button' }, 'Undo') : null;
      undo?.addEventListener('click', () => deps.onUnfine!(key));
      return h('div', { className: 'note' }, h('p', { className: 'note-title' }, ...withCode(a.title), undo ? ' ' : null, undo), h('p', { className: 'muted small' }, a.path ? `${a.path} · ${a.reason}` : a.reason));
    }),
    deps.markedHere?.size ? h('p', { className: 'muted small' }, 'Marks made here are saved in this browser only. Add them to .reviewmap.json in your repo so the CLI, the Action and your team see them too.') : null,
    deps.markedHere?.size ? copyJson : null,
  );
}

/** What someone sees when they open a share link: the summary, and a way to check their own app. */
export function renderSharedShip(app: HTMLElement, s: SharedShip, deps: { checkMine: () => void }) {
  const n = (sev: ShipSeverity) => s.findings.filter((f) => f.s === sev).length;
  const worst = SEVERITY_ORDER.find((sev) => n(sev));
  const tone = worst === 'critical' ? 'bad' : worst === 'high' ? 'warn' : 'good';
  document.title = `${s.score}/100${s.project ? `: ${s.project}` : ''} · Shared launch check`;

  const mine = h('button', { className: 'btn primary', type: 'button' }, 'Check your own app');
  mine.addEventListener('click', deps.checkMine);
  const meta = [s.project, s.stack.join(', '), s.scanned ? `${s.scanned} files checked` : '', s.date ? `checked ${s.date}` : ''].filter(Boolean).join(' · ');

  app.replaceChildren(
    h(
      'section',
      { className: 'ship-report wrap' },
      h('p', { className: 'shared-note muted small' }, 'Someone shared this launch check result with you. It’s a summary: no code was shared, and the link was made in their browser.'),
      h(
        'header',
        { className: `ship-summary tone-${tone}` },
        h('div', { className: 'score' }, h('span', { className: 'score-n' }, String(s.score)), h('span', { className: 'score-of' }, '/100')),
        h(
          'div',
          { className: 'ship-summary-main' },
          h('h1', { className: 'verdict' }, s.verdict),
          meta ? h('p', { className: 'muted small mono' }, meta) : null,
          h('div', { className: 'meter', role: 'img', 'aria-label': `Score ${s.score} out of 100` }, h('span', { className: `meter-fill ${tone}`, style: `width:${Math.max(2, s.score)}%` })),
          h('div', { className: 'sev-counts' }, SEVERITY_ORDER.filter((sev) => n(sev)).map((sev) => h('span', { className: 'sev-count' }, chip(sev), ` ${n(sev)}`))),
        ),
        h('div', { className: 'summary-actions ship-actions' }, mine),
      ),
      h(
        'div',
        { className: 'ship-layout' },
        h(
          'div',
          { className: 'issues' },
          s.findings.length
            ? h(
                'ul',
                { className: 'shared-list' },
                s.findings.map((f) => h('li', {}, chip(f.s), ' ', ...withCode(f.t), f.p ? h('span', { className: 'muted small mono' }, ` ${f.p}${f.l ? `:${f.l}` : ''}`) : null)),
              )
            : h('div', { className: 'all-clear' }, h('h2', {}, 'Nothing to fix.'), h('p', { className: 'muted' }, 'None of the checks found a problem.')),
          h(
            'div',
            { className: 'shared-cta' },
            h('h2', {}, 'Is your app safe to put online?'),
            h('p', { className: 'muted' }, 'The launch check finds leaked keys, open databases, API routes anyone can call and surprise bills, and gives you a prompt to fix each one with AI. Free, no account, and your code never leaves your browser.'),
            (() => {
              const b = h('button', { className: 'btn primary', type: 'button' }, 'Check your own app');
              b.addEventListener('click', deps.checkMine);
              return b;
            })(),
          ),
        ),
        h(
          'aside',
          { className: 'ship-side' },
          h('p', { className: 'label' }, 'Checks'),
          h(
            'ul',
            { className: 'check-list' },
            s.checks.map((c) =>
              h(
                'li',
                { className: `check-${c.st}` },
                h('span', { className: 'check-mark', 'aria-hidden': 'true' }, c.st === 'pass' ? '✓' : c.st === 'fail' ? String(c.c) : '–'),
                h('span', {}, c.n, c.st === 'skip' ? h('span', { className: 'muted' }, ' (not used)') : null),
              ),
            ),
          ),
          h('p', { className: 'fine' }, 'Anyone can make a link like this, so treat the score as what the sender saw, not a guarantee.'),
        ),
      ),
    ),
  );
}
