import type { SlipWidth } from "./escpos";
import type { ConfigPin } from "./pin";
import type { TvMedia } from "./youtube";

/** W walk-in, S scheduled, H HMO (its own numbering: HMO-01-C1), P1–P3 Clinic 1–3 patients (CL1-01-C1),
 *  S1–S3 Clinic 1–3 patients pre-registered before they came (PS1-01-C1). Each H, P and S kind has its own numbering. */
export type PatientKind = "W" | "S" | "H" | "P1" | "P2" | "P3" | "P4" | "S1" | "S2" | "S3" | "S4";
/** Each numbering counts from 01 every day: R regular (walk-in and scheduled share it), H HMO, P1–P3 Clinic 1–3, S1–S3 pre-scheduled Clinic 1–3. */
export type NumberGroup = "R" | "H" | "P1" | "P2" | "P3" | "P4" | "S1" | "S2" | "S3" | "S4" | "PL";
/** The numberings that have a tag before the number (regular numbers have none). */
export type TaggedGroup = Exclude<NumberGroup, "R">;
export type ServiceType = "consultation" | "procedure" | "laboratory" | "imaging" | "cashier" | "hmo" | "other";
export type StepStatus = "pending" | "waiting" | "called" | "done" | "missed";

export type Station = {
  /** Short code used inside the queue number, e.g. C1 in 01-C1-W. */
  code: string;
  name: string;
  service: ServiceType;
  /** Where the patient should go when called, read out on the TV. */
  location: string;
  /** Scheduled patients may choose this station on the QR self check-in page. */
  selfCheckIn: boolean;
  active: boolean;
  /** Stations with the same group (e.g. "Procedures") also share one screen on the Stations page, with one combined line. */
  group?: string;
  /** Patients are called for vital signs before they go in (as at the clinics). Not set: clinics (consultation) only. */
  vitals?: boolean;
  /** The procedures the front desk can tag for this station (e.g. X-ray: Chest PA …); the station sees them. */
  procedures?: string[];
  /** 💳 Charges the station ticks before sending the patient to the Cashier (e.g. Pedia Echo: Pedia 2D echo, Pedia cardio consult, Fetal echo, Consult). */
  charges?: string[];
};

export type Step = {
  id: string;
  station: string;
  status: StepStatus;
  queuedAt: number | null;
  calledAt: number | null;
  doneAt: number | null;
  calls: number;
  /** Place in the station's line once staff have dragged patients in it; cleared when the patient is called. */
  lineOrder?: number;
  /** Clinic stations: when the patient was last called for vital signs before going in, how often, and when they were taken. */
  vitalsCalledAt?: number | null;
  vitalsCalls?: number;
  vitalsDoneAt?: number | null;
  /** Telegram reminders for this service: when "next in line", "your turn" and the vital signs call were sent. */
  smsNextAt?: number | null;
  smsTurnAt?: number | null;
  smsVitalsAt?: number | null;
  /** Set when a consultation is finished: the professional fee (or no charge) and other items to pay at the cashier. */
  billing?: Billing;
  /** Procedures tagged at registration for this service (e.g. Chest PA), shown at the station. */
  procedures?: string[];
  /** 💳 Cashier: the charges (and doctor's notes) ticked as charged, by their checklist key (e.g. "1:Medical certificate"). */
  paid?: string[];
  /** ⏱ A timed test (e.g. the 2nd blood draw of a fasting test): which draw this is. */
  timedDraw?: number;
  /** A line the patient left for a timed test: their old place in it, kept for when they come back. */
  resumeQueuedAt?: number | null;
  /** 🩺 Clinic 1–3: the doctor set for the clinic when the patient was called in (or finished) there. */
  doctor?: string;
};

/** ⏱ Fasting / timed test: the patient comes back to this station when the time is up. */
export type TimedReturn = { station: string; readyAt: number; setAt: number; minutes: number; draw: number };

/**
 * 🕘 One thing that happened in a visit, for History → visit details: when, what (a short code, e.g. "called", "done"),
 * at which station, by which staff account (when staff sign in with accounts), and details (charges, next station …).
 */
export type VisitEvent = { at: number; what: string; station?: string; to?: string; by?: string; detail?: string; note?: string };

/** note: the doctor's note to the Cashier, e.g. a discount or an adjusted fee. */
export type Billing = { fee: "pf" | "none"; items: string[]; note?: string };

export type Visit = {
  id: string;
  /** ⏱ Timed tests still to come back for (e.g. the next blood draw in 30 minutes). */
  timed?: TimedReturn[];
  /** Daily sequence number shared by every service of the visit (the 01 in 01-C1-W). */
  seq: number;
  kind: PatientKind;
  name: string;
  mobile: string;
  notes: string;
  priority: boolean;
  /** "PL": a regular patient numbered in the priority lane (PL-01 …), with its own count. */
  lane?: "PL";
  /** The regular number this patient had before moving to the priority lane at registration (not given to anyone else today). */
  laneFrom?: number;
  /** Came with this laminated card: a Concierge counter gave the queue number for it. */
  fromCard?: number;
  /** Came with a pre-printed slip (Pre-printed numbers): the number was printed ahead of time. */
  preprinted?: boolean;
  /** First visit to the clinic. */
  newPatient?: boolean;
  /** HMO patients: the HMO company and the LOA / approval number. Staff only; never sent to the TV or phones. */
  hmo?: string;
  loa?: string;
  source: "desk" | "self";
  verified: boolean;
  cancelled: boolean;
  card: number | null;
  /** False while the patient holds only an arrival number (01-W); visits saved before arrival numbers have no flag and were registered. */
  registered?: boolean;
  /** When the arrival number was last called to the front desk for registration. */
  regCalledAt?: number | null;
  regCalls?: number;
  registeredAt?: number | null;
  createdAt: number;
  /** Patient details from registration (staff only): birthday "YYYY-MM-DD", age in years on the visit day, and the requesting physician. */
  birthDate?: string;
  age?: number | null;
  requestingPhysician?: string;
  /** 🩺 Two or more requesting physicians: each doctor's name and what they asked for ("XR" a whole service, "XR:Chest PA" one procedure).
   *  requestingPhysician then holds all their names ("Dr. Santos, Dr. Reyes"). Staff only. */
  requestedBy?: PhysicianRequest[];
  /** When the clinic was cleared for another doctor: the visit no longer holds its number, and if it was still open it ended then. */
  clearedAt?: number | null;
  /** The tag before the number ("HMO-", "CL1-" …), as set in System configuration when the number was given. */
  prefix?: string;
  /** Pre-registered for today (a scheduled Clinic 1–3 patient) and not here yet: the first service waits until the Concierge marks them arrived. */
  expected?: boolean;
  /** Appointment time of a pre-registered patient, e.g. "10:30". */
  appointment?: string;
  /** Place in the clinic's pre-registered list, once staff have moved patients up or down in it. */
  order?: number;
  /** When the Concierge pre-registered the patient; createdAt becomes the arrival time when they come. */
  preRegisteredAt?: number | null;
  /** Why the patient came, chosen on the QR check-in page (e.g. "Doctor consultation", "ECG"). Staff only. */
  purposes?: string[];
  /** When the one-time queue message was sent to the patient. */
  messagedAt: number | null;
  /** 📢 Last time the patient (or their companion) was paged on the TV. */
  pagedAt?: number;
  /** Telegram reminders to the patient: when the "number assigned", the last "next in line" and the last "your turn" reminders were sent, and for which station. */
  smsAssignedAt?: number | null;
  smsNextAt?: number | null;
  smsTurnAt?: number | null;
  smsLastStation?: string;
  /** When the "thank you for visiting" message was sent, after the last service (Complete visit). */
  smsThanksAt?: number | null;
  /** Why the last reminder could not be sent, and when (cleared by the next one that is sent, or a new cellphone number). */
  smsError?: string;
  smsErrorAt?: number | null;
  steps: Step[];
  /** 🕘 Everything that happened in the visit (oldest first, at most 150), kept for History. Not sent to screens. */
  log?: VisitEvent[];
};

/**
 * A laminated card (Laminated cards): a patient takes the next card from the box; a Concierge counter calls it
 * (counter: 0 = the first counter's name, 1 = the second) and gives the patient a queue number (Regular or Priority lane).
 */
export type Card = {
  number: number; issuedAt: number; calledAt: number | null; calls: number;
  counter?: number; missedAt?: number | null; givenAt?: number | null; visitId?: string; label?: string;
  /** "H": an HMO laminated card (its own box, numbers and counters); missing means a Regular card. */
  box?: CardBox;
};
/** Which box of laminated cards: R = Regular (Concierge), H = HMO. */
export type CardBox = "R" | "H";

export type Announcement = {
  id: string;
  at: number;
  /** vitals: a patient waiting for a clinic is called for vital signs first. */
  kind: "ticket" | "card" | "registration" | "vitals";
  label: string;
  /** Station code for tickets, or "DESK" for registration cards and arrival numbers. */
  station: string;
  /** A laminated card call: the counter it goes to (e.g. Concierge 1). */
  counter?: string;
  /** A laminated card call from the HMO box. */
  box?: CardBox;
  /** A registration call for an HMO patient (sent to the HMO Desk). */
  hmo?: boolean;
  destination: string;
};

/** A requesting physician and the services ("XR") or procedures ("XR:Chest PA") they asked for. */
export type PhysicianRequest = { name: string; items: string[] };

export type Settings = {
  /** 🩺 Saved doctors for "Requesting physician": staff pick one as they type (and ＋ Save new ones). Staff only. */
  physicians?: string[];
  /** The clinic's name on every screen, slip, message and report; missing means The Heart Specialists Clinic. */
  clinicName?: string;
  stations: Station[];
  cardCount: number;
  /** Laminated cards: patients take a numbered card; the Concierge counters call the cards before giving queue numbers. */
  cardsOn?: boolean;
  /** The words over a card's number on the TV (e.g. LAMINATED CARD, QUEUE CARD); "Laminated card" when empty. */
  cardLabel?: string;
  /** The names of the counters that call laminated cards (what the TV says), e.g. Concierge 1 and Concierge 2. */
  cardCounters?: string[];
  /** HMO laminated cards: their own box (default 30 cards), counters and words on the TV. */
  hmoCardsOn?: boolean;
  hmoCardCount?: number;
  hmoCardCounters?: string[];
  hmoCardLabel?: string;
  ticker: string;
  /** The lobby TV's playlist while patients wait: YouTube videos, playlists and channels, and pictures, played in turn and repeated. */
  tvMedia?: TvMedia[];
  /** Seconds each picture stays on the TV; missing means 10. */
  slideSeconds?: number;
  /** The first YouTube link of tvMedia, kept for Queue Boards saved before the TV had a playlist. */
  youtube?: string;
  videoSound?: boolean;
  /** How the TV and other screens reach a clinic server: its Wi-Fi or its LAN cable (Ethernet) address. Missing means Wi-Fi. */
  displayConnection?: "wifi" | "lan";
  /** false: the clinic server computer does not open the TV display on its extended screen (HDMI), e.g. when the TVs get the queue over the LAN. Missing means it does. */
  serverTv?: boolean;
  /** Volume of the TV video's sound, 0–100; set from the front desk. Missing means 60. */
  videoVolume?: number;
  /** Where patients have their vital signs taken before a clinic (read on the TV); missing means "Vital Signs". */
  vitalsPlace?: string;
  /** The tags before the queue numbers of HMO (HMO), Clinic 1–3 (CL1 …) and pre-scheduled Clinic 1–3 (PS1 …) patients, e.g. { H: "HMO", P1: "DRA" }. Missing ones use the defaults. */
  numberTags?: Partial<Record<TaggedGroup, string>>;
  /** The address inside the QR code poster (the server address patients' phones can reach), e.g. http://172.16.100.62:3000. Empty means automatic. */
  qrAddress?: string;
  /** The clinic server's receipt printer for kiosk slips: a Windows printer name, a COM port (e.g. a Bluetooth printer's COM5) or a /dev device. Empty means no printer. */
  slipPrinter?: string;
  /** Paper width of that printer in mm (58, 76, 80 or 112); missing means 58. */
  slipWidth?: SlipWidth;
  /** Salted hash of the configuration PIN that protects System configuration. Never sent to any screen. */
  configPin?: ConfigPin;
  /** Sent to the screens instead of configPin: whether System configuration has a PIN. */
  configPinSet?: boolean;
  /** Language of the TV's spoken announcements; missing means English only. */
  announceLanguage?: AnnounceLanguage;
  /** Reminders and messages to pre-registered patients, by the clinic's Telegram bot. */
  sms?: SmsSettings;
  /** TVs that each show only some stations, opened at /queue/display?tv=<id>. */
  tvScreens?: TvScreen[];
  /** All TVs show every station (the TV screens list is kept but not used). */
  tvSameOnAll?: boolean;
  /** Minutes per patient for the patients' "Estimated waiting time": clinics (consultation) and procedures (procedure and imaging stations). Missing means automatic (today's pace). */
  waitMinutes?: WaitMinutes;
  /** The patient Wi-Fi printed on the check-in poster as a second QR code (scan to join), so phones on mobile data connect first. */
  patientWifi?: PatientWifi;
  /** How the lobby TV is laid out (System configuration → TV layout); missing parts use the standard layout. */
  tvLayout?: TvLayout;
};

/**
 * nextWidth: Next in line's share of the screen width in % (25–60; missing = standard). side: which side Next in line is on.
 * numberSize: the size of the Next in line queue numbers in % (60–200; missing = 100). They still get smaller when they do not fit.
 * maxNumbers: numbers shown per station before "+ N more" (0 = all). nowServing: show the Now serving boxes.
 * afterCall: what the big box shows once a call is callHold seconds old (missing = 60): "serving" (Now serving, the default), "welcome", or "calling" (stays Now calling).
 * servingHold: seconds Now serving stays before Welcome (missing = until the patient is done).
 */
export type TvLayout = { nextWidth?: number; side?: "right" | "left"; numberSize?: number; maxNumbers?: number; nowServing?: boolean; afterCall?: "serving" | "welcome" | "calling"; callHold?: number; servingHold?: number };

/** security: "WPA" (WPA/WPA2/WPA3), "WEP" or "nopass" (open network). The password is printed on the poster, so it is not a secret. */
/** showPassword: print the password under the QR code too (missing means yes); the QR code always holds it. */
export type PatientWifi = { ssid: string; password: string; security: "WPA" | "WEP" | "nopass"; showPassword?: boolean };

/** stations: minutes per patient for one station (e.g. { E1: 25, TM: 40 }); they come before the consultation / procedure minutes. */
export type WaitMinutes = { consultation?: number; procedure?: number; stations?: Record<string, number> };

/** A TV in one area of the clinic: its name on the TV, the stations it shows, and whether it shows registration calls. */
/** connection: how this TV reaches the server (its Wi-Fi or LAN cable address); missing means the Display connection setting. */
/** media: what this TV shows of the TV playlist; missing means videos and pictures. "pictures" helps LG TVs, whose browser hides the page while a video plays. */
export type TvScreen = { id: string; name: string; stations: string[]; registration: boolean; connection?: "wifi" | "lan"; media?: "pictures" | "none" };

export type SmsSettings = {
  enabled: boolean;
  /** The Telegram bot's token from @BotFather. Never sent to any screen; screens get telegramTokenSet instead. */
  telegramToken?: string;
  telegramTokenSet?: boolean;
  /** The bot's username (without @), for its t.me link; found from the token. */
  telegramBot?: string;
  /** Send automatically: when a pre-registered patient's number is assigned, when a patient's queue number is issued at registration
   * (regular, HMO, clinic walk-in), when a patient becomes next in line at a service, and when it is their turn. */
  autoAssigned: boolean;
  autoIssued?: boolean;
  autoNext: boolean;
  autoTurn?: boolean;
  /** Send "thank you for visiting" when the patient's visit is complete. */
  autoThanks?: boolean;
  /** The texts, with {name} {fullname} {number} {clinic} {appointment} {service} filled in. */
  assignedText: string;
  issuedText?: string;
  nextText: string;
  turnText?: string;
  thanksText?: string;
};

export type AnnounceLanguage = "en" | "en+fil" | "fil";

/**
 * Numbers printed ahead of time on paper slips (Pre-printed numbers), for one day: kept for those slips, so the kiosk,
 * the QR check-in and the desk skip them. A slip's number joins the queue when the Concierge marks it arrived.
 */
export type Reservation = { id: string; day: string; group: NumberGroup; from: number; to: number; createdAt: number };

export type QueueState = {
  day: string;
  nextSeq: number;
  /** Next HMO number (HMO-01, HMO-02, …); missing on queues saved before HMO numbers existed. */
  nextHmoSeq?: number;
  /** Next Clinic 1–3 numbers (CL1-01 …) and pre-scheduled Clinic 1–3 numbers (PS1-01 …); missing until the first one is given. */
  nextClinicSeq?: Partial<Record<"P1" | "P2" | "P3" | "P4" | "S1" | "S2" | "S3" | "S4" | "PL", number>>;
  /** Last report from the lobby TV: when it was seen and whether its sound is on, shown on the staff screens. */
  tv?: { seenAt: number; sound: boolean };
  visits: Visit[];
  cards: Card[];
  announcements: Announcement[];
  settings: Settings;
  /** Numbers kept for pre-printed slips, today's and later days'. */
  reserved?: Reservation[];
  /** The next laminated card to call (1 … cardCount, then 1 again); starts at 1 every day. */
  nextCard?: number;
  /** The next HMO laminated card to call (1 … hmoCardCount, then 1 again). */
  nextHmoCard?: number;
  /** 📢 The notice on the lobby TV now (paging a vehicle owner, a patient …); one at a time. */
  notice?: TvNotice | null;
  /** 🩺 The doctor using Clinic 1, 2 or 3 today, set by the front desk; cleared each day. */
  clinicDoctors?: Partial<Record<"P1" | "P2" | "P3", ClinicDoctor>>;
};

/** 🩺 The doctor in a clinic: since when, in the clinic or on a break (back at …) or out, and whether the TV shows the name. */
export type ClinicDoctor = { name: string; status: "in" | "break" | "out"; since: number; statusAt: number; backAt?: string; until?: string; tv: boolean; by?: string };
export type ClinicDoctorInput = { clinic: string; name?: string; until?: string; tv?: boolean; status?: ClinicDoctor["status"]; backAt?: string; remove?: boolean };

export type TvNoticeKind = "vehicle" | "patient" | "companion" | "other";
/** 📢 A notice flashed on the lobby TV: big for 20 seconds (chimed and read out), then a banner until it ends. */
export type TvNotice = {
  id: string;
  kind: TvNoticeKind;
  /** Vehicle owner: the plate number (ABC 1234) and the vehicle (white Toyota Vios). */
  plate?: string;
  vehicle?: string;
  /** A ready-made reason (NOTICE_REASONS) or the staff's own words. */
  reason?: string;
  reasonText?: string;
  /** Patient or companion: the visit and its queue number. The TV shows and says the number only, never the name. */
  visitId?: string;
  number?: string;
  /** Other message: a title and the message. */
  title?: string;
  message?: string;
  /** Where to go: parking area, front desk … */
  place: string;
  /** How many times it is read out, each time it is sent or said again (1–3). */
  times: number;
  at: number;
  /** When it was sent or last said again. */
  shownAt: number;
  /** When it leaves the TV; null: until stopped. */
  until: number | null;
  by?: string;
};
export type TvNoticeInput = Partial<Pick<TvNotice, "kind" | "plate" | "vehicle" | "reason" | "reasonText" | "visitId" | "title" | "message" | "place" | "times">> & { minutes?: number };

export type VisitInput = {
  kind: PatientKind;
  name: string;
  mobile?: string;
  notes?: string;
  priority?: boolean;
  newPatient?: boolean;
  hmo?: string;
  loa?: string;
  stations: string[];
  /** Procedures for each chosen station, by station code (e.g. { XR: ["Chest PA"] }). */
  procedures?: Record<string, string[]>;
  /** 📅 Pre-register: the number to give (e.g. 5 for PS1-05) instead of the next free one. */
  seq?: number | null;
  card?: number | null;
  /** Appointment time of a pre-registered patient, e.g. "10:30". */
  appointment?: string;
  /** Birthday as "YYYY-MM-DD"; the age is worked out from it. */
  birthDate?: string;
  /** Age in years, when the birthday is not known. */
  age?: number | null;
  requestingPhysician?: string;
  /** Two or more requesting physicians, with what each asked for (see Visit.requestedBy). */
  requestedBy?: PhysicianRequest[];
};

export type QueueAction =
  | { type: "issueCard"; card?: number; box?: CardBox }
  | { type: "callCard"; counter?: number; card?: number; box?: CardBox }
  | { type: "cardMissed"; card: number; box?: CardBox }
  | { type: "cardToNumber"; card: number; priority?: boolean; box?: CardBox }
  | { type: "removeCard"; card: number; box?: CardBox }
  /** Laminated cards start again at 01; the called and given cards are cleared (their queue numbers stay). */
  | { type: "resetCards"; configPin?: string; box?: CardBox }
  | { type: "reserveNumbers"; day: string; group: NumberGroup; from: number; to: number }
  | { type: "cancelReservation"; id: string }
  | { type: "arrivePreprinted"; group: NumberGroup; seq: number }
  | { type: "arrive"; kind: PatientKind; priority?: boolean; newPatient?: boolean; name?: string; mobile?: string; purposes?: string[] }
  /** Calls the next number of one numbering (group) to register; hmo is the older way to say group H (true) or R (false). */
  | { type: "callRegistration"; visitId?: string; hmo?: boolean; group?: NumberGroup }
  /** preRegister: a new number for a scheduled patient who is not here yet (they join the line with checkIn). */
  | { type: "register"; visitId?: string; visit: VisitInput; preRegister?: boolean }
  /** A pre-registered patient has arrived: their first service's line starts now. */
  | { type: "checkIn"; visitId: string }
  | { type: "selfCheckIn"; name?: string; mobile?: string }
  /** Clears Clinic 1–3 (P1–P3) for another doctor: its open, waiting and pre-registered patients are removed and its numbers start again at 01. */
  | { type: "clearClinic"; clinic: string }
  /** A clinic calls a waiting patient (or the next one not yet called) for vital signs, before calling them in. */
  | { type: "callVitals"; station: string; visitId?: string }
  /** Marks a waiting patient's vital signs as taken (done: false undoes it). */
  | { type: "vitalsDone"; station: string; visitId: string; done?: boolean }
  /** Moves a patient in a station's waiting line: to a place (to, from 0, when dragged) or one up (-1) or down (1). */
  | { type: "moveInLine"; station: string; visitId: string; to?: number; offset?: number }
  /** Moves a pre-registered patient in their clinic's list: to a place (to, from 0, when dragged) or one up (-1) or down (1). */
  | { type: "movePreRegistered"; visitId: string; to?: number; offset?: number }
  /** A patient takes a queue number with the QR code, giving their name and the purpose(s) of the visit. */
  | { type: "qrArrive"; name?: string; mobile?: string; purposes?: string[]; priority?: boolean }
  | { type: "verify"; visitId: string }
  /** Fix a patient's details after registration (name, cellphone, birthday or age, requesting physician …). */
  | { type: "savePhysician"; name: string }
  | { type: "updateVisit"; visitId: string; name?: string; mobile?: string; notes?: string; priority?: boolean; newPatient?: boolean; birthDate?: string; age?: number | null; requestingPhysician?: string; requestedBy?: PhysicianRequest[]; walkIn?: boolean; seq?: number; hmo?: string; loa?: string }
  | { type: "markMessaged"; visitId: string }
  /** Records an SMS sent (or not sent, with why) to a patient by the clinic server. */
  | { type: "smsResult"; visitId: string; kind: "assigned" | "issued" | "next" | "turn" | "vitals" | "thanks"; station?: string; ok: boolean; error?: string }
  /** visitIds: call several patients in together (e.g. a family); the patients a station was serving are completed. */
  | { type: "call"; station: string; visitId?: string; visitIds?: string[] }
  | { type: "recall"; visitId: string }
  | { type: "uncall"; visitId: string }
  /** 💳 Cashier: tick (on) or untick a charge of the checklist once charged; key as in the checklist (e.g. "1:Medical certificate"). */
  | { type: "payTick"; visitId: string; key: string; on: boolean }
  | { type: "complete"; visitId: string; sendTo?: string; billing?: Billing }
  /** ⏱ Fasting / timed test: the patient comes back to this station after these minutes (5 to 180); completes the service being given here. */
  | { type: "setTimed"; visitId: string; station: string; minutes: number }
  | { type: "cancelTimed"; visitId: string; station: string }
  /** Timed tests whose time is up join their station's line, first; with visitId and station, that one now (early). */
  | { type: "timedDue"; visitId?: string; station?: string }
  | { type: "miss"; visitId: string }
  | { type: "callBack"; station: string; visitId: string }
  | { type: "backToLine"; station: string; visitId: string }
  | { type: "tvStatus"; sound: boolean }
  /** 📢 Flash a notice on the lobby TV (replaces the one there); say it again; take it off the TV. */
  | { type: "tvNotice"; notice: TvNoticeInput }
  | { type: "tvNoticeAgain" }
  | { type: "tvNoticeStop" }
  /** 🩺 Sets, changes or removes the doctor of Clinic 1–3, their status (in, on a break, out) or whether the TV shows the name. */
  | ({ type: "clinicDoctor" } & ClinicDoctorInput)
  | { type: "requeue"; visitId: string }
  /** Replaces the services still to come; finished services and the one being served now stay as they are. */
  /** procedures: for stations with a procedure list (e.g. X-ray), what to do there, by station code. */
  /** dropDone: finished services to delete (positions among the finished ones), only a repeat of another finished service. */
  | { type: "setRoute"; visitId: string; stations: string[]; procedures?: Record<string, string[]>; dropDone?: number[] }
  | { type: "cancel"; visitId: string }
  /** A patient cancelled by mistake goes back to where they were, with the same queue number (today's patients only). */
  | { type: "restore"; visitId: string }
  /** configPin is the configuration PIN; the front desk's TV sound control may change only the video's sound without it. */
  | { type: "updateSettings"; settings: Settings; configPin?: string }
  | { type: "resetDay"; configPin?: string }
  /** Sets or changes the configuration PIN; current is needed when one is already set. */
  | { type: "setConfigPin"; current?: string; pin: string }
  /** Only checks the configuration PIN (to open System configuration); nothing is saved. */
  | { type: "checkConfigPin"; pin: string };

export type ActionResult = { ok: true; visitId?: string; visitIds?: string[]; label?: string; card?: number; count?: number; already?: boolean } | { ok: false; error: string };

export const PUBLIC_ACTIONS: QueueAction["type"][] = ["qrArrive", "selfCheckIn", "tvStatus"];
/** Actions that only check something: the server answers them without saving. */
export const READ_ONLY_ACTIONS: QueueAction["type"][] = ["checkConfigPin"];
