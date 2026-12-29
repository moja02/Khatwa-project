import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { i18n } from '../src/i18n/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

describe('PWA manifest, service worker & i18n integrity', () => {
  it('has a valid Arabic RTL manifest with icons', () => {
    const raw = fs.readFileSync(path.join(rootDir, 'manifest.webmanifest'), 'utf8');
    const manifest = JSON.parse(raw);

    assert.equal(manifest.dir, 'rtl');
    assert.equal(manifest.lang, 'ar');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.theme_color, '#14B8A6');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

    assert.ok(
      manifest.icons.some((i) => i.src.split('?')[0].endsWith('icon-192.png') && i.sizes === '192x192')
    );
    assert.ok(
      manifest.icons.some((i) => i.src.split('?')[0].endsWith('icon-512.png') && i.sizes === '512x512')
    );
    assert.ok(
      manifest.icons.some(
        (i) => i.src.split('?')[0].endsWith('icon-maskable-512.png') && i.purpose === 'maskable'
      )
    );

    for (const icon of manifest.icons) {
      const iconPath = path.resolve(rootDir, icon.src.split('?')[0]);
      assert.ok(fs.existsSync(iconPath), `Missing manifest icon: ${icon.src}`);
    }

    assert.ok(fs.existsSync(path.join(rootDir, 'icons', 'favicon-32.png')));
    assert.ok(fs.existsSync(path.join(rootDir, 'icons', 'apple-touch-icon.png')));
    assert.ok(fs.existsSync(path.join(rootDir, 'icons', 'logo.svg')));
  });

  it('precaches existing local files in sw.js', () => {
    const swText = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
    const match = swText.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
    assert.ok(match, 'PRECACHE_URLS array must exist in sw.js');

    const entries = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.ok(entries.length > 20);

    for (const entry of entries) {
      if (entry === './') continue;
      const target = path.resolve(rootDir, entry.split('?')[0]);
      assert.ok(fs.existsSync(target), `Missing precached file: ${entry}`);
    }
  });

  it('formats Arabic plural event counts properly', () => {
    assert.equal(i18n.getDirection(), 'rtl');
    assert.equal(i18n.formatEventCount(0), 'لا توجد أحداث');
    assert.equal(i18n.formatEventCount(1), 'حدث واحد');
    assert.equal(i18n.formatEventCount(2), 'حدثان');
    assert.equal(i18n.formatEventCount(4), '4 أحداث');
    assert.equal(i18n.formatEventCount(15), '15 حدثاً');
  });
});
