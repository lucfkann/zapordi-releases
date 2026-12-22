"use strict";
const $ = id => document.getElementById(id);
const ICONS = {
  play: "M7 4v16l13-8z", pause: "M6 4h4v16H6zm8 0h4v16h-4z",
  next: "M5 4v16l10-8zM16 4h3v16h-3z", previous: "M19 4v16L9 12zM5 4h3v16H5z",
  sound: "M3 9v6h4l5 5V4L7 9zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z",
  minimize: "M4 17h16v3H4z", maximize: "M4 4h16v16H4zm3 5v8h10V9z",
  restore: "M3 8h13v13H3zm3 5v5h7v-5zM8 3h13v13h-3V6H8z",
  close: "M6.4 4.3 12 9.9l5.6-5.6 2.1 2.1-5.6 5.6 5.6 5.6-2.1 2.1-5.6-5.6-5.6 5.6-2.1-2.1L9.900 12 4.300 6.400z",
  star: "M12 2l3 7 7 .6-5.300 4.700 1.600 7L12 17.500 5.700 21.300l1.600-7L2 9.600 9 9z",
};
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let socket, retry, token = null, tab = "media", state = {};

// --- Petits outils ---------------------------------------------------------

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function iconButton(icon, label, onclick, className = "") {
  const button = element("button", { type: "button", className, onclick });
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg viewBox="0 0 24 24"><path d="${ICONS[icon]}"/></svg>`;
  return button;
}

function send(command) {
  if (socket?.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(command));
  if (command.cmd !== "watch") blink();
}

/** Le voyant clignote à chaque ordre envoyé, comme sur une télécommande. */
let blinking = false;
function blink() {
  if (blinking) return;
  blinking = true;
  $("led").classList.add("sent");
  setTimeout(() => $("led").classList.remove("sent"), 120);
  setTimeout(() => { blinking = false; }, 240);
}

const buzz = () => navigator.vibrate?.(12);

function setStatus(text, offline) {
  $("status").textContent = text;
  document.body.classList.toggle("offline", offline);
}

let flashTimer;
function flash(text) {
  $("status").textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { if (!document.body.classList.contains("offline")) $("status").textContent = "Connecté"; }, 2500);
}

function showMessage(text) {
  $("message").textContent = text;
  $("message").hidden = false;
  $("main").hidden = $("nav").hidden = true;
}

/** Redessine seulement si les données ont changé. */
const drawn = {};
function ifChanged(key, data, draw) {
  const text = JSON.stringify(data);
  if (drawn[key] === text) return;
  drawn[key] = text;
  draw();
}

/** Curseur 0-100 qui n'est pas dérangé par les mises à jour pendant qu'on le tient. */
function makeSlider({ label, onlevel, onmute }) {
  const range = element("input", { type: "range", min: 0, max: 100 });
  const output = element("output"), box = element("div", { className: "slider" + (onmute ? "" : " plain") });
  range.setAttribute("aria-label", label);
  const mute = onmute && iconButton("sound", `Couper le son : ${label}`, () => onmute(mute.getAttribute("aria-pressed") !== "true"));
  box.append(element("label", { textContent: label }), ...(mute ? [mute] : []), range, output);
  let holding = false, release, pending, last = 0;
  const fill = () => range.style.setProperty("--v", range.value + "%");
  range.oninput = () => {
    holding = true;
    fill();
    clearTimeout(release); clearTimeout(pending);
    const level = Number(range.value);
    output.value = level;
    // Au plus un envoi toutes les 60 ms, et toujours la dernière valeur.
    pending = setTimeout(() => { last = Date.now(); onlevel(level); }, Math.max(0, 60 - (Date.now() - last)));
  };
  range.onchange = () => { release = setTimeout(() => { holding = false; }, 800); };
  return { box, update(level, muted) {
    if (!holding) { range.value = level; output.value = level; fill(); }
    mute?.setAttribute("aria-pressed", Boolean(muted));
  } };
}

// --- Onglets ---------------------------------------------------------------

function go(name) {
  tab = name;
  for (const section of document.querySelectorAll("section")) section.hidden = section.dataset.tab !== name;
  for (const button of document.querySelectorAll("[data-go]")) {
    if (button.dataset.go === name) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  sessionStorage.setItem("tab", name);
  send({ cmd: "watch", tab: name });
  if (name === "apps" && !apps.length) send({ cmd: "apps", refresh: false });
  if (name === "files" && !shown) openFolder(null);
  if (name !== "control" && opened("with-keys")) setKeys(false);
  updateScreen();
  const seen = Number(localStorage.getItem("tips") || 0);
  if (name === "control" && seen < 3) { localStorage.setItem("tips", seen + 1); explain(); }
}
for (const button of document.querySelectorAll("[data-go]")) button.onclick = () => go(button.dataset.go);

for (const button of document.querySelectorAll("[data-key]")) button.onclick = () => {
  const mods = button.dataset.key.split("+"), key = mods.pop();
  buzz(); send({ cmd: "key", key, mods });
};

// --- Média -----------------------------------------------------------------

const volume = makeSlider({ label: "Volume du PC", onlevel: level => send({ cmd: "volume", level }), onmute: muted => send({ cmd: "mute", muted }) });
$("volume").append(volume.box);
const mixers = new Map();
let chosen = null, player = null;

/** La couronne commande un seul lecteur : celui choisi, sinon celui qui joue. */
function renderPlayer(media) {
  player = media.find(p => p.id === chosen) || media.find(p => p.playing) || media[0] || null;
  ifChanged("media", [media, player?.id], () => {
    $("now").replaceChildren(...(player ? [
      element("p", { className: "app", textContent: player.app }),
      element("p", { className: "title", textContent: player.title || "Sans titre" }),
      ...(player.artist ? [element("p", { className: "artist", textContent: player.artist })] : []),
    ] : [
      element("p", { className: "title", textContent: "Rien en lecture" }),
      element("p", { className: "artist", textContent: "Lance une vidéo ou de la musique sur le PC." }),
    ]));
    $("sources").hidden = media.length < 2;
    $("sources").replaceChildren(...media.map(p => {
      const button = element("button", { type: "button", textContent: p.app, onclick: () => { chosen = p.id; renderPlayer(state.media); } });
      button.setAttribute("aria-pressed", p.id === player.id);
      return button;
    }));
    const action = player?.playing ? "pause" : "play";
    $("toggle").setAttribute("aria-label", action === "pause" ? "Pause" : "Lecture");
    $("toggle").innerHTML = `<svg viewBox="0 0 24 24"><path d="${ICONS[action]}"/></svg>`;
    $("toggle").disabled = !player?.canToggle;
    $("previous").disabled = !player?.canPrevious;
    $("next").disabled = !player?.canNext;
  });
}
const control = action => { buzz(); send({ cmd: "media", id: player.id, action }); };
$("toggle").onclick = () => control(player.playing ? "pause" : "play");
$("previous").onclick = () => control("previous");
$("next").onclick = () => control("next");

/** Un appui change le volume de 2 ; rester appuyé continue. */
for (const [id, step] of [["louder", 2], ["quieter", -2]]) {
  const key = $(id);
  let repeat;
  const change = () => {
    if (!state.volume) return;
    const level = Math.min(100, Math.max(0, state.volume.level + step));
    state.volume.level = level;
    volume.update(level, state.volume.muted);
    send({ cmd: "volume", level });
  };
  key.onclick = event => { if (event.detail === 0) change(); };  // clavier et lecteur d'écran
  key.onpointerdown = () => { buzz(); change(); clearInterval(repeat); repeat = setTimeout(() => { repeat = setInterval(change, 120); }, 400); };
  key.onpointerup = key.onpointercancel = key.onpointerleave = () => clearInterval(repeat);
  key.oncontextmenu = event => event.preventDefault();
}

function renderMedia({ media, volume: main, mixer, outputs }) {
  renderPlayer(media);
  $("volume").hidden = !main;
  $("louder").disabled = $("quieter").disabled = !main;
  if (main) volume.update(main.level, main.muted);

  for (const [id, slider] of mixers) if (!mixer.some(a => a.id === id)) { slider.box.remove(); mixers.delete(id); }
  for (const app of mixer) {
    if (!mixers.has(app.id)) {
      const slider = makeSlider({ label: app.name,
        onlevel: level => send({ cmd: "appVolume", id: app.id, level }),
        onmute: muted => send({ cmd: "appMute", id: app.id, muted }) });
      mixers.set(app.id, slider);
      $("mixer").append(slider.box);
    }
    mixers.get(app.id).update(app.level, app.muted);
  }

  ifChanged("outputs", outputs, () => $("outputs").replaceChildren(...outputs.map(output =>
    element("div", { className: "item" + (output.current ? " current" : "") },
      element("button", { type: "button", textContent: output.name + (output.current ? " (active)" : ""), onclick: () => send({ cmd: "output", id: output.id }) })))));
}

// --- Fenêtres --------------------------------------------------------------

function renderWindows(windows) {
  // Ordre fixe : la liste ne bouge pas sous le doigt quand on change de fenêtre.
  windows.sort((a, b) => a.app.localeCompare(b.app) || a.id - b.id);
  ifChanged("windows", windows, () => {
    if (!windows.length) return $("windows").replaceChildren(element("p", { textContent: "Aucune fenêtre ouverte." }));
    $("windows").replaceChildren(...windows.map(win => {
      const act = action => () => { buzz(); send({ cmd: "window", id: win.id, action }); };
      const detail = win.app + (win.active ? ", au premier plan" : win.minimized ? ", réduite" : "");
      return element("div", { className: "item" + (win.active ? " current" : "") },
        element("button", { type: "button", onclick: () => { act("focus")(); showPc(); } }, win.title, element("small", { textContent: detail })),
        iconButton("minimize", `Réduire ${win.title}`, act("minimize"), "side"),
        win.maximized ? iconButton("restore", `Taille normale ${win.title}`, act("restore"), "side")
                      : iconButton("maximize", `Agrandir ${win.title}`, act("maximize"), "side"),
        iconButton("close", `Fermer ${win.title}`, act("close"), "side"));
    }));
  });
}

// --- Applications ----------------------------------------------------------

let apps = [];
let favorites = new Set(JSON.parse(localStorage.getItem("favorites") || "[]"));
const plain = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function renderApps() {
  const query = $("search").value.trim();
  $("web").hidden = !query;
  $("web").textContent = `Ouvrir « ${query} » dans le navigateur`;
  const list = apps.filter(app => plain(app.name).includes(plain(query)))
    .sort((a, b) => favorites.has(b.id) - favorites.has(a.id));  // tri stable : alphabétique ensuite
  $("apps").replaceChildren(...list.map(app => {
    const star = iconButton("star", `Favori : ${app.name}`, () => {
      favorites.has(app.id) ? favorites.delete(app.id) : favorites.add(app.id);
      localStorage.setItem("favorites", JSON.stringify([...favorites]));
      renderApps();
    }, "side star");
    star.setAttribute("aria-pressed", favorites.has(app.id));
    return element("div", { className: "item" },
      element("button", { type: "button", textContent: app.name, onclick: () => { buzz(); send({ cmd: "launch", id: app.id }); showPc(); flash("Lancement…"); } }), star);
  }));
}
const openWeb = () => { const text = $("search").value.trim(); if (text) { send({ cmd: "web", text }); showPc(); flash("Ouverture…"); } };
$("search").oninput = renderApps;
$("search").onkeydown = event => { if (event.key === "Enter") openWeb(); };
$("web").onclick = openWeb;
$("refresh").onclick = () => { flash("Actualisation…"); send({ cmd: "apps", refresh: true }); };

// --- Fichiers --------------------------------------------------------------

const PAGE = 200;
let shown = null, limit = PAGE, byName = localStorage.getItem("sort") === "name";
const size = bytes => {
  const units = ["octets", "Ko", "Mo", "Go", "To"];
  let i = 0;
  while (bytes >= 1000 && i < units.length - 1) { bytes /= 1000; i++; }
  return `${bytes.toLocaleString("fr-FR", { maximumFractionDigits: i && bytes < 10 ? 1 : 0 })} ${units[i]}`;
};

async function fileApi(path, body) {
  let reply;
  try {
    reply = await fetch(path, { method: "POST", headers: { Authorization: "Bearer " + token }, body: JSON.stringify(body) });
  } catch { throw new Error("PC injoignable"); }
  const result = await reply.json().catch(() => ({}));
  if (!reply.ok) throw new Error(result.error || "Refusé par le PC");
  return result;
}

let asked = 0;
async function openFolder(path) {
  const mine = ++asked;
  try {
    const result = await fileApi("/api/files", { path });
    if (mine !== asked) return;  // un autre dossier a été ouvert entre-temps
    const moved = shown?.path !== result.path;
    shown = result;
    if (moved) { limit = PAGE; $("files").closest("section").scrollTop = 0; }
    renderFiles();
  } catch (error) { flash(error.message); }
}

function renderFiles() {
  $("folder-bar").hidden = !shown.path;
  $("folder").textContent = shown.path || "Fichiers du PC";
  $("destination").textContent = `Destination : ${shown.path ? shown.name : "Téléchargements"} sur le PC`;
  $("sort").textContent = byName ? "Tri : nom" : "Tri : plus récents";
  const row = (name, detail, onclick) => element("div", { className: "item" },
    element("button", { type: "button", onclick }, name, ...(detail ? [element("small", { textContent: detail })] : [])));
  if (!shown.path) {
    $("more").hidden = true;
    return $("files").replaceChildren(...shown.places.map(place => row(place.name, "", () => openFolder(place.path))));
  }
  const names = new Intl.Collator("fr", { numeric: true });
  const entries = [...shown.entries].sort((a, b) => b.folder - a.folder
    || (byName || a.folder ? names.compare(a.name, b.name) : b.modified - a.modified));
  $("more").hidden = entries.length <= limit;
  if (!entries.length) return $("files").replaceChildren(element("p", { textContent: "Ce dossier est vide." }));
  $("files").replaceChildren(...entries.slice(0, limit).map(entry => entry.folder
    ? row(entry.name, "Dossier", () => openFolder(entry.path))
    : row(entry.name, `${size(entry.size)}, ${new Date(entry.modified * 1000).toLocaleDateString("fr-FR")}`, () => fetchFile(entry))));
}

async function fetchFile(entry) {
  try {
    const { url } = await fileApi("/api/ticket", { path: entry.path });
    const link = element("a", { href: url, download: entry.name });
    document.body.append(link);
    link.click();
    link.remove();
    flash("Téléchargement…");
  } catch (error) { flash(error.message); }
}

const waiting = [];
let sending = false;
async function sendNext() {
  if (sending || !waiting.length) return;
  sending = true;
  const job = waiting.shift();
  await job();
  sending = false;
  sendNext();
}

function addUpload(file, folder) {
  const detail = element("small", { textContent: "En attente" });
  const bar = element("progress", { max: 1, value: 0 }), cancel = element("button", { type: "button", textContent: "Annuler" });
  const box = element("div", { className: "transfer" }, file.name, element("div", {}, detail, cancel), bar);
  $("transfers").append(box);
  const end = (text, failed) => { detail.textContent = text; box.classList.toggle("failed", failed); bar.remove(); cancel.textContent = "Masquer"; cancel.onclick = () => box.remove(); };
  let cancelled = false;
  cancel.onclick = () => { cancelled = true; end("Annulé", false); };
  waiting.push(() => new Promise(resolve => {
    if (cancelled) return resolve();
    const request = new XMLHttpRequest();
    request.open("POST", "/api/upload");
    request.setRequestHeader("Authorization", "Bearer " + token);
    request.setRequestHeader("X-Name", encodeURIComponent(file.name));
    if (folder) request.setRequestHeader("X-Folder", encodeURIComponent(folder));
    request.upload.onprogress = event => { bar.value = event.loaded / (event.total || 1); detail.textContent = `${size(event.loaded)} sur ${size(file.size)}`; };
    request.onload = () => {
      let reply = {};
      try { reply = JSON.parse(request.responseText); } catch { /* réponse illisible */ }
      if (request.status === 200) end(`Enregistré : ${reply.name}`, false);
      else end(reply.error || "Échec de l'envoi", true);
    };
    request.onerror = () => end("Liaison coupée pendant l'envoi", true);
    request.onabort = () => end("Annulé", false);
    request.onloadend = resolve;
    cancel.onclick = () => request.abort();
    request.send(file);
  }));
}

$("upload").onclick = () => $("picker").click();
$("picker").onchange = async () => {
  const folder = shown?.path;
  for (const file of $("picker").files) addUpload(file, folder);
  $("picker").value = "";
  waiting.push(async () => { if (shown?.path && shown.path === folder) await openFolder(folder); });
  sendNext();
};
$("up").onclick = () => openFolder(shown.parent);
$("sort").onclick = () => { byName = !byName; localStorage.setItem("sort", byName ? "name" : "recent"); renderFiles(); };
$("more").onclick = () => { limit += PAGE; renderFiles(); };

// --- PC --------------------------------------------------------------------

const brightness = makeSlider({ label: "Luminosité", onlevel: level => send({ cmd: "brightness", level }) });
$("brightness").append(brightness.box);

function renderPc({ status, brightness: level, classicSleep }) {
  const rows = status ? [
    ["Processeur", status.cpu + " %"], ["Mémoire", status.memory + " %"], ["Disque libre", status.diskFree + " Go"],
    ...(status.battery === null ? [] : [[status.charging ? "Batterie en charge" : "Batterie", status.battery + " %"]]),
  ] : [];
  $("stats").replaceChildren(...rows.map(([name, value]) => element("div", {}, element("dt", { textContent: name }), element("dd", { textContent: value }))));
  $("brightness").hidden = level === null;
  if (level !== null) brightness.update(level);
  $("screen-off").hidden = !classicSleep;
}

$("clip-get").onclick = () => send({ cmd: "clipboard" });
$("clip-set").onclick = () => { send({ cmd: "clipboard", text: $("clip").value }); flash("Envoyé"); };

const POWER_QUESTIONS = {
  lock: "Verrouiller le PC ? Il faudra le déverrouiller sur place pour reprendre le contrôle.",
  sleep: "Mettre le PC en veille ? Il ne sera plus joignable tant qu'il n'est pas réveillé.",
  restart: "Redémarrer le PC dans 30 secondes ?",
  shutdown: "Éteindre le PC dans 30 secondes ?",
};
for (const button of document.querySelectorAll("[data-power]")) button.onclick = () => {
  const action = button.dataset.power;
  if (!POWER_QUESTIONS[action] || confirm(POWER_QUESTIONS[action])) send({ cmd: "power", action });
};
$("update-hint").onclick = () => $("update").scrollIntoView({ block: "end" });
$("power").querySelector("button").onclick = () => send({ cmd: "power", action: "cancel" });

// --- Clavier ---------------------------------------------------------------

const mods = new Set();
const KEY_ROW = [
  ["Échap", "escape"], ["Tab", "tab"], ["Entrée", "enter"], ["⌫", "backspace"],
  ["Ctrl", null, "ctrl"], ["Maj", null, "shift"], ["Alt", null, "alt"], ["Win", null, "win"],
  ["←", "left"], ["↑", "up"], ["↓", "down"], ["→", "right"],
  ["Menu Win", "win"], ["Copier", "ctrl+c"], ["Coller", "ctrl+v"], ["Couper", "ctrl+x"], ["Annuler", "ctrl+z"],
  ["Tout", "ctrl+a"], ["Suppr", "delete"], ["Début", "home"], ["Fin", "end"], ["Page ↑", "pageup"], ["Page ↓", "pagedown"],
  ...Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, `f${i + 1}`]),
];

function clearMods() {
  mods.clear();
  for (const button of $("keys").querySelectorAll("[aria-pressed]")) button.setAttribute("aria-pressed", "false");
}
function press(key, extra = []) {
  send({ cmd: "key", key, mods: [...new Set([...mods, ...extra])] });
  clearMods();
}
for (const [label, combo, mod] of KEY_ROW) {
  const button = element("button", { type: "button", textContent: label });
  // Garde le clavier du téléphone ouvert quand on touche une de ces touches.
  button.onmousedown = event => event.preventDefault();
  if (mod) {
    button.setAttribute("aria-pressed", "false");
    button.onclick = () => {
      mods.has(mod) ? mods.delete(mod) : mods.add(mod);
      button.setAttribute("aria-pressed", mods.has(mod));
    };
  } else button.onclick = () => {
    const extra = combo.split("+"), key = extra.pop();
    buzz(); press(key, extra);
    if (["enter", "escape", "tab"].includes(key)) resetTyping();
  };
  $("keys").append(button);
}

// Le texte est envoyé au fur et à mesure : on compare avant et après, ce qui gère
// aussi les corrections et suggestions du clavier du téléphone.
let typed = [];
function resetTyping() { $("typing").value = ""; typed = []; }
$("typing").oninput = () => {
  const now = [...$("typing").value];
  let same = 0;
  while (same < typed.length && same < now.length && typed[same] === now[same]) same++;
  const added = now.slice(same);
  if (mods.size && added.length === 1 && same === typed.length) {
    press(added[0]);
    $("typing").value = typed.join("");
    return;
  }
  for (let i = same; i < typed.length; i++) send({ cmd: "key", key: "backspace", mods: [] });
  if (added.length) send({ cmd: "type", text: added.join("") });
  typed = now;
};
$("typing").onkeydown = event => {
  if (event.key === "Enter") { event.preventDefault(); press("enter"); resetTyping(); }
  if (event.key === "Backspace" && !$("typing").value) press("backspace");
};

// --- Souris -----------------------------------------------------------------

let motion = { move: [0, 0], scroll: [0, 0], point: null }, scheduled = false;
/** Regroupe les mouvements : un seul envoi par image affichée. */
function queue(kind, a, b) {
  if (kind === "point") motion.point = [a, b];
  else { motion[kind][0] += a; motion[kind][1] += b; }
  if (!scheduled) { scheduled = true; requestAnimationFrame(flushMotion); }
}
function flushMotion() {
  scheduled = false;
  if (motion.point) { sendPoint(...motion.point); motion.point = null; }
  for (const kind of ["move", "scroll"]) {
    const [dx, dy] = motion[kind].map(Math.trunc);
    if (dx || dy) {
      motion[kind][0] -= dx; motion[kind][1] -= dy;
      send({ cmd: kind, dx, dy });
    }
  }
}
const button = (name, action) => { flushMotion(); send({ cmd: "button", button: name, action }); };

// --- Écran en direct -------------------------------------------------------

// zoom : « fill » (agrandi pour remplir), « whole » (tout le bureau), « free » (réglé avec
// deux doigts) ou « auto » : agrandi téléphone debout, entier téléphone couché. width : largeur affichée de l'image entière.
const view = {
  on: localStorage.getItem("screen") !== "off", sharp: localStorage.getItem("sharp") === "on",
  mouse: localStorage.getItem("mouse") === "on", zoom: "auto",
  monitor: 0, width: 0, x: 0, y: 0, cursor: null,
};
const canvas = $("canvas"), painter = canvas.getContext("2d");
canvas.width = 0; // vide tant qu'aucune image n'est arrivée
const opened = name => document.body.classList.contains(name);
let screenSocket, screenRetry;

function fit() {
  const box = $("screen"), w = box.clientWidth, h = box.clientHeight;
  if (!canvas.width || !w || !h) return null;
  const ratio = canvas.width / canvas.height, whole = Math.min(w, h * ratio);
  // Clavier ou options ouverts, la place manque : on garde la taille du texte plutôt que de tout réduire.
  if (view.zoom !== "free" && !((opened("with-keys") || !$("extras").hidden) && view.width))
    view.width = (view.zoom === "auto" ? h * ratio > w && !opened("theatre") : view.zoom === "fill")
      ? Math.min(Math.max(w, h * ratio), whole * 3.5) : whole;
  view.width = Math.min(whole * 8, Math.max(whole, view.width));
  const cw = view.width, ch = cw / ratio;
  // Centré s'il y a de la place, sinon bloqué aux bords de l'image.
  view.x = cw <= w ? (w - cw) / 2 : Math.min(0, Math.max(w - cw, view.x));
  view.y = ch <= h ? (h - ch) / 2 : Math.min(0, Math.max(h - ch, view.y));
  return { cw, ch, w, h, whole };
}
function layout() {
  const size = fit();
  if (!size) return;
  canvas.style.transform = `translate(${view.x}px,${view.y}px) scale(${size.cw / canvas.width})`;
  $("cursor").hidden = !view.cursor;
  if (view.cursor) $("cursor").style.transform = `translate(${view.x + view.cursor[0] * size.cw}px,${view.y + view.cursor[1] * size.ch}px)`;
  const enlarged = size.cw > size.whole + 1;
  $("zoom").hidden = !view.on || opened("theatre");
  $("zoom").textContent = enlarged ? "Tout voir" : "Agrandir";
}
/** Déplace l'image pour garder la flèche visible. À « edge » = 0.5, elle est centrée. */
function follow(edge) {
  const size = fit();
  if (!size || !view.cursor) return;
  for (const [axis, length, room, at] of [["x", size.cw, size.w, view.cursor[0]], ["y", size.ch, size.h, view.cursor[1]]]) {
    if (length <= room) continue;
    const spot = view[axis] + at * length;
    view[axis] += Math.min(room * (1 - edge), Math.max(room * edge, spot)) - spot;
  }
  layout();
}
function locate(clientX, clientY) {
  const box = $("screen").getBoundingClientRect(), size = fit();
  if (!size) return null;
  const x = (clientX - box.left - view.x) / size.cw, y = (clientY - box.top - view.y) / size.ch;
  return [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
}
function sendPoint(clientX, clientY) {
  const spot = locate(clientX, clientY);
  if (spot) send({ cmd: "point", monitor: view.monitor, x: spot[0], y: spot[1] });
}

function askFrame(ws) {
  if (ws !== screenSocket || ws.readyState !== WebSocket.OPEN) return;
  // Paliers de 160 pixels, pour ne pas refaire l'image entière au moindre changement de zoom.
  const needed = Math.ceil((view.width || $("screen").clientWidth) * devicePixelRatio / 160) * 160;
  const width = view.sharp ? Math.min(2560, Math.max(1280, needed)) : Math.min(1440, Math.max(960, needed));
  ws.send(JSON.stringify({ monitor: view.monitor, width, quality: view.sharp ? 70 : 45 }));
}

function updateScreen() {
  clearTimeout(screenRetry);
  const wanted = view.on && tab === "control" && !document.hidden && socket?.readyState === WebSocket.OPEN;
  $("screen").classList.toggle("off", !view.on);
  $("show").setAttribute("aria-pressed", !view.on);
  $("mouse").setAttribute("aria-pressed", view.mouse || !view.on);
  $("mouse").disabled = !view.on;
  if (!view.on) { view.cursor = null; $("cursor").hidden = $("zoom").hidden = true; $("notice").hidden = false; $("notice").textContent = "Image masquée. Glisse ici pour bouger la souris, touche pour cliquer."; }
  $("sharp").setAttribute("aria-pressed", view.sharp);
  $("sharp").disabled = $("theatre").disabled = !view.on;
  if (!wanted) { const old = screenSocket; screenSocket = null; old?.close(); return; }
  if (screenSocket) return;
  const ws = screenSocket = new WebSocket(liveUrl("/screen"));
  ws.binaryType = "arraybuffer";
  ws.onopen = () => { ws.send(JSON.stringify({ token })); askFrame(ws); };
  ws.onmessage = async event => {
    if (typeof event.data === "string") {
      $("notice").textContent = "Écran indisponible : le PC est verrouillé ou affiche une demande administrateur.";
      $("notice").hidden = false;
      return askFrame(ws);
    }
    const head = new DataView(event.data), cx = head.getUint16(0), cy = head.getUint16(2);
    if (event.data.byteLength > 4) {
      try {
        const image = await createImageBitmap(new Blob([new Uint8Array(event.data, 4)], { type: "image/jpeg" }));
        if (ws !== screenSocket) return image.close();
        if (canvas.width !== image.width || canvas.height !== image.height) { canvas.width = image.width; canvas.height = image.height; }
        painter.drawImage(image, 0, 0);
        image.close();
      } catch { /* image abîmée : la suivante la remplace */ }
    }
    $("notice").hidden = true;
    const before = view.cursor, first = !view.width;
    view.cursor = cx === 65535 ? null : [cx / 65534, cy / 65534];
    layout();
    const moved = view.cursor && (before?.[0] !== view.cursor[0] || before?.[1] !== view.cursor[1]);
    if (first) follow(.5); else if (view.mouse && moved) follow(.25);
    askFrame(ws);
  };
  ws.onclose = () => {
    if (ws !== screenSocket) return;
    screenSocket = null;
    screenRetry = setTimeout(updateScreen, 1500);
  };
}

$("show").onclick = () => { view.on = !view.on; localStorage.setItem("screen", view.on ? "on" : "off"); closeExtras(); if (view.on) $("notice").textContent = "Connexion à l'écran…"; updateScreen(); };
$("sharp").onclick = () => { view.sharp = !view.sharp; localStorage.setItem("sharp", view.sharp ? "on" : "off"); closeExtras(); updateScreen(); };
$("monitor").onclick = () => { view.monitor = (view.monitor + 1) % (state.monitors || 1); view.width = 0; $("monitor").textContent = `Écran ${view.monitor + 1}`; closeExtras(); };
$("zoom").onclick = () => {
  const size = fit();
  view.zoom = size && size.cw > size.whole + 1 ? "whole" : "fill";
  view.width = 0;
  layout(); follow(.5);
};

let tipTimer;
function tip(text) {
  $("tip").textContent = text;
  $("tip").hidden = false;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => { $("tip").hidden = true; }, 6000);
}
const explain = () => tip(view.mouse
  ? "Glisse pour bouger la flèche, touche pour cliquer. Deux doigts : défiler ou zoomer. Appui long : clic droit."
  : "Touche pour cliquer, glisse pour faire défiler. Deux doigts : zoomer. Appui long : clic droit.");
$("mouse").onclick = () => {
  view.mouse = !view.mouse;
  localStorage.setItem("mouse", view.mouse ? "on" : "off");
  updateScreen(); explain();
  if (view.mouse) follow(.5);
};

function closeExtras() { $("extras").hidden = true; $("extras-toggle").setAttribute("aria-pressed", "false"); }
function setKeys(on) {
  document.body.classList.toggle("with-keys", on);
  $("keys-toggle").setAttribute("aria-pressed", on);
  closeExtras();
  $("tip").hidden = true;
  if (on) $("typing").focus(); else { $("typing").blur(); resetTyping(); clearMods(); }
}
$("keys-toggle").onclick = $("theatre-keys").onclick = () => setKeys(!opened("with-keys"));
$("extras-toggle").onclick = () => {
  const show = $("extras").hidden;
  if (show) setKeys(false);
  $("extras").hidden = !show;
  $("extras-toggle").setAttribute("aria-pressed", show);
};
for (const key of $("extras").querySelectorAll("[data-key]")) key.addEventListener("click", closeExtras);

/** Montre l'écran du PC après avoir choisi une fenêtre ou une application. */
function showPc() { if (view.on) go("control"); }

function setTheatre(on) {
  document.body.classList.toggle("theatre", on);
  setKeys(false);
  view.width = 0; view.zoom = "auto";
  layout();
}
$("theatre").onclick = async () => {
  setTheatre(true);
  try { await document.documentElement.requestFullscreen(); await screen.orientation.lock("landscape"); } catch { /* absent sur iPhone */ }
};
$("leave").onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); setTheatre(false); };
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && opened("theatre")) setTheatre(false); });
{
  let height = 0, width = 0;
  new ResizeObserver(() => {
    const now = $("screen").clientHeight, changed = now && now !== height;
    if (now && $("screen").clientWidth !== width) { view.zoom = "auto"; view.width = 0; width = $("screen").clientWidth; } // téléphone tourné
    height = now;
    layout();
    if (changed) follow(opened("with-keys") || !$("extras").hidden ? .5 : .15);
  }).observe($("screen"));
}

{
  // Les mêmes gestes dans les deux modes. Toucher : clic. Appui long : clic droit.
  // Appui long puis glisser : déplacer. Glisser : défiler, ou bouger la flèche en mode souris.
  // Glisser sur le côté fait passer d'un bord à l'autre de l'écran agrandi.
  const box = $("screen"), fingers = new Map();
  let mode = null, start, hold, lastTap = { time: 0, at: [0, 0] }, pinch;
  const near = (a, b, limit) => Math.hypot(a[0] - b[0], a[1] - b[1]) < limit;
  const byMouse = () => view.mouse || !view.on;
  const aim = at => { if (!byMouse()) sendPoint(...at); };
  const pinchState = () => {
    const [a, b] = [...fingers.values()], r = box.getBoundingClientRect();
    return { gap: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, x: (a[0] + b[0]) / 2 - r.left, y: (a[1] + b[1]) / 2 - r.top };
  };
  const moveBy = (dx, dy) => {
    const speed = 1.5 + Math.min(2, Math.hypot(dx, dy) / 12);
    queue("move", dx * speed, dy * speed);
  };
  box.onpointerdown = event => {
    if (event.target === $("zoom")) return;
    box.setPointerCapture(event.pointerId);
    $("tip").hidden = true;
    closeExtras();
    const at = [event.clientX, event.clientY];
    fingers.set(event.pointerId, at);
    clearTimeout(hold);
    if (fingers.size === 1) {
      mode = "touch"; start = at;
      hold = setTimeout(() => { if (mode === "touch") { mode = "held"; buzz(); } }, 450);
    } else if (fingers.size === 2) {
      if (mode === "drag") button("left", "up");
      pinch = pinchState();
      mode = byMouse() ? "two" : "pinch";
    }
  };
  box.onpointermove = event => {
    const before = fingers.get(event.pointerId);
    if (!before) return;
    const at = [event.clientX, event.clientY], dx = at[0] - before[0], dy = at[1] - before[1];
    fingers.set(event.pointerId, at);
    if (fingers.size === 2 && mode === "two") {
      // Doigts qui s'écartent : zoomer. Doigts qui avancent ensemble : défiler.
      const now = pinchState();
      if (view.on && Math.abs(now.gap - pinch.gap) > 28) { mode = "pinch"; pinch = now; }
      else if (Math.hypot(now.x - pinch.x, now.y - pinch.y) > 12) mode = "wheel";
      return;
    }
    if (mode === "wheel") return queue("scroll", -dx * 1.5, dy * 1.5);
    if (mode === "pinch" && fingers.size === 2) {
      const now = pinchState(), size = fit();
      if (!size) return;
      const width = Math.min(size.whole * 8, Math.max(size.whole, view.width * now.gap / pinch.gap)), ratio = width / view.width;
      view.x = now.x - (pinch.x - view.x) * ratio;
      view.y = now.y - (pinch.y - view.y) * ratio;
      view.zoom = "free"; view.width = width; pinch = now;
      return layout();
    }
    if ((mode === "touch" || mode === "held") && !near(at, start, byMouse() ? 5 : 10)) {
      clearTimeout(hold);
      if (mode === "held") { aim(start); mode = "drag"; button("left", "down"); }
      else if (byMouse()) mode = "move";
      else {
        const size = fit(), sideways = Math.abs(at[0] - start[0]) > Math.abs(at[1] - start[1]);
        mode = sideways && size && size.cw > size.w + 1 ? "pan" : "scroll";
        if (mode === "scroll") aim(start);
      }
    }
    if (mode === "move" || (mode === "drag" && byMouse())) moveBy(dx, dy);
    else if (mode === "drag") queue("point", ...at);
    else if (mode === "scroll") queue("scroll", -dx * 3, dy * 3);
    else if (mode === "pan") { view.x += dx * 1.3; layout(); }
  };
  box.onpointerup = box.onpointercancel = event => {
    if (!fingers.delete(event.pointerId)) return;
    clearTimeout(hold);
    const done = event.type === "pointerup";
    if (mode === "drag") button("left", "up");
    else if (mode === "two" && done) { buzz(); button("right", "click"); }
    else if (mode === "held" && done) { aim(start); button("right", "click"); }
    else if (mode === "touch" && done) {
      // Deuxième toucher rapproché : même point exact, pour que Windows voie un double-clic.
      const again = event.timeStamp - lastTap.time < 400 && near(start, lastTap.at, 24);
      if (!again) { aim(start); lastTap.at = start; }
      lastTap.time = event.timeStamp;
      buzz(); button("left", "click");
    }
    mode = null;
  };
  box.oncontextmenu = event => event.preventDefault();
}

// --- Liaison avec le PC ----------------------------------------------------

function liveUrl(path) { return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`; }

function render(next) {
  state = next;
  $("message").hidden = true;
  $("main").hidden = $("nav").hidden = false;
  $("pc").textContent = state.pc;
  $("power").hidden = !state.power;
  if (state.power) $("power").firstElementChild.textContent = `${state.power.action === "restart" ? "Redémarrage" : "Arrêt"} dans moins de 30 secondes`;
  renderUpdate($("update"), state.update, action => send({ cmd: "update", action }));
  const available = state.update.state === "available";
  document.querySelector('[data-go="pc"]').classList.toggle("news", available);
  $("update-hint").hidden = !available;
  $("update-hint").textContent = `Voir la version ${state.update.next}`;
  if (state.media) renderMedia(state);
  if (state.windows) renderWindows(state.windows);
  if ("status" in state) renderPc(state);
  if (state.monitors) {
    if (view.monitor >= state.monitors) view.monitor = 0;
    $("monitor").hidden = state.monitors < 2;
    $("monitor").textContent = `Écran ${view.monitor + 1}`;
  }
}

function connect() {
  clearTimeout(retry);
  if (!token || (socket && socket.readyState <= WebSocket.OPEN)) return;
  const ws = socket = new WebSocket(liveUrl("/live"));
  const giveUp = setTimeout(() => ws.close(), 5000);
  let ready = false;
  ws.onopen = () => ws.send(JSON.stringify({ token }));
  ws.onmessage = event => {
    clearTimeout(giveUp);
    const message = JSON.parse(event.data);
    if (message.type === "state") {
      render(message);
      if (!ready) { ready = true; setStatus("Connecté", false); go(tab); }
    }
    if (message.type === "refused") flash("Refusé par le PC");
    if (message.type === "apps") { apps = message.apps; renderApps(); }
    if (message.type === "clipboard") { $("clip").value = message.text; if (!message.text) flash("Pas de texte copié"); }
  };
  ws.onclose = event => {
    clearTimeout(giveUp);
    if (ws !== socket) return;
    updateScreen();
    if (event.code === 4401) {
      token = null;
      localStorage.removeItem("token");
      history.replaceState(null, "", "/");
      setStatus("Non associé", true);
      return showMessage("Ce téléphone n'est plus associé. Scanne à nouveau le QR code affiché sur le PC.");
    }
    setStatus("PC injoignable", true);
    retry = setTimeout(connect, 2000);
  };
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) connect(); updateScreen(); });

async function start() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.has("pair")) {
    history.replaceState(null, "", "/");
    const name = /iPhone/.test(navigator.userAgent) ? "iPhone" : IOS ? "iPad" : /Android/.test(navigator.userAgent) ? "Téléphone Android" : "Navigateur";
    try {
      const reply = await fetch("/api/pair", { method: "POST", body: JSON.stringify({ code: hash.get("pair"), name }) });
      if (reply.ok) localStorage.setItem("token", (await reply.json()).token);
      else if (!localStorage.getItem("token")) {
        setStatus("Non associé", true);
        return showMessage("Ce code a expiré ou a déjà servi. Scanne celui qui est affiché maintenant sur le PC.");
      }
    } catch {
      setStatus("PC injoignable", true);
      return showMessage("L'association a échoué. Vérifie que Tailscale est connecté sur le téléphone, puis scanne à nouveau le code.");
    }
  }
  token = localStorage.getItem("token") || hash.get("t");
  if (!token) {
    setStatus("Non associé", true);
    return showMessage("Ouvre Zapordi sur le PC et scanne le QR code avec ce téléphone.");
  }
  localStorage.setItem("token", token);
  // Sur iPhone, l'icône de l'écran d'accueil ne partage pas le stockage de Safari :
  // le jeton doit rester dans l'adresse enregistrée.
  if (IOS) history.replaceState(null, "", "/#t=" + token);
  const saved = sessionStorage.getItem("tab");
  if (document.querySelector(`[data-go="${saved}"]`)) tab = saved;
  connect();
}
window.addEventListener("hashchange", () => { if (location.hash.startsWith("#pair=")) location.reload(); });
start();
