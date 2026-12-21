/* 增量更新：只替换 resources/app.asar，不重下 179 MB 安装包。
 * 这里只放纯函数（版本比较、产物挑选、校验、启动脚本生成），便于单测；
 * 真正的网络与文件操作在 main.js。 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PATCH_JSON_RE = /^BiliDownloader-(.+)-patch\.json$/i;
const PATCH_ASAR_RE = /^BiliDownloader-(.+)-app\.asar$/i;
const SAFE_VERSION_RE = /^\d{1,3}(?:\.\d{1,3}){1,2}$/;
const SAFE_SHA_RE = /^[a-f0-9]{64}$/i;

function parseVersion(value) {
  return String(value == null ? '' : value)
    .replace(/^v/i, '')
    .split('.')
    .slice(0, 3)
    .map(function (part) { return Number(part) || 0; });
}

function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    if ((left[i] || 0) > (right[i] || 0)) return 1;
    if ((left[i] || 0) < (right[i] || 0)) return -1;
  }
  return 0;
}

function isNewer(latest, current) {
  return compareVersions(latest, current) > 0;
}

function isSafeVersion(value) {
  return SAFE_VERSION_RE.test(String(value == null ? '' : value));
}

/* 从 GitHub release 的 assets 里配对「同版本的 patch.json + app.asar」。
 * 缺任意一半都返回 null，让调用方回落到整包下载。 */
function pickPatchAssets(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const byVersion = new Map();
  list.forEach(function (item) {
    if (!item || !item.name || !item.browser_download_url) return;
    const jsonMatch = PATCH_JSON_RE.exec(item.name);
    const asarMatch = PATCH_ASAR_RE.exec(item.name);
    if (!jsonMatch && !asarMatch) return;
    const version = String((jsonMatch || asarMatch)[1]).replace(/^v/i, '');
    if (!isSafeVersion(version)) return;
    const slot = byVersion.get(version) || {};
    if (jsonMatch) slot.meta = item;
    else slot.asar = item;
    byVersion.set(version, slot);
  });
  let best = null;
  byVersion.forEach(function (slot, version) {
    if (!slot.meta || !slot.asar) return;
    if (!best || compareVersions(version, best.version) > 0) {
      best = { version: version, meta: slot.meta, asar: slot.asar };
    }
  });
  return best;
}

function normalizePatchMeta(raw) {
  const meta = raw && typeof raw === 'object' ? raw : {};
  const version = String(meta.version == null ? '' : meta.version).replace(/^v/i, '');
  if (!isSafeVersion(version)) throw new Error('补丁版本号不合法');
  const sha256 = String(meta.sha256 == null ? '' : meta.sha256).toLowerCase();
  if (!SAFE_SHA_RE.test(sha256)) throw new Error('补丁缺少有效的 sha256');
  const size = Number(meta.size);
  if (!Number.isFinite(size) || size <= 0) throw new Error('补丁大小不合法');
  // 只允许替换 app.asar：安装目录里的 exe / 原生依赖不参与增量更新
  const file = String(meta.file || 'app.asar');
  if (file !== 'app.asar') throw new Error('补丁只能替换 app.asar');
  return { version: version, sha256: sha256, size: Math.round(size), file: file };
}

function sha256File(file) {
  return new Promise(function (resolve, reject) {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', function (chunk) { hash.update(chunk); });
    stream.on('end', function () { resolve(hash.digest('hex')); });
  });
}

/* PowerShell 单引号字符串：内部的单引号翻倍即可，避免路径里的 $ ` " 被注入 */
function quotePs(value) {
  return "'" + String(value == null ? '' : value).replace(/'/g, "''") + "'";
}

/* 等待旧进程退出 → 备份 → 覆盖 app.asar → 重新拉起 → 清理。
 * Electron 运行时把 app.asar 内存映射住了，边跑边覆盖会写坏，所以必须等进程消失。 */
function buildApplyScript(options) {
  const opts = options || {};
  const pid = Number(opts.pid);
  if (!Number.isInteger(pid) || pid <= 0 || pid > 4194304) throw new Error('进程号不合法');
  ['stagedAsar', 'targetAsar', 'exePath'].forEach(function (key) {
    if (!opts[key] || typeof opts[key] !== 'string') throw new Error('缺少 ' + key);
  });
  if (!/app\.asar$/i.test(opts.targetAsar)) throw new Error('目标文件必须是 app.asar');
  if (!/app\.asar$/i.test(opts.stagedAsar)) throw new Error('待安装文件必须是 app.asar');
  const waitSeconds = Number(opts.waitSeconds) > 0 ? Number(opts.waitSeconds) : 90;
  const lines = [
    '$ErrorActionPreference = "Stop"',
    '$pid0 = ' + pid,
    '$target = ' + quotePs(opts.targetAsar),
    '$staged = ' + quotePs(opts.stagedAsar),
    '$exe = ' + quotePs(opts.exePath),
    '$backup = $target + ".old"',
    '$deadline = (Get-Date).AddSeconds(' + Math.round(waitSeconds) + ')',
    'while ((Get-Process -Id $pid0 -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 300 }',
    'if (-not (Test-Path -LiteralPath $staged)) { throw "补丁文件不存在" }',
    'if (Test-Path -LiteralPath $target) { Copy-Item -LiteralPath $target -Destination $backup -Force }',
    'Copy-Item -LiteralPath $staged -Destination $target -Force',
    'Start-Process -FilePath $exe',
    'Start-Sleep -Seconds 2',
    'Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue',
    'Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue',
    'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue'
  ];
  return lines.join('\r\n') + '\r\n';
}

/* 安装目录是否可写：Program Files 下要提权，便携版目录通常直接可写 */
function isWritableDir(dir) {
  const probe = path.join(dir, '.bili-write-' + process.pid + '-' + Date.now());
  try {
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch (e) {
    return false;
  }
}

/* 安装目录里真正要替换的文件：<install>/resources/app.asar */
function resolveInstallTargets(appDir) {
  const dir = path.resolve(String(appDir || ''));
  const resources = path.join(dir, 'resources');
  const targetAsar = path.join(resources, 'app.asar');
  return { appDir: dir, resources: resources, targetAsar: targetAsar };
}

module.exports = {
  parseVersion: parseVersion,
  compareVersions: compareVersions,
  isNewer: isNewer,
  isSafeVersion: isSafeVersion,
  pickPatchAssets: pickPatchAssets,
  normalizePatchMeta: normalizePatchMeta,
  sha256File: sha256File,
  quotePs: quotePs,
  buildApplyScript: buildApplyScript,
  isWritableDir: isWritableDir,
  resolveInstallTargets: resolveInstallTargets
};
