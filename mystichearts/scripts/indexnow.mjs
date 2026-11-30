#!/usr/bin/env node
// Tell Bing (and Yandex, Seznam, Naver) about every page in the live sitemap via IndexNow, so
// changes show up without waiting for a crawl. The key is public by design: it is the file
// public/<key>.txt, which proves the site is ours. Run after a deploy (publish-mhh.sh does).
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "mysticheartshealing.com";
const here = dirname(fileURLToPath(import.meta.url));
const keyFile = readdirSync(join(here, "..", "public")).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (!keyFile) throw new Error("no IndexNow key file (public/<32 hex>.txt)");
const key = keyFile.replace(/\.txt$/, "");

const xml = await (await fetch(`https://${HOST}/sitemap.xml`)).text();
const urlList = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (!urlList.length) throw new Error("the live sitemap lists no pages");

const res = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: HOST, key, keyLocation: `https://${HOST}/${keyFile}`, urlList }),
});
console.log(`IndexNow: ${res.status} ${res.statusText} for ${urlList.length} pages`);
if (res.status >= 400) process.exit(1);
