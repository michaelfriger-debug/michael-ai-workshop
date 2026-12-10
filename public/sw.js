// Michael AI service worker: installable app + push notifications.
// No caching on purpose — the app always loads the latest version from the server.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => { /* network only */ });

// Show a notification even when the app is closed
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  const title = data.title || "Michael AI";
  if (Array.isArray(data.taskIds) && data.taskIds.length > 0) {
    event.waitUntil(self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      dir: "rtl",
      lang: "he",
      tag: data.tag,
      renotify: true,
      data: { taskIds: data.taskIds, body: data.body || "" },
      actions: data.taskIds.length === 1
        ? [{ action: "done", title: "✅ בוצע" }, { action: "snooze", title: "⏰ דחה" }]
        : [{ action: "snooze", title: "📋 פתח את המשימות" }],
    }));
    return;
  }
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    dir: "rtl",
    lang: "he",
    tag: data.tag || undefined,
    // Urgent requests (Maya approvals): stay on screen until handled; renotify only with a tag (without one showNotification throws).
    ...(data.urgent === true ? { requireInteraction: true, vibrate: [200, 100, 200], ...(data.tag ? { renotify: true } : {}) } : {}),
    data: { url: data.url || "/" },
  }));
});

// Tap on the notification → open (or focus) the app on the right page
self.addEventListener("notificationclick", (event) => {
  const taskIds = event.notification.data && event.notification.data.taskIds;
  if (Array.isArray(taskIds) && taskIds.length > 0) {
    event.waitUntil(handleTaskClick(event, taskIds));
    return;
  }
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if ("focus" in c) { await c.focus(); if ("navigate" in c) await c.navigate(url); return; }
    }
    await self.clients.openWindow(url);
  })());
});

async function openTaskWindow(url) {
  const target = new URL(url, self.location.origin);
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of all) {
    if (new URL(client.url).origin !== target.origin || !("focus" in client)) continue;
    if (client.url !== target.href) {
      if (!("navigate" in client)) continue;
      try {
        const navigated = await client.navigate(target.href);
        if (!navigated) continue;
        await navigated.focus();
        return;
      } catch { continue; }
    }
    await client.focus();
    return;
  }
  await self.clients.openWindow(target.href);
}

async function handleTaskClick(event, taskIds) {
  const snoozeUrl = `/tasks/snooze?ids=${encodeURIComponent(taskIds.join(","))}`;
  if (event.action === "done" && taskIds.length === 1) {
    let response;
    try {
      response = await fetch("/api/tasks/action", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: taskIds[0], action: "done" }),
      });
    } catch { /* fall back to the task screen without retrying the POST */ }
    if (response && response.status === 200) {
      event.notification.close();
      await self.registration.showNotification("✅ סומן כבוצע", { tag: "tasks-ack", dir: "rtl", lang: "he" });
      return;
    }
    event.notification.close();
    await openTaskWindow(snoozeUrl);
    return;
  }
  event.notification.close();
  if (event.action === "snooze" || event.action === "done") {
    await openTaskWindow(snoozeUrl);
    return;
  }
  // Group notification: tapping it opens the list of exactly these tasks (each with done / snooze).
  if (taskIds.length > 1) {
    await openTaskWindow(snoozeUrl);
    return;
  }
  const body = String(event.notification.data.body || "").replace(/⏰\uFE0F?/gu, "").trim();
  const draft = `לגבי המשימה: ${body} — `;
  await openTaskWindow(`/agent/hermes?taskDraft=${encodeURIComponent(draft)}`);
}
