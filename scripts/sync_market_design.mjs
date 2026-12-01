#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const outputs = {
  "apps-script/DesignSystem.html": "<style>\n" + read("frontend/src/styles/design-system.css") + "</style>\n",
  "apps-script/MarketAssets.html": "<script>\n" + read("frontend/src/lib/marketAssets.js") + "</script>\n",
  "apps-script/Responsive.html": "<script>\n" + read("frontend/src/lib/responsive.js") + "</script>\n",
  "apps-script/RadarFilters.html": "<script>\n" + read("frontend/src/lib/radarFilters.js") + "</script>\n"
};
for (const [path, content] of Object.entries(outputs)) {
  if (process.argv.includes("--check")) {
    if (read(path) !== content) throw new Error(`Design drift: ${path}`);
  } else writeFileSync(fileURLToPath(new URL(path, root)), content);
}
