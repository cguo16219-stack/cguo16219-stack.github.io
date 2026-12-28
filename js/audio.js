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
    var factor = currentBgm === 'bgm_menu' ? 0.68 : 0.55;
    bgmEl.volume = clamp(settings.musicVol * factor, 0, 1);
  }

  function safePlay() {
    if (!currentBgm || !settings.musicOn) return;
    try {
      var p = bgmEl.play();
      if (p && p.then) {
        p.then(notifyBgm, function () { notifyBgm(); });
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
    if (settings.musicOn) safePlay();
    notifyBgm();
  }

  function unlock() {
    if (unlocked) return;
    unlocked = true;
    if (currentBgm && settings.musicOn) safePlay();
    notifyBgm();
  }

  var sfxPool = {};
  var sfxIdx = {};
  function sfx(name) {
    if (!settings.sfxOn) return;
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

  window.addEventListener('pointerdown', function once() {
    unlock();
    window.removeEventListener('pointerdown', once);
  }, { passive: true });
  window.addEventListener('keydown', function onceKey() {
    unlock();
    window.removeEventListener('keydown', onceKey);
  }, { passive: true });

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
