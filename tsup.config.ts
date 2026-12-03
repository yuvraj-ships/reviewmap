import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const shared = {
  format: 'esm' as const,
  platform: 'node' as const,
  target: 'node22',
  bundle: true,
  splitting: false,
  sourcemap: false,
  clean: true,
  define: { __VERSION__: JSON.stringify(version) },
};

export default defineConfig([
  // The npm package: `npx reviewmap` and `npx reviewmap mcp`.
  { ...shared, entry: { cli: 'src/node/cli.ts' }, outDir: 'lib', banner: { js: '#!/usr/bin/env node' } },
  // The GitHub Action. Committed, because Actions run straight from the repository.
  { ...shared, entry: { index: 'src/node/action.ts' }, outDir: 'action', outExtension: () => ({ js: '.mjs' }) },
]);
