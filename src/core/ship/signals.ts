/** Patterns shared by several launch checks. */

export const ROUTE_FILE = /(^|\/)(app\/(.*\/)?api\/.*\/route|pages\/api\/.*|src\/routes\/.*\+server|server\/api\/.*|netlify\/functions\/.*|supabase\/functions\/[^/]+\/index|functions\/src\/.*|functions\/.*|^api\/.*)\.(m?[jt]sx?)$/;
export const AI_CALL = /\b(openai|anthropic|generateText|streamText|generateObject|chat\.completions|messages\.create|responses\.create|GoogleGenerativeAI|GoogleGenAI|generateContent|replicate\.run|groq|mistral|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis|openrouter)\b/i;
/** The line that actually calls the model, rather than the import. */
export const AI_USE = /\.(chat\.completions|messages|responses|completions)\.create\(|\b(generateText|streamText|generateObject|streamObject|generateContent|replicate\.run)\s*\(|fetch\([^)]*(openai|anthropic|googleapis|groq|openrouter)/i;
export const DB_CONTEXT =/\b(prisma|supabase|drizzle|db\b|database|mongoose|knex|sequelize|pool\.query|firestore|collection\(|sql`|kysely|redis|kv\.|objects\.|session\.(add|commit|execute|delete)|SessionLocal|get_db|sqlalchemy|tortoise|peewee|cursor\(\))/i;
export const DB_WRITE = /\.(insert|update|upsert|delete|create|createMany|updateMany|deleteMany|destroy|save|set|add|remove|findOneAndUpdate|findOneAndDelete|insertOne|insertMany|updateOne|deleteOne)\s*\(|\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/;
export const EMAIL = /\.emails\.send\(|sendMail\(|sgMail\.send|resend|postmark|mailgun/i;
export const AUTH_SIGNAL =
  /\b(auth\(\)|getServerSession|getSession|getUser|currentUser|getAuth|clerk|withAuth|requireAuth|requireUser|ensureAuth|isAuthenticated|verifyToken|verifyIdToken|jwt\.verify|jwtVerify|auth\.getUser|authorization|bearer|x-api-key|CRON_SECRET|validateRequest|getToken\(|req\.user|request\.user|ctx\.user|locals\.user|locals\.session|unauthori[sz]ed|login_required|Depends\(\s*get_current_\w*user|permission_classes|@login_required|LoginRequiredMixin|permission_required|IsAuthenticated|jwt_required|current_user|OAuth2PasswordBearer|HTTPBearer|is_authenticated)\b|status\(\s*401|status:\s*401|\b401\b/i;
export const RATE_LIMIT = /rate.?limit|ratelimit|limiter|upstash|throttle|slowDown|quota|credits|usage.?limit|max.?requests|arcjet/i;
/** Sign-up, login and password-reset routes are meant to work without a login. */
export const PUBLIC_AUTH_ROUTE = /(^|\/|-|_)(sign-?up|signin|sign-in|log-?in|register|forgot|reset|verify|otp|magic-?link|login-code|callback)(\/|\.|-|_|$)|(^|\/)auth\//i;

/** Code that handles a request: an API route, a server action or an Express/Flask-style handler. */
export function isHandler(path: string, text: string): boolean {
  return (
    ROUTE_FILE.test(path) ||
    /^\s*(['"])use server\1/m.test(text.slice(0, 300)) ||
    /\b(app|router|server)\.(get|post|put|patch|delete)\s*\(/.test(text) ||
    /@(app|router|bp|api)\.(get|post|put|patch|delete|route)\(/.test(text)
  );
}
