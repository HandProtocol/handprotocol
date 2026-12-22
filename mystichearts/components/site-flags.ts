// One switch for the landing page (2026-12-21). Off by default: the scroll-into-the-almanac landing
// was the owner's own choice (2026-12-12), so the readable page waits for his yes. To turn it on,
// set this to true and publish.
//   true:  the hero, then the four chapters as ordinary sections to read on the way down, with one
//          navigation (components/site-bar.tsx) and the almanac as an extra opened by a button.
//   false: three scroll stops on a pinned stage, the last one opening the almanac, with the stop
//          rail and one row of navigation (the four chapters and Say hello).
// The footer and the dates line under the hero buttons are on either way.
export const READABLE_SECTIONS: boolean = false;
