/** Entry of gitlab/index.mjs. See gitlab.ts. The map's template is the Action's, so it's committed only once. */
import { readTemplate, runGitLab } from './gitlab.js';

runGitLab(process.argv.slice(2), {
  env: process.env,
  cwd: process.env.CI_PROJECT_DIR || process.cwd(),
  template: () => readTemplate(new URL('../action/report.html', import.meta.url)),
  log: (line) => process.stdout.write(line + '\n'),
}).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    process.stderr.write(`reviewmap: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 2;
  },
);
