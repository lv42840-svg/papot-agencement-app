"use client";

import { useRef, useState } from "react";
import {
  BillingWorkElements,
  billingEuros,
  invoiceVatRates,
} from "@/components/billing-work-elements";
import {
  billingDocumentLineSchema,
  billingWorkUnitPrice,
  type BillingDocumentLine,
} from "@/lib/billing/domain";
import { calculateInvoiceDocumentTotals } from "@/lib/billing/document-lines";

export function DirectInvoiceComposer({
  canWrite,
  busy,
  onSave,
}: {
  canWrite: boolean;
  busy: boolean;
  onSave: (requestId: string, lines: BillingDocumentLine[]) => Promise<void>;
}) {
  const [lines, setLines] = useState<BillingDocumentLine[]>([]);
  const [error, setError] = useState("");
  const requestId = useRef<string | null>(null);
  const disabled = !canWrite || busy;
  function change(id: string, patch: Partial<BillingDocumentLine>) {
    setLines((old) => old.map((line) => (line.id === id ? { ...line, ...patch } : line)));
    setError("");
  }

  async function save() {
    if (disabled) return;
    if (!lines.length || lines.some((line) => !billingDocumentLineSchema.safeParse(line).success)) {
      setError("Renseigne la désignation, la quantité, le prix et les éléments de chaque ouvrage.");
      return;
    }
    try {
      calculateInvoiceDocumentTotals(lines);
    } catch {
      setError("Le montant de la facture doit être positif.");
      return;
    }
    requestId.current ??= crypto.randomUUID();
    await onSave(requestId.current, lines);
  }

  return (
    <section className="invoiceCard" aria-label="Éditeur de facture sans devis">
      <h3>Facture sans devis</h3>
      <p className="invoiceHint">
        Ajoute les ouvrages à facturer. Aucun marché ni numéro de facture n’est créé ici.
      </p>
      {lines.map((line, index) => (
        <fieldset key={line.id} disabled={disabled}>
          <legend>Ouvrage {index + 1}</legend>
          <div className="invoiceGrid">
            <label>
              Désignation
              <input
                value={line.description}
                maxLength={4000}
                onChange={(event) => change(line.id, { description: event.target.value })}
              />
            </label>
            <label>
              Quantité
              <input
                type="number"
                min="0"
                step="any"
                value={line.quantity}
                onChange={(event) => change(line.id, { quantity: Number(event.target.value) })}
              />
            </label>
            <label>
              Unité
              <input
                value={line.unit}
                maxLength={40}
                onChange={(event) => change(line.id, { unit: event.target.value })}
              />
            </label>
            <label>
              Prix unitaire HT
              <input
                type="number"
                min="0"
                step="0.01"
                value={line.unitPriceCents / 100}
                readOnly={Boolean(line.workElements?.length)}
                onChange={(event) =>
                  change(line.id, { unitPriceCents: Math.round(Number(event.target.value) * 100) })
                }
              />
            </label>
            <label>
              TVA
              <select
                value={line.vatRatePercent}
                onChange={(event) =>
                  change(line.id, { vatRatePercent: Number(event.target.value) })
                }
              >
                {invoiceVatRates.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate} %
                  </option>
                ))}
              </select>
            </label>
          </div>
          <BillingWorkElements
            elements={line.workElements ?? []}
            disabled={disabled}
            onChange={(elements) =>
              change(line.id, {
                workElements: elements.length ? elements : undefined,
                unitPriceCents: billingWorkUnitPrice(elements),
              })
            }
          />
          <button
            type="button"
            className="secondaryButton"
            onClick={() => setLines((old) => old.filter((item) => item.id !== line.id))}
          >
            Retirer l’ouvrage
          </button>
        </fieldset>
      ))}
      {error && <p role="alert">{error}</p>}
      <p>
        Total HT :{" "}
        <strong>
          {billingEuros(
            lines.reduce(
              (total, line) => total + Math.round(line.quantity * line.unitPriceCents),
              0,
            ),
          )}
        </strong>
      </p>
      <div className="invoiceHeadingActions">
        <button
          type="button"
          className="secondaryButton"
          disabled={disabled || lines.length >= 200}
          onClick={() =>
            setLines((old) => [
              ...old,
              {
                id: crypto.randomUUID(),
                origin: "FREE",
                sourceLineId: null,
                description: "",
                quantity: 1,
                unit: "u",
                unitPriceCents: 0,
                vatRatePercent: 20,
              },
            ])
          }
        >
          Ajouter un ouvrage
        </button>
        <button
          type="button"
          className="primaryButton"
          disabled={disabled || !lines.length}
          onClick={() => void save()}
        >
          Enregistrer le brouillon
        </button>
      </div>
    </section>
  );
}
