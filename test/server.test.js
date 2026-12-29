import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHandler } from "../handler.js";
import { createApp } from "../server.js";

const folder = mkdtempSync(join(tmpdir(), "allhours-test-"));
const dbUrl = pathToFileURL(join(folder, "test.db")).href;
const quiet = () => {};
// The tests call the app directly, as Vercel does. The local server gets its own test below.
const base = "http://allhours.test";
let app;
before(() => { app = createHandler({ dbUrl, log: quiet }); });
after(() => {
  app.close();
  try { rmSync(folder, { recursive: true, force: true }); } catch { /* Windows may still hold the file */ }
});

let nextIp = 1;
function client(ip = `10.0.0.${nextIp++}`) {
  let cookie = "";
  const call = async (method, path, body, headers = {}) => {
    const res = await app.handle(new Request(base + path, {
      method,
      headers: { Origin: base, Cookie: cookie, ...(body && { "Content-Type": "application/json" }), ...headers },
      body: body && (typeof body === "string" ? body : JSON.stringify(body)),
    }), ip);
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const raw = await res.text();
    let data; try { data = JSON.parse(raw); } catch { data = raw; }
    return { status: res.status, data, headers: res.headers };
  };
  return Object.assign(call, { cookie: () => cookie, use: (c) => (cookie = c) });
}
const password = "correct-horse-7";
const agreed = { age: true, terms: true };
async function member(email) {
  const c = client();
  const res = await c("POST", "/api/signup", { name: "Test", email, password, ...agreed });
  assert.equal(res.status, 200);
  return Object.assign(c, { signup: res });
}

test("signup sets a protected cookie and never returns the hash", async () => {
  const c = await member("a@example.com");
  assert.match(c.signup.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  const lib = await c("GET", "/api/library");
  assert.deepEqual(lib.data.user, { name: "Test", email: "a@example.com" });
  assert.equal(lib.data.tracks.length, 24);
  assert.doesNotMatch(JSON.stringify(lib.data), /password/);
});

test("production cookies are Secure and HSTS is on", async () => {
  const prod = createHandler({ dbUrl: pathToFileURL(join(folder, "prod.db")).href, production: true, log: quiet });
  const res = await prod.handle(new Request(`${base}/api/signup`, {
    method: "POST", headers: { Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "P", email: "p@example.com", password, ...agreed }),
  }), "10.1.1.1");
  assert.match(res.headers.get("set-cookie"), /^__Host-session=.*; Secure$/);
  assert.ok(res.headers.get("strict-transport-security"));
  prod.close();
});

test("signup needs both consents, and a taken email gets no session", async () => {
  const c = client();
  const person = { name: "K", email: "k@example.com", password };
  for (const consent of [{}, { age: true }, { terms: true }, { age: "on", terms: "on" }])
    assert.equal((await c("POST", "/api/signup", { ...person, ...consent })).status, 400);
  await member("k@example.com");
  const again = await c("POST", "/api/signup", { ...person, ...agreed });
  assert.equal(again.status, 409);
  assert.equal(again.headers.get("set-cookie"), null);
});

test("weak or malformed signups are rejected", async () => {
  const c = client();
  for (const body of [
    { name: "", email: "x@example.com", password }, { name: "X", email: "nope", password, ...agreed },
    { name: "X", email: "x@example.com", password: "short" }, { name: "X", email: "x@example.com", password: "aaaaaaaaaaaa" },
    { name: { a: 1 }, email: ["x"], password: 5 },
  ]) assert.equal((await c("POST", "/api/signup", body)).status, 400);
});

test("wrong password and unknown email look identical", async () => {
  await member("b@example.com");
  const c = client();
  const wrong = await c("POST", "/api/login", { email: "b@example.com", password: "wrong-password" });
  const unknown = await c("POST", "/api/login", { email: "ghost@example.com", password: "wrong-password" });
  assert.equal(wrong.status, 401);
  assert.deepEqual([wrong.status, wrong.data], [unknown.status, unknown.data]);
  assert.equal((await c("POST", "/api/login", { email: "b@example.com' OR 1=1 --", password: "x" })).status, 401);
  assert.equal((await c("POST", "/api/login", { email: " B@Example.com ", password })).status, 200);
});

test("repeated login attempts are blocked", async () => {
  const c = client();
  for (let i = 0; i < 8; i++) assert.equal((await c("POST", "/api/login", { email: "c@example.com", password: "nope" })).status, 401);
  const res = await c("POST", "/api/login", { email: "c@example.com", password: "nope" });
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get("retry-after")) > 0);
});

test("cross-site writes are blocked", async () => {
  const c = await member("d@example.com");
  assert.equal((await c("PUT", "/api/likes/1", null, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await c("PUT", "/api/likes/1", null, { Origin: "null" })).status, 403);
  assert.deepEqual((await c("GET", "/api/library")).data.likes, []);
});

test("data needs a login, and logout kills the session on the server", async () => {
  assert.equal((await client()("GET", "/api/library")).status, 401);
  const c = await member("e@example.com");
  const stolen = c.cookie();
  await c("POST", "/api/logout");
  c.use(stolen);
  assert.equal((await c("GET", "/api/library")).status, 401);
});

test("likes and playlists save, and other users cannot touch them", async () => {
  const c = await member("f@example.com");
  const other = await member("g@example.com");
  await c("PUT", "/api/likes/3");
  assert.equal((await c("PUT", "/api/likes/999")).status, 404);
  const { id } = (await c("POST", "/api/playlists", { name: "<b>Mine</b>" })).data;
  await c("PUT", `/api/playlists/${id}/tracks/5`);
  await c("PUT", `/api/playlists/${id}/tracks/2`);
  assert.equal((await other("PUT", `/api/playlists/${id}/tracks/1`)).status, 404);
  assert.equal((await other("DELETE", `/api/playlists/${id}/tracks/5`)).status, 404);
  assert.equal((await other("DELETE", `/api/playlists/${id}`)).status, 404);
  const lib = (await c("GET", "/api/library")).data;
  assert.deepEqual(lib.likes, [3]);
  assert.deepEqual(lib.playlists, [{ id, name: "<b>Mine</b>", trackIds: [5, 2] }]);
  assert.deepEqual((await other("GET", "/api/library")).data.playlists, []);
});

test("changing the password signs out other devices", async () => {
  const c = await member("h@example.com");
  const laptop = client();
  await laptop("POST", "/api/login", { email: "h@example.com", password });
  assert.equal((await c("POST", "/api/password", { current: "wrong", password: "another-good-1" })).status, 403);
  assert.equal((await c("POST", "/api/password", { current: password, password: "another-good-1" })).status, 200);
  assert.equal((await laptop("GET", "/api/library")).status, 401);
  assert.equal((await c("GET", "/api/library")).status, 200);
});

test("rate limits are shared between servers", async () => {
  const c = client();
  const body = { email: "l@example.com", password: "nope" };
  for (let i = 0; i < 8; i++) await c("POST", "/api/login", body);
  const second = createHandler({ dbUrl, log: quiet });
  const res = await second.handle(new Request(`${base}/api/login`, {
    method: "POST", headers: { Origin: base, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), `10.0.0.${nextIp - 1}`);
  assert.equal(res.status, 429);
  second.close();
});

test("parallel requests cannot pass the playlist cap", async () => {
  const c = await member("m@example.com");
  const all = await Promise.all(Array.from({ length: 105 }, (_, i) => c("POST", "/api/playlists", { name: `P${i}` })));
  assert.equal(all.filter((r) => r.status === 200).length, 100);
});

test("data export holds the user's own data and no secrets", async () => {
  const c = await member("n@example.com");
  await c("PUT", "/api/likes/1");
  const { data, headers } = await c("GET", "/api/account/export");
  assert.match(headers.get("content-disposition"), /attachment/);
  assert.equal(data.email, "n@example.com");
  assert.equal(data.termsAccepted.length, 1);
  assert.deepEqual(data.likedSongs, ["Fridge Light by Nell Oduya"]);
  assert.doesNotMatch(JSON.stringify(data), /hash|token/i);
});

test("health check answers without a login", async () => {
  assert.deepEqual((await client()("GET", "/api/health")).data, { ok: true });
});

test("deleting an account needs the password and removes it", async () => {
  const c = await member("i@example.com");
  assert.equal((await c("POST", "/api/account/delete", { current: "wrong" })).status, 403);
  assert.equal((await c("POST", "/api/account/delete", { current: password })).status, 200);
  assert.equal((await client()("POST", "/api/login", { email: "i@example.com", password })).status, 401);
});

test("bad bodies are refused", async () => {
  const c = client();
  assert.equal((await c("POST", "/api/login", "{oops")).status, 400);
  assert.equal((await c("POST", "/api/login", "null")).status, 400);
  assert.equal((await c("POST", "/api/login", "x=1", { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await c("POST", "/api/login", { email: "x".repeat(11_000) })).status, 413);
});

test("the local server serves public files and nothing else", async (t) => {
  const server = createApp({ dbUrl, log: quiet });
  t.after(() => { server.close(); server.closeAllConnections(); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  // Raw requests, because fetch tidies up ../ before sending.
  const raw = (path, method = "GET", body) => new Promise((done, fail) => {
    const { port } = server.address();
    const req = request({ port, host: "127.0.0.1", path, method, headers: { Origin: `http://127.0.0.1:${port}`, ...(body && { "Content-Type": "application/json" }) } },
      (res) => { res.resume(); done(res.statusCode); });
    req.on("error", fail).end(body);
  });
  for (const path of ["/../server.js", "/..%2fserver.js", "/data/allhours.db", "/server.js", "/.env", "/pages/app.html", "/app.html", "/__proto__"])
    assert.equal(await raw(path), 404, path);
  assert.equal(await raw("/app.css"), 200);
  assert.equal(await raw("/api/login", "POST", '{"email":"z@example.com","password":"x"}'), 401);
  assert.equal(await raw("/api/login", "POST", "x".repeat(50_000)), 413);
});

test("pages redirect by login state and carry security headers", async () => {
  const guest = client();
  const page = await guest("GET", "/");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /script-src 'self';.*frame-ancestors 'none'/);
  assert.equal((await guest("GET", "/app")).headers.get("location"), "/");
  const c = await member("j@example.com");
  assert.equal((await c("GET", "/")).headers.get("location"), "/app");
});
