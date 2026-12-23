// データベースへの接続と、テーブルの準備
import mysql from "mysql2/promise";

try {
  process.loadEnvFile(); // .env があれば読み込む
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}

const database = process.env.DB_NAME || "mysiori";
const server = {
  host: process.env.DB_HOST || "localhost",
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD ?? "root",
  ssl: process.env.DB_SSL ? { minVersion: "TLSv1.2" } : undefined, // 証明書も確かめる
  charset: "utf8mb4",
  dateStrings: true,
};

export const db = mysql.createPool({ ...server, database, connectionLimit: 5, maxIdle: 1 });

// まとめて成功するか、まとめて取り消す
export async function transaction(work) {
  const con = await db.getConnection();
  try {
    await con.beginTransaction();
    const result = await work(con);
    await con.commit();
    return result;
  } catch (e) {
    await con.rollback();
    throw e;
  } finally {
    con.release();
  }
}

// データベースがまだなければ作る（ネット上のデータベースは空で始まるため）
async function setupDatabase() {
  try {
    await db.query(`SELECT 1`);
  } catch (e) {
    if (e.code !== "ER_BAD_DB_ERROR") throw e;
    const con = await mysql.createConnection(server);
    await con.query(`CREATE DATABASE IF NOT EXISTS ?? DEFAULT CHARSET = utf8mb4`, [database]);
    await con.end();
  }
}

// 初回だけテーブルを作る。以前の bookmarks / tags には触らない
// COLLATE は、英字の大文字と小文字を区別せずに検索するための指定
export async function setupTables() {
  await setupDatabase();
  await db.query(`
    CREATE TABLE IF NOT EXISTS shiori (
      no INT PRIMARY KEY,
      name VARCHAR(60) NOT NULL,
      material TINYINT NOT NULL,
      description TEXT NOT NULL,
      link VARCHAR(2000) NOT NULL DEFAULT '',
      updated_on DATE NOT NULL,
      color VARCHAR(100) NOT NULL DEFAULT '',
      motif VARCHAR(100) NOT NULL DEFAULT '',
      shape VARCHAR(100) NOT NULL DEFAULT '',
      design VARCHAR(100) NOT NULL DEFAULT '',
      hidden TINYINT NOT NULL DEFAULT 0
    ) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_general_ci`);
  // 最初の版で作ったテーブルなら、「収蔵日」の列を「更新日」に変える
  const [old] = await db.query(`SHOW COLUMNS FROM shiori LIKE 'collected_on'`);
  if (old.length) await db.query(`ALTER TABLE shiori CHANGE collected_on updated_on DATE NOT NULL`);
  // タグの列がない版のテーブルには足す（中身は "6,11" のような番号の並び）
  for (const key of ["color", "motif", "shape", "design"]) {
    const [found] = await db.query(`SHOW COLUMNS FROM shiori LIKE '${key}'`);
    if (!found.length) await db.query(`ALTER TABLE shiori ADD COLUMN ${key} VARCHAR(100) NOT NULL DEFAULT ''`);
  }
  const [hidden] = await db.query(`SHOW COLUMNS FROM shiori LIKE 'hidden'`);
  if (!hidden.length) await db.query(`ALTER TABLE shiori ADD COLUMN hidden TINYINT NOT NULL DEFAULT 0`);
  // slot 0 がメイン写真、1 と 2 がサブ写真
  await db.query(`
    CREATE TABLE IF NOT EXISTS shiori_photos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      shiori_no INT NOT NULL,
      slot TINYINT NOT NULL,
      image MEDIUMBLOB NOT NULL,
      thumb MEDIUMBLOB NOT NULL,
      UNIQUE KEY (shiori_no, slot)
    )`);
  // 最後に使った資料番号。削除しても番号を使い回さないために持つ
  await db.query(`
    CREATE TABLE IF NOT EXISTS shiori_counter (
      id TINYINT PRIMARY KEY,
      last_no INT NOT NULL
    )`);
  await db.query(`INSERT IGNORE INTO shiori_counter (id, last_no) VALUES (1, 0)`);
}
