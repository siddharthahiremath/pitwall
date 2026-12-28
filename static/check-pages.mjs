// Run against Wrangler Pages dev or the deployed production origin.
import assert from "node:assert/strict";

const origin = new URL(process.argv[2] || "http://127.0.0.1:8788");
async function get(path, method = "GET") {
  const response = await fetch(new URL(path, origin), { method, signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, path);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff", path);
  return response;
}

const html = await (await get("/")).text();
const entry = html.match(/src="(\/js\/bundle\/main-[\w-]+\.js)"/)?.[1];
assert.ok(entry, "Missing hashed entry point");
for (const path of ["/race-b", "/schedule", "/docs/api/v2"]) {
  assert.ok((await (await get(path)).text()).includes(entry), path);
}
for (const [path, marker] of [["/livery", "/js/livery_gp.js"], ["/docs/v1", "PITWALL · Rules"],
                              ["/discord-callback", "/js/discord-callback.js"]]) {
  assert.ok((await (await get(path)).text()).includes(marker), path);
}
const bundle = await get(entry, "HEAD");
assert.match(bundle.headers.get("content-type"), /javascript/);
assert.match(bundle.headers.get("cache-control"), /immutable/);
for (const path of ["/", "/config.js", "/js/bundle/missing.js"]) {
  const response = await get(path, "HEAD");
  assert.doesNotMatch(response.headers.get("cache-control") || "", /immutable/, path);
}
console.log("Pages routes, bundle and headers verified on", origin.origin);
