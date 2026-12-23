const crypto = require('crypto');
const WebSocket = require('ws');
const {
  CONFIG,
  cleanStr,
  cleanSessionId,
  isValidHttpUrl,
  randomAvatarColor
} = require('./config');

function attachWebSocketHandler(server, roomManager) {
  const wss = new WebSocket.Server({
    server,
    maxPayload: CONFIG.MAX_WS_PAYLOAD_BYTES
  });

  function countActiveConnections() {
    let count = 0;
    for (const ws of wss.clients) {
      if (ws.readyState === WebSocket.OPEN && !ws._replaced) {
        count++;
      }
    }
    return count;
  }

  function broadcastLobby() {
    const payload = JSON.stringify(roomManager.buildLobbyPayload(countActiveConnections()));
    for (const ws of wss.clients) {
      if (ws.readyState === WebSocket.OPEN && !ws._replaced) {
        ws.send(payload);
      }
    }
  }

  function hasActiveSocket(sessionId) {
    for (const ws of wss.clients) {
      if (
        !ws._replaced &&
        ws.readyState === WebSocket.OPEN &&
        ws.clientMeta &&
        ws.clientMeta.sessionId === sessionId
      ) {
        return true;
      }
    }
    return false;
  }

  roomManager.onLobbyChanged = broadcastLobby;
  roomManager.hasActiveSocket = hasActiveSocket;

  wss.on('connection', (ws, req) => {
    let incomingSid = '';
    try {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      incomingSid = cleanSessionId(parsedUrl.searchParams.get('sid') || '');
    } catch {
      incomingSid = '';
    }

    const sessionId = incomingSid || crypto.randomUUID();
    const publicId = roomManager.getOrCreatePublicId(sessionId);

    const client = {
      sessionId,
      publicId,
      name: 'تماشاگر',
      avatarColor: randomAvatarColor(),
      msgCount: 0,
      msgWindowStart: Date.now()
    };

    ws.clientMeta = client;
    ws.lastActivityAt = Date.now();
    ws._replaced = false;

    const resumedRoom = roomManager.resumeSession(sessionId, ws);
    const pendingKick = resumedRoom ? null : roomManager.consumePendingKick(sessionId);

    // Ensure at most one active socket per sessionId (also covers duplicate tabs in lobby)
    for (const existingWs of wss.clients) {
      if (
        existingWs !== ws &&
        !existingWs._replaced &&
        existingWs.clientMeta &&
        existingWs.clientMeta.sessionId === sessionId
      ) {
        existingWs._replaced = true;
        try {
          if (existingWs.readyState === WebSocket.OPEN) {
            existingWs.close(4001, 'Session replaced');
            setTimeout(() => {
              try { existingWs.terminate(); } catch {}
            }, 2000).unref();
          } else {
            existingWs.terminate();
          }
        } catch {
          try { existingWs.terminate(); } catch {}
        }
      }
    }

    roomManager.sendJson(ws, {
      type: 'welcome',
      sessionId,
      publicId,
      serverTime: Date.now(),
      lobby: roomManager.buildLobbyPayload(countActiveConnections()),
      resumedRoom: resumedRoom ? roomManager.serializeRoomState(resumedRoom) : null,
      kicked: pendingKick
    });

    broadcastLobby();

    ws.on('pong', () => {
      ws.lastActivityAt = Date.now();
    });

    ws.on('message', (raw) => {
      if (ws._replaced) return;
      ws.lastActivityAt = Date.now();

      const now = Date.now();
      if (now - client.msgWindowStart > CONFIG.RATE_WINDOW_MS) {
        client.msgWindowStart = now;
        client.msgCount = 0;
      }
      client.msgCount++;
      if (client.msgCount > CONFIG.RATE_MAX_MESSAGES) return;

      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'ping': {
          roomManager.sendJson(ws, {
            type: 'pong',
            t: typeof msg.t === 'number' ? msg.t : Date.now(),
            serverTime: Date.now()
          });
          break;
        }

        case 'get_lobby': {
          roomManager.sendJson(ws, roomManager.buildLobbyPayload(countActiveConnections()));
          break;
        }

        case 'create_room': {
          const userName = cleanStr(msg.userName, CONFIG.MAX_NAME_LEN) || 'میزبان';
          const roomTitle = cleanStr(msg.roomTitle, CONFIG.MAX_ROOM_TITLE_LEN) || `اتاق سینمای ${userName}`;
          const password = cleanStr(msg.password, CONFIG.MAX_PASSWORD_LEN);

          client.name = userName;
          const room = roomManager.createRoom({
            sessionId: client.sessionId,
            ws,
            userName,
            avatarColor: client.avatarColor,
            roomTitle,
            password
          });

          roomManager.sendJson(ws, {
            type: 'joined_room',
            room: roomManager.serializeRoomState(room)
          });
          roomManager.broadcastToRoom(room, {
            type: 'system_msg',
            text: `🎬 اتاق «${room.title}» ساخته شد. کد اتاق: ${room.id}`
          });
          break;
        }

        case 'join_room': {
          const roomId = cleanStr(msg.roomId, 10).toUpperCase();
          const userName = cleanStr(msg.userName, CONFIG.MAX_NAME_LEN) || 'مهمان';
          const password = cleanStr(msg.password, CONFIG.MAX_PASSWORD_LEN);

          client.name = userName;
          const result = roomManager.joinRoom({
            roomId,
            sessionId: client.sessionId,
            ws,
            userName,
            avatarColor: client.avatarColor,
            password
          });

          if (!result.ok) {
            roomManager.sendJson(ws, {
              type: 'error',
              code: result.code,
              message: result.message
            });
            return;
          }

          roomManager.sendJson(ws, {
            type: 'joined_room',
            room: roomManager.serializeRoomState(result.room),
            reconnected: result.reconnected
          });
          break;
        }

        case 'leave_room': {
          roomManager.removeMemberImmediately(client.sessionId, 'left');
          roomManager.sendJson(ws, {
            type: 'left_room',
            lobby: roomManager.buildLobbyPayload(countActiveConnections())
          });
          break;
        }

        case 'kick_member': {
          const room = roomManager.getRoomBySession(client.sessionId);
          if (!room || room.hostSessionId !== client.sessionId) return;

          const targetPublicId = cleanSessionId(msg.targetId || '');
          if (!targetPublicId || targetPublicId === client.publicId) return;

          const targetMember = roomManager.findMemberByPublicId(room, targetPublicId);
          if (!targetMember) return;

          const kickMsg = 'شما توسط میزبان از اتاق اخراج شدید.';
          if (targetMember.ws && targetMember.ws.readyState === WebSocket.OPEN) {
            roomManager.sendJson(targetMember.ws, {
              type: 'kicked',
              message: kickMsg
            });
          } else {
            roomManager.recordPendingKick(targetMember.sessionId, room.id, kickMsg);
          }
          roomManager.removeMemberImmediately(targetMember.sessionId, 'kicked');
          break;
        }

        case 'toggle_control_mode': {
          const room = roomManager.getRoomBySession(client.sessionId);
          if (!room || room.hostSessionId !== client.sessionId) return;

          room.allowAllControl = !room.allowAllControl;
          roomManager.broadcastToRoom(room, {
            type: 'system_msg',
            text: room.allowAllControl
              ? '🔓 میزبان کنترل پخش فیلم را برای همه اعضای اتاق آزاد کرد.'
              : '🔒 میزبان کنترل پخش فیلم را محدود به خودش کرد.'
          });
          roomManager.broadcastToRoom(room, {
            type: 'room_state',
            room: roomManager.serializeRoomState(room)
          });
          break;
        }

        case 'set_media': {
          const room = roomManager.getRoomBySession(client.sessionId);
          if (!room || !roomManager.canControl(room, client.sessionId)) return;

          if (msg.mediaType === 'none') {
            const nowTs = Date.now();
            room.media = {
              type: 'none',
              url: '',
              fileName: '',
              playing: false,
              currentTime: 0,
              updatedAt: nowTs,
              lastCommandAt: nowTs,
              version: ((room.media && room.media.version) || 0) + 1
            };
            roomManager.broadcastToRoom(room, {
              type: 'room_state',
              room: roomManager.serializeRoomState(room)
            });
            broadcastLobby();
            return;
          }

          if (!isValidHttpUrl(msg.url)) {
            roomManager.sendJson(ws, {
              type: 'error',
              code: 'BAD_URL',
              message: 'لینک ویدیو معتبر نیست. لینک باید با http:// یا https:// شروع شود.'
            });
            return;
          }

          const url = msg.url.trim();
          const fileName = cleanStr(msg.fileName, 100) || 'فیلم آنلاین';

          const nowTs = Date.now();
          room.media = {
            type: 'url',
            url,
            fileName,
            playing: false,
            currentTime: 0,
            updatedAt: nowTs,
            lastCommandAt: nowTs,
            version: ((room.media && room.media.version) || 0) + 1
          };

          const actor = room.members.get(client.sessionId);
          const actorName = actor ? actor.name : 'کاربر';
          roomManager.broadcastToRoom(room, {
            type: 'system_msg',
            text: `🎥 «${actorName}» فیلم «${fileName}» را بارگذاری کرد.`
          });
          roomManager.broadcastToRoom(room, {
            type: 'room_state',
            room: roomManager.serializeRoomState(room)
          });
          broadcastLobby();
          break;
        }

        case 'playback': {
          const room = roomManager.getRoomBySession(client.sessionId);
          if (!room || !roomManager.canControl(room, client.sessionId)) return;
          if (room.media.type !== 'url') return;

          const action = msg.action;
          const time = typeof msg.currentTime === 'number' && isFinite(msg.currentTime) && msg.currentTime >= 0
            ? msg.currentTime
            : roomManager.getEffectiveTime(room);

          const nowTs = Date.now();
          if (action === 'play') {
            room.media.playing = true;
            room.media.currentTime = time;
            room.media.updatedAt = nowTs;
            room.media.lastCommandAt = nowTs;
          } else if (action === 'pause') {
            room.media.playing = false;
            room.media.currentTime = time;
            room.media.updatedAt = nowTs;
            room.media.lastCommandAt = nowTs;
          } else if (action === 'seek') {
            room.media.currentTime = time;
            room.media.updatedAt = nowTs;
            room.media.lastCommandAt = nowTs;
          } else {
            return;
          }

          const actor = room.members.get(client.sessionId);
          roomManager.broadcastToRoom(room, {
            type: 'playback_sync',
            action,
            playing: room.media.playing,
            currentTime: room.media.currentTime,
            serverTime: Date.now(),
            byName: actor ? actor.name : ''
          });
          broadcastLobby();
          break;
        }

        case 'host_pulse': {
          const room = roomManager.getRoomBySession(client.sessionId);
          if (!room || room.hostSessionId !== client.sessionId) return;
          if (room.media.type !== 'url') return;
          if (Date.now() - (room.media.lastCommandAt || 0) < 2000) return;

          const time = typeof msg.currentTime === 'number' && isFinite(msg.currentTime) && msg.currentTime >= 0
            ? msg.currentTime
            : null;
          if (time === null) return;

          room.media.currentTime = time;
          room.media.playing = Boolean(msg.playing);
          room.media.updatedAt = Date.now();

          roomManager.broadcastToRoom(room, {
            type: 'drift_pulse',
            playing: room.media.playing,
            currentTime: room.media.currentTime,
            serverTime: Date.now()
          }, client.sessionId);
          break;
        }

        case 'member_status': {
          const room = roomManager.getRoomBySession(client.sessionId);
          if (!room) return;
          const member = room.members.get(client.sessionId);
          if (!member) return;

          if (CONFIG.ALLOWED_MEMBER_STATUSES.includes(msg.status) && member.status !== msg.status) {
            member.status = msg.status;
            roomManager.broadcastToRoom(room, {
              type: 'room_state',
              room: roomManager.serializeRoomState(room)
            });
          }
          break;
        }

        case 'chat': {
          const room = roomManager.getRoomBySession(client.sessionId);
          if (!room) return;
          const member = room.members.get(client.sessionId);
          if (!member) return;

          const text = cleanStr(msg.text, CONFIG.MAX_CHAT_LEN);
          if (!text) return;

          roomManager.broadcastToRoom(room, {
            type: 'chat_msg',
            id: crypto.randomUUID(),
            senderId: member.publicId,
            senderName: member.name,
            avatarColor: member.avatarColor,
            isHost: member.sessionId === room.hostSessionId,
            kind: 'text',
            text,
            time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
          });
          break;
        }

        case 'sticker': {
          const room = roomManager.getRoomBySession(client.sessionId);
          if (!room) return;
          const member = room.members.get(client.sessionId);
          if (!member) return;

          const stickerId = cleanStr(msg.stickerId, 32);
          if (!CONFIG.ALLOWED_STICKERS.includes(stickerId)) return;

          roomManager.broadcastToRoom(room, {
            type: 'chat_msg',
            id: crypto.randomUUID(),
            senderId: member.publicId,
            senderName: member.name,
            avatarColor: member.avatarColor,
            isHost: member.sessionId === room.hostSessionId,
            kind: 'sticker',
            stickerId,
            time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
          });
          break;
        }

        case 'reaction': {
          const room = roomManager.getRoomBySession(client.sessionId);
          if (!room) return;
          const member = room.members.get(client.sessionId);
          if (!member) return;

          if (!CONFIG.ALLOWED_EMOJIS.includes(msg.emoji)) return;

          roomManager.broadcastToRoom(room, {
            type: 'floating_reaction',
            emoji: msg.emoji,
            senderName: member.name
          });
          break;
        }
      }
    });

    ws.on('close', () => {
      if (ws._replaced) return;
      roomManager.handleUnexpectedDisconnect(client.sessionId, ws);
      roomManager.cleanupPublicIdIfUnused(client.sessionId);
      broadcastLobby();
    });

    ws.on('error', () => {
      if (ws._replaced) return;
      roomManager.handleUnexpectedDisconnect(client.sessionId, ws);
    });
  });

  const heartbeatInterval = setInterval(() => {
    const now = Date.now();
    for (const ws of wss.clients) {
      if (ws._replaced) {
        try { ws.terminate(); } catch {}
        continue;
      }
      if (now - (ws.lastActivityAt || 0) > CONFIG.CLIENT_IDLE_TIMEOUT_MS) {
        try { ws.terminate(); } catch {}
        continue;
      }
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.ping(); } catch {}
      }
    }
  }, CONFIG.HEARTBEAT_CHECK_MS);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  return {
    wss,
    countActiveConnections,
    shutdown: () => {
      clearInterval(heartbeatInterval);
      for (const ws of wss.clients) {
        try { ws.close(1001, 'Server shutting down'); } catch {}
      }
      wss.close();
    }
  };
}

module.exports = { attachWebSocketHandler };
