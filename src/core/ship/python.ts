/**
 * Python apps (Django, Flask, FastAPI): the mistakes that are specific to them. Hard-coded secret
 * keys, open CORS, views anyone can call, and the Python ways to run someone else's code
 * (pickle, eval, shell=True, templates built from user input).
 */
import type { Check, Ctx, Scanned } from './checks.js';
import type { ShipFinding, ShipSeverity } from './types.js';

const PY = /\.py$/;
const DEV = /(^|\/|_|\.)(dev|local|test|tests|development|conftest)(\.|_|\/|$)/i;
const USER_INPUT = /\brequest\.(args|form|values|json|get_json|data|GET|POST|FILES|files|query_params|path_params|body|cookies|headers)\b|\bawait\s+request\.(json|form|body)\(\)/;
const at = (p: string, line?: number) => `\`${p}\`${line ? ` (line ${line})` : ''}`;

function finding(f: Scanned, line: number | undefined, severity: ShipSeverity, title: string, what: string, fix: string[], prompt: string): ShipFinding {
  return { check: 'python', severity, title, what, fix, prompt, path: f.path, line, excerpt: line ? f.lines[line - 1]?.trim().slice(0, 160) : undefined };
}

function eachLine(f: Scanned, fn: (text: string, line: number) => void) {
  f.lines.forEach((text, i) => {
    if (/^\s*#/.test(text)) return;
    fn(text, i + 1);
  });
}

/** Does the class around this line change data? (A ModelViewSet, a create/update view, or its own post/put/delete.) */
function classWrites(f: Scanned, line: number): boolean {
  let start = line - 1;
  while (start >= 0 && !/^class\s+\w+/.test(f.lines[start] ?? '')) start--;
  if (start < 0) return /\b(ModelViewSet|CreateAPIView|UpdateAPIView|DestroyAPIView|ListCreateAPIView)\b|def\s+(post|put|patch|delete)\s*\(/.test(f.text);
  let end = start + 1;
  while (end < f.lines.length && !/^\S/.test(f.lines[end] ?? '') ) end++;
  const head = f.lines[start]!;
  const body = f.lines.slice(start + 1, end).join('\n');
  if (/ReadOnlyModelViewSet|ListAPIView\)|RetrieveAPIView\)|ListView|DetailView|TemplateView/.test(head) && !/def\s+(post|put|patch|delete|create|update|destroy)\s*\(/.test(body)) return false;
  return /\b(ModelViewSet|CreateAPIView|UpdateAPIView|DestroyAPIView|ListCreateAPIView|RetrieveUpdate\w*APIView|CreateModelMixin|UpdateModelMixin|DestroyModelMixin|CreateView|UpdateView|DeleteView|FormView)\b/.test(head) || /def\s+(post|put|patch|delete|create|update|destroy|perform_create|perform_update)\s*\(|@action\([^)]*methods\s*=\s*\[[^\]]*["'](post|put|patch|delete)/i.test(body);
}

export const python: Check = {
  id: 'python',
  name: 'Django, Flask and FastAPI',
  passed: 'No hard-coded secret keys, open CORS, views anyone can change data through, or user input passed to eval, pickle, the shell or a template.',
  applies: (c: Ctx) => c.files.some((f) => PY.test(f.path)),
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!PY.test(f.path) || f.test) continue;
      const dev = DEV.test(f.path);
      const settings = /(^|\/)settings(\/[\w]+)?\.py$|(^|\/)(config|settings)\.py$/.test(f.path);

      eachLine(f, (text, line) => {
        // ---------------------------------------------------------------- secret keys
        if (settings && !dev && /^\s*SECRET_KEY\s*=\s*(r|b)?["'][^"']{8,}["']/.test(text)) {
          out.push(
            finding(f, line, 'high', 'Django SECRET_KEY is written in the code', 'Anyone who sees this code can forge login sessions, password-reset links and signed cookies for any user.', ['Read SECRET_KEY from an environment variable and generate a new one for production.', 'The old value is in your git history, so replace it, don’t just move it.'], `${at(f.path, line)} hard-codes Django's SECRET_KEY. Please read it from a DJANGO_SECRET_KEY environment variable (fail to start in production if it's missing), add it to .env.example with an empty value, and tell me how to generate a new one. Don't print the old value.`),
          );
        }
        if (/\b(app\.secret_key|app\.config\[\s*["']SECRET_KEY["']\s*\]|JWT_SECRET_KEY["']?\s*\]?)\s*=\s*["'][^"']{4,}["']/.test(text) && !dev) {
          out.push(
            finding(f, line, 'high', 'Flask secret key is written in the code', 'Flask signs session cookies with this key. Anyone who knows it can make a cookie that logs them in as any user.', ['Read the key from an environment variable and generate a new random one.'], `${at(f.path, line)} sets the Flask secret key to a value written in the code. Please read it from a SECRET_KEY environment variable instead, add it to .env.example with an empty value, and tell me how to generate a strong one (python -c "import secrets; print(secrets.token_hex(32))"). Don't print the old value.`),
          );
        }
        if (settings && !dev && /^\s*ALLOWED_HOSTS\s*=\s*\[\s*["']\*["']\s*\]/.test(text)) {
          out.push(finding(f, line, 'medium', 'Django accepts any host name', 'With ALLOWED_HOSTS = ["*"], password-reset emails and absolute links can be made to point at an attacker’s domain.', ['List your real domains in ALLOWED_HOSTS, read from an environment variable.'], `${at(f.path, line)} sets ALLOWED_HOSTS to ["*"]. Please read the allowed host names from an ALLOWED_HOSTS environment variable (comma-separated), with localhost allowed when DEBUG is on.`));
        }

        // ---------------------------------------------------------------- who can call it
        if (/permission_classes\s*=\s*[[(]\s*(permissions\.)?AllowAny\b/.test(text) && classWrites(f, line)) {
          out.push(finding(f, line, 'high', 'A view that changes data is open to everyone (AllowAny)', 'AllowAny means no login is needed. This view can create, change or delete records, so anyone on the internet can do that too.', ['Use IsAuthenticated (and check the record belongs to the user), or limit AllowAny to read-only actions.'], `${at(f.path, line)} uses AllowAny on a Django REST Framework view that changes data. Please change it to IsAuthenticated, make sure users can only change their own records (filter the queryset by request.user), and keep AllowAny only on actions that are meant to be public, if any.`));
        }
        if (settings && /DEFAULT_PERMISSION_CLASSES[\s\S]{0,80}AllowAny/.test(f.lines.slice(line - 1, line + 3).join('\n')) && /DEFAULT_PERMISSION_CLASSES/.test(text)) {
          out.push(finding(f, line, 'high', 'Every API view is public by default (AllowAny)', 'Django REST Framework is set so that any view without its own permission_classes can be called without logging in. One forgotten view is enough.', ['Set DEFAULT_PERMISSION_CLASSES to IsAuthenticated and open up only the views that must be public.'], `${at(f.path, line)} makes AllowAny the default permission for Django REST Framework. Please change the default to IsAuthenticated, then add permission_classes = [AllowAny] only to views that must work logged out (like sign-up and login), and list them for me.`));
        }
        if (/^\s*@csrf_exempt\b/.test(text) && !/webhook|callback|hook/i.test(f.path + (f.lines[line] ?? '') + (f.lines[line + 1] ?? ''))) {
          out.push(finding(f, line, 'medium', 'CSRF protection turned off for a view', 'Another website can make a logged-in user’s browser send this request without them knowing (change their email, delete something).', ['Remove @csrf_exempt and send the CSRF token from your frontend. Only webhooks from other services should be exempt, and they must check a signature.'], `${at(f.path, line)} turns off CSRF protection with @csrf_exempt. If this isn't a webhook, please remove it and send the CSRF token from the frontend (the csrftoken cookie in an X-CSRFToken header). If it is a webhook, verify the sender's signature instead.`));
        }

        // ---------------------------------------------------------------- CORS
        const corsAll = /^\s*(CORS_ALLOW_ALL_ORIGINS|CORS_ORIGIN_ALLOW_ALL)\s*=\s*True/.test(text) || /allow_origins\s*=\s*\[\s*["']\*["']\s*\]/.test(text) || /CORS\([^)]*origins\s*=\s*["']\*["']/.test(text);
        if (corsAll && /CORS_ALLOW_CREDENTIALS\s*=\s*True|allow_credentials\s*=\s*True|supports_credentials\s*=\s*True/.test(f.text) && !dev) {
          out.push(finding(f, line, 'high', 'Any website can make logged-in requests to your API', 'CORS allows every origin together with cookies or credentials. A malicious site can act as your logged-in users and read the answers.', ['Replace the wildcard with a list of your own domains, read from an environment variable.'], `${at(f.path, line)} allows CORS from every origin with credentials. Please restrict the allowed origins to our own domains (from an ALLOWED_ORIGINS environment variable, with localhost in development) and keep credentials on.`));
        }

        // ---------------------------------------------------------------- tokens
        if (/jwt\.decode\([^)]*(verify_signature["']?\s*:\s*False|verify\s*=\s*False)/.test(text)) {
          out.push(finding(f, line, 'high', 'Login token read without checking it', 'The signature check is turned off, so anyone can write their own token and be treated as any user, including an admin.', ['Remove verify_signature False / verify=False and pass your secret and the algorithm you sign with.'], `${at(f.path, line)} decodes a JWT with signature verification turned off. Please verify it with the server-only secret and an explicit algorithms=[...] list, and return 401 if it fails.`));
        }

        // ---------------------------------------------------------------- running someone else's code
        if (/\b(eval|exec)\s*\(/.test(text) && USER_INPUT.test(text)) {
          out.push(finding(f, line, 'critical', 'Runs code sent by the user (eval/exec)', 'Whatever the person sends is run as Python on your server. They can read your keys, your database and every file.', ['Never pass request data to eval or exec. Parse it (json.loads, int(), ast.literal_eval for plain values) instead.'], `${at(f.path, line)} passes request data to eval/exec, which lets anyone run code on my server. Please replace it with safe parsing (json.loads, int(), float(), or ast.literal_eval for plain literals) and validate the result.`));
        }
        if (/\bpickle\.loads?\s*\(|\bdill\.loads?\s*\(|\bjoblib\.load\s*\(/.test(text) && (USER_INPUT.test(text) || /request|upload|redis|cache|cookie/i.test(text))) {
          out.push(finding(f, line, 'high', 'Unpickles data that may come from outside', 'Loading a pickle runs code that’s inside it. If anyone can send or change this data, they can run anything on your server.', ['Use JSON for data that comes from users, other services or a cache.'], `${at(f.path, line)} unpickles data that may come from outside my server. Please switch this to JSON (or another format that can't run code) and validate the fields after loading.`));
        }
        if (/\byaml\.load\s*\(/.test(text) && !/SafeLoader|safe_load|CSafeLoader/.test(text)) {
          out.push(finding(f, line, 'medium', 'yaml.load can run code', 'Without SafeLoader, a YAML file can create Python objects and run code when it’s loaded.', ['Use yaml.safe_load instead.'], `${at(f.path, line)} uses yaml.load without SafeLoader. Please change it to yaml.safe_load.`));
        }
        if ((/\bos\.(system|popen)\s*\(\s*(f["']|[^)]*(\+|%|\.format\())/.test(text) || (/\bsubprocess\.\w+\(/.test(text) && /shell\s*=\s*True/.test(text) && /f["']|\+|%\s*\(|\.format\(|request/.test(text))) && !dev) {
          out.push(finding(f, line, 'high', 'Builds a shell command from text', 'If any part comes from a user (a file name, a URL, a form field), they can add “; rm -rf /” or steal your keys. This is command injection.', ['Use subprocess.run([...]) with a list of arguments and without shell=True.'], `${at(f.path, line)} builds a shell command by joining text. Please rewrite it with subprocess.run([...], check=True, timeout=...) and a list of arguments (no shell=True), and validate any value that comes from a user.`));
        }
        if (/render_template_string\s*\(/.test(text) && (/f["']|\+|\.format\(|%\s*[(\w]/.test(text) || USER_INPUT.test(text))) {
          out.push(finding(f, line, 'high', 'Builds a template from user text', 'If user text ends up inside the template itself, they can write {{ … }} that runs code on your server (server-side template injection).', ['Keep the template fixed and pass user values as variables: render_template_string(TEMPLATE, name=name).'], `${at(f.path, line)} builds a Jinja template from text that may contain user input. Please keep the template string constant and pass the values as keyword arguments instead.`));
        }
        if (/\b(Markup|mark_safe)\s*\(\s*(f["']|[^)]*(\+|\.format\(|%))/.test(text) || (/\b(Markup|mark_safe)\s*\(/.test(text) && USER_INPUT.test(text))) {
          out.push(finding(f, line, 'medium', 'Marks user text as safe HTML', 'Text marked safe isn’t escaped. If it contains anything a user wrote, they can add a script that runs for everyone who views the page.', ['Let the template escape it, or clean it with bleach first.'], `${at(f.path, line)} marks text that may include user input as safe HTML. Please let the template escape it, or sanitize it with bleach (allow-list of tags) before marking it safe.`));
        }

        // ---------------------------------------------------------------- files
        if (/\b(send_file|send_from_directory|FileResponse|open)\s*\(/.test(text) && USER_INPUT.test(text) && !/secure_filename|safe_join|basename/.test(text)) {
          out.push(finding(f, line, 'high', 'Opens a file named by the user', 'A request can ask for ../../.env or /etc/passwd and get your secrets back. This is path traversal.', ['Look the file up by an ID, or use werkzeug’s safe_join / secure_filename and check it stays inside one folder.'], `${at(f.path, line)} opens a file using a name from the request. Please prevent path traversal: resolve the path, check it stays inside the intended folder (or look the file up by ID), and return 404 otherwise.`));
        }
        if (/\.save\s*\(/.test(text) && /\.filename\b/.test(text) && /request\.files|UploadFile|FILES/.test(f.text) && !/secure_filename|uuid|get_valid_filename/.test(f.text)) {
          out.push(finding(f, line, 'high', 'Saves an upload under the name the user chose', 'A file called ../../app.py can overwrite your code. A .html or .svg file can run scripts on your domain.', ['Make your own file name (a random ID), check the type and size, and store uploads outside the code folder.'], `${at(f.path, line)} saves an uploaded file using the user's file name. Please generate a random file name (uuid4 + an allowed extension), check the content type and size, and save it outside the app's code and static folders.`));
        }

        // ---------------------------------------------------------------- mass assignment
        if (/\w+\(\s*\*\*\s*(request\.(json|data|form|POST)|request\.get_json\(\)|await\s+request\.json\(\)|data|payload|body)\b/.test(text) && /\b(objects\.create|Model|\.create|User|Profile|Account|Order)\b/.test(text) && USER_INPUT.test(f.text)) {
          out.push(finding(f, line, 'medium', 'Creates a record from every field the user sends', 'If the request includes is_admin, role, balance or user_id, those get saved too.', ['Pick the allowed fields by name, or use a serializer / Pydantic model that lists them.'], `${at(f.path, line)} passes every field from the request into a model. Please list the allowed fields explicitly (a DRF serializer with fields=..., or a Pydantic model without the sensitive fields) so users can't set role, is_admin, balance or owner fields.`));
        }
      });
    }
    return out.slice(0, 20);
  },
};

/** The URL in a Flask / FastAPI decorator, like @app.post("/orders"). */
export function pyRouteUrl(text: string): string | undefined {
  return /@\w+\.(post|put|patch|delete|route|api_route)\(\s*["']([^"']+)["']/.exec(text)?.[2];
}
