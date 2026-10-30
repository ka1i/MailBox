import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getDatabase } from "@/lib/db";
import { AuthService } from "./service";
import { SESSION_COOKIE_NAME } from "./session";

export function getAuthService() {
  return new AuthService(getDatabase());
}

export async function getCurrentUser() {
  // Session expiry must use the request's clock, including during partial prefetching.
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  return token ? getAuthService().getSessionUser(token) : null;
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (user) return user;
  redirect(await getAuthService().isInitialized() ? "/login" : "/setup");
}
