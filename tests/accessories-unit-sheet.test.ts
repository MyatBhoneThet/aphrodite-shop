import { describe, it, expect } from 'vitest';
import { parseProductionSheets, allocatedSheetRows, buildSheetProductRow, type ProductionSheetsValues } from '../app/lib/google-sheets';
import { assignedSerials, serialDescription } from '../app/lib/serial-allocations';
const header=['Pur no','Remark','Pur Date','Category','S/N','Model No','Warranty','Brand','Model','Specs','Status','Qty','Retail Price','Wholesale price','Stock status'];
const row=(code:string,sn:string,qty=1,status=qty===1?'Y':'N')=>[code,'','','Mouse',sn,'M1','1 year','Brand','Mouse M1','Wireless',status,qty,150000,125000.50,'BKK'];
const workbook=(rows:unknown[][]):ProductionSheetsValues=>({Laptops:[['Pur no','Brand','Model No','Model','Specs Detail','Warranty','Qty','Retail Price MMK']],Accessories:[header,...rows],'PC Parts':[['Pur no','Category','Brand','Description','ClosingQty','Retail Price MMK']]});
describe('individual accessory inventory',()=>{
 it('accepts the current PC Parts price/quantity headers without switching its inventory method',()=>{
  const values=workbook([]);values['PC Parts']=[['Pur no','Category','Brand','Description','Qty','Retail Price'],['P1','GPU','MSI','RTX',2,3000000]];
  const part=parseProductionSheets(values).products[0];expect(part.stockQuantity).toBe(2);expect(part.price).toBe(3000000);expect(part.unitInventory).toBeUndefined();
 });
 it('pools only Y / 1 codes and tolerates absent or repeated serials',()=>{
  const p=parseProductionSheets(workbook([row('A1','S1'),row('A2','S1'),row('A3','',0,'Y'),row('A4','',1,'N'),row('A5','',1,'P')])).products[0];
  expect(p.stockQuantity).toBe(2);expect(p.sourceKey).toContain('production:accessories:pool:');
  expect(p.fullSpecs.comingSoon).toBeUndefined();
  expect(p.sheetUnits?.map(u=>[u.code,u.quantity])).toEqual([['A1',1],['A2',1],['A3',0],['A4',0],['A5',0]]);
  expect(p.sheetWholesale).toEqual({unitPrice:125001,minQuantity:1});
  expect(p.fullSpecs.deliveryStockLocations).toHaveLength(5);
  const moved=parseProductionSheets(workbook([row('A3','',0),row('A2','S1'),row('A1','S1')])).products[0];
  expect(allocatedSheetRows(moved,[p.sheetUnits![0]],1)).toEqual([{row:4,quantity:1}]);
 });
 it('rejects duplicate purchase codes and nonbinary quantities',()=>{
  expect(()=>parseProductionSheets(workbook([row('A1','S1'),row('A1','S2')]))).toThrow('unique Code');
  expect(()=>parseProductionSheets(workbook([row('A1','S1',2)]))).toThrow('0 (out of stock)');
 });
 it('separates used units, specs and categories',()=>{
  const used=row('A2','S2');used[1]='Office Used';
  expect(parseProductionSheets(workbook([row('A1','S1'),used])).products).toHaveLength(2);
 });
 it('pools matching items while model numbers are blank and separates different filled model numbers', () => {
  const first = row('A1', 'S1'), second = row('A2', 'S2'), third = row('A3', 'S3', 1, 'UP');
  first[5] = ''; second[5] = ''; third[5] = '';
  const blank = parseProductionSheets(workbook([first, second, third])).products;
  expect(blank).toHaveLength(1);
  expect(blank[0]).toMatchObject({ stockQuantity: 2, fullSpecs: { comingSoon: true } });
  first[5] = 'M1-BLK'; second[5] = 'M1-BLK'; third[5] = 'M1-WHT';
  const filled = parseProductionSheets(workbook([first, second, third])).products;
  expect(filled).toHaveLength(2);
  expect(filled.find(p => p.fullSpecs.modelNumber === 'M1-BLK')).toMatchObject({ stockQuantity: 2, sheetUnits: blank[0].sheetUnits?.slice(0, 2) });
  expect(filled.find(p => p.fullSpecs.modelNumber === 'M1-WHT')).toMatchObject({ stockQuantity: 0, fullSpecs: { comingSoon: true } });
 });
 it('keeps real code-only allocations visible without inventing a serial',()=>{
  expect(assignedSerials([{code:'A3',serialNumber:''}])).toHaveLength(1);
  expect(serialDescription({code:'A3',serialNumber:''})).toBe('Code: A3');
 });
 it('appends physical accessory rows using the supplied purchase code and Qty',()=>{
  const result=buildSheetProductRow([header],{sheet:'Accessories',name:'Mouse M1',brand:'Brand',category:'Mouse',price:150000,stockQuantity:1,specs:{},fullSpecs:{code:'A4',serialNumber:'S4'}});
  expect(result.cells[0]).toBe('A4');expect(result.cells[4]).toBe('S4');expect(result.cells[10]).toBe('Y');expect(result.cells[11]).toBe(1);
 });
});
