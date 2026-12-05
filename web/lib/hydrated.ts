"use client";

import { useEffect, useState } from "react";

/**
 * False in the server HTML and until the page's script has run. A button drawn by the server is visible long before
 * it works on a slow connection; a tap on it does nothing and the person gives up. Keep such buttons disabled until true.
 */
export function useHydrated() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready;
}
