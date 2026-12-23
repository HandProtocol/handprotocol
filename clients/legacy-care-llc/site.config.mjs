export default {
  "slug": "legacy-care-llc",
  "name": "Legacy Care LLC",
  "productionUrl": "https://legacycare.llc",
  "netlifySiteId": "5a3d778d-9067-470c-82fa-330fbefe5d15",
  "supabase": {
    "projectRef": "vconmgerblqbworcqkvr",
    "schema": "command"
  },
  "assetVersion": "20261222a",
  // The link preview is cut to 1200 by 630. From the top it keeps the flyer's
  // name and headline whole; from the middle it cuts through them.
  "seo": { "ogPosition": "top" },
  "fonts": {
    "googleCss": "https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;600;700;800&family=Allura&display=swap",
    "display": "'Rubik', system-ui, sans-serif",
    "body": "'Rubik', system-ui, sans-serif"
  },
  "theme": {
    "bg": "#fafdff",
    "accent": "#1c65c8",
    "paper": "#fafdff",
    "paper-2": "#f2f8fd",
    "sky-pale": "#e5f3ff",
    "sky-light": "#d1eaff",
    "sky": "#82b6ec",
    "sky-deep": "#5596dc",
    "blue": "#1c65c8",
    "blue-text": "#0250ae",
    "navy": "#0a2c71",
    "navy-deep": "#061f50",
    "ink": "#18243a",
    "ink-2": "#404e63",
    "ink-3": "#637082",
    "on-navy": "#f7fafe",
    "on-navy-2": "#c6daee",
    "gold": "#f7cb58",
    "gold-deep": "#e2a520",
    "line": "#d5dfea",
    "line-navy": "#2b4c83",
    "admin": {
      "r": "10px",
      "r-lg": "24px",
      "r-btn": "999px",
      "r-pill": "999px",
      "label-transform": "uppercase",
      "label-spacing": "0.1em",
      "display-weight": "800",
      "display-spacing": "-0.02em",
      "btn-weight": "700",
      "btn-primary-bg": "var(--navy)",
      "btn-primary-shadow": "none"
    }
  },
  "logo": "<svg class=\"mark\" viewBox=\"0 0 32 32\" aria-hidden=\"true\"><circle cx=\"16\" cy=\"16\" r=\"14\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"/><path d=\"M16 25S6 19 6 12a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 7-8 12-8 13Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"/></svg>",
  "nav": [
    {
      "id": "services",
      "label": "Services"
    },
    {
      "id": "about",
      "label": "About"
    },
    {
      "id": "process",
      "label": "How it works"
    },
    {
      "id": "contact",
      "label": "Contact"
    }
  ],
  "labels": {
    "services": "Our services",
    "about": "About Emma",
    "process": "How it works",
    "book": "Contact"
  },
  "media": {
    "seed": [
      {
        "path": "/img/hero.webp",
        "width": 1343,
        "height": 680,
        "alt": "A Legacy Care caregiver in a blue polo sitting beside a smiling older woman on her living-room couch, holding her hands",
        "category": "Legacy Care",
        "featured": true,
        "placeholder": false
      },
      {
        "path": "/img/meal.webp",
        "width": 809,
        "height": 699,
        "alt": "A caregiver handing a plate of fresh food to a smiling older woman at her kitchen table",
        "category": "Legacy Care",
        "featured": false,
        "placeholder": false
      },
      {
        "path": "/img/hands.webp",
        "width": 685,
        "height": 621,
        "alt": "A younger pair of hands gently holding an older pair of hands",
        "category": "Legacy Care",
        "featured": false,
        "placeholder": false
      },
      {
        "path": "/img/walk.webp",
        "width": 850,
        "height": 657,
        "alt": "A caregiver walking arm in arm with an older woman using a cane along a garden path",
        "category": "Legacy Care",
        "featured": false,
        "placeholder": false
      },
      {
        "path": "/img/hero.webp",
        "width": 1343,
        "height": 680,
        "alt": "",
        "category": "Legacy Care",
        "featured": false,
        "placeholder": false
      },
      {
        "path": "/img/logo.webp",
        "width": 805,
        "height": 1054,
        "alt": "Legacy Care LLC. Compassion. Dignity. Legacy.",
        "category": "Legacy Care",
        "featured": false,
        "placeholder": false
      }
    ],
    "placeholderPalette": [
      "#1c65c8",
      "#0a2c71",
      "#82b6ec",
      "#f7cb58"
    ]
  },
  "madeBy": {
    "label": "Made by HAND",
    "href": "https://handprotocol.org"
  },
  // The generated netlify.toml forces a 301 from legacy-care-llc.netlify.app
  // to productionUrl, so the old address is never a second copy of the site.
  "netlify": {
    "siteName": "legacy-care-llc"
  }
};
