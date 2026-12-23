// 管理パスワードのハッシュを作る： npm run password
import readline from "node:readline";
import { Writable } from "node:stream";
import { MIN_LENGTH, hashPassword } from "../lib/password.js";

// 打った文字は画面に出さない
const silent = new Writable({ write: (chunk, encoding, done) => done() });
const rl = readline.createInterface({ input: process.stdin, output: silent, terminal: process.stdin.isTTY });
rl.on("SIGINT", () => process.exit(1));
const lines = rl[Symbol.asyncIterator]();
const ask = async (text) => {
  process.stdout.write(text);
  const { value = "" } = await lines.next();
  process.stdout.write("\n");
  return value;
};
const stop = (text) => {
  console.error(text);
  process.exit(1);
};

const password = await ask(`新しい管理パスワード（${MIN_LENGTH}文字以上。打っても画面には出ません）: `);
if ([...password].length < MIN_LENGTH) stop(`${MIN_LENGTH}文字以上にしてください。`);
if ((await ask("確認のため、もう一度: ")) !== password) stop("2回の入力が違います。もう一度やり直してください。");
rl.close();

console.log("\n次の1行を、ADMIN_PASSWORD_HASH に設定してください。\n");
console.log(await hashPassword(password));
