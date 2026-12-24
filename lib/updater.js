/* 增量更新：只替换 resources/app.asar，不重下 179 MB 安装包。
 * 这里只放纯函数（版本比较、产物挑选、校验、启动脚本生成），便于单测；
 * 真正的网络与文件操作在 main.js。 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 产物名两种都支持：BiliDownloader-1.10.0-app.asar 与 BiliDownloader-1.10.0-x64-app.asar
const PATCH_ASSET_RE = /^BiliDownloader-(\d{1,3}(?:\.\d{1,3}){1,2})(?:-([A-Za-z0-9]{2,16}))?-(patch\.json|app\.asar)$/i;
const SAFE_VERSION_RE = /^\d{1,3}(?:\.\d{1,3}){1,2}$/;
const SAFE_SHA_RE = /^[a-f0-9]{64}$/i;
/* 暂存文件故意不叫 app.asar：Electron 的 fs 会把以 .app.asar 结尾的路径当成归档去打开，
 * 读它自己会直接抛 "Invalid package <path>"（真实用户 1.10.0 上就是这样失败的）。 */
const STAGED_NAME = 'app.bin';
const PART_SUFFIX = '.part';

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
const RELEASE_REPO = 'GenshinplayerDom/bilibili-downloader';

/* 从 releases/tag 的最终地址里取版本号（api.github.com 被限流或被拦时的兜底路径） */
function tagFromReleaseUrl(url) {
  const match = /\/releases\/tag\/([^/?#]+)/i.exec(String(url == null ? '' : url));
  if (!match) return '';
  try { return decodeURIComponent(match[1]); } catch (e) { return match[1]; }
}

/* 按发布命名约定拼出资产地址：Build 脚本固定产出
 * BiliDownloader-<版本>-<架构>-{Setup.exe,portable.zip,app.asar,patch.json}。
 * 只在拿不到 release 资产列表时使用，结果仍要请求确认存在。 */
function patchAssetUrls(version, arch) {
  const clean = String(version == null ? '' : version).replace(/^v/i, '');
  if (!isSafeVersion(clean)) throw new Error('版本号不合法');
  const a = normalizeArch(arch);
  const suffix = a ? '-' + a : '';
  const base = 'https://github.com/' + RELEASE_REPO + '/releases/download/v' + clean + '/';
  return {
    version: clean,
    asar: base + 'BiliDownloader-' + clean + suffix + '-app.asar',
    meta: base + 'BiliDownloader-' + clean + suffix + '-patch.json',
    setup: base + 'BiliDownloader-' + clean + suffix + '-Setup.exe',
    portable: base + 'BiliDownloader-' + clean + suffix + '-portable.zip',
    release: 'https://github.com/' + RELEASE_REPO + '/releases/tag/v' + clean
  };
}

/* 补丁元数据的镜像地址。
 * GitHub 的 release 资产实际落在 release-assets.githubusercontent.com，
 * 国内网络经常直接被重置（用户实机报 read ECONNRESET），而增量更新全靠这份
 * 元数据里的 sha256 做校验，拿不到就只能退回 180MB 整包。
 * 构建时会把同一份元数据留档到仓库 updates/v<版本>.json，改从 jsDelivr 取。 */
function patchMirrorUrls(version) {
  const clean = String(version == null ? '' : version).replace(/^v/i, '');
  if (!isSafeVersion(clean)) throw new Error('版本号不合法');
  const file = 'v' + clean + '.json';
  return {
    version: clean,
    meta: [
      'https://cdn.jsdelivr.net/gh/' + RELEASE_REPO + '@main/updates/' + file,
      'https://fastly.jsdelivr.net/gh/' + RELEASE_REPO + '@main/updates/' + file
    ]
  };
}

function normalizeArch(value) {
  const arch = String(value == null ? '' : value).toLowerCase();
  if (arch === 'x64' || arch === 'amd64') return 'x64';
  if (arch === 'ia32' || arch === 'x86' || arch === 'i386') return 'ia32';
  if (arch === 'arm64' || arch === 'aarch64') return 'arm64';
  return arch;
}

/* 从 GitHub release 的 assets 里配对同一版本、同一架构的「patch.json + app.asar」。
 * 客户端架构不一致的补丁会被忽略（32 位进程不能装 64 位补丁）；
 * 名字不带架构的产物对所有架构通用。缺任意一半都返回 null，让调用方回落整包。 */
function pickPatchAssets(assets, arch) {
  const list = Array.isArray(assets) ? assets : [];
  const want = normalizeArch(arch || (typeof process !== 'undefined' ? process.arch : ''));
  const byKey = new Map();
  list.forEach(function (item) {
    if (!item || !item.name || !item.browser_download_url) return;
    const match = PATCH_ASSET_RE.exec(item.name);
    if (!match) return;
    const version = match[1];
    const assetArch = normalizeArch(match[2] || '');
    if (assetArch && assetArch !== 'x64' && assetArch !== 'ia32' && assetArch !== 'arm64') return;
    if (!isSafeVersion(version)) return;
    const key = version + '|' + assetArch;
    const slot = byKey.get(key) || { version: version, arch: assetArch };
    if (/patch\.json$/i.test(match[3])) slot.meta = item;
    else slot.asar = item;
    byKey.set(key, slot);
  });
  let best = null;
  let bestRank = Infinity;
  byKey.forEach(function (slot) {
    if (!slot.meta || !slot.asar) return;
    if (slot.arch && want && slot.arch !== want) return;
    const rank = (slot.arch ? 0 : 1) * 1e9; // 同版本下优先与客户端架构一致的产物
    if (!best || compareVersions(slot.version, best.version) > 0) {
      best = { version: slot.version, arch: slot.arch, meta: slot.meta, asar: slot.asar };
      bestRank = rank;
    } else if (best && compareVersions(slot.version, best.version) === 0 && rank < bestRank) {
      best = { version: slot.version, arch: slot.arch, meta: slot.meta, asar: slot.asar };
      bestRank = rank;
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
  const arch = normalizeArch(meta.arch || '');
  return { version: version, sha256: sha256, size: Math.round(size), file: file, arch: arch };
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
  // 暂存文件是 app.bin（不能带 .asar 后缀），因此这里只要求它存在且不是目标本身
  if (/app\.asar$/i.test(opts.stagedAsar)) throw new Error('待安装文件不能用 .asar 后缀（会被 Electron 当成归档读取）');
  if (opts.stagedAsar === opts.targetAsar) throw new Error('待安装文件与目标相同');
  const sha256 = String(opts.sha256 == null ? '' : opts.sha256).toLowerCase();
  if (sha256 && !SAFE_SHA_RE.test(sha256)) throw new Error('校验值不合法');
  const waitSeconds = Number(opts.waitSeconds) > 0 ? Number(opts.waitSeconds) : 90;
  // 就绪握手：脚本真正开始执行后立即写这个标记，主进程据此确认脚本已启动后再退出，
  // 避免「detached 子进程被创建却不执行 -File 脚本」导致的「程序关了但没替换、没重启」。
  const readyLine = opts.readyPath
    ? 'try { Add-Content -LiteralPath ' + quotePs(opts.readyPath) + ' -Value "ok" -Encoding ASCII -ErrorAction SilentlyContinue } catch {}'
    : null;
  const lines = [
    '$ErrorActionPreference = "Stop"',
    readyLine,
    '$pid0 = ' + pid,
    '$target = ' + quotePs(opts.targetAsar),
    '$staged = ' + quotePs(opts.stagedAsar),
    '$exe = ' + quotePs(opts.exePath),
    '$backup = $target + ".old"',
    '$log = Join-Path $env:TEMP "bili-downloader-update.log"',
    sha256 ? '$expect = ' + quotePs(sha256) : '$expect = ""',
    'function Write-Log($msg) { try { Add-Content -LiteralPath $log -Value ((Get-Date).ToString("s") + "  " + $msg) -ErrorAction SilentlyContinue } catch {} }',
    'function Fail($msg) {',
    '  Write-Log ("FAILED: " + $msg)',
    '  if (Test-Path -LiteralPath $backup) { Copy-Item -LiteralPath $backup -Destination $target -Force -ErrorAction SilentlyContinue }',
    '  try { Add-Type -AssemblyName PresentationFramework -ErrorAction SilentlyContinue; [System.Windows.MessageBox]::Show("更新失败：" + $msg + [Environment]::NewLine + [Environment]::NewLine + "已恢复原版本；若仍打不开，请到 GitHub 发布页下载完整安装包重新安装。", "哔哩下载器更新失败") | Out-Null } catch {}',
    '  try { Start-Process -FilePath $exe } catch {}',
    '  exit 1',
    '}',
    '$deadline = (Get-Date).AddSeconds(' + Math.round(waitSeconds) + ')',
    'while ((Get-Process -Id $pid0 -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 300 }',
    'if (Get-Process -Id $pid0 -ErrorAction SilentlyContinue) { Fail "旧进程在限时内没有退出" }',
    'Start-Sleep -Milliseconds 500',  // 主进程退出后给渲染/GPU 子进程留出释放 app.asar 句柄的时间，避免「文件被占用」导致替换失败',
    'if (-not (Test-Path -LiteralPath $staged)) { Fail "补丁文件不存在" }',
    'if ($expect -ne "") {',
    '  $actual = ""',
    '  try { $actual = (Get-FileHash -LiteralPath $staged -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower() }',
    '  catch { try { $c = (& certutil.exe -hashfile $staged SHA256 2>$null) -join " "; $m = [regex]::Match($c, "(?i)[0-9a-f]{64}"); if ($m.Success) { $actual = $m.Value.ToLower() } } catch {} }',
    '  if ($actual -ne $expect) { Fail "补丁校验不通过（可能下载损坏）" }',
    '}',
    '$hadTarget = Test-Path -LiteralPath $target',
    'try {',
    '  if ($hadTarget) { Copy-Item -LiteralPath $target -Destination $backup -Force -ErrorAction Stop }',
    '  Copy-Item -LiteralPath $staged -Destination $target -Force -ErrorAction Stop',
    '} catch { Fail ("替换失败：" + $_.Exception.Message) }',
    'if (-not (Test-Path -LiteralPath $target)) { Fail "写入后目标文件不见了" }',
    'if ((Get-Item -LiteralPath $target).Length -ne (Get-Item -LiteralPath $staged).Length) { Fail "写入后大小不一致" }',
    'Write-Log ("OK: " + $target)',
    'try { Start-Process -FilePath $exe -ErrorAction Stop } catch { Write-Log ("重启失败：" + $_.Exception.Message) }',
    'Start-Sleep -Seconds 2',
    'Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue',
    'Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue',
    // 提权模式用 -EncodedCommand 传的是脚本内容，没有磁盘路径（$MyInvocation.MyCommand.Path 为空），
    // 空字符串传给 -LiteralPath 会报参数绑定错误，必须判空后再删
    '$self = $MyInvocation.MyCommand.Path',
    'if ($self) { Remove-Item -LiteralPath $self -Force -ErrorAction SilentlyContinue }'
  ].filter(function (line) { return line !== null; });
  return lines.join('\r\n') + '\r\n';
}

/* 轮询等待某个文件出现（就绪握手）。cancelled 返回 true 时提前结束并返回 false。
 * 纯异步、无副作用，供主进程确认更新脚本是否真的启动。 */
function waitForFile(file, timeoutMs, intervalMs, cancelled) {
  const target = String(file == null ? '' : file);
  const timeout = Math.max(0, Number(timeoutMs) || 0);
  const interval = Math.max(20, Number(intervalMs) || 100);
  const isCancelled = typeof cancelled === 'function' ? cancelled : function () { return false; };
  return new Promise(function (resolve) {
    const deadline = Date.now() + timeout;
    (function poll() {
      if (isCancelled()) return resolve(false);
      let exists = false;
      try { exists = !!target && fs.existsSync(target); } catch (e) { exists = false; }
      if (exists) return resolve(true);
      if (Date.now() >= deadline) return resolve(false);
      setTimeout(poll, interval);
    })();
  });
}

/* 提权安装的外层命令（两层 -EncodedCommand，彻底绕开命令行引号解析）。
 * 之前的写法把 apply-update.ps1 的磁盘路径塞进 -ArgumentList 的内联字符串里，再给 -File
 * 后面拼一对双引号。Windows PowerShell 5.1 的 Start-Process 对 -ArgumentList 只是把数组用
 * 空格 join，不会转义元素里已有的双引号；一旦路径含空格/中文（安装目录「哔哩下载器」、
 * 用户名带空格），ShellExecuteEx 传下去的 lpParameters 里那对双引号会被 CommandLineToArgvW
 * 吃掉，-File 后面的路径被截断 → 提权窗口一闪而过、脚本没跑，外层却按 exit 0 退出，
 * 用户看到「点了重启并更新，程序关了却没更新、没重启」。这里改成把脚本内容本身编码成
 * -EncodedCommand（UTF-16LE Base64），路径只作为脚本里的字面量存在、不再经过命令行参数
 * 解析；Base64 不含空格和引号，join 后原样透传，没有可被破坏的引号。 */
function buildElevateCommand(scriptContent) {
  const content = String(scriptContent == null ? '' : scriptContent);
  if (!content) throw new Error('提权脚本内容为空');
  const encoded = Buffer.from(content, 'utf16le').toString('base64');
  const argLine = '-NoProfile -ExecutionPolicy Bypass -EncodedCommand ' + encoded;
  return 'try { Start-Process -FilePath "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Verb RunAs -ArgumentList ' +
    quotePs(argLine) + ' -ErrorAction Stop } catch { exit 1223 }';
}

/* PowerShell -EncodedCommand：Base64(UTF-16LE)。
 * 外层用 `-Command "内联脚本"` 传带引号的命令时，Node 的 spawn 在 Windows 上会把内部双引号
 * 转义成 \"，而 PowerShell 对 \" 的还原规则与 C 运行时（CommandLineToArgvW）不一致，命令
 * 很容易被解析坏——尤其路径含空格或中文时，提权窗口一闪而过、脚本根本没跑起来，应用却已经
 * 按 exit 0 退出了（用户看到「点了重启并更新，程序关了却没更新、没重启」）。编码后彻底绕开引号问题。 */
function encodePsCommand(command) {
  return Buffer.from(String(command == null ? '' : command), 'utf16le').toString('base64');
}

/* 下载先写 .part，校验大小后再原子改名；Electron 的 fs 不会碰 .bin */
function finalizeDownload(partPath, finalPath) {
  if (!fs.existsSync(partPath)) throw new Error('补丁临时文件不存在');
  const size = fs.statSync(partPath).size;
  if (!size) throw new Error('补丁是空文件');
  if (finalPath && finalPath !== partPath) {
    fs.renameSync(partPath, finalPath);
  }
  return { path: finalPath || partPath, size: size };
}

/* 安装目录结构判定：不能用 fs 直接 stat app.asar（会被 Electron 当归档打开而报 Invalid package），
 * 改为列父目录确认里面有 app.asar 这个条目。 */
function inspectInstallDir(appDir) {
  const targets = resolveInstallTargets(appDir);
  let entries = [];
  try { entries = fs.readdirSync(targets.resources); } catch (e) { entries = []; }
  return {
    appDir: targets.appDir,
    resources: targets.resources,
    targetAsar: targets.targetAsar,
    installed: entries.indexOf(path.basename(targets.targetAsar)) >= 0,
    entries: entries
  };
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
  normalizeArch: normalizeArch,
  normalizePatchMeta: normalizePatchMeta,
  sha256File: sha256File,
  quotePs: quotePs,
  buildApplyScript: buildApplyScript,
  waitForFile: waitForFile,
  buildElevateCommand: buildElevateCommand,
  encodePsCommand: encodePsCommand,
  isWritableDir: isWritableDir,
  resolveInstallTargets: resolveInstallTargets,
  tagFromReleaseUrl: tagFromReleaseUrl,
  patchAssetUrls: patchAssetUrls,
  patchMirrorUrls: patchMirrorUrls,
  STAGED_NAME: STAGED_NAME,
  PART_SUFFIX: PART_SUFFIX,
  finalizeDownload: finalizeDownload,
  inspectInstallDir: inspectInstallDir,
  RELEASE_REPO: RELEASE_REPO
};
