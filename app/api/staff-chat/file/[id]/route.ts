import { getBackend } from "@/lib/queue/server-store";
import { chatFile, isChatFileId } from "@/lib/queue/staff-chat";
import { isStaff } from "@/lib/queue/users";

export const dynamic = "force-dynamic";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, x-queue-pin", "Access-Control-Max-Age": "86400" };
type Context = { params: Promise<{ id: string }> };

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

/** A file attached to a staff message (request form, result …): staff only, never cached. */
export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  const backend = getBackend();
  if (!backend || !isChatFileId(id)) return new Response("Not found", { status: 404, headers: CORS });
  if (!(await isStaff(request))) return new Response("Staff PIN required.", { status: 401, headers: CORS });
  const [file, media] = await Promise.all([chatFile(id), backend.loadMedia(id)]);
  if (!file || !media) return new Response("Not found", { status: 404, headers: CORS });
  const name = encodeURIComponent(file.name);
  return new Response(Buffer.from(media.data, "base64"), { headers: { ...CORS, "Content-Type": file.type, "Content-Disposition": `inline; filename*=UTF-8''${name}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
