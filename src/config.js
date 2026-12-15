const crypto = require('crypto');

const CONFIG = {
  PORT: Number(process.env.PORT) || 8080,
  MAX_ROOM_USERS: 5,

  // Heartbeat & Reconnect timings tuned for high-jitter / unstable networks
  HEARTBEAT_CHECK_MS: 15000,      // Check client liveness every 15s
  CLIENT_IDLE_TIMEOUT_MS: 45000,  // Terminate socket only after 45s of total silence
  RECONNECT_GRACE_MS: 20000,      // Keep room & host role for 20s after unexpected drop

  // Rate limiting per WebSocket connection
  RATE_WINDOW_MS: 5000,
  RATE_MAX_MESSAGES: 60,
  MAX_WS_PAYLOAD_BYTES: 16 * 1024, // 16 KB max per WS frame

  // Input limits
  MAX_NAME_LEN: 24,
  MAX_ROOM_TITLE_LEN: 40,
  MAX_PASSWORD_LEN: 30,
  MAX_CHAT_LEN: 400,
  MAX_URL_LEN: 2048,

  AVATAR_COLORS: [
    '#E50914', '#6366F1', '#10B981', '#F59E0B', '#EC4899',
    '#06B6D4', '#8B5CF6', '#F97316', '#14B8A6', '#3B82F6'
  ],

  ALLOWED_EMOJIS: ['❤️', '😂', '😱', '🔥', '👏', '🍿', '😢', '🤯'],

  ALLOWED_MEMBER_STATUSES: ['watching', 'buffering', 'paused'],

  ALLOWED_STICKERS: [
    'popcorn', 'love', 'laugh', 'shock', 'scared', 'masterpiece',
    'fire', 'cry', 'brb', 'sleepy', 'clap', 'sus', 'cool',
    'letsgo', 'angry', 'party'
  ]
};

function cleanStr(val, maxLen = 60) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function cleanSessionId(val) {
  if (typeof val !== 'string') return '';
  const cleaned = val.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned.length >= 8 ? cleaned : '';
}

function isValidHttpUrl(str) {
  if (typeof str !== 'string' || str.length === 0 || str.length > CONFIG.MAX_URL_LEN) {
    return false;
  }
  try {
    const u = new URL(str.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function randomAvatarColor() {
  return CONFIG.AVATAR_COLORS[crypto.randomInt(0, CONFIG.AVATAR_COLORS.length)];
}

module.exports = {
  CONFIG,
  cleanStr,
  cleanSessionId,
  isValidHttpUrl,
  randomAvatarColor
};
