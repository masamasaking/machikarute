// L1制度データ（data/raw・data/verified）のスキーマ・欠損・命名の整合テスト。
// 実行: node --test tests/*.test.mjs   （依存パッケージなし・Node 20+）
//
// 方針
// - 既存の scripts/validate.mjs（found のみ・raw のみ）を置き換えない。重ねて検査する追加の網。
// - raw と verified の両方を検査する（app/data.js のビルド元は verified）。
// - 現データに既知の不備があるものは KNOWN_* に列挙して通す。列挙は「直すまでの台帳」であり、
//   直した（＝該当がなくなった）のに台帳に残っている場合もテストを落として、台帳の陳腐化を防ぐ。
//   データの修正は高リスク（AGENTS.md）なので、このテストは修正せず検知と記録だけを行う。
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { loadJsonDir, runCompare, compare, parseYen } from "./helpers/dom-harness.mjs";

const ITEM_KEYS = ["kodomo_iryo", "judo_iryo", "kyuin_ki", "pulse_oximeter", "hijo_dengen", "dokuji_teate", "hoiku_ukeire", "coordinator"];
const STATUSES = ["found", "not_found", "unconfirmed"];
const CONFIDENCES = ["high", "medium", "low"];

// municipality_id の都道府県部（data/SCHEMA.md「<都道府県ローマ字>-<市区名ローマ字>」）→ pref 表記
const PREF_BY_ROMAJI = {
  hokkaido: "北海道", aomori: "青森県", iwate: "岩手県", miyagi: "宮城県", akita: "秋田県", yamagata: "山形県", fukushima: "福島県",
  ibaraki: "茨城県", tochigi: "栃木県", gunma: "群馬県", saitama: "埼玉県", chiba: "千葉県", tokyo: "東京都", kanagawa: "神奈川県",
  niigata: "新潟県", toyama: "富山県", ishikawa: "石川県", fukui: "福井県", yamanashi: "山梨県", nagano: "長野県", gifu: "岐阜県",
  shizuoka: "静岡県", aichi: "愛知県", mie: "三重県", shiga: "滋賀県", kyoto: "京都府", osaka: "大阪府", hyogo: "兵庫県",
  nara: "奈良県", wakayama: "和歌山県", tottori: "鳥取県", shimane: "島根県", okayama: "岡山県", hiroshima: "広島県", yamaguchi: "山口県",
  tokushima: "徳島県", kagawa: "香川県", ehime: "愛媛県", kochi: "高知県", fukuoka: "福岡県", saga: "佐賀県", nagasaki: "長崎県",
  kumamoto: "熊本県", oita: "大分県", miyazaki: "宮崎県", kagoshima: "鹿児島県", okinawa: "沖縄県",
};
// 東京23区（「区」で終わる自治体名を持てるのは東京都の特別区だけ。政令市の行政区は収録単位ではない）
const TOKYO_23 = ["chiyoda", "chuo", "minato", "shinjuku", "bunkyo", "taito", "sumida", "koto", "shinagawa", "meguro", "ota", "setagaya", "shibuya", "nakano", "suginami", "toshima", "kita", "arakawa", "itabashi", "nerima", "adachi", "katsushika", "edogawa"];

// ---- 既知の不備の台帳（PR説明「Needs decision」に対応。直したらここから消す） ----
// details のキーが ASCII snake_case でない（"hiyō" はマクロン付き。他の自治体は jiko_futan 等を使う）
const KNOWN_NON_ASCII_DETAIL_KEYS = new Set(["tokyo-setagaya/hijo_dengen/hiyō"]);
// *_kubun の値が金額（数値）でない。kyuin_ki は比較表で kubun を参照しないため現状の表示影響はない
const KNOWN_NON_NUMERIC_KUBUN = new Set(["tokyo-meguro/kyuin_ki/kijun_gaku_kubun/一体型"]);
// 出典が http（https でない）。validate.mjs は http を許容している
const KNOWN_HTTP_SOURCES = new Set(["tokyo-shinagawa/dokuji_teate"]);
// 画面に表示される金額が source.quote に見当たらない（docs/PLAN-L1L2-AUDIT-P0.md A1・承認待ち）
const KNOWN_DISPLAYED_AMOUNT_NOT_IN_QUOTE = new Set(["aichi-nagoya/pulse_oximeter/157500"]);
// status=not_found（制度が無いことを確認済み）の4件。注意文が出ない表示になる（同 A4・承認待ち）
const KNOWN_NOT_FOUND = new Set(["kyoto-kyoto/dokuji_teate", "osaka-osaka/dokuji_teate", "osaka-toyonaka/dokuji_teate", "tokyo-suginami/hijo_dengen"]);

const AMOUNT_KEY_RE = /^(kijun_gaku|getsu_gaku|nen_gaku|ichijikin)/;

/** 台帳と実測を突き合わせる：未登録の新規該当は失敗、台帳に残った解消済み項目も失敗 */
function assertLedger(found, known, what) {
  const unexpected = [...found].filter((k) => !known.has(k));
  const stale = [...known].filter((k) => !found.has(k));
  assert.deepEqual(unexpected, [], `${what}: 新たな該当（データを直すか、判断のうえ台帳に追加）`);
  assert.deepEqual(stale, [], `${what}: 台帳に残っているが解消済み（台帳から削除する）`);
}

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isValidIsoDate = (s) => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

for (const dir of ["raw", "verified"]) {
  const files = loadJsonDir(dir);

  describe(`data/${dir}: ファイルと自治体の識別子`, () => {
    test("1件以上ある", () => assert.ok(files.length > 0));

    test("ファイル名 = <id>.json、id は <都道府県>-<市区> のローマ字小文字", () => {
      for (const { file, json } of files) {
        assert.equal(file, `${json.id}.json`, `${file}: ファイル名と id が一致しない`);
        assert.match(json.id, /^[a-z]+-[a-z]+$/, `${file}: id の形式`);
      }
    });

    test("id・（pref, name）の組が重複しない", () => {
      const ids = files.map((f) => f.json.id);
      assert.equal(new Set(ids).size, ids.length, "id の重複");
      const names = files.map((f) => `${f.json.pref}/${f.json.name}`);
      assert.equal(new Set(names).size, names.length, "同じ都道府県に同名の自治体が複数ある");
    });

    test("トップレベルのキーは id/name/pref/collected_at/items のみ", () => {
      for (const { file, json } of files) {
        assert.deepEqual(Object.keys(json).sort(), ["collected_at", "id", "items", "name", "pref"], file);
      }
    });

    test("pref は id の都道府県部と一致する（命名の不整合を検出）", () => {
      for (const { file, json } of files) {
        const romaji = json.id.split("-")[0];
        assert.ok(PREF_BY_ROMAJI[romaji], `${file}: 未知の都道府県ローマ字 ${romaji}`);
        assert.equal(json.pref, PREF_BY_ROMAJI[romaji], `${file}: pref=${json.pref} が id と食い違う`);
      }
    });

    test("name は空白・制御文字を含まず、市/区/町/村で終わる。区は東京23区のみ", () => {
      for (const { file, json } of files) {
        assert.equal(typeof json.name, "string", file);
        assert.equal(json.name, json.name.normalize("NFKC"), `${file}: name に互換文字（全角英数等）`);
        assert.doesNotMatch(json.name, /[\s　\p{Cc}]/u, `${file}: name に空白`);
        assert.match(json.name, /[市区町村]$/, `${file}: name=${json.name}`);
        const ward = json.name.endsWith("区");
        const is23 = json.id.startsWith("tokyo-") && TOKYO_23.includes(json.id.slice(6));
        assert.equal(ward, is23, `${file}: 区の名乗りと東京23区の一覧が一致しない`);
      }
    });

    test("collected_at は実在する YYYY-MM-DD で、未来日でない", () => {
      const today = new Date().toISOString().slice(0, 10);
      for (const { file, json } of files) {
        assert.ok(isValidIsoDate(json.collected_at), `${file}: collected_at=${json.collected_at}`);
        assert.ok(json.collected_at <= today, `${file}: 未来日 ${json.collected_at}`);
      }
    });
  });

  describe(`data/${dir}: 8項目の構造と語彙`, () => {
    test("items は8項目ちょうど（欠落も余分もない）", () => {
      for (const { file, json } of files) {
        assert.ok(isPlainObject(json.items), file);
        assert.deepEqual(Object.keys(json.items).sort(), [...ITEM_KEYS].sort(), file);
      }
    });

    test("全statusで status/confidence が語彙内、summary は空でない、details はオブジェクト", () => {
      // validate.mjs は found のみ confidence を検査する。未確認・not_found も画面に出るため全件を見る
      for (const { file, json } of files) {
        for (const key of ITEM_KEYS) {
          const it = json.items[key];
          const at = `${file} ${key}`;
          assert.ok(STATUSES.includes(it.status), `${at}: status=${it.status}`);
          assert.ok(CONFIDENCES.includes(it.confidence), `${at}: confidence=${it.confidence}`);
          assert.equal(typeof it.summary, "string", at);
          assert.ok(it.summary.trim().length > 0, `${at}: summary が空`);
          assert.ok(isPlainObject(it.details), `${at}: details`);
          if ("note" in it) assert.equal(typeof it.note, "string", `${at}: note`);
          assert.deepEqual(Object.keys(it).filter((k) => !["status", "summary", "details", "source", "confidence", "note"].includes(k)), [], `${at}: 未知のキー`);
        }
      }
    });

    test("found は source.url・quote・page_title を持つ（validate.mjs が見ない page_title を含む）", () => {
      for (const { file, json } of files) {
        for (const key of ITEM_KEYS) {
          const it = json.items[key];
          if (it.status !== "found") continue;
          const at = `${file} ${key}`;
          assert.ok(isPlainObject(it.source), `${at}: source`);
          for (const f of ["url", "quote", "page_title"]) {
            assert.equal(typeof it.source[f], "string", `${at}: source.${f}`);
            assert.ok(it.source[f].trim().length > 0, `${at}: source.${f} が空`);
          }
        }
      }
    });

    test("source.url は（statusによらず）http/https の絶対URL。href に入るため javascript: 等を許さない", () => {
      // app/app.js は source.url を esc() だけで href に入れる（docs/PLAN-L1L2-AUDIT-P0.md A8）。
      // コード側の対策が承認されるまで、データ側で危険スキームの混入を止める
      const http = new Set();
      for (const { file, json } of files) {
        for (const key of ITEM_KEYS) {
          const src = json.items[key].source;
          if (src == null) continue;
          const at = `${file} ${key}`;
          assert.ok(isPlainObject(src), `${at}: source`);
          if (src.url == null) continue;
          let u;
          assert.doesNotThrow(() => { u = new URL(src.url); }, `${at}: URLとして解釈できない ${src.url}`);
          assert.ok(["http:", "https:"].includes(u.protocol), `${at}: スキーム ${u.protocol}`);
          assert.equal(src.url, src.url.trim(), `${at}: 前後に空白`);
          if (u.protocol === "http:") http.add(`${json.id}/${key}`);
        }
      }
      assertLedger(http, KNOWN_HTTP_SOURCES, "http の出典");
    });

    test("details のキーは ASCII snake_case（表記ゆれ・非ASCIIキーの検出）", () => {
      const bad = new Set();
      for (const { json } of files) {
        for (const key of ITEM_KEYS) {
          for (const k of Object.keys(json.items[key].details)) {
            if (!/^[a-z][a-z0-9_]*$/.test(k)) bad.add(`${json.id}/${key}/${k}`);
          }
        }
      }
      assertLedger(bad, KNOWN_NON_ASCII_DETAIL_KEYS, "非ASCII/非snake_caseのキー");
    });
  });

  describe(`data/${dir}: 金額フィールド`, () => {
    test("金額（kijun_gaku*/getsu_gaku*/nen_gaku*/ichijikin*）は 0以上の整数か null、区分は {名前: 整数}", () => {
      const nonNumericKubun = new Set();
      for (const { file, json } of files) {
        for (const key of ITEM_KEYS) {
          for (const [k, v] of Object.entries(json.items[key].details)) {
            if (!AMOUNT_KEY_RE.test(k)) continue;
            const at = `${file} ${key}.${k}`;
            if (v === null) continue;
            if (typeof v === "number") {
              assert.ok(Number.isInteger(v) && v >= 0, `${at}=${v} は円の整数でない`);
              continue;
            }
            assert.ok(isPlainObject(v), `${at}: 数値・null・区分オブジェクトのいずれでもない`);
            for (const [kk, vv] of Object.entries(v)) {
              if (typeof vv === "number") assert.ok(Number.isInteger(vv) && vv >= 0, `${at}.${kk}=${vv}`);
              else if (vv !== null) nonNumericKubun.add(`${json.id}/${key}/${k}/${kk}`);
            }
          }
        }
      }
      assertLedger(nonNumericKubun, KNOWN_NON_NUMERIC_KUBUN, "区分の値が金額でない");
    });

    test("found 以外の項目は金額を持たない（比較表・ヒーローが status を見ずに金額を拾うため）", () => {
      // app/app.js の amountOf()/heroProof() は status を参照しない（PLAN-L1L2-AUDIT-P0.md A6「付随する穴」）。
      // 未確認の項目に数値が入ると、画面に出ない値で相手側の「多い」表示やヒーローの差額が決まってしまう
      for (const { file, json } of files) {
        for (const key of ITEM_KEYS) {
          const it = json.items[key];
          if (it.status === "found") continue;
          for (const [k, v] of Object.entries(it.details)) {
            if (!AMOUNT_KEY_RE.test(k)) continue;
            const hasNumber = typeof v === "number" || (isPlainObject(v) && Object.values(v).some((x) => typeof x === "number"));
            assert.ok(!hasNumber, `${file} ${key}: status=${it.status} なのに ${k} に数値がある`);
          }
        }
      }
    });

    test("所得制限の記載なしフラグは shotoku_seigen=false のときだけ立つ（SCHEMA v1.1 §3）", () => {
      for (const { file, json } of files) {
        for (const key of ITEM_KEYS) {
          const d = json.items[key].details;
          if ("shotoku_seigen" in d) assert.equal(typeof d.shotoku_seigen, "boolean", `${file} ${key}`);
          if ("shotoku_seigen_kisai_nashi" in d) {
            assert.equal(d.shotoku_seigen_kisai_nashi, true, `${file} ${key}: false を書くならキーごと省く`);
            assert.equal(d.shotoku_seigen, false, `${file} ${key}: 記載なしなのに所得制限ありになっている`);
          }
          if ("genbutsu" in d) assert.equal(typeof d.genbutsu, "boolean", `${file} ${key}: genbutsu`);
        }
      }
    });

    test("子ども医療費・重度医療・保育の必須 details（SCHEMA の固定構造）", () => {
      for (const { file, json } of files) {
        const { kodomo_iryo: k, judo_iryo: j, hoiku_ukeire: h } = json.items;
        for (const f of ["tsuin_made", "nyuin_made", "jiko_futan"]) assert.equal(typeof k.details[f], "string", `${file} kodomo_iryo.${f}`);
        for (const f of ["taisho", "jiko_futan"]) assert.equal(typeof j.details[f], "string", `${file} judo_iryo.${f}`);
        assert.equal(typeof h.details.taisei, "string", `${file} hoiku_ukeire.taisei`);
      }
    });

    test("status=not_found は台帳の4件のみ（新規の not_found は「制度がない」と読まれるため要判断）", () => {
      const nf = new Set();
      for (const { json } of files) for (const key of ITEM_KEYS) if (json.items[key].status === "not_found") nf.add(`${json.id}/${key}`);
      assertLedger(nf, KNOWN_NOT_FOUND, "not_found");
    });
  });
}

describe("data/raw と data/verified の対応", () => {
  const raw = new Map(loadJsonDir("raw").map((f) => [f.file, f.json]));
  const verified = new Map(loadJsonDir("verified").map((f) => [f.file, f.json]));

  test("verified の自治体はすべて raw にもある（検証を経ずに verified へ入った自治体がない）", () => {
    for (const f of verified.keys()) assert.ok(raw.has(f), `${f}: raw に無い`);
  });

  test("raw と verified の内容一致（診断のみ・失敗にしない）", (t) => {
    // 「raw ≡ verified を CI で強制するか」は承認待ち（PLAN-L1L2-AUDIT-P0.md B-A7-2）。
    // raw に新規収集→監査→verified へ昇格という運用では一時的な不一致が正当でありうるため、ここでは報告に留める
    const diff = [...verified.keys()].filter((f) => raw.has(f) && JSON.stringify(raw.get(f)) !== JSON.stringify(verified.get(f)));
    t.diagnostic(diff.length ? `raw と内容が異なる verified: ${diff.join(", ")}` : `raw と verified は ${verified.size} 件すべて一致`);
  });
});

describe("画面に表示される金額と出典引用の突合（app/app.js の表示をそのまま検査）", () => {
  // validate.mjs は details.kijun_gaku/getsu_gaku だけを引用と突合するが、比較表は maxVariant で
  // 区分の最大額を表示する。ここでは実際に app.js で描画した金額が引用文中にあるかを見る
  const data = loadJsonDir("verified").map((f) => f.json);
  const LABEL_TO_KEY = {
    "吸引器・吸入器の給付": "kyuin_ki",
    "パルスオキシメーターの給付": "pulse_oximeter",
    "非常用電源・停電への備え": "hijo_dengen",
    "自治体独自の手当": "dokuji_teate",
  };
  // validate.mjs の numbersInQuote と同じ正規化（全角数字・桁区切り・万単位・ピリオド区切り）
  function numbersInQuote(quote) {
    const norm = String(quote || "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    const nums = (norm.match(/[0-9][0-9,，]*/g) || []).map((s) => parseInt(s.replace(/[,，]/g, ""), 10));
    for (const m of norm.matchAll(/([0-9]+(?:\.[0-9]+)?)万/g)) nums.push(Math.round(parseFloat(m[1]) * 10000));
    for (const m of norm.matchAll(/[0-9]{1,3}(?:\.[0-9]{3})+/g)) nums.push(parseInt(m[0].replace(/\./g, ""), 10));
    return nums;
  }

  test("表示金額が引用に無いものは台帳の既知1件のみ", () => {
    const app = runCompare(data);
    const mismatches = new Set();
    let checked = 0;
    for (const m of data) {
      const other = data.find((x) => x.id !== m.id);
      const rows = compare(app, m.id, other.id);
      for (const row of rows) {
        const key = LABEL_TO_KEY[row.label];
        if (!key) continue;
        const shown = parseYen(row.cells[0].amountText);
        if (shown === null) continue;
        checked++;
        if (!numbersInQuote(m.items[key].source?.quote).includes(shown)) mismatches.add(`${m.id}/${key}/${shown}`);
      }
    }
    assert.ok(checked > 100, `検査した表示金額が少なすぎる（${checked}件）。描画の解析が壊れている可能性`);
    assertLedger(mismatches, KNOWN_DISPLAYED_AMOUNT_NOT_IN_QUOTE, "表示金額が引用に無い");
  });
});
