---
guideId: lab.reception.labels-reprints
taskId: lab.specimen.label
persona: reception
product: lab
locale: fr
dir: ltr
riskTier: standard
reviewStatus: MACHINE_DRAFT
route: /orders
deepLink: /orders
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Imprimer et réimprimer les étiquettes de prélèvement

> Brouillon automatique : pas encore relu par un locuteur natif.

## 1. Ce que vous allez faire

Imprimer les étiquettes code-barres d'une commande, ou réimprimer l'étiquette d'un seul prélèvement.

**À qui s'adresse ce guide:** L'accueil et toute personne autorisée à imprimer des étiquettes.

**Résultat:** Les étiquettes sont imprimées et chaque réimpression est inscrite dans la chaîne de custodie du prélèvement.

## 2. Par où commencer

- **Chemin:** Accueil › Demandes
- **Ouverture rapide:** Appuyez sur Ctrl+Maj+K (Cmd+Maj+K sur Mac) pour ouvrir la recherche d'écran, puis saisissez le nom de l'écran.
- **Sur téléphone ou tablette:** Sur un écran étroit, ouvrez le bouton de menu en haut à gauche pour afficher le menu latéral.

## 3. Avant de commencer

- La commande existe et ses prélèvements ont été créés.
- Une imprimante d'étiquettes est configurée dans la fenêtre d'impression du navigateur. L'étiquette à l'écran n'est qu'un aperçu.
- Permissions requises: `orders.read`, `specimens.read`, `specimens.label`

## 4. Étapes

1. Ouvrez « Demandes » dans le menu latéral.
2. Saisissez le numéro de commande ou le nom du patient dans le champ « Rechercher des demandes ».
3. Choisissez la commande dans la liste pour l'ouvrir dans « Demande ».
4. Sélectionnez « Étiquettes d’échantillon (code-barres + QR) ».
5. Vérifiez « Étiquettes d’échantillon (code-barres + QR) » : chaque étiquette affiche le nom du patient, le code-barres, un QR code et le numéro d'accession.
6. Sélectionnez « Imprimer ».

## 5. Quand votre écran est différent

- **Si vous avez la permission specimens.read** (après l'étape 6): Ouvrez « Réception des échantillons » dans le menu latéral. Pour réimprimer une seule étiquette plus tard (par exemple si elle est tachée), ouvrez plutôt le prélèvement à cet endroit.
- **Si vous avez la permission specimens.read** (après l'étape 6): Scannez le numéro d'accession du tube dans le champ « Scannez ou saisissez un code-barres », ou saisissez-le.
- **Si vous avez la permission specimens.read** (après l'étape 6): Sélectionnez « Ouvrir ».
- **Si vous avez la permission specimens.label** (après l'étape 6): Sélectionnez « Imprimer l’étiquette ».
- **Si vous n'avez pas la permission specimens.label:** Sans la permission d'étiquetage, vous pouvez voir l'aperçu mais le bouton « Imprimer l’étiquette » est masqué. Demandez à un collègue autorisé à imprimer.
- **Si vue en lecture seule:** Une commande annulée ou diffusée affiche toujours ses étiquettes pour consultation ; ne réimprimez pas d'étiquettes pour un travail terminé.
- **Si hors connexion:** L'impression exige la connexion car chaque réimpression est consignée dans l'historique du prélèvement. Reconnectez-vous d'abord.

## 6. Comment savoir que c'est réussi

- La fenêtre d'impression du navigateur s'ouvre avec les étiquettes.
- Pour une réimpression unique, le compteur à côté de « Étiquette d’échantillon » augmente et une nouvelle ligne apparaît dans « Chaîne de traçabilité ».

## 7. Corriger, annuler ou revenir en arrière

- Une étiquette imprimée ne peut pas être annulée. Retirez l'étiquette erronée du tube et imprimez-en une nouvelle de la même façon.
- Si l'étiquette porte un mauvais code-barres ou appartient à une autre commande, n'écrivez pas dessus : un superviseur la corrige via « Specimen exceptions ».

## 8. Problèmes fréquents

- **Ce que vous voyez:** « Aperçu de l’étiquette indisponible. »
  - **Cause probable:** Le prélèvement n'a pas encore d'étiquette imprimable.
  - **Prochaine étape sûre:** Actualisez la page. Si cela persiste, prévenez le superviseur ; n'écrivez pas les étiquettes à la main.
- **Ce que vous voyez:** « L’étiquette scannée ne correspond pas à cet échantillon. Le traitement est bloqué. »
  - **Cause probable:** Le code-barres scanné n'est pas celui imprimé pour ce prélèvement.
  - **Prochaine étape sûre:** Arrêtez. Comparez le tube avec la commande à l'écran et appelez le superviseur en cas de différence.
- **Ce que vous voyez:** « Vous n’avez pas accès à cette page »
  - **Cause probable:** Votre rôle ne comprend pas cet écran.
  - **Prochaine étape sûre:** N'essayez pas un autre compte. Demandez au propriétaire du laboratoire de vérifier votre rôle.

## 9. Guides liés

- [Enregistrer une nouvelle commande d'analyses](../reception/order-intake.md)
- [Identifier le patient et prélever un échantillon au laboratoire](../collector/collection-in-lab.md)
- [Réceptionner un prélèvement et lancer son traitement](../technician/receive-specimen.md)

### Questions fréquentes

**Pourquoi un compteur à côté du bouton d'impression ?**

Il compte le nombre d'impressions de cette étiquette. Les réimpressions sont visibles du superviseur.

**Dernière vérification:** 20a0d8a · 2026-12-17

**Votre avis:** Un élément de ce guide ne correspond pas à votre écran ? Signalez-le au propriétaire du laboratoire ou à l'équipe d'assistance Kiorly, en indiquant le nom du guide et la version ci-dessus.
