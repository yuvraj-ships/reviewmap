/**
 * The rules. Each one is plain data plus a small test, so anyone can read why something was
 * flagged and add rules for their own stack. No AI, no network: the same diff always gives
 * the same result.
 */
import type { Category, DiffLine, FileDiff, FileKind, Severity } from './types.js';

export interface Ctx {
  path: string;
  kind: FileKind;
  language: string;
}

interface Base {
  id: string;
  title: string;
  why: string;
  check: string;
  severity: Severity;
  category: Category;
}

export interface LineRule extends Base {
  scope: 'line';
  /** Which side of the diff to look at. Default: added lines. */
  on?: 'add' | 'del';
  test: RegExp;
  /** Only run on some files. */
  where?: (c: Ctx) => boolean;
  /** Ignore lines that also match this (e.g. obvious false positives). */
  unless?: RegExp;
}

export interface FileRule extends Base {
  scope: 'file';
  test: (f: FileDiff, c: Ctx) => boolean;
}

export type Rule = LineRule | FileRule;

const notTest = (c: Ctx) => c.kind !== 'test';
const isCode = (c: Ctx) => c.kind === 'code' || c.kind === 'migration' || c.kind === 'config';
const codeNotTest = (c: Ctx) => c.kind === 'code';
const ts = (c: Ctx) => c.language === 'TypeScript';
const added = (f: FileDiff) => f.hunks.flatMap((h) => h.lines.filter((l) => l.type === 'add'));
const removed = (f: FileDiff) => f.hunks.flatMap((h) => h.lines.filter((l) => l.type === 'del'));
const anyLine = (lines: DiffLine[], re: RegExp) => lines.some((l) => re.test(l.text));

const AUTH_PATH = /(^|\/|_|-)(auth|authn|authz|login|logout|session|sessions|jwt|oauth|sso|saml|password|passwd|permission|permissions|rbac|acl|role|roles|guard|guards|middleware|security|csrf|token|tokens|credential|credentials)(\/|\.|_|-|$)/i;
const MONEY_PATH = /(^|\/|_|-)(payment|payments|billing|invoice|invoices|checkout|refund|refunds|charge|charges|stripe|razorpay|paypal|braintree|wallet|ledger|subscription|subscriptions|pricing|price)(\/|\.|_|-|$)/i;

export const RULES: Rule[] = [
  // ------------------------------------------------------------------ security
  {
    scope: 'line', id: 'secret-in-code', category: 'security', severity: 4,
    title: 'Looks like a secret',
    why: 'A key, token or password written into the code ends up in git history for good.',
    check: 'Remove the secret, rotate it, and load it from the environment or a secret store.',
    test: /(AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,}|sk-(live|proj|ant)?[-_]?[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|\b(api[_-]?key|secret|passw(or)?d|token|auth)\w*\s*[:=]\s*["'][A-Za-z0-9_\-+/=]{12,}["'])/i,
    unless: /(process\.env|os\.environ|getenv|example|placeholder|your[_-]|xxx|<.*>|\$\{|dummy|changeme|test)/i,
  },
  {
    scope: 'line', id: 'eval', category: 'security', severity: 4,
    title: 'Runs code from a string',
    why: '`eval` and friends execute whatever text they get. If any of it comes from a user, they can run their own code.',
    check: 'Replace eval with a parser or a lookup table, or prove the input can never come from outside.',
    test: /\beval\s*\(|new Function\s*\(|\bexec\s*\(\s*(compile|input|request)|vm\.runIn(New)?Context/,
    where: notTest,
  },
  {
    scope: 'line', id: 'raw-html', category: 'security', severity: 3,
    title: 'Inserts raw HTML',
    why: 'Raw HTML skips escaping. If the content includes user input, this is a cross-site scripting hole.',
    check: 'Confirm the HTML is sanitized or fully under your control.',
    test: /\.innerHTML\s*=|\.outerHTML\s*=|dangerouslySetInnerHTML|v-html=|\{@html |\|\s*safe\b|mark_safe\(|html_safe|Html\.Raw\(|bypassSecurityTrust/,
    where: notTest,
  },
  {
    scope: 'line', id: 'sql-built-from-strings', category: 'security', severity: 3,
    title: 'SQL built from strings',
    why: 'Gluing values into SQL text is how SQL injection happens.',
    check: 'Use parameters or the query builder instead of string concatenation or interpolation.',
    test: /(\b(SELECT\b[^;]*?\bFROM|INSERT INTO|UPDATE\s+[\w."`]+\s+SET|DELETE FROM)\b[^;]*?(["'`]\s*\+|\+\s*["'`]|\$\{|%s|\{\w*\}|"\s*\.\s*\$|f["']))|(f["'][^"']*\b(SELECT|INSERT|UPDATE|DELETE)\b[^"']*\{)|(\.(raw|query|execute|exec)\(\s*`[^`]*\$\{)/i,
    where: notTest,
  },
  {
    scope: 'line', id: 'shell-command', category: 'security', severity: 3,
    title: 'Runs a shell command',
    why: 'Shell commands built from variables can be hijacked to run other commands.',
    check: 'Pass arguments as a list, never through a shell, and validate anything that comes from outside.',
    test: /\b(execSync|exec|spawn|spawnSync)\s*\(\s*(`[^`]*\$\{|[^)]*\+)|shell\s*=\s*True|os\.system\(|os\.popen\(|subprocess\.(call|run|Popen)\([^)]*(f["']|\+|format\()|Runtime\.getRuntime\(\)\.exec|exec\.Command\(\s*"(sh|bash)"/,
    where: notTest,
  },
  {
    scope: 'line', id: 'tls-disabled', category: 'security', severity: 4,
    title: 'Turns off certificate checks',
    why: 'Without TLS verification anyone on the network can read or change the traffic.',
    check: 'Remove this, or limit it to a local development flag that can never ship.',
    test: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED|verify\s*=\s*False|InsecureSkipVerify\s*:\s*true|CERT_NONE|setHostnameVerifier|TrustAllCerts|ssl_verify\s*[:=]\s*(false|0)/i,
  },
  {
    scope: 'line', id: 'cors-wide-open', category: 'security', severity: 3,
    title: 'Allows requests from any website',
    why: 'A wildcard CORS rule lets any site call this API from a visitor’s browser.',
    check: 'List the exact origins that need access, especially if cookies or tokens are involved.',
    test: /Access-Control-Allow-Origin['"]?\s*[,:]\s*['"]\*|origin\s*:\s*(true|['"]\*['"])|allow_origins\s*=\s*\[\s*['"]\*|AllowAllOrigins|CORS_ORIGIN_ALLOW_ALL\s*=\s*True|AllowAnyOrigin\(\)/,
  },
  {
    scope: 'line', id: 'csrf-off', category: 'security', severity: 3,
    title: 'Switches off CSRF protection',
    why: 'Without CSRF checks another site can submit forms or API calls as the logged-in user.',
    check: 'Make sure this endpoint is protected another way (token auth, SameSite cookies).',
    test: /csrf_exempt|csrf\s*:\s*false|\.csrf\(\)\.disable\(\)|csrf\(\s*\{\s*ignore|skip_before_action\s+:verify_authenticity_token|WTF_CSRF_ENABLED\s*=\s*False/,
  },
  {
    scope: 'line', id: 'unsafe-deserialize', category: 'security', severity: 3,
    title: 'Loads data in an unsafe way',
    why: 'These loaders can run code hidden inside the data they read.',
    check: 'Use a safe loader (json, yaml.safe_load) for anything that is not fully trusted.',
    test: /pickle\.loads?\(|yaml\.load\((?![^)]*SafeLoader)|\bunserialize\(|ObjectInputStream|Marshal\.load|BinaryFormatter|jsonpickle\.decode/,
  },
  {
    scope: 'line', id: 'weak-random', category: 'security', severity: 3,
    title: 'Predictable randomness for something secret',
    why: '`Math.random` and similar are guessable. Tokens, codes and IDs need a secure generator.',
    check: 'Use crypto.randomUUID / crypto.getRandomValues / secrets for anything security related.',
    test: /(token|secret|password|otp|nonce|salt|session|code|key)\w*\s*[:=][^;\n]*(Math\.random|random\.random|rand\(\)|new Random\()/i,
  },
  {
    scope: 'line', id: 'weak-hash', category: 'security', severity: 2,
    title: 'Old hash algorithm',
    why: 'MD5 and SHA-1 are broken for security. Fine for checksums, not for passwords or signatures.',
    check: 'If this protects passwords or signatures, switch to bcrypt/argon2 or SHA-256+.',
    test: /\b(md5|sha1)\s*\(|createHash\(\s*['"](md5|sha1)['"]|hashlib\.(md5|sha1)|MessageDigest\.getInstance\(\s*"(MD5|SHA-1)"/i,
  },
  {
    scope: 'file', id: 'auth-code', category: 'security', severity: 3,
    title: 'Changes login or permission code',
    why: 'Small mistakes here let the wrong people in.',
    check: 'Check who can call this now, and that every new route or action still requires the right permission.',
    test: (f, c) => c.kind === 'code' && AUTH_PATH.test(f.path),
  },

  // ------------------------------------------------------------------ money & data
  {
    scope: 'file', id: 'payment-code', category: 'money', severity: 3,
    title: 'Touches payments or billing',
    why: 'Bugs here cost real money and are hard to undo.',
    check: 'Walk through a charge, a refund and a failure. Check amounts, currency and idempotency.',
    test: (f, c) => (c.kind === 'code' || c.kind === 'migration') && MONEY_PATH.test(f.path),
  },
  {
    scope: 'line', id: 'money-float', category: 'money', severity: 3,
    title: 'Money handled as a decimal number',
    why: 'Floating point can’t store most cents exactly (0.1 + 0.2 ≠ 0.3), so totals drift.',
    check: 'Store money as integer minor units (cents/paise) or use a decimal type.',
    test: /(price|amount|total|balance|cost|fee|refund|charge|subtotal|tax)\w*[^;\n]*(parseFloat|toFixed\(|\bfloat\(|Number\(|\* ?0\.\d|\/ ?100\b)/i,
    where: isCode,
  },
  {
    scope: 'file', id: 'migration', category: 'data', severity: 3,
    title: 'Database migration',
    why: 'Migrations run against real data. Mistakes can lock tables or lose rows.',
    check: 'Can it run on a big table without downtime? Can it be rolled back? Is there a backup?',
    test: (f, c) => c.kind === 'migration' && f.status !== 'deleted',
  },
  {
    scope: 'line', id: 'destructive-sql', category: 'data', severity: 4,
    title: 'Deletes data or tables',
    why: 'DROP, TRUNCATE and unfiltered DELETE can’t be undone without a backup.',
    check: 'Confirm this is intended, backed up, and that nothing still reads this data.',
    test: /\b(DROP\s+(TABLE|COLUMN|DATABASE|SCHEMA|INDEX)|TRUNCATE\s+(TABLE\s+)?\w|ALTER\s+TABLE\s+\w+\s+DROP)\b|\bDELETE\s+FROM\s+[\w."`]+\s*(;|$|["'`])|\.drop_table\(|\.remove_column\(|dropTable\(|dropColumn\(|op\.drop_(table|column)\(/i,
  },
  {
    scope: 'line', id: 'not-null-no-default', category: 'data', severity: 2,
    title: 'New required column without a default',
    why: 'Adding NOT NULL without a default fails on tables that already have rows.',
    check: 'Add a default or backfill first, then add the constraint.',
    test: /ADD\s+(COLUMN\s+)?\w+\s+[\w()]+(?![^;]*DEFAULT)[^;]*NOT NULL|nullable\s*=\s*False(?![^)]*(default|server_default))|\.notNullable\(\)(?!.*defaultTo)/i,
  },

  // ------------------------------------------------------------------ tests
  {
    scope: 'line', id: 'test-skipped', category: 'tests', severity: 3,
    title: 'A test was switched off',
    why: 'Skipped tests stop protecting you, and they are easy to forget.',
    check: 'Is there a ticket to turn it back on? Should this PR fix the test instead?',
    test: /\b(it|test|describe|context)\.skip\(|\bx(it|describe|test)\(|@Disabled|@Ignore\b|@pytest\.mark\.skip|@unittest\.skip|\bt\.Skip\(|\bpending\(|#\[ignore\]/,
  },
  {
    scope: 'line', id: 'test-only', category: 'tests', severity: 2,
    title: '`.only` left in a test',
    why: 'With `.only`, the rest of the test file stops running, often silently in CI.',
    check: 'Remove `.only` before merging.',
    test: /\b(it|test|describe|context)\.only\(|\bf(it|describe)\(/,
  },
  {
    scope: 'line', id: 'assertion-removed', category: 'tests', severity: 2, on: 'del',
    title: 'An assertion was removed',
    why: 'Removing checks makes tests pass by testing less.',
    check: 'Make sure the behaviour is still checked somewhere, or that it really changed.',
    test: /\b(expect|assert\w*|should|require\.\w+)\s*[(.]/,
    where: (c) => c.kind === 'test',
  },
  {
    scope: 'file', id: 'test-file-deleted', category: 'tests', severity: 3,
    title: 'A test file was deleted',
    why: 'Whatever it covered is now untested unless the tests moved somewhere else.',
    check: 'Find where these cases are tested now.',
    test: (f, c) => c.kind === 'test' && f.status === 'deleted',
  },
  {
    scope: 'file', id: 'tests-shrank', category: 'tests', severity: 2,
    title: 'Tests got smaller',
    why: 'More test lines were removed than added in this file.',
    check: 'Check that coverage didn’t quietly drop.',
    test: (f, c) => c.kind === 'test' && f.status === 'modified' && f.deletions > 10 && f.deletions > f.additions * 2,
  },

  // ------------------------------------------------------------------ error handling
  {
    scope: 'line', id: 'empty-catch', category: 'errors', severity: 3,
    title: 'Errors are silently ignored',
    why: 'An empty catch hides failures. Things break later with no trace of why.',
    check: 'Log it, rethrow it, or handle it. At least leave a comment explaining why ignoring is safe.',
    test: /catch\s*(\([^)]*\))?\s*\{\s*\}|except(\s+\w[\w.]*)?(\s+as\s+\w+)?\s*:\s*pass\b|rescue\s*(=>\s*\w+)?\s*;?\s*(nil|end)\b|\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|null|undefined)\s*\)|if err != nil \{\s*\}|_ = err\b/,
    where: notTest,
  },
  {
    scope: 'file', id: 'error-handling-removed', category: 'errors', severity: 3,
    title: 'Error handling was removed',
    why: 'Code that used to catch failures no longer does.',
    check: 'What happens now when this call fails? Make sure the error is handled somewhere.',
    test: (f, c) => c.kind === 'code' && anyLine(removed(f), /\b(catch|except|rescue|recover\(\))\b|if err != nil/) && !anyLine(added(f), /\b(catch|except|rescue|recover\(\))\b|if err != nil/),
  },

  // ------------------------------------------------------------------ dependencies & supply chain
  {
    scope: 'line', id: 'install-script', category: 'dependencies', severity: 4,
    title: 'Install script added',
    why: 'Install scripts run automatically on every machine that installs the package. A favourite attack route.',
    check: 'Read exactly what the script runs and why it can’t be a normal build step.',
    test: /"(pre|post)?install"\s*:/,
    where: (c) => /package\.json$/.test(c.path),
  },
  {
    scope: 'line', id: 'new-dependency', category: 'dependencies', severity: 2,
    title: 'New dependency',
    why: 'Every package is code you now trust and have to keep updated.',
    check: 'Is it maintained and widely used? Is the name spelled right (typosquatting)? Could a few lines of our own code do instead?',
    test: /^\s*"(@[\w.-]+\/)?[\w.-]+"\s*:\s*"[~^>=<]*\d|^[A-Za-z][\w.-]*\s*(==|>=|~=|<=)\s*\d|^\s*require\s+[\w./-]+\s+v\d|^\s*[\w-]+\s*=\s*\{?\s*(version\s*=\s*)?"\d|^\s*<artifactId>|^\s*(implementation|api|compile)\s*\(?["'][\w.-]+:/,
    where: (c) => /(^|\/)(package\.json|requirements[^/]*\.txt|go\.mod|Cargo\.toml|pyproject\.toml|pom\.xml|build\.gradle(\.kts)?|Gemfile|composer\.json)$/.test(c.path),
    unless: /"(version|name|main|types|module|private|license|description|engines|node|npm|scripts)"\s*:/,
  },
  {
    scope: 'file', id: 'lockfile-churn', category: 'dependencies', severity: 1,
    title: 'Large lockfile change',
    why: 'Hundreds of lockfile lines usually mean many packages moved, not just the one you added.',
    check: 'Skim the dependency changes and make sure nothing unexpected was upgraded.',
    test: (f, c) => c.kind === 'lockfile' && f.additions + f.deletions > 400,
  },

  // ------------------------------------------------------------------ config & infra
  {
    scope: 'file', id: 'ci-workflow', category: 'config', severity: 3,
    title: 'Changes the CI pipeline',
    why: 'CI runs with secrets and deploy rights. A change here can leak them or skip checks.',
    check: 'Check which secrets it can read, which triggers run it, and that required checks still run.',
    test: (f) => /(^|\/)(\.github\/workflows\/|\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|\.circleci\/|bitbucket-pipelines\.yml)/.test(f.path),
  },
  {
    scope: 'line', id: 'pull-request-target', category: 'config', severity: 4,
    title: '`pull_request_target` trigger',
    why: 'This runs workflows from forks with access to your secrets. A known way to steal them.',
    check: 'Avoid it, or never check out and run the fork’s code in that workflow.',
    test: /pull_request_target/,
  },
  {
    scope: 'file', id: 'env-file', category: 'config', severity: 4,
    title: 'An .env file is committed',
    why: '.env files usually hold real secrets.',
    check: 'Remove it from git, add it to .gitignore, rotate anything inside, and commit a .env.example instead.',
    test: (f) => /(^|\/)\.env(\.[\w-]+)?$/.test(f.path) && !/\.(example|sample|template)$/.test(f.path) && f.status !== 'deleted',
  },
  {
    scope: 'line', id: 'container-root', category: 'config', severity: 3,
    title: 'Runs with too many permissions',
    why: 'Root users, privileged containers and world-writable files make any bug much worse.',
    check: 'Run as a non-root user and grant only the permissions needed.',
    test: /^\s*USER\s+root\b|--privileged|privileged:\s*true|chmod\s+(-R\s+)?777|"Action"\s*:\s*"\*"|"Resource"\s*:\s*"\*"|AdministratorAccess/,
  },
  {
    scope: 'file', id: 'infra', category: 'config', severity: 2,
    title: 'Infrastructure change',
    why: 'Changes to servers, containers or cloud resources affect every user at once.',
    check: 'Check the plan/diff of what will actually change in production.',
    test: (f) => /(\.tf|\.hcl)$|(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|k8s\/|kubernetes\/|helm\/|charts\/)/.test(f.path),
  },

  // ------------------------------------------------------------------ API changes
  {
    scope: 'file', id: 'public-api-changed', category: 'api', severity: 2,
    title: 'An exported function or type changed',
    why: 'Callers in other files (or other projects) may break.',
    check: 'Search for every caller and make sure they still pass the right arguments.',
    // A removed line that declared something public means its signature changed or it's gone.
    test: (f, c) =>
      c.kind === 'code' &&
      f.status === 'modified' &&
      anyLine(
        removed(f),
        /^\s*(export\s+(default\s+)?(async\s+)?(function|class|const|interface|type)\s+\w+|def\s+[a-z]\w*\s*\(|func\s+(\([^)]*\)\s*)?[A-Z]\w*\s*\(|public\s+[\w<>[\], ]+\s+\w+\s*\(|pub\s+(async\s+)?fn\s+\w+)/,
      ),
  },
  {
    scope: 'file', id: 'code-deleted', category: 'api', severity: 2,
    title: 'A source file was deleted',
    why: 'Anything that still imports it will break.',
    check: 'Search the codebase for imports of this file.',
    test: (f, c) => c.kind === 'code' && f.status === 'deleted',
  },

  // ------------------------------------------------------------------ hygiene (common in AI-written code)
  {
    scope: 'line', id: 'checks-disabled', category: 'hygiene', severity: 2,
    title: 'A safety check was switched off',
    why: 'Disabling the type checker or linter hides the problem instead of fixing it.',
    check: 'Fix the underlying type or lint error, or explain why it’s a false alarm.',
    test: /@ts-ignore|@ts-nocheck|@ts-expect-error|eslint-disable|# type:\s*ignore|# noqa|\/\/\s*nolint|#\[allow\(|@SuppressWarnings|# pylint:\s*disable|rubocop:disable|swiftlint:disable/,
  },
  {
    scope: 'line', id: 'any-type', category: 'hygiene', severity: 1,
    title: '`any` type',
    why: '`any` turns off type checking for everything it touches.',
    check: 'Give it a real type, or `unknown` with a check.',
    test: /:\s*any\b|\bas\s+any\b|<any>|Array<any>|Record<string,\s*any>/,
    where: ts,
  },
  {
    scope: 'line', id: 'debug-leftover', category: 'hygiene', severity: 1,
    title: 'Debug output left in',
    why: 'Leftover logs clutter output and can leak data into logs.',
    check: 'Remove it or use the project’s logger at the right level.',
    test: /\bconsole\.(log|debug|dir|table)\(|\bdebugger\b|^\s*print\(|\bfmt\.Print(ln|f)?\(|System\.(out|err)\.print|\bvar_dump\(|\bdd\(|\bdump\(|\bputs\s|\bpp\s|Debug\.Log\(|binding\.pry|\bbreakpoint\(\)|pdb\.set_trace/,
    where: codeNotTest,
  },
  {
    scope: 'line', id: 'todo-added', category: 'hygiene', severity: 1,
    title: 'New TODO',
    why: 'Unfinished work shipped as a comment tends to stay unfinished.',
    check: 'Is it fine to merge with this open? Link a ticket if not.',
    test: /\b(TODO|FIXME|HACK|XXX)\b/,
  },
  {
    scope: 'line', id: 'commented-code', category: 'hygiene', severity: 1,
    title: 'Commented-out code',
    why: 'Dead code in comments confuses the next reader. Git already remembers old code.',
    check: 'Delete it.',
    test: /^\s*(\/\/|#)\s*(const |let |var |return |if\s*\(|for\s*\(|import |from \w+ import|def |function |await |\w+\(.*\);\s*$|\w+\s*=\s*[^=])/,
    where: codeNotTest,
    unless: /^\s*#\s*(!|-\*-|type:|noqa|pragma|region|endregion|include|define)/,
  },
  {
    scope: 'line', id: 'network-call', category: 'hygiene', severity: 1,
    title: 'New network call',
    why: 'Network calls fail, time out and can be slow. They need timeouts and error handling.',
    check: 'Is there a timeout, a retry policy and handling for a failed response?',
    test: /\bfetch\(|\baxios(\.\w+)?\(|requests\.(get|post|put|delete|patch)\(|http\.(Get|Post|NewRequest)\(|HttpClient|urllib\.request|got\(|ky\(/,
    where: codeNotTest,
  },
  {
    scope: 'line', id: 'concurrency', category: 'hygiene', severity: 2,
    title: 'Concurrency',
    why: 'Code that runs at the same time can race, deadlock or run in an unexpected order.',
    check: 'Think about two requests hitting this at once. Is shared state protected?',
    test: /\bgo func\b|\bgo \w+\(|sync\.(Mutex|RWMutex|WaitGroup)|threading\.|\bThread\(|synchronized\s*\(|Promise\.all\(|asyncio\.gather|Lock\(\)|Semaphore|atomic\.|tokio::spawn|Task\.Run/,
    where: codeNotTest,
  },
  {
    scope: 'line', id: 'regex-change', category: 'hygiene', severity: 1,
    title: 'New regular expression',
    why: 'Regexes are easy to get subtly wrong, and some can freeze on long input.',
    check: 'Test it with edge cases: empty input, very long input, unicode.',
    test: /new RegExp\(|re\.(compile|match|search|sub|findall)\(|regexp\.MustCompile|Regex\(|(^|[=(,:]\s*)\/(?![/*])[^/\n]{6,}\/[gimsuy]*/,
    where: codeNotTest,
  },
  {
    scope: 'line', id: 'time-zone', category: 'hygiene', severity: 1,
    title: 'Dates and time zones',
    why: 'Date code breaks at midnight, month ends, daylight saving and in other time zones.',
    check: 'Check behaviour near midnight UTC and in a different time zone.',
    test: /new Date\(|Date\.now\(|datetime\.now\(|datetime\.utcnow\(|time\.Now\(|LocalDateTime|toLocale\w*String|getTimezoneOffset|moment\(|dayjs\(/,
    where: codeNotTest,
  },

  // ------------------------------------------------------------------ size
  {
    scope: 'file', id: 'big-file-change', category: 'size', severity: 2,
    title: 'Large change in one file',
    why: 'Reviews get much less careful after a few hundred lines.',
    check: 'Could this be split into smaller pull requests?',
    test: (f, c) => (c.kind === 'code' || c.kind === 'migration') && f.additions + f.deletions > 400,
  },
  {
    scope: 'file', id: 'executable', category: 'config', severity: 1,
    title: 'File made executable',
    why: 'A permission change is easy to miss in review.',
    check: 'Make sure this file is meant to be run directly.',
    test: (f) => !!f.modeChange && /755$/.test(f.modeChange.to),
  },
];

export const SEVERITY_LABEL: Record<Severity, string> = { 1: 'Glance', 2: 'Look', 3: 'Careful', 4: 'Critical' };
