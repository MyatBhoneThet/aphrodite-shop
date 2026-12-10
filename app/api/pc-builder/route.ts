import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { authenticateOptional, getProductsForViewer } from "@/app/lib/backend";
import { isB2bApproved } from "@/app/lib/b2b-pricing";
import { generatePcBuilds } from "@/app/lib/pc-builder";
import { advisePcBuilds } from "@/app/lib/pc-build-advice";
import { readJsonBody } from "@/app/lib/request";
import { checkSharedRateLimit } from "@/app/lib/rate-limit";
import { handleRouteError } from "@/app/lib/errors";
const inputSchema = z.object({ minimumBudget: z.number().int().min(0).max(134000000), maximumBudget: z.number().int().positive().max(134000000), purpose: z.enum(["office","gaming","streaming","creative","development","3d_rendering"]), language: z.enum(["en","my"]).default("en") }).refine(input => input.maximumBudget >= input.minimumBudget);
export async function POST(request: NextRequest) {
  if (!(await checkSharedRateLimit(request, "assistant"))) return NextResponse.json({error:"Please wait a moment before requesting more suggestions."},{status:429});
  try {
    const parsed = inputSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json({error:"Choose a valid budget and purpose."},{status:400});
    const viewer = await authenticateOptional(request);
    const b2bViewer = isB2bApproved(viewer?.profile) ? viewer : null;
    const products = [];
    for(let offset=0; offset<10000; offset+=100) {
      const page=await getProductsForViewer(b2bViewer,{sourceSheet:"PC Parts",stock:"In Stock",limit:100,offset});
      products.push(...page);if(page.length<100)break;
    }
    const plans=generatePcBuilds(products,parsed.data);
    const advice = b2bViewer ? { plans, explanation: "", source: "b2b" }
      : await advisePcBuilds(plans, parsed.data, parsed.data.language);
    return NextResponse.json(advice, { headers: { "Cache-Control": "private, no-store" } });
  } catch(error) { return handleRouteError("pc-builder.recommend",error); }
}
