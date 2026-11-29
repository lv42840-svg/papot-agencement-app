"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

export function DirectChantierForm({ clients }: { clients: { id: string; label: string }[] }) {
  const router = useRouter();
  const [clientId, setClientId] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ key: string; requestId: string } | null>(null);
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !clientId || !name.trim()) return;
    sending.current = true;
    setBusy(true);
    setError("");
    const key = JSON.stringify([clientId, name.trim()]);
    if (attempt.current?.key !== key) attempt.current = { key, requestId: crypto.randomUUID() };
    try {
      const response = await fetch("/api/desktop/chantiers/direct", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, name: name.trim(), requestId: attempt.current.requestId }),
      });
      const result = await response.json();
      if (!response.ok || !result.chantierId) {
        setError(
          result.error === "CHANTIER_CLIENT_NOT_FOUND"
            ? "Ce client n’est plus disponible. Actualise la page pour en choisir un autre."
            : "Le chantier n’a pas pu être créé. Réessaie.",
        );
      } else {
        router.replace(`/chantiers/${encodeURIComponent(result.chantierId)}`);
        return;
      }
    } catch {
      setError("La connexion a été interrompue. Tu peux réessayer sans créer de doublon.");
    }
    sending.current = false;
    setBusy(false);
  }

  return (
    <div className="chantiersWorkspace">
      <section className="chantierCard">
        <p>
          <Link href="/chantiers">Retour aux chantiers</Link>
        </p>
        <h1>Créer un chantier</h1>
        <p>Circuit court : sans affaire ni devis. Tu pourras planifier la pose plus tard.</p>
        {clients.length ? (
          <form onSubmit={submit}>
            <fieldset disabled={busy} style={{ display: "grid", gap: 12, border: 0, padding: 0 }}>
              <div>
                <label htmlFor="direct-chantier-client">Client</label>
                <select
                  id="direct-chantier-client"
                  required
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                >
                  <option value="">Choisir un client</option>
                  {clients.map((client) => (
                    <option key={client.id} value={client.id}>
                      {client.label}
                    </option>
                  ))}
                </select>
              </div>
              <label>
                Nom du chantier
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={240}
                />
              </label>
              <div>
                <button
                  type="submit"
                  className="primaryButton"
                  disabled={!clientId || !name.trim()}
                >
                  {busy ? "Création…" : "Créer le chantier"}
                </button>
              </div>
            </fieldset>
          </form>
        ) : (
          <p>
            Aucun client actif. <Link href="/clients">Ouvrir les clients</Link>
          </p>
        )}
        {error ? (
          <p className="chantiersError" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    </div>
  );
}
