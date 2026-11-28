import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const PLUGIN_ASSETS = ["main.js", "manifest.json", "styles.css"];

function printUsage() {
  console.error("Usage:");
  console.error('  npm run deploy -- "D:\\Path\\To\\YourObsidianVault"');
  console.error("Or set environment variable OBSIDIAN_VAULT_DIR before running.");
}

function main() {
  const vaultInput = process.argv[2] || process.env.OBSIDIAN_VAULT_DIR;
  if (!vaultInput) {
    console.error("Error: missing target Obsidian Vault directory.\n");
    printUsage();
    process.exit(1);
  }

  const vaultDir = path.resolve(vaultInput);
  if (!fs.existsSync(vaultDir) || !fs.statSync(vaultDir).isDirectory()) {
    console.error(`Error: Vault directory does not exist or is not a folder: ${vaultDir}\n`);
    printUsage();
    process.exit(1);
  }

  for (const file of PLUGIN_ASSETS) {
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) {
      console.error(`Error: missing "${file}". Run \`npm run build\` first.`);
      process.exit(1);
    }
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const targetPluginDir = path.join(vaultDir, ".obsidian", "plugins", manifest.id);
  fs.mkdirSync(targetPluginDir, { recursive: true });

  for (const file of PLUGIN_ASSETS) {
    fs.copyFileSync(path.join(ROOT, file), path.join(targetPluginDir, file));
  }

  console.log(`\nDeployed ${manifest.name} (${manifest.id}) v${manifest.version} to:`);
  console.log(`  ${targetPluginDir}`);
  console.log("\nCopied assets: main.js, manifest.json, styles.css (existing data.json preserved).");
  console.log("Next step in Obsidian: Settings -> Community plugins -> Reload & enable \"Yuque Knowledge Base\".");
}

main();
