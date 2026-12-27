#!/usr/bin/env node
// Construit mobile/www/ (le contenu embarqué dans l'app) à partir de
// l'interface du site (../public), sans la dupliquer dans le dépôt :
// - liens absolus (/styles.css, /regles…) réécrits en relatifs ;
// - fichiers propres au site exclus (SEO, validation Search Console) ;
// - pont natif bundlé (src/native.js → www/native.js) et injecté avant app.js.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const MOBILE = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(MOBILE, "..", "public");
const WWW = join(MOBILE, "www");

const EXCLUDED = new Set([
  "googlea75723d6a07f7cce.html", // validation Search Console, site uniquement
  "robots.txt",
  "sitemap.xml",
  "og-image.png", // image de partage web
  "manifest.webmanifest",
]);

function rewriteHtml(html) {
  return html
    .replaceAll('href="/styles.css', 'href="styles.css')
    .replaceAll('href="/favicon.svg"', 'href="favicon.svg"')
    .replaceAll('href="/icon-192.png"', 'href="icon-192.png"')
    .replaceAll('href="/regles"', 'href="regles.html"')
    .replaceAll('href="/privacy"', 'href="privacy.html"')
    .replaceAll('href="/"', 'href="index.html"')
    .replace(/<link rel="manifest"[^>]*>\n?/, "")
    .replace(/<link rel="canonical"[^>]*>\n?/, "")
    .replace(/<meta name="robots"[^>]*>\n?/, "")
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>\n?/, "")
    .replace(/<meta (?:property="og:|name="twitter:)[^>]*>\n?/g, "")
    .replace(/<script src="\/app\.js[^"]*"><\/script>/,
      '<script src="native.js"></script>\n<script src="app.js"></script>');
}

rmSync(WWW, { recursive: true, force: true });
mkdirSync(WWW, { recursive: true });

const copied = [];
for (const name of ["index.html", "privacy.html", "regles.html", "app.js", "styles.css",
                    "favicon.svg", "icon-192.png", "icon-512.png"]) {
  if (EXCLUDED.has(name)) continue;
  const src = join(PUBLIC, name);
  if (!existsSync(src)) {
    console.warn(`Absent de public/ (ignoré) : ${name}`);
    continue;
  }
  if (name.endsWith(".html")) {
    writeFileSync(join(WWW, name), rewriteHtml(readFileSync(src, "utf8")));
  } else {
    cpSync(src, join(WWW, name));
  }
  copied.push(name);
}

await build({
  entryPoints: [join(MOBILE, "src", "native.js")],
  outfile: join(WWW, "native.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  minify: true,
});
copied.push("native.js (bundle plugins Capacitor)");

console.log(`www/ construit : ${copied.join(", ")}`);
