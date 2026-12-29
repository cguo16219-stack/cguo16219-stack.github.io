/* ============================================================
   骰号玩家：小镇大富翁 · v25 3D 山谷小镇登录场景
   - 基于项目内置 Three.js r147（无需 CDN）
   - 中央石板路持续向前延伸；左右两侧是隆起的山坡，坡上错落很多样式各异的房子
   - 屏幕空间移轴景深（焦点带清晰、上下渐虚）+ 暖阳晨光小镇
   - 瓦片对象池循环复用，兼容手机横屏 / 竖屏整页旋转
   ============================================================ */
(function () {
  'use strict';

  var TOWN = null;
  var started = false;
  var loaderDoneTimer = null;

  function hideLoaderNow() {
    var loader = document.getElementById('login-loader');
    if (!loader || loader.classList.contains('is-hidden')) return;
    loader.classList.add('is-hidden');
    loader.setAttribute('aria-hidden', 'true');
    // 淡出结束后彻底移出合成层，避免残留的加载层覆盖在实时 WebGL 画布上
    clearTimeout(loaderDoneTimer);
    loaderDoneTimer = setTimeout(function () {
      loader.classList.add('is-done');
    }, 760);
  }

  function showLoaderError(err) {
    var loader = document.getElementById('login-loader');
    var box = document.getElementById('login-loader-error');
    if (box) {
      var msg = String(err && err.message ? err.message : err || '');
      box.innerHTML = '<strong>小镇的风景暂时没有加载出来</strong>' +
        (msg && !/webgl|context/i.test(msg) ? ('<br>' + msg) : '') +
        '<br>请刷新页面重试；如果仍然无法显示，请在浏览器设置中开启硬件加速后重新打开。';
    }
    if (loader) {
      clearTimeout(loaderDoneTimer);
      loader.classList.remove('is-done');
      loader.classList.remove('is-hidden');
      loader.classList.remove('is-error');
      loader.classList.add('is-error');
      loader.removeAttribute('aria-hidden');
    }
    // 即使 3D 失败也保留原首页按钮可用，短暂展示提示后淡出加载层
    setTimeout(hideLoaderNow, 2400);
  }

  function start() {
    if (started) return;
    if (!window.THREE) {
      showLoaderError(new Error('Three.js 未加载'));
      return;
    }
    started = true;
    try {
      TOWN = initTown(window.THREE);
      window.__LOGIN_TOWN__ = TOWN;
    } catch (err) {
      console.error('[小镇登录场景] 初始化失败：', err);
      started = false;
      showLoaderError(err);
    }
    // 无论动画帧是否顺利，5 秒后都把加载层淡出，避免遮挡首页按钮
    setTimeout(hideLoaderNow, 5000);
  }

  function resize() {
    if (TOWN && TOWN.resize) TOWN.resize();
  }

  function spinDie() {
    if (TOWN && TOWN.spinDie) return TOWN.spinDie();
    return null;
  }

  window.LoginTown = {
    start: start,
    resize: resize,
    spinDie: spinDie,
    getState: function () { return TOWN && TOWN.getState ? TOWN.getState() : null; }
  };

  /* ============================================================
     主体：构建 3D 山谷小镇
     ============================================================ */
  function initTown(THREE) {
    var params = new URLSearchParams(window.location.search);
    var debugMode = params.get('debug') === '1';
    var adaptiveEnabled = params.get('adaptive') !== '0';
    var spinEnabled = params.get('nospin') !== '1';

    if (THREE.ColorManagement && 'legacyMode' in THREE.ColorManagement) {
      THREE.ColorManagement.legacyMode = false;
    }

    var CONFIG = Object.freeze({
      L: 9.4,
      chunkCount: 18,
      chunkStartZ: -6.0,
      recycleMargin: 7.0,
      cameraSpeed: 3.15,
      cameraFov: 46,
      cameraHeight: 5.35,
      lookAhead: 24,
      lookHeight: 1.9,
      fogDensity: 0.0084,
      /* v27：与游戏内 --sky #d3e0e2 / 远景 #b7ccd3 对齐的清透天空色 */
      fogColor: 0xd2e0e3,
      rebaseAt: 600,
      seed: 20261229,
      maxDpr: 1.4,
      cloudCount: 9,
      flowerCount: 12
    });

    var L = CONFIG.L;
    var FOG_HEX = CONFIG.fogColor;
    var ROAD_HALF = 2.48;
    var CURB_WIDTH = 0.22;
    var CURB_CENTER = ROAD_HALF + CURB_WIDTH / 2;
    var SIDEWALK_INNER = ROAD_HALF + CURB_WIDTH;
    var SIDEWALK_WIDTH = 0.96;
    var SIDEWALK_OUTER = SIDEWALK_INNER + SIDEWALK_WIDTH;
    var SIDEWALK_CENTER = SIDEWALK_INNER + SIDEWALK_WIDTH / 2;
    var GRASS_TOP = -0.04;

    var rootEl = document.getElementById('login-scene');
    var canvas = document.getElementById('login-town-canvas');
    var loader = document.getElementById('login-loader');
    var debugHud = document.getElementById('login-debug-hud');
    var sparkleCanvas = document.getElementById('login-sparkle-canvas');

    /* ============================================================
       渲染器 + 移轴景深后处理
       ============================================================ */
    var renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false
    });
    renderer.setClearColor(FOG_HEX, 1);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // v27：阴影贴图每两帧更新一次（相机缓慢前移，肉眼无差别），渲染开销减半
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;

    var scene = new THREE.Scene();
    scene.background = new THREE.Color(FOG_HEX);
    scene.fog = new THREE.FogExp2(FOG_HEX, CONFIG.fogDensity);

    var camera = new THREE.PerspectiveCamera(CONFIG.cameraFov, 16 / 9, 0.1, 520);
    camera.position.set(0, CONFIG.cameraHeight, 0);
    var fixedPitch = Math.atan((CONFIG.cameraHeight - CONFIG.lookHeight) / CONFIG.lookAhead);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(-fixedPitch, Math.PI, 0);

    // 移轴景深：场景先渲染进离屏纹理，再用全屏后处理按屏幕纵向焦点带做散景模糊
    var renderTarget = new THREE.WebGLRenderTarget(4, 4, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
      stencilBuffer: false
    });
    var postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    var postScene = new THREE.Scene();
    var postMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: renderTarget.texture },
        uFocus: { value: 0.53 },
        uBand: { value: 0.105 },
        uSpan: { value: 0.32 },
        uMaxBlur: { value: 0.0115 },
        uAspect: { value: 16 / 9 }
      },
      vertexShader: [
        'varying vec2 vUv;',
        'void main() {',
        '  vUv = uv;',
        '  gl_Position = vec4(position.xy, 0.0, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform sampler2D tDiffuse;',
        'uniform float uFocus;',
        'uniform float uBand;',
        'uniform float uSpan;',
        'uniform float uMaxBlur;',
        'uniform float uAspect;',
        'varying vec2 vUv;',
        'vec3 linearToSRGB(vec3 c) {',
        '  c = clamp(c, 0.0, 1.0);',
        '  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));',
        '}',
        'void main() {',
        '  vec2 uv = vUv;',
        '  float d = abs(uv.y - uFocus);',
        '  float k = smoothstep(uBand, uBand + uSpan, d);',
        '  // 移轴镜头：近景底部最虚，顶部天空轻微虚化，中间横向焦点带保持清晰',
        '  float bottomBias = mix(1.0, 0.4, smoothstep(0.0, uFocus + 0.16, uv.y));',
        '  float radius = k * k * uMaxBlur * bottomBias;',
        '  vec3 col = texture2D(tDiffuse, uv).rgb;',
        '  if (radius > 0.00018) {',
        '    vec3 acc = col;',
        '    float wsum = 1.0;',
        '    const int TAPS = 10;',
        '    for (int i = 0; i < TAPS; i++) {',
        '      float fi = float(i);',
        '      float ang = fi * 2.39996323 + 0.37;',
        '      float rr = sqrt((fi + 0.5) / float(TAPS));',
        '      vec2 off = vec2(cos(ang), sin(ang)) * rr * radius;',
        '      off.x *= uAspect;',
        '      vec2 suv = clamp(uv + off, vec2(0.001), vec2(0.999));',
        '      float w = 1.0 - 0.34 * rr;',
        '      acc += texture2D(tDiffuse, suv).rgb * w;',
        '      wsum += w;',
        '    }',
        '    col = acc / wsum;',
        '  }',
        '  // 与游戏内柔和青蓝/奶油/暖木色系统一：降低暖黄与饱和度，偏清爽手绘质感',
        '  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));',
        '  col = mix(vec3(luma), col, 1.075);',
        '  col *= vec3(0.992, 1.004, 1.012);',
        '  vec3 outc = linearToSRGB(col);',
        '  outc = (outc - 0.5) * 1.035 + 0.5;',
        '  vec2 q = uv - 0.5;',
        '  outc *= 1.0 - dot(q, q) * 0.125;',
        '  gl_FragColor = vec4(clamp(outc, 0.0, 1.0), 1.0);',
        '}'
      ].join('\n'),
      depthTest: false,
      depthWrite: false,
      toneMapped: false
    });
    var postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMaterial);
    postQuad.frustumCulled = false;
    postScene.add(postQuad);

    /* ============================================================
       工具函数
       ============================================================ */
    function mulberry32(seed) {
      var a = seed >>> 0;
      return function () {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        var t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    var rng = mulberry32(CONFIG.seed);
    function rr(a, b) { return a + (b - a) * rng(); }
    function ri(a, b) { return Math.floor(a + (b - a + 1) * rng()); }
    function rpick(list) { return list[Math.floor(rng() * list.length)]; }
    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    function smoothstep(a, b, x) {
      var t = clamp((x - a) / (b - a), 0, 1);
      return t * t * (3 - 2 * t);
    }

    // 两侧山坡地形高度：离道路约 3.9m 处开始平缓抬升，向两侧持续隆起（近坡平缓、远处成丘）
    function hillHeight(x) {
      var ax = Math.abs(x);
      if (ax <= 3.9) return -0.06;
      var t = clamp((ax - 3.9) / 26.0, 0, 1);
      var s = t * t * (3 - 2 * t);
      var h = 7.2 * Math.pow(s, 1.15);
      h += 0.8 * smoothstep(0.55, 1.0, t);
      return h;
    }

    function roundedRectPath(ctx, x, y, w, h, r) {
      var rad = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rad, y);
      ctx.lineTo(x + w - rad, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
      ctx.lineTo(x + w, y + h - rad);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
      ctx.lineTo(x + rad, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.closePath();
    }
    function roundedRectShape(shape, x, y, w, h, r) {
      var rad = Math.min(r, w / 2, h / 2);
      shape.moveTo(x + rad, y);
      shape.lineTo(x + w - rad, y);
      shape.quadraticCurveTo(x + w, y, x + w, y + rad);
      shape.lineTo(x + w, y + h - rad);
      shape.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
      shape.lineTo(x + rad, y + h);
      shape.quadraticCurveTo(x, y + h, x, y + h - rad);
      shape.lineTo(x, y + rad);
      shape.quadraticCurveTo(x, y, x + rad, y);
      shape.closePath();
    }

    /* ============================================================
       程序化贴图
       ============================================================ */
    var maxAniso = Math.min(8, (renderer.capabilities.getMaxAnisotropy && renderer.capabilities.getMaxAnisotropy()) || 1);
    function canvasTexture(width, height, draw, options) {
      options = options || {};
      var c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      var ctx = c.getContext('2d');
      draw(ctx, width, height);
      var tex = new THREE.CanvasTexture(c);
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = maxAniso;
      tex.wrapS = options.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      tex.wrapT = options.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      return tex;
    }

    function drawMottledStone(ctx, x, y, w, h, r, palette, rand) {
      ctx.save();
      roundedRectPath(ctx, x, y, w, h, r);
      ctx.clip();
      var grad = ctx.createLinearGradient(x, y, x + w * 0.48, y + h);
      grad.addColorStop(0, palette[0]);
      grad.addColorStop(0.52, palette[1]);
      grad.addColorStop(1, palette[2]);
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);
      for (var k = 0; k < 6; k++) {
        var cx = x + rand() * w;
        var cy = y + rand() * h;
        var rad = 24 + rand() * Math.min(w, h) * 0.6;
        var rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        var light = rand() > 0.44;
        rg.addColorStop(0, light ? 'rgba(255,248,232,0.17)' : 'rgba(132,95,52,0.075)');
        rg.addColorStop(0.6, light ? 'rgba(255,248,232,0.07)' : 'rgba(132,95,52,0.03)');
        rg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = rg;
        ctx.fillRect(x, y, w, h);
      }
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(255,250,236,0.32)';
      roundedRectPath(ctx, x + 2.5, y + 2.5, w - 5, h - 5, Math.max(4, r - 2.5));
      ctx.stroke();
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(117,83,45,0.10)';
      ctx.beginPath();
      ctx.moveTo(x + r * 0.6, y + h - 2.5);
      ctx.lineTo(x + w - r * 0.6, y + h - 2.5);
      ctx.stroke();
      ctx.restore();
    }

    function makeRoadTexture(seed, warmShift) {
      return canvasTexture(1024, 1024, function (ctx, S) {
        var rand = mulberry32(seed);
        ctx.fillStyle = '#b29b79';
        ctx.fillRect(0, 0, S, S);
        var palettes = warmShift
          ? [
              ['#eddcbf', '#e4d0ae', '#d7bd97'],
              ['#e9d6b8', '#dfc8a4', '#d0b48d'],
              ['#efe0c6', '#e6d4b4', '#d9c19d'],
              ['#e7d4b6', '#dcc6a2', '#ccb089']
            ]
          : [
              ['#ebd9bd', '#e2cdac', '#d4ba96'],
              ['#e7d3b5', '#dcc7a5', '#cfb48f'],
              ['#edddc4', '#e4d2b4', '#d7c09d'],
              ['#e5d2b5', '#d9c3a0', '#cbb08b']
            ];
        var rows = 6;
        var rowH = S / rows;
        for (var row = 0; row < rows; row++) {
          var y = row * rowH;
          var cols = row % 2 === 0 ? 4 : 5;
          var weights = [];
          var sum = 0;
          for (var c = 0; c < cols; c++) {
            var ww = 0.84 + rand() * 0.34;
            weights.push(ww);
            sum += ww;
          }
          var x = 0;
          for (var col = 0; col < cols; col++) {
            var w = col === cols - 1 ? S - x : (weights[col] / sum) * S;
            var pad = 3.4;
            drawMottledStone(ctx, x + pad, y + pad, w - pad * 2, rowH - pad * 2,
              12 + rand() * 13, palettes[Math.floor(rand() * palettes.length)], rand);
            x += w;
          }
        }
        var wash = ctx.createLinearGradient(0, 0, S, S);
        wash.addColorStop(0, 'rgba(255,242,214,0.08)');
        wash.addColorStop(0.5, 'rgba(255,242,214,0.0)');
        wash.addColorStop(1, 'rgba(96,66,34,0.10)');
        ctx.fillStyle = wash;
        ctx.fillRect(0, 0, S, S);
      });
    }

    function makeSidewalkTexture() {
      return canvasTexture(256, 1024, function (ctx, W, H) {
        var rand = mulberry32(4477);
        ctx.fillStyle = '#b7a17f';
        ctx.fillRect(0, 0, W, H);
        var palettes = [
          ['#ecdcc2', '#e1ceaf', '#d2ba98'],
          ['#e9d7bb', '#dec9a8', '#cfb590'],
          ['#efe1c9', '#e4d2b5', '#d7c09e']
        ];
        var rows = 4;
        var rowH = H / rows;
        for (var row = 0; row < rows; row++) {
          drawMottledStone(ctx, 4, row * rowH + 4, W - 8, rowH - 8, 15,
            palettes[Math.floor(rand() * palettes.length)], rand);
        }
      });
    }

    function paintWrappedBlob(ctx, S, x, y, rx, ry, rgb, alpha) {
      for (var ox = -S; ox <= S; ox += S) {
        for (var oy = -S; oy <= S; oy += S) {
          var bx = x + ox, by = y + oy;
          if (bx + rx < 0 || bx - rx > S || by + ry < 0 || by - ry > S) continue;
          ctx.save();
          ctx.translate(bx, by);
          ctx.scale(1, ry / rx);
          var g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
          g.addColorStop(0, 'rgba(' + rgb + ',' + alpha + ')');
          g.addColorStop(0.62, 'rgba(' + rgb + ',' + alpha * 0.55 + ')');
          g.addColorStop(1, 'rgba(' + rgb + ',0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    function makeGrassTexture() {
      return canvasTexture(512, 512, function (ctx, S) {
        var rand = mulberry32(9913);
        ctx.fillStyle = '#93b087';
        ctx.fillRect(0, 0, S, S);
        for (var i = 0; i < 52; i++) {
          var light = rand() > 0.46;
          paintWrappedBlob(ctx, S, rand() * S, rand() * S, 26 + rand() * 74, 20 + rand() * 58,
            light ? '184,202,164' : '124,153,113', 0.09 + rand() * 0.095);
        }
        ctx.lineCap = 'round';
        for (var j = 0; j < 760; j++) {
          var x = rand() * S, y = rand() * S;
          var dx = (rand() - 0.5) * 2.4;
          var len = 2 + rand() * 4.5;
          var light2 = rand() > 0.45;
          ctx.strokeStyle = light2
            ? 'rgba(222,234,204,' + (0.13 + rand() * 0.16) + ')'
            : 'rgba(112,142,104,' + (0.11 + rand() * 0.13) + ')';
          ctx.lineWidth = 0.8 + rand() * 1.0;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + dx, y - len);
          ctx.stroke();
        }
        for (var k = 0; k < 60; k++) {
          var fx = rand() * S, fy = rand() * S;
          ctx.fillStyle = 'rgba(248,241,224,' + (0.1 + rand() * 0.13) + ')';
          ctx.beginPath();
          ctx.ellipse(fx, fy, 1 + rand() * 2.2, 0.8 + rand() * 1.5, rand() * 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }, { repeat: true });
    }

    function makeWindowTexture() {
      return canvasTexture(256, 256, function (ctx) {
        ctx.fillStyle = '#f9ecd5';
        ctx.fillRect(0, 0, 256, 256);
        var panes = [[13, 13, 109, 109], [134, 13, 109, 109], [13, 134, 109, 109], [134, 134, 109, 109]];
        for (var i = 0; i < panes.length; i++) {
          var p = panes[i], x = p[0], y = p[1], w = p[2], h = p[3];
          ctx.save();
          roundedRectPath(ctx, x, y, w, h, 9);
          ctx.clip();
          var g = ctx.createLinearGradient(x, y, x + w, y + h);
          g.addColorStop(0, '#ffe7a6');
          g.addColorStop(0.42, '#f8ba62');
          g.addColorStop(1, '#de843d');
          ctx.fillStyle = g;
          ctx.fillRect(x, y, w, h);
          var glow = ctx.createRadialGradient(x + w * 0.44, y + h * 0.38, 2, x + w * 0.44, y + h * 0.38, w * 0.72);
          glow.addColorStop(0, 'rgba(255,239,181,0.72)');
          glow.addColorStop(1, 'rgba(255,239,181,0)');
          ctx.fillStyle = glow;
          ctx.fillRect(x, y, w, h);
          ctx.fillStyle = 'rgba(255,255,255,0.20)';
          ctx.beginPath();
          ctx.moveTo(x - 12, y + h * 0.62);
          ctx.lineTo(x + w * 0.62, y - 12);
          ctx.lineTo(x + w * 0.82, y - 12);
          ctx.lineTo(x - 12, y + h * 0.84);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          ctx.strokeStyle = 'rgba(164,100,48,0.25)';
          ctx.lineWidth = 2;
          roundedRectPath(ctx, x, y, w, h, 9);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(255,244,223,0.46)';
        ctx.fillRect(124, 13, 8, 230);
        ctx.fillRect(13, 124, 230, 8);
        var shine = ctx.createRadialGradient(128, 128, 0, 128, 128, 22);
        shine.addColorStop(0, 'rgba(255,248,222,0.5)');
        shine.addColorStop(1, 'rgba(255,248,222,0)');
        ctx.fillStyle = shine;
        ctx.fillRect(100, 100, 56, 56);
      });
    }

    function makeGlowTexture() {
      return canvasTexture(256, 256, function (ctx) {
        var g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
        g.addColorStop(0, 'rgba(255,250,233,1)');
        g.addColorStop(0.16, 'rgba(255,236,190,0.95)');
        g.addColorStop(0.38, 'rgba(255,220,158,0.5)');
        g.addColorStop(0.68, 'rgba(255,206,139,0.16)');
        g.addColorStop(1, 'rgba(255,200,130,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 256, 256);
      });
    }

    function makeCloudTexture(seed, variant) {
      return canvasTexture(512, 320, function (ctx, W, H) {
        var rand = mulberry32(seed);
        ctx.clearRect(0, 0, W, H);
        var temp = document.createElement('canvas');
        temp.width = W;
        temp.height = H;
        var t = temp.getContext('2d');
        var lobes = [
          { x: 0.245, y: 0.655, rx: 0.102, ry: 0.082 },
          { x: 0.36, y: 0.575, rx: 0.125, ry: 0.118 },
          { x: 0.49, y: 0.535 - variant * 0.018, rx: 0.142, ry: 0.148 },
          { x: 0.62, y: 0.56 + variant * 0.008, rx: 0.128, ry: 0.122 },
          { x: 0.755, y: 0.645 + variant * 0.008, rx: 0.094, ry: 0.078 }
        ];
        if (variant === 1) lobes.push({ x: 0.425, y: 0.465, rx: 0.085, ry: 0.098 });
        if (variant === 2) lobes.push({ x: 0.6, y: 0.445, rx: 0.1, ry: 0.112 });
        function blob(x, y, rx, ry, color) {
          t.fillStyle = color;
          t.beginPath();
          t.ellipse(x * W, y * H, rx * W, ry * W, 0, 0, Math.PI * 2);
          t.fill();
        }
        for (var i = 0; i < lobes.length; i++) {
          var l = lobes[i];
          blob(l.x + 0.015, l.y + 0.056, l.rx * 1.06, l.ry * 1.02, 'rgba(163,191,197,0.94)');
        }
        blob(0.5, 0.69, 0.325, 0.085, 'rgba(163,191,197,0.94)');
        for (var j = 0; j < lobes.length; j++) {
          var l2 = lobes[j];
          blob(l2.x, l2.y, l2.rx, l2.ry, 'rgba(255,253,248,1)');
        }
        blob(0.5, 0.652, 0.315, 0.074, 'rgba(255,253,248,1)');
        for (var k = 1; k <= 3; k++) {
          var l3 = lobes[k];
          blob(l3.x - 0.026, l3.y - 0.045, l3.rx * 0.62, l3.ry * 0.57, 'rgba(255,255,253,0.96)');
        }
        ctx.save();
        ctx.filter = 'blur(' + (4.6 + variant * 0.8 + rand() * 0.8) + 'px)';
        ctx.drawImage(temp, 0, 0);
        ctx.restore();
        var base = ctx.createRadialGradient(W * 0.5, H * 0.7, 10, W * 0.5, H * 0.7, W * 0.42);
        base.addColorStop(0, 'rgba(255,250,238,0.2)');
        base.addColorStop(0.6, 'rgba(255,248,234,0.06)');
        base.addColorStop(1, 'rgba(255,248,234,0)');
        ctx.fillStyle = base;
        ctx.fillRect(0, 0, W, H);
      });
    }

    var roadMaps = [makeRoadTexture(1117, false), makeRoadTexture(2281, true)];
    var sidewalkMap = makeSidewalkTexture();
    var grassMap = makeGrassTexture();
    grassMap.repeat.set(1, 1);
    var windowMap = makeWindowTexture();
    var glowMap = makeGlowTexture();

    /* ============================================================
       材质库
       ============================================================ */
    var MAT = {
      road: roadMaps.map(function (map) {
        return new THREE.MeshStandardMaterial({ map: map, roughness: 0.88, metalness: 0 });
      }),
      sidewalk: new THREE.MeshStandardMaterial({ map: sidewalkMap, roughness: 0.88, metalness: 0 }),
      curb: new THREE.MeshStandardMaterial({ color: 0xe7dcc6, roughness: 0.86, metalness: 0 }),
      terrain: new THREE.MeshStandardMaterial({ map: grassMap, color: 0xffffff, roughness: 1, metalness: 0 }),
      trunk: new THREE.MeshStandardMaterial({ color: 0x8f7254, roughness: 0.96, metalness: 0 }),
      leafInst: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 }),
      bushInst: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0 }),
      flowerStem: new THREE.MeshStandardMaterial({ color: 0x6d9754, roughness: 0.94, metalness: 0 }),
      flowerHead: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0 }),
      windows: new THREE.MeshStandardMaterial({
        map: windowMap,
        roughness: 0.42,
        metalness: 0,
        emissive: new THREE.Color(0xffb56e),
        emissiveMap: windowMap,
        emissiveIntensity: 0.36
      }),
      houseBody: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.02
      })
    };

    /* ============================================================
       几何工具
       ============================================================ */
    function geoAt(geo, x, y, z, rx, ry, rz, sx, sy, sz) {
      var g = geo.clone();
      if (x === undefined) x = 0;
      if (y === undefined) y = 0;
      if (z === undefined) z = 0;
      if (rx === undefined) rx = 0;
      if (ry === undefined) ry = 0;
      if (rz === undefined) rz = 0;
      if (sx === undefined) sx = 1;
      if (sy === undefined) sy = sx;
      if (sz === undefined) sz = sx;
      var m = new THREE.Matrix4();
      var q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
      g.applyMatrix4(m);
      return g;
    }

    function mergeGeoms(geoms) {
      var parts = [];
      var total = 0;
      for (var i = 0; i < geoms.length; i++) {
        var geo = geoms[i];
        var part = geo.index ? geo.toNonIndexed() : geo;
        parts.push(part);
        total += part.attributes.position.count;
      }
      var positions = new Float32Array(total * 3);
      var normals = new Float32Array(total * 3);
      var uvs = new Float32Array(total * 2);
      var offset = 0;
      for (var j = 0; j < parts.length; j++) {
        var p = parts[j];
        var count = p.attributes.position.count;
        positions.set(p.attributes.position.array, offset * 3);
        if (p.attributes.normal) normals.set(p.attributes.normal.array, offset * 3);
        if (p.attributes.uv) uvs.set(p.attributes.uv.array, offset * 2);
        offset += count;
      }
      var merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      return merged;
    }

    function normalizeGeoBox(geo, width, height, depth) {
      geo.computeBoundingBox();
      var bb = geo.boundingBox.clone();
      var sx = width ? width / (bb.max.x - bb.min.x) : 1;
      var sy = height ? height / (bb.max.y - bb.min.y) : 1;
      var sz = depth ? depth / (bb.max.z - bb.min.z) : 1;
      geo.scale(sx, sy, sz);
      geo.computeBoundingBox();
      var nb = geo.boundingBox;
      geo.translate(-(nb.min.x + nb.max.x) / 2, -nb.min.y, -(nb.min.z + nb.max.z) / 2);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      return geo;
    }

    function makeRoundedBoxGeometry(w, h, d, radius, bevel) {
      var safeBevel = Math.min(bevel, w * 0.2, h * 0.2, d * 0.2);
      var bw = Math.max(0.01, w - safeBevel * 2);
      var bd = Math.max(0.01, d - safeBevel * 2);
      var depth = Math.max(0.01, h - safeBevel * 2);
      var shape = new THREE.Shape();
      roundedRectShape(shape, -bw / 2, -bd / 2, bw, bd, Math.min(radius, bw / 2, bd / 2));
      var geo = new THREE.ExtrudeGeometry(shape, {
        depth: depth,
        steps: 1,
        bevelEnabled: safeBevel > 0,
        bevelThickness: safeBevel,
        bevelSize: safeBevel,
        bevelOffset: 0,
        bevelSegments: 1,
        curveSegments: 3
      });
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, safeBevel, 0);
      normalizeGeoBox(geo, w, h, d);
      return geo;
    }

    function makeRoundedPlateGeometry(w, h, r) {
      var shape = new THREE.Shape();
      roundedRectShape(shape, -w / 2, -h / 2, w, h, r);
      var geo = new THREE.ShapeGeometry(shape, 8);
      geo.computeBoundingBox();
      var bb = geo.boundingBox;
      var pos = geo.attributes.position;
      var uv = geo.attributes.uv;
      for (var i = 0; i < pos.count; i++) {
        uv.setXY(i, (pos.getX(i) - bb.min.x) / (bb.max.x - bb.min.x),
          (pos.getY(i) - bb.min.y) / (bb.max.y - bb.min.y));
      }
      uv.needsUpdate = true;
      geo.computeVertexNormals();
      return geo;
    }

    function makeArchGeometry(width, height, depth, bevel) {
      var r = width / 2;
      var shape = new THREE.Shape();
      shape.moveTo(-width / 2, 0);
      shape.lineTo(-width / 2, height - r);
      shape.absarc(0, height - r, r, Math.PI, 0, true);
      shape.lineTo(width / 2, 0);
      shape.closePath();
      var geo = new THREE.ExtrudeGeometry(shape, {
        depth: depth,
        steps: 1,
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelOffset: 0,
        bevelSegments: 1,
        curveSegments: 4
      });
      geo.translate(0, 0, -depth / 2);
      geo.computeBoundingBox();
      geo.translate(0, -geo.boundingBox.min.y + bevel * 0.5, 0);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      return geo;
    }

    // 圆润的方锥屋顶：多圈超椭圆截面向上收拢，屋檐带一圈圆滑卷边
    function makePuffyRoofGeometry(baseHalf, height) {
      var profile = [
        [-0.115, 0.955], [-0.092, 1.028], [-0.052, 1.068], [0.012, 1.045],
        [0.095, 0.975], [0.225, 0.885], [0.4, 0.735], [0.6, 0.555],
        [0.78, 0.375], [0.9, 0.225], [0.965, 0.125], [1.0, 0.038]
      ];
      var N = 24;
      var R = profile.length;
      var superPow = 0.7;
      var positions = [];
      var indices = [];
      for (var ring = 0; ring < R; ring++) {
        var t = profile[ring][0], k = profile[ring][1];
        var y = t * height;
        var half = baseHalf * k;
        for (var i = 0; i < N; i++) {
          var a = (i / N) * Math.PI * 2;
          var ca = Math.cos(a), sa = Math.sin(a);
          positions.push(
            Math.sign(ca) * Math.pow(Math.abs(ca), superPow) * half, y,
            Math.sign(sa) * Math.pow(Math.abs(sa), superPow) * half
          );
        }
      }
      for (var ring2 = 0; ring2 < R - 1; ring2++) {
        for (var i2 = 0; i2 < N; i2++) {
          var ni = (i2 + 1) % N;
          var a2 = ring2 * N + i2;
          var b2 = ring2 * N + ni;
          var c2 = (ring2 + 1) * N + i2;
          var d2 = (ring2 + 1) * N + ni;
          indices.push(a2, c2, b2, b2, c2, d2);
        }
      }
      var capStart = positions.length / 3;
      var bottomY = profile[0][0] * height;
      var bottomHalf = baseHalf * profile[0][1];
      for (var i3 = 0; i3 < N; i3++) {
        var a3 = (i3 / N) * Math.PI * 2;
        var ca3 = Math.cos(a3), sa3 = Math.sin(a3);
        positions.push(
          Math.sign(ca3) * Math.pow(Math.abs(ca3), superPow) * bottomHalf, bottomY,
          Math.sign(sa3) * Math.pow(Math.abs(sa3), superPow) * bottomHalf
        );
      }
      var centerIndex = positions.length / 3;
      positions.push(0, bottomY, 0);
      for (var i4 = 0; i4 < N; i4++) {
        indices.push(centerIndex, capStart + i4, capStart + ((i4 + 1) % N));
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      return geo;
    }

    /* ============================================================
       天空、灯光
       ============================================================ */
    var SKY_COLORS = {
      horizon: new THREE.Color(FOG_HEX),
      mid: new THREE.Color(0xdcebec),
      top: new THREE.Color(0x8cb9cd),
      warm: new THREE.Color(0xffe4c0)
    };
    var skyDirection = new THREE.Vector3(0.55, 0.4, 0.74).normalize();
    var skyMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uHorizon: { value: SKY_COLORS.horizon },
        uMid: { value: SKY_COLORS.mid },
        uTop: { value: SKY_COLORS.top },
        uWarm: { value: SKY_COLORS.warm },
        uSunDir: { value: skyDirection }
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main() {',
        '  vDir = normalize(position);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uHorizon;',
        'uniform vec3 uMid;',
        'uniform vec3 uTop;',
        'uniform vec3 uWarm;',
        'uniform vec3 uSunDir;',
        'varying vec3 vDir;',
        'float hash21(vec2 p) {',
        '  p = fract(p * vec2(123.34, 456.21));',
        '  p += dot(p, p + 45.32);',
        '  return fract(p.x * p.y);',
        '}',
        'void main() {',
        '  vec3 d = normalize(vDir);',
        '  float h = clamp(d.y, 0.0, 1.0);',
        '  vec3 creamSky = mix(uHorizon, uMid, smoothstep(0.0, 0.26, h));',
        '  vec3 dirN = normalize(vec3(d.x, 0.0, d.z));',
        '  float coolBase = 0.7 * smoothstep(0.04, 0.24, h);',
        '  float coolSide = smoothstep(-0.04, -0.55, dirN.x) * smoothstep(0.01, 0.22, h);',
        '  float coolT = max(coolBase, coolSide * 0.95);',
        '  vec3 col = mix(creamSky, uTop, coolT);',
        '  float sun = max(dot(d, normalize(uSunDir)), 0.0);',
        '  col = mix(col, uWarm, pow(sun, 4.0) * 0.24);',
        '  col += vec3(1.0, 0.84, 0.6) * pow(sun, 24.0) * 0.1;',
        '  float below = 1.0 - smoothstep(-0.12, 0.0, d.y);',
        '  col = mix(col, uHorizon, below);',
        '  col += (hash21(gl_FragCoord.xy) - 0.5) * 0.008;',
        '  gl_FragColor = vec4(col, 1.0);',
        '  #include <tonemapping_fragment>',
        '  #include <encodings_fragment>',
        '}'
      ].join('\n'),
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      toneMapped: true
    });
    var sky = new THREE.Mesh(new THREE.SphereGeometry(340, 24, 14), skyMaterial);
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    scene.add(sky);

    var sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowMap,
      color: 0xffeccd,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      fog: false,
      toneMapped: true
    }));
    sunSprite.scale.set(96, 96, 1);
    sunSprite.renderOrder = 2;
    scene.add(sunSprite);

    var hemisphere = new THREE.HemisphereLight(0xeaf5f7, 0xa8b59c, 0.8);
    scene.add(hemisphere);

    var sun = new THREE.DirectionalLight(0xfff1de, 1.42);
    sun.castShadow = true;
    var isSmallScreen = function () {
      var w = rootEl ? rootEl.clientWidth : window.innerWidth;
      return w < 980 || (navigator.maxTouchPoints && navigator.maxTouchPoints > 0);
    };
    var shadowSize = 1024;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.camera.left = -34;
    sun.shadow.camera.right = 34;
    sun.shadow.camera.top = 38;
    sun.shadow.camera.bottom = -28;
    sun.shadow.camera.near = 8;
    sun.shadow.camera.far = 140;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.045;
    sun.shadow.radius = 2.2;
    scene.add(sun);
    scene.add(sun.target);

    var fillLight = new THREE.DirectionalLight(0xb9d9e5, 0.34);
    scene.add(fillLight);
    scene.add(fillLight.target);

    /* ============================================================
       房屋共享几何 + 多种房屋模板（合并为 body + windows 两个绘制调用）
       ============================================================ */
    var HOUSE = {
      W: 2.9, D: 2.72, H: 2.25, WALL_Y: 0.17, ROOF_Y: 2.39,
      ROOF_HEIGHT: 1.48, DOOR_X: -0.58, DOOR_Y: 0.2, DOOR_HEIGHT: 1.25,
      WIN_X: 0.62, WIN_Y: 1.34, SIDE_WIN_Z: 0.22
    };
    var houseGeos = {};
    houseGeos.wall = makeRoundedBoxGeometry(HOUSE.W, HOUSE.H, HOUSE.D, 0.58, 0.23);
    houseGeos.plinth = mergeGeoms([
      geoAt(makeRoundedBoxGeometry(HOUSE.W + 0.24, 0.34, HOUSE.D + 0.24, 0.34, 0.08), 0, 0, 0),
      geoAt(makeRoundedBoxGeometry(1.18, 0.13, 0.72, 0.2, 0.05), HOUSE.DOOR_X, 0, HOUSE.D / 2 + 0.34)
    ]);
    houseGeos.foundation = geoAt(makeRoundedBoxGeometry(4.08, 3.34, 3.88, 0.44, 0.22), 0, -3.28, 0);
    houseGeos.roof = makePuffyRoofGeometry(2.12, HOUSE.ROOF_HEIGHT + 0.08);
    houseGeos.porch = makePuffyRoofGeometry(0.76, 0.31);
    houseGeos.doorFrame = makeArchGeometry(0.9, 1.46, 0.085, 0.028);
    houseGeos.door = makeArchGeometry(0.71, HOUSE.DOOR_HEIGHT, 0.065, 0.024);
    houseGeos.knob = new THREE.SphereGeometry(0.052, 10, 7);

    var frontFrame = geoAt(makeRoundedBoxGeometry(0.88, 0.96, 0.1, 0.24, 0.05),
      HOUSE.WIN_X, HOUSE.WIN_Y, HOUSE.D / 2 + 0.012);
    var rightFrame = geoAt(makeRoundedBoxGeometry(0.1, 0.96, 0.88, 0.24, 0.05),
      HOUSE.W / 2 + 0.012, HOUSE.WIN_Y, HOUSE.SIDE_WIN_Z);
    var leftFrame = geoAt(makeRoundedBoxGeometry(0.1, 0.96, 0.88, 0.24, 0.05),
      -HOUSE.W / 2 - 0.012, HOUSE.WIN_Y, HOUSE.SIDE_WIN_Z);
    houseGeos.winFrame = mergeGeoms([frontFrame, rightFrame, leftFrame]);

    var panePlate = makeRoundedPlateGeometry(0.64, 0.72, 0.105);
    var frontPane = geoAt(panePlate, HOUSE.WIN_X, HOUSE.WIN_Y, HOUSE.D / 2 + 0.058);
    var rightPane = geoAt(panePlate, HOUSE.W / 2 + 0.059, HOUSE.WIN_Y, HOUSE.SIDE_WIN_Z, 0, Math.PI / 2, 0);
    var leftPane = geoAt(panePlate, -HOUSE.W / 2 - 0.059, HOUSE.WIN_Y, HOUSE.SIDE_WIN_Z, 0, -Math.PI / 2, 0);
    houseGeos.winPane = mergeGeoms([frontPane, rightPane, leftPane]);

    houseGeos.chimney = mergeGeoms([
      geoAt(makeRoundedBoxGeometry(0.44, 1.04, 0.44, 0.18, 0.06), 0, 0, 0),
      geoAt(makeRoundedBoxGeometry(0.58, 0.19, 0.58, 0.15, 0.05), 0, 0.95, 0)
    ]);
    houseGeos.upperWinFrame = makeRoundedBoxGeometry(0.76, 0.86, 0.08, 0.12, 0.03);
    houseGeos.upperWinPane = makeRoundedPlateGeometry(0.58, 0.68, 0.09);

    // 树木几何：高分段球体 + 多团饱满树冠，轮廓更圆润
    // v27：树冠球体从 16x12 降到 10x8，圆润轮廓基本不变，三角形数降到约 1/3
    var leafSphere = new THREE.SphereGeometry(1, 8, 6);
    function makeCanopyGeometry(blobs) {
      return mergeGeoms(blobs.map(function (b) {
        return geoAt(leafSphere, b[0], b[1], b[2], 0, 0, 0, b[3], b[4], b[5]);
      }));
    }
    var canopyGeos = [
      makeCanopyGeometry([
        [0, 2.42, 0, 1.28, 1.16, 1.22], [-0.82, 2.08, 0.16, 0.86, 0.82, 0.86],
        [0.82, 2.15, -0.12, 0.9, 0.86, 0.88], [-0.32, 1.82, -0.44, 0.78, 0.72, 0.76],
        [0.38, 1.86, 0.42, 0.8, 0.74, 0.78], [0.08, 3.12, 0.03, 0.8, 0.76, 0.78],
        [-0.5, 2.96, -0.12, 0.62, 0.58, 0.6], [0.56, 2.9, 0.16, 0.64, 0.6, 0.62]
      ]),
      makeCanopyGeometry([
        [0, 2.62, 0, 0.96, 1.22, 0.94], [-0.58, 2.34, 0.12, 0.68, 0.78, 0.68],
        [0.6, 2.48, 0, 0.68, 0.78, 0.7], [-0.02, 1.92, -0.2, 0.84, 0.7, 0.82],
        [0.02, 3.34, 0.02, 0.64, 0.66, 0.62], [-0.44, 3.08, 0.05, 0.54, 0.56, 0.54],
        [0.46, 3.02, -0.06, 0.56, 0.58, 0.56]
      ]),
      makeCanopyGeometry([
        [0, 1.9, 0, 1.02, 0.88, 0.98], [-0.68, 1.68, 0.2, 0.7, 0.64, 0.7],
        [0.68, 1.78, -0.15, 0.72, 0.66, 0.68], [-0.34, 1.48, -0.32, 0.6, 0.54, 0.6],
        [0.38, 1.52, 0.34, 0.62, 0.56, 0.6], [0.05, 2.46, 0.04, 0.68, 0.62, 0.66]
      ])
    ];
    var treeTrunkGeo = geoAt(new THREE.CylinderGeometry(0.19, 0.29, 1.68, 6), 0, 0.84, 0);

    // 灌木几何：更圆润的多球团
    function makeBushGeometry(seed) {
      var rand = mulberry32(seed);
      var parts = [];
      for (var i = 0; i < 6; i++) {
        var x = (rand() - 0.5) * 1.0;
        var z = (rand() - 0.5) * 0.68;
        var r = 0.4 + rand() * 0.2 - Math.abs(x) * 0.11;
        parts.push(geoAt(new THREE.SphereGeometry(1, 8, 6), x, 0.35 + rand() * 0.18, z,
          0, rand() * 3, 0, r * 1.1, r * 0.9, r));
      }
      return normalizeGeoBox(mergeGeoms(parts), 1.55, null, 1.1);
    }
    var bushGeos = [makeBushGeometry(31), makeBushGeometry(57), makeBushGeometry(89)];

    // v27：对齐游戏内色板（纸白/奶油墙 + 番茄红/蜜橙/天空蓝/青绿/暖阳黄屋顶 + 青绿植被）
    var PALETTES = [
      { wall: 0xf7f0e3, stone: 0xc4b39a, roof: 0xe66a4c, door: 0x8a5c3d },
      { wall: 0xf5ebd9, stone: 0xc8b69b, roof: 0xf0964a, door: 0x98603a },
      { wall: 0xf2f0e8, stone: 0xc0b29d, roof: 0x5fa8c7, door: 0x6c5a48 },
      { wall: 0xf3ede0, stone: 0xc2b299, roof: 0x20a592, door: 0x7d5d43 },
      { wall: 0xf7ece4, stone: 0xc6b49f, roof: 0xe38c99, door: 0x8a604b },
      { wall: 0xf6f0df, stone: 0xc2b195, roof: 0xf2b84b, door: 0x896341 }
    ];
    var LEAF_COLORS = [0x5fa46f, 0x72b47a, 0x569b6e, 0x84bd87, 0x68ab77];
    var BUSH_COLORS = [0x62a568, 0x77b678, 0x589a64, 0x82be83];
    var FLOWER_COLORS = [0xfffdf5, 0xffe08a, 0xf7b9c6, 0xbfe7de, 0xfff3df, 0xffd0b8];

    // 带顶点色的几何合并：每栋房子的墙体、基座、屋顶、门窗框等合并成一个网格
    function coloredPart(geo, hexColor, matrix) {
      var g = geo.index ? geo.toNonIndexed() : geo.clone();
      if (matrix) g.applyMatrix4(matrix);
      if (!g.attributes.normal) g.computeVertexNormals();
      return { geo: g, color: new THREE.Color(hexColor) };
    }
    function mat4(x, y, z, sx, sy, sz, ry, rx, rz) {
      if (x === undefined) x = 0;
      if (y === undefined) y = 0;
      if (z === undefined) z = 0;
      if (sx === undefined) sx = 1;
      if (sy === undefined) sy = sx;
      if (sz === undefined) sz = sx;
      var m = new THREE.Matrix4();
      var q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
      return m;
    }
    function mulMat(a, b) {
      return new THREE.Matrix4().multiplyMatrices(a, b);
    }
    function mergeColoredParts(parts) {
      var total = 0;
      var prepared = [];
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i];
        if (!p.geo.attributes.position) continue;
        total += p.geo.attributes.position.count;
        prepared.push(p);
      }
      var positions = new Float32Array(total * 3);
      var normals = new Float32Array(total * 3);
      var colors = new Float32Array(total * 3);
      var off = 0;
      for (var j = 0; j < prepared.length; j++) {
        var part = prepared[j];
        var pos = part.geo.attributes.position;
        var nor = part.geo.attributes.normal;
        var count = pos.count;
        var pa = pos.array;
        var na = nor ? nor.array : null;
        for (var k = 0; k < count; k++) {
          positions[(off + k) * 3] = pa[k * 3];
          positions[(off + k) * 3 + 1] = pa[k * 3 + 1];
          positions[(off + k) * 3 + 2] = pa[k * 3 + 2];
          if (na) {
            normals[(off + k) * 3] = na[k * 3];
            normals[(off + k) * 3 + 1] = na[k * 3 + 1];
            normals[(off + k) * 3 + 2] = na[k * 3 + 2];
          }
          colors[(off + k) * 3] = part.color.r;
          colors[(off + k) * 3 + 1] = part.color.g;
          colors[(off + k) * 3 + 2] = part.color.b;
        }
        off += count;
      }
      var merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      return merged;
    }

    var ARCH_KEYS = ['cottage', 'tall', 'wide', 'villa'];
    var templateCache = {};
    function getHouseTemplate(archKey, paletteIdx) {
      var key = archKey + '_' + paletteIdx;
      if (templateCache[key]) return templateCache[key];
      var pal = PALETTES[paletteIdx % PALETTES.length];
      var parts = [];
      var winGeos = [];
      var footDepth = 3.85;

      function add(geo, color, m) { parts.push(coloredPart(geo, color, m)); }

      if (archKey === 'villa') {
        // 两层小洋楼：底层 + 收窄的二层 + 屋顶，正面多一扇二层窗
        var trim = 0xf5ead9;
        var wallD = HOUSE.D * 0.8;
        var upY = HOUSE.WALL_Y + HOUSE.H - 0.1;
        // 地基
        add(houseGeos.foundation, 0xbaa58a, mat4(0, 0, 0, 1.06, 1, 1.06));
        // 底层
        add(houseGeos.wall, pal.wall, mat4(0, HOUSE.WALL_Y, 0));
        add(houseGeos.plinth, pal.stone, mat4(0, 0, 0));
        // 二层墙体
        add(houseGeos.wall, pal.wall, mat4(0, upY, -0.06, 0.76, 0.64, 0.8));
        // 楼层分隔线（檐口）
        add(makeRoundedBoxGeometry(2.55, 0.14, 2.42, 0.12, 0.04), trim, mat4(0, upY + 0.02, -0.06));
        // 屋顶
        add(houseGeos.roof, pal.roof, mat4(0, upY + 1.58, -0.06, 0.82, 0.92, 0.82));
        // 雨棚
        add(houseGeos.porch, pal.roof, mat4(HOUSE.DOOR_X, 1.58, HOUSE.D / 2 + 0.17, 1, 1, 0.62));
        // 门窗框、门、把手、烟囱
        add(houseGeos.winFrame, trim, mat4(0, 0, 0));
        add(houseGeos.doorFrame, trim, mat4(HOUSE.DOOR_X, HOUSE.DOOR_Y - 0.02, HOUSE.D / 2 + 0.026));
        add(houseGeos.door, pal.door, mat4(HOUSE.DOOR_X, HOUSE.DOOR_Y, HOUSE.D / 2 + 0.076));
        add(houseGeos.knob, 0xf1c56c, mat4(HOUSE.DOOR_X + 0.19, HOUSE.DOOR_Y + 0.64, HOUSE.D / 2 + 0.128));
        add(houseGeos.chimney, pal.stone, mat4(0.88, upY + 1.75, -0.42, 0.88));
        // 二层正面窗
        var upperZ = wallD / 2 + 0.04 - 0.06;
        add(houseGeos.upperWinFrame, trim, mat4(0, upY + 0.86, upperZ));
        add(houseGeos.upperWinFrame, trim, mat4(0, upY + 0.86, upperZ - 0.02));
        // 二层侧面窗
        add(houseGeos.upperWinFrame, trim, mat4(HOUSE.W * 0.76 / 2 + 0.035, upY + 0.86, 0.05, 1, 1, 1, Math.PI / 2));
        // 一层玻璃
        winGeos.push(houseGeos.winPane.clone());
        // 二层玻璃
        var upPane = geoAt(houseGeos.upperWinPane, 0, upY + 0.86, upperZ + 0.052);
        winGeos.push(upPane);
        var upPaneSide = geoAt(houseGeos.upperWinPane, HOUSE.W * 0.76 / 2 + 0.075, upY + 0.86, 0.05, 0, Math.PI / 2, 0);
        winGeos.push(upPaneSide);
        footDepth = 3.85 * 1.06;
      } else {
        var sc = { cottage: [1.0, 1.0, 1.0], tall: [0.82, 1.34, 0.86], wide: [1.28, 0.84, 1.04] }[archKey];
        var sx = sc[0], sy = sc[1], sz = sc[2];
        var S = mat4(0, 0, 0, sx, sy, sz);
        function addS(geo, color, m) { add(geo, color, mulMat(S, m || mat4())); }
        addS(houseGeos.foundation, 0xbaa58a);
        addS(houseGeos.wall, pal.wall, mat4(0, HOUSE.WALL_Y, 0));
        addS(houseGeos.plinth, pal.stone, mat4());
        addS(houseGeos.roof, pal.roof, mat4(0, HOUSE.ROOF_Y, 0));
        addS(houseGeos.porch, pal.roof, mat4(HOUSE.DOOR_X, 1.58, HOUSE.D / 2 + 0.17, 1, 1, 0.62));
        addS(houseGeos.winFrame, 0xf5ead9);
        addS(houseGeos.doorFrame, 0xf5ead9, mat4(HOUSE.DOOR_X, HOUSE.DOOR_Y - 0.02, HOUSE.D / 2 + 0.026));
        addS(houseGeos.door, pal.door, mat4(HOUSE.DOOR_X, HOUSE.DOOR_Y, HOUSE.D / 2 + 0.076));
        addS(houseGeos.knob, 0xf1c56c, mat4(HOUSE.DOOR_X + 0.19, HOUSE.DOOR_Y + 0.64, HOUSE.D / 2 + 0.128));
        addS(houseGeos.chimney, pal.stone, mat4(0.82, 2.84, -0.22));
        winGeos.push(houseGeos.winPane.clone().applyMatrix4(S));
        footDepth = 3.85 * sz;
      }

      var bodyGeo = mergeColoredParts(parts);
      var winGeo = winGeos.length ? mergeGeoms(winGeos) : null;
      var tpl = { bodyGeo: bodyGeo, winGeo: winGeo, footDepth: footDepth, arch: archKey };
      templateCache[key] = tpl;
      return tpl;
    }

    /* ============================================================
       山坡地形几何（每个区块一段，随区块循环复用）
       ============================================================ */
    var terrainGeo = (function () {
      var xs = [];
      var x;
      for (x = -48; x < -27; x += 3) xs.push(x);
      for (x = -27; x < -3.8; x += 1.15) xs.push(x);
      xs.push(-3.8, 0, 3.8);
      for (x = 4.95; x < 28; x += 1.15) xs.push(x);
      for (x = 28; x <= 48; x += 3) xs.push(x);
      var cols = xs.length;
      var positions = [];
      var normals = [];
      var uvs = [];
      var indices = [];
      // 两行顶点：z = -L/2 与 z = +L/2（高度只在 X 方向变化，区块之间可无缝拼接）
      for (var row = 0; row < 2; row++) {
        var z = row === 0 ? -L / 2 : L / 2;
        for (var i = 0; i < cols; i++) {
          var px = xs[i];
          var py = hillHeight(px);
          positions.push(px, py, z);
          // 坡度法线：用中心差分估算 dh/dx
          var e = 0.25;
          var dxh = (hillHeight(px + e) - hillHeight(px - e)) / (2 * e);
          var inv = 1 / Math.sqrt(dxh * dxh + 1);
          normals.push(-dxh * inv, inv, 0);
          uvs.push(px * 0.13, row);
        }
      }
      for (var c = 0; c < cols - 1; c++) {
        var a = c;
        var b = c + 1;
        var d = cols + c;
        var e2 = cols + c + 1;
        // 顶面朝上（z 从 -L/2 到 +L/2）
        indices.push(a, d, b, b, d, e2);
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeBoundingSphere();
      return geo;
    })();

    /* ============================================================
       区块对象池
       ============================================================ */
    var roadGeo = new THREE.BoxGeometry(ROAD_HALF * 2, 0.15, L);
    var curbGeo = makeRoundedBoxGeometry(CURB_WIDTH, 0.24, L + 0.06, 0.065, 0.04);
    var sidewalkGeo = makeRoundedBoxGeometry(SIDEWALK_WIDTH, 0.18, L + 0.06, 0.075, 0.035);
    var flowerStemGeo = geoAt(new THREE.CylinderGeometry(0.015, 0.022, 0.22, 5), 0, 0.11, 0);
    var flowerHeadGeo = new THREE.SphereGeometry(0.075, 4, 4);
    var dummy = new THREE.Object3D();
    var tmpColor = new THREE.Color();

    var HOUSES_PER_CHUNK = 5;
    var TREES_PER_CHUNK = 5;
    var BUSHES_PER_CHUNK = 4;

    function createChunk() {
      var group = new THREE.Group();
      var chunk = {
        group: group,
        z: 0,
        serial: 0,
        road: null,
        curbs: [],
        sidewalks: [],
        houses: [],
        trees: { trunks: null, canopies: null, count: 0 },
        bushes: null,
        flowerStems: null,
        flowerHeads: null
      };

      // 山坡草地
      var terrain = new THREE.Mesh(terrainGeo, MAT.terrain);
      terrain.receiveShadow = true;
      group.add(terrain);
      chunk.terrain = terrain;

      // 石板路
      chunk.road = new THREE.Mesh(roadGeo, MAT.road[0]);
      chunk.road.position.y = -0.075;
      chunk.road.receiveShadow = true;
      group.add(chunk.road);

      // 路缘石与人行道
      var xs = [1, -1];
      for (var i = 0; i < xs.length; i++) {
        var side = xs[i];
        var curb = new THREE.Mesh(curbGeo, MAT.curb);
        curb.position.set(side * CURB_CENTER, -0.13, 0);
        curb.receiveShadow = true;
        group.add(curb);
        chunk.curbs.push(curb);

        var sidewalk = new THREE.Mesh(sidewalkGeo, MAT.sidewalk);
        sidewalk.position.set(side * SIDEWALK_CENTER, -0.13, 0);
        sidewalk.receiveShadow = true;
        group.add(sidewalk);
        chunk.sidewalks.push(sidewalk);
      }

      // 5 栋独立房屋（每栋只画 body + windows 两个 mesh）
      for (var h = 0; h < HOUSES_PER_CHUNK; h++) {
        var body = new THREE.Mesh(getHouseTemplate('cottage', 0).bodyGeo, MAT.houseBody);
        body.castShadow = true;
        body.receiveShadow = true;
        var win = new THREE.Mesh(getHouseTemplate('cottage', 0).winGeo, MAT.windows);
        group.add(body, win);
        chunk.houses.push({ body: body, win: win });
      }

      // 树木：实例化渲染（树干 + 树冠各一次绘制）
      chunk.trees.trunks = new THREE.InstancedMesh(treeTrunkGeo, MAT.trunk, TREES_PER_CHUNK);
      chunk.trees.canopies = new THREE.InstancedMesh(canopyGeos[0], MAT.leafInst, TREES_PER_CHUNK);
      chunk.trees.trunks.castShadow = true;
      chunk.trees.trunks.receiveShadow = true;
      chunk.trees.canopies.castShadow = true;
      chunk.trees.canopies.receiveShadow = true;
      chunk.trees.trunks.frustumCulled = false;
      chunk.trees.canopies.frustumCulled = false;
      chunk.trees.trunks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      chunk.trees.canopies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      group.add(chunk.trees.trunks, chunk.trees.canopies);

      // 灌木：实例化
      chunk.bushes = new THREE.InstancedMesh(bushGeos[0], MAT.bushInst, BUSHES_PER_CHUNK);
      chunk.bushes.castShadow = true;
      chunk.bushes.receiveShadow = true;
      chunk.bushes.frustumCulled = false;
      chunk.bushes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      group.add(chunk.bushes);

      // 野花：实例化
      chunk.flowerStems = new THREE.InstancedMesh(flowerStemGeo, MAT.flowerStem, CONFIG.flowerCount);
      chunk.flowerHeads = new THREE.InstancedMesh(flowerHeadGeo, MAT.flowerHead, CONFIG.flowerCount);
      chunk.flowerStems.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      chunk.flowerHeads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      chunk.flowerStems.frustumCulled = false;
      chunk.flowerHeads.frustumCulled = false;
      group.add(chunk.flowerStems, chunk.flowerHeads);

      scene.add(group);
      return chunk;
    }

    function placeHouse(house, side, tier, xAbs, zLocal, archKey, paletteIdx) {
      var tpl = getHouseTemplate(archKey, paletteIdx);
      house.body.geometry = tpl.bodyGeo;
      house.win.geometry = tpl.winGeo;
      var uniform = rr(0.78, 0.96);
      var sx = uniform;
      var sy = uniform * rr(0.93, 1.06);
      var sz = uniform;
      var yaw = rr(-0.075, 0.075);
      var ry = (side > 0 ? -Math.PI / 2 : Math.PI / 2) + yaw;

      // 用石砌地基把坡地找平：以房屋靠上坡一侧的地形高度作为露台顶面
      var uphillX = xAbs + tpl.footDepth * 0.5 * sz;
      var baseY = hillHeight(uphillX) + 0.035;

      house.body.position.set(side * xAbs, baseY, zLocal);
      house.body.rotation.set(0, ry, 0);
      house.body.scale.set(sx, sy, sz);
      house.win.position.copy(house.body.position);
      house.win.rotation.copy(house.body.rotation);
      house.win.scale.copy(house.body.scale);
      house.body.visible = true;
      house.win.visible = true;
      if (archKey === 'villa') {
        house.win.material = MAT.windows;
      }
    }

    function populateChunk(chunk, zCenter, serial) {
      chunk.z = zCenter;
      chunk.serial = serial;
      chunk.group.position.z = zCenter;
      chunk.road.material = rpick(MAT.road);
      chunk.curbs[0].material = MAT.curb;
      chunk.curbs[1].material = MAT.curb;
      chunk.sidewalks[0].material = MAT.sidewalk;
      chunk.sidewalks[1].material = MAT.sidewalk;

      // 交错分布：一侧 3 栋（低坡 / 中坡 / 高坡各一），另一侧 2 栋（轮换坡位），逐块左右交替
      var bigSide = serial % 2 === 0 ? 1 : -1;
      var tierPlan = {};
      tierPlan[String(bigSide)] = [0, 1, 2];
      tierPlan[String(-bigSide)] = serial % 3 === 1 ? [1, 2] : [0, 1];
      var placedCount = { '1': 0, '-1': 0 };
      var sideFlip = serial % 2;
      // 每块内沿街的三个落位点，随机打乱顺序并加一点抖动
      var bigZ = [-1.8, 0.05, 1.8];
      var smallZ = [-1.35, 1.35];
      for (var bzSh = 2; bzSh > 0; bzSh--) {
        var bzj = Math.floor(rng() * (bzSh + 1));
        var bzt = bigZ[bzSh]; bigZ[bzSh] = bigZ[bzj]; bigZ[bzj] = bzt;
      }
      var tierX = [
        [7.05, 8.0],
        [11.55, 13.05],
        [15.95, 18.15]
      ];
      for (var hi = 0; hi < HOUSES_PER_CHUNK; hi++) {
        var rawSide = hi < 3 ? bigSide : -bigSide;
        var side = rawSide * (sideFlip ? -1 : 1);
        var plan = tierPlan[String(rawSide)];
        var nOnSide = placedCount[String(rawSide)]++;
        var tierIdx = plan[nOnSide % plan.length];
        var xr = tierX[tierIdx];
        var xAbs = rr(xr[0], xr[1]);
        var zLocal;
        if (rawSide === bigSide) zLocal = bigZ[nOnSide] + rr(-0.2, 0.2);
        else zLocal = smallZ[nOnSide % 2] + rr(-0.32, 0.32);
        // 轮换 4 种户型与 6 套配色，尽量让相邻房子不撞款
        var archKey = ARCH_KEYS[(serial * 2 + hi * 3 + (rawSide > 0 ? 0 : 1)) % ARCH_KEYS.length];
        var paletteIdx = (serial * 2 + hi + (rawSide > 0 ? 0 : 3)) % PALETTES.length;
        placeHouse(chunk.houses[hi], side, tierIdx, xAbs, zLocal, archKey, paletteIdx);
      }

      // 树木：实例化，路旁两棵小树 + 高坡三棵大树（避开房屋地基所在坡段）
      var treeCount = TREES_PER_CHUNK;
      var canopyGeoChosen = canopyGeos[serial % canopyGeos.length];
      chunk.trees.canopies.geometry = canopyGeoChosen;
      for (var ti = 0; ti < treeCount; ti++) {
        var tSide, tx, ts;
        if (ti < 2) {
          tSide = (ti === 0 ? 1 : -1) * (serial % 2 ? -1 : 1);
          tx = rr(4.02, 4.3);
          ts = rr(0.54, 0.78);
        } else {
          tSide = ((ti + serial) % 2 === 0) ? 1 : -1;
          tx = rr(20.6, 29.2);
          ts = rr(0.95, 1.32);
        }
        var tz = rr(-L * 0.44, L * 0.44);
        var ty = hillHeight(tx) - 0.035;
        dummy.position.set(tSide * tx, ty, tz);
        dummy.rotation.set(0, rr(0, Math.PI * 2), 0);
        dummy.scale.set(ts * rr(0.94, 1.06), ts * rr(0.94, 1.1), ts * rr(0.94, 1.06));
        dummy.updateMatrix();
        chunk.trees.trunks.setMatrixAt(ti, dummy.matrix);
        chunk.trees.canopies.setMatrixAt(ti, dummy.matrix);
        tmpColor.setHex(LEAF_COLORS[(ti + serial) % LEAF_COLORS.length]);
        chunk.trees.canopies.setColorAt(ti, tmpColor);
      }
      chunk.trees.trunks.count = treeCount;
      chunk.trees.canopies.count = treeCount;
      chunk.trees.trunks.instanceMatrix.needsUpdate = true;
      chunk.trees.canopies.instanceMatrix.needsUpdate = true;
      if (chunk.trees.canopies.instanceColor) chunk.trees.canopies.instanceColor.needsUpdate = true;

      // 灌木：沿坡脚点缀
      chunk.bushes.geometry = bushGeos[serial % bushGeos.length];
      for (var bi = 0; bi < BUSHES_PER_CHUNK; bi++) {
        var bSide = bi % 2 === 0 ? 1 : -1;
        var bx = rr(3.94, 4.3);
        var bz = rr(-L * 0.44, L * 0.44);
        var bs = rr(0.54, 0.8);
        dummy.position.set(bSide * bx, hillHeight(bx) - 0.03, bz);
        dummy.rotation.set(0, rr(0, Math.PI * 2), 0);
        dummy.scale.set(bs * rr(0.95, 1.15), bs * rr(0.88, 1.05), bs * rr(0.95, 1.15));
        dummy.updateMatrix();
        chunk.bushes.setMatrixAt(bi, dummy.matrix);
        tmpColor.setHex(BUSH_COLORS[(bi + serial) % BUSH_COLORS.length]);
        chunk.bushes.setColorAt(bi, tmpColor);
      }
      chunk.bushes.count = BUSHES_PER_CHUNK;
      chunk.bushes.instanceMatrix.needsUpdate = true;
      if (chunk.bushes.instanceColor) chunk.bushes.instanceColor.needsUpdate = true;

      // 野花：沿山坡草地铺开
      for (var fi = 0; fi < CONFIG.flowerCount; fi++) {
        var fSide = fi % 2 === 0 ? 1 : -1;
        var fx = fi % 3 === 0 ? rr(9.4, 10.5) : rr(3.96, 5.15);
        var fz = rr(-L * 0.46, L * 0.46);
        var stemH = rr(0.15, 0.27);
        var fy = hillHeight(fx) - 0.01;
        dummy.position.set(fSide * fx, fy, fz);
        dummy.rotation.set(rr(-0.08, 0.08), rr(0, Math.PI * 2), rr(-0.08, 0.08));
        dummy.scale.set(1, stemH / 0.22, 1);
        dummy.updateMatrix();
        chunk.flowerStems.setMatrixAt(fi, dummy.matrix);

        var hs = rr(0.76, 1.14);
        dummy.position.set(fSide * fx + rr(-0.02, 0.02), fy + stemH + 0.045, fz + rr(-0.02, 0.02));
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(hs, hs, hs);
        dummy.updateMatrix();
        chunk.flowerHeads.setMatrixAt(fi, dummy.matrix);
        tmpColor.setHex(FLOWER_COLORS[(fi + serial) % FLOWER_COLORS.length]);
        chunk.flowerHeads.setColorAt(fi, tmpColor);
      }
      chunk.flowerStems.instanceMatrix.needsUpdate = true;
      chunk.flowerHeads.instanceMatrix.needsUpdate = true;
      if (chunk.flowerHeads.instanceColor) chunk.flowerHeads.instanceColor.needsUpdate = true;
    }

    var chunks = [];
    var serialCounter = 0;
    var frontZ = CONFIG.chunkStartZ + (CONFIG.chunkCount - 1) * L;
    var recycles = 0;
    for (var ci = 0; ci < CONFIG.chunkCount; ci++) {
      var chunk = createChunk();
      populateChunk(chunk, CONFIG.chunkStartZ + ci * L, serialCounter++);
      chunks.push(chunk);
    }

    function updateChunks() {
      var recycleLine = camera.position.z - CONFIG.recycleMargin;
      for (var i = 0; i < chunks.length; i++) {
        var c = chunks[i];
        if (c.z + L / 2 < recycleLine) {
          frontZ += L;
          populateChunk(c, frontZ, serialCounter++);
          recycles++;
        }
      }
    }

    /* ============================================================
       远景云朵
       ============================================================ */
    var cloudTextures = [makeCloudTexture(101, 0), makeCloudTexture(202, 1), makeCloudTexture(303, 2)];
    var cloudMaterials = cloudTextures.map(function (map) {
      return new THREE.SpriteMaterial({
        map: map,
        color: 0xffffff,
        transparent: true,
        opacity: 0.93,
        depthWrite: false,
        depthTest: true,
        fog: false,
        toneMapped: true
      });
    });
    var cloudAspect = [0.78, 0.76, 0.8];
    var CLOUD_LANES = [
      [-64, 27, 142, 21],
      [58, 23.5, 128, 19],
      [-34, 34, 178, 26],
      [76, 32.5, 174, 24],
      [-82, 24.5, 130, 19],
      [20, 38, 198, 28],
      [-6, 30, 122, 17],
      [48, 37, 204, 26],
      [-50, 36, 192, 24]
    ];
    var clouds = [];
    var cloudRand = mulberry32(7731);
    function cr(a, b) { return a + (b - a) * cloudRand(); }
    for (var cli = 0; cli < CONFIG.cloudCount; cli++) {
      var lane = CLOUD_LANES[cli % CLOUD_LANES.length];
      var variant = cli % cloudMaterials.length;
      var sprite = new THREE.Sprite(cloudMaterials[variant]);
      sprite.renderOrder = 3;
      scene.add(sprite);
      clouds.push({
        mesh: sprite,
        variant: variant,
        lane: cli % CLOUD_LANES.length,
        x: lane[0] + cr(-5, 5),
        y: lane[1] + cr(-1.4, 1.4),
        relZ: lane[2] + cr(-6, 6),
        size: lane[3] + cr(-1.2, 1.2),
        drift: cr(0.24, 0.5),
        vx: cr(-0.26, 0.3),
        bob: cr(0, Math.PI * 2),
        rot: cr(-0.08, 0.08)
      });
    }
    function respawnCloud(cloud) {
      var lane = CLOUD_LANES[cloud.lane];
      var variant = Math.floor(cloudRand() * cloudMaterials.length);
      cloud.variant = variant;
      cloud.mesh.material = cloudMaterials[variant];
      cloud.x = lane[0] + cr(-8, 8);
      cloud.y = lane[1] + cr(-1.8, 1.8);
      cloud.relZ = lane[2] + cr(0, 24);
      cloud.size = lane[3] + cr(-1.2, 1.2);
      cloud.drift = cr(0.24, 0.5);
      cloud.vx = cr(-0.26, 0.3);
      cloud.rot = cr(-0.08, 0.08);
    }
    function updateClouds(dt, time) {
      for (var i = 0; i < clouds.length; i++) {
        var cloud = clouds[i];
        cloud.relZ -= cloud.drift * dt;
        cloud.x += cloud.vx * dt;
        if (cloud.relZ < 96 || Math.abs(cloud.x) > 96) respawnCloud(cloud);
        var scale = cloud.size * (0.95 + 0.05 * Math.sin(cloud.bob + time * 0.08));
        cloud.mesh.scale.set(scale, scale * cloudAspect[cloud.variant], 1);
        cloud.mesh.position.set(
          cloud.x,
          cloud.y + Math.sin(cloud.bob + time * 0.13) * 0.4,
          camera.position.z + cloud.relZ
        );
      }
    }

    /* ============================================================
       屏幕空间金色星屑
       ============================================================ */
    var sparkleCtx = sparkleCanvas ? sparkleCanvas.getContext('2d') : null;
    var sparkleW = 1, sparkleH = 1;
    function makeSparkleSprites() {
      var star = document.createElement('canvas');
      star.width = star.height = 128;
      var sctx = star.getContext('2d');
      var halo = sctx.createRadialGradient(64, 64, 0, 64, 64, 62);
      halo.addColorStop(0, 'rgba(255,220,132,0.62)');
      halo.addColorStop(0.35, 'rgba(255,204,98,0.28)');
      halo.addColorStop(1, 'rgba(255,196,74,0)');
      sctx.fillStyle = halo;
      sctx.fillRect(0, 0, 128, 128);
      sctx.beginPath();
      sctx.moveTo(64, 7);
      sctx.quadraticCurveTo(70, 53, 120, 64);
      sctx.quadraticCurveTo(70, 75, 64, 121);
      sctx.quadraticCurveTo(58, 75, 8, 64);
      sctx.quadraticCurveTo(58, 53, 64, 7);
      sctx.closePath();
      var starGrad = sctx.createLinearGradient(22, 20, 108, 110);
      starGrad.addColorStop(0, '#fff7c8');
      starGrad.addColorStop(0.4, '#ffdb7d');
      starGrad.addColorStop(1, '#e7a236');
      sctx.fillStyle = starGrad;
      sctx.shadowColor = 'rgba(255,186,65,0.9)';
      sctx.shadowBlur = 11;
      sctx.fill();

      var five = document.createElement('canvas');
      five.width = five.height = 128;
      var fctx = five.getContext('2d');
      var fiveHalo = fctx.createRadialGradient(64, 64, 0, 64, 64, 62);
      fiveHalo.addColorStop(0, 'rgba(255,223,141,0.46)');
      fiveHalo.addColorStop(0.45, 'rgba(255,212,119,0.16)');
      fiveHalo.addColorStop(1, 'rgba(255,207,105,0)');
      fctx.fillStyle = fiveHalo;
      fctx.fillRect(0, 0, 128, 128);
      fctx.beginPath();
      for (var i = 0; i < 10; i++) {
        var ang = -Math.PI / 2 + (i * Math.PI) / 5;
        var rad = i % 2 === 0 ? 39 : 17;
        var px = 64 + Math.cos(ang) * rad;
        var py = 64 + Math.sin(ang) * rad;
        if (i === 0) fctx.moveTo(px, py);
        else fctx.lineTo(px, py);
      }
      fctx.closePath();
      fctx.lineJoin = 'round';
      fctx.fillStyle = starGrad;
      fctx.shadowColor = 'rgba(255,201,99,0.8)';
      fctx.shadowBlur = 9;
      fctx.fill();

      var mote = document.createElement('canvas');
      mote.width = mote.height = 64;
      var mctx = mote.getContext('2d');
      var mg = mctx.createRadialGradient(32, 32, 0, 32, 32, 31);
      mg.addColorStop(0, 'rgba(255,251,235,1)');
      mg.addColorStop(0.24, 'rgba(255,235,178,0.88)');
      mg.addColorStop(0.58, 'rgba(255,216,135,0.26)');
      mg.addColorStop(1, 'rgba(255,208,122,0)');
      mctx.fillStyle = mg;
      mctx.fillRect(0, 0, 64, 64);
      return { star: star, five: five, mote: mote };
    }
    var sprites = makeSparkleSprites();
    var sparkleRand = mulberry32(60391);
    function sr2(a, b) { return a + (b - a) * sparkleRand(); }
    var sparkles = [];
    var SPARKLE_COUNT = 46;
    for (var spi = 0; spi < SPARKLE_COUNT; spi++) {
      var mod = spi % 8;
      var type = mod === 5 ? 'mote' : mod === 2 || mod === 7 ? 'five' : 'star';
      var sizeFactor = type === 'mote' ? sr2(0.009, 0.019) : type === 'five' ? sr2(0.014, 0.026) : sr2(0.014, 0.032);
      sparkles.push({
        type: type,
        x: sparkleRand(),
        y: sr2(-0.02, 0.96),
        vx: sr2(-0.0032, 0.0032),
        vy: sr2(0.0036, 0.0115),
        sway: sr2(0.0013, 0.0042),
        swaySpeed: sr2(0.24, 0.52),
        phase: sr2(0, Math.PI * 2),
        rot: sr2(-0.7, 0.7),
        rotSpeed: sr2(-0.32, 0.32),
        twinkleSpeed: sr2(0.75, 1.65),
        sizeFactor: sizeFactor,
        size: sizeFactor * 600,
        alpha: sr2(0.48, 0.92) * (type === 'mote' ? 0.62 : 1)
      });
    }
    function resizeSparkleCanvas() {
      if (!sparkleCanvas || !sparkleCtx) return;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      sparkleW = Math.max(1, viewportW);
      sparkleH = Math.max(1, viewportH);
      sparkleCanvas.width = Math.round(sparkleW * dpr);
      sparkleCanvas.height = Math.round(sparkleH * dpr);
      sparkleCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var minDim = Math.min(sparkleW, sparkleH);
      for (var i = 0; i < sparkles.length; i++) sparkles[i].size = sparkles[i].sizeFactor * minDim;
    }
    function updateSparkles(dt, time) {
      if (!sparkleCtx) return;
      sparkleCtx.clearRect(0, 0, sparkleW, sparkleH);
      for (var i = 0; i < sparkles.length; i++) {
        var s = sparkles[i];
        s.y -= s.vy * dt;
        s.x += (s.vx + Math.sin(time * s.swaySpeed + s.phase) * s.sway) * dt;
        if (s.y < -0.06) { s.y = 1.06; s.x = Math.random(); }
        if (s.x < -0.06) s.x = 1.06;
        else if (s.x > 1.06) s.x = -0.06;
        var wave = 0.5 + 0.5 * Math.sin(time * s.twinkleSpeed + s.phase);
        var alpha = s.alpha * (0.28 + 0.72 * Math.pow(wave, 1.35));
        if (alpha < 0.02) continue;
        var size = s.size * (0.82 + 0.18 * wave);
        var sprite = sprites[s.type];
        sparkleCtx.save();
        sparkleCtx.globalAlpha = alpha;
        sparkleCtx.translate(s.x * sparkleW, s.y * sparkleH);
        sparkleCtx.rotate(s.rot + time * s.rotSpeed + Math.sin(time * 0.45 + s.phase) * 0.13);
        sparkleCtx.drawImage(sprite, -size / 2, -size / 2, size, size);
        sparkleCtx.restore();
      }
    }

    /* ============================================================
       标题骰子随机自转
       ============================================================ */
    var DICE_SPECS = [
      { key: 'hero', selector: '[data-die="hero"] .die-cube', rx: -17, ry: -29, rz: -4, weight: 2 },
      { key: 'red', selector: '.sat-red .die-cube', rx: -14, ry: 24, rz: -10, weight: 1 },
      { key: 'white', selector: '.sat-white .die-cube', rx: -12, ry: -28, rz: 8, weight: 1 }
    ];
    function danceTransform(item, addX, addY, scale, addZ) {
      return 'rotateX(' + (item.rx + addX) + 'deg) rotateY(' + (item.ry + addY) + 'deg) rotateZ(' +
        (item.rz + (addZ || 0)) + 'deg) scale(' + scale + ')';
    }
    var dice = [];
    for (var di = 0; di < DICE_SPECS.length; di++) {
      var spec = DICE_SPECS[di];
      var cube = document.querySelector(spec.selector);
      if (!cube) continue;
      var item = Object.assign({}, spec, { cube: cube, busy: false });
      item.rest = danceTransform(item, 0, 0, 1);
      cube.style.transform = item.rest;
      dice.push(item);
    }
    var nextSpinAt = performance.now() + 3300 + Math.random() * 1400;
    var lastSpinKey = '';
    function triggerSpin(force) {
      // v27：3D 骰子接管后由真正的 Three.js 骰子做翻转/弹跳动画；CSS 骰子仅作 WebGL 不可用时的回退
      if (dice3D) return dice3D.spin(force);
      if (!dice.length) return null;
      if (!spinEnabled && !force) return null;
      if (!force && performance.now() < nextSpinAt) return null;
      var weighted = [];
      for (var i = 0; i < dice.length; i++) {
        if (dice[i].key === lastSpinKey) continue;
        for (var w = 0; w < dice[i].weight; w++) weighted.push(dice[i]);
      }
      var pool = weighted.length ? weighted : dice;
      var chosen = pool[Math.floor(Math.random() * pool.length)];
      if (!chosen || chosen.busy) {
        if (!force) nextSpinAt = performance.now() + 500;
        return null;
      }
      lastSpinKey = chosen.key;
      chosen.busy = true;
      var isHero = chosen.key === 'hero';
      var duration = isHero ? 880 + Math.random() * 120 : 680 + Math.random() * 170;
      var frames;
      if (isHero) {
        frames = [
          { transform: danceTransform(chosen, 0, 0, 1), offset: 0 },
          { transform: danceTransform(chosen, -5, 132, 1.055, 3), offset: 0.34 },
          { transform: danceTransform(chosen, 3, 286, 1.03, -2), offset: 0.76 },
          { transform: danceTransform(chosen, 0, 360, 1), offset: 1 }
        ];
      } else {
        var flipX = Math.random() < 0.68 ? 360 : 0;
        var spinZ = Math.random() < 0.42 ? 360 : 0;
        frames = [
          { transform: danceTransform(chosen, 0, 0, 1), offset: 0 },
          { transform: danceTransform(chosen, flipX * 0.42, 150, 1.11, spinZ * 0.3), offset: 0.38 },
          { transform: danceTransform(chosen, flipX * 0.82, 292, 1.05, spinZ * 0.75), offset: 0.76 },
          { transform: danceTransform(chosen, flipX, 360, 1, spinZ), offset: 1 }
        ];
      }
      var anim = null;
      if (chosen.cube.animate) {
        anim = chosen.cube.animate(frames, {
          duration: duration,
          easing: 'cubic-bezier(0.33, 0.02, 0.2, 1)',
          fill: 'none'
        });
      }
      var finish = function () {
        chosen.busy = false;
        chosen.cube.style.transform = chosen.rest;
      };
      if (anim && anim.finished) anim.finished.then(finish).catch(finish);
      else setTimeout(finish, duration);
      nextSpinAt = performance.now() + 3000 + Math.random() * 2000;
      return chosen.key;
    }

    /* ============================================================
       v27：真正的 Three.js 3D 标题骰子
       - 复用主渲染器，在移轴后处理之后以屏幕像素坐标叠加渲染（不新建 WebGL 上下文）
       - 5 颗骰子全部是拉伸圆角立方体 + 倒角 + 立体圆点，主骰正面为 Canvas 贴图「骰」字
       - 支持漂浮、自转、抛起翻转 + 落地轻微回弹；切换页面/进入对局自动暂停
       ============================================================ */
    function createDice3D() {
      if (!THREE.MeshPhysicalMaterial || !renderer) return null;
      var dScene = new THREE.Scene();
      var dCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
      dCam.position.set(0, 0, 100);

      var hemi = new THREE.HemisphereLight(0xffffff, 0xb4c9d0, 0.96);
      dScene.add(hemi);
      var keyLight = new THREE.DirectionalLight(0xfff6e8, 1.26);
      keyLight.position.set(-2.6, 4.2, 7.5);
      dScene.add(keyLight);
      var fillLight2 = new THREE.DirectionalLight(0xc4e6f2, 0.56);
      fillLight2.position.set(4.2, -1.4, 5.2);
      dScene.add(fillLight2);
      var rimLight = new THREE.DirectionalLight(0xffffff, 0.34);
      rimLight.position.set(0.4, -3.2, -4.0);
      dScene.add(rimLight);

      // 单位尺寸（边长 1）的圆角立方体：圆角方形拉伸 + 四周倒角
      function makeDieGeometry() {
        var bevel = 0.105;
        var shape = new THREE.Shape();
        roundedRectShape(shape, -0.5 + bevel, -0.5 + bevel, 1 - bevel * 2, 1 - bevel * 2, 0.17);
        var geo = new THREE.ExtrudeGeometry(shape, {
          depth: 1 - bevel * 2,
          steps: 1,
          bevelEnabled: true,
          bevelThickness: bevel,
          bevelSize: bevel,
          bevelOffset: 0,
          bevelSegments: 4,
          curveSegments: 6
        });
        geo.translate(0, 0, -(1 - bevel * 2) / 2);
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
        return geo;
      }
      var dieGeo = makeDieGeometry();

      var PIP_LAYOUTS = {
        1: [[0, 0]],
        2: [[-1, -1], [1, 1]],
        3: [[-1, 1], [0, 0], [1, -1]],
        4: [[-1, 1], [1, 1], [-1, -1], [1, -1]],
        5: [[-1, 1], [1, 1], [0, 0], [-1, -1], [1, -1]],
        6: [[-1, 1], [-1, 0], [-1, -1], [1, 1], [1, 0], [1, -1]]
      };
      var FACE_NORMALS = {
        front: [0, 0, 1], back: [0, 0, -1], right: [1, 0, 0],
        left: [-1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0]
      };
      function mapFacePoint(face, u, v, plane) {
        if (face === 'front') return [u, v, plane];
        if (face === 'back') return [-u, v, -plane];
        if (face === 'right') return [plane, v, -u];
        if (face === 'left') return [-plane, v, u];
        if (face === 'top') return [u, plane, -v];
        return [u, -plane, v];
      }
      // 把一颗骰子的所有圆点合并为一个 BufferGeometry（一次绘制调用）
      function buildPipsGeometry(faceNums) {
        var pos = [];
        var nor = [];
        var R = 0.084;
        var OFF = 0.255;
        var PLANE = 0.5 + 0.003;
        var SEG = 18;
        var faces = ['front', 'back', 'right', 'left', 'top', 'bottom'];
        for (var fi = 0; fi < faces.length; fi++) {
          var face = faces[fi];
          var num = faceNums[face] || 0;
          if (!num) continue;
          var pts = PIP_LAYOUTS[num];
          var n = FACE_NORMALS[face];
          for (var pi = 0; pi < pts.length; pi++) {
            var cu = pts[pi][0] * OFF;
            var cv = pts[pi][1] * OFF;
            var c = mapFacePoint(face, cu, cv, PLANE);
            for (var s = 0; s < SEG; s++) {
              var a0 = (s / SEG) * Math.PI * 2;
              var a1 = ((s + 1) / SEG) * Math.PI * 2;
              var p0 = mapFacePoint(face, cu + Math.cos(a0) * R, cv + Math.sin(a0) * R, PLANE);
              var p1 = mapFacePoint(face, cu + Math.cos(a1) * R, cv + Math.sin(a1) * R, PLANE);
              pos.push(c[0], c[1], c[2], p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
              for (var k = 0; k < 3; k++) nor.push(n[0], n[1], n[2]);
            }
          }
        }
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        geo.computeBoundingSphere();
        return geo;
      }

      function makeGlyphTexture() {
        var c = document.createElement('canvas');
        c.width = 256;
        c.height = 256;
        var ctx = c.getContext('2d');
        function paint() {
          ctx.clearRect(0, 0, 256, 256);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.font = '900 192px "TownTitle", "STHupo", "华文琥珀", "Noto Serif SC", "KaiTi", "Microsoft YaHei", serif';
          ctx.lineWidth = 5;
          ctx.strokeStyle = 'rgba(201, 68, 35, 0.42)';
          ctx.strokeText('骰', 128, 136);
          ctx.fillStyle = '#ff6b4a';
          ctx.fillText('骰', 128, 136);
        }
        paint();
        var tex = new THREE.CanvasTexture(c);
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = Math.min(4, maxAniso || 1);
        if (document.fonts && document.fonts.load) {
          try {
            document.fonts.load('900 192px "TownTitle"', '骰').then(function () {
              paint();
              tex.needsUpdate = true;
            }).catch(function () {});
          } catch (e) {}
        }
        return tex;
      }

      var FACE_NUMS = {
        hero: { front: 0, back: 6, right: 3, left: 4, top: 5, bottom: 2 },
        red: { front: 5, back: 2, right: 3, left: 4, top: 1, bottom: 6 },
        white: { front: 3, back: 4, right: 2, left: 5, top: 6, bottom: 1 }
      };
      var LOOKS = {
        hero: {
          selector: '[data-die="hero"] .die-scene', body: 0xfffdf5, pip: 0x223c38, scale: 0.98,
          rx: -0.28, ry: -0.5, rz: -0.06, phase: 0.2, floatAmp: 0.026, floatSpeed: 1.1, weight: 2, glyph: true
        },
        red: {
          selector: '[data-die="red"] .die-scene', body: 0xff6b4a, pip: 0xfffdf5, scale: 1.03,
          rx: -0.24, ry: 0.42, rz: -0.17, phase: 1.7, floatAmp: 0.075, floatSpeed: 1.5, weight: 1
        },
        white: {
          selector: '[data-die="white"] .die-scene', body: 0xfffdf5, pip: 0x19a794, scale: 1.03,
          rx: -0.22, ry: -0.48, rz: 0.14, phase: 3.1, floatAmp: 0.068, floatSpeed: 1.36, weight: 1
        }
      };
      function makeContactShadowTexture() {
        var cv = document.createElement('canvas');
        cv.width = 128;
        cv.height = 64;
        var ctx = cv.getContext('2d');
        ctx.save();
        ctx.scale(1, 0.5);
        var g = ctx.createRadialGradient(64, 64, 3, 64, 64, 61);
        g.addColorStop(0, 'rgba(16, 54, 48, 0.58)');
        g.addColorStop(0.42, 'rgba(16, 54, 48, 0.3)');
        g.addColorStop(0.78, 'rgba(16, 54, 48, 0.08)');
        g.addColorStop(1, 'rgba(16, 54, 48, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 128);
        ctx.restore();
        var tex = new THREE.CanvasTexture(cv);
        tex.generateMipmaps = false;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        return tex;
      }
      var glyphTex = makeGlyphTexture();
      var shadowTex = makeContactShadowTexture();
      var diceList = [];
      var keys = ['hero', 'red', 'white'];
      for (var ki = 0; ki < keys.length; ki++) {
        var k = keys[ki];
        var look = LOOKS[k];
        var anchor = document.querySelector(look.selector);
        if (!anchor) continue;
        var group = new THREE.Group();
        var pivot = new THREE.Group();
        group.add(pivot);
        var bodyMat = new THREE.MeshPhysicalMaterial({
          color: look.body,
          roughness: 0.36,
          metalness: 0.02,
          clearcoat: 0.55,
          clearcoatRoughness: 0.3,
          reflectivity: 0.45
        });
        var bodyMesh = new THREE.Mesh(dieGeo, bodyMat);
        pivot.add(bodyMesh);
        var pipMat = new THREE.MeshStandardMaterial({
          color: look.pip,
          roughness: 0.3,
          metalness: 0.02,
          side: THREE.DoubleSide
        });
        var pipMesh = new THREE.Mesh(buildPipsGeometry(FACE_NUMS[k]), pipMat);
        pivot.add(pipMesh);
        if (look.glyph) {
          var glyphMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(0.82, 0.82),
            new THREE.MeshBasicMaterial({
              map: glyphTex,
              transparent: true,
              depthWrite: false,
              toneMapped: false,
              side: THREE.DoubleSide
            })
          );
          glyphMesh.position.set(0, -0.02, 0.508);
          glyphMesh.renderOrder = 2;
          pivot.add(glyphMesh);
        }
        dScene.add(group);
        var shadowMesh = null;
        if (look.glyph) {
          shadowMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(1, 1),
            new THREE.MeshBasicMaterial({
              map: shadowTex,
              transparent: true,
              opacity: 0.88,
              depthWrite: false,
              toneMapped: false
            })
          );
          shadowMesh.renderOrder = -1;
          dScene.add(shadowMesh);
        }
        diceList.push({
          key: k,
          look: look,
          anchor: anchor,
          group: group,
          pivot: pivot,
          shadow: shadowMesh,
          baseX: 0,
          baseY: 0,
          sizePx: 0,
          spinT: -1,
          preDur: 0.14,
          airDur: 0.8,
          landDur: 0.48,
          spinAxis: 'x',
          spinDir: 1,
          spinKind: 'tilt'
        });
      }
      if (!diceList.length) return null;

      // 手机竖屏整页旋转后，用本地画布坐标重新映射屏幕坐标
      function layout() {
        var vw = viewportW || rootEl.clientWidth || window.innerWidth || 1;
        var vh = viewportH || rootEl.clientHeight || window.innerHeight || 1;
        dCam.left = -vw / 2;
        dCam.right = vw / 2;
        dCam.top = vh / 2;
        dCam.bottom = -vh / 2;
        dCam.updateProjectionMatrix();
        var canvasRect = canvas.getBoundingClientRect();
        var lw = rootEl.clientWidth || vw;
        var lh = rootEl.clientHeight || vh;
        var rotated = Math.abs(canvasRect.width - lw) > 3 && Math.abs(canvasRect.height - vh) > 3;
        for (var i = 0; i < diceList.length; i++) {
          var die = diceList[i];
          var r = die.anchor.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          var sx = (r.left + r.right) / 2 - canvasRect.left;
          var sy = (r.top + r.bottom) / 2 - canvasRect.top;
          var cx, cy;
          if (!rotated) {
            cx = sx;
            cy = sy;
          } else {
            // 竖屏整页顺时针旋转 90°：本地 (u, v) → 屏幕 (Hc - v, u)
            cx = sy;
            cy = lh - sx;
          }
          die.baseX = cx - vw / 2;
          die.baseY = vh / 2 - cy;
          die.sizePx = Math.max(r.width, r.height) * die.look.scale;
          die.group.position.set(die.baseX, die.baseY, 0);
          die.group.scale.set(Math.max(1, die.sizePx), Math.max(1, die.sizePx), Math.max(1, die.sizePx));
          if (die.shadow) {
            die.shadow.position.set(die.baseX, die.baseY - die.sizePx * 0.58, 0);
            die.shadow.scale.set(die.sizePx * 1.06, die.sizePx * 0.5, 1);
          }
        }
      }

      var nextSpinAt = performance.now() + 2200;
      var lastSpinKey = '';
      var spunCount = 0;
      function spin(force) {
        if (!force && (!spinEnabled || performance.now() < nextSpinAt)) return null;
        var pool = [];
        for (var i = 0; i < diceList.length; i++) {
          var d = diceList[i];
          if (d.spinT >= 0) continue;
          if (force && typeof force === 'string' && d.key !== force) continue;
          if (!force && d.key === lastSpinKey) continue;
          for (var w = 0; w < d.look.weight; w++) pool.push(d);
        }
        if (!pool.length) {
          if (!force) nextSpinAt = performance.now() + 420;
          return null;
        }
        var chosen = pool[Math.floor(Math.random() * pool.length)];
        var isHero = chosen.key === 'hero';
        chosen.spinKind = isHero ? 'hero' : 'tilt';
        // 物理分阶段：下压蓄力 → 抛物线腾空翻转 → 落地挤压/小弹跳衰减
        chosen.preDur = isHero ? 0.16 : 0.12;
        chosen.airDur = isHero ? 0.86 : 0.62 + Math.random() * 0.12;
        chosen.landDur = isHero ? 0.52 : 0.44;
        if (isHero) {
          chosen.spinAxis = 'x';
          chosen.spinDir = 1;
        } else {
          var r = Math.random();
          chosen.spinAxis = r < 0.45 ? 'x' : (r < 0.8 ? 'y' : 'z');
          chosen.spinDir = Math.random() < 0.5 ? 1 : -1;
        }
        chosen.spinT = 0;
        lastSpinKey = chosen.key;
        spunCount++;
        nextSpinAt = performance.now() + 2500 + Math.random() * 1800;
        return chosen.key;
      }
      function update(dt, time) {
        for (var i = 0; i < diceList.length; i++) {
          var die = diceList[i];
          var look = die.look;
          if (!die.sizePx) continue;
          var size = die.sizePx;
          // 轻微悬浮不改变朝向，叠加在物理动画之下
          var floatY = Math.sin(time * look.floatSpeed + look.phase) * look.floatAmp * size;
          var rx = look.rx + Math.sin(time * 0.82 + look.phase) * 0.03;
          var ry = look.ry + Math.sin(time * 0.64 + look.phase * 1.31) * 0.05;
          var rz = look.rz + Math.sin(time * 0.71 + look.phase * 0.73) * 0.02;
          var yOff = -floatY;
          var sx = 1;
          var sy = 1;
          var lift = 0; // 0..1 腾空程度，驱动地面接触阴影
          if (die.spinT >= 0) {
            die.spinT += dt;
            var t = die.spinT;
            var pre = die.preDur;
            var air = die.airDur;
            var land = die.landDur;
            var total = pre + air + land;
            if (t < pre) {
              // 蓄力下蹲：沿屏幕向下压 3~6px，横向鼓、纵向扁，为起跳蓄势
              var pu = t / pre;
              var press = Math.sin(Math.PI * 0.5 * pu);
              yOff -= press * 0.055 * size;
              sx *= 1 + 0.075 * press;
              sy *= 1 - 0.12 * press;
              rx += -0.08 * press;
              rz += 0.02 * press * die.spinDir;
            } else if (t < pre + air) {
              // 腾空阶段：向上抛物线（屏幕向上 = 世界 Y 正方向），初速快、顶点慢、落地前加速
              var u = (t - pre) / air;
              var arc = Math.sin(Math.PI * u);
              var hMax = die.spinKind === 'hero' ? 0.46 : 0.34;
              yOff += arc * hMax * size;
              lift = arc;
              // 拉伸跟随竖直速度：起跳/下落瞬间略拉长，顶点恢复
              var vel = Math.abs(1 - 2 * u);
              var stretch = 0.062 * vel * (0.55 + 0.45 * arc);
              sx *= 1 - stretch * 0.5;
              sy *= 1 + stretch;
              // 起跳快、落地前收住（easeOut 让翻转在最高点附近基本完成，落点朝向准确）
              var turnEase = 1 - Math.pow(1 - u, 2.3);
              var turns = Math.PI * 2;
              if (die.spinKind === 'hero') {
                rx += turns * turnEase;
                ry += Math.sin(Math.PI * u) * 0.42;
                rz += Math.sin(Math.PI * 2 * u) * 0.07;
              } else {
                var turn = turns * turnEase * die.spinDir;
                if (die.spinAxis === 'x') rx += turn;
                else if (die.spinAxis === 'y') ry += turn;
                else rz += turn;
                rz += Math.sin(Math.PI * u) * 0.14 * die.spinDir;
                if (die.spinAxis !== 'x') rx += Math.sin(Math.PI * u) * 0.12;
              }
            } else {
              // 落地阶段：阻尼挤压-回弹振荡 + 一两次逐渐减小的弹跳
              var v = Math.min(1, (t - pre - air) / land);
              var damp = Math.exp(-4.6 * v);
              var sq = Math.cos(v * Math.PI * 3.2) * damp;
              sx *= 1 + 0.145 * sq;
              sy *= 1 - 0.185 * sq;
              var hopWave = Math.abs(Math.sin(v * Math.PI * 2.15));
              var hop = hopWave * Math.exp(-4.0 * v) * 0.115 * size;
              yOff += hop;
              lift = hop / (size * 0.34);
              rz += Math.sin(v * Math.PI * 3.0) * damp * 0.055 * die.spinDir;
              rx += Math.sin(v * Math.PI * 2.1) * damp * 0.018;
            }
            if (t >= total) die.spinT = -1;
          }
          // 物理极限：避免挤压过度变形
          sx = Math.max(0.82, Math.min(1.18, sx));
          sy = Math.max(0.8, Math.min(1.2, sy));
          die.group.position.set(die.baseX, die.baseY + yOff, 0);
          die.group.scale.set(size * sx, size * sy, size * sx);
          die.pivot.rotation.set(rx, ry, rz);
          if (die.shadow) {
            var airFrac = Math.max(0, Math.min(1, lift));
            var shrink = 1 - 0.28 * airFrac;
            die.shadow.position.set(die.baseX, die.baseY - size * 0.58, 0);
            die.shadow.scale.set(size * 1.06 * shrink, size * 0.5 * shrink, 1);
            die.shadow.material.opacity = 0.88 * (1 - 0.56 * airFrac);
          }
        }
      }

      document.body.classList.add('dice3d-ready');
      return {
        scene: dScene,
        camera: dCam,
        dice: diceList,
        layout: layout,
        update: update,
        spin: spin,
        getState: function () {
          return {
            ready: true,
            count: diceList.length,
            spun: spunCount,
            meshes: diceList.length,
            dice: diceList.map(function (d) {
              return { key: d.key, x: +d.baseX.toFixed(1), y: +d.baseY.toFixed(1), size: +d.sizePx.toFixed(1) };
            })
          };
        }
      };
    }
    var dice3D = createDice3D();
    if (dice3D) {
      // 提前把骰子材质/着色器编译好，避免加载层淡出后首次出现骰子时卡一下
      try {
        dice3D.layout();
        renderer.compile(dice3D.scene, dice3D.camera);
      } catch (e) {}
    }

    /* ============================================================
       尺寸、循环与自适应画质
       ============================================================ */
    var viewportW = 1;
    var viewportH = 1;
    var quality = {
      targetDpr: Math.min(window.devicePixelRatio || 1, CONFIG.maxDpr),
      currentDpr: Math.min(window.devicePixelRatio || 1, CONFIG.maxDpr),
      frames: 0,
      accum: 0,
      fps: 60,
      lowStreak: 0
    };
    quality.currentDpr = quality.targetDpr;

    function applyRendererSize() {
      var w = rootEl ? (rootEl.clientWidth || rootEl.offsetWidth) : 0;
      var h = rootEl ? (rootEl.clientHeight || rootEl.offsetHeight) : 0;
      if (!w || !h) {
        w = window.innerWidth;
        h = window.innerHeight;
      }
      viewportW = Math.max(1, Math.round(w));
      viewportH = Math.max(1, Math.round(h));
      renderer.setPixelRatio(quality.currentDpr);
      renderer.setSize(viewportW, viewportH, false);
      var pixelW = Math.max(2, Math.round(viewportW * quality.currentDpr));
      var pixelH = Math.max(2, Math.round(viewportH * quality.currentDpr));
      renderTarget.setSize(pixelW, pixelH);
      camera.aspect = viewportW / viewportH;
      camera.updateProjectionMatrix();
      postMaterial.uniforms.uAspect.value = viewportW / viewportH;
      postMaterial.uniforms.uMaxBlur.value = viewportW < 760 ? 0.010 : 0.0115;
      resizeSparkleCanvas();
      if (dice3D) dice3D.layout();
    }

    var resizeQueued = false;
    function queueResize() {
      if (resizeQueued) return;
      resizeQueued = true;
      requestAnimationFrame(function () {
        resizeQueued = false;
        applyRendererSize();
      });
    }
    window.addEventListener('resize', queueResize, { passive: true });
    window.addEventListener('orientationchange', function () { setTimeout(queueResize, 160); }, { passive: true });
    if (document.body) {
      // 从对局返回大厅时，布局可能刚刚恢复
      var observer = new MutationObserver(function () {
        if (document.body.classList.contains('mode-lobby')) queueResize();
      });
      observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    applyRendererSize();

    var elapsed = 0;
    var lastTime = performance.now();
    var bootTime = performance.now();
    var frameCount = 0;
    var rebases = 0;
    var firstFrameRendered = false;
    var loaderRevealed = false;
    // 等网页字体就绪后再揭幕（最多等 1.5s），避免加载层淡出瞬间标题换字重排造成卡顿
    var fontsSettled = !(document.fonts && document.fonts.ready);
    if (document.fonts && document.fonts.ready) {
      try {
        document.fonts.ready.then(function () {
          fontsSettled = true;
          if (dice3D) dice3D.layout();
          document.body.classList.add('title-fonts-ready');
        }).catch(function () { fontsSettled = true; });
      } catch (e) {
        fontsSettled = true;
      }
      setTimeout(function () { fontsSettled = true; }, 1500);
    }
    var hudAccum = 0;
    var lastDrawCalls = 0;
    var lastTris = 0;

    function rebaseWorld() {
      var shift = CONFIG.rebaseAt;
      camera.position.z -= shift;
      frontZ -= shift;
      for (var i = 0; i < chunks.length; i++) {
        chunks[i].z -= shift;
        chunks[i].group.position.z = chunks[i].z;
      }
      rebases++;
    }

    function updateEnvironment() {
      var camZ = camera.position.z;
      sky.position.copy(camera.position);
      sunSprite.position.set(76, camera.position.y + 52, camZ + 102);
      sun.position.set(32, 54, camZ + 56);
      sun.target.position.set(0, 0, camZ + 26);
      sun.target.updateMatrixWorld();
      fillLight.position.set(-32, 20, camZ + 18);
      fillLight.target.position.set(0, 1, camZ + 36);
      fillLight.target.updateMatrixWorld();
    }

    function updateQuality(realDt) {
      quality.frames++;
      quality.accum += realDt;
      if (!adaptiveEnabled) {
        if (quality.accum >= 1.0) {
          quality.fps = quality.frames / quality.accum;
          quality.frames = 0;
          quality.accum = 0;
        }
        return;
      }
      if (quality.accum >= 1.5) {
        var fps = quality.frames / quality.accum;
        quality.fps = fps;
        quality.frames = 0;
        quality.accum = 0;
        if (performance.now() - bootTime > 1400) {
          if (fps < 45) {
            quality.lowStreak++;
            if (quality.lowStreak >= 1 && quality.currentDpr > 0.64) {
              // 逐级降低内部渲染分辨率（下限 0.62），保持交互流畅
              quality.currentDpr = Math.max(0.62, quality.currentDpr - 0.18);
              quality.lowStreak = 0;
              applyRendererSize();
            }
          } else {
            quality.lowStreak = 0;
          }
        }
      }
    }

    function updateDebugHud(dt) {
      if (!debugMode || !debugHud) return;
      debugHud.hidden = false;
      debugHud.style.cssText = 'position:fixed;left:10px;top:10px;z-index:2500;padding:10px 12px;border-radius:10px;background:rgba(10,32,26,.78);color:#f4ecd8;font:11px/1.55 Consolas,monospace;white-space:pre;pointer-events:none;';
      hudAccum += dt;
      if (hudAccum < 0.25) return;
      hudAccum = 0;
      var cx = camera.position.x.toFixed(1), cz = camera.position.z.toFixed(1);
      debugHud.textContent =
        'FPS      ' + quality.fps.toFixed(1) + '\n' +
        'DPR      ' + quality.currentDpr.toFixed(2) + '  (' + renderer.domElement.width + '×' + renderer.domElement.height + ')\n' +
        'VIEW     ' + viewportW + '×' + viewportH + '\n' +
        'CAMERA   x' + cx + ' z' + cz + '\n' +
        'CHUNKS   ' + chunks.length + '  recycles ' + recycles + '\n' +
        'SERIAL   ' + serialCounter + '  rebases ' + rebases + '\n' +
        'DRAW     ' + lastDrawCalls + ' calls  ' + lastTris + ' tris\n' +
        'GEOM/TEX ' + renderer.info.memory.geometries + ' / ' + renderer.info.memory.textures;
    }

    function getState() {
      return {
        cameraZ: camera.position.z,
        cameraY: camera.position.y,
        cameraFov: camera.fov,
        cameraRotX: camera.rotation.x,
        cameraRotY: camera.rotation.y,
        cameraRotZ: camera.rotation.z,
        viewportW: viewportW,
        viewportH: viewportH,
        serial: serialCounter,
        recycles: recycles,
        rebases: rebases,
        fps: quality.fps,
        dpr: quality.currentDpr,
        drawCalls: lastDrawCalls,
        triangles: lastTris,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        chunks: chunks.length,
        clouds: clouds.length,
        housesPool: chunks.length * HOUSES_PER_CHUNK,
        tiltShift: {
          focus: postMaterial.uniforms.uFocus.value,
          band: postMaterial.uniforms.uBand.value,
          maxBlur: postMaterial.uniforms.uMaxBlur.value
        },
        spins: dice.map(function (d) { return d.key; }),
        dice3d: dice3D ? dice3D.getState() : null,
        loaderHidden: loader ? loader.classList.contains('is-hidden') : true,
        loaderDone: loader ? loader.classList.contains('is-done') : true,
        ready: firstFrameRendered
      };
    }

    var townDebug = {
      config: CONFIG,
      camera: camera,
      scene: scene,
      renderer: renderer,
      chunks: chunks,
      clouds: clouds,
      postMaterial: postMaterial,
      dice3d: dice3D,
      spinDie: function () { return triggerSpin(true); },
      getState: getState,
      resize: queueResize
    };
    window.__TOWN__ = townDebug;

    function tick(now) {
      requestAnimationFrame(tick);
      var rawDt = (now - lastTime) / 1000;
      lastTime = now;
      // 只在首页大厅场景显示时渲染；进入对局后暂停，避免两个 WebGL 场景同时跑
      if (!document.body || !document.body.classList.contains('mode-lobby') || document.hidden) {
        return;
      }
      var dt = Math.min(Math.max(rawDt, 0), 0.05);
      elapsed += dt;
      frameCount++;

      camera.position.z += CONFIG.cameraSpeed * dt;
      if (camera.position.z > CONFIG.rebaseAt) rebaseWorld();

      updateChunks();
      updateClouds(dt, elapsed);
      updateEnvironment();
      updateSparkles(dt, elapsed);
      triggerSpin(false);

      // 第一遍：渲染小镇到离屏纹理（阴影贴图每两帧刷新一次，渲染开销减半）
      if ((frameCount & 1) === 1) renderer.shadowMap.needsUpdate = true;
      renderer.setRenderTarget(renderTarget);
      renderer.render(scene, camera);
      var info = renderer.info.render;
      lastDrawCalls = info.calls;
      lastTris = info.triangles;
      // 第二遍：移轴景深 / 色调后处理到屏幕
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCamera);

      // 第三遍：3D 标题骰子（复用主渲染器、清深度后按屏幕像素坐标叠加）
      if (dice3D) {
        dice3D.update(dt, elapsed);
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(dice3D.scene, dice3D.camera);
        renderer.autoClear = true;
      }

      if (!firstFrameRendered) firstFrameRendered = true;
      // 至少完整渲染两帧且字体就绪后再揭幕，让首次着色器编译/布局全部发生在加载层后面
      if (!loaderRevealed && frameCount >= 2 && fontsSettled) {
        loaderRevealed = true;
        hideLoaderNow();
        setTimeout(function () { if (dice3D) dice3D.layout(); }, 120);
      }
      updateQuality(Math.min(Math.max(rawDt, 0), 0.5));
      updateDebugHud(dt);
    }

    updateEnvironment();
    requestAnimationFrame(tick);

    return townDebug;
  }
})();
