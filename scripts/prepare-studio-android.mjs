import { cp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { studioVersion } from "./studio-demo/version.mjs";
import { includeStudioAndroidEntry } from "./studio-demo/provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const [dir, overrideCode] = process.argv.slice(2);
if (!dir || process.argv.length > 4) throw Error("Usage: node scripts/prepare-studio-android.mjs <new-output-dir> [version-code]");
const version = studioVersion(overrideCode);
const variant = process.env.DOMINO_STUDIO_VARIANT || "test";
if (!["test", "visual"].includes(variant)) throw Error("Unknown offline Studio variant: " + variant);
const appId = variant === "visual" ? "az.simplesoft.dominotelefon.studio.visual" : "az.simplesoft.dominotelefon.studio";
const appName = variant === "visual" ? "Domino Studio Visual" : "Domino Studio Test";
const out = resolve(dir);
await mkdir(out); // No modifying an existing checkout or previous Android build.
await execFileSync(process.execPath, [resolve(root, "scripts/prepare-studio-demo.mjs"), resolve(out, "www"), String(version.code)], { stdio: "inherit" });
const originalAndroid = resolve(root, "android");
await cp(originalAndroid, resolve(out, "android"), { recursive: true, filter: includeStudioAndroidEntry });
await cp(resolve(root, "package.json"), resolve(out, "package.json"));
await symlink(await realpath(resolve(root, "node_modules")), resolve(out, "node_modules"), "junction");

const capacitor = {
  appId,
  appName,
  webDir: "www",
  server: { hostname: "studio-domino.localhost", androidScheme: "https" },
  android: { allowMixedContent: false }
};
await writeFile(resolve(out, "capacitor.config.json"), JSON.stringify(capacitor, null, 2));
execFileSync(process.execPath, [resolve(out, "node_modules/@capacitor/cli/bin/capacitor"), "sync", "android"],
  { cwd: out, stdio: "inherit" });

const mutate = async (path, fn) => {
  const file = resolve(out, "android", path);
  const before = await readFile(file, "utf8");
  const after = fn(before);
  if (after === before) throw Error("Expected a change: " + path);
  await writeFile(file, after);
};
await mutate("app/build.gradle", text => {
  const oldApplication = /applicationId\s+"az\.simplesoft\.dominotelefon"/;
  const oldVersion = /versionCode\s+\d+/;
  const oldName = /versionName\s+"[^"]+"/;
  if (!oldApplication.test(text) || !oldVersion.test(text) || !oldName.test(text)) throw Error("Android application defaults changed");
  return text.replace(oldApplication, `applicationId "${appId}"`)
    .replace(oldVersion, "versionCode " + version.code).replace(oldName, `versionName "${version.name}"`)
    .replace(/^\s*implementation "com\.google\.android\.gms:play-services-auth:[^"]+"\s*$/m, "");
});
await mutate("app/src/main/AndroidManifest.xml", text => {
  text = text.replace('<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">');
  if (!text.includes('xmlns:tools=')) throw Error("Android manifest header changed");
  text = text.replace(/\s*<intent-filter>\s*<action android:name="android.intent.action.VIEW"\s*\/>[\s\S]*?<\/intent-filter>/g, "");
  if (text.includes('android:scheme="domino"')) throw Error("Unexpected auth deep link remains");
  for (const perm of ["INTERNET", "RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS", "POST_NOTIFICATIONS"]) {
    const entry = `<uses-permission android:name="android.permission.${perm}" tools:node="remove" />`;
    const existing = new RegExp(`<uses-permission android:name="android\\.permission\\.${perm}"\\s*/>`);
    text = existing.test(text) ? text.replace(existing, entry) : text.replace("</manifest>", "    " + entry + "\n</manifest>");
  }
  return text;
});
await mutate("app/src/main/res/values/strings.xml", text => text
  .replace(/(<string name="(?:app_name|title_activity_main)">)[^<]+/g, (_, tag) => tag + appName)
  .replace(/(<string name="(?:package_name|custom_url_scheme)">)[^<]+/g, (_, tag) => tag + appId));
await writeFile(resolve(out, "android/app/src/main/java/az/simplesoft/dominotelefon/MainActivity.java"), `package az.simplesoft.dominotelefon;

// This class exists only in the staged Studio APK. No OAuth, browser or microphone bridge.
public class MainActivity extends DominoBaseActivity {}
`);
await rm(resolve(out, "android/app/src/main/java/az/simplesoft/dominotelefon/DominoGoogleAuthPlugin.java"));
await mutate("app/capacitor.build.gradle", text => text.replace(/^\s*implementation project\(':capacitor-(?:browser|push-notifications)'\)\s*$/gm, ""));
await writeFile(resolve(out, "android/app/src/main/assets/capacitor.plugins.json"), "[]\n");
console.log("Prepared offline Android Studio tester; normal Android sources were not modified.");
