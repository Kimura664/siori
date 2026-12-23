// しおりのデータの読み書き
import { db } from "../DB/DB.js";

// 並び順がそのまま展示室の番号（第1〜第6）になる。順番は変えないこと
export const MATERIALS = ["紙", "布", "革", "金属", "木", "その他"];
export const rooms = MATERIALS.map((material, i) => ({ id: i + 1, material }));

const LIST = `
  SELECT s.*, p.id AS photo_id
  FROM shiori s
  LEFT JOIN shiori_photos p ON p.shiori_no = s.no AND p.slot = 0`;

function present(row) {
  return {
    ...row,
    number: String(row.no).padStart(3, "0"),
    materialName: MATERIALS[row.material - 1],
    makerName: row.maker || "不明",
    date: row.collected_on.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日"),
  };
}

// 言葉が複数あるときは、すべてを含むものを探す
export async function listShiori({ room, q = "" } = {}) {
  const where = [];
  const values = [];
  if (room) {
    where.push("s.material = ?");
    values.push(room);
  }
  for (const word of q.normalize("NFKC").split(/\s+/).filter(Boolean)) {
    const like = `%${word.replace(/[\\%_]/g, "\\$&")}%`;
    const targets = ["s.name", "IF(s.maker = '', '不明', s.maker)", "s.description"];
    const or = targets.map((t) => `${t} LIKE ?`);
    values.push(...targets.map(() => like));

    const materials = rooms.filter((r) => r.material.includes(word)).map((r) => r.id);
    if (materials.length) {
      or.push("s.material IN (?)");
      values.push(materials);
    }
    // 「1」「001」「No.001」のどれでも資料番号で見つかる
    const number = word.match(/^(?:no\.?)?(\d{1,9})$/i);
    if (number) {
      or.push("s.no = ?");
      values.push(Number(number[1]));
    }
    where.push(`(${or.join(" OR ")})`);
  }
  const [rows] = await db.query(
    `${LIST} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY s.no DESC`,
    values
  );
  return rows.map(present);
}

export async function getShiori(no) {
  if (!/^\d{1,9}$/.test(no)) return null;
  const [[row]] = await db.query(`${LIST} WHERE s.no = ?`, [no]);
  if (!row) return null;
  const [photos] = await db.query(
    `SELECT id, slot FROM shiori_photos WHERE shiori_no = ? ORDER BY slot`,
    [no]
  );
  return { ...present(row), photos };
}

export async function getPhoto(id, column) {
  if (!/^\d{1,9}$/.test(id)) return null;
  const [[row]] = await db.query(`SELECT ?? AS data FROM shiori_photos WHERE id = ?`, [column, id]);
  return row?.data;
}

async function transaction(work) {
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

// photos は { 0: {image, thumb}, 1: null, ... }。null はその写真を外す
async function savePhotos(con, no, photos) {
  for (const [slot, photo] of Object.entries(photos)) {
    await con.query(`DELETE FROM shiori_photos WHERE shiori_no = ? AND slot = ?`, [no, slot]);
    if (photo) {
      await con.query(
        `INSERT INTO shiori_photos (shiori_no, slot, image, thumb) VALUES (?, ?, ?, ?)`,
        [no, slot, photo.image, photo.thumb]
      );
    }
  }
}

export function createShiori(item, photos) {
  // 日本時間の今日を収蔵日にする（sv-SE は YYYY-MM-DD 形式）
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
  return transaction(async (con) => {
    await con.query(`UPDATE shiori_counter SET last_no = last_no + 1 WHERE id = 1`);
    const [[{ last_no: no }]] = await con.query(`SELECT last_no FROM shiori_counter WHERE id = 1`);
    await con.query(`INSERT INTO shiori SET ?`, [{ no, ...item, collected_on: today }]);
    await savePhotos(con, no, photos);
    return no;
  });
}

export function updateShiori(no, item, photos) {
  return transaction(async (con) => {
    await con.query(`UPDATE shiori SET ? WHERE no = ?`, [item, no]);
    await savePhotos(con, no, photos);
  });
}

export function deleteShiori(no) {
  return transaction(async (con) => {
    await con.query(`DELETE FROM shiori_photos WHERE shiori_no = ?`, [no]);
    await con.query(`DELETE FROM shiori WHERE no = ?`, [no]);
  });
}
