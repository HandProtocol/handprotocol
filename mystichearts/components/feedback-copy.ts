// Maria's words for the feedback page, the newsletter box and the support box (final copy,
// 2026-11-24), plus the privacy page. Use them as written; edit here, not in the views. No em dashes.

// The address the support box, the fallbacks and the privacy page name (koH's choice,
// 2026-11-30: Maria's Workspace inbox): change it here and every place follows.
export const SUPPORT_EMAIL = "maria@mysticheartshealing.com";

export type VisitKind = "session" | "workshop" | "ceremony" | "red-tent" | "retreat" | "reiki-training" | "gathering" | "other";
export type Recommend = "yes" | "maybe" | "not-yet";

export const FEEDBACK = {
  meta: {
    title: "Share your experience | Mystic Hearts",
    description:
      "Been to the land? Tell the Mystic Hearts Healing Collective how your session, circle, ceremony or gathering felt, and what we could tend to more lovingly.",
  },
  eyebrow: "Share your experience",
  headline: "How was your time on the land?",
  intro:
    "Whether you received a session in the Healing House, sat in circle, joined a ceremony or attended an event; your reflections help us tend this sanctuary with care. Tell us what moved you, and what we could do better.",
  name: "Your name (optional)",
  email: "Email (if you'd like a reply)",
  visitKind: {
    label: "What brought you to Mystic Hearts?",
    placeholder: "Choose one",
    options: [
      ["session", "A private session in the Healing House"],
      ["workshop", "A workshop or class"],
      ["ceremony", "A ceremony"],
      ["red-tent", "Red Tent Women's Circle"],
      ["retreat", "A retreat or overnight stay"],
      ["reiki-training", "Reiki training"],
      ["gathering", "A community gathering or market"],
      ["other", "Something else"],
    ] as [VisitKind, string][],
  },
  visitMonth: { label: "When did you visit? (optional)", month: "Month", year: "Year" },
  held: {
    label: "How safe and held did you feel?",
    labels: ["Not held", "Somewhat held", "Held", "Well held", "Deeply held"],
  },
  touched: { label: "What touched you most?", placeholder: "A moment, a practitioner, a feeling you carried home..." },
  tend: {
    label: "What could we tend to more lovingly?",
    placeholder: "The space, the schedule, communication, anything at all. We welcome honest words.",
  },
  recommend: {
    label: "Would you recommend Mystic Hearts to someone you love?",
    options: [
      ["yes", "Yes, wholeheartedly"],
      ["maybe", "Maybe"],
      ["not-yet", "Not yet"],
    ] as [Recommend, string][],
  },
  share: {
    text: "You may share my words, with my first name only, on the Mystic Hearts website or social media.",
    version: "feedback-share-1",
  },
  newsletter: { text: "Join our newsletter for ceremony dates, new workshops and gatherings.", version: "feedback-news-1" },
  privacyNote: "What you share about a session or ceremony stays within the circle. Every reflection is read with care by our team.",
  privacyLink: "How we keep what you share",
  button: "Send my reflection",
  sending: "Sending...",
  thanks: {
    headline: "Thank you. Your words have been received.",
    body: "We read every reflection slowly and with gratitude. What you've shared helps us keep this land a safe, loving container for everyone who comes to heal, learn and gather.",
    // Ours, not Maria's: said only when the newsletter box in the form was ticked.
    confirm: "For the newsletter, one small step: a thank-you is on its way to your inbox, with a confirm link inside. Open it and press the button, and your place is kept.",
    again: "Share another reflection",
  },
  // Ours, in Maria's tone: the form's gentle checks and honest limits.
  checks: {
    visitKind: "Let us know what brought you to Mystic Hearts.",
    nothing: "Share at least one thing with us: the hearts, a few words, or whether you would recommend us.",
    newsletterEmail: "To join the newsletter we need your email. Add it above, or untick the box.",
    emailShape: "That email does not look quite right. Check it, or leave it empty.",
    monthHalf: "Choose both a month and a year, or leave both empty.",
    monthFuture: "That month has not come yet. Choose the month of your visit.",
  },
  footer: "An interfaith, sober sanctuary on 10 acres in East Austin.",
};

export const NEWSLETTER = {
  eyebrow: "Stay connected",
  headline: "Join our newsletter",
  body: "Follow the Wheel of the Year with us. Our newsletter shares upcoming ceremonies, Systemic Constellations, Red Tent circles, trainings, retreats and openings to rent space for your own work.",
  field: "Email address",
  button: "Subscribe",
  sending: "Subscribing...",
  fine: "Unsubscribe anytime.",
  done: "You're on the list. Watch your inbox for our next letter.",
  // Ours: double opt-in is honest about the one step left.
  confirm: "One small step first: a confirm link is on its way to that address. Open it and press the button, and your place is kept.",
  version: "site-newsletter-1",
};

// The words Kohsi keeps with a box signup: exactly what the person saw beside the button.
export const NEWSLETTER_WORDING = `${NEWSLETTER.body} ${NEWSLETTER.fine}`;

export const SUPPORT = {
  headline: "Need to talk with someone?",
  // Maria's body around the address: before + SUPPORT_EMAIL + after.
  before: "If something from your visit needs care beyond a form, we're here. Reach us at ",
  after: " and a member of the collective will respond with presence.",
};

// Ours: the Say hello leaf's quiet way to the feedback page.
export const HELLO_TO_FEEDBACK = { lead: "Been to the land?", link: "Share a reflection" };

export const PRIVACY = {
  meta: {
    title: "Privacy | Mystic Hearts",
    description: "What the Mystic Hearts Healing Collective keeps when you share a reflection, say hello or join the newsletter, who reads it, and how to ask us to delete it.",
  },
  eyebrow: "Privacy",
  headline: "What we keep, and why.",
  intro: "We keep only what you choose to tell us, and only to care for you and the land. Here it is, plainly.",
  updated: "Last updated 18 December 2026.",
  sections: [
    {
      title: "When you share a reflection",
      body: [
        "The feedback form keeps what brought you here, when you visited, the hearts you chose, your words, and whether you would recommend us. Your name and email are optional, and kept only if you give them. If you give your email, we send one short thank-you to it.",
        "Reflections are read by the collective's team. Practitioners only see reflections without names; the team may pass a practitioner a kind summary.",
        "Your words appear on our website or social media only if you tick the box that allows it, and then with your first name only.",
      ],
    },
    {
      title: "When you say hello",
      body: ["Say hello keeps your name, your email and your note, so a person on the team can read it and write back to you."],
    },
    {
      title: "When you join the newsletter",
      body: [
        "We keep your email (and your name, if you gave it). You join only after you open the confirm email we send and press its button.",
        "Every letter carries an unsubscribe link. One press takes you off the list.",
      ],
    },
    {
      title: "When you book a visit",
      body: ["The booking calendar keeps the details you give it, so we can arrange your visit and reach you about it."],
    },
    {
      title: "When you open a page",
      body: [
        "Opening a page sends one short note to the people who keep this site running: which page it was, the city and country the visit seems to come from, and the site that linked you here. It carries no name, no cookie and nothing that tells one visitor from another.",
        "If your browser is set to ask sites not to track you, no note is sent.",
      ],
    },
    {
      title: "Who reads it",
      body: [
        // Add back once the Google Sheet mirror is connected (kohsi/deploy/google-sheet-mirror): "A copy of
        // reflections and newsletter sign-ups is kept in a spreadsheet in the collective's own account, so the
        // team can read them in one place."
        "Only the collective's team, and the few people who keep our booking and mail system running.",
        "We never sell, rent or trade what you share.",
      ],
    },
    {
      title: "Changing your mind",
      // before + SUPPORT_EMAIL + after
      before: "To see, correct or delete anything we hold about you, write to ",
      after: " and we will take care of it.",
    },
  ] as { title: string; body?: string[]; before?: string; after?: string }[],
};
