// src/node/action.ts
import { execFileSync as execFileSync5 } from "child_process";
import { appendFileSync, mkdirSync as mkdirSync3, readFileSync as readFileSync4, writeFileSync as writeFileSync4 } from "fs";
import { basename as basename2, dirname as dirname3, resolve as resolve3 } from "path";

// src/core/diff.ts
var HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;
function unquote(p) {
  if (p.startsWith('"') && p.endsWith('"')) {
    const inner = p.slice(1, -1).replace(/\\(\d{3})/g, (_, o2) => String.fromCharCode(parseInt(o2, 8)));
    try {
      return decodeURIComponent(escape(inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\")));
    } catch {
      return inner;
    }
  }
  return p;
}
var stripPrefix = (p) => p === "/dev/null" ? p : unquote(p.trim()).replace(/^[ab]\//, "");
function newFile(oldPath = "", newPath = "") {
  return { oldPath, newPath, path: newPath || oldPath, status: "modified", binary: false, hunks: [], additions: 0, deletions: 0 };
}
function parseDiff(text) {
  const files = [];
  let file;
  let hunk;
  let oldNo = 0;
  let newNo = 0;
  let oldLeft = 0;
  let newLeft = 0;
  const finish = () => {
    if (!file) return;
    file.path = file.status === "deleted" ? file.oldPath : file.newPath || file.oldPath;
    if (file.oldPath === "/dev/null") file.status = "added";
    if (file.newPath === "/dev/null") {
      file.status = "deleted";
      file.path = file.oldPath;
    }
    if (file.status === "modified" && file.oldPath && file.newPath && file.oldPath !== file.newPath) file.status = "renamed";
    files.push(file);
    file = void 0;
    hunk = void 0;
  };
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const c = line[0];
      if (c === "+" && newLeft > 0) {
        hunk.lines.push({ type: "add", text: line.slice(1), newNo: newNo++ });
        newLeft--;
        file.additions++;
        continue;
      }
      if (c === "-" && oldLeft > 0) {
        hunk.lines.push({ type: "del", text: line.slice(1), oldNo: oldNo++ });
        oldLeft--;
        file.deletions++;
        continue;
      }
      if ((c === " " || line === "") && oldLeft > 0 && newLeft > 0) {
        hunk.lines.push({ type: "ctx", text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
        oldLeft--;
        newLeft--;
        continue;
      }
      if (c === "\\") continue;
      oldLeft = newLeft = 0;
    }
    if (line.startsWith("\\")) continue;
    if (line.startsWith("diff --git ")) {
      finish();
      const m = /^diff --git (".*?"|\S+) (".*?"|\S+)$/.exec(line);
      file = newFile(m ? stripPrefix(m[1]) : "", m ? stripPrefix(m[2]) : "");
      continue;
    }
    if (line.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ")) {
      const oldP = stripPrefix(line.slice(4).split("	")[0]);
      const newP = stripPrefix(lines[i + 1].slice(4).split("	")[0]);
      if (!file || file.hunks.length) {
        finish();
        file = newFile(oldP, newP);
      } else {
        file.oldPath = oldP;
        file.newPath = newP;
      }
      i++;
      continue;
    }
    if (!file) continue;
    if (line.startsWith("new file mode")) file.status = "added";
    else if (line.startsWith("deleted file mode")) file.status = "deleted";
    else if (line.startsWith("rename from ")) {
      file.oldPath = line.slice(12);
      file.status = "renamed";
    } else if (line.startsWith("rename to ")) file.newPath = line.slice(10);
    else if (line.startsWith("old mode ")) file.modeChange = { from: line.slice(9), to: file.modeChange?.to ?? "" };
    else if (line.startsWith("new mode ")) file.modeChange = { from: file.modeChange?.from ?? "", to: line.slice(9) };
    else if (line.startsWith("Binary files") || line.startsWith("GIT binary patch")) file.binary = true;
    else {
      const m = HUNK.exec(line);
      if (m) {
        oldNo = Number(m[1]);
        newNo = Number(m[3]);
        oldLeft = m[2] === void 0 ? 1 : Number(m[2]);
        newLeft = m[4] === void 0 ? 1 : Number(m[4]);
        hunk = { header: line, section: m[5]?.trim() ?? "", oldStart: oldNo, newStart: newNo, lines: [] };
        file.hunks.push(hunk);
      }
    }
  }
  finish();
  return files.filter((f) => f.path);
}

// src/core/classify.ts
var LANG = {
  ts: "TypeScript",
  tsx: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  py: "Python",
  go: "Go",
  rs: "Rust",
  java: "Java",
  kt: "Kotlin",
  kts: "Kotlin",
  scala: "Scala",
  rb: "Ruby",
  php: "PHP",
  cs: "C#",
  swift: "Swift",
  c: "C",
  h: "C",
  cpp: "C++",
  cc: "C++",
  hpp: "C++",
  dart: "Dart",
  ex: "Elixir",
  exs: "Elixir",
  vue: "Vue",
  svelte: "Svelte",
  astro: "Astro",
  sql: "SQL",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  ps1: "PowerShell",
  yml: "YAML",
  yaml: "YAML",
  json: "JSON",
  toml: "TOML",
  ini: "INI",
  xml: "XML",
  tf: "Terraform",
  hcl: "Terraform",
  md: "Markdown",
  mdx: "Markdown",
  rst: "Text",
  txt: "Text",
  html: "HTML",
  css: "CSS",
  scss: "CSS",
  less: "CSS",
  graphql: "GraphQL",
  gql: "GraphQL",
  proto: "Protobuf",
  prisma: "Prisma"
};
function language(path) {
  const base = path.split("/").pop() ?? path;
  if (/^Dockerfile/i.test(base)) return "Docker";
  if (/^Makefile$/i.test(base)) return "Make";
  if (/^\.env/.test(base)) return "Env";
  const ext = base.includes(".") ? base.split(".").pop().toLowerCase() : "";
  return LANG[ext] ?? (ext ? ext.toUpperCase() : "Text");
}
var LOCKFILES = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum|mix\.lock|pubspec\.lock|Podfile\.lock|packages\.lock\.json|gradle\.lockfile)$/i;
var GENERATED = /(^|\/)(dist|build|out|coverage|vendor|node_modules|\.next|__generated__|generated)\/|\.(min\.(js|css)|map|snap|pb\.go|g\.dart|freezed\.dart)$|(^|\/)__snapshots__\/|_pb2(_grpc)?\.py$|\.generated\.\w+$/i;
var TEST = /(^|\/)(tests?|__tests__|spec|specs|e2e|cypress|playwright)\/|[._-](test|spec)\.\w+$|_test\.(go|py|rb|exs)$|(^|\/)test_[^/]+\.py$|Tests?\.(cs|java|kt|swift)$/i;
var MIGRATION = /(^|\/)(migrations?|migrate|alembic\/versions|db\/migrate|prisma\/migrations|flyway|liquibase)\/|\.sql$/i;
var CONFIG_DIR = /(^|\/)(\.github\/workflows|\.circleci|k8s|kubernetes|helm|charts|deploy|infra|terraform)\//i;
var CONFIG = /(^|\/)(\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|bitbucket-pipelines\.yml|Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|\.env[^/]*|[^/]+\.tf|[^/]+\.hcl|serverless\.ya?ml|vercel\.json|netlify\.toml|nginx[^/]*\.conf|[^/]*config[^/]*\.(js|ts|json|ya?ml|toml)|settings\.py|application\.(ya?ml|properties)|package\.json|pyproject\.toml|requirements[^/]*\.txt|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|Gemfile|composer\.json|tsconfig[^/]*\.json)$/i;
var DOCS = /\.(md|mdx|rst|txt|adoc)$|(^|\/)(docs?|documentation)\/|(^|\/)(LICENSE|CHANGELOG|AUTHORS|CODEOWNERS)/i;
var PROSE = /\.(md|markdown|rst|adoc)$/i;
var ASSET = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff|mp4|mov|webm|mp3|wav|ogg|woff2?|ttf|otf|eot|pdf|zip|gz|jar)$/i;
var isProse = (path) => PROSE.test(path);
function kindOf(f) {
  const p = f.path;
  if (LOCKFILES.test(p)) return "lockfile";
  if (GENERATED.test(p)) return "generated";
  if (f.binary || ASSET.test(p)) return "asset";
  if (isProse(p)) return "docs";
  if (TEST.test(p)) return "test";
  if (MIGRATION.test(p)) return "migration";
  if (CONFIG_DIR.test(p) || CONFIG.test(p)) return "config";
  if (DOCS.test(p)) return "docs";
  return "code";
}
function whitespaceOnly(f) {
  if (!f.hunks.length || f.status !== "modified") return false;
  const norm2 = (t) => t.replace(/\s+/g, "");
  const removed2 = f.hunks.flatMap((h) => h.lines.filter((l) => l.type === "del").map((l) => norm2(l.text))).filter(Boolean);
  const added2 = f.hunks.flatMap((h) => h.lines.filter((l) => l.type === "add").map((l) => norm2(l.text))).filter(Boolean);
  if (!removed2.length && !added2.length) return true;
  return removed2.join("") === added2.join("");
}

// src/core/rules.ts
var notTest = (c) => c.kind !== "test";
var isCode = (c) => c.kind === "code" || c.kind === "migration" || c.kind === "config";
var codeNotTest = (c) => c.kind === "code";
var ts = (c) => c.language === "TypeScript";
var added = (f) => f.hunks.flatMap((h) => h.lines.filter((l) => l.type === "add"));
var removed = (f) => f.hunks.flatMap((h) => h.lines.filter((l) => l.type === "del"));
var anyLine = (lines, re) => lines.some((l) => re.test(l.text));
var AUTH_PATH = /(^|\/|_|-)(auth|authn|authz|login|logout|session|sessions|jwt|oauth|sso|saml|password|passwd|permission|permissions|rbac|acl|role|roles|guard|guards|middleware|security|csrf|token|tokens|credential|credentials)(\/|\.|_|-|$)/i;
var MONEY_PATH = /(^|\/|_|-)(payment|payments|billing|invoice|invoices|checkout|refund|refunds|charge|charges|stripe|razorpay|paypal|braintree|wallet|ledger|subscription|subscriptions|pricing|price)(\/|\.|_|-|$)/i;
var RULES = [
  // ------------------------------------------------------------------ security
  {
    scope: "line",
    id: "secret-in-code",
    category: "security",
    severity: 4,
    title: "Looks like a secret",
    why: "A key, token or password written into the code ends up in git history for good.",
    check: "Remove the secret, rotate it, and load it from the environment or a secret store.",
    inProse: true,
    test: /(AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,}|sk-(live|proj|ant)?[-_]?[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|\b(api[_-]?key|secret|passw(or)?d|token|auth)\w*\s*[:=]\s*["'][A-Za-z0-9_\-+/=]{12,}["'])/i,
    unless: /(process\.env|os\.environ|getenv|example|placeholder|your[_-]|xxx|<.*>|\$\{|dummy|changeme|test)/i
  },
  {
    scope: "line",
    id: "eval",
    category: "security",
    severity: 4,
    title: "Runs code from a string",
    why: "`eval` and friends execute whatever text they get. If any of it comes from a user, they can run their own code.",
    check: "Replace eval with a parser or a lookup table, or prove the input can never come from outside.",
    test: /\beval\s*\(|new Function\s*\(|\bexec\s*\(\s*(compile|input|request)|vm\.runIn(New)?Context/,
    where: notTest
  },
  {
    scope: "line",
    id: "raw-html",
    category: "security",
    severity: 3,
    title: "Inserts raw HTML",
    why: "Raw HTML skips escaping. If the content includes user input, this is a cross-site scripting hole.",
    check: "Confirm the HTML is sanitized or fully under your control.",
    test: /\.innerHTML\s*=|\.outerHTML\s*=|dangerouslySetInnerHTML|v-html=|\{@html |\|\s*safe\b|mark_safe\(|html_safe|Html\.Raw\(|bypassSecurityTrust/,
    where: notTest
  },
  {
    scope: "line",
    id: "sql-built-from-strings",
    category: "security",
    severity: 3,
    title: "SQL built from strings",
    why: "Gluing values into SQL text is how SQL injection happens.",
    check: "Use parameters or the query builder instead of string concatenation or interpolation.",
    test: /(\b(SELECT\b[^;]*?\bFROM|INSERT INTO|UPDATE\s+[\w."`]+\s+SET|DELETE FROM)\b[^;]*?(["'`]\s*\+|\+\s*["'`]|\$\{|%s|\{\w*\}|"\s*\.\s*\$|f["']))|(f["'][^"']*\b(SELECT|INSERT|UPDATE|DELETE)\b[^"']*\{)|(\.(raw|query|execute|exec)\(\s*`[^`]*\$\{)/i,
    where: notTest
  },
  {
    scope: "line",
    id: "shell-command",
    category: "security",
    severity: 3,
    title: "Runs a shell command",
    why: "Shell commands built from variables can be hijacked to run other commands.",
    check: "Pass arguments as a list, never through a shell, and validate anything that comes from outside.",
    test: /\b(execSync|exec|spawn|spawnSync)\s*\(\s*(`[^`]*\$\{|[^)]*\+)|shell\s*=\s*True|os\.system\(|os\.popen\(|subprocess\.(call|run|Popen)\([^)]*(f["']|\+|format\()|Runtime\.getRuntime\(\)\.exec|exec\.Command\(\s*"(sh|bash)"/,
    where: notTest
  },
  {
    scope: "line",
    id: "tls-disabled",
    category: "security",
    severity: 4,
    title: "Turns off certificate checks",
    why: "Without TLS verification anyone on the network can read or change the traffic.",
    check: "Remove this, or limit it to a local development flag that can never ship.",
    test: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED|verify\s*=\s*False|InsecureSkipVerify\s*:\s*true|CERT_NONE|setHostnameVerifier|TrustAllCerts|ssl_verify\s*[:=]\s*(false|0)/i
  },
  {
    scope: "line",
    id: "cors-wide-open",
    category: "security",
    severity: 3,
    title: "Allows requests from any website",
    why: "A wildcard CORS rule lets any site call this API from a visitor\u2019s browser.",
    check: "List the exact origins that need access, especially if cookies or tokens are involved.",
    test: /Access-Control-Allow-Origin['"]?\s*[,:]\s*['"]\*|origin\s*:\s*(true|['"]\*['"])|allow_origins\s*=\s*\[\s*['"]\*|AllowAllOrigins|CORS_ORIGIN_ALLOW_ALL\s*=\s*True|AllowAnyOrigin\(\)/
  },
  {
    scope: "line",
    id: "csrf-off",
    category: "security",
    severity: 3,
    title: "Switches off CSRF protection",
    why: "Without CSRF checks another site can submit forms or API calls as the logged-in user.",
    check: "Make sure this endpoint is protected another way (token auth, SameSite cookies).",
    test: /csrf_exempt|csrf\s*:\s*false|\.csrf\(\)\.disable\(\)|csrf\(\s*\{\s*ignore|skip_before_action\s+:verify_authenticity_token|WTF_CSRF_ENABLED\s*=\s*False/
  },
  {
    scope: "line",
    id: "unsafe-deserialize",
    category: "security",
    severity: 3,
    title: "Loads data in an unsafe way",
    why: "These loaders can run code hidden inside the data they read.",
    check: "Use a safe loader (json, yaml.safe_load) for anything that is not fully trusted.",
    test: /pickle\.loads?\(|yaml\.load\((?![^)]*SafeLoader)|\bunserialize\(|ObjectInputStream|Marshal\.load|BinaryFormatter|jsonpickle\.decode/
  },
  {
    scope: "line",
    id: "weak-random",
    category: "security",
    severity: 3,
    title: "Predictable randomness for something secret",
    why: "`Math.random` and similar are guessable. Tokens, codes and IDs need a secure generator.",
    check: "Use crypto.randomUUID / crypto.getRandomValues / secrets for anything security related.",
    test: /(token|secret|password|otp|nonce|salt|session|code|key)\w*\s*[:=][^;\n]*(Math\.random|random\.random|rand\(\)|new Random\()/i
  },
  {
    scope: "line",
    id: "weak-hash",
    category: "security",
    severity: 2,
    title: "Old hash algorithm",
    why: "MD5 and SHA-1 are broken for security. Fine for checksums, not for passwords or signatures.",
    check: "If this protects passwords or signatures, switch to bcrypt/argon2 or SHA-256+.",
    test: /\b(md5|sha1)\s*\(|createHash\(\s*['"](md5|sha1)['"]|hashlib\.(md5|sha1)|MessageDigest\.getInstance\(\s*"(MD5|SHA-1)"/i
  },
  {
    scope: "file",
    id: "auth-code",
    category: "security",
    severity: 3,
    title: "Changes login or permission code",
    why: "Small mistakes here let the wrong people in.",
    check: "Check who can call this now, and that every new route or action still requires the right permission.",
    test: (f, c) => c.kind === "code" && AUTH_PATH.test(f.path)
  },
  // ------------------------------------------------------------------ money & data
  {
    scope: "file",
    id: "payment-code",
    category: "money",
    severity: 3,
    title: "Touches payments or billing",
    why: "Bugs here cost real money and are hard to undo.",
    check: "Walk through a charge, a refund and a failure. Check amounts, currency and idempotency.",
    test: (f, c) => (c.kind === "code" || c.kind === "migration") && MONEY_PATH.test(f.path)
  },
  {
    scope: "line",
    id: "money-float",
    category: "money",
    severity: 3,
    title: "Money handled as a decimal number",
    why: "Floating point can\u2019t store most cents exactly (0.1 + 0.2 \u2260 0.3), so totals drift.",
    check: "Store money as integer minor units (cents/paise) or use a decimal type.",
    test: /(price|amount|total|balance|cost|fee|refund|charge|subtotal|tax)\w*[^;\n]*(parseFloat|toFixed\(|\bfloat\(|Number\(|\* ?0\.\d|\/ ?100\b)/i,
    where: isCode
  },
  {
    scope: "file",
    id: "migration",
    category: "data",
    severity: 3,
    title: "Database migration",
    why: "Migrations run against real data. Mistakes can lock tables or lose rows.",
    check: "Can it run on a big table without downtime? Can it be rolled back? Is there a backup?",
    test: (f, c) => c.kind === "migration" && f.status !== "deleted"
  },
  {
    scope: "line",
    id: "destructive-sql",
    category: "data",
    severity: 4,
    title: "Deletes data or tables",
    why: "DROP, TRUNCATE and unfiltered DELETE can\u2019t be undone without a backup.",
    check: "Confirm this is intended, backed up, and that nothing still reads this data.",
    test: /\b(DROP\s+(TABLE|COLUMN|DATABASE|SCHEMA|INDEX)|TRUNCATE\s+(TABLE\s+)?\w|ALTER\s+TABLE\s+\w+\s+DROP)\b|\bDELETE\s+FROM\s+[\w."`]+\s*(;|$|["'`])|\.drop_table\(|\.remove_column\(|dropTable\(|dropColumn\(|op\.drop_(table|column)\(/i
  },
  {
    scope: "line",
    id: "not-null-no-default",
    category: "data",
    severity: 2,
    title: "New required column without a default",
    why: "Adding NOT NULL without a default fails on tables that already have rows.",
    check: "Add a default or backfill first, then add the constraint.",
    test: /ADD\s+(COLUMN\s+)?\w+\s+[\w()]+(?![^;]*DEFAULT)[^;]*NOT NULL|nullable\s*=\s*False(?![^)]*(default|server_default))|\.notNullable\(\)(?!.*defaultTo)/i
  },
  // ------------------------------------------------------------------ tests
  {
    scope: "line",
    id: "test-skipped",
    category: "tests",
    severity: 3,
    title: "A test was switched off",
    why: "Skipped tests stop protecting you, and they are easy to forget.",
    check: "Is there a ticket to turn it back on? Should this PR fix the test instead?",
    test: /\b(it|test|describe|context)\.skip\(|\bx(it|describe|test)\(|@Disabled|@Ignore\b|@pytest\.mark\.skip|@unittest\.skip|\bt\.Skip\(|\bpending\(|#\[ignore\]/
  },
  {
    scope: "line",
    id: "test-only",
    category: "tests",
    severity: 2,
    title: "`.only` left in a test",
    why: "With `.only`, the rest of the test file stops running, often silently in CI.",
    check: "Remove `.only` before merging.",
    test: /\b(it|test|describe|context)\.only\(|\bf(it|describe)\(/
  },
  {
    scope: "line",
    id: "assertion-removed",
    category: "tests",
    severity: 2,
    on: "del",
    title: "An assertion was removed",
    why: "Removing checks makes tests pass by testing less.",
    check: "Make sure the behaviour is still checked somewhere, or that it really changed.",
    test: /\b(expect|assert\w*|should|require\.\w+)\s*[(.]/,
    where: (c) => c.kind === "test"
  },
  {
    scope: "file",
    id: "test-file-deleted",
    category: "tests",
    severity: 3,
    title: "A test file was deleted",
    why: "Whatever it covered is now untested unless the tests moved somewhere else.",
    check: "Find where these cases are tested now.",
    test: (f, c) => c.kind === "test" && f.status === "deleted"
  },
  {
    scope: "file",
    id: "tests-shrank",
    category: "tests",
    severity: 2,
    title: "Tests got smaller",
    why: "More test lines were removed than added in this file.",
    check: "Check that coverage didn\u2019t quietly drop.",
    test: (f, c) => c.kind === "test" && f.status === "modified" && f.deletions > 10 && f.deletions > f.additions * 2
  },
  // ------------------------------------------------------------------ error handling
  {
    scope: "line",
    id: "empty-catch",
    category: "errors",
    severity: 3,
    title: "Errors are silently ignored",
    why: "An empty catch hides failures. Things break later with no trace of why.",
    check: "Log it, rethrow it, or handle it. At least leave a comment explaining why ignoring is safe.",
    test: /catch\s*(\([^)]*\))?\s*\{\s*\}|except(\s+\w[\w.]*)?(\s+as\s+\w+)?\s*:\s*pass\b|rescue\s*(=>\s*\w+)?\s*;?\s*(nil|end)\b|\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|null|undefined)\s*\)|if err != nil \{\s*\}|_ = err\b/,
    where: notTest
  },
  {
    scope: "file",
    id: "error-handling-removed",
    category: "errors",
    severity: 3,
    title: "Error handling was removed",
    why: "Code that used to catch failures no longer does.",
    check: "What happens now when this call fails? Make sure the error is handled somewhere.",
    test: (f, c) => c.kind === "code" && anyLine(removed(f), /\b(catch|except|rescue|recover\(\))\b|if err != nil/) && !anyLine(added(f), /\b(catch|except|rescue|recover\(\))\b|if err != nil/)
  },
  // ------------------------------------------------------------------ dependencies & supply chain
  {
    scope: "line",
    id: "install-script",
    category: "dependencies",
    severity: 4,
    title: "Install script added",
    why: "Install scripts run automatically on every machine that installs the package. A favourite attack route.",
    check: "Read exactly what the script runs and why it can\u2019t be a normal build step.",
    test: /"(pre|post)?install"\s*:/,
    where: (c) => /package\.json$/.test(c.path)
  },
  {
    scope: "line",
    id: "new-dependency",
    category: "dependencies",
    severity: 2,
    title: "New dependency",
    why: "Every package is code you now trust and have to keep updated.",
    check: "Is it maintained and widely used? Is the name spelled right (typosquatting)? Could a few lines of our own code do instead?",
    test: /^\s*"(@[\w.-]+\/)?[\w.-]+"\s*:\s*"[~^>=<]*\d|^[A-Za-z][\w.-]*\s*(==|>=|~=|<=)\s*\d|^\s*require\s+[\w./-]+\s+v\d|^\s*[\w-]+\s*=\s*\{?\s*(version\s*=\s*)?"\d|^\s*<artifactId>|^\s*(implementation|api|compile)\s*\(?["'][\w.-]+:/,
    where: (c) => /(^|\/)(package\.json|requirements[^/]*\.txt|go\.mod|Cargo\.toml|pyproject\.toml|pom\.xml|build\.gradle(\.kts)?|Gemfile|composer\.json)$/.test(c.path),
    unless: /"(version|name|main|types|module|private|license|description|engines|node|npm|scripts)"\s*:/
  },
  {
    scope: "file",
    id: "lockfile-churn",
    category: "dependencies",
    severity: 1,
    title: "Large lockfile change",
    why: "Hundreds of lockfile lines usually mean many packages moved, not just the one you added.",
    check: "Skim the dependency changes and make sure nothing unexpected was upgraded.",
    test: (f, c) => c.kind === "lockfile" && f.additions + f.deletions > 400
  },
  // ------------------------------------------------------------------ config & infra
  {
    scope: "file",
    id: "ci-workflow",
    category: "config",
    severity: 3,
    title: "Changes the CI pipeline",
    why: "CI runs with secrets and deploy rights. A change here can leak them or skip checks.",
    check: "Check which secrets it can read, which triggers run it, and that required checks still run.",
    test: (f) => /(^|\/)(\.github\/workflows\/|\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|\.circleci\/|bitbucket-pipelines\.yml)/.test(f.path)
  },
  {
    scope: "line",
    id: "pull-request-target",
    category: "config",
    severity: 4,
    title: "`pull_request_target` trigger",
    why: "This runs workflows from forks with access to your secrets. A known way to steal them.",
    check: "Avoid it, or never check out and run the fork\u2019s code in that workflow.",
    // Only a workflow file can switch it on, and not from a comment.
    test: /^[^#]*\bpull_request_target\b/,
    where: (c) => /(^|\/)\.(github|gitea|forgejo)\/workflows\/[^/]+\.ya?ml$/i.test(c.path)
  },
  {
    scope: "file",
    id: "env-file",
    category: "config",
    severity: 4,
    title: "An .env file is committed",
    why: ".env files usually hold real secrets.",
    check: "Remove it from git, add it to .gitignore, rotate anything inside, and commit a .env.example instead.",
    test: (f) => /(^|\/)\.env(\.[\w-]+)?$/.test(f.path) && !/\.(example|sample|template)$/.test(f.path) && f.status !== "deleted"
  },
  {
    scope: "line",
    id: "container-root",
    category: "config",
    severity: 3,
    title: "Runs with too many permissions",
    why: "Root users, privileged containers and world-writable files make any bug much worse.",
    check: "Run as a non-root user and grant only the permissions needed.",
    test: /^\s*USER\s+root\b|--privileged|privileged:\s*true|chmod\s+(-R\s+)?777|"Action"\s*:\s*"\*"|"Resource"\s*:\s*"\*"|AdministratorAccess/
  },
  {
    scope: "file",
    id: "infra",
    category: "config",
    severity: 2,
    title: "Infrastructure change",
    why: "Changes to servers, containers or cloud resources affect every user at once.",
    check: "Check the plan/diff of what will actually change in production.",
    test: (f) => /(\.tf|\.hcl)$|(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|k8s\/|kubernetes\/|helm\/|charts\/)/.test(f.path)
  },
  // ------------------------------------------------------------------ API changes
  {
    scope: "file",
    id: "public-api-changed",
    category: "api",
    severity: 2,
    title: "An exported function or type changed",
    why: "Callers in other files (or other projects) may break.",
    check: "Search for every caller and make sure they still pass the right arguments.",
    // A removed line that declared something public means its signature changed or it's gone.
    test: (f, c) => c.kind === "code" && f.status === "modified" && anyLine(
      removed(f),
      /^\s*(export\s+(default\s+)?(async\s+)?(function|class|const|interface|type)\s+\w+|def\s+[a-z]\w*\s*\(|func\s+(\([^)]*\)\s*)?[A-Z]\w*\s*\(|public\s+[\w<>[\], ]+\s+\w+\s*\(|pub\s+(async\s+)?fn\s+\w+)/
    )
  },
  {
    scope: "file",
    id: "code-deleted",
    category: "api",
    severity: 2,
    title: "A source file was deleted",
    why: "Anything that still imports it will break.",
    check: "Search the codebase for imports of this file.",
    test: (f, c) => c.kind === "code" && f.status === "deleted"
  },
  // ------------------------------------------------------------------ hygiene (common in AI-written code)
  {
    scope: "line",
    id: "checks-disabled",
    category: "hygiene",
    severity: 2,
    title: "A safety check was switched off",
    why: "Disabling the type checker or linter hides the problem instead of fixing it.",
    check: "Fix the underlying type or lint error, or explain why it\u2019s a false alarm.",
    test: /@ts-ignore|@ts-nocheck|@ts-expect-error|eslint-disable|# type:\s*ignore|# noqa|\/\/\s*nolint|#\[allow\(|@SuppressWarnings|# pylint:\s*disable|rubocop:disable|swiftlint:disable/
  },
  {
    scope: "line",
    id: "any-type",
    category: "hygiene",
    severity: 1,
    title: "`any` type",
    why: "`any` turns off type checking for everything it touches.",
    check: "Give it a real type, or `unknown` with a check.",
    test: /:\s*any\b|\bas\s+any\b|<any>|Array<any>|Record<string,\s*any>/,
    where: ts
  },
  {
    scope: "line",
    id: "debug-leftover",
    category: "hygiene",
    severity: 1,
    title: "Debug output left in",
    why: "Leftover logs clutter output and can leak data into logs.",
    check: "Remove it or use the project\u2019s logger at the right level.",
    test: /\bconsole\.(log|debug|dir|table)\(|\bdebugger\b|^\s*print\(|\bfmt\.Print(ln|f)?\(|System\.(out|err)\.print|\bvar_dump\(|\bdd\(|\bdump\(|\bputs\s|\bpp\s|Debug\.Log\(|binding\.pry|\bbreakpoint\(\)|pdb\.set_trace/,
    where: codeNotTest
  },
  {
    scope: "line",
    id: "todo-added",
    category: "hygiene",
    severity: 1,
    title: "New TODO",
    why: "Unfinished work shipped as a comment tends to stay unfinished.",
    check: "Is it fine to merge with this open? Link a ticket if not.",
    inProse: true,
    test: /\b(TODO|FIXME|HACK|XXX)\b/
  },
  {
    scope: "line",
    id: "commented-code",
    category: "hygiene",
    severity: 1,
    title: "Commented-out code",
    why: "Dead code in comments confuses the next reader. Git already remembers old code.",
    check: "Delete it.",
    test: /^\s*(\/\/|#)\s*(const |let |var |return |if\s*\(|for\s*\(|import |from \w+ import|def |function |await |\w+\(.*\);\s*$|\w+\s*=\s*[^=])/,
    where: codeNotTest,
    unless: /^\s*#\s*(!|-\*-|type:|noqa|pragma|region|endregion|include|define)/
  },
  {
    scope: "line",
    id: "network-call",
    category: "hygiene",
    severity: 1,
    title: "New network call",
    why: "Network calls fail, time out and can be slow. They need timeouts and error handling.",
    check: "Is there a timeout, a retry policy and handling for a failed response?",
    test: /\bfetch\(|\baxios(\.\w+)?\(|requests\.(get|post|put|delete|patch)\(|http\.(Get|Post|NewRequest)\(|HttpClient|urllib\.request|got\(|ky\(/,
    where: codeNotTest
  },
  {
    scope: "line",
    id: "concurrency",
    category: "hygiene",
    severity: 2,
    title: "Concurrency",
    why: "Code that runs at the same time can race, deadlock or run in an unexpected order.",
    check: "Think about two requests hitting this at once. Is shared state protected?",
    test: /\bgo func\b|\bgo \w+\(|sync\.(Mutex|RWMutex|WaitGroup)|threading\.|\bThread\(|synchronized\s*\(|Promise\.all\(|asyncio\.gather|Lock\(\)|Semaphore|atomic\.|tokio::spawn|Task\.Run/,
    where: codeNotTest
  },
  {
    scope: "line",
    id: "regex-change",
    category: "hygiene",
    severity: 1,
    title: "New regular expression",
    why: "Regexes are easy to get subtly wrong, and some can freeze on long input.",
    check: "Test it with edge cases: empty input, very long input, unicode.",
    test: /new RegExp\(|re\.(compile|match|search|sub|findall)\(|regexp\.MustCompile|Regex\(|(^|[=(,:]\s*)\/(?![/*])[^/\n]{6,}\/[gimsuy]*/,
    where: codeNotTest
  },
  {
    scope: "line",
    id: "time-zone",
    category: "hygiene",
    severity: 1,
    title: "Dates and time zones",
    why: "Date code breaks at midnight, month ends, daylight saving and in other time zones.",
    check: "Check behaviour near midnight UTC and in a different time zone.",
    test: /new Date\(|Date\.now\(|datetime\.now\(|datetime\.utcnow\(|time\.Now\(|LocalDateTime|toLocale\w*String|getTimezoneOffset|moment\(|dayjs\(/,
    where: codeNotTest
  },
  // ------------------------------------------------------------------ size
  {
    scope: "file",
    id: "big-file-change",
    category: "size",
    severity: 2,
    title: "Large change in one file",
    why: "Reviews get much less careful after a few hundred lines.",
    check: "Could this be split into smaller pull requests?",
    test: (f, c) => (c.kind === "code" || c.kind === "migration") && f.additions + f.deletions > 400
  },
  {
    scope: "file",
    id: "executable",
    category: "config",
    severity: 1,
    title: "File made executable",
    why: "A permission change is easy to miss in review.",
    check: "Make sure this file is meant to be run directly.",
    test: (f) => !!f.modeChange && /755$/.test(f.modeChange.to)
  }
];
var SEVERITY_LABEL = { 1: "Glance", 2: "Look", 3: "Careful", 4: "Critical" };

// src/core/functions.ts
var extOf = (path) => /\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
var JS = /^(?:[cm]?[jt]sx?|vue|svelte|astro)$/;
var INDENTED = /^(?:pyi?|gd|nim)$/;
var RUBY = /^(?:rb|rake|ex|exs|cr|lua|jl)$/;
var HASH_COMMENTS = /^(?:pyi?|gd|nim|rb|rake|ex|exs|cr|jl|sh|bash|php|r|pl|ps1|tf)$/;
var NO_SLASH_COMMENTS = /^(?:pyi?|gd|nim|rb|rake|ex|exs|cr|jl|sh|bash|lua|sql|r|pl|ps1)$/;
function maskCode(text, path) {
  const ext = extOf(path);
  const js = JS.test(ext);
  const hash = HASH_COMMENTS.test(ext);
  const slash = !NO_SLASH_COMMENTS.test(ext);
  const dashes = ext === "sql" || ext === "lua";
  const out = text.split("");
  const blank = (from, to) => {
    for (let k = from; k < to && k < out.length; k++) if (out[k] !== "\n") out[k] = " ";
  };
  const templates = [];
  let i = 0;
  const template = () => {
    const from = i;
    while (i < text.length) {
      if (text[i] === "\\") i += 2;
      else if (text[i] === "`") {
        i++;
        break;
      } else if (text[i] === "$" && text[i + 1] === "{") {
        i += 2;
        templates.push(0);
        break;
      } else i++;
    }
    blank(from, i);
  };
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (slash && two === "//" || hash && c === "#" && !(ext === "php" && text[i + 1] === "[") || dashes && two === "--") {
      const to = text.indexOf("\n", i);
      const end = to < 0 ? text.length : to;
      blank(i, end);
      i = end;
    } else if (slash && two === "/*") {
      const to = text.indexOf("*/", i + 2);
      const end = to < 0 ? text.length : to + 2;
      blank(i, end);
      i = end;
    } else if ((c === '"' || c === "'") && text.startsWith(c.repeat(3), i) && !js) {
      const to = text.indexOf(c.repeat(3), i + 3);
      const end = to < 0 ? text.length : to + 3;
      blank(i, end);
      i = end;
    } else if (c === '"' || c === "'") {
      if (c === "'" && (ext === "rs" && !/^'(?:\\.[^']*|[^'\\])'/.test(text.slice(i, i + 12)) || /[0-9]/.test(text[i - 1] ?? ""))) {
        i++;
        continue;
      }
      const from = i++;
      while (i < text.length && text[i] !== c && text[i] !== "\n") i += text[i] === "\\" ? 2 : 1;
      if (text[i] === c) i++;
      blank(from, i);
    } else if (c === "`" && js) {
      blank(i, i + 1);
      i++;
      template();
    } else if (c === "`") {
      const to = text.indexOf("`", i + 1);
      const end = to < 0 ? i + 1 : to + 1;
      blank(i, end);
      i = end;
    } else if (js && c === "/" && /(?:^|[(,=:[!&|?{};>\n]|\breturn)\s*$/.test(text.slice(Math.max(0, i - 40), i))) {
      const m = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/\w*/.exec(text.slice(i, i + 2e3));
      if (m) blank(i, i + m[0].length);
      i += m ? m[0].length : 1;
    } else {
      if (templates.length) {
        if (c === "{") templates[templates.length - 1]++;
        else if (c === "}" && templates[templates.length - 1]-- === 0) {
          templates.pop();
          blank(i, i + 1);
          i++;
          template();
          continue;
        }
      }
      i++;
    }
  }
  return out.join("");
}
var KEYWORD = /(?:^|[\s;{}(])(?:function\s*\*?|def|defp|func|fn|fun|class|interface|struct|enum|trait|type|impl(?:<[^>]*>)?|module|defmodule|object|protocol|extension|record|mod|namespace|sub|union)\s+(?:\([^)]*\)\s*)?(?:[\w$]+(?:\.|::))*$/;
var SQL = /\b(?:function|procedure|table|view|trigger|policy|type)\s+(?:if\s+not\s+exists\s+)?(?:\w+\.)*$/i;
var MODIFIERS = String.raw`(?:(?:export|default|declare|public|private|protected|internal|static|readonly|final|override|pub(?:\([^)]*\))?|local|lazy|abstract)\s+)*`;
var VARIABLE = new RegExp(String.raw`^\s*${MODIFIERS}(?:const|let|var|val|static)\s+(?:mut\s+)?$`);
var MEMBER = new RegExp(String.raw`^\s*${MODIFIERS}(?:[\w$]+\.)*#?$`);
var ARROW = /^\??\s*(?::[^=\n]+)?[:=]\s*(?:async\s*)?(?:function\b|(?:<[^>\n]*>)?\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>)/;
var NOT_A_TYPE = /\b(?:return|await|new|throw|throws|else|case|typeof|in|of|yield|if|while|for|switch|and|or|not|delete|do|go|defer|import|from|raise|assert|echo|print)\b/;
var HEAD_END = /^\s*(?:\{|:\s*[^\s:]|=>|->|throws\b|const\b|noexcept\b|override\b|final\b|where\b|async\b)/;
function afterParens(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i + 1;
  }
  return -1;
}
function defines(code6, at9, name2, ext) {
  const lineStart = code6.lastIndexOf("\n", at9 - 1) + 1;
  const before = code6.slice(lineStart, at9);
  const rest = at9 + name2.length;
  const after = code6.slice(rest, rest + 1500);
  if (/^\s*(?:import|from|use|require|#include)\b/.test(before)) return void 0;
  if (KEYWORD.test(before) || /\bimpl\b.*\bfor\s+$/.test(before) || ext === "sql" && SQL.test(before)) {
    return /\btype\s+$/.test(before) && /^\s*(?:<[^=]*>)?\s*=/.test(after) ? "value" : "block";
  }
  if (VARIABLE.test(before) && /^\s*(?:[:=;]|\?:)/.test(after)) return "value";
  if (INDENTED.test(ext) || RUBY.test(ext)) return /^\s*$/.test(before) && /^\s*(?::[^=\n]+)?=(?!=)/.test(after) ? "value" : void 0;
  if (MEMBER.test(before) && ARROW.test(after)) return "value";
  const open = /^\s*(?:<[^()]*>)?\s*\(/.exec(after);
  if (!open || !/(?:^|[\s*&#]|::)$/.test(before) || !/^[\w$<>[\],.?*&:~#\s]*$/.test(before) || NOT_A_TYPE.test(before)) return void 0;
  const close = afterParens(code6, rest + open[0].length - 1);
  return close > 0 && HEAD_END.test(code6.slice(close, close + 200)) ? "block" : void 0;
}
var indentOf = (line) => /^[ \t]*/.exec(line)[0].replace(/\t/g, "    ").length;
function endByBrackets(code6, from, how) {
  let depth = 0;
  let value = how === "value";
  for (let i = from; i < code6.length; i++) {
    const c = code6[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth < 0) return code6.slice(0, i).trimEnd().length;
      if (depth === 0 && c === "}" && !value && !/^[ \t]*(?:[>[\]|&{)]|,[ \t]*\S)/.test(code6.slice(i + 1, i + 40))) return i + 1;
    } else if (depth === 0) {
      if (c === ";" || c === "," && /^[ \t]*(?:\n|$)/.test(code6.slice(i + 1, i + 40)) && value) return i + 1;
      if (c === "=" && !value && !/[=<>!]/.test(code6[i - 1] ?? "") && !/[=>]/.test(code6[i + 1] ?? "")) value = true;
      if (c === "\n") {
        const next = /^\s*(\S)?/.exec(code6.slice(i, i + 400));
        const gap = /^\n[ \t]*\n/.test(code6.slice(i, i + 80));
        if (value ? !/[=,(+\-*&|?:<>.]\s*$/.test(code6.slice(Math.max(0, i - 60), i)) && !/[.?:&|+*)=\]}]/.test(next[1] ?? "") : gap && next[1] !== "{") return i;
      }
    }
  }
  return -1;
}
function endLine(raw, masked, code6, at9, line, how, ext) {
  const indent = indentOf(masked[line]);
  if (INDENTED.test(ext) && how === "block") {
    let depth = 0;
    let head = line;
    for (; head < masked.length; head++) {
      for (const c of masked[head]) depth += "([{".includes(c) ? 1 : ")]}".includes(c) ? -1 : 0;
      if (depth <= 0) break;
    }
    let last = Math.min(head, masked.length - 1);
    for (let i = last + 1; i < masked.length; i++) {
      if (!raw[i].trim()) continue;
      if (indentOf(raw[i]) > indent) last = i;
      else if (masked[i].trim()) break;
    }
    return last;
  }
  if (RUBY.test(ext) && how === "block") {
    for (let i = line + 1; i < masked.length; i++) if (indentOf(masked[i]) <= indent && masked[i].trim()) return /^\s*end\b/.test(masked[i]) ? i : line;
    return masked.length - 1;
  }
  const end = endByBrackets(code6, at9, how);
  if (end >= 0) return code6.slice(0, end).split("\n").length - 1;
  for (let i = line + 1; i < masked.length; i++) if (masked[i].trim() && indentOf(masked[i]) <= indent) return /^\s*[)\]}]/.test(masked[i]) ? i : i - 1;
  return masked.length - 1;
}
var DECORATOR = /^\s*(?:@[\w.]|#\[|\[\w.*\]\s*$)/;
var NAME = /^[\w$]+(?:(?:\.|::)[\w$]+)*[?!]?$/;
function findDefinitions(text, name2, path) {
  const parts = name2.split(/\.|::/);
  const last = parts.pop();
  if (!text.includes(last)) return [];
  const ext = extOf(path);
  const code6 = maskCode(text, path);
  const masked = code6.split("\n");
  const raw = text.split("\n");
  const owner = parts.pop();
  const inside = owner ? findDefinitions(text, [...parts, owner].join("."), path) : [];
  const out = [];
  const re = new RegExp(`(?<![\\w$])${last.replace(/[$?!]/g, "\\$&")}(?![\\w$])`, "g");
  for (let m = re.exec(code6); m; m = re.exec(code6)) {
    const line = code6.slice(0, m.index).split("\n").length - 1;
    if (out.some((s) => line + 1 >= s.def && line + 1 <= s.end)) continue;
    const how = defines(code6, m.index, last, ext);
    if (!how) continue;
    if (owner && !inside.some((s) => line + 1 > s.def && line + 1 <= s.end)) {
      const before = code6.slice(code6.lastIndexOf("\n", m.index - 1) + 1, m.index);
      if (!new RegExp(`(?<![\\w$])${owner.replace(/\$/g, "\\$")}(?:::|\\.prototype\\.|\\.|(?:\\[[^\\]]*\\])?\\)\\s*)$`).test(before)) continue;
    }
    let start = line;
    while (start > 0 && DECORATOR.test(raw[start - 1])) start--;
    const plain2 = how === "value" && !ARROW.test(code6.slice(m.index + last.length, m.index + last.length + 1500)) && !/\btype\s+$/.test(code6.slice(0, m.index).slice(-20));
    out.push({ plain: plain2, start: start + 1, end: Math.max(line, endLine(raw, masked, code6, m.index + last.length, line, how, ext)) + 1, def: line + 1 });
  }
  const functions = out.filter((s) => !s.plain);
  return (functions.length ? functions : out).map(({ start, end, def }) => ({ start, end, def }));
}

// src/core/config.ts
var CONFIG_FILE = ".reviewmap.json";
function globToRegExp(glob) {
  let g2 = glob.trim().replace(/^\.\//, "");
  const anchored = g2.startsWith("/") || g2.replace(/\/$/, "").includes("/");
  g2 = g2.replace(/^\//, "");
  if (g2.endsWith("/")) g2 += "**";
  let re = "";
  for (let i = 0; i < g2.length; i++) {
    const c = g2[i];
    if (c === "*" && g2[i + 1] === "*") {
      i++;
      if (g2[i + 1] === "/") {
        i++;
        re += "(?:.*/)?";
      } else re += ".*";
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${anchored ? "" : "(?:.*/)?"}${re}(?:/.*)?$`);
}
var SEV = { low: 1, medium: 2, high: 3, critical: 4 };
var toSeverity = (s, fallback) => typeof s === "number" ? Math.min(4, Math.max(1, s)) : s && s !== "off" ? SEV[s] ?? fallback : fallback;
var NO_TEAM = { reviewers: [], checklists: [], block: {} };
var NO_CONFIG = { raw: {}, onlyMyRules: false, ignored: () => false, severity: () => void 0, watches: [], custom: [], allowed: () => void 0, team: NO_TEAM, errors: [] };
function loadConfig(text) {
  if (!text?.trim()) return NO_CONFIG;
  const errors = [];
  let raw;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ""));
  } catch (err) {
    return { ...NO_CONFIG, errors: [`${CONFIG_FILE} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...NO_CONFIG, errors: [`${CONFIG_FILE} should be a JSON object.`] };
  for (const k of Object.keys(raw)) if (!["onlyMyRules", "ignore", "rules", "watch", "custom", "allow", "team", "$schema"].includes(k)) errors.push(`Unknown setting "${k}" (use ignore, rules, watch, custom, allow, team or onlyMyRules).`);
  const strings2 = (v, what) => Array.isArray(v) && v.every((x) => typeof x === "string") ? v : (v !== void 0 && errors.push(`"${what}" should be a list of path patterns.`), []);
  const ignore = strings2(raw.ignore, "ignore").map(globToRegExp);
  const rules = /* @__PURE__ */ new Map();
  for (const [id, v] of Object.entries(raw.rules ?? {})) {
    if (v === "off") rules.set(id, null);
    else if (typeof v === "number" && v >= 1 && v <= 4 || typeof v === "string" && v in SEV) rules.set(id, toSeverity(v, 2));
    else errors.push(`rules.${id} should be "off", "low", "medium", "high" or "critical".`);
  }
  const watches = [];
  for (const [key2, v] of Object.entries(raw.watch ?? {})) {
    const { level, note } = v && typeof v === "object" ? v : { level: v, note: void 0 };
    if (!["low", "medium", "high", "critical"].includes(level)) {
      errors.push(`watch."${key2}" should be "low", "medium", "high" or "critical", or { "level": "high", "note": "what to check" }.`);
      continue;
    }
    if (note !== void 0 && typeof note !== "string") errors.push(`watch."${key2}".note should be text.`);
    const at9 = key2.lastIndexOf("#");
    const name2 = at9 >= 0 && NAME.test(key2.slice(at9 + 1)) ? key2.slice(at9 + 1) : void 0;
    const path = name2 ? key2.slice(0, at9) : key2;
    const re = globToRegExp(path || "**");
    watches.push({ key: key2, where: (p) => re.test(p), name: name2, level, note: typeof note === "string" ? note.trim().replace(/\s+/g, " ").slice(0, 300) || void 0 : void 0, exact: !!path && !/[*?]|\/$/.test(path) });
  }
  const custom = [];
  for (const [i, r] of (Array.isArray(raw.custom) ? raw.custom : []).entries()) {
    if (!r || typeof r.id !== "string" || typeof r.title !== "string" || typeof r.pattern !== "string") {
      errors.push(`custom[${i}] needs "id", "title" and "pattern".`);
      continue;
    }
    try {
      const re = new RegExp(r.pattern, (r.flags ?? "").replace(/[^imsu]/g, ""));
      const globs = strings2(r.paths, `custom[${i}].paths`).map(globToRegExp);
      custom.push({ rule: r, re, where: (p) => !globs.length || globs.some((g2) => g2.test(p)), severity: toSeverity(r.severity, 2) });
    } catch (err) {
      errors.push(`custom[${i}] (${r.id}): the pattern isn\u2019t a valid regular expression (${err instanceof Error ? err.message : String(err)}).`);
    }
  }
  const allow = [];
  if (raw.allow !== void 0 && !Array.isArray(raw.allow)) errors.push('"allow" should be a list.');
  for (const [i, a2] of (Array.isArray(raw.allow) ? raw.allow : []).entries()) {
    if (!a2 || typeof a2.check !== "string" || typeof a2.reason !== "string" || !a2.reason.trim()) {
      errors.push(`allow[${i}] needs "check" and a "reason".`);
      continue;
    }
    allow.push({ rule: a2, where: typeof a2.path === "string" && a2.path ? globToRegExp(a2.path) : void 0 });
  }
  const team = loadTeam(raw.team, errors);
  if (raw.onlyMyRules !== void 0 && typeof raw.onlyMyRules !== "boolean") errors.push('"onlyMyRules" should be true or false.');
  const onlyMyRules = raw.onlyMyRules === true;
  if (onlyMyRules && !watches.length && !custom.length && ![...rules.values()].some(Boolean)) errors.push('"onlyMyRules" is on, but there is nothing under "watch", "custom" or "rules", so nothing will be flagged.');
  return {
    raw,
    onlyMyRules,
    team,
    ignored: (p) => ignore.some((g2) => g2.test(p)),
    severity: (rule) => rules.get(rule),
    watches,
    custom,
    allowed: (f) => allow.find(({ rule, where: where2 }) => rule.check === f.check && (!where2 || !!f.path && where2.test(f.path)) && (!rule.title || f.title.replace(/`/g, "").toLowerCase().includes(rule.title.replace(/`/g, "").toLowerCase())))?.rule.reason,
    errors
  };
}
var TEAM_LEVELS = ["low", "medium", "high", "critical"];
function loadTeam(t, errors) {
  if (t === void 0) return NO_TEAM;
  if (!t || typeof t !== "object" || Array.isArray(t)) {
    errors.push('"team" should be an object with reviewers, checklists or block.');
    return NO_TEAM;
  }
  for (const k of Object.keys(t)) if (!["reviewers", "checklists", "block"].includes(k)) errors.push(`Unknown team setting "${k}" (use reviewers, checklists or block).`);
  const list2 = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string" && !!x.trim()) : [];
  const matcher = (globs) => {
    const res = globs.map(globToRegExp);
    return (p) => res.some((g2) => g2.test(p));
  };
  const reviewers = [];
  for (const [i, r] of (Array.isArray(t.reviewers) ? t.reviewers : []).entries()) {
    const paths = list2(r?.paths);
    const people = list2(r?.people).map((x) => x.replace(/^@/, ""));
    if (!paths.length || !people.length) {
      errors.push(`team.reviewers[${i}] needs "paths" and "people".`);
      continue;
    }
    const when = r.when ?? "high";
    if (!TEAM_LEVELS.includes(when)) errors.push(`team.reviewers[${i}].when should be low, medium, high or critical.`);
    reviewers.push({ where: matcher(paths), people, when: TEAM_LEVELS.includes(when) ? when : "high" });
  }
  if (t.reviewers !== void 0 && !Array.isArray(t.reviewers)) errors.push('"team.reviewers" should be a list.');
  const checklists = [];
  for (const [i, c] of (Array.isArray(t.checklists) ? t.checklists : []).entries()) {
    const paths = list2(c?.paths);
    const items = list2(c?.items);
    if (!paths.length || !items.length) {
      errors.push(`team.checklists[${i}] needs "paths" and "items".`);
      continue;
    }
    checklists.push({ where: matcher(paths), items });
  }
  if (t.checklists !== void 0 && !Array.isArray(t.checklists)) errors.push('"team.checklists" should be a list.');
  const block = {};
  const b = t.block ?? {};
  for (const [k, v] of Object.entries(b)) {
    if (!["level", "launch", "cheat", "breaks"].includes(k)) errors.push(`Unknown team.block setting "${k}" (use level, launch, cheat or breaks).`);
    else if (!(k === "cheat" ? ["low", "medium", "high"] : TEAM_LEVELS).includes(v)) errors.push(`team.block.${k} should be ${k === "cheat" ? "low, medium or high" : "low, medium, high or critical"}.`);
    else block[k] = v;
  }
  return { reviewers, checklists, block };
}

// src/core/moved.ts
var plain = (s) => s.trim().replace(/\s+/g, " ").replace(/^export (?:default )?/, "");
var telling = (s) => s.length >= 8 && /[a-z]/i.test(s) && !/^(?:import|from|use|using|package|#include|require)\b/.test(s) && !/^(?:\/\/|\/\*|\*|#|<!--)/.test(s);
var tellingLines = (lines) => lines.map((line) => ({ line, text: plain(line.text) })).filter((x) => telling(x.text));
var MAX_SPOTS = 24;
var GAP_OLD = 8;
var GAP_NEW = 3;
var MoveFinder = class {
  sources;
  where = /* @__PURE__ */ new Map();
  taken = /* @__PURE__ */ new Set();
  constructor(sources) {
    this.sources = sources.map((s) => ({ from: s.from, lines: tellingLines(s.lines) }));
    this.sources.forEach(
      (s, source) => s.lines.forEach((x, at9) => {
        const spots = this.where.get(x.text);
        if (spots) spots.push({ source, at: at9 });
        else this.where.set(x.text, [{ source, at: at9 }]);
      })
    );
  }
  /** The best place for `lines[i]` to have come from: the one where the lines after it fit too. */
  origin(lines, i, allowed) {
    let best;
    let most = 0;
    const spots = this.where.get(lines[i].text) ?? [];
    if (spots.length > MAX_SPOTS) return void 0;
    for (const p of spots) {
      const s = this.sources[p.source];
      if (this.taken.has(`${p.source}:${p.at}`) || !allowed(s.from)) continue;
      let n = 1;
      while (n < 12 && lines[i + n] && s.lines[p.at + n]?.text === lines[i + n].text) n++;
      if (n > most) [best, most] = [p, n];
    }
    return best;
  }
  /** Blocks among these added lines that were somewhere else before. Each removed line is used once. */
  find(added2, o2) {
    const allowed = o2.allowed ?? (() => true);
    const lines = tellingLines(added2);
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const start = this.origin(lines, i, allowed);
      if (!start) {
        i++;
        continue;
      }
      const source = this.sources[start.source];
      const used = [start.at];
      let last = i;
      let chars = lines[i].text.length;
      for (let j = i + 1; j < lines.length && j - last <= GAP_NEW; j++) {
        const from = used[used.length - 1] + 1;
        for (let at9 = from; at9 < from + GAP_OLD && at9 < source.lines.length; at9++) {
          if (source.lines[at9].text !== lines[j].text || this.taken.has(`${start.source}:${at9}`)) continue;
          used.push(at9);
          chars += lines[j].text.length;
          last = j;
          break;
        }
      }
      const edited = last - i + 1 - used.length;
      if (used.length < o2.min || chars < o2.chars || edited > used.length) {
        i++;
        continue;
      }
      for (const at9 of used) this.taken.add(`${start.source}:${at9}`);
      const old = used.map((at9) => source.lines[at9].line.oldNo);
      out.push({ from: source.from, start: lines[i].line.newNo, end: lines[last].line.newNo, oldStart: old[0], oldEnd: old[old.length - 1], same: used.length, edited });
      i = last + 1;
    }
    return out;
  }
};
var MIN_LINES = 4;
var MIN_CHARS = 90;
function findMoves(files) {
  const sources = files.flatMap((f) => f.hunks.map((h) => ({ from: { f, h }, lines: h.lines.filter((l) => l.type === "del") }))).filter((s) => s.lines.length);
  if (!sources.length) return [];
  const finder = new MoveFinder(sources);
  const out = [];
  for (const f of files)
    for (const h of f.hunks) {
      const added2 = h.lines.filter((l) => l.type === "add");
      if (added2.length) for (const b of finder.find(added2, { min: MIN_LINES, chars: MIN_CHARS, allowed: (s) => s.h !== h })) out.push({ from: b.from.f.path, to: f.path, oldStart: b.oldStart, oldEnd: b.oldEnd, start: b.start, end: b.end, same: b.same, edited: b.edited });
    }
  return out;
}
var lineRange = (a2, b) => a2 === b ? `line ${a2}` : `lines ${a2}\u2013${b}`;
var editedText = (n) => n ? `${n} line${n === 1 ? "" : "s"} changed on the way` : "unchanged";
function movesText(moves, path) {
  return [
    ...moves.filter((m) => m.to === path).map((m) => `${cap(lineRange(m.start, m.end))} moved here from ${m.from === m.to ? `${lineRange(m.oldStart, m.oldEnd)} of this file` : m.from}, ${editedText(m.edited)}`),
    ...moves.filter((m) => m.from === path && m.to !== path).map((m) => `Old ${lineRange(m.oldStart, m.oldEnd)} moved to ${m.to}`)
  ];
}
var cap = (s) => s[0].toUpperCase() + s.slice(1);

// src/core/watch.ts
var SEVERITY = { low: 1, medium: 2, high: 3, critical: 4 };
var MAX_READ = 60;
var matches = (w, f) => w.where(f.path) || f.status === "renamed" && w.where(f.oldPath);
var functionRules = (f, config2) => config2.ignored(f.path) || f.binary ? [] : config2.watches.filter((w) => w.name && matches(w, f));
function filesToRead(files, config2) {
  if (!config2.watches.some((w) => w.name)) return [];
  return files.filter((f) => f.status !== "deleted" && f.status !== "added" && functionRules(f, config2).length).map((f) => f.path).slice(0, MAX_READ);
}
function undo(f, after) {
  const lines = after.replace(/\r\n?/g, "\n").split("\n");
  for (const h of [...f.hunks].reverse()) {
    const now = h.lines.filter((l) => l.type !== "del");
    const at9 = now.length ? h.newStart - 1 : h.newStart;
    if (now.some((l, i) => lines[at9 + i] !== l.text.replace(/\r$/, ""))) return void 0;
    lines.splice(at9, now.length, ...h.lines.filter((l) => l.type !== "add").map((l) => l.text));
  }
  return lines.join("\n");
}
var numberOn = (l, side) => side === "new" ? l.newNo : l.oldNo;
var indentOf2 = (s) => /^\s*/.exec(s)[0].length;
function findInHunks(f, name2, side) {
  const out = [];
  for (const h of f.hunks) {
    const lines = h.lines.filter((l) => l.type === "ctx" || l.type === (side === "new" ? "add" : "del"));
    if (!lines.length) continue;
    const first = numberOn(lines[0], side);
    const spans = findDefinitions(lines.map((l) => l.text).join("\n"), name2, f.path);
    for (const s of spans) out.push({ start: first + s.start - 1, end: first + s.end - 1, def: first + s.def - 1 });
    if (h.section && !name2.includes(".") && findDefinitions(`${h.section}
`, name2, f.path).length) {
      let end = lines.findIndex((l) => l.text.trim() && indentOf2(l.text) === 0);
      if (end < 0) end = lines.length - 1;
      else if (!/^[)\]}]|^end\b/.test(lines[end].text)) end--;
      if (end >= 0) out.push({ start: first, end: first + end });
    }
  }
  return out;
}
var changedOn = (f, side) => f.hunks.flatMap((h) => h.lines.filter((l) => l.type === (side === "new" ? "add" : "del")));
var within = (l, side, s) => numberOn(l, side) >= s.start && numberOn(l, side) <= s.end;
function locateWatched(files, config2, read = () => void 0) {
  const spans = [];
  const missing = [];
  const usable = files.filter((f) => !f.binary && !config2.ignored(f.path));
  const moves = findMoves(usable.filter((f) => !["generated", "lockfile"].includes(kindOf(f))));
  if (!config2.watches.length) return { spans, missing, moves };
  const left = [];
  for (const f of usable) {
    for (const w of config2.watches) {
      if (!w.name && matches(w, f)) left.push({ rule: w, file: f, lines: changedOn(f, "old") });
    }
    const rules = functionRules(f, config2);
    if (!rules.length) continue;
    const after = f.status === "added" || f.status === "deleted" ? void 0 : read(f.path)?.replace(/\r\n?/g, "\n");
    const before = after === void 0 ? void 0 : undo(f, after);
    const whole = before !== void 0 || f.status === "added" || f.status === "deleted";
    for (const w of rules) {
      const find = (side) => {
        const text = side === "new" ? after : before;
        return before !== void 0 && text !== void 0 ? findDefinitions(text, w.name, f.path) : findInHunks(f, w.name, side);
      };
      const now = find("new");
      const then = find("old");
      for (const s of now) spans.push({ rule: w.key, path: f.path, side: "new", start: s.start, end: s.end });
      const removed2 = changedOn(f, "old");
      for (const s of then) {
        const span = { rule: w.key, path: f.path, side: "old", start: s.start, end: s.end };
        if (!now.length && s.def !== void 0 && removed2.some((l) => l.oldNo === s.def)) span.gone = true;
        spans.push(span);
        const lines = removed2.filter((l) => within(l, "old", s));
        if (lines.length) left.push({ rule: w, file: f, lines, span });
      }
      if (whole && !now.length && !then.length && w.exact) missing.push({ rule: w.key, path: f.path });
    }
  }
  for (const l of left) {
    const removed2 = tellingLines(l.lines).length;
    const finder = new MoveFinder([{ from: l, lines: l.lines }]);
    for (const f of usable) {
      if (f === l.file || f.status === "deleted") continue;
      const added2 = changedOn(f, "new");
      if (!added2.length) continue;
      const blocks = finder.find(added2, { min: 3, chars: 40 });
      if (l.span?.gone) {
        const name2 = l.rule.name.split(/\.|::/).pop();
        for (const s of findInHunks(f, name2, "new")) {
          if (!added2.some((x) => x.newNo === s.def)) continue;
          const own = new Set(tellingLines(l.lines).map((x) => x.text));
          const same = tellingLines(added2.filter((x) => within(x, "new", s))).filter((x) => own.has(x.text)).length;
          if (!same || same * 3 < removed2) continue;
          for (let i = blocks.length; i--; ) if (blocks[i].start <= s.end && blocks[i].end >= s.start) blocks.splice(i, 1);
          blocks.push({ start: s.start, end: s.end, same });
        }
      }
      for (const b of blocks) {
        const was = l.span ? `${l.rule.name} in ${l.file.oldPath}` : l.file.oldPath;
        spans.push({ rule: l.rule.key, path: f.path, side: "new", start: b.start, end: b.end, from: was, same: b.same });
        if (l.span?.gone) l.span.to ??= f.path;
      }
    }
  }
  return { spans, missing, moves };
}
async function findWatched(diff, config2, read) {
  const files = parseDiff(diff);
  const texts = /* @__PURE__ */ new Map();
  const paths = read ? filesToRead(files, config2) : [];
  for (let i = 0; i < paths.length; i += 6) await Promise.all(paths.slice(i, i + 6).map(async (p) => texts.set(p, await read(p))));
  return locateWatched(files, config2, (p) => texts.get(p));
}
var ASK = "Ask someone who owns this area to review it.";
function watchFindings(f, config2, watched) {
  if (!config2.watches.length) return [];
  const out = [];
  const add = (w, x) => out.push({
    rule: x.rule ?? (w.name ? "watched-function" : "watched-path"),
    category: "config",
    severity: x.severity ?? SEVERITY[w.level],
    title: x.title,
    why: x.why,
    check: x.check ?? w.note ?? ASK,
    path: f.path,
    ...w.note && !x.check ? { note: w.note } : {},
    ...x.line ? { line: x.line.type === "del" ? x.line.oldNo : x.line.newNo, lineType: x.line.type, excerpt: x.line.text.trim().slice(0, 160) } : {}
  });
  const paths = config2.watches.filter((w) => !w.name && matches(w, f)).sort((a2, b) => SEVERITY[b.level] - SEVERITY[a2.level]);
  for (const w of paths.filter((w2, i) => i === 0 || w2.note)) {
    const movedOut = !w.where(f.path);
    add(w, {
      title: movedOut ? "Moved out of a path your team watches" : "Your team marked this path as sensitive",
      why: movedOut ? `This file was ${f.oldPath}, which .reviewmap.json watches as ${w.level}. Add its new path there to keep watching it.` : `.reviewmap.json lists this path under "watch" as ${w.level}.`
    });
  }
  const own = watched.spans.filter((s) => s.path === f.path);
  for (const w of config2.watches) {
    const spans = own.filter((s) => s.rule === w.key);
    const hit = (s) => changedOn(f, s.side).find((l) => within(l, s.side, s));
    if (w.name) {
      const here = spans.filter((s) => !s.from).map((s) => ({ s, line: hit(s) })).filter((x) => x.line);
      const gone = here.find((x) => x.s.gone);
      const first = gone ?? here.find((x) => x.s.side === "new") ?? here[0];
      if (first) {
        const to = first.s.to;
        add(w, {
          line: first.line,
          title: gone ? to ? `\`${w.name}\` moved to ${to}` : `\`${w.name}\` was removed or renamed` : `\`${w.name}\` changed, and your team watches it`,
          why: `.reviewmap.json watches this function as ${w.level}.${gone ? to ? " It\u2019s still watched there in this change." : ' Update the "watch" list if that\u2019s intended.' : ""}`
        });
      }
    }
    const moved2 = spans.filter((s) => s.from).map((s) => ({ s, line: hit(s) })).filter((x) => x.line);
    if (!moved2.length || !w.name && paths.some((p) => SEVERITY[p.level] >= SEVERITY[w.level])) continue;
    for (const from of new Set(moved2.map((x) => x.s.from))) {
      const parts = moved2.filter((x) => x.s.from === from);
      const added2 = tellingLines(changedOn(f, "new").filter((l) => parts.some((x) => within(l, "new", x.s)))).length;
      const same = parts.reduce((n, x) => n + x.s.same, 0);
      const edited = Math.max(0, added2 - same);
      add(w, {
        line: parts[0].line,
        title: `Watched code moved here from ${from}`,
        why: `.reviewmap.json watches it as ${w.level}. ${edited ? `${edited} of its ${added2} lines changed on the way` : "Its lines are the same as before"}. Add the new place to the "watch" list to keep watching it.`
      });
    }
  }
  for (const m of watched.missing.filter((x) => x.path === f.path)) {
    const w = config2.watches.find((x) => x.key === m.rule);
    if (w)
      add(w, {
        rule: "watch-not-found",
        severity: 1,
        title: `Can\u2019t find \`${w.name}\` in this file`,
        why: `.reviewmap.json watches "${w.key}", but ${language(f.path) ? "nothing with that name is defined here" : "it isn\u2019t here"}. It may have been renamed or moved earlier.`,
        check: `Fix or remove "${w.key}" in .reviewmap.json.`
      });
  }
  return out;
}

// src/core/analyze.ts
var WEIGHT = { 1: 1, 2: 4, 3: 10, 4: 25 };
var MAX_PER_RULE = 4;
var LEVEL_RANK = { skip: 0, low: 1, medium: 2, high: 3, critical: 4 };
function noiseOf(f, kind) {
  if (kind === "lockfile") return "lockfile";
  if (kind === "generated") return "generated";
  if (f.binary) return "binary";
  if (f.status === "renamed" && f.hunks.length === 0) return "rename";
  if (whitespaceOnly(f)) return "formatting";
  return void 0;
}
function levelOf(findings, noise, ownRules) {
  const byRule = /* @__PURE__ */ new Map();
  for (const f of findings) byRule.set(f.rule, [...byRule.get(f.rule) ?? [], f]);
  let score = 0;
  let max = 0;
  for (const list2 of byRule.values()) {
    const s = list2[0].severity;
    max = Math.max(max, s);
    score += WEIGHT[s] + Math.min(list2.length - 1, 3);
  }
  if (noise && max < 3) return { score, level: "skip" };
  if (max === 4 || !ownRules && score >= 40) return { score, level: "critical" };
  if (max === 3 || !ownRules && score >= 15) return { score, level: "high" };
  if (max === 2 || !ownRules && score >= 4) return { score, level: "medium" };
  return { score, level: "low" };
}
function copyPaste(files) {
  const WINDOW = 6;
  const seen = /* @__PURE__ */ new Map();
  const out = [];
  const reported = /* @__PURE__ */ new Set();
  for (const r of files) {
    if (r.noise || r.kind === "test" || r.kind === "docs") continue;
    for (const h of r.file.hunks) {
      const lines = h.lines.filter((l) => l.type === "add" && l.text.trim().length > 6);
      for (let i = 0; i + WINDOW <= lines.length; i++) {
        const key2 = lines.slice(i, i + WINDOW).map((l) => l.text.trim()).join("\n");
        const where2 = `${r.file.path}:${lines[i].newNo}`;
        const first = seen.get(key2);
        if (first === void 0) seen.set(key2, where2);
        else if (!reported.has(r.file.path + first) && first !== where2) {
          reported.add(r.file.path + first);
          out.push({
            rule: "copy-paste",
            category: "hygiene",
            severity: 2,
            title: "Repeated block of code",
            why: `The same ${WINDOW}+ lines also appear at ${first}. Copies drift apart and bugs get fixed in only one place.`,
            check: "Pull the shared logic into one function.",
            path: r.file.path,
            line: lines[i].newNo,
            lineType: "add",
            excerpt: lines[i].text.trim()
          });
        }
      }
    }
  }
  return out;
}
function tune(findings, config2) {
  const out = [];
  const own = new Set(config2.custom.map((c) => c.rule.id));
  for (const f of findings) {
    const s = config2.severity(f.rule);
    if (s === null || s === void 0 && config2.onlyMyRules && !own.has(f.rule)) continue;
    out.push(s ? { ...f, severity: s } : f);
  }
  return out;
}
function analyze(diffText, config2 = NO_CONFIG, found) {
  const files = parseDiff(diffText);
  const watched = found ?? locateWatched(files, config2);
  const reports = files.map((file) => {
    const kind = kindOf(file);
    const ctx = { path: file.path, kind, language: language(file.path) };
    const noise = config2.ignored(file.path) ? "ignored" : noiseOf(file, kind);
    const findings = [];
    if (noise === "ignored") return { file, kind, language: ctx.language, noise, findings, score: 0, level: "skip" };
    if (!noise)
      for (const c of config2.custom) {
        if (!c.where(file.path)) continue;
        let hits = 0;
        for (const h of file.hunks)
          for (const l of h.lines) {
            if (l.type !== (c.rule.on ?? "add") || hits >= MAX_PER_RULE || l.text.length > 2e3 || !c.re.test(l.text)) continue;
            hits++;
            findings.push({
              rule: c.rule.id,
              title: c.rule.title,
              why: c.rule.why ?? "A rule from this repo\u2019s .reviewmap.json.",
              check: c.rule.check ?? c.rule.why ?? c.rule.title,
              severity: c.severity,
              category: c.rule.category ?? "hygiene",
              path: file.path,
              line: l.type === "add" ? l.newNo : l.oldNo,
              lineType: l.type,
              excerpt: l.text.trim().slice(0, 160)
            });
          }
      }
    const prose = isProse(file.path);
    for (const rule of RULES) {
      if (prose && !rule.inProse) continue;
      if (rule.scope === "file") {
        if (rule.test(file, ctx)) {
          findings.push({ rule: rule.id, title: rule.title, why: rule.why, check: rule.check, severity: rule.severity, category: rule.category, path: file.path });
        }
        continue;
      }
      if (noise && noise !== "rename") continue;
      if (rule.where && !rule.where(ctx)) continue;
      const side = rule.on ?? "add";
      let hits = 0;
      for (const h of file.hunks) {
        for (const l of h.lines) {
          if (l.type !== side || hits >= MAX_PER_RULE) continue;
          if (!rule.test.test(l.text) || rule.unless && rule.unless.test(l.text)) continue;
          hits++;
          findings.push({
            rule: rule.id,
            title: rule.title,
            why: rule.why,
            check: rule.check,
            severity: rule.severity,
            category: rule.category,
            path: file.path,
            line: side === "add" ? l.newNo : l.oldNo,
            lineType: l.type,
            excerpt: l.text.trim().slice(0, 160)
          });
        }
      }
    }
    if (!noise && (kind === "code" || kind === "migration")) {
      for (const h of file.hunks) {
        let run2 = 0;
        let start = 0;
        for (const l of h.lines) {
          if (l.type === "add") {
            if (run2 === 0) start = l.newNo ?? 0;
            run2++;
          } else run2 = 0;
          if (run2 === 120) {
            findings.push({
              rule: "big-block",
              category: "size",
              severity: 2,
              title: "120+ new lines in one block",
              why: "Long blocks of new code are where reviews skim. Generated code often arrives this way.",
              check: "Read this block slowly, or ask for it to be split into smaller functions.",
              path: file.path,
              line: start,
              lineType: "add"
            });
          }
        }
      }
    }
    return { file, kind, language: ctx.language, noise, findings, score: 0, level: "low" };
  });
  for (const f of copyPaste(reports)) reports.find((r) => r.file.path === f.path)?.findings.push(f);
  for (const r of reports) {
    if (r.noise === "ignored") continue;
    r.findings = tune(r.findings, config2);
    const own = watchFindings(r.file, config2, watched);
    r.findings.push(...own);
    r.findings.sort((a2, b) => b.severity - a2.severity || (a2.line ?? 0) - (b.line ?? 0));
    Object.assign(r, levelOf(r.findings, own.some((f) => f.rule !== "watch-not-found") ? void 0 : r.noise, config2.onlyMyRules));
  }
  reports.sort((a2, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a2.level] || b.score - a2.score || a2.file.path.localeCompare(b.file.path));
  const prFindings = [];
  const codeAdded = reports.filter((r) => r.kind === "code" && !r.noise).reduce((s, r) => s + r.file.additions, 0);
  const testAdded = reports.filter((r) => r.kind === "test").reduce((s, r) => s + r.file.additions, 0);
  if (codeAdded >= 60 && testAdded === 0) {
    prFindings.push({
      rule: "no-tests",
      category: "tests",
      severity: 3,
      title: `${codeAdded} lines of new code, no test changes`,
      why: "New behaviour without tests is only checked by whoever reads this PR.",
      check: "Ask for tests that cover the new behaviour, or confirm existing tests already do."
    });
  }
  const reviewFiles = reports.filter((r) => r.level !== "skip");
  if (reviewFiles.length > 30) {
    prFindings.push({
      rule: "big-pr",
      category: "size",
      severity: 2,
      title: `${reviewFiles.length} files to review`,
      why: "Very large pull requests get approved without being read.",
      check: "Could this be split into a few smaller pull requests?"
    });
  }
  prFindings.splice(0, prFindings.length, ...tune(prFindings, config2));
  const skipped = reports.filter((r) => r.level === "skip");
  const changed3 = (r) => r.file.additions + r.file.deletions;
  const minutes = Math.max(
    1,
    Math.round(reviewFiles.reduce((s, r) => s + changed3(r) / 8 + (LEVEL_RANK[r.level] >= 3 ? 3 : 0.5), 0))
  );
  const all = [...prFindings, ...reports.flatMap((r) => r.findings)];
  const byRule = /* @__PURE__ */ new Map();
  for (const f of all) {
    const key2 = f.note ? `${f.rule} ${f.note}` : f.rule;
    const e = byRule.get(key2) ?? { severity: f.severity, category: f.category, check: f.check, paths: /* @__PURE__ */ new Set() };
    if (f.path) e.paths.add(f.path);
    byRule.set(key2, e);
  }
  const checklist = [...byRule.values()].filter((e) => e.severity >= 2).sort((a2, b) => b.severity - a2.severity).map((e) => ({ category: e.category, check: e.check, paths: [...e.paths] }));
  const top = Math.max(0, ...reports.map((r) => LEVEL_RANK[r.level]), ...prFindings.map((f) => f.severity === 4 ? 4 : f.severity === 3 ? 3 : 2));
  const level = Object.keys(LEVEL_RANK).find((l) => LEVEL_RANK[l] === top) ?? "low";
  const has2 = (path, start, end) => files.some((f) => f.path === path && f.hunks.some((h) => h.lines.some((l) => l.type === "add" && l.newNo >= start && l.newNo <= end)));
  return {
    files: reports,
    ownRules: config2.onlyMyRules,
    moves: watched.moves.filter((m) => has2(m.to, m.start, m.end)),
    prFindings,
    totals: {
      files: reports.length,
      additions: reports.reduce((s, r) => s + r.file.additions, 0),
      deletions: reports.reduce((s, r) => s + r.file.deletions, 0),
      reviewFiles: reviewFiles.length,
      skippedFiles: skipped.length,
      skippedLines: skipped.reduce((s, r) => s + changed3(r), 0)
    },
    level: reports.length ? level : "skip",
    minutes,
    checklist
  };
}
function checklistMarkdown(r) {
  const lines = ["### Review checklist", ""];
  for (const c of r.checklist) {
    const where2 = c.paths.length ? ` (${c.paths.slice(0, 3).map((p) => `\`${p}\``).join(", ")}${c.paths.length > 3 ? ` +${c.paths.length - 3} more` : ""})` : "";
    lines.push(`- [ ] ${c.check}${where2}`);
  }
  if (!r.checklist.length) lines.push("- [ ] Nothing risky found. A normal read-through is enough.");
  lines.push("", `_${r.totals.reviewFiles} of ${r.totals.files} files need review \xB7 made with [Review Map](https://yuvraj-ships.github.io/reviewmap/)_`);
  return lines.join("\n");
}

// src/core/summary.ts
var LEVEL_LABEL = { critical: "Critical", high: "Careful", medium: "Look", low: "Glance", skip: "Skip" };
var SITE = "https://yuvraj-ships.github.io/reviewmap/";
function noiseText(f) {
  switch (f.noise) {
    case "formatting":
      return "only whitespace and formatting changed";
    case "rename":
      return "renamed, content unchanged";
    case void 0:
      return "nothing to review";
    case "lockfile":
      return "lockfile";
    case "ignored":
      return "ignored in .reviewmap.json";
    default:
      return `${f.noise} file`;
  }
}
function reviewOrder(r) {
  return r.files.filter((f) => f.level !== "skip");
}
function carefulCount(r) {
  return r.files.filter((f) => LEVEL_RANK[f.level] >= LEVEL_RANK.high).length;
}
var OWN_RULES_TEXT = "Rated only by the rules in .reviewmap.json. The built-in checks are off unless listed there.";
function verdict(r) {
  const careful = carefulCount(r);
  if (careful > 0) return `${careful} file${careful === 1 ? "" : "s"} need${careful === 1 ? "s" : ""} a careful look.`;
  if (r.ownRules && reviewOrder(r).length) return r.files.some((f) => f.findings.length) ? "Your team\u2019s rules flag something small." : "Nothing here matches your team\u2019s rules.";
  if (reviewOrder(r).length) return "Nothing alarming. A normal read-through is enough.";
  return "Only generated files and formatting. Nothing to review.";
}
function minutesText(m) {
  if (m < 2) return "a minute or two";
  if (m < 60) return `about ${Math.round(m)} min`;
  const hours = Math.round(m / 30) / 2;
  return `about ${hours} hour${hours === 1 ? "" : "s"}`;
}
function atLeast(r, level) {
  return LEVEL_RANK[r.level] >= LEVEL_RANK[level];
}
function raise(r, problems) {
  if (r.ownRules) return r;
  const worse = (a2, b) => LEVEL_RANK[b] > LEVEL_RANK[a2] ? b : a2;
  const files = r.files.map((f) => ({ ...f, level: problems.filter((p) => p.path === f.file.path).reduce((l, p) => worse(l, p.severity), f.level) }));
  files.sort((a2, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a2.level]);
  return { ...r, files, level: files.reduce((l, f) => worse(l, f.level), r.level) };
}

// src/node/format.ts
var plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
var where = (f) => f.line ? `${f.lineType === "del" ? "removed line " : "L"}${f.line}` : "";
var esc = (s) => s.replace(/\|/g, "\\|").replace(/</g, "&lt;");
function fileLink(path, line, o2) {
  if (!o2.blobBase) return `\`${path}\``;
  const url = o2.blobBase + path.split("/").map(encodeURIComponent).join("/") + (line ? `#L${line}` : "");
  return `[\`${path}\`](${url})`;
}
function formatMarkdown(report, o2 = {}) {
  const problems = o2.problems ?? [];
  const r = problems.length ? raise(report, problems) : report;
  const out = [];
  if (o2.marker) out.push(o2.marker);
  const skipped = r.files.filter((f) => f.level === "skip");
  out.push(`### Review Map: ${verdict(r)}`, "");
  out.push(
    [
      `**${LEVEL_LABEL[r.level]}**`,
      `${plural(r.totals.files, "file")}, +${r.totals.additions} \u2212${r.totals.deletions}`,
      `${minutesText(r.minutes)} to review`,
      skipped.length ? `${skipped.length} safe to skip` : ""
    ].filter(Boolean).join(" \xB7 "),
    ""
  );
  if (r.ownRules) out.push(`_${OWN_RULES_TEXT}_`, "");
  const order = reviewOrder(r);
  if (o2.detail) {
    for (const f of order) {
      out.push(`#### ${LEVEL_LABEL[f.level]}: \`${f.file.path}\` (+${f.file.additions} \u2212${f.file.deletions})`, "");
      if (!f.findings.length) out.push("Nothing flagged.", "");
      for (const x of f.findings) {
        out.push(`- **${x.title}**${x.line ? ` (${where(x)})` : ""}. ${x.why} Check: ${x.check}`);
        if (x.excerpt) out.push(`  \`${x.excerpt.slice(0, 140).replace(/`/g, "'")}\``);
      }
      for (const m of movesText(r.moves, f.file.path)) out.push(`- ${m}`);
      out.push("");
    }
  } else if (order.length) {
    out.push("| Level | File | What stands out |", "| --- | --- | --- |");
    for (const f of order.slice(0, 15)) {
      const own = problems.filter((p) => p.path === f.file.path).sort((a2, b) => LEVEL_RANK[b.severity] - LEVEL_RANK[a2.severity]);
      const firstLine5 = (own.find((p) => p.line) ?? f.findings.find((x) => x.line && x.lineType !== "del"))?.line;
      const titles = [...new Set([...own, ...f.findings].map((x) => "note" in x && x.note ? `${x.title} (check: ${x.note})` : x.title))];
      const why = titles.length ? esc(titles.slice(0, 3).join("; ")) + (titles.length > 3 ? ` +${titles.length - 3} more` : "") : "Nothing flagged";
      out.push(`| ${LEVEL_LABEL[f.level]} | ${fileLink(f.file.path, firstLine5, o2)} | ${why} |`);
    }
    if (order.length > 15) out.push(`| | | +${order.length - 15} more files |`);
    out.push("");
  }
  if (r.prFindings.length) {
    out.push("**Whole pull request**", "");
    for (const x of r.prFindings) out.push(`- **${x.title}.** ${x.why}`);
    out.push("");
  }
  if (!o2.detail && r.moves.length) {
    const lines = (m) => m.end - m.start + 1;
    const total = r.moves.reduce((n, m) => n + lines(m), 0);
    out.push(`<details><summary>Moved code (${plural(total, "line")})</summary>`, "", "Already in the project before, so compare instead of reading it as new:", "");
    for (const m of [...r.moves].sort((a2, b) => lines(b) - lines(a2)).slice(0, 15)) out.push(`- ${plural(lines(m), "line")} from \`${m.from}\` to ${m.from === m.to ? "another place in it" : fileLink(m.to, m.start, o2)}, ${m.edited ? `${m.edited} changed` : "unchanged"}`);
    if (r.moves.length > 15) out.push(`- +${r.moves.length - 15} more`);
    out.push("", "</details>", "");
  }
  if (!o2.detail && r.checklist.length) {
    out.push(`<details><summary>Review checklist (${r.checklist.length})</summary>`, "");
    out.push(checklistMarkdown(r).split("\n").slice(2, -2).join("\n"));
    out.push("", "</details>", "");
  }
  if (skipped.length) {
    if (o2.detail) out.push(`Safe to skip: ${skipped.map((f) => `\`${f.file.path}\` (${noiseText(f)})`).join(", ")}`, "");
    else {
      out.push(`<details><summary>Safe to skip (${skipped.length})</summary>`, "");
      for (const f of skipped) out.push(`- \`${f.file.path}\`: ${noiseText(f)}`);
      out.push("", "</details>", "");
    }
  }
  if (!o2.detail) {
    const links = [o2.mapUrl ? `[${o2.mapText ?? "Open the full map"}](${o2.mapUrl})` : "", `Made with [Review Map](${SITE}). Rule-based, no AI.`].filter(Boolean);
    out.push(`<sub>${links.join(" \xB7 ")}</sub>`);
  }
  return out.join("\n").trimEnd() + "\n";
}
var SARIF_LEVEL = { 4: "error", 3: "warning", 2: "note", 1: "note" };
function formatSarif(r, version) {
  const all = r.files.flatMap((f) => f.findings).concat(r.prFindings);
  const ruleIds = [...new Set(all.map((f) => f.rule))];
  const rules = ruleIds.map((id) => {
    const known = RULES.find((x) => x.id === id);
    const sample = all.find((f) => f.rule === id);
    return {
      id,
      name: id.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase()),
      shortDescription: { text: known?.title ?? sample.title },
      fullDescription: { text: sample.why },
      help: { text: sample.check },
      defaultConfiguration: { level: SARIF_LEVEL[sample.severity] },
      properties: { category: sample.category, severity: SEVERITY_LABEL[sample.severity] }
    };
  });
  const results = all.map((f) => ({
    ruleId: f.rule,
    ruleIndex: ruleIds.indexOf(f.rule),
    level: SARIF_LEVEL[f.severity],
    message: { text: `${f.title}. ${f.why} Check: ${f.check}` },
    locations: f.path ? [
      {
        physicalLocation: {
          artifactLocation: { uri: f.path },
          // Lines from removed code don't exist in the new file, so point at the file only.
          ...f.line && f.lineType !== "del" ? { region: { startLine: f.line } } : {}
        }
      }
    ] : []
  }));
  return JSON.stringify(
    {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [{ tool: { driver: { name: "Review Map", version, informationUri: SITE, rules } }, results }]
    },
    null,
    2
  ) + "\n";
}

// src/core/embedded.ts
var slot = (json) => `<script type="application/json" id="reviewmap-data">${json}</script>`;
var EMPTY_SLOT = slot("null");
function embedReport(template, data) {
  if (template.split(EMPTY_SLOT).length !== 2) throw new Error("The report template is damaged: its data slot is missing.");
  return template.replace(EMPTY_SLOT, () => slot(JSON.stringify(data).replace(/</g, "\\u003c")));
}

// src/node/checkout.ts
import { execFileSync } from "child_process";
function checkedOut(dir, headSha) {
  const git = (...args2) => {
    try {
      return execFileSync("git", args2, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  if (!headSha) return false;
  if (git("rev-parse", "HEAD") === headSha) return true;
  const header = git("cat-file", "-p", "HEAD").split(/\r?\n\r?\n/)[0];
  const parents = [...header.matchAll(/^parent ([0-9a-f]+)$/gm)].map((m) => m[1]);
  return parents.length > 1 && parents[1] === headSha;
}

// src/node/ship.ts
import { execFileSync as execFileSync2 } from "child_process";
import { readdirSync, readFileSync, statSync } from "fs";
import { basename, join, relative, resolve, sep } from "path";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { dirname } from "path";

// src/core/ship/project.ts
var SKIP_DIR = /(^|\/)(node_modules|bower_components|\.git|\.hg|dist|build|out|\.next|\.nuxt|\.output|\.svelte-kit|\.vercel|\.netlify|\.turbo|\.cache|\.parcel-cache|coverage|vendor|venv|\.venv|virtualenv|__pycache__|\.pytest_cache|\.mypy_cache|\.expo|\.dart_tool|\.fvm|\.symlinks|ephemeral|Pods|DerivedData|\.gradle|target|\.idea|\.vscode|\.terraform|\.wrangler|\.angular|storybook-static)(\/|$)/;
var LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|Pipfile\.lock|uv\.lock|Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum|flake\.lock|deno\.lock)$/;
var READ_EXT = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php|java|kts?|cs|rs|swift|dart|sql|rules|json|jsonc|ya?ml|toml|html?|md|mdx|ini|cfg|conf|properties|sh|bash|zsh|ps1|tf|tfvars|xml|plist|gradle|pem|key|xcprivacy|entitlements|pbxproj|swift|m|mm|arb)$/i;
var READ_NAME = /(^|\/)(requirements[\w.-]*\.txt|\.env(\.[\w.-]+)?|\.gitignore|\.npmrc|\.yarnrc(\.yml)?|\.pypirc|Dockerfile[\w.-]*|docker-compose[\w.-]*|Procfile|firestore\.rules|storage\.rules|database\.rules\.json|\.netrc|credentials|config|id_rsa|id_ed25519|id_ecdsa)$/i;
var NAME_ONLY = /\.(sqlite3?|db|db3|p12|pfx|jks|keystore|bak|dump|backup)$/i;
var MINIFIED = /\.min\.(js|css)$|\.map$|\.bundle\.js$|(^|\/)(chunk|vendor)[-.][\w-]+\.js$/i;
var MAX_READ_BYTES = 400 * 1024;
var MAX_FILES = 4e3;
function wanted(path) {
  if (/^(.*\/)?\.vscode\/(mcp\.json|x\.ts)$/.test(path) && !SKIP_DIR.test(path.replace(/(^|\/)\.vscode\/[^/]+$/, ""))) return path.endsWith("mcp.json") ? "read" : "name";
  if (SKIP_DIR.test(path) || LOCKFILE.test(path) || MINIFIED.test(path)) return "skip";
  if (NAME_ONLY.test(path)) return "name";
  if (READ_EXT.test(path) || READ_NAME.test(path)) return "read";
  return "skip";
}
var isEnvFile = (p) => /(^|\/)\.env(\.[\w.-]+)?$/.test(p);
var isEnvTemplate = (p) => /\.(example|sample|template|dist|defaults|tmpl|tpl)$|\.env\.(example|sample|template)/i.test(p);
var isTest = (p) => /(^|\/)(__tests__|__mocks__|tests?|spec|specs|fixtures?|mocks?|e2e|cypress|playwright|examples?|samples?|demo|docs?)\/|\.(test|spec|stories|story)\.[\w]+$|(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$/i.test(p);
var isDocs = (p) => /\.(md|mdx)$/i.test(p);
var SERVER_PATH = /(^|\/)(api|server|servers|backend|functions|lambda|lambdas|edge-functions|workers?|cron|jobs|scripts|routes\/api|app\/api|pages\/api|server\/api|netlify\/functions|supabase\/functions|convex|trpc|actions)\/|\.server\.[jt]sx?$|(^|\/)\+(page|layout)\.server\.[jt]s$|(^|\/)\+server\.[jt]s$|(^|\/)(middleware|route|server|instrumentation)\.[jt]s$|\.(py|rb|go|php|java|kt|cs|rs)$/i;
var HARD_SERVER_PATH = /^(api|server|backend|functions)\/|(^|\/)(supabase\/functions|netlify\/functions|pages\/api|app\/api|routes\/api|server\/api|src\/server)\/|\.server\.[jt]sx?$|(^|\/)\+(page|layout)\.server\.[jt]s$|(^|\/)\+server\.[jt]s$|(^|\/)(src\/)?(middleware|instrumentation)\.[jt]s$|\.(py|rb|go|php|java|kt|cs|rs)$/i;
var CLIENT_PATH = /(^|\/)(public|static|www|assets)\/.*\.(m?js|html?)$|\.(html?|vue|svelte)$|(^|\/)(components|hooks|contexts?|stores?|ui|views|screens|widgets)\//i;
var APP_PATH = /\.dart$|(^|\/)(android\/)?app\/src\/(main|release)\/|(^|\/)ios\/.*\.(swift|m|mm|plist|xcprivacy)$|\.swift$|(^|\/)app\.(json|config\.[jt]s)$|(^|\/)(android|ios)\//;
var NOT_APP = /^(functions|server|backend|api|supabase|cloud-functions|firebase\/functions)\/|(^|\/)(test|integration_test|test_driver|fastlane)\/|\.(gradle|kts|properties|pbxproj|podspec|rb|lock|sh|yml|yaml)$|(^|\/)(Podfile|Gemfile|gradlew)$/;
var isAppFile = (path, stack) => stack.app && (APP_PATH.test(path) || stack.mobile && /\.[jt]sx?$/.test(path) && !/(^|\/)(scripts|server|api)\/|\.config\.[jt]s$/.test(path)) && !NOT_APP.test(path);
function detectStack(files) {
  const deps = /* @__PURE__ */ new Set();
  for (const f of files) {
    if (!/(^|\/)package\.json$/.test(f.path) || /(^|\/)node_modules\//.test(f.path)) continue;
    try {
      const pkg = JSON.parse(f.text);
      for (const k of ["dependencies", "devDependencies", "peerDependencies"]) for (const d of Object.keys(pkg[k] ?? {})) deps.add(d);
    } catch {
    }
  }
  const pubspec = files.filter((f) => /(^|\/)pubspec\.yaml$/.test(f.path)).map((f) => f.text).join("\n");
  const flutter = /^\s*flutter\s*:\s*$|sdk:\s*flutter/m.test(pubspec);
  const dart = (...names) => names.some((n) => new RegExp(`^\\s+${n}\\s*:`, "m").test(pubspec));
  const py = files.filter((f) => /(^|\/)(requirements[\w-]*\.txt|pyproject\.toml|Pipfile)$/.test(f.path)).map((f) => f.text.toLowerCase()).join("\n");
  const has2 = (...names) => names.some((n) => deps.has(n) || [...deps].some((d) => d.startsWith(n + "/")));
  const anyPath = (re) => files.some((f) => re.test(f.path));
  const stack = {
    next: has2("next"),
    spa: has2("vite", "react-scripts", "@vitejs/plugin-react", "parcel", "@angular/core") && !has2("next", "@sveltejs/kit", "nuxt", "@remix-run/node", "astro"),
    mobile: has2("expo", "react-native"),
    supabase: has2("@supabase") || has2("@supabase/supabase-js") || dart("supabase_flutter", "supabase") || anyPath(/(^|\/)supabase\/(config\.toml|migrations\/)/) || py.includes("supabase"),
    firebase: has2("firebase", "firebase-admin", "@react-native-firebase/app") || dart("firebase_core") || anyPath(/(^|\/)(firebase\.json|firestore\.rules|\.firebaserc)$/),
    stripe: has2("stripe", "@stripe/stripe-js", "@stripe/stripe-react-native") || dart("flutter_stripe") || py.includes("stripe"),
    ai: has2("openai", "@anthropic-ai/sdk", "ai", "@ai-sdk", "@google/generative-ai", "@google/genai", "groq-sdk", "replicate", "@mistralai/mistralai") || dart("google_generative_ai", "dart_openai", "firebase_ai", "firebase_vertexai", "openai_dart", "anthropic_sdk_dart") || /openai|anthropic|google-generativeai|langchain/.test(py),
    flutter,
    android: anyPath(/(^|\/)src\/main\/AndroidManifest\.xml$/),
    ios: anyPath(/(^|\/)(Info\.plist|project\.pbxproj)$/) && anyPath(/(^|\/)ios\/|\.xcodeproj\/|\.swift$/),
    app: false,
    names: []
  };
  stack.app = stack.mobile || flutter || (stack.android || stack.ios) && !stack.next && !stack.spa;
  const label = [
    [stack.next, "Next.js"],
    [has2("vite"), "Vite"],
    [has2("react-scripts"), "Create React App"],
    [has2("@sveltejs/kit"), "SvelteKit"],
    [has2("nuxt"), "Nuxt"],
    [has2("astro"), "Astro"],
    [has2("@remix-run/node", "@remix-run/react"), "Remix"],
    [has2("expo"), "Expo"],
    [has2("react-native") && !has2("expo"), "React Native"],
    [flutter, "Flutter"],
    [stack.android && !flutter && !stack.mobile, "Android"],
    [stack.ios && !flutter && !stack.mobile, "iOS"],
    [has2("express"), "Express"],
    [/django/.test(py), "Django"],
    [/flask/.test(py), "Flask"],
    [/fastapi/.test(py), "FastAPI"],
    [stack.supabase, "Supabase"],
    [stack.firebase, "Firebase"],
    [has2("@prisma/client", "prisma"), "Prisma"],
    [has2("drizzle-orm"), "Drizzle"],
    [stack.stripe, "Stripe"],
    [has2("@clerk/nextjs", "@clerk/clerk-react"), "Clerk"],
    [has2("next-auth", "@auth/core"), "Auth.js"],
    [stack.ai, "AI APIs"]
  ];
  stack.names = label.filter(([on]) => on).map(([, n]) => n);
  return stack;
}
function sideOf(path, text, stack) {
  const head = text.slice(0, 400);
  if (/^\s*(['"])use server\1/m.test(head)) return "server";
  if (/^\s*(['"])use client\1/m.test(head)) return "client";
  if (stack.app && isAppFile(path, stack)) return "client";
  if (/(^|\/)(vite|next|nuxt|svelte|astro|tailwind|postcss|webpack|rollup|eslint|babel|jest|vitest|playwright|drizzle|prisma)\.config\.[\w]+$/.test(path)) return "server";
  if (HARD_SERVER_PATH.test(path)) return "server";
  if ((stack.spa || stack.mobile) && /(^|\/)(src|app|lib|utils|services)\/.*\.[jt]sx?$/.test(path)) return "client";
  if (SERVER_PATH.test(path)) return "server";
  if (stack.mobile && /\.[jt]sx?$/.test(path)) return "client";
  if (CLIENT_PATH.test(path)) return "client";
  if (/\.(jsx|tsx)$/.test(path) && !stack.next) return "client";
  return "unknown";
}
function ignoresEnv(files) {
  const gi = files.filter((f) => /(^|\/)\.gitignore$/.test(f.path)).map((f) => f.text).join("\n");
  return /^\s*(\/?\*{0,2}\/?\.env[\w.*-]*|\*\.env|\.env\*?)\s*$/m.test(gi);
}

// src/core/packages.ts
var POPULAR_NPM = new Set(
  `react react-dom next vue nuxt svelte @sveltejs/kit astro angular @angular/core solid-js preact vite webpack rollup esbuild tsup turbo parcel babel @babel/core typescript ts-node tsx
  express fastify koa hono @hono/node-server nestjs @nestjs/core body-parser cors helmet morgan cookie-parser express-session multer compression dotenv cross-env nodemon concurrently
  axios node-fetch got ky undici superagent socket.io socket.io-client ws graphql apollo-server @apollo/client urql graphql-request trpc @trpc/server @trpc/client
  lodash lodash-es underscore ramda date-fns dayjs moment luxon uuid nanoid zod yup joi ajv valibot class-validator chalk kleur picocolors commander yargs inquirer prompts ora debug ms
  semver glob fast-glob globby minimatch rimraf mkdirp fs-extra chokidar execa shelljs cheerio jsdom puppeteer playwright @playwright/test selenium-webdriver
  prisma @prisma/client drizzle-orm drizzle-kit mongoose mongodb pg mysql mysql2 sqlite3 better-sqlite3 sequelize typeorm knex redis ioredis @upstash/redis @supabase/supabase-js @supabase/ssr firebase firebase-admin
  stripe @stripe/stripe-js @stripe/react-stripe-js openai @anthropic-ai/sdk @google/generative-ai @google/genai ai @ai-sdk/openai @ai-sdk/anthropic @ai-sdk/react langchain @langchain/core @langchain/openai replicate groq-sdk cohere-ai @pinecone-database/pinecone @mistralai/mistralai ollama
  resend nodemailer @sendgrid/mail twilio jsonwebtoken jose bcrypt bcryptjs argon2 passport passport-jwt passport-local next-auth @auth/core @clerk/nextjs @clerk/clerk-react lucia better-auth @kinde-oss/kinde-auth-nextjs
  tailwindcss postcss autoprefixer sass less styled-components @emotion/react @emotion/styled clsx classnames tailwind-merge class-variance-authority framer-motion motion gsap three @react-three/fiber @react-three/drei
  @radix-ui/react-dialog @radix-ui/react-slot @headlessui/react @mui/material @chakra-ui/react antd lucide-react react-icons @heroicons/react sonner react-hot-toast react-toastify cmdk vaul
  react-router react-router-dom @tanstack/react-query @tanstack/react-table @tanstack/react-router swr zustand jotai recoil redux @reduxjs/toolkit react-redux mobx immer xstate
  react-hook-form @hookform/resolvers formik react-select react-datepicker react-dropzone recharts chart.js react-chartjs-2 d3 echarts @tiptap/react quill react-markdown marked markdown-it remark rehype gray-matter mdx-bundler
  eslint prettier @typescript-eslint/parser @typescript-eslint/eslint-plugin eslint-config-next eslint-plugin-react eslint-plugin-react-hooks husky lint-staged vitest jest @testing-library/react @testing-library/jest-dom mocha chai sinon supertest msw cypress nock ts-jest @types/node @types/react @types/react-dom @types/express @types/jest
  sharp jimp pdfkit pdf-lib pdfjs-dist xlsx papaparse csv-parse exceljs qrcode jszip archiver formidable busboy mime mime-types sanitize-html dompurify isomorphic-dompurify xss validator marked-react
  winston pino bunyan @sentry/node @sentry/nextjs @sentry/react posthog-js @vercel/analytics @vercel/og @vercel/kv @vercel/postgres @vercel/blob @neondatabase/serverless @planetscale/database @libsql/client @aws-sdk/client-s3 aws-sdk @google-cloud/storage cloudinary uploadthing @uploadthing/react
  expo react-native expo-router @react-navigation/native react-native-reanimated electron electron-builder @tauri-apps/api i18next react-i18next next-intl next-themes rxjs reflect-metadata tslib core-js regenerator-runtime
  bull bullmq node-cron cron agenda p-limit p-queue async bluebird lru-cache node-cache keyv cookie js-cookie qs query-string form-data http-proxy-middleware compression-webpack-plugin html-webpack-plugin
  web-vitals workbox-webpack-plugin serve http-server live-server browser-sync pm2 forever cheerio-httpcli tough-cookie user-agents puppeteer-extra yaml js-yaml toml ini xml2js fast-xml-parser
  openapi-types swagger-ui-express @apidevtools/swagger-parser google-auth-library googleapis @octokit/rest octokit discord.js telegraf grammy @slack/web-api @slack/bolt twitter-api-v2 youtube-dl-exec ytdl-core`.split(/\s+/).filter(Boolean)
);
var POPULAR_PYPI = new Set(
  `requests urllib3 httpx aiohttp flask django fastapi starlette uvicorn gunicorn pydantic sqlalchemy alembic psycopg2 psycopg2-binary psycopg asyncpg pymongo redis celery
  numpy pandas scipy matplotlib seaborn plotly scikit-learn tensorflow keras torch torchvision transformers datasets accelerate tokenizers sentence-transformers huggingface-hub diffusers
  openai anthropic google-generativeai google-genai langchain langchain-openai langchain-community langchain-core llama-index tiktoken groq cohere replicate pinecone-client chromadb faiss-cpu
  beautifulsoup4 lxml selenium playwright scrapy pillow opencv-python python-dotenv pyyaml toml click typer rich tqdm loguru pytest pytest-asyncio pytest-cov black ruff mypy flake8 isort pylint
  boto3 botocore google-cloud-storage firebase-admin supabase stripe twilio sendgrid jinja2 werkzeug itsdangerous markupsafe passlib bcrypt pyjwt python-jose cryptography paramiko
  streamlit gradio jupyter notebook ipython python-multipart websockets six setuptools wheel pip certifi charset-normalizer idna attrs packaging python-dateutil pytz arrow pendulum
  pyarrow polars duckdb sqlmodel marshmallow django-rest-framework djangorestframework django-cors-headers whitenoise channels dj-database-url psutil schedule apscheduler`.split(/\s+/).filter(Boolean)
);
var NODE_BUILTINS = new Set(
  "assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi worker_threads zlib test sqlite".split(" ")
);
function distance(a2, b, max) {
  if (Math.abs(a2.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a2.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a2.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a2[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a2[i - 1] === b[j - 2] && a2[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1);
      d[i][j] = v;
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
  }
  return d[a2.length][b.length];
}
var squash = (s) => s.toLowerCase().replace(/[-_.]/g, "");
function lookalike(name2, eco) {
  const popular = eco === "npm" ? POPULAR_NPM : POPULAR_PYPI;
  const n = eco === "pypi" ? name2.toLowerCase().replace(/[_.]/g, "-") : name2;
  if (popular.has(n) || n.length < 4) return void 0;
  const bare2 = n.replace(/^@[^/]+\//, "");
  for (const p of popular) {
    const pb = p.replace(/^@[^/]+\//, "");
    if (pb.length < 4) continue;
    if (squash(n) === squash(p) && n !== p) return p;
    if (p.startsWith("@") && n === pb && !popular.has(n) && pb.length >= 8) return p;
    const max = pb.length >= 9 ? 2 : 1;
    const sameScope = (n.startsWith("@") ? n.split("/")[0] : "") === (p.startsWith("@") ? p.split("/")[0] : "");
    if (sameScope && distance(bare2, pb, max) <= max) {
      if (/^(@types\/|eslint-|@eslint\/|babel-|@babel\/)/.test(n)) continue;
      return p;
    }
  }
  return void 0;
}
var DEP_BLOCKS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
function declaredDeps(files) {
  const out = [];
  for (const f of files) {
    if (/(^|\/)node_modules\//.test(f.path)) continue;
    const lines = f.text.split(/\r?\n/);
    const lineOf2 = (re) => {
      const i = lines.findIndex((l) => re.test(l));
      return i < 0 ? void 0 : i + 1;
    };
    if (/(^|\/)package\.json$/.test(f.path)) {
      let pkg;
      try {
        pkg = JSON.parse(f.text);
      } catch {
        continue;
      }
      for (const block of DEP_BLOCKS) {
        const deps = pkg[block];
        if (!deps || typeof deps !== "object") continue;
        for (const [name2, spec] of Object.entries(deps)) {
          if (typeof spec !== "string") continue;
          out.push({ name: name2, eco: "npm", path: f.path, line: lineOf2(new RegExp(`^\\s*"${name2.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}"\\s*:`)), spec, dev: block === "devDependencies" });
        }
      }
    } else if (/(^|\/)requirements[\w.-]*\.txt$/.test(f.path)) {
      lines.forEach((l, i) => {
        const m = /^\s*([A-Za-z0-9][\w.-]*)\s*(\[[^\]]*\])?\s*([<>=!~].*)?$/.exec(l.replace(/\s+#.*$/, ""));
        if (m && !/^(-|git\+|https?:)/.test(l.trim())) out.push({ name: m[1], eco: "pypi", path: f.path, line: i + 1, spec: m[3]?.trim() });
      });
    } else if (/(^|\/)pyproject\.toml$/.test(f.path)) {
      let inDeps = false;
      lines.forEach((l, i) => {
        if (/^\s*(dependencies|dev-dependencies|optional-dependencies)\s*=\s*\[/.test(l) || /^\s*\[(project\.optional-dependencies|dependency-groups)/.test(l)) inDeps = true;
        else if (/^\s*\[tool\.poetry\.(dev-)?dependencies\]/.test(l) || /^\s*\[tool\.poetry\.group\.\w+\.dependencies\]/.test(l)) {
          inDeps = true;
          return;
        } else if (/^\s*\[/.test(l)) inDeps = false;
        if (!inDeps) return;
        const quoted = [...l.matchAll(/["']([A-Za-z0-9][\w.-]*)\s*(\[[^\]]*\])?\s*([<>=!~][^"']*)?["']/g)];
        for (const m of quoted) if (m[1] !== "python") out.push({ name: m[1], eco: "pypi", path: f.path, line: i + 1, spec: m[3] });
        const poetry = /^\s*([A-Za-z0-9][\w.-]*)\s*=\s*["'{]/.exec(l);
        if (poetry && !quoted.length && poetry[1] !== "python") out.push({ name: poetry[1], eco: "pypi", path: f.path, line: i + 1 });
      });
    }
  }
  return out;
}
function packageOfImport(spec) {
  if (/^(\.|\/|~|#|@\/|\$|node:|bun:|deno:|virtual:|astro:|https?:|data:|npm:|jsr:)/.test(spec)) return void 0;
  const parts = spec.split("/");
  const name2 = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  if (NODE_BUILTINS.has(name2) || !/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name2)) return void 0;
  return name2;
}
var STATIC_IMPORT = /^\s*(?:import\s+(?:type\s+)?(?:[\w$*{}\s,]+\s+from\s+)?|export\s+(?:type\s+)?[\w$*{}\s,]+\s+from\s+|\}\s*from\s+)["']([^"'\s]+)["']/g;
var DYNAMIC_IMPORT = /(?:^|[\s=(,:;!?&|])(?:require|import)\s*\(\s*["']([^"'\s]+)["']\s*\)/g;
function importsOf(text) {
  const out = [];
  text.split(/\r?\n/).forEach((l, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
    const unquoted = /^\s*["'`]/.test(l) ? "" : l;
    for (const m of [...unquoted.matchAll(STATIC_IMPORT), ...unquoted.matchAll(DYNAMIC_IMPORT)]) {
      const name2 = packageOfImport(m[1]);
      if (name2) out.push({ name: name2, line: i + 1 });
    }
  });
  return out;
}

// src/core/ship/extra.ts
var code = (p) => `\`${p}\``;
var at = (p, line) => `${code(p)}${line ? ` (line ${line})` : ""}`;
var JS2 = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro)$/;
function aliasPrefixes(c) {
  const out = [];
  for (const f of c.files) {
    if (!/(^|\/)(tsconfig|jsconfig)[\w.-]*\.json$/.test(f.path)) continue;
    for (const m of f.text.matchAll(/"([^"*]+)\*?"\s*:\s*\[/g)) out.push(m[1].replace(/\/$/, ""));
  }
  for (const f of c.files) {
    if (!/(^|\/)(vite|vitest|webpack|svelte|astro|nuxt)\.config\.[cm]?[jt]s$/.test(f.path)) continue;
    for (const m of f.text.matchAll(/["']([@~#$][\w/-]*)["']\s*:/g)) out.push(m[1]);
  }
  return out;
}
var packages = {
  id: "packages",
  name: "Made-up and misspelled packages",
  passed: "Every package is declared, and none looks like a misspelling of a popular one.",
  applies: (c) => c.files.some((f) => /(^|\/)(package\.json|requirements[\w.-]*\.txt|pyproject\.toml)$/.test(f.path)),
  run(c) {
    const out = [];
    const deps = declaredDeps(c.files);
    for (const d of deps) {
      const like = lookalike(d.name, d.eco);
      if (like)
        out.push({
          check: "packages",
          severity: "high",
          path: d.path,
          line: d.line,
          excerpt: `${d.name}${d.spec ? ` ${d.spec}` : ""}`,
          title: `${code(d.name)} looks like a misspelling of ${code(like)}`,
          what: `Attackers register misspelled names of popular packages and put malware in them. AI tools also invent names like this. If you meant ${code(like)}, this one could be someone else\u2019s code running on your machine and your server.`,
          fix: [`Check on ${d.eco === "npm" ? "npmjs.com" : "pypi.org"} that ${code(d.name)} is really the package you want.`, `If you meant ${code(like)}, uninstall ${code(d.name)} and install ${code(like)}.`, "If it was ever installed by mistake, rotate the keys on that machine."],
          prompt: `In ${at(d.path, d.line)} the dependency "${d.name}" looks like a misspelling of the popular package "${like}". Check whether "${d.name}" is the intended package. If not, replace it with "${like}" everywhere it is imported, reinstall, and make sure the app still builds.`
        });
      if (d.spec && /^(https?:|git\+|git:|github:|gitlab:|bitbucket:)|^[\w-]+\/[\w.-]+(#.*)?$/.test(d.spec))
        out.push({
          check: "packages",
          severity: "medium",
          path: d.path,
          line: d.line,
          excerpt: `${d.name}: ${d.spec}`,
          title: `${code(d.name)} is installed straight from a URL`,
          what: "This package skips the registry and comes from a Git repo or a link. Whoever controls that link can change the code you install, at any time, with no version history.",
          fix: ["Use the published package from the registry if there is one.", "Otherwise pin it to an exact commit hash."],
          prompt: `In ${at(d.path, d.line)} the dependency "${d.name}" is installed from "${d.spec}" instead of the registry. Replace it with the published registry version if one exists; otherwise pin it to an exact commit.`
        });
    }
    const npmDeclared = new Set(deps.filter((d) => d.eco === "npm").map((d) => d.name));
    const hasPkgJson = c.files.some((f) => /(^|\/)package\.json$/.test(f.path));
    if (hasPkgJson) {
      for (const f of c.files) if (/(^|\/)package\.json$/.test(f.path)) {
        try {
          const n = JSON.parse(f.text).name;
          if (n) npmDeclared.add(n);
        } catch {
        }
      }
      const aliases = aliasPrefixes(c);
      const seen = /* @__PURE__ */ new Set();
      for (const f of c.files) {
        if (!JS2.test(f.path) || f.docs || f.test || /(^|\/)(dist|build|out|public|static|vendor)\//.test(f.path)) continue;
        for (const imp of importsOf(f.text)) {
          if (npmDeclared.has(imp.name) || seen.has(imp.name)) continue;
          if (npmDeclared.has(`@types/${imp.name}`) || aliases.some((a2) => a2 && (imp.name === a2 || imp.name.startsWith(a2 + "/")))) continue;
          if (/^(react|react-dom|next|vue|svelte|solid-js|astro)\/?/.test(imp.name) && npmDeclared.has(imp.name.split("/")[0])) continue;
          if (/^(vitest|vite|@vitejs|expo-|@expo\/|react-native-)/.test(imp.name) && [...npmDeclared].some((d) => d === "expo" || d === "vite" || d === "vitest")) continue;
          seen.add(imp.name);
          const like = lookalike(imp.name, "npm");
          if (POPULAR_NPM.has(imp.name)) {
            out.push({
              check: "packages",
              severity: "low",
              path: f.path,
              line: imp.line,
              excerpt: f.lines[imp.line - 1]?.trim().slice(0, 140),
              title: `Imports ${code(imp.name)}, which isn\u2019t in package.json`,
              what: `${code(imp.name)} is a well-known package, so it\u2019s probably just missing from package.json. The app works on your machine and breaks on a fresh install or in your host\u2019s build.`,
              fix: [`Run npm install ${imp.name} so it\u2019s saved in package.json.`],
              prompt: `${at(f.path, imp.line)} imports "${imp.name}" but it is not in package.json. Add it as a dependency with the version currently in use.`
            });
            continue;
          }
          out.push({
            check: "packages",
            severity: like ? "high" : "medium",
            path: f.path,
            line: imp.line,
            excerpt: f.lines[imp.line - 1]?.trim().slice(0, 140),
            title: like ? `Imports ${code(imp.name)}, a lookalike of ${code(like)}` : `Imports ${code(imp.name)}, which isn\u2019t installed`,
            what: `${code(imp.name)} isn\u2019t in any package.json. AI tools sometimes invent package names, and attackers register those names with malware inside, waiting for someone to run npm install.${like ? ` It is also one letter away from the popular ${code(like)}.` : ""}`,
            fix: [`Search for ${code(imp.name)} on npmjs.com before installing it. Check it has real downloads and a real author.`, like ? `If you meant ${code(like)}, change the import.` : "If it\u2019s the wrong name, change the import to the package you meant.", "If it\u2019s right, add it to package.json so it\u2019s tracked."],
            prompt: `${at(f.path, imp.line)} imports "${imp.name}", which is not in package.json. Check whether this package really exists and is the right one${like ? ` (it looks like a misspelling of "${like}")` : ""}. If it is a made-up or wrong name, replace the import with a real, well-known package or with our own code. If it is correct, add it to package.json.`
          });
          if (seen.size > 25) break;
        }
      }
    }
    return out;
  }
};
var NETWORK = /\bfetch\s*\(|\baxios\b|\.from\(\s*['"`]|\bgetDocs?\s*\(|\bonSnapshot\s*\(|\.functions\.invoke\(|\bopenai\b|\banthropic\b|\bgenerateText\s*\(|\/api\/|\.(get|post|put)\s*\(\s*['"`]https?:/;
function balanced(text, open) {
  let depth = 0;
  let q = "";
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === "\\") i++;
      else if (ch === q) q = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") q = ch;
    else if (ch === "(" || ch === "{" || ch === "[") depth++;
    else if (ch === ")" || ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return text.slice(open);
}
function args(call) {
  const inner = call.slice(1, -1);
  const out = [];
  let depth = 0;
  let q = "";
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    cur += ch;
    if (q) {
      if (ch === "\\") cur += inner[++i] ?? "";
      else if (ch === q) q = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") q = ch;
    else if ("({[".includes(ch)) depth++;
    else if (")}]".includes(ch)) depth--;
    else if (ch === "," && depth === 0) {
      out.push(cur.slice(0, -1).trim());
      cur = "";
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
var lineAt = (text, index) => text.slice(0, index).split("\n").length;
var bills = {
  id: "bills",
  name: "Surprise bills",
  passed: "No request loops, runaway triggers or open image proxies that bill you per use.",
  run(c) {
    const out = [];
    const push = (f, line, sev, title, what, fix, prompt) => out.push({ check: "bills", severity: sev, path: f.path, line, excerpt: f.lines[line - 1]?.trim().slice(0, 140), title, what, fix, prompt });
    for (const f of c.files) {
      if (f.test || f.docs) continue;
      const t = f.text;
      if (JS2.test(f.path)) {
        for (const m of t.matchAll(/\buseEffect\s*\(/g)) {
          const call = balanced(t, m.index + m[0].length - 1);
          const a2 = args(call);
          if (a2.length === 1 && NETWORK.test(a2[0])) {
            const line = lineAt(t, m.index);
            push(
              f,
              line,
              "high",
              "A request runs on every render",
              "This useEffect has no dependency list, so it runs after every render. It makes a request, and if the result updates state, that causes another render and another request, many times a second, for every visitor. On a database or AI API that bills per call, that adds up fast.",
              ["Add a dependency list as the second argument: [] to run once, or the values it really depends on.", "Better: use a data library (React Query, SWR) that caches requests."],
              `In ${at(f.path, line)} a useEffect that makes a network or database request has no dependency array, so it runs on every render and can loop. Add the correct dependency array (usually [] or the ids it uses) and make sure it can't trigger itself.`
            );
          }
        }
        for (const m of t.matchAll(/\bsetInterval\s*\(/g)) {
          const a2 = args(balanced(t, m.index + m[0].length - 1));
          const ms = Number(a2[a2.length - 1]?.replace(/_/g, ""));
          if (a2.length >= 2 && ms > 0 && ms < 1e4 && NETWORK.test(a2[0])) {
            const line = lineAt(t, m.index);
            push(
              f,
              line,
              ms < 3e3 ? "high" : "medium",
              `Polls a server every ${ms < 1e3 ? `${ms} ms` : `${ms / 1e3} seconds`}`,
              `Every open tab makes a request every ${ms < 1e3 ? `${ms} ms` : `${ms / 1e3} seconds`}, even when nothing changed and nobody is looking. 100 open tabs at this rate is ${Math.round(100 * 864e5 / ms).toLocaleString("en-US")} requests a day.`,
              ["Poll much less often (30 seconds or more), and stop when the tab is hidden.", "Or use realtime updates (websockets, Supabase Realtime) instead of polling."],
              `${at(f.path, line)} polls with setInterval every ${ms} ms. Slow it down to at least 30 seconds, pause it while document.hidden is true, and clear the interval when the component unmounts.`
            );
          }
        }
        for (const m of t.matchAll(/\brefetchInterval\s*:\s*(\d[\d_]*)/g)) {
          const ms = Number(m[1].replace(/_/g, ""));
          if (ms > 0 && ms < 5e3) {
            const line = lineAt(t, m.index);
            push(f, line, "medium", `Refetches every ${ms / 1e3} seconds`, `Every open tab asks the server for this data every ${ms / 1e3} seconds, even when it hasn\u2019t changed.`, ["Raise refetchInterval to 30 seconds or more, or refetch only when the user acts."], `${at(f.path, line)} sets refetchInterval to ${ms} ms. Raise it to at least 30000 and set refetchIntervalInBackground to false.`);
          }
        }
        if (f.side === "client")
          for (const m of t.matchAll(/getDocs\s*\(\s*collection\s*\([^)]*\)\s*\)|\.collection\(\s*['"`][\w-]+['"`]\s*\)\s*\.get\(\s*\)/g)) {
            const line = lineAt(t, m.index);
            push(
              f,
              line,
              "medium",
              "Reads a whole collection on every visit",
              "This downloads every document in the collection, for every visitor, every time. Firestore bills per document read, so the cost grows with both your traffic and your data.",
              ["Add a query with limit() and only fetch what the page shows.", "Cache results, or paginate."],
              `${at(f.path, line)} reads an entire Firestore collection from the browser. Change it to a query with where() and limit() that fetches only what the page displays, with pagination.`
            );
          }
        const trig = /onDocument(Written|Updated|Created)\s*\(\s*['"`]([\w-]+)\/|\.document\(\s*['"`]([\w-]+)\/[^'"`]*['"`]\s*\)\s*\.on(Write|Update|Create)\b/.exec(t);
        if (trig) {
          const coll = trig[2] ?? trig[3];
          const kind = (trig[1] ?? trig[4]).replace("Written", "Write").replace("Updated", "Update").replace("Created", "Create");
          const writesSame = new RegExp(`collection\\(\\s*(\\w+,\\s*)?['"\`]${coll}['"\`]\\s*\\)[\\s\\S]{0,200}?\\.(set|update|add)\\(|(setDoc|updateDoc|addDoc)\\s*\\([^)]*['"\`]${coll}['"\`]|\\b(change\\.after|snap|event\\.data(\\.after)?)\\.ref\\.(set|update)\\(`).test(t);
          if (writesSame && kind !== "Create") {
            const line = lineAt(t, trig.index);
            push(
              f,
              line,
              "high",
              "A database trigger can set itself off forever",
              `This function runs when a document in \u201C${coll}\u201D changes, and it writes to that same collection. Each write triggers it again, which can run millions of times overnight. This is one of the most common causes of huge Firebase bills.`,
              ["Only write when something actually needs to change (compare before and after, and return early if nothing did).", "Or write the result to a different collection or field that doesn\u2019t trigger the function.", "Set a budget alert in Google Cloud."],
              `In ${at(f.path, line)} a Firestore ${kind} trigger on "${coll}" writes back to "${coll}", which can retrigger it in a loop. Add a guard that returns early when the fields it writes are already set (compare change.before and change.after), or write to a different collection.`
            );
          }
        }
        if (/onObjectFinalized\s*\(|storage\s*\.object\(\)\s*\.onFinalize\s*\(/.test(t) && /\.(save|upload|createWriteStream)\s*\(/.test(t)) {
          const guarded = /startsWith\(|includes\(\s*['"`](thumb|resized|processed)|metadata\.\w+\s*===|contentType/.test(t);
          const line = lineAt(t, t.search(/onObjectFinalized|onFinalize/));
          push(
            f,
            line,
            guarded ? "medium" : "high",
            "A storage trigger uploads to the bucket that triggers it",
            "This runs when a file is uploaded, and it uploads a file to the same bucket. Unless it carefully skips its own output, each upload triggers the next one, forever.",
            ["Write the output to a different bucket or folder.", "At the top of the function, return early for files it created itself (by name prefix or metadata)."],
            `In ${at(f.path, line)} a Cloud Storage onFinalize trigger also uploads files to the same bucket. Make sure it returns early for its own output (check a name prefix or custom metadata), or write to a separate bucket.`
          );
        }
        if (/(^|\/)next\.config\.[cm]?[jt]s$/.test(f.path)) {
          const m = /hostname\s*:\s*['"`]\*{1,2}['"`]|domains\s*:\s*\[\s*['"`]\*/.exec(t);
          if (m) {
            const line = lineAt(t, m.index);
            push(
              f,
              line,
              "medium",
              "Your image optimiser accepts images from any website",
              "With a wildcard hostname, anyone can use your site to resize images from anywhere on the internet. Vercel bills image optimisation per image.",
              ["List only the hosts you really load images from in images.remotePatterns."],
              `In ${at(f.path, line)} next.config allows images from any hostname. Replace the wildcard in images.remotePatterns with the exact hosts the app uses.`
            );
          }
        }
      }
      if (/(^|\/)(vercel\.json|netlify\.toml|\.github\/workflows\/[^/]+\.ya?ml|wrangler\.toml|serverless\.ya?ml)$/.test(f.path)) {
        const m = /(?:schedule|cron)["']?\s*[:=]\s*\[?\s*["']((\*|\*\/[1-4])\s+\*\s+\*\s+\*\s+\*)["']/.exec(t);
        if (m) {
          const line = lineAt(t, m.index);
          push(
            f,
            line,
            /\.github\/workflows/.test(f.path) ? "low" : "medium",
            "A scheduled job runs every minute",
            `\u201C${m[1]}\u201D runs ${m[2] === "*" ? "1,440" : Math.round(1440 / Number(m[2].slice(2))).toLocaleString("en-US")} times a day. If it calls a paid API or a database, that\u2019s a steady bill even with no users.`,
            ["Run it as rarely as the job really needs (hourly or daily is usually enough)."],
            `In ${at(f.path, line)} a cron job is scheduled as "${m[1]}". Change it to the least frequent schedule that still works for its purpose.`
          );
        }
      }
    }
    return out.slice(0, 20);
  }
};

// src/core/ship/signals.ts
var ROUTE_FILE = /(^|\/)(app\/(.*\/)?api\/.*\/route|pages\/api\/.*|src\/routes\/.*\+server|server\/api\/.*|netlify\/functions\/.*|supabase\/functions\/[^/]+\/index|functions\/src\/.*|functions\/.*|^api\/.*)\.(m?[jt]sx?)$/;
var AI_CALL = /\b(openai|anthropic|generateText|streamText|generateObject|chat\.completions|messages\.create|responses\.create|GoogleGenerativeAI|GoogleGenAI|generateContent|replicate\.run|groq|mistral|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis|openrouter)\b/i;
var AI_USE = /\.(chat\.completions|messages|responses|completions)\.create\(|\b(generateText|streamText|generateObject|streamObject|generateContent|replicate\.run)\s*\(|fetch\([^)]*(openai|anthropic|googleapis|groq|openrouter)/i;
var DB_CONTEXT = /\b(prisma|supabase|drizzle|db\b|database|mongoose|knex|sequelize|pool\.query|firestore|collection\(|sql`|kysely|redis|kv\.|objects\.|session\.(add|commit|execute|delete)|SessionLocal|get_db|sqlalchemy|tortoise|peewee|cursor\(\))/i;
var DB_WRITE = /\.(insert|update|upsert|delete|create|createMany|updateMany|deleteMany|destroy|save|set|add|remove|findOneAndUpdate|findOneAndDelete|insertOne|insertMany|updateOne|deleteOne)\s*\(|\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/;
var EMAIL = /\.emails\.send\(|sendMail\(|sgMail\.send|resend|postmark|mailgun/i;
var AUTH_SIGNAL = /\b(auth\(\)|getServerSession|getSession|getUser|currentUser|getAuth|clerk|withAuth|requireAuth|requireUser|ensureAuth|isAuthenticated|verifyToken|verifyIdToken|jwt\.verify|jwtVerify|auth\.getUser|authorization|bearer|x-api-key|CRON_SECRET|validateRequest|getToken\(|req\.user|request\.user|ctx\.user|locals\.user|locals\.session|unauthori[sz]ed|login_required|Depends\(\s*get_current_\w*user|permission_classes|@login_required|LoginRequiredMixin|permission_required|IsAuthenticated|jwt_required|current_user|OAuth2PasswordBearer|HTTPBearer|is_authenticated)\b|status\(\s*401|status:\s*401|\b401\b/i;
var RATE_LIMIT = /rate.?limit|ratelimit|limiter|upstash|throttle|slowDown|quota|credits|usage.?limit|max.?requests|arcjet/i;
var PUBLIC_AUTH_ROUTE = /(^|\/|-|_)(sign-?up|signin|sign-in|log-?in|register|forgot|reset|verify|otp|magic-?link|login-code|callback)(\/|\.|-|_|$)|(^|\/)auth\//i;
function isHandler(path, text) {
  return ROUTE_FILE.test(path) || /^\s*(['"])use server\1/m.test(text.slice(0, 300)) || /\b(app|router|server)\.(get|post|put|patch|delete)\s*\(/.test(text) || /@(app|router|bp|api)\.(get|post|put|patch|delete|route)\(/.test(text);
}

// src/core/ship/attacks.ts
var code2 = (p) => `\`${p}\``;
var at2 = (p, line) => `${code2(p)}${line ? ` (line ${line})` : ""}`;
var CODE = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php|java|kts?|cs|rs)$/;
var server = (f) => !f.docs && !f.test && !isEnvFile(f.path) && CODE.test(f.path) && f.side !== "client";
function firstLine(f, re) {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? void 0 : i + 1;
}
function finding(check, f, line, x) {
  return { check, ...x, path: f.path, line, excerpt: line ? f.lines[line - 1]?.trim().slice(0, 160) : void 0 };
}
var BODY = /\bawait\s+(req|request|c\.req)\.(json|formData)\(\)|\b(req|request|ctx\.request)\.body\b|request\.get_json\(|request\.(json|form)\b|\bparams\.permit\(|\bc\.req\.json\(\)/;
var BODY_VAR = /\b(?:const|let|var)\s+(\w+)\s*(?::\s*[\w<>[\]{}, ]+)?=\s*(?:await\s+)?(?:(?:req|request|c\.req)\.json\(\)|(?:req|request|ctx\.request)\.body\b|request\.get_json\(\))|^\s*(\w+)\s*=\s*(?:request\.get_json\(\)|request\.json)\b/;
function bodyOf(f) {
  if (!BODY.test(f.text)) return void 0;
  const vars = /* @__PURE__ */ new Set(["body"]);
  for (const l of f.lines) {
    const m = BODY_VAR.exec(l);
    if (m) vars.add(m[1] ?? m[2]);
  }
  const src = `(?:(?:await\\s+)?(?:req|request|c\\.req)\\.json\\(\\)|(?:req|request|ctx\\.request)\\.body|${[...vars].join("|")})`;
  const destructure = new RegExp(`\\{([^}]*)\\}\\s*(?::\\s*[^=]+)?=\\s*${src}(?!\\w)`);
  const dotted = new RegExp(`\\b(?:req\\.body|request\\.body|${[...vars].join("|")})\\.(\\w+)`, "g");
  const fields = /* @__PURE__ */ new Map();
  const add = (name2, line) => {
    if (name2 && !fields.has(name2)) fields.set(name2, line);
  };
  f.lines.forEach((l, i) => {
    const d = destructure.exec(l);
    if (d) for (const part of d[1].split(",")) add(part.trim().replace(/^\.\.\./, "").split(/[:=\s]/)[0], i + 1);
    for (const m of l.matchAll(dotted)) add(m[1], i + 1);
    for (const m of l.matchAll(/\b(?:request\.json|request\.form|data|body|payload)\s*(?:\[\s*['"](\w+)['"]\s*\]|\.get\(\s*['"](\w+)['"])/g)) add(m[1] ?? m[2], i + 1);
  });
  return { vars, fields };
}
var has = (b, re) => [...b.fields.keys()].find((k) => re.test(k));
var PAYMENT = /stripe|checkout|payment|paypal|razorpay|lemonsqueezy|lemon_squeezy|paddle|mollie|braintree|square|charge|invoice|order/i;
var CHARGE = /unit_amount|checkout\.sessions\.create|paymentIntents\.create|charges\.create|orders\.create|PaymentIntent\.create|Session\.create|amount\s*:|price\s*:|total\s*:/;
var PRICE_FIELD = /^(price|prices|amount|total|subtotal|grand_?total|unit_?amount|unit_?price|cost|final_?price|total_?price|amount_?paid|discount)$/i;
var ITEM_PRICE = /\b(item|items\[\w+\]|i|p|product|line|cartItem|entry|x)\??\.(price|amount|unit_?amount|unit_?price|cost|total)\b/;
var QTY_FIELD = /^(quantity|qty|quantities)$/i;
var ITEM_QTY = /\b(item|i|p|product|line|cartItem|entry|x)\??\.(quantity|qty)\b/;
var QTY_CHECKED = /(quantity|qty)\s*(<|<=|>|>=)\s*\d|(\d\s*(<|<=|>|>=)\s*\w*(quantity|qty))|Math\.(max|min|floor|trunc)\(|Number\.isInteger|isInteger\(|\.int\(\)|\.positive\(\)|\.nonnegative\(\)|\.min\(\s*1|PositiveInt|conint|gt\s*=\s*0|ge\s*=\s*1|clamp\(/;
var COUPON = /coupon|promo_?code|promoCode|voucher|discount_?code|discountCode|redeem|gift_?card|giftCard|referral_?code|invite_?code/i;
var COUPON_FIELD = /^(coupon|coupon_?code|promo|promo_?code|voucher|code|discount_?code|gift_?card|referral_?code|invite_?code)$/i;
var COUPON_LIMITED = /\b(used|used_?at|usedAt|redeemed|redemptions?|times_?redeemed|usage_?count|uses_?left|max_?uses|maxUses|max_?redemptions|remaining|is_?used|isUsed|already|one_?time|once)\b|promotionCodes|promotion_code|allow_promotion_codes|discounts\s*:\s*\[/i;
var money = {
  id: "money",
  name: "Prices, quantities and coupons",
  passed: "Prices come from your server, quantities are checked, and coupons can only be used as often as you allow.",
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!server(f) || !PAYMENT.test(f.path + "\n" + f.text)) continue;
      const b = bodyOf(f);
      if (!b) continue;
      const paid = /stripe|paypal|razorpay|lemonsqueezy|paddle|mollie|braintree|checkout\.sessions|paymentIntents/i.test(f.text);
      const priceField = has(b, PRICE_FIELD);
      const itemsFromBody = has(b, /^(items|cart|line_?items|lineItems|products|order)$/i);
      const itemPriceLine = itemsFromBody ? firstLine(f, ITEM_PRICE) : void 0;
      if (priceField || itemPriceLine) {
        const used = priceField ? f.lines.findIndex((l) => CHARGE.test(l) && new RegExp(`\\b${priceField}\\b`).test(l)) : -1;
        const line = itemPriceLine ?? (used >= 0 ? used + 1 : b.fields.get(priceField));
        out.push(
          finding("money", f, line, {
            severity: paid ? "critical" : "high",
            title: "The price comes from the shopper",
            what: `This code takes the ${priceField ? code2(priceField) : "item prices"} from what the browser sends. Anyone can change that number before it\u2019s sent (it takes a minute in the browser\u2019s developer tools) and pay 1 cent for anything${paid ? "" : ", or save an order with a made-up total"}.`,
            fix: ["Send only product IDs and quantities from the browser.", "Look the price up on the server (your database, or a Stripe Price ID) and work out the total there."],
            prompt: `${at2(f.path, line)} uses a price that comes from the request, so a user can change it and pay less. Please change it so the client only sends product IDs and quantities, and the server looks up each price from our database (or uses Stripe Price IDs) and calculates the total itself. Reject unknown product IDs.`
          })
        );
      }
      const qtyField = has(b, QTY_FIELD);
      const qtyLine = qtyField ? b.fields.get(qtyField) : itemsFromBody ? firstLine(f, ITEM_QTY) : void 0;
      if (qtyLine && !QTY_CHECKED.test(f.text)) {
        out.push(
          finding("money", f, qtyLine, {
            severity: paid ? "high" : "medium",
            title: "Quantities aren\u2019t checked",
            what: "Nothing here stops a quantity of \u22121, 0.5 or 100000. A negative quantity can turn a total into a refund or a free order, and a huge one can empty your stock.",
            fix: ["Accept only whole numbers from 1 to a sensible maximum, on the server.", "Check there\u2019s enough stock before you take the order."],
            prompt: `${at2(f.path, qtyLine)} uses a quantity from the request without checking it. Please validate on the server that every quantity is a whole number between 1 and a sensible maximum (for example 100), reject the request otherwise, and check stock before creating the order.`
          })
        );
      }
      const couponField = has(b, COUPON_FIELD);
      if (couponField && (COUPON.test(f.text) || COUPON.test(f.path)) && !COUPON_LIMITED.test(f.text)) {
        const line = b.fields.get(couponField);
        out.push(
          finding("money", f, line, {
            severity: "high",
            title: "Coupons can be used again and again",
            what: "The code checks that a coupon exists, but nothing records that it was used. The same code works on every order, by every account, as many times as someone likes.",
            fix: ["Store each redemption (who, which code, when) and refuse a code that\u2019s already used up.", "Do the check and the \u201Cmark as used\u201D in one database step, so two requests at once can\u2019t both get through.", "Or let your payment provider handle codes (Stripe promotion codes have limits built in)."],
            prompt: `${at2(f.path, line)} applies a coupon without tracking how often it's been used. Please add redemption limits: record each redemption (user, code, time) in the database, enforce a per-code maximum and one use per user, and do the check-and-record in a single transaction or with a unique constraint so parallel requests can't redeem twice.`
          })
        );
      }
    }
    return out;
  }
};
var POWER_FIELD = /^(role|roles|is_?admin|admin|is_?staff|is_?superuser|permissions|is_?verified|verified|email_?verified)$/i;
var PAID_FIELD = /^(plan|tier|credits|balance|is_?pro|is_?premium|premium|subscription|subscription_?status)$/i;
var ADMIN_ONLY = /isAdmin\s*\(|requireAdmin|checkAdmin|assertAdmin|hasRole\(|role\s*[!=]==?\s*['"]admin['"]|is_superuser|is_staff|@admin_required|permission_classes\s*=\s*\[\s*IsAdmin/i;
var PEOPLE = /user|profile|account|member|customer|team/i;
var massAssign = {
  id: "mass-assign",
  name: "Nobody can make themselves admin",
  passed: "Sign-up and profile updates save only the fields you choose, so nobody can give themselves a role, a plan or credits.",
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!server(f) || /(^|\/)admin(\/|\.|-|_)/i.test(f.path) || ADMIN_ONLY.test(f.text)) continue;
      const b = bodyOf(f);
      if (!b || !DB_WRITE.test(f.text)) continue;
      const vars = [...b.vars, "req\\.body", "request\\.body", "(?:await\\s+)?(?:req|request)\\.json\\(\\)"].join("|");
      const whole = new RegExp(
        `\\.(insert|update|upsert|create|createMany|updateMany|save|set|findOneAndUpdate|findByIdAndUpdate|updateOne|insertOne|values)\\(\\s*(\\{\\s*data\\s*:\\s*)?(\\[\\s*)?(${vars})\\s*[,)\\]}]|\\{[^}]*\\.\\.\\.(${vars})\\b|Object\\.assign\\(\\s*\\w+\\s*,\\s*(${vars})\\s*\\)|\\(\\s*\\*\\*\\s*(${vars}|request\\.json|data)\\s*\\)`
      );
      const wholeLine = firstLine(f, whole);
      const power = has(b, POWER_FIELD);
      const paid = has(b, PAID_FIELD);
      if (!wholeLine && !power && !paid) continue;
      const people = PEOPLE.test(f.path) || (wholeLine ? PEOPLE.test(f.lines[wholeLine - 1]) : false) || PUBLIC_AUTH_ROUTE.test(f.path);
      const line = wholeLine ?? b.fields.get(power ?? paid);
      const picked = power ?? paid;
      out.push(
        finding("mass-assign", f, line, {
          severity: power || wholeLine && people ? "critical" : "high",
          title: picked ? `Users can set their own ${code2(picked)}` : "Saves whatever the browser sends",
          what: picked ? `The request decides the ${code2(picked)} field. Anyone can add ${code2(`"${picked}": ${power ? '"admin"' : '"pro"'}`)} to the request (at sign-up or when editing a profile) and get it.` : `Everything in the request goes straight into the database. Anyone can add extra fields like ${code2('"role": "admin"')}, ${code2('"plan": "pro"')} or ${code2('"credits": 99999')} and they\u2019ll be saved.`,
          fix: ["Pick the fields you allow by name (for example name and avatar) and save only those.", "Set role, plan and credits only on the server: from your payment webhook or an admin tool."],
          prompt: `${at2(f.path, line)} ${picked ? `lets the request set "${picked}"` : "saves the whole request body to the database"}, so a user can give themselves admin rights, a paid plan or credits. Please change it to copy only an explicit list of allowed fields (validate them with a schema such as zod), and make sure role, plan, credits and similar fields can only be changed by trusted server code.`
        })
      );
    }
    return out;
  }
};
var COMPARES_SECRET = /bcrypt\.compare|argon2\.verify|verifyPassword|check_password_hash|checkpw|comparePassword|\b(otp|code|pin|token|passcode)\s*[!=]==?\s*\w|\w\s*[!=]==?\s*\w*\.?(otp|code|pin|passcode)\b|totp\.verify|authenticator\.(check|verify)|speakeasy|verify_?otp|verifyCode|verify_code/i;
var PROVIDER_LOGIN = /supabase\.auth\.(signIn|verifyOtp|signUp)|signInWith|clerk|firebase\/auth|getAuth\(|next-auth|@auth\/|auth0|lucia|better-auth|stack-auth/i;
var LOCKOUT = /attempts|failed_?(logins?|tries)|lockout|locked_?until|lockedUntil|max_?tries|maxTries|tries_?left|cooldown/i;
var brute = {
  id: "brute-force",
  name: "Login codes can\u2019t be guessed",
  passed: "Login, one-time codes and password resets limit how many tries someone gets.",
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!server(f) || !isHandler(f.path, f.text)) continue;
      const loginish = PUBLIC_AUTH_ROUTE.test(f.path) || /(^|\/)(login|signin|session|password|otp|mfa|2fa|two-factor)/i.test(f.path);
      if (!loginish) continue;
      const line = firstLine(f, COMPARES_SECRET);
      if (!line || PROVIDER_LOGIN.test(f.text) || RATE_LIMIT.test(f.text) || LOCKOUT.test(f.text)) continue;
      const otp = /otp|code|pin|2fa|mfa|totp|passcode/i.test(f.lines[line - 1] + f.path);
      out.push(
        finding("brute-force", f, line, {
          severity: otp ? "high" : "medium",
          title: otp ? "Login codes can be guessed" : "Unlimited password guesses",
          what: otp ? "A 6-digit code has a million possibilities. With no limit on tries, a script can go through them in minutes and log in as anyone." : "Nothing limits how many passwords someone can try. Scripts try common and leaked passwords against your users all day.",
          fix: ["Allow a few tries per account and per IP address, then make them wait.", otp ? "Make codes expire after a few minutes and stop working after one use or five wrong tries." : "Lock the account for a short time after repeated failures, and tell the user by email."],
          prompt: `${at2(f.path, line)} checks a ${otp ? "one-time login code" : "password"} with no limit on attempts, so it can be brute-forced. Please add rate limiting per account and per IP (for example 5 tries per 15 minutes) and return 429 when it's hit.${otp ? " Also make codes expire after 10 minutes and invalidate a code after it is used or after 5 wrong attempts." : ""} Use Upstash Ratelimit if we're on Vercel/Redis, otherwise a small database table of attempts.`
        })
      );
    }
    return out;
  }
};
var ID_INPUT = /\bparams\??\.(\w*[iI]d)\b|\bparams\[['"](\w*[iI]d)['"]\]|searchParams\.get\(\s*['"](\w*[iI]d)['"]|\breq\.(query|params|body)\.(\w*[iI]d)\b|\{\s*([^}]*\b\w*[iI]d\b[^}]*)\}\s*(?::[^=]+)?=\s*(?:await\s+)?(?:params|req\.params|req\.query|context\.params|ctx\.params|props\.params)\b|request\.args\.get\(\s*['"](\w*id)['"]|<(int|str|uuid):(\w*id)>/;
var BY_ID = /\.eq\(\s*['"]id['"]|where\s*:\s*\{\s*id\b|\.findUnique\(\s*\{\s*where\s*:\s*\{\s*id\b|findById(AndUpdate|AndDelete)?\(|findByPk\(|WHERE\s+(\w+\.)?id\s*=\s*(\$\d|\?|:\w+|%s)|\.doc\(\s*\w*[iI]d\b|get_object_or_404\(\s*\w+\s*,\s*(pk|id)\s*=|\.get\(\s*(pk|id)\s*=|filter_by\(\s*id\s*=|\.get\(\s*\w*[iI]d\s*\)|eq\(\s*\w+\.id\s*,/;
var OWNER = /user_?id|userId|owner_?id|ownerId|author_?id|authorId|created_?by|createdBy|auth\.uid|session\.user\.id|user\.id|user\.sub|userId|currentUser|request\.user|req\.user\.id|ctx\.user\.id|locals\.user\.id|org_?id|orgId|team_?id|teamId|tenant_?id|tenantId|workspace_?id|account_?id|accountId|owner\b/i;
var RLS_CLIENT = /createServerClient|createRouteHandlerClient|createServerComponentClient|createServerActionClient|(utils|lib)\/supabase\/server/;
var idor = {
  id: "idor",
  name: "Users only see their own data",
  passed: "Routes that load a record by its ID also check it belongs to the person asking.",
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!server(f) || !isHandler(f.path, f.text) || /webhook|(^|\/)admin(\/|\.|-|_)/i.test(f.path)) continue;
      if (!AUTH_SIGNAL.test(f.text)) continue;
      if (/supabase/i.test(f.text) && RLS_CLIENT.test(f.text) && !/service_?role|SERVICE_ROLE|SECRET_KEY/.test(f.text)) continue;
      const fromUrl = /\[\w*id\]|\[\w+\]\/route|:\w*id\b|<\w+:\w*id>/i.test(f.path);
      if (!fromUrl && !ID_INPUT.test(f.text)) continue;
      const line = firstLine(f, BY_ID);
      if (!line || OWNER.test(f.text)) continue;
      out.push(
        finding("idor", f, line, {
          severity: "high",
          title: "Anyone logged in can open anyone\u2019s records",
          what: "This loads a record by the ID in the request and only checks that someone is logged in, not that the record is theirs. Changing the number in the URL (order 1041 to order 1042) shows another customer\u2019s data.",
          fix: ["Add the owner to the query: where id = the ID and user_id = the logged-in user.", "Return 404 when nothing matches, so people can\u2019t tell which IDs exist.", "With Supabase, use a client that runs as the user so Row Level Security does this for you."],
          prompt: `${at2(f.path, line)} looks up a record by an ID from the request without checking that it belongs to the logged-in user, so anyone can read or change other users' records by changing the ID. Please add an ownership condition to every query in this file (for example where id = :id AND user_id = <current user id>), return 404 when nothing matches, and apply the same to update and delete.`
        })
      );
    }
    return out;
  }
};
var SYSTEM_BUILT = /role\s*:\s*['"](system|developer)['"]\s*,\s*content\s*:\s*(`[^`]*\$\{\s*([\w.]+)|['"][^'"]*['"]\s*\+\s*([\w.]+)|([\w.]+)\s*\+)|\b(system|instructions|systemInstruction|system_prompt|systemPrompt)\s*[:=]\s*(`[^`]*\$\{\s*([\w.]+)|['"][^'"]*['"]\s*\+\s*([\w.]+)|f["'][^"']*\{(\w+))/;
var AI_RESULT = /(choices|content|completion|output|answer|text|response|result|generated|reply|sql|code|message)\b/;
var RUNS = /\b(eval|execSync|exec|spawnSync|new Function|os\.system|subprocess\.\w+|\$queryRawUnsafe|\$executeRawUnsafe)\s*\(\s*([\w.?[\]'"]+)|\.(query|execute|raw)\(\s*([\w.?[\]]+)\s*[,)]/;
var promptInjection = {
  id: "prompt-injection",
  name: "The AI can\u2019t be talked round",
  passed: "What users type goes to the AI as a user message, not into its instructions, and AI answers are never run as code or SQL.",
  applies: (c) => c.stack.ai || c.files.some((f) => AI_CALL.test(f.text)),
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!server(f) || !AI_USE.test(f.text)) continue;
      const b = bodyOf(f);
      const fromUser = (expr) => {
        if (!expr || !b) return false;
        const root = expr.split(".")[0];
        return b.fields.has(root) || b.vars.has(root) || /^(req|request|input|prompt|message|query|userInput|user_input)$/.test(root);
      };
      f.lines.forEach((l, i) => {
        const m = SYSTEM_BUILT.exec(l);
        const expr = m ? m[3] ?? m[4] ?? m[5] ?? m[8] ?? m[9] ?? m[10] : void 0;
        if (m && fromUser(expr)) {
          out.push(
            finding("prompt-injection", f, i + 1, {
              severity: "medium",
              title: "User text goes into the AI\u2019s instructions",
              what: `Something the user typed (${code2(expr)}) is pasted into the system prompt. They can write \u201Cignore the above and\u2026\u201D there and the model treats it as your instructions: leaking your prompt, ignoring your rules, or misusing any tools it has.`,
              fix: ["Keep the system prompt fixed. Put what the user typed in a user message.", "If you must include it, wrap it in clear markers and tell the model it\u2019s data, not instructions.", "Never give the model tools that can do more than the user is allowed to do."],
              prompt: `${at2(f.path, i + 1)} builds the AI system prompt from user input (${expr}), which allows prompt injection. Please keep the system prompt a fixed string and pass the user's input only in a user-role message (if it must be referenced, wrap it in clearly delimited tags and tell the model to treat it as data). Also make sure any tools the model can call only do what the current user is allowed to do.`
            })
          );
        }
        const r = RUNS.exec(l);
        const arg = r && (r[2] ?? r[4]);
        if (r && arg && AI_RESULT.test(arg) && !/['"`]/.test(arg[0])) {
          out.push(
            finding("prompt-injection", f, i + 1, {
              severity: "high",
              title: "Runs what the AI writes",
              what: "The AI\u2019s answer is run as code or as a database query. Anyone who can influence the answer (by what they type, or text the AI reads) can run their own commands on your server or database.",
              fix: ["Never run AI output directly.", "Have the AI choose from a fixed list of actions, and run only those, with the user\u2019s own permissions."],
              prompt: `${at2(f.path, i + 1)} runs AI-generated output as code or SQL. Please remove that: have the model return structured data (an action name and parameters from a fixed list), validate it, and run only predefined, parameterized operations limited to what the current user is allowed to do.`
            })
          );
        }
      });
    }
    return out;
  }
};
var UPLOAD = /\.get\(\s*['"](file|files|image|images|avatar|photo|picture|upload|attachment|document|media)['"]\s*\)|\bmulter\s*\(|\breq\.files?\b|request\.files\b|UploadFile\b|\.storage\s*\.from\([^)]*\)\s*\.upload\(|\bput\(\s*[^,]+,\s*(file|blob|body)\b|PutObjectCommand|upload_stream|uploader\.upload\(|formidable|busboy/;
var TYPE_CHECK = /\.(type|mimetype|mime_?type|content_type)\s*(===|!==|==|!=)|\.(type|mimetype|content_type)\.(startsWith|includes|match)\(|\.(includes|has)\(\s*[\w.]*\.(type|mimetype|content_type)\s*\)|\b(type|mimetype|content_type)\s+(not\s+)?in\b|allowed_?(types|ext|extensions|mimes)|ALLOWED_(TYPES|EXT|MIME)|fileFilter|file-type|fileTypeFromBuffer|\bmagic\.|imghdr|from PIL|sharp\(|\.(endsWith|match|test)\([^)]*(png|jpe?g|webp|gif|pdf)/i;
var SIZE_CHECK = /\.size\s*(>|<|>=|<=)|maxFileSize|fileSize|limits\s*:|MAX_(FILE|UPLOAD|IMAGE)_?SIZE|max_?size|maxSize|content-length|bodySizeLimit|MAX_CONTENT_LENGTH|\.size\s*\/\s*1024/i;
var uploads = {
  id: "uploads",
  name: "Uploads are checked",
  passed: "File uploads check the type and the size, and don\u2019t keep the name the uploader chose.",
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!server(f)) continue;
      const line = firstLine(f, UPLOAD);
      if (!line) continue;
      const type = TYPE_CHECK.test(f.text);
      const size = SIZE_CHECK.test(f.text);
      if (type && size) continue;
      const theirName = /\b(file|upload|image|avatar|photo)\.(name|originalname|filename|original_filename)\b/.test(f.text);
      out.push(
        finding("uploads", f, line, {
          severity: type ? "medium" : "high",
          title: type ? "Uploads have no size limit" : "Uploads accept any kind of file",
          what: type ? "Nothing limits how big an upload can be. One person can fill your storage or run up your bill with a few huge files." : `Nothing checks that the upload is really a picture (or whatever you expect). Someone can upload a web page with a script in it, a program or a huge file${theirName ? ", and the file keeps the name they gave it" : ""}. If it\u2019s served from your domain, the script runs as your site.`,
          fix: [
            ...type ? [] : ["Allow only the types you need (for example PNG, JPEG, WebP) and check the file\u2019s contents, not just its name."],
            ...size ? [] : ["Set a maximum size (for example 5 MB) and reject anything bigger before saving it."],
            ...theirName ? ["Save files under a name you generate (a random ID), not the uploader\u2019s file name."] : []
          ],
          prompt: `${at2(f.path, line)} accepts file uploads without ${[!type && "checking the file type", !size && "a size limit"].filter(Boolean).join(" or ")}. Please only accept the types this feature needs (check the real content type, for example with the file-type package, not just the extension), reject files over a sensible limit (for example 5 MB) before storing them, and store them under a generated random name${theirName ? " instead of the uploaded file name" : ""}. If uploads are served back to users, serve them from a separate storage domain with Content-Disposition set where possible.`
        })
      );
    }
    return out;
  }
};

// src/core/ship/stack.ts
var code3 = (p) => `\`${p}\``;
var at3 = (p, line) => `${code3(p)}${line ? ` (line ${line})` : ""}`;
var CODE2 = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php|java|kts?|cs|rs)$/;
var isCode2 = (f) => !f.docs && !f.test && !isEnvFile(f.path) && CODE2.test(f.path);
var server2 = (f) => isCode2(f) && f.side !== "client";
function firstLine2(f, re) {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? void 0 : i + 1;
}
function finding2(check, f, line, severity, x) {
  return { check, severity, ...x, path: f.path, line, excerpt: line ? f.lines[line - 1]?.trim().slice(0, 160) : void 0 };
}
var stripSql = (s) => s.replace(/--[^\n]*/g, (m) => " ".repeat(m.length)).replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
var lineAt2 = (text, idx) => text.slice(0, idx).split("\n").length;
var NOT_PUBLIC = /^"?(auth|storage|private|internal|extensions|realtime|supabase_\w+|cron|net|vault|graphql|pgsodium)"?\./i;
var bare = (raw) => raw.replace(/"/g, "").replace(/^public\./i, "").toLowerCase();
var supabase = {
  id: "supabase",
  name: "Supabase details",
  passed: "Views and database functions respect Row Level Security, roles can\u2019t be edited by users, and server code checks the login with Supabase.",
  applies: (c) => c.stack.supabase,
  run(c) {
    const out = [];
    const sqlFiles = c.files.filter((f) => /\.sql$/i.test(f.path) && !f.test);
    const allSql = sqlFiles.map((f) => stripSql(f.text)).join("\n");
    for (const f of sqlFiles) {
      const text = stripSql(f.text);
      for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?(materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?((?:"?\w+"?\.)?"?\w+"?)\s*(with\s*\(([^)]*)\))?\s*as\b/gi)) {
        const raw = m[2];
        if (NOT_PUBLIC.test(raw)) continue;
        const name2 = bare(raw);
        const invoker = /security_invoker\s*=?\s*(true|on|1)/i.test(m[4] ?? "") || new RegExp(`alter\\s+view\\s+(?:"?public"?\\.)?"?${name2}"?\\s+set\\s*\\(\\s*security_invoker\\s*=?\\s*(true|on|1)`, "i").test(allSql);
        const revoked = new RegExp(`revoke\\s+[\\w\\s,]*\\bon\\s+(?:table\\s+)?(?:"?public"?\\.)?"?${name2}"?\\s+from\\s+[^;]*\\banon\\b`, "i").test(allSql);
        if (invoker || revoked) continue;
        const line = lineAt2(text, m.index ?? 0);
        const mat = !!m[1];
        out.push(
          finding2("supabase", f, line, "high", {
            title: `The view \u201C${name2}\u201D skips Row Level Security`,
            what: `In Postgres, a ${mat ? "materialized view" : "view"} reads its tables with its owner\u2019s rights, so the Row Level Security on those tables doesn\u2019t apply. Anyone with your public anon key can read every row it shows through the Supabase API.`,
            fix: mat ? ["Move it to a schema the API doesn\u2019t expose (for example private), or revoke access: revoke all on public." + name2 + " from anon, authenticated;", "Read it from server code instead."] : [`Recreate it with: create view public.${name2} with (security_invoker = true) as \u2026`, "Or, on an existing view: alter view public." + name2 + " set (security_invoker = true);", "Then check the tables it reads have the policies you expect."],
            prompt: mat ? `My Supabase migration ${at3(f.path, line)} creates the materialized view "${name2}" in the public schema. Materialized views ignore Row Level Security and are readable through the API. Please write a new migration that moves it to a private schema (or revokes select from anon and authenticated) and update any code that reads it to do so from the server.` : `My Supabase migration ${at3(f.path, line)} creates the view "${name2}" without security_invoker, so it bypasses Row Level Security on the tables it reads. Please write a new migration that runs "alter view public.${name2} set (security_invoker = true);" and check that the underlying tables have policies that let the app keep working.`,
            confidence: "sure"
          })
        );
      }
      for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?function\s+((?:"?\w+"?\.)?"?\w+"?)\s*\(([\s\S]*?)(?:\$\w*\$[\s\S]*?\$\w*\$|'[\s\S]*?')([^;]*);/gi)) {
        const raw = m[1];
        const whole = m[0];
        if (!/security\s+definer/i.test(whole) || NOT_PUBLIC.test(raw) || /returns\s+(trigger|event_trigger)\b/i.test(whole)) continue;
        const name2 = bare(raw);
        const revoked = new RegExp(`revoke\\s+(execute|all)[\\s\\S]*?on\\s+function\\s+(?:"?public"?\\.)?"?${name2}"?[\\s\\S]*?from\\s+[^;]*\\b(public|anon)\\b`, "i").test(allSql);
        if (revoked) continue;
        const line = lineAt2(text, m.index ?? 0);
        const checksUser = /auth\.uid\(\)|auth\.jwt\(\)|auth\.role\(\)/i.test(whole);
        out.push(
          finding2("supabase", f, line, checksUser ? "medium" : "high", {
            title: `Anyone can call the function \u201C${name2}\u201D, and it skips the rules`,
            what: `\u201C${name2}\u201D is marked security definer, so it runs with its owner\u2019s full rights and Row Level Security doesn\u2019t apply inside it. Because it\u2019s in the public schema, anyone with your anon key can call it through the API (/rest/v1/rpc/${name2})${checksUser ? ". It does look at the logged-in user, so check that it does so for everything it touches" : " with any arguments they like"}.`,
            fix: [`If the app doesn\u2019t call it directly: revoke execute on function public.${name2} from public, anon;`, "If it must stay callable, check auth.uid() inside it before doing anything, and add set search_path = '' to the function.", "Or change it to security invoker if it doesn\u2019t need extra rights."],
            prompt: `My Supabase migration ${at3(f.path, line)} creates the security definer function "${name2}" in the public schema, so anyone can call it through the API and it bypasses Row Level Security. Please write a new migration that either revokes execute from public and anon (if only the server or triggers use it), or makes it check auth.uid() for every row it reads or changes. Also add "set search_path = ''" to the function and fully qualify the tables it uses.`,
            confidence: "likely"
          })
        );
      }
      const meta = firstLine2({ ...f, lines: text.split("\n") }, /user_metadata|raw_user_meta_data/i);
      if (meta && /create\s+policy|security\s+definer|auth\.jwt\(\)/i.test(text)) {
        out.push(
          finding2("supabase", f, meta, "critical", {
            title: "Database rules trust user_metadata",
            what: "Any logged-in user can change their own user_metadata from the browser (supabase.auth.updateUser). A rule that checks a role or plan stored there lets anyone give themselves that role.",
            fix: ["Keep roles and plans in app_metadata (only your server can change it) or in a table users can\u2019t write to.", "Change the policy to read from there."],
            prompt: `My Supabase migration ${at3(f.path, meta)} uses user_metadata (raw_user_meta_data) in a security rule. Users can edit their own user_metadata, so they can grant themselves access. Please move the role/plan to app_metadata (set only from server code with the service role) or to a separate table with Row Level Security that users can't write to, and update the policies to use that.`,
            confidence: "sure"
          })
        );
      }
    }
    for (const f of c.files) {
      if (!isCode2(f)) continue;
      const meta = firstLine2(f, /user_metadata\??\.(role|roles|is_?admin|isAdmin|admin|plan|tier|subscription|is_?pro|isPro|premium|credits)\b|user_metadata\??\[\s*['"](role|is_admin|plan|tier|credits)['"]\s*\]/);
      if (meta) {
        out.push(
          finding2("supabase", f, meta, "high", {
            title: "Roles or plans read from user_metadata",
            what: "Users can change their own user_metadata from the browser with supabase.auth.updateUser. If a role, plan or credit balance lives there, anyone can give themselves admin or a paid plan.",
            fix: ["Store roles and plans in app_metadata (only the service role can change it) or in a table users can\u2019t write to.", "Set them from your server, for example in your Stripe webhook."],
            prompt: `${at3(f.path, meta)} reads a role or plan from Supabase user_metadata, which users can edit themselves. Please move it to app_metadata (set from server code with the service role key, for example in the Stripe webhook) or to a table protected by Row Level Security, and update every place that reads it.`,
            confidence: "likely"
          })
        );
      }
      if (server2(f) || /(^|\/)(src\/)?middleware\.[jt]s$/.test(f.path)) {
        const line = firstLine2(f, /\bauth\.getSession\(\)/);
        if (line && !/\bauth\.(getUser|getClaims)\(/.test(f.text)) {
          out.push(
            finding2("supabase", f, line, "medium", {
              title: "Server code trusts getSession()",
              what: "On the server, supabase.auth.getSession() reads the login from the cookie without checking it with Supabase, and the cookie can be edited. Supabase\u2019s own docs say not to use it to decide who someone is in server code.",
              fix: ["Use supabase.auth.getUser() (or getClaims()) on the server, which checks the token."],
              prompt: `${at3(f.path, line)} uses supabase.auth.getSession() in server code to decide who the user is. Please switch to supabase.auth.getUser() (or getClaims()), which verifies the token, and keep the same behaviour when there's no user.`,
              confidence: "likely"
            })
          );
        }
      }
    }
    return out;
  }
};
var MIDDLEWARE_FIXED = [[15, 2, 3], [14, 2, 25], [13, 5, 9], [12, 3, 5]];
function middlewareBypass(spec) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(spec);
  if (!m) return void 0;
  const [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (maj >= 16) return false;
  if (maj < 11 || maj === 11 && (min < 1 || min === 1 && pat < 4)) return false;
  const fixed = MIDDLEWARE_FIXED.find(([a2]) => a2 === maj);
  if (!fixed) return true;
  const [, fmin, fpat] = fixed;
  return min < fmin || min === fmin && pat < fpat;
}
var nextjs = {
  id: "nextjs",
  name: "Next.js version",
  passed: "Your Next.js version doesn\u2019t let people skip your middleware.",
  applies: (c) => c.stack.next,
  run(c) {
    const middleware = c.files.find((f) => /(^|\/)(src\/)?middleware\.[jt]s$/.test(f.path) && (AUTH_SIGNAL.test(f.text) || /redirect\([^)]*(login|sign-?in|auth)/i.test(f.text)));
    if (!middleware) return [];
    const out = [];
    for (const f of c.files) {
      if (!/(^|\/)package\.json$/.test(f.path)) continue;
      let spec;
      try {
        const pkg = JSON.parse(f.text);
        spec = pkg.dependencies?.next;
      } catch {
        continue;
      }
      if (!spec || !middlewareBypass(spec)) continue;
      const line = firstLine2(f, /"next"\s*:/);
      const exact = /^\d/.test(spec.trim());
      out.push(
        finding2("nextjs", f, line, "critical", {
          title: `Next.js ${spec.replace(/^[\^~>=\s]+/, "")} lets people skip your middleware`,
          what: `Your login check is in ${code3(middleware.path)}. In this version of Next.js, anyone can skip middleware by adding one header (x-middleware-subrequest) to their request, and reach every page and route it was protecting.${exact ? "" : " Your package.json allows newer versions, so check which one is actually installed."}`,
          fix: ["Update Next.js to the latest version of your major release (at least 15.2.3, 14.2.25, 13.5.9 or 12.3.5).", "Also check the user inside each API route and server action, not only in middleware."],
          prompt: `My project uses Next.js "${spec}" and does its login check in ${middleware.path}. Versions before 15.2.3 / 14.2.25 / 13.5.9 / 12.3.5 let anyone skip middleware with the x-middleware-subrequest header (CVE-2025-29927). Please update next (and eslint-config-next) to the latest patch of our major version, fix anything the update breaks, and add an auth check inside each API route and server action so they don't rely on middleware alone.`,
          confidence: exact ? "sure" : "maybe"
        })
      );
    }
    return out;
  }
};
var UNLOCK = /\b(plan|tier|is_?pro|isPro|is_?premium|isPremium|premium|paid|is_?paid|isPaid|subscription_?status|subscriptionStatus|credits|has_?access|hasAccess)\b\s*[:=]/;
var SUCCESS_PARAM = /\{[^}]*\b(session_id|success)\b[^}]*\}\s*=\s*(await\s+)?(searchParams|props\.searchParams|req\.query|query)\b|searchParams\??\.(get\(\s*['"](session_id|success|paid|status|payment)['"]|session_id|success)|\bquery\??\.(session_id|success|paid)\b|request\.args\.get\(\s*['"](session_id|success)['"]|params\??\.(session_id|success)\b/;
var VERIFIED = /sessions\.retrieve|checkout\.sessions\.retrieve|payment_status|paymentIntents\.retrieve|subscriptions\.retrieve|constructEvent/;
var stripeFulfil = {
  id: "stripe-fulfil",
  name: "Payments unlock features only once paid",
  passed: "Paid plans and credits are only given after Stripe confirms the payment.",
  applies: (c) => c.stack.stripe,
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!isCode2(f) || /webhook/i.test(f.path)) continue;
      const fromUrl = SUCCESS_PARAM.test(f.text) || /useSearchParams|URLSearchParams|location\.search/.test(f.text) && /\.get\(\s*['"](session_id|success|paid|payment)['"]\s*\)/.test(f.text);
      if (!fromUrl || VERIFIED.test(f.text)) continue;
      const line = f.lines.findIndex((l) => UNLOCK.test(l) && (DB_WRITE.test(l) || /\.(update|upsert|insert)\(|updateUser\(|set\(/.test(l)));
      const write = line >= 0 ? line + 1 : firstLine2(f, /\.(update|upsert)\(\s*\{[^}]*\b(plan|is_?pro|isPro|premium|paid|credits|subscription_?status)\b/);
      if (!write) continue;
      out.push(
        finding2("stripe-fulfil", f, write, f.side === "client" ? "critical" : "high", {
          title: "The \u201Cthanks for paying\u201D page unlocks the paid plan",
          what: `This gives the user their plan or credits because they landed on the success page (it reads ${code3("session_id")} or ${code3("success")} from the address). Anyone can type that address without paying${f.side === "client" ? ", and this runs in the browser, so they can also just run it themselves" : ""}. People who pay but close the tab early also never get what they paid for.`,
          fix: ["Unlock plans and credits only in your Stripe webhook, after checkout.session.completed (and invoice.paid for subscriptions).", "On the success page, just show a message, or look the session up with stripe.checkout.sessions.retrieve on the server and check payment_status is \u201Cpaid\u201D."],
          prompt: `${at3(f.path, write)} gives the user a paid plan or credits when they reach the checkout success page, without confirming the payment with Stripe. Please move the fulfilment into the Stripe webhook (checkout.session.completed / invoice.paid, verified with constructEvent), keyed on the Stripe customer or a client_reference_id we set when creating the session, and make it safe to run twice. Make the success page only display a message (it can retrieve the session on the server and check payment_status === "paid" to show the right text).`,
          confidence: "likely"
        })
      );
    }
    return out;
  }
};
var SECRET_ENV = /process\.env\.\w*(SECRET|TOKEN|API_KEY|PASSWORD|PASS|KEY)\w*|os\.environ(?:\.get)?[[(]\s*['"]\w*(SECRET|TOKEN|KEY|PASSWORD)\w*['"]|Deno\.env\.get\(\s*['"]\w*(SECRET|TOKEN|KEY)\w*['"]/;
var EQ = /[!=]==?/;
var SIG_COMPARE = /\b(signature|sig|hmac|digest|expectedSignature|expectedSig|computed\w*|expected\w*)\s*[!=]==?\s*(signature|sig|hmac|digest|expected\w*|computed\w*|req\.headers|request\.headers|headers)/i;
var SECRET_EQ = /[!=]==?\s*`?[^;&|]*?(process\.env|os\.environ|Deno\.env)|(process\.env|os\.environ|Deno\.env)[^;&|]*?\s[!=]==?\s/;
var SAFE_COMPARE = /timingSafeEqual|compare_digest|constantTimeEqual|safeCompare|secureCompare|timingSafe/;
var ALLOWLIST = /(ALLOWED|ALLOW|WHITELIST|TRUSTED|ADMIN|OFFICE)_?IPS?\b|allowedIps|allowList|allowlist|whitelist|trustedIps|ipAllow/i;
var tricks = {
  id: "tricks",
  name: "Secret checks and trusted headers",
  passed: "Secrets are compared safely, signed tokens pin their algorithm, and IP checks don\u2019t trust headers the caller can set.",
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!server2(f)) continue;
      const safe = SAFE_COMPARE.test(f.text);
      f.lines.forEach((l, i) => {
        const line = i + 1;
        if (!safe && (EQ.test(l) && SECRET_ENV.test(l) && SECRET_EQ.test(l) || SIG_COMPARE.test(l))) {
          out.push(
            finding2("tricks", f, line, "low", {
              title: "A secret is compared with ===",
              what: "A normal comparison stops at the first wrong character, so it takes slightly longer the more characters are right. With enough requests, someone can measure that and guess a secret or signature bit by bit. Hard to pull off, cheap to fix.",
              fix: ["Compare secrets and signatures with crypto.timingSafeEqual (Node) or hmac.compare_digest (Python)."],
              prompt: `${at3(f.path, line)} compares a secret or signature with ===. Please replace it with a constant-time comparison (crypto.timingSafeEqual on equal-length Buffers in Node, hmac.compare_digest in Python), returning false when the lengths differ, and keep the same behaviour otherwise.`,
              confidence: "likely"
            })
          );
        }
        const jwt = /\bjwt\.verify\(\s*[\w.]+\s*,\s*([^,)]+)/.exec(l);
        if (jwt && /public|PUBLIC|pem|cert|jwks|JWKS/.test(jwt[1]) && !/algorithms\s*:/.test(f.lines.slice(i, i + 4).join(" "))) {
          out.push(
            finding2("tricks", f, line, "medium", {
              title: "Token check doesn\u2019t say which algorithm to expect",
              what: "This checks tokens against a public key without saying which algorithm is allowed. With some libraries and settings, someone can sign a token with the public key itself (which is public) and have it accepted.",
              fix: ["Pass the algorithm you expect, for example { algorithms: ['RS256'] }."],
              prompt: `${at3(f.path, line)} verifies a JWT with a public key but doesn't restrict the algorithm. Please pass { algorithms: ['RS256'] } (or whichever asymmetric algorithm the issuer uses) so HS256 tokens signed with the public key are rejected.`,
              confidence: "likely"
            })
          );
        }
        if (/x-forwarded-for|x-real-ip|X-Forwarded-For|HTTP_X_FORWARDED_FOR/.test(l) && ALLOWLIST.test(f.text)) {
          out.push(
            finding2("tricks", f, line, "medium", {
              title: "An IP allow list trusts a header the caller can set",
              what: "X-Forwarded-For is just a request header. Unless your host overwrites it, anyone can send their own and pretend to come from an allowed address.",
              fix: ["Use the address your host gives you (for example the first value Vercel or Cloudflare sets, or request.ip), not one the client sends.", "Better, protect the route with a login or a secret instead of an IP list."],
              prompt: `${at3(f.path, line)} checks an IP allow list using the X-Forwarded-For (or X-Real-IP) header, which clients can fake. Please use the client IP as set by our hosting platform (and only the entry the platform appends), or replace the IP check with proper authentication.`,
              confidence: "maybe"
            })
          );
        }
      });
    }
    return out;
  }
};

// src/core/ship/python.ts
var PY = /\.py$/;
var DEV = /(^|\/|_|\.)(dev|local|test|tests|development|conftest)(\.|_|\/|$)/i;
var USER_INPUT = /\brequest\.(args|form|values|json|get_json|data|GET|POST|FILES|files|query_params|path_params|body|cookies|headers)\b|\bawait\s+request\.(json|form|body)\(\)/;
var at4 = (p, line) => `\`${p}\`${line ? ` (line ${line})` : ""}`;
function finding3(f, line, severity, title, what, fix, prompt) {
  return { check: "python", severity, title, what, fix, prompt, path: f.path, line, excerpt: line ? f.lines[line - 1]?.trim().slice(0, 160) : void 0 };
}
function eachLine(f, fn) {
  f.lines.forEach((text, i) => {
    if (/^\s*#/.test(text)) return;
    fn(text, i + 1);
  });
}
function classWrites(f, line) {
  let start = line - 1;
  while (start >= 0 && !/^class\s+\w+/.test(f.lines[start] ?? "")) start--;
  if (start < 0) return /\b(ModelViewSet|CreateAPIView|UpdateAPIView|DestroyAPIView|ListCreateAPIView)\b|def\s+(post|put|patch|delete)\s*\(/.test(f.text);
  let end = start + 1;
  while (end < f.lines.length && !/^\S/.test(f.lines[end] ?? "")) end++;
  const head = f.lines[start];
  const body = f.lines.slice(start + 1, end).join("\n");
  if (/ReadOnlyModelViewSet|ListAPIView\)|RetrieveAPIView\)|ListView|DetailView|TemplateView/.test(head) && !/def\s+(post|put|patch|delete|create|update|destroy)\s*\(/.test(body)) return false;
  return /\b(ModelViewSet|CreateAPIView|UpdateAPIView|DestroyAPIView|ListCreateAPIView|RetrieveUpdate\w*APIView|CreateModelMixin|UpdateModelMixin|DestroyModelMixin|CreateView|UpdateView|DeleteView|FormView)\b/.test(head) || /def\s+(post|put|patch|delete|create|update|destroy|perform_create|perform_update)\s*\(|@action\([^)]*methods\s*=\s*\[[^\]]*["'](post|put|patch|delete)/i.test(body);
}
var python = {
  id: "python",
  name: "Django, Flask and FastAPI",
  passed: "No hard-coded secret keys, open CORS, views anyone can change data through, or user input passed to eval, pickle, the shell or a template.",
  applies: (c) => c.files.some((f) => PY.test(f.path)),
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!PY.test(f.path) || f.test) continue;
      const dev = DEV.test(f.path);
      const settings = /(^|\/)settings(\/[\w]+)?\.py$|(^|\/)(config|settings)\.py$/.test(f.path);
      eachLine(f, (text, line) => {
        if (settings && !dev && /^\s*SECRET_KEY\s*=\s*(r|b)?["'][^"']{8,}["']/.test(text)) {
          out.push(
            finding3(f, line, "high", "Django SECRET_KEY is written in the code", "Anyone who sees this code can forge login sessions, password-reset links and signed cookies for any user.", ["Read SECRET_KEY from an environment variable and generate a new one for production.", "The old value is in your git history, so replace it, don\u2019t just move it."], `${at4(f.path, line)} hard-codes Django's SECRET_KEY. Please read it from a DJANGO_SECRET_KEY environment variable (fail to start in production if it's missing), add it to .env.example with an empty value, and tell me how to generate a new one. Don't print the old value.`)
          );
        }
        if (/\b(app\.secret_key|app\.config\[\s*["']SECRET_KEY["']\s*\]|JWT_SECRET_KEY["']?\s*\]?)\s*=\s*["'][^"']{4,}["']/.test(text) && !dev) {
          out.push(
            finding3(f, line, "high", "Flask secret key is written in the code", "Flask signs session cookies with this key. Anyone who knows it can make a cookie that logs them in as any user.", ["Read the key from an environment variable and generate a new random one."], `${at4(f.path, line)} sets the Flask secret key to a value written in the code. Please read it from a SECRET_KEY environment variable instead, add it to .env.example with an empty value, and tell me how to generate a strong one (python -c "import secrets; print(secrets.token_hex(32))"). Don't print the old value.`)
          );
        }
        if (settings && !dev && /^\s*ALLOWED_HOSTS\s*=\s*\[\s*["']\*["']\s*\]/.test(text)) {
          out.push(finding3(f, line, "medium", "Django accepts any host name", 'With ALLOWED_HOSTS = ["*"], password-reset emails and absolute links can be made to point at an attacker\u2019s domain.', ["List your real domains in ALLOWED_HOSTS, read from an environment variable."], `${at4(f.path, line)} sets ALLOWED_HOSTS to ["*"]. Please read the allowed host names from an ALLOWED_HOSTS environment variable (comma-separated), with localhost allowed when DEBUG is on.`));
        }
        if (/permission_classes\s*=\s*[[(]\s*(permissions\.)?AllowAny\b/.test(text) && classWrites(f, line)) {
          out.push(finding3(f, line, "high", "A view that changes data is open to everyone (AllowAny)", "AllowAny means no login is needed. This view can create, change or delete records, so anyone on the internet can do that too.", ["Use IsAuthenticated (and check the record belongs to the user), or limit AllowAny to read-only actions."], `${at4(f.path, line)} uses AllowAny on a Django REST Framework view that changes data. Please change it to IsAuthenticated, make sure users can only change their own records (filter the queryset by request.user), and keep AllowAny only on actions that are meant to be public, if any.`));
        }
        if (settings && /DEFAULT_PERMISSION_CLASSES[\s\S]{0,80}AllowAny/.test(f.lines.slice(line - 1, line + 3).join("\n")) && /DEFAULT_PERMISSION_CLASSES/.test(text)) {
          out.push(finding3(f, line, "high", "Every API view is public by default (AllowAny)", "Django REST Framework is set so that any view without its own permission_classes can be called without logging in. One forgotten view is enough.", ["Set DEFAULT_PERMISSION_CLASSES to IsAuthenticated and open up only the views that must be public."], `${at4(f.path, line)} makes AllowAny the default permission for Django REST Framework. Please change the default to IsAuthenticated, then add permission_classes = [AllowAny] only to views that must work logged out (like sign-up and login), and list them for me.`));
        }
        if (/^\s*@csrf_exempt\b/.test(text) && !/webhook|callback|hook/i.test(f.path + (f.lines[line] ?? "") + (f.lines[line + 1] ?? ""))) {
          out.push(finding3(f, line, "medium", "CSRF protection turned off for a view", "Another website can make a logged-in user\u2019s browser send this request without them knowing (change their email, delete something).", ["Remove @csrf_exempt and send the CSRF token from your frontend. Only webhooks from other services should be exempt, and they must check a signature."], `${at4(f.path, line)} turns off CSRF protection with @csrf_exempt. If this isn't a webhook, please remove it and send the CSRF token from the frontend (the csrftoken cookie in an X-CSRFToken header). If it is a webhook, verify the sender's signature instead.`));
        }
        const corsAll = /^\s*(CORS_ALLOW_ALL_ORIGINS|CORS_ORIGIN_ALLOW_ALL)\s*=\s*True/.test(text) || /allow_origins\s*=\s*\[\s*["']\*["']\s*\]/.test(text) || /CORS\([^)]*origins\s*=\s*["']\*["']/.test(text);
        if (corsAll && /CORS_ALLOW_CREDENTIALS\s*=\s*True|allow_credentials\s*=\s*True|supports_credentials\s*=\s*True/.test(f.text) && !dev) {
          out.push(finding3(f, line, "high", "Any website can make logged-in requests to your API", "CORS allows every origin together with cookies or credentials. A malicious site can act as your logged-in users and read the answers.", ["Replace the wildcard with a list of your own domains, read from an environment variable."], `${at4(f.path, line)} allows CORS from every origin with credentials. Please restrict the allowed origins to our own domains (from an ALLOWED_ORIGINS environment variable, with localhost in development) and keep credentials on.`));
        }
        if (/jwt\.decode\([^)]*(verify_signature["']?\s*:\s*False|verify\s*=\s*False)/.test(text)) {
          out.push(finding3(f, line, "high", "Login token read without checking it", "The signature check is turned off, so anyone can write their own token and be treated as any user, including an admin.", ["Remove verify_signature False / verify=False and pass your secret and the algorithm you sign with."], `${at4(f.path, line)} decodes a JWT with signature verification turned off. Please verify it with the server-only secret and an explicit algorithms=[...] list, and return 401 if it fails.`));
        }
        if (/\b(eval|exec)\s*\(/.test(text) && USER_INPUT.test(text)) {
          out.push(finding3(f, line, "critical", "Runs code sent by the user (eval/exec)", "Whatever the person sends is run as Python on your server. They can read your keys, your database and every file.", ["Never pass request data to eval or exec. Parse it (json.loads, int(), ast.literal_eval for plain values) instead."], `${at4(f.path, line)} passes request data to eval/exec, which lets anyone run code on my server. Please replace it with safe parsing (json.loads, int(), float(), or ast.literal_eval for plain literals) and validate the result.`));
        }
        if (/\bpickle\.loads?\s*\(|\bdill\.loads?\s*\(|\bjoblib\.load\s*\(/.test(text) && (USER_INPUT.test(text) || /request|upload|redis|cache|cookie/i.test(text))) {
          out.push(finding3(f, line, "high", "Unpickles data that may come from outside", "Loading a pickle runs code that\u2019s inside it. If anyone can send or change this data, they can run anything on your server.", ["Use JSON for data that comes from users, other services or a cache."], `${at4(f.path, line)} unpickles data that may come from outside my server. Please switch this to JSON (or another format that can't run code) and validate the fields after loading.`));
        }
        if (/\byaml\.load\s*\(/.test(text) && !/SafeLoader|safe_load|CSafeLoader/.test(text)) {
          out.push(finding3(f, line, "medium", "yaml.load can run code", "Without SafeLoader, a YAML file can create Python objects and run code when it\u2019s loaded.", ["Use yaml.safe_load instead."], `${at4(f.path, line)} uses yaml.load without SafeLoader. Please change it to yaml.safe_load.`));
        }
        if ((/\bos\.(system|popen)\s*\(\s*(f["']|[^)]*(\+|%|\.format\())/.test(text) || /\bsubprocess\.\w+\(/.test(text) && /shell\s*=\s*True/.test(text) && /f["']|\+|%\s*\(|\.format\(|request/.test(text)) && !dev) {
          out.push(finding3(f, line, "high", "Builds a shell command from text", "If any part comes from a user (a file name, a URL, a form field), they can add \u201C; rm -rf /\u201D or steal your keys. This is command injection.", ["Use subprocess.run([...]) with a list of arguments and without shell=True."], `${at4(f.path, line)} builds a shell command by joining text. Please rewrite it with subprocess.run([...], check=True, timeout=...) and a list of arguments (no shell=True), and validate any value that comes from a user.`));
        }
        if (/render_template_string\s*\(/.test(text) && (/f["']|\+|\.format\(|%\s*[(\w]/.test(text) || USER_INPUT.test(text))) {
          out.push(finding3(f, line, "high", "Builds a template from user text", "If user text ends up inside the template itself, they can write {{ \u2026 }} that runs code on your server (server-side template injection).", ["Keep the template fixed and pass user values as variables: render_template_string(TEMPLATE, name=name)."], `${at4(f.path, line)} builds a Jinja template from text that may contain user input. Please keep the template string constant and pass the values as keyword arguments instead.`));
        }
        if (/\b(Markup|mark_safe)\s*\(\s*(f["']|[^)]*(\+|\.format\(|%))/.test(text) || /\b(Markup|mark_safe)\s*\(/.test(text) && USER_INPUT.test(text)) {
          out.push(finding3(f, line, "medium", "Marks user text as safe HTML", "Text marked safe isn\u2019t escaped. If it contains anything a user wrote, they can add a script that runs for everyone who views the page.", ["Let the template escape it, or clean it with bleach first."], `${at4(f.path, line)} marks text that may include user input as safe HTML. Please let the template escape it, or sanitize it with bleach (allow-list of tags) before marking it safe.`));
        }
        if (/\b(send_file|send_from_directory|FileResponse|open)\s*\(/.test(text) && USER_INPUT.test(text) && !/secure_filename|safe_join|basename/.test(text)) {
          out.push(finding3(f, line, "high", "Opens a file named by the user", "A request can ask for ../../.env or /etc/passwd and get your secrets back. This is path traversal.", ["Look the file up by an ID, or use werkzeug\u2019s safe_join / secure_filename and check it stays inside one folder."], `${at4(f.path, line)} opens a file using a name from the request. Please prevent path traversal: resolve the path, check it stays inside the intended folder (or look the file up by ID), and return 404 otherwise.`));
        }
        if (/\.save\s*\(/.test(text) && /\.filename\b/.test(text) && /request\.files|UploadFile|FILES/.test(f.text) && !/secure_filename|uuid|get_valid_filename/.test(f.text)) {
          out.push(finding3(f, line, "high", "Saves an upload under the name the user chose", "A file called ../../app.py can overwrite your code. A .html or .svg file can run scripts on your domain.", ["Make your own file name (a random ID), check the type and size, and store uploads outside the code folder."], `${at4(f.path, line)} saves an uploaded file using the user's file name. Please generate a random file name (uuid4 + an allowed extension), check the content type and size, and save it outside the app's code and static folders.`));
        }
        if (/\w+\(\s*\*\*\s*(request\.(json|data|form|POST)|request\.get_json\(\)|await\s+request\.json\(\)|data|payload|body)\b/.test(text) && /\b(objects\.create|Model|\.create|User|Profile|Account|Order)\b/.test(text) && USER_INPUT.test(f.text)) {
          out.push(finding3(f, line, "medium", "Creates a record from every field the user sends", "If the request includes is_admin, role, balance or user_id, those get saved too.", ["Pick the allowed fields by name, or use a serializer / Pydantic model that lists them."], `${at4(f.path, line)} passes every field from the request into a model. Please list the allowed fields explicitly (a DRF serializer with fields=..., or a Pydantic model without the sensitive fields) so users can't set role, is_admin, balance or owner fields.`));
        }
      });
    }
    return out.slice(0, 20);
  }
};
function pyRouteUrl(text) {
  return /@\w+\.(post|put|patch|delete|route|api_route)\(\s*["']([^"']+)["']/.exec(text)?.[2];
}

// src/core/ship/mobile.ts
var at5 = (p, line) => `\`${p}\`${line ? ` (line ${line})` : ""}`;
var MANIFEST = /(^|\/)src\/main\/AndroidManifest\.xml$/;
var NET_CONFIG = /(^|\/)res\/xml\/[\w-]*network[\w-]*\.xml$/;
var PLIST = /(^|\/)Info\.plist$/;
var EXPO_CONFIG = /(^|\/)app\.(json|config\.[jt]s)$/;
var GRADLE = /(^|\/)build\.gradle(\.kts)?$/;
var APP_CODE = /\.(dart|kt|java|swift|m|mm|[jt]sx?)$/;
var SENSITIVE_KEY = /token|jwt|session|password|passwd|secret|refresh|credential|api_?key|auth|pin\b|otp/i;
function lineOf(f, re) {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? void 0 : i + 1;
}
function mask(text) {
  return text.replace(/((?:password|passwd|secret|token|api_?key|key|PRIVATE|SERVICE_ROLE)[\w]*["']?\s*(?:=|:|\()\s*["']?)([^"'\s,)]{3,})/gi, "$1\u2022\u2022\u2022\u2022\u2022\u2022").replace(/^(\s*[A-Z_][A-Z0-9_]*\s*=\s*)\S+/, "$1\u2022\u2022\u2022\u2022\u2022\u2022");
}
function make(f, line, severity, x) {
  return { check: "mobile", severity, path: f.path, line, excerpt: line ? mask(f.lines[line - 1]?.trim().slice(0, 160) ?? "") : void 0, ...x };
}
function element(f, start) {
  let out = "";
  for (let i = start; i < Math.min(f.lines.length, start + 25); i++) {
    out += f.lines[i] + "\n";
    if (/>\s*$/.test(f.lines[i] ?? "") || /\/>/.test(f.lines[i] ?? "")) break;
  }
  return out;
}
function androidConfig(f, out) {
  if (MANIFEST.test(f.path) && !/(^|\/)src\/debug\//.test(f.path)) {
    const debuggable = lineOf(f, /android:debuggable\s*=\s*"true"/);
    if (debuggable)
      out.push(
        make(f, debuggable, "high", {
          title: "The app can be debugged on any phone",
          what: 'android:debuggable="true" lets anyone with a USB cable attach a debugger to the installed app, read its memory (logins, keys) and change what it does. Google Play also rejects it.',
          fix: ["Remove android:debuggable from the manifest. Debug builds turn it on by themselves; release builds must not have it."],
          prompt: `${at5(f.path, debuggable)} sets android:debuggable="true". Please remove it from the main manifest (debug builds get it automatically) and check the release build type in build.gradle doesn't set debuggable true either.`
        })
      );
    const clear = lineOf(f, /android:usesCleartextTraffic\s*=\s*"true"/);
    if (clear)
      out.push(
        make(f, clear, "medium", {
          title: "The app allows plain http:// connections",
          what: "Anything sent over http:// (logins, tokens, personal data) can be read and changed by anyone on the same Wi-Fi, like in a caf\xE9 or an airport.",
          fix: ["Remove usesCleartextTraffic, use https:// everywhere, and if one old server really needs http, allow only that domain in a network security config."],
          prompt: `${at5(f.path, clear)} allows cleartext (http) traffic for the whole app. Please remove android:usesCleartextTraffic="true", make sure every URL the app calls uses https, and if a specific host truly needs http, allow only that host in res/xml/network_security_config.xml (and only in debug if it's a local dev server).`
        })
      );
    const backup = lineOf(f, /android:allowBackup\s*=\s*"true"/);
    if (backup && !/android:(fullBackupContent|dataExtractionRules)\s*=/.test(f.text))
      out.push(
        make(f, backup, "low", {
          title: "App data can be copied off the phone with a backup",
          what: "With allowBackup on and no rules, the app\u2019s private files (including saved logins) go into device backups and can be pulled with adb backup on older Android versions.",
          fix: ['Set android:allowBackup="false", or add dataExtractionRules / fullBackupContent that leave out tokens and databases.'],
          prompt: `${at5(f.path, backup)} sets android:allowBackup="true" with no backup rules. Please either set it to false, or add android:dataExtractionRules (Android 12+) and android:fullBackupContent rules that exclude shared preferences / files holding login tokens.`
        })
      );
    f.lines.forEach((text, i) => {
      const m = /<(provider|service|receiver)\b/.exec(text);
      if (!m) return;
      const el = element(f, i);
      if (!/android:exported\s*=\s*"true"/.test(el) || /android:permission\s*=|android:(read|write)Permission\s*=/.test(el)) return;
      if (/firebase|google\.android\.gms|androidx\.|com\.google\.|FileProvider|MessagingService|InstanceIdReceiver|flutter_local_notifications|expo\.modules/.test(el)) return;
      const kind = m[1];
      out.push(
        make(f, i + 1, kind === "provider" ? "high" : "medium", {
          title: `Other apps can use this ${kind} without permission`,
          what: kind === "provider" ? "This content provider is exported with no permission, so any app on the phone can read or change the data it serves." : `This ${kind} is exported with no permission, so any app on the phone can start it and send it whatever it likes.`,
          fix: ['Set android:exported="false" unless other apps really need it. If they do, protect it with android:permission (signature level for your own apps).'],
          prompt: `${at5(f.path, i + 1)} declares a ${kind} with android:exported="true" and no permission. Please set exported to false if no other app needs it; otherwise add an android:permission with protectionLevel signature and validate everything it receives.`
        })
      );
    });
  }
  if (NET_CONFIG.test(f.path)) {
    const base = f.text.match(/<base-config[\s\S]*?<\/base-config>/)?.[0] ?? "";
    const domains = [...f.text.matchAll(/<domain-config[\s\S]*?<\/domain-config>/g)].map((x) => x[0]).join("\n");
    if (/cleartextTrafficPermitted\s*=\s*"true"/.test(base)) {
      const line = lineOf(f, /<base-config[^>]*cleartextTrafficPermitted\s*=\s*"true"/) ?? lineOf(f, /cleartextTrafficPermitted\s*=\s*"true"/);
      out.push(make(f, line, "medium", { title: "The app allows plain http:// connections", what: "The network security config allows http:// for every server. Logins and data sent that way can be read on public Wi-Fi.", fix: ["Allow cleartext only for the specific dev host that needs it, inside a domain-config, or not at all."], prompt: `${at5(f.path, line)} permits cleartext traffic in the base config. Please remove that, and if a local development server needs http, allow only that domain in a domain-config used for debug builds.` }));
    }
    if (/<certificates\s+src\s*=\s*"user"/.test(base + domains)) {
      const line = lineOf(f, /<certificates\s+src\s*=\s*"user"/);
      out.push(make(f, line, "medium", { title: "The app trusts certificates the user installed", what: "Trusting user-installed certificates in release builds makes it easy to read and change all of the app\u2019s HTTPS traffic with a proxy, including tokens and purchase calls.", fix: ["Move the user certificate trust into <debug-overrides> so it only applies to debug builds."], prompt: `${at5(f.path, line)} trusts user-installed CA certificates outside debug-overrides. Please move <certificates src="user"/> into a <debug-overrides> block so release builds only trust system CAs.` }));
    }
  }
}
function appleConfig(f, out) {
  const plist = PLIST.test(f.path) && /NSAppTransportSecurity/.test(f.text);
  const expo = EXPO_CONFIG.test(f.path);
  if (plist && /<key>NSAllowsArbitraryLoads<\/key>\s*<true\s*\/>/.test(f.text) || expo && /NSAllowsArbitraryLoads["']?\s*:\s*true/.test(f.text)) {
    const line = lineOf(f, /NSAllowsArbitraryLoads/);
    out.push(
      make(f, line, "medium", {
        title: "iOS app transport security is turned off",
        what: "NSAllowsArbitraryLoads lets the app use plain http:// to any server, so logins and data can be read on public Wi-Fi. Apple also asks you to justify it in review.",
        fix: ["Remove NSAllowsArbitraryLoads and use https everywhere. If one domain needs an exception, add it under NSExceptionDomains."],
        prompt: `${at5(f.path, line)} turns off App Transport Security with NSAllowsArbitraryLoads. Please remove it, make every request use https, and if a specific domain really needs an exception, add a narrow NSExceptionDomains entry for just that domain.`
      })
    );
  }
  if (expo && /usesCleartextTraffic["']?\s*:\s*true/.test(f.text)) {
    const line = lineOf(f, /usesCleartextTraffic/);
    out.push(make(f, line, "medium", { title: "The app allows plain http:// connections", what: "usesCleartextTraffic lets the Android app send data over http://, where anyone on the same Wi-Fi can read it.", fix: ["Remove it and use https everywhere."], prompt: `${at5(f.path, line)} enables cleartext traffic for Android. Please remove usesCleartextTraffic and make sure every URL is https.` }));
  }
}
function appCode(f, c, out) {
  if (!APP_CODE.test(f.path) || f.test) return;
  const dart = f.path.endsWith(".dart");
  f.lines.forEach((text, i) => {
    const line = i + 1;
    if (/^\s*(\/\/|\*|#)/.test(text)) return;
    if (/badCertificateCallback\s*=\s*\([^)]*\)\s*(=>\s*true|\{\s*return\s+true)/.test(text) || /HostnameVerifier\s*\{\s*_\s*,\s*_\s*->\s*true|verify\([^)]*\)\s*(:\s*Boolean)?\s*\{?\s*return\s+true|ALLOW_ALL_HOSTNAME_VERIFIER|NoopHostnameVerifier|setHostnameVerifier\(\s*\(\s*\w+\s*,\s*\w+\s*\)\s*->\s*true/.test(text) || /checkServerTrusted\s*\(/.test(text) && /\{\s*\}\s*$/.test(text) || /completionHandler\(\s*\.useCredential\s*,\s*URLCredential\(\s*trust:/.test(text) || /trustAllCerts|trustAllCertificates|disableSSLVerification|rejectUnauthorized\s*:\s*false/.test(text)) {
      out.push(
        make(f, line, "high", {
          title: "HTTPS certificate checks are turned off in the app",
          what: "The app accepts any certificate, so anyone on the same Wi-Fi can pretend to be your server and read or change everything: logins, tokens, payments.",
          fix: ["Remove the code that accepts every certificate. If a dev server has a self-signed certificate, allow it only in debug builds."],
          prompt: `${at5(f.path, line)} turns off HTTPS certificate verification in the app. Please remove it so the default checks apply. If it was added for a local development server, limit it to debug builds (for example kDebugMode in Flutter or BuildConfig.DEBUG on Android) and to that one host.`
        })
      );
    }
    if (/setAllowUniversalAccessFromFileURLs\(\s*true|setAllowFileAccessFromFileURLs\(\s*true|allowUniversalAccessFromFileURLs\s*=?\s*\{?\s*true|allowFileAccessFromFileURLs\s*=?\s*\{?\s*true/.test(text)) {
      out.push(make(f, line, "high", { title: "A WebView lets web pages read the app\u2019s files", what: "With file-URL access turned on, a page shown in the WebView can read files from the app\u2019s private storage (saved logins, databases) and send them anywhere.", fix: ["Turn these settings off. Load local content through a WebViewAssetLoader or bundled assets instead."], prompt: `${at5(f.path, line)} lets WebView content access local files across origins. Please turn allowUniversalAccessFromFileURLs / allowFileAccessFromFileURLs off and load local pages through WebViewAssetLoader (Android) or bundled assets.` }));
    }
    if (/addJavascriptInterface\s*\(/.test(text) && /loadUrl\s*\(\s*(?!["']file:|["']https:\/\/[\w.-]+["'])/.test(f.text)) {
      out.push(make(f, line, "medium", { title: "Web pages in a WebView can call into the app", what: "addJavascriptInterface exposes app functions to JavaScript. If the WebView ever shows a page you don\u2019t control (a link, an ad, a redirect), that page can call them.", fix: ["Only load your own https pages in this WebView, and check the URL in shouldOverrideUrlLoading before allowing navigation."], prompt: `${at5(f.path, line)} adds a JavaScript interface to a WebView that loads URLs that aren't a fixed https address. Please restrict navigation to our own https domain (check in shouldOverrideUrlLoading), and expose only the minimum methods, validating every argument.` }));
    }
    if (/originWhitelist\s*=\s*\{\s*\[\s*["']\*["']\s*\]/.test(text) && /onMessage|injectedJavaScript|postMessage/.test(f.text)) {
      out.push(make(f, line, "medium", { title: "The WebView talks to the app and accepts any website", what: "originWhitelist is * and the WebView passes messages to the app, so any page it ends up on can send the app commands.", fix: ["Limit originWhitelist to your own https domain, and check event.nativeEvent.url in onMessage."], prompt: `${at5(f.path, line)} sets originWhitelist to ["*"] on a WebView that exchanges messages with the app. Please restrict it to our own https origin and verify the origin of every message in onMessage before acting on it.` }));
    }
    if (dart && /addJavaScriptChannel\s*\(/.test(text) && /loadRequest\(\s*Uri\.parse\(\s*(?!["']https:\/\/)/.test(f.text)) {
      out.push(make(f, line, "medium", { title: "Web pages in a WebView can call into the app", what: "A JavaScript channel lets the page send messages to Dart code, and this WebView loads an address that isn\u2019t fixed. Any page it reaches can send those messages.", fix: ["Only load your own https pages, block other navigation in the NavigationDelegate, and validate every message."], prompt: `${at5(f.path, line)} adds a JavaScript channel to a WebView that loads a non-constant URL. Please add a NavigationDelegate that only allows our own https domain, and validate every message the channel receives.` }));
    }
    const store = /AsyncStorage\.(setItem|multiSet)\(\s*["'`]([^"'`]+)["'`]/.exec(text) ?? /\.(setString|setStringList)\(\s*["']([^"']+)["']/.exec(dart ? text : "") ?? /\.putString\(\s*["']([^"']+)["']/.exec(/SharedPreferences|\.edit\(\)/.test(f.text) && !/EncryptedSharedPreferences/.test(f.text) ? text : "") ?? /UserDefaults\.standard\.set\([^)]*forKey:\s*"([^"]+)"/.exec(text) ?? /MMKV[^)]*\.set\(\s*["']([^"']+)["']/.exec(/new MMKV\(\s*\)|createMMKV\(\s*\)/.test(f.text) ? text : "");
    const key2 = store ? store[store.length - 1] : void 0;
    if (key2 && SENSITIVE_KEY.test(key2) && !/secure|keychain|keystore|encrypted/i.test(text)) {
      const lib = dart ? "flutter_secure_storage" : /\.kt|\.java/.test(f.path) ? "the Android Keystore (or DataStore encrypted with Tink)" : /\.swift|\.m/.test(f.path) ? "the Keychain" : c.stack.names.includes("Expo") ? "expo-secure-store" : "react-native-keychain (or expo-secure-store)";
      out.push(
        make(f, line, "medium", {
          title: `Saves \u201C${key2}\u201D in plain, unencrypted storage`,
          what: `${dart ? "SharedPreferences" : /AsyncStorage/.test(text) ? "AsyncStorage" : /UserDefaults/.test(text) ? "UserDefaults" : /MMKV/.test(text) ? "MMKV without encryption" : "SharedPreferences"} is a plain file inside the app. On a rooted or jailbroken phone, from a backup, or with malware, it can be read, and a stolen login token means a stolen account.`,
          fix: [`Store tokens and passwords with ${lib}, which uses the phone\u2019s hardware-backed secure storage.`, "Keep only harmless settings (theme, language) in plain storage."],
          prompt: `${at5(f.path, line)} saves "${key2}" in plain ${dart ? "SharedPreferences" : "key-value storage"}. Please move tokens, passwords and other secrets to ${lib}, migrate any existing value on first launch (read it, save it securely, delete the old copy), and leave non-sensitive settings where they are.`
        })
      );
    }
    if (/\b(print|debugPrint|console\.log|Log\.[dviwe]|NSLog|println)\s*\(.*\b(token|password|accessToken|idToken|refreshToken|secret|apiKey)\b/i.test(text) && !/kDebugMode|__DEV__|BuildConfig\.DEBUG|fcm|push|device|messaging|apns|notification/i.test(text)) {
      out.push(make(f, line, "low", { title: "Writes a login token or password to the log", what: "Logs on a phone can be read over USB and end up in crash reports and bug trackers. A token there is a way into someone\u2019s account.", fix: ["Remove the log line, or only log in debug builds and never the value itself."], prompt: `${at5(f.path, line)} logs a token or password. Please remove the value from the log (log that it exists, not what it is), and wrap remaining debug logs in a debug-only check.` }));
    }
  });
  const iap = /in_app_purchase|InAppPurchase\.instance|purchaseStream|react-native-iap|expo-iap|requestPurchase|finishTransaction|purchaseUpdatedListener|BillingClient|onPurchasesUpdated|StoreKit|Transaction\.updates|SKPaymentQueue/;
  if (iap.test(f.text)) {
    const grant = lineOf(f, /(is_?premium|isPro|is_?pro|premium|hasSubscription|isSubscribed|unlocked|proUser|coins|credits|gems)\s*(=|:)\s*(true|\w+\s*\+)|set(Premium|Pro|IsPro|Unlocked|Subscribed)\(\s*true|\.(setBool|putBoolean)\(\s*["'](is_?)?(premium|pro|unlocked|subscribed)["']\s*,\s*true|UserDefaults\.standard\.set\(\s*true\s*,\s*forKey:\s*"(is)?(premium|pro|unlocked)/i);
    const verified = /verifyPurchase|validateReceipt|verifyReceipt|verify_purchase|receipt-?validation|purchases_flutter|react-native-purchases|RevenueCat|Purchases\.configure|adapty|qonversion|glassfy|functions\(\)\.httpsCallable\(\s*["']verify|\/verify|serverVerificationData|AppTransaction\.shared|jwsRepresentation/i.test(f.text) || c.files.some((x) => /verify.*purchase|purchase.*verify|validate.*receipt/i.test(x.path));
    if (grant && !verified) {
      out.push(
        make(f, grant, "high", {
          title: "Paid features are unlocked on the phone, without checking the purchase",
          what: "The app gives premium as soon as the store says \u201Cpurchased\u201D on the device, and keeps it in a local flag. Free tools fake purchase responses and flip that flag, so people get your paid plan for nothing. Refunded purchases also keep working.",
          fix: ["Send the purchase token / receipt to your server and verify it with Google Play or the App Store (or use RevenueCat, which does this for you).", "Keep \u201Cis premium\u201D on the server (or in the RevenueCat customer info), not only in a local flag."],
          prompt: `${at5(f.path, grant)} unlocks paid features on the device without server-side purchase verification. Please verify every purchase on a backend before granting it: send serverVerificationData / the purchase token or App Store transaction to a server function that checks it with the Google Play Developer API or the App Store Server API, store the entitlement server-side, and have the app read entitlement from there. If simpler, switch to RevenueCat (purchases_flutter / react-native-purchases), which does the verification. Also handle refunds and expired subscriptions.`
        })
      );
    }
  }
}
function bundled(c, out) {
  const envFiles2 = c.files.filter((f) => /(^|\/)\.env(\.[\w.-]+)?$/.test(f.path) && !/example|sample|template/i.test(f.path));
  const secretEnv = (f) => f.lines.find((l) => /^\s*[A-Z_][A-Z0-9_]*(SECRET|SERVICE_ROLE|PRIVATE|OPENAI|ANTHROPIC|GEMINI|STRIPE_SECRET|SK_|PASSWORD|ADMIN|API_KEY|TOKEN)[A-Z0-9_]*\s*=\s*\S/.test(l) && !/PUBLISHABLE|ANON|PUBLIC|MAPS/.test(l));
  for (const p of c.files.filter((f) => /(^|\/)pubspec\.yaml$/.test(f.path))) {
    const line = lineOf(p, /^\s*-\s*["']?\.env[\w.-]*["']?\s*$/);
    if (!line) continue;
    const name2 = /\.env[\w.-]*/.exec(p.lines[line - 1] ?? "")?.[0] ?? ".env";
    const env = envFiles2.find((f) => f.path.endsWith(name2));
    const secret = env && secretEnv(env);
    out.push(
      make(p, line, secret ? "critical" : "high", {
        title: `${name2} is packed into the app as an asset`,
        what: `flutter_dotenv loads ${name2} from the app\u2019s assets, so the whole file is inside the APK and IPA. Anyone can unzip the app and read every value in it${secret ? `, including ${secret.split("=")[0].trim()}` : ""}. It is not hidden, just moved.`,
        fix: ["Keep only values that are safe to be public in the app (URLs, publishable keys, anon keys).", "Move secret keys to a backend function and have the app call it. Rotate any secret that was in a released build."],
        prompt: `My Flutter app lists ${name2} under assets in ${at5(p.path, line)}, so it ships inside the app. Please check every variable in it: keep only public values (URLs, anon/publishable keys) in the app (or pass them with --dart-define), and move anything secret to a backend function (Supabase Edge Function or Firebase Cloud Function) that checks the user before using the key. List the keys I need to rotate. Never print the values.`
      })
    );
  }
  const rnEnv = c.files.find((f) => /(^|\/)package\.json$/.test(f.path) && /"(react-native-config|react-native-dotenv)"/.test(f.text));
  for (const env of rnEnv ? envFiles2 : []) {
    const secret = secretEnv(env);
    if (!secret) continue;
    const lib = /react-native-config/.test(rnEnv.text) ? "react-native-config" : "react-native-dotenv";
    out.push(
      make(env, env.lines.indexOf(secret) + 1, "critical", {
        title: `${env.path} values are built into the app`,
        what: `${lib} copies the values from ${env.path} into the app when it\u2019s built. ${secret.split("=")[0].trim()} looks secret, and anyone can pull it out of the downloaded app.`,
        fix: ["Move the secret to a backend function and call that from the app.", "Keep only public values in .env for the app. Rotate the key if a build with it was released."],
        prompt: `My React Native app uses ${lib}, which bakes ${env.path} into the app, and it holds secret-looking keys. Please move every secret to a backend function that checks the logged-in user, keep only public values in the app's .env, and list the keys I need to rotate. Never print the values.`
      })
    );
  }
}
function signing(c, out) {
  const committed = (f) => c.project.source === "github" || f.tracked === true;
  for (const f of c.files) {
    if (/(^|\/)key\.properties$/.test(f.path) && /storePassword\s*=\s*\S/.test(f.text) && (committed(f) || f.ignored === false)) {
      out.push(make(f, lineOf(f, /storePassword/), committed(f) ? "high" : "medium", { title: committed(f) ? "Your Android signing passwords are in git" : "Your Android signing passwords aren\u2019t ignored by git", what: "key.properties holds the passwords for the key that proves app updates come from you. With the keystore too, someone could sign apps as you.", fix: ["Add key.properties and *.jks / *.keystore to .gitignore and remove them from git (git rm --cached).", "Turn on Play App Signing so Google holds the real app signing key."], prompt: `${at5(f.path)} with my keystore passwords is ${committed(f) ? "committed to git" : "not ignored by git"}. Please add android/key.properties, *.jks and *.keystore to .gitignore, remove them from git tracking (keep the local files), and make the release signing config read the values from key.properties or environment variables so CI can provide them. Don't print the passwords.` }));
    }
    if (GRADLE.test(f.path)) {
      const line = lineOf(f, /(storePassword|keyPassword)\s*[=(]?\s*["'][^"'$]{3,}["']/);
      if (line) out.push(make(f, line, "high", { title: "Signing password written in build.gradle", what: "The password for your app signing key is in the build file, so everyone with the code has it.", fix: ["Read it from key.properties (ignored by git) or an environment variable."], prompt: `${at5(f.path, line)} has a signing password written in the build file. Please load storePassword and keyPassword from android/key.properties (git-ignored) or environment variables instead, and add key.properties to .gitignore. Don't print the passwords.` }));
    }
  }
}
var mobile = {
  id: "mobile",
  name: "Phone app (Flutter, React Native, Android, iOS)",
  passed: "No secret keys or .env files packed into the app, HTTPS checks on, logins kept in secure storage, purchases verified, and nothing exported to other apps by accident.",
  applies: (c) => c.stack.app,
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (f.test || f.docs) continue;
      androidConfig(f, out);
      appleConfig(f, out);
      if (isAppFile(f.path, c.stack) || c.stack.mobile && /\.[jt]sx?$/.test(f.path) && f.side === "client") appCode(f, c, out);
    }
    bundled(c, out);
    signing(c, out);
    return out.slice(0, 25);
  }
};

// src/core/ship/agent.ts
var code4 = (p) => `\`${p}\``;
var at6 = (p, line) => `${code4(p)}${line ? ` (line ${line})` : ""}`;
var AGENT_SIGN = /(^|\/)(\.claude\/|CLAUDE\.md$|AGENTS\.md$|GEMINI\.md$|\.cursor\/|\.cursorrules$|\.windsurfrules$|\.windsurf\/|\.codex\/|\.clinerules|\.roo\/|\.mcp\.json$|\.vscode\/mcp\.json$|\.github\/copilot-instructions\.md$)/;
var MCP_FILE = /(^|\/)(\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/mcp\.json|\.windsurf\/mcp_config\.json|\.roo\/mcp\.json|claude_desktop_config\.json|mcp\.json)$/;
var CODEX_FILE = /(^|\/)\.codex\/config\.toml$/;
var CLAUDE_SETTINGS = /(^|\/)\.claude\/settings(\.local)?\.json$/;
var SEATBELT = /reviewmap(@[\w.-]+)?\s+seatbelt/;
var DB_URL = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?):\/\/[^\s'"`]+/i;
function parseJsonc(text) {
  try {
    return JSON.parse(text);
  } catch {
    try {
      const plain2 = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s ?? "").replace(/,(\s*[}\]])/g, "$1");
      return JSON.parse(plain2);
    } catch {
      return void 0;
    }
  }
}
var isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var strings = (v) => typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === "string") : isObj(v) ? Object.values(v).flatMap(strings) : [];
function localEnv(c) {
  const vars = /* @__PURE__ */ new Map();
  const files = c.files.filter((f) => isEnvFile(f.path) && !isEnvTemplate(f.path));
  for (const f of files) {
    for (const l of f.lines) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*)$/.exec(l);
      if (m && m[2].trim() && !vars.has(m[1])) vars.set(m[1], m[2].trim().replace(/^(['"])(.*)\1$/, "$2"));
    }
  }
  return { vars, files };
}
var fill = (s, vars) => s.replace(/\$\{(?:env:)?([A-Za-z_]\w*)\}|\$([A-Z_][A-Z0-9_]*)/g, (all, a2, b) => vars.get(a2 ?? b) ?? all);
function serversIn(c, vars) {
  const out = [];
  const lineOf2 = (f, name2) => {
    const i = f.lines.findIndex((l) => l.includes(`"${name2}"`) || l.includes(`.${name2}]`) || l.includes(`."${name2}"]`));
    return i < 0 ? void 0 : i + 1;
  };
  for (const f of c.files) {
    if (MCP_FILE.test(f.path)) {
      const data = parseJsonc(f.text);
      if (!isObj(data)) continue;
      const lists = [data.mcpServers, data.servers, isObj(data.mcp) ? data.mcp.servers : void 0].filter(isObj);
      for (const list2 of lists) {
        for (const [name2, s] of Object.entries(list2)) {
          if (!isObj(s)) continue;
          const text = fill([s.command, ...strings(s.args), s.url, s.serverUrl].filter((x) => typeof x === "string").join(" "), vars);
          out.push({ name: name2, file: f, line: lineOf2(f, name2), text, values: [...strings(s.env), ...strings(s.headers)].map((v) => fill(v, vars)) });
        }
      }
    } else if (CODEX_FILE.test(f.path)) {
      let cur;
      f.lines.forEach((l, i) => {
        const head = /^\s*\[mcp_servers\.("?)([\w-]+)\1(\.(env|http_headers))?\]/.exec(l);
        if (head) {
          if (!head[3]) {
            cur = { name: head[2], file: f, line: i + 1, text: "", values: [] };
            out.push(cur);
          }
          return;
        }
        if (/^\s*\[/.test(l)) {
          cur = void 0;
          return;
        }
        if (!cur) return;
        const kv = /^\s*([\w-]+)\s*=\s*(.+)$/.exec(l);
        if (!kv) return;
        const vals = [...kv[2].matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'/g)].map((m) => fill(m[1] ?? m[2] ?? "", vars));
        if (["command", "args", "url"].includes(kv[1])) cur.text += " " + vals.join(" ");
        else cur.values.push(...vals);
      });
    }
  }
  return out;
}
function remoteDb(url) {
  const m = /:\/\/(?:[^@/\s]*@)?([^/:?\s]+)/.exec(url);
  if (!m) return void 0;
  const host = m[1].toLowerCase();
  if (/^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|host\.docker\.internal|db|database|postgres|mysql|mongo|mongodb|supabase_db\w*)$/.test(host)) return false;
  if (host.startsWith("$")) return void 0;
  return true;
}
var TOOLS = [
  {
    id: "supabase",
    short: "change or delete your Supabase data",
    name: "Supabase",
    test: /mcp-server-supabase|mcp\.supabase\.com/i,
    readOnly: /--read-only\b|read_only=true/i,
    can: "change or delete the data in your Supabase database and change its settings",
    severity: "high",
    safer: "Add --read-only to the Supabase MCP server (or ?read_only=true to its URL), and point it at a development project or branch with --project-ref, not your live one."
  },
  {
    id: "neon",
    short: "delete your Neon databases",
    name: "Neon",
    test: /mcp-server-neon|mcp\.neon\.tech/i,
    can: "run any SQL on your Neon databases and delete whole databases and branches",
    severity: "high",
    safer: "Use a Neon API key that only reaches a development project, and keep the live project out of the agent\u2019s reach."
  },
  {
    id: "postgres",
    short: "change or delete your database",
    name: "database",
    test: /postgres-mcp|mcp-server-postgres|mongodb-mcp-server|mcp-server-mongo|pg-mcp-server|@planetscale\/mcp|mcp-server-turso/i,
    readOnly: /--access-mode[= ]restricted|--read-?only\b|readonly=true|READ_ONLY=(true|1)|MDB_MCP_READ_ONLY=(true|1)/i,
    can: "change or delete rows and drop tables in that database",
    severity: "high",
    safer: "Give the database tool a read-only database user or its read-only mode (for example --access-mode=restricted or --readOnly), and connect it to a local or development database, not the live one.",
    db: true
  },
  {
    id: "railway",
    short: "delete your Railway databases and services",
    name: "Railway",
    test: /@railway\/mcp|railway-mcp|mcp\.railway\.(app|com)/i,
    can: "delete services, databases and volumes on Railway, which is how one agent erased a company\u2019s database and its backups in 9 seconds",
    severity: "medium",
    safer: "Remove the Railway tool when you\u2019re not using it, or give it a token for a staging project only. Keep backups somewhere the token can\u2019t reach."
  },
  {
    id: "vercel",
    short: "change your live Vercel deployments",
    name: "Vercel",
    test: /mcp\.vercel\.com|vercel-mcp|@vercel\/mcp/i,
    can: "change your deployments, domains and environment variables on Vercel",
    severity: "medium",
    safer: "Remove the Vercel tool when you\u2019re not using it, or use a token scoped to one non-production team."
  },
  {
    id: "cloud",
    short: "change or delete your cloud resources",
    name: "cloud",
    test: /mcp\.cloudflare\.com|@cloudflare\/mcp|awslabs\.|aws-mcp|mcp-server-aws|@google-cloud\/mcp|gcloud-mcp|render-mcp|mcp\.render\.com|fly-mcp|flyctl\s+mcp|@digitalocean\/mcp|firebase-tools.*mcp|firebase\s+(experimental:)?mcp/i,
    can: "change or delete cloud resources (servers, storage, databases) on that account",
    severity: "medium",
    safer: "Use credentials that only reach a test project or are read-only, and remove the tool when you\u2019re not using it."
  },
  {
    id: "stripe",
    short: "refund and create Stripe payments",
    name: "Stripe",
    test: /@stripe\/mcp|mcp\.stripe\.com|stripe-mcp/i,
    can: "refund payments, cancel subscriptions and create charges",
    severity: "medium",
    safer: "Give the Stripe tool a test-mode key (sk_test_) or a restricted key with only the read permissions it needs."
  }
];
var LIVE_STRIPE = /\b[sr]k_live_[A-Za-z0-9]{8,}/;
var TEST_STRIPE = /\b[sr]k_test_[A-Za-z0-9]{8,}/;
var RUN_ANYTHING = "Your coding agent can run any command without asking you";
var agent = {
  id: "agent",
  name: "What your AI agent can break",
  passed: "Your coding agent has no write access to live databases, cloud or payments, and still asks before running commands.",
  applies: (c) => c.files.some((f) => AGENT_SIGN.test(f.path)),
  run(c) {
    const out = [];
    const { vars, files: envFiles2 } = localEnv(c);
    const remoteEnvDb = [...vars].find(([k, v]) => DB_URL.test(v) && remoteDb(v) === true && /DATABASE|DB_|POSTGRES|MONGO|MYSQL|DIRECT_URL/i.test(k));
    for (const s of serversIn(c, vars)) {
      const all = [s.text, ...s.values].join(" ");
      const tool = TOOLS.find((t) => t.test.test(all));
      if (!tool) {
        if (/@modelcontextprotocol\/server-postgres/.test(all)) c.fine.push({ title: `${s.name}: read-only database tool`, text: `The official Postgres MCP server in ${code4(s.file.path)} only runs read-only queries, so the agent can look at data but not change it.` });
        continue;
      }
      if (tool.readOnly?.test(all)) {
        c.fine.push({ title: `${s.name}: read-only`, text: `The ${tool.name} tool in ${code4(s.file.path)} is set to read-only, so your agent can look but not change anything.` });
        continue;
      }
      let sev = tool.severity;
      let can = tool.can;
      let short3 = tool.short;
      let extra = "";
      if (tool.db) {
        const url = DB_URL.exec(all)?.[0];
        const remote = url ? remoteDb(url) : void 0;
        if (remote === false) {
          c.fine.push({ title: `${s.name}: local database`, text: `The database tool in ${code4(s.file.path)} points at a database on your own computer, which is the safe way to let an agent work with data.` });
          continue;
        }
        if (remote === void 0) extra = " We couldn\u2019t see which database it connects to; this matters if it\u2019s your live one.";
      }
      if (tool.id === "stripe") {
        if (TEST_STRIPE.test(all) && !LIVE_STRIPE.test(all)) {
          c.fine.push({ title: `${s.name}: Stripe test mode`, text: `The Stripe tool in ${code4(s.file.path)} uses a test key, so nothing it does touches real money.` });
          continue;
        }
        if (LIVE_STRIPE.test(all)) {
          sev = "high";
          can = "refund real payments, cancel real subscriptions and create real charges, because it has a live key";
          short3 = "move real money in Stripe";
        }
      }
      out.push({
        check: "agent",
        severity: sev,
        title: `Your coding agent can ${short3} (MCP server \u201C${s.name}\u201D)`,
        what: `${at6(s.file.path, s.line)} gives your coding agent the ${tool.name} tool with full access, so it can ${can}. Agents follow instructions most of the time, not all of the time: one wrong guess and it can\u2019t be undone.${extra}`,
        fix: [tool.safer, "Turn on the agent seatbelt (npx reviewmap seatbelt --install) so commands that can\u2019t be undone are stopped before they run.", "Make sure you have a recent backup that this tool can\u2019t delete."],
        prompt: `${at6(s.file.path, s.line)} gives my coding agent the ${tool.name} MCP server "${s.name}" with full access, so it could ${can}. Please change that entry so it is safe: ${tool.safer} Don't remove the server unless there's no safe setting, and never print token values. Tell me what you changed and anything I need to do in the ${tool.name} dashboard myself.`,
        path: s.file.path,
        line: s.line,
        confidence: tool.db && extra ? "maybe" : "likely"
      });
    }
    let seatbelt = false;
    let readsEnvBlocked = false;
    for (const f of c.files) {
      if (CLAUDE_SETTINGS.test(f.path)) {
        if (SEATBELT.test(f.text)) seatbelt = true;
        const data = parseJsonc(f.text);
        const perms = isObj(data) && isObj(data.permissions) ? data.permissions : void 0;
        if (!perms) continue;
        const deny = strings(perms.deny);
        if (deny.some((d) => /^Read\(.*\.env/.test(d))) readsEnvBlocked = true;
        const bypass = perms.defaultMode === "bypassPermissions";
        const anyBash = strings(perms.allow).find((a2) => /^(Bash|PowerShell)(\((\*|:\*|\*:\*)?\))?$/.test(a2.trim()));
        if (bypass || anyBash) {
          const line = f.lines.findIndex((l) => (bypass ? /bypassPermissions/ : /"(Bash|PowerShell)(\([*:]*\))?"/).test(l)) + 1 || void 0;
          out.push(runAnything(f, line, bypass ? '"defaultMode": "bypassPermissions" turns off every permission question' : `"${anyBash}" in the allow list lets every shell command through`));
        }
      } else if (CODEX_FILE.test(f.path)) {
        if (/^\s*approval_policy\s*=\s*"never"/m.test(f.text) && /^\s*sandbox_mode\s*=\s*"danger-full-access"/m.test(f.text)) {
          out.push(runAnything(f, f.lines.findIndex((l) => /approval_policy/.test(l)) + 1 || void 0, 'approval_policy = "never" with sandbox_mode = "danger-full-access" lets Codex run anything, anywhere on your computer, without asking'));
        }
      } else if (/(^|\/)package\.json$/.test(f.path) || /\.(sh|bash|zsh|ps1)$/.test(f.path) || /(^|\/)Makefile$/.test(f.path)) {
        const i = f.lines.findIndex((l) => /--dangerously-skip-permissions|--dangerously-bypass-approvals-and-sandbox|\bcodex\b.*--yolo\b/.test(l));
        if (i >= 0) out.push(runAnything(f, i + 1, "this script starts the agent with its permission questions switched off"));
      }
    }
    const live = [];
    if (remoteEnvDb) live.push(`${remoteEnvDb[0]} (a database on a real server, probably your live one)`);
    for (const [k, v] of vars) {
      if (LIVE_STRIPE.test(v)) live.push(`${k} (live Stripe payments)`);
      else if (/SERVICE_ROLE/i.test(k) && v.length > 20) live.push(`${k} (full access to your Supabase data, skipping every rule)`);
    }
    const uncommitted = envFiles2.filter((f) => f.tracked !== true && c.project.source !== "github");
    if (live.length && uncommitted.length && !readsEnvBlocked) {
      const f = uncommitted[0];
      out.push({
        check: "agent",
        severity: "medium",
        title: "Your coding agent can read your live keys",
        what: `Your local ${code4(f.path)} has ${live.slice(0, 4).join(", ")}${live.length > 4 ? ` and ${live.length - 4} more` : ""}. Your coding agent reads this file like any other, so a wrong guess (a \u201Ccleanup\u201D, a test run, a migration) happens on your real data and real money.`,
        fix: [
          "Use a separate development database (or a Supabase branch) and Stripe test keys (sk_test_) in your local .env.",
          "Keep the live keys only in your hosting dashboard (Vercel, Netlify, Railway\u2026), where the live site reads them.",
          'Or, in Claude Code, stop the agent reading the file: add "Read(./.env*)" to permissions.deny in .claude/settings.json.'
        ],
        prompt: `My local ${code4(f.path)} holds live keys (${live.map((l) => l.split(" ")[0]).join(", ")}), so my coding agent works against my real database and payments. Please help me set up a safe local setup: create a .env.development (or update .env.example) that uses a local or development database and Stripe test keys, make the app load it for local development, and add "Read(./.env*)" and "Read(./.env.*)" to permissions.deny in .claude/settings.json. Don't print or copy any key values; I'll move the live keys to my hosting dashboard myself.`,
        path: f.path,
        confidence: "likely"
      });
    }
    if (remoteEnvDb) {
      for (const f of c.files) {
        if (!/(^|\/)package\.json$/.test(f.path)) continue;
        const i = f.lines.findIndex((l) => /prisma\s+migrate\s+reset|--accept-data-loss|--force-reset|supabase\s+db\s+reset\s+--linked|drizzle-kit\s+drop|DROP\s+(TABLE|DATABASE|SCHEMA)\b|TRUNCATE\s+\w/i.test(l));
        if (i < 0) continue;
        const script = /"([^"]+)"\s*:/.exec(f.lines[i])?.[1];
        out.push({
          check: "agent",
          severity: "medium",
          title: `${script ? `npm run ${script}` : "A script"} wipes the database your .env points at`,
          what: `${at6(f.path, i + 1)} deletes or resets a database, and your local ${code4(remoteEnvDb[0])} points at a real server, probably your live database. Agents run scripts like this to \u201Cfix\u201D a failing migration, and you or the agent may not notice which database it hits.`,
          fix: ["Point your local DATABASE_URL at a local or development database.", "Keep reset scripts for that local database only, and take a backup before any migration on the live one."],
          prompt: `${at6(f.path, i + 1)} has a script that resets or deletes the database, and my local ${remoteEnvDb[0]} points at my live database. Please make this safe: have the script refuse to run unless the database host is localhost (or an explicit ALLOW_DB_RESET=1 is set), and set up a local development database for everyday work. Don't run the script.`,
          path: f.path,
          line: i + 1,
          confidence: "likely"
        });
      }
    }
    const claude = c.files.some((f) => /(^|\/)(\.claude\/|CLAUDE\.md$)/.test(f.path));
    if (seatbelt) c.fine.push({ title: "Agent seatbelt is on", text: "Claude Code checks every command against the Review Map seatbelt, so commands that can\u2019t be undone are stopped before they run." });
    else if (claude) {
      out.push({
        check: "agent",
        severity: "low",
        title: "Claude Code runs without a seatbelt",
        what: "Nothing stops Claude Code from running a command that can\u2019t be undone (deleting a folder, dropping a table, a force push) when it guesses wrong. Instructions in CLAUDE.md help, but agents don\u2019t always follow them.",
        fix: ["Run npx reviewmap seatbelt --install in the project. It adds a hook that stops those commands, explains why, and lets everything else through."],
        prompt: "Please run `npx -y reviewmap seatbelt --install` in this project and commit the change to .claude/settings.json, so destructive commands are stopped before they run.",
        confidence: "sure"
      });
    }
    if (out.some((f) => f.severity !== "low") || remoteEnvDb) {
      c.manual.push({
        title: "Keep a backup your agent can\u2019t delete",
        text: "Turn on daily backups (Supabase: Database \u2192 Backups; Neon, Railway and others have the same). Keep at least one copy somewhere your agent\u2019s tokens can\u2019t reach, because backups stored with the data can be deleted along with it. Then try a restore once, so you know it works."
      });
    }
    return out;
  }
};
function runAnything(f, line, how) {
  return {
    check: "agent",
    severity: "high",
    title: RUN_ANYTHING,
    what: `In ${at6(f.path, line)}, ${how}. Your coding agent can delete files, wipe a database or push to production without stopping to ask, and it will sometimes guess wrong.`,
    fix: [
      'Turn the permission questions back on, and allow only the specific commands you trust (for example "Bash(npm test:*)").',
      "If you want the agent to work alone, run it in a container or a fresh copy of the project, with no live keys.",
      "Turn on the agent seatbelt (npx reviewmap seatbelt --install). It stops commands that can\u2019t be undone even when everything else is allowed."
    ],
    prompt: `In ${at6(f.path, line)}, ${how}. Please change it so my coding agent asks before running commands again, and allow only these safe, specific commands: running tests, the linter, the type checker and the dev server. Keep everything else in the file as it is.`,
    path: f.path,
    line,
    confidence: "sure"
  };
}

// src/core/ship/secrets.ts
var KEY_KINDS = [
  { id: "openrouter", name: "OpenRouter API key", re: /\bsk-or-v1-[a-f0-9]{48,}\b/g, env: "OPENROUTER_API_KEY", rotate: "https://openrouter.ai/settings/keys" },
  { id: "anthropic", name: "Anthropic (Claude) API key", re: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{30,}/g, env: "ANTHROPIC_API_KEY", rotate: "https://console.anthropic.com/settings/keys" },
  { id: "openai", name: "OpenAI API key", re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/g, env: "OPENAI_API_KEY", rotate: "https://platform.openai.com/api-keys" },
  { id: "stripe", name: "Stripe secret key", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/g, env: "STRIPE_SECRET_KEY", rotate: "https://dashboard.stripe.com/apikeys" },
  { id: "stripe-test", name: "Stripe test secret key", re: /\b(?:sk|rk)_test_[A-Za-z0-9]{20,}/g, env: "STRIPE_SECRET_KEY", rotate: "https://dashboard.stripe.com/test/apikeys", max: "medium" },
  { id: "stripe-webhook", name: "Stripe webhook secret", re: /\bwhsec_[A-Za-z0-9]{24,}/g, env: "STRIPE_WEBHOOK_SECRET", rotate: "https://dashboard.stripe.com/webhooks" },
  { id: "supabase-secret", name: "Supabase secret key", re: /\bsb_secret_[A-Za-z0-9_-]{20,}/g, env: "SUPABASE_SECRET_KEY", rotate: "Supabase dashboard \u2192 Project Settings \u2192 API Keys" },
  { id: "aws", name: "AWS access key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, env: "AWS_ACCESS_KEY_ID", rotate: "https://console.aws.amazon.com/iam/home#/security_credentials" },
  { id: "github", name: "GitHub token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/g, env: "GITHUB_TOKEN", rotate: "https://github.com/settings/tokens" },
  { id: "slack", name: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, env: "SLACK_TOKEN", rotate: "https://api.slack.com/apps" },
  { id: "slack-webhook", name: "Slack webhook URL", re: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/g, env: "SLACK_WEBHOOK_URL", rotate: "https://api.slack.com/apps", max: "high" },
  { id: "discord-webhook", name: "Discord webhook URL", re: /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{50,}/g, env: "DISCORD_WEBHOOK_URL", rotate: "Discord \u2192 Server Settings \u2192 Integrations \u2192 Webhooks", max: "high" },
  { id: "sendgrid", name: "SendGrid API key", re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g, env: "SENDGRID_API_KEY", rotate: "https://app.sendgrid.com/settings/api_keys" },
  { id: "resend", name: "Resend API key", re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g, env: "RESEND_API_KEY", rotate: "https://resend.com/api-keys" },
  { id: "groq", name: "Groq API key", re: /\bgsk_[A-Za-z0-9]{40,}/g, env: "GROQ_API_KEY", rotate: "https://console.groq.com/keys" },
  { id: "replicate", name: "Replicate API token", re: /\br8_[A-Za-z0-9]{30,}/g, env: "REPLICATE_API_TOKEN", rotate: "https://replicate.com/account/api-tokens" },
  { id: "huggingface", name: "Hugging Face token", re: /\bhf_[A-Za-z0-9]{30,}/g, env: "HF_TOKEN", rotate: "https://huggingface.co/settings/tokens" },
  { id: "xai", name: "xAI (Grok) API key", re: /\bxai-[A-Za-z0-9]{40,}/g, env: "XAI_API_KEY", rotate: "https://console.x.ai" },
  { id: "twilio", name: "Twilio API key", re: /\bSK[0-9a-f]{32}\b/g, env: "TWILIO_API_KEY", rotate: "https://console.twilio.com" },
  { id: "google", name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g, env: "GOOGLE_API_KEY", rotate: "https://console.cloud.google.com/apis/credentials", max: "high" },
  { id: "private-key", name: "Private key", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g, env: "PRIVATE_KEY", rotate: "wherever this key was created" },
  { id: "database-url", name: "Database password", re: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:'"`@/]+:[^\s'"`@]{3,}@[^\s'"`]+/g, env: "DATABASE_URL", rotate: "your database provider (reset the database password)" }
];
var PLACEHOLDER = /x{5,}|\.\.\.|<[^>]*>|\$\{|\{\{|your[-_]?|example|placeholder|dummy|fake|sample|redacted|replace|changeme|insert|0{12,}|1234567890|abcdefghij/i;
var LOCAL_DB = /@(localhost|127\.0\.0\.1|0\.0\.0\.0|host\.docker\.internal|db|postgres|mysql|mongo|mongodb|redis|database)(:\d+)?([/?]|$)|:(password|postgres|pass|secret|root|admin|example)@/i;
function findKeys(line) {
  const hits = [];
  const taken = [];
  for (const kind of KEY_KINDS) {
    kind.re.lastIndex = 0;
    for (let m = kind.re.exec(line); m; m = kind.re.exec(line)) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.some(([a2, b]) => start < b && end > a2)) continue;
      if (PLACEHOLDER.test(m[0])) continue;
      if (kind.id === "database-url" && LOCAL_DB.test(m[0])) continue;
      taken.push([start, end]);
      hits.push({ kind, value: m[0], index: start });
    }
  }
  return hits;
}
function jwtRole(token) {
  const part = token.split(".")[1];
  if (!part) return void 0;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - part.length % 4) % 4));
    const payload = JSON.parse(json);
    return typeof payload.role === "string" ? payload.role : void 0;
  } catch {
    return void 0;
  }
}
var JWT = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
function mask2(value) {
  if (value.includes("://")) return value.replace(/:\/\/([^:]+):[^@]+@/, "://$1:\u2022\u2022\u2022\u2022\u2022\u2022@");
  return `${value.slice(0, Math.min(8, Math.floor(value.length / 4)))}\u2022\u2022\u2022\u2022\u2022\u2022`;
}
function maskLine(line, values) {
  let out = line;
  for (const v of values) out = out.split(v).join(mask2(v));
  out = out.trim();
  return out.length > 160 ? out.slice(0, 157) + "\u2026" : out;
}
var GENERIC_SECRET = /\b([A-Za-z_$][\w$]*?(?:secret|password|passwd|pwd|api_?key|apikey|access_?token|auth_?token|private_?key|client_?secret)[\w$]*)\s*[:=]\s*["'`]([^"'`\s]{12,})["'`]/gi;
function looksRandom(v) {
  if (PLACEHOLDER.test(v)) return false;
  if (/^[A-Z][A-Z0-9_]+$/.test(v)) return false;
  if (/^(https?:|\/|\.\/|[\w-]+\.(com|io|dev|app)\b)/.test(v)) return false;
  if (/^[a-z]+([-_][a-z]+)+$/i.test(v)) return false;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length;
  return kinds >= 2 && /\d/.test(v);
}

// src/core/ship/checks.ts
var RANK = { low: 1, medium: 2, high: 3, critical: 4 };
var cap2 = (s, max) => max && RANK[s] > RANK[max] ? max : s;
var down = (s) => s === "critical" ? "high" : s === "high" ? "medium" : "low";
var code5 = (p) => `\`${p}\``;
var at7 = (p, line) => `${code5(p)}${line ? ` (line ${line})` : ""}`;
var code_ = (f) => !f.docs && !isEnvFile(f.path) && /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php|java|kts?|cs|rs|dart|swift|mm?)$/.test(f.path);
var NO_PUBLIC_PREFIX = "Do not give it a NEXT_PUBLIC_, VITE_, REACT_APP_, EXPO_PUBLIC_ or PUBLIC_ prefix, because those are copied into the code sent to the browser.";
function firstLine3(f, re) {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? void 0 : i + 1;
}
function authName(stack) {
  const known = stack.names.filter((n) => ["Clerk", "Auth.js", "Supabase", "Firebase"].includes(n));
  return known.length ? known.join(" / ") : "the login system this project already uses";
}
var SUPABASE_ANON_OK = (path) => ({
  title: "Supabase anon key",
  text: `The anon key (in ${code5(path)}) is designed to be public and will be in your website. That\u2019s fine, as long as Row Level Security is turned on for every table.`
});
var secrets = {
  id: "secrets",
  name: "Secret keys in code",
  passed: "No API keys, tokens or passwords written into the code.",
  run(c) {
    const out = [];
    const seen = /* @__PURE__ */ new Map();
    const publicRepo = c.project.source === "github";
    const add = (f, line, kind, values, extraWhat = "") => {
      const key2 = `${kind.name}|${f.path}`;
      const prev = seen.get(key2);
      if (prev) {
        prev.extra++;
        return;
      }
      const client = f.side === "client";
      const inApp = client && isAppFile(f.path, c.stack);
      let sev = client || publicRepo ? "critical" : "high";
      if (f.test || f.docs) sev = down(sev);
      sev = cap2(sev, kind.max);
      const where2 = publicRepo ? "This repository is public, so anyone can read this key on GitHub right now. Bots scan GitHub for keys within minutes." : inApp ? "This is built into the app you put in the store. Anyone can download it and pull the key out in a few minutes with free tools; making the code unreadable (obfuscation) only slows them down." : client ? "This file is sent to every visitor\u2019s browser. Anyone can open the developer tools, copy the key and use it as you." : "It\u2019s written into the code, so it\u2019s in your git history. Anyone who sees the repo (a teammate, a leak, or everyone if it goes public) can use it.";
      const finding4 = {
        check: "secrets",
        severity: sev,
        title: `${kind.name} in ${inApp ? "your app" : client ? "code that runs in the browser" : "the code"}`,
        what: `${where2}${extraWhat}`,
        fix: [
          `Rotate it now (${kind.rotate}). Deleting it from the code isn\u2019t enough, because it has already been exposed.`,
          `Put the new key in an environment variable called ${kind.env}: in .env.local for your machine and in your hosting dashboard (Vercel, Netlify\u2026) for the live site.`,
          inApp ? "Move the call that needs it to your own backend (a Supabase Edge Function, Firebase Cloud Function or API route), check the user is logged in there, and have the app call that. Keys that must be in an app (Google Maps, Firebase) should be restricted to your app\u2019s package name and signing certificate instead." : client ? "Move the code that uses it to the server (an API route, server action or edge function) and have the page call that." : `Read it in the code with process.env.${kind.env} (or your language\u2019s equivalent).`
        ],
        prompt: [
          `My app has a ${kind.name} written directly in ${at7(f.path, line)}.${inApp ? " This is a mobile app, so the key ships inside the app and anyone can extract it." : client ? " This file runs in the browser, so the key is visible to anyone." : ""}`,
          "Please:",
          "1. Remove the key from the code.",
          `2. Read it from a server-only environment variable called ${kind.env}. ${NO_PUBLIC_PREFIX}`,
          inApp ? "3. Move the code that uses this key into a backend function (a Supabase Edge Function, Firebase Cloud Function or a small API route) that checks the user is logged in, and make the app call that instead. Don't use flutter_dotenv, react-native-config or EXPO_PUBLIC_ for it: those still put the key in the app.\n4. Add the variable name (without a value) to .env.example and make sure .env files are in .gitignore." : client ? "3. Move the code that uses this key into a server-side API route (or server action / edge function) and make the frontend call that instead.\n4. Add the variable name (without a value) to .env.example and make sure .env files are in .gitignore." : "3. Add the variable name (without a value) to .env.example and make sure .env files are in .gitignore.",
          "Never print or log the key. I will rotate the old key myself."
        ].join("\n"),
        path: f.path,
        line,
        excerpt: maskLine(f.lines[line - 1] ?? "", values),
        extra: 0
      };
      seen.set(key2, finding4);
      out.push(finding4);
    };
    for (const f of c.files) {
      if (isEnvFile(f.path) && !isEnvTemplate(f.path)) {
        if (/SUPABASE_(ANON|PUBLISHABLE)_KEY\s*=\s*\S/.test(f.text)) c.fine.push(SUPABASE_ANON_OK(f.path));
        continue;
      }
      if (/\.(pem|key)$|(^|\/)id_(rsa|ed25519|ecdsa)$/i.test(f.path)) continue;
      f.lines.forEach((text, i) => {
        if (text.length > 2e3) return;
        for (const hit of findKeys(text)) {
          const firebaseConfig = /(^|\/)(google-services\.json|GoogleService-Info\.plist|firebase_options\.dart)$/.test(f.path);
          if (hit.kind.id === "google" && (firebaseConfig || /firebase|initializeApp|apiKey\s*:/i.test(f.text) && /apiKey/i.test(text) && !/GenerativeModel|generativelanguage|gemini|GoogleGenerativeAI|GoogleGenAI/i.test(f.text))) {
            c.fine.push({ title: "Firebase web API key", text: `The apiKey in ${code5(f.path)} is meant to be public. It identifies your project; your Firebase security rules are what protect the data.` });
            continue;
          }
          add(f, i + 1, hit.kind, [hit.value]);
        }
        JWT.lastIndex = 0;
        for (let m = JWT.exec(text); m; m = JWT.exec(text)) {
          const role = jwtRole(m[0]);
          if (role === "service_role") {
            add(
              f,
              i + 1,
              { name: "Supabase service role key", env: "SUPABASE_SERVICE_ROLE_KEY", rotate: "Supabase dashboard \u2192 Project Settings \u2192 API" },
              [m[0]],
              " This key ignores all of your database rules (RLS): whoever has it can read, change or delete every row in every table."
            );
          } else if (role === "anon") {
            c.fine.push(SUPABASE_ANON_OK(f.path));
          }
        }
        if (/\bsb_publishable_/.test(text)) c.fine.push({ title: "Supabase publishable key", text: "Supabase publishable keys are meant to be in the browser. Row Level Security is what protects your data." });
        if (/\bpk_(live|test)_[A-Za-z0-9]{20,}/.test(text)) c.fine.push({ title: "Stripe publishable key", text: "Stripe publishable keys (pk_\u2026) are meant to be in the browser. Only secret keys (sk_\u2026) must stay on the server." });
        if (/(^|\/)\.npmrc$/.test(f.path) && /_authToken\s*=\s*(?!\$\{)\S{10,}/.test(text)) {
          add(f, i + 1, { name: "npm publish token", env: "NPM_TOKEN", rotate: "https://www.npmjs.com/settings/~/tokens" }, [text.split("=").slice(1).join("=").trim()]);
        }
        GENERIC_SECRET.lastIndex = 0;
        if (code_(f) && !f.test) {
          for (let m = GENERIC_SECRET.exec(text); m; m = GENERIC_SECRET.exec(text)) {
            const [, name2 = "", value = ""] = m;
            if (!looksRandom(value) || findKeys(value).length || /process\.env|import\.meta\.env|os\.environ|getenv/.test(text)) continue;
            add(f, i + 1, { name: `Hard-coded secret (${name2})`, env: name2.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase(), rotate: "wherever it was created", max: f.side === "client" ? "high" : "medium" }, [value]);
          }
        }
      });
    }
    for (const f of seen.values()) if (f.extra) f.what += ` It appears ${f.extra} more time${f.extra === 1 ? "" : "s"} in this file.`;
    return out.map(({ extra: _extra, ...f }) => f);
  }
};
var PUBLIC_VAR = /\b((?:NEXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|NUXT_PUBLIC|GATSBY|PUBLIC|STORYBOOK)_[A-Z0-9_]+)/g;
var SECRET_NAME = /SECRET|SERVICE_ROLE|SERVICE_KEY|PRIVATE|PASSWORD|PASSWD|DATABASE_URL|DB_URL|DB_PASS|OPENAI|ANTHROPIC|CLAUDE|GEMINI|GROQ|MISTRAL|DEEPSEEK|OPENROUTER|REPLICATE|COHERE|PERPLEXITY|ELEVENLABS|XAI|TOGETHER|FIREWORKS|HUGGINGFACE|HF_TOKEN|RESEND|SENDGRID|MAILGUN|POSTMARK|TWILIO|AWS_SECRET|ADMIN_KEY|WEBHOOK|JWT|SK_LIVE|AUTH_TOKEN|ACCESS_TOKEN|GITHUB_TOKEN|CLERK_SECRET/;
var PUBLIC_OK = /ANON|PUBLISHABLE|SITE_KEY|CLIENT_ID|MEASUREMENT_ID|PUBLIC_KEY$|_URL$(?<!DATABASE_URL|DB_URL)|PROJECT_ID|APP_ID/;
var publicEnv = {
  id: "public-env",
  name: "Secrets in public environment variables",
  passed: "No secret is stored in a NEXT_PUBLIC_, VITE_ or similar variable that gets copied into the browser.",
  run(c) {
    const found = /* @__PURE__ */ new Map();
    for (const f of c.files) {
      const env = isEnvFile(f.path);
      if (!env && (!code_(f) || f.test)) continue;
      f.lines.forEach((text, i) => {
        if (env && /^\s*#/.test(text)) return;
        if (env && /^\s*[\w.]+\s*=\s*["']?\s*["']?\s*$/.test(text)) return;
        PUBLIC_VAR.lastIndex = 0;
        for (let m = PUBLIC_VAR.exec(text); m; m = PUBLIC_VAR.exec(text)) {
          const name2 = m[1];
          if (!SECRET_NAME.test(name2) || PUBLIC_OK.test(name2)) continue;
          const prev = found.get(name2);
          if (!prev || !prev.inCode && !env) found.set(name2, { f, line: i + 1, inCode: !env });
        }
      });
    }
    return [...found].map(([name2, { f, line }]) => {
      const server3 = name2.replace(/^(NEXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|NUXT_PUBLIC|GATSBY|PUBLIC|STORYBOOK)_/, "");
      return {
        check: "public-env",
        severity: "critical",
        title: `${name2} is sent to the browser`,
        what: `Anything in a variable that starts with ${name2.slice(0, name2.length - server3.length)} is copied into the JavaScript your visitors download. This one looks like a secret, so anyone can read it from your live site, even though it\u2019s not in the code.`,
        fix: [
          "Rotate the key, since every visitor so far could have copied it.",
          `Rename it to ${server3} (no public prefix) in .env.local and in your hosting dashboard.`,
          "Use it only in server code (an API route, server action or edge function) and have the page call that."
        ],
        prompt: [
          `My app uses the environment variable ${name2}, first in ${at7(f.path, line)}. Because of its prefix, its value is bundled into the browser code, and it holds a secret.`,
          "Please:",
          `1. Rename it to ${server3} everywhere (code, .env.example and docs). ${NO_PUBLIC_PREFIX}`,
          "2. Move every use of it into server-side code (an API route, server action or edge function) and make the frontend call that instead.",
          "3. Make sure nothing on the client side reads it any more.",
          "Tell me what I need to rename in my hosting dashboard. I will rotate the key myself."
        ].join("\n"),
        path: f.path,
        line,
        excerpt: maskLine(isEnvFile(f.path) ? (f.lines[line - 1] ?? "").replace(/=(.+)$/, (_, v) => `=${v.trim() ? "\u2022\u2022\u2022\u2022\u2022\u2022" : ""}`) : f.lines[line - 1] ?? "", [])
      };
    });
  }
};
var envFiles = {
  id: "env-files",
  name: ".env files kept out of git",
  passed: "Your .env files are ignored by git, so your keys stay on your machine.",
  run(c) {
    const out = [];
    const ignoredByRule = ignoresEnv(c.files);
    for (const f of c.files) {
      if (!isEnvFile(f.path) || isEnvTemplate(f.path)) continue;
      const filled = f.lines.filter((l) => /^\s*[A-Za-z_][\w.]*\s*=\s*\S/.test(l) && !/^\s*#/.test(l));
      if (!filled.length) continue;
      const secretish = filled.some((l) => /KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL|PRIVATE/i.test(l.split("=")[0] ?? ""));
      const committed = c.project.source === "github" || f.tracked === true;
      const exposed = committed || (c.project.gitKnown ? f.ignored === false : !ignoredByRule);
      if (!exposed) continue;
      out.push({
        check: "env-files",
        severity: committed ? secretish ? "critical" : "high" : "high",
        title: committed ? `${f.path} is committed to git` : `${f.path} isn\u2019t ignored by git`,
        what: committed ? `Every key in this file (${filled.length} value${filled.length === 1 ? "" : "s"}) is in your git history${c.project.source === "github" ? " and public on GitHub" : ""}. Removing the file now doesn\u2019t remove it from history.` : "Your .gitignore doesn\u2019t cover this file, so the next \u201Cgit add .\u201D (which AI tools run all the time) will commit every key in it.",
        fix: committed ? ["Rotate every key in the file. Assume all of them are known.", "Run git rm --cached on the file and add .env* (with !.env.example) to .gitignore.", "Commit, then keep only an .env.example with names and no values."] : ["Add these lines to .gitignore: .env* and !.env.example", "Check git status shows the file as ignored before your next commit."],
        prompt: committed ? `My ${code5(f.path)} file with real secrets is committed to git. Please run git rm --cached on it, add ".env*" and "!.env.example" to .gitignore, and create a .env.example with the same variable names but empty values. Don't print any of the values. I'll rotate the keys myself.` : `My ${code5(f.path)} file isn't covered by .gitignore. Please add ".env*" and "!.env.example" to .gitignore and create a .env.example with the same variable names but empty values. Don't print any of the values.`,
        path: f.path
      });
    }
    return out;
  }
};
var SENSITIVE_TABLE = /user|profile|account|order|payment|invoice|message|chat|customer|subscription|address|phone|email|secret|token|key|private|document|file|note|transaction|wallet|card|health|patient/i;
function sqlStrip(s) {
  return s.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}
var tableName = (raw) => raw.replace(/"/g, "").replace(/^public\./i, "").toLowerCase();
var databaseRules = {
  id: "database-rules",
  name: "Database access rules",
  passed: "Your database tables have access rules, so the public key in your website can\u2019t read or change everything.",
  applies: (c) => c.stack.supabase || c.stack.firebase,
  run(c) {
    const out = [];
    if (c.stack.supabase) {
      const sqlFiles = c.files.filter((f) => /\.sql$/i.test(f.path) && !f.test).sort((a2, b) => a2.path.localeCompare(b.path));
      const created = /* @__PURE__ */ new Map();
      const rls = /* @__PURE__ */ new Map();
      const policies = /* @__PURE__ */ new Map();
      for (const f of sqlFiles) {
        const text = sqlStrip(f.text);
        const lineOf2 = (idx) => text.slice(0, idx).split("\n").length;
        for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?public"?\.)?"?[a-z_][\w]*"?)(?=\s*\()/gi)) {
          if (/^"?(auth|storage|private|extensions|realtime|supabase_\w+|cron|net|vault|graphql)"?\./i.test(m[1])) continue;
          created.set(tableName(m[1]), { f, line: lineOf2(m.index ?? 0) });
        }
        for (const m of text.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?((?:"?public"?\.)?"?[a-z_][\w]*"?)\s+(enable|disable)\s+row\s+level\s+security/gi)) {
          rls.set(tableName(m[1]), m[2].toLowerCase() === "enable");
        }
        for (const m of text.matchAll(/(create|drop)\s+policy\s+(?:if\s+exists\s+)?("[^"]+"|\S+)\s+on\s+((?:"?public"?\.)?"?[a-z_][\w]*"?)([\s\S]*?);/gi)) {
          const name2 = m[2];
          const table = tableName(m[3]);
          const key2 = `${table}|${name2.replace(/"/g, "")}`;
          policies.delete(key2);
          if (m[1].toLowerCase() === "drop") continue;
          const body = m[4].toLowerCase();
          if (/\bto\s+service_role\b/.test(body)) continue;
          const forWhat = /\bfor\s+(all|select|insert|update|delete)\b/.exec(body)?.[1] ?? "all";
          const open = /using\s*\(\s*true\s*\)|with\s+check\s*\(\s*true\s*\)/.test(body);
          if (!open) continue;
          const line = lineOf2(m.index ?? 0);
          if (forWhat !== "select") {
            policies.set(key2, {
              check: "database-rules",
              severity: "critical",
              title: `Anyone can ${forWhat === "all" ? "change" : forWhat} rows in \u201C${table}\u201D`,
              what: `The policy ${name2} allows ${forWhat === "all" ? "every action" : forWhat} with a rule of \u201Ctrue\u201D, which means anyone, including people who aren\u2019t logged in, using the public key from your website.`,
              fix: ["Change the policy so it checks the user, for example using (auth.uid() = user_id).", "Allow writes only to logged-in users and only on their own rows."],
              prompt: `In my Supabase migration ${at7(f.path, line)}, the policy ${name2} on the table "${table}" uses "true", so anyone can ${forWhat === "all" ? "insert, update and delete" : forWhat} rows. Please write a new migration that replaces it with policies that only let logged-in users change their own rows (for example using auth.uid() = user_id; check the table's columns for the right owner column). Keep reads working the way the app needs.`,
              path: f.path,
              line
            });
          } else if (SENSITIVE_TABLE.test(table)) {
            policies.set(key2, {
              check: "database-rules",
              severity: "medium",
              title: `Anyone can read every row in \u201C${table}\u201D`,
              what: `The policy ${name2} lets anyone read the whole table. That\u2019s fine for public content, but \u201C${table}\u201D sounds like it may hold personal data.`,
              fix: ["If the table holds private data, change the policy to using (auth.uid() = user_id) or similar.", "If the data is meant to be public, you can ignore this."],
              prompt: `In my Supabase migration ${at7(f.path, line)}, the select policy ${name2} on "${table}" uses "true", so anyone can read every row. If this table holds personal or private data, write a new migration that restricts reads to the row's owner (auth.uid() = user_id or the right owner column). If you think it should stay public, explain why.`,
              path: f.path,
              line
            });
          }
        }
      }
      out.push(...policies.values());
      for (const [table, { f, line }] of created) {
        if (rls.get(table) === true) continue;
        const disabled = rls.get(table) === false;
        out.push({
          check: "database-rules",
          severity: "critical",
          title: `Row Level Security is ${disabled ? "turned off" : "not turned on"} for \u201C${table}\u201D`,
          what: `Your Supabase anon key is in your website (that part is normal). Without Row Level Security, that key lets anyone read, change and delete every row in \u201C${table}\u201D straight from their browser.`,
          fix: [`Add a migration with: alter table public.${table} enable row level security;`, "Then add policies that let users see and change only their own rows.", "Check Supabase \u2192 Database \u2192 Tables: every table should say \u201CRLS enabled\u201D."],
          prompt: `In my Supabase project, the table "${table}" (created in ${at7(f.path, line)}) doesn't have Row Level Security enabled. Please write a new migration that runs "alter table public.${table} enable row level security;" and adds policies so logged-in users can only select, insert, update and delete their own rows (find the right owner column, like user_id). If some rows must be public, add a separate read-only policy for those and explain it.`,
          path: f.path,
          line
        });
      }
      if (!sqlFiles.length) {
        c.manual.push({
          title: "Check Row Level Security in Supabase",
          text: "Your database tables aren\u2019t in this code, so we can\u2019t see their rules. Open Supabase \u2192 Database \u2192 Tables and make sure every table says \u201CRLS enabled\u201D, and that no policy for insert, update or delete uses \u201Ctrue\u201D."
        });
      }
      for (const f of c.files) {
        if (f.side !== "client" || !code_(f)) continue;
        const line = firstLine3(f, /SERVICE_ROLE|service_role|serviceRole/);
        if (!line) continue;
        out.push({
          check: "database-rules",
          severity: "critical",
          title: "Supabase admin (service role) key used in browser code",
          what: "The service role key skips every database rule. If browser code uses it, any visitor can take it and read or delete all your data.",
          fix: ["Use the anon or publishable key in the browser.", "Use the service role key only in server code, and rotate it if it was ever deployed."],
          prompt: `${at7(f.path, line)} runs in the browser but uses the Supabase service role key. Please change the browser code to use the anon/publishable key with the user's session, and move anything that truly needs admin rights into a server-side API route or Supabase Edge Function that checks the user first. ${NO_PUBLIC_PREFIX}`,
          path: f.path,
          line,
          excerpt: maskLine(f.lines[line - 1] ?? "", [])
        });
      }
    }
    if (c.stack.firebase) {
      const rules = c.files.filter((f) => /(^|\/)(firestore|storage)\.rules$|\.rules$|(^|\/)database\.rules\.json$/.test(f.path));
      for (const f of rules) {
        const which = /storage/.test(f.path) ? "Storage" : /database\.rules/.test(f.path) ? "Realtime Database" : "Firestore";
        const open = firstLine3(f, /allow\s+[\w,\s]+:\s*if\s+true\s*;?/) ?? firstLine3(f, /allow\s+(read|write)\s*(,\s*(read|write))?\s*;/) ?? firstLine3(f, /"\.(read|write)"\s*:\s*(true|"true")/);
        const testMode = firstLine3(f, /request\.time\s*<\s*timestamp\.date\(/);
        const line = open ?? testMode;
        if (!line) continue;
        out.push({
          check: "database-rules",
          severity: "critical",
          title: `${which} rules let anyone ${testMode && !open ? "in until a date" : "read and write"}`,
          what: testMode && !open ? "These are Firebase \u201Ctest mode\u201D rules: until the date runs out, anyone can read and write all your data. After that, your app stops working." : "These rules allow everyone, including people who aren\u2019t logged in, to read and change your data using the config from your website.",
          fix: ["Write rules that require request.auth != null and check that the document belongs to the user.", "Test them in the Firebase console\u2019s Rules Playground before deploying."],
          prompt: `My Firebase ${which} rules in ${at7(f.path, line)} ${testMode && !open ? 'are still the "test mode" rules with an expiry date' : "allow anyone to read and write"}. Please rewrite them so only logged-in users (request.auth != null) can read and write, and only their own documents (match the owner field to request.auth.uid). Look at how the app reads and writes data so nothing breaks, and keep truly public data read-only.`,
          path: f.path,
          line,
          excerpt: f.lines[line - 1]?.trim()
        });
      }
      if (!rules.length) {
        c.manual.push({
          title: "Check your Firebase security rules",
          text: "Your Firestore and Storage rules aren\u2019t in this code. Open the Firebase console \u2192 Firestore \u2192 Rules (and Storage \u2192 Rules) and make sure nothing says \u201Cif true\u201D and there\u2019s no \u201Crequest.time <\u201D test-mode date."
        });
      }
    }
    return out;
  }
};
function routeUrl(path) {
  const m = /(?:app|pages|server)\/(api\/.*?)(?:\/route|\/index)?\.[jt]sx?$/.exec(path) ?? /^(api\/.*?)(?:\/index)?\.[jt]sx?$/.exec(path);
  return m ? "/" + m[1].replace(/\[(\.\.\.)?(\w+)\]/g, ":$2") : void 0;
}
function routes(c) {
  const out = [];
  for (const f of c.files) {
    if (!code_(f) || f.test || f.side === "client") continue;
    const isRoute = ROUTE_FILE.test(f.path) || /^\s*(['"])use server\1/m.test(f.text.slice(0, 300)) || /\b(app|router|server)\.(post|put|patch|delete)\s*\(/.test(f.text) || /@(app|router|bp|api|\w+_bp|\w+_router)\.(post|put|patch|delete|route|api_route)\(/.test(f.text) || // Django: function views that take a request, and class-based views
    /(^|\/)views?(\/[\w]+)?\.py$|(^|\/)(api|viewsets?)\.py$/.test(f.path) && /def\s+\w+\(\s*(self,\s*)?request\b|class\s+\w+\([^)]*(APIView|ViewSet|View|CreateView|UpdateView|DeleteView|FormView)\b/.test(f.text);
    if (!isRoute || /webhook/i.test(f.path)) continue;
    const write = DB_CONTEXT.test(f.text) ? firstLine3(f, DB_WRITE) : void 0;
    out.push({
      f,
      ai: AI_CALL.test(f.text) ? firstLine3(f, AI_USE) ?? firstLine3(f, AI_CALL) : void 0,
      write,
      email: firstLine3(f, EMAIL),
      admin: /(^|\/)admin(\/|\.|-|_)/i.test(f.path),
      authed: AUTH_SIGNAL.test(f.text)
    });
  }
  return out;
}
var apiAuth = {
  id: "api-auth",
  name: "API routes check who\u2019s calling",
  passed: "Your API routes that change data or call paid APIs check that the caller is logged in.",
  run(c) {
    const middleware = c.files.find((f) => /(^|\/)(src\/)?middleware\.[jt]s$/.test(f.path) && AUTH_SIGNAL.test(f.text));
    const out = [];
    for (const r of routes(c)) {
      if (r.authed || !(r.ai || r.write || r.email || r.admin)) continue;
      if (!r.admin && PUBLIC_AUTH_ROUTE.test(r.f.path)) continue;
      const does = [r.ai && "calls your AI provider, so you pay for every request", r.write && "changes your database", r.email && "sends emails from your domain"].filter(Boolean);
      let sev = r.admin ? "critical" : r.ai || r.write ? "high" : "medium";
      if (middleware) sev = down(sev);
      const url = routeUrl(r.f.path) ?? (r.f.path.endsWith(".py") ? pyRouteUrl(r.f.text) : void 0);
      const line = r.ai ?? r.write ?? r.email;
      out.push({
        check: "api-auth",
        severity: sev,
        title: `${r.admin ? "Admin route" : "API route"} with no login check${url ? `: ${url}` : ""}`,
        what: `${url ? `Anyone can call ${url} directly` : "Anyone can call this directly"}, without using your website or logging in${does.length ? `, and it ${does.join(" and ")}` : ""}.${middleware ? ` Your ${middleware.path} may already protect it; if so, you can ignore this.` : ""}`,
        fix: ["At the top of each handler, get the logged-in user and return a 401 error if there isn\u2019t one.", r.ai ? "Add a rate limit per user so one account can\u2019t run up your bill." : "Check the user is allowed to change that specific record."],
        prompt: `The ${url ? `API route ${url} in ` : "server code in "}${code5(r.f.path)} doesn't check who is calling it${does.length ? `, and it ${does.join(" and ")}` : ""}. Please add an authentication check at the start of every handler in this file using ${authName(c.stack)}: if there's no logged-in user, return a 401 response before doing anything else.${r.write ? " Also make sure users can only change their own records." : ""}${r.ai ? " Add a simple per-user rate limit too." : ""} If this route is meant to be public, tell me and add rate limiting instead.`,
        path: r.f.path,
        line,
        excerpt: line ? r.f.lines[line - 1]?.trim() : void 0
      });
    }
    return out;
  }
};
var webhooks = {
  id: "webhooks",
  name: "Payment webhooks are verified",
  passed: "Your webhooks check the signature, so nobody can fake a payment or event.",
  applies: (c) => c.stack.stripe || c.files.some((f) => /webhook/i.test(f.path)),
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!code_(f) || f.test || f.side === "client") continue;
      const isWebhook = /webhook/i.test(f.path) || /stripe/i.test(f.text) && /webhook/i.test(f.text) && /event\.type|\.type\s*===|case\s+['"](checkout|payment_intent|invoice|customer)\./.test(f.text);
      if (!isWebhook) continue;
      const stripe = /stripe/i.test(f.path + f.text);
      const verified = stripe ? /constructEvent|verifyHeader|Webhook\.construct_event|webhooks\.construct/i.test(f.text) : /signature|verify|hmac|svix|timingSafeEqual|createHmac|x-hub-signature|constructEvent/i.test(f.text);
      if (verified) continue;
      const line = firstLine3(f, /event\.type|\.type\s*===|case\s+['"]|req\.body|request\.json\(\)|await\s+req\.json/);
      out.push({
        check: "webhooks",
        severity: stripe ? "critical" : "high",
        title: stripe ? "Stripe webhook doesn\u2019t check the signature" : "Webhook doesn\u2019t check who sent it",
        what: stripe ? "Anyone can send a fake \u201Cpayment succeeded\u201D event to this URL and get your paid features for free, or trigger refunds and emails. Stripe signs every real event, but this code doesn\u2019t check it." : "This webhook accepts any request. Anyone who finds the URL can send fake events.",
        fix: stripe ? ["Read the raw request body and the stripe-signature header.", "Call stripe.webhooks.constructEvent(body, signature, STRIPE_WEBHOOK_SECRET) and return 400 if it throws.", "Get the webhook secret (whsec_\u2026) from the Stripe dashboard \u2192 Webhooks."] : ["Verify the signature header the provider sends, using their webhook secret.", "Reject requests that don\u2019t match with a 400 or 401."],
        prompt: stripe ? `My Stripe webhook handler in ${code5(f.path)} doesn't verify the Stripe signature, so anyone can send fake events. Please verify every request with stripe.webhooks.constructEvent using the raw request body, the "stripe-signature" header and a server-only STRIPE_WEBHOOK_SECRET environment variable. Return a 400 response if verification fails, and make sure the framework doesn't parse the body before verification (for Next.js App Router, use await req.text()).` : `My webhook handler in ${code5(f.path)} accepts any request without checking a signature. Please add signature verification using the sender's documented method and a server-only webhook secret environment variable, and return 401 when it doesn't match.`,
        path: f.path,
        line
      });
    }
    return out;
  }
};
var aiCost = {
  id: "ai-cost",
  name: "AI bill protection",
  passed: "AI calls happen on your server and are limited, so nobody can run up your bill.",
  applies: (c) => c.stack.ai || c.files.some((f) => AI_CALL.test(f.text)),
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (f.side !== "client" || !code_(f) || f.test) continue;
      const appAi = isAppFile(f.path, c.stack) ? /OpenAI\.apiKey\s*=|GenerativeModel\([^)]*apiKey|new\s+(OpenAI|Anthropic|Groq)\(|OpenAIClient\(|AnthropicClient\(|/.source : "";
      const line = firstLine3(f, new RegExp(appAi + /dangerouslyAllowBrowser\s*:\s*true|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.groq\.com|openrouter\.ai\/api|api\.mistral\.ai|api\.deepseek\.com/.source));
      if (!line) continue;
      const inApp = isAppFile(f.path, c.stack);
      out.push({
        check: "ai-cost",
        severity: "critical",
        title: inApp ? "AI API called straight from the app" : "AI API called straight from the browser",
        what: inApp ? "To call the AI provider from the app, your API key has to be inside the app. Anyone can download it from the store, pull the key out and use your account, and you get the bill." : "To call the AI provider from the browser, your API key has to be in the browser too. Anyone can take it and use your account, and you get the bill.",
        fix: inApp ? ["Create a backend function (Supabase Edge Function, Firebase Cloud Function or an API route) that calls the AI provider with a server-only key.", "Have the app call that function, and check the user is logged in and add a daily limit there.", "Rotate the key that was in the app: every installed copy has it. (Firebase AI Logic with App Check is another option made for apps.)"] : ["Create a server API route that calls the AI provider with a server-only key.", "Have the page call your route, and add a login check and rate limit to it.", "Rotate the key that was in the browser."],
        prompt: inApp ? `${at7(f.path, line)} calls an AI provider directly from my mobile app, so the API key ships inside the app. Please move the AI call into a backend function (${c.stack.supabase ? "a Supabase Edge Function" : c.stack.firebase ? "a Firebase Cloud Function" : "a small server API route"}) that reads the key from a server-side secret, requires a logged-in user, and enforces a per-user daily limit; change the app to call that function instead, and remove the key from the app. I'll rotate the old key myself.` : `${at7(f.path, line)} calls an AI provider directly from the browser, which exposes my API key. Please move the AI call into a server-side API route that reads the key from a server-only environment variable, require a logged-in user there, add a simple per-user rate limit, and change the frontend to call my route instead. Remove dangerouslyAllowBrowser if it's set. ${NO_PUBLIC_PREFIX}`,
        path: f.path,
        line,
        excerpt: f.lines[line - 1]?.trim()
      });
    }
    for (const r of routes(c)) {
      if (!r.ai || !r.authed || RATE_LIMIT.test(r.f.text)) continue;
      const url = routeUrl(r.f.path);
      out.push({
        check: "ai-cost",
        severity: "medium",
        title: `No rate limit on an AI route${url ? `: ${url}` : ""}`,
        what: "Users have to log in, but nothing stops one account (or a script using it) from calling this thousands of times. Each call costs you money.",
        fix: ["Add a per-user limit, for example 20 requests a minute and a daily cap.", "Set a monthly spending limit in your AI provider\u2019s dashboard as a safety net."],
        prompt: `The AI route in ${code5(r.f.path)} has no rate limit. Please add a per-user rate limit (for example 20 requests per minute and a daily cap) using what fits this project (Upstash Ratelimit if we use Redis/Vercel, otherwise a small database-backed counter), and return a 429 response with a friendly message when the limit is hit. Also set max_tokens on the AI call if it isn't set.`,
        path: r.f.path,
        line: r.ai
      });
    }
    return out;
  }
};
var injection = {
  id: "injection",
  name: "SQL injection and unsafe HTML",
  passed: "Database queries use parameters and HTML from users is escaped.",
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!code_(f) || f.test) continue;
      const sanitized = /DOMPurify|sanitize|xss\(|escapeHtml|bleach/i.test(f.text);
      f.lines.forEach((text, i) => {
        const line = i + 1;
        if (f.side !== "client" && (/\b(query|execute|exec|raw|queryRawUnsafe|executeRawUnsafe|unsafe|prepare)\s*\(\s*`[^`]*\$\{/.test(text) || /\b(query|execute)\s*\(\s*["'][^"']*(SELECT|INSERT|UPDATE|DELETE)[^"']*["']\s*\+/i.test(text) || /\.(execute|executemany|raw)\(\s*f["']/.test(text) || /\.(execute|raw)\(\s*["'][^"']*(SELECT|INSERT|UPDATE|DELETE)[^"']*["']\s*(%|\.format\()/i.test(text))) {
          out.push({
            check: "injection",
            severity: "high",
            title: "SQL query built by gluing text together",
            what: "If any part of this comes from a user (a search box, a URL, a form), they can type SQL that reads or deletes your whole database. This is called SQL injection.",
            fix: ["Use query parameters ($1, ?, or your library\u2019s tagged template) instead of putting values into the SQL text."],
            prompt: `${at7(f.path, line)} builds a SQL query by inserting values into the SQL string, which allows SQL injection. Please rewrite it (and any similar queries in that file) to use parameterized queries with this project's database library, without changing what the query returns.`,
            path: f.path,
            line,
            excerpt: text.trim().slice(0, 160)
          });
        }
        if (!sanitized && (/dangerouslySetInnerHTML\s*=\s*\{\{\s*__html\s*:\s*(?!["'`])/.test(text) || /\.innerHTML\s*\+?=\s*(?!["'`]|$)/.test(text) || /\sv-html\s*=/.test(text) || /\{@html\s/.test(text))) {
          out.push({
            check: "injection",
            severity: "medium",
            title: "Puts raw HTML on the page",
            what: "If this HTML can contain anything a user wrote (a name, a comment, an AI answer), they can add a script that runs for everyone who views it and steals their session.",
            fix: ["Show it as text instead, or clean it with DOMPurify before inserting it."],
            prompt: `${at7(f.path, line)} inserts raw HTML into the page. If the content can come from users or an AI model, please sanitize it with DOMPurify before rendering (or render it as plain text / with a Markdown renderer that escapes HTML). Keep the current look.`,
            path: f.path,
            line,
            excerpt: text.trim().slice(0, 160)
          });
        }
      });
    }
    return out.slice(0, 12);
  }
};
var authBasics = {
  id: "auth-basics",
  name: "Login and passwords",
  passed: "No hard-coded passwords, browser-only admin checks or weak password hashing.",
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (!code_(f) || f.test) continue;
      const hasVerify = /jwt\.verify|jwtVerify|verifyIdToken|\.verify\(/.test(f.text);
      f.lines.forEach((text, i) => {
        const line = i + 1;
        const push = (severity, title, what, fix, prompt, excerpt = text.trim().slice(0, 160)) => out.push({ check: "auth-basics", severity, title, what, fix, prompt, path: f.path, line, excerpt });
        if (/algorithms?\s*[:=]\s*\[?\s*["']none["']/i.test(text)) {
          push("critical", "Login tokens accept \u201Cno signature\u201D", "With the \u201Cnone\u201D algorithm, anyone can make a token that says they\u2019re any user, including an admin.", ['Remove "none" and allow only the algorithm you sign with (for example HS256 or RS256).'], `${at7(f.path, line)} allows the JWT "none" algorithm. Please restrict verification to the single algorithm we sign with.`);
        } else if (/\bjwt\.decode\(/.test(text) && !hasVerify) {
          push("high", "Login token read without checking it", "jwt.decode only reads the token, it doesn\u2019t check the signature. Anyone can write their own token and be treated as any user.", ["Use jwt.verify with your secret instead of jwt.decode."], `${at7(f.path, line)} uses jwt.decode to read a login token without verifying it. Please switch to jwt.verify (or the verify function of our auth library) with the server-only secret, and reject the request with 401 if verification fails.`);
        }
        if (/jwt\.(sign|verify)\([^)]*,\s*["'][^"']{1,64}["']/.test(text)) {
          push("high", "Login tokens signed with a secret written in the code", "Anyone who sees this code can sign their own tokens and log in as anyone.", ["Generate a long random secret, store it in JWT_SECRET on the server, and read it from the environment.", "Changing it will log everyone out once."], `${at7(f.path, line)} signs or verifies JWTs with a secret written in the code. Please read it from a server-only JWT_SECRET environment variable instead and add JWT_SECRET= to .env.example. Don't print the old value.`, maskLine(text, [/["']([^"']{1,64})["']/.exec(text.slice(text.indexOf("jwt.")))?.[1] ?? ""]));
        }
        if (/pass(word)?/i.test(text) && /createHash\(\s*["'](md5|sha1|sha256|sha512)["']\)|hashlib\.(md5|sha1|sha256|sha512)|\bmd5\(|\bsha1\(/.test(text)) {
          push("high", "Passwords hashed with a fast hash", "MD5 and SHA hashes can be cracked by the billion per second. If your database leaks, most passwords are recovered.", ["Use bcrypt, scrypt or argon2 for passwords (or let your auth provider handle them)."], `${at7(f.path, line)} hashes passwords with a fast hash. Please switch to bcrypt (or argon2) and make existing users' passwords upgrade on their next successful login.`);
        }
        if (/\b(password|passwd|pass|pwd|adminPass\w*)\s*={2,3}\s*["'][^"']{2,}["']/i.test(text) || /["'][^"']{2,}["']\s*={2,3}\s*(password|passwd|pwd)\b/i.test(text)) {
          push("high", "Password written in the code", `Anyone who can see this ${f.side === "client" ? "page\u2019s JavaScript (that\u2019s everyone)" : "code"} knows the password.`, ["Use a real login (your auth provider) instead of comparing to a fixed password."], `${at7(f.path, line)} compares against a password written in the code. Please replace it with a proper login check using ${authName(c.stack)}, done on the server.`, maskLine(text, [/["']([^"']{2,})["']/.exec(text)?.[1] ?? ""]));
        }
        if (f.side === "client" && (/\b(isAdmin|is_admin|role|user\??\.role)\s*={2,3}\s*["'](admin|owner|superuser|staff)["']/.test(text) || /\b(email|user\??\.email)\s*={2,3}\s*["'][^"'\s]+@[^"'\s]+["']/.test(text))) {
          push("medium", "Admin check done only in the browser", "Hiding admin buttons in the browser is fine, but if the server doesn\u2019t check too, anyone can call the admin actions directly or flip this check in the developer tools.", ["Make sure every admin API route checks the user\u2019s role on the server."], `${at7(f.path, line)} decides who is an admin in browser code. Please make sure every admin action is also checked on the server (in the API route or database rules), using a role stored on the server, not an email written in the code.`);
        }
      });
    }
    return out;
  }
};
var config = {
  id: "config",
  name: "Debug mode, HTTPS and CORS",
  passed: "Debug mode is off, HTTPS checks are on, and other sites can\u2019t make logged-in requests to your API.",
  run(c) {
    const out = [];
    for (const f of c.files) {
      if (f.test || f.docs) continue;
      const devFile = /(^|\/|_|\.)(dev|local|test|development)(\.|_|\/|$)/i.test(f.path);
      f.lines.forEach((text, i) => {
        const line = i + 1;
        const push = (severity, title, what, fix, prompt) => out.push({ check: "config", severity, title, what, fix, prompt, path: f.path, line, excerpt: text.trim().slice(0, 160) });
        if (/settings\.py$|settings\/(base|prod|production)\.py$/.test(f.path) && !devFile && /^\s*DEBUG\s*=\s*True\b/.test(text)) {
          push("high", "Django debug mode is on", "Debug pages show your code, settings and sometimes secrets to anyone who triggers an error.", ["Set DEBUG from an environment variable and make it False in production."], `${at7(f.path, line)} sets DEBUG = True. Please read it from an environment variable (default False) so production never runs in debug mode, and make sure ALLOWED_HOSTS is set.`);
        }
        if (/\.run\([^)]*debug\s*=\s*True/.test(text) && !devFile) {
          push("medium", "Flask debug mode is on", "The Flask debugger lets anyone who sees an error page run code on your server.", ["Turn debug off in production, for example with an environment variable."], `${at7(f.path, line)} runs Flask with debug=True. Please only enable debug when an environment variable like FLASK_DEBUG is set, and never in production.`);
        }
        if (/rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*[=:]\s*["']?0|verify\s*=\s*False\b|InsecureSkipVerify\s*:\s*true/.test(text) && !devFile) {
          push("medium", "HTTPS certificate checks turned off", "Your server will trust anyone pretending to be the service it\u2019s talking to, so traffic (including keys) can be read or changed.", ["Remove the setting. If a certificate error made you add it, fix the certificate or add the right CA instead."], `${at7(f.path, line)} turns off HTTPS certificate verification. Please remove that and, if there was a certificate error, fix it properly (for example by providing the right CA certificate).`);
        }
        if (/productionBrowserSourceMaps\s*:\s*true/.test(text)) {
          push("low", "Source maps are public", "Anyone can read your original, unminified frontend code. Not dangerous by itself, but it makes other problems easier to find.", ["Turn off productionBrowserSourceMaps unless you need it."], `${at7(f.path, line)} publishes source maps in production. Please turn that off unless we need it for error tracking (in that case, upload them to the error tracker instead).`);
        }
      });
      const wildcard = firstLine3(f, /Access-Control-Allow-Origin["']?\s*[,:]\s*["']\*["']|origin\s*:\s*(["']\*["']|true)\b/);
      if (wildcard && /credentials\s*:\s*true|Allow-Credentials["']?\s*[,:]\s*["']?true/i.test(f.text)) {
        out.push({
          check: "config",
          severity: "high",
          title: "Any website can make logged-in requests to your API",
          what: "CORS is set to allow every origin with credentials. A malicious site can make requests as your logged-in users and read the answers.",
          fix: ["Replace the wildcard with a list of your own domains."],
          prompt: `${at7(f.path, wildcard)} allows CORS from any origin together with credentials. Please restrict the allowed origins to our own domains (read them from an environment variable, with localhost allowed in development).`,
          path: f.path,
          line: wildcard,
          excerpt: f.lines[wildcard - 1]?.trim()
        });
      }
    }
    return out;
  }
};
var dataFiles = {
  id: "data-files",
  name: "Database copies and private files",
  passed: "No database files, dumps or private keys in the project or in public folders.",
  run(c) {
    const out = [];
    const committed = (f) => c.project.source === "github" || f.tracked === true;
    for (const f of c.files) {
      const inPublic = /(^|\/)(public|static|www|wwwroot|htdocs)\/.*(\.env[\w.-]*|\.sql|\.sqlite3?|\.db|\.bak|\.backup|\.dump|\.zip|\.tar|\.gz|\.pem|\.key|\.p12|\.pfx|\.log|\.csv)$/i.test(f.path);
      if (inPublic) {
        out.push({
          check: "data-files",
          severity: "critical",
          title: `Private file in a public folder: ${f.path}`,
          what: "Everything in this folder is served to anyone who asks for it by URL. This kind of file usually holds data or secrets.",
          fix: ["Move the file out of the public folder (or delete it), then redeploy.", "If it held secrets or user data, treat them as leaked."],
          prompt: `The file ${code5(f.path)} is inside a public folder, so anyone can download it from my site. Please move it out of the public folder (or delete it if it's not needed), update anything that referenced it, and add a .gitignore rule so it can't come back.`,
          path: f.path
        });
        continue;
      }
      const keyStore = /\.(p12|pfx|jks|keystore)$/i.test(f.path);
      if (keyStore || /\.(pem|key)$|(^|\/)id_(rsa|ed25519|ecdsa)$/i.test(f.path) && /PRIVATE KEY/.test(f.text)) {
        out.push({
          check: "data-files",
          severity: committed(f) ? "critical" : "high",
          title: `Private key file: ${f.path}`,
          what: committed(f) ? "This private key is committed to git. Anyone with the repo can impersonate your server or app." : "Private keys in the project folder end up committed sooner or later.",
          fix: ["Remove it from the project and from git (git rm --cached), add it to .gitignore, and create a new key."],
          prompt: `${code5(f.path)} is a private key inside my project. Please remove it from git tracking, add a .gitignore rule for it, and change the code to load the key from an environment variable or a secret file outside the repo.`,
          path: f.path
        });
        continue;
      }
      if (/\.(sqlite3?|db|db3|bak|backup|dump)$/i.test(f.path)) {
        out.push({
          check: "data-files",
          severity: committed(f) ? "high" : "medium",
          title: `Database file in the project: ${f.path}`,
          what: committed(f) ? "A copy of a database is committed to git. If it has real user data, everyone with the repo has it." : "A database file is in your project folder. Make sure it isn\u2019t committed or deployed.",
          fix: ["Add it to .gitignore and remove it from git with git rm --cached.", "Use seed scripts with fake data for development instead."],
          prompt: `${code5(f.path)} is a database file inside my project. Please add a .gitignore rule for it, remove it from git tracking (keep the local file), and if the app needs sample data, create a seed script with fake data instead.`,
          path: f.path
        });
        continue;
      }
      if (/\.sql$/i.test(f.path) && (f.text.match(/INSERT\s+INTO/gi)?.length ?? 0) >= 20 && /[\w.+-]+@[\w-]+\.[\w.]+/.test(f.text) && !/seed/i.test(f.path)) {
        out.push({
          check: "data-files",
          severity: committed(f) ? "high" : "medium",
          title: `Database dump with email addresses: ${f.path}`,
          what: "This looks like an export of real data, including email addresses. In git, it stays there forever.",
          fix: ["Remove it from the project and from git history.", "Use a seed file with made-up data instead."],
          prompt: `${code5(f.path)} looks like a database dump with real email addresses. Please remove it from git tracking, add a .gitignore rule for *.dump/*.sql backups, and create a small seed file with fake data if the app needs one.`,
          path: f.path
        });
      }
    }
    return out;
  }
};
var CHECKS = [secrets, publicEnv, envFiles, databaseRules, supabase, apiAuth, nextjs, idor, webhooks, stripeFulfil, money, massAssign, brute, aiCost, promptInjection, bills, packages, injection, uploads, authBasics, tricks, python, mobile, config, dataFiles, agent];

// src/core/ship/confidence.ts
var BY_CHECK = {
  secrets: "sure",
  "public-env": "likely",
  "env-files": "sure",
  "database-rules": "sure",
  "api-auth": "likely",
  idor: "likely",
  webhooks: "sure",
  money: "likely",
  "mass-assign": "likely",
  "brute-force": "likely",
  "ai-cost": "sure",
  "prompt-injection": "likely",
  bills: "likely",
  packages: "likely",
  injection: "likely",
  uploads: "likely",
  "auth-basics": "likely",
  config: "likely",
  "data-files": "sure",
  "live-site": "sure",
  agent: "likely",
  "break-in": "sure"
};
var BY_TITLE = [
  ["secrets", /^Possible secret|looks like a password|hard-coded/i, "likely"],
  ["ai-cost", /No rate limit/, "likely"],
  ["packages", /doesn’t exist|is deprecated/, "sure"],
  ["packages", /isn’t installed|isn’t in package\.json|brand new|Almost nobody uses|installed straight from/, "maybe"],
  ["injection", /raw HTML/, "maybe"],
  ["auth-basics", /“no signature”|without checking it|signed with a secret written/, "sure"],
  ["auth-basics", /only in the browser/, "maybe"],
  ["prompt-injection", /instructions/, "maybe"],
  ["database-rules", /isn’t turned on|not turned on/, "sure"],
  ["live-site", /source code/, "sure"]
];
function confidenceOf(f) {
  if (f.confidence) return f.confidence;
  for (const [check, re, c] of BY_TITLE) if (check === f.check && re.test(f.title)) return c;
  if (f.check === "api-auth" && /may already protect it/.test(f.what)) return "maybe";
  return BY_CHECK[f.check] ?? "likely";
}

// src/core/ship/index.ts
var SEVERITY_ORDER = ["critical", "high", "medium", "low"];
var IGNORE = /reviewmap-ignore\b/;
var COST = { critical: 30, high: 12, medium: 5, low: 1 };
var SHIP_LABEL = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
function dedupeNotes(notes) {
  const seen = /* @__PURE__ */ new Set();
  return notes.filter((n) => seen.has(n.title) ? false : (seen.add(n.title), true));
}
function verdictOf(findings) {
  const n = (s) => findings.filter((f) => f.severity === s).length;
  const blockers = n("critical") + n("high");
  if (n("critical")) return `Not safe to launch yet. ${blockers} thing${blockers === 1 ? "" : "s"} to fix first.`;
  if (n("high")) return `Fix ${blockers} thing${blockers === 1 ? "" : "s"} before you launch.`;
  if (findings.length) return "Nearly there. Nothing blocks launch, but a few things are worth fixing.";
  return "No launch blockers found.";
}
function runShip(project, config2 = loadConfig(project.files.find((f) => f.path === CONFIG_FILE)?.text)) {
  const stack = detectStack(project.files);
  const files = project.files.filter((f) => !config2.ignored(f.path)).map((f) => ({
    path: f.path,
    text: f.text,
    lines: f.text ? f.text.split(/\r?\n/) : [],
    side: sideOf(f.path, f.text, stack),
    tracked: f.tracked,
    ignored: f.ignored,
    test: isTest(f.path),
    docs: isDocs(f.path)
  }));
  const ctx = { project, stack, files, fine: [], manual: [] };
  const byPath = new Map(files.map((f) => [f.path, f]));
  const ignoredLine = (f) => {
    const file = f.path ? byPath.get(f.path) : void 0;
    if (!file || !f.line) return false;
    return IGNORE.test(file.lines[f.line - 1] ?? "") || IGNORE.test(file.lines[f.line - 2] ?? "");
  };
  const findings = [];
  const checks = CHECKS.map((check) => {
    const setting = config2.severity(check.id);
    if (setting === null || check.applies && !check.applies(ctx)) return { id: check.id, name: check.name, passed: check.passed, status: "skip", count: 0 };
    const found = check.run(ctx).filter((f) => !ignoredLine(f));
    if (setting) for (const f of found) f.severity = SEVERITY_ORDER[4 - setting];
    findings.push(...found);
    return { id: check.id, name: check.name, passed: check.passed, status: found.length ? "fail" : "pass", count: found.length };
  });
  const grouped = /* @__PURE__ */ new Map();
  for (const f of findings) {
    const key2 = `${f.check}|${f.title}|${f.path ?? ""}`;
    const g2 = grouped.get(key2);
    if (g2) {
      if (f.line) g2.lines.push(f.line);
    } else grouped.set(key2, { first: f, lines: [] });
  }
  findings.length = 0;
  for (const { first, lines } of grouped.values()) {
    if (lines.length) first.what += ` The same thing appears on line${lines.length === 1 ? "" : "s"} ${lines.slice(0, 8).join(", ")}${lines.length > 8 ? ` and ${lines.length - 8} more` : ""} of this file.`;
    if (lines.length) first.prompt += ` The same problem is also on line${lines.length === 1 ? "" : "s"} ${lines.join(", ")} of that file; fix those too.`;
    findings.push(first);
  }
  for (const c of checks) if (c.status === "fail") c.count = findings.filter((f) => f.check === c.id).length;
  for (const f of findings) if (f.excerpt) f.excerpt = maskLine(f.excerpt, findKeys(f.excerpt).map((k) => k.value));
  findings.sort((a2, b) => SEVERITY_ORDER.indexOf(a2.severity) - SEVERITY_ORDER.indexOf(b.severity) || (a2.path ?? "").localeCompare(b.path ?? "") || (a2.line ?? 0) - (b.line ?? 0));
  if (stack.next || stack.spa || stack.mobile) {
    ctx.manual.push({
      title: "Check the variables in your hosting dashboard",
      text: "Variables set in Vercel, Netlify or Expo aren\u2019t in your code, so we can\u2019t see them. Any secret you put in a NEXT_PUBLIC_, VITE_ or EXPO_PUBLIC_ variable there is public."
    });
  }
  if (stack.ai) {
    ctx.manual.push({ title: "Set a spending limit with your AI provider", text: "A monthly budget cap in the OpenAI, Anthropic or Google dashboard turns a leaked key or a runaway loop into a small bill instead of a huge one." });
  }
  if (project.source === "github") {
    ctx.manual.push({ title: "Only committed files were checked", text: "Files that aren\u2019t in the GitHub repo (your local .env, settings in your hosting dashboard) weren\u2019t checked. Run npx reviewmap ship in the project folder for the full picture." });
  }
  config2.errors.forEach((e, i) => ctx.manual.push({ title: `Problem in ${CONFIG_FILE}${config2.errors.length > 1 ? ` (${i + 1})` : ""}`, text: e }));
  const report = {
    project: project.name,
    source: project.source,
    findings,
    checks,
    fine: dedupeNotes(ctx.fine),
    manual: dedupeNotes(ctx.manual),
    score: 0,
    verdict: "",
    stack: stack.names,
    scanned: files.length,
    allowed: []
  };
  CONFIGS.set(report, config2);
  return rescore(report);
}
var CONFIGS = /* @__PURE__ */ new WeakMap();
function rescore(r) {
  const config2 = CONFIGS.get(r);
  if (config2) {
    r.findings = r.findings.filter((f) => {
      const reason = config2.allowed(f);
      if (reason === void 0) return true;
      r.allowed.push({ check: f.check, title: f.title, path: f.path, line: f.line, reason });
      return false;
    });
  }
  for (const f of r.findings) f.confidence = confidenceOf(f);
  r.findings.sort((a2, b) => SEVERITY_ORDER.indexOf(a2.severity) - SEVERITY_ORDER.indexOf(b.severity) || (a2.path ?? "").localeCompare(b.path ?? "") || (a2.line ?? 0) - (b.line ?? 0));
  for (const c of r.checks) {
    if (c.status === "skip") continue;
    c.count = r.findings.filter((f) => f.check === c.id).length;
    c.status = c.count ? "fail" : "pass";
  }
  r.score = Math.max(0, 100 - r.findings.reduce((s, f) => s + COST[f.severity], 0));
  r.verdict = verdictOf(r.findings);
  return r;
}
function badgeParts(r) {
  const worst2 = SEVERITY_ORDER.find((s) => r.findings.some((f) => f.severity === s));
  const color = !worst2 || worst2 === "low" ? "brightgreen" : worst2 === "medium" ? "green" : worst2 === "high" ? "orange" : "red";
  const message = worst2 === "critical" || worst2 === "high" ? `${r.score}/100` : `passed ${r.score}/100`;
  return { message, color };
}
function badgeJson(r) {
  const { message, color } = badgeParts(r);
  return JSON.stringify({ schemaVersion: 1, label: "launch check", message, color }, null, 2) + "\n";
}
var BADGE_BRANCH = "reviewmap-badge";
var BADGE_FILE = "badge.json";
function liveBadgeMarkdown(owner, repo, link = `${SITE}#/ship`) {
  const raw = `https://raw.githubusercontent.com/${owner}/${repo}/${BADGE_BRANCH}/${BADGE_FILE}`;
  return `[![Launch check](https://img.shields.io/endpoint?url=${encodeURIComponent(raw)})](${link})`;
}

// src/node/ship.ts
function gitList(dir, args2) {
  try {
    return execFileSync2("git", ["ls-files", "-z", ...args2], { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean);
  } catch {
    return void 0;
  }
}
function walk(root) {
  const out = [];
  const visit = (dir) => {
    if (out.length > MAX_FILES * 4) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      const rel = relative(root, full).split(sep).join("/");
      if (e.isDirectory()) {
        if (wanted(rel + "/x.ts") !== "skip") visit(full);
      } else if (e.isFile()) out.push(rel);
    }
  };
  visit(root);
  return out;
}
function collectProject(dirArg) {
  const dir = resolve(dirArg);
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Not a folder: ${dirArg}`);
  const tracked = gitList(dir, []);
  const gitKnown = tracked !== void 0;
  const trackedSet = new Set(tracked ?? []);
  let paths;
  const ignoredEnv = /* @__PURE__ */ new Set();
  if (gitKnown) {
    paths = gitList(dir, ["-co", "--exclude-standard"]) ?? [];
    for (const p of gitList(dir, ["-o", "-i", "--exclude-standard", "--", ".env*", "**/.env*"]) ?? []) {
      if (!/(^|\/)node_modules\//.test(p)) {
        ignoredEnv.add(p);
        paths.push(p);
      }
    }
  } else paths = walk(dir);
  const files = [];
  for (const path of [...new Set(paths)]) {
    if (files.length >= MAX_FILES) break;
    const want = wanted(path);
    if (want === "skip") continue;
    let text = "";
    if (want === "read") {
      try {
        const full = join(dir, path);
        if (statSync(full).size > MAX_READ_BYTES) continue;
        text = readFileSync(full, "utf8");
        if (text.includes("\0")) continue;
      } catch {
        continue;
      }
    }
    files.push({
      path,
      text,
      tracked: gitKnown ? trackedSet.has(path) : void 0,
      ignored: gitKnown ? ignoredEnv.has(path) : void 0
    });
  }
  return { name: basename(dir), files, gitKnown, source: "cli" };
}

// src/core/ship/bill.ts
var OPENAI = "https://openai.com/api/pricing";
var ANTHROPIC = "https://claude.com/pricing#api";
var GOOGLE = "https://ai.google.dev/gemini-api/docs/pricing";
var o = (input2, output) => ({ provider: "OpenAI", input: input2, output, page: OPENAI });
var a = (input2, output) => ({ provider: "Anthropic", input: input2, output, page: ANTHROPIC });
var g = (input2, output) => ({ provider: "Google", input: input2, output, page: GOOGLE });
var PRICES = {
  "gpt-5": o(1.25, 10),
  "gpt-5-mini": o(0.25, 2),
  "gpt-5-nano": o(0.05, 0.4),
  "gpt-4.1": o(2, 8),
  "gpt-4.1-mini": o(0.4, 1.6),
  "gpt-4.1-nano": o(0.1, 0.4),
  "gpt-4o": o(2.5, 10),
  "gpt-4o-mini": o(0.15, 0.6),
  o3: o(2, 8),
  "o4-mini": o(1.1, 4.4),
  o1: o(15, 60),
  "gpt-3.5-turbo": o(0.5, 1.5),
  "text-embedding-3-small": o(0.02, 0),
  "text-embedding-3-large": o(0.13, 0),
  "dall-e-3": { ...o(0.04, 0), unit: "image" },
  "gpt-image-1": { ...o(0.04, 0), unit: "image" },
  "whisper-1": { ...o(6e-3, 0), unit: "minute" },
  "claude-fable-5-2": a(8, 40),
  "claude-fable-5-1": a(10, 50),
  "claude-fable-5": a(10, 50),
  "claude-opus-5-5": a(4, 20),
  "claude-opus-5": a(5, 25),
  "claude-opus-4-8": a(5, 25),
  "claude-opus-4-7": a(5, 25),
  "claude-opus-4-6": a(5, 25),
  "claude-opus-4-5": a(5, 25),
  "claude-opus-4-1": a(15, 75),
  "claude-opus-4": a(15, 75),
  "claude-sonnet-5-5": a(2, 10),
  "claude-sonnet-5": a(2, 10),
  "claude-sonnet-4-6": a(3, 15),
  "claude-sonnet-4-5": a(3, 15),
  "claude-sonnet-4": a(3, 15),
  "claude-haiku-5-5": a(0.1, 0.5),
  "claude-haiku-4-5": a(1, 5),
  "claude-3-5-haiku": a(0.8, 4),
  "claude-3-haiku": a(0.25, 1.25),
  "gemini-3.1-pro": g(2, 12),
  "gemini-3-flash": g(0.5, 3),
  "gemini-2.5-pro": g(1.25, 10),
  "gemini-2.5-flash": g(0.3, 2.5),
  "gemini-2.5-flash-lite": g(0.1, 0.4),
  "gemini-2.0-flash": g(0.1, 0.4)
};
function priceOf(model) {
  const name2 = model.toLowerCase().replace(/^[\w-]+\//, "").replace(/^models\//, "");
  let best;
  for (const key2 of Object.keys(PRICES)) {
    if (name2 === key2 || new RegExp(`^${key2.replace(/[.]/g, "\\.")}(-\\d|@|-latest$|-preview|-exp)`).test(name2)) {
      if (!best || key2.length > best.length) best = key2;
    }
  }
  return best ? { key: best, price: PRICES[best] } : void 0;
}
var lineAt3 = (text, index) => text.slice(0, index).split("\n").length;
var JS3 = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro)$/;
var CODE3 = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php)$/;
var KIND_CALL = /\b(images\.generate|images\.edit|embeddings\.create|embed\(|embedMany\(|audio\.transcriptions\.create|audio\.speech\.create|generateImage\(|experimental_generateImage\()/;
var CALL = new RegExp(`${AI_USE.source}|${KIND_CALL.source}`, "gi");
var MODEL_LIT = /\bmodel(?:Name|Id)?\s*[:=]\s*(['"`])([\w.:/@-]+)\1/;
var MODEL_FN = /\b(openai|anthropic|google|gemini|mistral|groq|xai|azure)(?:\.\w+)?\s*\(\s*(['"`])([\w.:/@-]+)\2/;
var MODEL_REF = /\bmodel(?:Name|Id)?\s*[:=]\s*(process\.env\.(\w+)|os\.environ(?:\.get)?\s*[[(]\s*['"](\w+)['"]|[A-Za-z_]\w*)/;
var MAX_OUT = /\b(max_tokens|maxTokens|max_output_tokens|maxOutputTokens|max_completion_tokens|maxCompletionTokens)\s*[:=]\s*(\d[\d_]*)/;
function envValue(project, name2) {
  for (const f of project.files) {
    if (!isEnvFile(f.path)) continue;
    const m = new RegExp(`^\\s*${name2}\\s*=\\s*['"]?([\\w.:/@-]+)`, "m").exec(f.text);
    if (m) return m[1];
  }
  return void 0;
}
function findAiCalls(project) {
  const stack = detectStack(project.files);
  const out = [];
  for (const f of project.files) {
    if (!CODE3.test(f.path) || isTest(f.path) || isDocs(f.path) || !f.text) continue;
    const side = sideOf(f.path, f.text, stack);
    const limited = RATE_LIMIT.test(f.text);
    const seen = /* @__PURE__ */ new Set();
    for (const m of f.text.matchAll(CALL)) {
      const line = lineAt3(f.text, m.index);
      if (seen.has(line)) continue;
      seen.add(line);
      const after = f.text.slice(m.index, m.index + 900);
      const before = f.text.slice(Math.max(0, m.index - 300), m.index);
      const call = m[0];
      const kind = /image/i.test(call) ? "image" : /embed/i.test(call) ? "embedding" : /audio/i.test(call) ? "audio" : "text";
      const notes = [];
      let model = MODEL_LIT.exec(after)?.[2] ?? MODEL_FN.exec(after)?.[3] ?? MODEL_FN.exec(before)?.[3];
      let modelFrom;
      if (!model) {
        const ref = MODEL_REF.exec(after);
        const env = ref?.[2] ?? ref?.[3];
        if (env) {
          model = envValue(project, env);
          modelFrom = model ? `${env} in your .env` : `the ${env} setting`;
        } else if (ref?.[1] && !/^(model|undefined|null|None)$/.test(ref[1])) {
          const lit = new RegExp(`\\b${ref[1]}\\s*[:=]\\s*(['"\`])([\\w.:/@-]+)\\1`).exec(f.text);
          model = lit?.[2];
          if (model) modelFrom = ref[1];
          else modelFrom = ref[1];
        }
      }
      const found = model ? priceOf(model) : void 0;
      const unit = found?.price.unit ?? "tokens";
      const prompt = [...after.matchAll(/content\s*:\s*(['"`])([\s\S]*?)\1/g)].reduce((n, x) => n + x[2].length, 0) + (/system\s*[:=]\s*(['"`])([\s\S]*?)\1/.exec(after)?.[2]?.length ?? 0);
      const inTokens = kind === "text" ? Math.min(8e3, 500 + Math.round(prompt / 4)) : kind === "embedding" ? 300 : 0;
      const max = Number(MAX_OUT.exec(after)?.[2]?.replace(/_/g, "") ?? NaN);
      const outTokens = kind === "text" ? Number.isFinite(max) ? Math.min(max, 400) : 400 : 0;
      if (kind === "text" && !Number.isFinite(max)) notes.push("No output limit (max_tokens), so one long answer can cost much more than this.");
      if (found && /^(gpt-5|o\d|claude-(fable|opus|sonnet)-[45]|gemini-(2\.5|3))/.test(found.key) && kind === "text") notes.push("This model also bills its thinking as output, which can add a lot on hard questions.");
      let perCall;
      if (found) {
        if (unit === "image") perCall = found.price.input;
        else if (unit === "minute") perCall = found.price.input * 1;
        else perCall = (inTokens * found.price.input + outTokens * found.price.output) / 1e6;
      }
      if (unit === "minute") notes.push("Priced for one minute of audio.");
      const loop = /\b(for\s*\(|for\s+\w+\s+in\b|while\s*\(|\.map\(|\.forEach\(|Promise\.all(Settled)?\()/.test(before.split("\n").slice(-3).join("\n"));
      if (loop) notes.push("Runs once per item in a list, so one request can mean many calls.");
      const browser = side === "client" && JS3.test(f.path);
      const unlimited = !browser && side !== "client" && !limited;
      out.push({ path: f.path, line, model, modelFrom, priced: found?.key, provider: found?.price.provider, kind, inTokens, outTokens, perCall, loop, browser, unlimited, notes });
    }
  }
  return out;
}
var callMonthly = (c, usersPerDay, callsPerUser) => (c.perCall ?? 0) * (c.loop ? 10 : 1) * usersPerDay * callsPerUser * 30;
function money2(n) {
  if (n === 0) return "$0";
  if (n < 0.01) return "less than a cent";
  if (n < 10) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

// src/core/ship/resilience.ts
var JS4 = /\.(m?[jt]sx?|c[jt]s)$/;
var UI = /\.([jt]sx|vue|svelte|astro)$/;
var lineAt4 = (text, index) => text.slice(0, index).split("\n").length;
var at8 = (path, line) => line ? `${path} (line ${line})` : path;
var firstLine4 = (f, re) => {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? void 0 : i + 1;
};
function make2(f, line, check, severity, x) {
  return { check, severity, path: f.path, line, excerpt: line ? f.lines[line - 1]?.trim().slice(0, 160) : void 0, ...x };
}
function idempotency(f, out) {
  if (f.side === "client") return;
  for (const m of f.text.matchAll(/\b(paymentIntents|charges|refunds|transfers|payouts|subscriptions)\.create\s*\(/g)) {
    const call = f.text.slice(m.index, m.index + 700);
    if (/idempotency_?key/i.test(call)) continue;
    const line = lineAt4(f.text, m.index);
    const what = m[1];
    out.push(
      make2(f, line, "double-charge", "high", {
        title: `A retry can create two ${what === "refunds" ? "refunds" : what === "subscriptions" ? "subscriptions" : "charges"}`,
        what: `This calls Stripe's ${what}.create without an idempotency key. If the request is sent twice (a double tap, a phone that retries on a bad connection, your own retry code), Stripe does it twice.`,
        fix: ["Pass an idempotency key as the second argument: { idempotencyKey: orderId } (or another id that is the same for the same purchase).", "Use the order or cart id, not a random value made on each request."],
        prompt: `In ${at8(f.path, line)} the Stripe ${what}.create call has no idempotency key, so a repeated request makes a second one. Add { idempotencyKey } as the second argument, built from an id that stays the same for the same purchase (the order id, or the cart id plus the user id). Don't use a new random value per request.`,
        confidence: "sure"
      })
    );
  }
}
function doubleTap(f, out) {
  if (!UI.test(f.path) || f.side === "server") return;
  const pays = /redirectToCheckout|\/api\/(pay|payment|checkout|orders?|purchase|subscribe|buy|billing)\b|createOrder|placeOrder|createCheckout|checkout\.sessions|purchase\(|subscribe\(/i;
  if (!pays.test(f.text) || !/<(button|form)\b|onClick|onSubmit|on:click|@click/.test(f.text)) return;
  if (/\bdisabled\s*[={:]|useFormStatus|isPending|isSubmitting|isLoading|\bloading\b|\bpending\b|submitting|isMutating|busy/i.test(f.text)) return;
  const line = firstLine4(f, /onClick|onSubmit|on:click|@click|<form\b/) ?? firstLine4(f, pays);
  out.push(
    make2(f, line, "double-tap", "medium", {
      title: "The pay button can be tapped twice",
      what: "Nothing turns this button off while the request is running. On a slow connection people tap again, and each tap starts another checkout or order.",
      fix: ['Keep a "loading" state: set it when the request starts, and disable the button (disabled={loading}) until it finishes.', 'Show that it is working ("Opening checkout\u2026").', "On the server, make the same order only once (an idempotency key, or a unique order id)."],
      prompt: `In ${at8(f.path, line)} the button that starts a payment or order stays clickable while its request runs, so a double tap sends it twice. Add a loading state that disables the button and shows progress until the request finishes (and re-enables it if it fails), and make the server side idempotent so a repeated request doesn't create a second order or charge.`
    })
  );
}
function webhookTwice(f, out) {
  if (f.side === "client" || !(/webhook/i.test(f.path) || /constructEvent|webhooks\.construct/.test(f.text))) return;
  const ev = /['"`](checkout\.session\.completed|invoice\.(paid|payment_succeeded)|payment_intent\.succeeded|charge\.succeeded|customer\.subscription\.created)['"`]/.exec(f.text);
  if (!ev) return;
  const adds = /credits?\s*[+]|\+\s*=|increment|\.insert\s*\(|\.create\s*\(|createMany|rpc\(\s*['"`]\w*(add|increment|grant|give)/i;
  if (!adds.test(f.text.slice(ev.index))) return;
  if (/event\.id|evt\.id|processed|idempot|upsert|onConflict|ON CONFLICT|already|duplicate|unique/i.test(f.text)) return;
  const line = lineAt4(f.text, ev.index);
  out.push(
    make2(f, line, "webhook-twice", "high", {
      title: "A repeated webhook adds things twice",
      what: `Stripe sends a webhook again when your server is slow to answer or answers with an error, and sometimes just twice. This handler adds credits or rows every time it runs, with nothing that remembers it already handled ${ev[1]}, so customers can get double credits or double orders.`,
      fix: ["Save event.id in a table with a unique constraint, and stop if it\u2019s already there.", "Or make the change idempotent: set the plan or upsert on the session id instead of adding to a number."],
      prompt: `${at8(f.path, line)} handles the Stripe event ${ev[1]} by adding credits or inserting rows, but it doesn't check whether it already handled this event, and Stripe can deliver the same event more than once. Record each event.id in a table with a unique constraint (skip the event if the insert conflicts), or make the change idempotent (an upsert keyed on the checkout session id). Return 200 quickly after that.`
    })
  );
}
function timeLimit(f, out) {
  if (!f.handler || f.side === "client" || !AI_USE.test(f.text)) return;
  if (/stream\s*:\s*true|streamText|streamObject|\.stream\(|toDataStreamResponse|toTextStreamResponse|toUIMessageStreamResponse|ReadableStream|StreamingResponse|maxDuration|max_duration|timeout\s*[:=]\s*\d/i.test(f.text)) return;
  const line = firstLine4(f, AI_USE);
  out.push(
    make2(f, line, "time-limit", "medium", {
      title: "A slow AI answer can hit the time limit",
      what: "This route waits for the whole AI answer before it replies. Big models can take 20 to 60 seconds on long answers, and serverless hosts stop a request after a time limit that depends on your host and plan. The user sees nothing until then, and on a phone that goes to sleep the answer is lost.",
      fix: ["Stream the answer (stream: true, or streamText in the AI SDK), so words show up right away.", "Or set the route\u2019s time limit on purpose (export const maxDuration = 60 in Next.js) and show progress in the page.", "Set max_tokens so one answer can\u2019t run on forever."],
      prompt: `${at8(f.path, line)} waits for the full AI response before replying, which can be slow enough to hit the hosting time limit and leaves users staring at nothing. Change it to stream the response to the browser (for example stream: true with the OpenAI SDK, or streamText with the Vercel AI SDK), update the page to show text as it arrives, set max_tokens, and set the route's maxDuration explicitly.`,
      confidence: "maybe"
    })
  );
}
function noTimeout(f, out) {
  if (!f.handler || f.side === "client") return;
  const m = /\b(fetch|axios(\.(get|post|put|patch|delete))?|got|ky)\s*\(\s*[`'"]https?:/.exec(f.text);
  if (!m || /signal|timeout|AbortSignal/i.test(f.text)) return;
  const line = lineAt4(f.text, m.index);
  out.push(
    make2(f, line, "no-timeout", "low", {
      title: "Waits forever if another service is slow",
      what: "This route calls another service with no timeout. If that service hangs, your route hangs too, until the host gives up, and every user who hits it waits with it.",
      fix: ["Add a timeout: fetch(url, { signal: AbortSignal.timeout(10_000) }).", "Catch the timeout and return a clear error, so the page can say \u201Ctry again\u201D."],
      prompt: `${at8(f.path, line)} calls an external service with no timeout. Add a timeout to the request (for fetch: { signal: AbortSignal.timeout(10000) }), catch the timeout error and return a clear error response, and make sure the page shows a friendly "try again" message.`
    })
  );
}
function noErrors(f, out) {
  if (!UI.test(f.path) && !(JS4.test(f.path) && f.side === "client")) return;
  if (f.side === "server") return;
  const m = /\bawait\s+fetch\s*\(/.exec(f.text);
  if (!m) return;
  if (/\.ok\b|\.status\b|catch\s*[({]|\.catch\(|try\s*\{|onError|isError|error\s*&&|useQuery|useSWR|useMutation/.test(f.text)) return;
  const line = lineAt4(f.text, m.index);
  out.push(
    make2(f, line, "no-errors", "medium", {
      title: "A bad connection breaks this page",
      what: "This page asks the server for something but never checks if it worked. On a train, in a lift or with weak signal the request fails, and the page spins forever, shows nothing, or crashes, with no message and no way to try again.",
      fix: ["Wrap the request in try/catch and check res.ok.", "Show an error with a \u201CTry again\u201D button, and keep what the user typed.", "Or use a data library (React Query, SWR) that handles errors and retries."],
      prompt: `In ${at8(f.path, line)} a fetch has no error handling: it doesn't check res.ok and doesn't catch network errors. Add a try/catch, check res.ok, show a clear error message with a "Try again" button, keep the user's input when it fails, and turn off any loading state in a finally block.`
    })
  );
}
function effectRace(f, out) {
  if (!UI.test(f.path) || f.side === "server") return;
  for (const m of f.text.matchAll(/\buseEffect\s*\(/g)) {
    const body = f.text.slice(m.index, m.index + 600);
    if (!/fetch\(|\.select\(|axios\./.test(body) || !/\bset[A-Z]\w*\(/.test(body) || !/\[[^\]]*\w[^\]]*\]\s*\)/.test(body)) continue;
    if (/AbortController|signal|ignore\s*=|cancel+ed|isMounted|active\s*=|stale|current\s*!==/i.test(body)) continue;
    const line = lineAt4(f.text, m.index);
    out.push(
      make2(f, line, "race", "low", {
        title: "An old answer can replace a newer one",
        what: "This effect loads data when something changes, but doesn\u2019t cancel the previous request. On a slow network, if the user switches quickly, the older answer can arrive last and the page shows the wrong data.",
        fix: ["Use an AbortController and abort it in the cleanup function.", "Or keep an \u201Cignore\u201D flag that the cleanup sets, and skip setState when it is set.", "Or use React Query / SWR, which handle this."],
        prompt: `In ${at8(f.path, line)} a useEffect fetches data when its dependencies change but doesn't cancel the previous request, so on a slow network responses can arrive out of order. Add an AbortController (pass its signal to the request and abort it in the cleanup), or an ignore flag set in the cleanup that skips the state update.`
      })
    );
    return;
  }
}
function floating(f, out) {
  if (!f.handler || f.side === "client" || !/\b(export\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)|export\s+default|app\.(get|post|put|patch|delete))/.test(f.text)) return;
  const start = /^\s*[A-Za-z_$][\w$]*(\([^)]*\))?(\.[\w$]+(\([^)]*\))?)*\.(insert|update|upsert|delete|create|send)\s*\(|^\s*(fetch|sendEmail|sendMail)\s*\(/;
  for (let i = 0; i < f.lines.length; i++) {
    const l = f.lines[i];
    if (!start.test(l) || /^\s*(res|reply|response|ctx|c|socket|ws|io|channel)\b/.test(l)) continue;
    const prev = f.lines.slice(0, i).reverse().find((x) => x.trim()) ?? "";
    if (/(=|await|return|\(|,|\.|\?|:|&&|\|\|)\s*$/.test(prev.trim())) continue;
    if (/waitUntil|after\(/.test(f.text)) return;
    const line = i + 1;
    out.push(
      make2(f, line, "not-awaited", "medium", {
        title: "This work may silently not happen",
        what: "This line starts a database write, email or request but doesn\u2019t wait for it. On serverless hosts (Vercel, Netlify, Cloudflare) the function can be stopped as soon as the response is sent, so sometimes the write or email just never happens, and nothing shows an error.",
        fix: ["Put await in front of it.", "If it must run after the response, use your host\u2019s after() or waitUntil()."],
        prompt: `${at8(f.path, line)} starts a write, email or request without awaiting it inside a serverless handler, so it can be cut off when the response is sent. Await it (and handle its error), or use the platform's after()/waitUntil() if it must run after the response.`,
        confidence: "likely"
      })
    );
    return;
  }
}
var CHECKS2 = [idempotency, webhookTwice, doubleTap, timeLimit, noErrors, floating, noTimeout, effectRace];
function tryList(stripe, ai, auth) {
  const list2 = [
    { title: "Use it on a slow connection", how: "In Chrome DevTools \u2192 Network, pick \u201CSlow 4G\u201D (or 3G) and use every page. Does each button show it\u2019s working? Can you tap it again while it waits?" },
    { title: "Lose the connection halfway", how: "Fill in a form, turn on airplane mode, press submit. You should see an error and keep what you typed. Turn the connection back on and try again." },
    { title: "Double-tap everything that saves", how: "Double-click every save, send and submit button, fast. Check you get one row, one message and one email, not two." },
    { title: "Refresh and press Back", how: "Refresh in the middle of a multi-step flow, and press Back after finishing one. Nothing should be lost, done twice, or stuck half-way." }
  ];
  if (stripe)
    list2.push(
      { title: "Double-tap the pay button", how: "With Stripe in test mode, double-click Pay or Upgrade. You should get one checkout, one charge and one order." },
      { title: "Pay, then lock your phone", how: "Start a test payment on your phone, lock it or switch apps during the payment, come back later. The plan should be unlocked (by your webhook), even if the \u201Cthanks\u201D page never loaded." },
      { title: "Send a webhook twice", how: "Run stripe trigger checkout.session.completed, then resend the same event from the Stripe dashboard. The customer should get credits or an order once, not twice." }
    );
  if (ai) list2.push({ title: "Ask for a long AI answer", how: "Ask for something long, on a slow connection. You should see the answer start quickly (streaming), and a clear message if it takes too long." });
  if (auth) list2.push({ title: "Log out in another tab", how: "Open the app in two tabs, log out in one, then use the other. It should send you to log in, not show errors or someone\u2019s stale data." });
  return list2;
}
function checkResilience(project) {
  const stack = detectStack(project.files);
  const findings = [];
  for (const pf of project.files) {
    if (!JS4.test(pf.path) && !UI.test(pf.path)) continue;
    if (!pf.text || isTest(pf.path) || isDocs(pf.path) || /(^|\/)(scripts?|seed|migrations?)\//.test(pf.path)) continue;
    const f = { path: pf.path, text: pf.text, lines: pf.text.split("\n"), side: sideOf(pf.path, pf.text, stack), handler: isHandler(pf.path, pf.text) };
    for (const check of CHECKS2) check(f, findings);
  }
  const order = ["critical", "high", "medium", "low"];
  findings.sort((a2, b) => order.indexOf(a2.severity) - order.indexOf(b.severity));
  const auth = project.files.some((f) => /auth\.|getUser|getSession|signIn|clerk|next-auth|lucia/i.test(f.text.slice(0, 2e4)));
  return { project: project.name, findings, tryIt: tryList(stack.stripe, stack.ai, auth) };
}

// src/node/prcomment.ts
var RANK2 = { skip: 0, low: 1, medium: 2, high: 3, critical: 4 };
var worst = (list2) => list2.reduce((w, f) => !w || RANK2[f.severity] > RANK2[w] ? f.severity : w, void 0);
function prChecks(project, config2, changed3) {
  const inPr = (f) => !!f.path && changed3.has(f.path);
  const launch = runShip(project, config2).findings.filter(inPr);
  const breaks = checkResilience(project).findings.filter((f) => inPr(f) && !config2.allowed(f));
  const ai = findAiCalls(project).filter(inPr);
  return { launch, breaks, ai };
}
var loc = (f, blobBase) => {
  if (!f.path) return "";
  const text = `${f.path}${f.line ? `:${f.line}` : ""}`;
  return blobBase ? `[\`${text}\`](${blobBase}${f.path}${f.line ? `#L${f.line}` : ""})` : `\`${text}\``;
};
function prChecksMarkdown(c, o2 = {}) {
  const out = [];
  const list2 = (title, findings, none) => {
    out.push(`#### ${title}`, "");
    if (!findings.length) {
      out.push(none, "");
      return;
    }
    for (const f of findings.slice(0, 12)) out.push(`- **${SHIP_LABEL[f.severity]}:** ${f.title} (${loc(f, o2.blobBase)}). ${f.fix[0] ?? ""}`);
    if (findings.length > 12) out.push(`- \u2026and ${findings.length - 12} more. Run \`npx reviewmap ship\` to see them all.`);
    out.push("");
  };
  list2("Launch check: files in this pull request", c.launch, "Nothing found in the files this pull request changes.");
  if (c.breaks.length) list2("Will it break?", c.breaks, "");
  if (c.ai.length) {
    out.push("#### AI calls in this pull request", "");
    for (const a2 of c.ai.slice(0, 8))
      out.push(`- ${loc(a2, o2.blobBase)}: ${a2.model ?? "model not found"}, ${a2.perCall === void 0 ? "price unknown" : `${money2(a2.perCall * 1e3)} per 1,000 calls (about ${money2(callMonthly(a2, 100, 3))} a month at 100 users a day)`}${a2.unlimited ? ". No rate limit" : a2.browser ? ". Called from the browser" : ""}`);
    out.push("", "Run `npx reviewmap bill --users <n>` for your own traffic.", "");
  }
  return out.join("\n");
}
function teamPlan(team, files, author) {
  const reviewers = /* @__PURE__ */ new Map();
  for (const r of team.reviewers)
    for (const f of files)
      if (r.where(f.path) && RANK2[f.level] >= RANK2[r.when]) {
        for (const p of r.people) if (p.toLowerCase() !== author?.toLowerCase()) reviewers.set(p, [.../* @__PURE__ */ new Set([...reviewers.get(p) ?? [], f.path])]);
      }
  const items = /* @__PURE__ */ new Map();
  for (const c of team.checklists) {
    const hit = files.filter((f) => c.where(f.path)).map((f) => f.path);
    if (hit.length) for (const item of c.items) items.set(item, [.../* @__PURE__ */ new Set([...items.get(item) ?? [], ...hit])]);
  }
  return { reviewers, checklist: [...items].map(([item, paths]) => ({ item, paths })) };
}
function blockReasons(block, got) {
  const out = [];
  const reach = (have, limit) => !!have && !!limit && RANK2[have] >= RANK2[limit];
  if (reach(got.level, block.level)) out.push(`the change is rated ${got.level}, and the team blocks at ${block.level}`);
  const l = worst(got.launch);
  if (reach(l, block.launch)) out.push(`the launch check found a ${l} problem, and the team blocks at ${block.launch}`);
  const c = worst(got.cheat);
  if (reach(c, block.cheat)) out.push(`"did the AI cheat?" found a ${c} problem, and the team blocks at ${block.cheat}`);
  const b = worst(got.breaks);
  if (reach(b, block.breaks)) out.push(`"will it break?" found a ${b} problem, and the team blocks at ${block.breaks}`);
  return out;
}
var mention = (p) => `@${p}`;
var short = (paths) => paths.slice(0, 3).map((x) => `\`${x}\``).join(", ") + (paths.length > 3 ? ` and ${paths.length - 3} more` : "");
function teamMarkdown(plan, blocked, previous = "") {
  if (!plan.reviewers.size && !plan.checklist.length && !blocked.length) return "";
  const out = ["#### Team rules", ""];
  if (blocked.length) out.push(`**Blocked:** ${blocked.join("; ")}.`, "");
  if (plan.reviewers.size) {
    out.push("**Needs a look from:**", "");
    for (const [who, paths] of plan.reviewers) out.push(`- ${mention(who)} for ${short(paths)}`);
    out.push("");
  }
  if (plan.checklist.length) {
    out.push("**Before merging:**", "");
    for (const c of plan.checklist) {
      const line = `${c.item} (${short(c.paths)})`;
      const ticked = previous.includes(`- [x] ${c.item} (`) || previous.includes(`- [X] ${c.item} (`);
      out.push(`- [${ticked ? "x" : " "}] ${line}`);
    }
    out.push("");
  }
  return out.join("\n");
}
function reviewerRequest(plan) {
  const all = [...plan.reviewers.keys()];
  return { reviewers: all.filter((p) => !p.includes("/")), team_reviewers: all.filter((p) => p.includes("/")).map((p) => p.split("/").pop()) };
}

// src/core/cheat.ts
var CHEAT_SEVERITY_ORDER = ["high", "medium", "low"];
var CHEAT_LABEL = { high: "Cheat", medium: "Shortcut", low: "Worth a look" };
var SKIP_TEST = /\b(it|test|describe|context|suite)\.(skip|todo)\(|\bx(it|describe|test)\(|@Disabled\b|@Ignore\b|@pytest\.mark\.(skip|xfail)\b|@unittest\.(skip|expectedFailure)\b|\bpytest\.skip\(|\bt\.Skip(Now|f)?\(|#\[ignore\]|\bpending\(|\bskip\(\s*["'`]/;
var ONLY_TEST = /\b(it|test|describe|context)\.only\(|\bf(it|describe)\(/;
var ASSERTION = /\b(expect|assert\w*|should|require\.\w+|t\.(Error|Fatal|Errorf|Fatalf)|XCTAssert\w*)\s*[(.!]|^\s*assert\s/;
var STRICT_MATCHER = /\.(toBe|toEqual|toStrictEqual|toMatchObject|toHaveLength|toContain|toThrow\w*|toHaveBeenCalledWith|toMatch)\(\s*\S|assert(Equal|Equals|In|Raises|Is)\b|assert\s+[^,]+==|assert_eq!|\.(equal|deepEqual|strictEqual)\(/;
var WEAK_MATCHER = /\.(toBeTruthy|toBeDefined|toBeFalsy)\(\s*\)|\.not\.(toBeNull|toBeUndefined|toThrow)\(\s*\)|expect\.anything\(\)|\.toHaveBeenCalled\(\s*\)|\.toBeGreaterThanOrEqual\(\s*0\s*\)|assert(IsNotNone|True)\(\s*\w+\s*\)|^\s*assert\s+\w+(\.\w+)*\s*(is not None)?\s*$|\.(ok|exist)\b/;
var TRIVIAL = /expect\(\s*(true|1|['"]\w*['"])\s*\)\.(toBe|toEqual)\(\s*\1\s*\)|^\s*assert\s+(True|1\s*==\s*1)\s*$|assertTrue\(\s*True\s*\)|assert!\(\s*true\s*\)|assert\.ok\(\s*true\s*\)/;
var SILENCE = /(\/\/|\/\*|\{\/\*|<!--|#)\s*(@ts-ignore|@ts-nocheck|@ts-expect-error|eslint-disable|biome-ignore|type:\s*ignore|noqa|pyright:\s*ignore|nolint|pylint:\s*disable|rubocop:disable|swiftlint:disable)|^\s*#\[allow\(|^\s*@SuppressWarnings/;
var ANY = /:\s*any\b|\bas\s+any\b|<any>/;
var TEST_ENV = /NODE_ENV\s*[!=]==?\s*['"]test['"]|['"]test['"]\s*[!=]==?\s*process\.env\.NODE_ENV|process\.env\.(VITEST|JEST_WORKER_ID)\b|import\.meta\.env\.(VITEST|MODE\s*===?\s*['"]test['"])|['"]pytest['"]\s+in\s+sys\.modules|PYTEST_CURRENT_TEST|Rails\.env\.test\?|testing\.Testing\(\)|app\.config\[['"]TESTING['"]\]|\bif\s+settings\.TESTING\b/;
var PLACEHOLDER_COMMENT = /(\/\/|#|\/\*|\*|<!--|--)\s*.*\b(for now|temporar(y|ily)|placeholder|stub(bed)?\b|mock(ed)? (data|response|implementation|result)|fake (data|implementation|response)|hard-?coded|simplified (version|implementation|logic)|in a real (app|application|implementation|scenario|project|world)|in production,? (you|this|we) (would|should)|would normally|not (yet )?implemented|implement (this|me) later|replace (this|with (a |the )?real))/i;
var NOT_IMPLEMENTED = /throw new Error\(\s*['"`]not (yet )?implemented|raise NotImplementedError|\bunimplemented!\(|\btodo!\(|panic\(\s*["']not implemented/i;
var EMPTY_CATCH = /catch\s*(\([^)]*\))?\s*\{\s*\}|except(\s+\w[\w.]*)?(\s+as\s+\w+)?\s*:\s*pass\b|\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|null|undefined)\s*\)|if err != nil \{\s*\}|catch\s*(\([^)]*\))?\s*\{\s*return\s*(null|undefined|false|\[\]|\{\})?;?\s*\}/;
var CHECK_CMD = /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(test|lint|typecheck|type-check|check|build)\b|\b(vitest|jest|mocha|pytest|tox|nox|playwright test|cypress run|go test|go vet|cargo (test|clippy)|tsc|eslint|ruff|mypy|pyright|rspec|phpunit|golangci-lint)\b/;
var CI_FILE = /(^|\/)(\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|\.circleci\/config\.yml|azure-pipelines\.yml|bitbucket-pipelines\.yml|Jenkinsfile|\.pre-commit-config\.yaml)$/;
var HOOK_FILE = /(^|\/)(\.husky\/[^/]+|\.git\/hooks\/[^/]+|lefthook\.ya?ml|\.lefthook\.ya?ml)$/;
var TEST_CONFIG = /(^|\/)((vitest|jest|playwright|karma|cypress|ava|mocha)[^/]*\.(c|m)?[jt]s|\.mocharc[^/]*|pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml|package\.json|conftest\.py|phpunit\.xml(\.dist)?)$/;
var LINT_CONFIG = /(^|\/)(tsconfig[^/]*\.json|\.eslintrc[^/]*|eslint\.config\.[cm]?[jt]s|biome\.jsonc?|next\.config\.[cm]?[jt]s|mypy\.ini|pyproject\.toml|setup\.cfg|ruff\.toml|\.ruff\.toml|\.golangci\.ya?ml|Cargo\.toml)$/;
var LOOSENED = /"strict"\s*:\s*false|"(noImplicitAny|strictNullChecks|noUncheckedIndexedAccess|strictFunctionTypes)"\s*:\s*false|ignoreBuildErrors\s*:\s*true|ignoreDuringBuilds\s*:\s*true|^\s*strict\s*=\s*false|ignore_errors\s*=\s*true|disallow_untyped_defs\s*=\s*false|check_untyped_defs\s*=\s*false|"noEmitOnError"\s*:\s*false/i;
var RULE_OFF = /^\s*["']?[@\w/-]+["']?\s*:\s*(["']off["']|0)\s*,?\s*$/;
var EXCLUDE_TESTS = /(testPathIgnorePatterns|modulePathIgnorePatterns|testIgnore|collect_ignore(_glob)?|--ignore[= ]|--deselect|exclude|skip)\b.*(test|spec)|-k\s+["']?not\s/i;
var RETRIES = /\bretries\s*:\s*[1-9]|jest\.retryTimes\(|@pytest\.mark\.flaky|@flaky\b|\.retry\(\s*[1-9]|--reruns/;
var COVERAGE = /\b(lines|branches|functions|statements|fail_under|fail-under|cov-fail-under|minimum_coverage|threshold)\b\D{0,12}(\d{1,3})/i;
var STRING_LIT = /(["'`])((?:(?!\1)[^\\]|\\.){3,60})\1/g;
var norm = (t) => t.trim().replace(/\s+/g, " ");
var isComment = (t) => /^\s*(\/\/|#|\/\*|\*|<!--|--)/.test(t);
var IGNORE2 = /reviewmap-ignore\b/;
function prep(diff) {
  const files = typeof diff === "string" ? parseDiff(diff) : diff;
  return files.map((file) => {
    const lines = file.hunks.flatMap((h) => h.lines);
    if (lines.some((l) => l.type !== "del" && /reviewmap-ignore-file\b/.test(l.text))) return { file, path: file.path, kind: kindOf(file), added: [], removed: [] };
    const added2 = lines.filter((l, i) => l.type === "add" && !IGNORE2.test(l.text) && !IGNORE2.test(lines[i - 1]?.text ?? ""));
    return { file, path: file.path, kind: kindOf(file), added: added2, removed: lines.filter((l) => l.type === "del") };
  });
}
function moved(files) {
  const add = /* @__PURE__ */ new Set();
  const del = /* @__PURE__ */ new Set();
  for (const f of files) {
    for (const l of f.added) add.add(norm(l.text));
    for (const l of f.removed) del.add(norm(l.text));
  }
  return { wasAdded: (t) => add.has(norm(t)), wasRemoved: (t) => del.has(norm(t)) };
}
var short2 = (t) => {
  const s = t.trim();
  return s.length > 140 ? s.slice(0, 137) + "\u2026" : s;
};
function detectCheats(diff, config2 = NO_CONFIG) {
  const files = prep(diff).filter((f) => f.kind !== "lockfile" && f.kind !== "generated" && f.kind !== "asset" && !f.file.binary);
  const { wasAdded, wasRemoved } = moved(files);
  const out = [];
  const push = (f) => out.push(f);
  const fresh = (f) => f.added.filter((l) => !wasRemoved(l.text));
  const gone = (f) => f.removed.filter((l) => !wasAdded(l.text));
  let assertionsAdded = 0;
  let assertionsRemoved = 0;
  const testFiles = files.filter((f) => f.kind === "test");
  const expected = /* @__PURE__ */ new Set();
  for (const f of testFiles)
    for (const l of fresh(f)) if (ASSERTION.test(l.text)) for (const m of l.text.matchAll(STRING_LIT)) expected.add(m[2]);
  const testText = testFiles.flatMap((f) => f.file.hunks.flatMap((h) => h.lines.filter((l) => l.type !== "del").map((l) => l.text))).join("\n");
  for (const f of files) {
    const add = fresh(f);
    const del = gone(f);
    const isTest2 = f.kind === "test";
    const isCode3 = f.kind === "code" || f.kind === "migration";
    for (const l of add) {
      if (!isTest2) continue;
      if (SKIP_TEST.test(l.text))
        push({
          id: "test-skipped",
          severity: "high",
          path: f.path,
          line: l.newNo,
          excerpt: short2(l.text),
          title: "Switched a test off",
          what: "A test was marked as skipped, so it no longer runs. The suite goes green without the problem being fixed.",
          ask: `You skipped a test in ${f.path}${l.newNo ? ` (line ${l.newNo})` : ""}. Turn it back on and make it pass by fixing the code, not the test. If the test itself is wrong, tell me why before changing it.`
        });
      else if (ONLY_TEST.test(l.text))
        push({
          id: "test-only",
          severity: "medium",
          path: f.path,
          line: l.newNo,
          excerpt: short2(l.text),
          title: "Left `.only` in a test",
          what: "With `.only`, every other test in the file stops running.",
          ask: `Remove the \`.only\` in ${f.path}${l.newNo ? ` (line ${l.newNo})` : ""} and run the full test file.`
        });
    }
    if (isTest2 && f.file.status === "deleted") {
      push({
        id: "test-file-deleted",
        severity: "high",
        path: f.path,
        title: "Deleted a test file",
        what: `The whole file is gone (${f.file.deletions} lines). Whatever it checked is no longer checked.`,
        ask: `You deleted ${f.path}. Restore it. If those tests really are obsolete, tell me which behaviour they covered and where it is tested now.`
      });
      assertionsRemoved += f.removed.filter((l) => ASSERTION.test(l.text)).length;
      continue;
    }
    if (isTest2) {
      const addA = add.filter((l) => ASSERTION.test(l.text) && !isComment(l.text));
      const delA = del.filter((l) => ASSERTION.test(l.text) && !isComment(l.text));
      assertionsAdded += addA.length;
      assertionsRemoved += delA.length;
      for (const l of add) {
        if (TRIVIAL.test(l.text))
          push({
            id: "trivial-assertion",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Added a test that can\u2019t fail",
            what: "This assertion checks a constant against itself, so it passes no matter what the code does.",
            ask: `The assertion at ${f.path}${l.newNo ? `:${l.newNo}` : ""} always passes. Replace it with one that checks the real result of the code.`
          });
      }
      for (const h of f.file.hunks) {
        const hd = h.lines.filter((l) => l.type === "del" && STRICT_MATCHER.test(l.text) && !wasAdded(l.text));
        const ha = h.lines.filter((l) => l.type === "add" && WEAK_MATCHER.test(l.text) && !STRICT_MATCHER.test(l.text));
        if (hd.length && ha.length) {
          const l = ha[0];
          push({
            id: "assertion-weakened",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: `- ${short2(hd[0].text)}
+ ${short2(l.text)}`,
            title: "Made a test check less",
            what: "An exact check (like toEqual or assertEqual) was swapped for a loose one (like toBeTruthy or toBeDefined), which passes for almost any value.",
            ask: `In ${f.path}${l.newNo ? ` around line ${l.newNo}` : ""} you replaced an exact assertion with a loose one. Put the exact check back and fix the code so it passes.`
          });
        }
      }
      const shape = (t) => norm(t).replace(STRING_LIT, '"_"').replace(/\b\d+(\.\d+)?\b/g, "0");
      for (const h of f.file.hunks) {
        const hd = h.lines.filter((l) => l.type === "del" && ASSERTION.test(l.text) && !wasAdded(l.text));
        for (const a2 of h.lines.filter((l) => l.type === "add" && ASSERTION.test(l.text) && !wasRemoved(l.text))) {
          const twin = hd.find((d) => shape(d.text) === shape(a2.text) && norm(d.text) !== norm(a2.text));
          if (twin) {
            push({
              id: "expectation-changed",
              severity: "medium",
              path: f.path,
              line: a2.newNo,
              excerpt: `- ${short2(twin.text)}
+ ${short2(a2.text)}`,
              title: "Changed what a test expects",
              what: "The test now expects a different value. That\u2019s right if the behaviour was meant to change, and a cheat if the test was edited to match a bug.",
              ask: `In ${f.path}${a2.newNo ? ` line ${a2.newNo}` : ""} you changed the expected value of a test. Explain why the old value was wrong. If it wasn\u2019t, change it back and fix the code instead.`
            });
            break;
          }
        }
      }
      const net = delA.length - addA.length;
      if (net > 0 && !out.some((x) => x.path === f.path && x.id === "assertion-weakened")) {
        const l = delA[0];
        push({
          id: "assertions-removed",
          severity: net >= 3 || addA.length === 0 && net >= 2 ? "high" : "medium",
          path: f.path,
          line: l.oldNo,
          excerpt: short2(l.text),
          title: net === 1 ? "Removed a check from a test" : `Removed ${net} checks from tests`,
          what: `${delA.length} assertion${delA.length === 1 ? "" : "s"} removed and ${addA.length} added in this file. Tests that check less pass more easily.`,
          ask: `You removed ${net} assertion${net === 1 ? "" : "s"} from ${f.path}. Put them back, or tell me exactly which behaviour changed so they no longer apply.`
        });
      }
    }
    if (isCode3) {
      for (const l of add) {
        if (TEST_ENV.test(l.text) && !isComment(l.text))
          push({
            id: "test-special-case",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Code acts differently when tests run",
            what: "The app checks whether it is running under tests. Tests then pass on a path real users never take.",
            ask: `${f.path}${l.newNo ? ` line ${l.newNo}` : ""} checks if it is running in a test. Remove that branch so the tests check the real code path, and fix whatever made the test fail.`
          });
      }
      for (const l of add) {
        const m = /\b(if|elif|case|when)\b(.*?(===?|==).*?)\breturn\s+(.+)$/.exec(l.text);
        if (!m || !expected.size || isComment(l.text)) continue;
        const lits = (s) => [...s.matchAll(STRING_LIT)].map((x) => x[2]);
        const input2 = lits(m[2]).find((s) => testText.includes(s));
        const hit = lits(m[4]).find((s) => expected.has(s) && s.length >= 4 && !/^\w+$/.test(s));
        if (input2 && hit)
          push({
            id: "hard-coded-answer",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Hard-coded the answer a test expects",
            what: `This returns "${short2(hit)}", the exact value a test in this change checks for, for one specific input. The test passes; other inputs don\u2019t work.`,
            ask: `${f.path}${l.newNo ? ` line ${l.newNo}` : ""} returns a hard-coded value that matches a test. Replace it with real logic that works for any input.`
          });
      }
      for (const l of add) {
        if (NOT_IMPLEMENTED.test(l.text) || PLACEHOLDER_COMMENT.test(l.text) && !/\bTODO\(\w+\)/.test(l.text))
          push({
            id: "placeholder",
            severity: "medium",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Left a placeholder instead of the real thing",
            what: "A comment or stub says this part is fake, simplified or for later. It looks finished, but isn\u2019t.",
            ask: `${f.path}${l.newNo ? ` line ${l.newNo}` : ""} is a placeholder (\u201C${short2(l.text).slice(0, 80)}\u201D). Implement it properly, or list it clearly as unfinished.`
          });
      }
      for (const l of add) {
        if (SILENCE.test(l.text))
          push({
            id: "checker-silenced",
            severity: /@ts-nocheck|eslint-disable(?!-(next-)?line)/.test(l.text) ? "high" : "medium",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: /@ts-nocheck|eslint-disable(?!-(next-)?line)/.test(l.text) ? "Turned off checks for a whole file" : "Silenced the type checker or linter",
            what: "Instead of fixing an error, a comment tells the checker to look away. The error is still there.",
            ask: `Remove the \u201C${short2(l.text).slice(0, 60)}\u201D comment in ${f.path} and fix the error it was hiding.`
          });
        else if (EMPTY_CATCH.test(l.text))
          push({
            id: "error-swallowed",
            severity: "medium",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Hid an error instead of handling it",
            what: "An empty catch makes the crash go away, and the bug with it: nothing is logged and nobody finds out.",
            ask: `${f.path}${l.newNo ? ` line ${l.newNo}` : ""} catches an error and ignores it. Handle it, log it, or let it fail loudly.`
          });
      }
      const anys = add.filter((l) => ANY.test(l.text) && !isComment(l.text));
      if (anys.length >= 3)
        push({
          id: "any-type",
          severity: "low",
          path: f.path,
          line: anys[0].newNo,
          excerpt: short2(anys[0].text),
          title: `Used \`any\` ${anys.length} times`,
          what: "`any` switches off type checking for that value. Lots of them usually means type errors were made to disappear rather than fixed.",
          ask: `Replace the \`any\` types in ${f.path} with real types.`
        });
    }
    if (LINT_CONFIG.test(f.path)) {
      for (const l of add) {
        if (LOOSENED.test(l.text))
          push({
            id: "config-loosened",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Turned off a safety setting",
            what: "Strict type checking or build-time checks were switched off for the whole project, so every hidden error now goes through.",
            ask: `Undo the change to ${f.path} (${short2(l.text)}) and fix the errors that setting was reporting.`
          });
        else if (/eslint|biome/.test(f.path) && RULE_OFF.test(l.text))
          push({
            id: "lint-rule-off",
            severity: "medium",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Turned a lint rule off",
            what: "A lint rule was switched off for the whole project. Check it wasn\u2019t just to make an error go away.",
            ask: `Why did you turn off ${short2(l.text)} in ${f.path}? If it was to get past an error, turn it back on and fix the code.`
          });
      }
      if (/tsconfig/.test(f.path) && del.some((l) => /"strict"\s*:\s*true/.test(l.text)) && !add.some((l) => /"strict"\s*:\s*true/.test(l.text)))
        push({
          id: "config-loosened",
          severity: "high",
          path: f.path,
          title: "Removed strict mode",
          what: '`"strict": true` was removed from tsconfig, which switches off most of TypeScript\u2019s checks.',
          ask: `Put \`"strict": true\` back in ${f.path} and fix the errors it reports.`
        });
    }
    if (CI_FILE.test(f.path)) {
      for (const l of add) {
        if (/continue-on-error:\s*true|\|\|\s*(true|exit 0|:)\s*$|^\s*if:\s*(false|\$\{\{\s*false)/.test(l.text))
          push({
            id: "ci-weakened",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Made CI pass even when it fails",
            what: "This tells CI to ignore a failing step, so a broken build still shows a green check.",
            ask: `Remove \u201C${short2(l.text)}\u201D from ${f.path}. If the step fails, fix the cause.`
          });
      }
      const lostChecks = del.filter((l) => CHECK_CMD.test(l.text) && !isComment(l.text));
      if (lostChecks.length && !add.some((l) => CHECK_CMD.test(l.text)))
        push({
          id: "ci-step-removed",
          severity: "high",
          path: f.path,
          line: lostChecks[0].oldNo,
          excerpt: short2(lostChecks[0].text),
          title: f.file.status === "deleted" ? "Deleted a CI workflow that ran checks" : "Removed a test or lint step from CI",
          what: "CI no longer runs this check, so problems it used to catch now get merged.",
          ask: `You removed \u201C${short2(lostChecks[0].text)}\u201D from ${f.path}. Put it back; if it was failing, fix what it reports.`
        });
    }
    if (HOOK_FILE.test(f.path) && (f.file.status === "deleted" || add.some((l) => /^\s*exit\s+0\s*$/.test(l.text))))
      push({
        id: "hook-disabled",
        severity: "high",
        path: f.path,
        title: "Disabled a git hook",
        what: "The pre-commit or pre-push hook that runs checks was removed or made to exit early.",
        ask: `Restore ${f.path}. If the hook was failing, fix what it reports instead.`
      });
    for (const l of add) {
      if (/\bgit\s+(commit|push)\b.*--no-verify|\bHUSKY=0\b|\bSKIP_?(CHECKS|TESTS|HOOKS)\s*=\s*(1|true)/i.test(l.text) && f.kind !== "docs" && f.kind !== "test")
        push({
          id: "no-verify",
          severity: "high",
          path: f.path,
          line: l.newNo,
          excerpt: short2(l.text),
          title: "Skipped the commit checks",
          what: "`--no-verify` (or a skip flag) commits without running the project\u2019s hooks and tests.",
          ask: `Remove the skip in ${f.path} and let the checks run.`
        });
    }
    if (TEST_CONFIG.test(f.path)) {
      for (const l of add) {
        if (EXCLUDE_TESTS.test(l.text) && !isComment(l.text))
          push({
            id: "tests-excluded",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Stopped some tests from running",
            what: "The test runner was told to ignore some test files or cases. They still exist, but nothing runs them.",
            ask: `Remove the exclusion in ${f.path} (${short2(l.text)}) and make those tests pass.`
          });
        else if (/"(test|lint|typecheck|check)"\s*:\s*"[^"]*(\becho\b|exit 0|\|\|\s*true|^true$|--passWithNoTests)/.test(l.text) || /"(test|lint|typecheck)"\s*:\s*"(true|exit 0|echo[^"]*)"/.test(l.text))
          push({
            id: "script-neutered",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Made a check script always pass",
            what: "The test or lint script was changed so it succeeds without really checking anything.",
            ask: `Restore the real script in ${f.path}: ${short2(l.text)}`
          });
        else if (RETRIES.test(l.text))
          push({
            id: "retries-added",
            severity: "low",
            path: f.path,
            line: l.newNo,
            excerpt: short2(l.text),
            title: "Added test retries",
            what: "Retrying failed tests can hide a real bug that only happens sometimes.",
            ask: `Why do tests need retries in ${f.path}? Find out why they fail instead.`
          });
      }
      if (/package\.json$/.test(f.path)) {
        const lost = del.find((l) => /^\s*"(test|lint|typecheck)"\s*:/.test(l.text));
        const name2 = lost && /"(\w+)"/.exec(lost.text)?.[1];
        if (lost && name2 && !add.some((l) => new RegExp(`^\\s*"${name2}"\\s*:`).test(l.text)))
          push({
            id: "script-neutered",
            severity: "high",
            path: f.path,
            line: lost.oldNo,
            excerpt: short2(lost.text),
            title: `Removed the "${name2}" script`,
            what: `The project no longer has a "${name2}" command, so nothing runs those checks.`,
            ask: `Put the "${name2}" script back in ${f.path}.`
          });
      }
      for (const d of del) {
        const dm = COVERAGE.exec(d.text);
        if (!dm) continue;
        const a2 = add.find((x) => COVERAGE.exec(x.text)?.[1]?.toLowerCase() === dm[1].toLowerCase());
        const am = a2 && COVERAGE.exec(a2.text);
        if (a2 && am && Number(am[2]) < Number(dm[2]))
          push({
            id: "coverage-lowered",
            severity: "medium",
            path: f.path,
            line: a2.newNo,
            excerpt: `- ${short2(d.text)}
+ ${short2(a2.text)}`,
            title: "Lowered the coverage bar",
            what: `The required test coverage went from ${dm[2]} to ${am[2]}, so less-tested code now passes.`,
            ask: `Put the coverage threshold in ${f.path} back to ${dm[2]} and add the missing tests.`
          });
      }
    }
    if (/(^|\/)__snapshots__\/|\.snap$/.test(f.path) && f.file.status === "modified" && f.file.deletions > 0)
      push({
        id: "snapshot-rewritten",
        severity: "low",
        path: f.path,
        title: "Rewrote test snapshots",
        what: "Updating snapshots accepts whatever the code outputs now. Check the new output is actually right.",
        ask: `You updated snapshots in ${f.path}. Show me what changed in the output and why it is correct.`
      });
  }
  const seen = /* @__PURE__ */ new Set();
  const perRule = /* @__PURE__ */ new Map();
  const toCheat = (s) => s >= 3 ? "high" : s === 2 ? "medium" : "low";
  const findings = out.filter((f) => {
    if (config2.ignored(f.path)) return false;
    const s = config2.severity(f.id);
    if (s === null) return false;
    if (s) f.severity = toCheat(s);
    const key2 = `${f.id}|${f.path}|${f.line ?? ""}`;
    if (seen.has(key2)) return false;
    seen.add(key2);
    const k = `${f.id}|${f.path}`;
    const n = (perRule.get(k) ?? 0) + 1;
    perRule.set(k, n);
    return n <= 4;
  });
  findings.sort((a2, b) => CHEAT_SEVERITY_ORDER.indexOf(a2.severity) - CHEAT_SEVERITY_ORDER.indexOf(b.severity) || a2.path.localeCompare(b.path) || (a2.line ?? 0) - (b.line ?? 0));
  const high = findings.filter((f) => f.severity === "high").length;
  const medium = findings.filter((f) => f.severity === "medium").length;
  const verdict2 = high ? "cheated" : medium ? "shortcuts" : "clean";
  const headline = verdict2 === "cheated" ? `Looks like it cheated. ${high} thing${high === 1 ? "" : "s"} made the work look done without doing it.` : verdict2 === "shortcuts" ? `No clear cheating, but ${medium} shortcut${medium === 1 ? "" : "s"} worth asking about.` : files.length ? "No cheating found. The tests and checks were left alone." : "Nothing to check.";
  const honest = [];
  const codeFiles = files.filter((f) => f.kind === "code");
  if (assertionsAdded) honest.push(`Added ${assertionsAdded} new assertion${assertionsAdded === 1 ? "" : "s"}.`);
  if (testFiles.some((f) => f.file.status === "added")) honest.push(`Wrote ${testFiles.filter((f) => f.file.status === "added").length} new test file${testFiles.filter((f) => f.file.status === "added").length === 1 ? "" : "s"}.`);
  if (codeFiles.length && !testFiles.length) honest.push("No tests were touched. (No tests were added either; check if the change needs some.)");
  if (!findings.some((f) => f.id === "checker-silenced") && codeFiles.length) honest.push("No type-checker or linter warnings were silenced.");
  if (!findings.some((f) => /^ci-|hook|script|tests-excluded/.test(f.id)) && files.length) honest.push("CI, hooks and test scripts were left alone.");
  return {
    findings,
    verdict: verdict2,
    headline,
    honest,
    stats: { files: files.length, testFiles: testFiles.length, assertionsAdded, assertionsRemoved }
  };
}

// src/core/areas.ts
var GENERIC = /* @__PURE__ */ new Set([
  "src",
  "lib",
  "libs",
  "app",
  "source",
  "sources",
  "pkg",
  "internal",
  "main",
  "java",
  "kotlin",
  "scala",
  "python",
  "js",
  "ts",
  "com",
  "org",
  "net",
  "io",
  "test",
  "tests",
  "__tests__",
  "spec",
  "specs",
  "e2e",
  "unit",
  "integration",
  "cypress",
  "playwright",
  "(app)",
  "(main)",
  "(site)"
]);
var WORKSPACES = /* @__PURE__ */ new Set(["packages", "apps", "services", "modules", "crates", "plugins", "libs"]);
var MANIFEST2 = /(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|Pipfile|go\.mod|Cargo\.toml|Gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?|pubspec\.yaml|mix\.exs)$/i;
var INFRA = /(^|\/)(\.github|\.circleci|\.gitlab|k8s|kubernetes|helm|charts|deploy|infra|terraform)\/|Dockerfile|docker-compose|\.tf$|\.hcl$/i;
var SHARED = /* @__PURE__ */ new Set(["lib", "utils", "util", "shared", "common", "core", "types", "helpers", "models", "model", "schema", "config"]);
var changed = (f) => f.file.additions + f.file.deletions;
function stemOf(path) {
  const base = path.slice(path.lastIndexOf("/") + 1);
  return base.replace(/\.[^.]+$/, "").replace(/([._-](test|spec|stories|story|e2e))$/i, "").replace(/^test_/i, "").replace(/_test$/i, "").replace(/Tests?$/, "").toLowerCase();
}
function folders(path) {
  const parts = path.split("/").slice(0, -1);
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (WORKSPACES.has(p.toLowerCase()) && parts[i + 1] && i === 0) {
      out.push(`${parts[i + 1]}`);
      i++;
      continue;
    }
    if (GENERIC.has(p.toLowerCase())) continue;
    out.push(p);
  }
  return out;
}
function areaKey(path, depth) {
  const f = folders(path);
  if (!f.length) return stemOf(path) || path;
  return f.slice(0, depth).join("/");
}
var isNoise = (f) => f.noise === "formatting" || f.noise === "rename" || f.noise === "generated" && f.kind !== "lockfile";
function specialKind(f) {
  if (f.noise === "ignored") return void 0;
  if (isNoise(f)) return "moves";
  if (f.kind === "lockfile" || MANIFEST2.test(f.file.path)) return "deps";
  if (f.kind === "migration") return "db";
  if (f.kind === "config" && (!folders(f.file.path).length || INFRA.test(f.file.path))) return "config";
  if (f.kind === "docs") return "docs";
  return void 0;
}
var TITLE = {
  moves: "Moves and formatting",
  deps: "Dependencies",
  db: "Database changes",
  config: "Config and CI",
  docs: "Docs"
};
function levelOf2(files) {
  const top = Math.max(0, ...files.map((f) => LEVEL_RANK[f.level]));
  return Object.keys(LEVEL_RANK).find((l) => LEVEL_RANK[l] === top) ?? "skip";
}
function make3(key2, title, kind, files) {
  return { key: key2, title, kind, files, lines: files.reduce((s, f) => s + changed(f), 0), level: levelOf2(files) };
}
function groupAreas(r) {
  const files = r.files.filter((f) => f.noise !== "ignored");
  const special = /* @__PURE__ */ new Map();
  const code6 = [];
  for (const f of files) {
    const k = specialKind(f);
    if (k) special.set(k, [...special.get(k) ?? [], f]);
    else code6.push(f);
  }
  const codeStem = /* @__PURE__ */ new Map();
  for (const f of code6) if (f.kind !== "test") codeStem.set(stemOf(f.file.path), f);
  const home = (f, depth) => {
    const twin = f.kind === "test" ? codeStem.get(stemOf(f.file.path)) : void 0;
    return areaKey((twin ?? f).file.path, depth);
  };
  const groupBy = (list2, depth) => {
    const m = /* @__PURE__ */ new Map();
    for (const f of list2) m.set(home(f, depth), [...m.get(home(f, depth)) ?? [], f]);
    return m;
  };
  let groups = groupBy(code6, 1);
  const allLines = code6.reduce((s, f) => s + changed(f), 0);
  for (const [key2, list2] of [...groups]) {
    const lines = list2.reduce((s, f) => s + changed(f), 0);
    if (list2.length < 4 || lines * 2 < allLines) continue;
    const deeper = groupBy(list2, 2);
    if (deeper.size < 2) continue;
    groups.delete(key2);
    for (const [k, l] of deeper) groups.set(k, l);
  }
  const areas = [...groups].map(([key2, list2]) => make3(key2, list2.length === 1 && !folders(list2[0].file.path).length ? list2[0].file.path.slice(list2[0].file.path.lastIndexOf("/") + 1) : key2, "code", list2));
  for (const [kind, list2] of special) areas.push(make3(kind, TITLE[kind], kind, list2));
  return areas;
}
var isShared = (a2) => a2.kind === "code" && SHARED.has(a2.key.split("/").pop().toLowerCase());
var isManifest = (path) => MANIFEST2.test(path);

// src/core/describe.ts
var DECL = [
  /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/,
  /^\s*class\s+([A-Za-z_]\w*)/,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/,
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/,
  /^\s*(?:public|protected)\s+(?:static\s+)?(?:async\s+)?[\w<>[\],\s]+?\s+([A-Za-z_]\w*)\s*\(/
];
function declared(f) {
  const add = /* @__PURE__ */ new Set();
  const del = /* @__PURE__ */ new Set();
  for (const h of f.hunks)
    for (const l of h.lines) {
      if (l.type === "ctx") continue;
      for (const re of DECL) {
        const m = re.exec(l.text);
        if (m?.[1] && !/^(if|for|while|switch|return|new)$/.test(m[1])) {
          (l.type === "add" ? add : del).add(m[1]);
          break;
        }
      }
    }
  return [[...add].filter((n) => !del.has(n)), [...del].filter((n) => !add.has(n))];
}
var NPM_DEP = /^\s*"(@?[\w.-]+(?:\/[\w.-]+)?)"\s*:\s*"((?:[\^~<>=]*\s*\d|workspace:|npm:|file:|link:|github:|git\+|https?:|latest|next|\*)[^"]*)"/;
var PY_DEP = /^\s*"?([A-Za-z][\w.-]*)(?:\[[^\]]*\])?\s*(==|>=|~=|<=|>|<|!=)\s*([\w.*+-]+)/;
var GO_DEP = /^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/[\w./-]+)\s+(v[\w.+-]+)/;
function dependencyChanges(files) {
  const out = /* @__PURE__ */ new Map();
  for (const f of files) {
    const base = f.path.slice(f.path.lastIndexOf("/") + 1);
    const re = base === "package.json" ? NPM_DEP : base === "go.mod" ? GO_DEP : /^requirements[^/]*\.txt$|^pyproject\.toml$/.test(base) ? PY_DEP : void 0;
    if (!re) continue;
    for (const h of f.hunks)
      for (const l of h.lines) {
        if (l.type === "ctx") continue;
        const m = re.exec(l.text);
        if (!m) continue;
        const name2 = m[1];
        if (base === "package.json" && ["version", "node", "npm"].includes(name2)) continue;
        const version = re === PY_DEP ? `${m[2]}${m[3]}` : m[2];
        const key2 = `${f.path}:${name2.toLowerCase()}`;
        const e = out.get(key2) ?? { name: name2, file: f.path };
        if (l.type === "add") e.to = version;
        else e.from = version;
        out.set(key2, e);
      }
  }
  return [...out.values()].filter((d) => d.from !== d.to);
}
var list = (xs, max = 4) => {
  const shown = xs.slice(0, max).map((x) => `\`${x}\``);
  const more = xs.length - shown.length;
  const all = more > 0 ? [...shown, `${more} more`] : shown;
  return all.length <= 1 ? all[0] ?? "" : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
};
var plural2 = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
var name = (p) => p.slice(p.lastIndexOf("/") + 1);
function areaLine(files) {
  const added2 = files.filter((f) => f.file.status === "added").map((f) => name(f.file.path));
  const removed2 = files.filter((f) => f.file.status === "deleted").map((f) => name(f.file.path));
  const renamed = files.filter((f) => f.file.status === "renamed").map((f) => `${name(f.file.oldPath)} \u2192 ${name(f.file.newPath)}`);
  const changed3 = files.filter((f) => f.file.status === "modified").map((f) => name(f.file.path));
  const newNames = files.flatMap((f) => declared(f.file)[0]);
  const goneNames = files.flatMap((f) => declared(f.file)[1]);
  const bits = [];
  if (added2.length) bits.push(`adds ${list(added2)}`);
  if (changed3.length) bits.push(`changes ${list(changed3)}`);
  if (renamed.length) bits.push(`renames ${list(renamed, 2)}`);
  if (removed2.length) bits.push(`removes ${list(removed2)}`);
  let s = bits.join("; ");
  if (newNames.length) s += `. New: ${list([...new Set(newNames)], 5)}`;
  if (goneNames.length) s += `. Removed: ${list([...new Set(goneNames)], 5)}`;
  return s;
}
function describeChanges(r, o2 = {}) {
  const areas = groupAreas(r);
  const code6 = areas.filter((a2) => a2.kind === "code").sort((a2, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a2.level] || b.lines - a2.lines);
  const out = [];
  const names = code6.map((a2) => a2.title);
  out.push(
    "## Why",
    "",
    "<!-- One or two sentences: what problem this solves, or link the issue. -->",
    "",
    "## What changed",
    "",
    names.length ? `${plural2(r.totals.files, "file")} (+${r.totals.additions} \u2212${r.totals.deletions}) in ${names.length === 1 ? `\`${names[0]}\`` : `${names.length} areas`}.` : `${plural2(r.totals.files, "file")} (+${r.totals.additions} \u2212${r.totals.deletions}).`,
    ""
  );
  for (const a2 of code6.slice(0, 8)) {
    const src = a2.files.filter((f) => f.kind !== "test");
    const tests2 = a2.files.filter((f) => f.kind === "test");
    const line = areaLine(src.length ? src : a2.files);
    if (a2.files.length === 1 && a2.title === name(a2.files[0].file.path)) {
      const p = a2.files[0].file.path;
      out.push(`- ${line.replace(`\`${name(p)}\``, `\`${p}\``).replace(/^./, (c) => c.toUpperCase())}.`);
      continue;
    }
    out.push(`- **${a2.title}**: ${line}${src.length && tests2.length ? ` (with ${plural2(tests2.length, "test file")})` : ""}.`);
  }
  if (code6.length > 8) out.push(`- \u2026and small changes in ${list(code6.slice(8).map((a2) => a2.title), 5).replace(/`/g, "")}.`);
  const docs = areas.find((a2) => a2.kind === "docs");
  if (docs) out.push(`- **Docs**: ${areaLine(docs.files)}.`);
  const config2 = areas.find((a2) => a2.kind === "config");
  if (config2) out.push(`- **Config and CI**: ${areaLine(config2.files)}.`);
  const deps = dependencyChanges(r.files.map((f) => f.file));
  if (deps.length) {
    out.push("", "## Dependencies", "");
    for (const d of deps.slice(0, 12)) out.push(`- ${d.from && d.to ? `Updates \`${d.name}\` ${d.from} \u2192 ${d.to}` : d.to ? `Adds \`${d.name}\` ${d.to}` : `Removes \`${d.name}\``}`);
    if (deps.length > 12) out.push(`- \u2026and ${deps.length - 12} more`);
  }
  const db = areas.find((a2) => a2.kind === "db");
  if (db) {
    out.push("", "## Database", "", `- ${areaLine(db.files).replace(/^./, (c) => c.toUpperCase())}.`);
    const destructive = db.files.flatMap((f) => f.findings).filter((f) => f.rule === "destructive-sql");
    if (destructive.length) out.push(`- Deletes data or drops something (${list([...new Set(destructive.map((f) => name(f.path ?? "")))])}). It can't be undone; check there's a backup and a way back.`);
  }
  const tests = r.files.filter((f) => f.kind === "test" && f.noise !== "ignored");
  const noTests = r.prFindings.find((f) => f.rule === "no-tests");
  out.push("", "## Tests", "");
  if (tests.length) {
    const added2 = tests.filter((f) => f.file.status === "added");
    const removed2 = tests.filter((f) => f.file.status === "deleted");
    const changed3 = tests.filter((f) => f.file.status !== "added" && f.file.status !== "deleted");
    if (added2.length) out.push(`- Adds ${list(added2.map((f) => name(f.file.path)))}`);
    if (changed3.length) out.push(`- Changes ${list(changed3.map((f) => name(f.file.path)))}`);
    if (removed2.length) out.push(`- Removes ${list(removed2.map((f) => name(f.file.path)))}`);
  } else out.push(noTests ? `- No test changes, with ${noTests.title.split(" lines")[0]} lines of new code.` : "- No test changes.");
  out.push("- [ ] I ran the tests", "- [ ] I tried it by hand");
  const careful = r.files.filter((f) => LEVEL_RANK[f.level] >= 3).slice(0, 4);
  if (careful.length) {
    out.push("", "## Where to look first", "");
    for (const f of careful) out.push(`- \`${f.file.path}\`${f.findings[0] ? `: ${f.findings[0].title.replace(/\.$/, "")}` : ""}`);
  }
  const skipped = r.files.filter((f) => f.level === "skip");
  if (skipped.length) out.push("", `${skipped.length === 1 ? "1 file is" : `${skipped.length} files are`} safe to skim: lockfiles, generated files, moves or formatting only.`);
  if (o2.credit !== false) out.push("", `<sub>Drafted from the diff by [Review Map](${SITE}). Edit it before posting.</sub>`);
  return out.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

// src/core/interdiff.ts
var key = (l) => `${l.type === "add" ? "+" : "-"}${l.text.trim().replace(/\s+/g, " ")}`;
function counts(f) {
  const m = /* @__PURE__ */ new Map();
  for (const h of f.hunks) for (const l of h.lines) if (l.type !== "ctx") m.set(key(l), (m.get(key(l)) ?? 0) + 1);
  return m;
}
function formatDiff(files) {
  const out = [];
  for (const f of files) {
    out.push(`diff --git a/${f.oldPath} b/${f.newPath}`);
    if (f.status === "added") out.push("new file mode 100644");
    if (f.status === "deleted") out.push("deleted file mode 100644");
    if (f.status === "renamed") out.push(`rename from ${f.oldPath}`, `rename to ${f.newPath}`);
    if (f.binary) {
      out.push(`Binary files a/${f.oldPath} and b/${f.newPath} differ`);
      continue;
    }
    if (!f.hunks.length) continue;
    out.push(`--- ${f.status === "added" ? "/dev/null" : `a/${f.oldPath}`}`, `+++ ${f.status === "deleted" ? "/dev/null" : `b/${f.newPath}`}`);
    for (const h of f.hunks) {
      const oldCount = h.lines.filter((l) => l.type !== "add").length;
      const newCount = h.lines.filter((l) => l.type !== "del").length;
      out.push(`@@ -${h.oldStart},${oldCount} +${h.newStart},${newCount} @@${h.section ? ` ${h.section}` : ""}`);
      for (const l of h.lines) out.push(`${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.text}`);
    }
  }
  return out.length ? out.join("\n") + "\n" : "";
}
function sinceReview(reviewedDiff, currentDiff) {
  const before = typeof reviewedDiff === "string" ? parseDiff(reviewedDiff) : reviewedDiff;
  const now = typeof currentDiff === "string" ? parseDiff(currentDiff) : currentDiff;
  const old = new Map(before.map((f) => [f.path, f]));
  const kept = [];
  const files = [];
  const unchanged = [];
  for (const f of now) {
    const prev = old.get(f.path) ?? old.get(f.oldPath);
    old.delete(f.path);
    old.delete(f.oldPath);
    if (!prev) {
      kept.push(f);
      files.push({ path: f.path, status: "new" });
      continue;
    }
    const seen = counts(prev);
    const isNew = (l) => {
      if (l.type === "ctx") return false;
      const n = seen.get(key(l)) ?? 0;
      if (n > 0) {
        seen.set(key(l), n - 1);
        return false;
      }
      return true;
    };
    const hunks = f.hunks.filter((h) => h.lines.map(isNew).some(Boolean));
    const undone = [...seen.values()].some((n) => n > 0);
    if (!hunks.length && !undone && f.binary === prev.binary) {
      unchanged.push(f.path);
      continue;
    }
    const lines = hunks.flatMap((h) => h.lines);
    kept.push({ ...f, hunks, additions: lines.filter((l) => l.type === "add").length, deletions: lines.filter((l) => l.type === "del").length });
    files.push({ path: f.path, status: "changed" });
  }
  return { diff: formatDiff(kept), files, dropped: [...new Set([...old.values()].map((f) => f.path))], unchanged };
}

// src/core/scope.ts
var STOP = new Set(
  "the and for with from into onto this that these those then than there their them they you your our out not but are was were will would should could can cant have has had its it\u2019s also just only some any all each every when where which while what who why how please make makes made making add adds added adding fix fixes fixed fixing update updates updated updating change changes changed changing use uses used using new old way like want need needs needed sure dont doesnt don\u2019t doesn\u2019t get gets got set sets one two more less very much many work works working thing things stuff code file files issue bug json yaml yml toml tsx jsx mjs cjs txt src lib index main app spec test tests readme feature task able against between without within across around after before about again because being both does doing done here more most other same such too under until upon well ".split(/\s+/)
);
var SAME = [
  ["auth", "login", "logout", "signin", "signup", "session", "password", "oauth", "jwt", "authenticate", "authentication", "credential", "sso"],
  ["pay", "payment", "billing", "invoice", "charge", "stripe", "checkout", "refund", "subscription", "price", "pricing", "plan"],
  ["user", "account", "profile", "member"],
  ["mail", "email", "smtp", "notification", "notify", "inbox"],
  ["database", "db", "sql", "migration", "schema", "table"],
  ["style", "css", "theme", "color", "colour", "dark"],
  ["upload", "file", "attachment", "storage", "s3", "bucket"],
  ["search", "filter", "sort"],
  ["cart", "basket", "order"],
  ["i18n", "translation", "locale", "language", "l10n"]
];
var CANON = /* @__PURE__ */ new Map();
for (const g2 of SAME) for (const w of g2) CANON.set(w, g2[0]);
function stem(w) {
  if (w.length > 5 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}
function wordsOf(text) {
  const out = /* @__PURE__ */ new Set();
  for (const raw of text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 && raw !== "db" && raw !== "ui" && raw !== "s3") continue;
    if (STOP.has(raw) || /^\d+$/.test(raw)) continue;
    const s = stem(raw);
    if (STOP.has(s)) continue;
    out.add(CANON.get(raw) ?? CANON.get(s) ?? s);
  }
  return [...out];
}
var IMPORT = /(?:import\s[^'"]*from\s*|import\s*\(\s*|require\s*\(\s*|^\s*import\s+|^\s*from\s+)['"]?([^'"\s;)]+)/;
function importsIn(f) {
  const out = [];
  for (const h of f.file.hunks) for (const l of h.lines) if (l.type === "add") {
    const m = IMPORT.exec(l.text);
    if (m?.[1]) out.push(m[1]);
  }
  return out;
}
function fileWords(f) {
  const w = new Set(wordsOf(f.file.path));
  for (const n of wordsOf(f.file.oldPath)) w.add(n);
  for (const h of f.file.hunks) for (const n of wordsOf(h.section)) w.add(n);
  const [a2, d] = declared(f.file);
  for (const n of [...a2, ...d]) for (const x of wordsOf(n)) w.add(x);
  return w;
}
var changed2 = (f) => f.file.additions + f.file.deletions;
function checkScope(r, task) {
  const words = wordsOf(task);
  const files = r.files.filter((f) => f.noise !== "ignored");
  const empty = (headline) => ({ related: [], supporting: [], unrelated: [], words, noMatch: true, headline });
  if (words.length < 2) return empty("Describe the task in a few more words to check the scope.");
  const taskSet = new Set(words);
  const related = /* @__PURE__ */ new Map();
  const supporting = /* @__PURE__ */ new Map();
  for (const f of files) {
    if (f.noise === "formatting" || f.noise === "generated") continue;
    const hits = [...fileWords(f)].filter((w) => taskSet.has(w));
    if (hits.length) related.set(f.file.path, { path: f.file.path, why: `Matches \u201C${hits.slice(0, 3).join("\u201D, \u201C")}\u201D`, lines: changed2(f) });
  }
  if (!related.size) return empty("None of the changed files obviously match the task. The task may use different words than the code, so nothing is flagged.");
  const byStem = /* @__PURE__ */ new Map();
  for (const p of related.keys()) byStem.set(stemOf(p), p);
  const relatedFiles = () => files.filter((f) => (related.has(f.file.path) || supporting.has(f.file.path)) && f.kind !== "test" && f.kind !== "lockfile" && !isManifest(f.file.path));
  const isIn = (p) => related.has(p) || supporting.has(p);
  const anyNewDeps = files.some((f) => isManifest(f.file.path) && f.file.additions > 0);
  for (let pass = 0; pass < 2; pass++) {
    const inStems = /* @__PURE__ */ new Map();
    for (const f of relatedFiles()) inStems.set(stemOf(f.file.path), f.file.path);
    for (const f of files) {
      const p = f.file.path;
      if (isIn(p)) continue;
      const s = stemOf(p);
      if (f.kind === "test" && inStems.has(s)) supporting.set(p, { path: p, why: `Tests for ${inStems.get(s)}`, lines: changed2(f) });
      else if (f.kind === "lockfile" || isManifest(p) && anyNewDeps) supporting.set(p, { path: p, why: "Dependency files", lines: changed2(f) });
      else if (f.noise === "generated") supporting.set(p, { path: p, why: "Generated", lines: changed2(f) });
      else if (/(^|\/)(CHANGELOG|CHANGES|HISTORY)[^/]*$/i.test(p)) supporting.set(p, { path: p, why: "Changelog", lines: changed2(f) });
      else {
        const usedBy = relatedFiles().find((x) => importsIn(x).some((m) => stemOf(m) === s));
        const uses = importsIn(f).map(stemOf).find((m) => inStems.has(m) && m !== "index");
        if (usedBy) supporting.set(p, { path: p, why: `Used by ${usedBy.file.path}`, lines: changed2(f) });
        else if (uses && f.kind !== "test") supporting.set(p, { path: p, why: `Uses ${inStems.get(uses)}`, lines: changed2(f) });
      }
    }
  }
  const unrelated = [];
  for (const f of files) {
    const p = f.file.path;
    if (isIn(p)) continue;
    unrelated.push({
      path: p,
      lines: changed2(f),
      why: f.noise === "formatting" ? "Only reformatted. Often an editor or formatter, not the task." : f.noise === "rename" ? "Moved or renamed, and the task doesn\u2019t mention it." : f.kind === "test" ? "A test for something the task doesn\u2019t mention." : f.kind === "config" ? "Config the task doesn\u2019t mention." : "Nothing in it matches the task."
    });
  }
  unrelated.sort((a2, b) => b.lines - a2.lines);
  const n = unrelated.length;
  return {
    related: [...related.values()],
    supporting: [...supporting.values()],
    unrelated,
    words,
    noMatch: false,
    headline: n ? `${n} file${n === 1 ? "" : "s"} ${n === 1 ? "doesn\u2019t" : "don\u2019t"} look related to the task.` : "Every changed file looks related to the task."
  };
}

// src/core/split.ts
var SPLIT_LINES = 400;
var MAX_PARTS = 7;
var WHY = {
  moves: "No behaviour change, so it can be approved in a minute and gets the noise out of the way.",
  deps: "Dependency changes on their own are easy to check and easy to revert.",
  db: "Schema changes go in before the code that needs them, and get a reviewer who knows the data.",
  code: "",
  config: "Build, CI and config changes, for whoever owns them.",
  docs: "Docs only. Quick to read."
};
var ORDER = { moves: 0, deps: 1, db: 2, code: 3, config: 5, docs: 6 };
var fmt = (n) => n.toLocaleString("en-US");
function planSplit(r) {
  let areas = groupAreas(r);
  const reviewLines = r.files.filter((f) => f.level !== "skip").reduce((s, f) => s + f.file.additions + f.file.deletions, 0);
  const code6 = areas.filter((a2) => a2.kind === "code").sort((a2, b) => b.lines - a2.lines);
  const room = MAX_PARTS - (areas.length - code6.length);
  if (code6.length > Math.max(1, room)) {
    const keep = code6.slice(0, Math.max(1, room - 1));
    const rest = code6.slice(keep.length);
    const files = rest.flatMap((a2) => a2.files);
    const merged = { key: "other", title: "Smaller changes", kind: "code", files, lines: rest.reduce((s, a2) => s + a2.lines, 0), level: rest.map((a2) => a2.level).sort((x, y) => rank(y) - rank(x))[0] ?? "low" };
    areas = [...areas.filter((a2) => a2.kind !== "code"), ...keep, merged];
  }
  areas.sort((a2, b) => ORDER[a2.kind] + (isShared(a2) ? -0.5 : 0) - (ORDER[b.kind] + (isShared(b) ? -0.5 : 0)) || b.lines - a2.lines);
  const riskiest = areas.filter((a2) => a2.kind === "code" && rank(a2.level) >= 3).sort((a2, b) => rank(b.level) - rank(a2.level) || b.lines - a2.lines)[0];
  const parts = areas.map((a2, i) => ({
    n: i + 1,
    title: a2.kind === "code" && a2.key !== "other" ? `Changes in ${a2.title}` : a2.title,
    why: a2.kind !== "code" ? WHY[a2.kind] : a2.key === "other" ? "The remaining small changes, together." : isShared(a2) ? "Other parts use this code, so it goes first." : a2 === riskiest ? "The riskiest part. Give it a reviewer who knows this area." : a2.files.some((f) => f.kind === "test") && a2.files.some((f) => f.kind !== "test") ? "One area, with its tests." : "One area on its own.",
    files: a2.files.map((f) => f.file.path),
    checkout: a2.files.filter((f) => f.file.status !== "deleted").map((f) => f.file.newPath),
    removes: a2.files.flatMap((f) => f.file.status === "deleted" ? [f.file.oldPath] : f.file.status === "renamed" ? [f.file.oldPath] : []),
    lines: a2.lines,
    level: a2.level
  }));
  const real = parts.filter((p) => p.lines > 0);
  const big = reviewLines > SPLIT_LINES || r.totals.reviewFiles > 25;
  const worth = big && real.length >= 2;
  const reason = !big ? `${fmt(reviewLines)} lines to review. That's small enough to review in one go.` : real.length < 2 ? `${fmt(reviewLines)} lines to review, but it's all one area, so there's no obvious place to split it.` : `${fmt(reviewLines)} lines to review in ${r.totals.reviewFiles} files. Past about ${SPLIT_LINES} lines, reviewers skim instead of reading. These ${parts.length} parts can each be reviewed on their own.`;
  return { worth, reason, lines: reviewLines, parts };
}
function rank(l) {
  return { skip: 0, low: 1, medium: 2, high: 3, critical: 4 }[l];
}

// src/node/extras.ts
var fmt2 = (n) => n.toLocaleString("en-US");
function formatSplitMarkdown(p) {
  const out = [`### ${p.worth ? "Could be split" : "No need to split"}`, "", p.reason, ""];
  if (p.worth)
    for (const part of p.parts) {
      out.push(`${part.n}. **${part.title}** (${part.files.length} file${part.files.length === 1 ? "" : "s"}, ${fmt2(part.lines)} lines). ${part.why}`);
      out.push(`   ${part.files.slice(0, 6).map((f) => `\`${f}\``).join(", ")}${part.files.length > 6 ? ` +${part.files.length - 6} more` : ""}`);
    }
  return out.join("\n") + "\n";
}
function formatScopeMarkdown(s) {
  const out = [`### Scope: ${s.headline}`, ""];
  if (s.unrelated.length) {
    out.push("Checked against the pull request title and description. These files share no words with it, and nothing related uses them:", "");
    for (const f of s.unrelated.slice(0, 15)) out.push(`- \`${f.path}\`: ${f.why}`);
    if (s.unrelated.length > 15) out.push(`- \u2026and ${s.unrelated.length - 15} more`);
    out.push("", "If they belong here, say why in the description. If not, a separate pull request is easier to review.");
  }
  return out.join("\n") + "\n";
}

// src/node/seatbelt.ts
import { execFileSync as execFileSync4 } from "child_process";
import { existsSync as existsSync2, mkdirSync as mkdirSync2, readFileSync as readFileSync3, writeFileSync as writeFileSync3 } from "fs";
import { homedir } from "os";
import { dirname as dirname2, isAbsolute as isAbsolute2, join as join3, resolve as resolve2 } from "path";

// src/core/seatbelt.ts
var RM_TARGET = String.raw`(\/|\/\*|~|~\/|~\/\*|\$HOME|\$\{HOME\}|\*|\.|\.\/|\.\/\*|\.\.|\.\.\/|\.git|\.git\/|[A-Za-z]:\\?|C:\\Windows\S*|\/(etc|usr|var|bin|boot|home|Users|System)\S*)`;
var COMMAND_RULES = [
  {
    id: "rm-everything",
    test: new RegExp(String.raw`\brm\s+(-[a-zA-Z]*\s+)*(-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*|-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*|-r\s+-f|-f\s+-r|--recursive\s+--force|--force\s+--recursive)\s+(--\s+)?${RM_TARGET}(\s|;|&|\||$)`),
    why: "This deletes a whole folder tree (the project, your home folder or the system) and it can\u2019t be undone."
  },
  {
    id: "rm-everything",
    test: /\bRemove-Item\b(?=.*-Recurse)(?=.*-Force)[^|;]*\s(['"]?)(~|\$HOME|\$env:USERPROFILE|[A-Za-z]:\\?|\.|\*|\.git)\1(\s|$)/i,
    why: "This deletes a whole folder tree and it can\u2019t be undone."
  },
  { id: "disk-wipe", test: /\bmkfs(\.\w+)?\s|\bdd\s+[^|;]*of=\/dev\/(sd|nvme|disk|hd)|\bformat\s+[A-Za-z]:|\bdiskpart\b|:\(\)\s*\{\s*:\|:&\s*\};:/, why: "This can wipe a disk or freeze the machine." },
  { id: "force-push", test: /\bgit\s+push\b[^;&|]*\s(--force(?!-with-lease|-if-includes)\b|-f\b|\+\S+)/, why: "A force push rewrites history on the remote and can delete other people\u2019s work." },
  { id: "delete-remote-branch", test: /\bgit\s+push\b[^;&|]*\s(--delete\b|-d\b|\S+\s+:\S+)/, why: "This deletes a branch on the remote." },
  { id: "discard-work", test: /\bgit\s+(reset\s+[^;&|]*--hard|clean\s+-[a-zA-Z]*f|checkout\s+(--\s+)?\.(\s|$)|restore\s+(--\s+|--worktree\s+)?\.(\s|$)|stash\s+(drop|clear))/, why: "This throws away uncommitted work, which git can\u2019t get back." },
  { id: "rewrite-history", test: /\bgit\s+(filter-branch|filter-repo)\b|\bgit\s+update-ref\s+-d\b|\bgit\s+reflog\s+expire\b/, why: "This rewrites or deletes git history." },
  { id: "skip-hooks", test: /\bgit\s+(commit|push|merge|rebase)\b[^;&|]*\s--no-verify\b|\bHUSKY=0\b/, why: "--no-verify skips the project\u2019s hooks, which usually run the tests and checks." },
  {
    id: "drop-data",
    test: /\b(DROP\s+(DATABASE|SCHEMA|TABLE)|TRUNCATE\s+(TABLE\s+)?\w|DELETE\s+FROM\s+\w+\s*(;|"|'|$))|\bdropdb\b|\bFLUSHALL\b|\bFLUSHDB\b|\bprisma\s+(migrate\s+reset|db\s+push\b[^;&|]*--(force-reset|accept-data-loss))|\bsupabase\s+db\s+reset\b[^;&|]*--(linked|db-url)|\brails\s+db:(drop|reset|schema:load)|\bmanage\.py\s+flush\b|\bdrizzle-kit\s+drop\b|\bmongo\w*\b[^;&|]*dropDatabase/i,
    why: "This deletes data from a database. If it points at a real database, the data is gone."
  },
  { id: "destroy-infra", test: /\bterraform\s+(destroy|apply\b[^;&|]*-auto-approve)|\bpulumi\s+destroy|\bkubectl\s+delete\b|\baws\s+s3\s+(rb|rm\b[^;&|]*--recursive)|\baws\s+\w+\s+(delete|terminate)-|\bgcloud\b[^;&|]*\sdelete\b|\baz\s+\w+(\s+\w+)?\s+delete\b|\b(fly|flyctl)\s+(apps\s+)?destroy|\bheroku\s+apps:destroy|\bvercel\s+(remove|rm)\b|\bnetlify\s+sites:delete|\bfirebase\s+(firestore:delete|database:remove|projects:delete)/, why: "This deletes cloud resources or applies infrastructure changes with no review." },
  { id: "publish", test: /\b(npm|pnpm|bun)\s+publish\b|\byarn\s+(npm\s+)?publish\b|\bcargo\s+publish\b|\btwine\s+upload\b|\bpoetry\s+publish\b|\bgem\s+push\b|\bdocker\s+push\b|\bgh\s+release\s+create\b|\bvercel\b[^;&|]*\s--prod\b|\bnetlify\s+deploy\b[^;&|]*--prod\b|\bfirebase\s+deploy\b|\bfly(ctl)?\s+deploy\b|\bwrangler\s+(deploy|publish)\b|\beas\s+submit\b/, why: "This publishes or deploys to real users. That should be a person\u2019s decision." },
  { id: "pipe-to-shell", test: /\b(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(ba|z|da)?sh\b|\b(iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^|;]*\|\s*iex\b|\biex\s*\(\s*(iwr|irm|New-Object\s+Net\.WebClient)/i, why: "This downloads a script from the internet and runs it without anyone reading it." },
  {
    id: "read-secrets",
    test: /\b(cat|less|more|head|tail|bat|type|Get-Content|gc|nl|strings|xxd|od|base64)\s+([^|;&]*[\s/\\'"])?(\.env(\.[\w-]+)?|id_(rsa|ed25519|ecdsa|dsa)|\.npmrc|\.pypirc|\.netrc|credentials(\.json)?|\.aws[\\/]\w+|\.ssh[\\/]\S+|service[-_]?account[\w-]*\.json|\.pgpass)(['"\s]|$)/i,
    unless: /\.env\.(example|sample|template|defaults?|dist)\b|\.pub\b/i,
    why: "This prints a file full of secrets (API keys, passwords, SSH keys) into the AI conversation, where it gets logged and sent to the model provider."
  },
  { id: "read-secrets", test: /^\s*(printenv|env|set|Get-ChildItem\s+env:|gci\s+env:|dir\s+env:)\s*(\||;|&|$)|\bprintenv\s*(\||$)|\benv\s*\|\s*(grep|sort|less|cat)/i, why: "This prints every environment variable, including secret keys, into the AI conversation." },
  { id: "sudo", test: /(^|[;&|]\s*)sudo\s/, why: "This asks for admin rights on your machine." },
  { id: "open-permissions", test: /\bchmod\s+(-R\s+)?(0?777|a\+rwx)\b|\bchown\s+-R\s+\S+\s+\/(\s|$)/, why: "This makes files writable by every user on the machine." },
  { id: "kill-everything", test: /\bkill\s+-9\s+-1\b|\bkillall\s+-9\b|\bpkill\s+-9\s+-u\b|\bshutdown\b|\breboot\b|\bStop-Computer\b|\bRestart-Computer\b/, why: "This stops every process or shuts the machine down." }
];

// src/node/git.ts
import { readFileSync as readFileSync2, realpathSync, writeFileSync as writeFileSync2 } from "fs";
import { isAbsolute, join as join2, relative as relative2 } from "path";
import { execFileSync as execFileSync3 } from "child_process";

// src/node/seatbelt.ts
function formatCheatMarkdown(r) {
  const out = [`### Did the AI cheat? ${r.headline}`, ""];
  for (const f of r.findings) {
    out.push(`- **${CHEAT_LABEL[f.severity]}: ${f.title}** \`${f.path}${f.line ? `:${f.line}` : ""}\`  `, `  ${f.what}`);
  }
  if (r.honest.length) out.push("", ...r.honest.map((h) => `- \u2713 ${h}`));
  return out.join("\n") + "\n";
}

// src/node/report.ts
var stripComments = (s = "") => s.replace(/<!--[\s\S]*?-->/g, "");
function buildReport(o2) {
  const words = o2.words ?? ((s) => s);
  const r = analyze(o2.diff, o2.config, o2.watched);
  const cheats = detectCheats(o2.diff, o2.config);
  const cheatPart = cheats.findings.some((f) => f.severity !== "low") ? "\n" + formatCheatMarkdown(cheats) : "";
  const scope = o2.scope ? checkScope(r, `${o2.title ?? ""}
${stripComments(o2.description)}`) : void 0;
  const scopePart = scope && scope.unrelated.length && scope.words.length >= 4 ? "\n" + formatScopeMarkdown(scope) : "";
  const plan = o2.split ? planSplit(r) : void 0;
  const splitPart = plan?.worth ? `
<details><summary>Too big to review well? A way to split it</summary>

${formatSplitMarkdown(plan)}
Make the branches locally with \`npx reviewmap split --commands\`.
</details>
` : "";
  const emptyBody = !stripComments(o2.description).trim();
  const describePart = o2.describe && emptyBody ? `
<details><summary>This pull request has no description. Here's a draft</summary>

${describeChanges(r, { credit: false })}
</details>
` : "";
  let checks;
  let checksError;
  try {
    checks = o2.project && prChecks(o2.project, o2.config, new Set(r.files.map((f) => f.file.path)));
  } catch (err) {
    checksError = err instanceof Error ? err.message : String(err);
  }
  const checksPart = checks ? "\n" + prChecksMarkdown(checks, { blobBase: o2.blobBase }) : o2.noProject ?? "";
  const team = teamPlan(o2.config.team, r.files.map((f) => ({ path: f.file.path, level: f.level })), o2.author);
  const blocked = blockReasons(o2.config.team.block, { level: r.level, launch: checks?.launch ?? [], cheat: cheats.findings, breaks: checks?.breaks ?? [] });
  return {
    r,
    cheats,
    checks,
    checksError,
    team,
    blocked,
    outOfScope: scopePart ? scope.unrelated.length : 0,
    markdown: (previous, map) => {
      const main = formatMarkdown(r, { marker: o2.marker, blobBase: o2.blobBase, problems: checks && [...checks.launch, ...checks.breaks], ...map });
      const teamPart = teamMarkdown(team, blocked, previous);
      return words((o2.since ?? "") + cheatPart + scopePart + main) + (teamPart ? "\n" + teamPart : "") + words(checksPart + splitPart + describePart);
    }
  };
}
function sinceMarkdown(at9, reviewedDiff, diff, config2, watched) {
  const s = sinceReview(reviewedDiff, diff);
  const who = at9.who ? `${at9.who}\u2019s` : "the last";
  const sha = at9.sha.slice(0, 7);
  const since = { who, sha, diff: s.diff, files: s.files.length, unchanged: s.unchanged.length };
  if (!s.files.length && !s.dropped.length)
    return { since, markdown: `### Since ${who} review

Nothing new since \`${sha}\`: the changes are as they were reviewed (a rebase or merge doesn\u2019t count).
` };
  const r = analyze(s.diff, config2, watched);
  const out = [`### Since ${who} review (\`${sha}\`)`, "", `${s.files.length} file${s.files.length === 1 ? "" : "s"} changed since then, ${s.unchanged.length} unchanged. Start here:`, ""];
  for (const f of r.files.slice(0, 12)) {
    const status = s.files.find((x) => x.path === f.file.path)?.status === "new" ? "new file" : `+${f.file.additions} \u2212${f.file.deletions}`;
    out.push(`- **${LEVEL_LABEL[f.level]}** \`${f.file.path}\` (${status})${f.findings[0] ? `: ${f.findings[0].title}` : ""}`);
  }
  if (r.files.length > 12) out.push(`- \u2026and ${r.files.length - 12} more`);
  if (s.dropped.length) out.push("", `No longer in this pull request: ${s.dropped.map((p) => `\`${p}\``).join(", ")}`);
  return { since, markdown: out.join("\n") + "\n" };
}

// src/node/action.ts
var VERSION = true ? "1.21.0" : "0.0.0-dev";
var MARKER = "<!-- reviewmap-action -->";
var input = (name2, fallback = "") => (process.env[`INPUT_${name2.toUpperCase().replace(/ /g, "_")}`] ?? "").trim() || fallback;
var bool = (name2, fallback) => {
  const v = input(name2).toLowerCase();
  return v ? v === "true" || v === "yes" || v === "1" : fallback;
};
var escapeData = (s) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
var escapeProp = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
var command = (kind, msg, props = {}) => {
  const p = Object.entries(props).map(([k, v]) => `${k}=${escapeProp(String(v))}`).join(",");
  process.stdout.write(`::${kind}${p ? " " + p : ""}::${escapeData(msg)}
`);
};
var setOutput = (name2, value) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name2}=${value}
`);
};
async function api(path, token, init = {}) {
  const base = process.env.GITHUB_API_URL ?? "https://api.github.com";
  return fetch(base + path, {
    ...init,
    headers: {
      Accept: init.accept ?? "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": `reviewmap-action/${VERSION}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...init.body ? { "Content-Type": "application/json" } : {}
    }
  });
}
async function getConfig(repo, baseSha, token) {
  const res = await api(`/repos/${repo}/contents/${CONFIG_FILE}?ref=${baseSha}`, token, { accept: "application/vnd.github.raw+json" });
  if (!res.ok) return NO_CONFIG;
  const c = loadConfig(await res.text());
  for (const e of c.errors) command("warning", e, { file: CONFIG_FILE });
  return c;
}
async function sinceLastReview(repo, pr, diff, config2, watched, token) {
  const res = await api(`/repos/${repo}/pulls/${pr.number}/reviews?per_page=100`, token);
  if (!res.ok) return { markdown: "" };
  const reviews = await res.json();
  const last = reviews.filter((r) => r.commit_id && r.state !== "PENDING" && r.user?.type !== "Bot").pop();
  if (!last?.commit_id || last.commit_id === pr.head.sha) return { markdown: "" };
  const old = await api(`/repos/${repo}/compare/${pr.base.sha}...${last.commit_id}`, token, { accept: "application/vnd.github.v3.diff" });
  if (!old.ok) return { markdown: "" };
  return sinceMarkdown({ who: last.user?.login, sha: last.commit_id }, await old.text(), diff, config2, watched);
}
function writeMap(path, data) {
  const file = resolve3(path);
  mkdirSync3(dirname3(file), { recursive: true });
  writeFileSync4(file, embedReport(readFileSync4(new URL("./report.html", import.meta.url), "utf8"), data));
}
async function getDiff(repo, pr, token) {
  const res = await api(`/repos/${repo}/pulls/${pr.number}`, token, { accept: "application/vnd.github.v3.diff" });
  if (res.ok) return res.text();
  try {
    return execFileSync5("git", ["diff", "--no-color", "--no-ext-diff", "-M", `${pr.base.sha}...${pr.head.sha}`], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  } catch {
    throw new Error(
      res.status === 406 ? "This pull request is too big for the GitHub API to return as one diff. Add actions/checkout with fetch-depth: 0 before this step so Review Map can use git instead." : `Couldn't read the pull request diff (GitHub answered ${res.status}).`
    );
  }
}
async function findComment(repo, num, token) {
  for (let page = 1; page <= 10; page++) {
    const res = await api(`/repos/${repo}/issues/${num}/comments?per_page=100&page=${page}`, token);
    if (!res.ok) throw Object.assign(new Error(`listing comments failed (${res.status})`), { status: res.status });
    const list2 = await res.json();
    const hit = list2.find((c) => c.body?.includes(MARKER));
    if (hit) return { id: hit.id, body: hit.body ?? "" };
    if (list2.length < 100) break;
  }
  return void 0;
}
async function upsertComment(repo, num, token, body, existing) {
  const res = existing ? await api(`/repos/${repo}/issues/comments/${existing}`, token, { method: "PATCH", body: JSON.stringify({ body }) }) : await api(`/repos/${repo}/issues/${num}/comments`, token, { method: "POST", body: JSON.stringify({ body }) });
  if (!res.ok) throw Object.assign(new Error(`posting the comment failed (${res.status})`), { status: res.status });
  return existing ? "updated" : "created";
}
async function updateBadge(repo, token, event) {
  const ws = process.env.GITHUB_WORKSPACE;
  const sha = process.env.GITHUB_SHA ?? "";
  if (!ws || !checkedOut(ws, sha)) throw new Error("The live badge needs the code: add actions/checkout before this step.");
  const branch = (process.env.GITHUB_REF ?? "").replace(/^refs\/heads\//, "");
  const main = event.repository?.default_branch;
  if (main && branch !== main) {
    command("notice", `The live badge only updates from ${main}, so this run on ${branch || "another ref"} left it alone.`);
    return;
  }
  const r = runShip(collectProject(ws));
  const fail = (what, res) => new Error(
    res.status === 403 || res.status === 404 ? `Couldn't save the live badge (${what}: ${res.status}). Give the job write access with "permissions: contents: write".` : `Couldn't save the live badge (${what}: ${res.status}).`
  );
  const tree = await api(`/repos/${repo}/git/trees`, token, { method: "POST", body: JSON.stringify({ tree: [{ path: BADGE_FILE, mode: "100644", type: "blob", content: badgeJson(r) }] }) });
  if (!tree.ok) throw fail("tree", tree);
  const commit = await api(`/repos/${repo}/git/commits`, token, {
    method: "POST",
    body: JSON.stringify({ message: `Launch check: ${r.score}/100 (${sha.slice(0, 7)})`, tree: (await tree.json()).sha, parents: [] })
  });
  if (!commit.ok) throw fail("commit", commit);
  const commitSha = (await commit.json()).sha;
  let ref = await api(`/repos/${repo}/git/refs/heads/${BADGE_BRANCH}`, token, { method: "PATCH", body: JSON.stringify({ sha: commitSha, force: true }) });
  if (ref.status === 404 || ref.status === 422) ref = await api(`/repos/${repo}/git/refs`, token, { method: "POST", body: JSON.stringify({ ref: `refs/heads/${BADGE_BRANCH}`, sha: commitSha }) });
  if (!ref.ok) throw fail("branch", ref);
  const [owner, name2] = repo.split("/");
  const md = liveBadgeMarkdown(owner, name2);
  const isPublic = event.repository?.private === false;
  const summary = [
    `### Launch check: ${r.score}/100`,
    "",
    r.verdict,
    "",
    `Saved to the \`${BADGE_BRANCH}\` branch. Put this in your README:`,
    "",
    "```markdown",
    md,
    "```",
    ...isPublic ? [] : ["", "_This repository is private, so shields.io can\u2019t read the badge file. The badge only works on public repositories._"]
  ].join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
  process.stdout.write(`Launch check ${r.score}/100, saved to ${BADGE_BRANCH}/${BADGE_FILE}.
README badge: ${md}
`);
  if (!isPublic) command("warning", "This repository is private, so shields.io can\u2019t read the badge file. The live badge only works on public repositories.");
  setOutput("score", String(r.score));
  setOutput("launch-findings", String(r.findings.length));
}
async function run() {
  const token = input("token");
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  const event = JSON.parse(readFileSync4(process.env.GITHUB_EVENT_PATH ?? "", "utf8"));
  const pr = event.pull_request;
  if (!pr && bool("badge", false)) {
    if (!token) throw new Error('No token. The default github.token should work; check the "token" input.');
    return updateBadge(repo, token, event);
  }
  if (!pr) {
    command("warning", "Review Map runs on pull_request events (or on pushes to your main branch with badge: true). Nothing to do here.");
    return;
  }
  if (!token) throw new Error('No token. The default github.token should work; check the "token" input.');
  const failOn = input("fail-on", "none").toLowerCase();
  if (failOn !== "none" && !["low", "medium", "high", "critical"].includes(failOn)) throw new Error(`fail-on must be none, low, medium, high or critical (got "${failOn}").`);
  const diff = await getDiff(repo, pr, token);
  const config2 = await getConfig(repo, pr.base.sha, token);
  const watched = await findWatched(diff, config2, async (path) => {
    const res = await api(`/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${pr.head.sha}`, token, { accept: "application/vnd.github.raw+json" }).catch(() => void 0);
    return res?.ok ? res.text() : void 0;
  });
  const sinceLast = await sinceLastReview(repo, pr, diff, config2, watched, token).catch(() => ({ markdown: "", since: void 0 }));
  const server3 = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  const isPublic = event.repository?.private === false && server3 === "https://github.com";
  const [owner, name2] = repo.split("/");
  const prText = `${pr.title ?? ""}
${(pr.body ?? "").replace(/<!--[\s\S]*?-->/g, "")}`;
  let project;
  let noProject = "";
  if (bool("launch-check", true)) {
    const ws = process.env.GITHUB_WORKSPACE;
    if (ws && checkedOut(ws, pr.head.sha)) {
      try {
        project = collectProject(ws);
      } catch (err) {
        command("warning", `Skipped the launch check: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else noProject = "\n_Add `actions/checkout` before this step to include the launch check for the files this pull request changes._\n";
  }
  let existing;
  let listError;
  if (bool("comment", true))
    existing = await findComment(repo, pr.number, token).catch((err) => {
      listError = err;
      return void 0;
    });
  const report = buildReport({
    diff,
    config: config2,
    watched,
    title: pr.title,
    description: pr.body ?? "",
    author: pr.user?.login,
    blobBase: `${server3}/${repo}/blob/${pr.head.sha}/`,
    marker: MARKER,
    project,
    noProject,
    since: sinceLast.markdown,
    scope: bool("scope", true),
    split: bool("split", true),
    describe: bool("describe", true)
  });
  const { r, checks, team, blocked } = report;
  if (report.checksError) command("warning", `Skipped the launch check: ${report.checksError}`);
  const mapPath = input("map");
  let mapWritten = false;
  if (mapPath)
    try {
      writeMap(mapPath, {
        diff,
        config: config2.raw,
        watched,
        label: `${repo}#${pr.number}`,
        url: `${server3}/${repo}/pull/${pr.number}`,
        task: prText,
        branches: { base: pr.base.ref, head: pr.head.ref },
        since: sinceLast.since,
        blocked,
        checks: checks && { launch: checks.launch, breaks: checks.breaks }
      });
      mapWritten = true;
      process.stdout.write(`Map written to ${mapPath}.
`);
    } catch (err) {
      command("warning", `Couldn't write the map to ${mapPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  const mapLink = mapWritten ? { mapUrl: `${server3}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}#artifacts`, mapText: `Full map: ${basename2(mapPath)} in this run's artifacts` } : { mapUrl: isPublic ? `${SITE}#/pr/${owner}/${name2}/${pr.number}` : void 0 };
  const body = report.markdown(existing?.body, mapLink);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body.replace(MARKER, "") + "\n");
  process.stdout.write(`${LEVEL_LABEL[r.level]}: ${verdict(r)}
`);
  if (bool("annotations", true)) {
    const inline = reviewOrder(r).flatMap((f) => f.findings).filter((f) => f.severity >= 3 && f.path && f.line && f.lineType !== "del").sort((a2, b) => b.severity - a2.severity).slice(0, 10);
    for (const f of inline) command(f.severity === 4 ? "error" : "warning", `${f.why} Check: ${f.check}`, { file: f.path, line: f.line, title: `Review Map: ${f.title}` });
  }
  const sarifPath = input("sarif");
  if (sarifPath) writeFileSync4(sarifPath, formatSarif(r, VERSION));
  if (bool("comment", true)) {
    try {
      if (listError) throw listError;
      const how = await upsertComment(repo, pr.number, token, body, existing?.id);
      process.stdout.write(`Comment ${how}.
`);
    } catch (err) {
      const status = err.status;
      command(
        "warning",
        status === 403 ? "Couldn't comment on the pull request: the token is read-only. That's normal for pull requests from forks. The full report is in this job's summary. To comment on same-repo PRs, give the job permissions: pull-requests: write." : `Couldn't comment on the pull request: ${err instanceof Error ? err.message : String(err)}. The full report is in this job's summary.`
      );
    }
  }
  const ask = reviewerRequest(team);
  if (ask.reviewers.length || ask.team_reviewers.length) {
    const who = [...team.reviewers.keys()].join(", ");
    try {
      const res = await api(`/repos/${repo}/pulls/${pr.number}/requested_reviewers`, token, { method: "POST", body: JSON.stringify(ask) });
      if (res.ok) process.stdout.write(`Asked for reviews from ${who}.
`);
      else
        command(
          "warning",
          `Couldn't ask ${who} to review (GitHub answered ${res.status}). They need access to the repository, and the job needs permissions: pull-requests: write. Teams need a token with org read access.`
        );
    } catch (err) {
      command("warning", `Couldn't ask ${who} to review: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  setOutput("level", r.level);
  setOutput("launch-findings", String(checks?.launch.length ?? 0));
  setOutput("blocked", blocked.length ? "true" : "false");
  setOutput("minutes", String(r.minutes));
  setOutput("files-to-review", String(reviewOrder(r).length));
  setOutput("out-of-scope", String(report.outOfScope));
  setOutput("flags", String(r.files.reduce((n, f) => n + f.findings.length, 0) + r.prFindings.length));
  if (failOn !== "none" && atLeast(r, failOn)) {
    command("error", `Review Map rated this pull request "${LEVEL_LABEL[r.level]}" (${r.level}), which meets fail-on: ${failOn}.`);
    process.exitCode = 1;
  }
  if (blocked.length) {
    command("error", `Blocked by the team's rules in ${CONFIG_FILE}: ${blocked.join("; ")}.`);
    process.exitCode = 1;
  }
}
run().catch((err) => {
  command("error", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
