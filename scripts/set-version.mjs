// Sets the app's version everywhere it is written down:
//   npm run set-version 0.2.0
// tauri.conf.json takes its version from package.json.
import { readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("Usage: npm run set-version <major.minor.patch>");
  process.exit(1);
}

function replace(file, pattern) {
  const text = readFileSync(file, "utf8");
  if (!pattern.test(text)) throw new Error(`No version found in ${file}`);
  writeFileSync(file, text.replace(pattern, `$1${version}$2`));
}

replace("package.json", /("version": ")[^"]+(")/);
replace("package-lock.json", /("version": ")[^"]+(")/);
replace("package-lock.json", /("packages": \{\s*"": \{\s*"name": "[^"]+",\s*"version": ")[^"]+(")/);
replace("src-tauri/Cargo.toml", /(\[package\][^[]*?\nversion = ")[^"]+(")/);
replace("src-tauri/Cargo.lock", /(name = "strudel-desktop-app"\r?\nversion = ")[^"]+(")/);
console.log(`Version set to ${version}`);
