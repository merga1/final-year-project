import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

function collectTests(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectTests(full));
    } else if (entry.endsWith('.test.ts')) {
      results.push(full);
    }
  }
  return results;
}

const testFiles = collectTests(resolve(process.cwd(), 'test'));
if (testFiles.length === 0) {
  console.error('No test files found under test/');
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  ['--test', '-r', 'ts-node/register', '-r', 'tsconfig-paths/register', ...testFiles],
  { stdio: 'inherit' },
);

process.exit(result.status ?? 1);
