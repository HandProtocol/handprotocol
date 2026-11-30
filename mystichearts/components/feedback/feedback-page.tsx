import { FEEDBACK, SUPPORT, SUPPORT_EMAIL } from "../feedback-copy";
import { NewsletterBox } from "../newsletter-box";
import { FlameHeart, PaperPage } from "../paper/paper-page";
import { FeedbackForm } from "./feedback-form";

// /feedback: Maria's reflection form, a leaf of the almanac in ivory, plum and soft gold. On a
// phone it reads straight down (the words, the form, the newsletter, the support box); on a wide
// screen the words stand beside the form like a verso beside its recto.
export function FeedbackPage() {
  return (
    <PaperPage className="fb">
      <div className="fb-spread">
        <div className="fb-intro">
          <p className="pp-eyebrow">{FEEDBACK.eyebrow}</p>
          <h1 className="pp-title">
            How was your time <em>on the land?</em>
          </h1>
          <p className="pp-lede">{FEEDBACK.intro}</p>
          <FlameHeart className="fb-intro-mark" />
        </div>
        <div className="fb-formcol">
          <FeedbackForm />
        </div>
      </div>
      <div className="fb-boxes">
        <NewsletterBox heading={2} anchor="newsletter" />
        <section className="fb-support" aria-labelledby="fb-support-h">
          <h2 id="fb-support-h">{SUPPORT.headline}</h2>
          <p>
            {SUPPORT.before}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
            {SUPPORT.after}
          </p>
        </section>
      </div>
    </PaperPage>
  );
}
