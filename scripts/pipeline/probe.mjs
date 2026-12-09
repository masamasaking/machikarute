// 月次差分パイプライン（SPEC-PIPELINE.md 第2節）
//
// data/pipeline/systems.json の probe:"auto" な自治体を1件ずつ、1秒スリープを挟みながら
// 「医療的ケア児」のヒット件数を照会する。相手は自治体サーバー——礼儀を守る（直列・低頻度・リトライ1回まで）。
// 結果は data/pipeline/probe-YYYY-MM.json に保存し、前月ファイルがあれば差分を標準出力にレポートする。
// probeが失敗しても記録して続行する（全滅しない）。
//
// 使い方: node scripts/pipeline/probe.mjs
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pipelineDir = join(root, "data", "pipeline");
const systemsPath = join(pipelineDir, "systems.json");

const KEYWORD = "医療的ケア児";
// 「医療的ケア児」の Shift_JIS バイト列を %XX 表記にした固定値（voiweb / niigata_shitsumon 用）。
// 各自治体サーバーへ問い合わせるキーワードは固定なので、都度エンコードせずこの定数を使う。
const KEYWORD_SJIS_PCT = "%88%E3%97%C3%93I%83P%83A%8E%99";
const KEYWORD_UTF8_PCT = encodeURIComponent(KEYWORD);

const SLEEP_MS = 1000;
const FETCH_TIMEOUT_MS = 20000;
const MAX_RETRY = 1; // 失敗時のリトライは1回まで

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchText(url, opts = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, buf };
  } finally {
    clearTimeout(timer);
  }
}

// Shift_JIS/x-sjis で返ってくるページが多いため、雑にでもテキスト化できるよう
// 全角記号や日本語の判定に困らない範囲で latin1 経由にせず iconv 相当を自前実装するのは重いので、
// Node標準の TextDecoder("shift_jis") を利用する（Node 18+ の ICU フル版で対応）。
function decodeSjis(buf) {
  try {
    return new TextDecoder("shift_jis").decode(buf);
  } catch {
    return buf.toString("utf8");
  }
}
function decodeUtf8(buf) {
  return buf.toString("utf8");
}
function stripTags(html) {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

// ---- family別プローブ実装 ----

// ssp（DNP Discuss）: 中央エンドポイントに tenant_id を渡してPOST → JSONPを剥がして numFound を読む
async function probeSsp(sys) {
  const url = `https://ssp.kaigiroku.net/dnp/search/minute_searches/search?callback=cb`;
  const body = new URLSearchParams({
    tenant_id: String(sys.tenant_id),
    power_user: "false",
    function: "all",
    keywords: KEYWORD,
    identical: "false",
  });
  const { status, buf } = await fetchText(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const text = decodeUtf8(buf);
  const m = text.match(/"numFound":(\d+)/);
  if (!m) throw new Error(`numFound not found (HTTP ${status})`);
  return Number(m[1]);
}

// voiweb（VOICES/Web）: ACT=100 の日程一覧ページ →「N件の日程がヒットしました」
async function probeVoiweb(sys) {
  const qs = [
    "ACT=100",
    "s_type=",
    "KTYP_01=1",
    "KTYP_02=2",
    "KTYP_03=3",
    "KTYP_04=0",
    `FBKEY1=${KEYWORD_SJIS_PCT}`,
    "FBMODE1=SYNONYM",
    "FBKEY2=",
    "FBMODE2=SYNONYM",
    "FBKEY3=",
    "FBMODE3=SYNONYM",
    "FBKEY4=",
    "FBMODE4=SYNONYM",
    "FBCHK=",
    "SORT=0",
    "KGTP_01=1",
    "KGTP_02=2",
    "KGTP_03=3",
    "FYY=",
    "FMM=",
    "FDD=",
    "TYY=",
    "TMM=",
    "TDD=",
    "NAMES1=",
    "NAMES2=",
    "NAMES3=",
    "NAMES4=",
    "YAKUS1=",
    "YAKUS2=",
    "YAKUS3=",
    "YAKUS4=",
  ].join("&");
  const url = `${sys.base}?${qs}`;
  const { status, buf } = await fetchText(url);
  const text = stripTags(decodeSjis(buf));
  const m = text.match(/(\d+)\s*件の日程がヒットしました/);
  if (!m) throw new Error(`hit-count pattern not found (HTTP ${status})`);
  return Number(m[1]);
}

// niigata_shitsumon: g08_Shitsumon.asp?kword1=... を直接GET →「登録件数 N 件」
async function probeNiigataShitsumon(sys) {
  const url = `${sys.base}?kword1=${KEYWORD_SJIS_PCT}&kaigi=&giin1=`;
  const { status, buf } = await fetchText(url);
  const text = stripTags(decodeSjis(buf));
  const m = text.match(/登録件数\s*(\d+)\s*件/);
  if (!m) throw new Error(`hit-count pattern not found (HTTP ${status})`);
  return Number(m[1]);
}

// dbsr: ?Template=list&Phrase[]=キーワード のGET。ヒット文言はサイトごとに複数パターンあるため順に試す。
const DBSR_PATTERNS = [
  /(\d+)\s*文書\s*[（(]\s*(\d+)\s*発言\s*[）)]\s*が該当しました/, // 文京区・千葉市・府中市・八王子市・武蔵野市・仙台市
  /(\d+)\s*文書\s*[（(]\s*(\d+)\s*発言\s*[）)]\s*がヒットしています/, // 神戸市
  /選択した文書は、\s*(\d+)\s*文書、\s*(\d+)\s*発言/, // 江東区
  /ヒット件数[：:]?\s*文書数\s*(\d+)\s*発言数\s*(\d+)/, // 静岡市・福岡市
  /該当するデータは\s*(\d+)\s*文書、\s*(\d+)\s*発言です/, // 三鷹市
];
async function probeDbsr(sys) {
  const sep = sys.base.includes("?") ? "&" : "?";
  const url = `${sys.base}${sep}Template=list&Phrase%5B%5D=${KEYWORD_UTF8_PCT}`;
  const { status, buf } = await fetchText(url);
  const text = stripTags(decodeUtf8(buf));
  for (const re of DBSR_PATTERNS) {
    const m = text.match(re);
    if (m) return Number(m[1]);
  }
  throw new Error(`hit-count pattern not found (HTTP ${status})`);
}

const PROBERS = {
  ssp: probeSsp,
  voiweb: probeVoiweb,
  dbsr: probeDbsr,
  niigata_shitsumon: probeNiigataShitsumon,
};

async function probeOneWithRetry(id, sys) {
  const prober = PROBERS[sys.family];
  if (!prober) {
    return { error: `未対応family: ${sys.family}` };
  }
  let lastErr;
  for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
    try {
      const hits = await prober(sys);
      return { hits };
    } catch (e) {
      lastErr = e;
      if (attempt < MAX_RETRY) await sleep(SLEEP_MS); // リトライ前も間隔を空ける
    }
  }
  return { error: String(lastErr && lastErr.message ? lastErr.message : lastErr) };
}

function yyyymm(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function findPreviousSnapshot(currentLabel) {
  let files;
  try {
    files = readdirSync(pipelineDir).filter((f) => /^probe-\d{4}-\d{2}\.json$/.test(f));
  } catch {
    files = [];
  }
  files = files
    .map((f) => f.match(/^probe-(\d{4}-\d{2})\.json$/)[1])
    .filter((label) => label < currentLabel)
    .sort();
  if (!files.length) return null;
  const prevLabel = files[files.length - 1];
  const data = JSON.parse(readFileSync(join(pipelineDir, `probe-${prevLabel}.json`), "utf8"));
  return { label: prevLabel, data };
}

async function main() {
  const systems = JSON.parse(readFileSync(systemsPath, "utf8"));
  const ids = Object.keys(systems).sort();
  const autoIds = ids.filter((id) => systems[id].probe === "auto");
  const manualIds = ids.filter((id) => systems[id].probe === "manual");

  const now = new Date();
  const label = yyyymm(now);
  const checkedAt = now.toISOString();

  console.log(`=== マチカルテ 月次プローブ (${label}) ===`);
  console.log(`対象: auto ${autoIds.length}件 / manual ${manualIds.length}件（manualは今回スキップ）`);
  console.log(`礼儀のため直列・1件ずつ${SLEEP_MS}msスリープで実行します。\n`);

  const snapshot = {};
  let okCount = 0;
  let errCount = 0;

  for (let i = 0; i < autoIds.length; i++) {
    const id = autoIds[i];
    const sys = systems[id];
    process.stdout.write(`[${i + 1}/${autoIds.length}] ${id}（${sys.name}）... `);
    const result = await probeOneWithRetry(id, sys);
    if (typeof result.hits === "number") {
      snapshot[id] = { hits: result.hits, checked_at: checkedAt };
      console.log(`${result.hits}件`);
      okCount++;
    } else {
      snapshot[id] = { hits: null, checked_at: checkedAt, error: result.error };
      console.log(`ERROR: ${result.error}`);
      errCount++;
    }
    if (i < autoIds.length - 1) await sleep(SLEEP_MS);
  }

  // manual自治体もスナップショットに記録しておく（四半期スイープ対象を追跡しやすくするため）
  for (const id of manualIds) {
    snapshot[id] = { hits: null, manual: true, manual_reason: systems[id].manual_reason || null };
  }

  const outPath = join(pipelineDir, `probe-${label}.json`);
  writeFileSync(outPath, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
  console.log(`\n保存: ${outPath}`);
  console.log(`auto実行結果: 成功 ${okCount}件 / エラー ${errCount}件（母数 ${autoIds.length}件）`);

  // ---- 前月比較レポート ----
  const prev = findPreviousSnapshot(label);
  console.log("\n=== 前月比較 ===");
  if (!prev) {
    console.log("前月スナップショットが見つかりません（今回が初回ベースラインです）。");
  } else {
    console.log(`比較対象: probe-${prev.label}.json`);
    const increased = [];
    const newErrors = [];
    for (const id of autoIds) {
      const cur = snapshot[id];
      const old = prev.data[id];
      if (!old || typeof old.hits !== "number") continue;
      if (typeof cur.hits === "number" && cur.hits > old.hits) {
        increased.push({ id, from: old.hits, to: cur.hits, diff: cur.hits - old.hits });
      }
      if (cur.error && !old.error) {
        newErrors.push({ id, error: cur.error });
      }
    }
    if (increased.length) {
      console.log(`\n増加した自治体（${increased.length}件）→ 新規質疑の収集エージェント対象:`);
      for (const r of increased) console.log(`  - ${r.id}: ${r.from} → ${r.to} (+${r.diff})`);
    } else {
      console.log("\n増加した自治体: なし");
    }
    if (newErrors.length) {
      console.log(`\n今回新たにエラーになった自治体（${newErrors.length}件）:`);
      for (const r of newErrors) console.log(`  - ${r.id}: ${r.error}`);
    }
  }

  console.log("\n=== エラー・manual一覧（四半期に一度、手動スイープの対象） ===");
  const erroredIds = autoIds.filter((id) => snapshot[id].error);
  if (erroredIds.length) {
    console.log(`エラー（${erroredIds.length}件）:`);
    for (const id of erroredIds) console.log(`  - ${id}（${systems[id].name}）: ${snapshot[id].error}`);
  } else {
    console.log("エラー: なし");
  }
  console.log(`manual（${manualIds.length}件）:`);
  for (const id of manualIds) console.log(`  - ${id}（${systems[id].name}）: ${systems[id].manual_reason || "(理由未記載)"}`);
}

main().catch((e) => {
  console.error("致命的エラー:", e);
  process.exitCode = 1;
});
