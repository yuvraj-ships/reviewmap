import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import { EMPTY_SLOT, mergeRequestWords, type EmbeddedReport } from '../src/core/embedded.js';
import type { DiffVersion, Note } from '../src/node/gitlab-api.js';
import { lastReview, MARKER, noQuickActions, runGitLab } from '../src/node/gitlab.js';

const TEMPLATE = `<html>${EMPTY_SLOT}</html>`;
const readData = (html: string) => JSON.parse(/id="reviewmap-data">([\s\S]*?)<\/script>/.exec(html)![1]!) as EmbeddedReport;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

describe('a GitLab merge request pipeline', () => {
  let root: string;
  let origin: string;
  let base: string;
  let reviewedHead: string;
  let head: string;
  let server: Server;
  let api: string;
  let calls: { method: string; path: string; auth?: string; body?: Record<string, unknown> }[];
  let notes: Partial<Note>[];
  let answers: Record<string, { status: number; body?: unknown; headers?: Record<string, string> }>;

  const write = (files: Record<string, string>, message: string) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(origin, path)), { recursive: true });
      writeFileSync(join(origin, path), text);
    }
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', message);
    return git(origin, 'rev-parse', 'HEAD');
  };

  /** What a runner does: only the newest commit, detached. */
  const checkout = (sha = head) => {
    const dir = mkdtempSync(join(root, 'build-'));
    git(dir, 'init', '-q');
    git(dir, 'remote', 'add', 'origin', pathToFileURL(origin).href);
    git(dir, 'fetch', '-q', '--depth=1', 'origin', sha);
    git(dir, 'checkout', '-q', 'FETCH_HEAD');
    return dir;
  };

  const run = async (argv: string[], env: Record<string, string | undefined> = {}, dir = checkout()) => {
    const log: string[] = [];
    const code = await runGitLab(argv, {
      cwd: dir,
      template: () => TEMPLATE,
      log: (l) => log.push(l),
      env: {
        CI_API_V4_URL: api,
        CI_PROJECT_ID: '42',
        CI_PROJECT_DIR: dir,
        CI_PROJECT_URL: 'https://gitlab.example.com/shop/app',
        CI_JOB_URL: 'https://gitlab.example.com/shop/app/-/jobs/9',
        CI_COMMIT_SHA: head,
        CI_MERGE_REQUEST_IID: '7',
        CI_MERGE_REQUEST_PROJECT_ID: '42',
        CI_MERGE_REQUEST_PROJECT_PATH: 'shop/app',
        CI_MERGE_REQUEST_DIFF_BASE_SHA: base,
        CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'main',
        CI_MERGE_REQUEST_TITLE: 'Charge orders',
        REVIEWMAP_TOKEN: 'secret-token',
        ...env,
      },
    });
    return { code, log: log.join('\n'), dir };
  };
  const posted = () => calls.find((c) => /\/notes(\/\d+)?$/.test(c.path) && c.method !== 'GET');

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'reviewmap-gitlab-'));
    origin = mkdtempSync(join(root, 'origin-'));
    git(origin, 'init', '-q', '-b', 'main');
    git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    base = write({ 'src/app.ts': 'export const a = 1;\n' }, 'start');
    git(origin, 'checkout', '-q', '-b', 'change');
    reviewedHead = write({ 'src/billing/charge.ts': 'export const charge = (n: number) => pay(n);\n' }, 'charge');
    head = write(
      {
        'src/app.ts': 'export const a = 2; // </script><script>alert(1)</script>\n',
        // The merge request tries to switch its own checks off.
        '.reviewmap.json': '{ "ignore": ["**"] }',
      },
      'more',
    );
    git(origin, 'checkout', '-q', 'main');
    // Newer than the commit the branch started from.
    write(
      {
        '.reviewmap.json': JSON.stringify({
          watch: { 'src/billing/**': 'critical' },
          team: {
            reviewers: [{ paths: ['src/billing/**'], people: ['alice', 'shop/payments'] }],
            checklists: [{ paths: ['src/billing/**'], items: ['Tried this PR on staging'] }],
            block: { level: 'critical' },
          },
        }),
      },
      'rules',
    );
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  beforeEach(async () => {
    calls = [];
    notes = [];
    answers = {};
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (d: Buffer) => (body += d.toString()));
      req.on('end', () => {
        const path = req.url!.replace('/api/v4', '');
        calls.push({ method: req.method!, path, auth: req.headers.authorization, body: body ? (JSON.parse(body) as Record<string, unknown>) : undefined });
        const mr = { title: 'Charge orders', description: '', web_url: 'https://gitlab.example.com/shop/app/-/merge_requests/7', author: { id: 1, username: 'dev' }, reviewers: [{ id: 5, username: 'carol' }] };
        const routes: [RegExp, unknown][] = [
          [/^GET \/user$/, { id: 99, username: 'project_42_bot_abc' }],
          [/^GET \/users\?username=alice$/, [{ id: 6, username: 'alice' }]],
          [/^GET \/users\?/, []],
          [/^GET .*\/notes\?/, notes],
          [/^GET .*\/versions\?/, [{ head_commit_sha: reviewedHead, base_commit_sha: base, created_at: '2026-01-01T10:00:00Z' }, { head_commit_sha: head, base_commit_sha: base, created_at: '2026-01-03T10:00:00Z' }]],
          [/^PUT \/projects\/42\/merge_requests\/7$/, { ...mr, reviewers: [{ id: 5, username: 'carol' }, { id: 6, username: 'alice' }] }],
          [/^GET \/projects\/42\/merge_requests\/7$/, mr],
          [/^(POST|PUT) .*\/notes/, { id: 1 }],
        ];
        const key = `${req.method} ${path}`;
        const forced = Object.entries(answers).find(([k]) => key.startsWith(k))?.[1];
        const hit = routes.find(([re]) => re.test(key));
        res.writeHead(forced?.status ?? (hit ? 200 : 404), { 'content-type': 'application/json', ...forced?.headers });
        res.end(JSON.stringify(forced ? (forced.body ?? {}) : (hit?.[1] ?? {})));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
  });
  afterEach(() => new Promise((r) => server.close(r)));

  it("comments using the target branch's rules, not the merge request's own", async () => {
    const { code, log } = await run([]);
    expect(code).toBe(1);
    expect(log).toContain('Using .reviewmap.json from main');
    expect(log).toContain('Blocked: the change is rated critical, and the team blocks at critical');
    const note = posted()!;
    expect(note.method).toBe('POST');
    expect(note.path).toBe('/projects/42/merge_requests/7/notes');
    expect(note.auth).toBe('Bearer secret-token');
    const body = note.body!.body as string;
    expect(body).toContain(MARKER);
    expect(body).toContain(`(https://gitlab.example.com/shop/app/-/blob/${head}/src/billing/charge.ts`);
    expect(body).toContain('- @alice for `src/billing/charge.ts`');
    expect(body).toContain('- [ ] Tried this PR on staging');
    expect(body).toContain('This merge request has no description');
    expect(body).not.toMatch(/pull request/i);
    expect(log).not.toContain('secret-token');
  });

  it('updates its own comment and keeps the ticks', async () => {
    notes.push(
      { id: 3, body: `Look at this: ${MARKER}`, system: false, created_at: '2026-01-02T00:00:00Z', author: { id: 1, username: 'dev' } },
      { id: 4, body: `${MARKER}\n- [x] Tried this PR on staging (\`src/billing/charge.ts\`)`, system: false, created_at: '2026-01-01T00:00:00Z', author: { id: 99, username: 'project_42_bot_abc' } },
    );
    const { log } = await run([]);
    expect(posted()).toMatchObject({ method: 'PUT', path: '/projects/42/merge_requests/7/notes/4' });
    expect(posted()!.body!.body).toContain('- [x] Tried this PR on staging');
    expect(log).toContain('Comment updated.');
  });

  it('adds reviewers and keeps the ones already there', async () => {
    const { log } = await run([]);
    const put = calls.find((c) => c.method === 'PUT' && c.path.endsWith('/merge_requests/7'))!;
    expect(put.body).toEqual({ reviewer_ids: [5, 6] });
    expect(log).toContain('Asked for reviews from alice.');
    expect(log).toContain('GitLab groups can’t be reviewers');
  });

  it('says what changed since the last approval', async () => {
    notes.push({ id: 8, body: 'approved this merge request', system: true, created_at: '2026-01-02T10:00:00Z', author: { id: 5, username: 'carol' } });
    const { dir } = await run(['--map', 'out/map.html']);
    const body = posted()!.body!.body as string;
    expect(body).toContain(`### Since carol’s review (\`${reviewedHead.slice(0, 7)}\`)`);
    expect(body).toMatch(/Start here:\n\n.*`src\/app\.ts`/);
    expect(readData(readFileSync(join(dir, 'out/map.html'), 'utf8')).since).toMatchObject({ who: 'carol’s', unchanged: 1 });
  });

  it('writes the map as one HTML file and links to it from the comment', async () => {
    const { dir, log } = await run(['--map', 'review map/map.html']);
    const url = 'https://gitlab.example.com/shop/app/-/jobs/9/artifacts/file/review%20map/map.html';
    expect(log).toContain(`Map: ${url}`);
    expect(posted()!.body!.body).toContain(`[Open the full map](${url})`);
    const html = readFileSync(join(dir, 'review map/map.html'), 'utf8');
    // Code from the diff can't close the data block and run.
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    const data = readData(html);
    expect(data.diff).toContain('</script><script>alert(1)</script>');
    expect(data).toMatchObject({ label: 'shop/app!7', url: 'https://gitlab.example.com/shop/app/-/merge_requests/7', branches: { base: 'main' } });
    expect(data.blocked).toHaveLength(1);
    expect(data.config.watch).toEqual({ 'src/billing/**': 'critical' });
    expect(data.checks).toBeDefined();
  });

  it('reads the changed files to find a watched function, and takes it along in the map', async () => {
    const steps = (n: number) => ['export function refund(id: string) {', ...Array.from({ length: 12 }, (_, i) => `  step(${i === 9 ? n : i});`), '}', ''].join('\n');
    git(origin, 'checkout', '-q', '-b', 'watched', base);
    const from = write({ 'src/refund.ts': steps(9), '.reviewmap.json': '{"watch":{"src/refund.ts#refund":{"level":"critical","note":"Nobody can be refunded twice"}}}' }, 'refund');
    git(origin, 'checkout', '-q', '-b', 'refund-change');
    const sha = write({ 'src/refund.ts': steps(90) }, 'change');
    git(origin, 'checkout', '-q', 'main');
    const { dir } = await run(['--map', 'map.html'], { CI_COMMIT_SHA: sha, CI_MERGE_REQUEST_DIFF_BASE_SHA: from, CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'watched' }, checkout(sha));
    expect(posted()!.body!.body).toContain('`refund` changed, and your team watches it (check: Nobody can be refunded twice)');
    const data = readData(readFileSync(join(dir, 'map.html'), 'utf8'));
    expect(data.mergeRequest).toBe(true);
    expect(data.watched!.spans).toContainEqual({ rule: 'src/refund.ts#refund', path: 'src/refund.ts', side: 'new', start: 1, end: 14 });
  });

  it('works without a token: no calls, but the report and the rules still count', async () => {
    const { code, dir, log } = await run(['--map', 'r.html'], { REVIEWMAP_TOKEN: undefined });
    expect(calls).toEqual([]);
    expect(code).toBe(1);
    expect(log).toContain('WARNING: No REVIEWMAP_TOKEN');
    expect(existsSync(join(dir, 'r.html'))).toBe(true);
  });

  it('exits with 2 when only the comment failed, and says why', async () => {
    git(origin, 'branch', 'plain', base);
    answers['POST /projects/42/merge_requests/7/notes'] = { status: 403 };
    const { code, log } = await run([], { CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'plain' });
    expect(log).toContain('No .reviewmap.json on plain yet');
    expect(log).toContain("This merge request adds .reviewmap.json. It counts once it's merged.");
    expect(log).toContain('WARNING: No comment: posting the comment: GitLab answered 403. The token needs the "api" scope');
    expect(code).toBe(2);
  });

  it("doesn't follow redirects, which would drop the comment silently", async () => {
    answers['POST /projects/42/merge_requests/7/notes'] = { status: 301, headers: { location: 'https://elsewhere.example.com/' } };
    const { log } = await run([]);
    expect(log).toContain('redirects to https://elsewhere.example.com/');
  });

  it("doesn't trust a fork's copy of the target branch", async () => {
    const { log } = await run(['--no-comment'], { CI_PROJECT_ID: '77', REVIEWMAP_TOKEN: undefined });
    expect(log).toContain('No .reviewmap.json on main yet');
    expect(log).not.toContain('WARNING');
  });

  it('handles merged results pipelines, where the checkout is a temporary merge commit', async () => {
    git(origin, 'checkout', '-q', '-b', 'merged', 'main');
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'merge', '-q', '-X', 'ours', '--no-ff', '-m', 'm', 'change'], { cwd: origin, stdio: 'ignore' });
    const merge = git(origin, 'rev-parse', 'HEAD');
    git(origin, 'checkout', '-q', 'main');
    const { code, log } = await run([], { CI_COMMIT_SHA: merge, CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: head }, checkout(merge));
    expect(code).toBe(1);
    expect(log).not.toContain('WARNING');
    expect(posted()!.body!.body).toContain('Launch check');
  });

  it('skips parts and fails at a level on request', async () => {
    git(origin, 'branch', '-f', 'plain', base);
    const { code, log } = await run(['--skip', 'reviewers,describe,launch-check', '--fail-on', 'low'], { CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'plain' });
    expect(code).toBe(1);
    expect(log).toContain('this job fails at low');
    expect(posted()!.body!.body).not.toMatch(/no description|Launch check/);
    await expect(run(['--skip', 'everything'])).rejects.toThrow('Can\'t skip "everything"');
  });

  it('fails at the level it shows, launch check problems included', async () => {
    git(origin, 'branch', '-f', 'plain', base);
    git(origin, 'checkout', '-q', '-b', 'checkout', base);
    const sha = write({ 'app/api/checkout/route.ts': 'export async function POST(req) {\n  const b = await req.json();\n  await stripe.paymentIntents.create({ amount: b.amount });\n}\n' }, 'checkout');
    git(origin, 'checkout', '-q', 'main');
    const { code, log } = await run(['--fail-on', 'critical'], { CI_COMMIT_SHA: sha, CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'plain' }, checkout(sha));
    expect(posted()!.body!.body).toContain('**Critical**');
    expect(log).toContain('Critical: 1 file needs a careful look.');
    expect(code).toBe(1);
  });

  it('explains a job that runs outside merge request pipelines', async () => {
    await expect(run([], { CI_MERGE_REQUEST_IID: undefined })).rejects.toThrow("isn't a merge request pipeline");
  });
});

describe('GitLab details', () => {
  it("doesn't let a line become a quick action", () => {
    expect(noQuickActions('ok\n/merge\n  /approve now\na /b c\n</details>\n- /x')).toBe('ok\n\\/merge\n  \\/approve now\na /b c\n</details>\n- /x');
  });

  it('finds the last human review', () => {
    const versions: DiffVersion[] = [
      { head_commit_sha: 'bbb', base_commit_sha: '0', created_at: '2026-01-03T00:00:00Z' },
      { head_commit_sha: 'aaa', base_commit_sha: '0', created_at: '2026-01-01T00:00:00Z' },
    ];
    const note = (n: Partial<Note>): Note => ({ id: 1, body: '', system: false, created_at: '2026-01-02T00:00:00Z', author: { id: 5, username: 'carol' }, ...n });
    const line = { type: 'DiffNote', position: { head_sha: 'bbb' }, created_at: '2026-01-04T00:00:00Z' };
    expect(lastReview([note({ system: true, body: 'approved this merge request' })], versions, 1, 99)?.version.head_commit_sha).toBe('aaa');
    expect(lastReview([note(line)], versions, 1, 99)).toMatchObject({ who: 'carol', version: { head_commit_sha: 'bbb' } });
    // The author, bots, ourselves and plain comments don't count.
    expect(lastReview([note({ ...line, author: { id: 1, username: 'dev' } }), note({ ...line, author: { id: 8, username: 'group_3_bot_x' } }), note({ ...line, author: { id: 99, username: 'me' } }), note({ body: 'approved this merge request' })], versions, 1, 99)).toBeUndefined();
  });

  it('says merge request, but leaves code and links alone', () => {
    expect(mergeRequestWords('Pull requests: this PR and PRs. `pull request` [x](a/PR.md) docs/PR.md')).toBe('Merge requests: this MR and MRs. `pull request` [x](a/PR.md) docs/PR.md');
  });
});
