import express from "express";
import { setupTables } from "./DB/DB.js";
import { isAdmin, passwordReady } from "./lib/auth.js";
import { getPhoto, getShiori, listShiori } from "./lib/shiori.js";
import { rooms, tagKinds } from "./lib/tags.js";
import adminRouter from "./routes/admin.js";

const app = express();

// Pug設定
app.set("view engine", "pug");
app.set("views", "./views");
if (process.env.TRUST_PROXY) app.set("trust proxy", 1);
app.disable("x-powered-by");

// ミドルウェア
app.use(express.urlencoded({ extended: false })); // フォーム送信対応
app.use(express.static("public"));                // CSS / 画像

// --- 一覧と検索（/room/番号 は素材ごと） ---
async function showRoom(req, res, room) {
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const tags = {};
  for (const { key, options } of tagKinds) {
    const option = options.find((o) => String(o.id) === req.query[key]);
    if (option) tags[key] = option.id;
  }
  // 素材を切り替えても、検索と絞り込みを引き継ぐ
  const query = new URLSearchParams({ ...(q && { q }), ...tags }).toString();
  const items = await listShiori({ room: room?.id, q, tags });
  res.render("index", { items, rooms, tagKinds, room, q, tags, query: query && `?${query}` });
}
app.get("/", (req, res) => showRoom(req, res));
app.get("/room/:id", (req, res, next) => {
  const room = rooms.find((r) => String(r.id) === req.params.id);
  return room ? showRoom(req, res, room) : next();
});

// --- しおり1件のページ ---
app.get("/shiori/:no", async (req, res, next) => {
  const item = await getShiori(req.params.no);
  if (!item) return next();
  res.render("shiori", { item, admin: isAdmin(req) });
});

// --- 写真（差し替えると番号が変わるので、長くキャッシュしてよい） ---
const sendPhoto = (column) => async (req, res, next) => {
  const data = await getPhoto(req.params.id, column);
  if (!data) return next();
  res.set("Cache-Control", "public, max-age=31536000, immutable").type("jpeg").send(data);
};
app.get("/photo/:id", sendPhoto("image"));
app.get("/thumb/:id", sendPhoto("thumb"));

// --- 管理ページ ---
app.use("/admin", adminRouter);

// --- 見つからない・エラー ---
app.use((req, res) => res.status(404).render("message", { title: "ページが見つかりません" }));
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).render("message", { title: "うまく表示できませんでした" });
});

await setupTables();
const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
  if (!passwordReady())
    console.warn("ADMIN_PASSWORD（12文字以上）が未設定なので、管理ページには入れません。.env.example を見てください。");
});
