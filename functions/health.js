import { json } from './_lib/http.js';

export function onRequestGet({ env }) {
  const configured = Boolean(env.HUGO_CLIENT_ID && env.HUGO_CLIENT_SECRET && env.HUGO_API_TOKEN && env.HUGO_REDIRECT_URI && env.HUGO_RETURN_URL && env.SESSION_SECRET && env.WAGER_DB);
  return json({ ok: true, hugoMode: env.HUGO_MODE || 'test', configured });
}
