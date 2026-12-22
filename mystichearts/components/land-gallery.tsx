import { LAND_PHOTOS, LAND_PHOTOS_MIN } from "./land-photos";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

// The land in daylight: the first photo large, the rest beside and under it, each with a short
// caption. Not there at all until land-photos.ts holds enough of them.
export function LandGallery() {
  if (LAND_PHOTOS.length < LAND_PHOTOS_MIN) return null;
  return (
    <ul className="rs-photos" aria-label="Photos of the land">
      {LAND_PHOTOS.map((photo) => (
        <li key={photo.src}>
          <figure>
            <img src={`${basePath}${photo.src}`} alt={photo.alt} width={photo.width} height={photo.height} loading="lazy" decoding="async" />
            <figcaption>{photo.caption}</figcaption>
          </figure>
        </li>
      ))}
    </ul>
  );
}
