/**
 * Motion tokens shared by the canvas (GSAP) and the page (CSS custom properties in app/globals.css).
 * Two curves and four lengths: things arrive on `out`, and travel between places on `inOut`.
 */
export const motion = {
  /** GSAP ease names and the cubic-bezier each one matches in CSS. */
  out: { gsap: "expo.out", css: "cubic-bezier(0.16, 1, 0.3, 1)", token: "--ease" },
  inOut: { gsap: "power3.inOut", css: "cubic-bezier(0.76, 0, 0.24, 1)", token: "--ease-in-out" },
  /** Milliseconds. */
  durations: [
    { token: "--dur-1", ms: 160, use: "Press and hover" },
    { token: "--dur-2", ms: 320, use: "A control changes state" },
    { token: "--dur-3", ms: 640, use: "Something arrives" },
    { token: "--dur-4", ms: 1100, use: "A line draws, the ask travels" },
  ],
} as const;
