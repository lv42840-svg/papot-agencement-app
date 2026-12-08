export const MODULE_PERMISSIONS = [
  { key: "capture", label: "Entrées" },
  { key: "clients", label: "Clients" },
  { key: "commercial", label: "Commercial" },
  { key: "quotes", label: "Devis / Chiffrage" },
  { key: "chantiers", label: "Chantiers" },
  { key: "planning", label: "Planning" },
  { key: "hours", label: "Heures" },
  { key: "purchases", label: "Achats" },
  { key: "billing", label: "Facturation" },
  { key: "treasury", label: "Trésorerie / Banque" },
  { key: "team", label: "Équipe" },
  { key: "payroll", label: "Paie" },
  { key: "pilotage", label: "Pilotage" },
  { key: "settings", label: "Paramètres" },
] as const;

export const SPECIAL_PERMISSIONS = [
  {
    key: "commercial.create",
    label: "Créer une affaire commerciale",
    moduleKey: "commercial",
  },
  {
    key: "commercial.provision",
    label: "Provisionner une affaire avant confirmation",
    moduleKey: "commercial",
  },
  {
    key: "commercial.confirm_launch",
    label: "Confirmer une affaire / lancer le chantier",
    moduleKey: "commercial",
  },
  {
    key: "planning.edit_macro",
    label: "Modifier le grand planning",
    moduleKey: "planning",
  },
  {
    key: "planning.edit_daily",
    label: "Modifier le petit planning",
    moduleKey: "planning",
  },
  {
    key: "planning.enter_actual_hours",
    label: "Saisir les heures passées",
    moduleKey: "planning",
  },
  {
    key: "planning.manage_schedules",
    label: "Gestion des horaires et absences",
    moduleKey: "planning",
  },
  {
    key: "chantiers.close_reopen",
    label: "Fermer / réouvrir un chantier",
    moduleKey: "chantiers",
  },
  {
    key: "chantiers.archive_reactivate",
    label: "Archiver / réactiver un chantier archivé",
    moduleKey: "chantiers",
  },
  {
    key: "purchases.view_supplier_credentials",
    label: "Voir les identifiants fournisseurs",
    moduleKey: "purchases",
  },
  {
    key: "purchases.send_orders",
    label: "Envoyer les bons de commande",
    moduleKey: "purchases",
  },
  {
    key: "purchases.mark_paid",
    label: "Marquer les achats comme payés",
    moduleKey: "purchases",
  },
  {
    key: "billing.issue_invoices",
    label: "Émettre et numéroter les factures définitives",
    moduleKey: "billing",
  },
  {
    key: "billing.issue_credit_notes",
    label: "Émettre et numéroter les avoirs officiels",
    moduleKey: "billing",
  },
  {
    key: "billing.test_sandbox",
    label: "Créer et consulter les factures et avoirs simulés",
    moduleKey: "billing",
  },
  {
    key: "billing.reset_test_sandbox",
    label: "Effacer les essais de facturation (sans effet sur les factures réelles)",
    moduleKey: "billing",
  },
  {
    key: "intercompany.view",
    label: "Afficher Entre sociétés (lecture seule)",
    moduleKey: "pilotage",
  },
  {
    key: "intercompany.write",
    label: "Saisir et gérer les lignes Entre sociétés",
    moduleKey: "pilotage",
  },
  {
    key: "dashboard.view_global",
    label: "Voir le tableau de bord global",
    moduleKey: "pilotage",
  },
] as const;

export type ModulePermissionKey = (typeof MODULE_PERMISSIONS)[number]["key"];
export type SpecialPermissionKey = (typeof SPECIAL_PERMISSIONS)[number]["key"];
