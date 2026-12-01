/** Discovery: find modules by reading manifests. No module is loaded or imported. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Manifest } from './contract';

export interface Found {
  dir: string;
  manifest: Manifest;
}

export function discover(modulesDir: string): Found[] {
  if (!existsSync(modulesDir)) return [];
  const found: Found[] = [];

  for (const name of readdirSync(modulesDir).sort()) {
    const dir = join(modulesDir, name);
    if (!statSync(dir).isDirectory()) continue;
    const manifestPath = join(dir, 'lego.json');
    if (!existsSync(manifestPath)) continue;
    try {
      found.push({ dir, manifest: JSON.parse(readFileSync(manifestPath, 'utf8')) });
    } catch (err) {
      process.stderr.write(`warning: ${manifestPath} is not valid JSON: ${String(err)}\n`);
    }
  }
  return found;
}

export function byId(modulesDir: string, id: string): Found | undefined {
  return discover(modulesDir).find((m) => m.manifest.id === id);
}
