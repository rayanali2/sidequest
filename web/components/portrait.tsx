"use client";

import { type CSSProperties, useEffect, useRef } from "react";
import { portrait } from "@/lib/people";

/**
 * One face, drawn by the same code as the field: a treated photo when `photo` names a file in
 * /people/, otherwise the monogram. `lit` puts the accent ring on it.
 */
export function Portrait({ name, photo, lit = false, size, className }: {
  name: string;
  photo?: string;
  lit?: boolean;
  /** Any CSS length. Defaults to the `--face` custom property of the context. */
  size?: string;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let live = true;
    const pixels = Math.min(384, Math.max(96, Math.round(element.clientWidth * Math.min(2, window.devicePixelRatio || 1))));
    element.width = pixels;
    element.height = pixels;
    const paint = (sprite: HTMLCanvasElement) => {
      if (!live) return;
      const ctx = element.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, pixels, pixels);
      ctx.drawImage(sprite, 0, 0, pixels, pixels);
    };
    paint(portrait({ id: name, name, photo }, pixels, paint));
    return () => { live = false; };
  }, [name, photo]);

  return (
    <span className={["face", className].filter(Boolean).join(" ")} data-lit={lit} style={size ? ({ "--face": size } as CSSProperties) : undefined} aria-hidden="true">
      <canvas ref={canvas} />
    </span>
  );
}
