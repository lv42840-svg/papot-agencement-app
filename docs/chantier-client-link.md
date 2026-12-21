# Vérifier un rattachement client incohérent

Un chantier peut conserver un ancien libellé alors que sa fiche Client pointe
vers un autre client. Le libellé seul n'identifie pas la société à facturer :
une raison sociale, un nom usuel et un contact ne sont pas interchangeables.

1. Comparer les noms avec le devis signé ou le bon de commande. En cas de
   doublon dans l'annuaire, vérifier l'adresse ou le SIRET.
2. Pour un chantier actif ou terminé : **Chantiers → Client → Changer la fiche
   client**, rechercher la fiche existante, puis confirmer. Cette opération
   change le client et les coordonnées de contact du chantier et est inscrite
   à son historique. Elle ne modifie ni l'affaire ni les pièces déjà émises.
3. Pour une entrée qui propose une **affaire** et non un chantier, vérifier la
   fiche client dans l'onglet Affaire du module Commercial. Cette vérification
   est séparée : un changement sur un chantier n'entraîne pas un changement
   du client de l'affaire et de ses futurs documents.
4. Rouvrir Capture et vérifier le client proposé. Si une entrée existe déjà,
   vérifier séparément son rattachement : rien n'est réécrit rétroactivement.

Capture mentionne une divergence entre le libellé historique et la fiche
rattachée. Cela signale un point à contrôler, pas une anomalie certaine. Il n'y
a ni réattribution par ressemblance de nom, ni correction de masse à la mise
à jour.

Lors d’un **premier** rapprochement Pennylane, PAPOT refuse désormais de
remplacer l’identité d’une fiche locale dont ni le nom ni l’immatriculation
ne correspondent. Un rapprochement remplace des coordonnées, mais conserve
l’identifiant PAPOT utilisé par les chantiers et les affaires : il ne faut
pas utiliser une fiche tierce pour débloquer un import.
