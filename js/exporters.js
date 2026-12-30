// 書き出し。どれも文字列を返す (ファイルへの保存は main.js)。画面に依存しない。
import { repeatToCode } from "./importers.js";

const pad = (n) => String(n).padStart(2, "0");

// model.exportAll() の結果を、リストごとに並べ直す
function grouped(data, listName) {
  return data.lists.map((list) => ({
    name: listName(list),
    tasks: data.tasks.filter((t) => t.listId === list.id).sort((a, b) => a.done - b.done || a.order - b.order),
  }));
}

export function toBackup(data) {
  return JSON.stringify(data, null, 1);
}

// CSV。Excel で文字化けしないように、先頭に BOM を付ける。取り込み (importers.js) でそのまま読み戻せる
export function toCsv(data, listName) {
  const quote = (value) => {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  // 題名やメモが = + - @ で始まると、表計算ソフトが数式として実行してしまう。先頭に ' を付けて文字として読ませる
  // (取り込みでは外す)
  const safe = (value) => (/^[=+\-@\t\r]/.test(String(value ?? "")) ? `'${value}` : value);
  const stamp = (ms) => {
    if (!ms) return "";
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const rows = [["List", "Title", "Status", "Important", "Due date", "Reminder", "Repeat", "Steps", "Notes", "Created", "Date completed"]];
  for (const list of grouped(data, listName)) {
    for (const t of list.tasks) {
      rows.push([
        safe(list.name), safe(t.title), t.done ? "Completed" : "Not started", t.important ? "Yes" : "No", t.due,
        t.remind.replace("T", " "), repeatToCode(t.repeat),
        t.steps.map((s) => `[${s.done ? "x" : " "}] ${s.title}`).join("\n"),
        safe(t.notes), stamp(t.created), stamp(t.completedAt),
      ]);
    }
  }
  return "\uFEFF" + rows.map((r) => r.map(quote).join(",")).join("\r\n") + "\r\n";
}

// テキスト (Markdown のチェックリスト)。取り込みでそのまま読み戻せる
export function toMarkdown(data, listName) {
  const out = [];
  for (const list of grouped(data, listName)) {
    if (!list.tasks.length) continue;
    out.push(`# ${list.name}`, "");
    for (const t of list.tasks) {
      out.push(`- [${t.done ? "x" : " "}] ${t.title}${t.important ? " (!)" : ""}${t.due ? ` (due ${t.due})` : ""}`);
      for (const s of t.steps) out.push(`    - [${s.done ? "x" : " "}] ${s.title}`);
    }
    out.push("");
  }
  return out.join("\r\n");
}

// iCalendar (.ics)。ほかのカレンダーやタスクのアプリに渡す用
const ICS_DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

export function toIcs(data, listName, now = new Date()) {
  const escape = (text) => String(text).replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");
  const utc = (ms) => {
    const d = new Date(ms);
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  };
  // 1 行は 75 バイトまで。長い行は折り返して、続きの行の先頭に空白を置く (文字の途中では切らない)
  const encoder = new TextEncoder();
  const fold = (line) => {
    const parts = [];
    let current = "";
    let bytes = 0;
    for (const ch of line) {
      const size = encoder.encode(ch).length;
      if (bytes + size > (parts.length ? 74 : 75)) {
        parts.push(current);
        current = "";
        bytes = 0;
      }
      current += ch;
      bytes += size;
    }
    parts.push(current);
    return parts.join("\r\n ");
  };
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Still To Do//EN", "CALSCALE:GREGORIAN"];
  for (const list of grouped(data, listName)) {
    for (const t of list.tasks) {
      const notes = [t.notes, ...t.steps.map((s) => `- [${s.done ? "x" : " "}] ${s.title}`)].filter(Boolean).join("\n");
      lines.push("BEGIN:VTODO", `UID:${t.id}@still-to-do`, `DTSTAMP:${utc(now.getTime())}`, `CREATED:${utc(t.created)}`);
      lines.push(`SUMMARY:${escape(t.title)}`);
      if (notes) lines.push(`DESCRIPTION:${escape(notes)}`);
      if (list.name) lines.push(`CATEGORIES:${escape(list.name)}`);
      if (t.due) lines.push(`DUE;VALUE=DATE:${t.due.replace(/-/g, "")}`);
      if (t.important) lines.push("PRIORITY:1");
      if (t.done) lines.push("STATUS:COMPLETED", `COMPLETED:${utc(t.completedAt || now.getTime())}`, "PERCENT-COMPLETE:100");
      else lines.push("STATUS:NEEDS-ACTION");
      if (t.repeat && t.due) {
        const freq = { day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" }[t.repeat.unit];
        let rule = `RRULE:FREQ=${freq}`;
        if (t.repeat.every > 1) rule += `;INTERVAL=${t.repeat.every}`;
        if (t.repeat.unit === "week" && t.repeat.days?.length) rule += `;BYDAY=${t.repeat.days.map((d) => ICS_DAYS[d]).join(",")}`;
        lines.push(`DTSTART;VALUE=DATE:${t.due.replace(/-/g, "")}`, rule);
      }
      if (t.remind && !t.done) {
        const at = new Date(t.remind);
        lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escape(t.title)}`, `TRIGGER;VALUE=DATE-TIME:${utc(at.getTime())}`, "END:VALARM");
      }
      lines.push("END:VTODO");
    }
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
