import express from "express";
import { setupTables } from "./DB/DB.js";
import { isAdmin, passwordReady, setupPassword } from "./lib/auth.js";
import { getPhoto, getShiori, listShiori } from "./lib/shiori.js";
import { makeCard, siteUrl, sitemap, summary } from "./lib/share.js";
import { loadKinds, setupTags } from "./lib/tags.js";
import adminRouter from "./routes/admin.js";

const app = express();

// Pug設定
app.set("view engine", "pug");
app.set("views", "./views");
if (process.env.TRUST_PROXY) app.set("trust proxy", 1);
app.disable("x-powered-by");

// サーバーが動いているかの確認用（データベースは使わない）
app.get("/healthz", (req, res) => res.send("ok"));

// ミドルウェア
app.use(express.urlencoded({ extended: false })); // フォーム送信対応
app.use(express.static("public"));                // CSS / 画像

// --- 一覧と検索 ---
app.get("/", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const kinds = await loadKinds();
  const tags = {};
  const chosen = [];
  for (const { key, options } of kinds) {
    const option = options.find((o) => String(o.id) === req.query[key]);
    if (!option) continue;
    tags[key] = option.id;
    chosen.push(option.name);
  }
  res.render("index", { items: await listShiori({ q, tags }), kinds, q, tags, chosen, base: siteUrl(req), google: process.env.GOOGLE_SITE_VERIFICATION });
});

// --- しおり1件のページ ---
app.get("/shiori/:no", async (req, res, next) => {
  const item = await getShiori(req.params.no, { withHidden: isAdmin(req) });
  if (!item) return next();
  if (item.hidden) res.set("Cache-Control", "no-store");
  res.render("shiori", { item, admin: isAdmin(req), base: siteUrl(req), summary: summary(item) });
});

// --- 写真（差し替えると番号が変わるので、長くキャッシュしてよい） ---
const sendPhoto = (column) => async (req, res, next) => {
  const photo = await getPhoto(req.params.id, column);
  if (!photo || (photo.hidden && !isAdmin(req))) return next();
  res.set("Cache-Control", photo.hidden ? "no-store" : "private, max-age=31536000, immutable");
  res.type("jpeg").send(photo.data);
};
app.get("/photo/:id", sendPhoto("image"));
app.get("/thumb/:id", sendPhoto("thumb"));

// --- SNS にリンクを貼ったときに出る画像 ---
app.get("/card/:id", async (req, res, next) => {
  const photo = await getPhoto(req.params.id, "thumb");
  if (!photo || photo.hidden) return next();
  res.set("Cache-Control", "public, max-age=86400");
  res.type("jpeg").send(await makeCard(photo.data));
});

// --- 検索エンジン向け ---
app.get("/robots.txt", (req, res) => res.type("text").send(`User-agent: *\nAllow: /\n\nSitemap: ${siteUrl(req)}/sitemap.xml\n`));
app.get("/sitemap.xml", async (req, res) => res.type("xml").send(sitemap(siteUrl(req), await listShiori())));

// --- 管理ページ ---
app.use("/admin", adminRouter);

// --- 見つからない・エラー ---
app.use((req, res) => res.status(404).render("message", { title: "ページが見つかりません" }));
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).render("message", { title: "うまく表示できませんでした" });
});

// データベースは、しばらく使わないと最初の接続に失敗することがある。すぐにあきらめず、少し待ってやり直す
for (let left = 5; ; left--) {
  try {
    await setupTables();
    await setupTags();
    await setupPassword();
    break;
  } catch (e) {
    if (!left) throw e;
    console.warn(`データベースの準備に失敗しました（${e.code ?? e.message}）。3秒後にやり直します。`);
    await new Promise((done) => setTimeout(done, 3000));
  }
}
const port = Number(process.env.PORT) || 3000;
const server = app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
  if (!passwordReady())
    console.warn("ADMIN_PASSWORD_HASH が正しく設定されていないので、管理ページには入れません。npm run password で作れます。");
});
// Render の中継は接続を使い回す。先にこちらから切ると、ときどき 502 になるので長めに待つ
server.keepAliveTimeout = 120_000;
server.headersTimeout = 125_000;
