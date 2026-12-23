// 色・モチーフ・かたちを選んだら、すぐに絞り込む
{
  const form = document.querySelector(".search");
  // 選んでいない項目はURLに付けない
  form.addEventListener("submit", () => {
    form.querySelectorAll("select, input").forEach((el) => { el.disabled = !el.value; });
  });
  form.querySelectorAll("select").forEach((el) => el.addEventListener("change", () => form.requestSubmit()));
  addEventListener("pageshow", () => {
    form.querySelectorAll("select, input").forEach((el) => { el.disabled = false; });
  });
}
