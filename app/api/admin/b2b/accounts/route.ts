import { NextResponse, type NextRequest } from "next/server";
import { adminListB2BAccounts, authenticate } from "@/app/lib/backend";
import { handleRouteError } from "@/app/lib/errors";

export async function GET(request: NextRequest) {
  try {
    const user = await authenticate(request);
    const profiles = await adminListB2BAccounts(user, request.nextUrl.searchParams.get("search"));
    return NextResponse.json({
      accounts: profiles.map((profile) => ({
        id: profile.id,
        email: profile.email,
        full_name: profile.full_name,
        role: profile.role,
        b2b_status: profile.b2b_status,
        created_at: profile.created_at,
      })),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return handleRouteError("admin.b2b.accounts.list", error);
  }
}
