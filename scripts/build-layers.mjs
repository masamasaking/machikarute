// data/gikai/*.json（_始まり・SCHEMA除く）→ app/gikai.js（GIKAI + GIKAI_STATS + theme_keys付与）
// data/yasashii/*.json（噛み砕き3層。date+kaigiでtopicに対応付け）→ 上記gikaiのtopicへマージ（原本のdata/gikaiは書き換えない）
// data/genzaichi/*.json（現在地サマリー。P0-EDITORIAL-GUIDELINES v1.2裁定2）→ app/genzaichi.js
// data/shigen/shigen.json           → app/shigen.js
// data/kokkai/kokkai.json           → app/kokkai.js
// data/pipeline/probe-years-*.json  → app/gikai.js GIKAI_STATS.hits_by_year
// テーマ→L1/L2マッピング              → app/theme-map.js
// どの層もファイルが無ければ空オブジェクトを出力する（アプリは欠損に耐える）
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const gikaiDir = join(root, "data", "gikai");
const yasashiiDir = join(root, "data", "yasashii");
const genzaichiDir = join(root, "data", "genzaichi");
const shigenFile = join(root, "data", "shigen", "shigen.json");
const kokkaiFile = join(root, "data", "kokkai", "kokkai.json");
const pipelineDir = join(root, "data", "pipeline");

// ---- probe（会議録検索システムの全期間ヒット数・機械計数） ----
// data/pipeline/probe-*.json の最新（ファイル名ソート末尾）を読む。無ければ空。
// 構造: { "<municipality_id>": { "hits": number | null, ... } }
let probe = {};
if (existsSync(pipelineDir)) {
  // probe-years-*.json を誤って拾わないよう、総数probeは probe-YYYY-MM.json のみに限定（Codexレビュー[A][Critical]）
  const probeFiles = readdirSync(pipelineDir)
    .filter((f) => /^probe-\d{4}-\d{2}\.json$/.test(f))
    .sort();
  const latest = probeFiles[probeFiles.length - 1];
  if (latest) {
    try {
      probe = JSON.parse(readFileSync(join(pipelineDir, latest), "utf8"));
    } catch (e) {
      console.error(`probe: JSONパース不能（${latest}）: ${e.message}`);
      probe = {};
    }
  }
}

// ---- テーマ正規化（LLM不使用・キーワード規則。SPEC-GIKAI-VIEW.md §1-2） ----
const THEME_RULES = [
  ["hoiku", /保育|こども園|幼稚園|通園|入園|こども誰でも/],
  ["gakko", /学校|就学|通学|修学旅行|登下校|看護師配置|付き添い|付添|学童|放課後|スクール|教育/],
  ["respite", /レスパイト|短期入所|ショートステイ|一時預かり|預かり|留守番看護/],
  ["saigai", /災害|避難|非常用電源|停電|蓄電池|発電機|防災/],
  ["soudan", /コーディネーター|相談|支援センター|協議会|連携/],
  ["ikou", /18歳|移行|成人|卒業後|18の壁/],
];

function themeKeysFor(text) {
  const s = String(text || "");
  const keys = [];
  for (const [key, re] of THEME_RULES) if (re.test(s)) keys.push(key);
  return keys;
}

function isUsableGikaiFile(f) {
  if (!f.endsWith(".json")) return false;
  if (f.startsWith("_")) return false; // fixture
  if (/^schema/i.test(f)) return false; // SCHEMA-GIKAI.md はそもそも.json外だが念のため名前でも除外
  return true;
}

// ---- gikai ----
const gikai = {};
const gikaiErrors = [];
if (existsSync(gikaiDir)) {
  for (const f of readdirSync(gikaiDir).filter(isUsableGikaiFile).sort()) {
    try {
      const j = JSON.parse(readFileSync(join(gikaiDir, f), "utf8"));
      if (!j.id) throw new Error("missing key: id");
      // theme_keysはtopic固有のテキスト（gist＋kaigi＋quote）のみから付与する。
      // 自治体全体のthemesを混ぜると全topicにタグが継承され過剰になるため使わない
      if (Array.isArray(j.topics)) {
        for (const t of j.topics) {
          t.theme_keys = themeKeysFor(`${t.gist || ""}${t.kaigi || ""}${t.quote || ""}`);
        }
      }
      gikai[j.id] = j;
    } catch (e) {
      gikaiErrors.push(`${f}: ${e.message}`);
    }
  }
}
if (gikaiErrors.length) {
  console.error("gikai: スキーマ不備でスキップ:\n" + gikaiErrors.join("\n"));
}

// ---- yasashii（噛み砕き3層）をgikaiのtopicへマージ ----
// data/yasashii/<municipality_id>.json: { id, items: [{match: {date, kaigi, gist_head?}, yasashii, kimatta_mikettei, seikatsu_eikyo}] }
// P0-EDITORIAL-GUIDELINES v1.1 裁定1: date+kaigiは一意でない（同日同会議に複数topicがあり得る）。
// 対応付け: date+kaigiで候補を絞り、候補が複数ならtopic.gistがmatch.gist_headで始まるもの1件に絞る。
// 一意に決まらなければマージしない（安全側・現行表示のまま）。gist_head無しの旧形式itemは
// date+kaigiだけで一意に決まる場合のみマージする（候補が複数なら絞りようがないのでスキップ）。
// 原本のdata/gikaiは書き換えず、この層内のオブジェクトにのみ追記する。
let yasashiiMerged = 0;
let yasashiiSkipped = 0;
let yasashiiFiles = 0;
if (existsSync(yasashiiDir)) {
  for (const f of readdirSync(yasashiiDir).filter((f) => f.endsWith(".json"))) {
    let y;
    try {
      y = JSON.parse(readFileSync(join(yasashiiDir, f), "utf8"));
    } catch (e) {
      console.error(`yasashii: JSONパース不能（${f}）: ${e.message}`);
      continue;
    }
    yasashiiFiles++;
    const g = gikai[y && y.id];
    const yItems = Array.isArray(y && y.items) ? y.items : [];
    if (!g || !Array.isArray(g.topics) || !yItems.length) continue;

    // date+kaigi単位でtopic候補をグルーピング（一意キーではないため配列で持つ）
    const byKey = new Map();
    for (const t of g.topics) {
      if (!t.date || !t.kaigi) continue;
      const key = `${t.date}|${t.kaigi}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(t);
    }

    for (const yt of yItems) {
      const match = yt && yt.match;
      if (!match || !match.date || !match.kaigi) continue;
      const candidates = byKey.get(`${match.date}|${match.kaigi}`) || [];
      let target = null;
      if (candidates.length === 1) {
        target = candidates[0];
      } else if (candidates.length > 1 && typeof match.gist_head === "string" && match.gist_head) {
        const narrowed = candidates.filter((t) => String(t.gist || "").startsWith(match.gist_head));
        if (narrowed.length === 1) target = narrowed[0];
      }
      if (!target) { yasashiiSkipped++; continue; }
      let matched = false;
      if (typeof yt.yasashii === "string" && yt.yasashii) { target.yasashii = yt.yasashii; matched = true; }
      if (typeof yt.kimatta_mikettei === "string" && yt.kimatta_mikettei) { target.kimatta_mikettei = yt.kimatta_mikettei; matched = true; }
      if (typeof yt.seikatsu_eikyo === "string" && yt.seikatsu_eikyo) { target.seikatsu_eikyo = yt.seikatsu_eikyo; matched = true; }
      if (matched) yasashiiMerged++; else yasashiiSkipped++;
    }
  }
}

// ---- probe-years（会議録検索システムの年別ヒット数・機械計数） ----
// data/pipeline/probe-years-*.json の最新（ファイル名ソート末尾）を読む。無ければ空。
// 構造: { "<municipality_id>": { "hits_by_year": {"2015": 3, ...} | null, ... } }
let probeYears = {};
if (existsSync(pipelineDir)) {
  const probeYearsFiles = readdirSync(pipelineDir)
    .filter((f) => f.startsWith("probe-years-") && f.endsWith(".json"))
    .sort();
  const latest = probeYearsFiles[probeYearsFiles.length - 1];
  if (latest) {
    try {
      probeYears = JSON.parse(readFileSync(join(pipelineDir, latest), "utf8"));
    } catch (e) {
      console.error(`probe-years: JSONパース不能（${latest}）: ${e.message}`);
      probeYears = {};
    }
  }
}

// ---- gikai 自治体別集計（GIKAI_STATS） ----
// gikai本体・probe（総数）・probe-years（年次）のいずれかにキーがある自治体は全て集計対象にする
// （L3収録が無くても、機械計数の言及数・年次推移だけは見せられるようにするため）
const gikaiStats = {};
const statIds = new Set([...Object.keys(gikai), ...Object.keys(probe), ...Object.keys(probeYears)]);
for (const id of statIds) {
  const g = gikai[id];
  const topics = g && Array.isArray(g.topics) ? g.topics : [];
  const themeCounts = {};
  for (const [key] of THEME_RULES) themeCounts[key] = 0;
  let latestDate = null;
  for (const t of topics) {
    for (const key of t.theme_keys || []) themeCounts[key] = (themeCounts[key] || 0) + 1;
    if (t.date && (!latestDate || t.date > latestDate)) latestDate = t.date;
  }
  const hits = probe[id] && typeof probe[id].hits === "number" ? probe[id].hits : null;
  let hitsByYear = null;
  const rawByYear = probeYears[id] && probeYears[id].hits_by_year;
  if (rawByYear && typeof rawByYear === "object") {
    const cleaned = {};
    let any = false;
    for (const [y, v] of Object.entries(rawByYear)) {
      if (typeof v === "number") { cleaned[y] = v; any = true; }
    }
    if (any) hitsByYear = cleaned;
  }
  gikaiStats[id] = { topic_count: topics.length, latest_date: latestDate, theme_counts: themeCounts, hits_total: hits, hits_by_year: hitsByYear };
}

// ---- shigen ----
// 収集側の正データ（data/shigen/shigen.json: municipalities配下にjihatsu/houday等のフラットなキー）を
// アプリ期待形（SHIGEN[id].counts.{jido_hattatsu,hokago_day,tanki_nyusho,homon_kango} 等）へ写像する。
// 生データは書き換えず、変換はこの層でのみ行う。
let shigen = {};
if (existsSync(shigenFile)) {
  try {
    const raw = JSON.parse(readFileSync(shigenFile, "utf8"));
    const sources = raw.sources || [];
    const dataDate = sources[0]?.data_date || null;
    for (const [id, m] of Object.entries(raw.municipalities || {})) {
      shigen[id] = {
        counts: {
          jido_hattatsu: m.jihatsu ?? null,
          hokago_day: m.houday ?? null,
          tanki_nyusho: m.tanki_nyusho ?? null,
          homon_kango: m.homon_kango ?? null,
        },
        ikea_taio_flag: m.iryou_taio_flag ?? null,
        sources,
        data_date: dataDate,
      };
    }
  } catch (e) {
    console.error(`shigen: JSONパース不能: ${e.message}`);
    shigen = {};
  }
}

// ---- genzaichi（現在地サマリー・答えファースト） ----
// data/genzaichi/<municipality_id>.json: { id, themes: { <theme>: { kotae: {status, text}, wakatta: [{text, source_ref}] } } }
// 別エージェントが並行生成中。ディレクトリ・ファイルが無ければ空オブジェクト（UIはカード非表示で動く）。
// _始まりはfixtureとしてスキップ。原本は書き換えず、id→themesの索引に写像するだけ。
const genzaichi = {};
let genzaichiFiles = 0;
if (existsSync(genzaichiDir)) {
  for (const f of readdirSync(genzaichiDir).filter((f) => f.endsWith(".json") && !f.startsWith("_"))) {
    let j;
    try {
      j = JSON.parse(readFileSync(join(genzaichiDir, f), "utf8"));
    } catch (e) {
      console.error(`genzaichi: JSONパース不能（${f}）: ${e.message}`);
      continue;
    }
    if (!j || !j.id || !j.themes || typeof j.themes !== "object") {
      console.error(`genzaichi: スキーマ不備でスキップ（${f}）: id/themesがない`);
      continue;
    }
    genzaichiFiles++;
    genzaichi[j.id] = j.themes;
  }
}

// ---- kokkai ----
// data/kokkai/kokkai.json は別エージェントが並行収集中。無ければ空オブジェクトを出力する。
let kokkai = {};
if (existsSync(kokkaiFile)) {
  try {
    kokkai = JSON.parse(readFileSync(kokkaiFile, "utf8"));
  } catch (e) {
    console.error(`kokkai: JSONパース不能: ${e.message}`);
    kokkai = {};
  }
}

writeFileSync(
  join(root, "app", "gikai.js"),
  `// generated by scripts/build-layers.mjs — 手で編集しない\n` +
    `window.MACHIKARUTE_GIKAI = ${JSON.stringify(gikai, null, 1)};\n` +
    `window.MACHIKARUTE_GIKAI_STATS = ${JSON.stringify(gikaiStats, null, 1)};\n`
);
writeFileSync(
  join(root, "app", "shigen.js"),
  `// generated by scripts/build-layers.mjs — 手で編集しない\nwindow.MACHIKARUTE_SHIGEN = ${JSON.stringify(shigen, null, 1)};\n`
);
writeFileSync(
  join(root, "app", "kokkai.js"),
  `// generated by scripts/build-layers.mjs — 手で編集しない\nwindow.MACHIKARUTE_KOKKAI = ${JSON.stringify(kokkai, null, 1)};\n`
);
writeFileSync(
  join(root, "app", "genzaichi.js"),
  `// generated by scripts/build-layers.mjs — 手で編集しない\nwindow.MACHIKARUTE_GENZAICHI = ${JSON.stringify(genzaichi, null, 1)};\n`
);

// ---- テーマ→L1/L2マッピング（P0-IA.md §1画面2の定義を一元化。data由来ではなく設計上の固定値） ----
// l1: data.js の items キー（画面2「いま使える制度」）／ l2: shigen.js の counts キー（画面2「受け皿の実数」）
// 該当なしは空配列（UI側は「この項目の制度データはまだ収録していません」を表示し、例外は投げない）
const THEME_MAP = {
  hoiku:   { l1: ["hoiku_ukeire"], l2: ["jido_hattatsu"] },
  gakko:   { l1: [], l2: [] },
  respite: { l1: [], l2: ["tanki_nyusho"] },
  saigai:  { l1: ["hijo_dengen", "kyuin_ki", "pulse_oximeter"], l2: [] },
  soudan:  { l1: ["coordinator"], l2: [] },
  ikou:    { l1: [], l2: [] },
};
writeFileSync(
  join(root, "app", "theme-map.js"),
  `// generated by scripts/build-layers.mjs — 手で編集しない\nwindow.MACHIKARUTE_THEME_MAP = ${JSON.stringify(THEME_MAP, null, 1)};\n`
);

console.log(
  `OK: gikai ${Object.keys(gikai).length}自治体 → app/gikai.js（GIKAI_STATS ${Object.keys(gikaiStats).length}自治体分含む）` +
  ` / yasashii ${yasashiiFiles}ファイル読み込み・${yasashiiMerged}topicにマージ・${yasashiiSkipped}件は対応先を一意に決められずスキップ` +
  ` / genzaichi ${genzaichiFiles}ファイル・${Object.keys(genzaichi).length}自治体 → app/genzaichi.js` +
  ` / probe-years ${Object.keys(probeYears).length}自治体分` +
  ` / shigen ${Object.keys(shigen).length}自治体 → app/shigen.js` +
  ` / kokkai ${existsSync(kokkaiFile) ? "あり" : "なし（空オブジェクト）"} → app/kokkai.js` +
  ` / theme-map → app/theme-map.js`
);
