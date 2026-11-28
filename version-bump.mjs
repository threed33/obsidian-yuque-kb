import fs from "node:fs";
import path from "node:path";

const targetVersion = process.env.npm_package_version;
if (!targetVersion) {
  console.error("Error: npm_package_version environment variable is not set. Run via `npm version <version>`.");
  process.exit(1);
}

const manifestPath = path.resolve("manifest.json");
const versionsPath = path.resolve("versions.json");

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const minAppVersion = manifest.minAppVersion;
if (!minAppVersion) {
  console.error("Error: manifest.json is missing minAppVersion.");
  process.exit(1);
}

manifest.version = targetVersion;
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

const versions = fs.existsSync(versionsPath)
  ? JSON.parse(fs.readFileSync(versionsPath, "utf8"))
  : {};
versions[targetVersion] = minAppVersion;
fs.writeFileSync(versionsPath, `${JSON.stringify(versions, null, 2)}\n`, "utf8");

console.log(`Updated manifest.json and versions.json to version ${targetVersion} (minAppVersion ${minAppVersion}).`);
