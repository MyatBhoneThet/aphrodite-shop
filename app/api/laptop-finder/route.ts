import {NextResponse,type NextRequest} from "next/server";
import {z} from "zod";
import {getProductsForViewer} from "@/app/lib/backend";
import {recommendLaptops} from "@/app/lib/laptop-quiz";
import {adviseLaptops} from "@/app/lib/laptop-finder-advice";
import {checkRateLimit} from "@/app/lib/rate-limit";
import {readJsonBody} from "@/app/lib/request";
import {handleRouteError} from "@/app/lib/errors";
const schema=z.object({budgetMin:z.number().int().min(0).max(1000000000),budgetMax:z.number().int().positive().max(1000000000),use:z.enum(["office","school","gaming","programming","creative","travel"]),screen:z.enum(["any","small","medium","large"]),language:z.enum(["en","my"]).default("en")}).refine(x=>x.budgetMax>=x.budgetMin);
export async function POST(request:NextRequest){
 if(!checkRateLimit(request,"assistant").allowed)return NextResponse.json({error:"Please wait a moment before requesting more suggestions."},{status:429});
 try{
  const parsed=schema.safeParse(await readJsonBody(request));if(!parsed.success)return NextResponse.json({error:"Choose a valid budget, use and screen size."},{status:400});
  const products=[];
  for(let offset=0;offset<10000;offset+=100){const page=await getProductsForViewer(null,{sourceSheet:"Laptops",stock:"In Stock",limit:100,offset});products.push(...page);if(page.length<100)break;}
  return NextResponse.json(await adviseLaptops(recommendLaptops(products,parsed.data),parsed.data,parsed.data.language),{headers:{"Cache-Control":"no-store"}});
 }catch(error){return handleRouteError("laptop-finder.recommend",error);}
}
