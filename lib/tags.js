// 素材・色・モチーフ・かたちの選択肢
// データベースには番号（先頭が1）で保存するので、順番は変えず、増やすときは最後に足すこと
const list = (names) => names.map((name, i) => ({ id: i + 1, name }));

// 並び順がそのまま第1〜第6展示室になる
export const rooms = list(["紙", "布", "革", "金属", "木", "その他"]);

// multiple: true は、1件に複数付けられるもの
export const tagKinds = [
  {
    key: "color",
    label: "色",
    multiple: true,
    options: list(["赤", "ピンク", "黄", "緑", "青", "紫", "茶", "白", "黒", "金", "銀", "カラフル"]),
  },
  {
    key: "motif",
    label: "モチーフ",
    multiple: true,
    options: list(["花", "植物", "動物", "海", "空", "食べもの", "人物", "模様", "その他"]),
  },
  {
    key: "shape",
    label: "かたち",
    multiple: false,
    options: list(["板型", "フック型", "クリップ型", "マグネット型", "ひも型", "その他"]),
  },
];
