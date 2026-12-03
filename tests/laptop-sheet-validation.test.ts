import {describe,it,expect} from 'vitest';
import {quarantineLaptopRows} from '../app/lib/laptop-sheet-validation';
const head=['Code','SN','Model No.','Model','Qty'];
const run=(rows:unknown[][])=>quarantineLaptopRows([head,...rows]);
describe('laptop-only identity quarantine',()=>{
 it('holds missing identities and both sides of an available duplicate, without editing input',()=>{
  const rows=[head,['J1','','M','Laptop',1],['J2','SN1','M','Laptop',1],['J3','SN1','M','Laptop',1]];
  const result=quarantineLaptopRows(rows);
  expect(result.skippedRows.map(x=>x.rowNumber)).toEqual([2,3,4]);expect(result.values.slice(1)).toEqual([[],[],[]]);
  expect(rows[1][4]).toBe(1);
 });
 it('retains the sole available row for a serial repeated in historical records',()=>{
  const result=run([['J1','SN1','M','Laptop',0],['J2','SN1','M','Laptop',1],['J3','SN2','M','Laptop',0]]);
  expect(result.skippedRows.map(x=>x.rowNumber)).toEqual([2]);expect(result.values[2][0]).toBe('J2');
 });
 it('keeps the Y / 1 row when a repeated serial also has an N / 1 row',()=>{
  const result=quarantineLaptopRows([[...head,'In-Stock Status'],['J1','SN1','M','Laptop',1,'Y'],['J2','SN1','M','Laptop',1,'N']]);
  expect(result.skippedRows.map(x=>x.rowNumber)).toEqual([3]);expect(result.values[1][0]).toBe('J1');
 });
 it('holds every duplicate code, even when serials differ',()=>{
  expect(run([['J1','SN1','M','Laptop',0],['j1','SN2','M','Laptop',1]]).skippedRows).toHaveLength(2);
 });
 it('does not fabricate serial numbers from notes, and holds invalid quantities',()=>{
  expect(run([['J1','Purchase return','M','Laptop',0],['J2','SN2','M','Laptop',2]]).skippedRows).toHaveLength(2);
 });
 it('keeps physical row positions intact and passes legacy layouts to strict validation',()=>{
  const old=[['Pur no','Brand','Qty'],['P1','HP',1]];expect(quarantineLaptopRows(old).values).toBe(old);
  const result=run([['J1','SN1','M','Laptop',0],['J2','SN1','M','Laptop',0]]);
  expect(result.values).toHaveLength(3);expect(result.values[2][0]).toBe('J2');
 });
});

it('reads only Laptops when a laptop-only snapshot is requested', async()=>{
 const {vi}=await import('vitest');
 const {generateKeyPairSync}=await import('node:crypto');
 const {fetchProductsSheet}=await import('../app/lib/google-sheets');
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:1024});
 vi.stubEnv('GOOGLE_SHEETS_CLIENT_EMAIL','test@example.invalid');
 vi.stubEnv('GOOGLE_SHEETS_PRIVATE_KEY',privateKey.export({type:'pkcs8',format:'pem'}).toString());
 const requested:string[][]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:unknown)=>{
  const address=String(url);
  if(address.includes('oauth2.googleapis.com'))return Response.json({access_token:'test-token'});
  if(address.includes('fields=sheets.properties')) return Response.json({sheets:[{properties:{title:'New & Clearance Laptops'}}]});
  if(address.includes('values:batchGet')){
   requested.push(new URL(address).searchParams.getAll('ranges'));
   return Response.json({valueRanges:[{range:"'New & Clearance Laptops'!A1:O3",values:[['Code','SN','Model No.','Warranty','Grade','Brand','Model','Specs ( Details )','QTY','Retail Price','Wholesale & SI Price update','In-Stock Status'],['J1','','M','1 year','','HP','Laptop','Core i5 / 8GB / 512GB SSD',1,1000000,900000,'Y'],['J2','SN2','M','1 year','','HP','Laptop','Core i5 / 8GB / 512GB SSD',1,1000000,900000,'Y']]}]});
  }
  throw new Error('Unexpected request');
 }));
 try{
  const result=await fetchProductsSheet('Laptops');
  expect(requested).toEqual([["'New & Clearance Laptops'!A:BZ"]]);
  expect(result.products).toHaveLength(1);
  expect(result.products[0].sourceSheet).toBe('Laptops');
  expect(result.products[0].sheetUnits?.[0].code).toBe('J2');
  expect(result.skippedRows).toEqual([{sheet:'Laptops',rowNumber:2,reason:'Missing S/N'}]);
 }finally{vi.unstubAllEnvs();vi.unstubAllGlobals();}
});
