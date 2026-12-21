type ClientLink = { clientId?: string | null; clientName?: string | null };

export function chantierClientId(chantier: ClientLink, affair?: ClientLink | null) {
  return chantier.clientId ?? affair?.clientId ?? null;
}

function identityKey(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\b(?:sas|sasu|sarl|eurl|sa)\b/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** A discrepancy is a review signal, not proof that the stored client is wrong. */
export function hasDifferentClientLabel(stored: string | null | undefined, linked: string) {
  const historical = identityKey(stored ?? "");
  const canonical = identityKey(linked);
  return Boolean(historical && canonical && historical !== canonical);
}
