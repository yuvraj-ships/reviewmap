/** "Why was my app rejected?": paste the message, add the code, see the cause and what to answer. */
import { POLICY_CHECKED, REJECT_LABEL, rejectHeadline, rejectionPrompt, storeName, type Evidence, type RejectReason, type RejectReport, type RejectVerdict, type Store } from '../core/ship/rejected.js';
import { h } from './dom.js';

export interface RejectedDeps {
  copy: (text: string, what: string) => Promise<void>;
  /** The message box changed. Kept so it survives going to the report and back. */
  onMessage: (text: string) => void;
  onStore: (store: Store | undefined) => void;
  /** Explain the message on its own. */
  onExplain: () => void;
  onFolder: (list: FileList) => void;
  onRepo: (url: string) => void;
  onExample: () => void;
}

const TONE: Record<RejectVerdict, string> = { found: 'critical', probably: 'high', store: 'low', unchecked: 'low' };
const checkedDate = new Date(`${POLICY_CHECKED}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const COVERS: [string, string][] = [
  ['Payments', 'Outside payment for digital items, no restore button, a paywall without the price, terms or privacy links.'],
  ['“We couldn’t log in”', 'Missing test accounts and one-time codes the reviewer can’t get.'],
  ['Crashes and unfinished screens', 'Placeholder text, a server address that only works on your computer, missing permission messages.'],
  ['Privacy', 'Account deletion, vague permission messages, tracking, privacy policy, Data safety, and sending data to AI services.'],
  ['Android permissions', 'SMS, call log, all files, photos, background location and others Google only allows for some apps.'],
  ['“It’s just a website” and spam', 'Apps that only open a web page, and apps that look like many others.'],
  ['People posting', 'No way to report content or block someone.'],
  ['Store page and testing', 'Screenshots, names, and Google’s 12 testers for 14 days rule. Code can’t show these, so you get the steps.'],
];

/** Folder button and GitHub link. Used on the first page and on a report that has no code yet. */
function addCode(deps: RejectedDeps, busy?: string): HTMLElement[] {
  const input = h('input', { type: 'file', hidden: true, multiple: true });
  input.webkitdirectory = true;
  input.addEventListener('change', () => input.files?.length && deps.onFolder(input.files));
  const pick = h('button', { className: 'btn primary', type: 'button' }, 'Choose your project folder');
  pick.addEventListener('click', () => input.click());
  const url = h('input', { className: 'url', type: 'url', placeholder: 'https://github.com/you/your-app', 'aria-label': 'Public GitHub repository link' });
  const go = h('button', { className: 'btn', type: 'button', disabled: !!busy }, 'Check repo');
  go.addEventListener('click', () => deps.onRepo(url.value));
  url.addEventListener('keydown', (e) => e.key === 'Enter' && deps.onRepo(url.value));
  return [
    h(
      'div',
      { className: `drop-zone${busy ? ' busy' : ''}`, 'aria-busy': busy ? 'true' : 'false' },
      busy
        ? h('div', { className: 'drop-busy' }, h('span', { className: 'spinner', 'aria-hidden': 'true' }), h('p', {}, busy))
        : h(
            'div',
            { className: 'drop-inner' },
            h('p', { className: 'drop-title' }, 'Drop your app’s folder here'),
            h('p', { className: 'muted small' }, 'Flutter, React Native, Expo, Android or iOS. Nothing is uploaded.'),
            h('div', { className: 'drop-actions' }, pick, input),
          ),
    ),
    h('div', { className: 'url-row' }, h('span', { className: 'muted small' }, 'Public GitHub repo'), url, go),
  ];
}

export function renderRejectedHome(app: HTMLElement, state: { message: string; store?: Store }, deps: RejectedDeps, busy?: string) {
  document.title = 'Why was my app rejected? · Review Map';
  const area = h('textarea', {
    className: 'paste reject-paste',
    spellcheck: false,
    placeholder: 'Paste the whole message from App Review or Google Play.\n\nFor example: “Guideline 2.1 - Performance - App Completeness…” or “Your app is not compliant with…”',
    'aria-label': 'Rejection message',
  });
  area.value = state.message;
  area.addEventListener('input', () => deps.onMessage(area.value));
  area.addEventListener('keydown', (e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && deps.onExplain());
  const go = h('button', { className: 'btn', type: 'button', disabled: !!busy }, 'Explain the message only');
  go.addEventListener('click', deps.onExplain);
  const select = h(
    'select',
    { className: 'reject-pick', 'aria-label': 'Which store' },
    h('option', { value: '' }, 'Work out the store for me'),
    h('option', { value: 'apple' }, 'App Store'),
    h('option', { value: 'google' }, 'Google Play'),
  );
  select.value = state.store ?? '';
  select.addEventListener('change', () => deps.onStore((select.value || undefined) as Store | undefined));
  const example = h('button', { className: 'link', type: 'button' }, 'see an example');
  example.addEventListener('click', deps.onExample);
  const cmd = h('button', { className: 'cmd', type: 'button', title: 'Copy' }, h('span', { className: 'muted' }, '$ '), 'npx reviewmap rejected');
  cmd.addEventListener('click', () => void deps.copy('npx reviewmap rejected', 'Command'));

  app.replaceChildren(
    h(
      'section',
      { className: 'ship-home wrap' },
      h(
        'div',
        { className: 'ship-intro' },
        h('p', { className: 'label' }, 'App Store and Google Play'),
        h('h1', {}, 'Why was my app rejected?'),
        h('p', { className: 'lede' }, 'Paste the message, then add your app’s code. You’ll see what each point means, what in your code could cause it, how to fix it and what to answer the reviewer.'),
      ),
      h('h2', { className: 'reject-step' }, '1. The message'),
      h('div', { className: 'input-card' }, area, h('div', { className: 'input-row' }, go, select, h('span', { className: 'muted small' }, 'or ', example))),
      h('h2', { className: 'reject-step' }, '2. Your app’s code'),
      ...addCode(deps, busy),
      h('div', { className: 'ship-alt' }, h('span', { className: 'muted small' }, 'In a terminal:'), cmd),
      h('p', { className: 'fine' }, 'Runs in this tab. Your message and your code aren’t uploaded, and no AI is involved. A GitHub link downloads the public repo straight from GitHub to this page.'),
    ),
    h(
      'section',
      { className: 'how wrap' },
      h('h2', {}, 'What it knows'),
      h('p', { className: 'muted' }, `Written from the official App Store and Google Play rules, last read on ${checkedDate}. Every answer links to the official page.`),
      h('div', { className: 'examples' }, COVERS.map(([t, d]) => h('div', { className: 'ex' }, h('p', { className: 'ex-title' }, t), h('p', { className: 'muted small' }, d)))),
    ),
  );
}

function evidenceCard(e: Evidence, deps: RejectedDeps) {
  const copy = h('button', { className: 'btn small primary', type: 'button' }, 'Copy fix prompt');
  copy.addEventListener('click', () => void deps.copy(e.prompt, 'Prompt'));
  return h(
    'div',
    { className: 'reject-evidence' },
    h('p', { className: 'ex-title' }, e.title),
    e.path ? h('p', { className: 'issue-where mono' }, e.path, e.line ? h('span', { className: 'muted' }, `:${e.line}`) : null) : null,
    e.excerpt ? h('pre', { className: 'issue-code' }, h('code', {}, e.excerpt)) : null,
    h('p', { className: 'issue-what' }, e.what),
    h('p', { className: 'issue-what' }, h('b', {}, 'Fix: '), e.fix),
    h('div', { className: 'issue-actions' }, copy, h('details', { className: 'prompt-peek' }, h('summary', {}, 'Show prompt'), h('pre', {}, e.prompt))),
  );
}

const tag = (v: RejectVerdict) => h('span', { className: `lvl lvl-${v === 'store' || v === 'unchecked' ? 'skip' : TONE[v]}` }, REJECT_LABEL[v]);

function reasonCard(r: RejectReason, i: number, deps: RejectedDeps) {
  return h(
    'article',
    { className: `issue issue-${TONE[r.verdict]}`, id: `reason-${i + 1}` },
    h('div', { className: 'issue-head' }, tag(r.verdict), h('h3', {}, r.title)),
    h('p', { className: 'issue-where' }, h('a', { href: r.url, target: '_blank', rel: 'noopener' }, `${r.store === 'google' ? 'Google Play policy: ' : ''}${r.ref}`)),
    h('p', { className: 'issue-what' }, r.meaning),
    r.verdict === 'store' ? h('p', { className: 'issue-what muted' }, 'We found nothing in your code that causes this. Check it in the store or by hand:') : null,
    ...r.evidence.map((e) => evidenceCard(e, deps)),
    h('p', { className: 'label reject-then' }, r.evidence.length ? 'Then, by hand' : 'What to do'),
    h('ol', { className: 'issue-fix' }, r.steps.map((s) => h('li', {}, s))),
  );
}

export function renderRejectedReport(app: HTMLElement, r: RejectReport, deps: RejectedDeps & { again: () => void }, busy?: string) {
  document.title = 'Why was my app rejected? · Review Map';
  const n = (v: RejectVerdict) => r.reasons.filter((x) => x.verdict === v).length;
  const prompt = rejectionPrompt(r);
  const all = prompt ? h('button', { className: 'btn primary', type: 'button' }, 'Copy one prompt to fix it all') : null;
  all?.addEventListener('click', () => void deps.copy(prompt, 'Prompt'));
  const reply = h('textarea', { className: 'paste reject-reply', 'aria-label': 'Draft answer to the reviewer' });
  reply.value = r.reply;
  const copyReply = h('button', { className: 'btn small primary', type: 'button' }, 'Copy the answer');
  copyReply.addEventListener('click', () => void deps.copy(reply.value, 'Answer'));
  const again = h('button', { className: 'btn', type: 'button' }, 'Check another');
  again.addEventListener('click', deps.again);
  const note = (title: string, text: string) => h('div', { className: 'note' }, h('p', { className: 'note-title' }, title), h('p', { className: 'muted small' }, text));

  app.replaceChildren(
    h(
      'section',
      { className: 'ship-report wrap' },
      h(
        'header',
        { className: 'ship-summary reject-summary' },
        h(
          'div',
          { className: 'ship-summary-main' },
          h('p', { className: 'label' }, `Why was my app rejected?${r.store ? ` · ${storeName(r.store)}` : ''}`),
          h('h1', { className: 'verdict' }, rejectHeadline(r)),
          r.project ? h('p', { className: 'muted small mono' }, r.project) : null,
          h('div', { className: 'sev-counts' }, (['found', 'probably', 'store', 'unchecked'] as const).filter(n).map((v) => h('span', { className: 'sev-count' }, tag(v), ` ${n(v)}`))),
        ),
        h('div', { className: 'summary-actions ship-actions' }, all, again),
      ),
      h(
        'div',
        { className: 'ship-layout' },
        h(
          'div',
          { className: 'issues' },
          r.notAnApp
            ? note('This doesn’t look like a phone app', 'We looked for Flutter, React Native, Expo, Android or iOS code and didn’t find it, so only the message was used. If the app is in a subfolder, pick that folder.')
            : null,
          r.partial && r.checkedCode
            ? note('Only part of this app was read', `It has ${r.partial.total.toLocaleString('en')} code files, and a GitHub link reads ${r.partial.read}. “We didn’t find it” may be wrong here. Choose the folder or use the terminal to read all of it.`)
            : null,
          !r.checkedCode
            ? h(
                'section',
                { className: 'reject-add' },
                h('h2', { className: 'reject-step' }, 'Add your code to look for the cause'),
                h('p', { className: 'muted' }, 'So far this only explains the message. With the code, it can point to the file.'),
                ...addCode(deps, busy),
              )
            : null,
          r.hasMessage && !r.reasons.length
            ? h('div', { className: 'all-clear' }, h('h2', {}, 'No reason we recognise.'), h('p', { className: 'muted' }, 'Paste the whole message, including lines like “Guideline 2.1” or “Issue found”. If it’s all there, go back, pick the store by hand and try again.'))
            : null,
          ...r.reasons.map((x, i) => reasonCard(x, i, deps)),
          r.also.length
            ? h(
                'section',
                { className: 'break-section' },
                h('h2', { className: 'break-title' }, r.reasons.length ? 'Look at these too, before you send it again' : 'What could get it rejected'),
                h('p', { className: 'muted' }, r.reasons.length ? 'The message doesn’t mention them, but they could be the next rejection.' : 'These come from the code alone. Paste the message to see which ones matter.'),
                r.also.map((e) => evidenceCard(e, deps)),
              )
            : null,
        ),
        h(
          'aside',
          { className: 'ship-side' },
          r.reply
            ? h(
                'div',
                {},
                h('p', { className: 'label' }, 'Draft answer to the reviewer'),
                h('p', { className: 'muted small' }, 'Fix things first. Then fill in the [brackets], delete what isn’t true and send it.'),
                reply,
                h('div', { className: 'issue-actions' }, copyReply),
              )
            : null,
          h(
            'div',
            { className: 'side-block' },
            h('p', { className: 'label' }, 'Good to know'),
            note('This isn’t the store’s answer', 'Only the reviewer knows for sure. “Probably this” means the code fits the message, so check it before you change anything.'),
            r.store === 'google'
              ? note('A rejection isn’t a strike', 'Google says a rejected update doesn’t affect your account. Sending it again and again without a fix can lead to a suspension, and that does count.')
              : note('You can ask and appeal', 'Reply in App Store Connect if a point isn’t clear. If you think they got it wrong, you can appeal to the App Review Board.'),
          ),
          h('p', { className: 'fine' }, `Rules last read on ${checkedDate}. Stores change them, so open the link on each point. Nothing you pasted left this page.`),
        ),
      ),
    ),
  );
}
