// Ordinary-customer session cookie. Mirrors app/lib/admin-session.ts: the
// login route stores the Supabase access token in an httpOnly cookie so the
// browser never has to persist tokens in localStorage (XSS-readable).
// Kept dependency-free so it is safe to import from the proxy (edge) bundle.

export const USER_SESSION_COOKIE = "aphrodite_session";

// A customer who returns within five days can renew a short-lived access token.
export const USER_SESSION_MAX_AGE_SECONDS = 5 * 24 * 60 * 60;
