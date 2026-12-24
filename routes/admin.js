// 管理ページ：ログイン、投稿、編集、削除
import express from "express";
import multer from "multer";
import sharp from "sharp";
import { changePassword, checkPassword, isAdmin, login, logout, passwordReady } from "../lib/auth.js";
import { MAX_LENGTH, MIN_LENGTH } from "../lib/password.js";
import { createShiori, deleteShiori, getShiori, listShiori, updateShiori } from "../lib/shiori.js";
import { addTag, checkName, countUses, deleteTag, fold, loadKinds, renameTag } from "../lib/tags.js";

// 無料のサーバーはメモリが少ないので、写真は1枚ずつ控えめに処理する
sharp.concurrency(1);
sharp.cache(false);

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 3 },
}).fields([{ name: "photo0", maxCount: 1 }, { name: "photo1", maxCount: 1 }, { name: "photo2", maxCount: 1 }]);

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("X-Robots-Tag", "noindex");   // 検索結果に出さない
  next();
});

// --- ログイン ---
const LOCKED = "間違いが続いたため、受け付けを止めています。15分ほど待ってからお試しください。";
router.get("/login", (req, res) => {
  if (isAdmin(req)) return res.redirect("/admin");
  res.render("admin/login", { ready: passwordReady() });
});
router.post("/login", async (req, res) => {
  const result = await checkPassword(req, req.body?.password ?? "");
  if (result === "ok") {
    login(req, res);
    return res.redirect("/admin");
  }
  res.status(result === "locked" ? 429 : 401).render("admin/login", {
    ready: passwordReady(),
    error: result === "locked" ? LOCKED : "パスワードが違います。",
  });
});

// ここから下は、ログインしていないと使えない
router.use((req, res, next) => (isAdmin(req) ? next() : res.redirect("/admin/login")));

router.post("/logout", (req, res) => {
  logout(req, res);
  res.redirect("/");
});

// --- パスワードの変更 ---
const showPassword = (res, data) => res.render("admin/password", { min: MIN_LENGTH, max: MAX_LENGTH, ...data });

router.get("/password", (req, res) => showPassword(res, { done: req.query.done === "1" }));
router.post("/password", async (req, res) => {
  const [next, again] = ["next", "again"].map((k) => (typeof req.body?.[k] === "string" ? req.body[k] : ""));
  const fail = (error) => showPassword(res.status(400), { error });
  if ([...next].length < MIN_LENGTH) return fail(`新しいパスワードは${MIN_LENGTH}文字以上にしてください。`);
  if (next.length > MAX_LENGTH) return fail(`新しいパスワードは${MAX_LENGTH}文字までにしてください。`);
  if (next !== again) return fail("新しいパスワードが、2回で違っています。もう一度入力してください。");
  await changePassword(next);
  login(req, res); // ほかの端末はログアウトされる。この端末だけ入り直す
  res.redirect("/admin/password?done=1");
});

// --- 一覧 ---
router.get("/", async (req, res) => {
  res.render("admin/index", { items: await listShiori({ withHidden: true }) });
});

// --- タグ ---
const showTags = async (res, message) =>
  res.render("admin/tags", { kinds: await countUses(await loadKinds()), message });

router.get("/tags", (req, res) => showTags(res));

router.param("kind", async (req, res, next, key) => {
  req.kind = (await loadKinds()).find((k) => k.key === key);
  req.kind ? next() : next("router");
});
const tagAction = (work) => async (req, res) => {
  const name = String(req.body?.name ?? "").normalize("NFC").trim();
  const error = await work(req, name);
  if (error) return showTags(res.status(400), { kind: req.kind.key, text: error });
  res.redirect(`/admin/tags#${req.kind.key}`);
};
router.post("/tags/:kind", tagAction((req, name) => addTag(req.kind.key, name)));
router.post("/tags/:kind/:id/rename", tagAction((req, name) => renameTag(req.kind.key, req.params.id, name)));
router.post("/tags/:kind/:id/delete", tagAction((req) => deleteTag(req.kind, req.params.id)));

// --- 投稿と編集 ---
const showForm = async (res, data) =>
  res.render("admin/form", { kinds: await loadKinds(), errors: [], current: null, ...data });

// 写真は向きを直して縮小する。位置情報などの撮影データはここで消える
async function convertPhoto(file) {
  const base = sharp(file.buffer).rotate();
  const shrink = (w, h, quality) =>
    base.clone().resize(w, h, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality }).toBuffer();
  return { image: await shrink(1600, 1600, 82), thumb: await shrink(800, 800, 78) };
}

async function readTags(body) {
  const tags = {};
  const errors = [];
  for (const { key, label, multiple, required, options } of await loadKinds()) {
    const chosen = [].concat(body[key] ?? []).map(String);
    const ids = options.map((o) => String(o.id)).filter((id) => chosen.includes(id));
    tags[key] = (multiple ? ids : ids.slice(0, 1)).join(",");
    if (required && !tags[key]) errors.push(`${label}を選んでください。`);
    if (tags[key].length > 100) errors.push(`${label}が多すぎます。少し減らしてください。`);
  }
  return { tags, errors };
}

// タグのほかの入力（文章と写真）
async function readContent(req, current) {
  const body = req.body || {};
  const text = (key) => String(body[key] ?? "").replace(/\r\n/g, "\n").trim();
  const item = {
    name: text("name"),
    description: text("description"),
    link: text("link"),
    hidden: body.hidden ? 1 : 0,
  };
  const errors = [];
  if (req.uploadError) errors.push(req.uploadError);
  if (!item.name) errors.push("名前を入力してください。");
  if ([...item.name].length > 60) errors.push("名前は60字までです。");
  if ([...item.description].length > 10000) errors.push("解説は10000字までです。");
  if (item.link && (!/^https?:\/\/[^\s/]+/i.test(item.link) || !URL.canParse(item.link) || item.link.length > 2000))
    errors.push("アフィリエイトリンクは https:// から始まるURLを入力してください。");

  const photos = {};
  for (const slot of [0, 1, 2]) {
    const file = req.files?.[`photo${slot}`]?.[0];
    if (file) {
      try {
        photos[slot] = await convertPhoto(file);
      } catch {
        errors.push(`${slot ? `サブ写真${slot}` : "メイン写真"}を読み込めませんでした。JPEGかPNGの写真を選んでください。`);
      }
    } else if (slot && body[`remove${slot}`]) {
      photos[slot] = null;
    }
  }
  if (!current && !req.uploadError && !req.files?.photo0) errors.push("メイン写真を選んでください。");
  return { item, photos, errors };
}

async function readForm(req, current) {
  const { tags, errors } = await readTags(req.body || {});
  const content = await readContent(req, current);
  return { item: { ...content.item, ...tags }, photos: content.photos, errors: [...errors, ...content.errors] };
}

// 写真が大きすぎるときなども、入力画面に戻して理由を伝える
const receive = (req, res, next) =>
  upload(req, res, (e) => {
    if (!e) return next();
    if (!(e instanceof multer.MulterError)) return next(e);
    req.uploadError =
      e.code === "LIMIT_FILE_SIZE" ? "写真は1枚20MBまでです。" : "写真を受け取れませんでした。もう一度お試しください。";
    next();
  });

const findItem = async (req, res, next) => {
  req.shiori = await getShiori(req.params.no, { withHidden: true });
  req.shiori ? next() : next("router");
};

router.get("/new", (req, res) => showForm(res, { item: {} }));
router.post("/new", receive, async (req, res) => {
  const { item, photos, errors } = await readForm(req);
  if (errors.length) return showForm(res.status(400), { item, errors });
  res.redirect(`/shiori/${await createShiori(item, photos)}`);
});

// --- まとめて登録（画面から1件ずつ届く。タグは名前で届き、なければ追加する） ---
router.get("/import", async (req, res) => {
  const kinds = (await loadKinds()).map((k) => ({ ...k, options: k.options.map((o) => o.name) }));
  res.render("admin/import", { kinds, names: (await listShiori({ withHidden: true })).map((s) => s.name) });
});
router.post("/import", receive, async (req, res) => {
  const body = req.body || {};
  const { item, photos, errors } = await readContent(req);
  const wanted = {};
  const added = [];
  for (const { key, label, multiple, required, options } of await loadKinds()) {
    const names = [].concat(body[key] ?? []).map((t) => String(t).normalize("NFC").trim()).filter(Boolean);
    wanted[key] = multiple ? names : names.slice(0, 1);
    if (required && !names.length) errors.push(`${label}を選んでください。`);
    const known = new Set(options.map((o) => fold(o.name)));
    for (const name of wanted[key]) {
      if (known.has(fold(name))) continue;
      known.add(fold(name));
      const error = checkName(name);
      if (error) errors.push(`${label}「${name}」：${error}`);
      added.push({ key, label, name });
    }
  }
  if (errors.length) return res.status(400).json({ errors });

  // 新しいタグは、ほかの入力に問題がないと分かってから追加する
  for (const { key, label, name } of added) {
    const error = await addTag(key, name);
    if (error) return res.status(400).json({ errors: [`${label}「${name}」：${error}`] });
  }
  const ids = {};
  for (const { key, options } of await loadKinds()) {
    const names = wanted[key].map(fold);
    ids[key] = options.filter((o) => names.includes(fold(o.name))).map((o) => o.id);
  }
  const chosen = await readTags(ids);
  if (chosen.errors.length) return res.status(400).json({ errors: chosen.errors });
  Object.assign(item, chosen.tags);
  res.json({ no: await createShiori(item, photos) });
});

router.get("/:no/edit", findItem, (req, res) => showForm(res, { item: req.shiori, current: req.shiori }));
router.post("/:no/edit", findItem, receive, async (req, res) => {
  const { item, photos, errors } = await readForm(req, req.shiori);
  if (errors.length) return showForm(res.status(400), { item, errors, current: req.shiori });
  await updateShiori(req.shiori.no, item, photos);
  res.redirect(`/shiori/${req.shiori.no}`);
});

router.post("/:no/delete", findItem, async (req, res) => {
  await deleteShiori(req.shiori.no);
  res.redirect("/admin");
});

export default router;
