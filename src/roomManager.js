const crypto = require('crypto');
const WebSocket = require('ws');
const { CONFIG, randomAvatarColor } = require('./config');

class RoomManager {
  constructor() {
    /** @type {Map<string, object>} roomId -> Room */
    this.rooms = new Map();
    /** @type {Map<string, string>} sessionId -> roomId */
    this.sessionToRoom = new Map();
    /** @type {Function|null} */
    this.onLobbyChanged = null;
  }

  generateRoomId() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let id = '';
    do {
      id = '';
      for (let i = 0; i < 6; i++) {
        id += chars[crypto.randomInt(0, chars.length)];
      }
    } while (this.rooms.has(id));
    return id;
  }

  sendJson(ws, payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  broadcastToRoom(room, payload, excludeSessionId = null) {
    if (!room) return;
    const raw = JSON.stringify(payload);
    for (const member of room.members.values()) {
      if (excludeSessionId && member.id === excludeSessionId) continue;
      if (member.connected && member.ws && member.ws.readyState === WebSocket.OPEN) {
        member.ws.send(raw);
      }
    }
  }

  notifyLobbyChanged() {
    if (typeof this.onLobbyChanged === 'function') {
      this.onLobbyChanged();
    }
  }

  getRoom(roomId) {
    return this.rooms.get(roomId) || null;
  }

  getRoomBySession(sessionId) {
    const roomId = this.sessionToRoom.get(sessionId);
    if (!roomId) return null;
    const room = this.rooms.get(roomId);
    if (!room) {
      this.sessionToRoom.delete(sessionId);
      return null;
    }
    return room;
  }

  getEffectiveTime(room) {
    if (!room || !room.media || room.media.type === 'none') return 0;
    if (room.media.playing) {
      const elapsed = Math.max(0, (Date.now() - room.media.updatedAt) / 1000);
      return room.media.currentTime + elapsed;
    }
    return room.media.currentTime;
  }

  canControl(room, sessionId) {
    if (!room) return false;
    return room.hostId === sessionId || room.allowAllControl === true;
  }

  serializeRoomState(room) {
    const members = [];
    for (const m of room.members.values()) {
      members.push({
        id: m.id,
        name: m.name,
        avatarColor: m.avatarColor,
        status: m.connected ? m.status : 'reconnecting',
        connected: m.connected,
        isHost: m.id === room.hostId
      });
    }
    return {
      id: room.id,
      title: room.title,
      hasPassword: Boolean(room.password),
      hostId: room.hostId,
      allowAllControl: room.allowAllControl,
      maxUsers: CONFIG.MAX_ROOM_USERS,
      members,
      media: {
        type: room.media.type, // 'none' | 'url'
        url: room.media.url,
        fileName: room.media.fileName,
        playing: room.media.playing,
        currentTime: this.getEffectiveTime(room),
        serverTime: Date.now()
      }
    };
  }

  buildLobbyPayload(totalOnline = 0) {
    const list = [];
    for (const room of this.rooms.values()) {
      if (room.members.size === 0) continue;

      const membersList = [];
      let connectedCount = 0;
      for (const m of room.members.values()) {
        if (m.connected) connectedCount++;
        membersList.push({
          name: m.name,
          avatarColor: m.avatarColor,
          isHost: m.id === room.hostId,
          connected: m.connected
        });
      }

      // Do not show a room in the public lobby if all members are currently disconnected
      if (connectedCount === 0) continue;

      list.push({
        id: room.id,
        title: room.title,
        hasPassword: Boolean(room.password),
        memberCount: room.members.size,
        maxUsers: CONFIG.MAX_ROOM_USERS,
        members: membersList,
        movieTitle: room.media.fileName || '',
        mediaType: room.media.type,
        isPlaying: room.media.playing
      });
    }

    return {
      type: 'lobby_list',
      rooms: list,
      totalOnline
    };
  }

  /**
   * Safely replace a stale/half-open socket with a fresh socket for the same session.
   * Prevents duplicate "ghost" users and preserves host role seamlessly.
   */
  replaceMemberSocket(member, newWs) {
    if (member.disconnectTimer) {
      clearTimeout(member.disconnectTimer);
      member.disconnectTimer = null;
    }
    if (member.ws && member.ws !== newWs) {
      const oldWs = member.ws;
      oldWs._replaced = true;
      try {
        oldWs.terminate();
      } catch {
        // ignore termination error on dead socket
      }
    }
    member.ws = newWs;
    member.connected = true;
    if (member.status === 'reconnecting') {
      member.status = 'watching';
    }
  }

  /**
   * Attempt to resume an existing room session when a client reconnects.
   * Returns the room if resumed, or null if session is not in any active room.
   */
  resumeSession(sessionId, ws, userName = '') {
    const room = this.getRoomBySession(sessionId);
    if (!room) return null;

    const member = room.members.get(sessionId);
    if (!member) {
      this.sessionToRoom.delete(sessionId);
      return null;
    }

    const wasDisconnected = !member.connected;
    if (userName) {
      member.name = userName;
    }
    this.replaceMemberSocket(member, ws);

    if (wasDisconnected) {
      this.broadcastToRoom(room, {
        type: 'system_msg',
        text: `🔄 اتصال «${member.name}» مجدداً برقرار شد.`
      }, sessionId);
    }

    this.broadcastToRoom(room, {
      type: 'room_state',
      room: this.serializeRoomState(room)
    });
    this.notifyLobbyChanged();
    return room;
  }

  createRoom({ sessionId, ws, userName, avatarColor, roomTitle, password }) {
    // Cleanly leave any previous room this session was in
    this.removeMemberImmediately(sessionId, 'left');

    const roomId = this.generateRoomId();
    const room = {
      id: roomId,
      title: roomTitle,
      password,
      hostId: sessionId,
      allowAllControl: false,
      createdAt: Date.now(),
      media: {
        type: 'none',
        url: '',
        fileName: '',
        playing: false,
        currentTime: 0,
        updatedAt: Date.now()
      },
      members: new Map()
    };

    room.members.set(sessionId, {
      id: sessionId,
      name: userName,
      avatarColor: avatarColor || randomAvatarColor(),
      status: 'watching',
      ws,
      connected: true,
      disconnectTimer: null,
      joinedAt: Date.now()
    });

    this.rooms.set(roomId, room);
    this.sessionToRoom.set(sessionId, roomId);
    this.notifyLobbyChanged();

    return room;
  }

  joinRoom({ roomId, sessionId, ws, userName, avatarColor, password }) {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false, code: 'NOT_FOUND', message: 'اتاقی با این کد پیدا نشد یا بسته شده است.' };
    }

    const existingMember = room.members.get(sessionId);
    if (existingMember) {
      // Same tab reconnecting or syncing — replace socket instead of creating a duplicate!
      if (userName) existingMember.name = userName;
      const wasDisconnected = !existingMember.connected;
      this.replaceMemberSocket(existingMember, ws);
      this.sessionToRoom.set(sessionId, roomId);

      if (wasDisconnected) {
        this.broadcastToRoom(room, {
          type: 'system_msg',
          text: `🔄 اتصال «${existingMember.name}» مجدداً برقرار شد.`
        }, sessionId);
      }

      this.broadcastToRoom(room, {
        type: 'room_state',
        room: this.serializeRoomState(room)
      });
      this.notifyLobbyChanged();
      return { ok: true, room, reconnected: true };
    }

    // Check password and capacity for genuinely new members
    if (room.password && room.password !== password) {
      return { ok: false, code: 'WRONG_PASSWORD', message: 'رمز عبور اتاق اشتباه است!' };
    }
    if (room.members.size >= CONFIG.MAX_ROOM_USERS) {
      return { ok: false, code: 'ROOM_FULL', message: `ظرفیت این اتاق (${CONFIG.MAX_ROOM_USERS} نفر) تکمیل شده است.` };
    }

    // Leave any other room this session might currently be in
    const prevRoomId = this.sessionToRoom.get(sessionId);
    if (prevRoomId && prevRoomId !== roomId) {
      this.removeMemberImmediately(sessionId, 'left');
    }

    room.members.set(sessionId, {
      id: sessionId,
      name: userName,
      avatarColor: avatarColor || randomAvatarColor(),
      status: 'watching',
      ws,
      connected: true,
      disconnectTimer: null,
      joinedAt: Date.now()
    });
    this.sessionToRoom.set(sessionId, roomId);

    this.broadcastToRoom(room, {
      type: 'system_msg',
      text: `👋 «${userName}» وارد اتاق شد.`
    });
    this.broadcastToRoom(room, {
      type: 'room_state',
      room: this.serializeRoomState(room)
    });
    this.notifyLobbyChanged();

    return { ok: true, room, reconnected: false };
  }

  /**
   * Called on unexpected WebSocket close/drop.
   * Starts a Grace Period so brief network drops do NOT destroy the room or lose Host role.
   */
  handleUnexpectedDisconnect(sessionId, closedWs) {
    const room = this.getRoomBySession(sessionId);
    if (!room) return;

    const member = room.members.get(sessionId);
    if (!member) return;

    // Ignore close events from sockets that were already replaced by a newer connection
    if (member.ws && member.ws !== closedWs) return;

    member.ws = null;
    member.connected = false;
    member.status = 'reconnecting';

    if (member.disconnectTimer) {
      clearTimeout(member.disconnectTimer);
    }

    member.disconnectTimer = setTimeout(() => {
      member.disconnectTimer = null;
      this.removeMemberImmediately(sessionId, 'timeout');
    }, CONFIG.RECONNECT_GRACE_MS);

    this.broadcastToRoom(room, {
      type: 'room_state',
      room: this.serializeRoomState(room)
    });
    this.notifyLobbyChanged();
  }

  /**
   * Permanently removes a member from their room (explicit leave, kick, or grace-period expiry).
   * Guarantees host migration and automatic deletion of empty rooms.
   */
  removeMemberImmediately(sessionId, reason = 'left') {
    const roomId = this.sessionToRoom.get(sessionId);
    if (!roomId) return false;

    this.sessionToRoom.delete(sessionId);
    const room = this.rooms.get(roomId);
    if (!room) {
      this.notifyLobbyChanged();
      return false;
    }

    const member = room.members.get(sessionId);
    if (!member) {
      this.notifyLobbyChanged();
      return false;
    }

    if (member.disconnectTimer) {
      clearTimeout(member.disconnectTimer);
      member.disconnectTimer = null;
    }

    room.members.delete(sessionId);

    // If room is now empty, delete it immediately
    if (room.members.size === 0) {
      this.rooms.delete(roomId);
      this.notifyLobbyChanged();
      return true;
    }

    // Notify remaining members
    const name = member.name || 'کاربر';
    if (reason === 'kicked') {
      this.broadcastToRoom(room, { type: 'system_msg', text: `«${name}» توسط میزبان از اتاق اخراج شد.` });
    } else if (reason === 'timeout') {
      this.broadcastToRoom(room, { type: 'system_msg', text: `«${name}» به دلیل قطع اتصال از اتاق خارج شد.` });
    } else {
      this.broadcastToRoom(room, { type: 'system_msg', text: `«${name}» اتاق را ترک کرد.` });
    }

    // Migrate host if the host left (prefer an actively connected member)
    if (room.hostId === sessionId) {
      let nextHost = null;
      for (const candidate of room.members.values()) {
        if (candidate.connected) {
          nextHost = candidate;
          break;
        }
      }
      if (!nextHost) {
        nextHost = room.members.values().next().value || null;
      }
      if (nextHost) {
        room.hostId = nextHost.id;
        this.broadcastToRoom(room, {
          type: 'system_msg',
          text: `👑 «${nextHost.name}» به عنوان میزبان جدید انتخاب شد.`
        });
      }
    }

    this.broadcastToRoom(room, {
      type: 'room_state',
      room: this.serializeRoomState(room)
    });
    this.notifyLobbyChanged();
    return true;
  }

  getStats() {
    let totalMembers = 0;
    for (const room of this.rooms.values()) {
      totalMembers += room.members.size;
    }
    return {
      rooms: this.rooms.size,
      members: totalMembers
    };
  }
}

module.exports = RoomManager;
