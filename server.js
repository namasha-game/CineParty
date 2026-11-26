const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;
const MAX_ROOM_USERS = 5;

const HTML_PATH = path.join(__dirname, 'index.html');
let cachedHtml = null;

function getHtml() {
  if (!cachedHtml || process.env.NODE_ENV !== 'production') {
    cachedHtml = fs.readFileSync(HTML_PATH, 'utf8');
  }
  return cachedHtml;
}

const server = http.createServer((req, res) => {
  const urlPath = req.url.split('?')[0];
  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, clients: wss.clients.size }));
    return;
  }
  if (urlPath === '/' || urlPath === '/index.html') {
    try {
      const html = getHtml();
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(html);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Error loading index.html');
    }
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

const wss = new WebSocket.Server({ server });

// State
const rooms = new Map(); // roomId -> RoomObject

const AVATAR_COLORS = [
  '#E50914', '#6366F1', '#10B981', '#F59E0B', '#EC4899',
  '#06B6D4', '#8B5CF6', '#F97316', '#14B8A6', '#3B82F6'
];

function cleanStr(val, maxLen = 60) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function isValidHttpUrl(str) {
  if (typeof str !== 'string' || str.length > 2048) return false;
  try {
    const u = new URL(str);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function generateRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = '';
  do {
    id = '';
    for (let i = 0; i < 6; i++) {
      id += chars[crypto.randomInt(0, chars.length)];
    }
  } while (rooms.has(id));
  return id;
}

function getEffectiveTime(room) {
  if (!room.media || room.media.type === 'none') return 0;
  if (room.media.playing) {
    const elapsed = Math.max(0, (Date.now() - room.media.updatedAt) / 1000);
    return room.media.currentTime + elapsed;
  }
  return room.media.currentTime;
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToRoom(room, payload, excludeClientId = null) {
  const raw = JSON.stringify(payload);
  for (const member of room.members.values()) {
    if (excludeClientId && member.id === excludeClientId) continue;
    if (member.ws && member.ws.readyState === WebSocket.OPEN) {
      member.ws.send(raw);
    }
  }
}

function buildLobbyPayload() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.members.size === 0) continue;
    const membersList = [];
    for (const m of room.members.values()) {
      membersList.push({
        name: m.name,
        avatarColor: m.avatarColor,
        isHost: m.id === room.hostId
      });
    }
    list.push({
      id: room.id,
      title: room.title,
      hasPassword: Boolean(room.password),
      memberCount: room.members.size,
      maxUsers: MAX_ROOM_USERS,
      members: membersList,
      movieTitle: room.media.fileName || '',
      mediaType: room.media.type,
      isPlaying: room.media.playing
    });
  }
  return {
    type: 'lobby_list',
    rooms: list,
    totalOnline: wss.clients.size
  };
}

function broadcastLobby() {
  const payload = JSON.stringify(buildLobbyPayload());
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function serializeRoomState(room) {
  const members = [];
  for (const m of room.members.values()) {
    members.push({
      id: m.id,
      name: m.name,
      avatarColor: m.avatarColor,
      status: m.status,
      isHost: m.id === room.hostId
    });
  }
  const broadcaster = room.media.broadcasterId ? room.members.get(room.media.broadcasterId) : null;
  return {
    id: room.id,
    title: room.title,
    hasPassword: Boolean(room.password),
    hostId: room.hostId,
    allowAllControl: room.allowAllControl,
    maxUsers: MAX_ROOM_USERS,
    members,
    media: {
      type: room.media.type, // 'none' | 'url' | 'stream'
      url: room.media.url,
      fileName: room.media.fileName,
      broadcasterId: room.media.broadcasterId || null,
      broadcasterName: broadcaster ? broadcaster.name : '',
      playing: room.media.playing,
      currentTime: getEffectiveTime(room),
      serverTime: Date.now()
    }
  };
}

function leaveCurrentRoom(client, reason = 'left') {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  const oldRoomId = client.roomId;
  client.roomId = null;

  if (!room) {
    broadcastLobby();
    return;
  }

  const leavingMember = room.members.get(client.id);
  room.members.delete(client.id);

  if (room.members.size === 0) {
    rooms.delete(oldRoomId);
    broadcastLobby();
    return;
  }

  const name = leavingMember ? leavingMember.name : 'کاربر';
  if (reason === 'kicked') {
    broadcastToRoom(room, { type: 'system_msg', text: `«${name}» توسط میزبان از اتاق اخراج شد.` });
  } else {
    broadcastToRoom(room, { type: 'system_msg', text: `«${name}» اتاق را ترک کرد.` });
  }

  // If the leaving member was broadcasting a live file stream, reset media cleanly
  if (room.media.type === 'stream' && room.media.broadcasterId === client.id) {
    room.media = {
      type: 'none',
      url: '',
      fileName: '',
      broadcasterId: null,
      playing: false,
      currentTime: 0,
      updatedAt: Date.now()
    };
    broadcastToRoom(room, {
      type: 'system_msg',
      text: `📡 پخش زنده فایل به دلیل خروج «${name}» پایان یافت.`
    });
  }

  // Host migration if host left
  if (room.hostId === client.id) {
    const nextHost = room.members.values().next().value;
    if (nextHost) {
      room.hostId = nextHost.id;
      broadcastToRoom(room, {
        type: 'system_msg',
        text: `👑 «${nextHost.name}» به عنوان میزبان جدید انتخاب شد.`
      });
    }
  }

  broadcastToRoom(room, { type: 'room_state', room: serializeRoomState(room) });
  broadcastLobby();
}

function canControl(room, clientId) {
  return room.hostId === clientId || room.allowAllControl === true;
}

wss.on('connection', (ws) => {
  const client = {
    id: crypto.randomUUID(),
    name: 'تماشاگر',
    avatarColor: AVATAR_COLORS[crypto.randomInt(0, AVATAR_COLORS.length)],
    roomId: null,
    isAlive: true,
    msgCount: 0,
    msgWindowStart: Date.now()
  };

  ws.clientMeta = client;

  sendJson(ws, {
    type: 'welcome',
    clientId: client.id,
    lobby: buildLobbyPayload()
  });

  broadcastLobby();

  ws.on('pong', () => {
    client.isAlive = true;
  });

  ws.on('message', (raw) => {
    // Rate limiter: allow higher burst during WebRTC ICE candidate exchange (120 msgs / 5s)
    const now = Date.now();
    if (now - client.msgWindowStart > 5000) {
      client.msgWindowStart = now;
      client.msgCount = 0;
    }
    client.msgCount++;
    if (client.msgCount > 120) return;

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'ping': {
        sendJson(ws, { type: 'pong', t: msg.t || Date.now() });
        break;
      }

      case 'get_lobby': {
        sendJson(ws, buildLobbyPayload());
        break;
      }

      case 'create_room': {
        leaveCurrentRoom(client);
        const userName = cleanStr(msg.userName, 24) || 'میزبان';
        const roomTitle = cleanStr(msg.roomTitle, 40) || `اتاق سینمای ${userName}`;
        const password = cleanStr(msg.password, 30);

        client.name = userName;
        const roomId = generateRoomId();

        const room = {
          id: roomId,
          title: roomTitle,
          password,
          hostId: client.id,
          allowAllControl: false,
          media: {
            type: 'none',
            url: '',
            fileName: '',
            broadcasterId: null,
            playing: false,
            currentTime: 0,
            updatedAt: Date.now()
          },
          members: new Map()
        };

        room.members.set(client.id, {
          id: client.id,
          name: client.name,
          avatarColor: client.avatarColor,
          status: 'watching',
          ws
        });

        rooms.set(roomId, room);
        client.roomId = roomId;

        sendJson(ws, {
          type: 'joined_room',
          room: serializeRoomState(room)
        });
        broadcastToRoom(room, {
          type: 'system_msg',
          text: `🎬 اتاق «${room.title}» ساخته شد. کد اتاق: ${room.id}`
        });
        broadcastLobby();
        break;
      }

      case 'join_room': {
        const roomId = cleanStr(msg.roomId, 10).toUpperCase();
        const userName = cleanStr(msg.userName, 24) || 'مهمان';
        const password = cleanStr(msg.password, 30);

        const room = rooms.get(roomId);
        if (!room) {
          sendJson(ws, { type: 'error', code: 'NOT_FOUND', message: 'اتاقی با این کد پیدا نشد یا بسته شده است.' });
          return;
        }
        if (room.members.size >= MAX_ROOM_USERS && !room.members.has(client.id)) {
          sendJson(ws, { type: 'error', code: 'ROOM_FULL', message: 'ظرفیت این اتاق (۵ نفر) تکمیل شده است.' });
          return;
        }
        if (room.password && room.password !== password) {
          sendJson(ws, { type: 'error', code: 'WRONG_PASSWORD', message: 'رمز عبور اتاق اشتباه است!' });
          return;
        }

        if (client.roomId && client.roomId !== roomId) {
          leaveCurrentRoom(client);
        }

        client.name = userName;
        client.roomId = roomId;

        room.members.set(client.id, {
          id: client.id,
          name: client.name,
          avatarColor: client.avatarColor,
          status: 'watching',
          ws
        });

        sendJson(ws, {
          type: 'joined_room',
          room: serializeRoomState(room)
        });
        broadcastToRoom(room, {
          type: 'system_msg',
          text: `👋 «${client.name}» وارد اتاق شد.`
        });
        broadcastToRoom(room, {
          type: 'room_state',
          room: serializeRoomState(room)
        });
        broadcastLobby();
        break;
      }

      case 'leave_room': {
        leaveCurrentRoom(client, 'left');
        sendJson(ws, { type: 'left_room', lobby: buildLobbyPayload() });
        break;
      }

      case 'kick_member': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room || room.hostId !== client.id) return;
        const targetId = cleanStr(msg.targetId, 64);
        if (!targetId || targetId === client.id) return;
        const targetMember = room.members.get(targetId);
        if (targetMember && targetMember.ws && targetMember.ws.clientMeta) {
          sendJson(targetMember.ws, {
            type: 'kicked',
            message: 'شما توسط میزبان از اتاق اخراج شدید.'
          });
          leaveCurrentRoom(targetMember.ws.clientMeta, 'kicked');
        }
        break;
      }

      case 'toggle_control_mode': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room || room.hostId !== client.id) return;
        room.allowAllControl = !room.allowAllControl;
        broadcastToRoom(room, {
          type: 'system_msg',
          text: room.allowAllControl
            ? '🔓 میزبان کنترل پخش فیلم را برای همه اعضای اتاق آزاد کرد.'
            : '🔒 میزبان کنترل پخش فیلم را محدود به خودش کرد.'
        });
        broadcastToRoom(room, { type: 'room_state', room: serializeRoomState(room) });
        break;
      }

      case 'set_media': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room || !canControl(room, client.id)) return;

        const mediaType = msg.mediaType === 'url' ? 'url' : (msg.mediaType === 'stream' ? 'stream' : 'none');
        const fileName = cleanStr(msg.fileName, 100) || 'فیلم انتخاب شده';
        let url = '';

        if (mediaType === 'url') {
          if (!isValidHttpUrl(msg.url)) {
            sendJson(ws, { type: 'error', code: 'BAD_URL', message: 'لینک ویدیو معتبر نیست. لینک باید با http:// یا https:// شروع شود.' });
            return;
          }
          url = msg.url.trim();
        }

        room.media = {
          type: mediaType,
          url,
          fileName,
          broadcasterId: mediaType === 'stream' ? client.id : null,
          playing: mediaType === 'stream',
          currentTime: 0,
          updatedAt: Date.now()
        };

        const actor = room.members.get(client.id);
        const actorName = actor ? actor.name : 'کاربر';
        broadcastToRoom(room, {
          type: 'system_msg',
          text: mediaType === 'stream'
            ? `📡 «${actorName}» پخش زنده فایل «${fileName}» را برای همه اعضای اتاق شروع کرد!`
            : `🎥 «${actorName}» فیلم «${fileName}» را بارگذاری کرد.`
        });
        broadcastToRoom(room, { type: 'room_state', room: serializeRoomState(room) });
        broadcastLobby();
        break;
      }

      // ==================== WEBRTC SIGNALING FOR LIVE LOCAL FILE STREAM ====================
      case 'rtc_request_stream': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room || room.media.type !== 'stream' || !room.media.broadcasterId) return;
        const broadcaster = room.members.get(room.media.broadcasterId);
        if (broadcaster && broadcaster.id !== client.id) {
          sendJson(broadcaster.ws, {
            type: 'rtc_request_stream',
            requesterId: client.id,
            requesterName: client.name
          });
        }
        break;
      }

      case 'rtc_offer':
      case 'rtc_answer':
      case 'rtc_ice': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room) return;
        const targetId = cleanStr(msg.targetId, 64);
        if (!targetId) return;
        const targetMember = room.members.get(targetId);
        if (targetMember && targetMember.ws) {
          sendJson(targetMember.ws, {
            type: msg.type,
            senderId: client.id,
            sdp: msg.sdp || null,
            candidate: msg.candidate || null
          });
        }
        break;
      }

      case 'playback': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room || !canControl(room, client.id)) return;

        const action = msg.action; // 'play' | 'pause' | 'seek'
        const time = typeof msg.currentTime === 'number' && isFinite(msg.currentTime) && msg.currentTime >= 0
          ? msg.currentTime
          : getEffectiveTime(room);

        if (action === 'play') {
          room.media.playing = true;
          room.media.currentTime = time;
          room.media.updatedAt = Date.now();
        } else if (action === 'pause') {
          room.media.playing = false;
          room.media.currentTime = time;
          room.media.updatedAt = Date.now();
        } else if (action === 'seek') {
          room.media.currentTime = time;
          room.media.updatedAt = Date.now();
        } else {
          return;
        }

        // For live stream mode, broadcaster's video stream carries the visual/audio frames directly,
        // so we only broadcast playback status badge to lobby & guests
        if (room.media.type === 'stream') {
          broadcastToRoom(room, {
            type: 'stream_status_update',
            playing: room.media.playing
          }, client.id);
          broadcastLobby();
          return;
        }

        const actor = room.members.get(client.id);
        broadcastToRoom(room, {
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
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room || room.hostId !== client.id) return;
        if (room.media.type !== 'url') return;

        const time = typeof msg.currentTime === 'number' && isFinite(msg.currentTime) && msg.currentTime >= 0
          ? msg.currentTime
          : null;
        if (time === null) return;

        room.media.currentTime = time;
        room.media.playing = Boolean(msg.playing);
        room.media.updatedAt = Date.now();

        broadcastToRoom(room, {
          type: 'drift_pulse',
          playing: room.media.playing,
          currentTime: room.media.currentTime,
          serverTime: Date.now()
        }, client.id);
        break;
      }

      case 'member_status': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room) return;
        const member = room.members.get(client.id);
        if (!member) return;
        const allowed = ['watching', 'buffering', 'paused'];
        if (allowed.includes(msg.status) && member.status !== msg.status) {
          member.status = msg.status;
          broadcastToRoom(room, { type: 'room_state', room: serializeRoomState(room) });
        }
        break;
      }

      case 'chat': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room) return;
        const member = room.members.get(client.id);
        if (!member) return;

        const text = cleanStr(msg.text, 400);
        if (!text) return;

        broadcastToRoom(room, {
          type: 'chat_msg',
          id: crypto.randomUUID(),
          senderId: member.id,
          senderName: member.name,
          avatarColor: member.avatarColor,
          isHost: member.id === room.hostId,
          kind: 'text',
          text,
          time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
        });
        break;
      }

      case 'sticker': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room) return;
        const member = room.members.get(client.id);
        if (!member) return;

        const stickerId = cleanStr(msg.stickerId, 32);
        if (!stickerId) return;

        broadcastToRoom(room, {
          type: 'chat_msg',
          id: crypto.randomUUID(),
          senderId: member.id,
          senderName: member.name,
          avatarColor: member.avatarColor,
          isHost: member.id === room.hostId,
          kind: 'sticker',
          stickerId,
          time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
        });
        break;
      }

      case 'reaction': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room) return;
        const member = room.members.get(client.id);
        if (!member) return;

        const allowedEmojis = ['❤️', '😂', '😱', '🔥', '👏', '🍿', '😢', '🤯'];
        if (!allowedEmojis.includes(msg.emoji)) return;

        broadcastToRoom(room, {
          type: 'floating_reaction',
          emoji: msg.emoji,
          senderName: member.name
        });
        break;
      }
    }
  });

  ws.on('close', () => {
    leaveCurrentRoom(client, 'left');
    broadcastLobby();
  });

  ws.on('error', () => {
    leaveCurrentRoom(client, 'left');
  });
});

// 25s ping to prevent Render free-tier idle timeout while clients are connected
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.clientMeta && ws.clientMeta.isAlive === false) {
      ws.terminate();
      continue;
    }
    if (ws.clientMeta) ws.clientMeta.isAlive = false;
    ws.ping();
  }
}, 25000);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

server.listen(PORT, () => {
  console.log(`CineParty server running on port ${PORT}`);
});
