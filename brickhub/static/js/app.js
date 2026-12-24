/* BRICK HUB storefront — progressive enhancement, no dependencies. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
  const compact = window.matchMedia("(max-width: 1080px)");

  /* ---------- broken external photos → generated illustration ---------- */
  // data-fallback holds one or more pictures (space-separated) to try in turn when one does not load
  const nextPicture = (img) => {
    const list = (img.dataset.fallback || "").split(" ").filter(Boolean);
    const next = list.shift();
    if (!next || img.src === new URL(next, location.href).href) return;
    if (list.length) img.dataset.fallback = list.join(" "); else delete img.dataset.fallback;
    img.removeAttribute("srcset");
    img.src = next;
  };
  document.addEventListener("error", (e) => {
    if (e.target.tagName === "IMG" && e.target.dataset.fallback) nextPicture(e.target);
  }, true);
  // images that failed before JS loaded
  $$("img[data-fallback]").forEach((img) => {
    if (img.complete && img.naturalWidth === 0) nextPicture(img);
  });

  /* ---------- toasts ---------- */
  const toasts = $("[data-toasts]");
  const ICON = { error: "i-alert", warning: "i-alert", success: "i-check", info: "i-info" };
  function dismiss(t) {
    if (!t || t.classList.contains("is-leaving")) return;
    t.classList.add("is-leaving");
    setTimeout(() => t.remove(), 220);
  }
  function arm(t) {
    let left = 4500, started = Date.now(), timer = null;
    const run = () => { started = Date.now(); timer = setTimeout(() => dismiss(t), left); };
    const pause = () => { clearTimeout(timer); left -= Date.now() - started; };
    run();
    t.addEventListener("pointerenter", pause);
    t.addEventListener("pointerleave", run);
    document.addEventListener("visibilitychange", () => (document.hidden ? pause() : run()));
  }
  function toast(message, type = "success") {
    if (!toasts || !message) return;
    const t = document.createElement("div");
    t.className = `toast ${type}`;
    t.innerHTML = `<svg class="ic"><use href="#${ICON[type] || "i-info"}"/></svg><span></span><button class="toast-close" type="button" aria-label="Закрити">×</button>`;
    t.querySelector("span").textContent = message;
    toasts.appendChild(t);
    while (toasts.children.length > 3) toasts.firstElementChild.remove();
    arm(t);
  }
  window.bhToast = toast;
  $$("[data-autohide]").forEach(arm);
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".toast-close");
    if (b) dismiss(b.closest(".toast"));
  });

  /* ---------- drawers ---------- */
  const backdrop = $("[data-backdrop]");
  let openDrawer = null, lastFocus = null;
  function open(el) {
    if (!el) return;
    if (openDrawer && openDrawer !== el) close();
    lastFocus = document.activeElement;
    openDrawer = el;
    el.classList.add("is-open");
    el.setAttribute("aria-hidden", "false");
    backdrop && backdrop.classList.add("is-open");
    document.documentElement.style.overflow = "hidden";
    const f = el.querySelector("button, a, input");
    f && setTimeout(() => f.focus({ preventScroll: true }), 50);
  }
  function close() {
    if (!openDrawer) return;
    openDrawer.classList.remove("is-open");
    openDrawer.setAttribute("aria-hidden", "true");
    backdrop && backdrop.classList.remove("is-open");
    document.documentElement.style.overflow = "";
    openDrawer = null;
    lastFocus && lastFocus.focus && lastFocus.focus({ preventScroll: true });
  }
  window.bhOpenDrawer = open;
  document.addEventListener("click", (e) => {
    const opener = e.target.closest("[data-open-drawer]");
    if (opener) { e.preventDefault(); open(document.getElementById(opener.dataset.openDrawer)); return; }
    if (e.target.closest("[data-close-drawer]") || e.target === backdrop) close();
    if (e.target.closest("[data-open-filters]")) open($("[data-filters]"));
    if (e.target.closest("[data-close-filters]")) close();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { close(); closeMenus(); closeSearch(); } });

  /* ---------- mega menu ---------- */
  const menus = $$("[data-menu]");
  let hoverTimer = null;
  function closeMenus(except) {
    menus.forEach((m) => {
      if (m !== except) { m.classList.remove("is-open"); const b = m.querySelector(".nav-link"); b && b.setAttribute("aria-expanded", "false"); }
    });
  }
  menus.forEach((m) => {
    const btn = m.querySelector(".nav-link");
    btn.addEventListener("click", () => {
      const willOpen = !m.classList.contains("is-open");
      closeMenus(m);
      m.classList.toggle("is-open", willOpen);
      btn.setAttribute("aria-expanded", String(willOpen));
    });
    m.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "mouse") return;
      clearTimeout(hoverTimer);
      const anyOpen = menus.some((x) => x.classList.contains("is-open"));
      hoverTimer = setTimeout(() => { closeMenus(m); m.classList.add("is-open"); btn.setAttribute("aria-expanded", "true"); }, anyOpen ? 0 : 120);
    });
    m.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "mouse") return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => { m.classList.remove("is-open"); btn.setAttribute("aria-expanded", "false"); }, 180);
    });
  });
  document.addEventListener("click", (e) => { if (!e.target.closest("[data-menu]")) closeMenus(); });

  /* ---------- search suggestions ---------- */
  const searchBox = $("[data-search]");
  const input = $("[data-search-input]");
  const panel = $("[data-search-panel]");
  let searchCtl = null, searchTimer = null, active = -1;
  const fmt = (v) => new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 2, minimumFractionDigits: Number(v) % 1 ? 2 : 0 }).format(Number(v)) + " ₴";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function closeSearch() { panel && panel.classList.remove("is-open"); active = -1; }
  function renderSuggest(data) {
    if (!panel) return;
    if (!data.items.length && !data.design) {
      panel.innerHTML = `<div class="sp-empty">Нічого не знайдено за «${esc(data.query)}». Спробуйте номер набору чи деталі.</div>`;
    } else {
      let html = "";
      if (data.design) {
        html += `<a class="sp-design" href="${data.design.url}"><svg class="ic"><use href="#i-brick"/></svg>Деталь ${esc(data.design.id)}: ${esc(data.design.name)}, ${data.design.colors} кол.</a>`;
      }
      html += data.items.map((it) => `
        <a class="sp-item" href="${it.url}" role="option">
          <img src="${esc(it.img)}" alt="" ${it.fallback ? `data-fallback="${esc(it.fallback)}"` : ""} loading="lazy">
          <span><span class="t">${esc(it.title)}</span>
            <span class="m"><span>${esc(it.kind)}</span>${it.number ? `<b class="mono">${esc(it.number)}</b>` : ""}${it.color ? `<span class="swatch-inline"><span class="swatch" style="--c:${esc(it.hex)}"></span>${esc(it.color)}</span>` : ""}${it.in_stock ? "" : "<span>немає в наявності</span>"}</span></span>
          <span class="p">${fmt(it.price)}</span>
        </a>`).join("");
      if (data.total > data.items.length) html += `<a class="sp-all" href="${data.all_url}">Усі результати: ${data.total}</a>`;
      panel.innerHTML = html;
    }
    panel.classList.add("is-open");
    active = -1;
  }
  if (input && panel) {
    input.addEventListener("input", () => {
      clearTimeout(searchTimer);
      const q = input.value.trim();
      if (q.length < 2) { closeSearch(); return; }
      searchTimer = setTimeout(async () => {
        searchCtl && searchCtl.abort();
        searchCtl = new AbortController();
        try {
          const r = await fetch(`/api/poshuk/?q=${encodeURIComponent(q)}`, { signal: searchCtl.signal, headers: { Accept: "application/json" } });
          if (r.ok) renderSuggest(await r.json());
        } catch (_) { /* aborted */ }
      }, 160);
    });
    input.addEventListener("keydown", (e) => {
      const items = $$(".sp-item, .sp-design, .sp-all", panel);
      if (!panel.classList.contains("is-open") || !items.length) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items.forEach((it, i) => it.classList.toggle("is-active", i === active));
      } else if (e.key === "Enter" && active >= 0) {
        e.preventDefault();
        location.href = items[active].href;
      }
    });
    input.addEventListener("focus", () => { if (panel.innerHTML.trim() && input.value.trim().length >= 2) panel.classList.add("is-open"); });
    document.addEventListener("click", (e) => { if (!e.target.closest("[data-search]")) closeSearch(); });
  }

  /* ---------- fetch helpers ---------- */
  async function post(form) {
    const r = await fetch(form.action, { method: "POST", body: new FormData(form), headers: { "X-Requested-With": "fetch", Accept: "application/json" }, credentials: "same-origin" });
    let data = {};
    try { data = await r.json(); } catch (_) { /* not json */ }
    return { ok: r.ok, data };
  }
  function setCount(sel, n) {
    $$(sel).forEach((el) => {
      el.textContent = n;
      el.dataset.count = n;
      el.classList.remove("bump");
      void el.offsetWidth;
      el.classList.add("bump");
    });
  }

  /* ---------- add to cart ---------- */
  document.addEventListener("submit", async (e) => {
    const form = e.target;
    if (form.matches("[data-add-to-cart]")) {
      e.preventDefault();
      // the product page's button sits outside its form (form="buy-form")
      const btn = e.submitter || form.querySelector("[type=submit]") || (form.id && $(`[form="${form.id}"]`));
      btn && btn.classList.add("is-loading");
      try {
        const { ok, data } = await post(form);
        if (data.count !== undefined) setCount("[data-cart-count]", data.count);
        if (ok) {
          $$(".hicon.is-cart svg").forEach((bag) => play(bag, [{ transform: "translateY(0)" }, { transform: "translateY(-5px)" },
            { transform: "translateY(0)" }], { duration: 420, easing: "cubic-bezier(.23, 1, .32, 1)" }));
          if (btn) {
            btn.classList.add("is-done");
            const use = btn.querySelector("use");
            const prev = use && use.getAttribute("href");
            use && use.setAttribute("href", "#i-check");
            setTimeout(() => { btn.classList.remove("is-done"); use && prev && use.setAttribute("href", prev); }, 1400);
          }
          const mini = $("[data-mini-cart]");
          if (mini && data.mini) { mini.innerHTML = data.mini; open($("#cart-drawer")); }
          else toast(data.message);
        } else {
          toast(data.message || "Не вдалося додати товар", "error");
        }
      } catch (_) {
        form.submit();
      } finally {
        btn && btn.classList.remove("is-loading");
      }
      return;
    }
    if (form.matches("[data-toggle]")) {
      e.preventDefault();
      const kind = form.dataset.toggle;
      try {
        const { ok, data } = await post(form);
        if (!ok) throw new Error();
        const btn = form.querySelector("button");
        btn.classList.toggle("is-active", data.active);
        btn.setAttribute("aria-pressed", String(data.active));
        const label = btn.querySelector("[data-label-on]");
        if (label) label.textContent = data.active ? label.dataset.labelOn : label.dataset.labelOff;
        // keep every button for the same product in sync
        const id = btn.dataset.fav || btn.dataset.compare;
        $$(`[data-${kind === "fav" ? "fav" : "compare"}="${id}"]`).forEach((b) => { b.classList.toggle("is-active", data.active); b.setAttribute("aria-pressed", String(data.active)); });
        setCount(kind === "fav" ? "[data-fav-count]" : "[data-compare-count]", data.count);
        if (kind === "fav" && data.active) {
          play(btn.querySelector("svg"), [{ transform: "scale(.7)" }, { transform: "scale(1)" }],
               { duration: 420, easing: "cubic-bezier(.34, 1.56, .64, 1)" });
        }
        if (data.message) toast(data.message, "info");
        else if (kind === "compare" && data.active) toast("Додано до порівняння");
      } catch (_) { form.submit(); }
      return;
    }
    if (form.matches("[data-notify]")) {
      e.preventDefault();
      const { ok, data } = await post(form);
      toast(data.message || (ok ? "Готово" : "Помилка"), ok ? "success" : "error");
      if (ok) form.reset();
    }
  });

  /* ---------- motion ---------- */
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const play = (el, frames, opts) => { if (el && el.animate && !calm.matches) el.animate(frames, opts); };
  // home sections arrive once, as they are scrolled to; only what is still below the fold waits
  const reveals = $$("[data-reveal]");
  if (reveals.length && "IntersectionObserver" in window && !calm.matches) {
    const seen = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (!en.isIntersecting) return;
      en.target.dataset.reveal = "in";
      seen.unobserve(en.target);
    }), { rootMargin: "0px 0px -8% 0px" });
    reveals.forEach((el) => {
      if (el.getBoundingClientRect().top > window.innerHeight) { el.dataset.reveal = "wait"; seen.observe(el); }
    });
  }

  /* ---------- quantity steppers: never more than the stock ---------- */
  const bounds = (inp) => ({ min: Number(inp.min || 1), max: Number(inp.max || 999999) });
  const limitNote = (inp) => inp.dataset.limit || "Більше немає в наявності";
  // the buttons look spent at the ends; "+" stays clickable there, so a press can say why nothing happens
  const syncStepper = (box) => {
    const inp = box.querySelector("input");
    if (!inp) return;
    const { min, max } = bounds(inp), v = Number(inp.value) || min;
    const less = box.querySelector('[data-step="-1"]'), more = box.querySelector('[data-step="1"]');
    if (less) less.setAttribute("aria-disabled", String(v <= min));
    if (more) more.setAttribute("aria-disabled", String(v >= max));
  };
  $$("[data-stepper]").forEach(syncStepper);
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-step]");
    if (!b) return;
    const box = b.closest("[data-stepper]");
    const inp = box && box.querySelector("input");
    if (!inp) return;
    const { min, max } = bounds(inp);
    const step = Number(b.dataset.step) * (e.shiftKey ? 10 : 1);
    const now = Number(inp.value) || min;
    if (step > 0 && now >= max) { toast(limitNote(inp), "info"); syncStepper(box); return; }
    if (step > 0 && now + step > max) toast(limitNote(inp), "info");
    inp.value = Math.min(max, Math.max(min, now + step));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
  });
  document.addEventListener("change", (e) => {
    const inp = e.target;
    if (inp.matches("[data-stepper] input")) {
      const { min, max } = bounds(inp);
      if (Number(inp.value) > max) { inp.value = max; toast(limitNote(inp), "info"); }
      if (Number(inp.value) < min || !inp.value) inp.value = min;
      syncStepper(inp.closest("[data-stepper]"));
      const auto = inp.closest("[data-auto-update]");
      if (auto) { clearTimeout(auto._t); auto._t = setTimeout(() => auto.requestSubmit(), 450); }
    }
  });

  /* ---------- copy to clipboard ---------- */
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy]");
    if (!b) return;
    const text = b.dataset.copy;
    // the clipboard API, then the old selection trick (some in-app browsers), then show the text to copy by hand
    const copied = await navigator.clipboard.writeText(text).then(() => true, () => {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
      area.remove();
      return ok;
    });
    if (!copied) { toast(text, "info"); return; }
    b.classList.add("is-done");
    const use = b.querySelector("use");
    use && use.setAttribute("href", "#i-check");
    const label = b.querySelector("[data-copy-label]");
    const before = label && label.textContent;
    if (label) label.textContent = label.dataset.copyLabel;
    if (b.dataset.copyNote) toast(b.dataset.copyNote);
    setTimeout(() => {
      b.classList.remove("is-done");
      use && use.setAttribute("href", "#i-copy");
      if (label) label.textContent = before;
    }, 2000);
  });

  /* ---------- gallery ---------- */
  $$("[data-gallery]").forEach((g) => {
    const main = g.querySelector("[data-gallery-main]");
    const index = g.querySelector("[data-gallery-index]");
    const dialog = g.querySelector("[data-gallery-dialog]");
    const thumbs = () => Array.from(g.querySelectorAll(".gallery-thumbs [data-src]"));
    const show = (t) => {
      if (!t || !main) return;
      const list = thumbs();
      list.forEach((x) => x.classList.toggle("is-active", x === t));
      if (index) index.textContent = String(list.indexOf(t) + 1);
      if (t.dataset.fallback) main.dataset.fallback = t.dataset.fallback; else delete main.dataset.fallback;
      if (main.getAttribute("src") === t.dataset.src) return;
      main.classList.add("is-swapping");
      const done = () => main.classList.remove("is-swapping");
      main.addEventListener("load", done, { once: true });
      main.addEventListener("error", done, { once: true });
      setTimeout(done, 600);  // never leave a photo dimmed
      main.src = t.dataset.src;
    };
    const step = (by) => {
      const list = thumbs();
      if (list.length < 2) return;
      const i = list.findIndex((x) => x.classList.contains("is-active"));
      show(list[(i + by + list.length) % list.length]);
    };
    g.addEventListener("click", (e) => {
      const nav = e.target.closest("[data-gallery-step]");
      if (nav) { step(Number(nav.dataset.galleryStep)); return; }
      if (e.target.closest("[data-gallery-all]") && dialog) { dialog.showModal(); return; }
      if (e.target.closest("[data-gallery-close]") && dialog) { dialog.close(); return; }
      show(e.target.closest(".gallery-thumbs [data-src]"));
    });
    // a click on the dimmed backdrop closes the photo viewer
    if (dialog) dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
    // swipe between photos on touch screens
    const stage = g.querySelector("[data-gallery-stage]");
    if (stage) {
      let x0 = null, y0 = null;
      stage.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
      stage.addEventListener("touchend", (e) => {
        if (x0 === null) return;
        const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
        x0 = y0 = null;
      }, { passive: true });
    }
  });

  /* ---------- product page: buy bar on phones ---------- */
  const stickyBuy = $("[data-sticky-buy]");
  const mainBuy = $(".pdx-actions");
  if (stickyBuy && mainBuy) {
    let shown = false, queued = false;
    const update = () => {
      queued = false;
      // only once the main button has gone up past the top, not before the reader has reached it
      const next = mainBuy.getBoundingClientRect().bottom < 0;
      if (next === shown) return;
      shown = next;
      stickyBuy.classList.toggle("is-shown", shown);
      stickyBuy.inert = !shown;  // hidden off screen: no focus, no clicks
    };
    const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    update();
  }

  /* ---------- colour / variant picker: each colour is its own listing ---------- */
  $$("[data-variant-select]").forEach((sel) => {
    sel.addEventListener("change", () => { if (sel.value) location.href = sel.value; });
  });

  /* ---------- rails ---------- */
  $$("[data-rail]").forEach((rail) => {
    const track = rail.querySelector("[data-rail-track]");
    const prev = rail.querySelector("[data-rail-prev]");
    const next = rail.querySelector("[data-rail-next]");
    const sync = () => {
      prev.disabled = track.scrollLeft < 8;
      next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 8;
    };
    prev.addEventListener("click", () => track.scrollBy({ left: -track.clientWidth * 0.9, behavior: "smooth" }));
    next.addEventListener("click", () => track.scrollBy({ left: track.clientWidth * 0.9, behavior: "smooth" }));
    track.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    sync();
  });

  /* ---------- reviews: a deck to leaf through ---------- */
  // The browser moves the cards (scroll snapping, position: sticky); here they get their depth, the arrows and studs.
  $$("[data-deck]").forEach((deck) => {
    const track = deck.querySelector("[data-deck-track]");
    const slides = track ? $$(".rv-slide", track) : [];
    if (slides.length < 2) return;
    const cards = slides.map((s) => s.firstElementChild), stops = $$(".rv-stop", track);
    const arrows = $$("[data-deck-step]", deck), studs = $$("[data-deck-go]", deck), index = deck.querySelector("[data-deck-index]");
    let marks = [], width = 0, at = 0, aim = 0, queued = false, rest = null, pull = null, pulled = false;
    // where every card stands when it is in front; a new width of the page moves them, the card in front stays the same
    const fit = () => {
      width = track.clientWidth;
      marks = stops.map((s) => s.offsetLeft - stops[0].offsetLeft);
      track.scrollLeft = marks[aim];
      paint();
    };
    const sync = () => {
      arrows.forEach((b) => { b.disabled = Number(b.dataset.deckStep) < 0 ? aim === 0 : aim === slides.length - 1; });
      studs.forEach((b, i) => (i === aim ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current")));
      if (index) index.textContent = String(aim + 1);
    };
    const paint = () => {
      queued = false;
      if (track.clientWidth !== width) { fit(); return; }
      const step = marks[1] - marks[0] || 1;
      if (!calm.matches) cards.forEach((card, i) => {
        const d = (marks[i] - track.scrollLeft) / step;  // 0 in front, above 0 still to come, below 0 already read
        const read = Math.min(Math.max(-d, 0), 2), next = Math.min(Math.max(d, 0), 1);
        // the cards that are not in front stand in the shade; the one read before the last is gone
        card.style.transform = read ? `translateX(${-14 * read}px) scale(${1 - .07 * read})` : next ? `scale(${1 - .05 * next})` : "";
        card.style.filter = read || next ? `brightness(${1 - .2 * Math.min(read || next, 1)})` : "";
        card.style.opacity = read > 1 ? String(2 - read) : "";
        card.style.visibility = read === 2 ? "hidden" : "";
      });
      const now = Math.min(slides.length - 1, Math.max(0, Math.round(track.scrollLeft / step)));
      if (now !== at) { at = now; if (!track.classList.contains("is-going")) { aim = at; sync(); } }
    };
    const go = (i, how = "smooth") => {
      aim = Math.min(slides.length - 1, Math.max(0, i));
      sync();
      if (Math.abs(track.scrollLeft - marks[aim]) < 1) { settle(); return; }
      track.classList.add("is-going");
      track.scrollTo({ left: marks[aim], behavior: calm.matches ? "auto" : how });
    };
    const settle = () => {
      track.classList.remove("is-going", "is-free");
      aim = at;
      sync();
    };
    track.addEventListener("scroll", () => {
      if (!queued) { queued = true; requestAnimationFrame(paint); }
      clearTimeout(rest);
      if (!pull) rest = setTimeout(settle, 140);
    }, { passive: true });
    arrows.forEach((b) => b.addEventListener("click", () => go(aim + Number(b.dataset.deckStep))));
    studs.forEach((b) => b.addEventListener("click", () => go(Number(b.dataset.deckGo))));
    track.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      go(aim + (e.key === "ArrowRight" ? 1 : -1));
    });
    // a card on the side comes to the front first; its links and photos answer once it is there
    track.addEventListener("click", (e) => {
      const i = slides.indexOf(e.target.closest(".rv-slide"));
      if (pulled || (i >= 0 && i !== at)) { e.preventDefault(); e.stopPropagation(); }
      if (!pulled && i >= 0 && i !== at) go(i);
    }, true);
    track.addEventListener("focusin", (e) => {
      const i = slides.indexOf(e.target.closest(".rv-slide"));
      if (i >= 0 && i !== at && e.target.matches(":focus-visible")) go(i);
    });
    // a mouse can pull the cards too, the way a finger does
    track.classList.add("is-deck");
    track.addEventListener("dragstart", (e) => e.preventDefault());
    track.addEventListener("pointerdown", (e) => {
      pulled = false;
      if (e.pointerType === "mouse" && e.button === 0) pull = { x: e.clientX, from: track.scrollLeft, at, on: false };
    });
    window.addEventListener("pointermove", (e) => {
      if (!pull) return;
      const dx = e.clientX - pull.x;
      if (!pull.on) {
        if (Math.abs(dx) < 6) return;
        pull.on = true;
        track.classList.add("is-dragging", "is-free");
        getSelection().removeAllRanges();
      }
      track.scrollLeft = pull.from - dx;
    });
    const drop = (e) => {
      if (!pull) return;
      const { on, x, at: from } = pull, dx = e.clientX - x;
      pull = null;
      if (!on) return;
      pulled = true;  // this was a pull, not a click on what happened to be under the pointer
      setTimeout(() => { pulled = false; }, 50);
      track.classList.remove("is-dragging");
      go(at !== from ? at : Math.abs(dx) > 50 ? from + (dx < 0 ? 1 : -1) : from);
    };
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
    new ResizeObserver(fit).observe(track);
    fit();
  });
  // «Читати повністю» under a text that does not fit its card
  const cutTexts = () => $$("[data-review-more]").forEach((more) => {
    more.hidden = !$$("h3, [data-review-text]", more.parentElement).some((el) => el.scrollHeight > el.clientHeight + 2);
  });
  if ($("[data-review-more]")) {
    cutTexts();
    window.addEventListener("resize", cutTexts);
    document.fonts && document.fonts.ready.then(cutTexts);
  }

  /* ---------- reviews: one card large ---------- */
  const viewer = $("[data-review-viewer]");
  if (viewer && viewer.showModal) {
    const stage = viewer.querySelector("[data-viewer-stage]"), photo = viewer.querySelector("[data-viewer-photo]");
    const count = viewer.querySelector("[data-viewer-count]"), text = viewer.querySelector("[data-viewer-text]");
    let photos = [], shown = 0;
    const show = (i) => {
      shown = (i + photos.length) % photos.length;
      const { href, small, alt } = photos[shown];
      // the card's copy is there at once; the large one takes its place when it has arrived
      const large = new Image();
      photo.src = small;
      photo.alt = alt;
      large.src = href;
      large.decode().then(() => { if (photo.src === small) photo.src = href; }, () => {});
      count.textContent = `${shown + 1} / ${photos.length}`;
    };
    const step = (by) => {
      if (photos.length < 2) return;
      show(shown + by);
      play(photo, [{ opacity: 0, transform: `translateX(${by * 28}px)` }, { opacity: 1, transform: "none" }],
           { duration: 260, easing: "cubic-bezier(.23, 1, .32, 1)" });
    };
    const openReview = (card, link) => {
      const links = $$("[data-review-photo]", card);
      photos = links.map((a) => { const img = a.querySelector("img"); return { href: a.href, small: img.src, alt: img.alt }; });
      viewer.classList.toggle("is-text", !photos.length);
      stage.classList.toggle("is-single", photos.length === 1);
      const body = card.querySelector(".rv-body").cloneNode(true);
      const more = body.querySelector("[data-review-more]");
      if (more) more.remove();
      text.replaceChildren(body);
      if (photos.length) show(Math.max(0, links.indexOf(link)));
      viewer.showModal();
      viewer.scrollTop = text.scrollTop = 0;
    };
    document.addEventListener("click", (e) => {
      const opener = e.target.closest("[data-review-photo], [data-review-more]");
      if (!opener || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      openReview(opener.closest("[data-review]"), opener);
    });
    viewer.addEventListener("click", (e) => {
      const by = e.target.closest("[data-viewer-step]");
      if (by) step(Number(by.dataset.viewerStep));
      // a click on the dimmed page closes the window too
      else if (e.target === viewer || e.target.closest("[data-viewer-close]")) viewer.close();
    });
    viewer.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    });
    let x0 = null, y0 = null;
    stage.addEventListener("touchstart", (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; y0 = e.touches[0].clientY; }, { passive: true });
    stage.addEventListener("touchend", (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
      x0 = null;
    }, { passive: true });
  }

  /* ---------- reviews: the form ---------- */
  const review = $("[data-review-form]");
  if (review) {
    const openForm = (how) => {
      review.classList.add("is-open");
      review.scrollIntoView({ block: "start", behavior: calm.matches ? "auto" : how });
      const first = review.querySelector("[name=rating]:checked") || review.querySelector("[name=rating]");
      first.focus({ preventScroll: true });
    };
    review.dataset.ready = "";  // from here on the class opens the form, not the address
    review.noValidate = true;   // the messages below say it in place
    if (location.hash === "#review-form") openForm("auto");
    document.addEventListener("click", (e) => {
      if (e.target.closest("[data-review-write]")) { e.preventDefault(); openForm("smooth"); }
      if (e.target.closest("[data-review-close]")) {
        e.preventDefault();
        review.classList.remove("is-open");
        $("#reviews").scrollIntoView({ block: "nearest", behavior: calm.matches ? "auto" : "smooth" });
      }
    });

    const complain = (errors) => {
      let first = null;
      $$("[data-error]", review).forEach((p) => {
        const said = errors[p.dataset.error];
        p.textContent = said || "";
        p.hidden = !said;
        if (said && !first) first = p;
      });
      if (first) first.parentElement.scrollIntoView({ block: "center", behavior: calm.matches ? "auto" : "smooth" });
      return Boolean(first);
    };
    // a message goes away as soon as its field is being filled in
    review.addEventListener("input", (e) => {
      const said = e.target.closest(".rv-field").querySelector("[data-error]");
      said.textContent = "";
      said.hidden = true;
    });

    // photos: previews to add and take away; big ones are made smaller right here, so they go up fast on a weak connection
    const box = review.querySelector("[data-review-photos]"), input = box.querySelector("[type=file]"), add = input.closest(".rv-add");
    const max = Number(box.dataset.max), note = box.querySelector("[data-error]");
    let chosen = [], busy = Promise.resolve();
    const kept = () => $$(".is-saved input:not(:checked)", box).length;
    const refresh = () => {
      const files = new DataTransfer();
      chosen.forEach((c) => c.file && files.items.add(c.file));
      input.files = files.files;
      add.hidden = kept() + chosen.length >= max;
    };
    const tell = (message) => { note.textContent = message; note.hidden = !message; };
    const smaller = async (file) => {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        if (k === 1 && file.size < 1500000) return file;
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.naturalWidth * k);
        canvas.height = Math.round(img.naturalHeight * k);
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", .88));
        return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    // the tile takes its place at once; the returned job opens the photo and puts it there
    const take = (file) => {
      const tile = document.createElement("div");
      tile.className = "rv-tile is-new is-wait";
      const item = { file: null, tile };
      chosen.push(item);
      add.before(tile);
      return () => fill(item, file);
    };
    const fill = async (item, file) => {
      const { tile } = item;
      try {
        item.file = await smaller(file);
      } catch (_) {
        chosen = chosen.filter((c) => c !== item);
        tile.remove();
        tell(`Не вдалося відкрити «${file.name}». Підійдуть фото JPG, PNG або WebP.`);
        refresh();
        return;
      }
      tile.classList.remove("is-wait");
      const img = document.createElement("img"), away = document.createElement("button");
      img.src = URL.createObjectURL(item.file);
      img.alt = file.name;
      away.type = "button";
      away.className = "rv-x";
      away.setAttribute("aria-label", `Прибрати фото ${file.name}`);
      away.innerHTML = '<svg class="ic"><use href="#i-x"/></svg>';
      away.addEventListener("click", () => {
        chosen = chosen.filter((c) => c !== item);
        URL.revokeObjectURL(img.src);
        tile.remove();
        tell("");
        refresh();
      });
      tile.append(img, away);
      refresh();
    };
    let picks = true;
    try { new DataTransfer(); } catch (_) { picks = false; }  // Safari before 14.1: its own field sends the photos as they are
    if (picks) input.addEventListener("change", () => {
      const files = Array.from(input.files), room = max - kept() - chosen.length;
      tell(files.length > room ? `До одного відгуку можна додати не більше ${max} фото.` : "");
      const jobs = files.slice(0, room).map(take);
      // one by one: five big photos opened together are more than a phone's memory
      busy = busy.then(async () => { for (const job of jobs) await job(); });
      refresh();
    });
    box.addEventListener("change", (e) => {
      if (!e.target.closest(".is-saved")) return;
      const over = kept() + chosen.length > max;
      if (over) e.target.checked = true;
      tell(over ? `До одного відгуку можна додати не більше ${max} фото.` : "");
      refresh();
    });

    let sending = false;
    review.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (sending) return;
      const missing = {};
      if (!review.querySelector("[name=rating]:checked")) missing.rating = "Поставте оцінку.";
      if (!review.querySelector("[name=text]").value.trim()) missing.text = "Напишіть хоча б кілька слів.";
      if (complain(missing)) return;
      const btn = review.querySelector("[type=submit]");
      sending = true;
      btn.classList.add("is-loading");
      btn.setAttribute("aria-busy", "true");
      try {
        await busy;
        const { ok, data } = await post(review);
        if (ok && data.ok) {
          const to = new URL(data.url, location.href);
          if (to.pathname + to.search === location.pathname + location.search) { location.hash = to.hash; location.reload(); }
          else location.href = to;
          return;  // the button keeps waiting until the page is replaced
        }
        if (data.login) { location.href = data.login; return; }
        if (!data.errors || !complain(data.errors)) toast(data.message || "Не вдалося зберегти відгук. Спробуйте ще раз.", "error");
      } catch (_) {
        toast("Відгук не надіслано: немає зв'язку. Спробуйте ще раз.", "error");
      }
      sending = false;
      btn.classList.remove("is-loading");
      btn.removeAttribute("aria-busy");
    });
  }

  /* ---------- filters & sorting ---------- */
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (!el.matches("[data-autosubmit]")) return;
    const form = el.form;
    if (!form) return;
    // inside the mobile filter drawer we wait for the "Показати" button
    if (compact.matches && form.matches("[data-filter-form]")) return;
    form.requestSubmit ? form.requestSubmit() : form.submit();
  });
  $$("[data-filter-form]").forEach((form) => {
    form.addEventListener("submit", () => {
      $$("input", form).forEach((i) => { if ((i.type === "number" || i.type === "hidden") && !i.value) i.disabled = true; });
    });
  });
})();

/* LiqPay hand-off: submit automatically, keep the button as a fallback. */
(() => {
  const f = document.querySelector("[data-autopay]");
  if (f) setTimeout(() => f.submit(), 600);
})();

/* Confirm destructive form submissions. */
document.addEventListener("submit", (e) => {
  const f = e.target.closest("form[data-confirm]");
  if (f && !window.confirm(f.dataset.confirm)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

/* Searchable selects: type to filter long lists (colours, series, categories).
   The native <select> stays in the form and keeps the value. */
(() => {
  "use strict";
  const norm = (s) => (s || "").toLowerCase().replace(/[’'ʼ`]/g, "").replace(/\s+/g, " ").trim();
  let uid = 0;

  function enhance(sel) {
    if (sel.dataset.comboReady) return;
    sel.dataset.comboReady = "1";
    const id = `combo-${++uid}`;
    const wrap = document.createElement("div");
    wrap.className = "combo";
    const field = document.createElement("div");
    field.className = "combo-field";
    const chip = document.createElement("span");
    chip.className = "combo-chip";
    chip.hidden = true;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "combo-input";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = sel.dataset.placeholder || "Почніть вводити…";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-controls", id);
    if (sel.getAttribute("aria-label")) input.setAttribute("aria-label", sel.getAttribute("aria-label"));
    const label = sel.id ? document.querySelector(`label[for="${sel.id}"]`) : null;
    if (label) {
      label.id = label.id || `${id}-label`;
      input.setAttribute("aria-labelledby", label.id);
      label.addEventListener("click", (e) => { e.preventDefault(); input.focus(); });
    }
    const list = document.createElement("div");
    list.className = "combo-list";
    list.id = id;
    list.setAttribute("role", "listbox");
    list.hidden = true;
    sel.parentNode.insertBefore(wrap, sel);
    field.append(chip, input);
    wrap.append(sel, field, list);
    sel.classList.add("combo-native");
    sel.tabIndex = -1;
    sel.setAttribute("aria-hidden", "true");

    const opts = Array.from(sel.options).map((o) => ({
      value: o.value,
      label: o.value === "" && /^-+$/.test(o.textContent.trim()) ? "— не вибрано —" : o.textContent.trim(),
      hex: o.dataset.hex || "",
      kind: o.dataset.kind || "",
      search: norm(`${o.textContent} ${o.dataset.search || ""}`),
    }));
    let shown = [];
    let active = -1;

    const current = () => opts.find((o) => o.value === sel.value);
    function sync() {
      const o = current();
      input.value = o && o.value !== "" ? o.label : "";
      const hex = o && o.value !== "" ? o.hex : "";
      chip.hidden = !hex;
      wrap.classList.toggle("has-chip", Boolean(hex));
      if (hex) chip.style.setProperty("--c", hex);
    }
    function highlight() {
      Array.from(list.children).forEach((el, i) => el.classList.toggle("is-active", i === active));
      const el = list.children[active];
      if (el && el.id) {
        el.scrollIntoView({ block: "nearest" });
        input.setAttribute("aria-activedescendant", el.id);
      } else {
        input.removeAttribute("aria-activedescendant");
      }
    }
    function render(q) {
      const terms = norm(q).split(" ").filter(Boolean);
      shown = opts.filter((o) => terms.every((t) => o.search.includes(t)));
      // options for the kind chosen elsewhere in the form (data-prefer-kind) come first; nothing is hidden
      const prefer = sel.dataset.preferKind || "";
      const other = (o) => (prefer && o.value !== "" && o.kind && o.kind !== prefer ? 1 : 0);
      const starts = (o) => (terms.length && norm(o.label).startsWith(terms[0]) ? 0 : 1);
      if (terms.length || prefer) shown.sort((a, b) => starts(a) - starts(b) || other(a) - other(b));
      shown = shown.slice(0, 250);
      list.replaceChildren();
      if (!shown.length) {
        const empty = document.createElement("div");
        empty.className = "combo-empty";
        empty.textContent = "Нічого не знайдено";
        list.append(empty);
      }
      shown.forEach((o, i) => {
        const el = document.createElement("div");
        el.className = "combo-opt";
        el.id = `${id}-${i}`;
        el.setAttribute("role", "option");
        el.setAttribute("aria-selected", String(o.value === sel.value));
        if (o.hex) {
          const sw = document.createElement("span");
          sw.className = "swatch";
          sw.style.setProperty("--c", o.hex);
          el.append(sw);
        }
        const text = document.createElement("span");
        text.textContent = o.label;
        el.append(text);
        el.addEventListener("mousedown", (e) => { e.preventDefault(); choose(o); });
        list.append(el);
      });
      active = !shown.length ? -1 : terms.length ? 0 : Math.max(0, shown.findIndex((o) => o.value === sel.value));
      highlight();
    }
    function open(q) {
      render(q);
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
    }
    function close() {
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
      active = -1;
    }
    function choose(o) {
      sel.value = o.value;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      sync();
      close();
    }

    list.addEventListener("mousedown", (e) => e.preventDefault());
    input.addEventListener("focus", () => { input.select(); open(""); });
    input.addEventListener("click", () => { if (list.hidden) open(""); });
    input.addEventListener("input", () => open(input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (list.hidden) open("");
        if (!shown.length) return;
        active = (active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
        highlight();
      } else if (e.key === "Enter") {
        if (!list.hidden && shown[active]) { e.preventDefault(); choose(shown[active]); }
      } else if (e.key === "Escape") {
        if (!list.hidden) { e.preventDefault(); e.stopPropagation(); close(); sync(); }
      } else if (e.key === "Tab") {
        close();
        sync();
      }
    });
    input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) { close(); sync(); } }, 120));
    sel.addEventListener("change", sync);
    sync();
  }

  document.querySelectorAll("select[data-searchable]").forEach(enhance);
})();
