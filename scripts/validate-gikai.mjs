// 検証パス（機械チェック）: data/gikai/*.json（_始まり・SCHEMA除く）を検査してレポートを出す
// 1. 必須キー（id/name/pref/collected_at/status/topics）
// 2. topics各要素に gist と source_url があるか
// 3. source_url が https で、ドメインが公的系（*.lg.jp / *.go.jp / city|town|pref|vill.*.jp /
//    *.kaigiroku.net / kaigiroku.net / *.dbsr.jp / *.gijiroku.com / *.gikai.*.jp）でなければ「要確認」（警告・エラーではない）
// 4. quote があれば50字以内か
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const gikaiDir = join(root, "data", "gikai");

const REQUIRED_KEYS = ["id", "name", "pref", "collected_at", "status", "topics"];

function isUsableGikaiFile(f) {
  if (!f.endsWith(".json")) return false;
  if (f.startsWith("_")) return false;
  if (/^schema/i.test(f)) return false;
  return true;
}

function isOfficialSourceUrl(url) {
  // 議会の旧CGI（voiweb.exe等）はhttpのみのサイトが多いため、公式ドメインであればhttpも許容する
  if (typeof url !== "string" || !/^https?:\/\//.test(url)) return false;
  let hostname;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (hostname === "kaigiroku.net" || hostname.endsWith(".kaigiroku.net")) return true;
  if (hostname.endsWith(".lg.jp")) return true;
  if (hostname.endsWith(".go.jp")) return true;
  if (hostname.endsWith(".dbsr.jp")) return true;
  if (hostname.endsWith(".gijiroku.com")) return true;
  // city|town|pref|vill.*.jp — www.等のサブドメインを許容（例: www.city.nagoya.jp）
  if (/(^|\.)(city|town|pref|vill)\.[a-z0-9-]+(\.[a-z0-9-]+)*\.jp$/.test(hostname)) return true;
  // *.gikai.*.jp — ホスト名のどこかに gikai. を含み .jp で終わる
  if (/(^|\.)gikai\.[a-z0-9-]+(\.[a-z0-9-]+)*\.jp$/.test(hostname)) return true;
  // 議会の独自ドメイン（例: gikai-ota-tokyo.jp = 大田区議会、kugikai-nakano.jp = 中野区議会、katsushika-kugikai.jp = 葛飾区議会）
  if (/^([a-z0-9-]+\.)*(ku)?gikai-[a-z0-9-]+\.jp$/.test(hostname)) return true;
  if (/^([a-z0-9-]+\.)*[a-z0-9-]+-(ku)?gikai\.jp$/.test(hostname)) return true;
  // 会議録・議会中継の公式配信ベンダー
  if (hostname === "www.kensakusystem.jp" || hostname.endsWith(".kensakusystem.jp") || hostname === "kensakusystem.jp") return true;
  if (hostname.endsWith(".jfit.co.jp")) return true; // 議会インターネット中継（府中市等）
  return false;
}

const report = [];
let files = [];
try {
  files = readdirSync(gikaiDir).filter(isUsableGikaiFile).sort();
} catch {
  files = [];
}

for (const f of files) {
  const issues = [];
  const warnings = [];
  let j;
  try {
    j = JSON.parse(readFileSync(join(gikaiDir, f), "utf8"));
  } catch (e) {
    report.push({ file: f, fatal: `JSONパース不能: ${e.message}` });
    continue;
  }

  for (const k of REQUIRED_KEYS) if (!(k in j)) issues.push(`必須キー欠落: ${k}`);

  if (Array.isArray(j.topics)) {
    j.topics.forEach((t, i) => {
      if (!t.gist) issues.push(`topics[${i}]: gist が欠落`);
      if (!t.source_url) issues.push(`topics[${i}]: source_url が欠落`);
      else if (!isOfficialSourceUrl(t.source_url)) warnings.push(`topics[${i}]: 出典ドメイン要確認 → ${t.source_url}`);
      if (typeof t.quote === "string" && t.quote.length > 50) {
        issues.push(`topics[${i}]: quote が50字を超えている（${t.quote.length}字）`);
      }
    });
  } else if (j.topics !== undefined) {
    issues.push("topics: 配列ではない");
  }

  if (issues.length || warnings.length) report.push({ file: f, issues, warnings });
}

if (!report.length) {
  console.log("ALL CLEAN: 全ファイルが機械チェックを通過");
} else {
  for (const r of report) {
    console.log(`\n== ${r.file} ==`);
    if (r.fatal) console.log("  FATAL: " + r.fatal);
    for (const i of r.issues || []) console.log("  - " + i);
    for (const w of r.warnings || []) console.log("  ! 要確認: " + w);
  }
  const errorCount = report.filter((r) => r.fatal || (r.issues && r.issues.length)).length;
  console.log(`\n要確認/エラーのあるファイル: ${report.length}件（うちエラー: ${errorCount}件）`);
}

// CI（AI開発標準/B方式）で失敗を検知できるよう、エラー（fatal/必須キー/出典/引用長 等）があれば非0終了する。
// 警告（要確認・偽陽性がありうる項目）は緑を止めない。yasashii/genzaichi の validator と同じ2層方針。
const errorFiles = report.filter((r) => r.fatal || (r.issues && r.issues.length)).length;
process.exit(errorFiles ? 1 : 0);
