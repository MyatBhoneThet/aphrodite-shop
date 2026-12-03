import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { NextRequest } from "next/server";

// In-memory fixed-window rate limiter. Good enough for a single Node.js
// server process; on a multi-instance / serverless deployment (e.g. Vercel
// with multiple lambdas) each instance keeps its own counters, so the
// effective limit is (limit x instance count). For a hard guarantee under
// horizontal scaling, back this with a shared store (Upstash Redis, etc.)
// instead of the in-memory Map below.
const WINDOW_MS = 60_000;
const LIMITS: Record<string, number> = {
  login: 10,
  register: 5,
  "admin-login": 8,
  // Six-digit codes: keep guessing impractical (1,000,000 possibilities).
  mfa: 6,
  // Each reset request sends an email from the shop's own Gmail account, and
  // an unthrottled endpoint would let a stranger flood someone's inbox.
  "forgot-password": 4,
  "reset-password": 8,
  // The callback is limited as well as the start, so a stolen code cannot be
  // brute-forced. One sign-in therefore spends two: double the `login` limit
  // keeps the effective rate the same for both ways of signing in, which
  // matters behind the shared/NAT addresses many customers arrive from.
  oauth: 20,
  // The signed-out delivery lookup. Low on purpose: it is the one endpoint
  // that answers questions about an order without a session, so guessing an
  // order code against a phone number has to stay impractical.
  track: 10,
  chat: 30,
  // Prices a signed-out visitor's browser cart; public data, cheap reads.
  "cart-guest": 60,
  // Search-suggestion thumbnails: a few per keystroke, so generous, but bounded.
  thumb: 240,
  // Lower than live chat: each call can reach an external AI provider and
  // spends the shop's free Gemini quota.
  assistant: 20,
  geocode: 8,
};

// Prevent attacker-controlled IP/header values from growing this process map
// without bound. This is defense in depth only; production replicas still need
// a shared limiter behind a reverse proxy that overwrites forwarding headers.
const MAX_BUCKETS = 10_000;
const SWEEP_INTERVAL_MS = WINDOW_MS;

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let lastSweepAt = 0;

export function clientIp(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").map(value => value.trim()) ?? [];
  const proxyHops = Number(process.env.TRUSTED_PROXY_HOPS ?? (process.env.K_SERVICE ? 1 : 0));
  const address = Number.isInteger(proxyHops) && proxyHops > 0 ? forwarded.at(-proxyHops) : forwarded[0];
  return address && isIP(address) ? address : "unknown";
}

function sweepExpiredBuckets(now: number) {
  if (now - lastSweepAt < SWEEP_INTERVAL_MS && buckets.size < MAX_BUCKETS) return;

  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }

  lastSweepAt = now;
}

export function checkRateLimit(
  request: NextRequest,
  scope: string
): { allowed: boolean; remaining: number } {
  const limit = LIMITS[scope] ?? 20;
  return takeLocalLimit(`${scope}:${clientIp(request)}`, limit, WINDOW_MS);
}

function takeLocalLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  sweepExpiredBuckets(now);
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    if (!bucket && buckets.size >= MAX_BUCKETS) {
      return { allowed: false, remaining: 0 };
    }

    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1 };
  }

  if (bucket.count >= limit) {
    return { allowed: false, remaining: 0 };
  }

  bucket.count += 1;
  return { allowed: true, remaining: limit - bucket.count };
}

/** Database-backed limits apply across all production instances. */
export async function checkSharedRateLimit(
  request: NextRequest,
  scope: string,
  options: { identity?: string; global?: boolean; limit?: number; windowSeconds?: number } = {}
) {
  const limit = options.limit ?? LIMITS[scope] ?? 20;
  const windowSeconds = options.windowSeconds ?? WINDOW_MS / 1000;
  const subjects = options.global ? ["all"] : [`ip:${clientIp(request)}`];
  const identity = options.identity?.trim().toLowerCase();
  if (identity) subjects.push(`account:${identity}`);
  const keys = subjects.map(subject => createHash("sha256").update(JSON.stringify([scope, subject])).digest("hex"));

  if (process.env.NODE_ENV !== "production" && process.env.SHARED_AUTH_RATE_LIMIT !== "1") {
    return keys.map(key => takeLocalLimit(key, limit, windowSeconds * 1000)).every(result => result.allowed);
  }

  try {
    const { takeSharedRateLimit } = await import("./supabase");
    return await takeSharedRateLimit(keys, limit, windowSeconds);
  } catch {
    // Keep sensitive routes protected when the shared limiter is unavailable.
    console.error("[rate-limit] shared limiter unavailable", { scope });
    return false;
  }
}
