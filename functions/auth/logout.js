import { clearCookie } from '../_lib/auth.js';
import { assertSameOrigin, error, json } from '../_lib/http.js';

export function onRequestPost({ request }) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const headers = new Headers(); headers.append('set-cookie', clearCookie('hw_session', request));
  return json({ ok: true }, 200, Object.fromEntries(headers));
}
