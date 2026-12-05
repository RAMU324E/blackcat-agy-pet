// AGY Catgirl Soft-Field WebGL2 Rig (multi-skin 'custom' | 'classic' + 2-state 90-deg side-edge peek mode)
import { gridMesh } from './gl.js';

export const TW = 720;
export const TH = 1160;

export const CAT_FILES = {
  base: 'cat_base.webp',
  ahoge: 'cat_ahoge.webp',
  tail: 'cat_tail.webp',
  blink: 'cat_face_blink.webp',
  smug: 'cat_face_smug.webp',
  happy: 'cat_face_happy.webp',
  focus: 'cat_face_focus.webp',
  shock: 'cat_face_shock.webp',
  talk: 'cat_face_talk.webp',
};

export const OPTIONAL_FILES = {
  sideArms: 'cat_side_arms.webp',
};

export const sm = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;

function capsule(p, a, b, r, f) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const len2 = abx * abx + aby * aby || 1;
  const t = clamp(((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / len2, 0, 1);
  const dx = p[0] - (a[0] + abx * t);
  const dy = p[1] - (a[1] + aby * t);
  return { w: 1 - sm(r, r + f, Math.hypot(dx, dy)), t };
}

const FIELDS = ['head', 'earL', 'earR', 'hairL', 'hairR', 'armL', 'armR', 'skirt', 'chest'];

export const RIG_PROFILES = {
  classic: {
    FACE: { x: 152, y: 312, w: 396, h: 244 },
    AHOGE: { x: 302, y: 50, w: 142, h: 134 },
    TAIL: { x: 416, y: 868, w: 200, h: 188 },
    SIDE_ARMS: { x: 174, y: 588, w: 378, h: 80 },
    SIDE: { edge: 636, ears: 276, gone: 52, centerX: 356 },
    R: {
      neck: [354, 566],
      headTop: [368, 168],
      earL: [244, 212],
      earR: [494, 228],
      hairpin: [506, 314],
      faceCenter: [354, 456],
      waist: [356, 742],
      feet: [356, 1094],
      shL: [262, 628],
      hL: [188, 782],
      shR: [446, 628],
      hR: [520, 782],
    },
    weights(x, y, R) {
      const p = [x, y];
      const head = 1 - sm(554, 594, y);
      const eL = capsule(p, [244, 212], [194, 128], 52, 22);
      const earL = eL.w * sm(0.08, 0.72, eL.t) * (1 - sm(266, 294, y)) * (1 - sm(276, 306, x));
      const eR = capsule(p, [494, 228], [592, 226], 48, 22);
      const earR = eR.w * sm(0.08, 0.72, eR.t) * sm(468, 496, x) * (1 - sm(286, 316, y));
      const al = capsule(p, R.shL, R.hL, 42, 14);
      const ar = capsule(p, R.shR, R.hR, 42, 14);
      const belowCheek = sm(488, 610, y);
      const hairL = belowCheek * (1 - sm(224, 260, x)) * (1 - al.w * 0.85);
      const hairR = belowCheek * sm(454, 490, x) * (1 - ar.w * 0.85);
      const skirt =
        Math.pow(sm(746, 876, y), 1.35) *
        sm(186, 214, x) *
        (1 - sm(502, 530, x)) *
        (1 - sm(878, 910, y));
      const chest = sm(752, 576, y);
      return {
        head,
        earL,
        earR,
        armL: al.w * sm(0.05, 0.9, al.t),
        armR: ar.w * sm(0.05, 0.9, ar.t),
        hairL,
        hairR,
        skirt,
        chest,
      };
    },
    parts(FACE, AHOGE, TAIL, SIDE_ARMS, SIDE) {
      return {
        tail: {
          r: [TAIL.x, TAIL.y, TAIL.w, TAIL.h],
          root: [446, 916],
          end: [568, 1022],
          spring: 'tail',
          stiff: 0.16,
          ride: ['chest'],
          grid: [10, 10],
          behind: true,
        },
        ahoge: {
          r: [AHOGE.x, AHOGE.y, AHOGE.w, AHOGE.h],
          root: [388, 168],
          end: [362, 72],
          spring: 'ahoge',
          stiff: 0.22,
          ride: ['head', 'chest'],
          grid: [8, 8],
          behind: false,
        },
        sideArms: {
          r: [SIDE_ARMS.x, SIDE_ARMS.y, SIDE_ARMS.w, SIDE_ARMS.h],
          root: [SIDE.centerX, 566],
          end: [SIDE.centerX, SIDE.edge],
          spring: 'still',
          stiff: 1,
          ride: ['chest'],
          grid: [8, 3],
          behind: false,
          sideOnly: true,
        },
      };
    },
  },

  custom: {
    FACE: { x: 158, y: 416, w: 406, h: 244 },
    AHOGE: { x: 276, y: 184, w: 120, h: 90 },
    TAIL: { x: 4, y: 664, w: 248, h: 264 },
    SIDE_ARMS: { x: 175, y: 644, w: 378, h: 80 },
    SIDE: { edge: 692, ears: 364, gone: 140, centerX: 364 },
    R: {
      neck: [364, 658],
      headTop: [364, 240],
      earL: [226, 304],
      earR: [504, 304],
      hairpin: [450, 396],
      faceCenter: [364, 558],
      waist: [364, 830],
      feet: [360, 1094],
      shL: [236, 772],
      hL: [264, 706],
      shR: [494, 766],
      hR: [478, 682],
    },
    weights(x, y, R) {
      const p = [x, y];
      const head = 1 - sm(642, 678, y);
      const eL = capsule(p, [226, 304], [142, 232], 58, 24);
      const earL = eL.w * sm(0.08, 0.72, eL.t) * (1 - sm(350, 386, y)) * (1 - sm(264, 298, x));
      const eR = capsule(p, [504, 304], [590, 230], 58, 24);
      const earR = eR.w * sm(0.08, 0.72, eR.t) * sm(456, 492, x) * (1 - sm(354, 390, y));
      const al = capsule(p, R.shL, R.hL, 52, 18);
      const ar = capsule(p, R.shR, R.hR, 52, 18);
      const belowCheek = sm(500, 625, y) * (1 - sm(725, 760, y));
      const hairL = belowCheek * (1 - sm(196, 236, x)) * (1 - al.w * 0.75);
      const hairR = belowCheek * sm(492, 530, x) * (1 - ar.w * 0.75);
      const skirt =
        Math.pow(sm(830, 930, y), 1.3) *
        sm(215, 245, x) *
        (1 - sm(488, 518, x)) *
        (1 - sm(935, 965, y));
      const chest = sm(880, 670, y);
      return {
        head,
        earL,
        earR,
        armL: al.w * sm(0.05, 0.9, al.t),
        armR: ar.w * sm(0.05, 0.9, ar.t),
        hairL,
        hairR,
        skirt,
        chest,
      };
    },
    parts(FACE, AHOGE, TAIL, SIDE_ARMS, SIDE) {
      return {
        tail: {
          r: [TAIL.x, TAIL.y, TAIL.w, TAIL.h],
          root: [232, 892],
          end: [48, 704],
          spring: 'tail',
          stiff: 0.14,
          ride: ['chest'],
          grid: [12, 12],
          behind: true,
        },
        ahoge: {
          r: [AHOGE.x, AHOGE.y, AHOGE.w, AHOGE.h],
          root: [362, 254],
          end: [312, 200],
          spring: 'ahoge',
          stiff: 0.22,
          ride: ['head', 'chest'],
          grid: [8, 8],
          behind: false,
        },
        sideArms: {
          r: [SIDE_ARMS.x, SIDE_ARMS.y, SIDE_ARMS.w, SIDE_ARMS.h],
          root: [SIDE.centerX, 620],
          end: [SIDE.centerX, SIDE.edge],
          spring: 'still',
          stiff: 1,
          ride: ['chest'],
          grid: [8, 3],
          behind: false,
          sideOnly: true,
        },
      };
    },
  },
};

export const FACE = RIG_PROFILES.custom.FACE;
export const AHOGE = RIG_PROFILES.custom.AHOGE;
export const TAIL = RIG_PROFILES.custom.TAIL;
export const SIDE = RIG_PROFILES.custom.SIDE;
export const R = RIG_PROFILES.custom.R;

function patchMesh(body, r) {
  const uv = new Float32Array(body.n * 2);
  for (let k = 0; k < body.n; k++) {
    uv[k * 2] = (body.rest[k * 2] - r.x) / r.w;
    uv[k * 2 + 1] = (body.rest[k * 2 + 1] - r.y) / r.h;
  }
  const cols = body.cols;
  const cw = TW / cols;
  const rh = TH / body.rows;
  const i0 = Math.max(0, Math.floor(r.x / cw));
  const i1 = Math.min(cols, Math.ceil((r.x + r.w) / cw));
  const j0 = Math.max(0, Math.floor(r.y / rh));
  const j1 = Math.min(body.rows, Math.ceil((r.y + r.h) / rh));
  const idx = new Uint16Array((i1 - i0) * (j1 - j0) * 6);
  let q = 0;
  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) {
      const a = j * (cols + 1) + i;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      idx.set([a, b, c, b, d, c], q);
      q += 6;
    }
  }
  return {
    n: body.n,
    cols: body.cols,
    rows: body.rows,
    uv,
    rest: body.rest,
    pos: body.pos,
    idx,
    count: idx.length,
    over: body,
    vao: null,
    pb: null,
    ub: null,
    ib: null,
  };
}

export class CatRig {
  constructor(skinId = 'custom') {
    this.skinId = RIG_PROFILES[skinId] ? skinId : 'custom';
    this.profile = RIG_PROFILES[this.skinId];
    this.R = this.profile.R;
    this.SIDE = this.profile.SIDE;

    this.body = gridMesh(48, 72);
    this.shadow = gridMesh(2, 2);
    this.W = {};
    for (const f of FIELDS) this.W[f] = new Float32Array(this.body.n);

    for (let k = 0; k < this.body.n; k++) {
      const x = this.body.uv[k * 2] * TW;
      const y = this.body.uv[k * 2 + 1] * TH;
      this.body.rest[k * 2] = x;
      this.body.rest[k * 2 + 1] = y;
      const w = this.profile.weights(x, y, this.R);
      for (const f of FIELDS) this.W[f][k] = w[f];
    }

    this.face = patchMesh(this.body, this.profile.FACE);

    const partDefs = this.profile.parts(
      this.profile.FACE,
      this.profile.AHOGE,
      this.profile.TAIL,
      this.profile.SIDE_ARMS,
      this.profile.SIDE,
    );
    this.parts = {};
    for (const [name, def] of Object.entries(partDefs)) {
      const m = gridMesh(def.grid[0], def.grid[1]);
      const part = { ...def, mesh: m, own: new Float32Array(m.n), w: {} };
      for (const f of def.ride) part.w[f] = new Float32Array(m.n);
      for (let k = 0; k < m.n; k++) {
        const x = def.r[0] + m.uv[k * 2] * def.r[2];
        const y = def.r[1] + m.uv[k * 2 + 1] * def.r[3];
        m.rest[k * 2] = x;
        m.rest[k * 2 + 1] = y;
        const cap = capsule([x, y], def.root, def.end, 0, 1);
        part.own[k] = def.stiff + (1 - def.stiff) * sm(0, 1, cap.t);
        const w = this.profile.weights(x, y, this.R);
        for (const f of def.ride) part.w[f][k] = w[f];
      }
      this.parts[name] = part;
    }

    this.hitMap = null;
  }

  meshes() {
    return [this.shadow, this.body, this.face, ...Object.values(this.parts).map((p) => p.mesh)];
  }

  buildHit(alphaRgba, w, h) {
    const a = new Uint8Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = alphaRgba[i * 4 + 3];
    this.hitMap = { w, h, a };
  }

  opaque(tx, ty) {
    const map = this.hitMap;
    if (!map) return false;
    const i = Math.floor(tx / 4);
    const j = Math.floor(ty / 4);
    if (i < 0 || j < 0 || i >= map.w || j >= map.h) return false;
    return map.a[j * map.w + i] > 70;
  }

  pose(st, S, s) {
    const W = this.W;
    const R = this.R;
    const SIDE = this.SIDE;
    const body = this.body;
    const br = (Math.sin(st.t * ((Math.PI * 2) / 3.8)) + 1) * 0.5;
    const rot = (p, c, a) => {
      const sn = Math.sin(a);
      const co = Math.cos(a);
      const x = p[0] - c[0];
      const y = p[1] - c[1];
      p[0] = c[0] + x * co - y * sn;
      p[1] = c[1] + x * sn + y * co;
    };

    const p = [0, 0];
    const cR = Math.cos(st.rot);
    const sR = Math.sin(st.rot);
    const sx = Math.sqrt(Math.max(0.4, 2 - st.sq));
    const place = (m, k) => {
      const lx = (p[0] - st.piv[0]) * s * sx;
      const ly = (p[1] - st.piv[1]) * s * st.sq;
      m.pos[k * 2] = st.P[0] + lx * cR - ly * sR;
      m.pos[k * 2 + 1] = st.P[1] + lx * sR + ly * cR;
    };

    const sh = this.shadow;
    const shRx = 148 * s * (1 + (1 - st.sq) * 0.5);
    const shRy = 22 * s;
    const shCx = st.P[0];
    const shCy = st.groundY + 4 * s;
    for (let k = 0; k < sh.n; k++) {
      sh.pos[k * 2] = shCx + (sh.uv[k * 2] - 0.5) * 2 * shRx;
      sh.pos[k * 2 + 1] = shCy + (sh.uv[k * 2 + 1] - 0.5) * 2 * shRy;
    }

    for (let k = 0; k < body.n; k++) {
      p[0] = body.rest[k * 2];
      p[1] = body.rest[k * 2 + 1];
      let w;
      if ((w = W.earL[k])) rot(p, R.earL, S.earL.x * w);
      if ((w = W.earR[k])) rot(p, R.earR, S.earR.x * w);
      if ((w = W.hairL[k])) p[0] += S.hairL.x * w * clamp((p[1] - 500) / 340, 0, 1.45);
      if ((w = W.hairR[k])) p[0] += S.hairR.x * w * clamp((p[1] - 500) / 340, 0, 1.45);
      if ((w = W.armL[k])) rot(p, R.shL, S.armL.x * w);
      if ((w = W.armR[k])) rot(p, R.shR, S.armR.x * w);
      if ((w = W.skirt[k])) p[0] += S.skirt.x * w;
      if ((w = W.head[k])) {
        rot(p, R.neck, S.head.x * w);
        p[0] += S.gazeX.x * w * 5.0;
        p[1] += S.hx.x * w * 0.7 + S.gazeY.x * w * 4.0;
      }
      p[1] -= 3.2 * br * W.chest[k];
      place(body, k);
    }

    for (const P of Object.values(this.parts)) {
      if (P.sideOnly && !st.sideMode) continue;
      const m = P.mesh;
      if (P.sideOnly) {
        const cS = Math.cos(-Math.PI / 2);
        const sS = Math.sin(-Math.PI / 2);
        const pawNudge = st.pawNudge || 0;
        const edgeX = st.sideEdgeX ?? st.w;
        const centerY = st.sideCenterY ?? st.P[1];
        for (let k = 0; k < m.n; k++) {
          const lx = (m.rest[k * 2] - SIDE.centerX) * s;
          const ly = (m.rest[k * 2 + 1] - SIDE.edge) * s;
          m.pos[k * 2] = edgeX + lx * cS - ly * sS + pawNudge;
          m.pos[k * 2 + 1] = centerY + lx * sS + ly * cS;
        }
        continue;
      }
      const sp = S[P.spring];
      const a = sp ? sp.x : 0;
      const wh = P.w.head;
      const wc = P.w.chest;
      for (let k = 0; k < m.n; k++) {
        p[0] = m.rest[k * 2];
        p[1] = m.rest[k * 2 + 1];
        const extraWave = P.spring === 'tail' ? Math.sin(st.t * 3.1 - P.own[k] * 2.2) * 0.06 * P.own[k] : 0;
        if (a !== 0 || extraWave !== 0) rot(p, P.root, (a + extraWave) * P.own[k]);
        if (wh && wh[k]) {
          rot(p, R.neck, S.head.x * wh[k]);
          p[0] += S.gazeX.x * wh[k] * 5.0;
          p[1] += S.hx.x * wh[k] * 0.7 + S.gazeY.x * wh[k] * 4.0;
        }
        if (wc && wc[k]) p[1] -= 3.2 * br * wc[k];
        place(m, k);
      }
    }
  }

  draw(gfx, T, st, alpha = 1, glow = 0) {
    const gl = gfx.gl;
    const side = !!st.sideMode;

    if (side) {
      const edgePx = Math.max(0, Math.round((st.sideEdgeX ?? st.w) * (st.dpr || 1)));
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, edgePx, gl.canvas.height);
    }

    if (!side) {
      const lift = Math.max(0, st.groundY - st.P[1]);
      const shAlpha = clamp(1 - lift / 140, 0, 1) * 0.65 * alpha;
      if (shAlpha > 0.01 && T.shadow) {
        gfx.upload(this.shadow);
        gfx.draw(this.shadow, T.shadow, shAlpha);
      }
      const tailMesh = this.parts.tail.mesh;
      gfx.upload(tailMesh);
      gfx.draw(tailMesh, T.tail, alpha);
    }

    const body = this.body;
    gfx.upload(body);
    if (glow > 0.01) {
      const off = [gfx.off[0], gfx.off[1]];
      const r = 2.5;
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4;
        gfx.off = [off[0] - Math.cos(ang) * r, off[1] - Math.sin(ang) * r];
        gfx.draw(body, T.base, 0.22 * glow * alpha, { tint: [0.58, 0.68, 1.0], mix: 1 });
      }
      gfx.off = off;
    }

    gfx.draw(body, T.base, alpha);

    const e = st.expr;
    for (const k of ['smug', 'focus', 'happy', 'shock']) {
      if (e[k] > 0.01) gfx.draw(this.face, T[k], e[k] * alpha);
    }
    if (e.blink > 0.01 && e.happy < 0.45) {
      gfx.draw(this.face, T.blink, e.blink * alpha);
    }
    if (e.talk > 0.01 && e.blink < 0.5 && e.happy < 0.45 && e.shock < 0.45) {
      gfx.draw(this.face, T.talk, e.talk * alpha);
    }

    const ahMesh = this.parts.ahoge.mesh;
    gfx.upload(ahMesh);
    gfx.draw(ahMesh, T.ahoge, alpha);

    if (side) {
      gl.disable(gl.SCISSOR_TEST);
      if (T.sideArms) {
        const armsMesh = this.parts.sideArms.mesh;
        gfx.upload(armsMesh);
        gfx.draw(armsMesh, T.sideArms, alpha);
      }
    }
  }
}
