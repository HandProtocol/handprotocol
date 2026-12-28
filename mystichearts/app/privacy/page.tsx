import type { Metadata } from "next";
import { SHARE_IMAGE } from "@/components/share-image";
import { PRIVACY, SUPPORT_EMAIL } from "@/components/feedback-copy";
import { PaperPage } from "@/components/paper/paper-page";

export const metadata: Metadata = {
  title: PRIVACY.meta.title,
  description: PRIVACY.meta.description,
  alternates: { canonical: "/privacy/" },
  openGraph: {
    type: "website",
    url: "/privacy/",
    siteName: "Mystic Hearts Healing Collective",
    title: PRIVACY.meta.title,
    description: PRIVACY.meta.description,
    images: [SHARE_IMAGE],
  },
};

// /privacy: what the reflection form, Say hello and the newsletter keep, in plain words.
export default function Privacy() {
  return (
    <PaperPage className="pv">
      <p className="pp-eyebrow">{PRIVACY.eyebrow}</p>
      <h1 className="pp-title">{PRIVACY.headline}</h1>
      <p className="pp-lede">{PRIVACY.intro}</p>
      <div className="pv-sections">
        {PRIVACY.sections.map((section) => (
          <section key={section.title} className="pv-section">
            <h2>{section.title}</h2>
            {section.body?.map((line) => <p key={line}>{line}</p>)}
            {section.before && (
              <p>
                {section.before}
                <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
                {section.after}
              </p>
            )}
          </section>
        ))}
      </div>
      <p className="pv-updated">{PRIVACY.updated}</p>
    </PaperPage>
  );
}
