// First-touch lead source tracker for client sites (every OS-built site and every future one).
// Remembers Google / Microsoft click IDs, UTMs and the referring site and sends them with every form
// (hidden "attribution" field), so each lead is attributed to exactly one channel.
//
// Attribution order (24 Nov): Google Ads → Microsoft Ads → ChatGPT / AI search → organic (Google / Bing) → other.
// A later visit only replaces the saved first touch when it ranks higher in that order.
// Privacy: nothing is written to the browser until the visitor accepts cookies (f2b_consent cookie, the
// site's own consent banner — CookieYes, Cookiebot, OneTrust, Google consent mode — or window.F2B_CONSENT_GRANTED())
// or submits a form. Until then the touch is held in memory only.
// Microsoft Ads: when a UET tag id is set (data-uet on the script / window.F2B_UET_ID) the UET tag loads after consent.
const SOURCE = `(function(){
var K='f2b_attr',P=['gclid','gbraid','wbraid','msclkid','utm_source','utm_medium','utm_campaign','utm_term','utm_content'];
function host(u){try{return u?new URL(u).hostname.replace(/^www\\./,'').toLowerCase():''}catch(e){return ''}}
function rank(a){if(!a)return 0;var s=String(a.utm_source||'').toLowerCase(),m=String(a.utm_medium||'').toLowerCase(),r=String(a.referrer||'').toLowerCase(),paid=/^(cpc|ppc|paid|paidsearch|paid[-_ ]search|sem)$/.test(m);
if(a.gclid||a.gbraid||a.wbraid||(paid&&/google|adwords/.test(s))||/google[-_ ]?ads|adwords/.test(s))return 5;
if(a.msclkid||(paid&&/bing|microsoft|msn/.test(s))||/microsoft[-_ ]?ads|bing[-_ ]?ads/.test(s))return 4;
if(/(^|\\.)(chatgpt\\.com|chat\\.openai\\.com)$/.test(r)||/^chatgpt(\\.com)?$/.test(s)||/(^|\\.)(perplexity\\.ai|copilot\\.microsoft\\.com|gemini\\.google\\.com|claude\\.ai)$/.test(r)||/^(perplexity|copilot|gemini|claude)/.test(s))return 3;
if(m==='organic'||/(^|\\.)(google|bing|duckduckgo|yahoo|ecosia|yandex)\\./.test(r+'.'))return 2;
if(s||m||r)return 1;return 0}
function consented(){try{if(window.F2B_CONSENT===true)return true;var c=document.cookie||'';
if(/(^|; )f2b_consent=(1|yes|granted|all)/.test(c))return true;
if(/CookieConsent=[^;]*statistics:true/.test(c)||/cookieyes-consent=[^;]*analytics:yes/.test(c)||/OptanonConsent=[^;]*C0002(%3A|:)1/.test(c))return true;
var d=window.dataLayer||[];for(var i=d.length-1;i>=0;i--){var x=d[i];if(x&&x[0]==='consent'&&x[2]&&x[2].analytics_storage)return x[2].analytics_storage==='granted'}}catch(e){}return false}
function read(){try{return JSON.parse(localStorage.getItem(K)||'null')}catch(e){return null}}
var u=new URL(location.href),p=u.searchParams,now={},r=host(document.referrer);if(r===location.hostname.replace(/^www\\./,''))r='';
P.forEach(function(x){var v=p.get(x);if(v)now[x]=v.slice(0,160)});if(r)now.referrer=r;
var touch=null;if(Object.keys(now).length){now.landing=(location.hostname+location.pathname).slice(0,160);now.ts=new Date().toISOString();touch=now}
function best(){var old=read();if(touch&&(!old||rank(touch)>rank(old)))return touch;return old||touch||{landing:(location.hostname+location.pathname).slice(0,160)}}
function save(){try{var b=best();if(b&&b.ts)localStorage.setItem(K,JSON.stringify(b));else if(!read())localStorage.setItem(K,JSON.stringify({referrer:'',landing:(location.hostname+location.pathname).slice(0,160),ts:new Date().toISOString()}))}catch(e){}}
var uet=false;function loadUet(){var id=window.F2B_UET_ID||(document.currentScript&&document.currentScript.getAttribute('data-uet'))||'';if(uet||!id)return;uet=true;(function(w,d,t,r,u){var f,n,i;w[u]=w[u]||[],f=function(){var o={ti:String(id),enableAutoSpaTracking:true};o.q=w[u],w[u]=new UET(o),w[u].push('pageLoad')},n=d.createElement(t),n.src=r,n.async=1,n.onload=n.onreadystatechange=function(){var s=this.readyState;s&&s!=='loaded'&&s!=='complete'||(f(),n.onload=n.onreadystatechange=null)},i=d.getElementsByTagName(t)[0],i.parentNode.insertBefore(n,i)})(window,document,'script','//bat.bing.com/bat.js','uetq')}
function granted(){window.F2B_CONSENT=true;save();loadUet()}
window.F2B_CONSENT_GRANTED=granted;
if(consented())granted();else{var tries=0,iv=setInterval(function(){if(consented()){clearInterval(iv);granted()}else if(++tries>40)clearInterval(iv)},1500);document.addEventListener('f2b:consent',granted)}
window.F2B_ATTR=function(){try{return JSON.stringify(best())}catch(e){return '{}'}};
document.addEventListener('submit',function(e){var f=e.target;try{save()}catch(x){}if(!f||!f.querySelector||f.querySelector('input[name=attribution]'))return;var i=document.createElement('input');i.type='hidden';i.name='attribution';i.value=window.F2B_ATTR();f.appendChild(i)},true)
})();`;

export const F2B_LEAD_TRACKER = SOURCE.replace(/\n/g, "");
