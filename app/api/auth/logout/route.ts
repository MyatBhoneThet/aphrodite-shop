import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_SESSION_COOKIE } from "@/app/lib/admin-session";
import { USER_SESSION_COOKIE } from "@/app/lib/user-session";
import { clearSessionCookies, SESSION_REFRESH_COOKIE } from "@/app/lib/session-cookies";
import { handleRouteError } from "@/app/lib/errors";
import { assertSameOriginWrite } from "@/app/lib/request";
import { revokeBrowserSession } from "@/app/lib/supabase";

export async function POST(request: NextRequest) {
  try {
    assertSameOriginWrite(request);
  } catch (error) {
    return handleRouteError("auth.logout", error);
  }

  const access = request.cookies.get(USER_SESSION_COOKIE)?.value ?? request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const refresh = request.cookies.get(SESSION_REFRESH_COOKIE)?.value;
  let revoked = true;
  if (access || refresh) {
    try {
      await revokeBrowserSession(access, refresh);
    } catch {
      revoked = false;
      console.error("[auth.logout] could not revoke the provider session");
    }
  }
  const response = NextResponse.json({ ok: true, revoked }, { headers: { "Cache-Control": "no-store" } });
  clearSessionCookies(response.cookies);
  return response;
}
