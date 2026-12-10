import type { NextResponse } from "next/server";
import { ADMIN_SESSION_COOKIE, ADMIN_SESSION_MAX_AGE_SECONDS } from "./admin-session";
import { USER_SESSION_COOKIE, USER_SESSION_MAX_AGE_SECONDS } from "./user-session";

export const SESSION_REFRESH_COOKIE = "aphrodite_refresh";
export const ACCESS_TOKEN_MAX_AGE_SECONDS = 60 * 60;

export type SessionTokens = { access_token: string; refresh_token?: string; expires_in?: number };

type SessionCookies = {
  set(name: string, value: string, options: {
    httpOnly: boolean; secure: boolean; sameSite: "lax" | "strict"; path: string; maxAge: number;
  }): unknown;
  delete(name: string): unknown;
};

export function writeSessionCookies(cookies: SessionCookies, session: SessionTokens, { isBackoffice }: { isBackoffice: boolean }) {
  const flags = { httpOnly: true, secure: process.env.NODE_ENV === "production", path: "/" };
  const accessAge = Math.min(ACCESS_TOKEN_MAX_AGE_SECONDS, session.expires_in ?? ACCESS_TOKEN_MAX_AGE_SECONDS);
  cookies.set(USER_SESSION_COOKIE, session.access_token, { ...flags, sameSite: "lax", maxAge: accessAge });
  if (isBackoffice) {
    cookies.set(ADMIN_SESSION_COOKIE, session.access_token, { ...flags, sameSite: "lax", maxAge: accessAge });
  } else {
    cookies.delete(ADMIN_SESSION_COOKIE);
  }

  if (session.refresh_token) {
    cookies.set(SESSION_REFRESH_COOKIE, session.refresh_token, {
      ...flags, sameSite: "strict",
      maxAge: isBackoffice ? ADMIN_SESSION_MAX_AGE_SECONDS : USER_SESSION_MAX_AGE_SECONDS,
    });
  } else {
    cookies.delete(SESSION_REFRESH_COOKIE);
  }
}

export function setSessionCookies(response: NextResponse, session: SessionTokens, options: { isBackoffice: boolean }) {
  writeSessionCookies(response.cookies, session, options);
  return response;
}

export function clearSessionCookies(cookies: Pick<SessionCookies, "delete">) {
  for (const name of [USER_SESSION_COOKIE, ADMIN_SESSION_COOKIE, SESSION_REFRESH_COOKIE]) cookies.delete(name);
}
