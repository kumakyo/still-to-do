// 自動バックアップ (Pro)。利用者が選んだフォルダー (ドキュメントや OneDrive など) に、変更のたびに書き出す。
//   Still To Do auto-backup.json             いつも最新の中身
//   Still To Do auto-backup 2027-01-06.json  その日の最後の中身。新しい順に 14 日分だけ残す
// 手動のバックアップ (「Still To Do backup 日付.json」) とは別の名前にしてある。同じフォルダーに手動のバックアップを
// 置いても、上書きしたり、古いものとして消したりしない。
// フォルダーへの書き込みの許可は、アプリを開き直すと聞き直しになることがある (state が "ask" になる)。
const LATEST = "Still To Do auto-backup.json";
const dated = (day) => `Still To Do auto-backup ${day}.json`;
const DATED = /^Still To Do auto-backup (\d{4}-\d{2}-\d{2})\.json$/;
const KEEP_DAYS = 14;

export const backup = {
  supported: typeof window !== "undefined" && typeof window.showDirectoryPicker === "function",
  handle: null, // 選んだフォルダー
  state: "off", // "off" 使っていない / "ok" 書き込める / "ask" 許可の聞き直しが必要 / "error" 書き込めなかった
  error: "",
  lastWrite: 0,

  // 起動時に呼ぶ。前に選んだフォルダー (無ければ null) を渡す
  async init(handle) {
    this.handle = handle || null;
    if (!this.handle) {
      this.state = "off";
      return;
    }
    try {
      // 試験で使うアプリ専用の保存領域には queryPermission が無く、いつでも書ける
      const permission = this.handle.queryPermission ? await this.handle.queryPermission({ mode: "readwrite" }) : "granted";
      this.state = permission === "granted" ? "ok" : "ask";
    } catch (e) {
      this.state = "error";
      this.error = `${e.name}: ${e.message}`;
    }
  },

  // フォルダーを選んでもらう。選んだら true (呼んだ側が handle を保存する)
  async choose() {
    try {
      this.handle = await window.showDirectoryPicker({ id: "still-to-do-backup", mode: "readwrite", startIn: "documents" });
    } catch (e) {
      if (e.name === "AbortError") return false;
      throw e;
    }
    this.state = "ok";
    this.error = "";
    return true;
  },

  // 許可を聞き直す (ボタンを押したときに呼ぶ。利用者の操作が無いと聞けない)
  async resume() {
    if (!this.handle) return false;
    const permission = await this.handle.requestPermission({ mode: "readwrite" });
    this.state = permission === "granted" ? "ok" : "ask";
    return this.state === "ok";
  },

  stop() {
    this.handle = null;
    this.state = "off";
    this.error = "";
  },

  folderName() {
    return this.handle?.name || "";
  },

  // text (バックアップの JSON) を書き出す。today は "YYYY-MM-DD"
  async write(text, today) {
    if (!this.handle || this.state === "off" || this.state === "ask") return false;
    try {
      for (const name of [LATEST, dated(today)]) {
        const file = await this.handle.getFileHandle(name, { create: true });
        const stream = await file.createWritable();
        await stream.write(text);
        await stream.close();
      }
      // 古い日付のものを消す
      const old = [];
      for await (const name of this.handle.keys()) if (DATED.test(name)) old.push(name);
      old.sort().reverse();
      for (const name of old.slice(KEEP_DAYS)) await this.handle.removeEntry(name).catch(() => {});
      this.state = "ok";
      this.error = "";
      this.lastWrite = Date.now();
      return true;
    } catch (e) {
      // 許可が切れた場合は聞き直しにする。それ以外 (フォルダーが消えた、容量不足など) は内容を覚えておく
      this.state = e.name === "NotAllowedError" || e.name === "SecurityError" ? "ask" : "error";
      this.error = `${e.name}: ${e.message}`;
      return false;
    }
  },
};
