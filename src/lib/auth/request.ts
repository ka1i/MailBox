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

export async function getSessionToken() {
  // Session expiry must use the request's clock, including during partial prefetching.
  await connection();
  return (await cookies()).get(SESSION_COOKIE_NAME)?.value;
}

export async function getCurrentUser() {
  const token = await getSessionToken();
  return token ? getAuthService().getSessionUser(token) : null;
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (user) return user;
  return redirectToSignIn();
}

export async function redirectToSignIn(): Promise<never> {
  redirect(await getAuthService().isInitialized() ? "/login" : "/setup");
}
