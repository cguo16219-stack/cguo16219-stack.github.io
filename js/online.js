/* ============================================================
   大富翁 3D · online.js
   联机房间：PeerJS 公共信令 + WebRTC P2P 星型房间
   - 房主浏览器为权威端：维护成员、运行游戏引擎、广播状态 / 骰子 / 弹窗 / 播报
   - 客人只发送操作意图，接收快照后渲染
   - 纯静态页面即可运行，适合 GitHub Pages
   ============================================================ */
(function () {
  'use strict';

  var PREFIX = 'mp3d-v1-';
  var MAX_PLAYERS = 6;
  var ICE = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' }
    ]
  };

  var handlers = {};
  var mode = 'offline';          // offline | host | guest
  var peer = null;
  var hostConn = null;
  var roomCode = '';
  var mySlot = -1;
  var me = { name: '', colorId: '' };
  var members = [];              // 房主端含 conn；客人端为公开列表
  var started = false;
  var logs = [];
  var logSeq = 0;
  var stateTimer = 0;
  var lastStateJson = '';
  var joinTimer = 0;
  var joinCb = null;
  var joinSettled = false;
  var joinCode = '';

  function emit(name, a, b) {
    if (handlers && typeof handlers[name] === 'function') {
      try { handlers[name](a, b); } catch (e) { console.error('[online handler ' + name + ']', e); }
    }
  }
  function setHandlers(h) { handlers = h || {}; }
  function isAvailable() { return !!(window.Peer); }
  function isHost() { return mode === 'host'; }
  function isGuest() { return mode === 'guest'; }
  function isOnline() { return mode === 'host' || mode === 'guest'; }
  function getMode() { return mode; }
  function getCode() { return roomCode; }
  function getMySlot() { return mySlot; }
  function getMembers() { return publicMembers(); }
  function getLogs() { return logs.slice(-20); }

  function humanErr(err) {
    var t = (err && (err.type || err.message)) || '';
    if (/browser-incompatible/.test(t)) return '当前浏览器不支持 WebRTC 联机，请更换 Chrome / Edge 新版本';
    if (/network|server-error|socket-error|socket-closed/.test(t)) return '无法连接联机信令服务器，请检查网络后重试';
    if (/webrtc/.test(t)) return '浏览器 WebRTC 初始化失败，请检查网络或防火墙';
    if (/unavailable-id/.test(t)) return '房间码冲突，正在重新生成…';
    return '联机出错：' + (t || '未知错误');
  }

  function publicMembers() {
    return members.slice().sort(function (a, b) { return a.slot - b.slot; }).map(function (m) {
      return { slot: m.slot, name: m.name, colorId: m.colorId, host: !!m.host, connected: m.connected !== false };
    });
  }
  function sendTo(conn, msg) {
    if (!conn || !conn.open) return false;
    try { conn.send(msg); return true; } catch (e) { return false; }
  }
  function broadcast(msg, exceptConn) {
    if (mode !== 'host') return;
    members.forEach(function (m) {
      if (m.conn && m.conn !== exceptConn && m.conn.open) sendTo(m.conn, msg);
    });
  }
  function broadcastMembers() {
    if (mode !== 'host') return;
    broadcast({ type: 'members', list: publicMembers() });
    emit('members', publicMembers());
  }

  /* ---------------- 播报日志（房主记录并广播） ---------------- */
  function addLog(entry) {
    if (!entry || typeof entry.text !== 'string') return;
    if (entry.id != null) {
      for (var i = 0; i < logs.length; i++) if (logs[i].id === entry.id) return;
    }
    logs.push({ id: entry.id != null ? entry.id : (++logSeq), t: entry.t || Date.now(), text: String(entry.text).slice(0, 240), kind: entry.kind || 'info', actor: entry.actor || '' });
    logs.sort(function (a, b) { return (a.id || 0) - (b.id || 0); });
    if (logs.length > 20) logs = logs.slice(-20);
  }
  function mergeLogs(list) {
    if (!Array.isArray(list)) return;
    list.forEach(addLog);
  }
  function recordLog(text, kind, actor) {
    if (mode !== 'host' || !started) return null;
    var entry = { id: ++logSeq, t: Date.now(), text: String(text || '').slice(0, 240), kind: kind || 'info', actor: actor || '' };
    addLog(entry);
    broadcast({ type: 'log', entry: entry });
    return entry;
  }
  function resetLogs() { logs = []; logSeq = 0; }

  /* ---------------- 房间创建（房主） ---------------- */
  function sanitizeName(raw, list) {
    var n = String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ').slice(0, 8);
    if (!n) n = '玩家';
    var names = {};
    (list || []).forEach(function (m) { if (m && m.name) names[m.name] = true; });
    if (!names[n]) return n;
    var base = n.slice(0, 6), k = 2;
    while (names[base + k]) k++;
    return base + k;
  }
  // 房间颜色要求「所有玩家颜色各不相同」：选择时不再静默替换，保留玩家真实选择，
  // 由等待室检测重复颜色并禁止开始，玩家需要临时改色后才能继续。
  function validColorId(wanted) {
    var colors = (window.CONFIG && window.CONFIG.playerColors) || [];
    var ok = colors.some(function (c) { return c.id === wanted; });
    return ok ? wanted : ((colors[0] && colors[0].id) || 'red');
  }
  function firstFreeSlot() {
    var used = {};
    members.forEach(function (m) { used[m.slot] = true; });
    for (var s = 1; s < MAX_PLAYERS; s++) if (!used[s]) return s;
    return -1;
  }
  function cleanConn(conn) {
    if (!conn) return;
    try { conn.close(); } catch (e) { /* ignore */ }
  }
  function handleGuestGone(conn) {
    if (mode !== 'host' || !conn) return;
    var idx = -1;
    for (var i = 0; i < members.length; i++) if (members[i].conn === conn) { idx = i; break; }
    if (idx < 0) return;
    if (started) {
      if (members[idx].connected === false) return;
      members[idx].connected = false;
      members[idx].conn = null;
      broadcastMembers();
      emit('memberLeft', members[idx]);
    } else {
      members.splice(idx, 1);
      broadcastMembers();
    }
  }
  function handleHostData(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'hello') {
      var existing = null;
      for (var i = 0; i < members.length; i++) if (members[i].conn === conn) { existing = members[i]; break; }
      if (existing) { sendTo(conn, { type: 'welcome', slot: existing.slot, code: roomCode, list: publicMembers() }); return; }
      if (started) { sendTo(conn, { type: 'denied', reason: 'in_progress' }); setTimeout(function () { cleanConn(conn); }, 300); return; }
      if (members.length >= MAX_PLAYERS) { sendTo(conn, { type: 'denied', reason: 'room_full' }); setTimeout(function () { cleanConn(conn); }, 300); return; }
      var slot = firstFreeSlot();
      if (slot < 0) { sendTo(conn, { type: 'denied', reason: 'room_full' }); return; }
      var m = {
        slot: slot,
        name: sanitizeName(msg.name, members),
        colorId: validColorId(msg.colorId),
        host: false,
        connected: true,
        conn: conn
      };
      members.push(m);
      members.sort(function (a, b) { return a.slot - b.slot; });
      sendTo(conn, { type: 'welcome', slot: m.slot, code: roomCode, list: publicMembers() });
      broadcastMembers();
      return;
    }
    var sender = null;
    for (var j = 0; j < members.length; j++) if (members[j].conn === conn) { sender = members[j]; break; }
    if (!sender) return;
    if (msg.type === 'intent') {
      emit('intent', { slot: sender.slot, action: String(msg.action || '') });
    } else if (msg.type === 'modalAction') {
      emit('modalAction', { slot: sender.slot, path: msg.path });
    } else if (msg.type === 'modalInput') {
      emit('modalInput', { slot: sender.slot, path: msg.path, value: msg.value, checked: msg.checked, ev: msg.ev });
    } else if (msg.type === 'recolor') {
      var cid = validColorId(msg.colorId);
      if (sender.colorId !== cid) {
        sender.colorId = cid;
        broadcastMembers();
      }
    } else if (msg.type === 'emote') {
      var eid = parseInt(msg.emojiId, 10);
      if (!isFinite(eid) || eid < 0 || eid > 15) return;
      var evt = { type: 'emote', slot: sender.slot, emojiId: eid, colorId: sender.colorId };
      broadcast(evt);
      emit('emote', evt);
    }
  }
  function handleIncoming(conn) {
    conn.on('data', function (msg) { handleHostData(conn, msg); });
    conn.on('close', function () { handleGuestGone(conn); });
    conn.on('error', function () { handleGuestGone(conn); });
  }

  function createRoom(opts, cb) {
    opts = opts || {};
    leave(true);
    if (!isAvailable()) { if (cb) cb({ error: '联机组件未加载，请刷新页面后重试' }); return; }
    mode = 'host';
    mySlot = 0;
    started = false;
    logs = [];
    logSeq = 0;
    lastStateJson = '';
    roomCode = '';
    me = { name: sanitizeName(opts.name, []), colorId: validColorId(opts.colorId) };
    var attempts = 0;
    var done = false;
    function attempt() {
      if (mode !== 'host') return;
      attempts++;
      var code = String(100000 + Math.floor(Math.random() * 900000));
      var id = PREFIX + code;
      var p;
      try { p = new window.Peer(id, { config: ICE, debug: 0 }); }
      catch (e) { done = true; mode = 'offline'; if (cb) { cb({ error: humanErr(e) }); cb = null; } return; }
      peer = p;
      p.on('open', function () {
        if (peer !== p || mode !== 'host') return;
        done = true;
        roomCode = code;
        started = false;
        members = [{ slot: 0, name: me.name, colorId: me.colorId, host: true, connected: true, conn: null }];
        emit('members', publicMembers());
        if (cb) { var f = cb; cb = null; f(null, { code: roomCode }); }
      });
      p.on('connection', function (conn) { if (peer === p && mode === 'host') handleIncoming(conn); });
      p.on('error', function (err) {
        if (peer !== p) return;
        if (!done && err && err.type === 'unavailable-id' && attempts < 6) {
          try { p.destroy(); } catch (e) { /* ignore */ }
          peer = null;
          setTimeout(attempt, 120);
          return;
        }
        if (!done) {
          done = true;
          try { p.destroy(); } catch (e) { /* ignore */ }
          if (peer === p) peer = null;
          mode = 'offline';
          if (cb) { var f = cb; cb = null; f({ error: humanErr(err) }); }
        } else {
          emit('error', humanErr(err));
        }
      });
      p.on('disconnected', function () {
        if (peer !== p || mode !== 'host') return;
        setTimeout(function () {
          try { if (peer === p && p.disconnected && !p.destroyed) p.reconnect(); } catch (e) { /* ignore */ }
        }, 1500);
      });
    }
    attempt();
  }

  /* ---------------- 加入房间（客人） ---------------- */
  function failJoin(msg) {
    if (joinSettled) return;
    joinSettled = true;
    clearTimeout(joinTimer);
    var f = joinCb;
    joinCb = null;
    if (mode === 'guest') mode = 'offline';
    mySlot = -1;
    if (hostConn) { var hc = hostConn; hostConn = null; try { hc.close(); } catch (e) { /* ignore */ } }
    if (peer) { var pp = peer; peer = null; try { pp.destroy(); } catch (e) { /* ignore */ } }
    if (f) f({ error: msg || '加入房间失败' });
  }
  function handleHostConnClosed() {
    if (mode !== 'guest') return;
    if (!joinSettled) {
      failJoin(joinCode ? '未找到房间：请检查 6 位房间码，或房主已离开' : '房间连接已断开');
      return;
    }
    emit('hostLeft', '房主已离开，房间已关闭');
  }
  function handleGuestData(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'welcome') {
      if (joinSettled) return;
      joinSettled = true;
      clearTimeout(joinTimer);
      mySlot = msg.slot;
      roomCode = msg.code || roomCode;
      members = (msg.list || []).slice();
      var f = joinCb;
      joinCb = null;
      emit('members', publicMembers());
      if (f) f(null, { code: roomCode, slot: mySlot });
      return;
    }
    if (msg.type === 'denied') {
      var reason = msg.reason === 'room_full' ? '房间已满（最多 6 人）' : (msg.reason === 'in_progress' ? '对局已经开始，无法加入' : '房主拒绝了加入请求');
      if (!joinSettled) failJoin(reason);
      else emit('error', reason);
      return;
    }
    if (msg.type === 'members') {
      members = (msg.list || []).slice();
      emit('members', publicMembers());
    } else if (msg.type === 'start') {
      started = true;
      members = [];
      (msg.state && msg.state.players || []).forEach(function (p, i) {
        members.push({ slot: i, name: p.name, colorId: p.colorId, host: i === 0, connected: true });
      });
      logs = [];
      logSeq = 0;
      mergeLogs(msg.logs || []);
      lastStateJson = '';
      emit('gameStart', msg);
    } else if (msg.type === 'state') {
      if (Array.isArray(msg.logs)) mergeLogs(msg.logs);
      emit('state', msg);
    } else if (msg.type === 'dice') {
      emit('dice', msg.d1, msg.d2);
    } else if (msg.type === 'path') {
      emit('path', msg.slot, msg.path);
    } else if (msg.type === 'modal') {
      emit('modal', msg);
    } else if (msg.type === 'log') {
      addLog(msg.entry);
      emit('log', msg.entry);
    } else if (msg.type === 'emote') {
      emit('emote', msg);
    } else if (msg.type === 'fx') {
      emit('fx', msg);
    } else if (msg.type === 'ambulance') {
      emit('ambulance', msg);
    } else if (msg.type === 'host-left') {
      handleHostConnClosed();
    }
  }
  function joinRoom(opts, cb) {
    opts = opts || {};
    leave(true);
    if (!isAvailable()) { if (cb) cb({ error: '联机组件未加载，请刷新页面后重试' }); return; }
    var code = String(opts.code == null ? '' : opts.code).trim();
    if (!/^\d{6}$/.test(code)) { if (cb) cb({ error: '请输入 6 位数字房间码' }); return; }
    mode = 'guest';
    mySlot = -1;
    started = false;
    logs = [];
    logSeq = 0;
    lastStateJson = '';
    roomCode = code;
    joinCode = code;
    me = { name: String(opts.name || '').trim().slice(0, 8) || '玩家', colorId: opts.colorId || '' };
    joinCb = cb;
    joinSettled = false;
    var p;
    try { p = new window.Peer(null, { config: ICE, debug: 0 }); }
    catch (e) { joinCb = null; mode = 'offline'; if (cb) cb({ error: humanErr(e) }); return; }
    peer = p;
    joinTimer = setTimeout(function () {
      if (joinSettled) return;
      failJoin('连接超时：未找到房间，或房主网络不可达');
    }, 13000);
    p.on('open', function () {
      if (peer !== p || mode !== 'guest') return;
      var conn;
      try { conn = p.connect(PREFIX + code, { reliable: true, metadata: { name: me.name, colorId: me.colorId } }); }
      catch (e) { failJoin('无法发起连接：' + humanErr(e)); return; }
      hostConn = conn;
      conn.on('open', function () {
        if (hostConn !== conn || mode !== 'guest') return;
        sendTo(conn, { type: 'hello', name: me.name, colorId: me.colorId });
      });
      conn.on('data', function (msg) { handleGuestData(msg); });
      conn.on('close', function () { if (hostConn === conn) handleHostConnClosed(); });
      conn.on('error', function () {
        if (!joinSettled) failJoin('无法连接到房间：请检查房间码，或让房主确认已创建成功');
        else handleHostConnClosed();
      });
    });
    p.on('error', function (err) {
      if (peer !== p) return;
      if (!joinSettled) failJoin(humanErr(err));
      else emit('error', humanErr(err));
    });
    p.on('disconnected', function () {
      if (peer !== p || mode !== 'guest') return;
      setTimeout(function () {
        try { if (peer === p && p.disconnected && !p.destroyed) p.reconnect(); } catch (e) { /* ignore */ }
      }, 1500);
    });
  }

  /* ---------------- 房主广播 ---------------- */
  function scheduleState(state, delay) {
    if (mode !== 'host' || !started || !state) return;
    clearTimeout(stateTimer);
    stateTimer = setTimeout(function () {
      if (mode !== 'host' || !started || !state) return;
      var json = '';
      try { json = JSON.stringify(state); } catch (e) { return; }
      if (json === lastStateJson) return;
      lastStateJson = json;
      broadcast({ type: 'state', state: state, logs: logs.slice(-20) });
    }, delay == null ? 70 : delay);
  }
  function broadcastStart(state, initialLogs) {
    if (mode !== 'host') return;
    started = true;
    lastStateJson = '';
    try { lastStateJson = JSON.stringify(state); } catch (e) { lastStateJson = ''; }
    broadcast({ type: 'start', state: state, logs: initialLogs || [] });
  }
  function broadcastDice(d1, d2) {
    if (mode !== 'host') return;
    broadcast({ type: 'dice', d1: d1, d2: d2 });
  }
  function broadcastPath(slot, path) {
    if (mode !== 'host' || !Array.isArray(path)) return;
    broadcast({ type: 'path', slot: slot, path: path });
  }
  function sendModal(open, html, actorSlot) {
    if (mode !== 'host') return;
    broadcast({ type: 'modal', open: !!open, html: String(html || ''), actorSlot: (actorSlot == null ? null : Number(actorSlot)) });
  }
  function broadcastAmbulance(slot, fromTile, toTile, reason) {
    if (mode !== 'host') return;
    broadcast({ type: 'ambulance', slot: Number(slot) || 0, fromTile: fromTile, toTile: toTile, reason: String(reason || '') });
  }
  // 通用场景特效广播（如地雷爆炸），让客人端与房主同步看到 / 听到
  function broadcastFx(kind, payload) {
    if (mode !== 'host') return;
    var msg = { type: 'fx', kind: String(kind || '') };
    if (payload && typeof payload === 'object') {
      Object.keys(payload).forEach(function (k) { msg[k] = payload[k]; });
    }
    broadcast(msg);
  }
  // 表情广播：房主本地直接广播 + 触发自己；客人发给房主，由房主补上 slot / colorId 后广播给所有人（含发送者）
  function sendEmote(emojiId) {
    emojiId = parseInt(emojiId, 10);
    if (!isFinite(emojiId) || emojiId < 0 || emojiId > 15) return false;
    if (mode === 'host') {
      var mine = null;
      for (var i = 0; i < members.length; i++) if (members[i].slot === mySlot) { mine = members[i]; break; }
      if (!mine) mine = members[0];
      if (!mine) return false;
      var evt = { type: 'emote', slot: mine.slot, emojiId: emojiId, colorId: mine.colorId };
      broadcast(evt);
      emit('emote', evt);
      return true;
    }
    if (mode === 'guest' && hostConn && hostConn.open) return sendTo(hostConn, { type: 'emote', emojiId: emojiId });
    return false;
  }
  // 等待室临时改色（房主改自己 / 客人通知房主后广播成员列表）
  function recolor(colorId) {
    colorId = validColorId(colorId);
    if (mode === 'host') {
      var mine = null;
      for (var i = 0; i < members.length; i++) if (members[i].slot === mySlot) { mine = members[i]; break; }
      if (!mine) return false;
      me.colorId = colorId;
      if (mine.colorId !== colorId) { mine.colorId = colorId; broadcastMembers(); }
      return true;
    }
    if (mode === 'guest') {
      me.colorId = colorId;
      for (var j = 0; j < members.length; j++) if (members[j].slot === mySlot) members[j].colorId = colorId;
      emit('members', publicMembers());
      if (hostConn && hostConn.open) sendTo(hostConn, { type: 'recolor', colorId: colorId });
      return true;
    }
    return false;
  }

  /* ---------------- 客人发送 ---------------- */
  function sendIntent(action) {
    if (mode !== 'guest' || !hostConn || !hostConn.open) return false;
    return sendTo(hostConn, { type: 'intent', action: action });
  }
  function sendModalAction(path) {
    if (mode !== 'guest' || !hostConn || !hostConn.open || !Array.isArray(path)) return false;
    return sendTo(hostConn, { type: 'modalAction', path: path });
  }
  function sendModalInput(payload) {
    if (mode !== 'guest' || !hostConn || !hostConn.open || !payload || !Array.isArray(payload.path)) return false;
    return sendTo(hostConn, { type: 'modalInput', path: payload.path, value: payload.value, checked: payload.checked, ev: payload.ev });
  }

  /* ---------------- 离开 / 关闭 ---------------- */
  function leave(silent) {
    var prevMode = mode;
    clearTimeout(stateTimer);
    stateTimer = 0;
    clearTimeout(joinTimer);
    joinTimer = 0;
    joinCb = null;
    joinSettled = false;
    joinCode = '';
    if (prevMode === 'host') {
      try { broadcast({ type: 'host-left' }); } catch (e) { /* ignore */ }
    } else if (prevMode === 'guest') {
      if (hostConn) { try { hostConn.close(); } catch (e) { /* ignore */ } }
    }
    mode = 'offline';
    if (prevMode === 'host') {
      members.forEach(function (m) { if (m.conn) { try { m.conn.close(); } catch (e) { /* ignore */ } } });
    }
    hostConn = null;
    if (peer) { try { peer.destroy(); } catch (e) { /* ignore */ } }
    peer = null;
    members = [];
    roomCode = '';
    mySlot = -1;
    started = false;
    logs = [];
    logSeq = 0;
    lastStateJson = '';
    if (!silent) emit('closed');
  }

  window.ONLINE = {
    setHandlers: setHandlers,
    isAvailable: isAvailable,
    isHost: isHost,
    isGuest: isGuest,
    isOnline: isOnline,
    getMode: getMode,
    getCode: getCode,
    getMySlot: getMySlot,
    getMembers: getMembers,
    getLogs: getLogs,
    mergeLogs: mergeLogs,
    resetLogs: resetLogs,
    recordLog: recordLog,
    createRoom: createRoom,
    joinRoom: joinRoom,
    leave: leave,
    scheduleState: scheduleState,
    broadcastStart: broadcastStart,
    broadcastDice: broadcastDice,
    broadcastPath: broadcastPath,
    sendModal: sendModal,
    broadcastAmbulance: broadcastAmbulance,
    broadcastFx: broadcastFx,
    sendEmote: sendEmote,
    recolor: recolor,
    sendIntent: sendIntent,
    sendModalAction: sendModalAction,
    sendModalInput: sendModalInput,
    MAX_PLAYERS: MAX_PLAYERS
  };
})();