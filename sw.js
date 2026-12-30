// Keeps the page usable offline after one visit: newest version when online, last seen version otherwise.
const CACHE = "nature-app";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add("./")).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || !event.request.url.startsWith(self.registration.scope)) return;
  const fresh = fetch(event.request, { cache: "no-cache" }).then((response) => { // asks the server, so that an old copy in the browser is not taken for the newest
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)));
    }
    return response;
  });
  event.respondWith(fresh.catch(async () => (await caches.match(event.request)) ?? Response.error()));
});
