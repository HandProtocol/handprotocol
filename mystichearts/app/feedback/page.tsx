import type { Metadata } from "next";
import { FeedbackPage } from "@/components/feedback/feedback-page";
import { FEEDBACK } from "@/components/feedback-copy";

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
  return <FeedbackPage />;
}
