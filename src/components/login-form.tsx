"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export function LoginForm({ redirectTo = "/" }: { redirectTo?: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const data = new FormData(event.currentTarget);
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: data.get("username"), password: data.get("password") }),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? "Connexion impossible.");
      setBusy(false);
      return;
    }
    await response.json();
    router.replace(redirectTo);
    router.refresh();
  }

  return (
    <form className="loginForm" method="post" action="/api/auth/login" onSubmit={submit}>
      <label>
        Identifiant
        <input name="username" autoComplete="username" minLength={3} maxLength={80} required />
      </label>
      <label>
        Mot de passe
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      {error && (
        <p className="formError" role="alert">
          {error}
        </p>
      )}
      <button className="primaryButton" type="submit" disabled={!ready || busy}>
        {busy ? "Connexion…" : "Se connecter"}
      </button>
    </form>
  );
}
