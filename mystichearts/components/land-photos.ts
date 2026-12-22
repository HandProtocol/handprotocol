// Photos of the land in daylight, for the gallery in The land (components/land-gallery.tsx).
// The gallery stays hidden until there are at least LAND_PHOTOS_MIN here.
//
// To add one: put the file in public/assets/images/land/ (WebP or JPEG, about 1600px wide, under
// 300 KB) and add a line. Only the collective's own photos, and nobody recognisable in them unless
// that person has said yes. The first photo is shown large.
//   { src: "/assets/images/land/lawn.webp", width: 1600, height: 1067, caption: "...", alt: "..." },

export type LandPhoto = {
  src: string;
  width: number;
  height: number;
  /** the short line under the photo, in the collective's words */
  caption: string;
  /** what the photo shows, for people who cannot see it */
  alt: string;
};

export const LAND_PHOTOS_MIN = 3;

export const LAND_PHOTOS: LandPhoto[] = [];
