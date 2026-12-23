import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { taskIdSchema } from "@/lib/task-push/domain";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { TasksDetailWorkspace } from "@/components/tasks-detail-workspace";

export const dynamic = "force-dynamic";

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ focus?: string | string[] }>;
}) {
  const focus = taskIdSchema.safeParse((await searchParams).focus);
  if (focus.success && !(await getCurrentUser())) {
    redirect(`/login?task=${encodeURIComponent(focus.data)}`);
  }
  return (
    <DesktopAppShell>
      <TasksDetailWorkspace />
    </DesktopAppShell>
  );
}
