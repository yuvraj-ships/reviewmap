/**
 * GitHub Action entry. Reads the pull request's diff from the API (it never runs code from the PR),
 * posts or updates one comment, adds inline annotations, writes the job summary and can fail the check.
 * Uses only Node built-ins.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { Level } from '../core/types.js';
import { LEVEL_LABEL, SITE, atLeast, reviewOrder, verdict } from '../core/summary.js';
import { formatSarif } from './format.js';
import { CONFIG_FILE, loadConfig, NO_CONFIG, type LoadedConfig } from '../core/config.js';
import { findWatched, type Watched } from '../core/watch.js';
import { embedReport, type EmbeddedReport } from '../core/embedded.js';
import { checkedOut } from './checkout.js';
import { collectProject } from './ship.js';
import { BADGE_BRANCH, BADGE_FILE, badgeJson, liveBadgeMarkdown, runShip, type Project } from '../core/ship/index.js';
import { reviewerRequest } from './prcomment.js';
import { buildReport, sinceMarkdown } from './report.js';

declare const __VERSION__: string;
const VERSION = typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0-dev';
const MARKER = '<!-- reviewmap-action -->';

const input = (name: string, fallback = '') => (process.env[`INPUT_${name.toUpperCase().replace(/ /g, '_')}`] ?? '').trim() || fallback;
const bool = (name: string, fallback: boolean) => {
  const v = input(name).toLowerCase();
  return v ? v === 'true' || v === 'yes' || v === '1' : fallback;
};
const escapeData = (s: string) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProp = (s: string) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
const command = (kind: string, msg: string, props: Record<string, string | number> = {}) => {
  const p = Object.entries(props)
    .map(([k, v]) => `${k}=${escapeProp(String(v))}`)
    .join(',');
  process.stdout.write(`::${kind}${p ? ' ' + p : ''}::${escapeData(msg)}\n`);
};
const setOutput = (name: string, value: string) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
};

interface PullEvent {
  pull_request?: { number: number; title?: string; body?: string | null; user?: { login?: string }; base: { sha: string; ref?: string }; head: { sha: string; ref?: string } };
  repository?: { private?: boolean; default_branch?: string };
}

async function api(path: string, token: string, init: RequestInit & { accept?: string } = {}): Promise<Response> {
  const base = process.env.GITHUB_API_URL ?? 'https://api.github.com';
  return fetch(base + path, {
    ...init,
    headers: {
      Accept: init.accept ?? 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': `reviewmap-action/${VERSION}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
}

/** .reviewmap.json as it is on the base branch, so a pull request can't loosen its own checks. */
async function getConfig(repo: string, baseSha: string, token: string): Promise<LoadedConfig> {
  const res = await api(`/repos/${repo}/contents/${CONFIG_FILE}?ref=${baseSha}`, token, { accept: 'application/vnd.github.raw+json' });
  if (!res.ok) return NO_CONFIG;
  const c = loadConfig(await res.text());
  for (const e of c.errors) command('warning', e, { file: CONFIG_FILE });
  return c;
}

/** What changed since the latest human review: compare the reviewed patch with the current one. */
async function sinceLastReview(repo: string, pr: NonNullable<PullEvent['pull_request']>, diff: string, config: LoadedConfig, watched: Watched, token: string): Promise<{ markdown: string; since?: EmbeddedReport['since'] }> {
  const res = await api(`/repos/${repo}/pulls/${pr.number}/reviews?per_page=100`, token);
  if (!res.ok) return { markdown: '' };
  const reviews = (await res.json()) as { commit_id?: string; state?: string; submitted_at?: string; user?: { login?: string; type?: string } }[];
  const last = reviews.filter((r) => r.commit_id && r.state !== 'PENDING' && r.user?.type !== 'Bot').pop();
  if (!last?.commit_id || last.commit_id === pr.head.sha) return { markdown: '' };
  const old = await api(`/repos/${repo}/compare/${pr.base.sha}...${last.commit_id}`, token, { accept: 'application/vnd.github.v3.diff' });
  if (!old.ok) return { markdown: '' };
  return sinceMarkdown({ who: last.user?.login, sha: last.commit_id }, await old.text(), diff, config, watched);
}

/** The full map as one HTML file, for actions/upload-artifact. The template is next to this bundle. */
function writeMap(path: string, data: EmbeddedReport): void {
  const file = resolve(path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, embedReport(readFileSync(new URL('./report.html', import.meta.url), 'utf8'), data));
}

async function getDiff(repo: string, pr: NonNullable<PullEvent['pull_request']>, token: string): Promise<string> {
  const res = await api(`/repos/${repo}/pulls/${pr.number}`, token, { accept: 'application/vnd.github.v3.diff' });
  if (res.ok) return res.text();
  // GitHub refuses very large diffs (406). Fall back to git if the repo is checked out with history.
  try {
    return execFileSync('git', ['diff', '--no-color', '--no-ext-diff', '-M', `${pr.base.sha}...${pr.head.sha}`], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  } catch {
    throw new Error(
      res.status === 406
        ? 'This pull request is too big for the GitHub API to return as one diff. Add actions/checkout with fetch-depth: 0 before this step so Review Map can use git instead.'
        : `Couldn't read the pull request diff (GitHub answered ${res.status}).`,
    );
  }
}

async function findComment(repo: string, num: number, token: string): Promise<{ id: number; body: string } | undefined> {
  for (let page = 1; page <= 10; page++) {
    const res = await api(`/repos/${repo}/issues/${num}/comments?per_page=100&page=${page}`, token);
    if (!res.ok) throw Object.assign(new Error(`listing comments failed (${res.status})`), { status: res.status });
    const list = (await res.json()) as { id: number; body?: string }[];
    const hit = list.find((c) => c.body?.includes(MARKER));
    if (hit) return { id: hit.id, body: hit.body ?? '' };
    if (list.length < 100) break;
  }
  return undefined;
}

async function upsertComment(repo: string, num: number, token: string, body: string, existing?: number): Promise<'created' | 'updated'> {
  const res = existing
    ? await api(`/repos/${repo}/issues/comments/${existing}`, token, { method: 'PATCH', body: JSON.stringify({ body }) })
    : await api(`/repos/${repo}/issues/${num}/comments`, token, { method: 'POST', body: JSON.stringify({ body }) });
  if (!res.ok) throw Object.assign(new Error(`posting the comment failed (${res.status})`), { status: res.status });
  return existing ? 'updated' : 'created';
}

/**
 * The live badge: run the launch check on the default branch and save the result as shields.io JSON on a
 * branch of its own, as a single commit that replaces the last one, so it never adds to your history.
 */
async function updateBadge(repo: string, token: string, event: PullEvent): Promise<void> {
  const ws = process.env.GITHUB_WORKSPACE;
  const sha = process.env.GITHUB_SHA ?? '';
  if (!ws || !checkedOut(ws, sha)) throw new Error('The live badge needs the code: add actions/checkout before this step.');
  const branch = (process.env.GITHUB_REF ?? '').replace(/^refs\/heads\//, '');
  const main = event.repository?.default_branch;
  if (main && branch !== main) {
    command('notice', `The live badge only updates from ${main}, so this run on ${branch || 'another ref'} left it alone.`);
    return;
  }
  const r = runShip(collectProject(ws));
  const fail = (what: string, res: Response) =>
    new Error(
      res.status === 403 || res.status === 404
        ? `Couldn't save the live badge (${what}: ${res.status}). Give the job write access with "permissions: contents: write".`
        : `Couldn't save the live badge (${what}: ${res.status}).`,
    );
  const tree = await api(`/repos/${repo}/git/trees`, token, { method: 'POST', body: JSON.stringify({ tree: [{ path: BADGE_FILE, mode: '100644', type: 'blob', content: badgeJson(r) }] }) });
  if (!tree.ok) throw fail('tree', tree);
  const commit = await api(`/repos/${repo}/git/commits`, token, {
    method: 'POST',
    body: JSON.stringify({ message: `Launch check: ${r.score}/100 (${sha.slice(0, 7)})`, tree: ((await tree.json()) as { sha: string }).sha, parents: [] }),
  });
  if (!commit.ok) throw fail('commit', commit);
  const commitSha = ((await commit.json()) as { sha: string }).sha;
  let ref = await api(`/repos/${repo}/git/refs/heads/${BADGE_BRANCH}`, token, { method: 'PATCH', body: JSON.stringify({ sha: commitSha, force: true }) });
  if (ref.status === 404 || ref.status === 422) ref = await api(`/repos/${repo}/git/refs`, token, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${BADGE_BRANCH}`, sha: commitSha }) });
  if (!ref.ok) throw fail('branch', ref);

  const [owner, name] = repo.split('/');
  const md = liveBadgeMarkdown(owner!, name!);
  const isPublic = event.repository?.private === false;
  const summary = [
    `### Launch check: ${r.score}/100`,
    '',
    r.verdict,
    '',
    `Saved to the \`${BADGE_BRANCH}\` branch. Put this in your README:`,
    '',
    '```markdown',
    md,
    '```',
    ...(isPublic ? [] : ['', '_This repository is private, so shields.io can’t read the badge file. The badge only works on public repositories._']),
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  process.stdout.write(`Launch check ${r.score}/100, saved to ${BADGE_BRANCH}/${BADGE_FILE}.\nREADME badge: ${md}\n`);
  if (!isPublic) command('warning', 'This repository is private, so shields.io can’t read the badge file. The live badge only works on public repositories.');
  setOutput('score', String(r.score));
  setOutput('launch-findings', String(r.findings.length));
}

async function run(): Promise<void> {
  const token = input('token');
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8')) as PullEvent;
  const pr = event.pull_request;
  if (!pr && bool('badge', false)) {
    if (!token) throw new Error('No token. The default github.token should work; check the "token" input.');
    return updateBadge(repo, token, event);
  }
  if (!pr) {
    command('warning', 'Review Map runs on pull_request events (or on pushes to your main branch with badge: true). Nothing to do here.');
    return;
  }
  if (!token) throw new Error('No token. The default github.token should work; check the "token" input.');

  const failOn = input('fail-on', 'none').toLowerCase() as Level | 'none';
  if (failOn !== 'none' && !['low', 'medium', 'high', 'critical'].includes(failOn)) throw new Error(`fail-on must be none, low, medium, high or critical (got "${failOn}").`);

  const diff = await getDiff(repo, pr, token);
  const config = await getConfig(repo, pr.base.sha, token);
  const watched = await findWatched(diff, config, async (path) => {
    const res = await api(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${pr.head.sha}`, token, { accept: 'application/vnd.github.raw+json' }).catch(() => undefined);
    return res?.ok ? res.text() : undefined;
  });
  const sinceLast = await sinceLastReview(repo, pr, diff, config, watched, token).catch(() => ({ markdown: '', since: undefined }));
  const server = process.env.GITHUB_SERVER_URL ?? 'https://github.com';
  const isPublic = event.repository?.private === false && server === 'https://github.com';
  const [owner, name] = repo.split('/');
  const prText = `${pr.title ?? ''}\n${(pr.body ?? '').replace(/<!--[\s\S]*?-->/g, '')}`;

  // Launch check, "will it break?" and AI costs, for the files this PR changes. Needs the code checked out;
  // the files are only read, never run. The base branch's config is used, so a PR can't allow its own problems.
  let project: Project | undefined;
  let noProject = '';
  if (bool('launch-check', true)) {
    const ws = process.env.GITHUB_WORKSPACE;
    if (ws && checkedOut(ws, pr.head.sha)) {
      try {
        project = collectProject(ws);
      } catch (err) {
        command('warning', `Skipped the launch check: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else noProject = '\n_Add `actions/checkout` before this step to include the launch check for the files this pull request changes._\n';
  }

  let existing: { id: number; body: string } | undefined;
  // Read the old comment first, for its ticks. If that fails, posting is skipped below with the reason.
  let listError: unknown;
  if (bool('comment', true))
    existing = await findComment(repo, pr.number, token).catch((err: unknown) => {
      listError = err;
      return undefined;
    });
  const report = buildReport({
    diff,
    config,
    watched,
    title: pr.title,
    description: pr.body ?? '',
    author: pr.user?.login,
    blobBase: `${server}/${repo}/blob/${pr.head.sha}/`,
    marker: MARKER,
    project,
    noProject,
    since: sinceLast.markdown,
    scope: bool('scope', true),
    split: bool('split', true),
    describe: bool('describe', true),
  });
  const { r, checks, team, blocked } = report;
  if (report.checksError) command('warning', `Skipped the launch check: ${report.checksError}`);

  const mapPath = input('map');
  let mapWritten = false;
  if (mapPath)
    try {
      writeMap(mapPath, {
        diff,
        config: config.raw,
        watched,
        label: `${repo}#${pr.number}`,
        url: `${server}/${repo}/pull/${pr.number}`,
        task: prText,
        branches: { base: pr.base.ref, head: pr.head.ref },
        since: sinceLast.since,
        blocked,
        checks: checks && { launch: checks.launch, breaks: checks.breaks },
      });
      mapWritten = true;
      process.stdout.write(`Map written to ${mapPath}.\n`);
    } catch (err) {
      command('warning', `Couldn't write the map to ${mapPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  // With the map as a file, the comment points at this run instead of the web app.
  const mapLink = mapWritten
    ? { mapUrl: `${server}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}#artifacts`, mapText: `Full map: ${basename(mapPath)} in this run's artifacts` }
    : { mapUrl: isPublic ? `${SITE}#/pr/${owner}/${name}/${pr.number}` : undefined };

  const body = report.markdown(existing?.body, mapLink);

  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body.replace(MARKER, '') + '\n');
  process.stdout.write(`${LEVEL_LABEL[r.level]}: ${verdict(r)}\n`);

  if (bool('annotations', true)) {
    const inline = reviewOrder(r)
      .flatMap((f) => f.findings)
      .filter((f) => f.severity >= 3 && f.path && f.line && f.lineType !== 'del')
      .sort((a, b) => b.severity - a.severity)
      .slice(0, 10);
    for (const f of inline) command(f.severity === 4 ? 'error' : 'warning', `${f.why} Check: ${f.check}`, { file: f.path!, line: f.line!, title: `Review Map: ${f.title}` });
  }

  const sarifPath = input('sarif');
  if (sarifPath) writeFileSync(sarifPath, formatSarif(r, VERSION));

  if (bool('comment', true)) {
    try {
      if (listError) throw listError;
      const how = await upsertComment(repo, pr.number, token, body, existing?.id);
      process.stdout.write(`Comment ${how}.\n`);
    } catch (err) {
      const status = (err as { status?: number }).status;
      command(
        'warning',
        status === 403
          ? "Couldn't comment on the pull request: the token is read-only. That's normal for pull requests from forks. The full report is in this job's summary. To comment on same-repo PRs, give the job permissions: pull-requests: write."
          : `Couldn't comment on the pull request: ${err instanceof Error ? err.message : String(err)}. The full report is in this job's summary.`,
      );
    }
  }

  const ask = reviewerRequest(team);
  if (ask.reviewers.length || ask.team_reviewers.length) {
    const who = [...team.reviewers.keys()].join(', ');
    try {
      const res = await api(`/repos/${repo}/pulls/${pr.number}/requested_reviewers`, token, { method: 'POST', body: JSON.stringify(ask) });
      if (res.ok) process.stdout.write(`Asked for reviews from ${who}.\n`);
      else
        command(
          'warning',
          `Couldn't ask ${who} to review (GitHub answered ${res.status}). They need access to the repository, and the job needs permissions: pull-requests: write. Teams need a token with org read access.`,
        );
    } catch (err) {
      command('warning', `Couldn't ask ${who} to review: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  setOutput('level', r.level);
  setOutput('launch-findings', String(checks?.launch.length ?? 0));
  setOutput('blocked', blocked.length ? 'true' : 'false');
  setOutput('minutes', String(r.minutes));
  setOutput('files-to-review', String(reviewOrder(r).length));
  setOutput('out-of-scope', String(report.outOfScope));
  setOutput('flags',String(r.files.reduce((n, f) => n + f.findings.length, 0) + r.prFindings.length));

  if (failOn !== 'none' && atLeast(r, failOn)) {
    command('error', `Review Map rated this pull request "${LEVEL_LABEL[r.level]}" (${r.level}), which meets fail-on: ${failOn}.`);
    process.exitCode = 1;
  }
  if (blocked.length) {
    command('error', `Blocked by the team's rules in ${CONFIG_FILE}: ${blocked.join('; ')}.`);
    process.exitCode = 1;
  }
}

run().catch((err: unknown) => {
  command('error', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
