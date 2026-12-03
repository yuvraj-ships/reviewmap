// src/node/action.ts
import { execFileSync } from "child_process";
import { appendFileSync, readFileSync, writeFileSync } from "fs";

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
  const norm = (t) => t.replace(/\s+/g, "");
  const removed2 = f.hunks.flatMap((h) => h.lines.filter((l) => l.type === "del").map((l) => norm(l.text))).filter(Boolean);
  const added2 = f.hunks.flatMap((h) => h.lines.filter((l) => l.type === "add").map((l) => norm(l.text))).filter(Boolean);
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
    test: /(\b(SELECT|INSERT INTO|UPDATE|DELETE FROM)\b[^;]*?(["'`]\s*\+|\+\s*["'`]|\$\{|%s|\{\w*\}|"\s*\.\s*\$|f["']))|(f["'][^"']*\b(SELECT|INSERT|UPDATE|DELETE)\b[^"']*\{)|(\.(raw|query|execute|exec)\(\s*`[^`]*\$\{)/i,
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
  for (const list of byRule.values()) {
    const s = list[0].severity;
    max = Math.max(max, s);
    score += WEIGHT[s] + Math.min(list.length - 1, 3);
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
        const key = lines.slice(i, i + WINDOW).map((l) => l.text.trim()).join("\n");
        const where2 = `${r.file.path}:${lines[i].newNo}`;
        const first = seen.get(key);
        if (first === void 0) seen.set(key, where2);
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
function analyze(diffText) {
  const files = parseDiff(diffText);
  const reports = files.map((file) => {
    const kind = kindOf(file);
    const ctx = { path: file.path, kind, language: language(file.path) };
    const noise = noiseOf(file, kind);
    const findings = [];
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
    r.findings.sort((a, b) => b.severity - a.severity || (a.line ?? 0) - (b.line ?? 0));
    Object.assign(r, levelOf(r.findings, r.noise));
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
  const skipped = reports.filter((r) => r.level === "skip");
  const changed = (r) => r.file.additions + r.file.deletions;
  const minutes = Math.max(
    1,
    Math.round(reviewFiles.reduce((s, r) => s + changed(r) / 8 + (LEVEL_RANK[r.level] >= 3 ? 3 : 0.5), 0))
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
      skippedLines: skipped.reduce((s, r) => s + changed(r), 0)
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

// src/node/action.ts
var VERSION = true ? "1.1.0" : "0.0.0-dev";
var MARKER = "<!-- reviewmap-action -->";
var input = (name, fallback = "") => (process.env[`INPUT_${name.toUpperCase().replace(/ /g, "_")}`] ?? "").trim() || fallback;
var bool = (name, fallback) => {
  const v = input(name).toLowerCase();
  return v ? v === "true" || v === "yes" || v === "1" : fallback;
};
var escapeData = (s) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
var escapeProp = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
var command = (kind, msg, props = {}) => {
  const p = Object.entries(props).map(([k, v]) => `${k}=${escapeProp(String(v))}`).join(",");
  process.stdout.write(`::${kind}${p ? " " + p : ""}::${escapeData(msg)}
`);
};
var setOutput = (name, value) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}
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
async function getDiff(repo, pr, token) {
  const res = await api(`/repos/${repo}/pulls/${pr.number}`, token, { accept: "application/vnd.github.v3.diff" });
  if (res.ok) return res.text();
  try {
    return execFileSync("git", ["diff", "--no-color", "--no-ext-diff", "-M", `${pr.base.sha}...${pr.head.sha}`], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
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
    const list = await res2.json();
    existing = list.find((c) => c.body?.includes(MARKER))?.id;
    if (list.length < 100) break;
  }
  const res = existing ? await api(`/repos/${repo}/issues/comments/${existing}`, token, { method: "PATCH", body: JSON.stringify({ body }) }) : await api(`/repos/${repo}/issues/${num}/comments`, token, { method: "POST", body: JSON.stringify({ body }) });
  if (!res.ok) throw Object.assign(new Error(`posting the comment failed (${res.status})`), { status: res.status });
  return existing ? "updated" : "created";
}
async function run() {
  const token = input("token");
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8"));
  const pr = event.pull_request;
  if (!pr) {
    command("warning", "Review Map only runs on pull_request events. Nothing to do here.");
    return;
  }
  if (!token) throw new Error('No token. The default github.token should work; check the "token" input.');
  const failOn = input("fail-on", "none").toLowerCase();
  if (failOn !== "none" && !["low", "medium", "high", "critical"].includes(failOn)) throw new Error(`fail-on must be none, low, medium, high or critical (got "${failOn}").`);
  const diff = await getDiff(repo, pr, token);
  const r = analyze(diff);
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  const isPublic = event.repository?.private === false && server === "https://github.com";
  const [owner, name] = repo.split("/");
  const body = formatMarkdown(r, {
    marker: MARKER,
    blobBase: `${server}/${repo}/blob/${pr.head.sha}/`,
    mapUrl: isPublic ? `${SITE}#/pr/${owner}/${name}/${pr.number}` : void 0
  });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body.replace(MARKER, "") + "\n");
  process.stdout.write(`${LEVEL_LABEL[r.level]}: ${verdict(r)}
`);
  if (bool("annotations", true)) {
    const inline = reviewOrder(r).flatMap((f) => f.findings).filter((f) => f.severity >= 3 && f.path && f.line && f.lineType !== "del").sort((a, b) => b.severity - a.severity).slice(0, 10);
    for (const f of inline) command(f.severity === 4 ? "error" : "warning", `${f.why} Check: ${f.check}`, { file: f.path, line: f.line, title: `Review Map: ${f.title}` });
  }
  const sarifPath = input("sarif");
  if (sarifPath) writeFileSync(sarifPath, formatSarif(r, VERSION));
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
