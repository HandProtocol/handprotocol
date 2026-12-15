/**
 * What the work cube shows, one item per face. Clips are screen recordings of
 * the live sites, scrolled down and back up so they loop without a jump
 * (recorded 2026-12-07, 480x480, ~9 s). Keep captions to things that are true
 * of the live site today.
 */

import threeHandsClip from './media/three-hands.mp4?url'
import threeHandsPoster from './media/three-hands.webp?url'
import legacyCareClip from './media/legacy-care.mp4?url'
import legacyCarePoster from './media/legacy-care.webp?url'
import precisionFixClip from './media/precisionfix.mp4?url'
import precisionFixPoster from './media/precisionfix.webp?url'

export type WorkItem =
  | {
      kind: 'project'
      id: string
      name: string
      line: string
      href: string
      clip: string
      poster: string
    }
  | {
      kind: 'note'
      id: string
      title: string
      line: string
    }

export const workItems: WorkItem[] = [
  {
    kind: 'project',
    id: 'three-hands',
    name: 'Three Hands Healing',
    line: 'A calm home for a healing practice, with booking built in.',
    href: 'https://3handshealing.com/',
    clip: threeHandsClip,
    poster: threeHandsPoster,
  },
  {
    kind: 'project',
    id: 'legacy-care',
    name: 'Legacy Care',
    line: 'In-home care, in English and Spanish, one tap from a call.',
    href: 'https://legacycare.llc/',
    clip: legacyCareClip,
    poster: legacyCarePoster,
  },
  {
    kind: 'project',
    id: 'precisionfix',
    name: 'PrecisionFix',
    line: 'Mobile auto repair: book a visit to your driveway.',
    href: 'https://precisionfixmobile.com/',
    clip: precisionFixClip,
    poster: precisionFixPoster,
  },
  {
    kind: 'note',
    id: 'yours',
    title: 'Yours could be next.',
    line: 'Book a time and bring the idea, however rough it is.',
  },
]
