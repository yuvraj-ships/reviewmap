import { describe, expect, it } from 'vitest';
import { checkProbe, findTargets, probeTargets, runShip, type Http, type Project } from '../src/core/ship/index.js';
import { vibeApp } from '../src/samples/vibeapp.js';
import { demoHttp } from '../src/samples/probedemo.js';

// Key-shaped values are assembled at runtime so no literal key sits in the repo.
const rnd = (n: number, seed = 13) => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789';
  let s = seed;
  return Array.from({ length: n }, () => abc[(s = (s * 48271) % 2147483647) % abc.length]).join('');
};
const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (role: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase', role })}.${rnd(43)}`;
const ANON = jwt('anon');
const REF = 'abcdefghijklmnopqrst';
const URL_ = `https://${REF}.supabase.co`;
const FB_KEY = ['AIza', rnd(35, 21)].join('');

const project = (files: Project['files']): Project => ({ name: 't', files, gitKnown: false, source: 'folder' });
const supa = (extra: Project['files'] = []) =>
  project([
    { path: '.env.local', text: `NEXT_PUBLIC_SUPABASE_URL=${URL_}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${ANON}\n` },
    { path: 'supabase/migrations/1_init.sql', text: 'create table public.profiles (\n  id uuid primary key,\n  email text,\n  phone text\n);\ncreate table public.posts (id bigint primary key, title text);\ncreate table private.secrets (id int);\n' },
    { path: 'app/page.tsx', text: "const { data } = await supabase.from('comments').select('*');" },
    ...extra,
  ]);

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}
/** A fake server: answer(path, call) returns [status, body, headers]. Records every call. */
function fake(answer: (path: string, c: Call) => [number, unknown?, Record<string, string>?] | undefined) {
  const calls: Call[] = [];
  const http: Http = async (url, init) => {
    const c = { url, method: init?.method ?? 'GET', headers: init?.headers ?? {}, body: init?.body };
    calls.push(c);
    const a = answer(new URL(url).pathname, c);
    if (!a) return undefined;
    const [status, body, headers = {}] = a;
    return { status, header: (n) => headers[n.toLowerCase()] ?? null, json: async () => body };
  };
  return { http, calls };
}

describe('finding what to test', () => {
  it('finds the Supabase URL, public key and tables (public schema only), with columns', () => {
    const [t] = findTargets(supa());
    expect(t).toMatchObject({ kind: 'supabase', url: URL_, key: ANON, path: '.env.local' });
    if (t?.kind !== 'supabase') throw new Error();
    expect(t.tables.sort()).toEqual(['comments', 'posts', 'profiles']);
    expect(t.columns.profiles).toEqual(['id', 'email', 'phone']);
  });

  it('finds a URL and key written straight into the code, and ignores the service role key', () => {
    const code = project([{ path: 'lib/supabase.ts', text: `createClient('${URL_}', '${ANON}')` }]);
    expect(findTargets(code)[0]).toMatchObject({ kind: 'supabase', url: URL_ });
    const admin = project([{ path: 'lib/supabase.ts', text: `createClient('${URL_}', '${jwt('service_role')}')` }]);
    expect(findTargets(admin)).toEqual([]);
  });

  it('finds a Firebase config in code or in .env, with the collections the code uses', () => {
    const code = project([
      { path: 'src/firebase.ts', text: `const firebaseConfig = {\n  apiKey: "${FB_KEY}",\n  projectId: "my-app-123",\n  databaseURL: "https://my-app-123-default-rtdb.firebaseio.com",\n  storageBucket: "my-app-123.appspot.com",\n};` },
      { path: 'src/data.ts', text: "getDocs(collection(db, 'users')); db.collection('orders');" },
    ]);
    expect(findTargets(code)[0]).toMatchObject({ kind: 'firebase', apiKey: FB_KEY, projectId: 'my-app-123', databaseURL: 'https://my-app-123-default-rtdb.firebaseio.com', collections: ['users', 'orders'] });
    const env = project([{ path: '.env', text: `NEXT_PUBLIC_FIREBASE_API_KEY=${FB_KEY}\nNEXT_PUBLIC_FIREBASE_PROJECT_ID=my-app-123\n` }]);
    expect(findTargets(env)[0]).toMatchObject({ kind: 'firebase', projectId: 'my-app-123' });
  });

  it('finds nothing in a project with no database config', () => {
    expect(findTargets(project([{ path: 'index.ts', text: 'console.log(1)' }]))).toEqual([]);
  });
});

describe('the Supabase break-in test', () => {
  const server = () =>
    fake((path, c) => {
      if (path === '/rest/v1/') return [401, { message: 'forbidden' }];
      if (path === '/rest/v1/profiles') return [200, null, { 'content-range': '0-0/312' }];
      if (path === '/rest/v1/posts') return [200, null, { 'content-range': '*/0' }];
      if (path === '/rest/v1/comments') return [401, { message: 'permission denied' }];
      if (path === '/storage/v1/bucket') return [200, [{ id: 'avatars', public: true }]];
      if (path === '/storage/v1/object/list/avatars') return [200, Array.from({ length: 7 }, (_, i) => ({ name: `${i}.png` }))];
      if (path === '/auth/v1/settings') return [200, { disable_signup: false, mailer_autoconfirm: false }];
      return c.method === 'GET' ? [404] : [405];
    });

  it('reports a readable table with its row count and personal columns, and passes the closed ones', async () => {
    const { http } = server();
    const res = await probeTargets(findTargets(supa()), http);
    const titles = res.findings.map((f) => `${f.severity}: ${f.title}`);
    expect(titles).toEqual(['critical: Anyone can read 312 rows of “profiles” without logging in', 'medium: Anyone can list the files in the “avatars” storage bucket']);
    expect(res.findings[0]!.what).toMatch(/personal columns: email, phone/);
    expect(res.findings[0]!.confidence).toBe('sure');
    expect(res.tested.find((t) => t.name === 'posts')).toMatchObject({ open: false });
    expect(res.notes[0]!.text).toMatch(/posts, comments/);
    expect(JSON.stringify(res)).not.toContain(ANON);
  });

  it('only counts: tables are asked with HEAD, nothing is ever written, and it sends the public key', async () => {
    const { http, calls } = server();
    await probeTargets(findTargets(supa()), http);
    for (const c of calls) {
      expect(['GET', 'HEAD', 'POST']).toContain(c.method);
      if (c.method === 'POST') expect(c.url).toMatch(/\/storage\/v1\/object\/list\//);
      if (c.url.includes('/rest/v1/') && !c.url.endsWith('/rest/v1/')) {
        expect(c.method).toBe('HEAD');
        expect(c.headers.Prefer).toBe('count=exact');
      }
      expect(c.headers.apikey).toBe(ANON);
      expect(c.url.startsWith(URL_)).toBe(true);
    }
  });

  it('uses the table list the API gives out, and flags sign-ups without email confirmation', async () => {
    const { http } = fake((path) => {
      if (path === '/rest/v1/') return [200, { paths: { '/': {}, '/invoices': {}, '/rpc/do_thing': {} }, definitions: { invoices: { properties: { id: {}, customer_email: {}, amount: {} } } } }];
      if (path === '/rest/v1/invoices') return [200, null, { 'content-range': '0-0/9' }];
      if (path.startsWith('/rest/v1/')) return [200, null, { 'content-range': '*/0' }];
      if (path === '/auth/v1/settings') return [200, { disable_signup: false, mailer_autoconfirm: true }];
      return [404];
    });
    const res = await probeTargets(findTargets(supa()), http);
    const inv = res.findings.find((f) => /invoices/.test(f.title))!;
    expect(inv.severity).toBe('critical');
    expect(inv.what).toMatch(/customer_email/);
    expect(res.findings.some((f) => f.severity === 'low' && /without confirming/.test(f.title))).toBe(true);
    expect(res.tested.some((t) => t.name === 'rpc')).toBe(false);
  });

  it('says so when the project can’t be reached', async () => {
    const res = await probeTargets(findTargets(supa()), fake(() => undefined).http);
    expect(res.findings).toEqual([]);
    expect(res.notes[0]!.title).toMatch(/Couldn’t reach/);
    const p = supa();
    const r = await checkProbe(runShip(p), p, fake(() => undefined).http);
    expect(r.checks.find((c) => c.id === 'break-in')?.status).toBe('skip');
  });
});

describe('the Firebase break-in test', () => {
  const fb = project([
    { path: 'src/firebase.ts', text: `initializeApp({ apiKey: "${FB_KEY}", projectId: "my-app-123", databaseURL: "https://my-app-123-default-rtdb.firebaseio.com", storageBucket: "my-app-123.appspot.com" });` },
    { path: 'src/data.ts', text: "collection(db, 'users'); collection(db, 'public_posts');" },
  ]);

  it('reports an open Realtime Database, readable collections by count, and a listable bucket', async () => {
    const { http, calls } = fake((path, c) => {
      if (path === '/.json') return [200, { users: true, chats: true }];
      if (path.endsWith(':runAggregationQuery')) {
        const col = JSON.parse(c.body!).structuredAggregationQuery.structuredQuery.from[0].collectionId;
        return col === 'users' ? [200, [{ result: { aggregateFields: { n: { integerValue: '42' } } } }]] : [403, { error: { status: 'PERMISSION_DENIED' } }];
      }
      if (path === '/v0/b/my-app-123.appspot.com/o') return [403, {}];
      return [404];
    });
    const res = await probeTargets(findTargets(fb), http);
    expect(res.findings.map((f) => `${f.severity}: ${f.title}`)).toEqual(['critical: Anyone can read your whole Realtime Database', 'critical: Anyone can read 42 documents in “users” without logging in']);
    expect(calls.find((c) => c.url.includes('.json'))!.url).toContain('shallow=true');
    expect(calls.filter((c) => c.method === 'POST').every((c) => c.url.includes(':runAggregationQuery'))).toBe(true);
    expect(JSON.stringify(res.findings)).not.toContain(FB_KEY);
  });

  it('passes locked-down rules', async () => {
    const res = await probeTargets(findTargets(fb), fake(() => [401, { error: 'Permission denied' }]).http);
    expect(res.findings).toEqual([]);
  });
});

describe('the break-in test in a report', () => {
  it('adds a check, lowers the score and doesn’t double up when run again', async () => {
    const { http } = fake((path) => (path === '/rest/v1/profiles' ? [200, null, { 'content-range': '0-0/5' }] : [401]));
    const p = supa();
    const r = runShip(p);
    const before = r.score;
    await checkProbe(r, p, http);
    expect(r.checks.find((c) => c.id === 'break-in')).toMatchObject({ status: 'fail', count: 1 });
    expect(r.score).toBeLessThan(before);
    await checkProbe(r, p, http);
    expect(r.findings.filter((f) => f.check === 'break-in')).toHaveLength(1);
    expect(r.checks.filter((c) => c.id === 'break-in')).toHaveLength(1);
  });

  it('the example app’s simulated database shows what the test finds', async () => {
    const app = vibeApp();
    const r = runShip(app);
    await checkProbe(r, app, demoHttp);
    const titles = r.findings.filter((f) => f.check === 'break-in').map((f) => `${f.severity}: ${f.title}`);
    expect(titles).toEqual([
      'critical: Anyone can read 1,284 rows of “profiles” without logging in',
      'high: Anyone can read 5,310 rows of “recipes” without logging in',
      'low: Anyone can sign up with any email address, without confirming it',
    ]);
  });
});
