import { NextResponse } from "next/server";
import { destroySession, getCurrentUser } from "@/lib/auth/session";

import { removeTaskPushDevice, taskPushDeviceCookie } from "@/lib/task-push/server";
import { cookies } from "next/headers";

export async function POST(request: Request) {
  if ((await cookies()).has(taskPushDeviceCookie)) {
    const user = await getCurrentUser();
    if (user)
      await removeTaskPushDevice(user.id).catch(() => {
        console.warn("[PAPOT][Task push] Device cleanup failed");
      });
  }
  await destroySession();
  return NextResponse.redirect(new URL("/login", request.url), 303);
}
