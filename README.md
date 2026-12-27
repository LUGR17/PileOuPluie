# PileOuPluie — site public

Jeu météo quotidien autonome, déployé sur Fly.io : https://pileoupluie.fly.dev

- Une ville de France par jour pour tout le monde (88 villes en rotation déterministe, sans répétition avant un cycle complet), 3 données numériques à estimer, score sur 100 (chaque donnée vaut un tiers).
- Révélation à 20 h 30, pronostics jusqu'à 23 h la veille, mesures 0 h–20 h Europe/Paris, résultats à 20 h 30, calculés paresseusement au premier accès (aucun cron nécessaire, la machine Fly s'arrête automatiquement).
- Graphique historique même jour calendaire depuis 1950 (Open-Meteo archive ERA5, repli NASA POWER 1981→ signalé dans l'interface).
- Compte facultatif pseudo + mot de passe (scrypt salé, session 90 jours), mode invité avec prénom, aucune récupération de mot de passe.
- Ligues privées par code, classements national quotidien et hebdomadaire (meilleurs 5 jours), entraînement sur jours passés réels.
- Données météo : Open-Meteo (attribution dans l'interface). Attention : l'offre gratuite Open-Meteo est non commerciale ; prévoir une offre payante ou Météo-France avant monétisation.

## Technique

- Node.js sans dépendance (`node:http`, `node:sqlite`), base SQLite sur volume Fly persistant.
- `server/lib.mjs` : logique pure (villes, rotation, métriques, score, dates Paris).
- `server/index.mjs` : API + statique + météo avec cache serveur.
- Protections (audit 26/12/2026) : limitation de débit par IP sur entraînement (30/h), historique (60/h), jonction de ligue (20/15 min), invité (60/h), inscription (20/h) et échecs de connexion (30/15 min par IP, en plus de 10/15 min par IP+pseudo) ; déduplication des fetchs météo simultanés + cache négatif 60 s après échec ; purge paresseuse (sessions expirées, manches d'entraînement > 7 jours, tentatives anciennes) ; HSTS en HTTPS.
- `public/` : interface mobile-first en français, pages `/privacy` et `/regles`.

## Commandes

```bash
npm test                                   # tests automatisés
PORT=8791 node server/index.mjs            # lancement local
~/workspace/tools/flyctl/bin/flyctl deploy --ha=false   # déploiement (1 machine)
```

Hébergement : 1 machine shared-cpu-1x 512 Mo à Francfort (fra), auto-stop/auto-start, min 0, volume `pileoupluie_data` 1 Go. Sans carte bancaire, Fly arrête la machine d'essai après 5 minutes d'activité ; elle redémarre automatiquement à la requête suivante (quelques secondes de latence à froid).

## Application mobile

Depuis le 27 décembre 2026, le projet passe en application mobile (app
uniquement à terme) via Capacitor 9, dans `mobile/` : même interface que le
site, coques natives iOS/Android, icônes et splash générés, CI GitHub pour
construire l'APK et le build iOS. Le serveur expose pour l'app un CORS
limité à ses origines locales, une session par jeton Bearer et la
suppression de compte (`DELETE /api/account`, exigée par les stores).
Détails, coûts des stores et étapes restantes : voir `mobile/README.md`.
Attention : l'app exige le serveur redéployé sur Fly.io pour fonctionner
contre la production.
