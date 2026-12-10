import { describe,it,expect,vi,beforeEach } from 'vitest';
vi.mock('../app/lib/gemini',()=>({generateShopAnswer:vi.fn(),isGeminiConfigured:vi.fn(()=>true)}));
import {generateShopAnswer,isGeminiConfigured} from '../app/lib/gemini';
import {advisePcBuilds,validateBuildAdvice} from '../app/lib/pc-build-advice';
import type {PcBuildPlan} from '../app/lib/pc-builder';
const plans=[{id:'value',label:'Value',targetBudget:100,parts:[{kind:'cpu',label:'Processor',product:{id:1,name:'CPU',price:100,specs:{},fullSpecs:{},type:'accessory',brand:'Test',category:'CPU',stock:'In Stock',image:''}}],total:100,missing:[],warnings:[],withinRequestedRange:true},{id:'performance',label:'Performance',targetBudget:200,parts:[],total:200,missing:['GPU'],warnings:[],withinRequestedRange:false}] as PcBuildPlan[];
const input={minimumBudget:0,maximumBudget:1000,purpose:'gaming' as const};
describe('Gemini + rules PC advice',()=>{
 beforeEach(()=>{vi.clearAllMocks();vi.mocked(isGeminiConfigured).mockReturnValue(true)});
 it('ranks existing plans without changing their parts or totals',()=>{
  const result=validateBuildAdvice(JSON.stringify({rankedPlanIds:['performance','value'],explanation:'Choose based on your budget.'}),plans);
  expect(result.plans[0]).toBe(plans[0]);expect(result.plans[1]).toBe(plans[1]);expect(result.source).toBe('gemini+rules');
 });
 it('rejects invented or repeated plan IDs',()=>{
  for(const ids of [['invented'],['value','value']])expect(()=>validateBuildAdvice(JSON.stringify({rankedPlanIds:ids,explanation:'Text'}),plans)).toThrow();
 });
 it('falls back to rules on invalid responses, quota failures or missing configuration',async()=>{
  vi.mocked(generateShopAnswer).mockResolvedValue('Invented product');expect((await advisePcBuilds(plans,input,'en')).source).toBe('rules');
  vi.mocked(generateShopAnswer).mockRejectedValue(new Error('quota'));expect((await advisePcBuilds(plans,input,'en')).plans).toBe(plans);
  vi.mocked(isGeminiConfigured).mockReturnValue(false);expect((await advisePcBuilds(plans,input,'en')).source).toBe('rules');
 });
 it('uses Gemini when it returns validated plan IDs',async()=>{
  vi.mocked(generateShopAnswer).mockResolvedValue(JSON.stringify({rankedPlanIds:['value'],explanation:'Value is within your budget.'}));
  expect((await advisePcBuilds(plans,input,'en')).source).toBe('gemini+rules');
 });
});
