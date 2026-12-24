// しおりのデータの読み書き
import { db, transaction } from "../DB/DB.js";
import { fold, loadKinds } from "./tags.js";

const LIST = `
  SELECT s.*, p.id AS photo_id
  FROM shiori s
  LEFT JOIN shiori_photos p ON p.shiori_no = s.no AND p.slot = 0`;

function present(row, kinds) {
  const tags = kinds
    .map((kind) => {
      const ids = String(row[kind.key]).split(",");
      return { ...kind, options: kind.options.filter((o) => ids.includes(String(o.id))) };
    })
    .filter((kind) => kind.options.length);
  return {
    ...row,
    number: String(row.no).padStart(3, "0"),
    tags,
    materialName: tags.find((kind) => kind.key === "material")?.options[0].name,
    date: row.updated_on.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日"),
  };
}

// 入力したままの形、半角などにそろえた形、記号と英数字を全角にした形。
// 名前や解説は入力したまま保存しているので、どの形で書かれていても見つかるようにする
function spellings(word) {
  const plain = word.normalize("NFKC");
  const wide = plain.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
  return [...new Set([word, plain, wide])];
}

// 非公開のものは withHidden を付けたときだけ含める（管理画面用）
// 言葉が複数あるときは、すべてを含むものを探す
export async function listShiori({ q = "", tags = {}, withHidden = false } = {}) {
  const kinds = await loadKinds();
  const where = withHidden ? [] : ["s.hidden = 0"];
  const values = [];
  for (const { key } of kinds) {
    if (!tags[key]) continue;
    where.push("FIND_IN_SET(?, ??)");
    values.push(String(tags[key]), `s.${key}`);
  }
  for (const word of q.split(/\s+/).filter(Boolean)) {
    const words = spellings(word);
    const or = [];
    for (const w of words) {
      const like = `%${w.replace(/[\\%_]/g, "\\$&")}%`;
      or.push("s.name LIKE ?", "s.description LIKE ?");
      values.push(like, like);
    }
    for (const { key, options } of kinds) {
      for (const o of options.filter((o) => words.some((w) => fold(o.name).includes(fold(w))))) {
        or.push("FIND_IN_SET(?, ??)");
        values.push(String(o.id), `s.${key}`);
      }
    }
    // 「1」「001」「No.001」のどれでも資料番号で見つかる
    const number = word.normalize("NFKC").match(/^(?:no\.?)?(\d{1,9})$/i);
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
  return rows.map((row) => present(row, kinds));
}

export async function getShiori(no, { withHidden = false } = {}) {
  if (!/^\d{1,9}$/.test(no)) return null;
  const [[row]] = await db.query(`${LIST} WHERE s.no = ?`, [no]);
  if (!row || (row.hidden && !withHidden)) return null;
  const [photos] = await db.query(
    `SELECT id, slot FROM shiori_photos WHERE shiori_no = ? ORDER BY slot`,
    [no]
  );
  // 展示の並び（番号の新しい順）で、ひとつ前と次のしおり
  const [[near]] = await db.query(
    `SELECT (SELECT MIN(no) FROM shiori WHERE no > ? AND hidden = 0) AS prev, (SELECT MAX(no) FROM shiori WHERE no < ? AND hidden = 0) AS next`,
    [no, no]
  );
  return { ...present(row, await loadKinds()), photos, prev: near.prev, next: near.next };
}

export async function getPhoto(id, column) {
  if (!/^\d{1,9}$/.test(id)) return null;
  const [[row]] = await db.query(
    `SELECT p.?? AS data, s.hidden FROM shiori_photos p JOIN shiori s ON s.no = p.shiori_no WHERE p.id = ?`,
    [column, id]
  );
  return row;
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

// 日本時間の今日（sv-SE は YYYY-MM-DD 形式）。投稿・編集した日を更新日にする
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });

export function createShiori(item, photos) {
  return transaction(async (con) => {
    await con.query(`UPDATE shiori_counter SET last_no = last_no + 1 WHERE id = 1`);
    const [[{ last_no: no }]] = await con.query(`SELECT last_no FROM shiori_counter WHERE id = 1`);
    await con.query(`INSERT INTO shiori SET ?`, [{ no, ...item, updated_on: today() }]);
    await savePhotos(con, no, photos);
    return no;
  });
}

export function updateShiori(no, item, photos) {
  return transaction(async (con) => {
    await con.query(`UPDATE shiori SET ? WHERE no = ?`, [{ ...item, updated_on: today() }, no]);
    await savePhotos(con, no, photos);
  });
}

export function deleteShiori(no) {
  return transaction(async (con) => {
    await con.query(`DELETE FROM shiori_photos WHERE shiori_no = ?`, [no]);
    await con.query(`DELETE FROM shiori WHERE no = ?`, [no]);
  });
}
