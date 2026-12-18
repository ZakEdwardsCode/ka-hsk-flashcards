/*
 * Kǎ — service worker
 * Keeps the shell and already-heard audio available offline.
 * Bump CACHE_VERSION whenever the shell contract or audio sprites change.
 */

const CACHE_VERSION = "v1";
const STATIC_CACHE = `ka-static-${CACHE_VERSION}`;
const SHELL_CACHE = `ka-shell-${CACHE_VERSION}`;

const CORE_ASSETS = [
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-192.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/favicon-32.png",
];

/** Routes that must always talk to the network and never enter a cache. */
function isPrivatePath(pathname) {
  return (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/__clerk/") ||
    pathname.startsWith("/sso-callback") ||
    pathname.startsWith("/sign-in") ||
    pathname.startsWith("/sign-up")
  );
}

function isCacheableResponse(response) {
  return Boolean(response) && response.status === 200 && response.type === "basic" && response.ok;
}

async function putIfCacheable(cache, request, response) {
  if (isCacheableResponse(response)) {
    try {
      await cache.put(request, response.clone());
    } catch {
      /* Quota or opaque response errors are non-fatal. */
    }
  }
  return response;
}

/* ── Install: small precache, never fail because one file is missing ─────── */

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      await Promise.allSettled(
        CORE_ASSETS.map(async (url) => {
          const request = new Request(url, { cache: "reload" });
          const response = await fetch(request);
          if (isCacheableResponse(response)) await cache.put(request, response);
        }),
      );

      // Best-effort: remember the latest app shell HTML for offline launches.
      try {
        const response = await fetch("/", { cache: "no-store" });
        if (isCacheableResponse(response) && !response.redirected) {
          const type = response.headers.get("content-type") || "";
          if (type.includes("text/html")) {
            const shell = await caches.open(SHELL_CACHE);
            await shell.put("/", response.clone());
          }
        }
      } catch {
        /* Offline during install is fine; the shell gets cached on first visit. */
      }

      await self.skipWaiting();
    })(),
  );
});

/* ── Activate: drop old versions and take over open pages ────────────────── */

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, SHELL_CACHE]);
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key.startsWith("ka-") && !keep.has(key)).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

/* ── Strategies ──────────────────────────────────────────────────────────── */

/** Network-first HTML. The newest 200 HTML at "/" becomes the offline shell. */
async function navigateNetworkFirst(request) {
  const shell = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (isCacheableResponse(response) && !response.redirected) {
      const type = response.headers.get("content-type") || "";
      if (type.includes("text/html")) {
        await shell.put("/", response.clone());
      }
    }
    return response;
  } catch {
    const cached = await shell.match("/");
    if (cached) return cached;
    return new Response("You are offline. Open Kǎ once online to save it for next time.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

/** Immutable assets: hashed Next bundles and level audio sprites. */
async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    return await putIfCacheable(cache, request, response);
  } catch {
    return new Response("", { status: 504, statusText: "Offline" });
  }
}

/** Icons, manifest, fonts: answer fast, refresh quietly in the background. */
async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);

  const refresh = fetch(request)
    .then((response) => putIfCacheable(cache, request, response))
    .catch(() => undefined);

  if (cached) {
    // Do not await the refresh; return the cached copy now.
    void refresh;
    return cached;
  }

  const response = await refresh;
  if (response) return response;
  return new Response("", { status: 504, statusText: "Offline" });
}

/* ── Fetch router ────────────────────────────────────────────────────────── */

self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Only GETs, no range requests, no auth-bearing requests.
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;
  if (request.headers.has("authorization")) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Same-origin only.
  if (url.origin !== self.location.origin) return;
  if (isPrivatePath(url.pathname)) return;

  // App pages: network-first with cached shell fallback.
  if (request.mode === "navigate") {
    event.respondWith(navigateNetworkFirst(request));
    return;
  }

  // Hashed build output + neural audio sprites never change under the same URL.
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/audio/")
  ) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Precacheable, slower-changing public assets.
  if (
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname.startsWith("/fonts/") ||
    /\.(?:woff2?|ttf|otf)$/i.test(url.pathname)
  ) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  // Other same-origin static files (images, SVG, CSS, JS outside _next).
  if (/\.(?:css|js|png|jpe?g|webp|avif|gif|svg|ico)$/i.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
