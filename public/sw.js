// Minimal service worker: makes Michael AI installable.
// No caching on purpose — the app always loads the latest version from the server.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => { /* network only */ });
