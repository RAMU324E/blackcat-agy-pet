// 2D Overlay Effects Layer (Gemini stars, holographic tool chips, sweat drops, purr sparkles, sleep Zzz & nose bubble)

const GEMINI_COLORS = ['#68C8FF', '#9D7EFF', '#FF8AD8', '#FFE08A'];

function drawFourPointStar(ctx, x, y, r, rot, color, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  const ir = r * 0.28;
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : ir;
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export class PetEffects {
  constructor() {
    this.particles = [];
    this.zzzTimer = 0;
    this.sparkTimer = 0;
    this.bubblePhase = 0;
  }

  burstStars(x, y, count = 10) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 34 + Math.random() * 58;
      this.particles.push({
        kind: 'star',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 22,
        r: 4 + Math.random() * 5,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 4,
        color: GEMINI_COLORS[i % GEMINI_COLORS.length],
        t: 0,
        life: 0.65 + Math.random() * 0.45,
      });
    }
  }

  spawnPurr(x, y) {
    this.particles.push({
      kind: Math.random() < 0.55 ? 'star' : 'note',
      x: x + (Math.random() - 0.5) * 44,
      y: y + (Math.random() - 0.5) * 14,
      vx: (Math.random() - 0.5) * 16,
      vy: -24 - Math.random() * 18,
      r: 4.5 + Math.random() * 2.5,
      rot: 0,
      vrot: 1.5,
      color: GEMINI_COLORS[Math.floor(Math.random() * GEMINI_COLORS.length)],
      t: 0,
      life: 0.9 + Math.random() * 0.4,
    });
  }

  spawnErrorPuff(x, y) {
    for (let i = 0; i < 6; i++) {
      const ang = -Math.PI * 0.15 - Math.random() * Math.PI * 0.7;
      const spd = 20 + Math.random() * 34;
      this.particles.push({
        kind: 'puff',
        x: x + (Math.random() - 0.5) * 20,
        y: y + (Math.random() - 0.5) * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 12,
        r: 6 + Math.random() * 5,
        color: i % 2 === 0 ? 'rgba(182,150,248,0.75)' : 'rgba(255,148,178,0.65)',
        t: 0,
        life: 0.7 + Math.random() * 0.35,
      });
    }
  }

  spawnPopRing(x, y) {
    this.particles.push({
      kind: 'ring',
      x,
      y,
      vx: 0,
      vy: 0,
      r: 4,
      color: '#B8E8FF',
      t: 0,
      life: 0.35,
    });
  }

  update(dt, st, anchors) {
    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      if (p.t >= p.life) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'star') p.vy += 45 * dt;
      if (p.kind === 'puff') {
        p.vx *= 0.95;
        p.r += 12 * dt;
      }
      if (p.kind === 'ring') p.r += 34 * dt;
      if (p.vrot) p.rot += p.vrot * dt;
    }

    // Continuous ambient effects by state
    if (st.asleep) {
      this.bubblePhase += dt;
      this.zzzTimer -= dt;
      if (this.zzzTimer <= 0) {
        this.zzzTimer = 1.25;
        this.particles.push({
          kind: 'zzz',
          x: anchors.headTop[0] + 18,
          y: anchors.headTop[1] - 4,
          vx: 11,
          vy: -22,
          r: 12,
          color: '#A5C8FF',
          t: 0,
          life: 2.1,
        });
      }
    } else {
      this.bubblePhase = 0;
    }

    if (st.pat > 0.35) {
      this.sparkTimer -= dt;
      if (this.sparkTimer <= 0) {
        this.sparkTimer = 0.24;
        this.spawnPurr(anchors.headTop[0], anchors.headTop[1] + 4);
      }
    }
  }

  draw(ctx, st, anchors, scale) {
    // 1. Thinking orbiting Gemini stars near hairpin
    if (st.workState === 'thinking' && !st.asleep) {
      const [hx, hy] = anchors.hairpin;
      for (let i = 0; i < 3; i++) {
        const ang = st.t * 2.4 + (i * Math.PI * 2) / 3;
        const rx = Math.cos(ang) * 18 * scale * 4;
        const ry = Math.sin(ang) * 9 * scale * 4 - 14;
        const pulse = 0.72 + 0.28 * Math.sin(st.t * 5 + i * 2);
        drawFourPointStar(ctx, hx + rx, hy + ry, 6.2 * pulse, st.t * 1.5 + i, GEMINI_COLORS[i], 0.92);
      }
    }

    // 2. Working holographic mini-chip floating beside her left/upper side
    if (st.workState === 'working' && !st.asleep) {
      const bob = Math.sin(st.t * 3.8) * 3.5;
      const cx = anchors.headTop[0] - 48;
      const cy = anchors.headTop[1] + 30 + bob;
      ctx.save();
      ctx.translate(cx, cy);
      // Translucent dark cyber-glass chip
      const w = 36;
      const h = 24;
      ctx.fillStyle = 'rgba(22, 26, 48, 0.84)';
      ctx.strokeStyle = 'rgba(130, 198, 255, 0.82)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, 6);
      ctx.fill();
      ctx.stroke();

      // Tiny glyph inside chip
      ctx.fillStyle = '#8FE0FF';
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const glyph =
        st.toolKind === 'tool_command'
          ? '>_'
          : st.toolKind === 'tool_edit'
            ? '{}'
            : st.toolKind === 'tool_read'
              ? '::'
              : st.toolKind === 'tool_browser'
                ? 'www'
                : '✦';
      ctx.fillText(glyph, 0, 1);

      // Blinking cursor bar
      if (Math.floor(st.t * 4) % 2 === 0) {
        ctx.fillStyle = '#C996FF';
        ctx.fillRect(w / 2 - 7, -4, 2.5, 8);
      }
      ctx.restore();
    }

    // 3. Error cartoon anger mark / shiver indicator near temple
    if (st.workState === 'error' && !st.asleep) {
      const [hx, hy] = anchors.hairpin;
      const pulse = 1 + 0.14 * Math.sin(st.t * 14);
      ctx.save();
      ctx.translate(hx + 8, hy - 18);
      ctx.scale(pulse, pulse);
      ctx.strokeStyle = '#FF6B9A';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        ctx.beginPath();
        ctx.moveTo(sx * 2.5, sy * 7.5);
        ctx.quadraticCurveTo(sx * 2.5, sy * 2.5, sx * 7.5, sy * 2.5);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Sleep nose bubble
    if (st.asleep) {
      const [fx, fy] = anchors.faceCenter;
      const br = (Math.sin(this.bubblePhase * ((Math.PI * 2) / 3.8)) + 1) * 0.5;
      const rad = 5 + br * 6.5;
      const bx = fx + 8;
      const by = fy + 9;
      ctx.save();
      ctx.fillStyle = 'rgba(185, 228, 255, 0.34)';
      ctx.strokeStyle = 'rgba(218, 242, 255, 0.85)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(bx, by, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(bx - rad * 0.3, by - rad * 0.32, Math.max(1.2, rad * 0.22), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 5. Render transient particles
    for (const p of this.particles) {
      const k = p.t / p.life;
      const alpha = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8;
      if (p.kind === 'star') {
        drawFourPointStar(ctx, p.x, p.y, p.r, p.rot, p.color, alpha);
      } else if (p.kind === 'note') {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.font = 'bold 13px sans-serif';
        ctx.fillText('♪', p.x, p.y);
        ctx.restore();
      } else if (p.kind === 'zzz') {
        ctx.save();
        ctx.globalAlpha = alpha * 0.9;
        ctx.fillStyle = p.color;
        ctx.font = `700 ${Math.round(11 + k * 5)}px "Segoe UI", sans-serif`;
        ctx.fillText('z', p.x + Math.sin(p.t * 3.5) * 4, p.y);
        ctx.restore();
      } else if (p.kind === 'puff') {
        ctx.save();
        ctx.globalAlpha = alpha * 0.7;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (p.kind === 'ring') {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}
