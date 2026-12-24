// まとめて登録：ファイルの中身を見せて、選んだものを1件ずつ送る
{
  const $ = (id) => document.getElementById(id);
  const box = $("import");
  const names = JSON.parse(box.dataset.names); // 登録済みの名前
  const kinds = JSON.parse(box.dataset.kinds); // [{ key, label, options: [名前] }]
  let rows = [];

  const el = (tag, text = "", className = "") => {
    const e = document.createElement(tag);
    e.textContent = text;
    e.className = className;
    return e;
  };
  const list = (x) => (Array.isArray(x) ? x : []).filter((v) => typeof v === "string");
  const chosen = () => rows.filter((r) => r.check.checked && !r.done);
  const count = () => {
    const n = chosen().length;
    $("start").textContent = n ? `${n}件を登録する` : "登録するものがありません";
    $("start").disabled = !n;
  };

  function show(item) {
    const photos = list(item.photos).filter((p) => /^data:image\/(jpeg|png|webp);base64,/.test(p)).slice(0, 3);
    const tags = kinds.map((k) => ({ ...k, chosen: list(item.tags?.[k.key]) }));
    const added = tags.flatMap((k) => k.chosen.filter((t) => !k.options.includes(t)).map((t) => `${k.label}「${t}」`));
    const name = String(item.name ?? "");

    const li = el("li");
    const check = el("input");
    check.type = "checkbox";
    check.checked = !names.includes(name);
    check.setAttribute("aria-label", `${name}を登録する`);
    check.addEventListener("change", count);
    const img = el("img");
    img.alt = "";
    if (photos[0]) img.src = photos[0];
    const body = el("div");
    const status = el("p", "", "status");
    body.append(el("h2", name || "（名前なし）"), el("p", tags.flatMap((k) => k.chosen).join("・")));
    body.append(el("p", `写真${photos.length}枚${item.link ? "・広告リンクあり" : ""}${item.hidden ? "・非公開" : ""}`));
    if (item.description) body.append(el("p", String(item.description), "text"));
    if (added.length) body.append(el("p", `新しく追加されるタグ：${added.join("、")}`, "note"));
    if (!check.checked) body.append(el("p", "同じ名前のしおりが登録済みなので、外してあります。", "note"));
    body.append(status);
    li.append(check, img, body);
    $("items").append(li);
    rows.push({ item, name, photos, tags, check, status });
  }

  $("file").addEventListener("change", async () => {
    rows = [];
    $("items").textContent = "";
    $("ready").hidden = true;
    $("message").textContent = "";
    const file = $("file").files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.shiori) || !data.shiori.length) throw new Error();
      data.shiori.forEach(show);
    } catch {
      rows = [];
      $("items").textContent = "";
      $("message").textContent = "このファイルは読み込めません。登録用のファイルを選んでください。";
      return;
    }
    $("message").textContent = `${rows.length}件入っています。登録しないものは、チェックを外してください。`;
    $("ready").hidden = false;
    count();
  });

  async function send({ item, name, photos, tags }) {
    const form = new FormData();
    form.append("name", name);
    form.append("description", String(item.description ?? ""));
    form.append("link", String(item.link ?? ""));
    if (item.hidden || $("hide-all").checked) form.append("hidden", "1");
    for (const k of tags) for (const t of k.chosen) form.append(k.key, t);
    for (const [i, p] of photos.entries()) form.append(`photo${i}`, await (await fetch(p)).blob(), `${i}.jpg`);
    const res = await fetch("/admin/import", { method: "POST", body: form });
    if (res.redirected) return { errors: ["ログインが切れています。ログインし直してください。"] };
    return res.json();
  }

  $("start").addEventListener("click", async () => {
    const work = chosen();
    const inputs = [$("file"), $("hide-all"), $("start"), ...rows.map((r) => r.check)];
    inputs.forEach((i) => (i.disabled = true));
    let ok = 0;
    for (const [i, row] of work.entries()) {
      $("message").textContent = `登録しています…（${i + 1}/${work.length}）このまま画面を閉じずにお待ちください。`;
      try {
        const { no, errors } = await send(row);
        row.status.textContent = no ? `No.${String(no).padStart(3, "0")} に登録しました。` : errors.join(" ");
        row.done = Boolean(no);
        if (no) ok++;
      } catch {
        row.status.textContent = "通信がうまくいきませんでした。登録されていないか、一覧で確かめてからやり直してください。";
        row.check.checked = false;
      }
      row.status.classList.toggle("bad", !row.done);
    }
    inputs.forEach((i) => (i.disabled = false));
    for (const r of rows) if (r.done) r.check.disabled = true;
    $("message").textContent =
      ok === work.length ? `${ok}件を登録しました。` : `${ok}件を登録しました。${work.length - ok}件は登録できていません。`;
    count();
  });
}
