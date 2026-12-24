// 管理ページのログイン（自分だけなので、パスワード1つ）
import crypto from "node:crypto";
import { db } from "../DB/DB.js";
import { MAX_LENGTH, hashPassword, isHash, verifyPassword } from "./password.js";

const DAYS = 30;
const COOKIE = "shiori_admin";

// 管理画面で変えたパスワードはデータベースに、最初のパスワードは ADMIN_PASSWORD_HASH にある。
// 変えたあとで ADMIN_PASSWORD_HASH が入れ替えられたら、そちらを使う（忘れたときに入り直すため）
const firstHash = () => (process.env.ADMIN_PASSWORD_HASH || "").trim();
const firstMark = () => crypto.createHash("sha256").update(firstHash()).digest("hex");
let changedHash = "";
const passwordHash = () => changedHash || firstHash();

export async function setupPassword() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS shiori_password (
      id TINYINT PRIMARY KEY,
      hash VARCHAR(100) NOT NULL,
      first_mark CHAR(64) NOT NULL
    )`);
  const [[row]] = await db.query(`SELECT hash, first_mark FROM shiori_password WHERE id = 1`);
  changedHash = row && row.first_mark === firstMark() && isHash(row.hash) ? row.hash : "";
}

export async function changePassword(password) {
  const hash = await hashPassword(password);
  await db.query(`REPLACE INTO shiori_password (id, hash, first_mark) VALUES (1, ?, ?)`, [hash, firstMark()]);
  changedHash = hash;
}

export const passwordReady = () => isHash(passwordHash());

// パスワードを変えると、以前のログインはすべて無効になる
const sign = (text) =>
  crypto.createHmac("sha256", `shiori-session:${passwordHash()}`).update(text).digest("hex");
const same = (a, b) => {
  const hash = (s) => crypto.createHash("sha256").update(String(s)).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
};

export function isAdmin(req) {
  if (!passwordReady()) return false;
  const token = (req.headers.cookie || "").match(/(?:^|;\s*)shiori_admin=(\d+)\.([0-9a-f]+)/);
  return Boolean(token) && Number(token[1]) > Date.now() && same(token[2], sign(token[1]));
}

const cookieOptions = (req) => ({ httpOnly: true, sameSite: "lax", secure: req.secure, path: "/" });

export function login(req, res) {
  const maxAge = DAYS * 24 * 60 * 60 * 1000;
  const expires = String(Date.now() + maxAge);
  res.cookie(COOKIE, `${expires}.${sign(expires)}`, { ...cookieOptions(req), maxAge });
}
export const logout = (req, res) => res.clearCookie(COOKIE, cookieOptions(req));

// 同じ相手が15分に10回間違えたら、しばらく受け付けない
const failures = new Map();
let queue = Promise.resolve(); // 照合は重い計算なので、1つずつ順番に行う
export async function checkPassword(req, input) {
  const now = Date.now();
  for (const [ip, f] of failures) if (f.until < now) failures.delete(ip);
  const f = failures.get(req.ip) || { count: 0, until: now + 15 * 60 * 1000 };
  if (f.count >= 10) return "locked";
  if (!passwordReady() || typeof input !== "string" || input.length > MAX_LENGTH) return "wrong";
  f.count++; // 同時に何度も試されても数えられるように、先に数える
  failures.set(req.ip, f);
  const check = queue.then(() => verifyPassword(input, passwordHash()));
  queue = check.catch(() => {});
  if (!(await check)) return "wrong";
  failures.delete(req.ip);
  return "ok";
}
