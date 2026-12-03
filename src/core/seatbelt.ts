/**
 * The agent seatbelt: rules a coding agent's actions are checked against before they run.
 * It blocks the few things that can't be undone or that leak secrets, and explains why, so the
 * agent can take a safer route or hand the step to a person. Everything else goes through.
 */
import { findKeys, mask } from './ship/secrets.js';

export interface Stop {
  rule: string;
  /** Written to the agent: what was blocked, why, and what to do instead. */
  reason: string;
}

interface CommandRule {
  id: string;
  test: RegExp;
  unless?: RegExp;
  why: string;
}

const RM_TARGET = String.raw`(\/|\/\*|~|~\/|~\/\*|\$HOME|\$\{HOME\}|\*|\.|\.\/|\.\/\*|\.\.|\.\.\/|\.git|\.git\/|[A-Za-z]:\\?|C:\\Windows\S*|\/(etc|usr|var|bin|boot|home|Users|System)\S*)`;

export const COMMAND_RULES: CommandRule[] = [
  {
    id: 'rm-everything',
    test: new RegExp(String.raw`\brm\s+(-[a-zA-Z]*\s+)*(-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*|-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*|-r\s+-f|-f\s+-r|--recursive\s+--force|--force\s+--recursive)\s+(--\s+)?${RM_TARGET}(\s|;|&|\||$)`),
    why: 'This deletes a whole folder tree (the project, your home folder or the system) and it can’t be undone.',
  },
  {
    id: 'rm-everything',
    test: /\bRemove-Item\b(?=.*-Recurse)(?=.*-Force)[^|;]*\s(['"]?)(~|\$HOME|\$env:USERPROFILE|[A-Za-z]:\\?|\.|\*|\.git)\1(\s|$)/i,
    why: 'This deletes a whole folder tree and it can’t be undone.',
  },
  { id: 'disk-wipe', test: /\bmkfs(\.\w+)?\s|\bdd\s+[^|;]*of=\/dev\/(sd|nvme|disk|hd)|\bformat\s+[A-Za-z]:|\bdiskpart\b|:\(\)\s*\{\s*:\|:&\s*\};:/, why: 'This can wipe a disk or freeze the machine.' },
  { id: 'force-push', test: /\bgit\s+push\b[^;&|]*\s(--force(?!-with-lease|-if-includes)\b|-f\b|\+\S+)/, why: 'A force push rewrites history on the remote and can delete other people’s work.' },
  { id: 'delete-remote-branch', test: /\bgit\s+push\b[^;&|]*\s(--delete\b|-d\b|\S+\s+:\S+)/, why: 'This deletes a branch on the remote.' },
  { id: 'discard-work', test: /\bgit\s+(reset\s+[^;&|]*--hard|clean\s+-[a-zA-Z]*f|checkout\s+(--\s+)?\.(\s|$)|restore\s+(--\s+|--worktree\s+)?\.(\s|$)|stash\s+(drop|clear))/, why: 'This throws away uncommitted work, which git can’t get back.' },
  { id: 'rewrite-history', test: /\bgit\s+(filter-branch|filter-repo)\b|\bgit\s+update-ref\s+-d\b|\bgit\s+reflog\s+expire\b/, why: 'This rewrites or deletes git history.' },
  { id: 'skip-hooks', test: /\bgit\s+(commit|push|merge|rebase)\b[^;&|]*\s--no-verify\b|\bHUSKY=0\b/, why: '--no-verify skips the project’s hooks, which usually run the tests and checks.' },
  {
    id: 'drop-data',
    test: /\b(DROP\s+(DATABASE|SCHEMA|TABLE)|TRUNCATE\s+(TABLE\s+)?\w|DELETE\s+FROM\s+\w+\s*(;|"|'|$))|\bdropdb\b|\bFLUSHALL\b|\bFLUSHDB\b|\bprisma\s+(migrate\s+reset|db\s+push\b[^;&|]*--(force-reset|accept-data-loss))|\bsupabase\s+db\s+reset\b[^;&|]*--(linked|db-url)|\brails\s+db:(drop|reset|schema:load)|\bmanage\.py\s+flush\b|\bdrizzle-kit\s+drop\b|\bmongo\w*\b[^;&|]*dropDatabase/i,
    why: 'This deletes data from a database. If it points at a real database, the data is gone.',
  },
  { id: 'destroy-infra', test: /\bterraform\s+(destroy|apply\b[^;&|]*-auto-approve)|\bpulumi\s+destroy|\bkubectl\s+delete\b|\baws\s+s3\s+(rb|rm\b[^;&|]*--recursive)|\baws\s+\w+\s+(delete|terminate)-|\bgcloud\b[^;&|]*\sdelete\b|\baz\s+\w+(\s+\w+)?\s+delete\b|\b(fly|flyctl)\s+(apps\s+)?destroy|\bheroku\s+apps:destroy|\bvercel\s+(remove|rm)\b|\bnetlify\s+sites:delete|\bfirebase\s+(firestore:delete|database:remove|projects:delete)/, why: 'This deletes cloud resources or applies infrastructure changes with no review.' },
  { id: 'publish', test: /\b(npm|pnpm|bun)\s+publish\b|\byarn\s+(npm\s+)?publish\b|\bcargo\s+publish\b|\btwine\s+upload\b|\bpoetry\s+publish\b|\bgem\s+push\b|\bdocker\s+push\b|\bgh\s+release\s+create\b|\bvercel\b[^;&|]*\s--prod\b|\bnetlify\s+deploy\b[^;&|]*--prod\b|\bfirebase\s+deploy\b|\bfly(ctl)?\s+deploy\b|\bwrangler\s+(deploy|publish)\b|\beas\s+submit\b/, why: 'This publishes or deploys to real users. That should be a person’s decision.' },
  { id: 'pipe-to-shell', test: /\b(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(ba|z|da)?sh\b|\b(iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^|;]*\|\s*iex\b|\biex\s*\(\s*(iwr|irm|New-Object\s+Net\.WebClient)/i, why: 'This downloads a script from the internet and runs it without anyone reading it.' },
  {
    id: 'read-secrets',
    test: /\b(cat|less|more|head|tail|bat|type|Get-Content|gc|nl|strings|xxd|od|base64)\s+([^|;&]*[\s/\\'"])?(\.env(\.[\w-]+)?|id_(rsa|ed25519|ecdsa|dsa)|\.npmrc|\.pypirc|\.netrc|credentials(\.json)?|\.aws[\\/]\w+|\.ssh[\\/]\S+|service[-_]?account[\w-]*\.json|\.pgpass)(['"\s]|$)/i,
    unless: /\.env\.(example|sample|template|defaults?|dist)\b|\.pub\b/i,
    why: 'This prints a file full of secrets (API keys, passwords, SSH keys) into the AI conversation, where it gets logged and sent to the model provider.',
  },
  { id: 'read-secrets', test: /^\s*(printenv|env|set|Get-ChildItem\s+env:|gci\s+env:|dir\s+env:)\s*(\||;|&|$)|\bprintenv\s*(\||$)|\benv\s*\|\s*(grep|sort|less|cat)/i, why: 'This prints every environment variable, including secret keys, into the AI conversation.' },
  { id: 'sudo', test: /(^|[;&|]\s*)sudo\s/, why: 'This asks for admin rights on your machine.' },
  { id: 'open-permissions', test: /\bchmod\s+(-R\s+)?(0?777|a\+rwx)\b|\bchown\s+-R\s+\S+\s+\/(\s|$)/, why: 'This makes files writable by every user on the machine.' },
  { id: 'kill-everything', test: /\bkill\s+-9\s+-1\b|\bkillall\s+-9\b|\bpkill\s+-9\s+-u\b|\bshutdown\b|\breboot\b|\bStop-Computer\b|\bRestart-Computer\b/, why: 'This stops every process or shuts the machine down.' },
];

/** Check a shell command an agent is about to run. */
export function checkCommand(command: string): Stop | undefined {
  // Heredoc bodies and quoted commit messages are text, not commands.
  const cmd = command.replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\1\b/g, '').replace(/\s-m\s+(["'])[\s\S]*?\1/g, ' -m ""');
  for (const r of COMMAND_RULES) {
    if (!r.test.test(cmd) || r.unless?.test(cmd)) continue;
    return {
      rule: r.id,
      reason: `Blocked by reviewmap seatbelt (${r.id}). ${r.why} Don't try to get around this with a different command. If this step is really needed, tell the user exactly what you wanted to run and why, and let them run it themselves.`,
    };
  }
  return undefined;
}

const SENSITIVE_PATH = /(^|[\\/])(\.git[\\/](?!info[\\/]exclude$)|\.ssh[\\/]|\.aws[\\/]|\.gnupg[\\/]|\.kube[\\/]config$|\.docker[\\/]config\.json$|\.config[\\/]gcloud[\\/])|(^|[\\/])(\.bashrc|\.zshrc|\.bash_profile|\.profile|\.zprofile|Microsoft\.PowerShell_profile\.ps1)$|^\/etc\/|^[A-Za-z]:[\\/]Windows[\\/]/i;
const ENV_FILE = /(^|[\\/])\.env(\.[\w.-]+)?$/;
const ENV_TEMPLATE = /\.env\.(example|sample|template|defaults?|dist)$/i;
const CODE_FILE = /\.(m?[jt]sx?|cjs|py|rb|go|rs|java|kt|swift|php|cs|vue|svelte|astro|dart|html|ya?ml|json|toml|sql|sh|tf)$/i;

/**
 * Check a file an agent is about to write. `envIgnored` says whether git ignores that path
 * (only needed for .env files).
 */
export function checkWrite(path: string, content: string, envIgnored?: boolean): Stop | undefined {
  const p = path.replace(/\\/g, '/');
  if (SENSITIVE_PATH.test(path) || SENSITIVE_PATH.test(p))
    return { rule: 'sensitive-file', reason: `Blocked by reviewmap seatbelt (sensitive-file). ${path} is outside what a coding task should touch (git internals, SSH or cloud credentials, shell startup files or system files). Ask the user to make this change themselves if it is really needed.` };

  if (ENV_FILE.test(p) && !ENV_TEMPLATE.test(p)) {
    if (envIgnored === false)
      return { rule: 'env-not-ignored', reason: `Blocked by reviewmap seatbelt (env-not-ignored). ${path} is not in .gitignore, so secrets written to it would be committed. Add ".env*" (and "!.env.example") to .gitignore first, then try again.` };
    return undefined; // .env is where secrets belong.
  }

  if (CODE_FILE.test(p) || !/\.\w+$/.test(p)) {
    for (const line of content.split(/\r?\n/)) {
      const hit = findKeys(line).find((k) => k.kind.id !== 'stripe-test');
      if (hit && !/process\.env|import\.meta\.env|os\.environ|getenv|Deno\.env/.test(line))
        return {
          rule: 'secret-in-code',
          reason: `Blocked by reviewmap seatbelt (secret-in-code). This would write a real ${hit.kind.name} (${mask(hit.value)}) into ${path}. Keys in code end up in git history and in browsers. Read it from an environment variable instead (for example ${hit.kind.env}), put the value in .env, and make sure .env is in .gitignore.`,
        };
    }
  }
  return undefined;
}
