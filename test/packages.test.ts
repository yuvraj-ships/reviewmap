import { describe, expect, it } from 'vitest';
import { declaredDeps, importsOf, installTargets, lookalike, registryConcern, type RegistryInfo } from '../src/core/packages.js';
import { checkRegistries, runShip, type Project } from '../src/core/ship/index.js';
import { vibeApp } from '../src/samples/vibeapp.js';
import { checkInstall } from '../src/node/seatbelt.js';

const NOW = Date.parse('2026-12-03T00:00:00Z');
const project = (files: Record<string, string>): Project => ({ name: 't', source: 'folder', gitKnown: false, files: Object.entries(files).map(([path, text]) => ({ path, text })) });
const fake = (table: Record<string, RegistryInfo>) => async (name: string) => table[name] ?? { exists: true, weekly: 1_000_000 };

describe('made-up packages', () => {
  it('spots misspellings of popular packages, not real neighbours', () => {
    expect(lookalike('axois', 'npm')).toBe('axios');
    expect(lookalike('expresss', 'npm')).toBe('express');
    expect(lookalike('reactdom', 'npm')).toBe('react-dom');
    expect(lookalike('requets', 'pypi')).toBe('requests');
    expect(lookalike('react', 'npm')).toBeUndefined();
    expect(lookalike('zod', 'npm')).toBeUndefined();
    expect(lookalike('@types/nodes', 'npm')).toBeUndefined();
    expect(lookalike('my-company-utils', 'npm')).toBeUndefined();
  });

  it('reads package.json, requirements.txt and pyproject.toml', () => {
    const deps = declaredDeps([
      { path: 'package.json', text: JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { react: '^19' }, devDependencies: { vitest: '^3' } }, null, 2) },
      { path: 'requirements.txt', text: 'flask==3.0\nrequests>=2  # http\n-r other.txt\n' },
      { path: 'pyproject.toml', text: '[project]\ndependencies = [\n  "httpx>=0.27",\n  "pydantic[email]",\n]\n[tool.ruff]\nline-length = 100\n' },
    ]);
    expect(deps.map((d) => `${d.eco}:${d.name}`)).toEqual(['npm:react', 'npm:vitest', 'pypi:flask', 'pypi:requests', 'pypi:httpx', 'pypi:pydantic']);
    expect(deps[0]!.line).toBe(5);
  });

  it('finds imports, but not ones inside strings or local paths', () => {
    const t = ["import x from 'lodash';", "import { a } from './a';", "import type { T } from '@scope/pkg/sub';", 'const s = "import y from \'fake\'";', "const fs = require('node:fs');", "const z = await import('zod');", '} from "react";'].join('\n');
    expect(importsOf(t).map((i) => i.name)).toEqual(['lodash', '@scope/pkg', 'zod', 'react']);
  });

  it('reads install commands', () => {
    expect(installTargets('npm i -D axois@1.2 && pip install "requests[socks]>=2" flask').map((d) => `${d.eco}:${d.name}`)).toEqual(['npm:axois', 'pypi:requests', 'pypi:flask']);
    expect(installTargets('npm install')).toEqual([]);
    expect(installTargets('npx create-next-app')).toEqual([]);
  });

  it('judges registry answers', () => {
    expect(registryConcern({ exists: false })?.level).toBe('missing');
    expect(registryConcern({ exists: true, weekly: 3, created: '2026-11-20T00:00:00Z' }, NOW)?.level).toBe('new');
    expect(registryConcern({ exists: true, weekly: 10, created: '2020-01-01T00:00:00Z' }, NOW)?.level).toBe('unpopular');
    expect(registryConcern({ exists: true, weekly: 90000 }, NOW)).toBeUndefined();
    expect(registryConcern({ exists: true, unknown: true })).toBeUndefined();
  });

  it('flags undeclared imports offline and made-up ones with the registry', async () => {
    const p = project({
      'package.json': JSON.stringify({ name: 'app', dependencies: { react: '19', 'left-padder-pro': '^1', axois: '^1' } }, null, 2),
      'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"], "~lib/*": ["./lib/*"] } } }',
      'src/a.ts': "import React from 'react';\nimport x from '@/x';\nimport y from '~lib/y';\nimport magic from 'super-magic-ai-helper';\nimport fs from 'fs';",
    });
    const offline = runShip(p);
    const offlineScore = offline.score;
    const titles = offline.findings.filter((f) => f.check === 'packages').map((f) => f.title);
    expect(titles).toContain('`axois` looks like a misspelling of `axios`');
    expect(titles).toContain('Imports `super-magic-ai-helper`, which isn’t installed');
    expect(titles.join(' ')).not.toMatch(/`(react|fs|@\/x|~lib)`/);

    const online = await checkRegistries(offline, p, {
      now: NOW,
      lookup: fake({ 'super-magic-ai-helper': { exists: false }, 'left-padder-pro': { exists: true, weekly: 2, created: '2026-11-25T00:00:00Z' }, axois: { exists: true, weekly: 40, created: '2019-01-01T00:00:00Z' } }),
    });
    const by = (t: string) => online.findings.find((f) => f.title.includes(t));
    expect(by('`super-magic-ai-helper` doesn’t exist')?.severity).toBe('critical');
    expect(by('`left-padder-pro` is brand new')?.severity).toBe('high');
    expect(online.findings.some((f) => f.title === 'Imports `super-magic-ai-helper`, which isn’t installed')).toBe(false);
    expect(online.score).toBeLessThan(offlineScore);
    expect(online.findings.some((f) => f.title === '`axois` looks like a misspelling of `axios`')).toBe(true);
    expect(online.findings.some((f) => f.title === 'Almost nobody uses `axois`')).toBe(false);
  });

  it('drops a lookalike warning when the registry shows the package is popular', async () => {
    const p = project({ 'package.json': JSON.stringify({ dependencies: { 'react-dnd': '^16' } }) });
    const offline = runShip(p);
    expect(offline.findings.some((f) => /misspelling/.test(f.title))).toBe(true);
    const online = await checkRegistries(offline, p, { lookup: fake({ 'react-dnd': { exists: true, weekly: 2_000_000 } }) });
    expect(online.findings.some((f) => /misspelling/.test(f.title))).toBe(false);
  });

  it('seatbelt refuses to install made-up, new and lookalike packages', async () => {
    const lookup = fake({ 'totally-made-up-pkg': { exists: false }, 'fresh-pkg': { exists: true, weekly: 1, created: new Date(Date.now() - 5 * 86_400_000).toISOString() }, axois: { exists: true, weekly: 30 } });
    expect((await checkInstall('npm install totally-made-up-pkg', lookup))?.rule).toBe('made-up-package');
    expect((await checkInstall('pnpm add fresh-pkg', lookup))?.rule).toBe('new-package');
    expect((await checkInstall('npm i axois', lookup))?.rule).toBe('lookalike-package');
    expect(await checkInstall('npm install zod react', lookup)).toBeUndefined();
    expect(await checkInstall('npm test', lookup)).toBeUndefined();
  });
});

describe('surprise bills', () => {
  const bills = (files: Record<string, string>) => runShip(project({ 'package.json': '{"dependencies":{"next":"16","react":"19"}}', ...files })).findings.filter((f) => f.check === 'bills');

  it('catches request loops, fast polling and open image proxies', () => {
    const found = bills({
      'components/A.tsx': "'use client';\nimport { useEffect } from 'react';\nexport function A() {\n  useEffect(() => {\n    fetch('/api/me').then((r) => r.json()).then(set);\n  });\n  useEffect(() => { fetch('/api/once'); }, []);\n  return null;\n}",
      'components/B.tsx': "'use client';\nsetInterval(() => fetch('/api/status'), 1000);\nsetInterval(() => console.log('tick'), 1000);",
      'next.config.ts': "export default { images: { remotePatterns: [{ protocol: 'https', hostname: '**' }] } };",
      'vercel.json': '{ "crons": [{ "path": "/api/sync", "schedule": "* * * * *" }] }',
    });
    expect(found.map((f) => `${f.path}:${f.line}:${f.severity}`)).toEqual(['components/A.tsx:4:high', 'components/B.tsx:2:high', 'next.config.ts:1:medium', 'vercel.json:1:medium']);
  });

  it('catches Firebase triggers that loop', () => {
    const found = bills({
      'functions/index.js': "exports.count = onDocumentUpdated('posts/{id}', async (event) => {\n  await event.data.after.ref.update({ views: FieldValue.increment(1) });\n});",
      'functions/thumbs.js': "exports.thumb = onObjectFinalized(async (event) => {\n  await bucket.file('x.png').save(buf);\n});",
    });
    expect(found.map((f) => f.title)).toEqual(['A database trigger can set itself off forever', 'A storage trigger uploads to the bucket that triggers it']);
  });

  it('the example app shows both new checks', async () => {
    const p = vibeApp();
    const r = await checkRegistries(runShip(p), p, { lookup: fake({ 'next-supabase-secure-auth': { exists: false }, axois: { exists: true, weekly: 20 } }) });
    const ids = r.findings.map((f) => `${f.check}:${f.title}`);
    expect(ids).toContain('bills:A request runs on every render');
    expect(ids).toContain('packages:`next-supabase-secure-auth` doesn’t exist');
    expect(ids.some((x) => x.startsWith('packages:`axois` looks like a misspelling'))).toBe(true);
  });
});
