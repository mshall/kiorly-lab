---
guideId: lab.technician.worklist-result-entry
taskId: lab.result.enter
persona: technician
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /worklist
deepLink: /worklist
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Saisir les résultats dans la liste de travail et les transmettre vérifiés

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Saisir ou confirmer les résultats des prélèvements en traitement et terminer par la validation technique. Le guide s'arrête là : la validation médicale et la signature relèvent d'un signataire autorisé.

**À qui s'adresse ce guide:** Les technologues de laboratoire.

**Résultat:** Chaque résultat affiche « Validé techniquement » et passe dans la file de validation médicale du signataire.

## 2. Par où commencer

- **Chemin:** Laboratoire › Liste de travail
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Cette tâche est conçue pour un écran d'ordinateur. Sur téléphone, demandez à un collègue au poste de la terminer, ou ouvrez la même adresse sur un écran plus grand.

## 3. Avant de commencer

- Le prélèvement est en « En traitement ». Si la liste indique « Aucun échantillon en cours de traitement. Démarrez le traitement dans la réception des échantillons. », lancez d'abord le traitement dans « Réception des échantillons ».
- Un passage CQ conforme couvre l'instrument aujourd'hui. « Les résultats sont couverts par le dernier passage de contrôle qualité ; un blocage ouvert du contrôle qualité rend la validation et la libération impossibles. »
- Permissions requises: `results.read`, `results.enter`, `results.tech_validate`
- Interrupteurs à activer: `lab.module`

## 4. Étapes

1. Ouvrez « Liste de travail » dans le menu latéral.
2. Choisissez l'instrument sur lequel vous travaillez dans « Appareil ».
3. Choisissez votre section de paillasse, si vous n'en faites qu'une dans « Section ».
4. Sélectionnez « À saisir ». Affiche seulement les prélèvements en attente d'une valeur. « À confirmer » et « À valider » montrent les autres files.
5. Saisissez la valeur lue sur l'instrument ou le ticket, dans la bonne ligne d'analyte dans le champ « Valeur ».
6. Sélectionnez « Saisir ».

## 5. Quand votre écran est différent

- **Si un résultat manuel attend sa seconde saisie et vous avez la permission results.second_entry** (après l'étape 6): Saisissez la même valeur de nouveau, saisie par une autre personne dans le champ « Ressaisir la valeur ». La seconde personne se connecte avec son propre compte. Appuyez ensuite sur « Confirmer ».
- **Si vous avez la permission results.tech_validate** (après l'étape 6): Sélectionnez « Validation technique ».
- **Si vous avez la permission results.rerun** (après l'étape 6): Sélectionnez « Nouvelle analyse ». À utiliser seulement si une valeur doit être mesurée de nouveau. Indiquez le motif dans « Motif ».
- **Si un résultat n'a pas passé le contrôle delta** (après l'étape 6): Vérifiez « Examiner le contrôle de variation » : un lien « Examiner le contrôle de variation » signifie que la valeur a beaucoup changé par rapport au résultat précédent du patient ; il mène à l'écran de validation.
- **Si un blocage CQ est ouvert:** Tant qu'un blocage CQ est ouvert pour l'analyte, la validation et la diffusion sont impossibles. Arrêtez-vous et prévenez le superviseur ; voir le guide des contrôles qualité.
- **Si l'analyte prend une liste de valeurs permises:** Pour les analytes à valeurs permises, le champ est une liste : choisissez la valeur, ne saisissez pas de texte libre.
- **Si les interfaces d'automates sont activées:** Quand les interfaces d'automates sont activées, les résultats arrivent seuls. Le bouton « Lancer sur l’automate simulé » sert uniquement à s'entraîner avec des valeurs simulées.
- **Si vue en lecture seule:** Sans la permission de saisie, les lignes n'ont pas de champ de valeur. Vous ne pouvez que lire la liste de travail.

## 6. Comment savoir que c'est réussi

- La valeur apparaît avec son indicateur et un badge de statut. Un résultat manuel affiche « En attente de la seconde saisie » jusqu'à confirmation par la seconde personne.
- Après la validation, un message indique combien de résultats ont été validés et la ligne affiche « Validé techniquement ».

## 7. Corriger, annuler ou revenir en arrière

- Une valeur erronée non encore diffusée ne se modifie pas : utilisez « Nouvelle analyse » avec un motif, et le premier résultat est renvoyé. Les résultats diffusés sont corrigés par un signataire, pas relancés.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « Une personne différente doit confirmer la saisie. »
  - **Cause probable:** La même personne a saisi la première et la seconde valeur.
  - **Prochaine étape sûre:** Demandez à un collègue de se connecter et de ressaisir la valeur.
- **Ce que vous voyez:** « La valeur ressaisie ne correspond pas. Vérifiez la source. »
  - **Cause probable:** La seconde valeur diffère de la première.
  - **Prochaine étape sûre:** Vérifiez le ticket de l'instrument et ressaisissez ; ne recopiez pas la première valeur.
- **Ce que vous voyez:** « Scan and start processing the specimen first. »
  - **Cause probable:** Le prélèvement n'est pas en traitement.
  - **Prochaine étape sûre:** Allez dans « Réception des échantillons », scannez et lancez le traitement.
- **Ce que vous voyez:** « Cette valeur ne fait pas partie de l’échelle de l’analyte »
  - **Cause probable:** La valeur n'est pas dans la liste de l'analyte.
  - **Prochaine étape sûre:** Choisissez l'une des valeurs proposées.
- **Ce que vous voyez:** « Un blocage du contrôle qualité est ouvert pour cet analyte et cet appareil. »
  - **Cause probable:** Un blocage de contrôle qualité est ouvert pour cet analyte et cet instrument.
  - **Prochaine étape sûre:** Arrêtez de valider. Prévenez le superviseur ; seule une personne habilitée peut le lever après un passage conforme.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Enregistrer un passage de contrôle qualité et lire son résultat](../technician/quality-checks.md)
- [Relire les résultats et les valider médicalement](../approver/review-validation.md)
- [Réceptionner un prélèvement et lancer son traitement](../technician/receive-specimen.md)

### Questions fréquentes

**Pourquoi ne puis-je pas valider tout de suite un résultat manuel ?**

Les saisies manuelles exigent qu'une seconde personne ressaisisse la valeur (double contrôle) avant la validation technique.

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
