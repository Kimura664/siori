// しおりの写真をクリックすると、大きく表示する
{
  const viewer = document.getElementById("viewer");
  const img = viewer.querySelector("img");

  document.querySelectorAll("a.photo").forEach((link) => {
    link.addEventListener("click", (e) => {
      // 新しいタブで開く操作はそのまま通す
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      img.src = link.href;
      img.alt = link.dataset.title;
      viewer.querySelector("h2").textContent = link.dataset.title;
      viewer.querySelector("p").textContent = link.dataset.text || "";
      viewer.showModal();
    });
  });

  viewer.querySelector("button").addEventListener("click", () => viewer.close());
  // 外側（背景）のクリックでも閉じる
  viewer.addEventListener("click", (e) => {
    if (e.target === viewer) viewer.close();
  });
}
