#!/usr/bin/env node
/**
 * Regenerates DEVXTRADES PWA icons from the SVG mark (uses the `sharp` dev dependency).
 *   node scripts/build-icons.mjs
 */
import sharp from "sharp";
import { writeFileSync } from "node:fs";

const mark = (bg = true) => `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 64 64">
  ${bg ? '<rect width="64" height="64" rx="12" fill="#0b1220"/><rect x="0.75" y="0.75" width="62.5" height="62.5" rx="11.25" fill="none" stroke="#29364a" stroke-width="1.5"/>' : ""}
  <path d="M13 47 C 25 42, 34 25, 51 16" fill="none" stroke="#38bdf8" stroke-width="6.5" stroke-linecap="round"/>
  <path d="M13 17 C 27 22, 36 40, 51 48" fill="none" stroke="#f59e0b" stroke-width="6.5" stroke-linecap="round"/>
</svg>`;

// Maskable: full-bleed background, artwork inside the 80% safe zone.
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="#0b1220"/>
  <g transform="translate(9.6 9.6) scale(0.7)">
    <path d="M13 47 C 25 42, 34 25, 51 16" fill="none" stroke="#38bdf8" stroke-width="6.5" stroke-linecap="round"/>
    <path d="M13 17 C 27 22, 36 40, 51 48" fill="none" stroke="#f59e0b" stroke-width="6.5" stroke-linecap="round"/>
  </g>
</svg>`;

// Apple touch icons get no transparency: square, full-bleed.
const apple = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="#0b1220"/>
  <g transform="translate(6.4 6.4) scale(0.8)">
    <path d="M13 47 C 25 42, 34 25, 51 16" fill="none" stroke="#38bdf8" stroke-width="6.5" stroke-linecap="round"/>
    <path d="M13 17 C 27 22, 36 40, 51 48" fill="none" stroke="#f59e0b" stroke-width="6.5" stroke-linecap="round"/>
  </g>
</svg>`;

const out = async (svg, size, file) => {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(file);
  console.log("wrote", file);
};

await out(mark(), 192, "public/icons/icon-192.png");
await out(mark(), 384, "public/icons/icon-384.png");
await out(mark(), 512, "public/icons/icon-512.png");
await out(maskable, 512, "public/icons/maskable-512.png");
await out(apple, 180, "public/icons/apple-touch-icon.png");
await out(mark(), 32, "public/icons/favicon-32.png");
writeFileSync("src/app/icon.svg", mark());
console.log("wrote src/app/icon.svg");
