"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import { ArrowRight, Redo } from "@/components/icons";
import { PinStep } from "@/components/invite-card";
import { Route } from "@/components/route";
import { motion } from "@/lib/motion";
import { Portrait } from "@/components/portrait";
import { crowdSprites, drawMonogram, drawPhoto, drawSilhouette } from "@/lib/people";

/** A canvas drawn once by `paint`, at the pixel size its box needs. */
function Drawn({ paint, label }: { paint(ctx: CanvasRenderingContext2D, size: number): void; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const painter = useRef(paint);
  painter.current = paint;
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let live = true;
    const draw = () => {
      if (!live) return;
      const size = Math.round(element.clientWidth * Math.min(2, window.devicePixelRatio || 1));
      element.width = size;
      element.height = size;
      const ctx = element.getContext("2d", { willReadFrequently: true });
      if (ctx) painter.current(ctx, size);
    };
    draw();
    // The monogram is set in the display serif, which may land after the first paint.
    void document.fonts?.ready.then(draw);
    return () => { live = false; };
  }, []);
  return (
    <figure>
      <span className="face" style={{ "--face": "7.5rem" } as CSSProperties}><canvas ref={canvas} /></span>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

/**
 * A test card standing in for a photo: a flat mannequin on a loud two-colour ground, lit badly on
 * purpose. It is drawn here, in the browser. No person is pictured anywhere on this page.
 */
function testCard(size: number) {
  const card = document.createElement("canvas");
  card.width = size;
  card.height = size;
  const ctx = card.getContext("2d");
  if (!ctx) return card;
  const ground = ctx.createLinearGradient(0, 0, size, 0);
  ground.addColorStop(0, "#2a3f9c");
  ground.addColorStop(1, "#b0463a");
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#39508f";
  ctx.beginPath();
  ctx.ellipse(size / 2, size * 0.98, size * 0.4, size * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(size * 0.45, size * 0.5, size * 0.1, size * 0.2);
  ctx.fillStyle = "#d9a184";
  ctx.beginPath();
  ctx.ellipse(size / 2, size * 0.42, size * 0.12, size * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
  return card;
}

export function FaceSamples() {
  return (
    <div className="ds-row">
      <Drawn label="The crowd: out of focus" paint={(ctx, size) => drawSilhouette(ctx, size, 9173)} />
      <Drawn label="No photo: a monogram" paint={(ctx, size) => drawMonogram(ctx, size, "Rythm Panchal")} />
      <Drawn
        label="A photo as it arrives"
        paint={(ctx, size) => {
          ctx.save();
          ctx.beginPath();
          ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(testCard(size), 0, 0);
          ctx.restore();
        }}
      />
      <Drawn label="The same photo, treated" paint={(ctx, size) => drawPhoto(ctx, size, testCard(size), size, size)} />
    </div>
  );
}

/** The first photographed person in /people/ as the crowd carries them. Nothing is shown when the folder is empty. */
function InTheCrowd() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [found, setFound] = useState(false);
  useEffect(() => {
    let live = true;
    void crowdSprites({ id: "", name: "" }, 240).then(([first]) => {
      const element = canvas.current;
      const ctx = element?.getContext("2d");
      if (!live || !first || !element || !ctx) return;
      element.width = 240;
      element.height = 240;
      ctx.drawImage(first.sprite, 0, 0);
      setFound(true);
    });
    return () => { live = false; };
  }, []);
  return (
    <figure hidden={!found}>
      <span className="face" style={{ "--face": "7.5rem" } as CSSProperties}><canvas ref={canvas} /></span>
      <figcaption>Known, not yet named</figcaption>
    </figure>
  );
}

/** The demo's own cast through the same treatment: photos when /people/ holds them, monograms when it does not. */
export function CastSamples() {
  return (
    <div className="ds-row">
      {["Rayan", "Rythm Panchal", "Runbo Li"].map((name) => (
        <figure key={name}>
          <Portrait name={name} size="7.5rem" />
          <figcaption>{name}</figcaption>
        </figure>
      ))}
      <InTheCrowd />
    </div>
  );
}

export function MotionSamples() {
  const [run, setRun] = useState(0);
  const rows = [motion.out, motion.inOut].flatMap((curve) =>
    motion.durations.slice(curve === motion.out ? 1 : 2).map((duration) => ({ curve, duration })),
  );
  return (
    <>
      <ul className="ds-motion" data-run={run > 0} key={run}>
        {rows.map(({ curve, duration }) => (
          <li key={curve.token + duration.token}>
            <span>
              {duration.use}
              <br />
              <span className="ds-code">{curve.token} · {duration.token} · {duration.ms}ms</span>
            </span>
            <span className="ds-track"><span className="ds-dot" style={{ "--d": `${duration.ms}ms`, "--e": curve.css } as CSSProperties} /></span>
          </li>
        ))}
      </ul>
      <div><button className="button quiet-button" type="button" onClick={() => setRun((n) => n + 1)}>Play <Redo /></button></div>
    </>
  );
}

/** The route, advanced by hand: each press reaches the next person, the way an event would. */
export function RouteSample() {
  const [reached, setReached] = useState(1);
  return (
    <div className="ds-stack">
      <Route
        label="Sample route"
        stops={[
          { name: "Rayan", reached: true },
          { name: reached > 1 ? "Rythm Panchal" : "", label: reached > 1 ? "Rythm" : "Scout", reached: reached > 1 },
          { name: "", label: "You", self: true, reached: reached > 2 },
        ]}
      />
      <button className="button" type="button" onClick={() => setReached((n) => (n >= 3 ? 1 : n + 1))}>
        {reached === 1 ? "Find the Scout" : reached === 2 ? "Say yes" : "Start over"} <ArrowRight />
      </button>
    </div>
  );
}

export function PinSample() {
  const [pin, setPin] = useState("");
  const [state, setState] = useState<"idle" | "wrong" | "done">("idle");
  return (
    <div className="ds-stack">
      <PinStep
        pin={pin}
        state={state}
        from="Rayan"
        onChange={(value) => { setPin(value); setState("idle"); }}
        onSubmit={() => setState(pin === "123456" ? "done" : "wrong")}
      />
      <p className="ds-code">Sample only: 123456 checks in, anything else is wrong.</p>
    </div>
  );
}
