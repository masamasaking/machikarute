// 検証パス（機械チェック）: data/yasashii/*.json を P0-EDITORIAL-GUIDELINES.md §2-3 に照らして検査する
//
// チェック内容:
// 1. スキーマ: id / generated_at / guideline_version / items[] の必須キー
// 2. items[i]: match.date / match.kaigi が data/gikai/<id>.json の該当topicに存在するか（対応付け確認。
//    scripts/build-layers.mjs と同じ絞り込み方式＝date+kaigiで候補を絞り、複数候補ならmatch.gist_head
//    前方一致で1件に特定する。特定できない場合のみ全candidatesの合算に対して照合する＝build側と対応が揃う）
// 3. NGワード辞書照合（§3.2: 評価語・意図心情の推測・見込み予言・比較優劣。文言は明示リスト＋近縁語の拡張）
// 4. 家族への行動指示（命令・勧誘表現）の検出（§2「〜しましょう」等の禁止）
// 5. 数値照合: yasashii/kimatta_mikettei/seikatsu_eikyo 中の数値が、対応topicの gist+quote に
//    存在するか（全角半角・桁区切りカンマを正規化して比較。対応付けは上記2と同じtopicに対して行う）
// 6. 文長チェック: 「。」区切りの1文が50字を超えたら警告、80字を超えたらエラー
// 7. kimatta_mikettei の書式（「決まった:」「未決定:」を含むか）
//
// 使い方: node scripts/yasashii/validate-yasashii.mjs [id ...]
//   引数なし = data/yasashii/ 配下の全ファイルを検査
//   終了コード: エラー0件なら0、1件以上なら1（警告のみなら0のまま）

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const yasashiiDir = join(root, "data", "yasashii");
const gikaiDir = join(root, "data", "gikai");

// ---- §3.2 NGワード辞書（明示リスト＋近縁語の拡張。拡張分は判断が割れうるため「拡張」欄に印を付ける） ----
const NG_WORDS = [
  // 評価語（ガイドライン明示）
  { word: "期待できない", note: "評価語（明示）" },
  { word: "やる気がない", note: "評価語（明示）" },
  { word: "前向き", note: "評価語（明示）" },
  { word: "消極的", note: "評価語（明示）" },
  { word: "熱心", note: "評価語（明示）" },
  { word: "遅れている", note: "評価語（明示）" },
  { word: "手厚い", note: "評価語（明示）" },
  { word: "冷たい", note: "評価語（明示）" },
  // 評価語（拡張）
  { word: "遅れ", note: "評価語（拡張・「遅れている」の語幹）" },
  { word: "積極的", note: "評価語（拡張）" },
  { word: "好意的", note: "評価語（拡張）" },
  { word: "冷淡", note: "評価語（拡張）" },
  { word: "立派", note: "評価語（拡張）" },
  { word: "素晴らしい", note: "評価語（拡張）" },
  { word: "望ましい", note: "評価語（拡張）" },
  { word: "好ましい", note: "評価語（拡張）" },
  { word: "手薄", note: "評価語（拡張）" },
  { word: "痛ましい", note: "評価語（拡張・感情語）" },
  { word: "気の毒", note: "評価語（拡張・感情語）" },
  { word: "かわいそう", note: "評価語（拡張・感情語）" },
  { word: "悲惨", note: "評価語（拡張・感情語）" },
  { word: "深刻", note: "評価語（拡張・感情語）" },
  // 意図・心情の推測（明示例＋近縁）
  { word: "乗り気でない", note: "意図・心情の推測（明示）" },
  { word: "本気", note: "意図・心情の推測（拡張）" },
  { word: "やる気", note: "意図・心情の推測（拡張）" },
  // 見込み・予言（明示例＋近縁）
  { word: "実現しそうだ", note: "見込み・予言（明示）" },
  { word: "難しいだろう", note: "見込み・予言（明示）" },
  { word: "期待される", note: "見込み・予言（拡張）" },
  { word: "懸念される", note: "見込み・予言（拡張）" },
  { word: "望まれる", note: "見込み・予言（拡張）" },
  // 比較優劣（明示例型＋近縁）
  { word: "より進んでいる", note: "比較優劣（拡張）" },
  { word: "より遅れている", note: "比較優劣（拡張）" },
  { word: "優れている", note: "比較優劣（拡張）" },
  { word: "劣っている", note: "比較優劣（拡張）" },
  { word: "格差", note: "比較優劣（拡張）" },
];

// 家族への行動指示（勧誘・命令）— §2「家族を主語にした指示・勧誘は禁止」
const IMPERATIVE_PATTERNS = [
  /しましょう/,
  /してください/,
  /すべきです/,
  /諦めないで/,
  /問い合わせましょう/,
];

function isUsableYasashiiFile(f) {
  if (!f.endsWith(".json")) return false;
  if (f.startsWith("_")) return false;
  return true;
}

function toHalfWidthDigits(s) {
  return String(s || "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

function stripDigitCommas(s) {
  let prev;
  let cur = s;
  do {
    prev = cur;
    cur = cur.replace(/(\d)[,，](\d)/g, "$1$2");
  } while (cur !== prev);
  return cur;
}

function extractNumbers(text) {
  const normalized = stripDigitCommas(toHalfWidthDigits(text || ""));
  return normalized.match(/\d+/g) || [];
}

function sentenceLengths(text) {
  if (!text) return [];
  return String(text)
    .split("。")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => s.length);
}

function loadGikai(id) {
  const p = join(gikaiDir, `${id}.json`);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function findTopics(gikai, match) {
  // 注意: date+kaigi は必ずしも一意ではない（同一日・同一会議名で複数topicsが存在する場合がある。
  // 例: 同一定例会の一般質問内で複数議員/複数論点）。scripts/build-layers.mjs と同じ絞り込み方式を使う:
  // date+kaigiで候補を絞り、候補が複数ならmatch.gist_head前方一致で1件に特定して照合する。
  // 特定できない場合（gist_head無し／前方一致が0件 or 複数件）のみ、従来どおり
  // 「date+kaigiが一致する全topicsのgist+quoteの合算」に対する照合にフォールバックする（＝より緩い照合）。
  // narrowed: 1件に特定できたかどうか（呼び出し側の警告判定に使う）
  if (!gikai || !Array.isArray(gikai.topics) || !match) return { topics: [], narrowed: false };
  const candidates = gikai.topics.filter((t) => t.date === match.date && t.kaigi === match.kaigi);
  if (candidates.length <= 1) return { topics: candidates, narrowed: candidates.length === 1 };
  if (typeof match.gist_head === "string" && match.gist_head) {
    const narrowed = candidates.filter((t) => String(t.gist || "").startsWith(match.gist_head));
    if (narrowed.length === 1) return { topics: narrowed, narrowed: true };
  }
  return { topics: candidates, narrowed: false };
}

const targetIds = process.argv.slice(2);
let files;
if (targetIds.length) {
  files = targetIds.map((id) => `${id}.json`);
} else {
  files = existsSync(yasashiiDir) ? readdirSync(yasashiiDir).filter(isUsableYasashiiFile).sort() : [];
}

const report = [];
let totalItems = 0;
let totalErrors = 0;
let totalWarnings = 0;

for (const f of files) {
  const p = join(yasashiiDir, f);
  const issues = [];
  const warnings = [];
  let j;
  try {
    j = JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    report.push({ file: f, fatal: `JSONパース不能: ${e.message}` });
    totalErrors++;
    continue;
  }

  for (const k of ["id", "generated_at", "guideline_version", "items"]) {
    if (!(k in j)) issues.push(`必須キー欠落: ${k}`);
  }

  const gikai = loadGikai(j.id);
  if (!gikai) issues.push(`対応する data/gikai/${j.id}.json が見つからない`);

  if (Array.isArray(j.items)) {
    j.items.forEach((it, i) => {
      totalItems++;
      const label = `items[${i}]（${it.match?.date || "date不明"} / ${it.match?.kaigi || "kaigi不明"}）`;

      const found = gikai ? findTopics(gikai, it.match) : { topics: [], narrowed: false };
      const topics = found.topics;
      if (gikai && topics.length === 0) {
        issues.push(`${label}: gikai側に date+kaigi が一致するtopicが見つからない（対応付け不能）`);
      } else if (!found.narrowed && topics.length > 1) {
        warnings.push(`${label}: gikai側で date+kaigi が一致するtopicが${topics.length}件あり、gist_headでも一意に特定できない（数値照合は合算で実施）`);
      }

      // NGワード照合
      const textFields = { yasashii: it.yasashii, kimatta_mikettei: it.kimatta_mikettei, seikatsu_eikyo: it.seikatsu_eikyo };
      for (const [field, text] of Object.entries(textFields)) {
        if (!text) continue;
        for (const { word, note } of NG_WORDS) {
          if (text.includes(word)) {
            issues.push(`${label}: ${field} にNGワード「${word}」（${note}）`);
          }
        }
        for (const re of IMPERATIVE_PATTERNS) {
          if (re.test(text)) {
            issues.push(`${label}: ${field} に家族への行動指示・勧誘表現が疑われる（パターン: ${re}）`);
          }
        }
      }

      // yasashii必須
      if (!it.yasashii) issues.push(`${label}: yasashii が欠落`);

      // kimatta_mikettei 書式チェック
      if (!it.kimatta_mikettei) {
        issues.push(`${label}: kimatta_mikettei が欠落`);
      } else if (!/決まった[:：]/.test(it.kimatta_mikettei) || !/未決定[:：]/.test(it.kimatta_mikettei)) {
        issues.push(`${label}: kimatta_mikettei が「決まった:」「未決定:」の書式でない`);
      }

      // seikatsu_eikyo は null 許容（§3.3）
      if (it.seikatsu_eikyo !== null && it.seikatsu_eikyo !== undefined && typeof it.seikatsu_eikyo !== "string") {
        issues.push(`${label}: seikatsu_eikyo が文字列でもnullでもない`);
      }

      // 数値照合（gist+quoteに存在するか。date+kaigiが複数topicsに一致する場合は合算して照合）
      if (topics.length) {
        const sourceText = topics.map((t) => `${t.gist || ""} ${t.quote || ""}`).join(" ");
        const sourceNumbers = new Set(extractNumbers(sourceText));
        const sourceJoined = extractNumbers(sourceText).join("|");
        for (const [field, text] of Object.entries(textFields)) {
          if (!text) continue;
          for (const num of extractNumbers(text)) {
            const okDirect = sourceNumbers.has(num);
            const okSubstring = sourceJoined.includes(num) || [...sourceNumbers].some((sn) => sn.includes(num) || num.includes(sn));
            if (!okDirect && !okSubstring) {
              issues.push(`${label}: ${field} の数値「${num}」が gist+quote 側に見つからない（原文にない数値の疑い）`);
            }
          }
        }
      }

      // 文長チェック
      for (const [field, text] of Object.entries(textFields)) {
        if (!text) continue;
        for (const len of sentenceLengths(text)) {
          if (len > 80) {
            issues.push(`${label}: ${field} に80字を超える文がある（${len}字）`);
          } else if (len > 50) {
            warnings.push(`${label}: ${field} に50字を超える文がある（${len}字・目安超過）`);
          }
        }
      }
    });
  } else {
    issues.push("items: 配列ではない");
  }

  totalErrors += issues.length;
  totalWarnings += warnings.length;
  if (issues.length || warnings.length) report.push({ file: f, issues, warnings });
}

if (!report.length) {
  console.log(`ALL CLEAN: 全ファイル（${files.length}件・${totalItems}topics）が機械チェックを通過`);
} else {
  for (const r of report) {
    console.log(`\n== ${r.file} ==`);
    if (r.fatal) console.log("  FATAL: " + r.fatal);
    for (const i of r.issues || []) console.log("  - " + i);
    for (const w of r.warnings || []) console.log("  ! 警告: " + w);
  }
  console.log(
    `\n対象: ${files.length}ファイル / ${totalItems}topics。エラー ${totalErrors}件・警告 ${totalWarnings}件`
  );
}

process.exit(totalErrors > 0 ? 1 : 0);
