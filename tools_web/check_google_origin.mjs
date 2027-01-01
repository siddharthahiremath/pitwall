// A fresh HTTP client has no cached HSTS policy to mask a missing redirect.
import assert from "node:assert/strict";

const origin = "https://pitwalls.live";
const get = url => fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) });

for (const path of ["/", "/discord?from=invite", "/practice?view=3d&snd=0", "/livery", "/design/studio/"]) {
  const target = origin + path;
  const first = await get(target.replace("https:", "http:"));
  await first.body?.cancel();
  assert.equal(first.status, 308, `Missing HTTP redirect for ${path}`);
  assert.equal(first.headers.get("location"), target, `Wrong Google sign-in destination for ${path}`);
  const page = await get(target);
  assert.equal(page.status, 200, target);
  assert.match(await page.text(), /<script src="\/config\.js"><\/script>/, target);
  console.log("PASS", target);
}
