// ============================================================
// BLIND BREAK PUTT — shared core (physics, generation, daily)
// Plain JS, exposed on window.BBP
// ============================================================
(function () {
  // ============ CONFIG ============
  const W = 360;
  const H = 540;
  const BALL_R = 5;
  const HOLE_R = 9;
  const FRICTION = 0.9853;
  const ROUGH_FRICTION = 0.82;
  const ICE_FRICTION = 0.998;
  const MUD_FRICTION = 0.93;
  const BUMP_STRENGTH = 0.14;
  const SLOPE_STRENGTH = 1.0;
  const STOP_HOLD_SPEED = 0.45;
  const STOP_HOLD_FORCE = 0.055;
  const ROUGH_HOLD_SPEED = 0.65;
  const ROUGH_HOLD_FORCE = 0.2;
  const SETTLE_FRAMES = 4;
  const MAX_ROLL_FRAMES = 900;
  const HOLE_CAPTURE_SPEED = 3.2;
  const MAX_POWER = 14;
  const GREEN = { x: 20, y: 40, w: 320, h: 480, r: 28 };
  const PORTAL_R = 12;
  const PORTAL_COOLDOWN = 18;
  const LIP_COOLDOWN = 20;
  const NIGHT_RADIUS = 95;
  const DUSK_RADIUS = 165;

  // ============ SEEDED RNG ============
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rr = (rng, lo, hi) => lo + rng() * (hi - lo);
  const ri = (rng, lo, hi) => Math.floor(rr(rng, lo, hi + 1));

  // ============ GEOMETRY ============
  function onGreen(x, y) {
    const { x: gx, y: gy, w, h, r } = GREEN;
    if (x < gx || x > gx + w || y < gy || y > gy + h) return false;
    if (x < gx + r && y < gy + r) return Math.hypot(x - (gx + r), y - (gy + r)) <= r;
    if (x > gx + w - r && y < gy + r) return Math.hypot(x - (gx + w - r), y - (gy + r)) <= r;
    if (x < gx + r && y > gy + h - r) return Math.hypot(x - (gx + r), y - (gy + h - r)) <= r;
    if (x > gx + w - r && y > gy + h - r) return Math.hypot(x - (gx + w - r), y - (gy + h - r)) <= r;
    return true;
  }

  function closestPointOnSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return { px: x1, py: y1 };
    let t = ((px - x1) * dx + (py - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return { px: x1 + t * dx, py: y1 + t * dy };
  }
  const distToSeg = (px, py, w) => {
    const c = closestPointOnSegment(px, py, w.x1, w.y1, w.x2, w.y2);
    return Math.hypot(px - c.px, py - c.py);
  };

  // ============ PHYSICS ============
  const EV_HOLED = 1, EV_STOPPED = 2, EV_BOUNCED = 4, EV_TELEPORTED = 8, EV_LIPPED = 16;

  function frictionAt(x, y, def) {
    if (!onGreen(x, y)) return ROUGH_FRICTION;
    if (def.patches) {
      for (let i = 0; i < def.patches.length; i++) {
        const p = def.patches[i];
        const dx = x - p.x, dy = y - p.y;
        if (dx * dx + dy * dy < p.r * p.r) {
          return p.kind === "ice" ? ICE_FRICTION : MUD_FRICTION;
        }
      }
    }
    return FRICTION;
  }

  function stepBall(b, def, sim) {
    let ev = 0;
    if (sim.pcd > 0) sim.pcd--;
    if (sim.lcd > 0) sim.lcd--;

    let ax = 0, ay = 0;
    if (def.bumps) {
      for (let i = 0; i < def.bumps.length; i++) {
        const bp = def.bumps[i];
        const dx = b.x - bp.x, dy = b.y - bp.y;
        const s2 = bp.sigma * bp.sigma;
        const mag = (bp.amp * Math.exp(-(dx * dx + dy * dy) / (2 * s2))) / s2;
        ax += dx * mag;
        ay += dy * mag;
      }
      ax *= BUMP_STRENGTH;
      ay *= BUMP_STRENGTH;
    }
    if (def.slope) {
      ax -= def.slope.gx * SLOPE_STRENGTH;
      ay -= def.slope.gy * SLOPE_STRENGTH;
    }
    if (def.wind) {
      const sp0 = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      const ws = sp0 > 1.5 ? 1 : sp0 / 1.5;
      ax += def.wind.x * ws;
      ay += def.wind.y * ws;
    }
    b.vx += ax;
    b.vy += ay;

    const fr = frictionAt(b.x, b.y, def);
    b.vx *= fr;
    b.vy *= fr;

    b.x += b.vx;
    b.y += b.vy;

    if (def.walls) {
      for (let i = 0; i < def.walls.length; i++) {
        const w = def.walls[i];
        const cp = closestPointOnSegment(b.x, b.y, w.x1, w.y1, w.x2, w.y2);
        const dx = b.x - cp.px, dy = b.y - cp.py;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < BALL_R + 0.5 && dist > 0.001) {
          const nx = dx / dist, ny = dy / dist;
          const overlap = BALL_R + 0.5 - dist;
          b.x += nx * overlap;
          b.y += ny * overlap;
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            b.vx -= 2 * vn * nx * 0.8;
            b.vy -= 2 * vn * ny * 0.8;
            ev |= EV_BOUNCED;
          }
        }
      }
    }

    if (def.portals && sim.pcd === 0) {
      for (let i = 0; i < def.portals.length; i++) {
        const p = def.portals[i];
        let dx = b.x - p.ax, dy = b.y - p.ay;
        if (dx * dx + dy * dy < PORTAL_R * PORTAL_R) {
          b.x = p.bx; b.y = p.by;
          sim.pcd = PORTAL_COOLDOWN;
          ev |= EV_TELEPORTED;
          break;
        }
        dx = b.x - p.bx; dy = b.y - p.by;
        if (dx * dx + dy * dy < PORTAL_R * PORTAL_R) {
          b.x = p.ax; b.y = p.ay;
          sim.pcd = PORTAL_COOLDOWN;
          ev |= EV_TELEPORTED;
          break;
        }
      }
    }

    {
      const cr = GREEN.r;
      const cx = Math.min(Math.max(b.x, GREEN.x + cr), GREEN.x + GREEN.w - cr);
      const cy = Math.min(Math.max(b.y, GREEN.y + cr), GREEN.y + GREEN.h - cr);
      const ddx = b.x - cx, ddy = b.y - cy;
      const d2 = ddx * ddx + ddy * ddy;
      const lim = cr - BALL_R;
      if (d2 > lim * lim) {
        const d = Math.sqrt(d2);
        const nx = ddx / d, ny = ddy / d;
        b.x = cx + nx * lim;
        b.y = cy + ny * lim;
        const vn = b.vx * nx + b.vy * ny;
        if (vn > 0) {
          b.vx -= 1.4 * vn * nx;
          b.vy -= 1.4 * vn * ny;
        }
        ev |= EV_BOUNCED;
        if (b.vx * b.vx + b.vy * b.vy < 1) { b.vx = 0; b.vy = 0; }
      }
    }

    const hdx = b.x - def.hole.x, hdy = b.y - def.hole.y;
    const dh = Math.sqrt(hdx * hdx + hdy * hdy);
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    if (dh < HOLE_R - 1 && sp < HOLE_CAPTURE_SPEED) {
      b.x = def.hole.x; b.y = def.hole.y; b.vx = 0; b.vy = 0;
      return ev | EV_HOLED;
    }
    if (dh < HOLE_R + 1.5 && dh > 0.001 && sp >= HOLE_CAPTURE_SPEED && sim.lcd === 0) {
      const nx = hdx / dh, ny = hdy / dh;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= 1.55 * vn * nx;
        b.vy -= 1.55 * vn * ny;
        b.vx *= 0.82;
        b.vy *= 0.82;
        b.x = def.hole.x + nx * (HOLE_R + 2);
        b.y = def.hole.y + ny * (HOLE_R + 2);
        sim.lcd = LIP_COOLDOWN;
        ev |= EV_LIPPED;
      }
    }

    const sp2 = b.vx * b.vx + b.vy * b.vy;
    const fmag2 = ax * ax + ay * ay;
    const rough = !onGreen(b.x, b.y);
    const holdSp = rough ? ROUGH_HOLD_SPEED : STOP_HOLD_SPEED;
    const holdF = rough ? ROUGH_HOLD_FORCE : STOP_HOLD_FORCE;
    if (sp2 < holdSp * holdSp && fmag2 < holdF * holdF) {
      sim.settle++;
      if (sim.settle > SETTLE_FRAMES) {
        b.vx = 0; b.vy = 0;
        return ev | EV_STOPPED;
      }
    } else {
      sim.settle = 0;
    }

    sim.frames++;
    if (sim.frames > MAX_ROLL_FRAMES) {
      b.vx = 0; b.vy = 0;
      ev |= EV_STOPPED;
    }
    return ev;
  }

  function simulatePutt(def, x, y, vx, vy) {
    const b = { x, y, vx, vy };
    const sim = { pcd: 0, lcd: 0, settle: 0, frames: 0 };
    for (let i = 0; i < MAX_ROLL_FRAMES + 10; i++) {
      const ev = stepBall(b, def, sim);
      if (ev & EV_HOLED) return { x: b.x, y: b.y, holed: true };
      if (ev & EV_STOPPED) return { x: b.x, y: b.y, holed: false };
    }
    return { x: b.x, y: b.y, holed: false };
  }

  // ============ SOLVER ============
  const SOLVER_POWERS = [2.5, 4, 5.5, 7.5, 10, 14];
  const SOLVER_ANGLES = 16;
  function solveFrom(def, sx, sy, maxStrokes) {
    let x = sx, y = sy;
    for (let s = 1; s <= maxStrokes; s++) {
      let best = null;
      const base = Math.atan2(def.hole.y - y, def.hole.x - x);
      outer:
      for (let ai = 0; ai < SOLVER_ANGLES; ai++) {
        const ang = base + (ai * 2 * Math.PI) / SOLVER_ANGLES;
        for (const pow of SOLVER_POWERS) {
          const r = simulatePutt(def, x, y, Math.cos(ang) * pow, Math.sin(ang) * pow);
          const d = r.holed ? -1 : Math.hypot(r.x - def.hole.x, r.y - def.hole.y);
          if (!best || d < best.d) best = { d, r };
          if (r.holed) break outer;
        }
      }
      if (best.r.holed) return s;
      x = best.r.x;
      y = best.r.y;
    }
    return null;
  }

  // ============ PROCEDURAL GENERATION ============
  function rampFor(i) {
    if (i === 17) {
      return { nBumps: [1, 2], ampMax: 60, sigMin: 55, slopeP: 0.3, slopeMax: 0.02, maxWalls: 1, wallP: 0.7, portalP: 0, windP: 0, windMax: 0, maxPatches: 0, patchP: 0, night: true, dusk: false };
    }
    return {
      nBumps: i < 2 ? [1, 1] : i < 6 ? [1, 2] : i < 12 ? [1, 3] : [2, 3],
      ampMax: Math.min(95, 42 + i * 3.4),
      sigMin: Math.max(38, 82 - i * 2.6),
      slopeP: i < 1 ? 0 : Math.min(0.6, 0.12 + i * 0.035),
      slopeMax: Math.min(0.03, 0.012 + i * 0.0012),
      maxWalls: i < 4 ? 0 : i < 12 ? 1 : 2,
      wallP: i < 4 ? 0 : i < 7 ? 0.65 : 0.5,
      portalP: i < 9 ? 0 : i < 11 ? 0.85 : 0.4,
      windP: i < 6 ? 0 : 0.4,
      windMax: Math.min(0.07, 0.028 + i * 0.0035),
      maxPatches: i < 6 ? 0 : i < 10 ? 1 : 2,
      patchP: i < 6 ? 0 : 0.5,
      night: false,
      dusk: i === 14 || i === 15,
    };
  }

  function generateHoleAttempt(rng, i) {
    const ramp = rampFor(i);
    const def = {
      ball: { x: rr(rng, 70, 290), y: rr(rng, 440, 472) },
      hole: { x: rr(rng, 70, 290), y: rr(rng, 82, 130) },
      bumps: [],
      night: ramp.night,
      dusk: ramp.dusk,
    };

    if (rng() < ramp.slopeP) {
      const a = rr(rng, 0, Math.PI * 2);
      const m = rr(rng, 0.008, ramp.slopeMax);
      def.slope = { gx: Math.cos(a) * m, gy: Math.sin(a) * m };
    }

    const nB = ri(rng, ramp.nBumps[0], ramp.nBumps[1]);
    for (let k = 0; k < nB; k++) {
      for (let t = 0; t < 12; t++) {
        const bx = rr(rng, 60, 300), by = rr(rng, 130, 430);
        if (Math.hypot(bx - def.hole.x, by - def.hole.y) < 50) continue;
        if (Math.hypot(bx - def.ball.x, by - def.ball.y) < 55) continue;
        def.bumps.push({
          x: bx, y: by,
          sigma: rr(rng, ramp.sigMin, 90),
          amp: rr(rng, 32, ramp.ampMax) * (rng() < 0.35 ? -1 : 1),
        });
        break;
      }
    }

    if (ramp.maxWalls > 0 && rng() < ramp.wallP) {
      def.walls = [];
      const nW = ri(rng, 1, ramp.maxWalls);
      for (let k = 0; k < nW; k++) {
        for (let t = 0; t < 14; t++) {
          const cx = rr(rng, 80, 280), cy = rr(rng, 170, 400);
          const ang = rr(rng, 0, Math.PI);
          const len = rr(rng, 42, 75);
          const w = {
            x1: cx - Math.cos(ang) * len, y1: cy - Math.sin(ang) * len,
            x2: cx + Math.cos(ang) * len, y2: cy + Math.sin(ang) * len,
          };
          if (!onGreen(w.x1, w.y1) || !onGreen(w.x2, w.y2)) continue;
          if (distToSeg(def.hole.x, def.hole.y, w) < 58) continue;
          if (distToSeg(def.ball.x, def.ball.y, w) < 48) continue;
          let clash = false;
          for (const o of def.walls) {
            if (distToSeg(o.x1, o.y1, w) < 34 && distToSeg(o.x2, o.y2, w) < 34) clash = true;
          }
          if (clash) continue;
          def.walls.push(w);
          break;
        }
      }
      if (def.walls.length === 0) delete def.walls;
    }

    if (rng() < ramp.windP) {
      const a = rr(rng, 0, Math.PI * 2);
      const m = rr(rng, 0.022, ramp.windMax);
      def.wind = { x: Math.cos(a) * m, y: Math.sin(a) * m };
    }

    if (ramp.maxPatches > 0 && rng() < ramp.patchP) {
      def.patches = [];
      const nP = ri(rng, 1, ramp.maxPatches);
      for (let k = 0; k < nP; k++) {
        for (let t = 0; t < 12; t++) {
          const kind = def.wind ? "mud" : (rng() < 0.5 ? "ice" : "mud");
          const r = rr(rng, 38, 60);
          const px = rr(rng, 70, 290), py = rr(rng, 160, 410);
          const holeMin = kind === "ice" ? 58 : 34;
          if (Math.hypot(px - def.hole.x, py - def.hole.y) < holeMin + r * 0.4) continue;
          if (Math.hypot(px - def.ball.x, py - def.ball.y) < r + 22) continue;
          if (kind === "ice" && def.slope && Math.hypot(def.slope.gx, def.slope.gy) > 0.015) continue;
          def.patches.push({ x: px, y: py, r, kind });
          break;
        }
      }
      if (def.patches.length === 0) delete def.patches;
    }

    if (rng() < ramp.portalP) {
      def.portals = [];
      for (let t = 0; t < 16; t++) {
        const ax = rr(rng, 70, 290), ay = rr(rng, 170, 420);
        const bx = rr(rng, 70, 290), by = rr(rng, 150, 400);
        if (!onGreen(ax, ay) || !onGreen(bx, by)) continue;
        if (Math.hypot(ax - bx, ay - by) < 110) continue;
        if (Math.hypot(ax - def.hole.x, ay - def.hole.y) < 65) continue;
        if (Math.hypot(bx - def.hole.x, by - def.hole.y) < 65) continue;
        if (Math.hypot(ax - def.ball.x, ay - def.ball.y) < 55) continue;
        if (Math.hypot(bx - def.ball.x, by - def.ball.y) < 55) continue;
        def.portals.push({ ax, ay, bx, by });
        break;
      }
      if (def.portals.length === 0) delete def.portals;
    }

    if (def.bumps.length === 0) delete def.bumps;
    return def;
  }

  const DUFF_SPOTS = [
    { x: 70, y: 430 }, { x: 290, y: 430 },
    { x: 70, y: 250 }, { x: 290, y: 250 },
    { x: 180, y: 350 },
  ];
  function validateHole(def) {
    const tee = solveFrom(def, def.ball.x, def.ball.y, 6);
    if (tee === null) return { ok: false };
    for (const d of DUFF_SPOTS) {
      if (solveFrom(def, d.x, d.y, 5) === null) return { ok: false };
    }
    const par = Math.max(2, Math.min(6, tee + 1 + (featureCount(def) >= 3 ? 1 : 0)));
    return { ok: true, par };
  }

  function generateHole(rng, i) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const def = generateHoleAttempt(rng, i);
      const v = validateHole(def);
      if (v.ok) {
        def.par = v.par;
        return def;
      }
    }
    const def = {
      ball: { x: 180, y: 460 },
      hole: { x: rr(rng, 120, 240), y: 100 },
      bumps: [{ x: rr(rng, 120, 240), y: 280, sigma: 80, amp: rr(rng, 35, 50) }],
      night: i === 17,
      dusk: false,
    };
    const v = validateHole(def);
    def.par = v.ok ? v.par : 3;
    return def;
  }

  function featureCount(def) {
    let n = 0;
    if (def.bumps && def.bumps.length) n++;
    if (def.slope) n++;
    if (def.walls) n++;
    if (def.portals) n++;
    if (def.wind) n++;
    if (def.patches) n++;
    return n;
  }

  // Ghost preview: naive flat-green trajectory (aim aid, not a cheat)
  function simulateGhost(startX, startY, vx, vy) {
    const pts = [];
    let x = startX, y = startY;
    let steps = 260;
    while (steps-- > 0) {
      vx *= FRICTION;
      vy *= FRICTION;
      x += vx;
      y += vy;
      if (x < BALL_R + 2 || x > W - BALL_R - 2 || y < BALL_R + 2 || y > H - BALL_R - 2) break;
      pts.push({ x, y });
      if (Math.hypot(vx, vy) < 0.3) break;
    }
    return pts;
  }

  function greenPalette(i, night) {
    if (night) return { base: "#1f4a2a", dither: "#173820", dark: "#0f2816", light: "#2c6538" };
    const t = i / 17;
    const lerp = (a, b) => Math.round(a + (b - a) * t);
    const c = (r1, g1, b1, r2, g2, b2) => `rgb(${lerp(r1, r2)},${lerp(g1, g2)},${lerp(b1, b2)})`;
    return {
      base: c(74, 157, 58, 58, 122, 110),
      dither: c(61, 138, 46, 46, 100, 88),
      dark: c(47, 112, 36, 34, 78, 68),
      light: c(93, 186, 71, 77, 150, 131),
    };
  }

  // ============ SOUND ============
  class SoundEngine {
    constructor() { this.ctx = null; this.enabled = true; this._unlockAttached = false; }
    // Retry-unlock on every user gesture — needed inside cross-origin iframe embeds
    // where the AudioContext can stay suspended past the first tap.
    attachUnlock() {
      if (this._unlockAttached) return;
      this._unlockAttached = true;
      const un = () => { this.ensure(); };
      window.addEventListener("pointerdown", un, true);
      window.addEventListener("touchend", un, true);
      window.addEventListener("keydown", un, true);
    }
    ensure() {
      if (!this.ctx) {
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          this.ctx = new AC();
        } catch (e) { this.enabled = false; }
      }
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
    }
    tone({ freq = 440, dur = 0.1, type = "square", vol = 0.1, slide = 0, delay = 0 }) {
      if (!this.enabled) return;
      this.ensure();
      if (!this.ctx) return;
      const t0 = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slide) {
        try { osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur); } catch (e) {}
      }
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(vol, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }
    noise({ dur = 0.08, vol = 0.08, delay = 0 }) {
      if (!this.enabled) return;
      this.ensure();
      if (!this.ctx) return;
      const t0 = this.ctx.currentTime + delay;
      const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      gain.gain.value = vol;
      src.connect(gain).connect(this.ctx.destination);
      src.start(t0);
    }
    putt(power) {
      this.tone({ freq: 220 + power * 18, dur: 0.09, type: "square", vol: 0.1, slide: -80 });
      this.noise({ dur: 0.05, vol: 0.05 });
    }
    survey() { this.tone({ freq: 460, dur: 0.06, type: "triangle", vol: 0.08, slide: -60 }); }
    wall() { this.tone({ freq: 140, dur: 0.07, type: "square", vol: 0.1, slide: -40 }); }
    lip() { this.tone({ freq: 880, dur: 0.05, type: "triangle", vol: 0.09, slide: -300 }); }
    portal() {
      this.tone({ freq: 300, dur: 0.12, type: "sawtooth", vol: 0.08, slide: 400 });
      this.tone({ freq: 700, dur: 0.1, type: "sine", vol: 0.06, slide: -200, delay: 0.05 });
    }
    holed() {
      [523, 659, 784, 1046].forEach((f, i) => this.tone({ freq: f, dur: 0.12, type: "square", vol: 0.1, delay: i * 0.08 }));
    }
    pickup() { this.tone({ freq: 220, dur: 0.18, type: "square", vol: 0.08, slide: -100 }); }
    fanfare() {
      [392, 523, 659, 784, 1046, 1318].forEach((f, i) => this.tone({ freq: f, dur: 0.14, type: "square", vol: 0.1, delay: i * 0.09 }));
    }
  }

  // ============ DAILY ============
  // Day #1 = launch day. Same calendar date → same 18 holes for everyone.
  const EPOCH = { y: 2026, m: 5, d: 10 }; // June 10, 2026 (month 0-based)

  const DAY_NAMES = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h | 0;
  }

  const pad2 = (n) => String(n).padStart(2, "0");

  function dayPlan(now) {
    now = now || new Date();
    const mid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const epoch = new Date(EPOCH.y, EPOCH.m, EPOCH.d);
    const dayNum = Math.round((mid - epoch) / 86400000) + 1;
    const dateStr = mid.getFullYear() + "-" + pad2(mid.getMonth() + 1) + "-" + pad2(mid.getDate());
    const holes = [];
    for (let i = 0; i < 18; i++) {
      holes.push({ rampIdx: i, seed: hashStr("bbp-" + dateStr + "-h" + i) });
    }
    return {
      dateStr, dayNum,
      dayName: DAY_NAMES[mid.getDay()],
      holes,
      surveysPerHole: 1,
      totalPar: 72,
    };
  }

  // Generate all 18 holes, then normalize total par to 72 (PGA-style card).
  function roundHoles(plan) {
    const defs = plan.holes.map((h) => generateHole(mulberry32(h.seed), h.rampIdx));
    let total = defs.reduce((a, d) => a + d.par, 0);
    let guard = 0;
    while (total < plan.totalPar && guard++ < 40) {
      // raise par on the most feature-heavy hole that still has headroom
      let best = -1, bestScore = -1;
      defs.forEach((d, i) => {
        if (d.par >= 6) return;
        const sc = featureCount(d) * 10 + (6 - d.par);
        if (sc > bestScore) { bestScore = sc; best = i; }
      });
      if (best < 0) break;
      defs[best].par++; total++;
    }
    while (total > plan.totalPar && guard++ < 80) {
      let best = -1, bestScore = -1;
      defs.forEach((d, i) => {
        if (d.par <= 2) return;
        const sc = (6 - featureCount(d)) * 10 + d.par;
        if (sc > bestScore) { bestScore = sc; best = i; }
      });
      if (best < 0) break;
      defs[best].par--; total--;
    }
    return defs;
  }

  // Flat, feature-free green for the guided training hole.
  function tutorialHole() {
    return { ball: { x: 180, y: 460 }, hole: { x: 180, y: 110 }, par: 50 };
  }

  function randomFreeHole() {
    const seed = (Math.random() * 0x7fffffff) | 0;
    const rampIdx = 4 + Math.floor(Math.random() * 10); // 4..13 — mid difficulty
    return { def: generateHole(mulberry32(seed), rampIdx), rampIdx, seed };
  }

  function msUntilTomorrow(now) {
    now = now || new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return next - now;
  }

  window.BBP = {
    W, H, BALL_R, HOLE_R, MAX_POWER, GREEN,
    NIGHT_RADIUS, DUSK_RADIUS,
    EV_HOLED, EV_STOPPED, EV_BOUNCED, EV_TELEPORTED, EV_LIPPED,
    mulberry32, stepBall, simulatePutt, solveFrom,
    generateHole, featureCount, simulateGhost, greenPalette,
    SoundEngine,
    dayPlan, roundHoles, tutorialHole, randomFreeHole, msUntilTomorrow,
  };
})();
