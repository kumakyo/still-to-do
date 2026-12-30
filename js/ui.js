// 画面を組み立てるための小さな部品 (要素を作る、アイコン、メニュー、お知らせ、ダイアログ)。
import { t } from "./i18n.js";

// h("button", { class: "x", onclick: fn, title: "…" }, 子…) → 要素を作る。
// 値が null / false の属性は付けない。子は要素か文字列 (null と false は飛ばす)
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key in el && key !== "list" && key !== "form") el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

// el の中身を入れ替える。h() と同じく、null と false は飛ばす
// (replaceChildren にそのまま渡すと「null」という文字が画面に出てしまう)
export function setChildren(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
}

// 歯車の形 (8 枚歯) を計算で作る
function gear() {
  const point = (deg, r) => {
    const a = (deg * Math.PI) / 180;
    return `${(12 + r * Math.cos(a)).toFixed(2)} ${(12 + r * Math.sin(a)).toFixed(2)}`;
  };
  const parts = [];
  for (let i = 0; i < 8; i++) {
    const a = i * 45;
    parts.push(point(a - 10, 9.6), point(a + 10, 9.6), point(a + 17, 7.2), point(a + 28, 7.2));
  }
  return `M${parts.join("L")}zM12 9.2a2.8 2.8 0 1 0 0 5.6a2.8 2.8 0 0 0 0-5.6z`;
}

const ICONS = {
  sun: "M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z",
  calendar: "M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM4 10h16M8 3v4M16 3v4",
  all: "M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4",
  done: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM8 12.5l2.8 2.8L16 9.5",
  home: "M4 11l8-7 8 7M6 10v10h12V10",
  list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  plus: "M12 5v14M5 12h14",
  search: "M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4",
  gear: gear(),
  trash: "M5 7h14M10 4h4M7 7l1 13h8l1-13M10 11v6M14 11v6",
  bell: "M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0",
  repeat: "M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4",
  note: "M6 4h12v16H6zM9 9h6M9 13h6M9 17h3",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  sort: "M7 5v14M4 16l3 3 3-3M14 7h6M14 12h4M14 17h2",
  x: "M6 6l12 12M18 6L6 18",
  chevron: "M9 6l6 6-6 6",
  print: "M7 9V4h10v5M7 17H5a1 1 0 0 1-1-1v-5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v5a1 1 0 0 1-1 1h-2M7 14h10v6H7z",
  import: "M12 4v10M8 10l4 4 4-4M5 19h14",
  export: "M12 14V4M8 8l4-4 4 4M5 19h14",
  menu: "M4 6h16M4 12h16M4 18h16",
  check: "M5 12.5l4.5 4.5L19 7.5",
  pencil: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  lock: "M8 11V8a4 4 0 0 1 8 0v3M6 11h12v9H6z",
  steps: "M4 6.5l1.5 1.5L8 5.5M11 7h9M4 12.5l1.5 1.5L8 11.5M11 13h9M4 18.5l1.5 1.5L8 17.5M11 19h9",
  folder: "M3 7a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
};

const SVG = "http://www.w3.org/2000/svg";

export function icon(name, { filled = false } = {}) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `icon icon-${name}${filled ? " filled" : ""}`);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

// ---- メニュー (右クリックや「…」で出す) ----
// items: [{ label, icon?, checked?, danger?, pro?, disabled?, run }, "-" (区切り線), { swatches: [...], value, pick }]
let openMenu = null;

export function closeMenu() {
  if (!openMenu) return;
  openMenu.el.remove();
  document.removeEventListener("pointerdown", openMenu.outside, true);
  document.removeEventListener("keydown", openMenu.key, true);
  openMenu = null;
}

export function showMenu(items, { x, y, anchor } = {}) {
  closeMenu();
  const menu = h("div", { class: "menu", role: "menu" });
  for (const item of items) {
    if (!item) continue;
    if (item === "-") {
      menu.append(h("hr"));
    } else if (item.swatches) {
      menu.append(
        h("div", { class: "swatches" }, item.swatches.map((color) =>
          h("button", {
            class: `swatch c-${color || "default"}${color === item.value ? " on" : ""}`, title: item.title?.(color), "aria-label": item.title?.(color),
            onclick: () => {
              closeMenu();
              item.pick(color);
            },
          }))),
      );
    } else {
      menu.append(
        h("button", {
          class: `menu-item${item.danger ? " danger" : ""}`, role: "menuitem", disabled: item.disabled,
          onclick: () => {
            closeMenu();
            item.run();
          },
        },
        h("span", { class: "menu-icon" }, item.checked ? icon("check") : item.icon ? icon(item.icon) : null),
        h("span", { class: "menu-label" }, item.label),
        item.pro ? h("span", { class: "pro-tag" }, "Pro") : null),
      );
    }
  }
  document.body.append(menu);
  // 画面からはみ出さない位置に置く
  if (anchor) {
    const r = anchor.getBoundingClientRect();
    x = r.right - menu.offsetWidth;
    y = r.bottom + 4;
  }
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
  const outside = (event) => {
    if (!menu.contains(event.target)) closeMenu();
  };
  const key = (event) => {
    const buttons = [...menu.querySelectorAll("button:not(:disabled)")];
    const index = buttons.indexOf(document.activeElement);
    if (event.key === "Escape") {
      closeMenu();
      anchor?.focus();
    } else if (event.key === "ArrowDown") buttons[(index + 1) % buttons.length]?.focus();
    else if (event.key === "ArrowUp") buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", key, true);
  openMenu = { el: menu, outside, key };
  menu.querySelector("button:not(:disabled)")?.focus();
}

// ---- お知らせ (画面の下に数秒出す) ----
// お知らせの置き場所。ダイアログが開いている間は、いちばん手前のダイアログの中に置く
// (ダイアログの外にあるものは後ろに隠れ、押すこともできないため)
function placeToasts() {
  const box = document.getElementById("toasts");
  const dialogs = document.querySelectorAll("dialog[open]");
  const home = dialogs.length ? dialogs[dialogs.length - 1] : document.body;
  if (box.parentNode !== home) home.append(box);
  return box;
}

// action: { label, run } を渡すと、ボタン (「元に戻す」など) を付ける。消すときは、返した要素の remove() を呼ぶ
export function toast(message, { error = false, action = null, ms = 0 } = {}) {
  const box = placeToasts();
  const el = h("div", { class: `toast${error ? " error" : ""}`, role: error ? "alert" : "status" }, h("span", null, message));
  const remove = () => el.remove();
  if (action) {
    el.append(
      h("button", {
        class: "toast-action",
        onclick: () => {
          remove();
          action.run();
        },
      }, action.label),
    );
  }
  el.append(h("button", { class: "icon-button toast-close", "aria-label": t("common.close"), onclick: remove }, icon("x")));
  box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(remove, ms || (action ? 10000 : error ? 9000 : 4000));
  return el;
}

// ---- ダイアログ ----
// build(close) が中身の要素を返す。閉じるとダイアログの要素ごと消す
export function openDialog({ title, wide = false, build, onClose }) {
  const dialog = h("dialog", { class: `dialog${wide ? " wide" : ""}` });
  // 閉じたあとの片付け。ボタンで閉じたときはその場で行う (close の通知は次の描画まで届かないので、それを待たない)。
  // Esc で閉じたときは close の通知で行う
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (dialog.open) dialog.close();
    if (dialog.contains(document.getElementById("toasts"))) document.body.append(document.getElementById("toasts"));
    dialog.remove();
    placeToasts();
    onClose?.();
  };
  dialog.append(
    h("header", { class: "dialog-head" },
      h("h2", null, title),
      h("button", { class: "icon-button", "aria-label": t("common.close"), onclick: close }, icon("x"))),
    h("div", { class: "dialog-body" }, build(close, dialog)),
  );
  dialog.addEventListener("close", close);
  // 外側の暗い部分を押したら閉じる
  dialog.addEventListener("pointerdown", (event) => {
    if (event.target === dialog) dialog.dataset.outside = "1";
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog && dialog.dataset.outside) close();
    delete dialog.dataset.outside;
  });
  document.body.append(dialog);
  dialog.showModal();
  placeToasts(); // 出ている最中のお知らせ (「元に戻す」など) を、ダイアログの手前に移す
  return dialog;
}

// 「はい / いいえ」を聞く。はい なら true
export function confirmDialog({ title, message, yes, danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    openDialog({
      title,
      onClose: () => resolve(answer),
      build: (close) => [
        h("p", { class: "dialog-text" }, message),
        h("div", { class: "dialog-buttons" },
          h("button", { class: "button", onclick: close }, t("common.cancel")),
          h("button", {
            class: `button ${danger ? "danger" : "primary"}`,
            onclick: () => {
              answer = true;
              close();
            },
          }, yes)),
      ],
    });
  });
}

// 名前を入力してもらう。やめたら null
export function promptDialog({ title, label, value = "", ok }) {
  return new Promise((resolve) => {
    let answer = null;
    const input = h("input", { type: "text", class: "text-input", value, maxLength: 120, "aria-label": label, placeholder: label });
    openDialog({
      title,
      onClose: () => resolve(answer),
      build: (close) => [
        h("form", {
          onsubmit: (event) => {
            event.preventDefault();
            if (!input.value.trim()) return;
            answer = input.value.trim();
            close();
          },
        },
        input,
        h("div", { class: "dialog-buttons" },
          h("button", { class: "button", type: "button", onclick: close }, t("common.cancel")),
          h("button", { class: "button primary", type: "submit" }, ok))),
      ],
    });
    input.select();
  });
}

// 文字列をファイルに保存する。保存先を選ぶ画面が使えればそれで、使えなければダウンロードとして保存する。
// 保存したら true、利用者がやめたら false
export async function saveFile(name, text, mime, description) {
  const blob = new Blob([text], { type: mime });
  if (window.showSaveFilePicker) {
    try {
      const ext = name.slice(name.lastIndexOf("."));
      const handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description, accept: { [mime.split(";")[0]]: [ext] } }] });
      const stream = await handle.createWritable();
      await stream.write(blob);
      await stream.close();
      return true;
    } catch (e) {
      if (e.name === "AbortError") return false;
      // 保存先を選ぶ画面が使えない状況 (権限など)。下のダウンロードで保存する
    }
  }
  const url = URL.createObjectURL(blob);
  const link = h("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}
