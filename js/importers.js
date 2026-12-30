// ほかのアプリやファイルからの取り込み。どれも、次の共通の形に直して返す (実際に足すのは model.js の importData)。
//   { lists: [{ name, inbox?, tasks: [{ title, notes, done, completedAt, important, due, remind, repeat, steps, created }] }],
//     warnings: [取り込めなかったものの説明用のコード] }
// 画面に依存しない (node でそのまま試験できる)。
import { isYmd, ymd, ymdhm } from "./dates.js";
import { normalizeBackup } from "./model.js";

const pad = (n) => String(n).padStart(2, "0");

// ---- 形式の判定 ----
// "backup" (このアプリのバックアップ) / "graph" (Microsoft の形式の JSON) / "ics" / "csv" / "text"
// .json なのに JSON として読めないもの (途中で切れたバックアップなど) は "broken"。
// それをテキストとして読むと、中身の 1 行 1 行がタスクになってしまうので、読めないと知らせる
export function detectFormat(fileName, text) {
  const head = text.replace(/^\uFEFF/, "").trimStart();
  const ext = (fileName.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  if (head.startsWith("{") || head.startsWith("[")) {
    try {
      const data = JSON.parse(head);
      if (data && data.app === "still-to-do") return "backup";
      return "graph";
    } catch {
      return ext === "json" ? "broken" : "text";
    }
  }
  if (ext === "json") return "broken";
  if (/^BEGIN:VCALENDAR/i.test(head) || /^BEGIN:VTODO/im.test(head) || ext === "ics") return "ics";
  if (ext === "csv" || ext === "tsv") return "csv";
  if (ext === "txt" || ext === "md") return "text";
  // 拡張子で分からないとき: 1 行目が区切り文字で 2 列以上に分かれ、見出しらしい語があれば CSV
  const first = head.split(/\r?\n/, 1)[0];
  const cells = parseCsv(first)[0] || [];
  if (cells.length >= 2 && cells.some((c) => ALIASES.title.includes(norm(c)))) return "csv";
  return "text";
}

// ---- このアプリのバックアップ ----
export function fromBackup(text) {
  const raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (!raw || raw.app !== "still-to-do" || !Array.isArray(raw.tasks)) throw new Error("not-backup");
  // 手で書き換えたファイルなどで項目が欠けていても動くように、先に形を整える
  const data = { ...raw, ...normalizeBackup(raw) };
  const lists = data.lists.map((l) => ({
    name: l.name, inbox: l.id === "inbox", color: l.color || "",
    tasks: data.tasks.filter((t) => t.listId === l.id).sort((a, b) => a.order - b.order),
  }));
  const known = new Set(data.lists.map((l) => l.id));
  const orphans = data.tasks.filter((t) => !known.has(t.listId));
  if (orphans.length) lists.push({ name: "", inbox: true, tasks: orphans });
  return { lists, warnings: [], backup: data };
}

// Microsoft To Do の「リストを印刷」は、期日を行の末尾に「… Due Mon, November 30」の形で出す (英語表示のとき)。
// その形を読んで { title, due } に分ける。年は書かれていないので、曜日が合い、今日にいちばん近い年にする。
// 読めなければ null
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function splitPrintedDue(line, today) {
  const near = line.match(/^(.*\S)\s+Due\s+(Today|Tomorrow|Yesterday)$/i);
  if (near) {
    const offset = { today: 0, tomorrow: 1, yesterday: -1 }[near[2].toLowerCase()];
    const date = new Date(`${today}T12:00`);
    date.setDate(date.getDate() + offset);
    return { title: near[1], due: ymd(date) };
  }
  const m = line.match(/^(.*\S)\s+Due\s+(?:([A-Za-z]{3})[a-z]*\.?,?\s+)?([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
  if (!m) return null;
  const month = MONTHS.indexOf(m[3].toLowerCase());
  const day = +m[4];
  const wanted = m[2] ? WEEKDAYS.indexOf(m[2].toLowerCase()) : -1;
  if (month < 0 || (m[2] && wanted < 0)) return null;
  const thisYear = +today.slice(0, 4);
  const years = m[5] ? [+m[5]] : [thisYear, thisYear + 1, thisYear - 1, thisYear + 2, thisYear - 2];
  const base = new Date(`${today}T12:00`).getTime();
  let best = null;
  for (const year of years) {
    const text = `${year}-${pad(month + 1)}-${pad(day)}`;
    if (!isYmd(text)) continue;
    const date = new Date(`${text}T12:00`);
    if (wanted >= 0 && date.getDay() !== wanted && !m[5]) continue;
    const distance = Math.abs(date.getTime() - base);
    if (!best || distance < best.distance) best = { text, distance };
  }
  return best ? { title: m[1], due: best.text } : null;
}

// ---- テキスト (1 行に 1 タスク) ----
// ・「# 名前」の行はリスト名。「- [x] 題名」「* 題名」などの記号は外す
// ・「1. 題名」「2. 題名」と続く番号も外す。番号が続いていない行 (「15. März Zahnarzt」など) は、題名の一部として残す
// ・字下げした行は、直前のタスクのステップ。全部の行が同じだけ字下げされている場合 (メールなどからの貼り付け) は、その分を無いものとして読む
// ・行の末尾の「 (!)」は重要、「 (due 2027-01-05)」は期日 (このアプリが書き出したテキストの形)
// ・today ("YYYY-MM-DD") を渡すと、行の末尾の「Due Mon, November 30」を期日として読む
const NUMBERED = /^(\d{1,3})[.)]\s+/;

export function fromText(text, fallbackList = "", { today = "" } = {}) {
  const lists = [];
  let list = null;
  let task = null;
  const useList = (name) => {
    list = lists.find((l) => l.name === name);
    if (!list) lists.push((list = { name, tasks: [] }));
  };
  const width = (line) => line.match(/^[ \t]*/)[0].replace(/\t/g, "    ").length;
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  const margin = Math.min(...rows.filter((line) => !/^\s*#{1,6}\s/.test(line)).map(width));
  const isIndented = (line) => width(line) - (Number.isFinite(margin) ? margin : 0) >= 2;
  // 番号を外す行: 1 で始まって 2 が続く行と、その続き (字下げした行と、していない行は別々に数える)
  const numbered = new Set();
  for (const level of [false, true]) {
    const items = rows.map((line, index) => ({ index, n: isIndented(line) === level ? +(line.trim().match(NUMBERED)?.[1] ?? NaN) : NaN })).filter((item) => !Number.isNaN(item.n));
    items.forEach((item, i) => {
      const starts = item.n === 1 && items[i + 1]?.n === 2;
      const continues = i > 0 && numbered.has(items[i - 1].index) && item.n === items[i - 1].n + 1;
      if (starts || continues) numbered.add(item.index);
    });
  }
  for (const [index, raw] of rows.entries()) {
    const heading = raw.match(/^\s*#{1,6}\s+(.+?)(?:\s+#+)?\s*$/);
    if (heading) {
      useList(heading[1].trim());
      task = null;
      continue;
    }
    const indented = isIndented(raw);
    let body = raw.trim();
    let done = false;
    const box = body.match(/^(?:[-*+•·]\s+)?\[( |x|X)\]\s*(.*)$/);
    if (box) {
      done = box[1] !== " ";
      body = box[2];
    } else {
      const mark = body.match(/^([☐□◻○]|[☑☒✓✔✅])\s*(.*)$/u);
      if (mark) {
        done = !"☐□◻○".includes(mark[1]);
        body = mark[2];
      } else {
        body = body.replace(/^[-*+•·]\s+/, "");
        if (numbered.has(index)) body = body.replace(NUMBERED, "");
      }
    }
    body = body.trim();
    if (!body) continue;
    if (!list) useList(fallbackList);
    if (indented && task) {
      task.steps.push({ title: body, done });
      continue;
    }
    // 書き出したテキストを読み戻せるように、末尾の「 (!)」(重要) と「 (due 2027-01-05)」を読む。
    // (「 !」だけでは重要にしない。フランス語では、ふつうの文でも「!」の前に空白を置くため)
    let important = false;
    let due = "";
    const dueMatch = body.match(/\s+\(due (\d{4}-\d{2}-\d{2})\)$/);
    if (dueMatch && isYmd(dueMatch[1])) {
      due = dueMatch[1];
      body = body.slice(0, dueMatch.index);
    }
    if (/\s\(!\)$/.test(body)) {
      important = true;
      body = body.replace(/\s+\(!\)$/, "");
    }
    const printed = !due && today ? splitPrintedDue(body, today) : null;
    if (printed) {
      body = printed.title;
      due = printed.due;
    }
    task = { title: body, done, important, due, steps: [] };
    list.tasks.push(task);
  }
  return { lists, warnings: [] };
}

// ---- CSV ----
// 区切り文字 (, ; タブ) は 1 行目から判定する。"" で囲んだ中の改行と区切り文字に対応
export function parseCsv(text) {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0];
  const count = (ch) => firstLine.split(ch).length - 1;
  const delimiter = count("\t") > count(",") && count("\t") >= count(";") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const norm = (text) => String(text).toLowerCase().replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();

// 見出しの名前から、どの列が何かを当てる (Outlook のタスクの CSV、このアプリの CSV、ほかの一般的な名前)
const ALIASES = {
  title: ["subject", "title", "task", "task name", "name", "content", "summary", "to do", "todo", "件名", "タイトル", "タスク", "betreff", "aufgabe", "titel", "objet", "titre", "tâche", "asunto", "título", "tarea", "oggetto", "titolo", "attività", "assunto", "tarefa", "제목", "작업"],
  notes: ["notes", "note", "body", "description", "details", "comment", "comments", "メモ", "本文", "notizen", "beschreibung", "remarques", "notas", "descripción", "descrição", "note aggiuntive", "메모"],
  list: ["list", "list name", "folder", "project", "category", "categories", "リスト", "分類項目", "liste", "kategorien", "lista", "catégories", "categorías", "categorie", "categorias", "목록", "범주"],
  due: ["due date", "due", "due on", "deadline", "end date", "期限", "期日", "fällig am", "fälligkeitsdatum", "échéance", "date d'échéance", "fecha de vencimiento", "vencimiento", "scadenza", "data di scadenza", "data de conclusão", "data de vencimento", "기한"],
  done: ["status", "completed", "complete", "done", "is completed", "checked", "state", "進捗状況", "完了", "erledigt", "état", "terminé", "estado", "stato", "상태"],
  completedAt: ["date completed", "completed date", "completed at", "completed on", "completion date", "完了日", "erledigt am", "date de fin", "fecha de finalización", "data completamento", "완료 날짜"],
  important: ["priority", "importance", "important", "starred", "flagged", "重要度", "優先度", "priorität", "wichtigkeit", "priorité", "importancia", "prioridad", "priorità", "prioridade", "importância", "우선 순위", "중요도"],
  remind: ["reminder", "reminder date", "remind", "remind at", "reminder date time", "アラーム日付", "erinnerung", "erinnerungsdatum", "rappel", "date de rappel", "recordatorio", "promemoria", "lembrete", "미리 알림"],
  remindTime: ["reminder time", "アラーム時刻", "erinnerungszeit", "heure de rappel", "hora del aviso", "ora promemoria", "hora do lembrete"],
  created: ["created", "created date", "created at", "date created", "creation date", "作成日"],
  repeat: ["repeat", "recurrence"],
  steps: ["steps", "subtasks", "checklist", "checklist items"],
};
export const CSV_FIELDS = Object.keys(ALIASES);

export function guessCsvMapping(header) {
  const mapping = {};
  const names = header.map(norm);
  for (const field of CSV_FIELDS) {
    const index = names.findIndex((n, i) => ALIASES[field].includes(n) && !Object.values(mapping).includes(i));
    mapping[field] = index;
  }
  return mapping;
}

const DONE_WORDS = ["completed", "complete", "done", "true", "yes", "y", "x", "1", "100", "100%", "checked", "finished", "closed", "erledigt", "terminé", "terminée", "completada", "completado", "completato", "completata", "concluída", "concluído", "완료", "완료됨", "完了"];
const HIGH_WORDS = ["high", "important", "true", "yes", "y", "1", "urgent", "hoch", "haute", "élevée", "alta", "高", "높음", "重要"];

// Microsoft の形式の期日から、「何日の予定か」を決める。
// Microsoft は、期日を「利用者の地域の 0 時」として世界共通の時刻 (UTC) で書き出す。この PC の時刻に直して 0 時ちょうどなら、その日。
// そうでなければ、別の地域で作られたもの (旅行中や、PC の地域の設定が違う) なので、12 時間足した UTC の日付にする
// (UTC-12 から UTC+12 までの地域の 0 時が、元の日付に戻る)。
// ほかのアプリの iCalendar や CSV の日時は「その時刻が期限」という意味なので、この決め方は使わず、この PC の時刻に直すだけにする
function dayOf(date) {
  if (date.getHours() === 0 && date.getMinutes() === 0) return ymd(date);
  return new Date(date.getTime() + 12 * 3600000).toISOString().slice(0, 10);
}

// 日付の文字列を読む。order は "mdy" か "dmy" (3/4/2027 のような書き方をどちらで読むか)。
// { date: "YYYY-MM-DD", time: "HH:MM" または "" } を返す。読めなければ null
export function parseDate(value, order = "mdy") {
  let text = String(value || "").trim();
  if (!text) return null;
  // 午前・午後の書き方をそろえる: 「p. m.」(スペイン語など) → PM、日付や時刻の前に置く「오후」「午後」→ 後ろの PM
  text = text.replace(/\b([ap])\.?\s?m\.?(?=$|[\s,])/i, (_, c) => `${c.toUpperCase()}M`);
  const early = /오전|午前|上午/.test(text);
  const late = /오후|午後|下午/.test(text);
  if (early || late) text = `${text.replace(/오전|午前|上午|오후|午後|下午/g, " ").replace(/\s+/g, " ").trim()} ${late ? "PM" : "AM"}`;
  const make = (y, m, d, hh, mm, ampm) => {
    if (y < 100) y += 2000;
    const date = `${y}-${pad(m)}-${pad(d)}`;
    if (!isYmd(date)) return null;
    let time = "";
    if (hh !== undefined && hh !== "") {
      let h = Number(hh);
      if (ampm && /p/i.test(ampm) && h < 12) h += 12;
      if (ampm && /a/i.test(ampm) && h === 12) h = 0;
      if (h <= 23 && Number(mm) <= 59) time = `${pad(h)}:${pad(Number(mm))}`;
    }
    return { date, time };
  };
  const clock = String.raw`(?:[T ,]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([AaPp]\.?[Mm]\.?)?)?`;
  // 時差つきの ISO 形式 (2027-01-05T09:00:00Z など) は、この PC の時刻に直す
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
    const date = new Date(text.replace(/(\.\d{3})\d+/, "$1"));
    if (!Number.isNaN(date.getTime())) return { date: ymd(date), time: ymdhm(date).slice(11) };
  }
  // 「2027. 1. 5.」(韓国語の表示) のように、区切りのあとに空白が入る書き方も読む
  let m = text.match(new RegExp(String.raw`^(\d{4})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{1,2})\.?` + clock));
  if (m) return make(+m[1], +m[2], +m[3], m[4], m[5], m[6]);
  m = text.match(new RegExp(String.raw`^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日` + clock));
  if (m) return make(+m[1], +m[2], +m[3], m[4], m[5], m[6]);
  m = text.match(new RegExp(String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})` + clock));
  if (m) return order === "dmy" ? make(+m[3], +m[2], +m[1], m[4], m[5], m[6]) : make(+m[3], +m[1], +m[2], m[4], m[5], m[6]);
  // 「Jan 5, 2027」「5 January 2027」のように月の名前 (英語) が入っている書き方
  if (/[a-z]{3}/i.test(text) && /\d{4}/.test(text)) {
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) {
      const hasTime = /\d{1,2}:\d{2}/.test(text);
      return { date: ymd(date), time: hasTime ? ymdhm(date).slice(11) : "" };
    }
  }
  return null;
}

// 列の中身から、日/月/年 か 月/日/年 かを当てる。決め手が無ければ "" を返す
export function guessDateOrder(values) {
  for (const value of values) {
    const m = String(value || "").trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (!m) continue;
    if (+m[1] > 12) return "dmy";
    if (+m[2] > 12) return "mdy";
  }
  return "";
}

// このアプリの CSV に書く繰り返しの表記 ("week/1/1,2,3,4,5" など)
export function repeatToCode(repeat) {
  if (!repeat) return "";
  return [repeat.unit, repeat.every || 1, ...(repeat.days?.length ? [repeat.days.join(",")] : [])].join("/");
}
export function repeatFromCode(code) {
  const m = String(code || "").trim().match(/^(day|week|month|year)\/(\d{1,3})(?:\/([\d,]+))?$/);
  if (!m) return null;
  const repeat = { unit: m[1], every: Math.max(1, +m[2]) };
  if (m[3]) repeat.days = m[3].split(",").map(Number).filter((d) => d >= 0 && d <= 6);
  return repeat;
}

// rows: parseCsv の結果 (1 行目が見出し)。mapping: { title: 列番号, … } (使わない項目は -1)
export function fromCsv(rows, mapping, { dateOrder = "mdy", fallbackList = "" } = {}) {
  const lists = [];
  const warnings = [];
  let badDates = 0;
  // 先頭の ' は、表計算ソフトに数式と読ませないために書き出しで付けたもの (exporters.js) なので外す
  const cell = (row, field) => (mapping[field] >= 0 ? String(row[mapping[field]] ?? "").trim().replace(/^'(?=[=+\-@])/, "") : "");
  for (const row of rows.slice(1)) {
    const title = cell(row, "title");
    if (!title) continue;
    const task = { title, notes: cell(row, "notes"), steps: [] };
    const status = norm(cell(row, "done"));
    const completed = parseDate(cell(row, "completedAt"), dateOrder);
    task.done = DONE_WORDS.includes(status) || !!completed;
    if (completed) task.completedAt = new Date(`${completed.date}T${completed.time || "12:00"}`).getTime();
    task.important = HIGH_WORDS.includes(norm(cell(row, "important")));
    const dueText = cell(row, "due");
    const due = parseDate(dueText, dateOrder);
    if (due) task.due = due.date;
    else if (dueText) badDates++;
    const remind = parseDate(cell(row, "remind"), dateOrder);
    if (remind) {
      const time = remind.time || parseDate(`2000-01-01 ${cell(row, "remindTime")}`)?.time || "09:00";
      task.remind = `${remind.date}T${time}`;
    }
    const created = parseDate(cell(row, "created"), dateOrder);
    if (created) task.created = new Date(`${created.date}T${created.time || "12:00"}`).getTime();
    task.repeat = repeatFromCode(cell(row, "repeat"));
    for (const line of cell(row, "steps").split(/\r?\n/)) {
      const m = line.trim().replace(/^'(?=[=+\-@])/, "").match(/^\[( |x|X)\]\s*(.+)$/);
      if (m) task.steps.push({ title: m[2], done: m[1] !== " " });
      else if (line.trim()) task.steps.push({ title: line.trim(), done: false });
    }
    // Outlook の「分類項目」のように ; で区切って複数入る列は、最初の 1 つをリスト名にする
    const name = cell(row, "list").split(";")[0].trim() || fallbackList;
    let list = lists.find((l) => l.name === name);
    if (!list) lists.push((list = { name, tasks: [] }));
    list.tasks.push(task);
  }
  if (badDates) warnings.push({ code: "bad-dates", count: badDates });
  return { lists, warnings };
}

// ---- iCalendar (.ics) の VTODO ----
// 前から順に 1 回で読む (「\n」を先に全部改行にすると、「C:\new」を表す「C:\\new」の後ろ半分まで改行になってしまう)
const icsUnescape = (text) => text.replace(/\\([\\,;nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));

function icsDate(value) {
  const m = String(value).match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
  if (!m) return null;
  if (m[7]) {
    const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
    return { date: ymd(date), time: ymdhm(date).slice(11), stamp: date.getTime() };
  }
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!isYmd(date)) return null;
  const time = m[4] ? `${m[4]}:${m[5]}` : "";
  return { date, time, stamp: new Date(`${date}T${time || "12:00"}`).getTime() };
}

const ICS_DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function icsRepeat(rule) {
  const parts = Object.fromEntries(rule.split(";").map((p) => p.split("=")));
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[parts.FREQ];
  if (!unit) return null;
  const repeat = { unit, every: Math.max(1, parseInt(parts.INTERVAL, 10) || 1) };
  if (unit === "week" && parts.BYDAY) {
    const days = parts.BYDAY.split(",").map((d) => ICS_DAYS.indexOf(d.slice(-2))).filter((d) => d >= 0);
    if (days.length) repeat.days = days.sort();
  }
  return repeat;
}

export function fromIcs(text, fallbackList = "") {
  // 長い行は、次の行の先頭に空白を置いて折り返されている。先に元に戻す
  const lines = text.replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const lists = [];
  let calendarName = "";
  let task = null;
  let inAlarm = false;
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const [name, ...params] = line.slice(0, colon).split(";");
    const key = name.toUpperCase();
    const value = line.slice(colon + 1);
    if (key === "X-WR-CALNAME" && !task) calendarName = icsUnescape(value).trim();
    else if (key === "BEGIN" && value.toUpperCase() === "VTODO") task = { title: "", notes: "", steps: [], _list: "" };
    else if (key === "BEGIN" && value.toUpperCase() === "VALARM") inAlarm = true;
    else if (key === "END" && value.toUpperCase() === "VALARM") inAlarm = false;
    else if (key === "END" && value.toUpperCase() === "VTODO") {
      if (task && task.title) {
        const listName = task._list || calendarName || fallbackList;
        delete task._list;
        let list = lists.find((l) => l.name === listName);
        if (!list) lists.push((list = { name: listName, tasks: [] }));
        list.tasks.push(task);
      }
      task = null;
    } else if (task && inAlarm) {
      if (key === "TRIGGER" && params.some((p) => /VALUE=DATE-TIME/i.test(p))) {
        const at = icsDate(value);
        if (at) task.remind = `${at.date}T${at.time || "09:00"}`;
      }
    } else if (task) {
      if (key === "SUMMARY") task.title = icsUnescape(value).trim();
      else if (key === "DESCRIPTION") task.notes = icsUnescape(value).trim();
      else if (key === "DUE") task.due = icsDate(value)?.date || "";
      else if (key === "STATUS") task.done = task.done || value.toUpperCase() === "COMPLETED";
      else if (key === "COMPLETED") {
        task.done = true;
        task.completedAt = icsDate(value)?.stamp || 0;
      } else if (key === "PERCENT-COMPLETE") task.done = task.done || value.trim() === "100";
      else if (key === "PRIORITY") task.important = +value >= 1 && +value <= 4;
      else if (key === "CATEGORIES") task._list = icsUnescape(value.split(/(?<!\\),/)[0]).trim();
      else if (key === "RRULE") task.repeat = icsRepeat(value);
      else if (key === "CREATED") task.created = icsDate(value)?.stamp || undefined;
    }
  }
  return { lists, warnings: [] };
}

// ---- Microsoft の形式 (Microsoft Graph の To Do の JSON) ----
// { lists: [{ displayName, wellknownListName, tasks: [ todoTask… ] }] } または { value: [同じ] } を受け取る。
// graph.js が Microsoft アカウントから読んだ結果もこの形にして渡す。
// 参考: https://learn.microsoft.com/graph/api/resources/todotask
function graphDate(value) {
  if (!value || !value.dateTime) return null;
  const raw = String(value.dateTime).replace(/(\.\d{3})\d+/, "$1");
  if (!value.timeZone || value.timeZone === "UTC") {
    // UTC で入っている。期日は「利用者の地域の 0 時」を UTC に直した値なので、この PC の時刻に戻すと元の日付になる
    // (別の地域で作られたタスクの期日は day を使う。dayOf を参照)
    const date = new Date(/Z$/.test(raw) ? raw : `${raw}Z`);
    if (Number.isNaN(date.getTime())) return null;
    return { date: ymd(date), time: ymdhm(date).slice(11), stamp: date.getTime(), day: dayOf(date) };
  }
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (!m || !isYmd(m[1])) return null;
  return { date: m[1], time: m[2], stamp: new Date(`${m[1]}T${m[2]}`).getTime() };
}

const GRAPH_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function graphRepeat(recurrence, warnings) {
  const pattern = recurrence?.pattern;
  if (!pattern) return null;
  const every = Math.max(1, pattern.interval || 1);
  switch (pattern.type) {
    case "daily":
      return { unit: "day", every };
    case "weekly": {
      const days = (pattern.daysOfWeek || []).map((d) => GRAPH_DAYS.indexOf(String(d).toLowerCase())).filter((d) => d >= 0).sort();
      return days.length ? { unit: "week", every, days } : { unit: "week", every };
    }
    case "absoluteMonthly":
      return { unit: "month", every, ...(pattern.dayOfMonth ? { anchor: pattern.dayOfMonth } : {}) };
    case "absoluteYearly":
      return { unit: "year", every };
    case "relativeMonthly": // 「毎月第 2 火曜」など。この形の繰り返しは無いので、毎月の同じ日にする
      warnings.relative = (warnings.relative || 0) + 1;
      return { unit: "month", every };
    case "relativeYearly":
      warnings.relative = (warnings.relative || 0) + 1;
      return { unit: "year", every };
    default:
      return null;
  }
}

function htmlToText(html) {
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function fromGraph(input) {
  const data = typeof input === "string" ? JSON.parse(input.replace(/^\uFEFF/, "")) : input;
  const source = Array.isArray(data) ? data : data.lists || data.value;
  if (!Array.isArray(source)) throw new Error("not-graph");
  const counts = {};
  const lists = [];
  for (const entry of source) {
    // リストの配列ではなく、タスクの配列だけが入っている場合もある
    const isList = "displayName" in entry || Array.isArray(entry.tasks);
    const items = isList ? entry.tasks?.value || entry.tasks || [] : [entry];
    const name = isList ? entry.displayName || "" : "";
    let list = lists.find((l) => l.name === name);
    if (!list) lists.push((list = { name, inbox: entry.wellknownListName === "defaultList", tasks: [] }));
    for (const item of items) {
      if (!item || !item.title) continue;
      const due = graphDate(item.dueDateTime);
      const remind = item.isReminderOn === false ? null : graphDate(item.reminderDateTime);
      const completed = graphDate(item.completedDateTime);
      const body = item.body?.content || "";
      const task = {
        title: item.title,
        notes: item.body?.contentType === "html" ? htmlToText(body) : String(body).trim(),
        done: item.status === "completed",
        completedAt: completed?.stamp || 0,
        important: item.importance === "high",
        due: due?.day || due?.date || "",
        remind: remind ? `${remind.date}T${remind.time || "09:00"}` : "",
        repeat: graphRepeat(item.recurrence, counts),
        steps: (item.checklistItems?.value || item.checklistItems || []).map((s) => ({ title: s.displayName || "", done: !!s.isChecked })),
        created: item.createdDateTime ? new Date(item.createdDateTime).getTime() || undefined : undefined,
      };
      // 繰り返しは期日が要る。期日が無い場合は繰り返しの開始日を使う
      if (task.repeat && !task.due) task.due = isYmd(item.recurrence?.range?.startDate || "") ? item.recurrence.range.startDate : "";
      if (item.hasAttachments) counts.attachments = (counts.attachments || 0) + 1;
      list.tasks.push(task);
    }
  }
  const warnings = Object.entries(counts).map(([code, count]) => ({ code, count }));
  return { lists: lists.filter((l) => l.tasks.length || l.name), warnings };
}

// 取り込む前に画面に出す件数
export function summarize(data) {
  const tasks = data.lists.flatMap((l) => l.tasks);
  return {
    lists: data.lists.filter((l) => l.tasks.length).length,
    tasks: tasks.length,
    done: tasks.filter((t) => t.done).length,
    steps: tasks.reduce((n, t) => n + (t.steps?.length || 0), 0),
  };
}
