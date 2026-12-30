// Microsoft アカウントにサインインして、Microsoft To Do のリストとタスクを読む (読むだけ。書き換えない)。
// config.js の MS_CLIENT_ID が空の間は使わない。仕組み:
//   1. Microsoft のサインイン画面へ移る (PKCE 付きの認可コード方式。アプリ側に秘密の値を持たない)
//   2. このアプリの URL に ?code=… が付いて戻ってくる → アクセストークンに交換する
//   3. Microsoft Graph からリストとタスクを読み、importers.js の fromGraph が読める形にまとめる
// トークンは保存しない (取り込みが済んだら捨てる)。求める権限は Tasks.Read だけ。
// 参考: https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow
//       https://learn.microsoft.com/graph/api/todo-list-lists
import { MS_AUTHORITY, MS_CLIENT_ID, MS_GRAPH } from "./config.js";
import { isLocal } from "./store.js";

const KEY = "stilltodo.signin";
const SCOPE = "Tasks.Read";

// 試験用。この PC で動かしているときだけ、?mockms=1 で tools/serve.py の偽の Microsoft を相手にする
const mock = isLocal && new URLSearchParams(location.search).has("mockms");
const settings = mock || (isLocal && sessionStorage.getItem(`${KEY}.mock`))
  ? { clientId: "mock-client", authority: `${location.origin}/mock/oauth2/v2.0`, graph: `${location.origin}/mock/graph` }
  : { clientId: MS_CLIENT_ID, authority: MS_AUTHORITY, graph: MS_GRAPH };
if (mock) sessionStorage.setItem(`${KEY}.mock`, "1");

export function graphEnabled() {
  return !!settings.clientId;
}

const redirectUri = () => new URL("./", location.href).href.split("?")[0];

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Microsoft のサインイン画面へ移る (この画面はいったん閉じる)
export async function beginSignIn() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  sessionStorage.setItem(KEY, JSON.stringify({ verifier, state }));
  const query = new URLSearchParams({
    client_id: settings.clientId, response_type: "code", redirect_uri: redirectUri(), response_mode: "query",
    scope: SCOPE, state, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
  });
  location.assign(`${settings.authority}/authorize?${query}`);
}

// 起動時に呼ぶ。サインイン画面から戻ってきたところなら、アクセストークンを返す。
// 戻ってきたのでなければ null。利用者がやめた、失敗した、のときは Error を投げる
export async function finishSignIn() {
  const params = new URLSearchParams(location.search);
  if (!params.has("code") && !params.has("error")) return null;
  const saved = JSON.parse(sessionStorage.getItem(KEY) || "null");
  sessionStorage.removeItem(KEY);
  // アドレスから code を消す (開き直したときに、もう一度交換しようとしないように)
  history.replaceState(null, "", redirectUri());
  if (!saved || params.get("state") !== saved.state) return null; // このアプリが始めたサインインではない
  if (params.has("error")) {
    const error = new Error(params.get("error_description") || params.get("error"));
    error.code = params.get("error"); // 利用者がやめたときは access_denied
    throw error;
  }
  const response = await fetch(`${settings.authority}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: settings.clientId, grant_type: "authorization_code", code: params.get("code"),
      redirect_uri: redirectUri(), code_verifier: saved.verifier, scope: SCOPE,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(data.error_description || data.error || `HTTP ${response.status}`);
  return data.access_token;
}

// 1 回の要求。混み合っているとき (429) と一時的な失敗 (503, 504) は、指示された秒数だけ待ってやり直す
async function get(url, token) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (response.ok) return response.json();
    if ([429, 503, 504].includes(response.status) && attempt < 4) {
      const seconds = Math.min(30, Number(response.headers.get("Retry-After")) || 2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      continue;
    }
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.error?.message || `HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
}

// 続きのページ (@odata.nextLink) を最後までたどって、全件を集める
async function getAll(url, token) {
  const items = [];
  while (url) {
    const page = await get(url, token);
    items.push(...(page.value || []));
    url = page["@odata.nextLink"] || "";
  }
  return items;
}

// 全部のリストとタスクを読む。onProgress(読み終えたリストの数, リストの総数)
export async function fetchAll(token, onProgress = () => {}) {
  const lists = await getAll(`${settings.graph}/me/todo/lists?$top=100`, token);
  const result = [];
  for (const [index, list] of lists.entries()) {
    onProgress(index, lists.length);
    const path = `${settings.graph}/me/todo/lists/${encodeURIComponent(list.id)}/tasks?$top=100`;
    let tasks;
    try {
      // ステップ (checklistItems) も一緒に読む
      tasks = await getAll(`${path}&$expand=checklistItems`, token);
    } catch (e) {
      if (e.status !== 400) throw e;
      // 一緒に読めない場合は、タスクを読んでから、タスクごとにステップを読む
      tasks = await getAll(path, token);
      for (const task of tasks) {
        task.checklistItems = await getAll(`${settings.graph}/me/todo/lists/${encodeURIComponent(list.id)}/tasks/${encodeURIComponent(task.id)}/checklistItems`, token).catch(() => []);
      }
    }
    result.push({ displayName: list.displayName, wellknownListName: list.wellknownListName, tasks });
  }
  onProgress(lists.length, lists.length);
  return { lists: result };
}
