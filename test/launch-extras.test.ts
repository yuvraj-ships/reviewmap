import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runShip, type Project, type ProjectFile } from '../src/core/ship/index.js';
import { checkReadiness, readyPrompt } from '../src/core/ship/ready.js';
import { formatShipSarif } from '../src/node/ship-sarif.js';
import { installPrecommit, precommitFindings, stagedProject, uninstallPrecommit } from '../src/node/precommit.js';
import { vibeApp } from '../src/samples/vibeapp.js';

// Key-shaped test values are assembled at runtime so no literal key sits in the repo.
const rnd = (n: number, seed = 5) => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = seed;
  return Array.from({ length: n }, () => abc[(s = (s * 48271) % 2147483647) % abc.length]).join('');
};
const project = (files: ProjectFile[]): Project => ({ name: 't', files, gitKnown: false, source: 'folder' });
const pkg = (deps: Record<string, string>) => ({ path: 'package.json', text: JSON.stringify({ dependencies: deps }) });

describe('SARIF for the launch check', () => {
  const r = runShip(vibeApp());
  const sarif = JSON.parse(formatShipSarif(r, '9.9.9'));
  it('is SARIF 2.1.0 with one result per finding', () => {
    expect(sarif.version).toBe('2.1.0');
    const run = sarif.runs[0];
    expect(run.tool.driver.name).toMatch(/Review Map/);
    expect(run.results).toHaveLength(r.findings.length);
  });
  it('gives GitHub a security severity and a stable fingerprint', () => {
    const run = sarif.runs[0];
    const critical = run.results.find((x: any) => x.properties.severity === 'critical');
    expect(critical.level).toBe('error');
    expect(critical.properties['security-severity']).toBe('9.5');
    expect(run.tool.driver.rules.every((rule: any) => rule.properties.tags.includes('security'))).toBe(true);
    expect(run.results.every((x: any) => run.tool.driver.rules[x.ruleIndex].id === x.ruleId)).toBe(true);
    const again = JSON.parse(formatShipSarif(runShip(vibeApp()), '9.9.9')).runs[0];
    expect(again.results.map((x: any) => x.partialFingerprints)).toEqual(run.results.map((x: any) => x.partialFingerprints));
  });
  it('never puts a secret value in the output', () => {
    const text = formatShipSarif(r, '1');
    for (const f of vibeApp().files) for (const m of f.text.matchAll(/(sk_live_|sk-proj-)[\w-]{20,}/g)) expect(text).not.toContain(m[0]);
  });
});

describe('pre-commit hook', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const repo = () => {
    const dir = mkdtempSync(join(tmpdir(), 'rm-pre-'));
    git(dir, 'init', '-q');
    git(dir, 'config', 'user.email', 't@example.com');
    git(dir, 'config', 'user.name', 't');
    return dir;
  };

  it('stops a staged .env and a key in code, and lets a clean commit through', () => {
    const dir = repo();
    try {
      writeFileSync(join(dir, 'app.ts'), 'export const x = 1;\n');
      git(dir, 'add', '.');
      expect(precommitFindings(stagedProject(dir))).toEqual([]);

      writeFileSync(join(dir, '.env'), `STRIPE_SECRET_KEY=${['sk', 'live', rnd(32)].join('_')}\n`);
      writeFileSync(join(dir, 'pay.ts'), `const stripe = new Stripe("${['sk', 'live', rnd(32, 11)].join('_')}");\n`);
      git(dir, 'add', '.');
      const found = precommitFindings(stagedProject(dir));
      expect(found.map((f) => f.check)).toEqual(expect.arrayContaining(['env-files', 'secrets']));
      expect(found.every((f) => f.severity === 'critical' || f.severity === 'high')).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('checks the staged copy, not the file on disk', () => {
    const dir = repo();
    try {
      writeFileSync(join(dir, 'pay.ts'), `const k = "${['sk', 'live', rnd(32, 13)].join('_')}";\n`);
      git(dir, 'add', '.');
      writeFileSync(join(dir, 'pay.ts'), 'const k = process.env.STRIPE_SECRET_KEY;\n');
      expect(precommitFindings(stagedProject(dir)).length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('installs into the hooks folder, keeps an existing hook, and uninstalls cleanly', () => {
    const dir = repo();
    try {
      const first = installPrecommit(dir);
      expect(first.status).toBe('installed');
      expect(readFileSync(first.file, 'utf8')).toMatch(/^#!\/bin\/sh\n[\s\S]*npx -y reviewmap precommit/);
      expect(installPrecommit(dir).status).toBe('already');
      uninstallPrecommit(dir);
      writeFileSync(first.file, '#!/bin/sh\nnpm run lint\n');
      expect(installPrecommit(dir).status).toBe('added');
      const both = readFileSync(first.file, 'utf8');
      expect(both).toContain('npm run lint');
      expect(both).toContain('reviewmap precommit');
      uninstallPrecommit(dir);
      expect(readFileSync(first.file, 'utf8')).toBe('#!/bin/sh\nnpm run lint\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('ready to launch?', () => {
  const freshVite = project([
    pkg({ vite: '^6', react: '^19', '@supabase/supabase-js': '^2', 'react-router-dom': '^7' }),
    { path: 'index.html', text: '<!doctype html><html><head><link rel="icon" type="image/svg+xml" href="/vite.svg" /><title>Vite + React + TS</title></head><body><div id="root"></div></body></html>' },
    { path: 'src/App.tsx', text: 'const url = import.meta.env.VITE_SUPABASE_URL;\nexport default function App() { return <Routes><Route path="/" element={<Home />} /></Routes>; }' },
    { path: 'src/Login.tsx', text: 'export const Login = () => <input type="email" />;' },
  ]);
  const has = (r: ReturnType<typeof checkReadiness>, id: string) => r.items.find((i) => i.id === id)!.status;

  it('flags a fresh Vite app as not ready', () => {
    const r = checkReadiness(freshVite);
    expect(r.kind).toBe('web');
    for (const id of ['title', 'description', 'preview', 'favicon', 'not-found', 'privacy', 'terms', 'errors', 'analytics', 'robots', 'env-example', 'contact']) expect([id, has(r, id)]).toEqual([id, 'fail']);
    expect(r.items.find((i) => i.id === 'title')!.found).toMatch(/Vite \+ React/);
    expect(r.percent).toBeLessThan(25);
    expect(readyPrompt(r)).toMatch(/privacy/i);
  });

  it('gives credit for what is there', () => {
    const r = checkReadiness(
      project([
        pkg({ next: '15', '@sentry/nextjs': '8', '@vercel/analytics': '1', stripe: '17' }),
        { path: 'app/layout.tsx', text: 'export const metadata = { title: "Bake: recipes that work", description: "Recipes tested by home bakers, with exact weights.", openGraph: { images: ["/og.png"] } };' },
        { path: 'app/icon.png', text: '' },
        { path: 'app/not-found.tsx', text: 'export default function NotFound() { return <a href="/">Home</a>; }' },
        { path: 'app/privacy/page.tsx', text: 'Privacy policy' },
        { path: 'app/terms/page.tsx', text: 'Terms of service' },
        { path: 'app/robots.ts', text: 'export default function robots() {}' },
        { path: 'app/api/pay/route.ts', text: 'const s = process.env.STRIPE_SECRET_KEY;' },
        { path: '.env.example', text: 'STRIPE_SECRET_KEY=' },
        { path: 'components/Footer.tsx', text: '<a href="mailto:hi@example.com">Contact</a>' },
      ]),
    );
    expect(r.items.filter((i) => i.status === 'fail').map((i) => i.id)).toEqual([]);
    expect(r.percent).toBe(100);
  });

  it('skips website items for an API', () => {
    const r = checkReadiness(project([{ path: 'requirements.txt', text: 'fastapi\n' }, { path: 'main.py', text: 'import os\nKEY = os.environ["KEY"]\n' }]));
    expect(r.kind).toBe('api');
    expect(has(r, 'title')).toBe('skip');
    expect(has(r, 'errors')).toBe('fail');
    expect(has(r, 'env-example')).toBe('fail');
  });
});

describe('Python apps', () => {
  const find = (files: ProjectFile[]) => runShip(project(files)).findings;
  const titles = (files: ProjectFile[]) => find(files).map((f) => `${f.check}:${f.severity}:${f.title}`);

  it('catches Django settings mistakes', () => {
    const t = titles([
      { path: 'requirements.txt', text: 'django\ndjangorestframework\ndjango-cors-headers\n' },
      { path: 'mysite/settings.py', text: `SECRET_KEY = 'django-insecure-${rnd(40, 17)}'\nDEBUG = True\nALLOWED_HOSTS = ['*']\nCORS_ALLOW_ALL_ORIGINS = True\nCORS_ALLOW_CREDENTIALS = True\nREST_FRAMEWORK = {\n    'DEFAULT_PERMISSION_CLASSES': ['rest_framework.permissions.AllowAny'],\n}\n` },
    ]);
    expect(t).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^python:high:Django SECRET_KEY/),
        expect.stringMatching(/^config:high:Django debug/),
        expect.stringMatching(/^python:medium:Django accepts any host/),
        expect.stringMatching(/^python:high:Any website can make logged-in/),
        expect.stringMatching(/^python:high:Every API view is public/),
      ]),
    );
  });

  it('catches open views and unprotected routes, with the URL', () => {
    const t = titles([
      { path: 'requirements.txt', text: 'flask\nfastapi\n' },
      { path: 'orders/views.py', text: 'from rest_framework import viewsets\nfrom rest_framework.permissions import AllowAny\nclass OrderViewSet(viewsets.ModelViewSet):\n    permission_classes = [AllowAny]\n    queryset = Order.objects.all()\n' },
      { path: 'api/main.py', text: 'from fastapi import FastAPI\napp = FastAPI()\n@app.post("/notes")\nasync def add(note: dict, db = Depends(get_db)):\n    db.add(Note(**note))\n    db.commit()\n' },
    ]);
    expect(t).toEqual(expect.arrayContaining([expect.stringMatching(/^python:high:A view that changes data is open/), expect.stringMatching(/^api-auth:high:API route with no login check: \/notes/)]));
  });

  it('leaves AllowAny alone on a read-only view next to a protected one', () => {
    const t = titles([{ path: 'shop/views.py', text: 'class ProductViewSet(viewsets.ReadOnlyModelViewSet):\n    permission_classes = [AllowAny]\n\nclass OrderViewSet(viewsets.ModelViewSet):\n    permission_classes = [IsAuthenticated]\n' }]);
    expect(t.filter((x) => /AllowAny/.test(x))).toEqual([]);
  });

  it('does not flag a FastAPI route that requires a user', () => {
    const t = titles([{ path: 'api/main.py', text: '@app.post("/notes")\nasync def add(note: NoteIn, user = Depends(get_current_active_user), db = Depends(get_db)):\n    db.add(Note(owner=user.id, text=note.text))\n    db.commit()\n' }]);
    expect(t.filter((x) => x.startsWith('api-auth'))).toEqual([]);
  });

  it('catches the ways to run code from a request', () => {
    const t = titles([
      {
        path: 'app.py',
        text: [
          'from flask import Flask, request, render_template_string, send_file',
          'import pickle, subprocess, yaml',
          `app.secret_key = "${rnd(24, 23)}"`,
          '@app.route("/calc")',
          'def calc():',
          '    return str(eval(request.args["q"]))',
          '@app.route("/load", methods=["POST"])',
          'def load():',
          '    return pickle.loads(request.data)',
          '@app.route("/ping")',
          'def ping():',
          '    return subprocess.check_output(f"ping -c 1 {request.args[\'h\']}", shell=True)',
          '@app.route("/hi")',
          'def hi():',
          '    return render_template_string(f"Hello {request.args[\'name\']}")',
          '@app.route("/file")',
          'def file():',
          '    return send_file(request.args["path"])',
          'cfg = yaml.load(open("c.yml"))',
        ].join('\n'),
      },
    ]);
    for (const re of [/^python:critical:Runs code sent by the user/, /^python:high:Flask secret key/, /^python:high:Unpickles/, /^python:high:Builds a shell command/, /^python:high:Builds a template/, /^python:high:Opens a file named by the user/, /^python:medium:yaml\.load/])
      expect(t).toEqual(expect.arrayContaining([expect.stringMatching(re)]));
  });

  it('treats test_*.py as tests and leaves them alone', () => {
    expect(find([{ path: 'test_app.py', text: 'eval(request.args["q"])\n' }])).toEqual([]);
  });
});
