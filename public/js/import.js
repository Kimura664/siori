// まとめて登録：選んだ写真ごとに入力欄を作り、1件ずつ送る
// 登録用のファイル（.json）を選ぶと、名前や文章も入った状態で並ぶ
{
  const $ = (id) => document.getElementById(id);
  const box = $("import");
  const names = JSON.parse(box.dataset.names); // 登録済みの名前
  const kinds = JSON.parse(box.dataset.kinds); // [{ key, label, required, multiple, options: [名前] }]
  let rows = [];
  let serial = 0;
  let busy = false;

  const el = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children);
    return e;
  };
  const list = (x) => (Array.isArray(x) ? x : []).filter((v) => typeof v === "string");

  // スマホの写真は大きいので、送る前に縮める。できないときは元のまま送る
  async function shrink(file) {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = el("canvas", { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
      const pen = canvas.getContext("2d");
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      return (await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.9))) || file;
    } catch {
      return file;
    }
  }

  const tagsOf = (row, key) => [...row.li.querySelectorAll(`[data-kind="${key}"] input:checked`)].map((i) => i.value).filter(Boolean);
  const filled = (row) => row.name.value.trim() && kinds.every((k) => !k.required || tagsOf(row, k.key).length);
  const waiting = () => rows.filter((r) => !r.done);

  function update() {
    const n = waiting().filter(filled).length;
    $("start").textContent = n ? `${n}件を登録する` : "名前と素材を入れてください";
    $("start").disabled = busy || !n;
    $("ready").hidden = !rows.length;
    rows.forEach((row, i) => {
      const before = rows[i - 1];
      row.join.hidden = row.done || !before || before.done || before.photos.length + row.photos.length > 3;
      row.split.hidden = row.done || row.photos.length < 2;
      row.same.hidden = row.done || !names.includes(row.name.value.trim());
    });
  }

  function drawPhotos(row) {
    row.pictures.querySelectorAll("img").forEach((i) => URL.revokeObjectURL(i.src));
    row.pictures.replaceChildren(
      ...row.photos.map((p, i) => el("img", { src: URL.createObjectURL(p), alt: i ? `サブ写真${i}` : "メイン写真" }))
    );
  }

  function choices(kind, chosen, id) {
    const options = [...new Set([...kind.options, ...chosen])];
    const type = kind.multiple ? "checkbox" : "radio";
    const add = (value, text) =>
      el("label", {}, el("input", { type, name: `${kind.key}-${id}`, value, checked: chosen.includes(value) }), el("span", { textContent: text }));
    const grid = el("div", { className: "choices" }, ...options.map((o) => add(o, o)));
    if (!kind.multiple && !kind.required) grid.append(add("", "選ばない"));
    const field = el("fieldset", {}, el("legend", { textContent: kind.label }), grid);
    field.dataset.kind = kind.key;
    return field;
  }

  function addRow(photos, item = {}, after) {
    const id = ++serial;
    const field = (label, input) => [el("label", { htmlFor: input.id, textContent: label }), input];
    const row = { photos, hidden: Boolean(item.hidden), done: false };
    row.pictures = el("div", { className: "pictures" });
    row.name = el("input", { id: `name-${id}`, type: "text", maxLength: 60, value: String(item.name ?? "") });
    row.text = el("textarea", { id: `text-${id}`, rows: 4, maxLength: 10000, value: String(item.description ?? ""), placeholder: "感想やエピソードなど" });
    row.link = el("input", { id: `link-${id}`, type: "url", maxLength: 2000, value: String(item.link ?? ""), placeholder: "https://" });
    row.same = el("p", { className: "note", textContent: "同じ名前のしおりが、もう登録されています。" });
    row.status = el("p", { className: "status" });
    row.join = el("button", { type: "button", className: "btn-sub", textContent: "上のしおりのサブ写真にする" });
    row.split = el("button", { type: "button", className: "btn-sub", textContent: "サブ写真を分ける" });
    row.drop = el("button", { type: "button", className: "btn-sub", textContent: "外す" });
    const pick = (k) => choices(k, list(item.tags?.[k.key]), id);
    row.fields = el(
      "div",
      {},
      ...field("名前（必須）", row.name),
      row.same,
      ...kinds.filter((k) => k.required).map((k) => pick({ ...k, label: `${k.label}（必須）` })),
      ...field("解説", row.text),
      el(
        "details",
        {},
        el("summary", { textContent: "ほかのタグとリンク" }),
        ...kinds.filter((k) => !k.required).map(pick),
        ...field("アフィリエイトリンク", row.link)
      )
    );
    row.li = el("li", {}, row.pictures, row.fields, row.status, el("div", { className: "row-buttons" }, row.join, row.split, row.drop));

    row.li.addEventListener("input", update);
    const remove = () => {
      rows = rows.filter((r) => r !== row);
      row.li.remove();
    };
    row.drop.addEventListener("click", () => {
      remove();
      update();
    });
    row.join.addEventListener("click", () => {
      const before = rows[rows.indexOf(row) - 1];
      const written = row.name.value.trim() || row.text.value.trim();
      if (written && !confirm("この欄に書いた内容は消えます。写真だけを上のしおりに移しますか？")) return;
      before.photos.push(...row.photos);
      drawPhotos(before);
      remove();
      update();
      before.li.scrollIntoView({ block: "nearest" });
    });
    row.split.addEventListener("click", () => {
      let last = row;
      for (const p of row.photos.splice(1)) last = addRow([p], {}, last);
      drawPhotos(row);
      update();
    });

    if (after) {
      rows.splice(rows.indexOf(after) + 1, 0, row);
      after.li.after(row.li);
    } else {
      rows.push(row);
      $("items").append(row.li);
    }
    drawPhotos(row);
    return row;
  }

  async function readFile(file) {
    if (!/\.json$/i.test(file.name)) return addRow([await shrink(file)]);
    const data = JSON.parse(await file.text());
    for (const item of data.shiori) {
      const urls = list(item.photos).filter((p) => /^data:image\/(jpeg|png|webp);base64,/.test(p)).slice(0, 3);
      addRow(await Promise.all(urls.map(async (u) => (await fetch(u)).blob())), item);
    }
  }

  $("file").addEventListener("change", async () => {
    const files = [...$("file").files];
    $("file").value = ""; // 続けて足せるように、選んだものは空に戻す
    $("file").disabled = true;
    let bad = 0;
    for (const [i, file] of files.entries()) {
      $("message").textContent = `写真を準備しています…（${i + 1}/${files.length}）`;
      await readFile(file).catch(() => bad++);
    }
    $("file").disabled = false;
    $("message").textContent =
      (bad ? `${bad}つのファイルは読み込めませんでした。` : "") +
      (waiting().length ? `${waiting().length}件あります。名前と素材を入れたものから登録できます。写真はあとから足せます。` : "");
    update();
  });

  async function send(row) {
    const form = new FormData();
    form.append("name", row.name.value);
    form.append("description", row.text.value);
    form.append("link", row.link.value);
    if (row.hidden || $("hide-all").checked) form.append("hidden", "1");
    for (const k of kinds) for (const t of tagsOf(row, k.key)) form.append(k.key, t);
    row.photos.forEach((p, i) => form.append(`photo${i}`, p, `${i}.jpg`));
    const res = await fetch("/admin/import", { method: "POST", body: form });
    if (res.redirected) return { errors: ["ログインが切れています。別のタブでログインしてから、もう一度押してください。"] };
    return res.json();
  }

  $("start").addEventListener("click", async () => {
    const work = waiting().filter(filled);
    if (work.some((r) => names.includes(r.name.value.trim())) && !confirm("登録済みと同じ名前のしおりがあります。そのまま登録しますか？")) return;
    busy = true;
    box.inert = true;
    let ok = 0;
    for (const [i, row] of work.entries()) {
      $("message").textContent = `登録しています…（${i + 1}/${work.length}）このまま画面を閉じずにお待ちください。`;
      try {
        const { no, errors } = await send(row);
        row.done = Boolean(no);
        row.status.textContent = no ? `「${row.name.value.trim()}」を No.${String(no).padStart(3, "0")} に登録しました。` : errors.join(" ");
        if (no) {
          ok++;
          names.push(row.name.value.trim());
          row.fields.hidden = row.drop.hidden = true;
        }
      } catch {
        row.status.textContent = "通信がうまくいきませんでした。登録されていないか、一覧で確かめてからやり直してください。";
      }
      row.status.classList.toggle("bad", !row.done);
    }
    busy = false;
    box.inert = false;
    const left = waiting().length;
    $("message").textContent = `${ok}件を登録しました。${left ? `あと${left}件残っています。` : ""}`;
    $("message").scrollIntoView({ block: "center" });
    update();
  });

  // 登録していないものがあるまま、うっかり閉じないように
  addEventListener("beforeunload", (e) => {
    if (busy || waiting().length) e.preventDefault();
  });
}
