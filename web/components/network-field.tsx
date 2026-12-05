"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { type Actor, type Beat, createField, type FieldFrame, type FieldHandle, type FieldInput } from "@/lib/field";
import { money } from "@/lib/quest";

export interface NetworkFieldApi {
  whenIdle(limit?: number): Promise<void>;
  /** Which side of the screen this person's face is on, from -0.8 (far left) to 0.8 (far right). Centre until they appear. */
  pan(who: Actor): number;
}

interface Props {
  input: FieldInput;
  names: Record<Actor, string>;
  /** What each of them earns, in cents, once the split lands. */
  pay: { scout: number; helper: number } | null;
  onBeat(beat: Beat): void;
}

const TAGS = 5;

/** The canvas, and the few labels that ride on it. Labels are moved straight in the DOM each frame. */
export const NetworkField = forwardRef<NetworkFieldApi, Props>(function NetworkField({ input, names, pay, onBeat }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const field = useRef<FieldHandle | null>(null);
  const actors = useRef<Record<Actor, HTMLDivElement | null>>({ you: null, scout: null, helper: null });
  const sides = useRef<Record<Actor, number>>({ you: 0, scout: 0, helper: 0 });
  const amounts = useRef<Record<"scout" | "helper", HTMLSpanElement | null>>({ scout: null, helper: null });
  const tags = useRef<(HTMLSpanElement | null)[]>([]);
  const latest = useRef({ input, pay, onBeat });
  latest.current = { input, pay, onBeat };

  useImperativeHandle(ref, () => ({ whenIdle: (limit) => field.current?.whenIdle(limit) ?? Promise.resolve(), pan: (who) => sides.current[who] }), []);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const handle = createField(element, {
      onBeat: (beat) => latest.current.onBeat(beat),
      onFrame(frame: FieldFrame) {
        const show = frame.form > 0.55;
        for (const key of ["you", "scout", "helper"] as Actor[]) {
          const node = actors.current[key];
          if (!node) continue;
          const slot = frame.actors[key];
          if (slot.a > 0.02 && element.clientWidth > 0) sides.current[key] = Math.max(-0.8, Math.min(0.8, (slot.x / element.clientWidth - 0.5) * 1.6));
          const opacity = show ? Math.min(1, (frame.form - 0.55) / 0.35) * Math.min(1, slot.a) : 0;
          node.style.opacity = opacity.toFixed(3);
          if (frame.portrait) {
            node.style.transform = `translate3d(${Math.round(slot.x + slot.r * 1.22)}px, ${Math.round(slot.y)}px, 0) translate(0, -50%)`;
          } else {
            node.style.transform = `translate3d(${Math.round(slot.x)}px, ${Math.round(slot.y + slot.r * 1.22)}px, 0) translate(-50%, 0)`;
          }
        }
        const split = frame.split;
        const paid = latest.current.pay;
        for (const key of ["scout", "helper"] as const) {
          const node = amounts.current[key];
          if (!node) continue;
          node.style.opacity = split.toFixed(3);
          if (paid && split > 0 && split < 1.001) node.textContent = money(Math.round(paid[key] * (1 - Math.pow(1 - split, 3))));
        }
        for (let i = 0; i < TAGS; i++) {
          const node = tags.current[i];
          if (!node) continue;
          const tag = frame.candidates[i];
          if (!tag || tag.a < 0.02) { node.style.opacity = "0"; continue; }
          node.textContent = tag.name;
          node.style.opacity = Math.min(1, tag.a).toFixed(3);
          node.style.transform = `translate3d(${Math.round(tag.x)}px, ${Math.round(tag.y)}px, 0) translate(-50%, 0)`;
        }
      },
    });
    field.current = handle;
    return () => {
      handle.destroy();
      field.current = null;
    };
  }, []);

  useEffect(() => {
    field.current?.update(input);
  }, [input]);

  return (
    <div className="field" aria-hidden="true">
      <canvas ref={canvas} className="field-canvas" />
      <div className="field-labels">
        {(["you", "scout", "helper"] as Actor[]).map((key) => (
          <div key={key} className="actor" data-actor={key} ref={(node) => { actors.current[key] = node; }}>
            <span className="actor-name">{names[key]}</span>
            {key !== "you" && <span className="actor-amount" ref={(node) => { amounts.current[key] = node; }} />}
          </div>
        ))}
        {Array.from({ length: TAGS }, (_, i) => (
          <span key={i} className="cand-tag" ref={(node) => { tags.current[i] = node; }} />
        ))}
      </div>
    </div>
  );
});
