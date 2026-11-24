// Proposal demo mode: /f/demo runs the REAL Agency OS app (same screens, same code) in Sample mode, branded with a
// prospect's logo, colours and services, so proposals can show our exact CRM on a desktop and a phone.
// Safety: this script runs before the app. It answers every /api/* call itself with demo data, so no real workspace
// data is ever fetched (even when an F2B admin who is signed in opens a proposal), and it swaps localStorage,
// sessionStorage and cookies for in-memory copies so the demo never changes the viewer's real app settings.
export const DEMO_SHIM_JS = `(function(){
if(window.__F2B_DEMO__)return;
var q=new URLSearchParams(location.search);
var hex=function(v,f){return /^#[0-9a-f]{6}$/i.test(v||"")?v.toLowerCase():f};
var clip=function(v,n){return String(v||"").slice(0,n)};
var logo=clip(q.get("l"),2000);if(!/^(\\/(?!\\/)|https:\\/\\/)/.test(logo))logo="";
var cur=/^(EUR|GBP|USD)$/.test(q.get("c")||"")?q.get("c"):"EUR";
var name=clip(q.get("n"),60)||"Your business";
var services=clip(q.get("sv"),300).split(",").map(function(s){return s.trim()}).filter(Boolean).slice(0,6);
var area=clip(q.get("a"),60);
var primary=hex(q.get("p"),"#1463ff"),secondary=hex(q.get("s"),"#111111"),menu=hex(q.get("m"),"");
var demo=window.__F2B_DEMO__={name:name,logo:logo,primary:primary,secondary:secondary,menu:menu,services:services,area:area,currency:cur,page:clip(q.get("page"),40),section:clip(q.get("sec"),60)};
function mem(seed){var d={};for(var k in seed)d[k]=String(seed[k]);return{getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
try{Object.defineProperty(window,"localStorage",{value:mem({"f2b-dash-sample":"1","f2b-client-scope":"demo","f2b-nav-mode":"side","f2b-client-switcher":"off"}),configurable:true})}catch(e){}
try{Object.defineProperty(window,"sessionStorage",{value:mem({}),configurable:true})}catch(e){}
try{Object.defineProperty(document,"cookie",{get:function(){return""},set:function(){},configurable:true})}catch(e){}
var workspace={ownerId:"demo",settings:{adminEmail:"demo@f2bmedia.com",currency:cur,weekStarts:"Monday"},
staff:[{id:"demo-owner",name:"You",email:"demo@f2bmedia.com",role:"Admin",costRate:0,avatar:""}],
clients:[{id:"demo",name:name,company:name,branding:{primary:primary,secondary:secondary,logo:logo,name:name,menu:menu},logo:logo,currency:cur,contact:"",email:"",status:"Active",color:primary,services:[],seoServices:services,seoLocations:area?[area]:[],codexUrl:"",appointmentBased:true}],
projects:[],tasks:[],entries:[],financeRecords:[],financeRecurring:[],notes:[],files:[],vault:null,vaultEntries:[],hiddenAiAgentIds:[],reportTemplates:[],leadProfiles:[],leadLists:[],activity:[],activeTimer:null};
function reply(status,body){return Promise.resolve(new Response(JSON.stringify(body),{status:status,headers:{"Content-Type":"application/json"}}))}
function api(u,method){
if(method!=="GET"&&method!=="HEAD")return reply(200,{ok:true,demo:true});
if(u.pathname==="/api/workspace")return reply(200,{data:workspace,user:{id:"demo-owner",email:"demo@f2bmedia.com",name:"You"},canManage:true,aiModes:[]});
return reply(503,{error:"Not available in the demo."});
}
var realFetch=window.fetch.bind(window);
window.fetch=function(input,init){
var raw=typeof input==="string"?input:(input&&input.url)||String(input);var u;try{u=new URL(raw,location.href)}catch(e){return realFetch(input,init)}
var method=String((init&&init.method)||(input&&input.method)||"GET").toUpperCase();
if(u.origin===location.origin&&u.pathname.indexOf("/api/")===0)return api(u,method);
if(u.origin===location.origin&&method!=="GET"&&method!=="HEAD")return reply(200,{ok:true,demo:true});
return realFetch(input,init);
};
try{navigator.sendBeacon=function(){return true}}catch(e){}
var XO=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,url){var u;try{u=new URL(url,location.href)}catch(e){}if(u&&u.origin===location.origin&&(u.pathname.indexOf("/api/")===0||String(m).toUpperCase()!=="GET")){arguments[1]="data:application/json,%7B%22error%22%3A%22Not%20available%20in%20the%20demo.%22%7D";arguments[0]="GET"}return XO.apply(this,arguments)};
try{window.EventSource=function(){return{close:function(){},addEventListener:function(){}}}}catch(e){}
var css=document.createElement("style");css.textContent="html,body{scrollbar-width:none}::-webkit-scrollbar{display:none}.dh-sample-banner,.ai-chat-widget,.ai-nudge,.stale-deploy-guard{display:none!important}";(document.head||document.documentElement).appendChild(css);
if(demo.section){var tries=0,done=0;var want=demo.section.toLowerCase();var hit=function(){var hs=document.querySelectorAll("h1,h2,h3");for(var i=0;i<hs.length;i++){if((hs[i].textContent||"").trim().toLowerCase().indexOf(want)===0)return hs[i]}var es=document.querySelectorAll(".eyebrow");for(var j=0;j<es.length;j++){if((es[j].textContent||"").toLowerCase().indexOf(want)>=0)return es[j]}return null};var find=function(){var h=hit();if(h){var box=h.closest("section")||h;box.scrollIntoView({block:"start"});done++}if(done<8&&tries++<80)setTimeout(find,300)};setTimeout(find,600)}
})();`;
