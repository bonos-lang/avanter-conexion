import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/diagnostics.js';
const {audit,auditReport}=globalThis.AvanterAudit;
const row=(qty,discount,refund,rate=30)=>({fecha:'2026-11-01',cantidad:qty,pvp:10000,porcentajeDescuento:rate,descuento:discount,reembolsoConIva:refund});
const report=(rows,reembolso=0,overrides={})=>({accountId:'test',farmacia:'MESA',mes:'2026-11',laboratorio:'test',nombre:'Ficticio',movimientos:rows,registros:rows.length,reembolso,...overrides});
test('discrimina las cuatro hipótesis en filas multiunidad y las ambiguas',()=>{
const r=auditReport(report([row(2,3000,1000),row(2,6000,1000),row(2,7000,1000),row(2,14000,1000),row(2,10000,1000,50),row(2,999,1000),row(1,3000,1000),row(2,0,1000,0)],8000));
assert.deepEqual(r.discount.unique,{discountUnit:1,discountLine:1,paidUnit:1,paidLine:1});assert.equal(r.discount.multi,6);assert.equal(r.discount.ambiguous,1);assert.equal(r.discount.none,1);assert.equal(r.discount.zeroRate,1);assert.equal(r.refund.verdict,'Suma directa coincide');
});
test('distingue devolución por unidad y resultado indeterminado con faltantes',()=>{
assert.equal(auditReport(report([row(2,3000,1000),row(1,3000,500)],2500)).refund.verdict,'Multiplicado por cantidad coincide');
assert.equal(auditReport(report([row(1,3000,500)],500)).refund.verdict,'Ambas opciones coinciden');
assert.equal(auditReport(report([row(2,3000,null)],2000)).refund.verdict,'Sin datos completos');
assert.equal(auditReport(report([row(2,3000,1000)],5000)).refund.verdict,'No concilia');
});
test('rechaza compactados, otra farmacia, duplicados y otros meses',()=>{
assert.throws(()=>auditReport(report([{...row(2,3000,1000),operaciones:2}])));
for(const changes of [{farmacia:'OTRA'},{accountId:'otro'},{mes:'2026-10'}])assert.throws(()=>audit([report([row(2,3000,1000)],1000,changes)],'test','2026-11'));
const r=report([row(2,3000,1000)],1000);assert.throws(()=>audit([r,r],'test','2026-11'));
});
