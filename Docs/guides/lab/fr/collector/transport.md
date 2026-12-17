---
guideId: lab.collector.transport
taskId: lab.specimen.transport
persona: collector
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /accessioning
deepLink: /accessioning
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Remettre un prélèvement pour son transport

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Enregistrer qu'un tube prélevé a quitté vos mains et est en route vers la paillasse ou un autre lieu.

**À qui s'adresse ce guide:** Les préleveurs et collecteurs.

**Résultat:** Le prélèvement affiche « Transport démarré » dans sa chaîne de custodie.

## 2. Par où commencer

- **Chemin:** Laboratoire › Réception des échantillons
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Sur un écran étroit, ouvrez le bouton de menu en haut à gauche pour afficher le menu latéral.

## 3. Avant de commencer

- Le statut du prélèvement est « Prélevé ».
- Permissions requises: `specimens.read`, `specimens.collect`

## 4. Étapes

1. Ouvrez « Réception des échantillons » dans le menu latéral.
2. Scannez le code-barres du tube prélevé dans le champ « Scannez ou saisissez un code-barres », ou saisissez-le.
3. Sélectionnez « Ouvrir ».
4. Scannez la même étiquette de tube à nouveau dans le champ « Scanner l’étiquette de l’échantillon », ou saisissez-le.
5. Saisissez la température de transport en °C si votre procédure l'exige dans le champ « Température (°C) ».
6. Sélectionnez « Démarrer le transport ».

## 5. Quand votre écran est différent

- **Si vous n'avez pas la permission specimens.collect:** Sans la permission de prélèvement, le bouton « Démarrer le transport » n'apparaît pas.
- **Si vous avez la permission manifests.manage:** L'envoi de plusieurs prélèvements vers une autre agence ou un laboratoire de référence passe par un manifeste, pas par ce bouton. Voir le guide technicien lié.
- **Si hors connexion:** Pas de mode hors connexion ici. Conservez le tube comme l'exige votre procédure et enregistrez le transport au retour de la connexion.

## 6. Comment savoir que c'est réussi

- Le statut devient « En transit ».
- La personne qui réceptionne voit maintenant « Réceptionner ».

## 7. Corriger, annuler ou revenir en arrière

- Un enregistrement de transport ne peut pas être retiré. Si le tube n'a pas réellement été remis, prévenez le superviseur afin d'expliquer l'historique par une note.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « L’étiquette scannée ne correspond pas à cet échantillon. Le traitement est bloqué. »
  - **Cause probable:** L'étiquette scannée n'est pas celle de ce prélèvement.
  - **Prochaine étape sûre:** Arrêtez et comparez le tube avec le prélèvement affiché.
- **Ce que vous voyez:** « That step is not allowed from the current specimen state. »
  - **Cause probable:** Le prélèvement n'est pas à l'état collecté.
  - **Prochaine étape sûre:** Actualisez et lisez d'abord le statut.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Identifier le patient et prélever un échantillon au laboratoire](../collector/collection-in-lab.md)
- [Réceptionner un prélèvement et lancer son traitement](../technician/receive-specimen.md)
- [Envoyer des prélèvements à une autre agence ou à un laboratoire de référence](../technician/transport-manifests.md)

### Questions fréquentes

**Qui enregistre l'arrivée du tube ?**

Le technicien, avec « Réceptionner ». Voir le guide lié.

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
