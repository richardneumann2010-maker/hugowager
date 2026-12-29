import { assertSameOrigin, error, json, randomId, readJson } from './http.js';
import { requireSession } from './auth.js';

const ownerName = 'sirrichardthc';

export async function roleFor(db, user) {
  if (String(user?.name || '').toLocaleLowerCase('en-US') === ownerName) return 'owner';
  const row = await db.prepare(
    'SELECT player_name, user_sub FROM staff_roles WHERE user_sub = ? OR (user_sub IS NULL AND player_name = ? COLLATE NOCASE) LIMIT 1'
  ).bind(user.sub, user.name).first();
  if (!row) return null;
  if (!row.user_sub) {
    const claim = await db.prepare(
      'UPDATE staff_roles SET user_sub = ? WHERE player_name = ? COLLATE NOCASE AND user_sub IS NULL'
    ).bind(user.sub, row.player_name).run();
    if (!claim.meta?.changes) return null;
  } else if (row.user_sub !== user.sub) return null;
  return 'moderator';
}

export async function createDisputeTicket(db, wager) {
  const existing = await db.prepare('SELECT id FROM tickets WHERE wager_id = ?').bind(wager.id).first();
  if (existing) return existing.id;
  const id = `dispute_${wager.id}`;
  const now = new Date().toISOString();
  const subject = `Ergebnisstreit · ${wager.kit} · ${wager.id}`;
  const statements = [
    db.prepare(
      "INSERT OR IGNORE INTO tickets (id, wager_id, subject, created_by_sub, created_by_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)"
    ).bind(id, wager.id, subject, wager.players[0].sub, wager.players[0].name, now, now),
    ...wager.players.map(player => db.prepare(
      'INSERT OR IGNORE INTO ticket_participants (ticket_id, user_sub, player_name) VALUES (?, ?, ?)'
    ).bind(id, player.sub, player.name)),
    db.prepare(
      'INSERT OR IGNORE INTO ticket_messages (id, ticket_id, sender_sub, sender_name, message, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(`dispute_message_${wager.id}`, id, 'system', 'HugoWager', 'Beide Spieler haben unterschiedliche Gewinner bestätigt. Schreibt hier, um den Streit mit dem Owner oder einem Moderator zu klären.', now),
  ];
  await db.batch(statements);
  return id;
}

async function ticketAccess(db, ticketId, user) {
  const role = await roleFor(db, user);
  if (role) return role;
  const participant = await db.prepare(
    'SELECT 1 AS allowed FROM ticket_participants WHERE ticket_id = ? AND user_sub = ?'
  ).bind(ticketId, user.sub).first();
  return participant ? 'participant' : null;
}

async function markRead(db, ticketId, userSub) {
  const now = new Date().toISOString();
  await db.prepare(
    'INSERT INTO ticket_reads (ticket_id, user_sub, read_at) VALUES (?, ?, ?) ON CONFLICT(ticket_id, user_sub) DO UPDATE SET read_at = excluded.read_at'
  ).bind(ticketId, userSub, now).run();
}

export async function listTickets(request, env) {
  const auth = await requireSession(request, env);
  if (auth.response) return auth.response;
  try {
    const db = env.WAGER_DB;
    const role = await roleFor(db, auth.session.user);
    const readExpr = `CASE WHEN EXISTS (
      SELECT 1 FROM ticket_messages m
      WHERE m.ticket_id = t.id AND m.sender_sub != ? AND m.created_at > COALESCE(
        (SELECT r.read_at FROM ticket_reads r WHERE r.ticket_id = t.id AND r.user_sub = ?), ''
      )
    ) THEN 1 ELSE 0 END AS unread`;
    const query = role
      ? `SELECT t.id, t.wager_id, t.subject, t.created_by_name, t.status, t.updated_at, ${readExpr}
         FROM tickets t ORDER BY t.updated_at DESC LIMIT 100`
      : `SELECT t.id, t.wager_id, t.subject, t.created_by_name, t.status, t.updated_at, ${readExpr}
         FROM tickets t JOIN ticket_participants p ON p.ticket_id = t.id
         WHERE p.user_sub = ? ORDER BY t.updated_at DESC LIMIT 100`;
    const statement = role
      ? db.prepare(query).bind(auth.session.user.sub, auth.session.user.sub)
      : db.prepare(query).bind(auth.session.user.sub, auth.session.user.sub, auth.session.user.sub);
    const result = await statement.all();
    const tickets = result.results || [];
    return json({ role: role || 'player', unreadCount: tickets.reduce((sum, ticket) => sum + Number(ticket.unread), 0), tickets });
  } catch (e) {
    return error(e.message || 'Tickets konnten nicht geladen werden.', e.status || 502);
  }
}

export async function createTicket(request, env) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env);
  if (auth.response) return auth.response;
  let data;
  try { data = await readJson(request); } catch (e) { return error(e.message, 400); }
  const subject = typeof data.subject === 'string' ? data.subject.trim() : '';
  const message = typeof data.message === 'string' ? data.message.trim() : '';
  if (!subject || subject.length > 100 || !message || message.length > 500) {
    return error('Betreff (1–100 Zeichen) und Nachricht (1–500 Zeichen) eingeben.', 400);
  }
  try {
    const db = env.WAGER_DB;
    const id = `ticket_${randomId(12)}`;
    const now = new Date().toISOString();
    await db.batch([
      db.prepare("INSERT INTO tickets (id, wager_id, subject, created_by_sub, created_by_name, status, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, 'open', ?, ?)").bind(id, subject, auth.session.user.sub, auth.session.user.name, now, now),
      db.prepare('INSERT INTO ticket_participants (ticket_id, user_sub, player_name) VALUES (?, ?, ?)').bind(id, auth.session.user.sub, auth.session.user.name),
      db.prepare('INSERT INTO ticket_messages (id, ticket_id, sender_sub, sender_name, message, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(randomId(12), id, auth.session.user.sub, auth.session.user.name, message, now),
      db.prepare('INSERT INTO ticket_reads (ticket_id, user_sub, read_at) VALUES (?, ?, ?)').bind(id, auth.session.user.sub, now),
    ]);
    return json({ id }, 201);
  } catch (e) {
    return error(e.message || 'Ticket konnte nicht erstellt werden.', e.status || 502);
  }
}

export async function getTicket(request, env, ticketId) {
  const auth = await requireSession(request, env);
  if (auth.response) return auth.response;
  try {
    const db = env.WAGER_DB;
    const ticket = await db.prepare(
      'SELECT id, wager_id, subject, created_by_name, status, created_at, updated_at FROM tickets WHERE id = ?'
    ).bind(ticketId).first();
    if (!ticket) return error('Ticket nicht gefunden.', 404);
    const role = await ticketAccess(db, ticketId, auth.session.user);
    if (!role) return error('Du hast keinen Zugriff auf dieses Ticket.', 403);
    const result = await db.prepare(
      `SELECT id, sender_name, message, created_at FROM (
         SELECT id, sender_name, message, created_at FROM ticket_messages WHERE ticket_id = ? ORDER BY created_at DESC, id DESC LIMIT 200
       ) ORDER BY created_at ASC, id ASC`
    ).bind(ticketId).all();
    await markRead(db, ticketId, auth.session.user.sub);
    return json({ ticket, role, messages: result.results || [] });
  } catch (e) {
    return error(e.message || 'Ticket konnte nicht geladen werden.', e.status || 502);
  }
}

export async function sendTicketMessage(request, env, ticketId) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env);
  if (auth.response) return auth.response;
  let data;
  try { data = await readJson(request); } catch (e) { return error(e.message, 400); }
  const message = typeof data.message === 'string' ? data.message.trim() : '';
  if (!message || message.length > 500) return error('Nachrichten müssen zwischen 1 und 500 Zeichen lang sein.', 400);
  try {
    const db = env.WAGER_DB;
    const ticket = await db.prepare('SELECT status FROM tickets WHERE id = ?').bind(ticketId).first();
    if (!ticket) return error('Ticket nicht gefunden.', 404);
    const role = await ticketAccess(db, ticketId, auth.session.user);
    if (!role) return error('Du hast keinen Zugriff auf dieses Ticket.', 403);
    if (ticket.status !== 'open') return error('Dieses Ticket ist geschlossen.', 409);
    const cutoff = new Date(Date.now() - 10000).toISOString();
    const recent = await db.prepare(
      'SELECT COUNT(*) AS count FROM ticket_messages WHERE ticket_id = ? AND sender_sub = ? AND created_at > ?'
    ).bind(ticketId, auth.session.user.sub, cutoff).first();
    if (Number(recent?.count || 0) >= 5) return error('Bitte kurz warten, bevor du weitere Nachrichten sendest.', 429);
    const item = { id: randomId(12), sender_name: auth.session.user.name, message, created_at: new Date().toISOString() };
    await db.batch([
      db.prepare('INSERT INTO ticket_messages (id, ticket_id, sender_sub, sender_name, message, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(item.id, ticketId, auth.session.user.sub, item.sender_name, item.message, item.created_at),
      db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ? AND status = \'open\'').bind(item.created_at, ticketId),
      db.prepare('INSERT INTO ticket_reads (ticket_id, user_sub, read_at) VALUES (?, ?, ?) ON CONFLICT(ticket_id, user_sub) DO UPDATE SET read_at = excluded.read_at').bind(ticketId, auth.session.user.sub, item.created_at),
    ]);
    return json({ message: item }, 201);
  } catch (e) {
    return error(e.message || 'Nachricht konnte nicht gesendet werden.', e.status || 502);
  }
}

export async function closeTicket(request, env, ticketId) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env);
  if (auth.response) return auth.response;
  try {
    const db = env.WAGER_DB;
    const ticket = await db.prepare('SELECT created_by_sub FROM tickets WHERE id = ?').bind(ticketId).first();
    if (!ticket) return error('Ticket nicht gefunden.', 404);
    const role = await ticketAccess(db, ticketId, auth.session.user);
    if (!role) return error('Du hast keinen Zugriff auf dieses Ticket.', 403);
    await db.prepare("UPDATE tickets SET status = 'closed', updated_at = ? WHERE id = ?").bind(new Date().toISOString(), ticketId).run();
    return json({ ok: true });
  } catch (e) {
    return error(e.message || 'Ticket konnte nicht geschlossen werden.', e.status || 502);
  }
}

export async function listModerators(request, env) {
  const auth = await requireSession(request, env);
  if (auth.response) return auth.response;
  try {
    if (await roleFor(env.WAGER_DB, auth.session.user) !== 'owner') return error('Nur der Owner darf Moderatoren verwalten.', 403);
    const result = await env.WAGER_DB.prepare(
      'SELECT player_name, user_sub IS NOT NULL AS active, created_at FROM staff_roles ORDER BY player_name COLLATE NOCASE'
    ).all();
    return json({ moderators: result.results || [] });
  } catch (e) {
    return error(e.message || 'Moderatoren konnten nicht geladen werden.', e.status || 502);
  }
}

export async function grantModerator(request, env) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env);
  if (auth.response) return auth.response;
  let data;
  try { data = await readJson(request); } catch (e) { return error(e.message, 400); }
  const playerName = typeof data.playerName === 'string' ? data.playerName.trim() : '';
  if (!playerName || playerName.length > 32 || /[\u0000-\u001f<>]/.test(playerName)) return error('Bitte einen gültigen HugoAuth-Spielernamen eingeben.', 400);
  if (playerName.toLocaleLowerCase('en-US') === ownerName) return error('Der Owner hat bereits feste Owner-Rechte.', 400);
  try {
    if (await roleFor(env.WAGER_DB, auth.session.user) !== 'owner') return error('Nur der Owner darf Moderatoren ernennen.', 403);
    await env.WAGER_DB.prepare(
      'INSERT INTO staff_roles (player_name, user_sub, granted_by_sub, created_at) VALUES (?, NULL, ?, ?) ON CONFLICT(player_name) DO UPDATE SET user_sub = NULL, granted_by_sub = excluded.granted_by_sub, created_at = excluded.created_at'
    ).bind(playerName, auth.session.user.sub, new Date().toISOString()).run();
    return json({ ok: true, playerName });
  } catch (e) {
    return error(e.message || 'Moderator konnte nicht hinzugefügt werden.', e.status || 502);
  }
}

export async function removeModerator(request, env, playerName) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env);
  if (auth.response) return auth.response;
  try {
    if (await roleFor(env.WAGER_DB, auth.session.user) !== 'owner') return error('Nur der Owner darf Moderatoren entfernen.', 403);
    await env.WAGER_DB.prepare('DELETE FROM staff_roles WHERE player_name = ? COLLATE NOCASE').bind(playerName).run();
    return json({ ok: true });
  } catch (e) {
    return error(e.message || 'Moderator konnte nicht entfernt werden.', e.status || 502);
  }
}
