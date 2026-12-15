/*
  Opens the command palette from a button (sidebar Search, mobile header).
  The palette listens for this event alongside cmd+K / ctrl+K.
*/
export const OPEN_PALETTE_EVENT = "hand:command-palette-open";

export function openCommandPalette() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}
