---
guideId: lab.collector.home-collection-route
taskId: lab.homecollection.perform
persona: collector
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /phleb
deepLink: /phleb
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Prélever au domicile du patient avec l'application collecteur

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Suivre la tournée du jour, vous enregistrer à la visite, vérifier le patient, scanner chaque tube et confirmer le prélèvement.

**À qui s'adresse ce guide:** Les collecteurs qui font des visites à domicile.

**Résultat:** La visite est marquée comme collectée et ses tubes continuent vers le laboratoire avec leurs étiquettes appariées.

## 2. Par où commencer

- **Chemin:** Application de prélèvement
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** C'est l'écran du téléphone : ouvrez la même adresse dans le navigateur du téléphone et connectez-vous. Les boutons sont grands, utilisables d'une main.

## 3. Avant de commencer

- Le prélèvement à domicile est activé pour le laboratoire et son forfait l'inclut.
- Une visite vous est attribuée aujourd'hui et vous avez les étiquettes de tubes imprimées.
- Permissions requises: `collection.perform`, `orders.read`
- Interrupteurs à activer: `lab.home_collection`
- Capacité du forfait requise: `home_collection`

## 4. Étapes

1. Ouvrez « Application de prélèvement » dans le menu latéral.
2. Vérifiez « Itinéraire du préleveur » : les visites du jour dans l'ordre ; chaque visite affiche sa plage horaire, le quartier et les tests.
3. Sélectionnez « Démarrer ». Autorisez la localisation quand le téléphone le demande.
4. Sélectionnez « Je suis arrivé ».
5. Sélectionnez « Prélever ».
6. Scannez l'étiquette de chaque tube, puis appuyez sur « Ajouter » dans le champ « Scannez chaque étiquette de tube », ou saisissez-le.
7. Sélectionnez « Prendre une photo ». Photographiez les étiquettes remplies. La photo est stockée en privé et liée uniquement à ce prélèvement.
8. Sélectionnez « Confirmer le prélèvement ».

## 5. Quand votre écran est différent

- **Si la commande indique que l'identité n'est pas vérifiée** (après l'étape 5): Cochez « Vérifiez deux éléments d’identité avec le patient ». Cochez deux identifiants seulement après avoir comparé chacun avec le patient.
- **Si la visite n'a pas pu être menée à bien** (après l'étape 5): Saisissez ce qui s'est passé (2 caractères au moins) dans le champ « Motif si la visite a échoué ». Appuyez ensuite sur « Marquer la visite comme échouée » au lieu du bouton de confirmation.
- **Si hors connexion:** L'écran continue de fonctionner sans connexion : le badge affiche « Hors ligne » et vos actions attendent dans une file (« … action(s) en attente de synchronisation »). Au retour de la connexion, appuyez sur « Synchroniser maintenant ». N'effacez les actions en échec avec « Ignorer l’échec » qu'après avoir prévenu le superviseur.
- **Si l'interrupteur est activé : lab.home_collection et votre forfait inclut home_collection:** Pendant une visite, un panneau de sécurité affiche « Tout va bien », « SOS » et « Quitter la visite - danger ». Si vous ne vous sentez pas en sécurité, appuyez sur « Quitter la visite - danger » : cela n'est jamais retenu contre vous.
- **Si l'interrupteur est désactivé : lab.home_collection:** Quand le prélèvement à domicile est désactivé pour le laboratoire, la tournée ne se charge pas et une erreur apparaît. Utilisez le guide du prélèvement au laboratoire.

## 6. Comment savoir que c'est réussi

- La carte de visite devient grise et n'offre plus de boutons d'action.
- La page de la commande affiche « Photo de l’étiquette enregistrée » lorsqu'une photo a été prise.

## 7. Corriger, annuler ou revenir en arrière

- Avant d'appuyer sur « Confirmer le prélèvement », fermez la fenêtre et rouvrez la visite avec « Prélever ». Après confirmation, un prélèvement ne peut pas être inversé : prévenez le superviseur.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « Un code scanné ne correspond pas à ces tubes. »
  - **Cause probable:** Un code scanné n'appartient pas aux tubes de cette visite.
  - **Prochaine étape sûre:** Ne confirmez pas. Vérifiez chaque tube avec la liste et rescannez.
- **Ce que vous voyez:** « L’enregistrement de l’arrivée nécessite votre position. »
  - **Cause probable:** Le téléphone n'a pas partagé sa position.
  - **Prochaine étape sûre:** Autorisez la localisation dans le navigateur et appuyez de nouveau sur le bouton.
- **Ce que vous voyez:** « Ce prélèvement est affecté à une autre personne. »
  - **Cause probable:** Cette visite est attribuée à un autre collecteur.
  - **Prochaine étape sûre:** Ne la prenez pas. Demandez au superviseur de la réaffecter.
- **Ce que vous voyez:** « Cet itinéraire est réservé aux préleveurs. Votre rôle ne permet pas de l’ouvrir. »
  - **Cause probable:** Votre rôle n'inclut pas les tournées de prélèvement.
  - **Prochaine étape sûre:** Demandez au propriétaire du laboratoire. N'utilisez pas le compte d'une autre personne.
- **Ce que vous voyez:** « Votre formule n’inclut pas cette fonctionnalité. »
  - **Cause probable:** L'abonnement du laboratoire n'inclut pas cette capacité.
  - **Prochaine étape sûre:** Demandez au propriétaire du laboratoire de revoir le forfait. Rien n'a été enregistré.

## 9. Guides liés

- [Identifier le patient et prélever un échantillon au laboratoire](../collector/collection-in-lab.md)
- [Remettre un prélèvement pour son transport](../collector/transport.md)
- [Enregistrer une nouvelle commande d'analyses](../reception/order-intake.md)

### Questions fréquentes

**L'adresse du patient s'affiche-t-elle en entier ?**

Parfois seul le quartier est affiché (« Adresse masquée (quartier uniquement) »). C'est voulu.

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
