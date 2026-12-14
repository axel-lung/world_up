# Sécurité : serveur et incidents – World Up

Ce que le code ne peut pas faire seul : les réglages à poser sur le serveur et sur les comptes extérieurs, la restauration d'une sauvegarde, et la marche à suivre quand quelque chose va mal. Les règles que le code applique sont dans le cahier des charges, section « Sécurité, données personnelles et hébergement ».

Ce dépôt est public. Ne rien écrire ici de l'état réel du serveur : ni ce qui reste à faire, ni adresse, ni secret.

Les commandes se lancent dans le dossier du dépôt, sur le serveur. En préproduction, la base, son compte et les conteneurs s'appellent `worldup-staging` au lieu de `worldup`.

## Réglages à poser une fois

### Un compte de base de données limité

Sans lui, le site et le worker se connectent avec le compte propriétaire de la base, qui peut tout faire, y compris lancer des commandes sur la machine de la base. Avec lui, ils lisent et écrivent des lignes, rien d'autre, et ne peuvent pas réécrire le journal d'audit.

1. Créer un mot de passe sans caractère spécial : `openssl rand -hex 32`.
2. Dans `.env` : `APP_DATABASE_URL=postgres://worldup_app:<mot de passe>@worldup-db:5432/worldup`.
3. `docker compose up -d --build`. Le conteneur de migration crée le compte et lui donne ses droits.
4. Vérifier : `docker compose logs worldup-migrate` dit « Rights of the app account granted ».

Pour changer ce mot de passe plus tard : le remplacer dans `.env`, puis relancer l'étape 3.

### Des sauvegardes chiffrées, copiées ailleurs

**Chiffrement.** Les sauvegardes contiennent les adresses e-mail et les dates de naissance des joueurs.

1. Sur son propre ordinateur, jamais sur le serveur, installer [age](https://github.com/FiloSottile/age) et lancer `age-keygen -o worldup-backup.key`.
2. Mettre la clé publique affichée (`age1...`) dans `.env` : `BACKUP_AGE_RECIPIENT=age1...`.
3. Ranger `worldup-backup.key` dans son gestionnaire de mots de passe, et une seconde copie hors ligne. **Sans cette clé, aucune sauvegarde ne s'ouvre, et personne ne peut la refaire.**

**Copie hors du serveur.** Une panne ou une intrusion sur le serveur emporterait sinon aussi les sauvegardes.

1. Créer un espace de stockage compatible S3 chez un hébergeur de l'Union européenne, autre que celui du serveur. Il doit être privé.
2. Y activer le versionnage, et une règle de cycle de vie qui efface les fichiers et leurs anciennes versions au bout de 14 jours. C'est la durée annoncée aux joueurs sur `/privacy`.
3. Créer une clé d'accès limitée à cet espace, qui peut écrire mais pas effacer. Un intrus sur le serveur ne pourra pas détruire les copies.
4. Remplir les variables `BACKUP_S3_*` de `.env` (`.env.example` les décrit).
5. `docker compose up -d --build`, puis vérifier tout de suite : `docker compose run --rm worldup-backup once`. La commande finit par « Backup done », et le fichier apparaît dans l'espace de stockage.
6. Signer le contrat de sous-traitance de cet hébergeur, et l'ajouter au [registre des traitements](registre-des-traitements.md) et à `/privacy`.

Si aucune sauvegarde ne réussit pendant 26 heures, un e-mail part à `ADMIN_EMAIL`.

### Le serveur

- SSH : connexion par clé seulement (`PasswordAuthentication no`), pas de connexion directe de `root` (`PermitRootLogin no`).
- Pare-feu : seuls SSH, 80 et 443 ouverts. Un port publié par Docker passe outre `ufw` : vérifier aussi que `docker ps` ne montre de port sur `0.0.0.0` que pour Traefik.
- Mises à jour de sécurité automatiques du système (`unattended-upgrades` sous Debian et Ubuntu). Reconstruire les images au moins une fois par mois, pour les correctifs d'Alpine, de Node et de PostgreSQL : `docker compose build --pull && docker compose up -d`.
- Fichiers : `chmod 600 .env` et `chmod 700 backups`.
- Le groupe `docker` équivaut à `root` : n'y mettre que le compte qui déploie.

### Traefik

- Tableau de bord désactivé, ou protégé et jamais exposé sur Internet (`--api.insecure` absent).
- Pas de `forwardedHeaders.insecure` : les limites par adresse IP du site se fient à l'en-tête `X-Forwarded-For`, que Traefik doit écrire lui-même. Si un CDN passe un jour devant, déclarer ses adresses dans `forwardedHeaders.trustedIPs`.
- Redirection de HTTP vers HTTPS.
- Socket Docker monté en lecture seule, ou mieux, derrière un proxy qui n'autorise que la lecture des conteneurs.
- Journaux d'accès : désactivés, ou avec une durée de conservation écrite dans `/privacy` et dans le registre.
- Les autres sites du serveur partagent le réseau `traefik` et peuvent joindre `worldup-web` directement : les tenir à jour aussi.

### Le domaine et les e-mails

- SPF et DKIM : les enregistrements que Brevo demande.
- DMARC : `p=none` ne bloque rien. Après quelques semaines de rapports sans erreur, passer à `p=quarantine`, puis à `p=reject` : plus personne ne peut écrire aux joueurs au nom du domaine.
- CAA : n'autoriser que l'autorité qui délivre les certificats du site, par exemple `0 issue "letsencrypt.org"`.

### Les comptes extérieurs

Chacun de ces comptes peut prendre le contrôle du jeu. Un mot de passe unique et la double authentification pour tous :

- la boîte mail de `ADMIN_EMAIL`, la plus importante : elle permet de réinitialiser les autres ;
- le compte Google, s'il porte la même adresse, la Play Console, Google Cloud et Firebase ;
- GitHub ;
- l'hébergeur du serveur et celui des sauvegardes ;
- le registraire du domaine ;
- Brevo.

Garder les codes de secours du back-office hors ligne, pas dans la boîte mail.

### Une surveillance extérieure

Les alertes partent du serveur : s'il est éteint, il ne prévient personne. Un service de surveillance extérieur doit appeler `https://<domaine>/api/health` toutes les quelques minutes et prévenir quand la réponse n'est pas 200.

## Vérifier après un déploiement

| Vérification | Commande ou geste | Attendu |
| --- | --- | --- |
| En-têtes de sécurité | `curl -sI https://<domaine>/ \| grep -iE 'strict-transport\|content-security\|x-content'` | Les trois en-têtes |
| Compte limité | `docker compose exec worldup-db psql -U worldup -d worldup -c "SELECT DISTINCT usename FROM pg_stat_activity WHERE datname = 'worldup'"` | `worldup_app`, et `worldup` pour cette commande elle-même |
| Sauvegarde | `docker compose run --rm worldup-backup once` | « Backup done: worldup-....dump.age » |
| Alertes | Se connecter au back-office | E-mail « connexion au back-office » dans la minute |
| Ports | Depuis une autre machine, `nmap -Pn <domaine>` | SSH, 80 et 443 seulement |

## Restaurer une sauvegarde

À essayer avant l'ouverture, puis une fois par trimestre, en préproduction plutôt qu'en production.

1. Sur l'ordinateur qui a la clé, déchiffrer : `age -d -i worldup-backup.key -o worldup.dump worldup-2026-12-14.dump.age`. Copier `worldup.dump` sur le serveur.
2. Arrêter ce qui écrit dans la base, et garder une copie de son état actuel :

   ```sh
   docker compose stop worldup-web worldup-worker
   docker compose run --rm worldup-backup once
   ```

3. Remplacer la base :

   ```sh
   docker compose exec worldup-db dropdb -U worldup --force worldup
   docker compose exec worldup-db createdb -U worldup worldup
   docker compose exec -T worldup-db pg_restore -U worldup -d worldup --no-owner --no-privileges --exit-on-error < worldup.dump
   ```

4. Relancer. Les migrations s'appliquent, et le compte limité retrouve ses droits : `docker compose up -d`.
5. Effacer le fichier en clair, sur le serveur et sur l'ordinateur : `shred -u worldup.dump`.

Une sauvegarde ramène aussi ce qui a été effacé depuis : comptes supprimés par leur joueur, joueurs bannis ensuite. Le journal des bannissements postérieurs est dans la copie de l'étape 2 ; les refaire. Les photos des cartes ne sont pas dans la base : sur un nouveau serveur, les recréer avec l'import du catalogue.

## En cas d'incident

### Compte administrateur compromis

Signes : un e-mail « connexion au back-office » ou « double authentification activée » que personne n'attendait.

1. **Fermer le back-office.** Vider `ADMIN_EMAIL` dans `.env`, puis `docker compose up -d`. `/admin` répond alors 404 à tout le monde.
2. **Fermer ses sessions** (`docker compose exec worldup-db psql -U worldup -d worldup`) :

   ```sql
   DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = '<adresse>');
   ```

3. **Reprendre la boîte mail** : nouveau mot de passe, autres appareils déconnectés, double authentification, règles de transfert et adresse de secours vérifiées. Faire de même avec le compte Google de cette adresse. Tant que la boîte n'est pas sûre, les étapes suivantes ne servent à rien.
4. **Changer le mot de passe du jeu** par « Mot de passe oublié », puis retirer l'ancienne double authentification (voir « Application d'authentification perdue »).
5. **Lire ce qui a été fait** :

   ```sql
   SELECT created_at, action, target_type, target_id, details FROM audit_log ORDER BY created_at DESC LIMIT 200;
   ```

   Défaire les changements depuis le back-office (cartes, règles, bannissements), ou restaurer une sauvegarde.
6. **Rouvrir** : remettre `ADMIN_EMAIL`, `docker compose up -d`, se connecter et installer la double authentification aussitôt.
7. Le back-office montre les adresses des joueurs : traiter aussi l'incident comme une fuite de données, ci-dessous.

### Application d'authentification perdue

Un code de secours suffit pour entrer. S'ils sont perdus aussi, sur le serveur :

```sql
BEGIN;
DELETE FROM two_factors WHERE user_id = (SELECT id FROM users WHERE email = '<adresse>');
UPDATE users SET two_factor_enabled = false WHERE email = '<adresse>';
DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = '<adresse>');
COMMIT;
```

Se connecter ensuite tout de suite et réinstaller l'application : entre les deux, le mot de passe seul protège le compte.

### Beaucoup d'échecs de connexion

L'e-mail « beaucoup d'échecs de connexion » signale en général des mots de passe volés ailleurs et essayés ici.

- Les limites ralentissent déjà l'attaque : 10 connexions par quart d'heure et par adresse IP, 20 échecs par heure et par adresse e-mail.
- Si elle dure, repérer les adresses IP dans les journaux de Traefik (activés le temps de l'incident) et les bloquer au pare-feu, dans la chaîne `DOCKER-USER` : les règles ordinaires ne s'appliquent pas aux conteneurs.
- Un joueur dont le compte a été ouvert par un autre : lui demander de passer par « Mot de passe oublié », qui déconnecte tous ses appareils.

### Secret divulgué ou serveur compromis

Un serveur où quelqu'un est entré ne se nettoie pas : en monter un neuf, y cloner le dépôt et y restaurer une sauvegarde antérieure à l'intrusion. Remplacer ensuite tous les secrets. Pour un seul secret divulgué, remplacer celui-là.

| Secret | Comment le remplacer | Effet |
| --- | --- | --- |
| `AUTH_SECRET` | `openssl rand -base64 32` | Tout le monde est déconnecté ; la double authentification est à réinstaller (voir plus haut), car il la chiffre |
| `POSTGRES_PASSWORD` | `ALTER ROLE worldup PASSWORD '...'` dans `psql`, puis `.env` (cette variable et `DATABASE_URL`) | Aucun ; changer `.env` seul ne suffit pas |
| `APP_DATABASE_URL` | Nouveau mot de passe dans `.env` | Aucun |
| `BREVO_API_KEY`, `GOOGLE_CLIENT_SECRET`, `FCM_SERVICE_ACCOUNT`, `BACKUP_S3_*` | Nouvelle clé chez le fournisseur, l'ancienne supprimée | Aucun |
| `VAPID_PRIVATE_KEY` | `npx web-push generate-vapid-keys` (les deux clés) | Les joueurs doivent réactiver les notifications du site |
| Clé `age` | Nouvelle paire ; garder l'ancienne 14 jours pour les anciennes copies | Aucun |
| Clé d'envoi Android | Play Console, réinitialisation de la clé d'importation | Prochaine version de l'application seulement |

Puis `docker compose up -d`.

### Fuite de données personnelles

Le délai court dès que l'éditeur a connaissance de la fuite, même s'il n'en sait pas tout.

1. **Arrêter la fuite**, et garder les traces : `docker compose logs --timestamps > incident.log`, une sauvegarde, l'heure de chaque constat.
2. **Évaluer** : quelles données, combien de joueurs, quelles conséquences pour eux. La base contient adresses e-mail, dates de naissance, pseudos et mots de passe hachés (argon2id).
3. **Prévenir la CNIL dans les 72 heures**, par son téléservice de notification, sauf si la fuite ne présente aucun risque pour les joueurs (RGPD, article 33). Une première notification incomplète est acceptée ; passé 72 heures, il faut motiver le retard.
4. **Prévenir les joueurs** sans attendre si le risque est élevé pour eux (article 34) : ce qui s'est passé, les données concernées, ce qu'ils doivent faire. Par exemple, changer leur mot de passe, ici et partout où ils l'utilisent.
5. **L'écrire au registre des violations**, même sans notification : les faits, les effets, les mesures prises. Le garder hors de ce dépôt.
