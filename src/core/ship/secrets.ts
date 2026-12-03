/**
 * Recognising real keys. Each provider has a distinct key format, so we can say "this is your
 * OpenAI key" and link to the page where you rotate it, instead of a vague "possible secret".
 * Secret values never leave this file unmasked.
 */

export interface KeyKind {
  id: string;
  name: string;
  re: RegExp;
  /** The environment variable people usually use. */
  env: string;
  /** Where to rotate it. */
  rotate: string;
  /** Test keys and keys that are usually restricted can't be worse than this. */
  max?: 'critical' | 'high' | 'medium' | 'low';
}

export const KEY_KINDS: KeyKind[] = [
  { id: 'openrouter', name: 'OpenRouter API key', re: /\bsk-or-v1-[a-f0-9]{48,}\b/g, env: 'OPENROUTER_API_KEY', rotate: 'https://openrouter.ai/settings/keys' },
  { id: 'anthropic', name: 'Anthropic (Claude) API key', re: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{30,}/g, env: 'ANTHROPIC_API_KEY', rotate: 'https://console.anthropic.com/settings/keys' },
  { id: 'openai', name: 'OpenAI API key', re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/g, env: 'OPENAI_API_KEY', rotate: 'https://platform.openai.com/api-keys' },
  { id: 'stripe', name: 'Stripe secret key', re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/g, env: 'STRIPE_SECRET_KEY', rotate: 'https://dashboard.stripe.com/apikeys' },
  { id: 'stripe-test', name: 'Stripe test secret key', re: /\b(?:sk|rk)_test_[A-Za-z0-9]{20,}/g, env: 'STRIPE_SECRET_KEY', rotate: 'https://dashboard.stripe.com/test/apikeys', max: 'medium' },
  { id: 'stripe-webhook', name: 'Stripe webhook secret', re: /\bwhsec_[A-Za-z0-9]{24,}/g, env: 'STRIPE_WEBHOOK_SECRET', rotate: 'https://dashboard.stripe.com/webhooks' },
  { id: 'supabase-secret', name: 'Supabase secret key', re: /\bsb_secret_[A-Za-z0-9_-]{20,}/g, env: 'SUPABASE_SECRET_KEY', rotate: 'Supabase dashboard → Project Settings → API Keys' },
  { id: 'aws', name: 'AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, env: 'AWS_ACCESS_KEY_ID', rotate: 'https://console.aws.amazon.com/iam/home#/security_credentials' },
  { id: 'github', name: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/g, env: 'GITHUB_TOKEN', rotate: 'https://github.com/settings/tokens' },
  { id: 'slack', name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, env: 'SLACK_TOKEN', rotate: 'https://api.slack.com/apps' },
  { id: 'slack-webhook', name: 'Slack webhook URL', re: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/g, env: 'SLACK_WEBHOOK_URL', rotate: 'https://api.slack.com/apps', max: 'high' },
  { id: 'discord-webhook', name: 'Discord webhook URL', re: /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{50,}/g, env: 'DISCORD_WEBHOOK_URL', rotate: 'Discord → Server Settings → Integrations → Webhooks', max: 'high' },
  { id: 'sendgrid', name: 'SendGrid API key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g, env: 'SENDGRID_API_KEY', rotate: 'https://app.sendgrid.com/settings/api_keys' },
  { id: 'resend', name: 'Resend API key', re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g, env: 'RESEND_API_KEY', rotate: 'https://resend.com/api-keys' },
  { id: 'groq', name: 'Groq API key', re: /\bgsk_[A-Za-z0-9]{40,}/g, env: 'GROQ_API_KEY', rotate: 'https://console.groq.com/keys' },
  { id: 'replicate', name: 'Replicate API token', re: /\br8_[A-Za-z0-9]{30,}/g, env: 'REPLICATE_API_TOKEN', rotate: 'https://replicate.com/account/api-tokens' },
  { id: 'huggingface', name: 'Hugging Face token', re: /\bhf_[A-Za-z0-9]{30,}/g, env: 'HF_TOKEN', rotate: 'https://huggingface.co/settings/tokens' },
  { id: 'xai', name: 'xAI (Grok) API key', re: /\bxai-[A-Za-z0-9]{40,}/g, env: 'XAI_API_KEY', rotate: 'https://console.x.ai' },
  { id: 'twilio', name: 'Twilio API key', re: /\bSK[0-9a-f]{32}\b/g, env: 'TWILIO_API_KEY', rotate: 'https://console.twilio.com' },
  { id: 'google', name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, env: 'GOOGLE_API_KEY', rotate: 'https://console.cloud.google.com/apis/credentials', max: 'high' },
  { id: 'private-key', name: 'Private key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g, env: 'PRIVATE_KEY', rotate: 'wherever this key was created' },
  { id: 'database-url', name: 'Database password', re: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:'"`@/]+:[^\s'"`@]{3,}@[^\s'"`]+/g, env: 'DATABASE_URL', rotate: 'your database provider (reset the database password)' },
];

/** Values people put in examples and tutorials. */
const PLACEHOLDER = /x{5,}|\.\.\.|<[^>]*>|\$\{|\{\{|your[-_]?|example|placeholder|dummy|fake|sample|redacted|replace|changeme|insert|0{12,}|1234567890|abcdefghij/i;
const LOCAL_DB = /@(localhost|127\.0\.0\.1|0\.0\.0\.0|host\.docker\.internal|db|postgres|mysql|mongo|mongodb|redis|database)(:\d+)?([/?]|$)|:(password|postgres|pass|secret|root|admin|example)@/i;

export interface KeyHit {
  kind: KeyKind;
  value: string;
  index: number;
}

/** Find provider keys on one line. */
export function findKeys(line: string): KeyHit[] {
  const hits: KeyHit[] = [];
  const taken: [number, number][] = [];
  for (const kind of KEY_KINDS) {
    kind.re.lastIndex = 0;
    for (let m = kind.re.exec(line); m; m = kind.re.exec(line)) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      if (PLACEHOLDER.test(m[0])) continue;
      if (kind.id === 'database-url' && LOCAL_DB.test(m[0])) continue;
      taken.push([start, end]);
      hits.push({ kind, value: m[0], index: start });
    }
  }
  return hits;
}

/** A JWT's payload, when it looks like one. Supabase keys are JWTs with a role. */
export function jwtRole(token: string): string | undefined {
  const part = token.split('.')[1];
  if (!part) return undefined;
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4));
    const payload = JSON.parse(json) as { role?: unknown; iss?: unknown };
    return typeof payload.role === 'string' ? payload.role : undefined;
  } catch {
    return undefined;
  }
}

export const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

/** "sk-proj-Ab…(164 characters)": enough to recognise, useless to an attacker. */
export function mask(value: string): string {
  if (value.includes('://')) return value.replace(/:\/\/([^:]+):[^@]+@/, '://$1:••••••@');
  return `${value.slice(0, Math.min(8, Math.floor(value.length / 4)))}••••••`;
}

/** The line with every secret on it masked, trimmed for display. */
export function maskLine(line: string, values: string[]): string {
  let out = line;
  for (const v of values) out = out.split(v).join(mask(v));
  out = out.trim();
  return out.length > 160 ? out.slice(0, 157) + '…' : out;
}

/** Hard-coded values assigned to something called a secret, password, token or key. */
export const GENERIC_SECRET = /\b([A-Za-z_$][\w$]*?(?:secret|password|passwd|pwd|api_?key|apikey|access_?token|auth_?token|private_?key|client_?secret)[\w$]*)\s*[:=]\s*["'`]([^"'`\s]{12,})["'`]/gi;

export function looksRandom(v: string): boolean {
  if (PLACEHOLDER.test(v)) return false;
  if (/^[A-Z][A-Z0-9_]+$/.test(v)) return false; // an env var name
  if (/^(https?:|\/|\.\/|[\w-]+\.(com|io|dev|app)\b)/.test(v)) return false;
  if (/^[a-z]+([-_][a-z]+)+$/i.test(v)) return false; // a slug like "reset-password-form"
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length;
  return kinds >= 2 && /\d/.test(v);
}
