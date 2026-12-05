import { CastSamples, FaceSamples, MotionSamples, PinSample, RouteSample } from "@/components/design-samples";
import { ArrowRight, Check } from "@/components/icons";
import { Masthead } from "@/components/masthead";
import { StandIn } from "@/components/stand-in";
import { grade } from "@/lib/people";

export const metadata = { title: "OneAway · Design system" };

const colours = [
  { token: "--background", hex: "#0a0b09", use: "The field" },
  { token: "--surface", hex: "#131511", use: "Inputs, rows" },
  { token: "--surface-raised", hex: "#1b1e18", use: "Hover, selected" },
  { token: "--rule", hex: "#2b2f28", use: "Hairlines" },
  { token: "--control-edge", hex: "#5d6256", use: "Control borders" },
  { token: "--quiet-foreground", hex: "#8b8f81", use: "Facts said quietly" },
  { token: "--muted-foreground", hex: "#b3b7a9", use: "Supporting lines" },
  { token: "--foreground", hex: "#f4f5ed", use: "Type, names" },
  { token: "--accent", hex: "#d5fa9e", use: "The signal: found, yes, paid" },
  { token: "--warn", hex: "#ffb4a1", use: "Something to fix" },
];

const display = [
  { token: "--text-3xl", sample: "Rythm Panchal" },
  { token: "--text-2xl", sample: "Runbo said yes." },
  { token: "--text-xl", sample: "“I know Runbo Li, and I can make this intro.”", italic: true },
];
const sans = [
  { token: "--text-lg", sample: "Rayan’s friend, and works with Runbo Li." },
  { token: "--text-base", sample: "Rythm Panchal vouched for Rayan." },
  { token: "--text-sm", sample: "Looking through your network" },
  { token: "--text-xs", sample: "Simulated demo" },
];
const space = ["--space-1", "--space-2", "--space-3", "--space-4", "--space-5", "--space-6", "--space-7", "--space-8"];
const rgb = (c: readonly number[]) => `rgb(${c.join(" ")})`;

export default function DesignPage() {
  return (
    <>
      <Masthead><span className="mode">Design system</span></Masthead>
      <main className="ds">
        <header className="ds-intro">
          <h1 className="display">A field of faces, and one line of type.</h1>
          <p>
            The serif speaks for people and for the moments that matter. The sans does the work.
            One colour is kept for one meaning: the agent found someone, they said yes, they got paid.
            Everything on every screen comes from this page.
          </p>
        </header>

        <section className="ds-section" aria-labelledby="ds-colour">
          <h2 id="ds-colour">Colour</h2>
          <div className="ds-body">
            <ul className="ds-swatches">
              {colours.map((colour) => (
                <li key={colour.token}>
                  <div className="ds-chip" style={{ background: `var(${colour.token})` }} />
                  <span>{colour.use}</span>
                  <span className="ds-code">{colour.token} {colour.hex}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="ds-section" aria-labelledby="ds-type">
          <h2 id="ds-type">Type</h2>
          <div className="ds-body">
            <ul className="ds-type">
              {display.map((row) => (
                <li key={row.token}>
                  <p style={{ fontFamily: "var(--font-display)", fontSize: `var(${row.token})`, fontStyle: row.italic ? "italic" : "normal", letterSpacing: "var(--tracking-display)" }}>{row.sample}</p>
                  <span className="ds-code">Newsreader 400{row.italic ? " italic" : ""} · {row.token}</span>
                </li>
              ))}
              {sans.map((row) => (
                <li key={row.token}>
                  <p style={{ fontSize: `var(${row.token})`, lineHeight: 1.35 }}>{row.sample}</p>
                  <span className="ds-code">Instrument Sans 400 to 600 · {row.token}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="ds-section" aria-labelledby="ds-space">
          <h2 id="ds-space">Space and shape</h2>
          <div className="ds-body">
            <ul className="ds-scale">
              {space.map((token) => (
                <li key={token}>
                  <span className="ds-code">{token}</span>
                  <span className="ds-bar" style={{ width: `var(${token})` }} />
                </li>
              ))}
            </ul>
            <div className="ds-row">
              <figure><div className="ds-radius" style={{ borderRadius: "var(--radius-sm)" }} /><figcaption className="ds-code">--radius-sm</figcaption></figure>
              <figure><div className="ds-radius" style={{ borderRadius: "var(--radius-md)" }} /><figcaption className="ds-code">--radius-md</figcaption></figure>
              <figure><div className="ds-radius" style={{ borderRadius: "var(--radius-pill)" }} /><figcaption className="ds-code">--radius-pill</figcaption></figure>
            </div>
          </div>
        </section>

        <section className="ds-section" aria-labelledby="ds-motion">
          <h2 id="ds-motion">Motion</h2>
          <div className="ds-body">
            <p className="ds-note">Two curves. Things arrive on the first and travel between places on the second. The canvas uses the same pair, so a face locking in and a button settling feel like one hand.</p>
            <MotionSamples />
          </div>
        </section>

        <section className="ds-section" aria-labelledby="ds-faces">
          <h2 id="ds-faces">Faces</h2>
          <div className="ds-body">
            <p className="ds-note">
              Every face gets the same treatment: a square crop, exposure levelled from its own histogram, tones mapped onto the palette,
              fine grain, a darkened edge. A dim phone photo and a bright studio one land in the same set, next to a monogram.
            </p>
            <FaceSamples />
            <CastSamples />
            <div className="ds-row">
              {(["shadow", "mid", "light"] as const).map((stop) => (
                <figure key={stop}>
                  <div className="ds-radius" style={{ background: rgb(grade[stop]), borderRadius: "var(--radius-sm)", boxShadow: "inset 0 0 0 1px rgb(244 245 237 / 0.08)" }} />
                  <figcaption className="ds-code">grade.{stop}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <section className="ds-section" aria-labelledby="ds-parts">
          <h2 id="ds-parts">Parts</h2>
          <div className="ds-body">
            <RouteSample />
            <div className="ds-row">
              <button className="button" type="button">Yes, I’ll help <ArrowRight /></button>
              <button className="button quiet-button" type="button">Share the link <ArrowRight /></button>
              <button className="button" data-accepted="true" type="button" disabled>You’re in <Check /></button>
              <button className="button" type="button" disabled>Vouch <ArrowRight /></button>
            </div>
            <dl className="stub-detail ds-stack">
              <div><dt>Where</dt><dd>Toronto · this week</dd></div>
              <div><dt>Your share</dt><dd className="amount">$16.00 CAD</dd></div>
            </dl>
            <PinSample />
            <div className="ds-sample">
              <p className="verdict-line">“I’ll take the intro.” <StandIn /></p>
              <p className="ds-code">A line an AI played carries the mark. A person’s reply never does.</p>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
