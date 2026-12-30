# SIKA SUITE

Plateforme de gestion pour **restaurant**, **bar**, **lounge bar**, **boîte de nuit**, **hôtel** et **location de véhicules**,
en **français** et en **English**. À l’inscription, le propriétaire choisit son type d’établissement
(un restaurant utilise le moteur « restaurant » ; bar, lounge et boîte de nuit le moteur « bar » : bouteilles, VIP, soirées ; l'hôtel et la location de véhicules ont chacun le leur).

Chaque établissement dispose de son propre espace isolé, avec des accès selon le rôle de chaque membre.

---

## Démarrage rapide

Prérequis : **Node.js ≥ 22.13** et **Docker** (colima convient), pour la base **PostgreSQL**.

```bash
npm install     # le pilote PostgreSQL, seule dépendance
npm run db      # démarre la base de ce Mac (compose.yml), et Docker s'il est éteint
npm run seed    # crée deux établissements de démonstration (un restaurant et un lounge bar)
npm start       # http://localhost:3000
```

Compte propriétaire de démonstration : `demo@sikasuite.test` (modifiable avec la variable `SEED_EMAIL`). Le mot de passe est tiré au hasard et affiché une seule fois par la commande (ou choisi avec `SEED_PASSWORD`)
(comptes serveur et cuisine de démonstration : même mot de passe, voir `src/seed.js`).
Lounge bar de démonstration : `lounge.demo@sikasuite.test`, même mot de passe.

Variables d’environnement :

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | `3000` | Port HTTP |
| `HOST` | `0.0.0.0` | Interface d’écoute |
| `DATABASE_URL` | la base de `compose.yml` | Adresse PostgreSQL. Obligatoire en production |

Tests (API de bout en bout ; chaque fichier crée puis efface son propre schéma dans la base locale, sans toucher aux données) :

```bash
npm test
```

---

## Parcours client par QR code (tester sur un téléphone)

Le client scanne le QR de sa table et arrive sur une page aux couleurs du restaurant (logo, couverture,
couleur, horaires), sans aucun lien vers SIKA SUITE : carte avec photos et recherche, fiche produit
(quantité, demande particulière), panier conservé sur le téléphone, paiement **au comptoir**
(MTN / Airtel affichés « bientôt »), confirmation puis **suivi en direct** de sa commande
(Reçue → En préparation → Prête → Servie). Chaque envoi s’ajoute au ticket ouvert de la table
(la caisse ne change pas) et ses articles sont marqués pour le suivi. Un double envoi (réseau coupé,
double appui) ne crée pas de doublon.

Réglages : **Mon établissement → Page client (QR code)** (commande depuis la table activée par défaut,
logo, couverture, couleur, horaires, présentation, adresse des QR). Photos : **Produits & prix → Photo**.

Le suivi est poussé en temps réel (Server-Sent Events, `GET …/track/:key/events`) : dès que la cuisine
change un statut, le téléphone du client se met à jour. Si le flux est coupé, le navigateur se reconnecte
seul et une relecture lente (15 s) prend le relais.

**Mobile Money (pilote)** : dans **Mon établissement → Paiement Mobile Money**, l'établissement renseigne
son numéro ou code marchand MTN MoMo / Airtel Money (et le code USSD, par défaut `*105#` et `*128#`,
**à confirmer auprès des opérateurs**). Le client choisit MTN ou Airtel, voit le numéro, le montant et une
référence courte, et ouvre le menu USSD d'un bouton. L'argent va directement sur le compte de
l'établissement : rien ne passe par la plateforme. À la **Caisse**, le bloc « Mobile Money à vérifier »
permet de cliquer **Paiement reçu** (paiement enregistré en « mobile », le client le voit en direct) ou
**Pas reçu**. Un ticket payé d'avance reste ouvert jusqu'au dernier plat servi, puis se clôture seul.

Chaque table a une **clé QR secrète** (pas son identifiant). Menu **QR codes des tables** :
- **Révoquer** : l'ancien QR est refusé (« Ce QR code est désactivé ») et un nouveau est créé ;
- **Apparence des QR codes** : couleur du QR, couleur du cadre, texte d'invitation, logo au centre ;
- **Télécharger** (PNG) ou **Imprimer tous les QR**, aux couleurs de l'établissement.

Pour tester depuis un téléphone sur le même Wi-Fi que l’ordinateur :

```bash
npm run seed
npm start   # sans PUBLIC_URL, les QR suivent l’adresse Wi-Fi actuelle de l’ordinateur
```

Les QR codes (menu **QR codes des tables**) pointent alors vers cette adresse. Sans `PUBLIC_URL`,
ils utilisent l’adresse du navigateur qui les affiche, ou celle saisie dans les réglages.

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PUBLIC_URL` | (vide = adresse réseau local détectée à chaque affichage) | Adresse fixe utilisée dans les QR codes (production) |

---

## Fonctionnalités

### 1. Page d’accueil
Landing responsive (ordinateur, tablette, mobile), présentation des avantages, des trois modules,
boutons « Créer un compte » et « Se connecter », identité violette / blanche.

### 2. Restaurant
- **Menus & catégories**, **produits & prix** (liés à un article de stock, déduction automatique).
- **Tables** (zones, places), **plan des tables** en temps réel (libre / occupée, montant en cours).
- **Prise de commande** : table ou à emporter, envoi en cuisine, retrait d’articles, service.
- **Commande par QR code** : chaque table a son QR code ; le client consulte le menu et commande
  depuis son téléphone, sans compte. La commande apparaît immédiatement en cuisine.
- **Cuisine (KDS)** : *À préparer → En préparation → Prêt à servir*, mise à jour automatique.
- **Caisse** : encaissement multi-modes (espèces, carte, mobile money, virement, bon), acomptes,
  rendu de monnaie, **clôture de caisse** journalière.
- **Factures** numérotées (`RES-2026-000001`), imprimables, TVA paramétrable.
- **Serveurs / personnel**, **stocks** avec seuil d’alerte, **rapports de ventes** (CA, panier moyen,
  paiements, meilleures ventes, export CSV).

### 3. Bar, lounge, cave, boîte de nuit
Mêmes mécanismes que le restaurant, plus :
- **Boissons & bouteilles** (type : bière, cocktail, spiritueux, bouteille…), stock en bouteilles
  (un verre de 4 cl consomme 0,057 bouteille de 70 cl).
- **Consommations par table** (ouverture de compte, ajouts successifs, encaissement en fin de soirée).
- **Verres & équipements** (quantités, casses).
- **Tables VIP** avec consommation minimale, **événements** (soirées, prix d’entrée, capacité).
- **Barmen et serveurs**, rapports et factures.

### 4. Exigences transverses
- **Espace sécurisé par établissement** : toutes les données sont filtrées par établissement côté serveur.
- **Rôles et autorisations** (voir ci-dessous), appliqués côté serveur **et** dans l’interface.
- **Supervision à distance** (téléphone et ordinateur) : encaissé du jour comparé à la semaine passée, ce qui est à
  surveiller, toutes les tables en couleurs, équipe, derniers mouvements ; chaque gérant choisit ses alertes
  (`src/supervision.js`).
- **Français et anglais** (bascule à tout moment, sur toutes les pages).
- **Architecture évolutive** : un module = un fichier serveur (et une entrée de navigation côté client).

---

## Alertes et notifications du personnel

- **Appli ouverte** : son, vibration (Android), bandeau en haut de l’écran et pastilles sur les onglets
  (Cuisine, Tables, Caisse). Vérification toutes les 20 s (`GET /api/m/<module>/alerts`). Son coupable dans le menu.
- **Téléphone verrouillé / appli fermée** : vraies notifications (Web Push standard, sans dépendance,
  `src/push.js` + `public/sw.js`). Chacun les active dans le menu « Notifications du téléphone »,
  ou depuis la suggestion du tableau de bord.
  - Il faut une adresse **https** (adresse en ligne ou tunnel Cloudflare ; `localhost` marche aussi).
  - Sur **iPhone** : iOS 16.4 ou plus, et l’appli ajoutée à l’écran d’accueil (Safari › Partager › Sur l’écran d’accueil).
  - Le serveur crée ses clés VAPID au premier besoin et les garde dans la base. On peut les fixer avec
    `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (base64url) et `VAPID_SUBJECT` (`mailto:…` ou `https://…`).
- Qui reçoit quoi : cuisine → plats à préparer ; serveur → plat prêt, commande QR ; caisse → commande QR,
  Mobile Money à vérifier, commande servie à encaisser ; propriétaire/manager → commande QR, Mobile Money,
  à encaisser, stock bas, nouvel avis ; barman → tout le service du bar.

## Appli installable et mode hors ligne

- **Installer l’appli** (menu) : sur Android et ordinateur, le navigateur propose l’installation ;
  sur iPhone, les étapes Safari › Partager › Sur l’écran d’accueil s’affichent. Adresse https requise.
- **Hors ligne** (`public/sw.js`, `public/js/offline.js`) : l’appli et les dernières données vues
  restent sur le téléphone. Sans réseau, l’appli s’ouvre quand même, avec un bandeau
  « Hors ligne · données de HH:MM ».
- **Commandes sans réseau** : la prise de commande les garde sur le téléphone (bloc « En attente d’envoi »
  sur le ticket) et les envoie en cuisine au retour du réseau. Chaque commande porte une clé :
  renvoyée deux fois, le serveur ne l’enregistre qu’une fois. Une commande refusée au retour
  (plat retiré, stock) est signalée pour être reprise à la main.
- Les autres actions (encaisser, annuler, modifier le menu…) demandent le réseau.
- À la déconnexion, la copie des données de ce compte est effacée du téléphone.

## Rôles et autorisations

| Rôle | Accès |
| --- | --- |
| Propriétaire | Tout |
| Administrateur | Tout (ne peut pas être créé/supprimé par un manager) |
| Manager | Restaurant ou bar, paramètres, supervision, équipe (sauf propriétaire, administrateurs et autres managers) |
| Caissier | Restaurant & bar : lecture, commandes, caisse, factures |
| Serveur | Restaurant & bar : lecture, commandes, service |
| Cuisinier | Restaurant : cuisine (KDS) |
| Barman | Restaurant : boissons, commandes, service. Bar : préparation, commandes, service, caisse |
| Comptable | Rapports de ventes |
| Employé | Lecture seule |

Les montants financiers ne sont **jamais** envoyés aux rôles qui n’ont pas accès à la finance.

---

## Architecture

```
server.js                 point d’entrée HTTP
src/
  app.js                  routes API, authentification, CRUD générique, supervision, statiques
  db.js                   couche de persistance (documents JSON dans PostgreSQL)
  postgres.js, pg-worker.js  client PostgreSQL synchrone (un fil séparé tient la connexion)
  security.js             scrypt, jetons de session hachés (SHA-256), limiteur de débit, en-têtes
  roles.js                rôles et permissions (« module.zone », jokers « module.* » et « * »)
  collections.js          schémas de champs, validation, normalisation
  http.js                 routeur, lecture JSON bornée, erreurs uniformes
  seed.js                 données de démonstration
  modules/
    hospitality.js        moteur commun restaurant / bar (commandes, cuisine, caisse, factures,
                          stocks, rapports, QR public)
    restaurant.js         configuration du module restaurant
    bar.js                configuration du module bar (+ verres, événements)
public/
  index.html, css/app.css, favicon.svg
  js/core.js              état, i18n, client API, formatage
  js/ui.js                construction du DOM, modales, tableaux, formulaires
  js/app.js               routeur (hash), coque d’application, navigation par rôle
  js/views/               landing, auth, nav, crud (générique), hospitality, enterprise, admin,
                          qr-public
  vendor/qrcode.js        génération des QR codes (qrcode-generator, MIT)
test/api.test.js          tests d’API de bout en bout
test/approval.test.js     nouveaux établissements : cachés de l’appli jusqu’à la validation
```

### Principes
- **Données** : chaque enregistrement est un document JSON rattaché à une entreprise. Le module
  `db.js` expose une petite API (`list`, `find`, `insert`, `save`, `remove`) : les modules n’écrivent
  pas de SQL. **Un seul serveur d’application à la fois par base** : les vérifications (table libre,
  numéro de facture…) comptent sur le fait que rien ne se passe entre la lecture et l’écriture.
- **Schémas dirigés par les données** : les modules déclarent leurs collections (champs, types,
  listes, permissions de lecture et d’écriture). Le serveur valide, l’interface génère listes et
  formulaires à partir de `/api/meta`.
- **Logique métier côté serveur** : stock déduit à la commande (refus si stock insuffisant),
  statuts des articles contrôlés (`nouveau → en préparation → prêt → servi`), montant des
  paiements plafonné, numérotation des factures sans trou, TVA calculée au serveur.
- **Journal d’activité** : chaque action d’écriture est enregistrée (utilisée par la supervision).

### Ajouter un module
1. Créer `src/modules/<nom>.js` qui exporte `{ id, name, icon, color, collections, routes(router), summary(store, company) }`.
2. L’enregistrer dans `MODULES` (`src/app.js`).
3. Ajouter sa navigation dans `public/js/views/nav.js`, et des écrans spécifiques si nécessaire
   (les collections génériques s’affichent sans code supplémentaire).

---

## API (aperçu)

| Méthode & chemin | Rôle |
| --- | --- |
| `POST /api/auth/register` | Créer un établissement (`establishmentType` : restaurant, bar, lounge, nightclub, hotel ; `rental` : par l'équipe seulement, établissement test) et son propriétaire |
| `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` | Session |
| `GET /api/meta` | Entreprise, utilisateur, permissions, modules et schémas |
| `GET/PUT /api/company` | Paramètres et modules |
| `GET/POST /api/members` · `PUT /api/members/:id` | Équipe et rôles |
| `GET /api/supervision` | Supervision à distance |
| `PUT /api/supervision/alerts` | Alertes choisies par le gérant |
| `GET/POST /api/m/:module/:collection` · `GET/PUT/DELETE …/:id` | CRUD générique |
| `GET /api/m/:module/summary` · `plan` · `kitchen` · `orders` · `reports` · `closing` | Restaurant & bar |
| `POST /api/m/:module/orders` · `…/:id/items` · `…/:id/pay` · `…/:id/cancel` | Commandes et paiements |
| `PATCH /api/m/:module/orders/:id/items/:itemId` | Avancement d’un article |
| `GET /api/public/:module/:companyId/visit?table=<clé QR>` | Laissez-passer « sur place » (6 h), demandé quand la page est ouverte depuis le QR imprimé `/t/…` ; sans lui, le lien d’une table se comporte comme la page en ligne |
| `GET /api/public/:module/:companyId/menu?table=<clé QR>` · `POST …/order` | Commande par QR (public, limitée) |
| `GET /api/public/:module/:companyId/track/:key` · `…/events` (SSE) | Suivi client, lecture ou flux en direct |
| `GET /api/m/:module/qr-codes` · `POST /api/m/:module/tables/:id/qr/regenerate` | Clés QR des tables, révocation |

---

## Sécurité

- Mots de passe hachés avec **scrypt** (sel aléatoire), comparaison à temps constant.
- Sessions : jeton aléatoire de 256 bits, **seul son empreinte SHA-256 est stockée**, expiration 7 jours.
- Limitation des tentatives de connexion (10 / 15 min par IP et e-mail) et des inscriptions.
- Isolation : toute lecture et écriture est filtrée par l’entreprise de l’utilisateur ; un module
  désactivé renvoie 404.
- Permissions vérifiées côté serveur à chaque requête.
- Validation stricte des entrées (types, bornes, options, références de la même entreprise).
- Interface construite sans `innerHTML` pour les données utilisateur (protection XSS).
- En-têtes : Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy.
- Corps de requête limité (6 Mo) ; fichiers limités à 1,5 Mo.

---

## Mise en production — points d’attention

- Servir derrière un **reverse proxy en HTTPS** (Caddy, Nginx) ; ne pas exposer Node directement.
- Sauvegarder la base régulièrement (`npm run db:backup` sur le Mac ; automatique sur le serveur).
- Définir des secrets et des mots de passe initiaux robustes ; le compte de démonstration ne doit
  pas être utilisé en production (ne pas lancer `npm run seed` sur une base réelle).
- Pour une forte charge multi-instances : revoir d’abord les vérifications ci-dessus (verrous PostgreSQL) et
  stocker les fichiers joints dans un stockage objet.

## Mise en ligne sur DigitalOcean

Guide pas à pas : [`deploy/digitalocean/GUIDE.md`](deploy/digitalocean/GUIDE.md). Un serveur Ubuntu,
Docker, HTTPS automatique (Caddy), base PostgreSQL dans Docker (jamais exposée à Internet), sauvegarde chaque jour.
`deploy/digitalocean/deploy.sh root@IP [domaine]` installe et met à jour.

## L’ancienne base

Jusqu’en décembre 2026, les données étaient dans un fichier SQLite (`data/sika-suite.db`), ou chez Turso
pour Netlify. `node scripts/import-sqlite.js` les copie dans PostgreSQL et relit chaque document pour le
comparer. L’application ne sait plus lire l’ancien fichier.

## Limites connues (version actuelle)

- Un utilisateur appartient à une seule entreprise (pas de comptes partagés entre entreprises).
- Les paiements (carte, mobile money) sont **enregistrés**, pas encaissés : l’intégration d’un
  agrégateur de paiement reste à brancher.
- La TVA est un taux unique par entreprise ; pas de régimes fiscaux multiples ni de facturation électronique
  réglementaire.
- Pas de notifications par e-mail / SMS, pas de mode hors ligne.
- Les QR codes pointent vers l’adresse courante de l’application : à imprimer depuis l’URL de production.

## Abonnements (Essentiel, Pro, Premium)

Définis dans `src/plans.js` (fonctions par offre, limite de comptes). Le serveur vérifie l'offre à chaque
requête (`ctx.feature(...)` → 402 `plan_required` avec l'offre qui débloque) ; l'interface affiche un
cadenas « Pro » / « Premium » et un écran qui explique quoi débloquer.
- **Essai gratuit** de 7 jours : tout est ouvert. À la fin : lecture seule, avec un bandeau et la page
  **Mon abonnement** pour choisir une offre (seul appel d'écriture autorisé : `PUT /api/subscription`).
- **Essentiel** : salle, QR, cuisine, caisse, factures, Mobile Money, 3 comptes personnel.
- **Pro** : + personnel illimité, stocks, rapports par période (dont heures de pointe), supervision,
  réservations/événements ; marges, livraisons, base clients : bientôt.
- **Premium** : + multi-établissements, comparaisons, prévisions IA, bilan mensuel, fidélité : bientôt.
- Le **paiement en ligne de l'abonnement n'existe pas encore** : l'offre choisie est active tout de suite
  (statut `payment_pending`).

## Paiement de l’abonnement et espace plateforme (équipe Sika)

Version pilote, sans agrégateur : l’argent arrive directement sur les comptes de la plateforme.

- **Côté établissement** (« Mon abonnement ») : le patron choisit son offre, voit les tarifs, les numéros MTN / Airtel de la plateforme, les coordonnées bancaires ou les consignes pour payer en espèces, avec sa **référence** (ex. `SIKA-4112F9`). Après avoir payé, il clique sur **« J’ai payé »** (moyen, durée, montant, n° de transaction).
- Une offre choisie mais pas encore payée reste ouverte jusqu’à la fin de l’essai **+ 7 jours de grâce**. Ensuite, comme une offre échue (date de fin passée) ou suspendue, le compte passe en **lecture seule** ; « Mon abonnement » reste utilisable pour payer.
- **Côté plateforme** (« Espace plateforme », réservé à l’équipe Sika) : liste des établissements (offre, état, fin, paiements à vérifier, dernière activité), paiements signalés (« Valider et activer » ou « Refuser »), et réglages : tarifs mensuels, numéros MoMo / Airtel, banque, espèces, contact. Une activation fixe une **date de fin** ; elle s’applique à tous les établissements du même propriétaire.
- **Donner l’accès plateforme** à un compte :
  - `npm run superadmin -- email@exemple.com` (compte existant), ou
  - `npm run superadmin -- email@exemple.com "MotDePasse" "Nom"` (crée un compte équipe dans un établissement interne, invisible des listes),
  - `npm run superadmin -- --remove email@exemple.com` pour retirer l’accès,
  - ou la variable d’environnement `SIKA_SUPERADMINS=email1,email2`.
- **Paiement en ligne plus tard** : `src/billing.js` liste les fournisseurs (`PROVIDERS`, SasPay prévu mais inactif). Le webhook d’un agrégateur appellera `setSubscription()` / `decidePayment()`, exactement ce que fait l’équipe à la main.

## Fonctions Pro et Premium

- **Pro** : marges par plat (coût depuis le stock lié ou saisi sur le produit, figé à chaque vente), livraisons (onglet « Livraison » dans la prise de commande, écran Livraisons), base clients au scan avec consentement SMS, promos SMS (préparées et gardées, envoi réel à brancher avec un fournisseur SMS), réservations (restaurants).
- **Premium** : plusieurs établissements sur un compte (« Mes établissements », sélecteur en haut à gauche, comparaison des sites), rapports détaillés (période précédente, jours de la semaine, catégories), prévisions statistiques sur 7 jours (affluence, ventes, plats, achats conseillés), bilan mensuel avec conseils.

## Tickets de caisse (imprimante thermique)

- Réglage dans **Mon établissement → Impression des tickets** : largeur du papier (58 ou 80 mm), impression automatique à chaque encaissement, message en bas du ticket, bouton « Imprimer un ticket test ».
- Le ticket s'imprime à l'encaissement quel que soit le mode : espèces, carte, acompte, et MoMo / Airtel dès que la caisse clique « Paiement reçu ». Réimpression : bouton « Ticket » dans Factures, ou dans la fenêtre de fin d'encaissement.
- L'impression passe par la fenêtre d'impression du navigateur : toute imprimante USB ou Bluetooth reconnue par l'ordinateur ou la tablette fonctionne, sans pilote spécifique. Pour imprimer sans la fenêtre de confirmation, lancer Chrome avec l'option `--kiosk-printing` sur le poste de caisse.
- Plus tard : terminaux de paiement Android MTN / Airtel (imprimante intégrée), à brancher quand les opérateurs ouvrent leur API.

## Avis clients

- Après une commande servie ou payée, le client note sa commande (1 à 5 étoiles + commentaire) depuis la page de suivi. Un seul avis par commande envoyée : pas d'avis sans vraie commande.
- La page du resto (après le scan) affiche la note moyenne sous le nom et les derniers avis ; « Tout voir » ouvre la liste complète avec la répartition des notes.
- Côté gérant : menu **Clients → Avis clients** pour lire, répondre (la réponse s'affiche sous l'avis) et masquer un avis abusif (il reste visible pour le gérant).

## Apparence (page client et QR codes)

Menu Administration → **Apparence** (propriétaire / gérant) :

- **Page client** : 10 thèmes prêts (Sika violet, Élégant sombre, Tropical, Chic doré, Lounge néon, Terracotta, Océan, Maquis, Café, Minimal), puis couleur principale, secondaire et fond (sélecteur libre + code hex), mode clair / sombre (les textes s'adaptent automatiquement), police des titres (9 polices incluses dans `public/fonts`, aucune connexion externe), arrondi des boutons et cartes, motif de fond.
- **QR codes** : modèle à imprimer (carte de table, chevalet à plier, autocollant rond, affichette A6 avec les 3 étapes), style des points (arrondis, carrés, ronds), forme des coins, dégradé de couleurs, texte d'invitation, logo.
- L'aperçu à droite est la vraie page client dans un cadre de téléphone (mise à jour en direct par `postMessage`, même origine uniquement) et le vrai QR.
- Stockage : `company.theme` {preset, primary, secondary, background, font, radius, pattern} et `company.qrStyle` {…, dots, corners, gradient, color2, template}. La couleur principale reste synchronisée avec `accentColor`.
- Les en-têtes passent à `X-Frame-Options: SAMEORIGIN` / `frame-ancestors 'self'` pour permettre l'aperçu.

## Espace plateforme (équipe Sika)

Réservé aux super-administrateurs (`npm run superadmin -- email [mdp] [nom]` ou variable `SIKA_SUPERADMINS`). Menu Administration → Espace plateforme :

- **Tableau de bord** : revenu mensuel récurrent (tarifs × clients payants, un seul abonnement par groupe multi-sites), encaissé ce mois et par mois sur 12 mois, clients par offre, essais en cours, taux de conversion essai → payant, échéances proches, paiements à vérifier.
- **Clients** : liste filtrable (essai, payés, à relancer) et **fiche client** : contact (personne, téléphone, WhatsApp, e-mail, ville, notes internes), activité (ventes et tickets sur 30 jours), comptes et accès, factures, paiements signalés, historique.
- **Comptes et mots de passe** : « Nouveau client » crée l'établissement et le compte du propriétaire avec un mot de passe provisoire ; « Mot de passe » en génère un nouveau (anciennes sessions fermées) ; « Bloquer / Débloquer ». Un mot de passe provisoire doit être changé à la connexion (`POST /api/auth/password`).
- **Factures** : numérotées `SIKA-AAAA-0001`, créées automatiquement quand un abonnement est activé avec un montant ou un paiement signalé validé ; facture manuelle possible ; impression A4. Le client les voit dans « Mon abonnement ».
- **Échéances & relances** : échus, paiements attendus, essais finissant sous 7 jours, abonnements finissant sous 15 jours. « Relancer » prépare le message (référence, moyens de paiement, tarif) et l'ouvre dans WhatsApp, SMS ou e-mail ; la relance est notée. L'envoi automatique pourra être branché plus tard.
- Code : `src/platform.js` (API), `public/js/views/platform.js` (écrans).

### Inscriptions sur demande

**Espace plateforme › Réglages › Inscriptions** : « Sur demande » (par défaut) ou « Ouvertes ». Sur demande, `POST /api/auth/register` répond 403 (`signup_on_request`) et le site propose d'écrire à l'équipe sur WhatsApp ; l'équipe crée le compte avec « Nouveau client ». Les deux numéros WhatsApp se règlent au même endroit ; `GET /api/public/signup` ne donne qu'eux et l'état des inscriptions. Restent possibles : la démo, les membres ajoutés par un propriétaire, un second établissement (il attend la validation), la connexion.

Les scripts `demo-hotel.js` et `demo-night-accounts.js` s'inscrivent sur un serveur qui tourne : passez-le d'abord sur « Ouvertes ».

### Validation des nouveaux établissements

Un établissement qui s'inscrit lui-même (ou qu'un propriétaire ajoute dans « Mes établissements ») reste hors de l'appli SIKA jusqu'à ce que l'équipe dise oui : **Espace plateforme › À valider**, « Valider » ou « Refuser » avec un motif facultatif lu par le propriétaire. La fiche d'un client permet aussi de « Masquer de l'app » un établissement déjà visible, puis de le revalider.

- Le champ `appReview` de l'établissement porte la décision (`pending`, `approved`, `refused`). **Absent : déjà validé** (établissements d'avant cette règle, et ceux créés par l'équipe). Tout passe par `approved()` (`src/venue.js`) et `ctx.approved()` / `ctx.inApp()` (`src/app.js`).
- En attente ou refusé : absent des listes, de la recherche, des vidéos et des publicités ; sa fiche, sa page publique `/r/…`, la commande et la réservation à distance répondent 404 (`not_approved`).
- Les QR codes de ses tables marchent (menu, commande, suivi) : la clé de la table fait la différence. Son équipe voit l'aperçu de sa page dans Suite.
- Les téléphones de l'équipe SIKA qui ont activé les notifications sont prévenus à chaque inscription.

### Établissements test

Les nouveautés commencent dans les établissements test. Dans la fiche d'un client, « Mettre en test » (ou « Retirer des tests ») ; la liste des clients a un filtre « Test ».

Un établissement test peut être masqué au public (« Afficher l'établissement dans l'appli Sika » : non). L'appli SIKA le montre encore aux téléphones où le code de test du serveur a été tapé (`SIKA_TEST_CODE`).

Vidéos courtes (Clients › Vidéos) : 30 secondes au plus, validées par l'équipe Sika (Espace plateforme › Vidéos), puis montrées dans « Découvrir » de l'appli. Le serveur les prépare avec `ffmpeg` (sur un Mac : `brew install ffmpeg`) et les range dans `SIKA_MEDIA_DIR` (`data/videos` par défaut).

1. Dans `src/plans.js`, écrire la nouveauté dans `FEATURES` avec `testing: true`, et l'ajouter aux offres qui la comprendront. Ses routes appellent `ctx.feature('…')`, son entrée de menu porte `feature: '…'`.
2. Mettre en ligne : seuls les établissements test la voient. Pour les autres, rien n'apparaît, ni menu, ni cadenas, ni ligne dans les offres.
3. Une fois validée, enlever `testing: true` et remettre en ligne : tout le monde l'a, selon son offre.

## Démarrer avec le restaurant de démonstration « Le Mbongui »

Une archive du code ne contient pas de base de données : au premier lancement, aucun compte n'existe. Pour retrouver le restaurant de test :

```bash
npm run demo        # crée Le Mbongui (menu avec photos, stock, 13 tables, équipe, aucune vente)
npm start
```

Connexion : `+242 06 900 10 01`. Le mot de passe est tiré au hasard et affiché à la fin de la commande (ou choisi avec `PASSWORD=…`). Aucun mot de passe ni code n'est écrit dans ce projet.
Compte équipe Sika (Espace plateforme) : `npm run superadmin -- email motdepasse "Nom"`.
Pour reprendre une base existante, copier le dossier `data/` d'une autre installation (serveur arrêté).

## Démo publique « La Terrasse du Fleuve » (sans inscription)

Sur la page d’accueil, le bouton **Essayer la démo** ouvre, sans compte, un restaurant fictif
qui tourne depuis 18 mois : environ 17 000 commandes (saisons, jours forts, fêtes), factures,
300 avis clients, base clients, marges, réservations et 4 tables en service. Les rapports,
comparaisons, prévisions et le bilan mensuel sont donc remplis.

- Créée au démarrage du serveur (`src/demo.js`), puis régénérée une fois par jour pour que les dates restent à jour.
- Lecture seule : toute modification renvoie 403 `demo_readonly` (y compris la page client QR de la démo).
- Isolée : marquée `demo` et `internal`, invisible dans l’espace plateforme et ses chiffres.
- Ajoute environ 65 Mo à la base. Pour la désactiver : `SIKA_DEMO=off npm start`.

## Bannières publicitaires sur la page d'accueil

Le carrousel de photos de la page d'accueil peut mettre en avant des établissements contre paiement.

- **Où :** Espace plateforme → onglet **Publicités** (réservé à l'équipe Sika).
- **Une bannière :**
  - une photo, un titre et un petit texte ;
  - un lien pour le bouton « Découvrir » : site, WhatsApp, Google Maps, Facebook, ou un numéro à appeler ;
  - l'établissement qui paie ;
  - des dates de diffusion.
- **Affichage :** pendant ses dates, la bannière remplace les photos du carrousel, avec la mention « Sponsorisé ». Sans bannière en cours, nos propres photos s'affichent.
- **Paiement :** le bouton « Paiement » crée une facture payée au nom de l'établissement. Elle apparaît dans l'onglet Factures.
- **Suivi :** vues et clics (chacun compté une fois par visiteur et par heure), pour montrer à l'établissement ce qu'il a obtenu.

## Commande au comptoir (à l’essai, établissements de test)

- Fonction `counter_orders` (`src/plans.js`, `testing: true`) : bouton **Nouvelle commande** sur l’écran Bar, avec un compte ou sur l’écran partagé « Bar / caisse » (`public/js/views/counter.js`).
- Commande `type: 'counter'`, sans table : `counter: { no, name }`, numéro qui repart à 1 chaque nuit. Libellé « Comptoir · Awa » ou « Comptoir · 12 » partout (`counterLabel` dans `src/venue.js`, `placeOf` dans `public/js/core.js`). L’ancienne vente à emporter « Comptoir » reste une vente à emporter.
- `POST /api/m/<module>/orders` accepte `serve: true` (boissons du bar servies aussitôt), `takerId` (« Prise par ») et `pay: { payments, customer }` avec `clientKey` : commande, service et paiement en une requête, tout ou rien. `POST …/orders/:id/items` accepte aussi `clientKey`, `serve` et `takerId`.
- L’écran partagé du bar a le droit `order` : au comptoir, à table, à emporter ; jamais une livraison.
- `GET …/closing` renvoie `tabs` (notes encore dues, sans bloquer) et `GET …/reports` renvoie `byPlace` (tables, comptoir, à emporter, livraison).
- Tests : `test/counter.test.js`.

## Commande en ligne et livraison (page publique sans QR)

- Réglages : menu **Clients → Commande en ligne**. On ouvre la page, on choisit son adresse (`/r/le-mbongui`), la vente à emporter (paiement au retrait possible), la livraison (zones avec frais et durée de trajet), le minimum de commande, le temps de préparation et les horaires (une fermeture avant l’ouverture passe minuit).
- Le client ouvre `https://<site>/r/<adresse>`, choisit **Livraison** (par défaut) ou **Je passe la chercher**, donne son nom, son téléphone et, en livraison, sa zone et son adresse.
- La livraison se paie **d’avance** par MTN ou Airtel Money, directement sur le compte marchand du restaurant. Tant que la caisse n’a pas confirmé le paiement, la commande n’apparaît pas en cuisine.
- Livreurs : rôle **Livreur** dans l’équipe. Ils voient seulement leurs courses et les courses libres (« Prendre la course », « Je pars », « Livrée »). Le gérant peut aussi choisir le livreur dans l’écran **Livraisons**.
- Au QR d’une table, trois choix : **Sur place** (par défaut), **À emporter** (emballée, remise au comptoir, réglée au comptoir) ou **Livraison** à une adresse (mêmes règles que la page en ligne).
- `npm run demo` (serveur arrêté) : sur une base qui a déjà Le Mbongui, active la commande en ligne d’exemple et ajoute livreur@lembongui.test.
- Le client suit sa commande en direct : Reçue → En cuisine → En route → Livrée, avec l’heure d’arrivée estimée.
- API : `GET /api/public/venue/:slug`, `POST /api/public/<module>/<id>/order` avec `mode: "takeaway" | "delivery"`, `GET /api/m/<module>/riders`.

### Carte et adresses de livraison

- **Prix selon la distance** (recommandé) : le restaurant place son établissement sur la carte et fixe des paliers (jusqu’à 3 km : 1 000 F, etc.). Le client touche « Choisir l’adresse de livraison » : une carte plein écran s’ouvre avec un point fixe au centre ; il déplace la carte, cherche une rue / un quartier / un lieu ou touche « Ma position ». L’adresse sous le point s’affiche toute seule, avec la distance, les frais et l’heure d’arrivée. Il ajoute un repère pour le livreur et confirme. Les 5 dernières adresses restent sur son téléphone (« Récentes »). Hors zone ou hors Congo-Brazzaville : la confirmation est bloquée. **Par quartiers** reste possible.
- Le livreur voit l’adresse, le repère et ouvre l’itinéraire dans Plans (iPhone) ou Google Maps (Android).
- Carte : [MapLibre GL](https://maplibre.org) (copiée dans `public/vendor/maplibre`, licence BSD) avec les fonds de carte gratuits d’[OpenFreeMap](https://openfreemap.org) (données OpenStreetMap), sans clé.
- Adresses (recherche et nom du lieu sous le point) : le navigateur appelle **uniquement notre serveur** (`GET /api/public/geo/reverse?lat=&lng=`, `GET /api/public/geo/search?q=&lat=&lng=`, voir `src/geo.js`), limité à 60 requêtes par minute et par adresse IP.
  - Par défaut : OpenStreetMap (Nominatim pour le nom du lieu, Photon pour la recherche), gratuit, limité au Congo, en français, une requête par seconde au plus, réponses gardées 24 h.
  - Pour une meilleure couverture : définir `GOOGLE_MAPS_API_KEY` (variable d’environnement du serveur) avec les API **Geocoding** et **Places** activées. Le serveur utilise alors Google, sans autre changement ; la clé ne quitte jamais le serveur.
- Pour changer de fond de carte : `STYLE` dans `public/js/map.js` et la politique de sécurité (`src/security.js`).
