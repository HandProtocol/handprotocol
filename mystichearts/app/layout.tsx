import type { Metadata } from "next";
import { Alegreya_Sans, Alegreya_Sans_SC, Marcellus } from "next/font/google";
import { GATHERINGS, LAND, MEMBERS, VISION } from "@/components/copy";
import { SitePanels } from "@/components/site-panels";
import "./globals.css";

// The body face: Alegreya Sans, the humanist partner to the display face. It has no 600, so
// semibold text renders at 700.
const sans = Alegreya_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
  weight: ["400", "500", "700"],
  style: ["normal", "italic"],
});

// The almanac sheet's small capitals (kickers, labels, the ribbons and the doors).
const smallCaps = Alegreya_Sans_SC({
  subsets: ["latin"],
  variable: "--font-sc",
  display: "swap",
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
  "Ten acres of healing land in East Austin: a sober, interfaith home where people gather to heal, to practice, and to live more connected to the land and to each other.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Mystic Hearts Healing Collective | East Austin",
  description: DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { type: "website", url: "/", siteName: "Mystic Hearts Healing Collective", title: "Mystic Hearts Healing Collective", description: DESCRIPTION, images: ["/assets/images/hero-pergola-poster.jpg"] },
};

// Without JavaScript nothing animates in, so the words the motion would have raised (the hero,
// an open sheet or panel at its own address) are shown as they stand.
const NO_SCRIPT_CSS = '[style*="opacity:0"]{opacity:1!important;transform:none!important}.kohsi-shell[data-status="loading"]{display:none}';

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
      amenityFeature: LAND.spaces.map(([name, use]) => ({ "@type": "LocationFeatureSpecification", name, description: use, value: true })),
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
        <noscript>
          <style>{NO_SCRIPT_CSS}</style>
        </noscript>
        {children}
        {/* the visit and feedback panels, over whatever page is open (/visit/, /feedback/, #visit) */}
        <SitePanels />
      </body>
    </html>
  );
}
