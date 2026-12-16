(()=>{
'use strict';
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const cents=v=>Math.round(v*100);
const near=(a,b,tol)=>Math.abs(a-b)<=tol;
const kinds=['discountUnit','discountLine','paidUnit','paidLine'];
const emptyCounts=()=>Object.fromEntries(kinds.map(k=>[k,0]));
const names={discountUnit:'Descuento unitario',discountLine:'Descuento total',paidUnit:'Pago unitario',paidLine:'Pago total'};
function auditReport(report){
 if(!Array.isArray(report.movimientos)||report.registros!==report.movimientos.length||report.movimientos.some(m=>m.operaciones!=null||m.ultimaFecha!=null))throw Error('Se requiere el historial individual completo, no movimientos agrupados.');
 const rows=report.movimientos,discount={eligible:0,multi:0,single:0,zeroRate:0,invalid:0,ambiguous:0,none:0,unique:emptyCounts(),matches:emptyCounts(),allMatches:emptyCounts(),rates:{}},refund={count:0,missing:0,nonPositiveQty:0,rawCents:0,quantityCents:0,totalCents:finite(report.reembolso)?cents(report.reembolso):null};const examples=[];const seen=new Set();
 for(const m of rows){
  const qty=m.cantidad,pvp=m.pvp,rate=m.porcentajeDescuento,value=m.descuento,r=m.reembolsoConIva;
  if(!finite(qty)||!finite(r))refund.missing++;else{refund.count++;refund.rawCents+=cents(r);refund.quantityCents+=cents(r*qty);if(qty<=0)refund.nonPositiveQty++;}
  if(!finite(qty)||qty<=0||!finite(pvp)||pvp<=0||!finite(rate)||rate<0||rate>100||!finite(value)||value<0){discount.invalid++;continue;}
  if(rate===0){discount.zeroRate++;continue;}
  discount.eligible++;discount.rates[rate]=(discount.rates[rate]||0)+1;
  const expected={discountUnit:pvp*rate/100,discountLine:pvp*qty*rate/100,paidUnit:pvp*(1-rate/100),paidLine:pvp*qty*(1-rate/100)};
  const matches=kinds.filter(k=>near(cents(value),cents(expected[k]),k.endsWith('Line')?Math.max(2,Math.ceil(qty)):2));
  for(const k of matches)discount.allMatches[k]++;
  if(qty<=1){discount.single++;continue;}
  discount.multi++;for(const k of matches)discount.matches[k]++;
  if(!matches.length)discount.none++;else if(matches.length>1)discount.ambiguous++;else discount.unique[matches[0]]++;
  const key=matches.join(',')||'none';
  if(examples.length<6&&(!seen.has(key)||examples.length<2)){seen.add(key);examples.push({fecha:m.fecha,producto:m.producto,qty,pvp,rate,value,refund:finite(r)?r:null,expected,matches});}
 }
 refund.rawDifference=refund.totalCents===null?null:refund.rawCents-refund.totalCents;
 refund.quantityDifference=refund.totalCents===null?null:refund.quantityCents-refund.totalCents;
 refund.tolerance=Math.max(2,Math.ceil(rows.length/2));
 refund.verdict='Sin datos completos';
 if(rows.length&&refund.missing===0&&refund.totalCents!==null){
  const raw=near(refund.rawDifference,0,refund.tolerance),unit=near(refund.quantityDifference,0,refund.tolerance);
  refund.verdict=raw&&unit?'Ambas opciones coinciden':raw?'Suma directa coincide':unit?'Multiplicado por cantidad coincide':'No concilia';
 }
 return {name:String(report.nombre||report.laboratorio||'Sin laboratorio'),rows:rows.length,discount,refund,examples};
}
function audit(reports,accountId,month){
 const labs=[],keys=new Set();
 for(const r of reports){
  if(r.accountId!==accountId||!(/\bMESA\b/i.test(r.farmacia||''))||r.mes!==month||keys.has(r.laboratorio))throw Error('Respuesta inesperada: farmacia, mes o laboratorio duplicado.');
  keys.add(r.laboratorio);labs.push(auditReport(r));
 }
 const s={rows:0,eligible:0,multi:0,single:0,zeroRate:0,invalid:0,ambiguous:0,none:0,unique:emptyCounts(),matches:emptyCounts(),allMatches:emptyCounts(),rates:{}};
 for(const lab of labs){
  s.rows+=lab.rows;for(const k of ['eligible','multi','single','zeroRate','invalid','ambiguous','none'])s[k]+=lab.discount[k];
  for(const k of kinds){s.unique[k]+=lab.discount.unique[k];s.matches[k]+=lab.discount.matches[k];s.allMatches[k]+=lab.discount.allMatches[k];}
  for(const [k,v] of Object.entries(lab.discount.rates))s.rates[k]=(s.rates[k]||0)+v;
 }
 return {labs,summary:s};
}
globalThis.AvanterAudit={audit,auditReport};
if(typeof document==='undefined')return;
const e=id=>document.getElementById(id),num=v=>v.toLocaleString('es-AR'),money=v=>v==null?'—':(v/100).toLocaleString('es-AR',{style:'currency',currency:'ARS'}),amount=v=>v==null?'—':money(cents(v));
let version=0,last=null;
function clear(){version++;last=null;e('audit-results').hidden=true;e('audit-status').textContent='';e('audit-run').disabled=false;e('audit-export').value='';e('audit-copy-status').textContent='';e('audit-labs').replaceChildren();e('audit-examples').replaceChildren();e('audit-summary').textContent='';}
function reset(){clear();e('audit-account').replaceChildren();e('audit-month').replaceChildren();}
function show(){
 if(userRole!=='admin')return;
 const a=e('audit-account'),m=e('audit-month'),oldAccount=a.value,oldMonth=m.value;
 const chosen=accounts.filter(x=>/\bMESA\b/i.test(x.name));
 a.replaceChildren(new Option('Elegir cuenta MESA',''));for(const x of chosen)a.add(new Option(x.name,x.id));
 if(chosen.some(x=>x.id===oldAccount))a.value=oldAccount;else if(chosen.length===1)a.value=chosen[0].id;
 const now=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'}).format(new Date()),months=[];
 for(let i=1;i<=12;i++){const v='2026-'+String(i).padStart(2,'0');if(v<now.slice(0,7))months.push(v);}
 m.replaceChildren(...months.map(v=>new Option(v,v)));m.value=months.includes(oldMonth)?oldMonth:months.at(-1)||'';
 if(!chosen.length)e('audit-status').textContent='No se encontró una cuenta identificada como MESA.';
}
function addRow(target,values){const tr=document.createElement('tr');for(const v of values){const td=document.createElement('td');td.textContent=String(v);tr.append(td);}target.append(tr);}
function render(result,month){
 const s=result.summary,lines=['Diagnóstico MESA · '+month,'Movimientos: '+num(s.rows)+' · comparables: '+num(s.eligible)+' · de varias unidades: '+num(s.multi),'Descuento cero: '+num(s.zeroRate)+' · inválidos/no positivos: '+num(s.invalid),'Entre varias unidades: '+num(s.ambiguous)+' ambiguos; '+num(s.none)+' sin coincidencia.',...kinds.map(k=>names[k]+': '+num(s.unique[k])+' coincidencias exclusivas / '+num(s.matches[k])+' coincidencias totales (varias unidades)'), 'Coincidencias en todas las filas comparables (incluye unidades individuales y solapamientos): '+kinds.map(k=>names[k]+' '+num(s.allMatches[k])).join(', ')];
 e('audit-summary').textContent=lines.join(' · ');e('audit-labs').replaceChildren();e('audit-examples').replaceChildren();
 const copy=[...lines,'Tasas de descuento observadas (porcentaje: movimientos): '+JSON.stringify(s.rates),'Reintegros por laboratorio:'];
 for(const lab of result.labs){
  const d=lab.discount,r=lab.refund;
  addRow(e('audit-labs'),[lab.name,num(lab.rows),num(d.multi),...kinds.map(k=>num(d.unique[k])),num(d.ambiguous),num(d.none),money(r.totalCents),money(r.rawCents),money(r.quantityCents),money(r.rawDifference),money(r.quantityDifference),num(r.missing),r.verdict]);
  copy.push([lab.name,'mov. '+lab.rows,'multi '+d.multi,...kinds.map(k=>names[k]+': '+d.unique[k]),'ambiguos: '+d.ambiguous,'sin coincidencia: '+d.none,'reintegro total: '+money(r.totalCents),'suma directa: '+money(r.rawCents),'suma × cantidad: '+money(r.quantityCents),'diferencias: '+money(r.rawDifference)+' / '+money(r.quantityDifference),'faltantes: '+r.missing,'cantidades no positivas: '+r.nonPositiveQty,'tolerancia: '+money(r.tolerance),r.verdict].join(' | '));
 }
 const examples=result.labs.flatMap(l=>l.examples.map(x=>({...x,lab:l.name}))).slice(0,40);
 for(const x of examples)addRow(e('audit-examples'),[x.lab,x.fecha,x.producto||'—',num(x.qty),amount(x.pvp),num(x.rate)+'%',amount(x.value),...kinds.map(k=>amount(x.expected[k])),amount(x.refund),x.matches.map(k=>names[k]).join(', ')||'No coincide']);
 copy.push('Ejemplos numéricos (sin identificación de productos):');
 for(const x of examples.slice(0,12))copy.push([x.lab,'unidades: '+x.qty,'PVP '+amount(x.pvp),'tasa '+x.rate+'%','campo '+amount(x.value),...kinds.map(k=>names[k]+': '+amount(x.expected[k])),'reintegro '+amount(x.refund),x.matches.map(k=>names[k]).join(', ')||'No coincide'].join(' | '));
 e('audit-export').value=copy.join('\n');e('audit-results').hidden=false;
}
async function run(){
 clear();const v=version,accountId=e('audit-account').value,month=e('audit-month').value,now=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'}).format(new Date());
 if(userRole!=='admin'||!accounts.some(a=>a.id===accountId&&/\bMESA\b/i.test(a.name))||!/^2026-(0[1-9]|1[0-2])$/.test(month)||month>=now.slice(0,7)){e('audit-status').textContent='Elegí una cuenta MESA y un mes completo de 2026.';return;}
 e('audit-run').disabled=true;e('audit-status').textContent='Consultando los movimientos individuales del mes…';
 try{
  const end=new Date(Date.UTC(2026,Number(month.slice(5,7)),0)).toISOString().slice(0,10);
  const response=await api('/api/history',{accountId,laboratorio:'todos',desde:month+'-01',hasta:end,aggregate:false});
  if(v!==version)return;if(!Array.isArray(response.laboratorios))throw Error('Respuesta de historial inválida.');
  if(!response.laboratorios.length){e('audit-status').textContent='No hay historial para el mes seleccionado.';return;}
  last=audit(response.laboratorios,accountId,month);render(last,month);e('audit-status').textContent='Diagnóstico completado. El historial disponible no garantiza que el mes esté íntegramente sincronizado. Los márgenes actuales no fueron modificados.';
 }catch(err){if(v===version)e('audit-status').textContent='No se pudo completar el diagnóstico: '+err.message;}
 finally{if(v===version)e('audit-run').disabled=false;}
}
e('audit-run').addEventListener('click',run);for(const id of ['audit-account','audit-month'])e(id).addEventListener('change',clear);
e('audit-copy').addEventListener('click',async()=>{if(!last)return;try{await navigator.clipboard.writeText(e('audit-export').value);e('audit-copy-status').textContent='Informe copiado.';}catch{e('audit-export').focus();e('audit-export').select();e('audit-copy-status').textContent='Seleccioná y copiá el informe manualmente.';}});
window.AvanterAuditUI={show,reset};
})();
