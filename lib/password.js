// 管理パスワードのハッシュ化（scrypt）。元のパスワードには戻せない
import crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);
const OPTIONS = { N: 16384, r: 8, p: 5 };
const LENGTH = 32;
const FORMAT = /^scrypt:([\w-]{22}):([\w-]{43})$/;

export const MIN_LENGTH = 12;
export const MAX_LENGTH = 200;
export const isHash = (text) => FORMAT.test(text);

// 端末によって文字の表し方が違っても、同じパスワードとして扱う
const derive = (password, salt) => scrypt(password.normalize("NFKC"), salt, LENGTH, OPTIONS);

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `scrypt:${salt.toString("base64url")}:${(await derive(password, salt)).toString("base64url")}`;
}

export async function verifyPassword(password, hash) {
  const [, salt, key] = hash.match(FORMAT);
  return crypto.timingSafeEqual(await derive(password, Buffer.from(salt, "base64url")), Buffer.from(key, "base64url"));
}
