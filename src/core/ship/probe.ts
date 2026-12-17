/**
 * The break-in test: ask your own database what a stranger could read, using only the public key
 * that is already in your app. It finds the Supabase or Firebase project in your code, then asks,
 * not logged in, how many rows each table gives out. It only ever counts: rows are counted with
 * HEAD requests and count queries, so no data is downloaded, and nothing is written or deleted.
 * Run it only on projects you own. Requests go straight from your browser or terminal to your database.
 */
import { JWT, jwtRole } from './secrets.js';
import type { Project, ShipFinding, ShipNote, ShipSeverity } from './types.js';
import { isEnvFile, isEnvTemplate } from './project.js';

export interface ProbeResponse {
  status: number;
  header: (name: string) => string | null;
  json: () => Promise<unknown>;
}

/** A request. Returns undefined when it couldn't be made (offline, blocked). */
export type Http = (url: string, init?: { method?: 'GET' | 'HEAD' | 'POST'; headers?: Record<string, string>; body?: string }) => Promise<ProbeResponse | undefined>;

export interface SupabaseTarget {
  kind: 'supabase';
  url: string;
  key: string;
  /** Table names seen in migrations and in .from('...') calls. */
  tables: string[];
  /** Columns per table, from the migrations, so we can say which ones are personal without reading any. */
  columns: Record<string, string[]>;
  path: string;
}

export interface FirebaseTarget {
  kind: 'firebase';
  projectId: string;
  apiKey: string;
  databaseURL?: string;
  storageBucket?: string;
  collections: string[];
  path: string;
}

export type ProbeTarget = SupabaseTarget | FirebaseTarget;

export interface ProbeResult {
  findings: ShipFinding[];
  notes: ShipNote[];
  /** What we asked about and what came back, for the report. */
  tested: { name: string; open: boolean; rows?: number }[];
  requests: number;
}

const MAX_TABLES = 40;
const SYSTEM_SCHEMAS = /^(auth|storage|extensions|realtime|supabase_\w+|graphql|vault|cron|net|pgsodium)$/i;
const PERSONAL = /e-?mail|phone|mobile|address|street|zip|postal|birth|dob|ssn|passport|national_id|tax_id|iban|card|stripe|customer_id|password|token|secret|api_key|ip_address|location|lat(itude)?$|lng|longitude|salary|health|medical|diagnos/i;

const code = (p: string) => `\`${p}\``;
const uniq = <T>(xs: T[]) => [...new Set(xs)];

/** Values from .env files and code: SUPABASE_URL=..., createClient('https://x.supabase.co', 'eyJ...'). */
function valuesIn(project: Project): { name: string; value: string; path: string }[] {
  const out: { name: string; value: string; path: string }[] = [];
  for (const f of project.files) {
    if (!f.text || f.text.length > 400_000) continue;
    const env = isEnvFile(f.path) && !isEnvTemplate(f.path);
    for (const m of f.text.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*[=:]\s*["']?([^\s"'#]+)/gm)) if (env || /\.(json|ya?ml|toml)$/.test(f.path)) out.push({ name: m[1]!, value: m[2]!, path: f.path });
    if (env) continue;
    for (const m of f.text.matchAll(/(["'`])(https:\/\/[a-z0-9]{15,30}\.supabase\.co)\/?\1/g)) out.push({ name: 'SUPABASE_URL', value: m[2]!, path: f.path });
    for (const m of f.text.matchAll(JWT)) if (jwtRole(m[0]) === 'anon') out.push({ name: 'SUPABASE_ANON_KEY', value: m[0], path: f.path });
    for (const m of f.text.matchAll(/\bsb_publishable_[A-Za-z0-9_-]{20,}/g)) out.push({ name: 'SUPABASE_PUBLISHABLE_KEY', value: m[0], path: f.path });
    for (const m of f.text.matchAll(/\b(apiKey|projectId|databaseURL|storageBucket)\s*:\s*["']([^"']+)["']/g)) out.push({ name: `FIREBASE_${m[1]}`, value: m[2]!, path: f.path });
  }
  return out;
}

function supabaseTables(project: Project): { tables: string[]; columns: Record<string, string[]> } {
  const tables: string[] = [];
  const columns: Record<string, string[]> = {};
  for (const f of project.files) {
    if (/\.sql$/i.test(f.path)) {
      for (const m of f.text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?(\w+)"?\.)?"?(\w+)"?\s*\(([\s\S]*?)\)\s*;/gi)) {
        if (m[1] && m[1].toLowerCase() !== 'public') continue;
        const name = m[2]!;
        tables.push(name);
        columns[name] = m[3]!
          .split(/,(?![^(]*\))/)
          .map((c) => /^\s*"?(\w+)"?\s+\w/.exec(c)?.[1])
          .filter((c): c is string => !!c && !/^(constraint|primary|foreign|unique|check)$/i.test(c));
      }
    } else if (/\.(m?[jt]sx?|vue|svelte|astro|dart|py)$/.test(f.path)) {
      for (const m of f.text.matchAll(/\.from\(\s*["'`](\w+)["'`]\s*\)/g)) tables.push(m[1]!);
    }
  }
  return { tables: uniq(tables).filter((t) => !SYSTEM_SCHEMAS.test(t)), columns };
}

function firestoreCollections(project: Project): string[] {
  const out: string[] = [];
  for (const f of project.files) {
    if (!/\.(m?[jt]sx?|vue|svelte|dart|kt|swift|py)$/.test(f.path)) continue;
    for (const m of f.text.matchAll(/\bcollection(?:Group)?\(\s*(?:\w+\s*,\s*)?["'`]([\w-]+)["'`]/g)) out.push(m[1]!);
  }
  return uniq(out);
}

/** The Supabase and Firebase projects this code talks to, with the public keys it already ships. */
export function findTargets(project: Project): ProbeTarget[] {
  const vals = valuesIn(project);
  const out: ProbeTarget[] = [];
  const url = vals.find((v) => /SUPABASE_URL$/.test(v.name) && /^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(v.value));
  const key = vals.find((v) => /SUPABASE_(ANON|PUBLISHABLE)_KEY$/.test(v.name) && (jwtRole(v.value) === 'anon' || v.value.startsWith('sb_publishable_')));
  if (url && key) out.push({ kind: 'supabase', url: url.value.replace(/\/$/, ''), key: key.value, ...supabaseTables(project), path: key.path });
  const ENV: Record<string, string> = { apiKey: 'API_KEY', projectId: 'PROJECT_ID', databaseURL: 'DATABASE_URL', storageBucket: 'STORAGE_BUCKET' };
  const get = (n: string) => vals.find((v) => v.name === `FIREBASE_${n}` || v.name.endsWith(`FIREBASE_${ENV[n]}`))?.value;
  const apiKey = get('apiKey');
  const projectId = get('projectId');
  if (apiKey && projectId && /^AIza[0-9A-Za-z_-]{35}$/.test(apiKey) && /^[a-z0-9-]{4,40}$/.test(projectId)) {
    out.push({ kind: 'firebase', apiKey, projectId, databaseURL: get('databaseURL'), storageBucket: get('storageBucket'), collections: firestoreCollections(project), path: vals.find((v) => v.value === apiKey)!.path });
  }
  return out;
}

function rowsFromRange(range: string | null): number | undefined {
  const m = range && /\/(\d+)$/.exec(range);
  return m ? Number(m[1]) : undefined;
}

function tableFinding(t: SupabaseTarget, table: string, rows: number, cols: string[]): ShipFinding {
  const personal = cols.filter((c) => PERSONAL.test(c));
  const sev: ShipSeverity = personal.length ? 'critical' : 'high';
  const list = (personal.length ? personal : cols).slice(0, 6);
  return {
    check: 'break-in',
    severity: sev,
    title: `Anyone can read ${rows.toLocaleString('en')} row${rows === 1 ? '' : 's'} of “${table}” without logging in`,
    what: `We asked your Supabase database the way a stranger would, with only the public key your app already ships (from ${code(t.path)}), and it gave out ${rows.toLocaleString('en')} row${rows === 1 ? '' : 's'} of “${table}”.${list.length ? ` ${personal.length ? 'They include personal columns' : 'Columns include'}: ${list.join(', ')}.` : ''} Anyone can download all of it in one request. We only counted the rows; nothing was downloaded.`,
    fix: [
      `In the Supabase dashboard, open Table Editor → ${table} and turn on Row Level Security (or run: alter table public.${table} enable row level security;).`,
      'Add a policy that only lets people read their own rows, for example using (auth.uid() = user_id). If the table really is meant to be public, add a read policy for the columns that are fine to share and move the rest to another table.',
      'Run this test again to see the count drop to 0.',
    ],
    prompt: `A test with my app's public Supabase key showed that anyone, without logging in, can read all ${rows} rows of the "${table}" table${list.length ? ` (columns include ${list.join(', ')})` : ''}. Please write a migration that turns on Row Level Security for public.${table} and adds policies so a logged-in user can only read and change their own rows (use the column that links a row to its owner, like user_id = auth.uid()). If some of it must stay public, allow reading only the safe columns. Don't change anything else, and tell me how to apply the migration.`,
    path: t.path,
    confidence: 'sure',
  };
}

async function probeSupabase(t: SupabaseTarget, http: Http, max: number, res: ProbeResult): Promise<void> {
  const headers: Record<string, string> = { apikey: t.key, ...(t.key.startsWith('eyJ') ? { Authorization: `Bearer ${t.key}` } : {}) };
  const ask: Http = async (url, init) => {
    res.requests++;
    return http(url, { ...init, headers: { ...headers, ...init?.headers } }).catch(() => undefined);
  };

  // The API's own list of tables, when it gives one out (it holds names and columns, no data).
  const columns = { ...t.columns };
  let tables = [...t.tables];
  const spec = await ask(`${t.url}/rest/v1/`, { method: 'GET', headers: { Accept: 'application/openapi+json' } });
  if (!spec) {
    res.notes.push({ title: 'Couldn’t reach your Supabase project', text: `We couldn’t connect to ${t.url}. Check you’re online and the project isn’t paused, then try again.` });
    return;
  }
  if (spec.status === 200) {
    const body = (await spec.json().catch(() => undefined)) as { paths?: Record<string, unknown>; definitions?: Record<string, { properties?: Record<string, unknown> }> } | undefined;
    for (const p of Object.keys(body?.paths ?? {})) {
      const name = /^\/(\w+)$/.exec(p)?.[1];
      if (name) tables.push(name);
    }
    for (const [name, def] of Object.entries(body?.definitions ?? {})) if (def.properties) columns[name] ??= Object.keys(def.properties);
  }
  tables = uniq(tables).slice(0, max);
  if (!tables.length) {
    res.notes.push({ title: 'No tables to test', text: 'We couldn’t find any table names in your migrations or code, and your API doesn’t list them for strangers (which is good).' });
    return;
  }

  for (const table of tables) {
    // HEAD with an exact count: the database says how many rows it would hand over, and sends none.
    const r = await ask(`${t.url}/rest/v1/${encodeURIComponent(table)}?select=*&limit=1`, { method: 'HEAD', headers: { Prefer: 'count=exact' } });
    if (!r || r.status === 404) continue; // no such table
    const rows = r.status < 300 ? rowsFromRange(r.header('content-range')) : undefined;
    const open = (rows ?? 0) > 0;
    res.tested.push({ name: table, open, rows: rows ?? 0 });
    if (open) res.findings.push(tableFinding(t, table, rows!, columns[table] ?? []));
  }

  // Storage: can a stranger list the buckets, and the files in them?
  const buckets = await ask(`${t.url}/storage/v1/bucket`, { method: 'GET' });
  if (buckets?.status === 200) {
    const list = ((await buckets.json().catch(() => [])) as { id?: string; name?: string; public?: boolean }[]).slice(0, 10);
    for (const b of list) {
      const name = b.id ?? b.name;
      if (!name) continue;
      const files = await ask(`${t.url}/storage/v1/object/list/${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: '', limit: 100, offset: 0 }) });
      const n = files?.status === 200 ? ((await files.json().catch(() => [])) as unknown[]).length : 0;
      res.tested.push({ name: `storage: ${name}`, open: n > 0, rows: n });
      if (n > 0) {
        res.findings.push({
          check: 'break-in',
          severity: b.public ? 'medium' : 'high',
          title: `Anyone can list the files in the “${name}” storage bucket`,
          what: `Not logged in, we could list ${n >= 100 ? 'at least 100' : n} file${n === 1 ? '' : 's'} in “${name}”.${b.public ? ' The bucket is public, so each file can be opened by anyone who knows its name, and listing hands out every name.' : ' Listing hands out every file name, and the policy that allows it may allow downloading too.'} We only counted the names.`,
          fix: ['In Supabase → Storage → Policies, remove the SELECT policy that lets anyone (the anon role) list this bucket, or limit it to each user’s own folder: (storage.foldername(name))[1] = auth.uid()::text.'],
          prompt: `A test with my app's public Supabase key could list the files in the "${name}" storage bucket without logging in. Please write a migration with storage policies so a user can only list and read files in their own folder (the first folder is their user id), keeping any truly public files readable by direct link. Don't change other buckets.`,
          path: t.path,
          confidence: 'sure',
        });
      }
    }
  }

  // Sign-up settings are public by design; one of them matters.
  const auth = await ask(`${t.url}/auth/v1/settings`, { method: 'GET' });
  if (auth?.status === 200) {
    const s = (await auth.json().catch(() => ({}))) as { disable_signup?: boolean; mailer_autoconfirm?: boolean };
    if (s.disable_signup === false && s.mailer_autoconfirm === true) {
      res.findings.push({
        check: 'break-in',
        severity: 'low',
        title: 'Anyone can sign up with any email address, without confirming it',
        what: 'Your project lets people create accounts without clicking a confirmation email. A script can make thousands of accounts with other people’s addresses, and anything you give “logged-in users” goes to them too.',
        fix: ['In Supabase → Authentication → Sign In / Providers → Email, turn on “Confirm email”.'],
        prompt: 'My Supabase project lets people sign up without confirming their email. Tell me where to turn on "Confirm email" in the dashboard, and check my sign-up code shows a "check your email" message instead of logging the user straight in.',
        path: t.path,
        confidence: 'sure',
      });
    }
  }
}

async function probeFirebase(t: FirebaseTarget, http: Http, max: number, res: ProbeResult): Promise<void> {
  const ask: Http = async (url, init) => {
    res.requests++;
    return http(url, init).catch(() => undefined);
  };
  const fix = ['In the Firebase console → Firestore Database (or Realtime Database) → Rules, replace “allow read: if true” and test-mode rules with rules that check request.auth, for example: allow read: if request.auth != null && request.auth.uid == resource.data.userId;', 'Publish the rules and run this test again.'];
  const prompt = (what: string) => `A test with my app's public Firebase config showed that ${what} can be read by anyone without logging in. Please rewrite my Firebase security rules so each user can only read and write their own data (match on request.auth.uid), keep public only what is meant to be public, and tell me how to deploy them with the Firebase CLI.`;

  // Realtime Database: shallow=true returns only the top-level keys, and we only count those.
  if (t.databaseURL && /^https:\/\/[\w.-]+\.(firebaseio\.com|firebasedatabase\.app)\/?$/.test(t.databaseURL)) {
    const r = await ask(`${t.databaseURL.replace(/\/$/, '')}/.json?shallow=true`, { method: 'GET' });
    if (r?.status === 200) {
      const body = await r.json().catch(() => null);
      const n = body && typeof body === 'object' ? Object.keys(body).length : 0;
      res.tested.push({ name: 'Realtime Database', open: n > 0, rows: n });
      if (n > 0) {
        res.findings.push({
          check: 'break-in',
          severity: 'critical',
          title: 'Anyone can read your whole Realtime Database',
          what: `Not logged in, your Realtime Database answered with its top level (${n} entr${n === 1 ? 'y' : 'ies'}). Anyone can download everything under it with one request. We only counted the entries.`,
          fix,
          prompt: prompt('my whole Realtime Database'),
          path: t.path,
          confidence: 'sure',
        });
      }
    } else if (r) res.tested.push({ name: 'Realtime Database', open: false });
  }

  // Firestore: a count query per collection. It returns a number, never documents.
  for (const col of t.collections.slice(0, max)) {
    const r = await ask(`https://firestore.googleapis.com/v1/projects/${t.projectId}/databases/(default)/documents:runAggregationQuery?key=${t.apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: col }] }, aggregations: [{ alias: 'n', count: {} }] } }),
    });
    if (!r) continue;
    let n = 0;
    if (r.status === 200) {
      const body = (await r.json().catch(() => [])) as { result?: { aggregateFields?: { n?: { integerValue?: string } } } }[];
      n = Number(body[0]?.result?.aggregateFields?.n?.integerValue ?? 0);
    }
    res.tested.push({ name: col, open: n > 0, rows: n });
    if (n > 0) {
      res.findings.push({
        check: 'break-in',
        severity: PERSONAL.test(col) || /user|profile|customer|order|message|account|payment/i.test(col) ? 'critical' : 'high',
        title: `Anyone can read ${n.toLocaleString('en')} document${n === 1 ? '' : 's'} in “${col}” without logging in`,
        what: `We asked Firestore the way a stranger would, with the public config your app ships (from ${code(t.path)}), and it counted ${n.toLocaleString('en')} document${n === 1 ? '' : 's'} in “${col}” that anyone can read. We only asked for the count; no documents were downloaded.`,
        fix,
        prompt: prompt(`the "${col}" Firestore collection`),
        path: t.path,
        confidence: 'sure',
      });
    }
  }

  // Storage: listing the bucket returns file names; we only count them.
  if (t.storageBucket && /^[\w.-]+$/.test(t.storageBucket)) {
    const r = await ask(`https://firebasestorage.googleapis.com/v0/b/${t.storageBucket}/o?maxResults=100`, { method: 'GET' });
    if (r?.status === 200) {
      const n = (((await r.json().catch(() => ({}))) as { items?: unknown[] }).items ?? []).length;
      res.tested.push({ name: 'Storage', open: n > 0, rows: n });
      if (n > 0) {
        res.findings.push({
          check: 'break-in',
          severity: 'high',
          title: 'Anyone can list and download the files in your Firebase Storage',
          what: `Not logged in, we could list ${n >= 100 ? 'at least 100' : n} file${n === 1 ? '' : 's'} in your storage bucket. Your storage rules let strangers read it. We only counted the names.`,
          fix: ['In the Firebase console → Storage → Rules, require request.auth for reads, and limit each user to their own folder: match /users/{uid}/{all=**} { allow read, write: if request.auth.uid == uid; }'],
          prompt: prompt('my Firebase Storage bucket'),
          path: t.path,
          confidence: 'sure',
        });
      }
    }
  }
}

/** Run the break-in test on each project found. Only public keys from the project itself are used. */
export async function probeTargets(targets: ProbeTarget[], http: Http, o: { max?: number } = {}): Promise<ProbeResult> {
  const res: ProbeResult = { findings: [], notes: [], tested: [], requests: 0 };
  for (const t of targets) {
    if (t.kind === 'supabase') await probeSupabase(t, http, o.max ?? MAX_TABLES, res);
    else await probeFirebase(t, http, o.max ?? MAX_TABLES, res);
  }
  const closed = res.tested.filter((x) => !x.open);
  if (res.tested.length) {
    res.notes.push({
      title: 'Break-in test',
      text: `We tried ${res.tested.length} thing${res.tested.length === 1 ? '' : 's'} a stranger could ask for, using only your public key (${res.requests} requests, counts only, nothing downloaded or changed). ${closed.length ? `${closed.length} gave nothing away: ${closed.slice(0, 12).map((x) => x.name).join(', ')}${closed.length > 12 ? '…' : ''}.` : ''}`.trim(),
    });
  }
  return res;
}

/** fetch() as an Http: the browser and Node both have it. */
export const fetchHttp: Http = async (url, init) => {
  const r = await fetch(url, { method: init?.method ?? 'GET', headers: init?.headers, body: init?.body, signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
  if (!r) return undefined;
  return { status: r.status, header: (n) => r.headers.get(n), json: () => r.json() };
};
