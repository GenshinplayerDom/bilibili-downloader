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

/* ---- 字幕校验（与弹幕同一类缺陷：接口错误页被原样写成 .srt） ---- */
const { normalizeSubtitle, srtTime } = require('../lib/danmaku');

test('合法字幕 JSON 被转成 SRT（时间戳按毫秒基准）', () => {
  const r = normalizeSubtitle(JSON.stringify({
    body: [
      { from: 1.5, to: 3.25, content: '第一句' },
      { from: 3600, to: 3601, content: '第二句' }
    ]
  }));
  assert.strictEqual(r.ok, true);
  assert.match(r.srt, /^1\r?\n00:00:01,500 --> 00:00:03,250\r?\n第一句/);
  assert.match(r.srt, /2\r?\n01:00:00,000 --> 01:00:01,000\r?\n第二句/);
  assert.strictEqual(srtTime(0), '00:00:00,000');
});

test('字幕接口返回 HTML 错误页 / 风控 JSON 必须判失败', () => {
  const html = normalizeSubtitle('<!DOCTYPE html><html><body>412 Precondition Failed</body></html>');
  assert.strictEqual(html.ok, false);
  assert.match(html.reason, /非字幕内容/);
  const risk = normalizeSubtitle('{"code":-352,"message":"风控校验失败"}');
  assert.strictEqual(risk.ok, false);
  const notJson = normalizeSubtitle('这不是 JSON');
  assert.strictEqual(notJson.ok, false);
});

test('字幕 body 为空 / 纯数字（弹幕 ID）分别判失败与跳过', () => {
  const empty = normalizeSubtitle('{"body":[]}');
  assert.strictEqual(empty.ok, false);
  assert.match(empty.reason, /0 条/);
  const id = normalizeSubtitle('123456789');
  assert.strictEqual(id.ok, true);
  assert.strictEqual(id.skip, 'danmaku-id');
  assert.strictEqual(normalizeSubtitle('').ok, false);
});
