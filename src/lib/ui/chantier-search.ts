type ChantierSearchFields = {
  name: string;
  reference?: string | null;
  clientName?: string | null;
};

const normalizeSearch = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr-FR");

/** Search like Saisie d'heures: a substring of the reference, chantier name or client. */
export function chantierMatchesSearch(chantier: ChantierSearchFields, query: string): boolean {
  const searchable = [chantier.reference, chantier.name, chantier.clientName]
    .filter(Boolean)
    .join(" ");
  return normalizeSearch(searchable).includes(normalizeSearch(query.trim()));
}
