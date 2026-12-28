import type { MetadataRoute } from "next";

// Static export: written once at build time to out/sitemap.xml.
export const dynamic = "force-static";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://mysticheartshealing.com").replace(/\/$/, "");

// Public, indexable pages only. /waiver/ is noindex and /todo/ is the team's, so both stay out.
// /fairy-ball/ keeps its page, but the night was 2026-11-11, so it left this list and llms.txt.
const PAGES: { path: string; priority: number; changeFrequency: "weekly" | "monthly" | "yearly" }[] = [
  { path: "/", priority: 1, changeFrequency: "weekly" },
  { path: "/vision/", priority: 0.8, changeFrequency: "monthly" },
  { path: "/how-we-live/", priority: 0.7, changeFrequency: "monthly" },
  { path: "/the-land/", priority: 0.8, changeFrequency: "monthly" },
  { path: "/gatherings/", priority: 0.8, changeFrequency: "weekly" },
  { path: "/feedback/", priority: 0.5, changeFrequency: "monthly" },
  { path: "/privacy/", priority: 0.2, changeFrequency: "yearly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return PAGES.map(({ path, priority, changeFrequency }) => ({
    url: `${SITE_URL}${path}`,
    lastModified,
    changeFrequency,
    priority,
  }));
}
