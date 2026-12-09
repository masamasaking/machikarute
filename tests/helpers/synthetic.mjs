// 合成テストデータの生成。実在の自治体・個人・制度とは無関係の架空データ。
// 実在自治体と取り違えないよう、id は "test-*"、名前は「テスト市◯」で統一する。
const ITEM_KEYS = ["kodomo_iryo", "judo_iryo", "kyuin_ki", "pulse_oximeter", "hijo_dengen", "dokuji_teate", "hoiku_ukeire", "coordinator"];

function baseItem(key) {
  return {
    status: "found",
    summary: `合成データの要約（${key}）`,
    details: {},
    source: { url: `https://example.invalid/${key}`, quote: `合成データの引用文（${key}）`, page_title: `合成ページ（${key}）` },
    confidence: "high",
  };
}

/**
 * @param {string} suffix id/名前の接尾辞（例 "a" → test-a / テスト市A）
 * @param {Record<string, object>} items 項目ごとの上書き（details 等）。null を渡すとその項目を削除する
 * @param {object} [top] トップレベルの上書き（collected_at 等）
 */
export function muni(suffix, items = {}, top = {}) {
  const m = {
    id: `test-${suffix}`,
    name: `テスト市${suffix.toUpperCase()}`,
    pref: "テスト県",
    collected_at: "2026-01-01",
    items: {},
    ...top,
  };
  for (const key of ITEM_KEYS) {
    if (items[key] === null) continue;
    m.items[key] = { ...baseItem(key), ...(items[key] || {}) };
  }
  return m;
}
