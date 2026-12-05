// Lightweight WebGL2 2D soft-mesh renderer (zero external dependencies)
// Inspired by witch-paintbox's gl.ts: CPU-side meshes with premultiplied alpha & context-loss recovery.

const VS = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
uniform vec2 u_res;
uniform vec2 u_off;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  vec2 c = (a_pos - u_off) / u_res * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_alpha;
uniform vec3 u_tint;
uniform float u_mix;
uniform float u_bias;
out vec4 o;
void main() {
  vec4 c = texture(u_tex, v_uv, u_bias);
  if (c.a < 0.004) discard;
  c.rgb = mix(c.rgb, u_tint * c.a, u_mix);
  o = c * u_alpha;
}`;

const UNIFORMS = ['u_res', 'u_off', 'u_tex', 'u_alpha', 'u_tint', 'u_mix', 'u_bias'];

export function gridMesh(cols, rows) {
  const n = (cols + 1) * (rows + 1);
  const uv = new Float32Array(n * 2);
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const k = j * (cols + 1) + i;
      uv[k * 2] = i / cols;
      uv[k * 2 + 1] = j / rows;
    }
  }
  const idx = new Uint16Array(cols * rows * 6);
  let q = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      idx.set([a, b, c, b, d, c], q);
      q += 6;
    }
  }
  return {
    n,
    cols,
    rows,
    uv,
    rest: new Float32Array(n * 2),
    pos: new Float32Array(n * 2),
    idx,
    count: idx.length,
    over: null,
    vao: null,
    pb: null,
    ub: null,
    ib: null,
  };
}

export class Gfx {
  constructor(gl) {
    this.gl = gl;
    this.meshes = new Set();
    this.textures = new Set();
    this.res = [1, 1];
    this.off = [0, 0];
    this.p1 = null;
    this.build();
  }

  build() {
    const gl = this.gl;
    this.p1 = this._program(FS);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const m of this.meshes) this._gpu(m);
  }

  _program(fs) {
    const gl = this.gl;
    const p = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VS],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(gl.getShaderInfoLog(sh) || 'shader compile error');
      }
      gl.attachShader(p, sh);
      gl.deleteShader(sh);
    }
    gl.bindAttribLocation(p, 0, 'a_pos');
    gl.bindAttribLocation(p, 1, 'a_uv');
    gl.linkProgram(p);
    const u = {};
    for (const name of UNIFORMS) u[name] = gl.getUniformLocation(p, name);
    return { p, u };
  }

  add(m) {
    if (this.meshes.has(m)) return m;
    this.meshes.add(m);
    this._gpu(m);
    return m;
  }

  _gpu(m) {
    const gl = this.gl;
    m.vao = gl.createVertexArray();
    gl.bindVertexArray(m.vao);
    if (m.over) {
      m.pb = null;
      gl.bindBuffer(gl.ARRAY_BUFFER, m.over.pb);
    } else {
      m.pb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, m.pb);
      gl.bufferData(gl.ARRAY_BUFFER, m.pos, gl.DYNAMIC_DRAW);
    }
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    m.ub = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, m.ub);
    gl.bufferData(gl.ARRAY_BUFFER, m.uv, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);

    m.ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  upload(m) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.pb);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, m.pos);
  }

  draw(m, tex, alpha = 1, extra = null) {
    if (!tex || !tex.t || alpha <= 0.004) return;
    const gl = this.gl;
    const pr = this.p1;
    gl.useProgram(pr.p);
    gl.uniform2f(pr.u.u_res, this.res[0], this.res[1]);
    gl.uniform2f(pr.u.u_off, this.off[0], this.off[1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex.t);
    gl.uniform1i(pr.u.u_tex, 0);
    gl.uniform1f(pr.u.u_alpha, alpha);
    const tint = extra?.tint || [0, 0, 0];
    gl.uniform3f(pr.u.u_tint, tint[0], tint[1], tint[2]);
    gl.uniform1f(pr.u.u_mix, extra?.mix ?? 0);
    gl.uniform1f(pr.u.u_bias, extra?.bias ?? 0);
    gl.bindVertexArray(m.vao);
    gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
  }

  texture(source, w, h, into = null) {
    const gl = this.gl;
    const tex = into || { t: null, w, h };
    if (tex.t) gl.deleteTexture(tex.t);
    tex.t = gl.createTexture();
    tex.w = w;
    tex.h = h;
    gl.bindTexture(gl.TEXTURE_2D, tex.t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.textures.add(tex);
    return tex;
  }

  forget() {
    for (const tex of this.textures) tex.t = null;
    this.textures.clear();
    for (const m of this.meshes) m.vao = m.pb = m.ub = m.ib = null;
  }

  dispose() {
    const gl = this.gl;
    if (!gl.isContextLost()) {
      for (const tex of this.textures) if (tex.t) gl.deleteTexture(tex.t);
      for (const m of this.meshes) {
        if (m.vao) gl.deleteVertexArray(m.vao);
        for (const b of [m.pb, m.ub, m.ib]) if (b) gl.deleteBuffer(b);
      }
      if (this.p1?.p) gl.deleteProgram(this.p1.p);
    }
    this.forget();
    this.meshes.clear();
  }
}

export function shadowCanvas() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [k, a] of [
    [0, 0.72],
    [0.35, 0.48],
    [0.62, 0.2],
    [0.85, 0.05],
    [1, 0],
  ]) {
    g.addColorStop(k, `rgba(10,8,24,${a})`);
  }
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return c;
}

export async function loadBitmap(url, exact = false) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${url}`);
  const blob = await resp.blob();
  return createImageBitmap(
    blob,
    exact
      ? { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }
      : { premultiplyAlpha: 'premultiply' },
  );
}
