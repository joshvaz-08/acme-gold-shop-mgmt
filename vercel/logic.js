// ONE shared logic file. Canonical copy lives in shared/; scripts/sync.sh copies it to api/, web/ and vercel/
// and writes acl.json + seed.json for the Python and Go APIs. A test fails if any copy drifts.
// Used by: Node API, browser UI (Docker web), no-database demo (vercel/). Python and Go re-implement
// bill/exchange/merge/check and are held to the same HTTP tests (tests/api.test.js, BACKEND=node|python|go).
// Money is integer paise, weights keep 3 decimals (milligram), rounding is half-up.
(function(x){
const A=['owner','manager'],B=[...A,'billing'],C=[...A,'stock'];
// RBAC design: ONE table, module -> roles. The server enforces it, the menu only reflects it.
x.ROLES=['owner','manager','billing','stock'];
x.ACL={purchase:A,barcode:C,karagir:A,orders:B,sales:B,inventory:C,diamonds:C,exchange:B,delivery:B,warranty:B,ledger:A,sms:B,templates:A,rates:A,audit:A,reports:A};
x.READONLY=['sales','audit'];            // sales are voided, audit is append-only
x.FLOW={orders:['Placed','In progress','Ready','Delivered'],delivery:['Ready','Shipped','Delivered'],warranty:['Active','Claimed','Repairing','Returned'],karagir:['Issued','Received'],barcode:['New','Tagged']};
x.FROZEN={inventory:['Sold'],orders:['Delivered'],delivery:['Delivered'],warranty:['Returned'],karagir:['Received'],sales:['Void']};
x.UNIQUE={inventory:'Tag',orders:'Order',purchase:'Ref',diamonds:'Stone id'};x.READERS={inventory:['billing']};
x.guardEdit=(m,o,b)=>{if(m==='sms')return'Sent messages cannot be edited';if((x.FROZEN[m]||[]).includes(o.Status))return'This record is '+o.Status+' and locked';const u=x.UNIQUE[m];if(u&&b[u]!==undefined&&String(b[u])!==String(o[u]))return u+' cannot be changed';if(m==='inventory'&&b.Status!==undefined&&b.Status!==o.Status)return'Stock status changes only by billing';const f=x.FLOW[m];if(f&&b.Status!==undefined&&b.Status!==o.Status){const i=f.indexOf(o.Status),j=f.indexOf(b.Status);if(j<0)return'Unknown status '+b.Status;if(j<i)return'Status cannot go backwards';if(j>i+1)return'Do not skip a workflow step';}return null};
x.guardDelete=(m,o)=>{if(m==='rates')return'Rates keep their history. Add a new rate instead';if((x.FROZEN[m]||[]).includes(o.Status))return'This record is '+o.Status+' and locked';return null};
x.MENU=['purchase','barcode','karagir','orders','sales','inventory','ledger','reports','diamonds','exchange','delivery','warranty','sms','templates','rates','audit'];
x.PURITIES=['24K','22K','18K','Silver'];
const p=v=>Math.round((+v||0)*100);
const r=v=>(v<0?'-':'')+Math.floor(Math.abs(v)/100)+'.'+String(Math.abs(v)%100).padStart(2,'0');
x.money=r;
// ---- mail merge: {{Field}} placeholders, unknown fields become empty ----
x.merge=(t,d)=>String(t).replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(_,k)=>d[k]==null?'':String(d[k]));
x.TPL={
 'Order Receipt':'{{Shop}}\nTel {{Phone}}\nORDER RECEIPT {{Order}}\nCustomer: {{Customer}}\nItem: {{Item}}\nAdvance paid Rs {{Advance ₹}}\nDue date: {{Due date}}\nStatus: {{Status}}\n----------------------------\nAdvance is adjusted against the final bill.',
 Receipt:'{{Shop}}\nTel {{Phone}}\nTAX INVOICE {{Invoice}}   {{Date}}\nCustomer: {{Customer}}\n----------------------------\n{{Item}} ({{Tag}})\nNet {{Net g}} g @ Rs {{Rate ₹}}/g + making Rs {{Making ₹}}\nTaxable   Rs {{Taxable}}\nCGST Rs {{CGST}}  SGST Rs {{SGST}}  IGST Rs {{IGST}}\nTotal     Rs {{Total}}\nOld gold  Rs {{Old gold}} (fine {{Fine g}} g)\nTo pay    Rs {{To pay}}\nPaid by   {{Payment}}\n----------------------------\nThank you. Please visit again.',
 'SMS Bill':'Thank you {{Customer}}. Bill {{Invoice}} for Rs {{Total}}. {{Shop}} {{Phone}}',
 'SMS Ready':'Your order {{Order}} is ready for pickup. {{Shop}} {{Phone}}'};
// ---- validation + normalising per module; returns an error text or null (duplicate-tag check is done by the caller) ----
x.check=(m,d)=>{
 if(m==='inventory'){if(!d.Tag||!(+d['Net g']>0&&+d['Making ₹']>=0&&x.PURITIES.includes(d.Purity)))return'Check weight, making charge and purity';
  d['Net g']=(+d['Net g']).toFixed(3);d['Making ₹']=(+d['Making ₹']).toFixed(2)}
 if(m==='rates'){if(!x.PURITIES.includes(d.Purity)||!(+d['Rate ₹']>0))return'Check purity and rate';d.Updated=new Date().toISOString().slice(0,16).replace('T',' ')}
 if(m==='diamonds'&&!(+d.Carat>0))return'Check carat weight';
 if(m==='purchase'&&!(+d['Weight g']>0))return'Check purchase weight';
 if(m==='templates'&&!(d.Name&&d.Body))return'Template needs a name and text';
 if(m==='sms'&&!(d.To&&d.Message))return'SMS needs a number and a text';
 return null};
// ---- old gold exchange: fine weight after purity and melting loss, valued at the 24K rate ----
x.exchange=(g,pur,loss,rate24)=>{g=+g;pur=+pur;loss=+(loss||0);
 if(!(g>0&&pur>0&&pur<=100&&loss>=0&&loss<100))throw Error('Check old gold weight, purity and melting loss');
 const mg=Math.round(g*1000*pur/100*(1-loss/100));return{fine:(mg/1000).toFixed(3),paise:Math.round(mg/1000*rate24*100)}};
// ---- POS bill: split payments, CGST+SGST or IGST, old gold (typed value or weighed exchange) ----
x.bill=(item,rate,q,r24)=>{const t=p(item['Net g']*rate+ +item['Making ₹']),inter=q.supply==='Other state',half=inter?0:Math.round(t*.015),ig=inter?Math.round(t*.03):0,total=t+2*half+ig;
 let old=p(q.old),ex={};
 if(+q.oldGross>0){const e=x.exchange(q.oldGross,q.oldPurity,q.oldLoss,r24);old=e.paise;ex={'Old gold g':(+q.oldGross).toFixed(3),'Old purity %':String(+q.oldPurity),'Melting loss %':String(+(q.oldLoss||0)),'Fine g':e.fine}}
 if(old<0||old>total)throw Error('Old gold value must be between 0 and the bill total');
 const due=total-old,parts=['Cash','UPI','Card','Bank'].map(k=>[k,p(q[k])]).filter(a=>a[1]);
 if(parts.some(a=>a[1]<0))throw Error('Payments cannot be negative');
 if(!parts.length)parts.push(['Cash',due]);
 if(parts.reduce((s,a)=>s+a[1],0)!==due)throw Error('Payments must add up to '+r(due));
 return{Invoice:'INV-'+Date.now(),Date:new Date().toISOString().slice(0,10),Customer:q.customer,Item:item.Item,Tag:item.Tag,Type:item.Tag==='LOOSE'?'Manual':'Barcode','Net g':String(item['Net g']),'Rate ₹':String(+rate),'Making ₹':String(+item['Making ₹']),Taxable:r(t),CGST:r(half),SGST:r(half),IGST:r(ig),Total:r(total),'Old gold':r(old),'Fine g':'0.000',...ex,'To pay':r(due),Payment:parts.map(a=>a[0]+' '+r(a[1])).join(' + ')}};
x.sms=(to,text)=>({To:to,Message:text,Status:'Simulated'});
// ---- GST summaries for an accountant (NOT the GST portal schema) ----
x.GK=['Taxable','CGST','SGST','IGST','Total'];
x.gstTotals=(rows,mo)=>{const f=rows.filter(d=>(d.Date||'').startsWith(mo));return{rows:f,tot:Object.fromEntries(x.GK.map(k=>[k,f.reduce((a,d)=>a+(+d[k]||0),0).toFixed(2)]))}};
x.gstr1=(rows,mo)=>{const C=['Invoice','Date','Customer',...x.GK],cell=v=>{v=String(v==null?'':v);return'"'+(/^[=+\-@]/.test(v)?"'":'')+v.replace(/"/g,'""')+'"'};
 return[C,...x.gstTotals(rows,mo).rows.map(d=>C.map(k=>d[k]))].map(a=>a.map(cell).join(',')).join('\n')};
x.gstr3b=(rows,mo)=>JSON.stringify({period:mo,outwardSupplies:x.gstTotals(rows,mo).tot,note:'Summary for your accountant, not the GST portal format'},null,2);
// ---- synthetic seed (dates written as @today or @today-N, resolved when loaded) ----
x.seed=()=>{const o=[],add=(m,h,rows)=>rows.forEach(v=>o.push([m,Object.fromEntries(h.split(',').map((k,i)=>[k,v.split(',')[i]]))]));
 add('rates','Purity,Rate ₹',['24K,7600','22K,6970','18K,5700','Silver,95']);
 const items=['Gold ring,22K,4.250,2400','Silver chain,Silver,50.000,600','Gold bangle,22K,16.500,6200','Diamond pendant,18K,3.100,1800','Gold necklace,22K,32.750,11500','Gold coin,24K,8.000,300'];
 for(let i=0;i<24;i++){const t=`AJ-${String(124+i).padStart(5,'0')}`;add('inventory','Tag,Item,Purity,Net g,Making ₹,Status',[`${t},${items[i%6]},In stock`]);add('barcode','Tag,Item,Status',[`${t},${items[i%6].split(',')[0]},${i%5===4?'New':'Tagged'}`])}
 const R={'24K':7600,'22K':6970,'18K':5700,Silver:95};
 ['Meena','Arun','Kavya','Ravi','Fatima','John'].forEach((n,i)=>{const it=items[i].split(','),loose=i>=4;
  o.push(['sales',{...x.bill({Item:it[0],Tag:loose?'LOOSE':'OLD-'+i,'Net g':it[2],'Making ₹':it[3]},R[it[1]],{customer:n,supply:i%3?'':'Other state'},7600),Invoice:'INV-100'+i,Date:'@today-'+i*9}])});
 add('diamonds','Stone id,Tag,Carat,Cut,Colour,Clarity,Pieces,Certificate,Status',['D-01,AJ-00127,0.500,Excellent,E,VS1,1,DEMO-001,Recorded','D-02,AJ-00133,0.250,Very good,G,SI1,6,DEMO-002,Recorded','D-03,Loose,1.010,Excellent,F,VVS2,1,DEMO-003,Recorded']);
 add('purchase','Ref,Item,Weight g,Wastage %,Status',['P-1045,Gold 22K,285.400,2.75,Recorded','P-1044,Silver,620.000,1.50,Recorded','P-1043,Gold 18K,196.200,3.10,Recorded','P-1042,Gold 22K,148.900,2.60,Recorded']);
 add('karagir','Karagir,Issued g,Received g,Due date,Status',['Ramesh,100.000,72.500,2026-12-20,Issued','Sanjay,60.000,60.000,2026-12-05,Received','Imran,45.000,28.000,2026-12-28,Issued']);
 add('orders','Order,Customer,Item,Advance ₹,Due date,Status',['ORD-1058,Meena,Gold ring,25000,2026-12-24,In progress','ORD-1057,Arun,Necklace 22K,5000,2026-12-15,Ready','ORD-1056,Kavya,Bangles 22K,12000,2026-12-20,In progress','ORD-1055,Ravi,Pendant 18K,3000,2026-12-30,Placed']);
 add('delivery','Order,Customer,Courier,Tracking no,Status',['ORD-1050,Kavya,Store pickup,-,Ready','ORD-1049,John,Blue Dart,BD123456,Shipped']);
 add('warranty','Invoice,Customer,Item,Valid till,Status',['INV-1000,Meena,Gold ring,2027-12-10,Active','INV-1003,Ravi,Diamond pendant,2027-11-02,Active']);
 add('ledger','Party,Type,Amount ₹,Metal g,Status',['Suresh Bullion,Supplier,125000,12.500,Credit','Meena,Customer,32983.18,0.000,Credit','Mehta Gold,Supplier,48000,5.200,Debit']);
 add('exchange','Invoice,Customer,Gross g,Purity %,Loss %,Fine g,Status',['INV-1001,Arun,3.000,91.6,2,2.693,Received']);
 add('sms','To,Message,Status',['Arun,Your order ORD-1057 is ready for pickup.,Simulated']);
 Object.entries(x.TPL).forEach(([Name,Body])=>o.push(['templates',{Name,Body}]));
 return o};
})(typeof module==='object'?module.exports:(window.L={}));
