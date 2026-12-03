import type { ClientRecord } from "../clients/domain";
import type { CommercialCase } from "../commercial/domain";

export function resolveQuoteRecipient(client?: ClientRecord, affair?: CommercialCase) {
  // A contact from a different customer must never prefill the send form.
  const linkedAffair = client && affair?.clientId === client.id ? affair : undefined;
  const primaryContact =
    client?.contacts.find((contact) => contact.id === linkedAffair?.primaryContactId) ??
    client?.contacts.find((contact) => contact.isPrimary);
  return {
    email:
      linkedAffair?.contactEmail?.trim() ||
      primaryContact?.email.trim() ||
      client?.email.trim() ||
      "",
    name:
      linkedAffair?.contactName?.trim() ||
      [primaryContact?.firstName, primaryContact?.lastName].filter(Boolean).join(" ").trim(),
  };
}
