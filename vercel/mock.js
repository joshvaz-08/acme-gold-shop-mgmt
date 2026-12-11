// No-database demo: answers /api/* in the browser with the same rules as the real APIs (shared/logic.js). Data resets on reload.
(()=>{let id=0,user;const day=v=>{const m=/^@today(?:-(\d+))?$/.exec(v);return m?new Date(Date.now()-86400000*(+m[1]||0)).toISOString().slice(0,10):v},
db=L.seed().map(([module,data])=>({id:++id,module,data:data.Date?{...data,Date:day(data.Date)}:data})),audit=[];
const add=(module,data)=>db.push({id:++id,module,data}),list=m=>db.filter(r=>r.module===m).reverse();
const tpl=n=>{const r=list('templates').find(r=>r.data.Name===n);return r?r.data.Body:L.TPL[n]},rate=p=>{const r=list('rates').find(r=>r.data.Purity===p);return r&&r.data['Rate ₹']};
const brand=()=>({Shop:BRAND.name,Phone:BRAND.phone}),log=a=>audit.unshift({id:audit.length+1,data:{When:new Date().toISOString().slice(0,19).replace('T',' '),User:user,Action:a}});
window.fetch=async(url,o={})=>{const[,,a,m,rid]=url.split('/'),b=o.body?JSON.parse(o.body):{},out=(d,s=200)=>new Response(JSON.stringify(d),{status:s}),meth=o.method||'GET';
 if(a==='brand')return out(BRAND);
 if(a==='login'){if(!L.ROLES.includes(b.user)||b.password!=='Acme@123')return out({error:'Wrong user or password'},401);user=b.user;return out({token:'demo',user,modules:Object.keys(L.ACL).filter(k=>L.ACL[k].includes(user))})}
 if(a==='rates')return out(list('rates').reverse().map(r=>r.data));
 const mod=a==='bill'||a==='receipt'?'sales':a==='exchange'?'exchange':m;const readOnlyStock=mod==='inventory'&&user==='billing'&&meth==='GET';if(!L.ACL[mod]?.includes(user)&&!readOnlyStock)return out({error:'Not allowed'},403);
 if(a==='exchange'){try{const r24=rate('24K'),e=L.exchange(b.gross,b.purity,b.loss,r24);return out({fine:e.fine,value:L.money(e.paise),rate24:r24})}catch(e){return out({error:e.message},400)}}
 if(a==='receipt'){const s=list('sales').find(r=>r.data.Invoice===m);return s?out({text:L.merge(tpl('Receipt'),{...s.data,...brand()})}):out({error:'Invoice not found'},404)}
 if(a==='bill'){if(!String(b.customer||'').trim())return out({error:'Customer name needed'},400);let item,inv;
  if(b.loose){item={Item:b.loose.Item||'Loose item',Tag:'LOOSE',Purity:b.loose.Purity,'Net g':b.loose['Net g'],'Making ₹':b.loose['Making ₹']};if(!(+item['Net g']>0&&+item['Making ₹']>=0&&L.PURITIES.includes(item.Purity)))return out({error:'Check weight, making charge and purity'},400)}
  else{inv=list('inventory').find(r=>r.data.Tag===b.tag&&r.data.Status==='In stock');if(!inv)return out({error:'Tag not in stock'},404);item=inv.data}
  const rt=rate(item.Purity),r24=rate('24K');if(!rt||!r24)return out({error:'Set the daily rate first'},400);
  try{const bill=L.bill(item,rt,b,r24);add('sms',L.sms(b.customer,L.merge(tpl('SMS Bill'),{...bill,...brand()})));add('sales',bill);
   if(+b.oldGross>0)add('exchange',{Invoice:bill.Invoice,Customer:b.customer,'Gross g':bill['Old gold g'],'Purity %':bill['Old purity %'],'Loss %':bill['Melting loss %'],'Fine g':bill['Fine g'],Status:'Received'});
   if(inv)inv.data.Status='Sold';log('bill '+bill.Invoice);return out(bill)}catch(e){return out({error:e.message},400)}}
 if(meth==='GET')return out(m==='audit'?audit.slice(0,200):list(m).slice(0,200));
 if(L.READONLY.includes(m)&&!(m==='sales'&&meth==='PUT'))return out({error:'Bills and logs cannot be edited'},403);
 if(meth==='DELETE'){if(['sales','audit','sms'].includes(m))return out({error:'Bills, logs and sent messages are retained'},403);const ix=db.findIndex(r=>r.id==rid&&r.module===m);if(ix<0)return out({error:'Record not found'},404);const old=db[ix].data,e=L.guardDelete(m,old);if(e)return out({error:e},409);if(m==='inventory'&&list('diamonds').some(r=>r.data.Tag===old.Tag))return out({error:'Delete linked diamond records first'},409);if(m==='inventory'){for(let j=db.length-1;j>=0;j--)if(db[j].module==='barcode'&&db[j].data.Tag===old.Tag)db.splice(j,1)}if(m==='barcode'&&list('inventory').some(r=>r.data.Tag===old.Tag))return out({error:'Delete the stock item to remove its tag'},409);db.splice(ix,1);log('delete '+m+' '+rid);return out({ok:true})}
 if(meth==='PUT'){const r=db.find(r=>r.id==rid&&r.module===m);if(!r)return out({error:'Record not found'},404);if(m==='sales'){if(b.Status!=='Void')return out({error:'Bills can only be voided'},403);if(!['owner','manager'].includes(user))return out({error:'Only owner or manager can void a bill'},403);r.data.Status='Void';const inv=list('inventory').find(x=>x.data.Tag===r.data.Tag);if(inv)inv.data.Status='In stock';log('void '+rid);return out({ok:true})}const ge=L.guardEdit(m,r.data,b);if(ge)return out({error:ge},409);Object.assign(r.data,b);if(m==='orders'&&b.Status==='Ready')add('sms',L.sms(r.data.Customer,L.merge(tpl('SMS Ready'),{...r.data,...brand()})));log('edit '+m+' '+rid)}
 else{const e=L.check(m,b);if(e)return out({error:e},400);const uk=L.UNIQUE[m];if(uk&&list(m).some(r=>String(r.data[uk])===String(b[uk])))return out({error:uk+' already used'},400);
  if(m==='inventory'){if(list(m).some(r=>r.data.Tag===b.Tag))return out({error:'Tag already used'},400);add('barcode',{Tag:b.Tag,Item:b.Item,Status:'New'})}add(m,b);log('add '+m)}
 return out({ok:true})}})();
