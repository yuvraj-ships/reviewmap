import { describe, expect, it } from 'vitest';
import { checkLive, checkSite, runShip, scriptsIn, siteUrl, type Fetched, type Project, type ProjectFile } from '../src/core/ship/index.js';
import { vibeApp } from '../src/samples/vibeapp.js';

const project = (files: ProjectFile[]): Project => ({ name: 't', files: [{ path: 'package.json', text: JSON.stringify({ dependencies: { next: '16', stripe: '19', openai: '6' } }) }, ...files], gitKnown: false, source: 'folder' });
const found = (files: ProjectFile[], check: string) => runShip(project(files)).findings.filter((f) => f.check === check);
const route = (path: string, body: string): ProjectFile => ({ path, text: body });

describe('the tricks people try on new apps', () => {
  const r = runShip(vibeApp());
  const has = (check: string, severity: string, title: RegExp, path?: string) =>
    r.findings.some((f) => f.check === check && f.severity === severity && title.test(f.title) && (!path || f.path === path));

  it('finds each planted one in the example app', () => {
    expect(has('money', 'critical', /price comes from the shopper/, 'app/api/checkout/route.ts')).toBe(true);
    expect(has('money', 'high', /Quantities/)).toBe(true);
    expect(has('money', 'high', /Coupons/)).toBe(true);
    expect(has('mass-assign', 'critical', /Saves whatever/, 'app/api/signup/route.ts')).toBe(true);
    expect(has('brute-force', 'high', /Login codes/, 'app/api/login-code/route.ts')).toBe(true);
    expect(has('idor', 'high', /anyone’s records/, 'app/api/orders/[id]/route.ts')).toBe(true);
    expect(has('prompt-injection', 'medium', /instructions/, 'app/api/generate/route.ts')).toBe(true);
    expect(has('uploads', 'high', /any kind of file/, 'app/api/avatar/route.ts')).toBe(true);
  });

  it('doesn’t ask for a login on sign-up and login routes', () => {
    expect(r.findings.some((f) => f.check === 'api-auth' && /signup|login-code/.test(f.path ?? ''))).toBe(false);
  });
});

describe('the same code written safely', () => {
  it('prices from the server, checked quantities and limited coupons', () => {
    const safe = route(
      'app/api/checkout/route.ts',
      "import Stripe from 'stripe';\nconst stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);\nexport async function POST(req: Request) {\n  const { items } = await req.json();\n  const session = await stripe.checkout.sessions.create({\n    allow_promotion_codes: true,\n    line_items: items.map((i: { id: string; quantity: number }) => ({ price: PRICES[i.id], quantity: Math.min(Math.max(1, i.quantity | 0), 10) })),\n  });\n  return Response.json({ url: session.url });\n}\n",
    );
    expect(found([safe], 'money')).toEqual([]);
  });

  it('a total from the body is caught, but one worked out on the server isn’t', () => {
    const bad = route('app/api/pay/route.ts', "import Stripe from 'stripe';\nexport async function POST(req: Request) {\n  const { amount } = await req.json();\n  await stripe.paymentIntents.create({ amount, currency: 'usd' });\n}\n");
    const good = route('app/api/pay/route.ts', "import Stripe from 'stripe';\nexport async function POST(req: Request) {\n  const { productId } = await req.json();\n  const amount = await priceOf(productId);\n  await stripe.paymentIntents.create({ amount, currency: 'usd' });\n}\n");
    expect(found([bad], 'money').map((f) => f.severity)).toEqual(['critical']);
    expect(found([good], 'money')).toEqual([]);
  });

  it('saving only chosen fields, and admin tools that set roles', () => {
    const picked = route('app/api/profile/route.ts', "import { db } from '@/lib/db';\nexport async function PATCH(req: Request) {\n  const body = await req.json();\n  await db.user.update({ where: { id: me.id }, data: { name: body.name, avatar: body.avatar } });\n}\n");
    const admin = route('app/api/team/route.ts', "export async function POST(req: Request) {\n  await requireAdmin();\n  const { userId, role } = await req.json();\n  await db.member.update({ where: { userId }, data: { role } });\n}\n");
    const role = route('app/api/register/route.ts', "export async function POST(req: Request) {\n  const { email, role } = await req.json();\n  await db.user.create({ data: { email, role } });\n}\n");
    expect(found([picked, admin], 'mass-assign')).toEqual([]);
    expect(found([role], 'mass-assign')[0]).toMatchObject({ severity: 'critical', title: 'Users can set their own `role`' });
  });

  it('login with a rate limit, or through an auth provider', () => {
    const limited = route('app/api/login/route.ts', "import { ratelimit } from '@/lib/ratelimit';\nexport async function POST(req: Request) {\n  const { email, password } = await req.json();\n  await ratelimit.limit(email);\n  if (!(await bcrypt.compare(password, user.hash))) return new Response('No', { status: 401 });\n}\n");
    const provider = route('app/api/verify/route.ts', "export async function POST(req: Request) {\n  const { email, code } = await req.json();\n  const { error } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' });\n  if (error) return new Response('No', { status: 401 });\n}\n");
    const open = route('app/api/login/route.ts', "export async function POST(req: Request) {\n  const { email, password } = await req.json();\n  if (!(await bcrypt.compare(password, user.hash))) return new Response('No', { status: 401 });\n}\n");
    expect(found([limited, provider], 'brute-force')).toEqual([]);
    expect(found([open], 'brute-force').map((f) => f.severity)).toEqual(['medium']);
  });

  it('records filtered by owner, or read through Row Level Security', () => {
    const owned = route('app/api/orders/[id]/route.ts', "export async function GET(req: Request, { params }) {\n  const session = await auth();\n  const { id } = await params;\n  const { rows } = await pool.query('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [id, session.userId]);\n}\n");
    const rls = route('app/api/notes/[id]/route.ts', "import { createClient } from '@/utils/supabase/server';\nexport async function GET(req: Request, { params }) {\n  const supabase = await createClient();\n  const { data: { user } } = await supabase.auth.getUser();\n  const { data } = await supabase.from('notes').select().eq('id', params.id).single();\n}\n");
    expect(found([owned, rls], 'idor')).toEqual([]);
  });

  it('a fixed system prompt, and AI output that isn’t run', () => {
    const fixed = route('app/api/chat/route.ts', "export async function POST(req: Request) {\n  const { question } = await req.json();\n  const res = await openai.chat.completions.create({ model: 'm', messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: question }] });\n}\n");
    const runs = route('app/api/sql/route.ts', "export async function POST(req: Request) {\n  const { question } = await req.json();\n  const res = await openai.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: question }] });\n  const sql = res.choices[0].message.content;\n  const rows = await db.query(sql);\n}\n");
    expect(found([fixed], 'prompt-injection')).toEqual([]);
    expect(found([runs], 'prompt-injection')[0]).toMatchObject({ severity: 'high', title: 'Runs what the AI writes' });
  });

  it('uploads with a type and size check', () => {
    const checked = route('app/api/upload/route.ts', "export async function POST(req: Request) {\n  const form = await req.formData();\n  const file = form.get('file') as File;\n  if (!['image/png', 'image/jpeg'].includes(file.type)) return new Response('No', { status: 415 });\n  if (file.size > 5_000_000) return new Response('Too big', { status: 413 });\n  await put(crypto.randomUUID(), file);\n}\n");
    const noSize = route('app/api/upload/route.ts', "export async function POST(req: Request) {\n  const form = await req.formData();\n  const file = form.get('file') as File;\n  if (file.type !== 'image/png') return new Response('No', { status: 415 });\n  await put(crypto.randomUUID(), file);\n}\n");
    expect(found([checked], 'uploads')).toEqual([]);
    expect(found([noSize], 'uploads').map((f) => f.title)).toEqual(['Uploads have no size limit']);
  });
});

describe('checking a live site', () => {
  const html = '<!doctype html><html><head><script type="module" src="/assets/index-abc.js"></script><script src="https://cdn.example.net/x.js"></script></head><body></body></html>';
  const key = ['sk', 'proj', 'A1b2C3d4E5f6G7h8J9k0L1m2N3p4Q5r6S7t8'].join('-');
  const server = (pages: Record<string, string>, spa = false) => async (url: string): Promise<Fetched> => {
    const path = new URL(url).pathname;
    if (path in pages) return { status: 200, url, type: path.endsWith('.js') ? 'text/javascript' : path === '/' ? 'text/html' : 'text/plain', text: pages[path]! };
    return spa ? { status: 200, url, type: 'text/html', text: pages['/']! } : { status: 404, url, type: 'text/html', text: 'Not found' };
  };

  it('reports an exposed .env, .git and a key in the JavaScript, without the values', async () => {
    const get = server({ '/': html, '/.env': 'DATABASE_URL=postgres://u:p@h/db\nSTRIPE_SECRET_KEY=whatever\n', '/.git/HEAD': 'ref: refs/heads/main\n', '/assets/index-abc.js': `const k="${key}";` });
    const live = await checkLive('https://shop.example.com/', get);
    expect(live.findings.map((f) => f.title)).toEqual(['Anyone can download /.env from your site', 'Your .git folder is public', 'OpenAI API key in your site’s JavaScript']);
    expect(live.findings.every((f) => f.severity === 'critical')).toBe(true);
    expect(live.findings[0]!.what).toContain('DATABASE_URL, STRIPE_SECRET_KEY');
    expect(JSON.stringify(live)).not.toContain(key);
    expect(JSON.stringify(live)).not.toContain('whatever');
  });

  it('doesn’t mistake a single-page app’s fallback page for a file', async () => {
    const live = await checkLive('shop.example.com', server({ '/': html, '/assets/index-abc.js': 'console.log(1)' }, true));
    expect(live.findings).toEqual([]);
  });

  it('adds a check to the report and rescores it', async () => {
    const r = await checkSite(runShip(project([])), 'shop.example.com', server({ '/': html, '/.git/config': '[core]\n\trepositoryformatversion = 0\n' }));
    expect(r.checks.find((c) => c.id === 'live-site')).toMatchObject({ status: 'fail', count: 1 });
    expect(r.verdict).toMatch(/^Not safe/);
    expect(r.fine.some((n) => n.title === 'Live site checked')).toBe(true);
  });

  it('reads addresses and same-site scripts', () => {
    expect(siteUrl('example.com')).toBe('https://example.com');
    expect(siteUrl('http://example.com/app/')).toBe('http://example.com/app');
    expect(scriptsIn(html, 'https://shop.example.com/')).toEqual(['https://shop.example.com/assets/index-abc.js']);
  });

  it('says so when the site can’t be reached', async () => {
    await expect(checkLive('nowhere.example', async () => undefined)).rejects.toThrow(/Couldn’t reach/);
  });
});
