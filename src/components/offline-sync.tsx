"use client";

import { useEffect } from "react";

export function OfflineSync() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });

    const announce = () => window.dispatchEvent(new Event("grainflow:online"));
    window.addEventListener("online", announce);
    return () => {
      window.removeEventListener("load", register);
      window.removeEventListener("online", announce);
    };
  }, []);

  return null;
}
