// タスクとリストの中身と、その操作。画面にも保存先にも依存しない (node でそのまま試験できる)。
//
// リスト: { id, name, color, order, created }
// タスク: { id, listId, title, notes, done, completedAt, important, myDay, due, remind, reminded,
//           repeat, steps: [{ id, title, done }], order, created, modified }
//   myDay    「今日の予定」に入れた日 (YYYY-MM-DD)。その日の間だけ「今日の予定」に出る
//   due      期日 (YYYY-MM-DD)。無ければ ""
//   remind   通知する日時 (YYYY-MM-DDTHH:MM)。無ければ ""
//   reminded 通知を出し終えた remind の値 (同じ通知を 2 度出さないため)
//   repeat   繰り返し。dates.js の nextOccurrence を参照。無ければ null
//   repeated, nextId, nextDue  繰り返しのタスクを完了したときだけ付く (完了を取り消したときに元へ戻すための控え)
import { addDays, diffDays, isYmd, nextOccurrenceFrom, ymd, ymdhm } from "./dates.js";

export const INBOX = "inbox"; // 最初からある「Tasks」リスト。消せない
export const SMART_VIEWS = ["myday", "important", "planned", "all", "completed"];
export const LIST_COLORS = ["", "blue", "teal", "green", "amber", "red", "pink", "purple", "gray"];

const uid = () => crypto.randomUUID();
const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

export class Model {
  // store: { put(kind, record), remove(kind, id) } 保存先。省略すると保存しない
  constructor({ lists = [], tasks = [], store = null, now = () => new Date() } = {}) {
    this.lists = new Map(lists.map((l) => [l.id, l]));
    this.tasks = new Map(tasks.map((t) => [t.id, t]));
    this.store = store;
    this.now = now;
    this.listeners = [];
    if (!this.lists.has(INBOX)) this._putList({ id: INBOX, name: "", color: "", order: -1, created: this.now().getTime() });
  }

  // ---- 保存と通知 ----
  onChange(fn) {
    this.listeners.push(fn);
  }
  _emit() {
    for (const fn of this.listeners) fn();
  }
  _putList(list) {
    this.lists.set(list.id, list);
    this.store?.put("lists", list);
  }
  _putTask(task) {
    task.modified = this.now().getTime();
    this.tasks.set(task.id, task);
    this.store?.put("tasks", task);
  }
  today() {
    return ymd(this.now());
  }

  // ---- リスト ----
  customLists() {
    return [...this.lists.values()].filter((l) => l.id !== INBOX).sort((a, b) => a.order - b.order);
  }
  addList(name, props = {}) {
    const order = Math.max(0, ...this.customLists().map((l) => l.order + 1));
    const list = { id: uid(), name: clean(name), color: "", order, created: this.now().getTime(), ...props };
    this._putList(list);
    this._emit();
    return list;
  }
  updateList(id, patch) {
    const list = this.lists.get(id);
    if (!list) return;
    if ("name" in patch) patch = { ...patch, name: clean(patch.name) || list.name };
    Object.assign(list, patch);
    this._putList(list);
    this._emit();
  }
  // リストと中のタスクを消す。元に戻せるように、消したものを返す
  deleteList(id) {
    if (id === INBOX || !this.lists.has(id)) return null;
    const removed = { list: this.lists.get(id), tasks: this.tasksOf(id) };
    for (const task of removed.tasks) {
      this.tasks.delete(task.id);
      this.store?.remove("tasks", task.id);
    }
    this.lists.delete(id);
    this.store?.remove("lists", id);
    this._emit();
    return removed;
  }
  restoreList(removed) {
    this._putList(removed.list);
    for (const task of removed.tasks) this._putTask(task);
    this._emit();
  }
  // リストを target の前 (after なら後ろ) に並べ替える
  moveList(id, targetId, after = false) {
    const ordered = this.customLists().filter((l) => l.id !== id);
    const moving = this.lists.get(id);
    let index = ordered.findIndex((l) => l.id === targetId);
    if (!moving || index < 0) return;
    if (after) index++;
    ordered.splice(index, 0, moving);
    ordered.forEach((l, i) => {
      if (l.order !== i) {
        l.order = i;
        this._putList(l);
      }
    });
    this._emit();
  }

  // ---- タスク ----
  tasksOf(listId) {
    return [...this.tasks.values()].filter((t) => t.listId === listId);
  }
  addTask(listId, title, props = {}) {
    const name = clean(title);
    if (!name) return null;
    const target = this.lists.has(listId) ? listId : INBOX;
    // 新しいタスクはリストのいちばん上に入れる
    const order = Math.min(0, ...this.tasksOf(target).map((t) => t.order)) - 1;
    const created = this.now().getTime();
    const task = {
      id: uid(), listId: target, title: name, notes: "", done: false, completedAt: 0, important: false,
      myDay: "", due: "", remind: "", reminded: "", repeat: null, steps: [], order, created, modified: created,
      ...props,
    };
    this._putTask(task);
    this._emit();
    return task;
  }
  updateTask(id, patch) {
    const task = this.tasks.get(id);
    if (!task) return;
    if ("title" in patch) patch = { ...patch, title: clean(patch.title) || task.title };
    if ("listId" in patch && patch.listId !== task.listId) {
      if (!this.lists.has(patch.listId)) return;
      patch = { ...patch, order: Math.min(0, ...this.tasksOf(patch.listId).map((t) => t.order)) - 1 };
    }
    // 通知の日時を変えたら、もう一度通知できるようにする
    if ("remind" in patch && patch.remind !== task.remind) patch = { ...patch, reminded: "" };
    // 繰り返しは期日が要る。期日が無ければ今日から始める
    if (patch.repeat && !(patch.due ?? task.due)) patch = { ...patch, due: this.today() };
    if ("due" in patch && !patch.due && !("repeat" in patch)) patch = { ...patch, repeat: null };
    // 期日を別の日に変えたら、毎月・毎年の繰り返しの「何日か」もその日に合わせる (前の日付のまま繰り返さないように)
    const repeat = "repeat" in patch ? patch.repeat : task.repeat;
    const monthly = repeat && (repeat.unit === "month" || repeat.unit === "year");
    if (monthly && patch.due && patch.due !== task.due && !("repeat" in patch)) {
      patch = { ...patch, repeat: { ...repeat, anchor: Number(patch.due.slice(8, 10)) } };
    }
    Object.assign(task, patch);
    this._putTask(task);
    this._emit();
  }
  // 完了と未完了を切り替える。繰り返しのタスクを完了したときは、次の回のタスクを作って返す
  toggleDone(id) {
    const task = this.tasks.get(id);
    if (!task) return null;
    let next = null;
    if (task.done) {
      task.done = false;
      task.completedAt = 0;
      // 繰り返しのタスクの完了を取り消したとき: 完了で作った次の回のタスクがそのまま残っていれば消して、繰り返しを元に戻す
      // (押し間違いの取り消しで、同じタスクが 2 つになったり、繰り返しが外れたりしないように)。
      // 次の回のタスクに手を入れてあった場合は、それを残す (繰り返しはそちらが持っている)
      if (task.repeated) {
        const successor = this.tasks.get(task.nextId);
        const untouched = successor && !successor.done && successor.due === task.nextDue
          && successor.title === task.title && successor.notes === task.notes && successor.listId === task.listId
          && successor.steps.length === task.steps.length && successor.steps.every((s) => !s.done)
          && JSON.stringify(successor.repeat) === JSON.stringify(task.repeated);
        if (untouched) {
          this.tasks.delete(successor.id);
          this.store?.remove("tasks", successor.id);
        }
        if (untouched || !successor) task.repeat = task.repeated;
        delete task.repeated;
        delete task.nextId;
        delete task.nextDue;
      }
    } else {
      const now = this.now();
      if (task.repeat) {
        const from = task.due || this.today();
        const due = nextOccurrenceFrom(from, task.repeat, this.today());
        // 通知は、同じ時刻のまま日付だけ進める (日時として足すと、夏時間の切り替わりで時刻がずれる)
        const remind = task.remind ? addDays(task.remind.slice(0, 10), diffDays(from, due)) + task.remind.slice(10) : "";
        next = {
          ...task, id: uid(), due, remind, reminded: "", myDay: "", created: now.getTime(),
          steps: task.steps.map((s) => ({ ...s, id: uid(), done: false })),
        };
        task.repeated = task.repeat; // 完了を取り消したときに戻せるように覚えておく
        task.nextId = next.id;
        task.nextDue = next.due;
        task.repeat = null; // 完了した回は、もう繰り返さない
      }
      task.done = true;
      task.completedAt = now.getTime();
    }
    this._putTask(task);
    if (next) this._putTask(next);
    this._emit();
    return next;
  }
  deleteTask(id) {
    const task = this.tasks.get(id);
    if (!task) return null;
    this.tasks.delete(id);
    this.store?.remove("tasks", id);
    this._emit();
    return task;
  }
  restoreTask(task) {
    if (!this.lists.has(task.listId)) task.listId = INBOX;
    this._putTask(task);
    this._emit();
  }
  // 同じリストの中で、target の前 (after なら後ろ) に並べ替える
  moveTask(id, targetId, after = false) {
    const moving = this.tasks.get(id);
    const target = this.tasks.get(targetId);
    if (!moving || !target || moving.id === target.id || moving.listId !== target.listId) return;
    const ordered = this.tasksOf(moving.listId).filter((t) => t.id !== id).sort((a, b) => a.order - b.order);
    let index = ordered.findIndex((t) => t.id === targetId);
    if (after) index++;
    ordered.splice(index, 0, moving);
    ordered.forEach((t, i) => {
      if (t.order !== i) {
        t.order = i;
        this._putTask(t);
      }
    });
    this._emit();
  }
  clearCompleted(listId) {
    const removed = this.tasksOf(listId).filter((t) => t.done);
    for (const task of removed) {
      this.tasks.delete(task.id);
      this.store?.remove("tasks", task.id);
    }
    this._emit();
    return removed;
  }
  restoreTasks(tasks) {
    for (const task of tasks) {
      if (!this.lists.has(task.listId)) task.listId = INBOX;
      this._putTask(task);
    }
    this._emit();
  }

  // ---- ステップ ----
  addStep(id, title) {
    const task = this.tasks.get(id);
    const name = clean(title);
    if (!task || !name) return;
    task.steps = [...task.steps, { id: uid(), title: name, done: false }];
    this._putTask(task);
    this._emit();
  }
  updateStep(id, stepId, patch) {
    const task = this.tasks.get(id);
    if (!task) return;
    if ("title" in patch && !clean(patch.title)) return;
    task.steps = task.steps.map((s) => (s.id === stepId ? { ...s, ...patch, ...("title" in patch ? { title: clean(patch.title) } : {}) } : s));
    this._putTask(task);
    this._emit();
  }
  deleteStep(id, stepId) {
    const task = this.tasks.get(id);
    if (!task) return;
    task.steps = task.steps.filter((s) => s.id !== stepId);
    this._putTask(task);
    this._emit();
  }

  // ---- 表示 ----
  // 画面に出すタスクの並び。{ groups: [{ key, tasks }], done: [完了済み] } を返す
  //   view: "myday" | "important" | "planned" | "all" | "completed" | リストの ID
  //   sort: "manual" | "importance" | "due" | "alpha" | "created"
  view(view, { search = "", sort = "" } = {}) {
    const today = this.today();
    const all = [...this.tasks.values()];
    const byOrder = (a, b) => a.order - b.order || a.created - b.created;
    const byDue = (a, b) => (a.due || "9999").localeCompare(b.due || "9999") || byOrder(a, b);
    const sorters = {
      manual: byOrder,
      importance: (a, b) => b.important - a.important || byOrder(a, b),
      due: byDue,
      alpha: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }) || byOrder(a, b),
      created: (a, b) => b.created - a.created,
    };
    const sorter = sorters[sort] || (view === "planned" ? byDue : view === "myday" || view === "all" || this.lists.has(view) ? byOrder : sorters.created);
    const byDone = (a, b) => b.completedAt - a.completedAt;

    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      const hit = (t) => {
        const text = [t.title, t.notes, ...t.steps.map((s) => s.title)].join("\n").toLowerCase();
        return words.every((w) => text.includes(w));
      };
      const found = all.filter(hit);
      return { groups: [{ key: "", tasks: found.filter((t) => !t.done).sort(sorter) }], done: found.filter((t) => t.done).sort(byDone) };
    }

    let open = [];
    let done = [];
    let groups = null;
    if (view === "myday") {
      const mine = all.filter((t) => t.myDay === today);
      open = mine.filter((t) => !t.done);
      done = mine.filter((t) => t.done);
    } else if (view === "important") {
      open = all.filter((t) => t.important && !t.done);
    } else if (view === "planned") {
      const planned = all.filter((t) => t.due && !t.done).sort(sorter);
      const bucket = (t) => {
        if (t.due < today) return "overdue";
        if (t.due === today) return "today";
        if (t.due === addDays(today, 1)) return "tomorrow";
        if (t.due <= addDays(today, 7)) return "week";
        return "later";
      };
      groups = ["overdue", "today", "tomorrow", "week", "later"]
        .map((key) => ({ key, tasks: planned.filter((t) => bucket(t) === key) }))
        .filter((g) => g.tasks.length);
    } else if (view === "all") {
      const lists = [this.lists.get(INBOX), ...this.customLists()];
      groups = lists
        .map((l) => ({ key: `list:${l.id}`, tasks: all.filter((t) => t.listId === l.id && !t.done).sort(sorter) }))
        .filter((g) => g.tasks.length);
    } else if (view === "completed") {
      done = all.filter((t) => t.done);
    } else {
      const mine = all.filter((t) => t.listId === view);
      open = mine.filter((t) => !t.done);
      done = mine.filter((t) => t.done);
    }
    return { groups: groups || [{ key: "", tasks: open.sort(sorter) }], done: done.sort(byDone) };
  }

  // 左の一覧に出す件数 (未完了の数)
  counts() {
    const today = this.today();
    const counts = { myday: 0, important: 0, planned: 0, all: 0 };
    for (const id of this.lists.keys()) counts[id] = 0;
    for (const t of this.tasks.values()) {
      if (t.done) continue;
      counts.all++;
      counts[t.listId] = (counts[t.listId] || 0) + 1;
      if (t.myDay === today) counts.myday++;
      if (t.important) counts.important++;
      if (t.due) counts.planned++;
    }
    return counts;
  }

  // 期日が今日以前で、まだ「今日の予定」に入っていないタスク (今日の予定の画面で「追加しますか」と出す)
  suggestions() {
    const today = this.today();
    return [...this.tasks.values()]
      .filter((t) => !t.done && t.due && t.due <= today && t.myDay !== today)
      .sort((a, b) => a.due.localeCompare(b.due) || a.order - b.order);
  }

  // 期日が今日以前の未完了の数 (アプリのアイコンに出す数字)
  dueCount() {
    const today = this.today();
    let n = 0;
    for (const t of this.tasks.values()) if (!t.done && t.due && t.due <= today) n++;
    return n;
  }

  // 通知の時刻になったタスク。呼んだ側が通知を出したあと markReminded を呼ぶ
  dueReminders() {
    const now = ymdhm(this.now());
    return [...this.tasks.values()].filter((t) => !t.done && t.remind && t.remind <= now && t.reminded !== t.remind);
  }
  markReminded(id) {
    const task = this.tasks.get(id);
    if (!task) return;
    task.reminded = task.remind;
    this._putTask(task);
  }

  // ---- 取り込みと書き出し ----
  // 全部をそのまま書き出す (バックアップ)
  exportAll() {
    return {
      app: "still-to-do",
      version: 1,
      exported: this.now().toISOString(),
      lists: [this.lists.get(INBOX), ...this.customLists()].map((l) => ({ ...l })),
      tasks: [...this.tasks.values()].map((t) => ({ ...t })),
    };
  }

  // 取り込み。data = { lists: [{ name, inbox?, color?, tasks: [{ title, … }] }] } (importers.js が作る形)
  // 同じ名前のリストがあればそこへ足す。取り込む前からそのリストに同じ題名・期日のタスクがあれば飛ばす
  // (同じファイルを 2 回取り込んでも増えないように。取り込んだあとで完了にしたタスクも、もう一度は入らない)。
  // 1 つのファイルの中に同じ題名のタスクが複数あるのは、別々のタスクとしてそのまま入れる。
  // { lists, tasks, skipped } を返す
  importData(data, { inboxNames = [] } = {}) {
    const stats = { lists: 0, tasks: 0, skipped: 0 };
    const key = (t) => `${clean(t.title).toLowerCase()}|${t.due || ""}`;
    const inboxSet = new Set(["tasks", ...inboxNames.map((n) => n.toLowerCase())]);
    const byName = new Map(this.customLists().map((l) => [l.name.toLowerCase(), l]));
    let stamp = this.now().getTime();
    for (const source of data.lists || []) {
      const name = clean(source.name);
      let list;
      if (source.inbox || !name || inboxSet.has(name.toLowerCase())) list = this.lists.get(INBOX);
      else list = byName.get(name.toLowerCase());
      if (!list) {
        const order = Math.max(0, ...this.customLists().map((l) => l.order + 1));
        list = { id: uid(), name, color: LIST_COLORS.includes(source.color) ? source.color : "", order, created: stamp };
        this._putList(list);
        byName.set(name.toLowerCase(), list);
        stats.lists++;
      }
      const existing = new Set(this.tasksOf(list.id).map(key));
      let order = Math.max(-1, ...this.tasksOf(list.id).map((t) => t.order)) + 1;
      for (const item of source.tasks || []) {
        const title = clean(item.title);
        if (!title) continue;
        const task = {
          id: uid(), listId: list.id, title, notes: String(item.notes || "").trim(),
          done: !!item.done, completedAt: item.done ? item.completedAt || stamp : 0,
          important: !!item.important, myDay: "", due: item.due || "", remind: item.remind || "", reminded: "",
          repeat: item.due && item.repeat ? item.repeat : null,
          steps: (item.steps || []).filter((s) => clean(s.title)).map((s) => ({ id: uid(), title: clean(s.title), done: !!s.done })),
          order: order++, created: item.created || stamp, modified: stamp,
        };
        // 過ぎた時刻の通知は、取り込んだ直後にまとめて鳴らさない
        if (task.remind && task.remind <= ymdhm(this.now())) task.reminded = task.remind;
        if (existing.has(key(task))) {
          stats.skipped++;
          continue;
        }
        this.tasks.set(task.id, task);
        this.store?.put("tasks", task);
        stats.tasks++;
        stamp++;
      }
    }
    this._emit();
    return stats;
  }

  // バックアップから元に戻す (今の中身を全部入れ替える)。
  // 先に中身を確かめて形を整える。バックアップとして読めなければ、今の中身には触らずにエラーにする
  replaceAll(backup) {
    const { lists, tasks } = normalizeBackup(backup, this.now().getTime());
    for (const id of this.tasks.keys()) this.store?.remove("tasks", id);
    for (const id of this.lists.keys()) this.store?.remove("lists", id);
    this.lists = new Map();
    this.tasks = new Map();
    for (const list of lists) this._putList(list);
    if (!this.lists.has(INBOX)) this._putList({ id: INBOX, name: "", color: "", order: -1, created: this.now().getTime() });
    for (const task of tasks) {
      if (!this.lists.has(task.listId)) task.listId = INBOX;
      this.tasks.set(task.id, task);
      this.store?.put("tasks", task);
    }
    this._emit();
  }
}

// バックアップの中身を確かめ、足りない項目を補って { lists, tasks } を返す。バックアップの形でなければエラー。
// (手で書き換えたファイルや、途中で切れたファイルを読んでも、アプリが動かなくならないようにする)
export function normalizeBackup(backup, stamp = Date.now()) {
  if (!backup || typeof backup !== "object" || !Array.isArray(backup.tasks)) throw new Error("not-backup");
  const text = (value) => (typeof value === "string" ? value : "");
  const number = (value, fallback) => (Number.isFinite(value) ? value : fallback);
  const ids = new Set();
  const freshId = (value) => {
    const id = typeof value === "string" && value && !ids.has(value) ? value : uid();
    ids.add(id);
    return id;
  };
  const lists = [];
  for (const [index, l] of (Array.isArray(backup.lists) ? backup.lists : []).entries()) {
    if (!l || typeof l !== "object" || typeof l.id !== "string" || !l.id || ids.has(l.id)) continue;
    if (l.id !== INBOX && !clean(l.name)) continue;
    ids.add(l.id);
    lists.push({ ...l, name: l.id === INBOX ? "" : clean(l.name), color: LIST_COLORS.includes(l.color) ? l.color : "", order: number(l.order, index), created: number(l.created, stamp) });
  }
  const tasks = [];
  for (const [index, t] of backup.tasks.entries()) {
    if (!t || typeof t !== "object" || !clean(t.title)) continue;
    const due = isYmd(text(t.due)) ? t.due : "";
    const remind = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text(t.remind)) && isYmd(t.remind.slice(0, 10)) ? t.remind : "";
    const repeat = t.repeat && typeof t.repeat === "object" && ["day", "week", "month", "year"].includes(t.repeat.unit) && due
      ? { ...t.repeat, every: Math.max(1, Math.floor(number(t.repeat.every, 1))) } : null;
    tasks.push({
      ...t,
      id: freshId(t.id), listId: text(t.listId) || INBOX, title: clean(t.title), notes: text(t.notes),
      done: !!t.done, completedAt: t.done ? number(t.completedAt, stamp) : 0, important: !!t.important,
      myDay: isYmd(text(t.myDay)) ? t.myDay : "", due, remind, reminded: text(t.reminded), repeat,
      steps: (Array.isArray(t.steps) ? t.steps : []).filter((st) => st && clean(st.title)).map((st) => ({ id: freshId(st.id), title: clean(st.title), done: !!st.done })),
      order: number(t.order, index), created: number(t.created, stamp), modified: number(t.modified, stamp),
    });
  }
  if (backup.tasks.length && !tasks.length) throw new Error("not-backup");
  return { lists, tasks };
}
