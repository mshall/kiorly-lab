---
guideId: lab.collector.collection-in-lab
taskId: lab.specimen.collect
persona: collector
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /accessioning
deepLink: /accessioning
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Identifier le patient et prélever un échantillon au laboratoire

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Faire correspondre le tube à la commande par son étiquette, puis marquer le prélèvement comme effectué.

**À qui s'adresse ce guide:** Les préleveurs et collecteurs travaillant au laboratoire.

**Résultat:** Le statut du prélèvement devient collecté et une ligne s'ajoute à la chaîne de custodie.

## 2. Par où commencer

- **Chemin:** Laboratoire › Réception des échantillons
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Sur un écran étroit, ouvrez le bouton de menu en haut à gauche pour afficher le menu latéral.

## 3. Avant de commencer

- La commande existe et ses étiquettes sont imprimées.
- Deux identifiants du patient sont vérifiés sur la commande.
- Permissions requises: `specimens.read`, `specimens.collect`

## 4. Étapes

1. Ouvrez « Réception des échantillons » dans le menu latéral.
2. Scannez le code-barres de l'étiquette du tube, ou saisissez le numéro d'accession dans le champ « Scannez ou saisissez un code-barres », ou saisissez-le.
3. Sélectionnez « Ouvrir ».
4. Scannez l'étiquette du tube que vous tenez ; elle doit correspondre au prélèvement affiché dans le champ « Scanner l’étiquette de l’échantillon », ou saisissez-le.
5. Saisissez la température en °C si votre procédure l'exige dans le champ « Température (°C) ».
6. Sélectionnez « Marquer comme prélevé ».

## 5. Quand votre écran est différent

- **Si la commande indique que l'identité n'est pas vérifiée et vous avez la permission orders.create** (après l'étape 3): Sélectionnez « Enregistrer la vérification ». Ouvrez d'abord la commande et cochez deux identifiants que vous avez comparés avec le patient.
- **Si vous avez la permission specimens.label** (après l'étape 6): Sélectionnez « Imprimer l’étiquette ». Seulement si l'étiquette est abîmée ou manquante.
- **Si la commande indique que l'identité n'est pas vérifiée et vous n'avez pas la permission orders.create:** Si le panneau affiche « Vérifiez deux éléments d’identité du patient sur la demande avant le prélèvement. » et que vous ne pouvez pas vérifier l'identité vous-même, arrêtez-vous ici et passez le patient à un collègue habilité. Ne prélevez pas avant la vérification de deux identifiants.
- **Si hors connexion:** L'écran d'accessionnement n'a pas de mode hors connexion. Si la connexion tombe, gardez le tube avec le bon de commande et reprenez à l'étape 1 au retour. Rien n'est enregistré avant d'appuyer sur « Marquer comme prélevé ».
- **Si vous n'avez pas la permission specimens.collect:** Sans la permission de prélèvement, le bouton « Marquer comme prélevé » n'apparaît pas.

## 6. Comment savoir que c'est réussi

- Le panneau du prélèvement affiche le statut « Prélevé » ou l'événement « Prélevé » dans « Chaîne de traçabilité ».
- Les boutons suivants disponibles sont « Démarrer le transport » ou « Réceptionner ».

## 7. Corriger, annuler ou revenir en arrière

- La chaîne de custodie est en ajout seul et ne peut pas être modifiée (« La chaîne de traçabilité est en ajout seul et ne peut pas être modifiée. »). Vous ne pouvez pas annuler un prélèvement.
- Si le tube est erroné ou inutilisable, prévenez le technicien : il le rejette avec un motif et un nouveau prélèvement est demandé.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « L’étiquette scannée ne correspond pas à cet échantillon. Le traitement est bloqué. »
  - **Cause probable:** Le code-barres scanné n'appartient pas à ce prélèvement.
  - **Prochaine étape sûre:** Arrêtez. Le mauvais scan est consigné. Comparez le tube avec la commande et le nom du patient avant de rescanner.
- **Ce que vous voyez:** « Vérifiez d’abord deux éléments d’identité du patient. »
  - **Cause probable:** L'identité n'a pas été vérifiée sur la commande.
  - **Prochaine étape sûre:** Vérifiez deux identifiants avec le patient, ou passez la main à une personne qui peut l'enregistrer.
- **Ce que vous voyez:** « Ajoutez le sexe et la date de naissance du patient à son dossier avant de prélever l’échantillon. »
  - **Cause probable:** Le dossier du patient n'a ni sexe ni date de naissance.
  - **Prochaine étape sûre:** Demandez à l'accueil de compléter le dossier, puis continuez.
- **Ce que vous voyez:** « That step is not allowed from the current specimen state. »
  - **Cause probable:** Le prélèvement a déjà dépassé cette étape.
  - **Prochaine étape sûre:** Actualisez le panneau et lisez son statut avant toute autre action.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Remettre un prélèvement pour son transport](../collector/transport.md)
- [Imprimer et réimprimer les étiquettes de prélèvement](../reception/labels-reprints.md)
- [Prélever au domicile du patient avec l'application collecteur](../collector/home-collection-route.md)
- [Réceptionner un prélèvement et lancer son traitement](../technician/receive-specimen.md)

### Questions fréquentes

**Dois-je saisir la température à chaque fois ?**

Seulement si la procédure de votre laboratoire l'exige. Le champ est facultatif à l'écran.

**Dernière vérification:** 4c12c28 · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
