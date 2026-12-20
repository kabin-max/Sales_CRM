/**
 * Test-site password accounts (src/lib/testLogin.ts) have no Google token. They
 * send their Supabase session instead, as `Authorization: Bearer <jwt>`.
 *
 * Off unless the TEST_LOGIN_EMAILS secret lists the exact addresses; unset it to
 * switch every test account off. Department and role checks still apply after this.
 */
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface TestLoginConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  /** Raw TEST_LOGIN_EMAILS value, comma separated. */
  emails: string | undefined;
  fetch?: FetchLike;
}

/** The verified address of an allowed test account, or null (caller falls back to Google). */
export async function verifyTestLoginRequest(req: Request, cfg: TestLoginConfig): Promise<string | null> {
  const allowed = (cfg.emails ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length || req.headers.get('x-google-access-token')) return null;
  const authorization = req.headers.get('authorization') ?? '';
  if (!/^Bearer \S+$/i.test(authorization)) return null;
  try {
    // Supabase checks the signature, expiry and that the account still exists.
    const resp = await (cfg.fetch ?? fetch)(`${cfg.supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`, {
      headers: { apikey: cfg.supabaseAnonKey, Authorization: authorization },
    });
    if (!resp.ok) return null;
    const user = (await resp.json()) as { email?: string };
    const email = (user.email ?? '').trim().toLowerCase();
    return allowed.includes(email) ? email : null;
  } catch {
    return null;
  }
}
