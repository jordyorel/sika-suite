# Sika Caisse (Android, caisse Sunmi)

Petite appli qui ouvre Sika en plein écran sur une caisse Sunmi et ajoute ce qu'un navigateur
ne sait pas faire :

- **Impression directe** des tickets de caisse, bons cuisine et bons de remboursement sur
  l'imprimante intégrée, sans fenêtre d'impression (coupe automatique sur les modèles à massicot).
- **Tiroir-caisse** : il s'ouvre à chaque encaissement en espèces (prise RJ12 des Sunmi de comptoir).
- **Hors ligne** : c'est l'appli web elle-même (service worker + file d'attente) qui garde commandes
  et paiements pendant une coupure ; l'appli Android ne fait que l'héberger.

Ailleurs (ordinateur, téléphone, autre tablette), Sika garde la fenêtre d'impression du navigateur.

## Matériel conseillé

Sunmi de comptoir avec imprimante 80 mm intégrée et prise tiroir RJ12 (série T : T2s, T3…),
Android 9 ou plus récent. Les portables (V2, V2s…) impriment mais n'ont pas de prise tiroir.

## Construire l'APK

Deux façons, au choix :

1. **GitHub** (rien à installer) : onglet *Actions* du dépôt > *Sika Caisse (Android)* >
   *Run workflow*. L'APK est dans *Artifacts* > `sika-caisse-apk` à la fin du run.
2. **Android Studio** (gratuit) : *Open* > dossier `android/`, puis *Build > Build APK(s)*.

L'adresse du serveur proposée au premier lancement se règle dans `gradle.properties`
(`sika.server`). Elle se change ensuite dans Sika : *Mon établissement > Impression des tickets >
Changer l'adresse du serveur*.

## Essayer avant la mise en ligne (serveur sur le Mac)

Le Mac et la caisse sur le même Wi-Fi : lancer `npm start` sur le Mac, noter son adresse
(Réglages > Wi-Fi > Détails, par exemple 192.168.1.10), puis saisir `192.168.1.10:3000` au
premier lancement de l'appli. L'impression et le tiroir marchent pareil. Limite de ce mode :
en simple http, Android n'active pas le service worker, donc l'appli ne peut pas être *rouverte*
sans réseau ; tant qu'elle reste ouverte, les commandes et paiements hors ligne sont bien gardés.
Une fois Sika en ligne en https, tout le mode hors ligne fonctionne.

## Installer sur la caisse

Copier l'APK sur la caisse (clé USB ou lien), l'ouvrir et autoriser l'installation depuis cette
source. Au premier lancement, saisir l'adresse du serveur Sika, se connecter une fois avec du
réseau : ensuite la caisse continue de fonctionner pendant les coupures.
