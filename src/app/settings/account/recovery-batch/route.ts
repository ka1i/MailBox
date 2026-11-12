import { getCurrentUser } from "@/lib/auth/request";
import { getDatabase } from "@/lib/db";

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401, headers });
  const batch = await getDatabase().recoveryCode.findFirst({
    where: { userId: user.id },
    select: { batchId: true },
  });
  return Response.json({ id: batch?.batchId ?? null }, { headers });
}
