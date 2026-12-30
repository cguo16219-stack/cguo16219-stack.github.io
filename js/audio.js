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
  bgmEl.playsInline = true;
  try {
    bgmEl.setAttribute('playsinline', '');
    bgmEl.setAttribute('webkit-playsinline', '');
  } catch (e) { /* ignore */ }

  var currentBgm = null;
  var unlocked = false;
  var bgmListeners = [];
  var bgmAutoRetryTimer = null;
  var bgmAutoRetryCount = 0;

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
  bgmEl.addEventListener('playing', function () {
    bgmAutoRetryCount = 0;
    if (bgmAutoRetryTimer) { clearTimeout(bgmAutoRetryTimer); bgmAutoRetryTimer = null; }
    notifyBgm();
  });
  bgmEl.addEventListener('pause', notifyBgm);
  bgmEl.addEventListener('ended', notifyBgm);
  bgmEl.addEventListener('loadeddata', autoStartCurrentBgm);
  bgmEl.addEventListener('canplay', autoStartCurrentBgm);

  // v34：背景音乐平滑渐变 —— 首页较饱满，对局更轻更缓；切换时先淡出再淡入
  var bgmFadeTimer = null;
  var bgmFadeActive = false;
  var bgmSwitchSeq = 0;

  function bgmTargetVol(key) {
    var factor = (key || currentBgm) === 'bgm_menu' ? 0.68 : 0.55;
    return clamp(settings.musicVol * factor, 0, 1);
  }

  function stopBgmFade() {
    if (bgmFadeTimer) { clearInterval(bgmFadeTimer); bgmFadeTimer = null; }
    bgmFadeActive = false;
  }

  function fadeBgmTo(target, ms, done) {
    stopBgmFade();
    target = clamp(target, 0, 1);
    var from = clamp(bgmEl.volume, 0, 1);
    if (ms <= 0 || Math.abs(target - from) < 0.002) {
      bgmEl.volume = target;
      if (done) done();
      return;
    }
    var duration = Math.max(40, ms);
    var startedAt = Date.now();
    bgmFadeActive = true;
    bgmFadeTimer = setInterval(function () {
      // 用真实经过时间计算进度：即使主线程短暂卡顿（如切入 3D 场景），也能尽快追上目标音量
      var t = Math.min(1, (Date.now() - startedAt) / duration);
      var e = t * t * (3 - 2 * t); // smoothstep，淡入淡出更自然
      bgmEl.volume = clamp(from + (target - from) * e, 0, 1);
      if (t >= 1) {
        stopBgmFade();
        bgmEl.volume = target;
        if (done) done();
      }
    }, 30);
  }

  function applyMusicVol() {
    // 音量滑块/开关调整：渐变过程中直接落到新目标，避免两个动画打架
    stopBgmFade();
    bgmEl.volume = settings.musicOn ? bgmTargetVol(currentBgm) : 0;
  }

  function autoStartCurrentBgm() {
    if (!currentBgm || !settings.musicOn || !bgmEl.paused) return;
    if (document.hidden) return;
    safePlay();
  }

  function scheduleBgmAutoRetry() {
    if (bgmAutoRetryTimer) return;
    if (bgmAutoRetryCount >= 8) return;
    var delays = [120, 280, 520, 900, 1500, 2400, 3600, 5000];
    var delay = delays[Math.min(bgmAutoRetryCount, delays.length - 1)];
    bgmAutoRetryCount++;
    bgmAutoRetryTimer = setTimeout(function () {
      bgmAutoRetryTimer = null;
      if (currentBgm && settings.musicOn && bgmEl.paused && !document.hidden) safePlay();
    }, delay);
  }

  function safePlay() {
    if (!currentBgm || !settings.musicOn) return;
    try {
      var p = bgmEl.play();
      if (p && p.then) {
        p.then(notifyBgm, function () { notifyBgm(); scheduleBgmAutoRetry(); /* 自动播放受限时自动重试，并在首次手势 / 微信桥就绪时恢复 */ });
      } else {
        notifyBgm();
      }
    } catch (e) { scheduleBgmAutoRetry(); }
  }

  function setBgm(key) {
    if (!key) {
      bgmSwitchSeq++;
      if (bgmAutoRetryTimer) { clearTimeout(bgmAutoRetryTimer); bgmAutoRetryTimer = null; }
      bgmAutoRetryCount = 0;
      stopBgmFade();
      currentBgm = null;
      bgmEl.pause();
      notifyBgm();
      return;
    }
    if (currentBgm === key) {
      if (settings.musicOn) {
        if (bgmEl.paused) {
          bgmEl.volume = 0;
          safePlay();
          fadeBgmTo(bgmTargetVol(key), key === 'bgm_menu' ? 700 : 1100);
        } else if (!bgmFadeActive) {
          notifyBgm();
        }
      }
      return;
    }
    if (!DATA[key]) return;
    var seq = ++bgmSwitchSeq;
    if (bgmAutoRetryTimer) { clearTimeout(bgmAutoRetryTimer); bgmAutoRetryTimer = null; }
    bgmAutoRetryCount = 0;
    var oldPlaying = isPlaying();
    var hasOld = !!currentBgm;
    var switchNow = function () {
      if (seq !== bgmSwitchSeq) return;
      currentBgm = key;
      bgmEl.src = DATA[key];
      try { bgmEl.currentTime = 0; } catch (e) { /* ignore */ }
      if (!settings.musicOn) {
        stopBgmFade();
        bgmEl.volume = 0;
        notifyBgm();
        return;
      }
      // 新曲目从 0 开始缓入；进入对局时渐变更长一些，让音乐更缓和
      bgmEl.volume = 0;
      safePlay();
      fadeBgmTo(bgmTargetVol(key), key === 'bgm_game' ? 1300 : 900);
      notifyBgm();
    };
    if (settings.musicOn && hasOld && oldPlaying) {
      // 旧曲目先柔和淡出，再切换，避免突兀断切
      fadeBgmTo(0, 420, switchNow);
    } else {
      switchNow();
    }
  }

  function resumeBgmNow() {
    if (currentBgm && settings.musicOn) {
      if (bgmEl.paused) {
        bgmEl.volume = 0;
        safePlay();
        fadeBgmTo(bgmTargetVol(currentBgm), currentBgm === 'bgm_game' ? 1100 : 700);
      } else {
        safePlay();
      }
    }
    notifyBgm();
  }

  function unlock() {
    if (unlocked) return;
    unlocked = true;
    resumeBgmNow();
  }

  // 小声、略带沮丧的扣钱音效：柔和的小三度下行“叹气”双音（无清脆金属高频），不刺耳也不抢戏
  var deductCtx = null;
  function playDeduct() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!deductCtx) deductCtx = new Ctx();
      if (deductCtx.state === 'suspended' && deductCtx.resume) deductCtx.resume();
      var now = deductCtx.currentTime;
      var vol = clamp(settings.sfxVol * 0.19, 0, 0.24);
      if (vol <= 0) return;

      function tone(f0, f1, start, dur, amp, type) {
        var osc = deductCtx.createOscillator();
        var g = deductCtx.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(f0, now + start);
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, f1), now + start + dur);
        g.gain.setValueAtTime(0.0001, now + start);
        g.gain.linearRampToValueAtTime(amp, now + start + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
        osc.connect(g);
        g.connect(deductCtx.destination);
        osc.start(now + start);
        osc.stop(now + start + dur + 0.02);
      }
      // 略微沮丧的下行叹气：G4→E4，再接更低更软的 Eb4→B3，尾音轻轻垂下
      tone(392, 330, 0, 0.17, vol * 0.92, 'triangle');
      tone(311, 247, 0.14, 0.28, vol, 'sine');
      tone(247, 196, 0.34, 0.2, vol * 0.34, 'sine');
    } catch (e) { /* ignore */ }
  }

  // v15 合成音效：地雷爆炸（低沉爆炸 + 轻震）+ 救护车双音警笛
  function synthCtx() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!deductCtx) deductCtx = new Ctx();
    if (deductCtx.state === 'suspended' && deductCtx.resume) deductCtx.resume();
    return deductCtx;
  }
  function playBomb() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.38, 0, 0.46);
      if (vol <= 0) return;
      // 低频下坠“轰”声：起点略抬高，保证小音箱也能听到
      var osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(44, now + 0.46);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(now); osc.stop(now + 0.58);
      // 中低频“砰”的冲击层
      var osc2 = ctx.createOscillator(), g2 = ctx.createGain();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(150, now);
      osc2.frequency.exponentialRampToValueAtTime(58, now + 0.3);
      g2.gain.setValueAtTime(0.0001, now);
      g2.gain.linearRampToValueAtTime(vol * 0.55, now + 0.01);
      g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      osc2.connect(g2); g2.connect(ctx.destination);
      osc2.start(now); osc2.stop(now + 0.38);
      // 宽频爆裂噪声：0.38 秒由亮到暗，避免只有听不见的超低频
      var len = Math.floor(ctx.sampleRate * 0.38);
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.8);
      var src = ctx.createBufferSource(); src.buffer = buf;
      var flt = ctx.createBiquadFilter(); flt.type = 'lowpass';
      flt.frequency.setValueAtTime(2800, now);
      flt.frequency.exponentialRampToValueAtTime(420, now + 0.36);
      var ng = ctx.createGain(); ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(vol * 0.82, now + 0.012);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
      src.connect(flt); flt.connect(ng); ng.connect(ctx.destination);
      src.start(now);
    } catch (e) { /* ignore */ }
  }
  // v36 大税章盖章声：厚实但克制的低频“咚” + 短促印泥拍击 + 极轻金属余韵
  function playTaxStamp() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.28, 0, 0.34);
      if (vol <= 0) return;
      var osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.22);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(now); osc.stop(now + 0.36);

      var len = Math.floor(ctx.sampleRate * 0.14);
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.4);
      var src = ctx.createBufferSource(); src.buffer = buf;
      var flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(720, now);
      flt.Q.setValueAtTime(0.65, now);
      var ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(vol * 0.52, now + 0.006);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
      src.connect(flt); flt.connect(ng); ng.connect(ctx.destination);
      src.start(now);

      var osc2 = ctx.createOscillator(), g2 = ctx.createGain();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(540, now + 0.01);
      osc2.frequency.exponentialRampToValueAtTime(310, now + 0.10);
      g2.gain.setValueAtTime(0.0001, now + 0.01);
      g2.gain.linearRampToValueAtTime(vol * 0.16, now + 0.02);
      g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc2.connect(g2); g2.connect(ctx.destination);
      osc2.start(now + 0.01); osc2.stop(now + 0.18);
    } catch (e) { /* ignore */ }
  }
  function playAmbulance() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.13, 0, 0.16);
      if (vol <= 0) return;
      var osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = 'triangle';
      // 约 3.35 秒双音警笛（高-低交替），配合进一步放慢后的救护车动画（约 3.46 秒）
      for (var k = 0; k < 17; k++) {
        osc.frequency.setValueAtTime(k % 2 ? 610 : 830, now + k * 0.195);
      }
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.1);
      g.gain.setValueAtTime(vol, now + 2.95);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 3.36);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(now); osc.stop(now + 3.4);
    } catch (e) { /* ignore */ }
  }

  // v16 场景互动轻音效：树唰唰 / 灌木沙沙 / 云朵拍枕头 / 人物 duang / 旗帜飘动 / 建筑轻敲
  // 全部实时合成、音量压得很低（约为常规音效的 1/6 ~ 1/4），不会盖过 BGM 与流程提示音
  function noiseSrc(ctx, dur) {
    var len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len * 0.25);
    var src = ctx.createBufferSource();
    src.buffer = buf;
    return src;
  }
  function swishAt(ctx, now, t0, dur, f0, f1, q, amp, peakAt) {
    var src = noiseSrc(ctx, dur);
    var flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.Q.value = q;
    flt.frequency.setValueAtTime(f0, now + t0);
    flt.frequency.exponentialRampToValueAtTime(Math.max(70, f1), now + t0 + dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now + t0);
    g.gain.linearRampToValueAtTime(amp, now + t0 + dur * peakAt);
    g.gain.exponentialRampToValueAtTime(0.0001, now + t0 + dur);
    src.connect(flt); flt.connect(g); g.connect(ctx.destination);
    src.start(now + t0);
    src.stop(now + t0 + dur + 0.03);
  }
  function thumpAt(ctx, now, t0, dur, f0, f1, amp, type) {
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(f0, now + t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, f1), now + t0 + dur);
    g.gain.setValueAtTime(0.0001, now + t0);
    g.gain.linearRampToValueAtTime(amp, now + t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + t0 + dur);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(now + t0);
    osc.stop(now + t0 + dur + 0.03);
  }
  function playPokeTree() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.125, 0, 0.14);
      if (vol <= 0) return;
      // “唰——唰”：两下轻柔的树叶摩擦声，高频带通从亮到暗再回亮
      swishAt(ctx, now, 0, 0.15, 2500, 1400, 0.85, vol * 0.85, 0.24);
      swishAt(ctx, now, 0.125, 0.21, 1750, 3200, 0.8, vol * 0.62, 0.3);
      swishAt(ctx, now, 0.02, 0.24, 760, 520, 0.7, vol * 0.2, 0.2);
    } catch (e) { /* ignore */ }
  }
  function playPokeBush() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.095, 0, 0.11);
      if (vol <= 0) return;
      // 灌木更矮更轻：短促的沙沙两声
      swishAt(ctx, now, 0, 0.12, 3100, 2300, 0.9, vol * 0.8, 0.25);
      swishAt(ctx, now, 0.09, 0.14, 2300, 3400, 0.85, vol * 0.55, 0.3);
    } catch (e) { /* ignore */ }
  }
  function playPokeCloud() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.16, 0, 0.18);
      if (vol <= 0) return;
      // “拍枕头”：只响一下闷闷软软的拍击（低频噗声 + 柔和气声），完全没有尖锐高频
      swishAt(ctx, now, 0, 0.16, 720, 210, 0.55, vol * 0.75, 0.14);
      thumpAt(ctx, now, 0, 0.15, 150, 72, vol, 'sine');
    } catch (e) { /* ignore */ }
  }
  function playPokeChar() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.13, 0, 0.15);
      if (vol <= 0) return;
      // “duang~”：带弹性的橡皮回弹音高，短促又软乎乎
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(185, now);
      osc.frequency.exponentialRampToValueAtTime(430, now + 0.05);
      osc.frequency.exponentialRampToValueAtTime(225, now + 0.15);
      osc.frequency.exponentialRampToValueAtTime(305, now + 0.215);
      osc.frequency.exponentialRampToValueAtTime(155, now + 0.34);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(now); osc.stop(now + 0.39);
      thumpAt(ctx, now, 0, 0.17, 115, 68, vol * 0.42, 'sine');
    } catch (e) { /* ignore */ }
  }
  function playPokeFlag() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.085, 0, 0.1);
      if (vol <= 0) return;
      // 旗帜：两下很轻的布料扑动
      swishAt(ctx, now, 0, 0.13, 460, 820, 0.7, vol * 0.9, 0.3);
      swishAt(ctx, now, 0.085, 0.16, 620, 360, 0.65, vol * 0.62, 0.26);
    } catch (e) { /* ignore */ }
  }
  function playPokeBuilding() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.105, 0, 0.12);
      if (vol <= 0) return;
      // 建筑：软木轻敲“咚”一声
      thumpAt(ctx, now, 0, 0.11, 235, 135, vol, 'sine');
      swishAt(ctx, now, 0, 0.08, 950, 320, 0.6, vol * 0.4, 0.12);
    } catch (e) { /* ignore */ }
  }
  // 铁笼敲击：两下短促、清脆的金属“叮—锵”声（音色更亮、余音更短），音量很小，铁笼本身不动
  function playPokeCage() {
    try {
      var ctx = synthCtx(); if (!ctx) return;
      var now = ctx.currentTime;
      var vol = clamp(settings.sfxVol * 0.105, 0, 0.12);
      if (vol <= 0) return;
      function strike(t0, gain, pitch) {
        // 非谐泛音更亮、衰减更快 → 清脆金属敲击感
        var partials = [
          [587, 1.0, 0.22, 'triangle'],
          [1175, 0.58, 0.17, 'sine'],
          [1762, 0.40, 0.125, 'sine'],
          [2460, 0.27, 0.09, 'sine'],
          [3320, 0.16, 0.065, 'sine']
        ];
        partials.forEach(function (pp) {
          var osc = ctx.createOscillator();
          var g = ctx.createGain();
          osc.type = pp[3] || 'sine';
          osc.frequency.setValueAtTime(pp[0] * pitch, t0);
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.linearRampToValueAtTime(gain * pp[1], t0 + 0.003);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + pp[2]);
          osc.connect(g); g.connect(ctx.destination);
          osc.start(t0); osc.stop(t0 + pp[2] + 0.02);
        });
        // 轻而亮的敲击“叮”声起音
        swishAt(ctx, now, Math.max(0, t0 - now), 0.045, 4600, 2800, 1.9, gain * 0.42, 0.05);
      }
      strike(now, vol, 1.0);
      strike(now + 0.07, vol * 0.52, 1.045);
    } catch (e) { /* ignore */ }
  }

  // 每个音效复用一个小对象池（最多 4 个 Audio），避免频繁 new Audio 触发媒体播放器上限
  var sfxPool = {};
  var sfxIdx = {};
  function sfx(name) {
    if (!settings.sfxOn) return;
    if (name === 'deduct') { playDeduct(); return; }
    if (name === 'bomb') { playBomb(); return; }
    if (name === 'ambulance') { playAmbulance(); return; }
    if (name === 'taxStamp') { playTaxStamp(); return; }
    if (name === 'pokeTree') { playPokeTree(); return; }
    if (name === 'pokeBush') { playPokeBush(); return; }
    if (name === 'pokeCloud') { playPokeCloud(); return; }
    if (name === 'pokeChar') { playPokeChar(); return; }
    if (name === 'pokeFlag') { playPokeFlag(); return; }
    if (name === 'pokeBuilding') { playPokeBuilding(); return; }
    if (name === 'pokeCage') { playPokeCage(); return; }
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
      // v24：基础音效整体调响一些（骰子/金币/脚步/点击/抽卡等），特别小的互动音效与扣钱音效保持原音量
      a.volume = clamp(settings.sfxVol * 1.15, 0, 1);
      var p = a.play();
      if (p && p.catch) p.catch(function () { /* ignore */ });
    } catch (e) { /* ignore */ }
  }

  function setMusicOn(on) {
    settings.musicOn = !!on;
    save();
    if (settings.musicOn) {
      if (currentBgm) {
        if (bgmEl.paused) {
          bgmEl.volume = 0;
          safePlay();
          fadeBgmTo(bgmTargetVol(currentBgm), currentBgm === 'bgm_game' ? 900 : 600);
        } else {
          stopBgmFade();
          bgmEl.volume = bgmTargetVol(currentBgm);
          safePlay();
        }
      }
    } else {
      stopBgmFade();
      bgmEl.pause();
      bgmEl.volume = 0;
    }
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
  window.addEventListener('touchstart', function onceTouch() {
    unlock();
    window.removeEventListener('touchstart', onceTouch);
  }, { passive: true });
  window.addEventListener('keydown', function onceKey() {
    unlock();
    window.removeEventListener('keydown', onceKey);
  }, { passive: true });

  // 后续任意手势 / 切回页面 / 页面重新聚焦时，如果 BGM 仍停着（被策略拦截、被系统暂停等）再自动补一次
  window.addEventListener('pointerdown', function () {
    if (settings.musicOn && currentBgm && bgmEl.paused) autoStartCurrentBgm();
  }, { passive: true });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && settings.musicOn && currentBgm && bgmEl.paused) autoStartCurrentBgm();
  });
  window.addEventListener('focus', autoStartCurrentBgm);
  window.addEventListener('pageshow', autoStartCurrentBgm);
  document.addEventListener('DOMContentLoaded', autoStartCurrentBgm);
  window.addEventListener('load', autoStartCurrentBgm);

  // 微信 / 内置 WebView：桥就绪后允许直接自动播放，无需用户点击
  function onWeixinReady() {
    unlocked = true;
    resumeBgmNow();
  }
  document.addEventListener('WeixinJSBridgeReady', onWeixinReady, false);
  if (window.WeixinJSBridge && typeof window.WeixinJSBridge.invoke === 'function') {
    try { window.WeixinJSBridge.invoke('getNetworkType', {}, onWeixinReady); } catch (e) { /* ignore */ }
  }

  // 进入登录界面后立即尝试自动播放背景音乐；不依赖用户点击
  if (DATA && DATA.bgm_menu) {
    setBgm('bgm_menu');
    setTimeout(autoStartCurrentBgm, 0);
    setTimeout(autoStartCurrentBgm, 260);
    setTimeout(autoStartCurrentBgm, 900);
    setTimeout(autoStartCurrentBgm, 2200);
  }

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