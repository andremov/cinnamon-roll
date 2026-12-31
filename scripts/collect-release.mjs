// Gathers what a release needs into release/: the installer, and the
// latest.json that installed copies read to find out about it.
// Run after `npm run release:build`.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RELEASES_REPO = "andremov/app-releases";
/** This app's folder in the releases repo, and the start of its tags there */
const APP = "strudel-desktop";
const BUNDLE = "src-tauri/target/release/bundle/nsis";
const OUT = "release";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const installer = readdirSync(BUNDLE).find((name) => name.endsWith(`_${version}_x64-setup.exe`));
if (!installer) throw new Error(`No installer for ${version} in ${BUNDLE}`);
const signature = readFileSync(join(BUNDLE, `${installer}.sig`), "utf8").trim();

// GitHub changes spaces in file names, which would break the link below
const name = `Strudel-Desktop_${version}_x64-setup.exe`;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
copyFileSync(join(BUNDLE, installer), join(OUT, name));
writeFileSync(
  join(OUT, "latest.json"),
  JSON.stringify(
    {
      version,
      pub_date: new Date().toISOString(),
      platforms: {
        "windows-x86_64": {
          signature,
          url: `https://github.com/${RELEASES_REPO}/releases/download/${APP}-v${version}/${name}`,
        },
      },
    },
    null,
    2
  ) + "\n"
);
console.log(`${OUT}/ holds ${name} and latest.json`);
