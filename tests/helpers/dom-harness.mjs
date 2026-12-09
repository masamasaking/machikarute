// テスト用の最小DOMスタブ。app/app.js・app/gikai-view.js を「無改変のまま」Node の vm で実行し、
// 描画結果（innerHTML/textContent）を検査するためのもの。ブラウザ互換を目指すものではない。
// 依存パッケージなし（Node 20+ 標準のみ）。データはテストごとに注入する（合成データ or 実データ）。
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

class StubElement {
  constructor(id) {
    this.id = id;
    this.innerHTML = "";
    this.textContent = "";
    this.hidden = false;
    this.value = "";
    this.dataset = {};
    this.listeners = {};
    this.scrolled = 0;
    this.focused = 0;
    this.blurred = 0;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c),
      contains: (c) => classes.has(c),
    };
    this.attributes = {};
  }
  insertAdjacentHTML(_pos, html) { this.innerHTML += html; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type, event = {}) {
    const ev = { preventDefault() {}, target: this, ...event };
    for (const fn of this.listeners[type] || []) fn(ev);
    return ev;
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  scrollIntoView() { this.scrolled++; }
  focus() { this.focused++; }
  blur() { this.blurred++; }
  querySelector() { return null; }
}

/**
 * @param {string[]} scripts app/ 配下のスクリプト名（実行順）
 * @param {object} globals window に載せるデータ（MACHIKARUTE_DATA 等）
 * @param {object} [opts] { hash }
 */
export function runApp(scripts, globals, opts = {}) {
  const elements = new Map();
  const docListeners = {};
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new StubElement(id));
      return elements.get(id);
    },
    querySelectorAll() { return []; },
    addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
  };
  const location = { hash: opts.hash || "", href: "http://localhost/" + (opts.hash || "") };
  const winListeners = {};
  const sandbox = {
    document,
    location,
    navigator: {},
    console,
    URL,
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
    innerWidth: 1024,
    // 合成データは JSON 経由でコピーし、テスト間で共有オブジェクトを書き換えないようにする
    ...JSON.parse(JSON.stringify(globals)),
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  for (const s of scripts) {
    const code = readFileSync(join(ROOT, "app", s), "utf8");
    vm.runInContext(code, context, { filename: `app/${s}` });
  }
  return {
    el: (id) => document.getElementById(id),
    window: sandbox,
    fireHashChange(hash) {
      location.hash = hash;
      for (const fn of winListeners.hashchange || []) fn({});
    },
  };
}

/** 比較カルテ（index.html + app.js）を起動する */
export function runCompare(data, extra = {}) {
  return runApp(["app.js"], { MACHIKARUTE_DATA: data, MACHIKARUTE_SHIGEN: {}, ...extra });
}

/** 2自治体を選んで「くらべる」を押す。描画された行を解析して返す */
export function compare(app, idA, idB) {
  app.el("sel-a").value = idA;
  app.el("sel-b").value = idB;
  app.el("picker").dispatch("submit");
  return parseRows(app.el("karte-rows").innerHTML);
}

/** karte-rows の innerHTML を { label, cells: [{ html, lead, unconfirmed, amountText }] } の配列へ */
export function parseRows(html) {
  const rows = html.split('<div class="krow"').slice(1);
  return rows.map((r) => {
    const label = (r.match(/<h3 class="krow__label">([^<]*)<\/h3>/) || [])[1] || "";
    const cells = r.split('<div class="kcell').slice(1).map((c) => {
      const amount = c.match(/<p class="kcell__amount">([\s\S]*?)<span/);
      return {
        html: c,
        lead: /^ kcell--lead/.test(c),
        unconfirmed: /^ kcell--unconfirmed/.test(c),
        amountText: amount ? amount[1].trim() : null,
      };
    });
    return { label, cells };
  });
}

/** "157,500" → 157500。金額表示でなければ null */
export function parseYen(text) {
  if (text == null) return null;
  const n = Number(String(text).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** data/<dir>/*.json を { file, json } の配列で読む（"verified" は app/data.js のビルド元） */
export function loadJsonDir(dir) {
  const d = join(ROOT, "data", dir);
  return readdirSync(d)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => ({ file: f, json: JSON.parse(readFileSync(join(d, f), "utf8")) }));
}
