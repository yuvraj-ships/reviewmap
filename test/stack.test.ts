import { describe, expect, it } from 'vitest';
import { runShip, type Project, type ProjectFile } from '../src/core/ship/index.js';
import { middlewareBypass } from '../src/core/ship/stack.js';
import { vibeApp } from '../src/samples/vibeapp.js';

const app = (deps: Record<string, string>, files: ProjectFile[]): Project => ({
  name: 't',
  files: [{ path: 'package.json', text: JSON.stringify({ dependencies: deps }, null, 2) }, ...files],
  gitKnown: false,
  source: 'folder',
});
const SB = { next: '16.0.0', '@supabase/supabase-js': '2' };
const found = (p: Project, check: string) => runShip(p).findings.filter((f) => f.check === check);
const sql = (text: string): ProjectFile => ({ path: 'supabase/migrations/001.sql', text });

describe('in the example app', () => {
  const r = runShip(vibeApp());
  it('finds the view and the success page', () => {
    expect(r.findings.find((f) => f.check === 'supabase')).toMatchObject({ severity: 'high', title: 'The view “recipe_counts” skips Row Level Security', confidence: 'sure' });
    expect(r.findings.find((f) => f.check === 'stripe-fulfil')).toMatchObject({ path: 'app/checkout/success/page.tsx', title: 'The “thanks for paying” page unlocks the paid plan' });
  });
});

describe('Supabase', () => {
  it('views: flagged without security_invoker, quiet with it or when fixed later', () => {
    const view = 'create view public.totals as select user_id, sum(amount) from public.orders group by 1;\n';
    expect(found(app(SB, [sql(view)]), 'supabase').map((f) => f.title)).toEqual(['The view “totals” skips Row Level Security']);
    expect(found(app(SB, [sql('create view public.totals with (security_invoker = true) as select 1;\n')]), 'supabase')).toEqual([]);
    expect(found(app(SB, [sql(view), { path: 'supabase/migrations/002.sql', text: 'alter view public.totals set (security_invoker = on);\n' }]), 'supabase')).toEqual([]);
    expect(found(app(SB, [sql('create view private.totals as select 1;\n')]), 'supabase')).toEqual([]);
    expect(found(app(SB, [sql('create materialized view public.stats as select 1;\n')]), 'supabase')[0]!.what).toMatch(/materialized view/);
  });

  it('security definer functions in public, unless execute is revoked or it’s a trigger', () => {
    const fn = "create or replace function public.give_credits(n int) returns void language plpgsql security definer as $$\nbegin\n  update profiles set credits = credits + n;\nend;\n$$;\n";
    const trigger = 'create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = \'\' as $$ begin insert into public.profiles (id) values (new.id); return new; end; $$;\n';
    expect(found(app(SB, [sql(fn)]), 'supabase')).toMatchObject([{ severity: 'high', title: 'Anyone can call the function “give_credits”, and it skips the rules' }]);
    expect(found(app(SB, [sql(fn + 'revoke execute on function public.give_credits(int) from public, anon;\n')]), 'supabase')).toEqual([]);
    expect(found(app(SB, [sql(trigger)]), 'supabase')).toEqual([]);
  });

  it('roles kept in user_metadata', () => {
    const policy = sql("create policy \"admins\" on public.orders for select using ((auth.jwt() -> 'user_metadata' ->> 'role') = 'admin');\n");
    const page: ProjectFile = { path: 'app/admin/layout.tsx', text: "export default async function L() {\n  const { data } = await supabase.auth.getUser();\n  if (data.user?.user_metadata?.role !== 'admin') redirect('/');\n}\n" };
    const appMeta: ProjectFile = { path: 'app/admin/layout.tsx', text: "if (data.user?.app_metadata?.role !== 'admin') redirect('/');\n" };
    expect(found(app(SB, [policy]), 'supabase')).toMatchObject([{ severity: 'critical', title: 'Database rules trust user_metadata' }]);
    expect(found(app(SB, [page]), 'supabase')).toMatchObject([{ severity: 'high', title: 'Roles or plans read from user_metadata' }]);
    expect(found(app(SB, [appMeta]), 'supabase')).toEqual([]);
  });

  it('getSession() on the server, but not getUser()', () => {
    const bad: ProjectFile = { path: 'app/api/notes/route.ts', text: 'export async function GET() {\n  const { data: { session } } = await supabase.auth.getSession();\n  if (!session) return new Response(null, { status: 401 });\n}\n' };
    const good: ProjectFile = { path: 'app/api/notes/route.ts', text: 'export async function GET() {\n  const { data: { user } } = await supabase.auth.getUser();\n}\n' };
    const browser: ProjectFile = { path: 'components/Nav.tsx', text: "'use client';\nconst { data } = await supabase.auth.getSession();\n" };
    expect(found(app(SB, [bad]), 'supabase').map((f) => f.title)).toEqual(['Server code trusts getSession()']);
    expect(found(app(SB, [good, browser]), 'supabase')).toEqual([]);
  });
});

describe('Next.js middleware bypass', () => {
  const mw: ProjectFile = { path: 'middleware.ts', text: "export function middleware(req) {\n  if (!req.cookies.get('session')) return NextResponse.redirect(new URL('/login', req.url));\n}\n" };

  it('knows which versions are affected', () => {
    expect(['15.2.2', '15.0.0', '14.2.24', '13.5.8', '12.3.4', '11.1.4'].map(middlewareBypass)).toEqual([true, true, true, true, true, true]);
    expect(['15.2.3', '16.0.0', '14.2.25', '13.5.9', '12.3.5', '11.1.3', '10.0.0', 'latest'].map(middlewareBypass)).toEqual([false, false, false, false, false, false, false, undefined]);
  });

  it('flags an old Next.js only when middleware guards pages', () => {
    expect(found(app({ next: '15.1.0' }, [mw]), 'nextjs')).toMatchObject([{ severity: 'critical', confidence: 'sure', path: 'package.json', line: 3 }]);
    expect(found(app({ next: '^14.2.3' }, [mw]), 'nextjs')[0]!.confidence).toBe('maybe');
    expect(found(app({ next: '15.1.0' }, []), 'nextjs')).toEqual([]);
    expect(found(app({ next: '15.5.0' }, [mw]), 'nextjs')).toEqual([]);
  });
});

describe('Stripe success pages', () => {
  const ST = { next: '16.0.0', stripe: '19' };
  it('quiet when the session is checked with Stripe', () => {
    const page: ProjectFile = {
      path: 'app/success/page.tsx',
      text: "export default async function P({ searchParams }) {\n  const { session_id } = await searchParams;\n  const s = await stripe.checkout.sessions.retrieve(session_id);\n  if (s.payment_status === 'paid') await db.user.update({ where: { id: s.client_reference_id }, data: { plan: 'pro' } });\n}\n",
    };
    expect(found(app(ST, [page]), 'stripe-fulfil')).toEqual([]);
  });
  it('flags ?success=true unlocking credits in the browser as critical', () => {
    const page: ProjectFile = { path: 'components/Thanks.tsx', text: "'use client';\nconst ok = useSearchParams().get('success');\nuseEffect(() => { if (ok) supabase.from('profiles').update({ credits: 100 }).eq('id', user.id); }, [ok]);\n" };
    const params: ProjectFile = { path: 'components/Thanks.tsx', text: "'use client';\nconst ok = searchParams.get('success');\nif (ok) supabase.from('profiles').update({ credits: 100 }).eq('id', user.id);\n" };
    expect(found(app(ST, [page]), 'stripe-fulfil')[0]!.severity).toBe('critical');
    expect(found(app(ST, [params]), 'stripe-fulfil')[0]!.severity).toBe('critical');
  });
});

describe('small tricks', () => {
  const route = (text: string): ProjectFile => ({ path: 'app/api/cron/route.ts', text });
  it('secrets compared with ===, but not with timingSafeEqual', () => {
    expect(found(app({}, [route("if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return new Response(null, { status: 401 });\n")]), 'tricks').map((f) => f.severity)).toEqual(['low']);
    expect(found(app({}, [route('if (!timingSafeEqual(Buffer.from(a), Buffer.from(process.env.CRON_SECRET!))) return;\nif (x !== process.env.CRON_SECRET) return;\n')]), 'tricks')).toEqual([]);
    expect(found(app({}, [route("if (process.env.NODE_ENV === 'production') log();\nconst k = process.env.API_KEY;\n")]), 'tricks')).toEqual([]);
  });
  it('JWTs checked with a public key and no algorithm', () => {
    expect(found(app({}, [route('const claims = jwt.verify(token, PUBLIC_KEY);\n')]), 'tricks').map((f) => f.title)).toEqual(['Token check doesn’t say which algorithm to expect']);
    expect(found(app({}, [route("const claims = jwt.verify(token, PUBLIC_KEY, { algorithms: ['RS256'] });\n")]), 'tricks')).toEqual([]);
  });
  it('IP allow lists built on X-Forwarded-For', () => {
    expect(found(app({}, [route("const ip = req.headers.get('x-forwarded-for');\nif (!ALLOWED_IPS.includes(ip)) return new Response(null, { status: 403 });\n")]), 'tricks').map((f) => f.severity)).toEqual(['medium']);
    expect(found(app({}, [route("const ip = req.headers.get('x-forwarded-for');\nawait ratelimit.limit(ip);\n")]), 'tricks')).toEqual([]);
  });
});
