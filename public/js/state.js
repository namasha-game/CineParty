(function () {
  const CP = (window.CineParty = window.CineParty || {});

  function generateTabSessionId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'sid_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
  }

  let storedSid = sessionStorage.getItem('cineparty_sid');
  if (!storedSid || storedSid.length < 8) {
    storedSid = generateTabSessionId();
    sessionStorage.setItem('cineparty_sid', storedSid);
  }

  CP.STICKERS = [
    {
      id: 'popcorn',
      label: 'پاپ‌کورن آماده!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#1E1B4B"/><circle cx="36" cy="36" r="11" fill="#FDE047"/><circle cx="52" cy="31" r="12" fill="#FEF08A"/><circle cx="65" cy="37" r="10" fill="#FACC15"/><circle cx="44" cy="42" r="10" fill="#FEF9C3"/><polygon points="28,44 72,44 65,84 35,84" fill="#EF4444"/><polygon points="37,44 45,44 43,84 38,84" fill="#FFF"/><polygon points="55,44 63,44 60,84 55,84" fill="#FFF"/></svg>`
    },
    {
      id: 'love',
      label: 'عاشقش شدم!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#4C0519"/><path d="M50 78 C20 58 18 32 35 25 C44 21 50 30 50 30 C50 30 56 21 65 25 C82 32 80 58 50 78 Z" fill="#F43F5E"/><circle cx="37" cy="36" r="4" fill="#FDA4AF"/></svg>`
    },
    {
      id: 'laugh',
      label: 'مردم از خنده',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#F59E0B"/><path d="M26 42 L38 36 L38 46 Z" fill="#451A03"/><path d="M74 42 L62 36 L62 46 Z" fill="#451A03"/><path d="M28 56 Q50 84 72 56 Z" fill="#7F1D1D"/><path d="M32 56 Q50 64 68 56 Z" fill="#FFF"/><ellipse cx="19" cy="52" rx="5" ry="9" fill="#38BDF8" transform="rotate(-25 19 52)"/><ellipse cx="81" cy="52" rx="5" ry="9" fill="#38BDF8" transform="rotate(25 81 52)"/></svg>`
    },
    {
      id: 'shock',
      label: 'پشمام!!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#6366F1"/><circle cx="36" cy="40" r="9" fill="#FFF"/><circle cx="36" cy="40" r="4" fill="#0F172A"/><circle cx="64" cy="40" r="9" fill="#FFF"/><circle cx="64" cy="40" r="4" fill="#0F172A"/><ellipse cx="50" cy="68" rx="11" ry="15" fill="#1E1B4B"/><path d="M26 26 Q36 20 44 27" stroke="#FFF" stroke-width="3" fill="none"/><path d="M74 26 Q64 20 56 27" stroke="#FFF" stroke-width="3" fill="none"/></svg>`
    },
    {
      id: 'scared',
      label: 'ترسیدم!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#0F172A"/><path d="M25 55 Q25 22 50 22 Q75 22 75 55 L75 78 L65 70 L55 78 L50 70 L45 78 L35 70 L25 78 Z" fill="#E2E8F0"/><circle cx="40" cy="44" r="5" fill="#0F172A"/><circle cx="60" cy="44" r="5" fill="#0F172A"/><ellipse cx="50" cy="59" rx="6" ry="9" fill="#0F172A"/></svg>`
    },
    {
      id: 'masterpiece',
      label: 'شاهکاره!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#311042"/><polygon points="50,16 60,38 84,41 66,57 71,81 50,69 29,81 34,57 16,41 40,38" fill="#FACC15" stroke="#FEF08A" stroke-width="2"/></svg>`
    },
    {
      id: 'fire',
      label: 'چه صحنه‌ای!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#431407"/><path d="M50 15 C68 34 78 52 70 70 C64 82 36 82 30 70 C22 54 34 38 40 32 C38 42 45 45 45 45 C42 32 50 15 50 15 Z" fill="#F97316"/><path d="M50 40 C60 52 62 66 50 74 C38 66 40 52 50 40 Z" fill="#FDE047"/></svg>`
    },
    {
      id: 'cry',
      label: 'اشکم دراومد',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#0284C7"/><path d="M28 42 Q36 48 44 42" stroke="#0F172A" stroke-width="4" fill="none"/><path d="M56 42 Q64 48 72 42" stroke="#0F172A" stroke-width="4" fill="none"/><rect x="31" y="46" width="8" height="34" rx="4" fill="#BAE6FD"/><rect x="61" y="46" width="8" height="34" rx="4" fill="#BAE6FD"/><path d="M38 68 Q50 58 62 68" stroke="#0F172A" stroke-width="4" fill="none"/></svg>`
    },
    {
      id: 'brb',
      label: 'صبر کن الان میام',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#1E293B"/><circle cx="50" cy="50" r="32" fill="#0F172A" stroke="#38BDF8" stroke-width="4"/><line x1="50" y1="50" x2="50" y2="30" stroke="#F8FAFC" stroke-width="4" stroke-linecap="round"/><line x1="50" y1="50" x2="65" y2="50" stroke="#F43F5E" stroke-width="4" stroke-linecap="round"/></svg>`
    },
    {
      id: 'sleepy',
      label: 'خوابم برد...',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#1E1B4B"/><path d="M28 48 Q36 54 44 48" stroke="#A5B4FC" stroke-width="3.5" fill="none"/><path d="M56 48 Q64 54 72 48" stroke="#A5B4FC" stroke-width="3.5" fill="none"/><circle cx="50" cy="66" r="6" fill="#818CF8"/><text x="64" y="34" fill="#FDE047" font-size="16" font-weight="bold">Z</text><text x="75" y="23" fill="#FDE047" font-size="12" font-weight="bold">z</text></svg>`
    },
    {
      id: 'clap',
      label: 'ایول دمش گرم',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#064E3B"/><path d="M35 65 L28 42 Q32 38 37 44 L44 58 Z" fill="#FBBF24"/><path d="M46 62 L44 32 Q50 30 53 36 L55 58 Z" fill="#FCD34D"/><path d="M56 64 L62 36 Q68 37 67 44 L62 66 Z" fill="#FBBF24"/><ellipse cx="50" cy="68" rx="18" ry="12" fill="#F59E0B"/></svg>`
    },
    {
      id: 'sus',
      label: 'مشکوکه ها!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#334155"/><rect x="26" y="38" width="18" height="8" rx="4" fill="#FFF"/><circle cx="38" cy="42" r="3" fill="#0F172A"/><rect x="56" y="38" width="18" height="8" rx="4" fill="#FFF"/><circle cx="68" cy="42" r="3" fill="#0F172A"/><line x1="36" y1="66" x2="64" y2="62" stroke="#F8FAFC" stroke-width="4" stroke-linecap="round"/></svg>`
    },
    {
      id: 'cool',
      label: 'خفن و گنگ',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#EAB308"/><rect x="20" y="35" width="26" height="14" rx="4" fill="#090D16"/><rect x="54" y="35" width="26" height="14" rx="4" fill="#090D16"/><line x1="46" y1="40" x2="54" y2="40" stroke="#090D16" stroke-width="4"/><path d="M34 64 Q50 74 66 62" stroke="#090D16" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`
    },
    {
      id: 'letsgo',
      label: 'بزن بریم!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#172554"/><path d="M50 18 C64 32 66 54 58 68 L42 68 C34 54 36 32 50 18 Z" fill="#F8FAFC"/><circle cx="50" cy="44" r="7" fill="#3B82F6"/><polygon points="42,68 58,68 50,86" fill="#F97316"/></svg>`
    },
    {
      id: 'angry',
      label: 'عجب ضدحالی!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#991B1B"/><path d="M26 34 L44 42" stroke="#FFF" stroke-width="4" stroke-linecap="round"/><path d="M74 34 L56 42" stroke="#FFF" stroke-width="4" stroke-linecap="round"/><circle cx="36" cy="46" r="4" fill="#FFF"/><circle cx="64" cy="46" r="4" fill="#FFF"/><path d="M34 70 Q50 58 66 70" stroke="#FFF" stroke-width="4" fill="none"/></svg>`
    },
    {
      id: 'party',
      label: 'عالی بود!',
      svg: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#4C1D95"/><polygon points="28,74 44,32 70,58" fill="#F43F5E"/><circle cx="68" cy="28" r="5" fill="#FACC15"/><circle cx="80" cy="44" r="4" fill="#34D399"/><circle cx="54" cy="20" r="4" fill="#38BDF8"/></svg>`
    }
  ];

  CP.STICKER_MAP = new Map(CP.STICKERS.map((s) => [s.id, s]));

  CP.state = {
    ws: null,
    sessionId: storedSid, // Private per-tab auth token (only sent in WS URL)
    publicId: null,       // Public member ID assigned by server
    currentRoom: null,
    pendingJoinRoomId: null,
    loadedMediaSignature: '',
    hlsInstance: null,
    serverClockOffsetMs: 0,
    reconnectAttempts: 0,
    reconnectTimer: null,
    lastStatusSent: '',
    subtitleCues: [],
    subtitleOffset: 0,
    subtitleFontSizes: ['0.95rem', '1.15rem', '1.45rem'],
    subtitleFontIdx: 1,
    forceHardSync: false,
    pendingLeaveRoom: false
  };

  // Safe HTML & attribute escaping (prevents XSS in both text nodes and quoted attributes)
  CP.escapeHtml = function (str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  CP.showToast = function (msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-8px)';
      setTimeout(() => el.remove(), 220);
    }, 3600);
  };

  CP.formatSeconds = function (sec) {
    if (!isFinite(sec) || sec < 0) return '00:00';
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  };

  CP.getUserName = function () {
    const input = document.getElementById('globalUserName');
    const val = input ? input.value.trim() : '';
    return val || 'تماشاگر';
  };

  CP.canIControl = function () {
    const room = CP.state.currentRoom;
    if (!room || !CP.state.publicId) return false;
    return room.hostId === CP.state.publicId || room.allowAllControl === true;
  };

  const nameInput = document.getElementById('globalUserName');
  if (nameInput) {
    const savedName = localStorage.getItem('cineparty_name') || ('تماشاگر_' + Math.floor(100 + Math.random() * 899));
    nameInput.value = savedName;
    nameInput.addEventListener('input', () => {
      localStorage.setItem('cineparty_name', nameInput.value.trim());
    });
  }
})();
