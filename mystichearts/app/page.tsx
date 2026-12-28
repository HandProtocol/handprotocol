import { MysticHeartsPage } from "@/components/mystic-hearts-page";

const images = `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/assets/images`;

// The poster is a CSS background, which the browser finds late: name it in the head, in the cut
// this screen shows (the same split as .hero-poster in globals.css).
export default function Home() {
  return (
    <>
      <link rel="preload" as="image" href={`${images}/hero-pergola-poster-tall.webp`} type="image/webp" media="(max-aspect-ratio: 7/10)" />
      <link rel="preload" as="image" href={`${images}/hero-pergola-poster.jpg`} media="not all and (max-aspect-ratio: 7/10)" />
      <MysticHeartsPage />
    </>
  );
}
