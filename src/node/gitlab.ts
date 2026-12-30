/**
 * Review Map in a GitLab merge request pipeline: posts or updates one comment, writes the interactive map as
 * a single HTML file for the job's artifacts, and applies the team's rules from the target branch's .reviewmap.json.
 * The diff comes from the runner's own git checkout. Code from the merge request is read, never run.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { CONFIG_FILE, loadConfig, type LoadedConfig } from '../core/config.js';
import { embedReport, mergeRequestWords } from '../core/embedded.js';
import type { Project } from '../core/ship/index.js';
import { LEVEL_LABEL, atLeast, raise, verdict } from '../core/summary.js';
import type { Level } from '../core/types.js';
import { findWatched } from '../core/watch.js';
import { checkedOut } from './checkout.js';
import { GitLab, type DiffVersion, type GitLabUser, type MergeRequest, type Note } from './gitlab-api.js';
import { reviewerRequest } from './prcomment.js';
import { buildReport, sinceMarkdown, type ReviewReport } from './report.js';
import { collectProject } from './ship.js';

export const MARKER = '<!-- reviewmap-gitlab -->';
const TOKEN = 'REVIEWMAP_TOKEN';
const PARTS = ['since', 'scope', 'split', 'describe', 'launch-check', 'reviewers'] as const;
const LEVELS: Level[] = ['low', 'medium', 'high', 'critical'];

const HELP = `Review Map for GitLab merge request pipelines

Options
      --map <file>       write the full interactive map as one HTML file (keep it as an artifact)
      --no-comment       don't comment on the merge request
      --fail-on <level>  fail at this level or above: low, medium, high or critical.
                         "team.block" in ${CONFIG_FILE} does the same and more
      --skip <parts>     leave parts out, comma-separated: ${PARTS.join(', ')}

${TOKEN}  a project or group access token with the "api" scope, to comment and ask for reviewers

Exit codes: 0 fine, 1 blocked by the rules, 2 something went wrong (like a comment that couldn't be posted)
`;

export interface Io {
  env: Record<string, string | undefined>;
  cwd: string;
  /** The map page without data (action/report.html). */
  template: () => string;
  log: (line: string) => void;
}

/** GitLab runs comment lines like "/merge" as commands, with the token's rights. File names and titles aren't ours, so none may start a line. */
export const noQuickActions = (markdown: string) => markdown.replace(/^([^\S\n]*)\/(?=\w)/gm, '$1\\/');

const say = (err: unknown) => (err instanceof Error ? err.message : String(err));
const isBot = (u: GitLabUser) => /^(project|group)_\d+_bot/.test(u.username) || /^(ghost|alert-bot|support-bot)$/i.test(u.username);

/** The latest review by a person who isn't the author: an approval, or a comment on a line. */
export function lastReview(notes: Note[], versions: DiffVersion[], authorId: number, meId: number): { who: string; version: DiffVersion } | undefined {
  const byDate = [...versions].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  for (const n of [...notes].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    if (n.author.id === authorId || n.author.id === meId || isBot(n.author)) continue;
    const version =
      n.system && n.body.startsWith('approved this merge request')
        ? byDate.find((v) => Date.parse(v.created_at) <= Date.parse(n.created_at))
        : !n.system && n.type === 'DiffNote'
          ? byDate.find((v) => v.head_commit_sha === n.position?.head_sha)
          : undefined;
    if (version) return { who: n.author.username, version };
  }
  return undefined;
}

function gitIn(cwd: string) {
  const run = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  let lastError = '';
  const ok = (...args: string[]) => {
    try {
      run(...args);
      return true;
    } catch (err) {
      lastError = String((err as { stderr?: string }).stderr ?? '').trim();
      return false;
    }
  };
  const has = (sha: string) => ok('cat-file', '-e', `${sha}^{commit}`);
  // Runners usually check out a few commits only. --depth on a full clone would cut its history, so only then.
  const depth = () => (run('rev-parse', '--is-shallow-repository').trim() === 'true' ? ['--depth=1'] : []);
  const fetch = (what: string) => ok('fetch', '--quiet', '--no-tags', ...depth(), 'origin', what);
  return {
    /** Get a commit if the runner didn't. */
    need(sha: string) {
      if (!has(sha) && !(fetch(sha) && has(sha))) throw new Error(`Can't get commit ${sha.slice(0, 8)} from the repository. If git's reason below doesn't help, try GIT_DEPTH: 0 for this job.\n${lastError}`);
    },
    /** The newest commit of a branch on origin. */
    tip: (branch: string) => (fetch(`refs/heads/${branch}`) ? run('rev-parse', 'FETCH_HEAD').trim() : undefined),
    /** Both ends are known, so no history is needed. */
    diff: (from: string, to: string) => run('diff', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '-M', from, to),
    file: (sha: string, path: string) => (ok('cat-file', '-e', `${sha}:${path}`) ? run('show', `${sha}:${path}`) : undefined),
  };
}

export async function runGitLab(argv: string[], io: Io): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      map: { type: 'string' },
      'no-comment': { type: 'boolean' },
      'fail-on': { type: 'string' },
      skip: { type: 'string', default: '' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    io.log(HELP);
    return 0;
  }
  const failOn = values['fail-on'] as Level | undefined;
  if (failOn && !LEVELS.includes(failOn)) throw new Error(`Unknown level "${failOn}". Use ${LEVELS.join(', ')}.`);
  const skip = values.skip!.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = skip.filter((s) => !(PARTS as readonly string[]).includes(s));
  if (unknown.length) throw new Error(`Can't skip "${unknown.join(', ')}". Use ${PARTS.join(', ')}.`);
  const wants = (part: (typeof PARTS)[number]) => !skip.includes(part);

  const { env, cwd } = io;
  if (!env.CI_MERGE_REQUEST_IID) throw new Error('This isn\'t a merge request pipeline. Add this to the job: rules: [{ if: $CI_PIPELINE_SOURCE == "merge_request_event" }]');
  const need = (name: string) => {
    const v = env[name];
    if (!v) throw new Error(`${name} is empty. Is this a GitLab merge request pipeline?`);
    return v;
  };
  const iid = env.CI_MERGE_REQUEST_IID;
  const base = need('CI_MERGE_REQUEST_DIFF_BASE_SHA');
  // In a merged results pipeline CI_COMMIT_SHA is a temporary merge commit, and this is the branch's own.
  const head = env.CI_MERGE_REQUEST_SOURCE_BRANCH_SHA || need('CI_COMMIT_SHA');
  const target = need('CI_MERGE_REQUEST_TARGET_BRANCH_NAME');
  const projectId = need('CI_MERGE_REQUEST_PROJECT_ID');
  const fromFork = !!env.CI_PROJECT_ID && env.CI_PROJECT_ID !== projectId;

  let trouble = false;
  const warn = (text: string) => {
    trouble = true;
    io.log(`WARNING: ${text}`);
  };

  const git = gitIn(cwd);
  git.need(base);
  git.need(head);
  const diff = git.diff(base, head);

  // From the target branch, so a merge request can't loosen its own checks. A fork's copy of that branch isn't
  // trusted; the commit it started from belongs to the target's history.
  const tip = fromFork ? undefined : git.tip(target);
  const configText = git.file(tip ?? base, CONFIG_FILE);
  const config: LoadedConfig = loadConfig(configText);
  io.log(configText === undefined ? `No ${CONFIG_FILE} on ${target} yet, so the defaults apply.` : `Using ${CONFIG_FILE} from ${tip ? target : `${base.slice(0, 8)}, where this branch left ${target}`}.`);
  if (configText === undefined && git.file(head, CONFIG_FILE) !== undefined) io.log(`This merge request adds ${CONFIG_FILE}. It counts once it's merged.`);
  for (const e of config.errors) warn(`${CONFIG_FILE}: ${e}`);

  // The API is only for comments and reviewers. Without a token the report and the rules still work.
  const token = env[TOKEN]?.trim();
  const comment = !values['no-comment'];
  let api: GitLab | undefined;
  let mr: MergeRequest | undefined;
  let me: GitLabUser | undefined;
  let notes: Note[] = [];
  if (token) {
    api = new GitLab(need('CI_API_V4_URL'), token, projectId, iid);
    try {
      [mr, me, notes] = await Promise.all([api.mergeRequest(), api.me(), api.notes()]);
    } catch (err) {
      warn(`Can't use the GitLab API, so there's no comment. ${say(err)}`);
      api = undefined;
    }
  } else if (comment) {
    const text = `No ${TOKEN}, so there's no comment on the merge request.`;
    if (fromFork) io.log(`${text} That's normal for merge requests from forks.`);
    else warn(`${text} Add a project access token with the "api" scope as a masked CI/CD variable. If you did, make sure it isn't "protected": those are hidden from unprotected branches.`);
  }

  const watched = await findWatched(diff, config, (path) => git.file(head, path));

  let since: ReturnType<typeof sinceMarkdown> | undefined;
  if (api && mr && me && wants('since')) {
    try {
      const last = lastReview(notes, await api.versions(), mr.author.id, me.id);
      if (last && last.version.head_commit_sha !== head) {
        const { base_commit_sha: b, head_commit_sha: h } = last.version;
        git.need(b);
        git.need(h);
        since = sinceMarkdown({ who: last.who, sha: h }, git.diff(b, h), diff, config, watched);
      }
    } catch (err) {
      io.log(`Skipped "since the last review": ${say(err)}`);
    }
  }

  let project: Project | undefined;
  if (wants('launch-check')) {
    if (checkedOut(cwd, head)) project = collectProject(cwd);
    else warn(`Skipped the launch check: ${cwd} isn't checked out at ${head.slice(0, 8)}.`);
  }

  // The link works as soon as the job has uploaded its artifacts.
  const mapFile = values.map ? resolve(cwd, values.map) : undefined;
  const inside = mapFile && relative(env.CI_PROJECT_DIR || cwd, mapFile);
  const mapUrl = inside && !inside.startsWith('..') && !isAbsolute(inside) && env.CI_JOB_URL ? `${env.CI_JOB_URL}/artifacts/file/${inside.split(sep).map(encodeURIComponent).join('/')}` : undefined;

  const title = mr?.title ?? env.CI_MERGE_REQUEST_TITLE ?? '';
  const description = mr?.description ?? env.CI_MERGE_REQUEST_DESCRIPTION ?? '';
  const report = buildReport({
    diff,
    config,
    watched,
    title,
    description,
    author: mr?.author.username,
    blobBase: `${env.CI_MERGE_REQUEST_SOURCE_PROJECT_URL || need('CI_PROJECT_URL')}/-/blob/${head}/`,
    marker: MARKER,
    project,
    since: since?.markdown,
    scope: wants('scope'),
    split: wants('split'),
    describe: wants('describe'),
    words: mergeRequestWords,
  });
  const { checks, blocked } = report;
  // The level the comment and the report show: a critical launch check problem makes the change critical.
  const r = raise(report.r, [...(checks?.launch ?? []), ...(checks?.breaks ?? [])]);
  if (report.checksError) warn(`Skipped the launch check: ${report.checksError}`);
  if (failOn && atLeast(r, failOn)) blocked.push(`the change is rated ${r.level}, and this job fails at ${failOn}`);

  io.log(`${LEVEL_LABEL[r.level]}: ${verdict(r)}`);

  if (mapFile) {
    const html = embedReport(io.template(), {
      diff,
      config: config.raw,
      watched,
      mergeRequest: true,
      label: `${env.CI_MERGE_REQUEST_PROJECT_PATH ?? projectId}!${iid}`,
      url: mr?.web_url ?? (env.CI_MERGE_REQUEST_PROJECT_URL && `${env.CI_MERGE_REQUEST_PROJECT_URL}/-/merge_requests/${iid}`),
      task: `${title}\n${description.replace(/<!--[\s\S]*?-->/g, '').trim()}`.trim(),
      branches: { base: target, head: env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME },
      since: since?.since,
      blocked,
      checks: checks && { launch: checks.launch, breaks: checks.breaks },
    });
    mkdirSync(dirname(mapFile), { recursive: true });
    writeFileSync(mapFile, html);
    io.log(`Map: ${mapUrl ?? mapFile}`);
  }

  if (api && mr && me && comment) {
    // Only our own: another account's comment can't be edited, and may only quote the marker.
    const old = notes.find((n) => n.author.id === me.id && n.body.includes(MARKER));
    const body = noQuickActions(report.markdown(old?.body, { mapUrl }));
    try {
      if (old) await api.updateNote(old.id, body);
      else await api.createNote(body);
      io.log(`Comment ${old ? 'updated' : 'created'}.`);
    } catch (err) {
      warn(`No comment: ${say(err)}`);
    }
  }
  if (api && mr && wants('reviewers')) await askReviewers(api, mr, report, warn, io.log);

  if (blocked.length) {
    io.log(`Blocked: ${blocked.join('; ')}.`);
    return 1;
  }
  return trouble ? 2 : 0;
}

/** Add the people from "team.reviewers". Reviewers who are already there stay. */
async function askReviewers(api: GitLab, mr: MergeRequest, report: ReviewReport, warn: (s: string) => void, log: (s: string) => void) {
  const now = mr.reviewers ?? [];
  const wanted = reviewerRequest(report.team);
  if (wanted.team_reviewers.length) log('GitLab groups can’t be reviewers, so they are only mentioned in the comment.');
  const names = wanted.reviewers.filter((p) => !now.some((u) => u.username.toLowerCase() === p.toLowerCase()));
  if (!names.length) return;
  try {
    const found = await Promise.all(names.map((n) => api.user(n)));
    const missing = names.filter((_, i) => !found[i]);
    if (missing.length) warn(`No GitLab user called ${missing.join(', ')} ("team.reviewers" in ${CONFIG_FILE}).`);
    const add = found.filter((u): u is GitLabUser => !!u);
    if (!add.length) return;
    const after = (await api.setReviewers([...now, ...add].map((u) => u.id))).reviewers ?? [];
    const added = add.filter((u) => after.some((x) => x.id === u.id));
    const left = add.filter((u) => !added.includes(u));
    if (added.length) log(`Asked for reviews from ${added.map((u) => u.username).join(', ')}.`);
    if (left.length) log(`GitLab didn't add ${left.map((u) => u.username).join(', ')} as reviewer: they need access to the project, and GitLab Free allows one reviewer. The comment still mentions them.`);
  } catch (err) {
    warn(`Couldn't ask for reviewers: ${say(err)}`);
  }
}

export const readTemplate = (url: URL) => readFileSync(url, 'utf8');
