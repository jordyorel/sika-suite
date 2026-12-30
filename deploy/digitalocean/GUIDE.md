# Mettre Sika Suite en ligne sur DigitalOcean, sans aide

Ce guide se suit de haut en bas, une commande à la fois. Comptez environ une heure la première fois.
Dans les commandes, remplacez toujours :

- `IP` par l'adresse du serveur (exemple : `164.90.1.2`) ;
- `app.mondomaine.com` par votre vraie adresse.

Les commandes se tapent dans l'application **Terminal** du Mac. « Sur le serveur » veut dire : après
avoir tapé `ssh root@IP`. Pour revenir au Mac : `exit`.

**Comment ça marche :** un seul serveur (« Droplet ») fait tourner l'application, le HTTPS et la
sauvegarde. La base **PostgreSQL** tourne sur ce même serveur, dans Docker, fermée à Internet. Rien d'autre à louer,
et rien à installer à la main : ni PostgreSQL, ni Node.js, ni Nginx, ni PM2. `deploy.sh` s'en occupe.

---

## Étape 0. Ouvrir le projet sur le Mac

```bash
cd ~/Documents/Development/projects/sika-suite-parcours-client
git status
```

Toutes les commandes `deploy/…` de ce guide se lancent depuis ce dossier.

## Étape 1. La clé SSH (pour entrer dans le serveur sans mot de passe)

```bash
cat ~/.ssh/id_ed25519.pub
```

Une ligne qui commence par `ssh-ed25519` s'affiche : copiez-la en entier. Si le fichier n'existe pas,
créez-le avec `ssh-keygen -t ed25519` (Entrée à chaque question), puis recommencez.
Ne donnez jamais à personne le fichier du même nom **sans** `.pub`.

## Étape 2. Créer le serveur

Sur digitalocean.com : **Create → Droplets**.

| Choix | Prendre |
| --- | --- |
| Région | une ville d'Europe (Frankfurt, Amsterdam ou London) |
| Image | **Ubuntu 24.04 LTS** |
| Taille | **Basic**, **2 Go** de mémoire |
| Connexion | **SSH Key** → ajouter la clé copiée à l'étape 1 |
| Backups | cocher (copie hors du serveur, en plus de nos sauvegardes) |

**Ne prenez pas** la base PostgreSQL de DigitalOcean ni « App Platform » : la base est déjà comprise.

Une fois le serveur créé, copiez son adresse IP et vérifiez l'accès :

```bash
ssh root@IP
```

Répondez `yes` à la première question. Si vous voyez `root@…`, c'est bon : tapez `exit`.

## Étape 3. Brancher le nom de domaine

Chez le vendeur du domaine, partie « DNS », ajoutez :

| Type | Nom | Valeur |
| --- | --- | --- |
| A | `app` | l'IP du serveur |

Puis vérifiez. Cela peut prendre de quelques minutes à quelques heures :

```bash
dig +short app.mondomaine.com
```

**Attendez que l'IP du serveur s'affiche avant de continuer.**

**Avec Cloudflare** (nuage orange) : `dig` affiche les adresses de Cloudflare, pas celle du serveur, c'est
normal. Dans Cloudflare, *SSL/TLS* doit être sur **Full (strict)**, sinon le site tourne en boucle. Pour
`mondomaine.com` seul, le nom est `@` ; ajoutez aussi `www`, qui renvoie vers lui.

## Étape 4. Mettre en ligne

```bash
deploy/digitalocean/deploy.sh root@IP app.mondomaine.com
```

La première fois, cela installe tout et prend plusieurs minutes. C'est réussi quand la dernière ligne est :

```
En ligne : https://app.mondomaine.com (version …)
```

## Étape 5. Envoyer vos données

Établissements, cartes, photos, comptes et commandes de ce Mac :

```bash
deploy/digitalocean/envoyer-base.sh root@IP
```

Répondez `oui`. C'est réussi quand vous lisez `Base en place.`

⚠️ Cette commande **remplace** la base du serveur. Ne la lancez **plus jamais** une fois que de vrais
clients commandent : leurs commandes sont sur le serveur, pas sur le Mac.

## Étape 6. Avant d'ouvrir au public

**a) Vous donner l'accès à l'espace plateforme** (équipe Sika), avec un compte qui existe déjà :

```bash
ssh root@IP docker exec sika-app-1 node scripts/superadmin.js votre@email.com
```

Déconnectez-vous puis reconnectez-vous : « Espace plateforme » apparaît dans le menu.

**b) Changer les mots de passe des comptes de test** (adresses en `.test`), car certains sont écrits
dans le projet, et le projet est visible sur GitHub :

- dans l'espace plateforme : ouvrir l'établissement, puis le compte, et créer un mot de passe provisoire ;
- ou, connecté comme propriétaire : *Équipe & codes PIN* → *Comptes de l’application* → la personne → *Nouveau mot de passe*.

Un compte qui ne sert pas peut simplement être désactivé au même endroit.

**c) Vérifier avec un vrai téléphone, en 4G :**

- [ ] la page d'accueil et `/docs/` s'ouvrent, avec le cadenas ;
- [ ] la connexion marche, la carte et les photos sont là ;
- [ ] télécharger un QR code **depuis la nouvelle adresse** et le scanner ;
- [ ] commander, préparer en cuisine, encaisser ;
- [ ] faire une livraison : prête → livreur choisi → « Le livreur part » → « Livrée » ;
- [ ] installer l'icône et activer les notifications.

**d) Réimprimer tous les QR codes** : ceux faits avec l'adresse ngrok ne marchent qu'avec ngrok.

---

# La vie de tous les jours

## Publier une modification

```bash
npm test                               # la fin doit dire : fail 0
git add -A
git commit -m "Ce que j'ai changé"
git push
deploy/digitalocean/deploy.sh root@IP
```

Seul ce qui est commité part en ligne. La base est sauvegardée avant. Si la nouvelle version ne démarre
pas, l'ancienne revient toute seule. Coupure : quelques secondes.

Après une modification de l'aide (`docs-site/`) ou de la page `/app/` (`client/`), reconstruisez-les
**avant** de commiter :

```bash
npm --prefix docs-site install && npm run docs:build            # aide
npm --prefix client install && npm --prefix client run build    # page /app/
```

## Revenir à une ancienne version

```bash
git log --oneline -10          # repérer le code de la bonne version
git checkout CODE
deploy/digitalocean/deploy.sh root@IP
git checkout main
```

Les versions d'avant ce guide ne contiennent pas `deploy.sh` : on ne peut pas y revenir ainsi.

## Changer un réglage

```bash
ssh root@IP
nano /opt/sika/.env            # Ctrl+O puis Entrée pour enregistrer, Ctrl+X pour sortir
exit
deploy/digitalocean/deploy.sh root@IP
```

| Réglage | Sert à |
| --- | --- |
| `DOMAIN` | l'adresse du site |
| `POSTGRES_PASSWORD` | mot de passe de la base, tiré au hasard à l'installation : **ne pas y toucher** |
| `SIKA_SUPERADMINS` | e-mails de l'équipe Sika, séparés par des virgules |
| `SIKA_DEMO` | `off` retire la démo publique |
| `SIKA_TEST_CODE` | code à taper dans l'appli SIKA (Moi → Accès de test) pour voir les établissements test masqués ; le changer ferme l'accès à tous les téléphones |
| `SIKA_APP_URL` | adresse pour installer l'appli SIKA, proposée sur la page d'une vidéo partagée ; vide tant qu'elle n'est pas sur les magasins |
| `GOOGLE_MAPS_API_KEY` | facultatif |

Changer de domaine : `deploy/digitalocean/deploy.sh root@IP nouveau.domaine.com`, puis réimprimer les QR codes.

## Sauvegardes

Automatiques : une par jour et une avant chaque mise à jour, gardées 14 jours.

```bash
ssh root@IP ls -lh /opt/sika/backups                               # les voir
scp root@IP:/opt/sika/backups/NOM.dump ~/Documents/                  # en copier une sur le Mac
ssh root@IP docker exec sika-backup-1 sh /sika/backup.sh once      # en faire une maintenant
```

Copiez-en une sur le Mac chaque semaine.

Les vidéos des établissements sont dans `/opt/sika/videos`, hors de ces sauvegardes : seule la copie du serveur chez
DigitalOcean (Backups, étape 2) les garde.

**Remettre une sauvegarde** (ce qui a été saisi depuis ne sera plus visible). Sur le serveur, en
remplaçant `NOM.dump` :

```bash
bash /opt/sika/releases/$(cat /opt/sika/version)/deploy/digitalocean/restaurer.sh NOM.dump
```

La base actuelle est sauvegardée avant. Si la remise échoue, elle reste en place.

---

# En cas de problème

Toujours commencer par ces deux commandes :

```bash
ssh root@IP docker ps                                 # 4 lignes : sika-db-1, sika-app-1, sika-caddy-1, sika-backup-1
ssh root@IP docker logs --tail 50 sika-app-1          # les derniers messages de l'application
```

| Ce que vous voyez | Quoi faire |
| --- | --- |
| `Permission denied (publickey)` | La clé SSH n'est pas sur le serveur. Ajoutez-la par la console web du Droplet, dans `/root/.ssh/authorized_keys`. |
| `Connection timed out` en SSH | Mauvaise IP, ou Droplet éteint : vérifiez sur DigitalOcean. |
| Le site ne s'ouvre pas, ou pas de cadenas | `dig +short app.mondomaine.com` doit donner l'IP ; sinon, corrigez le DNS. Puis `ssh root@IP docker restart sika-caddy-1` et lisez `ssh root@IP docker logs --tail 50 sika-caddy-1`. |
| Erreur 502 | L'application est arrêtée : lisez ses messages, puis `ssh root@IP docker restart sika-app-1`. |
| `La nouvelle version ne répond pas` | L'ancienne est remise. La cause est dans le message affiché : corrigez, commitez, relancez. |
| `Could not get lock /var/lib/dpkg` | Le serveur neuf finit ses propres installations : attendez 5 minutes et relancez `deploy.sh`. |
| Ma modification n'apparaît pas | Elle n'est pas commitée (`git status`), ou le téléphone garde l'ancienne page : fermez et rouvrez l'app. |
| Base vide, pas d'établissement | L'étape 5 n'a pas été faite. |
| `PostgreSQL : …` dans les messages | La base ne répond pas : lisez `ssh root@IP docker logs --tail 50 sika-db-1`, puis `ssh root@IP docker restart sika-db-1`. L'application s'y reconnecte seule. |
| Trop de redirections | Cloudflare n'est pas sur « Full (strict) » (étape 3). |
| Mot de passe oublié | Comme à l'étape 6 b. |
| Tout est bloqué | `ssh root@IP reboot` : tout redémarre seul en quelques minutes. |

**À ne jamais faire :** effacer `/opt/sika/postgres`, `/opt/sika/videos`, `/opt/sika/backups` ou `/opt/sika/.env`, ou détruire le Droplet sans avoir
copié une sauvegarde sur le Mac.

---

# Démo depuis le Mac, sans DigitalOcean

Deux fenêtres de Terminal ouvertes dans le dossier du projet, le Mac branché et sans mise en veille :

```bash
npm run db
PORT=3000 PUBLIC_URL=https://flyable-cabana-gravel.ngrok-free.dev npm start
```

```bash
ngrok http 3000 --region eu
```

`EADDRINUSE` : l'application tourne déjà, ne la relancez pas. `Ctrl+C` arrête le programme de la fenêtre.
