(function () {
  let busy = false;

  async function updateDecisionPanel() {
    const modal = document.getElementById('ticketModal');
    if (!loggedIn || !modal.classList.contains('show') || !selectedTicketId || !['owner', 'moderator'].includes(ticketRole) || busy) return;
    let panel = document.getElementById('ticketDecisionPanel');
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'ticketDecisionPanel';
      panel.style.cssText = 'display:none;margin-top:8px;padding:10px;border:1px solid #46583a;border-radius:8px;background:#1a2317';
      document.getElementById('ticketMessages').insertAdjacentElement('afterend', panel);
    }
    try {
      const ticketData = await api('/api/tickets/' + encodeURIComponent(selectedTicketId));
      if (ticketRole !== 'owner' && ticketRole !== 'moderator') return;
      const wagerId = ticketData.ticket && ticketData.ticket.wager_id;
      if (!wagerId) { panel.style.display = 'none'; return; }
      const data = await api('/api/wagers');
      const wager = (data.wagers || []).find(item => item.id === wagerId);
      if (!wager || wager.status !== 'disputed') { panel.style.display = 'none'; return; }

      panel.replaceChildren();
      panel.style.display = 'grid';
      panel.style.gap = '7px';
      const heading = document.createElement('strong');
      heading.textContent = 'Streitiges Duell · ' + wager.kit + ' · ' + coin(wager.stake) + ' Coins je Spieler';
      const note = document.createElement('span');
      note.textContent = 'Entscheide den Gewinner. HugoPay zahlt danach den Pot aus.';
      note.style.cssText = 'color:#aab1a7;font-size:11px';
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:7px';
      wager.players.forEach((player, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'chat-open';
        button.textContent = player.name + ' gewinnt';
        button.addEventListener('click', async () => {
          if (!confirm(player.name + ' als Gewinner festlegen und den Pot über HugoPay auszahlen?')) return;
          busy = true;
          button.disabled = true;
          try {
            const result = await api('/api/wagers/' + encodeURIComponent(wager.id) + '/moderate-result', {
              method: 'POST', body: JSON.stringify({ winnerIndex: index }),
            });
            toast('Entscheidung gespeichert. ' + result.winner + ' erhält den Pot.');
            await load();
            panel.style.display = 'none';
          } catch (e) {
            document.getElementById('ticketError').textContent = e.message;
            button.disabled = false;
          } finally {
            busy = false;
          }
        });
        actions.appendChild(button);
      });
      panel.append(heading, note, actions);
    } catch (e) {
      document.getElementById('ticketError').textContent = e.message;
    }
  }

  setInterval(updateDecisionPanel, 3000);
})();
