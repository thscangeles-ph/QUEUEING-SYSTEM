// 🩺 Doctor in Clinic 1–3: who is using the clinic room today, set by the front desk.
// Each patient called in (or finished) there while a doctor is set is tagged with the doctor's name,
// so the front desk, the activity and the Excel reports show who saw each patient.
// The board (public/thsc-queue-board.html) has a plain JavaScript copy of these functions for local mode.
import type { ClinicDoctor, ClinicDoctorInput, QueueState } from "./types";

/** The clinics a doctor can be set for: Clinic 1, 2 and 3 (their rooms are the stations C1, C2 and C3). */
export const DOCTOR_CLINICS = ["P1", "P2", "P3"] as const;
export type DoctorClinic = (typeof DOCTOR_CLINICS)[number];
export const isDoctorClinic = (clinic: unknown): clinic is DoctorClinic => (DOCTOR_CLINICS as readonly string[]).includes(String(clinic));
/** The clinic's room: Clinic 1 → station C1. */
export const doctorStation = (clinic: DoctorClinic) => `C${clinic[1]}`;
/** The clinic of a room: station C1 → Clinic 1 (P1); other stations have none. */
export const clinicOfRoom = (station: string): DoctorClinic | null => (/^C[1-3]$/.test(station) ? (`P${station[1]}` as DoctorClinic) : null);

const cleanText = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Sets, changes or removes the doctor of a clinic, or their status (in the clinic, on a break, out for the day),
 * the time they leave, and whether the lobby TV shows their name. Returns an error to show, or null when done.
 */
export function setClinicDoctor(state: QueueState, input: ClinicDoctorInput, now: number, by?: string): string | null {
  if (!isDoctorClinic(input.clinic)) return "Choose Clinic 1, 2 or 3.";
  const doctors = { ...(state.clinicDoctors ?? {}) };
  if (input.remove) {
    delete doctors[input.clinic];
    state.clinicDoctors = doctors;
    return null;
  }
  let doctor = doctors[input.clinic] ? { ...doctors[input.clinic]! } : undefined;
  if (input.name !== undefined) {
    const name = cleanText(input.name, 60);
    if (!name) return "Type the doctor's name.";
    // Another doctor: starts now, in the clinic. The TV setting stays as the clinic had it.
    if (!doctor || doctor.name.toUpperCase() !== name.toUpperCase()) doctor = { name, status: "in", since: now, statusAt: now, tv: doctor?.tv ?? true };
    else doctor.name = name;
    if (by) doctor.by = by;
  }
  if (!doctor) return "Choose the doctor first.";
  if (input.until !== undefined) {
    const until = cleanText(input.until, 20);
    if (until) doctor.until = until; else delete doctor.until;
  }
  if (input.tv !== undefined) doctor.tv = Boolean(input.tv);
  if (input.status !== undefined) {
    if (!["in", "break", "out"].includes(input.status)) return "Choose In the clinic, On a break or Out.";
    if (doctor.status !== input.status) { doctor.status = input.status; doctor.statusAt = now; }
    const back = cleanText(input.backAt, 20);
    if (input.status === "break" && back) doctor.backAt = back; else delete doctor.backAt;
  }
  doctors[input.clinic] = doctor as ClinicDoctor;
  state.clinicDoctors = doctors;
  return null;
}

/** Tags the patients called in (or finished) in a clinic room just now with the doctor there, unless the doctor is out. */
export function tagDoctors(state: QueueState, now: number) {
  const doctors = state.clinicDoctors;
  if (!doctors) return;
  for (const visit of state.visits) {
    if (visit.cancelled) continue;
    for (const step of visit.steps) {
      if (step.doctor) continue;
      const clinic = clinicOfRoom(step.station);
      const doctor = clinic ? doctors[clinic] : undefined;
      if (!doctor || doctor.status === "out") continue;
      const justNow = (step.status === "called" && step.calledAt === now) || (step.status === "done" && step.doneAt === now && step.calledAt);
      if (justNow) step.doctor = doctor.name;
    }
  }
}

/** For the lobby TV: only the doctors whose name it may show, who are not out. */
export function publicDoctors(doctors: QueueState["clinicDoctors"]): QueueState["clinicDoctors"] {
  if (!doctors) return undefined;
  const shown: NonNullable<QueueState["clinicDoctors"]> = {};
  for (const clinic of DOCTOR_CLINICS) {
    const doctor = doctors[clinic];
    if (doctor?.tv && doctor.status !== "out") shown[clinic] = { name: doctor.name, status: doctor.status, since: 0, statusAt: 0, tv: true };
  }
  return shown;
}
