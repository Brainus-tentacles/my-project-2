import { escapeHtml, formatRelativeTime } from '../geo.js';

export function renderMessenger(container, { store, openViewer, toast }) {
  let showAddChannel = false;

  function draw() {
    const state = store.getState();
    const project = store.getActiveProject();
    const channels = state.channels || [];
    const crewMembers = store.getCrewMembers();
    const activeChannel =
      channels.find((c) => c.id === state.activeChannelId) || channels[0] || null;
    const messages = activeChannel
      ? state.messages
          .filter((m) => m.channelId === activeChannel.id)
          .sort((a, b) => a.createdAt - b.createdAt)
      : [];
    const pts = project?.points || [];

    container.innerHTML = `
      <div class="messenger-shell panel">
        <aside class="messenger-sidebar">
          <div class="messenger-side-head">
            <h3>Channels</h3>
            <button type="button" class="btn btn-sm btn-secondary" id="msg-add-ch-toggle">+</button>
          </div>

          ${showAddChannel || channels.length === 0 ? `
            <form class="add-channel-form" id="msg-add-ch-form">
              <input class="input" name="name" placeholder="e.g. field-crew" required />
              <button type="submit" class="btn btn-sm btn-primary">Add</button>
            </form>
          ` : ''}

          <div class="channel-list" role="tablist">
            ${channels.length === 0
              ? `<p class="muted-small" style="padding:6px 4px;">Create a channel above to start messaging.</p>`
              : channels
                  .map(
                    (ch) => `
                  <button type="button" class="channel-item ${ch.id === activeChannel?.id ? 'active' : ''}" data-channel="${escapeHtml(ch.id)}">
                    <span class="channel-name">${escapeHtml(ch.name)}</span>
                    ${ch.unread > 0 ? `<span class="unread-badge">${escapeHtml(ch.unread)}</span>` : ''}
                  </button>
                `
                  )
                  .join('')}
          </div>

          <div class="identity-box">
            <label class="field">
              <span>Sending as (manual entry)</span>
              <input
                class="input"
                id="msg-identity"
                list="msg-crew-datalist"
                value="${escapeHtml(state.senderIdentity || '')}"
                placeholder="Type your name / role"
              />
              <datalist id="msg-crew-datalist">
                ${crewMembers.map((m) => `<option value="${escapeHtml(m.role ? `${m.name} (${m.role})` : m.name)}"></option>`).join('')}
              </datalist>
            </label>
            <p class="muted-small">Add roster members under Projects, or type any name above.</p>
          </div>
        </aside>

        <section class="messenger-main">
          ${!activeChannel ? `
            <div class="empty-state" style="margin:auto;">
              No channels created yet. Add a channel on the left (e.g. <strong>field-crew</strong> or <strong>office-cad</strong>) to start coordinating.
            </div>
          ` : `
            <div class="messenger-header">
              <div>
                <h3>${escapeHtml(activeChannel.name)}</h3>
                <p class="panel-sub">${escapeHtml(activeChannel.topic || '')}</p>
              </div>
              <span class="chip">${messages.length} msg${messages.length === 1 ? '' : 's'}</span>
            </div>

            <div class="message-stream" id="msg-stream">
              ${messages.length === 0
                ? `<div class="empty-state">No messages in ${escapeHtml(activeChannel.name)} yet.</div>`
                : messages
                    .map((m) => {
                      const isMine = Boolean(state.senderIdentity) && m.sender === state.senderIdentity;
                      return `
                        <div class="msg-bubble ${isMine ? 'is-mine' : ''}">
                          <div class="msg-meta">
                            <strong>${escapeHtml(m.sender)}</strong>
                            <span>${escapeHtml(formatRelativeTime(m.createdAt))}</span>
                          </div>
                          <p class="msg-text">${escapeHtml(m.text)}</p>
                          ${m.pointRef !== null && m.pointRef !== undefined
                            ? `<div class="msg-attach">
                                <button type="button" class="pt-ref-btn" data-view-pt="${escapeHtml(m.pointRef)}">📍 View Pt ${escapeHtml(m.pointRef)} in Viewer &raquo;</button>
                              </div>`
                            : ''}
                        </div>
                      `;
                    })
                    .join('')}
            </div>

            <form class="message-composer" id="msg-composer">
              <select class="input composer-pt" name="pointRef" title="Attach survey point reference">
                <option value="">No Pt#</option>
                ${pts.map((p) => `<option value="${escapeHtml(p.number)}">Pt ${escapeHtml(p.number)}</option>`).join('')}
              </select>
              <input class="input composer-input" name="text" placeholder="Message ${escapeHtml(activeChannel.name)}…" required autocomplete="off" />
              <button type="submit" class="btn btn-primary">Send</button>
            </form>
          `}
        </section>
      </div>
    `;

    const stream = container.querySelector('#msg-stream');
    if (stream) {
      stream.scrollTop = stream.scrollHeight;
    }

    container.querySelector('#msg-add-ch-toggle')?.addEventListener('click', () => {
      showAddChannel = !showAddChannel;
      draw();
    });

    container.querySelector('#msg-add-ch-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = new FormData(e.target).get('name');
      const ch = store.addChannel(name);
      if (ch) {
        toast(`Channel ${ch.name} ready`);
        showAddChannel = false;
        draw();
      }
    });

    container.querySelectorAll('[data-channel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.setActiveChannel(btn.getAttribute('data-channel'));
        draw();
      });
    });

    container.querySelector('#msg-identity')?.addEventListener('change', (e) => {
      const val = String(e.target.value || '').trim();
      store.setSenderIdentity(val);
      if (val) toast(`Sending as ${val}`);
    });

    container.querySelector('#msg-composer')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const text = String(fd.get('text') || '').trim();
      if (!text || !activeChannel) return;
      const typedSender = String(container.querySelector('#msg-identity')?.value || '').trim();
      const sender = typedSender || store.getState().senderIdentity || 'Crew Member';
      if (typedSender && typedSender !== store.getState().senderIdentity) {
        store.setSenderIdentity(typedSender);
      }
      const ptVal = fd.get('pointRef');
      store.sendMessage({
        channelId: activeChannel.id,
        sender,
        text,
        pointRef: ptVal === '' ? null : Number(ptVal)
      });
      draw();
      container.querySelector('.composer-input')?.focus();
    });

    container.querySelectorAll('[data-view-pt]').forEach((btn) => {
      btn.addEventListener('click', () => openViewer(Number(btn.getAttribute('data-view-pt'))));
    });
  }

  draw();
  const unsubscribe = store.subscribe(() => {
    if (!container.querySelector('.messenger-shell')) {
      unsubscribe();
      return;
    }
    const activeEl = document.activeElement;
    if (
      activeEl &&
      container.contains(activeEl) &&
      (activeEl.classList.contains('composer-input') || activeEl.id === 'msg-identity')
    ) {
      return;
    }
    draw();
  });
  return () => unsubscribe();
}
