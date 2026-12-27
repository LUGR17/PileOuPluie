// Pont natif de l'app PileOuPluie : expose les plugins Capacitor utilisés
// par l'interface partagée (public/app.js) sous window.PopNative.
// Bundlé en www/native.js par scripts/build-www.mjs (esbuild).
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Share } from "@capacitor/share";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar } from "@capacitor/status-bar";

window.PopNative = { App, Share, SplashScreen, StatusBar };
window.Capacitor = Capacitor;
