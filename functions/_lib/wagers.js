import { error, json, readJson, randomId, assertSameOrigin } from './http.js';
import { getSession, requireSession } from './auth.js';
import { createPayment, hugoApi } from './hugo.js';
import { createDisputeTicket, roleFor } from './tickets.js';

const kits = ['Sword', 'Axe', 'Mace', 'UHC', 'Netherite OP', 'Pot', 'SMP', 'HugoSMP', 'Vanilla'];
const cols = 'id, pot, kit, stake, status, creator_sub, players_json, payment_ids_json, payment_states_json, vote0, vote1, winner_index, decided_by_sub, created_at, updated_at';
export const parse = row => row && ({ ...row, players: JSON.parse(row.players_json), paymentIds: JSON.parse(row.payment_ids_json), paymentStates: JSON.parse(row.payment_states_json) });
export const getWager = (db, id) => db.prepare(`SELECT ${cols} FROM wagers WHERE id = ?`).bind(id).first().then(parse);
export function publicWager(w, mine = false) { return { id: w.id, kit: w.kit, stake: w.stake, status: w.status, createdAt: w.created_at, players: w.players.map(p => ({ name: p.name })), mine }; }
function participant(w, sub) { return w.players.findIndex(p => p.sub === sub); }
async function update(db, w) {
  await db.prepare('UPDATE wagers SET status=?, players_json=?, payment_ids_json=?, payment_states_json=?, vote0=?, vote1=?, winner_index=?, updated_at=? WHERE id=?')
    .bind(w.status, JSON.stringify(w.players), JSON.stringify(w.paymentIds), JSON.stringify(w.paymentStates), w.vote0 ?? null, w.vote1 ?? null, w.winner_index ?? null, new Date().toISOString(), w.id).run();
}
export async function refresh(env, db, w) {
  if (w.status === 'settling') {
    const pot = await hugoApi(env, `/v1/pots/${encodeURIComponent(w.pot)}`);
    if (pot.state === 'settled') { w.status = 'settled'; w.winner_index ??= w.vote0; }
    else if (w.decided_by_sub) return w;
    else w.status = 'active';
    await update(db, w); return w;
  }
  if (!['open', 'active'].includes(w.status)) return w;
  const payments = await Promise.all(w.paymentIds.map(id => hugoApi(env, `/v1/payments/${encodeURIComponent(id)}`)));
  w.paymentStates = payments.map(p => p.state);
  if (payments.length === 2 && payments.every(p => p.state === 'held')) w.status = 'active';
  else if (payments.some(p => ['expired', 'cancelled', 'refunded'].includes(p.state))) w.status = 'expired';
  else w.status = 'open';
  await update(db, w); return w;
}
function problem(e) { return error(e.message || 'HugoSMP API-Fehler.', e.status || 502); }

export async function listWagers(request, env) {
  const session = await getSession(request, env);
  try {
    const db = env.WAGER_DB;
    const result = await db.prepare(`SELECT ${cols} FROM wagers WHERE status NOT IN ('cancelled','settled') ORDER BY created_at DESC LIMIT 100`).all();
    const wagers = (result.results || []).map(parse);
    if (session) {
      // Only open wagers need payment polling. Claim the status check through
      // updated_at so both participants do not issue duplicate HugoPay requests.
      for (const w of wagers.filter(item => participant(item, session.user.sub) >= 0 && item.status === 'open')) {
        const checkedAt = Date.now();
        if (checkedAt - Date.parse(w.updated_at) < 3000) continue;
        const claimedAt = new Date(checkedAt).toISOString();
        const claim = await db.prepare(
          "UPDATE wagers SET updated_at = ? WHERE id = ? AND status = 'open' AND updated_at = ?"
        ).bind(claimedAt, w.id, w.updated_at).run();
        if (claim.meta?.changes) await refresh(env, db, w);
      }
      for (const w of wagers.filter(item => participant(item, session.user.sub) >= 0 && item.status === 'disputed')) {
        try { await createDisputeTicket(db, w); } catch { /* Keep wager browsing available if the ticket migration is still pending. */ }
      }
    }
    return json({ wagers: wagers.map(w => publicWager(w, Boolean(session && participant(w, session.user.sub) >= 0))) });
  } catch (e) { return problem(e); }
}

export async function createWager(request, env) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env); if (auth.response) return auth.response;
  let data; try { data = await readJson(request); } catch (e) { return error(e.message, 400); }
  const amount = Number(data.amount); const kit = data.kit;
  if (!Number.isSafeInteger(amount) || amount < 1000 || amount > 100000000 || !kits.includes(kit)) return error('Bitte ein gültiges Kit und einen Einsatz zwischen 1.000 und 100.000.000 Coins wählen.', 400);
  const id = randomId(10); const pot = `hw_${id}`; const now = new Date().toISOString();
  try {
    const payment = await createPayment(env, { order: `hw_${id}_a`, payer: auth.session.user.sub, amount, pot, kit });
    const players = [{ sub: auth.session.user.sub, name: auth.session.user.name }];
    await env.WAGER_DB.prepare(`INSERT INTO wagers (${cols}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, pot, kit, amount, 'open', auth.session.user.sub, JSON.stringify(players), JSON.stringify([payment.id]), JSON.stringify([payment.state]), null, null, null, null, now, now).run();
    const wager = await getWager(env.WAGER_DB, id);
    return json({ wager: publicWager(wager, true), paymentUrl: payment.url, paymentState: payment.state }, 201);
  } catch (e) { return problem(e); }
}

export async function joinWager(request, env, id) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env); if (auth.response) return auth.response;
  const db = env.WAGER_DB;
  try {
    let w = await getWager(db, id); if (!w) return error('Wager nicht gefunden.', 404);
    await refresh(env, db, w); w = await getWager(db, id);
    if (w.status !== 'open' || w.players.length !== 1 || participant(w, auth.session.user.sub) >= 0) return error('Dieses Wager ist nicht mehr offen.', 409);
    const lock = await db.prepare("UPDATE wagers SET status='joining', updated_at=? WHERE id=? AND status='open' AND json_array_length(players_json)=1").bind(new Date().toISOString(), id).run();
    if (!lock.meta?.changes) return error('Ein anderer Spieler ist gerade beigetreten. Bitte aktualisieren.', 409);
    try {
      const payment = await createPayment(env, { order: `hw_${id}_b`, payer: auth.session.user.sub, amount: w.stake, pot: w.pot, kit: w.kit });
      w.players.push({ sub: auth.session.user.sub, name: auth.session.user.name }); w.paymentIds.push(payment.id); w.paymentStates.push(payment.state); w.status = 'open'; await update(db, w);
      return json({ wager: publicWager(w, true), paymentUrl: payment.url, paymentState: payment.state });
    } catch (e) {
      await db.prepare("UPDATE wagers SET status='open', updated_at=? WHERE id=? AND status='joining'").bind(new Date().toISOString(), id).run();
      throw e;
    }
  } catch (e) { return problem(e); }
}

export async function syncWager(request, env, id) {
  const auth = await requireSession(request, env); if (auth.response) return auth.response;
  try {
    let w = await getWager(env.WAGER_DB, id); if (!w) return error('Wager nicht gefunden.', 404);
    if (participant(w, auth.session.user.sub) < 0) return error('Nur Teilnehmer können den Zahlungsstatus aktualisieren.', 403);
    w = await refresh(env, env.WAGER_DB, w);
    return json({ wager: publicWager(w, true), paymentStates: w.paymentStates });
  } catch (e) { return problem(e); }
}

export async function withdrawWager(request, env, id) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env); if (auth.response) return auth.response;
  const db = env.WAGER_DB;
  try {
    let w = await getWager(db, id); if (!w) return error('Wager nicht gefunden.', 404);
    if (w.creator_sub !== auth.session.user.sub || !['open', 'expired', 'disputed', 'refunding'].includes(w.status)) return error('Nur der Ersteller kann ein offenes oder strittiges Wager zurückziehen.', 409);
    const oldStatus = w.status;
    if (oldStatus !== 'refunding') {
      const lock = await db.prepare("UPDATE wagers SET status='refunding', updated_at=? WHERE id=? AND status=?").bind(new Date().toISOString(), id, oldStatus).run();
      if (!lock.meta?.changes) return error('Das Wager ändert sich gerade. Bitte aktualisieren.', 409);
    }
    const payments = await Promise.all(w.paymentIds.map(pid => hugoApi(env, `/v1/payments/${encodeURIComponent(pid)}`)));
    if (payments.some(p => p.state === 'waiting')) {
      const resumeAs = oldStatus === 'refunding' ? (payments.some(p => p.state === 'expired') ? 'expired' : 'open') : oldStatus;
      await db.prepare('UPDATE wagers SET status=?, updated_at=? WHERE id=?').bind(resumeAs, new Date().toISOString(), id).run();
      return error('Eine HugoPay-Zahlung wartet noch auf Bestätigung. Sie kann laut API nicht sofort abgebrochen werden; nach Ablauf erneut versuchen.', 409);
    }
    if (payments.some(p => p.state === 'held' || p.state === 'reported')) {
      const pot = await hugoApi(env, `/v1/pots/${encodeURIComponent(w.pot)}`);
      if (pot.state !== 'refunded') await hugoApi(env, `/v1/pots/${encodeURIComponent(w.pot)}/refund`, { method: 'POST' });
    }
    await db.prepare("UPDATE wagers SET status='cancelled', updated_at=? WHERE id=?").bind(new Date().toISOString(), id).run();
    return json({ ok: true });
  } catch (e) { return problem(e); }
}

export async function reportResult(request, env, id) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env); if (auth.response) return auth.response;
  let data; try { data = await readJson(request); } catch (e) { return error(e.message, 400); }
  const winnerIndex = Number(data.winnerIndex); if (![0, 1].includes(winnerIndex)) return error('Ungültige Gewinnerauswahl.', 400);
  const db = env.WAGER_DB;
  try {
    let w = await getWager(db, id); if (!w) return error('Wager nicht gefunden.', 404);
    if (w.status === 'settling') {
      const pot = await hugoApi(env, `/v1/pots/${encodeURIComponent(w.pot)}`);
      if (pot.state === 'settled') {
        const winnerIndex = w.winner_index ?? w.vote0;
        await db.prepare("UPDATE wagers SET status='settled', winner_index=?, updated_at=? WHERE id=? AND status='settling'").bind(winnerIndex, new Date().toISOString(), id).run();
        w = await getWager(db, id);
        return json({ status: w.status, confirmed: 2, winner: w.players[w.winner_index].name });
      }
      if (w.decided_by_sub) return error('Die Moderationsentscheidung wird noch über HugoPay abgeglichen. Bitte später erneut prüfen.', 409);
      await db.prepare("UPDATE wagers SET status='active', updated_at=? WHERE id=? AND status='settling'").bind(new Date().toISOString(), id).run();
      w = await getWager(db, id);
    }
    const ownIndex = participant(w, auth.session.user.sub);
    if (ownIndex < 0 || w.status !== 'active' || w.players.length !== 2) return error('Das Wager ist noch nicht bereit für einen Ergebnisentscheid.', 409);
    const voteColumn = ownIndex === 0 ? 'vote0' : 'vote1';
    if (w[voteColumn] !== null && w[voteColumn] !== winnerIndex) return error('Deine Ergebniswahl wurde bereits gespeichert.', 409);
    await db.prepare(`UPDATE wagers SET ${voteColumn}=?, updated_at=? WHERE id=? AND ${voteColumn} IS NULL`).bind(winnerIndex, new Date().toISOString(), id).run();
    w = await getWager(db, id);
    if (w.vote0 !== null && w.vote1 !== null && w.vote0 === w.vote1 && w.status === 'active') {
      const lock = await db.prepare("UPDATE wagers SET status='settling', updated_at=? WHERE id=? AND status='active' AND vote0=vote1").bind(new Date().toISOString(), id).run();
      if (lock.meta?.changes) {
        try {
          const pot = await hugoApi(env, `/v1/pots/${encodeURIComponent(w.pot)}`);
          await hugoApi(env, `/v1/pots/${encodeURIComponent(w.pot)}/settle`, { method: 'POST', body: { to: [{ sub: w.players[w.vote0].sub, amount: pot.to_share }] } });
          await db.prepare("UPDATE wagers SET status='settled', winner_index=?, updated_at=? WHERE id=?").bind(w.vote0, new Date().toISOString(), id).run();
        } catch (e) {
          await db.prepare("UPDATE wagers SET status='active', updated_at=? WHERE id=? AND status='settling'").bind(new Date().toISOString(), id).run();
          throw e;
        }
      }
    } else if (w.vote0 !== null && w.vote1 !== null && w.vote0 !== w.vote1) {
      await db.prepare("UPDATE wagers SET status='disputed', updated_at=? WHERE id=? AND status='active'").bind(new Date().toISOString(), id).run();
      await createDisputeTicket(db, w);
    }
    w = await getWager(db, id);
    return json({ status: w.status, confirmed: Number(w.vote0 !== null) + Number(w.vote1 !== null), winner: w.status === 'settled' ? w.players[w.winner_index].name : null });
  } catch (e) { return problem(e); }
}

export async function moderateResult(request, env, id) {
  if (!assertSameOrigin(request)) return error('Ungültige Anfragequelle.', 403);
  const auth = await requireSession(request, env); if (auth.response) return auth.response;
  let data; try { data = await readJson(request); } catch (e) { return error(e.message, 400); }
  const winnerIndex = Number(data.winnerIndex);
  if (![0, 1].includes(winnerIndex)) return error('Ungültige Gewinnerauswahl.', 400);
  const db = env.WAGER_DB;
  try {
    const role = await roleFor(db, auth.session.user);
    if (!role) return error('Nur Owner und Moderatoren dürfen ein streitiges Ergebnis entscheiden.', 403);
    const w = await getWager(db, id);
    if (!w) return error('Wager nicht gefunden.', 404);
    if (w.status !== 'disputed' || w.players.length !== 2) return error('Dieses Duell ist nicht mehr offen für eine Moderationsentscheidung.', 409);
    const now = new Date().toISOString();
    const lock = await db.prepare(
      "UPDATE wagers SET status='settling', winner_index=?, decided_by_sub=?, updated_at=? WHERE id=? AND status='disputed'"
    ).bind(winnerIndex, auth.session.user.sub, now, id).run();
    if (!lock.meta?.changes) return error('Das Duell wird bereits bearbeitet. Bitte Tickets aktualisieren.', 409);
    try {
      const pot = await hugoApi(env, `/v1/pots/${encodeURIComponent(w.pot)}`);
      if (pot.state === 'settled') {
        await db.prepare("UPDATE wagers SET status='settled', updated_at=? WHERE id=? AND status='settling'").bind(new Date().toISOString(), id).run();
        return json({ status: 'settled', winner: w.players[winnerIndex].name });
      }
      await hugoApi(env, `/v1/pots/${encodeURIComponent(w.pot)}/settle`, {
        method: 'POST',
        body: { to: [{ sub: w.players[winnerIndex].sub, amount: pot.to_share }] },
      });
      await db.prepare("UPDATE wagers SET status='settled', updated_at=? WHERE id=? AND status='settling'").bind(new Date().toISOString(), id).run();
      return json({ status: 'settled', winner: w.players[winnerIndex].name });
    } catch (e) {
      // Reconcile an ambiguous API response before allowing another decision.
      try {
        const pot = await hugoApi(env, `/v1/pots/${encodeURIComponent(w.pot)}`);
        if (pot.state === 'settled') {
          await db.prepare("UPDATE wagers SET status='settled', updated_at=? WHERE id=? AND status='settling'").bind(new Date().toISOString(), id).run();
          return json({ status: 'settled', winner: w.players[winnerIndex].name });
        }
        await db.prepare("UPDATE wagers SET status='disputed', winner_index=NULL, decided_by_sub=NULL, updated_at=? WHERE id=? AND status='settling' AND decided_by_sub=?").bind(new Date().toISOString(), id, auth.session.user.sub).run();
      } catch { /* Leave the wager settling if payout status cannot be verified. */ }
      throw e;
    }
  } catch (e) { return problem(e); }
}
