/* 落盘失败文案 + 输出路径长度预算的测试。
   背景：Windows 仍限 260 字符路径，长标题 + 多层下载目录会直接 ENAMETOOLONG；
   而磁盘满 / 无权限这些错误旧实现只把 errno 原文丢给用户，看不出该怎么处理。 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const APP = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const { fitOutputName, pathLimit, reserveOutput } = require('../lib/security');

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

const translateSaveError = new Function(extractFunction('translateSaveError') + '\nreturn translateSaveError;')();

test('磁盘满给出可执行的建议，而不是 errno', () => {
  const hint = translateSaveError('ENOSPC: no space left on device, write');
  assert.match(hint, /磁盘空间不足/);
  assert.match(hint, /重试/);
});

test('路径过长提示换更浅的下载目录', () => {
  assert.match(translateSaveError('ENAMETOOLONG: name too long, open'), /路径太长/);
  assert.match(translateSaveError('文件名或扩展名太长。'), /路径太长/);
});

test('权限/占用类错误给出关闭占用或换目录的建议', () => {
  assert.match(translateSaveError('EACCES: permission denied, open'), /没有写入权限/);
  assert.match(translateSaveError('EPERM: operation not permitted, rename'), /没有写入权限/);
  assert.match(translateSaveError('EBUSY: resource busy or locked'), /正被其他程序占用/);
});

test('普通网络错误不被误判成落盘问题', () => {
  ['HTTP 412', 'ECONNRESET', '未获取到音频流'].forEach(msg => {
    assert.strictEqual(translateSaveError(msg), '', msg + ' 不应命中落盘提示');
  });
});

test('Windows 上限生效、非 Windows 不额外截断', () => {
  assert.strictEqual(pathLimit('win32'), 255);
  assert.strictEqual(pathLimit('linux'), 0);
  const dir = 'C:\\Users\\qiao\\Downloads\\' + '很深的目录\\'.repeat(6);
  const long = '标题'.repeat(80) + '.mp4';
  const fitted = fitOutputName(dir, long, 255);
  assert.ok(dir.length + 1 + fitted.length <= 255 - 7, '总长应留在列表内：' + (dir.length + 1 + fitted.length));
  assert.ok(fitted.endsWith('.mp4'), '扩展名必须保留');
});

test('单文件名按字节裁剪：Linux/APFS 限 255 字节，150 个汉字会超', () => {
  const long = '超长标题'.repeat(40) + '.mp4';
  assert.ok(Buffer.byteLength(require('../lib/security').safeName(long)) > 255, 'safeName 本身已按字符截断但字节仍超');
  const fitted = fitOutputName('/home/user/Movies', long);
  assert.ok(Buffer.byteLength(fitted) <= 240, '字节数应受限：' + Buffer.byteLength(fitted));
  assert.ok(fitted.endsWith('.mp4'));
  // 纯 ASCII 短名不受影响
  assert.strictEqual(fitOutputName('/home/user/Movies', '普通标题.mp4'), '普通标题.mp4');
});

test('reserveOutput 在 Windows 长目录下仍能创建文件', () => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bili-longpath-'));
  const dir = path.join(root, '第一季');
  const long = '超长标题'.repeat(40) + '.mp4';
  const out = reserveOutput(dir, long);
  assert.ok(fs.existsSync(out));
  assert.ok(fs.statSync(out).size === 0);
  // 同名再来一次不能覆盖
  const second = reserveOutput(dir, long);
  assert.notStrictEqual(second, out);
  fs.rmSync(root, { recursive: true, force: true });
});

test('暂停失败的提示能对上每种原因', () => {
  const text = new Function(extractFunction('pauseFailureText') + '\nreturn pauseFailureText;')();
  assert.match(text('merging'), /合并音视频/);
  assert.match(text('cancelled'), /已取消/);
  assert.match(text('missing'), /已经下完/);
  assert.match(text('whatever'), /暂时无法暂停/);
});
