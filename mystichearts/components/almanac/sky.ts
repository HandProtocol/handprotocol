// The almanac's sky: the moon's phases and the eight turns of the year, worked out from the
// date alone (Meeus, Astronomical Algorithms, ch. 27 and 49; the small planetary terms of ch. 49
// are left out, so a phase is good to a few minutes). Nothing here is fetched or stored.

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const SYNODIC = 29.530588861;
// Dynamical time runs about 70 seconds ahead of the clock in these decades.
const DELTA_T_MS = 70_000;

const fromJde = (jde: number) => new Date((jde - 2440587.5) * DAY_MS - DELTA_T_MS);

// k counts lunations from the new moon of 6 January 2000; a whole k is a new moon, k + 0.5 a full one.
function phaseDate(k: number): Date {
  const T = k / 1236.85;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const M = (2.5534 + 29.1053567 * k - 0.0000014 * T * T) * RAD;
  const Mp = (201.5643 + 385.81693528 * k + 0.0107582 * T * T + 0.00001238 * T ** 3) * RAD;
  const F = (160.7108 + 390.67050284 * k - 0.0016118 * T * T - 0.00000227 * T ** 3) * RAD;
  const O = (124.7746 - 1.56375588 * k + 0.0020672 * T * T + 0.00000215 * T ** 3) * RAD;
  const full = Math.abs(k % 1) > 0.25;
  const c = full
    ? [-0.40614, 0.17302, 0.01614, 0.01043, 0.00734, -0.00515, 0.00209]
    : [-0.4072, 0.17241, 0.01608, 0.01039, 0.00739, -0.00514, 0.00208];
  const sum =
    c[0] * Math.sin(Mp) +
    c[1] * E * Math.sin(M) +
    c[2] * Math.sin(2 * Mp) +
    c[3] * Math.sin(2 * F) +
    c[4] * E * Math.sin(Mp - M) +
    c[5] * E * Math.sin(Mp + M) +
    c[6] * E * E * Math.sin(2 * M) -
    0.00111 * Math.sin(Mp - 2 * F) -
    0.00057 * Math.sin(Mp + 2 * F) +
    0.00056 * E * Math.sin(2 * Mp + M) -
    0.00042 * Math.sin(3 * Mp) +
    0.00042 * E * Math.sin(M + 2 * F) +
    0.00038 * E * Math.sin(M - 2 * F) -
    0.00024 * E * Math.sin(2 * Mp - M) -
    0.00017 * Math.sin(O);
  return fromJde(2451550.09766 + SYNODIC * k + 0.00015437 * T * T - 0.00000015 * T ** 3 + sum);
}

const lunation = (at: Date) => (at.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / DAY_MS / SYNODIC;

export type MoonName = "New moon" | "Waxing crescent" | "First quarter" | "Waxing gibbous" | "Full moon" | "Waning gibbous" | "Last quarter" | "Waning crescent";

export type Moon = {
  /** 0 at new, 0.5 at full, back to 1 at the next new. */
  phase: number;
  /** The lit share of the disc, 0 to 1. */
  lit: number;
  name: MoonName;
  nextFull: Date;
  nextNew: Date;
};

export function moonAt(at: Date): Moon {
  let k = Math.floor(lunation(at));
  if (phaseDate(k).getTime() > at.getTime()) k -= 1;
  if (phaseDate(k + 1).getTime() <= at.getTime()) k += 1;
  const last = phaseDate(k).getTime();
  const next = phaseDate(k + 1).getTime();
  const full = phaseDate(k + 0.5).getTime();
  const now = at.getTime();
  const phase = (now - last) / (next - last);
  const near = (t: number) => Math.abs(now - t) < 0.75 * DAY_MS;
  const quarter = (share: number) => near(last + (next - last) * share);
  const name: MoonName =
    near(last) || near(next) ? "New moon"
    : near(full) ? "Full moon"
    : quarter(0.25) ? "First quarter"
    : quarter(0.75) ? "Last quarter"
    : phase < 0.25 ? "Waxing crescent"
    : phase < 0.5 ? "Waxing gibbous"
    : phase < 0.75 ? "Waning gibbous"
    : "Waning crescent";
  return {
    phase,
    lit: (1 - Math.cos(2 * Math.PI * phase)) / 2,
    name,
    nextFull: full > now ? new Date(full) : phaseDate(k + 1.5),
    nextNew: new Date(next),
  };
}

/** Every new and full moon between two moments, in order. */
export function moonsBetween(from: Date, to: Date): { at: Date; kind: "new" | "full" }[] {
  const out: { at: Date; kind: "new" | "full" }[] = [];
  for (let k = Math.floor(lunation(from)) - 1; ; k += 0.5) {
    const at = phaseDate(k);
    if (at.getTime() > to.getTime()) break;
    if (at.getTime() >= from.getTime()) out.push({ at, kind: Number.isInteger(k) ? "new" : "full" });
  }
  return out;
}

// --- the wheel of the year ---------------------------------------------------------------------

const TERMS: [number, number, number][] = [
  [485, 324.96, 1934.136], [203, 337.23, 32964.467], [199, 342.08, 20.186], [182, 27.85, 445267.112],
  [156, 73.14, 45036.886], [136, 171.52, 22518.443], [77, 222.54, 65928.934], [74, 296.72, 3034.906],
  [70, 243.58, 9037.513], [58, 119.81, 33718.147], [52, 297.17, 150.678], [50, 21.02, 2281.226],
  [45, 247.54, 29929.562], [44, 325.15, 31555.956], [29, 60.93, 4443.417], [18, 155.12, 67555.328],
  [17, 288.79, 4562.452], [16, 198.04, 62894.029], [14, 199.76, 31436.921], [12, 95.39, 14577.848],
  [12, 287.11, 31931.756], [12, 320.81, 34777.259], [9, 227.73, 1222.114], [8, 15.45, 16859.074],
];

// The four quarter days: 0 March equinox, 1 June solstice, 2 September equinox, 3 December solstice.
const MEAN: [number, number, number, number, number][] = [
  [2451623.80984, 365242.37404, 0.05169, -0.00411, -0.00057],
  [2451716.56767, 365241.62603, 0.00325, 0.00888, -0.0003],
  [2451810.21715, 365242.01767, -0.11575, 0.00337, 0.00078],
  [2451900.05952, 365242.74049, -0.06223, -0.00823, 0.00032],
];

function quarterDay(year: number, which: 0 | 1 | 2 | 3): Date {
  const Y = (year - 2000) / 1000;
  const [a, b, c, d, e] = MEAN[which];
  const jde0 = a + b * Y + c * Y * Y + d * Y ** 3 + e * Y ** 4;
  const T = (jde0 - 2451545) / 36525;
  const W = (35999.373 * T - 2.47) * RAD;
  const lambda = 1 + 0.0334 * Math.cos(W) + 0.0007 * Math.cos(2 * W);
  const S = TERMS.reduce((sum, [A, B, C]) => sum + A * Math.cos((B + C * T) * RAD), 0);
  return fromJde(jde0 + (0.00001 * S) / lambda);
}

export type Turn = {
  /** Its place on the wheel, 0 to 7, the winter solstice at 0 and on round the year. */
  spoke: number;
  name: string;
  /** The older name, where the day has one of its own. */
  also?: string;
  at: Date;
};

// The cross-quarter days are kept on their customary dates; noon, so the day reads the same in any zone nearby.
const noon = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day, 18));

function turnsOf(year: number): Turn[] {
  return [
    { spoke: 1, name: "Imbolc", at: noon(year, 2, 1) },
    { spoke: 2, name: "Spring equinox", at: quarterDay(year, 0) },
    { spoke: 3, name: "Beltane", at: noon(year, 5, 1) },
    { spoke: 4, name: "Summer solstice", at: quarterDay(year, 1) },
    { spoke: 5, name: "Lammas", at: noon(year, 8, 1) },
    { spoke: 6, name: "Autumn equinox", at: quarterDay(year, 2) },
    { spoke: 7, name: "Samhain", at: noon(year, 10, 31) },
    { spoke: 0, name: "Winter solstice", at: quarterDay(year, 3) },
  ];
}

/** The turns of the year between two moments, in order. */
export function turnsBetween(from: Date, to: Date): Turn[] {
  const out: Turn[] = [];
  for (let year = from.getUTCFullYear() - 1; year <= to.getUTCFullYear() + 1; year += 1) {
    for (const turn of turnsOf(year)) if (turn.at.getTime() >= from.getTime() && turn.at.getTime() <= to.getTime()) out.push(turn);
  }
  return out;
}

export type Wheel = {
  next: Turn;
  last: Turn;
  /** Where today sits on the wheel in turns of a circle, 0 at the winter solstice. */
  hand: number;
};

export function wheelAt(at: Date): Wheel {
  const year = at.getUTCFullYear();
  const all = [...turnsOf(year - 1), ...turnsOf(year), ...turnsOf(year + 1)];
  const i = all.findIndex((turn) => turn.at.getTime() > at.getTime());
  const last = all[i - 1];
  const next = all[i];
  const share = (at.getTime() - last.at.getTime()) / (next.at.getTime() - last.at.getTime());
  return { next, last, hand: ((last.spoke + share) / 8) % 1 };
}

// --- days, as the land keeps them --------------------------------------------------------------

export const LAND_ZONE = "America/Chicago";

/** YYYY-MM-DD for a moment, on the land's own clock: the form the calendar's days carry. */
export const landDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: LAND_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/** "Wed 23 Dec", on the land's own clock. */
export function landDate(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: LAND_ZONE, weekday: "short", day: "numeric", month: "short" }).formatToParts(at);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("weekday")} ${pick("day")} ${pick("month")}`;
}
