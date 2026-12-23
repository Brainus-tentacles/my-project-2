import { escapeHtml, formatRelativeTime } from '../geo.js';
import {
  AVATAR_ROLES,
  getAvatarsForRole,
  getAvatarById,
  isValidAvatarForRole,
  inferRoleFromText,
  renderAvatarSvg
} from '../avatars.js';

function getInitials(name) {
  const parts = String(name || '')
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function renderMessageAvatar(msg) {
  const avatar = getAvatarById(msg.senderAvatar);
  if (avatar) {
    const roleLabel = avatar.role === AVATAR_ROLES.CAD ? 'CAD' : 'Field';
    return `
      <div class="msg-avatar" title="${escapeHtml(`${avatar.label} · ${roleLabel}`)}" aria-label="${escapeHtml(`${avatar.label} avatar`)}">
        ${avatar.svg}
      </div>
    `;
  }
  return `
    <div class="msg-avatar msg-avatar-fallback" aria-hidden="true">
      <span>${escapeHtml(getInitials(msg.sender))}</span>
    </div>
  `;
}

export function renderMessenger(container, { store, openViewer, toast }) {
  let showAddChannel = false;
  let editingProfile = false;
  let draftMessageText = '';
  let destroyed = false;

  const initState = store.getState();
  let draftRole =
    initState.senderRole === AVATAR_ROLES.CAD || initState.senderRole === AVATAR_ROLES.FIELD
      ? initState.senderRole
      : inferRoleFromText(initState.senderIdentity) || AVATAR_ROLES.FIELD;
  let draftAvatar = isValidAvatarForRole(draftRole, initState.senderAvatar)
    ? initState.senderAvatar
    : '';
  let draftName = initState.senderIdentity || '';

  function openProfileEditor() {
    const st = store.getState();
    draftRole =
      st.senderRole === AVATAR_ROLES.CAD || st.senderRole === AVATAR_ROLES.FIELD
        ? st.senderRole
        : inferRoleFromText(st.senderIdentity) || AVATAR_ROLES.FIELD;
    draftAvatar = isValidAvatarForRole(draftRole, st.senderAvatar) ? st.senderAvatar : '';
    draftName = st.senderIdentity || '';
    editingProfile = true;
    draw();
  }

  let lastDrawSig = '';

  function computeMessengerSig() {
    const state = store.getState();
    const project = store.getActiveProject();
    const channels = state.channels || [];
    const activeChannel =
      channels.find((c) => c.id === state.activeChannelId) || channels[0] || null;
    const activeChId = activeChannel?.id || '';
    const msgs = state.messages || [];
    let chMsgCount = 0;
    let lastMsgId = '';
    for (let i = 0; i < msgs.length; i++) {
      if (msgs[i].channelId === activeChId) {
        chMsgCount++;
        lastMsgId = msgs[i].id || '';
      }
    }
    const chSig = channels.map((c) => `${c.id}:${c.unread || 0}`).join(',');
    return `${activeChId}|${chSig}|${chMsgCount}:${lastMsgId}|${state.senderIdentity || ''}|${state.senderRole || ''}|${state.senderAvatar || ''}|${project?.id || ''}:${project?.points?.length || 0}`;
  }

  function draw() {
    if (destroyed) return;
    lastDrawSig = computeMessengerSig();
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

    const hasValidAvatar = isValidAvatarForRole(state.senderRole, state.senderAvatar);
    const activeAvatar = hasValidAvatar ? getAvatarById(state.senderAvatar) : null;
    const showAvatarGate = !hasValidAvatar || editingProfile;

    const draftOptions = getAvatarsForRole(draftRole);
    const canConfirmDraft = isValidAvatarForRole(draftRole, draftAvatar);
    const rolePrompt =
      draftRole === AVATAR_ROLES.CAD
        ? `CAD team — pick from ${draftOptions.length} minimal line art plant avatars.`
        : `Field crew — pick from ${draftOptions.length} minimal line art animal avatars.`;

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
            ${activeAvatar ? `
              <div class="identity-profile-card">
                <div class="identity-avatar-circle" aria-hidden="true">${renderAvatarSvg(activeAvatar.id)}</div>
                <div class="identity-profile-info">
                  <strong>${escapeHtml(state.senderIdentity || (state.senderRole === AVATAR_ROLES.CAD ? 'CAD' : 'Field'))}</strong>
                  <span class="identity-role-line">${escapeHtml(state.senderRole === AVATAR_ROLES.CAD ? 'CAD' : 'Field')} · ${escapeHtml(activeAvatar.label)}</span>
                </div>
                <button type="button" class="btn btn-sm btn-secondary" id="msg-change-avatar">Change</button>
              </div>
            ` : `
              <div class="identity-required-note">
                <strong>Avatar required</strong>
                <span class="muted-small">Field picks an animal. CAD picks a plant.</span>
              </div>
            `}
          </div>
        </aside>

        <section class="messenger-main">
          ${showAvatarGate ? `
            <div class="avatar-gate-wrap">
              <form class="avatar-gate-card" id="msg-avatar-form">
                <div class="avatar-gate-head">
                  <div>
                    <h3>${hasValidAvatar ? 'Change Messenger Avatar' : 'Choose Your Messenger Avatar'}</h3>
                    <p class="panel-sub">${escapeHtml(rolePrompt)}</p>
                  </div>
                  ${hasValidAvatar ? `<button type="button" class="btn btn-sm btn-secondary" id="msg-avatar-cancel">Cancel</button>` : ''}
                </div>

                <label class="field">
                  <span>Your name</span>
                  <input
                    class="input"
                    id="msg-identity"
                    name="identity"
                    list="msg-crew-datalist"
                    value="${escapeHtml(draftName)}"
                    placeholder="Type your name (optional)"
                    autocomplete="off"
                  />
                  <datalist id="msg-crew-datalist">
                    ${crewMembers.map((m) => `<option value="${escapeHtml(m.role ? `${m.name} (${m.role})` : m.name)}"></option>`).join('')}
                  </datalist>
                </label>

                <div class="avatar-role-toggle" role="tablist" aria-label="Select team">
                  <button
                    type="button"
                    role="tab"
                    aria-selected="${draftRole === AVATAR_ROLES.FIELD ? 'true' : 'false'}"
                    class="avatar-role-btn ${draftRole === AVATAR_ROLES.FIELD ? 'active' : ''}"
                    data-avatar-role="${AVATAR_ROLES.FIELD}"
                  >
                    Field <span>${getAvatarsForRole(AVATAR_ROLES.FIELD).length} Animals</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected="${draftRole === AVATAR_ROLES.CAD ? 'true' : 'false'}"
                    class="avatar-role-btn ${draftRole === AVATAR_ROLES.CAD ? 'active' : ''}"
                    data-avatar-role="${AVATAR_ROLES.CAD}"
                  >
                    CAD <span>${getAvatarsForRole(AVATAR_ROLES.CAD).length} Plants</span>
                  </button>
                </div>

                <div class="avatar-grid" role="radiogroup" aria-label="${draftRole === AVATAR_ROLES.CAD ? 'Plant avatars' : 'Animal avatars'}">
                  ${draftOptions
                    .map((opt) => {
                      const selected = opt.id === draftAvatar;
                      return `
                        <button
                          type="button"
                          role="radio"
                          aria-checked="${selected ? 'true' : 'false'}"
                          class="avatar-option ${selected ? 'selected' : ''}"
                          data-avatar-id="${escapeHtml(opt.id)}"
                        >
                          <span class="avatar-option-art">${opt.svg}</span>
                          <span class="avatar-option-label">${escapeHtml(opt.label)}</span>
                        </button>
                      `;
                    })
                    .join('')}
                </div>

                <div class="avatar-gate-actions">
                  <span class="muted-small">
                    ${canConfirmDraft
                      ? `Selected: <strong>${escapeHtml(getAvatarById(draftAvatar)?.label || '')}</strong> (${draftRole === AVATAR_ROLES.CAD ? 'CAD' : 'Field'})`
                      : `Select ${draftRole === AVATAR_ROLES.CAD ? 'a plant' : 'an animal'} to continue.`}
                  </span>
                  <button type="submit" class="btn btn-primary" ${canConfirmDraft ? '' : 'disabled'}>
                    ${hasValidAvatar ? 'Save Avatar' : 'Continue to Chat'}
                  </button>
                </div>
              </form>
            </div>
          ` : !activeChannel ? `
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
                      const roleTag =
                        m.senderRole === AVATAR_ROLES.CAD
                          ? 'CAD'
                          : m.senderRole === AVATAR_ROLES.FIELD
                            ? 'Field'
                            : '';
                      return `
                        <div class="msg-row ${isMine ? 'is-mine' : ''}">
                          ${renderMessageAvatar(m)}
                          <div class="msg-bubble ${isMine ? 'is-mine' : ''}">
                            <div class="msg-meta">
                              <span class="msg-author-group">
                                <strong>${escapeHtml(m.sender)}</strong>
                                ${roleTag ? `<span class="msg-role-tag">${escapeHtml(roleTag)}</span>` : ''}
                              </span>
                              <span>${escapeHtml(formatRelativeTime(m.createdAt))}</span>
                            </div>
                            <p class="msg-text">${escapeHtml(m.text)}</p>
                            ${m.pointRef !== null && m.pointRef !== undefined
                              ? `<div class="msg-attach">
                                  <button type="button" class="pt-ref-btn" data-view-pt="${escapeHtml(m.pointRef)}">📍 View Pt ${escapeHtml(m.pointRef)} in Viewer &raquo;</button>
                                </div>`
                              : ''}
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
            </div>

            <form class="message-composer" id="msg-composer">
              <select class="input composer-pt" name="pointRef" title="Attach survey point reference" ${hasValidAvatar ? '' : 'disabled'}>
                <option value="">No Pt#</option>
                ${pts.slice(0, 500).map((p) => `<option value="${escapeHtml(p.number)}">Pt ${escapeHtml(p.number)}</option>`).join('')}
              </select>
              <input class="input composer-input" name="text" value="${escapeHtml(draftMessageText)}" placeholder="Message ${escapeHtml(activeChannel.name)}…" required autocomplete="off" ${hasValidAvatar ? '' : 'disabled'} />
              <button type="submit" class="btn btn-primary" ${hasValidAvatar ? '' : 'disabled'}>Send</button>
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

    container.querySelector('#msg-change-avatar')?.addEventListener('click', () => {
      openProfileEditor();
    });

    container.querySelector('#msg-avatar-cancel')?.addEventListener('click', () => {
      editingProfile = false;
      draw();
    });

    container.querySelector('#msg-identity')?.addEventListener('input', (e) => {
      draftName = String(e.target.value || '');
      const inferred = inferRoleFromText(draftName);
      if (inferred && inferred !== draftRole) {
        draftRole = inferred;
        if (!isValidAvatarForRole(draftRole, draftAvatar)) {
          draftAvatar = '';
        }
        draw();
        const input = container.querySelector('#msg-identity');
        if (input) {
          input.focus();
          const len = input.value.length;
          try {
            input.setSelectionRange(len, len);
          } catch {
            // Ignore on unsupported input types
          }
        }
      }
    });

    container.querySelectorAll('[data-avatar-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextRole = btn.getAttribute('data-avatar-role');
        if (nextRole !== AVATAR_ROLES.FIELD && nextRole !== AVATAR_ROLES.CAD) return;
        draftRole = nextRole;
        if (!isValidAvatarForRole(draftRole, draftAvatar)) {
          draftAvatar = '';
        }
        draw();
      });
    });

    container.querySelectorAll('[data-avatar-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-avatar-id');
        if (!isValidAvatarForRole(draftRole, id)) return;
        draftAvatar = id;
        // Toggle selection in place so 30+ inline SVGs aren't torn down and re-parsed
        container.querySelectorAll('[data-avatar-id]').forEach((el) => {
          const isSel = el.getAttribute('data-avatar-id') === draftAvatar;
          el.classList.toggle('selected', isSel);
          el.setAttribute('aria-checked', isSel ? 'true' : 'false');
        });
        const actions = container.querySelector('.avatar-gate-actions');
        if (actions) {
          const hint = actions.querySelector('.muted-small');
          const submitBtn = actions.querySelector('button[type="submit"]');
          if (hint) {
            const picked = getAvatarById(draftAvatar);
            hint.innerHTML = `Selected: <strong>${escapeHtml(picked?.label || '')}</strong> (${draftRole === AVATAR_ROLES.CAD ? 'CAD' : 'Field'})`;
          }
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    });

    container.querySelector('#msg-avatar-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!isValidAvatarForRole(draftRole, draftAvatar)) {
        toast(`Please select ${draftRole === AVATAR_ROLES.CAD ? 'a plant' : 'an animal'} avatar`);
        return;
      }
      const typedName = String(container.querySelector('#msg-identity')?.value || draftName || '').trim();
      const defaultName = draftRole === AVATAR_ROLES.CAD ? 'CAD' : 'Field';
      const finalName = typedName || defaultName;
      store.setSenderProfile({
        identity: finalName,
        role: draftRole,
        avatar: draftAvatar
      });
      editingProfile = false;
      const chosen = getAvatarById(draftAvatar);
      toast(`Ready as ${finalName} (${chosen?.label || draftRole})`);
      draw();
    });

    container.querySelector('.composer-input')?.addEventListener('input', (e) => {
      draftMessageText = e.target.value;
    });

    container.querySelector('#msg-composer')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const st = store.getState();
      if (!isValidAvatarForRole(st.senderRole, st.senderAvatar)) {
        editingProfile = true;
        toast('Choose your Field animal or CAD plant avatar first');
        draw();
        return;
      }
      const fd = new FormData(e.target);
      const text = String(fd.get('text') || '').trim();
      if (!text || !activeChannel) return;
      const sender = st.senderIdentity || (st.senderRole === AVATAR_ROLES.CAD ? 'CAD' : 'Field');
      const ptVal = fd.get('pointRef');
      draftMessageText = '';
      store.sendMessage({
        channelId: activeChannel.id,
        sender,
        senderRole: st.senderRole,
        senderAvatar: st.senderAvatar,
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
    const sig = computeMessengerSig();
    if (sig === lastDrawSig) return;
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
  return () => {
    destroyed = true;
    unsubscribe();
  };
}
