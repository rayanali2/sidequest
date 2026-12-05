import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "OneAway",
  description: "A simulated in-person favour through a Scout and a Helper.",
};

export const viewport: Viewport = { themeColor: "#101110" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-CA">
      <body>{children}</body>
    </html>
  );
}
