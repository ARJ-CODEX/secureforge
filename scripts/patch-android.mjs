/* Patch the Capacitor-generated Android project — A.R.J.
   SecureForge is an offline vault: remove the template INTERNET
   permission, force cleartext off, disable Android auto-backup of the
   vault storage (allowBackup=false), set FLAG_SECURE so the vault
   never appears in screenshots or the recent-apps snapshot, and stamp
   versionName/versionCode from package.json so the APK version can
   never drift from the app. Idempotent; safe to run on every build.
   Usage: node scripts/patch-android.mjs [androidDir] */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const androidDir = process.argv[2] || join(root, "android");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const [maj, min, pat] = pkg.version.split(".").map(Number);
const versionCode = maj * 10000 + min * 100 + pat;
const manifestPath = join(androidDir, "app", "src", "main", "AndroidManifest.xml");
const gradlePath = join(androidDir, "app", "build.gradle");
if (!existsSync(manifestPath) || !existsSync(gradlePath)) {
  console.error("Android project not generated yet — run cap add android first.");
  process.exit(1);
}

let manifest = readFileSync(manifestPath, "utf8");
manifest = manifest.replace(/\s*<uses-permission[^>]*android\.permission\.INTERNET[^>]*\/>/g, "");
manifest = manifest.replace(/android:usesCleartextTraffic="true"/g, 'android:usesCleartextTraffic="false"');
manifest = manifest.replace(/android:allowBackup="true"/g, 'android:allowBackup="false"');
if (!manifest.includes("usesCleartextTraffic"))
  manifest = manifest.replace("<application", '<application android:usesCleartextTraffic="false"');
if (!manifest.includes("allowBackup"))
  manifest = manifest.replace("<application", '<application android:allowBackup="false"');
writeFileSync(manifestPath, manifest);

let gradle = readFileSync(gradlePath, "utf8");
gradle = gradle.replace(/versionCode\s+\d+/, "versionCode " + versionCode)
  .replace(/versionName\s+"[^"]*"/, 'versionName "' + pkg.version + '"');
writeFileSync(gradlePath, gradle);

// FLAG_SECURE in the generated MainActivity (Java or Kotlin template).
function findMainActivity(dir) {
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      const hit = findMainActivity(full);
      if (hit) return hit;
    } else if (/^MainActivity\.(java|kt)$/.test(name)) return full;
  }
  return null;
}
const mainActivity = findMainActivity(join(androidDir, "app", "src", "main", "java"));
if (!mainActivity) {
  console.error("MainActivity not found — cannot set FLAG_SECURE.");
  process.exit(1);
}
let activity = readFileSync(mainActivity, "utf8");
if (!activity.includes("FLAG_SECURE")) {
  // The stock Capacitor template MainActivity has NO onCreate at all
  // (just `public class MainActivity extends BridgeActivity {}`), so
  // anchoring on super.onCreate alone fails the build. Insert a whole
  // onCreate when the template has none.
  if (mainActivity.endsWith(".kt")) {
    if (!activity.includes("import android.view.WindowManager"))
      activity = activity.replace(/(package [^\n]+\n)/, "$1import android.view.WindowManager\n");
    if (/super\.onCreate\(/.test(activity)) {
      activity = activity.replace(/(super\.onCreate\([^)]*\)\n)/,
        "$1        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)\n");
    } else {
      if (!activity.includes("import android.os.Bundle"))
        activity = activity.replace(/(package [^\n]+\n)/, "$1import android.os.Bundle\n");
      const ktMethod =
        "    override fun onCreate(savedInstanceState: Bundle?) {\n" +
        "        super.onCreate(savedInstanceState)\n" +
        "        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)\n" +
        "    }\n";
      // Stock Kotlin template has no class body braces at all.
      activity = /\}\s*$/.test(activity)
        ? activity.replace(/\}\s*$/, ktMethod + "}\n")
        : activity.replace(/\s*$/, " {\n" + ktMethod + "}\n");
    }
  } else {
    if (!activity.includes("import android.view.WindowManager;"))
      activity = activity.replace(/(package [^;]+;\n)/, "$1import android.view.WindowManager;\n");
    if (/super\.onCreate\(/.test(activity)) {
      activity = activity.replace(/(super\.onCreate\([^)]*\);\n)/,
        "$1        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);\n");
    } else {
      if (!activity.includes("import android.os.Bundle;"))
        activity = activity.replace(/(package [^;]+;\n)/, "$1import android.os.Bundle;\n");
      activity = activity.replace(/\}\s*$/,
        "    @Override\n" +
        "    public void onCreate(Bundle savedInstanceState) {\n" +
        "        super.onCreate(savedInstanceState);\n" +
        "        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);\n" +
        "    }\n}\n");
    }
  }
  if (!activity.includes("FLAG_SECURE")) {
    console.error("Could not insert FLAG_SECURE into MainActivity.");
    process.exit(1);
  }
  writeFileSync(mainActivity, activity);
}
// Launcher icon: wire the brand icon into the generated project, or the
// APK ships the default Capacitor icon. Adaptive icon (API 26+) uses the
// transparent framed mark as foreground over glossy black; legacy
// mipmaps get the same mark (Android scales per density).
const resDir = join(androidDir, "app", "src", "main", "res");
const iconSrc = join(root, "icon-512.png");
const foregroundSrc = join(root, "icon-foreground-512.png");
if (!existsSync(iconSrc) || !existsSync(foregroundSrc)) {
  console.error("icon-512.png / icon-foreground-512.png missing — cannot wire the launcher icon.");
  process.exit(1);
}
for (const density of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) {
  const dir = join(resDir, "mipmap-" + density);
  mkdirSync(dir, { recursive: true });
  copyFileSync(iconSrc, join(dir, "ic_launcher.png"));
  copyFileSync(iconSrc, join(dir, "ic_launcher_round.png"));
  copyFileSync(foregroundSrc, join(dir, "ic_launcher_foreground.png"));
}
const anydpi = join(resDir, "mipmap-anydpi-v26");
mkdirSync(anydpi, { recursive: true });
const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
  '    <background android:drawable="@color/ic_launcher_background"/>\n' +
  '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n' +
  '</adaptive-icon>\n';
writeFileSync(join(anydpi, "ic_launcher.xml"), adaptive);
writeFileSync(join(anydpi, "ic_launcher_round.xml"), adaptive);
const valuesDir = join(resDir, "values");
mkdirSync(valuesDir, { recursive: true });
writeFileSync(join(valuesDir, "ic_launcher_background.xml"),
  '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n' +
  '    <color name="ic_launcher_background">#0B0B0F</color>\n</resources>\n');
let manifest2 = readFileSync(manifestPath, "utf8");
if (!manifest2.includes("android:icon="))
  manifest2 = manifest2.replace("<application", '<application android:icon="@mipmap/ic_launcher"');
if (!manifest2.includes("android:roundIcon="))
  manifest2 = manifest2.replace("<application", '<application android:roundIcon="@mipmap/ic_launcher_round"');
writeFileSync(manifestPath, manifest2);

console.log("Android project patched: no INTERNET, cleartext off, allowBackup=false, FLAG_SECURE, launcher icon, version",
  pkg.version, "(" + versionCode + ")");
