/**
 * The field: a tunnel of faces the agent searches through, drawn on one canvas.
 *
 * Nothing here decides what happens. `update()` receives what the real event stream has produced so far
 * and the field choreographs the difference: candidates light up, the rest fall away, the chosen person
 * locks in, the camera flies on into their network, the route draws until it lands on the Helper.
 * While no event has arrived the field only scans; it never advances a stage by itself.
 */

import { gsap } from "gsap";
import { motion, yesRoute } from "@/lib/motion";
import { crowdSprites, type FacePerson, glow, knownPhoto, portrait, seeded, silhouetteSprite } from "@/lib/people";

export type FieldMode = "idle" | "running" | "complete" | "error";

export interface FieldInput {
  mode: FieldMode;
  requester: FacePerson;
  scouts: FacePerson[];
  helpers: FacePerson[];
  invited: boolean;
  accepted: boolean;
  checkedIn: boolean;
  split: boolean;
}

export type Actor = "you" | "scout" | "helper";

export interface ActorFrame {
  x: number;
  y: number;
  r: number;
  /** 0 hidden, 1 fully shown. */
  a: number;
}

export interface FieldFrame {
  portrait: boolean;
  form: number;
  accept: number;
  meet: number;
  split: number;
  actors: Record<Actor, ActorFrame>;
  candidates: { id: string; name: string; x: number; y: number; r: number; a: number }[];
}

export type Beat =
  | { kind: "locked"; who: "scout" | "helper" }
  | { kind: "released"; who: "scout" | "helper" }
  /** The yes sets off from the Helper. */
  | { kind: "yes" }
  /** The yes has reached the requester. */
  | { kind: "landed" };

export interface FieldHandle {
  update(input: FieldInput): void;
  /** Resolves when every queued moment has played, or after `limit` ms. */
  whenIdle(limit?: number): Promise<void>;
  destroy(): void;
}

interface FieldOptions {
  onFrame(frame: FieldFrame): void;
  onBeat(beat: Beat): void;
}

interface Face {
  id: string;
  sprite: HTMLCanvasElement;
  ang: number;
  rad: number;
  x: number;
  y: number;
  z: number;
  size: number;
  phase: number;
  wob: number;
  alpha: number;
  lit: number;
  dim: number;
  drop: number;
  pulse: number;
  tag?: Actor;
  cand: boolean;
  name: string;
  /** A real person sitting in the crowd, out of focus: their photo file, and the stranger they replaced. */
  file?: string;
  base?: HTMLCanvasElement;
  // Projection cache, rewritten each frame.
  sx: number;
  sy: number;
  sr: number;
  depth: number;
}

interface Vec {
  x: number;
  y: number;
  z: number;
}

const accent = "213,250,158";
const NEAR = 120;
const FOG_NEAR = 1500;
const FOG_FAR = 4300;
const STAND = 640;
const SPAN = 4700;
const FIRST_Z = 260;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

export function createField(canvas: HTMLCanvasElement, options: FieldOptions): FieldHandle {
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return { update() {}, whenIdle: () => Promise.resolve(), destroy() {} };
  const g: CanvasRenderingContext2D = ctx;

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const compact = window.innerWidth < 768 || window.matchMedia("(pointer: coarse)").matches;
  const count = compact ? 64 : 150;
  const spriteSize = compact ? 96 : 132;
  const heroSprite = compact ? 256 : 384;
  const dprCap = compact ? 1.5 : 2;
  const D = (seconds: number) => (reduce ? 0.001 : seconds);

  let w = 0;
  let h = 0;
  let dpr = 1;
  let portraitMode = false;
  let spread = 1;

  // ---- the world --------------------------------------------------------
  const faces: Face[] = [];
  // Three tiers of strangers, near to far: the further a stranger stands, the less of them is left but light and dark.
  const tiers = 3;
  const perTier = compact ? 6 : 10;
  const pool = Array.from({ length: tiers * perTier }, (_, i) => silhouetteSprite(spriteSize, 9173 + i * 131, Math.floor(i / perTier) / (tiers - 1)));
  // Walking the tier by face number, so two faces side by side in the crowd never share an outline.
  const stranger = (i: number, t: number) => pool[Math.min(tiers - 1, Math.floor(t * tiers)) * perTier + (i % perTier)];
  const rand = seeded(20251);
  for (let i = 0; i < count; i++) {
    const t = (i + rand()) / count;
    faces.push({
      id: `a${i}`,
      sprite: (rand(), stranger(i, t)),
      ang: i * 2.399963 + rand() * 0.7,
      rad: 440 + Math.pow(rand(), 0.75) * 900,
      x: 0, y: 0,
      z: FIRST_Z + t * SPAN,
      size: 150 + rand() * 120,
      phase: rand() * Math.PI * 2,
      wob: 0.35 + rand() * 0.5,
      alpha: 1, lit: 0, dim: 0, drop: 0, pulse: 0,
      cand: false, name: "",
      sx: 0, sy: 0, sr: 0, depth: 0,
    });
  }
  const ambient = faces.slice();

  const anchors: Record<Actor, Vec> = {
    you: { x: 0, y: -170, z: -120 },
    scout: { x: 230, y: -30, z: 1750 },
    helper: { x: -230, y: 50, z: 4000 },
  };
  const actors: Partial<Record<Actor, Face>> = {};

  const cam = { x: 0, y: 0, z: -900, yaw: 0, pitch: 0 };
  const rest = { ...cam };
  const shift = { x: 0, y: 0 };
  const state = {
    bright: reduce ? 0.7 : 0.55, // how present the field is; idle is quieter than a run
    scan: 0,
    hop: 1,
    routeA: 0,
    routeB: 0,
    form: 0,
    accept: 0,
    yes: 0,
    meet: 0,
    split: 0,
    waiting: 0,
    flash: 0,
    youIn: 0,
  };
  const pulses: { x: Vec | "helper" | "scout"; t0: number; dur: number; max: number; strong: boolean }[] = [];
  const probes: { to: Face; t0: number; dur: number }[] = [];
  let nextProbe = 0;
  let clock = 0;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const sway = { x: 0, y: 0 };

  function layout() {
    const aspect = w / Math.max(1, h);
    portraitMode = aspect < 0.9;
    spread = Math.min(1.75, Math.max(0.62, aspect));
    for (const face of ambient) {
      if (face.tag || face.cand) continue;
      face.x = Math.cos(face.ang) * face.rad * spread;
      face.y = Math.sin(face.ang) * face.rad * 0.66;
    }
    const ax = Math.min(1, spread);
    anchors.scout.x = 230 * ax;
    anchors.helper.x = -230 * ax;
    buildRoute();
  }

  // ---- route ------------------------------------------------------------
  const SAMPLES = 36;
  const routeA: Vec[] = [];
  const routeB: Vec[] = [];
  function curve(from: Vec, to: Vec, into: Vec[]) {
    into.length = 0;
    const dz = (to.z - from.z) * 0.42;
    for (let i = 0; i < SAMPLES; i++) {
      const t = i / (SAMPLES - 1);
      const u = 1 - t;
      const c1 = { x: from.x, y: from.y, z: from.z + dz };
      const c2 = { x: to.x, y: to.y, z: to.z - dz };
      into.push({
        x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
        y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y,
        z: u * u * u * from.z + 3 * u * u * t * c1.z + 3 * u * t * t * c2.z + t * t * t * to.z,
      });
    }
  }
  function buildRoute() {
    curve(anchors.you, anchors.scout, routeA);
    curve(anchors.scout, anchors.helper, routeB);
  }

  // ---- size -------------------------------------------------------------
  function resize() {
    const rect = canvas.getBoundingClientRect();
    w = Math.max(1, rect.width);
    h = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    layout();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  function focal() {
    return portraitMode ? Math.max(w * 1.2, h * 0.62) : h * 1.02;
  }

  // ---- projection -------------------------------------------------------
  const out = { sx: 0, sy: 0, depth: 0, k: 0 };
  function project(x: number, y: number, z: number) {
    let dx = x - cam.x - pointer.x * 70 - sway.x;
    const dy0 = y - cam.y - pointer.y * 46 - sway.y;
    let dz = z - cam.z;
    if (cam.yaw) {
      const c = Math.cos(cam.yaw);
      const s = Math.sin(cam.yaw);
      const nx = dx * c - dz * s;
      dz = dx * s + dz * c;
      dx = nx;
    }
    let dy = dy0;
    if (cam.pitch) {
      const c = Math.cos(cam.pitch);
      const s = Math.sin(cam.pitch);
      const ny = dy * c - dz * s;
      dz = dy * s + dz * c;
      dy = ny;
    }
    out.depth = dz;
    out.k = dz > 1 ? focal() / dz : 0;
    out.sx = w / 2 + shift.x + dx * out.k;
    out.sy = h / 2 + shift.y - dy * out.k;
    return out;
  }

  // ---- formation (the finish composition) --------------------------------
  function formation(actor: Actor) {
    const index = actor === "you" ? 0 : actor === "scout" ? 1 : 2;
    if (portraitMode) {
      // The route keeps to the upper two thirds, so the line under it never lands on a face.
      return { x: w * 0.36, y: h * (0.25 + index * 0.19), r: Math.min(w * 0.15, h * 0.07) };
    }
    return { x: w * (0.2 + index * 0.3), y: h * 0.46, r: Math.min(w * 0.095, h * 0.17) };
  }

  // ---- sprites for the people the agent names -----------------------------
  function faceFor(person: FacePerson, size: number, face: Face) {
    face.name = person.name;
    face.id = person.id;
    face.sprite = portrait(person, size, (sprite) => {
      face.sprite = sprite;
    });
  }

  // ---- choreography -------------------------------------------------------
  let token = 0;
  let chain: Promise<void> = Promise.resolve();
  let running = 0;
  let idleWaiters: (() => void)[] = [];
  const timelines = new Set<gsap.core.Timeline>();
  let applied = { run: false, scouts: false, helpers: false, invited: false, accepted: false, checkedIn: false, split: false };
  let last: FieldInput | null = null;

  function enqueue(job: (mine: number) => gsap.core.Timeline | null) {
    const mine = token;
    running++;
    chain = chain.then(() => new Promise<void>((resolve) => {
      if (mine !== token) return resolve();
      const timeline = job(mine);
      if (!timeline) return resolve();
      timelines.add(timeline);
      timeline.eventCallback("onComplete", () => { timelines.delete(timeline); resolve(); });
    })).then(() => {
      running = Math.max(0, running - 1);
      if (!running) {
        const waiters = idleWaiters;
        idleWaiters = [];
        waiters.forEach((done) => done());
      }
    });
  }

  function reset() {
    token++;
    timelines.forEach((timeline) => timeline.kill());
    timelines.clear();
    gsap.killTweensOf([cam, shift, state, ...faces]);
    chain = Promise.resolve();
    running = 0;
    const waiters = idleWaiters;
    idleWaiters = [];
    waiters.forEach((done) => done());
    pulses.length = 0;
    probes.length = 0;
    Object.assign(cam, rest);
    shift.x = 0;
    shift.y = 0;
    Object.assign(state, { scan: 0, hop: 1, routeA: 0, routeB: 0, form: 0, accept: 0, yes: 0, meet: 0, split: 0, waiting: 0, flash: 0, youIn: 0 });
    for (const face of faces) {
      if (!ambient.includes(face)) continue;
      face.alpha = 1; face.lit = 0; face.dim = 0; face.drop = 0; face.pulse = 0;
      face.cand = false; face.tag = undefined; face.name = "";
    }
    // Return the ambient faces to their places; anything that was a person goes back to a stranger.
    const again = seeded(20251);
    ambient.forEach((face, i) => {
      const t = (i + again()) / count;
      again();
      face.sprite = stranger(i, t);
      face.file = undefined;
      face.base = undefined;
      face.ang = i * 2.399963 + again() * 0.7;
      face.rad = 440 + Math.pow(again(), 0.75) * 900;
      face.z = FIRST_Z + t * SPAN;
      face.size = 150 + again() * 120;
      face.phase = again() * Math.PI * 2;
      face.wob = 0.35 + again() * 0.5;
    });
    for (const key of Object.keys(actors) as Actor[]) delete actors[key];
    applied = { run: false, scouts: false, helpers: false, invited: false, accepted: false, checkedIn: false, split: false };
    layout();
    seat();
  }

  /** The faces that are on screen now and large enough to read, most prominent first. */
  function prominent(zMin: number, zMax: number, count: number) {
    const picked: Face[] = [];
    const pool2 = faces
      .filter((face) => !face.tag && !face.cand && !face.file && face.z >= zMin && face.z <= zMax)
      .map((face) => {
        project(face.x, face.y, face.z);
        const nx = (out.sx - w / 2) / w;
        const ny = (out.sy - h / 2) / h;
        const inside = out.depth > 500 && Math.abs(nx) < (portraitMode ? 0.34 : 0.32) && ny > -0.3 && ny < 0.22;
        return { face, nx, ny, score: inside ? face.size * out.k : -1, r: face.size * out.k * 0.5 };
      })
      .filter((row) => row.score > 0)
      .sort((a, b) => b.score - a.score);
    for (const row of pool2) {
      if (picked.length >= count) break;
      const clash = picked.some((other) => {
        project(other.x, other.y, other.z);
        const ox = (out.sx - w / 2) / w;
        const oy = (out.sy - h / 2) / h;
        return Math.hypot((ox - row.nx) * w, (oy - row.ny) * h) < (row.r + (other.size * out.k) / 2) * 1.5;
      });
      if (!clash) picked.push(row.face);
    }
    // Not enough clear faces on a small screen: take the nearest ones left.
    for (const face of faces) {
      if (picked.length >= count) break;
      if (!face.tag && !face.cand && !face.file && !picked.includes(face) && face.z >= zMin && face.z <= zMax) picked.push(face);
    }
    return picked;
  }

  // ---- the people the requester knows, in the crowd ----------------------
  let crowd: { file: string; sprite: HTMLCanvasElement }[] = [];
  let crowdAsked = false;

  function unseat(face: Face) {
    if (face.base) face.sprite = face.base;
    face.file = undefined;
    face.base = undefined;
  }

  /** Give the photographed people the clearest places in the idle field, spaced apart. Only ever between runs. */
  function seat() {
    ambient.forEach(unseat);
    if (!crowd.length || applied.run) return;
    const rows = ambient
      .map((face) => {
        project(face.x, face.y, face.z);
        return { face, nx: (out.sx - w / 2) / w, ny: (out.sy - h / 2) / h, r: face.size * out.k * 0.5, depth: out.depth };
      })
      // Clear of the masthead above and of the strip below, where the steps and the ranking sit.
      .filter((row) => row.depth > 700 && Math.abs(row.nx) < 0.42 && row.ny > -0.36 && row.ny < 0.2)
      .sort((a, b) => b.r - a.r);
    const apart = (a: (typeof rows)[number], b: (typeof rows)[number]) => Math.hypot((a.nx - b.nx) * w, (a.ny - b.ny) * h);
    const picked: typeof rows = [];
    for (const row of rows) {
      if (picked.length >= crowd.length) break;
      // Well apart from each other, and not behind a nearer stranger.
      if (picked.some((other) => apart(other, row) < (other.r + row.r) * 2.4)) continue;
      if (rows.some((other) => other !== row && other.depth < row.depth && apart(other, row) < other.r + row.r * 0.6)) continue;
      picked.push(row);
    }
    picked.forEach((row, i) => {
      row.face.base = row.face.sprite;
      row.face.sprite = crowd[i].sprite;
      row.face.file = crowd[i].file;
    });
  }

  /** True when a face is on screen and near enough to read. */
  function readable(face: Face) {
    project(face.x, face.y, face.z);
    return out.depth > 500 && Math.abs((out.sx - w / 2) / w) < 0.46 && Math.abs((out.sy - h / 2) / h) < 0.42;
  }

  /** Fly to a vantage a little off the route and above it, looking at the person, so the route reads as a curve. */
  function fly(timeline: gsap.core.Timeline, target: Vec, at: number, seconds: number, side: number) {
    const ax = Math.min(1, spread);
    const to = { x: target.x - side * 380 * ax, y: target.y + 190, z: target.z - STAND };
    const dx = target.x - to.x;
    const dy = target.y - to.y;
    const dz = target.z - to.z;
    const yaw = Math.atan2(dx, dz);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    timeline.to(cam, { ...to, yaw, pitch, duration: D(seconds), ease: motion.inOut.gsap }, at);
  }

  function hero(timeline: gsap.core.Timeline, at: number, seconds: number, on: boolean) {
    const x = on && !portraitMode ? w * 0.19 : 0;
    const y = on && portraitMode ? -h * 0.13 : 0;
    timeline.to(shift, { x, y, duration: D(seconds), ease: motion.inOut.gsap }, at);
  }

  function reveal(who: "scout" | "helper", list: FacePerson[]) {
    enqueue(() => {
      const zone = who === "scout" ? [FIRST_Z, anchors.scout.z + 200] : [Math.max(anchors.scout.z + 420, cam.z + 650), anchors.helper.z + 500];
      const slots = prominent(zone[0], zone[1], Math.min(list.length, 5));
      if (!slots.length) return null;
      // Someone the agent names may already be sitting in the crowd. If we can see them, that same face
      // comes into focus; if not, they leave the crowd so nobody appears twice.
      list.forEach((person, i) => {
        const file = knownPhoto(person);
        const seated = file ? ambient.find((face) => face.file === file) : undefined;
        if (!seated) return;
        if (i < slots.length && seated.z >= zone[0] && seated.z <= zone[1] && readable(seated)) {
          seated.file = undefined;
          seated.base = undefined;
          slots[i] = seated;
        } else unseat(seated);
      });
      const target = anchors[who];
      const chosen = slots[0];
      slots.forEach((face, i) => {
        face.cand = true;
        faceFor(list[i], heroSprite, face);
      });
      const timeline = gsap.timeline();
      timeline.to(state, { scan: 0, duration: D(0.5), ease: "power2.out" }, 0);
      // 1. The candidates light up, best first.
      slots.forEach((face, i) => {
        timeline.to(face, { lit: 1, size: face.size * 1.25, duration: D(0.55), ease: motion.out.gsap }, D(0.15 + i * 0.17));
      });
      // 2. Everyone else falls away, then the near misses.
      const fall = faces.filter((face) => !face.cand && !face.tag && face.z >= zone[0] - 60 && face.z <= zone[1] + 120);
      fall.forEach((face) => {
        timeline.to(face, { dim: 1, drop: -(220 + Math.random() * 260), duration: D(0.8 + Math.random() * 0.5), ease: "power2.in" }, D(0.9 + Math.random() * 0.55));
      });
      slots.slice(1).forEach((face, i) => {
        timeline.to(face, { lit: 0.35, dim: 1, drop: -320, duration: D(0.9), ease: "power2.in" }, D(1.7 + i * 0.1));
      });
      // 3. The chosen one locks in, the camera flies into their network, the route draws.
      const lock = D(1.75);
      timeline.to(chosen, { x: target.x, y: target.y, z: target.z, size: 290, duration: D(2.3), ease: motion.inOut.gsap }, lock);
      timeline.add(() => { chosen.tag = who; actors[who] = chosen; }, lock);
      timeline.to(state, { ...(who === "scout" ? { routeA: 1 } : { routeB: 1 }), duration: D(2.1), ease: "power2.inOut" }, lock + D(0.1));
      fly(timeline, target, lock, 2.3, who === "scout" ? 1 : -1);
      hero(timeline, lock + D(1.1), 1.2, true);
      timeline.add(() => {
        pulses.push({ x: who, t0: clock, dur: 1.5, max: who === "helper" ? 2.4 : 1.5, strong: who === "helper" });
        if (who === "helper") state.flash = 1;
        options.onBeat({ kind: "locked", who });
      }, lock + D(2.2));
      if (who === "helper") timeline.to(state, { flash: 0, duration: D(1.4), ease: "power2.out" }, lock + D(2.3));
      // 4. Hold on them, then release.
      // The hold is reading time, not motion, so reduced motion keeps most of it.
      const release = lock + D(2.3) + (reduce ? 2.2 : 2.7);
      timeline.add(() => {
        options.onBeat({ kind: "released", who });
        if (who === "scout") { state.hop = 2; }
      }, release);
      if (who === "scout") {
        // Through the Scout and out the other side, into their network.
        hero(timeline, release, 1.4, false);
        timeline.to(cam, { x: anchors.helper.x * 0.25, y: 0, z: target.z + 380, yaw: 0, pitch: 0, duration: D(2), ease: "power2.inOut" }, release);
        timeline.to(state, { scan: 1, duration: D(0.8), ease: "power2.out" }, release + D(1.4));
      }
      timeline.to({}, { duration: D(0.05) }, release + (who === "scout" ? D(2.05) : D(0.05)));
      return timeline;
    });
  }

  function invite() {
    enqueue(() => {
      const timeline = gsap.timeline();
      timeline.add(() => { pulses.push({ x: "helper", t0: clock, dur: 1.1, max: 1.8, strong: false }); }, 0);
      hero(timeline, 0, 1.2, false);
      timeline.to(state, { form: 1, youIn: 1, duration: D(1.9), ease: motion.inOut.gsap }, 0);
      timeline.to(state, { bright: 0.42, duration: D(1.6), ease: "power2.out" }, 0.2);
      timeline.to(state, { waiting: 1, duration: D(0.6) }, D(1.4));
      return timeline;
    });
  }

  function accept() {
    enqueue(() => {
      const timeline = gsap.timeline();
      timeline.to(state, { waiting: 0, duration: D(0.4) }, 0);
      timeline.to(state, { accept: 1, duration: D(1.1), ease: motion.out.gsap }, 0);
      timeline.add(() => pulses.push({ x: "helper", t0: clock, dur: 1.4, max: 2.2, strong: true }), D(0.2));
      // The yes goes back down the route it came by: Helper, Scout, requester. With reduced motion it does not travel.
      timeline.add(() => options.onBeat({ kind: "yes" }), 0);
      timeline.to(state, { yes: 1, duration: D(yesRoute.travel), ease: motion.inOut.gsap }, 0);
      timeline.add(() => options.onBeat({ kind: "landed" }), D(yesRoute.travel));
      return timeline;
    });
  }

  function checkIn() {
    enqueue(() => {
      const timeline = gsap.timeline();
      timeline.to(state, { meet: 1, duration: D(1.5), ease: motion.inOut.gsap }, 0);
      return timeline;
    });
  }

  function split() {
    enqueue(() => {
      const timeline = gsap.timeline();
      timeline.to(state, { split: 1, duration: D(1.2), ease: "power2.out" }, 0);
      timeline.add(() => { pulses.push({ x: "scout", t0: clock, dur: 1.2, max: 1.7, strong: false }); pulses.push({ x: "helper", t0: clock + 0.15, dur: 1.2, max: 1.7, strong: false }); }, D(0.1));
      return timeline;
    });
  }

  function update(input: FieldInput) {
    last = input;
    if (!crowdAsked) {
      crowdAsked = true;
      void crowdSprites(input.requester, spriteSize).then((sprites) => { crowd = sprites; seat(); });
    }
    if (input.mode === "idle" && (applied.run || applied.scouts)) {
      reset();
      gsap.to(state, { bright: reduce ? 0.7 : 0.5, duration: D(0.8) });
      return;
    }
    if (input.mode === "running" && !applied.run) {
      if (applied.scouts) reset();
      applied.run = true;
      gsap.to(state, { bright: 1, scan: 1, duration: D(0.9), ease: "power2.out" });
      gsap.to(cam, { z: rest.z + 140, duration: D(1.6), ease: "power2.out" });
    }
    if (input.mode === "error" || input.mode === "complete") gsap.to(state, { scan: 0, duration: D(0.4) });
    if (input.scouts.length && !applied.scouts) { applied.scouts = true; reveal("scout", input.scouts); }
    if (input.helpers.length && !applied.helpers) { applied.helpers = true; reveal("helper", input.helpers); }
    if (input.invited && !applied.invited) { applied.invited = true; invite(); }
    if (input.accepted && !applied.accepted) { applied.accepted = true; accept(); }
    if (input.checkedIn && !applied.checkedIn) { applied.checkedIn = true; checkIn(); }
    if (input.split && !applied.split) { applied.split = true; split(); }
    youSprite(input.requester);
  }

  // ---- drawing ------------------------------------------------------------
  function ring(x: number, y: number, r: number, alpha: number, width: number) {
    g.strokeStyle = `rgba(${accent},${alpha})`;
    g.lineWidth = width;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
  }

  function bloom(x: number, y: number, r: number, alpha: number) {
    if (alpha <= 0.01) return;
    g.globalAlpha = Math.min(1, alpha);
    g.globalCompositeOperation = "lighter";
    g.drawImage(glow(), x - r, y - r, r * 2, r * 2);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
  }

  function route(path: Vec[], progress: number, alpha: number) {
    if (progress <= 0.002 || alpha <= 0.01) return;
    const last = (path.length - 1) * Math.min(1, progress);
    const whole = Math.floor(last);
    const points: [number, number][] = [];
    for (let i = 0; i <= whole + 1 && i < path.length; i++) {
      let p = path[i];
      if (i === whole + 1) {
        const q = path[i - 1];
        const t = last - whole;
        p = { x: lerp(q.x, p.x, t), y: lerp(q.y, p.y, t), z: lerp(q.z, p.z, t) };
      }
      project(p.x, p.y, p.z);
      if (out.depth > NEAR) points.push([out.sx, out.sy]);
      else if (points.length) break;
    }
    if (points.length < 2) return;
    g.lineCap = "round";
    g.lineJoin = "round";
    for (const [width, a] of [[compact ? 7 : 11, 0.07], [3.4, 0.2], [1.5, 0.95]] as const) {
      g.strokeStyle = `rgba(${accent},${a * alpha})`;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i++) g.lineTo(points[i][0], points[i][1]);
      g.stroke();
    }
    const head = points[points.length - 1];
    bloom(head[0], head[1], 26, alpha * 0.9);
  }

  const frame: FieldFrame = {
    portrait: false,
    form: 0, accept: 0, meet: 0, split: 0,
    actors: { you: { x: 0, y: 0, r: 0, a: 0 }, scout: { x: 0, y: 0, r: 0, a: 0 }, helper: { x: 0, y: 0, r: 0, a: 0 } },
    candidates: [],
  };

  function scanOrigin(): [number, number] {
    const scout = actors.scout;
    if (state.hop === 2 && scout && scout.depth > NEAR) return [scout.sx, scout.sy];
    return [w / 2 + shift.x, h * 1.04];
  }

  let tick = 0;
  function draw(dt: number) {
    clock += dt;
    pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 3);
    pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 3);
    const t = clock;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    // Idle breath, so the field is never dead.
    sway.x = reduce ? 0 : Math.sin(t * 0.22) * 34;
    sway.y = reduce ? 0 : Math.cos(t * 0.17) * 16;

    const wz = cam.z + 120 + ((t % 3.1) / 2.7) * 2900;
    const scanning = state.scan > 0.01;

    // Project every face.
    const live: Face[] = [];
    for (const face of faces) {
      const wx = face.x + (reduce || face.tag ? 0 : Math.sin(t * face.wob + face.phase) * 16);
      const wy = face.y + face.drop + (reduce ? 0 : Math.cos(t * face.wob * 0.8 + face.phase) * 12);
      project(wx, wy, face.z);
      face.depth = out.depth;
      face.sx = out.sx;
      face.sy = out.sy;
      face.sr = (face.size * out.k) / 2;
      if (face.depth > NEAR * 0.5) live.push(face);
      face.pulse = Math.max(0, face.pulse - dt * 2.4);
      if (scanning && !face.tag && !face.cand && Math.abs(face.z - wz) < 190) face.pulse = Math.max(face.pulse, (1 - Math.abs(face.z - wz) / 190) * state.scan);
    }
    live.sort((a, b) => b.depth - a.depth);

    // Scan wave: a ring sweeping down the tunnel.
    if (scanning && !reduce) {
      const k = focal() / Math.max(200, wz - cam.z);
      const phase = ((t % 3.1) / 2.7);
      const a = Math.sin(Math.min(1, phase) * Math.PI) * 0.22 * state.scan;
      const cx = w / 2 + shift.x;
      const cy = h / 2 + shift.y;
      for (const [scale, alphaScale] of [[1, 1], [0.78, 0.5]] as const) {
        g.save();
        g.translate(cx, cy);
        g.scale(1, 0.66);
        ring(0, 0, 1050 * scale * Math.min(spread, 1.4) * k, a * alphaScale, 1.2);
        g.restore();
      }
    }

    // Probes: the agent weighing individual faces.
    if (scanning && !reduce) {
      if (t > nextProbe && probes.length < (compact ? 2 : 4)) {
        const pool3 = live.filter((face) => !face.cand && !face.tag && face.depth > 700 && face.dim < 0.1 && face.sx > 0 && face.sx < w && face.sy > 0 && face.sy < h);
        if (pool3.length) probes.push({ to: pool3[Math.floor(Math.random() * pool3.length)], t0: t, dur: 0.55 + Math.random() * 0.3 });
        nextProbe = t + 0.16 + Math.random() * 0.22;
      }
    }

    // Faces, far to near.
    for (const face of live) {
      if (face.tag && state.form > 0.001) continue;
      const fog = 1 - smooth(FOG_NEAR, FOG_FAR, face.depth);
      const near = smooth(NEAR, NEAR * 3.2, face.depth);
      const tagged = face.tag ? (face.tag === "you" ? state.youIn : 1) : 1;
      let base = face.tag || face.cand ? 1 : (0.52 + face.pulse * 0.4) * state.bright;
      base *= 1 - face.dim * (face.cand || face.tag ? 0.94 : 0.9);
      let a = fog * near * face.alpha * base * tagged;
      if (state.form > 0 && !face.tag) a *= 1 - state.form * (face.cand ? 1 : 0.55);
      if (a < 0.01) continue;
      const r = face.sr * (1 - face.dim * 0.18);
      if (face.lit > 0.02) {
        bloom(face.sx, face.sy, r * 3, face.lit * a * 0.7);
      }
      g.globalAlpha = a;
      g.drawImage(face.sprite, face.sx - r, face.sy - r, r * 2, r * 2);
      g.globalAlpha = 1;
      if (face.lit > 0.02) {
        ring(face.sx, face.sy, r * 1.07, face.lit * a, Math.max(1.4, r * 0.03));
        ring(face.sx, face.sy, r * 1.22, face.lit * a * 0.3, 1);
      }
      else if (face.pulse > 0.05) ring(face.sx, face.sy, r * 1.06, face.pulse * a * 0.7, 1);
    }

    // Probe lines.
    const [ox, oy] = scanOrigin();
    for (let i = probes.length - 1; i >= 0; i--) {
      const probe = probes[i];
      const p = (t - probe.t0) / probe.dur;
      if (p >= 1 || probe.to.dim > 0.3) { probes.splice(i, 1); continue; }
      const grow = ease(Math.min(1, p * 1.6));
      const fade = Math.sin(Math.PI * Math.min(1, p));
      const tx = lerp(ox, probe.to.sx, grow);
      const ty = lerp(oy, probe.to.sy, grow);
      const mx = (ox + probe.to.sx) / 2;
      const my = Math.min(oy, probe.to.sy) - 80;
      g.strokeStyle = `rgba(${accent},${0.5 * fade * state.scan})`;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(ox, oy);
      g.quadraticCurveTo(mx, my, tx, ty);
      g.stroke();
      probe.to.pulse = Math.max(probe.to.pulse, grow * 0.9);
    }

    // 3D route.
    const fade3d = 1 - Math.min(1, state.form * 1.6);
    route(routeA, state.routeA, fade3d);
    route(routeB, state.routeB, fade3d);

    // Tagged actors, blended into the finish composition.
    const reveal = state.form;
    for (const key of ["you", "scout", "helper"] as Actor[]) {
      const face = actors[key];
      const target = formation(key);
      const slot = frame.actors[key];
      if (!face && key !== "you") { slot.a = 0; continue; }
      const eased = ease(reveal);
      let x: number;
      let y: number;
      let r: number;
      let a: number;
      if (key === "you") {
        const from = { x: target.x - (portraitMode ? w * 0.4 : w * 0.16), y: target.y + (portraitMode ? 0 : h * 0.18) };
        x = lerp(from.x, target.x, eased);
        y = lerp(from.y, target.y, eased);
        r = target.r * lerp(0.7, 1, eased);
        a = eased;
        youSprite(last?.requester);
      } else if (key === "scout") {
        const from = face && face.depth > NEAR ? { x: face.sx, y: face.sy, r: face.sr } : { x: target.x, y: target.y + h * 0.25, r: target.r };
        x = lerp(from.x, target.x, eased);
        y = lerp(from.y, target.y, eased);
        r = lerp(from.r, target.r, eased);
        // The Scout is behind the camera by now, so it rises into the composition instead of sliding.
        a = face && face.depth > NEAR ? 1 : eased;
        if (state.form > 0 && !(face && face.depth > NEAR)) { x = target.x; y = lerp(target.y + h * 0.12, target.y, eased); r = target.r; }
      } else {
        x = lerp(face!.sx, target.x, eased);
        y = lerp(face!.sy, target.y, eased);
        r = lerp(face!.sr, target.r, eased);
        a = 1;
      }
      slot.x = x; slot.y = y; slot.r = r; slot.a = a;
    }

    drawActors();
    drawFinish();
    drawPulses(t);

    if (state.flash > 0.01) {
      const hx = frame.actors.helper;
      bloom(hx.x || w / 2, hx.y || h / 2, Math.max(w, h) * 0.55, state.flash * 0.5);
    }

    frame.portrait = portraitMode;
    frame.form = state.form;
    frame.accept = state.accept;
    frame.meet = state.meet;
    frame.split = state.split;
    frame.candidates.length = 0;
    if (state.form < 0.2) {
      for (const face of live) {
        if (face.cand && !face.tag && face.lit > 0.4 && face.dim < 0.5) {
          frame.candidates.push({ id: face.id, name: face.name, x: face.sx, y: face.sy + face.sr * 1.18, r: face.sr, a: face.lit * (1 - face.dim * 2) * (1 - smooth(FOG_NEAR + 600, FOG_FAR, face.depth)) });
        }
      }
    }
    if ((tick++ & 1) === 0 || reduce) options.onFrame(frame);
  }

  // The "You" portrait exists only once the finish composition begins.
  let youFace: Face | undefined;
  function youSprite(person: FacePerson | undefined) {
    if (!person) return;
    if (!youFace) {
      youFace = { id: "you", sprite: silhouetteSprite(8, 1), ang: 0, rad: 0, x: 0, y: 0, z: 0, size: 0, phase: 0, wob: 0, alpha: 1, lit: 1, dim: 0, drop: 0, pulse: 0, cand: false, name: "", sx: 0, sy: 0, sr: 0, depth: 0 };
    }
    if (youFace.name !== person.name || youFace.id !== person.id) {
      faceFor(person, heroSprite, youFace);
      youFace.id = person.id;
    }
  }

  function drawActors() {
    for (const key of ["you", "scout", "helper"] as Actor[]) {
      const slot = frame.actors[key];
      // Faces still in 3D are drawn by the main pass; only the finish composition draws here.
      if (state.form <= 0.001 || slot.a <= 0.01) continue;
      const sprite = key === "you" ? youFace?.sprite : actors[key]?.sprite;
      if (!sprite) continue;
      bloom(slot.x, slot.y, slot.r * 2.7, slot.a * 0.55);
      g.globalAlpha = slot.a;
      g.drawImage(sprite, slot.x - slot.r, slot.y - slot.r, slot.r * 2, slot.r * 2);
      g.globalAlpha = 1;
      ring(slot.x, slot.y, slot.r * 1.07, slot.a * 0.95, Math.max(1.6, slot.r * 0.028) * (1 + 1.5 * passed(key)));
    }
  }

  /** How far the yes has passed a face, 0 to 1: the helper at the start, the Scout halfway, the requester at the end. */
  function passed(actor: Actor) {
    const at = state.yes;
    if (actor === "helper") return smooth(0, 0.04, at);
    if (actor === "scout") return smooth(yesRoute.scout - 0.06, yesRoute.scout + 0.06, at);
    return smooth(0.94, 1, at);
  }

  function drawFinish() {
    const f = state.form;
    if (f <= 0.02) return;
    const you = frame.actors.you;
    const scout = frame.actors.scout;
    const helper = frame.actors.helper;
    const a = ease(f);
    // The route between the three, drawn straight and level.
    g.lineCap = "round";
    const seg = (from: ActorFrame, to: ActorFrame, p: number, alpha: number) => {
      if (p <= 0.001) return;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const d = Math.hypot(dx, dy) || 1;
      const ux = dx / d;
      const uy = dy / d;
      const x1 = from.x + ux * from.r * 1.14;
      const y1 = from.y + uy * from.r * 1.14;
      const x2 = to.x - ux * to.r * 1.14;
      const y2 = to.y - uy * to.r * 1.14;
      const ex = lerp(x1, x2, p);
      const ey = lerp(y1, y2, p);
      for (const [width, aa] of [[compact ? 7 : 12, 0.08], [3.5, 0.22], [1.6, 0.95]] as const) {
        g.strokeStyle = `rgba(${accent},${aa * alpha})`;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(ex, ey);
        g.stroke();
      }
      return [x1, y1, x2, y2] as const;
    };
    const first = seg(you, scout, ease(Math.min(1, f * 1.4)), a);
    const second = seg(scout, helper, ease(Math.max(0, Math.min(1, (f - 0.25) * 1.4))), a);
    if (second && state.waiting > 0.01) {
      // The invite travelling to the Helper, over and over until a yes arrives.
      const p = (clock % 1.9) / 1.9;
      const x = lerp(second[0], second[2], ease(p));
      const y = lerp(second[1], second[3], ease(p));
      bloom(x, y, 34, state.waiting * Math.sin(p * Math.PI));
      g.fillStyle = `rgba(${accent},${state.waiting})`;
      g.beginPath();
      g.arc(x, y, 3.5, 0, Math.PI * 2);
      g.fill();
    }
    // Check-in: the Helper and the requester meet, over the top of the Scout.
    if (state.meet > 0.01) {
      const lift = portraitMode ? w * 0.2 : h * 0.3;
      const x1 = you.x;
      const x2 = helper.x;
      const y1 = you.y;
      const y2 = helper.y;
      // Over the top of the row on a wide screen; down the left side on a phone.
      const cx = portraitMode ? Math.min(you.x, helper.x) - you.r - lift * 0.75 : (x1 + x2) / 2;
      const cy = portraitMode ? (y1 + y2) / 2 : Math.min(y1, y2) - lift;
      const sx = portraitMode ? x1 - you.r * 0.98 : x1;
      const sy = portraitMode ? y1 : y1 - you.r * 1.1;
      const ex = portraitMode ? x2 - helper.r * 0.98 : x2;
      const ey = portraitMode ? y2 : y2 - helper.r * 1.1;
      const steps = 48;
      const upto = Math.floor(steps * state.meet);
      for (const [width, aa] of [[compact ? 6 : 10, 0.08], [3, 0.2], [1.5, 0.9]] as const) {
        g.strokeStyle = `rgba(${accent},${aa * a})`;
        g.lineWidth = width;
        g.beginPath();
        for (let i = 0; i <= upto; i++) {
          const u = i / steps;
          const px = (1 - u) * (1 - u) * sx + 2 * (1 - u) * u * cx + u * u * ex;
          const py = (1 - u) * (1 - u) * sy + 2 * (1 - u) * u * cy + u * u * ey;
          if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        g.stroke();
      }
    }
    // The yes going back: a bright head, and the stretch of route behind it, from the Helper through the Scout to the requester.
    if (first && second && state.yes > 0.001 && state.yes < 0.999 && !reduce) {
      const stops = [
        [second[2], second[3]],
        [second[0], second[1]],
        [first[2], first[3]],
        [first[0], first[1]],
      ] as const;
      const legs = [0, 1, 2].map((i) => Math.hypot(stops[i + 1][0] - stops[i][0], stops[i + 1][1] - stops[i][1]));
      const length = legs[0] + legs[1] + legs[2] || 1;
      let left = state.yes * length;
      let hx = stops[0][0];
      let hy = stops[0][1];
      g.strokeStyle = `rgb(${accent})`;
      g.lineWidth = compact ? 3 : 4;
      for (let i = 0; i < 3; i++) {
        const t = legs[i] > 0 ? Math.min(1, Math.max(0, left / legs[i])) : 0;
        hx = lerp(stops[i][0], stops[i + 1][0], t);
        hy = lerp(stops[i][1], stops[i + 1][1], t);
        // The stretch inside the Scout's face is not drawn; only the head crosses it.
        if (i !== 1 && t > 0) {
          g.beginPath();
          g.moveTo(stops[i][0], stops[i][1]);
          g.lineTo(hx, hy);
          g.stroke();
        }
        left -= legs[i];
        if (left <= 0) break;
      }
      g.fillStyle = `rgb(${accent})`;
      g.beginPath();
      g.arc(hx, hy, Math.max(5, you.r * 0.07), 0, Math.PI * 2);
      g.fill();
    }
    // The yes: a badge on the Helper.
    if (state.accept > 0.01) {
      const bx = helper.x + helper.r * 0.74;
      const by = helper.y - helper.r * 0.74;
      const br = Math.max(11, helper.r * 0.22) * ease(state.accept);
            g.fillStyle = `rgb(${accent})`;
      g.beginPath();
      g.arc(bx, by, br, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#161b11";
      g.lineWidth = Math.max(2, br * 0.18);
      g.lineCap = "round";
      g.lineJoin = "round";
      g.beginPath();
      g.moveTo(bx - br * 0.4, by + br * 0.02);
      g.lineTo(bx - br * 0.08, by + br * 0.34);
      g.lineTo(bx + br * 0.44, by - br * 0.26);
      g.stroke();
    }
  }

  function drawPulses(t: number) {
    for (let i = pulses.length - 1; i >= 0; i--) {
      const pulse = pulses[i];
      const p = (t - pulse.t0) / pulse.dur;
      if (p >= 1) { pulses.splice(i, 1); continue; }
      if (p < 0) continue;
      const slot = typeof pulse.x === "string" ? frame.actors[pulse.x] : null;
      const face = typeof pulse.x === "string" ? actors[pulse.x] : null;
      const x = slot ? (state.form > 0.001 ? slot.x : face?.sx ?? slot.x) : 0;
      const y = slot ? (state.form > 0.001 ? slot.y : face?.sy ?? slot.y) : 0;
      const r0 = slot ? (state.form > 0.001 ? slot.r : face?.sr ?? slot.r) : 40;
      const e = ease(p);
      ring(x, y, r0 * (1.1 + (pulse.max - 1.1) * e), (1 - p) * (pulse.strong ? 0.9 : 0.6), 1.5 + (1 - p) * (pulse.strong ? 3 : 1.5));
      if (pulse.strong) ring(x, y, r0 * (1.1 + (pulse.max - 1.1) * ease(Math.max(0, p - 0.12))), (1 - p) * 0.4, 1);
    }
  }

  // ---- loop ---------------------------------------------------------------
  let lastTime = performance.now();
  const loop = () => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    draw(dt);
  };
  gsap.ticker.add(loop);

  function onPointer(event: PointerEvent) {
    if (reduce || compact) return;
    pointer.tx = event.clientX / window.innerWidth - 0.5;
    pointer.ty = event.clientY / window.innerHeight - 0.5;
  }
  window.addEventListener("pointermove", onPointer, { passive: true });

  return {
    update,
    whenIdle(limit = 12000) {
      if (!running) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, limit);
        idleWaiters.push(() => { clearTimeout(timer); resolve(); });
      });
    },
    destroy() {
      gsap.ticker.remove(loop);
      observer.disconnect();
      window.removeEventListener("pointermove", onPointer);
      timelines.forEach((timeline) => timeline.kill());
      gsap.killTweensOf([cam, shift, state, ...faces]);
    },
  };
}
