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
globalThis.PurchaseCosts={parse,asOf,barcode};
if(typeof document==='undefined')return;
const e=id=>document.getElementById(id),money=value=>value.toLocaleString('es-AR',{style:'currency',currency:'ARS'}),num=value=>value.toLocaleString('es-AR');
let data=null,offset=0,version=0;const page=100;
function render(){
 const tbody=e('costs-rows');tbody.replaceChildren();if(!data)return;
 const q=e('costs-search').value.trim().toLocaleLowerCase('es-AR'),cutoff=e('costs-date').value;
 const results=[];for(const p of data.products.values()){if(q&&![p.displayCode,p.code,p.name,p.lab].some(x=>x.toLocaleLowerCase('es-AR').includes(q)))continue;const c=asOf(p,cutoff);if(c)results.push({...p,...c});}results.sort((a,b)=>a.name.localeCompare(b.name,'es'));
 offset=Math.min(offset,Math.max(0,Math.floor((results.length-1)/page)*page));
 for(const r of results.slice(offset,offset+page)){const tr=document.createElement('tr');for(const [i,v] of [r.displayCode,r.name,r.lab,r.date,num(r.units),money(r.net),money(r.gross),money(r.weightedGross)].entries()){const td=document.createElement('td');td.textContent=v;if(i>=4)td.className='num';tr.append(td);}tbody.append(tr);}
 e('costs-count').textContent=results.length?num(offset+1)+'–'+num(Math.min(offset+page,results.length))+' de '+num(results.length)+' productos':'No hay costos válidos para estos filtros.';
 e('costs-prev').disabled=offset===0;e('costs-next').disabled=offset+page>=results.length;
}
function reset(){version++;data=null;offset=0;e('costs-file').value='';e('costs-search').value='';e('costs-date').value='';e('costs-data').hidden=true;e('costs-status').textContent='';e('costs-rows').replaceChildren();e('costs-quality').textContent='';e('costs-count').textContent='';}
e('costs-file').addEventListener('change',async()=>{
 const file=e('costs-file').files[0];if(!file)return;const v=++version;data=null;e('costs-data').hidden=true;e('costs-rows').replaceChildren();e('costs-status').textContent='Leyendo archivo en este navegador…';
 try{if(file.size>40*1024*1024)throw Error('El archivo supera el límite de 40 MB.');const parsed=parse(await file.text());if(v!==version)return;if(!parsed.products.size)throw Error('No hay compras válidas de MESA en 2026.');data=parsed;offset=0;e('costs-date').min=data.min;e('costs-date').max=data.max;e('costs-date').value=data.max;const q=data.quality;e('costs-quality').textContent=['Líneas válidas: '+num(q.valid),'Cantidad ≤ 0: '+num(q.nonPositive),'Cantidad inválida: '+num(q.invalidQuantity),'Importe no positivo o inválido: '+num(q.invalidAmount),'Código no válido: '+num(q.invalidCode),'Fuera de alcance: '+num(q.ignored),'Sin producto: '+num(q.empty)].join(' · ');e('costs-status').textContent='Compras de MESA: '+data.min+' a '+data.max+'. '+num(data.products.size)+' códigos válidos.';e('costs-data').hidden=false;render();}
 catch(err){if(v===version)e('costs-status').textContent=err.message;}
});
for(const id of ['costs-search','costs-date'])e(id).addEventListener('input',()=>{offset=0;render();});
e('costs-prev').addEventListener('click',()=>{offset=Math.max(0,offset-page);render();});e('costs-next').addEventListener('click',()=>{offset+=page;render();});e('costs-clear').addEventListener('click',reset);
window.PurchaseCostsUI={reset};
})();
