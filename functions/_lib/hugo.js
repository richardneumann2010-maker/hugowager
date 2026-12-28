const apiBase = 'https://api.hugosmp.net';

export async function hugoApi(env, path, { method = 'GET', body } = {}) {
  if (!env.HUGO_API_TOKEN) throw Object.assign(new Error('HUGO_API_TOKEN fehlt in Cloudflare-Secrets.'), { status: 503 });
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: { authorization: `Bearer ${env.HUGO_API_TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 1000) }; }
  if (!response.ok) throw Object.assign(new Error(data?.error?.message || data?.message || `HugoSMP API: HTTP ${response.status}`), { status: response.status });
  return data;
}

export async function createPayment(env, { order, payer, amount, pot, kit }) {
  const returnUrl = env.HUGO_RETURN_URL;
  if (!returnUrl) throw Object.assign(new Error('HUGO_RETURN_URL fehlt in Cloudflare-Variablen.'), { status: 503 });
  return hugoApi(env, '/v1/payments', { method: 'POST', body: { order, payer, amount, to: 'open', pot, title: `HugoWager ${kit}`, return_url: returnUrl, hold_hours: 48 } });
}
