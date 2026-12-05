"use client";

import { useEffect, useState } from "react";

/** A scannable code for the Helper link, shown only when a phone could reach this origin. */
export function InviteQr({ href, label = "QR code for the Helper link", caption = "Scan to answer" }: { href: string; label?: string; caption?: string }) {
  const [svg, setSvg] = useState("");

  useEffect(() => {
    let live = true;
    const url = new URL(href, window.location.origin).toString();
    import("qrcode")
      .then((qr) => qr.toString(url, { type: "svg", margin: 1, width: 132, color: { dark: "#101110", light: "#f4f5ed" } }))
      .then((markup) => { if (live) setSvg(markup); })
      .catch(() => { if (live) setSvg(""); });
    return () => { live = false; };
  }, [href]);

  if (!svg) return null;
  return (
    <figure className="invite-qr">
      <div className="invite-qr-code" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
