import { defineConfig } from 'tsup';

// The VS Code extension. VS Code loads it as CommonJS and provides the `vscode` module itself.
export default defineConfig({
  entry: { extension: 'vscode/src/extension.ts' },
  outDir: 'vscode/dist',
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  bundle: true,
  splitting: false,
  sourcemap: false,
  clean: true,
  minify: true,
  external: ['vscode'],
  outExtension: () => ({ js: '.js' }),
});
