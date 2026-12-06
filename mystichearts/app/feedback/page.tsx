import type { Metadata } from "next";
import { FEEDBACK } from "@/components/feedback-copy";
import { MysticHeartsPage } from "@/components/mystic-hearts-page";

// The home page with the feedback panel open over it (components/site-panels.tsx opens it from
// this address; ?from=fairy-ball still preselects the gathering).
export const metadata: Metadata = {
  title: FEEDBACK.meta.title,
  description: FEEDBACK.meta.description,
  alternates: { canonical: "/feedback/" },
  openGraph: {
    type: "website",
    url: "/feedback/",
    siteName: "Mystic Hearts Healing Collective",
    title: FEEDBACK.headline,
    description: FEEDBACK.meta.description,
    images: ["/assets/images/hero-pergola-poster.jpg"],
  },
};

export default function Feedback() {
  return <MysticHeartsPage headline="p" />;
}
