/**
 * "Will it break?": the things that go wrong for real people on real phones. A double-tapped pay
 * button, a webhook Stripe sends twice, a request that hangs on a slow network, work that silently
 * stops when the response goes out. Separate from the launch check score: these break the app,
 * they don't get it hacked.
 */
import { AI_USE, isHandler } from './signals.js';
import { detectStack, isDocs, isTest, sideOf, type Side } from './project.js';
import type { Project, ShipFinding, ShipSeverity } from './types.js';

export interface TryItem {
  title: string;
  how: string;
}

export interface ResilienceReport {
  project: string;
  findings: ShipFinding[];
  /** Things to try by hand, picked for this app. */
  tryIt: TryItem[];
}

interface File {
  path: string;
  text: string;
  lines: string[];
  side: Side;
  handler: boolean;
}

const JS = /\.(m?[jt]sx?|c[jt]s)$/;
const UI = /\.([jt]sx|vue|svelte|astro)$/;
const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;
const at = (path: string, line?: number) => (line ? `${path} (line ${line})` : path);
const firstLine = (f: File, re: RegExp) => {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? undefined : i + 1;
};

function make(f: File, line: number | undefined, check: string, severity: ShipSeverity, x: Pick<ShipFinding, 'title' | 'what' | 'fix' | 'prompt'> & { confidence?: ShipFinding['confidence'] }): ShipFinding {
  return { check, severity, path: f.path, line, excerpt: line ? f.lines[line - 1]?.trim().slice(0, 160) : undefined, ...x };
}

// ----------------------------------------------------------------------------- the checks

/** Charges and payouts created without an idempotency key: a retry or a double tap charges twice. */
function idempotency(f: File, out: ShipFinding[]) {
  if (f.side === 'client') return;
  for (const m of f.text.matchAll(/\b(paymentIntents|charges|refunds|transfers|payouts|subscriptions)\.create\s*\(/g)) {
    const call = f.text.slice(m.index!, m.index! + 700);
    if (/idempotency_?key/i.test(call)) continue;
    const line = lineAt(f.text, m.index!);
    const what = m[1]!;
    out.push(
      make(f, line, 'double-charge', 'high', {
        title: `A retry can create two ${what === 'refunds' ? 'refunds' : what === 'subscriptions' ? 'subscriptions' : 'charges'}`,
        what: `This calls Stripe's ${what}.create without an idempotency key. If the request is sent twice (a double tap, a phone that retries on a bad connection, your own retry code), Stripe does it twice.`,
        fix: ['Pass an idempotency key as the second argument: { idempotencyKey: orderId } (or another id that is the same for the same purchase).', 'Use the order or cart id, not a random value made on each request.'],
        prompt: `In ${at(f.path, line)} the Stripe ${what}.create call has no idempotency key, so a repeated request makes a second one. Add { idempotencyKey } as the second argument, built from an id that stays the same for the same purchase (the order id, or the cart id plus the user id). Don't use a new random value per request.`,
        confidence: 'sure',
      }),
    );
  }
}

/** A pay or order button that stays clickable while the request runs. */
function doubleTap(f: File, out: ShipFinding[]) {
  if (!UI.test(f.path) || f.side === 'server') return;
  const pays = /redirectToCheckout|\/api\/(pay|payment|checkout|orders?|purchase|subscribe|buy|billing)\b|createOrder|placeOrder|createCheckout|checkout\.sessions|purchase\(|subscribe\(/i;
  if (!pays.test(f.text) || !/<(button|form)\b|onClick|onSubmit|on:click|@click/.test(f.text)) return;
  if (/\bdisabled\s*[={:]|useFormStatus|isPending|isSubmitting|isLoading|\bloading\b|\bpending\b|submitting|isMutating|busy/i.test(f.text)) return;
  const line = firstLine(f, /onClick|onSubmit|on:click|@click|<form\b/) ?? firstLine(f, pays);
  out.push(
    make(f, line, 'double-tap', 'medium', {
      title: 'The pay button can be tapped twice',
      what: 'Nothing turns this button off while the request is running. On a slow connection people tap again, and each tap starts another checkout or order.',
      fix: ['Keep a "loading" state: set it when the request starts, and disable the button (disabled={loading}) until it finishes.', 'Show that it is working ("Opening checkout…").', 'On the server, make the same order only once (an idempotency key, or a unique order id).'],
      prompt: `In ${at(f.path, line)} the button that starts a payment or order stays clickable while its request runs, so a double tap sends it twice. Add a loading state that disables the button and shows progress until the request finishes (and re-enables it if it fails), and make the server side idempotent so a repeated request doesn't create a second order or charge.`,
    }),
  );
}

/** Webhooks Stripe sends more than once, handled in a way that adds things twice. */
function webhookTwice(f: File, out: ShipFinding[]) {
  if (f.side === 'client' || !(/webhook/i.test(f.path) || /constructEvent|webhooks\.construct/.test(f.text))) return;
  const ev = /['"`](checkout\.session\.completed|invoice\.(paid|payment_succeeded)|payment_intent\.succeeded|charge\.succeeded|customer\.subscription\.created)['"`]/.exec(f.text);
  if (!ev) return;
  const adds = /credits?\s*[+]|\+\s*=|increment|\.insert\s*\(|\.create\s*\(|createMany|rpc\(\s*['"`]\w*(add|increment|grant|give)/i;
  if (!adds.test(f.text.slice(ev.index))) return;
  if (/event\.id|evt\.id|processed|idempot|upsert|onConflict|ON CONFLICT|already|duplicate|unique/i.test(f.text)) return;
  const line = lineAt(f.text, ev.index) ;
  out.push(
    make(f, line, 'webhook-twice', 'high', {
      title: 'A repeated webhook adds things twice',
      what: `Stripe sends a webhook again when your server is slow to answer or answers with an error, and sometimes just twice. This handler adds credits or rows every time it runs, with nothing that remembers it already handled ${ev[1]}, so customers can get double credits or double orders.`,
      fix: ['Save event.id in a table with a unique constraint, and stop if it’s already there.', 'Or make the change idempotent: set the plan or upsert on the session id instead of adding to a number.'],
      prompt: `${at(f.path, line)} handles the Stripe event ${ev[1]} by adding credits or inserting rows, but it doesn't check whether it already handled this event, and Stripe can deliver the same event more than once. Record each event.id in a table with a unique constraint (skip the event if the insert conflicts), or make the change idempotent (an upsert keyed on the checkout session id). Return 200 quickly after that.`,
    }),
  );
}

/** AI routes that answer in one go: on a slow model the request can hit the host's time limit. */
function timeLimit(f: File, out: ShipFinding[]) {
  if (!f.handler || f.side === 'client' || !AI_USE.test(f.text)) return;
  if (/stream\s*:\s*true|streamText|streamObject|\.stream\(|toDataStreamResponse|toTextStreamResponse|toUIMessageStreamResponse|ReadableStream|StreamingResponse|maxDuration|max_duration|timeout\s*[:=]\s*\d/i.test(f.text)) return;
  const line = firstLine(f, AI_USE);
  out.push(
    make(f, line, 'time-limit', 'medium', {
      title: 'A slow AI answer can hit the time limit',
      what: 'This route waits for the whole AI answer before it replies. Big models can take 20 to 60 seconds on long answers, and serverless hosts stop a request after a time limit that depends on your host and plan. The user sees nothing until then, and on a phone that goes to sleep the answer is lost.',
      fix: ['Stream the answer (stream: true, or streamText in the AI SDK), so words show up right away.', 'Or set the route’s time limit on purpose (export const maxDuration = 60 in Next.js) and show progress in the page.', 'Set max_tokens so one answer can’t run on forever.'],
      prompt: `${at(f.path, line)} waits for the full AI response before replying, which can be slow enough to hit the hosting time limit and leaves users staring at nothing. Change it to stream the response to the browser (for example stream: true with the OpenAI SDK, or streamText with the Vercel AI SDK), update the page to show text as it arrives, set max_tokens, and set the route's maxDuration explicitly.`,
      confidence: 'maybe',
    }),
  );
}

/** Server code that calls other services with no timeout: one slow service hangs every request. */
function noTimeout(f: File, out: ShipFinding[]) {
  if (!f.handler || f.side === 'client') return;
  const m = /\b(fetch|axios(\.(get|post|put|patch|delete))?|got|ky)\s*\(\s*[`'"]https?:/.exec(f.text);
  if (!m || /signal|timeout|AbortSignal/i.test(f.text)) return;
  const line = lineAt(f.text, m.index);
  out.push(
    make(f, line, 'no-timeout', 'low', {
      title: 'Waits forever if another service is slow',
      what: 'This route calls another service with no timeout. If that service hangs, your route hangs too, until the host gives up, and every user who hits it waits with it.',
      fix: ['Add a timeout: fetch(url, { signal: AbortSignal.timeout(10_000) }).', 'Catch the timeout and return a clear error, so the page can say “try again”.'],
      prompt: `${at(f.path, line)} calls an external service with no timeout. Add a timeout to the request (for fetch: { signal: AbortSignal.timeout(10000) }), catch the timeout error and return a clear error response, and make sure the page shows a friendly "try again" message.`,
    }),
  );
}

/** Pages that fetch with no error handling: a bad connection leaves a spinner or a crash. */
function noErrors(f: File, out: ShipFinding[]) {
  if (!UI.test(f.path) && !(JS.test(f.path) && f.side === 'client')) return;
  if (f.side === 'server') return;
  const m = /\bawait\s+fetch\s*\(/.exec(f.text);
  if (!m) return;
  if (/\.ok\b|\.status\b|catch\s*[({]|\.catch\(|try\s*\{|onError|isError|error\s*&&|useQuery|useSWR|useMutation/.test(f.text)) return;
  const line = lineAt(f.text, m.index);
  out.push(
    make(f, line, 'no-errors', 'medium', {
      title: 'A bad connection breaks this page',
      what: 'This page asks the server for something but never checks if it worked. On a train, in a lift or with weak signal the request fails, and the page spins forever, shows nothing, or crashes, with no message and no way to try again.',
      fix: ['Wrap the request in try/catch and check res.ok.', 'Show an error with a “Try again” button, and keep what the user typed.', 'Or use a data library (React Query, SWR) that handles errors and retries.'],
      prompt: `In ${at(f.path, line)} a fetch has no error handling: it doesn't check res.ok and doesn't catch network errors. Add a try/catch, check res.ok, show a clear error message with a "Try again" button, keep the user's input when it fails, and turn off any loading state in a finally block.`,
    }),
  );
}

/** useEffect requests with no cleanup: on a slow network an old answer can land after a new one. */
function effectRace(f: File, out: ShipFinding[]) {
  if (!UI.test(f.path) || f.side === 'server') return;
  for (const m of f.text.matchAll(/\buseEffect\s*\(/g)) {
    const body = f.text.slice(m.index!, m.index! + 600);
    if (!/fetch\(|\.select\(|axios\./.test(body) || !/\bset[A-Z]\w*\(/.test(body) || !/\[[^\]]*\w[^\]]*\]\s*\)/.test(body)) continue;
    if (/AbortController|signal|ignore\s*=|cancel+ed|isMounted|active\s*=|stale|current\s*!==/i.test(body)) continue;
    const line = lineAt(f.text, m.index!);
    out.push(
      make(f, line, 'race', 'low', {
        title: 'An old answer can replace a newer one',
        what: 'This effect loads data when something changes, but doesn’t cancel the previous request. On a slow network, if the user switches quickly, the older answer can arrive last and the page shows the wrong data.',
        fix: ['Use an AbortController and abort it in the cleanup function.', 'Or keep an “ignore” flag that the cleanup sets, and skip setState when it is set.', 'Or use React Query / SWR, which handle this.'],
        prompt: `In ${at(f.path, line)} a useEffect fetches data when its dependencies change but doesn't cancel the previous request, so on a slow network responses can arrive out of order. Add an AbortController (pass its signal to the request and abort it in the cleanup), or an ignore flag set in the cleanup that skips the state update.`,
      }),
    );
    return;
  }
}

/** Work started without await in a serverless handler: it can be stopped when the response goes out. */
function floating(f: File, out: ShipFinding[]) {
  if (!f.handler || f.side === 'client' || !/\b(export\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)|export\s+default|app\.(get|post|put|patch|delete))/.test(f.text)) return;
  const start = /^\s*[A-Za-z_$][\w$]*(\([^)]*\))?(\.[\w$]+(\([^)]*\))?)*\.(insert|update|upsert|delete|create|send)\s*\(|^\s*(fetch|sendEmail|sendMail)\s*\(/;
  for (let i = 0; i < f.lines.length; i++) {
    const l = f.lines[i]!;
    if (!start.test(l) || /^\s*(res|reply|response|ctx|c|socket|ws|io|channel)\b/.test(l)) continue;
    const prev = f.lines.slice(0, i).reverse().find((x) => x.trim()) ?? '';
    if (/(=|await|return|\(|,|\.|\?|:|&&|\|\|)\s*$/.test(prev.trim())) continue;
    if (/waitUntil|after\(/.test(f.text)) return;
    const line = i + 1;
    out.push(
      make(f, line, 'not-awaited', 'medium', {
        title: 'This work may silently not happen',
        what: 'This line starts a database write, email or request but doesn’t wait for it. On serverless hosts (Vercel, Netlify, Cloudflare) the function can be stopped as soon as the response is sent, so sometimes the write or email just never happens, and nothing shows an error.',
        fix: ['Put await in front of it.', 'If it must run after the response, use your host’s after() or waitUntil().'],
        prompt: `${at(f.path, line)} starts a write, email or request without awaiting it inside a serverless handler, so it can be cut off when the response is sent. Await it (and handle its error), or use the platform's after()/waitUntil() if it must run after the response.`,
        confidence: 'likely',
      }),
    );
    return;
  }
}

const CHECKS = [idempotency, webhookTwice, doubleTap, timeLimit, noErrors, floating, noTimeout, effectRace];

// ----------------------------------------------------------------------------- things to try

function tryList(stripe: boolean, ai: boolean, auth: boolean): TryItem[] {
  const list: TryItem[] = [
    { title: 'Use it on a slow connection', how: 'In Chrome DevTools → Network, pick “Slow 4G” (or 3G) and use every page. Does each button show it’s working? Can you tap it again while it waits?' },
    { title: 'Lose the connection halfway', how: 'Fill in a form, turn on airplane mode, press submit. You should see an error and keep what you typed. Turn the connection back on and try again.' },
    { title: 'Double-tap everything that saves', how: 'Double-click every save, send and submit button, fast. Check you get one row, one message and one email, not two.' },
    { title: 'Refresh and press Back', how: 'Refresh in the middle of a multi-step flow, and press Back after finishing one. Nothing should be lost, done twice, or stuck half-way.' },
  ];
  if (stripe)
    list.push(
      { title: 'Double-tap the pay button', how: 'With Stripe in test mode, double-click Pay or Upgrade. You should get one checkout, one charge and one order.' },
      { title: 'Pay, then lock your phone', how: 'Start a test payment on your phone, lock it or switch apps during the payment, come back later. The plan should be unlocked (by your webhook), even if the “thanks” page never loaded.' },
      { title: 'Send a webhook twice', how: 'Run stripe trigger checkout.session.completed, then resend the same event from the Stripe dashboard. The customer should get credits or an order once, not twice.' },
    );
  if (ai) list.push({ title: 'Ask for a long AI answer', how: 'Ask for something long, on a slow connection. You should see the answer start quickly (streaming), and a clear message if it takes too long.' });
  if (auth) list.push({ title: 'Log out in another tab', how: 'Open the app in two tabs, log out in one, then use the other. It should send you to log in, not show errors or someone’s stale data.' });
  return list;
}

export function checkResilience(project: Project): ResilienceReport {
  const stack = detectStack(project.files);
  const findings: ShipFinding[] = [];
  for (const pf of project.files) {
    if (!JS.test(pf.path) && !UI.test(pf.path)) continue;
    if (!pf.text || isTest(pf.path) || isDocs(pf.path) || /(^|\/)(scripts?|seed|migrations?)\//.test(pf.path)) continue;
    const f: File = { path: pf.path, text: pf.text, lines: pf.text.split('\n'), side: sideOf(pf.path, pf.text, stack), handler: isHandler(pf.path, pf.text) };
    for (const check of CHECKS) check(f, findings);
  }
  const order: ShipSeverity[] = ['critical', 'high', 'medium', 'low'];
  findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  const auth = project.files.some((f) => /auth\.|getUser|getSession|signIn|clerk|next-auth|lucia/i.test(f.text.slice(0, 20_000)));
  return { project: project.name, findings, tryIt: tryList(stack.stripe, stack.ai, auth) };
}
