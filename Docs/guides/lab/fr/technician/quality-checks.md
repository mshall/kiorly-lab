---
guideId: lab.technician.quality-checks
taskId: lab.qc.run
persona: technician
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /qc
deepLink: /qc
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Enregistrer un passage de contrôle qualité et lire son résultat

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Enregistrer la valeur de contrôle d'un instrument et voir si elle est conforme, en alerte ou rejetée. Lever un blocage est une étape distincte pour une personne habilitée.

**À qui s'adresse ce guide:** Les technologues qui passent les contrôles. Superviseurs et signataires peuvent aussi lever les blocages.

**Résultat:** Le passage est enregistré avec son résultat et, en cas d'échec, un blocage s'ouvre : aucun résultat ne peut être validé ou diffusé dessous.

## 2. Par où commencer

- **Chemin:** Qualité et stock › Contrôle qualité
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Cette tâche est conçue pour un écran d'ordinateur. Sur téléphone, demandez à un collègue au poste de la terminer, ou ouvrez la même adresse sur un écran plus grand.

## 3. Avant de commencer

- Vous avez passé le contrôle sur l'instrument et avez la valeur.
- Permissions requises: `qc.read`, `qc.run`

## 4. Étapes

1. Ouvrez « Contrôle qualité » dans le menu latéral.
2. Sélectionnez « Levey-Jennings ».
3. Choisissez l'instrument qui a passé le contrôle dans « Appareil ».
4. Choisissez le matériau de contrôle et le niveau passés dans « Matériau de contrôle ».
5. Saisissez la valeur du contrôle lue sur l'instrument dans le champ « Valeur ».
6. Sélectionnez « Enregistrer un contrôle qualité ».
7. Vérifiez « Blocages du contrôle qualité » : la carte de résultat : « QC passed », « QC warning » ou « QC rejected ». Après un échec, un blocage s'ouvre et les résultats non diffusés repartent en nouvelle passe.

## 5. Quand votre écran est différent

- **Si vous avez la permission qc.clear_block** (après l'étape 7): Sélectionnez « Lever le blocage ».
- **Si vous avez la permission qc.clear_block** (après l'étape 7): Choisissez un passage conforme plus récent pour le même instrument et analyte dans « Passage de levée (conforme) ».
- **Si vous avez la permission qc.clear_block** (après l'étape 7): Saisissez l'action corrective (10 caractères au moins) dans le champ « Action corrective ».
- **Si vous n'avez pas la permission qc.clear_block:** Vous enregistrez le passage et voyez les blocages, mais vous ne pouvez pas en lever un. Passez la main à un superviseur ou signataire habilité : indiquez l'instrument, l'analyte et la règle affichée. Le guide s'arrête là.
- **Si le dernier passage CQ a échoué:** Après un passage rejeté, ne validez pas les résultats de cet analyte sur cet instrument. « Un passage conforme documenté et une validation sont nécessaires pour lever un blocage. »
- **Si vue en lecture seule:** Sans la permission de passage, le champ valeur et « Enregistrer un contrôle qualité » sont masqués et vous ne pouvez que lire les graphiques.

## 6. Comment savoir que c'est réussi

- Une nouvelle ligne apparaît dans le tableau des passages avec l'heure, la valeur, le score z et le statut.
- Le graphique ajoute un point ; un passage rejeté rend la carte rouge et affiche la règle déclenchée.

## 7. Corriger, annuler ou revenir en arrière

- Un passage enregistré fait partie du dossier qualité permanent et ne peut pas être modifié ni supprimé. Si vous avez saisi une mauvaise valeur, prévenez le superviseur et repassez le contrôle.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « Ce lot de contrôle qualité est retiré »
  - **Cause probable:** Le lot de contrôle choisi est retiré.
  - **Prochaine étape sûre:** Choisissez le lot actuel dans « Matériau de contrôle ».
- **Ce que vous voyez:** « Le passage de levée n’est pas conforme. »
  - **Cause probable:** Le passage choisi pour lever le blocage n'est pas conforme.
  - **Prochaine étape sûre:** Enregistrez d'abord un nouveau passage, puis levez le blocage.
- **Ce que vous voyez:** « Documentez l’action corrective (10 caractères minimum). »
  - **Cause probable:** La note d'action corrective est trop courte.
  - **Prochaine étape sûre:** Écrivez au moins 10 caractères décrivant ce que vous avez fait.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Saisir les résultats dans la liste de travail et les transmettre vérifiés](../technician/worklist-result-entry.md)
- [Relire les résultats et les valider médicalement](../approver/review-validation.md)

### Questions fréquentes

**Les règles CQ affichées sont-elles définitives ?**

L'écran indique que le jeu de règles et la politique d'alerte attendent la validation du pathologiste. Suivez la procédure de votre laboratoire en attendant.

**Dernière vérification:** 4c12c28 · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
