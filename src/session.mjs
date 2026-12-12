const enc = new TextEncoder();
function base64url(bytes) { return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''); }
function decode(value) {
  try { const s = value.replaceAll('-','+').replaceAll('_','/'); return Uint8Array.from(atob(s + '='.repeat((4-s.length%4)%4)), c=>c.charCodeAt(0)); }
  catch { return null; }
}
async function key(secret) { return crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']); }
export async function constantEqual(a,b) {
  const [x,y] = await Promise.all([crypto.subtle.digest('SHA-256',enc.encode(a)),crypto.subtle.digest('SHA-256',enc.encode(b))]);
  const A=new Uint8Array(x),B=new Uint8Array(y); let diff=0; for(let i=0;i<A.length;i++) diff |= A[i]^B[i]; return diff===0;
}
export async function makeSession(secret, now=Date.now()) {
  const payload=base64url(enc.encode(JSON.stringify({exp:now+8*60*60*1000,nonce:crypto.randomUUID()})));
  const sig=await crypto.subtle.sign('HMAC',await key(secret),enc.encode(payload));
  return payload+'.'+base64url(new Uint8Array(sig));
}
export async function validSession(secret, cookie, now=Date.now()) {
  if (!secret || typeof cookie!=='string' || cookie.length>1024) return false;
  const parts=cookie.split('.'); if(parts.length!==2) return false;
  const sig=decode(parts[1]),payload=decode(parts[0]); if(!sig || !payload) return false;
  if(!(await crypto.subtle.verify('HMAC',await key(secret),sig,enc.encode(parts[0])))) return false;
  try { const x=JSON.parse(new TextDecoder().decode(payload)); return Number.isSafeInteger(x.exp)&&x.exp>now&&x.exp<=now+8*60*60*1000; } catch { return false; }
}
export function sameOrigin(request) { const origin=request.headers.get('Origin'); return !!origin && origin===new URL(request.url).origin; }
export function sessionCookie(request) {
  const m=(request.headers.get('Cookie')||'').match(/(?:^|;\s*)__Host-kocom=([^;]+)/); return m?.[1]||'';
}
