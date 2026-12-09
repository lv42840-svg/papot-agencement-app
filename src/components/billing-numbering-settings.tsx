"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  DEFAULT_NATIVE_INVOICE_FORMAT,
  FAC_NATIVE_INVOICE_FORMAT,
  formatNativeInvoiceNumber,
  nativeInvoiceNumberingSchema,
  type nativeInvoiceNumberingSnapshot,
} from "@/lib/billing/native-invoice-numbering";

const endpoint = "/api/admin/invoice-numbering";
type Snapshot = ReturnType<typeof nativeInvoiceNumberingSnapshot>;

const errors: Record<string, string> = {
  BILLING_NATIVE_NUMBERING_INVALID: "Vérifie le format et le compteur.",
  BILLING_NATIVE_NUMBERING_LOCKED:
    "Une facture réelle a déjà été émise : le réglage est verrouillé.",
  BILLING_NATIVE_NUMBERING_CHANGED: "Ce réglage a changé entre-temps. Recharge la page.",
  BILLING_NATIVE_NUMBERING_PREVIEW_CHANGED:
    "La date a changé. Recharge la page pour revoir le numéro.",
  BILLING_NATIVE_NUMBER_ALREADY_USED: "Ce numéro est déjà utilisé.",
  BILLING_NATIVE_COUNTER_NOT_AHEAD: "Ce compteur ne suit pas les numéros déjà connus.",
  BILLING_NATIVE_DATE_BACKWARDS:
    "La dernière facture d’origine ne peut pas être postérieure à la première émission Papot.",
};

export function BillingNumberingSettings() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [format, setFormat] = useState(FAC_NATIVE_INVOICE_FORMAT);
  const [counter, setCounter] = useState("");
  const [lastDate, setLastDate] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const value = (await response.json()) as Snapshot;
        setSnapshot(value);
        if (value.numbering) {
          setFormat(value.numbering.format);
          setCounter(String(value.numbering.firstCounter));
          setLastDate(value.numbering.lastExternalIssuedOn ?? "");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage("Impossible de charger la numérotation.");
      });
    return () => controller.abort();
  }, []);

  const validated = nativeInvoiceNumberingSchema.safeParse({
    format,
    firstCounter: /^\d+$/.test(counter) ? Number(counter) : NaN,
    ...(lastDate ? { lastExternalIssuedOn: lastDate } : {}),
  });
  const preview =
    snapshot && validated.success
      ? formatNativeInvoiceNumber(
          validated.data.format,
          snapshot.issuedOn,
          validated.data.firstCounter,
        )
      : null;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || snapshot.locked || !validated.success || !preview || !confirmed || pending)
      return;
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          numbering: validated.data,
          expectedNumbering: snapshot.numbering,
          expectedFirstNumber: preview,
          confirmed,
        }),
      });
      const result = (await response.json()) as Snapshot & { error?: string };
      if (!response.ok) {
        setMessage(errors[result.error ?? ""] ?? "Enregistrement impossible.");
        return;
      }
      setSnapshot(result);
      setConfirmed(false);
      setMessage("Numérotation enregistrée. Aucune facture émise.");
    } catch {
      setMessage("Enregistrement impossible. Recharge la page pour vérifier le réglage.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="billing-numbering" style={{ maxWidth: 850, marginBottom: 28 }}>
      <h2 id="billing-numbering">Numérotation des factures</h2>
      <p>
        Les essais n’utilisent pas cette numérotation. L’enregistrement n’active pas l’émission
        réelle.
      </p>
      {snapshot ? (
        <p>
          Prochain numéro réel au {snapshot.issuedOn.split("-").reverse().join("/")} :{" "}
          <strong>{snapshot.nextNumber}</strong>
        </p>
      ) : null}
      {snapshot?.locked ? (
        <p>
          Le format {snapshot.numbering?.format ?? DEFAULT_NATIVE_INVOICE_FORMAT} est verrouillé
          depuis la première facture réelle.
        </p>
      ) : snapshot ? (
        <form onSubmit={save} style={{ display: "grid", gap: 12 }}>
          <label>
            Format
            <input
              maxLength={48}
              value={format}
              onChange={(event) => {
                setFormat(event.target.value);
                setConfirmed(false);
              }}
              disabled={pending}
            />
          </label>
          <p>
            Exemple de reprise : <code>{FAC_NATIVE_INVOICE_FORMAT}</code>. {"{AAAA}"} pour l’année,
            {" {MM}"} pour le mois, {"{N}"} pour le compteur, ou {"{N:6}"} pour six chiffres
            minimum. Le compteur ne repart pas à zéro quand le mois change.
          </p>
          <label>
            Compteur de la première facture Papot
            <input
              inputMode="numeric"
              pattern="[0-9]+"
              maxLength={16}
              required
              value={counter}
              onChange={(event) => {
                setCounter(event.target.value);
                setConfirmed(false);
              }}
              disabled={pending}
            />
          </label>
          <label>
            Date de la dernière facture de l’ancien logiciel (facultatif)
            <input
              type="date"
              value={lastDate}
              max={snapshot.issuedOn}
              disabled={pending}
              onChange={(event) => {
                setLastDate(event.target.value);
                setConfirmed(false);
              }}
            />
          </label>
          <p aria-live="polite">
            Aperçu à la date du jour :{" "}
            <strong>{preview ?? "Renseigne un format et un compteur valides."}</strong>
          </p>
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              disabled={pending || !preview}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            {
              " Je confirme le compteur. À partir du basculement, je n’utiliserai plus cette série dans l’ancien logiciel."
            }
          </label>
          <div>
            <button
              type="submit"
              className="primaryButton"
              disabled={pending || !preview || !confirmed}
            >
              Enregistrer la numérotation
            </button>
          </div>
        </form>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}
