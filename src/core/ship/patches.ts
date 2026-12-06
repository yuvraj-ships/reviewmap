/**
 * Fix patches: a ready-made change for the problems that have one safe, mechanical fix.
 * Everything else keeps its AI prompt. A patch is a proposal: it says what it does and what to
 * check, and nothing is written until the person applies it.
 */
import type { Project, ShipFinding } from './types.js';

export interface FileChange {
  path: string;
  /** null for a new file. */
  before: string | null;
  after: string;
}

export interface FixResult {
  changes: FileChange[];
  /** The findings these changes fix. */
  fixed: ShipFinding[];
  /** What to do after applying, like running npm install or pushing the migration. */
  after: string[];
}

interface Ctx {
  project: Project;
  read(path: string): string | null;
  write(path: string, text: string): void;
  /** Add SQL to the one new migration this run writes. */
  sql(dir: string, text: string): void;
  after(note: string): void;
  /** Policies already added this run, as table:action. */
  policies: Set<string>;
}

type Fixer = (f: ShipFinding, c: Ctx) => boolean;

const ticked = (s: string) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
const quoted = (s: string) => /“([^”]+)”/.exec(s)?.[1];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ident = (s: string) => (/^[a-z_][a-z0-9_]*$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`);
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

// ----------------------------------------------------------------------------- .env files

const envFiles: Fixer = (f, c) => {
  if (!/isn’t ignored by git$/.test(f.title)) return false;
  const now = c.read('.gitignore');
  const has = (line: string) => (now ?? '').split(/\r?\n/).some((l) => l.trim() === line);
  const add = ['.env*', '!.env.example'].filter((l) => !has(l));
  if (add.length) {
    const base = now === null ? '' : now.length && !now.endsWith('\n') ? now + '\n' : now;
    c.write('.gitignore', `${base}${base.trim() ? '\n' : ''}# Keys stay on your machine. Commit .env.example with names only.\n${add.join('\n')}\n`);
  }
  return true;
};

// ----------------------------------------------------------------------------- Supabase tables

/** The column that says who owns a row: one that references auth.users, or a uuid user_id / owner_id. */
function ownerColumn(c: Ctx, table: string): string | undefined {
  for (const file of c.project.files) {
    if (!/\.sql$/i.test(file.path)) continue;
    const m = new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?(?:"?public"?\\.)?"?${esc(table)}"?\\s*\\(([\\s\\S]*?)\\)\\s*;`, 'i').exec(file.text);
    if (!m) continue;
    const cols: string[] = [];
    let depth = 0;
    let cur = '';
    for (const ch of m[1]!.replace(/--[^\n]*/g, '')) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        cols.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    cols.push(cur.trim());
    const named = cols.map((col) => ({ name: /^"?(\w+)"?/.exec(col)?.[1]?.toLowerCase() ?? '', col })).filter((x) => x.name && !/^(constraint|primary|unique|foreign|check)$/.test(x.name));
    const ref = named.find((x) => /references\s+auth\.users\b/i.test(x.col));
    if (ref) return ref.name;
    for (const want of ['user_id', 'owner_id', 'author_id', 'created_by']) {
      const hit = named.find((x) => x.name === want && /\buuid\b/i.test(x.col));
      if (hit) return hit.name;
    }
    return undefined;
  }
  return undefined;
}

const ACTION_NAME = { select: 'read', insert: 'add', update: 'change', delete: 'delete' } as const;
type Action = keyof typeof ACTION_NAME;

function ownerPolicies(c: Ctx, table: string, col: string, actions: Action[]): string {
  const me = `(select auth.uid()) = ${ident(col)}`;
  const out: string[] = [];
  for (const a of actions) {
    if (c.policies.has(`${table}:${a}`)) continue;
    c.policies.add(`${table}:${a}`);
    const rule = a === 'insert' ? `with check (${me})` : a === 'update' ? `using (${me}) with check (${me})` : `using (${me})`;
    out.push(`create policy "Users can ${ACTION_NAME[a]} their own rows" on public.${ident(table)}\n  for ${a} to authenticated ${rule};`);
  }
  return out.join('\n');
}

const noRls: Fixer = (f, c) => {
  const m = /^Row Level Security is (?:turned off|not turned on) for “([^”]+)”$/.exec(f.title);
  if (!m || !f.path) return false;
  const table = m[1]!;
  const col = ownerColumn(c, table);
  if (!col) return false;
  c.sql(
    dirOf(f.path),
    `-- “${table}”: turn on Row Level Security, so each logged-in user sees and changes only their own rows (${col}).\n` +
      `-- If some rows must be public, add a separate read policy for them.\n` +
      `alter table public.${ident(table)} enable row level security;\n` +
      ownerPolicies(c, table, col, ['select', 'insert', 'update', 'delete']),
  );
  return true;
};

const openPolicy: Fixer = (f, c) => {
  const m = /^Anyone can (change|insert|update|delete) rows in “([^”]+)”$/.exec(f.title);
  if (!m || !f.path || !f.line) return false;
  const table = m[2]!;
  const col = ownerColumn(c, table);
  const file = c.project.files.find((x) => x.path === f.path);
  if (!col || !file) return false;
  const from = file.text.split('\n').slice(f.line - 1).join('\n');
  const policy = /create\s+policy\s+("[^"]+"|\S+)\s+on\s+/i.exec(from)?.[1];
  if (!policy) return false;
  const all = m[1] === 'change';
  const keepReads = all ? `create policy "Anyone can read ${table.replace(/"/g, '')}" on public.${ident(table)}\n  for select using (true);\n` : '';
  if (all) c.policies.add(`${table}:select`);
  c.sql(
    dirOf(f.path),
    `-- “${table}”: the policy ${policy} let anyone ${all ? 'add, change and delete' : m[1]} rows.\n` +
      (all ? '-- Reads stay public as before; drop that policy too if these rows are private.\n' : '') +
      `drop policy ${policy} on public.${ident(table)};\n` +
      keepReads +
      ownerPolicies(c, table, col, all ? ['insert', 'update', 'delete'] : [m[1] as Action]),
  );
  return true;
};

const view: Fixer = (f, c) => {
  const m = /^The view “([^”]+)” skips Row Level Security$/.exec(f.title);
  if (!m || !f.path) return false;
  const name = ident(m[1]!);
  const mat = /materialized view/.test(f.what);
  c.sql(
    dirOf(f.path),
    mat
      ? `-- “${m[1]}” is a materialized view, which ignores Row Level Security. Only the server can read it now.\nrevoke all on public.${name} from anon, authenticated;`
      : `-- “${m[1]}” now reads its tables as the person asking, so their Row Level Security applies.\nalter view public.${name} set (security_invoker = true);`,
  );
  return true;
};

const definer: Fixer = (f, c) => {
  const m = /^Anyone can call the function “([^”]+)”, and it skips the rules$/.exec(f.title);
  if (!m || !f.path || f.severity !== 'high') return false;
  c.sql(
    dirOf(f.path),
    `-- “${m[1]}” runs with full rights. Only the server (service role) and triggers can call it now.\n` +
      `-- If your app calls it with supabase.rpc() from the browser, don't apply this; make it check auth.uid() instead.\n` +
      `revoke execute on function public.${ident(m[1]!)} from public, anon, authenticated;`,
  );
  return true;
};

// ----------------------------------------------------------------------------- package.json

const NEXT_FIXED: Record<string, string> = { '15': '15.2.3', '14': '14.2.25', '13': '13.5.9', '12': '12.3.5' };

function setDep(text: string, name: string, to: (spec: string) => string | undefined, rename?: string): string | undefined {
  let changed = false;
  const out = text.replace(new RegExp(`("${esc(name)}"\\s*:\\s*")([^"]*)(")`, 'g'), (all, a: string, spec: string, b: string) => {
    const next = to(spec);
    if (next === undefined) return all;
    changed = true;
    return rename ? `"${rename}"${a.slice(name.length + 2)}${next}${b}` : `${a}${next}${b}`;
  });
  return changed ? out : undefined;
}

const nextjs: Fixer = (f, c) => {
  if (!f.path || f.check !== 'nextjs') return false;
  const text = c.read(f.path);
  if (text === null) return false;
  const bump = (spec: string) => {
    const v = /(\d+)\.\d+\.\d+/.exec(spec);
    const fixed = v && NEXT_FIXED[v[1]!];
    return fixed ? `${/^[\^~]/.exec(spec.trim())?.[0] ?? ''}${fixed}` : undefined;
  };
  let out = setDep(text, 'next', bump);
  if (!out) return false;
  out = setDep(out, 'eslint-config-next', bump) ?? out;
  c.write(f.path, out);
  c.after('Run npm install, then build and click through the app once.');
  return true;
};

const IMPORT = (name: string) => new RegExp(`(from\\s+|require\\(\\s*|import\\(\\s*|import\\s+)(['"])${esc(name)}(/[^'"]*)?\\2`, 'g');

const misspelled: Fixer = (f, c) => {
  if (f.check !== 'packages' || !f.path || !/ looks like a misspelling of /.test(f.title)) return false;
  const [bad, good] = ticked(f.title);
  if (!bad || !good) return false;
  const text = c.read(f.path);
  if (text === null) return false;
  let out: string | undefined;
  if (/package\.json$/.test(f.path)) out = setDep(text, bad, (s) => s, good);
  else if (/requirements[\w.-]*\.txt$/.test(f.path)) {
    const re = new RegExp(`^(\\s*)${esc(bad)}(?=\\s*([<>=!~;\\[]|$))`, 'gim');
    out = re.test(text) ? text.replace(re, `$1${good}`) : undefined;
  }
  if (!out) return false;
  c.write(f.path, out);
  if (/package\.json$/.test(f.path)) {
    for (const file of c.project.files) {
      if (!/\.(m?[jt]sx?|c[jt]s|vue|svelte|astro)$/.test(file.path)) continue;
      const now = c.read(file.path) ?? '';
      const next = now.replace(IMPORT(bad), (_, a: string, q: string, sub = '') => `${a}${q}${good}${sub}${q}`);
      if (next !== now) c.write(file.path, next);
    }
    c.after('Run npm install, so the misspelled package is removed and the real one is installed.');
  } else c.after('Reinstall your Python packages, so the misspelled one is removed.');
  return true;
};

const FIXERS: Fixer[] = [envFiles, noRls, openPolicy, view, definer, nextjs, misspelled];

/** Builds the changes that fix as many of these findings as can be fixed safely. */
export function fixFindings(project: Project, findings: ShipFinding[], now = new Date()): FixResult {
  const files = new Map<string, string | null>();
  const original = new Map<string, string | null>();
  const sql = new Map<string, string[]>();
  const after: string[] = [];
  const read = (path: string) => (files.has(path) ? files.get(path)! : (project.files.find((x) => x.path === path)?.text ?? null));
  const c: Ctx = {
    project,
    read,
    write(path, text) {
      if (!original.has(path)) original.set(path, read(path));
      files.set(path, text);
    },
    sql(dir, text) {
      sql.set(dir, [...(sql.get(dir) ?? []), text]);
    },
    after(note) {
      if (!after.includes(note)) after.push(note);
    },
    policies: new Set(),
  };
  const fixed: ShipFinding[] = [];
  for (const f of findings) {
    const fixer = FIXERS.find((x) => {
      const snapshot = { files: new Map(files), sql: new Map([...sql].map(([k, v]) => [k, [...v]])), policies: new Set(c.policies) };
      if (x(f, c)) return true;
      files.clear();
      for (const [k, v] of snapshot.files) files.set(k, v);
      sql.clear();
      for (const [k, v] of snapshot.sql) sql.set(k, v);
      c.policies.clear();
      for (const p of snapshot.policies) c.policies.add(p);
      return false;
    });
    if (fixer) fixed.push(f);
  }
  const changes: FileChange[] = [];
  for (const [path, text] of files) {
    const before = original.get(path) ?? null;
    if (text !== null && text !== before) changes.push({ path, before, after: text });
  }
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, 14);
  for (const [dir, parts] of sql) {
    const path = `${dir ? dir + '/' : ''}${stamp}_reviewmap_fixes.sql`;
    changes.push({ path, before: null, after: `-- Fixes from the Review Map launch check. Read each one before you push it.\n\n${parts.join('\n\n')}\n` });
  }
  if (sql.size) after.push('Push the new migration (supabase db push, or paste it into the Supabase SQL editor), then try the app logged in and logged out.');
  return { changes, fixed, after };
}

/** Whether this finding has a ready-made fix. */
export const canFix = (project: Project, f: ShipFinding) => fixFindings(project, [f]).fixed.length > 0;

// ----------------------------------------------------------------------------- unified diff

function splitLines(s: string): string[] {
  if (!s) return [];
  const lines = s.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function hunk(before: string, after: string): string {
  const a = splitLines(before);
  const b = splitLines(after);
  const noNlA = before.length > 0 && !before.endsWith('\n');
  const noNlB = after.length > 0 && !after.endsWith('\n');
  // When only one side ends without a newline, the last lines differ even if their text matches.
  const sameEnd = noNlA === noNlB;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start] && (sameEnd || (start < a.length - 1 && start < b.length - 1))) start++;
  let endA = a.length;
  let endB = b.length;
  while (sameEnd && endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const CTX = 3;
  const from = Math.max(0, start - CTX);
  const toA = Math.min(a.length, endA + CTX);
  const toB = Math.min(b.length, endB + CTX);
  const out: string[] = [];
  const line = (sign: string, text: string, i: number, arr: string[], noNl: boolean) => {
    out.push(sign + text);
    if (noNl && i === arr.length - 1) out.push('\\ No newline at end of file');
  };
  for (let i = from; i < start; i++) line(' ', a[i]!, i, a, noNlA && noNlB);
  for (let i = start; i < endA; i++) line('-', a[i]!, i, a, noNlA);
  for (let i = start; i < endB; i++) line('+', b[i]!, i, b, noNlB);
  for (let i = endA; i < toA; i++) line(' ', a[i]!, i, a, noNlA && noNlB);
  const range = (s: number, n: number) => (n === 0 ? `${s},0` : `${s + 1},${n}`);
  return `@@ -${range(from, toA - from)} +${range(from, toB - from)} @@\n${out.join('\n')}\n`;
}

/** A patch that git apply understands. */
export function unifiedDiff(changes: FileChange[]): string {
  return changes
    .map((ch) =>
      ch.before === null
        ? `diff --git a/${ch.path} b/${ch.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${ch.path}\n${hunk('', ch.after)}`
        : `diff --git a/${ch.path} b/${ch.path}\n--- a/${ch.path}\n+++ b/${ch.path}\n${hunk(ch.before, ch.after)}`,
    )
    .join('');
}
