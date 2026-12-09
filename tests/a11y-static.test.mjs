// 利用者向けUI（app/index.html・app/gikai.html と、その描画JS・CSS）のアクセシビリティ基本検査。
// ブラウザ・依存パッケージなしで回せる静的検査に限る（スクリーンリーダーの実挙動は検査できない）。
// { todo } は既知の課題で、直し方が人間の判断待ちのもの（PR説明「Needs decision」）。
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, runCompare, compare } from "./helpers/dom-harness.mjs";
import { muni } from "./helpers/synthetic.mjs";
import { oklchToLinearSrgb, contrastRatio, parseOklch } from "./helpers/color.mjs";

const read = (f) => readFileSync(join(ROOT, "app", f), "utf8");
const PAGES = { "index.html": read("index.html"), "gikai.html": read("gikai.html") };
const SCRIPTS = { "app.js": read("app.js"), "gikai-view.js": read("gikai-view.js") };
const CSS = { "tokens.css": read("tokens.css"), "style.css": read("style.css"), "gikai-view.css": read("gikai-view.css") };

/** 開始タグを { tag, attrs, raw } で列挙する（HTMLの厳密な構文解析はしない。このリポジトリのマークアップ用） */
function startTags(html) {
  const out = [];
  for (const m of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g)) {
    const attrs = {};
    for (const a of m[2].matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? "";
    }
    out.push({ tag: m[1].toLowerCase(), attrs, raw: m[0] });
  }
  return out;
}
const stripTags = (html) => html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

describe("ページの基本", () => {
  for (const [name, html] of Object.entries(PAGES)) {
    test(`${name}: lang="ja"・title・ズームを禁止しない viewport`, () => {
      assert.match(html, /<html[^>]*\blang="ja"/);
      assert.match(html, /<title>[^<]+<\/title>/);
      const vp = startTags(html).find((t) => t.tag === "meta" && t.attrs.name === "viewport");
      assert.ok(vp, "viewport がない");
      assert.doesNotMatch(vp.attrs.content, /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/);
    });

    test(`${name}: id が重複しない`, () => {
      const ids = startTags(html).map((t) => t.attrs.id).filter(Boolean);
      assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
    });

    test(`${name}: フォーム部品（select/input/textarea）はすべて label[for] と対応する`, () => {
      const tags = startTags(html);
      const labelled = new Set(tags.filter((t) => t.tag === "label").map((t) => t.attrs.for));
      for (const t of tags.filter((t) => ["select", "input", "textarea"].includes(t.tag))) {
        assert.ok(t.attrs.id && labelled.has(t.attrs.id), `${t.raw} にラベルがない`);
      }
    });

    test(`${name}: button は type を明示する（フォーム内の意図しない送信を防ぐ）`, () => {
      for (const t of startTags(html).filter((t) => t.tag === "button")) assert.ok(t.attrs.type, t.raw);
    });

    test(`${name}: aria-label は役割（role）を持つ要素か、ラベルを受け付ける要素にだけ付ける`, () => {
      // ARIA 1.2 では generic（role の無い div/span/p）への aria-label は禁止（支援技術で読まれない）
      for (const t of startTags(html)) {
        if (!("aria-label" in t.attrs)) continue;
        if (["div", "span", "p"].includes(t.tag)) assert.ok(t.attrs.role, `${t.raw}: role が無い要素に aria-label`);
      }
    });

    test(`${name}: 画像には alt がある`, () => {
      for (const t of startTags(html).filter((t) => t.tag === "img")) assert.ok("alt" in t.attrs, t.raw);
    });
  }

  test("操作の結果を文字で知らせる領域は、読み上げられるライブリージョンである", () => {
    // app.js / gikai-view.js が利用者の操作に応じて文言を差し込む要素
    const regions = [
      ["index.html", "picker-note"],
      ["gikai.html", "gikai-error"],
      ["gikai.html", "exit-share-result"],
    ];
    for (const [page, id] of regions) {
      const t = startTags(PAGES[page]).find((x) => x.attrs.id === id);
      assert.ok(t, `${page} #${id} が無い`);
      assert.ok(["status", "alert"].includes(t.attrs.role) || ["polite", "assertive"].includes(t.attrs["aria-live"]), `${page} #${id} がライブリージョンでない`);
    }
  });

  test(
    "見出し（h1〜h6）を button の中に置かない（HTMLの内容モデル違反。見出しとして辿れない）",
    { todo: "既知: gikai.html の補助導線カード（#exit-share・#exit-wait）。カード構造の作り替えはデザイン判断" },
    () => {
      for (const [name, html] of Object.entries(PAGES)) {
        for (const m of html.matchAll(/<button\b[\s\S]*?<\/button>/g)) assert.doesNotMatch(m[0], /<h[1-6]\b/, `${name}: ${m[0].slice(0, 60)}…`);
      }
    }
  );
});

describe("描画JSのテンプレート", () => {
  for (const [name, js] of Object.entries(SCRIPTS)) {
    test(`${name}: target="_blank" のリンクは rel="noopener" を伴う`, () => {
      for (const m of js.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) assert.match(m[0], /rel="[^"]*noopener/, m[0]);
    });
    test(`${name}: 正の tabindex を使わない（読み順と操作順をずらさない）`, () => {
      assert.doesNotMatch(js, /tabindex="[1-9]/);
    });
  }

  test("JS が参照する要素 id はページに実在する（テストのDOMスタブは任意の id を生成するため、ここで実在を保証する）", () => {
    for (const [js, page] of [["app.js", "index.html"], ["gikai-view.js", "gikai.html"]]) {
      const ids = new Set(startTags(PAGES[page]).map((t) => t.attrs.id).filter(Boolean));
      const refs = [...SCRIPTS[js].matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]);
      assert.ok(refs.length > 5, `${js}: 参照の抽出に失敗`);
      assert.deepEqual([...new Set(refs.filter((id) => !ids.has(id)))], [], `${js} が参照する id が ${page} に無い`);
    }
  });

  test(
    "比較表の「多い側」の強調は、見た目（下線）以外でも伝わる",
    { todo: "既知: kcell--lead は CSS の下線のみで、読み上げ・テキストに差が出ない。どう言い表すか（評価語を避ける方針との兼ね合い）は判断待ち" },
    () => {
      const cellText = (va, vb) => {
        const app = runCompare([muni("a", { kyuin_ki: { details: { kijun_gaku: va } } }), muni("b", { kyuin_ki: { details: { kijun_gaku: vb } } })]);
        const [a] = compare(app, "test-a", "test-b")[2].cells; // 3行目＝吸引器・吸入器の給付
        return { lead: a.lead, text: stripTags(a.html) };
      };
      const leading = cellText(2000, 1000);
      const notLeading = cellText(2000, 2000);
      assert.equal(leading.lead, true);
      assert.notEqual(leading.text, notLeading.text, "強調の有無がテキスト上で区別できない");
    }
  );
});

describe("CSS", () => {
  const allCss = Object.values(CSS).join("\n");

  test(":focus-visible のフォーカス表示があり、outline を消すだけの指定が無い", () => {
    assert.match(CSS["style.css"], /:focus-visible\s*\{[^}]*outline:\s*2px solid/);
    assert.doesNotMatch(allCss, /outline:\s*(none|0)\s*[;}]/);
  });

  test("prefers-reduced-motion に対応している", () => {
    assert.match(CSS["style.css"], /@media \(prefers-reduced-motion: reduce\)/);
  });

  // 色トークン（app/tokens.css）のコントラスト。組み合わせは style.css / gikai-view.css での実使用から抽出
  const T = {};
  for (const m of CSS["tokens.css"].matchAll(/--(color-[a-z0-9-]+):\s*(oklch\([^)]*\))/g)) T[m[1]] = oklchToLinearSrgb(...parseOklch(m[2]));
  const ratio = (fg, bg) => contrastRatio(T[`color-${fg}`], T[`color-${bg}`]);

  test("トークンが読める（OKLCH の解析）", () => {
    for (const k of ["paper", "paper-2", "ink", "muted", "neutral", "accent", "accent-soft", "focus", "rule", "unconfirmed"]) assert.ok(T[`color-${k}`], k);
  });

  test("本文テキストの色の組み合わせは 4.5:1 以上（WCAG 1.4.3）", () => {
    const pairs = [
      ["ink", "paper"], ["muted", "paper"], ["neutral", "paper"], ["accent", "paper"], ["unconfirmed", "paper"],
      ["ink", "paper-2"], ["muted", "paper-2"], ["neutral", "paper-2"], ["accent", "paper-2"],
      ["ink", "accent-soft"], ["accent", "accent-soft"], // 選択中の問いカード・出自バッジ
      ["paper", "accent"], // 「くらべる」「記録を読む」ボタン
      ["paper", "ink"], // 用語チップのポップ
    ];
    for (const [fg, bg] of pairs) assert.ok(ratio(fg, bg) >= 4.5, `${fg} on ${bg}: ${ratio(fg, bg).toFixed(2)}:1`);
  });

  test("フォーカスリングは背景に対して 3:1 以上（WCAG 1.4.11）", () => {
    for (const bg of ["paper", "paper-2"]) assert.ok(ratio("focus", bg) >= 3, `focus on ${bg}: ${ratio("focus", bg).toFixed(2)}:1`);
  });

  test(
    "入力部品（select・問いカード）の境界線は背景に対して 3:1 以上（WCAG 1.4.11）",
    { todo: "既知: --color-rule は紙色に対して約1.5:1。select と問いカードは背景が紙色のため境界が見分けにくい。トークン変更はデザイン判断" },
    () => {
      assert.ok(ratio("rule", "paper") >= 3, `rule on paper: ${ratio("rule", "paper").toFixed(2)}:1`);
    }
  );
});
