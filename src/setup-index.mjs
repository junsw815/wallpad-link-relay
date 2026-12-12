import {RelayRoom} from './room.mjs';
import {dashboard} from './dashboard-asset.mjs';
import {recovery} from './recovery-asset.mjs';
import {icon} from './push-icon.mjs';
import {sameOrigin,sessionCookie} from './session.mjs';
import {validateRequest} from './protocol.mjs';
export {RelayRoom};
const safe={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
const pushWorker=`self.addEventListener('push',event=>{let message={};try{message=event.data?.json()||{}}catch{}event.waitUntil(self.registration.showNotification(message.title||'우리집 알림',{body:message.body||'기기 상태가 변경됐어요.',tag:'kocom-'+Date.now()}))});self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(async windows=>{for(const w of windows)if(new URL(w.url).origin===self.location.origin){await w.focus();return}await clients.openWindow('/home')}))});`;
const html=(title,body)=>`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:16px system-ui;background:#f3f7f4;color:#173d2d;max-width:32rem;margin:8vh auto;padding:1rem}main{background:white;border-radius:24px;padding:1.5rem}label{display:block;margin:1rem 0}input,button,textarea{box-sizing:border-box;width:100%;padding:.8rem;border:1px solid #cadaD0;border-radius:10px;font:inherit}button{background:#164c35;color:white;border:0;margin-top:.5rem}select{box-sizing:border-box;width:100%;padding:.8rem;border:1px solid #cadaD0;border-radius:10px;background:#f8faf8;color:#173d2d;font:inherit}a{color:#1b6545;text-decoration:none;font-weight:700}h1{font-size:1.45rem;letter-spacing:-.03em}p{line-height:1.6;color:#627b6e}button{cursor:pointer;font-weight:700}button:hover{background:#206746}textarea{min-height:9rem;background:#f7faf8;color:#173d2d;line-height:1.5}small{color:#627b6e}#out{white-space:pre-wrap;overflow-wrap:anywhere}</style><main><h1>${title}</h1>${body}</main></html>`;
const md5Script="function md5(value) {\n      const bytes = new TextEncoder().encode(value);\n      const buffer = new ArrayBuffer((Math.floor((bytes.length + 8) / 64) + 1) * 64);\n      new Uint8Array(buffer).set(bytes);\n      const data = new DataView(buffer);\n      data.setUint8(bytes.length, 0x80);\n      data.setUint32(buffer.byteLength - 8, bytes.length * 8, true);\n      const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];\n      const shifts = [[7,12,17,22], [5,9,14,20], [4,11,16,23], [6,10,15,21]];\n      for (let offset = 0; offset < buffer.byteLength; offset += 64) {\n        let [a,b,c,d] = state;\n        for (let index = 0; index < 64; index++) {\n          const phase = index >> 4;\n          let mix, word;\n          if (phase === 0) { mix = (b & c) | (~b & d); word = index; }\n          else if (phase === 1) { mix = (d & b) | (~d & c); word = (5 * index + 1) % 16; }\n          else if (phase === 2) { mix = b ^ c ^ d; word = (3 * index + 5) % 16; }\n          else { mix = c ^ (b | ~d); word = (7 * index) % 16; }\n          const shift = shifts[phase][index % 4];\n          const constant = Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000);\n          const block = (a + mix + constant + data.getUint32(offset + word * 4, true)) | 0;\n          [a,b,c,d] = [d, (b + ((block << shift) | (block >>> (32 - shift)))) | 0, b, c];\n        }\n        [a,b,c,d].forEach((word,index) => { state[index] = (state[index] + word) | 0; });\n      }\n      return state.map(word => [0,8,16,24].map(shift => ((word >>> shift) & 255).toString(16).padStart(2,'0')).join('')).join('');\n    }";
const formScript=`<script>${md5Script}
document.querySelector('form').onsubmit=async e=>{e.preventDefault();const f=e.target,b=new URLSearchParams(new FormData(f)),out=document.querySelector('#out');try{
 if(f.dataset.kind==='login'&&(await (await fetch('/shared-status')).json()).enabled){const cr=await fetch('/shared-challenge',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({operation:'login'})});if(!cr.ok){out.textContent='기기에 연결할 수 없습니다. 기기 연결을 확인해 주세요.';return}const challenge=await cr.text(),username=b.get('username'),verifier=md5(username+':Login Required:'+b.get('password'));b.delete('password');b.set('operation','login');b.set('challenge',challenge);b.set('proof',md5(verifier+':'+challenge+':kocom-login'));}
 const r=await fetch(f.dataset.kind==='login'&&b.has('proof')?'/shared-verify':f.action,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:b});if(!r.ok){out.textContent=r.status===429?'시도가 너무 많습니다. 잠시 뒤 다시 시도해 주세요.':r.status===503?'기기 연결을 확인해 주세요.':'입력 정보를 확인해 주세요.';return}if(f.dataset.kind==='login'){location.href='/home';return}const j=await r.json();f.hidden=true;const url=location.origin.replace(/^http/,'ws')+'/ws/device';out.textContent='초기 설정이 완료됐습니다.\\n\\n중계 주소: '+url+'\\n\\n기기 토큰: '+j.deviceToken+'\\n\\n기기 설정에 입력하세요.';}catch{out.textContent='연결하지 못했습니다.'}};</script>`;
const loginHtml=(title,body)=>`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#153f30"><title>${title} · 월패드 링크</title><style>*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;background:#f4f7f4;color:#192a22;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",sans-serif}main{width:min(100%,444px);padding:24px}section{background:white;border:1px solid #e9eee9;border-radius:22px;padding:clamp(22px,6vw,32px);box-shadow:0 2px 12px #193c210c}.brand{display:flex;align-items:center;gap:10px;color:#153f30;font-weight:750}.brand-mark{display:grid;place-items:center;width:34px;height:34px;background:#153f30;color:white;border-radius:11px}h1{font-size:29px;line-height:1.25;margin:25px 0 5px;letter-spacing:-.04em}p{margin:0;color:#586d60}form{margin-top:22px}label{display:block;font-weight:700;margin-top:14px}input,button{font:inherit;width:100%;min-height:46px;border-radius:11px}input{display:block;margin-top:5px;padding:10px 12px;border:1px solid #dce7de;background:#fafcfa;color:#192a22}button{border:0;background:#153f30;color:white;font-weight:750;margin-top:18px;cursor:pointer}input:focus-visible,button:focus-visible{outline:3px solid #8cc7a4;outline-offset:2px}#out{color:#a44430;font-size:13px;margin-top:10px;min-height:1.5em;white-space:pre-wrap;overflow-wrap:anywhere}small{color:#627b6e}</style><main><section><div class="brand"><span class="brand-mark" aria-hidden="true"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10H3zM9 20v-6h6v6"/></svg></span>월패드 링크</div><h1>${title}</h1><p>원격제어 화면에 접속하려면 로그인해 주세요.</p>${body}</section></main></html>`;
const form=(mode)=>loginHtml(mode==='setup'?'중계 초기 설정':'로그인',`<form method="post" data-kind="${mode}" action="/${mode}">${mode==='setup'?'<label>설정용 비밀번호<input name="secret" type="password" required autocomplete="off"></label>':''}<label>아이디<input name="username" required maxlength="32" autocomplete="username"></label><label>비밀번호<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="${mode==='setup'?'new-password':'current-password'}"></label>${mode==='setup'?'<small>설정용 비밀번호는 Cloudflare 배포 시 등록한 값입니다.</small>':''}<button>${mode==='setup'?'초기 설정 완료':'로그인'}</button></form><p id="out" role="status"></p>${mode==='login'?'<p><a href="/recover">아이디·비밀번호 재설정</a></p>':''}${formScript}`);
const cookie=(v,n)=>`__Host-kocom=${v}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${n}`;
function room(env){return env.RELAY.get(env.RELAY.idFromName('home'));}
function internal(path,method='GET',body){return new Request('https://relay.internal'+path,{method,body,headers:body?{'Content-Type':'application/json'}:{}});}
async function call(env,path,value){const r=await room(env).fetch(internal(path,value===undefined?'GET':'POST',value===undefined?undefined:JSON.stringify(value)));try{return {status:r.status,data:await r.json()};}catch{return {status:r.status,data:{}};}}
async function body(req,limit=1024){if(!(req.headers.get('Content-Type')||'').toLowerCase().startsWith('application/x-www-form-urlencoded'))return null;const rd=req.body?.getReader();if(!rd)return new URLSearchParams();let size=0,arr=[];for(;;){const x=await rd.read();if(x.done)break;size+=x.value.length;if(size>limit){await rd.cancel();return null;}arr.push(x.value)}const bytes=new Uint8Array(size);let n=0;for(const c of arr){bytes.set(c,n);n+=c.length}try{return new URLSearchParams(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{return null}}
const response=(data,status=200)=>Response.json(data,{status,headers:safe});
export default {async fetch(req,env){
 const p=new URL(req.url).pathname, method=req.method;
 if(typeof env.SETUP_SECRET!=='string'||env.SETUP_SECRET.length<8||env.SETUP_SECRET.length>256||env.SETUP_SECRET.startsWith('CHANGE_THIS_'))return new Response('설정용 비밀번호가 필요합니다.',{status:503,headers:safe});
 const state=(await call(env,'/auth/status')).data.state;
 if(state==='unavailable'||!state)return new Response('초기 설정 확인 실패',{status:503,headers:safe});
 if(p==='/push-worker.js'&&method==='GET')return new Response(pushWorker,{headers:{...safe,'Content-Type':'text/javascript; charset=utf-8','Service-Worker-Allowed':'/'}});
 if(p==='/push-icon.png'&&method==='GET')return new Response(Uint8Array.from(atob(icon),c=>c.charCodeAt(0)),{headers:{...safe,'Content-Type':'image/png'}});
 if(p==='/manifest.webmanifest'&&method==='GET')return Response.json({name:'우리집 원격제어',short_name:'우리집',start_url:'/home',scope:'/',display:'standalone',icons:[{src:'/push-icon.png',sizes:'192x192',type:'image/png'}],background_color:'#f4f7f4',theme_color:'#153f30'},{headers:{...safe,'Content-Type':'application/manifest+json'}});
 if(p==='/setup'&&method==='GET')return state==='ready'?Response.redirect(new URL('/login',req.url),303):new Response(form('setup'),{headers:{...safe,'Content-Type':'text/html; charset=utf-8'}});
 if(p==='/login'&&method==='GET')return state==='setup'?Response.redirect(new URL('/setup',req.url),303):new Response(form('login'),{headers:{...safe,'Content-Type':'text/html; charset=utf-8'}});
 if(p==='/shared-recovery'&&method==='GET')return new Response(loginHtml('중계 로그인 복구',`<p>기기를 사용할 수 없을 때 기존 중계 계정과 Cloudflare 설정용 비밀번호로 공통 계정 연결을 해제합니다.</p><form action="/shared-recovery" method="post"><label>기존 중계 아이디<input name="username" required></label><label>기존 중계 비밀번호<input name="password" type="password" required></label><label>설정용 비밀번호<input name="secret" type="password" required></label><button>중계 로그인 복구</button></form><p id="out" role="status"></p><script>document.querySelector('form').onsubmit=async e=>{e.preventDefault();const r=await fetch('/shared-recovery',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(new FormData(e.target))});document.querySelector('#out').textContent=r.ok?'복구했습니다. 기존 중계 계정으로 로그인해 주세요.':'입력 정보 또는 시도 횟수를 확인해 주세요.';if(r.ok)e.target.reset()}</script>`),{headers:{...safe,'Content-Type':'text/html; charset=utf-8'}});
 if(p==='/shared-recovery'&&method==='POST'){
  if(!sameOrigin(req))return new Response('',{status:403,headers:safe});const b=await body(req);if(!b)return new Response('',{status:400,headers:safe});
  return room(env).fetch(internal('/shared/recover','POST',JSON.stringify({username:b.get('username'),password:b.get('password'),secret:b.get('secret')})));
 }
 if(p==='/recover'&&method==='GET')return new Response(recovery,{headers:{...safe,'Content-Type':'text/html; charset=utf-8'}});
 if((p==='/recovery/challenge'||p==='/recovery/submit')&&method==='POST'){
  if(!sameOrigin(req))return new Response('',{status:403,headers:safe});const b=await body(req);if(!b)return new Response('',{status:400,headers:safe});
  return room(env).fetch(internal(p,'POST',JSON.stringify({nonce:b.get('nonce'),username:b.get('username'),verifier:b.get('verifier'),proof:b.get('proof')})));
 }
 if(p==='/shared-status'&&method==='GET')return response((await call(env,'/shared/status')).data);
 if((p==='/shared-challenge'||p==='/shared-verify')&&method==='POST'){
  if(!sameOrigin(req))return new Response('',{status:403,headers:safe});const b=await body(req);if(!b)return new Response('',{status:400,headers:safe});
  const x=await room(env).fetch(internal(p==='/shared-challenge'?'/shared/challenge':'/shared/verify','POST',JSON.stringify({operation:b.get('operation'),username:b.get('username'),challenge:b.get('challenge'),proof:b.get('proof'),session:sessionCookie(req)})));
  if(!x.ok)return new Response('',{status:x.status,headers:safe});
  if(p==='/shared-challenge')return new Response(await x.text(),{headers:{...safe,'Content-Type':'text/plain'}});
  const result=await x.json();if(b.get('operation')==='login')return new Response(null,{status:204,headers:{...safe,'Set-Cookie':cookie(result.session,28800)}});
  return response(result);
 }
 if((p==='/setup'||p==='/login')&&method==='POST'){
  if(!sameOrigin(req))return new Response('',{status:403,headers:safe});const b=await body(req);if(!b)return new Response('',{status:400,headers:safe});
  if(p==='/login'&&(await call(env,'/shared/status')).data.enabled)return new Response('',{status:403,headers:safe});
  const x=await call(env,p==='/setup'?'/auth/setup':'/auth/login',{secret:b.get('secret'),username:b.get('username'),password:b.get('password')});
  if(x.status!==200)return new Response('',{status:x.status,headers:safe});
  if(p==='/setup')return response({deviceToken:x.data.deviceToken});
  return new Response(null,{status:204,headers:{...safe,'Set-Cookie':cookie(x.data.session,28800)}});
 }
 if(state!=='ready')return Response.redirect(new URL('/setup',req.url),303);
 if(p==='/ws/device'||p==='/ws/doorbell'){
  if(method!=='GET'||req.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('',{status:400,headers:safe});
  const role=p==='/ws/doorbell'?'doorbell':'wallpad';
  const value=req.headers.get('Authorization')||'';const token=value.startsWith('Bearer ')?value.slice(7):'';
  if(!(await call(env,'/auth/device',{token,role})).data.ok)return new Response('',{status:401,headers:safe});
  return room(env).fetch(new Request('https://relay.internal/connect/'+(role==='doorbell'?'doorbell':'device'),{headers:{Upgrade:'websocket'}}));
 }
 if(p==='/logout'&&method==='POST'){
  if(!sameOrigin(req))return new Response('',{status:403,headers:safe});
  const session=sessionCookie(req);if(session)await call(env,'/auth/logout',{session});
  return new Response(null,{status:204,headers:{...safe,'Set-Cookie':cookie('',0)}});
 }
 const session=sessionCookie(req),verification=await call(env,'/auth/verify',{session});if(verification.data.pending)return new Response('계정 동기화 중입니다.',{status:503,headers:safe});if(!verification.data.ok)return p==='/session-status'?new Response('',{status:401,headers:safe}):Response.redirect(new URL('/login',req.url),303);
 if(p==='/session-status'&&method==='GET')return response({ok:true});
 if(p==='/push/key'&&method==='GET')return room(env).fetch(internal('/push/key'));
 if(p==='/push/diagnostics'&&method==='GET')return room(env).fetch(internal('/push/diagnostics'));
 if(p==='/push/test'&&method==='POST'){
  if(!sameOrigin(req))return new Response('',{status:403,headers:safe});const b=await body(req,6000);if(!b)return new Response('',{status:400,headers:safe});
  let subscription;try{subscription=JSON.parse(b.get('subscription'))}catch{return new Response('',{status:400,headers:safe})}
  return room(env).fetch(internal('/push/test','POST',JSON.stringify({subscription})));
 }
 if(p==='/push/subscription'&&method==='POST'){
  if(!sameOrigin(req))return new Response('',{status:403,headers:safe});const b=await body(req,6000);if(!b)return new Response('',{status:400,headers:safe});
  let subscription,enabled,schedule;try{subscription=JSON.parse(b.get('subscription'));enabled=JSON.parse(b.get('enabled'));schedule=JSON.parse(b.get('schedule')||'null')}catch{return new Response('',{status:400,headers:safe})}
  return room(env).fetch(internal('/push/subscription','POST',JSON.stringify({subscription,enabled,schedule})));
 }
 if(p==='/recovery-code'&&method==='POST'){
  if(!sameOrigin(req))return new Response('',{status:403,headers:safe});
  return room(env).fetch(internal('/recovery/issue','POST',JSON.stringify({session})));
 }

 if(p==='/shared-account'&&method==='GET')return new Response(loginHtml('공통 계정',`<p>공통 계정을 연결하면 기기의 아이디와 비밀번호로 중계에도 로그인합니다. 중계 로그인에는 기기 연결이 필요합니다.</p><form id="shared-form"><label>현재 기기 아이디<input name="username" required maxlength="32" autocomplete="username"></label><label>현재 기기 비밀번호<input name="password" type="password" required autocomplete="current-password"></label><div id="new-fields" hidden><label>새 아이디<input name="new_username" maxlength="32"></label><label>새 비밀번호<input name="new_password" type="password" minlength="12" maxlength="64" autocomplete="new-password"></label><label>새 비밀번호 확인<input name="confirm" type="password" minlength="12" maxlength="64" autocomplete="new-password"></label></div><button id="save">확인 중</button></form><p id="out" role="status"></p><p><a href="/home">닫기</a></p><script>${md5Script}
let enabled=false;const f=document.querySelector('#shared-form'),out=document.querySelector('#out');fetch('/shared-status').then(r=>r.json()).then(v=>{enabled=v.enabled;document.querySelector('#new-fields').hidden=!enabled;document.querySelector('#save').textContent=enabled?'공통 계정 변경':'공통 계정 연결'});
f.onsubmit=async e=>{e.preventDefault();const d=new FormData(f),username=d.get('username'),password=d.get('password'),operation=enabled?'login':'link';if(enabled&&(!d.get('new_username')||d.get('new_username').includes(':')||d.get('new_password').length<12||d.get('new_password')!==d.get('confirm'))){out.textContent='새 아이디와 12자 이상의 같은 비밀번호를 입력해 주세요.';return}try{const cr=await fetch('/shared-challenge',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({operation})});if(!cr.ok){out.textContent='기기 연결을 확인해 주세요.';return}const challenge=await cr.text(),v=md5(username+':Login Required:'+password),body=new URLSearchParams({operation,username,challenge,proof:md5(v+':'+challenge+':kocom-login')});if(enabled){body.set('new_username',d.get('new_username'));body.set('new_verifier','HA1:'+md5(d.get('new_username')+':Login Required:'+d.get('new_password')))}const r=await fetch(enabled?'/shared-update':'/shared-verify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});if(!r.ok){out.textContent=r.status===429?'시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.':'기기 계정 또는 연결을 확인해 주세요.';return}out.textContent=enabled?'변경했습니다. 기기가 다시 시작됩니다.':'공통 계정을 연결했습니다.';f.reset();if(!enabled){enabled=true;document.querySelector('#new-fields').hidden=false;document.querySelector('#save').textContent='공통 계정 변경'}}catch{out.textContent='연결하지 못했습니다.'}};</script>`),{headers:{...safe,'Content-Type':'text/html; charset=utf-8'}});
 if(p==='/shared-update'&&method==='POST'){
  if(!sameOrigin(req))return new Response('',{status:403,headers:safe});const b=await body(req);if(!b)return new Response('',{status:400,headers:safe});
  return room(env).fetch(internal('/shared/update','POST',JSON.stringify({session,username:b.get('username'),challenge:b.get('challenge'),proof:b.get('proof'),new_username:b.get('new_username'),new_verifier:b.get('new_verifier')})));
 }

 if(p==='/'&&method==='GET')return Response.redirect(new URL('/home',req.url),303);
 if(p==='/home'&&method==='GET')return new Response(dashboard,{headers:{...safe,'Content-Type':'text/html; charset=utf-8'}});
 if((p==='/device-role'||p==='/doorbell-peer')&&method==='GET'){
  const status=await room(env).fetch(internal('/status'));if(!status.ok)return new Response('',{status:503,headers:safe});
  const snapshot=await status.json();if(!snapshot.online)return new Response('',{status:503,headers:safe});
  const result=p==='/device-role'?snapshot.role:snapshot.peer;if(!result)return new Response('',{status:503,headers:safe});return response(result);
 }
 if(p==='/device-config'&&method==='GET')return new Response(html('M5Stack 연결 정보',`<p><a href="/home">← 기기 제어 화면</a></p><p>연결할 기기를 선택한 뒤 해당 기기의 설정 화면에 입력하세요. 기기마다 토큰이 다릅니다.</p><label>기기 용도<select id="role"><option value="wallpad">월패드</option><option value="doorbell">도어벨</option></select></label><button id="show">연결 정보 보기</button><button id="rotate" style="background:#edf3ee;color:#315b44">선택한 기기 토큰 재발급</button><textarea id="config" readonly aria-label="연결 정보"></textarea><button id="copy" style="background:#edf3ee;color:#315b44">복사</button><p id="status" role="status"></p><script>const c=document.querySelector('#config'),s=document.querySelector('#status'),role=document.querySelector('#role');role.onchange=()=>{c.value='';s.textContent=''};async function load(method){try{const r=await fetch('/api/device-config?role='+encodeURIComponent(role.value),{method});if(!r.ok)throw Error();const j=await r.json();c.value='중계 주소: '+j.url+'\\n기기 토큰: '+j.deviceToken;s.textContent=method==='POST'?'재발급했습니다. 선택한 기기는 새 토큰으로 다시 연결해야 합니다.':'연결 정보를 확인했습니다.'}catch{s.textContent='연결 정보를 불러오지 못했습니다.'}}document.querySelector('#show').onclick=()=>load('GET');document.querySelector('#rotate').onclick=()=>load('POST');document.querySelector('#copy').onclick=async()=>{try{await navigator.clipboard.writeText(c.value);s.textContent='복사했습니다.'}catch{s.textContent='연결 정보를 직접 선택해 복사하세요.'}};</script>`),{headers:{...safe,'Content-Type':'text/html; charset=utf-8'}});
 if(p==='/api/device-config'&&(method==='GET'||method==='POST')){
  if(method==='POST'&&!sameOrigin(req))return new Response('',{status:403,headers:safe});
  const u=new URL(req.url),role=u.searchParams.get('role')||'wallpad';if(!['wallpad','doorbell'].includes(role))return new Response('',{status:400,headers:safe});
  const x=await call(env,'/auth/details',{session,role,rotate:method==='POST'});if(x.status!==200)return new Response('',{status:401,headers:safe});
  return response({url:'wss://'+u.host+(role==='doorbell'?'/ws/doorbell':'/ws/device'),deviceToken:x.data.token});
 }
 if(p==='/ws/browser'&&method==='GET'){
  if(!sameOrigin(req)||req.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('',{status:403,headers:safe});
  return room(env).fetch(new Request('https://relay.internal/connect/browser',{headers:{Upgrade:'websocket'}}));
 }
 if(p==='/relay/status'&&method==='GET')return room(env).fetch(internal('/status'));
 if(method==='GET'||method==='POST'){
  if(method==='POST'&&!sameOrigin(req))return new Response('',{status:403,headers:safe});
  let data='';if(method==='POST'){const b=await body(req,p==='/ui-settings'||p==='/automations'||/^\/layout-(phone|tablet|computer|device[1-8])$/.test(p)?12000:1024);if(!b)return new Response('',{status:400,headers:safe});data=b.toString();}
  if(!validateRequest(method,p,data))return new Response('',{status:404,headers:safe});
  const header=req.headers.get('X-Kocom-Request');if(header&&!/^[a-z-]{1,40}$/.test(header))return new Response('',{status:400,headers:safe});
  return room(env).fetch(internal('/rpc','POST',JSON.stringify({method,path:p,body:data,headers:header?{'X-Kocom-Request':header}:{}})));
 }
 return new Response('지원하지 않는 요청입니다.',{status:404,headers:safe});
}};
