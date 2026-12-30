// Pro (買い切り) の状態と、Microsoft Store での購入。
// Store から入れたアプリの中でだけ、Digital Goods API で購入と購入済みの確認ができる。
// 参考: https://learn.microsoft.com/microsoft-edge/progressive-web-apps/how-to/digital-goods-api
import { PRO_SKU } from "./config.js";

const BILLING = "https://store.microsoft.com/billing";
const KEY_PRO = "stilltodo.pro";

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 保存できない環境では覚えないだけ
  }
}

export const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);

export const license = {
  pro: false,
  storeAvailable: false, // Store 版として動いていて購入できる
  listed: true, // Store に Pro が出ている。「出ていない」と Store が答えたときだけ false にする
  price: "", // 表示用の価格 (例: $4.99)
  reason: "", // Store につながらなかった理由。問い合わせへの対応用に画面へ出す
  diag: {}, // Store から返ってきた内容の記録 (原因調べ用)
  _service: null,

  // 起動時に呼ぶ。Store につながらなかった場合は、あとでもう一度呼んでよい
  async init() {
    // 開発中の確認用。この PC で動かしているときだけ ?pro=1 で Pro として扱う
    if (isLocal && new URLSearchParams(location.search).get("pro") === "1") {
      this.pro = true;
      return;
    }
    if (typeof window.getDigitalGoodsService !== "function") {
      this.reason = "no-api"; // Edge 以外のブラウザで開いている場合など
      return;
    }
    // 前回 Store で確かめた結果。アプリとして開いているときは、Store につながらなくても (オフラインなど) これを使う。
    // ブラウザのタブで開いているときは使わない (Store で確かめられないため)
    const installed = ["standalone", "window-controls-overlay", "minimal-ui"].some((mode) => matchMedia(`(display-mode: ${mode})`).matches);
    if (installed) this.pro = read(KEY_PRO) === "1";
    try {
      this._service = await window.getDigitalGoodsService(BILLING);
    } catch (e) {
      this.reason = `${e.name}: ${e.message}`; // ブラウザで開いている場合は「unsupported context」
      return;
    }
    if (!this._service) {
      this.reason = "null-service";
      return;
    }
    this.reason = "";
    this.storeAvailable = true;
    this.pro = read(KEY_PRO) === "1"; // Store に問い合わせできないとき (オフラインなど) は前回の結果を使う
    // Store の返事がいつまでも来ない場合は、待つのを 8 秒でやめて先へ進む (返事が来れば、その時点で結果に反映される)
    const wait = (work) => Promise.race([work, new Promise((resolve) => setTimeout(resolve, 8000))]);
    await wait(this.refresh());
    await wait(this.loadDetails());
  },

  // Pro の価格を Store から取る。Store に Pro がまだ出ていなければ listed が false になる
  // (アプリ本体が先に公開され、アドオンが審査待ちの間)。あとでもう一度呼んでよい
  async loadDetails() {
    if (!this._service) return;
    try {
      const [item] = await this._service.getDetails([PRO_SKU]);
      this.diag.details = item ? `${item.itemId} ${item.price.value} ${item.price.currency}` : "none";
      this.listed = !!item;
      if (item) {
        this.price = new Intl.NumberFormat(navigator.language, {
          style: "currency",
          currency: item.price.currency,
        }).format(item.price.value);
      }
    } catch (e) {
      this.diag.details = `${e.name}: ${e.message}`; // 価格を出せないだけ。購入のボタンは出したままにする
    }
  },

  // 購入済みかどうかを Store に確かめ直す
  async refresh() {
    if (!this._service) return;
    try {
      const purchases = await this._service.listPurchases();
      this.diag.purchases = purchases.map((p) => p.itemId);
      this.pro = purchases.some((p) => p.itemId === PRO_SKU);
      write(KEY_PRO, this.pro ? "1" : "");
    } catch (e) {
      this.diag.purchases = `${e.name}: ${e.message}`; // 前回の結果のまま
    }
  },

  // Store の購入画面を出す。買えたら true、利用者がやめたら false
  async buy() {
    const methods = [{ supportedMethods: BILLING, data: { sku: PRO_SKU } }];
    let request;
    try {
      request = new PaymentRequest(methods);
    } catch {
      // 合計金額の指定を必須とする実装向け。金額は Store 側で決まるので、ここの値は使われない
      request = new PaymentRequest(methods, { total: { label: "Total", amount: { currency: "USD", value: "0" } } });
    }
    let response;
    try {
      response = await request.show();
    } catch (e) {
      this.diag.buy = `${e.name}: ${e.message}`;
      // 購入画面が途中で閉じても、購入自体は済んでいることがあるので確かめ直す
      await this.refresh();
      if (this.pro) return true;
      if (e.name === "AbortError") return false;
      throw e;
    }
    await response.complete("success");
    this.diag.buy = "ok";
    this.pro = true;
    write(KEY_PRO, "1");
    return true;
  },
};
