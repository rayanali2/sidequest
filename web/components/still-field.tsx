"use client";

import { useEffect, useRef } from "react";
import { crowdSprites, seeded, silhouetteSprite } from "@/lib/people";

/**
 * The link pages sit in the field, not on a glow: one still frame of the same crowd the wall shows, out of focus
 * and dimmed, behind the page. The strangers keep the wall's seeds and seats and the real faces sit among them, so
 * the phone in someone's hand is visibly the same place as the screen on the wall. One draw, no animation.
 */

// The same numbers as lib/field.ts, for the idle frame.
const FIRST_Z = 260;
const SPAN = 4700;
const CAMERA_Z = -900;
const FOG_NEAR = 1500;
const FOG_FAR = 4300;
const NEAR = 120;
const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Seat {
  ang: number;
  rad: number;
  z: number;
  size: number;
  sprite: HTMLCanvasElement;
}

export function StillField() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const compact = window.innerWidth < 768 || window.matchMedia("(pointer: coarse)").matches;
    const count = compact ? 64 : 150;
    const spriteSize = compact ? 72 : 104;
    const tiers = 3;
    const perTier = compact ? 6 : 10;
    const pool = Array.from({ length: tiers * perTier }, (_, i) => silhouetteSprite(spriteSize, 9173 + i * 131, Math.floor(i / perTier) / (tiers - 1)));
    // Laid out in the order the wall lays them out, so each seat holds the same stranger.
    const rand = seeded(20251);
    const seats: Seat[] = [];
    for (let i = 0; i < count; i++) {
      const t = (i + rand()) / count;
      rand();
      const ang = i * 2.399963 + rand() * 0.7;
      const rad = 440 + Math.pow(rand(), 0.75) * 900;
      const size = 150 + rand() * 120;
      seats.push({ ang, rad, z: FIRST_Z + t * SPAN, size, sprite: pool[Math.min(tiers - 1, Math.floor(t * tiers)) * perTier + (i % perTier)] });
    }
    let live = true;
    let frame = 0;

    function paint() {
      if (!live || !element || !ctx) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      element.width = Math.round(w * dpr);
      element.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const aspect = w / Math.max(1, h);
      const portrait = aspect < 0.9;
      const spread = Math.min(1.75, Math.max(0.62, aspect));
      const focal = portrait ? Math.max(w * 1.2, h * 0.62) : h * 1.02;
      const seen = seats
        .map((seat) => {
          const depth = seat.z - CAMERA_Z;
          const k = focal / depth;
          return { seat, depth, x: w / 2 + Math.cos(seat.ang) * seat.rad * spread * k, y: h / 2 - (Math.sin(seat.ang) * seat.rad * 0.66) * k, r: (seat.size * k) / 2 };
        })
        .sort((a, b) => b.depth - a.depth);
      for (const face of seen) {
        const alpha = (1 - smooth(FOG_NEAR, FOG_FAR, face.depth)) * smooth(NEAR, NEAR * 3.2, face.depth) * 0.55 * 0.9;
        if (alpha < 0.01) continue;
        ctx.globalAlpha = alpha;
        ctx.drawImage(face.seat.sprite, face.x - face.r, face.y - face.r, face.r * 2, face.r * 2);
      }
      ctx.globalAlpha = 1;
    }

    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    }
    paint();
    window.addEventListener("resize", schedule);
    // The photographed people sit among the strangers once their files have loaded.
    void crowdSprites({ id: "", name: "" }, spriteSize).then((faces) => {
      if (!live) return;
      faces.forEach((entry, index) => {
        const seat = seats[(index * 7 + 3) % seats.length];
        seat.sprite = entry.sprite;
      });
      if (faces.length) schedule();
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  return (
    <div className="still-field" aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  );
}
