---
guideId: lab.reception.order-intake
taskId: lab.order.create
persona: reception
product: lab
locale: fr
dir: ltr
riskTier: standard
reviewStatus: MACHINE_DRAFT
route: /orders/new
deepLink: /orders/new
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Enregistrer une nouvelle commande d'analyses

> Brouillon automatique : pas encore relu par un locuteur natif.

## 1. Ce que vous allez faire

Enregistrer un patient, confirmer son identité, choisir les tests et les canaux de consentement, puis créer la commande.

**À qui s'adresse ce guide:** Le personnel d'accueil autorisé à créer des commandes.

**Résultat:** La page de la commande s'ouvre avec le numéro de commande et une barre de progression. La commande est prête pour le prélèvement.

## 2. Par où commencer

- **Chemin:** Accueil › Demandes › Nouvelle demande
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Sur un écran étroit, ouvrez le bouton de menu en haut à gauche pour afficher le menu latéral.

## 3. Avant de commencer

- Vous êtes connecté et vous voyez « Demandes » dans le menu latéral.
- Le patient est présent avec une pièce d'identité ou son téléphone.
- Permissions requises: `orders.create`, `patients.read`
- Interrupteurs à activer: `lab.module`

## 4. Étapes

1. Ouvrez « Demandes » dans le menu latéral.
2. Sélectionnez « Nouvelle demande ».
3. Saisissez le nom, le téléphone ou les 4 derniers chiffres de la pièce d'identité du patient dans le champ « Rechercher un patient existant ».
4. Cochez « Éléments d’identité vérifiés avec le patient ». Cochez au moins deux cases (« Date de naissance », « Téléphone », « Numéro d’identité nationale ») après avoir comparé chacune avec le patient en face de vous.
5. Saisissez le nom ou le code du test dans le champ « Rechercher ».
6. Cochez « Analyses ». Cochez chaque test dont le patient a besoin. Les forfaits figurent sous « Forfaits ».
7. Choisissez « Sans rendez-vous » ou « Médecin prescripteur » dans « Origine ».
8. Choisissez ROUTINE, URGENT ou STAT (affichés tels quels) dans « Priorité ».
9. Cochez « Result-sharing consent ». Cochez uniquement les canaux acceptés par le patient (par exemple « Rapport imprimé »). Les résultats ne sont diffusés que par ces canaux.
10. Sélectionnez « Créer la demande ».

## 5. Quand votre écran est différent

- **Si vous avez choisi un patient existant** (après l'étape 3): Choisissez la personne correspondante dans la liste dans « Patient ».
- **Si vous enregistrez un nouveau patient et vous avez la permission patients.write** (après l'étape 3): Saisissez le nom complet du patient dans le champ « Nom complet ».
- **Si vous enregistrez un nouveau patient et vous avez la permission patients.write** (après l'étape 3): Saisissez la date de naissance dans le champ « Date de naissance ».
- **Si vous enregistrez un nouveau patient et vous avez la permission patients.write** (après l'étape 3): Choisissez « Féminin » ou « Masculin » selon le dossier du patient dans « Sexe ».
- **Si vous enregistrez un nouveau patient et vous avez la permission patients.write** (après l'étape 3): Saisissez le numéro de téléphone du patient dans le champ « Téléphone ».
- **Si vous enregistrez un nouveau patient et vous avez la permission patients.write** (après l'étape 3): Saisissez le numéro d'identité nationale si le patient en a un dans le champ « Numéro d’identité nationale ».
- **Si un test choisi exige le jeûne** (après l'étape 6): Cochez « Jeûne confirmé par le patient ».
- **Si vous avez la permission referrers.read** (après l'étape 7): Choisissez le médecin prescripteur dans l'annuaire dans « Prescripteur ».
- **Si l'interrupteur est activé : lab.home_collection et votre forfait inclut home_collection** (après l'étape 9): Cochez « Prélèvement à domicile ». Choisissez ensuite la date dans « Date de prélèvement », un créneau, puis saisissez l'adresse de la visite dans « Adresse ».
- **Si vous n'avez pas la permission orders.create:** Sans cette permission, la liste « Demandes » s'ouvre en lecture seule et le bouton « Nouvelle demande » n'apparaît pas. Demandez au propriétaire du laboratoire ; n'utilisez pas le compte d'un autre.
- **Si l'interrupteur est désactivé : lab.module:** Lorsque le module du laboratoire est désactivé, un badge d'avertissement (« Le module Laboratoire est DÉSACTIVÉ : aucune nouvelle demande ») s'affiche dans la barre supérieure et les nouvelles commandes sont refusées.
- **Si hors connexion:** La saisie des commandes n'a pas de mode hors connexion. Attendez la connexion, puis appuyez sur « Créer la demande ». Rien n'est enregistré avant.

## 6. Comment savoir que c'est réussi

- La page de la commande s'ouvre et affiche le numéro de commande et le nom du patient.
- La barre de progression indique « Demandée » comme terminé.

## 7. Corriger, annuler ou revenir en arrière

- Avant d'appuyer sur « Créer la demande », modifiez un champ ou utilisez « Changer » pour choisir un autre patient.
- Après la création, ouvrez la commande et utilisez « Annuler la demande » (permission d'annulation requise). Un motif est enregistré. Une commande dont le travail a commencé ne peut pas être annulée.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « Vérifiez d’abord deux éléments d’identité du patient. »
  - **Cause probable:** Moins de deux identifiants sont cochés, ou le dossier n'a pas de second identifiant.
  - **Prochaine étape sûre:** Ajoutez l'information manquante au dossier, comparez-la avec le patient, puis cochez deux cases.
- **Ce que vous voyez:** « Certains codes d’analyse ne figurent pas dans votre catalogue. »
  - **Cause probable:** Un code de test n'est pas dans le catalogue du laboratoire.
  - **Prochaine étape sûre:** Retirez-le et choisissez le test dans la liste. Ne retapez pas les codes.
- **Ce que vous voyez:** « Cette demande peut faire doublon avec une autre demande du même patient. Confirmez qu’il ne s’agit pas d’un doublon. »
  - **Cause probable:** Le même patient a déjà une commande très proche.
  - **Prochaine étape sûre:** Ouvrez la commande existante depuis « Demandes » et vérifiez-la d'abord. N'en créez une nouvelle que s'il s'agit vraiment d'une nouvelle demande.
- **Ce que vous voyez:** « Cette fonctionnalité est désactivée pour votre laboratoire. »
  - **Cause probable:** Le laboratoire a désactivé cette capacité.
  - **Prochaine étape sûre:** Demandez au propriétaire du laboratoire si elle doit être activée. En attendant, utilisez le circuit habituel dans le laboratoire.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.
- **Ce que vous voyez:** « Votre session a pris fin après une période d’inactivité. Reconnectez-vous. »
  - **Cause probable:** La session s'est terminée après une période d'inactivité.
  - **Prochaine étape sûre:** Reconnectez-vous, puis vérifiez si votre dernière action a été enregistrée avant de la répéter.

## 9. Guides liés

- [Imprimer et réimprimer les étiquettes de prélèvement](../reception/labels-reprints.md)
- [Identifier le patient et prélever un échantillon au laboratoire](../collector/collection-in-lab.md)
- [Diffuser un rapport signé et vérifier sa remise](../reception/delivery-status.md)

### Questions fréquentes

**Le patient n'a pas de numéro d'identité. Puis-je quand même créer la commande ?**

Oui, si deux autres identifiants (par exemple date de naissance et téléphone) figurent au dossier et que vous les avez vérifiés.

**Dernière vérification:** 4c12c28 · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
