/* 增量更新纯函数测试：版本比较、补丁配对、元数据校验、应用脚本生成、安装目录判定 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const updater = require('../lib/updater');

test('版本比较：数字段比较而不是字典序', () => {
  assert.strictEqual(updater.compareVersions('1.9.10', '1.9.9'), 1);
  assert.strictEqual(updater.compareVersions('1.9.9', '1.9.10'), -1);
  assert.strictEqual(updater.compareVersions('v1.10.0', '1.9.9'), 1);
  assert.strictEqual(updater.compareVersions('1.9.5', '1.9.5'), 0);
  assert.strictEqual(updater.isNewer('1.9.6', '1.9.5'), true);
  assert.strictEqual(updater.isNewer('1.9.5', '1.9.5'), false);
  assert.strictEqual(updater.isNewer('1.9.4', '1.9.5'), false);
});

test('版本号格式校验：拒绝路径注入式的“版本号”', () => {
  assert.strictEqual(updater.isSafeVersion('1.9.6'), true);
  assert.strictEqual(updater.isSafeVersion('1.9'), true);
  assert.strictEqual(updater.isSafeVersion('../../1.9.6'), false);
  assert.strictEqual(updater.isSafeVersion('1.9.6/../x'), false);
  assert.strictEqual(updater.isSafeVersion(''), false);
});

const asset = (name, version) => ({
  name,
  size: 1024,
  browser_download_url: 'https://github.com/o/r/releases/download/v' + version + '/' + name
});

test('补丁配对：同版本 json + asar 齐全才返回，取最高版本', () => {
  const assets = [
    asset('BiliDownloader-1.9.6-app.asar', '1.9.6'),
    asset('BiliDownloader-1.9.6-patch.json', '1.9.6'),
    asset('BiliDownloader-1.9.7-app.asar', '1.9.7'),
    asset('BiliDownloader-1.9.5-app.asar', '1.9.5'),
    asset('BiliDownloader-1.9.5-patch.json', '1.9.5'),
    { name: 'BiliDownloader-1.9.6-x64-Setup.exe', browser_download_url: 'https://x/y.exe' }
  ];
  const pair = updater.pickPatchAssets(assets);
  assert.ok(pair);
  assert.strictEqual(pair.version, '1.9.6', '1.9.7 缺 patch.json，不能当补丁用');
  assert.match(pair.asar.name, /app\.asar$/);
  assert.match(pair.meta.name, /patch\.json$/);
});

test('补丁配对：带架构后缀时按客户端架构挑，跨架构补丁忽略', () => {
  const n = name => ({ name, browser_download_url: 'https://x/' + name });
  const assets = [
    n('BiliDownloader-1.10.0-x64-app.asar'), n('BiliDownloader-1.10.0-x64-patch.json'),
    n('BiliDownloader-1.10.0-ia32-app.asar'), n('BiliDownloader-1.10.0-ia32-patch.json')
  ];
  assert.strictEqual(updater.pickPatchAssets(assets, 'x64').arch, 'x64');
  assert.strictEqual(updater.pickPatchAssets(assets, 'ia32').arch, 'ia32');
  assert.strictEqual(updater.pickPatchAssets(assets, 'arm64'), null, '没有对应架构补丁时回落整包');
});

test('补丁配对：无架构后缀的产物对所有架构通用', () => {
  const n = name => ({ name, browser_download_url: 'https://x/' + name });
  const pair = updater.pickPatchAssets([n('BiliDownloader-1.11.0-app.asar'), n('BiliDownloader-1.11.0-patch.json')], 'x64');
  assert.strictEqual(pair.version, '1.11.0');
  assert.strictEqual(pair.arch, '');
});

test('补丁配对：缺一半或空列表时返回 null（回落到整包）', () => {
  assert.strictEqual(updater.pickPatchAssets([]), null);
  assert.strictEqual(updater.pickPatchAssets(null), null);
  assert.strictEqual(updater.pickPatchAssets([asset('BiliDownloader-1.9.6-app.asar', '1.9.6')]), null);
  assert.strictEqual(updater.pickPatchAssets([
    { name: 'BiliDownloader-../../etc-app.asar', browser_download_url: 'https://x/y' },
    { name: 'BiliDownloader-../../etc-patch.json', browser_download_url: 'https://x/z' }
  ]), null);
});

test('元数据校验：sha256 / 大小 / 只允许 app.asar', () => {
  const good = { version: 'v1.9.6', sha256: 'a'.repeat(64), size: 4096, file: 'app.asar' };
  const meta = updater.normalizePatchMeta(good);
  assert.deepStrictEqual(meta, { version: '1.9.6', sha256: 'a'.repeat(64), size: 4096, file: 'app.asar', arch: '' });
  assert.strictEqual(updater.normalizePatchMeta({ ...good, arch: 'x64' }).arch, 'x64');

  assert.throws(() => updater.normalizePatchMeta({ ...good, sha256: 'xyz' }), /sha256/);
  assert.throws(() => updater.normalizePatchMeta({ ...good, size: 0 }), /大小/);
  assert.throws(() => updater.normalizePatchMeta({ ...good, file: '哔哩下载器.exe' }), /app\.asar/);
  assert.throws(() => updater.normalizePatchMeta({ ...good, version: '../1.9.6' }), /版本号/);
});

test('应用脚本：单引号转义，等待旧进程退出再覆盖并重启', () => {
  const script = updater.buildApplyScript({
    pid: 1234,
    stagedAsar: "C:\\Users\\a'b\\AppData\\Local\\x\\app.bin",
    targetAsar: 'C:\\Program Files\\哔哩下载器\\resources\\app.asar',
    exePath: 'C:\\Program Files\\哔哩下载器\\哔哩下载器.exe'
  });
  assert.match(script, /\$pid0 = 1234/);
  assert.match(script, /a''b/, '单引号必须翻倍，避免破坏 PowerShell 字符串');
  assert.match(script, /Get-Process -Id \$pid0/);
  assert.match(script, /Copy-Item -LiteralPath \$staged -Destination \$target -Force/);
  assert.match(script, /Start-Process -FilePath \$exe/);
  const copyAt = script.indexOf('Copy-Item -LiteralPath \$staged');
  const waitAt = script.indexOf('Get-Process -Id $pid0');
  assert.ok(waitAt >= 0 && waitAt < copyAt, '必须等旧进程退出后再覆盖 app.asar');

  assert.throws(() => updater.buildApplyScript({ pid: 0, stagedAsar: 'a/app.bin', targetAsar: 'b/app.asar', exePath: 'c.exe' }), /进程号/);
  assert.throws(() => updater.buildApplyScript({ pid: 1, stagedAsar: 'a/app.bin', targetAsar: 'b/app.asar' }), /exePath/);
  assert.throws(() => updater.buildApplyScript({ pid: 1, stagedAsar: 'a/app.bin', targetAsar: 'b/main.js', exePath: 'c.exe' }), /app\.asar/);
  // 暂存文件带 .asar 后缀会被 Electron 的 fs 当归档打开（"Invalid package"），必须拒绝
  assert.throws(() => updater.buildApplyScript({ pid: 1, stagedAsar: 'a/app.asar', targetAsar: 'b/app.asar', exePath: 'c.exe' }), /不能带|\.asar/);
});

test('发布页兜底：从 tag 地址解析版本 + 按约定拼资产地址', () => {
  assert.strictEqual(updater.tagFromReleaseUrl('https://github.com/GenshinplayerDom/bilibili-downloader/releases/tag/v1.10.0'), 'v1.10.0');
  assert.strictEqual(updater.tagFromReleaseUrl('https://github.com/x/y/releases/tag/1.9.9?foo=1'), '1.9.9');
  assert.strictEqual(updater.tagFromReleaseUrl('https://github.com/x/y/releases/latest'), '');
  assert.strictEqual(updater.tagFromReleaseUrl(''), '');

  const urls = updater.patchAssetUrls('1.10.0', 'x64');
  assert.strictEqual(urls.meta, 'https://github.com/GenshinplayerDom/bilibili-downloader/releases/download/v1.10.0/BiliDownloader-1.10.0-x64-patch.json');
  assert.strictEqual(urls.asar, 'https://github.com/GenshinplayerDom/bilibili-downloader/releases/download/v1.10.0/BiliDownloader-1.10.0-x64-app.asar');
  assert.match(urls.setup, /-x64-Setup\.exe$/);
  assert.match(urls.portable, /-x64-portable\.zip$/);
  assert.match(urls.release, /releases\/tag\/v1\.10\.0$/);
  assert.throws(() => updater.patchAssetUrls('../x', 'x64'), /版本号/);
});

test('应用脚本：带校验值时会自校验并能在失败时回滚', () => {
  const sha = 'b'.repeat(64);
  const script = updater.buildApplyScript({
    pid: 4321,
    stagedAsar: 'C:\\tmp\\app.bin',
    targetAsar: 'C:\\Program Files\\哔哩下载器\\resources\\app.asar',
    exePath: 'C:\\Program Files\\哔哩下载器\\哔哩下载器.exe',
    sha256: sha
  });
  assert.match(script, /Get-FileHash -LiteralPath \$staged -Algorithm SHA256/, '替换前应再算一次 sha256');
  assert.ok(script.includes(sha), '脚本里应带上期望的 sha256');
  assert.match(script, /function Fail\(\$msg\)/, '失败要有统一处理');
  assert.match(script, /Copy-Item -LiteralPath \$backup -Destination \$target -Force -ErrorAction SilentlyContinue/, '失败时回滚备份');
  assert.match(script, /Start-Process -FilePath \$exe/, '失败时也要把程序拉起来，别让用户对着空桌面');
  assert.ok(script.indexOf('Get-FileHash') < script.indexOf('Copy-Item -LiteralPath $staged -Destination $target'), '先校验再覆盖');
  assert.throws(() => updater.buildApplyScript({ pid: 1, stagedAsar: 'a/app.bin', targetAsar: 'b/app.asar', exePath: 'c.exe', sha256: 'nope' }), /校验值/);
});

test('暂存文件不能叫 app.asar：Electron 的 fs 会把它当归档打开', () => {
  assert.strictEqual(/\.asar$/i.test(updater.STAGED_NAME), false, '暂存名不带 .asar 后缀');
  assert.strictEqual(updater.STAGED_NAME, 'app.bin');
  assert.strictEqual(updater.PART_SUFFIX, '.part');
});

test('下载落盘：.part 必须改名成最终文件，不能只留 .part', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-fin-'));
  try {
    const part = path.join(dir, 'app.bin.part');
    const dest = path.join(dir, 'app.bin');
    fs.writeFileSync(part, 'payload');
    const out = updater.finalizeDownload(part, dest);
    assert.strictEqual(out.path, dest);
    assert.strictEqual(out.size, 7);
    assert.strictEqual(fs.existsSync(part), false, '.part 应被改名掉，而不是继续留在磁盘上');
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'payload');
    assert.throws(() => updater.finalizeDownload(path.join(dir, 'nope.part'), dest), /不存在/);
    const empty = path.join(dir, 'empty.part');
    fs.writeFileSync(empty, '');
    assert.throws(() => updater.finalizeDownload(empty, path.join(dir, 'empty.bin')), /空文件/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('安装目录判定：列父目录确认 app.asar，避免直接 stat 归档', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-inst-'));
  try {
    const resources = path.join(dir, 'resources');
    fs.mkdirSync(resources);
    assert.strictEqual(updater.inspectInstallDir(dir).installed, false, '没有 app.asar 时应判定为不可就地更新');
    fs.writeFileSync(path.join(resources, 'app.asar'), 'x');
    const info = updater.inspectInstallDir(dir);
    assert.strictEqual(info.installed, true);
    assert.strictEqual(info.targetAsar, path.join(resources, 'app.asar'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sha256File 与安装目录判定', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-upd-'));
  try {
    const file = path.join(dir, 'app.asar');
    fs.writeFileSync(file, 'hello');
    const sum = await updater.sha256File(file);
    assert.strictEqual(sum, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');

    assert.strictEqual(updater.isWritableDir(dir), true);
    const missing = path.join(dir, 'nope');
    assert.strictEqual(updater.isWritableDir(missing), false, '目录不存在时不能误判为可写');

    const targets = updater.resolveInstallTargets(dir);
    assert.strictEqual(targets.resources, path.join(dir, 'resources'));
    assert.strictEqual(targets.targetAsar, path.join(dir, 'resources', 'app.asar'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('补丁元数据镜像：走 jsDelivr 留档，拒绝非法版本', () => {
  const m = updater.patchMirrorUrls('v1.10.9');
  assert.strictEqual(m.version, '1.10.9');
  assert.strictEqual(m.meta.length, 2);
  for (const url of m.meta) {
    assert.match(url, /^https:\/\/(cdn|fastly)\.jsdelivr\.net\/gh\/GenshinplayerDom\/bilibili-downloader@main\/updates\/v1\.10\.9\.json$/);
  }
  assert.throws(() => updater.patchMirrorUrls('../../etc'), /版本号/);
});

test('提权命令：脚本内容走 -EncodedCommand，不再把路径拼进 -ArgumentList', () => {
  const script = updater.buildApplyScript({
    pid: 4321,
    stagedAsar: 'C:\\Users\\John Doe\\AppData\\Roaming\\哔哩下载器\\update\\1.10.20\\app.bin',
    targetAsar: 'C:\\Program Files\\哔哩下载器\\resources\\app.asar',
    exePath: 'C:\\Program Files\\哔哩下载器\\哔哩下载器.exe'
  });
  const cmd = updater.buildElevateCommand(script);
  // 内层必须用 -EncodedCommand 传脚本内容，而不是 -File 加磁盘路径（那会在引号解析时被截断）
  assert.match(cmd, /-EncodedCommand [A-Za-z0-9+/]+={0,2}/);
  assert.ok(!/-File\b/.test(cmd), '不能再走 -File 磁盘路径');
  assert.match(cmd, /-Verb RunAs/);
  assert.match(cmd, /catch \{ exit 1223 \}/);
  // 用完整路径 powershell.exe，避免提权上下文里 PATH 被篡改后找不到
  assert.match(cmd, /\$env:SystemRoot\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe/);
});

test('提权命令：空脚本内容直接拒绝', () => {
  assert.throws(() => updater.buildElevateCommand(''), /为空/);
  assert.throws(() => updater.buildElevateCommand(null), /为空/);
  assert.throws(() => updater.buildElevateCommand(undefined), /为空/);
});

test('提权命令编码：-EncodedCommand 用 UTF-16LE Base64，脚本内容（含中文与引号）可无损还原', () => {
  const script = updater.buildApplyScript({
    pid: 4321,
    stagedAsar: 'C:\\tmp\\app.bin',
    targetAsar: 'C:\\Program Files\\哔哩下载器\\resources\\app.asar',
    exePath: 'C:\\Program Files\\哔哩下载器\\哔哩下载器.exe'
  });
  const launch = updater.buildElevateCommand(script);
  const enc = updater.encodePsCommand(launch);
  assert.ok(/^[A-Za-z0-9+/]+={0,2}$/.test(enc), '必须是 Base64');
  const back = Buffer.from(enc, 'base64').toString('utf16le');
  assert.strictEqual(back, launch, '外层编码必须能无损还原');
  // 内层 -EncodedCommand 也必须能还原回脚本原文（含中文与单引号路径）
  const inner = /-EncodedCommand ([A-Za-z0-9+/]+={0,2})/.exec(launch);
  assert.ok(inner, 'launch 里必须含内层 -EncodedCommand');
  const decoded = Buffer.from(inner[1], 'base64').toString('utf16le');
  assert.strictEqual(decoded, script, '内层编码必须能无损还原脚本内容');
});

test('应用脚本：备份/覆盖/重启都包在 try-catch，失败不再静默退出', () => {
  const script = updater.buildApplyScript({
    pid: 4321,
    stagedAsar: 'C:\\tmp\\app.bin',
    targetAsar: 'C:\\Program Files\\哔哩下载器\\resources\\app.asar',
    exePath: 'C:\\Program Files\\哔哩下载器\\哔哩下载器.exe'
  });
  // 备份 + 覆盖必须在同一 try 块里，任何一步失败走 Fail（弹窗 + 恢复 + 重启），而不是 $ErrorActionPreference=Stop 下静默退出
  assert.match(script, /try \{\r?\n  if \(\$hadTarget\) \{ Copy-Item -LiteralPath \$target -Destination \$backup -Force -ErrorAction Stop \}/);
  assert.match(script, /Copy-Item -LiteralPath \$staged -Destination \$target -Force -ErrorAction Stop/);
  assert.match(script, /\} catch \{ Fail \("替换失败："/);
  // 重启也要兜底：asar 已经换好了，重启失败只写日志，不能再让脚本半途崩掉
  assert.match(script, /try \{ Start-Process -FilePath \$exe -ErrorAction Stop \} catch \{ Write-Log \("重启失败："/);
  // 等主进程退出后留 500ms 给渲染/GPU 子进程释放 app.asar 句柄
  assert.match(script, /Start-Sleep -Milliseconds 500/);
});

test('就绪握手：脚本开头先写 ready 标记，且不再出现 null 行', () => {
  const script = updater.buildApplyScript({
    pid: 4321,
    stagedAsar: 'C:\\tmp\\app.bin',
    targetAsar: 'C:\\Program Files\\哔哩下载器\\resources\\app.asar',
    exePath: 'C:\\Program Files\\哔哩下载器\\哔哩下载器.exe',
    readyPath: 'C:\\Users\\qiao\\AppData\\Roaming\\bili-downloader-client\\update\\apply-ready.tmp'
  });
  const first = script.split(/\r?\n/)[0];
  assert.strictEqual(first, '$ErrorActionPreference = "Stop"');
  assert.match(script.split(/\r?\n/)[1], /^try \{ Add-Content -LiteralPath 'C:\\Users\\qiao\\AppData\\Roaming\\bili-downloader-client\\update\\apply-ready\.tmp' -Value "ok" -Encoding ASCII/, 'ready 标记必须在脚本最前面写入');
  assert.ok(!/\r?\nnull\r?\n/.test(script), '不能把 null 拼进脚本');
  assert.ok(script.indexOf('apply-ready.tmp') < script.indexOf('Get-Process -Id $pid0'), '先握手再等旧进程退出');
  // 没传 readyPath 时不应出现 Add-Content ready 行
  const noReady = updater.buildApplyScript({ pid: 1, stagedAsar: 'a/app.bin', targetAsar: 'b/app.asar', exePath: 'c.exe' });
  assert.ok(!/apply-ready/.test(noReady));
});

test('脚本自清理：提权模式没有磁盘脚本路径，不能把空字符串传给 -LiteralPath', () => {
  const script = updater.buildApplyScript({ pid: 1, stagedAsar: 'a/app.bin', targetAsar: 'b/app.asar', exePath: 'c.exe' });
  assert.match(script, /\$self = \$MyInvocation\.MyCommand\.Path/);
  assert.match(script, /if \(\$self\) \{ Remove-Item -LiteralPath \$self -Force -ErrorAction SilentlyContinue \}/);
  assert.ok(!/Remove-Item -LiteralPath \$MyInvocation\.MyCommand\.Path/.test(script));
});

test('waitForFile：出现即真、超时为假、取消立即假', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-ready-'));
  const file = path.join(dir, 'apply-ready.tmp');
  // 一开始不存在 → 超时返回 false
  assert.strictEqual(await updater.waitForFile(file, 120, 30), false);
  // 延迟写文件 → 能等到
  setTimeout(() => fs.writeFileSync(file, 'ok'), 60);
  assert.strictEqual(await updater.waitForFile(file, 2000, 30), true);
  // 已存在立即返回
  const t0 = Date.now();
  assert.strictEqual(await updater.waitForFile(file, 2000, 30), true);
  assert.ok(Date.now() - t0 < 200, '文件已存在时不应空等');
  // 取消时立刻返回 false
  fs.unlinkSync(file);
  const t1 = Date.now();
  assert.strictEqual(await updater.waitForFile(file, 5000, 30, () => true), false);
  assert.ok(Date.now() - t1 < 200, '取消后应立即返回');
  fs.rmSync(dir, { recursive: true, force: true });
});
