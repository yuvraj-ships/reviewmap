/**
 * Two more launch checks: made-up packages (the ones AI tools invent, which attackers then
 * register) and surprise bills (code that quietly makes thousands of paid requests).
 */
import { declaredDeps, importsOf, lookalike, POPULAR_NPM, registryConcern, type Dep, type RegistryInfo } from '../packages.js';
import type { Check, Ctx, Scanned } from './checks.js';
import type { ShipFinding, ShipSeverity } from './types.js';

const code = (p: string) => `\`${p}\``;
const at = (p: string, line?: number) => `${code(p)}${line ? ` (line ${line})` : ''}`;
const JS = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro)$/;

// ----------------------------------------------------------------------------- made-up packages

function aliasPrefixes(c: Ctx): string[] {
  const out: string[] = [];
  for (const f of c.files) {
    if (!/(^|\/)(tsconfig|jsconfig)[\w.-]*\.json$/.test(f.path)) continue;
    for (const m of f.text.matchAll(/"([^"*]+)\*?"\s*:\s*\[/g)) out.push(m[1]!.replace(/\/$/, ''));
  }
  for (const f of c.files) {
    if (!/(^|\/)(vite|vitest|webpack|svelte|astro|nuxt)\.config\.[cm]?[jt]s$/.test(f.path)) continue;
    for (const m of f.text.matchAll(/["']([@~#$][\w/-]*)["']\s*:/g)) out.push(m[1]!);
  }
  return out;
}

export const packages: Check = {
  id: 'packages',
  name: 'Made-up and misspelled packages',
  passed: 'Every package is declared, and none looks like a misspelling of a popular one.',
  applies: (c) => c.files.some((f) => /(^|\/)(package\.json|requirements[\w.-]*\.txt|pyproject\.toml)$/.test(f.path)),
  run(c) {
    const out: ShipFinding[] = [];
    const deps = declaredDeps(c.files);
    for (const d of deps) {
      const like = lookalike(d.name, d.eco);
      if (like)
        out.push({
          check: 'packages', severity: 'high', path: d.path, line: d.line, excerpt: `${d.name}${d.spec ? ` ${d.spec}` : ''}`,
          title: `${code(d.name)} looks like a misspelling of ${code(like)}`,
          what: `Attackers register misspelled names of popular packages and put malware in them. AI tools also invent names like this. If you meant ${code(like)}, this one could be someone else’s code running on your machine and your server.`,
          fix: [`Check on ${d.eco === 'npm' ? 'npmjs.com' : 'pypi.org'} that ${code(d.name)} is really the package you want.`, `If you meant ${code(like)}, uninstall ${code(d.name)} and install ${code(like)}.`, 'If it was ever installed by mistake, rotate the keys on that machine.'],
          prompt: `In ${at(d.path, d.line)} the dependency "${d.name}" looks like a misspelling of the popular package "${like}". Check whether "${d.name}" is the intended package. If not, replace it with "${like}" everywhere it is imported, reinstall, and make sure the app still builds.`,
        });
      if (d.spec && /^(https?:|git\+|git:|github:|gitlab:|bitbucket:)|^[\w-]+\/[\w.-]+(#.*)?$/.test(d.spec))
        out.push({
          check: 'packages', severity: 'medium', path: d.path, line: d.line, excerpt: `${d.name}: ${d.spec}`,
          title: `${code(d.name)} is installed straight from a URL`,
          what: 'This package skips the registry and comes from a Git repo or a link. Whoever controls that link can change the code you install, at any time, with no version history.',
          fix: ['Use the published package from the registry if there is one.', 'Otherwise pin it to an exact commit hash.'],
          prompt: `In ${at(d.path, d.line)} the dependency "${d.name}" is installed from "${d.spec}" instead of the registry. Replace it with the published registry version if one exists; otherwise pin it to an exact commit.`,
        });
    }

    // Imports of packages that aren't declared anywhere: often a name an AI made up.
    const npmDeclared = new Set(deps.filter((d) => d.eco === 'npm').map((d) => d.name));
    const hasPkgJson = c.files.some((f) => /(^|\/)package\.json$/.test(f.path));
    if (hasPkgJson) {
      for (const f of c.files) if (/(^|\/)package\.json$/.test(f.path)) {
        try {
          const n = (JSON.parse(f.text) as { name?: string }).name;
          if (n) npmDeclared.add(n);
        } catch {
          /* not JSON */
        }
      }
      const aliases = aliasPrefixes(c);
      const seen = new Set<string>();
      for (const f of c.files) {
        if (!JS.test(f.path) || f.docs || f.test || /(^|\/)(dist|build|out|public|static|vendor)\//.test(f.path)) continue;
        for (const imp of importsOf(f.text)) {
          if (npmDeclared.has(imp.name) || seen.has(imp.name)) continue;
          if (npmDeclared.has(`@types/${imp.name}`) || aliases.some((a) => a && (imp.name === a || imp.name.startsWith(a + '/')))) continue;
          // Things a framework provides without a dependency of their own.
          if (/^(react|react-dom|next|vue|svelte|solid-js|astro)\/?/.test(imp.name) && npmDeclared.has(imp.name.split('/')[0]!)) continue;
          if (/^(vitest|vite|@vitejs|expo-|@expo\/|react-native-)/.test(imp.name) && [...npmDeclared].some((d) => d === 'expo' || d === 'vite' || d === 'vitest')) continue;
          seen.add(imp.name);
          const like = lookalike(imp.name, 'npm');
          if (POPULAR_NPM.has(imp.name)) {
            out.push({
              check: 'packages', severity: 'low', path: f.path, line: imp.line, excerpt: f.lines[imp.line - 1]?.trim().slice(0, 140),
              title: `Imports ${code(imp.name)}, which isn’t in package.json`,
              what: `${code(imp.name)} is a well-known package, so it’s probably just missing from package.json. The app works on your machine and breaks on a fresh install or in your host’s build.`,
              fix: [`Run npm install ${imp.name} so it’s saved in package.json.`],
              prompt: `${at(f.path, imp.line)} imports "${imp.name}" but it is not in package.json. Add it as a dependency with the version currently in use.`,
            });
            continue;
          }
          out.push({
            check: 'packages', severity: like ? 'high' : 'medium', path: f.path, line: imp.line, excerpt: f.lines[imp.line - 1]?.trim().slice(0, 140),
            title: like ? `Imports ${code(imp.name)}, a lookalike of ${code(like)}` : `Imports ${code(imp.name)}, which isn’t installed`,
            what: `${code(imp.name)} isn’t in any package.json. AI tools sometimes invent package names, and attackers register those names with malware inside, waiting for someone to run npm install.${like ? ` It is also one letter away from the popular ${code(like)}.` : ''}`,
            fix: [`Search for ${code(imp.name)} on npmjs.com before installing it. Check it has real downloads and a real author.`, like ? `If you meant ${code(like)}, change the import.` : 'If it’s the wrong name, change the import to the package you meant.', 'If it’s right, add it to package.json so it’s tracked.'],
            prompt: `${at(f.path, imp.line)} imports "${imp.name}", which is not in package.json. Check whether this package really exists and is the right one${like ? ` (it looks like a misspelling of "${like}")` : ''}. If it is a made-up or wrong name, replace the import with a real, well-known package or with our own code. If it is correct, add it to package.json.`,
          });
          if (seen.size > 25) break;
        }
      }
    }
    return out;
  },
};

/** Turn registry answers into findings (called after the offline checks, when online lookups are allowed). */
export function registryFindings(deps: Dep[], infos: Map<string, RegistryInfo>, now = Date.now()): ShipFinding[] {
  const out: ShipFinding[] = [];
  const done = new Set<string>();
  for (const d of deps) {
    const key = `${d.eco}:${d.name}`;
    if (done.has(key)) continue;
    done.add(key);
    const info = infos.get(key);
    const concern = info && registryConcern(info, now);
    if (!concern) continue;
    const site = d.eco === 'npm' ? `https://www.npmjs.com/package/${d.name}` : `https://pypi.org/project/${d.name}/`;
    const sev: ShipSeverity = concern.level === 'missing' ? 'critical' : concern.level === 'new' ? 'high' : concern.level === 'unpopular' ? 'medium' : 'low';
    out.push({
      check: 'packages', severity: sev, path: d.path || undefined, line: d.line, excerpt: d.name,
      title:
        concern.level === 'missing' ? `${code(d.name)} doesn’t exist` : concern.level === 'new' ? `${code(d.name)} is brand new` : concern.level === 'unpopular' ? `Almost nobody uses ${code(d.name)}` : `${code(d.name)} is deprecated`,
      what:
        concern.level === 'missing'
          ? `There is no package called ${code(d.name)} on ${d.eco === 'npm' ? 'npm' : 'PyPI'}. It was probably made up by an AI. Right now installing it just fails, but anyone can register that name tomorrow and put malware in it.`
          : concern.level === 'new'
            ? `${code(d.name)} ${concern.text}. Made-up package names get registered by attackers soon after AI tools start suggesting them. Make sure this is really the package you want.`
            : concern.level === 'unpopular'
              ? `${code(d.name)} ${concern.text}. That can be fine for a niche tool, but it’s also what a fake or hijacked package looks like.`
              : `${code(d.name)} ${concern.text}, so it won’t get security fixes.`,
      fix:
        concern.level === 'deprecated'
          ? ['Check the deprecation message on its page for the replacement.', 'Switch to the replacement when you can.']
          : [`Look at ${site}: who publishes it, when, and does the code match what you expect?`, 'If you didn’t mean to use it, remove it and use a well-known package instead.', concern.level === 'missing' ? 'Remove it from your dependencies and imports, or replace it with a real package.' : 'If you’re unsure, don’t install it until you’ve read its code.'],
      prompt:
        concern.level === 'missing'
          ? `The package "${d.name}" (${d.eco}) is used in this project but does not exist on the registry. It was probably invented. Remove it, and replace whatever it was meant to do with a real, well-known package or our own code. Don't install anything with that name.`
          : `The package "${d.name}" (${d.eco}) ${concern.text}. Check whether it is really needed and trustworthy; if a well-known package does the same job, switch to that.`,
    });
  }
  return out;
}

// ----------------------------------------------------------------------------- surprise bills

const NETWORK = /\bfetch\s*\(|\baxios\b|\.from\(\s*['"`]|\bgetDocs?\s*\(|\bonSnapshot\s*\(|\.functions\.invoke\(|\bopenai\b|\banthropic\b|\bgenerateText\s*\(|\/api\/|\.(get|post|put)\s*\(\s*['"`]https?:/;

/** The text from an opening bracket to its match, ignoring brackets inside strings. */
function balanced(text: string, open: number): string {
  let depth = 0;
  let q = '';
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '\\') i++;
      else if (ch === q) q = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') q = ch;
    else if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return text.slice(open);
}

/** Split a call's arguments at top-level commas. */
function args(call: string): string[] {
  const inner = call.slice(1, -1);
  const out: string[] = [];
  let depth = 0;
  let q = '';
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    cur += ch;
    if (q) {
      if (ch === '\\') cur += inner[++i] ?? '';
      else if (ch === q) q = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') q = ch;
    else if ('({['.includes(ch)) depth++;
    else if (')}]'.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) {
      out.push(cur.slice(0, -1).trim());
      cur = '';
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

export const bills: Check = {
  id: 'bills',
  name: 'Surprise bills',
  passed: 'No request loops, runaway triggers or open image proxies that bill you per use.',
  run(c) {
    const out: ShipFinding[] = [];
    const push = (f: Scanned, line: number, sev: ShipSeverity, title: string, what: string, fix: string[], prompt: string) =>
      out.push({ check: 'bills', severity: sev, path: f.path, line, excerpt: f.lines[line - 1]?.trim().slice(0, 140), title, what, fix, prompt });

    for (const f of c.files) {
      if (f.test || f.docs) continue;
      const t = f.text;

      if (JS.test(f.path)) {
        // useEffect with no dependency list runs after every render: with a request inside, that's a request storm.
        for (const m of t.matchAll(/\buseEffect\s*\(/g)) {
          const call = balanced(t, m.index! + m[0].length - 1);
          const a = args(call);
          if (a.length === 1 && NETWORK.test(a[0]!)) {
            const line = lineAt(t, m.index!);
            push(f, line, 'high', 'A request runs on every render',
              'This useEffect has no dependency list, so it runs after every render. It makes a request, and if the result updates state, that causes another render and another request, many times a second, for every visitor. On a database or AI API that bills per call, that adds up fast.',
              ['Add a dependency list as the second argument: [] to run once, or the values it really depends on.', 'Better: use a data library (React Query, SWR) that caches requests.'],
              `In ${at(f.path, line)} a useEffect that makes a network or database request has no dependency array, so it runs on every render and can loop. Add the correct dependency array (usually [] or the ids it uses) and make sure it can't trigger itself.`);
          }
        }
        // Polling fast.
        for (const m of t.matchAll(/\bsetInterval\s*\(/g)) {
          const a = args(balanced(t, m.index! + m[0].length - 1));
          const ms = Number(a[a.length - 1]?.replace(/_/g, ''));
          if (a.length >= 2 && ms > 0 && ms < 10_000 && NETWORK.test(a[0]!)) {
            const line = lineAt(t, m.index!);
            push(f, line, ms < 3000 ? 'high' : 'medium', `Polls a server every ${ms < 1000 ? `${ms} ms` : `${ms / 1000} seconds`}`,
              `Every open tab makes a request every ${ms < 1000 ? `${ms} ms` : `${ms / 1000} seconds`}, even when nothing changed and nobody is looking. 100 open tabs at this rate is ${Math.round((100 * 86_400_000) / ms).toLocaleString('en-US')} requests a day.`,
              ['Poll much less often (30 seconds or more), and stop when the tab is hidden.', 'Or use realtime updates (websockets, Supabase Realtime) instead of polling.'],
              `${at(f.path, line)} polls with setInterval every ${ms} ms. Slow it down to at least 30 seconds, pause it while document.hidden is true, and clear the interval when the component unmounts.`);
          }
        }
        for (const m of t.matchAll(/\brefetchInterval\s*:\s*(\d[\d_]*)/g)) {
          const ms = Number(m[1]!.replace(/_/g, ''));
          if (ms > 0 && ms < 5000) {
            const line = lineAt(t, m.index!);
            push(f, line, 'medium', `Refetches every ${ms / 1000} seconds`, `Every open tab asks the server for this data every ${ms / 1000} seconds, even when it hasn’t changed.`, ['Raise refetchInterval to 30 seconds or more, or refetch only when the user acts.'], `${at(f.path, line)} sets refetchInterval to ${ms} ms. Raise it to at least 30000 and set refetchIntervalInBackground to false.`);
          }
        }
        // Reading a whole Firestore collection from the browser.
        if (f.side === 'client')
          for (const m of t.matchAll(/getDocs\s*\(\s*collection\s*\([^)]*\)\s*\)|\.collection\(\s*['"`][\w-]+['"`]\s*\)\s*\.get\(\s*\)/g)) {
            const line = lineAt(t, m.index!);
            push(f, line, 'medium', 'Reads a whole collection on every visit',
              'This downloads every document in the collection, for every visitor, every time. Firestore bills per document read, so the cost grows with both your traffic and your data.',
              ['Add a query with limit() and only fetch what the page shows.', 'Cache results, or paginate.'],
              `${at(f.path, line)} reads an entire Firestore collection from the browser. Change it to a query with where() and limit() that fetches only what the page displays, with pagination.`);
          }
        // Cloud Function triggers that write to what triggered them.
        const trig = /onDocument(Written|Updated|Created)\s*\(\s*['"`]([\w-]+)\/|\.document\(\s*['"`]([\w-]+)\/[^'"`]*['"`]\s*\)\s*\.on(Write|Update|Create)\b/.exec(t);
        if (trig) {
          const coll = trig[2] ?? trig[3]!;
          const kind = (trig[1] ?? trig[4]!).replace('Written', 'Write').replace('Updated', 'Update').replace('Created', 'Create');
          const writesSame = new RegExp(`collection\\(\\s*(\\w+,\\s*)?['"\`]${coll}['"\`]\\s*\\)[\\s\\S]{0,200}?\\.(set|update|add)\\(|(setDoc|updateDoc|addDoc)\\s*\\([^)]*['"\`]${coll}['"\`]|\\b(change\\.after|snap|event\\.data(\\.after)?)\\.ref\\.(set|update)\\(`).test(t);
          if (writesSame && kind !== 'Create') {
            const line = lineAt(t, trig.index);
            push(f, line, 'high', 'A database trigger can set itself off forever',
              `This function runs when a document in “${coll}” changes, and it writes to that same collection. Each write triggers it again, which can run millions of times overnight. This is one of the most common causes of huge Firebase bills.`,
              ['Only write when something actually needs to change (compare before and after, and return early if nothing did).', 'Or write the result to a different collection or field that doesn’t trigger the function.', 'Set a budget alert in Google Cloud.'],
              `In ${at(f.path, line)} a Firestore ${kind} trigger on "${coll}" writes back to "${coll}", which can retrigger it in a loop. Add a guard that returns early when the fields it writes are already set (compare change.before and change.after), or write to a different collection.`);
          }
        }
        if (/onObjectFinalized\s*\(|storage\s*\.object\(\)\s*\.onFinalize\s*\(/.test(t) && /\.(save|upload|createWriteStream)\s*\(/.test(t)) {
          const guarded = /startsWith\(|includes\(\s*['"`](thumb|resized|processed)|metadata\.\w+\s*===|contentType/.test(t);
          const line = lineAt(t, t.search(/onObjectFinalized|onFinalize/));
          push(f, line, guarded ? 'medium' : 'high', 'A storage trigger uploads to the bucket that triggers it',
            'This runs when a file is uploaded, and it uploads a file to the same bucket. Unless it carefully skips its own output, each upload triggers the next one, forever.',
            ['Write the output to a different bucket or folder.', 'At the top of the function, return early for files it created itself (by name prefix or metadata).'],
            `In ${at(f.path, line)} a Cloud Storage onFinalize trigger also uploads files to the same bucket. Make sure it returns early for its own output (check a name prefix or custom metadata), or write to a separate bucket.`);
        }
        // next/image will optimise images from any website, billed to you.
        if (/(^|\/)next\.config\.[cm]?[jt]s$/.test(f.path)) {
          const m = /hostname\s*:\s*['"`]\*{1,2}['"`]|domains\s*:\s*\[\s*['"`]\*/.exec(t);
          if (m) {
            const line = lineAt(t, m.index);
            push(f, line, 'medium', 'Your image optimiser accepts images from any website',
              'With a wildcard hostname, anyone can use your site to resize images from anywhere on the internet. Vercel bills image optimisation per image.',
              ['List only the hosts you really load images from in images.remotePatterns.'],
              `In ${at(f.path, line)} next.config allows images from any hostname. Replace the wildcard in images.remotePatterns with the exact hosts the app uses.`);
          }
        }
      }

      // Scheduled jobs every minute.
      if (/(^|\/)(vercel\.json|netlify\.toml|\.github\/workflows\/[^/]+\.ya?ml|wrangler\.toml|serverless\.ya?ml)$/.test(f.path)) {
        const m = /(?:schedule|cron)["']?\s*[:=]\s*\[?\s*["']((\*|\*\/[1-4])\s+\*\s+\*\s+\*\s+\*)["']/.exec(t);
        if (m) {
          const line = lineAt(t, m.index);
          push(f, line, /\.github\/workflows/.test(f.path) ? 'low' : 'medium', 'A scheduled job runs every minute',
            `“${m[1]}” runs ${m[2] === '*' ? '1,440' : Math.round(1440 / Number(m[2]!.slice(2))).toLocaleString('en-US')} times a day. If it calls a paid API or a database, that’s a steady bill even with no users.`,
            ['Run it as rarely as the job really needs (hourly or daily is usually enough).'],
            `In ${at(f.path, line)} a cron job is scheduled as "${m[1]}". Change it to the least frequent schedule that still works for its purpose.`);
        }
      }
    }
    return out.slice(0, 20);
  },
};
