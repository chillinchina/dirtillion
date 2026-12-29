// Builds dist/ as a standalone Dirtillion offline copy (server, site files, ws dependency).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_FILES, BUILD_DIRS, SERVER_FILES } from './site-manifest.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

for (const file of [...BUILD_FILES, ...SERVER_FILES]) {
  fs.copyFileSync(path.join(root, file), path.join(dist, file));
}
for (const dir of BUILD_DIRS) {
  fs.cpSync(path.join(root, dir), path.join(dist, dir), { recursive: true });
}

fs.mkdirSync(path.join(dist, 'node_modules'), { recursive: true });
fs.cpSync(path.join(root, 'node_modules', 'ws'), path.join(dist, 'node_modules', 'ws'), { recursive: true });

fs.writeFileSync(
  path.join(dist, 'package.json'),
  JSON.stringify(
    {
      name: 'dirtillion-offline',
      private: true,
      version: '1.0.0',
      type: 'module',
      scripts: { start: 'node server.mjs' },
      dependencies: { ws: rootPkg.dependencies.ws },
    },
    null,
    2,
  ) + '\n',
);

console.log('Built dist/ (standalone Dirtillion offline copy)');
