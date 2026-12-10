import {NextResponse,type NextRequest} from "next/server";
import {z} from "zod";
import {authenticateOptional,getProductsForViewer} from "@/app/lib/backend";
import {isB2bApproved} from "@/app/lib/b2b-pricing";
import {recommendLaptops} from "@/app/lib/laptop-quiz";
import {adviseLaptops} from "@/app/lib/laptop-finder-advice";
import {checkSharedRateLimit} from "@/app/lib/rate-limit";
import {readJsonBody} from "@/app/lib/request";
import {handleRouteError} from "@/app/lib/errors";
const schema=z.object({budgetMin:z.number().int().min(0).max(1000000000),budgetMax:z.number().int().positive().max(1000000000),use:z.enum(["office","school","gaming","programming","creative","travel"]),screen:z.enum(["any","small","medium","large"]),language:z.enum(["en","my"]).default("en")}).refine(x=>x.budgetMax>=x.budgetMin);
export async function POST(request:NextRequest){
 if(!(await checkSharedRateLimit(request, "assistant")))return NextResponse.json({error:"Please wait a moment before requesting more suggestions."},{status:429});
 try{
  const parsed=schema.safeParse(await readJsonBody(request));if(!parsed.success)return NextResponse.json({error:"Choose a valid budget, use and screen size."},{status:400});
  const viewer = await authenticateOptional(request);
  const b2bViewer = isB2bApproved(viewer?.profile) ? viewer : null;
  const products=[];
  for(let offset=0;offset<10000;offset+=100){const page=await getProductsForViewer(b2bViewer,{sourceSheet:"Laptops",stock:"In Stock",limit:100,offset});products.push(...page);if(page.length<100)break;}
  const result = recommendLaptops(products, parsed.data);
  // B2B recommendations use the same local rules as the storefront.
  const advice = b2bViewer ? { result, explanation: "", source: "b2b" }
    : await adviseLaptops(result, parsed.data, parsed.data.language);
  return NextResponse.json(advice, { headers: { "Cache-Control": "private, no-store" } });
 }catch(error){return handleRouteError("laptop-finder.recommend",error);}
}
