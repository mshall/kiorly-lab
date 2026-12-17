---
guideId: lab.approver.authorize-sign
taskId: lab.report.sign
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

# Vérifier un rapport et le signer

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Relire le récapitulatif d'une commande entièrement validée et signer le rapport du laboratoire.

**À qui s'adresse ce guide:** Les signataires autorisés dont la licence est valide.

**Résultat:** Le rapport existe en version signée et passe dans « Signé, en attente de libération ».

## 2. Par où commencer

- **Chemin:** Laboratoire › Libération des résultats
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Cette tâche est conçue pour un écran d'ordinateur. Sur téléphone, demandez à un collègue au poste de la terminer, ou ouvrez la même adresse sur un écran plus grand.

## 3. Avant de commencer

- Chaque résultat de la commande est validé médicalement et couvert par le contrôle qualité. « Un rapport ne peut être signé que lorsque chaque résultat est validé, couvert par un contrôle qualité conforme et signé par un signataire autorisé. Chaque canal exige le consentement du patient. »
- Permissions requises: `reports.read`, `reports.sign`

## 4. Étapes

1. Ouvrez « Libération des résultats » dans le menu latéral.
2. Vérifiez « Prêt à signer » : repérez la commande ; seules les commandes dont tous les résultats sont validés et couverts par un CQ conforme sont listées.
3. Sélectionnez « Signer le rapport ».
4. Dans « Signer le rapport » : lisez le récapitulatif : nombre de résultats, valeurs anormales et critiques, puis chaque analyte avec sa valeur.
5. Sélectionnez « Signer le rapport ». Cette action signe avec votre nom et votre licence (« Signature en tant que … »).

## 5. Quand votre écran est différent

- **Si vous n'avez pas la permission reports.sign:** Sans la permission de signature, la ligne affiche le badge « Réservé aux signataires » à la place du bouton.
- **Si la commande indique des éléments à terminer avant la signature:** Un avertissement indique combien d'éléments doivent être terminés avant la signature (« … élément(s) doivent être complétés avant la signature. »). Ouvrez la commande, terminez-les, puis signez.
- **Si un résultat est critique:** Si un résultat est critique, le récapitulatif le compte. L'acquittement des valeurs critiques se fait dans « Critical values » ; la signature ne le remplace pas.
- **Si hors connexion:** Pas de mode hors connexion : une signature exige que le serveur vérifie la licence et le contrôle qualité. Réessayez une fois connecté.

## 6. Comment savoir que c'est réussi

- Un message « Rapport signé » apparaît.
- La page de la commande liste la version avec l'heure de signature sous « Rapports ».

## 7. Corriger, annuler ou revenir en arrière

- Un rapport signé n'est jamais supprimé. S'il faut le retirer, utilisez le guide de révocation ; un rapport corrigé peut ensuite être signé comme nouvelle version.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « Tous les résultats ne sont pas encore validés. »
  - **Cause probable:** Tous les résultats ne sont pas encore validés.
  - **Prochaine étape sûre:** Ouvrez la commande et voyez quels éléments restent.
- **Ce que vous voyez:** « La couverture du contrôle qualité est absente, non conforme ou trop ancienne. »
  - **Cause probable:** La couverture CQ est absente, en échec ou trop ancienne.
  - **Prochaine étape sûre:** Demandez au technologue d'enregistrer un passage de contrôle conforme.
- **Ce que vous voyez:** « Seul un signataire disposant d’une autorisation d’exercer en cours de validité peut effectuer cette action. »
  - **Cause probable:** Votre licence de signataire est absente ou expirée.
  - **Prochaine étape sûre:** Demandez au propriétaire du laboratoire de la mettre à jour dans les paramètres du personnel.
- **Ce que vous voyez:** « L’authentification multifacteur est requise pour votre rôle. »
  - **Cause probable:** Votre rôle exige un second facteur de connexion.
  - **Prochaine étape sûre:** Terminez la vérification supplémentaire, puis signez de nouveau.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Relire les résultats et les valider médicalement](../approver/review-validation.md)
- [Diffuser un rapport signé au patient](../approver/release-report.md)
- [Retirer un rapport erroné et signer un rapport corrigé](../approver/corrections-revocation.md)

### Questions fréquentes

**Puis-je signer à la place d'un autre signataire ?**

Non. La signature est enregistrée avec le nom et la licence de la personne connectée.

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
