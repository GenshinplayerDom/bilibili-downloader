/* 网络重置：批处理内容与执行日志解析
 * 重点钉住「不能默认成功」：只有每条命令都返回 0 才算成功。 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const netReset = require('../lib/net-reset');

test('批处理里每条命令都带返回码标记，且不出现中文（936 代码页会乱码）', () => {
  const bat = netReset.buildBat();
  netReset.STEPS.forEach(step => {
    assert.ok(bat.indexOf(step.cmd + ' >> "%LOG%" 2>&1') >= 0, '缺少命令：' + step.cmd);
    assert.ok(bat.indexOf('echo === step|' + step.id + '|start >> "%LOG%"') >= 0, '缺少起始标记：' + step.id);
    assert.ok(bat.indexOf('echo === step|' + step.id + '|rc %ERRORLEVEL% >> "%LOG%"') >= 0, '缺少返回码：' + step.id);
  });
  assert.ok(/^[^\u4e00-\u9fa5]*$/m.test(bat.replace(/[^\x00-\x7f]/g, '')) || !/[\u4e00-\u9fa5]/.test(bat), '批处理不应含中文');
  assert.ok(bat.indexOf('%PUBLIC%') >= 0, '日志应写到 %PUBLIC%，提权前后路径一致');
  assert.ok(bat.indexOf('chcp 437') >= 0, '代码页应固定，避免中文系统下的乱码');
});

test('解析日志：全部成功时才算成功', () => {
  const lines = ['=== begin'];
  netReset.STEPS.forEach(step => {
    lines.push('=== step|' + step.id + '|start');
    lines.push('=== step|' + step.id + '|rc 0');
  });
  lines.push('=== end');
  const summary = netReset.summarize(netReset.parseLog(lines.join('\r\n')));
  assert.equal(summary.ok, true);
  assert.equal(summary.okCount, netReset.STEPS.length);
  assert.match(summary.msg, /全部成功/);
});

test('解析日志：某条命令失败时不能报成功，并点名是哪条', () => {
  const text = [
    '=== begin',
    '=== step|flushdns|start', '=== step|flushdns|rc 0',
    '=== step|release|start', '=== step|release|rc 1',
    '=== step|renew|start', '=== step|renew|rc 0',
    '=== step|winsock|start', '=== step|winsock|rc 0',
    '=== step|ipstack|start', '=== step|ipstack|rc 0',
    '=== end'
  ].join('\r\n');
  const summary = netReset.summarize(netReset.parseLog(text));
  assert.equal(summary.ok, false);
  assert.match(summary.msg, /释放 IP 地址/);
  const failed = summary.steps.filter(s => s.state === 'failed');
  assert.equal(failed.length, 1);
  assert.equal(failed[0].rc, 1);
});

test('解析日志：只跑了一半（中途被杀）时不能报成功', () => {
  const text = ['=== begin', '=== step|flushdns|start', '=== step|flushdns|rc 0'].join('\r\n');
  const summary = netReset.summarize(netReset.parseLog(text));
  assert.equal(summary.ok, false);
  assert.equal(summary.steps.filter(s => s.state === 'missing').length, netReset.STEPS.length - 1);
});

test('解析日志：没有日志（取消 UAC）时明确说没改动', () => {
  const summary = netReset.summarize(netReset.parseLog(''));
  assert.equal(summary.ok, false);
  assert.match(summary.msg, /没有拿到执行记录/);
  assert.equal(summary.steps.every(s => s.state === 'missing'), true);
});

test('日志解析只认标记行，命令输出里的中文/乱码不影响判断', () => {
  const text = [
    '=== begin',
    '=== step|flushdns|start',
    'Windows IP \u914d\u7f6e',                    // 936 乱码模拟
    '=== step|flushdns|rc 0',
    '=== end'
  ].join('\n');
  const parsed = netReset.parseLog(text);
  assert.equal(parsed.started, true);
  assert.equal(parsed.byId.flushdns.rc, 0);
});

test('日志路径在 Public 目录下，避免提权前后 %TEMP% 不一致', () => {
  assert.equal(netReset.defaultLogPath({ PUBLIC: 'C:\\Users\\Public' }), 'C:\\Users\\Public\\bili-net-reset.log');
  assert.equal(netReset.defaultLogPath({}), '');
});
