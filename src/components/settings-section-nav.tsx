"use client";

import Link from "next/link";

export function SettingsSectionNav({
  active,
  canManageUsers,
  intercompanyAvailable,
}: {
  canManageUsers: boolean;
  intercompanyAvailable: boolean;
  active:
    | "company"
    | "pdf"
    | "users"
    | "entries"
    | "emails"
    | "billing"
    | "pennylane"
    | "chantiers"
    | "intercompany";
}) {
  return (
    <nav className="settingsSectionNav" aria-label="Paramètres">
      <Link className={active === "company" ? "isActive" : undefined} href="/settings/company">
        Société
      </Link>
      <Link className={active === "pdf" ? "isActive" : undefined} href="/settings/pdf">
        PDF
      </Link>
      {canManageUsers && (
        <Link className={active === "users" ? "isActive" : undefined} href="/settings/users">
          Utilisateurs et droits
        </Link>
      )}
      <Link className={active === "entries" ? "isActive" : undefined} href="/settings/entries">
        Entrées
      </Link>
      <Link className={active === "emails" ? "isActive" : undefined} href="/settings/emails">
        E-mails des devis
      </Link>
      <Link className={active === "billing" ? "isActive" : undefined} href="/settings/billing">
        Intitulés des factures
      </Link>
      <Link className={active === "pennylane" ? "isActive" : undefined} href="/settings/pennylane">
        Pennylane
      </Link>
      <Link className={active === "chantiers" ? "isActive" : undefined} href="/settings/chantiers">
        Dossiers chantiers
      </Link>
      {intercompanyAvailable && (
        <Link
          className={active === "intercompany" ? "isActive" : undefined}
          href="/settings/intercompany"
        >
          Entre sociétés
        </Link>
      )}
      <style jsx global>{`
        .settingsSectionNav {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-bottom: 16px;
        }
        .settingsSectionNav a {
          border: 1px solid #ddd7eb;
          border-radius: 999px;
          padding: 7px 12px;
          background: #fff;
          color: #655b7c;
          font-size: 13px;
          font-weight: 650;
          text-decoration: none;
        }
        .settingsSectionNav a.isActive {
          border-color: #c7bce7;
          background: #f1edfb;
          color: #5644a8;
        }
      `}</style>
    </nav>
  );
}
