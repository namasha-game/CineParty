(function () {
  const CP = (window.CineParty = window.CineParty || {});
  const { state, escapeHtml } = CP;

  const lobbyView = document.getElementById('lobbyView');
  const roomView = document.getElementById('roomView');
  const activeRoomsGrid = document.getElementById('activeRoomsGrid');
  const lobbyStatsBadge = document.getElementById('lobbyStatsBadge');

  const passwordModal = document.getElementById('passwordModal');
  const modalRoomDesc = document.getElementById('modalRoomDesc');
  const modalPassInput = document.getElementById('modalPassInput');
  const modalPassError = document.getElementById('modalPassError');

  const chatMessages = document.getElementById('chatMessages');
  const stickerDrawer = document.getElementById('stickerDrawer');
  const floatingReactionsLayer = document.getElementById('floatingReactionsLayer');

  CP.STICKERS.forEach((st) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sticker-item';
    btn.innerHTML = `${st.svg}<span>${st.label}</span>`;
    btn.addEventListener('click', () => {
      CP.sendWs({ type: 'sticker', stickerId: st.id });
      stickerDrawer.classList.add('hidden');
      document.getElementById('btnToggleStickers').classList.remove('active');
    });
    stickerDrawer.appendChild(btn);
  });

  function renderLobby(data) {
    const rooms = (data && data.rooms) ? data.rooms : [];
    const totalOnline = (data && data.totalOnline) ? data.totalOnline : 0;
    lobbyStatsBadge.textContent = `${rooms.length} اتاق فعال • ${totalOnline} نفر آنلاین`;

    if (rooms.length === 0) {
      activeRoomsGrid.innerHTML = `
        <div class="empty-lobby">
          <span class="icon">🎞️</span>
          <h3>هنوز اتاق فعالی ساخته نشده است</h3>
          <p>همین الان اولین اتاق سینما را بسازید و کد آن را برای دوستانتان بفرستید!</p>
        </div>
      `;
      return;
    }

    activeRoomsGrid.innerHTML = '';
    rooms.forEach((r) => {
      const card = document.createElement('div');
      card.className = 'room-card';

      let statusHtml = `<span class="status-pill waiting">⏳ در انتظار انتخاب فیلم</span>`;
      if (r.mediaType === 'url') {
        statusHtml = r.isPlaying
          ? `<span class="status-pill playing">● در حال پخش</span>`
          : `<span class="status-pill paused">⏸ متوقف</span>`;
      }

      const lockHtml = r.hasPassword
        ? `<span class="lock-pill locked">🔒 رمزدار</span>`
        : `<span class="lock-pill open">🌐 بدون رمز</span>`;

      const membersChips = (r.members || []).map((m) => {
        const initial = (m.name || 'ک').charAt(0);
        const crown = m.isHost ? '👑 ' : '';
        return `
          <span class="mini-member-chip">
            <span class="mini-dot" style="background:${escapeHtml(m.avatarColor)}">${escapeHtml(initial)}</span>
            <span>${crown}${escapeHtml(m.name)}</span>
          </span>
        `;
      }).join('');

      const isFull = r.memberCount >= r.maxUsers;
      let btnHtml = '';
      if (isFull) {
        btnHtml = `<button type="button" class="btn-secondary w-full" disabled>ظرفیت تکمیل (${r.memberCount}/${r.maxUsers})</button>`;
      } else if (r.hasPassword) {
        btnHtml = `<button type="button" class="btn-join-locked" data-join-id="${escapeHtml(r.id)}" data-locked="1" data-title="${escapeHtml(r.title)}">🔒 ورود با رمز به اتاق</button>`;
      } else {
        btnHtml = `<button type="button" class="btn-join-open" data-join-id="${escapeHtml(r.id)}" data-locked="0" data-title="${escapeHtml(r.title)}">▶️ ورود به اتاق (بدون رمز)</button>`;
      }

      card.innerHTML = `
        <div>
          <div class="room-card-top">
            ${statusHtml}
            ${lockHtml}
          </div>
          <div class="room-card-title">${escapeHtml(r.title)}</div>
          <div class="room-card-movie">🎬 ${escapeHtml(r.movieTitle || 'هنوز فیلمی بارگذاری نشده')}</div>
        </div>

        <div class="room-members-box">
          <div class="room-members-header">
            <span>افراد داخل اتاق:</span>
            <strong>${r.memberCount} / ${r.maxUsers} نفر</strong>
          </div>
          <div class="room-avatars">${membersChips}</div>
        </div>

        <div>${btnHtml}</div>
      `;

      activeRoomsGrid.appendChild(card);
    });

    activeRoomsGrid.querySelectorAll('[data-join-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const roomId = btn.getAttribute('data-join-id');
        const locked = btn.getAttribute('data-locked') === '1';
        const title = btn.getAttribute('data-title');
        if (locked) {
          openPasswordModal(roomId, title);
        } else {
          CP.sendWs({
            type: 'join_room',
            roomId,
            userName: CP.getUserName(),
            password: ''
          });
        }
      });
    });
  }

  function openPasswordModal(roomId, roomTitle) {
    state.pendingJoinRoomId = roomId;
    modalRoomDesc.textContent = `اتاق «${roomTitle}» رمزدار است. لطفاً رمز ورود را وارد نمایید:`;
    modalPassInput.value = '';
    modalPassError.textContent = '';
    passwordModal.classList.remove('hidden');
    setTimeout(() => modalPassInput.focus(), 50);
  }

  function showModalError(message) {
    modalPassError.textContent = message;
    modalPassInput.focus();
  }

  function isPasswordModalOpen() {
    return !passwordModal.classList.contains('hidden');
  }

  function submitModalJoin() {
    if (!state.pendingJoinRoomId) return;
    const pass = modalPassInput.value.trim();
    if (!pass) {
      modalPassError.textContent = 'لطفاً رمز اتاق را وارد کنید.';
      return;
    }
    sessionStorage.setItem('room_pass_' + state.pendingJoinRoomId, pass);
    CP.sendWs({
      type: 'join_room',
      roomId: state.pendingJoinRoomId,
      userName: CP.getUserName(),
      password: pass
    });
  }

  function enterRoomView(room, preserveChat = false) {
    const isSameRoom = Boolean(state.currentRoom && state.currentRoom.id === room.id);
    state.currentRoom = room;

    const createdPass = sessionStorage.getItem('pending_created_pass');
    if (createdPass) {
      sessionStorage.setItem('room_pass_' + room.id, createdPass);
      sessionStorage.removeItem('pending_created_pass');
    }

    passwordModal.classList.add('hidden');
    modalPassError.textContent = '';
    lobbyView.classList.add('hidden');
    roomView.classList.remove('hidden');

    if (!preserveChat && !isSameRoom) {
      chatMessages.innerHTML = '';
      state.loadedMediaSignature = '';
    }

    updateRoomState(room);
  }

  function exitRoomView() {
    state.currentRoom = null;
    state.loadedMediaSignature = '';
    state.lastStatusSent = '';
    state.forceHardSync = false;
    CP.player.cleanupVideoPlayer();
    roomView.classList.add('hidden');
    lobbyView.classList.remove('hidden');
    CP.sendWs({ type: 'get_lobby' });
  }

  function updateRoomState(room) {
    state.currentRoom = room;
    const amHost = Boolean(state.publicId && room.hostId === state.publicId);
    const allowed = CP.canIControl();

    document.getElementById('roomTitleDisplay').textContent = room.title;
    document.getElementById('roomCodeDisplay').textContent = room.id;

    const lockBadge = document.getElementById('roomLockBadge');
    if (room.hasPassword) {
      lockBadge.className = 'lock-pill locked';
      lockBadge.textContent = '🔒 رمزدار';
    } else {
      lockBadge.className = 'lock-pill open';
      lockBadge.textContent = '🌐 بدون رمز';
    }

    const toggleCtrlBtn = document.getElementById('btnToggleControlMode');
    if (amHost) {
      toggleCtrlBtn.classList.remove('hidden');
      toggleCtrlBtn.textContent = room.allowAllControl
        ? '🔓 کنترل پخش: همه اعضا'
        : '🔒 کنترل پخش: فقط میزبان';
    } else {
      toggleCtrlBtn.classList.add('hidden');
    }

    document.getElementById('videoUrlInput').disabled = !allowed;
    document.getElementById('btnLoadUrl').disabled = !allowed;

    document.getElementById('roomMemberCount').textContent = `${room.members.length} / ${room.maxUsers} نفر`;
    const membersListEl = document.getElementById('roomMembersList');
    membersListEl.innerHTML = '';

    room.members.forEach((m) => {
      const pill = document.createElement('div');
      const isReconnecting = !m.connected || m.status === 'reconnecting';
      pill.className = `member-pill${isReconnecting ? ' reconnecting' : ''}`;

      const statusClass = isReconnecting
        ? 'reconnecting'
        : (m.status === 'buffering' ? 'buffering' : (m.status === 'paused' ? 'paused' : ''));
      const crown = m.isHost ? '👑 ' : '';
      const reconnectTag = isReconnecting ? ' (در حال اتصال...)' : '';
      const kickHtml = (amHost && m.id !== state.publicId)
        ? `<button type="button" class="kick-btn" data-kick-id="${escapeHtml(m.id)}" title="اخراج از اتاق">✕</button>`
        : '';

      pill.innerHTML = `
        <span class="member-status-dot ${statusClass}"></span>
        <span>${crown}${escapeHtml(m.name)}${reconnectTag}</span>
        ${kickHtml}
      `;
      membersListEl.appendChild(pill);
    });

    membersListEl.querySelectorAll('[data-kick-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        CP.sendWs({ type: 'kick_member', targetId: btn.getAttribute('data-kick-id') });
      });
    });

    // Soft sync from room_state applies only to guests; host is authoritative
    // (explicit play/pause/seek from other members in allowAllControl mode still arrives via playback_sync)
    const sig = `${room.media.type}|${room.media.url}|${room.media.fileName}|${room.media.version || 0}`;
    if (sig !== state.loadedMediaSignature) {
      state.loadedMediaSignature = sig;
      state.forceHardSync = false;
      CP.player.loadRoomMedia(room.media);
    } else if (room.media.type === 'url' && (!amHost || state.forceHardSync)) {
      const hard = Boolean(state.forceHardSync);
      state.forceHardSync = false;
      CP.player.applyPlaybackSync(room.media.playing, room.media.currentTime, room.media.serverTime, hard);
    } else {
      state.forceHardSync = false;
    }
  }

  function appendSystemMessage(text) {
    const div = document.createElement('div');
    div.className = 'sys-msg';
    div.textContent = text;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function appendChatMessage(msg) {
    const isMine = Boolean(state.publicId && msg.senderId === state.publicId);
    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${isMine ? 'mine' : 'other'}`;

    const crown = msg.isHost ? '👑 ' : '';
    let bodyHtml = '';
    if (msg.kind === 'sticker') {
      const st = CP.STICKER_MAP.get(msg.stickerId);
      bodyHtml = st
        ? `<div class="sticker-msg-box">${st.svg}<span class="sticker-caption">${escapeHtml(st.label)}</span></div>`
        : `<div>🎭 استیکر</div>`;
    } else {
      bodyHtml = `<div>${escapeHtml(msg.text)}</div>`;
    }

    bubble.innerHTML = `
      <div class="chat-meta">
        <span class="chat-sender" style="color:${escapeHtml(msg.avatarColor)}">${crown}${escapeHtml(msg.senderName)}</span>
        <span class="chat-time">${escapeHtml(msg.time || '')}</span>
      </div>
      ${bodyHtml}
    `;

    chatMessages.appendChild(bubble);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function spawnFloatingReaction(emoji, senderName) {
    const el = document.createElement('div');
    el.className = 'float-emoji';
    el.style.left = `${12 + Math.random() * 76}%`;
    el.innerHTML = `${escapeHtml(emoji)}<span>${escapeHtml(senderName)}</span>`;
    floatingReactionsLayer.appendChild(el);
    setTimeout(() => el.remove(), 2650);
  }

  document.getElementById('toggleCreatePass').addEventListener('click', () => {
    const inp = document.getElementById('createRoomPass');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  document.getElementById('btnCreateRoom').addEventListener('click', () => {
    const roomTitle = document.getElementById('createRoomTitle').value.trim();
    const password = document.getElementById('createRoomPass').value.trim();
    if (password) {
      sessionStorage.setItem('pending_created_pass', password);
    } else {
      sessionStorage.removeItem('pending_created_pass');
    }
    CP.sendWs({
      type: 'create_room',
      userName: CP.getUserName(),
      roomTitle,
      password
    });
  });

  document.getElementById('btnQuickJoin').addEventListener('click', () => {
    const code = document.getElementById('quickRoomCode').value.trim().toUpperCase();
    const pass = document.getElementById('quickRoomPass').value.trim();
    if (!code) {
      CP.showToast('لطفاً کد ۶ رقمی اتاق را وارد کنید.', 'error');
      return;
    }
    if (pass) sessionStorage.setItem('room_pass_' + code, pass);
    CP.sendWs({
      type: 'join_room',
      roomId: code,
      userName: CP.getUserName(),
      password: pass
    });
  });

  document.getElementById('btnCancelModalJoin').addEventListener('click', () => {
    passwordModal.classList.add('hidden');
    state.pendingJoinRoomId = null;
  });

  document.getElementById('btnConfirmModalJoin').addEventListener('click', submitModalJoin);
  modalPassInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitModalJoin();
  });

  document.getElementById('btnLeaveRoom').addEventListener('click', () => {
    if (!CP.sendWs({ type: 'leave_room' })) {
      state.pendingLeaveRoom = true;
      CP.ui.exitRoomView();
    }
  });

  document.getElementById('btnCopyRoomCode').addEventListener('click', () => {
    if (!state.currentRoom) return;
    navigator.clipboard?.writeText(state.currentRoom.id);
    CP.showToast(`کد اتاق (${state.currentRoom.id}) کپی شد!`, 'success');
  });

  document.getElementById('btnToggleControlMode').addEventListener('click', () => {
    CP.sendWs({ type: 'toggle_control_mode' });
  });

  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      CP.sendWs({ type: 'reaction', emoji: btn.getAttribute('data-emoji') });
    });
  });

  document.getElementById('btnToggleStickers').addEventListener('click', () => {
    const hidden = stickerDrawer.classList.toggle('hidden');
    document.getElementById('btnToggleStickers').classList.toggle('active', !hidden);
  });

  document.getElementById('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('chatInput');
    const text = input.value.trim();
    if (!text) return;
    CP.sendWs({ type: 'chat', text });
    input.value = '';
  });

  CP.ui = {
    renderLobby,
    enterRoomView,
    exitRoomView,
    updateRoomState,
    appendSystemMessage,
    appendChatMessage,
    spawnFloatingReaction,
    showModalError,
    isPasswordModalOpen
  };
})();
