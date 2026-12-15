(function () {
  const CP = (window.CineParty = window.CineParty || {});
  const { state } = CP;

  const videoPlayer = document.getElementById('videoPlayer');
  const emptyStageOverlay = document.getElementById('emptyStageOverlay');
  const mediaErrorOverlay = document.getElementById('mediaErrorOverlay');
  const mediaErrorTitle = document.getElementById('mediaErrorTitle');
  const mediaErrorDesc = document.getElementById('mediaErrorDesc');
  const unmuteOverlay = document.getElementById('unmuteOverlay');
  const subtitleText = document.getElementById('subtitleText');
  const syncStatusPill = document.getElementById('syncStatusPill');
  const progressContainer = document.getElementById('progressContainer');
  const progressBar = document.getElementById('progressBar');
  const bufferBar = document.getElementById('bufferBar');
  const timeDisplay = document.getElementById('timeDisplay');

  let hasMediaError = false;
  let currentUrl = '';
  let pendingSync = null; // Latest authoritative sync state (fixes stale onloadedmetadata closure)

  function setSyncPill(text, mode = 'ok') {
    syncStatusPill.textContent = text;
    syncStatusPill.classList.remove('adjusting', 'error');
    if (mode === 'adjusting') syncStatusPill.classList.add('adjusting');
    if (mode === 'error') syncStatusPill.classList.add('error');
  }

  function showMediaError(title, desc) {
    hasMediaError = true;
    unmuteOverlay.classList.add('hidden');
    emptyStageOverlay.classList.add('hidden');
    mediaErrorTitle.textContent = title;
    mediaErrorDesc.textContent = desc;
    mediaErrorOverlay.classList.remove('hidden');
    setSyncPill('⚠️ خطای پخش', 'error');
  }

  function hideMediaError() {
    hasMediaError = false;
    mediaErrorOverlay.classList.add('hidden');
  }

  function isLikelyUnsupportedContainer(url) {
    return /\.(mkv|avi|wmv|flv|ts)(\?.*)?$/i.test(url || '');
  }

  function cleanupVideoPlayer() {
    if (state.hlsInstance) {
      state.hlsInstance.destroy();
      state.hlsInstance = null;
    }
    hasMediaError = false;
    currentUrl = '';
    pendingSync = null;
    videoPlayer.onloadedmetadata = null;
    videoPlayer.pause();
    videoPlayer.playbackRate = 1.0;
    videoPlayer.removeAttribute('src');
    videoPlayer.load();
    progressBar.style.width = '0%';
    bufferBar.style.width = '0%';
    timeDisplay.textContent = '00:00 / 00:00';
    unmuteOverlay.classList.add('hidden');
    mediaErrorOverlay.classList.add('hidden');
  }

  function attachSourceToVideo(srcUrl) {
    cleanupVideoPlayer();
    currentUrl = srcUrl;
    const isHls = /\.m3u8(\?.*)?$/i.test(srcUrl);

    if (isHls && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({
        maxBufferLength: 30,
        enableWorker: true
      });
      state.hlsInstance = hls;

      let recoveredOnce = false;
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (!data || !data.fatal) return;
        if (!recoveredOnce && data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
          recoveredOnce = true;
          hls.startLoad();
          return;
        }
        if (!recoveredOnce && data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          recoveredOnce = true;
          hls.recoverMediaError();
          return;
        }
        if (state.hlsInstance === hls) {
          state.hlsInstance = null;
        }
        try { hls.destroy(); } catch {}
        showMediaError(
          'خطا در پخش استریم HLS (M3U8)',
          'این استریم در دسترس نیست، منقضی شده یا سرور مبدا اجازه دسترسی مرورگر (CORS) را مسدود کرده است.'
        );
      });

      hls.loadSource(srcUrl);
      hls.attachMedia(videoPlayer);
    } else {
      videoPlayer.src = srcUrl;
    }
  }

  function loadRoomMedia(media) {
    emptyStageOverlay.classList.add('hidden');
    unmuteOverlay.classList.add('hidden');
    hideMediaError();

    if (!media || media.type === 'none' || !media.url) {
      cleanupVideoPlayer();
      emptyStageOverlay.classList.remove('hidden');
      setSyncPill('✅ آماده', 'ok');
      return;
    }

    if (isLikelyUnsupportedContainer(media.url)) {
      CP.showToast('هشدار: فایل‌های MKV ممکن است بسته به کدک (x265 / AC3) در مرورگر پخش نشوند.', 'warning');
    }

    attachSourceToVideo(media.url);
    pendingSync = {
      playing: Boolean(media.playing),
      currentTime: Number(media.currentTime) || 0,
      serverTime: media.serverTime || Date.now()
    };

    videoPlayer.onloadedmetadata = () => {
      videoPlayer.onloadedmetadata = null;
      if (hasMediaError || !pendingSync) return;
      const snap = pendingSync;
      pendingSync = null;
      applyPlaybackSync(snap.playing, snap.currentTime, snap.serverTime, true);
    };
  }

  function attemptSafePlay() {
    if (hasMediaError) return;
    const playPromise = videoPlayer.play();
    if (playPromise === undefined) return;

    playPromise
      .then(() => {
        unmuteOverlay.classList.add('hidden');
      })
      .catch((err) => {
        const errName = err && err.name ? err.name : '';

        if (errName === 'AbortError') return;

        if (errName === 'NotAllowedError') {
          videoPlayer.muted = true;
          document.getElementById('btnMute').textContent = '🔇';
          videoPlayer.play().catch(() => {});
          unmuteOverlay.classList.remove('hidden');
          return;
        }

        if (errName === 'NotSupportedError' || isLikelyUnsupportedContainer(currentUrl)) {
          showMediaError(
            'این فرمت یا کدک توسط مرورگر پشتیبانی نمی‌شود',
            'فایل‌های MKV (به‌خصوص نسخه‌های x265 یا دارای صدای AC3/DTS) توسط مرورگرها قابل پخش نیستند. لطفاً لینک مستقیم MP4 (H.264) یا M3U8 وارد کنید.'
          );
          return;
        }

        showMediaError(
          'خطا در شروع پخش ویدیو',
          'مرورگر نتوانست پخش این لینک را آغاز کند. از سالم بودن و مستقیم بودن لینک مطمئن شوید.'
        );
      });
  }

  function applyPlaybackSync(shouldPlay, targetTime, serverTime, isHardEvent) {
    // Always keep latest sync snapshot so slow metadata loads never revert to stale state
    pendingSync = {
      playing: Boolean(shouldPlay),
      currentTime: Number(targetTime) || 0,
      serverTime: serverTime || Date.now()
    };

    if ((!videoPlayer.src && !state.hlsInstance) || hasMediaError) return;
    if (videoPlayer.readyState < 1) return;
    pendingSync = null;

    const estimatedServerNow = Date.now() + (state.serverClockOffsetMs || 0);
    const networkDelaySec = serverTime ? Math.max(0, (estimatedServerNow - serverTime) / 1000) : 0;
    const expectedTime = shouldPlay ? (targetTime + Math.min(networkDelaySec, 1.5)) : targetTime;

    const current = videoPlayer.currentTime || 0;
    const diff = expectedTime - current;
    const absDiff = Math.abs(diff);

    if (isHardEvent || absDiff > 2.0) {
      videoPlayer.playbackRate = 1.0;
      if (isFinite(expectedTime) && expectedTime >= 0) {
        try {
          videoPlayer.currentTime = expectedTime;
        } catch {}
      }
      setSyncPill('✅ هماهنگ', 'ok');
    } else if (shouldPlay && absDiff > 0.35) {
      videoPlayer.playbackRate = diff > 0 ? 1.06 : 0.94;
      setSyncPill('⚡ تنظیم نرم...', 'adjusting');
    } else {
      videoPlayer.playbackRate = 1.0;
      setSyncPill('✅ هماهنگ', 'ok');
    }

    if (shouldPlay && videoPlayer.paused) {
      attemptSafePlay();
    } else if (!shouldPlay && !videoPlayer.paused) {
      videoPlayer.pause();
      videoPlayer.playbackRate = 1.0;
    }
  }

  videoPlayer.addEventListener('error', () => {
    if (!currentUrl) return;
    const err = videoPlayer.error;
    const code = err ? err.code : 0;

    if (code === 4 || isLikelyUnsupportedContainer(currentUrl)) {
      showMediaError(
        'فرمت یا کدک این فایل در مرورگر قابل پخش نیست',
        'این فایل احتمالاً با کانتینر MKV یا کدک ناسازگار (مثل x265 / AC3) ساخته شده یا سرور مبدا لینک مستقیم پخش نمی‌دهد.'
      );
    } else if (code === 3) {
      showMediaError(
        'خطا در رمزگشایی (Decode) ویدیو',
        'فایل ویدیو خراب است یا کدک تصویر/صدای آن در این مرورگر پشتیبانی نمی‌شود.'
      );
    } else if (code === 2) {
      showMediaError(
        'خطای شبکه در دریافت فیلم',
        'اتصال به سرور فایل فیلم برقرار نشد یا لینک منقضی شده است.'
      );
    } else {
      showMediaError(
        'امکان پخش این لینک وجود ندارد',
        'لطفاً از مستقیم بودن لینک (MP4 یا M3U8) و در دسترس بودن سرور آن مطمئن شوید.'
      );
    }
  });

  document.getElementById('btnDismissMediaError').addEventListener('click', () => {
    mediaErrorOverlay.classList.add('hidden');
  });

  document.getElementById('btnUnmuteNow').addEventListener('click', () => {
    videoPlayer.muted = false;
    document.getElementById('btnMute').textContent = '🔊';
    unmuteOverlay.classList.add('hidden');
    if (videoPlayer.paused && !hasMediaError) {
      attemptSafePlay();
    }
  });

  // ==================== PLAYER CONTROLS ====================
  function togglePlayPause() {
    if (hasMediaError) return;
    if (!CP.canIControl()) {
      CP.showToast('کنترل پخش در اختیار میزبان است.', 'error');
      return;
    }
    if (!videoPlayer.src && !state.hlsInstance) return;

    if (videoPlayer.paused) {
      CP.sendWs({ type: 'playback', action: 'play', currentTime: videoPlayer.currentTime || 0 });
    } else {
      CP.sendWs({ type: 'playback', action: 'pause', currentTime: videoPlayer.currentTime || 0 });
    }
  }

  function seekBy(deltaSec) {
    if (hasMediaError) return;
    if (!CP.canIControl()) {
      CP.showToast('کنترل پخش در اختیار میزبان است.', 'error');
      return;
    }
    if (!videoPlayer.src && !state.hlsInstance) return;
    const dur = isFinite(videoPlayer.duration) ? videoPlayer.duration : 999999;
    const nextTime = Math.max(0, Math.min(dur, (videoPlayer.currentTime || 0) + deltaSec));
    CP.sendWs({ type: 'playback', action: 'seek', currentTime: nextTime });
  }

  document.getElementById('btnPlayPause').addEventListener('click', togglePlayPause);
  videoPlayer.addEventListener('click', togglePlayPause);
  document.getElementById('btnBack10').addEventListener('click', () => seekBy(-10));
  document.getElementById('btnFwd10').addEventListener('click', () => seekBy(10));

  progressContainer.addEventListener('click', (e) => {
    if (hasMediaError) return;
    if (!CP.canIControl()) {
      CP.showToast('کنترل پخش در اختیار میزبان است.', 'error');
      return;
    }
    if (!videoPlayer.duration || !isFinite(videoPlayer.duration)) return;
    const rect = progressContainer.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetTime = ratio * videoPlayer.duration;
    CP.sendWs({ type: 'playback', action: 'seek', currentTime: targetTime });
  });

  document.getElementById('btnMute').addEventListener('click', () => {
    videoPlayer.muted = !videoPlayer.muted;
    document.getElementById('btnMute').textContent = videoPlayer.muted ? '🔇' : '🔊';
  });

  document.getElementById('volumeSlider').addEventListener('input', (e) => {
    videoPlayer.volume = parseFloat(e.target.value);
    videoPlayer.muted = videoPlayer.volume === 0;
    document.getElementById('btnMute').textContent = videoPlayer.muted ? '🔇' : '🔊';
  });

  document.getElementById('btnForceSync').addEventListener('click', () => {
    if (!state.currentRoom) return;
    state.forceHardSync = true;
    if (hasMediaError) {
      state.loadedMediaSignature = '';
    }
    CP.sendWs({
      type: 'join_room',
      roomId: state.currentRoom.id,
      userName: CP.getUserName(),
      password: sessionStorage.getItem('room_pass_' + state.currentRoom.id) || ''
    });
    CP.showToast('در حال همگام‌سازی مجدد...', 'info');
  });

  document.getElementById('btnFullscreen').addEventListener('click', () => {
    const wrapper = document.getElementById('playerWrapper');
    if (!document.fullscreenElement) {
      wrapper.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!state.currentRoom) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea') return;

    if (e.code === 'Space') {
      e.preventDefault();
      togglePlayPause();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      seekBy(10);
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      seekBy(-10);
    } else if (e.key === 'f' || e.key === 'F') {
      document.getElementById('btnFullscreen').click();
    }
  });

  function reportMyStatus(st) {
    if (st !== state.lastStatusSent) {
      state.lastStatusSent = st;
      CP.sendWs({ type: 'member_status', status: st });
    }
  }

  videoPlayer.addEventListener('play', () => {
    document.getElementById('btnPlayPause').textContent = '⏸️';
    reportMyStatus('watching');
  });

  videoPlayer.addEventListener('pause', () => {
    document.getElementById('btnPlayPause').textContent = '▶️';
    reportMyStatus('paused');
  });

  videoPlayer.addEventListener('waiting', () => reportMyStatus('buffering'));
  videoPlayer.addEventListener('playing', () => reportMyStatus('watching'));

  videoPlayer.addEventListener('timeupdate', () => {
    const cur = videoPlayer.currentTime || 0;
    const dur = videoPlayer.duration || 0;
    timeDisplay.textContent = `${CP.formatSeconds(cur)} / ${CP.formatSeconds(dur)}`;

    if (dur > 0 && isFinite(dur)) {
      progressBar.style.width = `${(cur / dur) * 100}%`;
    }
    if (videoPlayer.buffered.length > 0 && dur > 0 && isFinite(dur)) {
      const end = videoPlayer.buffered.end(videoPlayer.buffered.length - 1);
      bufferBar.style.width = `${Math.min(100, (end / dur) * 100)}%`;
    }
    renderActiveSubtitle(cur);
  });

  // ==================== PERSIAN SUBTITLE ENGINE (SRT / VTT) ====================
  function parseSrtTimestamp(str) {
    const clean = str.trim().replace(',', '.');
    const parts = clean.split(':');
    if (parts.length === 3) {
      return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
    }
    if (parts.length === 2) {
      return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
    }
    return 0;
  }

  function parseSubtitles(rawText) {
    const text = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const blocks = text.split(/\n[ \t]*\n+/);
    const cues = [];

    for (const block of blocks) {
      const lines = block.trim().split('\n');
      if (lines.length < 2) continue;
      const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeLineIdx === -1) continue;

      const [startStr, endStr] = lines[timeLineIdx].split('-->');
      if (!startStr || !endStr) continue;

      const start = parseSrtTimestamp(startStr);
      // Trim leading whitespace before splitting VTT cue settings
      const end = parseSrtTimestamp(endStr.trim().split(/\s+/)[0]);
      const content = lines.slice(timeLineIdx + 1)
        .join('\n')
        .replace(/<[^>]*>/g, '')
        .trim();

      if (content && isFinite(start) && isFinite(end) && end > start) {
        cues.push({ start, end, text: content });
      }
    }
    return cues;
  }

  function renderActiveSubtitle(currentTime) {
    if (!state.subtitleCues.length) {
      subtitleText.textContent = '';
      return;
    }
    const adjusted = currentTime - state.subtitleOffset;
    const cue = state.subtitleCues.find((c) => adjusted >= c.start && adjusted <= c.end);
    subtitleText.textContent = cue ? cue.text : '';
  }

  document.getElementById('subtitleFileInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      let decoded = '';
      try {
        decoded = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      } catch {
        decoded = new TextDecoder('windows-1256').decode(buf);
      }
      state.subtitleCues = parseSubtitles(decoded);
      state.subtitleOffset = 0;
      document.getElementById('subOffsetDisplay').textContent = '0.0s';
      document.getElementById('subAdjustBox').classList.remove('hidden');
      CP.showToast(`زیرنویس «${file.name}» (${state.subtitleCues.length} خط) بارگذاری شد!`, 'success');
    } catch {
      CP.showToast('خطا در خواندن فایل زیرنویس.', 'error');
    }
    e.target.value = '';
  });

  document.getElementById('btnSubMinus').addEventListener('click', () => {
    state.subtitleOffset = Math.round((state.subtitleOffset - 0.5) * 10) / 10;
    document.getElementById('subOffsetDisplay').textContent = `${state.subtitleOffset > 0 ? '+' : ''}${state.subtitleOffset.toFixed(1)}s`;
  });

  document.getElementById('btnSubPlus').addEventListener('click', () => {
    state.subtitleOffset = Math.round((state.subtitleOffset + 0.5) * 10) / 10;
    document.getElementById('subOffsetDisplay').textContent = `${state.subtitleOffset > 0 ? '+' : ''}${state.subtitleOffset.toFixed(1)}s`;
  });

  document.getElementById('btnSubSize').addEventListener('click', () => {
    state.subtitleFontIdx = (state.subtitleFontIdx + 1) % state.subtitleFontSizes.length;
    subtitleText.style.fontSize = state.subtitleFontSizes[state.subtitleFontIdx];
  });

  document.getElementById('btnSubClear').addEventListener('click', () => {
    state.subtitleCues = [];
    subtitleText.textContent = '';
    document.getElementById('subAdjustBox').classList.add('hidden');
  });

  document.getElementById('btnLoadUrl').addEventListener('click', () => {
    const url = document.getElementById('videoUrlInput').value.trim();
    if (!url) {
      CP.showToast('لطفاً لینک مستقیم فیلم را وارد کنید.', 'error');
      return;
    }
    let fileName = 'فیلم آنلاین';
    try {
      const pathname = new URL(url).pathname;
      const base = decodeURIComponent(pathname.split('/').pop() || '');
      if (base) fileName = base;
    } catch {}
    CP.sendWs({ type: 'set_media', mediaType: 'url', url, fileName });
  });

  document.getElementById('videoUrlInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      document.getElementById('btnLoadUrl').click();
    }
  });

  CP.player = {
    videoEl: videoPlayer,
    loadRoomMedia,
    applyPlaybackSync,
    cleanupVideoPlayer,
    parseSubtitles,
    hasMediaError: () => hasMediaError
  };
})();
