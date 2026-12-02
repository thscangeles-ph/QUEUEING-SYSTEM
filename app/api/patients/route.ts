import { getBackend } from "@/lib/queue/server-store";
import { isStaff } from "@/lib/queue/users";

export const dynamic = "force-dynamic";

// Patients seen before, for the registration form: typing a name (or a cellphone number) shows them with their latest
// cellphone, birthday, physician and HMO. From the clinic server's history database (QUEUE_STORE=sqlite). Staff PIN needed.
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, x-queue-pin", "Access-Control-Max-Age": "86400" };
const json = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

/** ?q=…: up to 8 patients whose name (or cellphone) matches, latest details first. */
export async function GET(request: Request) {
  const backend = getBackend();
  if (!backend?.patients) return json({ available: false, patients: [] });
  if (!(await isStaff(request))) return json({ error: "Staff PIN required." }, 401);
  const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 60);
  return json({ available: true, patients: await backend.patients(q, 8) });
}
