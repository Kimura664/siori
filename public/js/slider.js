// しおりの写真：横にスライドし、押すと画面いっぱいに表示する
{
  const setup = (slider) => {
    const track = slider.querySelector(".slides");
    const slides = [...track.children];
    const position = slider.querySelector(".position");
    const [prev, next] = slider.querySelectorAll(".prev, .next");
    const index = () => Math.round(track.scrollLeft / (track.clientWidth || 1));
    const go = (i, behavior) => track.scrollTo({ left: i * track.clientWidth, behavior });
    const update = () => {
      if (!position) return;
      const i = index();
      position.textContent = `${i + 1} / ${slides.length}`;
      prev.disabled = i === 0;
      next.disabled = i === slides.length - 1;
    };
    const smooth = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    const step = (n) => go(Math.min(Math.max(index() + n, 0), slides.length - 1), smooth);
    if (position) {
      prev.addEventListener("click", () => step(-1));
      next.addEventListener("click", () => step(1));
    }
    track.addEventListener("scroll", update, { passive: true });
    return { index, go, step, update };
  };

  const page = setup(document.querySelector(".detail .slider"));
  const viewer = document.getElementById("viewer");
  const full = setup(viewer.querySelector(".slider"));
  let seen = 0; // 拡大表示で見ている写真。閉じたあとでは位置を調べられないので、覚えておく
  viewer.querySelector(".slides").addEventListener("scroll", () => {
    if (viewer.open) seen = full.index();
  }, { passive: true });

  document.querySelectorAll(".detail .slides a").forEach((a, i) => a.addEventListener("click", (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    viewer.showModal();
    seen = i;
    full.go(i, "instant");
    full.update();
  }));
  viewer.querySelector(".close").addEventListener("click", () => viewer.close());
  // 「×」でも Esc キーでも、閉じたときに見ていた写真へ合わせる
  viewer.addEventListener("close", () => page.go(seen, "instant"));
  document.addEventListener("keydown", (e) => {
    const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!n || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    (viewer.open ? full : page).step(n);
  });
  page.update();
}
