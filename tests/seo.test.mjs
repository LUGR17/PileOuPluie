import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/index.mjs";

// SEO technique : métadonnées uniques par page, redirections canoniques,
// sitemap/robots cohérents, 404 HTML pour les pages et JSON pour l'API.
let server, base;
before(async () => {
  ({ server } = createApp({ dbPath: ":memory:", fetchFn: async () => { throw new Error("pas d'appel météo attendu"); } }));
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const get = (path, opts = {}) => fetch(base + path, { redirect: "manual", ...opts });

test("pages publiques : title, description, canonical, OG et h1 uniques", async () => {
  const pages = ["/", "/regles", "/privacy"];
  const titles = new Set(), descriptions = new Set(), canonicals = new Set();
  for (const path of pages) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.match(html, /<html lang="fr">/, path);
    assert.match(html, /<meta name="viewport"/, path);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    const description = html.match(/<meta name="description" content="([^"]+)">/)?.[1];
    const canonical = html.match(/<link rel="canonical" href="([^"]+)">/)?.[1];
    assert.ok(title && description && canonical, `métadonnées présentes sur ${path}`);
    assert.equal(canonical, `https://pileoupluie.fly.dev${path === "/" ? "/" : path}`, path);
    assert.match(html, /property="og:image" content="https:\/\/pileoupluie\.fly\.dev\/og-image\.png"/, path);
    assert.match(html, /property="og:image:width" content="1200"/, path);
    assert.match(html, /property="og:image:height" content="630"/, path);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `un seul h1 sur ${path}`);
    titles.add(title); descriptions.add(description); canonicals.add(canonical);
  }
  assert.equal(titles.size, 3);
  assert.equal(descriptions.size, 3);
  assert.equal(canonicals.size, 3);
});

test("variantes d'URL : redirection 301 vers l'URL canonique", async () => {
  const cases = {
    "/index.html": "/",
    "/privacy.html": "/privacy",
    "/privacy/": "/privacy",
    "/regles.html": "/regles",
    "/regles/": "/regles",
  };
  for (const [from, to] of Object.entries(cases)) {
    const res = await get(from);
    assert.equal(res.status, 301, from);
    assert.equal(res.headers.get("location"), to, from);
  }
  const withQuery = await get("/index.html?utm_source=test");
  assert.equal(withQuery.headers.get("location"), "/?utm_source=test");
});

test("sitemap et robots cohérents", async () => {
  const sitemap = await (await get("/sitemap.xml")).text();
  for (const loc of ["https://pileoupluie.fly.dev/", "https://pileoupluie.fly.dev/regles", "https://pileoupluie.fly.dev/privacy"]) {
    assert.ok(sitemap.includes(`<loc>${loc}</loc>`), loc);
  }
  assert.match(sitemap, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  const robots = await (await get("/robots.txt")).text();
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Sitemap: https:\/\/pileoupluie\.fly\.dev\/sitemap\.xml/);
});

test("og-image accessible en PNG", async () => {
  const res = await get("/og-image.png");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.readUInt32BE(16), 1200, "largeur 1200");
  assert.equal(bytes.readUInt32BE(20), 630, "hauteur 630");
});

test("404 : HTML noindex pour les pages, JSON pour l'API", async () => {
  const page = await get("/page-inexistante");
  assert.equal(page.status, 404);
  assert.match(page.headers.get("content-type"), /text\/html/);
  const html = await page.text();
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /href="\/regles"/);
  const api = await get("/api/inexistant");
  assert.equal(api.status, 404);
  assert.match(api.headers.get("content-type"), /application\/json/);
});
