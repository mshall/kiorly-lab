---
guideId: lab.approver.corrections-revocation
taskId: lab.report.revoke
persona: approver
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /revocations
deepLink: /revocations
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Retirer un rapport erroné et signer un rapport corrigé

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Demander la révocation d'un rapport signé avec un motif, la faire décider selon la règle de votre laboratoire, puis signer le rapport corrigé.

**À qui s'adresse ce guide:** Les signataires autorisés. La correction d'un résultat individuel n'a pas d'écran dans cette application ; ce guide couvre la correction au niveau du rapport qui existe.

**Résultat:** Le rapport erroné est marqué retiré : sa page de vérification publique l'affiche comme révoqué. Un rapport corrigé peut alors être signé.

## 2. Par où commencer

- **Chemin:** Laboratoire › Annulations de rapports
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Cette tâche est conçue pour un écran d'ordinateur. Sur téléphone, demandez à un collègue au poste de la terminer, ou ouvrez la même adresse sur un écran plus grand.

## 3. Avant de commencer

- Le rapport a été signé. « Un rapport signé n’est jamais supprimé. L’annulation le marque comme retiré : la page publique de vérification l’indique alors comme annulé, et un rapport corrigé peut être signé. »
- Permissions requises: `reports.read`, `reports.sign`

## 4. Étapes

1. Ouvrez « Annulations de rapports » dans le menu latéral.
2. Sélectionnez « Demander l’annulation ».
3. Saisissez le numéro de commande du rapport erroné, puis appuyez sur « Rechercher » dans le champ « Rechercher la demande ».
4. Choisissez la version du rapport à retirer dans « Rapport ».
5. Choisissez « Mauvais patient », « Mauvais document », « Erreur de saisie » ou « Autre » dans « Type de motif ».
6. Saisissez ce qui était erroné, en une phrase claire dans le champ « Motif ».
7. Sélectionnez « Demander l’annulation ». Appuyez-y de nouveau dans la fenêtre de confirmation (« Demander l’annulation de ce rapport ? »).

## 5. Quand votre écran est différent

- **Si la règle des deux personnes s'applique à la révocation** (après l'étape 7): Sélectionnez « Approuver ». C'est fait par un autre signataire, pas par celui qui a demandé. Confirmez ensuite avec « Approuver l’annulation ».
- **Si la règle des deux personnes s'applique à la révocation** (après l'étape 7): Sélectionnez « Refuser ». Utilisez-le si le rapport est en fait correct. Le rapport reste valide.
- **Si la révocation a été approuvée** (après l'étape 7): Sélectionnez « Signer le rapport ». Ouvrez « Libération des résultats » ou la page de la commande et signez le rapport corrigé comme nouvelle version.
- **Si la règle des deux personnes s'applique à la révocation:** « Règle des deux personnes : un signataire différent doit approuver chaque annulation. » La demande reste « En attente » jusqu'à la décision du second signataire ; vous verrez « Un signataire différent doit statuer » à côté de votre demande.
- **Si en attente de l'approbation d'une autre personne:** Tant qu'une demande est en attente, le rapport reste valide et visible. Ne dites pas au patient qu'il a été retiré.
- **Si vous n'avez pas la permission reports.sign:** Sans la permission de signature, la page est en lecture seule : vous voyez les demandes mais pas « Demander l’annulation ».

## 6. Comment savoir que c'est réussi

- Un message « Annulation demandée. » apparaît et la demande figure dans le tableau avec son statut.
- Après approbation : « Rapport annulé. »

## 7. Corriger, annuler ou revenir en arrière

- Avant de confirmer, appuyez sur « Annuler ». Après l'approbation du second signataire : « Le rapport est retiré et sa page publique de vérification l’indique comme annulé. Cette action est irréversible : un rapport corrigé doit être signé à la place. »

## 8. Problèmes fréquents

- **Ce que vous voyez:** « Une annulation est déjà demandée pour ce rapport. »
  - **Cause probable:** Une révocation est déjà en attente pour ce rapport.
  - **Prochaine étape sûre:** Ouvrez la demande existante dans le tableau au lieu d'en créer une autre.
- **Ce que vous voyez:** « Un signataire différent doit approuver cette action. »
  - **Cause probable:** La règle des deux personnes exige qu'un autre signataire décide.
  - **Prochaine étape sûre:** Demandez à un autre signataire d'ouvrir cette page et de décider.
- **Ce que vous voyez:** « Un motif est obligatoire. »
  - **Cause probable:** La zone du motif est vide.
  - **Prochaine étape sûre:** Écrivez le motif, puis confirmez.
- **Ce que vous voyez:** « Ce rapport est déjà annulé. »
  - **Cause probable:** Ce rapport est déjà retiré.
  - **Prochaine étape sûre:** Signez la version corrigée depuis la page de la commande.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Vérifier un rapport et le signer](../approver/authorize-sign.md)
- [Diffuser un rapport signé au patient](../approver/release-report.md)

### Questions fréquentes

**Le rapport erroné est-il supprimé ?**

« Un rapport signé n’est jamais supprimé. L’annulation le marque comme retiré : la page publique de vérification l’indique alors comme annulé, et un rapport corrigé peut être signé. »

**Dernière vérification:** 4c12c28 · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
