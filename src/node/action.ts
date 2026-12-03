/**
 * GitHub Action entry. Reads the pull request's diff from the API (it never runs code from the PR),
 * posts or updates one comment, adds inline annotations, writes the job summary and can fail the check.
 * Uses only Node built-ins.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { analyze } from '../core/analyze.js';
import type { Level } from '../core/types.js';
import { LEVEL_LABEL, SITE, atLeast, reviewOrder, verdict } from '../core/summary.js';
import { formatMarkdown, formatSarif } from './format.js';
import { detectCheats } from '../core/cheat.js';
import { formatCheatMarkdown } from './seatbelt.js';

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
  pull_request?: { number: number; base: { sha: string }; head: { sha: string } };
  repository?: { private?: boolean };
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

async function upsertComment(repo: string, num: number, token: string, body: string): Promise<'created' | 'updated'> {
  let existing: number | undefined;
  for (let page = 1; page <= 10 && existing === undefined; page++) {
    const res = await api(`/repos/${repo}/issues/${num}/comments?per_page=100&page=${page}`, token);
    if (!res.ok) throw Object.assign(new Error(`listing comments failed (${res.status})`), { status: res.status });
    const list = (await res.json()) as { id: number; body?: string }[];
    existing = list.find((c) => c.body?.includes(MARKER))?.id;
    if (list.length < 100) break;
  }
  const res = existing
    ? await api(`/repos/${repo}/issues/comments/${existing}`, token, { method: 'PATCH', body: JSON.stringify({ body }) })
    : await api(`/repos/${repo}/issues/${num}/comments`, token, { method: 'POST', body: JSON.stringify({ body }) });
  if (!res.ok) throw Object.assign(new Error(`posting the comment failed (${res.status})`), { status: res.status });
  return existing ? 'updated' : 'created';
}

async function run(): Promise<void> {
  const token = input('token');
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8')) as PullEvent;
  const pr = event.pull_request;
  if (!pr) {
    command('warning', 'Review Map only runs on pull_request events. Nothing to do here.');
    return;
  }
  if (!token) throw new Error('No token. The default github.token should work; check the "token" input.');

  const failOn = input('fail-on', 'none').toLowerCase() as Level | 'none';
  if (failOn !== 'none' && !['low', 'medium', 'high', 'critical'].includes(failOn)) throw new Error(`fail-on must be none, low, medium, high or critical (got "${failOn}").`);

  const diff = await getDiff(repo, pr, token);
  const r = analyze(diff);
  const server = process.env.GITHUB_SERVER_URL ?? 'https://github.com';
  const isPublic = event.repository?.private === false && server === 'https://github.com';
  const [owner, name] = repo.split('/');
  const cheats = detectCheats(diff);
  const cheatPart = cheats.findings.some((f) => f.severity !== 'low') ? '\n' + formatCheatMarkdown(cheats) : '';
  const body = cheatPart + formatMarkdown(r, {
    marker: MARKER,
    blobBase: `${server}/${repo}/blob/${pr.head.sha}/`,
    mapUrl: isPublic ? `${SITE}#/pr/${owner}/${name}/${pr.number}` : undefined,
  });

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
      const how = await upsertComment(repo, pr.number, token, body);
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

  setOutput('level', r.level);
  setOutput('minutes', String(r.minutes));
  setOutput('files-to-review', String(reviewOrder(r).length));
  setOutput('flags', String(r.files.reduce((n, f) => n + f.findings.length, 0) + r.prFindings.length));

  if (failOn !== 'none' && atLeast(r, failOn)) {
    command('error', `Review Map rated this pull request "${LEVEL_LABEL[r.level]}" (${r.level}), which meets fail-on: ${failOn}.`);
    process.exitCode = 1;
  }
}

run().catch((err: unknown) => {
  command('error', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
