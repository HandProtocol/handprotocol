// The offers as they stand in Stripe (Mystic Hearts Healing Collective's account), for Maria's
// prices form at /todo/prices. Session prices are placeholders set 2026-11-28 until Maria answers.
// Keys are the Stripe price lookup keys. Update this file when Stripe changes.

export type Offer = { key: string; brand: "thh" | "mhhc"; name: string; price: number | null; unit: string };

export const OFFERS: Offer[] = [
  { key: "thh_eft", brand: "thh", name: "EFT / Tapping", price: 150, unit: "per session" },
  { key: "thh_constellations", brand: "thh", name: "Systemic Constellations", price: 150, unit: "per session" },
  { key: "thh_emotional_release", brand: "thh", name: "Emotional Release Exercises", price: 120, unit: "per session" },
  { key: "thh_spiritual_counseling", brand: "thh", name: "Spiritual Counseling & Practice", price: 120, unit: "per session" },
  { key: "thh_energy_healing", brand: "thh", name: "Candace Silvers Energy Healing", price: 150, unit: "per session" },
  { key: "thh_bodywork", brand: "thh", name: "Integrated Bodywork · 60 min", price: 120, unit: "per session" },
  { key: "thh_bodywork_90", brand: "thh", name: "Integrated Bodywork · 90 min", price: 170, unit: "per session" },
  { key: "thh_chakra", brand: "thh", name: "Chakra Balancing", price: 120, unit: "per session" },
  { key: "thh_qigong", brand: "thh", name: "Somatic Movement, Qi Gong & Sacred Arts", price: 90, unit: "per session" },
  { key: "thh_pet_distance", brand: "thh", name: "Distance healing session for your pet", price: 85, unit: "per session" },
  { key: "mhhc_house", brand: "mhhc", name: "Healing house rental", price: null, unit: "" },
  { key: "mhhc_support_10", brand: "mhhc", name: "Monthly support", price: 10, unit: "a month" },
  { key: "mhhc_support_25", brand: "mhhc", name: "Monthly support", price: 25, unit: "a month" },
  { key: "mhhc_support_50", brand: "mhhc", name: "Monthly support", price: 50, unit: "a month" },
  { key: "mhhc_gift_once", brand: "mhhc", name: "One-time gift (the giver picks the amount)", price: 25, unit: "suggested, $5 minimum" },
];
