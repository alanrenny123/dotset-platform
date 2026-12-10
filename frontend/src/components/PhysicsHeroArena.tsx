"use client";

import { useEffect, useRef, useState } from "react";

/* ==========================================================================
   PhysicsHeroArena — the framed 2D rigid-body toy on the home page.

   Hand-rolled engine (no physics library):
     · OBB collision via the separating-axis theorem over the 4 face normals
     · contact points by clipping the incident edge against the reference face
     · sequential-impulse solver (10 iterations) with restitution + Coulomb
       friction, accumulated impulses clamped to >= 0
     · positional correction, sleeping, pointer grab/throw with a
       spring-damper at the grab point
   Constants follow the VibeFather Physics Playground spec (1/120 s fixed
   step, G = 2600 px/s², density 0.001, friction 0.55, restitution 0.3 for
   letter blocks / 0.45 for chips, sleep at < 8 px/s for 0.6 s).
   ========================================================================== */

const FIXED_DT = 1 / 120;
const MAX_SUBSTEPS = 5;
const GRAVITY = 2600;
const DENSITY = 0.001;
const LIN_DAMPING = 0.02;
const ANG_DAMPING = 0.6;
const MAX_SPEED = 4000;
const FRICTION = 0.55;
const REST_LETTER = 0.3;
const REST_CHIP = 0.45;
const SLEEP_SPEED = 8;
const SLEEP_SPIN = 0.08;
const SLEEP_SECONDS = 0.6;
const WAKE_SPEED = 30;
const BOUNCE_SPEED = 60;
const SOLVER_ITERATIONS = 10;
const SLOP = 0.5;
const CORRECTION = 0.35;
const INK = "#1a1714";

/* ---------------------------------------------------------------- content */

const HERO_WORD = "DOTSET";
/** tomato → butter → mint → sky → grape, the template's letter cycle. */
const LETTER_CYCLE = ["#ff5a36", "#ffc93c", "#34d399", "#4d8dff", "#a77bff"];

interface ChipDef {
  label: string;
  w: number;
  h: number;
  fill: string;
  fg?: string;
  square?: boolean;
  /** Dropped on phones (template drops two chips under 640px). */
  smallOnlyDrop?: boolean;
}

/** Eight DOTSET facts + a square check chip, all real platform numbers. */
const CHIPS: ChipDef[] = [
  { label: "+4 EXP / PR", w: 158, h: 52, fill: "#ff5a36" },
  { label: "🔥 Streak", w: 136, h: 52, fill: "#ffc93c" },
  { label: "118 Tasks", w: 134, h: 52, fill: "#fffdf8" },
  { label: "19 Students", w: 148, h: 52, fill: "#34d399" },
  { label: "15 Weeks", w: 128, h: 52, fill: "#4d8dff" },
  { label: "Live GitHub Sync", w: 190, h: 52, fill: "#fffdf8" },
  { label: "DE1–DE20", w: 142, h: 52, fill: "#a77bff", smallOnlyDrop: true },
  { label: "Verified Ledger", w: 172, h: 52, fill: "#fff1c7", smallOnlyDrop: true },
  { label: "✓", w: 56, h: 56, fill: INK, fg: "#fbf6ec", square: true },
];

/* ------------------------------------------------------------------ types */

interface Body {
  id: string;
  w: number;
  h: number;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  av: number;
  invMass: number;
  invI: number;
  restitution: number;
  isStatic: boolean;
  sleeping: boolean;
  sleepTime: number;
  grabbed: boolean;
  el: HTMLDivElement | null;
  inner: HTMLDivElement | null;
  spawn: { x: number; y: number; angle: number };
  lastAngle: number;
  lastShadow: number;
}

interface ContactPoint {
  px: number;
  py: number;
  pen: number;
  nImp: number;
  tImp: number;
  bounce: number;
}

interface Contact {
  a: Body;
  b: Body;
  nx: number;
  ny: number;
  pts: ContactPoint[];
}

interface Bounds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/* ------------------------------------------------------------- geometry */

function aabb(b: Body): Bounds {
  const c = Math.abs(Math.cos(b.angle));
  const s = Math.abs(Math.sin(b.angle));
  const ex = (b.w * c + b.h * s) / 2;
  const ey = (b.w * s + b.h * c) / 2;
  return { x1: b.x - ex, y1: b.y - ey, x2: b.x + ex, y2: b.y + ey };
}

function overlaps(a: Bounds, b: Bounds, slack = 0): boolean {
  return a.x1 - slack <= b.x2 && a.x2 + slack >= b.x1 && a.y1 - slack <= b.y2 && a.y2 + slack >= b.y1;
}

/** OBB vs OBB: SAT over 4 face normals + incident/reference face clipping. */
function collide(a: Body, b: Body): Contact | null {
  const ac = Math.cos(a.angle);
  const as = Math.sin(a.angle);
  const bc = Math.cos(b.angle);
  const bs = Math.sin(b.angle);
  const aUx = { x: ac, y: as };
  const aUy = { x: -as, y: ac };
  const bUx = { x: bc, y: bs };
  const bUy = { x: -bs, y: bc };

  const extent = (body: Body, ax: number, ay: number, ux: { x: number; y: number }, uy: { x: number; y: number }) =>
    (body.w * Math.abs(ax * ux.x + ay * ux.y) + body.h * Math.abs(ax * uy.x + ay * uy.y)) / 2;

  const axes = [
    { x: aUx.x, y: aUx.y, owner: a },
    { x: aUy.x, y: aUy.y, owner: a },
    { x: bUx.x, y: bUx.y, owner: b },
    { x: bUy.x, y: bUy.y, owner: b },
  ];

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let minPen = Infinity;
  let bestAxis = axes[0];
  for (const ax of axes) {
    const pen = extent(a, ax.x, ax.y, aUx, aUy) + extent(b, ax.x, ax.y, bUx, bUy) - Math.abs(dx * ax.x + dy * ax.y);
    if (pen <= 0) return null;
    if (pen < minPen) {
      minPen = pen;
      bestAxis = ax;
    }
  }

  // Orient the normal from a → b.
  let nx = bestAxis.x;
  let ny = bestAxis.y;
  if (nx * dx + ny * dy < 0) {
    nx = -nx;
    ny = -ny;
  }

  // Reference face lives on the axis owner; refN points from it to the other.
  const refBody = bestAxis.owner;
  const other = refBody === a ? b : a;
  let refNx = nx;
  let refNy = ny;
  if (refBody === b) {
    refNx = -nx;
    refNy = -ny;
  }

  const facesOf = (body: Body, ux: { x: number; y: number }, uy: { x: number; y: number }) => [
    { nx: ux.x, ny: ux.y, d: body.w / 2, tx: uy.x, ty: uy.y, half: body.h / 2 },
    { nx: -ux.x, ny: -ux.y, d: body.w / 2, tx: -uy.x, ty: -uy.y, half: body.h / 2 },
    { nx: uy.x, ny: uy.y, d: body.h / 2, tx: ux.x, ty: ux.y, half: body.w / 2 },
    { nx: -uy.x, ny: -uy.y, d: body.h / 2, tx: -ux.x, ty: -ux.y, half: body.w / 2 },
  ];

  const refFaces = refBody === a ? facesOf(a, aUx, aUy) : facesOf(b, bUx, bUy);
  let refFace = refFaces[0];
  let bestDot = -Infinity;
  for (const f of refFaces) {
    const d = f.nx * refNx + f.ny * refNy;
    if (d > bestDot) {
      bestDot = d;
      refFace = f;
    }
  }

  const incFaces = other === a ? facesOf(a, aUx, aUy) : facesOf(b, bUx, bUy);
  let incFace = incFaces[0];
  bestDot = Infinity;
  for (const f of incFaces) {
    const d = f.nx * refNx + f.ny * refNy;
    if (d < bestDot) {
      bestDot = d;
      incFace = f;
    }
  }

  // Reference face center + endpoints.
  const rcx = refBody.x + refFace.nx * refFace.d;
  const rcy = refBody.y + refFace.ny * refFace.d;

  // Incident face endpoints.
  const icx = other.x + incFace.nx * incFace.d;
  const icy = other.y + incFace.ny * incFace.d;
  const p1 = { x: icx + incFace.tx * incFace.half, y: icy + incFace.ty * incFace.half };
  const p2 = { x: icx - incFace.tx * incFace.half, y: icy - incFace.ty * incFace.half };

  // Clip the incident segment to the reference face's span.
  const d1 = (p1.x - rcx) * refFace.tx + (p1.y - rcy) * refFace.ty;
  const d2 = (p2.x - rcx) * refFace.tx + (p2.y - rcy) * refFace.ty;
  const lo = -refFace.half;
  const hi = refFace.half;
  const seg = d2 - d1;
  let t0 = 0;
  let t1 = 1;
  if (Math.abs(seg) > 1e-9) {
    let ta = (lo - d1) / seg;
    let tb = (hi - d1) / seg;
    if (ta > tb) {
      const tmp = ta;
      ta = tb;
      tb = tmp;
    }
    t0 = Math.max(0, ta);
    t1 = Math.min(1, tb);
    if (t0 > t1) return null;
  } else if (d1 < lo || d1 > hi) {
    return null;
  }

  const lerp = (t: number) => ({
    x: p1.x + (p2.x - p1.x) * t,
    y: p1.y + (p2.y - p1.y) * t,
  });
  const clipped = [lerp(t0), lerp(t1)];

  // Keep points that actually sit behind the reference face plane.
  const pts: ContactPoint[] = [];
  for (const p of clipped) {
    const pen = refFace.d - ((p.x - refBody.x) * refNx + (p.y - refBody.y) * refNy);
    if (pen > 0) {
      pts.push({ px: p.x, py: p.y, pen, nImp: 0, tImp: 0, bounce: 0 });
    }
  }
  if (pts.length === 0) return null;

  // Restitution only kicks in above the approach-speed threshold.
  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const approach = -(rvx * nx + rvy * ny);
  const e = Math.max(a.restitution, b.restitution);
  const bounce = approach > BOUNCE_SPEED ? e * approach : 0;
  for (const p of pts) p.bounce = bounce;

  return { a, b, nx, ny, pts };
}

/* ------------------------------------------------------------- the world */

class World {
  private arena: HTMLElement;
  private layer: HTMLElement;
  bodies: Body[] = [];
  walls: Body[] = [];
  private contacts: Contact[] = [];
  private raf = 0;
  private lastTime = 0;
  private acc = 0;
  private timers: number[] = [];
  private running = false;
  private inView = true;
  private visible = true;
  private width = 0;
  private height = 0;
  private breakpoint = -1;
  private pointer = { x: 0, y: 0 };
  private grabLocal = { x: 0, y: 0 };
  private grabSample: { x: number; y: number; t: number }[] = [];
  private rect: DOMRect | null = null;
  reducedMotion = false;
  onFirstGrab: (() => void) | null = null;
  private didGrab = false;

  constructor(arena: HTMLElement, layer: HTMLElement) {
    this.arena = arena;
    this.layer = layer;
    this.reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /* ---------------------------------------------------------- lifecycle */

  build(): void {
    this.width = this.arena.clientWidth;
    this.height = this.arena.clientHeight;
    this.breakpoint = this.width >= 900 ? 2 : this.width >= 640 ? 1 : 0;
    this.createWalls();
    this.createPieces();
  }

  destroy(): void {
    this.stop();
    for (const t of this.timers) window.clearTimeout(t);
    this.timers = [];
    for (const b of this.bodies) b.el?.remove();
    this.bodies = [];
    this.walls = [];
  }

  private createWalls(): void {
    const w = this.width;
    const h = this.height;
    const wall = (id: string, x: number, y: number, bw: number, bh: number): Body => ({
      id,
      w: bw,
      h: bh,
      x,
      y,
      angle: 0,
      vx: 0,
      vy: 0,
      av: 0,
      invMass: 0,
      invI: 0,
      restitution: REST_LETTER,
      isStatic: true,
      sleeping: false,
      sleepTime: 0,
      grabbed: false,
      el: null,
      inner: null,
      spawn: { x, y, angle: 0 },
      lastAngle: 0,
      lastShadow: 0,
    });
    // Floor top edge sits exactly on the arena's inner bottom edge; side
    // walls hug the left/right edges and reach far above (no ceiling).
    this.walls = [
      wall("floor", w / 2, h + 100, w + 800, 200),
      wall("left", -100, h / 2, 200, 4000),
      wall("right", w + 100, h / 2, 200, 4000),
    ];
  }

  private pieceSizes(): { letter: { w: number; h: number; glyph: number; radius: number }; chipScale: number } {
    const w = this.width;
    if (w >= 900) return { letter: { w: 112, h: 96, glyph: 60, radius: 18 }, chipScale: 1 };
    if (w >= 640) return { letter: { w: 82, h: 70, glyph: 44, radius: 14 }, chipScale: 1 };
    return { letter: { w: 46, h: 40, glyph: 24, radius: 9 }, chipScale: 0.7 };
  }

  private makeBody(id: string, w: number, h: number, mass: number, restitution: number): Body {
    return {
      id,
      w,
      h,
      x: 0,
      y: 0,
      angle: 0,
      vx: 0,
      vy: 0,
      av: 0,
      invMass: mass > 0 ? 1 / mass : 0,
      invI: mass > 0 ? 12 / (mass * (w * w + h * h)) : 0,
      restitution,
      isStatic: false,
      sleeping: false,
      sleepTime: 0,
      grabbed: false,
      el: null,
      inner: null,
      spawn: { x: 0, y: 0, angle: 0 },
      lastAngle: NaN,
      lastShadow: NaN,
    };
  }

  private createPieces(): void {
    const { letter, chipScale } = this.pieceSizes();

    // Letters: laid out in reading order, centered with small mobile gaps.
    const gap = this.width < 640 ? 6 : 10;
    const total = HERO_WORD.length * letter.w + (HERO_WORD.length - 1) * gap;
    const startX = (this.width - total) / 2;
    HERO_WORD.split("").forEach((ch, i) => {
      const w = letter.w;
      const h = letter.h;
      const mass = w * h * DENSITY;
      const body = this.makeBody(`letter-${i}`, w, h, mass, REST_LETTER);
      const x = startX + i * (w + gap) + w / 2;
      body.spawn = { x, y: -(140 + Math.random() * 480), angle: (Math.random() - 0.5) * 0.3 };

      const el = document.createElement("div");
      el.style.position = "absolute";
      el.style.top = "0";
      el.style.left = "0";
      el.style.pointerEvents = "auto"; // layer is pointer-events:none (inherited)
      el.style.willChange = "transform";
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.touchAction = "none";
      el.style.cursor = "grab";
      el.style.transform = `translate3d(${body.spawn.x - w / 2}px, ${body.spawn.y - h / 2}px, 0)`;
      const inner = document.createElement("div");
      inner.style.width = "100%";
      inner.style.height = "100%";
      inner.style.display = "flex";
      inner.style.alignItems = "center";
      inner.style.justifyContent = "center";
      inner.style.background = LETTER_CYCLE[i % LETTER_CYCLE.length];
      inner.style.border = "3px solid " + INK;
      inner.style.borderRadius = `${letter.radius}px`;
      inner.style.fontFamily = "var(--font-bricolage)";
      inner.style.fontWeight = "800";
      inner.style.fontSize = `${letter.glyph}px`;
      inner.style.lineHeight = "1";
      inner.style.color = INK;
      inner.style.userSelect = "none";
      inner.style.transition = "transform 180ms cubic-bezier(.34,1.56,.64,1)";
      inner.textContent = ch;
      el.style.borderRadius = inner.style.borderRadius;
      el.appendChild(inner);
      this.layer.appendChild(el);
      body.el = el;
      body.inner = inner;
      this.wireDrag(body);
      this.bodies.push(body);
    });

    // Chips: random x between 15% and 85% of the arena width.
    const chips = CHIPS.filter((c) => !(this.width < 640 && c.smallOnlyDrop));
    for (const def of chips) {
      const w = Math.round(def.w * chipScale);
      const h = Math.round(def.h * chipScale);
      const mass = w * h * DENSITY;
      const body = this.makeBody(`chip-${def.label}`, w, h, mass, REST_CHIP);
      body.spawn = {
        x: this.width * (0.15 + Math.random() * 0.7),
        y: -(140 + Math.random() * 480),
        angle: (Math.random() - 0.5) * 0.3,
      };

      const el = document.createElement("div");
      el.style.position = "absolute";
      el.style.top = "0";
      el.style.left = "0";
      el.style.pointerEvents = "auto"; // layer is pointer-events:none (inherited)
      el.style.willChange = "transform";
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.touchAction = "none";
      el.style.cursor = "grab";
      el.style.transform = `translate3d(${body.spawn.x - w / 2}px, ${body.spawn.y - h / 2}px, 0)`;
      const inner = document.createElement("div");
      inner.style.width = "100%";
      inner.style.height = "100%";
      inner.style.display = "flex";
      inner.style.alignItems = "center";
      inner.style.justifyContent = "center";
      inner.style.gap = `${Math.round(8 * chipScale)}px`;
      inner.style.padding = `0 ${Math.round(18 * chipScale)}px`;
      inner.style.whiteSpace = "nowrap";
      inner.style.background = def.fill;
      inner.style.border = "3px solid " + INK;
      inner.style.borderRadius = def.square ? `${Math.round(14 * chipScale)}px` : "999px";
      inner.style.fontFamily = "var(--font-figtree)";
      inner.style.fontWeight = "600";
      inner.style.fontSize = `${Math.round((def.square ? 24 : 16) * chipScale)}px`;
      inner.style.lineHeight = "1";
      inner.style.color = def.fg ?? INK;
      inner.style.userSelect = "none";
      inner.style.transition = "transform 180ms cubic-bezier(.34,1.56,.64,1)";
      inner.textContent = def.label;
      el.style.borderRadius = inner.style.borderRadius;
      el.appendChild(inner);
      this.layer.appendChild(el);
      body.el = el;
      body.inner = inner;
      this.wireDrag(body);
      this.bodies.push(body);
    }
  }

  /* ------------------------------------------------------------ drop-in */

  spawn(): void {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers = [];

    if (this.reducedMotion) {
      this.compose();
      this.render();
      return;
    }

    // Everything starts above the arena (hidden by overflow), then drops in
    // staggered: letters 90ms apart, chips 70ms apart after the last letter.
    const place = (b: Body) => {
      b.x = b.spawn.x;
      b.y = b.spawn.y;
      b.angle = b.spawn.angle;
      b.vx = 0;
      b.vy = 0;
      b.av = 0;
      b.sleeping = false;
      b.sleepTime = 0;
      this.render();
      this.start();
    };

    const letters = this.bodies.filter((b) => b.id.startsWith("letter-"));
    const chips = this.bodies.filter((b) => b.id.startsWith("chip-"));
    const base = 250;
    letters.forEach((b, i) => {
      this.timers.push(window.setTimeout(() => place(b), base + i * 90));
    });
    const afterLetters = base + letters.length * 90;
    chips.forEach((b, j) => {
      this.timers.push(window.setTimeout(() => place(b), afterLetters + j * 70));
    });
  }

  /** Reduced-motion layout: letters seated in reading order, chips composed. */
  private compose(): void {
    const { letter } = this.pieceSizes();
    const gap = this.width < 640 ? 6 : 10;
    const total = HERO_WORD.length * letter.w + (HERO_WORD.length - 1) * gap;
    const startX = (this.width - total) / 2;
    const floorY = this.height;

    const letters = this.bodies.filter((b) => b.id.startsWith("letter-"));
    letters.forEach((b, i) => {
      b.x = startX + i * (b.w + gap) + b.w / 2;
      b.y = floorY - b.h / 2;
      b.angle = 0;
      b.vx = 0;
      b.vy = 0;
      b.av = 0;
      b.sleeping = true;
      b.sleepTime = SLEEP_SECONDS;
    });

    // Chips stack in rows above the letters, left to right.
    const chips = this.bodies.filter((b) => b.id.startsWith("chip-"));
    let cursorX = 8;
    let rowTop = floorY - letter.h - 8;
    for (const c of chips) {
      if (cursorX + c.w > this.width - 8) {
        cursorX = 8;
        rowTop -= c.h + 8;
      }
      c.x = cursorX + c.w / 2;
      c.y = rowTop - c.h / 2;
      c.angle = 0;
      c.vx = 0;
      c.vy = 0;
      c.av = 0;
      c.sleeping = true;
      c.sleepTime = SLEEP_SECONDS;
      cursorX += c.w + 8;
    }
  }

  /* --------------------------------------------------------- controls */

  reset(): void {
    if (this.reducedMotion) {
      this.compose();
      this.render();
      return;
    }
    this.spawn();
  }

  shake(): void {
    if (this.reducedMotion) return;
    for (const b of this.bodies) {
      b.vx = (Math.random() * 2 - 1) * 500;
      b.vy = -(900 + Math.random() * 500);
      b.av = (Math.random() * 2 - 1) * 4;
      b.sleeping = false;
      b.sleepTime = 0;
    }
    this.start();
  }

  /* -------------------------------------------------------------- drag */

  private wireDrag(body: Body): void {
    const el = body.el!;
    el.addEventListener("pointerdown", (e: PointerEvent) => {
      e.preventDefault();
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointers and some browsers refuse capture */
      }
      this.rect = this.arena.getBoundingClientRect();
      const px = e.clientX - this.rect.left;
      const py = e.clientY - this.rect.top;
      this.pointer = { x: px, y: py };
      const c = Math.cos(body.angle);
      const s = Math.sin(body.angle);
      const rx = px - body.x;
      const ry = py - body.y;
      this.grabLocal = { x: rx * c + ry * s, y: -rx * s + ry * c };
      body.grabbed = true;
      body.sleeping = false;
      body.sleepTime = 0;
      el.style.cursor = "grabbing";
      el.style.zIndex = "50";
      if (body.inner) body.inner.style.transform = "scale(1.06)";
      this.grabSample = [{ x: px, y: py, t: performance.now() }];
      if (!this.didGrab) {
        this.didGrab = true;
        this.onFirstGrab?.();
      }
      this.start();
    });

    el.addEventListener("pointermove", (e: PointerEvent) => {
      if (!body.grabbed) return;
      // Recompute each move: the page can scroll under the pointer on desktop.
      this.rect = this.arena.getBoundingClientRect();
      const px = e.clientX - this.rect.left;
      const py = e.clientY - this.rect.top;
      this.pointer = { x: px, y: py };
      this.grabSample.push({ x: px, y: py, t: performance.now() });
      if (this.grabSample.length > 6) this.grabSample.shift();
    });

    const release = (e: PointerEvent) => {
      if (!body.grabbed) return;
      body.grabbed = false;
      el.style.cursor = "grab";
      el.style.zIndex = "";
      if (body.inner) body.inner.style.transform = "scale(1)";
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* pointer already released */
      }
      // Throw velocity = average pointer velocity over the last 100ms.
      const now = performance.now();
      const s = this.grabSample;
      if (s.length >= 2) {
        let ref = s[0];
        for (const sample of s) {
          if (sample.t <= now - 100) ref = sample;
        }
        const last = s[s.length - 1];
        const dt = (last.t - ref.t) / 1000;
        if (dt > 0.008) {
          let vx = (last.x - ref.x) / dt;
          let vy = (last.y - ref.y) / dt;
          const mag = Math.hypot(vx, vy);
          if (mag > 3000) {
            vx = (vx / mag) * 3000;
            vy = (vy / mag) * 3000;
          }
          body.vx = vx;
          body.vy = vy;
        }
      }
      this.grabSample = [];
      this.rect = null;
      this.start();
    };
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
  }

  /* ------------------------------------------------------------ runner */

  start(): void {
    if (this.running || !this.inView || !this.visible) return;
    this.running = true;
    this.lastTime = performance.now();
    this.acc = 0;
    this.raf = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  setInView(v: boolean): void {
    this.inView = v;
    if (!v) this.stop();
    else if (!this.allAsleep()) this.start();
  }

  setVisible(v: boolean): void {
    this.visible = v;
    if (!v) this.stop();
    else if (!this.allAsleep()) this.start();
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.tick);
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (dt > 1 / 20) dt = 1 / 20;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= FIXED_DT && steps < MAX_SUBSTEPS) {
      this.step(FIXED_DT);
      this.acc -= FIXED_DT;
      steps++;
    }
    if (steps === MAX_SUBSTEPS) this.acc = 0;
    this.render();
    if (this.allAsleep()) {
      this.stop();
      this.acc = 0;
    }
  };

  private allAsleep(): boolean {
    for (const b of this.bodies) {
      if (b.grabbed) return false;
      if (!b.sleeping) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------ physics */

  private wake(b: Body): void {
    b.sleeping = false;
    b.sleepTime = 0;
  }

  private step(dt: number): void {
    const bodies = this.bodies;

    // 1. integrate velocities of awake dynamic bodies
    for (const b of bodies) {
      if (b.isStatic || b.sleeping) continue;
      b.vy += GRAVITY * dt;
      const ld = 1 / (1 + LIN_DAMPING * dt);
      const ad = 1 / (1 + ANG_DAMPING * dt);
      b.vx *= ld;
      b.vy *= ld;
      b.av *= ad;
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > MAX_SPEED) {
        b.vx = (b.vx / sp) * MAX_SPEED;
        b.vy = (b.vy / sp) * MAX_SPEED;
      }
    }

    // Grab spring-damper at the grab point (template constants: ×25 desired
    // velocity, clamped to 3500 px/s, impulse scaled by effective mass × 0.5).
    for (const b of bodies) {
      if (!b.grabbed) continue;
      const c = Math.cos(b.angle);
      const s = Math.sin(b.angle);
      const rx = this.grabLocal.x * c - this.grabLocal.y * s;
      const ry = this.grabLocal.x * s + this.grabLocal.y * c;
      const gx = b.x + rx;
      const gy = b.y + ry;
      let dvx = (this.pointer.x - gx) * 25;
      let dvy = (this.pointer.y - gy) * 25;
      const mag = Math.hypot(dvx, dvy);
      if (mag > 3500) {
        dvx = (dvx / mag) * 3500;
        dvy = (dvy / mag) * 3500;
      }
      const vgx = b.vx - b.av * ry;
      const vgy = b.vy + b.av * rx;
      const mEff = 1 / (b.invMass + b.invI * (rx * rx + ry * ry) + 1e-9);
      const ix = (dvx - vgx) * mEff * 0.5;
      const iy = (dvy - vgy) * mEff * 0.5;
      b.vx += ix * b.invMass;
      b.vy += iy * b.invMass;
      b.av += (rx * iy - ry * ix) * b.invI;
      b.sleeping = false;
      b.sleepTime = 0;
    }

    // 2. broad phase + sleep support check
    const all = [...bodies, ...this.walls];
    const box = new Map<Body, Bounds>();
    for (const b of all) box.set(b, aabb(b));

    for (const b of bodies) {
      if (!b.sleeping) continue;
      let supported = false;
      const bb = box.get(b)!;
      for (const o of all) {
        if (o === b) continue;
        if (overlaps(bb, box.get(o)!, 0.5)) {
          supported = true;
          break;
        }
      }
      // A sleeper that lost its support (its platform was dragged away)
      // wakes up and falls instead of hovering.
      if (!supported) this.wake(b);
    }

    // 3. narrow phase
    this.contacts = [];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const A = all[i];
        const B = all[j];
        const aDone = A.isStatic || A.sleeping;
        const bDone = B.isStatic || B.sleeping;
        if (aDone && bDone) continue;
        if (!overlaps(box.get(A)!, box.get(B)!)) continue;

        // Wake a sleeper on a hard hit from an awake body.
        if (A.sleeping && !B.sleeping && !B.isStatic && Math.hypot(B.vx, B.vy) > WAKE_SPEED) this.wake(A);
        if (B.sleeping && !A.sleeping && !A.isStatic && Math.hypot(A.vx, A.vy) > WAKE_SPEED) this.wake(B);

        const c = collide(A, B);
        if (c) this.contacts.push(c);
      }
    }

    // 4. sequential-impulse solver
    for (let it = 0; it < SOLVER_ITERATIONS; it++) {
      for (const c of this.contacts) {
        const a = c.a;
        const b = c.b;
        const aim = a.sleeping ? 0 : a.invMass;
        const aiI = a.sleeping ? 0 : a.invI;
        const bim = b.sleeping ? 0 : b.invMass;
        const biI = b.sleeping ? 0 : b.invI;
        for (const p of c.pts) {
          const rax = p.px - a.x;
          const ray = p.py - a.y;
          const rbx = p.px - b.x;
          const rby = p.py - b.y;

          // normal impulse
          const rvx = b.vx - b.av * rby - (a.vx - a.av * ray);
          const rvy = b.vy + b.av * rbx - (a.vy + a.av * rax);
          const vn = rvx * c.nx + rvy * c.ny;
          const rnA = rax * c.ny - ray * c.nx;
          const rnB = rbx * c.ny - rby * c.nx;
          const kn = aim + bim + rnA * rnA * aiI + rnB * rnB * biI;
          if (kn > 0) {
            let dPn = (p.bounce - vn) / kn;
            const oldN = p.nImp;
            p.nImp = Math.max(oldN + dPn, 0);
            dPn = p.nImp - oldN;
            a.vx -= dPn * c.nx * aim;
            a.vy -= dPn * c.ny * aim;
            a.av -= (rax * dPn * c.ny - ray * dPn * c.nx) * aiI;
            b.vx += dPn * c.nx * bim;
            b.vy += dPn * c.ny * bim;
            b.av += (rbx * dPn * c.ny - rby * dPn * c.nx) * biI;
          }

          // Coulomb friction
          const tx = -c.ny;
          const ty = c.nx;
          const rvx2 = b.vx - b.av * rby - (a.vx - a.av * ray);
          const rvy2 = b.vy + b.av * rbx - (a.vy + a.av * rax);
          const vt = rvx2 * tx + rvy2 * ty;
          const rtA = rax * ty - ray * tx;
          const rtB = rbx * ty - rby * tx;
          const kt = aim + bim + rtA * rtA * aiI + rtB * rtB * biI;
          if (kt > 0) {
            let dPt = -vt / kt;
            const maxPt = FRICTION * p.nImp;
            const oldT = p.tImp;
            p.tImp = Math.max(-maxPt, Math.min(maxPt, oldT + dPt));
            dPt = p.tImp - oldT;
            a.vx -= dPt * tx * aim;
            a.vy -= dPt * ty * aim;
            a.av -= (rax * dPt * ty - ray * dPt * tx) * aiI;
            b.vx += dPt * tx * bim;
            b.vy += dPt * ty * bim;
            b.av += (rbx * dPt * ty - rby * dPt * tx) * biI;
          }
        }
      }
    }

    // 5. integrate positions
    for (const b of bodies) {
      if (b.isStatic || b.sleeping) continue;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.av * dt;
    }

    // 6. positional correction (split by inverse mass)
    for (const c of this.contacts) {
      const a = c.a;
      const b = c.b;
      const aim = a.sleeping ? 0 : a.invMass;
      const bim = b.sleeping ? 0 : b.invMass;
      const invSum = aim + bim;
      if (invSum <= 0) continue;
      let pen = 0;
      for (const p of c.pts) if (p.pen > pen) pen = p.pen;
      const corr = (Math.max(pen - SLOP, 0) * CORRECTION) / invSum;
      a.x -= corr * c.nx * aim;
      a.y -= corr * c.ny * aim;
      b.x += corr * c.nx * bim;
      b.y += corr * c.ny * bim;
    }

    // 6b. rescue anything that escaped the arena (e.g. after a resize)
    for (const b of bodies) {
      if (b.isStatic) continue;
      if (b.y > this.height + 120 || b.x < -120 || b.x > this.width + 120) {
        b.x = Math.min(Math.max(b.x, b.w / 2 + 4), this.width - b.w / 2 - 4);
        b.y = this.height - b.h / 2 - 4;
        b.vx = 0;
        b.vy = 0;
        b.av = 0;
      }
    }

    // 7. sleep bookkeeping
    for (const b of bodies) {
      if (b.isStatic || b.grabbed) {
        b.sleepTime = 0;
        continue;
      }
      if (b.sleeping) continue;
      const sp = Math.hypot(b.vx, b.vy);
      if (sp < SLEEP_SPEED && Math.abs(b.av) < SLEEP_SPIN) {
        b.sleepTime += dt;
        if (b.sleepTime >= SLEEP_SECONDS) {
          b.sleeping = true;
          b.vx = 0;
          b.vy = 0;
          b.av = 0;
        }
      } else {
        b.sleepTime = 0;
      }
    }
  }

  /* ------------------------------------------------------------ render */

  render(): void {
    for (const b of this.bodies) {
      if (!b.el) continue;
      const tx = b.x - b.w / 2;
      const ty = b.y - b.h / 2;
      b.el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${b.angle.toFixed(3)}rad)`;
      const off = b.grabbed ? 10 : 6;
      if (Math.abs(b.angle - b.lastAngle) > 0.01 || off !== b.lastShadow) {
        // Keep the hard shadow pointing down-right whatever the rotation is.
        const ca = Math.cos(-b.angle);
        const sa = Math.sin(-b.angle);
        const sx = Math.round((off * ca - off * sa) * 2) / 2;
        const sy = Math.round((off * sa + off * ca) * 2) / 2;
        b.el.style.boxShadow = `${sx}px ${sy}px 0 ${INK}`;
        b.lastAngle = b.angle;
        b.lastShadow = off;
      }
    }
  }

  /* ------------------------------------------------------------ resize */

  setBounds(w: number, h: number): void {
    this.width = w;
    this.height = h;
    this.createWalls();
    const bp = w >= 900 ? 2 : w >= 640 ? 1 : 0;
    if (bp !== this.breakpoint) {
      // Piece sizes change across breakpoints — rebuild from scratch.
      this.destroy();
      this.build();
      this.spawn();
      return;
    }
    for (const b of this.bodies) {
      if (b.y > h + 120 || b.x < -120 || b.x > w + 120) {
        b.x = Math.min(Math.max(b.x, b.w / 2 + 4), w - b.w / 2 - 4);
        b.y = h - b.h / 2 - 4;
        b.vx = 0;
        b.vy = 0;
        b.av = 0;
      }
    }
    this.render();
    if (!this.allAsleep()) this.start();
  }
}

/* ============================================================ the component */

export default function PhysicsHeroArena() {
  const arenaRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<World | null>(null);
  const [hintGone, setHintGone] = useState(false);
  const [shakeVisible, setShakeVisible] = useState(true);

  useEffect(() => {
    const arena = arenaRef.current;
    const layer = layerRef.current;
    if (!arena || !layer) return;

    const world = new World(arena, layer);
    worldRef.current = world;
    world.onFirstGrab = () => {
      window.setTimeout(() => setHintGone(true), 600);
    };
    world.build();
    world.spawn();

    if (world.reducedMotion) setShakeVisible(false);

    // Pause the loop whenever the arena scrolls off-screen or the tab hides.
    const io = new IntersectionObserver(
      (entries) => world.setInView(entries[0]?.isIntersecting ?? true),
      { threshold: 0.05 },
    );
    io.observe(arena);
    const onVis = () => world.setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);

    let resizeTimer = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        world.setBounds(arena.clientWidth, arena.clientHeight);
      }, 150);
    });
    ro.observe(arena);

    return () => {
      window.clearTimeout(resizeTimer);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      world.destroy();
      worldRef.current = null;
    };
  }, []);

  return (
    <div
      ref={arenaRef}
      aria-label="Interactive physics arena — drag the DOTSET blocks and chips"
      className="relative z-10 h-[340px] w-full overflow-hidden rounded-[22px] border-[3px] border-ink bg-card shadow-hard-lg sm:h-[460px] sm:rounded-[28px] lg:h-[480px]"
      style={{ touchAction: "pan-y" }}
    >
      {/* canvas dot grid */}
      <div className="grid-bg pointer-events-none absolute inset-0" aria-hidden />

      {/* decorative mini toolbar (top-left; hidden on phones so it never
          crowds the Shake / Reset controls) */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-4 top-4 z-10 hidden items-center gap-1 rounded-full border-[3px] border-ink bg-card px-2 py-1.5 shadow-[3px_3px_0_#1a1714] sm:flex"
      >
        {["cursor", "square", "circle", "type", "pen"].map((k, i) => (
          <span
            key={k}
            className={`flex h-7 w-7 items-center justify-center rounded-full ${i === 0 ? "bg-butter" : ""}`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={INK} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
              {k === "cursor" && <path d="M4 3l7 17 2.5-7.5L21 10z" />}
              {k === "square" && <rect x="5" y="5" width="14" height="14" rx="2" />}
              {k === "circle" && <circle cx="12" cy="12" r="7" />}
              {k === "type" && (
                <>
                  <path d="M5 6V4h14v2" />
                  <path d="M12 4v16" />
                  <path d="M9 20h6" />
                </>
              )}
              {k === "pen" && <path d="M12 19l7-7-4-4-7 7-1 5z" />}
            </svg>
          </span>
        ))}
      </div>

      {/* controls (top-right) */}
      <div className="absolute right-3 top-3 z-10 flex items-center gap-1.5 sm:right-4 sm:top-4 sm:gap-2">
        {shakeVisible && (
          <button
            type="button"
            onClick={() => worldRef.current?.shake()}
            className="sticker-btn flex items-center gap-1.5 bg-butter px-3.5 py-2.5 text-sm font-semibold text-ink sm:px-4 sm:py-2"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 3l1.9 4.6L18.5 9.5 13.9 11.4 12 16l-1.9-4.6L5.5 9.5l4.6-1.9z" />
              <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
            </svg>
            Shake
          </button>
        )}
        <button
          type="button"
          onClick={() => worldRef.current?.reset()}
          className="sticker-btn flex items-center gap-1.5 bg-card px-3.5 py-2.5 text-sm font-semibold text-ink sm:px-4 sm:py-2"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M3 12a9 9 0 1 0 3-6.7" />
            <path d="M3 4v5h5" />
          </svg>
          Reset
        </button>
      </div>

      {/* bodies layer — children are created imperatively by the engine */}
      <div ref={layerRef} className="pointer-events-none absolute inset-0" aria-hidden />

      {/* grab hint (fades after the first grab) */}
      <div
        className={`pointer-events-none absolute bottom-3 left-3 z-10 font-mono text-[11px] text-ink-soft transition-opacity duration-500 sm:bottom-4 sm:left-4 sm:text-[13px] ${
          hintGone ? "opacity-0" : "opacity-100"
        }`}
        aria-hidden={hintGone}
      >
        Grab anything. Throw it.
      </div>
    </div>
  );
}
