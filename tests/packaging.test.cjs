/* 打包清单回归：index.html / styles.css 引用的本地静态资源（收款码等）必须存在于仓库，
 * 且被 package.json build.files 覆盖，否则打进 app.asar 的安装版会破图（v1.10.22 支持作者图片丢失）。 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));

function matcher(pattern) {
  const esc = s => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  if (pattern.endsWith('/**')) return new RegExp('^' + esc(pattern.slice(0, -3)) + '/');
  if (pattern.includes('*')) return new RegExp('^' + esc(pattern).replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$');
  return new RegExp('^' + esc(pattern) + '$');
}

function localRefs(file, re) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const out = [];
  for (const m of text.matchAll(re)) {
    const ref = m[1];
    if (/^(?:https?:|data:|mailto:|#|\/\/)/i.test(ref) || ref.endsWith('/')) continue;
    if (ref.includes('${')) continue;
    out.push(ref.replace(/^\.\//, ''));
  }
  return out;
}

test('支持作者收款码图片存在且被打包清单覆盖', () => {
  const files = (pkg.build && pkg.build.files) || [];
  const patterns = files.map(matcher);
  for (const ref of ['assets/qr-wechat.png', 'assets/qr-alipay.jpg']) {
    assert.ok(fs.existsSync(path.join(root, ref)), '仓库缺少 ' + ref);
    assert.ok(patterns.some(re => re.test(ref)), 'build.files 未包含 ' + ref);
  }
});

test('index.html 与 styles.css 引用的本地资源全部存在且被 build.files 覆盖', () => {
  const files = (pkg.build && pkg.build.files) || [];
  const patterns = files.map(matcher);
  const refs = localRefs('index.html', /(?:src|href)="([^"]+)"/g)
    .concat(localRefs('styles.css', /url\(\s*['"]?([^)'"\s]+)['"]?\s*\)/g));
  assert.ok(refs.length > 0);
  for (const ref of refs) {
    assert.ok(fs.existsSync(path.join(root, ref)), '本地资源不存在：' + ref);
    assert.ok(patterns.some(re => re.test(ref)), '本地资源未包含进 build.files：' + ref);
  }
});