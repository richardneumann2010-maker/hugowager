export function onRequestGet({ request }) {
  const url = new URL(request.url);
  url.pathname = '/';
  url.search = '?payment_return=1';
  return Response.redirect(url.toString(), 302);
}
