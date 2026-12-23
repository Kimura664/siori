// データベースへの接続と、テーブルの準備
import mysql from "mysql2/promise";

try {
  process.loadEnvFile(); // .env があれば読み込む
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}

export const db = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD ?? "root",
  database: process.env.DB_NAME || "mysiori",
  ssl: process.env.DB_SSL ? {} : undefined,
  charset: "utf8mb4",
  dateStrings: true,
  connectionLimit: 5,
});

// 初回だけテーブルを作る。以前の bookmarks / tags には触らない
export async function setupTables() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS shiori (
      no INT PRIMARY KEY,
      name VARCHAR(60) NOT NULL,
      material TINYINT NOT NULL,
      maker VARCHAR(100) NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      link VARCHAR(2000) NOT NULL DEFAULT '',
      collected_on DATE NOT NULL
    ) DEFAULT CHARSET = utf8mb4`);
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
