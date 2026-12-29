// The whole app as one function: a web Request in, a web Response out.
// server.js runs it locally and api/index.js runs it on Vercel.
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { openDatabase } from "./db.js";
import { mixes, tracks, trackIds } from "./catalog.js";
import { hashPassword, verifyPassword, newToken, sha256 } from "./security.js";

const PAGES = { "/": "index", "/app": "app", "/terms": "terms", "/privacy": "privacy", "/cookies": "cookies" };
const TERMS_VERSION = "2026-12-29"; // change this whenever the terms change
const MINUTE = 60_000;
const SESSION_MS = 7 * 24 * 60 * MINUTE;
const MAX_PLAYLISTS = 100;
export const MAX_BODY = 10 * 1024;

class HttpError extends Error {
  constructor(status, message, headers = {}) { super(message); Object.assign(this, { status, headers }); }
}

// ---------- Input validation ----------
const text = (v) => (typeof v === "string" ? v : "");
function cleanName(value, label, max = 50) {
  const name = text(value).replace(/\p{C}/gu, "").trim();
  if (!name || name.length > max) throw new HttpError(400, `${label} must be 1 to ${max} characters.`);
  return name;
}
function cleanEmail(value) {
  const email = text(value).trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email.");
  return email;
}
function newPassword(value, email) {
  const password = text(value);
  if (password.length < 10 || password.length > 128) throw new HttpError(400, "Password must be 10 to 128 characters.");
  const lower = password.toLowerCase();
  if (new Set(lower).size < 5 || lower === email || /^(password|qwertyuiop|1234567890)\d*!*$/.test(lower))
    throw new HttpError(400, "That password is too easy to guess.");
  return password;
}
function validTrack(id) {
  if (!trackIds.has(Number(id))) throw new HttpError(404, "Track not found.");
  return Number(id);
}
async function readBody(request) {
  if (!/^application\/json\b/.test(request.headers.get("content-type") ?? "")) throw new HttpError(415, "Send JSON.");
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_BODY) throw new HttpError(413, "Request is too large.");
  let body;
  try { body = JSON.parse(Buffer.from(raw).toString()); } catch { throw new HttpError(400, "Invalid JSON."); }
  if (!body || typeof body !== "object") throw new HttpError(400, "Invalid JSON.");
  return body;
}
function checkOrigin(request, url) {
  let host;
  try { host = new URL(request.headers.get("origin")).host; } catch { /* missing or malformed */ }
  if (!host || host !== (request.headers.get("host") ?? url.host)) throw new HttpError(403, "Request blocked.");
}

export function createHandler({ dbUrl, dbToken, production = false, log = (entry) => console.log(JSON.stringify(entry)) }) {
  const db = openDatabase({ url: dbUrl, authToken: dbToken });
  const cookieName = production ? "__Host-session" : "session";

  const securityHeaders = {
    "Content-Security-Policy":
      "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; " +
      "connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cache-Control": "no-store",
    ...(production && { "Strict-Transport-Security": "max-age=31536000" }),
  };
  const respond = (status, body, headers) => new Response(body, { status, headers: { ...securityHeaders, ...headers } });
  const html = async (status, page) =>
    respond(status, await readFile(join(import.meta.dirname, "pages", `${page}.html`)), { "Content-Type": "text/html; charset=utf-8" });

  // ---------- Sessions ----------
  const cookie = (value, maxAge) =>
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${production ? "; Secure" : ""}`;
  const sessionToken = (request) =>
    (request.headers.get("cookie") ?? "").split(";").map((c) => c.trim())
      .find((c) => c.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);

  async function currentUser(request) {
    const token = sessionToken(request);
    if (!token) return;
    return db.get(`SELECT users.* FROM sessions JOIN users ON users.id = user_id
                   WHERE token_hash = ? AND expires_at > ?`, [sha256(token), Date.now()]);
  }
  // Returns the cookie, and the statement that stores the session for a user's email.
  function newSession(email) {
    const token = newToken();
    return {
      headers: { "Set-Cookie": cookie(token, SESSION_MS / 1000) },
      insert: ["INSERT INTO sessions SELECT ?, id, ? FROM users WHERE email = ?", [sha256(token), Date.now() + SESSION_MS, email]],
    };
  }

  // ---------- Rate limits, kept in the database so every server shares them ----------
  async function limit(...rules) {
    const now = Date.now();
    const results = await db.batch([
      ["DELETE FROM rate_limits WHERE reset_at <= ?", [now]],
      ...rules.map(([key, , windowMs]) => [
        `INSERT INTO rate_limits VALUES (?, 1, ?)
         ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count, reset_at`, [sha256(key), now + windowMs]]),
    ]);
    rules.forEach(([, max], i) => {
      const { count, reset_at } = results[i + 1].rows[0];
      if (count > max) throw new HttpError(429, "Too many attempts. Please wait and try again.",
        { "Retry-After": String(Math.ceil((reset_at - now) / 1000)) });
    });
  }
  async function confirmPassword(user, password) {
    await limit([`confirm:${user.id}`, 10, 15 * MINUTE]);
    if (!(await verifyPassword(text(password).slice(0, 128), user.password_hash)))
      throw new HttpError(403, "Your current password is incorrect.");
  }

  // ---------- Data access: every query is scoped to the signed-in user ----------
  async function savedMusic(user) {
    const [likes, rows] = await db.batch([
      ["SELECT track_id FROM likes WHERE user_id = ? ORDER BY rowid DESC", [user.id]],
      [`SELECT p.id, p.name, t.track_id FROM playlists p
        LEFT JOIN playlist_tracks t ON t.playlist_id = p.id WHERE p.user_id = ? ORDER BY p.id, t.rowid`, [user.id]],
    ], "read");
    const playlists = new Map();
    for (const { id, name, track_id } of rows.rows) {
      if (!playlists.has(id)) playlists.set(id, { id, name, trackIds: [] });
      if (track_id) playlists.get(id).trackIds.push(track_id);
    }
    return { likes: likes.rows.map((r) => r.track_id), playlists: [...playlists.values()] };
  }
  async function ownPlaylist(user, id) {
    const row = await db.get("SELECT id FROM playlists WHERE id = ? AND user_id = ?", [Number(id), user.id]);
    if (!row) throw new HttpError(404, "Playlist not found.");
    return row.id;
  }

  // ---------- API: handlers return a body, or [body, headers] ----------
  const ok = { ok: true };
  const publicRoutes = [
    ["GET", /^\/api\/health$/, async () => { await db.get("SELECT 1"); return ok; }],
    ["POST", /^\/api\/signup$/, async ({ request, ip }) => {
      await limit([`signup:${ip}`, 10, 60 * MINUTE]);
      const body = await readBody(request);
      const name = cleanName(body.name, "Name");
      const email = cleanEmail(body.email);
      const password = newPassword(body.password, email);
      if (body.age !== true) throw new HttpError(400, "You must be 16 or older to use Allhours.");
      if (body.terms !== true) throw new HttpError(400, "Please agree to the terms of service.");
      const session = newSession(email);
      const now = Date.now();
      try {
        // If the email is taken, the first insert fails and nothing after it runs.
        await db.batch([
          ["INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)", [name, email, await hashPassword(password), now]],
          ["INSERT INTO consents SELECT id, ?, ? FROM users WHERE email = ?", [TERMS_VERSION, now, email]],
          session.insert,
        ]);
      } catch (error) {
        if (!/UNIQUE/i.test(error.message)) throw error;
        throw new HttpError(409, "That email can't be used. Try logging in instead.");
      }
      return [ok, session.headers];
    }],
    ["POST", /^\/api\/login$/, async ({ request, ip }) => {
      const body = await readBody(request);
      const email = text(body.email).trim().toLowerCase().slice(0, 254);
      const pair = `login:${ip}:${email}`;
      await limit([`login-ip:${ip}`, 50, 15 * MINUTE], [pair, 8, 15 * MINUTE], [`login-email:${email}`, 100, 15 * MINUTE]);
      const user = await db.get("SELECT password_hash FROM users WHERE email = ?", [email]);
      if (!(await verifyPassword(text(body.password).slice(0, 128), user?.password_hash)))
        throw new HttpError(401, "Email or password is incorrect.");
      const session = newSession(email);
      await db.batch([
        ["DELETE FROM rate_limits WHERE key = ?", [sha256(pair)]],
        ["DELETE FROM sessions WHERE expires_at <= ?", [Date.now()]],
        session.insert,
      ]);
      return [ok, session.headers];
    }],
    ["POST", /^\/api\/logout$/, async ({ request }) => {
      const token = sessionToken(request);
      if (token) await db.run("DELETE FROM sessions WHERE token_hash = ?", [sha256(token)]);
      return [ok, { "Set-Cookie": cookie("", 0) }];
    }],
  ];

  const userRoutes = [
    ["GET", /^\/api\/library$/, async ({ user }) =>
      ({ user: { name: user.name, email: user.email }, mixes, tracks, ...(await savedMusic(user)) })],
    ["PUT", /^\/api\/likes\/(\d+)$/, async ({ user }, id) => {
      await db.run("INSERT OR IGNORE INTO likes VALUES (?, ?)", [user.id, validTrack(id)]);
      return ok;
    }],
    ["DELETE", /^\/api\/likes\/(\d+)$/, async ({ user }, id) => {
      await db.run("DELETE FROM likes WHERE user_id = ? AND track_id = ?", [user.id, validTrack(id)]);
      return ok;
    }],
    ["POST", /^\/api\/playlists$/, async ({ request, user }) => {
      const name = cleanName((await readBody(request)).name, "Playlist name");
      // Counting and inserting in one statement means parallel requests can't pass the cap.
      const { rows } = await db.run(`INSERT INTO playlists (user_id, name) SELECT ?, ?
        WHERE (SELECT count(*) FROM playlists WHERE user_id = ?) < ? RETURNING id`, [user.id, name, user.id, MAX_PLAYLISTS]);
      if (!rows.length) throw new HttpError(409, `You've reached ${MAX_PLAYLISTS} playlists.`);
      return { id: rows[0].id, name, trackIds: [] };
    }],
    ["DELETE", /^\/api\/playlists\/(\d+)$/, async ({ user }, id) => {
      const own = await ownPlaylist(user, id);
      await db.batch([["DELETE FROM playlist_tracks WHERE playlist_id = ?", [own]], ["DELETE FROM playlists WHERE id = ?", [own]]]);
      return ok;
    }],
    ["PUT", /^\/api\/playlists\/(\d+)\/tracks\/(\d+)$/, async ({ user }, id, track) => {
      await db.run("INSERT OR IGNORE INTO playlist_tracks VALUES (?, ?)", [await ownPlaylist(user, id), validTrack(track)]);
      return ok;
    }],
    ["DELETE", /^\/api\/playlists\/(\d+)\/tracks\/(\d+)$/, async ({ user }, id, track) => {
      await db.run("DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?", [await ownPlaylist(user, id), validTrack(track)]);
      return ok;
    }],
    ["POST", /^\/api\/password$/, async ({ request, user }) => {
      const body = await readBody(request);
      await confirmPassword(user, body.current);
      const hash = await hashPassword(newPassword(body.password, user.email));
      const session = newSession(user.email);
      await db.batch([
        ["UPDATE users SET password_hash = ? WHERE id = ?", [hash, user.id]],
        ["DELETE FROM sessions WHERE user_id = ?", [user.id]], // signs out every other device
        session.insert,
      ]);
      return [ok, session.headers];
    }],
    ["GET", /^\/api\/account\/export$/, async ({ user }) => {
      const { rows } = await db.run("SELECT terms_version, accepted_at FROM consents WHERE user_id = ?", [user.id]);
      const { likes, playlists } = await savedMusic(user);
      const named = (id) => { const t = tracks.find((x) => x.id === id); return `${t.title} by ${t.artist}`; };
      return [{
        name: user.name, email: user.email, joined: new Date(user.created_at).toISOString(),
        termsAccepted: rows.map((r) => ({ version: r.terms_version, at: new Date(r.accepted_at).toISOString() })),
        likedSongs: likes.map(named),
        playlists: playlists.map((p) => ({ name: p.name, songs: p.trackIds.map(named) })),
      }, { "Content-Disposition": 'attachment; filename="allhours-data.json"' }];
    }],
    ["POST", /^\/api\/account\/delete$/, async ({ request, user }) => {
      await confirmPassword(user, (await readBody(request)).current);
      await db.batch([
        ["DELETE FROM playlist_tracks WHERE playlist_id IN (SELECT id FROM playlists WHERE user_id = ?)", [user.id]],
        ...["playlists", "likes", "consents", "sessions"].map((table) => [`DELETE FROM ${table} WHERE user_id = ?`, [user.id]]),
        ["DELETE FROM users WHERE id = ?", [user.id]],
      ]);
      return [ok, { "Set-Cookie": cookie("", 0) }];
    }],
  ];

  const find = (routes, method, path) => {
    for (const [verb, pattern, run] of routes) {
      const match = verb === method && pattern.exec(path);
      if (match) return (context) => run(context, ...match.slice(1));
    }
  };
  async function handleApi(request, url, ip) {
    if (request.method !== "GET") checkOrigin(request, url);
    const open = find(publicRoutes, request.method, url.pathname);
    if (open) return open({ request, ip });
    const user = await currentUser(request);
    if (!user) throw new HttpError(401, "Please log in.");
    const route = find(userRoutes, request.method, url.pathname);
    if (!route) throw new HttpError(404, "Not found.");
    return route({ request, user });
  }

  async function handle(request, ip) {
    const url = new URL(request.url);
    const path = url.pathname;
    const isApi = path.startsWith("/api/");
    const id = randomUUID();
    const started = Date.now();
    let response;
    try {
      if (isApi) {
        const result = await handleApi(request, url, ip);
        const [body, headers] = Array.isArray(result) ? result : [result, {}];
        response = respond(200, JSON.stringify(body), { "Content-Type": "application/json; charset=utf-8", ...headers });
      } else if (request.method !== "GET" && request.method !== "HEAD") {
        throw new HttpError(405, "Method not allowed.", { Allow: "GET, HEAD" });
      } else if (!Object.hasOwn(PAGES, path)) {
        response = await html(404, "404");
      } else {
        const gated = path === "/" || path === "/app";
        const signedIn = gated && Boolean(await currentUser(request));
        response = gated && signedIn !== (path === "/app")
          ? respond(302, null, { Location: signedIn ? "/app" : "/" })
          : await html(200, PAGES[path]);
      }
    } catch (error) {
      const known = error instanceof HttpError;
      if (!known) log({ level: "error", id, path, error: error.stack }); // details stay in the server log
      response = respond(known ? error.status : 500,
        JSON.stringify({ error: known ? error.message : `Something went wrong. Reference: ${id.slice(0, 8)}` }),
        { "Content-Type": "application/json; charset=utf-8", ...(known && error.headers) });
    }
    // No names, emails or addresses are logged.
    if (isApi) log({ level: "info", id, method: request.method, path, status: response.status, ms: Date.now() - started });
    return response;
  }
  return { handle, close: db.close };
}
