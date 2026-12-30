/* ============================================================
   Scene3D —— Three.js 立体棋盘 / 立体小人 / 房屋 / 按压砖块 / 立体骰子
   · 低俯角透视相机（diorama 微缩景观感）
   · 每格三层立体砖块：石基座 + 砖身 + 带城市贴图的顶盖
   · 棋子踩上格子时砖块略微下沉回弹；站立时保持微沉
   · Standard 材质 + 程序化柔和纹理 + ACES 色调映射 + 软阴影
   ============================================================ */
window.Scene3D = (function () {
  'use strict';

  var THREE = window.THREE;
  var C = window.CONFIG;
  var T = C.TILE_SIZE;

  /* ---- 尺寸常量 ---- */
  var BASE_Y = 0.2;                            // 棋盘底板顶面
  var PLINTH_H = 0.14, BODY_H = 0.44, CAP_H = 0.08;
  var TILE_H = PLINTH_H + BODY_H + CAP_H;      // 0.66：整块砖的厚度
  var TILE_TOP = BASE_Y + TILE_H;              // 0.86：砖顶面高度
  var PRESS_DIP = 0.055;                       // 踩上去瞬间下沉量
  var REST_SINK = 0.02;                        // 站着时轻微下沉量

  /* ---- 相机：低俯角透视 ---- */
  var CAM_FOV = 30;
  var CAM_ELEV = 36 * Math.PI / 180;           // 初始俯视角：更高更易读清远处格子上的字
  var CAM_ELEV_MIN = 22 * Math.PI / 180, CAM_ELEV_MAX = 58 * Math.PI / 180; // 中键上下拖动时的俯仰限位
  // v19：初始方位角由 39° 调到 48°（画面再逆时针轻转约 9°，比最初 45° 略多）
  var CAM_AZ = 48 * Math.PI / 180;
  var CAM_FACE_Y = Math.PI / 2 - CAM_AZ;       // 模型本地 +z 朝向初始镜头所需的 Y 旋转
  // 鼠标中键拖动旋转视角的当前/目标角度（水平可 360° 环绕，俯仰限位在合理范围）
  var viewAz = CAM_AZ, targetAz = CAM_AZ, viewElev = CAM_ELEV, targetElev = CAM_ELEV;
  var ROTATE_AZ_SENS = 0.0028, ROTATE_ELEV_SENS = 0.0016; // 弧度 / 像素（拖动更稳、不过冲；约 0.16°/px 水平）
  var CAM_TARGET = null;
  // v15：棋盘扩为 12×10（40 格），砖块中心范围 x=±13.2 / z=±10.8，容纳范围同步放大
  var FIT_BOX = { x: 15.6, z: 13.2, y0: 0, y1: 1.6 };
  var ISLAND_R_TOP = 20.6, ISLAND_R_BOT = 21.6;

  /* ---- 视距缩放：默认略拉近，滚轮 / 双指 / 界面按钮可自由缩放 ---- */
  var ZOOM_DEFAULT = 1.12, ZOOM_MIN = 0.82, ZOOM_MAX = 2.6;
  var viewZoom = ZOOM_DEFAULT, targetZoom = ZOOM_DEFAULT;
  var fitDist = 0, fitShift = 0, fitShiftX = 0, fitShiftY = 0, fitW = 0, fitH = 0;
  var fitSafe = { left: 0, top: 0, right: 0, bottom: 0 }; // v21：全屏地图时避开左侧玩家面板与底部操作栏的“安全取景框”

  /* ---- 地图拖动平移（上下左右有限位，不改变朝向、不旋转） ---- */
  var PAN_LIMIT_R = 22.0, PAN_LIMIT_F = 21.0;     // 左右 / 前后最大平移量（世界单位）：放大后仍可拖到起点等边缘位置
  var viewPan = { r: 0, f: 0 }, targetPan = { r: 0, f: 0 };
  var PAN_RIGHT = null, PAN_FWD = null;           // 屏幕右方向 / 镜头前方向（水平投影）
  var VIEW_TARGET = null;

  /* ---- 非行动玩家待机动作：随机间隔 + 最小阈值，避免一直抖动 ---- */
  var IDLE_MIN_MS = 3800;                          // 两次待机动作之间的最小间隔阈值
  var IDLE_RAND_MS = 5200;                         // 额外随机间隔（0 ~ 5.2s）
  var IDLE_ACTIONS = ['hop', 'sway', 'look', 'leaf', 'stretch'];

  var renderer, scene, camera, canvas, stage;
  var tileMeshes = [];
  var pickables = [];
  var tokens = [];
  var activeIdx = -1;
  var lastMoveRec = { idx: -1, path: [], samples: [] }; // v24：最近一次跳跃移动的采样，供调试/回归检查速度与朝向
  var motionTimeScale = 1; // 仅供慢动作回归测试放大时间尺度，正式运行恒为 1
  var activeRing, activeArrow;
  var tweens = [];
  var raycaster, pointer;
  var hoverCb = null;
  var hoverDirty = false;
  var hoverClient = { x: 0, y: 0 };
  // v23：手机竖屏被 CSS 整页旋转 90° 成横屏时，把竖屏视口坐标换算为页面横屏布局坐标（与未旋转时一致）
  var FORCE_LANDSCAPE_MQ = '(orientation: portrait) and (max-width: 780px) and (hover: none), (orientation: portrait) and (max-width: 780px) and (pointer: coarse)';
  function isForcedLandscape() {
    try { return !!(window.matchMedia && window.matchMedia(FORCE_LANDSCAPE_MQ).matches); } catch (e) { return false; }
  }
  function layoutRectOf(el) {
    var r = el.getBoundingClientRect();
    if (!isForcedLandscape()) return r;
    var lx = r.top;
    var ly = (window.innerWidth || 0) - r.right;
    return { left: lx, top: ly, right: lx + r.height, bottom: ly + r.width, width: r.height, height: r.width };
  }
  function clientToLayout(cx, cy) {
    if (isForcedLandscape()) return { x: cy, y: (window.innerWidth || 0) - cx };
    return { x: cx, y: cy };
  }
  var lastHoverIdx = -2;
  var startTime = 0;
  var loopLastNow = 0;
  var maxAniso = 1;

  var sharedGeo = null;
  var sharedMat = null;
  var grainCanvas = null;
  var cloudLayer = null;
  var cloudItems = [];
  var fountainJet = null, fountainCrown = null;
  var fountainDrops = [], fountainRings = [], fountainBlob = null;

  /* ---- 监狱铁笼：监狱格常驻 1 层，每多关 1 名玩家向上叠加 1 层 ---- */
  var JAIL_CAGE_W = 1.18, JAIL_CAGE_D = 1.08, JAIL_CAGE_H = 1.02, JAIL_CAGE_BASE = 0.07;
  var JAIL_CAGE_OX = 0.44, JAIL_CAGE_OZ = -0.44;
  var jailTileIndex = -1, jailRoot = null, jailFloors = [], jailSign = null, jailOrder = [];
  var jailMatMetal = null, jailMatMetalDark = null, jailMatSlab = null, jailMatGold = null, jailMatHit = null;
  var jailGeos = null;

  /* ---- 税收格：大税章盖章压扁动画（提示结束后触发） ---- */
  var taxStampAsset = null, taxStampFx = null, taxStampLast = null, taxFxBusy = null, taxFreezeRelease = null;

  /* ---------------- 场景可点击互动：阻尼弹簧（压缩回弹 + 摇晃 / 飘动） ---------------- */
  var interactTargets = [];
  var interactPickables = [];
  var interactSeq = 0;
  var FLAG_WAVE_DUR = 3.0, FLAG_WAVE_AMP = 0.15;
  var INTERACT_DEFS = {
    // k / zeta：压缩弹簧刚度与阻尼比；sway：摆动弹簧；cloud 额外有弹跳
    // v13：整体放大反馈幅度，并保留略欠阻尼的衰减尾段，让压缩回弹与晃动更明显但仍有弹性物理感
    tree:     { k: 140, zeta: 0.24, compPeak: 0.16,  swayK: 38, swayZeta: 0.16, swayPeak: 0.16 },
    bush:     { k: 145, zeta: 0.25, compPeak: 0.155, swayK: 48, swayZeta: 0.17, swayPeak: 0.085 },
    building: { k: 155, zeta: 0.30, compPeak: 0.095, swayK: 58, swayZeta: 0.17, swayPeak: 0.035 },
    token:    { k: 180, zeta: 0.24, compPeak: 0.18,  swayK: 72, swayZeta: 0.18, swayPeak: 0.058 },
    cloud:    { k: 48,  zeta: 0.30, compPeak: 0.105, swayK: 32, swayZeta: 0.23, swayPeak: 0.11,  bounceK: 28, bouncePeak: 0.26, bounceZeta: 0.27 },
    flag:     { k: 0,   zeta: 0.3,  compPeak: 0,     swayK: 46, swayZeta: 0.21, swayPeak: 0.07 },
    cage:     { k: 0,   zeta: 1.0,  compPeak: 0,     swayK: 0,  swayZeta: 1.0,  swayPeak: 0 }
  };
  var POKE_SFX = {
    tree: 'pokeTree', bush: 'pokeBush', cloud: 'pokeCloud',
    token: 'pokeChar', flag: 'pokeFlag', building: 'pokeBuilding', cage: 'pokeCage'
  };

  function registerTarget(root, opts) {
    if (!root) return null;
    var node = opts.node || root;
    var def = INTERACT_DEFS[opts.kind] || {};
    var t = {
      id: ++interactSeq, kind: opts.kind, root: root, node: node,
      baseScale: { x: node.scale.x, y: node.scale.y, z: node.scale.z },
      baseRot: { x: node.rotation.x, y: node.rotation.y, z: node.rotation.z },
      k: def.k || 0, zeta: def.zeta || 0.3, compPeak: def.compPeak || 0,
      swayK: def.swayK || 0, swayZeta: def.swayZeta || 0.18, swayPeak: def.swayPeak || 0,
      bounceK: def.bounceK || 0, bounceZeta: def.bounceZeta || 0.22, bouncePeak: def.bouncePeak || 0,
      comp: 0, compVel: 0, swayX: 0, swayZ: 0, swayVX: 0, swayVZ: 0, bounce: 0, bounceVel: 0,
      active: false, dead: false, cloud: !!opts.cloud, clickHeight: opts.clickHeight == null ? 0.3 : opts.clickHeight,
      token: opts.token || null, flagInfo: opts.flagInfo || null,
      waveT: -1, wavePhase: Math.random() * Math.PI * 2, meshes: [],
      peakComp: 0, peakSway: 0, peakBounce: 0, peakFlagDisp: 0
    };
    root.userData.interactTarget = t;
    root.traverse(function (o) {
      if (o.isMesh) {
        o.userData.interactTarget = t;
        interactPickables.push(o);
        t.meshes.push(o);
      }
    });
    interactTargets.push(t);
    return t;
  }

  function detachTarget(t) {
    if (!t || t.dead) return;
    t.dead = true; t.active = false;
    restoreTargetPose(t);
    for (var i = 0; i < t.meshes.length; i++) {
      var mi = interactPickables.indexOf(t.meshes[i]);
      if (mi >= 0) interactPickables.splice(mi, 1);
    }
    var ti = interactTargets.indexOf(t);
    if (ti >= 0) interactTargets.splice(ti, 1);
    if (t.root && t.root.userData) t.root.userData.interactTarget = null;
    t.meshes = [];
  }

  function unregisterRoot(root) {
    if (!root) return;
    // 归属标记的旗帜挂在 ownerRoot 子节点上，因此需要连同后代目标一起注销
    if (root.userData && root.userData.interactTarget) detachTarget(root.userData.interactTarget);
    root.traverse(function (o) {
      if (o !== root && o.userData && o.userData.interactTarget) detachTarget(o.userData.interactTarget);
    });
  }

  function restoreFlagWave(t) {
    var info = t.flagInfo;
    if (!info) return;
    info.geo.attributes.position.array.set(info.basePos);
    info.geo.attributes.position.needsUpdate = true;
    info.geo.computeVertexNormals();
    info.geo.attributes.normal.needsUpdate = true;
  }

  function restoreTargetPose(t) {
    if (t.kind === 'flag') restoreFlagWave(t);
    if (t.cloud) {
      t.node.rotation.x = 0; t.node.rotation.z = 0;
      return;
    }
    t.node.scale.set(t.baseScale.x, t.baseScale.y, t.baseScale.z);
    t.node.rotation.x = t.baseRot.x;
    t.node.rotation.y = t.baseRot.y;
    t.node.rotation.z = t.baseRot.z;
    t.comp = 0; t.compVel = 0; t.swayX = 0; t.swayZ = 0; t.swayVX = 0; t.swayVZ = 0; t.bounce = 0; t.bounceVel = 0;
  }

  function cancelInteractionRoot(root) {
    if (!root) return;
    var t = root.userData.interactTarget;
    if (!t || !t.active) return;
    t.active = false;
    if (t.kind === 'flag') { restoreFlagWave(t); t.waveT = -1; }
    restoreTargetPose(t);
  }

  function applyFlagWave(t, time) {
    var info = t.flagInfo;
    if (!info) return;
    var arr = info.geo.attributes.position.array, base = info.basePos;
    var env = Math.exp(-time * 2.1) * (1 - Math.exp(-time * 26));
    var amp = env * FLAG_WAVE_AMP;
    var ph = t.wavePhase;
    for (var i = 0; i < base.length; i += 3) {
      var x0 = base[i], y0 = base[i + 1], z0 = base[i + 2];
      var u = clamp(x0 / 0.38, 0, 1);
      var w = Math.pow(u, 1.25);
      var w1 = Math.sin(x0 * 25 - time * 27 + ph);
      var w2 = Math.sin(x0 * 13 - time * 15 + ph * 0.6 + 1.1);
      var dz = (w1 * 0.85 + w2 * 0.35) * amp * w;
      arr[i] = x0;
      arr[i + 1] = y0 + Math.sin(x0 * 18 - time * 21 + ph * 0.8) * amp * 0.55 * w;
      arr[i + 2] = z0 + dz;
      if (Math.abs(dz) > t.peakFlagDisp) t.peakFlagDisp = Math.abs(dz);
    }
    var pos = info.geo.attributes.position;
    pos.needsUpdate = true;
    info.geo.computeVertexNormals();
    info.geo.attributes.normal.needsUpdate = true;
  }

  function pickInteractAt(ndcX, ndcY) {
    if (!raycaster || !camera || !interactPickables.length) return null;
    raycaster.setFromCamera({ x: ndcX, y: ndcY }, camera);
    var hits = raycaster.intersectObjects(interactPickables, false);
    for (var i = 0; i < hits.length; i++) {
      var t = hits[i].object && hits[i].object.userData ? hits[i].object.userData.interactTarget : null;
      if (!t || t.dead) continue;
      if (!t.root.visible) continue;
      return { target: t, point: hits[i].point, object: hits[i].object };
    }
    return null;
  }

  function pickInteractAtClient(cx, cy) {
    if (!canvas) return null;
    var rect = layoutRectOf(canvas);
    if (!rect.width || !rect.height) return null;
    var p = clientToLayout(cx, cy);
    return pickInteractAt(((p.x - rect.left) / rect.width) * 2 - 1, -((p.y - rect.top) / rect.height) * 2 + 1);
  }

  function pokeTarget(t, hitPoint) {
    if (!t || t.dead || !t.root.visible) return false;
    // 监狱铁笼：被敲击时铁笼本身完全不动，只播放敲击钢铁的音效
    if (t.kind === 'cage') {
      if (window.AUDIO && window.AUDIO.sfx) window.AUDIO.sfx('pokeCage');
      return true;
    }
    // 新建动画中不打断：按相对基准缩放判断（医院 / 商店等固定建筑的基准缩放本身不等于 1）
    if (t.kind === 'building' && t.baseScale.x > 0 && t.root.scale.x < t.baseScale.x * 0.88) return false;
    t.peakComp = 0; t.peakSway = 0; t.peakBounce = 0; t.peakFlagDisp = 0;
    if (t.token) cancelIdle(t.token, true);
    // 以镜头指向物体的水平方向为主，叠加一点随机切向，点击不同位置倾倒方向自然不同
    var dx = hitPoint ? hitPoint.x - camera.position.x : 0.707;
    var dz = hitPoint ? hitPoint.z - camera.position.z : 0.707;
    var ang = Math.atan2(dz, dx) + (Math.random() - 0.5) * 0.8;
    var ux = Math.cos(ang), uz = Math.sin(ang);
    if (t.compPeak > 0) {
      var om = Math.sqrt(t.k);
      t.compVel += t.compPeak * om * 1.58;
    }
    if (t.swayPeak > 0) {
      var os = Math.sqrt(t.swayK);
      // 绕局部 z 轴倾斜会把树顶推向 -x，绕局部 x 轴倾斜推向 +z
      t.swayVZ += (-ux * t.swayPeak) * os * 1.58;
      t.swayVX += ( uz * t.swayPeak) * os * 1.58;
    }
    if (t.bouncePeak > 0) {
      var ob = Math.sqrt(t.bounceK);
      t.bounceVel += t.bouncePeak * ob * 1.58;
    }
    if (t.kind === 'flag') {
      t.waveT = 0;
      t.wavePhase = Math.random() * Math.PI * 2;
    }
    t.active = true;
    // 轻量互动音效：不同物体对应不同合成小声（树唰唰 / 云朵拍枕头 / 人物 duang 等）
    if (window.AUDIO && window.AUDIO.sfx) {
      var ps = POKE_SFX[t.kind];
      if (ps) window.AUDIO.sfx(ps);
    }
    return true;
  }

  function stepInteractions(dt) {
    if (!dt || dt <= 0) return;
    // 固定小步长积分（h ≤ 14ms）：低帧率设备上也能按真实时间完成回弹，不会慢动作或发散
    var steps = Math.max(1, Math.ceil(dt / 0.014));
    var h = dt / steps;
    for (var i = 0; i < interactTargets.length; i++) {
      var t = interactTargets[i];
      if (!t.active || t.dead) continue;
      var compRest = t.compPeak <= 0;
      var swayRest = t.swayPeak <= 0;
      var bounceRest = t.bouncePeak <= 0;
      var kc = t.k, dc = 2 * t.zeta * Math.sqrt(kc);
      var ks = t.swayK, ds = 2 * t.swayZeta * Math.sqrt(ks);
      var kb = t.bounceK, db = 2 * t.bounceZeta * Math.sqrt(kb);
      for (var s = 0; s < steps; s++) {
        if (!compRest) {
          t.compVel += (-kc * t.comp - dc * t.compVel) * h;
          t.comp += t.compVel * h;
        }
        if (!swayRest) {
          t.swayVX += (-ks * t.swayX - ds * t.swayVX) * h;
          t.swayX += t.swayVX * h;
          t.swayVZ += (-ks * t.swayZ - ds * t.swayVZ) * h;
          t.swayZ += t.swayVZ * h;
        }
        if (!bounceRest) {
          t.bounceVel += (-kb * t.bounce - db * t.bounceVel) * h;
          t.bounce += t.bounceVel * h;
        }
        if (t.kind === 'flag' && t.waveT >= 0) t.waveT += h;
        if (t.comp > t.peakComp) t.peakComp = t.comp;
        var psw = Math.max(Math.abs(t.swayX), Math.abs(t.swayZ));
        if (psw > t.peakSway) t.peakSway = psw;
        if (Math.abs(t.bounce) > t.peakBounce) t.peakBounce = Math.abs(t.bounce);
      }
      // 防止连点时振幅无限叠加
      if (!compRest) {
        var cmax = t.compPeak * 1.45;
        if (t.comp > cmax) { t.comp = cmax; if (t.compVel > 0) t.compVel = 0; }
        if (t.comp < -cmax) { t.comp = -cmax; if (t.compVel < 0) t.compVel = 0; }
      }
      if (!swayRest) {
        var smax = t.swayPeak * 1.65;
        if (t.swayX > smax) { t.swayX = smax; t.swayVX = 0; }
        if (t.swayX < -smax) { t.swayX = -smax; t.swayVX = 0; }
        if (t.swayZ > smax) { t.swayZ = smax; t.swayVZ = 0; }
        if (t.swayZ < -smax) { t.swayZ = -smax; t.swayVZ = 0; }
      }
      var compDone = compRest || (Math.abs(t.comp) < 0.0007 && Math.abs(t.compVel) < 0.008);
      if (compDone && !compRest) { t.comp = 0; t.compVel = 0; }
      var swayDone = swayRest || (Math.abs(t.swayX) < 0.0005 && Math.abs(t.swayVX) < 0.004 && Math.abs(t.swayZ) < 0.0005 && Math.abs(t.swayVZ) < 0.004);
      if (swayDone && !swayRest) { t.swayX = 0; t.swayZ = 0; t.swayVX = 0; t.swayVZ = 0; }
      var bounceDone = bounceRest || (Math.abs(t.bounce) < 0.0008 && Math.abs(t.bounceVel) < 0.008);
      if (bounceDone && !bounceRest) { t.bounce = 0; t.bounceVel = 0; }

      if (t.kind === 'flag') {
        if (t.waveT >= 0) {
          if (t.waveT >= FLAG_WAVE_DUR) { restoreFlagWave(t); t.waveT = -1; }
          else applyFlagWave(t, t.waveT);
        }
      }
      if (t.cloud) {
        // 云朵的轨道位置每帧由云层动画写入，这里只叠加柔和的弹性形变与晃动
        if (!compDone) {
          var cs = t.node.scale.x;
          t.node.scale.set(cs * (1 + t.comp * 0.5), cs * (1 - t.comp), cs * (1 + t.comp * 0.5));
        }
        t.node.rotation.x = t.swayX;
        t.node.rotation.z = t.swayZ;
        if (!bounceDone) t.node.position.y += t.bounce;
      } else {
        var sx = t.baseScale.x * (1 + t.comp * 0.52);
        var sy = t.baseScale.y * (1 - t.comp);
        var sz = t.baseScale.z * (1 + t.comp * 0.52);
        t.node.scale.set(sx, sy, sz);
        t.node.rotation.x = t.baseRot.x + t.swayX;
        t.node.rotation.z = t.baseRot.z + t.swayZ;
      }
      var waveActive = t.kind === 'flag' && t.waveT >= 0;
      if (compDone && swayDone && bounceDone && !waveActive) {
        t.active = false;
        if (t.cloud) {
          t.node.rotation.x = 0; t.node.rotation.z = 0;
        } else {
          t.node.scale.set(t.baseScale.x, t.baseScale.y, t.baseScale.z);
          t.node.rotation.x = t.baseRot.x;
          t.node.rotation.y = t.baseRot.y;
          t.node.rotation.z = t.baseRot.z;
        }
      }
    }
  }

  var FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Heiti SC", sans-serif';

  /* ---------------- utils ---------------- */
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function easeInCubic(t) { return t * t * t; }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function easeOutElastic(t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    var c4 = (2 * Math.PI) / 3;
    return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
  }
  function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOutBack(t) {
    var c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }
  function easeInOutQuad(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  function normAngle(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
  // v24：跳跃位移进度——起跳与下落阶段更快，接近最高点时因重力把动能转为势能而明显减速
  function hopProgress(p) {
    var p2 = p * p, p3 = p2 * p;
    return clamp(0.6 * p + 1.2 * (4 / 3 * p3 - 2 * p2 + p), 0, 1);
  }

  function tween(dur, step, ease, delay) {
    return new Promise(function (resolve) {
      tweens.push({
        t0: performance.now() + (delay || 0) * 1000,
        dur: Math.max(1, dur * 1000),
        step: step, ease: ease || null, resolve: resolve,
        started: false
      });
    });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function rr(ctx, x, y, w, h, r) {
    var tl, tr, br, bl;
    if (typeof r === 'number') { tl = tr = br = bl = r; }
    else { tl = r[0]; tr = r[1]; br = r[2]; bl = r[3]; }
    ctx.beginPath();
    ctx.moveTo(x + tl, y);
    ctx.lineTo(x + w - tr, y); ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
    ctx.lineTo(x + w, y + h - br); ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
    ctx.lineTo(x + bl, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
    ctx.lineTo(x, y + tl); ctx.quadraticCurveTo(x, y, x + tl, y);
    ctx.closePath();
  }

  function drawFitted(ctx, text, cx, cy, maxW, size, color, weight) {
    var s = size;
    while (s > 18) {
      ctx.font = (weight || '700') + ' ' + s + 'px ' + FONT;
      if (ctx.measureText(text).width <= maxW) break;
      s -= 4;
    }
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy);
  }

  function drawStar(ctx, cx, cy, outer, inner, points) {
    ctx.beginPath();
    for (var i = 0; i < points * 2; i++) {
      var r = (i % 2 === 0) ? outer : inner;
      var a = -Math.PI / 2 + i * Math.PI / points;
      var x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function levelName(l) {
    return ['空地', '1栋房', '2栋房', '3栋房', '4栋房', '酒店'][l] || '空地';
  }

  function colorDefOf(p) {
    for (var i = 0; i < C.playerColors.length; i++) {
      if (C.playerColors[i].id === p.colorId) return C.playerColors[i];
    }
    return C.playerColors[0];
  }

  /* ============================================================
     程序化柔和纹理（可无缝平铺的 fBm 噪声）
     ============================================================ */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeFbm(seed) {
    var rnd = mulberry32(seed);
    var G = 64;
    var grid = new Float32Array(G * G);
    for (var i = 0; i < grid.length; i++) grid[i] = rnd();
    function at(ix, iy, stride) {
      var gx = ((ix * stride) % G + G) % G;
      var gy = ((iy * stride) % G + G) % G;
      return grid[gy * G + gx];
    }
    function noise(u, v, cells) {
      var stride = G / cells;
      var x = u * cells, y = v * cells;
      var x0 = Math.floor(x), y0 = Math.floor(y);
      var fx = x - x0, fy = y - y0;
      x0 = ((x0 % cells) + cells) % cells;
      y0 = ((y0 % cells) + cells) % cells;
      var x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      var a = at(x0, y0, stride), b = at(x1, y0, stride), c = at(x0, y1, stride), d = at(x1, y1, stride);
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    }
    return function (u, v) {
      return noise(u, v, 4) * 0.46 + noise(u, v, 8) * 0.28 + noise(u, v, 16) * 0.17 + noise(u, v, 32) * 0.09;
    };
  }

  function cloneTex(tex, rx, ry) {
    var t = tex.clone();
    t.needsUpdate = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = maxAniso;
    return t;
  }

  /* 生成一块柔和表面：彩色贴图（sRGB）+ 凹凸贴图（线性灰度） */
  function makeSurface(size, base, blotch, grain, seed) {
    var cv = document.createElement('canvas');
    cv.width = size; cv.height = size;
    var cc = cv.getContext('2d');
    var img = cc.createImageData(size, size);
    var data = img.data;
    var fbmA = makeFbm(seed);
    var fbmB = makeFbm(seed * 3 + 17);
    for (var y = 0; y < size; y++) {
      var v = y / size;
      for (var x = 0; x < size; x++) {
        var u = x / size;
        var n1 = fbmA(u, v) - 0.5;
        var n2 = fbmB(u, v) - 0.5;
        var k = 1 + n1 * blotch + n2 * grain;
        var idx = (y * size + x) * 4;
        data[idx] = clamp(base[0] * k, 0, 255);
        data[idx + 1] = clamp(base[1] * k, 0, 255);
        data[idx + 2] = clamp(base[2] * k, 0, 255);
        data[idx + 3] = 255;
      }
    }
    cc.putImageData(img, 0, 0);
    var map = new THREE.CanvasTexture(cv);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.encoding = THREE.sRGBEncoding;
    map.anisotropy = maxAniso;

    var bs = 96;
    var bcv = document.createElement('canvas');
    bcv.width = bs; bcv.height = bs;
    var bc = bcv.getContext('2d');
    var bimg = bc.createImageData(bs, bs);
    var bd = bimg.data;
    for (var y2 = 0; y2 < bs; y2++) {
      var v2 = y2 / bs;
      for (var x2 = 0; x2 < bs; x2++) {
        var u2 = x2 / bs;
        var m1 = fbmA(u2, v2) - 0.5;
        var m2 = fbmB(u2, v2) - 0.5;
        var val = clamp(128 + m1 * blotch * 300 + m2 * grain * 340, 0, 255);
        var i2 = (y2 * bs + x2) * 4;
        bd[i2] = bd[i2 + 1] = bd[i2 + 2] = val; bd[i2 + 3] = 255;
      }
    }
    bc.putImageData(bimg, 0, 0);
    var bump = new THREE.CanvasTexture(bcv);
    bump.wrapS = bump.wrapT = THREE.RepeatWrapping;

    return {
      map: map, bump: bump,
      at: function (rx, ry) {
        return { map: cloneTex(map, rx, ry), bump: cloneTex(bump, rx, ry) };
      }
    };
  }

  /* 格子贴图上的细纸纹（multiply 叠加，压掉塑料亮面感） */
  function buildGrainCanvas() {
    var s = 128;
    var cv = document.createElement('canvas');
    cv.width = s; cv.height = s;
    var cc = cv.getContext('2d');
    var img = cc.createImageData(s, s);
    var d = img.data;
    var fbm = makeFbm(20261228);
    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var n = clamp(240 + (fbm(x / s, y / s) - 0.5) * 46, 210, 255);
        var i = (y * s + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = n; d[i + 3] = 255;
      }
    }
    cc.putImageData(img, 0, 0);
    return cv;
  }

  /* ============================================================
     格子顶面贴图（柔和纸感配色）
     ============================================================ */
  function overlayText(ctx, text, color, veil) {
    var S = 512;
    rr(ctx, 0, 0, S, S, 48);
    ctx.fillStyle = veil; ctx.fill();
    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.rotate(-0.3);
    ctx.font = '800 104px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  function tileCard(ctx, S, bg, frame) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = frame;
    ctx.fillRect(0, 0, S, S);
    rr(ctx, 8, 8, S - 16, S - 16, 42);
    ctx.fillStyle = bg;
    ctx.fill();
  }

  function tileShade(ctx, S) {
    var g = ctx.createLinearGradient(0, 8, 0, S - 8);
    g.addColorStop(0, 'rgba(255, 252, 240, 0.16)');
    g.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
    g.addColorStop(1, 'rgba(58, 44, 22, 0.12)');
    rr(ctx, 8, 8, S - 16, S - 16, 42);
    ctx.fillStyle = g;
    ctx.fill();
  }

  function tileGrain(ctx, tm, S) {
    if (!grainCanvas) return;
    if (!tm.grainPat) tm.grainPat = ctx.createPattern(grainCanvas, 'repeat');
    if (!tm.grainPat) return;
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = tm.grainPat;
    ctx.fillRect(0, 0, S, S);
    ctx.restore();
  }

  function paintTile(ctx, tm, st, owner, S) {
    var def = tm.def;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (def.type === 'property') {
      var c = def.city;
      var owned = !!owner;
      var bld = st && st.build ? st.build : null;
      var bdef = bld && C.buildings ? C.buildings[bld] : null;
      var mort = st && st.mortgaged;
      var pmort = st && st.punishMortgaged;

      tileCard(ctx, S, owned ? owner.light : '#F3EBD8', '#E2D4B8');

      // 色组描边
      rr(ctx, 28, 28, S - 56, S - 56, 34);
      ctx.lineWidth = 10;
      ctx.strokeStyle = c.groupColor;
      ctx.stroke();

      // 顶部色带 + 城市名
      rr(ctx, 36, 36, S - 72, 112, [26, 26, 0, 0]);
      ctx.fillStyle = c.groupColor;
      ctx.fill();
      drawFitted(ctx, c.name, S / 2, 92, 430, 90, '#FFFBF0', '800');

      // 基础地价
      drawFitted(ctx, '¥' + c.price, S / 2, 248, 410, 92, '#3C3426', '800');
      ctx.font = '500 30px ' + FONT;
      ctx.fillStyle = '#8B7D61';
      ctx.fillText('基 础 地 价', S / 2, 330);

      // 建筑标签（旅馆 / 科研所 / 餐馆 + 等级，空地显示可建造）
      var blv = bdef ? (C.clampLevel ? C.clampLevel((st && st.level) || 1) : Math.max(1, Math.min(3, (st && st.level) || 1))) : 0;
      if (bdef) {
        rr(ctx, S / 2 - 150, 358, 300, 66, 33);
        ctx.fillStyle = bdef.color;
        ctx.fill();
        ctx.font = '800 38px ' + FONT;
        ctx.fillStyle = '#FFFBF2';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(bdef.name + ' Lv.' + blv, S / 2, 392);
      } else {
        rr(ctx, S / 2 - 114, 366, 228, 50, 25);
        ctx.fillStyle = 'rgba(96, 82, 56, 0.10)';
        ctx.fill();
        ctx.font = '700 30px ' + FONT;
        ctx.fillStyle = '#9A8B6C';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('可 建 造', S / 2, 391);
      }

      // 底部：建筑名 + 等级 + 地主
      ctx.font = '600 33px ' + FONT;
      ctx.textAlign = 'left';
      ctx.fillStyle = bdef ? bdef.color : '#6F6248';
      ctx.fillText(bdef ? (bdef.name + ' Lv.' + blv) : '空地', 44, 456);
      ctx.textAlign = 'right';
      if (owned) {
        ctx.fillStyle = owner.dark;
        ctx.fillText(owner.name, S - 44, 454, 170);
      } else {
        ctx.fillStyle = '#96896D';
        ctx.fillText('待售', S - 44, 454);
      }

      if (mort) overlayText(ctx, '已抵押', 'rgba(62,82,112,0.95)', 'rgba(252,250,244,0.58)');
      else if (pmort) overlayText(ctx, '罚押中', 'rgba(186,78,38,0.95)', 'rgba(252,250,244,0.52)');
      return;
    }

    if (def.type === 'start') {
      tileCard(ctx, S, '#F5E6BC', '#DFBF74');
      rr(ctx, 28, 28, S - 56, S - 56, 34); ctx.lineWidth = 10; ctx.strokeStyle = '#D2A13A'; ctx.stroke();
      drawFitted(ctx, '起点', S / 2, 152, 420, 124, '#5A4108', '800');
      ctx.fillStyle = '#C68E22';
      ctx.beginPath();
      ctx.moveTo(180, 300); ctx.lineTo(276, 300); ctx.lineTo(276, 258); ctx.lineTo(372, 328);
      ctx.lineTo(276, 398); ctx.lineTo(276, 356); ctx.lineTo(180, 356); ctx.closePath(); ctx.fill();
      drawFitted(ctx, '经过 +2000', S / 2, 452, 420, 60, '#775912', '700');
      return;
    }

    if (def.type === 'jail') {
      tileCard(ctx, S, '#DCE3EC', '#A9B5C5');
      rr(ctx, 28, 28, S - 56, S - 56, 34); ctx.lineWidth = 10; ctx.strokeStyle = '#8292A8'; ctx.stroke();
      ctx.fillStyle = '#5A6A82';
      for (var b = 0; b < 5; b++) {
        rr(ctx, 130 + b * 62, 72, 30, 170, 12); ctx.fill();
      }
      rr(ctx, 108, 60, 296, 22, 11); ctx.fill();
      drawFitted(ctx, '监狱', S / 2, 340, 420, 108, '#2E3C50', '800');
      drawFitted(ctx, '停留即入狱', S / 2, 448, 420, 52, '#566780', '600');
      return;
    }

    if (def.type === 'hospital') {
      // 「菜狗」医院：薄荷绿医疗卡 + 红十字
      tileCard(ctx, S, '#D9EEE8', '#93C2B4');
      rr(ctx, 28, 28, S - 56, S - 56, 34); ctx.lineWidth = 10; ctx.strokeStyle = '#4E9B86'; ctx.stroke();
      rr(ctx, 74, 62, 164, 164, 40);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.fillStyle = '#E2574C';
      rr(ctx, S / 2 - 26, 82, 52, 124, 14); ctx.fill();
      rr(ctx, 74 + 82 - 62, 144, 124, 52, 14); ctx.fill();
      drawFitted(ctx, '菜狗医院', S / 2, 292, 430, 92, '#1F5E4E', '800');
      drawFitted(ctx, '受伤送医 · 救护车 ¥1000', S / 2, 388, 450, 48, '#3A7766', '700');
      drawFitted(ctx, '住院暂停 1 回合', S / 2, 448, 420, 42, '#5A8F7F', '600');
      return;
    }

    if (def.type === 'shop') {
      // 道具商店：暖橙商店卡 + 购物袋
      tileCard(ctx, S, '#FBEBD0', '#DAB077');
      rr(ctx, 28, 28, S - 56, S - 56, 34); ctx.lineWidth = 10; ctx.strokeStyle = '#D58B3A'; ctx.stroke();
      // 遮阳棚条纹
      var awY = 62, awW = 300, awH = 78, awX = (S - awW) / 2;
      for (var ai = 0; ai < 6; ai++) {
        ctx.fillStyle = ai % 2 ? '#FFF7E6' : '#E99343';
        rr(ctx, awX + ai * awW / 6, awY, awW / 6 + 1, awH, ai === 0 ? [18, 0, 0, 18] : (ai === 5 ? [0, 18, 18, 0] : [0, 0, 0, 0]));
        ctx.fill();
      }
      // 购物袋
      rr(ctx, S / 2 - 70, 178, 140, 120, 24);
      ctx.fillStyle = '#F4A94E'; ctx.fill();
      ctx.strokeStyle = '#B96B20'; ctx.lineWidth = 10;
      ctx.beginPath(); ctx.arc(S / 2, 182, 32, Math.PI, 0); ctx.stroke();
      ctx.fillStyle = '#FFF7E6';
      ctx.font = '800 56px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('?', S / 2, 240);
      drawFitted(ctx, '道具商店', S / 2, 350, 420, 86, '#7A4410', '800');
      drawFitted(ctx, '购买道具卡 · 每种限购 1 张', S / 2, 436, 450, 44, '#996226', '700');
      return;
    }

    if (def.type === 'free') {
      tileCard(ctx, S, '#D7E6CF', '#9CBE9A');
      rr(ctx, 28, 28, S - 56, S - 56, 34); ctx.lineWidth = 10; ctx.strokeStyle = '#74A57B'; ctx.stroke();
      drawFitted(ctx, '免费停车', S / 2, 170, 430, 106, '#265738', '800');
      drawFitted(ctx, '安心歇一歇', S / 2, 286, 420, 56, '#3E6F4F', '600');
      ctx.beginPath(); ctx.arc(S / 2, 398, 58, 0, Math.PI * 2);
      ctx.fillStyle = '#5A9470'; ctx.fill();
      ctx.font = '800 86px ' + FONT; ctx.fillStyle = '#FAF8EE';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('P', S / 2, 400);
      return;
    }

    if (def.type === 'chance') {
      tileCard(ctx, S, '#D8E6F0', '#9DB9CC');
      rr(ctx, 28, 28, S - 56, S - 56, 34); ctx.lineWidth = 10; ctx.strokeStyle = '#6E9DBE'; ctx.stroke();
      drawFitted(ctx, '?', S / 2, 168, 260, 168, '#3D7CA2', '800');
      drawFitted(ctx, '机会', S / 2, 330, 420, 96, '#28516B', '800');
      drawFitted(ctx, '抽一张机会卡', S / 2, 442, 420, 46, '#4A7791', '600');
      return;
    }

    if (def.type === 'fate') {
      tileCard(ctx, S, '#F1DEE2', '#D8ABB7');
      rr(ctx, 28, 28, S - 56, S - 56, 34); ctx.lineWidth = 10; ctx.strokeStyle = '#D18DA2'; ctx.stroke();
      drawStar(ctx, S / 2, 150, 82, 36, 5);
      ctx.fillStyle = '#D18DA2'; ctx.fill();
      drawFitted(ctx, '命运', S / 2, 310, 420, 96, '#8C3E58', '800');
      drawFitted(ctx, '抽一张命运卡', S / 2, 438, 420, 46, '#99637A', '600');
      return;
    }

    if (def.type === 'tax') {
      tileCard(ctx, S, '#F4E6CD', '#DCBA82');
      rr(ctx, 28, 28, S - 56, S - 56, 34); ctx.lineWidth = 10; ctx.strokeStyle = '#CE9E52'; ctx.stroke();
      drawFitted(ctx, def.name, S / 2, 180, 420, 96, '#77500F', '800');
      drawFitted(ctx, '缴纳 ' + def.amount + ' 元', S / 2, 330, 440, 64, '#986716', '700');
      drawFitted(ctx, '税金交给银行', S / 2, 440, 420, 42, '#9C7E48', '600');
      return;
    }
  }

  function drawTile(i, st, owner) {
    var tm = tileMeshes[i];
    if (!tm) return;
    var ctx = tm.ctx;
    var S = 512;
    ctx.clearRect(0, 0, S, S);
    paintTile(ctx, tm, st, owner, S);
    tileShade(ctx, S);
    tileGrain(ctx, tm, S);
  }

  /* ============================================================
     共享几何 / 材质 / 灯光 / 环境
     ============================================================ */
  function initShared() {
    grainCanvas = buildGrainCanvas();

    var sGrass = makeSurface(192, [150, 181, 133], 0.16, 0.10, 11);
    var sStone = makeSurface(192, [224, 213, 192], 0.09, 0.06, 23);
    var sSand = makeSurface(192, [198, 178, 144], 0.14, 0.09, 37);
    var sWood = makeSurface(192, [160, 129, 95], 0.16, 0.10, 41);
    var sWater = makeSurface(192, [146, 182, 189], 0.14, 0.03, 53);
    var sBody = makeSurface(192, [216, 204, 180], 0.10, 0.07, 67);
    var sPlinth = makeSurface(192, [178, 160, 132], 0.12, 0.08, 71);

    sharedGeo = {
      houseBody: new THREE.BoxGeometry(0.36, 0.27, 0.36),
      houseRoof: new THREE.ConeGeometry(0.31, 0.23, 4),
      hotelBody: new THREE.BoxGeometry(0.68, 0.5, 0.54),
      hotelRoof: new THREE.ConeGeometry(0.56, 0.3, 4),
      win: new THREE.BoxGeometry(0.11, 0.11, 0.04),
      door: new THREE.BoxGeometry(0.11, 0.16, 0.03),
      plinth: new THREE.BoxGeometry(T * 0.97, PLINTH_H, T * 0.97),
      body: new THREE.BoxGeometry(T * 0.90, BODY_H, T * 0.90),
      cap: new THREE.BoxGeometry(T * 0.95, CAP_H, T * 0.95),
      // 归属标记：绕砖身的彩色腰带 + 顶面小旗
      ownerBandF: new THREE.BoxGeometry(T * 0.90, 0.13, 0.05),
      ownerBandS: new THREE.BoxGeometry(0.05, 0.13, T * 0.90),
      flagPole: new THREE.CylinderGeometry(0.026, 0.034, 0.64, 8),
      flagFinial: new THREE.SphereGeometry(0.056, 10, 8),
      flagPennant: (function () {
        var shp = new THREE.Shape();
        shp.moveTo(0, 0.105); shp.lineTo(0.38, 0.0); shp.lineTo(0, -0.105); shp.closePath();
        var g = new THREE.ExtrudeGeometry(shp, { depth: 0.024, bevelEnabled: false });
        g.translate(0, 0, -0.012);
        return g;
      })()
    };

    function stdMat(surf, bumpScale, rough, color) {
      var mat = new THREE.MeshStandardMaterial({
        map: surf.map, bumpMap: surf.bump, bumpScale: bumpScale || 0.015,
        roughness: rough == null ? 0.92 : rough, metalness: 0
      });
      if (color != null) mat.color.setHex(color);
      return mat;
    }

    sharedMat = {
      platform: stdMat(sStone.at(5, 4), 0.02, 0.94),
      grass: stdMat(sGrass.at(7, 7), 0.03, 0.96),
      plazaGrass: stdMat(sGrass.at(4, 3), 0.03, 0.96),
      pad: stdMat(sStone.at(2, 2), 0.015, 0.92),
      island: stdMat(sSand.at(9, 1.4), 0.02, 0.95),
      wood: stdMat(sWood.at(8, 1.2), 0.02, 0.88),
      water: stdMat(sWater.at(3, 3), 0.01, 0.34),
      fountainWater: new THREE.MeshStandardMaterial({ color: 0x6f9dae, emissive: 0x2f6f82, emissiveIntensity: 0.16, roughness: 0.26, metalness: 0.02 }),
      fountainStone: new THREE.MeshStandardMaterial({ map: sStone.at(2, 2).map, bumpMap: sStone.at(2, 2).bump, bumpScale: 0.012, roughness: 0.88, metalness: 0 }),
      tileBody: stdMat(sBody.at(1, 1), 0.02, 0.93),
      capSide: stdMat(sStone.at(1, 1), 0.015, 0.9),
      plinth: stdMat(sPlinth.at(1, 1), 0.02, 0.95),
      wall: new THREE.MeshStandardMaterial({ color: 0xf1e8d6, bumpMap: sStone.bump, bumpScale: 0.012, roughness: 0.92, metalness: 0 }),
      wall2: new THREE.MeshStandardMaterial({ color: 0xeadfc9, bumpMap: sStone.bump, bumpScale: 0.012, roughness: 0.92, metalness: 0 }),
      win: new THREE.MeshStandardMaterial({ color: 0x3a5367, roughness: 0.35, metalness: 0.05 }),
      door: new THREE.MeshStandardMaterial({ color: 0x73533a, roughness: 0.8, metalness: 0 }),
      roofHotel: new THREE.MeshStandardMaterial({ color: 0xa9523d, roughness: 0.84, metalness: 0 }),
      trunk: new THREE.MeshStandardMaterial({ color: 0x8a694b, roughness: 0.9, metalness: 0 }),
      leaf1: new THREE.MeshStandardMaterial({ color: 0x6d9767, roughness: 0.92, metalness: 0 }),
      leaf2: new THREE.MeshStandardMaterial({ color: 0x82aa75, roughness: 0.92, metalness: 0 }),
      flagPole: new THREE.MeshStandardMaterial({ color: 0x6f5a44, roughness: 0.55, metalness: 0.05 }),
      flagFinial: new THREE.MeshStandardMaterial({ color: 0xd9b45e, roughness: 0.45, metalness: 0.1, emissive: 0x3a2c0c, emissiveIntensity: 0.4 }),
      roofs: {}
    };
  }

  function roofMat(groupKey) {
    if (!sharedMat.roofs[groupKey]) {
      var col = new THREE.Color(C.groups[groupKey].color).lerp(new THREE.Color(0x7b6d61), 0.18);
      sharedMat.roofs[groupKey] = new THREE.MeshStandardMaterial({ color: col, roughness: 0.84, metalness: 0 });
    }
    return sharedMat.roofs[groupKey];
  }

  function buildLights() {
    // 天空/地面半球光：柔和的冷天光 + 暖地面反光
    scene.add(new THREE.HemisphereLight(0xdce8f2, 0x8f7f69, 0.5));

    // 主光：暖色斜阳（低角度，柔和长影）
    var sun = new THREE.DirectionalLight(0xfff0d8, 1.05);
    sun.position.set(-15, 22, 16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    var sc = sun.shadow.camera;
    sc.left = -28; sc.right = 28; sc.top = 28; sc.bottom = -28; sc.near = 1; sc.far = 110;
    sc.updateProjectionMatrix();
    sun.shadow.bias = -0.00035;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);
    scene.add(sun.target);

    // 冷色补光（不投影）
    var fill = new THREE.DirectionalLight(0xb9d0ea, 0.24);
    fill.position.set(18, 9, -13);
    scene.add(fill);

    // 正面极弱暖色轮廓光
    var rim = new THREE.DirectionalLight(0xffe4c2, 0.14);
    rim.position.set(8, 11, 26);
    scene.add(rim);
  }

  function buildEnvironment() {
    // 天空：灰蓝 → 暖地平线的柔和渐变
    var scv = document.createElement('canvas');
    scv.width = 4; scv.height = 512;
    var sctx = scv.getContext('2d');
    var grad = sctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, '#a7bfcd');
    grad.addColorStop(0.45, '#c3d4d6');
    grad.addColorStop(0.78, '#d9d8ca');
    grad.addColorStop(1, '#e2d7c0');
    sctx.fillStyle = grad; sctx.fillRect(0, 0, 4, 512);
    var skyTex = new THREE.CanvasTexture(scv);
    skyTex.encoding = THREE.sRGBEncoding;
    scene.background = skyTex;

    // 水面
    var water = new THREE.Mesh(new THREE.CircleGeometry(130, 72), sharedMat.water);
    water.rotation.x = -Math.PI / 2;
    water.position.y = -1.22;
    water.receiveShadow = true;
    scene.add(water);

    // 小岛底座：沙岩层 + 草地（随 40 格棋盘同步扩大）
    var island = new THREE.Mesh(new THREE.CylinderGeometry(ISLAND_R_TOP, ISLAND_R_BOT, 1.42, 80), sharedMat.island);
    island.position.y = -0.69;
    island.receiveShadow = true;
    island.castShadow = true;
    scene.add(island);

    var grass = new THREE.Mesh(new THREE.CircleGeometry(ISLAND_R_TOP - 0.32, 80), sharedMat.grass);
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = 0.04;
    grass.receiveShadow = true;
    scene.add(grass);

    // 棋盘底板（16 格环宽 × 12 列 / 10 行砖块，外扩留出边距）
    var plat = new THREE.Mesh(new THREE.BoxGeometry(28.8, 0.22, 24.4), sharedMat.platform);
    plat.position.y = 0.09;
    plat.receiveShadow = true;
    plat.castShadow = true;
    scene.add(plat);

    // 木质围边
    var rim = new THREE.Mesh(new THREE.BoxGeometry(29.6, 0.13, 25.2), sharedMat.wood);
    rim.position.y = 0.045;
    rim.receiveShadow = true;
    rim.castShadow = true;
    scene.add(rim);

    buildPlaza();
    buildEcology();
    buildClouds();
    buildSpecialModels();
    buildJailModel();
  }

  /* ============================================================
     圆岛周围的卡通 3D 云朵：
     v18：恢复为 9 朵（约为 v16 的一半），像 v13 一样沿圆岛外圈缓慢公转（约 160~260 秒一圈），
     保持错落的高度、大小与初始屏幕相对位置，叠加轻微上下起伏与呼吸缩放；仍可点击互动
     ============================================================ */
  function buildClouds() {
    cloudItems = [];
    cloudLayer = new THREE.Group();
    cloudLayer.name = 'cloudLayer';
    var geo = new THREE.SphereGeometry(1, 16, 12);
    var matMain = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0, emissive: 0xc9d8e2, emissiveIntensity: 0.34 });
    var matShade = new THREE.MeshStandardMaterial({ color: 0xf0f5f7, roughness: 0.98, metalness: 0, emissive: 0xb5c6d1, emissiveIntensity: 0.30 });
    // 每朵云由几团大小不一的软球拼成，带一点底部的浅灰蓝层次
    var puffs = [
      { x: 0.00, y: 0.16, z: 0.00, sx: 1.15, sy: 0.86, sz: 0.92, shade: false },
      { x: -0.92, y: -0.02, z: 0.06, sx: 0.78, sy: 0.62, sz: 0.72, shade: true },
      { x: 0.92, y: -0.04, z: -0.04, sx: 0.84, sy: 0.64, sz: 0.74, shade: true },
      { x: -0.38, y: 0.42, z: -0.05, sx: 0.66, sy: 0.58, sz: 0.62, shade: false },
      { x: 0.42, y: 0.34, z: 0.05, sx: 0.72, sy: 0.6, sz: 0.66, shade: false },
      { x: 0.02, y: -0.14, z: 0.08, sx: 1.38, sy: 0.44, sz: 0.78, shade: true }
    ];
    // a: 初始公转角度（弧度，沿用 v13 的 9 朵均匀排布，0=屏幕右侧方向，逆时针分布）
    // r/y/s: 半径/高度/大小；sp: 公转角速度（弧度/秒，约 160~260 秒一圈）；phase: 浮动相位；spin: 自转基准
    var defs = [
      { a: 0.15, r: 22.9, y: 4.7, s: 0.96, sp: 0.034, phase: 0.2, spin: 0.035 },
      { a: 0.95, r: 23.2, y: 5.4, s: 1.06, sp: 0.026, phase: 1.5, spin: -0.03 },
      { a: 1.80, r: 22.4, y: 4.4, s: 0.90, sp: 0.038, phase: 2.6, spin: 0.028 },
      { a: 2.55, r: 23.0, y: 5.0, s: 1.00, sp: 0.024, phase: 3.7, spin: -0.04 },
      { a: 3.35, r: 22.6, y: 4.6, s: 0.92, sp: 0.032, phase: 4.8, spin: 0.03 },
      { a: 4.05, r: 23.1, y: 5.5, s: 1.08, sp: 0.029, phase: 5.5, spin: -0.026 },
      { a: 4.85, r: 22.7, y: 4.8, s: 0.95, sp: 0.040, phase: 0.9, spin: 0.036 },
      { a: 5.60, r: 22.4, y: 4.4, s: 0.88, sp: 0.031, phase: 2.0, spin: -0.032 },
      { a: 6.18, r: 22.9, y: 5.1, s: 0.98, sp: 0.036, phase: 3.1, spin: 0.03 }
    ];
    // 让初始排布跟随新镜头方位角一起旋转，保持与 v13 相同的屏幕相对位置
    var aShift = CAM_AZ - Math.PI / 4;
    defs.forEach(function (d) {
      var g = new THREE.Group();
      puffs.forEach(function (p) {
        var m = new THREE.Mesh(geo, p.shade ? matShade : matMain);
        m.position.set(p.x, p.y, p.z);
        m.scale.set(p.sx, p.sy, p.sz);
        m.castShadow = false;
        m.receiveShadow = false;
        g.add(m);
      });
      g.scale.setScalar(d.s);
      g.userData.baseScale = d.s;
      var a0 = d.a + aShift;
      g.position.set(Math.cos(a0) * d.r, d.y, Math.sin(a0) * d.r);
      cloudLayer.add(g);
      cloudItems.push({
        group: g, a0: a0, r: d.r, y: d.y, speed: d.sp,
        phase: d.phase, spin0: d.spin, angle: a0
      });
      registerTarget(g, { kind: 'cloud', node: g, cloud: true, clickHeight: 0.12 });
    });
    scene.add(cloudLayer);
  }

  function addTree(x, z, s) {
    s = (s || 1) * 0.92;
    var g = new THREE.Group();
    var trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * s, 0.13 * s, 0.48 * s, 8), sharedMat.trunk);
    trunk.position.y = 0.24 * s;
    var c1 = new THREE.Mesh(new THREE.ConeGeometry(0.54 * s, 0.8 * s, 8), sharedMat.leaf1);
    c1.position.y = 0.83 * s;
    var c2 = new THREE.Mesh(new THREE.ConeGeometry(0.4 * s, 0.6 * s, 8), sharedMat.leaf2);
    c2.position.y = 1.24 * s;
    g.add(trunk); g.add(c1); g.add(c2);
    g.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.position.set(x, 0.32, z);
    scene.add(g);
    registerTarget(g, { kind: 'tree', clickHeight: 0.85 * (s || 1) });
    return g;
  }

  function addBush(x, z, colorHex, s) {
    s = s || 1;
    // 独立 Group，原点放在广场草地表面，点击时围绕根部压缩 / 倾斜摇晃
    var g = new THREE.Group();
    g.position.set(x, 0.32, z);
    var m = new THREE.Mesh(new THREE.SphereGeometry(0.34 * s, 14, 11),
      new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.93, metalness: 0 }));
    m.scale.y = 0.72;
    m.position.y = 0.13;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    scene.add(g);
    registerTarget(g, { kind: 'bush', clickHeight: 0.13 + 0.12 * s });
    return g;
  }

  function buildPlaza() {
    // 中心广场绿地（随 40 格棋盘扩大，保持四周留出与棋盘砖块之间的草带）
    var plaza = new THREE.Mesh(new THREE.BoxGeometry(17.8, 0.12, 15.4), sharedMat.plazaGrass);
    plaza.position.set(0, 0.26, 0);
    plaza.receiveShadow = true;
    plaza.castShadow = true;
    scene.add(plaza);

    var pad = new THREE.Mesh(new THREE.CircleGeometry(3.5, 48), sharedMat.pad);
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.325;
    pad.receiveShadow = true;
    scene.add(pad);

    // 喷泉（静态池体 + 动态喷水：中央水柱 / 8 道抛物线水弧 / 循环水珠 / 水面涟漪）
    fountainJet = null; fountainCrown = null; fountainBlob = null;
    fountainDrops = []; fountainRings = [];
    var stone = sharedMat.fountainStone;
    var pool = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.62, 0.3, 36), stone);
    pool.position.y = 0.47;
    pool.castShadow = true; pool.receiveShadow = true;
    scene.add(pool);

    var water = new THREE.Mesh(new THREE.CircleGeometry(1.24, 36), sharedMat.fountainWater);
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.625;
    scene.add(water);

    var frim = new THREE.Mesh(new THREE.TorusGeometry(1.34, 0.1, 8, 40), stone);
    frim.rotation.x = Math.PI / 2;
    frim.position.y = 0.645;
    frim.castShadow = true;
    scene.add(frim);

    var ped = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 0.62, 16), stone);
    ped.position.y = 0.92;
    ped.castShadow = true;
    scene.add(ped);

    var bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.22, 0.16, 24), stone);
    bowl.position.y = 1.22;
    bowl.castShadow = true;
    scene.add(bowl);

    var blob = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), sharedMat.fountainWater);
    blob.position.y = 1.4;
    scene.add(blob);
    fountainBlob = blob;

    var flowMat = new THREE.MeshStandardMaterial({
      color: 0xbfeeff, emissive: 0x62c3ea, emissiveIntensity: 0.55,
      roughness: 0.14, metalness: 0, transparent: true, opacity: 0.82
    });
    var arcMat = new THREE.MeshBasicMaterial({ color: 0xa9e5fa, transparent: true, opacity: 0.55, depthWrite: false });
    var dropGeo = new THREE.SphereGeometry(0.062, 8, 6);
    var dropMat = new THREE.MeshStandardMaterial({
      color: 0xd6f6ff, emissive: 0x7ad2f2, emissiveIntensity: 0.7,
      roughness: 0.1, metalness: 0, transparent: true, opacity: 0.9
    });

    // 中央水柱（从上层石碗中心向上喷出，高度与粗细随节奏轻微脉动）
    var JET_BASE_Y = 1.32, JET_H = 1.38;
    var jet = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.075, JET_H, 12, 1, true), flowMat);
    jet.position.y = JET_BASE_Y + JET_H / 2;
    scene.add(jet);
    fountainJet = jet;
    var jetCore = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.05, JET_H * 0.86, 10, 1, true), dropMat);
    jetCore.position.y = JET_BASE_Y + JET_H * 0.43;
    scene.add(jetCore);
    fountainJet.userData.core = jetCore;
    // 水柱顶端翻涌的水花团
    var crown = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), flowMat);
    crown.position.y = JET_BASE_Y + JET_H + 0.04;
    crown.scale.set(1.15, 0.72, 1.15);
    scene.add(crown);
    fountainCrown = crown;

    // 8 道向外抛射的抛物线水弧 + 每道 3 颗沿弧线循环飞溅的水珠
    var ARC_START_Y = JET_BASE_Y + JET_H - 0.18;
    var ARC_END_Y = 0.66;
    var ARC_END_R = 1.0;
    var ARC_FLIGHT = 1.18;
    var ARC_GRAV = 6.4;
    var vy0 = (ARC_END_Y - ARC_START_Y + 0.5 * ARC_GRAV * ARC_FLIGHT * ARC_FLIGHT) / ARC_FLIGHT;
    var vr0 = (ARC_END_R - 0.06) / ARC_FLIGHT;
    var ARC_N = 8;
    for (var ai = 0; ai < ARC_N; ai++) {
      var ang = (ai / ARC_N) * Math.PI * 2 + Math.PI / 8;
      var ca = Math.cos(ang), sa = Math.sin(ang);
      var pts = [];
      for (var pi = 0; pi <= 10; pi++) {
        var tt = (pi / 10) * ARC_FLIGHT;
        var rr = 0.06 + vr0 * tt;
        var yy = ARC_START_Y + vy0 * tt - 0.5 * ARC_GRAV * tt * tt;
        pts.push(new THREE.Vector3(ca * rr, Math.max(ARC_END_Y - 0.04, yy), sa * rr));
      }
      var curve = new THREE.CatmullRomCurve3(pts);
      var tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 18, 0.028, 5, false), arcMat);
      scene.add(tube);
      for (var di = 0; di < 3; di++) {
        var drop = new THREE.Mesh(dropGeo, dropMat);
        scene.add(drop);
        fountainDrops.push({
          mesh: drop, curve: curve,
          phase: (ai * 0.13 + di / 3) % 1,
          speed: 0.9 + (ai % 3) * 0.025
        });
      }
    }
    // 水面涟漪圈（3 个错开扩散，向外淡出）
    for (var ri = 0; ri < 3; ri++) {
      var rMat = new THREE.MeshBasicMaterial({ color: 0xeafaff, transparent: true, opacity: 0.35, depthWrite: false });
      var ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 0.91, 40), rMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.636;
      scene.add(ring);
      fountainRings.push({ mesh: ring, mat: rMat, phase: ri / 3, speed: 0.36 });
    }

    // 树（靠后的几棵略矮，避免低视角遮挡后排格子）
    [[-7.25, 5.25, 1.0], [7.25, 5.25, 1.0], [-7.25, -5.25, 0.82], [7.25, -5.25, 0.82],
     [-7.75, 0.1, 0.86], [7.75, 0.1, 0.86], [0, 6.05, 0.84], [0, -6.05, 0.78]
    ].forEach(function (p) { addTree(p[0], p[1], p[2]); });

    // 灌木 / 小花
    addBush(-5.6, 3.0, 0x74a37a, 1.0);
    addBush(5.6, 3.0, 0x74a37a, 1.0);
    addBush(-5.6, -3.0, 0x82ae86, 0.95);
    addBush(5.6, -3.0, 0x82ae86, 0.95);
    addBush(-3.9, 4.7, 0xcf9aa8, 0.55);
    addBush(3.9, 4.7, 0xcbb077, 0.55);
    addBush(-3.9, -4.7, 0xcbb077, 0.55);
    addBush(3.9, -4.7, 0xcf9aa8, 0.55);
    addBush(-5.9, -1.6, 0x7bae6f, 0.72);
    addBush(5.9, -1.6, 0x7bae6f, 0.72);
  }

  /* ============================================================
     棋盘外围生态：卡通圆冠树 / 松树 / 灌木 / 花丛 / 石头 / 蘑菇 / 小池塘
     前侧（朝向镜头 +x/+z）只放矮植被，后侧放高树做背景，避免遮挡棋盘
     ============================================================ */
  function buildEcology() {
    var rnd = mulberry32(20261228);
    var geo = {
      sph: new THREE.SphereGeometry(1, 14, 10),
      dome: new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      cone: new THREE.ConeGeometry(1, 1, 9),
      cyl: new THREE.CylinderGeometry(1, 1, 1, 8),
      blob: new THREE.IcosahedronGeometry(1, 1),
      tiny: new THREE.SphereGeometry(1, 8, 6)
    };
    function mk(hex, rough, extra) {
      var p = { color: hex, roughness: rough == null ? 0.93 : rough, metalness: 0 };
      if (extra) for (var k in extra) p[k] = extra[k];
      return new THREE.MeshStandardMaterial(p);
    }
    var MAT = {
      trunk: mk(0x9a7a58, 0.9),
      leaf: [mk(0x7eb26c), mk(0x6ba063), mk(0x93c17d), mk(0x5f9568)],
      pine: [mk(0x5f9474, 0.92), mk(0x6ea985, 0.92), mk(0x558a72, 0.92)],
      bush: [mk(0x7bae6f), mk(0x89b87a), mk(0x62986a)],
      flower: [mk(0xe9949f, 0.78), mk(0xf2c66b, 0.78), mk(0xf6f0e2, 0.78), mk(0xb9a1dd, 0.78), mk(0xf1a37c, 0.78)],
      flowerCore: mk(0xf4d35e, 0.7),
      stem: mk(0x7a9c62, 0.9),
      rock: mk(0xb8b0a1, 0.95),
      rock2: mk(0xa59d8e, 0.95),
      mushCap: mk(0xd27b6a, 0.68),
      mushStem: mk(0xf1ead9, 0.86),
      mushDot: mk(0xfbf5e8, 0.8),
      reed: mk(0x6f9c6f, 0.88),
      cattail: mk(0x8a6a4a, 0.85),
      lily: mk(0x7cae6e, 0.7),
      lotus: mk(0xf0b6c4, 0.72),
      pondRim: mk(0xbcb4a4, 0.92),
      pondWater: new THREE.MeshStandardMaterial({ color: 0x7aa9b8, roughness: 0.22, metalness: 0.03, transparent: true, opacity: 0.94 })
    };

    var eco = new THREE.Group();
    eco.name = 'ecology';
    var GY = 0.04;                                // 草地表面高度

    function M(geometry, material, x, y, z, sx, sy, sz, ry, shadow) {
      var mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      if (sx != null) mesh.scale.set(sx, sy, sz);
      if (ry) mesh.rotation.y = ry;
      if (shadow !== false) { mesh.castShadow = true; mesh.receiveShadow = true; }
      else mesh.receiveShadow = true;
      eco.add(mesh);
      return mesh;
    }

    // 圆冠卡通树：树干 + 几团饱满的球形树冠（独立 Group，便于从树根处整体压缩与摇晃）
    function treePart(g, geometry, material, lx, ly, lz, sx, sy, sz, ry) {
      var mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(lx, ly, lz);
      mesh.scale.set(sx, sy, sz);
      if (ry) mesh.rotation.y = ry;
      mesh.castShadow = true; mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    }
    function roundTree(x, z, s, v) {
      var ry = rnd() * Math.PI * 2;
      var g = new THREE.Group();
      g.position.set(x, GY, z);
      treePart(g, geo.cyl, MAT.trunk, 0, 0.26 * s, 0, 0.105 * s, 0.52 * s, 0.105 * s, ry);
      treePart(g, geo.sph, MAT.leaf[v % 4], 0, 0.8 * s, 0, 0.52 * s, 0.48 * s, 0.52 * s, ry);
      treePart(g, geo.sph, MAT.leaf[(v + 1) % 4], 0.27 * s * Math.cos(ry), 0.7 * s, 0.27 * s * Math.sin(ry), 0.34 * s, 0.32 * s, 0.34 * s, ry);
      treePart(g, geo.sph, MAT.leaf[(v + 2) % 4], -0.21 * s * Math.cos(ry), 0.76 * s, -0.21 * s * Math.sin(ry), 0.3 * s, 0.28 * s, 0.3 * s, ry);
      treePart(g, geo.sph, MAT.leaf[(v + 3) % 4], 0.04 * s, 1.15 * s, -0.03 * s, 0.29 * s, 0.27 * s, 0.29 * s, ry);
      eco.add(g);
      registerTarget(g, { kind: 'tree', clickHeight: 0.78 * s });
      return g;
    }

    // 三层塔松（独立 Group，以树干底部为轴心）
    function pine(x, z, s, v) {
      var ry = rnd() * Math.PI * 2;
      var g = new THREE.Group();
      g.position.set(x, GY, z);
      treePart(g, geo.cyl, MAT.trunk, 0, 0.18 * s, 0, 0.075 * s, 0.36 * s, 0.075 * s, ry);
      treePart(g, geo.cone, MAT.pine[v % 3], 0, 0.62 * s, 0, 0.5 * s, 0.62 * s, 0.5 * s, ry);
      treePart(g, geo.cone, MAT.pine[(v + 1) % 3], 0, 0.98 * s, 0, 0.39 * s, 0.54 * s, 0.39 * s, ry);
      treePart(g, geo.cone, MAT.pine[(v + 2) % 3], 0, 1.32 * s, 0, 0.27 * s, 0.46 * s, 0.27 * s, ry);
      eco.add(g);
      registerTarget(g, { kind: 'tree', clickHeight: 0.86 * s });
      return g;
    }

    // 圆滚滚的灌木：包成独立 Group（原点在根部），可点击压缩回弹并轻微摇晃
    function bush(x, z, s, mIdx) {
      var ry = rnd() * Math.PI * 2;
      var mt = MAT.bush[mIdx % 3];
      var g = new THREE.Group();
      g.position.set(x, GY, z);
      treePart(g, geo.sph, mt, 0, 0.26 * s, 0, 0.42 * s, 0.32 * s, 0.42 * s, ry);
      treePart(g, geo.sph, mt, 0.34 * s * Math.cos(ry), 0.2 * s, 0.34 * s * Math.sin(ry), 0.28 * s, 0.24 * s, 0.28 * s, ry);
      treePart(g, geo.sph, MAT.bush[(mIdx + 1) % 3], -0.03 * s, 0.4 * s, 0.02 * s, 0.26 * s, 0.22 * s, 0.26 * s, ry);
      eco.add(g);
      registerTarget(g, { kind: 'bush', clickHeight: 0.3 * s });
      return g;
    }

    // 小雏菊丛
    function flowers(cx, cz, r, n, cIdx) {
      for (var k = 0; k < n; k++) {
        var a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r;
        var x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        var s = 0.72 + rnd() * 0.5;
        M(geo.cyl, MAT.stem, x, GY + 0.11 * s, z, 0.018, 0.22 * s, 0.018, 0, false);
        M(geo.tiny, MAT.flower[(cIdx + k) % 5], x, GY + 0.235 * s, z, 0.088 * s, 0.076 * s, 0.088 * s, rnd() * 3, false);
        M(geo.tiny, MAT.flowerCore, x, GY + 0.255 * s, z, 0.036 * s, 0.03 * s, 0.036 * s, 0, false);
      }
    }

    function rock(x, z, s, dark) {
      var mesh = M(geo.blob, dark ? MAT.rock2 : MAT.rock, x, GY + 0.2 * s, z, s * 0.5, s * 0.34, s * 0.44, rnd() * 6);
      mesh.rotation.x = (rnd() - 0.5) * 0.3;
    }

    function mushroom(x, z, s) {
      M(geo.cyl, MAT.mushStem, x, GY + 0.11 * s, z, 0.06 * s, 0.22 * s, 0.06 * s);
      M(geo.dome, MAT.mushCap, x, GY + 0.19 * s, z, 0.19 * s, 0.15 * s, 0.19 * s);
      for (var k = 0; k < 3; k++) {
        var a = k * 2.1 + 0.4;
        M(geo.tiny, MAT.mushDot, x + Math.cos(a) * 0.095 * s, GY + 0.32 * s, z + Math.sin(a) * 0.095 * s, 0.032 * s, 0.02 * s, 0.032 * s, 0, false);
      }
    }

    function reeds(x, z, n) {
      for (var k = 0; k < n; k++) {
        var ox = (rnd() - 0.5) * 0.28, oz = (rnd() - 0.5) * 0.22;
        var h = 0.42 + rnd() * 0.26;
        var st = M(geo.cyl, MAT.reed, x + ox, GY + h / 2, z + oz, 0.018, h, 0.018, 0, false);
        st.rotation.z = (rnd() - 0.5) * 0.26;
        st.rotation.x = (rnd() - 0.5) * 0.26;
        if (k % 2 === 0) M(geo.tiny, MAT.cattail, x + ox, GY + h * 0.93, z + oz, 0.04, 0.1, 0.04, 0, false);
      }
    }

    // ---- 后侧（远离镜头）高大树丛，做小岛背景 ----
    // -x 侧
    roundTree(-14.5, 2.0, 1.18, 0);
    roundTree(-14.9, -3.0, 1.02, 1);
    roundTree(-13.9, 6.4, 0.9, 2);
    roundTree(-14.3, -6.2, 0.86, 3);
    pine(-14.6, 0.0, 1.05, 0);
    pine(-14.0, 4.2, 0.82, 1);
    pine(-14.5, -4.6, 0.95, 2);
    // -z 侧
    roundTree(-6.9, -13.2, 1.14, 1);
    roundTree(-2.2, -14.1, 1.28, 0);
    roundTree(2.9, -13.3, 1.05, 2);
    roundTree(7.3, -13.7, 1.2, 3);
    pine(-4.6, -13.8, 0.95, 1);
    pine(0.3, -13.0, 0.88, 0);
    pine(5.1, -14.4, 1.0, 2);
    pine(9.3, -12.2, 0.8, 0);
    pine(-9.4, -12.2, 0.86, 1);

    // ---- 前侧（+z 侧）矮花园：花丛 + 灌木 + 小树 + 蘑菇 + 石头 ----
    roundTree(-10.4, 11.9, 0.64, 0);
    roundTree(11.2, 11.3, 0.62, 2);
    bush(-8.0, 11.9, 0.95, 0);
    bush(-3.6, 12.3, 0.85, 1);
    bush(0.8, 11.7, 0.9, 2);
    bush(5.0, 13.2, 1.0, 0);
    bush(8.6, 11.5, 0.85, 1);
    flowers(-8.9, 12.9, 0.85, 6, 0);
    flowers(-4.8, 14.2, 0.9, 6, 1);
    flowers(-1.2, 13.1, 0.8, 6, 2);
    flowers(3.0, 14.1, 0.9, 6, 0);
    flowers(6.8, 12.5, 0.8, 6, 3);
    flowers(9.7, 12.1, 0.7, 5, 1);
    rock(-7.0, 12.6, 0.42, false);
    rock(4.0, 12.0, 0.36, true);
    rock(-10.9, 11.4, 0.34, true);
    mushroom(-1.6, 12.1, 0.95);
    mushroom(7.6, 13.6, 0.8);
    mushroom(-6.3, 13.5, 0.85);

    // ---- +x 侧：小池塘 + 芦苇 + 花草 ----
    var px0 = 14.72, pz0 = -1.15;
    var rimT = new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.13, 10, 30), MAT.pondRim);
    rimT.rotation.x = Math.PI / 2;
    rimT.scale.set(1, 0.86, 1);
    rimT.position.set(px0, 0.07, pz0);
    rimT.castShadow = true; rimT.receiveShadow = true;
    eco.add(rimT);
    var wDisk = new THREE.Mesh(new THREE.CircleGeometry(0.99, 28), MAT.pondWater);
    wDisk.rotation.x = -Math.PI / 2;
    wDisk.scale.set(1, 0.86, 1);
    wDisk.position.set(px0, 0.078, pz0);
    wDisk.receiveShadow = true;
    eco.add(wDisk);
    M(geo.cyl, MAT.lily, px0 - 0.32, 0.085, pz0 + 0.12, 0.19, 0.012, 0.17, 0, false);
    M(geo.cyl, MAT.lily, px0 + 0.24, 0.086, pz0 - 0.2, 0.15, 0.012, 0.13, 0, false);
    M(geo.tiny, MAT.lotus, px0 - 0.32, 0.115, pz0 + 0.12, 0.06, 0.055, 0.06, 0, false);
    reeds(14.05, -2.05, 5);
    reeds(15.45, 0.05, 4);
    roundTree(14.1, 6.6, 0.64, 3);
    roundTree(13.85, -7.0, 0.6, 1);
    bush(15.5, 1.7, 0.8, 1);
    bush(13.9, 3.1, 0.9, 2);
    bush(15.0, 4.3, 0.85, 0);
    flowers(14.4, 0.9, 0.6, 5, 1);
    flowers(15.2, -3.3, 0.55, 5, 4);
    flowers(14.1, 5.1, 0.6, 5, 2);
    flowers(14.6, -5.7, 0.5, 4, 0);
    rock(15.3, 2.7, 0.4, false);
    rock(14.3, -4.5, 0.34, true);
    mushroom(15.45, 0.1, 0.85);
    mushroom(13.85, 4.1, 0.8);

    // 外围生态整体向外扩展 1.18 倍，跟随扩大的圆岛与棋盘，不压住新砖块
    eco.scale.set(1.18, 1, 1.18);
    scene.add(eco);
  }

  /* ============================================================
     立体砖块棋盘
     ============================================================ */
  function buildBoard() {
    for (var i = 0; i < C.BOARD.length; i++) {
      var def = C.BOARD[i];
      var canvasEl = document.createElement('canvas');
      canvasEl.width = 512; canvasEl.height = 512;
      var ctx = canvasEl.getContext('2d');
      var tex = new THREE.CanvasTexture(canvasEl);
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = maxAniso;

      var root = new THREE.Group();
      root.position.set(def.x, BASE_Y, def.z);
      scene.add(root);
      var inner = new THREE.Group();
      root.add(inner);

      // 石基座（最宽、颜色最深，形成砖块底部的阴影线）
      var plinth = new THREE.Mesh(sharedGeo.plinth, sharedMat.plinth);
      plinth.position.y = PLINTH_H / 2;
      plinth.castShadow = true; plinth.receiveShadow = true;
      inner.add(plinth);

      // 砖身
      var body = new THREE.Mesh(sharedGeo.body, sharedMat.tileBody);
      body.position.y = PLINTH_H + BODY_H / 2;
      body.castShadow = true; body.receiveShadow = true;
      inner.add(body);

      // 顶盖：五个侧面为石质，顶面为城市贴图
      var topMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, metalness: 0 });
      var capMats = [sharedMat.capSide, sharedMat.capSide, topMat, sharedMat.capSide, sharedMat.capSide, sharedMat.capSide];
      var cap = new THREE.Mesh(sharedGeo.cap, capMats);
      cap.position.y = PLINTH_H + BODY_H + CAP_H / 2;
      cap.castShadow = true; cap.receiveShadow = true;
      cap.userData.tileIndex = i;
      inner.add(cap);
      pickables.push(cap);

      // 房屋挂点（跟着砖块一起下沉）
      var buildRoot = new THREE.Group();
      buildRoot.position.set(0, TILE_H, 0);
      inner.add(buildRoot);

      var tm = {
        def: def, canvas: canvasEl, ctx: ctx, tex: tex, topMat: topMat,
        root: root, inner: inner, cap: cap, body: body, plinth: plinth, buildRoot: buildRoot,
        buildings: [], buildShown: null, restY: 0, restTarget: 0, pressToken: null, grainPat: null,
        ownerRoot: null, ownerId: null
      };
      tileMeshes.push(tm);
      drawTile(i, null, null);
      tex.needsUpdate = true;
    }
  }

  /* ============================================================
     v15 特殊模型：菜狗医院 / 道具商店摊位 / 救护车 / 地雷
     ============================================================ */
  var ambulance = null;
  var ambulanceLights = [];
  var ambulanceState = { active: false };
  var AMB_BASE_Y = TILE_TOP + 0.03;            // 车底基准高度：车轮正好落在地砖顶面之上，避免陷进砖里
  var AMB_HOP = 0.05;
  var mineItems = [];
  var explosionFx = [];
  var explosionRec = null;

  function signTexture(lines, bg, fg, accent) {
    var cv = document.createElement('canvas');
    cv.width = 512; cv.height = 256;
    var ctx = cv.getContext('2d');
    ctx.fillStyle = bg || '#ffffff';
    rr(ctx, 10, 10, 492, 236, 36); ctx.fill();
    ctx.lineWidth = 14; ctx.strokeStyle = accent || '#e2574c'; ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = fg || '#c53a32';
    var n = lines.length;
    lines.forEach(function (txt, i) {
      var fs = i === 0 ? (txt.length > 3 ? 104 : 124) : 58;
      ctx.font = '800 ' + fs + 'px ' + FONT;
      var y = n === 1 ? 132 : (i === 0 ? 104 : 198);
      ctx.fillText(txt, 256, y, 448);
    });
    var tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = maxAniso;
    return tex;
  }

  function buildSpecialModels() {
    // ---- 菜狗医院（放在医院格靠外侧的角落，不挡住棋子站位）----
    var hDef = null, i;
    for (i = 0; i < C.BOARD.length; i++) if (C.BOARD[i].type === 'hospital') hDef = C.BOARD[i];
    if (hDef) {
      var hg = new THREE.Group();
      var mWhite = new THREE.MeshStandardMaterial({ color: 0xf8f5ee, roughness: 0.88, metalness: 0 });
      var mRoof = new THREE.MeshStandardMaterial({ color: 0xe2695c, roughness: 0.86, metalness: 0 });
      var mTeal = new THREE.MeshStandardMaterial({ color: 0x4e9b86, roughness: 0.8, metalness: 0 });
      var mGlass = new THREE.MeshStandardMaterial({ color: 0x7fb7d0, roughness: 0.32, metalness: 0.04, emissive: 0x2b5568, emissiveIntensity: 0.32 });
      var mBase = new THREE.MeshStandardMaterial({ color: 0xe6dcc8, roughness: 0.94, metalness: 0 });
      function hbox(w, h, d, mat, x, y, z) {
        var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
        hg.add(m); return m;
      }
      hbox(1.56, 0.12, 1.28, mBase, 0, 0.06, 0);
      hbox(1.36, 0.86, 1.08, mWhite, 0, 0.55, 0);
      hbox(1.46, 0.12, 1.18, mRoof, 0, 1.03, 0);
      // 侧楼小翼 + 门廊
      hbox(0.46, 0.62, 0.86, mWhite, -0.86, 0.43, 0.02);
      hbox(0.52, 0.10, 0.94, mRoof, -0.86, 0.79, 0.02);
      hbox(0.5, 0.10, 0.34, mTeal, 0, 0.79, 0.62);
      // 正面窗与门（+z、+x 两个朝向镜头面）
      hbox(0.26, 0.28, 0.04, mGlass, -0.38, 0.62, 0.55);
      hbox(0.26, 0.28, 0.04, mGlass, 0.38, 0.62, 0.55);
      hbox(0.04, 0.28, 0.26, mGlass, 0.69, 0.62, -0.28);
      hbox(0.04, 0.28, 0.26, mGlass, 0.69, 0.62, 0.25);
      hbox(0.30, 0.40, 0.05, mTeal, 0, 0.32, 0.55);
      // 红十字门楣
      hbox(0.30, 0.09, 0.06, new THREE.MeshStandardMaterial({ color: 0xe2574c, roughness: 0.6 }), 0, 0.92 - 0.11, 0.56);
      hbox(0.09, 0.30, 0.06, new THREE.MeshStandardMaterial({ color: 0xe2574c, roughness: 0.6 }), 0, 0.92 - 0.11, 0.56);
      // 屋顶大招牌（朝向镜头 45°）
      var sign = new THREE.Mesh(
        new THREE.PlaneGeometry(1.42, 0.7),
        new THREE.MeshStandardMaterial({ map: signTexture(['菜狗医院', '24H 急救 · ¥1000'], '#fffdf6', '#c44034', '#e2574c'), roughness: 0.8, metalness: 0, side: THREE.DoubleSide })
      );
      sign.position.set(0, 1.45, 0); sign.rotation.y = CAM_FACE_Y; sign.castShadow = true;
      hg.add(sign);
      hbox(0.08, 0.2, 0.08, mBase, 0, 1.12, 0);
      hg.position.set(hDef.x + 0.52, TILE_TOP, hDef.z + 0.52);
      hg.scale.setScalar(0.66);
      scene.add(hg);
      registerTarget(hg, { kind: 'building', clickHeight: 0.95 });
    }

    // ---- 道具商店小摊位（放在商店格靠外侧半边）----
    for (i = 0; i < C.BOARD.length; i++) {
      if (C.BOARD[i].type !== 'shop') continue;
      (function (def) {
        var sg = new THREE.Group();
        var mWood = new THREE.MeshStandardMaterial({ color: 0xa5744b, roughness: 0.9 });
        var mWoodD = new THREE.MeshStandardMaterial({ color: 0x7c5434, roughness: 0.9 });
        var mCream = new THREE.MeshStandardMaterial({ color: 0xfbf1dc, roughness: 0.9 });
        var mOr = new THREE.MeshStandardMaterial({ color: 0xe99545, roughness: 0.86 });
        var mOre = new THREE.MeshStandardMaterial({ color: 0xfbf1dc, roughness: 0.86 });
        function sbox(w, h, d, mat, x, y, z, ry) {
          var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
          m.position.set(x, y, z); if (ry) m.rotation.y = ry;
          m.castShadow = true; m.receiveShadow = true; sg.add(m); return m;
        }
        sbox(1.34, 0.10, 0.92, mWoodD, 0, 0.05, 0);
        sbox(1.16, 0.46, 0.68, mWood, 0, 0.33, 0);                 // 柜台
        sbox(1.24, 0.07, 0.78, mCream, 0, 0.59, 0);                // 台面
        sbox(0.09, 0.95, 0.09, mWoodD, -0.58, 1.06, -0.3);         // 立柱
        sbox(0.09, 0.95, 0.09, mWoodD, 0.58, 1.06, -0.3);
        // 条纹遮阳棚（前倾）
        for (var k = 0; k < 6; k++) {
          var st = sbox(0.21, 0.05, 0.9, k % 2 ? mOre : mOr, -0.54 + k * 0.216, 1.5, 0.03);
          st.rotation.x = 0.26;
        }
        // 台面上的小道具盒（不同颜色，暗示道具卡）
        var cols = [0x5aa9e6, 0xf2c14e, 0xd96c6c, 0x8bc48a];
        for (var c2 = 0; c2 < 4; c2++) {
          sbox(0.15, 0.16, 0.15, new THREE.MeshStandardMaterial({ color: cols[c2], roughness: 0.7 }), -0.36 + c2 * 0.24, 0.7, 0.12);
        }
        var sign = new THREE.Mesh(
          new THREE.PlaneGeometry(0.98, 0.36),
          new THREE.MeshStandardMaterial({ map: signTexture(['道具商店'], '#fff7e6', '#8a4a12', '#d58b3a'), roughness: 0.82, side: THREE.DoubleSide })
        );
        sign.position.set(0, 0.82, 0.36);
        sg.add(sign);
        // 摆放：row 0 顶部商店靠外侧 -z；右侧列商店靠 +x 外侧
        if (def.row === 0) {
          sg.position.set(def.x, TILE_TOP, def.z - 0.5);
          sg.rotation.y = 0.0;
        } else {
          sg.position.set(def.x + 0.5, TILE_TOP, def.z);
          sg.rotation.y = -Math.PI / 2;
        }
        sg.scale.setScalar(0.66);
        scene.add(sg);
        registerTarget(sg, { kind: 'building', clickHeight: 0.6 });
      })(C.BOARD[i]);
    }

    // ---- 救护车（车头朝 +X；平时隐藏，受伤时从医院出发接人再返回）----
    var g = new THREE.Group();
    var mWhite = new THREE.MeshStandardMaterial({ color: 0xfbfaf5, roughness: 0.62, metalness: 0.04 });
    var mRed = new THREE.MeshStandardMaterial({ color: 0xe0483e, roughness: 0.55, metalness: 0.03 });
    var mGlass = new THREE.MeshStandardMaterial({ color: 0x86bfda, roughness: 0.22, metalness: 0.1, emissive: 0x2b5568, emissiveIntensity: 0.35 });
    var mTire = new THREE.MeshStandardMaterial({ color: 0x2f3034, roughness: 0.92 });
    var mHub = new THREE.MeshStandardMaterial({ color: 0xcfd2d5, roughness: 0.5, metalness: 0.35 });
    var mDark = new THREE.MeshStandardMaterial({ color: 0x555b60, roughness: 0.8 });
    function abox(w, h, d, mat, x, y, z) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
    }
    abox(1.92, 0.16, 0.86, mDark, 0.02, 0.28, 0);
    abox(1.42, 0.62, 0.9, mWhite, -0.22, 0.68, 0);             // 医疗舱
    abox(0.72, 0.50, 0.86, mWhite, 0.74, 0.62, 0);             // 驾驶室
    abox(0.34, 0.24, 0.8, mWhite, 1.16, 0.46, 0);              // 车头
    abox(0.04, 0.28, 0.66, mGlass, 1.085, 0.7, 0);             // 前挡风
    abox(0.34, 0.24, 0.04, mGlass, 0.74, 0.7, 0.435);
    abox(0.34, 0.24, 0.04, mGlass, 0.74, 0.7, -0.435);
    // 红色腰线 + 红十字
    abox(1.44, 0.09, 0.035, mRed, -0.22, 0.56, 0.455);
    abox(1.44, 0.09, 0.035, mRed, -0.22, 0.56, -0.455);
    for (var sgn = -1; sgn <= 1; sgn += 2) {
      abox(0.25, 0.09, 0.035, mRed, -0.22, 0.78, sgn * 0.46);
      abox(0.09, 0.25, 0.035, mRed, -0.22, 0.78, sgn * 0.46);
    }
    // 车顶小牌与警灯
    abox(0.5, 0.1, 0.3, mWhite, 0.12, 1.03, 0);
    var matRedL = new THREE.MeshStandardMaterial({ color: 0xff5a4f, emissive: 0xff2a1a, emissiveIntensity: 0.9, roughness: 0.4 });
    var matBlueL = new THREE.MeshStandardMaterial({ color: 0x5aa8ff, emissive: 0x2c74ff, emissiveIntensity: 0.9, roughness: 0.4 });
    var lr = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.16), matRedL); lr.position.set(0.22, 1.12, 0.12); g.add(lr);
    var lb = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.16), matBlueL); lb.position.set(0.22, 1.12, -0.12); g.add(lb);
    ambulanceLights = [
      { mat: matRedL, base: 0xff2a1a, phase: 0 },
      { mat: matBlueL, base: 0x2c74ff, phase: Math.PI }
    ];
    // 车轮
    var wheelGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.14, 18);
    var hubGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.15, 12);
    [[0.62, 0.46], [0.62, -0.46], [-0.62, 0.46], [-0.62, -0.46]].forEach(function (w) {
      var wh = new THREE.Mesh(wheelGeo, mTire);
      wh.rotation.x = Math.PI / 2; wh.position.set(w[0], 0.17, w[1]); wh.castShadow = true; g.add(wh);
      var hb = new THREE.Mesh(hubGeo, mHub);
      hb.rotation.x = Math.PI / 2; hb.position.set(w[0], 0.17, w[1]); g.add(hb);
    });
    g.visible = false;
    scene.add(g);
    ambulance = g;
    ambulanceState = { active: false, dir: 1 };
  }

  /* ---------------- 监狱铁笼：常驻 1 层，多关 1 人叠 1 层 ---------------- */
  function initJailAssets() {
    if (jailGeos) return;
    var W = JAIL_CAGE_W, D = JAIL_CAGE_D, H = JAIL_CAGE_H;
    jailMatMetal = new THREE.MeshStandardMaterial({ color: 0x50657d, roughness: 0.36, metalness: 0.58, emissive: 0x1b2939, emissiveIntensity: 0.16 });
    jailMatMetalDark = new THREE.MeshStandardMaterial({ color: 0x33475c, roughness: 0.44, metalness: 0.52, emissive: 0x121d2a, emissiveIntensity: 0.12 });
    jailMatSlab = new THREE.MeshStandardMaterial({ color: 0xd9d3c6, roughness: 0.86, metalness: 0.02 });
    jailMatGold = new THREE.MeshStandardMaterial({ color: 0xd7a545, roughness: 0.34, metalness: 0.55, emissive: 0x4a3208, emissiveIntensity: 0.18 });
    jailMatHit = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
    jailGeos = {
      slab: new THREE.BoxGeometry(W, 0.07, D),
      trim: new THREE.BoxGeometry(W + 0.06, 0.032, D + 0.06),
      post: new THREE.CylinderGeometry(0.05, 0.056, H + 0.02, 8),
      bar: new THREE.CylinderGeometry(0.022, 0.022, H - 0.09, 7),
      railX: new THREE.BoxGeometry(W + 0.06, 0.042, 0.048),
      railZ: new THREE.BoxGeometry(0.048, 0.042, D + 0.06),
      roofX: new THREE.BoxGeometry(0.032, 0.032, D + 0.04),
      roofZ: new THREE.BoxGeometry(W + 0.04, 0.032, 0.032),
      lock: new THREE.BoxGeometry(0.14, 0.17, 0.06),
      shackle: new THREE.TorusGeometry(0.062, 0.017, 6, 14, Math.PI),
      hit: new THREE.BoxGeometry(W + 0.08, H + 0.10, D + 0.08)
    };
  }

  function makeJailFloor(floorIdx) {
    initJailAssets();
    var W = JAIL_CAGE_W, D = JAIL_CAGE_D, H = JAIL_CAGE_H;
    var g = new THREE.Group();
    g.position.y = floorIdx * H;
    g.userData.cageFloor = floorIdx;
    function part(geo, mat, x, y, z, shadow) {
      var m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (shadow !== false) m.castShadow = true;
      g.add(m);
      return m;
    }
    // 石质底板 + 金属包边
    part(jailGeos.slab, jailMatSlab, 0, 0.035, 0);
    part(jailGeos.trim, jailMatMetalDark, 0, 0.073, 0);
    // 四角立柱
    for (var ix = -1; ix <= 1; ix += 2) for (var iz = -1; iz <= 1; iz += 2) {
      part(jailGeos.post, jailMatMetalDark, ix * (W / 2 - 0.02), 0.03 + (H + 0.02) / 2, iz * (D / 2 - 0.02));
    }
    // 前后面的竖铁条
    for (var i = 0; i < 5; i++) {
      var bx = -0.36 + i * 0.18;
      for (var fz = -1; fz <= 1; fz += 2) part(jailGeos.bar, jailMatMetal, bx, 0.065 + (H - 0.09) / 2, fz * D / 2);
    }
    // 左右面的竖铁条
    for (var j = 0; j < 4; j++) {
      var bz = -0.30 + j * 0.20;
      for (var sx = -1; sx <= 1; sx += 2) part(jailGeos.bar, jailMatMetal, sx * W / 2, 0.065 + (H - 0.09) / 2, bz);
    }
    // 上下横梁（笼框）
    for (var ry = 0; ry <= 1; ry++) {
      var yy = ry ? (H - 0.035) : 0.14;
      for (var rz2 = -1; rz2 <= 1; rz2 += 2) part(jailGeos.railX, jailMatMetalDark, 0, yy, rz2 * D / 2);
      for (var rx2 = -1; rx2 <= 1; rx2 += 2) part(jailGeos.railZ, jailMatMetalDark, rx2 * W / 2, yy, 0);
    }
    // 笼顶栅格
    for (var kx = -1; kx <= 1; kx++) part(jailGeos.roofX, jailMatMetal, kx * W * 0.27, H + 0.004, 0);
    for (var kz = -1; kz <= 1; kz += 2) part(jailGeos.roofZ, jailMatMetal, 0, H + 0.004, kz * D * 0.26);
    // 正面金色挂锁
    var lockY = 0.56;
    part(jailGeos.lock, jailMatGold, 0, lockY, D / 2 + 0.052);
    var sh = part(jailGeos.shackle, jailMatGold, 0, lockY + 0.083, D / 2 + 0.052);
    sh.rotation.z = 0;
    // 透明点击热区：保证点到铁笼任意位置都能触发敲击钢铁音效
    var hit = part(jailGeos.hit, jailMatHit, 0, H * 0.5, 0, false);
    hit.castShadow = false; hit.receiveShadow = false;
    registerTarget(g, { kind: 'cage', clickHeight: H * 0.5 });
    return g;
  }

  function buildJailModel() {
    jailTileIndex = -1;
    for (var i = 0; i < C.BOARD.length; i++) if (C.BOARD[i].type === 'jail') { jailTileIndex = i; break; }
    if (jailTileIndex < 0) return;
    var jDef = C.BOARD[jailTileIndex];
    initJailAssets();
    jailRoot = new THREE.Group();
    jailRoot.name = 'jailCage';
    jailRoot.position.set(jDef.x + JAIL_CAGE_OX, TILE_TOP, jDef.z + JAIL_CAGE_OZ);
    scene.add(jailRoot);
    // 顶部“监狱”小招牌（随层数升高，永远挂在整个铁笼最上层）
    jailSign = new THREE.Group();
    var signMat = new THREE.MeshStandardMaterial({
      map: signTexture(['监狱'], '#fff4db', '#3b2a17', '#a57a40'),
      roughness: 0.82, metalness: 0.02, side: THREE.DoubleSide
    });
    var board = new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.38), signMat);
    board.position.y = 0.22; board.rotation.y = CAM_FACE_Y; board.castShadow = true;
    jailSign.add(board);
    var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.26, 8), jailMatMetalDark);
    pole.position.y = 0.0; pole.castShadow = true; jailSign.add(pole);
    jailRoot.add(jailSign);
    jailFloors = [];
    setJailLayers(1);
    jailOrder = [];
  }

  function setJailLayers(n) {
    if (!jailRoot) return;
    n = Math.max(1, Math.min(8, n | 0));
    while (jailFloors.length < n) {
      var idx = jailFloors.length;
      var f = makeJailFloor(idx);
      jailRoot.add(f);
      jailFloors.push(f);
      // 新叠的一层立即刷新世界矩阵，保证刚出现就可被点击命中
      jailRoot.updateMatrixWorld(true);
    }
    while (jailFloors.length > n) {
      var f2 = jailFloors.pop();
      unregisterRoot(f2);
      if (f2.parent) f2.parent.remove(f2);
    }
    if (jailSign) jailSign.position.y = n * JAIL_CAGE_H + 0.015;
  }

  /* ---------------- 地雷 ---------------- */
  function removeMine(tileIdx) {
    for (var i = mineItems.length - 1; i >= 0; i--) {
      if (mineItems[i].tile === tileIdx) {
        var it = mineItems[i];
        if (it.group.parent) it.group.parent.remove(it.group);
        it.group.traverse(function (o) { if (o.isMesh) { if (o.geometry && o.geometry.dispose) o.geometry.dispose(); if (o.material && o.material.dispose) o.material.dispose(); } });
        mineItems.splice(i, 1);
      }
    }
  }
  function clearMines() {
    for (var i = mineItems.length - 1; i >= 0; i--) removeMine(mineItems[i].tile);
  }
  function setMine(tileIdx, ownerPid, colorHex) {
    tileIdx = Number(tileIdx);
    if (!scene || !C.BOARD[tileIdx]) return;
    if (ownerPid == null || ownerPid === '') { removeMine(tileIdx); return; }
    var existing = null;
    for (var i = 0; i < mineItems.length; i++) if (mineItems[i].tile === tileIdx) existing = mineItems[i];
    if (existing) {
      if (colorHex) { existing.ringMat.color.set(colorHex); existing.ringMat.emissive.set(colorHex); }
      return;
    }
    var def = C.BOARD[tileIdx];
    var g = new THREE.Group();
    var ringCol = colorHex || '#ff7b54';
    var ringMat = new THREE.MeshStandardMaterial({ color: ringCol, emissive: ringCol, emissiveIntensity: 0.55, roughness: 0.5, metalness: 0.1 });
    var bodyMat = new THREE.MeshStandardMaterial({ color: 0x353c46, roughness: 0.55, metalness: 0.35 });
    var spikeMat = new THREE.MeshStandardMaterial({ color: 0x4a535e, roughness: 0.48, metalness: 0.45 });
    var ledMat = new THREE.MeshStandardMaterial({ color: 0xff4d3d, emissive: 0xff2b18, emissiveIntensity: 1.0, roughness: 0.3 });
    var base = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.46, 0.08, 22), bodyMat);
    base.position.y = 0.04; base.castShadow = true; base.receiveShadow = true; g.add(base);
    var ring = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.045, 8, 26), ringMat);
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.08; g.add(ring);
    var dome = new THREE.Mesh(new THREE.SphereGeometry(0.28, 18, 12), bodyMat);
    dome.scale.y = 0.62; dome.position.y = 0.16; dome.castShadow = true; g.add(dome);
    var spikeGeo = new THREE.ConeGeometry(0.07, 0.25, 8);
    for (var k = 0; k < 8; k++) {
      var a = k * Math.PI / 4;
      var sp = new THREE.Mesh(spikeGeo, spikeMat);
      sp.position.set(Math.cos(a) * 0.21, 0.25, Math.sin(a) * 0.21);
      sp.rotation.z = -Math.cos(a) * 0.72;
      sp.rotation.x = Math.sin(a) * 0.72;
      sp.castShadow = true; g.add(sp);
    }
    var led = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), ledMat);
    led.position.y = 0.35; g.add(led);
    g.position.set(def.x, TILE_TOP + 0.015, def.z);
    g.scale.setScalar(0.92);
    scene.add(g);
    mineItems.push({ tile: tileIdx, owner: ownerPid, group: g, ringMat: ringMat, ledMat: ledMat, phase: tileIdx * 1.3 });
  }
  function syncMines(mines) {
    clearMines();
    if (!mines) return;
    Object.keys(mines).forEach(function (k) {
      var m = mines[k];
      if (m && m.owner != null) setMine(Number(k), m.owner);
    });
  }

  /* ---------------- 地雷爆炸特效：闪光核心 + 橙红火球 + 双层冲击波 + 烟团 + 飞溅碎片 + 点光 ---------------- */
  function explodeMine(tileIdx) {
    tileIdx = Number(tileIdx);
    if (!scene || !C.BOARD[tileIdx]) return null;
    var holdAt = (typeof arguments[1] === 'number') ? Math.max(0, Math.min(0.99, arguments[1])) : null;
    var def = C.BOARD[tileIdx];
    var now = performance.now();
    var root = new THREE.Group();
    root.name = 'mineExplosion';
    root.position.set(def.x, TILE_TOP + 0.04, def.z);
    scene.add(root);

    var parts = [];
    // 1) 闪光核心（亮黄白，范围收敛，避免整团发白盖住火球颜色）
    var flashMat = new THREE.MeshBasicMaterial({ color: 0xfff0a8, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    var flash = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), flashMat);
    flash.position.y = 0.36; root.add(flash); parts.push(flash);

    // 2) 橙红火球（4 团，错落向外翻滚上升；用正常混合保留饱和橙红色）
    var fireballs = [];
    var fireCols = [0xffd95a, 0xff9a2b, 0xf04a1c, 0xff7a1e];
    for (var fi = 0; fi < 4; fi++) {
      var fm = new THREE.MeshBasicMaterial({ color: fireCols[fi], transparent: true, opacity: 0.95, depthWrite: false });
      var fmh = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 9), fm);
      var fang = fi * Math.PI * 0.5 + 0.4;
      var fdx = Math.cos(fang) * (0.62 + (fi % 2) * 0.26);
      var fdz = Math.sin(fang) * (0.62 + ((fi + 1) % 2) * 0.22);
      fmh.position.set(fdx * 0.3, 0.32 + fi * 0.04, fdz * 0.3);
      root.add(fmh); parts.push(fmh);
      fireballs.push({ mesh: fmh, mat: fm, dx: fdx, dz: fdz, base: 0.38 + (fi % 2) * 0.14, rise: 0.65 + (fi % 3) * 0.16, delay: fi * 0.035 });
    }

    // 3) 贴地扩散的双层冲击波环（橙黄正常混合，绿地上也清晰可见）
    var ringMat = new THREE.MeshBasicMaterial({ color: 0xffb23a, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false });
    var ring = new THREE.Mesh(new THREE.RingGeometry(0.52, 0.72, 40), ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.035; root.add(ring); parts.push(ring);
    var ring2Mat = new THREE.MeshBasicMaterial({ color: 0xff6a24, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false });
    var ring2 = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.46, 32), ring2Mat);
    ring2.rotation.x = -Math.PI / 2; ring2.position.y = 0.06; root.add(ring2); parts.push(ring2);

    // 4) 灰蓝烟团（爆后缓慢升起、扩散并淡出）
    var smoke = [];
    for (var si = 0; si < 5; si++) {
      var sm = new THREE.MeshBasicMaterial({ color: si % 2 ? 0x4b5260 : 0x6b7380, transparent: true, opacity: 0, depthWrite: false });
      var smh = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), sm);
      var sang = si * 1.26 + 0.3;
      var sr0 = 0.12 + (si % 3) * 0.09;
      smh.position.set(Math.cos(sang) * sr0, 0.28, Math.sin(sang) * sr0);
      smh.visible = false;
      root.add(smh); parts.push(smh);
      smoke.push({
        mesh: smh, mat: sm,
        dx: Math.cos(sang) * (0.4 + (si % 2) * 0.26), dz: Math.sin(sang) * (0.4 + (si % 2) * 0.26),
        rise: 0.85 + (si % 3) * 0.26, delay: 0.16 + (si % 3) * 0.05
      });
    }

    // 5) 飞溅碎片（受重力下落的火星 / 碎块）
    var debris = [];
    var dcols = [0xffcf5a, 0xff7b2e, 0x4a4f57, 0xfff0b0];
    for (var di = 0; di < 14; di++) {
      var dm = new THREE.MeshBasicMaterial({ color: dcols[di % dcols.length], transparent: true, opacity: 1 });
      var dmh = new THREE.Mesh(new THREE.BoxGeometry(0.07 + (di % 3) * 0.025, 0.07 + (di % 2) * 0.03, 0.07), dm);
      var da = di * 0.449 + 0.2;
      var spd = 1.5 + (di % 4) * 0.36;
      dmh.position.set(Math.cos(da) * 0.12, 0.22, Math.sin(da) * 0.12);
      root.add(dmh); parts.push(dmh);
      debris.push({
        mesh: dmh, mat: dm, ox: Math.cos(da) * 0.12, oy: 0.22, oz: Math.sin(da) * 0.12,
        vx: Math.cos(da) * spd, vz: Math.sin(da) * spd, vy: 2.3 + (di % 5) * 0.36,
        rx: ((di % 3) - 1) * 7, rz: (di % 2 ? 1 : -1) * 6
      });
    }

    // 6) 瞬态橙色点光，照亮周围地砖
    var light = new THREE.PointLight(0xffa142, 3.4, 8, 2);
    light.position.set(0, 0.55, 0); root.add(light);

    var rec = {
      active: true, tile: tileIdx, x: +def.x.toFixed(3), y: +(TILE_TOP + 0.04).toFixed(3), z: +def.z.toFixed(3),
      startedAt: now, duration: 1250, progress: 0, parts: parts.length,
      flashScale: 0, fireScale: 0, ringScale: 0, lightIntensity: 0, finishedAt: 0
    };
    explosionRec = rec;
    explosionFx.push({
      group: root, rec: rec, t0: now, dur: 1250, hold: holdAt, flash: flash, flashMat: flashMat,
      fireballs: fireballs, ring: ring, ringMat: ringMat, ring2: ring2, ring2Mat: ring2Mat,
      smoke: smoke, debris: debris, light: light
    });
    updateExplosions(now);
    return rec;
  }
  function updateExplosions(now) {
    for (var i = explosionFx.length - 1; i >= 0; i--) {
      var fx = explosionFx[i];
      var p = (fx.hold != null) ? fx.hold : (now - fx.t0) / fx.dur;
      if (p < 0) p = 0;
      if (p > 1) p = 1;
      var rec = fx.rec;
      var tSec = p * fx.dur / 1000;
      // 闪光
      var fp = Math.min(1, p / 0.42);
      var fs = 0.22 + 1.55 * (1 - Math.pow(1 - fp, 3));
      fx.flash.scale.setScalar(fs);
      fx.flashMat.opacity = Math.max(0, 1 - p / 0.46) * 0.88;
      fx.flash.visible = p < 0.46;
      if (+fs.toFixed(3) > rec.flashScale) rec.flashScale = +fs.toFixed(3);
      // 火球
      var maxFire = 0;
      for (var f = 0; f < fx.fireballs.length; f++) {
        var fb = fx.fireballs[f];
        var q = Math.max(0, Math.min(1, (p - fb.delay) / (0.86 - fb.delay)));
        var e3 = 1 - Math.pow(1 - q, 3);
        fb.mesh.position.set(fb.dx * (0.22 + e3 * 1.05), 0.3 + fb.rise * e3, fb.dz * (0.22 + e3 * 1.05));
        var sc = fb.base * (0.55 + 2.15 * e3);
        fb.mesh.scale.setScalar(sc);
        fb.mat.opacity = Math.pow(1 - q, 1.35) * 0.94;
        fb.mesh.visible = q < 1 && p > fb.delay;
        if (sc > maxFire) maxFire = sc;
      }
      if (+maxFire.toFixed(3) > rec.fireScale) rec.fireScale = +maxFire.toFixed(3);
      // 冲击波
      var rp = Math.min(1, p / 0.68);
      var rs = 0.55 + 4.35 * (1 - Math.pow(1 - rp, 3));
      fx.ring.scale.set(rs, rs, 1);
      fx.ringMat.opacity = (1 - rp) * 0.9;
      fx.ring.visible = rp < 1;
      if (+rs.toFixed(3) > rec.ringScale) rec.ringScale = +rs.toFixed(3);
      var rp2 = Math.max(0, Math.min(1, (p - 0.06) / 0.62));
      var rs2 = 0.5 + 3.15 * (1 - Math.pow(1 - rp2, 3));
      fx.ring2.scale.set(rs2, rs2, 1);
      fx.ring2Mat.opacity = (1 - rp2) * 0.72;
      fx.ring2.visible = p > 0.06 && rp2 < 1;
      // 烟团
      for (var s = 0; s < fx.smoke.length; s++) {
        var pk = fx.smoke[s];
        var sq = Math.max(0, Math.min(1, (p - pk.delay) / 0.9));
        var se = 1 - Math.pow(1 - sq, 2.2);
        pk.mesh.visible = p > pk.delay && sq < 1;
        pk.mesh.position.set(pk.dx * (0.2 + se * 1.1), 0.32 + pk.rise * se, pk.dz * (0.2 + se * 1.1));
        pk.mesh.scale.setScalar(0.26 + 0.95 * se);
        pk.mat.opacity = Math.sin(Math.PI * Math.min(1, sq)) * 0.42;
      }
      // 碎片
      var gy = 4.8;
      for (var d = 0; d < fx.debris.length; d++) {
        var db = fx.debris[d];
        var y = db.oy + db.vy * tSec - gy * tSec * tSec;
        if (y < 0.03) y = 0.03;
        db.mesh.position.set(db.ox + db.vx * tSec, y, db.oz + db.vz * tSec);
        db.mesh.rotation.set(db.rx * tSec, (d + 1) * 0.7 + tSec * 5, db.rz * tSec);
        var ds = Math.max(0.05, 1 - 0.42 * p);
        db.mesh.scale.setScalar(ds);
        db.mat.opacity = Math.max(0, 1 - p * 1.2);
        db.mesh.visible = p < 0.85;
      }
      // 点光
      fx.light.intensity = Math.max(0, 1 - p / 0.6) * 3.4;
      fx.light.visible = p < 0.6;
      if (fx.light.intensity > rec.lightIntensity) rec.lightIntensity = +fx.light.intensity.toFixed(3);
      rec.progress = +p.toFixed(3);
      if (p >= 1 && fx.hold == null) {
        if (fx.group.parent) fx.group.parent.remove(fx.group);
        fx.group.traverse(function (o) {
          if (o.isMesh) {
            if (o.geometry && o.geometry.dispose) o.geometry.dispose();
            if (o.material && o.material.dispose) o.material.dispose();
          }
        });
        rec.active = false;
        rec.finishedAt = now;
        explosionFx.splice(i, 1);
      }
    }
  }

  /* ---------------- 救护车动画：沿棋盘环形主路 医院 → 受伤玩家格 → 接人回医院 ---------------- */
  var ringRouteCache = null;
  function wrap01(u) { return ((u % 1) + 1) % 1; }
  // 环形主路：用闭合样条串起全部 40 个棋盘格中心，拐角自然圆滑，救护车全程不离开环形道路
  function ensureRingRoute() {
    if (ringRouteCache) return ringRouteCache;
    var n = C.BOARD.length;
    var pts = [];
    for (var i = 0; i < n; i++) pts.push(new THREE.Vector3(C.BOARD[i].x, 0, C.BOARD[i].z));
    var curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
    curve.arcLengthDivisions = 1200;
    curve.updateArcLengths();
    var len = curve.getLength();
    var tileU = [];
    var probe = new THREE.Vector3();
    var S = 480;
    for (var t = 0; t < n; t++) {
      var center = pts[t], bestU = 0, bestD = Infinity;
      for (var s = 0; s < S; s++) {
        var u = s / S;
        curve.getPointAt(u, probe);
        var d2 = (probe.x - center.x) * (probe.x - center.x) + (probe.z - center.z) * (probe.z - center.z);
        if (d2 < bestD) { bestD = d2; bestU = u; }
      }
      // 三分细化，精确对准格子中心对应的弧长参数
      var lo = bestU - 1 / S, hi = bestU + 1 / S;
      for (var r = 0; r < 26; r++) {
        var m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
        curve.getPointAt(wrap01(m1), probe);
        var d1 = (probe.x - center.x) * (probe.x - center.x) + (probe.z - center.z) * (probe.z - center.z);
        curve.getPointAt(wrap01(m2), probe);
        var d2b = (probe.x - center.x) * (probe.x - center.x) + (probe.z - center.z) * (probe.z - center.z);
        if (d1 < d2b) hi = m2; else lo = m1;
      }
      tileU.push(wrap01((lo + hi) / 2));
    }
    var hospitalIdx = -1;
    for (var h = 0; h < n; h++) { if (C.BOARD[h].type === 'hospital') { hospitalIdx = h; break; } }
    if (hospitalIdx < 0) hospitalIdx = 20;
    ringRouteCache = { curve: curve, length: len, tileU: tileU, hospitalIdx: hospitalIdx, p: new THREE.Vector3(), q: new THREE.Vector3() };
    return ringRouteCache;
  }

  function animateAmbulance(playerIdx, fromTile, toTile) {
    return new Promise(function (resolve) {
      if (!ambulance || !C.BOARD[fromTile] || !C.BOARD[toTile]) { setTimeout(resolve, 700); return; }
      var a = C.BOARD[fromTile], b = C.BOARD[toTile];
      var tok = tokens[playerIdx];
      var g = ambulance;
      var route = ensureRingRoute();
      var curve = route.curve;
      var uStart = route.tileU[route.hospitalIdx];
      var uTarget = route.tileU[fromTile];
      var fwd = wrap01(uTarget - uStart);
      var back = 1 - fwd;
      var dir = fwd <= back ? 1 : -1;
      var span = dir > 0 ? fwd : back;
      var dist = span * route.length;
      // 沿环路的真实路程决定时长：保持慢速、平稳，与之前相比整体更慢一些
      var outDur = clamp(dist * 0.036 + 0.9, 1.45, 2.45);
      var backDur = clamp(dist * 0.042 + 1.0, 1.7, 2.7);
      var pickupDur = 0.26;
      var routeRec = {
        route: 'ring', fromTile: fromTile, toTile: toTile, hospitalTile: route.hospitalIdx,
        dir: dir, span: +span.toFixed(4), length: +dist.toFixed(3), ringLength: +route.length.toFixed(3),
        outDur: +outDur.toFixed(3), pickupDur: pickupDur, backDur: +backDur.toFixed(3),
        totalDur: +(outDur + pickupDur + backDur).toFixed(3), path: []
      };
      ambulanceState.routeRec = routeRec;
      ambulanceState.route = 'ring';
      g.visible = true;
      g.scale.setScalar(1);
      ambulanceState.active = true;
      function driveRing(fromU, spanLen, direction, dur) {
        return tween(dur, function (e, p) {
          var u = wrap01(fromU + direction * spanLen * e);
          curve.getPointAt(u, route.p);
          curve.getPointAt(wrap01(u + direction * 0.0018), route.q);
          var tx = route.q.x - route.p.x, tz = route.q.z - route.p.z;
          var ang = (Math.abs(tx) + Math.abs(tz) > 1e-8) ? Math.atan2(-tz, tx) : g.rotation.y;
          // 车轮底部位于地砖顶面之上（AMB_BASE_Y），叠加轻微上下颠簸，确保不陷进地砖
          g.position.set(route.p.x, AMB_BASE_Y + Math.abs(Math.sin(p * Math.PI * 6)) * AMB_HOP * (0.65 + 0.35 * (1 - p)), route.p.z);
          g.rotation.y = ang;
          g.rotation.z = Math.sin(p * Math.PI * 9) * 0.032 * (1 - p * 0.35);
          if (routeRec.path.length < 520) {
            routeRec.path.push({ x: +route.p.x.toFixed(3), y: +g.position.y.toFixed(3), z: +route.p.z.toFixed(3), u: +u.toFixed(4) });
          }
        }, easeInOutCubic);
      }
      (async function () {
        try {
          // 从医院所在格的环形主路起点出发，车头沿环路切线朝向前进方向
          curve.getPointAt(uStart, route.p);
          curve.getPointAt(wrap01(uStart + dir * 0.0018), route.q);
          g.position.set(route.p.x, AMB_BASE_Y, route.p.z);
          g.rotation.set(0, Math.atan2(-(route.q.z - route.p.z), route.q.x - route.p.x), 0);
          if (routeRec.path.length < 520) {
            routeRec.path.push({ x: +route.p.x.toFixed(3), y: +g.position.y.toFixed(3), z: +route.p.z.toFixed(3), u: +uStart.toFixed(4) });
          }
          // 沿环形主路去往受伤玩家所在格
          if (dist > 0.02) await driveRing(uStart, span, dir, outDur);
          else await tween(0.45, function () {}, null);
          // 接人：棋子暂时被抬上车
          var picked = false;
          if (tok && !tok.hidden) {
            tok.moving = true;
            cancelIdle(tok, false);
            tok.group.visible = false;
            picked = true;
          }
          await tween(pickupDur, function (e) { g.scale.setScalar(1 - 0.04 * Math.sin(e * Math.PI)); });
          g.scale.setScalar(1);
          // 沿环形主路原路返回医院
          if (dist > 0.02) await driveRing(uTarget, span, -dir, backDur);
          else await tween(0.7, function () {}, null);
          if (picked && tok) {
            tok.group.position.set(b.x, TILE_TOP - REST_SINK, b.z);
            tok.group.visible = true;
            tok.jailed = false; tok.jailFloor = -1; tok.jailY = null;
            tok.tile = toTile;
            tok.group.rotation.set(0, nextStepYaw(toTile), 0);
            tok.moving = false;
            recomputeRest();
            // 送达后小弹跳
            tween(0.36, function (e) {
              tok.group.position.y = (TILE_TOP - REST_SINK) + Math.sin(e * Math.PI) * 0.16;
            });
          }
          g.position.y = AMB_BASE_Y;
          g.rotation.z = 0;
          ambulanceState.active = false;
          setTimeout(function () { g.visible = false; g.scale.setScalar(1); }, 180);
          resolve();
        } catch (e) {
          ambulanceState.active = false;
          g.visible = false;
          if (tok && tok.moving) { tok.group.visible = true; tok.moving = false; }
          resolve();
        }
      })();
    });
  }
  /* 表情气泡锚点：返回棋子右上角屏幕坐标 + 约 2.5 倍角色高度对应的像素尺寸 */
  var _anchorV = null;
  function getTokenAnchor(idx) {
    if (!canvas || !camera) return null;
    var tok = tokens[idx];
    if (!tok || tok.hidden || !tok.group.visible) return null;
    if (!_anchorV) _anchorV = new THREE.Vector3();
    var g = tok.group;
    var rect = layoutRectOf(canvas);
    if (!rect.width || !rect.height) return null;
    function proj(x, y, z) {
      _anchorV.set(x, y, z).project(camera);
      return { x: rect.left + (_anchorV.x * 0.5 + 0.5) * rect.width, y: rect.top + (-_anchorV.y * 0.5 + 0.5) * rect.height, z: _anchorV.z };
    }
    var foot = proj(g.position.x, g.position.y, g.position.z);
    var top = proj(g.position.x, g.position.y + TOKEN_MODEL_H, g.position.z);
    if (foot.z > 1 || top.z > 1) return null;
    var hPx = Math.abs(foot.y - top.y);
    if (hPx < 4) return null;
    var size = Math.min(210, Math.max(64, hPx * 2.5));
    return {
      // 芽帽小怪斗笠更宽：气泡锚点略向右移，落在角色右上角帽檐之外
      x: foot.x + hPx * 0.40,
      y: top.y,
      size: size,
      visible: true
    };
  }

  /* ---------------- 三种升级建筑：旅馆 / 科研所 / 餐馆 ---------------- */
  var bldCache = null;
  function bldTex(text, bg, fg, accent, level) {
    var cv = document.createElement('canvas');
    cv.width = 256; cv.height = 128;
    var ctx = cv.getContext('2d');
    rr(ctx, 6, 6, 244, 116, 26);
    ctx.fillStyle = bg; ctx.fill();
    ctx.lineWidth = 8; ctx.strokeStyle = fg; ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (level) {
      // 招牌分两行：上行建筑名，下行等级徽标，三级建筑一眼可辨
      ctx.fillStyle = fg;
      ctx.font = '800 46px ' + FONT;
      ctx.fillText(text, 128, 40, 190);
      ctx.fillStyle = accent || '#FFD27A';
      rr(ctx, 70, 72, 116, 38, 19); ctx.fill();
      ctx.fillStyle = '#33240f';
      ctx.font = '800 25px ' + FONT;
      ctx.fillText('Lv.' + level, 128, 92);
    } else {
      ctx.font = '800 ' + (text.length > 2 ? 60 : 72) + 'px ' + FONT;
      ctx.fillStyle = fg;
      ctx.fillText(text, 128, 68);
      if (accent) {
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.arc(36, 64, 8, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(220, 64, 8, 0, Math.PI * 2); ctx.fill();
      }
    }
    var tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    if (tex.anisotropy !== undefined) tex.anisotropy = maxAniso;
    return tex;
  }
  function bldRes() {
    if (bldCache) return bldCache;
    var R = { geo: {}, mat: {}, tex: {} };
    function std(color, rough, metal, emissive, ei) {
      var m = new THREE.MeshStandardMaterial({
        color: color, roughness: rough == null ? 0.86 : rough, metalness: metal || 0
      });
      if (emissive != null) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = ei == null ? 0.35 : ei; }
      return m;
    }
    // 通用材质：偏哑光 + 高粗糙度，避免塑料感
    R.mat.cream = std(0xf2e7d2, 0.92, 0);
    R.mat.creamLight = std(0xfaf3e4, 0.92, 0);
    R.mat.trim = std(0xdccdae, 0.88, 0);
    R.mat.stone = std(0xb8a98c, 0.94, 0);
    R.mat.wood = std(0x8f623f, 0.9, 0);
    R.mat.woodDark = std(0x6f4a2e, 0.9, 0);
    R.mat.roofRed = std(0xc25a3e, 0.86, 0);
    R.mat.roofWarm = std(0xd07a34, 0.86, 0);
    R.mat.window = std(0x7fb2cf, 0.32, 0.04, 0x274a63, 0.35);
    R.mat.windowWarm = std(0xffd58a, 0.42, 0, 0xc07826, 0.55);
    R.mat.door = std(0x6d4a30, 0.86, 0);
    R.mat.awningA = std(0xe2634a, 0.86, 0);
    R.mat.awningB = std(0xf7eedb, 0.86, 0);
    R.mat.steam = std(0xf5f1e8, 1.0, 0);
    R.mat.white = std(0xf4f1ea, 0.9, 0);
    R.mat.teal = std(0x2f9bb0, 0.7, 0.02);
    R.mat.tealDark = std(0x206c7e, 0.82, 0);
    R.mat.glass = new THREE.MeshStandardMaterial({ color: 0x8fd2e2, roughness: 0.22, metalness: 0.05, emissive: new THREE.Color(0x1d5d70), emissiveIntensity: 0.45 });
    R.mat.gold = std(0xd9ae45, 0.45, 0.25, 0x3a2a06, 0.35);
    R.mat.bowl = std(0xd8503c, 0.5, 0.02);
    R.mat.bowlRim = std(0xfbeed6, 0.7, 0);
    R.mat.dumpling = std(0xfdf8ea, 0.7, 0);
    R.mat.metal = std(0x9aa6ad, 0.55, 0.3);
    R.mat.roofSlate = std(0x6d7f8c, 0.88, 0);
    R.mat.flagRed = std(0xd6553d, 0.86, 0);
    R.mat.leafGreen = std(0x5f9a68, 0.92, 0);

    // 通用单位几何（按等级自由搭建更丰富体量）
    R.geo.unitBox = new THREE.BoxGeometry(1, 1, 1);
    R.geo.unitCyl = new THREE.CylinderGeometry(1, 1, 1, 22);
    R.geo.unitCone4 = new THREE.ConeGeometry(1, 1, 4);
    R.geo.unitCone = new THREE.ConeGeometry(1, 1, 18);
    R.geo.unitSphere = new THREE.SphereGeometry(1, 14, 10);

    // 旅馆
    R.geo.hotelBase = new THREE.BoxGeometry(0.62, 0.09, 0.50);
    R.geo.hotelBody = new THREE.BoxGeometry(0.54, 0.58, 0.42);
    R.geo.hotelWain = new THREE.BoxGeometry(0.552, 0.09, 0.432);
    R.geo.hotelLedge = new THREE.BoxGeometry(0.58, 0.04, 0.46);
    R.geo.hotelTop = new THREE.BoxGeometry(0.58, 0.05, 0.46);
    R.geo.pent = new THREE.BoxGeometry(0.24, 0.15, 0.20);
    R.geo.pentRoof = new THREE.ConeGeometry(0.20, 0.15, 4);
    R.geo.win = new THREE.BoxGeometry(0.085, 0.10, 0.035);
    R.geo.winSill = new THREE.BoxGeometry(0.10, 0.014, 0.045);
    R.geo.door = new THREE.BoxGeometry(0.14, 0.22, 0.04);
    R.geo.doorLintel = new THREE.BoxGeometry(0.17, 0.02, 0.03);
    R.geo.awning = new THREE.BoxGeometry(0.30, 0.035, 0.12);
    R.geo.chimney = new THREE.BoxGeometry(0.075, 0.20, 0.075);
    R.geo.ball = new THREE.SphereGeometry(0.055, 12, 10);
    R.geo.signBack = new THREE.BoxGeometry(0.50, 0.25, 0.045);
    R.geo.signFace = new THREE.PlaneGeometry(0.48, 0.23);

    // 科研所
    R.geo.labBase = new THREE.CylinderGeometry(0.34, 0.38, 0.11, 24);
    R.geo.labBody = new THREE.CylinderGeometry(0.25, 0.30, 0.42, 24);
    R.geo.labBand = new THREE.CylinderGeometry(0.298, 0.312, 0.085, 24);
    R.geo.labNeck = new THREE.CylinderGeometry(0.255, 0.255, 0.06, 24);
    R.geo.labCollar = new THREE.TorusGeometry(0.25, 0.012, 8, 28);
    R.geo.dome = new THREE.SphereGeometry(0.245, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    R.geo.orbit = new THREE.TorusGeometry(0.34, 0.014, 8, 48);
    R.geo.antenna = new THREE.CylinderGeometry(0.012, 0.016, 0.24, 8);
    R.geo.antennaBall = new THREE.SphereGeometry(0.042, 12, 10);
    R.geo.labDoor = new THREE.BoxGeometry(0.11, 0.20, 0.04);
    R.geo.labSignBack = new THREE.BoxGeometry(0.44, 0.22, 0.04);
    R.geo.labSignFace = new THREE.PlaneGeometry(0.42, 0.20);

    // 餐馆
    R.geo.restBody = new THREE.BoxGeometry(0.56, 0.34, 0.44);
    R.geo.restWain = new THREE.BoxGeometry(0.585, 0.10, 0.465);
    R.geo.restRoof = new THREE.ConeGeometry(0.44, 0.30, 4);
    R.geo.restDormer = new THREE.BoxGeometry(0.13, 0.10, 0.10);
    R.geo.restWin = new THREE.BoxGeometry(0.10, 0.11, 0.035);
    R.geo.restWinSill = new THREE.BoxGeometry(0.115, 0.02, 0.03);
    R.geo.restDoor = new THREE.BoxGeometry(0.12, 0.19, 0.04);
    R.geo.awnStripe = new THREE.BoxGeometry(0.105, 0.03, 0.13);
    R.geo.restSignBack = new THREE.BoxGeometry(0.40, 0.20, 0.04);
    R.geo.restSignFace = new THREE.PlaneGeometry(0.38, 0.18);
    R.geo.bowl = new THREE.SphereGeometry(0.13, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    R.geo.bowlRim = new THREE.TorusGeometry(0.13, 0.016, 8, 24);
    R.geo.dumpling = new THREE.SphereGeometry(0.036, 10, 8);
    R.geo.chop = new THREE.CylinderGeometry(0.008, 0.008, 0.30, 6);
    R.geo.steam = new THREE.SphereGeometry(0.045, 10, 8);
    R.geo.steam2 = new THREE.SphereGeometry(0.06, 10, 8);
    R.geo.steam3 = new THREE.SphereGeometry(0.075, 10, 8);

    R.tex = {};
    var signKinds = [
      ['hotel', '旅馆', '#B84330', '#FFF6E4', '#FFD27A'],
      ['research', '科研所', '#1C6F86', '#EFFBFF', '#8FE3F2'],
      ['restaurant', '餐馆', '#A85C17', '#FFF6E4', '#FFD27A']
    ];
    signKinds.forEach(function (sk) {
      for (var lv = 1; lv <= 3; lv++) R.tex[sk[0] + lv] = bldTex(sk[1], sk[2], sk[3], sk[4], lv);
      R.tex[sk[0]] = R.tex[sk[0] + '1']; // 兼容旧 key
    });
    bldCache = R;
    return R;
  }
  function bmesh(parent, geo, mat, x, y, z, rx, ry, rz) {
    var m = new THREE.Mesh(geo, mat);
    m.position.set(x || 0, y || 0, z || 0);
    if (rx) m.rotation.x = rx;
    if (ry) m.rotation.y = ry;
    if (rz) m.rotation.z = rz;
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function addBldSign(parent, R, kind, geoBack, geoFace, z, x, y, zz, level) {
    var g = new THREE.Group();
    bmesh(g, geoBack, R.mat.woodDark, 0, 0, 0);
    var texKey = kind + (level || 1);
    var face = new THREE.Mesh(geoFace, new THREE.MeshStandardMaterial({
      map: R.tex[texKey] || R.tex[kind], roughness: 0.72, metalness: 0, emissive: new THREE.Color(0x1a130a), emissiveIntensity: 0.22
    }));
    face.position.set(0, 0, z + 0.004);
    g.add(face);
    g.position.set(x, y, zz);
    parent.add(g);
    return g;
  }

  // 建筑零件快捷构造（统一开阴影、统一雾面材质）
  function bldBox(parent, R, mat, w, h, d, x, y, z, ry) {
    var m = bmesh(parent, R.geo.unitBox, mat, x, y, z, 0, ry || 0, 0);
    m.scale.set(w, h, d); return m;
  }
  function bldCone4(parent, R, mat, r, h, x, y, z) {
    var m = bmesh(parent, R.geo.unitCone4, mat, x, y, z, 0, Math.PI / 4, 0);
    m.scale.set(r, h, r); return m;
  }
  function bldCone(parent, R, mat, r, h, x, y, z) {
    var m = bmesh(parent, R.geo.unitCone, mat, x, y, z);
    m.scale.set(r, h, r); return m;
  }
  function bldCyl(parent, R, mat, r, h, x, y, z) {
    var m = bmesh(parent, R.geo.unitCyl, mat, x, y, z);
    m.scale.set(r, h, r); return m;
  }
  function bldBall(parent, R, mat, x, y, z, s) {
    var m = bmesh(parent, R.geo.unitSphere, mat, x, y, z);
    m.scale.set(s, s, s); return m;
  }
  function bldRing(parent, R, mat, radius, y, rx, ry, rz, tube) {
    var m = bmesh(parent, R.geo.orbit, mat, 0, y, 0, rx || 0, ry || 0, rz || 0);
    var k = radius / 0.34;
    m.scale.set(k, k, tube ? tube / 0.014 : k);
    return m;
  }
  function bldFlag(parent, R, x, y, z, mat) {
    bldCyl(parent, R, R.mat.metal, 0.011, 0.24, x, y + 0.12, z);
    var m = bldBox(parent, R, mat, 0.12, 0.075, 0.016, x + 0.06, y + 0.19, z);
    return m;
  }

  /* 旅馆 Lv.1：奶油色单栋小楼 + 赤陶尖顶 + 暖光窗 + 条纹雨棚 + 招牌 */
  function makeHotelBldLv1(g, R) {
    bmesh(g, R.geo.hotelBase, R.mat.stone, 0, 0.045, 0);
    bmesh(g, R.geo.hotelBody, R.mat.cream, 0, 0.38, 0);
    bmesh(g, R.geo.hotelWain, R.mat.creamLight, 0, 0.14, 0);
    bmesh(g, R.geo.hotelLedge, R.mat.trim, 0, 0.36, 0);
    bmesh(g, R.geo.hotelLedge, R.mat.trim, 0, 0.55, 0);
    bmesh(g, R.geo.hotelTop, R.mat.trim, 0, 0.675, 0);
    bmesh(g, R.geo.pent, R.mat.creamLight, 0, 0.725, 0);
    bmesh(g, R.geo.pentRoof, R.mat.roofRed, 0, 0.865, 0, 0, Math.PI / 4, 0);
    bmesh(g, R.geo.ball, R.mat.gold, 0, 0.978, 0);
    bmesh(g, R.geo.chimney, R.mat.trim, 0.17, 0.66, -0.05);
    var rows = [0.445, 0.255];
    for (var r = 0; r < rows.length; r++) {
      for (var k = -1; k <= 1; k++) {
        if (r === 1 && k === 0) continue;
        bmesh(g, R.geo.win, R.mat.windowWarm, k * 0.155, rows[r], 0.212);
        bmesh(g, R.geo.winSill, R.mat.trim, k * 0.155, rows[r] - 0.058, 0.213);
      }
    }
    bmesh(g, R.geo.door, R.mat.door, 0, 0.195, 0.214);
    bmesh(g, R.geo.doorLintel, R.mat.gold, 0, 0.308, 0.228);
    bmesh(g, R.geo.awning, R.mat.awningA, 0, 0.318, 0.255, 0.42, 0, 0);
    var stripe = bmesh(g, R.geo.awning, R.mat.awningB, 0, 0.29, 0.276, 0.42, 0, 0);
    stripe.scale.set(0.34, 1.05, 1);
    addBldSign(g, R, 'hotel', R.geo.signBack, R.geo.signFace, 0.0225, 0, 0.575, 0.248, 1);
  }

  /* 旅馆 Lv.2：加宽双层楼体 + 两翼侧楼 + 三角山墙老虎窗 + 双烟囱 + 小旗 + 金色顶饰 */
  function makeHotelBldLv2(g, R) {
    bldBox(g, R, R.mat.stone, 0.76, 0.09, 0.58, 0, 0.045, 0);
    bldBox(g, R, R.mat.creamLight, 0.64, 0.56, 0.46, 0, 0.35, 0);
    bldBox(g, R, R.mat.cream, 0.648, 0.11, 0.468, 0, 0.125, 0);
    bldBox(g, R, R.mat.trim, 0.67, 0.05, 0.49, 0, 0.635, 0);
    // 二层退台
    bldBox(g, R, R.mat.cream, 0.50, 0.30, 0.38, 0, 0.81, 0);
    bldBox(g, R, R.mat.trim, 0.52, 0.045, 0.40, 0, 0.978, 0);
    bldCone4(g, R, R.mat.roofRed, 0.455, 0.25, 0, 1.10, 0);
    // 山墙老虎窗
    bldBox(g, R, R.mat.creamLight, 0.12, 0.085, 0.08, 0, 1.035, 0.16);
    bldCone4(g, R, R.mat.roofWarm, 0.08, 0.075, 0, 1.115, 0.16);
    bldBox(g, R, R.mat.windowWarm, 0.06, 0.055, 0.03, 0, 1.035, 0.202);
    bldBall(g, R, R.mat.gold, 0, 1.248, 0, 0.055);
    // 左右翼楼
    for (var s = -1; s <= 1; s += 2) {
      bldBox(g, R, R.mat.cream, 0.15, 0.44, 0.35, s * 0.375, 0.305, 0);
      bldBox(g, R, R.mat.creamLight, 0.152, 0.10, 0.358, s * 0.375, 0.125, 0);
      bldCone4(g, R, R.mat.roofRed, 0.125, 0.17, s * 0.375, 0.61, 0);
      bldBox(g, R, R.mat.windowWarm, 0.07, 0.095, 0.03, s * 0.375, 0.35, 0.178);
      bldBox(g, R, R.mat.winSill, 0.085, 0.016, 0.036, s * 0.375, 0.293, 0.18);
      bldFlag(g, R, s * 0.375, 0.70, 0, R.mat.flagRed);
    }
    // 主立面窗
    var xs = [-0.205, 0, 0.205];
    for (var i = 0; i < xs.length; i++) {
      bldBox(g, R, R.mat.windowWarm, 0.085, 0.105, 0.035, xs[i], 0.49, 0.234);
      bldBox(g, R, R.mat.winSill, 0.102, 0.015, 0.042, xs[i], 0.432, 0.235);
    }
    bldBox(g, R, R.mat.windowWarm, 0.085, 0.105, 0.035, -0.205, 0.265, 0.234);
    bldBox(g, R, R.mat.windowWarm, 0.085, 0.105, 0.035, 0.205, 0.265, 0.234);
    bldBox(g, R, R.mat.winSill, 0.102, 0.015, 0.042, -0.205, 0.207, 0.235);
    bldBox(g, R, R.mat.winSill, 0.102, 0.015, 0.042, 0.205, 0.207, 0.235);
    bldBox(g, R, R.mat.door, 0.14, 0.22, 0.04, 0, 0.195, 0.234);
    bldBox(g, R, R.mat.gold, 0.17, 0.022, 0.032, 0, 0.31, 0.25);
    bldBox(g, R, R.mat.awningA, 0.30, 0.035, 0.12, 0, 0.33, 0.268, 0.42);
    bldBox(g, R, R.mat.awningB, 0.34, 0.035, 0.122, 0, 0.30, 0.289, 0.42);
    // 双烟囱
    for (var c = -1; c <= 1; c += 2) {
      bldBox(g, R, R.mat.trim, 0.08, 0.22, 0.08, c * 0.2, 0.86, -0.09);
      bldBox(g, R, R.mat.stone, 0.095, 0.03, 0.095, c * 0.2, 0.985, -0.09);
    }
    // 二层正面大招牌（升级后从单面招牌变成整面横向招牌）
    addBldSign(g, R, 'hotel', R.geo.signBack, R.geo.signFace, 0.0225, 0, 0.82, 0.212, 2);
    // 檐口三颗金珠，提示等级
    for (var k = -1; k <= 1; k++) bldBall(g, R, R.mat.gold, k * 0.12, 0.667, 0.252, 0.024);
  }

  /* 旅馆 Lv.3：豪华大饭店 —— 宽基座 + 中央塔楼 + 四角圆塔 + 门廊立柱 + 金顶 + 双旗 */
  function makeHotelBldLv3(g, R) {
    bldBox(g, R, R.mat.stone, 0.84, 0.10, 0.62, 0, 0.05, 0);
    bldBox(g, R, R.mat.stone, 0.72, 0.05, 0.52, 0, 0.125, 0);
    bldBox(g, R, R.mat.cream, 0.72, 0.60, 0.50, 0, 0.40, 0);
    bldBox(g, R, R.mat.creamLight, 0.728, 0.11, 0.508, 0, 0.155, 0);
    bldBox(g, R, R.mat.trim, 0.745, 0.055, 0.525, 0, 0.72, 0);
    // 二层退台
    bldBox(g, R, R.mat.creamLight, 0.55, 0.32, 0.41, 0, 0.895, 0);
    bldBox(g, R, R.mat.trim, 0.575, 0.045, 0.435, 0, 1.065, 0);
    // 中央塔楼
    bldBox(g, R, R.mat.cream, 0.29, 0.19, 0.27, 0, 1.175, 0);
    bldBox(g, R, R.mat.trim, 0.315, 0.032, 0.295, 0, 1.28, 0);
    bldCone4(g, R, R.mat.roofRed, 0.25, 0.22, 0, 1.39, 0);
    bldBall(g, R, R.mat.gold, 0, 1.51, 0, 0.052);
    // 正门两侧圆柱塔
    for (var s = -1; s <= 1; s += 2) {
      bldCyl(g, R, R.mat.creamLight, 0.085, 0.46, s * 0.40, 0.43, 0.17);
      bldCyl(g, R, R.mat.trim, 0.095, 0.04, s * 0.40, 0.665, 0.17);
      bldCone(g, R, R.mat.roofRed, 0.108, 0.20, s * 0.40, 0.785, 0.17);
      bldBall(g, R, R.mat.gold, s * 0.40, 0.905, 0.17, 0.032);
      bldBox(g, R, R.mat.windowWarm, 0.045, 0.11, 0.025, s * 0.40, 0.43, 0.256);
      // 塔顶小旗
      bldFlag(g, R, s * 0.45, 1.02, 0.05, R.mat.flagRed);
    }
    // 二层正面大招牌
    addBldSign(g, R, 'hotel', R.geo.signBack, R.geo.signFace, 0.0225, 0, 0.90, 0.228, 3);
    // 高塔正面小窗
    bldBox(g, R, R.mat.windowWarm, 0.055, 0.07, 0.025, 0, 1.175, 0.142);
    // 底层大窗
    for (var x = -1; x <= 1; x += 2) {
      bldBox(g, R, R.mat.windowWarm, 0.085, 0.14, 0.035, x * 0.235, 0.46, 0.255);
      bldBox(g, R, R.mat.winSill, 0.102, 0.016, 0.042, x * 0.235, 0.383, 0.256);
    }
    // 正门 + 门廊立柱 + 雨棚
    bldBox(g, R, R.mat.door, 0.145, 0.225, 0.045, 0, 0.20, 0.255);
    bldBox(g, R, R.mat.gold, 0.18, 0.022, 0.034, 0, 0.32, 0.272);
    var cols = [-0.155, -0.055, 0.055, 0.155];
    for (var ci = 0; ci < cols.length; ci++) {
      bldCyl(g, R, R.mat.trim, 0.022, 0.30, cols[ci], 0.30, 0.31);
      bldBall(g, R, R.mat.gold, cols[ci], 0.465, 0.31, 0.022);
    }
    bldBox(g, R, R.mat.trim, 0.40, 0.05, 0.16, 0, 0.50, 0.30);
    bldBox(g, R, R.mat.awningA, 0.38, 0.035, 0.14, 0, 0.53, 0.31, 0.18);
    bldBox(g, R, R.mat.awningB, 0.10, 0.038, 0.142, 0, 0.533, 0.312, 0.18);
    // 二层前方小阳台栏杆
    bldBox(g, R, R.mat.trim, 0.36, 0.028, 0.05, 0, 0.735, 0.255);
    for (var b = -3; b <= 3; b++) bldCyl(g, R, R.mat.gold, 0.013, 0.075, b * 0.055, 0.765, 0.268);
    bldBox(g, R, R.mat.roofWarm, 0.40, 0.025, 0.065, 0, 0.81, 0.268);
    // 檐口三颗大金珠
    for (var k = -1; k <= 1; k++) bldBall(g, R, R.mat.gold, k * 0.12, 1.095, 0.235, 0.028);
  }

  function makeHotelBld(level) {
    var R = bldRes();
    var lv = Math.max(1, Math.min(3, level || 1));
    var g = new THREE.Group();
    if (lv === 1) makeHotelBldLv1(g, R);
    else if (lv === 2) makeHotelBldLv2(g, R);
    else makeHotelBldLv3(g, R);
    g.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return g;
  }

  /* 科研所 Lv.1：白色圆柱 + 青色玻璃带 + 半球穹顶 + 双原子轨道环 + 金球天线 + 招牌 */
  function makeLabBldLv1(g, R) {
    bmesh(g, R.geo.labBase, R.mat.white, 0, 0.055, 0);
    bmesh(g, R.geo.labBody, R.mat.white, 0, 0.32, 0);
    bmesh(g, R.geo.labBand, R.mat.glass, 0, 0.41, 0);
    bmesh(g, R.geo.labNeck, R.mat.trim, 0, 0.535, 0);
    bmesh(g, R.geo.dome, R.mat.glass, 0, 0.55, 0);
    bmesh(g, R.geo.labCollar, R.mat.gold, 0, 0.555, 0, Math.PI / 2, 0, 0);
    var o1 = bmesh(g, R.geo.orbit, R.mat.teal, 0, 0.69, 0, Math.PI / 2 + 0.55, 0.35, 0.2);
    var o2 = bmesh(g, R.geo.orbit, R.mat.gold, 0, 0.69, 0, Math.PI / 2 - 0.55, -0.45, 0.6);
    o1.scale.set(1, 1, 0.92); o2.scale.set(1, 1, 0.92);
    bmesh(g, R.geo.antenna, R.mat.metal, 0, 0.90, 0);
    bmesh(g, R.geo.antennaBall, R.mat.gold, 0, 1.038, 0);
    bmesh(g, R.geo.labDoor, R.mat.tealDark, 0, 0.20, 0.278);
    addBldSign(g, R, 'research', R.geo.labSignBack, R.geo.labSignFace, 0.02, 0, 0.36, 0.305, 1);
  }

  /* 科研所 Lv.2：加粗塔身 + 落地金环 + 侧翼实验舱 + 更大穹顶 + 三轨道环 + 高天线 */
  function makeLabBldLv2(g, R) {
    var base = bmesh(g, R.geo.labBase, R.mat.white, 0, 0.06, 0);
    base.scale.set(1.24, 1.12, 1.24);
    bldRing(g, R, R.mat.gold, 0.425, 0.128, Math.PI / 2, 0, 0);
    bldCyl(g, R, R.mat.white, 0.30, 0.50, 0, 0.36, 0);
    bldCyl(g, R, R.mat.glass, 0.312, 0.11, 0, 0.44, 0);
    bldCyl(g, R, R.mat.trim, 0.31, 0.055, 0, 0.60, 0);
    var dome = bmesh(g, R.geo.dome, R.mat.glass, 0, 0.63, 0);
    dome.scale.set(1.32, 1.32, 1.32);
    var collar = bmesh(g, R.geo.labCollar, R.mat.gold, 0, 0.635, 0, Math.PI / 2, 0, 0);
    collar.scale.set(1.32, 1.32, 1.32);
    // 三轨道环
    bldRing(g, R, R.mat.teal, 0.44, 0.84, Math.PI / 2 + 0.52, 0.3, 0.2);
    bldRing(g, R, R.mat.gold, 0.35, 0.84, Math.PI / 2 - 0.55, -0.4, 0.55);
    bldRing(g, R, R.mat.tealDark, 0.27, 0.86, Math.PI / 2 + 1.0, 0.15, 0.25);
    // 天线
    bldCyl(g, R, R.mat.metal, 0.014, 0.30, 0, 1.05, 0);
    bldBall(g, R, R.mat.gold, 0, 1.21, 0, 0.062);
    bldBall(g, R, R.mat.teal, 0.055, 1.10, 0.02, 0.032);
    // 侧翼实验舱
    bldCyl(g, R, R.mat.white, 0.125, 0.26, -0.39, 0.25, -0.03);
    bldCyl(g, R, R.mat.glass, 0.132, 0.05, -0.39, 0.31, -0.03);
    var sd = bmesh(g, R.geo.dome, R.mat.glass, -0.39, 0.38, -0.03);
    sd.scale.set(0.58, 0.58, 0.58);
    bldBall(g, R, R.mat.gold, -0.39, 0.525, -0.03, 0.032);
    // 门与招牌
    bmesh(g, R.geo.labDoor, R.mat.tealDark, 0, 0.18, 0.295);
    addBldSign(g, R, 'research', R.geo.labSignBack, R.geo.labSignFace, 0.02, 0, 0.38, 0.332, 2);
    // 塔身两侧暖光圆窗
    for (var s = -1; s <= 1; s += 2) {
      bldBox(g, R, R.mat.windowWarm, 0.06, 0.07, 0.03, s * 0.20, 0.44, 0.238, s * -0.62);
    }
  }

  /* 科研所 Lv.3：多层环形科研塔 + 双层玻璃穹顶 + 四轨道环 + 双实验舱 + 尖塔 + 金球 */
  function makeLabBldLv3(g, R) {
    var base = bmesh(g, R.geo.labBase, R.mat.white, 0, 0.065, 0);
    base.scale.set(1.42, 1.28, 1.42);
    bldRing(g, R, R.mat.gold, 0.47, 0.146, Math.PI / 2, 0, 0);
    bldCyl(g, R, R.mat.white, 0.335, 0.44, 0, 0.36, 0);
    bldCyl(g, R, R.mat.glass, 0.345, 0.105, 0, 0.43, 0);
    bldCyl(g, R, R.mat.trim, 0.345, 0.05, 0, 0.575, 0);
    // 二段塔身
    bldCyl(g, R, R.mat.creamLight, 0.255, 0.26, 0, 0.70, 0);
    bldCyl(g, R, R.mat.glass, 0.263, 0.075, 0, 0.73, 0);
    bldCyl(g, R, R.mat.trim, 0.262, 0.04, 0, 0.825, 0);
    var dome = bmesh(g, R.geo.dome, R.mat.glass, 0, 0.845, 0);
    dome.scale.set(1.08, 1.08, 1.08);
    var collar = bmesh(g, R.geo.labCollar, R.mat.gold, 0, 0.85, 0, Math.PI / 2, 0, 0);
    collar.scale.set(1.08, 1.08, 1.08);
    // 四轨道环
    bldRing(g, R, R.mat.teal, 0.46, 0.86, Math.PI / 2 + 0.5, 0.25, 0.18);
    bldRing(g, R, R.mat.gold, 0.37, 0.87, Math.PI / 2 - 0.55, -0.35, 0.5);
    bldRing(g, R, R.mat.tealDark, 0.28, 0.90, Math.PI / 2 + 1.02, 0.2, 0.3);
    bldRing(g, R, R.mat.gold, 0.215, 0.92, Math.PI / 2 - 1.15, 0.55, 0.25);
    // 中央尖塔
    bldCyl(g, R, R.mat.metal, 0.016, 0.36, 0, 1.16, 0);
    bldBall(g, R, R.mat.gold, 0, 1.35, 0, 0.056);
    bldBall(g, R, R.mat.gold, 0, 1.19, 0, 0.032);
    // 两侧实验舱
    for (var s = -1; s <= 1; s += 2) {
      bldCyl(g, R, R.mat.white, 0.10, 0.23, s * 0.39, 0.255, 0.05);
      bldCyl(g, R, R.mat.glass, 0.105, 0.045, s * 0.39, 0.31, 0.05);
      var sd = bmesh(g, R.geo.dome, R.mat.glass, s * 0.39, 0.37, 0.05);
      sd.scale.set(0.50, 0.50, 0.50);
      bldBall(g, R, R.mat.gold, s * 0.39, 0.495, 0.05, 0.028);
      bldBox(g, R, R.mat.windowWarm, 0.048, 0.07, 0.022, s * 0.39, 0.25, 0.158);
    }
    // 门与招牌
    bmesh(g, R.geo.labDoor, R.mat.tealDark, 0, 0.225, 0.33);
    addBldSign(g, R, 'research', R.geo.labSignBack, R.geo.labSignFace, 0.02, 0, 0.445, 0.36, 3);
    // 底层暖光窗
    for (var x = -1; x <= 1; x += 2) {
      bldBox(g, R, R.mat.windowWarm, 0.062, 0.08, 0.03, x * 0.225, 0.30, 0.248, x * -0.72);
    }
    // 金色腰线
    bldRing(g, R, R.mat.gold, 0.342, 0.585, Math.PI / 2, 0, 0);
  }

  function makeLabBld(level) {
    var R = bldRes();
    var lv = Math.max(1, Math.min(3, level || 1));
    var g = new THREE.Group();
    if (lv === 1) makeLabBldLv1(g, R);
    else if (lv === 2) makeLabBldLv2(g, R);
    else makeLabBldLv3(g, R);
    g.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return g;
  }

  /* 餐馆 Lv.1：暖木小屋 + 橙瓦斜顶 + 条纹雨棚 + 暖光窗 + 大碗汤圆立体招牌 + 烟囱蒸汽 */
  function makeRestaurantBldLv1(g, R) {
    bmesh(g, R.geo.restBody, R.mat.cream, 0, 0.205, 0);
    bmesh(g, R.geo.restWain, R.mat.wood, 0, 0.085, 0);
    bmesh(g, R.geo.restRoof, R.mat.roofWarm, 0, 0.53, 0, 0, Math.PI / 4, 0);
    bmesh(g, R.geo.restDormer, R.mat.creamLight, 0, 0.60, 0.10);
    bmesh(g, R.geo.chimney, R.mat.stone, 0.18, 0.60, -0.07);
    bmesh(g, R.geo.steam, R.mat.steam, 0.18, 0.735, -0.07);
    bmesh(g, R.geo.steam2, R.mat.steam, 0.21, 0.835, -0.075);
    bmesh(g, R.geo.steam3, R.mat.steam, 0.25, 0.955, -0.08);
    bmesh(g, R.geo.restWin, R.mat.windowWarm, -0.175, 0.205, 0.228);
    bmesh(g, R.geo.restWin, R.mat.windowWarm, 0.175, 0.205, 0.228);
    bmesh(g, R.geo.restWinSill, R.mat.trim, -0.175, 0.145, 0.23);
    bmesh(g, R.geo.restWinSill, R.mat.trim, 0.175, 0.145, 0.23);
    bmesh(g, R.geo.restDoor, R.mat.door, 0, 0.13, 0.228);
    for (var i = -2; i <= 2; i++) {
      bmesh(g, R.geo.awnStripe, (i % 2 === 0) ? R.mat.awningA : R.mat.awningB, i * 0.105, 0.30, 0.285, 0.36, 0, 0);
    }
    var bowl = new THREE.Group();
    bmesh(bowl, R.geo.bowl, R.mat.bowl, 0, 0.09, 0);
    bmesh(bowl, R.geo.bowlRim, R.mat.bowlRim, 0, 0.09, 0, Math.PI / 2, 0, 0);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, -0.055, 0.092, 0.02);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, 0.03, 0.10, -0.02);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, 0.005, 0.088, 0.06);
    bmesh(bowl, R.geo.chop, R.mat.woodDark, 0.03, 0.19, 0.0, 0.15, 0, 0.5);
    bmesh(bowl, R.geo.chop, R.mat.woodDark, 0.075, 0.19, 0.0, 0.15, 0, 0.42);
    bowl.position.set(0, 0.685, 0.06);
    bowl.scale.set(0.86, 0.86, 0.86);
    g.add(bowl);
    addBldSign(g, R, 'restaurant', R.geo.restSignBack, R.geo.restSignFace, 0.02, 0, 0.395, 0.244, 1);
  }

  /* 餐馆 Lv.2：加宽主屋 + 左侧偏厅 + 双层烟囱蒸汽 + 大汤碗 + 成排灯笼 + 宽雨棚 */
  function makeRestaurantBldLv2(g, R) {
    bldBox(g, R, R.mat.wood, 0.70, 0.06, 0.54, 0, 0.03, 0);
    bldBox(g, R, R.mat.cream, 0.64, 0.36, 0.46, 0, 0.235, 0);
    bldBox(g, R, R.mat.wood, 0.66, 0.115, 0.48, 0, 0.10, 0);
    bldBox(g, R, R.mat.trim, 0.67, 0.035, 0.49, 0, 0.415, 0);
    bldCone4(g, R, R.mat.roofWarm, 0.50, 0.30, 0, 0.55, 0);
    // 老虎窗
    bldBox(g, R, R.mat.creamLight, 0.14, 0.09, 0.10, 0, 0.60, 0.14);
    bldCone4(g, R, R.mat.roofWarm, 0.095, 0.085, 0, 0.688, 0.14);
    bldBox(g, R, R.mat.windowWarm, 0.07, 0.06, 0.03, 0, 0.60, 0.192);
    // 左侧偏厅
    bldBox(g, R, R.mat.wood, 0.28, 0.055, 0.44, -0.39, 0.028, 0);
    bldBox(g, R, R.mat.cream, 0.24, 0.28, 0.40, -0.39, 0.19, 0);
    bldBox(g, R, R.mat.wood, 0.25, 0.09, 0.41, -0.39, 0.09, 0);
    bldCone4(g, R, R.mat.roofWarm, 0.205, 0.17, -0.39, 0.415, 0);
    bldBox(g, R, R.mat.windowWarm, 0.085, 0.10, 0.035, -0.39, 0.21, 0.208);
    bldBox(g, R, R.mat.winSill, 0.10, 0.016, 0.042, -0.39, 0.153, 0.21);
    // 烟囱与蒸汽
    bldBox(g, R, R.mat.stone, 0.085, 0.24, 0.085, 0.22, 0.65, -0.08);
    bldBox(g, R, R.mat.trim, 0.10, 0.028, 0.10, 0.22, 0.778, -0.08);
    bldBall(g, R, R.mat.steam, 0.22, 0.82, -0.08, 0.045);
    bldBall(g, R, R.mat.steam, 0.245, 0.915, -0.085, 0.06);
    bldBall(g, R, R.mat.steam, 0.265, 1.025, -0.09, 0.076);
    // 主立面门窗
    bldBox(g, R, R.mat.windowWarm, 0.095, 0.12, 0.035, -0.195, 0.255, 0.234);
    bldBox(g, R, R.mat.windowWarm, 0.095, 0.12, 0.035, 0.195, 0.255, 0.234);
    bldBox(g, R, R.mat.winSill, 0.112, 0.018, 0.04, -0.195, 0.188, 0.236);
    bldBox(g, R, R.mat.winSill, 0.112, 0.018, 0.04, 0.195, 0.188, 0.236);
    bldBox(g, R, R.mat.door, 0.125, 0.20, 0.04, 0, 0.17, 0.234);
    bldBox(g, R, R.mat.gold, 0.15, 0.02, 0.03, 0, 0.28, 0.25);
    // 宽条纹雨棚（6 道）
    for (var i = 0; i < 6; i++) {
      bldBox(g, R, (i % 2 === 0) ? R.mat.awningA : R.mat.awningB, 0.105, 0.03, 0.13, (i - 2.5) * 0.102, 0.335, 0.292, 0.36);
    }
    // 两盏暖金灯笼
    for (var s = -1; s <= 1; s += 2) {
      bldCyl(g, R, R.mat.woodDark, 0.009, 0.055, s * 0.27, 0.395, 0.33);
      bldBall(g, R, R.mat.gold, s * 0.27, 0.355, 0.33, 0.04);
    }
    // 大汤碗
    var bowl = new THREE.Group();
    bmesh(bowl, R.geo.bowl, R.mat.bowl, 0, 0.09, 0);
    bmesh(bowl, R.geo.bowlRim, R.mat.bowlRim, 0, 0.09, 0, Math.PI / 2, 0, 0);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, -0.055, 0.092, 0.02);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, 0.03, 0.10, -0.02);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, 0.005, 0.088, 0.06);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, -0.02, 0.115, -0.04);
    bmesh(bowl, R.geo.chop, R.mat.woodDark, 0.03, 0.19, 0.0, 0.15, 0, 0.5);
    bmesh(bowl, R.geo.chop, R.mat.woodDark, 0.075, 0.19, 0.0, 0.15, 0, 0.42);
    bowl.position.set(0.01, 0.70, 0.08);
    bowl.scale.set(1.0, 1.0, 1.0);
    g.add(bowl);
    addBldSign(g, R, 'restaurant', R.geo.restSignBack, R.geo.restSignFace, 0.02, 0, 0.448, 0.315, 2);
  }

  /* 餐馆 Lv.3：双层楼阁 + 重檐双坡顶 + 侧廊 + 七道雨棚 + 三灯笼 + 大汤碗 + 烟囱蒸汽 + 金珠檐饰 */
  function makeRestaurantBldLv3(g, R) {
    bldBox(g, R, R.mat.wood, 0.78, 0.065, 0.60, 0, 0.032, 0);
    bldBox(g, R, R.mat.cream, 0.70, 0.40, 0.50, 0, 0.265, 0);
    bldBox(g, R, R.mat.wood, 0.72, 0.125, 0.52, 0, 0.105, 0);
    bldBox(g, R, R.mat.trim, 0.725, 0.035, 0.525, 0, 0.47, 0);
    // 二层
    bldBox(g, R, R.mat.creamLight, 0.54, 0.28, 0.40, 0, 0.61, 0);
    bldBox(g, R, R.mat.trim, 0.575, 0.035, 0.435, 0, 0.755, 0);
    // 重檐双坡顶
    bldCone4(g, R, R.mat.roofWarm, 0.48, 0.22, 0, 0.86, 0);
    bldCone4(g, R, R.mat.roofRed, 0.32, 0.23, 0, 1.055, 0);
    bldBox(g, R, R.mat.trim, 0.37, 0.025, 0.31, 0, 0.955, 0);
    // 侧廊（左侧）
    bldBox(g, R, R.mat.wood, 0.26, 0.05, 0.46, -0.42, 0.025, 0);
    bldBox(g, R, R.mat.cream, 0.22, 0.25, 0.38, -0.42, 0.175, 0);
    bldBox(g, R, R.mat.wood, 0.23, 0.08, 0.39, -0.42, 0.085, 0);
    bldCone4(g, R, R.mat.roofWarm, 0.19, 0.16, -0.42, 0.39, 0);
    bldBox(g, R, R.mat.windowWarm, 0.08, 0.095, 0.035, -0.42, 0.195, 0.198);
    bldBox(g, R, R.mat.winSill, 0.095, 0.015, 0.042, -0.42, 0.14, 0.20);
    // 烟囱 + 蒸汽
    bldBox(g, R, R.mat.stone, 0.085, 0.28, 0.085, 0.23, 0.865, -0.08);
    bldBox(g, R, R.mat.trim, 0.10, 0.03, 0.10, 0.23, 1.018, -0.08);
    bldBall(g, R, R.mat.steam, 0.23, 1.06, -0.08, 0.045);
    bldBall(g, R, R.mat.steam, 0.255, 1.15, -0.085, 0.06);
    bldBall(g, R, R.mat.steam, 0.275, 1.255, -0.09, 0.074);
    // 二层正面招牌
    addBldSign(g, R, 'restaurant', R.geo.restSignBack, R.geo.restSignFace, 0.02, 0, 0.615, 0.232, 3);
    // 底层门窗
    bldBox(g, R, R.mat.windowWarm, 0.105, 0.135, 0.035, -0.22, 0.29, 0.254);
    bldBox(g, R, R.mat.windowWarm, 0.105, 0.135, 0.035, 0.22, 0.29, 0.254);
    bldBox(g, R, R.mat.winSill, 0.122, 0.018, 0.04, -0.22, 0.212, 0.256);
    bldBox(g, R, R.mat.winSill, 0.122, 0.018, 0.04, 0.22, 0.212, 0.256);
    bldBox(g, R, R.mat.door, 0.13, 0.21, 0.04, 0, 0.17, 0.254);
    bldBox(g, R, R.mat.gold, 0.155, 0.022, 0.032, 0, 0.285, 0.27);
    // 七道宽雨棚
    for (var i = 0; i < 7; i++) {
      bldBox(g, R, (i % 2 === 0) ? R.mat.awningA : R.mat.awningB, 0.103, 0.03, 0.135, (i - 3) * 0.10, 0.39, 0.312, 0.36);
    }
    // 三盏灯笼（左右 + 正门上方）
    var lxs = [-0.28, 0.28, 0];
    var lys = [0.46, 0.46, 0.52];
    for (var li = 0; li < lxs.length; li++) {
      bldCyl(g, R, R.mat.woodDark, 0.009, 0.06, lxs[li], lys[li], 0.345);
      bldBall(g, R, R.mat.gold, lxs[li], lys[li] - 0.045, 0.345, 0.042);
    }
    // 檐口三颗金珠（等级标记）
    for (var k = -1; k <= 1; k++) bldBall(g, R, R.mat.gold, k * 0.12, 0.785, 0.30, 0.024);
    // 大汤碗（安置在重檐顶中央）
    var bowl = new THREE.Group();
    bmesh(bowl, R.geo.bowl, R.mat.bowl, 0, 0.09, 0);
    bmesh(bowl, R.geo.bowlRim, R.mat.bowlRim, 0, 0.09, 0, Math.PI / 2, 0, 0);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, -0.055, 0.092, 0.02);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, 0.03, 0.10, -0.02);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, 0.005, 0.088, 0.06);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, -0.03, 0.112, -0.045);
    bmesh(bowl, R.geo.dumpling, R.mat.dumpling, 0.065, 0.108, 0.03);
    bmesh(bowl, R.geo.chop, R.mat.woodDark, 0.03, 0.19, 0.0, 0.15, 0, 0.5);
    bmesh(bowl, R.geo.chop, R.mat.woodDark, 0.075, 0.19, 0.0, 0.15, 0, 0.42);
    bowl.position.set(0.02, 1.10, 0.07);
    bowl.scale.set(1.12, 1.12, 1.12);
    g.add(bowl);
    bldBall(g, R, R.mat.gold, 0, 0.862, 0.18, 0.045);
  }

  function makeRestaurantBld(level) {
    var R = bldRes();
    var lv = Math.max(1, Math.min(3, level || 1));
    var g = new THREE.Group();
    if (lv === 1) makeRestaurantBldLv1(g, R);
    else if (lv === 2) makeRestaurantBldLv2(g, R);
    else makeRestaurantBldLv3(g, R);
    g.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return g;
  }

  function rebuildBuildings(i, st, animate) {
    var tm = tileMeshes[i];
    for (var k = 0; k < tm.buildings.length; k++) {
      unregisterRoot(tm.buildings[k]);
      tm.buildRoot.remove(tm.buildings[k]);
    }
    tm.buildings = [];
    var b = (st && st.build && C.buildings && C.buildings[st.build]) ? st.build : null;
    if (!b) { tm.buildShown = null; return; }
    var lv = C.clampLevel ? C.clampLevel(st.level || 1) : Math.max(1, Math.min(3, st.level || 1));
    var def = tm.def;
    var len = Math.sqrt(def.x * def.x + def.z * def.z) || 1;
    var ux = def.x / len, uz = def.z / len;
    // 不同等级使用不同体量的 3D 模型，并展示 Lv 招牌
    var obj = b === 'hotel' ? makeHotelBld(lv) : (b === 'research' ? makeLabBld(lv) : makeRestaurantBld(lv));
    var outward = lv >= 3 ? 0.66 : 0.64;
    obj.position.set(ux * outward, 0, uz * outward);
    obj.rotation.y = CAM_FACE_Y;         // 正面 +z 朝向相机（跟随 CAM_AZ）
    tm.buildRoot.add(obj);
    tm.buildings.push(obj);
    registerTarget(obj, { kind: 'building', clickHeight: lv >= 3 ? 0.72 : 0.58 });
    if (animate) {
      obj.scale.set(0.01, 0.01, 0.01);
      tween(0.34, function (e) {
        var s = Math.max(0.01, e);
        obj.scale.set(s, s, s);
      }, easeOutBack, 0);
    }
    tm.buildShown = b + ':' + lv;
  }

  /* ---------------- 归属标记（玩家色腰带 + 小旗） ---------------- */
  var ownerMatCache = {};
  function ownerMats(cdef) {
    var o = ownerMatCache[cdef.id];
    if (o) return o;
    var col = new THREE.Color(cdef.hex);
    o = {
      flag: new THREE.MeshStandardMaterial({
        color: col, roughness: 0.56, metalness: 0,
        side: THREE.DoubleSide, emissive: col.clone().multiplyScalar(0.2)
      }),
      band: new THREE.MeshStandardMaterial({ color: col, roughness: 0.7, metalness: 0, emissive: col.clone().multiplyScalar(0.08) })
    };
    ownerMatCache[cdef.id] = o;
    return o;
  }

  /* 带细分网格的三角旗面：可逐顶点做布料飘动，靠杆一端固定、旗尖摆幅最大 */
  function makeFlagPennantGeo() {
    var W = 0.38, H = 0.105, SW = 12, SH = 2;
    var pos = [], idx = [];
    for (var i = 0; i <= SW; i++) {
      var u = i / SW, hh = H * (1 - u);
      for (var j = 0; j <= SH; j++) {
        var v = j / SH;
        pos.push(u * W, (v - 0.5) * 2 * hh, 0);
      }
    }
    for (var ix = 0; ix < SW; ix++) {
      for (var jx = 0; jx < SH; jx++) {
        var a = ix * (SH + 1) + jx, b = (ix + 1) * (SH + 1) + jx, c = b + 1, d = a + 1;
        idx.push(a, b, d, b, c, d);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  function makeOwnerFlag(cdef) {
    var mats = ownerMats(cdef);
    var g = new THREE.Group();
    var pole = new THREE.Mesh(sharedGeo.flagPole, sharedMat.flagPole);
    pole.position.y = 0.32;
    var finial = new THREE.Mesh(sharedGeo.flagFinial, sharedMat.flagFinial);
    finial.position.y = 0.665;
    var pgeo = makeFlagPennantGeo();
    var pennant = new THREE.Mesh(pgeo, mats.flag);
    pennant.position.set(0.008, 0.535, 0);
    pennant.rotation.y = CAM_FACE_Y;         // 旗面朝向镜头方向
    g.add(pole); g.add(finial); g.add(pennant);
    g.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.userData.flagInfo = { geo: pgeo, basePos: new Float32Array(pgeo.attributes.position.array) };
    return g;
  }

  /* cdef 为 null 表示清空归属标记 */
  function rebuildOwnerMarker(i, cdef) {
    var tm = tileMeshes[i];
    if (!tm) return;
    if (tm.ownerRoot) { unregisterRoot(tm.ownerRoot); tm.inner.remove(tm.ownerRoot); tm.ownerRoot = null; }
    tm.ownerId = cdef ? cdef.id : null;
    if (!cdef) return;
    var def = tm.def;
    var len = Math.sqrt(def.x * def.x + def.z * def.z) || 1;
    var ux = def.x / len, uz = def.z / len;
    var px = -uz, pz = ux;
    var mats = ownerMats(cdef);
    var g = new THREE.Group();

    // 腰带：贴着砖身四面绕一圈（比砖身略凸 0.025，仍在顶盖与基座之内）
    var bandY = PLINTH_H + BODY_H / 2;
    var off = T * 0.45 + 0.025;
    var b1 = new THREE.Mesh(sharedGeo.ownerBandF, mats.band);
    b1.position.set(0, bandY, off);
    var b2 = new THREE.Mesh(sharedGeo.ownerBandF, mats.band);
    b2.position.set(0, bandY, -off);
    var b3 = new THREE.Mesh(sharedGeo.ownerBandS, mats.band);
    b3.position.set(off, bandY, 0);
    var b4 = new THREE.Mesh(sharedGeo.ownerBandS, mats.band);
    b4.position.set(-off, bandY, 0);
    [b1, b2, b3, b4].forEach(function (m) { m.receiveShadow = true; g.add(m); });

    // 小旗：插在靠棋盘内侧的角上（避开外半侧的房屋）
    var flag = makeOwnerFlag(cdef);
    flag.position.set(-ux * 0.62 + px * 0.62, TILE_H, -uz * 0.62 + pz * 0.62);
    g.add(flag);
    registerTarget(flag, { kind: 'flag', clickHeight: 0.52, flagInfo: flag.userData.flagInfo });

    tm.ownerRoot = g;
    tm.inner.add(g);
  }

/* ---------------- tokens ---------------- */
  /* v33：玩家角色替换为「芽帽小怪」建模（按《芽帽小怪-3D复刻》文件的比例与配色重建）
     · 圆润软胶身体（背后双瓣与中缝）/ 嫩芽斗笠（圆顶帽盖 + 12 道伞骨裙面 + 卷边帽檐 + 帽底）
     · 帽顶弯茎嫩芽与肥厚叶片 / 闭眼横条 / 粉色腮红 / 嘴叼四股青草
     · 模型本地朝向 +z，外层绕 Y 旋转 CAM_FACE_Y 面向镜头；身体 / 手臂 / 腿沿用玩家专属配色
     · 原有待机动作、点击互动、移动跳跃、入狱笼位与创建角色预览全部兼容 */
  var TOKEN_MODEL_SCALE = 0.27;
  var TOKEN_MODEL_H = 2.98 * TOKEN_MODEL_SCALE; // 约 0.805：含帽顶叶片包络最高点（表情气泡 / 行动箭头 / 笼内间隙共用）
  var TOKEN_FOOT_R = 0.385;                     // 角色占地半径（含斗笠檐口的水平碰撞半径）
  var _mascotGeoCache = null;
  var _mascotMatCache = null;

  function _mascotClamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function _mascotLerp(a, b, t) { return a + (b - a) * t; }
  function _mascotSmooth(t) { t = _mascotClamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function _mascotSstep(a, b, x) { return _mascotSmooth((x - a) / (b - a)); }
  function _mascotSignPow(x, p) { return (x < 0 ? -1 : 1) * Math.pow(Math.abs(x), p); }

  // 参数网格：rows = nu + 1，cols = nv（v 方向首尾相接，避免接缝法线断裂）
  function _mascotGrid(nu, nv, fn) {
    var count = (nu + 1) * nv;
    var pos = new Float32Array(count * 3);
    var uv = new Float32Array(count * 2);
    var p = new THREE.Vector3();
    for (var i = 0; i <= nu; i++) {
      for (var j = 0; j < nv; j++) {
        fn(i / nu, j / nv, p);
        var k = i * nv + j;
        pos[k * 3] = p.x; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = p.z;
        uv[k * 2] = i / nu; uv[k * 2 + 1] = j / nv;
      }
    }
    var idx = [];
    for (var r = 0; r < nu; r++) {
      for (var c = 0; c < nv; c++) {
        var a = r * nv + c;
        var b = r * nv + ((c + 1) % nv);
        var c2 = (r + 1) * nv + c;
        var d = (r + 1) * nv + ((c + 1) % nv);
        idx.push(a, c2, b, b, c2, d);
      }
    }
    var geo = new THREE.BufferGeometry();
    geo.setIndex(idx);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    return geo;
  }

  // 对凸形 / 轴对称网格自动检查法线朝向，朝内则翻转绕序
  function _mascotFlipIfInward(geo, cx, cy, cz) {
    var pos = geo.attributes.position, nor = geo.attributes.normal;
    var dot = 0, step = Math.max(1, Math.floor(pos.count / 40));
    for (var i = Math.floor(pos.count * 0.3); i < pos.count; i += step) {
      dot += (pos.getX(i) - cx) * nor.getX(i) + (pos.getY(i) - cy) * nor.getY(i) + (pos.getZ(i) - cz) * nor.getZ(i);
    }
    if (dot < 0) {
      var arr = geo.index.array;
      for (var k = 0; k < arr.length; k += 3) {
        var tmp = arr[k + 1]; arr[k + 1] = arr[k + 2]; arr[k + 2] = tmp;
      }
      geo.index.needsUpdate = true;
      geo.computeVertexNormals();
    }
    return geo;
  }

  // 旋转体：[r, y] 折线绕 Y 轴生成
  function _mascotRevolve(profile, segs, axisY) {
    var n = profile.length - 1;
    return _mascotFlipIfInward(_mascotGrid(n, segs, function (t01, a01, p) {
      var fi = t01 * n;
      var i0 = Math.min(n - 1, Math.floor(fi));
      var f = fi - i0;
      var r = _mascotLerp(profile[i0][0], profile[i0 + 1][0], f);
      var y = _mascotLerp(profile[i0][1], profile[i0 + 1][1], f);
      var a = a01 * Math.PI * 2;
      p.set(Math.sin(a) * r, y, Math.cos(a) * r);
    }), 0, axisY, 0);
  }

  function _mascotMesh(geo, mat, name) {
    var m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  function _mascotShare(o) { o.userData.shared = true; return o; }

  /* 身体：超椭球软胶方块 + 背面屁股两瓣与中缝形变（宽 2.00 × 高 1.50 × 深 1.60） */
  var MASCOT_BODY = { a: 1.0, b: 0.75, c: 0.80, e1: 0.42, e2: 0.44, cy: 1.02 };

  function _mascotBodyPoint(u01, v01, p) {
    var B = MASCOT_BODY;
    var lat = (u01 - 0.5) * Math.PI;
    var lon = v01 * Math.PI * 2;
    var cu = Math.cos(lat), su = Math.sin(lat);
    var x = B.a * _mascotSignPow(cu, B.e1) * _mascotSignPow(Math.sin(lon), B.e2);
    var y = B.b * _mascotSignPow(su, B.e1);
    var z = B.c * _mascotSignPow(cu, B.e1) * _mascotSignPow(Math.cos(lon), B.e2);
    var wb = _mascotSstep(0.10, 0.60, -z);
    if (wb > 0.0001) {
      var cheekL = Math.exp(-Math.pow((x + 0.29) / 0.26, 2) - Math.pow((y + 0.28) / 0.42, 2));
      var cheekR = Math.exp(-Math.pow((x - 0.29) / 0.26, 2) - Math.pow((y + 0.28) / 0.42, 2));
      var crease = Math.exp(-Math.pow(x / 0.058, 2) - Math.pow((y + 0.28) / 0.42, 2));
      z -= wb * (0.17 * (cheekL + cheekR) - 0.145 * crease);
    }
    p.set(x, y, z);
    return p;
  }

  // 正脸表面高度与法线（用于把眼睛、腮红、草茎贴合在脸面上）
  function _mascotBodyFrontZ(x, y) {
    var B = MASCOT_BODY;
    var nx = _mascotClamp(Math.abs(x) / B.a, 0, 0.9999);
    var ny = _mascotClamp(Math.abs(y - B.cy) / B.b, 0, 0.9999);
    var Y = Math.pow(ny, 2 / B.e1);
    var X = Math.pow(nx, 2 / B.e2);
    var top = Math.pow(Math.max(0, 1 - Y), B.e1 / B.e2);
    var Z = top - X;
    if (Z <= 0.0002) return 0.002;
    return B.c * Math.pow(Z, B.e2 / 2);
  }
  function _mascotBodyFrontNormal(x, y) {
    var h = 0.004;
    var zx = (_mascotBodyFrontZ(x + h, y) - _mascotBodyFrontZ(x - h, y)) / (2 * h);
    var zy = (_mascotBodyFrontZ(x, y + h) - _mascotBodyFrontZ(x, y - h)) / (2 * h);
    return new THREE.Vector3(-zx, -zy, 1).normalize();
  }
  function _mascotSurfaceSpot(x, y, lift) {
    var n = _mascotBodyFrontNormal(x, y);
    var pos = new THREE.Vector3(x, y, _mascotBodyFrontZ(x, y)).addScaledVector(n, lift);
    return { pos: pos, n: n };
  }

  /* 斗笠：圆顶帽盖 + 十二道伞骨裙面 + 卷边帽檐 + 深色帽底 */
  var MASCOT_HAT = { ribCount: 12 };

  function _mascotHatSkirtBase(t) {
    if (t <= 0.90) {
      var k = t / 0.90;
      return [_mascotLerp(0.685, 1.215, k), _mascotLerp(2.085, 1.775, k)];
    }
    var s = _mascotSmooth((t - 0.90) / 0.10);
    return [_mascotLerp(1.215, 1.300, s), _mascotLerp(1.775, 1.700, s) + 0.018 * Math.sin(s * Math.PI)];
  }

  /* 嫩芽：弯茎 + 肥厚叶片（朝角色右前方伸出，即正面视图的左上） */
  function _mascotStemCurve() {
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.000, 2.360, 0),
      new THREE.Vector3(-0.004, 2.460, 0),
      new THREE.Vector3(-0.012, 2.545, 0),
      new THREE.Vector3(-0.032, 2.600, 0),
      new THREE.Vector3(-0.078, 2.636, 0),
      new THREE.Vector3(-0.138, 2.660, 0)
    ], false, 'centripetal');
  }

  function _mascotGrassCurves() {
    function gp(x, y, out) {
      var yy = _mascotClamp(y, 0.38, 1.35);
      var zz = _mascotBodyFrontZ(_mascotClamp(x, -0.92, 0.92), yy) + out;
      return new THREE.Vector3(x, y, zz);
    }
    var defs = [
      { name: 'Grass_Main', r: 0.035, pts: [
        gp(0.020, 0.815, 0.020), gp(0.070, 0.822, 0.145), gp(0.098, 0.800, 0.165), gp(0.040, 0.786, 0.158),
        gp(-0.110, 0.772, 0.140), gp(-0.300, 0.726, 0.115), gp(-0.480, 0.666, 0.100),
        gp(-0.615, 0.612, 0.095), gp(-0.688, 0.588, 0.095)
      ] },
      { name: 'Grass_Top', r: 0.029, pts: [
        gp(-0.150, 0.774, 0.100), gp(-0.050, 0.800, 0.150), gp(0.035, 0.816, 0.170), gp(0.084, 0.822, 0.156)
      ] },
      { name: 'Grass_HangLong', r: 0.032, pts: [
        gp(-0.355, 0.706, 0.106), gp(-0.445, 0.646, 0.110), gp(-0.498, 0.552, 0.125),
        gp(-0.515, 0.462, 0.150), gp(-0.545, 0.402, 0.170)
      ] },
      { name: 'Grass_HangShort', r: 0.030, pts: [
        gp(-0.292, 0.736, 0.118), gp(-0.378, 0.672, 0.125), gp(-0.435, 0.592, 0.145), gp(-0.456, 0.522, 0.165)
      ] }
    ];
    for (var i = 0; i < defs.length; i++) {
      defs[i].curve = new THREE.CatmullRomCurve3(defs[i].pts, false, 'centripetal');
    }
    return defs;
  }

  /* 角色几何统一缓存：同款角色共用 1 份 geometry，最多 6 名玩家也不会重复占显存 */
  function _mascotGeos() {
    if (_mascotGeoCache) return _mascotGeoCache;
    var body = _mascotShare(_mascotFlipIfInward(_mascotGrid(76, 100, _mascotBodyPoint), 0, 0, 0));

    var hatCap = _mascotShare(_mascotRevolve([
      [0.002, 2.395], [0.040, 2.393], [0.085, 2.387], [0.140, 2.376], [0.200, 2.362],
      [0.270, 2.341], [0.340, 2.314], [0.420, 2.280], [0.500, 2.240], [0.570, 2.200],
      [0.635, 2.160], [0.690, 2.126], [0.720, 2.106], [0.732, 2.091], [0.725, 2.079], [0.704, 2.071]
    ], 84, 2.0));

    var ribs = MASCOT_HAT.ribCount;
    var step = Math.PI * 2 / ribs;
    var ribHalf = 0.105;
    var skirt = _mascotFlipIfInward(_mascotGrid(28, 144, function (t, th01, p) {
      var a = th01 * Math.PI * 2;
      var base = _mascotHatSkirtBase(t);
      var r = base[0], y = base[1];
      var m = Math.abs((((a % step) + step) % step) - step * 0.5);
      var q = m / ribHalf;
      var bump = q < 1 ? Math.pow(1 - q * q, 1.4) : 0;
      var ramp = _mascotSstep(0.02, 0.14, t) * (1 - _mascotSstep(0.82, 0.92, t));
      var d = 0.023 * bump * ramp;
      r += d * 0.507; y += d * 0.862;
      p.set(Math.sin(a) * r, y, Math.cos(a) * r);
    }), 0, 1.95, 0);
    skirt = _mascotShare(skirt);

    var rimPts = [];
    for (var i = 0; i <= 36; i++) {
      var ra = (i / 36) * Math.PI * 2;
      rimPts.push([1.258 + 0.100 * Math.cos(ra), 1.682 + 0.085 * Math.sin(ra)]);
    }
    var hatRim = _mascotShare(_mascotRevolve(rimPts, 84, 1.682));

    // 帽带（玩家专属配色）：贴着裙面上沿的一圈宽丝带，俯视角与正面都能一眼分辨不同玩家的棋子
    var band = _mascotFlipIfInward(_mascotGrid(3, 72, function (t01, a01, p) {
      var bt = _mascotLerp(0.155, 0.245, t01);
      var baseB = _mascotHatSkirtBase(bt);
      var aaB = a01 * Math.PI * 2;
      var rrB = baseB[0] + 0.040, yyB = baseB[1] + 0.033;
      p.set(Math.sin(aaB) * rrB, yyB, Math.cos(aaB) * rrB);
    }), 0, 1.95, 0);
    var hatBand = _mascotShare(band);

    var underProfile = [
      [0.002, 1.742], [0.250, 1.740], [0.500, 1.734], [0.750, 1.724],
      [0.950, 1.708], [1.100, 1.686], [1.200, 1.660], [1.262, 1.630]
    ];
    var hatUnder = _mascotFlipIfInward(_mascotGrid(underProfile.length - 1, 60, function (t01, a01, p) {
      var fi = t01 * (underProfile.length - 1);
      var i0 = Math.min(underProfile.length - 2, Math.floor(fi));
      var f = fi - i0;
      var rr2 = _mascotLerp(underProfile[i0][0], underProfile[i0 + 1][0], f);
      var yy2 = _mascotLerp(underProfile[i0][1], underProfile[i0 + 1][1], f);
      var aa2 = a01 * Math.PI * 2;
      p.set(Math.sin(aa2) * rr2, yy2, Math.cos(aa2) * rr2);
    }), 0, 2.3, 0);
    hatUnder = _mascotShare(hatUnder);

    var leaf = _mascotFlipIfInward(_mascotGrid(52, 36, function (t, a01, p) {
      var w = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.55))), 0.5) * (1 - 0.08 * t);
      var phi = a01 * Math.PI * 2;
      p.set(0.45 * t, Math.cos(phi) * 0.335 * 0.5 * w, Math.sin(phi) * 0.26 * 0.5 * w);
    }), 0.45 * 0.42, 0, 0);
    leaf = _mascotShare(leaf);

    var stem = _mascotShare(new THREE.TubeGeometry(_mascotStemCurve(), 36, 0.043, 12, false));
    var stemBase = _mascotShare(new THREE.SphereGeometry(0.043, 16, 10));

    var leg = _mascotShare(_mascotRevolve([
      [0.002, 0.000], [0.060, 0.000], [0.100, 0.004], [0.132, 0.014], [0.156, 0.036],
      [0.170, 0.080], [0.178, 0.150], [0.190, 0.270], [0.204, 0.390], [0.212, 0.460]
    ], 36, 0.2));

    var arm = _mascotShare(new THREE.CapsuleGeometry(0.112, 0.34, 10, 20));
    var eye = new THREE.CapsuleGeometry(0.039, 0.478, 10, 22);
    eye.rotateZ(Math.PI / 2);
    eye.scale(1, 1, 0.9);
    eye = _mascotShare(eye);
    var cheek = new THREE.SphereGeometry(1, 24, 16);
    cheek.scale(0.158, 0.095, 0.058);
    cheek = _mascotShare(cheek);

    var grassDefs = _mascotGrassCurves();
    var grass = [];
    for (var gi = 0; gi < grassDefs.length; gi++) {
      var b = grassDefs[gi];
      grass.push({
        name: b.name,
        tube: _mascotShare(new THREE.TubeGeometry(b.curve, 40, b.r, 10, false)),
        tip: b.curve.getPoint(1),
        r: b.r
      });
    }
    var tipGeo = _mascotShare(new THREE.SphereGeometry(1, 12, 8));

    _mascotGeoCache = {
      body: body, hatCap: hatCap, hatSkirt: skirt, hatRim: hatRim, hatUnder: hatUnder, hatBand: hatBand,
      leaf: leaf, stem: stem, stemBase: stemBase, leg: leg, arm: arm,
      eye: eye, cheek: cheek, grass: grass, tip: tipGeo
    };
    return _mascotGeoCache;
  }

  /* 固定部件材质共用：草帽 / 帽底 / 嫩芽 / 青草 / 腮红 / 眼睛；身体材质按玩家配色单独生成 */
  function _mascotMats() {
    if (_mascotMatCache) return _mascotMatCache;
    _mascotMatCache = {
      hat: _mascotShare(new THREE.MeshStandardMaterial({ color: 0xF3B375, roughness: 0.58, metalness: 0, envMapIntensity: 0.35 })),
      hatUnder: _mascotShare(new THREE.MeshStandardMaterial({ color: 0xBF7B42, roughness: 0.66, metalness: 0, envMapIntensity: 0.25, side: THREE.DoubleSide })),
      sprout: _mascotShare(new THREE.MeshStandardMaterial({ color: 0xAFEF45, roughness: 0.44, metalness: 0, envMapIntensity: 0.38, emissive: 0x5a8a12, emissiveIntensity: 0.06 })),
      grass: _mascotShare(new THREE.MeshStandardMaterial({ color: 0x7FDD0E, roughness: 0.46, metalness: 0, envMapIntensity: 0.32, emissive: 0x3f7a08, emissiveIntensity: 0.05 })),
      pink: _mascotShare(new THREE.MeshStandardMaterial({ color: 0xFDD0EE, roughness: 0.60, metalness: 0, envMapIntensity: 0.30, emissive: 0xf28fc6, emissiveIntensity: 0.05 })),
      eye: _mascotShare(new THREE.MeshStandardMaterial({ color: 0x151822, roughness: 0.34, metalness: 0, envMapIntensity: 0.20 }))
    };
    return _mascotMatCache;
  }

  function makeToken(colorDef) {
    var g = new THREE.Group();
    // model 作为可整体缩放 / 晃动的外层（保持缩放 1，待机挤压与点击回弹不会破坏内部 0.30 比例）
    var model = new THREE.Group();
    model.rotation.y = CAM_FACE_Y;
    g.add(model);
    var art = new THREE.Group();
    art.name = 'SproutCapBuddy';
    art.scale.setScalar(TOKEN_MODEL_SCALE);
    model.add(art);

    var G = _mascotGeos(), M = _mascotMats();
    var main = new THREE.Color(colorDef.hex).lerp(new THREE.Color(0xffffff), 0.12);
    var matBody = new THREE.MeshPhysicalMaterial({
      color: main, roughness: 0.52, metalness: 0,
      clearcoat: 0.18, clearcoatRoughness: 0.58,
      emissive: main.clone(), emissiveIntensity: 0.05,
      envMapIntensity: 0.42
    });

    // 身体
    var bodyMesh = _mascotMesh(G.body, matBody, 'Body');
    bodyMesh.position.set(0, MASCOT_BODY.cy, 0);
    art.add(bodyMesh);

    // 斗笠（帽盖 / 12 道伞骨裙面 / 卷边帽檐 / 帽底）放在帽心枢轴，待机时整体轻晃
    var hatPivot = new THREE.Group();
    hatPivot.name = 'Hat';
    hatPivot.position.set(0, 1.72, 0);
    art.add(hatPivot);
    var hatParts = [
      [G.hatCap, M.hat, 'Hat_Cap'],
      [G.hatSkirt, M.hat, 'Hat_Skirt_Ribs'],
      [G.hatRim, M.hat, 'Hat_Rim'],
      [G.hatUnder, M.hatUnder, 'Hat_Underside']
    ];
    for (var hi = 0; hi < hatParts.length; hi++) {
      var hm = _mascotMesh(hatParts[hi][0], hatParts[hi][1], hatParts[hi][2]);
      hm.position.y = -1.72;
      hatPivot.add(hm);
    }
    // 玩家配色帽带：绕在帽盖根部，俯视角也能区分不同玩家
    var hatBand = _mascotMesh(G.hatBand, matBody, 'Hat_Band');
    hatBand.position.y = -1.72;
    hatPivot.add(hatBand);

    // 嫩芽：弯茎 + 肥厚叶片，挂在斗笠组内随帽轻晃，叶片绕茎顶枢轴摆动
    var sprout = new THREE.Group();
    sprout.name = 'Sprout';
    sprout.position.y = -1.72;
    hatPivot.add(sprout);
    sprout.add(_mascotMesh(G.stem, M.sprout, 'Sprout_Stem'));
    var stemBase = _mascotMesh(G.stemBase, M.sprout, 'Sprout_Stem_Base');
    stemBase.position.set(0, 2.36, 0);
    sprout.add(stemBase);
    var leafPivot = new THREE.Group();
    leafPivot.name = 'Sprout_Leaf';
    leafPivot.position.set(-0.012, 2.578, 0);
    leafPivot.rotation.z = THREE.MathUtils.degToRad(143);
    sprout.add(leafPivot);
    leafPivot.add(_mascotMesh(G.leaf, M.sprout, 'Sprout_Leaf_Body'));

    var zAxis = new THREE.Vector3(0, 0, 1);
    // 闭眼：两条水平深色短条，贴合脸面法线
    for (var es = -1; es <= 1; es += 2) {
      var eSpot = _mascotSurfaceSpot(0.51 * es, 1.005, 0.018);
      var eye = _mascotMesh(G.eye, M.eye, es < 0 ? 'Eye_L' : 'Eye_R');
      eye.position.copy(eSpot.pos);
      eye.quaternion.setFromUnitVectors(zAxis, eSpot.n);
      art.add(eye);
    }

    // 粉色椭圆腮红（略嵌脸面贴合并沿曲面旋转）
    for (var cs = -1; cs <= 1; cs += 2) {
      var cSpot = _mascotSurfaceSpot(0.60 * cs, 0.772, -0.010);
      var cheek = _mascotMesh(G.cheek, M.pink, cs < 0 ? 'Cheek_L' : 'Cheek_R');
      cheek.position.copy(cSpot.pos);
      cheek.quaternion.setFromUnitVectors(zAxis, cSpot.n);
      art.add(cheek);
    }

    // 手臂：短粗圆头胶囊，向下外撇 44°
    var up = new THREE.Vector3(0, 1, 0);
    for (var as = -1; as <= 1; as += 2) {
      var dir = new THREE.Vector3(0.74 * as, -0.673, 0).normalize();
      var anchor = new THREE.Vector3(0.965 * as, 1.08, 0.02);
      var mid = anchor.clone().addScaledVector(dir, 0.17);
      var arm = _mascotMesh(G.arm, matBody, as < 0 ? 'Arm_L' : 'Arm_R');
      arm.position.copy(mid);
      arm.quaternion.setFromUnitVectors(up, dir);
      art.add(arm);
    }

    // 腿：上粗下略细的圆角短柱
    for (var ls = -1; ls <= 1; ls += 2) {
      var leg = _mascotMesh(G.leg, matBody, ls < 0 ? 'Leg_L' : 'Leg_R');
      leg.position.set(0.60 * ls, 0, 0.03);
      art.add(leg);
    }

    // 嘴里的草茎：四股，从嘴部向前探出后甩向角色右前方并下垂
    for (var gi = 0; gi < G.grass.length; gi++) {
      var gr = G.grass[gi];
      art.add(_mascotMesh(gr.tube, M.grass, gr.name));
      var tip = _mascotMesh(G.tip, M.grass, gr.name + '_Tip');
      tip.position.copy(gr.tip);
      tip.scale.setScalar(gr.r);
      art.add(tip);
    }

    g.userData.mascot = {
      model: model,
      hat: hatPivot,
      leaf: leafPivot,
      leafBase: leafPivot.rotation.clone(),
      hatBase: hatPivot.rotation.clone()
    };
    return g;
  }

  function buildTokens(players) {
    // 清理旧棋子（几何与固定材质为共享缓存，_disposeModel 只会释放玩家专属的身体材质）
    for (var i = 0; i < tokens.length; i++) {
      if (tokens[i] && tokens[i].group) {
        unregisterRoot(tokens[i].group);
        _disposeModel(tokens[i].group);
        if (tokens[i].group.parent) scene.remove(tokens[i].group);
      }
    }
    tokens = [];
    jailOrder = [];
    for (var p = 0; p < players.length; p++) {
      var cdef = colorDefOf(players[p]);
      var grp = makeToken(cdef);
      grp.visible = !players[p].bankrupt;
      scene.add(grp);
      var tok = {
        group: grp, moving: false, hidden: !!players[p].bankrupt, tile: null, taxAnim: false,
        idleNext: performance.now() + IDLE_MIN_MS + Math.random() * IDLE_RAND_MS,
        idleStart: 0, idleDur: 0, idleType: null, idleDir: p % 2 ? 1 : -1, idleLast: null
      };
      tokens.push(tok);
      registerTarget(grp, {
        kind: 'token', node: grp.userData.mascot ? grp.userData.mascot.model : grp,
        token: tok, clickHeight: 0.46
      });
    }
    // 高亮环
    if (!activeRing) {
      var ringGeo = new THREE.TorusGeometry(0.44, 0.05, 10, 36);
      activeRing = new THREE.Mesh(ringGeo, new THREE.MeshStandardMaterial({
        color: 0xffd35c, emissive: 0xff9d1c, emissiveIntensity: 0.55, roughness: 0.55, metalness: 0
      }));
      activeRing.rotation.x = Math.PI / 2;
      activeRing.visible = false;
      scene.add(activeRing);

      var arrowGeo = new THREE.ConeGeometry(0.15, 0.3, 4);
      activeArrow = new THREE.Mesh(arrowGeo, new THREE.MeshStandardMaterial({
        color: 0xffc94f, emissive: 0xff9d1c, emissiveIntensity: 0.5, roughness: 0.55, metalness: 0
      }));
      activeArrow.rotation.x = Math.PI;
      activeArrow.visible = false;
      scene.add(activeArrow);
    }
  }

  function setTokenVisible(idx, visible) {
    if (tokens[idx]) {
      tokens[idx].hidden = !visible;
      tokens[idx].group.visible = visible;
      if (!visible) {
        tokens[idx].tile = null;
        cancelIdle(tokens[idx], true);
        cancelInteractionRoot(tokens[idx].group);
      }
      recomputeRest();
    }
  }

  /* ---------------- 非行动玩家待机动作 ---------------- */
  // 默认朝向：面朝棋盘下一步前进方向（从当前格指向下一格；笼中/无效格保持面向镜头）
  function nextStepYaw(tileIdx) {
    if (tileIdx == null || !C.BOARD || !C.BOARD.length) return 0;
    var cur = C.BOARD[tileIdx], nxt = C.BOARD[(tileIdx + 1) % C.BOARD.length];
    if (!cur || !nxt) return 0;
    var dx = nxt.x - cur.x, dz = nxt.z - cur.z;
    if (Math.abs(dx) + Math.abs(dz) < 1e-6) return 0;
    return Math.atan2(dx, dz) - CAM_FACE_Y;
  }
  function defaultYawForToken(tok) {
    if (!tok || tok.jailed || tok.tile == null) return 0;
    return nextStepYaw(tok.tile);
  }
  function resetIdlePose(tok, resetY) {
    if (!tok || !tok.group) return;
    var g = tok.group, m = g.userData.mascot;
    g.rotation.set(0, defaultYawForToken(tok), 0);
    if (resetY) g.position.y = (tok.jailed && tok.jailY != null) ? tok.jailY : (TILE_TOP - REST_SINK);
    if (m) {
      if (!tok.taxAnim) m.model.scale.set(1, 1, 1);
      m.leaf.rotation.copy(m.leafBase);
      m.hat.rotation.copy(m.hatBase);
    }
  }
  function cancelIdle(tok, restore) {
    if (!tok) return;
    tok.idleStart = 0;
    tok.idleDur = 0;
    tok.idleType = null;
    tok.idleNext = performance.now() + IDLE_MIN_MS + Math.random() * IDLE_RAND_MS;
    if (restore && !tok.moving) resetIdlePose(tok, !(activeIdx >= 0 && tokens[activeIdx] === tok));
  }
  function pickIdleType(tok) {
    var options = IDLE_ACTIONS.filter(function (a) { return a !== tok.idleLast; });
    return options[Math.floor(Math.random() * options.length)] || 'hop';
  }
  function startIdle(tok, now) {
    var type = pickIdleType(tok);
    tok.idleType = type;
    tok.idleLast = type;
    tok.idleStart = now || performance.now();
    tok.idleDur = type === 'look' ? 1600 : (type === 'leaf' ? 1350 : (type === 'sway' ? 1150 : 1000));
  }
  function applyIdle(tok, p) {
    var g = tok.group, m = g.userData.mascot;
    if (!m) return;
    var dir = tok.idleDir || 1;
    var restY = TILE_TOP - REST_SINK;
    var s = Math.sin(Math.PI * p);
    if (tok.idleType === 'hop') {
      g.position.y = restY + Math.abs(Math.sin(Math.PI * p * 2)) * 0.115;
      var sq = Math.sin(Math.PI * p * 2) * 0.035;
      m.model.scale.set(1 - sq * 0.6, 1 + sq, 1 - sq * 0.6);
    } else if (tok.idleType === 'sway') {
      g.rotation.z = Math.sin(p * Math.PI * 2) * 0.105 * dir;
      g.position.y = restY + s * 0.022;
      m.model.scale.set(1, 1, 1);
    } else if (tok.idleType === 'look') {
      var baseLookYaw = defaultYawForToken(tok);
      g.rotation.y = baseLookYaw + Math.sin(p * Math.PI) * 0.62 * dir * 0.55;
      g.position.y = restY + s * 0.025;
    } else if (tok.idleType === 'leaf') {
      var wig = Math.sin(p * Math.PI * 4);
      m.leaf.rotation.z = m.leafBase.z + wig * 0.42;
      m.hat.rotation.z = m.hatBase.z + Math.sin(p * Math.PI * 2) * 0.055;
      g.position.y = restY + s * 0.03;
    } else if (tok.idleType === 'stretch') {
      m.model.scale.set(1 - 0.045 * s, 1 + 0.095 * s, 1 - 0.045 * s);
      g.position.y = restY + s * 0.045;
    }
  }
  function stepIdle(tok, now) {
    if (!tok || tok.hidden || tok.moving || tok.jailed || tok.taxAnim || !tok.group) return;
    if (tok.idleStart) {
      var p = (now - tok.idleStart) / tok.idleDur;
      if (p >= 1) {
        resetIdlePose(tok, true);
        tok.idleStart = 0;
        tok.idleDur = 0;
        tok.idleType = null;
        tok.idleNext = now + IDLE_MIN_MS + Math.random() * IDLE_RAND_MS;
      } else {
        applyIdle(tok, Math.max(0, p));
      }
    } else if (now >= tok.idleNext) {
      startIdle(tok, now);
      applyIdle(tok, 0);
    }
  }

  /* 让被踩着的砖块略微沉下去（按占用重算） */
  function recomputeRest() {
    var occ = {};
    for (var t = 0; t < tokens.length; t++) {
      var tk = tokens[t];
      if (tk && !tk.hidden && !tk.jailed && tk.tile != null) occ[tk.tile] = 1;
    }
    for (var i = 0; i < tileMeshes.length; i++) {
      var tm = tileMeshes[i];
      if (tm) tm.restTarget = occ[i] ? -REST_SINK : 0;
    }
  }

  /* 踩到格子的瞬间：砖块快速下沉再回弹 */
  function pressTile(i, scale) {
    var tm = tileMeshes[i];
    if (!tm || !tm.inner) return;
    var token = {};
    tm.pressToken = token;
    var amp = PRESS_DIP * (scale == null ? 1 : scale);
    tween(0.36, function (e, p) {
      if (tm.pressToken !== token) return;
      var d = p < 0.24 ? easeOutCubic(p / 0.24) : 1 - easeOutCubic((p - 0.24) / 0.76);
      tm.inner.position.y = -amp * d;
    });
  }

  function layoutTokens(players, animate, skipIdx) {
    var byTile = {};
    var jailedIdx = [];
    for (var i = 0; i < players.length; i++) {
      var p = players[i];
      if (p.bankrupt || p.pos == null) continue;
      // 关在监狱铁笼里的玩家（inJail 且停在监狱格）：按入狱/关押顺序分配笼子层，每层关 1 人
      if (p.inJail && p.pos === jailTileIndex) { jailedIdx.push(i); continue; }
      (byTile[p.pos] = byTile[p.pos] || []).push(i);
    }
    if (jailRoot) {
      // 维持已在笼中的玩家顺序（出狱后其他人依次补位），新入狱的玩家追加到最上层
      jailOrder = jailOrder.filter(function (pi) {
        return jailedIdx.indexOf(pi) >= 0 && tokens[pi] && !tokens[pi].hidden;
      });
      jailedIdx.forEach(function (pi) {
        if (jailOrder.indexOf(pi) < 0) jailOrder.push(pi);
      });
      setJailLayers(Math.max(1, jailOrder.length));
    }
    var jailSlot = {};
    jailOrder.forEach(function (pi, k) { jailSlot[pi] = k; });
    var moves = [];
    Object.keys(byTile).forEach(function (key) {
      var tileNo = Number(key);
      var arr = byTile[key];
      var def = C.BOARD[tileNo];
      // 监狱格未被关押的过路/探监玩家：聚集在铁笼内侧的空角落，不占住笼位
      if (tileNo === jailTileIndex && def) {
        var n0 = arr.length;
        arr.forEach(function (pi, k) {
          var ang = -Math.PI / 2 + k * Math.PI * 2 / Math.max(1, n0);
          var ox = n0 > 1 ? Math.cos(ang) * 0.18 : 0;
          var oz = n0 > 1 ? Math.sin(ang) * 0.18 : 0;
          moves.push({ idx: pi, x: def.x - 0.46 + ox, z: def.z + 0.46 + oz, tile: tileNo });
        });
        return;
      }
      var n = arr.length;
      // 同格多名玩家：按斗笠半径自适应扩大站位环，保证 2~6 人同格时斗笠不互相穿模
      // 上限 0.76 让 6 人环最外沿仍落在单个地砖（半宽 1.14）之内
      var ringR = 0.4;
      if (n > 1) ringR = Math.max(0.4, Math.min(0.76, TOKEN_FOOT_R / Math.sin(Math.PI / n)));
      arr.forEach(function (pi, k) {
        var ox = 0, oz = 0;
        if (n > 1) {
          var ang = -Math.PI / 2 + k * Math.PI * 2 / n;
          ox = Math.cos(ang) * ringR;
          oz = Math.sin(ang) * ringR;
        }
        moves.push({ idx: pi, x: def.x + ox, z: def.z + oz, tile: tileNo });
      });
    });
    // 笼内玩家：全部站在铁笼中心对应的楼层上
    if (jailRoot) {
      var jDef = C.BOARD[jailTileIndex];
      jailOrder.forEach(function (pi, k) {
        var tok = tokens[pi];
        if (!tok || tok.hidden) return;
        var baseY = TILE_TOP + JAIL_CAGE_BASE + k * JAIL_CAGE_H - REST_SINK;
        moves.push({
          idx: pi, x: jDef.x + JAIL_CAGE_OX, z: jDef.z + JAIL_CAGE_OZ, tile: jailTileIndex,
          jailed: true, floor: k, y: baseY
        });
      });
    }
    moves.forEach(function (m) {
      var tok = tokens[m.idx];
      if (!tok || tok.hidden) return;
      tok.tile = m.tile;
      tok.jailed = !!m.jailed;
      tok.jailFloor = m.jailed ? m.floor : -1;
      tok.jailY = m.jailed ? m.y : null;
      cancelInteractionRoot(tok.group);
      cancelIdle(tok, false);
      resetIdlePose(tok, !!m.jailed);
      if (skipIdx === m.idx) return;
      var g = tok.group;
      var ty = m.jailed ? m.y : (TILE_TOP - REST_SINK);
      if (m.jailed) {
        // 笼中玩家保持固定朝向与站姿，不播待机/浮动动作
        tok.idleStart = 0; tok.idleDur = 0; tok.idleType = null;
        g.rotation.set(0, 0, 0);
      }
      if (animate) {
        var sx = g.position.x, sz = g.position.z, sy = g.position.y;
        tok.layoutTweening = true;
        tween(0.16, function (t) {
          g.position.x = sx + (m.x - sx) * t;
          g.position.z = sz + (m.z - sz) * t;
          g.position.y = sy + (ty - sy) * t;
        }, easeOutCubic).then(function () { tok.layoutTweening = false; });
      } else {
        tok.layoutTweening = false;
        g.position.set(m.x, ty, m.z);
      }
    });
    for (var t = 0; t < tokens.length; t++) {
      if (tokens[t] && tokens[t].hidden) tokens[t].tile = null;
    }
    recomputeRest();
  }

  function placeTokensInstant(players) {
    layoutTokens(players, false);
  }

  async function animateTokenPath(playerIdx, path) {
    var tok = tokens[playerIdx];
    if (!tok) return;
    cancelInteractionRoot(tok.group);
    cancelIdle(tok, false);
    resetIdlePose(tok, true);
    tok.moving = true;
    var g = tok.group;
    var restY = TILE_TOP - REST_SINK;
    lastMoveRec = { idx: playerIdx, path: path.slice(), samples: [], startedAt: performance.now() };
    for (var k = 0; k < path.length; k++) {
      var def = C.BOARD[path[k]];
      var sx = g.position.x, sz = g.position.z;
      var ex = def.x, ez = def.z;
      var dx = ex - sx, dz = ez - sz;
      var dist = Math.sqrt(dx * dx + dz * dz);
      // v24：每段跳跃按抛体运动处理：时间尺度随距离微调，高度随距离略增；
      // 竖直方向 y = 4H·p(1-p) 是标准重力抛物线（g = 8H/T²），水平方向起跳/落地快、最高点慢。
      var dur = clamp(0.205 + dist * 0.033, 0.25, 0.48) * motionTimeScale;
      var hopH = clamp(0.18 + dist * 0.155, 0.34, 0.66);
      // v24：跳跃时角色面向前进方向（模型本身朝 CAM_FACE_Y，因此给 group 补上方向差）
      var startYaw = g.rotation.y;
      var wantYaw = dist > 0.0001 ? (Math.atan2(dx, dz) - CAM_FACE_Y) : startYaw;
      var dYaw = normAngle(wantYaw - startYaw);
      await tween(dur, function (p) {
        var u = hopProgress(p);
        g.position.x = sx + dx * u;
        g.position.z = sz + dz * u;
        g.position.y = restY + 4 * hopH * p * (1 - p);
        if (dist > 0.0001) g.rotation.y = startYaw + dYaw * easeOutCubic(clamp(p / 0.5, 0, 1));
        if (lastMoveRec.samples.length < 1800) {
          lastMoveRec.samples.push({
            hop: k, p: +p.toFixed(4), t: Math.round(performance.now() - lastMoveRec.startedAt),
            x: +g.position.x.toFixed(4), y: +g.position.y.toFixed(4), z: +g.position.z.toFixed(4),
            yaw: +g.rotation.y.toFixed(4)
          });
        }
      }, null);
      g.position.set(ex, restY, ez);
      tok.tile = path[k];
      recomputeRest();
      pressTile(path[k], 0.95);
      if (window.AUDIO) window.AUDIO.sfx('step');
      await sleep(42 * motionTimeScale);
    }
    // 落地后平滑转向「下一格前进方向」，作为默认待机朝向
    var endYaw = nextStepYaw(tok.tile);
    var turnDelta = normAngle(endYaw - g.rotation.y);
    if (Math.abs(turnDelta) > 0.012) {
      var turnFrom = g.rotation.y;
      await tween(0.22 * motionTimeScale, function (p) {
        g.rotation.y = turnFrom + turnDelta * easeInOutQuad(p);
      });
    }
    g.rotation.y = endYaw;
    g.position.y = restY;
    lastMoveRec.finalYaw = +g.rotation.y.toFixed(4);
    lastMoveRec.defaultYaw = +endYaw.toFixed(4);
    lastMoveRec.finalY = +g.position.y.toFixed(4);
    lastMoveRec.finishedAt = performance.now() - lastMoveRec.startedAt;
    tok.moving = false;
    tok.idleNext = performance.now() + IDLE_MIN_MS + Math.random() * IDLE_RAND_MS;
  }

  function setActive(idx) {
    var now = performance.now();
    if (activeIdx >= 0 && tokens[activeIdx] && !tokens[activeIdx].hidden) {
      cancelIdle(tokens[activeIdx], false);
      if (!tokens[activeIdx].moving && !tokens[activeIdx].taxAnim) resetIdlePose(tokens[activeIdx], true);
      tokens[activeIdx].idleNext = now + IDLE_MIN_MS + Math.random() * IDLE_RAND_MS;
    }
    activeIdx = idx;
    if (idx >= 0 && tokens[idx] && !tokens[idx].hidden) {
      cancelIdle(tokens[idx], false);
      if (!tokens[idx].taxAnim) resetIdlePose(tokens[idx], true);
    }
    if (activeRing) activeRing.visible = (idx >= 0 && tokens[idx] && !tokens[idx].hidden);
    if (activeArrow) activeArrow.visible = (idx >= 0 && tokens[idx] && !tokens[idx].hidden);
  }

  /* ============================================================
     v36 税收格：精致大税章
     收税提示结束后，税章从角色上方旋出 → 下砸 → 将角色按扁 → 停留片刻 → 抬章 → 弹性回弹
     ============================================================ */
  var TAX_STAMP_Y0 = 2.56;            // 悬停时章心相对格面的高度
  var TAX_STAMP_HOLD_Y = 0.255;       // 盖住压扁角色时章心相对格面的高度
  var TAX_STAMP_SQUASH_Y = 0.20;      // 压扁后的竖向比例
  var TAX_STAMP_SQUASH_XZ = 1.34;     // 压扁后的横向铺开比例
  var TAX_STAMP_SEAL_R = 1.08;        // 税章半径（直径约 2.2，明显大于角色、盖住整格）

  function _taxArcText(ctx, text, cx, cy, radius, centerAngle, stepAngle, rotOffset, font, fill, shadow) {
    var n = text.length;
    var start = centerAngle - stepAngle * (n - 1) / 2;
    for (var i = 0; i < n; i++) {
      var a = start + stepAngle * i;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
      ctx.rotate(a + rotOffset);
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (shadow) {
        ctx.fillStyle = shadow;
        ctx.fillText(text.charAt(i), 2, 4);
      }
      ctx.fillStyle = fill;
      ctx.fillText(text.charAt(i), 0, 0);
      ctx.restore();
    }
  }

  function _makeTaxSealTexture() {
    var S = 1024;
    var cv = document.createElement('canvas');
    cv.width = cv.height = S;
    var ctx = cv.getContext('2d');
    var cx = S / 2, cy = S / 2;
    var bg = ctx.createRadialGradient(cx - 130, cy - 165, 40, cx, cy, 505);
    bg.addColorStop(0, '#E25043');
    bg.addColorStop(0.42, '#C62D33');
    bg.addColorStop(0.82, '#A11825');
    bg.addColorStop(1, '#7E0E1B');
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, 502, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = bg; ctx.fillRect(0, 0, S, S);

    // 放射暗纹 + 细腻颗粒，让章面有漆印质感
    for (var r = 0; r < 48; r++) {
      var a0 = (r / 48) * Math.PI * 2;
      var a1 = a0 + Math.PI / 80;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a0) * 520, cy + Math.sin(a0) * 520);
      ctx.lineTo(cx + Math.cos(a1) * 520, cy + Math.sin(a1) * 520);
      ctx.closePath();
      ctx.fillStyle = r % 2 ? 'rgba(255,215,170,0.035)' : 'rgba(50,0,8,0.045)';
      ctx.fill();
    }
    var rnd = mulberry32(20261230);
    for (var g = 0; g < 900; g++) {
      var gx = rnd() * S, gy = rnd() * S, gr = 1 + rnd() * 2.2;
      ctx.beginPath(); ctx.arc(gx, gy, gr, 0, Math.PI * 2);
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,235,200,0.045)' : 'rgba(40,0,5,0.05)';
      ctx.fill();
    }
    // 边缘内阴影
    var vg = ctx.createRadialGradient(cx, cy, 250, cx, cy, 505);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(0.78, 'rgba(35,0,5,0.02)');
    vg.addColorStop(1, 'rgba(20,0,3,0.42)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, S, S);

    var gold = ctx.createLinearGradient(120, 120, 880, 900);
    gold.addColorStop(0, '#FFF6CF');
    gold.addColorStop(0.28, '#FFE08A');
    gold.addColorStop(0.58, '#E8AE3C');
    gold.addColorStop(0.82, '#FFE39A');
    gold.addColorStop(1, '#B9791E');
    var goldText = ctx.createLinearGradient(0, 200, 0, 820);
    goldText.addColorStop(0, '#FFFDEB');
    goldText.addColorStop(0.42, '#FFEBA9');
    goldText.addColorStop(0.72, '#FFD061');
    goldText.addColorStop(1, '#E9A934');

    function ring(rad, w, col) {
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.lineWidth = w; ctx.strokeStyle = col; ctx.stroke();
    }
    // 多层鎏金环线
    ring(490, 10, 'rgba(58,3,9,0.62)');
    ring(478, 12, gold);
    ring(466, 3.2, 'rgba(255,243,196,0.86)');
    ring(448, 9, 'rgba(58,3,9,0.54)');
    ring(441, 6, gold);
    ring(428, 2.2, 'rgba(255,231,165,0.7)');
    ring(352, 8, 'rgba(55,2,8,0.58)');
    ring(344, 5, gold);
    ring(332, 2, 'rgba(255,227,155,0.62)');
    ring(300, 2.4, 'rgba(255,225,150,0.48)');
    // 珠点装饰环
    for (var d = 0; d < 56; d++) {
      var da = (d / 56) * Math.PI * 2 - Math.PI / 2;
      var dx = cx + Math.cos(da) * 407, dy = cy + Math.sin(da) * 407;
      ctx.beginPath(); ctx.arc(dx, dy, d % 2 ? 3.8 : 5.2, 0, Math.PI * 2);
      ctx.fillStyle = d % 2 ? 'rgba(255,236,177,0.86)' : '#E2A83C';
      ctx.fill();
    }
    // 弧形铭文
    var arcFontTop = '800 82px "STKaiti","KaiTi","STSong","SimSun",serif';
    var arcFontBot = '800 68px "STKaiti","KaiTi","STSong","SimSun",serif';
    _taxArcText(ctx, '小镇税务局', cx, cy, 378, -Math.PI / 2, 0.135, Math.PI / 2, arcFontTop, goldText, 'rgba(48,0,5,0.72)');
    _taxArcText(ctx, '完税专用章', cx, cy, 382, Math.PI / 2, -0.14, -Math.PI / 2, arcFontBot, goldText, 'rgba(48,0,5,0.72)');
    // 两侧星徽
    function drawStarFill(sx, sy, ro, ri) {
      function starPath(ox, oy) {
        ctx.beginPath();
        for (var k = 0; k < 10; k++) {
          var rr = k % 2 ? ri : ro, aa = -Math.PI / 2 + k * Math.PI / 5;
          var px = sx + ox + Math.cos(aa) * rr, py = sy + oy + Math.sin(aa) * rr;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      starPath(2, 4); ctx.fillStyle = 'rgba(45,0,5,0.6)'; ctx.fill();
      starPath(0, 0); ctx.fillStyle = goldText; ctx.fill();
    }
    drawStarFill(cx - 305, cy, 28, 12);
    drawStarFill(cx + 305, cy, 28, 12);
    // 中心大“税”字（多层浮雕）
    var taxFont = '900 294px "STKaiti","KaiTi","STSong","SimSun",serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = taxFont;
    ctx.fillStyle = 'rgba(42,0,5,0.72)'; ctx.fillText('税', cx + 2, cy + 20);
    ctx.fillStyle = 'rgba(255,240,190,0.6)'; ctx.fillText('税', cx - 2, cy + 2);
    ctx.fillStyle = goldText; ctx.fillText('税', cx, cy + 6);
    ctx.lineWidth = 2.4; ctx.strokeStyle = 'rgba(255,250,224,0.5)'; ctx.strokeText('税', cx - 1, cy + 3);
    // 下方小字 + 菱形饰线
    ctx.font = '700 36px "Microsoft YaHei","PingFang SC",sans-serif';
    ctx.fillStyle = 'rgba(48,0,5,0.55)'; ctx.fillText('依 法 纳 税', cx + 1, cy + 246);
    ctx.fillStyle = 'rgba(255,236,178,0.9)'; ctx.fillText('依 法 纳 税', cx, cy + 243);
    function diamond(sx, sy, rr) {
      ctx.beginPath(); ctx.moveTo(sx, sy - rr); ctx.lineTo(sx + rr, sy); ctx.lineTo(sx, sy + rr); ctx.lineTo(sx - rr, sy); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#F2C25A';
    diamond(cx - 168, cy + 232, 8); diamond(cx - 148, cy + 232, 4.5);
    diamond(cx + 168, cy + 232, 8); diamond(cx + 148, cy + 232, 4.5);
    ctx.restore();

    // 最外圈细高光
    ctx.beginPath(); ctx.arc(cx, cy, 500, 0, Math.PI * 2);
    ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(255,226,150,0.65)'; ctx.stroke();

    var tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = maxAniso;
    return tex;
  }

  function _makeTaxImprintTexture() {
    var S = 512;
    var cv = document.createElement('canvas');
    cv.width = cv.height = S;
    var ctx = cv.getContext('2d');
    var cx = 256, cy = 256;
    var ink = 'rgba(186,32,38,0.95)';
    function ring(rad, w, col) {
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.lineWidth = w; ctx.strokeStyle = col; ctx.stroke();
    }
    ring(226, 14, 'rgba(186,32,38,0.92)');
    ring(207, 5, 'rgba(186,32,38,0.86)');
    ring(178, 2.4, 'rgba(186,32,38,0.72)');
    _taxArcText(ctx, '小镇税务局', cx, cy, 189, -Math.PI / 2, 0.175, Math.PI / 2, '800 37px "STKaiti","KaiTi","STSong","SimSun",serif', ink, null);
    _taxArcText(ctx, '完税专用章', cx, cy, 190, Math.PI / 2, -0.18, -Math.PI / 2, '800 31px "STKaiti","KaiTi","STSong","SimSun",serif', ink, null);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '900 140px "STKaiti","KaiTi","STSong","SimSun",serif';
    ctx.fillStyle = ink;
    ctx.fillText('税', cx, cy + 4);
    ctx.font = '700 19px "Microsoft YaHei","PingFang SC",sans-serif';
    ctx.fillText('依 法 纳 税', cx, cy + 120);
    // 做旧缺墨颗粒：更接近真实盖在纸面上的印泥印
    ctx.globalCompositeOperation = 'destination-out';
    var rnd = mulberry32(9127);
    for (var i = 0; i < 180; i++) {
      var a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 236;
      var x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      ctx.globalAlpha = 0.12 + rnd() * 0.38;
      ctx.beginPath(); ctx.arc(x, y, 0.6 + rnd() * 2.1, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 0.28; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.1;
    for (var k = 0; k < 7; k++) {
      var ka = rnd() * Math.PI * 2, kr = 30 + rnd() * 180;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ka) * kr, cy + Math.sin(ka) * kr);
      ctx.lineTo(cx + Math.cos(ka + 0.18) * (kr + 26), cy + Math.sin(ka + 0.18) * (kr + 26));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    var tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = maxAniso;
    return tex;
  }

  function _buildTaxStampAsset() {
    var R = TAX_STAMP_SEAL_R;
    var root = new THREE.Group();
    root.name = 'TaxStampFx';
    root.visible = false;
    scene.add(root);

    var tilt = new THREE.Group();
    tilt.name = 'TaxStampBody';
    root.add(tilt);

    var mRed = new THREE.MeshPhysicalMaterial({
      color: 0xA91B28, roughness: 0.32, metalness: 0.16,
      clearcoat: 0.56, clearcoatRoughness: 0.24,
      emissive: 0x3b050a, emissiveIntensity: 0.20, envMapIntensity: 0.55
    });
    var mGold = new THREE.MeshStandardMaterial({
      color: 0xFFD36A, roughness: 0.24, metalness: 0.78,
      emissive: 0x6b3c06, emissiveIntensity: 0.28, envMapIntensity: 0.9
    });
    var mGoldDark = new THREE.MeshStandardMaterial({
      color: 0xD5962A, roughness: 0.30, metalness: 0.74,
      emissive: 0x4a2904, emissiveIntensity: 0.20, envMapIntensity: 0.8
    });
    var mFace = new THREE.MeshPhysicalMaterial({
      map: _makeTaxSealTexture(), roughness: 0.28, metalness: 0.16,
      clearcoat: 0.62, clearcoatRoughness: 0.22, envMapIntensity: 0.8
    });

    // 厚实的红漆印身
    var body = new THREE.Mesh(new THREE.CylinderGeometry(R, R + 0.028, 0.19, 64), mRed);
    body.castShadow = true; body.receiveShadow = false;
    tilt.add(body);
    // 章面（独立圆片贴图，保证“税”字方向可精确对齐镜头）
    var face = new THREE.Mesh(new THREE.CircleGeometry(R - 0.006, 64), mFace);
    face.rotation.x = -Math.PI / 2;
    face.position.y = 0.097;
    tilt.add(face);
    // 上下鎏金滚边 + 中腰金环
    function rim(rad, tube, y, mat) {
      var m = new THREE.Mesh(new THREE.TorusGeometry(rad, tube, 14, 72), mat);
      m.rotation.x = Math.PI / 2;
      m.position.y = y;
      m.castShadow = true;
      tilt.add(m);
      return m;
    }
    rim(R + 0.004, 0.044, 0.084, mGold);
    rim(R + 0.018, 0.030, -0.086, mGoldDark);
    rim(R + 0.014, 0.017, 0.0, mGold);
    // 环绕金珠
    var studGeo = new THREE.SphereGeometry(0.052, 12, 10);
    for (var si = 0; si < 12; si++) {
      var sa = (si / 12) * Math.PI * 2 + Math.PI / 12;
      var stud = new THREE.Mesh(studGeo, mGoldDark);
      stud.position.set(Math.cos(sa) * (R + 0.016), -0.034, Math.sin(sa) * (R + 0.016));
      stud.scale.set(1, 0.95, 1);
      stud.castShadow = true;
      tilt.add(stud);
    }
    // 章面外圈的柔光金环
    var haloMat = new THREE.MeshBasicMaterial({
      color: 0xFFE08C, transparent: true, opacity: 0,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
    });
    var halo = new THREE.Mesh(new THREE.RingGeometry(R + 0.072, R + 0.118, 72), haloMat);
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.106;
    tilt.add(halo);

    // 印在格面上的红色完税印迹（随停留渐隐）
    var impMat = new THREE.MeshBasicMaterial({
      map: _makeTaxImprintTexture(), transparent: true, opacity: 0, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: THREE.DoubleSide
    });
    var imprint = new THREE.Mesh(new THREE.PlaneGeometry(2.46, 2.46), impMat);
    imprint.rotation.x = -Math.PI / 2;
    imprint.position.y = 0.022;
    imprint.visible = false;
    imprint.renderOrder = 2;
    root.add(imprint);

    // 撞击扩散双环
    var shockRings = [];
    for (var sr = 0; sr < 2; sr++) {
      var sm = new THREE.MeshBasicMaterial({
        color: sr === 0 ? 0xFFE08C : 0xFFF3D0, transparent: true, opacity: 0,
        depthWrite: false, side: THREE.DoubleSide
      });
      var sMesh = new THREE.Mesh(new THREE.RingGeometry(sr === 0 ? 0.68 : 0.90, sr === 0 ? 0.81 : 0.96, 56), sm);
      sMesh.rotation.x = -Math.PI / 2;
      sMesh.position.y = 0.03 + sr * 0.008;
      sMesh.visible = false;
      sMesh.renderOrder = 3;
      root.add(sMesh);
      shockRings.push({ mesh: sMesh, mat: sm });
    }

    // 撞击飞溅的鎏金纸屑 / 星屑
    var burst = [];
    var bGeo = new THREE.OctahedronGeometry(0.075, 0);
    var bMats = [
      new THREE.MeshBasicMaterial({ color: 0xFFD86B }),
      new THREE.MeshBasicMaterial({ color: 0xFFF1BC }),
      new THREE.MeshBasicMaterial({ color: 0xF2594B })
    ];
    for (var bi = 0; bi < 14; bi++) {
      var bm = new THREE.Mesh(bGeo, bMats[bi % 3]);
      bm.visible = false;
      root.add(bm);
      burst.push({ mesh: bm, ux: 0, uz: 0, r0: 0, dist: 0, vy: 0, spin: 0, size: 1 });
    }

    return {
      root: root, tilt: tilt, faceMat: mFace, goldMat: mGold, goldDarkMat: mGoldDark,
      halo: halo, imprint: imprint, shockRings: shockRings, burst: burst
    };
  }

  function _resetTaxStampAsset(a) {
    a.root.visible = true;
    a.tilt.visible = true;
    a.tilt.position.y = TAX_STAMP_Y0 + 0.98;
    a.tilt.scale.setScalar(0.22);
    a.tilt.rotation.set(0.24, 0.28, -0.42);
    a.halo.material.opacity = 0;
    a.halo.scale.setScalar(1);
    a.imprint.visible = false;
    a.imprint.material.opacity = 0;
    a.imprint.scale.setScalar(0.74);
    for (var i = 0; i < a.shockRings.length; i++) {
      a.shockRings[i].mesh.visible = false;
      a.shockRings[i].mat.opacity = 0;
      a.shockRings[i].mesh.scale.setScalar(1);
    }
    for (var j = 0; j < a.burst.length; j++) a.burst[j].mesh.visible = false;
  }

  function _playTaxImpactFx(a) {
    a.imprint.visible = true;
    a.imprint.material.opacity = 0;
    a.imprint.scale.setScalar(0.74);

    // 印泥印迹：迅速盖实，停留到抬章后渐隐（保证压扁阶段仍能看到红色完税印迹）
    tween(1.55, function (e, p) {
      if (!a.imprint.visible) return;
      var io = p < 0.07 ? (p / 0.07) : (p < 0.55 ? 1 : Math.pow(1 - (p - 0.55) / 0.45, 1.45));
      a.imprint.material.opacity = io * 0.88;
      var is = 0.72 + 0.38 * easeOutCubic(Math.min(1, p / 0.28));
      a.imprint.scale.setScalar(is);
      if (p >= 0.999) { a.imprint.visible = false; a.imprint.material.opacity = 0; }
    }, null);

    // 双环冲击波
    for (var i = 0; i < a.shockRings.length; i++) {
      a.shockRings[i].mesh.visible = true;
      a.shockRings[i].mat.opacity = 0;
    }
    tween(0.50, function (e, p) {
      for (var k = 0; k < a.shockRings.length; k++) {
        var rr = a.shockRings[k];
        var pp = clamp((p - k * 0.10) / (1 - k * 0.10), 0, 1);
        if (pp <= 0 || pp >= 1) { rr.mesh.visible = false; rr.mat.opacity = 0; continue; }
        rr.mesh.visible = true;
        var rs = (k ? 0.82 : 0.62) + (k ? 1.45 : 1.55) * easeOutCubic(pp);
        rr.mesh.scale.set(rs, rs, rs);
        rr.mat.opacity = (k ? 0.52 : 0.80) * Math.pow(1 - pp, 1.45);
      }
    }, null);

    // 金屑迸溅
    for (var b = 0; b < a.burst.length; b++) {
      var it = a.burst[b];
      var ang = (b / a.burst.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      it.ux = Math.cos(ang); it.uz = Math.sin(ang);
      it.r0 = 0.74 + Math.random() * 0.24;
      it.dist = 0.62 + Math.random() * 0.86;
      it.vy = 1.18 + Math.random() * 1.02;
      it.spin = 3 + Math.random() * 7;
      it.size = 0.65 + Math.random() * 0.8;
      it.mesh.visible = true;
      it.mesh.position.set(it.ux * it.r0, 0.14, it.uz * it.r0);
      it.mesh.rotation.set(0, 0, 0);
      it.mesh.scale.setScalar(it.size);
    }
    tween(0.64, function (e, p) {
      var k = 1 - Math.pow(1 - p, 2.2);
      for (var q = 0; q < a.burst.length; q++) {
        var bt = a.burst[q];
        if (!bt.mesh.visible) continue;
        var rad = bt.r0 + bt.dist * k;
        var by = Math.max(0.04, 0.14 + bt.vy * p - 1.55 * p * p);
        bt.mesh.position.set(bt.ux * rad, by, bt.uz * rad);
        var sc = bt.size * Math.max(0, 1 - Math.pow(p, 1.8));
        bt.mesh.scale.set(sc * 1.25, sc * 0.72, sc * 1.25);
        bt.mesh.rotation.x = bt.spin * p;
        bt.mesh.rotation.z = bt.spin * 0.7 * p;
        if (p >= 0.999) bt.mesh.visible = false;
      }
    }, null);
  }

  function _taxSetPhase(fx, phase) {
    if (!fx) return;
    fx.phase = phase;
    fx.phases.push({ phase: phase, t: Math.round(performance.now() - fx.startedAt) });
  }

  async function _runTaxStamp(idx, opts) {
    opts = opts || {};
    // 调试用慢放系数（默认 1 倍速；正常游戏流程不会传入）
    var stampSlow = Math.max(0.25, Math.min(12, Number(opts.slow) || 1));
    function stampDur(sec) { return sec * stampSlow; }
    var tok = tokens[idx];
    if (!tok || !tok.group || tok.hidden) return;
    var m = tok.group.userData.mascot;
    if (!m || !m.model) return;
    if (!taxStampAsset) taxStampAsset = _buildTaxStampAsset();
    var a = taxStampAsset;
    var g = tok.group;
    var groundY = TILE_TOP;
    var px = g.position.x, pz = g.position.z;

    cancelInteractionRoot(g);
    cancelIdle(tok, false);
    tok.idleStart = 0; tok.idleDur = 0; tok.idleType = null;
    tok.taxAnim = true;
    m.model.scale.set(1, 1, 1);
    if (!tok.moving && !tok.jailed) {
      g.position.y = TILE_TOP - REST_SINK;
      g.rotation.z = 0;
    }

    _resetTaxStampAsset(a);
    a.root.position.set(px, groundY, pz);
    a.root.rotation.y = Math.PI / 2 - viewAz;

    var freezeAt = opts.freezeAt || null;
    var fx = {
      idx: idx, token: tok, phase: 'appear', startedAt: performance.now(),
      amount: Number(opts.amount) || 0, label: opts.label || '', frozen: false,
      phases: [{ phase: 'appear', t: 0 }], maxSquash: 0, minScaleY: 1, maxScaleXZ: 1
    };
    taxStampFx = fx;
    function stampFreeze(phase) {
      if (freezeAt !== phase) return Promise.resolve();
      fx.frozen = true;
      return new Promise(function (resolve) {
        taxFreezeRelease = function () { fx.frozen = false; taxFreezeRelease = null; resolve(); };
      });
    }

    function setSquash(sy, sxz) {
      // 记录压扁极值，便于回归检查
      if (sy < fx.minScaleY) fx.minScaleY = sy;
      if (sxz > fx.maxScaleXZ) fx.maxScaleXZ = sxz;
      if (!tokens[idx] || tokens[idx] !== tok) return;
      m.model.scale.set(sxz, sy, sxz);
    }

    try {
      // 1) 旋出悬停
      await tween(stampDur(0.30), function (e, p) {
        var s = 0.22 + 0.78 * easeOutBack(clamp(p / 0.82, 0, 1));
        a.tilt.scale.setScalar(s);
        a.tilt.position.y = TAX_STAMP_Y0 + (1 - easeOutCubic(p)) * 0.98;
        a.tilt.rotation.x = 0.24 * (1 - easeOutCubic(p)) + 0.10 * Math.sin(p * Math.PI);
        a.tilt.rotation.z = -0.42 * (1 - easeOutCubic(p)) + 0.14 * Math.sin(p * Math.PI);
        a.tilt.rotation.y = 0.28 * (1 - easeOutCubic(p));
      }, null);
      await stampFreeze('appear');

      // 2) 下砸 + 同步压扁（碰撞前最后 40% 才真正压下去）
      _taxSetPhase(fx, 'slam');
      var squashDone = tween(stampDur(0.185), function (e, p) {
        var k = clamp((p - 0.58) / 0.42, 0, 1);
        k = k * k * (3 - 2 * k);
        setSquash(1 - (1 - TAX_STAMP_SQUASH_Y) * k, 1 + (TAX_STAMP_SQUASH_XZ - 1) * k);
      }, null);
      await tween(stampDur(0.185), function (e, p) {
        var q = easeInCubic(p);
        a.tilt.position.y = TAX_STAMP_Y0 + (TAX_STAMP_HOLD_Y - TAX_STAMP_Y0) * q;
        a.tilt.scale.setScalar(1 + 0.07 * q);
        var align = clamp((p - 0.55) / 0.45, 0, 1);
        a.tilt.rotation.x = 0.10 * (1 - align);
        a.tilt.rotation.z = 0.14 * (1 - align);
        a.tilt.rotation.y = 0;
      }, null);
      await squashDone;
      setSquash(TAX_STAMP_SQUASH_Y, TAX_STAMP_SQUASH_XZ);
      a.tilt.scale.setScalar(1.07);
      a.tilt.rotation.set(0, 0, 0);

      // 撞击瞬间：格子下沉 + 音效 + 印迹/冲击环/金屑
      if (tok.tile != null) pressTile(tok.tile, 1.35);
      if (window.AUDIO && window.AUDIO.sfx) window.AUDIO.sfx('taxStamp');
      _playTaxImpactFx(a);
      await stampFreeze('slam');

      // 3) 按住停留：章身与压扁角色各带一点阻尼余震
      _taxSetPhase(fx, 'pressed');
      await tween(stampDur(0.46), function (e, p) {
        var settle = -0.018 * Math.exp(-p * 7) * Math.cos(p * 22);
        a.tilt.position.y = TAX_STAMP_HOLD_Y + settle;
        a.tilt.scale.setScalar(1.07 - 0.015 * (1 - Math.exp(-p * 8)));
        var jig = 0.012 * Math.exp(-p * 6) * Math.cos(p * 26);
        setSquash(TAX_STAMP_SQUASH_Y + jig, TAX_STAMP_SQUASH_XZ - jig * 0.5);
      }, null);
      a.tilt.position.y = TAX_STAMP_HOLD_Y;
      a.tilt.scale.setScalar(1.055);
      setSquash(TAX_STAMP_SQUASH_Y, TAX_STAMP_SQUASH_XZ);
      await stampFreeze('pressed');

      // 4) 抬章旋起并缩小隐身，露出被压扁的角色
      _taxSetPhase(fx, 'lift');
      await tween(stampDur(0.32), function (e, p) {
        var q = easeInCubic(p);
        a.tilt.position.y = TAX_STAMP_HOLD_Y + 2.30 * q;
        a.tilt.scale.setScalar(1.055 - 0.86 * q);
        a.tilt.rotation.x = 0.34 * q;
        a.tilt.rotation.z = -0.44 * q;
        a.tilt.rotation.y = 0.36 * q;
      }, null);
      a.root.visible = false;

      // 5) 压扁状态停留「一会」，让玩家看清再回弹
      _taxSetPhase(fx, 'flat');
      await stampFreeze('flat');
      await sleep(Math.round(340 * stampSlow));

      // 6) 弹性回弹恢复正常（带一点拉长再收稳的卡通弹性）
      _taxSetPhase(fx, 'rebound');
      await tween(stampDur(0.62), function (e, p) {
        var el = easeOutElastic(p);
        setSquash(
          TAX_STAMP_SQUASH_Y + (1 - TAX_STAMP_SQUASH_Y) * el,
          TAX_STAMP_SQUASH_XZ + (1 - TAX_STAMP_SQUASH_XZ) * el
        );
      }, null);
      setSquash(1, 1);
      _taxSetPhase(fx, 'done');
    } finally {
      if (tokens[idx] === tok) m.model.scale.set(1, 1, 1);
      a.root.visible = false;
      a.halo.material.opacity = 0;
      a.imprint.visible = false;
      a.imprint.material.opacity = 0;
      for (var i = 0; i < a.shockRings.length; i++) {
        a.shockRings[i].mesh.visible = false;
        a.shockRings[i].mat.opacity = 0;
      }
      for (var j = 0; j < a.burst.length; j++) a.burst[j].mesh.visible = false;
      tok.taxAnim = false;
      if (tokens[idx] === tok && !tok.hidden && !tok.jailed && !tok.moving) {
        resetIdlePose(tok, true);
        tok.idleNext = performance.now() + IDLE_MIN_MS + Math.random() * IDLE_RAND_MS;
      }
      taxStampLast = {
        idx: idx, label: fx.label, amount: fx.amount,
        totalMs: Math.round(performance.now() - fx.startedAt),
        phases: fx.phases, minScaleY: +fx.minScaleY.toFixed(4), maxScaleXZ: +fx.maxScaleXZ.toFixed(4)
      };
      if (taxStampFx === fx) { taxStampFx = null; taxFreezeRelease = null; }
    }
  }

  function releaseTaxStamp() {
    if (taxFreezeRelease) taxFreezeRelease();
  }

  function playTaxStamp(idx, opts) {
    // 串行执行，避免极端情况下多次落税章互相打断
    var run = function () { return _runTaxStamp(idx, opts); };
    taxFxBusy = (taxFxBusy || Promise.resolve()).then(run, run);
    return taxFxBusy;
  }

  /* ---------------- state sync ---------------- */
  function updateTile(i, st, players, animate) {
    var tm = tileMeshes[i];
    if (!tm || tm.def.type !== 'property') return;
    var pl = (st && st.owner != null && players && players[st.owner]) ? players[st.owner] : null;
    var cdef = pl ? colorDefOf(pl) : null;
    var owner = cdef ? { light: cdef.light, dark: cdef.dark, hex: cdef.hex, name: pl.name || cdef.name } : null;
    drawTile(i, st || { build: null }, owner);
    tm.tex.needsUpdate = true;
    var b = (st && st.build && C.buildings && C.buildings[st.build]) ? st.build : null;
    var viewLv = b ? (C.clampLevel ? C.clampLevel(st.level || 1) : Math.max(1, Math.min(3, st.level || 1))) : 0;
    var bKey = b ? (b + ':' + viewLv) : null;
    if (bKey !== tm.buildShown) rebuildBuildings(i, st, !!animate);
    var wantId = cdef ? cdef.id : null;
    if (wantId !== tm.ownerId) rebuildOwnerMarker(i, cdef);
  }

  function refreshAll(state) {
    buildTokens(state.players);
    for (var i = 0; i < C.BOARD.length; i++) {
      if (C.BOARD[i].type === 'property') {
        updateTile(i, state.tiles[i], state.players, false);
      }
    }
    syncMines((state && state.mines) || {});
    layoutTokens(state.players, false);
    setActive(state.current);
  }

  /* ---------------- camera / loop ---------------- */
  var FIT_DIR = null;
  var FIT_CORNERS = null;
  var FIT_V = null;
  var CENTER_PTS = null;

  function computeViewDir(az, elev) {
    if (!FIT_DIR) FIT_DIR = new THREE.Vector3();
    var ce = Math.cos(elev);
    FIT_DIR.set(ce * Math.cos(az), Math.sin(elev), ce * Math.sin(az));
  }
  function updatePanAxes(az) {
    if (!PAN_FWD) PAN_FWD = new THREE.Vector3();
    if (!PAN_RIGHT) PAN_RIGHT = new THREE.Vector3();
    PAN_FWD.set(-Math.cos(az), 0, -Math.sin(az));
    PAN_RIGHT.set(-PAN_FWD.z, 0, PAN_FWD.x);
  }
  // 中键旋转方位角时，把当前的左右/前后平移量换算到新朝向轴上，保证平移目标的世界位置不漂移
  function remapPanForAzChange(oldAz, newAz) {
    if (Math.abs(oldAz - newAz) < 1e-9) return;
    var ofx = -Math.cos(oldAz), ofz = -Math.sin(oldAz);
    var orx = -ofz, orz = ofx;
    var nfx = -Math.cos(newAz), nfz = -Math.sin(newAz);
    var nrx = -nfz, nrz = nfx;
    function convert(p) {
      var wx = orx * p.r + ofx * p.f;
      var wz = orz * p.r + ofz * p.f;
      p.r = clamp(wx * nrx + wz * nrz, -PAN_LIMIT_R, PAN_LIMIT_R);
      p.f = clamp(wx * nfx + wz * nfz, -PAN_LIMIT_F, PAN_LIMIT_F);
    }
    convert(targetPan); convert(viewPan);
  }

  // v21：地图画布铺满全页后，根据 HUD 实际占位计算棋盘安全取景框（左侧玩家面板、底部操作栏）
  function computeFitSafe() {
    var left = 0, top = 0, right = fitW, bottom = fitH;
    if (document.body && document.body.classList.contains('mode-game')) {
      var panel = document.getElementById('players-panel');
      if (panel) {
        var pr = layoutRectOf(panel);
        if (pr.width > 2 && pr.height > 2) left = Math.min(Math.max(pr.right + 10, 0), fitW * 0.42);
      }
      var bar = document.getElementById('bottombar');
      if (bar) {
        var br = layoutRectOf(bar);
        if (br.height > 2) bottom = Math.max(fitH * 0.55, fitH - br.height + 8);
      }
      right = fitW - 14;
      top = 4;
    }
    if (right - left < 120) { left = 0; right = fitW; }
    if (bottom - top < 120) { top = 0; bottom = fitH; }
    fitSafe.left = left; fitSafe.right = right; fitSafe.top = top; fitSafe.bottom = bottom;
  }

  function applyView() {
    if (!camera || !fitDist) return;
    computeViewDir(viewAz, viewElev);
    updatePanAxes(viewAz);
    var d = fitDist / viewZoom;
    VIEW_TARGET.set(
      CAM_TARGET.x + PAN_RIGHT.x * viewPan.r + PAN_FWD.x * viewPan.f,
      CAM_TARGET.y,
      CAM_TARGET.z + PAN_RIGHT.z * viewPan.r + PAN_FWD.z * viewPan.f
    );
    camera.position.copy(VIEW_TARGET).addScaledVector(FIT_DIR, d);
    camera.lookAt(VIEW_TARGET);
    camera.near = Math.max(0.5, d - 60);
    camera.far = d + 160;
    camera.aspect = fitW / fitH;
    camera.setViewOffset(fitW, fitH, -fitShiftX * fitW / 2, fitShiftY * fitH / 2, fitW, fitH);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  // 根据当前 viewAz / viewElev 重新计算视距与 2D 居中偏移：让整座岛完整落在安全取景框内（旋转视角/窗口缩放都不裁切）
  function recalcFit() {
    if (!renderer || !camera || !fitW || !fitH) return;
    computeViewDir(viewAz, viewElev);
    camera.clearViewOffset();
    camera.aspect = fitW / fitH;
    camera.updateProjectionMatrix();

    var safeW = Math.max(0.12, (fitSafe.right - fitSafe.left) / fitW);
    var safeH = Math.max(0.12, (fitSafe.bottom - fitSafe.top) / fitH);
    var targetX = ((fitSafe.left + fitSafe.right) / 2 / fitW) * 2 - 1;
    var targetY = 1 - ((fitSafe.top + fitSafe.bottom) / 2 / fitH) * 2;
    var limitX = Math.min(0.997, safeW * 0.985);
    var limitY = Math.min(0.988, safeH * 0.978);

    var self = camera;
    function fits(d) {
      self.position.copy(CAM_TARGET).addScaledVector(FIT_DIR, d);
      self.lookAt(CAM_TARGET);
      self.updateMatrixWorld(true);
      for (var k = 0; k < FIT_CORNERS.length; k++) {
        FIT_V.copy(FIT_CORNERS[k]).project(self);
        if (Math.abs(FIT_V.x) > limitX || Math.abs(FIT_V.y) > limitY) return false;
      }
      return true;
    }
    var lo = 10, hi = 240;
    for (var it = 0; it < 30; it++) {
      var mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid; else lo = mid;
    }
    // applyView 中实际相机距离为 fitDist / viewZoom，这里按默认缩放 ZOOM_DEFAULT 计算基准视距，
    // 保证默认视角（1.12×）下整座岛刚好完整落在安全取景框内
    fitDist = hi * ZOOM_DEFAULT;
    camera.position.copy(CAM_TARGET).addScaledVector(FIT_DIR, hi);
    camera.lookAt(CAM_TARGET);
    camera.near = Math.max(1, hi - 60);
    camera.far = hi + 160;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    // 以棋盘包围盒四角 + 岛屿底座轮廓的投影包围盒居中到安全取景框（不改变俯角）
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    var nAll = FIT_CORNERS.length + CENTER_PTS.length;
    for (var m = 0; m < nAll; m++) {
      FIT_V.copy(m < FIT_CORNERS.length ? FIT_CORNERS[m] : CENTER_PTS[m - FIT_CORNERS.length]).project(camera);
      if (FIT_V.x < minX) minX = FIT_V.x;
      if (FIT_V.x > maxX) maxX = FIT_V.x;
      if (FIT_V.y < minY) minY = FIT_V.y;
      if (FIT_V.y > maxY) maxY = FIT_V.y;
    }
    var needX = targetX - (minX + maxX) / 2;
    var needY = targetY - (minY + maxY) / 2;
    // 保证所有采样点不越出安全框
    if (minX + needX < targetX - safeW) needX = targetX - safeW - minX;
    if (maxX + needX > targetX + safeW) needX = targetX + safeW - maxX;
    if (minY + needY < targetY - safeH) needY = targetY - safeH - minY;
    if (maxY + needY > targetY + safeH) needY = targetY + safeH - maxY;
    fitShiftX = needX;
    fitShiftY = needY;
    fitShift = needY;
  }

  function fitCamera() {
    if (!renderer || !camera || !stage) return;
    fitW = stage.clientWidth || 1; fitH = stage.clientHeight || 1;
    if (!FIT_DIR) {
      FIT_DIR = new THREE.Vector3();
      FIT_CORNERS = [];
      for (var a = 0; a < 2; a++) for (var b = 0; b < 2; b++) for (var c = 0; c < 2; c++) {
        FIT_CORNERS.push(new THREE.Vector3(a ? FIT_BOX.x : -FIT_BOX.x, b ? FIT_BOX.y1 : FIT_BOX.y0, c ? FIT_BOX.z : -FIT_BOX.z));
      }
      FIT_V = new THREE.Vector3();
      VIEW_TARGET = new THREE.Vector3();
      updatePanAxes(viewAz);
      // 岛屿底座上下两圈轮廓采样点：用于把整座岛在画面里居中
      CENTER_PTS = [];
      for (var q = 0; q < 16; q++) {
        var ang = q * Math.PI / 8;
        var ca = Math.cos(ang), sa = Math.sin(ang);
        CENTER_PTS.push(new THREE.Vector3(ca * ISLAND_R_TOP, 0.02, sa * ISLAND_R_TOP));
        CENTER_PTS.push(new THREE.Vector3(ca * ISLAND_R_BOT, -1.40, sa * ISLAND_R_BOT));
      }
    }
    computeFitSafe();
    recalcFit();
    viewZoom = targetZoom;
    applyView();
  }

  function setZoom(z, instant) {
    targetZoom = clamp(z, ZOOM_MIN, ZOOM_MAX);
    if (instant) {
      viewZoom = targetZoom;
      applyView();
    }
  }
  function zoomBy(f) { setZoom(targetZoom * f); }
  // 拖动平移：dx / dy 为屏幕像素位移（抓取地图手感：向右拖地图右移，向下拖地图下移）
  function panByScreen(dx, dy) {
    if (!fitDist || !fitH) return;
    var d = fitDist / viewZoom;
    var k = 2 * d * Math.tan(CAM_FOV * Math.PI / 360) / fitH;
    targetPan.r = Math.max(-PAN_LIMIT_R, Math.min(PAN_LIMIT_R, targetPan.r - dx * k));
    targetPan.f = Math.max(-PAN_LIMIT_F, Math.min(PAN_LIMIT_F, targetPan.f + dy * k / Math.sin(viewElev)));
  }
  function setPan(r, f, instant) {
    targetPan.r = Math.max(-PAN_LIMIT_R, Math.min(PAN_LIMIT_R, Number(r) || 0));
    targetPan.f = Math.max(-PAN_LIMIT_F, Math.min(PAN_LIMIT_F, Number(f) || 0));
    if (instant) {
      viewPan.r = targetPan.r; viewPan.f = targetPan.f;
      applyView();
    }
  }
  function getPan() { return { r: targetPan.r, f: targetPan.f }; }
  function resetZoom() {
    setZoom(ZOOM_DEFAULT);
    targetPan.r = 0; targetPan.f = 0;
    targetAz = CAM_AZ; targetElev = CAM_ELEV;   // 重置视角按钮同时把旋转角度恢复为初始方位
  }
  function getZoom() { return targetZoom; }
  // v39：定位自己位置——把当前玩家棋子所在世界坐标换算成平移量，平滑居中到安全取景框；可选自动拉近
  function focusToken(idx, opts) {
    var tok = tokens[idx];
    if (!tok || !tok.group || tok.hidden) return false;
    if (!CAM_TARGET) return false;
    var wp = new THREE.Vector3();
    tok.group.getWorldPosition(wp);
    updatePanAxes(viewAz);
    var dx = wp.x - CAM_TARGET.x, dz = wp.z - CAM_TARGET.z;
    var r = dx * PAN_RIGHT.x + dz * PAN_RIGHT.z;
    var f = dx * PAN_FWD.x + dz * PAN_FWD.z;
    var wantZoom = targetZoom;
    if (opts && opts.zoom != null) {
      var z = opts.zoom === true ? Math.max(targetZoom, 1.85) : Number(opts.zoom);
      if (isFinite(z)) { z = clamp(z, ZOOM_MIN, ZOOM_MAX); wantZoom = z; }
    }
    // 安全取景框与相机 viewOffset 轴心存在偏移：直接 lookAt 棋子会落在偏移轴心（偏屏幕上方），
    // 这里按最终缩放下的“像素→世界”比例，把目标点再平移 (安全框中心 - 轴心) 对应的屏幕距离，使角色真正居中。
    if (fitDist && fitH && fitSafe.right > fitSafe.left && fitSafe.bottom > fitSafe.top) {
      var axisX = fitW / 2 + fitShiftX * fitW / 2;
      var axisY = fitH / 2 - fitShiftY * fitH / 2;
      var dPxX = (fitSafe.left + fitSafe.right) / 2 - axisX;
      var dPxY = (fitSafe.top + fitSafe.bottom) / 2 - axisY;
      var kPx = 2 * (fitDist / wantZoom) * Math.tan(CAM_FOV * Math.PI / 360) / fitH;
      r -= dPxX * kPx;
      f += dPxY * kPx / Math.max(0.25, Math.sin(viewElev));
    }
    setPan(r, f, false);
    if (opts && opts.zoom != null) {
      var z2 = opts.zoom === true ? Math.max(targetZoom, 1.85) : Number(opts.zoom);
      if (isFinite(z2)) setZoom(z2);
    }
    return true;
  }

  function resize() {
    if (!renderer || !stage) return;
    var w = stage.clientWidth || 1, h = stage.clientHeight || 1;
    renderer.setSize(w, h, false);
    fitCamera();
  }

  function bindHover() {
    raycaster = new THREE.Raycaster();
    pointer = new THREE.Vector2(999, 999);
    var pointers = {}, dragId = null, dragging = false;
    var rotateId = null, rotLastX = 0, rotLastY = 0;
    var lastX = 0, lastY = 0, downX = 0, downY = 0, pinchLast = 0;
    function pCount() { var n = 0; for (var k in pointers) if (pointers.hasOwnProperty(k)) n++; return n; }
    function pDist() {
      var ids = Object.keys(pointers);
      if (ids.length < 2) return 0;
      var a = pointers[ids[0]], b = pointers[ids[1]];
      return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
    }
    function evPoint(ev) { return clientToLayout(ev.clientX, ev.clientY); }
    function setPointer(ev) {
      var rect = layoutRectOf(canvas);
      if (!rect.width || !rect.height) return;
      var p = evPoint(ev);
      pointer.x = ((p.x - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((p.y - rect.top) / rect.height) * 2 + 1;
      hoverClient.x = p.x;
      hoverClient.y = p.y;
      hoverDirty = true;
    }
    canvas.style.touchAction = 'none';
    // 鼠标中键：阻止浏览器默认的自动滚动 / 中键粘贴，用于拖动旋转视角
    canvas.addEventListener('mousedown', function (ev) { if (ev.button === 1) ev.preventDefault(); });
    canvas.addEventListener('auxclick', function (ev) { if (ev.button === 1) ev.preventDefault(); });
    canvas.addEventListener('pointerdown', function (ev) {
      if (ev.pointerType === 'mouse' && ev.button === 1) {
        ev.preventDefault();
        rotateId = ev.pointerId;
        var rp0 = evPoint(ev);
        rotLastX = rp0.x; rotLastY = rp0.y;
        try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
        pointer.set(999, 999); hoverDirty = true;
        canvas.classList.remove('can-poke');
        canvas.classList.add('rotating');
        return;
      }
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      var p0 = evPoint(ev);
      pointers[ev.pointerId] = { x: p0.x, y: p0.y };
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      if (pCount() === 1) {
        dragId = ev.pointerId; dragging = false;
        lastX = downX = p0.x; lastY = downY = p0.y;
        canvas.classList.remove('can-poke');
      } else {
        // 多指进入捏合缩放：取消单指拖动，避免与缩放冲突
        dragId = null; dragging = false; canvas.classList.remove('dragging');
        if (pCount() === 2) pinchLast = pDist();
      }
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (ev.pointerId === rotateId) {
        ev.preventDefault();
        var rp = evPoint(ev);
        var rdx = rp.x - rotLastX, rdy = rp.y - rotLastY;
        rotLastX = rp.x; rotLastY = rp.y;
        // 水平拖动：向右拖画面逆时针转，向左拖顺时针转；垂直拖动：上下调整俯仰（限位内）
        targetAz += rdx * ROTATE_AZ_SENS;
        targetElev = clamp(targetElev + rdy * ROTATE_ELEV_SENS, CAM_ELEV_MIN, CAM_ELEV_MAX);
        pointer.set(999, 999); hoverDirty = true;
        return;
      }
      setPointer(ev);
      if (!pointers[ev.pointerId]) return;
      var pm = evPoint(ev);
      var pdx = pm.x - lastX, pdy = pm.y - lastY;
      pointers[ev.pointerId].x = pm.x;
      pointers[ev.pointerId].y = pm.y;
      if (pCount() >= 2) {
        var d = pDist();
        if (pinchLast > 0 && d > 0) zoomBy(d / pinchLast);
        pinchLast = d;
        return;
      }
      if (ev.pointerId === dragId) {
        var dx = pdx, dy = pdy;
        lastX = pm.x; lastY = pm.y;
        if (!dragging && Math.abs(pm.x - downX) + Math.abs(pm.y - downY) > 5) {
          dragging = true;
          canvas.classList.add('dragging');
        }
        if (dragging) {
          panByScreen(dx, dy);
          pointer.set(999, 999);
          hoverDirty = true;
        }
      }
    });
    function release(ev) {
      if (ev.pointerId === rotateId) {
        rotateId = null;
        canvas.classList.remove('rotating');
        try {
          if (canvas.hasPointerCapture && canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
        } catch (e) { /* ignore */ }
        return;
      }
      if (!pointers[ev.pointerId]) return;
      // 轻点（非拖动、非双指捏合）时拾取场景里的可互动对象
      var prp = evPoint(ev);
      var wasTap = ev.type === 'pointerup' && ev.pointerId === dragId && !dragging && pCount() === 1 &&
        Math.abs(prp.x - downX) + Math.abs(prp.y - downY) <= 7;
      delete pointers[ev.pointerId];
      try {
        if (canvas.hasPointerCapture && canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
      } catch (e) { /* ignore */ }
      if (ev.pointerId === dragId) { dragId = null; dragging = false; canvas.classList.remove('dragging'); }
      if (pCount() === 1) {
        var only = Object.keys(pointers)[0];
        var nid = Number(only);
        dragId = isNaN(nid) ? only : nid;
        var pt = pointers[only];
        lastX = downX = pt.x; lastY = downY = pt.y;
        dragging = false;
      }
      pinchLast = pCount() >= 2 ? pDist() : 0;
      if (wasTap) {
        hoverDirty = true;
        var hit = pickInteractAtClient(ev.clientX, ev.clientY);
        if (hit) pokeTarget(hit.target, hit.point);
      }
    }
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('pointerleave', function () {
      if (dragging || rotateId != null) return;
      pointer.set(999, 999);
      canvas.classList.remove('can-poke');
      hoverDirty = true;
    });
    // 鼠标滚轮缩放视角
    canvas.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      var dy = ev.deltaY * (ev.deltaMode === 1 ? 34 : 1);
      dy = clamp(dy, -260, 260);
      zoomBy(Math.exp(-dy * 0.0014));
    }, { passive: false });
  }

  function loop(now) {
    requestAnimationFrame(loop);
    if (!renderer) return;
    // 大厅首页由独立 3D 登录小镇接管画面：主棋盘场景暂停渲染，进入对局后再恢复
    if (document.body && document.body.classList.contains('mode-lobby')) {
      loopLastNow = now;
      return;
    }
    var rawDt = loopLastNow ? (now - loopLastNow) / 1000 : 0.016;
    if (!(rawDt > 0)) rawDt = 0.016;
    var dt = Math.min(0.4, Math.max(0.001, rawDt));
    loopLastNow = now;

    for (var k = tweens.length - 1; k >= 0; k--) {
      var tw = tweens[k];
      if (now < tw.t0) continue;
      var p = Math.min(1, (now - tw.t0) / tw.dur);
      var e = tw.ease ? tw.ease(p) : p;
      try { tw.step(e, p); } catch (err) { /* keep loop alive */ }
      if (p >= 1) {
        tweens.splice(k, 1);
        tw.resolve();
      }
    }

    // 砖块站立微沉（缓动到目标）
    for (var ti = 0; ti < tileMeshes.length; ti++) {
      var tm = tileMeshes[ti];
      if (!tm) continue;
      var cur = tm.restY || 0, tgt = tm.restTarget || 0;
      if (cur !== tgt) {
        var nx = cur + (tgt - cur) * 0.14;
        if (Math.abs(nx - tgt) < 0.0008) nx = tgt;
        tm.restY = nx;
        tm.root.position.y = BASE_Y + nx;
      }
    }

    // 旋转 / 缩放 / 地图平移平滑过渡（按 dt 做时间归一化，低帧率下也跟手、能及时收敛）
    var viewDirty = false;
    if (Math.abs(targetAz - viewAz) > 0.00015 || Math.abs(targetElev - viewElev) > 0.00015) {
      var oldAz = viewAz;
      var rotA = 1 - Math.exp(-dt * 16);
      viewAz += (targetAz - viewAz) * rotA;
      viewElev += (targetElev - viewElev) * rotA;
      if (Math.abs(targetAz - viewAz) <= 0.00015) viewAz = targetAz;
      if (Math.abs(targetElev - viewElev) <= 0.00015) viewElev = targetElev;
      remapPanForAzChange(oldAz, viewAz);
      recalcFit();
      viewDirty = true;
    }
    if (Math.abs(targetZoom - viewZoom) > 0.0004) {
      viewZoom += (targetZoom - viewZoom) * (1 - Math.exp(-dt * 10.5));
      if (Math.abs(targetZoom - viewZoom) <= 0.0004) viewZoom = targetZoom;
      viewDirty = true;
    }
    if (Math.abs(targetPan.r - viewPan.r) > 0.0004 || Math.abs(targetPan.f - viewPan.f) > 0.0004) {
      var panA = 1 - Math.exp(-dt * 13.5);
      viewPan.r += (targetPan.r - viewPan.r) * panA;
      viewPan.f += (targetPan.f - viewPan.f) * panA;
      if (Math.abs(targetPan.r - viewPan.r) <= 0.0004) viewPan.r = targetPan.r;
      if (Math.abs(targetPan.f - viewPan.f) <= 0.0004) viewPan.f = targetPan.f;
      viewDirty = true;
    }
    if (viewDirty) applyView();

    var t = now / 1000;
    // 大税章：章面始终对齐当前镜头方位（中键旋转视角时“税”字也保持正立）+ 金环微光...
    if (taxStampAsset && taxStampFx) {
      var taxA = taxStampAsset;
      taxA.root.rotation.y = Math.PI / 2 - viewAz;
      var taxGlowPhase = taxStampFx.phase === 'appear' || taxStampFx.phase === 'slam' || taxStampFx.phase === 'pressed';
      taxA.halo.material.opacity = taxGlowPhase ? (0.34 + 0.14 * Math.sin(t * 8.5)) : 0;
      var hsc = 1 + 0.025 * Math.sin(t * 6.4);
      taxA.halo.scale.set(hsc, hsc, hsc);
      var gEm = 0.26 + 0.10 * Math.sin(t * 6.2);
      taxA.goldMat.emissiveIntensity = gEm;
      taxA.goldDarkMat.emissiveIntensity = gEm * 0.72;
    }
    // 云朵：像 v13 一样绕圆岛缓慢公转 + 上下起伏 + 自身轻转（位置由 cloudLoop 每帧写入，点击互动只叠加弹性形变）
    if (cloudItems.length) {
      for (var ci = 0; ci < cloudItems.length; ci++) {
        var cl = cloudItems[ci];
        var ca = cl.a0 + t * cl.speed;
        cl.angle = ca;
        cl.group.position.set(
          Math.cos(ca) * cl.r,
          cl.y + Math.sin(t * 0.55 + cl.phase) * 0.36,
          Math.sin(ca) * cl.r
        );
        cl.group.rotation.y = cl.spin0 + Math.sin(t * 0.18 + cl.phase) * 0.22;
        var breathe = 1 + Math.sin(t * 0.32 + cl.phase) * 0.025;
        cl.group.scale.setScalar(cl.group.userData.baseScale * breathe);
      }
    }
    // 喷泉动态水景：中央水柱脉动、顶部水花翻涌、24 颗水珠沿抛物线循环飞溅、3 圈水面涟漪扩散
    if (fountainJet) {
      var JET_BASE_Y = 1.32, JET_H = 1.38;
      var jetPulse = 1 + Math.sin(t * 5.4) * 0.07;
      var jetWide = 1 + Math.sin(t * 4.3 + 0.8) * 0.05;
      fountainJet.scale.set(jetWide, jetPulse, jetWide);
      fountainJet.position.y = JET_BASE_Y + (JET_H * jetPulse) / 2;
      var jetCore = fountainJet.userData.core;
      if (jetCore) {
        jetCore.position.y = JET_BASE_Y + (JET_H * 0.86 * jetPulse) / 2;
        jetCore.scale.set(1 + Math.sin(t * 4.9 + 1.4) * 0.06, 1 + Math.sin(t * 6.1 + 0.5) * 0.05, 1 + Math.sin(t * 4.9 + 1.4) * 0.06);
      }
      if (fountainCrown) {
        var cw = 1 + Math.sin(t * 6.2) * 0.12;
        fountainCrown.position.y = JET_BASE_Y + JET_H * jetPulse + 0.04;
        fountainCrown.scale.set(1.15 * cw, 0.72 * (1.08 - Math.sin(t * 6.2) * 0.08), 1.15 * cw);
        fountainCrown.rotation.y = t * 1.3;
      }
      if (fountainBlob) {
        var bws = 1 + Math.sin(t * 3.7 + 1.2) * 0.07;
        fountainBlob.scale.set(bws, 1 + Math.sin(t * 5.1) * 0.12, bws);
      }
      if (sharedMat && sharedMat.fountainWater) sharedMat.fountainWater.emissiveIntensity = 0.16 + Math.sin(t * 2.4) * 0.05;
    }
    if (fountainDrops.length) {
      for (var fd = 0; fd < fountainDrops.length; fd++) {
        var drp = fountainDrops[fd];
        var dLife = (t * drp.speed + drp.phase) % 1;
        if (dLife < 0) dLife += 1;
        if (dLife <= 0.012 || dLife >= 0.988) { drp.mesh.visible = false; continue; }
        drp.mesh.visible = true;
        drp.curve.getPointAt(dLife, drp.mesh.position);
        var dFade = Math.sin(Math.PI * dLife);
        var dScale = (0.55 + 0.55 * dFade) * (0.92 + 0.12 * Math.sin(t * 9 + fd));
        drp.mesh.scale.set(dScale, dScale * (1.12 + 0.55 * (0.5 - dLife)), dScale);
      }
    }
    if (fountainRings.length) {
      for (var fr = 0; fr < fountainRings.length; fr++) {
        var rg = fountainRings[fr];
        var rLife = (t * rg.speed + rg.phase) % 1;
        if (rLife < 0) rLife += 1;
        var rScale = 0.28 + rLife * 0.92;
        rg.mesh.scale.set(rScale, rScale, 1);
        rg.mat.opacity = Math.sin(Math.PI * rLife) * 0.46;
        rg.mesh.visible = rg.mat.opacity > 0.01;
      }
    }
    // 地雷爆炸特效推进 + 地雷脉冲 + 救护车警灯闪烁
    if (explosionFx.length) updateExplosions(now);
    if (mineItems.length) {
      for (var mi = 0; mi < mineItems.length; mi++) {
        var mit = mineItems[mi];
        var beat = 0.5 + Math.sin(t * 4.2 + mit.phase) * 0.5;
        mit.ringMat.emissiveIntensity = 0.35 + beat * 0.7;
        mit.ledMat.emissiveIntensity = 0.45 + Math.abs(Math.sin(t * 6 + mit.phase)) * 1.25;
        mit.group.position.y = TILE_TOP + 0.015 + Math.sin(t * 2.4 + mit.phase) * 0.018;
      }
    }
    if (ambulance && ambulance.visible) {
      for (var al = 0; al < ambulanceLights.length; al++) {
        var lt = ambulanceLights[al];
        var blink = Math.max(0, Math.sin(t * 16 + lt.phase));
        lt.mat.emissiveIntensity = 0.35 + blink * 1.8;
      }
    }
    var restY = TILE_TOP - REST_SINK;
    if (activeIdx >= 0 && tokens[activeIdx] && !tokens[activeIdx].hidden) {
      var tk = tokens[activeIdx];
      if (!tk.moving && !tk.layoutTweening && !tk.taxAnim) {
        if (tk.jailed) {
          // 关在笼中：不上下浮动，站在所在楼层高度
          if (tk.jailY != null) tk.group.position.y = tk.jailY;
          if (tk.group.rotation.y) tk.group.rotation.y = 0;
        } else {
          tk.group.position.y = restY + Math.abs(Math.sin(t * 2.6)) * 0.06;
          var activeBaseYaw = defaultYawForToken(tk);
          if (Math.abs(tk.group.rotation.y - activeBaseYaw) > 0.002) tk.group.rotation.y = activeBaseYaw;
        }
      }
      if (activeRing) {
        activeRing.visible = true;
        activeRing.position.set(tk.group.position.x, tk.group.position.y + 0.035, tk.group.position.z);
        var s = 1 + Math.sin(t * 5) * 0.1;
        activeRing.scale.set(s, s, 1);
        activeRing.rotation.z = t * 1.2;
      }
      if (activeArrow) {
        activeArrow.visible = !tk.taxAnim;
        if (!tk.taxAnim) {
          activeArrow.position.set(tk.group.position.x, tk.group.position.y + TOKEN_MODEL_H + 0.24 + Math.sin(t * 3.4) * 0.1, tk.group.position.z);
          activeArrow.rotation.y = t * 1.2;
        }
      }
    } else if (activeRing) {
      activeRing.visible = false;
      if (activeArrow) activeArrow.visible = false;
    }
    // 非当前行动玩家：按 3.8~9 秒随机阈值触发不同待机动作
    for (var ii = 0; ii < tokens.length; ii++) {
      if (ii === activeIdx) continue;
      stepIdle(tokens[ii], now);
    }

    // 点击互动：树木 / 灌木 / 建筑 / 角色 / 旗帜 / 云朵 的阻尼弹簧与布料波动
    // 使用真实帧间隔（上限 2s，内部再分子步长），低帧率设备上回弹也不会变成慢动作
    stepInteractions(Math.min(2.0, rawDt));

    if (hoverDirty) {
      hoverDirty = false;
      var ih = pickInteractAt(pointer.x, pointer.y);
      canvas.classList.toggle('can-poke', !!ih && !canvas.classList.contains('dragging'));
      if (hoverCb) {
        if (ih) {
          // 指着可互动对象时优先提示"可点击"，不弹出其后方格子的地价卡
          if (lastHoverIdx !== -1) { lastHoverIdx = -1; hoverCb(null, hoverClient.x, hoverClient.y); }
        } else {
          raycaster.setFromCamera(pointer, camera);
          var hits = raycaster.intersectObjects(pickables, false);
          var idx = -1;
          if (hits.length && hits[0].object.userData.tileIndex != null) idx = hits[0].object.userData.tileIndex;
          if (idx !== lastHoverIdx || idx >= 0) {
            lastHoverIdx = idx;
            hoverCb(idx >= 0 ? idx : null, hoverClient.x, hoverClient.y);
          }
        }
      }
    }

    renderer.render(scene, camera);
  }

  /* ============================================================
     立体骰子：独立小画布（圆角骰子 + 六面点数 + 真实翻滚落地）
     ============================================================ */
  var dice = {
    ready: false, renderer: null, scene: null, camera: null, canvas: null,
    items: [], rolling: false, activePromise: null, pendingResolve: null, lastW: 0, lastH: 0
  };
  var DIE_SLOTS = [{ x: -0.84, z: 0.10 }, { x: 0.84, z: -0.08 }];
  var DIE_HALF = 0.5, DIE_RAD = 0.15;
  var BASE_Q = null;
  var Y_AXIS = null;
  var TMP_Q1 = null, TMP_Q2 = null;

  var PIP_PATTERN = {
    1: [[0, 0]],
    2: [[-1, -1], [1, 1]],
    3: [[-1, -1], [0, 0], [1, 1]],
    4: [[-1, -1], [-1, 1], [1, -1], [1, 1]],
    5: [[-1, -1], [-1, 1], [0, 0], [1, -1], [1, 1]],
    6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]]
  };
  /* 每个点数的面：外法线 n 以及面内正交基 u / v（u × v = n）
     1 在 +Y，6 在 -Y，2 在 +Z，5 在 -Z，3 在 +X，4 在 -X（对面相加为 7） */
  var FACE_BASIS = {
    1: { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
    6: { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
    2: { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
    5: { n: [0, 0, -1], u: [1, 0, 0], v: [0, -1, 0] },
    3: { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
    4: { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] }
  };

  /* 圆角立方体：把球面顶点沿方向投影到“圆角盒”表面上（法线解析求得，平滑无接缝） */
  function roundedCubeGeometry(half, rad, segW, segH) {
    var geo = new THREE.SphereGeometry(1, segW || 30, segH || 22);
    var pos = geo.attributes.position, nor = geo.attributes.normal;
    var a = half - rad;
    for (var i = 0; i < pos.count; i++) {
      var dx = pos.getX(i), dy = pos.getY(i), dz = pos.getZ(i);
      var lo = 0, hi = half + rad + 0.001;
      for (var k = 0; k < 34; k++) {
        var s = (lo + hi) / 2;
        var qx = clamp(s * dx, -a, a), qy = clamp(s * dy, -a, a), qz = clamp(s * dz, -a, a);
        var ex = s * dx - qx, ey = s * dy - qy, ez = s * dz - qz;
        if (ex * ex + ey * ey + ez * ez > rad * rad) hi = s; else lo = s;
      }
      var ss = (lo + hi) / 2;
      var px = ss * dx, py = ss * dy, pz = ss * dz;
      var cx = clamp(px, -a, a), cy = clamp(py, -a, a), cz = clamp(pz, -a, a);
      var nx = px - cx, ny = py - cy, nz = pz - cz;
      var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      pos.setXYZ(i, px, py, pz);
      nor.setXYZ(i, nx / nl, ny / nl, nz / nl);
    }
    pos.needsUpdate = true;
    nor.needsUpdate = true;
    geo.computeBoundingSphere();
    return geo;
  }

  function makeDie() {
    var g = new THREE.Group();
    var dieMat = new THREE.MeshStandardMaterial({ color: 0xece2cf, roughness: 0.44, metalness: 0.02 });
    var body = new THREE.Mesh(roundedCubeGeometry(DIE_HALF, DIE_RAD, 30, 22), dieMat);
    body.castShadow = true;
    g.add(body);

    var pipGeo = new THREE.CircleGeometry(0.076, 18);
    var pipMat = new THREE.MeshStandardMaterial({ color: 0x2c2925, roughness: 0.46, metalness: 0 });
    var sp = 0.2;
    var zAxis = new THREE.Vector3(0, 0, 1);
    for (var val in FACE_BASIS) {
      var fb = FACE_BASIS[val];
      var n = new THREE.Vector3(fb.n[0], fb.n[1], fb.n[2]);
      var u = new THREE.Vector3(fb.u[0], fb.u[1], fb.u[2]);
      var v = new THREE.Vector3(fb.v[0], fb.v[1], fb.v[2]);
      var q = new THREE.Quaternion().setFromUnitVectors(zAxis, n);
      var pat = PIP_PATTERN[val];
      for (var k = 0; k < pat.length; k++) {
        var m = new THREE.Mesh(pipGeo, pipMat);
        m.quaternion.copy(q);
        m.position.set(
          n.x * (DIE_HALF + 0.002) + u.x * pat[k][0] * sp + v.x * pat[k][1] * sp,
          n.y * (DIE_HALF + 0.002) + u.y * pat[k][0] * sp + v.y * pat[k][1] * sp,
          n.z * (DIE_HALF + 0.002) + u.z * pat[k][0] * sp + v.z * pat[k][1] * sp
        );
        g.add(m);
      }
    }
    return g;
  }

  function initDice(canvasEl) {
    if (!THREE || !canvasEl) return false;
    if (dice.ready) return true;
    try {
      var r = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true, alpha: true });
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      r.outputEncoding = THREE.sRGBEncoding;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 1.0;
      r.shadowMap.enabled = true;
      r.shadowMap.type = THREE.PCFSoftShadowMap;
      r.setClearColor(0x000000, 0);
      r.setSize(176, 80, false);

      var sc = new THREE.Scene();
      var cam = new THREE.PerspectiveCamera(30, 176 / 80, 0.1, 60);
      var dist = 4.5, el = 21 * Math.PI / 180, ty = 0.92;
      cam.position.set(0, ty + Math.sin(el) * dist, Math.cos(el) * dist);
      cam.lookAt(0, ty, 0);

      sc.add(new THREE.HemisphereLight(0xfff8ec, 0x6a6156, 0.62));
      var key = new THREE.DirectionalLight(0xfff1dc, 1.0);
      key.position.set(-2.4, 4.8, 3.2);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      var kc = key.shadow.camera;
      kc.left = -2.6; kc.right = 2.6; kc.top = 2.6; kc.bottom = -2.6; kc.near = 1; kc.far = 16;
      kc.updateProjectionMatrix();
      key.shadow.bias = -0.0006;
      key.shadow.normalBias = 0.02;
      sc.add(key);
      var rim = new THREE.DirectionalLight(0xc9dcf2, 0.32);
      rim.position.set(3.0, 2.2, -2.4);
      sc.add(rim);

      // 只接收阴影的透明地面：投在托盘上的柔和接触阴影
      var ground = new THREE.Mesh(new THREE.PlaneGeometry(18, 12), new THREE.ShadowMaterial({ opacity: 0.3 }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = 0;
      ground.receiveShadow = true;
      sc.add(ground);

      BASE_Q = {};
      BASE_Q[1] = new THREE.Quaternion();
      BASE_Q[6] = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0));
      BASE_Q[2] = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      BASE_Q[5] = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
      BASE_Q[3] = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
      BASE_Q[4] = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2));
      Y_AXIS = new THREE.Vector3(0, 1, 0);
      TMP_Q1 = new THREE.Quaternion();
      TMP_Q2 = new THREE.Quaternion();

      dice.items = [];
      for (var k = 0; k < 2; k++) {
        var grp = makeDie();
        grp.position.set(DIE_SLOTS[k].x, DIE_HALF, DIE_SLOTS[k].z);
        sc.add(grp);
        dice.items.push({ group: grp, anim: null, value: k === 0 ? 1 : 3 });
      }

      dice.renderer = r; dice.scene = sc; dice.camera = cam; dice.canvas = canvasEl;
      dice.ready = true;
      setDiceFaces(1, 3);
      requestAnimationFrame(diceLoop);
      return true;
    } catch (err) {
      dice.ready = false;
      return false;
    }
  }

  /* 直接把骰子摆成某个点数（不播放动画） */
  function setDiceFaces(v1, v2) {
    if (!dice.ready) return;
    var vals = [v1, v2];
    for (var k = 0; k < 2; k++) {
      var it = dice.items[k];
      var q = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, Math.random() * Math.PI * 2).multiply(BASE_Q[vals[k]]);
      it.group.quaternion.copy(q);
      it.group.position.set(DIE_SLOTS[k].x, DIE_HALF, DIE_SLOTS[k].z);
      it.value = vals[k];
      it.anim = null;
    }
  }

  /* 弹跳轨迹：主抛 → 两次小弹跳 → 落稳 */
  function hopHeight(h, t) {
    if (t < 0.56) { var u = t / 0.56; return 4 * u * (1 - u) * h; }
    if (t < 0.78) { var u2 = (t - 0.56) / 0.22; return 4 * u2 * (1 - u2) * h * 0.3; }
    if (t < 0.92) { var u3 = (t - 0.78) / 0.14; return 4 * u3 * (1 - u3) * h * 0.11; }
    return 0;
  }

  function startDiceRoll(vals) {
    return new Promise(function (resolve) {
      var now = performance.now();
      for (var k = 0; k < 2; k++) {
        var it = dice.items[k];
        // 目标朝向：点数面朝上 + 随机水平朝向
        var targetQ = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, Math.random() * Math.PI * 2).multiply(BASE_Q[vals[k]]);
        var q0 = it.group.quaternion.clone();
        // delta = targetQ⁻¹ · q0 ：从当前朝向到目标朝向的旋转
        var tInv = targetQ.clone();
        if (tInv.invert) tInv.invert(); else tInv.conjugate();
        var delta = tInv.multiply(q0);
        var w = clamp(delta.w, -1, 1);
        var angle = 2 * Math.acos(w);
        var s = Math.sqrt(Math.max(0, 1 - w * w));
        var axis1;
        if (s < 1e-4) axis1 = new THREE.Vector3(1, 0, 0);
        else axis1 = new THREE.Vector3(delta.x / s, delta.y / s, delta.z / s);
        // 多转几整圈：转满 2π 的整数倍不改变最终朝向，却让骰子真正翻滚起来
        var A0 = angle + Math.PI * 2 * (2 + Math.floor(Math.random() * 2));
        var phi = Math.random() * Math.PI * 2;
        var axis2 = new THREE.Vector3(Math.cos(phi), (Math.random() - 0.5) * 0.8, Math.sin(phi)).normalize();
        var B0 = Math.PI * 2 * (1 + Math.floor(Math.random() * 2));
        it.anim = {
          t0: now + k * 45,
          dur: 1150 + k * 60 + Math.random() * 70,
          targetQ: targetQ, axis1: axis1, A0: A0, axis2: axis2, B0: B0,
          sx: it.group.position.x, sz: it.group.position.z,
          ex: DIE_SLOTS[k].x, ez: DIE_SLOTS[k].z,
          hopH: 0.6 + Math.random() * 0.1,
          arc: (k === 0 ? 1 : -1) * (0.16 + Math.random() * 0.12),
          value: vals[k]
        };
      }
      dice.rolling = true;
      dice.pendingResolve = resolve;
    });
  }

  function diceLoop(now) {
    requestAnimationFrame(diceLoop);
    if (!dice.ready) return;
    var cv = dice.canvas;
    var cw = cv.clientWidth, ch = cv.clientHeight;
    if (!cw || !ch) return;                    // HUD 隐藏时不渲染
    if (cw !== dice.lastW || ch !== dice.lastH) {
      dice.lastW = cw; dice.lastH = ch;
      dice.renderer.setSize(cw, ch, false);
      dice.camera.aspect = cw / ch;
      dice.camera.updateProjectionMatrix();
    }

    var animating = 0;
    for (var k = 0; k < dice.items.length; k++) {
      var it = dice.items[k];
      var a = it.anim;
      if (!a) continue;
      animating++;
      if (now < a.t0) continue;
      var t = (now - a.t0) / a.dur;
      if (t >= 1) {
        it.group.quaternion.copy(a.targetQ);
        it.group.position.set(a.ex, DIE_HALF, a.ez);
        it.anim = null;
        it.value = a.value;
        continue;
      }
      var e = 1 - Math.pow(1 - t, 3);          // 转速逐渐衰减
      TMP_Q1.setFromAxisAngle(a.axis1, a.A0 * (1 - e));
      TMP_Q2.setFromAxisAngle(a.axis2, a.B0 * (1 - e));
      it.group.quaternion.copy(a.targetQ).multiply(TMP_Q1).multiply(TMP_Q2);
      var eh = easeOutCubic(Math.min(1, t / 0.9));
      var t01 = Math.min(1, t * 1.12);
      it.group.position.x = a.sx + (a.ex - a.sx) * eh + Math.sin(Math.PI * t01) * a.arc * (1 - t);
      it.group.position.z = a.sz + (a.ez - a.sz) * eh;
      it.group.position.y = DIE_HALF + hopHeight(a.hopH, t);
    }
    if (dice.rolling && animating === 0) {
      dice.rolling = false;
      var res = dice.pendingResolve;
      dice.pendingResolve = null;
      if (res) res();
    }
    dice.renderer.render(dice.scene, dice.camera);
  }

  /* 掷两颗骰子：滚动动画结束后停在 v1 / v2 点数上 */
  function rollDice3D(v1, v2) {
    if (!dice.ready) return Promise.reject(new Error('dice not ready'));
    var run = function () { return startDiceRoll([v1, v2]); };
    if (dice.rolling && dice.activePromise) {
      return dice.activePromise.then(run, run);
    }
    dice.activePromise = run();
    return dice.activePromise;
  }

  /* ---------------- init ---------------- */
  function init(canvasEl, stageEl) {
    if (!THREE) throw new Error('THREE is not loaded');
    if (THREE.ColorManagement && 'legacyMode' in THREE.ColorManagement) THREE.ColorManagement.legacyMode = false;
    canvas = canvasEl;
    stage = stageEl;
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    maxAniso = (renderer.capabilities.getMaxAnisotropy && renderer.capabilities.getMaxAnisotropy()) || 1;

    scene = new THREE.Scene();

    camera = new THREE.PerspectiveCamera(CAM_FOV, 1, 1, 320);
    CAM_TARGET = new THREE.Vector3(0, 0.3, 0);
    camera.position.set(30, 16, 30);
    camera.lookAt(CAM_TARGET);

    initShared();
    buildLights();
    buildEnvironment();
    buildBoard();
    bindHover();

    window.addEventListener('resize', resize);
    if (window.ResizeObserver) {
      try { new ResizeObserver(function () { resize(); }).observe(stage); } catch (e) { /* ignore */ }
    }
    resize();
    startTime = performance.now();
    requestAnimationFrame(loop);
  }

  /* 由当前朝向反推朝上的点数（用于自检与状态读取） */
  function diceTopValue(group) {
    var best = -2, val = 0;
    for (var v in FACE_BASIS) {
      var fb = FACE_BASIS[v];
      var n = new THREE.Vector3(fb.n[0], fb.n[1], fb.n[2]).applyQuaternion(group.quaternion);
      if (n.y > best) { best = n.y; val = Number(v); }
    }
    return val;
  }
  function getDiceFaces() {
    if (!dice.ready) return null;
    return dice.items.map(function (it) { return diceTopValue(it.group); });
  }
  function getDiceValues() {
    if (!dice.ready) return null;
    return dice.items.map(function (it) { return it.value; });
  }

  /* ============================================================
     创建角色界面：专属小人 3D 实时预览（独立小画布，可拖动 360° 查看）
     ============================================================ */
  var mp = null;
  function _disposeModel(root) {
    if (!root) return;
    root.traverse(function (o) {
      if (o.isMesh) {
        // 共享几何 / 固定部件材质常驻复用，只释放每个角色独有的身体材质
        if (o.geometry && o.geometry.dispose && !(o.geometry.userData && o.geometry.userData.shared)) o.geometry.dispose();
        if (o.material && o.material.dispose && !(o.material.userData && o.material.userData.shared)) o.material.dispose();
      }
    });
  }
  function disposeMascotPreview() {
    if (!mp) return;
    var old = mp;
    mp = null;
    try { window.cancelAnimationFrame(old.raf); } catch (e) {}
    try { _disposeModel(old.pivot); } catch (e) {}
    try {
      old.renderer.dispose();
      if (old.renderer.forceContextLoss) old.renderer.forceContextLoss();
    } catch (e) {}
    try { if (old.canvas && old.canvas.parentNode) old.canvas.parentNode.removeChild(old.canvas); } catch (e) {}
    try { if (typeof old.cleanup === 'function') old.cleanup(); } catch (e) {}
  }
  function _setMascotPreviewColor(colorDef) {
    if (!mp || mp.colorId === colorDef.id) return;
    mp.colorId = colorDef.id;
    while (mp.pivot.children.length) {
      var old = mp.pivot.children[0];
      mp.pivot.remove(old);
      _disposeModel(old);
    }
    mp.model = makeToken(colorDef);
    mp.pivot.add(mp.model);
  }
  function initMascotPreview(canvasEl, colorDef) {
    if (!THREE || !canvasEl) return false;
    try {
      if (mp && mp.canvas === canvasEl) {
        _setMascotPreviewColor(colorDef);
        return true;
      }
      disposeMascotPreview();
      var r = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true, alpha: true });
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      r.outputEncoding = THREE.sRGBEncoding;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 0.98;
      r.shadowMap.enabled = true;
      r.shadowMap.type = THREE.PCFSoftShadowMap;
      r.setClearColor(0x000000, 0);
      var sc = new THREE.Scene();
      sc.add(new THREE.HemisphereLight(0xfff8ec, 0x9a8f7c, 0.72));
      var key = new THREE.DirectionalLight(0xfff1dc, 1.18);
      key.position.set(-1.7, 2.7, 2.1);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.left = -1.1; key.shadow.camera.right = 1.1;
      key.shadow.camera.top = 1.25; key.shadow.camera.bottom = -1.0;
      key.shadow.camera.near = 0.4; key.shadow.camera.far = 9;
      key.shadow.bias = -0.0007; key.shadow.normalBias = 0.012;
      sc.add(key); sc.add(key.target);
      var fill = new THREE.DirectionalLight(0xc9dcf2, 0.36); fill.position.set(2.2, 1.3, -1.4); sc.add(fill);
      var rimL = new THREE.DirectionalLight(0xffe4c2, 0.24); rimL.position.set(0.8, 1.5, 2.6); sc.add(rimL);
      var ground = new THREE.Mesh(new THREE.PlaneGeometry(5, 5), new THREE.ShadowMaterial({ opacity: 0.17, color: 0x3b2f1e }));
      ground.rotation.x = -Math.PI / 2; ground.position.y = 0.002; ground.receiveShadow = true; sc.add(ground);
      var cam = new THREE.PerspectiveCamera(22, 1, 0.1, 30);
      var az = 34 * Math.PI / 180, el = 13 * Math.PI / 180, dist = 2.78;
      var tgt = new THREE.Vector3(0, 0.42, 0);
      cam.position.set(
        tgt.x + Math.sin(az) * Math.cos(el) * dist,
        tgt.y + Math.sin(el) * dist,
        tgt.z + Math.cos(az) * Math.cos(el) * dist
      );
      cam.lookAt(tgt);
      var pivot = new THREE.Group();
      sc.add(pivot);
      mp = {
        canvas: canvasEl, renderer: r, scene: sc, camera: cam, pivot: pivot,
        model: null, colorId: null, raf: 0, yaw: -0.32, targetYaw: -0.32,
        dragging: false, lastX: 0, lastInteract: 0, lastW: 0, lastH: 0, t0: performance.now()
      };
      _setMascotPreviewColor(colorDef);

      // 指针拖拽旋转（松手静置后缓慢回摆到面向镜头的角度）
      var onDown = function (ev) {
        if (!mp) return;
        var p = clientToLayout(ev.clientX, ev.clientY);
        mp.dragging = true; mp.lastX = p.x; mp.lastInteract = performance.now();
        canvasEl.style.cursor = 'grabbing';
        try { canvasEl.setPointerCapture(ev.pointerId); } catch (e) {}
      };
      var onMove = function (ev) {
        if (!mp || !mp.dragging) return;
        var p = clientToLayout(ev.clientX, ev.clientY);
        var dx = p.x - mp.lastX; mp.lastX = p.x;
        mp.targetYaw += dx * 0.011;
        mp.lastInteract = performance.now();
      };
      var onUp = function (ev) {
        if (!mp) return;
        mp.dragging = false; mp.lastInteract = performance.now();
        canvasEl.style.cursor = 'grab';
        try { if (ev && ev.pointerId != null && canvasEl.releasePointerCapture) canvasEl.releasePointerCapture(ev.pointerId); } catch (e) {}
      };
      canvasEl.addEventListener('pointerdown', onDown);
      canvasEl.addEventListener('pointermove', onMove);
      canvasEl.addEventListener('pointerup', onUp);
      canvasEl.addEventListener('pointercancel', onUp);
      canvasEl.style.cursor = 'grab';
      mp.cleanup = function () {
        canvasEl.removeEventListener('pointerdown', onDown);
        canvasEl.removeEventListener('pointermove', onMove);
        canvasEl.removeEventListener('pointerup', onUp);
        canvasEl.removeEventListener('pointercancel', onUp);
      };

      var frame = function (now) {
        if (!mp) return;
        mp.raf = window.requestAnimationFrame(frame);
        if (!mp.canvas.isConnected || !mp.canvas.getClientRects().length) return; // 隐藏时暂停渲染
        var w = mp.canvas.clientWidth || 220, h = mp.canvas.clientHeight || 220;
        if (w !== mp.lastW || h !== mp.lastH) {
          mp.lastW = w; mp.lastH = h;
          mp.renderer.setSize(w, h, false);
          mp.camera.aspect = w / h; mp.camera.updateProjectionMatrix();
        }
        var t = (now - mp.t0) / 1000;
        if (!mp.dragging && now - mp.lastInteract > 2400) {
          var sway = Math.sin(t * 0.75) * 0.55;
          mp.targetYaw += (sway - mp.targetYaw) * 0.03;
        }
        mp.yaw += (mp.targetYaw - mp.yaw) * 0.12;
        mp.pivot.rotation.y = 0.22 + mp.yaw;
        mp.pivot.position.y = 0.03 + Math.sin(t * 1.7) * 0.016;
        mp.renderer.render(mp.scene, mp.camera);
      };
      mp.raf = window.requestAnimationFrame(frame);
      return true;
    } catch (e) {
      try { disposeMascotPreview(); } catch (e2) {}
      return false;
    }
  }

  return {
    init: init,
    initMascotPreview: initMascotPreview,
    disposeMascotPreview: disposeMascotPreview,
    resize: resize,
    refreshAll: refreshAll,
    updateTile: updateTile,
    buildTokens: buildTokens,
    layoutTokens: layoutTokens,
    placeTokensInstant: placeTokensInstant,
    animateTokenPath: animateTokenPath,
    setActive: setActive,
    setTokenVisible: setTokenVisible,
    setMine: setMine,
    syncMines: syncMines,
    explodeMine: explodeMine,
    getExplosionDebug: function () {
      return { active: explosionFx.length, last: explosionRec ? JSON.parse(JSON.stringify(explosionRec)) : null };
    },
    getAmbulanceDebug: function () {
      var rr = ambulanceState.routeRec || null;
      return {
        active: !!ambulanceState.active,
        visible: !!(ambulance && ambulance.visible),
        x: ambulance ? +ambulance.position.x.toFixed(3) : 0,
        y: ambulance ? +ambulance.position.y.toFixed(3) : 0,
        z: ambulance ? +ambulance.position.z.toFixed(3) : 0,
        baseY: +AMB_BASE_Y.toFixed(3), hop: AMB_HOP, tileTop: TILE_TOP,
        wheelBottomLocal: 0,
        outDur: rr ? rr.outDur : 1.45, pickupDur: rr ? rr.pickupDur : 0.26, backDur: rr ? rr.backDur : 1.75,
        totalDur: rr ? rr.totalDur : 3.46,
        route: rr ? rr.route : 'idle', routeRec: rr
      };
    },
    getFacingDebug: function () {
      return tokens.map(function (tk, i) {
        return {
          idx: i, tile: tk.tile, jailed: !!tk.jailed, idleType: tk.idleType || null,
          yaw: tk.group ? +tk.group.rotation.y.toFixed(4) : 0,
          defaultYaw: tk.tile != null ? +nextStepYaw(tk.tile).toFixed(4) : 0
        };
      });
    },
    getTokenTileYaw: function (tileIdx) { return +nextStepYaw(tileIdx).toFixed(4); },
    getCameraDebug: function () {
      return {
        az: +viewAz.toFixed(5), azDeg: +(viewAz * 180 / Math.PI).toFixed(2),
        elev: +viewElev.toFixed(5), elevDeg: +(viewElev * 180 / Math.PI).toFixed(2),
        targetAzDeg: +(targetAz * 180 / Math.PI).toFixed(2), targetElevDeg: +(targetElev * 180 / Math.PI).toFixed(2),
        baseAzDeg: +(CAM_AZ * 180 / Math.PI).toFixed(2), baseElevDeg: +(CAM_ELEV * 180 / Math.PI).toFixed(2),
        elevMinDeg: +(CAM_ELEV_MIN * 180 / Math.PI).toFixed(1), elevMaxDeg: +(CAM_ELEV_MAX * 180 / Math.PI).toFixed(1),
        faceY: +CAM_FACE_Y.toFixed(5),
        rotating: !!(canvas && canvas.classList.contains('rotating')),
        zoom: +viewZoom.toFixed(3), pan: { r: +viewPan.r.toFixed(3), f: +viewPan.f.toFixed(3) },
        fitSafe: { left: +(fitSafe.left || 0).toFixed(1), top: +(fitSafe.top || 0).toFixed(1), right: +(fitSafe.right || 0).toFixed(1), bottom: +(fitSafe.bottom || 0).toFixed(1) },
        boardPx: (function () {
          if (!camera || !FIT_CORNERS || !fitW || !fitH) return null;
          var mx = 1e9, mX = -1e9, my = 1e9, mY = -1e9;
          for (var bi = 0; bi < FIT_CORNERS.length; bi++) {
            FIT_V.copy(FIT_CORNERS[bi]).project(camera);
            var px = (FIT_V.x * 0.5 + 0.5) * fitW, py = (1 - (FIT_V.y * 0.5 + 0.5)) * fitH;
            if (px < mx) mx = px; if (px > mX) mX = px;
            if (py < my) my = py; if (py > mY) mY = py;
          }
          return { left: +mx.toFixed(1), top: +my.toFixed(1), right: +mX.toFixed(1), bottom: +mY.toFixed(1) };
        })()
      };
    },
    animateAmbulance: animateAmbulance,
    playTaxStamp: playTaxStamp,
    prewarmTaxStamp: function () {
      if (!taxStampAsset) taxStampAsset = _buildTaxStampAsset();
      // 预编译材质着色器，避免提示关闭后首次显示税章时卡顿
      try { if (renderer && scene && camera && renderer.compile) renderer.compile(scene, camera); } catch (e) { /* ignore */ }
    },
    releaseTaxStamp: releaseTaxStamp,
    getTaxStampDebug: function () {
      var act = taxStampFx;
      var asset = taxStampAsset;
      return {
        active: !!act,
        frozen: !!(act && act.frozen),
        phase: act ? act.phase : (taxStampLast ? 'done' : 'idle'),
        idx: act ? act.idx : (taxStampLast ? taxStampLast.idx : -1),
        stampVisible: !!(asset && asset.root.visible),
        stampY: asset ? +asset.tilt.position.y.toFixed(3) : 0,
        stampScale: asset ? +asset.tilt.scale.x.toFixed(3) : 0,
        stampYaw: asset ? +asset.root.rotation.y.toFixed(4) : 0,
        haloOpacity: asset ? +asset.halo.material.opacity.toFixed(3) : 0,
        imprintVisible: !!(asset && asset.imprint.visible),
        imprintOpacity: asset ? +asset.imprint.material.opacity.toFixed(3) : 0,
        tokens: tokens.map(function (tk, i) {
          var mm = tk.group && tk.group.userData.mascot ? tk.group.userData.mascot.model : null;
          return {
            idx: i, taxAnim: !!tk.taxAnim, moving: !!tk.moving, hidden: !!tk.hidden,
            scaleX: mm ? +mm.scale.x.toFixed(4) : 0,
            scaleY: mm ? +mm.scale.y.toFixed(4) : 0,
            scaleZ: mm ? +mm.scale.z.toFixed(4) : 0,
            groupY: tk.group ? +tk.group.position.y.toFixed(4) : 0,
            idleType: tk.idleType || null
          };
        }),
        last: taxStampLast ? JSON.parse(JSON.stringify(taxStampLast)) : null
      };
    },
    getMoveDebug: function () { return JSON.parse(JSON.stringify(lastMoveRec)); },
    _setMotionScale: function (s) { motionTimeScale = Math.max(1, Math.min(12, Number(s) || 1)); return motionTimeScale; },
    getTokenAnchor: getTokenAnchor,
    getMineDebug: function () { return mineItems.map(function (m) { return { tile: m.tile, owner: m.owner, x: m.group.position.x, z: m.group.position.z }; }); },
    onTileHover: function (cb) { hoverCb = cb; },
    initDice: initDice,
    rollDice3D: rollDice3D,
    diceReady: function () { return dice.ready; },
    setDiceFaces: setDiceFaces,
    getDiceFaces: getDiceFaces,
    getDiceValues: getDiceValues,
    zoomBy: zoomBy,
    setZoom: setZoom,
    resetZoom: resetZoom,
    getZoom: getZoom,
    panByScreen: panByScreen,
    setPan: setPan,
    getPan: getPan,
    focusToken: focusToken,
    TILE_TOP: TILE_TOP,
    getIdleDebug: function () {
      return tokens.map(function (t, i) {
        return {
          idx: i, active: i === activeIdx, hidden: !!t.hidden, moving: !!t.moving,
          jailed: !!t.jailed, jailFloor: t.jailFloor == null ? -1 : t.jailFloor,
          idleType: t.idleType || null, idleStart: t.idleStart || 0,
          idleNext: t.idleNext || 0, idleLast: t.idleLast || null
        };
      });
    },
    getCloudDebug: function () {
      var rect = canvas ? layoutRectOf(canvas) : { left: 0, top: 0, width: 1, height: 1 };
      return cloudItems.map(function (c) {
        var v = new THREE.Vector3();
        c.group.getWorldPosition(v);
        v.project(camera);
        return {
          x: +c.group.position.x.toFixed(3), y: +c.group.position.y.toFixed(3), z: +c.group.position.z.toFixed(3),
          scale: +c.group.scale.x.toFixed(3),
          angle: +(c.angle || 0).toFixed(4), r: c.r, speed: c.speed,
          sx: Math.round(rect.left + (v.x * 0.5 + 0.5) * rect.width),
          sy: Math.round(rect.top + (-v.y * 0.5 + 0.5) * rect.height)
        };
      });
    },
    getFountainDebug: function () {
      return {
        jetScaleY: fountainJet ? +fountainJet.scale.y.toFixed(3) : 0,
        jetY: fountainJet ? +fountainJet.position.y.toFixed(3) : 0,
        crownY: fountainCrown ? +fountainCrown.position.y.toFixed(3) : 0,
        dropCount: fountainDrops.length,
        ringCount: fountainRings.length,
        drops: fountainDrops.slice(0, 4).map(function (d) {
          return { x: +d.mesh.position.x.toFixed(3), y: +d.mesh.position.y.toFixed(3), z: +d.mesh.position.z.toFixed(3), visible: !!d.mesh.visible };
        }),
        ringOpacity: fountainRings.map(function (r) { return +r.mat.opacity.toFixed(3); })
      };
    },
    getJailDebug: function () {
      var rect = canvas ? layoutRectOf(canvas) : { left: 0, top: 0, width: 1, height: 1 };
      var v = new THREE.Vector3();
      function screenOf(obj, dy) {
        obj.getWorldPosition(v);
        v.y += dy;
        v.project(camera);
        return {
          sx: Math.round(rect.left + (v.x * 0.5 + 0.5) * rect.width),
          sy: Math.round(rect.top + (-v.y * 0.5 + 0.5) * rect.height)
        };
      }
      return {
        tile: jailTileIndex,
        built: !!jailRoot,
        layers: jailFloors.length,
        occupants: jailOrder.slice(),
        cage: jailRoot ? {
          x: +jailRoot.position.x.toFixed(3), y: +jailRoot.position.y.toFixed(3), z: +jailRoot.position.z.toFixed(3),
          w: JAIL_CAGE_W, d: JAIL_CAGE_D, h: JAIL_CAGE_H, base: JAIL_CAGE_BASE
        } : null,
        floors: jailFloors.map(function (g, i) {
          var p = screenOf(g, JAIL_CAGE_H * 0.5);
          return { floor: i, y: +g.position.y.toFixed(3), sx: p.sx, sy: p.sy, children: g.children.length };
        }),
        tokens: tokens.map(function (tk, i) {
          return {
            idx: i, jailed: !!tk.jailed, floor: tk.jailFloor == null ? -1 : tk.jailFloor,
            x: +tk.group.position.x.toFixed(3), y: +tk.group.position.y.toFixed(3), z: +tk.group.position.z.toFixed(3),
            visible: !tk.hidden
          };
        })
      };
    },
    getInteractDebug: function () {
      var v = new THREE.Vector3();
      var rect = canvas ? layoutRectOf(canvas) : { left: 0, top: 0, width: 1, height: 1 };
      return interactTargets.map(function (t) {
        t.root.getWorldPosition(v);
        v.y += t.clickHeight;
        v.project(camera);
        var fdisp = 0;
        if (t.flagInfo) {
          var fa = t.flagInfo.geo.attributes.position.array, fb = t.flagInfo.basePos;
          for (var fi = 0; fi < fa.length; fi += 3) {
            var d = Math.abs(fa[fi + 2] - fb[fi + 2]);
            if (d > fdisp) fdisp = d;
          }
        }
        return {
          id: t.id, kind: t.kind, active: t.active, comp: +t.comp.toFixed(4),
          swayX: +t.swayX.toFixed(4), swayZ: +t.swayZ.toFixed(4), bounce: +t.bounce.toFixed(4),
          waveT: +t.waveT.toFixed(3), flagDisp: +fdisp.toFixed(4), peakComp: +t.peakComp.toFixed(4), peakSway: +t.peakSway.toFixed(4),
          peakBounce: +t.peakBounce.toFixed(4), peakFlagDisp: +t.peakFlagDisp.toFixed(4), scaleX: +t.node.scale.x.toFixed(4), scaleY: +t.node.scale.y.toFixed(4),
          sx: Math.round(rect.left + (v.x * 0.5 + 0.5) * rect.width),
          sy: Math.round(rect.top + (-v.y * 0.5 + 0.5) * rect.height)
        };
      });
    },
    _forceInteractPoke: function (id) {
      var t = null;
      for (var i = 0; i < interactTargets.length; i++) if (interactTargets[i].id === id) t = interactTargets[i];
      if (!t) return false;
      var p = new THREE.Vector3();
      t.root.getWorldPosition(p);
      p.y += t.clickHeight;
      return pokeTarget(t, p);
    },
    _pickAtClient: function (cx, cy) {
      var h = pickInteractAtClient(cx, cy);
      return h ? { id: h.target.id, kind: h.target.kind } : null;
    },
    _forceIdle: function (idx, type) {
      var t = tokens[idx];
      if (!t || t.moving || t.hidden) return false;
      t.idleType = type; t.idleLast = type; t.idleStart = performance.now(); t.idleDur = 1300;
      return true;
    },
    getTokenModelDebug: function () {
      var box = new THREE.Box3(), size = new THREE.Vector3();
      return tokens.map(function (tk, i) {
        var meshes = 0, parts = [];
        tk.group.traverse(function (o) {
          if (o.isMesh) { meshes++; if (o.name) parts.push(o.name); }
        });
        box.setFromObject(tk.group);
        box.getSize(size);
        var m = tk.group.userData.mascot;
        var bodyMesh = tk.group.getObjectByName('Body');
        return {
          idx: i, meshes: meshes,
          bodyHex: bodyMesh && bodyMesh.material ? '#' + bodyMesh.material.color.getHexString() : null,
          size: { x: +size.x.toFixed(3), y: +size.y.toFixed(3), z: +size.z.toFixed(3) },
          minY: +box.min.y.toFixed(3), maxY: +box.max.y.toFixed(3),
          baseY: +tk.group.position.y.toFixed(3),
          hasMascot: !!(m && m.model && m.hat && m.leaf),
          jaw: tk.jailed ? tk.jailFloor : -1,
          parts: parts
        };
      });
    }
  };
})();