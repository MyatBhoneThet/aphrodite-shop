import {it,expect} from 'vitest';import {parseProductionSheets} from '../app/lib/google-sheets';import {metricValue} from '../app/lib/compare';
const headers=['Code','SN','Model No.','Warranty','Grade','Brand','Model','Specs ( Details )','QTY','Retail Price','Wholesale & SI Price update','In-Stock Status'];
it('keeps PCIe/NVMe capacity and LPDDR in the new bullet-separated laptop specs',()=>{
 const {products}=parseProductionSheets({Laptops:[headers,['J1','SN1','M','1 year','Brand New','HP','Laptop','• Intel Core 5-120U • 16GB LPDDR5X • 512GB PCIe/NVMe M.2 SSD • 15.6 FHD • Intel Arc Graphics (Integrated)',1,2000000,1800000,'Y']],Accessories:[['Pur no','Category','Brand','Model No','Model','Specs','Warranty','ClosingQty','Retail Price MMK']],'PC Parts':[['Pur no','Category','Brand','Description','ClosingQty','Retail Price MMK']]});
 const product={...products[0],id:1};expect(product.specs.storage).toContain('512GB');expect(product.specs.ram).toContain('LPDDR5X');expect(metricValue(product,'storage')).toBe(512);expect(metricValue(product,'cpu')).not.toBeNull();expect(metricValue(product,'gpu')).toBeLessThan(60);
 for(const cpu of ['AMD Ryzen AI 9 HX 370','Qualcomm Snapdragon X Elite','Intel Core 7-150U'])expect(metricValue({...product,specs:{cpu},fullSpecs:{processor:cpu}},'cpu')).not.toBeNull();
});
