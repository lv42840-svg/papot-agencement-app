import Link from "next/link";
import { BookOpen, FileCheck } from "lucide-react";
import styles from "./quote-module-nav.module.css";

const sections = [
  { id: "library", href: "/devis", label: "Bibliothèque", icon: BookOpen },
  { id: "pending", href: "/devis/a-valider", label: "Devis à valider", icon: FileCheck },
] as const;

export function QuoteModuleNav({ active }: { active: (typeof sections)[number]["id"] }) {
  return (
    <nav className={styles.tabs} aria-label="Navigation du module Devis">
      {sections.map(({ id, href, label, icon: Icon }) => (
        <Link key={id} href={href} aria-current={active === id ? "page" : undefined}>
          <Icon size={16} aria-hidden="true" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
