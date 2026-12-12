/** One delegated, frame-batched light for shared wave surfaces. No idle RAF or per-card listeners. */
export function installWaveInteractions() {
  const selector = "[data-wave-surface]";
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let active = null;
  let frame = 0;
  let pointer = null;
  const resetActive = () => {
    active?.style.removeProperty("--wave-light");
    active = null;
  };
  const clear = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    pointer = null;
    resetActive();
  };
  const paint = () => {
    frame = 0;
    if (!pointer) return;
    const host =
      pointer.target instanceof Element
        ? pointer.target.closest(selector)
        : null;
    if (host !== active) resetActive();
    if (!host) return;
    const rect = host.getBoundingClientRect();
    active = host;
    host.style.setProperty(
      "--wave-x",
      `${(((pointer.clientX - rect.left) / rect.width) * 100).toFixed(2)}%`,
    );
    host.style.setProperty(
      "--wave-y",
      `${(((pointer.clientY - rect.top) / rect.height) * 100).toFixed(2)}%`,
    );
    host.style.setProperty("--wave-light", ".19");
  };
  const move = (event) => {
    if (
      event.pointerType === "touch" ||
      reduced.matches ||
      document.hidden ||
      document.documentElement.hasAttribute("data-low-power")
    ) {
      clear();
      return;
    }
    pointer = event;
    if (!frame) frame = requestAnimationFrame(paint);
  };
  document.addEventListener("pointermove", move, { passive: true });
  document.addEventListener("pointerleave", clear);
  window.addEventListener("scroll", clear, { passive: true });
  reduced.addEventListener("change", clear);
  document.addEventListener("visibilitychange", clear);
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerleave", clear);
    window.removeEventListener("scroll", clear);
    reduced.removeEventListener("change", clear);
    document.removeEventListener("visibilitychange", clear);
    clear();
  };
}
