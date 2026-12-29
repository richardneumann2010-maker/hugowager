import { assertSameOrigin, error, json, randomId, readJson } from './http.js';
import { requireSession } from './auth.js';
import { getWager, refresh } from './wagers.js';

const columns = 'id, sender_name, message, created_at';

function chatFailure(e, fallback) {
  if (/no such table:\s*wager_messages/i.test(String(e?.message || ''))) {
    return error('Die Chat-Tabelle fehlt in D1. Führe migrations/0002_wager_chat.sql in deiner WAGER_DB aus.', 503);
  }
  return error(fallback, e?.status || 502);
}

async function activeParticipant(request, env, id) {
  const auth = await requireSession(request, env);
  if (auth.response) return { response: auth.response };

  const db = env.WAGER_DB;
  let wager = await getWager(db, id);
  if (!wager) return { response: error('Wager nicht gefunden.', 404) };
  if (!wager.players.some(player => player.sub === auth.session.user.sub)) {
    return { response: error('Nur die beiden Wager-Teilnehmer können diesen Chat öffnen.', 403) };
  }
  if (wager.players.length !== 2) {
    return { response: error('Der Chat öffnet sich, sobald beide Spieler beigetreten sind.', 409) };
  }

  // An open wager with two players may just have received its second payment.
  if (wager.status === 'open') {
    await refresh(env, db, wager);
    wager = await getWager(db, id);
  }
  if (wager.status !== 'active' || wager.paymentStates.length !== 2 || !wager.paymentStates.every(state => state === 'held')) {
    return { response: error('Der Chat öffnet sich erst, wenn beide HugoPay-Zahlungen bestätigt sind.', 409) };
  }
  return { db, wager, session: auth.session };
}

export async function getChat(request, env, id) {
  try {
    const access = await activeParticipant(request, env, id);
    if (access.response) return access.response;
    const result = await access.db.prepare(
      `SELECT ${columns} FROM (
         SELECT ${columns} FROM wager_messages WHERE wager_id = ? ORDER BY created_at DESC, id DESC LIMIT 100
       ) ORDER BY created_at ASC, id ASC`
    ).bind(id).all();
    return json({ messages: result.results || [] });
  } catch (e) {
    return chatFailure(e, 'Chat konnte nicht geladen werden.');
  }
}

export async function sendChatMessage(request, env, id) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  try {
    const access = await activeParticipant(request, env, id);
    if (access.response) return access.response;
    let data;
    try { data = await readJson(request); } catch (e) { return error(e.message, 400); }
    const message = typeof data.message === 'string' ? data.message.trim() : '';
    if (!message || message.length > 500) return error('Nachrichten müssen zwischen 1 und 500 Zeichen lang sein.', 400);

    const cutoff = new Date(Date.now() - 10000).toISOString();
    const recent = await access.db.prepare(
      'SELECT COUNT(*) AS count FROM wager_messages WHERE wager_id = ? AND sender_sub = ? AND created_at > ?'
    ).bind(id, access.session.user.sub, cutoff).first();
    if (Number(recent?.count || 0) >= 5) return error('Bitte kurz warten, bevor du weitere Nachrichten sendest.', 429);

    const latest = await getWager(access.db, id);
    if (latest?.status !== 'active') return error('Der Wager-Chat ist nicht mehr offen.', 409);

    const item = {
      id: randomId(12),
      sender_sub: access.session.user.sub,
      sender_name: access.session.user.name,
      message,
      created_at: new Date().toISOString(),
    };
    await access.db.prepare(
      'INSERT INTO wager_messages (id, wager_id, sender_sub, sender_name, message, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(item.id, id, item.sender_sub, item.sender_name, item.message, item.created_at).run();
    return json({ message: { id: item.id, sender_name: item.sender_name, message: item.message, created_at: item.created_at } }, 201);
  } catch (e) {
    return chatFailure(e, 'Nachricht konnte nicht gesendet werden.');
  }
}
