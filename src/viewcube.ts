// ViewCube copied from IFC Merger Online (IfcViewer.tsx): faces, edges and corners pick a view,
// dragging the cube orbits, the compass ring turns in plan, home goes isometric, arrows turn 90°.
/** CSS 3D cube; faces in three axes (IFC north = three -Z). */
export function buildViewCube(go: (dir: [number, number, number]) => void, spin: (rad: number, animate: boolean) => void, orbit: (dAz: number, dPolar: number) => void, pan: (dx: number, dy: number) => void, dolly: (f: number) => void) {
  const S = 84, h = S / 2, R = S * 0.82, W = 2 * R + 40;
  const root = document.createElement("div");
  root.className = "viewcube";
  root.style.cssText += `position:absolute;right:12px;top:12px;z-index:3;user-select:none;width:${W}px;height:${W + 72}px;perspective:520px;`;
  root.style.touchAction = "none";
  for (const ev of ["pointerdown", "pointermove", "pointerup", "dblclick", "contextmenu", "click"]) root.addEventListener(ev, (e) => e.stopPropagation());
  root.addEventListener("wheel", (e) => { e.stopPropagation(); e.preventDefault(); }, { passive: false });
  root.addEventListener("contextmenu", (e) => e.preventDefault());
  root.setAttribute("aria-label", "ViewCube: clique numa face, borda ou canto para orientar a vista");
  const box = document.createElement("div");
  box.style.cssText = `position:absolute;left:${(W - S) / 2}px;top:${(W - S) / 2}px;width:${S}px;height:${S}px;transform-style:preserve-3d;`;
  root.appendChild(box);
  type V = [number, number, number];
  // [label, css transform, normal, right, up] in three.js axes (x right, y up, z front)
  const faces: [string, string, V, V, V][] = [
    ["Frente", `translateZ(${h}px)`, [0, 0, 1], [1, 0, 0], [0, 1, 0]], ["Trás", `rotateY(180deg) translateZ(${h}px)`, [0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    ["Direita", `rotateY(90deg) translateZ(${h}px)`, [1, 0, 0], [0, 0, -1], [0, 1, 0]], ["Esquerda", `rotateY(-90deg) translateZ(${h}px)`, [-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    ["Topo", `rotateX(90deg) translateZ(${h}px)`, [0, 1, 0], [1, 0, 0], [0, 0, -1]], ["Base", `rotateX(-90deg) translateZ(${h}px)`, [0, -1, 0], [1, 0, 0], [0, 0, 1]],
  ];
  const nameOf = (d: V) => [d[1] > 0 ? "Topo" : d[1] < 0 ? "Base" : "", d[2] > 0 ? "Frente" : d[2] < 0 ? "Trás" : "", d[0] > 0 ? "Direita" : d[0] < 0 ? "Esquerda" : ""].filter(Boolean).join(" ");
  const groups = new Map<string, HTMLButtonElement[]>();
  const IDLE = "rgba(30,41,59,.82)", HOT = "rgba(8,145,178,.9)";
  for (const [label, tf, n, r, u] of faces) {
    const f = document.createElement("div");
    f.style.cssText = `position:absolute;inset:0;transform:${tf};backface-visibility:hidden;display:grid;grid-template-columns:17% 1fr 17%;grid-template-rows:17% 1fr 17%;border:1px solid rgba(148,163,184,.7);`;
    for (const j of [1, 0, -1]) for (const i of [-1, 0, 1]) {
      const d: V = [n[0] + i * r[0] + j * u[0], n[1] + i * r[1] + j * u[1], n[2] + i * r[2] + j * u[2]];
      const key = d.join(","), name = nameOf(d);
      const c = document.createElement("button");
      c.type = "button"; c.title = `Vista: ${name}`; c.setAttribute("aria-label", `Vista ${name}`);
      if (i === 0 && j === 0) c.textContent = label;
      c.style.cssText = `padding:0;margin:0;border:0;outline:${i || j ? "1px solid rgba(148,163,184,.25)" : "0"};font:600 9.5px system-ui,sans-serif;letter-spacing:.02em;text-transform:uppercase;color:#e5e7eb;background:${IDLE};cursor:pointer;overflow:hidden;`;
      const list = groups.get(key) ?? []; list.push(c); groups.set(key, list);
      c.onmouseenter = () => { for (const x of groups.get(key)!) x.style.background = HOT; };
      c.onmouseleave = () => { for (const x of groups.get(key)!) x.style.background = IDLE; };
      c.onclick = (e) => { e.stopPropagation(); if (cubeDragged) return; const l = Math.hypot(...d); go([d[0] / l, d[1] / l, d[2] / l]); };
      f.appendChild(c);
    }
    box.appendChild(f);
  }
  // Drag on the cube: orbit around the current target, like turning the cube itself.
  let cubeDrag: { x: number; y: number; id: number } | null = null, cubeDragged = false;
  box.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || ring.contains(e.target as Node)) return;
    cubeDrag = { x: e.clientX, y: e.clientY, id: e.pointerId }; cubeDragged = false;
  });
  box.addEventListener("pointermove", (e) => {
    if (!cubeDrag || e.pointerId !== cubeDrag.id) return;
    const dx = e.clientX - cubeDrag.x, dy = e.clientY - cubeDrag.y;
    if (!cubeDragged && Math.hypot(dx, dy) < 4) return;
    if (!cubeDragged) { cubeDragged = true; box.setPointerCapture(e.pointerId); }
    cubeDrag.x = e.clientX; cubeDrag.y = e.clientY;
    orbit(-dx * 0.01, -dy * 0.01);
  });
  const endCube = (e: PointerEvent) => { if (cubeDrag && e.pointerId === cubeDrag.id) { cubeDrag = null; if (cubeDragged) setTimeout(() => { cubeDragged = false; }, 0); } };
  box.addEventListener("pointerup", endCube); box.addEventListener("pointercancel", endCube);
  // Plan-rotation ring (compass) lying under the cube: drag to turn the view around the vertical axis.
  const ring = document.createElement("div");
  ring.setAttribute("aria-label", "Anel de rotação em planta: arraste para girar a vista");
  ring.title = "Arraste para girar em planta";
  ring.style.cssText = `position:absolute;left:${h - R}px;top:${h - R}px;width:${2 * R}px;height:${2 * R}px;border-radius:50%;border:${S * 0.16}px solid rgba(148,163,184,.55);box-sizing:border-box;cursor:grab;`;
  const compass = document.createElement("div");
  compass.style.cssText = "position:absolute;inset:0;";
  ring.appendChild(compass);
  for (const [t, a] of [["N", 0], ["L", 90], ["S", 180], ["O", 270]] as const) {
    const l = document.createElement("span"); l.textContent = t;
    const rr = R - S * 0.08 - 1;
    l.style.cssText = `position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) translate(${Math.sin((a * Math.PI) / 180) * (rr - S * 0.08)}px,${-Math.cos((a * Math.PI) / 180) * (rr - S * 0.08)}px);font:700 10px system-ui,sans-serif;color:${t === "N" ? "#f97316" : "#e5e7eb"};pointer-events:none;`;
    compass.appendChild(l);
  }
  const ringWrap = document.createElement("div");
  ringWrap.style.cssText = `position:absolute;inset:0;transform:translateY(${h}px) rotateX(90deg);transform-style:preserve-3d;`;
  ringWrap.appendChild(ring);
  box.appendChild(ringWrap);
  const centre = () => { const r = box.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  let drag: { a: number; x: number; y: number; moved: boolean } | null = null;
  const wrapA = (d: number) => { while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
  ring.onpointerdown = (e) => {
    e.stopPropagation(); ring.setPointerCapture(e.pointerId); ring.style.cursor = "grabbing";
    const c = centre(); drag = { a: Math.atan2(e.clientY - c.y, e.clientX - c.x), x: e.clientX, y: e.clientY, moved: false };
  };
  ring.onpointermove = (e) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.moved = true;
    const c = centre(), a = Math.atan2(e.clientY - c.y, e.clientX - c.x);
    const d = wrapA(a - drag.a);
    drag.a = a; spin(-d, false);
  };
  ring.onpointerup = (e) => {
    const was = drag; drag = null; ring.style.cursor = "grab";
    if (!was || was.moved) return;
    // Click: bring the clicked compass direction to the top of the screen.
    const c = centre(), a = Math.atan2(e.clientY - c.y, e.clientX - c.x);
    spin(wrapA(a + Math.PI / 2), true); // screen "up" is -π/2; same sign as dragging
  };
  ring.onclick = (e) => e.stopPropagation();
  // Buttons: home (isometric) and 90° turns.
  const btn = (label: string, txt: string, css: string, fn: () => void) => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = txt; b.title = label; b.setAttribute("aria-label", label);
    b.style.cssText = `position:absolute;${css}width:22px;height:22px;border-radius:6px;border:1px solid rgba(148,163,184,.6);background:rgba(30,41,59,.82);color:#e5e7eb;font:700 13px system-ui;line-height:1;cursor:pointer;padding:0;`;
    b.onpointerdown = (e) => e.stopPropagation();
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    root.appendChild(b);
  };
  btn("Vista inicial (isométrica)", "⌂", "left:0;top:0;", () => go([1, 0.8, 1]));
  btn("Girar 90° à esquerda", "↺", "right:24px;top:0;", () => spin(Math.PI / 2, true));
  btn("Girar 90° à direita", "↻", "right:0;top:0;", () => spin(-Math.PI / 2, true));
  // Pan pad under the cube (for trackpads): click moves the view a step, holding keeps it moving.
  // Each arrow moves the view towards that side of the screen, like the arrow keys of a map.
  const pad = document.createElement("div");
  pad.className = "vc-pad";
  // Columns: the pan cross (1–3), a spacer (4), forward/back (5).
  pad.style.cssText = `position:absolute;left:${(W - 64) / 2}px;top:${W + 4}px;width:100px;height:64px;display:grid;grid-template-columns:repeat(3,20px) 10px 20px;grid-template-rows:repeat(3,20px);gap:2px;`;
  root.appendChild(pad);
  // move(k): k is the fraction of one unit to move now (step = 1, continuous = rate × seconds).
  const holds: Record<string, { start: () => void; stop: () => void }> = {};
  const arrow = (key: string, label: string, keyName: string, txt: string, col: number, row: number, step: number, rate: number, move: (k: number) => void) => {
    const b = document.createElement("button"); b.type = "button"; if (txt.startsWith("<svg")) b.innerHTML = txt; else b.textContent = txt; b.title = `${label} (${keyName})`; b.setAttribute("aria-label", label);
    b.style.cssText = `grid-column:${col};grid-row:${row};width:20px;height:20px;border-radius:5px;border:1px solid rgba(148,163,184,.6);background:rgba(30,41,59,.82);color:#e5e7eb;font:700 10px system-ui;display:grid;place-items:center;line-height:1;cursor:pointer;padding:0;touch-action:none;`;
    let raf = 0, t0 = 0, last = 0;
    const stop = () => { cancelAnimationFrame(raf); raf = 0; b.classList.remove("on"); };
    const loop = (t: number) => {
      if (t - t0 > 280) move(rate * (t - last) / 1000); // after a short pause, keep moving
      last = t; raf = requestAnimationFrame(loop);
    };
    const start = () => {
      stop(); b.classList.add("on");
      move(step);
      t0 = last = performance.now(); raf = requestAnimationFrame(loop);
    };
    holds[key] = { start, stop };
    b.onpointerdown = (e) => { e.stopPropagation(); if (e.button !== 0) return; b.setPointerCapture(e.pointerId); start(); };
    b.onpointerup = b.onpointercancel = b.onlostpointercapture = () => stop();
    b.onclick = (e) => e.stopPropagation();
    pad.appendChild(b);
  };
  // Pan: one press = 2.5% of the view, holding = 25% of the view per second.
  arrow("ArrowUp", "Mover a vista para cima", "seta ↑", "▲", 2, 1, 0.025, 0.25, (k) => pan(0, k));
  arrow("ArrowLeft", "Mover a vista para a esquerda", "seta ←", "◀", 1, 2, 0.025, 0.25, (k) => pan(-k, 0));
  arrow("ArrowRight", "Mover a vista para a direita", "seta →", "▶", 3, 2, 0.025, 0.25, (k) => pan(k, 0));
  arrow("ArrowDown", "Mover a vista para baixo", "seta ↓", "▼", 2, 3, 0.025, 0.25, (k) => pan(0, -k));
  // Forward / back, like the wheel: one press = 4%, holding = 35% per second.
  // Icons: a path arrow seen from above in perspective, like a navigation arrow on the road —
  // forward narrows into the distance, back widens towards the viewer.
  // Arrow seen from above in perspective, like a path arrow on the road.
  const svg = (d: string) => `<svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" fill="currentColor"/></svg>`;
  const FWD = svg("M10 2 L14.2 8.5 L11.6 8.5 L13.3 18 L6.7 18 L8.4 8.5 L5.8 8.5 Z");
  const BACK = svg("M9.2 2 L10.8 2 L11.9 9.5 L16 9.5 L10 18.5 L4 9.5 L8.1 9.5 Z");
  arrow("Ctrl+ArrowUp", "Avançar (aproximar)", "Ctrl + seta ↑", FWD, 5, 1, 0.04, 0.35, (k) => dolly(k));
  arrow("Ctrl+ArrowDown", "Recuar (afastar)", "Ctrl + seta ↓", BACK, 5, 3, 0.04, 0.35, (k) => dolly(-k));
  // Shift + arrows orbit (keyboard only): the camera moves in the arrow's direction (→ walks around to
  // the right, ↑ looks more from above). One press = 1°, holding = 20° per second.
  const keyHold = (key: string, step: number, rate: number, move: (k: number) => void) => {
    let raf = 0, t0 = 0, last = 0;
    const stop = () => { cancelAnimationFrame(raf); raf = 0; };
    const loop = (t: number) => { if (t - t0 > 280) move(rate * (t - last) / 1000); last = t; raf = requestAnimationFrame(loop); };
    holds[key] = { start: () => { stop(); move(step); t0 = last = performance.now(); raf = requestAnimationFrame(loop); }, stop };
  };
  const deg = Math.PI / 180;
  keyHold("Shift+ArrowLeft", 1 * deg, 20 * deg, (k) => orbit(-k, 0));
  keyHold("Shift+ArrowRight", 1 * deg, 20 * deg, (k) => orbit(k, 0));
  keyHold("Shift+ArrowUp", 1 * deg, 20 * deg, (k) => orbit(0, -k));
  keyHold("Shift+ArrowDown", 1 * deg, 20 * deg, (k) => orbit(0, k));
  // Keyboard arrows do the same as the pad: press = one step, hold = continuous.
  // Ignored while typing in a field, so the arrows still move the text cursor there.
  const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  window.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey; // Cmd on a Mac, where Ctrl + arrows switch desktops
    const h = holds[(mod ? "Ctrl+" : e.shiftKey ? "Shift+" : "") + e.key];
    if (!h || e.altKey || (mod && e.shiftKey) || typing(e.target) || !root.isConnected) return;
    e.preventDefault();
    if (!e.repeat) h.start();
  });
  window.addEventListener("keyup", (e) => {
    holds[e.key]?.stop(); holds["Ctrl+" + e.key]?.stop(); holds["Shift+" + e.key]?.stop();
    if (e.key === "Shift") for (const k of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) holds["Shift+" + k]!.stop();
    if (e.key === "Control" || e.key === "Meta") { holds["Ctrl+ArrowUp"]!.stop(); holds["Ctrl+ArrowDown"]!.stop(); }
  });
  window.addEventListener("blur", () => { for (const h of Object.values(holds)) h.stop(); });
  const setNorth = (deg: number) => { compass.style.transform = `rotate(${-deg}deg)`; };
  const turn = (e: ArrayLike<number>) => {
    box.style.transform = `translateZ(-${S}px) matrix3d(${e[0]},${-e[1]!},${e[2]},0,${-e[4]!},${e[5]},${-e[6]!},0,${e[8]},${-e[9]!},${e[10]},0,0,0,0,1)`;
  };
  return { root, turn, setNorth };
}

