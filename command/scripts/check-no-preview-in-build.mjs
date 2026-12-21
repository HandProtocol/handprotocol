#!/usr/bin/env node
/*
  After `npm run build`: fail if the design-preview fixtures reached the
  production output. Run: npm run check:preview-build
*/
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..", ".next");
const markers = ["Sample Foundation", "Community land stewardship", "sample-repair.example"];

if (!existsSync(root)) {
  console.error("No .next/ output. Run `npm run build` first.");
  process.exit(2);
}

const hits = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    // cache/ and dev/ (the `next dev` output) are not part of the production build.
    if ((name === "cache" || name === "dev") && dir === root) continue;
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(js|mjs|cjs|json|html|rsc|txt)$/.test(name)) {
      const text = readFileSync(p, "utf8");
      for (const m of markers) if (text.includes(m)) hits.push(`${path.relative(root, p)}: ${m}`);
    }
  }
}
walk(root);

if (hits.length) {
  console.error("Design-preview fixtures found in the build:\n" + hits.join("\n"));
  process.exit(1);
}
console.log("OK: no design-preview fixtures in .next/");
