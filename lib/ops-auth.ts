import { cookies } from "next/headers";
import { keyedHash } from "./crypto.ts";
import { sameSecret } from "./secrets.ts";

const COOKIE = "ops_session";
const HOURS = 12;
// Changing the password ends every session.
const sign = (expires: string) => keyedHash("ops-session", `${expires}:${process.env.OPS_PASSWORD}`);

export async function signIn(password: string): Promise<boolean> {
  if (!sameSecret(password, process.env.OPS_PASSWORD)) return false;
  const expires = String(Date.now() + HOURS * 3_600_000);
  (await cookies()).set(COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/api/ops", maxAge: HOURS * 3600,
  });
  return true;
}

export async function signOut() {
  (await cookies()).set(COOKIE, "", { httpOnly: true, sameSite: "strict", path: "/api/ops", maxAge: 0 });
}

export async function isSignedIn(): Promise<boolean> {
  if (!process.env.OPS_PASSWORD) return false;
  const [expires = "", signature = ""] = ((await cookies()).get(COOKIE)?.value ?? "").split(".");
  return Number(expires) > Date.now() && sameSecret(signature, sign(expires));
}
