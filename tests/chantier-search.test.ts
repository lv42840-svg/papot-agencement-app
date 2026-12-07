import { describe, expect, it } from "vitest";
import { chantierMatchesSearch } from "../src/lib/ui/chantier-search";

const chantier = {
  reference: "CHA-2026-041",
  name: "École des Chênes",
  clientName: "Mairie de Saint-Étienne",
};

describe("recherche de chantier commune à la saisie des heures et aux factures", () => {
  it.each(["  cha-2026-041  ", "ECOLE des chenes", "saint-etienne", ""])(
    "trouve le chantier pour %j",
    (query) => expect(chantierMatchesSearch(chantier, query)).toBe(true),
  );

  it("ignore les chantiers non pertinents et accepte les destinations sans référence", () => {
    expect(chantierMatchesSearch(chantier, "Rillieux")).toBe(false);
    expect(chantierMatchesSearch({ name: "Frais généraux" }, "frais generaux")).toBe(true);
    expect(chantierMatchesSearch({ name: "SAV", clientName: null, reference: null }, "sav")).toBe(
      true,
    );
  });
});
