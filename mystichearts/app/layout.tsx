import type { Metadata } from "next";
import { SHARE_IMAGE } from "@/components/share-image";
import { Alegreya_Sans, Alegreya_Sans_SC, Marcellus } from "next/font/google";
import { GATHERINGS, LAND, MEMBERS, VISION } from "@/components/copy";
import "./globals.css";

// The body face: Alegreya Sans, the humanist partner to the display face. It has no 600, so
// semibold text renders at 700. Not preloaded (nor the small capitals): that asked every phone for
// eight files before the first paint, and the page uses two of them there. The browser now fetches
// the ones it meets; until then the size-matched fallback holds the same space.
const sans = Alegreya_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
  preload: false,
  weight: ["400", "500", "700"],
  style: ["normal", "italic"],
});

// The almanac sheet's small capitals (kickers, labels, the ribbons and the doors).
const smallCaps = Alegreya_Sans_SC({
  subsets: ["latin"],
  variable: "--font-sc",
  display: "swap",
  preload: false,
  weight: ["500", "700"],
});

// The display face, for every heading on every page: Marcellus, a clean Roman inscriptional
// face. It has one weight and no italic, so globals.css turns font synthesis off and headings
// render in the true regular. Swap the face here; everything reads --font-display.
const display = Marcellus({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
  weight: "400",
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://mysticheartshealing.com";
const DESCRIPTION =
  "Ten acres of healing land in East Austin: a sober, interfaith home where people gather to heal, to practice, and to live closer to the land and each other.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Mystic Hearts Healing Collective | East Austin",
  description: DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { type: "website", url: "/", siteName: "Mystic Hearts Healing Collective", title: "Mystic Hearts Healing Collective", description: DESCRIPTION, images: [SHARE_IMAGE] },
};

// Structured data for search engines and AI answer engines: who the collective is and where.
// No street address on purpose (it is given with a booked visit). The businesses in the
// collective are `member`s, pointing at the @id each one's own site already publishes.
const ORG_ID = `${SITE_URL}/#organization`;
const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": ORG_ID,
      name: "Mystic Hearts Healing Collective",
      alternateName: "Mystic Hearts",
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/assets/images/logo-gold.png`,
      image: `${SITE_URL}/assets/images/hero-pergola-poster.jpg`,
      description: VISION.body[0],
      slogan: VISION.quote,
      address: { "@type": "PostalAddress", addressLocality: "Austin", addressRegion: "TX", addressCountry: "US" },
      areaServed: { "@type": "City", name: "Austin, Texas" },
      knowsAbout: GATHERINGS.kinds,
      // the spaces belong to the place, not to the organization
      location: {
        "@type": "Place",
        name: "The land at Mystic Hearts",
        address: { "@type": "PostalAddress", addressLocality: "Austin", addressRegion: "TX", addressCountry: "US" },
        amenityFeature: LAND.spaces.map(([name, use]) => ({ "@type": "LocationFeatureSpecification", name, description: use, value: true })),
      },
      member: MEMBERS.map((m) => ({ ...m.schema, name: m.name, url: m.url, description: m.about, founder: { "@type": "Person", name: m.runBy } })),
      potentialAction: {
        "@type": "ReserveAction",
        name: "Visit the land",
        target: "https://book.mysticheartshealing.com/",
      },
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: "Mystic Hearts Healing Collective",
      inLanguage: "en",
      publisher: { "@id": ORG_ID },
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${sans.variable} ${display.variable} ${smallCaps.variable}`}>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA).replace(/</g, "\\u003c") }} />
        {children}
        {/* the visitor notice to HAND (public/assets/visit.js); /privacy says what it sends */}
        <script defer src="/assets/visit.js" />
      </body>
    </html>
  );
}
