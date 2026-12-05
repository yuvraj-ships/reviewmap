/**
 * Checks a deployed site from the outside, the way a stranger would: can they download your
 * .env file or your .git folder, and is there a secret key in the JavaScript your pages load?
 * A handful of ordinary GET requests, the same as opening those URLs in a browser. Only run it
 * against sites you own. Findings are only reported when the response proves the exposure, and
 * secret values are never included.
 */
import { JWT, findKeys, jwtRole } from './secrets.js';
import type { ShipFinding, ShipNote } from './types.js';

export interface Fetched {
  status: number;
  /** The final URL, after redirects. */
  url: string;
  type: string;
  text: string;
}

export type Get = (url: string) => Promise<Fetched | undefined>;

export interface LiveResult {
  site: string;
  findings: ShipFinding[];
  notes: ShipNote[];
  /** How many URLs were requested. */
  requests: number;
}

const ENV_PATHS = ['/.env', '/.env.local', '/.env.production', '/.env.development', '/.env.prod', '/.env.backup', '/.env.save'];
const MAX_SCRIPTS = 25;
const looksHtml = (r: Fetched) => /html/i.test(r.type) || /^\s*<(!doctype|html|head|body|script|div)/i.test(r.text);

/** Turn "example.com" or "https://example.com/app/" into "https://example.com/app". */
export function siteUrl(input: string): string {
  if (/^[a-z][\w+.-]*:\/\//i.test(input) && !/^https?:\/\//i.test(input)) throw new Error('Give an http or https address.');
  const raw = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  const u = new URL(raw);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Give an http or https address.');
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/** Variable names in an env file (names only: the values are never read out). */
function envNames(text: string): string[] {
  return [...text.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)].map((m) => m[1]!);
}

/** Same-origin scripts a page loads, including Next.js and Vite chunk links. */
export function scriptsIn(html: string, page: string): string[] {
  const origin = new URL(page).origin;
  const out = new Set<string>();
  for (const m of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+\.m?js(?:\?[^"']*)?)["']/gi)) {
    try {
      const u = new URL(m[1]!, page);
      if (u.origin === origin) out.add(u.href);
    } catch {
      /* not a URL */
    }
  }
  return [...out].slice(0, MAX_SCRIPTS);
}

export async function checkLive(input: string, get: Get): Promise<LiveResult> {
  const site = siteUrl(input);
  const findings: ShipFinding[] = [];
  const notes: ShipNote[] = [];
  let requests = 0;
  const fetchIt = async (path: string) => {
    requests++;
    try {
      return await get(path.startsWith('http') ? path : site + path);
    } catch {
      return undefined;
    }
  };

  const home = await fetchIt('/');
  if (!home) throw new Error(`Couldn’t reach ${site}. Check the address and that the site is up.`);
  const homeText = home.text.trim();
  // A single-page app answers every URL with its home page: that's not an exposed file.
  const real = (r: Fetched | undefined): r is Fetched => !!r && r.status === 200 && !looksHtml(r) && r.text.trim() !== homeText && (!r.url || new URL(r.url).pathname !== new URL(site + '/').pathname);

  // 1. .env files
  const envHits: { path: string; names: string[] }[] = [];
  for (const path of ENV_PATHS) {
    const r = await fetchIt(path);
    if (!real(r)) continue;
    const names = envNames(r.text);
    if (names.length) envHits.push({ path, names });
  }
  for (const hit of envHits) {
    findings.push({
      check: 'live-site',
      severity: 'critical',
      title: `Anyone can download ${hit.path} from your site`,
      what: `${site}${hit.path} returns an environment file with ${hit.names.length} setting${hit.names.length === 1 ? '' : 's'} (${hit.names.slice(0, 6).join(', ')}${hit.names.length > 6 ? ', …' : ''}). Bots look for this file on every site, all day. Treat every key in it as stolen.`,
      fix: ['Delete the file from the server or the folder you deploy, and redeploy.', 'Rotate every key and password that was in it, starting with payment, database and AI keys.', 'Keep .env files out of public, static and build folders, and block dotfiles in your server config.'],
      prompt: `My live site serves ${hit.path} publicly. Please find out why the file ends up in the deployed output (public/static folder, build copy step, or server config) and stop it: remove the file from what gets deployed, add a rule so dotfiles are never served, and list every variable name in it (${hit.names.join(', ')}) so I can rotate those keys. Don't print any values.`,
      path: `${site}${hit.path}`,
    });
  }

  // 2. the .git folder
  const head = await fetchIt('/.git/HEAD');
  const config = await fetchIt('/.git/config');
  const gitHead = real(head) && /^(ref:\s*refs\/|[0-9a-f]{40}\s*$)/.test(head.text.trim());
  const gitConfig = real(config) && /^\s*\[core\]/m.test(config.text);
  if (gitHead || gitConfig) {
    findings.push({
      check: 'live-site',
      severity: 'critical',
      title: 'Your .git folder is public',
      what: `${site}/.git/ can be downloaded. Free tools rebuild your whole source code and its history from it, including any key that was ever committed, even ones you deleted later.`,
      fix: ['Stop deploying the .git folder (deploy a build output, or block /.git in your server config).', 'Rotate any key that was ever in the repository’s history.'],
      prompt: `My live site serves its .git folder at ${site}/.git/. Please change the deployment so the .git directory is never uploaded or served (deploy only the build output, and add a server rule that denies any path starting with /.git), then help me list secrets that were ever committed so I can rotate them.`,
      path: `${site}/.git/`,
    });
  }

  // 3. keys in the JavaScript the home page loads
  const scripts = looksHtml(home) ? scriptsIn(home.text, home.url || site + '/') : [];
  const seen = new Set<string>();
  let maps = 0;
  for (const src of scripts) {
    const r = await fetchIt(src);
    if (!r || r.status !== 200) continue;
    for (const hit of findKeys(r.text)) {
      if (seen.has(hit.kind.id) || hit.kind.id === 'database-url') continue;
      seen.add(hit.kind.id);
      const limited = hit.kind.max && hit.kind.max !== 'critical';
      findings.push({
        check: 'live-site',
        severity: limited ? (hit.kind.max as ShipFinding['severity']) : 'critical',
        title: `${hit.kind.name} in your site’s JavaScript`,
        what: `${src.replace(site, '') || src} contains a ${hit.kind.name}. Everyone who opens your site downloads this file, so the key is public.${limited ? ' Some keys of this kind are meant to be public if they’re restricted to your domain; check that it is.' : ''}`,
        fix: [`Rotate it now: ${hit.kind.rotate}.`, `Move the call that needs it to your server and read the key from ${hit.kind.env} there.`, 'Redeploy, then run this check again.'],
        prompt: `My deployed JavaScript (${src}) contains a ${hit.kind.name}. Please find where it gets into the browser bundle (a hard-coded value or a NEXT_PUBLIC_/VITE_ variable), move every use of it to server-side code that reads ${hit.kind.env} from the environment, and give the frontend a server route to call instead. Don't print the key.`,
        path: src,
      });
    }
    for (const m of r.text.matchAll(JWT)) {
      if (jwtRole(m[0]) !== 'service_role' || seen.has('service_role')) continue;
      seen.add('service_role');
      findings.push({
        check: 'live-site',
        severity: 'critical',
        title: 'Supabase service role key in your site’s JavaScript',
        what: 'This key skips every Row Level Security rule. Anyone who opens your site can read, change and delete everything in your database.',
        fix: ['Rotate it now in Supabase → Project Settings → API Keys.', 'Use only the anon (or publishable) key in the browser.'],
        prompt: `My deployed JavaScript (${src}) contains the Supabase service_role key. Please remove it from all client code, use the anon key in the browser, and move anything that needs elevated access into a server route or edge function that reads SUPABASE_SERVICE_ROLE_KEY from the environment.`,
        path: src,
      });
    }
    const map = /\/\/[#@]\s*sourceMappingURL=([^\s'"]+\.map)\s*$/m.exec(r.text)?.[1];
    if (map && maps < 2 && !findings.some((f) => /source code/.test(f.title))) {
      maps++;
      const mr = await fetchIt(new URL(map, src).href);
      if (mr && mr.status === 200 && /"sourcesContent"\s*:\s*\[\s*"/.test(mr.text.slice(0, 2_000_000))) {
        findings.push({
          check: 'live-site',
          severity: 'low',
          title: 'Your original source code is public',
          what: 'Source maps are deployed with the site, so anyone can read your original code with comments. Not a hole by itself, but it makes every other mistake easier to find.',
          fix: ['Turn off production source maps (or upload them to your error tracker only).'],
          prompt: `My deployed site serves JavaScript source maps with the full source code (${new URL(map, src).href}). Please turn off public source maps in the production build config (or upload them privately to our error tracker and don't deploy them).`,
          path: new URL(map, src).href,
        });
      }
    }
  }

  // 4. admin pages: we can't know who should see them, so it's a note, not a finding
  for (const path of ['/admin', '/dashboard/admin', '/wp-admin']) {
    const r = await fetchIt(path);
    if (r && r.status === 200 && r.text.trim() !== homeText && /admin/i.test(r.text.slice(0, 20000)) && !/log ?in|sign ?in|password/i.test(r.text.slice(0, 20000))) {
      notes.push({ title: `${path} opens without logging in`, text: `${site}${path} loads without asking anyone to log in. That can be fine if the data and actions behind it check the user on the server. Open it in a private window and see what a stranger gets.` });
      break;
    }
  }

  notes.push({
    title: 'Live site checked',
    text: `${site}: ${ENV_PATHS.length} .env paths, the .git folder${scripts.length ? `, and ${scripts.length} JavaScript file${scripts.length === 1 ? '' : 's'} the home page loads` : ''}. ${requests} ordinary requests, like opening those pages in a browser.`,
  });
  return { site, findings, notes, requests };
}
