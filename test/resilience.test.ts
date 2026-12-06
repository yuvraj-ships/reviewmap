import { describe, expect, it } from 'vitest';
import { checkResilience } from '../src/core/ship/resilience.js';
import type { Project, ProjectFile } from '../src/core/ship/types.js';
import { vibeApp } from '../src/samples/vibeapp.js';

const app = (files: ProjectFile[], deps: Record<string, string> = { next: '16.0.0', stripe: '19' }): Project => ({
  name: 't',
  files: [{ path: 'package.json', text: JSON.stringify({ dependencies: deps }) }, ...files],
  gitKnown: false,
  source: 'folder',
});
const checks = (files: ProjectFile[]) => checkResilience(app(files)).findings.map((f) => f.check);

describe('the example app', () => {
  const r = checkResilience(vibeApp());
  it('finds the double tap, the bad-connection page and the slow AI route', () => {
    expect(r.findings.map((f) => [f.check, f.path])).toEqual(
      expect.arrayContaining([
        ['double-tap', 'components/UpgradeButton.tsx'],
        ['no-errors', 'components/UpgradeButton.tsx'],
        ['time-limit', 'app/api/generate/route.ts'],
      ]),
    );
  });
  it('picks things to try for a Stripe and AI app', () => {
    const titles = r.tryIt.map((t) => t.title);
    expect(titles).toContain('Double-tap the pay button');
    expect(titles).toContain('Pay, then lock your phone');
    expect(titles).toContain('Ask for a long AI answer');
  });
});

describe('payments', () => {
  const route = (text: string): ProjectFile => ({ path: 'app/api/pay/route.ts', text });
  it('charges without an idempotency key', () => {
    expect(checks([route('export async function POST() {\n  const pi = await stripe.paymentIntents.create({ amount: 900, currency: "usd" });\n}\n')])).toEqual(['double-charge']);
    expect(checks([route('export async function POST() {\n  await stripe.paymentIntents.create({ amount: 900, currency: "usd" }, { idempotencyKey: order.id });\n}\n')])).toEqual([]);
  });
  it('webhooks that add credits every time they run', () => {
    const hook = (extra: string): ProjectFile => ({
      path: 'app/api/webhooks/stripe/route.ts',
      text: `export async function POST(req) {\n  const event = stripe.webhooks.constructEvent(body, sig, secret);\n  if (event.type === 'checkout.session.completed') {\n${extra}    await db.user.update({ where: { id }, data: { credits: { increment: 100 } } });\n  }\n}\n`,
    });
    expect(checks([hook('')])).toEqual(['webhook-twice']);
    expect(checks([hook('    await db.stripeEvent.create({ data: { id: event.id } });\n')])).toEqual([]);
  });
  it('pay buttons that turn themselves off are fine', () => {
    const ok: ProjectFile = { path: 'components/Pay.tsx', text: "'use client';\nconst [loading, setLoading] = useState(false);\nreturn <button disabled={loading} onClick={() => fetch('/api/checkout')}>Pay</button>;\n" };
    expect(checks([ok])).not.toContain('double-tap');
  });
});

describe('network and serverless', () => {
  it('AI routes that stream are fine', () => {
    const slow: ProjectFile = { path: 'app/api/chat/route.ts', text: "export async function POST() {\n  const r = await openai.chat.completions.create({ model: 'gpt-5', messages });\n  return Response.json(r);\n}\n" };
    const fast: ProjectFile = { path: 'app/api/chat/route.ts', text: "export async function POST() {\n  const result = streamText({ model: openai('gpt-5'), messages });\n  return result.toTextStreamResponse();\n}\n" };
    expect(checks([slow])).toEqual(['time-limit']);
    expect(checks([fast])).toEqual([]);
  });
  it('external calls with no timeout', () => {
    expect(checks([{ path: 'app/api/weather/route.ts', text: "export async function GET() {\n  const r = await fetch('https://api.weather.example/today');\n  return Response.json(await r.json());\n}\n" }])).toEqual(['no-timeout']);
    expect(checks([{ path: 'app/api/weather/route.ts', text: "export async function GET() {\n  const r = await fetch('https://api.weather.example/today', { signal: AbortSignal.timeout(5000) });\n  return Response.json(await r.json());\n}\n" }])).toEqual([]);
  });
  it('work that isn’t awaited in a handler', () => {
    const bad: ProjectFile = { path: 'app/api/signup/route.ts', text: "export async function POST(req) {\n  const user = await createUser();\n  resend.emails.send({ to: user.email, subject: 'Hi' });\n  return Response.json({ ok: true });\n}\n" };
    const good: ProjectFile = { path: 'app/api/signup/route.ts', text: "export async function POST(req) {\n  const user = await createUser();\n  await resend.emails.send({ to: user.email, subject: 'Hi' });\n  return Response.json({ ok: true });\n}\n" };
    const express: ProjectFile = { path: 'server/index.ts', text: "app.post('/x', (req, res) => {\n  res.send('ok');\n});\n" };
    expect(checks([bad])).toEqual(['not-awaited']);
    expect(checks([good, express])).toEqual([]);
  });
  it('useEffect requests that can arrive out of order', () => {
    const racy: ProjectFile = { path: 'components/Search.tsx', text: "useEffect(() => {\n  fetch('/api/search?q=' + q).then((r) => r.json()).then((d) => setResults(d)).catch(() => setError(true));\n}, [q]);\n" };
    const safe: ProjectFile = { path: 'components/Search.tsx', text: "useEffect(() => {\n  const c = new AbortController();\n  fetch('/api/search?q=' + q, { signal: c.signal }).then((r) => r.json()).then((d) => setResults(d)).catch(() => {});\n  return () => c.abort();\n}, [q]);\n" };
    expect(checks([racy])).toEqual(['race']);
    expect(checks([safe])).toEqual([]);
  });
});
