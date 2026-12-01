import { NextResponse, type NextRequest } from "next/server";
import { adminUpdateB2BAccount, authenticate } from "@/app/lib/backend";
import { handleRouteError } from "@/app/lib/errors";
import { readJsonBody } from "@/app/lib/request";
import { b2bAccountUpdateSchema, firstIssueMessage } from "@/app/lib/validation";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  try {
    const user = await authenticate(request);
    const { userId } = await context.params;
    const parsed = b2bAccountUpdateSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      return NextResponse.json({ error: firstIssueMessage(parsed.error) }, { status: 400 });
    }
    const profile = await adminUpdateB2BAccount(user, userId, parsed.data.action);
    return NextResponse.json({ profile: profile ? {
      id: profile.id,
      role: profile.role,
      b2b_status: profile.b2b_status,
      price_list_id: profile.price_list_id,
    } : null });
  } catch (error) {
    return handleRouteError("admin.b2b.accounts.update", error);
  }
}
