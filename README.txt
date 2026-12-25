MA RECETTE — VERSION AMÉLIORÉE

Fichiers à publier ensemble :
- index.html
- style.css
- app.js
- sw.js
- manifest.json
- dossier icons/

Fonctionnalités existantes conservées :
- stockage local sur l'appareil (localStorage)
- export de sauvegarde JSON et restauration depuis un fichier
- statistiques simples et historique
- correction/suppression des encaissements de la journée en cours
- partage de la journée sous forme d’image PNG (aucun texte copié)

Améliorations incluses dans cette version :
- heure de début mémorisée au démarrage
- heure de fin déjà mémorisée et maintenant affichée avec l'heure de début
- affichage des horaires dans l'historique des journées
- bouton unique « Partager » pour la journée terminée et icône de partage (flèche) sur chaque ancienne journée : envoie directement le récapitulatif PNG via le menu de partage lorsque disponible; sinon télécharge le PNG automatiquement
- le PNG comprend le logo Ma Recette, la recette totale, la date, le nombre d'encaissements, le montant moyen, les horaires et le nom de boutique s'il est renseigné
- version du cache hors ligne incrémentée

IMPORTANT — SAUVEGARDE : les données restent sur le téléphone dans le stockage local du navigateur. Pour les conserver en cas de changement ou de réinitialisation du téléphone, utiliser régulièrement Paramètres > Données > Sauvegarder, puis conserver le fichier JSON hors du téléphone (cloud, ordinateur ou clé USB). Sur le nouvel appareil, installer/ouvrir l'application puis utiliser Restaurer.

À NOTER : la correction détaillée des encaissements est actuellement disponible pour la journée en cours. La correction d'une journée déjà terminée dans l'historique n'a pas été ajoutée dans cette version.
