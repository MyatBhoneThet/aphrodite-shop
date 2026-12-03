import { NextResponse, type NextRequest } from "next/server";
import { adminDeleteStaff, adminSetStaffPermissions, authenticate } from "@/app/lib/backend";
import { badRequest, handleRouteError } from "@/app/lib/errors";
import { readJsonBody } from "@/app/lib/request";
import { isStaffPermission } from "@/app/lib/staff-permissions";
import { requireTypedConfirmation } from "@/app/lib/typed-confirmation";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await authenticate(request);
    const { id } = await context.params;
    const body = (await readJsonBody(request)) as { permissions?: unknown } | null;
    if (!Array.isArray(body?.permissions) || !body.permissions.every(isStaffPermission)) {
      throw badRequest("Choose valid staff permissions.");
    }
    const staff = await adminSetStaffPermissions(user, id, [...new Set(body.permissions)]);
    return NextResponse.json({ staff });
  } catch (error) {
    return handleRouteError("admin.staff.permissions", error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await authenticate(request);
    const { id } = await context.params;
    await requireTypedConfirmation(request, "DELETE");
    await adminDeleteStaff(user, id);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleRouteError("admin.staff.delete", error);
  }
}
