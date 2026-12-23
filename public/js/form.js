// 投稿フォーム：選んだ写真のプレビューと、二重送信の防止
{
  document.querySelectorAll("#post input[type=file]").forEach((input) => {
    const img = input.parentElement.querySelector(".preview");
    const before = img.getAttribute("src");
    input.addEventListener("change", () => {
      const file = input.files[0];
      if (file) img.src = URL.createObjectURL(file);
      else if (before) img.src = before;
      img.hidden = !file && !before;
    });
  });

  const form = document.getElementById("post");
  const button = form.querySelector("button[type=submit]");
  const label = button.textContent;
  form.addEventListener("submit", () => {
    button.disabled = true;
    button.textContent = "送信中…";
  });
  // 「戻る」で戻ってきたときは、もう一度押せるようにする
  addEventListener("pageshow", () => {
    button.disabled = false;
    button.textContent = label;
  });
}
