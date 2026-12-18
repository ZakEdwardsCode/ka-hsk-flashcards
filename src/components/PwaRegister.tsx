"use client";

import { useEffect } from "react";

/**
 * Registers the Kǎ service worker after the page has loaded.
 * Offline support is a progressive enhancement: registration failures never
 * interrupt the app, and no UI is injected.
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (!window.isSecureContext) return;
    // Keep local development free of stale caches; production only.
    if (process.env.NODE_ENV !== "production") return;

    let cancelled = false;

    const register = async () => {
      if (cancelled) return;
      try {
        const registration = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        if (cancelled) return;

        // If an update arrives while the app is open, skipWaiting() in the
        // worker activates it on the next load. We never reload the page under
        // the user in the middle of a card.
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              // New version is ready; next navigation picks it up.
            }
          });
        });
      } catch {
        /* Offline play remains optional. */
      }
    };

    if (document.readyState === "complete") {
      void register();
    } else {
      window.addEventListener("load", register, { once: true });
    }

    return () => {
      cancelled = true;
      window.removeEventListener("load", register);
    };
  }, []);

  return null;
}
