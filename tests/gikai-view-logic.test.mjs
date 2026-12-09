// 議会ビュー（app/gikai-view.js）の並び順・絞り込み・URL安全化のテスト。無改変のまま vm で実行する。
// データはすべて合成。
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { runApp } from "./helpers/dom-harness.mjs";
import { muni } from "./helpers/synthetic.mjs";

function topic(date, gist, extra = {}) {
  return { date, kaigi: `合成会議 ${date}`, gist, source_url: `https://example.invalid/${date}`, theme_keys: [], ...extra };
}

function gikaiOf(id, topics, extra = {}) {
  return { id, name: extra.name || "テスト市", pref: "テスト県", collected_at: "2026-01-02", status: "found", topics, ...extra };
}

function run({ data = [], gikai = {}, kokkai = {}, hash = "" } = {}) {
  return runApp(["gikai-view.js"], { MACHIKARUTE_DATA: data, MACHIKARUTE_GIKAI: gikai, MACHIKARUTE_KOKKAI: kokkai }, { hash });
}

const optionValues = (html) => [...html.matchAll(/<option value="([^"]*)">/g)].map((m) => m[1]);
const recordDates = (html) => [...html.matchAll(/<span class="record__date">([^<]*)<\/span>/g)].map((m) => m[1]);

describe("街セレクトの並び順", () => {
  test("東京23区 → 東京の市 → それ以外 の順、各グループ内は id 順", () => {
    const data = [
      { id: "osaka-zeta", name: "ゼータ市", pref: "テスト府", items: {} },
      { id: "tokyo-beta", name: "ベータ市", pref: "テスト都", items: {} },
      { id: "tokyo-alpha", name: "アルファ区", pref: "テスト都", items: {} },
      { id: "aichi-eta", name: "エータ市", pref: "テスト県", items: {} },
      { id: "tokyo-gamma", name: "ガンマ区", pref: "テスト都", items: {} },
    ];
    const app = run({ data });
    assert.deepEqual(optionValues(app.el("gikai-sel").innerHTML), ["", "tokyo-alpha", "tokyo-gamma", "tokyo-beta", "aichi-eta", "osaka-zeta"]);
  });

  test("制度カルテに無く議会データだけある街も選べる（名前・都道府県は議会データから）", () => {
    const app = run({ data: [muni("a")], gikai: { "test-l3only": gikaiOf("test-l3only", [], { name: "議会だけ市" }) } });
    const html = app.el("gikai-sel").innerHTML;
    assert.deepEqual(optionValues(html), ["", "test-a", "test-l3only"]);
    assert.match(html, /テスト県 議会だけ市/);
  });

  test("名前の無い議会データは選択肢に出さない", () => {
    const app = run({ gikai: { "test-x": { id: "test-x", topics: [] } } });
    assert.deepEqual(optionValues(app.el("gikai-sel").innerHTML), [""]);
  });
});

describe("記録一覧", () => {
  const gikai = {
    "test-a": gikaiOf("test-a", [
      topic("2021-05-01", "古い記録", { theme_keys: ["hoiku"] }),
      topic("2024-12-01", "新しい記録", { theme_keys: ["saigai"] }),
      topic("2023-01-15", "中間の記録", { theme_keys: ["hoiku", "saigai"] }),
      topic("", "日付なしの記録"),
    ]),
  };

  test("新しい順に並べ、日付の無い記録は最後", () => {
    const app = run({ data: [muni("a")], gikai, hash: "#test-a" });
    assert.equal(app.el("record-view").hidden, false);
    assert.deepEqual(recordDates(app.el("record-list").innerHTML), ["2024-12-01", "2023-01-15", "2021-05-01", ""]);
    assert.equal(app.el("record-list-note").hidden, true, "問い未選択では機械分類の注記を出さない");
  });

  test("問いを選ぶとそのテーマの記録だけを新しい順に出し、機械照合である旨を注記する", () => {
    const app = run({ data: [muni("a")], gikai, hash: "#test-a/hoiku" });
    assert.deepEqual(recordDates(app.el("record-list").innerHTML), ["2023-01-15", "2021-05-01"]);
    assert.equal(app.el("record-list-note").hidden, false);
    assert.match(app.el("record-list-note").textContent, /機械的なキーワード照合/);
    assert.equal(app.el("record-title").textContent, "保育園・幼稚園に行きたい — テスト県 テスト市Aの記録");
  });

  test("該当なしは「議論がなかったという意味ではありません」と添える", () => {
    const app = run({ data: [muni("a")], gikai, hash: "#test-a/ikou" });
    assert.match(app.el("record-list").innerHTML, /収録した範囲では見つかりませんでした。議論がなかったという意味ではありません/);
  });

  test("議会データが無い街は未収録と出し、件数カードも未収録", () => {
    const app = run({ data: [muni("a")], hash: "#test-a" });
    assert.match(app.el("record-list").innerHTML, /まだ収録していません/);
    assert.match(app.el("shuroku-card").innerHTML, /まだ収録していません/);
  });

  test("収録件数は収録範囲カードにだけ出す（全件数。テーマで絞っても変わらない）", () => {
    const app = run({ data: [muni("a")], gikai, hash: "#test-a/hoiku" });
    assert.match(app.el("shuroku-card").innerHTML, /<dt>収録した記録<\/dt><dd>4件<\/dd>/);
    assert.doesNotMatch(app.el("record-title").textContent, /件/);
  });

  test("未知のテーマは「問い未選択」として全件を出す", () => {
    const app = run({ data: [muni("a")], gikai, hash: "#test-a/unknown" });
    assert.equal(recordDates(app.el("record-list").innerHTML).length, 4);
    assert.equal(app.el("record-title").textContent, "テスト県 テスト市Aの記録");
  });
});

describe("URL・ハッシュの安全な扱い", () => {
  test("http/https 以外の原典URL（javascript: 等）はリンクにしない", () => {
    const gikai = {
      "test-a": gikaiOf("test-a", [
        topic("2024-01-01", "危険", { source_url: "javascript:alert(1)" }),
        topic("2023-01-01", "正常", { source_url: "http://example.invalid/ok" }),
        topic("2022-01-01", "相対", { source_url: "/relative" }),
      ], { kensaku_system: "data:text/html,x" }),
    };
    const app = run({ data: [muni("a")], gikai, hash: "#test-a" });
    const html = app.el("record-list").innerHTML;
    assert.doesNotMatch(html, /href="javascript:/i);
    assert.doesNotMatch(html, /href="\/relative"/);
    assert.match(html, /href="http:\/\/example\.invalid\/ok"/);
    assert.equal((html.match(/原典URLは収録できていません/g) || []).length, 2);
    assert.doesNotMatch(app.el("shuroku-card").innerHTML, /href="data:/);
  });

  test("要旨・引用はエスケープされる", () => {
    const gikai = { "test-a": gikaiOf("test-a", [topic("2024-01-01", "<img src=x onerror=y()>", { quote: "<script>z()</script>" })]) };
    const app = run({ data: [muni("a")], gikai, hash: "#test-a" });
    assert.doesNotMatch(app.el("record-list").innerHTML, /<img|<script/);
  });

  test("存在しない街の id はエラー案内を出し、記録ビューを隠す", () => {
    const app = run({ data: [muni("a")], hash: "#test-a" });
    assert.equal(app.el("record-view").hidden, false);
    app.fireHashChange("#test-nope");
    assert.equal(app.el("record-view").hidden, true);
    assert.equal(app.el("gikai-error").hidden, false);
    assert.equal(app.el("gikai-sel").value, "");
  });

  test("壊れた %エンコーディングのハッシュでも例外を投げず、トップ状態に戻す", () => {
    assert.doesNotThrow(() => {
      const app = run({ data: [muni("a")], hash: "#%E0%A4%A" });
      assert.equal(app.el("record-view").hidden, true);
      assert.equal(app.el("gikai-error").hidden, true);
    });
  });
});

describe("補助導線と国の背景", () => {
  test("相談窓口: 確認済みならその窓口、未確認なら制度カルテへ、制度カルテに無い街は公式サイトへ", () => {
    const confirmed = run({ data: [muni("a", { coordinator: { summary: "合成窓口の要約", details: { madoguchi: "合成窓口", renraku: "000-0000" } } })], hash: "#test-a" });
    assert.match(confirmed.el("exit-soudan-body").innerHTML, /合成窓口の要約[\s\S]*合成窓口[\s\S]*000-0000/);

    const unconfirmed = run({ data: [muni("a", { coordinator: { status: "unconfirmed" } })], hash: "#test-a" });
    assert.match(unconfirmed.el("exit-soudan-body").innerHTML, /まだ確認できていません/);

    const l3only = run({ gikai: { "test-z": gikaiOf("test-z", []) }, hash: "#test-z" });
    assert.match(l3only.el("exit-soudan-body").innerHTML, /制度カルテ（制度の収録）にはまだ入っていません/);
    assert.doesNotMatch(l3only.el("exit-soudan-body").innerHTML, /href="index\.html"/, "行き止まりになる制度カルテへは誘導しない");
  });

  test("国の背景: テーマに関係する出来事の新しい3件を、古い順に並べて出す", () => {
    const kokkai = {
      milestones: [
        { date: "2016-06-03", title: "保育の法改正A", gist: "" },
        { date: "2021-06-11", title: "保育の法律B", gist: "" },
        { date: "2019-01-01", title: "学校の通知", gist: "" },
        { date: "2023-04-01", title: "保育の制度C", gist: "" },
        { date: "2024-04-01", title: "保育の制度D", gist: "", source_url: "javascript:x()" },
      ],
    };
    const app = run({ data: [muni("a")], kokkai, hash: "#test-a/hoiku" });
    const dates = [...app.el("theme-kokkai-list").innerHTML.matchAll(/kokkai-milestone__date">([^<]*)</g)].map((m) => m[1]);
    assert.deepEqual(dates, ["2021-06-11", "2023-04-01", "2024-04-01"]);
    assert.equal(app.el("theme-kokkai-section").hidden, false);
    assert.doesNotMatch(app.el("theme-kokkai-list").innerHTML, /href="javascript:/);
  });

  test("国の背景: 該当が無ければ節ごと隠す", () => {
    const app = run({ data: [muni("a")], kokkai: { milestones: [{ date: "2020-01-01", title: "無関係", gist: "" }] }, hash: "#test-a/ikou" });
    assert.equal(app.el("theme-kokkai-section").hidden, true);
  });
});
