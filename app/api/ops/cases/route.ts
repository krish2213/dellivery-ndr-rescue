import type { NextRequest } from "next/server";
import { listCases } from "@/lib/console";
import { getDb } from "@/lib/db/postgres";
import { isSignedIn } from "@/lib/ops-auth";

export async function GET(request: NextRequest) {
  if (!(await isSignedIn())) return Response.json({ error: "Please sign in" }, { status: 401 });
  const q = request.nextUrl.searchParams;
  const get = (name: string) => q.get(name)?.slice(0, 60) ?? "";
  const limit = Math.min(Math.max(Number(q.get("limit")) || 50, 1), 500);
  return Response.json(await listCases(getDb(), { status: get("status"), reason: get("reason"), language: get("language"), brand: get("brand"), attention: q.get("attention") === "1", limit }));
}
