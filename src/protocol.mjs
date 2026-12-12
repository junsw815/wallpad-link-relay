// Shared limits for the relay. A response does not imply a physical action succeeded.
export const MAX_FRAME_BYTES = 2048;
export const MAX_BODY_BYTES = 1024;
export const MAX_SETTINGS_BODY_BYTES = 12000;
export const MAX_PATH_BYTES = 256;
const encoder = new TextEncoder();
export const byteLength = value => encoder.encode(value).byteLength;

// Remote control is deliberately allowlisted; credentials and firmware management
// are never exported by this initial relay protocol.
const layoutPaths=['/layout-phone','/layout-tablet','/layout-computer',...Array.from({length:8},(_,i)=>'/layout-device'+(i+1))];
const readPaths = new Set([...layoutPaths,'/device-role', '/doorbell-peer', '/ui-settings', '/automations', '/wallpad-timers', '/poll-settings', '/room-layout', '/device-health']);
const writePaths = new Set([...layoutPaths,'/doorbell-action', '/doorbell-automation', '/peer/doorbell-action', '/peer/doorbell-automation', '/doorbell-peer', '/ui-settings', '/automations', '/wallpad-timers', '/poll-settings', '/room-layout']);
const entity = /^\/(?:light|climate|fan|valve|switch|select|button|number)\/[^/?#]{1,100}\/(?:turn_on|turn_off|toggle|set|press|open|close|stop)$/;
export function validateRequest(method, path, body = '') {
  if (typeof method !== 'string' || typeof path !== 'string' || typeof body !== 'string') return false;
  const limit=method==='POST' && (path==='/ui-settings'||path==='/automations'||layoutPaths.includes(path))?MAX_SETTINGS_BODY_BYTES:MAX_BODY_BYTES;
  if (byteLength(path) > MAX_PATH_BYTES || byteLength(body) > limit || /[\r\n\0]/.test(path)) return false;
  if (method === 'GET') return body === '' && readPaths.has(path);
  return method === 'POST' && (writePaths.has(path) || entity.test(path));
}
export function parseFrame(raw) {
  if (typeof raw !== 'string' || byteLength(raw) > MAX_FRAME_BYTES) return null;
  try { const value = JSON.parse(raw); return value && typeof value === 'object' && !Array.isArray(value) ? value : null; }
  catch { return null; }
}
