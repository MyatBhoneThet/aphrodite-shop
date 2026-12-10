import { NextResponse, after, type NextRequest } from "next/server";
import {
  authenticate,
  authenticateOptional,
  getProductForViewer,
  patchProduct,
  removeProduct,
} from "@/app/lib/backend";
import { handleRouteError } from "@/app/lib/errors";
import { sendTriggeredProductAlertEmails } from "@/app/lib/product-alert-email";
import { readJsonBody } from "@/app/lib/request";
import { requireTypedConfirmation } from "@/app/lib/typed-confirmation";
import {
  firstIssueMessage,
  parseProductIdParam,
  productUpdateSchema,
} from "@/app/lib/validation";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const productId = parseProductIdParam(id);

    if (productId === null) {
      return NextResponse.json({ error: "Product not found." }, { status: 404 });
    }

    const viewer = await authenticateOptional(request);
    const quantityParam = Number(request.nextUrl.searchParams.get("quantity") ?? 1);
    const quantity =
      Number.isFinite(quantityParam) && quantityParam > 0 ? quantityParam : 1;

    const result = await getProductForViewer(viewer, productId, quantity);

    if (!result) {
      return NextResponse.json({ error: "Product not found." }, { status: 404 });
    }

    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return handleRouteError("products.get", error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await authenticate(request);
    const { id } = await context.params;
    const productId = parseProductIdParam(id);

    if (productId === null) {
      return NextResponse.json({ error: "Product not found." }, { status: 404 });
    }

    const parsed = productUpdateSchema.safeParse(await readJsonBody(request));

    if (!parsed.success) {
      return NextResponse.json({ error: firstIssueMessage(parsed.error) }, { status: 400 });
    }

    const result = await patchProduct(user, productId, parsed.data);

    if (!result) {
      return NextResponse.json({ error: "Product not found." }, { status: 404 });
    }

    // Followers hear about a price or stock change right away instead of at
    // the next sheet sync. Failures are swallowed inside; the save is done.
    after(() => sendTriggeredProductAlertEmails([productId]));

    // sheetStock says which Google Sheet cells a stock change was written to.
    return NextResponse.json(result);
  } catch (error) {
    return handleRouteError("products.update", error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await authenticate(request);
    const { id } = await context.params;
    const productId = parseProductIdParam(id);

    if (productId === null) {
      return NextResponse.json({ error: "Product not found." }, { status: 404 });
    }

    // The dialog makes the admin type DELETE; the server asks again so a
    // stale tab or a script cannot delete a product with one bare request.
    await requireTypedConfirmation(request, "DELETE");

    // The product moves to Recently deleted for 30 days; nothing is erased yet.
    const result = await removeProduct(user, productId);

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleRouteError("products.delete", error);
  }
}
