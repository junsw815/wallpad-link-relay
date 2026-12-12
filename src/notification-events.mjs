// Classify observed changes only. A first observation establishes a baseline,
// including after an object wakes or a device reconnects; it is not an event.
export function stateNotification(previous, current) {
  if (!previous || !current || previous.id !== current.id) return null;
  if (current.domain === 'light' && ['ON', 'OFF'].includes(previous.state) &&
      ['ON', 'OFF'].includes(current.state) && previous.state !== current.state)
    return {type: 'light', id: current.id, name: current.name, state: current.state};
  if (current.domain !== 'climate') return null;
  if (['HEAT', 'OFF'].includes(previous.mode) && ['HEAT', 'OFF'].includes(current.mode) && previous.mode !== current.mode)
    return {type: current.mode === 'OFF' ? 'heating_off' : current.preset === 'AWAY' ? 'heating_away' : 'heating_on', id: current.id, name: current.name};
  if (current.mode === 'HEAT' && previous.mode === 'HEAT' &&
      ['HOME', 'AWAY'].includes(previous.preset) && ['HOME', 'AWAY'].includes(current.preset) && previous.preset !== current.preset)
    return {type: current.preset === 'AWAY' ? 'heating_away' : 'heating_on', id: current.id, name: current.name};
  return null;
}

// Ring timestamps are device uptime values, not global timestamps. A decrease
// signals reboot and must not trigger an alert from an old baseline.
export function doorbellNotifications(previous, current) {
  if (!Array.isArray(previous) || !Array.isArray(current)) return [];
  return ['house', 'common'].flatMap((side, index) => {
    const a = previous[index], b = current[index];
    if (!a || !b || !Number.isSafeInteger(a.lastRing) || !Number.isSafeInteger(b.lastRing)) return [];
    if (b.lastRing <= 0 || b.lastRing <= a.lastRing) return [];
    return [{type: side === 'house' ? 'doorbell_house' : 'doorbell_common'}];
  });
}

function subjectParticle(value) {
  const last=value.codePointAt(value.length-1);
  if(last>=48&&last<=57)return '013678'.includes(String.fromCodePoint(last))?'이':'가';
  return last>=0xac00&&last<=0xd7a3&&(last-0xac00)%28!==0?'이':'가';
}

export function lightNotificationText(event, settings={}) {
  const match=/^light\/Room (\d+) Light (\d+)$/.exec(event?.id||'');
  if(!match||!['ON','OFF'].includes(event.state))return '조명 상태가 바뀌었어요.';
  const room=Array.isArray(settings.rooms)&&typeof settings.rooms[+match[1]]==='string'?settings.rooms[+match[1]].trim():'';
  const configured=settings.lightNames&&typeof settings.lightNames[event.id]==='string'?settings.lightNames[event.id].trim():'';
  const name=(room||'Room '+match[1])+' '+(configured||'조명 '+match[2]);
  return name+subjectParticle(name)+(event.state==='ON'?' 켜졌어요.':' 꺼졌어요.');
}

export function heatingNotificationText(event,settings={}) {
  const m=/^climate\/Room (\d+) Heater$/.exec(event?.id||'');
  const name=m&&typeof settings.rooms?.[+m[1]]==='string'&&settings.rooms[+m[1]].trim()|| (m?'Room '+m[1]:'해당 방');
  return name+' 난방이 '+({heating_on:'켜졌어요.',heating_off:'꺼졌어요.',heating_away:'외출로 바뀌었어요.'}[event.type]||'변경됐어요.');
}
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
export function validSchedule(s){
 if(s==null)return true;
 if(typeof s!=='object'||typeof s.tz!=='string'||s.tz.length>80)return false;
 try{new Intl.DateTimeFormat('en',{timeZone:s.tz}).format(0)}catch{return false}
 return ['allow','quiet'].every(k=>s[k]===null||Array.isArray(s[k])&&s[k].length===2&&s[k].every(x=>clock.test(x))&&s[k][0]!==s[k][1]);
}
export function scheduleAllows(s,now=Date.now()){
 if(!s)return true;if(!validSchedule(s))return false;
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:s.tz,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const hour=parts.find(x=>x.type==='hour').value,minute=parts.find(x=>x.type==='minute').value,t=hour+':'+minute;
 const inside=a=>a&&(a[0]<a[1]?t>=a[0]&&t<a[1]:t>=a[0]||t<a[1]);
 return (!s.allow||inside(s.allow))&&(!s.quiet||!inside(s.quiet));
}
