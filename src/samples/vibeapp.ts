/**
 * A made-up app with the mistakes AI-built apps often ship with. Used for the "see an example"
 * report and the tests. Every key here is random junk generated at runtime, never a real key,
 * and no key-shaped string is written literally in this file.
 */
import type { Project, ProjectFile } from '../core/ship/types.js';

function junk(seed: number, len: number): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = seed;
  let out = '';
  for (let i = 0; i < len; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    out += abc[s % abc.length];
  }
  return out;
}
const b64url = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (role: string, seed: number) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ iss: 'supabase', ref: junk(seed, 20).toLowerCase(), role, iat: 1767225600, exp: 2082758400 })}.${junk(seed + 1, 43)}`;

export function vibeApp(): Project {
  const openai = ['sk', 'proj', junk(7, 64)].join('-');
  const stripe = ['sk', 'live', junk(11, 40)].join('_');
  const service = jwt('service_role', 21);
  const anon = jwt('anon', 31);

  const files: ProjectFile[] = [
    {
      path: 'package.json',
      text: JSON.stringify({ name: 'recipe-genie', private: true, scripts: { dev: 'next dev' }, dependencies: { next: '16.0.0', react: '19.2.0', '@supabase/supabase-js': '^2.80.0', openai: '^6.2.0', stripe: '^19.1.0', axois: '^1.7.2' } }, null, 2),
    },
    { path: '.gitignore', text: 'node_modules\n.next\n' },
    {
      path: '.env.local',
      text: `NEXT_PUBLIC_SUPABASE_URL=https://${junk(5, 20).toLowerCase()}.supabase.co\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${anon}\nNEXT_PUBLIC_OPENAI_API_KEY=${openai}\nSTRIPE_SECRET_KEY=${stripe}\n`,
    },
    {
      path: 'lib/supabase.ts',
      text: `import { createClient } from '@supabase/supabase-js';\n\nexport const supabase = createClient(\n  process.env.NEXT_PUBLIC_SUPABASE_URL!,\n  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,\n);\n`,
    },
    {
      path: 'components/ChefChat.tsx',
      text: `'use client';\nimport OpenAI from 'openai';\nimport { useState } from 'react';\n\nconst openai = new OpenAI({\n  apiKey: process.env.NEXT_PUBLIC_OPENAI_API_KEY,\n  dangerouslyAllowBrowser: true,\n});\n\nexport function ChefChat() {\n  const [answer, setAnswer] = useState('');\n  async function ask(q: string) {\n    const res = await openai.chat.completions.create({ model: 'gpt-5-mini', messages: [{ role: 'user', content: q }] });\n    setAnswer(res.choices[0]?.message.content ?? '');\n  }\n  return <div onClick={() => ask('What can I cook with eggs?')}>{answer}</div>;\n}\n`,
    },
    {
      path: 'components/SavedRecipes.tsx',
      text: `'use client';\nimport { useEffect, useState } from 'react';\nimport { useSession } from 'next-supabase-secure-auth';\nimport { supabase } from '../lib/supabase';\n\nexport function SavedRecipes() {\n  const { user } = useSession();\n  const [recipes, setRecipes] = useState<{ id: string; title: string }[]>([]);\n  useEffect(() => {\n    supabase.from('recipes').select('id, title').eq('user_id', user.id).then(({ data }) => setRecipes(data ?? []));\n  });\n  return <ul>{recipes.map((r) => <li key={r.id}>{r.title}</li>)}</ul>;\n}\n`,
    },
    {
      path: 'components/UpgradeButton.tsx',
      text: `'use client';\n\nexport function UpgradeButton() {\n  async function upgrade() {\n    const res = await fetch('/api/checkout', { method: 'POST', body: JSON.stringify({ items: [{ name: 'Pro', price: 9, quantity: 1 }] }) });\n    const { url } = await res.json();\n    window.location.href = url;\n  }\n  return <button onClick={upgrade}>Upgrade to Pro</button>;\n}\n`,
    },
    {
      path: 'components/RecipeCard.tsx',
      text: `export function RecipeCard({ recipe }: { recipe: { title: string; body: string } }) {\n  return (\n    <article>\n      <h2>{recipe.title}</h2>\n      <div dangerouslySetInnerHTML={{ __html: recipe.body }} />\n    </article>\n  );\n}\n`,
    },
    {
      path: 'app/api/generate/route.ts',
      text: `import OpenAI from 'openai';\n\nconst openai = new OpenAI();\n\nexport async function POST(req: Request) {\n  const { ingredients, style } = await req.json();\n  const res = await openai.chat.completions.create({\n    model: 'gpt-5',\n    messages: [\n      { role: 'system', content: \`You are Recipe Genie. Answer in a \${style} style. Only talk about cooking.\` },\n      { role: 'user', content: 'Write a recipe with ' + ingredients },\n    ],\n  });\n  return Response.json({ recipe: res.choices[0]?.message.content });\n}\n`,
    },
    {
      path: 'app/api/checkout/route.ts',
      text: `import Stripe from 'stripe';\nimport { supabase } from '@/lib/supabase';\n\nconst stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);\n\nexport async function POST(req: Request) {\n  const { data: { user } } = await supabase.auth.getUser();\n  if (!user) return new Response('Unauthorized', { status: 401 });\n  const { items, coupon } = await req.json();\n  let off = 0;\n  if (coupon) {\n    const { data } = await supabase.from('coupons').select('percent').eq('code', coupon).single();\n    off = data?.percent ?? 0;\n  }\n  const session = await stripe.checkout.sessions.create({\n    mode: 'payment',\n    line_items: items.map((item: { name: string; price: number; quantity: number }) => ({\n      price_data: { currency: 'usd', product_data: { name: item.name }, unit_amount: Math.round(item.price * (100 - off)) },\n      quantity: item.quantity,\n    })),\n    success_url: 'https://recipegenie.app/thanks',\n  });\n  return Response.json({ url: session.url });\n}\n`,
    },
    {
      path: 'app/api/orders/[id]/route.ts',
      text: `import { Pool } from 'pg';\nimport { supabase } from '@/lib/supabase';\n\nconst pool = new Pool({ connectionString: process.env.DATABASE_URL });\n\nexport async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {\n  const { data: { user } } = await supabase.auth.getUser();\n  if (!user) return new Response('Unauthorized', { status: 401 });\n  const { id } = await params;\n  const { rows } = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);\n  return Response.json(rows[0] ?? null);\n}\n`,
    },
    {
      path: 'app/api/signup/route.ts',
      text: `import { supabase } from '@/lib/supabase';\n\nexport async function POST(req: Request) {\n  const body = await req.json();\n  const { data, error } = await supabase.auth.signUp({ email: body.email, password: body.password });\n  if (error) return Response.json({ error: error.message }, { status: 400 });\n  await supabase.from('profiles').insert({ id: data.user!.id, ...body });\n  return Response.json({ ok: true });\n}\n`,
    },
    {
      path: 'app/api/login-code/route.ts',
      text: `import { supabase } from '@/lib/supabase';\n\nexport async function POST(req: Request) {\n  const { email, code } = await req.json();\n  const { data } = await supabase.from('login_codes').select('code, user_id').eq('email', email).single();\n  if (!data || data.code !== code) return new Response('Wrong code', { status: 401 });\n  return Response.json({ userId: data.user_id });\n}\n`,
    },
    {
      path: 'app/checkout/success/page.tsx',
      text: `import { supabase } from '@/lib/supabase';\n\nexport default async function Success({ searchParams }: { searchParams: Promise<{ session_id?: string; user?: string }> }) {\n  const { session_id, user } = await searchParams;\n  if (session_id && user) await supabase.from('profiles').update({ plan: 'pro' }).eq('id', user);\n  return <h1>Thanks! You’re on Pro now.</h1>;\n}\n`,
    },
    {
      path: 'app/api/avatar/route.ts',
      text: `import { supabase } from '@/lib/supabase';\n\nexport async function POST(req: Request) {\n  const { data: { user } } = await supabase.auth.getUser();\n  if (!user) return new Response('Unauthorized', { status: 401 });\n  const form = await req.formData();\n  const file = form.get('file') as File;\n  await supabase.storage.from('avatars').upload(\`\${user.id}/\${file.name}\`, file);\n  return Response.json({ ok: true });\n}\n`,
    },
    {
      path: 'app/api/admin/delete-user/route.ts',
      text: `import { createClient } from '@supabase/supabase-js';\n\nconst admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, '${service}');\n\nexport async function POST(req: Request) {\n  const { userId } = await req.json();\n  await admin.from('profiles').delete().eq('id', userId);\n  await admin.auth.admin.deleteUser(userId);\n  return Response.json({ ok: true });\n}\n`,
    },
    {
      path: 'app/api/webhooks/stripe/route.ts',
      text: `import { supabase } from '@/lib/supabase';\n\nexport async function POST(req: Request) {\n  const event = await req.json();\n  if (event.type === 'checkout.session.completed') {\n    const userId = event.data.object.metadata.userId;\n    await supabase.from('profiles').update({ plan: 'pro' }).eq('id', userId);\n  }\n  return Response.json({ received: true });\n}\n`,
    },
    {
      path: 'app/api/search/route.ts',
      text: `import { Pool } from 'pg';\n\nconst pool = new Pool({ connectionString: process.env.DATABASE_URL });\n\nexport async function GET(req: Request) {\n  const q = new URL(req.url).searchParams.get('q') ?? '';\n  const { rows } = await pool.query(\`SELECT * FROM recipes WHERE title ILIKE '%\${q}%'\`);\n  return Response.json(rows);\n}\n`,
    },
    {
      path: 'lib/stripe.ts',
      text: `import Stripe from 'stripe';\n\nexport const stripe = new Stripe('${stripe}');\n`,
    },
    {
      path: 'app/admin/page.tsx',
      text: `'use client';\nimport { useUser } from '@/lib/useUser';\n\nexport default function AdminPage() {\n  const user = useUser();\n  if (user?.email === 'chef@recipegenie.app') {\n    return <AdminDashboard />;\n  }\n  return <p>Not allowed</p>;\n}\n`,
    },
    {
      path: 'supabase/migrations/20261101_init.sql',
      text: `create table public.profiles (\n  id uuid primary key references auth.users,\n  email text,\n  plan text default 'free'\n);\n\ncreate table public.recipes (\n  id bigint generated always as identity primary key,\n  user_id uuid references auth.users,\n  title text,\n  body text\n);\n\nalter table public.recipes enable row level security;\n\ncreate policy "Anyone can do anything" on public.recipes\n  for all using (true) with check (true);\n\ncreate view public.recipe_counts as\n  select user_id, count(*) as recipes from public.recipes group by user_id;\n`,
    },
  ];
  return { name: 'recipe-genie (example)', files, gitKnown: false, source: 'sample' };
}
