// タスクとリストを、この PC の中 (ブラウザーの IndexedDB) に保存する。
// 保存場所: lists (リスト)、tasks (タスク)、meta (設定など。名前 → 値)
const NAME = "still-to-do";

function wait(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export const db = {
  _db: null,
  failed: "", // 保存できない理由 (空なら正常)。保存できないときは、アプリを閉じると中身が消えることを画面で知らせる
  onError: null,

  async open() {
    try {
      const request = indexedDB.open(NAME, 1);
      request.onupgradeneeded = () => {
        const d = request.result;
        d.createObjectStore("lists", { keyPath: "id" });
        d.createObjectStore("tasks", { keyPath: "id" });
        d.createObjectStore("meta");
      };
      this._db = await wait(request);
      // 空きが少なくなってもブラウザーに勝手に消されないように頼む (断られても動作は同じ)
      navigator.storage?.persist?.().catch(() => {});
    } catch (e) {
      this._fail(e);
    }
  },

  _fail(e) {
    this.failed = `${e?.name || "Error"}: ${e?.message || e}`;
    this.onError?.(this.failed);
  },

  // 読めなかったときは、空の中身を返して failed に理由を入れる (画面で「保存できない」と知らせるため)
  async loadAll() {
    const empty = { lists: [], tasks: [], meta: {} };
    if (!this._db) return empty;
    try {
      const tx = this._db.transaction(["lists", "tasks", "meta"]);
      const [lists, tasks, keys, values] = await Promise.all([
        wait(tx.objectStore("lists").getAll()),
        wait(tx.objectStore("tasks").getAll()),
        wait(tx.objectStore("meta").getAllKeys()),
        wait(tx.objectStore("meta").getAll()),
      ]);
      return { lists, tasks, meta: Object.fromEntries(keys.map((k, i) => [k, values[i]])) };
    } catch (e) {
      this._fail(e);
      return empty;
    }
  },

  _write(kind, action) {
    if (!this._db) return;
    try {
      const tx = this._db.transaction(kind, "readwrite");
      action(tx.objectStore(kind));
      tx.onerror = () => this._fail(tx.error);
      tx.onabort = () => this._fail(tx.error);
      // すぐに書き込みを確定させる (アプリを閉じる直前の変更も残るように)
      tx.commit?.();
    } catch (e) {
      this._fail(e);
    }
  },

  put(kind, record) {
    this._write(kind, (store) => store.put(record));
  },
  remove(kind, id) {
    this._write(kind, (store) => store.delete(id));
  },
  setMeta(key, value) {
    this._write("meta", (store) => store.put(value, key));
  },
};
