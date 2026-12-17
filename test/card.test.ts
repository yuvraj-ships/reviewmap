import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shareCardSvg, wrap } from '../src/core/card.js';
import { BADGE_BRANCH, badgeJson, liveBadgeMarkdown, runShip, type Project } from '../src/core/ship/index.js';
import { vibeApp } from '../src/samples/vibeapp.js';

const clean: Project = { name: 'tidy-app', gitKnown: false, source: 'folder', files: [{ path: 'package.json', text: '{"name":"tidy-app","dependencies":{"next":"16.0.0"}}' }, { path: '.gitignore', text: '.env*\nnode_modules\n' }] };

describe('share image', () => {
  it('wraps text and cuts it off with an ellipsis', () => {
    expect(wrap('one two three four five', 9, 5)).toEqual(['one two', 'three', 'four five']);
    expect(wrap('one two three four five', 9, 2)).toEqual(['one two', 'three…']);
  });

  it('shows the score, verdict and counts, and never code, paths or keys', () => {
    const app = vibeApp();
    const r = runShip(app);
    const svg = shareCardSvg(r);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain(`>${r.score}<`);
    expect(svg).toMatch(/\d+ critical/);
    expect(svg).toContain('My app');
    expect(svg).not.toContain('recipe-genie');
    for (const f of r.findings) if (f.path) expect(svg).not.toContain(f.path);
    for (const f of app.files) for (const line of f.text.split('\n')) if (/=\S{20,}/.test(line)) expect(svg).not.toContain(line.split('=')[1]!);
    // The project has a coding agent with full access, so the card says so.
    expect(svg).toMatch(/AI agent: \d+ things? to lock down/);
  });

  it('adds the project name only when asked, and escapes it', () => {
    const r = runShip({ ...clean, name: 'Tom & Jerry <app>' });
    expect(shareCardSvg(r)).not.toContain('Tom');
    expect(shareCardSvg(r, { project: true })).toContain('Tom &amp; Jerry &lt;app&gt;');
  });

  it('says no launch blockers on a clean project and skips the agent line without an agent', () => {
    const svg = shareCardSvg(runShip(clean));
    expect(svg).toContain('No launch blockers');
    expect(svg).not.toContain('AI agent');
    expect(svg).toContain('No code was uploaded');
  });
});

describe('live badge', () => {
  it('writes shields.io endpoint JSON that matches the Markdown badge', () => {
    const bad = JSON.parse(badgeJson(runShip(vibeApp())));
    expect(bad).toMatchObject({ schemaVersion: 1, label: 'launch check', color: 'red' });
    expect(bad.message).toMatch(/^\d+\/100$/);
    const good = JSON.parse(badgeJson(runShip(clean)));
    expect(good.message).toMatch(/^passed \d+\/100$/);
    expect(good.color).toMatch(/green/);
  });

  it('points the README badge at the badge branch', () => {
    const md = liveBadgeMarkdown('me', 'app');
    expect(md).toContain('https://img.shields.io/endpoint?url=');
    expect(decodeURIComponent(md)).toContain(`https://raw.githubusercontent.com/me/app/${BADGE_BRANCH}/badge.json`);
  });

  it('the Action saves the badge to its own branch on a push to main', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rm-badge-'));
    try {
      const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
      git('init', '-q', '-b', 'main');
      for (const f of vibeApp().files.filter((f) => !f.path.startsWith('.env'))) {
        mkdirSync(join(dir, f.path, '..'), { recursive: true });
        writeFileSync(join(dir, f.path), f.text);
      }
      git('add', '-A');
      git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x');
      const sha = git('rev-parse', 'HEAD');
      const event = join(dir, '..', `${Date.now()}-event.json`);
      writeFileSync(event, JSON.stringify({ ref: 'refs/heads/main', repository: { private: false, default_branch: 'main' } }));
      const summary = join(dir, '..', `${Date.now()}-summary.md`);

      const calls: { method: string; url: string; body: any }[] = [];
      const server = createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          calls.push({ method: req.method!, url: req.url!, body: body ? JSON.parse(body) : undefined });
          const send = (status: number, json: object) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(json));
          if (req.url!.endsWith('/git/trees')) send(201, { sha: 'tree1' });
          else if (req.url!.endsWith('/git/commits')) send(201, { sha: 'commit1' });
          else if (req.method === 'PATCH') send(422, { message: 'Reference does not exist' });
          else if (req.url!.endsWith('/git/refs')) send(201, { ref: `refs/heads/${BADGE_BRANCH}` });
          else send(404, {});
        });
      });
      await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
      const port = (server.address() as { port: number }).port;
      const out = await new Promise<{ code: number | null; stdout: string }>((ok) => {
        const p = spawn(process.execPath, [join(process.cwd(), 'action', 'index.mjs')], {
          env: { ...process.env, GITHUB_API_URL: `http://127.0.0.1:${port}`, GITHUB_REPOSITORY: 'me/app', GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: event, GITHUB_REF: 'refs/heads/main', GITHUB_SHA: sha, GITHUB_WORKSPACE: dir, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: '', INPUT_TOKEN: 'x', INPUT_BADGE: 'true' },
        });
        let stdout = '';
        p.stdout.on('data', (c) => (stdout += c));
        p.on('close', (code) => ok({ code, stdout }));
      });
      server.close();

      expect(out.stdout).not.toMatch(/::error/);
      expect(out.code).toBe(0);
      const tree = calls.find((c) => c.url.endsWith('/git/trees'))!;
      const json = JSON.parse(tree.body.tree[0].content);
      expect(json).toMatchObject({ schemaVersion: 1, label: 'launch check', color: 'red' });
      const commit = calls.find((c) => c.url.endsWith('/git/commits'))!;
      expect(commit.body.parents).toEqual([]);
      expect(commit.body.message).toContain(sha.slice(0, 7));
      expect(calls.find((c) => c.method === 'PATCH')!.url).toContain(`/git/refs/heads/${BADGE_BRANCH}`);
      expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { ref: `refs/heads/${BADGE_BRANCH}`, sha: 'commit1' } });
      expect(readFileSync(summary, 'utf8')).toContain('img.shields.io/endpoint');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);
});
