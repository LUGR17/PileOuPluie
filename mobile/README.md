# PileOuPluie — application mobile

Passage du site à l'app mobile (décision du 27 décembre 2026 : **app uniquement
à terme**). Choix technique : **Capacitor 9**, qui embarque l'interface web
existante (`../public`) dans une coque native iOS/Android. Aucune réécriture,
un seul code d'interface pour le site et l'app ; le serveur Fly.io reste
l'API (comptes, pronostics, ligues, résultats).

- App ID : `fr.pileoupluie.app` — **à valider avant création sur les stores**,
  il devient définitif après la première publication.
- Version : 1.0 (versionCode / build 1), Android min API 26 (Android 8),
  cible API 37, iOS min 16.

## Ce qui a été fait le 27 décembre 2026

1. **Serveur prêt pour l'app** (`server/index.mjs`) :
   - CORS limité aux origines locales de l'app (`capacitor://localhost`,
     `https://localhost`), aucun site tiers autorisé ;
   - session par jeton Bearer pour l'app (les cookies `SameSite=Lax` ne
     traversent pas l'origine locale), cookie HttpOnly inchangé pour le web ;
     le jeton n'est renvoyé en JSON qu'aux clients annonçant
     `X-Pop-Client: app` ;
   - `DELETE /api/account` : suppression du compte (mot de passe confirmé)
     ou du profil invité, cascade complète — exigée par l'App Store
     (règle 5.1.1(v)) et Google Play dès qu'un compte peut être créé ;
   - bouton « Supprimer mon compte / mon profil » dans l'interface, page
     confidentialité mise à jour.
2. **Interface partagée** (`public/app.js`) : détection native, API appelée
   sur `https://pileoupluie.fly.dev`, jeton stocké sur l'appareil, partage
   natif du code de ligue, barre de statut aux couleurs du jeu, bouton
   retour Android, splash masqué après chargement. Le web ne change pas.
3. **Projet Capacitor** (`mobile/`) : `www/` généré depuis `public/` par
   `scripts/build-www.mjs` (liens réécrits en relatif, fichiers SEO exclus,
   pont natif bundlé par esbuild), projets `android/` et `ios/` générés,
   icônes et splash produits depuis le logo SVG (`scripts/make-assets.mjs`
   + `@capacitor/assets`, 87 fichiers Android, 10 iOS). Au passage,
   `public/icon-192.png`, `icon-512.png` et `og-image.png` régénérés
   (absents du dépôt GitHub).
4. **Tests** : 35/35 verts, dont 5 nouveaux (`tests/mobile-api.test.mjs` :
   CORS, jeton Bearer, non-exposition du jeton au web, suppression de
   compte et de profil invité).
5. **CI** (`.github/workflows/mobile.yml`) : APK Android de debug +
   build iOS simulateur à chaque changement mobile. La compilation locale
   Android n'a pas pu être vérifiée dans l'environnement Muse du
   27 décembre (démon Gradle inopérant dans cette VM) ; la CI GitHub est
   le juge de paix, et la compilation iOS exige de toute façon un Mac
   (ou un runner macOS, ce que fait la CI).

## Commandes

```bash
cd mobile
npm install
npm run sync        # régénère www/ depuis ../public puis cap sync
npm run android     # ouvre Android Studio
npm run ios         # ouvre Xcode (Mac requis)
npm run assets      # régénère icônes/splash depuis resources/
```

Après toute modification de `public/`, relancer `npm run sync` avant de
construire l'app. Après modification du serveur, redéployer Fly.io :
**l'app ne fonctionnera contre la production qu'une fois le serveur
redéployé** (CORS + jeton Bearer n'existent pas encore en ligne au
27 décembre 2026).

## Reste à faire pour publier

### Comptes stores (à créer par Lucas, paiement par carte)
- **Google Play Console** : 25 USD une seule fois. Compte personnel créé
  après le 13 novembre 2023 = test fermé obligatoire avec **12 testeurs
  pendant 14 jours consécutifs** avant la production (prévoir 3 à 5
  semaines au total). Un compte organisation évite ce test mais exige une
  structure légale (D-U-N-S).
- **Apple Developer Program** : 99 USD par an. En individuel, le nom légal
  apparaît comme vendeur ; en organisation, D-U-N-S requis.
- Signature : keystore Android à générer et sauvegarder précieusement
  (perte = impossibilité de mettre à jour l'app, sauf Play App Signing),
  certificats/profils Apple via Xcode ou la CI.

### Avant soumission
- [ ] Valider l'App ID `fr.pileoupluie.app` (ou le changer partout :
      `capacitor.config.json`, `android/app/build.gradle`,
      projet Xcode) avant création sur les stores.
- [ ] Redéployer le serveur sur Fly.io, puis tester l'app réelle contre la
      production (invité, compte, pronostic, ligue, suppression).
- [ ] Fiches stores : captures d'écran téléphone, description, catégorie
      (Jeux / Puzzle ou Météo), classification d'âge, URL de
      confidentialité (`https://pileoupluie.fly.dev/privacy` tant que le
      site vit ; prévoir une page stable si le site disparaît).
- [ ] Déclarations : sécurité des données (Google Play) et étiquette de
      confidentialité (Apple) — données collectées : pseudo/prénom,
      pronostics ; aucun traceur, aucune publicité à ce stade.
- [ ] Notifications push (rappel 20 h 30 résultats / avant 23 h
      pronostics) : plugin `@capacitor/push-notifications` + Firebase
      (Android) et APNs (iOS) + envoi côté serveur. Pas encore fait,
      c'est le levier de rétention principal d'un jeu quotidien.
- [ ] Monétisation : avant tout revenu, régler la licence Open-Meteo
      (gratuit = non commercial) — plan payant ou Météo-France
      (Licence Ouverte). Achats intégrés via les stores (commission
      15–30 %), pas de paiement externe pour du contenu numérique.
- [ ] Hébergement : le crédit Fly.io expire le 1er janvier 2027 sans carte
      bancaire ; l'app dépend du serveur, donc trancher avant.

### Risques de revue connus
- App « site emballé » : Apple (règle 4.2) peut rejeter une app sans
  valeur native. Parade : notifications push, partage natif (déjà là),
  haptique, mode hors-ligne partiel (dernier état en cache).
- Aucune récupération de mot de passe : choix assumé, indiqué à
  l'inscription ; les stores ne l'exigent pas, mais un compte perdu =
  un joueur perdu.
