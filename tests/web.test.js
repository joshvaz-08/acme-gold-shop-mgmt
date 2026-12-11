const test=require('node:test'),assert=require('node:assert/strict'),{afterEach}=require('node:test'),{boot,until,type}=require('./helpers');
const L=require('../shared/logic'),fs=require('fs');
// jsdom windows keep timers/event-loop handles alive after TAP reports a test as passed.
// Track every window and close it after each test so the runner can emit its TAP summary and exit.
const activeWindows=[];
afterEach(()=>{for(const w of activeWindows.splice(0)){try{w.close()}catch{}}});
// drive the real UI against the in-browser mock (standalone build) -> covers app.js, mock.js and logic.js
async function ui(){const o=await boot('vercel',()=>{}, '');const{w}=o;activeWindows.push(w);
 const pre=['logic.js'];const path=require('path'),vm=require('vm'),ctx=o.dom.getInternalVMContext();
 const run=f=>new vm.Script(fs.readFileSync(path.join(__dirname,'../vercel',f),'utf8'),{filename:path.join(__dirname,'../vercel',f)}).runInContext(ctx);
 run('logic.js');w.eval("var BRAND={name:\"Acme Jeweller's\",phone:'+91 12345 67890',theme:'purple'}");run('mock.js');run('app.js');return w}
const $=(w,s)=>w.document.querySelector(s),$$=(w,s)=>[...w.document.querySelectorAll(s)];
const submit=(w,f)=>f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
const nav=async(w,name)=>{$$(w,'aside button').find(b=>b.textContent.toLowerCase()===name).click();await until(w,()=>$(w,'h1')&&!/Brilliance/.test($(w,'h1').textContent))};
const signin=async(w,u,p='Acme@123')=>{await until(w,()=>$(w,'input[name=user]'));type(w,$(w,'input[name=user]'),u);type(w,$(w,'input[name=password]'),p);submit(w,$(w,'form'))};
test('login: wrong password toast, owner sees dashboard, themes + brand',async()=>{const w=await ui();await signin(w,'owner','bad');await until(w,()=>w.document.querySelector('.toast'));assert.match(w.document.querySelector('.toast').textContent,/Wrong/);
 assert.match(w.document.body.textContent,/Acme Jeweller's/);await signin(w,'owner');await until(w,()=>/Brilliance/.test(w.document.body.textContent));
 assert.match(w.document.body.textContent,/\+91 12345 67890/);assert.equal(w.document.documentElement.style.getPropertyValue('--c'),'#4b2476');
 await until(w,()=>/INV-100/.test(w.document.body.textContent));$$(w,'main button')[0].click()});
test('RBAC menu: stock vs billing vs owner',async()=>{let w=await ui();await signin(w,'stock');await until(w,()=>$(w,'aside'));let m=$$(w,'aside button').map(b=>b.textContent);assert.ok(m.includes('inventory')&&m.includes('diamonds')&&!m.includes('sales')&&!m.includes('purchase'));
 w=await ui();await signin(w,'billing');await until(w,()=>$(w,'aside'));m=$$(w,'aside button').map(b=>b.textContent);assert.ok(m.includes('sales')&&m.includes('sms')&&!m.includes('ledger')&&!m.includes('reports'))});
test('POS: split payment, IGST, errors, print, sold-out',async()=>{const w=await ui();await signin(w,'billing');await until(w,()=>$(w,'aside'));await nav(w,'sales');
 const f=()=>$(w,'form');const fill=(o)=>Object.entries(o).forEach(([k,v])=>{const el=f().elements[k];el.tagName==='SELECT'?(el.value=v,el.dispatchEvent(new w.Event('change',{bubbles:true}))):type(w,el,v)});
 fill({tag:'AJ-00124',customer:'Tester',supply:'Other state',old:'1000',Cash:'5'});submit(w,f());await until(w,()=>[...w.document.querySelectorAll('.toast')].some(t=>/add up/.test(t.textContent)));
 fill({tag:'AJ-00124',customer:'Tester',supply:'Other state',old:'1000',Cash:'10000',UPI:'21983.18'});submit(w,f());await until(w,()=>/Tax invoice/.test(w.document.body.textContent));
 assert.match(w.document.body.textContent,/IGST: 960.68/);assert.match(w.document.body.textContent,/Cash 10000.00 \+ UPI 21983.18/);$$(w,'button').find(b=>/Print receipt/.test(b.textContent)).click();assert.ok(w.__printed);
 fill({tag:'AJ-00124',customer:'T2'});submit(w,f());await until(w,()=>[...w.document.querySelectorAll('.toast')].some(t=>/not in stock/.test(t.textContent)))});
test('inventory: scale, validation, add, barcode, diamonds, status flow, sms',async()=>{const w=await ui();await signin(w,'owner');await until(w,()=>$(w,'aside'));
 await nav(w,'inventory');const f=()=>$(w,'form');$$(w,'button').find(b=>/Read scale/.test(b.textContent)).click();assert.ok(+f().elements['Net g'].value>=2);
 const fill=o=>Object.entries(o).forEach(([k,v])=>type(w,f().elements[k],v));
 fill({Tag:'AJ-00124',Item:'Dup',Purity:'22K','Making ₹':'1'});submit(w,f());await until(w,()=>[...w.document.querySelectorAll('.toast')].some(t=>/Tag already used/.test(t.textContent)));
 fill({Tag:'N-1',Item:'New ring',Purity:'22K','Making ₹':'100'});submit(w,f());await until(w,()=>/N-1/.test(w.document.body.textContent));
 await nav(w,'barcode');await until(w,()=>w.__bars&&w.__bars.length);$$(w,'button').find(b=>/Print tags/.test(b.textContent)).click();
 await nav(w,'diamonds');await until(w,()=>/VVS2/.test(w.document.body.textContent));
 await nav(w,'orders');await until(w,()=>/ORD-1058/.test(w.document.body.textContent));$$(w,'tbody button').find(b=>b.textContent==='In progress').click();await until(w,()=>$$(w,'tbody button').filter(b=>b.textContent==='Ready').length>=2);
 await nav(w,'sms');await until(w,()=>/Simulated/.test(w.document.body.textContent));assert.ok(!$(w,'form'));
 for(const m of ['purchase','karagir','delivery','warranty','ledger'])await nav(w,m)});
test('GST reports: GSTR-1 CSV + GSTR-3B JSON',async()=>{const w=await ui();await signin(w,'owner');await until(w,()=>$(w,'aside'));await nav(w,'reports');await until(w,()=>/IGST ₹[1-9]/.test(w.document.body.textContent));
 assert.match(w.document.body.textContent,/IGST ₹[1-9]/);$$(w,'button').find(b=>/GSTR-1/.test(b.textContent)).click();assert.match(w.__download,/gstr1-.*\.csv/);
 $$(w,'button').find(b=>/GSTR-3B/.test(b.textContent)).click();assert.match(w.__download,/gstr3b/);const mo=$(w,'input[type=month]');type(w,mo,'2020-01');await until(w,()=>/^0 invoices/.test($$(w,'p')[0].textContent)||/0 invoices/.test(w.document.body.textContent));
 $$(w,'button').find(b=>/Log out|Account/.test(b.getAttribute('aria-label')||b.textContent));$(w,'button[aria-label=Account]').click();$$(w,'button').find(b=>b.textContent==='Log out')});
test('mock enforces rules like the API',async()=>{const w=await ui();await signin(w,'billing');await until(w,()=>$(w,'aside'));
 const post=(u,b,m)=>w.fetch('/api/'+u,{method:m||'POST',body:JSON.stringify(b)});assert.equal((await post('m/ledger',{})).status,403);assert.equal((await post('m/sales',{})).status,403);
 await post('m/orders',{Order:'O',Customer:'C',Status:'Placed'});const rows=await(await w.fetch('/api/m/orders')).json();assert.equal((await post('m/orders/'+rows[0].id,{Status:'In progress'},'PUT')).status,200);assert.equal((await post('x',{})).status,403)});

test('exchange, loose bill, receipt, templates, rates, audit screens',async()=>{const w=await ui();await signin(w,'owner');await until(w,()=>$(w,'aside'));
 const fill=(f,o)=>Object.entries(o).forEach(([k,v])=>type(w,f.elements[k],v));
 await nav(w,'exchange');fill($(w,'form'),{gross:'10',purity:'91.6',loss:'2'});submit(w,$(w,'form'));await until(w,()=>/Fine gold 8\.977 g/.test(w.document.body.textContent));
 await nav(w,'sales');$(w,'input[name=isLoose]').click();await until(w,()=>$(w,'input[name=lNet]'));fill($(w,'form'),{customer:'Loose Buyer',lItem:'Coin',lNet:'2',lMaking:'100',oldGross:'1',oldPurity:'91.6',oldLoss:'2'});
 $$(w,'button').find(b=>b.textContent==='Value old gold').click();await until(w,()=>/Fine 0\.898/.test(w.document.body.textContent));submit(w,$(w,'form'));await until(w,()=>$(w,'pre')&&/TAX INVOICE/.test($(w,'pre').textContent));
 await nav(w,'templates');fill($(w,'form'),{Name:'Receipt',Body:'Hello {{Customer}}'});submit(w,$(w,'form'));await until(w,()=>/Hello/.test($(w,'tbody').textContent));
 await nav(w,'rates');fill($(w,'form'),{'Rate ₹':'8000'});submit(w,$(w,'form'));await until(w,()=>/8000/.test($(w,'tbody').textContent));
 await nav(w,'audit');await until(w,()=>/add rates/.test(w.document.body.textContent));
 $$(w,'aside button')[0].click();await until(w,()=>/Loose Buyer/.test(w.document.body.textContent));$$(w,'.tb')[1].click();assert.equal(w.document.documentElement.style.getPropertyValue('--c'),'#9d1766')});

test('cart checkout, printable receipts, order receipt and master-detail CRUD',async()=>{const w=await ui();await signin(w,'billing');await until(w,()=>$(w,'aside'));await nav(w,'sales');
 const selects=$$(w,'select');const stockSelect=selects.find(x=>[...x.options].some(o=>/AJ-/.test(o.textContent)));assert.ok(stockSelect);const options=[...stockSelect.options].filter(o=>o.value);type(w,stockSelect,options[0].value);type(w,stockSelect,options[1].value);type(w,$$(w,'input').find(x=>x.placeholder==='Customer name'),'Cart Customer');
 await until(w,()=>/Cart \(2\)/.test(w.document.body.textContent));$$(w,'button').find(b=>/Checkout & generate receipts/.test(b.textContent)).click();await until(w,()=>$(w,'.receipt-pack')&&/ORDER RECEIPT|TAX INVOICE/.test($(w,'.receipt-pack').textContent));
 await nav(w,'orders');await until(w,()=>/ORD-1058/.test(w.document.body.textContent));const tr=$$(w,'tbody tr')[0];tr.click();await until(w,()=>/Selected record details/.test(w.document.body.textContent));assert.ok($(w,'.detail-panel'));
 $$(w,'.detail-actions button').find(b=>b.textContent==='Edit').click();await until(w,()=>$(w,'.detail-form'));type(w,$(w,'.detail-form input[name=Customer]'),'Updated Customer');submit(w,$(w,'.detail-form'));await until(w,()=>/Updated Customer/.test($(w,'.detail-panel').textContent));
 const orderForm=$$ (w,'form')[0];for(const [k,v] of Object.entries({Order:'ORD-TEST-1',Customer:'Order Buyer',Item:'Gold ring','Advance ₹':'500','Due date':'2027-01-15'}))type(w,orderForm.elements[k],v);submit(w,orderForm);await until(w,()=>$(w,'.card pre')&&/ORDER RECEIPT/.test($(w,'.card pre').textContent));
});


test('register search, counts and keyboard-accessible master-detail',async()=>{const w=await ui();await signin(w,'owner');await until(w,()=>$(w,'aside'));await nav(w,'inventory');await until(w,()=>$(w,'input[aria-label="Search inventory records"]'));
 const search=$(w,'input[aria-label="Search inventory records"]');type(w,search,'AJ-00124');await until(w,()=>$$(w,'tbody tr').length===1);assert.match($(w,'.grid-tools').textContent,/1 of/);
 type(w,search,'no-such-tag');await until(w,()=>/No matching records/.test(w.document.body.textContent));type(w,search,'AJ-00124');await until(w,()=>$$(w,'tbody tr').length===1);
 const row=$(w,'tbody tr');row.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await until(w,()=>$(w,'.detail-panel'));assert.equal(row.getAttribute('aria-selected'),'true');
 assert.equal($(w,'.toast-host')?.getAttribute('aria-live'),'polite');
});
