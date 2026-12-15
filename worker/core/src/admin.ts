// The moderator's page (plan 9.5): GET /admin. Every comment waits here until a person shows it or turns it down
// with one of the policy's reasons; a visible one can be taken down the same way. The page holds no secret: the
// moderator types the token, which stays in this tab only (sessionStorage). Comment texts reach the page only as
// textContent, never as HTML, so a comment cannot run code next to the token.

import { HSTS } from "./http";

const REASONS: Record<string, string> = {
  "personal-data": "داده‌ی شخصی",
  violence: "تهدید یا فراخوان به خشونت",
  hate: "نفرت‌پراکنی علیه یک گروه",
  harassment: "آزار یک شخص",
  spam: "هرزنامه یا تبلیغ",
  "off-topic": "بی‌ربط به این اصل",
  duplicate: "تکراری",
};

/** The reasons a moderator may give; the site shows the same words in «نظرهای من». */
export const REJECT_REASONS = Object.keys(REASONS);

const PAGE = `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>بازبینی نظرها</title>
<style>
:root{--bg:#fff;--fg:#1e2a3b;--sub:#5b6b80;--line:#d9dee6;--ok:#1d6b3a;--no:#9b1c1c}
@media (prefers-color-scheme:dark){:root{--bg:#12161c;--fg:#e6e9ee;--sub:#9aa7b8;--line:#2c3440;--ok:#5fc287;--no:#f08a8a}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.7 system-ui,Tahoma,sans-serif}
main{max-width:760px;margin:0 auto;padding:16px}
h1{font-size:1.3rem;margin:.5rem 0}
.sub{color:var(--sub);font-size:.9rem}
[hidden]{display:none!important}
form,nav{display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin:12px 0}
label{display:flex;flex-direction:column;gap:4px;font-size:.9rem}
input,select,button{font:inherit;padding:6px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
button{cursor:pointer}button.on{border-color:var(--fg)}
.item{border:1px solid var(--line);border-radius:8px;padding:12px;margin:10px 0}
.body{white-space:pre-wrap;margin:8px 0;overflow-wrap:anywhere}
.act{display:flex;flex-wrap:wrap;gap:8px}
.ok{color:var(--ok)}.no{color:var(--no)}
a{color:inherit}
</style></head>
<body><main>
<h1>بازبینی نظرهای هم‌نویس</h1>
<p class="sub">هیچ نظری بی‌آن‌که یک نفر آن را بخواند نمایش داده نمی‌شود. نظری را رد کنید که یکی از دلیل‌های فهرست را دارد؛ مخالفت با یک پیش‌نویس یا با ما دلیل رد نیست.</p>
<form id="login">
<label>توکن بازبین <input type="password" id="token" autocomplete="off" required></label>
<label>نام یا نام مستعار شما (در گزارش بازبینی می‌ماند) <input id="who" maxlength="40" required></label>
<button>ورود</button>
</form>
<nav id="tabs" hidden><button data-tab="queue" class="on">در انتظار</button><button data-tab="visible">نمایش داده‌شده</button><button id="out">خروج</button></nav>
<p id="msg" role="status"></p>
<section id="list"></section>
</main><script src="/admin/app.js"></script></body></html>
`;

export const ADMIN_JS = `"use strict";
const REASONS=${JSON.stringify(REASONS)};
const STATUS={pending:"هنوز بررسی خودکار نشده؛ تا ده دقیقه‌ی دیگر",held:"در انتظار بازبین",visible:"نمایش داده می‌شود"};
const why=r=>r==="awaiting-moderator"?"بررسی خودکار چیزی نیافت":r.startsWith("personal-data:")?"شاید داده‌ی شخصی دارد ("+r.slice(14).trim()+")":(REASONS[r]||r);
const $=id=>document.getElementById(id);
const keep={get(k,s){try{return (s?sessionStorage:localStorage).getItem(k)||""}catch(e){return ""}},
  set(k,v,s){try{(s?sessionStorage:localStorage).setItem(k,v)}catch(e){}},drop(k){try{sessionStorage.removeItem(k)}catch(e){}}};
let token=keep.get("t",true),tab="queue";
function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n}
function say(t){$("msg").textContent=t||""}
async function call(method,path,body){
  const h={"Authorization":"Bearer "+token};if(body)h["Content-Type"]="application/json";
  const r=await fetch(path,{method,headers:h,body:body?JSON.stringify(body):undefined,cache:"no-store"});
  let j=null;try{j=await r.json()}catch(e){}
  return {status:r.status,json:j};
}
function show(){const inside=!!token&&!!keep.get("who");$("login").hidden=inside;$("tabs").hidden=!inside;
  if(!inside){$("list").textContent="";$("who").value=keep.get("who")}}
async function load(){
  say("در حال بارگیری…");
  let r;try{r=await call("GET","/admin/api/"+tab)}catch(e){say("دسترسی به سرویس ممکن نشد.");return}
  if(r.status===403){token="";keep.drop("t");show();say("توکن پذیرفته نشد.");return}
  if(r.status!==200){say("دسترسی به سرویس ممکن نشد.");return}
  const items=r.json.items||[],list=$("list");list.textContent="";
  if(tab==="queue")items.sort((a,b)=>(a.status==="held"?0:1)-(b.status==="held"?0:1));
  say(items.length?"":"چیزی در این فهرست نیست.");
  for(const c of items)list.append(card(c));
}
function card(c){
  const box=node("article","item"),head=node("div");
  const a=node("a",null,c.target);
  a.href="https://atlasiran.org/constitutions#read="+encodeURIComponent(c.target).replace(/%3A/g,":");a.target="_blank";a.rel="noopener noreferrer";
  head.append(a,node("span","sub"," · "+c.day+" · "+(STATUS[c.status]||c.status)+(c.status_reason?" · "+why(c.status_reason):"")+(c.parent?" · پاسخ به "+c.parent:"")));
  const body=node("div","body",c.body);body.dir="auto";
  const act=node("div","act");
  if(c.status==="held"){const ok=node("button","ok","نمایش داده شود");ok.onclick=()=>decide(c,"approve","",box);act.append(ok)}
  if(c.status!=="pending"){
    const sel=node("select");const first=node("option",null,"دلیل رد…");first.value="";sel.append(first);
    for(const k in REASONS){const o=node("option",null,REASONS[k]);o.value=k;sel.append(o)}
    const no=node("button","no",c.status==="visible"?"برداشته شود":"رد شود");
    no.onclick=()=>{if(!sel.value){say("دلیل را برگزینید.");sel.focus();return}decide(c,"reject",sel.value,box)};
    act.append(sel,no)}
  box.append(head,body,act);return box;
}
async function decide(c,action,reason,box){
  box.querySelectorAll("button,select").forEach(x=>x.disabled=true);
  let r=null;try{r=await call("POST","/admin/api/decide",{id:c.id,action,reason,moderator:keep.get("who")})}catch(e){}
  if(r&&r.status===200){box.remove();say(action==="approve"?"نمایش داده می‌شود.":"رد شد.")}
  else{box.querySelectorAll("button,select").forEach(x=>x.disabled=false);say("انجام نشد: "+((r&&r.json&&r.json.error)||"شبکه"))}
}
$("login").onsubmit=e=>{e.preventDefault();token=$("token").value.trim();keep.set("t",token,true);keep.set("who",$("who").value.trim());
  $("token").value="";show();load()};
$("tabs").onclick=e=>{const b=e.target.closest("button");if(!b)return;
  if(b.id==="out"){token="";keep.drop("t");try{localStorage.removeItem("who")}catch(e){}show();say("");return}
  tab=b.dataset.tab;document.querySelectorAll("#tabs [data-tab]").forEach(x=>x.classList.toggle("on",x===b));load()};
show();if(token&&keep.get("who"))load();
`;

/** The page, or with `js` its script; both closed to framing, indexing, caching and any other origin. */
export function adminPage(js?: string): Response {
  return new Response(js ?? PAGE, {
    headers: {
      "Content-Type": js ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
      "Strict-Transport-Security": HSTS,
    },
  });
}
