const crypto = require('crypto');
const WebSocket = require('ws');
const { CONFIG, randomAvatarColor } = require('./config');

class RoomManager {
  constructor() {
    /** @type {Map<string, object>} roomId -> Room */
    this.rooms = new Map();
    /** @type {Map<string, string>} private sessionId -> roomId */
    this.sessionToRoom = new Map();
    /** @type {Map<string, string>} private sessionId -> publicId (safe to expose) */
    this.sessionPublicIds = new Map();
    /** @type {Map<string, { roomId: string, message: string, expiresAt: number }>} */
    this.pendingKicks = new Map();
    /** @type {Function|null} */
    this.onLobbyChanged = null;
    /** @type {Function|null} */
    this.hasActiveSocket = null;
  }

  /**
   * Returns a stable public identifier for a private sessionId.
   * Public IDs are safe to broadcast to other users; sessionId is NEVER exposed.
   */
  getOrCreatePublicId(sessionId) {
    let pubId = this.sessionPublicIds.get(sessionId);
    if (!pubId) {
      pubId = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      this.sessionPublicIds.set(sessionId, pubId);
    }
    return pubId;
  }

  recordPendingKick(sessionId, roomId, message) {
    if (!sessionId) return;
    const now = Date.now();
    for (const [sid, entry] of this.pendingKicks.entries()) {
      if (entry.expiresAt <= now) {
        this.pendingKicks.delete(sid);
      }
    }
    this.pendingKicks.set(sessionId, {
      roomId,
      message,
      expiresAt: now + 5 * 60 * 1000
    });
  }

  consumePendingKick(sessionId) {
    if (!sessionId) return null;
    const entry = this.pendingKicks.get(sessionId);
    if (!entry) return null;
    this.pendingKicks.delete(sessionId);
    if (entry.expiresAt <= Date.now()) return null;
    return { roomId: entry.roomId, message: entry.message };
  }

  cleanupPublicIdIfUnused(sessionId) {
    if (!sessionId || this.sessionToRoom.has(sessionId)) return;
    if (typeof this.hasActiveSocket === 'function' && this.hasActiveSocket(sessionId)) return;
    this.sessionPublicIds.delete(sessionId);
  }

  findMemberByPublicId(room, publicId) {
    if (!room || !publicId) return null;
    for (const member of room.members.values()) {
      if (member.publicId === publicId) return member;
    }
    return null;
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
      if (excludeSessionId && member.sessionId === excludeSessionId) continue;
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
    return room.hostSessionId === sessionId || room.allowAllControl === true;
  }

  serializeRoomState(room) {
    const members = [];
    for (const m of room.members.values()) {
      members.push({
        id: m.publicId,
        name: m.name,
        avatarColor: m.avatarColor,
        status: m.connected ? m.status : 'reconnecting',
        connected: m.connected,
        isHost: m.sessionId === room.hostSessionId
      });
    }
    const hostMember = room.members.get(room.hostSessionId);
    return {
      id: room.id,
      title: room.title,
      hasPassword: Boolean(room.password),
      hostId: hostMember ? hostMember.publicId : null,
      allowAllControl: room.allowAllControl,
      maxUsers: CONFIG.MAX_ROOM_USERS,
      members,
      media: {
        type: room.media.type, // 'none' | 'url'
        url: room.media.url,
        fileName: room.media.fileName,
        playing: room.media.playing,
        currentTime: this.getEffectiveTime(room),
        serverTime: Date.now(),
        version: room.media.version || 0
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
          isHost: m.sessionId === room.hostSessionId,
          connected: m.connected
        });
      }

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

  replaceMemberSocket(member, newWs) {
    if (member.disconnectTimer) {
      clearTimeout(member.disconnectTimer);
      member.disconnectTimer = null;
    }
    if (member.ws && member.ws !== newWs) {
      const oldWs = member.ws;
      oldWs._replaced = true;
      try {
        if (oldWs.readyState === WebSocket.OPEN) {
          oldWs.close(4001, 'Session replaced');
          setTimeout(() => {
            try { oldWs.terminate(); } catch {}
          }, 2000).unref();
        } else {
          oldWs.terminate();
        }
      } catch {
        try { oldWs.terminate(); } catch {}
      }
    }
    member.ws = newWs;
    member.connected = true;
    if (member.status === 'reconnecting') {
      member.status = 'watching';
    }
  }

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
    this.pendingKicks.delete(sessionId);
    this.removeMemberImmediately(sessionId, 'left');

    const roomId = this.generateRoomId();
    const publicId = this.getOrCreatePublicId(sessionId);

    const room = {
      id: roomId,
      title: roomTitle,
      password,
      hostSessionId: sessionId,
      allowAllControl: false,
      createdAt: Date.now(),
      media: {
        type: 'none',
        url: '',
        fileName: '',
        playing: false,
        currentTime: 0,
        updatedAt: Date.now(),
        lastCommandAt: 0,
        version: 0
      },
      members: new Map()
    };

    room.members.set(sessionId, {
      sessionId,
      publicId,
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

    if (room.password && room.password !== password) {
      return { ok: false, code: 'WRONG_PASSWORD', message: 'رمز عبور اتاق اشتباه است!' };
    }
    if (room.members.size >= CONFIG.MAX_ROOM_USERS) {
      return { ok: false, code: 'ROOM_FULL', message: `ظرفیت این اتاق (${CONFIG.MAX_ROOM_USERS} نفر) تکمیل شده است.` };
    }

    this.pendingKicks.delete(sessionId);
    const prevRoomId = this.sessionToRoom.get(sessionId);
    if (prevRoomId && prevRoomId !== roomId) {
      this.removeMemberImmediately(sessionId, 'left');
    }

    const publicId = this.getOrCreatePublicId(sessionId);
    room.members.set(sessionId, {
      sessionId,
      publicId,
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

  handleUnexpectedDisconnect(sessionId, closedWs) {
    const room = this.getRoomBySession(sessionId);
    if (!room) return;

    const member = room.members.get(sessionId);
    if (!member) return;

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

  removeMemberImmediately(sessionId, reason = 'left') {
    const roomId = this.sessionToRoom.get(sessionId);
    if (!roomId) return false;

    this.sessionToRoom.delete(sessionId);
    const room = this.rooms.get(roomId);
    if (!room) {
      this.cleanupPublicIdIfUnused(sessionId);
      this.notifyLobbyChanged();
      return false;
    }

    const member = room.members.get(sessionId);
    if (!member) {
      this.cleanupPublicIdIfUnused(sessionId);
      this.notifyLobbyChanged();
      return false;
    }

    if (member.disconnectTimer) {
      clearTimeout(member.disconnectTimer);
      member.disconnectTimer = null;
    }

    room.members.delete(sessionId);

    if (room.members.size === 0) {
      this.rooms.delete(roomId);
      this.cleanupPublicIdIfUnused(sessionId);
      this.notifyLobbyChanged();
      return true;
    }

    const name = member.name || 'کاربر';
    if (reason === 'kicked') {
      this.broadcastToRoom(room, { type: 'system_msg', text: `«${name}» توسط میزبان از اتاق اخراج شد.` });
    } else if (reason === 'timeout') {
      this.broadcastToRoom(room, { type: 'system_msg', text: `«${name}» به دلیل قطع اتصال از اتاق خارج شد.` });
    } else {
      this.broadcastToRoom(room, { type: 'system_msg', text: `«${name}» اتاق را ترک کرد.` });
    }

    if (room.hostSessionId === sessionId) {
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
        room.hostSessionId = nextHost.sessionId;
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
    this.cleanupPublicIdIfUnused(sessionId);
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
