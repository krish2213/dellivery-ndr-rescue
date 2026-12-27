import { getDb } from "@/lib/db/postgres";
import { signIn, signOut } from "@/lib/ops-auth";
import { tooMany, visitorWait } from "@/lib/visitor-limit";

export async function POST(request: Request) {
  const wait = await visitorWait(getDb(), request, "ops-login", 10, 10);
  if (wait) return tooMany(wait);
  const body = await request.json().catch(() => null);
  if (typeof body?.password !== "string" || !(await signIn(body.password))) return Response.json({ error: "Wrong password" }, { status: 401 });
  return Response.json({ ok: true });
}

export async function DELETE() {
  await signOut();
  return Response.json({ ok: true });
}
