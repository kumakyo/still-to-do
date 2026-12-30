// 画面の文言の切り替え。英語 (lang/en.js) が元で、ほかの言語に無い文言は英語で出す。
import en from "./lang/en.js";

// [言語コード, その言語での名前]。lang/<コード>.js がある言語だけ並べる
export const LANGS = [
  ["en", "English"],
  ["de", "Deutsch"],
  ["es", "Español"],
  ["fr", "Français"],
  ["it", "Italiano"],
  ["pt-BR", "Português (Brasil)"],
  ["ja", "日本語"],
  ["ko", "한국어"],
];

let dict = en;
let current = "en";
let rules = new Intl.PluralRules("en");

// 設定に言語が無いときは、Windows (ブラウザー) の言語の並びから、対応している最初のものを選ぶ
export function pickLang(preferred) {
  const codes = LANGS.map(([code]) => code);
  for (const want of [preferred, ...(navigator.languages || [navigator.language])]) {
    if (!want) continue;
    const exact = codes.find((c) => c.toLowerCase() === want.toLowerCase());
    if (exact) return exact;
    const base = want.split("-")[0].toLowerCase();
    const near = codes.find((c) => c.split("-")[0].toLowerCase() === base);
    if (near) return near;
  }
  return "en";
}

export async function setLang(code) {
  current = LANGS.some(([c]) => c === code) ? code : "en";
  try {
    dict = current === "en" ? en : (await import(`./lang/${current}.js`)).default;
  } catch {
    // 読み込めなかったとき (通信できず、手元にも保存が無い) は英語のまま動かす
    dict = en;
    current = "en";
  }
  rules = new Intl.PluralRules(current);
  document.documentElement.lang = current;
}

export function lang() {
  return current;
}

// t("key", { name: 値 }) → 文言の中の {name} を値に置き換える
export function t(key, vars) {
  let text = dict[key] ?? en[key] ?? key;
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
  return text;
}

// 数で文言が変わるもの。"key.one" と "key.other" を用意する (言語によっては "key.few" なども)
export function tn(key, n, vars) {
  const form = rules.select(n);
  // その言語に無い形は、同じ言語の other を先に探す (英語の one に落ちて言語が混ざらないように)
  const has = (d, f) => d[`${key}.${f}`] !== undefined;
  const use = has(dict, form) ? form : has(dict, "other") ? "other" : has(en, form) ? form : "other";
  return t(`${key}.${use}`, { n, ...vars });
}
