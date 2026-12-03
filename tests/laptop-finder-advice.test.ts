import {it,expect,vi,beforeEach} from 'vitest';
vi.mock('../app/lib/gemini',()=>({generateShopAnswer:vi.fn(),isGeminiConfigured:vi.fn(()=>true)}));
import {generateShopAnswer,isGeminiConfigured} from '../app/lib/gemini';
import {adviseLaptops,validateLaptopAdvice} from '../app/lib/laptop-finder-advice';
import {recommendLaptops,type QuizAnswers} from '../app/lib/laptop-quiz';
import type {Product} from '../app/data/products';
const make=(id:number,price:number,gpu:string):Product=>({id,name:`Laptop ${id}`,type:'laptop',sourceSheet:'Laptops',category:'Laptop',brand:'Test',image:'',price,stock:'In Stock',specs:{cpu:'Core 5-120U',ram:'16GB',storage:'512GB SSD',display:'15.6 FHD'},fullSpecs:{graphics:gpu}});
const answers:QuizAnswers={budgetMin:1000000,budgetMax:3000000,use:'gaming',screen:'any'};
const result=recommendLaptops([make(1,2000000,'RTX 4050'),make(2,2500000,'Integrated'),make(3,5000000,'RTX 5080')],answers);
beforeEach(()=>{vi.clearAllMocks();vi.mocked(isGeminiConfigured).mockReturnValue(true)});
it('rejects invented and duplicate IDs',()=>{
 for(const ids of [[999],[1,1]])expect(()=>validateLaptopAdvice(JSON.stringify({rankedProductIds:ids,explanation:'Text'}),result,answers)).toThrow();
});
it('keeps budget and gaming suitability rules ahead of AI ordering',()=>{
 const response=validateLaptopAdvice(JSON.stringify({rankedProductIds:[3,2,1],explanation:'Tradeoffs.'}),result,answers);
 expect(response.result.picks.map(p=>p.product.id)).toEqual([1,2,3]);expect(response.result.picks[0].product.price).toBe(2000000);
});
it('uses Gemini with a validated response',async()=>{
 vi.mocked(generateShopAnswer).mockResolvedValue(JSON.stringify({rankedProductIds:[1,2,3],explanation:'The first model fits the budget and lists RTX graphics.'}));
 expect((await adviseLaptops(result,answers,'en')).source).toBe('gemini+rules');
});
it('keeps rule matches when Gemini is unavailable or responds incorrectly',async()=>{
 vi.mocked(generateShopAnswer).mockRejectedValue(new Error('quota'));expect((await adviseLaptops(result,answers,'en')).result).toBe(result);
 vi.mocked(generateShopAnswer).mockResolvedValue('not json');expect((await adviseLaptops(result,answers,'en')).source).toBe('rules');
 vi.mocked(isGeminiConfigured).mockReturnValue(false);expect((await adviseLaptops(result,answers,'en')).source).toBe('rules');
});
