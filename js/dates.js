// 日付の計算。日付は "YYYY-MM-DD"、日時は "YYYY-MM-DDTHH:MM" の文字列で持つ (どちらもこの PC の時刻)。
// 文字列のまま持つのは、時差や夏時間で日付が 1 日ずれる事故を避けるため。

const pad = (n) => String(n).padStart(2, "0");

export function ymd(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function ymdhm(date) {
  return `${ymd(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function parseYmd(text) {
  const [y, m, d] = text.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function parseYmdhm(text) {
  const [date, time = "00:00"] = text.split("T");
  const [hh, mm] = time.split(":").map(Number);
  const result = parseYmd(date);
  result.setHours(hh, mm, 0, 0);
  return result;
}

// 正しい日付かどうか (2026-02-30 のような日付を取り込まないため)
export function isYmd(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  return ymd(parseYmd(text)) === text;
}

export function addDays(text, days) {
  const date = parseYmd(text);
  date.setDate(date.getDate() + days);
  return ymd(date);
}

// b が a の何日後か
export function diffDays(a, b) {
  const utc = (text) => {
    const [y, m, d] = text.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(b) - utc(a)) / 86400000);
}

export function weekday(text) {
  return parseYmd(text).getDay(); // 0 = 日曜
}

// 月を足す。31 日のように、足した先の月に無い日はその月の末日にする。
// anchor (元の「何日」) を渡すと、1/31 → 2/28 → 3/31 のように元の日に戻る
export function addMonths(text, months, anchor) {
  const [y, m, d] = text.split("-").map(Number);
  const first = new Date(y, m - 1 + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return ymd(new Date(first.getFullYear(), first.getMonth(), Math.min(anchor || d, last)));
}

// 繰り返しの次の日付。repeat = { unit: "day" | "week" | "month" | "year", every: 1 以上, days?: [曜日…], anchor?: 日 }
// ・week で days があるとき: その曜日だけ (平日のみ、は days = [1,2,3,4,5])。every が 2 以上なら、from の週から数えて every 週ごと
export function nextOccurrence(from, repeat) {
  const every = Math.max(1, Math.floor(repeat.every) || 1);
  if (repeat.unit === "day") return addDays(from, every);
  if (repeat.unit === "week") {
    const days = (repeat.days || []).filter((d) => d >= 0 && d <= 6);
    if (!days.length) return addDays(from, 7 * every);
    const weekStart = addDays(from, -weekday(from));
    for (let i = 1; i <= 7 * every + 7; i++) {
      const date = addDays(from, i);
      const week = Math.floor(diffDays(weekStart, date) / 7);
      if (week % every === 0 && days.includes(weekday(date))) return date;
    }
    return addDays(from, 7 * every);
  }
  if (repeat.unit === "month") return addMonths(from, every, repeat.anchor);
  if (repeat.unit === "year") return addMonths(from, 12 * every, repeat.anchor);
  return addDays(from, 1);
}

// 期日を過ぎてから完了した場合でも、次の期日が過去にならないようにする
export function nextOccurrenceFrom(from, repeat, today) {
  let next = nextOccurrence(from, repeat);
  for (let i = 0; i < 5000 && next < today; i++) next = nextOccurrence(next, repeat);
  return next;
}
