/**
 * Faces for the run screen. A person is a photo when the scenario names one in web/public/people/,
 * otherwise a refined monochrome monogram portrait drawn here. Nobody's photo is fetched from anywhere else.
 */

export interface FacePerson {
  id: string;
  name: string;
  /** A file name in web/public/people/, for example "rythm.jpg". Anything else is ignored. */
  photo?: string;
}

const photoName = /^[\w.-]{1,80}\.(jpe?g|png|webp|avif)$/i;

/** Only a plain file name under /people/ is accepted, so a scenario cannot point the browser elsewhere. */
export function photoUrl(photo: string | undefined) {
  return photo && photoName.test(photo) ? `/people/${photo}` : undefined;
}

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

// Cool and warm greys, all low in chroma. A monochrome set reads as one family on the dark field.
const tones = [
  ["#4b4f47", "#1b1d19"],
  ["#4d4a44", "#1d1b18"],
  ["#434a4c", "#171b1c"],
  ["#4a4650", "#1b191e"],
  ["#4c4e41", "#1c1d16"],
  ["#454b46", "#161a17"],
];

function circle(ctx: CanvasRenderingContext2D, size: number) {
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
}

function backdrop(ctx: CanvasRenderingContext2D, size: number, rand: () => number) {
  const [light, dark] = tones[Math.floor(rand() * tones.length)];
  const gradient = ctx.createRadialGradient(size * 0.34, size * 0.26, size * 0.04, size * 0.5, size * 0.5, size * 0.78);
  gradient.addColorStop(0, light);
  gradient.addColorStop(1, dark);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
}

function hairline(ctx: CanvasRenderingContext2D, size: number, alpha: number) {
  ctx.save();
  ctx.strokeStyle = `rgba(244,245,237,${alpha})`;
  ctx.lineWidth = Math.max(1, size / 220);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.455, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

let grainPattern: CanvasPattern | null | undefined;

/** Fine film grain, tiled over every portrait so the flat gradients read as photographed. */
function grain(ctx: CanvasRenderingContext2D, size: number, alpha: number) {
  if (grainPattern === undefined) {
    const tile = document.createElement("canvas");
    tile.width = 96;
    tile.height = 96;
    const tctx = tile.getContext("2d");
    if (tctx) {
      const image = tctx.createImageData(96, 96);
      const noise = seeded(7);
      for (let i = 0; i < image.data.length; i += 4) {
        const v = noise() > 0.5 ? 255 : 0;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
        image.data[i + 3] = Math.floor(noise() * 255);
      }
      tctx.putImageData(image, 0, 0);
      grainPattern = ctx.createPattern(tile, "repeat");
    } else grainPattern = null;
  }
  if (!grainPattern) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = grainPattern;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
}

/**
 * A head-and-shoulders figure painted small and scaled up, so it falls softly out of focus.
 * The field is a crowd you cannot yet tell apart; the people the agent picks are the ones that come into focus.
 */
function softFigure(ctx: CanvasRenderingContext2D, size: number, rand: () => number, strength: number) {
  const n = 44;
  const tiny = document.createElement("canvas");
  tiny.width = n;
  tiny.height = n;
  const t = tiny.getContext("2d");
  if (!t) return;
  const headW = n * (0.15 + rand() * 0.05);
  const headH = n * (0.18 + rand() * 0.05);
  const headY = n * (0.4 + rand() * 0.05);
  const shoulder = n * (0.34 + rand() * 0.1);
  const lean = (rand() - 0.5) * n * 0.1;
  const warm = rand() > 0.5;
  const body = t.createLinearGradient(0, n * 0.55, 0, n);
  body.addColorStop(0, warm ? "rgba(236,226,208,0.78)" : "rgba(214,226,232,0.78)");
  body.addColorStop(1, "rgba(200,206,196,0.18)");
  t.fillStyle = body;
  t.beginPath();
  t.ellipse(n / 2 + lean * 0.4, n * 1.05, shoulder, n * 0.34, 0, 0, Math.PI * 2);
  t.fill();
  t.fillRect(n / 2 - headW * 0.36 + lean * 0.6, headY + headH * 0.6, headW * 0.72, n * 0.2);
  t.fillStyle = warm ? "rgba(246,238,224,0.95)" : "rgba(232,240,244,0.95)";
  t.beginPath();
  t.ellipse(n / 2 + lean, headY, headW, headH, 0, 0, Math.PI * 2);
  t.fill();
  if (rand() > 0.4) {
    t.fillStyle = "rgba(14,15,13,0.55)";
    t.beginPath();
    t.ellipse(n / 2 + lean, headY - headH * 0.38, headW * 1.08, headH * 0.78, 0, Math.PI, Math.PI * 2);
    t.fill();
  }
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

function lighting(ctx: CanvasRenderingContext2D, size: number, rand: () => number) {
  const side = rand() > 0.5 ? 0.2 : 0.8;
  const light = ctx.createRadialGradient(size * side, size * 0.18, 0, size * side, size * 0.18, size * 0.8);
  light.addColorStop(0, "rgba(244,245,237,0.13)");
  light.addColorStop(1, "rgba(244,245,237,0)");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, size, size);
  const shade = ctx.createRadialGradient(size / 2, size / 2, size * 0.3, size / 2, size / 2, size * 0.56);
  shade.addColorStop(0, "rgba(0,0,0,0)");
  shade.addColorStop(1, "rgba(0,0,0,0.5)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);
}

/** A monogram portrait: a soft figure under studio light, and the person's initials in a serif. */
export function drawMonogram(ctx: CanvasRenderingContext2D, size: number, name: string) {
  const rand = seeded(hash(name));
  ctx.save();
  circle(ctx, size);
  backdrop(ctx, size, rand);
  softFigure(ctx, size, rand, 0.3);
  lighting(ctx, size, rand);
  const letters = initials(name);
  ctx.fillStyle = "rgba(244,245,237,0.94)";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const fontSize = size * (letters.length > 1 ? 0.36 : 0.46);
  ctx.font = `400 ${fontSize}px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif`;
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = size * 0.04;
  ctx.fillText(letters, size / 2, size * 0.5 + fontSize * 0.33);
  ctx.shadowBlur = 0;
  grain(ctx, size, 0.07);
  hairline(ctx, size, 0.16);
  ctx.restore();
}

/** An unnamed person in the network: a soft, out-of-focus head and shoulders, no identity. */
export function drawSilhouette(ctx: CanvasRenderingContext2D, size: number, seed: number) {
  const rand = seeded(seed);
  ctx.save();
  circle(ctx, size);
  backdrop(ctx, size, rand);
  softFigure(ctx, size, rand, 0.62 + rand() * 0.3);
  lighting(ctx, size, rand);
  grain(ctx, size, 0.1);
  hairline(ctx, size, 0.09);
  ctx.restore();
}

export function drawPhoto(ctx: CanvasRenderingContext2D, size: number, image: HTMLImageElement) {
  ctx.save();
  circle(ctx, size);
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  const sx = (image.naturalWidth - side) / 2;
  // Favour the upper part of a portrait, where the face is.
  const sy = (image.naturalHeight - side) * 0.3;
  ctx.drawImage(image, sx, sy, side, side, 0, 0, size, size);
  const edge = ctx.createRadialGradient(size / 2, size / 2, size * 0.36, size / 2, size / 2, size * 0.52);
  edge.addColorStop(0, "rgba(0,0,0,0)");
  edge.addColorStop(1, "rgba(0,0,0,0.34)");
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, size, size);
  hairline(ctx, size, 0.16);
  ctx.restore();
}

function blank(size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

export function silhouetteSprite(size: number, seed: number) {
  const canvas = blank(size);
  const ctx = canvas.getContext("2d");
  if (ctx) drawSilhouette(ctx, size, seed);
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

/**
 * A portrait sprite for one person. It is a monogram at once; when a photo is named and loads,
 * `onPhoto` receives the replacement so the screen can swap it in.
 */
export function portrait(person: FacePerson, size: number, onPhoto?: (sprite: HTMLCanvasElement) => void) {
  const canvas = blank(size);
  const ctx = canvas.getContext("2d");
  if (ctx) drawMonogram(ctx, size, person.name);
  const url = photoUrl(person.photo);
  if (url && onPhoto) {
    void loadPhoto(url).then((image) => {
      if (!image) return;
      const next = blank(size);
      const nextCtx = next.getContext("2d");
      if (!nextCtx) return;
      drawPhoto(nextCtx, size, image);
      onPhoto(next);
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
