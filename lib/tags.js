// タグ（素材・色・モチーフ・かたち・デザイン）の読み書き
import { db, transaction } from "../DB/DB.js";

// key は shiori テーブルの列の名前。multiple は1件に複数付けられるもの
// defaults は最初の1回だけ登録される。以後は管理画面の「タグ」で増やす
export const KINDS = [
  { key: "material", label: "素材", required: true, defaults: ["紙", "布", "革", "金属", "木", "その他"] },
  {
    key: "color",
    label: "色",
    multiple: true,
    defaults: ["赤", "ピンク", "黄", "緑", "青", "紫", "茶", "白", "黒", "金", "銀", "カラフル"],
  },
  {
    key: "motif",
    label: "モチーフ",
    multiple: true,
    defaults: ["花", "植物", "動物", "海", "空", "食べもの", "人物", "模様", "その他"],
  },
  { key: "shape", label: "かたち", defaults: ["板型", "フック型", "クリップ型", "マグネット型", "ひも型", "その他"] },
  {
    key: "design",
    label: "デザイン",
    multiple: true,
    defaults: ["ステンドグラス風", "チャームつき", "透かし彫り", "和風", "レトロ・アンティーク風", "キャラクター", "シンプル"],
  },
];

export async function setupTags() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS shiori_tags (
      kind VARCHAR(20) NOT NULL,
      id INT NOT NULL,
      name VARCHAR(20) NOT NULL,
      PRIMARY KEY (kind, id),
      UNIQUE KEY (kind, name)
    ) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_general_ci`);
  const [[{ count }]] = await db.query(`SELECT COUNT(*) AS count FROM shiori_tags`);
  if (count) return;
  const rows = KINDS.flatMap(({ key, defaults }) => defaults.map((name, i) => [key, i + 1, name]));
  await db.query(`INSERT INTO shiori_tags (kind, id, name) VALUES ?`, [rows]);
}

// 種類ごとの選択肢。「その他」はいつも最後に並べる
export async function loadKinds() {
  const [rows] = await db.query(`SELECT kind, id, name FROM shiori_tags ORDER BY name = 'その他', id`);
  return KINDS.map(({ defaults, ...kind }) => ({ ...kind, options: rows.filter((r) => r.kind === kind.key) }));
}

// それぞれのタグが何件のしおりに付いているか
export async function countUses(kinds) {
  const [rows] = await db.query(`SELECT ?? FROM shiori`, [kinds.map((k) => k.key)]);
  return kinds.map((kind) => ({
    ...kind,
    options: kind.options.map((o) => ({
      ...o,
      uses: rows.filter((r) => String(r[kind.key]).split(",").includes(String(o.id))).length,
    })),
  }));
}

// 英字の大文字と小文字は区別しない（データベースでの重なりの判定に合わせる）
export const fold = (name) => name.toLowerCase();

export function checkName(name) {
  if (!name) return "タグの名前を入力してください。";
  if ([...name].length > 20) return "タグの名前は20字までです。";
}
const duplicate = (name) => (e) => {
  if (e.code === "ER_DUP_ENTRY") return `「${name}」はもうあります。`;
  throw e;
};

// どれも、うまくいかなかったときだけ理由の文を返す
export async function addTag(kind, name) {
  return (
    checkName(name) ||
    transaction(async (con) => {
      const [[{ last }]] = await con.query(`SELECT MAX(id) AS last FROM shiori_tags WHERE kind = ? FOR UPDATE`, [kind]);
      await con.query(`INSERT INTO shiori_tags (kind, id, name) VALUES (?, ?, ?)`, [kind, (last || 0) + 1, name]);
    }).catch(duplicate(name))
  );
}

export async function renameTag(kind, id, name) {
  return (
    checkName(name) ||
    db
      .query(`UPDATE shiori_tags SET name = ? WHERE kind = ? AND id = ?`, [name, kind, id])
      .then(() => undefined)
      .catch(duplicate(name))
  );
}

// しおりからもそのタグを外す。素材は必須なので、使っているものは消せない
export function deleteTag({ key, required }, id) {
  return transaction(async (con) => {
    if (required) {
      const [[{ uses }]] = await con.query(`SELECT COUNT(*) AS uses FROM shiori WHERE ?? = ?`, [key, id]);
      if (uses) return `${uses}件のしおりで使っているので削除できません。先に、そのしおりの素材を変えてください。`;
    } else {
      await con.query(
        `UPDATE shiori SET ?? = TRIM(BOTH ',' FROM REPLACE(CONCAT(',', ??, ','), ?, ',')) WHERE FIND_IN_SET(?, ??)`,
        [key, key, `,${id},`, String(id), key]
      );
    }
    await con.query(`DELETE FROM shiori_tags WHERE kind = ? AND id = ?`, [key, id]);
  });
}
