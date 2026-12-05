"use client";

import { useEffect, useState } from "react";
import { useReach } from "@/lib/reach";

/** A scannable code for the Helper link, shown only when a phone could reach this origin. */
export function InviteQr({ href, label = "QR code for the Helper link", caption = "Scan to answer" }: { href: string; label?: string; caption?: string }) {
  const [svg, setSvg] = useState("");
  // A public origin, when the server has one, is what a phone off this network can open. Otherwise the page's own origin.
  const { origin, settled } = useReach();
  const [url, setUrl] = useState("");

  useEffect(() => {
    // Wait for the server's answer, so the code is drawn once, with the address a phone can open.
    if (!settled) return;
    let live = true;
    const target = new URL(href, origin || window.location.origin).toString();
    setUrl(target);
    import("qrcode")
      .then((qr) => qr.toString(target, { type: "svg", margin: 1, width: 132, color: { dark: "#101110", light: "#f4f5ed" } }))
      .then((markup) => { if (live) setSvg(markup); })
      .catch(() => { if (live) setSvg(""); });
    return () => { live = false; };
  }, [href, origin, settled]);

  if (!svg) return null;
  return (
    <figure className="invite-qr">
      <div className="invite-qr-code" role="img" aria-label={label} data-href={url} dangerouslySetInnerHTML={{ __html: svg }} />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
