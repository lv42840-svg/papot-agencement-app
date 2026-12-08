"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MAX_HOURLY_RATE_CENTS, parsePositiveHundredths } from "@/lib/intercompany/hourly";

const endpoint = "/api/desktop/intercompany";
const rateLabel = (value: number | null) =>
  value === null ? "" : (value / 100).toFixed(2).replace(".", ",");

export function IntercompanyRateSettings() {
  const [rate, setRate] = useState("");
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!data.canWrite) throw new Error();
        setRate(rateLabel(data.hourlyRateCents ?? null));
        setReady(true);
      } catch {
        if (!controller.signal.aborted)
          setFeedback({ ok: false, text: "Taux horaire indisponible." });
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || saving) return;
    const hourlyRateCents = parsePositiveHundredths(rate, MAX_HOURLY_RATE_CENTS);
    if (!hourlyRateCents) {
      setFeedback({
        ok: false,
        text: "Saisissez un taux positif, avec deux décimales au maximum.",
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SET_HOURLY_RATE", hourlyRateCents }),
        cache: "no-store",
      });
      if (!response.ok) throw new Error();
      const saved = await response.json();
      setRate(rateLabel(saved.hourlyRateCents));
      setFeedback({ ok: true, text: "Taux enregistré. Les lignes déjà saisies ne changent pas." });
    } catch {
      setFeedback({ ok: false, text: "Impossible d’enregistrer le taux horaire." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h1>Entre sociétés</h1>
      <p>
        Le taux est commun aux deux sociétés. Une modification s’applique uniquement aux nouvelles
        lignes d’heures.
      </p>
      <form
        onSubmit={save}
        style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: 12 }}
      >
        <label style={{ display: "grid", gap: 4 }}>
          Taux horaire (€/h)
          <input
            required
            inputMode="decimal"
            maxLength={12}
            value={rate}
            disabled={!ready || saving}
            onChange={(event) => setRate(event.target.value)}
          />
        </label>
        <button type="submit" className="primaryButton" disabled={!ready || saving}>
          Enregistrer le taux
        </button>
      </form>
      {feedback && <p role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}
    </section>
  );
}
