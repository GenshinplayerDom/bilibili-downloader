/* 弹幕 XML 校验测试。
   背景：旧实现把 dm/list.so 的响应直接写成 .xml，接口被风控返回 HTML/JSON、
   或返回压缩体时，用户得到一个打不开的文件，界面还报「已附带下载：弹幕」。 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const { normalizeDanmaku } = require('../lib/danmaku');

const XML = '<?xml version="1.0" encoding="UTF-8"?><i><d p="1.5,1,25,16711680">测试弹幕内容</d><d p="2.5,1,25,255">第二条</d></i>';

test('正常 XML 原样通过', () => {
  const r = normalizeDanmaku(Buffer.from(XML, 'utf8'));
  assert.strictEqual(r.ok, true);
  assert.ok(r.xml.indexOf('<d p=') > 0);
});

test('gzip 压缩的弹幕能被解开（不写二进制到 .xml）', () => {
  const r = normalizeDanmaku(zlib.gzipSync(Buffer.from(XML, 'utf8')));
  assert.strictEqual(r.ok, true);
  assert.ok(r.xml.indexOf('<i>') >= 0);
});

test('deflate 压缩的弹幕能被解开', () => {
  const r = normalizeDanmaku(zlib.deflateSync(Buffer.from(XML, 'utf8')));
  assert.strictEqual(r.ok, true);
  assert.ok(r.xml.indexOf('测试弹幕内容') > 0);
});

test('HTML 错误页 / JSON 风控响应一律判失败', () => {
  const html = normalizeDanmaku(Buffer.from('<html><body>412 Precondition Failed</body></html>', 'utf8'));
  assert.strictEqual(html.ok, false);
  assert.match(html.reason, /非弹幕内容/);
  const json = normalizeDanmaku(Buffer.from('{"code":-352,"message":"风控校验失败"}', 'utf8'));
  assert.strictEqual(json.ok, false);
});

test('空内容 / 过短内容判失败', () => {
  assert.strictEqual(normalizeDanmaku(Buffer.alloc(0)).ok, false);
  const tiny = normalizeDanmaku(Buffer.from('<i></i>', 'utf8'));
  assert.strictEqual(tiny.ok, false);
  assert.match(tiny.reason, /不完整/);
});
