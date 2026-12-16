(()=>{
'use strict';
// Incremental CSV reader: retains only one row, even when quoted fields span chunks.
function csvReader(onRow){
 let row=[],field='',quoted=false,pendingQuote=false,skipLF=false,first=true;
 const push=()=>{row.push(field.trim());field='';};
 const emit=()=>{push();onRow(row);row=[];};
 return {write(text){
  for(let i=0;i<text.length;i++){
   const c=text[i];if(first){first=false;if(c==='\uFEFF')continue;}
   if(skipLF){skipLF=false;if(c==='\n')continue;}
   if(pendingQuote){pendingQuote=false;if(c==='"'){field+='"';continue;}quoted=false;}
   if(quoted){if(c==='"')pendingQuote=true;else field+=c;continue;}
   if(c==='"'&&!field)quoted=true;else if(c===';')push();else if(c==='\n'||c==='\r'){emit();skipLF=c==='\r';}else field+=c;
  }
 },finish(){if(pendingQuote){pendingQuote=false;quoted=false;}if(quoted)throw Error('CSV con comillas sin cerrar.');if(field||row.length)emit();}};
}
function number(value){const s=String(value??'').trim().replace(/^\$\s*/,'');if(!/^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(s))return NaN;return Number(s.replace(/\./g,'').replace(',','.'));}
function date(value){const m=/^(\d{2})\/(\d{2})\/(2026)$/.exec(value);if(!m)return '';const s=m[3]+'-'+m[2]+'-'+m[1],d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s?s:'';}
function barcode(raw){return /^\d{8,14}$/.test(raw)?raw.padStart(14,'0'):'';}
const activeBranches=new Set(['MESA','ALEM','ALVA','CARRE','DIAGONAL','GUE','JBJ','MRL','ORTEGA','RIMATU','S MARTIN']);
const branchName=x=>String(x||'').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
function importer(){
 const quality={valid:0,nonPositive:0,invalidQuantity:0,invalidAmount:0,invalidCode:0,ignored:0,empty:0,gascon:0},products=new Map(),network=new Map(),branches=new Set(),allQuality={...quality};let doc=null,min='',max='',idx=null;
 const fields=['Codificacion','TipoValor','FechaEmision','Nodo','Item','Troquel/Reg.Med','Fabricante','Cantidad','Importe Cobertura'];
 function add(map,code,row,get,qty,cents){
  let p=map.get(code);if(!p){p={code,displayCode:get('Troquel/Reg.Med'),name:get('Item'),lab:get('Fabricante'),labelDate:doc.date,days:new Map()};map.set(code,p);}
  if(doc.date>=p.labelDate){p.name=get('Item');p.lab=get('Fabricante');p.labelDate=doc.date;}
  const day=p.days.get(doc.date)||{qty:0,cents:0,branches:new Set()};day.qty+=qty;day.cents+=cents;day.branches.add(doc.branch);p.days.set(doc.date,day);
 }
 const parser=csvReader(row=>{
  if(!idx){idx=Object.fromEntries(fields.map(x=>[x,row.indexOf(x)]));if(fields.some(x=>idx[x]<0))throw Error('El archivo no tiene las columnas del reporte de compras.');return;}
  if(row.every(x=>!x))return;
  const get=k=>row[idx[k]]||'';
  if(get('Codificacion')||get('TipoValor')||get('Nodo')||get('FechaEmision'))doc={branch:branchName(get('Nodo')),type:get('TipoValor').toUpperCase(),date:date(get('FechaEmision'))};
  const own=doc?.branch==='MESA',stat=k=>{allQuality[k]++;if(own)quality[k]++;};
  if(doc?.branch==='GASCON'){allQuality.gascon++;return;}
  if(!get('Item')){stat('empty');return;}
  if(!activeBranches.has(doc?.branch)||doc.type!=='FACTURA DE COMPRA POS'||!doc.date){stat('ignored');return;}
  const qty=number(get('Cantidad'));if(!Number.isFinite(qty)){stat('invalidQuantity');return;}if(qty<=0){stat('nonPositive');return;}
  const cents=Math.round(number(get('Importe Cobertura'))*100);if(!Number.isSafeInteger(cents)||cents<=0){stat('invalidAmount');return;}
  const code=barcode(get('Troquel/Reg.Med'));if(!code){stat('invalidCode');return;}
  stat('valid');branches.add(doc.branch);if(!min||doc.date<min)min=doc.date;if(doc.date>max)max=doc.date;
  add(own?products:network,code,row,get,qty,cents);
 });
 return {write:parser.write,finish(){parser.finish();if(!idx)throw Error('CSV vacío.');for(const map of [products,network])for(const p of map.values())p.days=[...p.days].sort(([a],[b])=>a.localeCompare(b));return {products,network,quality,allQuality,branches,min,max};}};
}
function parse(text){const p=importer();p.write(text);return p.finish();}
async function parseFile(file,onProgress=()=>{},cancel=()=>false){
 const p=importer(),reader=file.stream().getReader(),decoder=new TextDecoder();let read=0,last=0;
 try{while(true){if(cancel())throw Error('Importación cancelada.');const {done,value}=await reader.read();if(done)break;p.write(decoder.decode(value,{stream:true}));read+=value.byteLength;if(read-last>=2*1024*1024){last=read;onProgress(read/file.size);await new Promise(r=>setTimeout(r,0));}}p.write(decoder.decode());return p.finish();}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function asOf(product,cutoff){if(!product)return null;let units=0,cents=0,last=null;for(const [date,day] of product.days){if(date>cutoff)break;units+=day.qty;cents+=day.cents;last={date,net:day.cents/100/day.qty,gross:day.cents/100/day.qty*1.21,branches:[...day.branches].sort(),dayQty:day.qty,dayCents:day.cents};}return last?{...last,units,weightedNet:cents/100/units,weightedGross:cents/100/units*1.21}:null;}
const ageAt=(date,cutoff)=>(Date.parse(cutoff)-Date.parse(date))/86400000;
function referenceCost(data,code,cutoff){
 const own=asOf(data.products.get(code),cutoff),other=asOf(data.network.get(code),cutoff);
 if(own&&ageAt(own.date,cutoff)<=30)return {...own,source:'MESA reciente'};
 if(other&&ageAt(other.date,cutoff)<=30)return {...other,source:'Red reciente'};
 const newest=(!own||other&&other.date>own.date)?other:own;
 if(!newest)return null;
 let result=newest;
 if(own&&other&&own.date===other.date){const q=own.dayQty+other.dayQty,c=own.dayCents+other.dayCents;result={...own,dayQty:q,dayCents:c,net:c/100/q,gross:c/100/q*1.21,branches:[...own.branches,...other.branches].sort()};}
 return {...result,source:ageAt(result.date,cutoff)<=60?'Referencia 31–60 d':'Referencia >60 d'};
}
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const cents=v=>Math.round(v*100)/100;
const blank=()=>({movements:0,units:0,matched:0,matchedUnits:0,complete:0,completeUnits:0,unknownCode:0,unknownProduct:0,noPrior:0,old:0,ageUnits:0,maxAge:0,ownRecent:0,networkRecent:0,medium:0,stale:0,estimatedCost:0,comparableCost:0,gross:0,discount:0,paid:0,refund:0,adjustedCost:0,margin:0,excluded:0,refundOverDiscount:0,negativeCost:0,zeroPaid:0,rateMismatch:0});
function mesaName(name){return /\bMESA\b/i.test(String(name||''));}
function matchSales(data,reports,{accountId,from,to,mode='own'}){
 if(!accountId||accountId==='todos'||!/^2026-\d{2}-\d{2}$/.test(from)||!/^2026-\d{2}-\d{2}$/.test(to)||from>to||to>data.max)throw Error('Rango de cruce no válido.');
 const total=blank(),byLab=new Map(),byProduct=new Map(),seen=new Set();
 for(const report of reports){
  if(report.accountId!==accountId||!mesaName(report.farmacia))throw Error('El historial incluye una farmacia distinta de MESA.');
  const unique=JSON.stringify([report.mes,report.laboratorio]);if(seen.has(unique))throw Error('El historial incluye un laboratorio/mes duplicado.');seen.add(unique);
  if(!Array.isArray(report.movimientos)||report.registros!==report.movimientos.length)throw Error('El historial no contiene movimientos individuales.');
  for(const m of report.movimientos){
   if(m.operaciones!=null||m.ultimaFecha!=null)throw Error('No se pueden utilizar movimientos agrupados por mes.');
   if(!/^2026-\d{2}-\d{2}$/.test(m.fecha)||m.fecha.slice(0,7)!==report.mes)throw Error('Fecha de movimiento inválida.');
   if(m.fecha<from||m.fecha>to)continue;
   if(!finite(m.cantidad)||m.cantidad<=0){total.excluded++;continue;}
   const raw=String(m.codigo??'').trim(),code=barcode(raw),lab=String(report.nombre||report.laboratorio),name=String(m.producto||'Sin descripción')+' '+String(m.presentacion||'');
   const productKey=JSON.stringify([report.laboratorio,code||raw||name]);
   if(!byLab.has(report.laboratorio))byLab.set(report.laboratorio,{...blank(),name:lab});
   if(!byProduct.has(productKey))byProduct.set(productKey,{...blank(),name,lab,code:raw,details:[]});
   const gs=[total,byLab.get(report.laboratorio),byProduct.get(productKey)],product=code&&(data.products.get(code)||(mode==='reference'&&data.network.get(code))),cost=code&&(mode==='reference'?referenceCost(data,code,m.fecha):asOf(data.products.get(code),m.fecha));
   const gross=finite(m.pvp)&&m.pvp>0?cents(m.pvp*m.cantidad):null;
   const discount=gross!==null&&finite(m.descuento)&&m.descuento>=0&&m.descuento<=gross?cents(m.descuento):null;
   const paid=discount===null?null:cents(gross-discount);
   const refund=finite(m.reembolsoConIva)&&m.reembolsoConIva>=0?cents(m.reembolsoConIva):null;
   const rateMismatch=discount!==null&&finite(m.porcentajeDescuento)&&m.porcentajeDescuento>=0&&m.porcentajeDescuento<=100&&Math.abs(discount-cents(gross*m.porcentajeDescuento/100))>Math.max(0.02,m.cantidad*0.01)+1e-8;
   const amount=cost?cents(cost.gross*m.cantidad):null,age=cost?(Date.parse(m.fecha)-Date.parse(cost.date))/86400000:null;
   const valid=!!cost&&paid!==null&&refund!==null,adjusted=valid?cents(amount-refund):null,margin=valid?cents(paid-adjusted):null;
   const flags=[];
   for(const g of gs){g.movements++;g.units+=m.cantidad;if(rateMismatch)g.rateMismatch++;}
   if(!cost){const k=!code?'unknownCode':!product?'unknownProduct':'noPrior';for(const g of gs)g[k]++;flags.push(!code?'Código inválido':!product?'Sin compras válidas':'Sin compra previa');}
   else for(const g of gs){g.matched++;g.matchedUnits+=m.cantidad;g.estimatedCost=cents(g.estimatedCost+amount);g.ageUnits+=age*m.cantidad;g.maxAge=Math.max(g.maxAge,age);if(age>30)g.old++;if(mode==='reference'){const k=cost.source==='MESA reciente'?'ownRecent':cost.source==='Red reciente'?'networkRecent':age<=60?'medium':'stale';g[k]++;}}
   if(paid===null)flags.push('PVP o descuento inválido');if(refund===null)flags.push('Reintegro no válido');
   if(age!==null&&age>30)flags.push('Costo de más de 30 días');if(rateMismatch)flags.push('Descuento no concuerda con tasa');
   if(valid){
    for(const g of gs){g.complete++;g.completeUnits+=m.cantidad;for(const [k,v] of Object.entries({comparableCost:amount,gross,discount,paid,refund,adjustedCost:adjusted,margin}))g[k]=cents(g[k]+v);if(refund>discount)g.refundOverDiscount++;if(adjusted<0)g.negativeCost++;if(paid===0)g.zeroPaid++;}
    if(refund>discount)flags.push('Reintegro mayor al descuento');if(adjusted<0)flags.push('Costo ajustado negativo');if(paid===0)flags.push('Pago del cliente cero');
   }
   byProduct.get(productKey).details.push({date:m.fecha,units:m.cantidad,pvp:finite(m.pvp)&&m.pvp>0?m.pvp:null,gross,discount,paid,refund,amount,adjusted,margin,age,costDate:cost?.date||null,source:cost?.source|| (cost?'MESA histórico':'—'),branches:cost?.branches||[],flags});
  }
 }
 return {total,labs:[...byLab.values()],products:[...byProduct.values()]};
}
function compareSales(data,reports,opts){
 const own=matchSales(data,reports,opts),reference=matchSales(data,reports,{...opts,mode:'reference'});
 const common={units:0,movements:0,paid:0,ownMargin:0,referenceMargin:0};
 own.products.forEach((p,i)=>p.details.forEach((m,j)=>{const r=reference.products[i].details[j];if(m.margin===null||r.margin===null)return;common.units+=m.units;common.movements++;common.paid=cents(common.paid+m.paid);common.ownMargin=cents(common.ownMargin+m.margin);common.referenceMargin=cents(common.referenceMargin+r.margin);}));
 return {own,reference,common};
}
globalThis.PurchaseCosts={parse,parseFile,asOf,barcode,referenceCost,matchSales,compareSales,mesaName};
if(typeof document==='undefined')return;
const e=id=>document.getElementById(id),money=value=>value.toLocaleString('es-AR',{style:'currency',currency:'ARS'}),num=value=>value.toLocaleString('es-AR');
let comparison=null;let data=null,offset=0,version=0,matchVersion=0,matchResult=null,matchOffset=0,detailProduct=null,detailOffset=0;const page=100;
function render(){
 const tbody=e('costs-rows');tbody.replaceChildren();if(!data)return;
 const q=e('costs-search').value.trim().toLocaleLowerCase('es-AR'),cutoff=e('costs-date').value;
 const results=[];for(const p of data.products.values()){if(q&&![p.displayCode,p.code,p.name,p.lab].some(x=>x.toLocaleLowerCase('es-AR').includes(q)))continue;const c=asOf(p,cutoff);if(c)results.push({...p,...c});}results.sort((a,b)=>a.name.localeCompare(b.name,'es'));
 offset=Math.min(offset,Math.max(0,Math.floor((results.length-1)/page)*page));
 for(const r of results.slice(offset,offset+page)){const tr=document.createElement('tr');for(const [i,v] of [r.displayCode,r.name,r.lab,r.date,num(r.units),money(r.net),money(r.gross),money(r.weightedGross)].entries()){const td=document.createElement('td');td.textContent=v;if(i>=4)td.className='num';tr.append(td);}tbody.append(tr);}
 e('costs-count').textContent=results.length?num(offset+1)+'–'+num(Math.min(offset+page,results.length))+' de '+num(results.length)+' productos':'No hay costos válidos para estos filtros.';
 e('costs-prev').disabled=offset===0;e('costs-next').disabled=offset+page>=results.length;
}
function reset(){clearMatch();e('cost-match-account').replaceChildren();e('cost-match-month').replaceChildren();e('cost-match-search').value='';e('cost-match-filter').value='all';version++;data=null;offset=0;e('costs-file').value='';e('costs-search').value='';e('costs-date').value='';e('costs-data').hidden=true;e('costs-status').textContent='';e('costs-rows').replaceChildren();e('costs-quality').textContent='';e('costs-count').textContent='';}
e('costs-file').addEventListener('change',async()=>{
 const file=e('costs-file').files[0];if(!file)return;clearMatch();const v=++version;data=null;e('costs-data').hidden=true;e('costs-rows').replaceChildren();e('costs-status').textContent='Leyendo archivo en este navegador…';
 try{if(file.size>300*1024*1024)throw Error('El archivo supera el límite de 300 MB.');const parsed=await parseFile(file,p=>{if(v===version)e('costs-status').textContent='Leyendo archivo localmente… '+Math.round(p*100)+'%';},()=>v!==version);if(v!==version)return;if(!parsed.products.size)throw Error('No hay compras válidas de MESA en 2026.');data=parsed;offset=0;e('costs-date').min=data.min;e('costs-date').max=data.max;e('costs-date').value=data.max;const q=data.allQuality;e('costs-quality').textContent=['Líneas válidas: '+num(q.valid),'Cantidad ≤ 0: '+num(q.nonPositive),'Cantidad inválida: '+num(q.invalidQuantity),'Importe no positivo o inválido: '+num(q.invalidAmount),'Código no válido: '+num(q.invalidCode),'Fuera de alcance: '+num(q.ignored),'Sin producto: '+num(q.empty),'GASCÓN excluido: '+num(q.gascon)].join(' · ');e('costs-status').textContent='Compras de '+num(data.branches.size)+' sucursales activas: '+data.min+' a '+data.max+'. '+num(new Set([...data.products.keys(),...data.network.keys()]).size)+' códigos válidos. GASCÓN excluido.';e('costs-data').hidden=false;setupMatch();render();}
 catch(err){if(v===version)e('costs-status').textContent=err.message;}
});
for(const id of ['costs-search','costs-date'])e(id).addEventListener('input',()=>{offset=0;render();});
e('costs-prev').addEventListener('click',()=>{offset=Math.max(0,offset-page);render();});e('costs-next').addEventListener('click',()=>{offset+=page;render();});e('costs-clear').addEventListener('click',reset);
const ratio=(a,b)=>b>0?(100*a/b).toLocaleString('es-AR',{maximumFractionDigits:1})+'%':'—';
const safeMoney=(v,show)=>show?money(v):'—';
function clearMatch(){matchVersion++;comparison=null;matchResult=null;matchOffset=0;e('cost-match-output').hidden=true;e('cost-match-status').textContent='';e('cost-match-summary').textContent='';e('cost-match-labs').replaceChildren();e('cost-match-products').replaceChildren();e('cost-match-run').disabled=false;detailProduct=null;detailOffset=0;e('cost-match-detail').hidden=true;e('cost-match-detail-rows').replaceChildren();e('cost-match-detail-title').textContent='';e('cost-match-detail-count').textContent='';e('cost-match-copy-status').textContent='';for(const id of ['cost-kpi-paid','cost-kpi-purchase','cost-kpi-refund','cost-kpi-adjusted','cost-kpi-margin','cost-kpi-margin-rate','cost-kpi-coverage'])e(id).textContent='';}
function setupMatch(){
 clearMatch();e('cost-match-search').value='';e('cost-match-filter').value='all';const select=e('cost-match-account');select.replaceChildren(new Option('Elegir cuenta MESA',''));
 const candidates=accounts.filter(a=>mesaName(a.name));for(const a of candidates)select.add(new Option(a.name,a.id));if(candidates.length===1)select.value=candidates[0].id;
 e('cost-match-month').replaceChildren(new Option('2026 hasta fecha del archivo','all'));
 for(let n=1;n<=Number(data.max.slice(5,7));n++){const m='2026-'+String(n).padStart(2,'0');e('cost-match-month').add(new Option(m,m));}
 e('cost-match-month').value=data.max.slice(0,7);
 if(!candidates.length)e('cost-match-status').textContent='No se encontró una cuenta con MESA en su nombre. Verificá el nombre de la cuenta en Gestión.';
}
function addRow(target,values,start){const tr=document.createElement('tr');for(const [i,value] of values.entries()){const td=document.createElement('td');if(value instanceof HTMLElement)td.append(value);else td.textContent=value;if(i>=start)td.className='num';tr.append(td);}target.append(tr);}
const fmtDays=v=>num(Math.round(v))+' d';
const moneyOrDash=v=>v===null?'—':money(v);
function status(g){const out=[];if(g.complete<g.movements)out.push('Datos parciales');if(g.old)out.push(g.old+' costo >30 d');if(g.refundOverDiscount)out.push(g.refundOverDiscount+' NC > dcto.');if(g.negativeCost)out.push(g.negativeCost+' costo negativo');if(g.zeroPaid)out.push(g.zeroPaid+' pago cero');if(g.rateMismatch)out.push(g.rateMismatch+' tasa discordante');return out.join(' · ')||'—';}
function renderDetail(){
 if(!detailProduct)return;const d=detailProduct.details;e('cost-match-detail').hidden=false;e('cost-match-detail-title').textContent='Movimientos · '+detailProduct.name.trim()+' · '+detailProduct.lab;
 e('cost-match-detail-rows').replaceChildren();for(const m of [...d].sort((a,b)=>a.date.localeCompare(b.date)).slice(detailOffset,detailOffset+page))addRow(e('cost-match-detail-rows'),[m.date,num(m.units),moneyOrDash(m.pvp),moneyOrDash(m.gross),m.gross!==null&&m.discount!==null?ratio(m.discount,m.gross):'—',moneyOrDash(m.discount),moneyOrDash(m.paid),moneyOrDash(m.amount),moneyOrDash(m.refund),m.discount!==null&&m.refund!==null?ratio(m.refund,m.discount):'—',moneyOrDash(m.adjusted),moneyOrDash(m.margin),m.margin!==null&&m.paid!==null?ratio(m.margin,m.paid):'—',m.costDate||'—',m.age!==null?fmtDays(m.age):'—',m.source,m.branches.join(', ')||'—',m.flags.join(' · ')||'—'],1);
 e('cost-match-detail-count').textContent=num(detailOffset+1)+'–'+num(Math.min(detailOffset+page,d.length))+' de '+num(d.length)+' movimientos';
 e('cost-match-detail-prev').disabled=detailOffset===0;e('cost-match-detail-next').disabled=detailOffset+page>=d.length;
}
function openDetail(g){detailProduct=g;detailOffset=0;renderDetail();e('cost-match-detail').scrollIntoView({block:'start',behavior:'smooth'});}
function detailButton(g){const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent='Ver movimientos';b.addEventListener('click',()=>openDetail(g));return b;}
function values(g){const has=g.complete>0;return [num(g.units),num(g.matchedUnits),ratio(g.matchedUnits,g.units),num(g.complete),ratio(g.completeUnits,g.units),has?money(g.gross/g.completeUnits):'—',safeMoney(g.gross,has),has?ratio(g.discount,g.gross):'—',safeMoney(g.discount,has),safeMoney(g.paid,has),safeMoney(g.comparableCost,has),safeMoney(g.refund,has),has?ratio(g.refund,g.discount):'—',safeMoney(g.adjustedCost,has),safeMoney(g.margin,has),has?ratio(g.margin,g.paid):'—',g.matchedUnits?fmtDays(g.ageUnits/g.matchedUnits):'—',g.matchedUnits?fmtDays(g.maxAge):'—',status(g)];}
function renderMatch(){
 if(!matchResult)return;const t=matchResult.total;
 for(const [id,value] of [['cost-kpi-paid',t.paid],['cost-kpi-purchase',t.comparableCost],['cost-kpi-refund',t.refund],['cost-kpi-adjusted',t.adjustedCost],['cost-kpi-margin',t.margin]])e(id).textContent=safeMoney(value,t.complete>0);
 e('cost-kpi-margin-rate').textContent=t.complete?ratio(t.margin,t.paid):'—';
 e('cost-kpi-coverage').textContent=ratio(t.completeUnits,t.units)+' de unidades comparables';
 e('cost-match-summary').textContent=['Movimientos positivos: '+num(t.movements),'Unidades con costo: '+num(t.matchedUnits)+' de '+num(t.units)+' ('+ratio(t.matchedUnits,t.units)+')','Movimientos con costo: '+num(t.matched)+' de '+num(t.movements)+' ('+ratio(t.matched,t.movements)+')','Sin código válido: '+num(t.unknownCode),'Código no comprado: '+num(t.unknownProduct),'Sin compra en o antes de la fecha: '+num(t.noPrior),'Costo con más de 30 días: '+num(t.old),'Movimientos no positivos excluidos: '+num(t.excluded),'Con datos completos para margen: '+num(t.complete)+' de '+num(t.matched),'Unidades comparables: '+num(t.completeUnits)+' de '+num(t.units)+' ('+ratio(t.completeUnits,t.units)+')','Precio de venta real: '+safeMoney(t.paid,t.complete>0),'Costo compra comparable: '+safeMoney(t.comparableCost,t.complete>0),'Reintegro informado: '+safeMoney(t.refund,t.complete>0),'Costo real estimado: '+safeMoney(t.adjustedCost,t.complete>0),'Ganancia comercial estimada: '+safeMoney(t.margin,t.complete>0)+' ('+ratio(t.margin,t.paid)+')','Reintegros mayores al descuento: '+num(t.refundOverDiscount),'Costo ajustado negativo: '+num(t.negativeCost),'Pago cero: '+num(t.zeroPaid),'Tasa discordante: '+num(t.rateMismatch)].join(' · ');
 if(comparison){
  const a=comparison.own.total,b=comparison.reference.total,c=comparison.common;
  e('cost-comparison-rows').replaceChildren();
  for(const [label,g] of [['MESA histórico',a],['Referencia priorizada',b]])addRow(e('cost-comparison-rows'),[label,num(g.matchedUnits)+' / '+num(g.units),ratio(g.matchedUnits,g.units),num(g.completeUnits),num(g.old),safeMoney(g.comparableCost,g.complete>0),safeMoney(g.margin,g.complete>0),ratio(g.margin,g.paid)],1);
  e('cost-common').textContent='Misma base comparable: '+num(c.units)+' unidades · margen histórico '+ratio(c.ownMargin,c.paid)+' · margen referencia '+ratio(c.referenceMargin,c.paid)+' · diferencia de ganancia '+safeMoney(c.referenceMargin-c.ownMargin,c.movements>0)+'.';
  e('cost-sources').textContent='Referencia por movimiento: MESA ≤30 d '+num(b.ownRecent)+' · Red ≤30 d '+num(b.networkRecent)+' · 31–60 d '+num(b.medium)+' · >60 d '+num(b.stale)+'.';
 }
 e('cost-match-labs').replaceChildren();for(const g of [...matchResult.labs].sort((a,b)=>b.units-a.units))addRow(e('cost-match-labs'),[g.name,...values(g)],1);
 const q=e('cost-match-search').value.trim().toLowerCase(),mode=e('cost-match-filter').value,threshold=Number(e('cost-match-threshold').value||50);
 const rows=matchResult.products.filter(g=>(!q||[g.name,g.lab,g.code].some(v=>v.toLowerCase().includes(q)))&&(mode==='all'||mode==='missing'&&g.matched<g.movements||mode==='incomplete'&&g.complete<g.movements||mode==='old'&&g.old>0||mode==='anomaly'&&(g.refundOverDiscount||g.negativeCost||g.zeroPaid||g.rateMismatch)||mode==='high'&&g.paid>0&&100*g.margin/g.paid>=threshold||mode==='loss'&&g.complete>0&&g.margin<0)).sort((a,b)=>mode==='loss'?a.margin-b.margin:mode==='high'?b.margin/b.paid-a.margin/a.paid:b.units-a.units);
 matchOffset=Math.min(matchOffset,Math.max(0,Math.floor((rows.length-1)/page)*page));
 e('cost-match-products').replaceChildren();for(const g of rows.slice(matchOffset,matchOffset+page))addRow(e('cost-match-products'),[g.code,g.name,g.lab,...values(g),detailButton(g)],3);
 e('cost-match-count').textContent=rows.length?num(matchOffset+1)+'–'+num(Math.min(matchOffset+page,rows.length))+' de '+num(rows.length)+' productos':'Sin productos para estos filtros.';
 e('cost-match-prev').disabled=matchOffset===0;e('cost-match-next').disabled=matchOffset+page>=rows.length;
}
async function runMatch(){
 if(!data||userRole!=='admin')return;
 clearMatch();const token=matchVersion,accountId=e('cost-match-account').value,m=e('cost-match-month').value;
 if(!accounts.some(a=>a.id===accountId&&mesaName(a.name))){e('cost-match-status').textContent='Elegí una cuenta MESA.';return;}
 const source=data,months=m==='all'?Array.from({length:Number(source.max.slice(5,7))},(_,i)=>'2026-'+String(i+1).padStart(2,'0')):[m];
 const from=months[0]+'-01',to=[source.max,new Date(Date.UTC(2026,Number(months.at(-1).slice(5,7)),0)).toISOString().slice(0,10)].sort()[0];
 const reports=[],missing=[];e('cost-match-run').disabled=true;
 try{
  for(const month of months){
   if(token!==matchVersion)return;
   e('cost-match-status').textContent='Consultando movimientos individuales de '+month+'…';
   const end=new Date(Date.UTC(2026,Number(month.slice(5,7)),0)).toISOString().slice(0,10),today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'}).format(new Date());
   const response=await api('/api/history',{accountId,laboratorio:'todos',desde:month+'-01',hasta:end<today?end:today,aggregate:false});
   if(token!==matchVersion)return;if(!Array.isArray(response.laboratorios))throw Error('Respuesta de historial inválida.');
   if(!response.laboratorios.length)missing.push(month);else reports.push(...response.laboratorios);
  }
  comparison=compareSales(source,reports,{accountId,from,to});e('cost-match-mode').value='reference';matchResult=comparison.reference;
  e('cost-match-status').textContent='Período analizado: '+from+' → '+to+'. '+num(reports.length)+' historiales laboratorio/mes.'+(missing.length?' Sin historial: '+missing.join(', ')+'.':'')+' Solo ventas registradas en Avanter; la presencia de datos no certifica que el historial sea completo.';
  e('cost-match-output').hidden=false;renderMatch();
 }catch(err){if(token===matchVersion)e('cost-match-status').textContent='No se completó el cruce: '+err.message;}
 finally{if(token===matchVersion)e('cost-match-run').disabled=false;}
}
e('cost-match-mode').addEventListener('change',()=>{if(!comparison)return;matchResult=comparison[e('cost-match-mode').value];matchOffset=0;detailProduct=null;e('cost-match-detail').hidden=true;renderMatch();});
for(const id of ['cost-match-account','cost-match-month'])e(id).addEventListener('change',clearMatch);
for(const id of ['cost-match-search','cost-match-filter','cost-match-threshold'])e(id).addEventListener('input',()=>{matchOffset=0;renderMatch();});
e('cost-match-prev').addEventListener('click',()=>{matchOffset=Math.max(0,matchOffset-page);renderMatch();});e('cost-match-next').addEventListener('click',()=>{matchOffset+=page;renderMatch();});e('cost-match-run').addEventListener('click',runMatch);
e('cost-match-detail-prev').addEventListener('click',()=>{detailOffset=Math.max(0,detailOffset-page);renderDetail();});
e('cost-match-detail-next').addEventListener('click',()=>{detailOffset+=page;renderDetail();});
e('cost-match-detail-close').addEventListener('click',()=>{detailProduct=null;e('cost-match-detail').hidden=true;e('cost-match-detail-rows').replaceChildren();});
e('cost-match-copy').addEventListener('click',async()=>{if(!matchResult)return;const t=matchResult.total;const report=['Rentabilidad MESA · '+e('cost-match-status').textContent,'Vista: '+e('cost-match-mode').selectedOptions[0].textContent,...(comparison?['Histórico: '+ratio(comparison.own.total.margin,comparison.own.total.paid)+' · cobertura '+ratio(comparison.own.total.matchedUnits,comparison.own.total.units)+' · costos >30 d '+num(comparison.own.total.old),'Referencia: '+ratio(comparison.reference.total.margin,comparison.reference.total.paid)+' · cobertura '+ratio(comparison.reference.total.matchedUnits,comparison.reference.total.units)+' · costos >30 d '+num(comparison.reference.total.old),e('cost-common').textContent,e('cost-sources').textContent]:[]),e('cost-match-summary').textContent,'Por laboratorio (solo movimientos completos):',...matchResult.labs.map(g=>[g.name,'unidades '+num(g.units),'comparables '+num(g.completeUnits),'PVP total '+safeMoney(g.gross,g.complete>0),'descuento '+safeMoney(g.discount,g.complete>0),'venta real '+safeMoney(g.paid,g.complete>0),'costo compra '+safeMoney(g.comparableCost,g.complete>0),'reintegro '+safeMoney(g.refund,g.complete>0),'costo real '+safeMoney(g.adjustedCost,g.complete>0),'ganancia '+safeMoney(g.margin,g.complete>0),'margen '+ratio(g.margin,g.paid),'cobertura descuento '+ratio(g.refund,g.discount),'edad máxima '+(g.matchedUnits?fmtDays(g.maxAge):'—'),status(g)].join(' | '))].join('\n');
try{await navigator.clipboard.writeText(report);e('cost-match-copy-status').textContent='Resumen copiado.';}catch{e('cost-match-copy-status').textContent='No se pudo copiar. Podés seleccionar el resumen y copiarlo manualmente.';}});
window.PurchaseCostsUI={reset};
})();
