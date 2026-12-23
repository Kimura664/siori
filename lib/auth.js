// 管理ページのログイン（自分だけなので、パスワード1つ）
import crypto from "node:crypto";

const DAYS = 30;
const COOKIE = "shiori_admin";
const password = () => process.env.ADMIN_PASSWORD || "";
export const passwordReady = () => password().length >= 12;

// パスワードを変えると、以前のログインはすべて無効になる
const sign = (text) =>
  crypto.createHmac("sha256", `shiori-session:${password()}`).update(text).digest("hex");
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
export function checkPassword(req, input) {
  const now = Date.now();
  for (const [ip, f] of failures) if (f.until < now) failures.delete(ip);
  const f = failures.get(req.ip) || { count: 0, until: now + 15 * 60 * 1000 };
  if (f.count >= 10) return "locked";
  if (passwordReady() && same(input, password())) {
    failures.delete(req.ip);
    return "ok";
  }
  f.count++;
  failures.set(req.ip, f);
  return "wrong";
}
