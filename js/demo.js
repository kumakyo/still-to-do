// 画面の見本用のデータ (?demo=1 で開いたときだけ使う。保存はしない)。Store に載せる画面の撮影に使う。
import { addDays, ymd } from "./dates.js";

export function demoData(now) {
  const today = ymd(now);
  const stamp = now.getTime();
  const lists = [
    { id: "inbox", name: "", color: "", order: -1, created: stamp },
    { id: "work", name: "Work", color: "blue", order: 0, created: stamp },
    { id: "home", name: "Home", color: "green", order: 1, created: stamp },
    { id: "groceries", name: "Groceries", color: "amber", order: 2, created: stamp },
    { id: "trip", name: "Lisbon trip", color: "purple", order: 3, created: stamp },
    { id: "read", name: "Books to read", color: "", order: 4, created: stamp },
  ];
  let n = 0;
  const task = (listId, title, props = {}) => ({
    id: `demo-${++n}`, listId, title, notes: "", done: false, completedAt: 0, important: false, myDay: "", due: "", remind: "", reminded: "",
    repeat: null, steps: [], order: n, created: stamp - n * 3600000, modified: stamp,
    ...props,
    steps: (props.steps || []).map(([name, done], i) => ({ id: `demo-${n}-${i}`, title: name, done: !!done })),
    ...(props.done ? { completedAt: stamp - n * 600000 } : {}),
    reminded: props.remind || "", // 見本では通知を出さない (画面の撮影の邪魔になるので)
  });
  const tasks = [
    task("work", "Send the quarterly report to Priya", { myDay: today, due: today, important: true, steps: [["Update the sales figures", 1], ["Add the chart", 1], ["Proofread", 0]], notes: "Use the new template.\nShe needs it before the 3 pm call." }),
    task("work", "Prepare slides for Monday's review", { due: addDays(today, 3), steps: [["Outline", 1], ["Draft", 0], ["Rehearse", 0], ["Send to the team", 0]] }),
    task("work", "Weekly team stand-up notes", { myDay: today, due: today, repeat: { unit: "week", every: 1 }, remind: `${today}T09:30` }),
    task("work", "Renew software licence", { due: addDays(today, 12) }),
    task("work", "Reply to Daniel about the invoice", { due: addDays(today, -1), myDay: today }),
    task("work", "Book meeting room", { done: true }),
    task("home", "Call the plumber about the kitchen tap", { myDay: today, important: true, remind: `${today}T17:00` }),
    task("home", "Water the plants", { due: addDays(today, 1), repeat: { unit: "day", every: 3 } }),
    task("home", "Pay electricity bill", { due: addDays(today, 5), repeat: { unit: "month", every: 1 }, important: true }),
    task("home", "Take the bins out", { due: addDays(today, 2), repeat: { unit: "week", every: 1, days: [2, 5] } }),
    task("home", "Replace smoke alarm battery", { done: true }),
    task("groceries", "Milk"), task("groceries", "Eggs"), task("groceries", "Sourdough bread"), task("groceries", "Tomatoes"),
    task("groceries", "Olive oil", { done: true }), task("groceries", "Coffee beans", { done: true }),
    task("trip", "Book flights", { done: true }),
    task("trip", "Reserve the hotel", { due: addDays(today, 6), steps: [["Compare three options", 1], ["Check cancellation terms", 0]] }),
    task("trip", "Renew passport", { due: addDays(today, 20), important: true }),
    task("trip", "Plan day trip to Sintra", { notes: "Train from Rossio station, about 40 minutes." }),
    task("read", "The Remains of the Day"), task("read", "Project Hail Mary"), task("read", "A Gentleman in Moscow", { done: true }),
    task("inbox", "Pick up the parcel from the post office", { myDay: today }),
    task("inbox", "Dentist check-up", { due: addDays(today, 9), remind: `${addDays(today, 9)}T08:00` }),
    task("inbox", "Morning walk", { myDay: today, done: true }),
    task("inbox", "Back up photos", { due: addDays(today, 30), repeat: { unit: "month", every: 3 } }),
  ];
  return { lists, tasks };
}
