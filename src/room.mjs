import * as auth from './setup_auth.mjs';
import {parseFrame,validateRequest,MAX_FRAME_BYTES,byteLength} from './protocol.mjs';
import {stateNotification,doorbellNotifications,lightNotificationText,heatingNotificationText,validSchedule,scheduleAllows} from './notification-events.mjs';
import {createVapid,buildPushRequest,validateSubscription} from './web-push.mjs';

// One isolated Durable Object per provisioned home. Devices and browsers are
// accepted only after authentication by the Worker in front of this object.
export class RelayRoom {
  constructor(ctx,env={}) {
    this.env=env; this.ctx=ctx; this.runtimeId=crypto.randomUUID();this.deviceMessages=0;this.pending=new Map(); this.state=new Map(); this.role=null; this.peer=null; this.doorbellRole=null; this.doorbellRoleAt=0; this.doorbellSyncAt=0; this.syncPending=false; this.syncAt=0; this.lastSeen=null; this.settingsTail=Promise.resolve();this.settingsQueued=0;
    // Preserve just the offline timestamp, not every state change.
    if(ctx.storage && ctx.blockConcurrencyWhile)ctx.blockConcurrencyWhile(async()=>{this.lastSeen=(await ctx.storage.get('last-seen'))??null;});
  }
  device() { return this.ctx.getWebSockets('device')[0] || null; }
  async epochReady() {
    if(!await auth.sharedStatus(this.ctx.storage,this.env.SETUP_SECRET))return true;
    const ws=this.device();if(!ws)return true; // offline has no device to control
    const verified=ws.deserializeAttachment()?.authEpoch;
    const ready=typeof verified==='string'&&verified===(await this.ctx.storage.get('device-auth-epoch'));
    if(!ready)this.requestSync(); // a fresh object/socket must actively request the epoch
    return ready;
  }

  doorbell() { return this.ctx.getWebSockets('doorbell')?.[0] || null; }
  linkedPeer() {
    if(this.doorbell()&&this.doorbellRole?.role==='doorbell')return {address:'',remote:true,connected:true,recognized:true,incompatible:false,doors:this.doorbellRole.doors.map(x=>({...x,ringAge:x.lastRing?Number(x.ringAge||0)+Math.max(0,Date.now()-this.doorbellRoleAt):0})),automations:this.doorbellRole.doorbellAutomations,controls:this.doorbellRole.doorbellControls===true};
    return this.peer;
  }
  broadcast(data) {
    const encoded=JSON.stringify(data); if(byteLength(encoded)>MAX_FRAME_BYTES) return;
    for(const ws of this.ctx.getWebSockets('browser')) { try {ws.send(encoded);} catch {} }
  }
  async vapid() {
    if(!this.vapidPromise)this.vapidPromise=(async()=>{let key=await this.ctx.storage.get('push-vapid');if(!key){key=await createVapid();await this.ctx.storage.put('push-vapid',key)}return key;})().catch(e=>{this.vapidPromise=null;throw e});
    return this.vapidPromise;
  }
  async notify(event) {
    const subscriptions=await this.ctx.storage.list({prefix:'push-sub:'});
    if(!subscriptions.size)return;
    const key=await this.vapid();
    let label={doorbell_house:'세대현관 알림이 왔어요.',doorbell_common:'공동현관 알림이 왔어요.',light:'조명 상태가 바뀌었어요.',heating_on:'난방이 켜졌어요.',heating_off:'난방이 꺼졌어요.',heating_away:'난방이 외출로 바뀌었어요.'}[event.type];
    if(!label)return;
    if(event.type==='light'||event.type.startsWith('heating_')){
      let settings=await this.ctx.storage.get('push-ui-names')||{};
      const device=this.device();
      if(device){try{const response=await this.downloadSettings(device);if(response.ok){settings=await response.json();await this.ctx.storage.put('push-ui-names',{rooms:Array.isArray(settings.rooms)?settings.rooms:[],lightNames:settings.lightNames||{}})}}catch{}}
      label=event.type==='light'?lightNotificationText(event,settings):heatingNotificationText(event,settings);
    }
    let attempted=0;const results=[];
    await Promise.all([...subscriptions].map(async([id,item])=>{
      if(!item.enabled?.includes(event.type)||!scheduleAllows(item.schedule))return;
      attempted++;
      try{const response=await fetch(await buildPushRequest(item.subscription,key,{title:'우리집 알림',body:label}));
        results.push(response.status);
        if(response.status===404||response.status===410)await this.ctx.storage.delete(id);
      }catch{results.push(0)/* Push failures must not interrupt wallpad state handling. */}
    }));
    await this.ctx.storage.put('push-last-event',{type:event.type,at:Date.now(),attempted,results});
  }
  // Socket attachments survive Durable Object hibernation. Keep only fields
  // needed for change detection, never whole device snapshots or secrets.
  rememberNotificationState(ws,msg) {
    if(!['light','climate'].includes(msg.domain)||typeof msg.id!=='string'||msg.id.length>96)return this.state.get(msg.id);
    const attachment=ws.deserializeAttachment?.()||{},states=attachment.notificationStates||{};
    const previous=states[msg.id]||this.state.get(msg.id);
    const compact={id:msg.id,domain:msg.domain,state:msg.state,mode:msg.mode,preset:msg.preset};
    const next={...states,[msg.id]:compact};
    if(JSON.stringify(next).length<1700)ws.serializeAttachment?.({...attachment,notificationStates:next});
    return previous;
  }
  rememberDoorbell(ws,key,doors,previous) {
    if(!Array.isArray(doors)||doors.length!==2||doors.some(x=>!Number.isSafeInteger(x?.lastRing)||x.lastRing<0))return [];
    const attachment=ws.deserializeAttachment?.()||{},stored=attachment[key];
    const baseline=Array.isArray(stored)?stored.map(lastRing=>({lastRing})):previous;
    ws.serializeAttachment?.({...attachment,[key]:doors.map(x=>x.lastRing)});
    return doorbellNotifications(baseline,doors);
  }
  snapshot() { const wall=this.device(),dev=wall||this.doorbell(); return {t:'snapshot',runtimeId:this.runtimeId,deviceMessages:this.deviceMessages,online:!!dev,lastSeen:dev?.deserializeAttachment()?.lastSeen??this.lastSeen,role:wall?this.role:this.doorbellRole,peer:wall?this.linkedPeer():null,states:wall?[...this.state.values()]:[]}; }
  requestSync() {
    const ws=this.device(); if(!ws)return;
    if(this.syncPending && Date.now()-this.syncAt<10000)return;
    this.syncPending=true;this.syncAt=Date.now();
    try {ws.send(JSON.stringify({t:'sync'}));} catch {this.syncPending=false;}
  }
  requestDoorbellSync(){const ws=this.doorbell();if(!ws||Date.now()-this.doorbellSyncAt<10000)return;this.doorbellSyncAt=Date.now();try{ws.send(JSON.stringify({t:'sync'}));}catch{this.doorbellSyncAt=0;}}
  async deviceRequest(dev,method,path,body,headers={}) {
    if(this.device()!==dev&&this.doorbell()!==dev)return new Response('Device offline',{status:503});
    if(this.pending.size>=8)return new Response('Busy',{status:429});
    const rid=crypto.randomUUID(),payload=JSON.stringify({t:'req',rid,m:method,p:path,b:body,h:headers});
    if(byteLength(payload)>MAX_FRAME_BYTES)return new Response('Too large',{status:413});
    return await new Promise(resolve=>{
      const timer=setTimeout(()=>{this.pending.delete(rid);resolve(new Response('Device timeout',{status:504}));},8000);
      this.pending.set(rid,{resolve,timer,socket:dev});try{dev.send(payload);}catch{clearTimeout(timer);this.pending.delete(rid);resolve(new Response('Device offline',{status:503}));}
    });
  }
  async withSettings(fn){
    if(this.settingsQueued>=4)return new Response('Busy',{status:429});
    ++this.settingsQueued;const previous=this.settingsTail;let release;this.settingsTail=new Promise(resolve=>{release=resolve;});
    try{await previous;return await fn();}finally{--this.settingsQueued;release();}
  }
  async uploadSettings(dev,form,kind='settings') {
    return this.withSettings(()=>this.uploadSettingsNow(dev,form,kind));
  }
  async uploadSettingsNow(dev,form,kind) {
    const fields=new URLSearchParams(form),values=fields.getAll('value');
    if(values.length!==1||[...fields.keys()].length!==1)return new Response('Invalid settings',{status:400});
    const bytes=new TextEncoder().encode(values[0]);
    if(!bytes.length||bytes.length>3900||bytes.includes(0))return new Response('Invalid settings',{status:400});
      for(let offset=0;offset<bytes.length;offset+=512){
        const chunk=bytes.subarray(offset,offset+512),encoded=btoa(String.fromCharCode(...chunk));
        const result=await this.deviceRequest(dev,'POST',`/${kind}-upload`,`${offset}:${bytes.length}:${encoded}`);
        const last=offset+chunk.length===bytes.length;
        if(result.status!==(last?200:202))return result;
      }
      return new Response(null,{status:200,headers:{'Cache-Control':'no-store'}});
  }
  async downloadSettings(dev,kind='settings') {
    return this.withSettings(()=>this.downloadSettingsNow(dev,kind));
  }
  async downloadSettingsNow(dev,kind) {
      const chunks=[];let offset=0,total=null;
      do {
        const result=await this.deviceRequest(dev,'POST',`/${kind}-download`,String(offset));
        if(!result.ok)return result;
        let part;try{part=await result.json();}catch{return new Response('Invalid settings response',{status:502});}
        if(!Number.isInteger(part.total)||part.total<1||part.total>3900||part.offset!==offset||
           (total!==null&&part.total!==total)||typeof part.data!=='string'||part.data.length>684)
          return new Response('Invalid settings response',{status:502});
        let binary;try{binary=atob(part.data);}catch{return new Response('Invalid settings response',{status:502});}
        if(!binary.length||binary.length>512||offset+binary.length>part.total)return new Response('Invalid settings response',{status:502});
        total=part.total;chunks.push(Uint8Array.from(binary,c=>c.charCodeAt(0)));offset+=binary.length;
      } while(offset<total);
      const bytes=new Uint8Array(total);let cursor=0;for(const chunk of chunks){bytes.set(chunk,cursor);cursor+=chunk.length;}
      let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);JSON.parse(text);}catch{return new Response('Invalid settings response',{status:502});}
      return new Response(text,{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  }
  async fetch(req) {
    const url=new URL(req.url);
    if(url.pathname==='/push/key'&&req.method==='GET')return Response.json({key:(await this.vapid()).publicKey},{headers:{'Cache-Control':'no-store'}});
    if(url.pathname==='/push/diagnostics'&&req.method==='GET') {
      const subscriptions=await this.ctx.storage.list({prefix:'push-sub:'});
      const enabled={};for(const item of subscriptions.values())for(const type of item.enabled||[])enabled[type]=(enabled[type]||0)+1;
      return Response.json({online:!!this.device(),role:this.role?.role||null,states:this.state.size,subscriptions:subscriptions.size,enabled,last:await this.ctx.storage.get('push-last-event')||null},{headers:{'Cache-Control':'no-store'}});
    }
    if(url.pathname==='/push/test'&&req.method==='POST'){
      let body;try{body=await req.json()}catch{return new Response('',{status:400})}
      if(!validateSubscription(body.subscription))return new Response('',{status:400});
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body.subscription.endpoint)));
      const id='push-sub:'+Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
      const item=await this.ctx.storage.get(id);if(!item)return new Response('',{status:404});
      let pushRequest;try{pushRequest=await buildPushRequest(item.subscription,await this.vapid(),{title:'우리집 알림',body:'시험 알림이 도착했어요.'})}
      catch(e){return Response.json({accepted:false,status:0,stage:'prepare',error:String(e?.name||'Error').slice(0,40)},{status:502,headers:{'Cache-Control':'no-store'}})}
      try{const response=await fetch(pushRequest);return Response.json({accepted:response.ok,status:response.status},{headers:{'Cache-Control':'no-store'}})}
      catch(e){return Response.json({accepted:false,status:0,stage:'send',error:String(e?.name||'Error').slice(0,40)},{status:502,headers:{'Cache-Control':'no-store'}})}
    }
    if(url.pathname==='/push/subscription'&&req.method==='POST'){
      let body;try{body=await req.json()}catch{return new Response('',{status:400})}
      if(!validateSubscription(body.subscription)||!validSchedule(body.schedule)||!Array.isArray(body.enabled)||body.enabled.length>6||
        body.enabled.some(x=>!['doorbell_house','doorbell_common','light','heating_on','heating_off','heating_away'].includes(x)))return new Response('',{status:400});
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body.subscription.endpoint)));
      const id='push-sub:'+Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
      if(!body.enabled.length){await this.ctx.storage.delete(id);return new Response(null,{status:204})}
      const existing=await this.ctx.storage.list({prefix:'push-sub:',limit:21});
      if(!existing.has(id)&&existing.size>=20)return new Response('',{status:429});
      await this.ctx.storage.put(id,{subscription:body.subscription,enabled:[...new Set(body.enabled)],schedule:body.schedule||null});
      return new Response(null,{status:204});
    }
    if(url.pathname==='/auth/status' && req.method==='GET')return Response.json({state:await auth.setupStatus(this.ctx.storage,this.env.SETUP_SECRET)});
    if(url.pathname==='/shared/status' && req.method==='GET')return Response.json({enabled:await auth.sharedStatus(this.ctx.storage,this.env.SETUP_SECRET)});
    if((url.pathname==='/recovery/challenge'||url.pathname==='/recovery/submit'||url.pathname==='/recovery/issue')&&req.method==='POST'){
      let input;try{input=await req.json();}catch{return new Response('',{status:400});}
      const secret=this.env.SETUP_SECRET;if(!await auth.sharedStatus(this.ctx.storage,secret))return new Response('',{status:403});
      if(url.pathname==='/recovery/issue'&&!await auth.authorize(this.ctx.storage,secret,input.session))return new Response('',{status:401});
      const device=this.device();if(!device||!await this.epochReady())return new Response('',{status:503});
      if(url.pathname==='/recovery/challenge'){
        if(!await auth.sharedChallengeAttempt(this.ctx.storage,secret))return new Response('',{status:429});
        return this.deviceRequest(device,'POST','/recovery-challenge','');
      }
      if(url.pathname==='/recovery/issue')return this.deviceRequest(device,'POST','/recovery-code','');
      if(!await auth.sharedAttempt(this.ctx.storage,secret))return new Response('',{status:429});
      if(typeof input.username!=='string'||!input.username||input.username.length>32||input.username.includes(':')||! /^[0-9a-f]{48}$/.test(input.nonce)||! /^HA1:[0-9a-f]{32}$/.test(input.verifier)||! /^[0-9a-f]{64}$/.test(input.proof))return new Response('',{status:400});
      const body=new URLSearchParams({nonce:input.nonce,username:input.username,verifier:input.verifier,proof:input.proof}).toString();
      const result=await this.deviceRequest(device,'POST','/recovery-submit',body);
      if(result.status===204){await auth.rotateSessions(this.ctx.storage);for(const ws of this.ctx.getWebSockets('browser'))try{ws.close(1008,'Account recovered')}catch{}}
      return result;
    }

    if(url.pathname==='/shared/recover'&&req.method==='POST'){
      let input;try{input=await req.json();}catch{return new Response('',{status:400});}
      if(!await auth.sharedAttempt(this.ctx.storage,this.env.SETUP_SECRET))return new Response('',{status:429});
      return (await auth.recoverShared(this.ctx.storage,this.env.SETUP_SECRET,input))?new Response(null,{status:204}):new Response('',{status:401});
    }
    if(url.pathname==='/shared/update'&&req.method==='POST'){
      let input;try{input=await req.json();}catch{return new Response('',{status:400});}
      const secret=this.env.SETUP_SECRET;
      if(!await auth.sharedStatus(this.ctx.storage,secret)||!await auth.authorize(this.ctx.storage,secret,input.session))return new Response('',{status:403});
      if(!await auth.sharedAttempt(this.ctx.storage,secret))return new Response('',{status:429});
      if(typeof input.username!=='string'||!input.username||input.username.length>32||typeof input.new_username!=='string'||!input.new_username||input.new_username.length>32||input.new_username.includes(':')||! /^[0-9a-f]{48}$/.test(input.challenge)||! /^[0-9a-f]{32}$/.test(input.proof)||! /^HA1:[0-9a-f]{32}$/.test(input.new_verifier))return new Response('',{status:400});
      const device=this.device();if(!device||!await this.epochReady())return new Response('',{status:503});
      const body=new URLSearchParams({username:input.username,challenge:input.challenge,proof:input.proof,new_username:input.new_username,new_verifier:input.new_verifier}).toString();
      const result=await this.deviceRequest(device,'POST','/shared-account-update',body);if(result.status===204)await auth.rotateSessions(this.ctx.storage);return result;
    }
    if((url.pathname==='/shared/challenge'||url.pathname==='/shared/verify') && req.method==='POST'){
      let input;try{input=await req.json();}catch{return new Response('',{status:400});}
      const secret=this.env.SETUP_SECRET,link=input.operation==='link';
      if(!link&&input.operation!=='login')return new Response('',{status:400});
      if(link&&!await auth.authorize(this.ctx.storage,secret,input.session))return new Response('',{status:401});
      if(!link&&!await auth.sharedStatus(this.ctx.storage,secret))return new Response('',{status:403});
      const device=this.device();if(!device||!await this.epochReady())return new Response('',{status:503});
      if(url.pathname==='/shared/challenge'){if(!await auth.sharedChallengeAttempt(this.ctx.storage,secret))return new Response('',{status:429});return this.deviceRequest(device,'POST','/shared-login-challenge','');}
      if(!await auth.sharedAttempt(this.ctx.storage,secret))return new Response('',{status:429});
      if(typeof input.username!=='string'||input.username.length>32||!input.username||! /^[0-9a-f]{48}$/.test(input.challenge)||! /^[0-9a-f]{32}$/.test(input.proof))return new Response('',{status:400});
      const body=new URLSearchParams({username:input.username,challenge:input.challenge,proof:input.proof}).toString();
      const verified=await this.deviceRequest(device,'POST','/shared-login-verify',body);
      if(verified.status!==204)return new Response('',{status:verified.status});
      if(link)return Response.json({enabled:await auth.enableShared(this.ctx.storage,secret,input.session)});
      const session=await auth.sharedSuccess(this.ctx.storage,secret);return session?Response.json({session}):new Response('',{status:403});
    }
    if(url.pathname.startsWith('/auth/') && req.method==='POST') {
      let body;try{body=await req.json();}catch{return new Response('',{status:400});}
      const secret=this.env.SETUP_SECRET;
      if(url.pathname==='/auth/setup'){const x=await auth.setup(this.ctx.storage,secret,body);return Response.json(x,{status:x.status});}
      if(url.pathname==='/auth/login'){const x=await auth.login(this.ctx.storage,secret,body);return Response.json(x,{status:x.status});}
      if(url.pathname==='/auth/verify'){if(!await this.epochReady())return Response.json({ok:false,pending:true});return Response.json({ok:await auth.authorize(this.ctx.storage,secret,body.session)});}
      if(url.pathname==='/auth/logout')return Response.json({ok:await auth.logout(this.ctx.storage,secret,body.session)});
      if(url.pathname==='/auth/device')return Response.json({ok:await auth.deviceAuthorized(this.ctx.storage,secret,body.token,body.role||'wallpad')});
      if(url.pathname==='/auth/details'){const role=body.role||'wallpad';const x=await auth.deviceDetails(this.ctx.storage,secret,body.session,body.rotate===true,role);if(x && body.rotate===true){for(const ws of this.ctx.getWebSockets(role==='doorbell'?'doorbell':'device'))ws.close(1008,'Device token rotated');}return x?Response.json(x):new Response('',{status:401});}
      return new Response('',{status:404});
    }
    if(url.pathname==='/login-attempt' && req.method==='POST') {
      let body; try {body=await req.json();} catch{return new Response('',{status:400});}
      const now=Date.now(), item=await this.ctx.storage.get('login-limit')||{start:now,count:0};
      if(now-item.start>=300000 || now<item.start){item.start=now;item.count=0;}
      if(item.count>=8)return new Response('',{status:429});
      if(body.ok!==1){item.count++;await this.ctx.storage.put('login-limit',item);return new Response('',{status:401});}
      await this.ctx.storage.delete('login-limit');return new Response(null,{status:204});
    }
    if(url.pathname==='/connect/device' || url.pathname==='/connect/doorbell' || url.pathname==='/connect/browser') {
      if(req.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('WebSocket required',{status:426});
      const type=url.pathname.endsWith('/device')?'device':url.pathname.endsWith('/doorbell')?'doorbell':'browser';
      const pair=new WebSocketPair(); const [client,server]=Object.values(pair);
      if(type==='device') { for(const old of this.ctx.getWebSockets('device')) old.close(1008,'Replaced'); this.state.clear();this.role=null;this.peer=null;this.syncPending=false; }
      if(type==='doorbell'){for(const old of this.ctx.getWebSockets('doorbell'))old.close(1008,'Replaced');this.doorbellRole=null;this.doorbellSyncAt=0;}
      this.ctx.acceptWebSocket(server,[type]);server.serializeAttachment({type,lastSeen:type==='device'?Date.now():null});
      if(type==='device') {this.lastSeen=Date.now();this.broadcast({t:'online',online:true,lastSeen:this.lastSeen});this.requestSync();}
      else if(type==='doorbell'){if(!this.device())this.broadcast({t:'online',online:true,lastSeen:Date.now()});this.requestDoorbellSync();}
      else { server.send(JSON.stringify(this.snapshot())); this.requestSync();this.requestDoorbellSync(); }
      return new Response(null,{status:101,webSocket:client});
    }
    if(url.pathname==='/status' && req.method==='GET') {if(this.device() && !this.role)this.requestSync();if(this.doorbell()&&!this.doorbellRole)this.requestDoorbellSync();return Response.json(this.snapshot(),{headers:{'Cache-Control':'no-store'}});}
    if(url.pathname==='/rpc' && req.method==='POST') {
      let input;try { input=await req.json(); } catch {return new Response('Bad request',{status:400});}
      if(!validateRequest(input.method,input.path,input.body || ''))return new Response('Not allowed',{status:403});
      if(!await this.epochReady())return new Response('Authentication synchronization pending',{status:503});
      const peerPath=input.path==='/peer/doorbell-action'||input.path==='/peer/doorbell-automation';
      const dev=peerPath?this.doorbell():(this.device()||this.doorbell());if(!dev)return new Response('Device offline',{status:503});
      if(input.path==='/ui-settings'||input.path==='/automations'||/^\/layout-(phone|tablet|computer|device[1-8])$/.test(input.path)){
        const kind=input.path.startsWith('/layout-')?input.path.slice(1):input.path==='/automations'?'automations':'settings';
        return input.method==='POST'?this.uploadSettings(dev,input.body||'',kind):this.downloadSettings(dev,kind);
      }
      return this.deviceRequest(dev,input.method,peerPath?input.path.slice(5):input.path,input.body||'',input.headers||{});
    }
    return new Response('Not found',{status:404});
  }
  async webSocketMessage(ws, raw) {
    const type=ws.deserializeAttachment()?.type;if(type!=='device'&&type!=='doorbell')return;
    const msg=parseFrame(raw);if(!msg)return;
    ++this.deviceMessages;
    if(type==='device'&&msg.t==='auth-epoch'){
      if(this.device()!==ws)return;
      const result=await auth.observeDeviceEpoch(this.ctx.storage,msg.value);if(!result.ok)return;
      const attachment=ws.deserializeAttachment()||{};ws.serializeAttachment({...attachment,authEpoch:msg.value});
      if(result.changed)for(const client of this.ctx.getWebSockets('browser'))try{client.close(1008,'Account changed')}catch{}
      return;
    }
    if(type==='device'&&await auth.sharedStatus(this.ctx.storage,this.env.SETUP_SECRET)&&!await this.epochReady())return;
    // After hibernation in-memory state is empty; one coalesced sync restores it.
    if(type==='device'&&!this.role && msg.t!=='sync-end')this.requestSync();
    if(type==='doorbell'&&!this.doorbellRole && msg.t!=='sync-end')this.requestDoorbellSync();
    if(type==='device')this.lastSeen=Date.now();
    const attachment=ws.deserializeAttachment();
    if(type==='device'&&(!attachment.lastSeen || this.lastSeen-attachment.lastSeen>=30000))ws.serializeAttachment?.({...attachment,lastSeen:this.lastSeen});
    if(msg.t==='res' && typeof msg.rid==='string') {
      const pending=this.pending.get(msg.rid); if(!pending||pending.socket!==ws)return;
      clearTimeout(pending.timer);this.pending.delete(msg.rid);
      const status=Number.isInteger(msg.status)&&msg.status>=200&&msg.status<=599?msg.status:502;
      pending.resolve(new Response(status===204||status===304?null:String(msg.body||''),{status,headers:{'Content-Type':msg.contentType==='application/json'?'application/json':'text/plain','Cache-Control':'no-store'}}));return;
    }
    if(type==='doorbell'){
      if(msg.t==='role'&&msg.value?.role==='doorbell'&&Array.isArray(msg.value.doors)&&msg.value.doors.length===2&&
         msg.value.doors.every(x=>x&&[true,false,null].includes(x.ring)&&Number.isSafeInteger(x.lastRing)&&x.lastRing>=0&&Number.isSafeInteger(x.ringAge)&&x.ringAge>=0)){
        const events=this.rememberDoorbell(ws,'notificationRings',msg.value.doors,this.doorbellRole?.doors);
        this.doorbellRole=msg.value;this.doorbellRoleAt=Date.now();if(this.device())this.broadcast({t:'doorbell-peer',value:this.linkedPeer()});else this.broadcast({t:'role',value:this.doorbellRole});
        for(const event of events)await this.notify(event);}
      return;
    }
    if(msg.t==='sync-end'){this.syncPending=false;this.broadcast({t:'sync-end',lastSeen:this.lastSeen});return;}
    if(msg.t==='state' && typeof msg.id==='string' && msg.id.length<128){const event=stateNotification(this.rememberNotificationState(ws,msg),msg);this.state.set(msg.id,msg);this.broadcast(msg);if(event)await this.notify(event);return;}
    if(msg.t==='role'){const events=msg.value?.role==='doorbell'?this.rememberDoorbell(ws,'notificationRings',msg.value.doors,this.role?.doors):[];this.role=msg.value;this.broadcast(msg);for(const event of events)await this.notify(event);return;}
    if(msg.t==='doorbell-peer'){const events=this.rememberDoorbell(ws,'notificationPeerRings',msg.value?.doors,this.peer?.doors);this.peer=msg.value;this.broadcast({t:'doorbell-peer',value:this.linkedPeer()});if(!this.doorbell())for(const event of events)await this.notify(event);}
  }
  async webSocketClose(ws) {
    if(ws.deserializeAttachment()?.type==='doorbell'){
      const current=this.doorbell();if(current&&current!==ws)return;
      this.doorbellRole=null;this.doorbellSyncAt=0;
      for(const [rid,pending] of this.pending)if(pending.socket===ws){clearTimeout(pending.timer);pending.resolve(new Response('Device offline',{status:503}));this.pending.delete(rid);}
      if(this.device())this.broadcast({t:'doorbell-peer',value:this.linkedPeer()});else this.broadcast({t:'online',online:false,lastSeen:Date.now()});return;
    }
    if(ws.deserializeAttachment()?.type==='device') {
      // A stale close from a replaced connection must not clear the new one.
      const current=this.device(); if(current && current!==ws)return;
      const attached=ws.deserializeAttachment()?.lastSeen??null;
      this.lastSeen=this.lastSeen===null?attached:(attached===null?this.lastSeen:Math.max(this.lastSeen,attached));
      if(this.ctx.storage && this.lastSeen!==null)await this.ctx.storage.put('last-seen',this.lastSeen);
      this.state.clear();this.role=null;this.peer=null;this.syncPending=false;
      for(const [rid,pending] of this.pending)if(pending.socket===ws){clearTimeout(pending.timer);pending.resolve(new Response('Device offline',{status:503}));this.pending.delete(rid);}
      if(this.doorbell()){this.broadcast(this.snapshot());if(!this.doorbellRole)this.requestDoorbellSync();}
      else this.broadcast({t:'online',online:false,lastSeen:this.lastSeen});
    }
  }
  async webSocketError(ws) { await this.webSocketClose(ws); }
}
