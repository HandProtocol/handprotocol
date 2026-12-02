# The Infinite Flow

koh.lol's homepage: a cinematic booking page. One 32 s film is driven by a state
machine, and each booking step releases the next stretch of it.

- `config/timeline.ts`: the only place with timestamps. Every state, range, speed, crop and interface position.
- `cinematic/`: the engine (two video layers and posters over one film), the stage, the spatial effects, the loading veil.
- `booking/`: the adapter contract (`types.ts`), the Kohsi adapter, a mock, and `useBooking`. Nothing here imports anything cinematic.
- `booking/ui/`, `experience/`: the container, the progress pools, the corner controls, sound, preferences.
- `FlowPage.tsx`: the director. It reads booking and tells the film where to rest.
- `playground/`: development only, at `/playground`. Scrub the film, drag state edges, preview transitions and phone crops, then copy the timeline back into `config/timeline.ts`.

## Run

```bash
npm run dev            # mock bookings: nothing is sent. /playground is the timeline tool.
npm run type-check:flow
/home/koh/.local/bin/test-gate npm run test:flow
npm run media          # rebuild film, posters and audio from media-src/ (needs ffmpeg)
```

Development books against the mock. `/?adapter=kohsi` reads the real services and
times; sending a request that way is real and notifies koH. `/?fail=boot`,
`slot_unavailable`, `network`, `already_requested`, `availability` rehearse failures.

Production (`.env.production`) books through Kohsi, tenant `kohdotlol`, with its
publishable key. Every service is request mode: the page says the request is with
koH and never says confirmed unless Kohsi did.

After changing a rest state's range in `config/timeline.ts`, run `npm run media`
so the posters follow.
