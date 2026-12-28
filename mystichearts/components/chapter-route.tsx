import type { Metadata } from "next";
import { SHARE_IMAGE } from "./share-image";
import { chapterInfo, type ChapterKey } from "./copy";

// Metadata for a chapter's own address (/vision/, /how-we-live/, /the-land/, /gatherings/).
export function chapterMetadata(key: ChapterKey): Metadata {
  const { path, title, description } = chapterInfo(key);
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      url: path,
      siteName: "Mystic Hearts Healing Collective",
      title,
      description,
      images: [SHARE_IMAGE],
    },
  };
}
