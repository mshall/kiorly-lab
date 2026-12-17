---
guideId: lab.approver.release-report
taskId: lab.report.release
persona: approver
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /release
deepLink: /release
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Diffuser un rapport signé au patient

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Prévisualiser le PDF signé et le diffuser sur les canaux acceptés par le patient.

**À qui s'adresse ce guide:** Les signataires et le personnel autorisé à diffuser.

**Résultat:** Le rapport est diffusé et les badges de canal apparaissent sur la commande.

## 2. Par où commencer

- **Chemin:** Laboratoire › Libération des résultats
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Cette tâche est conçue pour un écran d'ordinateur. Sur téléphone, demandez à un collègue au poste de la terminer, ou ouvrez la même adresse sur un écran plus grand.

## 3. Avant de commencer

- Le rapport est signé et figure dans « Signé, en attente de libération ».
- Le consentement pour au moins un canal est enregistré.
- Permissions requises: `reports.read`, `reports.release`

## 4. Étapes

1. Ouvrez « Libération des résultats » dans le menu latéral.
2. Vérifiez « Signé, en attente de libération » : repérez la commande ; les badges montrent les canaux consentis, ou « No consent ».
3. Sélectionnez « Libérer ».
4. Dans « Aperçu du rapport » : vérifiez l'aperçu PDF à gauche ; utilisez « Télécharger le PDF » pour en obtenir une copie.
5. Dans « Libérer le rapport » : cochez seulement les canaux nécessaires ; un canal grisé n'a pas de consentement.
6. Sélectionnez « Libérer ».

## 5. Quand votre écran est différent

- **Si pas (le patient a consenti à au moins un canal):** Avec « No consent », tous les canaux sont grisés et « Libérer » reste désactivé. Demandez à l'accueil d'enregistrer le consentement du patient sur la commande. La diffusion sans consentement est impossible.
- **Si la commande vient d'un laboratoire partenaire:** Pour une commande d'un laboratoire partenaire, le canal « Laboratoire expéditeur (orientation) » renvoie les résultats au laboratoire expéditeur.
- **Si vous n'avez pas la permission reports.release:** Sans la permission de diffusion, vous lisez la liste et téléchargez le PDF, mais « Libérer » est masqué.
- **Si hors connexion:** Pas de mode hors connexion. La diffusion exige que le serveur vérifie le consentement et écrive l'enregistrement de remise.

## 6. Comment savoir que c'est réussi

- Un message « Rapport libéré » apparaît et la ligne quitte la liste.

## 7. Corriger, annuler ou revenir en arrière

- Une diffusion ne peut pas être reprise. Utilisez le guide de révocation pour retirer un rapport erroné, puis signez une version corrigée.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « The patient has not consented to that channel. »
  - **Cause probable:** Le patient n'a pas accepté ce canal.
  - **Prochaine étape sûre:** Choisissez un canal actif ou demandez à l'accueil d'enregistrer le consentement.
- **Ce que vous voyez:** « L’aperçu du rapport n’a pas pu être chargé. »
  - **Cause probable:** Le PDF n'a pas pu être chargé.
  - **Prochaine étape sûre:** Fermez et rouvrez la fenêtre. Ne diffusez pas un rapport que vous n'avez pas pu prévisualiser.
- **Ce que vous voyez:** « Une version plus récente du rapport existe. »
  - **Cause probable:** Une version plus récente existe.
  - **Prochaine étape sûre:** Actualisez et diffusez la version la plus récente.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Vérifier un rapport et le signer](../approver/authorize-sign.md)
- [Diffuser un rapport signé et vérifier sa remise](../reception/delivery-status.md)
- [Retirer un rapport erroné et signer un rapport corrigé](../approver/corrections-revocation.md)

### Questions fréquentes

**Pourquoi un canal est-il grisé ?**

« Seuls les canaux acceptés par le patient peuvent être sélectionnés. »

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
