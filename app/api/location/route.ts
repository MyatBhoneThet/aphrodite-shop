import { NextResponse, type NextRequest } from "next/server";
import { authenticate } from "@/app/lib/backend";
import { handleRouteError } from "@/app/lib/errors";
import { getLocationShare, removeLocationShare } from "@/app/lib/supabase";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  try {
    const user = await authenticate(request);
    return NextResponse.json({ location: await getLocationShare(user.id) }, { headers });
  } catch (error) { return handleRouteError("location.get", error); }
}

export async function DELETE(request: NextRequest) {
  try {
    const user = await authenticate(request);
    await removeLocationShare(user.id);
    return NextResponse.json({ ok: true }, { headers });
  } catch (error) { return handleRouteError("location.remove", error); }
}
