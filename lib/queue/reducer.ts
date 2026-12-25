import type { ActionResult, AnnounceLanguage, Announcement, Billing, Card, CardBox, NumberGroup, PatientKind, PhysicianRequest, TaggedGroup, QueueAction, QueueState, Settings, SmsSettings, Station, Step, TimedReturn, Visit, VisitEvent, VisitInput, TvScreen, WaitMinutes, PatientWifi, TvLayout } from "./types";
import { accessKeys } from "./access";
import { slipWidthOf } from "./escpos";
import { configPinOk, hashConfigPin } from "./pin";
import { smsSettingsOf, smsTextOf } from "./sms";
import { cleanTvMedia, type TvMedia } from "./youtube";
import { noticeActive, sendNotice } from "./notice";
import { publicDoctors, setClinicDoctor, tagDoctors } from "./clinic-doctor";

export const TIME_ZONE = "Asia/Manila";
const MAX_ANNOUNCEMENTS = 20;
const MAX_STEPS = 10;

export const DEFAULT_CLINIC = "The Heart Specialists Clinic";
/** The clinic's name as set in System configuration. */
export const clinicNameOf = (settings?: Partial<Settings>) => clean(settings?.clinicName, 80) || DEFAULT_CLINIC;

/** Age in whole years on a day ("YYYY-MM-DD"), from a birthday ("YYYY-MM-DD"). */
export function ageOn(birthDate: string, day: string): number {
  const [by, bm, bd] = birthDate.split("-").map(Number);
  const [y, m, d] = day.split("-").map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/** A birthday from the registration form as "YYYY-MM-DD": "" when none was given, null when it is not a real past date. */
export function birthDateOf(value: unknown, today: string): string | null {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return iso > today ? null : iso;
}

/** A clinic's pre-registered patients who have not arrived yet: in the order staff set, otherwise by appointment time, then number. */
export function preRegisteredList(state: QueueState, clinic: string | null): Visit[] {
  return state.visits
    .filter((visit) => visit.expected && !visit.cancelled && clinicOf(visit.kind) === clinic)
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.appointment || "99:99").localeCompare(b.appointment || "99:99") || a.seq - b.seq);
}

/** The purposes of a visit a patient can choose on the QR check-in page; each test or procedure brings its station. */
export function purposeOptions(settings: Settings): { label: string; station?: string }[] {
  const options: { label: string; station?: string }[] = [{ label: "Doctor consultation" }];
  const seen = new Set<string>();
  for (const station of settings.stations.filter((item) => item.active && ["procedure", "laboratory", "imaging"].includes(item.service))) {
    // "2D Echo 1" and "2D Echo 2" are one choice for the patient.
    const label = station.name.replace(/\s+\d+$/, "");
    if (seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    options.push({ label, station: station.code });
  }
  options.push({ label: "Get results / medical certificate" }, { label: "Other" });
  return options;
}

/** The stations for the purposes a patient chose, in the order of the choices, to start the Concierge's services list. */
export function purposeStations(settings: Settings, purposes: string[] = []): string[] {
  const options = purposeOptions(settings);
  return [...new Set(purposes.map((purpose) => options.find((option) => option.label === purpose)?.station).filter((code): code is string => Boolean(code)))];
}

/** Checks the number tags from System configuration: 1 to 5 letters or digits, starting with a letter, each used once. */
/** The TV screens list: up to 12 TVs, each with a short id for its address, a name and its stations. */
export function tvScreensOf(input: unknown, codes: string[]): TvScreen[] {
  const used = new Set<string>();
  const screens: TvScreen[] = [];
  for (const raw of Array.isArray(input) ? input.slice(0, 12) : []) {
    const name = clean(raw?.name, 40);
    if (!name) continue;
    let id = clean(raw?.id, 24).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "tv";
    for (let n = 2; used.has(id); n++) id = `${id.replace(/-\d+$/, "")}-${n}`;
    used.add(id);
    const stations = Array.isArray(raw?.stations) ? [...new Set(raw.stations.map((code: unknown) => String(code)).filter((code: string) => codes.includes(code)))] as string[] : [];
    screens.push({ id, name, stations, registration: Boolean(raw?.registration), ...(raw?.connection === "wifi" || raw?.connection === "lan" ? { connection: raw.connection } : {}), ...(raw?.media === "pictures" || raw?.media === "none" ? { media: raw.media } : {}) });
  }
  return screens;
}

export function numberTagsOf(input: unknown): Partial<Record<TaggedGroup, string>> | string {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const tags: Partial<Record<TaggedGroup, string>> = {};
  for (const group of Object.keys(DEFAULT_NUMBER_TAGS) as TaggedGroup[]) {
    const tag = String(raw[group] ?? "").trim().toUpperCase().replace(/-+$/, "");
    if (!tag || tag === DEFAULT_NUMBER_TAGS[group]) continue;
    if (!/^[A-Z][A-Z0-9]{0,4}$/.test(tag)) return `Number tag "${tag}": use 1 to 5 letters or numbers, starting with a letter (e.g. HMO, CL1).`;
    tags[group] = tag;
  }
  const used = (Object.keys(DEFAULT_NUMBER_TAGS) as TaggedGroup[]).map((group) => tags[group] ?? DEFAULT_NUMBER_TAGS[group]);
  const twice = used.find((tag, index) => used.indexOf(tag) !== index);
  if (twice) return `Number tag ${twice} is used twice. Give each group its own tag.`;
  return tags;
}

/** The address patients' phones open from the QR code poster, e.g. "http://172.16.100.62:3000": "" means automatic, null means it is not an address. */
export function qrAddressOf(value: unknown): string | null {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (/\s/.test(text)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
    return /^https?:$/.test(url.protocol) && /^([a-z0-9-]+\.)*[a-z0-9-]+$|^\[[0-9a-f:.]+\]$/i.test(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}

export const DEFAULT_SETTINGS: Settings = {
  stations: [
    { code: "C1", name: "Consultation 1", service: "consultation", location: "Clinic Room 1", selfCheckIn: true, active: true },
    { code: "C2", name: "Consultation 2", service: "consultation", location: "Clinic Room 2", selfCheckIn: true, active: true },
    { code: "C3", name: "Consultation 3", service: "consultation", location: "Clinic Room 3", selfCheckIn: true, active: true },
    { code: "E1", name: "2D Echo 1", service: "procedure", location: "2D Echo Room 1", selfCheckIn: false, active: true, vitals: true },
    { code: "E2", name: "2D Echo 2", service: "procedure", location: "2D Echo Room 2", selfCheckIn: false, active: true, vitals: true },
    { code: "ECG", name: "ECG", service: "procedure", location: "ECG Room", selfCheckIn: false, active: true },
    { code: "ABPM", name: "ABPM", service: "procedure", location: "ABPM Room", selfCheckIn: false, active: true },
    { code: "HT", name: "Holter", service: "procedure", location: "Holter Room", selfCheckIn: false, active: true },
    { code: "TM", name: "Treadmill", service: "procedure", location: "Treadmill Room", selfCheckIn: false, active: true },
    { code: "ABI", name: "ABI", service: "procedure", location: "ABI Room", selfCheckIn: false, active: true },
    { code: "BIO", name: "Biosensor", service: "procedure", location: "Biosensor Room", selfCheckIn: false, active: true },
    { code: "WT", name: "6-Minute Walk", service: "procedure", location: "6-Minute Walk Area", selfCheckIn: false, active: true },
    { code: "L1", name: "Laboratory", service: "laboratory", location: "Laboratory", selfCheckIn: false, active: true },
    { code: "HD", name: "HMO Desk", service: "hmo", location: "HMO Desk", selfCheckIn: false, active: true },
    { code: "CA", name: "Cashier", service: "cashier", location: "Cashier", selfCheckIn: false, active: true },
    { code: "XR", name: "X-ray", service: "imaging", location: "X-ray Room", selfCheckIn: false, active: true },
    { code: "US", name: "Ultrasound", service: "imaging", location: "Ultrasound Room", selfCheckIn: false, active: true },
    { code: "CN", name: "Concierge", service: "other", location: "Concierge", selfCheckIn: false, active: true },
  ],
  cardCount: 50,
  cardsOn: false,
  cardCounters: ["Concierge 1", "Concierge 2"],
  cardLabel: "Laminated card",
  hmoCardsOn: false,
  hmoCardCount: 30,
  hmoCardCounters: ["HMO Desk 1", "HMO Desk 2"],
  hmoCardLabel: "HMO card",
  ticker: "Please wait for your queue number to be called. Senior citizens, PWDs and pregnant patients are served through the priority lane.",
};

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
export const clinicDay = (now: number) => dayFormat.format(new Date(now));

export function newId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function emptyState(now: number, settings: Settings = DEFAULT_SETTINGS): QueueState {
  return { day: clinicDay(now), nextSeq: 1, nextHmoSeq: 1, nextClinicSeq: {}, visits: [], cards: [], announcements: [], settings: structuredClone(settings) };
}

/** Queues reset at midnight Manila time; settings carry over, and so do pre-registered patients who have not arrived yet. */
export function ensureDay(state: QueueState | null | undefined, now: number): QueueState {
  if (!state) return emptyState(now);
  return state.day === clinicDay(now) ? state : freshQueue(state, now);
}

/** Pre-registered Clinic 1–3 and Procedures patients who have not arrived yet (e.g. tomorrow's schedule entered today). */
export const keptPreRegistered = (state: QueueState) =>
  state.visits.filter((visit) => visit.expected && !visit.cancelled && !visit.clearedAt && (PRESCHEDULED_KINDS as readonly string[]).includes(visit.kind));

/**
 * An empty queue (a new day, or Clear today's queue) that keeps the settings and the pre-registered patients who have not
 * arrived yet, with their numbers; new pre-scheduled numbers go on after them.
 */
export function freshQueue(state: QueueState, now: number): QueueState {
  const next = emptyState(now, state.settings);
  const kept = keptPreRegistered(state);
  next.visits = structuredClone(kept);
  for (const visit of kept) {
    const group = numberGroup(visit.kind) as Exclude<NumberGroup, "R" | "H">;
    next.nextClinicSeq = { ...next.nextClinicSeq, [group]: Math.max(next.nextClinicSeq?.[group] ?? 1, visit.seq + 1) };
  }
  // Numbers printed ahead of time stay kept for their day (today's too, after Clear today's queue).
  const reserved = (state.reserved ?? []).filter((item) => item.day >= next.day);
  if (reserved.length) next.reserved = structuredClone(reserved);
  return next;
}

const pad2 = (seq: number) => String(seq).padStart(2, "0");

/** Patients of Clinic 1, 2 and 3, and of Procedures (P4: scheduled procedures such as 2D Echo or Treadmill): each has its own numbering, like HMO. */
export const CLINIC_KINDS = ["P1", "P2", "P3", "P4"] as const;
/** Clinic 1–3 patients pre-registered before they came: a separate numbering per clinic (PS1-01 …), so no two patients share a number. */
export const PRESCHEDULED_KINDS = ["S1", "S2", "S3", "S4"] as const;
/** Clinic 1–3: a pre-scheduled patient's walk-in kind (PS1 → CL1) and back. Their numbers run on together, so the number stays the same. */
const WALK_IN_OF: Partial<Record<PatientKind, PatientKind>> = { S1: "P1", S2: "P2", S3: "P3" };
const SCHEDULED_OF: Partial<Record<PatientKind, PatientKind>> = { P1: "S1", P2: "S2", P3: "S3" };
/** The pre-scheduled kind of a clinic: P1 → S1. */
export const prescheduledKind = (kind: PatientKind): PatientKind => (/^[PS][1-4]$/.test(kind) ? (`S${kind[1]}` as PatientKind) : kind);
/** The numbering a kind uses: walk-in and scheduled share the regular numbers; HMO and each clinic count on their own. */
export const numberGroup = (kind: PatientKind): NumberGroup => (kind === "W" || kind === "S" ? "R" : kind);
/** The tags before the numbers, unless changed in System configuration → Number tags. */
export const DEFAULT_NUMBER_TAGS: Record<TaggedGroup, string> = { H: "HMO", P1: "CL1", P2: "CL2", P3: "CL3", P4: "PRC", S1: "PS1", S2: "PS2", S3: "PS3", S4: "PSP", PL: "PL" };
/** The numbering a visit counts in: its kind's, or the priority lane's (PL-01 …) for a regular priority lane patient. */
export const visitGroup = (visit: Pick<Visit, "kind" | "lane">): NumberGroup => (visit.lane === "PL" ? "PL" : numberGroup(visit.kind));
/** The tag of the priority lane numbers, e.g. "PL-". */
const laneTag = (settings: Settings | undefined) => `${settings?.numberTags?.PL || DEFAULT_NUMBER_TAGS.PL}-`;
const LABEL_PREFIX: Partial<Record<NumberGroup, string>> = Object.fromEntries(Object.entries(DEFAULT_NUMBER_TAGS).map(([group, tag]) => [group, `${tag}-`]));
/** The tag (with its dash) that a new number of this kind gets now: "HMO-", "CL1-" …, or "" for regular numbers. */
export function prefixOf(settings: Settings | undefined, kind: PatientKind): string {
  const group = numberGroup(kind);
  if (group === "R") return "";
  return `${settings?.numberTags?.[group] || DEFAULT_NUMBER_TAGS[group]}-`;
}
/** The tag of a visit: the one it got when the number was given (numbers already given keep theirs when the tags change). */
const prefixOfVisit = (visit: Pick<Visit, "kind" | "prefix">) => visit.prefix ?? LABEL_PREFIX[numberGroup(visit.kind)] ?? "";
/** "Clinic 1" for a Clinic 1 patient (P1, or S1 when pre-scheduled), "Procedures" for P4 / S4, otherwise null. */
export const clinicOf = (kind: PatientKind) => (/^[PS]4$/.test(kind) ? "Procedures" : /^[PS][123]$/.test(kind) ? `Clinic ${kind.slice(1)}` : null);

/** 01-C1-W for walk-in and scheduled patients; HMO-01-C1 and CL1-01-C1 for HMO and Clinic 1–3 patients, who have their own numbering. */
export const ticketLabel = (visit: Pick<Visit, "seq" | "kind" | "prefix">, station: string) => {
  const prefix = prefixOfVisit(visit);
  return prefix ? `${prefix}${pad2(visit.seq)}-${station}` : `${pad2(visit.seq)}-${station}-${visit.kind}`;
};

/** The number given on arrival, before registration: just 01 (walk-in or scheduled is chosen at registration), HMO-01 or CL1-01. */
export const arrivalLabel = (visit: Pick<Visit, "seq" | "kind" | "prefix">) => `${prefixOfVisit(visit)}${pad2(visit.seq)}`;

const kindOf = (kind: unknown): PatientKind => (typeof kind === "string" && /^(S|H|[PS][1-4])$/.test(kind) ? (kind as PatientKind) : "W");

/** Visits saved before arrival numbers existed have no `registered` flag; they were always registered. */
export const isRegistered = (visit: Visit) => visit.registered !== false;

export function currentStep(visit: Visit): Step | null {
  return visit.steps.find((step) => step.status !== "done") ?? null;
}

export function currentLabel(visit: Visit) {
  const step = currentStep(visit) ?? visit.steps[visit.steps.length - 1];
  return step ? ticketLabel(visit, step.station) : arrivalLabel(visit);
}

export const findStation = (state: QueueState, code: string): Station | undefined => state.settings.stations.find((station) => station.code === code);
/** Whether a station's patients get their vital signs taken first: the clinics, and any station with Vitals first ticked. */
export const vitalsFirst = (station: Station) => station.vitals ?? station.service === "consultation";

const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
/** A Philippine cellphone number typed by a patient, as 09XXXXXXXXX; "" when empty, null when it is not a cellphone number. */
export function phMobile(value: unknown): string | null {
  const digits = String(value ?? "").replace(/[\s().-]/g, "");
  if (!digits) return "";
  const match = /^(?:\+?63|0)?(9\d{9})$/.exec(digits);
  return match ? `0${match[1]}` : null;
}
const MOBILE_HELP = "Please check the cellphone number (11 digits, e.g. 0917 123 4567), or leave it empty.";

/** The words of a name for comparing what a patient types with what staff entered ("Ma. Dela Cruz" ~ "dela cruz maria"). */
const nameWords = (value: unknown) => String(value ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z\s]/g, " ").split(/\s+/).filter((word) => word.length >= 2);

/**
 * The pre-registered patient (Clinic 1–3 appointment) a name and cellphone belong to today, also one who already arrived;
 * or the message to show. With a cellphone on file the cellphone must match and share a word of the name; without one,
 * the whole name must match.
 */
export function findPreRegistered(state: QueueState, name: unknown, mobile: unknown): Visit | string {
  const words = nameWords(name);
  const phone = phMobile(mobile);
  if (!words.length) return "Please type your full name.";
  if (phone === null) return MOBILE_HELP;
  const booked = state.visits.filter((visit) => !visit.cancelled && visit.preRegisteredAt);
  const byPhone = phone ? booked.filter((visit) => phMobile(visit.mobile) === phone && nameWords(visit.name).some((word) => words.includes(word))) : [];
  const byName = words.length >= 2
    ? booked.filter((visit) => {
      const theirs = nameWords(visit.name);
      const same = words.every((word) => theirs.includes(word)) || (theirs.length >= 2 && theirs.every((word) => words.includes(word)));
      // A cellphone on file that differs from the one typed is a different patient.
      return same && (!phone || !phMobile(visit.mobile) || phMobile(visit.mobile) === phone);
    })
    : [];
  const found = [...new Set([...byPhone, ...byName])];
  if (found.length === 1) return found[0];
  if (found.length > 1) return "There is more than one appointment with this name. Please ask the Concierge.";
  return "We could not find your appointment for today. Please check your name and cellphone number, or ask the Concierge.";
}

/** A pre-registered patient arrives: their first service's line starts now. */
function arriveNow(visit: Visit, now: number) {
  visit.expected = false;
  // From now on the visit counts from the arrival, like any other patient's.
  visit.createdAt = now;
  visit.registeredAt = now;
  const first = visit.steps.find((step) => step.status !== "done");
  if (first) { first.status = "waiting"; first.queuedAt = now; }
}
const fail = (error: string): ActionResult => ({ ok: false, error });

function makeStep(station: string, now: number, first: boolean): Step {
  return { id: newId(), station, status: first ? "waiting" : "pending", queuedAt: first ? now : null, calledAt: null, doneAt: null, calls: 0 };
}

/** Where a call sends the patient: HMO arrival numbers to the HMO Desk and other arrival numbers to the Concierge (to register), everyone else straight to the station that called them. */
/** Where patients have their vital signs taken, as set in System configuration. */
export const vitalsPlaceOf = (settings?: Partial<Settings>) => clean(settings?.vitalsPlace, 60) || "Vital Signs";

export function callDestination(state: QueueState, entry: Pick<Announcement, "kind" | "station" | "label" | "hmo" | "counter">) {
  if (entry.kind === "ticket") return findStation(state, entry.station)?.name ?? entry.station;
  if (entry.kind === "vitals") return vitalsPlaceOf(state.settings);
  if (entry.kind === "card") return entry.counter || "Concierge";
  // Calls made before the hmo flag existed still have the HMO- tag.
  return entry.hmo ?? entry.label.startsWith("HMO-") ? "HMO Desk" : "Concierge";
}

/** The two counters that call laminated cards (what the TV says): Concierge 1 and Concierge 2 (HMO Desk 1 and 2 for the HMO box) unless renamed. */
export function cardCounterNames(settings: Partial<Pick<Settings, "cardCounters" | "hmoCardCounters">> | undefined, box: CardBox = "R"): string[] {
  const list = box === "H" ? settings?.hmoCardCounters : settings?.cardCounters;
  const names = Array.isArray(list) ? list : [];
  return [0, 1].map((i) => clean(names[i], 40) || `${box === "H" ? "HMO Desk" : "Concierge"} ${i + 1}`);
}
/** Laminated cards: R = the Regular box (Concierge), H = the HMO box. */
export const cardBoxOf = (box: unknown): CardBox => (box === "H" ? "H" : "R");
/** How many cards are in a box: 50 Regular and 30 HMO unless changed in System configuration. */
export const cardCountOf = (settings: Partial<Settings> | undefined, box: CardBox = "R") => Math.max(1, Math.round(Number(box === "H" ? settings?.hmoCardCount ?? 30 : settings?.cardCount ?? 50)) || 1);
/** What a card call is named (the TV, the voice and the staff messages): Card 7 or HMO card 7. */
export const cardCallLabel = (number: number, box: CardBox = "R") => `${box === "H" ? "HMO card" : "Card"} ${number}`;

function announce(state: QueueState, entry: Omit<Announcement, "id" | "destination">) {
  state.announcements = [...state.announcements, { id: newId(), ...entry, destination: callDestination(state, entry) }].slice(-MAX_ANNOUNCEMENTS);
}

function validateStations(state: QueueState, codes: unknown): string[] | string {
  if (!Array.isArray(codes) || !codes.length) return "Choose at least one service.";
  if (codes.length > MAX_STEPS) return `A visit can have at most ${MAX_STEPS} services.`;
  const result: string[] = [];
  for (const raw of codes) {
    const code = String(raw);
    const station = findStation(state, code);
    if (!station || !station.active) return `Station ${code} is not available.`;
    result.push(code);
  }
  return result;
}

/**
 * The number the next arrival gets: the lowest number freed by an arrival removed before registering
 * (so 03 is given again after 03 is removed), otherwise the next new number.
 */
export function nextNumber(state: QueueState, numbering: NumberGroup | boolean): number {
  // true and false are the older way to ask for the HMO or the regular numbers.
  const group: NumberGroup = numbering === true ? "H" : numbering === false ? "R" : numbering;
  // Clinic 1–3: walk-in (CL1) and pre-scheduled (PS1) numbers run on together.
  const groups = sharedGroups(group);
  const next = Math.max(...groups.map((item) => counterOf(state, item)));
  // Numbers of a clinic cleared for another doctor are free again.
  const used = new Set(state.visits.filter((visit) => groups.includes(visitGroup(visit)) && !visit.clearedAt && !(visit.cancelled && !isRegistered(visit))).map((visit) => visit.seq));
  // A regular number whose patient moved to the priority lane stays taken (their slip still shows it).
  if (group === "R") state.visits.forEach((visit) => { if (visit.laneFrom) used.add(visit.laneFrom); });
  // Numbers printed ahead of time for today are kept for their slips.
  for (const item of groups) for (const seq of reservedSeqs(state, item)) used.add(seq);
  for (let seq = 1; seq < next; seq += 1) if (!used.has(seq)) return seq;
  // After a clinic is cleared, a patient still busy elsewhere (e.g. at the laboratory) keeps their number.
  let seq = next;
  while (used.has(seq)) seq += 1;
  return seq;
}

/**
 * Clinic 1–3: walk-in (CL1-…) and pre-scheduled (PS1-…) patients keep their own tags, but their numbers run on together
 * (CL1-01, PS1-02, CL1-03 …), so no two patients of a clinic share a number.
 */
const SHARED_NUMBERING: Partial<Record<NumberGroup, NumberGroup[]>> = { P1: ["P1", "S1"], S1: ["P1", "S1"], P2: ["P2", "S2"], S2: ["P2", "S2"], P3: ["P3", "S3"], S3: ["P3", "S3"] };
export const sharedGroups = (group: NumberGroup): NumberGroup[] => SHARED_NUMBERING[group] ?? [group];
/** A list of procedures: trimmed, no blanks or repeats, at most `max`. */
export function cleanProcedures(list: unknown, max: number): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    const text = clean(item, 60);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    result.push(text);
    if (result.length >= max) break;
  }
  return result;
}
/** The numberings that can be printed ahead of time: regular, priority lane, HMO, the Clinic 1–3 walk-in numbers and the scheduled procedures (PSP). */
export const PREPRINT_GROUPS: readonly NumberGroup[] = ["R", "PL", "H", "P1", "P2", "P3", "S4"];
/** The tag of a numbering without its dash ("" for the regular numbers): "PL", "HMO", "CL1" … */
export const numberTagOf = (settings: Settings | undefined, group: NumberGroup) => (group === "R" ? "" : settings?.numberTags?.[group] || DEFAULT_NUMBER_TAGS[group]);
/** A number as printed: "05", "PL-05", "HMO-05", "CL1-05". */
export const groupLabel = (settings: Settings | undefined, group: NumberGroup, seq: number) => `${group === "R" ? "" : `${numberTagOf(settings, group)}-`}${pad2(seq)}`;
/** The numbers kept for pre-printed slips of a numbering on a day (today by default). */
export function reservedSeqs(state: QueueState, group: NumberGroup, day = state.day): Set<number> {
  const seqs = new Set<number>();
  for (const item of state.reserved ?? []) if (item.day === day && item.group === group) for (let seq = item.from; seq <= item.to; seq += 1) seqs.add(seq);
  return seqs;
}
/** Whether today's queue already has this number (given, or kept by a patient who moved to the priority lane). */
function numberTaken(state: QueueState, group: NumberGroup, seq: number) {
  const groups = sharedGroups(group);
  return state.visits.some((visit) => (groups.includes(visitGroup(visit)) && visit.seq === seq && !visit.clearedAt && !(visit.cancelled && !isRegistered(visit))) || (group === "R" && visit.laneFrom === seq));
}
/** A slip's number as typed by the Concierge ("05", "PL-03", "hmo 2", "CL1-04") → its numbering and number, or null. */
export function parseSlipNumber(settings: Settings | undefined, text: unknown): { group: NumberGroup; seq: number } | null {
  const typed = String(text ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  const plain = /^\d{1,3}$/.exec(typed);
  if (plain) return Number(typed) ? { group: "R", seq: Number(typed) } : null;
  // Longest tag first, so "CL1" is not read as "CL" + "1…".
  const tagged = PREPRINT_GROUPS.filter((group) => group !== "R").map((group) => ({ group, tag: numberTagOf(settings, group).toUpperCase() })).sort((a, b) => b.tag.length - a.tag.length);
  for (const { group, tag } of tagged) {
    if (!typed.startsWith(tag)) continue;
    const rest = /^[\s-]*(\d{1,3})$/.exec(typed.slice(tag.length));
    if (rest && Number(rest[1])) return { group, seq: Number(rest[1]) };
  }
  return null;
}

const counterOf = (state: QueueState, group: NumberGroup) => (group === "R" ? state.nextSeq : group === "H" ? state.nextHmoSeq ?? 1 : state.nextClinicSeq?.[group] ?? 1);
function setCounter(state: QueueState, group: NumberGroup, value: number) {
  if (group === "R") state.nextSeq = value;
  else if (group === "H") state.nextHmoSeq = value;
  else state.nextClinicSeq = { ...state.nextClinicSeq, [group]: value };
}

function newVisit(state: QueueState, kind: PatientKind, priority: boolean, newPatient: boolean, now: number, source: Visit["source"], seq?: number): Visit | string {
  // Regular patients in the priority lane (Senior, PWD, pregnant) count on their own: PL-01, PL-02 …
  const lane = numberGroup(kindOf(kind)) === "R" && priority;
  const group: NumberGroup = lane ? "PL" : numberGroup(kindOf(kind));
  if (state.visits.filter((visit) => visitGroup(visit) === group).length >= 999) return "The daily queue limit of 999 patients has been reached.";
  const visit: Visit = {
    id: newId(),
    seq: seq ?? nextNumber(state, group),
    kind: kindOf(kind),
    prefix: lane ? laneTag(state.settings) : prefixOf(state.settings, kindOf(kind)),
    ...(lane ? { lane: "PL" as const } : {}),
    name: "",
    mobile: "",
    notes: "",
    priority,
    newPatient,
    hmo: "",
    loa: "",
    source,
    verified: source === "desk",
    cancelled: false,
    card: null,
    registered: false,
    regCalledAt: null,
    regCalls: 0,
    createdAt: now,
    registeredAt: null,
    messagedAt: null,
    steps: [],
  };
  // A reused number leaves the counter where it is.
  if (visit.seq >= counterOf(state, group)) setCounter(state, group, visit.seq + 1);
  state.visits.push(visit);
  return visit;
}

/** 🩺 Requesting physicians: up to 6 doctors (no repeats), each with up to 40 services or procedures they asked for. */
export function cleanRequests(list: unknown): PhysicianRequest[] {
  if (!Array.isArray(list)) return [];
  const result: PhysicianRequest[] = [];
  for (const raw of list.slice(0, 12)) {
    const name = clean((raw as { name?: unknown } | null)?.name, 80);
    if (!name || result.some((doctor) => doctor.name.toLowerCase() === name.toLowerCase())) continue;
    const given = (raw as { items?: unknown }).items;
    const items = [...new Set((Array.isArray(given) ? given : []).map((item) => clean(item, 80)).filter(Boolean))].slice(0, 40);
    result.push({ name, items });
    if (result.length >= 6) break;
  }
  return result;
}

/** One doctor is kept as the requesting physician only; two or more also keep who asked for what. */
function setRequests(visit: Visit, list: unknown) {
  const doctors = cleanRequests(list);
  visit.requestingPhysician = doctors.map((doctor) => doctor.name).join(", ");
  if (doctors.length > 1) visit.requestedBy = doctors;
  else delete visit.requestedBy;
}

/** Fills in the patient's details and services, turning an arrival number (01-W) into a ticket (01-C1-W). */
function registerVisit(state: QueueState, visit: Visit, input: VisitInput, now: number): string | null {
  const name = clean(input.name, 80);
  if (!name) return "Enter the patient's name.";
  const chosen = validateStations(state, input.stations);
  if (typeof chosen === "string") return chosen;
  // At registration each service is chosen once (a double tap must not add Cashier twice).
  const stations = chosen.filter((code, index) => chosen.indexOf(code) === index);
  // HMO and clinic numbers come from their own count, so those visits keep their kind; walk-in and scheduled can switch.
  visit.kind = numberGroup(visit.kind) !== "R" ? visit.kind : input.kind === "S" ? "S" : "W";
  visit.name = name;
  visit.mobile = clean(input.mobile, 20);
  visit.notes = clean(input.notes, 200);
  const birthDate = birthDateOf(input.birthDate, state.day);
  if (birthDate === null) return "Check the birthday: choose a real date that is not in the future.";
  visit.birthDate = birthDate;
  // The age comes from the birthday; without one, the age staff typed (if any).
  const typedAge = Math.round(Number(input.age));
  visit.age = birthDate ? ageOn(birthDate, state.day) : input.age !== null && input.age !== undefined && String(input.age) !== "" && Number.isFinite(typedAge) && typedAge >= 0 && typedAge <= 130 ? typedAge : null;
  if (input.requestedBy !== undefined) setRequests(visit, input.requestedBy);
  else {
    visit.requestingPhysician = clean(input.requestingPhysician, 80);
    delete visit.requestedBy;
  }
  // A regular arrival found to be priority lane at registration moves to the priority lane numbers (01 → PL-03).
  if (Boolean(input.priority) && !visit.priority && visitGroup(visit) === "R" && !isRegistered(visit)) {
    visit.laneFrom = visit.seq;
    visit.seq = nextNumber(state, "PL");
    visit.prefix = laneTag(state.settings);
    visit.lane = "PL";
    if (visit.seq >= counterOf(state, "PL")) setCounter(state, "PL", visit.seq + 1);
  }
  visit.priority = Boolean(input.priority) || visit.priority;
  if (input.newPatient !== undefined) visit.newPatient = Boolean(input.newPatient);
  if (visit.kind === "H") {
    visit.hmo = clean(input.hmo, 60);
    visit.loa = clean(input.loa, 40);
  }
  if (typeof input.card === "number") visit.card = input.card;
  visit.registered = true;
  visit.registeredAt = now;
  visit.steps = stations.map((code, index) => makeStep(code, now, index === 0));
  // Procedures tagged for a service (e.g. X-ray: Chest PA) go with that service's step.
  const procedures = input.procedures && typeof input.procedures === "object" ? input.procedures : {};
  for (const step of visit.steps) {
    const list = cleanProcedures(procedures[step.station], 12);
    if (list.length) step.procedures = list;
  }
  return null;
}

/** Arrival numbers waiting to be called for registration: priority lane first, then in order of arrival. */
export function waitingToRegister(state: QueueState): Visit[] {
  return state.visits
    .filter((visit) => !visit.cancelled && !isRegistered(visit))
    .sort((a, b) => Number(b.priority) - Number(a.priority) || a.createdAt - b.createdAt || a.seq - b.seq);
}

/** Patients waiting for a station, in calling order: priority lane first, then by time queued. */
export function waitingFor(state: QueueState, station: string): Visit[] {
  return state.visits
    .filter((visit) => {
      const step = currentStep(visit);
      return !visit.cancelled && step?.station === station && step.status === "waiting";
    })
    // Patients staff dragged into an order come first, in that order; then priority lane, then arrival order.
    .sort((a, b) => (currentStep(a)!.lineOrder ?? Infinity) - (currentStep(b)!.lineOrder ?? Infinity) || Number(b.priority) - Number(a.priority) || (currentStep(a)!.queuedAt ?? 0) - (currentStep(b)!.queuedAt ?? 0) || a.seq - b.seq);
}

export function servingAt(state: QueueState, station: string): Visit[] {
  return state.visits
    .filter((visit) => {
      const step = currentStep(visit);
      return !visit.cancelled && step?.station === station && step.status === "called";
    })
    .sort((a, b) => (currentStep(b)!.calledAt ?? 0) - (currentStep(a)!.calledAt ?? 0));
}

function finishStep(visit: Visit, now: number, sendTo?: string) {
  const index = visit.steps.findIndex((step) => step.status !== "done");
  if (index < 0) return;
  const step = visit.steps[index];
  step.status = "done";
  step.doneAt = now;
  const next = visit.steps[index + 1];
  if (sendTo && next?.station !== sendTo) visit.steps.splice(index + 1, 0, makeStep(sendTo, now, false));
  const following = visit.steps[index + 1];
  if (following) {
    following.status = "waiting";
    // Back from a timed test: the old place in this line.
    following.queuedAt = following.resumeQueuedAt ?? now;
    delete following.resumeQueuedAt;
  }
}

/** ⏱ A timed test is due: the patient joins the station's line, first; a line they were in keeps their place for later. */
function bringBack(visit: Visit, entry: TimedReturn, dueAt: number, now: number) {
  visit.timed = (visit.timed ?? []).filter((item) => item !== entry);
  if (!visit.timed.length) delete visit.timed;
  const index = visit.steps.findIndex((step) => step.status !== "done");
  const current = visit.steps[index];
  if (current && current.station === entry.station && current.status !== "called") {
    current.status = "waiting";
    current.queuedAt = dueAt;
    current.lineOrder = -1;
    current.timedDraw = entry.draw;
    return;
  }
  const step = makeStep(entry.station, now, false);
  step.timedDraw = entry.draw;
  step.lineOrder = -1;
  if (!current) {
    step.status = "waiting";
    step.queuedAt = dueAt;
    visit.steps.push(step);
  } else if (current.status === "called") {
    // Being served elsewhere: the timed test comes right after.
    visit.steps.splice(index + 1, 0, step);
  } else {
    current.resumeQueuedAt = current.status === "waiting" ? current.queuedAt : null;
    current.status = "pending";
    step.status = "waiting";
    step.queuedAt = dueAt;
    visit.steps.splice(index, 0, step);
  }
}

/** The TV layout from System configuration, cleaned (only the parts that differ from the standard layout). */
export function tvLayoutOf(input: unknown): TvLayout {
  const raw = (input ?? {}) as Partial<TvLayout>;
  const out: TvLayout = {};
  const width = Math.round(Number(raw.nextWidth));
  if (Number.isFinite(width) && width > 0) out.nextWidth = Math.min(60, Math.max(25, width));
  if (raw.side === "left") out.side = "left";
  const size = Math.round(Number(raw.numberSize));
  if (Number.isFinite(size) && size > 0 && size !== 100) out.numberSize = Math.min(200, Math.max(60, size));
  const max = Math.round(Number(raw.maxNumbers));
  if ([3, 5, 8].includes(max)) out.maxNumbers = max;
  if (raw.nowServing === false) out.nowServing = false;
  if (raw.afterCall === "welcome" || raw.afterCall === "calling") out.afterCall = raw.afterCall;
  const hold = Math.round(Number(raw.callHold));
  if ([15, 30, 45, 90, 120, 180, 300].includes(hold)) out.callHold = hold;
  const serving = Math.round(Number(raw.servingHold));
  if ([60, 120, 300, 600, 900].includes(serving)) out.servingHold = serving;
  return out;
}

/** The patient Wi-Fi for the poster, or undefined when no name is set. */
export function patientWifiOf(input: unknown): PatientWifi | undefined {
  const raw = (input ?? {}) as Partial<PatientWifi>;
  const ssid = String(raw.ssid ?? "").trim().slice(0, 32);
  if (!ssid) return undefined;
  const security = raw.security === "WEP" || raw.security === "nopass" ? raw.security : "WPA";
  return { ssid, password: security === "nopass" ? "" : String(raw.password ?? "").slice(0, 63), security, showPassword: raw.showPassword !== false };
}

/** The text inside a "scan to join this Wi-Fi" QR code (understood by the iPhone and Android cameras). */
export function wifiQrText(wifi: PatientWifi): string {
  const escape = (value: string) => value.replace(/([\\;,:"])/g, "\\$1");
  return `WIFI:T:${wifi.security};S:${escape(wifi.ssid)};${wifi.security === "nopass" ? "" : `P:${escape(wifi.password)};`};`;
}

/** The minutes per patient set for the waiting time estimate (1–180), without the empty ones (automatic). */
export function waitMinutesOf(input: unknown): WaitMinutes {
  const out: WaitMinutes = {};
  for (const key of ["consultation", "procedure"] as const) {
    const raw = (input as WaitMinutes | undefined)?.[key];
    const minutes = raw === undefined || raw === null || String(raw).trim() === "" ? NaN : Math.round(Number(raw));
    if (Number.isFinite(minutes) && minutes >= 1) out[key] = Math.min(180, minutes);
  }
  const stations: Record<string, number> = {};
  for (const [code, raw] of Object.entries((input as WaitMinutes | undefined)?.stations ?? {})) {
    const minutes = raw === null || String(raw).trim() === "" ? NaN : Math.round(Number(raw));
    if (/^[A-Z0-9]{1,6}$/.test(code) && Number.isFinite(minutes) && minutes >= 1) stations[code] = Math.min(180, minutes);
  }
  if (Object.keys(stations).length) out.stations = stations;
  return out;
}

function sanitizeSettings(input: Partial<Settings>, previous: Settings): Settings | string {
  if (!input || !Array.isArray(input.stations)) return "Settings are incomplete.";
  const codes = new Set<string>();
  const stations: Station[] = [];
  for (const raw of input.stations) {
    const code = clean(raw.code, 4).toUpperCase();
    if (!/^[A-Z][A-Z0-9]{0,3}$/.test(code)) return `Station code "${raw.code}" must start with a letter and use up to 4 letters or numbers.`;
    if (codes.has(code)) return `Station code ${code} is used twice.`;
    const name = clean(raw.name, 60);
    if (!name) return `Station ${code} needs a name.`;
    codes.add(code);
    stations.push({
      code,
      name,
      service: ["consultation", "procedure", "laboratory", "imaging", "cashier", "hmo", "other"].includes(raw.service) ? raw.service : "other",
      location: clean(raw.location, 60),
      selfCheckIn: Boolean(raw.selfCheckIn),
      active: raw.active !== false,
      ...(clean(raw.group, 40) ? { group: clean(raw.group, 40) } : {}),
      ...(typeof raw.vitals === "boolean" ? { vitals: raw.vitals } : {}),
      ...(Array.isArray(raw.procedures) ? { procedures: cleanProcedures(raw.procedures, 40) } : {}),
      ...(Array.isArray(raw.charges) ? { charges: cleanProcedures(raw.charges, 20) } : {}),
    });
  }
  if (!stations.length) return "Add at least one station.";
  const cardCount = Math.round(Number(input.cardCount ?? previous.cardCount ?? DEFAULT_SETTINGS.cardCount));
  if (!Number.isFinite(cardCount) || cardCount < 1 || cardCount > 300) return "Laminated cards must be between 1 and 300.";
  const cardsOn = Boolean(input.cardsOn ?? previous.cardsOn);
  const cardCounters = cardCounterNames({ cardCounters: input.cardCounters ?? previous.cardCounters } as Settings);
  const cardLabel = clean(input.cardLabel ?? previous.cardLabel, 40) || "Laminated card";
  const hmoCardCount = Math.round(Number(input.hmoCardCount ?? previous.hmoCardCount ?? DEFAULT_SETTINGS.hmoCardCount));
  if (!Number.isFinite(hmoCardCount) || hmoCardCount < 1 || hmoCardCount > 300) return "HMO laminated cards must be between 1 and 300.";
  const hmoCardsOn = Boolean(input.hmoCardsOn ?? previous.hmoCardsOn);
  const hmoCardCounters = cardCounterNames({ hmoCardCounters: input.hmoCardCounters ?? previous.hmoCardCounters }, "H");
  const hmoCardLabel = clean(input.hmoCardLabel ?? previous.hmoCardLabel, 40) || "HMO card";
  // A form from before the TV playlist existed sends only a YouTube link.
  const tvMedia = cleanTvMedia(input.tvMedia === undefined && input.youtube !== undefined ? { youtube: input.youtube } : { tvMedia: input.tvMedia ?? previous.tvMedia, youtube: previous.youtube });
  if (typeof tvMedia === "string") return tvMedia;
  const youtube = tvMedia.find((item): item is Extract<TvMedia, { type: "youtube" }> => item.type === "youtube" && !item.off)?.link ?? "";
  const seconds = Math.round(Number(input.slideSeconds ?? previous.slideSeconds ?? 10));
  const slideSeconds = Number.isFinite(seconds) ? Math.min(120, Math.max(3, seconds)) : 10;
  const language = input.announceLanguage ?? previous.announceLanguage;
  const announceLanguage: AnnounceLanguage = language === "en+fil" || language === "fil" ? language : "en";
  const volume = Math.round(Number(input.videoVolume ?? previous.videoVolume ?? 60));
  const videoVolume = Number.isFinite(volume) ? Math.min(100, Math.max(0, volume)) : 60;
  const clinicName = clinicNameOf({ clinicName: input.clinicName ?? previous.clinicName });
  const displayConnection = (input.displayConnection ?? previous.displayConnection) === "lan" ? "lan" : "wifi";
  const serverTv = (input.serverTv ?? previous.serverTv) === false ? { serverTv: false } : {};
  const slipPrinter = clean(input.slipPrinter ?? previous.slipPrinter, 200);
  const slipWidth = slipWidthOf(input.slipWidth ?? previous.slipWidth);
  const qrAddress = qrAddressOf(input.qrAddress ?? previous.qrAddress);
  if (qrAddress === null) return "QR code address: use an address like http://172.16.100.62:3000.";
  const numberTags = numberTagsOf(input.numberTags ?? previous.numberTags);
  if (typeof numberTags === "string") return numberTags;
  const vitalsPlace = clean(input.vitalsPlace ?? previous.vitalsPlace, 60);
  const sms = smsSettingsOf(input.sms ?? previous.sms, previous.sms);
  if (typeof sms === "string") return sms;
  // The configuration PIN only changes with setConfigPin, never from the settings form.
  const configPin = previous.configPin ? { configPin: previous.configPin } : {};
  const physicians = cleanProcedures(input.physicians ?? previous.physicians, MAX_PHYSICIANS);
  return { ...(physicians.length ? { physicians } : {}), ...serverTv, clinicName, displayConnection, stations, cardCount, cardsOn, cardCounters, cardLabel, hmoCardsOn, hmoCardCount, hmoCardCounters, hmoCardLabel, ticker: clean(input.ticker, 240), tvMedia, slideSeconds, youtube, videoSound: Boolean(input.videoSound ?? previous.videoSound), videoVolume, announceLanguage, slipPrinter, slipWidth, qrAddress, numberTags, vitalsPlace, sms, tvScreens: tvScreensOf(input.tvScreens ?? previous.tvScreens, stations.map((s) => s.code)), tvSameOnAll: Boolean(input.tvSameOnAll ?? previous.tvSameOnAll), waitMinutes: waitMinutesOf(input.waitMinutes ?? previous.waitMinutes), patientWifi: patientWifiOf(input.patientWifi === undefined ? previous.patientWifi : input.patientWifi), tvLayout: tvLayoutOf(input.tvLayout === undefined ? previous.tvLayout : input.tvLayout), ...configPin };
}

export const CONFIG_PIN_NEEDED = "Enter the configuration PIN to change System configuration.";

/**
 * Pure state transition shared by the browser (single-device mode) and the API route (shared mode).
 * Returns a new state; the input is never mutated.
 */
/** configOk: the server already knows whether this person may change System configuration (staff accounts). */
/** access: a co-admin's parts of System configuration (access.ts); they may change only the settings of those parts. */
/** by: the staff account's name, written in the visits' activity (History). */
export type ActionOptions = { configOk?: boolean; access?: string[]; by?: string };
export function applyAction(previous: QueueState | null | undefined, action: QueueAction, now: number, options: ActionOptions = {}): { state: QueueState; result: ActionResult } {
  const base = ensureDay(previous, now);
  const state = structuredClone(base);
  const result = run(state, action, now, options);
  if (result.ok) tagDoctors(state, now);
  if (result.ok && action.type !== "tvStatus") logChanges(base, state, now, options.by);
  return { state: result.ok ? state : base, result };
}

// ---------- 🕘 Visit activity (History → visit details): each change an action makes, with when and who ----------
const LOG_MAX = 150;
const EDIT_FIELDS: [keyof Visit, string][] = [["name", "Name"], ["mobile", "Cellphone"], ["birthDate", "Birthday"], ["requestingPhysician", "Requesting physician"], ["hmo", "HMO"], ["loa", "LOA"], ["notes", "Notes"], ["newPatient", "New patient"], ["appointment", "Appointment"]];
/** What the doctor (or the station) chose, as written in the activity: "Professional fee, Medical certificate" or "No charge". */
export function billingText(billing: Billing | undefined, consultation: boolean): string {
  if (!billing) return "";
  const parts = [billing.fee === "pf" ? "Professional fee" : consultation ? "No charge" : "", ...billing.items].filter(Boolean);
  return parts.join(", ") || "No charges";
}
/** Compares the visits before and after an action and adds what changed to each visit's log. */
function logChanges(before: QueueState, after: QueueState, now: number, by?: string) {
  const old = new Map(before.visits.map((visit) => [visit.id, visit]));
  const consultation = (code: string) => findStation(after, code)?.service === "consultation";
  for (const visit of after.visits) {
    const prev = old.get(visit.id);
    const events: VisitEvent[] = [];
    const add = (what: string, extra: Omit<VisitEvent, "at" | "what" | "by"> = {}) => {
      const event: VisitEvent = { at: now, what };
      for (const [key, value] of Object.entries(extra)) if (value) (event as Record<string, unknown>)[key] = value;
      if (by) event.by = by;
      events.push(event);
    };
    if (!prev) {
      add(visit.expected ? "preregistered" : visit.registered === false ? "number" : "registered", { detail: visit.registered === false && !visit.expected ? "" : visit.steps.map((step) => step.station).join(" → ") });
      for (const step of visit.steps) if (step.status === "called") add("called", { station: step.station });
      for (const step of visit.steps) if (step.doctor) add("doctor", { station: step.station, detail: step.doctor });
    } else {
      if (!prev.cancelled && visit.cancelled) add("cancelled");
      if (prev.cancelled && !visit.cancelled) add("restored");
      if (!prev.clearedAt && visit.clearedAt) add("cleared");
      if (prev.expected && !visit.expected) add("arrived");
      if ((visit.regCalls ?? 0) > (prev.regCalls ?? 0)) add("regcalled", { detail: (visit.regCalls ?? 0) > 1 ? `${visit.regCalls}×` : "" });
      const justRegistered = prev.registered === false && visit.registered !== false;
      if (justRegistered) add("registered", { detail: visit.steps.map((step) => step.station).join(" → ") });
      if (!prev.verified && visit.verified && visit.source === "self") add("verified");
      if (prev.priority !== visit.priority) add("priority", { detail: visit.priority ? "on" : "off" });
      const edited = EDIT_FIELDS.filter(([key]) => (prev[key] ?? "") !== (visit[key] ?? "")).map(([, label]) => label);
      if (edited.length && !justRegistered) add("edited", { detail: edited.join(", ") });
      if ((prev.kind !== visit.kind || prev.seq !== visit.seq) && !justRegistered) add("edited", { detail: `Number ${arrivalLabel(prev)} → ${arrivalLabel(visit)}` });
      // Only the ticks of who asked for what changed (the doctors' names did not).
      if (!justRegistered && !edited.includes("Requesting physician") && JSON.stringify(prev.requestedBy ?? null) !== JSON.stringify(visit.requestedBy ?? null)) add("edited", { detail: "Who requested what" });
      if (!prev.messagedAt && visit.messagedAt) add("messaged");
      if (visit.pagedAt && visit.pagedAt !== prev.pagedAt) add("paged", { detail: after.notice?.kind === "companion" ? "companion" : "" });
      for (const [key, kind] of [["smsAssignedAt", "number"], ["smsNextAt", "next in line"], ["smsTurnAt", "your turn"], ["smsThanksAt", "thank-you"]] as const) {
        if (visit[key] && visit[key] !== prev[key]) add("telegram", { detail: kind });
      }
      if (visit.smsErrorAt && visit.smsErrorAt !== prev.smsErrorAt) add("telegramfail", { detail: visit.smsError ?? "" });
      const timedBefore = new Set((prev.timed ?? []).map((entry) => entry.setAt));
      for (const entry of visit.timed ?? []) if (!timedBefore.has(entry.setAt)) add("timed", { station: entry.station, detail: `${entry.minutes} min` });
      const prevSteps = new Map(prev.steps.map((step) => [step.id, step]));
      // A timed test that is no longer waiting: the time was up (the patient is back in that line) or it was cancelled.
      const timedBack = new Set<string>();
      for (const entry of prev.timed ?? []) {
        if ((visit.timed ?? []).some((other) => other.setAt === entry.setAt || other.station === entry.station)) continue;
        const back = visit.steps.some((step) => step.station === entry.station && step.status !== "done" && prevSteps.get(step.id)?.queuedAt !== step.queuedAt);
        if (back) timedBack.add(entry.station);
        add(back ? "timedback" : "timedcancel", { station: entry.station });
        // The time running out is automatic, not a staff member's doing.
        if (back) delete events[events.length - 1].by;
      }
      const finished = visit.steps.some((step) => step.status === "done" && prevSteps.get(step.id)?.status !== "done");
      visit.steps.forEach((step, index) => {
        const was = prevSteps.get(step.id);
        if (!was) {
          if (step.status === "called") add("calledback", { station: step.station });
          else if (!finished && !justRegistered && !timedBack.has(step.station)) add("added", { station: step.station });
          return;
        }
        if (step.vitalsCalledAt && step.vitalsCalledAt !== was.vitalsCalledAt) add("vitalscalled", { station: step.station });
        if (step.vitalsDoneAt && !was.vitalsDoneAt) add("vitalsdone", { station: step.station });
        if (!step.vitalsDoneAt && was.vitalsDoneAt) add("vitalsundone", { station: step.station });
        if (step.calls > was.calls && step.calledAt) add(step.calls > 1 ? "recalled" : "called", { station: step.station, detail: step.calls > 1 ? `${step.calls}×` : "" });
        if (step.doctor && step.doctor !== was.doctor) add("doctor", { station: step.station, detail: step.doctor });
        if (step.status === "missed" && was.status !== "missed") add("missed", { station: step.station });
        if (was.status === "called" && step.status === "waiting" && !step.calledAt) add("uncalled", { station: step.station });
        if (was.status === "missed" && step.status === "waiting") add("requeued", { station: step.station });
        if (step.status === "done" && was.status !== "done") {
          const next = visit.steps.slice(index + 1).find((other) => other.status !== "done");
          add("done", { station: step.station, to: next?.station, detail: step.billing && !was.billing ? billingText(step.billing, consultation(step.station)) : "", note: step.billing && !was.billing ? step.billing.note : "" });
        }
        if (was.status === "done" && step.status !== "done") add("backtoline", { station: step.station });
        const paidBefore = new Set(was.paid ?? []), paidNow = new Set(step.paid ?? []);
        for (const key of paidNow) if (!paidBefore.has(key)) add("charged", { station: step.station, detail: key.replace(/^\d+:/, "") });
        for (const key of paidBefore) if (!paidNow.has(key)) add("uncharged", { station: step.station, detail: key.replace(/^\d+:/, "") });
      });
      for (const step of prev.steps) if (!visit.steps.some((other) => other.id === step.id)) add("removed", { station: step.station });
    }
    if (events.length) visit.log = [...(visit.log ?? []), ...events].slice(-LOG_MAX);
  }
}


/** A laminated card of this box that was called and has no queue number yet. */
const openCard = (state: QueueState, number: number, box: CardBox) => state.cards.find((item) => item.number === number && cardBoxOf(item.box) === box && !item.givenAt);

function run(state: QueueState, action: QueueAction, now: number, options: ActionOptions = {}): ActionResult {
  // An administrator signed in on the clinic server needs no configuration PIN.
  const configAllowed = (pin: unknown) => options.configOk ?? configPinOk(state.settings.configPin, pin as string | undefined);
  const findVisit = (id: string) => state.visits.find((visit) => visit.id === id && !visit.cancelled);

  switch (action.type) {
    case "issueCard": {
      const box = cardBoxOf(action.box);
      const count = cardCountOf(state.settings, box);
      const used = new Set(state.cards.filter((card) => cardBoxOf(card.box) === box).map((card) => card.number));
      let number = action.card;
      if (number !== undefined) {
        if (!Number.isInteger(number) || number < 1 || number > count) return fail(`Card numbers run from 1 to ${count}.`);
        if (used.has(number)) return fail(`Card ${number} is already with a patient.`);
      } else {
        number = Array.from({ length: count }, (_, index) => index + 1).find((value) => !used.has(value));
        if (number === undefined) return fail("All laminated cards are in use.");
      }
      state.cards.push({ number, issuedAt: now, calledAt: null, calls: 0, ...(box === "H" ? { box } : {}) });
      return { ok: true, card: number };
    }
    case "callCard": {
      // Laminated cards: the next card in order (01, 02 …, back to 01 after the last), or one called again.
      // The HMO box has its own cards, order and counters.
      const box = cardBoxOf(action.box);
      const counters = cardCounterNames(state.settings, box);
      const counter = Math.round(Number(action.counter ?? 0));
      if (!(counter >= 0 && counter < counters.length)) return fail("Choose the counter.");
      let card: Card | undefined;
      if (action.card !== undefined) {
        card = openCard(state, action.card, box);
        if (!card) return fail(`${cardCallLabel(action.card, box)} is not waiting for a queue number.`);
      } else {
        const count = cardCountOf(state.settings, box);
        const number = Math.min(Math.max(1, Math.round((box === "H" ? state.nextHmoCard : state.nextCard) ?? 1)), count);
        // The same card from an earlier round that never got a number is called as the new one.
        state.cards = state.cards.filter((item) => !(item.number === number && cardBoxOf(item.box) === box && !item.givenAt));
        card = { number, issuedAt: now, calledAt: null, calls: 0, ...(box === "H" ? { box } : {}) };
        state.cards.push(card);
        if (box === "H") state.nextHmoCard = number >= count ? 1 : number + 1;
        else state.nextCard = number >= count ? 1 : number + 1;
      }
      card.calledAt = now;
      card.calls += 1;
      card.counter = counter;
      card.missedAt = null;
      const label = cardCallLabel(card.number, box);
      announce(state, { at: now, kind: "card", label, station: "DESK", counter: counters[counter], ...(box === "H" ? { box } : {}) });
      return { ok: true, card: card.number, label };
    }
    case "cardMissed": {
      const box = cardBoxOf(action.box);
      const card = openCard(state, action.card, box);
      if (!card) return fail(`${cardCallLabel(action.card, box)} is not waiting for a queue number.`);
      card.missedAt = now;
      return { ok: true };
    }
    case "cardToNumber": {
      // The counter chooses Regular or Priority lane (HMO or HMO priority for the HMO box): the patient gets the
      // queue number and returns the card.
      const box = cardBoxOf(action.box);
      const card = openCard(state, action.card, box);
      if (!card) return fail(`${cardCallLabel(action.card, box)} is not waiting for a queue number.`);
      const visit = newVisit(state, box === "H" ? "H" : "W", Boolean(action.priority), false, now, "desk");
      if (typeof visit === "string") return fail(visit);
      visit.fromCard = card.number;
      card.givenAt = now;
      card.visitId = visit.id;
      card.label = arrivalLabel(visit);
      return { ok: true, visitId: visit.id, label: card.label, card: card.number };
    }
    case "removeCard": {
      const box = cardBoxOf(action.box);
      state.cards = state.cards.filter((card) => !(card.number === action.card && cardBoxOf(card.box) === box));
      return { ok: true };
    }
    case "resetCards": {
      if (!configAllowed(action.configPin) && !options.access?.includes("cards")) return fail(CONFIG_PIN_NEEDED);
      // Patients who already got a queue number keep it; only the cards of that box start again at 01.
      const box = cardBoxOf(action.box);
      state.cards = state.cards.filter((card) => cardBoxOf(card.box) !== box);
      if (box === "H") state.nextHmoCard = 1;
      else state.nextCard = 1;
      return { ok: true };
    }
    case "reserveNumbers": {
      // Pre-printed numbers: printed ahead of time for a day, and kept for their slips.
      const group = action.group;
      if (!PREPRINT_GROUPS.includes(group)) return fail("Choose Regular, Priority lane, HMO, Clinic 1–3 or Procedures numbers.");
      const day = String(action.day ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < state.day) return fail("Choose today or a later day for the slips.");
      const from = Math.round(Number(action.from));
      const to = Math.round(Number(action.to));
      if (!(from >= 1 && to >= from && to <= 999)) return fail("Choose numbers from 1 to 999, the first one not above the last.");
      if (to - from + 1 > 500) return fail("Print at most 500 numbers at a time.");
      if (day === state.day) {
        for (let seq = from; seq <= to; seq += 1) {
          if (numberTaken(state, group, seq) && !reservedSeqs(state, group).has(seq)) return fail(`${groupLabel(state.settings, group, seq)} is already given today. Start from ${groupLabel(state.settings, group, nextNumber(state, group))}.`);
        }
      }
      // Printing the same numbers again (more copies) keeps them once.
      const same = (state.reserved ?? []).some((item) => item.day === day && item.group === group && item.from === from && item.to === to);
      if (!same) state.reserved = [...(state.reserved ?? []).filter((item) => item.day >= state.day), { id: newId(), day, group, from, to, createdAt: now }];
      return { ok: true };
    }
    case "cancelReservation": {
      const kept = (state.reserved ?? []).filter((item) => item.id !== action.id);
      if (kept.length === (state.reserved ?? []).length) return fail("Those pre-printed numbers were not found.");
      state.reserved = kept;
      return { ok: true };
    }
    case "arrivePreprinted": {
      // A patient hands in a pre-printed slip: its number joins Waiting to register.
      const group = action.group;
      const seq = Math.round(Number(action.seq));
      if (!PREPRINT_GROUPS.includes(group) || !(seq >= 1 && seq <= 999)) return fail("Type the number on the slip, e.g. 05, PL-03, HMO-02 or PSP-04.");
      const label = groupLabel(state.settings, group, seq);
      if (!reservedSeqs(state, group).has(seq)) return fail(`${label} is not a pre-printed number for today. Check the date on the slip.`);
      if (numberTaken(state, group, seq)) return fail(`${label} has already arrived.`);
      const visit = newVisit(state, group === "R" || group === "PL" ? "W" : (group as PatientKind), group === "PL", false, now, "desk", seq);
      if (typeof visit === "string") return fail(visit);
      visit.preprinted = true;
      return { ok: true, visitId: visit.id, label: arrivalLabel(visit) };
    }
    case "arrive": {
      // The kiosk also sends the patient's name and cellphone, so the Concierge does not type them.
      const mobile = phMobile(action.mobile);
      if (mobile === null) return fail(MOBILE_HELP);
      const visit = newVisit(state, action.kind, Boolean(action.priority), Boolean(action.newPatient), now, "desk");
      if (typeof visit === "string") return fail(visit);
      visit.name = clean(action.name, 80);
      visit.mobile = mobile;
      const purposes = (Array.isArray(action.purposes) ? action.purposes : []).map((purpose) => clean(purpose, 80)).filter(Boolean).slice(0, 8);
      if (purposes.length) visit.purposes = purposes;
      return { ok: true, visitId: visit.id, label: arrivalLabel(visit) };
    }
    case "callRegistration": {
      const group = action.group ?? (action.hmo === undefined ? undefined : action.hmo ? "H" : "R");
      const waiting = waitingToRegister(state).filter((item) => group === undefined || numberGroup(item.kind) === group);
      const visit = action.visitId ? waiting.find((item) => item.id === action.visitId) : waiting.find((item) => !item.regCalledAt);
      if (!visit) return fail(action.visitId ? "That number is not waiting to register." : "Everyone waiting has been called. Use Call on a number to call it again.");
      visit.regCalledAt = now;
      visit.regCalls = (visit.regCalls ?? 0) + 1;
      const label = arrivalLabel(visit);
      announce(state, { at: now, kind: "registration", label, station: "DESK", hmo: visit.kind === "H" });
      return { ok: true, visitId: visit.id, label };
    }
    case "register": {
      let visit: Visit | string | undefined;
      if (action.visitId) {
        visit = findVisit(action.visitId);
        if (!visit || isRegistered(visit)) return fail("That queue number is no longer waiting to register.");
      } else {
        // A pre-registered Clinic 1–3 patient gets that clinic's pre-scheduled number (PS1-01 …).
        const kind = action.preRegister && clinicOf(kindOf(action.visit.kind)) ? prescheduledKind(kindOf(action.visit.kind)) : action.visit.kind;
        // 📅 Pre-register: the number the desk chose (e.g. the patient's place on the doctor's list), if it is free.
        let seq: number | undefined;
        if (action.preRegister && action.visit.seq !== undefined && action.visit.seq !== null && String(action.visit.seq).trim() !== "") {
          seq = Math.round(Number(action.visit.seq));
          const group = numberGroup(kindOf(kind));
          const label = groupLabel(state.settings, group, seq);
          if (!(seq >= 1 && seq <= 999)) return fail("Choose a queue number from 1 to 999.");
          if (numberTaken(state, group, seq) || sharedGroups(group).some((item) => reservedSeqs(state, item).has(seq as number))) return fail(`${label} is already given. Choose another number (the next free one is ${groupLabel(state.settings, group, nextNumber(state, group))}).`);
        }
        visit = newVisit(state, kind, Boolean(action.visit.priority), Boolean(action.visit.newPatient), now, "desk", seq);
        if (typeof visit === "string") return fail(visit);
      }
      const problem = registerVisit(state, visit, action.visit, now);
      if (problem) return fail(problem);
      if (visit.card !== null) state.cards = state.cards.filter((card) => !(card.number === (visit as Visit).card && cardBoxOf(card.box) === "R"));
      // A scheduled patient entered before they come: their number is ready, but no line until they arrive.
      if (action.preRegister && !action.visitId) {
        visit.expected = true;
        visit.preRegisteredAt = now;
        visit.appointment = /^\d{1,2}:\d{2}$/.test(String(action.visit.appointment ?? "").trim()) ? String(action.visit.appointment).trim() : "";
        visit.steps.forEach((step) => { step.status = "pending"; step.queuedAt = null; });
      }
      return { ok: true, visitId: visit.id, label: currentLabel(visit) };
    }
    case "clearClinic": {
      if (!/^P[1-4]$/.test(String(action.clinic))) return fail("Choose Clinic 1, 2, 3 or Procedures.");
      const kind = action.clinic as PatientKind;
      const clinic = clinicOf(kind);
      const station = `C${kind[1]}`;
      let count = 0;
      for (const visit of state.visits) {
        if (visit.clearedAt || clinicOf(visit.kind) !== clinic) continue;
        const step = currentStep(visit);
        const completed = isRegistered(visit) && !visit.expected && !step;
        // A patient now at another service (e.g. the laboratory) keeps going there with their number.
        if (!visit.cancelled && isRegistered(visit) && !visit.expected && step && step.station !== station) continue;
        visit.clearedAt = now;
        if (!visit.cancelled && !completed) visit.cancelled = true;
        count += 1;
      }
      // 🩺 Cleared for another doctor: the one set for the clinic is taken off.
      if (state.clinicDoctors?.[kind as "P1"]) { const doctors = { ...state.clinicDoctors }; delete doctors[kind as "P1"]; state.clinicDoctors = doctors; }
      // Procedures: patients still in line keep their number, so new numbers start again at 01 only once no one is left.
      const kept = kind === "P4" && state.visits.some((visit) => !visit.clearedAt && !visit.cancelled && clinicOf(visit.kind) === clinic);
      if (!kept) {
        setCounter(state, numberGroup(kind), 1);
        setCounter(state, numberGroup(prescheduledKind(kind)), 1);
      }
      return { ok: true, count };
    }
    case "callVitals": {
      const station = findStation(state, action.station);
      if (!station) return fail("Unknown station.");
      const waiting = waitingFor(state, station.code);
      // Without a patient chosen, the next one in line who has not been called for vital signs yet.
      const target = action.visitId ? waiting.find((visit) => visit.id === action.visitId) : waiting.find((visit) => !currentStep(visit)!.vitalsCalledAt && !currentStep(visit)!.vitalsDoneAt);
      if (!target) return fail(action.visitId ? "That patient is not waiting for this station." : "Everyone waiting has been called for vital signs.");
      const step = currentStep(target)!;
      step.vitalsCalledAt = now;
      step.vitalsCalls = (step.vitalsCalls ?? 0) + 1;
      const label = ticketLabel(target, station.code);
      announce(state, { at: now, kind: "vitals", label, station: station.code });
      return { ok: true, visitId: target.id, label };
    }
    case "vitalsDone": {
      const visit = waitingFor(state, action.station).find((item) => item.id === action.visitId);
      if (!visit) return fail("That patient is not waiting for this station.");
      currentStep(visit)!.vitalsDoneAt = action.done === false ? null : now;
      return { ok: true };
    }
    case "moveInLine": {
      const station = findStation(state, action.station);
      const visit = findVisit(action.visitId);
      if (!station || !visit) return fail("That patient is not waiting for this station.");
      const list = waitingFor(state, station.code);
      const from = list.indexOf(visit);
      if (from < 0) return fail("That patient is not waiting for this station.");
      const to = typeof action.to === "number" ? Math.round(action.to) : from + (Number(action.offset) < 0 ? -1 : 1);
      if (!Number.isFinite(to) || to < 0 || to >= list.length || to === from) return { ok: true };
      list.splice(from, 1);
      list.splice(to, 0, visit);
      // The whole line keeps this order; patients who join later wait after it.
      list.forEach((item, index) => { currentStep(item)!.lineOrder = index; });
      return { ok: true };
    }
    case "movePreRegistered": {
      const visit = findVisit(action.visitId);
      if (!visit?.expected) return fail("That patient is not in the pre-registered list.");
      const list = preRegisteredList(state, clinicOf(visit.kind));
      const from = list.indexOf(visit);
      const to = typeof action.to === "number" ? Math.round(action.to) : from + (Number(action.offset) < 0 ? -1 : 1);
      if (!Number.isFinite(to) || to < 0 || to >= list.length || to === from) return { ok: true };
      list.splice(from, 1);
      list.splice(to, 0, visit);
      // From now on the whole list keeps the order staff set; patients pre-registered later go to the end.
      list.forEach((item, index) => { item.order = index; });
      return { ok: true };
    }
    case "selfCheckIn": {
      // A pre-registered patient checks in at the kiosk or with the QR code: name and cellphone find their appointment.
      // Checking in again only shows the number again.
      const visit = findPreRegistered(state, action.name, action.mobile);
      if (typeof visit === "string") return fail(visit);
      const already = !visit.expected;
      if (visit.expected) arriveNow(visit, now);
      return { ok: true, visitId: visit.id, label: currentLabel(visit), already };
    }
    case "checkIn": {
      const visit = findVisit(action.visitId);
      if (!visit || !visit.expected) return fail("That patient is not waiting to arrive.");
      arriveNow(visit, now);
      return { ok: true, visitId: visit.id, label: currentLabel(visit) };
    }
    case "qrArrive": {
      // The QR code at the Concierge only hands out an arrival number, like the desk's Queue number button.
      // The Concierge calls it and registers the patient (walk-in or scheduled, services) as usual.
      // The patient also gives their name and why they came; the Concierge sees both when registering them.
      const name = clean(action.name, 80);
      if (name.length < 2) return fail("Please type your full name.");
      const purposes = (Array.isArray(action.purposes) ? action.purposes : []).map((purpose) => clean(purpose, 80)).filter(Boolean).slice(0, 8);
      if (!purposes.length) return fail("Please choose the purpose of your visit.");
      const mobile = phMobile(action.mobile);
      if (mobile === null) return fail(MOBILE_HELP);
      const visit = newVisit(state, "W", Boolean(action.priority), false, now, "self");
      if (typeof visit === "string") return fail(visit);
      visit.verified = true;
      visit.name = name;
      visit.mobile = mobile;
      visit.purposes = purposes;
      return { ok: true, visitId: visit.id, label: arrivalLabel(visit) };
    }
    case "verify": {
      const visit = findVisit(action.visitId);
      if (!visit) return fail("Patient not found.");
      visit.verified = true;
      return { ok: true };
    }
    case "savePhysician": {
      // 🩺 Any staff member may add a doctor to the Requesting physician list (removing is in System configuration).
      const name = clean(action.name, 80);
      if (name.length < 2) return fail("Type the doctor's name.");
      const list = state.settings.physicians ?? [];
      if (list.some((item) => item.toLowerCase() === name.toLowerCase())) return { ok: true };
      if (list.length >= MAX_PHYSICIANS) return fail(`The doctors list is full (${MAX_PHYSICIANS}). Remove some in System configuration.`);
      state.settings.physicians = [...list, name].sort((a, b) => a.localeCompare(b));
      return { ok: true };
    }
    case "updateVisit": {
      const visit = findVisit(action.visitId);
      if (!visit) return fail("Patient not found.");
      if (action.name !== undefined) {
        const name = clean(action.name, 80);
        if (!name) return fail("Enter the patient's name.");
        visit.name = name;
      }
      if (action.mobile !== undefined && clean(action.mobile, 20) !== visit.mobile) {
        visit.mobile = clean(action.mobile, 20);
        // A new cellphone number: the last SMS error was for the old one.
        visit.smsError = "";
        visit.smsErrorAt = null;
      }
      if (action.notes !== undefined) visit.notes = clean(action.notes, 200);
      // HMO patients: the HMO company and LOA / approval number typed wrong or brought later.
      if (visit.kind === "H" && action.hmo !== undefined) visit.hmo = clean(action.hmo, 60);
      if (visit.kind === "H" && action.loa !== undefined) visit.loa = clean(action.loa, 40);
      if (action.priority !== undefined) visit.priority = Boolean(action.priority);
      if (action.newPatient !== undefined) visit.newPatient = Boolean(action.newPatient);
      if (action.birthDate !== undefined) {
        const birthDate = birthDateOf(action.birthDate, state.day);
        if (birthDate === null) return fail("Check the birthday: choose a real date that is not in the future.");
        visit.birthDate = birthDate;
        // The age comes from the birthday; without one, the age staff typed (if any).
        const typedAge = Math.round(Number(action.age));
        visit.age = birthDate ? ageOn(birthDate, state.day) : action.age !== null && action.age !== undefined && String(action.age) !== "" && Number.isFinite(typedAge) && typedAge >= 0 && typedAge <= 130 ? typedAge : null;
      }
      if (action.requestedBy !== undefined) setRequests(visit, action.requestedBy);
      else if (action.requestingPhysician !== undefined) {
        visit.requestingPhysician = clean(action.requestingPhysician, 80);
        delete visit.requestedBy;
      }
      // Walk-in or pre-scheduled chosen wrong (PS1-21 ↔ CL1-21): only the tag changes, the number and the place in line stay.
      if (action.walkIn !== undefined) {
        const kind = action.walkIn ? WALK_IN_OF[visit.kind] : SCHEDULED_OF[visit.kind];
        if (kind) {
          if (visit.expected) return fail("Change this after the patient arrives.");
          visit.kind = kind;
          visit.prefix = prefixOf(state.settings, kind);
        }
      }
      // Clinic 1–3: the desk gives the patient another number (e.g. their place on the doctor's list), if it is free. The place in line stays.
      if (action.seq !== undefined && action.seq !== null && String(action.seq).trim() !== "" && Math.round(Number(action.seq)) !== visit.seq) {
        const seq = Math.round(Number(action.seq));
        if (!WALK_IN_OF[visit.kind] && !SCHEDULED_OF[visit.kind]) return fail("The number can be changed only for Clinic 1–3 patients.");
        if (visit.expected) return fail("Change this after the patient arrives.");
        if (!(seq >= 1 && seq <= 999)) return fail("Choose a queue number from 1 to 999.");
        const group = numberGroup(visit.kind);
        if (numberTaken(state, group, seq) || sharedGroups(group).some((item) => reservedSeqs(state, item).has(seq))) return fail(`${groupLabel(state.settings, group, seq)} is already given. Choose another number (the next free one is ${groupLabel(state.settings, group, nextNumber(state, group))}).`);
        visit.seq = seq;
      }
      return { ok: true };
    }
    case "markMessaged": {
      const visit = findVisit(action.visitId);
      if (!visit) return fail("Patient not found.");
      visit.messagedAt = now;
      return { ok: true };
    }
    case "smsResult": {
      const visit = findVisit(action.visitId);
      if (!visit) return fail("Patient not found.");
      if (action.ok) {
        // Next in line, your turn and the vital signs call are kept on the service's step, so each is sent once per service.
        const step = action.station ? visit.steps.find((item) => item.station === action.station && item.status !== "done") : undefined;
        if (action.kind === "assigned" || action.kind === "issued") visit.smsAssignedAt = now;
        else if (action.kind === "next") { visit.smsNextAt = now; if (step) step.smsNextAt = now; }
        else if (action.kind === "thanks") visit.smsThanksAt = now;
        else { visit.smsTurnAt = now; if (step) step[action.kind === "vitals" ? "smsVitalsAt" : "smsTurnAt"] = now; }
        if (action.station) visit.smsLastStation = action.station;
        visit.smsError = "";
        visit.smsErrorAt = null;
      } else {
        visit.smsError = clean(action.error, 200) || "The SMS could not be sent.";
        visit.smsErrorAt = now;
      }
      return { ok: true };
    }
    case "call": {
      const station = findStation(state, action.station);
      if (!station) return fail("Unknown station.");
      // Several patients called in together: each is shown and read out; those the station was serving are completed.
      if (Array.isArray(action.visitIds) && action.visitIds.length > 1) {
        const group = [...new Set(action.visitIds.map(String))].slice(0, 10).map((id) => findVisit(id));
        if (group.some((visit) => { const step = visit && currentStep(visit); return !visit || !step || step.station !== station.code || !["waiting", "missed"].includes(step.status); })) return fail("Someone chosen is no longer waiting for this station.");
        const visits = group as Visit[];
        servingAt(state, station.code).forEach((visit) => { if (!visits.includes(visit)) finishStep(visit, now); });
        const labels = visits.map((visit) => {
          const step = currentStep(visit)!;
          step.status = "called";
          step.calledAt = now;
          step.calls += 1;
          delete step.lineOrder;
          const label = ticketLabel(visit, station.code);
          announce(state, { at: now, kind: "ticket", label, station: station.code });
          return label;
        });
        return { ok: true, visitId: visits[0].id, visitIds: visits.map((visit) => visit.id), label: labels.join(", ") };
      }
      let target: Visit | undefined;
      if (action.visitId) {
        target = findVisit(action.visitId);
        const step = target && currentStep(target);
        if (!target || !step || step.station !== station.code || !["waiting", "missed"].includes(step.status)) return fail("That patient is not waiting for this station.");
      } else {
        target = waitingFor(state, station.code)[0];
        if (!target) return fail(`No one is waiting for ${station.name}.`);
      }
      // Calling the next patient completes whoever the station was serving.
      servingAt(state, station.code).forEach((visit) => { if (visit.id !== target!.id) finishStep(visit, now); });
      const step = currentStep(target)!;
      step.status = "called";
      step.calledAt = now;
      step.calls += 1;
      // A patient returned to the line later takes their place again instead of an old dragged one.
      delete step.lineOrder;
      const label = ticketLabel(target, station.code);
      announce(state, { at: now, kind: "ticket", label, station: station.code });
      return { ok: true, visitId: target.id, label };
    }
    case "recall": {
      const visit = findVisit(action.visitId);
      const step = visit && currentStep(visit);
      if (!visit || !step || step.status !== "called") return fail("That patient has not been called yet.");
      step.calls += 1;
      step.calledAt = now;
      announce(state, { at: now, kind: "ticket", label: ticketLabel(visit, step.station), station: step.station });
      return { ok: true };
    }
    case "payTick": {
      // 💳 The Cashier ticks each charge once it is charged; kept on the server, so another screen or a reload keeps it.
      const visit = findVisit(action.visitId);
      const step = visit && currentStep(visit);
      if (!visit || !step || step.status !== "called" || findStation(state, step.station)?.service !== "cashier") return fail("That patient is not being served at the Cashier.");
      const key = clean(action.key, 90);
      if (!key) return fail("Choose a charge.");
      const list = (step.paid ?? []).filter((item) => item !== key);
      step.paid = action.on ? [...list, key].slice(-40) : list;
      return { ok: true };
    }
    case "uncall": {
      // Undoes a call made by mistake: the patient waits again at this station, in their old place, without being called.
      // The TV takes them off "Now serving" (it only shows patients being served).
      const visit = findVisit(action.visitId);
      const step = visit && currentStep(visit);
      if (!visit || !step || step.status !== "called") return fail("That patient is not being called.");
      step.status = "waiting";
      step.calledAt = null;
      return { ok: true, visitId: visit.id, label: ticketLabel(visit, step.station) };
    }
    case "complete": {
      const visit = findVisit(action.visitId);
      if (!visit || !currentStep(visit)) return fail("That patient has no open service.");
      if (action.sendTo) {
        const station = findStation(state, action.sendTo);
        if (!station?.active) return fail("Choose an available station to send the patient to.");
        if (visit.steps.length >= MAX_STEPS) return fail(`A visit can have at most ${MAX_STEPS} services.`);
      }
      const billing = cleanBilling(action.billing, chargesOf(findStation(state, currentStep(visit)!.station)));
      if (billing) currentStep(visit)!.billing = billing;
      finishStep(visit, now, action.sendTo);
      const next = currentStep(visit);
      return { ok: true, visitId: visit.id, label: next ? ticketLabel(visit, next.station) : undefined };
    }
    case "tvStatus": {
      // The lobby TV reports every 30 seconds (it has no staff PIN), so staff can see whether calls will be heard.
      state.tv = { seenAt: now, sound: Boolean(action.sound) };
      return { ok: true };
    }
    case "callBack": {
      // Calls a patient this station already served back to it (e.g. the doctor needs them again).
      const station = findStation(state, action.station);
      if (!station) return fail("Unknown station.");
      const visit = findVisit(action.visitId);
      if (!visit || visit.cancelled || !visit.steps.some((step) => step.station === station.code && step.status === "done")) return fail(`That patient has not been served at ${station.name} today.`);
      const open = currentStep(visit);
      if (open?.station === station.code) return fail(open.status === "called" ? "That patient is already being served here." : "That patient is already in this station's line.");
      if (open?.status === "called") return fail(`${ticketLabel(visit, open.station)} is being served at ${findStation(state, open.station)?.name ?? open.station} right now.`);
      if (visit.steps.length >= MAX_STEPS) return fail(`A visit can have at most ${MAX_STEPS} services.`);
      // Like Call next, this completes whoever the station was serving.
      servingAt(state, station.code).forEach((other) => finishStep(other, now));
      // The patient's next service waits until they are done here again.
      if (open) { open.status = "pending"; open.queuedAt = null; }
      const step = makeStep(station.code, now, false);
      Object.assign(step, { status: "called", queuedAt: now, calledAt: now, calls: 1 });
      const index = visit.steps.findIndex((item) => item.status !== "done");
      visit.steps.splice(index < 0 ? visit.steps.length : index, 0, step);
      const label = ticketLabel(visit, station.code);
      announce(state, { at: now, kind: "ticket", label, station: station.code });
      return { ok: true, visitId: visit.id, label };
    }
    case "backToLine": {
      // Undoes a service finished by mistake (e.g. the wrong number was called and completed): the patient waits again
      // at this station, in their old place, without being called; their next service waits until then.
      const station = findStation(state, action.station);
      if (!station) return fail("Unknown station.");
      const visit = findVisit(action.visitId);
      const index = visit ? visit.steps.map((step) => step.station === station.code && step.status === "done").lastIndexOf(true) : -1;
      if (!visit || visit.cancelled || index < 0) return fail(`That patient has not been served at ${station.name} today.`);
      const open = currentStep(visit);
      if (open?.status === "called") return fail(`${ticketLabel(visit, open.station)} is being served at ${findStation(state, open.station)?.name ?? open.station} right now.`);
      if (visit.steps.slice(index + 1).some((step) => step.status === "done")) return fail("That patient was already served at the next station. Use Call again instead.");
      const step = visit.steps[index];
      Object.assign(step, { status: "waiting", calledAt: null, doneAt: null });
      visit.steps.slice(index + 1).forEach((later) => { later.status = "pending"; later.queuedAt = null; });
      return { ok: true, visitId: visit.id, label: ticketLabel(visit, station.code) };
    }
    case "miss": {
      const visit = findVisit(action.visitId);
      const step = visit && currentStep(visit);
      if (!step || !["called", "waiting"].includes(step.status)) return fail("That patient is not in line.");
      step.status = "missed";
      return { ok: true };
    }
    case "setRoute": {
      const visit = findVisit(action.visitId);
      if (!visit || !isRegistered(visit)) return fail("Patient not found.");
      const codes = Array.isArray(action.stations) ? action.stations.map(String) : [];
      for (const code of codes) if (!findStation(state, code)?.active) return fail(`Station ${code} is not available.`);
      let done = visit.steps.filter((step) => step.status === "done");
      // A finished service entered twice can be deleted; one of each stays, and one with charges is kept.
      const drop = new Set((Array.isArray(action.dropDone) ? action.dropDone : []).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < done.length));
      for (const i of drop) {
        const step = done[i];
        if (step.billing || !done.some((other, j) => j !== i && !drop.has(j) && other.station === step.station)) return fail(`${step.station} can only be deleted when it was entered twice.`);
      }
      done = done.filter((_, i) => !drop.has(i));
      const open = visit.steps.filter((step) => step.status !== "done");
      // The service being given right now cannot be moved or removed.
      const locked = open[0]?.status === "called" ? [open[0]] : [];
      if (done.length + locked.length + codes.length > MAX_STEPS) return fail(`A visit can have at most ${MAX_STEPS} services.`);
      // Reuse matching steps so a patient who stays first in a line keeps their place.
      const unused = open.slice(locked.length);
      const next = codes.map((code) => {
        const index = unused.findIndex((step) => step.station === code);
        return index >= 0 ? unused.splice(index, 1)[0] : makeStep(code, now, false);
      });
      next.forEach((step, index) => {
        // A pre-registered patient who has not arrived joins no line yet.
        if (index === 0 && !locked.length && !visit.expected) {
          if (step.status === "pending") { step.status = "waiting"; step.queuedAt = now; }
        } else {
          step.status = "pending";
          step.queuedAt = null;
        }
      });
      // Procedures sent for a station (e.g. X-ray: Chest PA) replace the ones on its open step.
      const procedures = action.procedures && typeof action.procedures === "object" ? action.procedures : null;
      if (procedures) for (const step of next) if (step.station in procedures) {
        const list = cleanProcedures(procedures[step.station], 12);
        if (list.length) step.procedures = list; else delete step.procedures;
      }
      visit.steps = [...done, ...locked, ...next];
      return { ok: true, visitId: visit.id, label: currentLabel(visit) };
    }
    case "setTimed": {
      const visit = findVisit(action.visitId);
      if (!visit || !isRegistered(visit)) return fail("Patient not found.");
      const station = findStation(state, action.station);
      if (!station?.active) return fail("Choose an available station.");
      const minutes = Math.round(Number(action.minutes));
      if (!(minutes >= 5 && minutes <= 180 && minutes % 5 === 0)) return fail("Choose from 5 minutes to 3 hours.");
      const step = currentStep(visit);
      if (step?.station === station.code && step.status === "called") finishStep(visit, now);
      else if (!visit.steps.some((item) => item.station === station.code && item.status === "done")) return fail(`${visit.name || "This patient"} was not served at ${station.name} yet.`);
      const draw = visit.steps.filter((item) => item.station === station.code && item.status === "done").length + 1;
      visit.timed = [...(visit.timed ?? []).filter((item) => item.station !== station.code), { station: station.code, readyAt: now + minutes * 60000, setAt: now, minutes, draw }];
      const next = currentStep(visit);
      return { ok: true, visitId: visit.id, label: next ? ticketLabel(visit, next.station) : undefined };
    }
    case "cancelTimed": {
      const visit = findVisit(action.visitId);
      const kept = (visit?.timed ?? []).filter((item) => item.station !== action.station);
      if (!visit || kept.length === (visit.timed ?? []).length) return fail("That timed test was not found.");
      if (kept.length) visit.timed = kept; else delete visit.timed;
      return { ok: true };
    }
    case "timedDue": {
      let count = 0;
      for (const visit of state.visits) {
        if (visit.cancelled || visit.expected || !visit.timed?.length) continue;
        for (const entry of [...visit.timed]) {
          const early = action.visitId === visit.id && action.station === entry.station;
          if (entry.readyAt > now && !early) continue;
          bringBack(visit, entry, early ? now : entry.readyAt, now);
          count += 1;
        }
      }
      return count ? { ok: true, count } : fail("No timed test is due yet.");
    }
    case "requeue": {
      const visit = findVisit(action.visitId);
      const step = visit && currentStep(visit);
      if (!step || step.status !== "missed") return fail("Only missed patients can be returned to the line.");
      step.status = "waiting";
      step.queuedAt = now;
      return { ok: true };
    }
    case "cancel": {
      const visit = findVisit(action.visitId);
      if (!visit) return fail("Patient not found.");
      // An arrival number removed before registering is dropped, so the next arrival can be given it again.
      if (!isRegistered(visit)) {
        state.visits = state.visits.filter((item) => item !== visit);
        return { ok: true };
      }
      visit.cancelled = true;
      return { ok: true };
    }
    // 📢 TV notice: one at a time; the TV chimes, reads it out and shows it big, then as a banner until it ends.
    case "tvNotice": {
      const notice = sendNotice(state, action.notice, now, options.by, newId, (visitId) => {
        const visit = state.visits.find((item) => item.id === visitId && !item.cancelled);
        return visit ? arrivalLabel(visit) : null;
      });
      if (typeof notice === "string") return fail(notice);
      const visit = notice.visitId ? state.visits.find((item) => item.id === notice.visitId) : undefined;
      if (visit) visit.pagedAt = now;
      return { ok: true, label: notice.number ?? notice.plate };
    }
    case "tvNoticeAgain": {
      const notice = state.notice;
      if (!noticeActive(notice, now)) return fail("There is no notice on the TV now.");
      notice.shownAt = now;
      // Said again near its end: it stays at least another minute.
      if (notice.until !== null) notice.until = Math.max(notice.until, now + 60000);
      const visit = notice.visitId ? state.visits.find((item) => item.id === notice.visitId) : undefined;
      if (visit) visit.pagedAt = now;
      return { ok: true };
    }
    case "tvNoticeStop": {
      state.notice = null;
      return { ok: true };
    }
    case "clinicDoctor": {
      const error = setClinicDoctor(state, action, now, options.by);
      return error ? fail(error) : { ok: true };
    }
    case "restore": {
      const visit = state.visits.find((item) => item.id === action.visitId);
      if (!visit) return fail("Only today's patients can be brought back. This visit is no longer on today's board.");
      if (!visit.cancelled) return fail("That patient is not cancelled.");
      if (visit.clearedAt) return fail("That clinic was already cleared for another doctor. Register the patient again.");
      // The queue number was kept (a cancelled patient's number is not given again), so the patient comes back with it, in the same place in each line.
      visit.cancelled = false;
      return { ok: true };
    }
    case "updateSettings": {
      const settings = sanitizeSettings(action.settings, state.settings);
      if (typeof settings === "string") return fail(settings);
      // Without the configuration PIN, only the video's sound and volume may change (the front desk's TV sound control),
      // and a co-admin also the settings of the parts given to them.
      if (!configAllowed(action.configPin)) {
        const before = sanitizeSettings(state.settings, state.settings);
        if (typeof before === "string") return fail(CONFIG_PIN_NEEDED);
        const allowed = accessKeys(options.access);
        allowed.add("videoSound").add("videoVolume");
        const keys = new Set([...Object.keys(before), ...Object.keys(settings)]);
        const changed = [...keys].filter((key) => JSON.stringify((before as Record<string, unknown>)[key]) !== JSON.stringify((settings as Record<string, unknown>)[key]));
        if (changed.some((key) => !allowed.has(key))) return fail(CONFIG_PIN_NEEDED);
      }
      state.settings = settings;
      return { ok: true };
    }
    case "resetDay":
      if (!configAllowed(action.configPin) && !options.access?.includes("clearQueue")) return fail(CONFIG_PIN_NEEDED);
      // Pre-registered Clinic 1–3 and Procedures patients who have not arrived yet are kept (e.g. tomorrow's schedule).
      Object.assign(state, freshQueue(state, now));
      return { ok: true };
    case "setConfigPin": {
      if (!configAllowed(action.current)) return fail("The current configuration PIN is not right.");
      const pin = String(action.pin ?? "").trim();
      if (!/^\d{4,8}$/.test(pin)) return fail("The configuration PIN must be 4 to 8 digits.");
      state.settings.configPin = hashConfigPin(pin, newId());
      return { ok: true };
    }
    case "checkConfigPin":
      return configAllowed(action.pin) ? { ok: true } : fail("That configuration PIN is not right.");
    default:
      return fail("Unknown action.");
  }
}

/** Items a doctor can mark for payment at the cashier, besides the professional fee. */
/** 🩺 At most this many saved doctors. */
const MAX_PHYSICIANS = 300;
export const BILLING_ITEMS = ["Admin fee", "Clearance", "Medical certificate", "Additional procedure"];

/** 💳 The charges a station ticks before the Cashier, until the clinic changes them in System configuration → Stations. */
export const DEFAULT_CHARGES: Record<string, string[]> = { PE: ["Pedia 2D echo", "Pedia cardio consult", "Fetal echo", "Consult"] };
export const chargesOf = (station: Station | undefined): string[] => (station ? station.charges ?? DEFAULT_CHARGES[station.code] ?? [] : []);

function cleanBilling(input: Billing | undefined, charges: string[] = []): Billing | null {
  if (!input || (input.fee !== "pf" && input.fee !== "none")) return null;
  const items = Array.isArray(input.items) ? input.items.map((item) => clean(item, 60)).filter((item) => BILLING_ITEMS.includes(item) || charges.includes(item)) : [];
  const note = clean(input.note, 300);
  return { fee: input.fee, items: [...new Set(items)], ...(note ? { note } : {}) };
}

function withoutBilling(step: Step): Step {
  const copy = { ...step };
  delete copy.billing;
  delete copy.paid;
  delete copy.doctor;
  return copy;
}

/** Removes names, mobile numbers, notes and charges so the TV board and patient phones never receive them. */
/** The state as screens get it: the configuration PIN's hash is replaced by whether one is set. */
export function withoutSecrets(state: QueueState): QueueState {
  const { configPin, sms, ...settings } = state.settings;
  // Only the known fields: settings saved before (e.g. an old SMS gateway password) never reach a screen.
  const smsView: SmsSettings | undefined = sms ? { enabled: sms.enabled, telegramBot: sms.telegramBot, autoAssigned: sms.autoAssigned, autoIssued: sms.autoIssued, autoNext: sms.autoNext, autoTurn: sms.autoTurn, autoThanks: sms.autoThanks, assignedText: smsTextOf(sms, "assigned"), issuedText: smsTextOf(sms, "issued"), nextText: smsTextOf(sms, "next"), turnText: smsTextOf(sms, "turn"), thanksText: smsTextOf(sms, "thanks"), telegramTokenSet: Boolean(sms.telegramToken) } : undefined;
  // 🕘 The visits' activity stays on the server (History → visit details), so screens get no more to download.
  return { ...state, settings: { ...settings, ...(smsView ? { sms: smsView } : {}), configPinSet: Boolean(configPin) }, visits: state.visits.map((visit) => { if (!visit.log) return visit; const copy = { ...visit }; delete copy.log; return copy; }) };
}

export function publicView(state: QueueState): QueueState {
  const view = withoutSecrets(state);
  // Only the Telegram bot's name, for the Telegram poster's QR code.
  const sms = view.settings.sms;
  const telegram = sms?.enabled && sms.telegramBot ? { enabled: true, telegramBot: sms.telegramBot } : undefined;
  return { ...view, clinicDoctors: publicDoctors(state.clinicDoctors), settings: { ...view.settings, sms: telegram as SmsSettings | undefined, physicians: undefined }, visits: view.visits.map((visit) => ({ ...visit, name: "", mobile: "", notes: "", hmo: "", loa: "", smsError: undefined, purposes: undefined, birthDate: undefined, age: undefined, requestingPhysician: undefined, requestedBy: undefined, steps: visit.steps.map(withoutBilling) })) };
}
