// SNS にリンクを貼ったときの表示と、検索エンジンに渡す情報
import sharp from "sharp";

// サイトのアドレス。Render では RENDER_EXTERNAL_URL が自動で入る。独自ドメインにしたら SITE_URL を設定する
export const siteUrl = (req) =>
  (process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");

// 解説の書き出しを説明文にする。解説がなければ、名前とタグから作る
export function summary(item) {
  const text = item.description.replace(/\s+/g, " ").trim();
  if (text) return [...text].length > 110 ? [...text].slice(0, 110).join("") + "…" : text;
  const names = item.tags.flatMap((kind) => kind.options.map((o) => o.name)).filter((name) => name !== "その他");
  return `しおり不定期便 No.${item.number}「${item.name}」${names.length ? `（${names.join("、")}）` : ""}を写真で紹介しています。`;
}

// 縦長の写真を切らずに、横長（1200×630）のカードにする。左右は写真のふちの色でうめる
export async function makeCard(photo) {
  const { data, info } = await sharp(photo)
    .resize({ height: 630, width: 1200, fit: "inside" })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const edge = [0, 1, 2].map((c) => {
    const values = [];
    for (let y = 0; y < info.height; y++)
      for (const x of [2, info.width - 3]) values.push(data[(y * info.width + x) * info.channels + c]);
    return values.sort((a, b) => a - b)[values.length >> 1];
  });
  return sharp(data, { raw: info })
    .resize(1200, 630, { fit: "contain", background: { r: edge[0], g: edge[1], b: edge[2] } })
    .jpeg({ quality: 82 })
    .toBuffer();
}

export function sitemap(base, items) {
  const pages = items.map((s) => `<url><loc>${base}/shiori/${s.no}</loc><lastmod>${s.updated_on}</lastmod></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>${base}/</loc></url>
${pages.join("\n")}
</urlset>
`;
}
