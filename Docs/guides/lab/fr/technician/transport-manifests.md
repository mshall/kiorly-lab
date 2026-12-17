---
guideId: lab.technician.transport-manifests
taskId: lab.manifest.manage
persona: technician
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /storage
deepLink: /storage
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Envoyer des prélèvements à une autre agence ou à un laboratoire de référence

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Créer un manifeste de transport avec les prélèvements stockés, l'expédier, le suivre et enregistrer ce qui est arrivé.

**À qui s'adresse ce guide:** Les technologues et superviseurs qui gèrent les manifestes.

**Résultat:** Le manifeste passe de « Brouillon » à « Expédié » puis, à destination, à « Reçu ». Tout manque est signalé.

## 2. Par où commencer

- **Chemin:** Laboratoire › Stockage et transport
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Sur un écran étroit, ouvrez le bouton de menu en haut à gauche pour afficher le menu latéral.

## 3. Avant de commencer

- Les prélèvements sont stockés (« Stocké »).
- Vous connaissez le coursier et la destination.
- Permissions requises: `specimens.read`, `manifests.manage`

## 4. Étapes

1. Ouvrez « Stockage et transport » dans le menu latéral.
2. Sélectionnez « Transport ».
3. Sélectionnez « Nouveau manifeste ».
4. Choisissez « Entre sites » ou « Sous-traitance » dans « Type ».
5. Saisissez le nom du coursier dans le champ « Coursier ».
6. Cochez « Specimens ». Cochez chaque prélèvement stocké à expédier. Un prélèvement déjà sur un manifeste ouvert ne peut pas être ajouté.
7. Sélectionnez « Enregistrer ».
8. Sélectionnez « Expédier ».

## 5. Quand votre écran est différent

- **Si le type du manifeste est Entre agences** (après l'étape 4): Choisissez l'agence de destination dans « Site de destination ».
- **Si le type du manifeste est Envoi externe** (après l'étape 4): Saisissez le nom du laboratoire de référence dans le champ « Laboratoire de référence / destination ».
- **Si le manifeste est expédié ou en transit** (après l'étape 8): Sélectionnez « Événement de suivi ». Choisissez « Pris en charge », « En transit », « Retardé », « Livré » ou « Note ».
- **Si le manifeste est expédié ou en transit** (après l'étape 8): Scannez chaque code-barres arrivé, un par ligne, puis appuyez sur « Réceptionner » dans le champ « Codes-barres scannés », ou saisissez-le.
- **Si le manifeste est encore un brouillon:** Un manifeste brouillon peut encore être annulé avec « Annuler » avant l'expédition.
- **Si vous n'avez pas la permission manifests.manage:** Sans la permission des manifestes, vous lisez l'onglet « Transport » mais les boutons n'apparaissent pas.
- **Si hors connexion:** Pas de mode hors connexion. Imprimez ou notez la liste des prélèvements avant le départ du coursier et saisissez le manifeste une fois en ligne.

## 6. Comment savoir que c'est réussi

- Le manifeste apparaît dans le tableau avec son numéro et le statut « Expédié ».
- Une ligne de suivi s'ajoute pour chaque événement enregistré.

## 7. Corriger, annuler ou revenir en arrière

- Seul un manifeste « Brouillon » peut être annulé, avec « Annuler ». Après l'expédition, enregistrez « Retardé » ou « Note » et prévenez le superviseur.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « Saisissez d’abord le coursier »
  - **Cause probable:** Le champ coursier est vide.
  - **Prochaine étape sûre:** Saisissez le nom du coursier, puis enregistrez.
- **Ce que vous voyez:** « A specimen is already on an open manifest »
  - **Cause probable:** Un prélèvement choisi est déjà sur un manifeste ouvert.
  - **Prochaine étape sûre:** Décochez-le, ou terminez d'abord l'autre manifeste.
- **Ce que vous voyez:** « Un code-barres scanné ne figure pas sur ce manifeste »
  - **Cause probable:** Un code-barres scanné n'est pas sur ce manifeste.
  - **Prochaine étape sûre:** Retirez-le de la liste et vérifiez le tube ; ne le réceptionnez pas ici.
- **Ce que vous voyez:** « Choisissez un autre site de destination »
  - **Cause probable:** L'agence de destination est la même que l'expéditeur.
  - **Prochaine étape sûre:** Choisissez une autre destination.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Remettre un prélèvement pour son transport](../collector/transport.md)
- [Réceptionner un prélèvement et lancer son traitement](../technician/receive-specimen.md)

### Questions fréquentes

**Faut-il un manifeste pour un tube vers un autre poste du même laboratoire ?**

Non. Utilisez « Démarrer le transport » dans le panneau du prélèvement.

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
