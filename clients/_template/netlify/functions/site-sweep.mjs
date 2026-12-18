// Once a day: deletes photos removed more than 30 days ago (lib/media-store.mjs)
// and the door's old drafts and call records (lib/door.mjs). Does nothing on a
// site whose database has not had the SQL yet (gen-migration.mjs --door).

import { config as site } from './lib/config.mjs';
import { dbConfigured } from './lib/db.mjs';
import { sweepDoor } from './lib/door.mjs';
import { sweepMedia } from './lib/media-store.mjs';

export async function runSweep(now = Date.now()) {
  if (!dbConfigured()) return { ok: false, reason: 'db-unconfigured' };
  const media = await sweepMedia(now);
  const door = await sweepDoor(now);
  if (media.deleted) console.log(`[${site.slug}] sweep: ${media.deleted} removed photo(s) deleted after 30 days`);
  return { ok: true, media, door };
}

export default async () => new Response(JSON.stringify(await runSweep()), { status: 200, headers: { 'Content-Type': 'application/json' } });

export const config = { schedule: '@daily' };
