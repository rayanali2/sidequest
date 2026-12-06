import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";
import { type ReactNode, ViewTransition } from "react";
import { backendMode, testLabels } from "@/lib/backend";
import "./globals.css";
import "./mobile.css";

// Both families are in the repo (app/fonts, SIL Open Font License), so the stage never waits on a font host.
const sans = localFont({
  src: "./fonts/instrument-sans-latin.woff2",
  weight: "400 700",
  variable: "--font-instrument",
  display: "swap",
});
const serif = localFont({
  src: [
    { path: "./fonts/newsreader-latin.woff2", weight: "200 800", style: "normal" },
    { path: "./fonts/newsreader-italic-latin.woff2", weight: "200 800", style: "italic" },
  ],
  variable: "--font-newsreader",
  display: "swap",
});

export const metadata: Metadata = {
  title: "OneAway",
  description: "You’re closer than you think. One ask, routed through a friend to the person who can help.",
};

export const viewport: Viewport = { themeColor: "#0a0b09", viewportFit: "cover" };

// ONEAWAY_BACKEND is read per request, so the page tells its stylesheet which backend it is running on:
// the agent demo carries no AI or test-money marks; Django runs keep them. TEST_MODE_LABELS=off (the stage demo)
// drops the test-money marks on Django too.
export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en-CA" data-backend={backendMode()} data-labels={testLabels() ? undefined : "off"} className={`${sans.variable} ${serif.variable}`}>
      <body>
        <ViewTransition>{children}</ViewTransition>
      </body>
    </html>
  );
}
