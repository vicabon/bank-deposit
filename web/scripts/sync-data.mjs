import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDataDir = path.resolve(__dirname, "../../data");
const targetDir = path.resolve(__dirname, "../public/data");

fs.mkdirSync(targetDir, { recursive: true });

for (const file of fs.readdirSync(rootDataDir)) {
  if (file.endsWith(".json")) {
    fs.copyFileSync(path.join(rootDataDir, file), path.join(targetDir, file));
  }
}

console.log(`Synced JSON datasets from ${rootDataDir} to ${targetDir}`);
