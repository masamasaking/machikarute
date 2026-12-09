// 現在地サマリー（data/genzaichi/*.json）の機械検証。P0-EDITORIAL-GUIDELINES v1.2 裁定2準拠。
// 使い方: node scripts/genzaichi/validate-genzaichi.mjs [id ...]（引数なしで全ファイル）
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = join(root, "data", "genzaichi");
const THEMES = ["hoiku", "gakko", "respite", "saigai", "soudan", "ikou"];
const STATUSES = ["aru", "ichibu", "kentou", "nai", "fumei"];
const NG = /期待できな|やる気|前向き|消極的|熱心|遅れて|手厚|冷た|格差|痛ましい|悲惨|べきです|しましょう|おすすめ|残念|安心です|心配な/;

function norm(s) { return String(s || "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)); }
function numsIn(s) {
  const n = norm(s);
  const out = (n.match(/[0-9][0-9,，.]*/g) || []).map((x) => x.replace(/[,，]/g, ""));
  return new Set(out.map((x) => parseFloat(x)).filter((x) => !isNaN(x)));
}

const args = process.argv.slice(2);
const files = (args.length ? args.map((a) => `${a}.json`) : readdirSync(dir).filter((f) => f.endsWith(".json") && !f.startsWith("_")));
let errors = 0, warnings = 0, checked = 0;

for (const f of files) {
  const p = join(dir, f);
  if (!existsSync(p)) { console.log(`!! ${f}: ファイルなし`); errors++; continue; }
  let j;
  try { j = JSON.parse(readFileSync(p, "utf8")); } catch (e) { console.log(`!! ${f}: JSONパース不能 ${e.message}`); errors++; continue; }
  const id = j.id;
  const gikai = JSON.parse(readFileSync(join(root, "data", "gikai", `${id}.json`), "utf8"));
  const l1 = existsSync(join(root, "data", "verified", `${id}.json`))
    ? JSON.parse(readFileSync(join(root, "data", "verified", `${id}.json`), "utf8")) : { items: {} };
  const topicKeys = new Set((gikai.topics || []).map((t) => `${t.date}|${t.kaigi}`));
  const topicText = new Map((gikai.topics || []).map((t) => [`${t.date}|${t.kaigi}`, `${t.gist || ""}${t.quote || ""}`]));

  for (const [theme, v] of Object.entries(j.themes || {})) {
    checked++;
    const at = `${f} ${theme}`;
    if (!THEMES.includes(theme)) { console.log(`!! ${at}: 不明なテーマキー`); errors++; }
    if (!v.kotae || !STATUSES.includes(v.kotae.status)) { console.log(`!! ${at}: kotae.status不正`); errors++; }
    if (!v.kotae?.text) { console.log(`!! ${at}: kotae.textなし`); errors++; }
    if (v.kotae?.text && v.kotae.text.length > 60) { console.log(`!! ${at}: kotae.textが60字超`); errors++; }
    const allText = [v.kotae?.text || "", ...(v.wakatta || []).map((w) => w.text || "")].join("");
    if (NG.test(allText)) { console.log(`!! ${at}: NGワード検出 → ${allText.match(NG)[0]}`); errors++; }
    // kotae.text の数値照合: このテーマのwakattaが参照する全ソース（l1項目＋l3質疑）の合算テキストに存在するか
    {
      const pool = [];
      for (const w of v.wakatta || []) {
        const ref = w.source_ref || "";
        if (ref.startsWith("l1:")) { const it = (l1.items || {})[ref.slice(3)]; if (it) pool.push(JSON.stringify(it)); }
        else if (ref.startsWith("l3:")) pool.push(topicText.get(ref.slice(3)) || "");
      }
      const kn = numsIn(v.kotae?.text || ""), pn = numsIn(pool.join(""));
      for (const n of kn) {
        if (!pn.has(n) && !pn.has(n * 10000)) { console.log(`! ${at}: kotae数値${n}が参照ソース群に見当たらない（要目視確認）`); warnings++; }
      }
    }
    const wak = v.wakatta || [];
    if (v.kotae?.status !== "fumei" && (wak.length < 1 || wak.length > 5)) { console.log(`!! ${at}: wakattaは1〜5点（現在${wak.length}）`); errors++; }
    for (const w of wak) {
      if (!w.source_ref) { console.log(`!! ${at}: source_refなし → ${String(w.text).slice(0, 20)}`); errors++; continue; }
      let srcText = "";
      if (w.source_ref.startsWith("l1:")) {
        const key = w.source_ref.slice(3);
        const item = (l1.items || {})[key];
        if (!item) { console.log(`!! ${at}: l1参照先なし ${key}`); errors++; continue; }
        srcText = JSON.stringify(item);
      } else if (w.source_ref.startsWith("l3:")) {
        const key = w.source_ref.slice(3);
        if (!topicKeys.has(key)) { console.log(`!! ${at}: l3参照先なし ${key}`); errors++; continue; }
        srcText = topicText.get(key) || "";
      } else if (w.source_ref.startsWith("l2:")) {
        srcText = null; // L2はshigen.json（数値のみ）— 数値照合はスキップ
      } else { console.log(`!! ${at}: source_ref形式不正 ${w.source_ref}`); errors++; continue; }
      if (srcText !== null) {
        const tn = numsIn(w.text), sn = numsIn(srcText);
        for (const n of tn) {
          if (!sn.has(n) && !(n * 10000 && sn.has(n * 10000))) { console.log(`! ${at}: 数値${n}が参照先に見当たらない（警告・万単位等は目視確認）`); warnings++; }
        }
      }
      if ((w.text || "").length > 80) { console.log(`!! ${at}: wakatta文が80字超`); errors++; }
      else if ((w.text || "").length > 50) warnings++;
    }
  }
}
console.log(`\n対象: ${files.length}ファイル / ${checked}テーマ。エラー ${errors}件・警告 ${warnings}件`);
process.exit(errors ? 1 : 0);
