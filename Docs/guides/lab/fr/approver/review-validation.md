---
guideId: lab.approver.review-validation
taskId: lab.result.medical-validate
persona: approver
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /validation
deepLink: /validation
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Relire les résultats et les valider médicalement

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Relire les résultats validés techniquement et leur donner la validation médicale, étape qui précède la signature.

**À qui s'adresse ce guide:** Les signataires autorisés dont la licence est valide.

**Résultat:** Les résultats affichent « Validé » et la commande devient prête à signer.

## 2. Par où commencer

- **Chemin:** Laboratoire › Validation
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Cette tâche est conçue pour un écran d'ordinateur. Sur téléphone, demandez à un collègue au poste de la terminer, ou ouvrez la même adresse sur un écran plus grand.

## 3. Avant de commencer

- Les résultats sont validés techniquement et apparaissent dans l'onglet « Validation médicale ».
- Votre numéro de licence est enregistré et n'est pas expiré.
- Permissions requises: `results.read`, `results.medical_validate`

## 4. Étapes

1. Ouvrez « Validation » dans le menu latéral.
2. Sélectionnez « Validation médicale ».
3. Vérifiez « Validation médicale » : les lignes montrent la commande, le patient, l'analyte, la valeur avec son indicateur, la plage de référence et le badge de source ; une ligne rouge est critique.
4. Cochez « N sur … sélectionné(s) ». Cochez les cases des résultats que vous avez relus, ou la case du haut pour tout sélectionner.
5. Sélectionnez « Valider médicalement (N) ».

## 5. Quand votre écran est différent

- **Si vous êtes plutôt sur la page de la commande** (après l'étape 5): Sélectionnez « Validation médicale ». Alternative : ouvrez la commande depuis son numéro et utilisez ce bouton pour valider d'un coup tous ses résultats validés techniquement.
- **Si vous n'avez pas la permission results.medical_validate:** Sans la permission de signataire, la page affiche « La validation médicale exige un signataire autorisé dont le numéro d’autorisation d’exercer est enregistré. » et aucun bouton de validation.
- **Si un blocage CQ est ouvert:** Les résultats sous un blocage CQ ouvert ne peuvent pas être validés. Ouvrez « Contrôle qualité », lisez le blocage et demandez à la personne habilitée à le lever. « Un passage conforme documenté et une validation sont nécessaires pour lever un blocage. »
- **Si un résultat est critique:** Une valeur critique est signalée en en-tête (« … critical value(s) in this queue »). Son acquittement est une action distincte dans « Critical values ».
- **Si en attente de l'approbation d'une autre personne:** Un résultat manuel sans seconde saisie affiche « En attente de la seconde saisie » ; il ne peut pas être sélectionné avant la confirmation d'une seconde personne.

## 6. Comment savoir que c'est réussi

- Un message indique combien de résultats ont été validés et combien refusés (« … validé(s), … refusé(s) »).
- La liste n'affiche plus les lignes validées.

## 7. Corriger, annuler ou revenir en arrière

- La validation médicale ne peut pas être annulée depuis cet écran. Si un résultat validé est faux, prévenez le technologue et ne signez pas : la correction suit la procédure du laboratoire.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « Seul un signataire disposant d’une autorisation d’exercer en cours de validité peut effectuer cette action. »
  - **Cause probable:** Votre licence de signataire est absente ou expirée.
  - **Prochaine étape sûre:** Demandez au propriétaire du laboratoire d'enregistrer la licence renouvelée dans les paramètres du personnel. Ne validez pas avec le compte d'un autre.
- **Ce que vous voyez:** « Le contrôle qualité bloque ce rapport. »
  - **Cause probable:** Le contrôle qualité bloque ces résultats.
  - **Prochaine étape sûre:** Attendez que le blocage soit levé par un passage conforme.
- **Ce que vous voyez:** « Forte variation par rapport au résultat précédent : examinez et prenez acte. »
  - **Cause probable:** Un grand écart par rapport au résultat précédent n'a pas encore été relu par le technologue.
  - **Prochaine étape sûre:** Renvoyez-le au technologue pour relecture et acquittement.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Saisir les résultats dans la liste de travail et les transmettre vérifiés](../technician/worklist-result-entry.md)
- [Vérifier un rapport et le signer](../approver/authorize-sign.md)
- [Diffuser un rapport signé au patient](../approver/release-report.md)

### Questions fréquentes

**Puis-je valider une partie de la commande ?**

Oui. Cochez seulement les résultats relus. La commande ne peut pas être signée tant que chaque résultat n'est pas validé.

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
