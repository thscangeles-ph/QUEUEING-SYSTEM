import { getBackend } from "@/lib/queue/server-store";
import { chatMessages, deleteChat, readChat, sendChat } from "@/lib/queue/staff-chat";
import { staffOf } from "@/lib/queue/users";

export const dynamic = "force-dynamic";

// 📨 Staff messages between the front desk and the stations (System: lib/queue/staff-chat.ts). Staff only.
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, x-queue-pin", "Access-Control-Max-Age": "86400" };
const json = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

/** The messages (last 30 days). With ?v= the version the screen has, an unchanged list is not sent again. */
export async function GET(request: Request) {
  if (!getBackend()) return json({ available: false, messages: [] });
  if (!(await staffOf(request)).staff) return json({ ok: false, error: "Staff PIN required." }, 401);
  const { version, messages } = await chatMessages();
  if (new URL(request.url).searchParams.get("v") === String(version)) return json({ ok: true, available: true, version, same: true });
  return json({ ok: true, available: true, version, messages });
}

export async function POST(request: Request) {
  if (!getBackend()) return json({ ok: false, error: "Staff messages need the clinic's queue server." }, 404);
  const { staff, user } = await staffOf(request);
  if (!staff) return json({ ok: false, error: "Staff PIN required." }, 401);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "The message could not be read. Try a smaller file." }, 400);
  }
  if (body.type === "send") {
    const result = await sendChat(body, { name: user?.name ?? String(body.senderName ?? "Staff"), username: user?.username ?? "" });
    return "error" in result ? json({ ok: false, error: result.error }, 422) : json({ ok: true, message: result.message });
  }
  if (body.type === "read") {
    await readChat(body.place, body.ids);
    return json({ ok: true });
  }
  if (body.type === "delete") {
    const result = await deleteChat(body.id, { username: user?.username ?? "", admin: user?.role === "admin" || !user });
    return "error" in result ? json({ ok: false, error: result.error }, 422) : json({ ok: true });
  }
  return json({ ok: false, error: "Unknown request." }, 400);
}
