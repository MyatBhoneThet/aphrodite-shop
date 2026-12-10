import { NextResponse, type NextRequest } from "next/server";
import { listB2bAccounts } from "@/app/lib/b2b-accounts";
import { authenticate } from "@/app/lib/backend";
import { handleRouteError } from "@/app/lib/errors";

export async function GET(request: NextRequest) {
  try {
    const user = await authenticate(request);
    const params = request.nextUrl.searchParams;
    const accounts = await listB2bAccounts(user, params.get("search"), params.get("filter") !== "all");
    return NextResponse.json({ accounts }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return handleRouteError("admin.b2b.accounts.list", error);
  }
}
