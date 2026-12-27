#!/usr/bin/env node
// Régénère les images du projet à partir du logo SVG (public/favicon.svg) :
// - resources/icon.png (1024) et resources/splash.png (2732) pour
//   @capacitor/assets, qui produit toutes les tailles iOS/Android ;
// - public/icon-192.png, public/icon-512.png, public/og-image.png,
//   absents du dépôt GitHub (push texte uniquement) mais servis par le site.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const MOBILE = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(MOBILE, "..", "public");
const logo = readFileSync(join(PUBLIC, "favicon.svg"), "utf8")
  .replace(/<svg[^>]*>/, "").replace("</svg>", "");

// Logo (viewBox 0 0 100 100) centré dans un carré de `size`, fond plein.
const square = (size, bg, logoRatio) => {
  const s = size * logoRatio;
  const off = (size - s) / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" fill="${bg}"/>
  <g transform="translate(${off} ${off}) scale(${s / 100})">${logo}</g>
</svg>`);
};

const og = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#25b6ff"/>
  <path d="M0 0 H620 L430 630 H0 Z" fill="#ffd21f"/>
  <g transform="translate(90 115) scale(4)">${logo}</g>
  <text x="560" y="285" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="92" font-weight="900" fill="#141414">PileOuPluie</text>
  <text x="564" y="365" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="40" font-weight="700" fill="#141414">Le jeu météo quotidien</text>
  <text x="564" y="425" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="32" fill="#141414">Une ville par jour, trois données à estimer</text>
</svg>`);

const jobs = [
  [square(1024, "#ffd21f", 0.86), join(MOBILE, "resources", "icon.png")],
  [square(2732, "#25b6ff", 0.34), join(MOBILE, "resources", "splash.png")],
  [square(192, "#ffd21f", 0.92), join(PUBLIC, "icon-192.png")],
  [square(512, "#ffd21f", 0.92), join(PUBLIC, "icon-512.png")],
  [og, join(PUBLIC, "og-image.png")],
];
// Le dépôt ne contient que du texte : sur un checkout frais (CI), le
// dossier resources/ n'existe pas encore, il faut le créer.
mkdirSync(join(MOBILE, "resources"), { recursive: true });
mkdirSync(PUBLIC, { recursive: true });
for (const [svg, out] of jobs) {
  const info = await sharp(svg).png().toFile(out);
  console.log(`${out} — ${info.width}x${info.height}, ${info.size} octets`);
}
