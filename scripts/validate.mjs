// 検証パス（機械チェック）: data/raw/*.json を検査してレポートを出す
// 1. スキーマ必須キー
// 2. 出典ドメインが公式（lg.jp / go.jp / 政令市等の公式ドメイン）か
// 3. 数値主張（kijun_gaku / getsu_gaku 等）が source.quote 内に実在するか
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const rawDir = join(root, "data", "raw");

const ITEM_KEYS = ["kodomo_iryo", "judo_iryo", "kyuin_ki", "pulse_oximeter", "hijo_dengen", "dokuji_teate", "hoiku_ukeire", "coordinator"];
// 政令市は独自ドメインが多い（city.yokohama.lg.jp もあれば city.sapporo.jp / city.nagoya.jp 等もある）
// .lg.jp（地方公共団体専用）・.go.jp（政府）は包括許可。city.*.jp 型の独自ドメイン（札幌・名古屋等）も許可
const OFFICIAL_RE = /^https?:\/\/([a-z0-9-]+\.)+(lg\.jp|go\.jp)\/|^https?:\/\/([a-z0-9-]+\.)*(city|town|pref|vill)\.[a-z0-9-]+(\.[a-z0-9-]+)?\.jp\//;
// 自治体例規集の公式配信サービス（要綱PDFのホスティング元）
const REIKI_RE = /^https?:\/\/([a-z0-9-]+\.)*(g-reiki\.net|reiki\.jp)\//;
// 正規表現に乗らないが公式と確認済みのドメイン（自治体の別ブランドポータル等）
const EXTRA_OFFICIAL = ["kosodate-machida.tokyo.jp"];

const AMOUNT_KEYS = ["kijun_gaku", "getsu_gaku"];

function numbersInQuote(quote) {
  // 全角数字を半角へ正規化し、「56,400」「５６，４００」両方に対応
  const norm = quote.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const nums = (norm.match(/[0-9][0-9,，]*/g) || []).map((s) => parseInt(s.replace(/[,，]/g, ""), 10));
  // 「8万円」「21.2万」などの万単位表記も展開する
  for (const m of norm.matchAll(/([0-9]+(?:\.[0-9]+)?)万/g)) nums.push(Math.round(parseFloat(m[1]) * 10000));
  // PDF抽出で千区切りがピリオドになるケース（「40.000」）
  for (const m of norm.matchAll(/[0-9]{1,3}(?:\.[0-9]{3})+/g)) nums.push(parseInt(m[0].replace(/\./g, ""), 10));
  return nums;
}

const report = [];
for (const f of readdirSync(rawDir).filter((f) => f.endsWith(".json")).sort()) {
  const issues = [];
  let j;
  try {
    j = JSON.parse(readFileSync(join(rawDir, f), "utf8"));
  } catch (e) {
    report.push({ file: f, fatal: `JSONパース不能: ${e.message}` });
    continue;
  }
  for (const k of ["id", "name", "pref", "collected_at", "items"]) if (!(k in j)) issues.push(`必須キー欠落: ${k}`);
  for (const key of ITEM_KEYS) {
    const it = j.items?.[key];
    if (!it) { issues.push(`${key}: 項目自体が欠落`); continue; }
    if (!["found", "not_found", "unconfirmed"].includes(it.status)) issues.push(`${key}: status不正 (${it.status})`);
    if (it.status === "found") {
      if (!it.source?.url) issues.push(`${key}: source.urlなし`);
      else if (!OFFICIAL_RE.test(it.source.url) && !REIKI_RE.test(it.source.url) && !EXTRA_OFFICIAL.some((d) => it.source.url.includes(`://${d}/`) || it.source.url.includes(`.${d}/`))) issues.push(`${key}: 出典ドメイン要確認 → ${it.source.url}`);
      if (!it.source?.quote || it.source.quote.length < 10) issues.push(`${key}: 引用が空/短すぎ`);
      if (!["high", "medium", "low"].includes(it.confidence)) issues.push(`${key}: confidence不正`);
      // 数値主張と引用の突合
      const nums = numbersInQuote(it.source?.quote || "");
      for (const ak of AMOUNT_KEYS) {
        const v = it.details?.[ak];
        if (typeof v === "number" && !nums.includes(v)) {
          issues.push(`${key}: ${ak}=${v} が引用文中に見つからない（引用と値の不一致の可能性）`);
        }
      }
    }
  }
  if (issues.length) report.push({ file: f, issues });
}

if (!report.length) {
  console.log("ALL CLEAN: 全ファイルが機械チェックを通過");
} else {
  for (const r of report) {
    console.log(`\n== ${r.file} ==`);
    if (r.fatal) console.log("  FATAL: " + r.fatal);
    for (const i of r.issues || []) console.log("  - " + i);
  }
  console.log(`\n問題のあるファイル: ${report.length}件`);
}

// CI（AI開発標準/B方式）で失敗を検知できるよう、問題があれば非0終了する。
// ここで挙がるのは出典ドメイン要確認・引用と数値の不一致など安全性に直結する項目のため、
// 機械が疑ったものは人が晴らす（データ修正 or 既知の公式ドメインを EXTRA_OFFICIAL に追加）まで緑にしない。
process.exit(report.length ? 1 : 0);
