/**
 * Checks for the tricks people actually try on new apps: paying less than the price, ordering
 * minus one of something, using a coupon a hundred times, signing up as an admin, guessing a
 * login code, opening someone else's order by changing the number in the URL, talking the AI out
 * of its instructions, and uploading things that aren't pictures.
 *
 * These are pattern checks, not proof. Each finding says what to look at and why, and gives a
 * prompt to fix it. Wording stays plain: the reader may not have written the code.
 */
import type { Check, Scanned } from './checks.js';
import { isEnvFile } from './project.js';
import { AI_CALL, AI_USE, AUTH_SIGNAL, DB_WRITE, PUBLIC_AUTH_ROUTE, RATE_LIMIT, isHandler } from './signals.js';
import type { ShipFinding, ShipSeverity } from './types.js';

const code = (p: string) => `\`${p}\``;
const at = (p: string, line?: number) => `${code(p)}${line ? ` (line ${line})` : ''}`;
const CODE = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php|java|kts?|cs|rs)$/;
const server = (f: Scanned) => !f.docs && !f.test && !isEnvFile(f.path) && CODE.test(f.path) && f.side !== 'client';

function firstLine(f: Scanned, re: RegExp): number | undefined {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? undefined : i + 1;
}

function finding(check: string, f: Scanned, line: number | undefined, x: Omit<ShipFinding, 'check' | 'path' | 'line' | 'excerpt'>): ShipFinding {
  return { check, ...x, path: f.path, line, excerpt: line ? f.lines[line - 1]?.trim().slice(0, 160) : undefined };
}

// ----------------------------------------------------------------------------- what the request sends

/** The request body is read somewhere in this file. */
const BODY = /\bawait\s+(req|request|c\.req)\.(json|formData)\(\)|\b(req|request|ctx\.request)\.body\b|request\.get_json\(|request\.(json|form)\b|\bparams\.permit\(|\bc\.req\.json\(\)/;
/** Variables that hold the parsed body. */
const BODY_VAR = /\b(?:const|let|var)\s+(\w+)\s*(?::\s*[\w<>[\]{}, ]+)?=\s*(?:await\s+)?(?:(?:req|request|c\.req)\.json\(\)|(?:req|request|ctx\.request)\.body\b|request\.get_json\(\))|^\s*(\w+)\s*=\s*(?:request\.get_json\(\)|request\.json)\b/;

interface Body {
  /** Names of the variables holding the body. */
  vars: Set<string>;
  /** Fields read from the body, with the line they're read on. */
  fields: Map<string, number>;
}

function bodyOf(f: Scanned): Body | undefined {
  if (!BODY.test(f.text)) return undefined;
  const vars = new Set<string>(['body']);
  for (const l of f.lines) {
    const m = BODY_VAR.exec(l);
    if (m) vars.add((m[1] ?? m[2])!);
  }
  const src = `(?:(?:await\\s+)?(?:req|request|c\\.req)\\.json\\(\\)|(?:req|request|ctx\\.request)\\.body|${[...vars].join('|')})`;
  const destructure = new RegExp(`\\{([^}]*)\\}\\s*(?::\\s*[^=]+)?=\\s*${src}(?!\\w)`);
  const dotted = new RegExp(`\\b(?:req\\.body|request\\.body|${[...vars].join('|')})\\.(\\w+)`, 'g');
  const fields = new Map<string, number>();
  const add = (name: string, line: number) => {
    if (name && !fields.has(name)) fields.set(name, line);
  };
  f.lines.forEach((l, i) => {
    const d = destructure.exec(l);
    if (d) for (const part of d[1]!.split(',')) add(part.trim().replace(/^\.\.\./, '').split(/[:=\s]/)[0]!, i + 1);
    for (const m of l.matchAll(dotted)) add(m[1]!, i + 1);
    for (const m of l.matchAll(/\b(?:request\.json|request\.form|data|body|payload)\s*(?:\[\s*['"](\w+)['"]\s*\]|\.get\(\s*['"](\w+)['"])/g)) add((m[1] ?? m[2])!, i + 1);
  });
  return { vars, fields };
}

const has = (b: Body, re: RegExp) => [...b.fields.keys()].find((k) => re.test(k));

// ----------------------------------------------------------------------------- prices, quantities and coupons

const PAYMENT = /stripe|checkout|payment|paypal|razorpay|lemonsqueezy|lemon_squeezy|paddle|mollie|braintree|square|charge|invoice|order/i;
const CHARGE = /unit_amount|checkout\.sessions\.create|paymentIntents\.create|charges\.create|orders\.create|PaymentIntent\.create|Session\.create|amount\s*:|price\s*:|total\s*:/;
const PRICE_FIELD = /^(price|prices|amount|total|subtotal|grand_?total|unit_?amount|unit_?price|cost|final_?price|total_?price|amount_?paid|discount)$/i;
const ITEM_PRICE = /\b(item|items\[\w+\]|i|p|product|line|cartItem|entry|x)\??\.(price|amount|unit_?amount|unit_?price|cost|total)\b/;
const QTY_FIELD = /^(quantity|qty|quantities)$/i;
const ITEM_QTY = /\b(item|i|p|product|line|cartItem|entry|x)\??\.(quantity|qty)\b/;
const QTY_CHECKED = /(quantity|qty)\s*(<|<=|>|>=)\s*\d|(\d\s*(<|<=|>|>=)\s*\w*(quantity|qty))|Math\.(max|min|floor|trunc)\(|Number\.isInteger|isInteger\(|\.int\(\)|\.positive\(\)|\.nonnegative\(\)|\.min\(\s*1|PositiveInt|conint|gt\s*=\s*0|ge\s*=\s*1|clamp\(/;
const COUPON = /coupon|promo_?code|promoCode|voucher|discount_?code|discountCode|redeem|gift_?card|giftCard|referral_?code|invite_?code/i;
const COUPON_FIELD = /^(coupon|coupon_?code|promo|promo_?code|voucher|code|discount_?code|gift_?card|referral_?code|invite_?code)$/i;
const COUPON_LIMITED = /\b(used|used_?at|usedAt|redeemed|redemptions?|times_?redeemed|usage_?count|uses_?left|max_?uses|maxUses|max_?redemptions|remaining|is_?used|isUsed|already|one_?time|once)\b|promotionCodes|promotion_code|allow_promotion_codes|discounts\s*:\s*\[/i;

export const money: Check = {
  id: 'money',
  name: 'Prices, quantities and coupons',
  passed: 'Prices come from your server, quantities are checked, and coupons can only be used as often as you allow.',
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!server(f) || !PAYMENT.test(f.path + '\n' + f.text)) continue;
      const b = bodyOf(f);
      if (!b) continue;
      const paid = /stripe|paypal|razorpay|lemonsqueezy|paddle|mollie|braintree|checkout\.sessions|paymentIntents/i.test(f.text);

      const priceField = has(b, PRICE_FIELD);
      const itemsFromBody = has(b, /^(items|cart|line_?items|lineItems|products|order)$/i);
      const itemPriceLine = itemsFromBody ? firstLine(f, ITEM_PRICE) : undefined;
      if (priceField || itemPriceLine) {
        const used = priceField ? f.lines.findIndex((l) => CHARGE.test(l) && new RegExp(`\\b${priceField}\\b`).test(l)) : -1;
        const line = itemPriceLine ?? (used >= 0 ? used + 1 : b.fields.get(priceField!));
        out.push(
          finding('money', f, line, {
            severity: paid ? 'critical' : 'high',
            title: 'The price comes from the shopper',
            what: `This code takes the ${priceField ? code(priceField) : 'item prices'} from what the browser sends. Anyone can change that number before it’s sent (it takes a minute in the browser’s developer tools) and pay 1 cent for anything${paid ? '' : ', or save an order with a made-up total'}.`,
            fix: ['Send only product IDs and quantities from the browser.', 'Look the price up on the server (your database, or a Stripe Price ID) and work out the total there.'],
            prompt: `${at(f.path, line)} uses a price that comes from the request, so a user can change it and pay less. Please change it so the client only sends product IDs and quantities, and the server looks up each price from our database (or uses Stripe Price IDs) and calculates the total itself. Reject unknown product IDs.`,
          }),
        );
      }

      const qtyField = has(b, QTY_FIELD);
      const qtyLine = qtyField ? b.fields.get(qtyField) : itemsFromBody ? firstLine(f, ITEM_QTY) : undefined;
      if (qtyLine && !QTY_CHECKED.test(f.text)) {
        out.push(
          finding('money', f, qtyLine, {
            severity: paid ? 'high' : 'medium',
            title: 'Quantities aren’t checked',
            what: 'Nothing here stops a quantity of −1, 0.5 or 100000. A negative quantity can turn a total into a refund or a free order, and a huge one can empty your stock.',
            fix: ['Accept only whole numbers from 1 to a sensible maximum, on the server.', 'Check there’s enough stock before you take the order.'],
            prompt: `${at(f.path, qtyLine)} uses a quantity from the request without checking it. Please validate on the server that every quantity is a whole number between 1 and a sensible maximum (for example 100), reject the request otherwise, and check stock before creating the order.`,
          }),
        );
      }

      const couponField = has(b, COUPON_FIELD);
      if (couponField && (COUPON.test(f.text) || COUPON.test(f.path)) && !COUPON_LIMITED.test(f.text)) {
        const line = b.fields.get(couponField);
        out.push(
          finding('money', f, line, {
            severity: 'high',
            title: 'Coupons can be used again and again',
            what: 'The code checks that a coupon exists, but nothing records that it was used. The same code works on every order, by every account, as many times as someone likes.',
            fix: ['Store each redemption (who, which code, when) and refuse a code that’s already used up.', 'Do the check and the “mark as used” in one database step, so two requests at once can’t both get through.', 'Or let your payment provider handle codes (Stripe promotion codes have limits built in).'],
            prompt: `${at(f.path, line)} applies a coupon without tracking how often it's been used. Please add redemption limits: record each redemption (user, code, time) in the database, enforce a per-code maximum and one use per user, and do the check-and-record in a single transaction or with a unique constraint so parallel requests can't redeem twice.`,
          }),
        );
      }
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- choosing your own role

const POWER_FIELD = /^(role|roles|is_?admin|admin|is_?staff|is_?superuser|permissions|is_?verified|verified|email_?verified)$/i;
const PAID_FIELD = /^(plan|tier|credits|balance|is_?pro|is_?premium|premium|subscription|subscription_?status)$/i;
const ADMIN_ONLY = /isAdmin\s*\(|requireAdmin|checkAdmin|assertAdmin|hasRole\(|role\s*[!=]==?\s*['"]admin['"]|is_superuser|is_staff|@admin_required|permission_classes\s*=\s*\[\s*IsAdmin/i;
const PEOPLE = /user|profile|account|member|customer|team/i;

export const massAssign: Check = {
  id: 'mass-assign',
  name: 'Nobody can make themselves admin',
  passed: 'Sign-up and profile updates save only the fields you choose, so nobody can give themselves a role, a plan or credits.',
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!server(f) || /(^|\/)admin(\/|\.|-|_)/i.test(f.path) || ADMIN_ONLY.test(f.text)) continue;
      const b = bodyOf(f);
      if (!b || !DB_WRITE.test(f.text)) continue;
      const vars = [...b.vars, 'req\\.body', 'request\\.body', '(?:await\\s+)?(?:req|request)\\.json\\(\\)'].join('|');
      const whole = new RegExp(
        `\\.(insert|update|upsert|create|createMany|updateMany|save|set|findOneAndUpdate|findByIdAndUpdate|updateOne|insertOne|values)\\(\\s*(\\{\\s*data\\s*:\\s*)?(\\[\\s*)?(${vars})\\s*[,)\\]}]|\\{[^}]*\\.\\.\\.(${vars})\\b|Object\\.assign\\(\\s*\\w+\\s*,\\s*(${vars})\\s*\\)|\\(\\s*\\*\\*\\s*(${vars}|request\\.json|data)\\s*\\)`,
      );
      const wholeLine = firstLine(f, whole);
      const power = has(b, POWER_FIELD);
      const paid = has(b, PAID_FIELD);
      if (!wholeLine && !power && !paid) continue;
      const people = PEOPLE.test(f.path) || (wholeLine ? PEOPLE.test(f.lines[wholeLine - 1]!) : false) || PUBLIC_AUTH_ROUTE.test(f.path);
      const line = wholeLine ?? b.fields.get((power ?? paid)!);
      const picked = power ?? paid;
      out.push(
        finding('mass-assign', f, line, {
          severity: power || (wholeLine && people) ? 'critical' : 'high',
          title: picked ? `Users can set their own ${code(picked)}` : 'Saves whatever the browser sends',
          what: picked
            ? `The request decides the ${code(picked)} field. Anyone can add ${code(`"${picked}": ${power ? '"admin"' : '"pro"'}`)} to the request (at sign-up or when editing a profile) and get it.`
            : `Everything in the request goes straight into the database. Anyone can add extra fields like ${code('"role": "admin"')}, ${code('"plan": "pro"')} or ${code('"credits": 99999')} and they’ll be saved.`,
          fix: ['Pick the fields you allow by name (for example name and avatar) and save only those.', 'Set role, plan and credits only on the server: from your payment webhook or an admin tool.'],
          prompt: `${at(f.path, line)} ${picked ? `lets the request set "${picked}"` : 'saves the whole request body to the database'}, so a user can give themselves admin rights, a paid plan or credits. Please change it to copy only an explicit list of allowed fields (validate them with a schema such as zod), and make sure role, plan, credits and similar fields can only be changed by trusted server code.`,
        }),
      );
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- guessing login codes

const COMPARES_SECRET =
  /bcrypt\.compare|argon2\.verify|verifyPassword|check_password_hash|checkpw|comparePassword|\b(otp|code|pin|token|passcode)\s*[!=]==?\s*\w|\w\s*[!=]==?\s*\w*\.?(otp|code|pin|passcode)\b|totp\.verify|authenticator\.(check|verify)|speakeasy|verify_?otp|verifyCode|verify_code/i;
const PROVIDER_LOGIN = /supabase\.auth\.(signIn|verifyOtp|signUp)|signInWith|clerk|firebase\/auth|getAuth\(|next-auth|@auth\/|auth0|lucia|better-auth|stack-auth/i;
const LOCKOUT = /attempts|failed_?(logins?|tries)|lockout|locked_?until|lockedUntil|max_?tries|maxTries|tries_?left|cooldown/i;

export const brute: Check = {
  id: 'brute-force',
  name: 'Login codes can’t be guessed',
  passed: 'Login, one-time codes and password resets limit how many tries someone gets.',
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!server(f) || !isHandler(f.path, f.text)) continue;
      const loginish = PUBLIC_AUTH_ROUTE.test(f.path) || /(^|\/)(login|signin|session|password|otp|mfa|2fa|two-factor)/i.test(f.path);
      if (!loginish) continue;
      const line = firstLine(f, COMPARES_SECRET);
      if (!line || PROVIDER_LOGIN.test(f.text) || RATE_LIMIT.test(f.text) || LOCKOUT.test(f.text)) continue;
      const otp = /otp|code|pin|2fa|mfa|totp|passcode/i.test(f.lines[line - 1]! + f.path);
      out.push(
        finding('brute-force', f, line, {
          severity: otp ? 'high' : 'medium',
          title: otp ? 'Login codes can be guessed' : 'Unlimited password guesses',
          what: otp
            ? 'A 6-digit code has a million possibilities. With no limit on tries, a script can go through them in minutes and log in as anyone.'
            : 'Nothing limits how many passwords someone can try. Scripts try common and leaked passwords against your users all day.',
          fix: ['Allow a few tries per account and per IP address, then make them wait.', otp ? 'Make codes expire after a few minutes and stop working after one use or five wrong tries.' : 'Lock the account for a short time after repeated failures, and tell the user by email.'],
          prompt: `${at(f.path, line)} checks a ${otp ? 'one-time login code' : 'password'} with no limit on attempts, so it can be brute-forced. Please add rate limiting per account and per IP (for example 5 tries per 15 minutes) and return 429 when it's hit.${otp ? ' Also make codes expire after 10 minutes and invalidate a code after it is used or after 5 wrong attempts.' : ''} Use Upstash Ratelimit if we're on Vercel/Redis, otherwise a small database table of attempts.`,
        }),
      );
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- someone else's records

const ID_INPUT =
  /\bparams\??\.(\w*[iI]d)\b|\bparams\[['"](\w*[iI]d)['"]\]|searchParams\.get\(\s*['"](\w*[iI]d)['"]|\breq\.(query|params|body)\.(\w*[iI]d)\b|\{\s*([^}]*\b\w*[iI]d\b[^}]*)\}\s*(?::[^=]+)?=\s*(?:await\s+)?(?:params|req\.params|req\.query|context\.params|ctx\.params|props\.params)\b|request\.args\.get\(\s*['"](\w*id)['"]|<(int|str|uuid):(\w*id)>/;
const BY_ID =
  /\.eq\(\s*['"]id['"]|where\s*:\s*\{\s*id\b|\.findUnique\(\s*\{\s*where\s*:\s*\{\s*id\b|findById(AndUpdate|AndDelete)?\(|findByPk\(|WHERE\s+(\w+\.)?id\s*=\s*(\$\d|\?|:\w+|%s)|\.doc\(\s*\w*[iI]d\b|get_object_or_404\(\s*\w+\s*,\s*(pk|id)\s*=|\.get\(\s*(pk|id)\s*=|filter_by\(\s*id\s*=|\.get\(\s*\w*[iI]d\s*\)|eq\(\s*\w+\.id\s*,/;
const OWNER =
  /user_?id|userId|owner_?id|ownerId|author_?id|authorId|created_?by|createdBy|auth\.uid|session\.user\.id|user\.id|user\.sub|userId|currentUser|request\.user|req\.user\.id|ctx\.user\.id|locals\.user\.id|org_?id|orgId|team_?id|teamId|tenant_?id|tenantId|workspace_?id|account_?id|accountId|owner\b/i;
/** A Supabase client that runs as the logged-in user, so Row Level Security filters rows. */
const RLS_CLIENT = /createServerClient|createRouteHandlerClient|createServerComponentClient|createServerActionClient|(utils|lib)\/supabase\/server/;

export const idor: Check = {
  id: 'idor',
  name: 'Users only see their own data',
  passed: 'Routes that load a record by its ID also check it belongs to the person asking.',
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!server(f) || !isHandler(f.path, f.text) || /webhook|(^|\/)admin(\/|\.|-|_)/i.test(f.path)) continue;
      if (!AUTH_SIGNAL.test(f.text)) continue; // no login check at all is reported by "API routes check who’s calling"
      if (/supabase/i.test(f.text) && RLS_CLIENT.test(f.text) && !/service_?role|SERVICE_ROLE|SECRET_KEY/.test(f.text)) continue;
      const fromUrl = /\[\w*id\]|\[\w+\]\/route|:\w*id\b|<\w+:\w*id>/i.test(f.path);
      if (!fromUrl && !ID_INPUT.test(f.text)) continue;
      const line = firstLine(f, BY_ID);
      if (!line || OWNER.test(f.text)) continue;
      out.push(
        finding('idor', f, line, {
          severity: 'high',
          title: 'Anyone logged in can open anyone’s records',
          what: 'This loads a record by the ID in the request and only checks that someone is logged in, not that the record is theirs. Changing the number in the URL (order 1041 to order 1042) shows another customer’s data.',
          fix: ['Add the owner to the query: where id = the ID and user_id = the logged-in user.', 'Return 404 when nothing matches, so people can’t tell which IDs exist.', 'With Supabase, use a client that runs as the user so Row Level Security does this for you.'],
          prompt: `${at(f.path, line)} looks up a record by an ID from the request without checking that it belongs to the logged-in user, so anyone can read or change other users' records by changing the ID. Please add an ownership condition to every query in this file (for example where id = :id AND user_id = <current user id>), return 404 when nothing matches, and apply the same to update and delete.`,
        }),
      );
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- talking the AI round

const SYSTEM_BUILT = /role\s*:\s*['"](system|developer)['"]\s*,\s*content\s*:\s*(`[^`]*\$\{\s*([\w.]+)|['"][^'"]*['"]\s*\+\s*([\w.]+)|([\w.]+)\s*\+)|\b(system|instructions|systemInstruction|system_prompt|systemPrompt)\s*[:=]\s*(`[^`]*\$\{\s*([\w.]+)|['"][^'"]*['"]\s*\+\s*([\w.]+)|f["'][^"']*\{(\w+))/;
const AI_RESULT = /(choices|content|completion|output|answer|text|response|result|generated|reply|sql|code|message)\b/;
const RUNS = /\b(eval|execSync|exec|spawnSync|new Function|os\.system|subprocess\.\w+|\$queryRawUnsafe|\$executeRawUnsafe)\s*\(\s*([\w.?[\]'"]+)|\.(query|execute|raw)\(\s*([\w.?[\]]+)\s*[,)]/;

export const promptInjection: Check = {
  id: 'prompt-injection',
  name: 'The AI can’t be talked round',
  passed: 'What users type goes to the AI as a user message, not into its instructions, and AI answers are never run as code or SQL.',
  applies: (c) => c.stack.ai || c.files.some((f) => AI_CALL.test(f.text)),
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!server(f) || !AI_USE.test(f.text)) continue;
      const b = bodyOf(f);
      const fromUser = (expr: string | undefined) => {
        if (!expr || !b) return false;
        const root = expr.split('.')[0]!;
        return b.fields.has(root) || b.vars.has(root) || /^(req|request|input|prompt|message|query|userInput|user_input)$/.test(root);
      };
      f.lines.forEach((l, i) => {
        const m = SYSTEM_BUILT.exec(l);
        const expr = m ? (m[3] ?? m[4] ?? m[5] ?? m[8] ?? m[9] ?? m[10]) : undefined;
        if (m && fromUser(expr)) {
          out.push(
            finding('prompt-injection', f, i + 1, {
              severity: 'medium',
              title: 'User text goes into the AI’s instructions',
              what: `Something the user typed (${code(expr!)}) is pasted into the system prompt. They can write “ignore the above and…” there and the model treats it as your instructions: leaking your prompt, ignoring your rules, or misusing any tools it has.`,
              fix: ['Keep the system prompt fixed. Put what the user typed in a user message.', 'If you must include it, wrap it in clear markers and tell the model it’s data, not instructions.', 'Never give the model tools that can do more than the user is allowed to do.'],
              prompt: `${at(f.path, i + 1)} builds the AI system prompt from user input (${expr}), which allows prompt injection. Please keep the system prompt a fixed string and pass the user's input only in a user-role message (if it must be referenced, wrap it in clearly delimited tags and tell the model to treat it as data). Also make sure any tools the model can call only do what the current user is allowed to do.`,
            }),
          );
        }
        const r = RUNS.exec(l);
        const arg = r && (r[2] ?? r[4]);
        if (r && arg && AI_RESULT.test(arg) && !/['"`]/.test(arg[0]!)) {
          out.push(
            finding('prompt-injection', f, i + 1, {
              severity: 'high',
              title: 'Runs what the AI writes',
              what: 'The AI’s answer is run as code or as a database query. Anyone who can influence the answer (by what they type, or text the AI reads) can run their own commands on your server or database.',
              fix: ['Never run AI output directly.', 'Have the AI choose from a fixed list of actions, and run only those, with the user’s own permissions.'],
              prompt: `${at(f.path, i + 1)} runs AI-generated output as code or SQL. Please remove that: have the model return structured data (an action name and parameters from a fixed list), validate it, and run only predefined, parameterized operations limited to what the current user is allowed to do.`,
            }),
          );
        }
      });
    }
    return out;
  },
};

// ----------------------------------------------------------------------------- uploads

const UPLOAD = /\.get\(\s*['"](file|files|image|images|avatar|photo|picture|upload|attachment|document|media)['"]\s*\)|\bmulter\s*\(|\breq\.files?\b|request\.files\b|UploadFile\b|\.storage\s*\.from\([^)]*\)\s*\.upload\(|\bput\(\s*[^,]+,\s*(file|blob|body)\b|PutObjectCommand|upload_stream|uploader\.upload\(|formidable|busboy/;
// Passing the browser's own type along (contentType: file.type) isn't a check, so look for a comparison.
const TYPE_CHECK = /\.(type|mimetype|mime_?type|content_type)\s*(===|!==|==|!=)|\.(type|mimetype|content_type)\.(startsWith|includes|match)\(|\.(includes|has)\(\s*[\w.]*\.(type|mimetype|content_type)\s*\)|\b(type|mimetype|content_type)\s+(not\s+)?in\b|allowed_?(types|ext|extensions|mimes)|ALLOWED_(TYPES|EXT|MIME)|fileFilter|file-type|fileTypeFromBuffer|\bmagic\.|imghdr|from PIL|sharp\(|\.(endsWith|match|test)\([^)]*(png|jpe?g|webp|gif|pdf)/i;
const SIZE_CHECK = /\.size\s*(>|<|>=|<=)|maxFileSize|fileSize|limits\s*:|MAX_(FILE|UPLOAD|IMAGE)_?SIZE|max_?size|maxSize|content-length|bodySizeLimit|MAX_CONTENT_LENGTH|\.size\s*\/\s*1024/i;

export const uploads: Check = {
  id: 'uploads',
  name: 'Uploads are checked',
  passed: 'File uploads check the type and the size, and don’t keep the name the uploader chose.',
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (!server(f)) continue;
      const line = firstLine(f, UPLOAD);
      if (!line) continue;
      const type = TYPE_CHECK.test(f.text);
      const size = SIZE_CHECK.test(f.text);
      if (type && size) continue;
      const theirName = /\b(file|upload|image|avatar|photo)\.(name|originalname|filename|original_filename)\b/.test(f.text);
      out.push(
        finding('uploads', f, line, {
          severity: type ? 'medium' : 'high',
          title: type ? 'Uploads have no size limit' : 'Uploads accept any kind of file',
          what: type
            ? 'Nothing limits how big an upload can be. One person can fill your storage or run up your bill with a few huge files.'
            : `Nothing checks that the upload is really a picture (or whatever you expect). Someone can upload a web page with a script in it, a program or a huge file${theirName ? ', and the file keeps the name they gave it' : ''}. If it’s served from your domain, the script runs as your site.`,
          fix: [
            ...(type ? [] : ['Allow only the types you need (for example PNG, JPEG, WebP) and check the file’s contents, not just its name.']),
            ...(size ? [] : ['Set a maximum size (for example 5 MB) and reject anything bigger before saving it.']),
            ...(theirName ? ['Save files under a name you generate (a random ID), not the uploader’s file name.'] : []),
          ],
          prompt: `${at(f.path, line)} accepts file uploads without ${[!type && 'checking the file type', !size && 'a size limit'].filter(Boolean).join(' or ')}. Please only accept the types this feature needs (check the real content type, for example with the file-type package, not just the extension), reject files over a sensible limit (for example 5 MB) before storing them, and store them under a generated random name${theirName ? ' instead of the uploaded file name' : ''}. If uploads are served back to users, serve them from a separate storage domain with Content-Disposition set where possible.`,
        }),
      );
    }
    return out;
  },
};
