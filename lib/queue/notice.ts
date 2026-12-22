import type { AnnounceLanguage, QueueState, TvNotice, TvNoticeInput, TvNoticeKind } from "./types";

// ---------- 📢 TV notice: paging a vehicle owner, a patient or a companion on the lobby TV ----------
// The board (public/thsc-queue-board.html) has a plain-JS copy of this file: change both together.

/** The notice shows big on the TV for this long after it is sent (or said again), then as a banner. */
export const NOTICE_BIG_MS = 20000;
/** How long staff can keep a notice on the TV; 0 is until stopped. */
export const NOTICE_MINUTES = [1, 3, 5, 10, 0] as const;
export const NOTICE_KINDS: TvNoticeKind[] = ["vehicle", "patient", "companion", "other"];

type Reason = { label: string; en: string; fil: string; tv: string };
/** Ready-made reasons, by kind: what the staff taps, what the TV says in English and Tagalog, and what it shows. */
export const NOTICE_REASONS: Record<TvNoticeKind, Record<string, Reason>> = {
  vehicle: {
    block: { label: "Blocking the driveway", en: "Your vehicle is blocking the driveway.", fil: "Nakaharang po ang inyong sasakyan sa daanan.", tv: "It is blocking the driveway" },
    lights: { label: "Lights are on", en: "The lights of your vehicle are on.", fil: "Nakabukas po ang ilaw ng inyong sasakyan.", tv: "The lights are on" },
    move: { label: "Please move your vehicle", en: "Please move your vehicle.", fil: "Pakiusog po ang inyong sasakyan.", tv: "Please move your vehicle" },
    alarm: { label: "Alarm is on", en: "The alarm of your vehicle is on.", fil: "Tumutunog po ang alarm ng inyong sasakyan.", tv: "The alarm is on" },
  },
  patient: {
    left: { label: "Left something at the counter", en: "You left something at the counter.", fil: "May naiwan po kayo sa counter.", tv: "You left something at the counter" },
    results: { label: "Results are ready", en: "Your results are ready.", fil: "Handa na po ang inyong resulta.", tv: "Your results are ready" },
    finish: { label: "Come back to finish registering", en: "Please come back to finish your registration.", fil: "Pakibalik po para matapos ang inyong registration.", tv: "Please come back to finish your registration" },
  },
  companion: {
    asking: { label: "The patient is asking for you", en: "The patient is asking for you.", fil: "Hinahanap po kayo ng pasyente.", tv: "The patient is asking for you" },
    doctor: { label: "The doctor wants to talk to you", en: "The doctor would like to talk to you.", fil: "Gusto po kayong makausap ng doktor.", tv: "The doctor would like to talk to you" },
  },
  other: {},
};

/** Where to go, by kind (the first is the default); staff can also type another place. */
export const NOTICE_PLACES: Record<TvNoticeKind, string[]> = {
  vehicle: ["parking area", "guard house", "front desk"],
  patient: ["front desk", "cashier", "HMO desk"],
  companion: ["front desk", "nurse station"],
  other: ["front desk"],
};
/** Places that are said with "the": "Please go to the parking area" (but "Please go to Room 3"). */
const COMMON_PLACES = new Set(["parking area", "guard house", "front desk", "cashier", "hmo desk", "nurse station", "concierge", "information desk", "lobby"]);
export const placeWithThe = (place: string) => (COMMON_PLACES.has(place.toLowerCase()) ? `the ${place}` : place);
const capFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "front desk" → "Front desk", "HMO desk" stays. */
export const placeTitle = (place: string) => capFirst(place);

export const noticeActive = (notice: TvNotice | null | undefined, now: number): notice is TvNotice => Boolean(notice && (notice.until === null || now < notice.until));
/** Big (the whole TV) for the first 20 seconds after it was sent or said again, then a banner. */
export const noticeBig = (notice: TvNotice, now: number) => now - notice.shownAt < NOTICE_BIG_MS;

const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
/** "ABC 1234" read letter by letter: "A, B, C, 1, 2, 3, 4"; in Tagalog the digits are said in English words. */
const spokenChars = (text: string, words: boolean) => text.toUpperCase().replace(/[^A-Z0-9]/g, "").split("").map((ch) => (/\d/.test(ch) && words ? DIGITS[Number(ch)] : ch)).join(", ");
/** A queue number as the TV says it: "HMO-02" → "H, M, O, 0, 2"; CL1 is "Clinic 1". */
const spokenNumber = (label: string, words: boolean) => label.split("-").map((part) => (/^CL\d$/.test(part) ? `Clinic ${words ? DIGITS[Number(part[2])] : part[2]}` : spokenChars(part, words))).join(", ");
const sayPlace = (place: string) => placeWithThe(place).replace(/\bHMO\b/g, "H M O");

/** The reason: a ready-made one, or the staff's own words (said as typed). */
function reasonOf(notice: TvNotice): { en: string; fil: string; tv: string } {
  const preset = notice.reason ? NOTICE_REASONS[notice.kind][notice.reason] : undefined;
  if (preset) return preset;
  const text = clean(notice.reasonText, 80);
  if (!text) return { en: "", fil: "", tv: "" };
  const sentence = /[.!?]$/.test(text) ? text : `${text}.`;
  return { en: sentence, fil: sentence, tv: text.replace(/[.]$/, "") };
}

/** What the TV shows: the heading, the big text (plate or number), the line under it, and the Tagalog line. */
export function noticeScreen(notice: TvNotice) {
  const reason = reasonOf(notice);
  const place = placeTitle(notice.place);
  if (notice.kind === "vehicle") {
    const under = [notice.vehicle ? capFirst(notice.vehicle) : "", reason.tv ? (notice.vehicle ? reason.tv.charAt(0).toLowerCase() + reason.tv.slice(1) : reason.tv) : ""].filter(Boolean).join(" · ");
    return { icon: "🚗", heading: "Paging the owner of this vehicle", big: notice.plate ?? "", plate: true, under, place, fil: `Hinahanap po ang may-ari ng sasakyang may plakang ${notice.plate}. Pumunta po sa ${notice.place}.` };
  }
  if (notice.kind === "patient") return { icon: "🔎", heading: "We are looking for patient number", big: notice.number ?? "", plate: false, under: reason.tv, place, fil: `Hinahanap po ang pasyenteng may numerong ${notice.number}. Pumunta po sa ${notice.place}.` };
  if (notice.kind === "companion") return { icon: "👥", heading: "We are looking for the companion of patient number", big: notice.number ?? "", plate: false, under: reason.tv, place, fil: `Hinahanap po ang kasama ng pasyenteng may numerong ${notice.number}. Pumunta po sa ${notice.place}.` };
  return { icon: "📢", heading: notice.title || "Announcement", big: "", plate: false, under: notice.message ?? "", place: notice.place ? place : "", fil: "" };
}
/** One line for the TV banner and the staff strip. */
export function noticeSummary(notice: TvNotice) {
  if (notice.kind === "vehicle") return `Owner of vehicle ${notice.plate}${notice.vehicle ? ` · ${capFirst(notice.vehicle)}` : ""}`;
  if (notice.kind === "patient") return `Looking for patient number ${notice.number}`;
  if (notice.kind === "companion") return `Looking for the companion of patient number ${notice.number}`;
  return `${notice.title || "Announcement"}${notice.message ? ` · ${notice.message}` : ""}`;
}

export type NoticeLine = { text: string; lang: "en-US" | "fil-PH" };
/** What the TV says, in the clinic's announcement language(s). An "Other message" is read once, as typed. */
export function noticeSpeech(notice: TvNotice, language: AnnounceLanguage = "en"): NoticeLine[] {
  const reason = reasonOf(notice);
  const go = notice.place ? ` Please go to ${sayPlace(notice.place)}.` : "";
  const goFil = notice.place ? ` Pakipunta po sa ${placeWithThe(notice.place).replace(/^the /, "").replace(/\bHMO\b/g, "H M O")}.` : "";
  const r = reason.en ? ` ${reason.en}` : "";
  const rFil = reason.fil ? ` ${reason.fil}` : "";
  let en: string;
  let fil: string;
  if (notice.kind === "vehicle") {
    const plate = notice.plate ?? "";
    en = `Attention please. Paging the owner of ${notice.vehicle ? `the ${notice.vehicle}, ` : "the vehicle with "}plate number ${spokenChars(plate, false)}.${r}${go} Thank you.`;
    fil = `Paunawa po. Hinahanap po ang may-ari ng ${notice.vehicle ? `${notice.vehicle}, na may ` : "sasakyang may "}plakang ${spokenChars(plate, true)}.${rFil}${goFil} Salamat po.`;
  } else if (notice.kind === "patient" || notice.kind === "companion") {
    const who = notice.kind === "companion" ? "the companion of patient number" : "patient number";
    const whoFil = notice.kind === "companion" ? "ang kasama ng pasyenteng may numerong" : "ang pasyenteng may numerong";
    en = `Attention please. We are looking for ${who} ${spokenNumber(notice.number ?? "", false)}.${r}${go} Thank you.`;
    fil = `Paunawa po. Hinahanap po ${whoFil} ${spokenNumber(notice.number ?? "", true)}.${rFil}${goFil} Salamat po.`;
  } else {
    const text = `${notice.title ? `${notice.title}. ` : ""}${notice.message ?? ""}`.trim();
    return [language === "fil" ? { lang: "fil-PH", text: `Paunawa po. ${text}${goFil}` } : { lang: "en-US", text: `Attention please. ${text}${go}` }];
  }
  const english: NoticeLine = { lang: "en-US", text: en };
  const tagalog: NoticeLine = { lang: "fil-PH", text: fil };
  return language === "en" ? [english] : language === "fil" ? [tagalog] : [english, tagalog];
}

/** The action that sends a notice: checks what staff typed and puts it on the TV (one notice at a time). */
export function sendNotice(state: QueueState, input: TvNoticeInput, now: number, by: string | undefined, newId: () => string, numberOf: (visitId: string) => string | null): TvNotice | string {
  const kind = NOTICE_KINDS.includes(input?.kind as TvNoticeKind) ? (input.kind as TvNoticeKind) : null;
  if (!kind) return "Choose what the notice is for.";
  const reasons = NOTICE_REASONS[kind];
  const reason = typeof input.reason === "string" && reasons[input.reason] ? input.reason : undefined;
  const reasonText = reason ? "" : clean(input.reasonText, 80);
  const place = clean(input.place, 40) || (kind === "other" ? "" : NOTICE_PLACES[kind][0]);
  const times = Math.min(3, Math.max(1, Math.round(Number(input.times) || 2)));
  const minutes = (NOTICE_MINUTES as readonly number[]).includes(Number(input.minutes)) ? Number(input.minutes) : 3;
  const notice: TvNotice = { id: newId(), kind, place, times, at: now, shownAt: now, until: minutes ? now + minutes * 60000 : null };
  if (reason) notice.reason = reason;
  if (reasonText) notice.reasonText = reasonText;
  if (by) notice.by = by;
  if (kind === "vehicle") {
    notice.plate = clean(input.plate, 12).toUpperCase();
    if (!/[A-Z0-9]/.test(notice.plate)) return "Type the plate number.";
    const vehicle = clean(input.vehicle, 40);
    if (vehicle) notice.vehicle = vehicle;
  } else if (kind === "patient" || kind === "companion") {
    // Only the queue number is shown and said, never the patient's name.
    const number = typeof input.visitId === "string" ? numberOf(input.visitId) : null;
    if (!number) return "Choose the patient's queue number from today's patients.";
    notice.visitId = input.visitId;
    notice.number = number;
  } else {
    const title = clean(input.title, 60);
    const message = clean(input.message, 160);
    if (!message) return "Type the message to show on the TV.";
    if (title) notice.title = title;
    notice.message = message;
  }
  state.notice = notice;
  return notice;
}
