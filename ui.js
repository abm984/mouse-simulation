"use strict";
// UI polish: themes, ripple clicks, scroll-spy, reveal-on-scroll, scenario chips, pointer glow on cards.
(function () {
  const root = document.documentElement;
  const saved = (() => { try { return localStorage.getItem("mvl-theme"); } catch (e) { return null; } })();
  function setTheme(name) {
    root.dataset.theme = name;
    try { localStorage.setItem("mvl-theme", name); } catch (e) { /* private mode */ }
    document.querySelectorAll(".swatch").forEach((b) => b.classList.toggle("on", b.dataset.theme === name));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(root).getPropertyValue("--bg").trim() || "#0b0d1f";
  }
  document.querySelectorAll(".swatch").forEach((b) => b.addEventListener("click", () => setTheme(b.dataset.theme)));
  setTheme(saved || "neon");

  // ripple on any button / chip / upload
  document.addEventListener("pointerdown", (e) => {
    const t = e.target.closest(".button, .chip, .upload, .swatch");
    if (!t) return;
    const r = t.getBoundingClientRect(), s = Math.max(r.width, r.height) * 2;
    const d = document.createElement("span");
    d.className = "ripple";
    d.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
    t.appendChild(d);
    setTimeout(() => d.remove(), 650);
  });

  // scenario chips
  document.querySelectorAll("[data-scenario]").forEach((b) => b.addEventListener("click", () => {
    if (window.MouseArena && window.MouseArena.scenario) window.MouseArena.scenario(b.dataset.scenario);
    b.classList.add("pulse"); setTimeout(() => b.classList.remove("pulse"), 500);
  }));

  // pointer-follow glow on cards
  document.addEventListener("pointermove", (e) => {
    const c = e.target.closest(".view-card, .signal-card, .controls");
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty("--mx", `${e.clientX - r.left}px`);
    c.style.setProperty("--my", `${e.clientY - r.top}px`);
  });

  // scroll-spy + reveal
  const links = [...document.querySelectorAll("[data-spy]")];
  if ("IntersectionObserver" in window) {
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) links.forEach((l) => l.classList.toggle("active", l.dataset.spy === en.target.id));
      });
    }, { rootMargin: "-35% 0px -55% 0px" });
    ["arena", "eye", "v1", "signals", "connect"].forEach((id) => { const n = document.getElementById(id); if (n) spy.observe(n); });
    const rev = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add("in"); rev.unobserve(en.target); }
    }), { threshold: 0.08 });
    document.querySelectorAll(".view-card, .signal-card, .controls").forEach((n) => { n.classList.add("reveal"); rev.observe(n); });
  }
})();
