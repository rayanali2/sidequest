import Link from "next/link";
import type { ReactNode } from "react";
import { Mark } from "@/components/icons";

export function Masthead({ children }: { children?: ReactNode }) {
  return (
    <header className="masthead wrap">
      <Link className="brand" href="/" aria-label="OneAway, home">
        <Mark />
        <span>oneaway.</span>
      </Link>
      {children}
    </header>
  );
}
