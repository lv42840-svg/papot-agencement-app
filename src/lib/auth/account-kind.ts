// The reserved account marker lives in the existing persisted metadata array.
// It is not a grantable permission and is never part of the permissions catalog.
export const TECHNICAL_ACCOUNT_MARKER = "account.technical";

type AccountIdentity = { specialPermissions?: readonly string[] };

export function isTechnicalAccount(account: AccountIdentity): boolean {
  return account.specialPermissions?.includes(TECHNICAL_ACCOUNT_MARKER) === true;
}

export function operationalSpecialPermissions(permissions: readonly string[]): string[] {
  return permissions.filter((permission) => permission !== TECHNICAL_ACCOUNT_MARKER);
}
