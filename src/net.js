// Bun's fetch races IPv4 and IPv6 per connection, so back-to-back requests to one host can
// leave from different addresses on a dual-stack machine. Stream hosts bind tokens to the
// client IP (vidsrc signs the v4 address or v6 /64 into both its api token and its segment
// token), so a family flip between scraping and playback — or mid-playback — is a 403.
// This pins every outbound fetch to IPv4, which is what a v4-only host or Docker network
// does anyway. Imported first by index.js so providers and p-stream all go through it.
import { isIP } from "node:net";
import { AsyncLocalStorage } from "node:async_hooks";

const nativeFetch = globalThis.fetch;
const MAX_REDIRECTS = 10;

// A hung request must not hold a socket (and its buffers) forever. The timeout covers only
// the request -> response-headers phase; it is cleared as soon as headers arrive so long-lived
// media bodies can keep streaming. Callers that supply their own signal keep full control.
const DEFAULT_FETCH_TIMEOUT = 15000;
// Global cap on concurrent *header waits*. Slots are released once headers arrive, so this
// bounds runaway scrape fan-out without throttling active playback streams.
const MAX_IN_FLIGHT = 24;

// Lets a caller (e.g. a p-stream embed scrape) cancel every fetch issued inside its scope,
// even though the upstream library does not accept an AbortSignal of its own.
export const fetchAbortScope = new AsyncLocalStorage();

let inFlight = 0;
const waiters = [];

function acquire(signal) {
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight++;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const entry = { resolve };
    waiters.push(entry);
    const onAbort = () => {
      const i = waiters.indexOf(entry);
      if (i < 0) return;
      waiters.splice(i, 1);
      signal.removeEventListener("abort", onAbort);
      resolve(false);
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    entry.cleanup = () => signal?.removeEventListener("abort", onAbort);
  });
}

function release() {
  const next = waiters.shift();
  if (next) {
    next.cleanup?.();
    next.resolve(true); // slot handed directly to the next waiter
  } else {
    inFlight--;
  }
}

async function fetchOnce(url, init) {
  const scoped = fetchAbortScope.getStore();
  const signals = [init.signal, scoped].filter(Boolean);
  let controller = null;
  let timer = null;
  if (!signals.length) {
    controller = new AbortController();
    signals.push(controller.signal);
    timer = setTimeout(() => controller.abort(), DEFAULT_FETCH_TIMEOUT);
    timer.unref?.();
  }
  const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

  if (!(await acquire(signal))) throw signal.reason ?? new Error("fetch aborted while queued");
  try {
    return await nativeFetch(url, { ...init, signal });
  } finally {
    // Headers are in: stop the default timer, free the global slot. Body streaming continues.
    clearTimeout(timer);
    release();
  }
}

async function ipv4(hostname) {
  try {
    const [first] = await Bun.dns.lookup(hostname, { family: 4 });
    return first?.address || null;
  } catch {
    return null;
  }
}

async function pinnedFetch(input, init = {}) {
  // Request objects carry their own body/headers/signal; nothing in this app builds them
  if (input instanceof Request) return nativeFetch(input, init);

  let url = new URL(String(input));
  let { method = "GET", body } = init;
  const follow = (init.redirect ?? "follow") === "follow";

  for (let hop = 0; ; hop++) {
    const host = url.hostname;
    const address = isIP(host) || !/^https?:$/.test(url.protocol) ? null : await ipv4(host);
    let res;
    if (!address) {
      res = await fetchOnce(url, { ...init, method, body, redirect: "manual" });
    } else {
      const target = new URL(url);
      target.hostname = address;
      const headers = new Headers(init.headers);
      headers.set("Host", url.host);
      res = await fetchOnce(target, {
        ...init,
        method,
        body,
        headers,
        redirect: "manual",
        // certificate is still verified, against the real hostname
        tls: { ...init.tls, serverName: host },
      });
    }

    const location = res.headers.get("location");
    const isRedirect = location && res.status >= 300 && res.status < 400 && res.status !== 304;
    if (isRedirect && init.redirect === "error") throw new TypeError("fetch failed: unexpected redirect");
    if (!follow || !isRedirect) {
      Object.defineProperty(res, "url", { value: url.href });
      if (hop) Object.defineProperty(res, "redirected", { value: true });
      return res;
    }
    if (hop >= MAX_REDIRECTS) throw new TypeError("fetch failed: too many redirects");
    res.body?.cancel();
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
      method = "GET";
      body = undefined;
    }
    url = new URL(location, url);
  }
}

globalThis.fetch = pinnedFetch;
