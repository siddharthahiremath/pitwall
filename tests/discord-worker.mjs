import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import worker from "../worker.mjs";

const origin = "https://pitwalls.live";
const env = { ROLE_KEY: "local-test", DISCORD_BOT_TOKEN: "local-test" };
const submit = (body, url = origin + "/api/roles", bindings = env) =>
  worker.fetch(new Request(url, { method: "POST", body: JSON.stringify(body) }), bindings);

test("only the live role endpoint accepts a signed update", async t => {
  const calls = [];
  let redirect = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push([options.method, url, options.headers["User-Agent"], options.redirect]);
    if (redirect) return Response.redirect("https://example.org", 307);
    return options.method === "GET" ? Response.json({ roles: [] }) : new Response(null, { status: 204 });
  });
  assert.equal((await submit({}, origin + "/api/missing")).status, 404);
  assert.equal((await submit({}, "https://example.workers.dev/api/roles")).status, 404);
  assert.equal((await submit({}, undefined, {})).status, 503);
  assert.equal((await submit({})).status, 400);
  const id = "123456789123456789";
  const payload = JSON.stringify({ id, badges: ["linked"], at: Math.floor(Date.now() / 1000) });
  assert.equal((await submit({ payload, signature: "0".repeat(64) })).status, 403);
  assert.deepEqual(calls, []);
  const signature = createHmac("sha256", env.ROLE_KEY).update(payload).digest("hex");
  const result = await submit({ payload, signature });
  assert.deepEqual(await result.json(), { member: true });
  const member = "https://discord.com/api/v10/guilds/1581160365130260649/members/" + id;
  const agent = "DiscordBot (https://pitwalls.live, 1.0)";
  assert.deepEqual(calls, [["GET", member, agent, "manual"],
    ["PUT", member + "/roles/1585538403586408598", agent, "manual"]]);
  redirect = true;
  const rejected = await submit({ payload, signature });
  assert.equal(rejected.status, 502);
  assert.deepEqual(await rejected.json(), { step: "member", status: 307 });
  assert.equal(calls.length, 3);
});

test("both callback paths clear the fragment before exchanging a matching state", async () => {
  const code = await readFile(new URL("../static/js/discord-callback.js", import.meta.url), "utf8");
  for (const pathname of ["/discord-callback", "/discord-callback.html"]) {
    const events = [];
    const location = { pathname, hash: "#access_token=fake&state=random", replace: url => events.push(url) };
    const ctx = {
      location, URLSearchParams,
      history: { replaceState: (_, title, url) => events.push(url) },
      localStorage: { getItem: () => "session" },
      sessionStorage: { getItem: () => "random", removeItem: key => events.push(key) },
      fetch: async (url, request) => {
        events.push([url, JSON.parse(request.body)]);
        return Response.json({ linked: true });
      },
    };
    await vm.runInNewContext(code, ctx);
    assert.deepEqual(events, [pathname, "pw_discord_state", ["https://pyzhost.tailca0a48.ts.net/api/my/discord",
      { action: "finish", state: "random", token: "fake" }], "/discord"]);
    events.length = 0;
    location.hash = "#access_token=fake&state=wrong";
    const status = {};
    await vm.runInNewContext(code, { ...ctx, document: { querySelector: () => status } });
    assert.deepEqual(events, [pathname, "pw_discord_state"]);
    assert.match(status.textContent, /expired/);
  }
});
