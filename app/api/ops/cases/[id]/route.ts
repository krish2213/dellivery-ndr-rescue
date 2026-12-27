import { handBack, OpsError, readCase, sendAsHuman, takeOver } from "@/lib/console";
import { getDb } from "@/lib/db/postgres";
import { isSignedIn } from "@/lib/ops-auth";

const error = (status: number, message: string) => Response.json({ error: message }, { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  if (!(await isSignedIn())) return error(401, "Please sign in");
  const { id } = await params;
  const found = UUID.test(id) ? await readCase(getDb(), id) : null;
  return found ? Response.json(found) : error(404, "Case not found");
}

export async function POST(request: Request, { params }: Context) {
  if (!(await isSignedIn())) return error(401, "Please sign in");
  const { id } = await params;
  if (!UUID.test(id)) return error(404, "Case not found");
  const body = await request.json().catch(() => null);
  const db = getDb();
  try {
    if (body?.action === "take_over") await takeOver(db, id);
    else if (body?.action === "hand_back") await handBack(db, id);
    else if (body?.action === "send" && typeof body.text === "string" && body.text.trim()) await sendAsHuman(db, id, body.text.trim().slice(0, 1000));
    else return error(400, "Unknown action");
  } catch (cause) {
    if (cause instanceof OpsError) return error(409, cause.message);
    throw cause;
  }
  return Response.json(await readCase(db, id));
}
