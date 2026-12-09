// 比較カルテ（app/app.js）の比較・選抜ロジックのテスト。app.js は無改変のまま vm で実行する。
// データはすべて合成（tests/helpers/synthetic.mjs）。
//
// { todo: ... } のテストは「既知の不具合で、修正が人間承認待ち」のもの。実行はされ、失敗しても
// スイートは緑のまま TODO として報告される。修正されて通るようになったら todo を外す。
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { runCompare, compare, parseYen } from "./helpers/dom-harness.mjs";
import { muni } from "./helpers/synthetic.mjs";

const ROW = { kodomo: 0, judo: 1, kyuin: 2, pulse: 3, dengen: 4, teate: 5, hoiku: 6, coord: 7, shigen: 8 };
const amountsOf = (row) => row.cells.map((c) => parseYen(c.amountText));
const leadsOf = (row) => row.cells.map((c) => c.lead);

describe("初期表示", () => {
  test("2つのセレクトに id 順で選択肢が並び、先頭は未選択", () => {
    const app = runCompare([muni("c"), muni("a"), muni("b")]);
    for (const id of ["sel-a", "sel-b"]) {
      const values = [...app.el(id).innerHTML.matchAll(/<option value="([^"]*)">/g)].map((m) => m[1]);
      assert.deepEqual(values, ["", "test-a", "test-b", "test-c"]);
    }
  });

  test("自治体名・都道府県名はエスケープされる", () => {
    const app = runCompare([muni("a", {}, { name: '<img src=x onerror="x()">市' }), muni("b")]);
    assert.doesNotMatch(app.el("sel-a").innerHTML, /<img/);
    assert.match(app.el("sel-a").innerHTML, /&lt;img src=x onerror=&quot;x\(\)&quot;&gt;市/);
  });

  test("フッターに収録数と項目数を出す", () => {
    const app = runCompare([muni("a"), muni("b"), muni("c")]);
    assert.match(app.el("foot-meta").textContent, /収録: 3自治体 × 8項目/);
  });

  test("データが空でも例外を投げず、ヒーローを隠す", () => {
    const app = runCompare([]);
    assert.equal(app.el("hero-proof").hidden, true);
    assert.match(app.el("foot-meta").textContent, /データ取得: —/);
  });

  test(
    "フッターの取得日は、全自治体の取得日と食い違わない（取得日が複数あるとき1つの日付を名乗らない）",
    () => {
      const app = runCompare([muni("a", {}, { collected_at: "2026-01-01" }), muni("b", {}, { collected_at: "2026-02-01" })]);
      const shown = [...app.el("foot-meta").textContent.matchAll(/\d{4}-\d{2}-\d{2}/g)].map((m) => m[0]);
      for (const d of ["2026-01-01", "2026-02-01"]) assert.ok(shown.includes(d), `取得日 ${d} が表示に含まれない: ${shown}`);
    }
  );

  test("取得日が1種類なら、その日付だけを出す", () => {
    const app = runCompare([muni("a", {}, { collected_at: "2026-03-04" }), muni("b", {}, { collected_at: "2026-03-04" })]);
    const shown = [...app.el("foot-meta").textContent.matchAll(/\d{4}-\d{2}-\d{2}/g)].map((m) => m[0]);
    assert.deepEqual(shown, ["2026-03-04"]);
    assert.doesNotMatch(app.el("foot-meta").textContent, /〜/);
  });

  test("取得日が複数なら、並び順に関係なく最古〜最新を出す（先頭の自治体の日付を名乗らない）", () => {
    const app = runCompare([
      muni("a", {}, { collected_at: "2026-02-01" }),
      muni("b", {}, { collected_at: "2026-03-01" }),
      muni("c", {}, { collected_at: "2026-01-01" }),
    ]);
    const text = app.el("foot-meta").textContent;
    assert.match(text, /データ取得: 2026-01-01〜2026-03-01（自治体により異なります。各出典に記載）/);
  });
});

describe("比較の実行（入力チェック）", () => {
  const data = [muni("a"), muni("b")];

  test("片方が未選択なら注意を出し、カルテは隠したまま", () => {
    const app = runCompare(data);
    app.el("karte").hidden = true;
    app.el("sel-a").value = "test-a";
    app.el("sel-b").value = "";
    app.el("picker").dispatch("submit");
    assert.equal(app.el("picker-note").textContent, "2つの街を選んでください。");
    assert.equal(app.el("karte").hidden, true);
  });

  test("存在しない id は未選択と同じ扱い", () => {
    const app = runCompare(data);
    app.el("karte").hidden = true;
    compare(app, "test-a", "test-zzz");
    assert.equal(app.el("picker-note").textContent, "2つの街を選んでください。");
    assert.equal(app.el("karte").hidden, true);
  });

  test("同じ街どうしは比較しない", () => {
    const app = runCompare(data);
    app.el("karte").hidden = true;
    compare(app, "test-a", "test-a");
    assert.match(app.el("picker-note").textContent, /同じ街どうしは比較できません/);
    assert.equal(app.el("karte").hidden, true);
  });

  test("正しく選べば注意を消し、カルテを表示してスクロールする", () => {
    const app = runCompare(data);
    app.el("picker-note").textContent = "前回の注意";
    const rows = compare(app, "test-a", "test-b");
    assert.equal(app.el("picker-note").textContent, "");
    assert.equal(app.el("karte").hidden, false);
    assert.equal(app.el("karte").scrolled, 1);
    assert.equal(app.el("karte-title").textContent, "テスト市A と テスト市B のカルテ");
    assert.equal(rows.length, 9, "8項目＋地域の資源の9行");
    for (const r of rows) assert.equal(r.cells.length, 2, r.label);
  });

  test("左の列が「いま住んでいる街」、右が「引っ越し先」の順に並ぶ", () => {
    const app = runCompare(data);
    const rows = compare(app, "test-b", "test-a");
    assert.match(rows[0].cells[0].html, /テスト市B/);
    assert.match(rows[0].cells[1].html, /テスト市A/);
    assert.match(app.el("karte-cols").innerHTML, /テスト県 テスト市B<\/span><span>テスト県 テスト市A/);
  });
});

describe("表示金額の決め方（amountOf）", () => {
  test("吸引器は kijun_gaku だけを使い、区分の最大値は使わない（README の正規化ルール）", () => {
    const app = runCompare([
      muni("a", { kyuin_ki: { details: { kijun_gaku: 50000, kijun_gaku_kubun: { ネブライザー: 90000 }, kijun_gaku_nebulizer: 90000 } } }),
      muni("b"),
    ]);
    assert.deepEqual(amountsOf(compare(app, "test-a", "test-b")[ROW.kyuin]), [50000, null]);
  });

  test("パルスオキシメーターは kijun_gaku・kijun_gaku_*・区分の値の最大（人工呼吸器常時使用区分）", () => {
    const app = runCompare([
      muni("a", { pulse_oximeter: { details: { kijun_gaku: 40000, kijun_gaku_kubun: { 通常: 40000, 常時使用: 150000 }, kijun_gaku_joji: 120000 } } }),
      muni("b", { pulse_oximeter: { details: { kijun_gaku: null, kijun_gaku_kubun: { 区分1: 30000, 区分2: 60000 } } } }),
    ]);
    assert.deepEqual(amountsOf(compare(app, "test-a", "test-b")[ROW.pulse]), [150000, 60000]);
  });

  test("最大額の計算は数値以外（文字列・null）と kijun_gaku 以外のキーを無視する", () => {
    const app = runCompare([
      muni("a", { hijo_dengen: { details: { kijun_gaku: null, kijun_gaku_kubun: { 発電機: 80000, 蓄電池: "それぞれの基準額を合算", 予備: null }, getsu_gaku: 999999, nen_gaku: 999999 } } }),
      muni("b"),
    ]);
    assert.deepEqual(amountsOf(compare(app, "test-a", "test-b")[ROW.dengen]), [80000, null]);
  });

  test("金額が無く現物給付なら「現物給付」と出し、金額扱いにはしない", () => {
    const app = runCompare([
      muni("a", { hijo_dengen: { details: { kijun_gaku: null, genbutsu: true } } }),
      muni("b", { hijo_dengen: { details: { kijun_gaku: 100000 } } }),
    ]);
    const row = compare(app, "test-a", "test-b")[ROW.dengen];
    assert.match(row.cells[0].html, /現物給付/);
    assert.equal(parseYen(row.cells[0].amountText), null, "数値として扱わない");
    assert.deepEqual(leadsOf(row), [false, false], "現物給付と金額は大小比較しない");
  });

  test("金額と現物給付の両方があれば金額を優先して出す", () => {
    const app = runCompare([muni("a", { hijo_dengen: { details: { kijun_gaku: 212000, genbutsu: true } } }), muni("b")]);
    const row = compare(app, "test-a", "test-b")[ROW.dengen];
    assert.equal(parseYen(row.cells[0].amountText), 212000);
    assert.doesNotMatch(row.cells[0].html, /現物給付/);
  });

  test("独自手当は getsu_gaku（月額）だけを使い、年額・区分は使わない", () => {
    const app = runCompare([
      muni("a", { dokuji_teate: { details: { getsu_gaku: 15500, getsu_gaku_kubun: { "1級": 20000 }, nen_gaku: 300000 } } }),
      muni("b", { dokuji_teate: { details: { getsu_gaku: null, nen_gaku: 120000 } } }),
    ]);
    const row = compare(app, "test-a", "test-b")[ROW.teate];
    assert.deepEqual(amountsOf(row), [15500, null], "年額だけの自治体は金額を出さない（月額と混ぜない）");
    assert.match(row.cells[0].html, /円／月/);
  });

  test("金額は3桁区切りで出す。0円も金額として扱う", () => {
    const app = runCompare([
      muni("a", { kyuin_ki: { details: { kijun_gaku: 1234567 } } }),
      muni("b", { kyuin_ki: { details: { kijun_gaku: 0 } } }),
    ]);
    const row = compare(app, "test-a", "test-b")[ROW.kyuin];
    assert.deepEqual(row.cells.map((c) => c.amountText), ["1,234,567", "0"]);
  });

  test("金額を持たない項目（子ども医療費など）には金額欄を出さない", () => {
    const app = runCompare([muni("a", { kodomo_iryo: { details: { kijun_gaku: 999 } } }), muni("b")]);
    const rows = compare(app, "test-a", "test-b");
    for (const i of [ROW.kodomo, ROW.judo, ROW.hoiku, ROW.coord]) assert.deepEqual(amountsOf(rows[i]), [null, null], rows[i].label);
  });

  test("最大区分で比較する行にだけ、比較のしかたの注記を出す", () => {
    const app = runCompare([muni("a"), muni("b")]);
    compare(app, "test-a", "test-b");
    const rows = app.el("karte-rows").innerHTML.split('<div class="krow"').slice(1);
    const withNote = rows.map((r) => /krow__note/.test(r));
    // 吸引器(2)は注記なし、パルス(3)・非常用電源(4)は注記あり、地域の資源(8)は出典注記
    assert.deepEqual(withNote, [false, false, false, true, true, false, false, false, true]);
  });
});

describe("「多い側」の強調（リード表示）", () => {
  const pair = (va, vb) => [
    muni("a", { kyuin_ki: { details: { kijun_gaku: va } } }),
    muni("b", { kyuin_ki: { details: { kijun_gaku: vb } } }),
  ];

  test("金額が多い側だけを強調する（左右を入れ替えても同じ自治体）", () => {
    const app = runCompare(pair(64900, 56400));
    assert.deepEqual(leadsOf(compare(app, "test-a", "test-b")[ROW.kyuin]), [true, false]);
    assert.deepEqual(leadsOf(compare(app, "test-b", "test-a")[ROW.kyuin]), [false, true]);
  });

  test("同額ならどちらも強調しない", () => {
    const app = runCompare(pair(56400, 56400));
    assert.deepEqual(leadsOf(compare(app, "test-a", "test-b")[ROW.kyuin]), [false, false]);
  });

  test("片方の金額が無ければ（null・非公表）強調しない", () => {
    const app = runCompare(pair(56400, null));
    assert.deepEqual(leadsOf(compare(app, "test-a", "test-b")[ROW.kyuin]), [false, false]);
  });

  test("0円と正の金額では正の側を強調する", () => {
    const app = runCompare(pair(0, 100));
    assert.deepEqual(leadsOf(compare(app, "test-a", "test-b")[ROW.kyuin]), [false, true]);
  });

  test("金額を持たない行・地域の資源の行は強調しない", () => {
    const app = runCompare(pair(1, 2));
    const rows = compare(app, "test-a", "test-b");
    for (const i of [ROW.kodomo, ROW.judo, ROW.hoiku, ROW.coord, ROW.shigen]) assert.deepEqual(leadsOf(rows[i]), [false, false], rows[i].label);
  });

  test(
    "片方が未確認なら、画面に出ない値で相手側を強調しない",
    { todo: "既知: amountOf() が status を見ない（docs/PLAN-L1L2-AUDIT-P0.md A6「付随する穴」・承認待ち）。実データには該当なし（tests/municipality-data.test.mjs が混入を検知）" },
    () => {
      const app = runCompare([
        muni("a", { kyuin_ki: { status: "unconfirmed", details: { kijun_gaku: 1000 } } }),
        muni("b", { kyuin_ki: { details: { kijun_gaku: 5000 } } }),
      ]);
      assert.deepEqual(leadsOf(compare(app, "test-a", "test-b")[ROW.kyuin]), [false, false]);
    }
  );
});

describe("status ごとの表示", () => {
  test("未確認は「制度がない」と言わず、窓口確認を促し、金額を出さない", () => {
    const app = runCompare([
      muni("a", { pulse_oximeter: { status: "unconfirmed", details: { kijun_gaku: 99999 } } }),
      muni("b"),
    ]);
    const cell = compare(app, "test-a", "test-b")[ROW.pulse].cells[0];
    assert.equal(cell.unconfirmed, true);
    assert.match(cell.html, /制度がないという意味ではありません/);
    assert.match(cell.html, /窓口でご確認ください/);
    assert.equal(cell.amountText, null);
    assert.doesNotMatch(cell.html, /出典を読む/);
  });

  test("項目そのものが欠けていても例外を投げず、未確認として出す", () => {
    const app = runCompare([muni("a", { coordinator: null }), muni("b")]);
    const cell = compare(app, "test-a", "test-b")[ROW.coord].cells[0];
    assert.equal(cell.unconfirmed, true);
  });

  test("found は要約・たしかさ・出典（引用・リンク・取得日）を出す", () => {
    const app = runCompare([muni("a", {}, { collected_at: "2026-03-04" }), muni("b")]);
    const cell = compare(app, "test-a", "test-b")[ROW.kodomo].cells[0];
    assert.match(cell.html, /合成データの要約（kodomo_iryo）/);
    assert.match(cell.html, /たしかさ: 確認済（公式明記）/);
    assert.match(cell.html, /<blockquote class="src__quote">合成データの引用文（kodomo_iryo）<\/blockquote>/);
    assert.match(cell.html, /href="https:\/\/example\.invalid\/kodomo_iryo" target="_blank" rel="noopener"/);
    assert.match(cell.html, /取得日 2026-03-04/);
  });

  test("たしかさは3段階の文言に対応する（未知の値はそのまま出す）", () => {
    const app = runCompare([
      muni("a", { kodomo_iryo: { confidence: "medium" }, judo_iryo: { confidence: "low" }, kyuin_ki: { confidence: "weird" } }),
      muni("b"),
    ]);
    const rows = compare(app, "test-a", "test-b");
    assert.match(rows[ROW.kodomo].cells[0].html, /たしかさ: 公式・一部曖昧/);
    assert.match(rows[ROW.judo].cells[0].html, /たしかさ: 要確認/);
    assert.match(rows[ROW.kyuin].cells[0].html, /たしかさ: weird/);
  });

  test("出典URLが無い found は「出典を読む」を出さない", () => {
    const app = runCompare([muni("a", { kodomo_iryo: { source: { quote: "引用だけ" } } }), muni("b")]);
    assert.doesNotMatch(compare(app, "test-a", "test-b")[ROW.kodomo].cells[0].html, /出典を読む/);
  });

  test("要約・引用・ページ名はエスケープされる", () => {
    const app = runCompare([
      muni("a", { kodomo_iryo: { summary: "<b>要約</b>", source: { url: "https://example.invalid/", quote: '"><script>x()</script>', page_title: "<i>t</i>" } } }),
      muni("b"),
    ]);
    const html = compare(app, "test-a", "test-b")[ROW.kodomo].cells[0].html;
    assert.doesNotMatch(html, /<script>|<b>|<i>/);
    assert.match(html, /&lt;b&gt;要約&lt;\/b&gt;/);
  });

  test(
    "javascript: などの危険なスキームの出典URLはリンクにしない",
    { todo: "既知: app.js は source.url を esc() だけで href に入れる（docs/PLAN-L1L2-AUDIT-P0.md A8・承認待ち）。実データは tests/municipality-data.test.mjs が http/https 以外を拒否" },
    () => {
      const app = runCompare([muni("a", { kodomo_iryo: { source: { url: "javascript:alert(1)", quote: "合成の引用文です", page_title: "t" } } }), muni("b")]);
      assert.doesNotMatch(compare(app, "test-a", "test-b")[ROW.kodomo].cells[0].html, /href="javascript:/i);
    }
  );
});

describe("ヒーロー（実データから差が最大の例を1件選ぶ）", () => {
  test("金額項目の全ペアから差が最大の組を選び、多い側を左に出す", () => {
    const app = runCompare([
      muni("a", { kyuin_ki: { details: { kijun_gaku: 50000 } }, hijo_dengen: { details: { kijun_gaku: 10000 } } }),
      muni("b", { kyuin_ki: { details: { kijun_gaku: 60000 } }, hijo_dengen: { details: { kijun_gaku: 200000 } } }),
      muni("c", { kyuin_ki: { details: { kijun_gaku: 55000 } }, hijo_dengen: { details: { kijun_gaku: null } } }),
    ]);
    const box = app.el("hero-proof");
    assert.equal(box.hidden, false);
    assert.match(box.innerHTML, /たとえば「非常用電源・停電への備え」/);
    const cities = [...box.innerHTML.matchAll(/<p class="proof__city">([^<]*)<\/p>/g)].map((m) => m[1]);
    const amounts = [...box.innerHTML.matchAll(/<p class="proof__amount">([\d,]+)</g)].map((m) => parseYen(m[1]));
    assert.deepEqual(cities, ["テスト県 テスト市B", "テスト県 テスト市A"]);
    assert.deepEqual(amounts, [200000, 10000]);
    assert.match(box.innerHTML, /差は 190,000円/);
    assert.equal(box.dataset.a, "test-a");
    assert.equal(box.dataset.b, "test-b");
  });

  test("最大区分で比べた場合はその注記を添える", () => {
    const app = runCompare([
      muni("a", { pulse_oximeter: { details: { kijun_gaku_kubun: { x: 10000, y: 300000 } } } }),
      muni("b", { pulse_oximeter: { details: { kijun_gaku: 20000 } } }),
    ]);
    assert.match(app.el("hero-proof").innerHTML, /人工呼吸器を常時使うお子さんに適用される区分の額で比較しています/);
  });

  test("差がある組が無ければ（全て同額・金額なし）ヒーローを隠す", () => {
    const same = runCompare([muni("a", { kyuin_ki: { details: { kijun_gaku: 1 } } }), muni("b", { kyuin_ki: { details: { kijun_gaku: 1 } } })]);
    assert.equal(same.el("hero-proof").hidden, true);
    const none = runCompare([muni("a"), muni("b")]);
    assert.equal(none.el("hero-proof").hidden, true);
  });

  test("差が同じ組が複数あるときは、項目順・id順で最初の組を採る（表示が実行ごとに揺れない）", () => {
    const data = [
      muni("a", { kyuin_ki: { details: { kijun_gaku: 0 } }, dokuji_teate: { details: { getsu_gaku: 0 } } }),
      muni("b", { kyuin_ki: { details: { kijun_gaku: 100 } }, dokuji_teate: { details: { getsu_gaku: 100 } } }),
    ];
    const first = runCompare(data).el("hero-proof").innerHTML;
    const reversed = runCompare(data.slice().reverse()).el("hero-proof").innerHTML;
    assert.match(first, /吸引器・吸入器の給付/);
    assert.equal(first, reversed, "入力順に依存しない（app.js が id で並べ替える）");
  });

  test(
    "未確認の項目の値をヒーローの差額に使わない",
    { todo: "既知: heroProof() が status を見ない（docs/PLAN-L1L2-AUDIT-P0.md A6「付随する穴」・承認待ち）" },
    () => {
      const app = runCompare([
        muni("a", { kyuin_ki: { status: "unconfirmed", details: { kijun_gaku: 1 } } }),
        muni("b", { kyuin_ki: { details: { kijun_gaku: 900000 } } }),
      ]);
      assert.equal(app.el("hero-proof").hidden, true);
    }
  );
});

describe("地域の資源（L2）の行", () => {
  test("集計が無い自治体は「未集計」、ある自治体は件数・出典名・基準日を出す", () => {
    const app = runCompare([muni("a"), muni("b")], {
      MACHIKARUTE_SHIGEN: {
        "test-a": { counts: { jido_hattatsu: 1234, hokago_day: 0, tanki_nyusho: null }, ikea_taio_flag: null, sources: [{ name: "合成オープンデータ" }], data_date: "2026年1月末時点" },
      },
    });
    const row = compare(app, "test-a", "test-b")[ROW.shigen];
    const [a, b] = row.cells.map((c) => c.html);
    assert.match(a, /児童発達支援<\/span><span class="kcell__amount">1,234/);
    assert.match(a, /放課後等デイ<\/span><span class="kcell__amount">0/, "0件は欠損ではなく0として出す");
    assert.doesNotMatch(a, /短期入所/, "null（欠損）の指標は行ごと出さない");
    assert.doesNotMatch(a, /訪問看護/, "キーが無い指標も出さない");
    assert.match(a, /合成オープンデータ（2026年1月末時点）/);
    assert.match(b, /未集計/);
  });
});
