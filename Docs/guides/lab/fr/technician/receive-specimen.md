---
guideId: lab.technician.receive-specimen
taskId: lab.specimen.receive
persona: technician
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /accessioning
deepLink: /accessioning
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Réceptionner un prélèvement et lancer son traitement

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Confirmer que le tube que vous tenez est bien le prélèvement affiché, enregistrer son arrivée et lancer le traitement.

**À qui s'adresse ce guide:** Les technologues de laboratoire.

**Résultat:** Le prélèvement affiche « Reçu » et « Traitement démarré » et apparaît dans la liste de travail.

## 2. Par où commencer

- **Chemin:** Laboratoire › Réception des échantillons
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Sur un écran étroit, ouvrez le bouton de menu en haut à gauche pour afficher le menu latéral.

## 3. Avant de commencer

- Le prélèvement a été effectué et, s'il vient d'ailleurs, est « En transit » ou « Prélevé ».
- Vous avez le tube et son étiquette devant vous.
- Permissions requises: `specimens.read`, `specimens.receive`, `specimens.process`

## 4. Étapes

1. Ouvrez « Réception des échantillons » dans le menu latéral.
2. Scannez le code-barres du tube qui vient d'arriver dans le champ « Scannez ou saisissez un code-barres », ou saisissez-le.
3. Sélectionnez « Ouvrir ».
4. Scannez l'étiquette du tube à nouveau ; elle doit correspondre au prélèvement affiché dans le champ « Scanner l’étiquette de l’échantillon », ou saisissez-le.
5. Saisissez la température à l'arrivée en °C si votre procédure l'exige dans le champ « Température (°C) ».
6. Sélectionnez « Réceptionner ».
7. Scannez l'étiquette une fois de plus dans le champ « Scanner l’étiquette de l’échantillon », ou saisissez-le.
8. Sélectionnez « Démarrer le traitement ».

## 5. Quand votre écran est différent

- **Si les tests nécessitent plusieurs aliquotes** (après l'étape 8): Saisissez le nombre d'aliquotes (1 à 20), puis appuyez sur « Créer des aliquotes » dans le champ « Aliquotes ».
- **Si un prélèvement a été rejeté:** Si le tube fuit, est coagulé ou n'a pas d'étiquette, ne le réceptionnez pas. Utilisez plutôt le guide de rejet.
- **Si vous n'avez pas la permission specimens.process:** Sans la permission de traitement, vous pouvez réceptionner mais « Démarrer le traitement » n'apparaît pas.
- **Si hors connexion:** Pas de mode hors connexion. Gardez le tube à sa place et enregistrez-le au retour de la connexion ; l'heure enregistrée est celle de l'appui sur le bouton.

## 6. Comment savoir que c'est réussi

- Le statut passe à « Reçu », puis « En traitement ».
- La liste de custodie gagne une ligne par étape avec l'heure et votre nom.

## 7. Corriger, annuler ou revenir en arrière

- Les lignes de custodie ne sont pas modifiables. Si vous avez réceptionné le mauvais tube, prévenez le superviseur ; un mauvais code-barres ou une mauvaise commande ne se corrige que via « Specimen exceptions » avec un témoin.

## 8. Problèmes fréquents

- **Ce que vous voyez:** « L’étiquette scannée ne correspond pas à cet échantillon. Le traitement est bloqué. »
  - **Cause probable:** L'étiquette scannée ne correspond pas à ce prélèvement.
  - **Prochaine étape sûre:** Le traitement est bloqué volontairement. Vérifiez le tube avec la commande, puis scannez le bon.
- **Ce que vous voyez:** « That step is not allowed from the current specimen state. »
  - **Cause probable:** Cette étape n'est pas permise depuis le statut actuel.
  - **Prochaine étape sûre:** Actualisez et utilisez les boutons que le panneau propose maintenant.
- **Ce que vous voyez:** « Volume d’échantillon restant insuffisant »
  - **Cause probable:** Les aliquotes demandent plus de volume que celui qui reste.
  - **Prochaine étape sûre:** Faites moins d'aliquotes. Si le volume ne suffit pas pour les tests, utilisez le guide de rejet.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Remettre un prélèvement pour son transport](../collector/transport.md)
- [Rejeter un prélèvement et suivre le nouveau prélèvement](../technician/reject-recollect.md)
- [Saisir les résultats dans la liste de travail et les transmettre vérifiés](../technician/worklist-result-entry.md)

### Questions fréquentes

**Pourquoi dois-je scanner deux fois ?**

Chaque étape qui fait avancer le prélèvement est vérifiée avec son étiquette. Un scan erroné ou manquant bloque l'étape et est consigné.

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
