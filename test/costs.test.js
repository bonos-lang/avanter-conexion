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
const {matchSales}=globalThis.PurchaseCosts;
const sale=(fecha,overrides={})=>({fecha,cantidad:2,pvp:1000,producto:'Producto ficticio',presentacion:'',codigo:'0123456789012',descuento:200,reembolsoConIva:100,...overrides});
const report=(movimientos,overrides={})=>({accountId:'synthetic-mesa',farmacia:'Farmacia MESA',mes:'2026-01',laboratorio:'synthetic-lab',nombre:'Laboratorio ficticio',registros:movimientos.length,movimientos,...overrides});
const costs=()=>parse([header,line('A','02/01/2026','2','1.000,00'),line('B','03/01/2026','0','10.000,00'),line('C','10/01/2026','1','700,00'),line('D','12/01/2026','1','1.000,00','MESA','1234567890123')].join('\n'));
const opts={accountId:'synthetic-mesa',from:'2026-01-01',to:'2026-01-12'};
test('cruce exacto por código normalizado, no anticipa costos y excluye devoluciones',()=>{
 const r=matchSales(costs(),[report([sale('2026-01-01'),sale('2026-01-03',{codigo:'123456789012'}),sale('2026-01-05',{codigo:'1234567890123'}),sale('2026-01-10'),sale('2026-01-11',{codigo:'9999999999999'}),sale('2026-01-12',{codigo:''}),sale('2026-01-12',{cantidad:-2})])],opts);
 assert.equal(r.total.movements,6);assert.equal(r.total.units,12);assert.equal(r.total.matched,2);assert.equal(r.total.matchedUnits,4);assert.equal(r.total.noPrior,2);assert.equal(r.total.unknownProduct,1);assert.equal(r.total.unknownCode,1);assert.equal(r.total.excluded,1);
 assert.equal(r.total.estimatedCost,2904);assert.equal(r.total.revenue,3800);assert.equal(r.total.margin,896);assert.equal(r.labs.length,1);
});
test('sin descuento o reintegro informado hay costo pero no hay margen; cero explícito es válido',()=>{
 const r=matchSales(costs(),[report([sale('2026-01-02',{reembolsoConIva:null}),sale('2026-01-03',{descuento:null}),sale('2026-01-04',{descuento:0,reembolsoConIva:0}),sale('2026-01-05',{pvp:0})])],opts);
 assert.equal(r.total.matched,4);assert.equal(r.total.complete,1);assert.equal(r.total.estimatedCost,4840);assert.equal(r.total.comparableCost,1210);assert.equal(r.total.revenue,2000);assert.equal(r.total.margin,790);
});
test('rechaza otra farmacia, informes duplicados y movimientos compactados',()=>{
 assert.throws(()=>matchSales(costs(),[report([sale('2026-01-03')],{farmacia:'Otra'})],opts));
 assert.throws(()=>matchSales(costs(),[report([sale('2026-01-03')]),report([sale('2026-01-03')])],opts));
 assert.throws(()=>matchSales(costs(),[report([sale('2026-01-03',{operaciones:1})])],opts));
 assert.throws(()=>matchSales(costs(),[report([sale('2026-01-03')],{registros:2})],opts));
});
test('ignora movimientos posteriores a la fecha final del CSV',()=>{
 const r=matchSales(costs(),[report([sale('2026-01-12'),sale('2026-01-13')])],opts);assert.equal(r.total.movements,1);
});
