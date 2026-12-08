"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  hourlyAmountCents,
  MAX_HOURS_HUNDREDTHS,
  parsePositiveHundredths,
} from "@/lib/intercompany/hourly";

type Entity = "CONCEPT" | "LIBERAL";
type Kind = "ADVANCE" | "SETTLEMENT";
type Status = "PENDING" | "CONFIRMED" | "REJECTED" | "CANCELLED";
type Project = { id: string; label: string };
type Entry = {
  id: string;
  date: string;
  kind: Kind;
  payer: Entity;
  amountCents: number;
  label: string;
  reference: string | null;
  createdByEntity: Entity;
  createdBy: string;
  createdAt: string;
  status: Status;
  conceptProject: Project | null;
  liberalProject: Project | null;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  updatedAt: string;
  work?: { hoursHundredths: number; hourlyRateCents: number };
};
type Snapshot = {
  entries: Entry[];
  projects: Project[];
  confirmedBalanceCents: number;
  pendingBalanceCents: number;
  entity: Entity;
  canWrite: boolean;
  hourlyRateCents?: number | null;
};
type Decision = "CONFIRM" | "REJECT" | "CANCEL" | "SET_PROJECT";
type Create = {
  action: "CREATE";
  id: string;
  date: string;
  kind: Kind;
  payer: Entity;
  amountCents: number;
  label: string;
  reference?: string;
  projectId?: string;
};
type CreateHours = Omit<Create, "action" | "kind" | "amountCents"> & {
  action: "CREATE_HOURS";
  hoursHundredths: number;
  expectedRateCents: number;
};
type Command =
  | Create
  | CreateHours
  | {
      action: Decision;
      id: string;
      expectedUpdatedAt: string;
      note?: string;
      projectId?: string | null;
    };
const entities: Record<Entity, string> = {
  CONCEPT: "Papot Concept",
  LIBERAL: "Papot Libéral",
};
const statuses: Record<Status, string> = {
  PENDING: "À vérifier",
  CONFIRMED: "Confirmé",
  REJECTED: "Écart signalé",
  CANCELLED: "Annulé",
};
const kinds: Record<Kind, string> = {
  ADVANCE: "Dépense avancée",
  SETTLEMENT: "Règlement",
};
const euros = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
});
const prettyDate = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "short",
  timeZone: "UTC",
});
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const other = (entity: Entity): Entity => (entity === "CONCEPT" ? "LIBERAL" : "CONCEPT");
const money = (cents: number) => euros.format(cents / 100);
const hoursLabel = (units: number) => new Intl.NumberFormat("fr-FR").format(units / 100);
const dateLabel = (date: string) => prettyDate.format(new Date(date.slice(0, 10) + "T12:00:00Z"));
const balanceText = (cents: number) =>
  cents === 0
    ? "0 €"
    : entities[cents > 0 ? "LIBERAL" : "CONCEPT"] +
      " doit " +
      money(Math.abs(cents)) +
      " à " +
      entities[cents > 0 ? "CONCEPT" : "LIBERAL"];
const projectFor = (entry: Entry, entity: Entity) =>
  entity === "CONCEPT" ? entry.conceptProject : entry.liberalProject;
const rowBorder = "1px solid var(--papot-border, #d5dadf)";
const cardStyle = {
  border: rowBorder,
  borderRadius: 12,
  padding: 14,
  minWidth: 0,
  background: "var(--papot-surface, white)",
} as const;
const fieldStyle = { display: "grid", gap: 4, minWidth: 0 } as const;
const inputStyle = {
  minWidth: 0,
  maxWidth: "100%",
  padding: "6px 8px",
  border: rowBorder,
  borderRadius: 6,
  color: "inherit",
  background: "white",
} as const;
const cellStyle = {
  padding: 8,
  textAlign: "left",
  verticalAlign: "top",
} as const;

function amountInCents(input: string): number | null {
  const match = input.trim().match(/^([0-9]+)(?:[,.]([0-9]{1,2}))?$/);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents >= 1 && cents <= 1_000_000_000 ? cents : null;
}

function requestError(status: number): string {
  if (status === 401 || status === 403) return "Accès au tableau refusé.";
  if (status === 409) return "Cette ligne a changé. Actualisez le tableau avant de réessayer.";
  if (status === 400 || status === 422) return "Vérifiez les champs ou le chantier sélectionné.";
  if (status === 404) return "Cette ligne ou ce chantier est introuvable. Actualisez le tableau.";
  return "Le tableau partagé est indisponible. Réessayez dans un instant.";
}

function chantierSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function ProjectSelect({
  value,
  projects,
  onChange,
  emptyLabel,
  selectionLabel,
}: {
  value: string;
  projects: Project[];
  onChange: (value: string) => void;
  emptyLabel: string;
  selectionLabel: string;
}) {
  const selectId = useId();
  const [query, setQuery] = useState("");
  const terms = chantierSearchText(query).split(" ").filter(Boolean);
  const matches =
    terms.length === 0
      ? projects
      : projects.filter((project) => {
          const searchable = chantierSearchText(project.label);
          return terms.every((term) => searchable.includes(term));
        });
  const retained = matches.some((project) => project.id === value)
    ? undefined
    : projects.find((project) => project.id === value);

  function choose(projectId: string) {
    onChange(projectId);
    setQuery("");
  }

  return (
    <div style={fieldStyle}>
      <label htmlFor={selectId}>{selectionLabel}</label>
      <input
        type="search"
        style={inputStyle}
        aria-label={`Rechercher un chantier : ${selectionLabel}`}
        aria-controls={selectId}
        placeholder="Nom ou référence"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (terms.length > 0 && matches.length === 1) choose(matches[0].id);
        }}
      />
      <select
        id={selectId}
        style={inputStyle}
        value={value}
        onChange={(event) => choose(event.target.value)}
      >
        <option value="">{emptyLabel}</option>
        {retained && <option value={retained.id}>{retained.label}</option>}
        {matches.map((project) => (
          <option key={project.id} value={project.id}>
            {project.label}
          </option>
        ))}
      </select>
      {terms.length > 0 && (
        <small role="status">
          {matches.length === 0
            ? "Aucun chantier trouvé."
            : `${matches.length} chantier${matches.length > 1 ? "s" : ""} trouvé${matches.length > 1 ? "s" : ""}.`}
        </small>
      )}
    </div>
  );
}

function EntryActions({
  entry,
  entity,
  projects,
  busy,
  send,
}: {
  entry: Entry;
  entity: Entity;
  projects: Project[];
  busy: boolean;
  send: (command: Command) => void;
}) {
  const ownProject = projectFor(entry, entity)?.id ?? "";
  const [projectId, setProjectId] = useState(ownProject);
  const [note, setNote] = useState("");
  const pending = entry.status === "PENDING";
  const canDecide = pending && entry.createdByEntity !== entity;
  const canCancel = pending && entry.createdByEntity === entity;
  const canSetProject = pending || entry.status === "CONFIRMED";
  if (!canDecide && !canCancel && !canSetProject) return null;

  function act(action: Decision) {
    send({
      action,
      id: entry.id,
      expectedUpdatedAt: entry.updatedAt,
      ...(action === "REJECT" ? { note: note.trim() } : {}),
      ...((action === "CONFIRM" || action === "SET_PROJECT") && projectId !== ownProject
        ? { projectId: projectId || null }
        : {}),
    });
  }

  return (
    <details>
      <summary>Gérer la ligne</summary>
      <fieldset disabled={busy} style={{ border: 0, margin: 0, padding: "8px 0", minWidth: 0 }}>
        {canSetProject && (
          <ProjectSelect
            selectionLabel="Votre chantier"
            value={projectId}
            projects={projects}
            onChange={setProjectId}
            emptyLabel="Sans rattachement"
          />
        )}
        {canDecide && (
          <label style={{ ...fieldStyle, marginTop: 6 }}>
            Motif si écart
            <input
              style={inputStyle}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
          {canDecide && (
            <>
              <button className="primaryButton" type="button" onClick={() => act("CONFIRM")}>
                Confirmer
              </button>
              <button
                className="secondaryButton"
                type="button"
                disabled={!note.trim()}
                onClick={() => act("REJECT")}
              >
                Signaler un écart
              </button>
            </>
          )}
          {canSetProject && projectId !== ownProject && (
            <button className="secondaryButton" type="button" onClick={() => act("SET_PROJECT")}>
              Enregistrer le chantier
            </button>
          )}
          {canCancel && (
            <button
              className="secondaryButton"
              type="button"
              onClick={() => {
                if (window.confirm("Annuler cette ligne ? Elle restera dans l’historique."))
                  act("CANCEL");
              }}
            >
              Annuler la ligne
            </button>
          )}
        </div>
      </fieldset>
    </details>
  );
}

export function IntercompanyWorkspace({
  initialProjectId = "",
  apiUrl = "/api/desktop/intercompany",
}: {
  initialProjectId?: string;
  apiUrl?: string;
}) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState<Status | "">("");
  const [projectFilter, setProjectFilter] = useState(initialProjectId);
  const [date, setDate] = useState(today);
  const [kind, setKind] = useState<Kind | "HOURS">("ADVANCE");
  const [hours, setHours] = useState("");
  const [payer, setPayer] = useState<Entity | "">("");
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [reference, setReference] = useState("");
  const [projectId, setProjectId] = useState(initialProjectId);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const previousCreate = useRef<{ key: string; id: string } | null>(null);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      setBusy(true);
      setError("");
      setNotice("");
      try {
        const response = await fetch(apiUrl, { cache: "no-store", signal });
        if (!response.ok) throw new Error(requestError(response.status));
        const snapshot: Snapshot = await response.json();
        setData(snapshot);
      } catch (cause) {
        if (!signal?.aborted)
          setError(
            cause instanceof Error && cause.message !== "Failed to fetch"
              ? cause.message
              : requestError(503),
          );
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
    },
    [apiUrl],
  );

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  async function send(command: Command) {
    if (!data?.canWrite || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(command),
      });
      if (!response.ok) {
        const errorBody = await response.json().catch(() => null);
        throw new Error(
          errorBody?.error === "INTERCOMPANY_RATE_CHANGED"
            ? "Le taux a changé. Actualisez le tableau avant d’ajouter ces heures."
            : requestError(response.status),
        );
      }
      const snapshot: Snapshot = await response.json();
      setData(snapshot);
      if (command.action === "CREATE" || command.action === "CREATE_HOURS") {
        previousCreate.current = null;
        setAmount("");
        setHours("");
        setLabel("");
        setReference("");
        setNotice("Ligne envoyée à l’autre entité pour vérification.");
      } else {
        setNotice(
          command.action === "SET_PROJECT" ? "Rattachement mis à jour." : "Ligne mise à jour.",
        );
      }
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message !== "Failed to fetch"
          ? cause.message
          : requestError(503),
      );
    } finally {
      setBusy(false);
    }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    const amountCents = amountInCents(amount);
    const hoursHundredths = parsePositiveHundredths(hours, MAX_HOURS_HUNDREDTHS);
    const rate = data.hourlyRateCents;
    if (!date || !label.trim()) {
      setError("Renseignez une date et un motif.");
      return;
    }
    const base = {
      date,
      payer: payer || data.entity,
      label: label.trim(),
      ...(reference.trim() ? { reference: reference.trim() } : {}),
      ...(data.projects.some((project) => project.id === projectId) ? { projectId } : {}),
    };
    let form: Omit<Create, "id"> | Omit<CreateHours, "id">;
    if (kind === "HOURS") {
      if (!rate || !hoursHundredths || !hourlyAmountCents(hoursHundredths, rate)) {
        setError("Renseignez des heures positives et vérifiez le taux réglé dans les paramètres.");
        return;
      }
      form = { ...base, action: "CREATE_HOURS", hoursHundredths, expectedRateCents: rate };
    } else {
      if (amountCents === null) {
        setError("Renseignez un montant positif avec deux décimales au maximum.");
        return;
      }
      form = { ...base, action: "CREATE", kind, amountCents };
    }
    const key = JSON.stringify(form);
    if (previousCreate.current?.key !== key)
      previousCreate.current = { key, id: crypto.randomUUID() };
    void send({ ...form, id: previousCreate.current.id });
  }

  const effectiveProjectFilter = data?.projects.some((project) => project.id === projectFilter)
    ? projectFilter
    : "";
  const projectSubtotal =
    data && effectiveProjectFilter
      ? data.entries
          .filter(
            (entry) =>
              entry.status === "CONFIRMED" &&
              projectFor(entry, data.entity)?.id === effectiveProjectFilter,
          )
          .reduce(
            (balance, entry) =>
              balance + (entry.payer === "CONCEPT" ? entry.amountCents : -entry.amountCents),
            0,
          )
      : null;
  const displayed =
    data?.entries.filter(
      (entry) =>
        (!statusFilter || entry.status === statusFilter) &&
        (!effectiveProjectFilter || projectFor(entry, data.entity)?.id === effectiveProjectFilter),
    ) ?? [];

  return (
    <section aria-label="Suivi inter-sociétés" style={{ display: "grid", gap: 14 }}>
      <header>
        <h1 style={{ fontSize: "clamp(1.6rem, 3vw, 2rem)" }}>Suivi inter-sociétés</h1>
        <p>Dépenses avancées et règlements entre Papot Concept et Papot Libéral.</p>
        <button
          className="secondaryButton"
          type="button"
          disabled={busy}
          onClick={() => void refresh()}
        >
          Actualiser le tableau
        </button>
      </header>
      {error && (
        <p role="alert" className="formError">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!data && busy && <p role="status">Chargement du tableau…</p>}
      {data && (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 10,
            }}
          >
            <div style={cardStyle}>
              <strong>Solde confirmé</strong>
              <div>{balanceText(data.confirmedBalanceCents)}</div>
            </div>
            <div style={cardStyle}>
              <strong>En attente de vérification</strong>
              <div>{balanceText(data.pendingBalanceCents)}</div>
              <small>Non compris dans le solde confirmé.</small>
            </div>
          </div>
          {!data.canWrite && <p className="muted">Consultation en lecture seule.</p>}
          {data.canWrite && (
            <form onSubmit={create} style={cardStyle}>
              <h2>Ajouter une ligne</h2>
              <fieldset
                disabled={busy}
                style={{
                  border: 0,
                  margin: 0,
                  padding: 0,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                  gap: 8,
                }}
              >
                <label style={fieldStyle}>
                  Date{" "}
                  <input
                    style={inputStyle}
                    type="date"
                    required
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                  />
                </label>
                <label style={fieldStyle}>
                  Type{" "}
                  <select
                    style={inputStyle}
                    value={kind}
                    onChange={(event) => setKind(event.target.value as Kind | "HOURS")}
                  >
                    <option value="ADVANCE">{kinds.ADVANCE}</option>
                    <option value="SETTLEMENT">{kinds.SETTLEMENT}</option>
                    <option value="HOURS">Heures réalisées</option>
                  </select>
                </label>
                <label style={fieldStyle}>
                  {kind === "HOURS" ? "Société qui a fait les heures" : "Entité qui a payé"}{" "}
                  <select
                    style={inputStyle}
                    value={payer || data.entity}
                    onChange={(event) => setPayer(event.target.value as Entity)}
                  >
                    <option value="CONCEPT">{entities.CONCEPT}</option>
                    <option value="LIBERAL">{entities.LIBERAL}</option>
                  </select>
                </label>
                {kind === "HOURS" ? (
                  <div style={fieldStyle}>
                    <label style={fieldStyle}>
                      Nombre d’heures
                      <input
                        style={inputStyle}
                        required
                        inputMode="decimal"
                        maxLength={8}
                        placeholder="2,50"
                        value={hours}
                        onChange={(event) => setHours(event.target.value)}
                      />
                    </label>
                    {data.hourlyRateCents ? (
                      <small>
                        Taux : {money(data.hourlyRateCents)}/h · Montant :{" "}
                        {money(
                          hourlyAmountCents(
                            parsePositiveHundredths(hours, MAX_HOURS_HUNDREDTHS) ?? 0,
                            data.hourlyRateCents,
                          ),
                        )}
                      </small>
                    ) : (
                      <small>Taux non défini. Ouvrir Paramètres → Entre sociétés.</small>
                    )}
                  </div>
                ) : (
                  <label style={fieldStyle}>
                    Montant (€){" "}
                    <input
                      style={inputStyle}
                      required
                      inputMode="decimal"
                      maxLength={16}
                      placeholder="300,00"
                      value={amount}
                      onChange={(event) => setAmount(event.target.value)}
                    />
                  </label>
                )}
                <label style={fieldStyle}>
                  Motif{" "}
                  <input
                    style={inputStyle}
                    required
                    maxLength={300}
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                  />
                </label>
                <label style={fieldStyle}>
                  Référence du justificatif (facultatif){" "}
                  <input
                    style={inputStyle}
                    maxLength={500}
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                  />
                </label>
                <ProjectSelect
                  selectionLabel={`Chantier ${entities[data.entity]} (facultatif)`}
                  value={data.projects.some((project) => project.id === projectId) ? projectId : ""}
                  projects={data.projects}
                  onChange={setProjectId}
                  emptyLabel="Sans rattachement"
                />
                <div style={{ alignSelf: "end" }}>
                  <button
                    className="primaryButton"
                    type="submit"
                    disabled={kind === "HOURS" && !data.hourlyRateCents}
                  >
                    Ajouter à vérifier
                  </button>
                </div>
              </fieldset>
            </form>
          )}
          <section aria-label="Historique partagé" style={cardStyle}>
            <h2>Historique partagé</h2>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                marginBottom: 8,
              }}
            >
              <label style={fieldStyle}>
                Filtrer par état{" "}
                <select
                  style={inputStyle}
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as Status | "")}
                >
                  <option value="">Tous les états</option>
                  {Object.entries(statuses).map(([code, title]) => (
                    <option key={code} value={code}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
              <ProjectSelect
                selectionLabel="Filtrer par chantier"
                value={effectiveProjectFilter}
                projects={data.projects}
                onChange={setProjectFilter}
                emptyLabel="Tous les chantiers"
              />
            </div>
            {projectSubtotal !== null && (
              <p>
                <strong>Solde confirmé du chantier :</strong> {balanceText(projectSubtotal)}
              </p>
            )}
            {displayed.length === 0 ? (
              <p>Aucune ligne pour cette sélection.</p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    minWidth: 850,
                  }}
                >
                  <thead>
                    <tr style={{ borderBottom: rowBorder }}>
                      {[
                        "Date",
                        "Motif et pièce",
                        "Mouvement",
                        "Chantier Concept",
                        "Chantier Libéral",
                        "État",
                      ].map((heading) => (
                        <th key={heading} scope="col" style={cellStyle}>
                          {heading}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {displayed.map((entry) => (
                      <tr key={entry.id} style={{ borderBottom: rowBorder }}>
                        <td style={cellStyle}>{dateLabel(entry.date)}</td>
                        <td style={cellStyle}>
                          <strong>{entry.label}</strong>
                          {entry.reference && <div>Pièce : {entry.reference}</div>}
                          <small>
                            Saisie : {entry.createdBy} ({entities[entry.createdByEntity]})
                          </small>
                        </td>
                        <td style={cellStyle}>
                          <strong>{money(entry.amountCents)}</strong>
                          <div>{entry.work ? "Heures réalisées" : kinds[entry.kind]}</div>
                          {entry.work && (
                            <small>
                              {hoursLabel(entry.work.hoursHundredths)} h ×{" "}
                              {money(entry.work.hourlyRateCents)}/h
                            </small>
                          )}
                          <small>
                            {entities[entry.payer]} {entry.kind === "ADVANCE" ? "pour" : "vers"}{" "}
                            {entities[other(entry.payer)]}
                          </small>
                        </td>
                        <td style={cellStyle}>{entry.conceptProject?.label ?? "Non rattaché"}</td>
                        <td style={cellStyle}>{entry.liberalProject?.label ?? "Non rattaché"}</td>
                        <td style={cellStyle}>
                          <strong>{statuses[entry.status]}</strong>
                          {entry.decisionNote && <div>{entry.decisionNote}</div>}
                          {entry.decidedBy && (
                            <small>
                              {entry.decidedBy}
                              {entry.decidedAt ? " · " + dateLabel(entry.decidedAt) : ""}
                            </small>
                          )}
                          {data.canWrite && (
                            <EntryActions
                              key={entry.updatedAt}
                              entry={entry}
                              entity={data.entity}
                              projects={data.projects}
                              busy={busy}
                              send={(command) => void send(command)}
                            />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
