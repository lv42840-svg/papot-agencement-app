import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { LoginForm } from "@/components/login-form";
import { getCurrentUser } from "@/lib/auth/session";
import { taskFocusHref, taskIdSchema } from "@/lib/task-push/domain";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ task?: string | string[] }>;
}) {
  const task = taskIdSchema.safeParse((await searchParams).task);
  const redirectTo = task.success ? taskFocusHref(task.data) : "/";
  const user = await getCurrentUser();
  if (user) redirect(redirectTo);

  return (
    <main className="loginPage">
      <section className="loginCard">
        <Brand />
        <div>
          <h1>Connexion</h1>
          <p className="muted">Accédez à l’espace PAPOT AGENCEMENT.</p>
        </div>
        <LoginForm redirectTo={redirectTo} />
      </section>
    </main>
  );
}
