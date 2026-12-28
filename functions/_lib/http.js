export function json(data, status = 200, extra = {}) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store', ...extra } });
}

export function error(message, status = 400) {
  return json({ error: message }, status);
}

export async function readJson(request) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 20000) throw new Error('Anfrage zu groß.');
  try { return await request.json(); } catch { throw new Error('Ungültige JSON-Anfrage.'); }
}

export function assertSameOrigin(request) {
  const origin = request.headers.get('origin');
  return !origin || origin === new URL(request.url).origin;
}

export function randomId(bytes = 16) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(data, b => b.toString(16).padStart(2, '0')).join('');
}
