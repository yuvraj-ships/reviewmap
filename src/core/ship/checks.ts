/**
 * The launch checks. Each one looks for a mistake that gets real apps hacked or billed, and
 * explains it for someone who may not have written the code themselves (or had an AI write it).
 * Every finding comes with steps and a prompt to paste into an AI coding tool.
 */
import type { Project, ShipFinding, ShipNote, ShipSeverity } from './types.js';
import { type Side, type Stack, ignoresEnv, isAppFile, isDocs, isEnvFile, isEnvTemplate, isTest } from './project.js';
import { bills, packages } from './extra.js';
import { AI_CALL, AI_USE, AUTH_SIGNAL, DB_CONTEXT, DB_WRITE, EMAIL, PUBLIC_AUTH_ROUTE, RATE_LIMIT, ROUTE_FILE } from './signals.js';
import { brute, idor, massAssign, money, promptInjection, uploads } from './attacks.js';
import { nextjs, stripeFulfil, supabase, tricks } from './stack.js';
import { python, pyRouteUrl } from './python.js';
import { mobile } from './mobile.js';
import { agent } from './agent.js';
import { GENERIC_SECRET, JWT, type KeyKind, findKeys, jwtRole, looksRandom, maskLine } from './secrets.js';

export interface Scanned {
  path: string;
  text: string;
  lines: string[];
  side: Side;
  tracked?: boolean;
  ignored?: boolean;
  test: boolean;
  docs: boolean;
}

export interface Ctx {
  project: Project;
  stack: Stack;
  files: Scanned[];
  fine: ShipNote[];
  manual: ShipNote[];
}

export interface Check {
  id: string;
  name: string;
  passed: string;
  applies?: (c: Ctx) => boolean;
  run: (c: Ctx) => ShipFinding[];
}

const RANK: Record<ShipSeverity, number> = { low: 1, medium: 2, high: 3, critical: 4 };
const cap = (s: ShipSeverity, max?: ShipSeverity): ShipSeverity => (max && RANK[s] > RANK[max] ? max : s);
const down = (s: ShipSeverity): ShipSeverity => (s === 'critical' ? 'high' : s === 'high' ? 'medium' : 'low');
const code = (p: string) => `\`${p}\``;
const at = (p: string, line?: number) => `${code(p)}${line ? ` (line ${line})` : ''}`;
const code_ = (f: Scanned) => !f.docs && !isEnvFile(f.path) && /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php|java|kts?|cs|rs|dart|swift|mm?)$/.test(f.path);
const NO_PUBLIC_PREFIX = 'Do not give it a NEXT_PUBLIC_, VITE_, REACT_APP_, EXPO_PUBLIC_ or PUBLIC_ prefix, because those are copied into the code sent to the browser.';

function firstLine(f: Scanned, re: RegExp): number | undefined {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? undefined : i + 1;
}

function authName(stack: Stack): string {
  const known = stack.names.filter((n) => ['Clerk', 'Auth.js', 'Supabase', 'Firebase'].includes(n));
  return known.length ? known.join(' / ') : 'the login system this project already uses';
}

const SUPABASE_ANON_OK = (path: string): ShipNote => ({
  title: 'Supabase anon key',
  text: `The anon key (in ${code(path)}) is designed to be public and will be in your website. That’s fine, as long as Row Level Security is turned on for every table.`,
});

// ----------------------------------------------------------------------------- 1. secrets

const secrets: Check = {
  id: 'secrets',
  name: 'Secret keys in code',
  passed: 'No API keys, tokens or passwords written into the code.',
  run(c) {
    const out: (ShipFinding & { extra: number })[] = [];
    const seen = new Map<string, ShipFinding & { extra: number }>();
    const publicRepo = c.project.source === 'github';

    const add = (f: Scanned, line: number, kind: Pick<KeyKind, 'name' | 'env' | 'rotate' | 'max'>, values: string[], extraWhat = '') => {
      const key = `${kind.name}|${f.path}`;
      const prev = seen.get(key);
      if (prev) {
        prev.extra++;
        return;
      }
      const client = f.side === 'client';
      const inApp = client && isAppFile(f.path, c.stack);
      let sev: ShipSeverity = client || publicRepo ? 'critical' : 'high';
      if (f.test || f.docs) sev = down(sev);
      sev = cap(sev, kind.max);
      const where = publicRepo
        ? 'This repository is public, so anyone can read this key on GitHub right now. Bots scan GitHub for keys within minutes.'
        : inApp
          ? 'This is built into the app you put in the store. Anyone can download it and pull the key out in a few minutes with free tools; making the code unreadable (obfuscation) only slows them down.'
          : client
          ? 'This file is sent to every visitor’s browser. Anyone can open the developer tools, copy the key and use it as you.'
          : 'It’s written into the code, so it’s in your git history. Anyone who sees the repo (a teammate, a leak, or everyone if it goes public) can use it.';
      const finding = {
        check: 'secrets',
        severity: sev,
        title: `${kind.name} in ${inApp ? 'your app' : client ? 'code that runs in the browser' : 'the code'}`,
        what: `${where}${extraWhat}`,
        fix: [
          `Rotate it now (${kind.rotate}). Deleting it from the code isn’t enough, because it has already been exposed.`,
          `Put the new key in an environment variable called ${kind.env}: in .env.local for your machine and in your hosting dashboard (Vercel, Netlify…) for the live site.`,
          inApp
            ? 'Move the call that needs it to your own backend (a Supabase Edge Function, Firebase Cloud Function or API route), check the user is logged in there, and have the app call that. Keys that must be in an app (Google Maps, Firebase) should be restricted to your app’s package name and signing certificate instead.'
            : client ? 'Move the code that uses it to the server (an API route, server action or edge function) and have the page call that.' : `Read it in the code with process.env.${kind.env} (or your language’s equivalent).`,
        ],
        prompt: [
          `My app has a ${kind.name} written directly in ${at(f.path, line)}.${inApp ? ' This is a mobile app, so the key ships inside the app and anyone can extract it.' : client ? ' This file runs in the browser, so the key is visible to anyone.' : ''}`,
          'Please:',
          '1. Remove the key from the code.',
          `2. Read it from a server-only environment variable called ${kind.env}. ${NO_PUBLIC_PREFIX}`,
          inApp
            ? '3. Move the code that uses this key into a backend function (a Supabase Edge Function, Firebase Cloud Function or a small API route) that checks the user is logged in, and make the app call that instead. Don\'t use flutter_dotenv, react-native-config or EXPO_PUBLIC_ for it: those still put the key in the app.\n4. Add the variable name (without a value) to .env.example and make sure .env files are in .gitignore.'
            : client
            ? '3. Move the code that uses this key into a server-side API route (or server action / edge function) and make the frontend call that instead.\n4. Add the variable name (without a value) to .env.example and make sure .env files are in .gitignore.'
            : '3. Add the variable name (without a value) to .env.example and make sure .env files are in .gitignore.',
          'Never print or log the key. I will rotate the old key myself.',
        ].join('\n'),
        path: f.path,
        line,
        excerpt: maskLine(f.lines[line - 1] ?? '', values),
        extra: 0,
      };
      seen.set(key, finding);
      out.push(finding);
    };

    for (const f of c.files) {
      if (isEnvFile(f.path) && !isEnvTemplate(f.path)) {
        // Real .env files are handled by the .env check. Only note the keys that are meant to be public.
        if (/SUPABASE_(ANON|PUBLISHABLE)_KEY\s*=\s*\S/.test(f.text)) c.fine.push(SUPABASE_ANON_OK(f.path));
        continue;
      }
      if (/\.(pem|key)$|(^|\/)id_(rsa|ed25519|ecdsa)$/i.test(f.path)) continue; // handled by the data files check
      f.lines.forEach((text, i) => {
        if (text.length > 2000) return;
        for (const hit of findKeys(text)) {
          const firebaseConfig = /(^|\/)(google-services\.json|GoogleService-Info\.plist|firebase_options\.dart)$/.test(f.path);
          if (hit.kind.id === 'google' && (firebaseConfig || (/firebase|initializeApp|apiKey\s*:/i.test(f.text) && /apiKey/i.test(text) && !/GenerativeModel|generativelanguage|gemini|GoogleGenerativeAI|GoogleGenAI/i.test(f.text)))) {
            c.fine.push({ title: 'Firebase web API key', text: `The apiKey in ${code(f.path)} is meant to be public. It identifies your project; your Firebase security rules are what protect the data.` });
            continue;
          }
          add(f, i + 1, hit.kind, [hit.value]);
        }
        JWT.lastIndex = 0;
        for (let m = JWT.exec(text); m; m = JWT.exec(text)) {
          const role = jwtRole(m[0]);
          if (role === 'service_role') {
            add(
              f,
              i + 1,
              { name: 'Supabase service role key', env: 'SUPABASE_SERVICE_ROLE_KEY', rotate: 'Supabase dashboard → Project Settings → API' },
              [m[0]],
              ' This key ignores all of your database rules (RLS): whoever has it can read, change or delete every row in every table.',
            );
          } else if (role === 'anon') {
            c.fine.push(SUPABASE_ANON_OK(f.path));
          }
        }
        if (/\bsb_publishable_/.test(text)) c.fine.push({ title: 'Supabase publishable key', text: 'Supabase publishable keys are meant to be in the browser. Row Level Security is what protects your data.' });
        if (/\bpk_(live|test)_[A-Za-z0-9]{20,}/.test(text)) c.fine.push({ title: 'Stripe publishable key', text: 'Stripe publishable keys (pk_…) are meant to be in the browser. Only secret keys (sk_…) must stay on the server.' });
        if (/(^|\/)\.npmrc$/.test(f.path) && /_authToken\s*=\s*(?!\$\{)\S{10,}/.test(text)) {
          add(f, i + 1, { name: 'npm publish token', env: 'NPM_TOKEN', rotate: 'https://www.npmjs.com/settings/~/tokens' }, [text.split('=').slice(1).join('=').trim()]);
        }
        GENERIC_SECRET.lastIndex = 0;
        if (code_(f) && !f.test) {
          for (let m = GENERIC_SECRET.exec(text); m; m = GENERIC_SECRET.exec(text)) {
            const [, name = '', value = ''] = m;
            if (!looksRandom(value) || findKeys(value).length || /process\.env|import\.meta\.env|os\.environ|getenv/.test(text)) continue;
            add(f, i + 1, { name: `Hard-coded secret (${name})`, env: name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase(), rotate: 'wherever it was created', max: f.side === 'client' ? 'high' : 'medium' }, [value]);
          }
        }
      });
    }
    for (const f of seen.values()) if (f.extra) f.what += ` It appears ${f.extra} more time${f.extra === 1 ? '' : 's'} in this file.`;
    return out.map(({ extra: _extra, ...f }) => f);
  },
};

// ----------------------------------------------------------------------------- 2. public env vars

const PUBLIC_VAR = /\b((?:NEXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|NUXT_PUBLIC|GATSBY|PUBLIC|STORYBOOK)_[A-Z0-9_]+)/g;
const SECRET_NAME = /SECRET|SERVICE_ROLE|SERVICE_KEY|PRIVATE|PASSWORD|PASSWD|DATABASE_URL|DB_URL|DB_PASS|OPENAI|ANTHROPIC|CLAUDE|GEMINI|GROQ|MISTRAL|DEEPSEEK|OPENROUTER|REPLICATE|COHERE|PERPLEXITY|ELEVENLABS|XAI|TOGETHER|FIREWORKS|HUGGINGFACE|HF_TOKEN|RESEND|SENDGRID|MAILGUN|POSTMARK|TWILIO|AWS_SECRET|ADMIN_KEY|WEBHOOK|JWT|SK_LIVE|AUTH_TOKEN|ACCESS_TOKEN|GITHUB_TOKEN|CLERK_SECRET/;
const PUBLIC_OK = /ANON|PUBLISHABLE|SITE_KEY|CLIENT_ID|MEASUREMENT_ID|PUBLIC_KEY$|_URL$(?<!DATABASE_URL|DB_URL)|PROJECT_ID|APP_ID/;

const publicEnv: Check = {
  id: 'public-env',
  name: 'Secrets in public environment variables',
  passed: 'No secret is stored in a NEXT_PUBLIC_, VITE_ or similar variable that gets copied into the browser.',
  run(c) {
    const found = new Map<string, { f: Scanned; line: number; inCode: boolean }>();
    for (const f of c.files) {
      const env = isEnvFile(f.path);
      if (!env && (!code_(f) || f.test)) continue;
      f.lines.forEach((text, i) => {
        if (env && /^\s*#/.test(text)) return;
        if (env && /^\s*[\w.]+\s*=\s*["']?\s*["']?\s*$/.test(text)) return; // empty value
        PUBLIC_VAR.lastIndex = 0;
        for (let m = PUBLIC_VAR.exec(text); m; m = PUBLIC_VAR.exec(text)) {
          const name = m[1]!;
          if (!SECRET_NAME.test(name) || PUBLIC_OK.test(name)) continue;
          const prev = found.get(name);
          if (!prev || (!prev.inCode && !env)) found.set(name, { f, line: i + 1, inCode: !env });
        }
      });
    }
    return [...found].map(([name, { f, line }]) => {
      const server = name.replace(/^(NEXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|NUXT_PUBLIC|GATSBY|PUBLIC|STORYBOOK)_/, '');
      return {
        check: 'public-env',
        severity: 'critical' as const,
        title: `${name} is sent to the browser`,
        what: `Anything in a variable that starts with ${name.slice(0, name.length - server.length)} is copied into the JavaScript your visitors download. This one looks like a secret, so anyone can read it from your live site, even though it’s not in the code.`,
        fix: [
          'Rotate the key, since every visitor so far could have copied it.',
          `Rename it to ${server} (no public prefix) in .env.local and in your hosting dashboard.`,
          'Use it only in server code (an API route, server action or edge function) and have the page call that.',
        ],
        prompt: [
          `My app uses the environment variable ${name}, first in ${at(f.path, line)}. Because of its prefix, its value is bundled into the browser code, and it holds a secret.`,
          'Please:',
          `1. Rename it to ${server} everywhere (code, .env.example and docs). ${NO_PUBLIC_PREFIX}`,
          '2. Move every use of it into server-side code (an API route, server action or edge function) and make the frontend call that instead.',
          '3. Make sure nothing on the client side reads it any more.',
          'Tell me what I need to rename in my hosting dashboard. I will rotate the key myself.',
        ].join('\n'),
        path: f.path,
        line,
        excerpt: maskLine(isEnvFile(f.path) ? (f.lines[line - 1] ?? '').replace(/=(.+)$/, (_, v: string) => `=${v.trim() ? '••••••' : ''}`) : (f.lines[line - 1] ?? ''), []),
      };
    });
  },
};

// ----------------------------------------------------------------------------- 3. .env files

const envFiles: Check = {
  id: 'env-files',
  name: '.env files kept out of git',
  passed: 'Your .env files are ignored by git, so your keys stay on your machine.',
  run(c) {
    const out: ShipFinding[] = [];
    const ignoredByRule = ignoresEnv(c.files);
    for (const f of c.files) {
      if (!isEnvFile(f.path) || isEnvTemplate(f.path)) continue;
      const filled = f.lines.filter((l) => /^\s*[A-Za-z_][\w.]*\s*=\s*\S/.test(l) && !/^\s*#/.test(l));
      if (!filled.length) continue;
      const secretish = filled.some((l) => /KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL|PRIVATE/i.test(l.split('=')[0] ?? ''));
      const committed = c.project.source === 'github' || f.tracked === true;
      const exposed = committed || (c.project.gitKnown ? f.ignored === false : !ignoredByRule);
      if (!exposed) continue;
      out.push({
        check: 'env-files',
        severity: committed ? (secretish ? 'critical' : 'high') : 'high',
        title: committed ? `${f.path} is committed to git` : `${f.path} isn’t ignored by git`,
        what: committed
          ? `Every key in this file (${filled.length} value${filled.length === 1 ? '' : 's'}) is in your git history${c.project.source === 'github' ? ' and public on GitHub' : ''}. Removing the file now doesn’t remove it from history.`
          : 'Your .gitignore doesn’t cover this file, so the next “git add .” (which AI tools run all the time) will commit every key in it.',
        fix: committed
          ? ['Rotate every key in the file. Assume all of them are known.', 'Run git rm --cached on the file and add .env* (with !.env.example) to .gitignore.', 'Commit, then keep only an .env.example with names and no values.']
          : ['Add these lines to .gitignore: .env* and !.env.example', 'Check git status shows the file as ignored before your next commit.'],
        prompt: committed
          ? `My ${code(f.path)} file with real secrets is committed to git. Please run git rm --cached on it, add ".env*" and "!.env.example" to .gitignore, and create a .env.example with the same variable names but empty values. Don't print any of the values. I'll rotate the keys myself.`
          : `My ${code(f.path)} file isn't covered by .gitignore. Please add ".env*" and "!.env.example" to .gitignore and create a .env.example with the same variable names but empty values. Don't print any of the values.`,
        path: f.path,
      });
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- 4. database rules

const SENSITIVE_TABLE = /user|profile|account|order|payment|invoice|message|chat|customer|subscription|address|phone|email|secret|token|key|private|document|file|note|transaction|wallet|card|health|patient/i;

function sqlStrip(s: string): string {
  return s.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}
const tableName = (raw: string) => raw.replace(/"/g, '').replace(/^public\./i, '').toLowerCase();

const databaseRules: Check = {
  id: 'database-rules',
  name: 'Database access rules',
  passed: 'Your database tables have access rules, so the public key in your website can’t read or change everything.',
  applies: (c) => c.stack.supabase || c.stack.firebase,
  run(c) {
    const out: ShipFinding[] = [];

    // Supabase: every public table needs Row Level Security, and policies shouldn't be "true" for writes.
    if (c.stack.supabase) {
      const sqlFiles = c.files.filter((f) => /\.sql$/i.test(f.path) && !f.test).sort((a, b) => a.path.localeCompare(b.path));
      const created = new Map<string, { f: Scanned; line: number }>();
      const rls = new Map<string, boolean>();
      const policies = new Map<string, ShipFinding>();
      for (const f of sqlFiles) {
        const text = sqlStrip(f.text);
        const lineOf = (idx: number) => text.slice(0, idx).split('\n').length;
        for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?public"?\.)?"?[a-z_][\w]*"?)(?=\s*\()/gi)) {
          if (/^"?(auth|storage|private|extensions|realtime|supabase_\w+|cron|net|vault|graphql)"?\./i.test(m[1]!)) continue;
          created.set(tableName(m[1]!), { f, line: lineOf(m.index ?? 0) });
        }
        for (const m of text.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?((?:"?public"?\.)?"?[a-z_][\w]*"?)\s+(enable|disable)\s+row\s+level\s+security/gi)) {
          rls.set(tableName(m[1]!), m[2]!.toLowerCase() === 'enable');
        }
        for (const m of text.matchAll(/(create|drop)\s+policy\s+(?:if\s+exists\s+)?("[^"]+"|\S+)\s+on\s+((?:"?public"?\.)?"?[a-z_][\w]*"?)([\s\S]*?);/gi)) {
          const name = m[2]!;
          const table = tableName(m[3]!);
          // A later migration can drop or replace a policy; only the last version counts.
          const key = `${table}|${name.replace(/"/g, '')}`;
          policies.delete(key);
          if (m[1]!.toLowerCase() === 'drop') continue;
          const body = m[4]!.toLowerCase();
          if (/\bto\s+service_role\b/.test(body)) continue;
          const forWhat = /\bfor\s+(all|select|insert|update|delete)\b/.exec(body)?.[1] ?? 'all';
          const open = /using\s*\(\s*true\s*\)|with\s+check\s*\(\s*true\s*\)/.test(body);
          if (!open) continue;
          const line = lineOf(m.index ?? 0);
          if (forWhat !== 'select') {
            policies.set(key, {
              check: 'database-rules',
              severity: 'critical',
              title: `Anyone can ${forWhat === 'all' ? 'change' : forWhat} rows in “${table}”`,
              what: `The policy ${name} allows ${forWhat === 'all' ? 'every action' : forWhat} with a rule of “true”, which means anyone, including people who aren’t logged in, using the public key from your website.`,
              fix: ['Change the policy so it checks the user, for example using (auth.uid() = user_id).', 'Allow writes only to logged-in users and only on their own rows.'],
              prompt: `In my Supabase migration ${at(f.path, line)}, the policy ${name} on the table "${table}" uses "true", so anyone can ${forWhat === 'all' ? 'insert, update and delete' : forWhat} rows. Please write a new migration that replaces it with policies that only let logged-in users change their own rows (for example using auth.uid() = user_id; check the table's columns for the right owner column). Keep reads working the way the app needs.`,
              path: f.path,
              line,
            });
          } else if (SENSITIVE_TABLE.test(table)) {
            policies.set(key, {
              check: 'database-rules',
              severity: 'medium',
              title: `Anyone can read every row in “${table}”`,
              what: `The policy ${name} lets anyone read the whole table. That’s fine for public content, but “${table}” sounds like it may hold personal data.`,
              fix: ['If the table holds private data, change the policy to using (auth.uid() = user_id) or similar.', 'If the data is meant to be public, you can ignore this.'],
              prompt: `In my Supabase migration ${at(f.path, line)}, the select policy ${name} on "${table}" uses "true", so anyone can read every row. If this table holds personal or private data, write a new migration that restricts reads to the row's owner (auth.uid() = user_id or the right owner column). If you think it should stay public, explain why.`,
              path: f.path,
              line,
            });
          }
        }
      }
      out.push(...policies.values());
      for (const [table, { f, line }] of created) {
        if (rls.get(table) === true) continue;
        const disabled = rls.get(table) === false;
        out.push({
          check: 'database-rules',
          severity: 'critical',
          title: `Row Level Security is ${disabled ? 'turned off' : 'not turned on'} for “${table}”`,
          what: `Your Supabase anon key is in your website (that part is normal). Without Row Level Security, that key lets anyone read, change and delete every row in “${table}” straight from their browser.`,
          fix: [`Add a migration with: alter table public.${table} enable row level security;`, 'Then add policies that let users see and change only their own rows.', 'Check Supabase → Database → Tables: every table should say “RLS enabled”.'],
          prompt: `In my Supabase project, the table "${table}" (created in ${at(f.path, line)}) doesn't have Row Level Security enabled. Please write a new migration that runs "alter table public.${table} enable row level security;" and adds policies so logged-in users can only select, insert, update and delete their own rows (find the right owner column, like user_id). If some rows must be public, add a separate read-only policy for those and explain it.`,
          path: f.path,
          line,
        });
      }
      if (!sqlFiles.length) {
        c.manual.push({
          title: 'Check Row Level Security in Supabase',
          text: 'Your database tables aren’t in this code, so we can’t see their rules. Open Supabase → Database → Tables and make sure every table says “RLS enabled”, and that no policy for insert, update or delete uses “true”.',
        });
      }
      for (const f of c.files) {
        if (f.side !== 'client' || !code_(f)) continue;
        const line = firstLine(f, /SERVICE_ROLE|service_role|serviceRole/);
        if (!line) continue;
        out.push({
          check: 'database-rules',
          severity: 'critical',
          title: 'Supabase admin (service role) key used in browser code',
          what: 'The service role key skips every database rule. If browser code uses it, any visitor can take it and read or delete all your data.',
          fix: ['Use the anon or publishable key in the browser.', 'Use the service role key only in server code, and rotate it if it was ever deployed.'],
          prompt: `${at(f.path, line)} runs in the browser but uses the Supabase service role key. Please change the browser code to use the anon/publishable key with the user's session, and move anything that truly needs admin rights into a server-side API route or Supabase Edge Function that checks the user first. ${NO_PUBLIC_PREFIX}`,
          path: f.path,
          line,
          excerpt: maskLine(f.lines[line - 1] ?? '', []),
        });
      }
    }

    // Firebase: rules that allow everything, or "test mode" rules with an expiry date.
    if (c.stack.firebase) {
      const rules = c.files.filter((f) => /(^|\/)(firestore|storage)\.rules$|\.rules$|(^|\/)database\.rules\.json$/.test(f.path));
      for (const f of rules) {
        const which = /storage/.test(f.path) ? 'Storage' : /database\.rules/.test(f.path) ? 'Realtime Database' : 'Firestore';
        const open =
          firstLine(f, /allow\s+[\w,\s]+:\s*if\s+true\s*;?/) ??
          firstLine(f, /allow\s+(read|write)\s*(,\s*(read|write))?\s*;/) ??
          firstLine(f, /"\.(read|write)"\s*:\s*(true|"true")/);
        const testMode = firstLine(f, /request\.time\s*<\s*timestamp\.date\(/);
        const line = open ?? testMode;
        if (!line) continue;
        out.push({
          check: 'database-rules',
          severity: 'critical',
          title: `${which} rules let anyone ${testMode && !open ? 'in until a date' : 'read and write'}`,
          what: testMode && !open
            ? 'These are Firebase “test mode” rules: until the date runs out, anyone can read and write all your data. After that, your app stops working.'
            : 'These rules allow everyone, including people who aren’t logged in, to read and change your data using the config from your website.',
          fix: ['Write rules that require request.auth != null and check that the document belongs to the user.', 'Test them in the Firebase console’s Rules Playground before deploying.'],
          prompt: `My Firebase ${which} rules in ${at(f.path, line)} ${testMode && !open ? 'are still the "test mode" rules with an expiry date' : 'allow anyone to read and write'}. Please rewrite them so only logged-in users (request.auth != null) can read and write, and only their own documents (match the owner field to request.auth.uid). Look at how the app reads and writes data so nothing breaks, and keep truly public data read-only.`,
          path: f.path,
          line,
          excerpt: f.lines[line - 1]?.trim(),
        });
      }
      if (!rules.length) {
        c.manual.push({
          title: 'Check your Firebase security rules',
          text: 'Your Firestore and Storage rules aren’t in this code. Open the Firebase console → Firestore → Rules (and Storage → Rules) and make sure nothing says “if true” and there’s no “request.time <” test-mode date.',
        });
      }
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- 5. API routes without auth

function routeUrl(path: string): string | undefined {
  const m = /(?:app|pages|server)\/(api\/.*?)(?:\/route|\/index)?\.[jt]sx?$/.exec(path) ?? /^(api\/.*?)(?:\/index)?\.[jt]sx?$/.exec(path);
  return m ? '/' + m[1]!.replace(/\[(\.\.\.)?(\w+)\]/g, ':$2') : undefined;
}

interface RouteInfo {
  f: Scanned;
  ai?: number;
  write?: number;
  email?: number;
  admin: boolean;
  authed: boolean;
}

function routes(c: Ctx): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const f of c.files) {
    if (!code_(f) || f.test || f.side === 'client') continue;
    const isRoute =
      ROUTE_FILE.test(f.path) ||
      /^\s*(['"])use server\1/m.test(f.text.slice(0, 300)) ||
      /\b(app|router|server)\.(post|put|patch|delete)\s*\(/.test(f.text) ||
      /@(app|router|bp|api|\w+_bp|\w+_router)\.(post|put|patch|delete|route|api_route)\(/.test(f.text) ||
      // Django: function views that take a request, and class-based views
      (/(^|\/)views?(\/[\w]+)?\.py$|(^|\/)(api|viewsets?)\.py$/.test(f.path) && /def\s+\w+\(\s*(self,\s*)?request\b|class\s+\w+\([^)]*(APIView|ViewSet|View|CreateView|UpdateView|DeleteView|FormView)\b/.test(f.text));
    if (!isRoute || /webhook/i.test(f.path)) continue;
    const write = DB_CONTEXT.test(f.text) ? firstLine(f, DB_WRITE) : undefined;
    out.push({
      f,
      ai: AI_CALL.test(f.text) ? (firstLine(f, AI_USE) ?? firstLine(f, AI_CALL)) : undefined,
      write,
      email: firstLine(f, EMAIL),
      admin: /(^|\/)admin(\/|\.|-|_)/i.test(f.path),
      authed: AUTH_SIGNAL.test(f.text),
    });
  }
  return out;
}

const apiAuth: Check = {
  id: 'api-auth',
  name: 'API routes check who’s calling',
  passed: 'Your API routes that change data or call paid APIs check that the caller is logged in.',
  run(c) {
    const middleware = c.files.find((f) => /(^|\/)(src\/)?middleware\.[jt]s$/.test(f.path) && AUTH_SIGNAL.test(f.text));
    const out: ShipFinding[] = [];
    for (const r of routes(c)) {
      if (r.authed || !(r.ai || r.write || r.email || r.admin)) continue;
      if (!r.admin && PUBLIC_AUTH_ROUTE.test(r.f.path)) continue; // sign-up and login have to work logged out; "brute-force" covers them
      const does = [r.ai && 'calls your AI provider, so you pay for every request', r.write && 'changes your database', r.email && 'sends emails from your domain'].filter(Boolean) as string[];
      let sev: ShipSeverity = r.admin ? 'critical' : r.ai || r.write ? 'high' : 'medium';
      if (middleware) sev = down(sev);
      const url = routeUrl(r.f.path) ?? (r.f.path.endsWith('.py') ? pyRouteUrl(r.f.text) : undefined);
      const line = r.ai ?? r.write ?? r.email;
      out.push({
        check: 'api-auth',
        severity: sev,
        title: `${r.admin ? 'Admin route' : 'API route'} with no login check${url ? `: ${url}` : ''}`,
        what: `${url ? `Anyone can call ${url} directly` : 'Anyone can call this directly'}, without using your website or logging in${does.length ? `, and it ${does.join(' and ')}` : ''}.${middleware ? ` Your ${middleware.path} may already protect it; if so, you can ignore this.` : ''}`,
        fix: ['At the top of each handler, get the logged-in user and return a 401 error if there isn’t one.', r.ai ? 'Add a rate limit per user so one account can’t run up your bill.' : 'Check the user is allowed to change that specific record.'],
        prompt: `The ${url ? `API route ${url} in ` : 'server code in '}${code(r.f.path)} doesn't check who is calling it${does.length ? `, and it ${does.join(' and ')}` : ''}. Please add an authentication check at the start of every handler in this file using ${authName(c.stack)}: if there's no logged-in user, return a 401 response before doing anything else.${r.write ? ' Also make sure users can only change their own records.' : ''}${r.ai ? ' Add a simple per-user rate limit too.' : ''} If this route is meant to be public, tell me and add rate limiting instead.`,
        path: r.f.path,
        line,
        excerpt: line ? r.f.lines[line - 1]?.trim() : undefined,
      });
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- 6. webhooks

const webhooks: Check = {
  id: 'webhooks',
  name: 'Payment webhooks are verified',
  passed: 'Your webhooks check the signature, so nobody can fake a payment or event.',
  applies: (c) => c.stack.stripe || c.files.some((f) => /webhook/i.test(f.path)),
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!code_(f) || f.test || f.side === 'client') continue;
      const isWebhook = /webhook/i.test(f.path) || (/stripe/i.test(f.text) && /webhook/i.test(f.text) && /event\.type|\.type\s*===|case\s+['"](checkout|payment_intent|invoice|customer)\./.test(f.text));
      if (!isWebhook) continue;
      const stripe = /stripe/i.test(f.path + f.text);
      const verified = stripe ? /constructEvent|verifyHeader|Webhook\.construct_event|webhooks\.construct/i.test(f.text) : /signature|verify|hmac|svix|timingSafeEqual|createHmac|x-hub-signature|constructEvent/i.test(f.text);
      if (verified) continue;
      const line = firstLine(f, /event\.type|\.type\s*===|case\s+['"]|req\.body|request\.json\(\)|await\s+req\.json/);
      out.push({
        check: 'webhooks',
        severity: stripe ? 'critical' : 'high',
        title: stripe ? 'Stripe webhook doesn’t check the signature' : 'Webhook doesn’t check who sent it',
        what: stripe
          ? 'Anyone can send a fake “payment succeeded” event to this URL and get your paid features for free, or trigger refunds and emails. Stripe signs every real event, but this code doesn’t check it.'
          : 'This webhook accepts any request. Anyone who finds the URL can send fake events.',
        fix: stripe
          ? ['Read the raw request body and the stripe-signature header.', 'Call stripe.webhooks.constructEvent(body, signature, STRIPE_WEBHOOK_SECRET) and return 400 if it throws.', 'Get the webhook secret (whsec_…) from the Stripe dashboard → Webhooks.']
          : ['Verify the signature header the provider sends, using their webhook secret.', 'Reject requests that don’t match with a 400 or 401.'],
        prompt: stripe
          ? `My Stripe webhook handler in ${code(f.path)} doesn't verify the Stripe signature, so anyone can send fake events. Please verify every request with stripe.webhooks.constructEvent using the raw request body, the "stripe-signature" header and a server-only STRIPE_WEBHOOK_SECRET environment variable. Return a 400 response if verification fails, and make sure the framework doesn't parse the body before verification (for Next.js App Router, use await req.text()).`
          : `My webhook handler in ${code(f.path)} accepts any request without checking a signature. Please add signature verification using the sender's documented method and a server-only webhook secret environment variable, and return 401 when it doesn't match.`,
        path: f.path,
        line,
      });
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- 7. AI bill

const aiCost: Check = {
  id: 'ai-cost',
  name: 'AI bill protection',
  passed: 'AI calls happen on your server and are limited, so nobody can run up your bill.',
  applies: (c) => c.stack.ai || c.files.some((f) => AI_CALL.test(f.text)),
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (f.side !== 'client' || !code_(f) || f.test) continue;
      const appAi = isAppFile(f.path, c.stack) ? /OpenAI\.apiKey\s*=|GenerativeModel\([^)]*apiKey|new\s+(OpenAI|Anthropic|Groq)\(|OpenAIClient\(|AnthropicClient\(|/.source : '';
      const line = firstLine(f, new RegExp(appAi + /dangerouslyAllowBrowser\s*:\s*true|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.groq\.com|openrouter\.ai\/api|api\.mistral\.ai|api\.deepseek\.com/.source));
      if (!line) continue;
      const inApp = isAppFile(f.path, c.stack);
      out.push({
        check: 'ai-cost',
        severity: 'critical',
        title: inApp ? 'AI API called straight from the app' : 'AI API called straight from the browser',
        what: inApp
          ? 'To call the AI provider from the app, your API key has to be inside the app. Anyone can download it from the store, pull the key out and use your account, and you get the bill.'
          : 'To call the AI provider from the browser, your API key has to be in the browser too. Anyone can take it and use your account, and you get the bill.',
        fix: inApp
          ? ['Create a backend function (Supabase Edge Function, Firebase Cloud Function or an API route) that calls the AI provider with a server-only key.', 'Have the app call that function, and check the user is logged in and add a daily limit there.', 'Rotate the key that was in the app: every installed copy has it. (Firebase AI Logic with App Check is another option made for apps.)']
          : ['Create a server API route that calls the AI provider with a server-only key.', 'Have the page call your route, and add a login check and rate limit to it.', 'Rotate the key that was in the browser.'],
        prompt: inApp
          ? `${at(f.path, line)} calls an AI provider directly from my mobile app, so the API key ships inside the app. Please move the AI call into a backend function (${c.stack.supabase ? 'a Supabase Edge Function' : c.stack.firebase ? 'a Firebase Cloud Function' : 'a small server API route'}) that reads the key from a server-side secret, requires a logged-in user, and enforces a per-user daily limit; change the app to call that function instead, and remove the key from the app. I'll rotate the old key myself.`
          : `${at(f.path, line)} calls an AI provider directly from the browser, which exposes my API key. Please move the AI call into a server-side API route that reads the key from a server-only environment variable, require a logged-in user there, add a simple per-user rate limit, and change the frontend to call my route instead. Remove dangerouslyAllowBrowser if it's set. ${NO_PUBLIC_PREFIX}`,
        path: f.path,
        line,
        excerpt: f.lines[line - 1]?.trim(),
      });
    }
    for (const r of routes(c)) {
      if (!r.ai || !r.authed || RATE_LIMIT.test(r.f.text)) continue;
      const url = routeUrl(r.f.path);
      out.push({
        check: 'ai-cost',
        severity: 'medium',
        title: `No rate limit on an AI route${url ? `: ${url}` : ''}`,
        what: 'Users have to log in, but nothing stops one account (or a script using it) from calling this thousands of times. Each call costs you money.',
        fix: ['Add a per-user limit, for example 20 requests a minute and a daily cap.', 'Set a monthly spending limit in your AI provider’s dashboard as a safety net.'],
        prompt: `The AI route in ${code(r.f.path)} has no rate limit. Please add a per-user rate limit (for example 20 requests per minute and a daily cap) using what fits this project (Upstash Ratelimit if we use Redis/Vercel, otherwise a small database-backed counter), and return a 429 response with a friendly message when the limit is hit. Also set max_tokens on the AI call if it isn't set.`,
        path: r.f.path,
        line: r.ai,
      });
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- 8. injection

const injection: Check = {
  id: 'injection',
  name: 'SQL injection and unsafe HTML',
  passed: 'Database queries use parameters and HTML from users is escaped.',
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!code_(f) || f.test) continue;
      const sanitized = /DOMPurify|sanitize|xss\(|escapeHtml|bleach/i.test(f.text);
      f.lines.forEach((text, i) => {
        const line = i + 1;
        if (
          f.side !== 'client' &&
          (/\b(query|execute|exec|raw|queryRawUnsafe|executeRawUnsafe|unsafe|prepare)\s*\(\s*`[^`]*\$\{/.test(text) ||
            /\b(query|execute)\s*\(\s*["'][^"']*(SELECT|INSERT|UPDATE|DELETE)[^"']*["']\s*\+/i.test(text) ||
            /\.(execute|executemany|raw)\(\s*f["']/.test(text) ||
            /\.(execute|raw)\(\s*["'][^"']*(SELECT|INSERT|UPDATE|DELETE)[^"']*["']\s*(%|\.format\()/i.test(text))
        ) {
          out.push({
            check: 'injection',
            severity: 'high',
            title: 'SQL query built by gluing text together',
            what: 'If any part of this comes from a user (a search box, a URL, a form), they can type SQL that reads or deletes your whole database. This is called SQL injection.',
            fix: ['Use query parameters ($1, ?, or your library’s tagged template) instead of putting values into the SQL text.'],
            prompt: `${at(f.path, line)} builds a SQL query by inserting values into the SQL string, which allows SQL injection. Please rewrite it (and any similar queries in that file) to use parameterized queries with this project's database library, without changing what the query returns.`,
            path: f.path,
            line,
            excerpt: text.trim().slice(0, 160),
          });
        }
        if (
          !sanitized &&
          (/dangerouslySetInnerHTML\s*=\s*\{\{\s*__html\s*:\s*(?!["'`])/.test(text) || /\.innerHTML\s*\+?=\s*(?!["'`]|$)/.test(text) || /\sv-html\s*=/.test(text) || /\{@html\s/.test(text))
        ) {
          out.push({
            check: 'injection',
            severity: 'medium',
            title: 'Puts raw HTML on the page',
            what: 'If this HTML can contain anything a user wrote (a name, a comment, an AI answer), they can add a script that runs for everyone who views it and steals their session.',
            fix: ['Show it as text instead, or clean it with DOMPurify before inserting it.'],
            prompt: `${at(f.path, line)} inserts raw HTML into the page. If the content can come from users or an AI model, please sanitize it with DOMPurify before rendering (or render it as plain text / with a Markdown renderer that escapes HTML). Keep the current look.`,
            path: f.path,
            line,
            excerpt: text.trim().slice(0, 160),
          });
        }
      });
    }
    return out.slice(0, 12);
  },
};

// ----------------------------------------------------------------------------- 9. login and passwords

const authBasics: Check = {
  id: 'auth-basics',
  name: 'Login and passwords',
  passed: 'No hard-coded passwords, browser-only admin checks or weak password hashing.',
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!code_(f) || f.test) continue;
      const hasVerify = /jwt\.verify|jwtVerify|verifyIdToken|\.verify\(/.test(f.text);
      f.lines.forEach((text, i) => {
        const line = i + 1;
        const push = (severity: ShipSeverity, title: string, what: string, fix: string[], prompt: string, excerpt = text.trim().slice(0, 160)) =>
          out.push({ check: 'auth-basics', severity, title, what, fix, prompt, path: f.path, line, excerpt });

        if (/algorithms?\s*[:=]\s*\[?\s*["']none["']/i.test(text)) {
          push('critical', 'Login tokens accept “no signature”', 'With the “none” algorithm, anyone can make a token that says they’re any user, including an admin.', ['Remove "none" and allow only the algorithm you sign with (for example HS256 or RS256).'], `${at(f.path, line)} allows the JWT "none" algorithm. Please restrict verification to the single algorithm we sign with.`);
        } else if (/\bjwt\.decode\(/.test(text) && !hasVerify) {
          push('high', 'Login token read without checking it', 'jwt.decode only reads the token, it doesn’t check the signature. Anyone can write their own token and be treated as any user.', ['Use jwt.verify with your secret instead of jwt.decode.'], `${at(f.path, line)} uses jwt.decode to read a login token without verifying it. Please switch to jwt.verify (or the verify function of our auth library) with the server-only secret, and reject the request with 401 if verification fails.`);
        }
        if (/jwt\.(sign|verify)\([^)]*,\s*["'][^"']{1,64}["']/.test(text)) {
          push('high', 'Login tokens signed with a secret written in the code', 'Anyone who sees this code can sign their own tokens and log in as anyone.', ['Generate a long random secret, store it in JWT_SECRET on the server, and read it from the environment.', 'Changing it will log everyone out once.'], `${at(f.path, line)} signs or verifies JWTs with a secret written in the code. Please read it from a server-only JWT_SECRET environment variable instead and add JWT_SECRET= to .env.example. Don't print the old value.`, maskLine(text, [/["']([^"']{1,64})["']/.exec(text.slice(text.indexOf('jwt.')))?.[1] ?? '']));
        }
        if (/pass(word)?/i.test(text) && /createHash\(\s*["'](md5|sha1|sha256|sha512)["']\)|hashlib\.(md5|sha1|sha256|sha512)|\bmd5\(|\bsha1\(/.test(text)) {
          push('high', 'Passwords hashed with a fast hash', 'MD5 and SHA hashes can be cracked by the billion per second. If your database leaks, most passwords are recovered.', ['Use bcrypt, scrypt or argon2 for passwords (or let your auth provider handle them).'], `${at(f.path, line)} hashes passwords with a fast hash. Please switch to bcrypt (or argon2) and make existing users' passwords upgrade on their next successful login.`);
        }
        if (/\b(password|passwd|pass|pwd|adminPass\w*)\s*={2,3}\s*["'][^"']{2,}["']/i.test(text) || /["'][^"']{2,}["']\s*={2,3}\s*(password|passwd|pwd)\b/i.test(text)) {
          push('high', 'Password written in the code', `Anyone who can see this ${f.side === 'client' ? 'page’s JavaScript (that’s everyone)' : 'code'} knows the password.`, ['Use a real login (your auth provider) instead of comparing to a fixed password.'], `${at(f.path, line)} compares against a password written in the code. Please replace it with a proper login check using ${authName(c.stack)}, done on the server.`, maskLine(text, [/["']([^"']{2,})["']/.exec(text)?.[1] ?? '']));
        }
        if (f.side === 'client' && (/\b(isAdmin|is_admin|role|user\??\.role)\s*={2,3}\s*["'](admin|owner|superuser|staff)["']/.test(text) || /\b(email|user\??\.email)\s*={2,3}\s*["'][^"'\s]+@[^"'\s]+["']/.test(text))) {
          push('medium', 'Admin check done only in the browser', 'Hiding admin buttons in the browser is fine, but if the server doesn’t check too, anyone can call the admin actions directly or flip this check in the developer tools.', ['Make sure every admin API route checks the user’s role on the server.'], `${at(f.path, line)} decides who is an admin in browser code. Please make sure every admin action is also checked on the server (in the API route or database rules), using a role stored on the server, not an email written in the code.`);
        }
      });
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- 10. debug and CORS

const config: Check = {
  id: 'config',
  name: 'Debug mode, HTTPS and CORS',
  passed: 'Debug mode is off, HTTPS checks are on, and other sites can’t make logged-in requests to your API.',
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (f.test || f.docs) continue;
      const devFile = /(^|\/|_|\.)(dev|local|test|development)(\.|_|\/|$)/i.test(f.path);
      f.lines.forEach((text, i) => {
        const line = i + 1;
        const push = (severity: ShipSeverity, title: string, what: string, fix: string[], prompt: string) => out.push({ check: 'config', severity, title, what, fix, prompt, path: f.path, line, excerpt: text.trim().slice(0, 160) });
        if (/settings\.py$|settings\/(base|prod|production)\.py$/.test(f.path) && !devFile && /^\s*DEBUG\s*=\s*True\b/.test(text)) {
          push('high', 'Django debug mode is on', 'Debug pages show your code, settings and sometimes secrets to anyone who triggers an error.', ['Set DEBUG from an environment variable and make it False in production.'], `${at(f.path, line)} sets DEBUG = True. Please read it from an environment variable (default False) so production never runs in debug mode, and make sure ALLOWED_HOSTS is set.`);
        }
        if (/\.run\([^)]*debug\s*=\s*True/.test(text) && !devFile) {
          push('medium', 'Flask debug mode is on', 'The Flask debugger lets anyone who sees an error page run code on your server.', ['Turn debug off in production, for example with an environment variable.'], `${at(f.path, line)} runs Flask with debug=True. Please only enable debug when an environment variable like FLASK_DEBUG is set, and never in production.`);
        }
        if (/rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*[=:]\s*["']?0|verify\s*=\s*False\b|InsecureSkipVerify\s*:\s*true/.test(text) && !devFile) {
          push('medium', 'HTTPS certificate checks turned off', 'Your server will trust anyone pretending to be the service it’s talking to, so traffic (including keys) can be read or changed.', ['Remove the setting. If a certificate error made you add it, fix the certificate or add the right CA instead.'], `${at(f.path, line)} turns off HTTPS certificate verification. Please remove that and, if there was a certificate error, fix it properly (for example by providing the right CA certificate).`);
        }
        if (/productionBrowserSourceMaps\s*:\s*true/.test(text)) {
          push('low', 'Source maps are public', 'Anyone can read your original, unminified frontend code. Not dangerous by itself, but it makes other problems easier to find.', ['Turn off productionBrowserSourceMaps unless you need it.'], `${at(f.path, line)} publishes source maps in production. Please turn that off unless we need it for error tracking (in that case, upload them to the error tracker instead).`);
        }
      });
      const wildcard = firstLine(f, /Access-Control-Allow-Origin["']?\s*[,:]\s*["']\*["']|origin\s*:\s*(["']\*["']|true)\b/);
      if (wildcard && /credentials\s*:\s*true|Allow-Credentials["']?\s*[,:]\s*["']?true/i.test(f.text)) {
        out.push({
          check: 'config',
          severity: 'high',
          title: 'Any website can make logged-in requests to your API',
          what: 'CORS is set to allow every origin with credentials. A malicious site can make requests as your logged-in users and read the answers.',
          fix: ['Replace the wildcard with a list of your own domains.'],
          prompt: `${at(f.path, wildcard)} allows CORS from any origin together with credentials. Please restrict the allowed origins to our own domains (read them from an environment variable, with localhost allowed in development).`,
          path: f.path,
          line: wildcard,
          excerpt: f.lines[wildcard - 1]?.trim(),
        });
      }
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- 11. data files

const dataFiles: Check = {
  id: 'data-files',
  name: 'Database copies and private files',
  passed: 'No database files, dumps or private keys in the project or in public folders.',
  run(c) {
    const out: ShipFinding[] = [];
    const committed = (f: Scanned) => c.project.source === 'github' || f.tracked === true;
    for (const f of c.files) {
      const inPublic = /(^|\/)(public|static|www|wwwroot|htdocs)\/.*(\.env[\w.-]*|\.sql|\.sqlite3?|\.db|\.bak|\.backup|\.dump|\.zip|\.tar|\.gz|\.pem|\.key|\.p12|\.pfx|\.log|\.csv)$/i.test(f.path);
      if (inPublic) {
        out.push({
          check: 'data-files',
          severity: 'critical',
          title: `Private file in a public folder: ${f.path}`,
          what: 'Everything in this folder is served to anyone who asks for it by URL. This kind of file usually holds data or secrets.',
          fix: ['Move the file out of the public folder (or delete it), then redeploy.', 'If it held secrets or user data, treat them as leaked.'],
          prompt: `The file ${code(f.path)} is inside a public folder, so anyone can download it from my site. Please move it out of the public folder (or delete it if it's not needed), update anything that referenced it, and add a .gitignore rule so it can't come back.`,
          path: f.path,
        });
        continue;
      }
      const keyStore = /\.(p12|pfx|jks|keystore)$/i.test(f.path);
      if (keyStore || (/\.(pem|key)$|(^|\/)id_(rsa|ed25519|ecdsa)$/i.test(f.path) && /PRIVATE KEY/.test(f.text))) {
        out.push({
          check: 'data-files',
          severity: committed(f) ? 'critical' : 'high',
          title: `Private key file: ${f.path}`,
          what: committed(f) ? 'This private key is committed to git. Anyone with the repo can impersonate your server or app.' : 'Private keys in the project folder end up committed sooner or later.',
          fix: ['Remove it from the project and from git (git rm --cached), add it to .gitignore, and create a new key.'],
          prompt: `${code(f.path)} is a private key inside my project. Please remove it from git tracking, add a .gitignore rule for it, and change the code to load the key from an environment variable or a secret file outside the repo.`,
          path: f.path,
        });
        continue;
      }
      if (/\.(sqlite3?|db|db3|bak|backup|dump)$/i.test(f.path)) {
        out.push({
          check: 'data-files',
          severity: committed(f) ? 'high' : 'medium',
          title: `Database file in the project: ${f.path}`,
          what: committed(f) ? 'A copy of a database is committed to git. If it has real user data, everyone with the repo has it.' : 'A database file is in your project folder. Make sure it isn’t committed or deployed.',
          fix: ['Add it to .gitignore and remove it from git with git rm --cached.', 'Use seed scripts with fake data for development instead.'],
          prompt: `${code(f.path)} is a database file inside my project. Please add a .gitignore rule for it, remove it from git tracking (keep the local file), and if the app needs sample data, create a seed script with fake data instead.`,
          path: f.path,
        });
        continue;
      }
      if (/\.sql$/i.test(f.path) && (f.text.match(/INSERT\s+INTO/gi)?.length ?? 0) >= 20 && /[\w.+-]+@[\w-]+\.[\w.]+/.test(f.text) && !/seed/i.test(f.path)) {
        out.push({
          check: 'data-files',
          severity: committed(f) ? 'high' : 'medium',
          title: `Database dump with email addresses: ${f.path}`,
          what: 'This looks like an export of real data, including email addresses. In git, it stays there forever.',
          fix: ['Remove it from the project and from git history.', 'Use a seed file with made-up data instead.'],
          prompt: `${code(f.path)} looks like a database dump with real email addresses. Please remove it from git tracking, add a .gitignore rule for *.dump/*.sql backups, and create a small seed file with fake data if the app needs one.`,
          path: f.path,
        });
      }
    }
    return out;
  },
};

export const CHECKS: Check[] = [secrets, publicEnv, envFiles, databaseRules, supabase, apiAuth, nextjs, idor, webhooks, stripeFulfil, money, massAssign, brute, aiCost, promptInjection, bills, packages, injection, uploads, authBasics, tricks, python, mobile, config, dataFiles, agent];

export { isDocs, isTest };
