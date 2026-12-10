# Entre sociétés : Papot Concept et Papot Libéral

Le tableau partagé est un registre de suivi interne, pas une comptabilité. Il est disponible
sur les deux applications web serveur, pas dans la version Agencement hors ligne. Aucun appel,
import, export ou écriture Pennylane. Aucune opération existante n'est reprise automatiquement.

## Mise en service des deux applications

1. Préparer les deux versions ensemble, avec une sauvegarde de la base Agencement comme
   avant les mises à jour habituelles. Le registre est stocké dans la base Agencement
   (`papot_intercompany_state`) et doit être inclus dans sa restauration.
2. Sur le VPS, générer un nouveau secret dédié avec `openssl rand -hex 32`. L'inscrire
   dans les deux fichiers d'environnement privés sous `PAPOT_INTERCOMPANY_TOKEN`.
   Ne pas réutiliser un secret existant, copier le secret dans GitHub ou le rendre visible
   au navigateur.
3. Dans l'environnement de Concept, définir
   `PAPOT_INTERCOMPANY_ORIGIN=http://agencement-web:3002`. Les deux services web doivent
   être reliés au réseau Docker interne `papot-internal`. Le serveur Concept appelle
   le service Agencement directement : le port ne doit pas être publié vers Internet.
4. Si le proxy public transmet toutes les routes Agencement, bloquer côté proxy le
   chemin `/api/internal/intercompany` (par exemple une réponse 404 Caddy pour ce chemin
   avant le proxy). Ne pas bloquer `/api/desktop/intercompany`, utilisé par l'interface
   des deux applis avec leur session administrateur respective.
5. Mettre à jour Agencement avant Concept. Vérifier depuis les deux interfaces que le
   registre est le même. Faire le scénario de recette dans un environnement isolé,
   pas avec de fausses dépenses sur la production.

Sans secret, le pont inter-applications refuse tout accès. Le secret représente
uniquement Concept, sans accès aux autres modules. Par défaut, seuls les comptes administrateurs
autorisés des deux applis voient ou modifient le registre depuis leur session.

## Recette

- Concept saisit une avance de 500 € payée pour Libéral, référence du justificatif et
  chantier local. Le solde validé reste inchangé tant que Libéral n'a pas confirmé.
- Libéral voit la même ligne, choisit son propre chantier et la confirme. Les deux
  affichent « Libéral doit 500 € à Concept », et gardent leurs propres rattachements.
- Libéral saisit un règlement de 200 € vers Concept ; après confirmation par Concept,
  les deux affichent « Libéral doit 300 € à Concept ». Aucune écriture bancaire n'est faite.
- Une ligne refusée ou annulée reste en historique et ne compte pas dans le solde.
  Pour corriger le montant d'une ligne validée, conserver la trace et convenir d'une
  correction avec l'autre société. Ne pas supprimer ni retoucher une ligne confirmée.

## Heures réalisées

Un administrateur ou un compte doté de **Paramètres – Modification** règle
le taux partagé dans **Agencement → Paramètres → Entre sociétés**. Le taux est vide à l’installation : aucun tarif n’est appliqué par
défaut. Dans les deux apps, le type **Heures réalisées** demande la société qui
a fait les heures, un nombre d’heures décimal, un motif et les rattachements
habituels. Le serveur calcule le montant au centime et conserve sur chaque ligne
le nombre d’heures et le taux appliqué. La confirmation reste à l’autre société.
Un taux modifié ne change aucune ligne enregistrée, et une saisie qui affiche
encore l’ancien taux est invitée à actualiser.

Pour cette version, déployer d’abord Agencement (migration additive 25), puis
la mise à jour ciblée Concept sur sa version de production, sans remplacer ses
migrations ni sa configuration. L’ancien Concept peut consulter et valider les
lignes d’heures, avec le détail dans la référence, mais ne propose pas encore
la saisie des heures. Une fois les premières heures enregistrées, ne pas
redéployer un Agencement antérieur en écriture : il ne conserve pas les
métadonnées d’heures. Rien n’est envoyé à Pennylane ni à la paie.

Dans Agencement, le droit individuel **Saisir et gérer les lignes Entre
sociétés** donne accès au tableau et à ses actions sans donner le rôle
administrateur. À lui seul, il ne permet pas de modifier le taux. Le droit
d’affichage seul reste en lecture seule. Inversement, le droit de régler le taux
n’accorde pas l’accès au tableau ni à la gestion des utilisateurs.
