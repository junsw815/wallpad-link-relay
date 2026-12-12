import {makeSession,validSession,constantEqual} from './session.mjs';
const enc=new TextEncoder();
const b64=x=>btoa(String.fromCharCode(...x)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
async function hashPassword(password,salt){
 const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(salt),iterations:100000},key,256);
 return b64(new Uint8Array(bits));
}
const disabled=s=>typeof s!=='string'||s.length<8||s.length>256||s.startsWith('CHANGE_THIS_');
export async function setupStatus(storage,secret){if(disabled(secret))return 'unavailable';return (await storage.get('home-account'))?'ready':'setup';}
async function limit(storage,key,now){
 return storage.transaction(async tx=>{
  let x=await tx.get(key);if(!x||now-x.start>=300000||now<x.start)x={start:now,count:0};
  if(x.count>=8)return false;x.count++;await tx.put(key,x);return true;
 });
}
export async function setup(storage,secret,input,now=Date.now()){
 if(disabled(secret))return {status:503};
 if(await storage.get('home-account'))return {status:409};
 if(!await limit(storage,'setup-attempt',now))return {status:429};
 const supplied=typeof input.secret==='string'&&input.secret.length<=256?input.secret:'';
 if(!await constantEqual(secret,supplied))return {status:401};
 const user=typeof input.username==='string'?input.username.trim():'';const password=input.password;
 if(!user||user.length>32||typeof password!=='string'||password.length<12||password.length>128)return {status:400};
 const salt=random(),sessionSecret=random(),deviceToken=random(),passwordHash=await hashPassword(password,salt);
 const record={version:1,username:user,salt,passwordHash,sessionSecret,deviceToken};
 const created=await storage.transaction(async tx=>{if(await tx.get('home-account'))return false;await tx.put('home-account',record);await tx.delete('setup-attempt');return true;});
 return created?{status:200,deviceToken}:{status:409};
}
export async function login(storage,secret,input,now=Date.now()){
 if(disabled(secret))return {status:503};
 const record=await storage.get('home-account');if(!record)return {status:409};
 if(!await limit(storage,'login-attempt',now))return {status:429};
 const user=typeof input.username==='string'&&input.username.length<=32?input.username:'';
 const pass=typeof input.password==='string'&&input.password.length<=128?input.password:'';
 const hashed=await hashPassword(pass,record.salt);
 if(!await constantEqual(user,record.username)||!await constantEqual(hashed,record.passwordHash))return {status:401};
 await storage.delete('login-attempt');return {status:200,session:await makeSession(record.sessionSecret,now)};
}
async function sessionFingerprint(cookie){return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(cookie))));}
export async function authorize(storage,secret,cookie,now=Date.now()){
 if(disabled(secret))return false;const account=await storage.get('home-account');
 if(!account||!await validSession(account.sessionSecret,cookie,now))return false;
 const fingerprint=await sessionFingerprint(cookie),revoked=await storage.get('revoked-sessions')||[];
 return !revoked.some(x=>x.id===fingerprint&&x.until>now);
}
export async function logout(storage,secret,cookie,now=Date.now()){
 if(!await authorize(storage,secret,cookie,now))return false;
 const fingerprint=await sessionFingerprint(cookie);
 return storage.transaction(async tx=>{const account=await tx.get('home-account');if(!account||!await validSession(account.sessionSecret,cookie,now))return false;
  let revoked=(await tx.get('revoked-sessions')||[]).filter(x=>x.until>now);
  if(revoked.length>=128){account.sessionSecret=random();await tx.put('home-account',account);revoked=[];}
  else revoked.push({id:fingerprint,until:now+8*60*60*1000});
  await tx.put('revoked-sessions',revoked);return true;});
}
export async function deviceAuthorized(storage,secret,token,role='wallpad'){
 if(disabled(secret)||typeof token!=='string'||token.length>256||!['wallpad','doorbell'].includes(role))return false;
 const account=await storage.get('home-account');const expected=role==='wallpad'?account?.deviceToken:account?.doorbellToken;
 return typeof expected==='string'&&await constantEqual(expected,token);
}
export async function deviceDetails(storage,secret,cookie,rotate=false,role='wallpad'){
 if(!['wallpad','doorbell'].includes(role)||!await authorize(storage,secret,cookie))return null;
 return storage.transaction(async tx=>{const account=await tx.get('home-account');if(!account)return null;
 const key=role==='wallpad'?'deviceToken':'doorbellToken';
 if(rotate||!account[key]){account[key]=random();await tx.put('home-account',account);}return {token:account[key]};});
}

// The existing relay password stays intact for explicit recovery.  Shared mode
// never accepts that password as a normal login once it has been enabled.
export async function sharedStatus(storage,secret){
 if(disabled(secret))return false;
 return (await storage.get('home-account'))?.shared===true;
}
export async function sharedAttempt(storage,secret,now=Date.now()){
 return !disabled(secret)&&await limit(storage,'shared-login-attempt',now);
}
export async function sharedSuccess(storage,secret,now=Date.now()){
 if(!await sharedStatus(storage,secret))return null;
 const account=await storage.get('home-account');
 await storage.delete('shared-login-attempt');
 return makeSession(account.sessionSecret,now);
}
export async function enableShared(storage,secret,cookie){
 if(!await authorize(storage,secret,cookie))return false;
 return storage.transaction(async tx=>{const account=await tx.get('home-account');if(!account)return false;account.shared=true;await tx.put('home-account',account);return true;});
}
export async function recoverShared(storage,secret,input){
 if(disabled(secret)||!await constantEqual(secret,typeof input.secret==='string'?input.secret:''))return false;
 const previous=await login(storage,secret,input);if(previous.status!==200)return false;
 return storage.transaction(async tx=>{const account=await tx.get('home-account');if(!account)return false;account.shared=false;await tx.put('home-account',account);return true;});
}
export async function rotateSessions(storage){
 return storage.transaction(async tx=>{const account=await tx.get('home-account');if(!account)return false;account.sessionSecret=random();await tx.put('home-account',account);return true;});
}
export async function sharedChallengeAttempt(storage,secret,now=Date.now()){
 if(disabled(secret))return false;
 return storage.transaction(async tx=>{let x=await tx.get('shared-challenge-limit');
  if(!x||now-x.start>=60000||now<x.start)x={start:now,count:0};
  if(x.count>=30)return false;x.count++;await tx.put('shared-challenge-limit',x);return true;});
}
// Epochs are device-generated keyed digests. The epoch and session-secret
// rotation must be committed in one storage transaction before RPC is allowed.
export async function observeDeviceEpoch(storage,epoch){
 if(typeof epoch!=='string'||! /^[0-9a-f]{64}$/.test(epoch))return {ok:false,changed:false};
 return storage.transaction(async tx=>{
  const account=await tx.get('home-account');if(!account)return {ok:false,changed:false};
  const previous=await tx.get('device-auth-epoch'),changed=typeof previous==='string'&&previous!==epoch;
  if(changed){account.sessionSecret=random();await tx.put('home-account',account);}
  await tx.put('device-auth-epoch',epoch);return {ok:true,changed};
 });
}
