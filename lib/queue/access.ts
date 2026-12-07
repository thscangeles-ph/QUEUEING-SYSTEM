// 🔑 Co-admin: an administrator gives a person access to some parts of System configuration only.
// A co-admin sees only those parts and can change only the settings that belong to them
// (the queue server checks every change, so other settings cannot be changed even by a crafted request).

export type AccessArea = { id: string; label: string; keys: string[] };

/** The parts of System configuration a co-admin can be given, and the settings each one changes. */
export const ACCESS_AREAS: AccessArea[] = [
  { id: "stations", label: "Stations (procedures and charges)", keys: ["stations"] },
  { id: "clinic", label: "Clinic name, TV message, vital signs area", keys: ["clinicName", "ticker", "vitalsPlace"] },
  { id: "doctors", label: "🩺 Doctors", keys: ["physicians"] },
  { id: "waiting", label: "⏱ Estimated waiting time", keys: ["waitMinutes"] },
  { id: "tvLayout", label: "📺 TV layout", keys: ["tvLayout"] },
  { id: "tvVideo", label: "TV video & slideshow", keys: ["tvMedia", "slideSeconds", "youtube", "videoSound", "videoVolume"] },
  { id: "tvScreens", label: "📺 TV screens", keys: ["tvScreens", "tvSameOnAll"] },
  { id: "announcements", label: "Announcements (voice)", keys: ["announceLanguage"] },
  { id: "numberTags", label: "Number tags", keys: ["numberTags"] },
  { id: "cards", label: "🪪 Laminated cards", keys: ["cardsOn", "cardCount", "cardCounters", "cardLabel", "hmoCardsOn", "hmoCardCount", "hmoCardCounters", "hmoCardLabel"] },
  { id: "kiosk", label: "Kiosk & slip printer", keys: ["slipPrinter", "slipWidth"] },
  { id: "qr", label: "QR code poster and patient Wi-Fi", keys: ["qrAddress", "patientWifi"] },
  { id: "display", label: "Display connection", keys: ["displayConnection", "serverTv"] },
  { id: "telegram", label: "🔔 Patient reminders (Telegram)", keys: ["sms"] },
  { id: "history", label: "📅 History and Excel reports", keys: [] },
  { id: "clearQueue", label: "🧹 Clear today's queue", keys: [] },
];

const AREA_IDS = new Set(ACCESS_AREAS.map((area) => area.id));

/** A co-admin's access list: known parts only, no repeats, in the list's order. */
export function cleanAccess(list: unknown): string[] {
  const chosen = new Set(Array.isArray(list) ? list.map(String).filter((id) => AREA_IDS.has(id)) : []);
  return ACCESS_AREAS.map((area) => area.id).filter((id) => chosen.has(id));
}

/** The settings a co-admin with this access may change. */
export function accessKeys(access: string[] | undefined): Set<string> {
  return new Set(ACCESS_AREAS.filter((area) => access?.includes(area.id)).flatMap((area) => area.keys));
}
