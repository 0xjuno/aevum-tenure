// node scripts/rebrand.ts "<New Name>" ["<one-line definition>"]
// Replaces the product name in dashboard/brand.js, README.md, package.json and, if given, a BUIDL draft path in
// REBRAND_EXTRA (semicolon separated). Contract strings do not carry the product name.
import { readFileSync, writeFileSync } from "node:fs";
import { root } from "./lib/contracts.ts";

const [name, line] = process.argv.slice(2);
if (!name) throw new Error('usage: node scripts/rebrand.ts "<New Name>" ["<line>"]');
const brandPath = root("dashboard", "brand.js");
const brand = readFileSync(brandPath, "utf8");
const old = /name: "([^"]+)"/.exec(brand)![1];
let b = brand.replace(`name: "${old}"`, `name: "${name}"`).replace(/initial: "[^"]*"/, `initial: "${name[0].toUpperCase()}"`);
if (line) b = b.replace(/line: "[^"]*"/, `line: ${JSON.stringify(line)}`);
writeFileSync(brandPath, b);
const files = [root("README.md"), root("package.json"), ...(process.env.REBRAND_EXTRA ?? "").split(";").filter(Boolean)];
const re = new RegExp(`\b${old}\b`, "g");
for (const f of files) {
  const s = readFileSync(f, "utf8");
  const n = (s.match(re) ?? []).length;
  writeFileSync(f, s.replace(re, name));
  console.log(`${f}: ${n} replaced`);
}
console.log(`brand ${old} -> ${name}`);
