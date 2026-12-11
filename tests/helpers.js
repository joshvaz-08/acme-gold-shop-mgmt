const path=require('path'),fs=require('fs'),vm=require('vm');
const {JSDOM}=require('jsdom');
const root=path.join(__dirname,'..');
// load the React front end in jsdom; `fetchImpl` answers /api calls
exports.boot=async(dir,fetchImpl,pre='')=>{
 const html=fs.readFileSync(path.join(root,dir,'index.html'),'utf8').replace(/<script src="https?:[^>]*><\/script>/g,'').replace(/<script src="[^h][^>]*><\/script>/g,'');
 const dom=new JSDOM(html,{runScripts:'outside-only',pretendToBeVisual:true,url:'http://localhost/'});
 const w=dom.window,ctx=dom.getInternalVMContext();
 w.fetch=fetchImpl;w.Response=Response;w.alert=m=>{(w.__alerts=w.__alerts||[]).push(m)};w.print=()=>{w.__printed=1};
 w.URL.createObjectURL=b=>{w.__blob=b;return 'blob:x'};w.HTMLAnchorElement.prototype.click=function(){w.__download=this.download};
 w.JsBarcode=(sel)=>{(w.__bars=w.__bars||[]).push(sel)};
 const run=(f)=>new vm.Script(fs.readFileSync(f,'utf8'),{filename:f}).runInContext(ctx);
 const nm=path.join(__dirname,'node_modules');
 run(nm+'/react/umd/react.development.js');run(nm+'/react-dom/umd/react-dom.development.js');
 if(pre)pre.split(',').forEach(f=>run(path.join(root,dir,f)));
 return{w,dom,run:()=>run(path.join(root,dir,'app.js'))};
};
exports.sleep=ms=>new Promise(r=>setTimeout(r,ms));
exports.until=async(w,fn,t=4000)=>{const s=Date.now();while(Date.now()-s<t){try{const v=fn();if(v)return v}catch{}await exports.sleep(25)}throw Error('timeout waiting')};
exports.type=(w,el,v)=>{const set=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set;set.call(el,v);el.dispatchEvent(new w.Event('input',{bubbles:true}));el.dispatchEvent(new w.Event('change',{bubbles:true}))};
