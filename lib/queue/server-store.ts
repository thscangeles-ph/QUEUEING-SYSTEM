import { createHash, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { sqliteBackend } from "./sqlite-store";
import type { QueueState } from "./types";

export type Stored = { state: QueueState | null; version: number };
/** A picture for the TV slideshow: its media type and base64 data. */
export type Media = { type: string; data: string };
export type Backend = {
  name: "redis" | "file" | "sqlite";
  load(): Promise<Stored>;
  save(state: QueueState, expectedVersion: number): Promise<boolean>;
  saveMedia(id: string, media: Media): Promise<void>;
  loadMedia(id: string): Promise<Media | null>;
  deleteMedia(id: string): Promise<void>;
  /** Other saved data that is kept from day to day (e.g. the patients linked to the Telegram bot). */
  loadData<T>(name: string): Promise<T | null>;
  saveData(name: string, value: unknown): Promise<void>;
  /** Past visits (the database only): the 📅 History page's search, and one visit with all its details. */
  history?(query: HistoryQuery): Promise<HistoryResult>;
  historyVisit?(day: string, id: string): Promise<unknown | null>;
  /** Patients seen before (the database only), for filling in the registration: the latest details of each. */
  patients?(q: string, limit?: number): Promise<PatientMatch[]>;
};

/** A patient from past visits: their latest name, cellphone, birthday, physician and HMO, and how often they came. */
export type PatientMatch = { name: string; mobile: string; birthDate: string | null; age: number | null; physician: string | null; hmo: string | null; lastDay: string; visits: number };

/** status: completed, cancelled (also removed and cleared), or open (not finished); kinds: patient kinds (W, S, H, P1 …). */
export type HistoryQuery = { from: string; to: string; q?: string; kinds?: string[]; status?: "all" | "completed" | "cancelled" | "open"; limit?: number };
export type HistoryRow = {
  day: string; id: string; number: string; kind: string; name: string; mobile: string; birthDate: string | null; age: number | null;
  physician: string | null; hmo: string | null; loa: string | null; appointment: string | null; services: string; status: string;
  createdAt: number | null; registeredAt: number | null; finishedAt: number | null;
};
export type HistoryResult = { rows: HistoryRow[]; summary: { visits: number; completed: number; cancelled: number; open: number; days: number } };

const STATE_KEY = "thsc:queue:state";
const VERSION_KEY = "thsc:queue:version";
const MEDIA_KEY = (id: string) => `thsc:queue:media:${id}`;
const DATA_KEY = (name: string) => `thsc:queue:data:${name}`;
// Compare-and-set so two staff screens acting at the same moment never overwrite each other.
const CAS_SCRIPT = `local v = tonumber(redis.call('GET', KEYS[2]) or '0')
if v ~= tonumber(ARGV[1]) then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], v + 1)
return 1`;

function redisBackend(url: string, token: string): Backend {
  const command = async (args: (string | number)[]) => {
    const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(args), cache: "no-store" });
    const body = (await response.json()) as { result?: unknown; error?: string };
    if (!response.ok || body.error) throw new Error(`Redis error: ${body.error ?? response.status}`);
    return body.result;
  };
  return {
    name: "redis",
    async load() {
      const [state, version] = ((await command(["MGET", STATE_KEY, VERSION_KEY])) as (string | null)[]) ?? [];
      return { state: state ? (JSON.parse(state) as QueueState) : null, version: Number(version ?? 0) };
    },
    async save(state, expectedVersion) {
      return Number(await command(["EVAL", CAS_SCRIPT, 2, STATE_KEY, VERSION_KEY, expectedVersion, JSON.stringify(state)])) === 1;
    },
    async saveMedia(id, media) {
      await command(["SET", MEDIA_KEY(id), JSON.stringify(media)]);
    },
    async loadMedia(id) {
      const media = (await command(["GET", MEDIA_KEY(id)])) as string | null;
      return media ? (JSON.parse(media) as Media) : null;
    },
    async deleteMedia(id) {
      await command(["DEL", MEDIA_KEY(id)]);
    },
    async loadData<T>(name: string) {
      const value = (await command(["GET", DATA_KEY(name)])) as string | null;
      return value ? (JSON.parse(value) as T) : null;
    },
    async saveData(name, value) {
      await command(["SET", DATA_KEY(name), JSON.stringify(value)]);
    },
  };
}

function fileBackend(file: string): Backend {
  const mediaDir = path.join(path.dirname(file), "media");
  let lock: Promise<unknown> = Promise.resolve();
  const read = async (): Promise<Stored> => {
    try {
      return JSON.parse(await readFile(file, "utf8")) as Stored;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { state: null, version: 0 };
      throw error;
    }
  };
  return {
    name: "file",
    load: read,
    save(state, expectedVersion) {
      const task = lock.then(async () => {
        const current = await read();
        if (current.version !== expectedVersion) return false;
        await mkdir(path.dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        await writeFile(temp, JSON.stringify({ state, version: expectedVersion + 1 }));
        await rename(temp, file);
        return true;
      });
      lock = task.catch(() => undefined);
      return task;
    },
    // Pictures are kept beside the queue file, in a "media" folder.
    async saveMedia(id, media) {
      await mkdir(mediaDir, { recursive: true });
      await writeFile(path.join(mediaDir, `${id}.json`), JSON.stringify(media));
    },
    async loadMedia(id) {
      try {
        return JSON.parse(await readFile(path.join(mediaDir, `${id}.json`), "utf8")) as Media;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async deleteMedia(id) {
      await unlink(path.join(mediaDir, `${id}.json`)).catch(() => undefined);
    },
    // Beside the queue file, e.g. telegram-contacts.json.
    async loadData<T>(name: string) {
      try {
        return JSON.parse(await readFile(path.join(path.dirname(file), `${name}.json`), "utf8")) as T;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async saveData(name, value) {
      await mkdir(path.dirname(file), { recursive: true });
      const target = path.join(path.dirname(file), `${name}.json`);
      await writeFile(`${target}.tmp`, JSON.stringify(value));
      await rename(`${target}.tmp`, target);
    },
  };
}

let cached: Backend | null | undefined;

/** Whether this is the clinic's own server (QUEUE_STORE=sqlite, the database, or file), not the website. */
export const isClinicServer = () => process.env.QUEUE_STORE === "sqlite" || process.env.QUEUE_STORE === "file";

/**
 * Shared mode is on when Upstash/Vercel KV credentials are present, or on a self-hosted server: QUEUE_STORE=sqlite keeps
 * everything in a SQLite database (queue.db, beside QUEUE_DATA_FILE, or QUEUE_DB_FILE), QUEUE_STORE=file in JSON files.
 */
export function getBackend(): Backend | null {
  if (cached !== undefined) return cached;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) cached = redisBackend(url, token);
  else if (isClinicServer()) {
    const file = process.env.QUEUE_DATA_FILE ? path.resolve(/*turbopackIgnore: true*/ process.env.QUEUE_DATA_FILE) : path.join(process.cwd(), ".queue-data", "queue.json");
    const db = process.env.QUEUE_DB_FILE ? path.resolve(/*turbopackIgnore: true*/ process.env.QUEUE_DB_FILE) : path.join(path.dirname(file), "queue.db");
    const sqlite = process.env.QUEUE_STORE === "sqlite" ? sqliteBackend(db, file) : null;
    if (process.env.QUEUE_STORE === "sqlite" && !sqlite) console.warn("THSC Queue Board: this Node.js has no built-in SQLite (it needs 22.13 or newer), so the queue is kept in JSON files. Install the newest Node.js LTS to use the database.");
    cached = sqlite ?? fileBackend(file);
  } else cached = null;
  return cached;
}

const digest = (value: string) => createHash("sha256").update(value).digest();

export function staffPinConfigured() {
  return Boolean(process.env.QUEUE_STAFF_PIN);
}

/** Whether a request carries the old shared staff PIN (QUEUE_STAFF_PIN). Staff accounts: see isStaff in users.ts. */
export function staffPinOk(request: Request) {
  const pin = process.env.QUEUE_STAFF_PIN;
  const given = request.headers.get("x-queue-pin");
  return Boolean(pin && given && timingSafeEqual(digest(pin), digest(given)));
}
