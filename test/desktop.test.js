import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('desktop app files and script exist', () => {
  for (const file of [
    'desktop/main.cjs',
    'desktop/preload.cjs',
    'desktop/renderer.html',
    'desktop/renderer.js',
    'desktop/renderer.css'
  ]) {
    assert.ok(fs.existsSync(file), `Missing ${file}`);
  }

  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.scripts.desktop, 'electron desktop/main.cjs');
});
