/* ============================================================
   大富翁 3D · 等距小镇 —— game.js
   玩法核心：回合流程 / 地产经济 / 拍卖 / 交易 / 监狱
             真心话大冒险惩罚 / 破产与结算 / 本地存档 / 界面
   ============================================================ */
(function () {
  'use strict';

  var C = window.CONFIG;
  var AUDIO = window.AUDIO || {
    settings: { musicOn: true, sfxOn: true, musicVol: 0.6, sfxVol: 0.8 },
    sfx: function () {}, setBgm: function () {}, setMusicOn: function () {}, setSfxOn: function () {},
    setMusicVol: function () {}, setSfxVol: function () {}, unlock: function () {}
  };

  var SAVE_KEY = 'monopoly3d_save_v1';
  var SETTINGS_KEY = 'monopoly3d_settings_v1';
  var VISUAL_KEY = 'monopoly3d_visual_v1';
  // v22：画面调节（只作用于 3D 地图画面，不改动 HUD；范围收窄，保持整体奶油清新风格）
  var VISUAL_RANGE = {
    sat: { min: 75, max: 125, label: '饱和度' },
    bright: { min: 85, max: 115, label: '亮度' },
    contrast: { min: 85, max: 115, label: '对比度' }
  };
  var visualSettings = { sat: 100, bright: 100, contrast: 100 };
  // v23：手机竖屏（系统未自动横屏 / 锁定竖屏）时由 CSS 整页旋转 90° 成横屏
  var FORCE_LANDSCAPE_MQ = '(orientation: portrait) and (max-width: 780px) and (hover: none), (orientation: portrait) and (max-width: 780px) and (pointer: coarse)';
  function isForcedLandscape() {
    try { return !!(window.matchMedia && window.matchMedia(FORCE_LANDSCAPE_MQ).matches); } catch (e) { return false; }
  }
  function layoutViewportSize() {
    if (isForcedLandscape()) return { w: window.innerHeight || 1, h: window.innerWidth || 1 };
    return { w: window.innerWidth || 1, h: window.innerHeight || 1 };
  }
  var JAIL_IDX = 11, HOSPITAL_IDX = 20;
  for (var _i = 0; _i < C.BOARD.length; _i++) {
    if (C.BOARD[_i].type === 'jail') JAIL_IDX = _i;
    if (C.BOARD[_i].type === 'hospital') HOSPITAL_IDX = _i;
  }
  // v39：餐馆 / 旅馆营收部分反馈给建筑所属玩家（其余归小镇银行）
  var BUILDING_REVENUE_SHARE = 0.7;

  var SCENE_READY = false;
  var state = null;            // 当前对局（null = 大厅）
  var busy = false;            // 流程锁（动画 / 弹窗中）
  var modalOpen = false;
  var pendingPunish = [];      // 本回合待结算的惩罚队列
  var setup = { count: 0, step: 0, players: [], pickColor: null };
  var endState = null;         // 结算页数据
  var draftSettings = { v: 3, startCash: C.startCash, timed: false, durationMin: 45, truthPunish: false };
  var ONLINE = window.ONLINE || null;
  var activeLocalModal = false;
  var modalMirrorObserver = null;
  var modalMirrorTimer = 0;
  var roomMode = 'create';     // create | join
  var roomPickColor = null;
  var roomMembers = [];
  var roomBusy = false;
  var guestLockUntil = 0;
  var hostReplayAction = false;     // 房主替客人回放弹窗点击时为 true（只读守卫放行）
  var modalActorSlot = null;        // v39：房主权威——当前弹窗操作者槽位（拍卖轮流竞价时覆盖 state.current；null 表示跟随 state.current）
  var mirroredActorSlot = null;     // v39：客人端——房主同步弹窗时携带的当前操作者槽位
  var emoteCooldownUntil = {};     // 每名玩家在本机上的表情冷却截止时间
  var emoteBubbles = [];           // 地图内正在显示的表情气泡
  var emoteTimer = 0;
  window.__mpDebug = window.__mpDebug || {};

  /* ============================================================
     基础工具
     ============================================================ */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function clampInt(v, min, max, def) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) n = def;
    return Math.max(min, Math.min(max, n));
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function getColor(p) {
    if (p && p.colorId) {
      for (var i = 0; i < C.playerColors.length; i++) if (C.playerColors[i].id === p.colorId) return C.playerColors[i];
    }
    return C.playerColors[0];
  }

  /* ---------- 3D 场景安全包装 ---------- */
  var SC = {
    refreshAll: function (s) { if (SCENE_READY) { try { window.Scene3D.refreshAll(s); } catch (e) { console.error(e); } } },
    updateTile: function (i, t, players, anim) { if (SCENE_READY) { try { window.Scene3D.updateTile(i, t, players, anim); } catch (e) { console.error(e); } } },
    layoutTokens: function (players, animate, skipIdx) { if (SCENE_READY) { try { window.Scene3D.layoutTokens(players, animate, skipIdx); } catch (e) { console.error(e); } } },
    animateTokenPath: function (idx, path) {
      if (!SCENE_READY) { return sleep(Math.min(700, 90 * (path ? path.length : 1))); }
      try { return window.Scene3D.animateTokenPath(idx, path); } catch (e) { console.error(e); return Promise.resolve(); }
    },
    setActive: function (idx) { if (SCENE_READY) { try { window.Scene3D.setActive(idx); } catch (e) { /* ignore */ } } },
    setTokenVisible: function (idx, v) { if (SCENE_READY) { try { window.Scene3D.setTokenVisible(idx, v); } catch (e) { /* ignore */ } } },
    resize: function () { if (SCENE_READY) { try { window.Scene3D.resize(); } catch (e) { /* ignore */ } } },
    initMascotPreview: function (canvas, cdef) {
      if (!window.Scene3D || typeof window.Scene3D.initMascotPreview !== 'function') return false;
      try { return !!window.Scene3D.initMascotPreview(canvas, cdef); } catch (e) { return false; }
    },
    disposeMascotPreview: function () {
      if (!window.Scene3D || typeof window.Scene3D.disposeMascotPreview !== 'function') return;
      try { window.Scene3D.disposeMascotPreview(); } catch (e) { /* ignore */ }
    },
    zoomBy: function (f) { if (SCENE_READY) { try { window.Scene3D.zoomBy(f); } catch (e) { /* ignore */ } } },
    resetZoom: function () { if (SCENE_READY) { try { window.Scene3D.resetZoom(); } catch (e) { /* ignore */ } } },
    focusToken: function (idx, zoom) {
      if (!SCENE_READY || !window.Scene3D || typeof window.Scene3D.focusToken !== 'function') return false;
      try { return !!window.Scene3D.focusToken(idx, { zoom: zoom }); } catch (e) { console.error(e); return false; }
    },
    setMine: function (tileIdx, ownerPid) {
      if (!SCENE_READY || !window.Scene3D || typeof window.Scene3D.setMine !== 'function') return;
      try {
        var color = (ownerPid != null && state && state.players[ownerPid]) ? getColor(state.players[ownerPid]).hex : null;
        window.Scene3D.setMine(tileIdx, ownerPid, color);
      } catch (e) { /* ignore */ }
    },
    playTaxStamp: function (idx, amount, label) {
      if (!SCENE_READY || !window.Scene3D || typeof window.Scene3D.playTaxStamp !== 'function') return sleep(1200);
      try { return Promise.resolve(window.Scene3D.playTaxStamp(idx, { amount: amount, label: label })); }
      catch (e) { console.error(e); return Promise.resolve(); }
    },
    prewarmTaxStamp: function () {
      // 收税提示展示期间先预热税章模型与贴图，避免提示关闭后的第一帧卡顿
      if (!SCENE_READY || !window.Scene3D || typeof window.Scene3D.prewarmTaxStamp !== 'function') return;
      try { window.Scene3D.prewarmTaxStamp(); } catch (e) { /* ignore */ }
    },
    explodeMine: function (tileIdx) {
      if (!SCENE_READY || !window.Scene3D || typeof window.Scene3D.explodeMine !== 'function') return null;
      try { return window.Scene3D.explodeMine(tileIdx); } catch (e) { console.error(e); return null; }
    },
    animateAmbulance: function (pid, fromTile) {
      if (!SCENE_READY || !window.Scene3D || typeof window.Scene3D.animateAmbulance !== 'function') {
        return sleep(900);
      }
      try { return Promise.resolve(window.Scene3D.animateAmbulance(pid, fromTile, HOSPITAL_IDX)); }
      catch (e) { console.error(e); return sleep(700); }
    },
    getTokenAnchor: function (pid) {
      if (!SCENE_READY || !window.Scene3D || typeof window.Scene3D.getTokenAnchor !== 'function') return null;
      try { return window.Scene3D.getTokenAnchor(pid); } catch (e) { return null; }
    }
  };

  /* ============================================================
     中央提示队列（所有提示出现在画面中央；多条按顺序依次出现；
     7 秒自动消失，或点击任意空白处 / 按 Esc 立刻关闭）
     ============================================================ */
  var NOTICE_MS = 7000;
  var noticeQueue = [];
  var noticeActive = null;
  var noticeTimer = 0;
  var NOTICE_ICONS = {
    good: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.6l4.6 4.6L19.6 6.6"/></svg>',
    bad: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.6L21.4 19.8H2.6L12 3.6z"/><path d="M12 9.4v4.4"/><circle cx="12" cy="16.8" r="0.9" fill="currentColor" stroke="none"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 10.6v6"/><circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none"/></svg>'
  };
  function noticeKind(text, type) {
    if (type === 'good' || type === 'bad') return type;
    var s = String(text || '');
    if (/缴纳|罚款|扣除|支付|入狱|监狱|破产|不足|禁止|拒绝|流拍|无法|应付|收归|被罚|欠款/.test(s)) return 'bad';
    if (/买下|建成|建起|升到|升级|获得|领取|研发|完成|拍下|交易达成|新的一局开始|游戏开始|读取存档/.test(s)) return 'good';
    return 'info';
  }
  function _noticeKicker(kind) { return kind === 'good' ? '成 功' : (kind === 'bad' ? '注 意' : '提 示'); }
  function _noticeTotal() { return noticeQueue.length + (noticeActive ? 1 : 0); }
  function toast(text, type) {
    var s = String(text == null ? '' : text).trim();
    if (!s || !$('toast-root')) return Promise.resolve();
    var kind = noticeKind(s, type);
    var tail = noticeQueue.length ? noticeQueue[noticeQueue.length - 1] : noticeActive;
    if (tail && tail.text === s && tail.type === kind) return tail._promise || Promise.resolve();
    var item = { text: s, type: kind, _resolve: null };
    item._promise = new Promise(function (res) { item._resolve = res; });
    noticeQueue.push(item);
    if (ONLINE && state && ONLINE.isHost && ONLINE.isHost() && ONLINE.recordLog) {
      var curP = state.players && state.players[state.current];
      ONLINE.recordLog(s, kind, curP ? curP.name : '');
      renderLogDock();
    }
    syncOnline();
    if (!noticeActive) showNextNotice();
    return item._promise;
  }
  function showNextNotice() {
    var root = $('toast-root');
    if (!root || noticeActive || !noticeQueue.length) return;
    var item = noticeQueue.shift();
    noticeActive = item;
    var total = noticeQueue.length + 1;
    root.classList.remove('hidden');
    root.classList.add('show');
    root.innerHTML =
      '<div class="notice-layer ' + item.type + '">' +
        '<div class="notice-card ' + item.type + '" role="alert" aria-live="assertive">' +
          '<div class="notice-glow" aria-hidden="true"></div>' +
          '<div class="notice-ico" aria-hidden="true">' + (NOTICE_ICONS[item.type] || NOTICE_ICONS.info) + '</div>' +
          '<div class="notice-kicker">' + _noticeKicker(item.type) + '</div>' +
          '<div class="notice-text">' + esc(item.text) + '</div>' +
          '<div class="notice-meta">' +
            (total > 1 ? '<span class="notice-queue">第 1 / ' + total + ' 条提示</span><span class="notice-sep">·</span>' : '') +
            '<span>点击空白处关闭</span><span class="notice-sep">·</span><span>' + Math.round(NOTICE_MS / 1000) + ' 秒后自动继续</span>' +
          '</div>' +
          '<div class="notice-bar" aria-hidden="true"><i></i></div>' +
        '</div>' +
      '</div>';
    // 所有扣钱相关提示出现时，伴随一声轻声扣钱音效（含联机镜像过来的播报）
    if (window.AUDIO && AUDIO.sfx && /扣除|罚款|支付|缴纳|被罚|保释金/.test(item.text)) {
      AUDIO.sfx('deduct');
    }
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () { dismissNotice(); }, NOTICE_MS);
  }
  function dismissNotice() {
    if (!noticeActive) return;
    var item = noticeActive;
    var root = $('toast-root');
    noticeActive = null;
    clearTimeout(noticeTimer);
    noticeTimer = 0;
    if (item && item._resolve) item._resolve();
    if (!root) { showNextNotice(); return; }
    var layer = root.querySelector('.notice-layer');
    if (layer) layer.classList.add('out');
    setTimeout(function () {
      if (noticeActive) return;
      if (noticeQueue.length) { showNextNotice(); return; }
      root.innerHTML = '';
      root.classList.remove('show');
      root.classList.add('hidden');
    }, layer ? 150 : 0);
  }
  function clearNotices() {
    var pending = noticeQueue.slice();
    if (noticeActive) pending.unshift(noticeActive);
    noticeQueue.length = 0;
    noticeActive = null;
    clearTimeout(noticeTimer);
    noticeTimer = 0;
    for (var i = 0; i < pending.length; i++) {
      if (pending[i] && pending[i]._resolve) { try { pending[i]._resolve(); } catch (e) { /* ignore */ } }
    }
    var root = $('toast-root');
    if (root) {
      root.innerHTML = '';
      root.classList.remove('show');
      root.classList.add('hidden');
    }
  }
  function noticeBusy() { return !!noticeActive || noticeQueue.length > 0; }
  // 点击画面任意空白处（包括底层按钮）或按 Esc / Enter 关闭当前提示；不阻断底层操作
  document.addEventListener('pointerdown', function () {
    if (noticeActive) dismissNotice();
  }, true);
  document.addEventListener('keydown', function (ev) {
    if (!noticeActive) return;
    var tag = (ev.target && ev.target.tagName) || '';
    if (ev.key === 'Escape' || ((ev.key === 'Enter' || ev.key === ' ') && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(tag))) {
      dismissNotice();
    }
  });
  window.__noticeDebug = {
    active: function () { return noticeActive ? noticeActive.text : null; },
    pending: function () { return noticeQueue.map(function (x) { return x.text; }); },
    dismiss: dismissNotice,
    toast: toast
  };

  function setStatus(text) {
    var el = $('bottom-status');
    if (el) el.textContent = text;
  }
  function updateButtons() {
    var bRoll = $('btn-roll'), bBuild = $('btn-build'), bAssets = $('btn-assets'), bTrade = $('btn-trade'), bItems = $('btn-items');
    var bSet = $('btn-settings'), bRules = $('btn-rules');
    if (!bRoll) return;
    var has = !!state && !state.over;
    var p = has ? state.players[state.current] : null;
    var onlineNow = !!(ONLINE && ONLINE.isOnline && ONLINE.isOnline());
    var myTurn = !onlineNow || (state && state.current === ONLINE.getMySlot());
    var guestLocked = onlineNow && ONLINE.isGuest() && Date.now() < guestLockUntil;
    var ready = !!(has && !busy && !modalOpen && p && !p.bankrupt && myTurn && !guestLocked);
    var canRoll = ready && state.stage === 'roll';
    var blocked = !!(p && p.blocked);
    bRoll.disabled = !canRoll;
    bBuild.disabled = !(canRoll && !blocked);
    bAssets.disabled = !canRoll;
    bTrade.disabled = !(canRoll && !blocked);
    if (bItems) bItems.disabled = !canRoll;
    bRoll.textContent = '掷骰子';
    bRoll.title = (onlineNow && !myTurn) ? '正在等待其他玩家操作' : (guestLocked ? '操作已发送，等待房主同步…' : '掷两枚骰子，按点数前进');
    bBuild.title = blocked ? '本回合被禁止建造' : '只有停到自己的地块后才能建造 / 升级（每次停留限 1 次，不能建造其他自有地块）';
    bTrade.title = blocked ? '本回合被禁止交易' : '在自己的回合里和其他玩家交换现金 / 地产';
    bAssets.title = '抵押空地换现金、赎回，或拆除建筑回收 50% 建造费';
    if (bItems) bItems.title = '查看道具背包：使用炸弹卡 / 遥控骰 / 双倍骰 / 顺风卡 / 免税卡 / 换位卡等；财运卡、医保卡自动生效';
    if (bSet) bSet.disabled = false;     // 规则 / 设置始终可用（其他玩家操作回合、观察位也可查看）
    if (bRules) bRules.disabled = false;
  }
  function setBusy(b) { busy = !!b; updateButtons(); }

  /* ============================================================
     存档 / 设置
     ============================================================ */
  function saveState() {
    syncOnline();
    if (!state || state.over) return;
    if (ONLINE && ONLINE.isOnline && ONLINE.isOnline()) return; // 联机对局由房主广播，不写入本地单机存档
    if (state.stage !== 'roll' && state.stage !== 'start') return;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }
  function clearSave() {
    if (ONLINE && ONLINE.isOnline && ONLINE.isOnline()) return;
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
  }
  function syncOnline(delay) {
    if (ONLINE && ONLINE.isHost && ONLINE.isHost() && state) ONLINE.scheduleState(state, delay);
  }
  function readSave() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || s.v !== 1 || !s.players || s.players.length < 2 || !s.tiles || s.over) return null;
      // v15 棋盘由 32 格扩为 40 格：旧存档索引与城市位置不兼容，直接作废（避免错位 / 崩溃）
      if (s.tiles.length !== C.BOARD.length) return null;
      if (s.players.some(function (pl) { return !pl || typeof pl.pos !== 'number' || pl.pos < 0 || pl.pos >= C.BOARD.length; })) return null;
      if (!s.mines || typeof s.mines !== 'object') s.mines = {};
      if (!s.settings) s.settings = { startCash: C.startCash, timed: false, durationMin: 45, truthPunish: false, settingsV: 2 };
      // 旧版默认开启现场惩罚：旧存档统一迁移为「默认关闭」，新版本存档再按玩家实际选择读取
      if (s.settings.settingsV === undefined) { s.settings.truthPunish = false; s.settings.settingsV = 2; }
      else if (typeof s.settings.truthPunish !== 'boolean') s.settings.truthPunish = false;
      if (!s.seenTips || typeof s.seenTips !== 'object') s.seenTips = {};
      if (!s.bankruptOrder) s.bankruptOrder = [];
      // 旧存档兼容：已取消「豹子」机制，残留的再掷阶段回退为正常掷骰
      if (s.stage === 'extra') s.stage = 'roll';
      if (s.turnDoubles != null) delete s.turnDoubles;
      if (s.extraRoll != null) delete s.extraRoll;
      if (s.players) s.players.forEach(function (pl) {
        if (!pl) return;
        if (pl.doubleStreak != null) delete pl.doubleStreak;
        if (!pl.items || typeof pl.items !== 'object') pl.items = {};
        // 已下架 / 移除的道具卡（如旧版护身符）从旧存档中清理掉
        Object.keys(pl.items).forEach(function (itemId) { if (!C.itemById(itemId)) delete pl.items[itemId]; });
        if (!pl.buffs || typeof pl.buffs !== 'object') pl.buffs = {};
        if (typeof pl.skipTurns !== 'number') pl.skipTurns = 0;
        if (typeof pl.restTurns !== 'number') pl.restTurns = 0;
        if (typeof pl.restReason !== 'string') pl.restReason = '';
        if (pl.forceRoll === undefined) pl.forceRoll = null;
        if (pl.lastShopCard != null && (typeof pl.lastShopCard !== 'string' || !C.itemById(pl.lastShopCard))) pl.lastShopCard = null;
      });
      // 旧存档兼容：
      // · 旧版只有 level(0~5)、没有 build 字段 → 迁移为 hotel / 空地，等级记为 Lv.1
      // · 现行存档 build + level(1~3)：保留并校正等级范围
      if (s.tiles) s.tiles.forEach(function (t) {
        if (!t) return;
        if (t.build === undefined) {
          var oldLv = parseInt(t.level, 10) || 0;
          t.build = oldLv > 0 ? 'hotel' : null;
          t.level = oldLv > 0 ? 1 : 0;
        } else {
          if (!C.buildings[t.build]) { t.build = null; t.level = 0; }
          else {
            var lv = parseInt(t.level, 10);
            if (!isFinite(lv) || lv < 1) lv = 1;
            if (lv > C.buildMaxLevel) lv = C.buildMaxLevel;
            t.level = lv;
          }
        }
        if (!t.build) t.level = 0;
      });
      if (s.buildAllow !== undefined) delete s.buildAllow;
      return s;
    } catch (e) { return null; }
  }
  function loadVisualSettings() {
    try {
      var raw = localStorage.getItem(VISUAL_KEY);
      if (!raw) return;
      var s = JSON.parse(raw);
      if (!s || typeof s !== 'object') return;
      ['sat', 'bright', 'contrast'].forEach(function (k) {
        var rg = VISUAL_RANGE[k];
        if (typeof s[k] === 'number' && isFinite(s[k])) visualSettings[k] = clampInt(Math.round(s[k]), rg.min, rg.max, 100);
      });
    } catch (e) { /* ignore */ }
  }
  function saveVisualSettings() {
    try { localStorage.setItem(VISUAL_KEY, JSON.stringify(visualSettings)); } catch (e) { /* ignore */ }
  }
  function applyVisualSettings() {
    var cv = $('scene-canvas');
    if (!cv) return;
    var s = visualSettings.sat, b = visualSettings.bright, c = visualSettings.contrast;
    cv.style.filter = (s === 100 && b === 100 && c === 100) ? ''
      : 'saturate(' + s + '%) brightness(' + b + '%) contrast(' + c + '%)';
  }
  function loadDraftSettings() {
    try {
      var raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        var s = JSON.parse(raw);
        if (s && typeof s === 'object') {
          // v3：初始资金默认值由 15000 上调为 20000；旧版自动保存的 15000 默认值不沿用（显式自定义从 v3 起才保留）
          if (s.v >= 3 && typeof s.startCash === 'number') draftSettings.startCash = clampInt(s.startCash, 5000, 50000, C.startCash);
          if (typeof s.timed === 'boolean') draftSettings.timed = s.timed;
          if (typeof s.durationMin === 'number') draftSettings.durationMin = clampInt(s.durationMin, 10, 180, 45);
          // v1 版设置默认开启现场惩罚，升级后不读取旧默认值；v2 / v3 存档里的显式选择才生效
          if ((s.v === 2 || s.v === 3) && typeof s.truthPunish === 'boolean') draftSettings.truthPunish = s.truthPunish;
        }
      }
    } catch (e) { /* ignore */ }
  }
  function saveDraftSettings() {
    try { draftSettings.v = 3; localStorage.setItem(SETTINGS_KEY, JSON.stringify(draftSettings)); } catch (e) { /* ignore */ }
  }
  function updateContinueButton() {
    var btn = $('btn-continue-game');
    if (!btn) return;
    var s = readSave();
    if (s) {
      var cur = s.players[s.current] || s.players[0];
      btn.classList.remove('hidden');
      btn.textContent = '继续上一局 · ' + cur.name + ' 第 ' + (s.round || 1) + ' 轮';
    } else {
      btn.classList.add('hidden');
    }
  }

  /* ============================================================
     对局状态
     ============================================================ */
  function newState(playerDefs, settings) {
    var tiles = C.BOARD.map(function (t) {
      return t.type === 'property' ? { owner: null, build: null, level: 0, mortgaged: false, punishMortgaged: 0 } : null;
    });
    var players = playerDefs.map(function (d, i) {
      return {
        id: i, name: d.name, colorId: d.colorId, cash: settings.startCash,
        pos: 0, inJail: false, jailTurns: 0, bankrupt: false,
        blocked: false, skipTurns: 0, restTurns: 0, restReason: '', items: {}, buffs: {}, forceRoll: null,
        lastShopCard: null
      };
    });
    return {
      v: 1, players: players, tiles: tiles, mines: {},
      current: 0, round: 1, stage: 'start',
      settings: {
        startCash: settings.startCash,
        timed: !!settings.timed,
        durationMin: settings.durationMin || 45,
        truthPunish: settings.truthPunish === true,
        settingsV: 2
      },
      timerEnd: settings.timed ? (Date.now() + settings.durationMin * 60000) : null,
      over: false, overInfo: null, bankruptOrder: [], seenTips: {}
    };
  }
  function aliveIds() {
    var a = [];
    if (!state) return a;
    state.players.forEach(function (p) { if (!p.bankrupt) a.push(p.id); });
    return a;
  }
  function countProps(pid) {
    var c = 0;
    state.tiles.forEach(function (t) { if (t && t.owner === pid) c++; });
    return c;
  }
  function buildLevelOf(t) {
    if (!t || !t.build) return 0;
    return C.clampLevel(t.level || 1);
  }
  function totalAssets(pid) {
    var sum = state.players[pid].cash;
    state.tiles.forEach(function (t, ti) {
      if (t && t.owner === pid) {
        var city = C.BOARD[ti].city;
        var v = city.price + (t.build ? C.buildInvested(city, buildLevelOf(t)) : 0);
        if (t.mortgaged) v -= city.mortgage;
        sum += v;
      }
    });
    return sum;
  }
  function ownsGroup(pid, group) {
    var arr = C.GROUP_TILES[group] || [];
    if (!arr.length) return false;
    for (var i = 0; i < arr.length; i++) {
      var t = state.tiles[arr[i]];
      if (!t || t.owner !== pid) return false;
    }
    return true;
  }
  function liquidationValue(pid) {
    var sum = 0;
    state.tiles.forEach(function (t, ti) {
      if (t && t.owner === pid) {
        var city = C.BOARD[ti].city;
        if (t.mortgaged || t.punishMortgaged) return;
        sum += (t.build ? C.sellRefund(city, buildLevelOf(t)) : 0) + city.mortgage;
      }
    });
    return sum;
  }

  /* ============================================================
     面板 / 顶栏渲染
     ============================================================ */
  // 与 3D 软胶小人同色：身体色向白轻提亮 18%
  function softHex(hex) {
    var n = parseInt(String(hex).replace('#', ''), 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    r = Math.round(r + (255 - r) * 0.18); g = Math.round(g + (255 - g) * 0.18); b = Math.round(b + (255 - b) * 0.18);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  // 软胶小人 2D 头像：草帽 + 帽顶绿芽 + 圆角方体 + 闭眼 + 粉腮红 + 叼草 + 短手短脚
  function avatarSvg(cdef) {
    var b = softHex(cdef.hex);
    return '<svg viewBox="0 0 40 40" aria-hidden="true">' +
      '<rect x="14.6" y="30.2" width="4.6" height="4.8" rx="2.3" fill="' + b + '"/>' +
      '<rect x="20.8" y="30.2" width="4.6" height="4.8" rx="2.3" fill="' + b + '"/>' +
      '<rect x="5.4" y="20" width="4.6" height="9.4" rx="2.3" fill="' + b + '" transform="rotate(32 7.7 24.7)"/>' +
      '<rect x="30" y="20" width="4.6" height="9.4" rx="2.3" fill="' + b + '" transform="rotate(-32 32.3 24.7)"/>' +
      '<rect x="10.4" y="13.2" width="19.2" height="19.6" rx="7" fill="' + b + '"/>' +
      '<rect x="12.8" y="18.9" width="5.2" height="1.9" rx="0.95" fill="#2b323c"/>' +
      '<rect x="22" y="18.9" width="5.2" height="1.9" rx="0.95" fill="#2b323c"/>' +
      '<ellipse cx="13.6" cy="23.4" rx="2.1" ry="1.35" fill="#ff9dc0"/>' +
      '<ellipse cx="26.4" cy="23.4" rx="2.1" ry="1.35" fill="#ff9dc0"/>' +
      '<path d="M18 23.9 q2.2 -0.2 4.4 -2 M18.3 24.7 q2.4 0.2 4.6 -0.7 M18.8 25.3 q1.7 0.5 3.6 0.5 M18.4 23.4 q1 -1.6 2.6 -2.6" stroke="#7ccf2c" stroke-width="1.2" fill="none" stroke-linecap="round"/>' +
      '<path d="M6.4 15.8 L20 5.6 L33.6 15.8 Q34.6 17.4 32 17.6 L8 17.6 Q5.4 17.4 6.4 15.8 Z" fill="#e3a355"/>' +
      '<path d="M16.4 16.8 L20 7 M21.2 16.8 L20 7 M25.6 16.6 L20.8 7.3" stroke="#eeb96e" stroke-width="1.15" stroke-linecap="round" opacity="0.85"/>' +
      '<path d="M19.8 6.6 C19.2 4.6 20.2 3.2 22 2.4" stroke="#68bc20" stroke-width="1.7" fill="none" stroke-linecap="round"/>' +
      '<path d="M21.8 2.6 C22.8 0.4 26.4 0.4 28 1.8 C26.8 4.2 23.8 4.6 21.8 2.6 Z" fill="#7adc22"/>' +
      '</svg>';
  }
  function bigAvatarSvg(cdef) {
    var b = softHex(cdef.hex);
    return '<svg viewBox="0 0 120 120" aria-hidden="true">' +
      '<ellipse cx="60" cy="111" rx="33" ry="6.5" fill="rgba(34,60,56,0.10)"/>' +
      '<rect x="41" y="87" width="13" height="19" rx="6.5" fill="' + b + '"/>' +
      '<rect x="66" y="87" width="13" height="19" rx="6.5" fill="' + b + '"/>' +
      '<rect x="15" y="62" width="13" height="27" rx="6.5" fill="' + b + '" transform="rotate(30 21.5 75.5)"/>' +
      '<rect x="92" y="62" width="13" height="27" rx="6.5" fill="' + b + '" transform="rotate(-30 98.5 75.5)"/>' +
      '<rect x="29" y="42" width="62" height="58" rx="21" fill="' + b + '"/>' +
      '<rect x="34" y="47" width="20" height="12" rx="6" fill="#ffffff" opacity="0.16"/>' +
      '<rect x="40.5" y="61" width="15" height="4.2" rx="2.1" fill="#2b323c"/>' +
      '<rect x="64.5" y="61" width="15" height="4.2" rx="2.1" fill="#2b323c"/>' +
      '<ellipse cx="39.5" cy="73.2" rx="6.2" ry="4" fill="#ff9dc0"/>' +
      '<ellipse cx="80.5" cy="73.2" rx="6.2" ry="4" fill="#ff9dc0"/>' +
      '<path d="M55.6 70.4 q3.2 0.8 6.4 -1.2 q4.4 -2.6 8.6 -5.4 M56.2 71.6 q4.4 0.2 9 -1.2 q3.4 -0.9 7.4 -3.2 M56.6 73 q3.6 0.8 7.4 0 q3 -0.6 6 -2.8 M57.4 69.4 q1.6 -2.6 4.4 -4.4" stroke="#7ccf2c" stroke-width="3.4" fill="none" stroke-linecap="round"/>' +
      '<path d="M21 46 L60 16.5 L99 46 Q101.5 49.4 96 49.8 L24 49.8 Q18.5 49.4 21 46 Z" fill="#e3a355"/>' +
      '<path d="M51 47.6 L60 19.6 M68 47.6 L60 19.6 M42 47.2 L58.4 20.6 M77 47 L61.6 20.8" stroke="#eeb96e" stroke-width="2.6" stroke-linecap="round" opacity="0.85"/>' +
      '<path d="M59.6 17.4 C58 12.6 60.4 9.2 65 7.2" stroke="#68bc20" stroke-width="4.2" fill="none" stroke-linecap="round"/>' +
      '<path d="M64.6 7.6 C67.4 1.2 78.2 0.8 83 4.6 C79.6 11.6 70.6 12.6 64.6 7.6 Z" fill="#7adc22"/>' +
      '<path d="M67 6.8 C72 5.4 76.4 4.8 80 5.2" stroke="#a8ec5a" stroke-width="1.8" fill="none" stroke-linecap="round" opacity="0.8"/>' +
      '</svg>';
  }
  function renderPlayersPanel() {
    var panel = $('players-panel');
    if (!panel) return;
    if (!state) { panel.innerHTML = ''; return; }
    var html = '';
    state.players.forEach(function (p, i) {
      var cdef = getColor(p);
      var isCur = (i === state.current) && !state.over && !p.bankrupt;
      var tags = '';
      if (isCur) tags += '<span class="ptag">行动中</span>';
      if (p.bankrupt) tags += '<span class="ptag">已破产</span>';
      var meta = '<span>地产 ' + countProps(i) + '</span>';
      if (p.inJail && !p.bankrupt) meta += '<span class="warn">' + (p.jailTurns > 0 ? '拘留一回合' : '监狱中') + '</span>';
      if (p.skipTurns > 0 && !p.bankrupt) meta += '<span class="warn">下回合休息</span>';
      if (p.restTurns > 0 && !p.bankrupt) meta += '<span class="warn">' + (p.restReason === 'hospital' ? '医院疗养' : '下回合休息') + '</span>';
      if (p.forceRoll != null && !p.bankrupt) meta += '<span class="warn">遥控骰 ' + p.forceRoll + ' 点</span>';
      if (p.buffs && p.buffs.double && !p.bankrupt) meta += '<span class="warn">双倍骰待用</span>';
      if (p.buffs && p.buffs.boost && !p.bankrupt) meta += '<span class="warn">顺风卡 +' + p.buffs.boost + ' 步</span>';
      if (p.buffs && p.buffs.taxFree && !p.bankrupt) meta += '<span class="warn">免税护盾</span>';
      if (p.blocked && !p.bankrupt) meta += '<span class="warn">本回合禁买地 / 建造 / 交易</span>';
      var itemsHtml = '';
      var its = p.items || {};
      C.itemCards.forEach(function (ic) {
        var n = its[ic.id] || 0;
        if (n > 0) itemsHtml += '<span class="item-chip" title="' + esc(ic.name + '：' + ic.desc) + '"><i style="background:' + ic.color + '">' + ic.short + '</i>' + (n > 1 ? '×' + n : '') + '</span>';
      });
      // 表情按钮：联机时仅在「自己的头像」上显示；单机热座每个角色都有
      var onlineNow = !!(ONLINE && ONLINE.isOnline && ONLINE.isOnline());
      var canEmoteBtn = !p.bankrupt && (!onlineNow || i === ONLINE.getMySlot());
      var cooling = (emoteCooldownUntil[i] || 0) > Date.now();
      var emoteBtnHtml = '';
      if (canEmoteBtn) {
        emoteBtnHtml = '<button type="button" class="emoji-btn' + (cooling ? ' cooling' : '') + '" data-emote-btn="' + i + '" title="发表情（冷却 7 秒）" aria-label="发表情">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.2" fill="currentColor" opacity="0.16"/><circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8.6" cy="10" r="1.25" fill="currentColor"/><circle cx="15.4" cy="10" r="1.25" fill="currentColor"/><path d="M7.8 14.2c1.1 2 2.6 3 4.2 3s3.1-1 4.2-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
          '<span class="emoji-cd"></span></button>';
      }
      html += '<div class="pcard' + (isCur ? ' current' : '') + (p.bankrupt ? ' bankrupt' : '') + '" data-pid="' + i + '" style="--pc:' + cdef.hex + ';--pc-light:' + cdef.light + '">' +
        '<div class="pavatar">' + avatarSvg(cdef) + emoteBtnHtml + '</div>' +
        '<div class="pinfo">' +
          '<div class="pname"><span class="nm">' + esc(p.name) + '</span>' + tags + '</div>' +
          '<div class="pcash' + (p.cash < 1000 ? ' low' : '') + '">¥' + fmt(p.cash) + '</div>' +
          '<div class="pmeta">' + meta + '</div>' +
          (itemsHtml ? '<div class="pitems">' + itemsHtml + '</div>' : '') +
        '</div>' +
      '</div>';
    });
    panel.innerHTML = html;
    updateEmoteButtons();
    syncOnline();
  }
  function renderTopbar() {
    if (!state) return;
    var p = state.players[state.current];
    if (!p) return;
    var cdef = getColor(p);
    var dot = $('turn-dot');
    if (dot) { dot.style.background = cdef.hex; dot.style.boxShadow = '0 0 0 3px ' + cdef.light; }
    var tt = $('turn-text');
    if (tt) tt.innerHTML = '轮到 <b>' + esc(p.name) + '</b>';
    var rn = $('round-num');
    if (rn) rn.textContent = state.round || 1;
    var chip = $('timer-chip');
    if (chip) {
      if (state.settings && state.settings.timed && state.timerEnd) chip.classList.remove('hidden');
      else chip.classList.add('hidden');
    }
    updateActingChip();
    updateTimerText();
    refreshModalReadOnly();
    syncOnline();
  }
  function updateActingChip() {
    var acting = $('mp-acting'), actingTxt = $('mp-acting-text');
    if (!acting) return;
    var onlineNow = !!(ONLINE && ONLINE.isOnline && ONLINE.isOnline());
    var actSlot = currentActorSlot();
    var ap = (state && state.players) ? state.players[actSlot] : null;
    var isOther = !!(onlineNow && state && !state.over && actSlot >= 0 && actSlot !== ONLINE.getMySlot() && ap && !ap.bankrupt);
    if (isOther) {
      if (actingTxt) actingTxt.textContent = ap.name + ' 正在操作…';
      acting.classList.remove('hidden');
    } else {
      acting.classList.add('hidden');
    }
  }
  function updateTimerText() {
    if (!state || !state.timerEnd) return;
    var left = Math.max(0, state.timerEnd - Date.now());
    var s = Math.ceil(left / 1000);
    var m = Math.floor(s / 60); s = s % 60;
    var el = $('timer-text');
    if (el) el.textContent = (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
    var chip = $('timer-chip');
    if (chip) chip.classList.toggle('urgent', left < 60000);
  }
  function flashCash(pid, delta) {
    if (!delta) return;
    requestAnimationFrame(function () {
      var card = document.querySelector('#players-panel .pcard[data-pid="' + pid + '"]');
      if (!card) return;
      var el = document.createElement('span');
      el.className = 'cash-pop ' + (delta > 0 ? 'plus' : 'minus');
      el.textContent = (delta > 0 ? '+' : '−') + fmt(Math.abs(delta));
      card.appendChild(el);
      if (delta < 0) {
        // 略微沮丧的“泄气”反馈：头像轻垂、卡片短暂褪色，取代原本剧烈的左右抖动
        card.classList.remove('deflate');
        void card.offsetWidth;
        card.classList.add('deflate');
        setTimeout(function () { card.classList.remove('deflate'); }, 1180);
      }
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 1500);
    });
  }
  function renderAll() { renderPlayersPanel(); renderTopbar(); updateButtons(); }

  /* ============================================================
     表情系统（左侧头像按钮 + 16 个无文字表情 + 地图气泡）
     ============================================================ */
  function validEmojiColor(cid) {
    for (var i = 0; i < C.playerColors.length; i++) if (C.playerColors[i].id === cid) return cid;
    return 'red';
  }
  function updateEmoteButtons() {
    var now = Date.now();
    var btns = document.querySelectorAll('#players-panel .emoji-btn');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      var pid = Number(b.getAttribute('data-emote-btn'));
      var left = Math.ceil(((emoteCooldownUntil[pid] || 0) - now) / 1000);
      var cooling = left > 0;
      b.classList.toggle('cooling', cooling);
      if (cooling) b.title = '表情冷却中 · 还需 ' + left + ' 秒';
      else b.title = '发表情（冷却 7 秒）';
      var cd = b.querySelector('.emoji-cd');
      if (cd) cd.textContent = cooling ? left + 's' : '';
    }
  }
  function removeEmoteBubble(b, instant) {
    var idx = emoteBubbles.indexOf(b);
    if (idx >= 0) emoteBubbles.splice(idx, 1);
    if (!b || !b.el) return;
    if (instant) { if (b.el.parentNode) b.el.parentNode.removeChild(b.el); return; }
    b.el.classList.add('out');
    setTimeout(function () { if (b.el && b.el.parentNode) b.el.parentNode.removeChild(b.el); }, 220);
  }
  function clearEmoteBubbles() {
    for (var i = emoteBubbles.length - 1; i >= 0; i--) removeEmoteBubble(emoteBubbles[i], true);
    emoteBubbles = [];
    if (emoteTimer) { clearInterval(emoteTimer); emoteTimer = 0; }
    var layer = $('emote-layer');
    if (layer) layer.innerHTML = '';
  }
  function positionEmoteBubbles() {
    var now = Date.now();
    for (var i = emoteBubbles.length - 1; i >= 0; i--) {
      var b = emoteBubbles[i];
      if (now >= b.expireAt) { removeEmoteBubble(b); continue; }
      var a = SC.getTokenAnchor(b.pid);
      if (!a || a.visible === false) { b.el.style.opacity = '0'; continue; }
      var sz = Math.max(58, Math.min(196, Number(a.size) || 88));
      b.el.style.width = sz + 'px';
      b.el.style.height = sz + 'px';
      b.el.style.left = Math.round(a.x - sz * 0.10) + 'px';
      b.el.style.top = Math.round(a.y - sz * 0.92) + 'px';
      b.el.style.opacity = '1';
    }
    if (!emoteBubbles.length && emoteTimer) { clearInterval(emoteTimer); emoteTimer = 0; }
  }
  function ensureEmoteTimer() {
    if (emoteTimer) return;
    emoteTimer = setInterval(positionEmoteBubbles, 40);
  }
  function showEmoteBubble(pid, emojiId, colorId) {
    if (!state || !state.players || !state.players[pid]) return;
    var layer = $('emote-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'emote-layer';
      layer.className = 'emote-layer';
      (document.getElementById('hud') || document.body).appendChild(layer);
    }
    pid = Number(pid);
    emojiId = Number(emojiId);
    if (!isFinite(emojiId) || emojiId < 0 || emojiId > 15) return;
    var cid = validEmojiColor(colorId || state.players[pid].colorId);
    // 同一玩家同时只保留一个气泡
    for (var i = emoteBubbles.length - 1; i >= 0; i--) {
      if (emoteBubbles[i].pid === pid) removeEmoteBubble(emoteBubbles[i], true);
    }
    var el = document.createElement('div');
    el.className = 'emote-bubble';
    el.innerHTML = '<div class="emote-bubble-art emoji-art emoji-c-' + cid + ' emoji-i-' + emojiId + '"></div><i class="emote-tail"></i>';
    layer.appendChild(el);
    var item = { pid: pid, emojiId: emojiId, colorId: cid, el: el, expireAt: Date.now() + (C.emojiBubbleMs || 5000), _born: Date.now() };
    emoteBubbles.push(item);
    ensureEmoteTimer();
    positionEmoteBubbles();
    requestAnimationFrame(function () { el.classList.add('show'); });
    setTimeout(function () { removeEmoteBubble(item); }, (C.emojiBubbleMs || 5000) + 10);
  }
  function openEmojiPicker(pid) {
    if (!state || !state.players[pid]) return;
    var p = state.players[pid];
    var onlineNow = !!(ONLINE && ONLINE.isOnline && ONLINE.isOnline());
    if (onlineNow && pid !== ONLINE.getMySlot()) return;
    if ((emoteCooldownUntil[pid] || 0) > Date.now()) return;
    var cdef = getColor(p);
    var html = '<div class="m-head"><div>' +
      '<span class="m-kicker">互动表情</span>' +
      '<h3 class="m-title">' + esc(p.name) + ' 的表情包</h3>' +
      '<p class="m-sub">16 个无文字表情 · 发送后地图内所有人可见 5 秒 · 冷却 7 秒</p>' +
      '</div><button class="m-close" data-act="close" aria-label="关闭">×</button></div>' +
      '<div class="m-body"><div class="emoji-grid">';
    C.emojiList.forEach(function (e) {
      html += '<button type="button" class="emoji-pick emoji-art emoji-c-' + cdef.id + ' emoji-i-' + e.id + '" data-pick-emoji="' + e.id + '" title="' + esc(e.name) + '" aria-label="' + esc(e.name) + '"></button>';
    });
    html += '</div></div>';
    var card = openModalShell(html, { local: true, cls: 'modal-emoji' });
    if (!card) return;
    card.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-pick-emoji], [data-act="close"]') : null;
      if (!b) return;
      if (b.getAttribute('data-act') === 'close') { closeModal(); return; }
      var eid = Number(b.getAttribute('data-pick-emoji'));
      closeModal();
      sendEmoteFor(pid, eid);
    });
    var back = document.querySelector('#local-modal-root .modal-backdrop');
    if (back) back.addEventListener('click', function () { closeModal(); });
  }
  function sendEmoteFor(pid, emojiId) {
    if (!state || state.over) return;
    var p = state.players[pid];
    if (!p || p.bankrupt) return;
    var now = Date.now();
    if ((emoteCooldownUntil[pid] || 0) > now) return;
    var onlineNow = !!(ONLINE && ONLINE.isOnline && ONLINE.isOnline());
    if (onlineNow && pid !== ONLINE.getMySlot()) return;
    emoteCooldownUntil[pid] = now + (C.emojiCooldownMs || 7000);
    if (onlineNow && ONLINE.sendEmote) {
      ONLINE.sendEmote(emojiId);
    } else {
      showEmoteBubble(pid, emojiId, p.colorId);
    }
    renderPlayersPanel();
    updateEmoteButtons();
  }
  function handleOnlineEmote(evt) {
    if (!evt || !state || !state.players) return;
    var slot = Number(evt.slot);
    var eid = Number(evt.emojiId);
    if (!isFinite(slot) || !state.players[slot]) return;
    if (!isFinite(eid) || eid < 0 || eid > 15) return;
    showEmoteBubble(slot, eid, evt.colorId || state.players[slot].colorId);
  }
  window.__emoteDebug = { send: sendEmoteFor, bubbles: function () { return emoteBubbles.slice(); }, cooldown: emoteCooldownUntil };
  window.__v15Debug = {
    refreshModalReadOnly: refreshModalReadOnly,
    isOnlineNonOperator: isOnlineNonOperator,
    roomColorDuplicates: roomColorDuplicates,
    renderRoomWait: renderRoomWait,
    changeRoomColor: changeRoomColor,
    injurePlayer: injurePlayer,
    showModal: showModal
  };

  /* ============================================================
     骰子
     ============================================================ */
  var PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  function initDice() {
    ['die-1', 'die-2'].forEach(function (id) {
      var el = $(id); if (!el) return;
      var h = '';
      for (var i = 0; i < 9; i++) h += '<span class="pip"></span>';
      el.innerHTML = h;
    });
    setDieFace($('die-1'), 1);
    setDieFace($('die-2'), 3);
  }
  function setDieFace(el, v) {
    if (!el) return;
    var pips = el.children;
    var arr = PIPS[v] || [];
    for (var i = 0; i < pips.length; i++) pips[i].classList.toggle('on', arr.indexOf(i) >= 0);
  }
  // 遥控骰：若玩家设定了 forceRoll，则两枚骰子凑出指定总点数后清除
  function pickRollValues() {
    var p = state && state.players ? state.players[state.current] : null;
    // 调试版（debug.html）专属钩子：可在掷骰前指定两枚骰子点数；正常 index.html 不会注入该钩子
    if (window.__DEBUG_VERSION__ === true && typeof window.__DEBUG_DICE_PICK__ === 'function') {
      try {
        var dbg = window.__DEBUG_DICE_PICK__();
        if (dbg && dbg.d1 >= 1 && dbg.d1 <= 6 && dbg.d2 >= 1 && dbg.d2 <= 6) {
          if (p) p.forceRoll = null;
          return { d1: Math.floor(dbg.d1), d2: Math.floor(dbg.d2) };
        }
      } catch (e) { /* ignore debug hook error */ }
    }
    if (p && p.forceRoll != null) {
      var sum = clampInt(p.forceRoll, 2, 12, 7);
      p.forceRoll = null;
      var lo = Math.max(1, sum - 6), hi = Math.min(6, sum - 1);
      var a = lo + Math.floor(Math.random() * (hi - lo + 1));
      return { d1: a, d2: sum - a };
    }
    return { d1: 1 + Math.floor(Math.random() * 6), d2: 1 + Math.floor(Math.random() * 6) };
  }
  function rollDiceAnimated() {
    var pv = pickRollValues();
    var d1 = pv.d1, d2 = pv.d2;
    if (ONLINE && ONLINE.isHost && ONLINE.isHost()) ONLINE.broadcastDice(d1, d2);
    // 优先：立体骰子（圆角骰子抛起翻滚，落地后停在掷出的点数上）
    if (SCENE_READY && window.Scene3D && window.Scene3D.diceReady && window.Scene3D.diceReady()) {
      if (window.AUDIO) AUDIO.sfx('dice');
      var dp = null;
      try { dp = window.Scene3D.rollDice3D(d1, d2); } catch (e) { dp = null; console.error(e); }
      if (dp && dp.then) {
        return dp.then(function () { return { d1: d1, d2: d2 }; }, function () { return { d1: d1, d2: d2 }; });
      }
    }
    // 回退：CSS 点数骰子
    return new Promise(function (resolve) {
      var el1 = $('die-1'), el2 = $('die-2');
      if (el1) el1.classList.add('rolling');
      if (el2) el2.classList.add('rolling');
      var running = setInterval(function () {
        setDieFace(el1, 1 + Math.floor(Math.random() * 6));
        setDieFace(el2, 1 + Math.floor(Math.random() * 6));
      }, 70);
      if (window.AUDIO) AUDIO.sfx('dice');
      setTimeout(function () {
        clearInterval(running);
        if (el1) el1.classList.remove('rolling');
        if (el2) el2.classList.remove('rolling');
        setDieFace(el1, d1);
        setDieFace(el2, d2);
        resolve({ d1: d1, d2: d2 });
      }, 1200);
    });
  }

  /* ============================================================
     弹窗内核
     ============================================================ */
  function currentActorSlot() {
    if (ONLINE && ONLINE.isOnline && ONLINE.isOnline() && state) {
      if (ONLINE.isHost && ONLINE.isHost() && modalActorSlot != null) return modalActorSlot;
      if (ONLINE.isGuest && ONLINE.isGuest() && mirroredActorSlot != null) return mirroredActorSlot;
    }
    return state ? state.current : 0;
  }
  function isOnlineNonOperator() {
    if (!ONLINE || !ONLINE.isOnline || !ONLINE.isOnline() || !state || state.over) return false;
    return currentActorSlot() !== ONLINE.getMySlot();
  }
  // 联机非操作玩家：弹窗内容照常显示，但隐藏所有按钮 / 输入框并提示「等待 X 操作」
  function refreshModalReadOnly() {
    var root = $('modal-root');
    var banner = $('modal-wait-banner');
    if (!root) return;
    var wait = !!(isOnlineNonOperator() && !root.classList.contains('hidden'));
    root.classList.toggle('modal-waiting', wait);
    // v39：只读弹窗期间让操作弹窗盖在普通 HUD 之上，仅顶栏规则/设置浮在遮罩上保持可操作
    document.body.classList.toggle('modal-waiting-active', wait);
    if (wait) {
      var p = state.players[currentActorSlot()];
      var name = p ? p.name : '其他玩家';
      if (banner) {
        banner.textContent = '等待 ' + name + ' 操作…';
        banner.classList.remove('hidden');
      }
    } else if (banner) {
      banner.classList.add('hidden');
    }
    updateActingChip();
  }
  function openModalShell(html, opts) {
    opts = opts || {};
    var isLocal = !!opts.local;
    var root = isLocal ? ($('local-modal-root') || $('modal-root')) : $('modal-root');
    if (!root) return null;
    if (isLocal) {
      activeLocalModal = (root.id === 'local-modal-root');
    } else {
      activeLocalModal = false;
    }
    root.classList.remove('hidden');
    root.innerHTML = '';
    var back = document.createElement('div');
    back.className = 'modal-backdrop';
    var card = document.createElement('div');
    card.className = 'modal-card' + (opts.cls ? ' ' + opts.cls : '') + (opts.wide ? ' wide' : '');
    card.innerHTML = html;
    root.appendChild(back);
    root.appendChild(card);
    modalOpen = true;
    refreshModalReadOnly();
    updateButtons();
    return card;
  }
  function closeModal() {
    var lr = $('local-modal-root');
    if (activeLocalModal && lr) {
      lr.classList.add('hidden');
      lr.innerHTML = '';
      activeLocalModal = false;
    } else {
      var root = $('modal-root');
      if (root) {
        // 联机客人关闭镜像弹窗须由房主同步，这里只清理本地显示
        root.classList.add('hidden');
        root.innerHTML = '';
        root.classList.remove('modal-waiting');
        document.body.classList.remove('modal-waiting-active');
      }
      var banner0 = $('modal-wait-banner');
      if (banner0) banner0.classList.add('hidden');
    }
    var mr = $('modal-root');
    modalOpen = !!(mr && !mr.classList.contains('hidden'));
    refreshModalReadOnly();
    updateButtons();
  }
  function showModal(opts) {
    return new Promise(function (resolve) {
      var html = '<div class="m-head"><div>';
      if (opts.kicker) html += '<span class="m-kicker">' + opts.kicker + '</span>';
      html += '<h3 class="m-title">' + (opts.title || '') + '</h3>';
      if (opts.sub) html += '<p class="m-sub">' + opts.sub + '</p>';
      html += '</div>';
      if (opts.closeValue !== undefined) html += '<button class="m-close" data-idx="close" aria-label="关闭">×</button>';
      html += '</div><div class="m-body">' + (opts.body || '') + '</div>';
      var btns = opts.buttons || [];
      if (btns.length) {
        html += '<div class="m-actions">';
        btns.forEach(function (b, i) {
          html += '<button class="btn ' + (b.cls || 'btn-ghost') + (b.grow ? ' grow' : '') + '" data-idx="' + i + '"' +
            (b.disabled ? ' disabled' : '') + (b.title ? ' title="' + esc(b.title) + '"' : '') + '>' + b.label + '</button>';
        });
        html += '</div>';
      }
      html += (opts.foot || '');
      var card = openModalShell(html);
      var done = false;
      function finish(val) {
        if (done) return;
        done = true;
        closeModal();
        resolve(val);
      }
      card.addEventListener('click', function (ev) {
        if (isOnlineNonOperator() && !hostReplayAction) return;
        var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
        if (!btn || btn.disabled) return;
        var idx = btn.getAttribute('data-idx');
        if (idx === 'close') {
          finish(opts.closeValue !== undefined ? opts.closeValue : null);
        } else if (idx != null) {
          var b = btns[Number(idx)];
          if (!b) return;
          finish(b.value !== undefined ? b.value : b.label);
        }
      });
      if (opts.onMount) opts.onMount(card, finish);
    });
  }
  function promptNumber(opts) {
    return new Promise(function (resolve) {
      var card = openModalShell(
        '<div class="m-head"><h3 class="m-title">' + opts.title + '</h3></div>' +
        '<div class="m-body"><label class="field-label">' + opts.label +
        '<input id="num-input" class="num-input" type="number" inputmode="numeric" min="' + opts.min + '" max="' + opts.max + '" step="' + (opts.step != null ? opts.step : 1) + '" value="' + (opts.value != null ? opts.value : '') + '" placeholder="' + (opts.placeholder || '') + '"></label>' +
        '<p class="m-note">' + (opts.note || '') + '</p><div class="num-err" id="num-err"></div></div>' +
        '<div class="m-actions"><button class="btn btn-ghost" data-act="cancel">取消</button><button class="btn btn-primary" data-act="ok">确定</button></div>'
      );
      var input = card.querySelector('#num-input');
      var err = card.querySelector('#num-err');
      setTimeout(function () { try { input.focus(); input.select(); } catch (e) { /* ignore */ } }, 40);
      function submit() {
        var v = Number(input.value);
        if (!isFinite(v) || Math.round(v) !== v || v < opts.min || v > opts.max) {
          err.textContent = '请输入 ' + opts.min + ' ~ ' + opts.max + ' 之间的整数';
          return;
        }
        closeModal();
        resolve(v);
      }
      card.addEventListener('click', function (ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
        if (!b) return;
        if (b.getAttribute('data-act') === 'cancel') { closeModal(); resolve(null); }
        else if (b.getAttribute('data-act') === 'ok') submit();
      });
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); submit(); return; }
        if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
          ev.preventDefault();
          var step = Number(opts.step) || 1;
          var cur = Number(input.value);
          if (!isFinite(cur)) cur = opts.value != null ? Number(opts.value) : opts.min;
          cur += (ev.key === 'ArrowUp' ? step : -step);
          cur = Math.max(opts.min, Math.min(opts.max, cur));
          input.value = String(cur);
          err.textContent = '';
        }
      });
    });
  }

  /* 仅本机显示的确认弹窗（不会同步到联机其他玩家，供设置里的投降等本地操作使用） */
  function showLocalConfirm(opts) {
    return new Promise(function (resolve) {
      var html = '<div class="m-head"><div><h3 class="m-title">' + opts.title + '</h3>' +
        (opts.sub ? '<p class="m-sub">' + opts.sub + '</p>' : '') + '</div></div>' +
        '<div class="m-body">' + (opts.body || '') + '</div>' +
        '<div class="m-actions"><button class="btn btn-ghost grow" data-cf="no">' + (opts.cancelLabel || '取消') + '</button>' +
        '<button class="btn btn-danger grow" data-cf="yes">' + (opts.confirmLabel || '确认') + '</button></div>';
      var card = openModalShell(html, { local: true });
      if (!card) { resolve(false); return; }
      var done = false;
      function finish(v) {
        if (done) return;
        done = true;
        closeModal();
        resolve(v);
      }
      card.addEventListener('click', function (ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest('[data-cf]') : null;
        if (!b) return;
        finish(b.getAttribute('data-cf') === 'yes');
      });
      var back = document.querySelector('#local-modal-root .modal-backdrop');
      if (back) back.addEventListener('click', function () { finish(false); });
    });
  }

  /* ============================================================
     规则弹窗 / 设置弹窗
     ============================================================ */
  function openRulesModal() {
    var html = '<div class="m-head"><div><h3 class="m-title">规则速查</h3><p class="m-sub">骰号玩家：小镇大富翁</p></div><button class="m-close" data-act="close" aria-label="关闭">×</button></div><div class="m-body rules-body">';
    C.rules.forEach(function (sec) {
      html += '<div class="rule-sec"><h4>' + sec.h + '</h4><ul>';
      sec.p.forEach(function (line) { html += '<li>' + line + '</li>'; });
      html += '</ul></div>';
    });
    html += '</div><div class="m-actions"><button class="btn btn-primary" data-act="close">知道了</button></div>';
    var card = openModalShell(html, { wide: true, local: true });
    var closers = card.querySelectorAll('[data-act="close"]');
    for (var i = 0; i < closers.length; i++) closers[i].addEventListener('click', function () { closeModal(); });
  }

  function updateAudioButtons() {
    var bm = $('btn-music'), bs = $('btn-sound');
    if (bm) { bm.classList.toggle('off', !AUDIO.settings.musicOn); bm.title = AUDIO.settings.musicOn ? '背景音乐：开' : '背景音乐：关'; }
    if (bs) { bs.classList.toggle('off', !AUDIO.settings.sfxOn); bs.title = AUDIO.settings.sfxOn ? '音效：开' : '音效：关'; }
    syncHomeMusic();
  }
  // 首页底部的背景音乐状态条：未播放时提示轻触开启，播放后显示跳动的音柱
  function syncHomeMusic() {
    var box = $('home-music');
    if (!box) return;
    var txt = $('home-music-text');
    var on = !!(window.AUDIO && AUDIO.settings.musicOn);
    var playing = !!(on && AUDIO.isPlaying && AUDIO.isPlaying());
    box.classList.toggle('playing', playing);
    box.classList.toggle('pending', on && !playing);
    box.classList.toggle('off', !on);
    if (txt) {
      var label = !on ? '背景音乐已关闭 · 可在「设置与音效」中开启'
        : (playing ? '背景音乐播放中' : '背景音乐自动播放中…');
      if (txt.textContent !== label) txt.textContent = label;
    }
  }

  function openSettingsModal() {
    var inGame = !!state && !state.over;
    var cur = inGame ? state.settings : draftSettings;
    var dis = inGame ? ' disabled' : '';
    var mv = Math.round((AUDIO.settings.musicVol || 0) * 100);
    var sv = Math.round((AUDIO.settings.sfxVol || 0) * 100);
    var html = '<div class="m-head"><div><h3 class="m-title">设置与音效</h3><p class="m-sub">' + (inGame ? '对局中的规则参数已锁定；音频与画面设置随时生效' : '规则参数在新开一局时生效；音频与画面设置随时生效') + '</p></div><button class="m-close" data-act="close" aria-label="关闭">×</button></div><div class="m-body">' +
      '<div class="setting-group"><div class="setting-title">本局规则</div>' +
        '<div class="set-row' + (inGame ? ' disabled' : '') + '"><span class="lbl">初始资金<small>每位玩家开局现金（5000 ~ 50000）</small></span><input class="num-input" id="set-cash" type="number" min="5000" max="50000" step="1000" value="' + (cur.startCash || C.startCash) + '"' + dis + '></div>' +
        '<div class="set-row' + (inGame ? ' disabled' : '') + '"><span class="lbl">限时模式<small>时间到按总资产结算，最后一名中惩罚 + 小惩罚</small></span><input id="set-timed" type="checkbox"' + (cur.timed ? ' checked' : '') + dis + '></div>' +
        '<div class="set-row' + (inGame ? ' disabled' : '') + '"><span class="lbl">限时时长（分钟）<small>10 ~ 180 分钟</small></span><input class="num-input" id="set-duration" type="number" min="10" max="180" step="5" value="' + (cur.durationMin || 45) + '"' + dis + '></div>' +
        '<div class="set-row' + (inGame ? ' disabled' : '') + '"><span class="lbl">现场惩罚（真心话大冒险）<em class="set-default">默认关闭</em><small>开启：放弃购买 / 拍卖落败 / 过路费抵扣 / 抽到带现场惩罚的命运卡或机会卡等触发惩罚；关闭：现场惩罚全部跳过，带惩罚的命运 / 机会卡不会进入牌堆</small></span><input id="set-punish" type="checkbox"' + (cur.truthPunish === true ? ' checked' : '') + dis + '></div>' +
        (inGame ? '<p class="m-note">初始资金 / 限时模式 / 现场惩罚需要开新一局才能调整。</p>' : '') +
      '</div>' +
      '<div class="setting-group"><div class="setting-title">音频</div>' +
        '<div class="set-row"><span class="lbl">背景音乐</span><input id="set-music-on" type="checkbox"' + (AUDIO.settings.musicOn ? ' checked' : '') + '></div>' +
        '<div class="set-row"><span class="lbl">音乐音量<small id="set-music-vol-txt">' + mv + '%</small></span><input id="set-music-vol" type="range" min="0" max="100" value="' + mv + '"></div>' +
        '<div class="set-row"><span class="lbl">操作音效</span><input id="set-sfx-on" type="checkbox"' + (AUDIO.settings.sfxOn ? ' checked' : '') + '></div>' +
        '<div class="set-row"><span class="lbl">音效音量<small id="set-sfx-vol-txt">' + sv + '%</small></span><input id="set-sfx-vol" type="range" min="0" max="100" value="' + sv + '"></div>' +
      '</div>' +
      '<div class="setting-group"><div class="setting-title">画面</div>' +
        '<div class="set-row"><span class="lbl">饱和度<small><b id="set-visual-sat-txt">' + visualSettings.sat + '%</b>（75% ~ 125%）</small></span><input id="set-visual-sat" type="range" min="' + VISUAL_RANGE.sat.min + '" max="' + VISUAL_RANGE.sat.max + '" step="1" value="' + visualSettings.sat + '"></div>' +
        '<div class="set-row"><span class="lbl">亮度<small><b id="set-visual-bright-txt">' + visualSettings.bright + '%</b>（85% ~ 115%）</small></span><input id="set-visual-bright" type="range" min="' + VISUAL_RANGE.bright.min + '" max="' + VISUAL_RANGE.bright.max + '" step="1" value="' + visualSettings.bright + '"></div>' +
        '<div class="set-row"><span class="lbl">对比度<small><b id="set-visual-contrast-txt">' + visualSettings.contrast + '%</b>（85% ~ 115%）</small></span><input id="set-visual-contrast" type="range" min="' + VISUAL_RANGE.contrast.min + '" max="' + VISUAL_RANGE.contrast.max + '" step="1" value="' + visualSettings.contrast + '"></div>' +
        '<div class="set-row"><span class="lbl">恢复默认画面<small>仅调节 3D 地图画面，不影响界面按钮与文字</small></span><button type="button" class="btn btn-ghost btn-sm" id="set-visual-reset">恢复默认</button></div>' +
      '</div>';
    if (inGame) {
      html += '<div class="setting-group"><div class="setting-title">本局操作</div><div class="danger-zone">' +
        '<button class="btn btn-danger btn-sm" data-act="surrender">投降认输</button>' +
        ((ONLINE && ONLINE.isOnline()) ?
          '<button class="btn btn-ghost btn-sm" data-act="online-leave">离开房间并返回首页</button>' :
          '<button class="btn btn-ghost btn-sm" data-act="home-save">返回首页（保留存档）</button>' +
          '<button class="btn btn-ghost btn-sm" data-act="home-drop">放弃本局（清除存档）</button>') +
        '</div></div>';
    }
    html += '</div><div class="m-actions"><button class="btn btn-primary" data-act="close">完成</button></div>';
    var card = openModalShell(html, { local: true });
    var closers = card.querySelectorAll('[data-act="close"]');
    for (var i = 0; i < closers.length; i++) closers[i].addEventListener('click', function () { closeModal(); });
    function bind(id, ev, fn) { var e = card.querySelector('#' + id); if (e) e.addEventListener(ev, fn); }
    if (!inGame) {
      bind('set-cash', 'change', function () { var v = clampInt(this.value, 5000, 50000, C.startCash); this.value = v; draftSettings.startCash = v; saveDraftSettings(); });
      bind('set-timed', 'change', function () { draftSettings.timed = this.checked; saveDraftSettings(); });
      bind('set-duration', 'change', function () { var v = clampInt(this.value, 10, 180, 45); this.value = v; draftSettings.durationMin = v; saveDraftSettings(); });
      bind('set-punish', 'change', function () { draftSettings.truthPunish = !!this.checked; saveDraftSettings(); });
    }
    bind('set-music-on', 'change', function () { AUDIO.setMusicOn(this.checked); updateAudioButtons(); });
    bind('set-sfx-on', 'change', function () { AUDIO.setSfxOn(this.checked); updateAudioButtons(); });
    bind('set-music-vol', 'input', function () {
      AUDIO.setMusicVol(Number(this.value) / 100);
      var t = card.querySelector('#set-music-vol-txt'); if (t) t.textContent = this.value + '%';
    });
    bind('set-sfx-vol', 'input', function () {
      AUDIO.setSfxVol(Number(this.value) / 100);
      var t = card.querySelector('#set-sfx-vol-txt'); if (t) t.textContent = this.value + '%';
      if (window.AUDIO) AUDIO.sfx('click');
    });
    function refreshVisualInputs() {
      ['sat', 'bright', 'contrast'].forEach(function (k) {
        var sl = card.querySelector('#set-visual-' + k);
        var tx = card.querySelector('#set-visual-' + k + '-txt');
        if (sl) sl.value = visualSettings[k];
        if (tx) tx.textContent = visualSettings[k] + '%';
      });
    }
    ['sat', 'bright', 'contrast'].forEach(function (k) {
      bind('set-visual-' + k, 'input', function () {
        var rg = VISUAL_RANGE[k];
        var v = clampInt(this.value, rg.min, rg.max, 100);
        visualSettings[k] = v;
        var tx = card.querySelector('#set-visual-' + k + '-txt'); if (tx) tx.textContent = v + '%';
        applyVisualSettings();
        saveVisualSettings();
      });
    });
    var vReset = card.querySelector('#set-visual-reset');
    if (vReset) vReset.addEventListener('click', function () {
      visualSettings = { sat: 100, bright: 100, contrast: 100 };
      refreshVisualInputs();
      applyVisualSettings();
      saveVisualSettings();
      toast('画面已恢复默认', 'good');
    });
    if (inGame) {
      var sdBtn = card.querySelector('[data-act="surrender"]');
      if (sdBtn) sdBtn.addEventListener('click', function () {
        if (!state || state.over) return;
        var onlineNow = !!(ONLINE && ONLINE.isOnline && ONLINE.isOnline());
        var mySlot = onlineNow && ONLINE.getMySlot ? ONLINE.getMySlot() : state.current;
        if (onlineNow && mySlot !== state.current) {
          closeModal();
          toast('只能在自己的回合投降', 'info');
          return;
        }
        if (busy || state.stage !== 'roll') {
          closeModal();
          toast('当前正在结算中，请轮到你的准备阶段时再投降', 'info');
          return;
        }
        var me = state.players[mySlot];
        if (!me || me.bankrupt) { closeModal(); return; }
        closeModal();
        showLocalConfirm({
          title: '确认投降？',
          sub: esc(me.name) + ' 将立即退出本局',
          body: '<p>' + esc(me.name) + ' 名下全部现金与地产将收归银行，剩余玩家继续对局；若只剩 1 名玩家则直接结算。投降后无法撤销。</p>',
          cancelLabel: '继续对局',
          confirmLabel: '确认投降'
        }).then(function (yes) {
          if (!yes || !state || state.over) return;
          if (onlineNow) {
            if (ONLINE.isHost && ONLINE.isHost()) {
              performSurrender(mySlot);
            } else {
              guestLockUntil = Date.now() + 1800;
              ONLINE.sendIntent('surrender');
              setStatus('已发送投降请求，等待房主同步…');
              updateButtons();
              setTimeout(function () { updateButtons(); }, 1850);
            }
          } else {
            performSurrender(mySlot);
          }
        });
      });
      var ol = card.querySelector('[data-act="online-leave"]');
      if (ol) ol.addEventListener('click', function () {
        closeModal();
        leaveToLobby();
        toast('已离开房间', 'info');
      });
      var hs = card.querySelector('[data-act="home-save"]');
      if (hs) hs.addEventListener('click', function () {
        saveState();
        closeModal();
        leaveToLobby();
        toast('已保存，可以随时点「继续上一局」', 'good');
      });
      var hd = card.querySelector('[data-act="home-drop"]');
      if (hd) hd.addEventListener('click', function () {
        // 设置弹窗在更高层级的 #local-modal-root 中；必须先关掉它，避免确认弹窗被压在下方无法点击
        closeModal();
        showModal({
          title: '放弃本局？', body: '<p>当前对局的进度会被清除，且无法恢复。</p>',
          buttons: [{ label: '继续玩', value: 'no', cls: 'btn-ghost grow' }, { label: '确认放弃', value: 'yes', cls: 'btn-danger grow' }]
        }).then(function (v) {
          if (v === 'yes') { clearSave(); leaveToLobby(); toast('已放弃本局', 'info'); }
          else openSettingsModal();
        });
      });
    }
  }

  /* ============================================================
     棋盘悬浮信息
     ============================================================ */
  function handleTileHover(idx, x, y) {
    var tt = $('tile-tooltip');
    if (!tt) return;
    if (idx == null || !state || state.over) { tt.classList.add('hidden'); return; }
    var html = tileTipHtml(idx);
    if (!html) { tt.classList.add('hidden'); return; }
    tt.innerHTML = html;
    tt.classList.remove('hidden');
    var w = 240, h = tt.offsetHeight || 150;
    var vp = layoutViewportSize();
    var left = Math.min(vp.w - w - 10, x + 16);
    if (left < 8) left = 8;
    var top = y + 18;
    if (top + h > vp.h - 10) top = Math.max(8, y - h - 14);
    tt.style.left = left + 'px';
    tt.style.top = top + 'px';
  }
  function tileTipHtml(idx) {
    var d = C.BOARD[idx];
    if (!d) return '';
    if (d.type === 'property') {
      var city = d.city;
      var t = state.tiles[idx] || { owner: null, build: null, level: 0, mortgaged: false, punishMortgaged: 0 };
      var bld = t.build || null;
      var bdef = bld ? C.buildings[bld] : null;
      var lv = buildLevelOf(t);
      var lvTxt = bdef ? ' Lv.' + lv : '';
      var ownerTxt = (t.owner == null) ? '无主 · 待售' : esc(state.players[t.owner].name);
      var status = '';
      if (t.mortgaged) status = ' <span class="state-pill mort">已抵押 · 不收费</span>';
      else if (t.punishMortgaged) status = ' <span class="state-pill punish">罚押中 · 不收费</span>';
      var feeLine;
      if (!bdef) feeLine = '<div class="tt-line"><span>空地过路费</span><b>¥' + fmt(city.tolls.base) + '</b></div>';
      else if (bld === 'hotel') feeLine = '<div class="tt-line"><span>旅馆 Lv.' + lv + ' 过路费</span><b>¥' + fmt(C.tollFor(city, 'hotel', 0, lv)) + ' · 需掷骰</b></div><div class="tt-note">等级倍率：' + C.levelMultSummary() + ' · 他人停留掷骰 ≤6 还要多停 1 回合</div>';
      else if (bld === 'research') feeLine = '<div class="tt-line"><span>科研所 Lv.' + lv + ' 过路费</span><b>¥' + fmt(C.tollFor(city, 'research', 0, lv)) + '</b></div><div class="tt-note">等级倍率：' + C.levelMultSummary() + ' · 地主自己每次停留支付 ¥' + fmt(C.researchFee || 0) + ' 研发经费，随机抽 1 张道具卡</div>';
      else feeLine = '<div class="tt-line"><span>餐馆 Lv.' + lv + ' 基础餐费</span><b>¥' + fmt(C.tollFor(city, 'restaurant', 2, lv)) + ' × 倍率</b></div><div class="tt-note">等级倍率：' + C.levelMultSummary() + '；他人停留掷骰：' + C.restTierSummary() + '</div>';
      return '<div class="tt-head"><span class="tt-dot" style="background:' + city.groupColor + '"></span>' +
        '<span class="tt-name">' + city.name + '</span>' +
        '<span class="group-tag" style="background:' + city.groupColor + ';margin-left:auto">' + city.groupName + '</span></div>' +
        '<div class="tt-line"><span>地主</span><b>' + ownerTxt + '</b></div>' +
        '<div class="tt-line"><span>建筑</span><b>' + (bdef ? bdef.name + lvTxt : '空地（可建造）') + status + '</b></div>' +
        '<div class="tt-line"><span>地价 / 建造费</span><b>¥' + fmt(city.price) + ' / ¥' + fmt(city.houseCost) + ' 起</b></div>' +
        feeLine +
        (t.owner == null
          ? '<div class="tt-note">拍卖底价 ¥' + fmt(Math.round(city.price * C.auctionBaseRate / 10) * 10) + ' · 买下后在自己停留时可建造 Lv.1 旅馆 / 科研所 / 餐馆</div>'
          : '<div class="tt-note">Lv.1/2/3 建造费 ¥' + fmt(C.levelCost(city, 1)) + ' / ¥' + fmt(C.levelCost(city, 2)) + ' / ¥' + fmt(C.levelCost(city, 3)) + ' · 拆除回收 ¥' + fmt(C.sellRefund(city, lv || 1)) + ' · 抵押 ¥' + fmt(city.mortgage) + '</div>');
    }
    if (d.type === 'start') return '<div class="tt-head"><span class="tt-name">起点</span></div><div class="tt-note">经过或停留在起点，可领取 ¥' + fmt(C.passGoSalary) + ' 工资。</div>';
    if (d.type === 'jail') return '<div class="tt-head"><span class="tt-name">监狱</span></div><div class="tt-note">停留即入狱，并立刻选择：上交 ' + fmt(C.bailCost) + ' 元保释金（或用保释卡）立即出狱；或被拘留一回合，下回合暂停行动。</div>';
    if (d.type === 'hospital') return '<div class="tt-head"><span class="tt-name">菜狗医院</span></div><div class="tt-note">平时经过 / 停留没有任何效果；玩家受伤时会派出救护车接回医院，支付 ¥' + fmt(C.hospitalCost) + ' 并停一回合（医保卡可免救护车费，财运卡可把费用改为等额收入）。</div>';
    if (d.type === 'shop') return '<div class="tt-head"><span class="tt-name">道具商店</span></div><div class="tt-note">停留可购买随机展示的 4 种道具卡（每次到访限购 1 张，且上回买过的卡本次不售卖；共 ' + C.itemCards.length + ' 种：保释卡 / 炸弹卡 / 财运卡 / 医保卡 等）。</div>';
    if (d.type === 'chance') return '<div class="tt-head"><span class="tt-name">机会</span></div><div class="tt-note">停留抽一张机会卡（现金、移动、入狱、受伤住院、道具卡' + (punishEnabled() ? '、小 / 中惩罚' : '') + '等）。</div>';
    if (d.type === 'fate') return '<div class="tt-head"><span class="tt-name">命运</span></div><div class="tt-note">停留抽一张命运卡（现金、移动、入狱、受伤住院、道具卡' + (punishEnabled() ? '、小 / 中惩罚' : '') + '等）。</div>';
    if (d.type === 'tax') return '<div class="tt-head"><span class="tt-name">' + d.name + '</span></div><div class="tt-note">停留需缴纳 ¥' + fmt(d.amount) + '。</div>';
    return '';
  }

  /* ============================================================
     惩罚系统（真心话大冒险 · 固定题库）
     ============================================================ */
  function punishEnabled() {
    return !!(state && state.settings && state.settings.truthPunish === true);
  }
  var PUNISH_META = {
    small: { name: '小惩罚', cls: 'small' },
    medium: { name: '中惩罚', cls: 'medium' },
    terminal: { name: '终极惩罚', cls: 'terminal' }
  };
  function eligiblePunishMortgageProps(pid) {
    var list = [];
    state.tiles.forEach(function (t, ti) {
      if (!t || t.owner !== pid) return;
      if (t.build || t.mortgaged || t.punishMortgaged) return;
      if (ownsGroup(pid, C.BOARD[ti].city.group)) return;
      list.push(ti);
    });
    return list;
  }
  function pickPunishMortgageProp(pid) {
    var list = eligiblePunishMortgageProps(pid);
    if (!list.length) return Promise.resolve(null);
    var btns = list.map(function (ti) {
      var city = C.BOARD[ti].city;
      return { label: city.name + ' <span style="font-weight:600;opacity:.65">· ' + city.groupName + '</span>', value: 't' + ti, cls: 'btn-ghost grow' };
    });
    btns.push({ label: '取消', value: 'cancel', cls: 'btn-ghost' });
    return showModal({
      title: '选一块地产罚押 1 回合',
      sub: '只能选「非全套」的空地（未建建筑、未抵押）；罚押期间不收过路费、不能建造，下回合自动解除。',
      body: '',
      buttons: btns
    }).then(function (v) {
      if (!v || v === 'cancel') return null;
      return Number(String(v).slice(1));
    });
  }

  /**
   * 触发一次真心话大冒险惩罚（核心特色）
   * level: 'small' | 'medium' | 'terminal'
   */
  async function triggerPunishment(pid, level, opts) {
    opts = opts || {};
    if (!punishEnabled()) return 'skip';
    var p = state.players[pid];
    if (!p) return 'skip';
    if (p.bankrupt && !state.over) return 'skip';
    var meta = PUNISH_META[level] || PUNISH_META.small;
    var reasonText = opts.reason ? ('触发原因：' + opts.reason) : '';
    if (window.AUDIO) AUDIO.sfx('punish');

    /* ---- 第一步：小 / 中惩罚 → 接受 or 豁免 ---- */
    if (level !== 'terminal') {
      while (true) {
        if (state.over) break;
        var exempt = C.exempt[level];
        var btns = [
          { label: '接受惩罚 · 随机抽题', value: 'accept', cls: 'btn-primary grow' }
        ];
        btns.push({ label: '支付 ' + fmt(exempt) + ' 元豁免', value: 'pay', cls: 'btn-ghost grow', disabled: p.cash < exempt });
        if (level === 'medium') {
          var eligible = eligiblePunishMortgageProps(pid);
          btns.push({ label: '抵押 1 块非全套空地 1 回合', value: 'mort', cls: 'btn-ghost grow', disabled: eligible.length === 0, title: eligible.length === 0 ? '没有可罚押的非全套空地' : '' });
        }
        var choice = await showModal({
          kicker: meta.name,
          title: meta.name + ' · ' + p.name,
          sub: reasonText,
          body: '<div class="punish-banner ' + meta.cls + '"><div class="punish-level">' + meta.name + '</div><div class="punish-who">' + esc(p.name) + ' 触发了' + meta.name + '</div></div>' +
            '<p class="m-note">选择 A：当场完成一道随机「真心话」或「大冒险」。<br>选择 B：支付 ' + fmt(exempt) + ' 元游戏币，直接豁免本次惩罚' + (level === 'medium' ? '（或抵押 1 块非全套空地 1 回合代替）。' : '。') + '</p>',
          buttons: btns
        });
        if (choice === 'pay') {
          if (p.cash < exempt) continue;
          p.cash -= exempt;
          if (window.AUDIO) AUDIO.sfx('rent');
          renderPlayersPanel();
          flashCash(pid, -exempt);
          await toast(p.name + ' 支付 ' + fmt(exempt) + ' 元，豁免了' + meta.name, 'bad');
          return 'exempt';
        }
        if (choice === 'mort') {
          var picked = await pickPunishMortgageProp(pid);
          if (picked == null) continue;
          var tt = state.tiles[picked];
          if (!tt || tt.owner !== pid) continue;
          tt.punishMortgaged = 1;
          SC.updateTile(picked, tt, state.players, false);
          renderPlayersPanel();
          await toast(p.name + ' 把 ' + C.BOARD[picked].city.name + ' 罚押 1 回合，豁免了中惩罚', 'info');
          return 'mortgaged';
        }
        if (choice === 'accept') break;
      }
    }

    /* ---- 第二步：从内置固定题库随机抽题 ---- */
    var bank = C.punishBank[level] || C.punishBank.small;
    var kind = Math.random() < 0.5 ? 'truth' : 'dare';
    var arr = bank[kind] || bank.truth;
    var q = arr[Math.floor(Math.random() * arr.length)];
    var qLabel = kind === 'truth' ? '真心话' : '大冒险';

    if (level === 'terminal') {
      await showModal({
        kicker: '终局惩罚',
        title: '终极惩罚 · ' + p.name,
        sub: '终局惩罚不可豁免，完成后点击「已完成」',
        body: '<div class="punish-banner terminal"><div class="punish-level">终极惩罚</div><div class="punish-who">' + esc(p.name) + '</div></div>' +
          '<div class="q-type">' + qLabel + '</div><div class="q-text">' + esc(q) + '</div>' +
          '<p class="q-tip">完成后点「已完成」，进入下一位的终局惩罚。</p>',
        buttons: [{ label: '已完成', value: 'done', cls: 'btn-primary grow' }]
      });
      return 'done';
    }

    var finish = await showModal({
      kicker: meta.name,
      title: meta.name + ' · ' + p.name,
      sub: reasonText,
      body: '<div class="punish-banner ' + meta.cls + '"><div class="punish-level">' + meta.name + '</div><div class="punish-who">' + esc(p.name) + ' 的现场惩罚</div></div>' +
        '<div class="q-type">' + qLabel + '</div><div class="q-text">' + esc(q) + '</div>' +
        '<p class="q-tip">完成后点「已完成」。点「放弃」视为判定未完成：额外扣 ' + fmt(C.abandonFine) + ' 元，且本回合禁止买地、建造、交易。</p>',
      buttons: [
        { label: '已完成', value: 'done', cls: 'btn-primary grow' },
        { label: '放弃（扣 ' + fmt(C.abandonFine) + '）', value: 'giveup', cls: 'btn-danger' }
      ]
    });
    if (finish === 'giveup') {
      p.blocked = true;
      if (window.AUDIO) AUDIO.sfx('giveup');
      await toast(p.name + ' 放弃惩罚：额外扣除 ' + fmt(C.abandonFine) + ' 元，本回合禁止买地 / 建造 / 交易', 'bad');
      if (state.over) {
        var dec = Math.min(p.cash, C.abandonFine);
        p.cash -= dec;
        renderPlayersPanel();
        flashCash(pid, -dec);
      } else {
        renderPlayersPanel();
        await payTo(pid, C.abandonFine, null, { kind: 'fine', reason: '放弃惩罚', silent: true });
      }
      renderPlayersPanel();
    } else {
      await toast(p.name + ' 完成了' + meta.name + '！', 'good');
    }
    return finish;
  }

  async function drainPunishQueue() {
    while (pendingPunish.length) {
      var item = pendingPunish.shift();
      if (!state || state.over) break;
      await triggerPunishment(item.idx, item.level, { reason: item.reason });
    }
  }

  /* ============================================================
     资金支付 / 破产
     ============================================================ */
  /* 财运卡：持有后遇到强制扣款自动消耗，把「本次应付款」反转成等额收入；返回转换金额（0 表示未触发） */
  function consumeFortuneConvert(pid, amount) {
    if (!state || state.over || amount <= 0) return 0;
    var p = state.players[pid];
    if (!p || p.bankrupt) return 0;
    if (itemCount(pid, 'cash') <= 0) return 0;
    consumeItem(pid, 'cash');
    p.cash += amount;
    if (window.AUDIO) AUDIO.sfx('buy');
    renderPlayersPanel();
    flashCash(pid, amount);
    return amount;
  }

  async function payTo(payerId, amount, creditorId, meta) {
    meta = meta || {};
    var p = state.players[payerId];
    if (!p) return 'bankrupt';
    amount = Math.max(0, Math.round(amount));
    if (amount <= 0) return 'paid';
    // 财运卡：下一次强制扣款自动生效，本次应付款不再扣除，改为等额加给玩家（买地 / 建造 / 商店等主动消费不走 payTo）
    if (itemCount(payerId, 'cash') > 0 && !meta.noFortune) {
      consumeFortuneConvert(payerId, amount);
      var fortuneDetail = meta.label || (meta.kind === 'rent' && meta.cityName ? (meta.cityName + ' 过路费') : '');
      var fortuneMsg = p.name + ' 的财运卡自动生效：原本应付 ¥' + fmt(amount) + (fortuneDetail ? '（' + fortuneDetail + '）' : '') + '，改为获得 ¥' + fmt(amount) + '！';
      if (!meta.fortuneSilent) await toast(fortuneMsg, 'good');
      renderPlayersPanel();
      saveState();
      return 'fortune';
    }
    // 免税卡护盾：下一次缴纳税金 / 罚款自动全额免除
    if (p.buffs && p.buffs.taxFree && (meta.kind === 'tax' || meta.kind === 'fine')) {
      p.buffs.taxFree = 0;
      if (window.AUDIO) AUDIO.sfx('item');
      renderPlayersPanel();
      if (!meta.silent) await toast(p.name + ' 的免税护盾生效，免除了' + (meta.label || '本次税款') + ' ¥' + fmt(amount) + '！', 'good');
      return 'waived';
    }
    while (p.cash < amount) {
      if (p.bankrupt) return 'bankrupt';
      var gap = amount - p.cash;
      var canWaive = punishEnabled() && (meta.kind === 'rent') && (gap <= amount * C.rentGapRate + 1e-6);
      var liquid = liquidationValue(payerId);
      var btns = [];
      if (canWaive) btns.push({ label: '做 1 次中惩罚，抵扣全部欠款', value: 'waive', cls: 'btn-primary grow' });
      if (liquid > 0) btns.push({ label: '拆建筑 / 抵押空地筹钱（最多可筹 ¥' + fmt(liquid) + '）', value: 'manage', cls: 'btn-ghost grow' });
      btns.push({ label: '宣告破产', value: 'bankrupt', cls: 'btn-danger grow' });
      var res = await showModal({
        title: '资金不足',
        sub: p.name + ' 需要支付 ¥' + fmt(amount) + (meta.kind === 'rent' && meta.cityName ? '（' + meta.cityName + ' 过路费）' : ''),
        body: '<div class="info-line"><span class="k">应付金额</span><span class="v big">¥' + fmt(amount) + '</span></div>' +
          '<div class="info-line"><span class="k">手头现金</span><span class="v tone-bad">¥' + fmt(p.cash) + '</span></div>' +
          '<div class="info-line"><span class="k">还差</span><span class="v">¥' + fmt(gap) + '</span></div>' +
          (canWaive ? '<p class="m-note">现金缺口 ¥' + fmt(gap) + ' ≤ 应付金额的 30%（¥' + fmt(Math.floor(amount * C.rentGapRate)) + '），可以做 1 次中惩罚抵扣全部欠款。</p>' : '') +
          (liquid > 0 ? '<p class="m-note">可以拆除建筑（回收建造费 50%）或抵押空地（得地价 50%）筹钱；抵押 / 罚押中的地块不收过路费。</p>' : '<p class="m-note">已经没有可以拆除或抵押的资产了。</p>'),
        buttons: btns
      });
      if (res === 'waive') {
        await triggerPunishment(payerId, 'medium', { reason: '用中惩罚抵扣 ' + (meta.cityName || '') + ' 过路费' });
        return 'waived';
      }
      if (res === 'manage') {
        await openAssetModal(payerId, { title: '筹钱：拆建筑 / 抵押' });
        continue;
      }
      var cf = await showModal({
        title: '确认宣告破产？',
        body: '<p>' + esc(p.name) + ' 的现金和全部地产将' + (creditorId != null && state.players[creditorId] && !state.players[creditorId].bankrupt ? '移交给 ' + esc(state.players[creditorId].name) : '收归银行') + '，并退出本局游戏。</p>',
        buttons: [{ label: '再想想', value: 'no', cls: 'btn-ghost grow' }, { label: '确认破产', value: 'yes', cls: 'btn-danger grow' }]
      });
      if (cf !== 'yes') continue;
      await declareBankruptcy(payerId, creditorId);
      return 'bankrupt';
    }
    p.cash -= amount;
    var cred = (creditorId != null) ? state.players[creditorId] : null;
    var ownerShare = 1;
    if (cred && meta.ownerShare != null) {
      ownerShare = Number(meta.ownerShare);
      if (!isFinite(ownerShare)) ownerShare = 1;
      ownerShare = Math.max(0, Math.min(1, ownerShare));
    }
    var credGain = cred ? Math.round(amount * ownerShare) : 0;
    if (cred) cred.cash += credGain;
    if (window.AUDIO) AUDIO.sfx('rent');
    renderPlayersPanel();
    flashCash(payerId, -amount);
    if (cred && credGain > 0) flashCash(cred.id, credGain);
    if (!meta.silent) {
      var msg;
      if (meta.kind === 'rent') {
        if (cred && credGain !== amount) {
          msg = p.name + ' 支付 ' + (meta.cityName || '过路费') + ' ¥' + fmt(amount) + '，' + cred.name + ' 获得营收分成 ¥' + fmt(credGain) + '（' + Math.round(ownerShare * 100) + '%），其余 ¥' + fmt(amount - credGain) + ' 归小镇银行';
        } else {
          msg = p.name + ' 支付 ' + (meta.cityName || '过路费') + ' ¥' + fmt(amount) + (cred ? ' 给 ' + cred.name : '');
        }
      } else if (meta.kind === 'tax') {
        msg = p.name + ' 缴纳 ' + (meta.label || '税金') + ' ¥' + fmt(amount);
      } else if (meta.kind === 'fine') {
        msg = p.name + ' 被罚款 ¥' + fmt(amount) + (meta.label ? '（' + meta.label + '）' : '');
      } else {
        msg = p.name + ' 支付 ¥' + fmt(amount) + (cred ? ' 给 ' + cred.name : '') + (meta.label ? '（' + meta.label + '）' : '');
      }
      await toast(msg, 'bad');
    }
    return 'paid';
  }

  async function declareBankruptcy(pid, creditorId, opts) {
    opts = opts || {};
    var p = state.players[pid];
    if (!p || p.bankrupt) return;
    var creditor = (creditorId != null && state.players[creditorId] && !state.players[creditorId].bankrupt) ? state.players[creditorId] : null;
    if (creditor) creditor.cash += p.cash;
    p.cash = 0;
    for (var i = 0; i < state.tiles.length; i++) {
      var t = state.tiles[i];
      if (t && t.owner === pid) {
        if (creditor) {
          t.owner = creditor.id;
        } else {
          t.owner = null; t.build = null; t.level = 0; t.mortgaged = false; t.punishMortgaged = 0;
        }
        SC.updateTile(i, t, state.players, false);
      }
    }
    p.bankrupt = true;
    p.inJail = false; p.jailTurns = 0; p.blocked = false;
    p.skipTurns = 0; p.restTurns = 0; p.restReason = '';
    if (state.bankruptOrder.indexOf(pid) < 0) state.bankruptOrder.push(pid);
    SC.setTokenVisible(pid, false);
    SC.layoutTokens(state.players, false);
    if (window.AUDIO) AUDIO.sfx('bankrupt');
    renderPlayersPanel();
    if (creditor) flashCash(creditor.id, 0);
    toast(p.name + (opts.surrender ? ' 选择投降，退出本局！' : ' 宣告破产，退出游戏！'), 'bad');
    var alive = state.players.filter(function (x) { return !x.bankrupt; });
    if (alive.length <= 1) {
      var ranking = [alive[0].id];
      for (var k = state.bankruptOrder.length - 1; k >= 0; k--) ranking.push(state.bankruptOrder[k]);
      await endGame({ type: 'bankrupt', winnerId: alive[0].id, ranking: ranking });
    }
  }

  /* 投降认输：当前玩家确认后退出本局，现金与地产收归银行；其他玩家继续对局，仅剩 1 人时直接结算 */
  async function performSurrender(pid) {
    if (!state || state.over) return false;
    var p = state.players[pid];
    if (!p || p.bankrupt) return false;
    var alive = state.players.filter(function (x) { return !x.bankrupt; });
    if (alive.length <= 1) return false;
    closeModal();
    setBusy(true);
    p.skipTurns = 0; p.restTurns = 0; p.restReason = ''; p.items = {};
    await declareBankruptcy(pid, null, { surrender: true });
    if (!state || state.over) return true;
    if (pid === state.current) {
      await endTurn();
    } else {
      saveState();
      setBusy(false);
      updateButtons();
    }
    return true;
  }

  /* ============================================================
     资产管理（抵押 / 赎回 / 拆除建筑）
     ============================================================ */
  function canSellHouse(pid, ti) {
    var t = state.tiles[ti];
    return !!t && t.owner === pid && !!t.build && !t.mortgaged;
  }
  function canMortgageTile(pid, ti) {
    var t = state.tiles[ti];
    return !!t && t.owner === pid && !t.build && !t.mortgaged && !t.punishMortgaged;
  }
  function doAssetAction(pid, act, ti) {
    var p = state.players[pid];
    var t = state.tiles[ti];
    if (!t || t.owner !== pid) return;
    var city = C.BOARD[ti].city;
    var delta = 0;
    if (act === 'sell') {
      if (!canSellHouse(pid, ti)) { toast('只能拆除未抵押地块上的建筑', 'bad'); return; }
      var oldDef = C.buildings[t.build];
      var oldLv = buildLevelOf(t);
      var refund = C.sellRefund(city, oldLv);
      t.build = null;
      t.level = 0;
      p.cash += refund;
      delta = refund;
      if (window.AUDIO) AUDIO.sfx('rent');
      toast(p.name + ' 拆除了 ' + city.name + ' 的' + (oldDef ? oldDef.name + ' Lv.' + oldLv : '建筑') + '，回收 ' + fmt(refund) + ' 元', 'info');
    } else if (act === 'mortgage') {
      if (!canMortgageTile(pid, ti)) { toast('只有「无建筑、未抵押」的空地才能抵押', 'bad'); return; }
      t.mortgaged = true;
      p.cash += city.mortgage;
      delta = city.mortgage;
      if (window.AUDIO) AUDIO.sfx('buy');
      toast(p.name + ' 抵押 ' + city.name + '，获得 ' + fmt(city.mortgage) + ' 元', 'info');
    } else if (act === 'redeem') {
      if (!t.mortgaged) return;
      if (p.cash < city.redeem) { toast('现金不足，无法赎回（需 ' + fmt(city.redeem) + ' 元）', 'bad'); return; }
      p.cash -= city.redeem;
      t.mortgaged = false;
      delta = -city.redeem;
      if (window.AUDIO) AUDIO.sfx('rent');
      toast(p.name + ' 赎回 ' + city.name + '，支付 ' + fmt(city.redeem) + ' 元（含 10% 利息）', 'info');
    }
    SC.updateTile(ti, t, state.players, false);
    renderPlayersPanel();
    flashCash(pid, delta);
    saveState();
  }
  function tileFeeSummary(city, t) {
    var bdef = t.build ? C.buildings[t.build] : null;
    if (!bdef) return '空地过路费 ¥' + fmt(city.tolls.base);
    var lv = buildLevelOf(t);
    if (t.build === 'hotel') return bdef.name + ' Lv.' + lv + ' · 过路费 ¥' + fmt(C.tollFor(city, 'hotel', 0, lv)) + ' · 他人掷骰 ≤6 停 1 回合';
    if (t.build === 'research') return bdef.name + ' Lv.' + lv + ' · 过路费 ¥' + fmt(C.tollFor(city, 'research', 0, lv)) + ' · 自己停留抽道具卡';
    return bdef.name + ' Lv.' + lv + ' · 基础餐费 ¥' + fmt(C.tollFor(city, 'restaurant', 2, lv)) + ' × 骰子倍率（×1 ~ ×' + C.restMaxMult() + '）';
  }
  function openAssetModal(pid, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      function render() {
        var p = state.players[pid];
        if (!p) { closeModal(); resolve(); return; }
        var props = [];
        state.tiles.forEach(function (t, ti) { if (t && t.owner === pid) props.push(ti); });
        var html = '<div class="m-head"><div><h3 class="m-title">' + (opts.title || '资产抵押 / 赎回') + '</h3>' +
          '<p class="m-sub">' + esc(p.name) + ' · 现金 ¥' + fmt(p.cash) + ' · 地产 ' + props.length + ' 块 · 总资产 ¥' + fmt(totalAssets(pid)) + '</p></div>' +
          '<button class="m-close" data-act="close" aria-label="关闭">×</button></div><div class="m-body">';
        if (!props.length) {
          html += '<p class="m-note">还没有地产。踩到无主空地时可以选择购买，或者在别人放弃购买后的拍卖里捡漏。</p>';
        } else {
          html += '<div class="asset-list">';
          props.forEach(function (ti) {
            var city = C.BOARD[ti].city;
            var t = state.tiles[ti];
            var bdef = t.build ? C.buildings[t.build] : null;
            var pills = '';
            if (t.mortgaged) pills += '<span class="state-pill mort">已抵押</span>';
            if (t.punishMortgaged) pills += '<span class="state-pill punish">罚押中</span>';
            if (bdef) pills += '<span class="state-pill b-' + bdef.id + '">' + bdef.name + ' Lv.' + buildLevelOf(t) + '</span>';
            if (!pills) pills = '<span class="state-pill">空地</span>';
            var ops = '';
            if (canSellHouse(pid, ti)) ops += '<button class="mini-btn" data-act="sell" data-ti="' + ti + '">拆除 +' + fmt(C.sellRefund(city, buildLevelOf(t))) + '</button>';
            if (canMortgageTile(pid, ti)) ops += '<button class="mini-btn" data-act="mortgage" data-ti="' + ti + '">抵押 +' + fmt(city.mortgage) + '</button>';
            if (t.mortgaged) ops += '<button class="mini-btn primary" data-act="redeem" data-ti="' + ti + '"' + (p.cash < city.redeem ? ' disabled' : '') + '>赎回 −' + fmt(city.redeem) + '</button>';
            html += '<div class="asset-row">' +
              '<span class="dot" style="background:' + city.groupColor + '"></span>' +
              '<div class="amain"><div class="aname">' + city.name + ' ' + pills + '</div>' +
              '<div class="lv">' + tileFeeSummary(city, t) + ' · 地价 ¥' + fmt(city.price) + '</div></div>' +
              '<div class="ops">' + ops + '</div></div>';
          });
          html += '</div>';
        }
        html += '<p class="m-note">抵押：只有无建筑空地可抵押（得地价 50%），抵押期间不收过路费、不能建造；赎回：抵押价 + 10% 利息；拆除建筑：回收已投入建造费的 50%（等级越高，累计投入与回收越多）。</p>';
        html += '</div><div class="m-actions"><button class="btn btn-primary" data-act="close">完成</button></div>';
        var card = openModalShell(html, { wide: true });
        var closes = card.querySelectorAll('[data-act="close"]');
        for (var i = 0; i < closes.length; i++) closes[i].addEventListener('click', function () { closeModal(); resolve(); });
        var actBtns = card.querySelectorAll('button[data-ti]');
        for (var j = 0; j < actBtns.length; j++) {
          actBtns[j].addEventListener('click', function (ev) {
            var btn = ev.currentTarget;
            doAssetAction(pid, btn.getAttribute('data-act'), Number(btn.getAttribute('data-ti')));
            if (state && !state.over) render();
          });
        }
      }
      render();
    });
  }

  /* ============================================================
     建造升级：旅馆 / 科研所 / 餐馆
     ============================================================ */
  function buildCostOf(city, t, btype) {
    if (!t || !t.build) return C.levelCost(city, 1);
    if (t.build === btype) {
      var lv = buildLevelOf(t);
      return lv >= C.buildMaxLevel ? 0 : C.levelCost(city, lv + 1);
    }
    return 0;
  }
  function buildInfo(pid, ti, btype) {
    var t = state.tiles[ti];
    var city = C.BOARD[ti].city;
    var p = state.players[pid];
    if (!C.buildings[btype]) return { ok: false, why: '未知建筑类型' };
    if (!t || t.owner !== pid) return { ok: false, why: '不是你的地产' };
    var allow = state.buildAllow;
    if (!allow || allow.pid !== pid || allow.ti !== ti || allow.used) return { ok: false, why: '只有停到自己地块时可建造，每次停留限 1 次' };
    if (p.blocked) return { ok: false, why: '本回合被禁止建造' };
    if (t.mortgaged) return { ok: false, why: '抵押中的地产不能建造' };
    if (t.punishMortgaged) return { ok: false, why: '罚押中的地产不能建造' };
    var curLv = buildLevelOf(t);
    if (t.build && t.build !== btype) return { ok: false, why: '已选定' + C.buildings[t.build].name + '，只能升级不能改建', otherType: true };
    if (t.build && curLv >= C.buildMaxLevel) return { ok: false, why: '已是 Lv.' + C.buildMaxLevel + ' 满级', maxed: true };
    var next = t.build ? curLv + 1 : 1;
    var cost = C.levelCost(city, next);
    if (p.cash < cost) return { ok: false, why: '现金不足（需 ¥' + fmt(cost) + '）', poor: true, cost: cost, nextLevel: next };
    return { ok: true, cost: cost, level: next, curLevel: curLv, isUpgrade: !!t.build };
  }
  function buildEffectText(city, btype, level) {
    var lv = C.clampLevel(level || 1);
    if (btype === 'hotel') return 'Lv.' + lv + ' 过路费 <b>¥' + fmt(C.tollFor(city, 'hotel', 0, lv)) + '</b>；他人停留先掷骰：总点数 &gt; 6 只付过路费，≤ 6 另停 1 回合。';
    if (btype === 'research') return 'Lv.' + lv + ' 过路费 <b>¥' + fmt(C.tollFor(city, 'research', 0, lv)) + '</b>；他人停留支付；自己每次停留可支付 ¥' + fmt(C.researchFee || 0) + ' 研发经费，随机抽 1 张道具卡。';
    return 'Lv.' + lv + ' 基础餐费 <b>¥' + fmt(C.tollFor(city, 'restaurant', 2, lv)) + '</b> × 骰子倍率：' + C.restTierSummary() + '。';
  }

  /* 单地块建造 / 升级弹窗：只允许操作本次停到的自有地块，且一次操作后自动关闭 */
  function openBuildModal(pid, ti) {
    return new Promise(function (resolve) {
      var p = state.players[pid];
      var t = state.tiles[ti];
      var city = C.BOARD[ti].city;
      if (!p || !t || t.owner !== pid) {
        toast('只能建造本次停到的自有地块', 'bad');
        resolve(null);
        return;
      }
      var curLv = buildLevelOf(t);
      var curDef = t.build ? C.buildings[t.build] : null;
      var html = '<div class="m-head"><div>' +
        '<span class="m-kicker">到达自己的地盘 · 可建造</span>' +
        '<h3 class="m-title">' + city.name + (curDef ? ' · ' + curDef.name + ' Lv.' + curLv : ' · 空地') + '</h3>' +
        '<p class="m-sub">' + esc(p.name) + ' · 现金 ¥' + fmt(p.cash) + ' · 本次停留仅可对「' + city.name + '」建造或升级 1 次</p></div>' +
        '<button class="m-close" data-act="close" aria-label="关闭">×</button></div><div class="m-body">';
      if (curDef) {
        var road = '';
        for (var st = 1; st <= C.buildMaxLevel; st++) {
          var cls = st < curLv ? 'done' : (st === curLv ? 'cur' : '');
          var lbl = st === curLv ? '当前 Lv.' + st : 'Lv.' + st;
          if (st > 1) road += '<i class="br-arrow">→</i>';
          road += '<div class="br-step ' + cls + '"><b>' + lbl + '</b><span>' + (st === 1 ? '建造' : '升级') + ' ¥' + fmt(C.levelCost(city, st)) + '</span></div>';
        }
        html += '<div class="build-road">' + road + '</div>';
      }
      html += '<div class="bld-list"><div class="bld-card">' +
        '<div class="bld-card-head"><span class="bc-dot" style="background:' + city.groupColor + '"></span>' +
        '<span class="bc-name">' + city.name + '</span>' +
        (curDef ? '<span class="state-pill b-' + curDef.id + '">' + curDef.name + ' Lv.' + curLv + '</span>' : '<span class="state-pill">空地</span>') +
        '<span class="bc-meta">Lv.1 / Lv.2 / Lv.3 费用 ¥' + fmt(C.levelCost(city, 1)) + ' / ¥' + fmt(C.levelCost(city, 2)) + ' / ¥' + fmt(C.levelCost(city, 3)) + '</span></div>' +
        '<div class="bld-opts">';
      C.buildingOrder.forEach(function (btype) {
        var bdef = C.buildings[btype];
        var info = buildInfo(pid, ti, btype);
        var isCur = t.build === btype;
        var other = !!t.build && !isCur;
        var cost = buildCostOf(city, t, btype);
        var costTxt;
        if (isCur && curLv >= C.buildMaxLevel) costTxt = '已满级 Lv.' + C.buildMaxLevel;
        else if (isCur) costTxt = '升级 Lv.' + (curLv + 1) + ' <em>¥' + fmt(cost) + '</em>';
        else if (other) costTxt = '已选定' + C.buildings[t.build].name;
        else costTxt = '建造 Lv.1 <em>¥' + fmt(cost) + '</em>';
        var stateTxt;
        if (isCur && curLv >= C.buildMaxLevel) stateTxt = '已满级';
        else if (isCur) stateTxt = info.ok ? ('点击升级到 Lv.' + (curLv + 1)) : info.why;
        else if (other) stateTxt = '不可改建';
        else stateTxt = info.ok ? ('点击建造' + bdef.name) : info.why;
        var showLv = isCur ? Math.min(curLv + 1, C.buildMaxLevel) : 1;
        var curClass = isCur ? ' current' : '';
        var maxClass = (isCur && curLv >= C.buildMaxLevel) ? ' maxed' : '';
        html += '<button type="button" class="bld-opt' + curClass + maxClass + '" style="--bc:' + bdef.color + ';--bsoft:' + bdef.soft + '"' +
          ' data-ti="' + ti + '" data-btype="' + btype + '"' + (info.ok ? '' : ' disabled') + ' title="' + esc(info.ok ? (other ? '已选定其他建筑，不能改建' : bdef.desc) : info.why) + '">' +
          '<span class="bo-top"><i class="bo-ico">' + bdef.short + '</i>' + bdef.name +
          (isCur ? '<span class="bo-lv">Lv.' + curLv + '</span>' : '') + '</span>' +
          '<span class="bo-cost">' + costTxt + '</span>' +
          '<span class="bo-desc">' + (other ? '每块地只能选定 1 种建筑，不能改建。' : buildEffectText(city, btype, showLv)) + '</span>' +
          '<span class="bo-state">' + stateTxt + '</span></button>';
      });
      html += '</div></div></div>';
      html += '<p class="m-note">本次停留只能建造 / 升级 1 次，操作后自动结束；只能操作当前停到的「' + city.name + '」，不能给其他自有地块建造。每块地选定建筑类型后只能一路升级到 Lv.' + C.buildMaxLevel + '（Lv.1 → Lv.2 → Lv.3），不能改建为其他建筑；拆除后空地可重新选择。</p>';
      html += '</div><div class="m-actions"><button class="btn btn-ghost" data-act="close">暂不建造</button></div>';
      var card = openModalShell(html, { wide: true, cls: 'modal-build' });
      var finished = false;
      function finish(val) {
        if (finished) return;
        finished = true;
        closeModal();
        resolve(val);
      }
      var closes = card.querySelectorAll('[data-act="close"]');
      for (var i = 0; i < closes.length; i++) closes[i].addEventListener('click', function () { finish(null); });
      var btns = card.querySelectorAll('button[data-btype]');
      for (var j = 0; j < btns.length; j++) {
        btns[j].addEventListener('click', function (ev) {
          if (finished) return;
          var btn = ev.currentTarget;
          var btype = btn.getAttribute('data-btype');
          var info = buildInfo(pid, ti, btype);
          if (!info.ok) { toast(info.why, 'info'); return; }
          var bdef = C.buildings[btype];
          var prevLv = curLv;
          t.build = btype;
          t.level = info.level;
          p.cash -= info.cost;
          if (state.buildAllow) state.buildAllow.used = true;
          if (window.AUDIO) AUDIO.sfx('buy');
          SC.updateTile(ti, t, state.players, true);
          renderPlayersPanel();
          flashCash(pid, -info.cost);
          saveState();
          finish({ built: true, btype: btype, level: info.level, prevLevel: prevLv, wasUpgrade: info.isUpgrade });
        });
      }
    });
  }

  /* 停到自己地块时的可建造提示（只允许操作这一块地，一次停留限 1 次） */
  async function promptOwnTileBuild(pid, ti) {
    if (!state || state.over) return false;
    var p = state.players[pid];
    var t = state.tiles[ti];
    var city = C.BOARD[ti].city;
    if (!p || !t || t.owner !== pid) return false;
    if (p.blocked || t.mortgaged || t.punishMortgaged) return false;
    var lv = buildLevelOf(t);
    if (t.build && lv >= C.buildMaxLevel) return false;
    var bdef = t.build ? C.buildings[t.build] : null;
    var next = t.build ? lv + 1 : 1;
    var cost = C.levelCost(city, next);
    var afford = p.cash >= cost;
    var tipTitle = bdef ? (bdef.name + ' Lv.' + lv + ' → Lv.' + next) : '空地 → 选择 1 种建筑 Lv.1';
    var body = '<div class="own-build-tip" style="--obc:' + (bdef ? bdef.color : '#2f8f83') + '">' +
      '<div class="obt-ico">' + (bdef ? bdef.short : '建') + '</div>' +
      '<div class="obt-main"><b>' + tipTitle + '</b><span>' + (bdef ? '升级费' : '建造费') + ' <em>¥' + fmt(cost) + '</em> · 本次停留限 1 次</span></div>' +
      '<div class="obt-cash">现金 ¥' + fmt(p.cash) + '</div></div>' +
      '<p class="m-note">' + (bdef ? ('升级后的效果：' + buildEffectText(city, t.build, next)) : '当前是空地：可建造 旅馆 / 科研所 / 餐馆（三选一，均为 Lv.1）。') + '</p>' +
      '<p class="m-note">只能建造 / 升级当前停到的「' + city.name + '」；每次停留只能操作 1 次，不能建造其他自有地块。' + (afford ? '' : ' <b class="tone-bad">当前现金不足，无法建造。</b>') + '</p>';
    var res = await showModal({
      kicker: '到达自己的地盘 · 可以建造',
      title: city.name + (bdef ? ' · ' + bdef.name + ' Lv.' + lv : ' · 空地'),
      sub: '本次停留可建造 / 升级 1 次',
      body: body,
      closeValue: 'skip',
      buttons: [
        { label: afford ? (bdef ? ('去升级 · ¥' + fmt(cost)) : '去建造') : ('现金不足 · 需 ¥' + fmt(cost)), value: 'build', cls: 'btn-primary grow', disabled: !afford },
        { label: '暂不建造', value: 'skip', cls: 'btn-ghost grow' }
      ]
    });
    if (!state || state.over || res !== 'build') return false;
    state.buildAllow = { pid: pid, ti: ti, used: false };
    var out = await openBuildModal(pid, ti);
    if (state) state.buildAllow = null;
    if (!state || state.over) return false;
    if (out && out.built) {
      var bname = C.buildings[out.btype].name;
      var text = out.wasUpgrade
        ? (p.name + ' 把 ' + city.name + ' 的 ' + bname + ' 升到了 Lv.' + out.level + '！')
        : (p.name + ' 在 ' + city.name + ' 建起了 ' + bname + ' Lv.1！');
      await toast(text, 'good');
      return true;
    }
    return false;
  }

  /* ============================================================
     玩家交易
     ============================================================ */
  function openTradeModal(pid) {
    return new Promise(function (resolve) {
      var p = state.players[pid];
      if (p.blocked) {
        showModal({
          title: '本回合禁止交易',
          body: '<p>' + esc(p.name) + ' 本回合放弃了惩罚，按规则本回合禁止买地、建造、交易。</p>',
          buttons: [{ label: '知道了', value: 'ok', cls: 'btn-primary' }]
        }).then(function () { resolve(); });
        return;
      }
      var others = state.players.filter(function (x) { return !x.bankrupt && x.id !== pid; });
      if (!others.length) { resolve(); return; }
      if (others.length === 1) { tradeBuilder(pid, others[0].id, resolve); return; }
      showModal({
        title: '和谁交易？',
        sub: '选择一位对手，双方自由组合「现金 + 地产」，对方接受即生效。',
        body: '',
        buttons: others.map(function (o) { return { label: esc(o.name), value: 'p' + o.id, cls: 'btn-ghost grow' }; })
          .concat([{ label: '取消', value: 'cancel', cls: 'btn-ghost' }])
      }).then(function (v) {
        if (v === 'cancel' || v == null) { resolve(); return; }
        var oid = Number(String(v).slice(1));
        tradeBuilder(pid, oid, resolve);
      });
    });
  }
  function tradeBuilder(pid, oid, done) {
    var me = state.players[pid], other = state.players[oid];
    var meSel = {}, otherSel = {};
    var myProps = [], otherProps = [];
    state.tiles.forEach(function (t, ti) {
      if (t && t.owner === pid) myProps.push(ti);
      else if (t && t.owner === oid) otherProps.push(ti);
    });
    var cmd = getColor(me), cod = getColor(other);

    function chipsHtml(list, who) {
      if (!list.length) return '<span class="chip-empty">没有地产</span>';
      var h = '';
      list.forEach(function (ti) {
        var city = C.BOARD[ti].city;
        var t = state.tiles[ti];
        var em = t.mortgaged ? '抵' : (t.punishMortgaged ? '罚押' : (t.build ? C.buildings[t.build].name : ''));
        h += '<button type="button" class="prop-chip" data-who="' + who + '" data-ti="' + ti + '"><i class="cdot" style="background:' + city.groupColor + '"></i>' + city.name + (em ? '<span class="em">' + em + '</span>' : '') + '</button>';
      });
      return h;
    }
    var html = '<div class="m-head"><div><h3 class="m-title">发起交易</h3>' +
      '<p class="m-sub">' + esc(me.name) + ' ⇄ ' + esc(other.name) + ' · 双方各选要拿出的现金与地产，对方确认后生效</p></div>' +
      '<button class="m-close" data-act="cancel" aria-label="关闭">×</button></div><div class="m-body">' +
      '<div class="trade-cols">' +
        '<div class="trade-col"><div class="trade-col-head"><i style="background:' + cmd.hex + '"></i>' + esc(me.name) + '<span class="role">你给出</span></div>' +
          '<div class="trade-sub">现金（最多 ¥' + fmt(me.cash) + '）</div>' +
          '<input class="cash-input" id="trade-cash-me" type="number" min="0" max="' + me.cash + '" step="50" value="0">' +
          '<div class="trade-sub">地产（' + myProps.length + ' 块）</div><div class="chip-list" id="trade-list-me">' + chipsHtml(myProps, 'me') + '</div></div>' +
        '<div class="trade-col"><div class="trade-col-head"><i style="background:' + cod.hex + '"></i>' + esc(other.name) + '<span class="role">对方给出</span></div>' +
          '<div class="trade-sub">现金（最多 ¥' + fmt(other.cash) + '）</div>' +
          '<input class="cash-input" id="trade-cash-them" type="number" min="0" max="' + other.cash + '" step="50" value="0">' +
          '<div class="trade-sub">地产（' + otherProps.length + ' 块）</div><div class="chip-list" id="trade-list-them">' + chipsHtml(otherProps, 'them') + '</div></div>' +
      '</div>' +
      '<p class="m-note">点击地产卡片可选中 / 取消（选中的会变深色）。对方确认前交易不会生效。</p>' +
      '<div class="num-err" id="trade-err"></div>' +
      '</div><div class="m-actions"><button class="btn btn-ghost" data-act="cancel">取消</button><button class="btn btn-primary grow" data-act="submit">发起交易</button></div>';
    var card = openModalShell(html, { wide: true });
    var errEl = card.querySelector('#trade-err');
    card.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      if (act === 'cancel') { closeModal(); done(); return; }
      if (act === 'submit') {
        var myCash = parseInt(card.querySelector('#trade-cash-me').value, 10);
        var theirCash = parseInt(card.querySelector('#trade-cash-them').value, 10);
        if (!isFinite(myCash) || myCash < 0) { errEl.textContent = '你的现金出价请填 0 或正整数'; return; }
        if (!isFinite(theirCash) || theirCash < 0) { errEl.textContent = '对方的现金出价请填 0 或正整数'; return; }
        if (myCash > me.cash) { errEl.textContent = '你的现金不足（最多 ¥' + fmt(me.cash) + '）'; return; }
        if (theirCash > other.cash) { errEl.textContent = esc(other.name) + ' 的现金不足（最多 ¥' + fmt(other.cash) + '）'; return; }
        var myTiles = Object.keys(meSel).map(Number);
        var theirTiles = Object.keys(otherSel).map(Number);
        if (!myCash && !theirCash && !myTiles.length && !theirTiles.length) { errEl.textContent = '至少选择一项现金或地产再发起交易'; return; }
        var offer = { myCash: myCash, theirCash: theirCash, myTiles: myTiles, theirTiles: theirTiles };
        closeModal();
        confirmTrade(pid, oid, offer, done);
        return;
      }
      var ti = btn.getAttribute('data-ti');
      if (ti != null && btn.classList.contains('prop-chip')) {
        var who = btn.getAttribute('data-who');
        var sel = who === 'me' ? meSel : otherSel;
        var k = Number(ti);
        if (sel[k]) { delete sel[k]; btn.classList.remove('sel'); }
        else { sel[k] = true; btn.classList.add('sel'); }
        errEl.textContent = '';
      }
    });
  }
  function confirmTrade(pid, oid, offer, done) {
    var me = state.players[pid], other = state.players[oid];
    function sideHtml(p, cdef, cash, tiles, role) {
      var names = tiles.map(function (ti) { return C.BOARD[ti].city.name; });
      return '<div class="side"><div><i style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + cdef.hex + ';margin-right:6px"></i><b>' + esc(p.name) + '</b> ' + role + '：</div>' +
        '<div>现金 <b>¥' + fmt(cash) + '</b>' + (names.length ? ' · 地产 <b>' + names.join('、') + '</b>' : ' · 不给地产') + '</div></div>';
    }
    var body = '<div class="trade-summary">' +
      sideHtml(me, getColor(me), offer.myCash, offer.myTiles, '拿出') +
      '<div class="trade-vs">交易</div>' +
      sideHtml(other, getColor(other), offer.theirCash, offer.theirTiles, '拿出') +
      '<p class="m-note">请把电脑交给 ' + esc(other.name) + ' 确认。接受后现金与地产立刻互换，交易不可撤销。</p></div>';
    showModal({
      kicker: '交易确认',
      title: other.name + '，接受这笔交易吗？',
      body: body,
      buttons: [{ label: '拒绝', value: 'no', cls: 'btn-ghost grow' }, { label: '接受交易', value: 'yes', cls: 'btn-primary grow' }]
    }).then(function (v) {
      if (v !== 'yes') { toast(other.name + ' 拒绝了交易', 'info'); done(); return; }
      me.cash = me.cash - offer.myCash + offer.theirCash;
      other.cash = other.cash - offer.theirCash + offer.myCash;
      offer.myTiles.forEach(function (ti) { state.tiles[ti].owner = oid; SC.updateTile(ti, state.tiles[ti], state.players, false); });
      offer.theirTiles.forEach(function (ti) { state.tiles[ti].owner = pid; SC.updateTile(ti, state.tiles[ti], state.players, false); });
      if (window.AUDIO) AUDIO.sfx('buy');
      renderPlayersPanel();
      flashCash(pid, offer.theirCash - offer.myCash);
      flashCash(oid, offer.myCash - offer.theirCash);
      toast('交易达成！' + me.name + ' 与 ' + other.name + ' 完成了交换', 'good');
      saveState();
      done();
    });
  }

  /* ============================================================
     拍卖（轮流加价）
     ============================================================ */
  function rentTableHtml(city) {
    var h = '<div class="rent-grid bld-grid">';
    h += '<div class="rent-cell cur">空地过路费<b>¥' + fmt(city.tolls.base) + '</b></div>';
    h += '<div class="rent-cell"><span class="bld-dot" style="background:' + C.buildings.hotel.color + '"></span>旅馆<b>¥' + fmt(city.tolls.hotel) + ' 起 + 骰</b><span class="rc-sub">' + C.levelMultSummary() + '</span></div>';
    h += '<div class="rent-cell"><span class="bld-dot" style="background:' + C.buildings.research.color + '"></span>科研所<b>¥' + fmt(city.tolls.research) + ' 起</b><span class="rc-sub">' + C.levelMultSummary() + '</span></div>';
    h += '<div class="rent-cell"><span class="bld-dot" style="background:' + C.buildings.restaurant.color + '"></span>餐馆<b>¥' + fmt(city.tolls.restaurantBase) + ' 起 × 倍率</b><span class="rc-sub">' + C.levelMultSummary() + '；骰子 ' + C.restTierSummary() + '</span></div>';
    h += '</div>';
    return h;
  }

  async function runAuction(tileIdx, declinerIdx) {
    if (ONLINE && ONLINE.isHost && ONLINE.isHost()) modalActorSlot = null;
    try {
      await runAuctionFlow(tileIdx, declinerIdx);
    } finally {
      modalActorSlot = null;
      if (ONLINE && ONLINE.isHost && ONLINE.isHost()) scheduleModalMirror();
    }
  }

  async function runAuctionFlow(tileIdx, declinerIdx) {
    var city = C.BOARD[tileIdx].city;
    var base = Math.round(city.price * C.auctionBaseRate / 10) * 10;
    var order = [];
    for (var k = 1; k <= state.players.length; k++) {
      var j = (declinerIdx + k) % state.players.length;
      if (!state.players[j].bankrupt) order.push(j);
    }
    if (!order.length) return;
    await showModal({
      kicker: '公开拍卖',
      title: city.name + ' 开拍！',
      sub: city.groupName + ' · 底价 ¥' + fmt(base) + '（地价的 50%）',
      body: '<div class="city-head"><span class="group-tag" style="background:' + city.groupColor + '">' + city.groupName + '</span>' +
        '<span class="lv">所有未破产玩家轮流加价，都放弃后出价最高者得</span></div>' + rentTableHtml(city, 0) +
        '<p class="m-note">底价 ¥' + fmt(base) + '，每次可加 ¥100 / ¥500 或自定义金额；出过价但最终没买到（竞价落败）的玩家，各触发 1 次小惩罚。</p>',
      buttons: [{ label: '开始竞价', value: 'go', cls: 'btn-primary grow' }]
    });
    var queue = order.slice();
    var turnPos = 0;
    var leader = null;
    var bid = 0;
    var bidCount = {};
    var guard = 0;
    while (queue.length > 1 && guard < 300) {
      guard++;
      if (state.over) return;
      var pos = turnPos % queue.length;
      var bidder = queue[pos];
      var bp = state.players[bidder];
      if (bp.blocked || bp.cash < base) {
        queue.splice(pos, 1);
        toast(bp.name + (bp.blocked ? ' 本回合被禁止买地，自动放弃竞拍' : ' 现金不足底价，自动放弃竞拍'), 'info');
        continue;
      }
      var chips = '';
      order.forEach(function (pid) {
        var pp = state.players[pid];
        var cd = getColor(pp);
        var cls = 'bid-chip', st = '观望';
        if (pid === leader) { cls += ' lead'; st = '最高'; }
        else if (queue.indexOf(pid) >= 0) { st = bidCount[pid] ? '已出价' : '观望'; if (bidCount[pid]) cls += ' bid'; }
        else { cls += ' out'; st = '放弃'; }
        chips += '<span class="' + cls + '"><i style="background:' + cd.hex + '"></i>' + esc(pp.name) + ' · ' + st + '</span>';
      });
      var headHtml = '<div class="auction-box">' +
        '<div class="city-head" style="justify-content:center"><span class="group-tag" style="background:' + city.groupColor + '">' + city.groupName + '</span><span class="city-name-big">' + city.name + '</span></div>' +
        '<div class="auction-label">' + (leader != null ? '当前最高价' : '拍卖底价') + '</div>' +
        '<div class="auction-price">¥' + fmt(leader != null ? bid : base) + '</div>' +
        '<div class="auction-leader">' + (leader != null ? '最高出价：' + esc(state.players[leader].name) : '还没有人出价，出底价即可拿下') + '</div>' +
        '<div class="bid-chips">' + chips + '</div></div>';
      var btns = [];
      if (leader == null) {
        btns.push({ label: '出底价 ¥' + fmt(base), value: 'base', cls: 'btn-primary grow' });
        btns.push({ label: '自定义出价', value: 'custom', cls: 'btn-ghost grow' });
      } else {
        btns.push({ label: '+' + 100 + ' → ¥' + fmt(bid + 100), value: 'inc100', cls: 'btn-primary grow', disabled: bp.cash < bid + 100 });
        btns.push({ label: '+' + 500 + ' → ¥' + fmt(bid + 500), value: 'inc500', cls: 'btn-ghost grow', disabled: bp.cash < bid + 500 });
        btns.push({ label: '自定义', value: 'custom', cls: 'btn-ghost', disabled: bp.cash < bid + 10 });
      }
      if (liquidationValue(bidder) > 0) btns.push({ label: '筹钱', value: 'manage', cls: 'btn-ghost' });
      btns.push({ label: '放弃', value: 'pass', cls: 'btn-ghost' });
      modalActorSlot = bidder;
      var res = await showModal({
        kicker: '公开拍卖 · 轮流加价',
        title: '轮到 ' + bp.name + ' 出价',
        sub: esc(bp.name) + ' · 现金 ¥' + fmt(bp.cash),
        body: headHtml,
        buttons: btns
      });
      if (state.over) return;
      if (res === 'manage') { await openAssetModal(bidder, { title: '筹钱：拆建筑 / 抵押' }); continue; }
      if (res === 'pass') { queue.splice(pos, 1); continue; }
      var newVal = 0, okBid = false;
      if (res === 'base') { newVal = base; okBid = true; }
      else if (res === 'inc100') { newVal = bid + 100; okBid = true; }
      else if (res === 'inc500') { newVal = bid + 500; okBid = true; }
      else if (res === 'custom') {
        var minV = leader == null ? base : bid + 10;
        var maxV = bp.cash;
        if (minV > maxV) { toast('现金不足，无法自定义加价', 'bad'); continue; }
        var v = await promptNumber({
          title: '自定义出价',
          label: bp.name + ' 的出价（整数，¥' + fmt(minV) + ' ~ ¥' + fmt(maxV) + '）',
          min: minV, max: maxV, value: minV, step: 10,
          note: leader != null ? ('必须高于当前最高价 ¥' + fmt(bid) + '，也可以直接点「+100 / +500」快捷加价。') : '不低于底价即可。'
        });
        if (v == null) continue;
        newVal = v;
        okBid = true;
      }
      if (!okBid) continue;
      if (newVal > bp.cash) { toast('现金不足，无法出价', 'bad'); continue; }
      bid = newVal;
      leader = bidder;
      bidCount[bidder] = 1;
      turnPos++;
      if (window.AUDIO) AUDIO.sfx('buy');
    }
    if (state.over) return;
    if (!queue.length) { toast('无人出价，' + city.name + ' 流拍', 'info'); return; }
    if (leader == null) {
      var lastId = queue[0];
      var lp = state.players[lastId];
      if (!lp.blocked && lp.cash >= base) {
        modalActorSlot = lastId;
        var take = await showModal({
          kicker: '公开拍卖',
          title: '只剩你一个人了',
          sub: esc(lp.name) + ' · 现金 ¥' + fmt(lp.cash),
          body: '<p>' + esc(city.name) + ' 还没有人出价。要以底价 <b>¥' + fmt(base) + '</b> 拿下吗？</p>',
          buttons: [{ label: '放弃 · 流拍', value: 'no', cls: 'btn-ghost grow' }, { label: '以底价 ¥' + fmt(base) + ' 成交', value: 'yes', cls: 'btn-primary grow' }]
        });
        if (take === 'yes') { leader = lastId; bid = base; bidCount[lastId] = 1; }
      }
      if (leader == null) { toast('无人出价，' + city.name + ' 流拍', 'info'); return; }
    }
    modalActorSlot = null;
    var winner = state.players[leader];
    if (winner.cash < bid) bid = winner.cash;
    winner.cash -= bid;
    state.tiles[tileIdx].owner = leader;
    state.tiles[tileIdx].build = null;
    state.tiles[tileIdx].level = 0;
    state.tiles[tileIdx].mortgaged = false;
    state.tiles[tileIdx].punishMortgaged = 0;
    if (window.AUDIO) AUDIO.sfx('buy');
    SC.updateTile(tileIdx, state.tiles[tileIdx], state.players, true);
    renderPlayersPanel();
    flashCash(leader, -bid);
    await toast(winner.name + ' 以 ¥' + fmt(bid) + ' 拍下了 ' + city.name + '！', 'good');
    var losers = order.filter(function (pid) { return pid !== leader && bidCount[pid]; });
    if (punishEnabled()) {
      for (var li = 0; li < losers.length; li++) {
        if (state.over) return;
        modalActorSlot = losers[li];
        await triggerPunishment(losers[li], 'small', { reason: '拍卖竞价落败（' + city.name + '）' });
        modalActorSlot = null;
      }
    }
  }

  /* ============================================================
     移动 / 入狱 / 卡牌 / 落点
     ============================================================ */
  async function moveForward(idx, steps) {
    var p = state.players[idx];
    var path = [];
    var cur = p.pos;
    for (var i = 0; i < steps; i++) { cur = (cur + 1) % C.BOARD.length; path.push(cur); }
    if (!path.length) return;
    if (ONLINE && ONLINE.isHost && ONLINE.isHost()) ONLINE.broadcastPath(idx, path);
    await SC.animateTokenPath(idx, path);
    p.pos = path[path.length - 1];
    if (path.indexOf(0) >= 0) {
      p.cash += C.passGoSalary;
      if (window.AUDIO) AUDIO.sfx('buy');
      renderPlayersPanel();
      flashCash(idx, C.passGoSalary);
      SC.layoutTokens(state.players, true);
      await toast(p.name + ' 经过起点，领取 ' + fmt(C.passGoSalary) + ' 元工资', 'good');
    }
    SC.layoutTokens(state.players, true);
    renderPlayersPanel();
  }
  async function moveBackward(idx, steps) {
    var p = state.players[idx];
    var path = [];
    var cur = p.pos;
    for (var i = 0; i < steps; i++) { cur = (cur - 1 + C.BOARD.length) % C.BOARD.length; path.push(cur); }
    if (!path.length) return;
    if (ONLINE && ONLINE.isHost && ONLINE.isHost()) ONLINE.broadcastPath(idx, path);
    await SC.animateTokenPath(idx, path);
    p.pos = path[path.length - 1];
    SC.layoutTokens(state.players, true);
    renderPlayersPanel();
  }
  async function moveToTile(idx, target, backward) {
    var p = state.players[idx];
    var path = [];
    var cur = p.pos, guard = 0;
    var n = C.BOARD.length;
    while (cur !== target && guard < 48) {
      cur = backward ? (cur - 1 + n) % n : (cur + 1) % n;
      path.push(cur);
      guard++;
    }
    if (path.length) {
      if (ONLINE && ONLINE.isHost && ONLINE.isHost()) ONLINE.broadcastPath(idx, path);
      await SC.animateTokenPath(idx, path);
    }
    p.pos = target;
    return path.indexOf(0) >= 0;
  }
  /* ---------- 菜狗医院：救护车接人 + 支付救护车费 + 暂停一回合 ---------- */
  async function playAmbulanceVisual(idx, fromPos, reason) {
    if (ONLINE && ONLINE.isHost && ONLINE.isHost() && ONLINE.broadcastAmbulance) {
      ONLINE.broadcastAmbulance(idx, fromPos, HOSPITAL_IDX, reason || '');
    }
    if (window.AUDIO) AUDIO.sfx('ambulance');
    try { await SC.animateAmbulance(idx, fromPos); } catch (e) { await sleep(700); }
  }
  async function injurePlayer(idx, reason, opts) {
    opts = opts || {};
    if (!state || state.over) return;
    var p = state.players[idx];
    if (!p || p.bankrupt) return;
    var fromPos = typeof opts.fromPos === 'number' ? opts.fromPos : p.pos;
    var waived = false;
    if (itemCount(idx, 'medical') > 0) {
      consumeItem(idx, 'medical');
      waived = true;
    }
    await playAmbulanceVisual(idx, fromPos, reason);
    if (!state || state.over || p.bankrupt) return;
    // 救护车把受伤玩家接回「菜狗」医院
    p.pos = HOSPITAL_IDX;
    p.inJail = false; p.jailTurns = 0;
    p.restTurns = (p.restTurns || 0) + 1;
    p.restReason = 'hospital';
    if (ONLINE && ONLINE.isHost && ONLINE.isHost() && ONLINE.broadcastPath) ONLINE.broadcastPath(idx, [HOSPITAL_IDX]);
    SC.layoutTokens(state.players, true);
    renderPlayersPanel();
    var fee = waived ? 0 : C.hospitalCost;
    if (fee > 0) {
      var payRes = await payTo(idx, fee, null, { kind: 'hospital', label: '菜狗医院救护车费', silent: true, fortuneSilent: true });
      if (!p.bankrupt && state && !state.over) {
        if (payRes === 'fortune') {
          await toast((reason ? (p.name + ' ' + reason + '，') : (p.name + ' 受伤，')) +
            '救护车送往「菜狗」医院：财运卡自动生效，原本 ¥' + fmt(fee) + ' 救护车费改为等额收入，但仍需暂停一回合', 'good');
        } else {
          await toast((reason ? (p.name + ' ' + reason + '，') : (p.name + ' 受伤，')) +
            '救护车送往「菜狗」医院：支付 ¥' + fmt(fee) + ' 救护车费，并暂停一回合', 'bad');
        }
      }
    } else {
      if (window.AUDIO) AUDIO.sfx('item');
      if (state && !state.over) {
        await toast((reason ? (p.name + ' ' + reason + '，') : (p.name + ' 受伤，')) +
          '自动使用医保卡：免除 ¥' + fmt(C.hospitalCost) + ' 救护车费，但仍需在医院暂停一回合', 'bad');
      }
    }
    renderPlayersPanel();
    saveState();
  }

  /* ---------- 道具商店：每次到访随机展示 4 种（不含上回买过的卡），每次最多买 1 张 ---------- */
  function openShopModal(idx) {
    return new Promise(function (resolve) {
      var p0 = state.players[idx];
      if (!p0 || p0.bankrupt) { resolve(); return; }
      // 同一玩家上一次买过的道具卡本次不再出售
      var lastId = (typeof p0.lastShopCard === 'string' && C.itemById(p0.lastShopCard)) ? p0.lastShopCard : null;
      var lastDef = lastId ? C.itemById(lastId) : null;
      var pool = C.itemCards.filter(function (ic) { return ic.id !== lastId; });
      for (var i = pool.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
      }
      var offers = pool.slice(0, 4);
      var boughtId = null;   // 本次到访最多购买 1 张
      function render() {
        if (!state || state.over) { closeModal(); resolve(); return; }
        var p = state.players[idx];
        if (!p || p.bankrupt) { closeModal(); resolve(); return; }
        var sub = esc(p.name) + ' · 现金 ¥' + fmt(p.cash) + ' · 每次到访限购 1 张' +
          (lastDef ? ' · 上回买过的「' + esc(lastDef.name) + '」本次不售卖' : '');
        var html = '<div class="m-head"><div>' +
          '<span class="m-kicker">道具商店</span>' +
          '<h3 class="m-title">挑一件趁手的道具</h3>' +
          '<p class="m-sub">' + sub + '</p>' +
          '</div><button class="m-close" data-act="shop-close" aria-label="关闭">×</button></div>' +
          '<div class="m-body"><div class="shop-grid">';
        offers.forEach(function (ic) {
          var isBought = boughtId === ic.id;
          var limitHit = !!boughtId && !isBought;
          var afford = p.cash >= ic.price;
          html += '<div class="shop-card' + (isBought ? ' bought' : (limitHit ? ' limited' : '')) + '">' +
            '<span class="item-ico" style="background:' + ic.color + '">' + ic.short + '</span>' +
            '<div class="item-main"><div class="item-name">' + esc(ic.name) + '</div><div class="item-desc">' + esc(ic.desc) + '</div></div>' +
            '<div class="shop-buy">' + (isBought
              ? '<span class="shop-sold">已购买</span>'
              : (limitHit
                ? '<span class="shop-sold">本次已购 1 张</span>'
                : '<button class="mini-btn primary" data-act="shop-buy" data-shop-item="' + ic.id + '"' + (afford ? '' : ' disabled') + '>¥' + fmt(ic.price) + (afford ? ' 购买' : ' 现金不足') + '</button>')) +
            '</div></div>';
        });
        html += '</div><p class="m-note">每次到访最多购买 1 张道具卡，买下后本次其余卡片不可再买；你上回买过的卡本次不会出现在货架上。道具会保存在背包里；炸弹卡、遥控骰等需要在掷骰前的准备阶段使用；财运卡、医保卡持有后会自动触发。停在自己的科研所可支付研发经费随机产出道具卡。</p></div>' +
          '<div class="m-actions"><button class="btn btn-primary" data-act="shop-close">离开商店</button></div>';
        var card = openModalShell(html, { cls: 'modal-shop' });
        if (!card) { resolve(); return; }
        var closes = card.querySelectorAll('[data-act="shop-close"]');
        for (var c = 0; c < closes.length; c++) {
          closes[c].addEventListener('click', function () { closeModal(); resolve(); });
        }
        var buys = card.querySelectorAll('[data-act="shop-buy"]');
        for (var k = 0; k < buys.length; k++) {
          buys[k].addEventListener('click', function (ev) {
            if (isOnlineNonOperator() && !hostReplayAction) return;
            if (boughtId) return; // 本次到访已经买过 1 张
            var id = ev.currentTarget.getAttribute('data-shop-item');
            var def = C.itemById(id);
            if (!def || id === lastId) return;
            p = state.players[idx];
            if (!p || p.bankrupt) return;
            if (p.cash < def.price) { toast('现金不足，买不起「' + def.name + '」', 'bad'); return; }
            p.cash -= def.price;
            addItem(idx, def.id, 1);
            boughtId = id;
            p.lastShopCard = def.id;
            if (window.AUDIO) AUDIO.sfx('buy');
            renderPlayersPanel();
            flashCash(idx, -def.price);
            saveState();
            render();
          });
        }
      }
      render();
    });
  }

  /* 进入监狱时立刻让玩家二选一：上交保释金（或使用保释卡）立即出狱 / 被拘留一回合（下回合暂停、再下回合自动出狱） */
  async function promptJailEntry(idx, reason) {
    var p = state.players[idx];
    if (!p || p.bankrupt) return;
    var canPay = p.cash >= C.bailCost || itemCount(idx, 'cash') > 0;
    var bailN = itemCount(idx, 'bail');
    var btns = [
      { label: canPay ? ('上交保释金 · ¥' + fmt(C.bailCost)) : ('保释金 ¥' + fmt(C.bailCost) + '（现金不足）'), value: 'bail', cls: canPay ? 'btn-primary grow' : 'btn-ghost grow', disabled: !canPay },
      { label: '被拘留一回合', value: 'detain', cls: canPay ? 'btn-ghost grow' : 'btn-primary grow' }
    ];
    if (bailN > 0) btns.push({ label: '使用保释卡 · 直接出狱（剩 ' + bailN + ' 张）', value: 'card', cls: 'btn-ghost grow' });
    var res = await showModal({
      kicker: '监狱 · 入狱选择',
      title: '进入监狱 · ' + p.name,
      sub: reason ? ('原因：' + reason) : '选择上交保释金，或被拘留一回合',
      body: '<div class="jail-rules">' +
        '<div>① <b>上交保释金 ' + fmt(C.bailCost) + ' 元</b>：立即出狱，下一回合正常掷骰子。</div>' +
        '<div>② <b>被拘留一回合</b>：本回合结束后，下一回合暂停一次；再下一回合自动出狱恢复行动。</div>' +
        (bailN > 0 ? '<div>③ <b>使用保释卡</b>：消耗 1 张保释卡直接出狱，不花现金（当前持有 ' + bailN + ' 张）。</div>' : '') +
        '</div>' +
        (canPay ? '' : '<p class="m-note">当前现金 ¥' + fmt(p.cash) + '，不足 ' + fmt(C.bailCost) + ' 元保释金，只能选择被拘留一回合' + (bailN > 0 ? '或使用保释卡' : '') + '。</p>') +
        (itemCount(idx, 'cash') > 0 ? '<p class="m-note tone-good">持有财运卡：选择「上交保释金」时，本次 ' + fmt(C.bailCost) + ' 元保释金将自动改为等额收入（+' + fmt(C.bailCost) + ' 元），并立即出狱。</p>' : ''),
      buttons: btns
    });
    if (!state || state.over) return;
    if (res === 'card' && bailN > 0) {
      consumeItem(idx, 'bail');
      if (window.AUDIO) AUDIO.sfx('item');
      p.inJail = false; p.jailTurns = 0;
      SC.layoutTokens(state.players, true);
      renderPlayersPanel();
      await toast(p.name + ' 使用保释卡，直接出狱，下一回合正常行动！', 'good');
    } else if (res === 'bail' && canPay) {
      var bailFortune = consumeFortuneConvert(idx, C.bailCost);
      if (bailFortune > 0) {
        if (window.AUDIO) AUDIO.sfx('item');
        p.inJail = false; p.jailTurns = 0;
        SC.layoutTokens(state.players, true);
        renderPlayersPanel();
        await toast(p.name + ' 的财运卡自动生效：原本上交 ¥' + fmt(C.bailCost) + ' 保释金改为获得 ¥' + fmt(bailFortune) + '，立即出狱！', 'good');
      } else {
        p.cash -= C.bailCost;
        if (window.AUDIO) AUDIO.sfx('rent');
        p.inJail = false; p.jailTurns = 0;
        SC.layoutTokens(state.players, true);
        renderPlayersPanel();
        flashCash(idx, -C.bailCost);
        await toast(p.name + ' 上交 ' + fmt(C.bailCost) + ' 元保释金，立即出狱，下一回合正常行动！', 'good');
      }
    } else {
      p.inJail = true; p.jailTurns = 1;
      renderPlayersPanel();
      if (window.AUDIO) AUDIO.sfx('step');
      await toast(p.name + ' 选择被拘留一回合，下一回合暂停行动', 'info');
    }
  }
  async function sendToJail(idx, reason) {
    var p = state.players[idx];
    if (!p || p.bankrupt) return;
    p.pos = JAIL_IDX;
    p.inJail = true;
    p.jailTurns = 0;
    if (ONLINE && ONLINE.isHost && ONLINE.isHost()) ONLINE.broadcastPath(idx, [JAIL_IDX]);
    await SC.animateTokenPath(idx, [JAIL_IDX]);
    SC.layoutTokens(state.players, true);
    if (window.AUDIO) AUDIO.sfx('jail');
    renderPlayersPanel();
    await promptJailEntry(idx, reason);
  }

  /* 抽卡弹窗：卡背升起后等待玩家按下「翻开」按钮 → 3D 翻牌 → 光芒 / 星屑 / 扫光 → 结果按钮浮出 */
  function showCardDrawModal(kind, p, card, context) {
    return new Promise(function (resolve) {
      var isChance = kind === 'chance';
      var isItem = kind === 'item';
      var ctx = context || {};
      var isResearch = isItem && ctx.research === true;
      var itemFrom = isItem ? (ctx.fromKind || '') : '';
      var label = isItem ? '道具卡' : (isChance ? '机会卡' : '命运卡');
      var mark = isItem ? '道 具' : (isChance ? '机 会' : '命 运');
      var en = isItem ? 'ITEM' : (isChance ? 'CHANCE' : 'FATE');
      var kicker, title, sub;
      if (isItem) {
        if (isResearch) {
          var rFee = Math.max(0, Number(ctx.feePaid) || 0);
          kicker = '科研所 · 研发成功';
          title = '研发出一张道具卡';
          sub = esc(p.name) + ' 停在自己的科研所' +
            (rFee > 0 ? (ctx.feeFortune ? '（财运卡生效：研发经费 ¥' + fmt(rFee) + ' 改为等额收入）' : '（已支付研发经费 ¥' + fmt(rFee) + '）') : '') +
            ' · 获得 1 张道具卡 · 按下按钮后才翻开';
        } else {
          var fromChance = itemFrom === 'chance';
          var fromFate = itemFrom === 'fate';
          kicker = fromChance ? '机会卡 · 获得道具卡' : (fromFate ? '命运卡 · 获得道具卡' : '卡牌效果 · 获得道具卡');
          title = '获得一张道具卡';
          sub = esc(p.name) + ' 从' + (fromChance ? '机会卡' : (fromFate ? '命运卡' : '卡牌')) + '获得 1 张道具卡 · 按下按钮后才翻开';
        }
      } else {
        kicker = isChance ? '机会格' : '命运格';
        title = '抽到一张' + label;
        sub = esc(p.name) + ' 抽卡 · 按下按钮后才翻开';
      }
      var frontHtml = isItem
        ? '<span class="df-tag">' + label + '</span>' +
          '<span class="df-ico" style="background:' + (card.color || '#2fb4a6') + '">' + esc(card.short || '道') + '</span>' +
          '<p class="df-name">' + esc(card.name) + '</p>' +
          '<p class="df-text item-desc">' + esc(card.text) + '</p>'
        : '<span class="df-tag">' + label + '</span><p class="df-text">' + esc(card.text) + '</p>';
      var sparks = '';
      for (var s = 0; s < 12; s++) sparks += '<i></i>';
      var html =
        '<div class="m-head"><div>' +
          '<span class="m-kicker">' + kicker + '</span>' +
          '<h3 class="m-title">' + title + '</h3>' +
          '<p class="m-sub">' + sub + '</p>' +
        '</div></div>' +
        '<div class="m-body">' +
          '<div class="draw-stage ' + kind + '">' +
            '<div class="draw-aura" aria-hidden="true"></div>' +
            '<div class="draw-rays" aria-hidden="true"></div>' +
            '<div class="draw-sparkles" aria-hidden="true">' + sparks + '</div>' +
            '<div class="draw-rings" aria-hidden="true"><i></i><i></i></div>' +
            '<div class="draw-persp">' +
              '<div class="draw-card">' +
                '<div class="draw-face draw-back"><span class="db-ring"></span><b class="db-word">' + mark + '</b><em class="db-en">' + en + '</em></div>' +
                '<div class="draw-face draw-front">' + frontHtml + '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="m-actions draw-actions">' +
          '<button class="btn btn-primary grow draw-start" data-idx="0">' + (isItem ? '翻开道具卡' : (isChance ? '翻开机会卡' : '翻开命运卡')) + '</button>' +
          '<button class="btn btn-primary grow draw-ok" data-idx="0" disabled>' + (isItem ? '收入背包' : '接受结果') + '</button>' +
        '</div>';
      var cardEl = openModalShell(html, { cls: 'modal-draw ' + kind });
      var stage = cardEl.querySelector('.draw-stage');
      var startBtn = cardEl.querySelector('.draw-start');
      var okBtn = cardEl.querySelector('.draw-ok');
      var timers = [];
      var done = false;
      var started = false;
      function finish() {
        if (done) return;
        done = true;
        for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
        closeModal();
        resolve('ok');
      }
      function reveal() {
        if (done || !stage || !stage.isConnected) return;
        stage.classList.add('is-flipped');
        if (window.AUDIO && AUDIO.sfx) AUDIO.sfx('reveal');
      }
      function showButton() {
        if (done || !stage || !stage.isConnected) return;
        stage.classList.add('is-revealed');
        okBtn.disabled = false;
        okBtn.classList.add('show');
      }
      var reduced = false;
      try { reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { /* ignore */ }
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { if (stage && stage.isConnected) stage.classList.add('is-in'); });
      });
      function startReveal() {
        if (started || done || !stage || !stage.isConnected) return;
        started = true;
        if (startBtn) startBtn.disabled = true;
        if (startBtn) startBtn.style.display = 'none';
        if (reduced) {
          stage.classList.add('is-flipped', 'is-revealed');
          if (window.AUDIO && AUDIO.sfx) AUDIO.sfx('reveal');
          showButton();
          return;
        }
        timers.push(setTimeout(reveal, 70));
        timers.push(setTimeout(showButton, 690));
      }
      if (startBtn) startBtn.addEventListener('click', startReveal);
      okBtn.addEventListener('click', function () { if (!okBtn.disabled) finish(); });
    });
  }
  async function drawCard(idx, kind) {
    var p = state.players[idx];
    if (!p || p.bankrupt) return;
    var deck = kind === 'chance' ? C.chanceCards : C.fateCards;
    // 带现场惩罚的卡牌统一归「现场惩罚」设置管理：关闭时直接从牌堆剔除，绝不会抽到
    if (!punishEnabled()) deck = deck.filter(function (c) { return !(c && c.effect && c.effect.type === 'punish'); });
    if (!deck.length) return;
    var card = deck[Math.floor(Math.random() * deck.length)];
    if (window.AUDIO) AUDIO.sfx('card');
    await showCardDrawModal(kind, p, card);
    if (state.over) return;
    await applyCardEffect(idx, card, kind);
  }
  async function applyCardEffect(idx, card, kind) {
    var p = state.players[idx];
    if (!p || p.bankrupt) return;
    var eff = card.effect || {};
    if (eff.type === 'money') {
      var amt = eff.amount || 0;
      if (amt >= 0) {
        p.cash += amt;
        if (window.AUDIO) AUDIO.sfx('buy');
        renderPlayersPanel();
        flashCash(idx, amt);
        await toast(p.name + ' 获得 ' + fmt(amt) + ' 元', 'good');
      } else {
        await payTo(idx, -amt, null, { kind: 'fine', label: '卡片罚款' });
      }
    } else if (eff.type === 'move') {
      if (eff.step > 0) await moveForward(idx, eff.step);
      else if (eff.step < 0) await moveBackward(idx, -eff.step);
      if (state.over || p.bankrupt) return;
      await handleLanding(idx);
    } else if (eff.type === 'moveTo') {
      var backToStart = eff.target === 0 && (eff.backward || !eff.salary);
      var passedStart = await moveToTile(idx, eff.target, !!eff.backward);
      SC.layoutTokens(state.players, true);
      if (passedStart && eff.salary && !eff.backward) {
        p.cash += C.passGoSalary;
        if (window.AUDIO) AUDIO.sfx('buy');
        renderPlayersPanel();
        flashCash(idx, C.passGoSalary);
        await toast(p.name + ' 回到起点，领取 ' + fmt(C.passGoSalary) + ' 元工资', 'good');
      } else if (backToStart) {
        await toast(p.name + ' 逆时针返回起点，不领取起点工资', 'info');
      }
      renderPlayersPanel();
      if (state.over || p.bankrupt) return;
      await handleLanding(idx);
    } else if (eff.type === 'jail') {
      await sendToJail(idx, '卡片效果');
    } else if (eff.type === 'hospital') {
      await injurePlayer(idx, '受伤', { fromPos: p.pos });
    } else if (eff.type === 'item') {
      var itemPool = C.itemCards;
      var got = itemPool[Math.floor(Math.random() * itemPool.length)];
      addItem(idx, got.id, 1);
      renderPlayersPanel();
      if (window.AUDIO) AUDIO.sfx('item');
      await showCardDrawModal('item', p, { name: got.name, short: got.short, color: got.color, text: got.desc }, { fromKind: kind });
      renderPlayersPanel();
      if (state && !state.over) await toast(p.name + ' 获得道具卡「' + got.name + '」，已收入背包', 'good');
      saveState();
    } else if (eff.type === 'collectAll') {
      var others = state.players.filter(function (x) { return !x.bankrupt && x.id !== idx; });
      for (var i = 0; i < others.length; i++) {
        if (state.over) return;
        await payTo(others[i].id, eff.amount, idx, { kind: 'card', label: '卡片效果' });
      }
    } else if (eff.type === 'payAll') {
      var others2 = state.players.filter(function (x) { return !x.bankrupt && x.id !== idx; });
      for (var j = 0; j < others2.length; j++) {
        if (state.over || p.bankrupt) break;
        await payTo(idx, eff.amount, others2[j].id, { kind: 'card', label: '卡片效果' });
      }
    } else if (eff.type === 'punish') {
      await triggerPunishment(idx, eff.level || 'small', { reason: '抽到标注' + (eff.level === 'medium' ? '中惩罚' : '小惩罚') + '的' + (kind === 'chance' ? '机会' : '命运') + '卡' });
    }
    renderPlayersPanel();
  }

  /* ---------- 道具卡工具 ---------- */
  function addItem(pid, id, n) {
    var p = state.players[pid];
    if (!p) return 0;
    if (!p.items) p.items = {};
    p.items[id] = (p.items[id] || 0) + (n || 1);
    return p.items[id];
  }
  function itemCount(pid, id) {
    var p = state.players[pid];
    return (p && p.items && p.items[id]) || 0;
  }
  function consumeItem(pid, id, n) {
    var p = state.players[pid];
    if (!p || !p.items) return false;
    n = n || 1;
    if ((p.items[id] || 0) < n) return false;
    p.items[id] -= n;
    if (p.items[id] <= 0) delete p.items[id];
    return true;
  }
  function tierGridHtml(curTotal) {
    var tiers = C.buildings.restaurant.tiers;
    var h = '<div class="tier-grid">';
    for (var i = 0; i < tiers.length; i++) {
      var tr = tiers[i];
      h += '<div class="tier-cell' + (curTotal != null && curTotal >= tr.min && curTotal <= tr.max ? ' cur' : '') + '">' + tr.min + '~' + tr.max + ' 点<b>' + tr.label + '</b></div>';
    }
    h += '</div>';
    return h;
  }
  async function grantResearchItem(idx, tileIdx) {
    var p = state.players[idx];
    var city = C.BOARD[tileIdx].city;
    var fee = Math.max(0, Math.round(Number(C.researchFee) || 0));
    var feeFortune = false;
    if (fee > 0) {
      if (p.cash < fee && itemCount(idx, 'cash') <= 0) {
        await toast(p.name + ' 现金不足 ¥' + fmt(fee) + '，无法支付 ' + city.name + ' 科研所的研发经费，本次未研发道具卡', 'bad');
        return;
      }
      if (itemCount(idx, 'cash') > 0) {
        consumeFortuneConvert(idx, fee);
        feeFortune = true;
        if (window.AUDIO) AUDIO.sfx('item');
      } else {
        p.cash -= fee;
        if (window.AUDIO) AUDIO.sfx('rent');
        renderPlayersPanel();
        flashCash(idx, -fee);
      }
      saveState();
      if (!state || state.over) return;
    }
    var def = C.itemCards[Math.floor(Math.random() * C.itemCards.length)];
    addItem(idx, def.id, 1);
    renderPlayersPanel();
    if (window.AUDIO) AUDIO.sfx('item');
    await showCardDrawModal('item', p, { name: def.name, short: def.short, color: def.color, text: def.desc }, { research: true, feePaid: fee, feeFortune: feeFortune });
    renderPlayersPanel();
    saveState();
    var feeTxt = fee > 0 ? (feeFortune ? '（财运卡生效，研发经费 ¥' + fmt(fee) + ' 改为等额收入）' : '（支付研发经费 ¥' + fmt(fee) + '）') : '';
    await toast(p.name + ' 在 ' + city.name + ' 的科研所' + feeTxt + '研发出「' + def.name + '」，已收入背包', 'good');
  }
  async function promptUseFreeRent(pid, amount, cityName) {
    if (itemCount(pid, 'freeRent') <= 0) return false;
    var p = state.players[pid];
    var res = await showModal({
      kicker: '道具卡 · 免租卡',
      title: '使用免租卡？',
      sub: cityName + ' · 本次需支付 ¥' + fmt(amount),
      body: '<p class="m-note">' + esc(p.name) + ' 背包里有 ' + itemCount(pid, 'freeRent') + ' 张免租卡：使用后本次费用全部免除。</p>',
      buttons: [
        { label: '直接支付 ¥' + fmt(amount), value: 'pay', cls: 'btn-ghost grow' },
        { label: '使用免租卡 · 免除', value: 'use', cls: 'btn-primary grow' }
      ]
    });
    if (res === 'use' && itemCount(pid, 'freeRent') > 0) {
      consumeItem(pid, 'freeRent');
      if (window.AUDIO) AUDIO.sfx('item');
      renderPlayersPanel();
      saveState();
      await toast(p.name + ' 使用免租卡，免除了 ' + cityName + ' 的 ¥' + fmt(amount), 'good');
      return true;
    }
    return false;
  }

  async function handlePropertyLanding(idx, tileIdx) {
    var t = state.tiles[tileIdx];
    var city = C.BOARD[tileIdx].city;
    var p = state.players[idx];
    if (t.owner == null) { await promptBuy(idx, tileIdx); return; }
    /* 停在自有地块：先处理科研所抽卡；随后提示可建造 / 升级（仅当前地块、每次停留 1 次） */
    if (t.owner === idx) {
      var isMort = !!t.mortgaged || !!t.punishMortgaged;
      if (t.build === 'research' && !isMort) {
        await grantResearchItem(idx, tileIdx);
        if (!state || state.over) return;
      }
      var lvOwn = buildLevelOf(t);
      if (isMort) {
        await toast('回到自己的地盘：' + city.name + '（' + (t.mortgaged ? '已抵押' : '罚押中') + '，暂时不能建造）', 'info');
        return;
      }
      if (t.build && lvOwn >= C.buildMaxLevel) {
        if (t.build !== 'research') {
          await toast('回到自己的地盘：' + city.name + ' · ' + C.buildings[t.build].name + ' Lv.' + lvOwn + ' 已满级', 'info');
        }
        return;
      }
      if (p.blocked) {
        await toast('回到自己的地盘：' + city.name + '（本回合被禁止建造）', 'info');
        return;
      }
      await promptOwnTileBuild(idx, tileIdx);
      return;
    }
    if (t.mortgaged || t.punishMortgaged) {
      await toast(city.name + ' 处于' + (t.mortgaged ? '抵押' : '罚押') + '状态，本次不收过路费', 'info');
      return;
    }
    var owner = state.players[t.owner];
    var b = t.build || null;
    var lvOther = buildLevelOf(t);
    if (!b) {
      var rent0 = city.tolls.base;
      if (await promptUseFreeRent(idx, rent0, city.name + ' · 空地')) return;
      await payTo(idx, rent0, t.owner, { kind: 'rent', tileIdx: tileIdx, cityName: city.name + '（空地）' });
      return;
    }
    if (b === 'hotel') {
      var toll = C.tollFor(city, 'hotel', 0, lvOther);
      await showModal({
        kicker: '旅馆 Lv.' + lvOther + ' · ' + city.name,
        title: owner.name + ' 的旅馆 Lv.' + lvOther,
        sub: '过路费 ¥' + fmt(toll) + ' · 等级倍率 ×' + C.levelMult(lvOther) + ' · 他人停留需掷骰',
        body: '<div class="tier-grid" style="grid-template-columns:1fr 1fr">' +
          '<div class="tier-cell">点数和 &gt; 6<b>只付过路费 ¥' + fmt(toll) + '</b></div>' +
          '<div class="tier-cell">点数和 ≤ 6<b>付过路费 + 停 1 回合</b></div></div>' +
          '<p class="m-note">' + esc(p.name) + ' 停在 ' + esc(owner.name) + ' 的 ' + city.name + ' 旅馆（Lv.' + lvOther + '）：' + esc(owner.name) + ' 先掷骰决定是否留宿；点数 ≤ 6 时，' + esc(p.name) + ' 的下一个回合将暂停一次（期间不能掷骰、建造、交易）。</p>',
        buttons: [{ label: '掷骰子', value: 'roll', cls: 'btn-primary grow' }]
      });
      if (state.over || p.bankrupt) return;
      var dh = await rollDiceAnimated();
      if (state.over) return;
      var totalH = dh.d1 + dh.d2;
      var stay = totalH <= 6;
      if (stay) p.skipTurns = (p.skipTurns || 0) + 1;
      await showModal({
        kicker: '旅馆掷骰结果 · Lv.' + lvOther,
        title: dh.d1 + ' + ' + dh.d2 + ' = ' + totalH + ' 点',
        sub: stay ? '≤ 6 点：被留宿一晚' : '> 6 点：顺利过关',
        body: '<div class="dice-result ' + (stay ? 'low' : 'high') + '"><b class="big">' + dh.d1 + ' + ' + dh.d2 + ' = ' + totalH + '</b>' +
          (stay ? '点数和 ≤ 6：' + esc(p.name) + ' 被旅馆老板热情留下多住一晚，<b>下回合休息一次</b>，并支付过路费 ¥' + fmt(toll) + '。' : '点数和 &gt; 6：只支付过路费 ¥' + fmt(toll) + '，下回合正常行动。') +
          '<br><small>旅馆营收的 ' + Math.round(BUILDING_REVENUE_SHARE * 100) + '%（约 ¥' + fmt(Math.round(toll * BUILDING_REVENUE_SHARE)) + '）将反馈给 ' + esc(owner.name) + '，其余归小镇银行。</small></div>',
        buttons: [{ label: '知道了', value: 'ok', cls: 'btn-primary grow' }]
      });
      if (state.over || p.bankrupt) return;
      if (await promptUseFreeRent(idx, toll, city.name + ' · 旅馆 Lv.' + lvOther)) { renderPlayersPanel(); return; }
      await payTo(idx, toll, t.owner, { kind: 'rent', tileIdx: tileIdx, cityName: city.name + '·旅馆 Lv.' + lvOther, ownerShare: BUILDING_REVENUE_SHARE });
      renderPlayersPanel();
    } else if (b === 'research') {
      var tollR = C.tollFor(city, 'research', 0, lvOther);
      if (await promptUseFreeRent(idx, tollR, city.name + ' · 科研所 Lv.' + lvOther)) return;
      await payTo(idx, tollR, t.owner, { kind: 'rent', tileIdx: tileIdx, cityName: city.name + '·科研所 Lv.' + lvOther });
      renderPlayersPanel();
    } else if (b === 'restaurant') {
      var base = C.tollFor(city, 'restaurant', 2, lvOther);
      var restExampleText = C.buildings.restaurant.tiers.map(function (tr) {
        return tr.min + '~' + tr.max + ' 点 ×' + tr.mult + '（¥' + fmt(C.tollFor(city, 'restaurant', tr.min, lvOther)) + '）';
      }).join('、');
      await showModal({
        kicker: '餐馆 Lv.' + lvOther + ' · ' + city.name,
        title: owner.name + ' 的餐馆 Lv.' + lvOther,
        sub: '基础餐费 ¥' + fmt(base) + ' × 掷骰倍率（含等级倍率 ×' + C.levelMult(lvOther) + '）',
        body: tierGridHtml(null) +
          '<p class="m-note">' + esc(p.name) + ' 停在 ' + esc(owner.name) + ' 的 ' + city.name + ' 餐馆（Lv.' + lvOther + '）：掷两枚骰子，按点数总和对应的倍率支付餐费：' + restExampleText + '。</p>',
        buttons: [{ label: '掷骰子', value: 'roll', cls: 'btn-primary grow' }]
      });
      if (state.over || p.bankrupt) return;
      var dr = await rollDiceAnimated();
      if (state.over || p.bankrupt) return;
      var totalR = dr.d1 + dr.d2;
      var mult = C.restMultFor(totalR);
      var fee = C.tollFor(city, 'restaurant', totalR, lvOther);
      await showModal({
        kicker: '餐馆账单 · Lv.' + lvOther,
        title: dr.d1 + ' + ' + dr.d2 + ' = ' + totalR + ' 点 · 倍率 ×' + mult,
        sub: '基础餐费 ¥' + fmt(base) + ' × ' + mult + ' = ¥' + fmt(fee),
        body: tierGridHtml(totalR) +
          '<div class="dice-result ' + (mult >= C.buildings.restaurant.tiers[2].mult ? 'low' : 'high') + '"><b class="big">' + dr.d1 + ' + ' + dr.d2 + ' = ' + totalR + '</b>' +
          '本次餐费倍率 ×' + mult + '，' + esc(p.name) + ' 需支付 <b>¥' + fmt(fee) + '</b>。其中 ¥' + fmt(Math.round(fee * BUILDING_REVENUE_SHARE)) + '（' + Math.round(BUILDING_REVENUE_SHARE * 100) + '%）作为营收分成反馈给 ' + esc(owner.name) + '，其余 ¥' + fmt(fee - Math.round(fee * BUILDING_REVENUE_SHARE)) + ' 归小镇银行。</div>',
        buttons: [{ label: '支付 ¥' + fmt(fee), value: 'pay', cls: 'btn-primary grow' }]
      });
      if (state.over || p.bankrupt) return;
      if (await promptUseFreeRent(idx, fee, city.name + ' · 餐馆 Lv.' + lvOther)) { renderPlayersPanel(); return; }
      await payTo(idx, fee, t.owner, { kind: 'rent', tileIdx: tileIdx, cityName: city.name + '·餐馆 Lv.' + lvOther, ownerShare: BUILDING_REVENUE_SHARE });
      renderPlayersPanel();
    } else {
      var rentX = city.tolls.base;
      if (await promptUseFreeRent(idx, rentX, city.name)) return;
      await payTo(idx, rentX, t.owner, { kind: 'rent', tileIdx: tileIdx, cityName: city.name });
    }
  }

  async function handleLanding(idx) {
    if (state.over) return;
    var p = state.players[idx];
    if (!p || p.bankrupt) return;
    // 地雷优先：任意玩家第一个停留在此格，移除地雷并被炸伤送进菜狗医院（跳过原本格事件）
    if (state.mines && state.mines[p.pos]) {
      var minePos = p.pos;
      delete state.mines[minePos];
      SC.setMine(minePos, null);
      // 爆炸特效 + 更明显的爆炸音效；联机房主同步广播给所有客人端
      SC.explodeMine(minePos);
      if (window.AUDIO) AUDIO.sfx('bomb');
      if (ONLINE && ONLINE.isHost && ONLINE.isHost() && ONLINE.broadcastFx) {
        ONLINE.broadcastFx('mine', { tile: minePos });
      }
      // 先让爆炸特效与音效完整呈现约 1 秒，再弹出中央提示，避免提示卡片挡住爆炸画面
      await sleep(1000);
      if (!state || state.over || p.bankrupt) return;
      await toast(p.name + ' 踩中了地雷！', 'bad');
      if (!state || state.over || p.bankrupt) return;
      await injurePlayer(idx, '踩中地雷', { fromPos: minePos });
      renderPlayersPanel();
      return;
    }
    var tile = C.BOARD[p.pos];
    if (!tile) return;
    if (tile.type === 'property') await handlePropertyLanding(idx, p.pos);
    else if (tile.type === 'tax') {
      // 先等收税提示页结束（payTo 内部会等待提示关闭），再触发“大税章压扁→回弹”演出
      // 提示出现后趁玩家阅读时预热税章资源，保证提示关闭后立刻顺畅落章
      setTimeout(function () { if (SC && SC.prewarmTaxStamp) SC.prewarmTaxStamp(); }, 80);
      var taxRes = await payTo(idx, tile.amount, null, { kind: 'tax', label: tile.name });
      if (state && !state.over && p && !p.bankrupt && taxRes !== 'bankrupt') {
        if (ONLINE && ONLINE.isHost && ONLINE.isHost() && ONLINE.broadcastFx) {
          try { ONLINE.broadcastFx('taxstamp', { slot: idx, tile: p.pos }); } catch (e2) { /* ignore */ }
        }
        await SC.playTaxStamp(idx, tile.amount, tile.name);
      }
    }
    else if (tile.type === 'chance') await drawCard(idx, 'chance');
    else if (tile.type === 'fate') await drawCard(idx, 'fate');
    else if (tile.type === 'jail') {
      await sendToJail(idx, '停在监狱格');
    }
    else if (tile.type === 'shop') {
      await openShopModal(idx);
    }
    else if (tile.type === 'hospital') {
      // 菜狗医院平时经过 / 停留没有任何效果；只有受伤时由救护车送入
    }
    if (!state) return;
    renderPlayersPanel();
  }

  /* ============================================================
     购买 / 放弃购买
     ============================================================ */
  async function promptBuy(idx, tileIdx) {
    var city = C.BOARD[tileIdx].city;
    var p = state.players[idx];
    while (true) {
      if (state.over || p.bankrupt) return;
      var blocked = p.blocked;
      var pe = punishEnabled();
      var afford = p.cash >= city.price;
      var base = Math.round(city.price * C.auctionBaseRate / 10) * 10;
      var res = await showModal({
        kicker: '无主地产',
        title: city.name,
        sub: city.groupName + ' · 基础地价 ¥' + fmt(city.price) + ' · 同组共 ' + ((C.GROUP_TILES[city.group] || []).length) + ' 块',
        body: '<div class="city-head"><span class="group-tag" style="background:' + city.groupColor + '">' + city.groupName + '</span>' +
          '<span class="lv">' + (ownsGroup(idx, city.group) ? '你已集齐本组；首次到达只能购买地皮，之后再次停到自己的地块时可建造 / 升级 旅馆 / 科研所 / 餐馆（每块地 3 级）' : '首次到达只能购买地皮；买下后其他玩家抵达这里需支付基础过路费，之后你自己再次停在此时可建造 / 升级 旅馆 / 科研所 / 餐馆（每次停留限 1 次）') + '</span></div>' +
          '<div class="price-row"><span class="label">地价</span><span class="val">¥' + fmt(city.price) + '</span>' +
          '<span class="label" style="margin-left:auto">你的现金 <b class="' + (afford ? 'tone-good' : 'tone-bad') + '">¥' + fmt(p.cash) + '</b></span></div>' +
          '<div class="rent-title">过路费与三种升级建筑（Lv.1~3）</div>' + rentTableHtml(city) +
          (blocked ? '<p class="m-note tone-bad">你本回合放弃了惩罚：本回合禁止买地、建造、交易，只能放弃购买' + (pe ? '（仍会触发小惩罚并进入拍卖）。' : '并进入拍卖。') + '</p>' : '') +
          '<p class="m-note">' + (pe ? '放弃购买会触发 1 次小惩罚，并立刻对这块地开启公开拍卖（底价 ¥' + fmt(base) + '）。' : '放弃购买会立刻对这块地开启公开拍卖（底价 ¥' + fmt(base) + '）。') + '</p>',
        buttons: [
          { label: afford ? ('购买 · ¥' + fmt(city.price)) : ('现金不足（差 ¥' + fmt(city.price - p.cash) + '）'), value: 'buy', cls: 'btn-primary grow', disabled: !afford || blocked },
          { label: pe ? '放弃购买 · 小惩罚 + 拍卖' : '放弃购买 · 进入拍卖', value: 'skip', cls: 'btn-ghost grow' },
          { label: '先筹钱', value: 'manage', cls: 'btn-ghost', disabled: liquidationValue(idx) <= 0 }
        ]
      });
      if (state.over) return;
      if (res === 'manage') { await openAssetModal(idx, { title: '筹钱：拆建筑 / 抵押' }); continue; }
      if (res === 'buy') {
        if (p.cash < city.price || p.blocked) continue;
        p.cash -= city.price;
        state.tiles[tileIdx].owner = idx;
        state.tiles[tileIdx].build = null;
        state.tiles[tileIdx].level = 0;
        state.tiles[tileIdx].mortgaged = false;
        state.tiles[tileIdx].punishMortgaged = 0;
        if (window.AUDIO) AUDIO.sfx('buy');
        SC.updateTile(tileIdx, state.tiles[tileIdx], state.players, true);
        renderPlayersPanel();
        flashCash(idx, -city.price);
        saveState();
        var seenTips = state.seenTips || (state.seenTips = {});
        if (!seenTips.buyLongTip) {
          seenTips.buyLongTip = true;
          saveState();
          await toast(p.name + ' 买下了 ' + city.name + '！首次到达仅可购买地皮，其他玩家抵达需付基础过路费；下次你再停在这里可建造 / 升级', 'good');
        } else {
          await toast(p.name + ' 买下了 ' + city.name, 'good');
        }
        if (!state || state.over) return;
        return;
      }
      if (res === 'skip') {
        await triggerPunishment(idx, 'small', { reason: '主动放弃购买 ' + city.name });
        if (state.over || p.bankrupt) return;
        await runAuction(tileIdx, idx);
        return;
      }
    }
  }

  /* ============================================================
     监狱回合
     ============================================================ */
  async function handleJailTurn(p) {
    var idx = p.id;
    while (true) {
      if (!state || state.over) return;
      var canPay = p.cash >= C.bailCost || itemCount(idx, 'cash') > 0;
      var bailN = itemCount(idx, 'bail');
      var btns = [
        { label: canPay ? ('上交保释金 · ¥' + fmt(C.bailCost)) : ('保释金 ¥' + fmt(C.bailCost) + '（现金不足）'), value: 'bail', cls: canPay ? 'btn-primary grow' : 'btn-ghost grow', disabled: !canPay },
        { label: '被拘留一回合', value: 'detain', cls: (canPay || bailN > 0) ? 'btn-ghost grow' : 'btn-primary grow' }
      ];
      if (bailN > 0) btns.push({ label: '使用保释卡 · 直接出狱（剩 ' + bailN + ' 张）', value: 'card', cls: canPay ? 'btn-ghost grow' : 'btn-primary grow' });
      var jailBody = '<div class="jail-rules">' +
          '<div>① <b>上交保释金 ' + fmt(C.bailCost) + ' 元</b>：立即出狱，本回合正常掷骰子。</div>' +
          '<div>② <b>被拘留一回合</b>：本回合暂停行动，下一次轮到你时自动出狱。</div>' +
          (bailN > 0 ? '<div>③ <b>使用保释卡</b>：消耗 1 张保释卡直接出狱，不花现金（当前持有 ' + bailN + ' 张）。</div>' : '') +
          '</div>' +
          (itemCount(idx, 'cash') > 0 ? '<p class="m-note tone-good">持有财运卡：选择「上交保释金」时，本次 ' + fmt(C.bailCost) + ' 元保释金将自动改为等额收入（+' + fmt(C.bailCost) + ' 元），并立即出狱。</p>' : '');
      var res = await showModal({
        kicker: '监狱',
        title: '监狱 · ' + p.name,
        sub: '你在监狱里，选择上交保释金或被拘留一回合',
        body: jailBody,
        buttons: btns
      });
      if (!state || state.over) return;
      if (res === 'card' && bailN > 0) {
        consumeItem(idx, 'bail');
        if (window.AUDIO) AUDIO.sfx('item');
        p.inJail = false; p.jailTurns = 0;
        SC.layoutTokens(state.players, true);
        state.stage = 'roll';
        saveState();
        renderPlayersPanel();
        setStatus('轮到 ' + p.name + ' 掷骰子');
        await toast(p.name + ' 使用保释卡，直接出狱！', 'good');
        setBusy(false);
        updateButtons();
        return;
      }
      if (res === 'bail') {
        if (p.cash < C.bailCost && itemCount(idx, 'cash') <= 0) continue;
        var jailFortune = consumeFortuneConvert(idx, C.bailCost);
        if (jailFortune > 0) {
          if (window.AUDIO) AUDIO.sfx('item');
          p.inJail = false; p.jailTurns = 0;
          SC.layoutTokens(state.players, true);
          state.stage = 'roll';
          saveState();
          renderPlayersPanel();
          setStatus('轮到 ' + p.name + ' 掷骰子');
          await toast(p.name + ' 的财运卡自动生效：原本上交 ¥' + fmt(C.bailCost) + ' 保释金改为获得 ¥' + fmt(jailFortune) + '，出狱！', 'good');
        } else {
          p.cash -= C.bailCost;
          if (window.AUDIO) AUDIO.sfx('rent');
          p.inJail = false; p.jailTurns = 0;
          SC.layoutTokens(state.players, true);
          state.stage = 'roll';
          saveState();
          renderPlayersPanel();
          flashCash(idx, -C.bailCost);
          setStatus('轮到 ' + p.name + ' 掷骰子');
          await toast(p.name + ' 上交 ' + fmt(C.bailCost) + ' 元保释金，出狱！', 'good');
        }
        setBusy(false);
        updateButtons();
        return;
      }
      if (res === 'detain') {
        p.inJail = false; p.jailTurns = 0;
        SC.layoutTokens(state.players, true);
        state.stage = 'roll';
        saveState();
        renderPlayersPanel();
        if (window.AUDIO) AUDIO.sfx('step');
        await showModal({
          kicker: '监狱 · 被拘留一回合',
          title: p.name + ' 本回合暂停',
          sub: '被拘留一回合，本回合不能掷骰子、建造或交易',
          body: '<p class="m-note">下一次轮到你时自动出狱并恢复行动。</p>',
          buttons: [{ label: '继续', value: 'ok', cls: 'btn-primary grow' }]
        });
        if (!state || state.over) return;
        await endTurn();
        return;
      }
    }
  }

  /* ============================================================
     回合流转
     ============================================================ */
  async function beginTurnFlow() {
    if (!state || state.over) return;
    setBusy(true);
    var p = state.players[state.current];
    if (!p) return;
    if (p.bankrupt) { await endTurn(); return; }
    // 旅馆留宿：跳过本回合
    if (p.skipTurns > 0) {
      p.skipTurns -= 1;
      renderPlayersPanel();
      saveState();
      if (window.AUDIO) AUDIO.sfx('step');
      await showModal({
        kicker: '旅馆留宿 · 暂停一回合',
        title: p.name + ' 本回合休息',
        sub: '上回合在旅馆掷出 ≤ 6 点，被留宿了一晚',
        body: '<p class="m-note">本回合不能掷骰子、建造或交易，直接轮到下一位玩家。剩余休息回合：' + p.skipTurns + '。</p>',
        buttons: [{ label: '继续', value: 'ok', cls: 'btn-primary grow' }]
      });
      if (state.over) return;
      await endTurn();
      return;
    }
    // 菜狗医院疗养：跳过本回合
    if (p.restTurns > 0) {
      var restReason = p.restReason || 'hospital';
      p.restTurns -= 1;
      if (p.restTurns <= 0) p.restReason = '';
      renderPlayersPanel();
      saveState();
      if (window.AUDIO) AUDIO.sfx('step');
      await showModal({
        kicker: (restReason === 'hospital' ? '菜狗医院 · 疗养一回合' : '休息 · 暂停一回合'),
        title: p.name + ' 本回合静养',
        sub: (restReason === 'hospital' ? '上回合受伤被救护车送到菜狗医院，需要留院观察一回合' : '需要暂停一回合'),
        body: '<p class="m-note">本回合不能掷骰子、建造或交易，直接轮到下一位玩家。剩余静养回合：' + p.restTurns + '。</p>',
        buttons: [{ label: '继续', value: 'ok', cls: 'btn-primary grow' }]
      });
      if (!state || state.over) return;
      await endTurn();
      return;
    }
    // 罚押到期（下回合自动解除）
    for (var i = 0; i < state.tiles.length; i++) {
      var t = state.tiles[i];
      if (t && t.owner === state.current && t.punishMortgaged) {
        t.punishMortgaged = 0;
        SC.updateTile(i, t, state.players, false);
      }
    }
    SC.setActive(state.current);
    renderPlayersPanel();
    renderTopbar();
    if (p.inJail) {
      // 进入监狱时选了「被拘留一回合」：跳过本次行动，下回合自动出狱
      if (p.jailTurns > 0) {
        p.jailTurns -= 1;
        var released = p.jailTurns <= 0;
        if (released) { p.jailTurns = 0; p.inJail = false; SC.layoutTokens(state.players, true); }
        renderPlayersPanel();
        saveState();
        if (window.AUDIO) AUDIO.sfx('step');
        await showModal({
          kicker: '监狱 · 被拘留一回合',
          title: p.name + ' 本回合暂停',
          sub: '被拘留一回合，本回合不能掷骰子、建造或交易',
          body: '<p class="m-note">' + (released ? '拘留期满，下一次轮到你时自动出狱并恢复行动。' : '拘留期满后自动出狱。') + '</p>',
          buttons: [{ label: '继续', value: 'ok', cls: 'btn-primary grow' }]
        });
        if (state.over) return;
        await endTurn();
        return;
      }
      await handleJailTurn(p);
      return;
    }
    state.stage = 'roll';
    saveState();
    setBusy(false);
    setStatus('轮到 ' + p.name + ' 掷骰子');
    updateButtons();
  }

  async function endTurn() {
    if (!state || state.over) return;
    setBusy(true);
    state.buildAllow = null;
    state.players.forEach(function (pl) { pl.blocked = false; });
    var n = state.players.length;
    var nxt = state.current;
    for (var k = 1; k <= n; k++) {
      var j = (state.current + k) % n;
      if (!state.players[j].bankrupt) { nxt = j; break; }
    }
    if (nxt <= state.current) state.round = (state.round || 1) + 1;
    state.current = nxt;
    state.stage = 'start';
    saveState();
    renderPlayersPanel();
    renderTopbar();
    await beginTurnFlow();
  }

  async function onRollClick() {
    if (!state || state.over || busy) return;
    if (state.stage !== 'roll') return;
    var idx = state.current;
    var p = state.players[idx];
    if (!p || p.inJail || p.bankrupt) return;
    busy = true;
    updateButtons();
    state.stage = 'resolving';
    try {
      var d = await rollDiceAnimated();
      var baseSteps = d.d1 + d.d2;
      var steps = baseSteps;
      var mods = [];
      if (p.buffs && p.buffs.double) {
        p.buffs.double = 0;
        steps *= 2;
        mods.push('双倍骰 ×2');
      }
      if (p.buffs && p.buffs.boost) {
        var bonusSteps = p.buffs.boost;
        p.buffs.boost = 0;
        steps += bonusSteps;
        mods.push('顺风卡 +' + bonusSteps);
      }
      if (mods.length) {
        if (window.AUDIO) AUDIO.sfx('item');
        renderPlayersPanel();
        await toast(p.name + ' 的' + mods.join(' + ') + '生效：本次前进 ' + steps + ' 步（' + baseSteps + ' 点）！', 'good');
        if (!state || state.over) return;
      }
      await moveForward(idx, steps);
      if (!state || state.over) return;
      await handleLanding(idx);
      if (!state || state.over) return;
      await drainPunishQueue();
      if (!state || state.over) return;
      await endTurn();
    } catch (err) {
      console.error('[roll flow error]', err);
      busy = false;
      updateButtons();
    }
  }

  /* ============================================================
     结算 / 终局惩罚
     ============================================================ */
  function buildPunishPlan(info) {
    var plan = [];
    if (!punishEnabled()) return plan;
    state.bankruptOrder.forEach(function (pid) { plan.push({ pid: pid, level: 'terminal' }); });
    if (info.type === 'time' && info.ranking.length >= 2) {
      var last = info.ranking[info.ranking.length - 1];
      plan.push({ pid: last, level: 'medium' });
      plan.push({ pid: last, level: 'small' });
    }
    return plan;
  }
  function punishPlanSummary(plan) {
    if (!punishEnabled()) return '本局未开启现场惩罚，无终局惩罚。';
    if (!plan.length) return '本局没有需要执行的终局惩罚。';
    var map = { terminal: '终极惩罚', medium: '中惩罚', small: '小惩罚' };
    var parts = plan.map(function (it) { return state.players[it.pid].name + '：' + map[it.level]; });
    return '终局惩罚（不可豁免）：' + parts.join('；');
  }
  function crownSvg() {
    return '<svg viewBox="0 0 64 52" fill="none" aria-hidden="true">' +
      '<path d="M6 40 L3 14 L19 26 L32 5 L45 26 L61 14 L58 40 Z" fill="#FFC53D" stroke="#C58E00" stroke-width="3" stroke-linejoin="round"/>' +
      '<rect x="6" y="40" width="52" height="9" rx="4.5" fill="#FFC53D" stroke="#C58E00" stroke-width="3"/>' +
      '<circle cx="32" cy="30" r="4" fill="#FF6B4A"/><circle cx="18" cy="28" r="3" fill="#19A794"/><circle cx="46" cy="28" r="3" fill="#3F8CFF"/></svg>';
  }

  async function endGame(info) {
    if (!state || state.over) return;
    state.over = true;
    state.overInfo = info;
    clearSave();
    setBusy(true);
    updateButtons();
    syncOnline(0);
    if (window.AUDIO) AUDIO.sfx('win');
    showEndScreen(info);
  }

  function showEndScreen(info) {
    var es = $('endscreen');
    if (!es) return;
    var onlineNow = !!(ONLINE && ONLINE.isOnline && ONLINE.isOnline());
    var acting = $('mp-acting'); if (acting) acting.classList.add('hidden');
    var winner = state.players[info.winnerId] || state.players[0];
    var plan = buildPunishPlan(info);
    endState = { info: info, plan: plan, planDone: false };
    var html = '<div class="end-card">' +
      '<div class="end-badge">' + (info.type === 'time' ? '时间到 · 总资产结算' : '游戏结束') + '</div>' +
      '<div class="end-crown">' + crownSvg() + '</div>' +
      '<h2 class="end-title">' + esc(winner.name) + ' 获胜！</h2>' +
      '<p class="end-sub">' + (info.type === 'time' ? '限时模式结束，总资产（现金 + 地产估值 + 建筑价值 − 抵押欠款）最高者获胜。' : '其他玩家全部破产，最后的赢家诞生。') + '</p>' +
      '<div class="rank-list">';
    info.ranking.forEach(function (pid, i) {
      var p = state.players[pid];
      if (!p) return;
      var cdef = getColor(p);
      html += '<div class="rank-row' + (pid === info.winnerId ? ' first' : '') + '">' +
        '<span class="rank-no">' + (i + 1) + '</span>' +
        '<span class="rank-dot" style="background:' + cdef.hex + '"></span>' +
        '<span class="rank-name">' + esc(p.name) + (p.bankrupt ? ' <span class="ptag">已破产</span>' : '') + '</span>' +
        '<span class="rank-assets">总资产 ¥' + fmt(totalAssets(pid)) + '</span></div>';
    });
    html += '</div>' +
      '<div class="end-punish-tip" id="end-punish-tip">' + esc(punishPlanSummary(plan)) + '</div>' +
      '<div class="end-actions">' +
        (plan.length ? '<button class="btn btn-primary btn-lg" id="btn-end-punish">开始终局惩罚（' + plan.length + ' 项）</button>' : '') +
        (onlineNow ? '' : '<button class="btn btn-ghost btn-lg" id="btn-play-again">再来一局</button>') +
        '<button class="btn btn-ghost btn-lg" id="btn-go-home">' + (onlineNow ? '离开房间 · 返回首页' : '返回首页') + '</button>' +
      '</div></div>';
    es.innerHTML = html;
    es.classList.remove('hidden');
    var bp = $('btn-end-punish');
    if (bp) bp.addEventListener('click', runEndPunishments);
    var pa = $('btn-play-again');
    if (pa) pa.addEventListener('click', function () { es.classList.add('hidden'); playAgain(); });
    var gh = $('btn-go-home');
    if (gh) gh.addEventListener('click', function () { es.classList.add('hidden'); leaveToLobby(); });
  }

  async function runEndPunishments() {
    if (!endState || endState.planDone) return;
    var btn = $('btn-end-punish');
    if (btn) { btn.disabled = true; btn.textContent = '终局惩罚进行中…'; }
    for (var i = 0; i < endState.plan.length; i++) {
      var it = endState.plan[i];
      await triggerPunishment(it.pid, it.level, { reason: '终局惩罚' });
    }
    endState.planDone = true;
    var b2 = $('btn-end-punish');
    if (b2) { b2.textContent = '终局惩罚已完成'; b2.disabled = true; }
    var tip = $('end-punish-tip');
    if (tip) tip.textContent = '全部终局惩罚已完成，辛苦啦！';
  }

  function finishByTime() {
    if (!state || state.over) return;
    closeModal();
    var alive = state.players.filter(function (p) { return !p.bankrupt; });
    alive.sort(function (a, b) { return totalAssets(b.id) - totalAssets(a.id); });
    var ranking = alive.map(function (p) { return p.id; });
    var dead = state.bankruptOrder.slice().reverse();
    dead.forEach(function (id) { if (ranking.indexOf(id) < 0) ranking.push(id); });
    state.over = true;
    state.overInfo = { type: 'time', winnerId: ranking[0] || 0, ranking: ranking };
    clearSave();
    setBusy(true);
    updateButtons();
    syncOnline(0);
    if (window.AUDIO) AUDIO.sfx('win');
    showEndScreen(state.overInfo);
  }

  function playAgain() {
    if (!state) return;
    if (ONLINE && ONLINE.isOnline && ONLINE.isOnline()) return;
    var defs = state.players.map(function (p) { return { name: p.name, colorId: p.colorId }; });
    var settings = { startCash: state.settings.startCash, timed: !!state.settings.timed, durationMin: state.settings.durationMin || 45, truthPunish: state.settings.truthPunish === true };
    endState = null;
    pendingPunish = [];
    closeModal();
    $('endscreen').classList.add('hidden');
    state = newState(defs, settings);
    busy = false;
    clearNotices();
    SC.refreshAll(state);
    if (window.AUDIO) AUDIO.setBgm('bgm_game');
    if (window.AUDIO) AUDIO.sfx('start');
    renderAll();
    toast('新的一局开始！' + state.players[0].name + ' 先手', 'good');
    beginTurnFlow();
  }

  /* ============================================================
     大厅：屏幕切换 / 人数 / 创建角色
     ============================================================ */
  function showScreen(id) {
    var cur = document.querySelector('.screen.active');
    if (cur && cur.id === 'screen-create' && id !== 'screen-create') SC.disposeMascotPreview();
    var scr = document.querySelectorAll('.screen');
    for (var i = 0; i < scr.length; i++) scr[i].classList.remove('active');
    var el = $(id);
    if (el) el.classList.add('active');
  }
  function buildLobbyScene() {
    if (!SCENE_READY) return;
    var demo = {
      players: [],
      tiles: C.BOARD.map(function (t) { return t.type === 'property' ? { owner: null, build: null, level: 0, mortgaged: false, punishMortgaged: 0 } : null; }),
      current: -1
    };
    SC.refreshAll(demo);
  }
  var sceneTransitionTimer = 0;
  function playSceneTransition(mode) {
    var el = $('scene-transition');
    if (!el) return;
    var cap = $('scene-transition-caption');
    var toLobby = mode !== 'game';
    if (cap) cap.textContent = toLobby ? '返回小镇大厅' : '正在进入小镇对局';
    el.classList.toggle('to-lobby', toLobby);
    el.classList.remove('active');
    // 强制重排，保证连续切换时过场动画都能从头播放
    void el.offsetWidth;
    el.classList.add('active');
    clearTimeout(sceneTransitionTimer);
    sceneTransitionTimer = setTimeout(function () { el.classList.remove('active'); }, 1020);
  }
  function enterGameView() {
    modalActorSlot = null;
    mirroredActorSlot = null;
    $('lobby').classList.add('hidden');
    $('hud').classList.remove('hidden');
    $('endscreen').classList.add('hidden');
    document.body.classList.remove('mode-lobby');
    document.body.classList.add('mode-game');
    var tt = $('tile-tooltip'); if (tt) tt.classList.add('hidden');
    playSceneTransition('game');
    setTimeout(function () { SC.resize(); }, 80);
  }
  function leaveToLobby() {
    if (ONLINE && ONLINE.isOnline && ONLINE.isOnline()) ONLINE.leave();
    closeModal();
    var lr = $('local-modal-root');
    if (lr) { lr.classList.add('hidden'); lr.innerHTML = ''; }
    var mr = $('modal-root');
    if (mr) { mr.classList.add('hidden'); mr.innerHTML = ''; }
    activeLocalModal = false;
    modalOpen = false;
    clearNotices();
    endState = null;
    state = null;
    pendingPunish = [];
    busy = false;
    roomMembers = [];
    $('endscreen').classList.add('hidden');
    $('hud').classList.add('hidden');
    $('lobby').classList.remove('hidden');
    document.body.classList.remove('mode-game');
    document.body.classList.add('mode-lobby');
    var lh = $('log-history'); if (lh) lh.classList.add('hidden');
    var ld = $('log-dock'); if (ld) ld.classList.add('hidden');
    var act = $('mp-acting'); if (act) act.classList.add('hidden');
    clearEmoteBubbles();
    emoteCooldownUntil = {};
    refreshModalReadOnly();
    showScreen('screen-home');
    playSceneTransition('lobby');
    buildLobbyScene();
    if (window.AUDIO) AUDIO.setBgm('bgm_menu');
    updateContinueButton();
    updateButtons();
    setTimeout(function () {
      SC.resize();
      if (window.LoginTown) {
        window.LoginTown.start();
        window.LoginTown.resize();
      }
    }, 80);
  }

  function startSetup(count) {
    setup.count = count;
    setup.step = 0;
    setup.players = [];
    setup.pickColor = null;
    showScreen('screen-create');
    renderCreateStep();
  }
  function updateCreateAvatar() {
    var cdef = getColor({ colorId: setup.pickColor });
    var box = $('create-avatar');
    if (box) {
      box.style.backgroundColor = cdef.light;
      var canvas = $('create-avatar-canvas');
      if (!canvas) {
        box.innerHTML = '<div class="avatar3d-glow"></div>' +
          '<canvas id="create-avatar-canvas" class="avatar3d-canvas" aria-label="专属小人 3D 预览"></canvas>' +
          '<div class="avatar3d-tip">按住拖动 · 360° 查看</div>';
        canvas = $('create-avatar-canvas');
      }
      var ok = false;
      if (canvas) ok = SC.initMascotPreview(canvas, cdef);
      if (!ok) { box.innerHTML = bigAvatarSvg(cdef); } // 无 WebGL 环境回退 2D 头像
    }
    var cn = $('color-name');
    if (cn) cn.textContent = cdef.name;
  }
  function renderColorRow() {
    var used = {};
    setup.players.forEach(function (d) { used[d.colorId] = true; });
    var row = $('color-row');
    if (!row) return;
    row.innerHTML = '';
    C.playerColors.forEach(function (cdef) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'color-btn' + (setup.pickColor === cdef.id ? ' selected' : '');
      b.style.background = cdef.hex;
      b.title = cdef.name + (used[cdef.id] ? '（已被选择）' : '');
      b.disabled = !!used[cdef.id];
      b.addEventListener('click', function () {
        setup.pickColor = cdef.id;
        renderColorRow();
      });
      row.appendChild(b);
    });
    updateCreateAvatar();
  }
  function renderCreateStep() {
    var used = {};
    setup.players.forEach(function (d) { used[d.colorId] = true; });
    var prog = $('create-progress');
    if (prog) prog.textContent = (setup.step + 1) + ' / ' + setup.count;
    var nameInput = $('create-name');
    if (nameInput) {
      nameInput.value = '';
      nameInput.placeholder = '玩家' + (setup.step + 1);
    }
    if (!setup.pickColor || used[setup.pickColor]) {
      setup.pickColor = null;
      for (var i = 0; i < C.playerColors.length; i++) {
        if (!used[C.playerColors[i].id]) { setup.pickColor = C.playerColors[i].id; break; }
      }
    }
    renderColorRow();
    var nx = $('btn-create-next');
    if (nx) nx.textContent = (setup.step === setup.count - 1) ? '开始游戏' : '确认，下一位';
    setTimeout(function () { try { nameInput.focus(); } catch (e) { /* ignore */ } }, 60);
  }
  function confirmCreate() {
    if (!setup.count || setup.step >= setup.count) return;
    var nameInput = $('create-name');
    var name = (nameInput && nameInput.value ? nameInput.value : '').trim();
    if (!name) name = '玩家' + (setup.step + 1);
    if (name.length > 8) name = name.slice(0, 8);
    var cid = setup.pickColor;
    if (!cid) return;
    var names = setup.players.map(function (d) { return d.name; });
    if (names.indexOf(name) >= 0) {
      var baseName = name.slice(0, 6), k = 2;
      while (names.indexOf(baseName + k) >= 0) k++;
      name = baseName + k;
    }
    setup.players.push({ name: name, colorId: cid });
    setup.step++;
    if (setup.step >= setup.count) {
      startNewGame(setup.players.slice());
    } else {
      setup.pickColor = null;
      renderCreateStep();
    }
  }

  function startNewGame(defs) {
    if (ONLINE && ONLINE.isOnline && ONLINE.isOnline()) ONLINE.leave();
    var settings = {
      startCash: clampInt(draftSettings.startCash, 5000, 50000, C.startCash),
      timed: !!draftSettings.timed,
      durationMin: clampInt(draftSettings.durationMin, 10, 180, 45),
      truthPunish: draftSettings.truthPunish === true
    };
    saveDraftSettings();
    pendingPunish = [];
    endState = null;
    SC.disposeMascotPreview();
    emoteCooldownUntil = {};
    clearEmoteBubbles();
    state = newState(defs, settings);
    busy = false;
    closeModal();
    clearNotices();
    enterGameView();
    SC.refreshAll(state);
    if (window.AUDIO) AUDIO.setBgm('bgm_game');
    if (window.AUDIO) AUDIO.sfx('start');
    renderAll();
    renderLogDock();
    toast('游戏开始！' + state.players[0].name + ' 先手', 'good');
    beginTurnFlow();
  }

  function restoreGame() {
    var s = readSave();
    if (!s) { toast('没有找到可以继续的存档', 'info'); updateContinueButton(); return; }
    state = s;
    pendingPunish = [];
    endState = null;
    busy = false;
    closeModal();
    clearNotices();
    enterGameView();
    SC.refreshAll(state);
    if (window.AUDIO) AUDIO.setBgm('bgm_game');
    renderAll();
    if (state.stage === 'start') {
      beginTurnFlow();
    } else {
      SC.setActive(state.current);
      setBusy(false);
      var p = state.players[state.current];
      setStatus('轮到 ' + p.name + ' 掷骰子');
      updateButtons();
      toast('已读取存档，继续上一局', 'good');
    }
  }

  /* ============================================================
     底栏按钮回调
     ============================================================ */
  function resetStatusAfterAction() {
    if (state && !state.over) {
      var p = state.players[state.current];
      setStatus('轮到 ' + p.name + ' 掷骰子');
    }
  }
  async function onBuildClick() {
    if (!state || state.over || busy) return;
    if (state.stage !== 'roll') return;
    var p = state.players[state.current];
    if (p.blocked) { toast('本回合被禁止建造', 'bad'); return; }
    toast('只有停到自己的地块后才会弹出可建造提示；每次停留只能建造或升级当前地块 1 次，不能给其他自有地块建造。', 'info');
  }
  async function onItemsClick() {
    if (!state || state.over || busy) return;
    if (state.stage !== 'roll') return;
    setBusy(true);
    try { await openItemsModal(state.current); }
    catch (e) { console.error(e); }
    if (state && !state.over) { setBusy(false); resetStatusAfterAction(); }
  }
  function openItemsModal(pid) {
    return new Promise(function (resolve) {
      function render() {
        var p = state.players[pid];
        if (!p) { closeModal(); resolve(); return; }
        var html = '<div class="m-head"><div><h3 class="m-title">道具背包</h3>' +
          '<p class="m-sub">' + esc(p.name) + ' · 现金 ¥' + fmt(p.cash) + ' · 停在自己建造的「科研所」上每次支付 ¥' + fmt(C.researchFee || 0) + ' 研发经费可随机获得 1 张道具卡</p></div>' +
          '<button class="m-close" data-act="close" aria-label="关闭">×</button></div><div class="m-body">';
        var any = false;
        html += '<div class="item-list">';
        C.itemCards.forEach(function (ic) {
          var n = itemCount(pid, ic.id);
          if (!n) return;
          any = true;
          var usableNow = (ic.id === 'lucky' || ic.id === 'double' || ic.id === 'bomb' || ic.id === 'taxFree' || ic.id === 'boost' || ic.id === 'swap');
          var op = '';
          if (usableNow) op = '<button class="mini-btn primary" data-use="' + ic.id + '">使用</button>';
          else if (ic.id === 'bail') op = '<span class="item-hint">入狱时弹窗可选使用</span>';
          else if (ic.id === 'cash') op = '<span class="item-hint">下次强制扣款时自动使用，改为等额加钱</span>';
          else if (ic.id === 'freeRent') op = '<span class="item-hint">停在他人地产付费用时弹窗可选使用</span>';
          else if (ic.id === 'medical') op = '<span class="item-hint">受伤送医时自动使用，免 1000 元救护车费</span>';
          html += '<div class="item-row"><span class="item-ico" style="background:' + ic.color + '">' + ic.short + '</span>' +
            '<div class="item-main"><div class="item-name">' + ic.name + ' ×' + n + '</div><div class="item-desc">' + ic.desc + '</div></div>' +
            '<div class="item-op">' + op + '</div></div>';
        });
        html += '</div>';
        if (!any) html += '<p class="m-note">背包还是空的。停在自己建造的「科研所」上可支付研发经费随机获得道具卡，停在「道具商店」可以用现金购买。</p>';
        if (p.buffs && p.buffs.double) html += '<p class="m-note tone-good">当前效果：下一次掷骰的移动步数 ×2（已生效，掷骰后消耗）。</p>';
        if (p.buffs && p.buffs.boost) html += '<p class="m-note tone-good">当前效果：下一次掷骰的移动步数额外 +' + p.buffs.boost + ' 步（已生效，掷骰后消耗）。</p>';
        if (p.buffs && p.buffs.taxFree) html += '<p class="m-note tone-good">当前效果：下一次缴纳税金 / 罚款全额免除（已生效，触发后消耗）。</p>';
        if (itemCount(pid, 'cash') > 0) html += '<p class="m-note tone-good">持有财运卡 ×' + itemCount(pid, 'cash') + '：下一次强制扣款（过路费 / 餐费 / 税金 / 罚款 / 救护车费等）自动触发，本次应付款改为等额加钱。</p>';
        if (p.forceRoll != null) html += '<p class="m-note tone-good">当前效果：下一次掷骰将固定为 ' + p.forceRoll + ' 点（已生效，掷骰后消耗）。</p>';
        var bombs = 0;
        Object.keys(state.mines || {}).forEach(function (k) { if (state.mines[k] && state.mines[k].owner === pid) bombs++; });
        if (bombs > 0) html += '<p class="m-note tone-bad">地图上你埋下的地雷：' + bombs + ' 颗（任意玩家第一个停留即触发）。</p>';
        html += '</div><div class="m-actions"><button class="btn btn-primary" data-act="close">关闭</button></div>';
        var card = openModalShell(html, { cls: 'modal-items' });
        var closes = card.querySelectorAll('[data-act="close"]');
        for (var i = 0; i < closes.length; i++) {
          closes[i].addEventListener('click', function () { closeModal(); resolve(); });
        }
        var useBtns = card.querySelectorAll('button[data-use]');
        for (var j = 0; j < useBtns.length; j++) {
          useBtns[j].addEventListener('click', function (ev) {
            var id = ev.currentTarget.getAttribute('data-use');
            useItemNow(pid, id).then(function () {
              if (!state || state.over) { closeModal(); resolve(); return; }
              render();
            }, function (err) { console.error(err); });
          });
        }
      }
      render();
    });
  }
  async function useItemNow(pid, id) {
    var p = state.players[pid];
    if (!p || p.bankrupt) return false;
    if (state.stage !== 'roll') { toast('只能在自己掷骰前的准备阶段使用道具', 'info'); return false; }
    if (itemCount(pid, id) <= 0) return false;
    if (id === 'double') {
      consumeItem(pid, id);
      if (!p.buffs) p.buffs = {};
      p.buffs.double = 1;
      if (window.AUDIO) AUDIO.sfx('item');
      toast(p.name + ' 使用双倍骰：下一次掷骰的移动步数 ×2！', 'good');
      renderPlayersPanel();
      saveState();
      return true;
    }
    if (id === 'boost') {
      var boostDef = C.itemById('boost') || { bonus: 2 };
      consumeItem(pid, id);
      if (!p.buffs) p.buffs = {};
      p.buffs.boost = boostDef.bonus || 2;
      if (window.AUDIO) AUDIO.sfx('item');
      toast(p.name + ' 使用顺风卡：下一次掷骰移动步数额外 +' + p.buffs.boost + ' 步！', 'good');
      renderPlayersPanel();
      saveState();
      return true;
    }
    if (id === 'taxFree') {
      consumeItem(pid, id);
      if (!p.buffs) p.buffs = {};
      p.buffs.taxFree = 1;
      if (window.AUDIO) AUDIO.sfx('item');
      toast(p.name + ' 使用免税卡：下一次缴纳税金 / 罚款时自动全额免除！', 'good');
      renderPlayersPanel();
      saveState();
      return true;
    }
    if (id === 'bomb') {
      if (!state.mines) state.mines = {};
      if (state.mines[p.pos]) { toast('当前位置已经有地雷了，先离开这里再埋新的吧', 'info'); return false; }
      consumeItem(pid, id);
      state.mines[p.pos] = { owner: pid, t: Date.now() };
      SC.setMine(p.pos, pid);
      if (window.AUDIO) AUDIO.sfx('item');
      toast(p.name + ' 在当前位置埋下了一颗地雷！之后第一个停留在此格的玩家会被炸伤送进菜狗医院', 'bad');
      renderPlayersPanel();
      saveState();
      return true;
    }
    if (id === 'swap') {
      var others = state.players.filter(function (x) { return !x.bankrupt && x.id !== pid; });
      if (!others.length) { toast('没有其他可以交换位置的玩家', 'info'); return false; }
      var swapBtns = others.map(function (x) {
        var td = C.BOARD[x.pos];
        return { label: esc(x.name) + ' · ' + esc(td ? td.name : ('第 ' + x.pos + ' 格')), value: 'swap_' + x.id, cls: 'btn-ghost grow' };
      });
      swapBtns.push({ label: '取消', value: 'cancel', cls: 'btn-ghost' });
      var pick = await showModal({
        kicker: '道具卡 · 换位卡',
        title: '选择和谁交换位置',
        sub: '交换后不会触发新位置的落点事件',
        body: '<p class="m-note">' + esc(p.name) + ' 当前在「' + esc(C.BOARD[p.pos].name) + '」。选择一名玩家交换棋子位置；若对方和你同格，则不会生效。</p>',
        buttons: swapBtns
      });
      if (!pick || pick === 'cancel') return false;
      if (itemCount(pid, id) <= 0) return false;
      var targetId = Number(String(pick).replace('swap_', ''));
      var tp = state.players[targetId];
      if (!tp || tp.bankrupt || state.over) return false;
      if (tp.pos === p.pos) { toast('你们已经在同一格了，不需要换位', 'info'); return false; }
      consumeItem(pid, id);
      var myOldPos = p.pos, hisOldPos = tp.pos;
      p.pos = hisOldPos;
      tp.pos = myOldPos;
      if (ONLINE && ONLINE.isHost && ONLINE.isHost()) {
        if (ONLINE.broadcastPath) { ONLINE.broadcastPath(pid, [p.pos]); ONLINE.broadcastPath(targetId, [tp.pos]); }
      }
      SC.layoutTokens(state.players, true);
      if (window.AUDIO) AUDIO.sfx('item');
      toast(p.name + ' 使用换位卡，与 ' + tp.name + ' 交换了位置！', 'good');
      renderPlayersPanel();
      saveState();
      return true;
    }
    if (id === 'lucky') {
      var v = await promptNumber({
        title: '遥控骰 · 指定点数',
        label: esc(p.name) + ' 下一次掷骰的总点数（2 ~ 12）',
        min: 2, max: 12, value: 7, step: 1,
        note: '使用后，下一次掷骰的两枚骰子会自动凑出这个总点数（骰子动画照常滚动后停下）。'
      });
      if (v == null) return false;
      if (itemCount(pid, id) <= 0) return false;
      consumeItem(pid, id);
      p.forceRoll = v;
      if (window.AUDIO) AUDIO.sfx('item');
      toast(p.name + ' 使用遥控骰：下一次掷骰固定 ' + v + ' 点！', 'good');
      renderPlayersPanel();
      saveState();
      return true;
    }
    return false;
  }
  async function onAssetsClick() {
    if (!state || state.over || busy) return;
    if (state.stage !== 'roll') return;
    setBusy(true);
    try { await openAssetModal(state.current); }
    catch (e) { console.error(e); }
    if (state && !state.over) { setBusy(false); resetStatusAfterAction(); }
  }
  async function onTradeClick() {
    if (!state || state.over || busy) return;
    if (state.stage !== 'roll') return;
    var p = state.players[state.current];
    if (p.blocked) { toast('本回合被禁止交易', 'bad'); return; }
    setBusy(true);
    try { await openTradeModal(state.current); }
    catch (e) { console.error(e); }
    if (state && !state.over) { setBusy(false); resetStatusAfterAction(); }
  }
  function onNewGameClick() {
    var s = readSave();
    if (s) {
      var cur = s.players[s.current] || s.players[0];
      showModal({
        title: '已有存档',
        sub: '继续上一局，还是重新开一局？',
        body: '<p>开始新游戏会覆盖当前存档（' + esc(cur.name) + ' · 第 ' + (s.round || 1) + ' 轮）。</p>',
        buttons: [
          { label: '继续上一局', value: 'continue', cls: 'btn-primary grow' },
          { label: '重新开始（覆盖存档）', value: 'new', cls: 'btn-ghost grow' },
          { label: '取消', value: 'cancel', cls: 'btn-ghost' }
        ]
      }).then(function (v) {
        if (v === 'continue') restoreGame();
        else if (v === 'new') showScreen('screen-count');
      });
    } else {
      showScreen('screen-count');
    }
  }

  /* ============================================================
     联机房间：创建 / 加入 / 等待室 / 开始对局
     ============================================================ */
  function showRoomError(msg) {
    var el = $('room-error');
    if (!el) return;
    if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
    el.textContent = msg;
    el.classList.remove('hidden');
  }
  function renderRoomColorRow() {
    var row = $('room-color-row');
    if (!row) return;
    row.innerHTML = '';
    C.playerColors.forEach(function (cdef) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'color-btn' + (roomPickColor === cdef.id ? ' selected' : '');
      b.style.background = cdef.hex;
      b.title = cdef.name;
      b.setAttribute('aria-label', cdef.name);
      b.addEventListener('click', function () {
        roomPickColor = cdef.id;
        renderRoomColorRow();
      });
      row.appendChild(b);
    });
    var cn = $('room-color-name');
    if (cn) cn.textContent = getColor({ colorId: roomPickColor }).name;
  }
  function openRoomSetup(mode) {
    if (!ONLINE || !ONLINE.isAvailable || !ONLINE.isAvailable()) {
      toast('联机组件加载失败，请刷新页面后重试', 'bad');
      return;
    }
    if (ONLINE.isOnline && ONLINE.isOnline()) ONLINE.leave();
    roomMode = mode === 'join' ? 'join' : 'create';
    roomBusy = false;
    roomMembers = [];
    roomPickColor = C.playerColors[0] ? C.playerColors[0].id : 'red';
    showRoomError('');
    var title = $('room-setup-title'), sub = $('room-setup-sub'), btn = $('btn-room-submit');
    if (title) title.textContent = roomMode === 'create' ? '创建房间' : '加入房间';
    if (sub) sub.textContent = roomMode === 'create'
      ? '填好昵称和颜色，系统会生成一个 6 位数字房间码，发给好友即可联机。'
      : '输入房主发来的 6 位数字房间码，再选好昵称和颜色即可加入对局。';
    if (btn) { btn.textContent = roomMode === 'create' ? '生成房间码并创建' : '加入房间'; btn.disabled = false; }
    var codeField = $('room-code-field');
    if (codeField) codeField.classList.toggle('hidden', roomMode !== 'join');
    var codeInput = $('room-code-input'); if (codeInput) codeInput.value = '';
    var punishField = $('room-punish-field');
    if (punishField) punishField.classList.toggle('hidden', roomMode !== 'create');
    var punishChk = $('room-punish');
    if (punishChk) punishChk.checked = draftSettings.truthPunish === true;
    var nick = $('room-nickname'); if (nick) nick.value = '';
    renderRoomColorRow();
    showScreen('screen-room-setup');
    setTimeout(function () { try { (roomMode === 'join' ? codeInput : nick).focus(); } catch (e) { /* ignore */ } }, 80);
  }
  function roomColorDuplicates(list) {
    var byColor = {};
    (list || []).forEach(function (m) {
      if (!m || m.connected === false) return;
      var cid = m.colorId || 'red';
      (byColor[cid] = byColor[cid] || []).push(m);
    });
    var dup = {};
    Object.keys(byColor).forEach(function (cid) { if (byColor[cid].length > 1) dup[cid] = byColor[cid]; });
    return dup;
  }
  function changeRoomColor(cid) {
    if (!ONLINE || !ONLINE.isOnline || !ONLINE.isOnline()) return;
    roomPickColor = cid;
    if (ONLINE.recolor) ONLINE.recolor(cid);
    else renderRoomWait();
  }
  function renderRoomWait() {
    var codeEl = $('room-code-display');
    if (codeEl) codeEl.textContent = (ONLINE && ONLINE.getCode && ONLINE.getCode()) || '------';
    roomMembers = (ONLINE && ONLINE.getMembers) ? ONLINE.getMembers() : [];
    var host = !!(ONLINE && ONLINE.isHost && ONLINE.isHost());
    var mySlot = (ONLINE && ONLINE.getMySlot) ? ONLINE.getMySlot() : 0;
    var connected = roomMembers.filter(function (m) { return m.connected !== false; }).length;
    var dupMap = roomColorDuplicates(roomMembers);
    var dupCount = Object.keys(dupMap).length;
    var cnt = $('room-member-count');
    if (cnt) cnt.textContent = connected + ' / ' + (ONLINE && ONLINE.MAX_PLAYERS ? ONLINE.MAX_PLAYERS : 6);
    var box = $('room-members');
    if (box) {
      var html = '';
      roomMembers.forEach(function (m) {
        var cdef = getColor({ colorId: m.colorId });
        var off = m.connected === false;
        var isDup = !off && !!dupMap[m.colorId];
        html += '<div class="rm-row' + (m.host ? ' host' : '') + (off ? ' offline' : '') + (isDup ? ' dup' : '') + (m.slot === mySlot ? ' me' : '') + '">' +
          '<span class="rm-avatar" style="background:' + cdef.light + '">' + avatarSvg(cdef) + '</span>' +
          '<span class="rm-name">' + esc(m.name) + '</span>' +
          '<span class="rm-color-tag" style="--cc:' + cdef.hex + '"><i></i>' + esc(cdef.name) + '</span>' +
          (m.slot === mySlot ? '<span class="rm-tag me">我</span>' : '') +
          (m.host ? '<span class="rm-tag">房主</span>' : '') +
          (isDup ? '<span class="rm-tag dup">颜色重复</span>' : '') +
          (off ? '<span class="rm-tag off">掉线</span>' : '') +
        '</div>';
      });
      box.innerHTML = html;
    }
    // 等待室临时改色（6 个颜色都可临时选择，方便解决重复颜色冲突）
    var mine = null;
    roomMembers.forEach(function (m) { if (m.slot === mySlot) mine = m; });
    if (mine) roomPickColor = mine.colorId;
    var cbox = $('room-wait-colors');
    if (cbox) {
      cbox.innerHTML = '';
      C.playerColors.forEach(function (cdef) {
        var b = document.createElement('button');
        b.type = 'button';
        var dupByOthers = false;
        roomMembers.forEach(function (m) {
          if (!m || m.connected === false || m.slot === mySlot) return;
          if (m.colorId === cdef.id) dupByOthers = true;
        });
        b.className = 'color-btn' + (roomPickColor === cdef.id ? ' selected' : '') + (dupByOthers ? ' taken' : '');
        b.style.background = cdef.hex;
        b.title = cdef.name + (dupByOthers ? '（其他玩家也在使用，选择前请确认对方会改色）' : '');
        b.setAttribute('aria-label', cdef.name);
        b.addEventListener('click', function () { changeRoomColor(cdef.id); });
        cbox.appendChild(b);
      });
    }
    var warn = $('room-color-warn');
    if (warn) {
      if (dupCount > 0) {
        var parts = Object.keys(dupMap).map(function (cid) {
          var cname = getColor({ colorId: cid }).name;
          var names = dupMap[cid].map(function (m) { return m.name; }).join('、');
          return names + ' 都选了「' + cname + '」';
        });
        warn.textContent = '颜色重复：' + parts.join('；') + '。请点击上方色块临时更改颜色，全部颜色唯一后才能开始游戏。';
        warn.classList.remove('hidden');
      } else {
        warn.textContent = '';
        warn.classList.add('hidden');
      }
    }
    var hint = $('room-wait-hint');
    var startBtn = $('btn-room-start');
    if (startBtn) {
      if (host) {
        startBtn.classList.remove('hidden');
        if (dupCount > 0) {
          startBtn.disabled = true;
          startBtn.textContent = '颜色重复 · 请先临时改色';
        } else if (connected < 2) {
          startBtn.disabled = true;
          startBtn.textContent = '等待至少 2 人加入';
        } else {
          startBtn.disabled = false;
          startBtn.textContent = '开始游戏（' + connected + ' 人）';
        }
      } else {
        startBtn.classList.add('hidden');
      }
    }
    if (hint) {
      if (dupCount > 0) hint.textContent = '有玩家颜色重复，请先在上方临时更改颜色，颜色全部不同后才能开始游戏';
      else if (host) hint.textContent = connected < 2 ? '把房间码发给好友，至少 2 人即可开始（最多 6 人）' : '成员已就位，点击「开始游戏」进入对局';
      else hint.textContent = '等待房主开始游戏…（房间满 6 人后无法再加入）';
    }
  }
  function submitRoomSetup() {
    if (roomBusy) return;
    showRoomError('');
    var nameInput = $('room-nickname');
    var name = (nameInput && nameInput.value ? nameInput.value : '').trim().slice(0, 8);
    if (!name) name = roomMode === 'create' ? '房主' : ('玩家' + Math.floor(10 + Math.random() * 89));
    var colorId = roomPickColor;
    if (!colorId) { showRoomError('请选择一个小人颜色'); return; }
    if (roomMode === 'create') {
      var pchk = $('room-punish');
      draftSettings.truthPunish = pchk ? !!pchk.checked : false;
      saveDraftSettings();
    }
    var code = '';
    if (roomMode === 'join') {
      var codeInput = $('room-code-input');
      code = (codeInput && codeInput.value ? codeInput.value : '').replace(/\D/g, '');
      if (!/^\d{6}$/.test(code)) { showRoomError('请输入 6 位数字房间码（例如 384920）'); return; }
    }
    if (!ONLINE || !ONLINE.isAvailable || !ONLINE.isAvailable()) { showRoomError('联机组件加载失败，请刷新页面后重试'); return; }
    roomBusy = true;
    var btn = $('btn-room-submit');
    if (btn) { btn.disabled = true; btn.textContent = roomMode === 'create' ? '正在创建房间…' : '正在连接房间…'; }
    var cb = function (err, res) {
      roomBusy = false;
      if (btn) btn.disabled = false;
      if (err) {
        if (btn) btn.textContent = roomMode === 'create' ? '生成房间码并创建' : '加入房间';
        showRoomError(err.error || '连接失败，请重试');
        return;
      }
      roomMembers = ONLINE.getMembers();
      renderRoomWait();
      showScreen('screen-room-wait');
      if (window.AUDIO) AUDIO.sfx('click');
    };
    if (roomMode === 'create') ONLINE.createRoom({ name: name, colorId: colorId }, cb);
    else ONLINE.joinRoom({ code: code, name: name, colorId: colorId }, cb);
  }
  function copyRoomCode() {
    var code = (ONLINE && ONLINE.getCode && ONLINE.getCode()) || '';
    if (!code) return;
    var btn = $('btn-copy-code');
    function done(ok) {
      if (!btn) return;
      var old = btn.textContent;
      btn.textContent = ok ? '已复制' : '复制失败';
      setTimeout(function () { btn.textContent = old; }, 1500);
    }
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = code; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        done(ok);
      } catch (e) { done(false); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(function () { done(true); }, fallback);
    } else fallback();
  }
  function leaveRoomWait() {
    if (ONLINE && ONLINE.leave) ONLINE.leave();
    roomMembers = [];
    showScreen('screen-home');
    buildLobbyScene();
    updateContinueButton();
  }

  function startOnlineHostGame() {
    if (!ONLINE || !ONLINE.isHost || !ONLINE.isHost()) return;
    if (!state) {
      roomMembers = ONLINE.getMembers();
      var list = roomMembers.filter(function (m) { return m.connected !== false; }).sort(function (a, b) { return a.slot - b.slot; });
      if (list.length < 2) { toast('至少需要 2 名玩家才能开始游戏', 'info'); return; }
      if (Object.keys(roomColorDuplicates(list)).length > 0) {
        renderRoomWait();
        toast('有玩家颜色重复，请先在等待室临时更改颜色，颜色全部不同后才能开始游戏', 'bad');
        return;
      }
      var defs = list.map(function (m) { return { name: m.name, colorId: m.colorId }; });
      var settings = {
        startCash: clampInt(draftSettings.startCash, 5000, 50000, C.startCash),
        timed: !!draftSettings.timed,
        durationMin: clampInt(draftSettings.durationMin, 10, 180, 45),
        truthPunish: draftSettings.truthPunish === true
      };
      saveDraftSettings();
      pendingPunish = [];
      endState = null;
      SC.disposeMascotPreview();
      emoteCooldownUntil = {};
      clearEmoteBubbles();
      state = newState(defs, settings);
      busy = false;
      closeModal();
      var lr = $('local-modal-root'); if (lr) { lr.classList.add('hidden'); lr.innerHTML = ''; }
      activeLocalModal = false; modalOpen = false;
      clearNotices();
      enterGameView();
      SC.refreshAll(state);
      if (window.AUDIO) { AUDIO.setBgm('bgm_game'); AUDIO.sfx('start'); }
      renderAll();
      ONLINE.resetLogs();
      ONLINE.broadcastStart(state, []);
      renderLogDock();
      toast('游戏开始！' + state.players[0].name + ' 先手', 'good');
      beginTurnFlow();
    }
  }

  function handleRemoteStart(msg) {
    if (!ONLINE || ONLINE.isGuest() === false || !msg || !msg.state) return;
    closeModal();
    var lr = $('local-modal-root'); if (lr) { lr.classList.add('hidden'); lr.innerHTML = ''; }
    activeLocalModal = false; modalOpen = false;
    clearNotices();
    pendingPunish = [];
    endState = null;
    if (msg.state.settings) {
      if (msg.state.settings.settingsV === undefined) { msg.state.settings.truthPunish = false; msg.state.settings.settingsV = 2; }
      else if (typeof msg.state.settings.truthPunish !== 'boolean') msg.state.settings.truthPunish = false;
    }
    if (!msg.state.seenTips) msg.state.seenTips = {};
    if (!msg.state.mines || typeof msg.state.mines !== 'object') msg.state.mines = {};
    (msg.state.players || []).forEach(function (pl) {
      if (pl && pl.items && typeof pl.items === 'object') Object.keys(pl.items).forEach(function (itemId) { if (!C.itemById(itemId)) delete pl.items[itemId]; });
    });
    state = msg.state;
    emoteCooldownUntil = {};
    clearEmoteBubbles();
    busy = false;
    guestLockUntil = 0;
    SC.disposeMascotPreview();
    enterGameView();
    SC.refreshAll(state);
    SC.setActive(state.current);
    if (window.AUDIO) { AUDIO.setBgm('bgm_game'); AUDIO.sfx('start'); }
    if (ONLINE.mergeLogs) ONLINE.mergeLogs(msg.logs || []);
    renderAll();
    renderLogDock();
    var p = state.players[state.current];
    setStatus(state.current === ONLINE.getMySlot() ? ('轮到 ' + p.name + ' 掷骰子') : ('等待 ' + p.name + ' 操作…'));
    updateButtons();
  }

  function handleRemoteState(msg) {
    if (!ONLINE || !ONLINE.isGuest() || !msg || !msg.state) return;
    var ns = msg.state;
    if (ns.settings) {
      if (ns.settings.settingsV === undefined) { ns.settings.truthPunish = false; ns.settings.settingsV = 2; }
      else if (typeof ns.settings.truthPunish !== 'boolean') ns.settings.truthPunish = false;
    }
    if (!ns.seenTips) ns.seenTips = {};
    if (!ns.mines || typeof ns.mines !== 'object') ns.mines = {};
    (ns.players || []).forEach(function (pl) {
      if (pl && pl.items && typeof pl.items === 'object') Object.keys(pl.items).forEach(function (itemId) { if (!C.itemById(itemId)) delete pl.items[itemId]; });
    });
    if (!state) {
      handleRemoteStart({ state: ns, logs: (ONLINE.getLogs ? ONLINE.getLogs() : []) });
      return;
    }
    if (ns.over) {
      var wasOver = state.over;
      state = ns;
      if (!wasOver || $('endscreen').classList.contains('hidden')) {
        closeModal();
        var lr = $('local-modal-root'); if (lr) { lr.classList.add('hidden'); lr.innerHTML = ''; }
        activeLocalModal = false; modalOpen = false;
        renderPlayersPanel();
        renderTopbar();
        updateButtons();
        renderLogDock();
        if (window.AUDIO) AUDIO.sfx('win');
        showEndScreen(ns.overInfo);
      }
      return;
    }
    var old = state;
    var sameCount = old.players && ns.players && old.players.length === ns.players.length;
    if (!sameCount) {
      state = ns;
      SC.refreshAll(state);
    } else {
      // 只更新发生变化的格子，避免每次快照重绘所有贴图
      for (var i = 0; i < C.BOARD.length; i++) {
        if (C.BOARD[i].type !== 'property') continue;
        var ot = old.tiles[i] || {}, nt = ns.tiles[i] || {};
        if (ot.owner !== nt.owner || ot.build !== nt.build || ot.level !== nt.level || !!ot.mortgaged !== !!nt.mortgaged || (ot.punishMortgaged || 0) !== (nt.punishMortgaged || 0)) {
          SC.updateTile(i, nt, ns.players, false);
        }
      }
      for (var pi = 0; pi < ns.players.length; pi++) {
        if (old.players[pi] && !!old.players[pi].bankrupt !== !!ns.players[pi].bankrupt) {
          SC.setTokenVisible(pi, !ns.players[pi].bankrupt);
        }
      }
      // 同步地雷变化
      var om = old.mines || {}, nm = ns.mines || {};
      for (var mi = 0; mi < C.BOARD.length; mi++) {
        var oo = om[mi] ? om[mi].owner : null;
        var no = nm[mi] ? nm[mi].owner : null;
        if (oo !== no) SC.setMine(mi, no);
      }
      state = ns;
      SC.layoutTokens(state.players, true);
      SC.setActive(state.current);
    }
    guestLockUntil = 0;
    renderAll();
    renderLogDock();
    refreshModalReadOnly();
    var actSlot = currentActorSlot();
    var actP = state.players[actSlot];
    if (actP) setStatus(actSlot === ONLINE.getMySlot() ? ('轮到 ' + actP.name + ' 掷骰子') : ('等待 ' + actP.name + ' 操作…'));
    updateButtons();
  }

  function handleRemoteDice(d1, d2) {
    if (!ONLINE || !ONLINE.isGuest()) return;
    if (window.AUDIO) AUDIO.sfx('dice');
    if (SCENE_READY && window.Scene3D && window.Scene3D.rollDice3D) {
      try { window.Scene3D.rollDice3D(Number(d1) || 1, Number(d2) || 1); } catch (e) { /* ignore */ }
    }
  }
  function handleRemotePath(slot, path) {
    if (!ONLINE || !ONLINE.isGuest() || !Array.isArray(path) || !path.length) return;
    SC.animateTokenPath(Number(slot), path);
  }

  /* ---------- 房主接收客人操作意图 / 弹窗交互 ---------- */
  function handleHostIntent(payload) {
    if (!ONLINE || !ONLINE.isHost() || !state || state.over || !payload) return;
    if (payload.slot !== state.current) return;
    if (modalActorSlot != null) return;
    if (busy || modalOpen) return;
    var a = payload.action;
    if (a === 'roll') { if (state.stage === 'roll') onRollClick(); }
    else if (a === 'surrender') { if (state.stage === 'roll') performSurrender(payload.slot); }
    else if (a === 'build') onBuildClick();
    else if (a === 'items') onItemsClick();
    else if (a === 'assets') onAssetsClick();
    else if (a === 'trade') onTradeClick();
  }
  function pathFrom(root, el) {
    var path = [], cur = el, guard = 0;
    while (cur && cur !== root && guard++ < 80) {
      var parent = cur.parentNode;
      if (!parent) return null;
      var idx = -1;
      for (var i = 0; i < parent.children.length; i++) if (parent.children[i] === cur) { idx = i; break; }
      if (idx < 0) return null;
      path.unshift(idx);
      cur = parent;
    }
    return cur === root ? path : null;
  }
  function resolvePath(root, path) {
    if (!root || !Array.isArray(path)) return null;
    var cur = root;
    for (var i = 0; i < path.length; i++) {
      var idx = path[i];
      if (!cur.children || idx < 0 || idx >= cur.children.length) return null;
      cur = cur.children[idx];
    }
    return cur;
  }
  function handleHostModalAction(payload) {
    if (!ONLINE || !ONLINE.isHost() || !payload || !Array.isArray(payload.path)) return;
    if (!state || state.over || payload.slot !== currentActorSlot()) return;
    var root = $('modal-root');
    if (!root || root.classList.contains('hidden')) return;
    var el = resolvePath(root, payload.path);
    if (!el) return;
    var target = el.closest ? (el.closest('button, [role="button"], [data-act], [data-idx], [data-use], [data-btype], [data-pick], [data-bid], .m-close, .draw-start, .draw-ok') || el) : el;
    if (target && target.disabled) return;
    hostReplayAction = true;
    try { target.click(); } catch (e) { console.error('[online modal click]', e); } finally { hostReplayAction = false; }
  }
  function handleHostModalInput(payload) {
    if (!ONLINE || !ONLINE.isHost() || !payload || !Array.isArray(payload.path)) return;
    if (!state || state.over || payload.slot !== currentActorSlot()) return;
    var root = $('modal-root');
    if (!root || root.classList.contains('hidden')) return;
    var el = resolvePath(root, payload.path);
    if (!el) return;
    hostReplayAction = true;
    try {
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = !!payload.checked;
      else if (payload.value != null) el.value = payload.value;
      var evName = payload.ev === 'change' ? 'change' : 'input';
      el.dispatchEvent(new Event(evName, { bubbles: true }));
    } catch (e) { console.error('[online modal input]', e); } finally { hostReplayAction = false; }
  }

  /* ---------- 弹窗镜像 ---------- */
  function handleRemoteModal(payload) {
    if (!ONLINE || !ONLINE.isGuest() || !payload) return;
    var root = $('modal-root');
    if (!root) return;
    if (payload.open) {
      var nextActor = (payload.actorSlot != null && isFinite(Number(payload.actorSlot))) ? Number(payload.actorSlot) : null;
      var actorChanged = mirroredActorSlot !== nextActor;
      mirroredActorSlot = nextActor;
      if (!root.classList.contains('hidden') && root.innerHTML === payload.html) {
        if (actorChanged) { refreshModalReadOnly(); updateButtons(); }
        return;
      }
      root.innerHTML = payload.html;
      root.classList.remove('hidden');
    } else {
      mirroredActorSlot = null;
      if (root.classList.contains('hidden') && !root.innerHTML) {
        modalOpen = activeLocalModal;
        refreshModalReadOnly();
        updateButtons();
        return;
      }
      root.innerHTML = '';
      root.classList.add('hidden');
    }
    modalOpen = activeLocalModal || !root.classList.contains('hidden');
    refreshModalReadOnly();
    updateButtons();
  }
  function scheduleModalMirror() {
    if (!ONLINE || !ONLINE.isHost || !ONLINE.isHost() || !state) return;
    clearTimeout(modalMirrorTimer);
    modalMirrorTimer = setTimeout(function () {
      if (!ONLINE || !ONLINE.isHost() || !state) return;
      var root = $('modal-root');
      if (!root) return;
      var open = !root.classList.contains('hidden');
      ONLINE.sendModal(open, root.innerHTML, open ? currentActorSlot() : null);
    }, 18);
  }
  function initModalMirror() {
    if (!ONLINE || modalMirrorObserver) return;
    var root = $('modal-root');
    if (!root || !window.MutationObserver) return;
    modalMirrorObserver = new MutationObserver(function () { scheduleModalMirror(); });
    modalMirrorObserver.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
  }
  function bindGuestModalHooks() {
    var root = $('modal-root');
    if (!root) return;
    root.addEventListener('click', function (ev) {
      if (!ONLINE || !ONLINE.isGuest()) return;
      // 非操作玩家：即使通过键盘/脚本触发，也不能向房主发送任何弹窗操作
      if (isOnlineNonOperator()) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      var t = ev.target;
      if (!t || !t.closest) return;
      if (t.closest('input, textarea, select, label')) return;
      var el = t.closest('button, [role="button"], [data-act], [data-idx], [data-use], [data-btype], [data-pick], [data-bid], .m-close, .draw-start, .draw-ok');
      if (!el || el.disabled) return;
      var path = pathFrom(root, el);
      if (!path || !path.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      ONLINE.sendModalAction(path);
    }, true);
    function pushInput(ev) {
      if (!ONLINE || !ONLINE.isGuest()) return;
      if (isOnlineNonOperator()) return;
      var el = ev.target;
      if (!el || !/INPUT|TEXTAREA|SELECT/.test(el.tagName)) return;
      var path = pathFrom(root, el);
      if (!path || !path.length) return;
      ONLINE.sendModalInput({ path: path, value: el.value, checked: el.checked, ev: ev.type });
    }
    root.addEventListener('input', pushInput, true);
    root.addEventListener('change', pushInput, true);
  }
  function handleHostLeft(msg) {
    var hadGame = !!state;
    leaveToLobby();
    if (window.AUDIO) AUDIO.sfx('step');
    toast(msg || (hadGame ? '房主已离开，房间已关闭' : '房间已关闭'), 'bad');
  }

  /* ---------- 右上角播报 dock / 历史面板 ---------- */
  function logTime(t) {
    try {
      var d = new Date(t || Date.now());
      var h = d.getHours(), m = d.getMinutes();
      return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
    } catch (e) { return '--:--'; }
  }
  function renderLogHistory() {
    var listEl = $('log-history-list');
    if (!listEl) return;
    var logs = (ONLINE && ONLINE.getLogs) ? ONLINE.getLogs() : [];
    if (!logs.length) { listEl.innerHTML = '<div class="lh-empty">暂无播报记录</div>'; return; }
    var html = '';
    logs.slice().reverse().forEach(function (e) {
      html += '<div class="lh-row ' + esc(e.kind || 'info') + '"><span class="lh-time">' + logTime(e.t) + '</span><span class="lh-text">' + esc(e.text) + '</span></div>';
    });
    listEl.innerHTML = html;
  }
  function renderLogDock() {
    var dock = $('log-dock');
    if (!dock) return;
    var onlineNow = !!(ONLINE && ONLINE.isOnline && ONLINE.isOnline());
    var inGame = !!(state && $('hud') && !$('hud').classList.contains('hidden'));
    if (!onlineNow || !inGame) {
      dock.classList.add('hidden');
      var histHide = $('log-history'); if (histHide) histHide.classList.add('hidden');
      return;
    }
    dock.classList.remove('hidden');
    var logs = (ONLINE && ONLINE.getLogs) ? ONLINE.getLogs() : [];
    var latest = $('log-latest');
    if (latest) {
      var last = logs.slice(-3).reverse();
      if (!last.length) latest.innerHTML = '<div class="log-empty">暂无播报，玩家操作会实时显示在这里</div>';
      else {
        var h = '';
        last.forEach(function (e) {
          h += '<div class="log-item ' + esc(e.kind || 'info') + '"><span class="log-t">' + logTime(e.t) + '</span><span class="log-x">' + esc(e.text) + '</span></div>';
        });
        latest.innerHTML = h;
      }
    }
    var cnt = $('log-count');
    if (cnt) cnt.textContent = logs.length + ' / 20';
    var hist = $('log-history');
    if (hist && !hist.classList.contains('hidden')) renderLogHistory();
  }
  function openLogHistory() {
    var hist = $('log-history');
    if (!hist) return;
    renderLogHistory();
    hist.classList.remove('hidden');
  }
  function closeLogHistory() {
    var hist = $('log-history');
    if (hist) hist.classList.add('hidden');
  }

  function installOnlineHandlers() {
    if (!ONLINE || !ONLINE.setHandlers) return;
    ONLINE.setHandlers({
      members: function (list) {
        roomMembers = list || [];
        var wait = $('screen-room-wait');
        if (wait && wait.classList.contains('active')) renderRoomWait();
      },
      error: function (msg) {
        if (state) toast(msg, 'bad');
        else if ($('screen-room-setup') && $('screen-room-setup').classList.contains('active')) showRoomError(msg);
        else toast(msg, 'bad');
      },
      memberLeft: function (m) {
        if (state) toast((m && m.name ? m.name : '一名玩家') + ' 掉线了', 'bad');
      },
      gameStart: handleRemoteStart,
      state: handleRemoteState,
      dice: handleRemoteDice,
      path: handleRemotePath,
      modal: handleRemoteModal,
      log: function (entry) {
        renderLogDock();
        if (entry && entry.text) toast(entry.text, entry.kind || 'info');
      },
      hostLeft: handleHostLeft,
      emote: handleOnlineEmote,
      fx: function (msg) {
        if (!ONLINE || !ONLINE.isGuest() || !msg) return;
        if (msg.kind === 'mine') {
          var mt = Number(msg.tile);
          if (isFinite(mt)) {
            SC.explodeMine(mt);
            if (window.AUDIO) AUDIO.sfx('bomb');
          }
        } else if (msg.kind === 'taxstamp') {
          var tslot = Number(msg.slot);
          if (isFinite(tslot)) {
            // 客人端也等自己的收税提示页关掉后再落章，体验与房主端一致
            (function (slotId) { setTimeout(function () { if (SC && SC.prewarmTaxStamp) SC.prewarmTaxStamp(); }, 60); })(tslot);
            (function waitGuestNotice(tries) {
              if (!state || state.over) return;
              if (noticeBusy() && tries < 120) { setTimeout(function () { waitGuestNotice(tries + 1); }, 180); return; }
              SC.playTaxStamp(tslot, 0, '');
            })(0);
          }
        }
      },
      ambulance: function (msg) {
        if (!ONLINE || !ONLINE.isGuest() || !msg) return;
        var slot = Number(msg.slot);
        if (!isFinite(slot)) return;
        if (window.AUDIO) AUDIO.sfx('ambulance');
        // 客人端只播放救护车接人动画；棋子落点由房主 state / path 同步
        if (SCENE_READY && window.Scene3D && typeof window.Scene3D.animateAmbulance === 'function') {
          try { window.Scene3D.animateAmbulance(slot, Number(msg.fromTile) || 0, HOSPITAL_IDX); } catch (e) { /* ignore */ }
        }
      },
      intent: handleHostIntent,
      modalAction: handleHostModalAction,
      modalInput: handleHostModalInput
    });
    initModalMirror();
    bindGuestModalHooks();
  }

  /* ============================================================
     计时器
     ============================================================ */
  function tick() {
    if (!state || state.over) return;
    if (ONLINE && ONLINE.isHost && ONLINE.isHost()) ONLINE.scheduleState(state);
    if (state.settings && state.settings.timed && state.timerEnd) {
      updateTimerText();
      if (Date.now() >= state.timerEnd) {
        if (!busy && state.stage === 'roll') finishByTime();
      }
    }
  }

  /* ============================================================
     初始化
     ============================================================ */
  function bindEvents() {
    // 全局按钮点击音效（捕获阶段，所有可用按钮统一触发）
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      var btn = t && t.closest ? t.closest('button') : null;
      if (btn && !btn.disabled && window.AUDIO) AUDIO.sfx('click');
    }, true);

    var mr = $('modal-root');
    if (mr) {
      var guardEvents = ['click', 'pointerdown', 'mousedown', 'keydown'];
      guardEvents.forEach(function (evName) {
        mr.addEventListener(evName, function (ev) {
          if (!isOnlineNonOperator() || hostReplayAction) return;
          ev.preventDefault();
          ev.stopPropagation();
        }, true);
      });
    }
    // 左侧头像上的表情按钮（事件委托，玩家列表重绘后依然有效）
    var pp = $('players-panel');
    if (pp) pp.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-emote-btn]') : null;
      if (!b) return;
      openEmojiPicker(Number(b.getAttribute('data-emote-btn')));
    });

    $('btn-new-game').addEventListener('click', onNewGameClick);
    $('btn-continue-game').addEventListener('click', function () { restoreGame(); });
    $('btn-home-rules').addEventListener('click', openRulesModal);
    $('btn-home-audio').addEventListener('click', openSettingsModal);

    // 联机：创建 / 加入房间 / 等待室 / 播报历史
    if ($('btn-create-room')) $('btn-create-room').addEventListener('click', function () { openRoomSetup('create'); });
    if ($('btn-join-room')) $('btn-join-room').addEventListener('click', function () { openRoomSetup('join'); });
    if ($('btn-room-submit')) $('btn-room-submit').addEventListener('click', submitRoomSetup);
    if ($('btn-room-leave')) $('btn-room-leave').addEventListener('click', leaveRoomWait);
    if ($('btn-room-start')) $('btn-room-start').addEventListener('click', startOnlineHostGame);
    if ($('btn-copy-code')) $('btn-copy-code').addEventListener('click', copyRoomCode);
    if ($('btn-log-history')) $('btn-log-history').addEventListener('click', openLogHistory);
    if ($('btn-log-close')) $('btn-log-close').addEventListener('click', function (ev) { ev.stopPropagation(); closeLogHistory(); });
    if ($('log-history')) $('log-history').addEventListener('click', function (ev) {
      if (ev.target === this) closeLogHistory();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      var hist = $('log-history');
      if (hist && !hist.classList.contains('hidden')) closeLogHistory();
    });
    if ($('room-code-input')) $('room-code-input').addEventListener('input', function () {
      var v = this.value.replace(/\D/g, '').slice(0, 6);
      if (this.value !== v) this.value = v;
    });
    if ($('room-nickname')) $('room-nickname').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); submitRoomSetup(); } });

    // 联机客人：底栏操作按钮改为向房主发送操作意图
    window.addEventListener('click', function (ev) {
      if (!ONLINE || !ONLINE.isGuest || !ONLINE.isGuest()) return;
      var t = ev.target;
      var btn = t && t.closest ? t.closest('#btn-roll,#btn-build,#btn-items,#btn-assets,#btn-trade') : null;
      if (!btn || btn.disabled) return;
      ev.preventDefault();
      ev.stopPropagation();
      var action = btn.id.replace('btn-', '');
      guestLockUntil = Date.now() + 1800;
      ONLINE.sendIntent(action);
      updateButtons();
      setStatus('操作已发送，等待房主同步…');
      setTimeout(function () { updateButtons(); }, 1850);
    }, true);

    // 首页封面跟随鼠标的轻微 3D 倾斜（仅精细指针设备，且未开启减弱动态效果时启用）
    try {
      var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var finePointer = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
      var homeCard = document.querySelector('#screen-home .home-card');
      if (homeCard && finePointer && !reduceMotion) {
        homeCard.addEventListener('pointermove', function (ev) {
          var r = homeCard.getBoundingClientRect();
          if (!r.width || !r.height) return;
          var nx = (ev.clientX - r.left) / r.width - 0.5;
          var ny = (ev.clientY - r.top) / r.height - 0.5;
          homeCard.style.setProperty('--tilt-y', (nx * 5).toFixed(2) + 'deg');
          homeCard.style.setProperty('--tilt-x', (-ny * 4).toFixed(2) + 'deg');
        });
        homeCard.addEventListener('pointerleave', function () {
          homeCard.style.setProperty('--tilt-y', '0deg');
          homeCard.style.setProperty('--tilt-x', '0deg');
        });
      }
    } catch (e) { /* ignore */ }

    var backs = document.querySelectorAll('.btn-back');
    for (var i = 0; i < backs.length; i++) {
      backs[i].addEventListener('click', function () {
        var to = this.getAttribute('data-back');
        if (to === 'home') { showScreen('screen-home'); updateContinueButton(); }
        else if (to === 'count') { showScreen('screen-count'); }
      });
    }
    var cbtns = document.querySelectorAll('#count-grid .count-btn');
    for (var j = 0; j < cbtns.length; j++) {
      cbtns[j].addEventListener('click', function () { startSetup(Number(this.getAttribute('data-count'))); });
    }
    $('btn-create-next').addEventListener('click', confirmCreate);
    var nameInput = $('create-name');
    if (nameInput) nameInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); confirmCreate(); } });

    $('btn-roll').addEventListener('click', onRollClick);
    $('btn-build').addEventListener('click', onBuildClick);
    if ($('btn-items')) $('btn-items').addEventListener('click', onItemsClick);
    $('btn-assets').addEventListener('click', onAssetsClick);
    $('btn-trade').addEventListener('click', onTradeClick);
    // 视角控制按钮
    var zi = $('btn-zoom-in'), zo = $('btn-zoom-out'), zr = $('btn-zoom-reset'), zl = $('btn-locate-self');
    if (zi) zi.addEventListener('click', function () { SC.zoomBy(1.18); });
    if (zo) zo.addEventListener('click', function () { SC.zoomBy(1 / 1.18); });
    if (zr) zr.addEventListener('click', function () { SC.resetZoom(); });
    if (zl) zl.addEventListener('click', function () {
      if (!state || state.over) return;
      var onlineNow = !!(ONLINE && ONLINE.isOnline && ONLINE.isOnline());
      var slot = onlineNow ? ONLINE.getMySlot() : state.current;
      if (slot < 0 || !state.players[slot] || state.players[slot].bankrupt) { toast('当前没有可定位的角色', 'info'); return; }
      var ok = SC.focusToken(slot, 1.85);
      if (!ok) toast('暂时无法定位你的角色，请稍后再试', 'info');
    });
    $('btn-rules').addEventListener('click', function () { openRulesModal(); });
    $('btn-settings').addEventListener('click', function () { openSettingsModal(); });
    $('btn-music').addEventListener('click', function () { AUDIO.setMusicOn(!AUDIO.settings.musicOn); updateAudioButtons(); });
    $('btn-sound').addEventListener('click', function () { AUDIO.setSfxOn(!AUDIO.settings.sfxOn); updateAudioButtons(); });
  }

  function loadScene() {
    try {
      if (!window.THREE) throw new Error('THREE 未加载');
      if (!window.Scene3D) throw new Error('Scene3D 未加载');
      window.Scene3D.init($('scene-canvas'), $('stage'));
      window.Scene3D.onTileHover(handleTileHover);
      SCENE_READY = true;
      try {
        if (window.Scene3D.initDice && window.Scene3D.initDice($('dice-canvas'))) {
          var tray = $('dice-tray');
          if (tray) tray.classList.add('has-3d-dice');
        }
      } catch (e2) { console.error('[dice init failed]', e2); }
    } catch (err) {
      console.error('[3D init failed]', err);
      SCENE_READY = false;
      var st = $('stage');
      if (st) st.classList.add('no-webgl');
      var fb = $('webgl-fallback');
      if (fb) {
        fb.classList.remove('hidden');
        fb.textContent = '3D 画面初始化失败（' + (err && err.message ? err.message : '未知错误') + '）。请用最新版 Chrome / Edge 打开；游戏规则逻辑仍可继续使用。';
      }
      toast('3D 画面初始化失败，请用最新版 Chrome / Edge 打开', 'bad');
    }
  }

  function initApp() {
    if (window.AUDIO) {
      AUDIO.setBgm('bgm_menu');
      if (AUDIO.onBgmChange) AUDIO.onBgmChange(syncHomeMusic);
    }
    loadVisualSettings();
    applyVisualSettings();
    loadDraftSettings();
    initDice();
    installOnlineHandlers();
    bindEvents();
    loadScene();
    if (window.LoginTown) {
      try { window.LoginTown.start(); } catch (e3) { console.error('[login-town init failed]', e3); }
    }
    buildLobbyScene();
    showScreen('screen-home');
    updateContinueButton();
    updateAudioButtons();
    updateButtons();
    syncHomeMusic();
    setInterval(syncHomeMusic, 600);
    setInterval(tick, 400);
    setInterval(updateEmoteButtons, 250);
  }

  initApp();
})();