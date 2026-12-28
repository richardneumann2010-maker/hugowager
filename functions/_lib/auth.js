import { json, error, randomId } from './http.js';

const encoder = new TextEncoder();
const issuer = 'https://www.hugosmp.net/oauth';
const apiBase = 'https://api.hugosmp.net';

function b64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function fromB64url(text) {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - text.length % 4) % 4);
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}
function cookieMap(request) {
  return Object.fromEntries((request.headers.get('cookie') || '').split(';').map(s => s.trim()).filter(Boolean).map(s => {
    const i = s.indexOf('='); return i < 0 ? [s, ''] : [s.slice(0, i), decodeURIComponent(s.slice(i + 1))];
  }));
}
async function hmacKey(secret) {
  if (!secret) throw new Error('SESSION_SECRET fehlt.');
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function signObject(value, secret) {
  const payload = b64url(encoder.encode(JSON.stringify(value)));
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(payload));
  return `${payload}.${b64url(new Uint8Array(signature))}`;
}
async function verifyObject(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  try {
    const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(sig), encoder.encode(payload));
    if (!valid) return null;
    return JSON.parse(new TextDecoder().decode(fromB64url(payload)));
  } catch { return null; }
}
export function cookieHeader(name, value, request, maxAge) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}
export function clearCookie(name, request) { return cookieHeader(name, '', request, 0); }
export async function sessionCookie(user, env, request) {
  return cookieHeader('hw_session', await signObject({ user, exp: Date.now() + 43200000 }, env.SESSION_SECRET), request, 43200);
}
export async function getSession(request, env) {
  const data = await verifyObject(cookieMap(request).hw_session, env.SESSION_SECRET);
  return data?.exp > Date.now() && data.user?.sub ? data : null;
}
export async function requireSession(request, env) {
  const session = await getSession(request, env);
  if (!session) return { response: error('Bitte zuerst mit HugoAuth anmelden.', 401) };
  if (session.user.mode !== (env.HUGO_MODE || 'test')) return { response: error('Der HugoAuth-Modus passt nicht zum HugoPay-Schlüssel.', 403) };
  return { session };
}
export function oauthConfig(env) {
  const base = env.PUBLIC_BASE_URL || '';
  return {
    clientId: env.HUGO_CLIENT_ID,
    clientSecret: env.HUGO_CLIENT_SECRET,
    redirectUri: env.HUGO_REDIRECT_URI || `${base}/auth/callback`,
    returnUrl: env.HUGO_RETURN_URL || `${base}/pay/return`,
    mode: env.HUGO_MODE || 'test',
  };
}
export function missingConfig(env, names) { return names.filter(name => !env[name]); }

export async function startLogin(request, env) {
  const missing = missingConfig(env, ['HUGO_CLIENT_ID', 'HUGO_CLIENT_SECRET', 'HUGO_REDIRECT_URI', 'SESSION_SECRET']);
  if (missing.length) return error(`Integration nicht eingerichtet. Es fehlen: ${missing.join(', ')}`, 503);
  const state = randomId(32); const nonce = randomId(32); const verifier = randomId(32);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
  const challenge = b64url(new Uint8Array(digest));
  const auth = new URL('https://www.hugosmp.net/oauth/authorize');
  auth.search = new URLSearchParams({ response_type: 'code', client_id: env.HUGO_CLIENT_ID, redirect_uri: oauthConfig(env).redirectUri, scope: 'openid', state, nonce, code_challenge: challenge, code_challenge_method: 'S256' });
  const stateCookie = await signObject({ state, nonce, verifier, iat: Date.now() }, env.SESSION_SECRET);
  return new Response(null, { status: 302, headers: { location: auth.toString(), 'cache-control': 'no-store', 'set-cookie': cookieHeader('hw_oauth_state', stateCookie, request, 600) } });
}

async function verifyIdToken(token, nonce, env) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Ungültiges HugoAuth-ID-Token.');
  const header = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('Ungültiger Signaturalgorithmus.');
  const keysResponse = await fetch(`${apiBase}/oauth/keys`);
  if (!keysResponse.ok) throw new Error('HugoAuth-Schlüssel konnten nicht geladen werden.');
  const keys = await keysResponse.json();
  const jwk = (keys.keys || []).find(key => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk) throw new Error('HugoAuth-Schlüsselkennung unbekannt.');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
  const audienceOk = claims.aud === env.HUGO_CLIENT_ID || (Array.isArray(claims.aud) && claims.aud.includes(env.HUGO_CLIENT_ID));
  if (!valid || claims.iss !== issuer || !audienceOk || !claims.sub || claims.exp <= Date.now() / 1000 || claims.nonce !== nonce || claims.mode !== (env.HUGO_MODE || 'test')) throw new Error('HugoAuth-ID-Token-Prüfung fehlgeschlagen.');
  return { sub: claims.sub, name: claims.preferred_username || claims.name || 'Spieler', uuid: claims.uuid, edition: claims.edition, mode: claims.mode };
}

export async function finishLogin(request, env) {
  const url = new URL(request.url);
  if (url.searchParams.has('error')) return error('HugoAuth-Anmeldung wurde abgelehnt.', 400);
  const code = url.searchParams.get('code'); const state = url.searchParams.get('state');
  const cookie = cookieMap(request).hw_oauth_state;
  const saved = await verifyObject(cookie, env.SESSION_SECRET);
  if (!saved || saved.state !== state || Date.now() - saved.iat > 600000 || !code) return error('HugoAuth state passt nicht oder ist abgelaufen. Bitte erneut anmelden.', 400);
  try {
    const auth = btoa(`${env.HUGO_CLIENT_ID}:${env.HUGO_CLIENT_SECRET}`);
    const response = await fetch(`${apiBase}/oauth/token`, { method: 'POST', headers: { authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: saved.verifier, redirect_uri: oauthConfig(env).redirectUri }) });
    const token = await response.json();
    if (!response.ok || !token.id_token) throw new Error('HugoAuth-Code konnte nicht eingelöst werden.');
    const user = await verifyIdToken(token.id_token, saved.nonce, env);
    const headers = new Headers({ location: '/', 'cache-control': 'no-store' });
    headers.append('set-cookie', await sessionCookie(user, env, request));
    headers.append('set-cookie', clearCookie('hw_oauth_state', request));
    return new Response(null, { status: 302, headers });
  } catch (e) { return error(e.message, 502); }
}

export function sessionResponse(request, env) {
  return getSession(request, env).then(session => json({ authenticated: Boolean(session), user: session?.user || null, mode: env.HUGO_MODE || 'test' }));
}
