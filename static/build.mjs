// Static hosting builds. The Python server and local tools still use the source modules.
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
await rm("dist", { recursive: true, force: true });
for (const file of ["assets", "config.js", "css", "design", "discord-callback.html",
                    "docs", "fixtures", "js", "livery.html", "models", "vendor"]) {
  await cp(file, "dist/" + file, { recursive: true });
}

// Keep chunks two directories deep like js/three/ so relative texture URLs
// still resolve. Use the same vendored Three as the source import map.
const { metafile } = await build({
  entryPoints: ["js/main.js"],
  bundle: true,
  splitting: true,
  format: "esm",
  minify: true,
  metafile: true,
  outdir: "dist/js/bundle",
  entryNames: "[name]-[hash]",
  chunkNames: "chunk-[hash]",
  alias: {
    "three/addons": "./vendor/three/examples/jsm",
    three: "./vendor/three/build/three.module.min.js",
  },
});

const entry = Object.keys(metafile.outputs).find(file => metafile.outputs[file].entryPoint === "js/main.js");
const html = await readFile("index.html", "utf8");
if (!entry || !html.includes('src="/js/main.js"')) throw new Error("Missing race app entry point");
// Update both the preload and the script. HTML and config.js must revalidate.
await writeFile("dist/index.html", html.replaceAll("/js/main.js", entry.slice("dist".length)));

if (process.env.CF_PAGES === "1" || process.argv.includes("--pages")) {
  // Share the security and cache policy with the fallback deployment. Missing
  // paths serve the SPA, so only mark the files we actually built immutable.
  const { headers } = JSON.parse(await readFile("vercel.json", "utf8"));
  const rules = headers.flatMap(({ source, headers }) => {
    const paths = source === "/js/bundle/(.*)"
      ? Object.keys(metafile.outputs).map(file => file.slice("dist".length))
      : [source.replace("(.*)", "*")];
    const fields = headers.map(({ key, value }) => `  ${key}: ${value}`).join("\n");
    return paths.map(path => `${path}\n${fields}\n`);
  });
  if (rules.length > 100) throw new Error("Cloudflare Pages allows at most 100 header rules");
  await writeFile("dist/_headers", rules.join("\n"));
}
