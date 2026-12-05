import { randomBytes } from "node:crypto";
import { getBackend } from "./server-store";

// 📨 Staff messages: notes between the front desk and the stations, with files (request forms, results, pictures).
// Kept on the clinic server for 30 days; only signed-in staff (or the staff PIN) can read them and their files.
// "Places" are the screens: DESK (front desk), a station code (L1, XR …) or ALL (everyone).

export type ChatFile = { id: string; name: string; type: string; size: number };
export type StaffMessage = {
  id: string;
  at: number;
  /** Who sent it: the signed-in person, and the screen it was sent from. */
  from: { name: string; username: string; place: string; placeName: string; device?: string };
  /** Where it goes: ALL, DESK or a station code, and what that place is called. */
  to: string;
  toName: string;
  text: string;
  /** The patient it is about (optional): today's visit, its queue number and name. */
  visitId?: string;
  label?: string;
  patient?: string;
  files: ChatFile[];
  /** The screens (places) that opened it. The computer that sent it is never told about it (from.device). */
  readBy: string[];
};
type Store = { version: number; messages: StaffMessage[] };

const STORE = "staff-chat";
const KEEP_DAYS = 30;
const KEEP_MESSAGES = 1000;
export const MAX_FILES = 5;
/** One file: 10 MB. One message: 25 MB of files. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
/** Pictures, PDF, Word, Excel and text files. */
const FILE_TYPES = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf|text\/(plain|csv)|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|vnd\.ms-excel))$/;
const FILE_ID = /^sc-[a-f0-9]{20}$/;
export const isChatFileId = (id: string) => FILE_ID.test(id);

const shared = globalThis as typeof globalThis & { __thscStaffChat?: { store: Store | null; changing: Promise<unknown> } };
const memory = (shared.__thscStaffChat ??= { store: null, changing: Promise.resolve() });
const clean = (value: unknown, max: number) => String(value ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, max);
const cleanLine = (value: unknown, max: number) => clean(value, max).replace(/\s+/g, " ");
const placeOf = (value: unknown) => cleanLine(value, 40).toUpperCase().replace(/[^A-Z0-9:_ -]/g, "");

async function load(): Promise<Store> {
  if (!memory.store) {
    const saved = await getBackend()?.loadData<Store>(STORE);
    memory.store = { version: Number(saved?.version ?? 0), messages: Array.isArray(saved?.messages) ? saved.messages : [] };
  }
  return memory.store;
}

/** Changes the messages one at a time and saves them. */
function change<T>(edit: (store: Store) => T | Promise<T>): Promise<T> {
  const task = memory.changing.then(async () => {
    const store = await load();
    const result = await edit(store);
    store.version += 1;
    await getBackend()?.saveData(STORE, store);
    return result;
  });
  memory.changing = task.catch(() => undefined);
  return task;
}

export async function chatMessages(): Promise<{ version: number; messages: StaffMessage[] }> {
  const store = await load();
  return { version: store.version, messages: store.messages };
}

type NewFile = { name?: unknown; type?: unknown; data?: unknown };
export type NewMessage = { to?: unknown; toName?: unknown; place?: unknown; placeName?: unknown; device?: unknown; text?: unknown; visitId?: unknown; label?: unknown; patient?: unknown; files?: unknown };

/** Saves a new message and its files; returns an error to show, or the message. */
export async function sendChat(input: NewMessage, sender: { name: string; username: string }): Promise<{ error: string } | { message: StaffMessage }> {
  const backend = getBackend();
  if (!backend) return { error: "Staff messages need the clinic's queue server." };
  const text = clean(input.text, 2000);
  const to = placeOf(input.to) || "ALL";
  const place = placeOf(input.place) || "DESK";
  const files = Array.isArray(input.files) ? (input.files as NewFile[]) : [];
  if (!text && !files.length) return { error: "Type a message or attach a file." };
  if (files.length > MAX_FILES) return { error: `Attach at most ${MAX_FILES} files in one message.` };
  const ready: { file: ChatFile; data: string }[] = [];
  let total = 0;
  for (const file of files) {
    const name = cleanLine(file.name, 120).replace(/[\\/]/g, "_") || "file";
    const type = cleanLine(file.type, 120).toLowerCase();
    const data = String(file.data ?? "").replace(/^data:[^,]*,/, "");
    if (!FILE_TYPES.test(type)) return { error: `${name}: attach a picture, PDF, Word, Excel or text file.` };
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { error: `${name} could not be read. Attach it again.` };
    const size = Math.floor((data.length * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
    if (size > MAX_FILE_BYTES) return { error: `${name} is too big. Each file can be up to 10 MB.` };
    total += size;
    if (total > MAX_MESSAGE_BYTES) return { error: "The files are too big together. Send them in two messages." };
    ready.push({ file: { id: `sc-${randomBytes(10).toString("hex")}`, name, type, size }, data });
  }
  for (const { file, data } of ready) await backend.saveMedia(file.id, { type: file.type, data });
  const message: StaffMessage = {
    id: randomBytes(8).toString("hex"),
    at: Date.now(),
    from: { name: cleanLine(sender.name, 60) || "Staff", username: cleanLine(sender.username, 30), place, placeName: cleanLine(input.placeName, 60) || place, ...(/^[a-z0-9]{8,32}$/.test(String(input.device ?? "")) ? { device: String(input.device) } : {}) },
    to,
    toName: cleanLine(input.toName, 60) || (to === "ALL" ? "Everyone" : to),
    text,
    ...(cleanLine(input.visitId, 40) ? { visitId: cleanLine(input.visitId, 40), label: cleanLine(input.label, 30), patient: cleanLine(input.patient, 80) } : {}),
    files: ready.map((item) => item.file),
    // Not read yet anywhere: the other computers of the sender's own place (another front desk) are told too.
    readBy: input.device ? [] : [place],
  };
  const old = await change((store) => {
    store.messages.push(message);
    // Older than 30 days, or past the last 1000: removed with their files.
    const since = Date.now() - KEEP_DAYS * 86400000;
    const keep = store.messages.filter((item) => item.at >= since).slice(-KEEP_MESSAGES);
    const gone = store.messages.filter((item) => !keep.includes(item));
    store.messages = keep;
    return gone;
  });
  for (const item of old) for (const file of item.files) await backend.deleteMedia(file.id).catch(() => undefined);
  return { message };
}

/** A screen opened these messages. */
export function readChat(place: unknown, ids: unknown) {
  const where = placeOf(place);
  const list = Array.isArray(ids) ? ids.map(String) : [];
  return change((store) => {
    for (const message of store.messages) if (list.includes(message.id) && !message.readBy.includes(where)) message.readBy.push(where);
  });
}

/** Removes a message (its sender or an administrator), with its files. */
export async function deleteChat(id: unknown, by: { username: string; admin: boolean }): Promise<{ error: string } | { ok: true }> {
  const backend = getBackend();
  const result = await change((store): { error: string; message?: undefined } | { error?: undefined; message: StaffMessage } => {
    const message = store.messages.find((item) => item.id === String(id));
    if (!message) return { error: "That message was already removed." };
    if (!by.admin && (!by.username || message.from.username !== by.username)) return { error: "Only the person who sent it or an administrator can remove it." };
    store.messages = store.messages.filter((item) => item !== message);
    return { message };
  });
  if (!result.message) return { error: result.error ?? "That message could not be removed." };
  for (const file of result.message.files) await backend?.deleteMedia(file.id).catch(() => undefined);
  return { ok: true };
}

/** A file of a message: its name and type, to send it back. */
export async function chatFile(id: string): Promise<ChatFile | null> {
  return (await load()).messages.flatMap((message) => message.files).find((file) => file.id === id) ?? null;
}
