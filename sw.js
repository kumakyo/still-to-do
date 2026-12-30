// オフラインでも起動できるように、アプリのファイルを手元に保存しておく。
// まずネットワークから取り、3 秒で取れなければ保存済みのものを使う
// (新しい版を出したとき、古い画面と新しい部品が混ざらないようにするため)。
const SHELL = "shell-v2";

const SHELL_FILES = [
  "./",
  "styles.css",
  "manifest.webmanifest",
  "js/main.js",
  "js/backup.js",
  "js/config.js",
  "js/dates.js",
  "js/db.js",
  "js/dialogs.js",
  "js/exporters.js",
  "js/graph.js",
  "js/i18n.js",
  "js/importers.js",
  "js/model.js",
  "js/store.js",
  "js/ui.js",
  "js/lang/en.js",
  "js/lang/de.js",
  "js/lang/es.js",
  "js/lang/fr.js",
  "js/lang/it.js",
  "js/lang/ja.js",
  "js/lang/ko.js",
  "js/lang/pt-BR.js",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "privacy.html",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      await shell.addAll(SHELL_FILES);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name !== SHELL) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

async function networkFirst(request, isShell) {
  const cache = await caches.open(SHELL);
  // 画面そのものは、?view= などが付いていても同じファイル
  const key = isShell ? new URL("./", self.registration.scope).href : request;
  try {
    const response = await Promise.race([
      // ブラウザの一時保存 (配信元の指定で 10 分) を使わず、毎回サーバーに新しい版がないか確かめる
      // (画面そのものの要求は作り直せないので、URL から作る)
      fetch(isShell ? request.url : request, { cache: "no-cache" }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
    ]);
    // 画面そのものとして保存するのは HTML だけ (別のものを保存すると、オフラインのときにアプリが開かなくなる)
    const html = (response.headers.get("content-type") || "").includes("text/html");
    if (response.ok && (!isShell || html)) cache.put(key, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(key);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;
  // 画面そのもの (アプリの入口の URL。?view= などが付いていてもよい) かどうか
  const scopePath = new URL(self.registration.scope).pathname;
  const isShell = request.mode === "navigate" && (url.pathname === scopePath || url.pathname === `${scopePath}index.html`);
  // それ以外のページ (privacy.html など) は、そのページとして扱う
  if (request.mode === "navigate" && !isShell) {
    event.respondWith(fetch(request).catch(() => caches.match(request, { ignoreSearch: true }).then((cached) => cached || Response.error())));
    return;
  }
  event.respondWith(networkFirst(request, isShell));
});

// 通知を押したら、アプリの画面を前に出して、そのタスクを開く
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const id = event.notification.data?.taskId || "";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const client = windows.find((c) => c.url.startsWith(self.registration.scope));
      if (client) {
        await client.focus().catch(() => {});
        client.postMessage({ type: "open-task", id });
      } else {
        await self.clients.openWindow(self.registration.scope);
      }
    })(),
  );
});
