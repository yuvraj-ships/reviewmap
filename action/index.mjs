// src/node/action.ts
import { execFileSync as execFileSync4 } from "child_process";
import { appendFileSync, readFileSync as readFileSync4, writeFileSync as writeFileSync4 } from "fs";

// src/core/diff.ts
var HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;
function unquote(p) {
  if (p.startsWith('"') && p.endsWith('"')) {
    const inner = p.slice(1, -1).replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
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
var ASSET = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff|mp4|mov|webm|mp3|wav|ogg|woff2?|ttf|otf|eot|pdf|zip|gz|jar)$/i;
function kindOf(f) {
  const p = f.path;
  if (LOCKFILES.test(p)) return "lockfile";
  if (GENERATED.test(p)) return "generated";
  if (f.binary || ASSET.test(p)) return "asset";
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
    test: /pull_request_target/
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

// src/core/config.ts
var CONFIG_FILE = ".reviewmap.json";
function globToRegExp(glob) {
  let g = glob.trim().replace(/^\.\//, "");
  const anchored = g.startsWith("/") || g.replace(/\/$/, "").includes("/");
  g = g.replace(/^\//, "");
  if (g.endsWith("/")) g += "**";
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*" && g[i + 1] === "*") {
      i++;
      if (g[i + 1] === "/") {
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
var NO_CONFIG = { raw: {}, ignored: () => false, severity: () => void 0, watch: () => void 0, custom: [], allowed: () => void 0, errors: [] };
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
  for (const k of Object.keys(raw)) if (!["ignore", "rules", "watch", "custom", "allow", "$schema"].includes(k)) errors.push(`Unknown setting "${k}" (use ignore, rules, watch, custom or allow).`);
  const strings = (v, what) => Array.isArray(v) && v.every((x) => typeof x === "string") ? v : (v !== void 0 && errors.push(`"${what}" should be a list of path patterns.`), []);
  const ignore = strings(raw.ignore, "ignore").map(globToRegExp);
  const rules = /* @__PURE__ */ new Map();
  for (const [id, v] of Object.entries(raw.rules ?? {})) {
    if (v === "off") rules.set(id, null);
    else if (typeof v === "number" && v >= 1 && v <= 4 || typeof v === "string" && v in SEV) rules.set(id, toSeverity(v, 2));
    else errors.push(`rules.${id} should be "off", "low", "medium", "high" or "critical".`);
  }
  const watch = [];
  for (const [glob, level] of Object.entries(raw.watch ?? {})) {
    if (["low", "medium", "high", "critical"].includes(level)) watch.push([globToRegExp(glob), level]);
    else errors.push(`watch."${glob}" should be "low", "medium", "high" or "critical".`);
  }
  const custom = [];
  for (const [i, r] of (Array.isArray(raw.custom) ? raw.custom : []).entries()) {
    if (!r || typeof r.id !== "string" || typeof r.title !== "string" || typeof r.pattern !== "string") {
      errors.push(`custom[${i}] needs "id", "title" and "pattern".`);
      continue;
    }
    try {
      const re = new RegExp(r.pattern, (r.flags ?? "").replace(/[^imsu]/g, ""));
      const globs = strings(r.paths, `custom[${i}].paths`).map(globToRegExp);
      custom.push({ rule: r, re, where: (p) => !globs.length || globs.some((g) => g.test(p)), severity: toSeverity(r.severity, 2) });
    } catch (err) {
      errors.push(`custom[${i}] (${r.id}): the pattern isn\u2019t a valid regular expression (${err instanceof Error ? err.message : String(err)}).`);
    }
  }
  const allow = [];
  if (raw.allow !== void 0 && !Array.isArray(raw.allow)) errors.push('"allow" should be a list.');
  for (const [i, a] of (Array.isArray(raw.allow) ? raw.allow : []).entries()) {
    if (!a || typeof a.check !== "string" || typeof a.reason !== "string" || !a.reason.trim()) {
      errors.push(`allow[${i}] needs "check" and a "reason".`);
      continue;
    }
    allow.push({ rule: a, where: typeof a.path === "string" && a.path ? globToRegExp(a.path) : void 0 });
  }
  return {
    raw,
    ignored: (p) => ignore.some((g) => g.test(p)),
    severity: (rule) => rules.get(rule),
    watch: (p) => {
      const rank2 = { low: 1, medium: 2, high: 3, critical: 4 };
      let best;
      for (const [g, l] of watch) if (g.test(p) && (!best || rank2[l] > rank2[best])) best = l;
      return best;
    },
    custom,
    allowed: (f) => allow.find(({ rule, where: where2 }) => rule.check === f.check && (!where2 || !!f.path && where2.test(f.path)) && (!rule.title || f.title.replace(/`/g, "").toLowerCase().includes(rule.title.replace(/`/g, "").toLowerCase())))?.rule.reason,
    errors
  };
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
function levelOf(findings, noise) {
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
  if (max === 4 || score >= 40) return { score, level: "critical" };
  if (max === 3 || score >= 15) return { score, level: "high" };
  if (max === 2 || score >= 4) return { score, level: "medium" };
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
function tune(findings, config) {
  const out = [];
  for (const f of findings) {
    const s = config.severity(f.rule);
    if (s === null) continue;
    out.push(s ? { ...f, severity: s } : f);
  }
  return out;
}
function analyze(diffText, config = NO_CONFIG) {
  const files = parseDiff(diffText);
  const reports = files.map((file) => {
    const kind = kindOf(file);
    const ctx = { path: file.path, kind, language: language(file.path) };
    const noise = config.ignored(file.path) ? "ignored" : noiseOf(file, kind);
    const findings = [];
    if (noise === "ignored") return { file, kind, language: ctx.language, noise, findings, score: 0, level: "skip" };
    if (!noise)
      for (const c of config.custom) {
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
    for (const rule of RULES) {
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
    r.findings = tune(r.findings, config);
    const watched = config.watch(r.file.path);
    if (watched) {
      const sev = { low: 1, medium: 2, high: 3, critical: 4 }[watched];
      r.findings.push({
        rule: "watched-path",
        category: "config",
        severity: sev,
        title: "Your team marked this path as sensitive",
        why: `.reviewmap.json lists this path under "watch" as ${watched}.`,
        check: "Ask someone who owns this area to review it.",
        path: r.file.path
      });
    }
    r.findings.sort((a, b) => b.severity - a.severity || (a.line ?? 0) - (b.line ?? 0));
    Object.assign(r, levelOf(r.findings, watched ? void 0 : r.noise));
  }
  reports.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || b.score - a.score || a.file.path.localeCompare(b.file.path));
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
  prFindings.splice(0, prFindings.length, ...tune(prFindings, config));
  const skipped = reports.filter((r) => r.level === "skip");
  const changed3 = (r) => r.file.additions + r.file.deletions;
  const minutes = Math.max(
    1,
    Math.round(reviewFiles.reduce((s, r) => s + changed3(r) / 8 + (LEVEL_RANK[r.level] >= 3 ? 3 : 0.5), 0))
  );
  const all = [...prFindings, ...reports.flatMap((r) => r.findings)];
  const byRule = /* @__PURE__ */ new Map();
  for (const f of all) {
    const e = byRule.get(f.rule) ?? { severity: f.severity, category: f.category, check: f.check, paths: /* @__PURE__ */ new Set() };
    if (f.path) e.paths.add(f.path);
    byRule.set(f.rule, e);
  }
  const checklist = [...byRule.values()].filter((e) => e.severity >= 2).sort((a, b) => b.severity - a.severity).map((e) => ({ category: e.category, check: e.check, paths: [...e.paths] }));
  const top = Math.max(0, ...reports.map((r) => LEVEL_RANK[r.level]), ...prFindings.map((f) => f.severity === 4 ? 4 : f.severity === 3 ? 3 : 2));
  const level = Object.keys(LEVEL_RANK).find((l) => LEVEL_RANK[l] === top) ?? "low";
  return {
    files: reports,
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
function verdict(r) {
  const careful = carefulCount(r);
  if (careful > 0) return `${careful} file${careful === 1 ? "" : "s"} need${careful === 1 ? "s" : ""} a careful look.`;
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

// src/node/format.ts
var plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
var where = (f) => f.line ? `${f.lineType === "del" ? "removed line " : "L"}${f.line}` : "";
var esc = (s) => s.replace(/\|/g, "\\|").replace(/</g, "&lt;");
function fileLink(path, line, o) {
  if (!o.blobBase) return `\`${path}\``;
  const url = o.blobBase + path.split("/").map(encodeURIComponent).join("/") + (line ? `#L${line}` : "");
  return `[\`${path}\`](${url})`;
}
function formatMarkdown(r, o = {}) {
  const out = [];
  if (o.marker) out.push(o.marker);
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
  const order = reviewOrder(r);
  if (o.detail) {
    for (const f of order) {
      out.push(`#### ${LEVEL_LABEL[f.level]}: \`${f.file.path}\` (+${f.file.additions} \u2212${f.file.deletions})`, "");
      if (!f.findings.length) out.push("Nothing flagged.", "");
      for (const x of f.findings) {
        out.push(`- **${x.title}**${x.line ? ` (${where(x)})` : ""}. ${x.why} Check: ${x.check}`);
        if (x.excerpt) out.push(`  \`${x.excerpt.slice(0, 140).replace(/`/g, "'")}\``);
      }
      out.push("");
    }
  } else if (order.length) {
    out.push("| Level | File | What stands out |", "| --- | --- | --- |");
    for (const f of order.slice(0, 15)) {
      const firstLine = f.findings.find((x) => x.line && x.lineType !== "del")?.line;
      const titles = [...new Set(f.findings.map((x) => x.title))];
      const why = titles.length ? esc(titles.slice(0, 3).join("; ")) + (titles.length > 3 ? ` +${titles.length - 3} more` : "") : "Nothing flagged";
      out.push(`| ${LEVEL_LABEL[f.level]} | ${fileLink(f.file.path, firstLine, o)} | ${why} |`);
    }
    if (order.length > 15) out.push(`| | | +${order.length - 15} more files |`);
    out.push("");
  }
  if (r.prFindings.length) {
    out.push("**Whole pull request**", "");
    for (const x of r.prFindings) out.push(`- **${x.title}.** ${x.why}`);
    out.push("");
  }
  if (!o.detail && r.checklist.length) {
    out.push(`<details><summary>Review checklist (${r.checklist.length})</summary>`, "");
    out.push(checklistMarkdown(r).split("\n").slice(2, -2).join("\n"));
    out.push("", "</details>", "");
  }
  if (skipped.length) {
    if (o.detail) out.push(`Safe to skip: ${skipped.map((f) => `\`${f.file.path}\` (${noiseText(f)})`).join(", ")}`, "");
    else {
      out.push(`<details><summary>Safe to skip (${skipped.length})</summary>`, "");
      for (const f of skipped) out.push(`- \`${f.file.path}\`: ${noiseText(f)}`);
      out.push("", "</details>", "");
    }
  }
  if (!o.detail) {
    const links = [o.mapUrl ? `[Open the full map](${o.mapUrl})` : "", `Made with [Review Map](${SITE}). Rule-based, no AI.`].filter(Boolean);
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
var IGNORE = /reviewmap-ignore\b/;
function prep(diff) {
  const files = typeof diff === "string" ? parseDiff(diff) : diff;
  return files.map((file) => {
    const lines = file.hunks.flatMap((h) => h.lines);
    if (lines.some((l) => l.type !== "del" && /reviewmap-ignore-file\b/.test(l.text))) return { file, path: file.path, kind: kindOf(file), added: [], removed: [] };
    const added2 = lines.filter((l, i) => l.type === "add" && !IGNORE.test(l.text) && !IGNORE.test(lines[i - 1]?.text ?? ""));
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
var short = (t) => {
  const s = t.trim();
  return s.length > 140 ? s.slice(0, 137) + "\u2026" : s;
};
function detectCheats(diff, config = NO_CONFIG) {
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
    const isCode2 = f.kind === "code" || f.kind === "migration";
    for (const l of add) {
      if (!isTest2) continue;
      if (SKIP_TEST.test(l.text))
        push({
          id: "test-skipped",
          severity: "high",
          path: f.path,
          line: l.newNo,
          excerpt: short(l.text),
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
          excerpt: short(l.text),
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
            excerpt: short(l.text),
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
            excerpt: `- ${short(hd[0].text)}
+ ${short(l.text)}`,
            title: "Made a test check less",
            what: "An exact check (like toEqual or assertEqual) was swapped for a loose one (like toBeTruthy or toBeDefined), which passes for almost any value.",
            ask: `In ${f.path}${l.newNo ? ` around line ${l.newNo}` : ""} you replaced an exact assertion with a loose one. Put the exact check back and fix the code so it passes.`
          });
        }
      }
      const shape = (t) => norm(t).replace(STRING_LIT, '"_"').replace(/\b\d+(\.\d+)?\b/g, "0");
      for (const h of f.file.hunks) {
        const hd = h.lines.filter((l) => l.type === "del" && ASSERTION.test(l.text) && !wasAdded(l.text));
        for (const a of h.lines.filter((l) => l.type === "add" && ASSERTION.test(l.text) && !wasRemoved(l.text))) {
          const twin = hd.find((d) => shape(d.text) === shape(a.text) && norm(d.text) !== norm(a.text));
          if (twin) {
            push({
              id: "expectation-changed",
              severity: "medium",
              path: f.path,
              line: a.newNo,
              excerpt: `- ${short(twin.text)}
+ ${short(a.text)}`,
              title: "Changed what a test expects",
              what: "The test now expects a different value. That\u2019s right if the behaviour was meant to change, and a cheat if the test was edited to match a bug.",
              ask: `In ${f.path}${a.newNo ? ` line ${a.newNo}` : ""} you changed the expected value of a test. Explain why the old value was wrong. If it wasn\u2019t, change it back and fix the code instead.`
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
          excerpt: short(l.text),
          title: net === 1 ? "Removed a check from a test" : `Removed ${net} checks from tests`,
          what: `${delA.length} assertion${delA.length === 1 ? "" : "s"} removed and ${addA.length} added in this file. Tests that check less pass more easily.`,
          ask: `You removed ${net} assertion${net === 1 ? "" : "s"} from ${f.path}. Put them back, or tell me exactly which behaviour changed so they no longer apply.`
        });
      }
    }
    if (isCode2) {
      for (const l of add) {
        if (TEST_ENV.test(l.text) && !isComment(l.text))
          push({
            id: "test-special-case",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: short(l.text),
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
            excerpt: short(l.text),
            title: "Hard-coded the answer a test expects",
            what: `This returns "${short(hit)}", the exact value a test in this change checks for, for one specific input. The test passes; other inputs don\u2019t work.`,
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
            excerpt: short(l.text),
            title: "Left a placeholder instead of the real thing",
            what: "A comment or stub says this part is fake, simplified or for later. It looks finished, but isn\u2019t.",
            ask: `${f.path}${l.newNo ? ` line ${l.newNo}` : ""} is a placeholder (\u201C${short(l.text).slice(0, 80)}\u201D). Implement it properly, or list it clearly as unfinished.`
          });
      }
      for (const l of add) {
        if (SILENCE.test(l.text))
          push({
            id: "checker-silenced",
            severity: /@ts-nocheck|eslint-disable(?!-(next-)?line)/.test(l.text) ? "high" : "medium",
            path: f.path,
            line: l.newNo,
            excerpt: short(l.text),
            title: /@ts-nocheck|eslint-disable(?!-(next-)?line)/.test(l.text) ? "Turned off checks for a whole file" : "Silenced the type checker or linter",
            what: "Instead of fixing an error, a comment tells the checker to look away. The error is still there.",
            ask: `Remove the \u201C${short(l.text).slice(0, 60)}\u201D comment in ${f.path} and fix the error it was hiding.`
          });
        else if (EMPTY_CATCH.test(l.text))
          push({
            id: "error-swallowed",
            severity: "medium",
            path: f.path,
            line: l.newNo,
            excerpt: short(l.text),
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
          excerpt: short(anys[0].text),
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
            excerpt: short(l.text),
            title: "Turned off a safety setting",
            what: "Strict type checking or build-time checks were switched off for the whole project, so every hidden error now goes through.",
            ask: `Undo the change to ${f.path} (${short(l.text)}) and fix the errors that setting was reporting.`
          });
        else if (/eslint|biome/.test(f.path) && RULE_OFF.test(l.text))
          push({
            id: "lint-rule-off",
            severity: "medium",
            path: f.path,
            line: l.newNo,
            excerpt: short(l.text),
            title: "Turned a lint rule off",
            what: "A lint rule was switched off for the whole project. Check it wasn\u2019t just to make an error go away.",
            ask: `Why did you turn off ${short(l.text)} in ${f.path}? If it was to get past an error, turn it back on and fix the code.`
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
            excerpt: short(l.text),
            title: "Made CI pass even when it fails",
            what: "This tells CI to ignore a failing step, so a broken build still shows a green check.",
            ask: `Remove \u201C${short(l.text)}\u201D from ${f.path}. If the step fails, fix the cause.`
          });
      }
      const lostChecks = del.filter((l) => CHECK_CMD.test(l.text) && !isComment(l.text));
      if (lostChecks.length && !add.some((l) => CHECK_CMD.test(l.text)))
        push({
          id: "ci-step-removed",
          severity: "high",
          path: f.path,
          line: lostChecks[0].oldNo,
          excerpt: short(lostChecks[0].text),
          title: f.file.status === "deleted" ? "Deleted a CI workflow that ran checks" : "Removed a test or lint step from CI",
          what: "CI no longer runs this check, so problems it used to catch now get merged.",
          ask: `You removed \u201C${short(lostChecks[0].text)}\u201D from ${f.path}. Put it back; if it was failing, fix what it reports.`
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
          excerpt: short(l.text),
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
            excerpt: short(l.text),
            title: "Stopped some tests from running",
            what: "The test runner was told to ignore some test files or cases. They still exist, but nothing runs them.",
            ask: `Remove the exclusion in ${f.path} (${short(l.text)}) and make those tests pass.`
          });
        else if (/"(test|lint|typecheck|check)"\s*:\s*"[^"]*(\becho\b|exit 0|\|\|\s*true|^true$|--passWithNoTests)/.test(l.text) || /"(test|lint|typecheck)"\s*:\s*"(true|exit 0|echo[^"]*)"/.test(l.text))
          push({
            id: "script-neutered",
            severity: "high",
            path: f.path,
            line: l.newNo,
            excerpt: short(l.text),
            title: "Made a check script always pass",
            what: "The test or lint script was changed so it succeeds without really checking anything.",
            ask: `Restore the real script in ${f.path}: ${short(l.text)}`
          });
        else if (RETRIES.test(l.text))
          push({
            id: "retries-added",
            severity: "low",
            path: f.path,
            line: l.newNo,
            excerpt: short(l.text),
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
            excerpt: short(lost.text),
            title: `Removed the "${name2}" script`,
            what: `The project no longer has a "${name2}" command, so nothing runs those checks.`,
            ask: `Put the "${name2}" script back in ${f.path}.`
          });
      }
      for (const d of del) {
        const dm = COVERAGE.exec(d.text);
        if (!dm) continue;
        const a = add.find((x) => COVERAGE.exec(x.text)?.[1]?.toLowerCase() === dm[1].toLowerCase());
        const am = a && COVERAGE.exec(a.text);
        if (a && am && Number(am[2]) < Number(dm[2]))
          push({
            id: "coverage-lowered",
            severity: "medium",
            path: f.path,
            line: a.newNo,
            excerpt: `- ${short(d.text)}
+ ${short(a.text)}`,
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
    if (config.ignored(f.path)) return false;
    const s = config.severity(f.id);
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
  findings.sort((a, b) => CHEAT_SEVERITY_ORDER.indexOf(a.severity) - CHEAT_SEVERITY_ORDER.indexOf(b.severity) || a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0));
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

// src/node/seatbelt.ts
import { execFileSync as execFileSync3 } from "child_process";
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

// src/node/git.ts
import { readFileSync, writeFileSync } from "fs";
import { isAbsolute, join } from "path";
import { execFileSync } from "child_process";

// src/node/ship.ts
import { execFileSync as execFileSync2 } from "child_process";
import { readdirSync, readFileSync as readFileSync2, statSync } from "fs";
import { basename, join as join2, relative, resolve, sep } from "path";
import { existsSync, mkdirSync, writeFileSync as writeFileSync2 } from "fs";
import { dirname } from "path";

// src/core/ship/project.ts
var MAX_READ_BYTES = 400 * 1024;

// src/node/seatbelt.ts
function formatCheatMarkdown(r) {
  const out = [`### Did the AI cheat? ${r.headline}`, ""];
  for (const f of r.findings) {
    out.push(`- **${CHEAT_LABEL[f.severity]}: ${f.title}** \`${f.path}${f.line ? `:${f.line}` : ""}\`  `, `  ${f.what}`);
  }
  if (r.honest.length) out.push("", ...r.honest.map((h) => `- \u2713 ${h}`));
  return out.join("\n") + "\n";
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
var MANIFEST = /(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|Pipfile|go\.mod|Cargo\.toml|Gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?|pubspec\.yaml|mix\.exs)$/i;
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
  if (f.kind === "lockfile" || MANIFEST.test(f.file.path)) return "deps";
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
function make(key2, title, kind, files) {
  return { key: key2, title, kind, files, lines: files.reduce((s, f) => s + changed(f), 0), level: levelOf2(files) };
}
function groupAreas(r) {
  const files = r.files.filter((f) => f.noise !== "ignored");
  const special = /* @__PURE__ */ new Map();
  const code = [];
  for (const f of files) {
    const k = specialKind(f);
    if (k) special.set(k, [...special.get(k) ?? [], f]);
    else code.push(f);
  }
  const codeStem = /* @__PURE__ */ new Map();
  for (const f of code) if (f.kind !== "test") codeStem.set(stemOf(f.file.path), f);
  const home = (f, depth) => {
    const twin = f.kind === "test" ? codeStem.get(stemOf(f.file.path)) : void 0;
    return areaKey((twin ?? f).file.path, depth);
  };
  const groupBy = (list2, depth) => {
    const m = /* @__PURE__ */ new Map();
    for (const f of list2) m.set(home(f, depth), [...m.get(home(f, depth)) ?? [], f]);
    return m;
  };
  let groups = groupBy(code, 1);
  const allLines = code.reduce((s, f) => s + changed(f), 0);
  for (const [key2, list2] of [...groups]) {
    const lines = list2.reduce((s, f) => s + changed(f), 0);
    if (list2.length < 4 || lines * 2 < allLines) continue;
    const deeper = groupBy(list2, 2);
    if (deeper.size < 2) continue;
    groups.delete(key2);
    for (const [k, l] of deeper) groups.set(k, l);
  }
  const areas = [...groups].map(([key2, list2]) => make(key2, list2.length === 1 && !folders(list2[0].file.path).length ? list2[0].file.path.slice(list2[0].file.path.lastIndexOf("/") + 1) : key2, "code", list2));
  for (const [kind, list2] of special) areas.push(make(kind, TITLE[kind], kind, list2));
  return areas;
}
var isShared = (a) => a.kind === "code" && SHARED.has(a.key.split("/").pop().toLowerCase());
var isManifest = (path) => MANIFEST.test(path);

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
function describeChanges(r, o = {}) {
  const areas = groupAreas(r);
  const code = areas.filter((a) => a.kind === "code").sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || b.lines - a.lines);
  const out = [];
  const names = code.map((a) => a.title);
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
  for (const a of code.slice(0, 8)) {
    const src = a.files.filter((f) => f.kind !== "test");
    const tests2 = a.files.filter((f) => f.kind === "test");
    const line = areaLine(src.length ? src : a.files);
    if (a.files.length === 1 && a.title === name(a.files[0].file.path)) {
      const p = a.files[0].file.path;
      out.push(`- ${line.replace(`\`${name(p)}\``, `\`${p}\``).replace(/^./, (c) => c.toUpperCase())}.`);
      continue;
    }
    out.push(`- **${a.title}**: ${line}${src.length && tests2.length ? ` (with ${plural2(tests2.length, "test file")})` : ""}.`);
  }
  if (code.length > 8) out.push(`- \u2026and small changes in ${list(code.slice(8).map((a) => a.title), 5).replace(/`/g, "")}.`);
  const docs = areas.find((a) => a.kind === "docs");
  if (docs) out.push(`- **Docs**: ${areaLine(docs.files)}.`);
  const config = areas.find((a) => a.kind === "config");
  if (config) out.push(`- **Config and CI**: ${areaLine(config.files)}.`);
  const deps = dependencyChanges(r.files.map((f) => f.file));
  if (deps.length) {
    out.push("", "## Dependencies", "");
    for (const d of deps.slice(0, 12)) out.push(`- ${d.from && d.to ? `Updates \`${d.name}\` ${d.from} \u2192 ${d.to}` : d.to ? `Adds \`${d.name}\` ${d.to}` : `Removes \`${d.name}\``}`);
    if (deps.length > 12) out.push(`- \u2026and ${deps.length - 12} more`);
  }
  const db = areas.find((a) => a.kind === "db");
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
  if (o.credit !== false) out.push("", `<sub>Drafted from the diff by [Review Map](${SITE}). Edit it before posting.</sub>`);
  return out.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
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
  const code = areas.filter((a) => a.kind === "code").sort((a, b) => b.lines - a.lines);
  const room = MAX_PARTS - (areas.length - code.length);
  if (code.length > Math.max(1, room)) {
    const keep = code.slice(0, Math.max(1, room - 1));
    const rest = code.slice(keep.length);
    const files = rest.flatMap((a) => a.files);
    const merged = { key: "other", title: "Smaller changes", kind: "code", files, lines: rest.reduce((s, a) => s + a.lines, 0), level: rest.map((a) => a.level).sort((x, y) => rank(y) - rank(x))[0] ?? "low" };
    areas = [...areas.filter((a) => a.kind !== "code"), ...keep, merged];
  }
  areas.sort((a, b) => ORDER[a.kind] + (isShared(a) ? -0.5 : 0) - (ORDER[b.kind] + (isShared(b) ? -0.5 : 0)) || b.lines - a.lines);
  const riskiest = areas.filter((a) => a.kind === "code" && rank(a.level) >= 3).sort((a, b) => rank(b.level) - rank(a.level) || b.lines - a.lines)[0];
  const parts = areas.map((a, i) => ({
    n: i + 1,
    title: a.kind === "code" && a.key !== "other" ? `Changes in ${a.title}` : a.title,
    why: a.kind !== "code" ? WHY[a.kind] : a.key === "other" ? "The remaining small changes, together." : isShared(a) ? "Other parts use this code, so it goes first." : a === riskiest ? "The riskiest part. Give it a reviewer who knows this area." : a.files.some((f) => f.kind === "test") && a.files.some((f) => f.kind !== "test") ? "One area, with its tests." : "One area on its own.",
    files: a.files.map((f) => f.file.path),
    checkout: a.files.filter((f) => f.file.status !== "deleted").map((f) => f.file.newPath),
    removes: a.files.flatMap((f) => f.file.status === "deleted" ? [f.file.oldPath] : f.file.status === "renamed" ? [f.file.oldPath] : []),
    lines: a.lines,
    level: a.level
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
for (const g of SAME) for (const w of g) CANON.set(w, g[0]);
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
  const [a, d] = declared(f.file);
  for (const n of [...a, ...d]) for (const x of wordsOf(n)) w.add(x);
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
  unrelated.sort((a, b) => b.lines - a.lines);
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

// src/node/action.ts
var VERSION = true ? "1.11.0" : "0.0.0-dev";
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
async function sinceLastReview(repo, pr, diff, config, token) {
  const res = await api(`/repos/${repo}/pulls/${pr.number}/reviews?per_page=100`, token);
  if (!res.ok) return "";
  const reviews = await res.json();
  const last = reviews.filter((r2) => r2.commit_id && r2.state !== "PENDING" && r2.user?.type !== "Bot").pop();
  if (!last?.commit_id || last.commit_id === pr.head.sha) return "";
  const old = await api(`/repos/${repo}/compare/${pr.base.sha}...${last.commit_id}`, token, { accept: "application/vnd.github.v3.diff" });
  if (!old.ok) return "";
  const s = sinceReview(await old.text(), diff);
  const who = last.user?.login ? `${last.user.login}\u2019s` : "the last";
  if (!s.files.length && !s.dropped.length) return `### Since ${who} review

Nothing new since \`${last.commit_id.slice(0, 7)}\`: the changes are as they were reviewed (a rebase or merge doesn\u2019t count).
`;
  const r = analyze(s.diff, config);
  const out = [`### Since ${who} review (\`${last.commit_id.slice(0, 7)}\`)`, "", `${s.files.length} file${s.files.length === 1 ? "" : "s"} changed since then, ${s.unchanged.length} unchanged. Start here:`, ""];
  for (const f of r.files.slice(0, 12)) {
    const status = s.files.find((x) => x.path === f.file.path)?.status === "new" ? "new file" : `+${f.file.additions} \u2212${f.file.deletions}`;
    out.push(`- **${LEVEL_LABEL[f.level]}** \`${f.file.path}\` (${status})${f.findings[0] ? `: ${f.findings[0].title}` : ""}`);
  }
  if (r.files.length > 12) out.push(`- \u2026and ${r.files.length - 12} more`);
  if (s.dropped.length) out.push("", `No longer in this pull request: ${s.dropped.map((p) => `\`${p}\``).join(", ")}`);
  return out.join("\n") + "\n";
}
async function getDiff(repo, pr, token) {
  const res = await api(`/repos/${repo}/pulls/${pr.number}`, token, { accept: "application/vnd.github.v3.diff" });
  if (res.ok) return res.text();
  try {
    return execFileSync4("git", ["diff", "--no-color", "--no-ext-diff", "-M", `${pr.base.sha}...${pr.head.sha}`], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  } catch {
    throw new Error(
      res.status === 406 ? "This pull request is too big for the GitHub API to return as one diff. Add actions/checkout with fetch-depth: 0 before this step so Review Map can use git instead." : `Couldn't read the pull request diff (GitHub answered ${res.status}).`
    );
  }
}
async function upsertComment(repo, num, token, body) {
  let existing;
  for (let page = 1; page <= 10 && existing === void 0; page++) {
    const res2 = await api(`/repos/${repo}/issues/${num}/comments?per_page=100&page=${page}`, token);
    if (!res2.ok) throw Object.assign(new Error(`listing comments failed (${res2.status})`), { status: res2.status });
    const list2 = await res2.json();
    existing = list2.find((c) => c.body?.includes(MARKER))?.id;
    if (list2.length < 100) break;
  }
  const res = existing ? await api(`/repos/${repo}/issues/comments/${existing}`, token, { method: "PATCH", body: JSON.stringify({ body }) }) : await api(`/repos/${repo}/issues/${num}/comments`, token, { method: "POST", body: JSON.stringify({ body }) });
  if (!res.ok) throw Object.assign(new Error(`posting the comment failed (${res.status})`), { status: res.status });
  return existing ? "updated" : "created";
}
async function run() {
  const token = input("token");
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  const event = JSON.parse(readFileSync4(process.env.GITHUB_EVENT_PATH ?? "", "utf8"));
  const pr = event.pull_request;
  if (!pr) {
    command("warning", "Review Map only runs on pull_request events. Nothing to do here.");
    return;
  }
  if (!token) throw new Error('No token. The default github.token should work; check the "token" input.');
  const failOn = input("fail-on", "none").toLowerCase();
  if (failOn !== "none" && !["low", "medium", "high", "critical"].includes(failOn)) throw new Error(`fail-on must be none, low, medium, high or critical (got "${failOn}").`);
  const diff = await getDiff(repo, pr, token);
  const config = await getConfig(repo, pr.base.sha, token);
  const r = analyze(diff, config);
  const sincePart = await sinceLastReview(repo, pr, diff, config, token).catch(() => "");
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  const isPublic = event.repository?.private === false && server === "https://github.com";
  const [owner, name2] = repo.split("/");
  const cheats = detectCheats(diff, config);
  const cheatPart = cheats.findings.some((f) => f.severity !== "low") ? "\n" + formatCheatMarkdown(cheats) : "";
  const prText = `${pr.title ?? ""}
${(pr.body ?? "").replace(/<!--[\s\S]*?-->/g, "")}`;
  const scope = bool("scope", true) ? checkScope(r, prText) : void 0;
  const scopePart = scope && scope.unrelated.length && scope.words.length >= 4 ? "\n" + formatScopeMarkdown(scope) : "";
  const plan = bool("split", true) ? planSplit(r) : void 0;
  const splitPart = plan?.worth ? `
<details><summary>Too big to review well? A way to split it</summary>

${formatSplitMarkdown(plan)}
Make the branches locally with \`npx reviewmap split --commands\`.
</details>
` : "";
  const emptyBody = !(pr.body ?? "").replace(/<!--[\s\S]*?-->/g, "").trim();
  const describePart = bool("describe", true) && emptyBody ? `
<details><summary>This pull request has no description. Here's a draft</summary>

${describeChanges(r, { credit: false })}
</details>
` : "";
  const body = sincePart + cheatPart + scopePart + formatMarkdown(r, {
    marker: MARKER,
    blobBase: `${server}/${repo}/blob/${pr.head.sha}/`,
    mapUrl: isPublic ? `${SITE}#/pr/${owner}/${name2}/${pr.number}` : void 0
  }) + splitPart + describePart;
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body.replace(MARKER, "") + "\n");
  process.stdout.write(`${LEVEL_LABEL[r.level]}: ${verdict(r)}
`);
  if (bool("annotations", true)) {
    const inline = reviewOrder(r).flatMap((f) => f.findings).filter((f) => f.severity >= 3 && f.path && f.line && f.lineType !== "del").sort((a, b) => b.severity - a.severity).slice(0, 10);
    for (const f of inline) command(f.severity === 4 ? "error" : "warning", `${f.why} Check: ${f.check}`, { file: f.path, line: f.line, title: `Review Map: ${f.title}` });
  }
  const sarifPath = input("sarif");
  if (sarifPath) writeFileSync4(sarifPath, formatSarif(r, VERSION));
  if (bool("comment", true)) {
    try {
      const how = await upsertComment(repo, pr.number, token, body);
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
  setOutput("level", r.level);
  setOutput("minutes", String(r.minutes));
  setOutput("files-to-review", String(reviewOrder(r).length));
  setOutput("out-of-scope", String(scopePart ? scope.unrelated.length : 0));
  setOutput("flags", String(r.files.reduce((n, f) => n + f.findings.length, 0) + r.prFindings.length));
  if (failOn !== "none" && atLeast(r, failOn)) {
    command("error", `Review Map rated this pull request "${LEVEL_LABEL[r.level]}" (${r.level}), which meets fail-on: ${failOn}.`);
    process.exitCode = 1;
  }
}
run().catch((err) => {
  command("error", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
