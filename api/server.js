// Node API. Same HTTP contract as api-python/ and api-go/ (see README "API contract").
const express=require('express'),jwt=require('jsonwebtoken'),{Pool}=require('pg'),fs=require('fs'),path=require('path');
const E=process.env,L=require('./logic'),ACL=L.ACL;
const db=new Pool({host:E.DB_HOST||'127.0.0.1',port:+(E.DB_PORT||5433),user:'postgres',password:E.DB_PASSWORD,max:8});
const app=express();app.use(express.json());
const bad=(s,m)=>s.status(400).json({error:m});
const wrap=f=>(q,s)=>f(q,s).catch(e=>{console.error(e);bad(s,'Could not save. Check the values.')});
const auth=(q,s,n)=>{try{q.user=jwt.verify((q.headers.authorization||'').slice(7),E.JWT_SECRET,{algorithms:['HS256']});n()}catch{s.status(401).json({error:'Sign in again'})}};
const can=(q,s,m)=>ACL[m]?.includes(q.user.role)||(L.READERS[m]||[]).includes(q.user.role)||(s.status(403).json({error:'Not allowed'}),false);
const log=(c,u,a,d)=>c.query('insert into audit(who,action,detail) values($1,$2,$3)',[u,a,d]);
const day=v=>{const m=/^@today(?:-(\d+))?$/.exec(v);return m?new Date(Date.now()-86400000*(+m[1]||0)).toISOString().slice(0,10):v};
const tpl=async(c,name)=>{const r=(await c.query("select data->>'Body' b from records where module='templates' and data->>'Name'=$1 order by id desc limit 1",[name])).rows[0];return r?r.b:L.TPL[name]};
const rate=async(c,pur)=>{const r=(await c.query("select data->>'Rate ₹' r from records where module='rates' and data->>'Purity'=$1 order by id desc limit 1",[pur])).rows[0];return r&&r.r};
const brand={Shop:E.BRAND,Phone:E.PHONE};

app.get('/api/health',wrap(async(q,s)=>{await db.query('select 1');s.json({ok:true})}));
app.get('/api/brand',(q,s)=>s.json({name:E.BRAND,phone:E.PHONE,theme:E.THEME}));
app.post('/api/login',(q,s)=>{const{user,password}=q.body||{};
 if(!L.ROLES.includes(user)||password!==E.DEMO_PASSWORD)return s.status(401).json({error:'Wrong user or password'});
 s.json({token:jwt.sign({user,role:user},E.JWT_SECRET,{expiresIn:'8h'}),user,modules:Object.keys(ACL).filter(m=>ACL[m].includes(user))})});
// full timestamped rate history, oldest first; the UI shows the latest per purity
app.get('/api/rates',auth,wrap(async(q,s)=>s.json((await db.query("select data from records where module='rates' order by id")).rows.map(r=>r.data))));
app.get('/api/m/:m',auth,wrap(async(q,s)=>{const m=q.params.m;if(!can(q,s,m))return;
 if(m==='audit')return s.json((await db.query('select id,at,who,action from audit order by id desc limit 200')).rows.map(r=>({id:r.id,data:{When:r.at.toISOString().slice(0,19).replace('T',' '),User:r.who,Action:r.action}})));
 s.json((await db.query('select id,data from records where module=$1 order by id desc limit 200',[m])).rows)}));
app.post('/api/m/:m',auth,wrap(async(q,s)=>{const m=q.params.m;if(L.READONLY.includes(m)||!can(q,s,m))return s.headersSent||s.status(403).json({error:'Not allowed here'});
 const d=q.body||{},e=L.check(m,d);if(e)return bad(s,e);const uk=L.UNIQUE[m];if(uk&&(await db.query('select 1 from records where module=$1 and data->>$2=$3',[m,uk,String(d[uk])])).rowCount)return bad(s,uk+' already used');
 if(m==='inventory'){if((await db.query("select 1 from records where module='inventory' and data->>'Tag'=$1",[d.Tag])).rowCount)return bad(s,'Tag already used');
  await db.query("insert into records(module,data) values('barcode',$1)",[{Tag:d.Tag,Item:d.Item,Status:'New'}])}
 await db.query('insert into records(module,data) values($1,$2)',[m,d]);await log(db,q.user.user,'add '+m,d);s.json({ok:true})}));
app.put('/api/m/:m/:id',auth,wrap(async(q,s)=>{const{m,id}=q.params,b=q.body||{};if(!can(q,s,m))return;if(m==='audit'||m==='sms')return s.status(403).json({error:'This record is read-only'});
 const row=(await db.query('select data from records where id=$1 and module=$2',[+id,m])).rows[0];if(!row)return s.status(404).json({error:'Record not found'});
 if(m==='sales'){if(b.Status!=='Void'||Object.keys(b).length!==1)return s.status(403).json({error:'Bills cannot be edited, only voided'});if(!['owner','manager'].includes(q.user.role))return s.status(403).json({error:'Only owner or manager can void a bill'});if(row.data.Status==='Void')return s.status(409).json({error:'Bill is already void'});await db.query('update records set data=data||$1 where id=$2',[{Status:'Void'},+id]);if(row.data.Tag!=='LOOSE')await db.query("update records set data=data||$1 where module='inventory' and data->>'Tag'=$2 and data->>'Status'='Sold'",[{Status:'In stock'},row.data.Tag]);await log(db,q.user.user,'void '+row.data.Invoice,b);return s.json({ok:true})}
 const ge=L.guardEdit(m,row.data,b);if(ge)return s.status(409).json({error:ge});const d={...row.data,...b},e=L.check(m,d);if(e)return bad(s,e);await db.query('update records set data=$1 where id=$2 and module=$3',[d,+id,m]);
 if(m==='orders'&&b.Status==='Ready'&&row.data.Status!=='Ready')await db.query("insert into records(module,data) values('sms',$1)",[L.sms(d.Customer,L.merge(await tpl(db,'SMS Ready'),{...d,...brand}))]);await log(db,q.user.user,'edit '+m+' '+id,b);s.json({ok:true})}));
app.delete('/api/m/:m/:id',auth,wrap(async(q,s)=>{const{m,id}=q.params;if(!can(q,s,m))return;if(['sales','audit','sms'].includes(m))return s.status(403).json({error:'Bills must be voided; logs and sent messages are retained'});const row=(await db.query('select data from records where id=$1 and module=$2',[+id,m])).rows[0];if(!row)return s.status(404).json({error:'Record not found'});const e=L.guardDelete(m,row.data);if(e)return s.status(409).json({error:e});if(m==='inventory'){const d=(await db.query("select 1 from records where module='diamonds' and data->>'Tag'=$1",[row.data.Tag])).rowCount;if(d)return s.status(409).json({error:'Delete linked diamond records first'});await db.query("delete from records where module='barcode' and data->>'Tag'=$1",[row.data.Tag])}if(m==='barcode'&&(await db.query("select 1 from records where module='inventory' and data->>'Tag'=$1",[row.data.Tag])).rowCount)return s.status(409).json({error:'Delete the stock item to remove its tag'});await db.query('delete from records where id=$1 and module=$2',[+id,m]);await log(db,q.user.user,'delete '+m+' '+id,row.data);s.json({ok:true})}));
app.post('/api/exchange/quote',auth,wrap(async(q,s)=>{if(!can(q,s,'exchange'))return;const b=q.body||{};
 try{const r24=await rate(db,'24K'),e=L.exchange(b.gross,b.purity,b.loss,r24);s.json({fine:e.fine,value:L.money(e.paise),rate24:r24})}catch(x){bad(s,x.message)}}));
app.post('/api/bill',auth,wrap(async(q,s)=>{if(!can(q,s,'sales'))return;const c=await db.connect(),b=q.body||{};
 try{await c.query('begin');const{tag,customer,loose}=b;let item,inv;
  if(!customer||!String(customer).trim()){await c.query('rollback');return bad(s,'Customer name needed')}
  if(loose){const n={Item:loose.Item||'Loose item',Tag:'LOOSE',Purity:loose.Purity,'Net g':loose['Net g'],'Making ₹':loose['Making ₹']};
   if(!(+n['Net g']>0&&+n['Making ₹']>=0&&L.PURITIES.includes(n.Purity))){await c.query('rollback');return bad(s,'Check weight, making charge and purity')}item={data:n}}
  else{inv=(await c.query("select id,data from records where module='inventory' and data->>'Tag'=$1 and data->>'Status'='In stock' for update",[tag])).rows[0];
   if(!inv){await c.query('rollback');return s.status(404).json({error:'Tag not in stock'})}item=inv}
  const rt=await rate(c,item.data.Purity),r24=await rate(c,'24K');let bill;
  if(!rt||!r24){await c.query('rollback');return bad(s,'Set the daily rate first')}
  try{bill=L.bill(item.data,rt,b,r24)}catch(e){await c.query('rollback');return bad(s,e.message)}
  const add=(m,d)=>c.query('insert into records(module,data) values($1,$2)',[m,d]);
  await add('sms',L.sms(customer,L.merge(await tpl(c,'SMS Bill'),{...bill,...brand})));
  await add('sales',bill);
  if(+b.oldGross>0)await add('exchange',{Invoice:bill.Invoice,Customer:customer,'Gross g':bill['Old gold g'],'Purity %':bill['Old purity %'],'Loss %':bill['Melting loss %'],'Fine g':bill['Fine g'],Status:'Received'});
  if(inv)await c.query(`update records set data=data||'{"Status":"Sold"}' where id=$1`,[inv.id]);
  await log(c,q.user.user,'bill '+bill.Invoice,bill);await c.query('commit');s.json(bill)}catch(e){await c.query('rollback');throw e}finally{c.release()}}));
// mail-merged receipt text for an invoice (template "Receipt" is editable under Templates)
app.get('/api/receipt/:inv',auth,wrap(async(q,s)=>{if(!can(q,s,'sales'))return;
 const b=(await db.query("select data from records where module='sales' and data->>'Invoice'=$1",[q.params.inv])).rows[0];
 if(!b)return s.status(404).json({error:'Invoice not found'});s.json({text:L.merge(await tpl(db,'Receipt'),{...b.data,...brand})})}));
app.use((e,q,s,n)=>bad(s,'Bad request'));
async function init(){await db.query(fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8'));
 if((await db.query('select 1 from records limit 1')).rowCount)return;
 for(const[m,d]of JSON.parse(fs.readFileSync(path.join(__dirname,'seed.json'),'utf8'))){if(d.Date)d.Date=day(d.Date);await db.query('insert into records(module,data) values($1,$2)',[m,d])}}
init().then(()=>app.listen(+(E.PORT||4000),'127.0.0.1')).catch(e=>{console.error(e);process.exit(1)});
for(const sg of ['SIGINT','SIGTERM'])process.on(sg,()=>process.exit(0)); // clean shutdown for docker stop
