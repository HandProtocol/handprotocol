import { chapterMetadata } from "@/components/chapter-route";
import { MysticHeartsPage } from "@/components/mystic-hearts-page";

// The home page with the "principles" chapter open, at its own address so search engines can read it.
export const metadata = chapterMetadata("principles");

export default function Page() {
  return <MysticHeartsPage initialChapter="principles" />;
}
