"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight } from "@/components/icons";

/** Back to the link this phone left for Stripe's onboarding (remembered just before leaving). */
export function ClaimReturn() {
  const [href, setHref] = useState("");
  useEffect(() => {
    try {
      const path = localStorage.getItem("oneaway:claim-return") ?? "";
      if (/^\/h\/[A-Za-z0-9._~-]+$/.test(path)) setHref(path);
    } catch {
      // No storage: the text above already says where to go.
    }
  }, []);
  if (!href) return null;
  return <Link className="button" href={href}>Back to your reward <ArrowRight /></Link>;
}
