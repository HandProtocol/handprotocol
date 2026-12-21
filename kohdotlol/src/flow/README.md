# The Infinite Flow

koh.lol's homepage: a cinematic booking page. One 32 s film is driven by a state
machine, and each booking step releases the next stretch of it.

- `config/timeline.ts`: the only place with timestamps. Every state, range, speed, crop and interface position.
- `cinematic/`: the engine (two video layers and posters over one film), the stage, the spatial effects, the loading veil.
- `booking/`: the adapter contract (`types.ts`), the Kohsi adapter, a mock, and `useBooking`. Nothing here imports anything cinematic.
- `booking/ui/`, `experience/`: the container, the progress pools, the corner controls, sound, preferences.
- `FlowPage.tsx`: the director. It reads booking and tells the film where to rest.
- `playground/`: development only, at `/playground`. Scrub the film, drag state edges, preview transitions and phone crops, then copy the timeline back into `config/timeline.ts`.

## Video on, video off

The film plays by itself for everybody until they press Stop video in the corner
(remembered in localStorage).

A phone may refuse to play without a tap (Brave on iPhone, Low Power Mode), or say nothing at
all, so the opening never depends on the film:

- `index.html` shows the film's first frame and a Skip button before any code has arrived.
- Skip stays in the same place until the booking is up, and goes straight to it.
- The film is asked to play at once, under its poster. An iPhone loads only the file's header until then.
- Refused, or not seen to play within 1.5 s: a full-width Enter button, whose tap starts it, silent.
- Not refused but still not playing after 6 s: booking opens over stills.

A system set to reduce motion is asked first, and also offered "Enter without video".
Nothing moves before the visitor chooses. If the film cannot load or play, stills stand in
and booking carries on.

`scripts/ios-film-check.mjs` walks all of this in Playwright's WebKit. It cannot stand in for a real iPhone.

## What moves while a step waits

Every booking step holds one frame and its water keeps moving; the camera never loops.
The first step plays a steadied clip (`WaterLoop`). The others are drawn by `LivingWater`:
pool ripples, the falls in the picture running, and pool light on the stone.
It draws from the film's own held frame (the still only if the film has none), so it lines up with
wherever the film stopped. Where each one is in the picture is in `cinematic/waterScenes.ts`. On a phone the panel covers the
pool, so on steps with no falling water the pool light is what moves. Move only water that is in the
picture: water drawn into its dark parts caught the stair shadows and looked pasted on.

## Crop and stops

The crop glides from one place's focal point to the next in `CinematicStage` (`useCropGlide`), frame by
frame for stills and film alike: WebKit does not animate `object-position` on a video, so a CSS
transition left the film snapping sideways on iPhones. The camera eases into a held frame over its last film second
and is stopped one frame early; if a stalled phone still carries it more than six frames past, it settles
back onto the frame the way Back does.

## Going back

Back dissolves to the earlier place rather than playing the film backwards. The card stays up and only
its contents change (on a phone; on a wider screen it changes sides, so it leaves and comes back). The
outgoing picture fades off the still of the earlier place, and the film takes over on that same frame
once it has landed there, so a frame shown mid-seek is never seen.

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
