/**
 * Mistakes specific to the stack most AI-built apps use: Supabase, Next.js and Stripe. Each one is
 * documented by the vendor and easy to miss: views that skip Row Level Security, roles kept where
 * users can edit them, an old Next.js whose middleware can be skipped, and paid plans unlocked by
 * the "thanks for paying" page instead of the payment itself.
 */
import type { Check, Scanned } from './checks.js';
import { isEnvFile } from './project.js';
import { AUTH_SIGNAL, DB_WRITE } from './signals.js';
import type { Confidence, ShipFinding, ShipSeverity } from './types.js';

const code = (p: string) => `\`${p}\``;
const at = (p: string, line?: number) => `${code(p)}${line ? ` (line ${line})` : ''}`;
const CODE = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php|java|kts?|cs|rs)$/;
const isCode = (f: Scanned) => !f.docs && !f.test && !isEnvFile(f.path) && CODE.test(f.path);
const server = (f: Scanned) => isCode(f) && f.side !== 'client';

function firstLine(f: Scanned, re: RegExp): number | undefined {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? undefined : i + 1;
}

function finding(check: string, f: Scanned, line: number | undefined, severity: ShipSeverity, x: Pick<ShipFinding, 'title' | 'what' | 'fix' | 'prompt'> & { confidence?: Confidence }): ShipFinding {
  return { check, severity, ...x, path: f.path, line, excerpt: line ? f.lines[line - 1]?.trim().slice(0, 160) : undefined };
}

const stripSql = (s: string) => s.replace(/--[^\n]*/g, (m) => ' '.repeat(m.length)).replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
const lineAt = (text: string, idx: number) => text.slice(0, idx).split('\n').length;
const NOT_PUBLIC = /^"?(auth|storage|private|internal|extensions|realtime|supabase_\w+|cron|net|vault|graphql|pgsodium)"?\./i;
const bare = (raw: string) => raw.replace(/"/g, '').replace(/^public\./i, '').toLowerCase();

// ----------------------------------------------------------------------------- Supabase

export const supabase: Check = {
  id: 'supabase',
  name: 'Supabase details',
  passed: 'Views and database functions respect Row Level Security, roles can’t be edited by users, and server code checks the login with Supabase.',
  applies: (c) => c.stack.supabase,
  run(c) {
    const out: ShipFinding[] = [];
    const sqlFiles = c.files.filter((f) => /\.sql$/i.test(f.path) && !f.test);
    const allSql = sqlFiles.map((f) => stripSql(f.text)).join('\n');

    for (const f of sqlFiles) {
      const text = stripSql(f.text);

      // Views run as their owner, so they skip the Row Level Security of the tables they read.
      for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?(materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?((?:"?\w+"?\.)?"?\w+"?)\s*(with\s*\(([^)]*)\))?\s*as\b/gi)) {
        const raw = m[2]!;
        if (NOT_PUBLIC.test(raw)) continue;
        const name = bare(raw);
        const invoker = /security_invoker\s*=?\s*(true|on|1)/i.test(m[4] ?? '') || new RegExp(`alter\\s+view\\s+(?:"?public"?\\.)?"?${name}"?\\s+set\\s*\\(\\s*security_invoker\\s*=?\\s*(true|on|1)`, 'i').test(allSql);
        const revoked = new RegExp(`revoke\\s+[\\w\\s,]*\\bon\\s+(?:table\\s+)?(?:"?public"?\\.)?"?${name}"?\\s+from\\s+[^;]*\\banon\\b`, 'i').test(allSql);
        if (invoker || revoked) continue;
        const line = lineAt(text, m.index ?? 0);
        const mat = !!m[1];
        out.push(
          finding('supabase', f, line, 'high', {
            title: `The view “${name}” skips Row Level Security`,
            what: `In Postgres, a ${mat ? 'materialized view' : 'view'} reads its tables with its owner’s rights, so the Row Level Security on those tables doesn’t apply. Anyone with your public anon key can read every row it shows through the Supabase API.`,
            fix: mat
              ? ['Move it to a schema the API doesn’t expose (for example private), or revoke access: revoke all on public.' + name + ' from anon, authenticated;', 'Read it from server code instead.']
              : [`Recreate it with: create view public.${name} with (security_invoker = true) as …`, 'Or, on an existing view: alter view public.' + name + ' set (security_invoker = true);', 'Then check the tables it reads have the policies you expect.'],
            prompt: mat
              ? `My Supabase migration ${at(f.path, line)} creates the materialized view "${name}" in the public schema. Materialized views ignore Row Level Security and are readable through the API. Please write a new migration that moves it to a private schema (or revokes select from anon and authenticated) and update any code that reads it to do so from the server.`
              : `My Supabase migration ${at(f.path, line)} creates the view "${name}" without security_invoker, so it bypasses Row Level Security on the tables it reads. Please write a new migration that runs "alter view public.${name} set (security_invoker = true);" and check that the underlying tables have policies that let the app keep working.`,
            confidence: 'sure',
          }),
        );
      }

      // Functions marked security definer run with full rights, and anything in public can be called through /rpc.
      for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?function\s+((?:"?\w+"?\.)?"?\w+"?)\s*\(([\s\S]*?)(?:\$\w*\$[\s\S]*?\$\w*\$|'[\s\S]*?')([^;]*);/gi)) {
        const raw = m[1]!;
        const whole = m[0];
        if (!/security\s+definer/i.test(whole) || NOT_PUBLIC.test(raw) || /returns\s+(trigger|event_trigger)\b/i.test(whole)) continue;
        const name = bare(raw);
        const revoked = new RegExp(`revoke\\s+(execute|all)[\\s\\S]*?on\\s+function\\s+(?:"?public"?\\.)?"?${name}"?[\\s\\S]*?from\\s+[^;]*\\b(public|anon)\\b`, 'i').test(allSql);
        if (revoked) continue;
        const line = lineAt(text, m.index ?? 0);
        const checksUser = /auth\.uid\(\)|auth\.jwt\(\)|auth\.role\(\)/i.test(whole);
        out.push(
          finding('supabase', f, line, checksUser ? 'medium' : 'high', {
            title: `Anyone can call the function “${name}”, and it skips the rules`,
            what: `“${name}” is marked security definer, so it runs with its owner’s full rights and Row Level Security doesn’t apply inside it. Because it’s in the public schema, anyone with your anon key can call it through the API (/rest/v1/rpc/${name})${checksUser ? '. It does look at the logged-in user, so check that it does so for everything it touches' : ' with any arguments they like'}.`,
            fix: [`If the app doesn’t call it directly: revoke execute on function public.${name} from public, anon;`, 'If it must stay callable, check auth.uid() inside it before doing anything, and add set search_path = \'\' to the function.', 'Or change it to security invoker if it doesn’t need extra rights.'],
            prompt: `My Supabase migration ${at(f.path, line)} creates the security definer function "${name}" in the public schema, so anyone can call it through the API and it bypasses Row Level Security. Please write a new migration that either revokes execute from public and anon (if only the server or triggers use it), or makes it check auth.uid() for every row it reads or changes. Also add "set search_path = ''" to the function and fully qualify the tables it uses.`,
            confidence: 'likely',
          }),
        );
      }

      // Roles in user_metadata: users can change their own user_metadata from the browser.
      const meta = firstLine({ ...f, lines: text.split('\n') }, /user_metadata|raw_user_meta_data/i);
      if (meta && /create\s+policy|security\s+definer|auth\.jwt\(\)/i.test(text)) {
        out.push(
          finding('supabase', f, meta, 'critical', {
            title: 'Database rules trust user_metadata',
            what: 'Any logged-in user can change their own user_metadata from the browser (supabase.auth.updateUser). A rule that checks a role or plan stored there lets anyone give themselves that role.',
            fix: ['Keep roles and plans in app_metadata (only your server can change it) or in a table users can’t write to.', 'Change the policy to read from there.'],
            prompt: `My Supabase migration ${at(f.path, meta)} uses user_metadata (raw_user_meta_data) in a security rule. Users can edit their own user_metadata, so they can grant themselves access. Please move the role/plan to app_metadata (set only from server code with the service role) or to a separate table with Row Level Security that users can't write to, and update the policies to use that.`,
            confidence: 'sure',
          }),
        );
      }
    }

    for (const f of c.files) {
      if (!isCode(f)) continue;
      const meta = firstLine(f, /user_metadata\??\.(role|roles|is_?admin|isAdmin|admin|plan|tier|subscription|is_?pro|isPro|premium|credits)\b|user_metadata\??\[\s*['"](role|is_admin|plan|tier|credits)['"]\s*\]/);
      if (meta) {
        out.push(
          finding('supabase', f, meta, 'high', {
            title: 'Roles or plans read from user_metadata',
            what: 'Users can change their own user_metadata from the browser with supabase.auth.updateUser. If a role, plan or credit balance lives there, anyone can give themselves admin or a paid plan.',
            fix: ['Store roles and plans in app_metadata (only the service role can change it) or in a table users can’t write to.', 'Set them from your server, for example in your Stripe webhook.'],
            prompt: `${at(f.path, meta)} reads a role or plan from Supabase user_metadata, which users can edit themselves. Please move it to app_metadata (set from server code with the service role key, for example in the Stripe webhook) or to a table protected by Row Level Security, and update every place that reads it.`,
            confidence: 'likely',
          }),
        );
      }

      // getSession() reads the cookie without checking it with Supabase; on the server, use getUser() or getClaims().
      if (server(f) || /(^|\/)(src\/)?middleware\.[jt]s$/.test(f.path)) {
        const line = firstLine(f, /\bauth\.getSession\(\)/);
        if (line && !/\bauth\.(getUser|getClaims)\(/.test(f.text)) {
          out.push(
            finding('supabase', f, line, 'medium', {
              title: 'Server code trusts getSession()',
              what: 'On the server, supabase.auth.getSession() reads the login from the cookie without checking it with Supabase, and the cookie can be edited. Supabase’s own docs say not to use it to decide who someone is in server code.',
              fix: ['Use supabase.auth.getUser() (or getClaims()) on the server, which checks the token.'],
              prompt: `${at(f.path, line)} uses supabase.auth.getSession() in server code to decide who the user is. Please switch to supabase.auth.getUser() (or getClaims()), which verifies the token, and keep the same behaviour when there's no user.`,
              confidence: 'likely',
            }),
          );
        }
      }
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- Next.js

/** Versions with the fix for skipping middleware with the x-middleware-subrequest header (CVE-2025-29927). */
const MIDDLEWARE_FIXED: [number, number, number][] = [[15, 2, 3], [14, 2, 25], [13, 5, 9], [12, 3, 5]];

export function middlewareBypass(spec: string): boolean | undefined {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(spec);
  if (!m) return undefined;
  const [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (maj >= 16) return false;
  if (maj < 11 || (maj === 11 && (min < 1 || (min === 1 && pat < 4)))) return false; // before the bug
  const fixed = MIDDLEWARE_FIXED.find(([a]) => a === maj);
  if (!fixed) return true; // 11.x
  const [, fmin, fpat] = fixed;
  return min < fmin || (min === fmin && pat < fpat);
}

export const nextjs: Check = {
  id: 'nextjs',
  name: 'Next.js version',
  passed: 'Your Next.js version doesn’t let people skip your middleware.',
  applies: (c) => c.stack.next,
  run(c) {
    const middleware = c.files.find((f) => /(^|\/)(src\/)?middleware\.[jt]s$/.test(f.path) && (AUTH_SIGNAL.test(f.text) || /redirect\([^)]*(login|sign-?in|auth)/i.test(f.text)));
    if (!middleware) return [];
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!/(^|\/)package\.json$/.test(f.path)) continue;
      let spec: string | undefined;
      try {
        const pkg = JSON.parse(f.text) as { dependencies?: Record<string, string> };
        spec = pkg.dependencies?.next;
      } catch {
        continue;
      }
      if (!spec || !middlewareBypass(spec)) continue;
      const line = firstLine(f, /"next"\s*:/);
      const exact = /^\d/.test(spec.trim());
      out.push(
        finding('nextjs', f, line, 'critical', {
          title: `Next.js ${spec.replace(/^[\^~>=\s]+/, '')} lets people skip your middleware`,
          what: `Your login check is in ${code(middleware.path)}. In this version of Next.js, anyone can skip middleware by adding one header (x-middleware-subrequest) to their request, and reach every page and route it was protecting.${exact ? '' : ' Your package.json allows newer versions, so check which one is actually installed.'}`,
          fix: ['Update Next.js to the latest version of your major release (at least 15.2.3, 14.2.25, 13.5.9 or 12.3.5).', 'Also check the user inside each API route and server action, not only in middleware.'],
          prompt: `My project uses Next.js "${spec}" and does its login check in ${middleware.path}. Versions before 15.2.3 / 14.2.25 / 13.5.9 / 12.3.5 let anyone skip middleware with the x-middleware-subrequest header (CVE-2025-29927). Please update next (and eslint-config-next) to the latest patch of our major version, fix anything the update breaks, and add an auth check inside each API route and server action so they don't rely on middleware alone.`,
          confidence: exact ? 'sure' : 'maybe',
        }),
      );
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- Stripe

const UNLOCK = /\b(plan|tier|is_?pro|isPro|is_?premium|isPremium|premium|paid|is_?paid|isPaid|subscription_?status|subscriptionStatus|credits|has_?access|hasAccess)\b\s*[:=]/;
const SUCCESS_PARAM = /\{[^}]*\b(session_id|success)\b[^}]*\}\s*=\s*(await\s+)?(searchParams|props\.searchParams|req\.query|query)\b|searchParams\??\.(get\(\s*['"](session_id|success|paid|status|payment)['"]|session_id|success)|\bquery\??\.(session_id|success|paid)\b|request\.args\.get\(\s*['"](session_id|success)['"]|params\??\.(session_id|success)\b/;
const VERIFIED = /sessions\.retrieve|checkout\.sessions\.retrieve|payment_status|paymentIntents\.retrieve|subscriptions\.retrieve|constructEvent/;

export const stripeFulfil: Check = {
  id: 'stripe-fulfil',
  name: 'Payments unlock features only once paid',
  passed: 'Paid plans and credits are only given after Stripe confirms the payment.',
  applies: (c) => c.stack.stripe,
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!isCode(f) || /webhook/i.test(f.path)) continue;
      const fromUrl = SUCCESS_PARAM.test(f.text) || (/useSearchParams|URLSearchParams|location\.search/.test(f.text) && /\.get\(\s*['"](session_id|success|paid|payment)['"]\s*\)/.test(f.text));
      if (!fromUrl || VERIFIED.test(f.text)) continue;
      const line = f.lines.findIndex((l) => UNLOCK.test(l) && (DB_WRITE.test(l) || /\.(update|upsert|insert)\(|updateUser\(|set\(/.test(l)));
      const write = line >= 0 ? line + 1 : firstLine(f, /\.(update|upsert)\(\s*\{[^}]*\b(plan|is_?pro|isPro|premium|paid|credits|subscription_?status)\b/);
      if (!write) continue;
      out.push(
        finding('stripe-fulfil', f, write, f.side === 'client' ? 'critical' : 'high', {
          title: 'The “thanks for paying” page unlocks the paid plan',
          what: `This gives the user their plan or credits because they landed on the success page (it reads ${code('session_id')} or ${code('success')} from the address). Anyone can type that address without paying${f.side === 'client' ? ', and this runs in the browser, so they can also just run it themselves' : ''}. People who pay but close the tab early also never get what they paid for.`,
          fix: ['Unlock plans and credits only in your Stripe webhook, after checkout.session.completed (and invoice.paid for subscriptions).', 'On the success page, just show a message, or look the session up with stripe.checkout.sessions.retrieve on the server and check payment_status is “paid”.'],
          prompt: `${at(f.path, write)} gives the user a paid plan or credits when they reach the checkout success page, without confirming the payment with Stripe. Please move the fulfilment into the Stripe webhook (checkout.session.completed / invoice.paid, verified with constructEvent), keyed on the Stripe customer or a client_reference_id we set when creating the session, and make it safe to run twice. Make the success page only display a message (it can retrieve the session on the server and check payment_status === "paid" to show the right text).`,
          confidence: 'likely',
        }),
      );
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- small tricks

const SECRET_ENV = /process\.env\.\w*(SECRET|TOKEN|API_KEY|PASSWORD|PASS|KEY)\w*|os\.environ(?:\.get)?[[(]\s*['"]\w*(SECRET|TOKEN|KEY|PASSWORD)\w*['"]|Deno\.env\.get\(\s*['"]\w*(SECRET|TOKEN|KEY)\w*['"]/;
const EQ = /[!=]==?/;
const SIG_COMPARE = /\b(signature|sig|hmac|digest|expectedSignature|expectedSig|computed\w*|expected\w*)\s*[!=]==?\s*(signature|sig|hmac|digest|expected\w*|computed\w*|req\.headers|request\.headers|headers)/i;
/** The secret is on one side of the comparison (not just mentioned elsewhere on the line). */
const SECRET_EQ = /[!=]==?\s*`?[^;&|]*?(process\.env|os\.environ|Deno\.env)|(process\.env|os\.environ|Deno\.env)[^;&|]*?\s[!=]==?\s/;
const SAFE_COMPARE = /timingSafeEqual|compare_digest|constantTimeEqual|safeCompare|secureCompare|timingSafe/;
const ALLOWLIST = /(ALLOWED|ALLOW|WHITELIST|TRUSTED|ADMIN|OFFICE)_?IPS?\b|allowedIps|allowList|allowlist|whitelist|trustedIps|ipAllow/i;

export const tricks: Check = {
  id: 'tricks',
  name: 'Secret checks and trusted headers',
  passed: 'Secrets are compared safely, signed tokens pin their algorithm, and IP checks don’t trust headers the caller can set.',
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!server(f)) continue;
      const safe = SAFE_COMPARE.test(f.text);
      f.lines.forEach((l, i) => {
        const line = i + 1;
        if (!safe && ((EQ.test(l) && SECRET_ENV.test(l) && SECRET_EQ.test(l)) || SIG_COMPARE.test(l))) {
          out.push(
            finding('tricks', f, line, 'low', {
              title: 'A secret is compared with ===',
              what: 'A normal comparison stops at the first wrong character, so it takes slightly longer the more characters are right. With enough requests, someone can measure that and guess a secret or signature bit by bit. Hard to pull off, cheap to fix.',
              fix: ['Compare secrets and signatures with crypto.timingSafeEqual (Node) or hmac.compare_digest (Python).'],
              prompt: `${at(f.path, line)} compares a secret or signature with ===. Please replace it with a constant-time comparison (crypto.timingSafeEqual on equal-length Buffers in Node, hmac.compare_digest in Python), returning false when the lengths differ, and keep the same behaviour otherwise.`,
              confidence: 'likely',
            }),
          );
        }
        const jwt = /\bjwt\.verify\(\s*[\w.]+\s*,\s*([^,)]+)/.exec(l);
        if (jwt && /public|PUBLIC|pem|cert|jwks|JWKS/.test(jwt[1]!) && !/algorithms\s*:/.test(f.lines.slice(i, i + 4).join(' '))) {
          out.push(
            finding('tricks', f, line, 'medium', {
              title: 'Token check doesn’t say which algorithm to expect',
              what: 'This checks tokens against a public key without saying which algorithm is allowed. With some libraries and settings, someone can sign a token with the public key itself (which is public) and have it accepted.',
              fix: ['Pass the algorithm you expect, for example { algorithms: [\'RS256\'] }.'],
              prompt: `${at(f.path, line)} verifies a JWT with a public key but doesn't restrict the algorithm. Please pass { algorithms: ['RS256'] } (or whichever asymmetric algorithm the issuer uses) so HS256 tokens signed with the public key are rejected.`,
              confidence: 'likely',
            }),
          );
        }
        if (/x-forwarded-for|x-real-ip|X-Forwarded-For|HTTP_X_FORWARDED_FOR/.test(l) && ALLOWLIST.test(f.text)) {
          out.push(
            finding('tricks', f, line, 'medium', {
              title: 'An IP allow list trusts a header the caller can set',
              what: 'X-Forwarded-For is just a request header. Unless your host overwrites it, anyone can send their own and pretend to come from an allowed address.',
              fix: ['Use the address your host gives you (for example the first value Vercel or Cloudflare sets, or request.ip), not one the client sends.', 'Better, protect the route with a login or a secret instead of an IP list.'],
              prompt: `${at(f.path, line)} checks an IP allow list using the X-Forwarded-For (or X-Real-IP) header, which clients can fake. Please use the client IP as set by our hosting platform (and only the entry the platform appends), or replace the IP check with proper authentication.`,
              confidence: 'maybe',
            }),
          );
        }
      });
    }
    return out;
  },
};
