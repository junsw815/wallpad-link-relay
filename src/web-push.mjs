// RFC 8291 (aes128gcm) and RFC 8292 (VAPID). No device secrets in payloads.
const enc=new TextEncoder();
const concat=(...parts)=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){out.set(p,i);i+=p.length}return out};
export const b64u=bytes=>btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
export function from64(value){if(typeof value!=='string'||!/^[\w-]+$/.test(value))throw Error('invalid base64url');return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((value.length+3)%4)),c=>c.charCodeAt(0))}
export function validateSubscription(s){
 try {
  const u=new URL(s.endpoint), host=u.hostname.toLowerCase();
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||s.endpoint.length>2048||
    !(host==='fcm.googleapis.com'||host==='updates.push.services.mozilla.com'||host==='web.push.apple.com'||host.endsWith('.push.apple.com')))return false;
  const pk=from64(s.keys.p256dh),auth=from64(s.keys.auth);
  return pk.length===65&&pk[0]===4&&auth.length===16;
 }catch{return false}
}
async function hkdf(ikm,salt,info,length){
 const k=await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']);
 return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},k,length*8));
}
export async function createVapid(){
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 return {publicKey:b64u(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey))),privateJwk:await crypto.subtle.exportKey('jwk',pair.privateKey)};
}
export async function buildPushRequest(subscription,vapid,message,now=Date.now()){
 if(!validateSubscription(subscription))throw Error('invalid subscription');
 const receiver=from64(subscription.keys.p256dh),auth=from64(subscription.keys.auth);
 const sender=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
 const senderPub=new Uint8Array(await crypto.subtle.exportKey('raw',sender.publicKey));
 const receiverKey=await crypto.subtle.importKey('raw',receiver,{name:'ECDH',namedCurve:'P-256'},false,[]);
 const secret=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:receiverKey},sender.privateKey,256));
 const ikm=await hkdf(secret,auth,concat(enc.encode('WebPush: info\0'),receiver,senderPub),32);
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const cek=await hkdf(ikm,salt,enc.encode('Content-Encoding: aes128gcm\0'),16);
 const nonce=await hkdf(ikm,salt,enc.encode('Content-Encoding: nonce\0'),12);
 const plaintext=concat(enc.encode(JSON.stringify(message)),new Uint8Array([2]));
 if(plaintext.length>3000)throw Error('payload too large');
 const key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
 const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},key,plaintext));
 const body=concat(salt,new Uint8Array([0,0,16,0,65]),senderPub,encrypted);
 const aud=new URL(subscription.endpoint).origin;
 const header=b64u(enc.encode(JSON.stringify({typ:'JWT',alg:'ES256'})));
 const claims=b64u(enc.encode(JSON.stringify({aud,exp:Math.floor(now/1000)+3600,sub:'https://example.com/'})));
 const signing=await crypto.subtle.importKey('jwk',vapid.privateJwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const signature=new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},signing,enc.encode(header+'.'+claims)));
 // Workers before the fetch_redirect_error flag reject the "error" mode.
 // Manual still prevents forwarding credentials/body to a redirected host.
 return new Request(subscription.endpoint,{method:'POST',headers:{Authorization:'vapid t='+header+'.'+claims+'.'+b64u(signature)+', k='+vapid.publicKey,'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream','TTL':'60','Urgency':'normal'},body,redirect:'manual'});
}
