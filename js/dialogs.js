// 設定、取り込み、Pro の案内のダイアログ。ctx は main.js が渡す (画面の状態と、描き直しなどの関数)。
import { backup } from "./backup.js";
import { APP_NAME, APP_VERSION, FREE_LISTS, STORE_URL } from "./config.js";
import { toBackup, toCsv, toIcs, toMarkdown } from "./exporters.js";
import { beginSignIn, fetchAll, finishSignIn, graphEnabled } from "./graph.js";
import { LANGS, t, tn } from "./i18n.js";
import { detectFormat, fromBackup, fromCsv, fromGraph, fromIcs, fromText, guessCsvMapping, guessDateOrder, parseCsv, summarize } from "./importers.js";
import { INBOX } from "./model.js";
import { db } from "./db.js";
import { license } from "./store.js";
import { confirmDialog, h, icon, openDialog, saveFile, setChildren, toast } from "./ui.js";

// ---- ファイルを読む ----
// 文字コードは UTF-8 を先に試す。UTF-8 として読めなければ、Windows の古い文字コード (Outlook の CSV など) として読む。
// 先頭に UTF-16 の印があるもの (メモ帳の「Unicode」や、Excel の「Unicode テキスト」) は UTF-16 として読む
async function readText(file) {
  const bytes = await file.arrayBuffer();
  const head = new Uint8Array(bytes.slice(0, 2));
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const legacy = { ja: "shift_jis", ko: "euc-kr" }[(navigator.language || "").slice(0, 2)] || "windows-1252";
    return new TextDecoder(legacy).decode(bytes);
  }
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept, hidden: true });
    input.addEventListener("change", () => {
      resolve(input.files[0] || null);
      input.remove();
    });
    input.addEventListener("cancel", () => {
      resolve(null);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}

// ---- バックアップ ----
export async function saveBackupFile(ctx) {
  const day = ctx.model.today();
  const ok = await saveFile(`${t("file.backup")} ${day}.json`, toBackup(ctx.model.exportAll()), "application/json", t("file.backup"));
  if (!ok) return;
  ctx.saveSettings({ backupAt: Date.now() });
  ctx.renderBanner();
  toast(t("file.backupSaved"));
}

async function restoreBackup(ctx, close) {
  const file = await pickFile(".json,application/json");
  if (!file) return;
  let data;
  try {
    data = fromBackup(await readText(file));
  } catch {
    toast(t("file.notBackup"), { error: true });
    return;
  }
  await replaceWithBackup(ctx, data.backup, close);
}

async function replaceWithBackup(ctx, data, close) {
  const ok = await confirmDialog({
    title: t("file.restoreTitle"),
    message: t("file.restoreText", { tasks: data.tasks.length, lists: (data.lists || []).length, date: data.exported ? ctx.fmtStamp(new Date(data.exported).getTime()) : "?" }),
    yes: t("file.restoreButton"), danger: true,
  });
  if (!ok) return;
  try {
    ctx.model.replaceAll(data);
  } catch {
    toast(t("file.notBackup"), { error: true }); // 今の中身には触っていない
    return;
  }
  ctx.setView("myday");
  close?.();
  toast(t("file.restored"));
}

async function exportAs(ctx, kind) {
  if (!license.pro) {
    showUpgrade(ctx, "export");
    return;
  }
  const data = ctx.model.exportAll();
  const day = ctx.model.today();
  const formats = {
    csv: [`${APP_NAME} ${day}.csv`, () => toCsv(data, ctx.listName), "text/csv", t("settings.exportCsv")],
    md: [`${APP_NAME} ${day}.md`, () => toMarkdown(data, ctx.listName), "text/markdown", t("settings.exportText2")],
    ics: [`${APP_NAME} ${day}.ics`, () => toIcs(data, ctx.listName), "text/calendar", t("settings.exportIcs")],
  };
  const [name, make, mime, description] = formats[kind];
  if (await saveFile(name, make(), mime, description)) toast(t("file.saved"));
}

// ---- 設定 ----
export function openSettings(ctx) {
  openDialog({
    title: t("settings.title"), wide: true,
    build: (close, dialog) => {
      const body = h("div", { class: "settings" });
      const redraw = () => setChildren(body, ...sections());
      const section = (title, ...children) => h("section", null, h("h3", null, title), children);
      const row = (label, control) => h("label", { class: "setting-row" }, h("span", null, label), control);

      const sections = () => {
        const { settings } = ctx.app;
        const permission = "Notification" in window ? Notification.permission : "denied";
        const auto = [];
        if (!backup.supported) auto.push(h("p", { class: "muted" }, t("settings.autoUnsupported")));
        else if (license.pro && backup.handle) {
          auto.push(h("div", { class: "button-row" },
            h("span", { class: `status${backup.state === "ok" ? " ok" : ""}` }, icon("folder"), t("settings.autoOn", { folder: backup.folderName() })),
            backup.state === "ask" ? h("button", { class: "button small primary", onclick: async () => {
              if (await backup.resume().catch(() => false)) ctx.scheduleBackup(0);
              ctx.renderBanner();
              redraw();
            } }, t("banner.backupResume")) : null,
            h("button", { class: "button small", onclick: () => {
              backup.stop();
              db.setMeta("backupDir", null);
              ctx.renderBanner();
              redraw();
            } }, t("settings.autoStop"))));
          if (backup.state === "error") auto.push(h("p", { class: "muted error-text" }, `${t("banner.backupError")} (${backup.error})`));
        } else {
          auto.push(h("div", { class: "button-row" },
            h("button", { class: "button", onclick: async () => {
              if (!license.pro) {
                showUpgrade(ctx, "auto");
                return;
              }
              try {
                if (!(await backup.choose())) return;
              } catch (e) {
                toast(`${e.name}: ${e.message}`, { error: true });
                return;
              }
              db.setMeta("backupDir", backup.handle);
              ctx.scheduleBackup(0);
              ctx.renderBanner();
              redraw();
            } }, icon("folder"), t("settings.autoChoose"), license.pro ? null : h("span", { class: "pro-tag" }, "Pro"))));
        }
        const exportButton = (kind, label) => h("button", { class: "button", onclick: () => exportAs(ctx, kind) }, label, license.pro ? null : h("span", { class: "pro-tag" }, "Pro"));

        return [
          section(t("settings.general"),
            row(t("settings.language"), h("select", { class: "select", onchange: async (event) => {
              await ctx.changeLang(event.target.value);
              dialog.querySelector(".dialog-head h2").textContent = t("settings.title");
              dialog.querySelector(".dialog-head .icon-button").setAttribute("aria-label", t("common.close"));
              redraw();
            } },
            h("option", { value: "", selected: !settings.lang }, t("settings.languageAuto")),
            LANGS.map(([code, name]) => h("option", { value: code, selected: settings.lang === code }, name)))),
            row(t("settings.theme"), h("select", { class: "select", onchange: (event) => {
              ctx.saveSettings({ theme: event.target.value });
              ctx.applyTheme();
            } }, ["system", "light", "dark"].map((key) => h("option", { value: key, selected: settings.theme === key }, t(`settings.theme.${key}`)))))),

          section(t("settings.reminders"),
            h("p", { class: "muted" }, t(permission === "granted" ? "settings.notifyOn" : permission === "denied" ? "settings.notifyBlocked" : "settings.notifyOff"), " ", t("remind.note")),
            permission === "default" ? h("div", { class: "button-row" }, h("button", { class: "button", onclick: async () => {
              await Notification.requestPermission().catch(() => {});
              redraw();
            } }, icon("bell"), t("settings.notifyButton"))) : null),

          section(t("settings.data"),
            h("p", { class: "muted" }, t("settings.dataText")),
            h("div", { class: "button-row" },
              h("button", { class: "button", onclick: () => {
                close();
                openImport(ctx);
              } }, icon("import"), t("settings.import")),
              h("button", { class: "button", onclick: async () => {
                await saveBackupFile(ctx);
                redraw();
              } }, icon("export"), t("settings.backupNow")),
              h("button", { class: "button", onclick: () => restoreBackup(ctx, close) }, t("settings.restore"))),
            h("p", { class: "muted small" }, settings.backupAt ? t("settings.lastBackup", { date: ctx.fmtStamp(settings.backupAt) }) : t("settings.neverBackup")),
            h("h4", null, t("settings.auto")),
            h("p", { class: "muted" }, t("settings.autoText")),
            auto,
            h("h4", null, t("settings.export")),
            h("p", { class: "muted" }, t("settings.exportText")),
            h("div", { class: "button-row" }, exportButton("csv", t("settings.exportCsv")), exportButton("md", t("settings.exportText2")), exportButton("ics", t("settings.exportIcs")))),

          section(t("settings.pro"),
            h("p", { class: "muted" }, t(license.pro ? "settings.proOn" : "settings.proOff")),
            license.pro ? null : h("div", { class: "button-row" }, h("button", { class: "button primary", onclick: () => showUpgrade(ctx, "") }, t("settings.proButton")))),

          section(t("settings.about"),
            h("p", { class: "muted" }, `${APP_NAME} · ${t("settings.version", { version: APP_VERSION })} · `, h("a", { href: "privacy.html", target: "_blank", rel: "noopener" }, t("settings.privacy"))),
            h("p", { class: "muted" }, t("settings.disclaimer")),
            h("p", { class: "muted small" }, t("settings.shortcuts"))),
        ];
      };
      redraw();
      return body;
    },
  });
}

// ---- Pro の案内 ----
export function showUpgrade(ctx, reason) {
  openDialog({
    title: t("pro.title"),
    build: (close) => {
      const body = h("div", { class: "upgrade" });
      const draw = (message = "") => {
        const actions = [];
        if (license.pro) actions.push(h("p", { class: "status ok" }, icon("check"), t("pro.have")));
        else if (license.storeAvailable && license.listed) {
          actions.push(
            h("button", { class: "button primary big", onclick: async (event) => {
              event.currentTarget.disabled = true;
              try {
                if (await license.buy()) {
                  close();
                  toast(t("pro.thanks"));
                  ctx.renderAll();
                  return;
                }
                draw();
              } catch (e) {
                draw(t("pro.failed", { error: e.message || e.name }));
              }
            } }, license.price ? t("pro.buy", { price: license.price }) : t("pro.buyNoPrice")),
            h("p", { class: "muted small center" }, t("pro.once")));
        } else if (license.storeAvailable) actions.push(h("p", { class: "muted" }, t("pro.notYet")));
        else {
          actions.push(h("p", { class: "muted" }, t("pro.storeOnly")));
          if (STORE_URL) actions.push(h("a", { class: "button primary", href: STORE_URL, target: "_blank", rel: "noopener" }, t("pro.storeLink")));
        }
        if (!license.pro && license.storeAvailable) {
          actions.push(h("button", { class: "link-button", onclick: async () => {
            await license.refresh();
            await license.loadDetails();
            if (license.pro) {
              ctx.renderAll();
              draw();
            } else draw(t("pro.notFound"));
          } }, t("pro.restore")));
        }
        setChildren(body,
          reason ? h("p", { class: "dialog-text" }, t(`pro.reason.${reason}`, { n: FREE_LISTS })) : null,
          h("ul", { class: "features" }, ["lists", "auto", "print", "color", "export"].map((key) => h("li", null, icon("check"), t(`pro.feature.${key}`)))),
          ...actions,
          message ? h("p", { class: "muted error-text" }, message) : null,
        );
      };
      draw();
      // Store に Pro がまだ出ていなかった場合は、開くたびに確かめ直す (審査が済んだあと、開き直さなくても買えるように)
      if (license.storeAvailable && !license.listed) license.loadDetails().then(() => body.isConnected && draw());
      return body;
    },
  });
}

// ---- 取り込み ----
function previewNodes(ctx, data) {
  const summary = summarize(data);
  if (!summary.tasks) return [h("p", { class: "dialog-text" }, t("import.nothing"))];
  const lists = data.lists.filter((l) => l.tasks.length);
  const name = (l) => (l.inbox || !l.name ? t("view.tasks") : l.name);
  return [
    h("p", { class: "import-count" }, tn("import.found", summary.tasks)),
    h("p", { class: "muted" }, t("import.foundDetail", { lists: summary.lists, done: summary.done, steps: summary.steps })),
    h("ul", { class: "import-lists" },
      lists.slice(0, 8).map((l) => h("li", null, h("span", null, name(l)), h("span", { class: "muted" }, l.tasks.length))),
      lists.length > 8 ? h("li", { class: "muted" }, t("import.moreLists", { n: lists.length - 8 })) : null),
    ...data.warnings.map((w) => h("p", { class: "warning" }, tn(`import.warn.${w.code}`, w.count))),
  ];
}

function runImport(ctx, data, close) {
  const stats = ctx.model.importData(data, { inboxNames: [t("view.tasks")] });
  close();
  ctx.setView(stats.tasks ? "all" : ctx.app.view);
  toast([tn("import.done", stats.tasks), stats.skipped ? tn("import.skipped", stats.skipped) : ""].filter(Boolean).join(" · "));
}

export function openImport(ctx, start = null) {
  openDialog({
    title: t("import.title"), wide: true,
    build: (close) => {
      const body = h("div", { class: "import" });
      const backButton = () => h("button", { class: "button", onclick: showStart }, t("common.back"));

      const showPreview = (data, extra = []) => {
        const count = summarize(data).tasks;
        setChildren(body,
          ...extra,
          ...previewNodes(ctx, data),
          h("div", { class: "dialog-buttons" },
            backButton(),
            count ? h("button", { class: "button primary", onclick: () => runImport(ctx, data, close) }, tn("import.button", count)) : null),
        );
      };

      // CSV: どの列が何かを確かめてもらう
      const showCsv = (rows) => {
        const header = rows[0];
        const mapping = guessCsvMapping(header);
        const dateColumns = ["due", "completedAt", "remind", "created"];
        const guessed = guessDateOrder(dateColumns.flatMap((f) => (mapping[f] >= 0 ? rows.slice(1).map((r) => r[mapping[f]]) : [])));
        // 決め手が無いときは、Windows の地域が米国なら月が先、それ以外は日が先にする
        let dateOrder = guessed || (/^en-(US|PH)\b/i.test(navigator.language || "") ? "mdy" : "dmy");
        const preview = h("div", { class: "import-preview" });
        let data;
        const refresh = () => {
          data = fromCsv(rows, mapping, { dateOrder });
          const count = summarize(data).tasks;
          setChildren(preview,
            ...previewNodes(ctx, data),
            h("div", { class: "dialog-buttons" },
              backButton(),
              count ? h("button", { class: "button primary", onclick: () => runImport(ctx, data, close) }, tn("import.button", count)) : null));
        };
        const fields = ["title", "list", "due", "notes", "done", "completedAt", "important", "remind"];
        setChildren(body,
          h("h3", null, t("import.columns")),
          h("div", { class: "mapping" },
            fields.map((field) => h("label", { class: "setting-row" }, h("span", null, t(`import.col.${field}`)),
              h("select", { class: "select", onchange: (event) => {
                mapping[field] = Number(event.target.value);
                refresh();
              } },
              h("option", { value: -1, selected: mapping[field] < 0 }, t("import.colNone")),
              header.map((name, index) => h("option", { value: index, selected: mapping[field] === index }, name || `#${index + 1}`))))),
            h("label", { class: "setting-row" }, h("span", null, t("import.dateOrder")),
              h("select", { class: "select", onchange: (event) => {
                dateOrder = event.target.value;
                refresh();
              } },
              h("option", { value: "mdy", selected: dateOrder === "mdy" }, t("import.mdy")),
              h("option", { value: "dmy", selected: dateOrder === "dmy" }, t("import.dmy"))))),
          preview,
        );
        refresh();
      };

      const showFile = async () => {
        const file = await pickFile(".json,.csv,.tsv,.ics,.txt,.md,text/plain,text/csv,text/calendar,application/json");
        if (!file) return;
        try {
          const text = await readText(file);
          const format = detectFormat(file.name, text);
          if (format === "broken") throw new Error("broken");
          if (format === "backup") {
            const data = fromBackup(text);
            setChildren(body,
              h("p", { class: "dialog-text" }, t("import.backupFound", { date: data.backup.exported ? ctx.fmtStamp(new Date(data.backup.exported).getTime()) : "?" })),
              ...previewNodes(ctx, data),
              h("div", { class: "dialog-buttons" },
                backButton(),
                h("button", { class: "button", onclick: () => replaceWithBackup(ctx, data.backup, close) }, t("import.backupReplace")),
                h("button", { class: "button primary", onclick: () => runImport(ctx, data, close) }, t("import.backupMerge"))));
          } else if (format === "csv") {
            const rows = parseCsv(text);
            if (rows.length < 2) showPreview({ lists: [], warnings: [] });
            else showCsv(rows);
          } else if (format === "graph") showPreview(fromGraph(text));
          else if (format === "ics") showPreview(fromIcs(text));
          else showPreview(fromText(text, "", { today: ctx.model.today() }));
        } catch {
          toast(t("file.readError"), { error: true });
        }
      };

      const showPaste = () => {
        const lists = [ctx.model.lists.get(INBOX), ...ctx.model.customLists()];
        const current = ctx.model.lists.has(ctx.app.view) ? ctx.app.view : INBOX;
        const area = h("textarea", { class: "paste", rows: 10, "aria-label": t("import.pasteLabel") });
        const target = h("select", { class: "select" }, lists.map((l) => h("option", { value: l.id, selected: l.id === current }, ctx.listName(l))));
        setChildren(body,
          h("p", { class: "muted" }, t("import.pasteLabel")),
          area,
          h("label", { class: "setting-row" }, h("span", null, t("import.pasteInto")), target),
          h("div", { class: "dialog-buttons" },
            backButton(),
            h("button", { class: "button primary", onclick: () => {
              const list = ctx.model.lists.get(target.value);
              const data = fromText(area.value, list.id === INBOX ? "" : list.name, { today: ctx.model.today() });
              showPreview(data);
            } }, t("import.continue"))),
        );
        area.focus();
      };

      const choice = (iconName, title, hint, run) => h("button", { class: "choice", onclick: run },
        h("span", { class: "choice-icon" }, icon(iconName)), h("span", { class: "choice-text" }, h("strong", null, title), h("span", null, hint)));

      function showStart() {
        setChildren(body,
          h("p", { class: "dialog-text" }, t("import.intro")),
          h("div", { class: "choices" },
            graphEnabled() ? choice("home", t("import.ms"), t("import.msHint"), () => beginSignIn().catch((e) => toast(t("import.msFailed", { error: e.message }), { error: true }))) : null,
            choice("import", t("import.file"), t("import.fileHint"), showFile),
            choice("note", t("import.paste"), t("import.pasteHint"), showPaste)),
          h("details", { class: "help" },
            h("summary", null, t("import.helpTitle")),
            h("p", null, t("import.help1")),
            h("p", null, t("import.help2"))),
        );
      }

      if (start?.data) showPreview(start.data);
      else if (start?.progress) {
        // Microsoft アカウントから読んでいる途中
        const line = h("p", { class: "dialog-text" }, t("import.msProgress", { done: 0, total: "…" }));
        setChildren(body, line, h("progress", { class: "progress" }));
        start.progress((done, total) => (line.textContent = t("import.msProgress", { done, total })))
          .then((data) => body.isConnected && showPreview(data))
          .catch((e) => {
            if (!body.isConnected) return;
            showStart();
            toast(t("import.msFailed", { error: e.message }), { error: true });
          });
      } else showStart();
      return body;
    },
  });
}

// 起動時に呼ぶ。Microsoft のサインイン画面から戻ってきたところなら、リストとタスクを読んで、取り込みの確認を出す
export async function handleSignInReturn(ctx) {
  let token;
  try {
    token = await finishSignIn();
  } catch (e) {
    toast(e.code === "access_denied" ? t("import.msCancelled") : t("import.msFailed", { error: e.message }), { error: true });
    return;
  }
  if (!token) return;
  openImport(ctx, { progress: async (onProgress) => fromGraph(await fetchAll(token, onProgress)) });
}
