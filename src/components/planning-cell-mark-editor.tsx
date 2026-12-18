"use client";

import { useEffect, useRef, useState } from "react";
import {
  MAX_PLANNING_CELL_NOTE,
  PLANNING_CELL_COLORS,
  type PlanningCellMark,
} from "@/lib/planning/cell-marks";

const colors = Object.entries(PLANNING_CELL_COLORS) as [
  NonNullable<PlanningCellMark["color"]>,
  (typeof PLANNING_CELL_COLORS)[keyof typeof PLANNING_CELL_COLORS],
][];

export function PlanningCellMarkEditor({
  label,
  initialMark,
  canEdit,
  busy,
  onSave,
  onClose,
}: {
  label: string;
  initialMark?: PlanningCellMark;
  canEdit: boolean;
  busy: boolean;
  onSave: (mark: PlanningCellMark) => Promise<boolean>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [color, setColor] = useState(initialMark?.color ?? null);
  const [note, setNote] = useState(initialMark?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function close() {
    ref.current?.close();
    onClose();
  }

  return (
    <dialog
      className="planningMarkDialog"
      ref={ref}
      aria-label="Couleur et annotation"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) close();
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!canEdit || busy || saving) return;
          setSaving(true);
          setError("");
          try {
            if (await onSave({ color, note })) close();
            else setError("Enregistrement impossible. La note saisie est conservée.");
          } finally {
            setSaving(false);
          }
        }}
      >
        <h2>Couleur et annotation</h2>
        <p>{label}</p>
        <label>
          Couleur
          <select
            value={color ?? ""}
            disabled={!canEdit || saving}
            onChange={(event) =>
              setColor(colors.find(([key]) => key === event.target.value)?.[0] ?? null)
            }
            style={{ backgroundColor: color ? PLANNING_CELL_COLORS[color].background : undefined }}
          >
            <option value="">Aucune couleur</option>
            {colors.map(([key, choice]) => (
              <option key={key} value={key}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Annotation (facultative)
          <textarea
            readOnly={!canEdit || saving}
            maxLength={MAX_PLANNING_CELL_NOTE}
            rows={3}
            placeholder={canEdit ? "Ex. Réception avec le client à 14 h" : undefined}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        {error ? <p role="alert">{error}</p> : null}
        <div className="planningMarkActions">
          <button type="button" className="ghostButton" disabled={saving} onClick={close}>
            {canEdit ? "Annuler" : "Fermer"}
          </button>
          {canEdit ? (
            <button type="submit" className="primaryButton" disabled={busy || saving}>
              {saving ? "Enregistrement…" : "Enregistrer"}
            </button>
          ) : null}
        </div>
      </form>
    </dialog>
  );
}
