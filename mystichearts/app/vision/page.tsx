import { chapterMetadata } from "@/components/chapter-route";
import { MysticHeartsPage } from "@/components/mystic-hearts-page";

// The home page with the "vision" chapter open, at its own address so search engines can read it.
export const metadata = chapterMetadata("vision");

export default function Page() {
  return <MysticHeartsPage initialChapter="vision" />;
}
