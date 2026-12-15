(function () {
  const CP = (window.CineParty = window.CineParty || {});
  const { state } = CP;

  const connDot = document.getElementById('connDot');
  const connText = document.getElementById('connText');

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
        if (typeof msg.serverTime === 'number') {
          state.serverClockOffsetMs = msg.serverTime - Date.now();
        }
        if (msg.lobby) {
          CP.ui.renderLobby(msg.lobby);
        }
        // Seamless room resumption after a network blip
        if (msg.resumedRoom) {
          CP.ui.enterRoomView(msg.resumedRoom, true);
        } else if (state.currentRoom) {
          // Room expired during a long offline period; try rejoining cleanly
          CP.sendWs({
            type: 'join_room',
            roomId: state.currentRoom.id,
            userName: CP.getUserName(),
            password: sessionStorage.getItem('room_pass_' + state.currentRoom.id) || ''
          });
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
          if (msg.code === 'NOT_FOUND' && state.currentRoom) {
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
          state.currentRoom.hostId !== state.sessionId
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
    // Exponential backoff with small jitter: 1s, 2s, 4s, 8s, max 10s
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

    ws.onclose = () => {
      if (state.ws === ws) {
        state.ws = null;
        scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose will follow and trigger exponential backoff reconnect
    };
  }

  // Keep WebSocket warm & update server clock offset every 20s
  setInterval(() => {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      CP.sendWs({ type: 'ping', t: Date.now() });
    }
  }, 20000);

  // Authoritative host sync pulse every 4s
  setInterval(() => {
    const room = state.currentRoom;
    const videoEl = CP.player && CP.player.videoEl;
    if (!room || room.hostId !== state.sessionId) return;
    if (!room.media || room.media.type !== 'url') return;
    if (!videoEl || (!videoEl.src && !state.hlsInstance)) return;

    CP.sendWs({
      type: 'host_pulse',
      currentTime: videoEl.currentTime || 0,
      playing: !videoEl.paused
    });
  }, 4000);

  // Reconnect immediately if network comes back or tab wakes up
  window.addEventListener('online', () => {
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    state.reconnectAttempts = 0;
    connectWebSocket();
  });

  document.addEventListener('visibilitychange', () => {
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

  // Start connection
  connectWebSocket();
})();
