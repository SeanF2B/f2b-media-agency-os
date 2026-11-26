// Cookie-free call / WhatsApp tap counter that every client website runs (hand-built site workers load it from
// /api/marketing-public/site-tap/<client>.js; OS builder sites get it inline). Taps land in site_click_log via
// worker/site-tap.ts and show on the Dashboard → Marketing (Call clicks / WhatsApp clicks).
export const SITE_TAP_ORIGIN = "https://f2b-media-agency-os.f2b-media.workers.dev";

/** The script every client site loads (/api/marketing-public/site-tap.js?client=<id>): counts tel: and WhatsApp taps,
 *  including WhatsApp widgets that open wa.me with window.open. No cookies; first-touch source kept in localStorage. */
export function siteTapScript(clientId: string, origin: string = SITE_TAP_ORIGIN) {
  const endpoint = `${origin}/api/marketing-public/site-tap?client=${clientId}`;
  return `(function(){if(window.__f2bTap)return;window.__f2bTap=1;var E=${JSON.stringify(endpoint)},K='f2b_ft',a={};
try{a=JSON.parse(localStorage.getItem(K)||'{}')||{}}catch(e){}
try{var q=new URLSearchParams(location.search),f=0;['gclid','gbraid','wbraid','fbclid','utm_source','utm_medium','utm_campaign','utm_content','utm_term'].forEach(function(k){var v=q.get(k);if(v&&!a[k]){a[k]=v;f=1}});
if(!a.landing){a.landing=location.pathname;a.referrer=document.referrer&&document.referrer.indexOf(location.host)<0?document.referrer.slice(0,300):'';f=1}
if(f)localStorage.setItem(K,JSON.stringify(a))}catch(e){}
var last={};function send(k,t){var n=Date.now();if(last[k]&&n-last[k]<1500)return;last[k]=n;var b=JSON.stringify({kind:k,page:location.pathname,text:(t||'').slice(0,80),attr:a});
try{if(navigator.sendBeacon&&navigator.sendBeacon(E,new Blob([b],{type:'text/plain'})))return}catch(e){}
try{fetch(E,{method:'POST',body:b,keepalive:true,mode:'no-cors',headers:{'content-type':'text/plain'}})}catch(e){}}
function kindOf(h){h=String(h||'');if(/^tel:/i.test(h))return 'call';if(/wa\\.me\\/|api\\.whatsapp\\.com|whatsapp:\\/\\/|web\\.whatsapp\\.com/i.test(h))return 'whatsapp';return ''}
document.addEventListener('click',function(e){var el=e.target&&e.target.closest&&e.target.closest('a[href]');if(!el)return;var k=kindOf(el.getAttribute('href'));if(k)send(k,(el.textContent||'').trim())},true);
var o=window.open;window.open=function(u){var k=kindOf(u);if(k)send(k,'widget');return o.apply(window,arguments)};
})();`;
}

/** Inline <script> for OS-rendered pages; empty for previews without a real client id. */
export const siteTapTag = (clientId: string) => /^[0-9a-f-]{36}$/.test(clientId) ? `<script id="f2b-tap-js">${siteTapScript(clientId)}</script>` : "";
