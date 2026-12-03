import { describe, expect, it } from 'vitest';
import { allFixesPrompt, runShip, shareText, type Project, type ProjectFile } from '../src/core/ship/index.js';
import { wanted } from '../src/core/ship/project.js';
import { vibeApp } from '../src/samples/vibeapp.js';

// Key-shaped test values are assembled at runtime so no literal key sits in the repo.
const rnd = (n: number, seed = 3) => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = seed;
  return Array.from({ length: n }, () => abc[(s = (s * 48271) % 2147483647) % abc.length]).join('');
};
const OPENAI = ['sk', 'proj', rnd(64)].join('-');
const STRIPE = ['sk', 'live', rnd(40, 9)].join('_');
const project = (files: ProjectFile[], extra: Partial<Project> = {}): Project => ({ name: 't', files, gitKnown: false, source: 'folder', ...extra });
const pkg = (deps: Record<string, string>) => ({ path: 'package.json', text: JSON.stringify({ dependencies: deps }) });
const checksOf = (p: Project) => runShip(p).findings.map((f) => `${f.check}:${f.severity}`);

describe('launch check on an AI-built app with the usual mistakes', () => {
  const r = runShip(vibeApp());
  const has = (check: string, severity: string, title: RegExp) => r.findings.some((f) => f.check === check && f.severity === severity && title.test(f.title));

  it('finds every planted problem with the right severity', () => {
    expect(has('public-env', 'critical', /NEXT_PUBLIC_OPENAI_API_KEY/)).toBe(true);
    expect(has('ai-cost', 'critical', /browser/)).toBe(true);
    expect(has('database-rules', 'critical', /Row Level Security .* “profiles”/)).toBe(true);
    expect(has('database-rules', 'critical', /change rows in “recipes”/)).toBe(true);
    expect(has('webhooks', 'critical', /Stripe webhook/)).toBe(true);
    expect(has('api-auth', 'critical', /\/api\/admin\/delete-user/)).toBe(true);
    expect(has('api-auth', 'high', /\/api\/generate/)).toBe(true);
    expect(has('secrets', 'high', /Supabase service role key/)).toBe(true);
    expect(has('secrets', 'high', /Stripe secret key/)).toBe(true);
    expect(has('env-files', 'high', /\.env\.local/)).toBe(true);
    expect(has('injection', 'high', /SQL/)).toBe(true);
    expect(has('injection', 'medium', /raw HTML/)).toBe(true);
    expect(has('auth-basics', 'medium', /Admin check/)).toBe(true);
    expect(r.verdict).toMatch(/^Not safe to launch yet/);
    expect(r.stack).toEqual(expect.arrayContaining(['Next.js', 'Supabase', 'Stripe']));
  });

  it('knows the Supabase anon key is meant to be public', () => {
    expect(r.fine.map((n) => n.title)).toContain('Supabase anon key');
    expect(r.findings.some((f) => /anon/i.test(f.title))).toBe(false);
  });

  it('never repeats a secret value anywhere in the report', () => {
    const app = vibeApp();
    const secrets = app.files.flatMap((f) => [...f.text.matchAll(/(sk-proj-\w+|sk_live_\w+|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+)/g)].map((m) => m[0]));
    expect(secrets.length).toBeGreaterThanOrEqual(3);
    const everything = JSON.stringify(r) + allFixesPrompt(r) + shareText(r, 'https://x');
    for (const s of secrets) expect(everything).not.toContain(s);
  });

  it('builds one prompt with every fix, and a share text without paths', () => {
    const p = allFixesPrompt(r);
    expect(p).toContain('## 1.');
    expect(p).toContain('rotate');
    const share = shareText(r, 'https://x');
    expect(share).toMatch(/\d+\/100/);
    expect(share).not.toContain('app/api');
  });
});

describe('launch check on an app built carefully', () => {
  const anon = ['eyJhbGciOiJIUzI1NiJ9', btoa(JSON.stringify({ role: 'anon', iss: 'supabase' })).replace(/=+$/, ''), rnd(43)].join('.');
  const clean = project([
    pkg({ next: '16', '@supabase/supabase-js': '2', stripe: '19', openai: '6', '@clerk/nextjs': '6', '@upstash/ratelimit': '2' }),
    { path: '.gitignore', text: 'node_modules\n.env*\n!.env.example\n' },
    { path: '.env.example', text: 'OPENAI_API_KEY=\nSTRIPE_SECRET_KEY=\nNEXT_PUBLIC_SUPABASE_ANON_KEY=\n' },
    { path: '.env.local', text: `OPENAI_API_KEY=${OPENAI}\nSTRIPE_SECRET_KEY=${STRIPE}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${anon}\n` },
    { path: 'lib/supabase.ts', text: "import { createClient } from '@supabase/supabase-js';\nexport const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);\n" },
    {
      path: 'app/api/generate/route.ts',
      text: "import { auth } from '@clerk/nextjs/server';\nimport OpenAI from 'openai';\nimport { ratelimit } from '@/lib/ratelimit';\nconst openai = new OpenAI();\nexport async function POST(req: Request) {\n  const { userId } = await auth();\n  if (!userId) return new Response('Unauthorized', { status: 401 });\n  const { success } = await ratelimit.limit(userId);\n  if (!success) return new Response('Slow down', { status: 429 });\n  const res = await openai.chat.completions.create({ model: 'gpt-5-mini', max_tokens: 800, messages: [] });\n  return Response.json(res);\n}\n",
    },
    {
      path: 'app/api/webhooks/stripe/route.ts',
      text: "import Stripe from 'stripe';\nconst stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);\nexport async function POST(req: Request) {\n  const body = await req.text();\n  const event = stripe.webhooks.constructEvent(body, req.headers.get('stripe-signature')!, process.env.STRIPE_WEBHOOK_SECRET!);\n  if (event.type === 'checkout.session.completed') {}\n  return Response.json({ ok: true });\n}\n",
    },
    { path: 'components/Chat.tsx', text: "'use client';\nexport function Chat() {\n  const ask = () => fetch('/api/generate', { method: 'POST' });\n  return <button onClick={ask}>Ask</button>;\n}\n" },
    {
      path: 'supabase/migrations/001.sql',
      text: 'create table public.notes (id uuid primary key, user_id uuid references auth.users, body text);\nalter table public.notes enable row level security;\ncreate policy "own notes" on public.notes for all using (auth.uid() = user_id) with check (auth.uid() = user_id);\n',
    },
    { path: 'README.md', text: 'Set OPENAI_API_KEY=sk-your-key-here in .env.local.\n' },
  ]);

  it('finds nothing to fix', () => {
    const r = runShip(clean);
    expect(r.findings).toEqual([]);
    expect(r.score).toBe(100);
    expect(r.verdict).toBe('No launch blockers found.');
    expect(r.checks.every((c) => c.status !== 'fail')).toBe(true);
  });
});

describe('launch check details', () => {
  it('treats everything in a Vite app’s src/ as browser code, even src/api', () => {
    const p = project([pkg({ vite: '8', react: '19' }), { path: 'src/api/ai.ts', text: `export const key = "${OPENAI}";\n` }]);
    const f = runShip(p).findings.find((x) => x.check === 'secrets')!;
    expect(f.severity).toBe('critical');
    expect(f.title).toMatch(/browser/);
  });

  it('marks keys in a public GitHub repo as critical even in server code', () => {
    const files = [pkg({ express: '5' }), { path: 'server/pay.js', text: `const stripe = require('stripe')('${STRIPE}');\n` }];
    expect(checksOf(project(files))).toContain('secrets:high');
    expect(checksOf(project(files, { source: 'github' }))).toContain('secrets:critical');
  });

  it('ignores placeholders and env lookups', () => {
    const p = project([
      { path: 'lib/ai.ts', text: 'const a = "sk-proj-your-key-here-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx";\nconst b = process.env.OPENAI_API_KEY;\nconst password = "Enter your password";\n' },
    ]);
    expect(runShip(p).findings).toEqual([]);
  });

  it('flags a committed .env and an untracked one that git would pick up', () => {
    const env = { path: '.env', text: `OPENAI_API_KEY=${OPENAI}\n` };
    expect(checksOf(project([{ ...env, tracked: true }], { gitKnown: true }))).toContain('env-files:critical');
    expect(checksOf(project([{ ...env, tracked: false, ignored: false }], { gitKnown: true }))).toContain('env-files:high');
    expect(checksOf(project([{ ...env, tracked: false, ignored: true }], { gitKnown: true }))).toEqual([]);
  });

  it('catches open Firebase rules but not the public Firebase API key', () => {
    const google = 'AIza' + rnd(35, 5);
    const r = runShip(
      project([
        pkg({ firebase: '12', vite: '8' }),
        { path: 'firestore.rules', text: "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /{document=**} {\n      allow read, write: if request.time < timestamp.date(2027, 1, 1);\n    }\n  }\n}\n" },
        { path: 'src/firebase.ts', text: `import { initializeApp } from 'firebase/app';\nexport const app = initializeApp({\n  apiKey: "${google}",\n  projectId: "demo",\n});\n` },
      ]),
    );
    expect(r.findings.map((f) => `${f.check}:${f.severity}`)).toEqual(['database-rules:critical']);
    expect(r.fine.map((n) => n.title)).toContain('Firebase web API key');
  });

  it('checks Python apps too', () => {
    const r = runShip(
      project([
        { path: 'requirements.txt', text: 'django\n' },
        { path: 'mysite/settings.py', text: 'DEBUG = True\n' },
        { path: 'shop/views.py', text: 'def search(request):\n    cursor.execute(f"SELECT * FROM items WHERE name = \'{request.GET["q"]}\'")\n' },
      ]),
    );
    expect(r.findings.map((f) => `${f.check}:${f.severity}`).sort()).toEqual(['config:high', 'injection:high']);
  });

  it('finds private files in public folders and unverified JWTs', () => {
    const r = runShip(
      project([
        { path: 'public/backup.sql', text: '' },
        { path: 'server/auth.js', text: "const jwt = require('jsonwebtoken');\nfunction user(req) { return jwt.decode(req.headers.authorization); }\n" },
      ]),
    );
    expect(r.findings.map((f) => `${f.check}:${f.severity}`).sort()).toEqual(['auth-basics:high', 'data-files:critical']);
  });

  it('only reads files worth reading', () => {
    expect(wanted('node_modules/x/index.js')).toBe('skip');
    expect(wanted('package-lock.json')).toBe('skip');
    expect(wanted('app/page.tsx')).toBe('read');
    expect(wanted('.env.local')).toBe('read');
    expect(wanted('firestore.rules')).toBe('read');
    expect(wanted('prisma/dev.db')).toBe('name');
    expect(wanted('public/logo.png')).toBe('skip');
  });
});

describe('ignoring a line on purpose', () => {
  it('skips findings on a line marked reviewmap-ignore, or the line after the comment', () => {
    const line = `const key = "${OPENAI}";`;
    const files = (marked: string) => project([{ path: 'server/a.js', text: marked }]);
    expect(runShip(files(line)).findings.length).toBe(1);
    expect(runShip(files(`${line} // reviewmap-ignore: test key`)).findings).toEqual([]);
    expect(runShip(files(`// reviewmap-ignore: test key\n${line}`)).findings).toEqual([]);
  });
});

describe('grouping', () => {
  it('reports one problem per file and lists the other lines', () => {
    const text = ['if (password === "hunter22") ok();', 'if (password === "letmein9") ok();', 'if (password === "s3cretpw") ok();'].join('\n');
    const r = runShip(project([{ path: 'server/login.js', text }]));
    expect(r.findings.length).toBe(1);
    expect(r.findings[0]!.what).toMatch(/lines 2, 3 of this file/);
    expect(r.checks.find((c) => c.id === 'auth-basics')!.count).toBe(1);
  });
});
