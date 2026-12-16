(()=>{
'use strict';
function csv(text){
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else quoted=false;}else field+=c;}else if(c==='"'&&!field)quoted=true;else if(c===';'){row.push(field.trim());field='';}else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field.trim());rows.push(row);row=[];field='';}else field+=c;}
  if(quoted)throw Error('CSV con comillas sin cerrar.');
  if(field||row.length){row.push(field.trim());rows.push(row);}return rows;
}
function number(value){const s=String(value??'').trim().replace(/^\$\s*/,'');if(!/^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(s))return NaN;return Number(s.replace(/\./g,'').replace(',','.'));}
function date(value){const m=/^(\d{2})\/(\d{2})\/(2026)$/.exec(value);if(!m)return '';const s=m[3]+'-'+m[2]+'-'+m[1],d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s?s:'';}
function barcode(raw){return /^\d{8,14}$/.test(raw)?raw.padStart(14,'0'):'';}
function parse(text){
 const rows=csv(text.replace(/^\uFEFF/,'')),header=rows.shift()||[],fields=['Codificacion','TipoValor','FechaEmision','Nodo','Item','Troquel/Reg.Med','Fabricante','Cantidad','Importe Cobertura'],idx=Object.fromEntries(fields.map(x=>[x,header.indexOf(x)]));
 if(fields.some(x=>idx[x]<0))throw Error('El archivo no tiene las columnas del reporte de compras.');
 const quality={valid:0,nonPositive:0,invalidQuantity:0,invalidAmount:0,invalidCode:0,ignored:0,empty:0},products=new Map();let doc=null,min='',max='';
 for(const row of rows){
  if(row.every(x=>!x))continue;
  const get=k=>row[idx[k]]||'';
  if(get('Codificacion')||get('TipoValor')||get('Nodo')||get('FechaEmision'))doc={mesa:get('Nodo').toUpperCase()==='MESA'&&get('TipoValor').toUpperCase()==='FACTURA DE COMPRA POS',date:date(get('FechaEmision'))};
  if(!get('Item')){quality.empty++;continue;}
  if(!doc?.mesa||!doc.date){quality.ignored++;continue;}
  const qty=number(get('Cantidad'));if(!Number.isFinite(qty)){quality.invalidQuantity++;continue;}if(qty<=0){quality.nonPositive++;continue;}
  const cents=Math.round(number(get('Importe Cobertura'))*100);if(!Number.isSafeInteger(cents)||cents<=0){quality.invalidAmount++;continue;}
  const code=barcode(get('Troquel/Reg.Med'));if(!code){quality.invalidCode++;continue;}
  quality.valid++;if(!min||doc.date<min)min=doc.date;if(doc.date>max)max=doc.date;
  let p=products.get(code);if(!p){p={code,displayCode:get('Troquel/Reg.Med'),name:get('Item'),lab:get('Fabricante'),labelDate:doc.date,days:new Map()};products.set(code,p);}
  if(doc.date>=p.labelDate){p.name=get('Item');p.lab=get('Fabricante');p.labelDate=doc.date;}
  const day=p.days.get(doc.date)||{qty:0,cents:0};day.qty+=qty;day.cents+=cents;p.days.set(doc.date,day);
 }
 for(const p of products.values())p.days=[...p.days].sort(([a],[b])=>a.localeCompare(b));
 return {products,quality,min,max};
}
function asOf(product,cutoff){let units=0,cents=0,last=null;for(const [date,day] of product.days){if(date>cutoff)break;units+=day.qty;cents+=day.cents;last={date,net:day.cents/100/day.qty,gross:day.cents/100/day.qty*1.21};}return last?{...last,units,weightedNet:cents/100/units,weightedGross:cents/100/units*1.21}:null;}
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const cents=v=>Math.round(v*100)/100;
const blank=()=>({movements:0,units:0,matched:0,matchedUnits:0,complete:0,completeUnits:0,unknownCode:0,unknownProduct:0,noPrior:0,old:0,estimatedCost:0,comparableCost:0,revenue:0,margin:0,excluded:0});
function mesaName(name){return /\bMESA\b/i.test(String(name||''));}
function matchSales(data,reports,{accountId,from,to}){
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
   if(!byProduct.has(productKey))byProduct.set(productKey,{...blank(),name,lab,code:raw});
   const gs=[total,byLab.get(report.laboratorio),byProduct.get(productKey)],product=code&&data.products.get(code),cost=product&&asOf(product,m.fecha);
   for(const g of gs){g.movements++;g.units+=m.cantidad;}
   if(!cost){const k=!code?'unknownCode':!product?'unknownProduct':'noPrior';for(const g of gs)g[k]++;continue;}
   const amount=cents(cost.gross*m.cantidad),age=(Date.parse(m.fecha)-Date.parse(cost.date))/86400000;
   const gross=finite(m.pvp)&&m.pvp>0?cents(m.pvp*m.cantidad):null;
   const valid=gross!==null&&finite(m.descuento)&&m.descuento>=0&&m.descuento<=gross&&finite(m.reembolsoConIva)&&m.reembolsoConIva>=0;
   const revenue=valid?cents(gross-m.descuento+m.reembolsoConIva):null;
   for(const g of gs){g.matched++;g.matchedUnits+=m.cantidad;g.estimatedCost+=amount;if(age>30)g.old++;if(valid){g.complete++;g.completeUnits+=m.cantidad;g.comparableCost+=amount;g.revenue+=revenue;g.margin+=cents(revenue-amount);}}
  }
 }
 return {total,labs:[...byLab.values()],products:[...byProduct.values()]};
}
globalThis.PurchaseCosts={parse,asOf,barcode,matchSales,mesaName};
if(typeof document==='undefined')return;
const e=id=>document.getElementById(id),money=value=>value.toLocaleString('es-AR',{style:'currency',currency:'ARS'}),num=value=>value.toLocaleString('es-AR');
let data=null,offset=0,version=0,matchVersion=0,matchResult=null,matchOffset=0;const page=100;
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
 try{if(file.size>40*1024*1024)throw Error('El archivo supera el límite de 40 MB.');const parsed=parse(await file.text());if(v!==version)return;if(!parsed.products.size)throw Error('No hay compras válidas de MESA en 2026.');data=parsed;offset=0;e('costs-date').min=data.min;e('costs-date').max=data.max;e('costs-date').value=data.max;const q=data.quality;e('costs-quality').textContent=['Líneas válidas: '+num(q.valid),'Cantidad ≤ 0: '+num(q.nonPositive),'Cantidad inválida: '+num(q.invalidQuantity),'Importe no positivo o inválido: '+num(q.invalidAmount),'Código no válido: '+num(q.invalidCode),'Fuera de alcance: '+num(q.ignored),'Sin producto: '+num(q.empty)].join(' · ');e('costs-status').textContent='Compras de MESA: '+data.min+' a '+data.max+'. '+num(data.products.size)+' códigos válidos.';e('costs-data').hidden=false;setupMatch();render();}
 catch(err){if(v===version)e('costs-status').textContent=err.message;}
});
for(const id of ['costs-search','costs-date'])e(id).addEventListener('input',()=>{offset=0;render();});
e('costs-prev').addEventListener('click',()=>{offset=Math.max(0,offset-page);render();});e('costs-next').addEventListener('click',()=>{offset+=page;render();});e('costs-clear').addEventListener('click',reset);
const ratio=(a,b)=>b>0?(100*a/b).toLocaleString('es-AR',{maximumFractionDigits:1})+'%':'—';
const safeMoney=(v,show)=>show?money(v):'—';
function clearMatch(){matchVersion++;matchResult=null;matchOffset=0;e('cost-match-output').hidden=true;e('cost-match-status').textContent='';e('cost-match-summary').textContent='';e('cost-match-labs').replaceChildren();e('cost-match-products').replaceChildren();e('cost-match-run').disabled=false;}
function setupMatch(){
 clearMatch();e('cost-match-search').value='';e('cost-match-filter').value='all';const select=e('cost-match-account');select.replaceChildren(new Option('Elegir cuenta MESA',''));
 const candidates=accounts.filter(a=>mesaName(a.name));for(const a of candidates)select.add(new Option(a.name,a.id));if(candidates.length===1)select.value=candidates[0].id;
 e('cost-match-month').replaceChildren(new Option('2026 hasta fecha del archivo','all'));
 for(let n=1;n<=Number(data.max.slice(5,7));n++){const m='2026-'+String(n).padStart(2,'0');e('cost-match-month').add(new Option(m,m));}
 e('cost-match-month').value=data.max.slice(0,7);
 if(!candidates.length)e('cost-match-status').textContent='No se encontró una cuenta con MESA en su nombre. Verificá el nombre de la cuenta en Gestión.';
}
function addRow(target,values,start){const tr=document.createElement('tr');for(const [i,value] of values.entries()){const td=document.createElement('td');td.textContent=value;if(i>=start)td.className='num';tr.append(td);}target.append(tr);}
function values(g){return [num(g.units),num(g.matchedUnits),ratio(g.matchedUnits,g.units),num(g.complete),safeMoney(g.estimatedCost,g.matched>0),safeMoney(g.revenue,g.complete>0),safeMoney(g.comparableCost,g.complete>0),safeMoney(g.margin,g.complete>0),g.complete?ratio(g.margin,g.revenue):'—'];}
function renderMatch(){
 if(!matchResult)return;const t=matchResult.total;
 e('cost-match-summary').textContent=['Movimientos positivos: '+num(t.movements),'Unidades con costo: '+num(t.matchedUnits)+' de '+num(t.units)+' ('+ratio(t.matchedUnits,t.units)+')','Movimientos con costo: '+num(t.matched)+' de '+num(t.movements)+' ('+ratio(t.matched,t.movements)+')','Sin código válido: '+num(t.unknownCode),'Código no comprado: '+num(t.unknownProduct),'Sin compra en o antes de la fecha: '+num(t.noPrior),'Costo con más de 30 días: '+num(t.old),'Movimientos no positivos excluidos: '+num(t.excluded),'Con datos completos para margen: '+num(t.complete)+' de '+num(t.matched),'Margen estimado sobre operaciones completas: '+safeMoney(t.margin,t.complete>0)+' ('+ratio(t.margin,t.revenue)+')'].join(' · ');
 e('cost-match-labs').replaceChildren();for(const g of [...matchResult.labs].sort((a,b)=>b.units-a.units))addRow(e('cost-match-labs'),[g.name,...values(g)],1);
 const q=e('cost-match-search').value.trim().toLowerCase(),mode=e('cost-match-filter').value;
 const rows=matchResult.products.filter(g=>(!q||[g.name,g.lab,g.code].some(v=>v.toLowerCase().includes(q)))&&(mode==='all'||mode==='missing'&&g.matched<g.movements||mode==='loss'&&g.complete>0&&g.margin<0)).sort((a,b)=>mode==='loss'?a.margin-b.margin:b.units-a.units);
 matchOffset=Math.min(matchOffset,Math.max(0,Math.floor((rows.length-1)/page)*page));
 e('cost-match-products').replaceChildren();for(const g of rows.slice(matchOffset,matchOffset+page))addRow(e('cost-match-products'),[g.code,g.name,g.lab,...values(g)],3);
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
  matchResult=matchSales(source,reports,{accountId,from,to});
  e('cost-match-status').textContent='Período analizado: '+from+' → '+to+'. '+num(reports.length)+' historiales laboratorio/mes.'+(missing.length?' Sin historial: '+missing.join(', ')+'.':'')+' Solo ventas registradas en Avanter; la presencia de datos no certifica que el historial sea completo.';
  e('cost-match-output').hidden=false;renderMatch();
 }catch(err){if(token===matchVersion)e('cost-match-status').textContent='No se completó el cruce: '+err.message;}
 finally{if(token===matchVersion)e('cost-match-run').disabled=false;}
}
for(const id of ['cost-match-account','cost-match-month'])e(id).addEventListener('change',clearMatch);
for(const id of ['cost-match-search','cost-match-filter'])e(id).addEventListener('input',()=>{matchOffset=0;renderMatch();});
e('cost-match-prev').addEventListener('click',()=>{matchOffset=Math.max(0,matchOffset-page);renderMatch();});e('cost-match-next').addEventListener('click',()=>{matchOffset+=page;renderMatch();});e('cost-match-run').addEventListener('click',runMatch);
window.PurchaseCostsUI={reset};
})();
