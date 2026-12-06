import { describe, expect, it } from 'vitest';
import { fixFindings, runShip, unifiedDiff, type Project, type ProjectFile } from '../src/core/ship/index.js';
import { vibeApp } from '../src/samples/vibeapp.js';

const NOW = new Date('2026-12-06T09:30:00Z');
const MIGRATION = 'supabase/migrations/20261206093000_reviewmap_fixes.sql';
const app = (files: ProjectFile[], deps: Record<string, string> = { next: '16.0.0', '@supabase/supabase-js': '2' }): Project => ({
  name: 't',
  files: [{ path: 'package.json', text: JSON.stringify({ dependencies: deps }, null, 2) + '\n' }, ...files],
  gitKnown: false,
  source: 'folder',
});
const fix = (p: Project) => {
  const r = runShip(p);
  return { r, ...fixFindings(p, r.findings, NOW) };
};
const fileOf = (changes: { path: string; after: string }[], path: string) => changes.find((c) => c.path === path)?.after;

describe('the example app', () => {
  const { r, changes, fixed, after } = fix(vibeApp());
  const sql = fileOf(changes, MIGRATION)!;

  it('fixes the database, the view and the misspelled package', () => {
    expect(fixed.map((f) => f.title)).toEqual(
      expect.arrayContaining([
        'Row Level Security is not turned on for “profiles”',
        'Anyone can change rows in “recipes”',
        'The view “recipe_counts” skips Row Level Security',
        '`axois` looks like a misspelling of `axios`',
      ]),
    );
    expect(fixed.length).toBeLessThan(r.findings.length);
  });

  it('writes one migration with owner policies', () => {
    expect(sql).toContain('alter table public.profiles enable row level security;');
    expect(sql).toContain('create policy "Users can read their own rows" on public.profiles\n  for select to authenticated using ((select auth.uid()) = id);');
    expect(sql).toContain('drop policy "Anyone can do anything" on public.recipes;');
    expect(sql).toContain('for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);');
    expect(sql).toContain('alter view public.recipe_counts set (security_invoker = true);');
    expect(sql).not.toContain('Users can read their own rows" on public.recipes');
  });

  it('renames the package and says what to do next', () => {
    expect(fileOf(changes, 'package.json')).toContain('"axios": "^1.7.2"');
    expect(after.join(' ')).toMatch(/npm install/);
    expect(after.join(' ')).toMatch(/supabase db push/);
  });

  it('after the fix, the check agrees and has nothing more to patch', () => {
    const p = vibeApp();
    const files = new Map(p.files.map((f) => [f.path, f]));
    for (const c of changes) files.set(c.path, { path: c.path, text: c.after });
    const again = runShip({ ...p, files: [...files.values()] });
    const titles = again.findings.map((f) => f.title);
    for (const f of fixed) expect(titles).not.toContain(f.title);
    expect(fixFindings({ ...p, files: [...files.values()] }, again.findings, NOW).changes).toEqual([]);
  });

  it('makes a patch git can apply', () => {
    const patch = unifiedDiff(changes);
    expect(patch).toContain('diff --git a/package.json b/package.json');
    expect(patch).toContain('-    "axois": "^1.7.2"\n+    "axios": "^1.7.2"');
    expect(patch).toContain(`new file mode 100644\n--- /dev/null\n+++ b/${MIGRATION}\n@@ -0,0 +1,`);
  });
});

describe('each fix', () => {
  it('.env files: adds the lines to .gitignore', () => {
    const p = app([{ path: '.env', text: 'OPENAI_API_KEY=abc\n' }, { path: '.gitignore', text: 'node_modules' }], {});
    const { changes } = fix(p);
    expect(fileOf(changes, '.gitignore')).toBe('node_modules\n\n# Keys stay on your machine. Commit .env.example with names only.\n.env*\n!.env.example\n');
    expect(unifiedDiff(changes)).toContain('-node_modules\n\\ No newline at end of file\n+node_modules\n+\n');
  });

  it('Row Level Security: no patch when it can’t tell who owns a row', () => {
    const p = app([{ path: 'supabase/migrations/001.sql', text: 'create table public.posts (\n  id bigint primary key,\n  title text\n);\n' }]);
    const { r, fixed } = fix(p);
    expect(r.findings.some((f) => f.title === 'Row Level Security is not turned on for “posts”')).toBe(true);
    expect(fixed).toEqual([]);
  });

  it('security definer functions: revokes execute', () => {
    const p = app([{ path: 'supabase/migrations/001.sql', text: 'create function public.give_credits(n int) returns void language plpgsql security definer as $$\nbegin\n  update profiles set credits = credits + n;\nend;\n$$;\n' }]);
    expect(fileOf(fix(p).changes, MIGRATION)).toContain('revoke execute on function public.give_credits from public, anon, authenticated;');
  });

  it('Next.js: moves to the fixed version of the same major', () => {
    const mw: ProjectFile = { path: 'middleware.ts', text: "export function middleware(req) {\n  if (!req.cookies.get('session')) return NextResponse.redirect(new URL('/login', req.url));\n}\n" };
    const p = app([mw], { next: '^14.1.0', 'eslint-config-next': '14.1.0' });
    const pkg = fileOf(fix(p).changes, 'package.json')!;
    expect(JSON.parse(pkg).dependencies).toEqual({ next: '^14.2.25', 'eslint-config-next': '14.2.25' });
  });

  it('misspelled packages: renames imports too', () => {
    const p = app([{ path: 'lib/http.ts', text: "import axios from 'axois';\nconst x = require(\"axois/lib\");\n" }], { axois: '1.7.2' });
    expect(fileOf(fix(p).changes, 'lib/http.ts')).toBe("import axios from 'axios';\nconst x = require(\"axios/lib\");\n");
  });

  it('leaves problems without a safe fix alone', () => {
    const p = app([{ path: 'app/api/x/route.ts', text: "if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return;\n" }], {});
    const { r, changes, fixed } = fix(p);
    expect(r.findings.length).toBeGreaterThan(0);
    expect(fixed).toEqual([]);
    expect(changes).toEqual([]);
  });
});
