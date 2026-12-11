"use client";

import { useEffect, useState } from "react";
import {
  defaultPdfTypography,
  pdfTypographyFontNames,
  pdfTypographySchema,
  type PdfTypography,
} from "@/lib/documents/pdf-typography";

export function PdfTypographyWorkspace() {
  const [values, setValues] = useState<PdfTypography>(defaultPdfTypography);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch("/api/admin/pdf-typography", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        setValues(pdfTypographySchema.parse((await response.json()).typography));
        setReady(true);
      } catch {
        if (!controller.signal.aborted) setMessage("Impossible de charger les réglages PDF.");
      }
    }
    void read();
    return () => controller.abort();
  }, []);

  async function save() {
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/pdf-typography", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!response.ok) throw new Error();
      setValues(pdfTypographySchema.parse((await response.json()).typography));
      setMessage("Réglages enregistrés.");
    } catch {
      setMessage("Impossible d’enregistrer les réglages PDF.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h1>PDF</h1>
      <p>
        Police et taille des lignes sur les prochains devis et factures. Les PDF déjà émis ne
        changent pas.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset
          disabled={!ready || saving}
          style={{ display: "flex", gap: 12, flexWrap: "wrap" }}
        >
          <legend>Texte des lignes</legend>
          <label>
            Police{" "}
            <select
              value={values.family}
              onChange={(event) =>
                setValues({ ...values, family: event.target.value as PdfTypography["family"] })
              }
            >
              <option value="sans">Sans empattement</option>
              <option value="serif">Avec empattement</option>
              <option value="mono">Chasse fixe</option>
            </select>
          </label>
          <label>
            Taille{" "}
            <select
              value={values.lineSizePt}
              onChange={(event) => setValues({ ...values, lineSizePt: Number(event.target.value) })}
            >
              {Array.from({ length: 7 }, (_, index) => index + 8).map((size) => (
                <option key={size} value={size}>
                  {size} pt
                </option>
              ))}
            </select>
          </label>
          <button type="submit">{saving ? "Enregistrement…" : "Enregistrer"}</button>
        </fieldset>
      </form>
      <h2>Aperçu typographique</h2>
      <p
        style={{
          fontFamily: pdfTypographyFontNames[values.family],
          fontSize: `${values.lineSizePt}pt`,
        }}
      >
        Fabrication et pose d’un meuble d’accueil · 1 ensemble · 1 250,00 €
      </p>
      <p role="status">{message}</p>
    </section>
  );
}
