"use client";

import { billingWorkUnitPrice, type BillingWorkElement } from "@/lib/billing/domain";

export const invoiceVatRates = [0, 2.1, 5.5, 10, 20];
export const billingEuros = (cents: number) =>
  (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });

export function BillingWorkElements({
  elements,
  onChange,
  disabled,
}: {
  elements: BillingWorkElement[];
  onChange: (elements: BillingWorkElement[]) => void;
  disabled?: boolean;
}) {
  function update(id: string, patch: Partial<BillingWorkElement>) {
    onChange(elements.map((element) => (element.id === id ? { ...element, ...patch } : element)));
  }

  return (
    <details open={elements.length > 0}>
      <summary>Éléments de l’ouvrage · internes</summary>
      <p className="invoiceHint">Seul l’ouvrage figure sur la facture client.</p>
      {elements.map((element, index) => (
        <div key={element.id} className="invoiceGrid">
          <label>
            Élément {index + 1}
            <input
              value={element.description}
              maxLength={500}
              disabled={disabled}
              onChange={(event) => update(element.id, { description: event.target.value })}
            />
          </label>
          <label>
            Quantité de l’élément
            <input
              type="number"
              min="0"
              step="any"
              value={element.quantity}
              disabled={disabled}
              onChange={(event) => update(element.id, { quantity: Number(event.target.value) })}
            />
          </label>
          <label>
            Prix unitaire HT de l’élément
            <input
              type="number"
              min="0"
              step="0.01"
              value={element.unitPriceCents / 100}
              disabled={disabled}
              onChange={(event) =>
                update(element.id, { unitPriceCents: Math.round(Number(event.target.value) * 100) })
              }
            />
          </label>
          <button
            type="button"
            className="secondaryButton"
            disabled={disabled}
            onClick={() => onChange(elements.filter((item) => item.id !== element.id))}
          >
            Retirer l’élément
          </button>
        </div>
      ))}
      <button
        type="button"
        className="secondaryButton"
        disabled={disabled || elements.length >= 50}
        onClick={() =>
          onChange([
            ...elements,
            { id: crypto.randomUUID(), description: "", quantity: 1, unitPriceCents: 0 },
          ])
        }
      >
        Ajouter un élément
      </button>
      {elements.length > 0 && (
        <strong>
          {" "}
          Prix unitaire de l’ouvrage : {billingEuros(billingWorkUnitPrice(elements))} HT
        </strong>
      )}
    </details>
  );
}
