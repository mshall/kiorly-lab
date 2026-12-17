---
guideId: lab.technician.reject-recollect
taskId: lab.specimen.reject
persona: technician
product: lab
locale: fr
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /accessioning
deepLink: /accessioning
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Rejeter un prélèvement et suivre le nouveau prélèvement

> À faire relire par un locuteur natif avant publication (étapes de résultats, de diffusion ou financières).

## 1. Ce que vous allez faire

Rejeter un tube inutilisable avec le bon motif et vérifier qu'un nouveau prélèvement a été demandé et que le patient a été informé.

**À qui s'adresse ce guide:** Les technologues et toute personne autorisée à rejeter des prélèvements.

**Résultat:** Le prélèvement est « Rejeté », le motif est enregistré et une demande de nouveau prélèvement apparaît dans « Nouveaux prélèvements ».

## 2. Par où commencer

- **Chemin:** Laboratoire › Réception des échantillons
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Sur un écran étroit, ouvrez le bouton de menu en haut à gauche pour afficher le menu latéral.

## 3. Avant de commencer

- Vous avez examiné le tube et constaté un vrai problème. Le rejet est enregistré à votre nom.
- Permissions requises: `specimens.read`, `specimens.reject`

## 4. Étapes

1. Ouvrez « Réception des échantillons » dans le menu latéral.
2. Scannez le code-barres du tube dans le champ « Scannez ou saisissez un code-barres », ou saisissez-le.
3. Sélectionnez « Ouvrir ».
4. Choisissez le motif qui correspond à ce que vous voyez, par exemple « Hémolysé », « Coagulé » ou « Volume insuffisant » dans « Motif ».
5. Sélectionnez « Rejeter ».

## 5. Quand votre écran est différent

- **Si vous avez la permission specimens.reject** (après l'étape 5): Ouvrez « Stockage et transport » dans le menu latéral.
- **Si vous avez la permission specimens.reject** (après l'étape 5): Sélectionnez « Nouveaux prélèvements ». Repérez la commande. Le statut reste « Demandé » tant que le patient n'est pas informé.
- **Si vous avez la permission specimens.reject** (après l'étape 5): Sélectionnez « Notifier de nouveau ».
- **Si vous n'avez pas la permission specimens.reject:** Sans la permission de rejet, la liste des motifs et le bouton « Rejeter » sont masqués. Signalez au superviseur le tube inutilisable.
- **Si vue en lecture seule:** Un prélèvement « Stocké » ou déjà rejeté ne peut pas être rejeté de nouveau ; la liste des motifs n'est pas affichée.
- **Si le tube peut appartenir à un autre patient:** Si le tube peut appartenir à un autre patient, ne le réétiquetez pas et ne le déplacez pas. Rejetez-le et prélevez à nouveau (« Mal étiqueté »).

## 6. Comment savoir que c'est réussi

- La liste de custodie affiche « Rejeté » avec le motif choisi.
- La ligne dans « Nouveaux prélèvements » indique la commande, le motif et le statut.

## 7. Corriger, annuler ou revenir en arrière

- Un rejet ne peut pas être annulé. S'il s'agit d'une erreur, prévenez le superviseur ; un nouveau prélèvement est effectué et l'ancien reste dans l'historique.
- Un patient non joint peut être informé de nouveau avec « Notifier de nouveau ».

## 8. Problèmes fréquents

- **Ce que vous voyez:** « That step is not allowed from the current specimen state. »
  - **Cause probable:** Le prélèvement est dans un état où il ne peut pas être rejeté.
  - **Prochaine étape sûre:** Actualisez et lisez son statut.
- **Ce que vous voyez:** « Vous n’avez pas l’autorisation pour cette action. »
  - **Cause probable:** Votre rôle ne permet pas de rejeter des prélèvements.
  - **Prochaine étape sûre:** Prévenez le superviseur ; n'essayez pas un autre compte.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Réceptionner un prélèvement et lancer son traitement](../technician/receive-specimen.md)
- [Identifier le patient et prélever un échantillon au laboratoire](../collector/collection-in-lab.md)
- [Enregistrer une nouvelle commande d'analyses](../reception/order-intake.md)

### Questions fréquentes

**Quel motif choisir si aucun ne convient ?**

Choisissez « Autre » et dites au superviseur ce que vous avez vu.

**Dernière vérification:** 4c12c28 · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
