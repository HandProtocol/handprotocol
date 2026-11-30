import { chapterMetadata } from "@/components/chapter-route";
import { MysticHeartsPage } from "@/components/mystic-hearts-page";

// The home page with the "land" chapter open, at its own address so search engines can read it.
export const metadata = chapterMetadata("land");

export default function Page() {
  return <MysticHeartsPage initialChapter="land" />;
}
