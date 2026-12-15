// The collective's own words, from the pasted text and the Raspberry Night design
// (design/HANDOFF.md, "Copy decisions already made"). No em dashes. Edit here, not in the views.

export type ChapterKey = "vision" | "principles" | "land" | "gatherings";

// Each chapter also has its own address: the same page, built with that chapter open, so search
// engines and AI answer engines can read the words. `title` and `description` are what a search
// result shows; keep them true to the chapter.
export const CHAPTERS: { key: ChapterKey; label: string; path: string; title: string; description: string }[] = [
  {
    key: "vision",
    label: "Our vision",
    path: "/vision/",
    title: "Our vision | Mystic Hearts Healing Collective",
    description:
      "A 10-acre sanctuary in East Austin devoted to collective healing, embodied living, and a more compassionate, connected world. Interfaith and sober.",
  },
  {
    key: "principles",
    label: "How we live",
    path: "/how-we-live/",
    title: "How we live together: nine community principles | Mystic Hearts",
    description:
      "Acceptance, sobriety, dedication to healing, non-violent communication, reverence for the land, self-responsibility, stewardship, reciprocity and confidentiality.",
  },
  {
    key: "land",
    label: "The land",
    path: "/the-land/",
    title: "The land: ten acres of healing spaces in East Austin | Mystic Hearts",
    description:
      "The Healing House, Main House, a large gathering yurt, short-stay yurts, pool and hot tub, bathhouse and event lawn, on 10 acres in East Austin, Texas.",
  },
  {
    key: "gatherings",
    label: "Gatherings",
    path: "/gatherings/",
    title: "Gatherings, workshops and retreats in East Austin | Mystic Hearts",
    description:
      "Workshops, classes, retreats, community meals and healing arts on the land in East Austin. Host your own gathering in the yurt, Healing House or on the event lawn.",
  },
];

export function chapterInfo(key: ChapterKey) {
  return CHAPTERS.find((c) => c.key === key) ?? CHAPTERS[0];
}

export const VISION = {
  kicker: "Our vision",
  title: ["People. Land. Healing.", "A more connected world."],
  body: [
    "Mystic Hearts Healing Collective is a 10-acre sanctuary in East Austin devoted to collective healing, embodied living, and a more compassionate, connected world.",
    "We hold space for individuals and communities to gather, grow, and remember, through nature, meaningful gatherings, and the wisdom of a diverse community of healers.",
  ],
  quote: "A sanctuary for a kinder, more connected tomorrow.",
  tagline: ["Healing people.", "Healthier communities.", "A brighter tomorrow."],
  footnote: "An interfaith, sober sanctuary. East Austin, Texas. Address provided upon booking or a scheduled visit.",
};

export const PRINCIPLES = {
  kicker: "Community principles",
  title: "How we live together",
  lede: "Our principles guide how we show up, with care for ourselves, for each other, and for the land. They create the foundation for a safe, inclusive, and thriving community.",
  items: [
    ["Acceptance and inclusivity", "Meeting every background, perspective, and spiritual tradition with an open heart."],
    ["Sobriety and presence", "Honoring full, clear presence in our mind, body, and interactions."],
    ["Dedication to healing", "Committing continuously to personal growth, self-healing, and honoring the sanctity of life."],
    ["Non-violent communication", "Expressing needs and resolving conflicts through compassionate, respectful, and peaceful dialogue."],
    ["Reverence for land and community", "Tending with care to our 10 acres of East Austin soil, our animal kin, and one another."],
    ["Self-responsibility", "Owning our emotional impact, personal boundaries, triggers, feelings, and inner state."],
    ["Stewardship", "Ensuring our actions leave a sustainable, harmonious mark on the environment and surrounding neighborhood."],
    ["Reciprocity", "Energy, compensation, care, and labor flow mutually between resident healers, visitors, and the land."],
    ["Confidentiality", "What is shared in session or ceremony stays within the circle, honoring the privacy of every participant."],
  ] as const,
};

export const LAND = {
  kicker: "Grounds and sanctuary spaces",
  title: "A sacred home on 10 acres",
  lede: "Our land offers a variety of spaces for healing, gathering, resting, and creating. From intimate rooms to open ground, every corner is an invitation to slow down and reconnect.",
  spaces: [
    ["The Healing House", "Private sessions, bodywork, and small group offerings."],
    ["Main House", "A welcoming home for community meals, gatherings, and collaboration."],
    ["Large Gathering Yurt", "A spacious ceremonial space for workshops, events, and community."],
    ["Short-Term Stay Yurts", "Cozy, nature-immersed stays for visitors and community members."],
    ["Pool and Hot Tub", "A place to relax, refresh, and connect under the Texas sky."],
    ["Bathhouse", "Beautiful and eco-conscious facilities to support our community."],
    ["Event Lawn", "Wide open ground for festivals, ceremonies, movement, and celebration."],
  ] as const,
};

export const GATHERINGS = {
  kicker: "Gatherings and offerings",
  title: "Spiritual and practical integration for real life",
  lede: "We host workshops, classes, retreats, and community gatherings that support embodied living, personal and collective healing, and life transitions. Our offerings weave together the spiritual and the practical, helping you bring what you learn into everyday life.",
  kinds: [
    "Workshops and classes",
    "Retreats and gatherings",
    "Embodied living",
    "Life transitions",
    "Community meals",
    "Healing arts and modalities",
    "Integration and ongoing support",
  ],
  hosts: {
    title: "Host a gathering on the land",
    body: "Request the Gathering Yurt, Healing House, or Event Lawn for your workshop, circle, or session. We confirm every request personally.",
  },
  note: "First gatherings open fall 2027. The calendar fills from bookings on the land.",
};

// The two stops under the arrival on the landing page (2026-12-12; components/book-stage.tsx).
// New words, waiting on the collective's read. The opening date is the one GATHERINGS.note gives;
// change them together.
export const COMING_SOON = {
  kicker: "Coming soon",
  // koH's words (2026-12-12): "LAND UNDER DEVELOPMENT COME SEE US SOON!", "or some text like that"
  title: ["Land under development.", "Come see us soon!"],
  body: "First gatherings open fall 2027. Until then, the story of the land is kept in an almanac. Scroll once more and it opens.",
  next: "On to the almanac",
  // the names on the builder's drawing: spaces from LAND.spaces, and the pergola in the film
  plate: ["Main House", "Gathering Yurt", "The pergola", "Stay yurts"],
};

export const THE_BOOK = {
  kicker: "The almanac",
  title: ["Until then,", "read the book."],
  cover: { over: "Mystic Hearts Healing Collective", title: "The Almanac", under: "Ten acres in East Austin" },
  calendar: "The calendar",
  hello: "Say hello",
  open: "Open the almanac",
  back: "Back to the top",
  backShort: "Top",
};

// The What's on tab of the get-in-touch sheet, led by Kohsi's breathing calendar.
export const WHATS_ON = {
  lede: "Days that glow gold hold a gathering; softly lit days are open to walk the land. Tap one to see it.",
  ways: {
    calendar: { label: "The calendar", hint: "Gatherings and open days, as they come." },
    visit: { label: "Come out to the land", hint: "A walk and a conversation, on a day of your own." },
  },
  calendar: {
    title: "Gatherings and open days",
    intro: "Loading the Mystic Hearts Healing Collective event registry",
    visit: "Come out to the land",
    empty: "Nothing on the calendar yet. First gatherings open fall 2027.",
    host: "Host a gathering here",
  },
  // The note the Say hello door opens with when the calendar's host button is pressed.
  hostNote: "I would like to host a gathering on the land. ",
  back: "Back to the calendar",
  // The visit's own page (2026-12-13): what a visit is, in three steps, beside Kohsi's day picker.
  visit: {
    kicker: "A day of your own",
    head: "How a visit goes",
    title: ["Walk the land", "with us."],
    steps: [
      ["Choose a day", "Pick an open day, then a time that suits you."],
      ["We write back", "A person from the collective confirms it by email."],
      ["Come walk the land", "The houses, the yurts, the lawn, and the people."],
    ],
  },
  // More than one way to reach the collective, under the calendar and the visit (koH, 2026-12-13).
  routes: {
    head: "Or reach us another way",
    note: "Send us a note",
    noteHint: "Reaches the collective; a person writes back.",
    mail: "Email Maria",
    visitNote: "I would like to come out to the land. ",
    visitSubject: "Visiting the land",
    calendarSubject: "Gatherings at Mystic Hearts",
  },
};

// The sky over the land, worked out from the date (components/almanac/sky.ts).
export const SKY = {
  label: "The sky over the land",
  kicker: "The sky over the land",
  full: "Full moon",
  new: "New moon",
  turn: "Turn of the year",
  turnKey: "Turn of the year",
  keyLabel: "Marks on the calendar",
  today: "today",
  tomorrow: "tomorrow",
  inDays: (n: number) => `in ${n} days`,
};

// The businesses in the collective, each with its own site. `schema` points at the @id that site
// already publishes, so search engines join the two. Used by the structured data and /llms.txt.
export const MEMBERS = [
  {
    name: "Three Hands Healing",
    runBy: "Maria",
    url: "https://3handshealing.com/",
    booking: "https://book.3handshealing.com/",
    about: "EFT tapping, energy healing, bodywork, Qi Gong and Family Constellations, online or in person in Texas.",
    schema: { "@type": "HealthAndBeautyBusiness", "@id": "https://3handshealing.com/#business" },
  },
];
