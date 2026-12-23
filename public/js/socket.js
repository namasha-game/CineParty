(function () {
  const CP = (window.CineParty = window.CineParty || {});
  const { state } = CP;

  const connDot = document.getElementById('connDot');
  const connText = document.getElementById('connText');
  let sessionReplaced = false;

  function setConnectionIndicator(connected, label) {
    if (connected) {
      connDot.classList.remove('offline');
    } else {
      connDot.classList.add('offline');
    }
    connText.textContent = label;
  }

  CP.sendWs = function (obj) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  };

  function handleServerMessage(msg) {
    switch (msg.type) {
      case 'welcome': {
        if (msg.sessionId) {
          state.sessionId = msg.sessionId;
          sessionStorage.setItem('cineparty_sid', msg.sessionId);
        }
        if (msg.publicId) {
          state.publicId = msg.publicId;
        }
        if (typeof msg.serverTime === 'number') {
          state.serverClockOffsetMs = msg.serverTime - Date.now();
        }
        if (msg.lobby) {
          CP.ui.renderLobby(msg.lobby);
        }
        if (msg.kicked) {
          state.pendingLeaveRoom = false;
          if (msg.kicked.roomId) {
            sessionStorage.removeItem('room_pass_' + msg.kicked.roomId);
          }
          if (state.currentRoom) {
            sessionStorage.removeItem('room_pass_' + state.currentRoom.id);
            CP.ui.exitRoomView();
          }
          CP.showToast(msg.kicked.message || 'شما توسط میزبان از اتاق اخراج شدید.', 'error');
        } else if (msg.resumedRoom) {
          if (state.pendingLeaveRoom) {
            state.pendingLeaveRoom = false;
            CP.sendWs({ type: 'leave_room' });
          } else {
            if (state.currentRoom && state.currentRoom.id === msg.resumedRoom.id) {
              state.forceHardSync = true;
            }
            CP.ui.enterRoomView(msg.resumedRoom, true);
          }
        } else {
          state.pendingLeaveRoom = false;
          if (state.currentRoom) {
            CP.sendWs({
              type: 'join_room',
              roomId: state.currentRoom.id,
              userName: CP.getUserName(),
              password: sessionStorage.getItem('room_pass_' + state.currentRoom.id) || ''
            });
          }
        }
        break;
      }

      case 'pong': {
        if (typeof msg.serverTime === 'number' && typeof msg.t === 'number') {
          const rtt = Math.max(0, Date.now() - msg.t);
          state.serverClockOffsetMs = (msg.serverTime + rtt / 2) - Date.now();
        }
        break;
      }

      case 'lobby_list':
        CP.ui.renderLobby(msg);
        break;

      case 'error':
        if (msg.code === 'WRONG_PASSWORD' && CP.ui.isPasswordModalOpen()) {
          CP.ui.showModalError(msg.message);
        } else {
          CP.showToast(msg.message, 'error');
          if (
            (msg.code === 'NOT_FOUND' || msg.code === 'ROOM_FULL' || msg.code === 'WRONG_PASSWORD') &&
            state.currentRoom
          ) {
            CP.ui.exitRoomView();
          }
        }
        break;

      case 'joined_room':
        CP.ui.enterRoomView(msg.room, Boolean(msg.reconnected));
        break;

      case 'left_room':
        CP.ui.exitRoomView();
        if (msg.lobby) CP.ui.renderLobby(msg.lobby);
        break;

      case 'kicked':
        if (state.currentRoom) {
          sessionStorage.removeItem('room_pass_' + state.currentRoom.id);
        }
        CP.showToast(msg.message || 'از اتاق اخراج شدید.', 'error');
        CP.ui.exitRoomView();
        break;

      case 'room_state':
        if (state.currentRoom && msg.room.id === state.currentRoom.id) {
          CP.ui.updateRoomState(msg.room);
        }
        break;

      case 'playback_sync':
        if (state.currentRoom && state.currentRoom.media.type === 'url') {
          CP.player.applyPlaybackSync(msg.playing, msg.currentTime, msg.serverTime, true);
        }
        break;

      case 'drift_pulse':
        if (
          state.currentRoom &&
          state.currentRoom.media.type === 'url' &&
          state.currentRoom.hostId !== state.publicId
        ) {
          CP.player.applyPlaybackSync(msg.playing, msg.currentTime, msg.serverTime, false);
        }
        break;

      case 'system_msg':
        CP.ui.appendSystemMessage(msg.text);
        break;

      case 'chat_msg':
        CP.ui.appendChatMessage(msg);
        break;

      case 'floating_reaction':
        CP.ui.spawnFloatingReaction(msg.emoji, msg.senderName);
        break;
    }
  }

  function scheduleReconnect() {
    if (state.reconnectTimer) return;
    const baseDelay = Math.min(10000, 1000 * Math.pow(2, state.reconnectAttempts));
    const jitter = Math.floor(Math.random() * 400);
    const delay = baseDelay + jitter;
    state.reconnectAttempts = Math.min(state.reconnectAttempts + 1, 5);

    setConnectionIndicator(false, `اتصال مجدد تا ${Math.ceil(delay / 1000)} ثانیه...`);
    state.reconnectTimer = setTimeout(() => {
      state.reconnectTimer = null;
      connectWebSocket();
    }, delay);
  }

  function connectWebSocket() {
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${location.host}/?sid=${encodeURIComponent(state.sessionId)}`;

    setConnectionIndicator(false, 'در حال اتصال...');
    const ws = new WebSocket(wsUrl);
    state.ws = ws;

    ws.onopen = () => {
      state.reconnectAttempts = 0;
      setConnectionIndicator(true, 'متصل به سرور');
    };

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      handleServerMessage(msg);
    };

    ws.onclose = (event) => {
      if (state.ws === ws) {
        state.ws = null;
        if (event && event.code === 4001) {
          sessionReplaced = true;
          setConnectionIndicator(false, 'نشست در تب دیگری باز شد');
          CP.showToast('این نشست در تب دیگری باز شده است. اتصال این تب متوقف شد.', 'warning');
          return;
        }
        scheduleReconnect();
      }
    };

    ws.onerror = () => {};
  }

  setInterval(() => {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      CP.sendWs({ type: 'ping', t: Date.now() });
    }
  }, 20000);

  // Authoritative host sync pulse every 4s (guarded by readyState >= 1 and no media error)
  setInterval(() => {
    const room = state.currentRoom;
    const videoEl = CP.player && CP.player.videoEl;
    if (!room || !state.publicId || room.hostId !== state.publicId) return;
    if (!room.media || room.media.type !== 'url') return;
    if (!videoEl || (!videoEl.src && !state.hlsInstance) || videoEl.readyState < 1 || videoEl.error || (CP.player && CP.player.hasMediaError && CP.player.hasMediaError())) return;

    CP.sendWs({
      type: 'host_pulse',
      currentTime: videoEl.currentTime || 0,
      playing: !videoEl.paused
    });
  }, 4000);

  window.addEventListener('online', () => {
    if (sessionReplaced) return;
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    state.reconnectAttempts = 0;
    connectWebSocket();
  });

  document.addEventListener('visibilitychange', () => {
    if (sessionReplaced) return;
    if (document.visibilityState === 'visible') {
      if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
        if (state.reconnectTimer) {
          clearTimeout(state.reconnectTimer);
          state.reconnectTimer = null;
        }
        state.reconnectAttempts = 0;
        connectWebSocket();
      }
    }
  });

  connectWebSocket();
})();
