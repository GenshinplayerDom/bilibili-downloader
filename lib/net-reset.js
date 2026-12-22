/* 一键网络重置：批处理生成 + 执行日志解析（纯函数，便于单测）
 *
 * 之前的问题：
 *  1) 主进程只要 UAC 授权通过、cmd 退出，就回报「已执行」，完全不看每条命令是否成功。
 *     用户网卡是静态 IP、或 ipconfig 被安全软件拦掉时，界面照样显示成功，实际什么都没变。
 *  2) 批处理内容是 UTF-8 + 中文，中文 Windows 控制台默认 936 代码页，控制台里的提示是乱码。
 * 现在：脚本本身全 ASCII，逐条命令把返回码写进日志；执行完由主进程读日志判断成败，
 * 并把每条命令的结果回给界面。 */
'use strict';

const STEPS = [
  { id: 'flushdns', label: '刷新 DNS 缓存', cmd: 'ipconfig /flushdns' },
  { id: 'release', label: '释放 IP 地址', cmd: 'ipconfig /release' },
  { id: 'renew', label: '重新获取 IP 地址', cmd: 'ipconfig /renew' },
  { id: 'winsock', label: '重置 Winsock', cmd: 'netsh winsock reset' },
  { id: 'ipstack', label: '重置 IP 堆栈', cmd: 'netsh int ip reset' }
];

// 提权后的进程和当前进程的 %TEMP% 可能不是同一个，用所有用户都可写的 Public 目录
function defaultLogPath(env) {
  const base = (env && (env.PUBLIC || env.PUBLIC_DIR)) || '';
  return base ? base.replace(/[\\/]+$/, '') + '\\bili-net-reset.log' : '';
}

/* 生成批处理。%PUBLIC% / %TEMP% 都在运行时展开，文件里不出现中文路径，
 * 免得 936 代码页把 UTF-8 路径读成乱码指向别处。 */
function buildBat() {
  const lines = [
    '@echo off',
    'chcp 437 >nul',
    'set "LOG=%PUBLIC%\\bili-net-reset.log"',
    'echo === begin > "%LOG%"'
  ];
  STEPS.forEach(step => {
    lines.push('echo === step|' + step.id + '|start >> "%LOG%"');
    lines.push(step.cmd + ' >> "%LOG%" 2>&1');
    lines.push('echo === step|' + step.id + '|rc %ERRORLEVEL% >> "%LOG%"');
  });
  lines.push('echo === end >> "%LOG%"');
  lines.push('timeout /t 6 >nul');
  lines.push('exit /b 0');
  return lines.join('\r\n') + '\r\n';
}

/* 解析日志：只认 ASCII 标记行，命令本身的输出（GBK 编码）不参与判断 */
function parseLog(text) {
  const out = { started: false, finished: false, steps: [], byId: {} };
  String(text || '').split(/\r?\n/).forEach(raw => {
    const line = raw.trim();
    if (line === '=== begin') { out.started = true; return; }
    if (line === '=== end') { out.finished = true; return; }
    const m = /^===\s*step\|([a-z]+)\|(start|rc\s+(-?\d+))$/i.exec(line);
    if (!m) return;
    const id = m[1].toLowerCase();
    if (m[2].toLowerCase() === 'start') {
      out.byId[id] = { id: id, started: true, rc: null };
      out.steps.push(out.byId[id]);
      return;
    }
    const rc = Number(m[3]);
    const slot = out.byId[id] || (out.byId[id] = { id: id, started: true, rc: null });
    if (out.steps.indexOf(slot) < 0) out.steps.push(slot);
    slot.rc = Number.isFinite(rc) ? rc : 255;
  });
  return out;
}

/* 把解析结果翻成「能不能说成功」。只有每一步都真的返回 0 才算成功。 */
function summarize(parsed) {
  const steps = STEPS.map(step => {
    const got = (parsed && parsed.byId && parsed.byId[step.id]) || null;
    let state = 'missing';       // missing | ok | failed
    if (got && got.rc === 0) state = 'ok';
    else if (got && got.rc !== null) state = 'failed';
    return { id: step.id, label: step.label, state: state, rc: got ? got.rc : null };
  });
  const failed = steps.filter(s => s.state === 'failed');
  const missing = steps.filter(s => s.state === 'missing');
  const okCount = steps.filter(s => s.state === 'ok').length;

  let ok = false;
  let msg;
  if (!parsed || !parsed.started) {
    msg = '没有拿到执行记录：可能是取消了管理员授权，或脚本被安全软件拦截；网络设置未改动';
  } else if (!failed.length && !missing.length && okCount === steps.length) {
    ok = true;
    msg = '网络重置已执行（' + okCount + ' 项全部成功），建议重启电脑后再打开软件';
  } else if (okCount) {
    const names = failed.concat(missing).map(s => s.label).join('、');
    msg = '部分完成：' + okCount + '/' + steps.length + ' 项成功，未成功的有 ' + names +
      '。若网卡是静态 IP，释放/重新获取会失败，属正常';
  } else {
    msg = '所有步骤都没成功，网络设置未改动。请确认是以管理员身份运行，或先关闭安全软件的网络防护再试';
  }
  return { ok: ok, msg: msg, steps: steps, okCount: okCount };
}

module.exports = { STEPS, buildBat, parseLog, summarize, defaultLogPath };
