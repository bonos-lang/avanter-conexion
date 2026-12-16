import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/costs.js';
const {parse,asOf,barcode}=globalThis.PurchaseCosts;
const header='Codificacion;TipoValor;FechaEmision;Nodo;Item;Troquel/Reg.Med ;Fabricante;Cantidad;Importe Cobertura';
const line=(doc,date,qty,amount,node='MESA',code='0123456789012')=>[doc,doc?'FACTURA DE COMPRA POS':'',date,node,'"Producto; ejemplo"',code,'Prueba',qty,amount].join(';');
test('solo compras reales de MESA; excluye cero, negativo, importe nulo e inválidos',()=>{
 const d=parse([header,line('A','02/01/2026','2','1.000,00'),line('B','03/01/2026','0','4.000,00'),line('C','04/01/2026','-1','100,00'),line('D','05/01/2026','1','0,00'),line('E','06/01/2026','1','100,00','OTRA'),line('F','07/01/2026','1','100,00','MESA','ABC')].join('\r\n'));
 assert.equal(d.products.size,1);assert.equal(d.quality.valid,1);assert.equal(d.quality.nonPositive,2);assert.equal(d.quality.invalidAmount,1);assert.equal(d.quality.invalidCode,1);
 const p=d.products.get(barcode('0123456789012'));assert.equal(p.name,'Producto; ejemplo');assert.equal(asOf(p,'2026-12-31').gross,605);assert.equal(asOf(p,'2026-01-01'),null);
});
test('herencia factura, compras del mismo día ponderadas y fecha de corte',()=>{
 const d=parse([header,line('A','02/01/2026','2','1.000,00'),line('','','3','3.000,00',''),line('B','03/02/2026','5','6.000,00')].join('\n'));
 const p=[...d.products.values()][0];assert.equal(asOf(p,'2026-01-31').net,800);assert.equal(asOf(p,'2026-01-31').units,5);assert.equal(asOf(p,'2026-02-03').weightedNet,1000);assert.equal(asOf(p,'2026-02-03').net,1200);
});
test('rechaza esquema desconocido',()=>assert.throws(()=>parse('x;y\na;b')));
