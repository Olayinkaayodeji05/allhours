import { Synth } from "/audio.js";

const $ = (id) => document.getElementById(id);
const view = $("view");

// ---------- Building elements ----------
// Text always goes in as text, never as HTML, so a playlist name can't inject code.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat().filter((c) => c !== undefined && c !== false));
  return el;
}
function s(tag, props, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(props)) el.setAttribute(key, value);
  el.append(...children);
  return el;
}
const ICONS = {
  home: "M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2 2M16.4 16.4l2 2M5.6 18.4l2-2M16.4 7.6l2-2M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 21 21",
  library: "M4 6h16M4 12h16M4 18h9",
  user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c1-4 4-6 8-6s7 2 8 6",
  heart: "M12 20S4 15 4 9.200a4.200 4.200 0 0 1 8-1.700 4.200 4.200 0 0 1 8 1.700C20 15 12 20 12 20z",
  plus: "M12 5v14M5 12h14",
  remove: "M6 6l12 12M18 6 6 18",
  shuffle: "M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3",
  repeat: "M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3",
  volume: "M4 10v4h4l5 4V6L8 10zM16.500 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11",
  play: "M8 5l11 7-11 7z",
  pause: "M7 5h3v14H7zM14 5h3v14h-3z",
  next: "M6 5l9 7-9 7zM18 5v14",
  prev: "M18 5l-9 7 9 7zM6 5v14",
};
const SOLID = new Set(["play", "pause", "next", "prev"]);
function setIcon(el, name) {
  if (el.dataset.drawn === name) return;
  el.dataset.icon = el.dataset.drawn = name;
  el.querySelector(".icon")?.remove();
  el.prepend(s("svg", { class: `icon${SOLID.has(name) ? " solid" : ""}`, viewBox: "0 0 24 24", "aria-hidden": "true" }, s("path", { d: ICONS[name] })));
}
function iconButton(icon, label, onclick, props = {}) {
  const button = h("button", { type: "button", class: "icon-btn", "aria-label": label, onclick, ...props });
  setIcon(button, icon);
  return button;
}
// Each cover is a small sun: high at midday, low at night, with rays from the seed.
function cover(mix, seed = 0) {
  const middle = [2.5, 7, 10.5, 14.5, 19, 22.5][lib.mixes.indexOf(mix)];
  const y = 88 - 50 * Math.sin((Math.PI * middle) / 24);
  const svg = s("svg", { class: "cover", viewBox: "0 0 100 100", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true" },
    s("rect", { x: -100, y: -100, width: 300, height: 300, fill: mix.bg }));
  for (let i = 0; i < 28; i++) {
    const ray = 25 + 9 + 8 * Math.sin(i * 1.3 + seed) + 7 * Math.sin(i * 2.9 + seed * 2);
    svg.append(s("line", { x1: 0, x2: 0, y1: 25, y2: Math.max(28, ray), stroke: mix.fg, "stroke-width": 2.6, "stroke-linecap": "round", opacity: 0.75, transform: `translate(50 ${y}) rotate(${(i * 360) / 28})` }));
  }
  svg.append(s("circle", { cx: 50, cy: y, r: 18, fill: mix.fg }));
  return svg;
}

// ---------- Server ----------
async function api(method, path, body) {
  const send = () => fetch(`/api${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  // Everything except POST is safe to repeat, so try once more after a short pause.
  const retry = async (error) => {
    if (method === "POST") throw error;
    await new Promise((done) => setTimeout(done, 600 + Math.random() * 400));
    return send();
  };
  const response = await send().catch(retry).catch(() => { throw new Error("Can't reach the server. Check your connection."); });
  if (response.status === 401) { location.assign("/"); throw new Error("Please log in."); }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
let toastTimer;
function toast(message) {
  $("toast").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").textContent = ""), 3500);
}
const guard = (action) => async (...args) => {
  try { await action(...args); } catch (error) { toast(error.message); }
};

let lib;
const trackById = (id) => lib.tracks.find((t) => t.id === id);
const mixById = (id) => lib.mixes.find((m) => m.id === id);
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const count = (n) => `${n} ${n === 1 ? "song" : "songs"}`;

// ---------- Player ----------
const synth = new Synth();
let queue = [], order = [], at = 0, shuffle = false, repeat = "off", seeking = false;

const current = () => synth.track;
const sameQueue = (ids) => ids.length === queue.length && ids.every((id, i) => id === queue[i]);

function buildOrder(first) {
  order = [...queue];
  if (shuffle) {
    order = order.filter((id) => id !== first);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    order.unshift(first);
  }
  at = order.indexOf(first);
}
function startAt(index) {
  at = index;
  synth.load(trackById(order[at]));
  synth.play();
  sync();
}
function playFrom(ids, id = shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0]) {
  queue = [...ids];
  buildOrder(id);
  startAt(at);
}
function toggle() {
  if (!current()) return;
  synth.playing ? synth.pause() : synth.play();
  sync();
}
function step(direction, automatic = false) {
  if (!current()) return;
  if (automatic && repeat === "one") return startAt(at);
  if (direction < 0 && synth.position > 3) { synth.seek(0); return progress(); }
  const index = at + direction;
  if (index >= 0 && index < order.length) return startAt(index);
  if (repeat !== "off" || !automatic) return startAt(direction > 0 ? 0 : order.length - 1);
  synth.load(current()); // end of the queue: stop, ready to play again
  sync();
}
synth.onend = () => step(1, true);

function progress() {
  if (!current()) return;
  if (!seeking) $("seek").value = synth.position;
  const shown = seeking ? Number($("seek").value) : synth.position;
  $("elapsed").textContent = clock(shown);
  $("seek").setAttribute("aria-valuetext", `${clock(shown)} of ${clock(current().seconds)}`);
}
setInterval(progress, 250);

// Brings every play and like button on screen in line with the current state.
function sync() {
  const track = current();
  $("player").hidden = !track;
  if (track) {
    $("now-title").textContent = track.title;
    $("now-artist").textContent = track.artist;
    $("now-cover").replaceChildren(cover(mixById(track.mixId), track.seed));
    $("length").textContent = clock(track.seconds);
    $("seek").max = track.seconds;
    $("now-like").setAttribute("aria-pressed", lib.likes.includes(track.id));
    setIcon($("toggle"), synth.playing ? "pause" : "play");
    $("toggle").setAttribute("aria-label", synth.playing ? "Pause" : "Play");
    document.title = synth.playing ? `${track.title} by ${track.artist}` : "Allhours";
    progress();
  }
  for (const row of view.querySelectorAll(".track")) {
    const mine = track?.id === Number(row.dataset.id);
    const on = mine && synth.playing;
    const { title } = trackById(Number(row.dataset.id));
    row.classList.toggle("current", mine);
    const [play, like] = [row.querySelector(".play"), row.querySelector(".like")];
    setIcon(play, on ? "pause" : "play");
    play.setAttribute("aria-label", `${on ? "Pause" : "Play"} ${title}`);
    like.setAttribute("aria-pressed", lib.likes.includes(Number(row.dataset.id)));
  }
  for (const button of view.querySelectorAll(".play-all")) {
    const on = synth.playing && sameQueue(button.dataset.ids.split(",").map(Number));
    setIcon(button, on ? "pause" : "play");
    button.querySelector("span").textContent = on ? "Pause" : "Play";
  }
}

$("toggle").onclick = toggle;
$("next").onclick = () => step(1);
$("prev").onclick = () => step(-1);
$("shuffle").onclick = () => {
  shuffle = !shuffle;
  $("shuffle").setAttribute("aria-pressed", shuffle);
  buildOrder(current().id);
};
$("repeat").onclick = () => {
  repeat = { off: "all", all: "one", one: "off" }[repeat];
  $("repeat").dataset.mode = repeat;
  $("repeat").setAttribute("aria-pressed", repeat !== "off");
  $("repeat").setAttribute("aria-label", `Repeat: ${repeat}`);
};
$("seek").oninput = () => { seeking = true; progress(); };
$("seek").onchange = () => { seeking = false; synth.seek(Number($("seek").value)); progress(); };
$("volume").oninput = () => (synth.volume = $("volume").value / 100);
$("now-like").onclick = () => toggleLike(current().id);
document.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.target.closest("button, input, a, dialog")) return;
  event.preventDefault();
  toggle();
});

// ---------- Likes and playlists ----------
const toggleLike = guard(async (id) => {
  const liked = lib.likes.includes(id);
  await api(liked ? "DELETE" : "PUT", `/likes/${id}`);
  lib.likes = liked ? lib.likes.filter((x) => x !== id) : [id, ...lib.likes];
  if (location.hash === "#liked") render(); else sync();
});
async function setInPlaylist(list, id, include) {
  await api(include ? "PUT" : "DELETE", `/playlists/${list.id}/tracks/${id}`);
  list.trackIds = include ? [...list.trackIds, id] : list.trackIds.filter((x) => x !== id);
}

let picking; // the song being filed, or undefined when only making a playlist
function openPicker(id) {
  picking = id;
  $("picker-title").textContent = id ? `Add “${trackById(id).title}” to a playlist` : "New playlist";
  $("picker-close").textContent = id ? "Done" : "Cancel";
  $("picker-name").value = "";
  drawPicker();
  $("picker").showModal();
  if (!id) $("picker-name").focus();
}
function drawPicker() {
  $("picker-lists").replaceChildren(...(picking ? lib.playlists : []).map((list) => {
    const box = h("input", { type: "checkbox" });
    box.checked = list.trackIds.includes(picking);
    box.onchange = async () => {
      box.disabled = true;
      try { await setInPlaylist(list, picking, box.checked); }
      catch (error) { box.checked = !box.checked; toast(error.message); }
      box.disabled = false;
    };
    return h("label", {}, box, list.name);
  }));
}
$("picker-form").onsubmit = guard(async (event) => {
  event.preventDefault();
  const send = event.submitter ?? $("picker-form").querySelector("button");
  if (send.disabled) return;
  send.disabled = true; // a double click must not make two playlists
  const list = await api("POST", "/playlists", { name: $("picker-name").value }).finally(() => (send.disabled = false));
  lib.playlists.push(list);
  if (picking) {
    await setInPlaylist(list, picking, true);
    $("picker-name").value = "";
    drawPicker();
  } else {
    $("picker").close();
    location.hash = `playlist/${list.id}`;
  }
});
$("picker-close").onclick = () => $("picker").close();
$("picker").onclose = () => render(false);
$("side-new").onclick = () => openPicker();

// ---------- Shared pieces ----------
function trackList(ids, playlist) {
  return h("ol", {}, ids.map((id) => {
    const track = trackById(id);
    const mix = mixById(track.mixId);
    return h("li", { class: "track", "data-id": id },
      iconButton("play", `Play ${track.title}`, () =>
        current()?.id === id && sameQueue(ids) ? toggle() : playFrom(ids, id), { class: "icon-btn play" }),
      cover(mix, track.seed),
      h("div", {}, h("span", { class: "title" }, track.title), h("span", { class: "by" }, track.artist)),
      h("a", { class: "from", href: `#mix/${mix.id}` }, mix.name),
      h("span", { class: "time" }, clock(track.seconds)),
      h("div", { class: "tools" },
        iconButton("heart", `Like ${track.title}`, () => toggleLike(id), { class: "icon-btn like", "aria-pressed": "false" }),
        playlist
          ? iconButton("remove", `Remove ${track.title} from this playlist`, guard(async () => {
              await setInPlaylist(playlist, id, false);
              render();
            }))
          : iconButton("plus", `Add ${track.title} to a playlist`, () => openPicker(id))));
  }));
}
const playAll = (ids) => h("button", {
  type: "button", class: "btn primary play-all", "data-ids": ids.join(","), "data-icon": "play",
  onclick: () => (sameQueue(ids) && current() ? toggle() : playFrom(ids)),
}, h("span", {}, "Play"));

function paint(el, mix) {
  el.style.background = mix.bg;
  el.style.color = mix.text;
  return el;
}
const title = (text) => h("h1", { tabindex: "-1" }, text);
const section = (heading, ...content) => h("section", { class: "section" }, h("h2", {}, heading), ...content);

// ---------- Pages ----------
const pages = {
  home() {
    const hour = new Date().getHours();
    const index = lib.mixes.findLastIndex((m) => m.start <= hour);
    const mix = lib.mixes[index];
    const upNext = lib.mixes[(index + 1) % lib.mixes.length];
    const greeting = hour < 5 ? "Still up" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
    return [
      title(`${greeting}, ${lib.user.name}`),
      paint(h("section", { class: "hero" },
        h("div", { class: "hero-text" },
          h("p", {}, `Playing for you now, ${mix.hours}`),
          h("a", { class: "hero-name", href: `#mix/${mix.id}` }, mix.name),
          h("p", {}, mix.blurb),
          h("div", { class: "actions" }, playAll(mix.trackIds))),
        cover(mix)), mix),
      section("The whole day", h("nav", { class: "day", "aria-label": "Mixes by time of day" }, lib.mixes.map((m) =>
        paint(h("a", { href: `#mix/${m.id}` }, h("strong", {}, m.name), h("span", {}, m.hours)), m)))),
      section(`In ${mix.name}`, trackList(mix.trackIds)),
      section(`Coming up: ${upNext.name}`, trackList(upNext.trackIds)),
    ];
  },
  search() {
    const results = h("div", { "aria-live": "polite" });
    const input = h("input", { type: "search", id: "q", autocomplete: "off", maxlength: "60" });
    const update = () => {
      const q = input.value.trim().toLowerCase();
      const ids = lib.tracks.filter((t) => `${t.title} ${t.artist} ${mixById(t.mixId).name}`.toLowerCase().includes(q)).map((t) => t.id);
      results.replaceChildren(ids.length ? trackList(ids) : h("p", {}, `Nothing matches “${input.value.trim()}”. Try a shorter word or an artist's name.`));
      sync();
    };
    input.oninput = update;
    update();
    return [title("Search"), h("div", { class: "search-box" }, h("label", { for: "q" }, "Song, artist or mix"), input), results];
  },
  library() {
    return [
      title("Library"),
      h("div", { class: "actions" }, h("button", { type: "button", class: "btn", onclick: () => openPicker() }, "New playlist")),
      section("Your music", h("div", { class: "lists" },
        h("a", { href: "#liked" }, h("span", {}, h("strong", {}, "Liked songs"), h("span", { class: "muted" }, count(lib.likes.length)))),
        lib.playlists.map((p) => h("a", { href: `#playlist/${p.id}` }, h("span", {}, h("strong", {}, p.name), h("span", { class: "muted" }, count(p.trackIds.length))))))),
      section("All mixes", h("div", { class: "lists" }, lib.mixes.map((m) =>
        h("a", { href: `#mix/${m.id}` }, cover(m), h("span", {}, h("strong", {}, m.name), h("span", { class: "muted" }, m.hours)))))),
    ];
  },
  liked() {
    return [
      title("Liked songs"),
      lib.likes.length
        ? h("div", {}, h("div", { class: "actions" }, playAll(lib.likes)), h("div", { class: "section" }, trackList(lib.likes)))
        : h("p", {}, "Tap the heart on any song and it will be kept here."),
    ];
  },
  mix(id) {
    const mix = mixById(id);
    if (!mix) return pages.missing();
    return [
      h("header", { class: "page-head" }, cover(mix), h("div", {}, title(mix.name), h("p", {}, mix.blurb), h("p", { class: "muted" }, `${mix.hours}, ${count(mix.trackIds.length)}`))),
      playAll(mix.trackIds),
      h("div", { class: "section" }, trackList(mix.trackIds)),
    ];
  },
  playlist(id) {
    const list = lib.playlists.find((p) => p.id === Number(id));
    if (!list) return pages.missing();
    const remove = guard(async () => {
      if (!confirm(`Delete the playlist “${list.name}”?`)) return;
      await api("DELETE", `/playlists/${list.id}`);
      lib.playlists = lib.playlists.filter((p) => p !== list);
      location.hash = "library";
    });
    return [
      title(list.name),
      h("p", { class: "muted" }, count(list.trackIds.length)),
      h("div", { class: "actions" },
        list.trackIds.length > 0 && playAll(list.trackIds),
        h("button", { type: "button", class: "btn danger", onclick: remove }, "Delete playlist")),
      h("div", { class: "section" }, list.trackIds.length
        ? trackList(list.trackIds, list)
        : h("p", {}, "This playlist is empty. ", h("a", { href: "#search" }, "Find a song"), " and press + to add it.")),
    ];
  },
  account() {
    // Builds a form that reports its own errors.
    const form = (fields, button, danger, submit) => {
      const error = h("p", { class: "form-error", role: "alert" });
      const send = h("button", { type: "submit", class: `btn ${danger ? "danger" : "primary"}` }, button);
      const el = h("form", { class: "form", onsubmit: async (event) => {
        event.preventDefault();
        error.textContent = "";
        send.disabled = true;
        try { await submit(Object.fromEntries(new FormData(el))); el.reset(); } catch (e) { error.textContent = e.message; }
        send.disabled = false;
      } }, fields.map(([name, label, props]) => [
        h("label", { for: `${button}-${name}` }, label),
        h("input", { id: `${button}-${name}`, name, type: "password", required: true, maxlength: "128", ...props }),
      ]), send, error);
      return el;
    };
    return [
      title("Account"),
      h("p", {}, `Signed in as ${lib.user.name} (${lib.user.email})`),
      h("div", { class: "actions" }, h("button", { type: "button", class: "btn", onclick: guard(async () => {
        await api("POST", "/logout");
        location.assign("/");
      }) }, "Log out")),
      section("Change password", form([
        ["current", "Current password", { autocomplete: "current-password" }],
        ["password", "New password (10 characters or more)", { autocomplete: "new-password", minlength: "10" }],
      ], "Change password", false, async (data) => {
        await api("POST", "/password", data);
        toast("Password changed. Other devices are signed out.");
      })),
      section("Your data", h("p", {}, "Download everything Allhours stores about you as a JSON file."),
        h("div", { class: "actions" }, h("a", { class: "btn", href: "/api/account/export", download: "allhours-data.json" }, "Download my data"))),
      section("Delete account", h("p", {}, "This permanently removes your account, likes and playlists. It can't be undone."), form([
        ["current", "Current password", { autocomplete: "current-password" }],
      ], "Delete account", true, async (data) => {
        await api("POST", "/account/delete", data);
        location.assign("/");
      })),
      section("Legal and contact", h("nav", { class: "legal", "aria-label": "Legal and contact" },
        [["Terms", "/terms"], ["Privacy", "/privacy"], ["Cookies", "/cookies"], ["Contact", "/terms#contact"]].map(([text, href]) => h("a", { href }, text)))),
    ];
  },
  missing: () => [title("Page not found"), h("p", {}, h("a", { href: "#home" }, "Go to today's mixes"))],
};

function render(moveFocus = true) {
  const [name, id] = location.hash.slice(1).split("/");
  const page = !name ? "home" : Object.hasOwn(pages, name) ? name : "missing";
  // Leave the search page alone when a dialog closes, so the typed text survives.
  if (moveFocus || page !== "search") view.replaceChildren(...pages[page](id));
  for (const link of document.querySelectorAll(".nav a")) {
    const active = link.hash === `#${page}` || (link.hash === "#library" && ["liked", "playlist", "mix"].includes(page));
    link.toggleAttribute("aria-current", active);
    if (active) link.setAttribute("aria-current", "page");
  }
  $("side-playlists").replaceChildren(...[["Liked songs", "#liked"], ...lib.playlists.map((p) => [p.name, `#playlist/${p.id}`])]
    .map(([text, href]) => h("li", {}, h("a", { href, "aria-current": href === location.hash && "page" }, text))));
  sync();
  view.removeAttribute("aria-busy");
  if (moveFocus) { view.scrollTop = 0; view.querySelector("h1").focus({ preventScroll: true }); }
}

// ---------- Start ----------
$("skip").onclick = (event) => { event.preventDefault(); view.focus(); };
document.querySelectorAll("[data-icon]").forEach((el) => setIcon(el, el.dataset.icon));
try {
  lib = await api("GET", "/library");
  window.addEventListener("hashchange", () => render());
  render();
} catch (error) {
  view.replaceChildren(h("h1", {}, "Your music didn't load"), h("p", {}, error.message),
    h("button", { type: "button", class: "btn", onclick: () => location.reload() }, "Try again"));
}
