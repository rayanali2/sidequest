import Link from "next/link";
import type { ReactNode } from "react";

export function Masthead({ children }: { children?: ReactNode }) {
  return (
    <header className="masthead wrap">
      <Link className="brand" href="/">
        <span className="brand-mark" aria-hidden="true">↗</span>
        oneaway.
      </Link>
      {children}
    </header>
  );
}
