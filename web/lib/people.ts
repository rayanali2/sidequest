/**
 * Faces. A person is a photo when a file in web/public/people/ carries their name or the scenario
 * names one, otherwise a monogram portrait drawn here. Both go through the same treatment (square crop, levelled exposure, a two-tone
 * grade from the palette, grain, a soft edge) so any mix of photos and monograms reads as one set.
 * Nobody's photo is fetched from anywhere else.
 */

export interface FacePerson {
  id: string;
  name: string;
  /** A file name in web/public/people/, for example "rythm.jpg". Anything else is ignored. */
  photo?: string;
}

const photoName = /^[\w.-]{1,80}\.(jpe?g|png|webp|avif)$/i;

/** Only a plain file name under /people/ is accepted, so a scenario cannot point the browser elsewhere. */
export function validPhoto(photo: unknown): photo is string {
  return typeof photo === "string" && photoName.test(photo);
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

export function hash(value: string) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A small seeded generator, so the same person is always the same portrait. */
export function seeded(seed: number) {
  let s = seed || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The two-tone grade every face shares: palette black, a warm grey-green, and the bone foreground. */
export const grade = {
  shadow: [11, 13, 10],
  mid: [124, 123, 110],
  light: [246, 247, 240],
  /** How much of a photo's own colour survives the grade: enough for warmth, never enough to clash. */
  colour: 0.13,
  grain: 0.075,
} as const;

/** Where the face is in a photo, as fractions of its width and height, and how tightly to crop. */
export interface Crop {
  x: number;
  y: number;
  zoom: number;
}

const defaultCrop: Crop = { x: 0.5, y: 0.4, zoom: 1 };

function circle(ctx: CanvasRenderingContext2D, size: number) {
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
}

// Six grounds, all low in chroma, so a row of monograms varies without leaving the family.
const grounds = [
  ["#565b4f", "#151812"],
  ["#5a564d", "#181612"],
  ["#4d5557", "#121617"],
  ["#55515a", "#161419"],
  ["#585b49", "#16180f"],
  ["#4e5750", "#111512"],
];

function backdrop(ctx: CanvasRenderingContext2D, size: number, rand: () => number) {
  const [light, dark] = grounds[Math.floor(rand() * grounds.length)];
  const gradient = ctx.createRadialGradient(size * 0.36, size * 0.24, size * 0.03, size * 0.5, size * 0.52, size * 0.8);
  gradient.addColorStop(0, light);
  gradient.addColorStop(1, dark);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
}

/** The finish every face ends with: a darkened edge, fine grain and one hairline just inside the rim. */
function finish(ctx: CanvasRenderingContext2D, size: number, edge: number, grainAlpha: number, line: number) {
  const shade = ctx.createRadialGradient(size / 2, size * 0.46, size * 0.26, size / 2, size / 2, size * 0.54);
  shade.addColorStop(0, "rgba(0,0,0,0)");
  shade.addColorStop(1, `rgba(0,0,0,${edge})`);
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);
  grain(ctx, size, grainAlpha);
  ctx.strokeStyle = `rgba(244,245,237,${line})`;
  ctx.lineWidth = Math.max(1, size / 240);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.468, 0, Math.PI * 2);
  ctx.stroke();
}

let grainTile: HTMLCanvasElement | null | undefined;

/** Fine film grain, tiled over every face so gradients and photos share one surface. */
function grain(ctx: CanvasRenderingContext2D, size: number, alpha: number) {
  if (grainTile === undefined) {
    const tile = document.createElement("canvas");
    tile.width = 128;
    tile.height = 128;
    const tctx = tile.getContext("2d");
    if (tctx) {
      const image = tctx.createImageData(128, 128);
      const noise = seeded(7);
      for (let i = 0; i < image.data.length; i += 4) {
        const v = noise() > 0.5 ? 255 : 0;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
        image.data[i + 3] = Math.floor(noise() * 255);
      }
      tctx.putImageData(image, 0, 0);
      grainTile = tile;
    } else grainTile = null;
  }
  if (!grainTile) return;
  const pattern = ctx.createPattern(grainTile, "repeat");
  if (!pattern) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = "overlay";
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
}

/**
 * A stranger: a head and shoulders painted very small and scaled up, so it falls out of focus.
 * The field is a crowd you cannot yet tell apart; the people the agent picks are the ones that come into focus.
 *
 * Every seed draws its own outline: a frontal, three-quarter, profile or turned-away head, rolled to one side,
 * on shoulders of two different widths that slope, framed off-centre, under one of ten kinds of hair.
 * `far` runs from 0 (near, full detail) to 1 (far): a far stranger keeps only a light mass and a dark mass.
 */
function softFigure(ctx: CanvasRenderingContext2D, size: number, rand: () => number, strength: number, far: number) {
  const n = far > 0.66 ? 18 : far > 0.33 ? 24 : 30;
  const tiny = document.createElement("canvas");
  tiny.width = n;
  tiny.height = n;
  const t = tiny.getContext("2d");
  if (!t) return;
  const masses = far > 0.66;
  const flat = far > 0.33;
  const pickPose = rand();
  // 0 facing us, 1 three-quarter, 2 profile, 3 turned away.
  const pose = pickPose < 0.24 ? 0 : pickPose < 0.6 ? 1 : pickPose < 0.76 ? 2 : 3;
  const turn = [0, 0.5, 1, 0][pose];
  const side = rand() > 0.5 ? 1 : -1;
  const roll = (rand() - 0.5) * 0.5;
  const scale = 0.82 + rand() * 0.4;
  const frameX = n * (0.5 + (rand() - 0.5) * 0.34);
  const headW = n * (0.155 + rand() * 0.05) * scale;
  const headH = n * (0.195 + rand() * 0.045) * scale;
  const headY = n * (0.4 + rand() * 0.07) + (scale - 1) * n * 0.12;
  const widthA = n * (0.24 + rand() * 0.14) * scale * (1 - turn * 0.34);
  const widthB = n * (0.24 + rand() * 0.14) * scale * (1 - turn * 0.34);
  const slope = (rand() - 0.5) * 0.5;
  const rise = n * (0.3 + rand() * 0.09);
  const warm = rand() > 0.5;
  const hair = Math.floor(rand() * 10);
  const hairTone = `rgba(12,14,11,${0.4 + rand() * 0.35})`;
  const neckShift = side * turn * headW * 0.2;

  // The shoulders: two ellipses of unequal width, the pair tilted, so no two stand alike.
  t.save();
  t.translate(frameX + neckShift * 0.5, n * 1.03);
  t.rotate(slope);
  const body = t.createLinearGradient(0, -rise, 0, rise * 0.4);
  body.addColorStop(0, warm ? "rgba(226,220,204,0.7)" : "rgba(208,220,222,0.7)");
  body.addColorStop(1, "rgba(190,198,184,0.12)");
  t.fillStyle = body;
  t.beginPath();
  t.ellipse(-widthA * 0.28, 0, widthA * 0.8, rise, 0, 0, Math.PI * 2);
  t.ellipse(widthB * 0.28, rise * (slope > 0 ? 0.08 : -0.08), widthB * 0.8, rise, 0, 0, Math.PI * 2);
  t.fill();
  t.restore();

  // The head, drawn facing right and mirrored for a face turned left.
  t.save();
  t.translate(frameX + neckShift, headY);
  t.rotate(roll);
  t.scale(side, 1);
  t.fillStyle = warm ? "rgba(226,220,204,0.62)" : "rgba(208,220,222,0.62)";
  if (!masses) t.fillRect(-headW * 0.34 - turn * headW * 0.16, headH * 0.55, headW * 0.68, n * 0.2);
  if (hair === 3 || hair === 9) {
    // Long hair or a bob falls behind the head; the bob stops at the jaw.
    t.fillStyle = hairTone;
    t.beginPath();
    t.ellipse(-headW * 0.16 * turn, headH * (hair === 3 ? 0.35 : 0.2), headW * 1.3, headH * (hair === 3 ? 1.55 : 1.15), 0, 0, Math.PI * 2);
    t.fill();
  }
  if (pose === 3) {
    // Turned away: the back of the head is all hair, and a hint of ear on one side.
    t.fillStyle = hair === 6 ? (warm ? "rgba(210,200,178,0.78)" : "rgba(190,204,206,0.78)") : hairTone;
    t.beginPath();
    t.ellipse(0, 0, headW * 1.02, headH * 1.02, 0, 0, Math.PI * 2);
    t.fill();
    if (!flat) {
      t.fillStyle = warm ? "rgba(236,228,208,0.5)" : "rgba(220,232,234,0.5)";
      t.beginPath();
      t.ellipse(headW * 0.96, headH * 0.12, headW * 0.16, headH * 0.26, 0, 0, Math.PI * 2);
      t.fill();
    }
  } else {
    if (flat) t.fillStyle = warm ? "rgba(236,228,208,0.88)" : "rgba(220,232,234,0.88)";
    else {
      const skin = t.createRadialGradient(headW * turn * 0.3 - headW * 0.3, -headH * 0.3, 0, 0, 0, headH * 1.2);
      skin.addColorStop(0, warm ? "rgba(250,244,230,0.96)" : "rgba(236,244,246,0.96)");
      skin.addColorStop(1, warm ? "rgba(196,186,166,0.8)" : "rgba(176,190,192,0.8)");
      t.fillStyle = skin;
    }
    t.beginPath();
    t.ellipse(0, 0, headW, headH, 0, 0, Math.PI * 2);
    t.fill();
    if (pose === 2 && !masses) {
      // A profile has a nose and a chin that break the oval.
      t.beginPath();
      t.ellipse(headW * 0.98, headH * 0.1, headW * 0.2, headH * 0.17, 0, 0, Math.PI * 2);
      t.ellipse(headW * 0.62, headH * 0.78, headW * 0.3, headH * 0.22, 0, 0, Math.PI * 2);
      t.fill();
    }
    if (turn > 0) {
      // The far side of a turned head is dark: hair behind the ear, a shaded cheek.
      t.fillStyle = hairTone;
      t.beginPath();
      t.ellipse(-headW * (turn === 1 ? 0.55 : 0.7), -headH * 0.14, headW * (turn === 1 ? 0.5 : 0.35), headH * 0.92, 0, 0, Math.PI * 2);
      t.fill();
    }
  }
  t.fillStyle = hairTone;
  const back = pose === 3 ? 0 : -turn * headW * 0.22;
  const bare = hair === 6 || (pose === 3 && hair !== 5);
  if (!bare && !masses) {
    if (hair === 0 || hair === 3 || hair === 9) {
      t.beginPath();
      t.ellipse(back, -headH * 0.34, headW * 1.1, headH * 0.8, 0, Math.PI, Math.PI * 2);
      t.fill();
    } else if (hair === 1) {
      // A bun above a swept-back crown.
      t.beginPath();
      t.ellipse(back, -headH * 0.3, headW * 1.05, headH * 0.72, 0, Math.PI, Math.PI * 2);
      t.fill();
      t.beginPath();
      t.arc(back - headW * 0.1, -headH * 1.12, headW * 0.42, 0, Math.PI * 2);
      t.fill();
    } else if (hair === 2) {
      // A cap: a low crown and a brim to the facing side.
      t.beginPath();
      t.ellipse(back, -headH * 0.38, headW * 1.08, headH * 0.74, 0, Math.PI, Math.PI * 2);
      t.fill();
      if (pose !== 3) t.fillRect(back, -headH * 0.42, headW * (1.2 + turn * 0.5), headH * 0.16);
    } else if (hair === 4) {
      // Curls: a cluster of small rounds round the crown.
      for (let i = 0; i < 7; i++) {
        const a = Math.PI + (i / 6) * Math.PI;
        t.beginPath();
        t.arc(back + Math.cos(a) * headW * 1.05, -headH * 0.1 + Math.sin(a) * headH * 1.0, headW * 0.42, 0, Math.PI * 2);
        t.fill();
      }
    } else if (hair === 5) {
      // Hood: a dark ring round the face, or a dark dome from behind.
      t.beginPath();
      t.ellipse(back * 0.5, 0, headW * 1.42, headH * 1.3, 0, 0, Math.PI * 2);
      if (pose !== 3) t.ellipse(back * 0.5 + headW * 0.1, headH * 0.1, headW * 0.92, headH * 0.98, 0, 0, Math.PI * 2, true);
      t.fill("evenodd");
    } else if (hair === 7) {
      // A side-swept fringe that drops over one brow.
      t.beginPath();
      t.ellipse(back, -headH * 0.36, headW * 1.08, headH * 0.78, 0, Math.PI, Math.PI * 2);
      t.ellipse(back + headW * 0.45, -headH * 0.2, headW * 0.7, headH * 0.42, 0.3, 0, Math.PI * 2);
      t.fill();
    } else if (hair === 8) {
      // A tall round of volume.
      t.beginPath();
      t.arc(back, -headH * 0.55, headW * 1.4, Math.PI * 0.95, Math.PI * 2.05);
      t.fill();
    }
  } else if (masses && !bare) {
    // Far away only a dark cap is left of any hair at all.
    t.beginPath();
    t.ellipse(back, -headH * 0.32, headW * 1.1, headH * (hair === 8 ? 1.0 : 0.76), 0, Math.PI, Math.PI * 2);
    t.fill();
  }
  t.restore();

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.globalAlpha = strength;
  // Two steps up give a smoother blur than one.
  const mid = document.createElement("canvas");
  mid.width = mid.height = n * 3;
  const m = mid.getContext("2d");
  if (m) {
    m.imageSmoothingQuality = "high";
    m.drawImage(tiny, 0, 0, n * 3, n * 3);
    ctx.drawImage(mid, 0, 0, size, size);
  }
  ctx.restore();
}

function keyLight(ctx: CanvasRenderingContext2D, size: number, rand: () => number) {
  const side = rand() > 0.5 ? 0.22 : 0.78;
  const light = ctx.createRadialGradient(size * side, size * 0.16, 0, size * side, size * 0.16, size * 0.82);
  light.addColorStop(0, "rgba(244,245,237,0.14)");
  light.addColorStop(1, "rgba(244,245,237,0)");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, size, size);
}

const serifFallback = `"Iowan Old Style", "Palatino Linotype", Georgia, serif`;
let serif: string | undefined;

/** The display serif, read from the page's own token so the canvas and the type agree. */
export function monogramFont() {
  if (serif === undefined) {
    const token = typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue("--font-display").trim();
    serif = token || serifFallback;
  }
  return serif;
}

/** A monogram portrait: the person's initials set in the display serif on a lit, grained ground. */
export function drawMonogram(ctx: CanvasRenderingContext2D, size: number, name: string) {
  const rand = seeded(hash(name));
  ctx.save();
  circle(ctx, size);
  backdrop(ctx, size, rand);
  keyLight(ctx, size, rand);
  const letters = initials(name);
  const fontSize = size * (letters.length > 1 ? 0.38 : 0.48);
  ctx.font = `400 ${fontSize}px ${monogramFont()}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  // Optical centre: capitals sit on the baseline with no descender, so the baseline goes a little below centre.
  const metrics = ctx.measureText(letters);
  const capHeight = metrics.actualBoundingBoxAscent || fontSize * 0.68;
  ctx.fillStyle = "rgba(246,247,240,0.94)";
  ctx.shadowColor = "rgba(0,0,0,0.4)";
  ctx.shadowBlur = size * 0.05;
  ctx.shadowOffsetY = size * 0.012;
  ctx.fillText(letters, size / 2, size / 2 + capHeight / 2);
  ctx.shadowColor = "transparent";
  finish(ctx, size, 0.46, grade.grain, 0.18);
  ctx.restore();
}

/** An unnamed person in the network: a soft, out-of-focus head and shoulders, no identity. */
export function drawSilhouette(ctx: CanvasRenderingContext2D, size: number, seed: number, far = 0) {
  const rand = seeded(seed);
  ctx.save();
  circle(ctx, size);
  backdrop(ctx, size, rand);
  softFigure(ctx, size, rand, 0.5 + rand() * 0.32, far);
  keyLight(ctx, size, rand);
  finish(ctx, size, 0.52, grade.grain + 0.03, 0.08);
  ctx.restore();
}

/**
 * A photo, treated. The crop is a square around the face; the exposure is levelled from the photo's
 * own histogram so a dim phone shot and a bright studio shot land at the same brightness; the tones
 * are mapped onto the palette with a little of the original colour left in.
 */
export function drawPhoto(
  ctx: CanvasRenderingContext2D,
  size: number,
  image: CanvasImageSource,
  width: number,
  height: number,
  crop: Crop = defaultCrop,
  /** Skip the edge, grain and hairline: the caller finishes the face itself. */
  bare = false,
) {
  const side = Math.min(width, height) / Math.max(1, crop.zoom);
  const sx = Math.min(width - side, Math.max(0, width * crop.x - side / 2));
  const sy = Math.min(height - side, Math.max(0, height * crop.y - side * 0.46));
  ctx.save();
  circle(ctx, size);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, sx, sy, side, side, 0, 0, size, size);
  ctx.restore();

  let pixels: ImageData | undefined;
  try { pixels = ctx.getImageData(0, 0, size, size); } catch { /* a tainted canvas keeps the plain crop */ }
  if (pixels) {
    const data = pixels.data;
    const histogram = new Uint32Array(256);
    let counted = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) continue;
      histogram[Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])]++;
      counted++;
    }
    // Black and white points at the 1.5th and 98.5th percentiles, then a gamma that puts the mean near the middle.
    let low = 0;
    let high = 255;
    let seen = 0;
    for (let v = 0; v < 256; v++) { seen += histogram[v]; if (seen >= counted * 0.015) { low = v; break; } }
    seen = 0;
    for (let v = 255; v >= 0; v--) { seen += histogram[v]; if (seen >= counted * 0.015) { high = v; break; } }
    const span = Math.max(40, high - low);
    let mean = 0;
    for (let v = 0; v < 256; v++) mean += histogram[v] * Math.min(1, Math.max(0, (v - low) / span));
    mean = counted ? mean / counted : 0.5;
    const gamma = Math.min(1.7, Math.max(0.6, Math.log(0.44) / Math.log(Math.min(0.95, Math.max(0.05, mean)))));
    const curve = new Float32Array(256);
    for (let v = 0; v < 256; v++) {
      const t = Math.pow(Math.min(1, Math.max(0, (v - low) / span)), gamma);
      // A gentle S, so faces keep their shape after the levels move.
      curve[v] = t * t * (3 - 2 * t) * 0.35 + t * 0.65;
    }
    const { shadow, mid, light, colour } = grade;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const r = curve[data[i]];
      const g = curve[data[i + 1]];
      const b = curve[data[i + 2]];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const upper = l > 0.5;
      const k = upper ? (l - 0.5) * 2 : l * 2;
      const from = upper ? mid : shadow;
      const to = upper ? light : mid;
      for (let c = 0; c < 3; c++) {
        const duo = from[c] + (to[c] - from[c]) * k;
        const own = (l + ((c === 0 ? r : c === 1 ? g : b) - l) * 0.6) * 255;
        data[i + c] = duo + (own - duo) * colour;
      }
    }
    ctx.putImageData(pixels, 0, 0);
  }
  if (bare) return;
  ctx.save();
  circle(ctx, size);
  finish(ctx, size, 0.4, grade.grain, 0.18);
  ctx.restore();
}

/**
 * A real person, out of focus: the treated photo painted very small and scaled up, then finished like the
 * strangers around them. In the crowd nobody is told apart; a face sharpens only when the agent names it.
 */
export function softPhotoSprite(size: number, image: HTMLImageElement, crop?: Crop) {
  const canvas = blank(size);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  // Where the canvas can blur, grade the photo at a readable size and blur it; elsewhere paint it tiny and scale up.
  const blurs = typeof (ctx as { filter?: unknown }).filter === "string";
  const n = blurs ? Math.min(size, 96) : 36;
  const graded = blank(n);
  const gradedCtx = graded.getContext("2d", { willReadFrequently: true });
  if (!gradedCtx) return canvas;
  drawPhoto(gradedCtx, n, image, image.naturalWidth, image.naturalHeight, crop, true);
  ctx.save();
  circle(ctx, size);
  ctx.fillStyle = "#151812";
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.globalAlpha = 0.78;
  if (blurs) {
    ctx.filter = `blur(${(size * 0.028).toFixed(1)}px)`;
    // Drawn a little past the rim, so the blur has no soft dark edge inside the circle.
    const bleed = size * 0.06;
    ctx.drawImage(graded, -bleed, -bleed, size + bleed * 2, size + bleed * 2);
    ctx.filter = "none";
  } else {
    const mid = blank(n * 2);
    const midCtx = mid.getContext("2d");
    if (midCtx) {
      midCtx.imageSmoothingQuality = "high";
      midCtx.drawImage(graded, 0, 0, n * 2, n * 2);
      ctx.drawImage(mid, 0, 0, size, size);
    } else ctx.drawImage(graded, 0, 0, size, size);
  }
  ctx.globalAlpha = 1;
  finish(ctx, size, 0.52, grade.grain + 0.03, 0.08);
  ctx.restore();
  return canvas;
}

function blank(size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

export function silhouetteSprite(size: number, seed: number, far = 0) {
  const canvas = blank(size);
  const ctx = canvas.getContext("2d");
  if (ctx) drawSilhouette(ctx, size, seed, far);
  return canvas;
}

const photos = new Map<string, Promise<HTMLImageElement | null>>();

function loadPhoto(url: string) {
  let pending = photos.get(url);
  if (!pending) {
    pending = new Promise((resolve) => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = url;
    });
    photos.set(url, pending);
  }
  return pending;
}

interface Roster {
  photos: string[];
  crops: Record<string, Crop>;
}

let roster: Promise<Roster> | undefined;
let rosterNow: Roster | undefined;

/** The photos in /people/ and their optional crop hints, asked for once (app/api/people). */
function loadRoster() {
  roster ??= fetch("/api/people", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : {}))
    .then((body: { photos?: unknown; crops?: unknown }) => {
      const photos = Array.isArray(body.photos) ? body.photos.filter(validPhoto) : [];
      const crops: Record<string, Crop> = {};
      if (body.crops && typeof body.crops === "object") {
        for (const [name, value] of Object.entries(body.crops as Record<string, unknown>)) {
          if (!photoName.test(name) || !value || typeof value !== "object") continue;
          const row = value as Record<string, unknown>;
          const num = (v: unknown, fallback: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
          crops[name] = { x: num(row.x, defaultCrop.x, 0, 1), y: num(row.y, defaultCrop.y, 0, 1), zoom: num(row.zoom, 1, 1, 4) };
        }
      }
      return { photos, crops };
    })
    .catch(() => ({ photos: [] as string[], crops: {} as Record<string, Crop> }))
    .then((loaded) => (rosterNow = loaded));
  return roster;
}

const slug = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * The photo for a person: the file the scenario names, else a file named after them
 * ("rythm-panchal.jpg", then "rythm.jpg"). So dropping a photo in the folder is enough.
 */
export function photoFor(person: FacePerson, photos: string[]) {
  if (validPhoto(person.photo) && photos.includes(person.photo)) return person.photo;
  const full = slug(person.name);
  const first = slug(person.name.trim().split(/\s+/)[0] ?? "");
  const stem = (file: string) => file.replace(/\.[^.]+$/, "").toLowerCase();
  return photos.find((file) => full && stem(file) === full) ?? photos.find((file) => first && stem(file) === first);
}

/** The same answer without waiting, once the folder has been read. Undefined before that, or with no photo. */
export function knownPhoto(person: FacePerson) {
  return rosterNow ? photoFor(person, rosterNow.photos) : undefined;
}

/**
 * The crowd's real faces: everyone photographed in /people/ except `skip` (the requester, who is not in
 * their own network), each as an out-of-focus sprite. Empty when the folder holds no photos.
 */
export async function crowdSprites(skip: FacePerson, size: number) {
  const { photos, crops } = await loadRoster();
  const own = photoFor(skip, photos);
  const sprites: { file: string; sprite: HTMLCanvasElement }[] = [];
  for (const file of photos) {
    if (file === own) continue;
    const image = await loadPhoto(`/people/${file}`);
    if (image) sprites.push({ file, sprite: softPhotoSprite(size, image, crops[file]) });
  }
  return sprites;
}

let fonts: Promise<unknown> | undefined;
let fontsReady = false;

/** The monogram is set in the display serif, so wait for it once and redraw. */
function loadFonts() {
  fonts ??= (typeof document !== "undefined" && document.fonts ? document.fonts.load(`400 64px ${monogramFont()}`, "RP") : Promise.resolve())
    .catch(() => undefined)
    .then(() => { fontsReady = true; });
  return fonts;
}

/**
 * A portrait sprite for one person. It is a monogram at once; `onUpdate` receives a replacement when
 * the display font arrives, and again when a named photo loads, so the screen can swap it in.
 */
export function portrait(person: FacePerson, size: number, onUpdate?: (sprite: HTMLCanvasElement) => void) {
  const canvas = blank(size);
  const ctx = canvas.getContext("2d");
  if (ctx) drawMonogram(ctx, size, person.name);
  let photographed = false;
  if (!fontsReady && onUpdate) {
    void loadFonts().then(() => {
      if (photographed) return;
      const next = blank(size);
      const nextCtx = next.getContext("2d");
      if (!nextCtx) return;
      drawMonogram(nextCtx, size, person.name);
      onUpdate(next);
    });
  }
  if (onUpdate) {
    void loadRoster().then(async ({ photos, crops }) => {
      const file = photoFor(person, photos);
      const image = file ? await loadPhoto(`/people/${file}`) : null;
      if (!file || !image) return;
      // Graded on a readable canvas, then copied to a plain one so the field draws it from the GPU.
      const work = blank(size);
      const workCtx = work.getContext("2d", { willReadFrequently: true });
      const next = blank(size);
      const nextCtx = next.getContext("2d");
      if (!workCtx || !nextCtx) return;
      photographed = true;
      drawPhoto(workCtx, size, image, image.naturalWidth, image.naturalHeight, crops[file]);
      nextCtx.drawImage(work, 0, 0);
      onUpdate(next);
    });
  }
  return canvas;
}

let glowSprite: HTMLCanvasElement | undefined;

/** A soft accent bloom, drawn once and reused for every lit face. */
export function glow() {
  if (!glowSprite) {
    const size = 192;
    glowSprite = blank(size);
    const ctx = glowSprite.getContext("2d");
    if (ctx) {
      const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      gradient.addColorStop(0, "rgba(213,250,158,0.55)");
      gradient.addColorStop(0.35, "rgba(213,250,158,0.16)");
      gradient.addColorStop(1, "rgba(213,250,158,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, size, size);
    }
  }
  return glowSprite;
}
