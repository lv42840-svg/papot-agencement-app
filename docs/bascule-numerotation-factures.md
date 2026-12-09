# Reprendre la numérotation des factures existantes

1. Avant la bascule, continuer à émettre les vraies factures dans l’ancien logiciel. Tester Papot avec le mode TEST : aucun numéro légal n’est consommé.
2. Au moment du passage, identifier le dernier numéro réellement émis dans cette série et cesser d’émettre dans l’ancien logiciel sur cette série.
3. Dans **Paramètres → Facturation → Numérotation des factures**, sélectionner le format exact. Pour l’exemple FAC20261212265, utiliser **FAC{AAAA}{MM}{N}**. Renseigner le **compteur numérique suivant** (12266 dans l’exemple), pas le numéro entier. La date éventuelle de la dernière facture de l’ancien logiciel bloque une première émission Papot antérieure.
4. Vérifier l’aperçu, confirmer puis enregistrer. L’enregistrement n’émet pas de facture et n’active pas l’autorisation d’émission réelle. Utiliser uniquement le déploiement autorisé et les droits habituels pour l’émission.
5. Le format et le compteur de reprise se verrouillent dès la première émission réelle. Date de Paris, compteur continu même au changement de mois ou d’année. Le numéro affiché dans l’aperçu peut donc changer de mois ou d’année avant la première émission.
6. Conserver l’historique de l’ancien logiciel. Les anciens numéros et PDF ne sont ni renumérotés ni transférés par ce réglage. Les avoirs Papot gardent leur série AV et référencent le numéro réel de la facture d’origine.

Ne pas revenir à une version de Papot antérieure à ce réglage après la configuration ou après une émission avec le nouveau format. Le modèle précédent ne comprend ni le réglage de reprise ni les nouveaux numéros.
