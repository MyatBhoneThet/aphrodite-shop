import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { updateB2bAccount } from "@/app/lib/b2b-accounts";
import { authenticate } from "@/app/lib/backend";
import { badRequest, handleRouteError } from "@/app/lib/errors";
import { readJsonBody } from "@/app/lib/request";

const updateSchema = z.object({ action: z.enum(["grant", "suspend", "reactivate", "revoke"]) });

export async function PATCH(request: NextRequest, context: { params: Promise<{ userId: string }> }) {
  try {
    const user = await authenticate(request);
    const { userId } = await context.params;
    const parsed = updateSchema.safeParse(await readJsonBody(request));
    if (!z.uuid().safeParse(userId).success || !parsed.success) throw badRequest("Choose a valid account and action.");
    return NextResponse.json({ profile: await updateB2bAccount(user, userId, parsed.data.action) }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return handleRouteError("admin.b2b.accounts.update", error);
  }
}
