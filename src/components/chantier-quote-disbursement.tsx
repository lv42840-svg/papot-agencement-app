"use client";

import { Printer, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { productionActivityLabel } from "@/lib/production-activity";
import {
  calculateQuoteComponentCheck,
  type QuoteComponentCheck as DisbursementCheck,
} from "@/lib/quotes/component-check";
import type { NativeQuoteRecord } from "@/lib/quotes/store";

const quantityFormatter = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 6,
});
const hourFormatter = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 2,
});
const moneyFormatter = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
});

function money(cents: number | null): string {
  return cents === null ? "Non renseigné" : moneyFormatter.format(cents / 100);
}

function hours(value: number): string {
  return `${hourFormatter.format(value)} h`;
}

function DisbursementTotals({
  check,
  showHours,
}: {
  check: DisbursementCheck;
  showHours: boolean;
}) {
  const hasIncompleteCost =
    check.lines.length === 0 ||
    check.totalCostCents === null ||
    check.unallocated.length > 0;
  const quantities = [
    ["Total heures", check.plannedHours.total],
    ["BE", check.plannedHours.be],
    ["Atelier", check.plannedHours.atelier],
    ["Pose", check.plannedHours.pose],
  ] as const;
  return (
    <>
      {hasIncompleteCost ? (
        <p className="quoteDisbursementNote">
          Certains coûts ne sont pas renseignés ou des ajustements ne sont pas
          imputés.
        </p>
      ) : null}
      {showHours ? (
        <dl className="quoteDisbursementHours" aria-label="Heures chiffrées">
          {quantities.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{hours(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {check.retainedLineCount > 0 ||
      check.pendingLineCount > 0 ||
      check.rejectedLineCount > 0 ? (
        <p className="quoteDisbursementNote">
          Lignes d’options retenues incluses : {check.retainedLineCount}. En
          attente exclues : {check.pendingLineCount}. Refusées exclues :{" "}
          {check.rejectedLineCount}.
        </p>
      ) : null}
      {check.unallocated.length > 0 ? (
        <section
          className="quoteDisbursementWarning"
          aria-label="Ajustements non imputés"
        >
          <h3>Ajustements non imputés, hors total</h3>
          <ul>
            {check.unallocated.map((entry) => (
              <li key={entry.id}>
                {entry.label}
                {entry.optionLabel ? ` · ${entry.optionLabel}` : ""} :{" "}
                {money(entry.knownCostCents)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function isLabour(row: { activity: string | null; unit: string }) {
  return (
    (row.activity !== null &&
      ["BE", "ATELIER", "POSE"].includes(row.activity)) ||
    /^(?:h|heures?)$/i.test(row.unit.trim())
  );
}

function DisbursementRollup({ check }: { check: DisbursementCheck }) {
  const rows = check.rows.filter(
    (row) => row.plannedQuantity > 0 && !isLabour(row),
  );
  return (
    <section>
      <h3>Composants cumulés</h3>
      {rows.length === 0 ? (
        <p>Aucun composant renseigné dans les lignes incluses.</p>
      ) : (
        <div className="quoteDisbursementTableWrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Composant</th>
                <th scope="col">Activité</th>
                <th scope="col" className="quoteDisbursementNumber">
                  Quantité totale
                </th>
                <th scope="col">Unité</th>
                <th scope="col" className="quoteDisbursementNumber">
                  Coût unitaire HT
                </th>
                <th scope="col" className="quoteDisbursementNumber">
                  Coût total HT
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.name}</th>
                  <td>
                    {row.activity ? productionActivityLabel(row.activity) : "—"}
                  </td>
                  <td className="quoteDisbursementNumber">
                    {quantityFormatter.format(row.plannedQuantity)}
                  </td>
                  <td>{row.unit || "u"}</td>
                  <td className="quoteDisbursementNumber">
                    {isLabour(row)
                      ? "—"
                      : row.variableUnitCost
                        ? "Variable"
                        : money(row.plannedUnitCostCents)}
                  </td>
                  <td className="quoteDisbursementNumber">
                    {isLabour(row) ? "—" : money(row.plannedCostCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function purchasesCost(
  components: DisbursementCheck["lines"][number]["components"],
): number | null {
  const purchases = components.filter((component) => !isLabour(component));
  if (
    !purchases.length ||
    purchases.some((component) => component.totalCostCents === null)
  )
    return null;
  return purchases.reduce(
    (sum, component) => sum + (component.totalCostCents ?? 0),
    0,
  );
}

function DisbursementDetails({ check }: { check: DisbursementCheck }) {
  return (
    <section>
      <h3>Détail par ouvrage</h3>
      {check.lines.length === 0 ? (
        <p>Aucune ligne incluse dans le devis.</p>
      ) : (
        <div className="quoteDisbursementTableWrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Ouvrage / composant</th>
                <th scope="col" className="quoteDisbursementNumber">
                  Qté totale
                </th>
                <th scope="col">Unité</th>
                <th scope="col" className="quoteDisbursementNumber">
                  Coût unitaire HT
                </th>
                <th scope="col" className="quoteDisbursementNumber">
                  Coût total HT
                </th>
              </tr>
            </thead>
            {check.lines.map((line) => (
              <tbody key={line.id}>
                <tr className="quoteDisbursementOuvrage">
                  <th
                    colSpan={3}
                    scope="rowgroup"
                    className="quoteDisbursementDesignation"
                  >
                    <strong>
                      {line.number ? `${line.number} · ` : ""}
                      {line.description || "Ligne sans désignation"}
                    </strong>
                    <small>
                      {line.parentLabel ? line.parentLabel : ""}
                      {line.retainedOptionLabel
                        ? ` · Option retenue : ${line.retainedOptionLabel}`
                        : ""}
                    </small>
                  </th>
                  <td className="quoteDisbursementNumber quoteDisbursementQty">
                    <small>Quantité</small>
                    <strong>
                      {quantityFormatter.format(line.quantity)} {line.unit}
                    </strong>
                  </td>
                  <td className="quoteDisbursementNumber">
                    <small>Achats HT</small>
                    <strong>{money(purchasesCost(line.components))}</strong>
                    {line.adjustmentCostCents !== null &&
                    line.adjustmentCostCents !== 0 ? (
                      <small>Ajustements hors tableau</small>
                    ) : null}
                  </td>
                </tr>
                {line.components.map((component) => (
                  <tr key={component.id}>
                    <th scope="row" className="quoteDisbursementComponent">
                      {component.name}
                    </th>
                    <td className="quoteDisbursementNumber">
                      {quantityFormatter.format(component.quantity)}
                    </td>
                    <td>{component.unit}</td>
                    <td className="quoteDisbursementNumber">
                      {isLabour(component)
                        ? "—"
                        : money(component.unitCostCents)}
                    </td>
                    <td className="quoteDisbursementNumber">
                      {isLabour(component)
                        ? "—"
                        : money(component.totalCostCents)}
                    </td>
                  </tr>
                ))}
                {line.components.length === 0 ? (
                  <tr>
                    <td colSpan={5}>Aucun composant renseigné.</td>
                  </tr>
                ) : null}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </section>
  );
}

export function QuoteDisbursementView({
  check,
  mode,
}: {
  check: DisbursementCheck;
  mode: "TOTAL" | "LINES";
}) {
  return (
    <div className="quoteDisbursementContent">
      <DisbursementTotals check={check} showHours={mode === "TOTAL"} />
      {mode === "TOTAL" ? (
        <DisbursementRollup check={check} />
      ) : (
        <DisbursementDetails check={check} />
      )}
      <p className="quoteDisbursementNote">
        Achats et coûts horaires du chiffrage, hors prix de vente et marge. Les
        ajustements imputés sont inclus dans le coût des lignes ; les heures de
        pose ajoutées ne constituent pas une quantité de composant.
      </p>
    </div>
  );
}

export function ChantierQuoteDisbursement({
  quote,
  clientName,
}: {
  quote: NativeQuoteRecord;
  clientName: string | null;
}) {
  const titleId = useId();
  const [mode, setMode] = useState<"TOTAL" | "LINES" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const check = useMemo(() => {
    if (!mode) return null;
    try {
      return calculateQuoteComponentCheck(
        quote.model.items,
        quote.pricingConfig,
      );
    } catch {
      return null;
    }
  }, [mode, quote.model.items, quote.pricingConfig]);

  useEffect(() => {
    if (!mode) return;
    dismiss.current?.focus();
    const previousTrigger = trigger.current;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMode(null);
      if (event.key !== "Tab") return;
      const focusable = dialog.current?.querySelectorAll<HTMLButtonElement>(
        "button:not(:disabled)",
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousTrigger?.focus();
    };
  }, [mode]);

  const quoteRef = quote.finalPdf?.quoteNumber
    ? `Devis ${quote.finalPdf.quoteNumber} · ${quote.variantName} V${quote.version}`
    : `Devis · ${quote.variantName} V${quote.version}`;

  return (
    <>
      <button
        type="button"
        className="secondaryButton"
        onClick={(event) => {
          trigger.current = event.currentTarget;
          setMode("LINES");
        }}
      >
        Déboursé détaillé
      </button>
      <button
        type="button"
        className="secondaryButton"
        onClick={(event) => {
          trigger.current = event.currentTarget;
          setMode("TOTAL");
        }}
      >
        Déboursé cumulé
      </button>

      {mode
        ? createPortal(
            <div
              className={
                check
                  ? "quoteDisbursementPortal quoteDisbursementPrintable"
                  : "quoteDisbursementPortal"
              }
              role="presentation"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setMode(null);
              }}
            >
              <section
                ref={dialog}
                className="quoteDisbursementDialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
              >
                <header className="quoteDisbursementHead">
                  <div>
                    <p className="quoteDisbursementInternal">
                      Document interne · Ne pas transmettre au client
                    </p>
                    <h2 id={titleId}>
                      Déboursé {mode === "TOTAL" ? "cumulé" : "par ligne"}
                    </h2>
                    <p>
                      {quoteRef}
                      {clientName ? ` · ${clientName}` : ""}
                      {quote.model.subject ? ` · ${quote.model.subject}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    ref={dismiss}
                    className="secondaryButton quoteDisbursementControls"
                    onClick={() => setMode(null)}
                    aria-label="Fermer le déboursé"
                  >
                    <X size={18} />
                  </button>
                </header>
                <div
                  className="quoteDisbursementControls"
                  role="group"
                  aria-label="Impression"
                >
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={!check}
                    onClick={() => window.print()}
                  >
                    <Printer size={16} /> Imprimer{" "}
                    {mode === "TOTAL" ? "la synthèse" : "le détail"}
                  </button>
                </div>
                {check ? (
                  <QuoteDisbursementView check={check} mode={mode} />
                ) : (
                  <p className="quoteDisbursementContent" role="alert">
                    Déboursé indisponible : vérifiez le chiffrage et ses
                    ajustements.
                  </p>
                )}
              </section>
              <style jsx global>{`
                .quoteDisbursementPortal {
                  position: fixed;
                  inset: 0;
                  z-index: 1000;
                  display: grid;
                  place-items: center;
                  padding: 20px;
                  background: rgba(15, 23, 42, 0.42);
                }
                .quoteDisbursementDialog {
                  width: min(1100px, 96vw);
                  max-height: 92vh;
                  overflow: auto;
                  background: white;
                  border: 1px solid #ddd6fe;
                  border-radius: 16px;
                  box-shadow: 0 28px 70px rgba(15, 23, 42, 0.22);
                  color: #1e293b;
                  font-size: 14px;
                }
                .quoteDisbursementHead {
                  display: flex;
                  justify-content: space-between;
                  align-items: flex-start;
                  gap: 12px;
                  padding: 20px 20px 12px;
                }
                .quoteDisbursementHead h2,
                .quoteDisbursementHead p {
                  margin: 0 0 5px;
                }
                .quoteDisbursementInternal {
                  font-size: 11px;
                  letter-spacing: 0.04em;
                  text-transform: uppercase;
                  font-weight: 700;
                  color: #6b21a8;
                }
                .quoteDisbursementControls[role="group"] {
                  display: flex;
                  align-items: center;
                  gap: 8px;
                  flex-wrap: wrap;
                  padding: 0 20px 16px;
                }
                .quoteDisbursementContent {
                  padding: 0 20px 14px;
                }
                .quoteDisbursementContent h3 {
                  margin: 16px 0 8px;
                  font-size: 16px;
                }
                .quoteDisbursementTotal {
                  display: grid;
                  grid-template-columns: 1fr auto;
                  gap: 4px;
                  padding: 10px 12px;
                  background: #f5f3ff;
                  border: 1px solid #ddd6fe;
                }
                .quoteDisbursementTotal span {
                  grid-column: span 2;
                  color: #475569;
                  font-size: 12px;
                }
                .quoteDisbursementHours {
                  display: grid;
                  grid-template-columns: repeat(4, 1fr);
                  gap: 8px;
                  margin: 8px 0;
                }
                .quoteDisbursementHours div {
                  padding: 7px 10px;
                  background: #f8fafc;
                  border: 1px solid #e2e8f0;
                }
                .quoteDisbursementHours dt {
                  font-size: 12px;
                  color: #475569;
                }
                .quoteDisbursementHours dd {
                  margin: 2px 0 0;
                  font-weight: 700;
                }
                .quoteDisbursementNote {
                  font-size: 12px;
                  color: #475569;
                }
                .quoteDisbursementWarning {
                  padding: 4px 10px;
                  background: #fffbeb;
                  border: 1px solid #fde68a;
                }
                .quoteDisbursementWarning h3 {
                  margin: 6px 0;
                }
                .quoteDisbursementWarning ul {
                  margin: 6px 0;
                }
                .quoteDisbursementTableWrap {
                  overflow: auto;
                }
                .quoteDisbursementContent table {
                  width: 100%;
                  border-collapse: collapse;
                  font-size: 13px;
                }
                .quoteDisbursementContent th,
                .quoteDisbursementContent td {
                  padding: 6px 8px;
                  border-bottom: 1px solid #e2e8f0;
                  text-align: left;
                }
                .quoteDisbursementContent thead th {
                  background: #f8fafc;
                  color: #334155;
                }
                .quoteDisbursementContent .quoteDisbursementNumber {
                  text-align: right;
                  font-variant-numeric: tabular-nums;
                  white-space: nowrap;
                }
                .quoteDisbursementDesignation strong {
                  white-space: pre-wrap;
                  overflow-wrap: anywhere;
                }
                .quoteDisbursementContent small {
                  display: block;
                  color: #475569;
                  font-size: 11px;
                  font-weight: normal;
                }
                .quoteDisbursementContent .quoteDisbursementOuvrage {
                  background: #e9e2f7;
                  break-after: avoid;
                }
                .quoteDisbursementContent .quoteDisbursementQty {
                  background: #e0d5f5;
                  border-left: 1px solid #d6c6ee;
                  border-right: 1px solid #d6c6ee;
                }
                .quoteDisbursementContent .quoteDisbursementQty strong {
                  font-size: 15px;
                }
                .quoteDisbursementContent .quoteDisbursementComponent {
                  font-weight: 500;
                  padding-left: 18px;
                }
                @media print {
                  @page {
                    size: A4;
                    margin: 14mm;
                  }
                  html:has(body > .quoteDisbursementPrintable),
                  body:has(> .quoteDisbursementPrintable) {
                    height: auto !important;
                    min-height: 0 !important;
                    overflow: visible !important;
                    margin: 0 !important;
                    background: white !important;
                  }
                  body:has(> .quoteDisbursementPrintable)
                    > :not(.quoteDisbursementPrintable) {
                    display: none !important;
                  }
                  .quoteDisbursementPrintable {
                    display: block !important;
                    position: static !important;
                    padding: 0 !important;
                    background: white !important;
                  }
                  .quoteDisbursementPrintable .quoteDisbursementDialog {
                    width: 100% !important;
                    max-height: none !important;
                    overflow: visible !important;
                    border: 0 !important;
                    border-radius: 0 !important;
                    box-shadow: none !important;
                  }
                  .quoteDisbursementPrintable .quoteDisbursementControls {
                    display: none !important;
                  }
                  .quoteDisbursementPrintable .quoteDisbursementHead,
                  .quoteDisbursementPrintable .quoteDisbursementContent {
                    padding: 0 !important;
                  }
                  .quoteDisbursementPrintable .quoteDisbursementTableWrap {
                    overflow: visible !important;
                  }
                  .quoteDisbursementPrintable .quoteDisbursementTotal,
                  .quoteDisbursementPrintable .quoteDisbursementHours {
                    break-inside: avoid;
                  }
                  .quoteDisbursementPrintable h2,
                  .quoteDisbursementPrintable h3 {
                    break-after: avoid;
                  }
                  .quoteDisbursementPrintable tr {
                    break-inside: avoid;
                  }
                  .quoteDisbursementPrintable thead {
                    display: table-header-group;
                  }
                }
              `}</style>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
