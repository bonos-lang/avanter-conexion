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
 assert.equal(r.total.estimatedCost,2904);assert.equal(r.total.paid,3600);assert.equal(r.total.margin,896);assert.equal(r.total.refund,200);assert.equal(r.total.adjustedCost,2704);assert.equal(r.total.discount,400);assert.equal(r.total.gross,4000);assert.equal(r.labs.length,1);
});
test('sin descuento o reintegro informado hay costo pero no hay margen; cero explícito es válido',()=>{
 const r=matchSales(costs(),[report([sale('2026-01-02',{reembolsoConIva:null}),sale('2026-01-03',{descuento:null}),sale('2026-01-04',{descuento:0,reembolsoConIva:0}),sale('2026-01-05',{pvp:0})])],opts);
 assert.equal(r.total.matched,4);assert.equal(r.total.complete,1);assert.equal(r.total.estimatedCost,4840);assert.equal(r.total.comparableCost,1210);assert.equal(r.total.paid,2000);assert.equal(r.total.margin,790);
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

test('la ganancia no cambia, el margen se calcula sobre el pago y la NC no se multiplica',()=>{
 const r=matchSales(costs(),[report([sale('2026-01-03',{cantidad:2,pvp:1000,descuento:600,reembolsoConIva:300,porcentajeDescuento:30})])],opts);
 const t=r.total;assert.equal(t.gross,2000);assert.equal(t.discount,600);assert.equal(t.paid,1400);assert.equal(t.comparableCost,1210);assert.equal(t.refund,300);assert.equal(t.adjustedCost,910);assert.equal(t.margin,490);assert.equal(100*t.margin/t.paid,35);assert.equal(t.rateMismatch,0);assert.equal(t.maxAge,1);assert.equal(r.products[0].details[0].costDate,'2026-01-02');
});
test('identifica antigüedad, costos ajustados negativos, pago cero y discordancia de tasa',()=>{
 const d=parse([header,line('A','02/01/2026','2','1.000,00'),line('B','15/02/2026','1','100,00','MESA','1234567890123')].join('\n'));
 const r=matchSales(d,[report([sale('2026-02-15',{descuento:2000,reembolsoConIva:2500,porcentajeDescuento:10})],{mes:'2026-02'})],{...opts,to:'2026-02-15'});
 const t=r.total;assert.equal(t.old,1);assert.equal(t.maxAge,44);assert.equal(t.refundOverDiscount,1);assert.equal(t.negativeCost,1);assert.equal(t.zeroPaid,1);assert.equal(t.rateMismatch,1);assert.equal(t.paid,0);assert.equal(t.adjustedCost,-1290);assert.equal(t.margin,1290);
});

test('referencia jerárquica: prioriza MESA reciente, después red reciente y último costo previo',()=>{
 const d=parse([header,line('A','02/01/2026','1','100,00'),line('B','20/01/2026','1','400,00','ALEM'),line('C','15/02/2026','1','500,00','ALVA'),line('D','15/02/2026','3','2100,00','GUE'),line('E','16/02/2026','1','1,00','GASCÓN'),line('F','17/02/2026','0','1,00','ALEM'),line('G','18/02/2026','1','1,00','OTRA')].join('\n'));
 const code=barcode('0123456789012'),ref=date=>globalThis.PurchaseCosts.referenceCost(d,code,date);
 assert.equal(ref('2026-01-01'),null);
 assert.equal(ref('2026-01-25').net,100);
 assert.equal(ref('2026-02-14').net,400);
 assert.equal(ref('2026-02-18').net,650);
 assert.deepEqual(ref('2026-02-18').branches,['ALVA','GUE']);
 assert.equal(ref('2026-04-01').source,'Referencia 31–60 d');
 assert.equal(ref('2026-05-01').source,'Referencia >60 d');
 assert.equal(d.allQuality.gascon,1);
 assert.equal(d.allQuality.valid,4);
});
test('comparación usa misma población y recupera productos sin compras propias',()=>{
 const d=parse([header,line('A','02/01/2026','1','100,00'),line('B','15/02/2026','1','200,00','ALEM'),line('C','15/02/2026','1','300,00','ALVA','1234567890123')].join('\n'));
 const r=globalThis.PurchaseCosts.compareSales(d,[report([sale('2026-02-15'),sale('2026-02-15',{codigo:'1234567890123'})],{mes:'2026-02'})],{...opts,to:'2026-02-15'});
 assert.equal(r.own.total.matched,1);assert.equal(r.reference.total.matched,2);assert.equal(r.common.units,2);assert.equal(r.common.referenceMargin-r.common.ownMargin,-242);assert.equal(r.reference.total.networkRecent,2);
});
test('lector incremental respeta comillas, separadores, UTF8 y CRLF entre fragmentos',async()=>{
 const csv=header+'\r\n'+line('A','02/01/2026','2','1.000,00').replace('Producto; ejemplo','Producto; ""á""')+'\r\n';
 const bytes=new TextEncoder().encode(csv),file={size:bytes.length,stream:()=>new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close();}})};
 const d=await globalThis.PurchaseCosts.parseFile(file);
 assert.equal([...d.products.values()][0].name,'Producto; "á"');assert.equal(d.quality.valid,1);
});

test('cada sucursal prioriza sus propias compras y la red excluye esa sucursal y GASCÓN',()=>{
 const d=parse([header,line('A','02/01/2026','1','100,00'),line('B','20/01/2026','1','200,00','ALEM'),line('C','20/02/2026','1','300,00','MESA'),line('D','20/02/2026','3','1500,00','GUE'),line('E','20/02/2026','1','1,00','GASCON')].join('\n'));
 const ref=(day,branch)=>PurchaseCosts.referenceCost(d,barcode('0123456789012'),day,branch);
 assert.equal(ref('2026-01-25','ALEM').net,200);
 assert.equal(ref('2026-02-21','ALEM').net,450);
 assert.deepEqual(ref('2026-02-21','ALEM').branches,['GUE','MESA']);
 assert.equal(ref('2026-02-21','MESA').net,300);
 assert.equal(ref('2026-02-21','GUE').net,500);
 assert.throws(()=>ref('2026-02-21','GASCON'));
});
test('consolidado suma importes y no promedia márgenes; conserva sucursal en detalle',()=>{
 const d=parse([header,line('A','02/01/2026','1','100,00'),line('B','02/01/2026','1','500,00','ALEM'),line('C','12/01/2026','1','300,00','ALEM','1234567890123')].join('\n'));
 const a=PurchaseCosts.compareSales(d,[report([sale('2026-01-03')])],{...opts,branch:'MESA'});
 const b=PurchaseCosts.compareSales(d,[report([sale('2026-01-03',{cantidad:1})],{farmacia:'Farmacia Alem',accountId:'synthetic-alem'})],{...opts,branch:'ALEM',accountId:'synthetic-alem'});
 const r=PurchaseCosts.consolidate([a,b]);assert.equal(r.reference.total.paid,a.reference.total.paid+b.reference.total.paid);
 assert.equal(r.reference.total.margin,a.reference.total.margin+b.reference.total.margin);
 assert.equal(r.reference.total.units,3);assert.equal(r.reference.labs.length,1);assert.equal(r.reference.products.length,2);
 assert.deepEqual(r.reference.products.map(g=>g.branch),['MESA','ALEM']);
 assert.equal(r.common.units,3);
 assert.throws(()=>PurchaseCosts.matchSales(d,[report([sale('2026-01-03')])],{...opts,branch:'ALEM'}));
});
test('reconoce cuenta inequívoca, bloquea GASCÓN y exige asignación explícita de nombre no reconocido',()=>{
 assert.equal(PurchaseCosts.accountBranch('Farmacia SAN Martín'),'S MARTIN');assert.equal(PurchaseCosts.accountBranch('Farmacia Gascón'),'GASCON');assert.equal(PurchaseCosts.accountBranch('Farmacia Desconocida'),null);
 const d=costs(),r=report([sale('2026-01-03')],{farmacia:'Farmacia Desconocida'});assert.throws(()=>matchSales(d,[r],opts));
 assert.equal(matchSales(d,[r],{...opts,accountName:'Farmacia Desconocida'}).total.matched,1);
});
