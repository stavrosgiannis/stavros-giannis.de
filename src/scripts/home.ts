import { sections, type SectionId } from "../data/site";
import type { KeyboardScene } from "./keyboard3d";

function hashSection() {
  return sections.find(({ id }) => location.hash === `#${id}`)?.id ?? null;
}

export async function setupHome(): Promise<void> {
  const root = document.documentElement;
  const canvas = document.querySelector<HTMLCanvasElement>("#scene");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  if (!canvas || motion.matches) return;

  // Use the actual canvas for detection. A WebGL1-only browser stays in list view.
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!context) return;

  const toggle = document.querySelector<HTMLButtonElement>(".view-toggle")!;
  const links = document.querySelectorAll<HTMLAnchorElement>(".keynav a");
  const panels = new Map(sections.map(({ id }) => [id, document.getElementById(id)!]));
  let scene: KeyboardScene | undefined;
  let current: SectionId | null = null;
  let returnFocus: HTMLElement | null = null;
  let immersive = true;

  function show(id: SectionId | null, focus = true) {
    if (current === id) return;
    if (!current) returnFocus = document.activeElement as HTMLElement | null;
    if (current) {
      const previous = panels.get(current)!;
      previous.classList.remove("open");
      previous.inert = true;
    }
    current = id;
    root.classList.toggle("panel-open", !!id);
    scene?.select(id);
    links.forEach((link) => {
      if (link.dataset.section === id) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });

    if (id) {
      const panel = panels.get(id)!;
      panel.inert = false;
      panel.classList.add("open");
      panel.scrollTop = 0;
      if (focus) panel.querySelector("h2")?.focus({ preventScroll: true });
    } else if (focus) {
      returnFocus?.focus({ preventScroll: true });
    }
  }

  function navigate(id: SectionId | null) {
    if (!immersive || id === current) return;
    const url = new URL(location.href);
    url.hash = id ?? "";
    // One history entry for the entire panel visit, even when switching keys.
    if (!current) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
    show(id);
  }

  function setView(enabled: boolean) {
    immersive = enabled;
    show(null, false);
    root.classList.toggle("is-3d", enabled);
    panels.forEach((panel) => { panel.inert = enabled; });
    scene?.setActive(enabled);
    const id = hashSection();
    if (enabled) {
      window.scrollTo({ top: 0, behavior: "instant" });
      show(id, false);
    } else if (id) {
      panels.get(id)!.scrollIntoView({ behavior: "instant" });
    }
    toggle.querySelector("span")!.textContent = enabled ? "List view" : "3D view";
    toggle.hidden = motion.matches || !scene;
    links.forEach((link, index) => {
      if (enabled) link.setAttribute("aria-keyshortcuts", sections[index].key);
      else link.removeAttribute("aria-keyshortcuts");
    });
  }

  const events = new AbortController();
  const { signal } = events;
  function fallback() {
    events.abort();
    scene = undefined;
    setView(false);
    root.classList.remove("scene-ready");
  }

  links.forEach((link, index) => {
    link.addEventListener("click", (event) => {
      if (!immersive || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const id = sections[index].id;
      navigate(id === current ? null : id);
    }, { signal });
  });
  document.querySelectorAll(".panel-close").forEach((button) =>
    button.addEventListener("click", () => navigate(null), { signal })
  );
  window.addEventListener("keydown", (event) => {
    if (!immersive || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") return navigate(null);
    const hit = sections.find(({ key }) => key.toLowerCase() === event.key.toLowerCase());
    if (hit) navigate(hit.id);
  }, { signal });
  window.addEventListener("hashchange", () => {
    if (immersive) show(hashSection());
  }, { signal });
  toggle.addEventListener("click", () => setView(!immersive), { signal });
  motion.addEventListener("change", () => setView(false), { signal });
  canvas.addEventListener("webglcontextlost", fallback, { signal });

  setView(true);
  try {
    const { createKeyboard } = await import("./keyboard3d");
    if (signal.aborted) return;
    scene = createKeyboard(canvas, context, {
      signal,
      onSelect: (id) => navigate(id === current ? null : id),
    });
    scene.select(current);
    scene.setActive(immersive);
    toggle.hidden = motion.matches;
    root.classList.add("scene-ready");
  } catch {
    fallback();
  }
}
