/* ============================================================
   音频管理器：内嵌 base64 OGG 的 BGM 与全部音效
   ============================================================ */
window.AUDIO = (function () {
  var DATA = window.AUDIO_DATA || {};
  var KEY = 'monopoly3d_audio_v1';
  var settings = { musicOn: true, sfxOn: true, musicVol: 0.6, sfxVol: 0.8 };

  try {
    var raw = localStorage.getItem(KEY);
    if (raw) {
      var saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        if (typeof saved.musicOn === 'boolean') settings.musicOn = saved.musicOn;
        if (typeof saved.sfxOn === 'boolean') settings.sfxOn = saved.sfxOn;
        if (typeof saved.musicVol === 'number') settings.musicVol = saved.musicVol;
        if (typeof saved.sfxVol === 'number') settings.sfxVol = saved.sfxVol;
      }
    }
  } catch (e) { /* ignore */ }

  var bgmEl = new Audio();
  bgmEl.loop = true;
  bgmEl.preload = 'auto';

  var currentBgm = null;
  var unlocked = false;
  var bgmListeners = [];

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }

  function isPlaying() {
    return !bgmEl.paused && !bgmEl.ended;
  }

  function notifyBgm() {
    for (var i = 0; i < bgmListeners.length; i++) {
      try { bgmListeners[i](); } catch (e) { /* ignore */ }
    }
  }
  bgmEl.addEventListener('playing', notifyBgm);
  bgmEl.addEventListener('pause', notifyBgm);
  bgmEl.addEventListener('ended', notifyBgm);

  function applyMusicVol() {
    // 首页大厅 BGM 稍微更饱满一点，对局 BGM 略收，避免盖过音效
    var factor = currentBgm === 'bgm_menu' ? 0.68 : 0.55;
    bgmEl.volume = clamp(settings.musicVol * factor, 0, 1);
  }

  function safePlay() {
    if (!currentBgm || !settings.musicOn) return;
    try {
      var p = bgmEl.play();
      if (p && p.then) {
        p.then(notifyBgm, function () { notifyBgm(); /* autoplay blocked, unlock() / 下次手势再试 */ });
      } else {
        notifyBgm();
      }
    } catch (e) { /* ignore */ }
  }

  function setBgm(key) {
    if (!key) {
      currentBgm = null;
      bgmEl.pause();
      notifyBgm();
      return;
    }
    if (currentBgm === key) {
      if (settings.musicOn) safePlay();
      return;
    }
    if (!DATA[key]) return;
    currentBgm = key;
    bgmEl.src = DATA[key];
    try { bgmEl.currentTime = 0; } catch (e) { /* ignore */ }
    applyMusicVol();
    // 不依赖 unlocked 判断：若所在环境允许自动播放（如桌面端/客户端）立刻响起；被拦截时由首次手势的 unlock() 兜底重试
    if (settings.musicOn) safePlay();
    notifyBgm();
  }

  function unlock() {
    if (unlocked) return;
    unlocked = true;
    if (currentBgm && settings.musicOn) safePlay();
    notifyBgm();
  }

  // 柔和的小声扣钱音效：用 WebAudio 实时合成（低沉两声下行 + 极轻的硬币余韵），不依赖额外音频文件
  var deductCtx = null;
  function playDeduct() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!deductCtx) deductCtx = new Ctx();
      if (deductCtx.state === 'suspended' && deductCtx.resume) deductCtx.resume();
      var now = deductCtx.currentTime;
      var vol = clamp(settings.sfxVol * 0.2, 0, 0.25);
      if (vol <= 0) return;

      function tone(f0, f1, start, dur, amp, type) {
        var osc = deductCtx.createOscillator();
        var g = deductCtx.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(f0, now + start);
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, f1), now + start + dur);
        g.gain.setValueAtTime(0.0001, now + start);
        g.gain.linearRampToValueAtTime(amp, now + start + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
        osc.connect(g);
        g.connect(deductCtx.destination);
        osc.start(now + start);
        osc.stop(now + start + dur + 0.02);
      }
      // 柔和的下行双音，像硬币轻轻落进钱包
      tone(720, 520, 0, 0.14, vol, 'triangle');
      tone(450, 330, 0.075, 0.2, vol * 0.85, 'sine');
      // 极轻的一点金属余韵
      tone(1280, 1100, 0.02, 0.08, vol * 0.16, 'sine');
    } catch (e) { /* ignore */ }
  }

  // 每个音效复用一个小对象池（最多 4 个 Audio），避免频繁 new Audio 触发媒体播放器上限
  var sfxPool = {};
  var sfxIdx = {};
  function sfx(name) {
    if (!settings.sfxOn) return;
    if (name === 'deduct') { playDeduct(); return; }
    if (!DATA[name]) return;
    try {
      var pool = sfxPool[name];
      if (!pool) { pool = sfxPool[name] = []; sfxIdx[name] = 0; }
      var a;
      if (pool.length < 4) {
        a = new Audio(DATA[name]);
        a.preload = 'auto';
        pool.push(a);
      } else {
        sfxIdx[name] = (sfxIdx[name] + 1) % pool.length;
        a = pool[sfxIdx[name]];
        try { a.currentTime = 0; } catch (e2) { /* ignore */ }
      }
      a.volume = clamp(settings.sfxVol * 0.9, 0, 1);
      var p = a.play();
      if (p && p.catch) p.catch(function () { /* ignore */ });
    } catch (e) { /* ignore */ }
  }

  function setMusicOn(on) {
    settings.musicOn = !!on;
    save();
    if (settings.musicOn) { if (currentBgm) safePlay(); }
    else bgmEl.pause();
    notifyBgm();
  }

  function setSfxOn(on) {
    settings.sfxOn = !!on;
    save();
  }

  function setMusicVol(v) {
    settings.musicVol = clamp(v, 0, 1);
    applyMusicVol();
    save();
  }

  function setSfxVol(v) {
    settings.sfxVol = clamp(v, 0, 1);
    save();
  }

  // 首次用户手势时解锁音频（浏览器 autoplay 策略）
  window.addEventListener('pointerdown', function once() {
    unlock();
    window.removeEventListener('pointerdown', once);
  }, { passive: true });
  window.addEventListener('keydown', function onceKey() {
    unlock();
    window.removeEventListener('keydown', onceKey);
  }, { passive: true });

  // 后续任意手势 / 切回页面时，如果 BGM 仍停着（被策略拦截、被系统暂停等）再温和地补一次
  window.addEventListener('pointerdown', function () {
    if (settings.musicOn && currentBgm && bgmEl.paused) safePlay();
  }, { passive: true });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && settings.musicOn && currentBgm && bgmEl.paused) safePlay();
  });

  return {
    settings: settings,
    unlock: unlock,
    setBgm: setBgm,
    sfx: sfx,
    isPlaying: isPlaying,
    onBgmChange: function (fn) { if (typeof fn === 'function') bgmListeners.push(fn); },
    setMusicOn: setMusicOn,
    setSfxOn: setSfxOn,
    setMusicVol: setMusicVol,
    setSfxVol: setSfxVol
  };
})();