// The 3D keyboard: a 60% mechanical keyboard with sculpted keycaps. The
// section keys (A, E, W, S, C) launch out of their switches and float above
// the board; clicking one selects its section.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { sections, type SectionId } from "../data/site";

export type KeyboardScene = {
  select(id: SectionId | null): void;
  setActive(active: boolean): void;
};

type Options = { signal: AbortSignal; onSelect(id: SectionId | null): void };

type Kind = "alpha" | "mod" | "accent";
type KeyDef = { label: string; w: number; kind?: Kind; legend?: string };

const U = 1; // one key unit
const CAP_H = 0.42;
const COLORS = {
  case: 0x353c4d,
  plate: 0x0c0f14,
  housing: 0x2a2f38,
  alpha: 0xd8d4cb,
  alphaText: "#2b3038",
  mod: 0x4a505c,
  modText: "#e4e6ea",
  accent: 0x2dd4bf,
  accentText: "#0b2a27",
  cable: 0x232839,
};

const k = (label: string, w = 1, kind: Kind = "alpha", legend?: string): KeyDef => ({ label, w, kind, legend });
const alphas = (s: string) => [...s].map((c) => k(c));

// Standard ANSI 60% layout, 15u per row.
const LAYOUT: KeyDef[][] = [
  [k("Esc", 1, "accent"), ...alphas("1234567890-="), k("Backspace", 2, "mod", "⌫")],
  [k("Tab", 1.5, "mod"), ...alphas("QWERTYUIOP[]"), k("\\", 1.5)],
  [k("Caps", 1.75, "mod"), ...alphas("ASDFGHJKL;'"), k("Enter", 2.25, "accent")],
  [k("Shift", 2.25, "mod"), ...alphas("ZXCVBNM,./"), k("Shift", 2.75, "mod")],
  [k("Ctrl", 1.25, "mod"), k("Win", 1.25, "mod"), k("Alt", 1.25, "mod"), k("", 6.25), k("Alt", 1.25, "mod"), k("Fn", 1.25, "mod"), k("Menu", 1.25, "mod"), k("Ctrl", 1.25, "mod")],
];
const ROW_TILT = [-0.12, -0.06, 0, 0.06, 0.1]; // OEM-style row sculpt
// W starts to the left of E but lands to its right. Clear that path first.
const LAUNCH_DELAY: Record<SectionId, number> = {
  work: 0, contact: 0.035, about: 0.09, stack: 0.2, experience: 0.36,
};
const LAUNCH_DURATION = 0.83;
const INTRO_END = Math.max(...Object.values(LAUNCH_DELAY)) + LAUNCH_DURATION;

const KIND_STYLE: Record<Kind, { color: number; text: string }> = {
  alpha: { color: COLORS.alpha, text: COLORS.alphaText },
  mod: { color: COLORS.mod, text: COLORS.modText },
  accent: { color: COLORS.accent, text: COLORS.accentText },
};

type BigKey = {
  id: SectionId;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  socket: THREE.Vector3;
  home: THREE.Vector3;
  tilt: number;
  lift: number;
  focus: number;
  liftTarget: number;
  focusTarget: number;
  hover: number;
};

const smooth = (t: number) => THREE.MathUtils.smootherstep(t, 0, 1);
const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

/** Rounded box whose top is pulled in, like a sculpted keycap. */
function keycapGeometry(w: number, d: number, h: number, inset: number): THREE.BufferGeometry {
  const g = new RoundedBoxGeometry(w, h, d, h > CAP_H ? 4 : 2, Math.min(0.09, h / 3));
  const { position: pos, normal, uv } = g.attributes;
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) + h / 2) / h; // 0 bottom .. 1 top
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setX(i, x - Math.sign(x) * inset * t);
    pos.setZ(i, z - Math.sign(z) * inset * t);
    // Transform the original smooth normals with the taper. Recomputing
    // normals on this non-indexed mesh would facet the rounded edges.
    n.fromBufferAttribute(normal, i);
    n.y += (Math.abs(n.x) + Math.abs(n.z)) * inset / h;
    n.normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  // Only the two flat top triangles carry the legend. The bevel and walls
  // sample a blank corner of the very same texture, with identical lighting.
  for (let i = 0; i < pos.count; i += 3) {
    const top = normal.getY(i) === 1 && normal.getY(i + 1) === 1 && normal.getY(i + 2) === 1;
    for (let j = i; j < i + 3; j++) {
      uv.setXY(j, top && pos.getX(j) > 0 ? 1 : 0, top && pos.getZ(j) < 0 ? 1 : 0);
    }
  }
  return g;
}

// The five moving faces need higher resolution than the fixed legends.
function legendTexture(text: string, label: string, bg: string, fg: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d")!;
  g.scale(4, 4);
  g.fillStyle = bg;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = fg;
  g.font = "700 68px ui-monospace, Menlo, Consolas, monospace";
  g.fillText(text, 7, 63);
  g.font = "700 21px system-ui, sans-serif";
  g.fillText(label.toUpperCase(), 10, 114, 110);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createKeyboard(canvas: HTMLCanvasElement, context: WebGL2RenderingContext, opts: Options): KeyboardScene {
  const { signal } = opts;
  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 120);

  // Lights
  scene.add(new THREE.HemisphereLight(0xe0eaff, 0x272d43, 1.25));
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.position.set(-5, 12, 7);
  scene.add(sun);
  const rimTeal = new THREE.PointLight(COLORS.accent, 72, 22);
  rimTeal.position.set(8, 3, -3.5);
  const rimViolet = new THREE.PointLight(0x9775ff, 62, 22);
  rimViolet.position.set(-9, 2.5, -3);
  scene.add(rimTeal, rimViolet);

  // Case and plate
  const keyboard = new THREE.Group();
  keyboard.rotation.x = 0.06; // typing angle
  scene.add(keyboard);
  const rows = LAYOUT.length;
  const boardW = 15 * U + 0.7;
  const boardD = rows * U + 0.7;
  const caseMesh = new THREE.Mesh(
    new RoundedBoxGeometry(boardW, 0.8, boardD, 5, 0.3),
    new THREE.MeshStandardMaterial({ color: COLORS.case, metalness: 0.75, roughness: 0.32 }),
  );
  keyboard.add(caseMesh);
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(15 * U + 0.06, 0.05, rows * U + 0.06),
    new THREE.MeshStandardMaterial({ color: COLORS.plate, roughness: 0.9 }),
  );
  plate.position.y = 0.38;
  keyboard.add(plate);

  // Soft contact shadow, baked once instead of a shadow-map pass per frame.
  const shadow = document.createElement("canvas");
  shadow.width = 512;
  shadow.height = 256;
  const pen = shadow.getContext("2d")!;
  pen.filter = "blur(13px)";
  pen.fillRect(46, 52, 420, 152);
  const baseShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(19.2, 9.6),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadow), transparent: true, opacity: 0.8, depthWrite: false }),
  );
  baseShadow.position.y = -0.51;
  baseShadow.rotation.x = -Math.PI / 2;
  keyboard.add(baseShadow);

  // USB cable out of the back
  const cable = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-3, 0.1, -boardD / 2),
        new THREE.Vector3(-3, -0.25, -boardD / 2 - 0.9),
        new THREE.Vector3(-2.4, -0.6, -boardD / 2 - 2.4),
        new THREE.Vector3(0.5, -0.61, -boardD / 2 - 4.5),
        new THREE.Vector3(4, -0.61, -boardD / 2 - 6),
        new THREE.Vector3(4.5, -0.61, -boardD / 2 - 10),
        new THREE.Vector3(2, -0.61, -boardD / 2 - 23),
      ]),
      64,
      0.09,
      10,
    ),
    new THREE.MeshStandardMaterial({ color: COLORS.cable, roughness: 0.6 }),
  );
  // Fade the cable into the distance.
  cable.material.transparent = true;
  const cableUV = cable.geometry.attributes.uv;
  const cableColors = [];
  for (let i = 0; i < cableUV.count; i++) {
    cableColors.push(1, 1, 1, 1 - smooth(cableUV.getX(i) * 2.5));
  }
  cable.geometry.setAttribute("color", new THREE.Float32BufferAttribute(cableColors, 4));
  cable.material.vertexColors = true;
  keyboard.add(cable);

  // Keys
  const bigLetters = new Map<string, SectionId>(sections.map((s) => [s.key, s.id]));
  const sockets = new Map<SectionId, { position: THREE.Vector3; tilt: number }>();
  const caps: THREE.BufferGeometry[] = [];
  // All fixed keys, including the blank spacebar, share one texture and draw call.
  const atlas = document.createElement("canvas");
  atlas.width = 15 * 96;
  atlas.height = rows * 96;
  const ink = atlas.getContext("2d")!;
  const geoCache = new Map<number, THREE.BufferGeometry>();
  const capGeo = (w: number) => {
    if (!geoCache.has(w)) geoCache.set(w, keycapGeometry(w * U - 0.1, U - 0.1, CAP_H, 0.09));
    return geoCache.get(w)!;
  };
  const housingGeo = new THREE.BoxGeometry(0.62, 0.22, 0.62);
  const housingMat = new THREE.MeshStandardMaterial({ color: COLORS.housing, roughness: 0.5 });
  const stemMat = new THREE.MeshStandardMaterial({ color: COLORS.accent, emissive: COLORS.accent, emissiveIntensity: 0.9 });
  const stemA = new THREE.BoxGeometry(0.26, 0.16, 0.07);
  const stemB = new THREE.BoxGeometry(0.07, 0.16, 0.26);
  const capTop = 0.4 + CAP_H / 2 + 0.1;

  LAYOUT.forEach((row, r) => {
    let x = (-15 * U) / 2;
    const z = (-rows / 2 + r + 0.5) * U;
    row.forEach((def) => {
      const cx = x + (def.w * U) / 2;
      x += def.w * U;
      const big = def.w === 1 ? bigLetters.get(def.label) : undefined;
      if (big) {
        // Exposed switch where the section key launched from
        sockets.set(big, { position: new THREE.Vector3(cx, capTop, z), tilt: ROW_TILT[r] });
        const housing = new THREE.Mesh(housingGeo, housingMat);
        housing.position.set(cx, 0.51, z);
        const s1 = new THREE.Mesh(stemA, stemMat);
        const s2 = new THREE.Mesh(stemB, stemMat);
        s1.position.set(cx, 0.68, z);
        s2.position.copy(s1.position);
        keyboard.add(housing, s1, s2);
        return;
      }
      const kind = def.kind ?? "alpha";
      const tilt = ROW_TILT[r];
      const text = def.legend ?? def.label;
      const left = (cx + 7.5 - def.w / 2) * 96;
      const top = r * 96;
      ink.fillStyle = hex(KIND_STYLE[kind].color);
      ink.fillRect(left, top, def.w * 96, 96);
      ink.fillStyle = KIND_STYLE[kind].text;
      const single = text.length === 1;
      ink.font = single ? "600 42px system-ui" : "600 24px system-ui";
      ink.fillText(single ? text : text.toLowerCase(), left + 12, top + (single ? 45 : 78), def.w * 96 - 24);

      const cap = capGeo(def.w).clone();
      const uv = cap.attributes.uv;
      // Leave a gutter so minification never samples the adjacent key.
      for (let j = 0; j < uv.count; j++) {
        uv.setXY(j, (left + 6 + uv.getX(j) * (def.w * 96 - 12)) / atlas.width,
          1 - (top + 6 + (1 - uv.getY(j)) * 84) / atlas.height);
      }
      caps.push(cap.rotateX(tilt).translate(cx, capTop, z));
    });
  });
  const map = new THREE.CanvasTexture(atlas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  keyboard.add(new THREE.Mesh(mergeGeometries(caps), new THREE.MeshStandardMaterial({ map, roughness: 0.55 })));

  // Big section keys: the same sculpted cap, scaled up when airborne
  const bigGeo = keycapGeometry(1.8, 1.8, 0.95, 0.2);
  const bigKeys: BigKey[] = sections.map((s) => {
    const style = s.id === "contact" ? KIND_STYLE.accent : KIND_STYLE.alpha;
    const mesh = new THREE.Mesh(bigGeo, new THREE.MeshStandardMaterial({
      map: legendTexture(s.key, s.label, hex(style.color), style.text),
      roughness: 0.78,
    }));
    mesh.userData.id = s.id;
    const { position: socket, tilt } = sockets.get(s.id)!;
    keyboard.add(mesh);
    return {
      id: s.id, mesh, socket, tilt, home: new THREE.Vector3(),
      lift: 0, focus: 0, liftTarget: 0, focusTarget: 0, hover: 0,
    };
  });

  // Position the key faces in screen space, but animate them from their
  // physical switches in the board's coordinate system. The camera never
  // chases a moving target, even on rapid section changes.
  const focusPoint = new THREE.Vector3();
  const view = new THREE.Vector3();
  const faceAngle = 0.67;
  const panel = document.querySelector<HTMLElement>(".panel")!;
  const nav = document.querySelector<HTMLElement>(".keynav")!;
  const header = document.querySelector<HTMLElement>(".hud-top")!;
  let homeScale = 1;
  let focusScale = 1;
  let width = 0;
  let height = 0;
  let active = false;
  let selected: SectionId | null = null;
  let hovered: SectionId | null = null;
  let frameId = 0;
  let previous = 0;
  let elapsed = 0;
  let intro = true;
  let dirty = true;

  function layout() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const pixelRatio = Math.min(devicePixelRatio, 2, Math.sqrt(2_000_000 / (width * height)));
    renderer.setDrawingBufferSize(width, height, pixelRatio);
    const top = header.offsetHeight;
    const bottom = nav.offsetTop - (height < 500 ? 8 : 42);
    const space = Math.max(100, bottom - top);
    const portrait = width < space * 1.12;
    const boardWidth = Math.min(width * (portrait ? 0.95 : 0.84), space * (portrait ? 1.05 : 1.94));
    const boardY = top + space * (portrait ? 0.82 : 0.69);
    const focal = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const distance = focal * boardW / boardWidth + 2.2;
    camera.far = distance + 50;
    camera.position.set(0, 0.61, 0.793).setLength(distance);
    camera.lookAt(0, 0, 0);
    camera.setViewOffset(width, height, 0, height / 2 - boardY, width, height);
    camera.updateMatrixWorld();
    keyboard.updateMatrixWorld();

    function place(out: THREE.Vector3, x: number, y: number, depth: number) {
      view.set((x - width / 2) / focal, (boardY - y) / focal, -1);
      out.copy(view).multiplyScalar(depth).applyMatrix4(camera.matrixWorld);
      keyboard.worldToLocal(out);
    }
    const depth = distance * 0.79;
    const size = Math.min(width * (portrait ? 0.22 : 0.128), space * (portrait ? 0.205 : 0.245));
    homeScale = size * depth / (1.8 * focal);
    bigKeys.forEach((key, index) => {
      const col = portrait ? (index - 2) / 2 : index - 2;
      const row = portrait ? index % 2 : 0;
      const gap = Math.min(width * (portrait ? 0.303 : 0.17), size * 1.5);
      const y = top + space * (portrait ? 0.2 + row * 0.288 : 0.235) + Math.abs(col) * size * 0.055;
      place(key.home, width / 2 + col * gap, y, depth);
    });

    // Match the CSS side panel / bottom sheet, including landscape phones.
    const sheet = getComputedStyle(panel).getPropertyValue("--sheet").trim() === "1";
    const availableW = sheet ? width : width - panel.offsetWidth - 24;
    const availableH = sheet ? Math.max(0, panel.offsetTop - top) : space;
    const focusSize = availableH < 48 ? 0 : Math.min(availableW * 0.46, availableH * (sheet ? 0.76 : 0.51), 360);
    const near = distance * 0.53;
    focusScale = focusSize * near / (1.8 * focal);
    place(focusPoint, availableW / 2, top + availableH * 0.48, near);
  }

  function requestFrame() {
    if (active && !document.hidden && !frameId) frameId = requestAnimationFrame(frame);
  }

  function resize() {
    dirty = true;
    requestFrame();
  }

  // Time-based damping with a finite stopping point. Once settled there is
  // no animation loop, texture upload or redraw until the next interaction.
  let settling = false;
  function approach(value: number, target: number, rate: number, dt: number) {
    const next = THREE.MathUtils.damp(value, target, rate, dt);
    if (Math.abs(next - target) < 0.0005) return target;
    settling = true;
    return next;
  }

  const pointer = new THREE.Vector2();
  const tilt = new THREE.Vector2();
  const position = new THREE.Vector3();
  function frame(now: number) {
    frameId = 0;
    if (dirty) {
      layout();
      dirty = false;
    }
    if (!width || !height) return;
    const dt = previous ? Math.min((now - previous) / 1000, 0.064) : 0;
    previous = now;
    elapsed += dt;
    settling = false;
    if (elapsed >= INTRO_END) intro = false;
    tilt.x = approach(tilt.x, selected ? 0 : pointer.x, 8, dt);
    tilt.y = approach(tilt.y, selected ? 0 : pointer.y, 8, dt);

    bigKeys.forEach((k, i) => {
      const focused = k.id === selected;
      // Damping the targets too avoids an abrupt start and keeps the
      // current velocity when a second selection interrupts the first.
      if (intro) {
        k.liftTarget = k.lift = smooth((elapsed - LAUNCH_DELAY[k.id]) / LAUNCH_DURATION);
      } else {
        k.liftTarget = approach(k.liftTarget, selected ? 0 : 1, 14, dt);
        k.focusTarget = approach(k.focusTarget, focused ? 1 : 0, 14, dt);
        k.lift = approach(k.lift, k.liftTarget, 14, dt);
        k.focus = approach(k.focus, k.focusTarget, 14, dt);
      }
      k.hover = approach(k.hover, !selected && k.id === hovered ? 1 : 0, 14, dt);
      // Blend socket, floating and focused poses directly. Going from a
      // floating key to focus must not pull it back through its socket.
      const { lift, focus } = k;
      const seated = Math.max(0, 1 - lift - focus);
      const arc = 4 * (1 - seated) * seated;
      position.copy(k.socket).multiplyScalar(seated).addScaledVector(k.home, lift).addScaledVector(focusPoint, focus);
      // Route the front row under W before it rises into the final row.
      if (k.id === "stack" || k.id === "contact") {
        position.x += (k.home.x - k.socket.x) * lift * seated;
        position.y -= arc * 1.1;
      }
      position.y += arc * 1.25 + k.hover * 0.15;
      position.z += arc * (i - 2) * 0.42;
      k.mesh.position.copy(position);
      const scale = 0.5 * seated + homeScale * lift + focusScale * focus;
      k.mesh.visible = scale > 0.01;
      k.mesh.scale.setScalar(scale * (1 + k.hover * 0.065));
      k.mesh.rotation.set(
        k.tilt * seated + (faceAngle - tilt.y * 0.055) * lift + 0.58 * focus + arc * 0.14,
        ((2 - i) * 0.04 + tilt.x * 0.09) * lift,
        (2 - i) * 0.018 * lift + arc * 0.09,
      );
      // Tint the whole cap without washing out the printed text.
      const highlight = k.hover * 0.32 + k.focus * 0.12;
      k.mesh.material.color.setRGB(1 - highlight, 1 + highlight * 0.6, 1 + highlight * 0.45);
    });
    renderer.render(scene, camera);
    if (intro || settling) requestFrame();
    else previous = 0;
  }

  const raycaster = new THREE.Raycaster();
  const hitPoint = new THREE.Vector2();
  const targets = bigKeys.map((k) => k.mesh);
  function pick(x: number, y: number) {
    hitPoint.set(2 * x / width - 1, 1 - 2 * y / height);
    raycaster.setFromCamera(hitPoint, camera);
    const hit = raycaster.intersectObjects(targets, true)[0];
    return (hit?.object.userData.id as SectionId | undefined) ?? null;
  }
  function resetPointer() {
    hovered = null;
    pointer.set(0, 0);
    canvas.style.cursor = "";
    requestFrame();
  }
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || !width) return;
    hovered = pick(e.clientX, e.clientY);
    canvas.style.cursor = hovered ? "pointer" : "";
    if (!selected) {
      pointer.copy(hitPoint);
      requestFrame();
    }
  }, { signal });
  canvas.addEventListener("pointerleave", resetPointer, { signal });
  let down: { id: number; x: number; y: number; key: SectionId | null } | null = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.isPrimary && e.button === 0 && width) {
      down = { id: e.pointerId, x: e.clientX, y: e.clientY, key: pick(e.clientX, e.clientY) };
    }
  }, { signal });
  canvas.addEventListener("pointercancel", () => { down = null; }, { signal });
  canvas.addEventListener("pointerup", (e) => {
    const start = down;
    down = null;
    if (!start || start.id !== e.pointerId || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) return;
    if (start.key) opts.onSelect(start.key);
    else if (e.pointerType === "mouse") opts.onSelect(null);
  }, { signal });

  function stop() {
    cancelAnimationFrame(frameId);
    frameId = previous = 0;
  }
  const observer = new ResizeObserver(resize);
  [canvas, header, nav].forEach((el) => observer.observe(el));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else resize();
  }, { signal });
  signal.addEventListener("abort", () => {
    observer.disconnect();
    stop();
    renderer.dispose();
  });

  return {
    select(id) {
      if (selected === id) return;
      selected = id;
      intro = false;
      resetPointer();
    },
    setActive(enabled) {
      active = enabled;
      if (enabled) resize();
      else stop();
    },
  };
}
