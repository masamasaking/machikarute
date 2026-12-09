// 年別内訳プローブ（P0-ISSUES.md I1）
//
// probe.mjs（月次・総ヒット数のみ）とは別スクリプト。既存probe.mjsの月次運用を壊さないため新規ファイルとした。
// data/pipeline/systems.json の probe:"auto" な自治体を1件ずつ、1秒スリープを挟みながら
// 「医療的ケア児」のヒット件数を**年別**に照会する。相手は自治体サーバー——礼儀を守る（直列・低頻度・リトライ1回まで）。
// 結果は data/pipeline/probe-years-YYYY-MM.json に保存する。
//
// family別の年別取得方針（2026-07-11実測で確認済み）:
//   - ssp: minute_searches/search に function=all を渡すと faset.view_years に年別hit_countが返る（1リクエストで全年分。
//     さいたま市・横浜市で実測: 年別合計がnumFoundと完全一致）。
//   - voiweb: ACT=100 の日程一覧GETに FYY/FMM/FDD〜TYY/TMM/TDD を付けて年ごとにGET（板橋区・札幌市で実測）。
//     ヒット0件のときは「N件の日程がヒットしました」ではなく「該当する発言は存在しませんでした」になるため0件として扱う。
//   - dbsr: Template=list&Phrase[]=キーワード に TermStartYear/TermStartMonth/TermEndYear/TermEndMonth を付けて
//     年ごとにGET（文京区・神戸市・江東区で実測）。ヒット文言のパースは既存probe.mjsのDBSR_PATTERNSを流用。
//   - niigata_shitsumon: 質問通告一覧ベースで年別集計に相当する機能が見当たらず（会議名セレクトのみ・全件横断の
//     年別facetなし）。無理に推測せず hits_by_year: null として記録する。
//   - manual自治体は対象外（probe.mjsと同じ扱い）。
//
// voiweb/dbsrは「年ごとに1リクエスト」が必要なため、まず年フィルタなしの合計値（baseline）を取得し、
// 当年から遡って年別に照会・積算し、積算値がbaselineに達したら打ち切る（それより古い年は0件とみなせるため）。
// EARLIEST_YEARまで遡っても一致しない場合は、そこまでに取れた実測値をそのまま記録し note に不一致を残す
// （推測で埋めない。取れなかった年は hits_by_year 内に含めない）。
//
// 使い方: node scripts/pipeline/probe-years.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pipelineDir = join(root, "data", "pipeline");
const systemsPath = join(pipelineDir, "systems.json");

const KEYWORD = "医療的ケア児";
const KEYWORD_SJIS_PCT = "%88%E3%97%C3%93I%83P%83A%8E%99";
const KEYWORD_UTF8_PCT = encodeURIComponent(KEYWORD);

const SLEEP_MS = 1000;
const FETCH_TIMEOUT_MS = 20000;
const MAX_RETRY = 1;

// 「医療的ケア児」という語自体が council 議事録で使われ始めたのは概ね2016年前後（実測でも ssp facet は
// 2017年より前のヒットがゼロ）。ただし推測で切り詰めず、安全側に2005年まで遡って確認する。
// baseline合計に達し次第打ち切るため、実際に2005年まで毎回照会するわけではない（早期終了あり）。
const EARLIEST_YEAR = 2005;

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

async function withRetry(fn) {
  let lastErr;
  for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
    try {
      return { value: await fn() };
    } catch (e) {
      lastErr = e;
      if (attempt < MAX_RETRY) await sleep(SLEEP_MS);
    }
  }
  return { error: String(lastErr && lastErr.message ? lastErr.message : lastErr) };
}

// ---- ssp: function=all の facet を1リクエストで取得 ----
async function probeSspYears(sys) {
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
  // ライブラリ側のtypoで facet ではなく faset というキー名で返ってくる（実測どおり固定で参照する）
  const m = text.match(/"faset":\{"view_years":(\[[^\]]*\])\}/);
  if (!m) throw new Error(`view_years facet not found (HTTP ${status})`);
  const years = JSON.parse(m[1]);
  const hits_by_year = {};
  for (const y of years) {
    hits_by_year[String(y.view_year)] = Number(y.hit_count);
  }
  return { hits_by_year };
}

// ---- voiweb: ACT=100 に年範囲(FYY〜TYY)を付けて年ごとにGET ----
function voiwebYearUrl(sys, year) {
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
    year ? `FYY=${year}` : "FYY=",
    year ? "FMM=1" : "FMM=",
    year ? "FDD=1" : "FDD=",
    year ? `TYY=${year}` : "TYY=",
    year ? "TMM=12" : "TMM=",
    year ? "TDD=31" : "TDD=",
    "NAMES1=",
    "NAMES2=",
    "NAMES3=",
    "NAMES4=",
    "YAKUS1=",
    "YAKUS2=",
    "YAKUS3=",
    "YAKUS4=",
  ].join("&");
  return `${sys.base}?${qs}`;
}

async function fetchVoiwebCount(sys, year) {
  const { status, buf } = await fetchText(voiwebYearUrl(sys, year));
  const text = stripTags(decodeSjis(buf));
  const hitM = text.match(/(\d+)\s*件の日程がヒットしました/);
  if (hitM) return Number(hitM[1]);
  if (text.includes("該当する発言は存在しませんでした")) return 0;
  throw new Error(`hit-count pattern not found (HTTP ${status})`);
}

async function probeVoiwebYears(sys) {
  return probeByYearWithBaseline(sys, (year) => fetchVoiwebCount(sys, year));
}

// ---- dbsr: Template=list&Phrase[]=キーワード に TermStartYear系を付けて年ごとにGET ----
const DBSR_PATTERNS = [
  /(\d+)\s*文書\s*[（(]\s*(\d+)\s*発言\s*[）)]\s*が該当しました/,
  /(\d+)\s*文書\s*[（(]\s*(\d+)\s*発言\s*[）)]\s*がヒットしています/,
  /選択した文書は、\s*(\d+)\s*文書、\s*(\d+)\s*発言/,
  /ヒット件数[：:]?\s*文書数\s*(\d+)\s*発言数\s*(\d+)/,
  /該当するデータは\s*(\d+)\s*文書、\s*(\d+)\s*発言です/,
];
function dbsrYearUrl(sys, year) {
  const sep = sys.base.includes("?") ? "&" : "?";
  let url = `${sys.base}${sep}Template=list&Phrase%5B%5D=${KEYWORD_UTF8_PCT}`;
  if (year) {
    url += `&TermStartYear=${year}&TermStartMonth=1&TermEndYear=${year}&TermEndMonth=12`;
  }
  return url;
}
async function fetchDbsrCount(sys, year) {
  const { status, buf } = await fetchText(dbsrYearUrl(sys, year));
  const text = stripTags(decodeUtf8(buf));
  for (const re of DBSR_PATTERNS) {
    const m = text.match(re);
    if (m) return Number(m[1]);
  }
  throw new Error(`hit-count pattern not found (HTTP ${status})`);
}
async function probeDbsrYears(sys) {
  return probeByYearWithBaseline(sys, (year) => fetchDbsrCount(sys, year));
}

// baseline（年フィルタなしの合計）を取り、当年から遡って年ごとに積算。
// 積算値がbaselineに達したら打ち切り（それより古い年は0件とみなせる＝推測ではなく合計値からの論理的帰結）。
// EARLIEST_YEARまで遡っても一致しない場合はそこまでの実測値をそのまま返し、noteに不一致を記録する。
async function probeByYearWithBaseline(sys, fetchYearCount) {
  const baselineResult = await withRetry(() => fetchYearCount(sys, null));
  if (baselineResult.error) {
    throw new Error(`baseline fetch failed: ${baselineResult.error}`);
  }
  const baseline = baselineResult.value;

  const currentYear = new Date().getFullYear();
  const hits_by_year = {};
  let runningSum = 0;
  let yearErrorCount = 0;
  let reachedEarliestWithoutMatch = false;

  for (let year = currentYear; year >= EARLIEST_YEAR; year--) {
    await sleep(SLEEP_MS);
    const r = await withRetry(() => fetchYearCount(sys, year));
    if (r.error) {
      yearErrorCount++;
      continue; // その年は記録しない（推測で埋めない）。合計不一致として note に残る
    }
    const count = r.value;
    if (count > 0) hits_by_year[String(year)] = count;
    runningSum += count;
    if (runningSum >= baseline) break;
    if (year === EARLIEST_YEAR) reachedEarliestWithoutMatch = true;
  }

  const result = { hits_by_year, baseline, year_sum: runningSum };
  if (runningSum !== baseline || yearErrorCount > 0) {
    const parts = [];
    if (runningSum !== baseline) {
      parts.push(
        `年別合計(${runningSum})が総件数(${baseline})と不一致${reachedEarliestWithoutMatch ? `（${EARLIEST_YEAR}年まで遡及済み）` : ""}`
      );
    }
    if (yearErrorCount > 0) parts.push(`年別リクエスト失敗${yearErrorCount}件`);
    result.note = parts.join(" / ");
  }
  return result;
}

const YEAR_PROBERS = {
  ssp: probeSspYears,
  voiweb: probeVoiwebYears,
  dbsr: probeDbsrYears,
};

async function probeOneYearsWithRetry(id, sys) {
  const prober = YEAR_PROBERS[sys.family];
  if (!prober) {
    return { hits_by_year: null, error: `年別取得未対応family: ${sys.family}` };
  }
  let lastErr;
  for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
    try {
      const { hits_by_year, note } = await prober(sys);
      return { hits_by_year, note };
    } catch (e) {
      lastErr = e;
      if (attempt < MAX_RETRY) await sleep(SLEEP_MS);
    }
  }
  return { hits_by_year: null, error: String(lastErr && lastErr.message ? lastErr.message : lastErr) };
}

function yyyymm(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

async function main() {
  const systems = JSON.parse(readFileSync(systemsPath, "utf8"));
  const ids = Object.keys(systems).sort();
  const autoIds = ids.filter((id) => systems[id].probe === "auto");
  const manualIds = ids.filter((id) => systems[id].probe === "manual");

  const now = new Date();
  const label = yyyymm(now);
  const checkedAt = now.toISOString();

  console.log(`=== マチカルテ 年別プローブ (${label}) ===`);
  console.log(`対象: auto ${autoIds.length}件 / manual ${manualIds.length}件（manualは今回スキップ）`);
  console.log(`礼儀のため直列・1件ずつ${SLEEP_MS}msスリープで実行します（年別のため1自治体あたり複数リクエスト）。\n`);

  const snapshot = {};
  let okCount = 0;
  let errCount = 0;

  for (let i = 0; i < autoIds.length; i++) {
    const id = autoIds[i];
    const sys = systems[id];
    process.stdout.write(`[${i + 1}/${autoIds.length}] ${id}（${sys.name}, ${sys.family}）... `);
    const result = await probeOneYearsWithRetry(id, sys);
    if (result.hits_by_year) {
      snapshot[id] = { hits_by_year: result.hits_by_year, checked_at: checkedAt, error: null };
      if (result.note) snapshot[id].note = result.note;
      const yearsFound = Object.keys(result.hits_by_year).length;
      console.log(`${yearsFound}年分${result.note ? "（不一致あり）" : ""}`);
      okCount++;
    } else {
      snapshot[id] = { hits_by_year: null, checked_at: checkedAt, error: result.error };
      console.log(`ERROR: ${result.error}`);
      errCount++;
    }
    if (i < autoIds.length - 1) await sleep(SLEEP_MS);
  }

  for (const id of manualIds) {
    snapshot[id] = { hits_by_year: null, checked_at: checkedAt, manual: true, manual_reason: systems[id].manual_reason || null };
  }

  const outPath = join(pipelineDir, `probe-years-${label}.json`);
  writeFileSync(outPath, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
  console.log(`\n保存: ${outPath}`);
  console.log(`auto実行結果: 年別取得成功 ${okCount}件 / エラー ${errCount}件（母数 ${autoIds.length}件）`);

  const noteIds = autoIds.filter((id) => snapshot[id].note);
  if (noteIds.length) {
    console.log(`\n=== 合計不一致・部分エラーあり（${noteIds.length}件） ===`);
    for (const id of noteIds) console.log(`  - ${id}（${systems[id].name}）: ${snapshot[id].note}`);
  }

  const erroredIds = autoIds.filter((id) => snapshot[id].error);
  console.log(`\n=== エラー一覧（${erroredIds.length}件） ===`);
  for (const id of erroredIds) console.log(`  - ${id}（${systems[id].name}）: ${snapshot[id].error}`);
}

main().catch((e) => {
  console.error("致命的エラー:", e);
  process.exitCode = 1;
});
