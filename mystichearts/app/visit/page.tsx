import type { Metadata } from "next";
import { VISIT } from "@/components/copy";
import { MysticHeartsPage } from "@/components/mystic-hearts-page";

// The home page with the visit panel open over it (components/site-panels.tsx opens it from this
// address), so the visit has its own page for search engines, for sharing, and for
// book.mysticheartshealing.com's front page to forward to.
export const metadata: Metadata = {
  title: VISIT.meta.title,
  description: VISIT.meta.description,
  alternates: { canonical: VISIT.path },
  openGraph: {
    type: "website",
    url: VISIT.path,
    siteName: "Mystic Hearts Healing Collective",
    title: VISIT.meta.title,
    description: VISIT.meta.description,
    images: ["/assets/images/hero-pergola-poster.jpg"],
  },
};

export default function Visit() {
  return <MysticHeartsPage headline="p" />;
}
