// 画面の組み立てと操作。データの中身と操作は model.js、保存は db.js。
import { backup } from "./backup.js";
import { APP_NAME, FREE_LISTS } from "./config.js";
import { addDays, parseYmd, parseYmdhm, weekday, ymdhm } from "./dates.js";
import { db } from "./db.js";
import { handleSignInReturn, openImport, openSettings, saveBackupFile, showUpgrade } from "./dialogs.js";
import { lang, pickLang, setLang, t, tn } from "./i18n.js";
import { INBOX, LIST_COLORS, Model, SMART_VIEWS } from "./model.js";
import { isLocal, license } from "./store.js";
import { closeMenu, confirmDialog, h, icon, promptDialog, setChildren, showMenu, toast } from "./ui.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DAY = 86400000;

const DEFAULTS = {
  lang: "", // 空なら Windows の言語に合わせる
  theme: "system",
  sort: {}, // 画面 (リスト) ごとの並び順
  hideDone: {}, // 画面ごとに、完了済みを畳んでいるか
  view: "myday", // 最後に開いていた画面
  backupAt: 0, // 最後に手動でバックアップした時刻
  nagAt: 0, // バックアップを勧める表示を最後に閉じた時刻
  firstRun: 0,
};

let model;
const app = {
  settings: { ...DEFAULTS },
  view: "myday",
  selected: null, // 右側に詳細を出しているタスクの ID
  search: "",
  doneLimit: 200, // 完了済みを一度に表示する数
  demo: false,
};

// ---- 設定 ----
function saveSettings(patch) {
  Object.assign(app.settings, patch);
  if (!app.demo) db.setMeta("settings", app.settings);
}

function applyTheme() {
  const dark = app.settings.theme === "dark" || (app.settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#1c1f26" : "#f3f4f8";
}

// ---- 表示用の文字列 ----
function listName(list) {
  return list.id === INBOX ? t("view.tasks") : list.name;
}

function viewInfo(view) {
  const smart = { myday: "sun", important: "star", planned: "calendar", all: "all", completed: "done" };
  if (smart[view]) return { title: t(`view.${view}`), icon: smart[view], list: null };
  const list = model.lists.get(view);
  return { title: listName(list), icon: view === INBOX ? "home" : "list", list };
}

function fmtDay(date) {
  const today = model.today();
  if (date === today) return t("date.today");
  if (date === addDays(today, 1)) return t("date.tomorrow");
  if (date === addDays(today, -1)) return t("date.yesterday");
  const options = { weekday: "short", month: "short", day: "numeric" };
  if (date.slice(0, 4) !== today.slice(0, 4)) options.year = "numeric";
  return new Intl.DateTimeFormat(lang(), options).format(parseYmd(date));
}

function fmtTime(remind) {
  return new Intl.DateTimeFormat(lang(), { hour: "numeric", minute: "2-digit" }).format(parseYmdhm(remind));
}

function fmtStamp(ms) {
  return new Intl.DateTimeFormat(lang(), { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(new Date(ms));
}

function dayNames(format = "short") {
  // 2023-01-01 は日曜
  return [0, 1, 2, 3, 4, 5, 6].map((d) => new Intl.DateTimeFormat(lang(), { weekday: format }).format(new Date(2023, 0, 1 + d)));
}

const isWeekdays = (repeat) => repeat.unit === "week" && repeat.every === 1 && (repeat.days || []).join() === "1,2,3,4,5";

function fmtRepeat(repeat) {
  if (isWeekdays(repeat)) return t("repeat.weekdays");
  const key = { day: "repeat.everyDays", week: "repeat.everyWeeks", month: "repeat.everyMonths", year: "repeat.everyYears" }[repeat.unit];
  const simple = { day: "repeat.daily", week: "repeat.weekly", month: "repeat.monthly", year: "repeat.yearly" }[repeat.unit];
  let text = repeat.every === 1 ? t(simple) : tn(key, repeat.every);
  if (repeat.unit === "week" && repeat.days?.length) {
    const names = dayNames();
    text += `: ${repeat.days.map((d) => names[d]).join(", ")}`;
  }
  return text;
}

// ---- 画面の切り替え ----
function setView(view, { keepSearch = false } = {}) {
  flushDetail();
  if (!SMART_VIEWS.includes(view) && !model.lists.has(view)) view = "myday";
  app.view = view;
  app.selected = null;
  app.doneLimit = 200;
  if (!keepSearch) {
    app.search = "";
    $("search").value = "";
  }
  saveSettings({ view });
  document.body.classList.remove("side-open");
  renderAll();
  $("tasks").scrollTop = 0;
}

// タスクを選んで右側に詳細を出す (id が null なら閉じる)。
// focus: キーボードで開いたときは、詳細の題名へ移る。詳細の中から閉じたときは、元の行へ戻る
function select(id, { focus = false } = {}) {
  flushDetail();
  const previous = app.selected;
  const wasInside = $("detail").contains(document.activeElement);
  app.selected = id;
  renderTasks();
  renderDetail();
  if (id && focus) $("detail").querySelector('[data-focus="title"]')?.focus();
  else if (!id && previous && wasInside) $("tasks").querySelector(`.task[data-id="${previous}"]`)?.focus();
}

// 詳細の入力欄に、まだ保存していない文字があれば保存する
// (欄を離れないまま、画面を切り替えたりアプリを閉じたりしたときに、打った文字が消えないように)
function flushDetail() {
  const panel = $("detail");
  const el = document.activeElement;
  const key = el?.dataset?.focus;
  const task = key && panel.contains(el) ? model.tasks.get(panel.dataset.id) : null;
  if (!task) return;
  const tidy = (text) => text.replace(/\s+/g, " ").trim();
  if (key === "title") {
    if (tidy(el.value) && tidy(el.value) !== task.title) model.updateTask(task.id, { title: el.value });
  } else if (key === "notes") {
    if (el.value !== task.notes) model.updateTask(task.id, { notes: el.value });
  } else if (key.startsWith("step-")) {
    const step = task.steps.find((s) => `step-${s.id}` === key);
    if (step && tidy(el.value) && tidy(el.value) !== step.title) model.updateStep(task.id, step.id, { title: el.value });
  }
}

// 「元に戻す」付きのお知らせ。出したあと 1 分間は、Ctrl+Z でも元に戻せる
let lastUndo = null;
function undoToast(message, run) {
  const entry = {
    at: Date.now(),
    run: () => {
      if (lastUndo === entry) lastUndo = null;
      entry.el?.remove();
      run();
    },
  };
  entry.el = toast(message, { action: { label: t("common.undo"), run: entry.run } });
  lastUndo = entry;
}

function openTask(id) {
  const task = model.tasks.get(id);
  if (!task) return;
  if (app.view !== task.listId) setView(task.listId);
  select(id);
}

// ---- 操作 ----
function toggleDone(id) {
  const task = model.tasks.get(id);
  if (!task) return;
  const wasDone = task.done;
  const next = model.toggleDone(id);
  if (next) toast(t("task.nextCreated", { date: fmtDay(next.due) }));
  else if (!wasDone && app.view === "myday" && !app.search) {
    const { groups, done } = model.view("myday");
    if (!groups[0].tasks.length && done.length >= 3) toast(t("task.completedAll"));
  }
}

function deleteTask(id) {
  const removed = model.deleteTask(id);
  if (!removed) return;
  if (app.selected === id) app.selected = null;
  renderDetail();
  undoToast(t("task.deleted"), () => model.restoreTask(removed));
}

function toggleMyDay(task) {
  model.updateTask(task.id, { myDay: task.myDay === model.today() ? "" : model.today() });
}

// この画面で、手で並べ替えられるか (リストの中で「自分の順番」にしているときだけ)
function canReorder() {
  return model.lists.has(app.view) && !app.search.trim() && (app.settings.sort[app.view] || "manual") === "manual";
}

async function newList() {
  if (!license.pro && model.customLists().length >= FREE_LISTS) {
    showUpgrade(ctx, "lists");
    return;
  }
  const name = await promptDialog({ title: t("list.newTitle"), label: t("list.nameLabel"), ok: t("list.create") });
  if (!name) return;
  const list = model.addList(name);
  setView(list.id);
  $("add-input").focus();
}

async function deleteList(id) {
  const list = model.lists.get(id);
  if (!list || id === INBOX) return;
  const count = model.tasksOf(id).length;
  const ok = await confirmDialog({
    title: t("list.deleteTitle", { name: list.name }),
    message: count ? tn("list.deleteText", count) : t("list.deleteEmpty"),
    yes: t("list.delete"), danger: true,
  });
  if (!ok) return;
  const removed = model.deleteList(id);
  if (app.view === id) setView(INBOX);
  undoToast(t("list.deleted", { name: list.name }), () => model.restoreList(removed));
}

function setListColor(id, color) {
  if (!license.pro && color) {
    showUpgrade(ctx, "color");
    return;
  }
  model.updateList(id, { color });
}

function listMenuItems(id) {
  const list = model.lists.get(id);
  const custom = id !== INBOX;
  const done = model.tasksOf(id).filter((task) => task.done).length;
  return [
    custom && {
      label: t("list.rename"), icon: "pencil",
      run: async () => {
        const name = await promptDialog({ title: t("list.rename"), label: t("list.nameLabel"), value: list.name, ok: t("common.save") });
        if (name) model.updateList(id, { name });
      },
    },
    { label: t("list.print"), icon: "print", pro: !license.pro, run: () => printView(id) },
    done > 0 && {
      label: t("list.clearDone"), icon: "trash",
      run: () => {
        const removed = model.clearCompleted(id);
        undoToast(tn("list.cleared", removed.length), () => model.restoreTasks(removed));
      },
    },
    custom && "-",
    custom && {
      swatches: LIST_COLORS, value: list.color || "", title: (color) => (color ? `${t("list.color")}: ${color}` : t("list.colorDefault")),
      pick: (color) => setListColor(id, color),
    },
    custom && "-",
    custom && { label: t("list.delete"), icon: "trash", danger: true, run: () => deleteList(id) },
  ];
}

function taskMenu(event, task) {
  event.preventDefault();
  const today = model.today();
  const lists = [model.lists.get(INBOX), ...model.customLists()].filter((l) => l.id !== task.listId);
  const at = { x: event.clientX, y: event.clientY };
  const reorder = canReorder() && !task.done;
  const siblings = reorder ? model.view(app.view).groups[0].tasks : [];
  const index = siblings.findIndex((s) => s.id === task.id);
  showMenu([
    { label: t(task.myDay === today ? "task.removeMyDay" : "task.addMyDay"), icon: "sun", run: () => toggleMyDay(task) },
    { label: t(task.important ? "task.unmarkImportant" : "task.markImportant"), icon: "star", run: () => model.updateTask(task.id, { important: !task.important }) },
    { label: t(task.done ? "task.markNotDone" : "task.markDone"), icon: "done", run: () => toggleDone(task.id) },
    "-",
    { label: t("task.dueToday"), icon: "calendar", run: () => model.updateTask(task.id, { due: today }) },
    { label: t("task.dueTomorrow"), icon: "calendar", run: () => model.updateTask(task.id, { due: addDays(today, 1) }) },
    task.due && { label: t("task.removeDue"), icon: "x", run: () => model.updateTask(task.id, { due: "" }) },
    "-",
    reorder && index > 0 && { label: t("task.moveUp"), icon: "up", run: () => model.moveTask(task.id, siblings[index - 1].id) },
    reorder && index >= 0 && index < siblings.length - 1 && { label: t("task.moveDown"), icon: "down", run: () => model.moveTask(task.id, siblings[index + 1].id, true) },
    lists.length > 0 && {
      label: t("task.moveTo"), icon: "list",
      run: () => showMenu(lists.map((l) => ({ label: listName(l), icon: l.id === INBOX ? "home" : "list", run: () => model.updateTask(task.id, { listId: l.id }) })), at),
    },
    "-",
    { label: t("task.delete"), icon: "trash", danger: true, run: () => deleteTask(task.id) },
  ], at);
}

// ---- ドラッグ (タスクの並べ替え、タスクを別のリストへ、リストの並べ替え) ----
let dragging = null; // { kind: "task" | "list", id }

function clearDropMarks() {
  for (const el of document.querySelectorAll(".drop-before, .drop-after, .drop-into")) el.classList.remove("drop-before", "drop-after", "drop-into");
}

function dropSide(event, el) {
  const rect = el.getBoundingClientRect();
  return event.clientY > rect.top + rect.height / 2;
}

// ---- 左の一覧 ----
function renderSidebar() {
  const counts = model.counts();
  const item = (view) => {
    const info = viewInfo(view);
    const custom = info.list && view !== INBOX;
    const acceptsTask = !!info.list || view === "myday" || view === "important";
    return h("button", {
      class: `nav-item c-${info.list?.color || "default"}${app.view === view && !app.search ? " current" : ""}`,
      dataset: { view }, draggable: custom || null, "aria-current": app.view === view ? "page" : null,
      onclick: () => setView(view),
      oncontextmenu: info.list
        ? (event) => {
          event.preventDefault();
          showMenu(listMenuItems(view), { x: event.clientX, y: event.clientY });
        }
        : null,
      ondragstart: custom
        ? (event) => {
          dragging = { kind: "list", id: view };
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", info.title);
        }
        : null,
      ondragend: () => {
        dragging = null;
        clearDropMarks();
      },
      ondragover: (event) => {
        if (!dragging) return;
        if (dragging.kind === "task" && acceptsTask) {
          event.preventDefault();
          clearDropMarks();
          event.currentTarget.classList.add("drop-into");
        } else if (dragging.kind === "list" && custom && dragging.id !== view) {
          event.preventDefault();
          clearDropMarks();
          event.currentTarget.classList.add(dropSide(event, event.currentTarget) ? "drop-after" : "drop-before");
        }
      },
      ondragleave: (event) => event.currentTarget.classList.remove("drop-before", "drop-after", "drop-into"),
      ondrop: (event) => {
        if (!dragging) return;
        event.preventDefault();
        const after = dropSide(event, event.currentTarget);
        clearDropMarks();
        if (dragging.kind === "list") model.moveList(dragging.id, view, after);
        else if (view === "myday") model.updateTask(dragging.id, { myDay: model.today() });
        else if (view === "important") model.updateTask(dragging.id, { important: true });
        else model.updateTask(dragging.id, { listId: view });
        dragging = null;
      },
    },
    h("span", { class: "nav-icon" }, icon(info.icon)),
    h("span", { class: "nav-label" }, info.title),
    counts[view] ? h("span", { class: "nav-count" }, counts[view]) : null);
  };
  $("nav").replaceChildren(
    ...SMART_VIEWS.map(item), item(INBOX),
    h("hr"),
    ...model.customLists().map((l) => item(l.id)),
  );
}

// ---- 上の見出し ----
function renderHead() {
  const searching = !!app.search.trim();
  const info = viewInfo(app.view);
  const sortKey = app.settings.sort[app.view] || "";
  const hasManual = app.view === "myday" || !!info.list;
  const sortItems = [
    { key: "", label: t(hasManual ? "sort.manual" : "sort.default") },
    { key: "importance", label: t("sort.importance") },
    { key: "due", label: t("sort.due") },
    { key: "alpha", label: t("sort.alpha") },
    { key: "created", label: t("sort.created") },
  ].map((s) => ({
    label: s.label, checked: sortKey === s.key,
    run: () => {
      saveSettings({ sort: { ...app.settings.sort, [app.view]: s.key } });
      renderAll();
    },
  }));

  const hidden = !!app.settings.hideDone[app.view];
  const moreItems = [
    (app.view === "myday" || info.list) && {
      label: t(hidden ? "list.showDone" : "list.hideDone"), icon: "done",
      run: () => {
        saveSettings({ hideDone: { ...app.settings.hideDone, [app.view]: !hidden } });
        renderAll();
      },
    },
    ...(info.list ? listMenuItems(app.view) : [{ label: t("list.print"), icon: "print", pro: !license.pro, run: () => printView(app.view) }]),
  ];

  let sub = "";
  if (!searching && app.view === "myday") sub = new Intl.DateTimeFormat(lang(), { weekday: "long", month: "long", day: "numeric" }).format(model.now());
  setChildren($("head"),
    h("button", { class: "icon-button side-toggle", "aria-label": t("side.menu"), title: t("side.menu"), onclick: () => document.body.classList.toggle("side-open") }, icon("menu")),
    h("div", { class: "titles" },
      h("h1", null, searching ? t("search.title", { q: app.search.trim() }) : info.title),
      sub ? h("p", { class: "sub" }, sub) : null),
    searching ? null : h("div", { class: "head-actions" },
      app.view === "completed" ? null : h("button", { class: "icon-button", "aria-label": t("sort.title"), title: t("sort.title"), onclick: (event) => showMenu(sortItems, { anchor: event.currentTarget }) }, icon("sort")),
      h("button", { class: "icon-button", "aria-label": t("list.options"), title: t("list.options"), onclick: (event) => showMenu(moreItems, { anchor: event.currentTarget }) }, icon("more"))),
  );
  $("main").className = `c-${info.list?.color || "default"}`;
  $("add-form").hidden = searching || app.view === "completed";
  document.title = searching ? APP_NAME : `${info.title} - ${APP_NAME}`;
}

// ---- お知らせの帯 (タスクの一覧の上) ----
function renderBanner() {
  const nodes = [];
  if (db.failed && !app.demo) nodes.push(h("div", { class: "banner error", role: "alert" }, h("span", null, t("banner.storage"))));
  if (license.pro && backup.state === "ask") {
    nodes.push(h("div", { class: "banner" }, h("span", null, t("banner.backupAsk")),
      h("button", { class: "button small", onclick: async () => {
        if (await backup.resume().catch(() => false)) scheduleBackup(0);
        renderBanner();
      } }, t("banner.backupResume"))));
  } else if (license.pro && backup.state === "error") {
    nodes.push(h("div", { class: "banner error" }, h("span", null, t("banner.backupError")),
      h("button", { class: "button small", onclick: () => openSettings(ctx) }, t("side.settings"))));
  }
  const suggestions = app.view === "myday" && !app.search.trim() ? model.suggestions() : [];
  if (suggestions.length) {
    nodes.push(h("div", { class: "banner" }, h("span", null, tn("suggest.text", suggestions.length)),
      h("button", { class: "button small primary", onclick: () => {
        for (const task of suggestions) model.updateTask(task.id, { myDay: model.today() });
      } }, t("suggest.add")),
      h("button", { class: "button small", onclick: () => setView("planned") }, t("suggest.review"))));
  }
  // バックアップの勧め: タスクが 10 件以上あり、自動バックアップを使っておらず、2 週間バックアップしていないとき (週に 1 回まで)
  const now = Date.now();
  const autoOn = license.pro && backup.state === "ok";
  const since = Math.max(app.settings.backupAt, app.settings.firstRun);
  if (!app.demo && !autoOn && model.tasks.size >= 10 && now - since > 14 * DAY && now - app.settings.nagAt > 7 * DAY) {
    nodes.push(h("div", { class: "banner" }, h("span", null, t("banner.nag")),
      h("button", { class: "button small primary", onclick: () => saveBackupFile(ctx) }, t("banner.nagButton")),
      h("button", { class: "button small", onclick: () => {
        saveSettings({ nagAt: Date.now() });
        renderBanner();
      } }, t("common.later"))));
  }
  $("banner").replaceChildren(...nodes);
}

// ---- タスクの一覧 ----
function taskMeta(task, { showList }) {
  const today = model.today();
  const parts = [];
  const part = (cls, iconName, text, title) => parts.push(h("span", { class: `meta ${cls}`, title: title || null }, iconName ? icon(iconName) : null, text || null));
  if (showList) part("meta-list", null, listName(model.lists.get(task.listId)));
  if (task.myDay === today && app.view !== "myday") part("meta-myday", "sun", t("view.myday"));
  if (task.steps.length) part("meta-steps", "steps", t("task.steps", { done: task.steps.filter((s) => s.done).length, total: task.steps.length }));
  if (task.due) part(`meta-due${!task.done && task.due < today ? " overdue" : ""}${task.due === today ? " today" : ""}`, "calendar", fmtDay(task.due));
  if (task.repeat) part("meta-icon", "repeat", "", `${t("task.repeats")}: ${fmtRepeat(task.repeat)}`);
  if (task.remind && !task.done) part("meta-remind", "bell", task.remind.slice(0, 10) === today ? fmtTime(task.remind) : fmtDay(task.remind.slice(0, 10)));
  if (task.notes) part("meta-icon", "note", "", t("task.hasNote"));
  return parts;
}

function taskRow(task, options) {
  const meta = taskMeta(task, options);
  return h("div", {
    class: `task${task.done ? " done" : ""}${task.id === app.selected ? " selected" : ""}`,
    dataset: { id: task.id }, role: "listitem", tabIndex: 0, draggable: true,
    onclick: () => select(task.id),
    oncontextmenu: (event) => taskMenu(event, task),
    onkeydown: (event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") select(task.id, { focus: true });
      else if (event.key === "Delete") deleteTask(task.id);
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const rows = [...$("tasks").querySelectorAll(".task")];
        rows[rows.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
      } else return;
      event.preventDefault();
    },
    ondragstart: (event) => {
      dragging = { kind: "task", id: task.id };
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", task.title);
    },
    ondragend: () => {
      dragging = null;
      clearDropMarks();
    },
    ondragover: (event) => {
      if (dragging?.kind !== "task" || dragging.id === task.id || !canReorder() || task.done || model.tasks.get(dragging.id)?.done) return;
      event.preventDefault();
      clearDropMarks();
      event.currentTarget.classList.add(dropSide(event, event.currentTarget) ? "drop-after" : "drop-before");
    },
    ondrop: (event) => {
      if (dragging?.kind !== "task" || !canReorder()) return;
      event.preventDefault();
      const after = dropSide(event, event.currentTarget);
      clearDropMarks();
      model.moveTask(dragging.id, task.id, after);
      dragging = null;
    },
  },
  h("button", {
    class: "check", role: "checkbox", "aria-checked": String(task.done), title: t(task.done ? "task.markNotDone" : "task.markDone"), "aria-label": t(task.done ? "task.markNotDone" : "task.markDone"),
    onclick: (event) => {
      event.stopPropagation();
      toggleDone(task.id);
    },
  }, icon("check")),
  h("div", { class: "task-body" },
    h("div", { class: "task-title" }, task.title),
    meta.length ? h("div", { class: "task-meta" }, meta) : null),
  h("button", {
    class: `star${task.important ? " on" : ""}`, "aria-pressed": String(task.important), title: t(task.important ? "task.unmarkImportant" : "task.markImportant"), "aria-label": t(task.important ? "task.unmarkImportant" : "task.markImportant"),
    onclick: (event) => {
      event.stopPropagation();
      model.updateTask(task.id, { important: !task.important });
    },
  }, icon("star", { filled: task.important })));
}

function emptyState() {
  if (app.search.trim()) return h("div", { class: "empty" }, h("p", null, t("empty.search")));
  const key = SMART_VIEWS.includes(app.view) ? app.view : "list";
  const nodes = [h("div", { class: "empty-icon" }, icon(viewInfo(app.view).icon)), h("p", null, t(`empty.${key}`))];
  if (app.view === "myday") nodes.push(h("p", { class: "hint" }, t("empty.mydayHint")));
  // 初めて開いたとき (タスクが 1 件も無い) は、取り込みへの入口を出す
  if (model.tasks.size === 0 && (app.view === "myday" || app.view === INBOX)) {
    nodes.push(h("div", { class: "welcome" },
      h("strong", null, t("welcome.title")), h("span", null, t("welcome.text")),
      h("button", { class: "button primary", onclick: () => openImport(ctx) }, icon("import"), t("welcome.button"))));
  }
  return h("div", { class: "empty" }, nodes);
}

function renderTasks() {
  const box = $("tasks");
  // 並べ直しても、キーボードで選んでいた行を見失わないようにする
  const active = document.activeElement;
  const focusId = box.contains(active) ? active.closest(".task")?.dataset.id : null;
  const focusPart = focusId ? (active.classList.contains("check") ? ".check" : active.classList.contains("star") ? ".star" : "") : "";

  const searching = !!app.search.trim();
  const { groups, done } = model.view(app.view, { search: app.search, sort: app.settings.sort[app.view] });
  const smart = searching || SMART_VIEWS.includes(app.view);
  const nodes = [];
  let open = 0;
  for (const group of groups) {
    open += group.tasks.length;
    const byList = group.key.startsWith("list:");
    if (group.key) {
      const title = byList ? listName(model.lists.get(group.key.slice(5))) : t(`group.${group.key}`);
      nodes.push(h("h2", { class: `group group-${byList ? "list" : group.key}` }, title, h("span", { class: "group-count" }, group.tasks.length)));
    }
    nodes.push(...group.tasks.map((task) => taskRow(task, { showList: smart && !byList })));
  }
  if (done.length) {
    const plain = app.view === "completed"; // この画面は完了済みだけなので、見出しを付けない
    const hidden = !plain && !searching && !!app.settings.hideDone[app.view];
    if (!plain) {
      nodes.push(h("button", {
        class: `done-head${hidden ? " closed" : ""}`, "aria-expanded": String(!hidden),
        onclick: () => {
          saveSettings({ hideDone: { ...app.settings.hideDone, [app.view]: !hidden } });
          renderTasks();
        },
      }, icon("chevron"), t("group.done"), h("span", { class: "group-count" }, done.length)));
    }
    if (!hidden) {
      nodes.push(...done.slice(0, app.doneLimit).map((task) => taskRow(task, { showList: smart })));
      if (done.length > app.doneLimit) {
        nodes.push(h("button", { class: "button more-button", onclick: () => {
          app.doneLimit += 500;
          renderTasks();
        } }, t("tasks.showMore")));
      }
    }
  }
  if (!open && !done.length) nodes.push(emptyState());
  box.replaceChildren(...nodes);
  if (focusId) {
    const row = box.querySelector(`.task[data-id="${focusId}"]`);
    (focusPart ? row?.querySelector(focusPart) : row)?.focus();
  }
  renderBanner();
  updateBadge();
}

// ---- 右側の詳細 ----
function growTextarea(el) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight + 2}px`;
}

// 文字や日付を打ち込む欄
const EDITABLE = 'textarea, input[type="text"], input[type="date"], input[type="datetime-local"], input[type="number"]';
const CONTROLS = "button, input, select, textarea";
let detailStale = false; // 入力の途中だったので、詳細の描き直しを見送ってある (欄を離れたときに描き直す)
let detailEditing = null; // いま入力している欄 (入った / 出たの通知で覚える)
let detailForce = false; // 見送っていた描き直しを、次の 1 回は必ず行う

function renderDetail() {
  const panel = $("detail");
  const task = app.selected ? model.tasks.get(app.selected) : null;
  if (!task) {
    app.selected = null;
    detailStale = false;
    panel.hidden = true;
    panel.replaceChildren();
    document.body.classList.remove("detail-open");
    return;
  }
  const same = panel.dataset.id === task.id && !panel.hidden;
  const active = same && panel.contains(document.activeElement) ? document.activeElement : null;
  // 入力の途中では描き直さない。欄を作り直すと、日付の欄は打っている位置 (年・月・日のどこか) が先頭に戻って
  // 値が壊れ、メモは日本語入力の変換中の文字、元に戻す (Ctrl+Z) の履歴、スクロールの位置を失う。
  // (ステップを足す欄は、足したステップをすぐ見せるために描き直す。打っている文字とカーソルは下で戻す)
  // 入力中かどうかは、欄に入った / 出たの通知で覚えたもの (detailEditing) を先に見る。日付の欄は、年を打ち終えて
  // 月へ移る一瞬、「いま選ばれている部品」が欄の外になるので、それだけでは判断できない
  const editing = same && detailEditing && panel.contains(detailEditing) ? detailEditing : active?.matches(EDITABLE) ? active : null;
  if (editing && editing.dataset.focus !== "add-step" && !detailForce) {
    detailStale = true;
    return;
  }
  detailStale = false;
  detailForce = false;
  // 描き直しても、キーボードで選んでいた場所・打っている文字・スクロールの位置を保つ
  const keep = active
    ? {
      key: active.dataset.focus || "", index: [...panel.querySelectorAll(CONTROLS)].indexOf(active), tag: active.tagName,
      value: active.value, start: active.selectionStart, end: active.selectionEnd, text: active.matches('textarea, input[type="text"]'),
    }
    : null;
  const scrollTop = same ? panel.querySelector(".detail-scroll")?.scrollTop || 0 : 0;
  panel.dataset.id = task.id;
  const today = model.today();
  const update = (patch) => model.updateTask(task.id, patch);

  // 題名
  const title = h("textarea", {
    class: "detail-title", rows: 1, maxLength: 255, value: task.title, "aria-label": t("detail.title"), dataset: { focus: "title" },
    oninput: (event) => growTextarea(event.target),
    onkeydown: (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        flushDetail(); // 保存する。キーボードの位置はそのまま残す
      }
    },
    onchange: (event) => update({ title: event.target.value }),
  });

  // ステップ
  const steps = task.steps.map((step) => h("div", { class: `step${step.done ? " done" : ""}` },
    h("button", { class: "check small", role: "checkbox", "aria-checked": String(step.done), "aria-label": t(step.done ? "task.markNotDone" : "task.markDone"), dataset: { focus: `stepcheck-${step.id}` }, onclick: () => model.updateStep(task.id, step.id, { done: !step.done }) }, icon("check")),
    h("input", {
      type: "text", class: "step-input", value: step.title, maxLength: 255, "aria-label": t("detail.stepName"), dataset: { focus: `step-${step.id}` },
      onchange: (event) => (event.target.value.trim() ? model.updateStep(task.id, step.id, { title: event.target.value }) : model.deleteStep(task.id, step.id)),
      onkeydown: (event) => {
        if (event.key !== "Enter" || event.isComposing) return;
        if (event.target.value.trim()) flushDetail();
        else event.target.blur(); // 空にして Enter: ステップを消す
      },
    }),
    h("button", { class: "icon-button small", "aria-label": t("detail.deleteStep"), title: t("detail.deleteStep"), dataset: { focus: `stepdel-${step.id}` }, onclick: () => model.deleteStep(task.id, step.id) }, icon("x"))));
  const addStep = h("form", {
    class: "step add",
    onsubmit: (event) => {
      event.preventDefault();
      const input = event.target.querySelector("input");
      const value = input.value;
      input.value = "";
      model.addStep(task.id, value);
    },
  }, h("span", { class: "step-plus" }, icon("plus")),
  h("input", { type: "text", class: "step-input", maxLength: 255, placeholder: t(task.steps.length ? "detail.nextStep" : "detail.addStep"), "aria-label": t("detail.addStep"), dataset: { focus: "add-step" } }));

  // 今日の予定
  const inMyDay = task.myDay === today;
  const myDay = h("button", { class: `row-button${inMyDay ? " on" : ""}`, "aria-pressed": String(inMyDay), dataset: { focus: "myday" }, onclick: () => toggleMyDay(task) },
    icon("sun"), h("span", null, t(inMyDay ? "task.inMyDay" : "task.addMyDay")), inMyDay ? icon("x") : null);

  const chip = (key, label, run) => h("button", { class: "chip", type: "button", dataset: { focus: key }, onclick: run }, label);

  // 日付の欄。キーボードで打っている途中の値では保存しない:
  // ・年が 4 桁そろう前 (「2」と打った時点で、欄の値は 0002 年になる)
  // ・消して打ち直している間の空 (ここで期日を消すと、繰り返しの設定まで消える)。空は、少し待つか、欄を離れたときに保存する
  const dateInput = (props, current, commit) => {
    let timer = 0;
    const apply = (el) => {
      clearTimeout(timer);
      if (!el.isConnected || el.value === current() || (el.value && el.value < "1900")) return;
      commit(el.value);
    };
    return h("input", {
      ...props,
      onchange: (event) => {
        const el = event.target;
        clearTimeout(timer);
        if (el.value) apply(el);
        else timer = setTimeout(() => apply(el), 1500);
      },
      onblur: (event) => {
        apply(event.target);
        if (event.target.value !== current()) detailStale = true; // 保存しなかった値を、元の表示に戻す
      },
    });
  };
  const nextMonday = addDays(today, ((8 - weekday(today)) % 7) || 7);

  // 通知
  const remindAt = (date, hour) => `${date}T${String(hour).padStart(2, "0")}:00`;
  const laterToday = () => {
    const at = model.now();
    at.setHours(at.getHours() + 3, 0, 0, 0);
    return ymdhm(at);
  };
  const setRemind = (value) => {
    update({ remind: value });
    if (!value) return;
    // 通知を止めてある場合は、アプリの中にしか出ないことを 1 度だけ知らせる
    if ("Notification" in window && Notification.permission === "denied") {
      if (!app.deniedShown) toast(t("remind.denied"), { ms: 9000 });
      app.deniedShown = true;
    } else askNotifications();
  };
  const remind = h("div", { class: "field" },
    h("label", { class: "field-label", for: "detail-remind" }, icon("bell"), t("detail.remind")),
    h("div", { class: "field-row" },
      dateInput({ type: "datetime-local", id: "detail-remind", class: "date-input", max: "9999-12-31T23:59", value: task.remind, dataset: { focus: "remind" } }, () => task.remind, setRemind),
      task.remind ? h("button", { class: "icon-button small", "aria-label": t("detail.clear"), title: t("detail.clear"), dataset: { focus: "remind-clear" }, onclick: () => setRemind("") }, icon("x")) : null),
    task.remind ? null : h("div", { class: "chips" },
      model.now().getHours() < 20 ? chip("remind-later", t("detail.laterToday"), () => setRemind(laterToday())) : null,
      chip("remind-tomorrow", t("detail.tomorrow"), () => setRemind(remindAt(addDays(today, 1), 9))),
      chip("remind-week", t("detail.nextWeek"), () => setRemind(remindAt(nextMonday, 9)))));

  // 期日
  const due = h("div", { class: "field" },
    h("label", { class: "field-label", for: "detail-due" }, icon("calendar"), t("detail.due")),
    h("div", { class: "field-row" },
      dateInput({ type: "date", id: "detail-due", class: `date-input${!task.done && task.due && task.due < today ? " overdue" : ""}`, max: "9999-12-31", value: task.due, dataset: { focus: "due" } }, () => task.due, (value) => update({ due: value })),
      task.due ? h("button", { class: "icon-button small", "aria-label": t("detail.clear"), title: t("detail.clear"), dataset: { focus: "due-clear" }, onclick: () => update({ due: "" }) }, icon("x")) : null),
    task.due ? null : h("div", { class: "chips" },
      chip("due-today", t("detail.today"), () => update({ due: today })),
      chip("due-tomorrow", t("detail.tomorrow"), () => update({ due: addDays(today, 1) })),
      chip("due-week", t("detail.nextWeek"), () => update({ due: nextMonday }))));

  // 繰り返し
  const repeat = task.repeat;
  const preset = !repeat ? "never"
    : isWeekdays(repeat) ? "weekdays"
      : repeat.every === 1 && !(repeat.days?.length) ? { day: "daily", week: "weekly", month: "monthly", year: "yearly" }[repeat.unit]
        : "custom";
  const custom = preset === "custom" || panel.dataset.custom === task.id;
  const base = task.due || today;
  const setRepeat = (value) => {
    if (!value) panel.dataset.custom = "";
    update({ repeat: value && (value.unit === "month" || value.unit === "year") ? { ...value, anchor: parseYmd(base).getDate() } : value });
  };
  const presets = {
    never: null, daily: { unit: "day", every: 1 }, weekdays: { unit: "week", every: 1, days: [1, 2, 3, 4, 5] },
    weekly: { unit: "week", every: 1 }, monthly: { unit: "month", every: 1 }, yearly: { unit: "year", every: 1 },
  };
  const names = dayNames();
  const repeatField = h("div", { class: "field" },
    h("label", { class: "field-label", for: "detail-repeat" }, icon("repeat"), t("detail.repeat")),
    h("select", {
      id: "detail-repeat", class: "select", dataset: { focus: "repeat" },
      onchange: (event) => {
        if (event.target.value === "custom") {
          panel.dataset.custom = task.id;
          setRepeat(repeat ? { ...repeat } : { unit: "week", every: 1, days: [weekday(base)] });
        } else {
          panel.dataset.custom = "";
          setRepeat(presets[event.target.value]);
        }
      },
    }, ["never", "daily", "weekdays", "weekly", "monthly", "yearly", "custom"].map((key) =>
      h("option", { value: key, selected: (custom ? "custom" : preset) === key }, t(`repeat.${key}`)))),
    custom && repeat ? h("div", { class: "repeat-custom" },
      h("span", null, t("repeat.every")),
      h("input", { type: "number", class: "number-input", min: 1, max: 999, value: repeat.every, "aria-label": t("repeat.every"), dataset: { focus: "every" }, onchange: (event) => setRepeat({ ...repeat, every: Math.max(1, Math.min(999, parseInt(event.target.value, 10) || 1)) }) }),
      h("select", { class: "select", "aria-label": t("detail.repeat"), dataset: { focus: "unit" }, onchange: (event) => {
        const next = { unit: event.target.value, every: repeat.every };
        if (next.unit === "week") next.days = [weekday(base)];
        setRepeat(next);
      } }, ["day", "week", "month", "year"].map((unit) => h("option", { value: unit, selected: repeat.unit === unit }, t(`repeat.unit.${unit}`)))),
      repeat.unit === "week" ? h("div", { class: "weekdays", role: "group", "aria-label": t("repeat.onDays") },
        [0, 1, 2, 3, 4, 5, 6].map((d) => {
          const on = (repeat.days || []).includes(d);
          return h("button", { class: `day${on ? " on" : ""}`, type: "button", "aria-pressed": String(on), dataset: { focus: `day-${d}` }, onclick: () => {
            const days = on ? repeat.days.filter((x) => x !== d) : [...(repeat.days || []), d].sort();
            setRepeat({ ...repeat, days: days.length ? days : undefined });
          } }, names[d]);
        })) : null) : null);

  // リスト
  const listField = h("div", { class: "field" },
    h("label", { class: "field-label", for: "detail-list" }, icon("list"), t("detail.list")),
    h("select", { id: "detail-list", class: "select", dataset: { focus: "list" }, onchange: (event) => update({ listId: event.target.value }) },
      [model.lists.get(INBOX), ...model.customLists()].map((l) => h("option", { value: l.id, selected: l.id === task.listId }, listName(l)))));

  // メモ
  let notesTimer = 0;
  const notes = h("textarea", {
    class: "notes", rows: 3, maxLength: 20000, value: task.notes, placeholder: t("detail.addNote"), "aria-label": t("detail.notes"), dataset: { focus: "notes" },
    oninput: (event) => {
      growTextarea(event.target);
      clearTimeout(notesTimer);
      notesTimer = setTimeout(() => update({ notes: event.target.value }), 600);
    },
    onchange: (event) => {
      clearTimeout(notesTimer);
      if (event.target.value !== task.notes) update({ notes: event.target.value });
    },
  });

  panel.replaceChildren(
    h("div", { class: "detail-scroll" },
      h("div", { class: `detail-head${task.done ? " done" : ""}` },
        h("button", { class: "check", role: "checkbox", "aria-checked": String(task.done), "aria-label": t(task.done ? "task.markNotDone" : "task.markDone"), dataset: { focus: "done" }, onclick: () => toggleDone(task.id) }, icon("check")),
        title,
        h("button", { class: `star${task.important ? " on" : ""}`, "aria-pressed": String(task.important), "aria-label": t(task.important ? "task.unmarkImportant" : "task.markImportant"), dataset: { focus: "star" }, onclick: () => update({ important: !task.important }) }, icon("star", { filled: task.important }))),
      h("div", { class: "steps" }, steps, addStep),
      h("div", { class: "card" }, myDay),
      h("div", { class: "card" }, remind, due, repeatField),
      h("div", { class: "card" }, listField),
      h("div", { class: "card" }, notes)),
    h("footer", { class: "detail-foot" },
      h("button", { class: "icon-button", "aria-label": t("detail.close"), title: t("detail.close"), dataset: { focus: "close" }, onclick: () => select(null) }, icon("chevron")),
      h("span", { class: "detail-date" }, task.done && task.completedAt ? t("detail.completed", { date: fmtStamp(task.completedAt) }) : t("detail.created", { date: fmtStamp(task.created) })),
      h("button", { class: "icon-button danger", "aria-label": t("task.delete"), title: t("task.delete"), dataset: { focus: "delete" }, onclick: () => deleteTask(task.id) }, icon("trash"))),
  );
  panel.hidden = false;
  document.body.classList.add("detail-open");
  growTextarea(title);
  growTextarea(notes);
  if (keep) {
    // 同じ部品があればそこへ。無くなっていれば (期日を入れて「今日」のボタンが消えた、など)、同じ並び順の部品へ
    const byIndex = panel.querySelectorAll(CONTROLS)[keep.index];
    const el = (keep.key && panel.querySelector(`[data-focus="${keep.key}"]`)) || (byIndex?.tagName === keep.tag ? byIndex : null);
    if (el) {
      const typed = keep.text && el.dataset.focus === keep.key;
      if (typed) el.value = keep.value;
      el.focus({ preventScroll: true });
      if (typed) el.setSelectionRange(keep.start, keep.end);
    }
  }
  panel.querySelector(".detail-scroll").scrollTop = scrollTop;
}

// ---- 通知 ----
async function askNotifications() {
  if (!("Notification" in window) || Notification.permission !== "default") return;
  const answer = await Notification.requestPermission().catch(() => "default");
  if (answer === "denied") toast(t("remind.denied"));
}

async function systemNotification(title, body, taskId) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const options = { body, icon: "icons/icon-192.png", tag: taskId || "still-to-do", data: { taskId } };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration?.active) {
      await registration.showNotification(title, options); // 押したときの動作は sw.js
      return;
    }
    const notification = new Notification(title, options);
    notification.onclick = () => {
      window.focus();
      if (taskId) openTask(taskId);
    };
  } catch {
    // 通知を出せなくても、アプリの中の表示は出ている
  }
}

function checkReminders() {
  const due = model.dueReminders();
  if (!due.length) return;
  for (const task of due) model.markReminded(task.id);
  for (const task of due.slice(0, 3)) {
    toast(t("remind.toast", { title: task.title }), { ms: 30000, action: { label: t("common.open"), run: () => openTask(task.id) } });
  }
  if (due.length <= 3) {
    for (const task of due) systemNotification(task.title, listName(model.lists.get(task.listId)), task.id);
  } else {
    systemNotification(t("remind.many", { n: due.length }), due.slice(0, 5).map((task) => task.title).join("\n"), "");
  }
  scheduleRender();
}

// アプリのアイコンに、期日が今日以前のタスクの数を出す
function updateBadge() {
  const count = app.demo ? 0 : model.dueCount();
  try {
    if (count) navigator.setAppBadge?.(count)?.catch?.(() => {});
    else navigator.clearAppBadge?.()?.catch?.(() => {});
  } catch {
    // 対応していない環境では出さないだけ
  }
}

// ---- 自動バックアップ ----
let backupTimer = 0;
function scheduleBackup(ms = 4000) {
  // 前回書けなかった場合 ("error"。フォルダーが一時的に見えなかった、など) も、次の変更でもう一度試す
  if (app.demo || !license.pro || (backup.state !== "ok" && backup.state !== "error")) return;
  // 中身が空のときは書かない (新しい PC でフォルダーを選んだ直後に、前の PC のバックアップを空で上書きしないため)
  if (!model.tasks.size) return;
  clearTimeout(backupTimer);
  backupTimer = setTimeout(async () => {
    const before = backup.state;
    await backup.write(JSON.stringify(model.exportAll(), null, 1), model.today());
    if (backup.state !== before) renderBanner();
  }, ms);
}

// ---- 印刷 ----
function printView(view) {
  if (!license.pro) {
    showUpgrade(ctx, "print");
    return;
  }
  const searching = view === app.view && !!app.search.trim();
  const { groups, done } = model.view(view, { search: searching ? app.search : "", sort: app.settings.sort[view] });
  const smart = SMART_VIEWS.includes(view);
  const item = (task) => h("li", { class: task.done ? "done" : "" },
    h("span", { class: "box" }, task.done ? "✓" : ""),
    h("div", null,
      h("div", { class: "print-title" }, task.title, task.important ? " ★" : ""),
      task.due || smart ? h("div", { class: "print-meta" }, [smart ? listName(model.lists.get(task.listId)) : "", task.due ? fmtDay(task.due) : ""].filter(Boolean).join(" · ")) : null,
      task.steps.length ? h("ul", { class: "print-steps" }, task.steps.map((s) => h("li", { class: s.done ? "done" : "" }, h("span", { class: "box small" }, s.done ? "✓" : ""), s.title))) : null,
      task.notes ? h("div", { class: "print-notes" }, task.notes) : null));
  const nodes = [h("h1", null, searching ? t("search.title", { q: app.search.trim() }) : viewInfo(view).title)];
  for (const group of groups) {
    if (!group.tasks.length) continue;
    if (group.key) nodes.push(h("h2", null, group.key.startsWith("list:") ? listName(model.lists.get(group.key.slice(5))) : t(`group.${group.key}`)));
    nodes.push(h("ul", null, group.tasks.map(item)));
  }
  const showDone = view === "completed" || (done.length && !app.settings.hideDone[view]);
  if (showDone && done.length) {
    if (view !== "completed") nodes.push(h("h2", null, t("group.done")));
    nodes.push(h("ul", null, done.slice(0, 500).map(item)));
  }
  nodes.push(h("p", { class: "print-foot" }, t("print.printed", { date: fmtStamp(Date.now()) })));
  $("print").replaceChildren(...nodes);
  window.print();
}

// ---- 全体 ----
function renderAll() {
  if (!SMART_VIEWS.includes(app.view) && !model.lists.has(app.view)) app.view = INBOX;
  $("search").placeholder = t("side.search");
  $("search").setAttribute("aria-label", t("side.search"));
  $("add-input").placeholder = t("add.placeholder");
  $("add-input").setAttribute("aria-label", t("add.placeholder"));
  $("add-button").title = t("add.button");
  $("add-button").setAttribute("aria-label", t("add.button"));
  $("new-list-label").textContent = t("side.newList");
  $("open-settings").title = t("side.settings");
  $("open-settings").setAttribute("aria-label", t("side.settings"));
  renderSidebar();
  renderHead();
  renderTasks();
  renderDetail();
}

// 中身が変わったあとの描き直し。ボタンを押している最中 (押して離すまで) とドラッグ中は、終わるまで待つ。
// 押した部品が離す前に作り直されると、クリックにならないため
// (入力欄に打ったあと別のボタンを押すと、欄を離れた瞬間に保存 → 描き直し、となってこれが起きる)
let renderQueued = false;
let renderWaiting = false;
let pointerDown = false;
let waitTimer = 0;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  queueMicrotask(() => {
    renderQueued = false;
    clearTimeout(waitTimer);
    if (pointerDown || dragging) {
      renderWaiting = true;
      // 離した合図が届かないこともある (選択肢の一覧など、別の窓の上で離したとき)。少し待っても来なければ描き直す
      waitTimer = setTimeout(() => {
        pointerDown = false;
        scheduleRender();
      }, 1500);
      return;
    }
    renderWaiting = false;
    renderAll();
    scheduleBackup();
  });
}
function releasePointer() {
  pointerDown = false;
  if (renderWaiting) setTimeout(scheduleRender, 0); // クリックの処理が済んでから
}

// dialogs.js から使うもの
const ctx = {
  app,
  get model() {
    return model;
  },
  saveSettings, applyTheme, renderAll, renderBanner, setView, listName, fmtStamp, scheduleBackup,
  async changeLang(code) {
    saveSettings({ lang: code });
    await setLang(pickLang(code));
    renderAll();
  },
};

async function boot() {
  app.demo = params.has("demo");
  db.onError = () => model && renderBanner();
  await db.open();
  const saved = await db.loadAll();
  if (app.demo) {
    // 画面の見本用。保存しているものには触らず、見本のデータだけで動かす
    const { demoData } = await import("./demo.js");
    model = new Model({ ...demoData(new Date()) });
  } else {
    model = new Model({ lists: saved.lists, tasks: saved.tasks, store: db });
  }
  Object.assign(app.settings, saved.meta.settings || {});
  if (!app.settings.firstRun) saveSettings({ firstRun: Date.now() });
  await setLang(pickLang(params.get("lang") || app.settings.lang));
  if (params.get("theme")) app.settings.theme = params.get("theme");
  applyTheme();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  app.view = params.get("view") || app.settings.view;

  // 画面の操作
  $("add-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $("add-input");
    const today = model.today();
    const props = app.view === "myday" ? { myDay: today } : app.view === "important" ? { important: true } : app.view === "planned" ? { due: today } : {};
    const task = model.addTask(model.lists.has(app.view) ? app.view : INBOX, input.value, props);
    if (task || !input.value.trim()) input.value = "";
  });
  $("search").addEventListener("input", (event) => {
    app.search = event.target.value;
    app.selected = null;
    renderAll();
  });
  $("open-settings").append(icon("gear"));
  $("new-list").addEventListener("click", newList);
  $("open-settings").addEventListener("click", () => openSettings(ctx));
  $("scrim").addEventListener("click", () => {
    document.body.classList.remove("side-open");
    if (app.selected) select(null);
  });
  document.addEventListener("keydown", (event) => {
    const typing = event.target.matches?.("input, textarea, select");
    const inDialog = !!document.querySelector("dialog[open]");
    if (event.key === "Escape" && !inDialog) {
      if (app.selected) select(null);
      else if (app.search) {
        app.search = "";
        $("search").value = "";
        renderAll();
      }
      return;
    }
    if (inDialog) return;
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === "n") {
      event.preventDefault();
      if ($("add-form").hidden) setView(INBOX);
      $("add-input").focus();
    } else if ((ctrl && event.key.toLowerCase() === "f") || (event.key === "/" && !typing)) {
      event.preventDefault();
      document.body.classList.add("side-open");
      $("search").focus();
      $("search").select();
    } else if (ctrl && event.key.toLowerCase() === "p") {
      event.preventDefault();
      printView(app.view);
    } else if (ctrl && !event.shiftKey && event.key.toLowerCase() === "z" && !typing && lastUndo && Date.now() - lastUndo.at < 60000) {
      event.preventDefault();
      lastUndo.run();
    }
  });
  // 後ろの画面をスクロールしたらメニューを閉じる (メニューの中のスクロールでは閉じない)
  window.addEventListener("scroll", (event) => event.target.closest?.(".menu") || closeMenu(), true);
  window.addEventListener("resize", closeMenu);

  // 押している最中は描き直しを待つ (scheduleRender を参照)
  document.addEventListener("pointerdown", () => (pointerDown = true), true);
  for (const type of ["pointerup", "pointercancel", "dragend", "drop"]) document.addEventListener(type, () => setTimeout(releasePointer, 0), true);
  document.addEventListener("pointermove", (event) => pointerDown && event.buttons === 0 && releasePointer(), true);
  window.addEventListener("blur", releasePointer);
  // 選択肢の一覧から選んだときは、離した合図が届かないことがある。選んだ時点で押し終わりとして扱う
  document.addEventListener("change", (event) => event.target.matches?.("select") && releasePointer(), true);
  // 詳細のどの欄に入力しているかを覚える。入力の途中で見送った描き直しは、欄を離れたときに行う
  // (別のウィンドウへ切り替えただけのときは、戻ってきて続きを打てるように、まだ描き直さない)
  $("detail").addEventListener("focusin", (event) => (detailEditing = event.target.matches(EDITABLE) ? event.target : null));
  $("detail").addEventListener("focusout", (event) => {
    if (event.target === detailEditing) detailEditing = null;
    setTimeout(() => {
      if (!detailStale || !document.hasFocus()) return;
      detailForce = true;
      scheduleRender();
    }, 0);
  });
  // 欄を離れないままアプリを閉じたり、後ろに回したりしても、打った文字を残す
  window.addEventListener("pagehide", flushDetail);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flushDetail());

  model.onChange(scheduleRender);
  renderAll();
  if (params.has("new")) $("add-input").focus();

  // Store (購入済みか) と自動バックアップは、画面を出したあとで確かめる。
  // 自動バックアップの準備は Store の返事を待たない (Store につながらなくても、購入済みならすぐ使えるように)
  const backupReady = backup.init(saved.meta.backupDir).then(() => {
    renderBanner();
    scheduleBackup(0);
  });
  license.init().then(async () => {
    await backupReady;
    renderAll();
    scheduleBackup(0);
  });

  // 通知と、日付が変わったときの描き直し
  let shownDay = model.today();
  const tick = () => {
    if (model.today() !== shownDay) {
      shownDay = model.today();
      scheduleRender();
    }
    checkReminders();
  };
  setInterval(tick, 15000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && tick());
  window.addEventListener("focus", tick);
  setTimeout(tick, 1500);

  // 通知を押したとき (sw.js から届く)
  navigator.serviceWorker?.addEventListener("message", (event) => {
    if (event.data?.type === "open-task" && event.data.id) openTask(event.data.id);
  });

  // オフラインでも起動できるようにする。開発中 (この PC) は、直したファイルがすぐ反映されるように使わない (?sw=1 で確認できる)
  if ("serviceWorker" in navigator && (!isLocal || params.has("sw"))) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  // Microsoft のサインイン画面から戻ってきたところなら、取り込みを続ける
  handleSignInReturn(ctx);

  window.__app = { app, model, license, backup, db, ctx }; // 確認用
}

boot();
