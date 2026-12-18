import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');
const testsDir = path.join(frontendRoot, 'tests');

const testFiles = fs
  .readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.ts') || name.endsWith('.test.tsx'))
  .sort()
  .map((name) => path.join(testsDir, name));

if (testFiles.length === 0) {
  console.error('No frontend test files found in frontend/tests.');
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'training-tracker-fe-tests-'));

try {
  const outFiles = [];
  for (const entry of testFiles) {
    const outName = path.basename(entry).replace(/\.tsx?$/, '.mjs');
    const outFile = path.join(tmpDir, outName);
    await build({
      entryPoints: [entry],
      outfile: outFile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      external: ['node:*'],
      logLevel: 'silent',
    });
    outFiles.push(outFile);
  }

  const res = spawnSync(process.execPath, ['--test', ...outFiles], {
    stdio: 'inherit',
    cwd: frontendRoot,
  });
  process.exit(res.status ?? 1);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
