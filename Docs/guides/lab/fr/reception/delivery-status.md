---
guideId: lab.reception.delivery-status
taskId: lab.report.delivery
persona: reception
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

# Diffuser un rapport signé et vérifier sa remise

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Remettre un rapport signé au patient ou au médecin par un canal accepté par le patient, et voir quels canaux ont été utilisés.

**À qui s'adresse ce guide:** Le personnel d'accueil autorisé à diffuser. La signature relève d'un signataire autorisé, pas de cet écran.

**Résultat:** Le rapport est diffusé sur le canal choisi et le badge du canal apparaît sous la version du rapport.

## 2. Par où commencer

- **Chemin:** Laboratoire › Libération des résultats
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Sur un écran étroit, ouvrez le bouton de menu en haut à gauche pour afficher le menu latéral.

## 3. Avant de commencer

- Le rapport est déjà signé. Il figure dans « Signé, en attente de libération ».
- Le consentement du patient pour au moins un canal est enregistré sur la commande.
- Permissions requises: `reports.read`, `reports.release`

## 4. Étapes

1. Ouvrez « Libération des résultats » dans le menu latéral.
2. Vérifiez « Signé, en attente de libération » : repérez le numéro de commande ; les badges dessous indiquent les canaux acceptés par le patient.
3. Sélectionnez « Libérer ». Seuls les canaux acceptés par le patient peuvent être cochés.
4. Dans « Libérer le rapport » : cochez le canal à utiliser, par exemple « Rapport imprimé ».
5. Sélectionnez « Libérer ».

## 5. Quand votre écran est différent

- **Si vous avez la permission reports.deliver** (après l'étape 5): Vérifiez « Rapports » : ouvrez la commande depuis son numéro pour voir les versions du rapport et les badges de canal.
- **Si vous avez la permission reports.deliver** (après l'étape 5): Sélectionnez « Envoyer le lien ». Choisissez « Patient » ou « Médecin prescripteur », puis appuyez sur « Envoyer ». Seul un lien sécurisé est envoyé, jamais les valeurs des résultats.
- **Si pas (le patient a consenti à au moins un canal):** Un badge « No consent » signifie qu'aucun canal n'est utilisable. Ouvrez la commande, cochez les canaux acceptés par le patient sous « Result-sharing consent », appuyez sur « Enregistrer », puis revenez. Ne cochez pas à la place du patient sans lui demander.
- **Si la commande vient d'un laboratoire partenaire:** Pour une commande adressée par un laboratoire partenaire, le canal « Laboratoire expéditeur (orientation) » est disponible et renvoie les résultats au laboratoire expéditeur.
- **Si vous n'avez pas la permission reports.release:** Vous voyez la file mais le bouton « Libérer » est masqué. Demandez à un collègue autorisé à diffuser.

## 6. Comment savoir que c'est réussi

- Un message « Rapport libéré » apparaît et la commande quitte la liste d'attente.
- Sur la page de la commande, sous « Rapports », le badge du canal s'affiche à côté de la dernière version.

## 7. Corriger, annuler ou revenir en arrière

- L'accueil ne peut pas reprendre un rapport diffusé. S'il est parti à la mauvaise personne ou contient une erreur, prévenez un signataire : il peut demander une révocation (voir le guide lié) et signer une version corrigée.
- Un message en échec peut être renvoyé avec « Envoyer le lien ».

## 8. Problèmes fréquents

- **Ce que vous voyez:** « The patient has not consented to that channel. »
  - **Cause probable:** Le patient n'a pas accepté ce canal.
  - **Prochaine étape sûre:** Choisissez un canal actif, ou enregistrez d'abord le consentement du patient sur la commande.
- **Ce que vous voyez:** « Une version plus récente du rapport existe. »
  - **Cause probable:** Une version plus récente du rapport existe.
  - **Prochaine étape sûre:** Actualisez et ne diffusez que la version la plus récente.
- **Ce que vous voyez:** « La demande n’a pas de prescripteur dans l’annuaire »
  - **Cause probable:** « Médecin prescripteur » a été choisi mais la commande n'a pas de prescripteur dans l'annuaire.
  - **Prochaine étape sûre:** Choisissez « Patient » ou modifiez la commande pour ajouter le prescripteur.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Diffuser un rapport signé au patient](../approver/release-report.md)
- [Enregistrer une nouvelle commande d'analyses](../reception/order-intake.md)

### Questions fréquentes

**Puis-je envoyer les valeurs des résultats par message ?**

Non. Le message ne contient qu'un lien sécurisé vers le rapport.

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
