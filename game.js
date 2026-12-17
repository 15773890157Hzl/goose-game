/* 藏起来的大鹅 — Three.js 3D 消除小游戏
 * 写实风：俯视黑锅 + 木质案板/柴火场景 + 物理堆叠食材。
 * 所有模型、贴图、音效均由代码程序化生成，不使用任何外部素材。
 */
(function () {
  'use strict';

  // ===========================================================================
  // helpers
  // ===========================================================================
  const $ = (sel) => document.querySelector(sel);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));
  const isCoarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const params = new URLSearchParams(location.search);
  if (THREE.ColorManagement) THREE.ColorManagement.legacyMode = false;

  function shuffleArr(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }
  function hexToRgb(hex) {
    const n = parseInt(hex.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function shade(hex, amt) {
    const c = hexToRgb(hex);
    const f = (v) => Math.max(0, Math.min(255, Math.round(v + amt)));
    return `rgb(${f(c[0])},${f(c[1])},${f(c[2])})`;
  }
  function withAlpha(hex, a) {
    const c = hexToRgb(hex);
    return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  }

  // ===========================================================================
  // elements
  // ===========================================================================
  const stageEl = $('#stage');
  const bottomEl = $('#bottom');
  const canvas = $('#game-canvas');
  const overlayEl = $('#overlay');
  const overlayCard = $('#overlay-card');
  const trayEl = $('#tray');
  const toastEl = $('#toast');
  const levelChip = $('#levelChip');
  const remainChip = $('#remainChip');
  const timeChip = $('#timeChip');
  const btnPause = $('#btn-pause');
  const btnHint = $('#btn-hint');
  const btnUndo = $('#btn-undo');
  const btnShuffle = $('#btn-shuffle');
  const btnRestart = $('#btn-restart');
  const btnSound = $('#btn-sound');
  const badgeHint = $('#badge-hint');
  const badgeUndo = $('#badge-undo');
  const badgeShuffle = $('#badge-shuffle');
  const soundIcon = $('#soundIcon');

  // ===========================================================================
  // game constants
  // ===========================================================================
  const SLOT_COUNT = 7;
  const ITEM_SCALE = 1.34;
  const WOK_FLOOR = 0.04;       // inner bottom height
  const WOK_RIM_R = 2.55;       // inner radius at the rim
  const WOK_RIM_Y = 0.66;       // inner height at the rim
  const PHYS = { g: -16.5, rest: 0.1, sleepV: 0.22, sleepT: 0.42 };
  const SPAWN_R = [2.15, 1.9, 1.55, 1.15];
  const SHAKE_DUR = 0.8;
  const SHAKE_AMP = 0.055;
  let shakeAmpCur = SHAKE_AMP;
  let shakeDurCur = SHAKE_DUR;
  const GOOSE_WIN_SCALE = 1.34;

  function wokSurfaceY(r) {
    // flat-ish wok bottom (items spread out) with a steep curved wall near the rim
    const t = clamp((r - 1.75) / (WOK_RIM_R - 1.75), 0, 1);
    return WOK_FLOOR + (WOK_RIM_Y - WOK_FLOOR) * t * t;
  }

  // ===========================================================================
  // WebAudio sound effects
  // ===========================================================================
  const Sound = {
    ctx: null,
    enabled: true,
    ensure() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { this.ctx = new AC(); } catch (e) { return null; }
      }
      if (this.ctx.state === 'suspended') { try { this.ctx.resume(); } catch (e) {} }
      return this.ctx;
    },
    tone(freq, dur = 0.12, type = 'sine', vol = 0.08, delay = 0, slideTo = null) {
      if (!this.enabled) return;
      const ctx = this.ensure();
      if (!ctx) return;
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.04);
    },
    pick() { this.tone(620, 0.09, 'triangle', 0.07, 0, 880); },
    clear() { [784, 988, 1319].forEach((f, i) => this.tone(f, 0.17, 'sine', 0.085, i * 0.055)); },
    deny() { this.tone(170, 0.16, 'sawtooth', 0.045, 0, 110); },
    undo() { this.tone(520, 0.1, 'sine', 0.05, 0, 360); },
    shuffle() { [300, 380, 460, 560].forEach((f, i) => this.tone(f, 0.09, 'triangle', 0.045, i * 0.045, f + 80)); },
    hint() { this.tone(880, 0.12, 'sine', 0.06); this.tone(1175, 0.16, 'sine', 0.05, 0.09); },
    click() { this.tone(520, 0.05, 'square', 0.025); },
    lose() { [392, 330, 262].forEach((f, i) => this.tone(f, 0.28, 'triangle', 0.08, i * 0.16)); },
    win() {
      [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.42, 'sine', 0.1, i * 0.11));
      [523, 659, 784].forEach((f) => this.tone(f, 0.9, 'sine', 0.03, 0.55));
    }
  };

  // ===========================================================================
  // renderer / scene / camera
  // ===========================================================================
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (err) {
    overlayEl.className = 'overlay';
    overlayCard.innerHTML = '<h1>😢 无法启动 3D</h1><p class="subtitle">当前浏览器不支持 WebGL，请换用 Chrome / Edge 或更新显卡驱动。</p>';
    return;
  }
  renderer.setClearColor(0xb7a88d, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.86;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  camera.up.set(0, 0, -1);
  const camDir = new THREE.Vector3(0, 1, 0.1).normalize();
  const camTarget = new THREE.Vector3(0, 0.55, 0.6);
  const topPos = new THREE.Vector3();
  let baseDist = 16;
  let parallaxX = 0;
  let parallaxY = 0;
  const raycaster = new THREE.Raycaster();
  const ndcVec = new THREE.Vector2();
  const _v = new THREE.Vector3();
  const _v2 = new THREE.Vector3();
  const _axis = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _right = new THREE.Vector3(1, 0, 0);
  const _screenDown = new THREE.Vector3(0, 0, 1);
  const _upFront = new THREE.Vector3(0, 1, 0);

  const WIN_POS = new THREE.Vector3(0, 3.1, 7.7);
  const WIN_TARGET = new THREE.Vector3(0, 1.32, 0.1);
  const winFromPos = new THREE.Vector3();
  const winFromTarget = new THREE.Vector3();
  const _lookAt = new THREE.Vector3();
  let camMode = 'top';
  let winT = 0;

  // ---------------------------------------------------------------------------
  // environment map (procedural warm daylight)
  // ---------------------------------------------------------------------------
  function makeEnvTexture() {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 512;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, '#cfc5b4'); g.addColorStop(0.42, '#b3a58e'); g.addColorStop(0.52, '#6f604a'); g.addColorStop(1, '#2c2318');
    x.fillStyle = g; x.fillRect(0, 0, 1024, 512);
    let rg = x.createRadialGradient(210, 120, 8, 210, 120, 270);
    rg.addColorStop(0, 'rgba(255,250,235,0.95)'); rg.addColorStop(0.35, 'rgba(255,240,210,0.7)'); rg.addColorStop(1, 'rgba(255,240,210,0)');
    x.fillStyle = rg; x.fillRect(0, 0, 1024, 512);
    rg = x.createRadialGradient(820, 170, 8, 820, 170, 210);
    rg.addColorStop(0, 'rgba(255,236,200,0.55)'); rg.addColorStop(1, 'rgba(255,236,200,0)');
    x.fillStyle = rg; x.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 40; i++) {
      x.fillStyle = `rgba(255,245,225,${0.03 + Math.random() * 0.06})`;
      x.beginPath(); x.arc(Math.random() * 1024, 60 + Math.random() * 180, 20 + Math.random() * 60, 0, 6.3); x.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.mapping = THREE.EquirectangularReflectionMapping;
    t.encoding = THREE.sRGBEncoding;
    return t;
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTex = makeEnvTexture();
  const envRT = pmrem.fromEquirectangular(envTex);
  scene.environment = envRT.texture;
  envTex.dispose();
  pmrem.dispose();

  // ---------------------------------------------------------------------------
  // procedural textures
  // ---------------------------------------------------------------------------
  function canvasTex(w, h, draw, rx, ry) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (rx) t.repeat.set(rx, ry || rx);
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  }

  function makeWoodTexture(base, dark, light, planks) {
    return canvasTex(1024, 1024, (x, w, h) => {
      x.fillStyle = base; x.fillRect(0, 0, w, h);
      const ph = h / planks;
      for (let p = 0; p < planks; p++) {
        const y0 = p * ph;
        x.fillStyle = p % 2 ? shade(base, 9) : shade(base, -8);
        x.fillRect(0, y0, w, ph);
        for (let k = 0; k < 70; k++) {
          const gy = y0 + Math.random() * ph;
          x.strokeStyle = Math.random() < 0.62 ? withAlpha(dark, 0.06 + Math.random() * 0.2) : withAlpha(light, 0.05 + Math.random() * 0.16);
          x.lineWidth = 0.6 + Math.random() * 2.4;
          x.beginPath();
          let px = -20 - Math.random() * 40;
          x.moveTo(px, gy);
          while (px < w + 30) { px += 30 + Math.random() * 70; x.lineTo(px, gy + (Math.random() - 0.5) * 9); }
          x.stroke();
        }
        if (Math.random() < 0.6) {
          const kx = Math.random() * w, ky = y0 + ph * (0.25 + Math.random() * 0.5);
          for (let r = 7; r > 0; r -= 1.6) {
            x.strokeStyle = withAlpha(dark, 0.13); x.lineWidth = 1.3;
            x.beginPath(); x.ellipse(kx, ky, r * 3.2, r * 1.5, 0, 0, 6.3); x.stroke();
          }
        }
        x.fillStyle = 'rgba(32, 18, 7, 0.6)'; x.fillRect(0, y0, w, 3);
        x.fillStyle = 'rgba(255, 240, 215, 0.12)'; x.fillRect(0, y0 + 3, w, 1.5);
      }
    }, 1, 1);
  }

  const groundTex = canvasTex(1024, 1024, (x, w, h) => {
    x.fillStyle = '#a1937a'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) {
      const gx = Math.random() * w, gy = Math.random() * h, r = 10 + Math.random() * 110;
      const grad = x.createRadialGradient(gx, gy, 0, gx, gy, r);
      const tone = Math.random() < 0.58 ? [125, 113, 93] : [196, 184, 160];
      grad.addColorStop(0, `rgba(${tone[0]},${tone[1]},${tone[2]},${0.05 + Math.random() * 0.13})`);
      grad.addColorStop(1, `rgba(${tone[0]},${tone[1]},${tone[2]},0)`);
      x.fillStyle = grad; x.beginPath(); x.arc(gx, gy, r, 0, 6.3); x.fill();
    }
    for (let i = 0; i < 12000; i++) {
      x.fillStyle = Math.random() < 0.5 ? `rgba(85,72,52,${0.04 + Math.random() * 0.13})` : `rgba(238,228,208,${0.04 + Math.random() * 0.1})`;
      const s = 1 + Math.random() * 2.6;
      x.fillRect(Math.random() * w, Math.random() * h, s, s);
    }
    x.strokeStyle = 'rgba(80,66,46,0.26)'; x.lineWidth = 1.6;
    for (let i = 0; i < 16; i++) {
      let px = Math.random() * w, py = Math.random() * h;
      x.beginPath(); x.moveTo(px, py);
      for (let k = 0; k < 9; k++) { px += (Math.random() - 0.5) * 80; py += (Math.random() - 0.5) * 80; x.lineTo(px, py); }
      x.stroke();
    }
    for (let i = 0; i < 60; i++) {
      const r = 3 + Math.random() * 11, gx = Math.random() * w, gy = Math.random() * h;
      x.fillStyle = 'rgba(122,108,86,0.38)'; x.beginPath(); x.ellipse(gx, gy, r, r * 0.72, Math.random() * 3, 0, 6.3); x.fill();
      x.fillStyle = 'rgba(238,228,210,0.34)'; x.beginPath(); x.ellipse(gx - r * 0.25, gy - r * 0.22, r * 0.55, r * 0.38, 0, 0, 6.3); x.fill();
    }
  }, 3, 3);

  const wokTex = canvasTex(1024, 512, (x, w, h) => {
    x.fillStyle = '#3a3d42'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 2800; i++) {
      x.strokeStyle = `rgba(255,255,255,${0.008 + Math.random() * 0.03})`;
      x.lineWidth = 0.5 + Math.random();
      const y = Math.random() * h;
      x.beginPath(); x.moveTo(Math.random() * w, y); x.lineTo(Math.random() * w, y + (Math.random() - 0.5) * 3); x.stroke();
    }
    for (let i = 0; i < 220; i++) {
      x.fillStyle = `rgba(125,105,75,${0.02 + Math.random() * 0.05})`;
      x.beginPath(); x.arc(Math.random() * w, Math.random() * h, 2 + Math.random() * 22, 0, 6.3); x.fill();
    }
    for (let i = 0; i < 90; i++) {
      x.strokeStyle = `rgba(0,0,0,${0.1 + Math.random() * 0.18})`;
      x.lineWidth = 0.7 + Math.random() * 1.4;
      const px = Math.random() * w, py = Math.random() * h;
      x.beginPath(); x.moveTo(px, py); x.quadraticCurveTo(px + 15, py + (Math.random() - 0.5) * 15, px + 30 + Math.random() * 20, py + (Math.random() - 0.5) * 8); x.stroke();
    }
  }, 1, 1);

  // shared organic mottle + bump for food models (adds a natural, non-plastic surface)
  const organicMap = canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const gx = Math.random() * w, gy = Math.random() * h, r = 8 + Math.random() * 40;
      const g = x.createRadialGradient(gx, gy, 0, gx, gy, r);
      g.addColorStop(0, Math.random() < 0.55 ? 'rgba(196,180,150,0.34)' : 'rgba(255,252,244,0.38)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.beginPath(); x.arc(gx, gy, r, 0, 6.3); x.fill();
    }
    for (let i = 0; i < 2600; i++) {
      x.fillStyle = Math.random() < 0.5 ? 'rgba(140,124,98,0.16)' : 'rgba(255,255,255,0.2)';
      const s = 0.8 + Math.random() * 2.2;
      x.fillRect(Math.random() * w, Math.random() * h, s, s);
    }
  }, 2, 2);
  const organicBump = canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#808080'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 1600; i++) {
      const gx = Math.random() * w, gy = Math.random() * h, r = 1 + Math.random() * 9;
      const v = Math.floor(90 + Math.random() * 95);
      x.fillStyle = `rgba(${v},${v},${v},${0.18 + Math.random() * 0.3})`;
      x.beginPath(); x.arc(gx, gy, r, 0, 6.3); x.fill();
    }
  }, 2, 2);
  organicBump.encoding = THREE.LinearEncoding;

  const cornTex = canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#b98a1e'; x.fillRect(0, 0, w, h);
    const cols = 10, rows = 6, cw = w / cols, ch = h / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = -1; c < cols; c++) {
        const ox = (r % 2 ? cw / 2 : 0);
        const kx = c * cw + ox + cw / 2, ky = r * ch + ch / 2;
        const grad = x.createRadialGradient(kx - cw * 0.18, ky - ch * 0.22, 1, kx, ky, cw * 0.66);
        grad.addColorStop(0, '#ffe98c'); grad.addColorStop(0.5, '#f2c64a'); grad.addColorStop(1, '#b9881c');
        x.fillStyle = grad;
        x.beginPath();
        x.roundRect(kx - cw * 0.46, ky - ch * 0.43, cw * 0.92, ch * 0.86, cw * 0.3);
        x.fill();
        x.strokeStyle = 'rgba(110,74,10,0.55)'; x.lineWidth = 1.3; x.stroke();
      }
    }
  }, 1, 1);

  // ---------------------------------------------------------------------------
  // materials / mesh helpers
  // ---------------------------------------------------------------------------
  function std(color, extra) {
    return new THREE.MeshStandardMaterial(Object.assign({ color: color, roughness: 0.52, metalness: 0.02, envMapIntensity: 0.55 }, extra || {}));
  }
  function part(geo, color, opts) {
    opts = opts || {};
    const extra = Object.assign({}, opts.mat || {});
    if (opts.organic !== false) {
      if (!extra.map) extra.map = organicMap;
      if (!extra.bumpMap) { extra.bumpMap = organicBump; extra.bumpScale = opts.bumpScale != null ? opts.bumpScale : 0.016; }
    }
    const mesh = new THREE.Mesh(geo, std(color, extra));
    mesh.castShadow = opts.castShadow !== false;
    mesh.receiveShadow = opts.receiveShadow !== false;
    if (opts.pos) mesh.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
    if (opts.rot) mesh.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
    if (opts.scale) mesh.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
    return mesh;
  }

  // gentle organic deformation so produce does not look like perfect primitives
  function lumpy(geo, amt, freq) {
    amt = amt == null ? 0.018 : amt;
    freq = freq || 1;
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const n = Math.sin(x * 7.1 + y * 5.3 + z * 3.7) * 0.55 + Math.sin(x * 2.9 - y * 8.1 + z * 6.3) * 0.45;
      const len = Math.sqrt(x * x + y * y + z * z) || 1;
      pos.setXYZ(i, x + (x / len) * n * amt * freq, y + (y / len) * n * amt * freq, z + (z / len) * n * amt * freq);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  // ===========================================================================
  // scene: rustic ground, wooden table, props, wok, trivet, embers
  // ===========================================================================
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(46, 46),
    new THREE.MeshStandardMaterial({ map: groundTex, color: 0xcdc4b2, roughness: 0.96, metalness: 0.0 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.16;
  ground.receiveShadow = true;
  scene.add(ground);

  // wooden table at the upper-left
  const tableTex = makeWoodTexture('#9c6c43', '#4c3018', '#d0a475', 5);
  tableTex.repeat.set(1.6, 1.6);
  const table = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.3, 6.2), new THREE.MeshStandardMaterial({ map: tableTex, color: 0xe4d6c2, roughness: 0.82, metalness: 0.02 }));
  table.position.set(-5.0, -0.02, -6.1);
  table.rotation.y = -0.06;
  table.castShadow = true;
  table.receiveShadow = true;
  scene.add(table);

  const boardTex = makeWoodTexture('#8f5f38', '#4a2d15', '#c99767', 2);
  boardTex.repeat.set(1, 1.5);
  const cutBoard = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.08, 1.55), new THREE.MeshStandardMaterial({ map: boardTex, color: 0xe2d2bc, roughness: 0.78 }));
  cutBoard.position.set(-2.85, 0.18, -3.85);
  cutBoard.rotation.y = 0.13;
  cutBoard.castShadow = true;
  cutBoard.receiveShadow = true;
  scene.add(cutBoard);

  // ----- wok group (wobbles when shaken) -----
  const wokGroup = new THREE.Group();
  scene.add(wokGroup);
  const pile = new THREE.Group();
  scene.add(pile);

  const wokPts = [];
  for (let i = 0; i <= 44; i++) {
    const r = 2.55 * i / 44;
    wokPts.push(new THREE.Vector2(r, wokSurfaceY(r)));
  }
  wokPts.push(
    new THREE.Vector2(2.62, 0.675), new THREE.Vector2(2.72, 0.695), new THREE.Vector2(2.82, 0.702),
    new THREE.Vector2(2.90, 0.692), new THREE.Vector2(2.915, 0.652), new THREE.Vector2(2.84, 0.612)
  );
  const wokMat = new THREE.MeshStandardMaterial({
    map: wokTex, color: 0xc6cad0, roughness: 0.6, metalness: 0.22, envMapIntensity: 0.5, side: THREE.DoubleSide
  });
  const wok = new THREE.Mesh(new THREE.LatheGeometry(wokPts, 96), wokMat);
  wok.castShadow = true;
  wok.receiveShadow = true;
  wokGroup.add(wok);

  const wokRim = new THREE.Mesh(
    new THREE.TorusGeometry(2.895, 0.048, 12, 96),
    new THREE.MeshStandardMaterial({ color: 0x60646a, roughness: 0.28, metalness: 0.88, envMapIntensity: 1.0 })
  );
  wokRim.rotation.x = Math.PI / 2;
  wokRim.position.y = 0.695;
  wokRim.castShadow = true;
  wokGroup.add(wokRim);

  // wooden slat trivet ring around the wok
  const slatMat = new THREE.MeshStandardMaterial({ map: boardTex, color: 0xd0a87c, roughness: 0.88 });
  for (let i = 0; i < 10; i++) {
    const a = Math.PI * (0.13 + 0.74 * (i / 9));
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.12, 0.27), slatMat);
    slat.position.set(Math.cos(a) * 3.22, 0.02, Math.sin(a) * 3.22);
    slat.rotation.y = -a;
    slat.castShadow = true;
    slat.receiveShadow = true;
    wokGroup.add(slat);
  }
  // glowing embers under the wok
  const emberMat = new THREE.MeshStandardMaterial({ color: 0xff8a2e, emissive: 0xff5a12, emissiveIntensity: 1.7, roughness: 0.6 });
  for (let i = 0; i < 11; i++) {
    const a = Math.PI * (0.16 + 0.68 * Math.random());
    const rad = 2.92 + Math.random() * 0.42;
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.04 + Math.random() * 0.035, 8, 6), emberMat);
    e.position.set(Math.cos(a) * rad, 0.06, Math.sin(a) * rad);
    wokGroup.add(e);
  }
  const emberLight = new THREE.PointLight(0xff7a2a, 0.9, 6, 2);
  emberLight.position.set(0, 0.5, 3.0);
  wokGroup.add(emberLight);

  // ----- props on the table -----
  // scallions
  (function addScallions() {
    const g = new THREE.Group();
    const greenMat = new THREE.MeshStandardMaterial({ color: 0x4f9e37, roughness: 0.6 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf2ead6, roughness: 0.55 });
    for (let i = 0; i < 6; i++) {
      const zoff = (i - 2.5) * 0.12;
      const g1 = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.05, 1.45, 7), greenMat);
      g1.rotation.z = -Math.PI / 2;
      g1.rotation.y = (i - 2.5) * 0.03;
      g1.position.set(0.98, 0, zoff);
      const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.058, 0.52, 8), whiteMat);
      p1.rotation.z = -Math.PI / 2;
      p1.position.set(0.25, 0, zoff);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.22, 7), greenMat);
      tip.rotation.z = -Math.PI / 2;
      tip.position.set(1.8, 0, zoff);
      [g1, p1, tip].forEach((m) => { m.castShadow = true; m.receiveShadow = true; });
      g.add(g1, p1, tip);
    }
    g.position.set(-3.35, 0.21, -3.95);
    g.rotation.y = -0.6;
    scene.add(g);
  })();

  // small ceramic bowl with garlic cloves
  (function addGarlicBowl() {
    const g = new THREE.Group();
    const ceramic = new THREE.MeshStandardMaterial({ color: 0xf1ebdf, roughness: 0.34, side: THREE.DoubleSide, envMapIntensity: 0.6 });
    const pts = [
      new THREE.Vector2(0.03, 0.005), new THREE.Vector2(0.2, 0.012), new THREE.Vector2(0.34, 0.06),
      new THREE.Vector2(0.42, 0.135), new THREE.Vector2(0.445, 0.195), new THREE.Vector2(0.43, 0.215)
    ];
    const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 30), ceramic);
    body.castShadow = true; body.receiveShadow = true; g.add(body);
    const cloveMat = new THREE.MeshStandardMaterial({ color: 0xfff7e6, roughness: 0.4 });
    for (let i = 0; i < 11; i++) {
      const a = i * 2.1, r = 0.05 + (i % 3) * 0.065;
      const clove = new THREE.Mesh(lumpy(new THREE.SphereGeometry(0.07, 12, 9), 0.012), cloveMat);
      clove.scale.set(1.15, 0.85, 0.8);
      clove.position.set(Math.cos(a) * r, 0.13 + (i % 3) * 0.035, Math.sin(a) * r);
      clove.rotation.y = a;
      clove.castShadow = true;
      g.add(clove);
    }
    g.position.set(-3.2, 0.13, -3.55);
    scene.add(g);
  })();

  // eggplant lying on the cutting board (defined here, called once item models exist)
  function addEggplantDeco() {
    const model = ITEM_DEFS.eggplant.build();
    model.scale.setScalar(1.55);
    model.rotation.set(0.15, 0.4, -1.35);
    model.position.set(-3.0, 0.42, -3.78);
    model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    scene.add(model);
  }

  // red bucket top-right
  (function addBucket() {
    const g = new THREE.Group();
    const red = new THREE.MeshStandardMaterial({ color: 0xd2372e, roughness: 0.42, metalness: 0.02, side: THREE.DoubleSide });
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.56, 1.05, 36, 1, true), red);
    wall.position.y = 0.525; wall.castShadow = true; wall.receiveShadow = true; g.add(wall);
    const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.56, 36), red);
    bottom.rotation.x = -Math.PI / 2; bottom.position.y = 0.004; bottom.receiveShadow = true; g.add(bottom);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.05, 10, 44), new THREE.MeshStandardMaterial({ color: 0xe2493f, roughness: 0.35 }));
    rim.rotation.x = Math.PI / 2; rim.position.y = 1.05; rim.castShadow = true; g.add(rim);
    const water = new THREE.Mesh(new THREE.CircleGeometry(0.645, 36), new THREE.MeshStandardMaterial({ color: 0xd98f8a, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.92 }));
    water.rotation.x = -Math.PI / 2; water.position.y = 0.62; g.add(water);
    const steel = new THREE.MeshStandardMaterial({ color: 0xb9bcc2, roughness: 0.22, metalness: 0.92 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.35, 8), steel);
    handle.position.set(0.18, 0.98, 0.2); handle.rotation.set(0.38, 0, 0.55); handle.castShadow = true; g.add(handle);
    const scoop = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), steel);
    scoop.position.set(-0.24, 0.64, 0.04); scoop.rotation.x = Math.PI; scoop.castShadow = true; g.add(scoop);
    g.position.set(3.2, -0.14, -3.55);
    scene.add(g);
  })();

  // firewood bottom-left
  (function addLogs() {
    const logMat = new THREE.MeshStandardMaterial({ color: 0x6f4b2c, roughness: 0.9 });
    const specs = [[-3.15, 0.04, 3.95, 0.36, 1.6], [-3.35, 0.24, 3.6, 0.33, 1.45], [-2.75, 0.26, 4.3, 0.31, 1.5]];
    for (const [x, y, z, r, len] of specs) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.95, len, 14), logMat);
      log.position.set(x, y + 0.1, z);
      log.rotation.set(0.1, 0.35, Math.PI / 2 - 0.25);
      log.castShadow = true; log.receiveShadow = true;
      scene.add(log);
    }
  })();

  // a couple of bricks bottom-right
  (function addBricks() {
    const brickMat = new THREE.MeshStandardMaterial({ color: 0xb16c4b, roughness: 0.94 });
    const specs = [[3.15, 0.04, 3.75, 1.15, 0.22, 0.52, 0.1], [3.55, 0.24, 4.16, 1.05, 0.2, 0.5, -0.2], [2.72, 0.02, 4.22, 0.9, 0.18, 0.46, 0.42]];
    for (const [x, y, z, sx, sy, sz, ry] of specs) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), brickMat);
      b.position.set(x, y + 0.11, z);
      b.rotation.y = ry;
      b.castShadow = true; b.receiveShadow = true;
      scene.add(b);
    }
  })();

  // ----- lights -----
  scene.add(new THREE.HemisphereLight(0xfff3e0, 0x6b5a44, 0.14));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.3);
  sun.position.set(-5.5, 11, -4.2);
  sun.target.position.set(0, 0.3, 0.2);
  scene.add(sun.target);
  sun.castShadow = true;
  const shadowSize = isCoarse ? 1024 : 2048;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.camera.left = -6.6;
  sun.shadow.camera.right = 6.6;
  sun.shadow.camera.top = 6.6;
  sun.shadow.camera.bottom = -6.6;
  sun.shadow.camera.near = 2;
  sun.shadow.camera.far = 26;
  sun.shadow.bias = -0.0012;
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 2;
  scene.add(sun);
  const fillLight = new THREE.DirectionalLight(0xffd9b8, 0.08);
  fillLight.position.set(6, 6, 7);
  scene.add(fillLight);

  // ===========================================================================
  // goose
  // ===========================================================================
  function buildGoose() {
    const g = new THREE.Group();
    const white = 0xfff8ec;
    g.add(part(new THREE.SphereGeometry(0.62, 32, 22), white, { pos: [0, 0.66, 0], scale: [1.0, 0.85, 1.3], mat: { roughness: 0.68 } }));
    g.add(part(new THREE.CylinderGeometry(0.16, 0.24, 0.82, 18), white, { pos: [0, 1.18, 0.22], rot: [0.3, 0, 0], mat: { roughness: 0.68 } }));
    g.add(part(new THREE.SphereGeometry(0.33, 28, 20), white, { pos: [0, 1.58, 0.48], scale: [0.95, 0.95, 1.05], mat: { roughness: 0.68 } }));
    g.add(part(new THREE.ConeGeometry(0.17, 0.4, 18), 0xffad3a, { pos: [0, 1.53, 0.86], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.42 } }));
    for (const sx of [-1, 1]) {
      g.add(part(new THREE.SphereGeometry(0.055, 14, 10), 0x2a2a2e, { pos: [sx * 0.16, 1.66, 0.77], mat: { roughness: 0.3 } }));
      g.add(part(new THREE.SphereGeometry(0.018, 8, 6), 0xffffff, { pos: [sx * 0.16 + 0.022, 1.69, 0.815], mat: { roughness: 0.2 } }));
      g.add(part(new THREE.SphereGeometry(0.075, 12, 8), 0xffc2c9, { pos: [sx * 0.24, 1.5, 0.64], scale: [1, 0.5, 0.35], mat: { roughness: 0.6 } }));
    }
    const wingL = new THREE.Group();
    wingL.position.set(-0.56, 0.78, 0.02);
    g.add(wingL);
    wingL.add(part(new THREE.SphereGeometry(0.36, 20, 14), white, { pos: [-0.1, 0, 0], scale: [0.55, 0.8, 1.15], mat: { roughness: 0.68 } }));
    const wingR = new THREE.Group();
    wingR.position.set(0.56, 0.78, 0.02);
    g.add(wingR);
    wingR.add(part(new THREE.SphereGeometry(0.36, 20, 14), white, { pos: [0.1, 0, 0], scale: [0.55, 0.8, 1.15], mat: { roughness: 0.68 } }));
    g.add(part(new THREE.ConeGeometry(0.2, 0.36, 14), white, { pos: [0, 0.86, -0.8], rot: [-0.9, 0, 0], mat: { roughness: 0.68 } }));
    for (const sx of [-1, 1]) g.add(part(new THREE.SphereGeometry(0.12, 12, 8), 0xffa93a, { pos: [sx * 0.22, 0.06, 0.16], scale: [0.85, 0.4, 1.25], mat: { roughness: 0.5 } }));
    g.userData.wingL = wingL;
    g.userData.wingR = wingR;
    g.traverse((o) => {
      if (o.isMesh) { o.material.map = null; o.material.bumpMap = null; o.material.needsUpdate = true; }
    });
    g.visible = false;
    return g;
  }
  const goose = buildGoose();
  scene.add(goose);
  let gooseMode = 'hidden';

  function updateGoose(t) {
    if (!goose.visible) return;
    const wingL = goose.userData.wingL;
    const wingR = goose.userData.wingR;
    if (gooseMode === 'win') {
      goose.scale.setScalar(GOOSE_WIN_SCALE);
      const hop = Math.abs(Math.sin(t * 3.0));
      goose.position.set(0, 0.32 + hop * 0.14, 0.16);
      goose.rotation.set(0, Math.sin(t * 0.9) * 0.42, Math.sin(t * 3.0) * 0.04);
      wingL.rotation.z = -0.12 - Math.sin(t * 11) * 0.55;
      wingR.rotation.z = 0.12 + Math.sin(t * 11) * 0.55;
    }
  }

  // ===========================================================================
  // item definitions (20 kinds of vegetables / fruit / food)
  // ===========================================================================
  const ITEM_DEFS = {
    carrot: {
      name: '胡萝卜', emoji: '🥕',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.ConeGeometry(0.23, 0.66, 20), 0.02), 0xe07a2a, { pos: [0, 0.35, 0], rot: [Math.PI, 0, 0], mat: { roughness: 0.5 } }));
        for (const [r, y] of [[0.08, 0.25], [0.118, 0.36], [0.16, 0.48]]) {
          g.add(part(new THREE.TorusGeometry(r, 0.011, 6, 20), 0xc96218, { pos: [0, y, 0], rot: [Math.PI / 2, 0, 0] }));
        }
        for (let i = -1; i <= 1; i++) {
          g.add(part(new THREE.ConeGeometry(0.075, 0.28, 8), 0x4b8a3a, { pos: [i * 0.075, 0.8, 0], rot: [0.18 * i, 0, -0.32 * i], mat: { roughness: 0.68 } }));
        }
        return g;
      }
    },
    egg: {
      name: '鸡蛋', emoji: '🥚',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.27, 26, 18), 0.012), 0xf2e2c4, { pos: [0, 0.35, 0], scale: [0.95, 1.27, 0.95], mat: { roughness: 0.42 } }));
        return g;
      }
    },
    corn: {
      name: '玉米', emoji: '🌽',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.CylinderGeometry(0.155, 0.185, 0.5, 20), 0.01), 0xffffff, { pos: [0, 0.32, 0], mat: { map: cornTex, roughness: 0.52 } }));
        g.add(part(new THREE.SphereGeometry(0.16, 18, 10), 0xf0cf65, { pos: [0, 0.57, 0], scale: [1, 0.55, 1], mat: { roughness: 0.55 } }));
        for (const sx of [-1, 1]) {
          g.add(part(new THREE.ConeGeometry(0.11, 0.42, 10), 0x5d9445, { pos: [sx * 0.19, 0.24, 0], rot: [0, 0, sx * -0.52], scale: [0.55, 1, 1], mat: { roughness: 0.7 } }));
        }
        g.add(part(new THREE.ConeGeometry(0.08, 0.34, 8), 0x5d9445, { pos: [0, 0.26, -0.16], rot: [0.5, 0, 0], scale: [0.55, 1, 1], mat: { roughness: 0.7 } }));
        return g;
      }
    },
    tomato: {
      name: '番茄', emoji: '🍅',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.28, 28, 20), 0.02), 0xd8462e, { pos: [0, 0.27, 0], scale: [1, 0.82, 1], mat: { roughness: 0.36 } }));
        g.add(part(new THREE.CylinderGeometry(0.022, 0.03, 0.13, 8), 0x4a8a3a, { pos: [0, 0.5, 0] }));
        for (let i = 0; i < 5; i++) {
          const a = i * Math.PI * 2 / 5;
          g.add(part(new THREE.SphereGeometry(0.078, 12, 8), 0x4a8a3a, { pos: [Math.cos(a) * 0.115, 0.47, Math.sin(a) * 0.115], scale: [1, 0.28, 0.58], rot: [0, -a, 0] }));
        }
        return g;
      }
    },
    mushroom: {
      name: '蘑菇', emoji: '🍄',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.CylinderGeometry(0.1, 0.14, 0.28, 16), 0.01), 0xefe3cb, { pos: [0, 0.14, 0] }));
        g.add(part(new THREE.CylinderGeometry(0.34, 0.34, 0.03, 24), 0xf7e8de, { pos: [0, 0.285, 0] }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.35, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2), 0.018), 0xc9472f, { pos: [0, 0.28, 0], mat: { roughness: 0.42 } }));
        for (const [x, z] of [[-0.14, 0.06], [0.1, 0.14], [0.15, -0.08], [-0.02, -0.16], [0.02, 0.02]]) {
          const y = 0.28 + Math.sqrt(Math.max(0.001, 0.35 * 0.35 - x * x - z * z)) - 0.015;
          g.add(part(new THREE.SphereGeometry(0.052, 12, 8), 0xfbf1de, { pos: [x, y, z], scale: [1, 0.35, 1] }));
        }
        return g;
      }
    },
    cheese: {
      name: '奶酪', emoji: '🧀',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.CylinderGeometry(0.36, 0.36, 0.2, 26, 1, false, -Math.PI * 0.15, Math.PI * 0.55), 0xeab53a, { pos: [0, 0.12, 0], mat: { roughness: 0.45 } }));
        for (const [x, z, r] of [[0.08, 0.16, 0.05], [0.18, 0.12, 0.042], [0.04, 0.06, 0.038], [0.22, 0.2, 0.03]]) {
          g.add(part(new THREE.SphereGeometry(r, 10, 8), 0xcd9520, { pos: [x, 0.223, z], scale: [1, 0.35, 1] }));
        }
        return g;
      }
    },
    watermelon: {
      name: '西瓜', emoji: '🍉',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.CylinderGeometry(0.37, 0.37, 0.11, 26, 1, false, -Math.PI / 2, Math.PI), 0x2f7d3f, { pos: [0, 0.075, 0], mat: { roughness: 0.5 } }));
        g.add(part(new THREE.CylinderGeometry(0.325, 0.325, 0.04, 26, 1, false, -Math.PI / 2, Math.PI), 0xdc3f48, { pos: [0, 0.15, 0], mat: { roughness: 0.42 } }));
        for (const [x, z, r] of [[0.03, 0.1, 0.6], [-0.1, 0.15, -0.4], [0.12, 0.17, 0.2], [-0.02, 0.24, 0.9], [0.16, 0.06, -0.7], [-0.15, 0.07, 0.3]]) {
          g.add(part(new THREE.SphereGeometry(0.021, 8, 6), 0x2a2222, { pos: [x, 0.176, z], scale: [1, 0.45, 1.7], rot: [0, r, 0] }));
        }
        return g;
      }
    },
    fish: {
      name: '小鱼', emoji: '🐟',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.3, 24, 16), 0.012), 0x5a9fbb, { pos: [0, 0.28, 0], scale: [1.28, 0.62, 0.8], mat: { roughness: 0.38 } }));
        g.add(part(new THREE.ConeGeometry(0.17, 0.28, 14), 0x3d7f9e, { pos: [-0.39, 0.28, 0], rot: [0, 0, Math.PI / 2] }));
        g.add(part(new THREE.ConeGeometry(0.09, 0.19, 10), 0x3d7f9e, { pos: [0.02, 0.47, 0] }));
        for (const z of [0.17, -0.17]) {
          g.add(part(new THREE.SphereGeometry(0.062, 12, 10), 0xffffff, { pos: [0.22, 0.4, z] }));
          g.add(part(new THREE.SphereGeometry(0.032, 10, 8), 0x1e2a34, { pos: [0.26, 0.41, z * 1.06] }));
        }
        return g;
      }
    },
    bread: {
      name: '吐司', emoji: '🍞',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.BoxGeometry(0.5, 0.16, 0.42), 0xb97c42, { pos: [0, 0.08, 0], mat: { roughness: 0.75 } }));
        g.add(part(new THREE.BoxGeometry(0.42, 0.035, 0.34), 0xefd6a8, { pos: [0, 0.175, 0], mat: { roughness: 0.65 } }));
        g.add(part(new THREE.BoxGeometry(0.12, 0.03, 0.12), 0xf1c24c, { pos: [0.05, 0.205, 0.02], rot: [0, 0.3, 0] }));
        return g;
      }
    },
    strawberry: {
      name: '草莓', emoji: '🍓',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.26, 24, 18), 0.02), 0xd63650, { pos: [0, 0.36, 0], scale: [1, 1.18, 1], mat: { roughness: 0.4 } }));
        const seeds = [[0.14, 0.52, 0.17], [-0.13, 0.5, 0.18], [0, 0.43, 0.255], [0.16, 0.36, 0.18], [-0.15, 0.35, 0.17], [0.06, 0.27, 0.24], [-0.07, 0.62, 0.1], [0.1, 0.6, 0.06]];
        for (const [x, y, z] of seeds) g.add(part(new THREE.SphereGeometry(0.018, 8, 6), 0xf0d58a, { pos: [x, y, z] }));
        for (let i = 0; i < 5; i++) {
          const a = i * Math.PI * 2 / 5;
          g.add(part(new THREE.SphereGeometry(0.085, 12, 8), 0x4a8a3a, { pos: [Math.cos(a) * 0.1, 0.64, Math.sin(a) * 0.1], scale: [1, 0.25, 0.55], rot: [0, -a, 0] }));
        }
        g.add(part(new THREE.CylinderGeometry(0.02, 0.026, 0.1, 8), 0x4a8a3a, { pos: [0, 0.7, 0] }));
        return g;
      }
    },
    grape: {
      name: '葡萄', emoji: '🍇',
      build() {
        const g = new THREE.Group();
        const berries = [
          [0, 0.16, 0, 0.16, 0x6b45a8], [0.16, 0.27, 0, 0.135, 0x7a52b8], [-0.16, 0.27, 0, 0.135, 0x633e9e],
          [0, 0.27, 0.14, 0.13, 0x7a52b8], [0, 0.27, -0.14, 0.13, 0x633e9e], [0.08, 0.4, 0.05, 0.115, 0x7a52b8], [-0.08, 0.4, -0.05, 0.115, 0x633e9e]
        ];
        for (const [x, y, z, r, c] of berries) g.add(part(lumpy(new THREE.SphereGeometry(r, 18, 14), 0.011), c, { pos: [x, y, z], mat: { roughness: 0.34 } }));
        g.add(part(new THREE.CylinderGeometry(0.025, 0.03, 0.15, 8), 0x5f8a3f, { pos: [0, 0.52, 0], rot: [0.15, 0, 0.15] }));
        g.add(part(new THREE.SphereGeometry(0.11, 12, 8), 0x528a3c, { pos: [0.15, 0.52, 0.02], scale: [1, 0.22, 0.6], rot: [0, 0.4, -0.4] }));
        return g;
      }
    },
    cookie: {
      name: '曲奇', emoji: '🍪',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.CylinderGeometry(0.29, 0.29, 0.1, 26), 0xb98b58, { pos: [0, 0.06, 0], mat: { roughness: 0.8 } }));
        for (const [x, z] of [[0.1, 0.08], [-0.11, 0.06], [0.02, -0.12], [-0.14, -0.09], [0.15, -0.07]]) {
          g.add(part(new THREE.SphereGeometry(0.045, 10, 8), 0x3e2515, { pos: [x, 0.118, z], scale: [1, 0.35, 1] }));
        }
        return g;
      }
    },
    banana: {
      name: '香蕉', emoji: '🍌',
      build() {
        const g = new THREE.Group();
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-0.24, 0.1, 0), new THREE.Vector3(-0.1, 0.22, 0),
          new THREE.Vector3(0.08, 0.24, 0), new THREE.Vector3(0.24, 0.12, 0)
        ]);
        g.add(part(lumpy(new THREE.TubeGeometry(curve, 24, 0.085, 12, false), 0.01), 0xe8c93c, { pos: [0, 0.12, 0], mat: { roughness: 0.46 } }));
        g.add(part(new THREE.SphereGeometry(0.045, 10, 8), 0x5c3f25, { pos: [-0.25, 0.21, 0] }));
        g.add(part(new THREE.SphereGeometry(0.045, 10, 8), 0x5c3f25, { pos: [0.25, 0.23, 0] }));
        return g;
      }
    },
    broccoli: {
      name: '西兰花', emoji: '🥦',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.CylinderGeometry(0.09, 0.13, 0.3, 14), 0.01), 0x82b56d, { pos: [0, 0.16, 0], mat: { roughness: 0.74 } }));
        const florets = [[0, 0.34, 0, 0.14], [0.13, 0.32, 0.04, 0.115], [-0.13, 0.32, 0.04, 0.115], [0.05, 0.42, -0.06, 0.105], [-0.05, 0.42, -0.06, 0.105], [0, 0.31, -0.13, 0.1], [0, 0.31, 0.13, 0.1]];
        for (const [x, y, z, r] of florets) g.add(part(lumpy(new THREE.SphereGeometry(r, 14, 10), 0.016), 0x4a8a3a, { pos: [x, y, z], mat: { roughness: 0.82 } }));
        return g;
      }
    },
    lemon: {
      name: '柠檬', emoji: '🍋',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.27, 26, 18), 0.012), 0xe8c234, { pos: [0, 0.36, 0], scale: [1, 1.16, 1], mat: { roughness: 0.42 } }));
        g.add(part(new THREE.ConeGeometry(0.055, 0.14, 10), 0xd2a221, { pos: [-0.29, 0.36, 0], rot: [0, 0, Math.PI / 2] }));
        g.add(part(new THREE.ConeGeometry(0.055, 0.14, 10), 0xd2a221, { pos: [0.29, 0.36, 0], rot: [0, 0, -Math.PI / 2] }));
        return g;
      }
    },
    eggplant: {
      name: '茄子', emoji: '🍆',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.26, 26, 18), 0.018), 0x5c3b8e, { pos: [0, 0.44, 0], scale: [0.85, 1.55, 0.85], mat: { roughness: 0.34 } }));
        g.add(part(new THREE.SphereGeometry(0.12, 14, 10), 0x4a2c78, { pos: [0, 0.85, 0], scale: [1, 0.5, 1] }));
        for (let i = 0; i < 5; i++) {
          const a = i * Math.PI * 2 / 5;
          g.add(part(new THREE.SphereGeometry(0.06, 10, 8), 0x4a8a3a, { pos: [Math.cos(a) * 0.1, 0.92, Math.sin(a) * 0.1], scale: [1, 0.3, 0.5], rot: [0, -a, 0] }));
        }
        return g;
      }
    },
    pumpkin: {
      name: '南瓜', emoji: '🎃',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.3, 28, 18), 0.02), 0xdd841f, { pos: [0, 0.26, 0], scale: [1, 0.8, 1], mat: { roughness: 0.52 } }));
        for (let i = 0; i < 6; i++) {
          const a = i * Math.PI / 3;
          g.add(part(new THREE.CylinderGeometry(0.028, 0.028, 0.44, 8), 0xc46b12, { pos: [Math.cos(a) * 0.29, 0.26, Math.sin(a) * 0.29] }));
        }
        g.add(part(new THREE.CylinderGeometry(0.045, 0.055, 0.1, 10), 0x5f8a3f, { pos: [0, 0.53, 0], mat: { roughness: 0.7 } }));
        return g;
      }
    },
    onion: {
      name: '洋葱', emoji: '🧅',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.27, 26, 18), 0.012), 0x9a74b8, { pos: [0, 0.36, 0], scale: [1, 1.26, 1], mat: { roughness: 0.42 } }));
        g.add(part(new THREE.SphereGeometry(0.05, 10, 8), 0xc9b0dd, { pos: [0, 0.4, 0.23], scale: [1, 0.5, 0.5] }));
        g.add(part(new THREE.ConeGeometry(0.03, 0.16, 8), 0x5f8a3f, { pos: [0, 0.76, 0], rot: [0.15, 0, 0] }));
        g.add(part(new THREE.ConeGeometry(0.03, 0.18, 8), 0x5f8a3f, { pos: [0.02, 0.78, 0.02], rot: [0.2, 0, -0.25] }));
        return g;
      }
    },
    greenpepper: {
      name: '青椒', emoji: '🫑',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.27, 26, 18), 0.018), 0x4b8a34, { pos: [0, 0.36, 0], scale: [0.86, 1.28, 0.86], mat: { roughness: 0.34 } }));
        for (let i = 0; i < 4; i++) {
          const a = i * Math.PI / 2 + 0.4;
          g.add(part(new THREE.CylinderGeometry(0.026, 0.03, 0.46, 8), 0x3a7028, { pos: [Math.cos(a) * 0.2, 0.36, Math.sin(a) * 0.2], mat: { roughness: 0.45 } }));
        }
        g.add(part(new THREE.CylinderGeometry(0.035, 0.05, 0.16, 8), 0x5f8a3f, { pos: [0, 0.82, 0], rot: [0.15, 0, 0.1], mat: { roughness: 0.6 } }));
        g.add(part(new THREE.SphereGeometry(0.09, 12, 8), 0x4a8a3a, { pos: [0, 0.76, 0], scale: [1, 0.35, 1], mat: { roughness: 0.6 } }));
        return g;
      }
    },
    potato: {
      name: '土豆', emoji: '🥔',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.27, 28, 20), 0.025), 0xb68a52, { pos: [0, 0.3, 0], scale: [1.15, 0.86, 0.95], mat: { roughness: 0.8 } }));
        for (const [x, y, z] of [[0.14, 0.42, 0.12], [-0.16, 0.4, 0.1], [0.06, 0.46, -0.16], [-0.1, 0.36, -0.18], [0.2, 0.32, -0.06]]) {
          g.add(part(new THREE.SphereGeometry(0.026, 8, 6), 0x8a683a, { pos: [x, y, z], scale: [1.2, 0.55, 1] }));
        }
        return g;
      }
    },
    ribs: {
      name: '排骨', emoji: '🍖',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.28, 24, 18), 0.028), 0x8a3a22, { pos: [0, 0.3, 0], scale: [1.15, 0.72, 0.9], mat: { roughness: 0.3 } }));
        g.add(part(new THREE.SphereGeometry(0.17, 16, 10), 0x6b2716, { pos: [0.06, 0.45, 0.06], scale: [1.05, 0.26, 0.9], mat: { roughness: 0.24 } }));
        g.add(part(new THREE.SphereGeometry(0.12, 14, 10), 0xd8a172, { pos: [-0.14, 0.45, 0.04], scale: [1.1, 0.24, 0.8], mat: { roughness: 0.5 } }));
        g.add(part(new THREE.CylinderGeometry(0.055, 0.062, 0.38, 12), 0xf2e7cf, { pos: [0.37, 0.36, 0], rot: [0, 0, Math.PI / 2 - 0.3], mat: { roughness: 0.45 } }));
        g.add(part(new THREE.SphereGeometry(0.078, 12, 10), 0xf2e7cf, { pos: [0.55, 0.42, 0], mat: { roughness: 0.45 } }));
        g.add(part(new THREE.SphereGeometry(0.058, 12, 8), 0xf2e7cf, { pos: [0.52, 0.49, 0.03], mat: { roughness: 0.45 } }));
        return g;
      }
    },
    drumstick: {
      name: '鸡腿', emoji: '🍗',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.25, 26, 18), 0.024), 0x9a5a2c, { pos: [0, 0.38, 0], scale: [1.12, 1.28, 0.95], mat: { roughness: 0.42 } }));
        g.add(part(new THREE.SphereGeometry(0.13, 14, 10), 0xc98a4a, { pos: [-0.09, 0.5, 0.13], scale: [1, 0.72, 0.5], mat: { roughness: 0.5 } }));
        g.add(part(new THREE.CylinderGeometry(0.05, 0.058, 0.34, 12), 0xf2e7cf, { pos: [0.02, 0.13, 0.02], rot: [0.22, 0, 0.18], mat: { roughness: 0.45 } }));
        g.add(part(new THREE.SphereGeometry(0.085, 12, 10), 0xf2e7cf, { pos: [0.06, 0.03, 0.06], mat: { roughness: 0.45 } }));
        g.add(part(new THREE.SphereGeometry(0.062, 12, 10), 0xf2e7cf, { pos: [-0.03, 0.02, 0.02], mat: { roughness: 0.45 } }));
        return g;
      }
    },
    dumpling: {
      name: '饺子', emoji: '🥟',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.27, 24, 16), 0.012), 0xf3e3c2, { pos: [0, 0.27, 0], scale: [1.18, 0.6, 0.8], mat: { roughness: 0.5 } }));
        for (let i = -2; i <= 2; i++) {
          g.add(part(new THREE.SphereGeometry(0.085, 12, 8), 0xf9efd9, { pos: [i * 0.1, 0.43 - Math.abs(i) * 0.025, 0.1], scale: [0.82, 0.6, 0.72], rot: [0.2, 0, 0.32 * i], mat: { roughness: 0.55 } }));
        }
        for (let i = -1; i <= 1; i++) {
          g.add(part(new THREE.SphereGeometry(0.07, 10, 8), 0xf9efd9, { pos: [i * 0.11, 0.4, -0.12], scale: [0.9, 0.6, 0.7], mat: { roughness: 0.55 } }));
        }
        return g;
      }
    },
    donut: {
      name: '甜甜圈', emoji: '🍩',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.TorusGeometry(0.26, 0.115, 12, 30), 0xd99a5c, { pos: [0, 0.14, 0], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.55 } }));
        g.add(part(new THREE.TorusGeometry(0.26, 0.088, 12, 30), 0xf58aa8, { pos: [0, 0.2, 0], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.35 } }));
        const cols = [0xfff2c8, 0x8fe0ff, 0xffe066, 0xb58cff, 0xffffff, 0x8be08a];
        for (let i = 0; i < 12; i++) {
          const a = i * Math.PI / 6 + 0.3;
          g.add(part(new THREE.BoxGeometry(0.022, 0.03, 0.11), cols[i % cols.length], { pos: [Math.cos(a) * 0.26, 0.3, Math.sin(a) * 0.26], rot: [0, -a + 0.4, 0], mat: { roughness: 0.5 } }));
        }
        return g;
      }
    },
    sushi: {
      name: '寿司', emoji: '🍣',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.26, 20, 14), 0.012), 0xfff8ec, { pos: [0, 0.18, 0], scale: [1.22, 0.62, 0.84], mat: { roughness: 0.62 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.25, 20, 14), 0.01), 0xff8a5c, { pos: [0, 0.36, 0], scale: [1.26, 0.34, 0.88], mat: { roughness: 0.32 } }));
        for (const x of [-0.16, -0.05, 0.06, 0.17]) {
          g.add(part(new THREE.SphereGeometry(0.065, 10, 6), 0xffe1cd, { pos: [x, 0.445, 0], scale: [0.5, 0.22, 3.6], rot: [0, 0.2, 0], mat: { roughness: 0.4 } }));
        }
        g.add(part(new THREE.BoxGeometry(0.17, 0.44, 0.5), 0x22382a, { pos: [0, 0.27, 0], mat: { roughness: 0.62 } }));
        return g;
      }
    },
    cupcake: {
      name: '纸杯蛋糕', emoji: '🧁',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.CylinderGeometry(0.2, 0.145, 0.24, 20), 0xd89a5c, { pos: [0, 0.12, 0], mat: { roughness: 0.6 } }));
        g.add(part(new THREE.TorusGeometry(0.2, 0.025, 8, 24), 0xc98648, { pos: [0, 0.24, 0], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.55 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.22, 20, 14), 0.014), 0xf7a8c0, { pos: [0, 0.36, 0], scale: [1, 0.72, 1], mat: { roughness: 0.45 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.16, 18, 12), 0.014), 0xfff0e0, { pos: [0, 0.49, 0], scale: [1, 0.72, 1], mat: { roughness: 0.45 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.1, 16, 10), 0.012), 0xf7a8c0, { pos: [0, 0.6, 0], scale: [1, 0.72, 1], mat: { roughness: 0.45 } }));
        g.add(part(new THREE.SphereGeometry(0.065, 14, 10), 0xd62b3c, { pos: [0, 0.7, 0.02], mat: { roughness: 0.3 } }));
        g.add(part(new THREE.CylinderGeometry(0.012, 0.014, 0.1, 6), 0x5f8a3f, { pos: [0.02, 0.77, 0.02], rot: [0, 0, -0.3] }));
        return g;
      }
    },
    burger: {
      name: '汉堡', emoji: '🍔',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.28, 24, 16), 0.016), 0xd99a55, { pos: [0, 0.13, 0], scale: [1.12, 0.52, 1.0], mat: { roughness: 0.55 } }));
        g.add(part(new THREE.CylinderGeometry(0.27, 0.27, 0.11, 24), 0x5c3520, { pos: [0, 0.25, 0], mat: { roughness: 0.6 } }));
        g.add(part(new THREE.BoxGeometry(0.42, 0.035, 0.42), 0xffd257, { pos: [0, 0.32, 0], rot: [0, 0.25, 0], mat: { roughness: 0.45 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.29, 24, 12), 0.02), 0x67a83e, { pos: [0, 0.37, 0], scale: [1.08, 0.2, 0.96], mat: { roughness: 0.6 } }));
        g.add(part(new THREE.CylinderGeometry(0.19, 0.19, 0.045, 20), 0xd8462e, { pos: [0.02, 0.42, 0.02], mat: { roughness: 0.4 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.28, 26, 16, 0, Math.PI * 2, 0, Math.PI / 2), 0.014), 0xe0a25c, { pos: [0, 0.45, 0], scale: [1.1, 0.75, 1.0], mat: { roughness: 0.5 } }));
        for (let i = 0; i < 7; i++) {
          const a = i * 2.2;
          g.add(part(new THREE.SphereGeometry(0.022, 8, 6), 0xfff2d0, { pos: [Math.cos(a) * 0.16, 0.64, Math.sin(a) * 0.14], scale: [1, 0.45, 1.4] }));
        }
        return g;
      }
    },
    icecream: {
      name: '冰淇淋', emoji: '🍦',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.ConeGeometry(0.17, 0.42, 18), 0xd9a45c, { pos: [0, 0.23, 0], rot: [Math.PI, 0, 0], mat: { roughness: 0.72 } }));
        g.add(part(new THREE.TorusGeometry(0.1, 0.016, 6, 20), 0xb9823f, { pos: [0, 0.32, 0], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.7 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.21, 22, 14), 0.016), 0xf7a8c0, { pos: [0, 0.53, 0], scale: [1, 0.9, 1], mat: { roughness: 0.42 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.17, 20, 12), 0.016), 0xfff2d8, { pos: [0.02, 0.69, 0.02], scale: [1, 0.85, 1], mat: { roughness: 0.42 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.11, 16, 10), 0.012), 0x9a5f3c, { pos: [-0.01, 0.82, 0.01], scale: [1, 0.8, 1], mat: { roughness: 0.38 } }));
        g.add(part(new THREE.SphereGeometry(0.06, 12, 8), 0xd62b3c, { pos: [0.01, 0.93, 0.02], mat: { roughness: 0.3 } }));
        return g;
      }
    },
    mug: {
      name: '马克杯', emoji: '☕',
      build() {
        const g = new THREE.Group();
        const blue = 0x4f8fb8;
        g.add(part(new THREE.CylinderGeometry(0.23, 0.2, 0.36, 24, 1, true), blue, { pos: [0, 0.22, 0], mat: { roughness: 0.35, side: THREE.DoubleSide } }));
        g.add(part(new THREE.CircleGeometry(0.2, 24), blue, { pos: [0, 0.045, 0], rot: [-Math.PI / 2, 0, 0], mat: { roughness: 0.35 } }));
        g.add(part(new THREE.TorusGeometry(0.23, 0.028, 10, 28), 0x5a9bc4, { pos: [0, 0.4, 0], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.32 } }));
        g.add(part(new THREE.CircleGeometry(0.2, 24), 0x5a3a22, { pos: [0, 0.37, 0], rot: [-Math.PI / 2, 0, 0], mat: { roughness: 0.25 } }));
        g.add(part(new THREE.TorusGeometry(0.12, 0.032, 10, 24, Math.PI * 1.35), 0x5a9bc4, { pos: [0.27, 0.24, 0], rot: [0, 0, -Math.PI * 0.68], mat: { roughness: 0.35 } }));
        return g;
      }
    },
    key: {
      name: '钥匙', emoji: '🔑',
      build() {
        const g = new THREE.Group();
        const gold = 0xe8b93a;
        const gm = { roughness: 0.28, metalness: 0.75 };
        g.add(part(new THREE.TorusGeometry(0.14, 0.045, 12, 28), gold, { pos: [0, 0.5, 0], mat: gm }));
        g.add(part(new THREE.CylinderGeometry(0.045, 0.05, 0.42, 12), gold, { pos: [0, 0.24, 0], mat: gm }));
        g.add(part(new THREE.BoxGeometry(0.13, 0.075, 0.05), gold, { pos: [0.075, 0.07, 0], mat: gm }));
        g.add(part(new THREE.BoxGeometry(0.09, 0.07, 0.05), gold, { pos: [0.055, 0.16, 0], mat: gm }));
        return g;
      }
    },
    clock: {
      name: '闹钟', emoji: '⏰',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.CylinderGeometry(0.28, 0.28, 0.13, 28), 0xd94a3f, { pos: [0, 0.2, 0], mat: { roughness: 0.4 } }));
        g.add(part(new THREE.TorusGeometry(0.275, 0.04, 10, 30), 0xe85a4d, { pos: [0, 0.265, 0], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.35 } }));
        g.add(part(new THREE.CircleGeometry(0.23, 28), 0xfff8ec, { pos: [0, 0.268, 0], rot: [-Math.PI / 2, 0, 0], mat: { roughness: 0.45 } }));
        g.add(part(new THREE.BoxGeometry(0.035, 0.02, 0.17), 0x3a3028, { pos: [0.04, 0.287, -0.04], rot: [0, 0.7, 0], mat: { roughness: 0.4 } }));
        g.add(part(new THREE.BoxGeometry(0.03, 0.02, 0.14), 0x3a3028, { pos: [-0.04, 0.289, 0.03], rot: [0, -1.1, 0], mat: { roughness: 0.4 } }));
        g.add(part(new THREE.SphereGeometry(0.035, 10, 8), 0xe8b93a, { pos: [0, 0.3, 0], mat: { roughness: 0.3, metalness: 0.6 } }));
        for (const sx of [-1, 1]) {
          g.add(part(new THREE.SphereGeometry(0.1, 14, 10), 0xe8b93a, { pos: [sx * 0.26, 0.38, 0], mat: { roughness: 0.32, metalness: 0.65 } }));
          g.add(part(new THREE.CylinderGeometry(0.035, 0.045, 0.1, 8), 0x8a8f96, { pos: [sx * 0.16, 0.02, 0.06], rot: [0.2, 0, sx * 0.35], mat: { roughness: 0.4, metalness: 0.5 } }));
        }
        return g;
      }
    },
    glasses: {
      name: '眼镜', emoji: '👓',
      build() {
        const g = new THREE.Group();
        const frame = 0x3a2f28;
        for (const sx of [-1, 1]) {
          g.add(part(new THREE.TorusGeometry(0.16, 0.028, 10, 26), frame, { pos: [sx * 0.19, 0.22, 0], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.3 } }));
          g.add(part(new THREE.CircleGeometry(0.15, 24), 0xbfe4f5, { pos: [sx * 0.19, 0.225, 0], rot: [-Math.PI / 2, 0, 0], mat: { roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.45 } }));
        }
        g.add(part(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 8), frame, { pos: [0, 0.22, 0], rot: [0, 0, Math.PI / 2], mat: { roughness: 0.3 } }));
        for (const sx of [-1, 1]) {
          g.add(part(new THREE.BoxGeometry(0.035, 0.03, 0.5), frame, { pos: [sx * 0.37, 0.23, -0.24], rot: [0, sx * -0.25, 0], mat: { roughness: 0.3 } }));
        }
        return g;
      }
    },
    slipper: {
      name: '拖鞋', emoji: '🩴',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.3, 24, 16), 0.018), 0x4f8fd8, { pos: [0, 0.12, 0], scale: [1.35, 0.3, 0.68], mat: { roughness: 0.55 } }));
        g.add(part(new THREE.TorusGeometry(0.17, 0.045, 10, 22, Math.PI), 0xffd05a, { pos: [0.1, 0.2, 0], rot: [0, Math.PI / 2, 0], mat: { roughness: 0.5 } }));
        return g;
      }
    },
    umbrella: {
      name: '雨伞', emoji: '☂️',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.CylinderGeometry(0.03, 0.035, 0.62, 10), 0x8a6a4a, { pos: [0, 0.32, 0], mat: { roughness: 0.5 } }));
        g.add(part(new THREE.SphereGeometry(0.36, 26, 12, 0, Math.PI * 2, 0, Math.PI * 0.42), 0xe0483f, { pos: [0, 0.52, 0], scale: [1, 0.95, 1], mat: { roughness: 0.45, side: THREE.DoubleSide } }));
        g.add(part(new THREE.SphereGeometry(0.05, 10, 8), 0xe8b93a, { pos: [0, 0.88, 0], mat: { roughness: 0.35, metalness: 0.5 } }));
        g.add(part(new THREE.TorusGeometry(0.09, 0.03, 10, 20, Math.PI), 0x8a6a4a, { pos: [0.08, 0.08, 0], rot: [0, 0, Math.PI], mat: { roughness: 0.5 } }));
        return g;
      }
    },
    bulb: {
      name: '灯泡', emoji: '💡',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.CylinderGeometry(0.11, 0.13, 0.2, 16), 0x9aa0a6, { pos: [0, 0.2, 0], mat: { roughness: 0.32, metalness: 0.75 } }));
        for (let i = 0; i < 2; i++) g.add(part(new THREE.TorusGeometry(0.115, 0.02, 8, 20), 0x7d838a, { pos: [0, 0.15 + i * 0.08, 0], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.35, metalness: 0.7 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.26, 26, 18), 0.012), 0xffe9a8, { pos: [0, 0.56, 0], scale: [1, 1.1, 1], mat: { roughness: 0.18, metalness: 0.05, transparent: true, opacity: 0.94, emissive: 0xffc95a, emissiveIntensity: 0.55 } }));
        g.add(part(new THREE.SphereGeometry(0.065, 12, 10), 0xffd166, { pos: [0, 0.56, 0], mat: { roughness: 0.2, emissive: 0xffb030, emissiveIntensity: 0.9 } }));
        return g;
      }
    },
    teddy: {
      name: '小熊玩偶', emoji: '🧸',
      build() {
        const g = new THREE.Group();
        const brown = 0xb97a45, cream = 0xf2d6b0;
        g.add(part(lumpy(new THREE.SphereGeometry(0.27, 24, 18), 0.016), brown, { pos: [0, 0.38, 0], scale: [1, 1.08, 0.92], mat: { roughness: 0.82 } }));
        g.add(part(new THREE.SphereGeometry(0.17, 18, 12), cream, { pos: [0, 0.36, 0.17], scale: [1, 1.15, 0.5], mat: { roughness: 0.85 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.22, 22, 16), 0.014), brown, { pos: [0, 0.78, 0.02], mat: { roughness: 0.82 } }));
        for (const sx of [-1, 1]) {
          g.add(part(new THREE.SphereGeometry(0.09, 14, 10), brown, { pos: [sx * 0.17, 0.95, 0.02], mat: { roughness: 0.82 } }));
          g.add(part(new THREE.SphereGeometry(0.05, 12, 8), cream, { pos: [sx * 0.17, 0.95, 0.07], mat: { roughness: 0.85 } }));
          g.add(part(new THREE.SphereGeometry(0.03, 10, 8), 0x2a2018, { pos: [sx * 0.08, 0.84, 0.2], mat: { roughness: 0.3 } }));
          g.add(part(lumpy(new THREE.SphereGeometry(0.1, 16, 10), 0.012), brown, { pos: [sx * 0.3, 0.42, 0.05], scale: [0.9, 1.35, 0.8], rot: [0, 0, sx * -0.35], mat: { roughness: 0.82 } }));
          g.add(part(lumpy(new THREE.SphereGeometry(0.12, 16, 10), 0.012), brown, { pos: [sx * 0.16, 0.13, 0.12], scale: [1, 0.85, 1.3], rot: [0.1, 0, 0], mat: { roughness: 0.82 } }));
        }
        g.add(part(new THREE.SphereGeometry(0.095, 14, 10), cream, { pos: [0, 0.73, 0.18], scale: [1, 0.8, 0.85], mat: { roughness: 0.85 } }));
        g.add(part(new THREE.SphereGeometry(0.035, 10, 8), 0x2a2018, { pos: [0, 0.77, 0.27], mat: { roughness: 0.3 } }));
        g.add(part(new THREE.BoxGeometry(0.06, 0.02, 0.02), 0x2a2018, { pos: [0, 0.7, 0.255], mat: { roughness: 0.4 } }));
        return g;
      }
    },
    duck: {
      name: '小黄鸭', emoji: '🦆',
      build() {
        const g = new THREE.Group();
        const yellow = 0xffd23f, orange = 0xff9f2a;
        g.add(part(lumpy(new THREE.SphereGeometry(0.3, 24, 18), 0.018), yellow, { pos: [0, 0.32, 0], scale: [1.28, 0.85, 0.95], mat: { roughness: 0.38 } }));
        g.add(part(new THREE.ConeGeometry(0.1, 0.2, 10), yellow, { pos: [-0.38, 0.42, 0], rot: [0, 0, Math.PI / 2 + 0.4], mat: { roughness: 0.38 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.2, 22, 16), 0.014), yellow, { pos: [0.22, 0.62, 0.02], mat: { roughness: 0.38 } }));
        g.add(part(new THREE.SphereGeometry(0.09, 14, 10), orange, { pos: [0.43, 0.59, 0.02], scale: [1.25, 0.55, 0.75], mat: { roughness: 0.42 } }));
        for (const sx of [-1, 1]) {
          g.add(part(new THREE.SphereGeometry(0.032, 10, 8), 0x2a2018, { pos: [0.31, 0.68, 0.13 * sx], mat: { roughness: 0.3 } }));
          g.add(part(new THREE.SphereGeometry(0.06, 10, 8), yellow, { pos: [0.02, 0.34, 0.26 * sx], scale: [1.2, 0.7, 0.35], mat: { roughness: 0.42 } }));
        }
        return g;
      }
    },
    robot: {
      name: '机器人', emoji: '🤖',
      build() {
        const g = new THREE.Group();
        const body = 0x8fa3b8, dark = 0x4f5d6b;
        g.add(part(new THREE.BoxGeometry(0.44, 0.42, 0.34), body, { pos: [0, 0.42, 0], mat: { roughness: 0.38, metalness: 0.35 } }));
        g.add(part(new THREE.BoxGeometry(0.24, 0.16, 0.04), 0x22303c, { pos: [0, 0.46, 0.18], mat: { roughness: 0.3 } }));
        g.add(part(new THREE.SphereGeometry(0.05, 10, 8), 0x6fe3ff, { pos: [-0.06, 0.47, 0.205], mat: { roughness: 0.2, emissive: 0x2ec8ff, emissiveIntensity: 0.8 } }));
        g.add(part(new THREE.SphereGeometry(0.05, 10, 8), 0xff7a6a, { pos: [0.06, 0.47, 0.205], mat: { roughness: 0.2, emissive: 0xff4a3a, emissiveIntensity: 0.8 } }));
        g.add(part(new THREE.BoxGeometry(0.38, 0.3, 0.32), 0xb9c7d6, { pos: [0, 0.8, 0], mat: { roughness: 0.36, metalness: 0.35 } }));
        g.add(part(new THREE.BoxGeometry(0.28, 0.12, 0.03), dark, { pos: [0, 0.8, 0.17], mat: { roughness: 0.3 } }));
        for (const sx of [-1, 1]) {
          g.add(part(new THREE.SphereGeometry(0.055, 12, 10), 0x6fe3ff, { pos: [sx * 0.09, 0.82, 0.173], mat: { roughness: 0.2, emissive: 0x2ec8ff, emissiveIntensity: 0.8 } }));
          g.add(part(new THREE.CylinderGeometry(0.055, 0.06, 0.36, 10), 0x9fb2c4, { pos: [sx * 0.3, 0.44, 0], rot: [0, 0, sx * 0.25], mat: { roughness: 0.38, metalness: 0.35 } }));
          g.add(part(new THREE.SphereGeometry(0.07, 12, 10), dark, { pos: [sx * 0.35, 0.26, 0], mat: { roughness: 0.36, metalness: 0.35 } }));
          g.add(part(new THREE.BoxGeometry(0.14, 0.16, 0.22), 0x708294, { pos: [sx * 0.13, 0.1, 0.02], mat: { roughness: 0.42, metalness: 0.3 } }));
          g.add(part(new THREE.BoxGeometry(0.1, 0.12, 0.04), dark, { pos: [sx * 0.13, 0.1, 0.14], mat: { roughness: 0.36 } }));
        }
        g.add(part(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 8), dark, { pos: [0, 1.03, 0], mat: { roughness: 0.35 } }));
        g.add(part(new THREE.SphereGeometry(0.055, 12, 8), 0xff5a4a, { pos: [0, 1.13, 0], mat: { roughness: 0.3, emissive: 0xff3a2a, emissiveIntensity: 0.7 } }));
        return g;
      }
    },
    car: {
      name: '玩具车', emoji: '🚗',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.28, 24, 16), 0.02), 0xd94a3f, { pos: [0, 0.24, 0], scale: [1.5, 0.55, 0.82], mat: { roughness: 0.3 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.2, 20, 12), 0.012), 0x5fa8d8, { pos: [-0.04, 0.38, 0], scale: [1.45, 0.6, 0.78], mat: { roughness: 0.25 } }));
        g.add(part(new THREE.SphereGeometry(0.12, 16, 10), 0x3a3028, { pos: [0.28, 0.18, 0], scale: [1.4, 0.7, 0.9], mat: { roughness: 0.3 } }));
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            g.add(part(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 16), 0x2a2a2c, { pos: [sx * 0.22, 0.1, sz * 0.22], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.6 } }));
            g.add(part(new THREE.CylinderGeometry(0.04, 0.04, 0.085, 10), 0xd0d3d6, { pos: [sx * 0.22, 0.1, sz * 0.22], rot: [Math.PI / 2, 0, 0], mat: { roughness: 0.35, metalness: 0.6 } }));
          }
          g.add(part(new THREE.SphereGeometry(0.035, 10, 8), 0xfff2b0, { pos: [0.38, 0.22, sx * 0.14], mat: { roughness: 0.3, emissive: 0xffe066, emissiveIntensity: 0.5 } }));
        }
        return g;
      }
    },
    cube: {
      name: '魔方', emoji: '🧩',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.BoxGeometry(0.42, 0.42, 0.42), 0x262a30, { pos: [0, 0.21, 0], mat: { roughness: 0.4 } }));
        const cols = [0xe8452c, 0xff9a2a, 0xffd23f, 0x4aae4a, 0x3f8fd8, 0xf5f5f0];
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) {
            g.add(part(new THREE.BoxGeometry(0.115, 0.02, 0.115), cols[(i * 3 + j * 2) % cols.length], { pos: [-0.13 + i * 0.13, 0.43, -0.13 + j * 0.13], mat: { roughness: 0.35 } }));
            g.add(part(new THREE.BoxGeometry(0.115, 0.115, 0.02), cols[(i * 2 + j * 3 + 1) % cols.length], { pos: [-0.13 + i * 0.13, 0.34 - j * 0.13, 0.22], mat: { roughness: 0.35 } }));
            g.add(part(new THREE.BoxGeometry(0.02, 0.115, 0.115), cols[(i * 3 + j + 2) % cols.length], { pos: [0.22, 0.34 - j * 0.13, -0.13 + i * 0.13], mat: { roughness: 0.35 } }));
          }
        }
        return g;
      }
    },
    rocket: {
      name: '小火箭', emoji: '🚀',
      build() {
        const g = new THREE.Group();
        g.add(part(new THREE.CylinderGeometry(0.13, 0.16, 0.5, 20), 0xf2f2ef, { pos: [0, 0.46, 0], mat: { roughness: 0.35 } }));
        g.add(part(lumpy(new THREE.SphereGeometry(0.13, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), 0.008), 0xd94a3f, { pos: [0, 0.71, 0], mat: { roughness: 0.36 } }));
        g.add(part(new THREE.CylinderGeometry(0.085, 0.1, 0.1, 16), 0xd94a3f, { pos: [0, 0.19, 0], mat: { roughness: 0.4 } }));
        g.add(part(new THREE.ConeGeometry(0.1, 0.24, 12), 0xffb13a, { pos: [0, 0.04, 0], rot: [Math.PI, 0, 0], mat: { roughness: 0.3, emissive: 0xff8a1e, emissiveIntensity: 0.8 } }));
        for (let i = 0; i < 3; i++) {
          const a = i * Math.PI * 2 / 3 + Math.PI / 2;
          g.add(part(new THREE.BoxGeometry(0.06, 0.24, 0.2), 0xd94a3f, { pos: [Math.cos(a) * 0.18, 0.22, Math.sin(a) * 0.18], rot: [0, -a, 0], mat: { roughness: 0.4 } }));
        }
        g.add(part(new THREE.SphereGeometry(0.065, 14, 10), 0x6fc6ff, { pos: [0, 0.5, 0.125], scale: [1, 1, 0.4], mat: { roughness: 0.15, emissive: 0x2e9ad8, emissiveIntensity: 0.5 } }));
        return g;
      }
    },
    balloon: {
      name: '气球', emoji: '🎈',
      build() {
        const g = new THREE.Group();
        g.add(part(lumpy(new THREE.SphereGeometry(0.3, 26, 18), 0.012), 0xf05f7a, { pos: [0, 0.62, 0], scale: [1, 1.16, 1], mat: { roughness: 0.22 } }));
        g.add(part(new THREE.ConeGeometry(0.06, 0.1, 10), 0xd94a63, { pos: [0, 0.27, 0], mat: { roughness: 0.35 } }));
        g.add(part(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 8), 0xf2ead6, { pos: [0.01, 0.13, 0.02], rot: [0.12, 0, 0.1], mat: { roughness: 0.6 } }));
        return g;
      }
    }
  };

  // ===========================================================================
  // levels
  // ===========================================================================
  const ALL_TYPES = Object.keys(ITEM_DEFS);
  addEggplantDeco();
  // 42 种物品分为：美食 / 生活用品 / 小玩具，每局按类别随机抽取，保证每次搭配都不一样
  const TYPE_GROUPS = {
    food: ['carrot', 'egg', 'corn', 'tomato', 'mushroom', 'cheese', 'watermelon', 'fish', 'bread', 'strawberry', 'grape', 'cookie', 'banana', 'broccoli', 'lemon', 'eggplant', 'pumpkin', 'onion', 'greenpepper', 'potato', 'ribs', 'drumstick', 'dumpling', 'donut', 'sushi', 'cupcake', 'burger', 'icecream'],
    household: ['mug', 'key', 'clock', 'glasses', 'slipper', 'umbrella', 'bulb'],
    toy: ['teddy', 'duck', 'robot', 'car', 'cube', 'rocket', 'balloon']
  };
  const LEVELS = {
    1: { title: '简单', layers: [16, 12, 8], picks: { food: 6, household: 3, toy: 3 } },
    2: { title: '困难', layers: [24, 18, 14, 10], picks: { food: 12, household: 5, toy: 5 } }
  };
  function pickTypes(level) {
    const cfg = LEVELS[level];
    const picked = [];
    for (const cat of ['food', 'household', 'toy']) {
      const arr = shuffleArr(TYPE_GROUPS[cat].slice());
      picked.push(...arr.slice(0, cfg.picks[cat]));
    }
    return shuffleArr(picked);
  }

  // ===========================================================================
  // state / physics
  // ===========================================================================
  const state = {
    status: 'menu',          // menu | playing | paused | won | lost
    level: 0,
    items: [],
    types: [],
    tray: [],
    history: [],
    tools: { hint: 3, undo: 2, shuffle: 2 },
    busy: false,
    hovered: null,
    startTime: 0,
    elapsed: 0
  };
  let itemSeq = 0;
  let hintItem = null;
  let hintUntil = 0;
  let toastTimer = 0;
  let lastTimerSec = -1;
  let shakeT = -1;
  let busyUntil = 0;
  let busyTimer = 0;

  const outlineMat = new THREE.MeshBasicMaterial({ color: 0xffe14a, side: THREE.BackSide });

  function ensureOutline(it) {
    if (it.outline) return it.outline;
    const cl = it.model.clone(true);
    const s = 1.11;
    cl.position.copy(it.model.position).multiplyScalar(s);
    cl.scale.setScalar(s);
    cl.traverse((o) => {
      if (o.isMesh) {
        o.material = outlineMat;
        o.castShadow = false;
        o.receiveShadow = false;
        o.renderOrder = 3;
        o.raycast = function () {};
      }
    });
    cl.visible = false;
    it.group.add(cl);
    it.outline = cl;
    return cl;
  }

  function refreshOutlines() {
    for (const it of state.items) {
      const show = !it.taken && (it === state.hovered || it === hintItem);
      if (show) ensureOutline(it).visible = true;
      else if (it.outline) it.outline.visible = false;
    }
  }

  function boardShake(strength) {
    const s = clamp(strength || 1, 0.15, 2.4);
    shakeT = 0;
    shakeAmpCur = SHAKE_AMP * clamp(0.35 + s * 0.72, 0.4, 1.85);
    shakeDurCur = 0.42 + s * 0.3;
  }

  // ---------------------------------------------------------------------------
  // pile building + physics
  // ---------------------------------------------------------------------------
  function scatter(count, layer) {
    const R = SPAWN_R[Math.min(layer, SPAWN_R.length - 1)];
    const rot = Math.random() * Math.PI * 2;
    const pts = [];
    for (let i = 0; i < count; i++) {
      const frac = (i + 0.5) / count;
      const r = R * Math.sqrt(frac) * (0.88 + Math.random() * 0.22);
      const a = rot + i * GOLDEN + (Math.random() - 0.5) * 0.25;
      pts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, layer: layer });
    }
    return pts;
  }

  function createItem(type, x, y, z) {
    const def = ITEM_DEFS[type];
    const model = def.build();
    const box = new THREE.Box3().setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const baseScale = ITEM_SCALE * (0.94 + Math.random() * 0.1);
    const preR = clamp(maxDim * 0.5 * 0.72, 0.26, 0.37);
    const radius = preR * baseScale;
    model.position.set(-center.x, -center.y, -center.z);
    model.traverse((o) => {
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    });
    const outer = new THREE.Group();
    outer.add(model);
    outer.scale.setScalar(baseScale);
    outer.position.set(x, y, z);
    outer.rotation.set((Math.random() - 0.5) * 0.5, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.5);
    const item = {
      id: ++itemSeq, type: type, group: outer, model: model, outline: null,
      taken: false, anim: null, sleeping: false, restTimer: 0, r: radius,
      vel: new THREE.Vector3(), baseScale: baseScale,
      savedPos: null, savedQuat: null
    };
    outer.userData.item = item;
    pile.add(outer);
    return item;
  }

  function disposeGroup(root) {
    root.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        if (o.material && o.material !== outlineMat) {
          if (Array.isArray(o.material)) o.material.forEach((m) => { if (m !== outlineMat) m.dispose(); });
          else o.material.dispose();
        }
      }
    });
  }

  function clearItems() {
    for (const it of state.items) {
      pile.remove(it.group);
      disposeGroup(it.group);
    }
    state.items = [];
    state.hovered = null;
    hintItem = null;
    canvas.style.cursor = 'default';
  }

  function bowlConstraint(it) {
    const p = it.group.position;
    let rad = Math.hypot(p.x, p.z);
    const maxRad = 2.44 - it.r * 0.35;
    if (rad > maxRad && rad > 1e-6) {
      const k = maxRad / rad;
      p.x *= k; p.z *= k; rad = maxRad;
      const nx = p.x / rad, nz = p.z / rad;
      const vout = it.vel.x * nx + it.vel.z * nz;
      if (vout > 0) { it.vel.x -= nx * vout; it.vel.z -= nz * vout; }
    }
    const minY = wokSurfaceY(Math.min(rad, WOK_RIM_R)) + it.r;
    if (p.y < minY) {
      p.y = minY;
      if (it.vel.y < 0) it.vel.y = -it.vel.y * PHYS.rest;
      it.vel.x *= 0.94;
      it.vel.z *= 0.94;
    }
    // soft ceiling: keep big shakes dramatic but inside the wok
    if (p.y > 2.2) {
      p.y = 2.2;
      if (it.vel.y > 0) it.vel.y = -it.vel.y * 0.2;
    }
  }

  function collidePair(a, b) {
    if (a.sleeping && b.sleeping) return;
    const pa = a.group.position, pb = b.group.position;
    const dx = pb.x - pa.x, dy = pb.y - pa.y, dz = pb.z - pa.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    const minD = a.r + b.r;
    if (d2 >= minD * minD || d2 < 1e-9) return;
    const d = Math.sqrt(d2);
    const nx = dx / d, ny = dy / d, nz = dz / d;
    const overlap = minD - d;
    if (a.sleeping) {
      pb.x += nx * overlap; pb.y += ny * overlap; pb.z += nz * overlap;
    } else if (b.sleeping) {
      pa.x -= nx * overlap; pa.y -= ny * overlap; pa.z -= nz * overlap;
    } else {
      const c = overlap * 0.5;
      pa.x -= nx * c; pa.y -= ny * c; pa.z -= nz * c;
      pb.x += nx * c; pb.y += ny * c; pb.z += nz * c;
    }
    const rvx = b.vel.x - a.vel.x, rvy = b.vel.y - a.vel.y, rvz = b.vel.z - a.vel.z;
    const vn = rvx * nx + rvy * ny + rvz * nz;
    if (vn < 0) {
      const activeCount = (a.sleeping ? 0 : 1) + (b.sleeping ? 0 : 1);
      const j = -(1 + PHYS.rest) * vn / (activeCount || 1);
      if (!a.sleeping) { a.vel.x -= nx * j; a.vel.y -= ny * j; a.vel.z -= nz * j; }
      if (!b.sleeping) { b.vel.x += nx * j; b.vel.y += ny * j; b.vel.z += nz * j; }
      const tx = rvx - vn * nx, ty = rvy - vn * ny, tz = rvz - vn * nz;
      if (!a.sleeping) { a.vel.x += tx * 0.1; a.vel.y += ty * 0.1; a.vel.z += tz * 0.1; }
      if (!b.sleeping) { b.vel.x -= tx * 0.1; b.vel.y -= ty * 0.1; b.vel.z -= tz * 0.1; }
    }
  }

  function physicsStep(dt) {
    const items = state.items;
    let anyAwake = false;
    for (const it of items) {
      if (!it.taken && !it.sleeping) { anyAwake = true; break; }
    }
    if (!anyAwake) return;
    const sub = 2;
    const h = Math.min(dt, 0.04) / sub;
    for (let s = 0; s < sub; s++) {
      for (const it of items) {
        if (it.taken || it.sleeping) continue;
        it.vel.y += PHYS.g * h;
        it.vel.x *= (1 - 0.25 * h);
        it.vel.z *= (1 - 0.25 * h);
        it.vel.y *= (1 - 0.05 * h);
        it.group.position.x += it.vel.x * h;
        it.group.position.y += it.vel.y * h;
        it.group.position.z += it.vel.z * h;
      }
      for (let iter = 0; iter < 3; iter++) {
        for (const it of items) {
          if (it.taken || it.sleeping) continue;
          bowlConstraint(it);
        }
        for (let i = 0; i < items.length; i++) {
          const a = items[i];
          if (a.taken) continue;
          for (let j = i + 1; j < items.length; j++) {
            const b = items[j];
            if (b.taken) continue;
            collidePair(a, b);
          }
        }
      }
      for (const it of items) {
        if (it.taken || it.sleeping) continue;
        const sp = it.vel.length();
        if (sp > 0.06) {
          _axis.set(it.vel.z, 0, -it.vel.x);
          if (_axis.lengthSq() > 1e-6) {
            _axis.normalize();
            _q.setFromAxisAngle(_axis, (sp * h / it.r) * 0.85);
            it.group.quaternion.premultiply(_q);
          }
        }
        if (sp < PHYS.sleepV) {
          it.restTimer += h;
          if (it.restTimer > PHYS.sleepT) {
            it.sleeping = true;
            it.vel.set(0, 0, 0);
            it.restTimer = 0;
          }
        } else {
          it.restTimer = 0;
        }
      }
    }
  }

  function settlePile() {
    for (let step = 0; step < 700; step++) {
      physicsStep(1 / 90);
      let allSleep = true;
      for (const it of state.items) {
        if (!it.taken && !it.sleeping) { allSleep = false; break; }
      }
      if (allSleep && step > 30) break;
    }
    for (const it of state.items) {
      it.vel.set(0, 0, 0);
      it.sleeping = true;
      it.restTimer = 0;
      it.anim = null;
      it.group.visible = true;
      it.group.scale.setScalar(it.baseScale);
    }
  }

  function buildPile(level, types) {
    const cfg = LEVELS[level];
    if (!types) types = pickTypes(level);
    const positionsByLayer = cfg.layers.map((count, layer) => scatter(count, layer));
    const all = [];
    positionsByLayer.forEach((pts, layer) => {
      pts.forEach((p) => all.push({ x: p.x, z: p.z, layer: layer }));
    });
    const topBoundary = cfg.layers.length - 2;
    const topSlots = all.filter((p) => p.layer >= topBoundary);
    const bottomSlots = all.filter((p) => p.layer < topBoundary);
    shuffleArr(topSlots);
    shuffleArr(bottomSlots);
    const restPool = [];
    for (const t of types) for (let k = 0; k < 2; k++) restPool.push(t);
    shuffleArr(restPool);
    types.forEach((t, i) => { if (i < topSlots.length) topSlots[i].type = t; });
    let ri = 0;
    for (let i = types.length; i < topSlots.length; i++) topSlots[i].type = restPool[ri++];
    for (let i = 0; i < bottomSlots.length; i++) bottomSlots[i].type = restPool[ri++];
    for (const p of all) {
      const r = Math.min(Math.hypot(p.x, p.z), 2.45);
      const y = wokSurfaceY(r) + 0.42 + p.layer * 0.62;
      const item = createItem(p.type, p.x, y, p.z);
      state.items.push(item);
    }
    settlePile();
  }

  // ===========================================================================
  // 3D thumbnails for the tray slots
  // ===========================================================================
  const ICONS = {};
  let iconR = null;
  let iconScene = null;
  let iconCam = null;
  const iconDir = new THREE.Vector3(0.55, 0.85, 1.25).normalize();
  function ensureIcons(types) {
    try {
      if (!iconR) {
        iconR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        iconR.setPixelRatio(1);
        iconR.setSize(160, 160, false);
        iconR.setClearColor(0x000000, 0);
        iconR.outputEncoding = THREE.sRGBEncoding;
        iconR.toneMapping = THREE.ACESFilmicToneMapping;
        iconR.toneMappingExposure = 1.08;
        iconScene = new THREE.Scene();
        iconScene.add(new THREE.HemisphereLight(0xfff4e4, 0x8a7358, 0.6));
        const dl = new THREE.DirectionalLight(0xfff0d8, 2.1); dl.position.set(-1.5, 3, 2.5); iconScene.add(dl);
        const dl2 = new THREE.DirectionalLight(0xffd9b0, 0.6); dl2.position.set(2.5, 1.5, -2); iconScene.add(dl2);
        iconCam = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
      }
      for (const type of types) {
        if (ICONS[type] || !ITEM_DEFS[type]) continue;
        const model = ITEM_DEFS[type].build();
        model.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
        const box = new THREE.Box3().setFromObject(model);
        const c = box.getCenter(new THREE.Vector3());
        const s = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(s.x, s.y, s.z);
        const dist = (maxDim * 0.5) / Math.tan(THREE.MathUtils.degToRad(15)) * 1.26;
        iconCam.position.copy(c).addScaledVector(iconDir, dist);
        iconCam.lookAt(c);
        iconScene.add(model);
        iconR.render(iconScene, iconCam);
        ICONS[type] = iconR.domElement.toDataURL('image/png');
        iconScene.remove(model);
        disposeGroup(model);
      }
    } catch (e) {
      // icons are optional; the tray falls back to emoji
      if (window.console) console.warn('icon rendering failed', e);
    }
  }

  // ===========================================================================
  // UI helpers
  // ===========================================================================
  const slotEls = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const d = document.createElement('div');
    d.className = 'slot';
    trayEl.appendChild(d);
    slotEls.push(d);
  }

  function renderTray(newIndex) {
    slotEls.forEach((el, i) => {
      const type = state.tray[i];
      el.className = 'slot' + (type ? ' filled' : '');
      if (type) {
        const icon = ICONS[type];
        el.innerHTML = icon ? `<img src="${icon}" alt="">` : `<span class="em">${ITEM_DEFS[type].emoji}</span>`;
      } else {
        el.innerHTML = '';
      }
      if (i === newIndex) el.classList.add('pop');
    });
  }

  function burstTray() {
    trayEl.classList.remove('burst');
    void trayEl.offsetWidth;
    trayEl.classList.add('burst');
    setTimeout(() => trayEl.classList.remove('burst'), 430);
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1700);
  }

  function floatText(text, x, y) {
    const d = document.createElement('div');
    d.className = 'float-text';
    d.textContent = text;
    d.style.left = x + 'px';
    d.style.top = y + 'px';
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1050);
  }

  function updateHUD() {
    if (state.status === 'menu' || !state.level) {
      levelChip.textContent = '选择关卡';
      remainChip.textContent = '剩余 —';
      timeChip.textContent = '00:00';
      return;
    }
    levelChip.textContent = `第 ${state.level} 关 · ${LEVELS[state.level].title}`;
    remainChip.textContent = `剩余 ${state.items.filter((it) => !it.taken).length}`;
    if (state.status === 'paused' || state.status === 'won' || state.status === 'lost') {
      timeChip.textContent = fmtTime(state.elapsed);
    }
  }

  function updateTools() {
    const playing = state.status === 'playing';
    const blocked = !playing || state.busy;
    btnHint.disabled = blocked || state.tools.hint <= 0;
    btnUndo.disabled = blocked || state.tools.undo <= 0 || state.history.length === 0;
    btnShuffle.disabled = blocked || state.tools.shuffle <= 0 || state.items.every((it) => it.taken);
    btnRestart.disabled = state.status === 'menu' || !state.level;
    btnPause.disabled = state.status !== 'playing';
    badgeHint.textContent = String(state.tools.hint);
    badgeUndo.textContent = String(state.tools.undo);
    badgeShuffle.textContent = String(state.tools.shuffle);
    badgeHint.classList.toggle('zero', state.tools.hint <= 0);
    badgeUndo.classList.toggle('zero', state.tools.undo <= 0);
    badgeShuffle.classList.toggle('zero', state.tools.shuffle <= 0);
  }

  function hideOverlay() { overlayEl.className = 'overlay hidden'; }

  function resetCameraTop() {
    camMode = 'top';
    winT = 0;
    camera.up.set(0, 0, -1);
  }

  function showStart() {
    clearItems();
    clearConfetti();
    clearTimeout(busyTimer);
    busyUntil = 0;
    dynHist.length = 0;
    lastMotionImpulse = 0;
    motionToastShown = false;
    resetCameraTop();
    state.status = 'menu';
    state.level = 0;
    state.tray = [];
    state.types = [];
    state.history = [];
    state.busy = false;
    state.elapsed = 0;
    state.tools = { hint: 3, undo: 2, shuffle: 2 };
    gooseMode = 'hidden';
    goose.visible = false;
    hintItem = null;
    overlayEl.className = 'overlay';
    overlayCard.innerHTML = `
      <h1><span>🪿</span><span>藏起来的大鹅</span></h1>
      <p class="subtitle">3D 消除 · 42 种物品随机下锅，清空抓大鹅</p>
      <div class="rules">
        <div>👆 点 <b>3 个相同</b> 的物品，凑齐就消除</div>
        <div>🎒 下方有 <b>7 个卡槽</b>，塞满就输给它</div>
        <div>🧲 卡住了？用 <b>移出 / 凑齐 / 打乱</b></div>
        <div>🎁 每局随机搭配：<b>美食 / 生活用品 / 小玩具</b></div>
        <div>📱 <b>摇手机</b>翻锅：晃得越猛，锅里的东西翻得越厉害</div>
        ${needsMotionPermission ? '<div>🍎 iPhone 首次摇一摇会弹出「允许访问运动与方向」，请点允许</div>' : ''}
      </div>
      ${(!window.isSecureContext) ? '<div class="rules warn">⚠️ 当前是 <b>HTTP</b> 地址，手机浏览器不允许读取「摇一摇」。请改用 <b>HTTPS 地址</b> 打开（或先用「打乱」按钮）。</div>' : ''}
      <div class="btn-row">
        <button class="btn btn-primary" data-action="level" data-level="1">第 1 关 · 简单（36 个 · 随机搭配）</button>
        <button class="btn btn-secondary" data-action="level" data-level="2">第 2 关 · 困难（66 个 · 随机搭配）</button>
      </div>
    `;
    updateHUD();
    renderTray(-1);
    updateTools();
  }

  function startLevel(level, typesOverride) {
    level = clamp(level | 0, 1, 2);
    clearItems();
    clearConfetti();
    clearTimeout(busyTimer);
    busyUntil = 0;
    dynHist.length = 0;
    lastMotionImpulse = 0;
    motionToastShown = false;
    resetCameraTop();
    state.level = level;
    state.status = 'playing';
    state.tray = [];
    state.history = [];
    state.busy = false;
    state.hovered = null;
    state.tools = { hint: 3, undo: 2, shuffle: 2 };
    state.startTime = Date.now();
    state.elapsed = 0;
    lastTimerSec = -1;
    gooseMode = 'hidden';
    goose.visible = false;
    hintItem = null;
    canvas.style.cursor = 'default';
    const expected = LEVELS[level].layers.reduce((a, b) => a + b, 0) / 3;
    let types;
    if (Array.isArray(typesOverride) && typesOverride.length === expected && typesOverride.every((t) => ITEM_DEFS[t])) {
      types = typesOverride.slice();
    } else {
      types = pickTypes(level);
    }
    state.types = types;
    ensureIcons(types);
    buildPile(level, types);
    hideOverlay();
    updateHUD();
    renderTray(-1);
    updateTools();
    timeChip.textContent = '00:00';
  }

  function showPauseOverlay() {
    overlayEl.className = 'overlay';
    overlayCard.innerHTML = `
      <h1>⏸ 休息一下</h1>
      <p class="subtitle">第 ${state.level} 关 · 已用 ${fmtTime(state.elapsed)}</p>
      <div class="btn-row">
        <button class="btn btn-primary" data-action="resume">继续游戏</button>
        <button class="btn btn-secondary" data-action="replay">重开本关</button>
        <button class="btn btn-ghost" data-action="home">返回首页</button>
      </div>
    `;
  }

  function showWinOverlay() {
    if (state.status !== 'won') return;
    overlayEl.className = 'overlay win';
    overlayCard.innerHTML = `
      <h1>🎉 抓到大鹅啦！</h1>
      <p class="subtitle">第 ${state.level} 关 · 用时 ${fmtTime(state.elapsed)}</p>
      <div class="btn-row">
        ${state.level < 2 ? '<button class="btn btn-primary" data-action="next">下一关 →</button>' : ''}
        <button class="btn btn-secondary" data-action="replay">再玩一次</button>
        <button class="btn btn-ghost" data-action="home">返回首页</button>
      </div>
    `;
  }

  function showLoseOverlay() {
    if (state.status !== 'lost') return;
    overlayEl.className = 'overlay';
    overlayCard.innerHTML = `
      <h1>😵 卡槽满了！</h1>
      <p class="subtitle">大鹅趁机溜走了… 再来一次吧</p>
      <div class="btn-row">
        <button class="btn btn-primary" data-action="replay">再试一次</button>
        <button class="btn btn-secondary" data-action="home">返回首页</button>
      </div>
    `;
  }

  // ===========================================================================
  // picking / rules
  // ===========================================================================
  function pickItem(item) {
    if (!item || state.status !== 'playing' || state.busy || item.taken) return;
    const type = item.type;
    const same = state.tray.filter((t) => t === type).length;
    if (state.tray.length >= SLOT_COUNT && same < 2) {
      Sound.deny();
      showToast('卡槽满了！试试移出、凑齐或打乱');
      burstTray();
      return;
    }
    state.history.push({ tray: state.tray.slice(), taken: state.items.filter((it) => it.taken).map((it) => it.id) });
    if (state.history.length > 80) state.history.shift();

    item.savedPos = item.group.position.clone();
    item.savedQuat = item.group.quaternion.clone();
    item.taken = true;
    item.vel.set(0, 0, 0);
    item.sleeping = true;
    item.anim = { t: 0, p0: item.group.position.clone() };
    if (state.hovered === item) setHovered(null);
    if (hintItem === item) { hintItem = null; refreshOutlines(); }
    ensureOutline(item).visible = true;
    state.tray.push(type);

    let eliminated = false;
    let newIndex = -1;
    if (state.tray.filter((t) => t === type).length === 3) {
      state.tray = state.tray.filter((t) => t !== type);
      eliminated = true;
    } else {
      newIndex = state.tray.length - 1;
    }

    Sound.pick();
    renderTray(newIndex);
    if (eliminated) {
      Sound.clear();
      burstTray();
      const r = trayEl.getBoundingClientRect();
      floatText('✨ 消除 +3', r.left + r.width / 2, r.top - 4);
    }
    updateHUD();
    updateTools();

    if (state.items.every((it) => it.taken)) {
      onWin();
      return;
    }
    checkLose();
  }

  function checkLose() {
    if (state.status !== 'playing') return;
    if (state.tray.length < SLOT_COUNT) return;
    const remainingCounts = {};
    for (const it of state.items) {
      if (!it.taken) remainingCounts[it.type] = (remainingCounts[it.type] || 0) + 1;
    }
    const rescue = state.tray.some((t) => state.tray.filter((x) => x === t).length === 2 && (remainingCounts[t] || 0) > 0);
    if (!rescue) onLose();
  }

  function onWin() {
    if (state.status !== 'playing') return;
    state.status = 'won';
    state.busy = true;
    clearTimeout(busyTimer);
    busyUntil = 0;
    state.elapsed = (Date.now() - state.startTime) / 1000;
    setHovered(null);
    hintItem = null;
    refreshOutlines();
    canvas.style.cursor = 'default';
    camMode = 'win';
    winT = 0;
    winFromPos.copy(camera.position);
    winFromTarget.copy(camTarget);
    Sound.win();
    updateHUD();
    updateTools();
    setTimeout(() => {
      if (state.status !== 'won') return;
      gooseMode = 'win';
      goose.visible = true;
      goose.position.set(0, 0.32, 0.16);
      goose.scale.setScalar(GOOSE_WIN_SCALE);
    }, 200);
    setTimeout(() => { if (state.status === 'won') spawnConfetti(); }, 450);
    setTimeout(showWinOverlay, 1250);
  }

  function onLose() {
    if (state.status !== 'playing') return;
    state.status = 'lost';
    state.busy = true;
    clearTimeout(busyTimer);
    busyUntil = 0;
    state.elapsed = (Date.now() - state.startTime) / 1000;
    setHovered(null);
    hintItem = null;
    refreshOutlines();
    canvas.style.cursor = 'default';
    Sound.lose();
    updateHUD();
    updateTools();
    setTimeout(showLoseOverlay, 480);
  }

  // ===========================================================================
  // pause / tools
  // ===========================================================================
  function pauseGame() {
    if (state.status !== 'playing') return;
    state.elapsed = (Date.now() - state.startTime) / 1000;
    state.status = 'paused';
    setHovered(null);
    hintItem = null;
    refreshOutlines();
    canvas.style.cursor = 'default';
    updateHUD();
    updateTools();
    showPauseOverlay();
  }

  function resumeGame() {
    if (state.status !== 'paused') return;
    state.status = 'playing';
    state.startTime = Date.now() - state.elapsed * 1000;
    lastTimerSec = -1;
    hideOverlay();
    updateHUD();
    updateTools();
  }

  function raycastItemNDC(nx, ny) {
    ndcVec.set(nx, ny);
    raycaster.setFromCamera(ndcVec, camera);
    const groups = [];
    for (const it of state.items) {
      if (!it.taken && it.group.visible) groups.push(it.group);
    }
    const hits = raycaster.intersectObjects(groups, true);
    for (const hit of hits) {
      let o = hit.object;
      while (o && !o.userData.item) o = o.parent;
      if (o && o.userData.item && !o.userData.item.taken) return o.userData.item;
    }
    return null;
  }

  function itemAtClient(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (clientX < rect.left || clientY < rect.top || clientX > rect.right || clientY > rect.bottom) return null;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);
    return raycastItemNDC(nx, ny);
  }

  function itemHitPoint(item) {
    const p = item.group.position;
    const r = item.r;
    const offs = [
      [0, 0.05, 0], [r * 0.62, 0.05, 0], [-r * 0.62, 0.05, 0], [0, 0.05, r * 0.62], [0, 0.05, -r * 0.62],
      [0, r * 0.62, 0], [r * 0.42, r * 0.42, r * 0.42], [-r * 0.42, r * 0.42, -r * 0.42]
    ];
    const rect = canvas.getBoundingClientRect();
    const bottomTop = window.innerHeight - (bottomEl.offsetHeight || 150) - 4;
    for (const [ox, oy, oz] of offs) {
      _v.set(p.x + ox, p.y + oy, p.z + oz).project(camera);
      const cx = rect.left + (_v.x * 0.5 + 0.5) * rect.width;
      const cy = rect.top + (-_v.y * 0.5 + 0.5) * rect.height;
      if (cx < 4 || cx > window.innerWidth - 4 || cy < 52 || cy > bottomTop) continue;
      if (itemAtClient(cx, cy) === item) return { x: cx, y: cy };
    }
    return null;
  }

  function doHint() {
    if (state.status !== 'playing' || state.busy || state.tools.hint <= 0) return;
    const trayCounts = {};
    for (const t of state.tray) trayCounts[t] = (trayCounts[t] || 0) + 1;
    const candidates = [];
    for (const it of state.items) {
      if (it.taken || !it.group.visible) continue;
      const pt = itemHitPoint(it);
      if (pt) candidates.push({ it: it, count: trayCounts[it.type] || 0, y: it.group.position.y });
    }
    if (candidates.length === 0) {
      showToast('暂时找不到能点的物品了，试试打乱或移出');
      return;
    }
    candidates.sort((a, b) => (b.count - a.count) || (b.y - a.y));
    const target = candidates[0].it;
    state.tools.hint -= 1;
    hintItem = target;
    hintUntil = animTime + 2.4;
    refreshOutlines();
    Sound.hint();
    updateTools();
  }

  function doUndo() {
    if (state.status !== 'playing' || state.busy || state.tools.undo <= 0 || state.history.length === 0) return;
    const snap = state.history.pop();
    state.tray = snap.tray.slice();
    const takenSet = new Set(snap.taken);
    for (const it of state.items) {
      const shouldTaken = takenSet.has(it.id);
      if (it.taken !== shouldTaken) {
        it.taken = shouldTaken;
        it.anim = null;
        it.vel.set(0, 0, 0);
        it.restTimer = 0;
        if (shouldTaken) {
          it.group.visible = false;
          it.group.scale.setScalar(it.baseScale);
          it.sleeping = true;
        } else {
          if (it.savedPos) it.group.position.copy(it.savedPos);
          if (it.savedQuat) it.group.quaternion.copy(it.savedQuat);
          it.group.visible = true;
          it.group.scale.setScalar(it.baseScale);
          it.sleeping = false;
          it.savedPos = null;
          it.savedQuat = null;
        }
      }
    }
    state.tools.undo -= 1;
    hintItem = null;
    refreshOutlines();
    Sound.undo();
    renderTray(-1);
    updateHUD();
    updateTools();
  }

  function applyShakeImpulse(strength, fromMotion) {
    if (state.status !== 'playing') return false;
    if (!fromMotion && state.busy) return false;
    let count = 0;
    for (const it of state.items) if (!it.taken) count++;
    if (count === 0) return false;
    strength = clamp(strength || 1, 0.15, 2.4);
    if (!state.busy) {
      setHovered(null);
      hintItem = null;
      refreshOutlines();
    }
    state.busy = true;
    boardShake(strength);
    Sound.shuffle();
    for (const it of state.items) {
      if (it.taken) continue;
      const ang = Math.random() * Math.PI * 2;
      const out = (0.85 + Math.random() * 1.9) * strength + 0.2;
      const swirl = (0.55 + Math.random() * 1.4) * strength + 0.12;
      it.sleeping = false;
      it.restTimer = 0;
      it.vel.x += Math.cos(ang) * out - Math.sin(ang) * swirl + (Math.random() - 0.5) * 0.6;
      it.vel.z += Math.sin(ang) * out + Math.cos(ang) * swirl + (Math.random() - 0.5) * 0.6;
      it.vel.y += (0.85 + Math.random() * 1.55) * strength + 0.25;
    }
    busyUntil = Math.max(busyUntil, performance.now() + 520 + strength * 720);
    scheduleBusyEnd();
    updateTools();
    return true;
  }

  function scheduleBusyEnd() {
    clearTimeout(busyTimer);
    const delay = Math.max(60, busyUntil - performance.now());
    busyTimer = setTimeout(() => {
      if (performance.now() < busyUntil) { scheduleBusyEnd(); return; }
      state.busy = false;
      updateTools();
    }, delay);
  }

  function doShuffle() {
    if (state.status !== 'playing' || state.busy || state.tools.shuffle <= 0) return;
    if (applyShakeImpulse(1)) {
      state.tools.shuffle -= 1;
      updateTools();
      showToast('哗啦——锅里的东西翻了个面！');
    }
  }

  // ===========================================================================
  // confetti
  // ===========================================================================
  let confetti = [];
  const confettiGeo = new THREE.PlaneGeometry(0.1, 0.16);
  function spawnConfetti() {
    const colors = [0xff8a3d, 0xffd34d, 0x6fc6ff, 0x8ae08a, 0xff7aa2, 0xb58cff, 0xffffff];
    for (let i = 0; i < 90; i++) {
      const m = new THREE.Mesh(confettiGeo, new THREE.MeshBasicMaterial({ color: colors[i % colors.length], side: THREE.DoubleSide }));
      m.position.set((Math.random() - 0.5) * 4.5, 2.2 + Math.random() * 2.2, (Math.random() - 0.5) * 2.5);
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      m.userData.v = {
        x: (Math.random() - 0.5) * 1.8, y: 1.2 + Math.random() * 2.2, z: 0.2 + Math.random() * 1.4,
        rx: (Math.random() - 0.5) * 8, ry: (Math.random() - 0.5) * 8
      };
      m.userData.life = 0;
      scene.add(m);
      confetti.push(m);
    }
  }
  function clearConfetti() {
    for (const c of confetti) {
      scene.remove(c);
      if (c.material) c.material.dispose();
    }
    confetti = [];
  }

  // ===========================================================================
  // input
  // ===========================================================================
  let hoverRaf = 0;
  let lastMove = null;

  function setHovered(it) {
    if (state.hovered === it) return;
    state.hovered = it;
    canvas.style.cursor = it ? 'pointer' : 'default';
    refreshOutlines();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    enableMotionShake();
    if (state.status !== 'playing' || state.busy) return;
    const item = itemAtClient(e.clientX, e.clientY);
    if (item) pickItem(item);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    lastMove = { x: e.clientX, y: e.clientY };
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      if (!lastMove) return;
      if (state.status !== 'playing' || state.busy) { setHovered(null); return; }
      setHovered(itemAtClient(lastMove.x, lastMove.y));
    });
  });

  canvas.addEventListener('pointerleave', () => {
    lastMove = null;
    setHovered(null);
  });

  // ----- device-motion shake -----
  let motionAttached = false;
  let motionRequesting = false;
  let lastMotionImpulse = 0;
  let motionEvents = 0;
  let motionToastShown = false;
  const grav = { x: 0, y: 0, z: 0, init: false };
  const dynHist = [];
  const needsMotionPermission = typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function';

  function onDeviceMotion(e) {
    motionEvents++;
    let dyn = 0;
    if (e && e.acceleration) {
      const a = e.acceleration;
      dyn = Math.sqrt((a.x || 0) * (a.x || 0) + (a.y || 0) * (a.y || 0) + (a.z || 0) * (a.z || 0));
    }
    const ag = e && e.accelerationIncludingGravity;
    if (ag) {
      const ax = ag.x || 0, ay = ag.y || 0, az = ag.z || 0;
      if (!grav.init) { grav.x = ax; grav.y = ay; grav.z = az; grav.init = true; }
      grav.x += (ax - grav.x) * 0.12;
      grav.y += (ay - grav.y) * 0.12;
      grav.z += (az - grav.z) * 0.12;
      const dx = ax - grav.x, dy = ay - grav.y, dz = az - grav.z;
      dyn = Math.max(dyn, Math.sqrt(dx * dx + dy * dy + dz * dz));
    }
    const now = performance.now();
    if (dyn > 2.2) dynHist.push({ t: now, v: dyn });
    while (dynHist.length && now - dynHist[0].t > 330) dynHist.shift();
    let peak = 0;
    for (const h of dynHist) peak = Math.max(peak, h.v);
    // 摇动幅度越大 → strength 越大（小晃 0.1~0.4，普通 0.5~1.0，大力 1.3~2.4）
    if (peak > 3.2 && state.status === 'playing' && now - lastMotionImpulse > 300) {
      lastMotionImpulse = now;
      dynHist.length = 0;
      const strength = clamp((peak - 2.4) / 8.2, 0.12, 2.2);
      if (applyShakeImpulse(strength, true) && !motionToastShown) {
        motionToastShown = true;
        showToast('📳 摇一摇！用力越大，锅里的东西翻得越猛');
      }
    }
  }

  function attachMotion() {
    if (motionAttached) return;
    motionAttached = true;
    window.addEventListener('devicemotion', onDeviceMotion);
  }

  function enableMotionShake() {
    if (!needsMotionPermission) { attachMotion(); return; }
    if (motionAttached || motionRequesting) return;
    motionRequesting = true;
    try {
      DeviceMotionEvent.requestPermission().then((s) => {
        motionRequesting = false;
        if (s === 'granted') attachMotion();
      }).catch(() => { motionRequesting = false; });
    } catch (e) { motionRequesting = false; }
  }
  if (!needsMotionPermission) attachMotion();

  // ----- overlay / buttons -----
  overlayEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    enableMotionShake();
    Sound.click();
    const action = btn.dataset.action;
    if (action === 'level') startLevel(Number(btn.dataset.level));
    else if (action === 'next') startLevel(state.level + 1);
    else if (action === 'replay') startLevel(state.level || 1);
    else if (action === 'home') showStart();
    else if (action === 'resume') resumeGame();
  });

  btnPause.addEventListener('click', () => { enableMotionShake(); Sound.click(); pauseGame(); });
  btnHint.addEventListener('click', () => { enableMotionShake(); Sound.click(); doHint(); });
  btnUndo.addEventListener('click', () => { enableMotionShake(); Sound.click(); doUndo(); });
  btnShuffle.addEventListener('click', () => { enableMotionShake(); Sound.click(); doShuffle(); });
  btnRestart.addEventListener('click', () => {
    enableMotionShake();
    if (state.status === 'menu' || !state.level) return;
    Sound.click();
    startLevel(state.level);
  });

  let soundOn = true;
  try { soundOn = localStorage.getItem('goose-sound') !== 'off'; } catch (e) {}
  Sound.enabled = soundOn;
  soundIcon.textContent = soundOn ? '🔊' : '🔇';
  btnSound.addEventListener('click', () => {
    soundOn = !soundOn;
    Sound.enabled = soundOn;
    soundIcon.textContent = soundOn ? '🔊' : '🔇';
    try { localStorage.setItem('goose-sound', soundOn ? 'on' : 'off'); } catch (e) {}
    if (soundOn) Sound.click();
  });

  // ===========================================================================
  // camera fit & resize
  // ===========================================================================
  function fitCamera() {
    const W = stageEl.clientWidth;
    const H = stageEl.clientHeight;
    if (!W || !H) return;
    camera.aspect = W / H;
    const bottomH = bottomEl.offsetHeight || 150;
    const topPad = 58;
    const availW = Math.max(140, W - 14);
    const availH = Math.max(160, H - bottomH - topPad - 6);
    const cap = 76 * clamp(W / 1280, 1, 1.35);
    const px = Math.min(availW / (2 * 3.05), availH / (2 * 3.35), cap);
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    baseDist = (H / 2) / (px * Math.tan(vFov / 2));
    const desiredY = topPad + availH / 2;
    camTarget.set(0, 0.55, (H / 2 - desiredY) / px);
    topPos.copy(camTarget).addScaledVector(camDir, baseDist);
    camera.position.copy(topPos);
    camera.up.set(0, 0, -1);
    camera.lookAt(camTarget);
    camera.updateProjectionMatrix();
  }

  function resize() {
    const W = stageEl.clientWidth;
    const H = stageEl.clientHeight;
    if (!W || !H) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false);
    fitCamera();
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 150));
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => resize());
    ro.observe(stageEl);
    ro.observe(bottomEl);
  }

  // ===========================================================================
  // main loop
  // ===========================================================================
  const clock = new THREE.Clock();
  let animTime = 0;

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    animTime += dt;

    physicsStep(dt);

    for (const it of state.items) {
      if (it.taken) {
        if (it.anim) {
          it.anim.t += dt / 0.26;
          const e = Math.min(1, it.anim.t);
          const k = easeOutCubic(e);
          it.group.position.y = it.anim.p0.y + 0.8 * k;
          it.group.scale.setScalar(it.baseScale * (1 - 0.82 * e));
          if (e >= 1) {
            const p0 = it.anim.p0;
            it.anim = null;
            it.group.visible = false;
            it.group.scale.setScalar(it.baseScale);
            it.group.position.copy(p0);
          }
        }
      } else {
        const target = it.baseScale * (state.hovered === it ? 1.07 : 1);
        const k = 1 - Math.exp(-14 * dt);
        const s = it.group.scale.x + (target - it.group.scale.x) * k;
        it.group.scale.setScalar(s);
      }
    }

    if (hintItem && animTime > hintUntil) {
      hintItem = null;
      refreshOutlines();
    }

    // wobble the wok + pile while shaking
    if (shakeT >= 0) {
      shakeT += dt;
      const k = Math.min(1, shakeT / shakeDurCur);
      const s = shakeAmpCur * Math.max(0, 1 - k);
      wokGroup.rotation.set(Math.sin(animTime * 62) * s, Math.cos(animTime * 54) * s * 0.8, Math.sin(animTime * 47) * s);
      wokGroup.position.set(Math.sin(animTime * 58) * s * 0.9, 0, Math.cos(animTime * 51) * s * 0.7);
      pile.rotation.set(Math.sin(animTime * 60) * s, Math.cos(animTime * 52) * s * 0.7, Math.sin(animTime * 45) * s * 0.8);
      pile.position.set(Math.sin(animTime * 56) * s * 0.8, 0, Math.cos(animTime * 49) * s * 0.6);
      if (k >= 1) {
        shakeT = -1;
        wokGroup.rotation.set(0, 0, 0);
        wokGroup.position.set(0, 0, 0);
        pile.rotation.set(0, 0, 0);
        pile.position.set(0, 0, 0);
      }
    }

    updateGoose(animTime);

    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i];
      const v = c.userData.v;
      v.y -= 4.6 * dt;
      c.position.x += v.x * dt;
      c.position.y += v.y * dt;
      c.position.z += v.z * dt;
      c.rotation.x += v.rx * dt;
      c.rotation.y += v.ry * dt;
      c.userData.life += dt;
      if (c.userData.life > 4.6) {
        scene.remove(c);
        if (c.material) c.material.dispose();
        confetti.splice(i, 1);
      }
    }

    // camera
    if (camMode === 'win') {
      winT = Math.min(1, winT + dt / 1.2);
      const e = winT * winT * (3 - 2 * winT);
      camera.up.set(0, 0, -1).lerp(_upFront, e).normalize();
      camera.position.lerpVectors(winFromPos, WIN_POS, e);
      _lookAt.lerpVectors(winFromTarget, WIN_TARGET, e);
      camera.lookAt(_lookAt);
    } else {
      camera.up.set(0, 0, -1);
      let tpx = 0, tpy = 0;
      if ((state.status === 'playing' || state.status === 'paused') && lastMove && !isCoarse) {
        tpx = lastMove.x / window.innerWidth - 0.5;
        tpy = lastMove.y / window.innerHeight - 0.5;
      }
      const pk = 1 - Math.exp(-5 * dt);
      parallaxX += (tpx - parallaxX) * pk;
      parallaxY += (tpy - parallaxY) * pk;
      camera.position.copy(topPos).addScaledVector(_right, parallaxX * 0.8).addScaledVector(_screenDown, parallaxY * 0.55);
      if (shakeT >= 0) {
        camera.position.x += Math.sin(animTime * 70) * shakeAmpCur * 0.3;
        camera.position.z += Math.cos(animTime * 62) * shakeAmpCur * 0.25;
      }
      camera.lookAt(camTarget);
    }

    if (state.status === 'playing') {
      const sec = Math.floor((Date.now() - state.startTime) / 1000);
      if (sec !== lastTimerSec) {
        lastTimerSec = sec;
        timeChip.textContent = fmtTime(sec);
      }
    }

    renderer.render(scene, camera);
  }

  // ===========================================================================
  // test hooks
  // ===========================================================================
  function clickablePoint() {
    let best = null;
    for (const it of state.items) {
      if (it.taken || !it.group.visible || it.anim) continue;
      const pt = itemHitPoint(it);
      if (pt) {
        if (!best || it.group.position.y > best.wy) best = { x: pt.x, y: pt.y, id: it.id, type: it.type, wy: it.group.position.y };
      }
    }
    if (!best) return null;
    return { x: best.x, y: best.y, id: best.id, type: best.type };
  }

  window.__game = {
    startLevel: startLevel,
    showStart: showStart,
    pause: pauseGame,
    resume: resumeGame,
    pickItem: pickItem,
    pickById: function (id) {
      const it = state.items.find((i) => i.id === id);
      if (it) pickItem(it);
    },
    state: function () {
      return {
        status: state.status, level: state.level, tray: state.tray.slice(),
        types: state.types.slice(),
        remaining: state.items.filter((it) => !it.taken).length,
        tools: Object.assign({}, state.tools), busy: state.busy, camMode: camMode,
        goose: gooseMode, hovered: state.hovered ? state.hovered.id : null,
        hint: hintItem ? hintItem.id : null
      };
    },
    positions: function () {
      return state.items.filter((it) => !it.taken).map((it) => {
        const p = it.group.position;
        return { id: it.id, type: it.type, x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3), r: +it.r.toFixed(3), sleeping: it.sleeping };
      });
    },
    clickablePoint: clickablePoint,
    itemAtClient: itemAtClient,
    shake: function (s, fromMotion) { return applyShakeImpulse(s == null ? 1 : s, !!fromMotion); },
    simulateMotion: onDeviceMotion,
    motionReset: function () { dynHist.length = 0; grav.init = false; lastMotionImpulse = 0; motionEvents = 0; },
    motionInfo: function () {
      return {
        secure: !!window.isSecureContext,
        attached: motionAttached,
        events: motionEvents,
        needsPermission: needsMotionPermission,
        listening: typeof window !== 'undefined' && motionAttached
      };
    },
    debug: function () {
      const ps = state.items.filter((it) => !it.taken).map((it) => it.group.position);
      let minY = 99, maxY = -99, maxRad = 0;
      for (const p of ps) {
        minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
        maxRad = Math.max(maxRad, Math.hypot(p.x, p.z));
      }
      return { count: ps.length, minY: +minY.toFixed(3), maxY: +maxY.toFixed(3), maxRad: +maxRad.toFixed(3), wokRim: WOK_RIM_R };
    }
  };

  // ===========================================================================
  // init
  // ===========================================================================
  resize();
  renderTray(-1);
  showStart();
  animate();

  // optional URL driven auto test: ?autotest=win | win2 | lose
  const autotest = params.get('autotest');
  if (autotest === 'win' || autotest === 'win2' || autotest === 'lose') {
    const lvl = autotest === 'win2' ? 2 : 1;
    startLevel(lvl);
    if (autotest === 'lose') {
      const types = state.types.slice(0, SLOT_COUNT);
      for (const t of types) {
        const it = state.items.find((i) => i.type === t && !i.taken);
        if (it) pickItem(it);
      }
    } else {
      const byType = new Map();
      for (const it of state.items) {
        if (!byType.has(it.type)) byType.set(it.type, []);
        byType.get(it.type).push(it);
      }
      for (const list of byType.values()) for (const it of list) pickItem(it);
    }
  }
})();
