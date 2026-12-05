// AGY Catgirl Pet Controller: WebGL2 soft-mesh rig + 2D FX + spring physics + headpat/poke/drag + AGY event reactions + optional .webm hybrid slot
import { Gfx, loadBitmap, shadowCanvas } from './gl.js';
import { CAT_FILES, CatRig, OPTIONAL_FILES, TH, TW, clamp, lerp } from './rig.js';
import { PetEffects } from './effects.js';
import { SpeechBank, toolCategory } from './dialogue.js';

const spring = (k, d) => ({ x: 0, v: 0, k, d });
function stepSpring(s, target, dt) {
  const a = s.k * (target - s.x) - s.d * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
}
const wind = (t, a, b) => Math.sin(t * a) * 0.6 + Math.sin(t * b + 1.3) * 0.4;

const FACES = ['base', 'smug', 'happy', 'focus', 'shock'];
const TURN_PX = 6;
const RUB_WINDOW = 1.25;
const SHY_SECS = 3.2;

export class CatgirlPet {
  constructor(opts) {
    this.root = opts.root;
    this.glCanvas = opts.glCanvas;
    this.fxCanvas = opts.fxCanvas;
    this.bubbleEl = opts.bubbleEl;
    this.bubbleTextEl = opts.bubbleTextEl;
    this.statusBadgeEl = opts.statusBadgeEl || null;
    this.videoEl = opts.videoEl || null;
    this.assetBase = opts.assetBase || '/assets/pet-custom/';
    this.skinBases = opts.skinBases || {
      custom: '/assets/pet-custom/',
      classic: '/assets/pet/',
    };
    this.skinId = opts.skin === 'classic' ? 'classic' : 'custom';
    this.assetBase = this.skinBases[this.skinId] || this.assetBase;
    this.webmBase = opts.webmBase || '/assets/webm/';
    this.mode = opts.mode || 'embedded'; // 'overlay' | 'embedded'
    this.onHitChange = opts.onHitChange || null;
    this.onRequestContextMenu = opts.onRequestContextMenu || null;
    this.onDragWindowStart = opts.onDragWindowStart || null;
    this.onDragWindow = opts.onDragWindow || null;
    this.onDragWindowEnd = opts.onDragWindowEnd || null;
    this.onHeadClick = opts.onHeadClick || null;

    this.rig = new CatRig(this.skinId);
    this.fx = new PetEffects();
    this.speech = new SpeechBank();

    this.gfx = null;
    this.fxCtx = this.fxCanvas.getContext('2d');
    this.textures = {};
    this.bitmaps = {};
    this.webmMap = {}; // actionName -> filename.webm (Phase 2 hybrid ready)
    this.activeVideo = null;

    this.config = {
      scale: 1.0,
      speechEnabled: true,
      ambientEnabled: true,
      motionEnabled: true,
      idleSleepSec: 90,
      tuckEdge: false,
      sidePose: 'auto', // 'auto' | 'ears' | 'head'
      quotaDisplay: 'pill',
      skin: this.skinId,
    };

    this.S = {
      head: spring(58, 10.5),
      hx: spring(48, 11),
      gazeX: spring(38, 9),
      gazeY: spring(38, 9),
      earL: spring(130, 7.5),
      earR: spring(120, 7.5),
      ahoge: spring(95, 4.6),
      tail: spring(30, 3.0),
      hairL: spring(20, 3.2),
      hairR: spring(20, 3.2),
      armL: spring(42, 6.8),
      armR: spring(42, 6.8),
      skirt: spring(28, 3.8),
    };

    this.st = {
      t: 0,
      w: 300,
      h: 380,
      dpr: 1,
      piv: [...this.rig.R.feet],
      P: [150, 360],
      groundY: 360,
      rot: 0,
      rotV: 0,
      sq: 1,
      sqV: 0,
      hopY: 0,
      hopVy: 0,
      hopX: 0,
      hopVx: 0,
      tuck: 0,
      tuckTarget: 0,
      peek: 0,
      sideMode: false,
      sidePeek: 1,
      sideEdgeX: 280,
      sideCenterY: 240,
      quotaOpen: false,
      quotaYield: 0,
      pawNudge: 0,
      expr: { base: 1, smug: 0, happy: 0, focus: 0, shock: 0, blink: 0, talk: 0 },
      wantFace: 'base',
      faceHoldUntil: 0,
      blinkAt: 2.6,
      blinkT: -1,
      doubleBlink: false,
      earTwitchAt: 3.4,
      workState: 'idle', // idle | thinking | working | error | done
      toolKind: 'tool_generic',
      workUntil: 0,
      asleep: false,
      idleSec: 0,
      ambientAt: 42,
      sleepTalkAt: 35,
      // Pointer & interaction
      ptr: [-999, -999],
      ptrPrev: [-999, -999],
      ptrVx: 0,
      ptrOver: false,
      hoverGlow: 0,
      dragging: false,
      dragStartScreen: [0, 0],
      dragLastScreen: [0, 0],
      dragMoved: false,
      dragVelX: 0,
      // Headpat state
      pat: 0,
      patSec: 0,
      shyCooldown: 0,
      rub: { turns: [], x: -1, dir: 0, run: 0, last: -9 },
      // Speech bubble
      talkUntil: 0,
      bubbleUntil: 0,
      lastClickAt: 0,
    };

    this._raf = 0;
    this._lastTs = 0;
    this._disposed = false;
    this._lastReportedHit = null;
  }

  async init() {
    const gl = this.glCanvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 not available');
    this.gfx = new Gfx(gl);
    await this._loadSkinAssets(this.skinId);

    // Handle WebGL context restore cleanly
    this.glCanvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.gfx.forget();
    });
    this.glCanvas.addEventListener('webglcontextrestored', () => {
      this.gfx.build();
      for (const [key, bmp] of Object.entries(this.bitmaps)) {
        this.textures[key] = this.gfx.texture(bmp, bmp.width, bmp.height);
      }
      const sc = shadowCanvas();
      this.textures.shadow = this.gfx.texture(sc, sc.width, sc.height);
    });

    this._bindInput();
    this.resize();
    window.addEventListener('resize', () => this.resize());

    this._lastTs = performance.now();
    this._loop(this._lastTs);
  }

  async _loadSkinAssets(skinId) {
    const nextSkin = skinId === 'classic' ? 'classic' : 'custom';
    const nextBase = this.skinBases[nextSkin] || this.assetBase;
    const bust = `?v=${Date.now()}`;
    const entries = Object.entries(CAT_FILES);
    const loaded = await Promise.all(
      entries.map(async ([key, file]) => {
        const url = `${nextBase}${file}${bust}`;
        const bmp = await loadBitmap(url, false);
        return [key, bmp];
      }),
    );

    const nextRig = new CatRig(nextSkin);
    const baseBmp = loaded.find(([k]) => k === 'base')[1];
    const hw = Math.ceil(baseBmp.width / 4);
    const hh = Math.ceil(baseBmp.height / 4);
    const hc = document.createElement('canvas');
    hc.width = hw;
    hc.height = hh;
    const hctx = hc.getContext('2d', { willReadFrequently: true });
    hctx.drawImage(baseBmp, 0, 0, hw, hh);
    const imgData = hctx.getImageData(0, 0, hw, hh);
    nextRig.buildHit(imgData.data, hw, hh);

    const gl = this.gfx.gl;
    if (!gl.isContextLost()) {
      for (const tex of this.gfx.textures) if (tex.t) gl.deleteTexture(tex.t);
      for (const m of this.gfx.meshes) {
        if (m.vao) gl.deleteVertexArray(m.vao);
        for (const b of [m.pb, m.ub, m.ib]) if (b) gl.deleteBuffer(b);
      }
    }
    this.gfx.textures.clear();
    this.gfx.meshes.clear();
    for (const m of nextRig.meshes()) this.gfx.add(m);

    this.bitmaps = {};
    this.textures = {};
    for (const [key, bmp] of loaded) {
      this.bitmaps[key] = bmp;
      this.textures[key] = this.gfx.texture(bmp, bmp.width, bmp.height);
    }
    for (const [key, file] of Object.entries(OPTIONAL_FILES)) {
      try {
        const bmp = await loadBitmap(`${nextBase}${file}${bust}`, false);
        this.bitmaps[key] = bmp;
        this.textures[key] = this.gfx.texture(bmp, bmp.width, bmp.height);
      } catch {}
    }
    const shC = shadowCanvas();
    this.textures.shadow = this.gfx.texture(shC, shC.width, shC.height);

    this.skinId = nextSkin;
    this.assetBase = nextBase;
    this.rig = nextRig;
    if (this.st.sideMode) {
      this.st.piv = [this.rig.SIDE.centerX, this.rig.SIDE.edge];
    } else {
      this.st.piv = [...this.rig.R.feet];
    }
  }

  async setSkin(skinId) {
    const nextSkin = skinId === 'classic' ? 'classic' : 'custom';
    if (nextSkin === this.skinId || !this.gfx) return;
    if (this._skinLoading) return;
    this._skinLoading = true;
    try {
      await this._loadSkinAssets(nextSkin);
    } catch (err) {
      console.error('[agy-catgirl-pet] skin switch failed:', err);
    } finally {
      this._skinLoading = false;
    }
  }

  applyConfig(partial) {
    Object.assign(this.config, partial || {});
    if (typeof partial?.tuckEdge === 'boolean') {
      this.setSideMode(partial.tuckEdge);
    }
    if (partial?.skin && partial.skin !== this.skinId) {
      void this.setSkin(partial.skin);
    }
    this.resize();
  }

  setQuotaOpen(open) {
    this.st.quotaOpen = !!open;
  }

  setSideMode(enabled) {
    const next = !!enabled;
    this.st.sideMode = next;
    this.st.tuckTarget = next ? 1 : 0;
    this.bubbleEl?.classList.toggle('side-mode', next);
    this.root?.classList.toggle('side-mode', next);
    const SIDE = this.rig.SIDE;
    if (next) {
      this.st.piv = [SIDE.centerX, SIDE.edge];
      this.st.rot = -Math.PI / 2;
      this.st.rotV = 0;
      this.st.P = [this.st.w, this.st.h * 0.56];
    } else {
      this.st.piv = [...this.rig.R.feet];
      this.st.rot = 0;
      this.st.rotV = 0;
      this.st.P = [this.st.w * (this.mode === 'embedded' ? 0.5 : 0.52), this.st.groundY];
    }
  }

  setWebmCatalog(map) {
    this.webmMap = map && typeof map === 'object' ? map : {};
  }

  resize() {
    const rect = this.root.getBoundingClientRect();
    const w = Math.max(160, Math.round(rect.width || window.innerWidth || 300));
    const h = Math.max(200, Math.round(rect.height || window.innerHeight || 380));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.st.w = w;
    this.st.h = h;
    this.st.dpr = dpr;

    for (const c of [this.glCanvas, this.fxCanvas]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    this.gfx.gl.viewport(0, 0, this.glCanvas.width, this.glCanvas.height);
    this.gfx.res = [w, h];
    this.gfx.off = [0, 0];
    this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Position feet comfortably near bottom-center (or right-edge ledge anchor in side-peek mode)
    const bottomReserve = this.mode === 'embedded' ? 32 : this.config.quotaDisplay === 'pill' ? 30 : 14;
    this.st.groundY = h - bottomReserve;
    const s = this.spriteScale();
    const SIDE = this.rig.SIDE;
    this.st.sideEdgeX = w - Math.max(10, Math.round(30 * s));
    this.st.sideCenterY = h * 0.65;
    if (this.st.sideMode) {
      this.st.piv = [SIDE.centerX, SIDE.edge];
      this.st.P[0] = this.st.sideEdgeX;
      this.st.P[1] = this.st.sideCenterY;
    } else {
      this.st.piv = [...this.rig.R.feet];
      this.st.P[0] = w * (this.mode === 'embedded' ? 0.5 : 0.52);
      this.st.P[1] = this.st.groundY;
    }
  }

  figHeight() {
    if (this.st.sideMode) {
      const baseH = Math.min(this.st.h * 1.15, this.st.w * 1.05);
      return clamp(baseH * this.config.scale, 180, Math.max(240, this.st.h * 1.4));
    }
    // Fit nicely inside the red box (~220..265px tall at scale 1.0); yield slightly when quota card is expanded in stand mode
    const maxByBox = Math.min(this.st.h * 0.7, this.st.w * 1.15);
    const yieldScale = 1 - 0.16 * (this.st.quotaYield || 0);
    return clamp(maxByBox * this.config.scale * yieldScale, 120, Math.max(180, this.st.h - 70));
  }

  spriteScale() {
    return this.figHeight() / TH;
  }

  toScreen(tx, ty) {
    const st = this.st;
    const s = this.spriteScale();
    const c = Math.cos(st.rot);
    const n = Math.sin(st.rot);
    const sx = Math.sqrt(Math.max(0.4, 2 - st.sq));
    const lx = (tx - st.piv[0]) * s * sx;
    const ly = (ty - st.piv[1]) * s * st.sq;
    return [st.P[0] + lx * c - ly * n, st.P[1] + lx * n + ly * c];
  }

  toTex(X, Y) {
    const st = this.st;
    const s = this.spriteScale();
    const c = Math.cos(-st.rot);
    const n = Math.sin(-st.rot);
    const dx = X - st.P[0];
    const dy = Y - st.P[1];
    const lx = dx * c - dy * n;
    const ly = dx * n + dy * c;
    const sx = Math.sqrt(Math.max(0.4, 2 - st.sq));
    return [st.piv[0] + lx / (s * sx), st.piv[1] + ly / (s * st.sq)];
  }

  hitTest(x, y) {
    const ah = this.rig.profile.AHOGE;
    const tl = this.rig.profile.TAIL;
    const SIDE = this.rig.SIDE;
    if (this.st.sideMode) {
      const s = this.spriteScale();
      const edgeX = this.st.sideEdgeX;
      const cy = this.st.sideCenterY;
      const cx = SIDE.centerX;
      const onLeftPaw =
        x >= edgeX - 54 * s &&
        x <= this.st.w &&
        y >= cy + (cx - 274) * s &&
        y <= cy + (cx - 176) * s;
      const onRightPaw =
        x >= edgeX - 54 * s &&
        x <= this.st.w &&
        y >= cy + (cx - 550) * s &&
        y <= cy + (cx - 452) * s;
      if (onLeftPaw || onRightPaw) return true;
      if (x > edgeX) return false;
      const [tx, ty] = this.toTex(x, y);
      if (ty > SIDE.edge + 12) return false;
      if (this.rig.opaque(tx, ty)) return true;
      if (tx >= ah.x && tx <= ah.x + ah.w && ty >= ah.y && ty <= ah.y + ah.h) return true;
      return false;
    }
    const [tx, ty] = this.toTex(x, y);
    if (this.rig.opaque(tx, ty)) return true;
    if (tx >= ah.x && tx <= ah.x + ah.w && ty >= ah.y && ty <= ah.y + ah.h) return true;
    if (tx >= tl.x && tx <= tl.x + tl.w && ty >= tl.y && ty <= tl.y + tl.h) return true;
    return false;
  }

  onHead(x, y) {
    if (!this.hitTest(x, y)) return false;
    const [, ty] = this.toTex(x, y);
    return ty < this.rig.R.neck[1] - 40;
  }

  // --- Public Event Drivers (called from AGY Hooks SSE or Aux Pane buttons) ---

  handleAgyEvent(ev) {
    if (!ev || !ev.type) return;
    const st = this.st;
    st.idleSec = 0;

    if (ev.type === 'say') {
      if (ev.face && FACES.includes(ev.face)) this.setFace(ev.face, ev.duration || 5);
      if (ev.text) this.say(ev.text, ev.duration || 5.5);
      return;
    }

    if (ev.type === 'sleep') {
      this.enterSleep(true);
      return;
    }
    if (ev.type === 'wake') {
      this.wakeUp(true);
      return;
    }
    if (ev.type === 'tuck') {
      this.setSideMode(!!ev.value);
      this.say(this.speech.pick(ev.value ? 'tuck_edge' : 'wake'), 4);
      return;
    }
    if (ev.type === 'side-pose') {
      if (ev.sidePose) this.config.sidePose = ev.sidePose;
      if (typeof ev.tuckEdge === 'boolean') this.setSideMode(ev.tuckEdge);
      return;
    }

    if (st.asleep) this.wakeUp(false);

    switch (ev.type) {
      case 'SessionStart':
      case 'greet': {
        st.workState = 'idle';
        this.hop(14);
        this.setFace('smug', 5);
        this._pulseEars(0.18, -0.14);
        this.say(ev.text || this.speech.pick('greet'), 5.5);
        this.playOptionalWebm('greet');
        break;
      }
      case 'PreInvocation':
      case 'thinking': {
        st.workState = 'thinking';
        st.workUntil = st.t + 60;
        this.setFace('focus', 60);
        this._pulseEars(0.14, -0.12);
        this.S.ahoge.v += 2.2;
        this._setBadge('思考中');
        if (!ev.silent) this.say(ev.text || this.speech.pick('thinking'), 5.0);
        this.playOptionalWebm('thinking');
        break;
      }
      case 'PostToolUse':
      case 'tool': {
        if (ev.error) {
          st.workState = 'error';
          st.workUntil = st.t + 9;
          this.hop(16);
          this.setFace('shock', 6.5);
          this._pulseEars(-0.22, 0.22);
          this.S.tail.v += 3.6;
          this.fx.spawnErrorPuff(...this.toScreen(...this.rig.R.headTop));
          this._setBadge('报错炸毛');
          const detail = ev.toolName ? `（${ev.toolName}）` : '';
          this.say((ev.text || this.speech.pick('error')) + detail, 6.5);
          this.playOptionalWebm('error');
        } else {
          st.workState = 'working';
          st.toolKind = toolCategory(ev.toolName || ev.toolKind || '');
          st.workUntil = st.t + 25;
          this.setFace('focus', 20);
          this.S.armL.v -= 1.2;
          this.S.armR.v += 1.2;
          this.S.tail.v += 1.4;
          this._setBadge(ev.toolName ? `执行 ${ev.toolName}` : '干活中');
          // Avoid spamming bubble on rapid consecutive tool calls
          if (st.t > st.bubbleUntil - 1.2 || ev.forceSay) {
            this.say(ev.text || this.speech.pick(st.toolKind), 4.5);
          }
          this.playOptionalWebm('working');
        }
        break;
      }
      case 'PostInvocation': {
        if (st.workState === 'thinking' || st.workState === 'working') {
          st.workUntil = st.t + 12;
        }
        break;
      }
      case 'Stop':
      case 'done': {
        const reason = String(ev.terminationReason || 'NO_TOOL_CALL');
        if (reason === 'ERROR' || ev.error) {
          st.workState = 'error';
          st.workUntil = st.t + 8;
          this.setFace('shock', 6);
          this.fx.spawnErrorPuff(...this.toScreen(...this.rig.R.headTop));
          this._setBadge('执行异常');
          this.say(ev.text || this.speech.pick('error'), 6);
        } else if (reason === 'USER_CANCELED') {
          st.workState = 'idle';
          this.setFace('smug', 5);
          this._setBadge('');
          this.say(ev.text || this.speech.pick('cancel'), 4.8);
        } else {
          st.workState = 'done';
          st.workUntil = st.t + 6;
          this.hop(18);
          this.setFace('happy', 5.2);
          this.fx.burstStars(...this.toScreen(...this.rig.R.headTop), 11);
          this._pulseEars(0.2, -0.18);
          this._setBadge('完工');
          this.say(ev.text || this.speech.pick('done'), 5.8);
          this.playOptionalWebm('done');
        }
        break;
      }
      case 'idle': {
        st.workState = 'idle';
        this.setFace('base', 0);
        this._setBadge('');
        break;
      }
      default:
        break;
    }
  }

  playOptionalWebm(actionName) {
    if (!this.videoEl) return;
    const file = this.webmMap[actionName];
    if (!file) return;
    this.activeVideo = actionName;
    this.videoEl.src = `${this.webmBase}${encodeURIComponent(file)}`;
    this.videoEl.currentTime = 0;
    this.videoEl.style.opacity = '1';
    this.glCanvas.style.opacity = '0';
    this.videoEl.play().catch(() => this._stopWebm());
    this.videoEl.onended = () => this._stopWebm();
  }

  _stopWebm() {
    if (!this.videoEl) return;
    this.activeVideo = null;
    this.videoEl.style.opacity = '0';
    this.glCanvas.style.opacity = '1';
  }

  setFace(face, durationSec = 4) {
    this.st.wantFace = FACES.includes(face) ? face : 'base';
    this.st.faceHoldUntil = durationSec > 0 ? this.st.t + durationSec : 0;
  }

  say(text, durationSec = 5.0) {
    if (!text || !this.config.speechEnabled) return;
    this.bubbleTextEl.textContent = text;
    this.bubbleEl.classList.remove('tone-idle', 'tone-focus', 'tone-done', 'tone-error');
    const ws = this.st.workState;
    const tone =
      ws === 'error'
        ? 'tone-error'
        : ws === 'done'
          ? 'tone-done'
          : ws === 'thinking' || ws === 'working'
            ? 'tone-focus'
            : 'tone-idle';
    this.bubbleEl.classList.add(tone, 'visible');
    this.st.bubbleUntil = this.st.t + durationSec;
    this.st.talkUntil = this.st.t + Math.min(2.2, Math.max(0.9, text.length * 0.08));
  }

  hideBubble() {
    this.bubbleEl.classList.remove('visible');
    this.st.bubbleUntil = 0;
  }

  _setBadge(label) {
    if (!this.statusBadgeEl) return;
    if (!label) {
      this.statusBadgeEl.classList.remove('visible');
      return;
    }
    this.statusBadgeEl.textContent = label;
    this.statusBadgeEl.classList.add('visible');
  }

  hop(strength = 14) {
    this.st.hopVy = -strength * 14;
    this.st.sqV = -3.4;
    this.S.ahoge.v += 2.6;
    this.S.tail.v += 2.0;
    this.S.skirt.v += 16;
  }

  _pulseEars(lVel, rVel) {
    this.S.earL.v += lVel * 12;
    this.S.earR.v += rVel * 12;
  }

  enterSleep(announce = false) {
    if (this.st.asleep) return;
    this.st.asleep = true;
    this.st.workState = 'idle';
    this.st.wantFace = 'base';
    this.st.sleepTalkAt = this.st.t + 28 + Math.random() * 25;
    this._setBadge('打盹中');
    if (announce) this.say(this.speech.pick('sleep_enter'), 4.5);
  }

  wakeUp(announce = true) {
    if (!this.st.asleep) return;
    this.st.asleep = false;
    this.st.idleSec = 0;
    const [fx, fy] = this.toScreen(...this.rig.R.faceCenter);
    this.fx.spawnPopRing(fx + 8, fy + 9);
    this.hop(13);
    this.setFace('shock', 1.2);
    this._pulseEars(0.24, -0.22);
    this._setBadge('');
    if (announce) this.say(this.speech.pick('wake'), 4.5);
  }

  // --- Input Handling (Click, Headpat Rub, Drag Window / Stage, Right-Click Menu) ---

  _bindInput() {
    const el = this.root;

    const reportHit = (hit) => {
      // Always re-assert hit=true cleanly if state was invalidated; main.cjs already deduplicates cheaply
      if (hit !== this._lastReportedHit || (hit && !this._hitSynced)) {
        this._lastReportedHit = hit;
        this._hitSynced = true;
        if (this.onHitChange) this.onHitChange(hit);
      }
    };

    this.resetHitState = () => {
      this._lastReportedHit = null;
      this._hitSynced = false;
      if (this.st.dragging) {
        this.st.dragging = false;
      }
    };

    this.setRenderPaused = (paused) => {
      const next = !!paused;
      if (this._paused === next) return;
      this._paused = next;
      if (this._paused) {
        if (this._raf) {
          cancelAnimationFrame(this._raf);
          this._raf = 0;
        }
        this.st.ptrOver = false;
        this.st.hoverGlow = 0;
        if (this.gfx && !this.gfx.gl.isContextLost()) {
          const gl = this.gfx.gl;
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
        this.fxCtx?.clearRect(0, 0, this.st.w, this.st.h);
      } else if (!this._disposed && !this._raf) {
        const now = performance.now();
        this._lastTs = now;
        this._lastRenderTs = 0;
        this._raf = requestAnimationFrame((ts) => this._loop(ts));
      }
    };

    this.updateExternalCursor = (x, y) => {
      if (this._paused || this.st.dragging) return;
      this.st.ptr = [x, y];
      const hit = this.hitTest(x, y);
      this.st.ptrOver = hit;
      const topEl = document.elementFromPoint(x, y);
      const overUi = !!topEl?.closest?.('.pet-menu, .pet-bubble.interactive, .pet-quota-pill, .pet-quota-card.visible');
      reportHit(hit || overUi);
    };

    const getLocal = (e) => {
      const rect = el.getBoundingClientRect();
      return [e.clientX - rect.left, e.clientY - rect.top];
    };

    el.addEventListener('pointerenter', () => {
      this._lastReportedHit = null;
      this._hitSynced = false;
    });

    el.addEventListener('pointermove', (e) => {
      if (this._paused) return;
      const [x, y] = getLocal(e);
      this.st.ptr = [x, y];
      const hit = this.hitTest(x, y);
      this.st.ptrOver = hit;

      // Keep interactive if hovering catgirl, dragging, or hovering visible menu / quota HUD
      const overUi = !!e.target?.closest?.('.pet-menu, .pet-bubble.interactive, .pet-quota-pill, .pet-quota-card.visible');
      reportHit(hit || overUi || this.st.dragging);

      if (this.st.dragging) {
        const dx = e.screenX - this.st.dragLastScreen[0];
        const dy = e.screenY - this.st.dragLastScreen[1];
        this.st.dragLastScreen = [e.screenX, e.screenY];
        this.st.dragVelX = lerp(this.st.dragVelX, dx, 0.45);
        if (Math.hypot(e.screenX - this.st.dragStartScreen[0], e.screenY - this.st.dragStartScreen[1]) > 5) {
          if (!this.st.dragMoved) {
            this.st.dragMoved = true;
            if (this.mode === 'overlay' && this.onDragWindowStart) {
              this.onDragWindowStart();
            }
          }
        }
        if (this.mode === 'overlay' && this.st.dragMoved && this.onDragWindow && !this.onDragWindowStart) {
          this.onDragWindow(dx, dy);
        } else if (this.mode === 'embedded') {
          this.st.P[0] = clamp(this.st.P[0] + dx, 48, this.st.w - 48);
        }
        // Dangling inertia while held
        this.st.rotV -= clamp(dx, -25, 25) * 0.025;
        this.S.hairL.v -= clamp(dx, -25, 25) * 0.9;
        this.S.hairR.v -= clamp(dx, -25, 25) * 0.9;
        this.S.tail.v -= clamp(dx, -25, 25) * 0.08;
        return;
      }

      // Check headpat rubbing motion (no button down)
      if (e.buttons === 0 && !this.st.asleep && this.st.shyCooldown <= 0) {
        this._handleRub(x, y);
      }
    });

    el.addEventListener('pointerleave', () => {
      this.st.ptr = [-999, -999];
      this.st.ptrOver = false;
      this.st.rub.x = -1;
      if (!this.st.dragging) reportHit(false);
    });

    el.addEventListener('pointerdown', (e) => {
      if (this._paused) return;
      if (e.button === 2) return; // contextmenu handles right-click
      if (e.target?.closest?.('.pet-quota-pill, .pet-quota-card, .pet-menu')) return;
      const [x, y] = getLocal(e);
      if (!this.hitTest(x, y)) return;

      this.st.idleSec = 0;
      if (this.st.asleep) {
        this.wakeUp(true);
        return;
      }

      this.st.dragging = true;
      this.st.dragMoved = false;
      this.st.dragStartScreen = [e.screenX, e.screenY];
      this.st.dragLastScreen = [e.screenX, e.screenY];
      this.st.dragDownLocal = [x, y];
      this.st.dragVelX = 0;
      reportHit(true);
      try {
        el.setPointerCapture(e.pointerId);
      } catch {}
    });

    const endDrag = (e) => {
      if (!this.st.dragging) return;
      this.st.dragging = false;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {}

      if (!this.st.dragMoved) {
        // Click / Double-click poke (or optional head-click hook for quota toggle)
        const now = performance.now();
        const isDbl = now - this.st.lastClickAt < 340;
        this.st.lastClickAt = now;
        const [dx, dy] = this.st.dragDownLocal || [0, 0];
        if (!isDbl && this.onHeadClick && this.onHead(dx, dy)) {
          const handled = this.onHeadClick();
          if (handled) {
            this.st.sqV = -2.4;
            this._pulseEars(0.14, -0.14);
            return;
          }
        }
        this._onPoke(isDbl);
      } else {
        // Landed after drag!
        this.st.sqV = -3.8;
        this.S.skirt.v += 18;
        this.S.ahoge.v += 2.2;
        if (this.mode === 'overlay' && this.onDragWindowEnd) {
          this.onDragWindowEnd();
        }
        this.say(this.speech.pick('drag_drop'), 3.2);
      }
    };

    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('blur', () => {
      if (this.st.dragging) endDrag({ pointerId: -1 });
      this._lastReportedHit = null;
      this._hitSynced = false;
    });

    el.addEventListener('contextmenu', (e) => {
      const [x, y] = getLocal(e);
      if (!this.hitTest(x, y)) return;
      e.preventDefault();
      this.st.idleSec = 0;
      if (this.onRequestContextMenu) {
        this.onRequestContextMenu(e.clientX, e.clientY);
      }
    });
  }

  _handleRub(x, y) {
    const st = this.st;
    const U = st.rub;
    if (!this.onHead(x, y)) {
      U.x = -1;
      return;
    }
    const dx = U.x < 0 ? 0 : x - U.x;
    U.x = x;
    if (!dx) return;
    const dir = Math.sign(dx);
    if (dir !== U.dir) {
      if (U.run >= TURN_PX) U.turns.push(st.t);
      U.dir = dir;
      U.run = 0;
    }
    U.run += Math.abs(dx);
    U.last = st.t;
    // Hand pushes ahoge and ears softly
    if (this.config.motionEnabled && st.pat > 0.2) {
      const k = clamp(dx, -20, 20);
      this.S.ahoge.v += k * 0.045;
      this.S.earL.v += k * 0.008;
      this.S.earR.v += k * 0.008;
    }
  }

  _onPoke(isDouble) {
    const st = this.st;
    st.idleSec = 0;
    this.st.sqV = isDouble ? -5.2 : -3.8;
    this.S.ahoge.v += (Math.random() < 0.5 ? 1 : -1) * 3.8;
    this.S.tail.v += 3.2;
    this._pulseEars(0.22, -0.2);

    if (isDouble) {
      // Double-click playful hop + burst stars
      this.hop(19);
      this.setFace('happy', 3.5);
      this.fx.burstStars(...this.toScreen(...this.rig.R.headTop), 8);
      this.say(this.speech.pick('pat_start'), 4.0);
    } else {
      const face = Math.random() < 0.72 ? 'smug' : 'happy';
      this.setFace(face, 4.2);
      this.say(this.speech.pick('poke'), 4.2);
    }
  }

  // --- Main Simulation & Render Loop ---

  _loop(now) {
    if (this._disposed || this._paused) {
      this._raf = 0;
      return;
    }

    // Adaptive FPS cap prevents high-refresh (144Hz+) monitors from saturating the GPU compositor
    // with transparent DWM readbacks while keeping active animations crisp and smooth.
    const st = this.st;
    const lowActivity =
      !st.dragging &&
      !st.ptrOver &&
      st.workState === 'idle' &&
      st.t >= st.bubbleUntil &&
      st.pat < 0.05 &&
      (st.asleep || st.idleSec > 12);
    const minFrameMs = lowActivity ? 66 : 24; // ~15fps sleeping/idle, ~40fps active

    if (!this._lastRenderTs || now - this._lastRenderTs >= minFrameMs) {
      const dt = Math.min(0.08, Math.max(0.001, (now - this._lastTs) / 1000));
      this._lastTs = now;
      this._lastRenderTs = now;
      this._update(dt);
      this._render();
    }

    this._raf = requestAnimationFrame((ts) => this._loop(ts));
  }

  _update(dt) {
    const st = this.st;
    const S = this.S;
    const motion = this.config.motionEnabled;
    st.t += dt;
    const t = st.t;

    // 1. Speech bubble & talk mouth timers
    if (st.bubbleUntil > 0 && t >= st.bubbleUntil) {
      this.hideBubble();
    }
    const talkTarget = t < st.talkUntil && !st.asleep ? (Math.sin(t * 24) > -0.15 ? 0.92 : 0.0) : 0;
    st.expr.talk = lerp(st.expr.talk, talkTarget, Math.min(1, dt * 26));

    // 2. Work state expiry & idle sleep counter
    if (st.workState !== 'idle' && st.workUntil > 0 && t >= st.workUntil) {
      st.workState = 'idle';
      this._setBadge('');
    }
    if (st.faceHoldUntil > 0 && t >= st.faceHoldUntil && st.workState === 'idle') {
      st.wantFace = 'base';
      st.faceHoldUntil = 0;
    }

    if (st.workState === 'idle' && !st.dragging && !st.ptrOver) {
      st.idleSec += dt;
      if (!st.asleep && this.config.idleSleepSec > 0 && st.idleSec >= this.config.idleSleepSec) {
        this.enterSleep(true);
      }
    } else if (st.workState !== 'idle') {
      st.idleSec = 0;
    }

    // 3. Ambient snarky comment or sleep talk
    if (st.asleep && t >= st.sleepTalkAt) {
      st.sleepTalkAt = t + 38 + Math.random() * 35;
      if (this.config.ambientEnabled) this.say(this.speech.pick('sleep_talk'), 4.2);
    } else if (!st.asleep && st.workState === 'idle' && t >= st.ambientAt) {
      st.ambientAt = t + 75 + Math.random() * 80;
      if (this.config.ambientEnabled && st.bubbleUntil <= t) {
        this.setFace('smug', 4.5);
        this.say(this.speech.pick('ambient'), 5.2);
      }
    }

    // 4. Headpat evaluation (two back-and-forth turns inside RUB_WINDOW)
    st.shyCooldown = Math.max(0, st.shyCooldown - dt);
    const U = st.rub;
    U.turns = U.turns.filter((ts) => t - ts <= RUB_WINDOW);
    const rubbing = !st.asleep && !st.dragging && st.shyCooldown <= 0 && U.turns.length >= 2 && t - U.last <= 0.65;
    if (rubbing) {
      const wasLow = st.pat < 0.3;
      st.pat = Math.min(1, st.pat + dt * 3.2);
      st.patSec += dt;
      st.idleSec = 0;
      if (wasLow && st.pat >= 0.3 && t > st.bubbleUntil - 0.5) {
        this.say(this.speech.pick('pat_start'), 3.8);
      }
      if (st.patSec >= SHY_SECS) {
        // Shy hop away!
        st.pat = 0;
        st.patSec = 0;
        st.shyCooldown = 5.0;
        U.turns = [];
        this.hop(18);
        st.hopVx = (Math.random() < 0.5 ? -1 : 1) * 90;
        this.setFace('happy', 3.5);
        this.fx.burstStars(...this.toScreen(...this.rig.R.headTop), 9);
        this.say(this.speech.pick('pat_shy'), 4.5);
      }
    } else {
      st.pat = Math.max(0, st.pat - dt * 2.5);
      if (st.pat <= 0.05) st.patSec = Math.max(0, st.patSec - dt * 2);
    }

    // 5. Blink timer (natural double-blinks & closed eyes while sleeping)
    if (st.asleep) {
      st.expr.blink = lerp(st.expr.blink, 1, Math.min(1, dt * 6));
    } else {
      if (st.blinkT >= 0) {
        st.blinkT += dt;
        const dur = 0.16;
        if (st.blinkT >= dur) {
          st.blinkT = -1;
          st.expr.blink = 0;
          if (st.doubleBlink) {
            st.doubleBlink = false;
            st.blinkAt = t + 0.13;
          } else {
            st.blinkAt = t + 2.4 + Math.random() * 3.4;
            st.doubleBlink = Math.random() < 0.22;
          }
        } else {
          st.expr.blink = Math.sin((st.blinkT / dur) * Math.PI);
        }
      } else if (t >= st.blinkAt) {
        st.blinkT = 0;
      } else {
        st.expr.blink = lerp(st.expr.blink, 0, Math.min(1, dt * 18));
      }
    }

    // 6. Smooth expression weights
    const effectiveFace = st.pat > 0.3 ? 'happy' : st.asleep ? 'base' : st.wantFace;
    for (const f of FACES) {
      if (f === 'base') continue;
      const target = effectiveFace === f ? 1 : 0;
      st.expr[f] = lerp(st.expr[f], target, Math.min(1, dt * 14));
    }

    // 7. Random cat-ear twitches
    if (!st.asleep && motion && t >= st.earTwitchAt) {
      st.earTwitchAt = t + 2.8 + Math.random() * 4.5;
      if (Math.random() < 0.55) S.earL.v += (Math.random() < 0.5 ? 1 : -1) * 2.4;
      else S.earR.v += (Math.random() < 0.5 ? 1 : -1) * 2.2;
    }

    // 8. Hop, squash-stretch, rotation & 2-state side-edge peek motion
    st.tuck = lerp(st.tuck, st.tuckTarget, Math.min(1, dt * 6));
    const posePref = this.config.sidePose || 'auto';
    let targetSidePeek = 1.0;
    if (st.sideMode) {
      if (posePref === 'ears') {
        targetSidePeek = 0.0;
      } else if (posePref === 'head') {
        targetSidePeek = 1.0;
      } else {
        const activeNeed =
          st.ptrOver ||
          st.dragging ||
          st.workState !== 'idle' ||
          t < st.bubbleUntil ||
          st.pat > 0.05 ||
          st.idleSec < 6.0;
        targetSidePeek = st.asleep ? 0.0 : activeNeed ? 1.0 : 0.0;
      }
    }
    const prevPeek = st.sidePeek;
    st.sidePeek = lerp(st.sidePeek, targetSidePeek, Math.min(1, dt * 6.2));
    st.pawNudge = lerp(st.pawNudge, clamp((st.sidePeek - prevPeek) * -45, -3.5, 3.5), Math.min(1, dt * 14));

    if (st.hopY < 0 || st.hopVy !== 0) {
      st.hopVy += 980 * dt;
      st.hopY += st.hopVy * dt;
      if (st.hopY >= 0) {
        st.hopY = 0;
        st.hopVy = 0;
        st.sqV = -4.2; // soft landing squish!
      }
    }
    st.hopX = lerp(st.hopX + st.hopVx * dt, 0, Math.min(1, dt * 5.5));
    st.hopVx *= Math.pow(0.08, dt);

    // Squash-and-stretch spring around 1.0
    const sqA = 140 * (1 - st.sq) - 13 * st.sqV;
    st.sqV += sqA * dt;
    st.sq = clamp(st.sq + st.sqV * dt, 0.82, 1.18);

    // Whole-body rotation spring (-90 deg sideways in Side-Edge Peek mode!)
    const rotTarget = st.sideMode
      ? -Math.PI / 2 + (st.dragging ? clamp(-st.dragVelX * 0.008, -0.14, 0.14) : 0)
      : st.dragging
        ? clamp(-st.dragVelX * 0.014, -0.28, 0.28)
        : 0;
    const rotA = (st.dragging ? 42 : 75) * (rotTarget - st.rot) - (st.dragging ? 6.5 : 10) * st.rotV;
    st.rotV += rotA * dt;
    st.rot = st.sideMode
      ? clamp(st.rot + st.rotV * dt, -Math.PI / 2 - 0.35, -Math.PI / 2 + 0.35)
      : clamp(st.rot + st.rotV * dt, -0.45, 0.45);

    // Anchor screen position P
    st.quotaYield = lerp(st.quotaYield || 0, !st.sideMode && st.quotaOpen ? 1 : 0, Math.min(1, dt * 10));
    if (st.sideMode) {
      const s = this.spriteScale();
      const SIDE = this.rig.SIDE;
      st.sideEdgeX = st.w - Math.max(10, Math.round(30 * s));
      st.sideCenterY = st.h * 0.65;
      const hideDist = (SIDE.edge - SIDE.ears) * s * (1 - st.sidePeek);
      const hopPull = st.hopY * 0.3;
      st.P[0] = lerp(st.P[0], st.sideEdgeX + hideDist + hopPull, Math.min(1, dt * 12));
      st.P[1] = lerp(st.P[1], st.sideCenterY, Math.min(1, dt * 14));
    } else {
      const anchorFrac = this.mode === 'embedded' ? 0.5 : 0.54;
      const baseX = st.w * anchorFrac + st.hopX;
      const baseY = st.groundY + st.hopY - (st.dragging ? 12 : 0) + (st.quotaYield || 0) * 6;
      st.P[0] = lerp(st.P[0], baseX, Math.min(1, dt * 14));
      st.P[1] = lerp(st.P[1], baseY, Math.min(1, dt * 20));
    }

    // Hover glow
    st.hoverGlow = lerp(st.hoverGlow, st.ptrOver && !st.dragging ? 1 : 0, Math.min(1, dt * 9));

    // 9. Spring targets for head gaze, ears, ahoge, tail, wavy hair, arms, skirt
    let gazeTx = 0;
    let gazeTy = 0;
    let headTilt = 0;
    if (motion && !st.asleep && st.ptr[0] > -500) {
      const [fcx, fcy] = this.toScreen(...this.rig.R.faceCenter);
      const dx = clamp((st.ptr[0] - fcx) / 140, -1, 1);
      const dy = clamp((st.ptr[1] - fcy) / 140, -1, 1);
      gazeTx = dx;
      gazeTy = dy;
      headTilt = dx * 0.085;
    }

    if (st.pat > 0.1) {
      headTilt += Math.sin(t * 6.5) * 0.07 * st.pat;
    } else if (st.asleep) {
      headTilt = 0.09 + Math.sin(t * 1.1) * 0.025;
    } else if (st.workState === 'thinking') {
      headTilt = -0.07 + Math.sin(t * 1.8) * 0.035;
    } else if (st.workState === 'error') {
      headTilt = Math.sin(t * 18) * 0.035;
    } else if (motion) {
      headTilt += wind(t, 0.55, 0.92) * 0.028;
    }

    const hxTarget = st.asleep ? 14 : st.pat > 0.2 ? 9 * st.pat : st.workState === 'working' ? 4 : 0;

    // Cat ear targets (flatten happily when patted, perk up when thinking, flatten annoyed on error)
    let earLT = 0;
    let earRT = 0;
    if (st.pat > 0.15) {
      earLT = -0.18 * st.pat;
      earRT = 0.18 * st.pat;
    } else if (st.asleep) {
      earLT = -0.14;
      earRT = 0.12;
    } else if (st.workState === 'thinking') {
      earLT = 0.08;
      earRT = -0.07;
    } else if (st.workState === 'error') {
      earLT = -0.22;
      earRT = 0.2;
    }

    // Ahoge bounces cheerfully or droops when sleeping/error
    const ahogeT = st.asleep
      ? 0.24
      : st.workState === 'error'
        ? 0.3
        : motion
          ? wind(t, 1.35, 2.2) * 0.12 - headTilt * 1.1
          : 0;

    // Fluffy cat tail swishes lazily in idle, faster when working/done, slow when sleepy
    const tailFreq = st.asleep ? 0.5 : st.workState === 'done' ? 3.8 : st.workState === 'working' ? 2.4 : 1.15;
    const tailAmp = st.asleep ? 0.08 : st.workState === 'done' ? 0.28 : st.workState === 'error' ? 0.24 : 0.17;
    const tailT = motion ? Math.sin(t * tailFreq) * tailAmp + Math.sin(t * tailFreq * 0.47 + 1.1) * (tailAmp * 0.4) : 0;

    const hairWind = motion ? wind(t, 0.95, 1.65) * 9.0 : 0;
    const armBob = motion
      ? st.workState === 'working'
        ? Math.sin(t * 7.5) * 0.065
        : Math.sin(t * 1.65) * 0.025
      : 0;

    stepSpring(S.head, headTilt, dt);
    stepSpring(S.hx, hxTarget, dt);
    stepSpring(S.gazeX, gazeTx, dt);
    stepSpring(S.gazeY, gazeTy, dt);
    stepSpring(S.earL, earLT, dt);
    stepSpring(S.earR, earRT, dt);
    stepSpring(S.ahoge, ahogeT, dt);
    stepSpring(S.tail, tailT, dt);
    stepSpring(S.hairL, hairWind - st.rot * 28, dt);
    stepSpring(S.hairR, hairWind * 0.92 - st.rot * 28, dt);
    stepSpring(S.armL, armBob - st.rot * 0.25, dt);
    stepSpring(S.armR, -armBob - st.rot * 0.25, dt);
    stepSpring(S.skirt, hairWind * 0.6 - st.rot * 22, dt);

    // 10. Update 2D FX
    const anchors = {
      headTop: this.toScreen(...this.rig.R.headTop),
      hairpin: this.toScreen(...this.rig.R.hairpin),
      faceCenter: this.toScreen(...this.rig.R.faceCenter),
    };
    this.fx.update(dt, st, anchors);
  }

  _render() {
    const gl = this.gfx.gl;
    if (gl.isContextLost()) return;
    const s = this.spriteScale();

    this.rig.pose(this.st, this.S, s);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.rig.draw(this.gfx, this.textures, this.st, 1, this.st.hoverGlow);

    // 2D overlay effects
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.st.w, this.st.h);
    const anchors = {
      headTop: this.toScreen(...this.rig.R.headTop),
      hairpin: this.toScreen(...this.rig.R.hairpin),
      faceCenter: this.toScreen(...this.rig.R.faceCenter),
    };
    this.fx.draw(ctx, this.st, anchors, s);
  }

  dispose() {
    this._disposed = true;
    cancelAnimationFrame(this._raf);
    this.gfx?.dispose();
  }
}
