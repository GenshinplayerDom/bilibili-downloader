/* 链接分 P 序号解析测试。
   背景：用户从 B 站复制「第 3 P」的链接会带 ?p=3，旧实现完全忽略该参数，
   粘贴后永远解析成 P1，标题写着第一集、实际也下第一集。这里把 app.js 里的
   pageParamOf 源码抽出来单测，避免再退化。 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const APP = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

/** 从 app.js 抽出指定函数的源码（按大括号配对，够用且不依赖打包） */
function extractFunction(name) {
  const head = 'function ' + name + '(';
  const start = APP.indexOf(head);
  assert.ok(start >= 0, 'app.js 里找不到 ' + name);
  let i = APP.indexOf('{', start);
  let depth = 0;
  for (; i < APP.length; i++) {
    if (APP[i] === '{') depth++;
    else if (APP[i] === '}') {
      depth--;
      if (depth === 0) return APP.slice(start, i + 1);
    }
  }
  throw new Error(name + ' 源码不完整');
}

const pageParamOf = new Function(extractFunction('pageParamOf') + '\nreturn pageParamOf;')();

test('链接里的 ?p= 被识别（旧实现直接丢弃）', () => {
  assert.strictEqual(pageParamOf('https://www.bilibili.com/video/BV1xx411c7mD?p=3'), 3);
  assert.strictEqual(pageParamOf('https://www.bilibili.com/video/BV1xx411c7mD?spm_id_from=333&p=2'), 2);
  assert.strictEqual(pageParamOf('av170001?p=7'), 7);
  assert.strictEqual(pageParamOf('BV1xx411c7mD?P=4'), 4);
});

test('没有 p 参数时返回 0（由调用方回落到 P1）', () => {
  assert.strictEqual(pageParamOf('BV1xx411c7mD'), 0);
  assert.strictEqual(pageParamOf('https://www.bilibili.com/bangumi/play/ep123456'), 0);
  assert.strictEqual(pageParamOf(''), 0);
  assert.strictEqual(pageParamOf(null), 0);
  // 只有 p= 却为空或 0 时也不该选中任何一集
  assert.strictEqual(pageParamOf('BV1xx411c7mD?p='), 0);
  assert.strictEqual(pageParamOf('BV1xx411c7mD?p=0'), 0);
});

test('离谱的 p 值被丢弃，不会让页面选中不存在的分 P', () => {
  assert.strictEqual(pageParamOf('BV1xx411c7mD?p=99999'), 0);
});
