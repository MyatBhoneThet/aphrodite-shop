import { describe,it,expect } from 'vitest';
import { parseProductionSheets,allocatedSheetRows,type ProductionSheetsValues } from '../app/lib/google-sheets';
import { filterAndSortProducts,EMPTY_PRODUCT_FILTERS,catalogCategory } from '../app/lib/product-filters';
import { generatePcBuilds } from '../app/lib/pc-builder';
import { getProductFamily,classifyPcPart } from '../app/lib/product-specifications';
import type { Product } from '../app/data/products';
const header=['Pur no','Remark','Pur Date','SN','Pur No of PC Set up','MN','Category','Brand','Description','Specifications','Status','Qty','Retail Price','Discount Price','Stock status'];
const item=(code:string,sn:string,qty=1,status=qty===1?'Y':'N')=>[code,'','',sn,'','B650','Mobo','MSI','B650M DDR5','AM5 / DDR5',status,qty,350000,300000,'BKK'];
const sheet=(rows:unknown[][]):ProductionSheetsValues=>({Laptops:[['Pur no','Brand','Model No','Model','Specs Detail','Warranty','Qty','Retail Price MMK']],Accessories:[['Pur no','Category','Brand','Model No','Model','Specs','Warranty','ClosingQty','Retail Price MMK']],'PC Parts':[header,...rows]});
const map=(row:ReturnType<typeof parseProductionSheets>['products'][number],id:number):Product=>({...row,id});
describe('PC Parts source units and filters',()=>{
 it('imports Description, Specifications and MN, grouping codes and preserving real SN',()=>{
  const product=parseProductionSheets(sheet([item('P1','S1'),item('P2','S2'),item('P3','',0),item('P4','S4',1,'A'),item('P5','S5',1,'')])).products[0];
  expect(product.sourceKey).toContain('production:pc-parts:pool:');expect(product.stockQuantity).toBe(2);expect(product.price).toBe(350000);expect(product.fullSpecs.detail).toBe('AM5 / DDR5');expect(product.sheetWholesale).toBeNull();
  expect(allocatedSheetRows(product,[product.sheetUnits![1]],1)).toEqual([{row:3,quantity:1}]);
  const p=map(product,1);expect(getProductFamily(p)).toBe('pc_part');expect(classifyPcPart(p)).toBe('motherboard');
  expect(filterAndSortProducts([p],{...EMPTY_PRODUCT_FILTERS,type:'pc_part',category:'Motherboard',brand:'msi',stock:'In Stock',maxPrice:'400000'})).toEqual([p]);
  expect(catalogCategory('PC-Ram')).toBe('RAM');expect(catalogCategory('MOBO')).toBe('Motherboard');
 });
 it('rejects duplicate purchase codes and invalid Qty',()=>{
  expect(()=>parseProductionSheets(sheet([item('P1','S1'),item('P1','S2')]))).toThrow('unique Code');
  expect(()=>parseProductionSheets(sheet([item('P1','S1',2)]))).toThrow('0 (out of stock)');
 });
 it('imports the current PC Components header and treats warehouse and stock flags as separate columns', () => {
  const values = sheet([item('P1', 'S1'), item('P2', 'S2', 1, 'UP'), item('P3', 'S3', 1, 'P'), item('P4', 'S4', 0, 'UP')]);
  const headers = [...header];
  headers[6] = 'Classicification'; headers[10] = 'In-Stock\nStatus'; headers[14] = 'Status';
  values['PC Parts'][0] = headers;
  values['PC Parts'][1][14] = 'Main warehouse';
  values['PC Parts'][2][5] = 'B650-V2';
  values['PC Parts'][3][5] = 'B650-V3';
  values['PC Parts'][4][5] = 'B650-V4';
  const { products } = parseProductionSheets(values);
  expect(products.find(p => p.fullSpecs.modelNumber === 'B650')).toMatchObject({
   stockQuantity: 1, fullSpecs: { deliveryStockLocations: [{ status: 'Main warehouse', quantity: 1 }] },
  });
  expect(products.find(p => p.fullSpecs.modelNumber === 'B650-V2')).toMatchObject({ stockQuantity: 0, fullSpecs: { comingSoon: true } });
  for (const model of ['B650-V3', 'B650-V4']) {
   const hidden = products.find(p => p.fullSpecs.modelNumber === model);
   expect(hidden?.stockQuantity).toBe(0);
   expect(hidden?.fullSpecs.comingSoon).toBeUndefined();
  }
 });
 it('keeps the purchase code in column D when the PC Component template leaves its header blank', () => {
  const values = sheet([]);
  values['PC Parts'] = [
   ['Remark ZYH', 'Buying Date', 'Remark', '', 'SN', 'Model No.', 'Warranty', 'Classification', 'Brand', 'Model', 'Specs (Details)', 'In-Stock Status', 'QTY', 'Retail Price', 'B2B Price update', 'Wholesale & SI Price update', 'Status'],
   ['', '', '', 'P1', 'S1', 'B650', '', 'Mobo', 'MSI', 'B650M DDR5', 'AM5 / DDR5', 'Y', 1, 350_000, 320_000, '', 'BKK'],
  ];
  const product = parseProductionSheets(values).products[0];
  expect(product).toMatchObject({
   category: 'Mobo', stockQuantity: 1, sheetB2bPrice: 320_000,
   sheetUnits: [{ code: 'P1', serialNumber: 'S1' }],
  });
 });
 it('never uses an incompatible board or a complete mini PC as a loose component',()=>{
  const board=map(parseProductionSheets(sheet([item('P1','S1')])).products[0],1);
  const cpu={...board,id:2,name:'Intel Core i5-14400F',category:'CPU',price:100000,specs:{},fullSpecs:{}};
  const mini={...cpu,id:3,name:'Asus NUC Pro Ultra 7',category:'Mini PC'};
  expect(classifyPcPart(mini)).toBe('other');expect(classifyPcPart({...mini,name:'PC FAN 120mm',category:'PC Fan'})).toBe('other');
  const plans=generatePcBuilds([cpu,mini,board],{minimumBudget:0,maximumBudget:6000000,purpose:'gaming'});
  expect(plans.every(p=>!p.parts.some(x=>x.product.id===1||x.product.id===3))).toBe(true);
  expect(plans[0].missing).toContain('Motherboard');
 });
 it('never exceeds the maximum budget to complete a build',()=>{
  const cpu={...map(parseProductionSheets(sheet([item('P1','S1')])).products[0],2),name:'Ryzen 5 7600 AM5',category:'CPU',price:900000};
  expect(generatePcBuilds([cpu],{minimumBudget:0,maximumBudget:100000,purpose:'gaming'}).every(p=>p.total<=100000)).toBe(true);
 });
});
