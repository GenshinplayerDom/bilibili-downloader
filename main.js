/* Desktop main process: authenticated loopback proxy, encrypted login, managed files, and validated downloads. */
'use strict';

const { app, BrowserWindow, ipcMain, session, dialog, shell, safeStorage } = require('electron');
const path = require('path');
const os = require('os');
if (process.env.BILI_DATA_DIR) app.setPath('userData', path.resolve(process.env.BILI_DATA_DIR));
const fs = require('fs');
const zlib = require('zlib');
const childProcess = require('child_process');
const proxy = require('./server.js');
const security = require('./lib/security');
const netReset = require('./lib/net-reset');
const { CookieStore } = require('./lib/cookie-store');
const loginProbe = require('./lib/login-probe');
const { Downloader, DownloadControl, pauseOutcome } = require('./lib/downloader');
const danmaku = require('./lib/danmaku');
const updater = require('./lib/updater');
const { pathToFileURL } = require('url');
const downloader = new Downloader({ cookie: () => proxy.buildCookie(), connections: 64 });
// connections=64：批量下载时最多 maxConcurrent(默认8) 个任务并发，每个任务视频流+音频流 2 条流同时下载，
// 最坏 16 条流争抢连接。连接池过小（原32）会让每流只分到约 2 个连接、并行度骤降、批量下载明显变慢；
// 提至 64 后每流平均可达 4 连接（吞吐翻倍）。单任务时每条流的实际连接受 threads(≤16) 限制不会超量，
// 因此提高连接池不会导致单任务过度并发。分片下载写盘为逐分片独立流，最后顺序组装，见 lib/downloader.js。
const controls = new Map();
let cookieStore, proxyStart;
let managed = [];
const appUrl = pathToFileURL(path.join(__dirname, 'index.html')).href;
function trustedSender(event) {
  return win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === appUrl;
}
function ipcHandle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trustedSender(event)) throw new Error('不允许的页面请求');
    return handler(event, ...args);
  });
}
function rememberFile(file) {
  if (!fs.existsSync(file)) return;
  managed = managed.filter(item => item.path !== file);
  managed.push({ path: path.resolve(file), root: fs.realpathSync(path.dirname(file)) });
  const target = path.join(app.getPath('userData'), 'managed-files.json');
  fs.writeFileSync(target + '.tmp', JSON.stringify(managed));
  fs.renameSync(target + '.tmp', target);
}
function checkedFile(file) {
  return security.assertManagedPath(file, managed.map(item => item.root), new Set(managed.map(item => item.path)));
}
function controlFor(token) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(token) || controls.has(token)) throw new Error('无效或重复的任务标识');
  const control = new DownloadControl(); controls.set(token, control); return control;
}
function sendProgress(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

let PROXY_PORT = 8123;
const LOGIN_URL = 'https://passport.bilibili.com/login';
let win = null;
let loginWin = null;
let loginResolve = null;
let loginTimer = null;
let downloadDir = null;   // 本地下载目录（首次取系统下载目录，可设置页更改）

/* ---------- 全局：限速 / 统计 / 错误日志（优化：限速 · 速度统计 · 日志） ---------- */
function logFile() {
  return path.join(app.getPath('userData'), 'bili.log');
}
function logMsg(kind, msg) {
  try {
    var line = '[' + new Date().toISOString() + '][' + kind + '] ' + msg + '\n';
    fs.appendFileSync(logFile(), line);
    if (kind === 'error') console.error(msg);
    else console.log(msg);
  } catch (e) { }
}
function logError(msg) { logMsg('error', msg); }
// 主进程兜底：未捕获异常/未处理拒绝写日志后继续运行，避免静默退出
process.on('uncaughtException', function (error) {
  logError('主进程未捕获异常：' + (error && error.stack ? error.stack : String(error)));
});
process.on('unhandledRejection', function (reason) {
  logError('主进程未处理拒绝：' + (reason && reason.stack ? reason.stack : String(reason)));
});
/* ---------- 内置代理（端口自动探测：8123 被占用时顺延，避免代理起不来导致无法解析） ---------- */
async function startProxy() {
  for (let p = 8123; p <= 8138; p++) {
    try {
      await proxy.start(p);
      PROXY_PORT = p;
      return { ok: true, port: p };
    } catch (error) {
      if (p === 8138) throw error;   // 全部被占用则抛错，由一键修复兜底
    }
  }
}

async function restartProxy() {
  await proxy.stop();
  await new Promise(function (r) { setTimeout(r, 400); });
  try {
    proxyStart = startProxy();
    await proxyStart;
    return { ok: true, port: PROXY_PORT };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : '重启失败' };
  }
}

/* ---------- 登录窗口 ---------- */
function openLoginWindow() {
  return new Promise(function (resolve) {
    loginResolve = resolve;
    loginWin = new BrowserWindow({
      width: 480,
      height: 680,
      title: '登录哔哩哔哩',
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    loginWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    loginWin.webContents.on('will-navigate', (event, url) => {
      try { if (!security.matchesDomain(new URL(url).hostname, 'bilibili.com') || new URL(url).protocol !== 'https:') event.preventDefault(); }
      catch (_) { event.preventDefault(); }
    });
    loginWin.loadURL(LOGIN_URL);
    // 自动锁定二维码：页面加载完成后滚动到二维码区域并居中，避免用户自行滑动查找
    loginWin.webContents.on('did-finish-load', function () {
      if (loginWin && !loginWin.isDestroyed()) loginWin.focus();
      setTimeout(function () {
        if (!loginWin || loginWin.isDestroyed()) return;
        loginWin.webContents.executeJavaScript(
          "(function(){var sel='.qrcode-wrap,.qr-login,.login-scan,img[src*=\"qrcode\"],img.login-scan-qrcode,.scan-qr,[class*=\"qr-code\"],[class*=\"qrlogin\"]';" +
          "var q=document.querySelector(sel);" +
          "if(q){q.scrollIntoView({behavior:'instant',block:'center'});return true;}" +
          "return false;})()"
        ).catch(function () { });
      }, 700);
    });
    loginWin.on('closed', function () {
      if (loginTimer) { clearInterval(loginTimer); loginTimer = null; }
      loginWin = null;
      if (loginResolve) { loginResolve({ ok: false, error: '登录窗口已关闭' }); loginResolve = null; }
    });

    // 轮询 Cookie：出现 SESSDATA 即视为登录成功（扫码登录会跳转回主站）
    loginTimer = setInterval(function () {
      session.defaultSession.cookies.get({})
        .then(function (cookies) {
          // 同名字段多域并存时，优先取主站 .bilibili.com 的最新值（passport 域可能残留旧值）
          var map = {};
          var expMap = {};
          cookies.forEach(function (c) {
            var d = String(c.domain || '').toLowerCase();
            if (!security.matchesDomain(d.replace(/^\./, ''), 'bilibili.com')) return;
            var name = c.name;
            if (!(name in map) || (d.indexOf('bilibili.com') >= 0 && d.indexOf('passport') < 0)) {
              map[name] = c.value;
              // expirationDate 是秒级时间戳；会话 Cookie 没有该字段，记为 0 表示「到期时间未知」
              expMap[name] = c.expirationDate ? Math.round(c.expirationDate * 1000) : 0;
            }
          });
          if (map.SESSDATA && map.DedeUserID) {
            clearInterval(loginTimer); loginTimer = null;
            // 记下 SESSDATA 的到期时间：之后本地时间一过就直接判过期，不必联网探测
            saveLoginCookies(map, expMap.SESSDATA || 0);
            const success = loginResolve;
            loginResolve = null;
            if (success) success({ ok: true, uid: map.DedeUserID });
            if (loginWin && !loginWin.isDestroyed()) { loginWin.close(); }
            loginWin = null;
            if (loginResolve) {
              loginResolve({ ok: true, uid: map.DedeUserID });
              loginResolve = null;
            }
          }
        })
        .catch(function () { });
    }, 1000);
  });
}

function safeName(name) { return security.safeName(name); }
// 登录态有效性探测：nav 明确返回 isLogin:false 才判定过期，网络失败一律沿用本地判断，
// 避免断网时把有效登录误判成过期。结果缓存 10 分钟，避免每次刷新都打一次接口。
let loginProbeCache = { at: 0, logged: false, uid: '', ttl: 0, verified: true };
function resetLoginProbe() { loginProbeCache = { at: 0, logged: false, uid: '', ttl: 0, verified: true }; }

/* SESSDATA 的到期时间（登录时从 Chromium Cookie 库取得，B 站默认 180 天）。
   它的作用有两个：① 本地时间一过就直接判过期，不依赖网络；
   ② 临近到期时界面能提前提醒，而不是等某天下载突然只有 480P 才发现登录没了。 */
let loginMeta = { sessdataExp: 0 };
function loginMetaFile() { return path.join(app.getPath('userData'), 'login_meta.json'); }
function loadLoginMeta() {
  try {
    const j = JSON.parse(fs.readFileSync(loginMetaFile(), 'utf8'));
    loginMeta = { sessdataExp: Math.max(0, Number(j && j.sessdataExp) || 0) };
  } catch (_) { loginMeta = { sessdataExp: 0 }; }
  return loginMeta;
}
function saveLoginMeta(sessdataExp) {
  loginMeta = { sessdataExp: Math.max(0, Number(sessdataExp) || 0) };
  try {
    if (!loginMeta.sessdataExp) { fs.rmSync(loginMetaFile(), { force: true }); return; }
    const file = loginMetaFile();
    const temp = file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(loginMeta), { mode: 0o600 });
    fs.renameSync(temp, file);
  } catch (_) { /* 元数据写失败不影响登录本身 */ }
}
function clearLoginMeta() { loginMeta = { sessdataExp: 0 }; try { fs.rmSync(loginMetaFile(), { force: true }); } catch (_) { } }

async function loginStateWithProbe(force) {
  const info = proxy.getUserLoginInfo();
  if (!info.logged) return info;
  const now = Date.now();
  const exp = (loginMeta && loginMeta.sessdataExp) || 0;
  // 本地到期时间已过：直接算过期。断网时也能正确显示，不会把失效登录当成有效。
  if (loginProbe.expiredByClock(exp, now)) {
    loginProbeCache = loginProbe.nextCache(loginProbeCache, info.uid, 'expired', now);
    return loginProbe.toState(info, loginProbeCache, exp, now);
  }
  if (!force && loginProbe.cacheFresh(loginProbeCache, info.uid, now)) {
    return loginProbe.toState(info, loginProbeCache, exp, now);
  }
  let outcome = 'error';
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3000);
    let json = null;
    try {
      const res = await fetch('http://127.0.0.1:' + PROXY_PORT + '/api?url=' +
        encodeURIComponent('https://api.bilibili.com/x/web-interface/nav'), { headers: { 'X-Bili-Token': proxy.getAccessToken() }, signal: ac.signal });
      json = await res.json();
    } finally { clearTimeout(timer); }
    // code -101 = 账号未登录（Cookie 失效），0 + isLogin:false = 匿名态；这两种才算过期
    if (json && ((json.code === 0 && json.data && json.data.isLogin === false) || json.code === -101)) outcome = 'expired';
    else if (json && json.code === 0 && json.data && json.data.isLogin === true) outcome = 'ok';
    else outcome = 'error';   // 其它响应（风控 -352 / 代理错误体）不能当成「已登录」的证据
  } catch (e) {
    outcome = 'error';
  }
  loginProbeCache = loginProbe.nextCache(loginProbeCache, info.uid, outcome, now);
  return loginProbe.toState(info, loginProbeCache, exp, now);
}
function saveLoginCookies(map, sessdataExp) { proxy.setUserCookies(map); saveLoginMeta(sessdataExp); resetLoginProbe(); }
function restoreLoginCookies() {
  cookieStore = new CookieStore(app.getPath('userData'), safeStorage);
  loadLoginMeta();
  const saved = cookieStore.load();
  // Cookie 一旦变化（登录窗扫码、网页端粘贴、退出），登录探测缓存立即作废，
  // 否则同一账号重新登录后可能继续显示 10 分钟前的「已过期」
  proxy.onCookiesChanged(cookies => { cookieStore.save(cookies); resetLoginProbe(); });
  proxy.setUserCookies(saved);
}

function getDownloadDir() {
  if (downloadDir) return downloadDir;
  // 持久化：优先读取用户之前选择的目录，否则用系统下载目录
  try {
    var f = path.join(app.getPath('userData'), 'download_dir.txt');
    if (fs.existsSync(f)) {
      var saved = fs.readFileSync(f, 'utf8').trim();
      if (saved && fs.existsSync(saved)) {
        downloadDir = saved;
        return downloadDir;
      }
    }
  } catch (e) { }
  downloadDir = app.getPath('downloads');
  return downloadDir;
}

function saveDownloadDir(dir) {
  try {
    fs.writeFileSync(path.join(app.getPath('userData'), 'download_dir.txt'), dir, 'utf8');
  } catch (e) { }
}

/* 全局：所有下载统一保存到用户选择的本地目录，并把实际保存路径回传页面 */
function setupGlobalDownload() {
  session.defaultSession.on('will-download', function (event, item, contents) {
    if (!win || contents !== win.webContents) { event.preventDefault(); return; }
    let savePath;
    try { savePath = security.reserveOutput(getDownloadDir(), item.getFilename()); }
    catch (error) {
      sendProgress('bili:dl-path', { url: item.getURL(), filename: item.getFilename(), error: error.message });
      event.preventDefault(); return;
    }
    item.setSavePath(savePath);
    item.once('done', (_, state) => {
      if (state !== 'completed') {
        fs.rmSync(savePath, { force: true });
        sendProgress('bili:dl-path', { url: item.getURL(), filename: path.basename(savePath), error: '文件保存失败：' + state });
        return;
      }
      rememberFile(savePath);
      sendProgress('bili:dl-path', { url: item.getURL(), filename: path.basename(savePath), path: savePath });
    });
  });
}

function historyFile() {
  return path.join(app.getPath('userData'), 'download_history.json');
}
function writeHistory(list) {
  try {
    var f = historyFile();
    var tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(list, null, 1), 'utf8');
    fs.renameSync(tmp, f);
  } catch (e) { }
}
function getHistory() {
  try { return JSON.parse(fs.readFileSync(historyFile(), 'utf8')) || []; }
  catch (e) { return []; }
}
function addHistory(rec) {
  var list = getHistory();
  var item = Object.assign({ id: Date.now() + '-' + Math.floor(Math.random() * 9999), time: Date.now() }, rec || {});
  list.unshift(item);
  var trimmed = list.slice(0, 500);
  writeHistory(trimmed);
  return item;
}

/* ---------- ffmpeg（DASH 高清音视频合并） ---------- */
function ffmpegPath() {
  const packaged = path.join(process.resourcesPath || __dirname, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(packaged)) return packaged;
  try { const binary = require('ffmpeg-static'); if (binary && fs.existsSync(binary)) return binary; } catch (_) {}
  return null;
}
/** 磁盘可用空间（字节）；失败返回 Infinity（不阻断） */
function diskFreeBytes(dir) {
  try {
    const st = fs.statfsSync(dir);
    return Number(st.bavail) * Number(st.bsize);
  } catch (e) { return Infinity; }
}
function fmtBytes(n) { return n >= 1073741824 ? (n / 1073741824).toFixed(1) + 'GB' : (n / 1048576).toFixed(0) + 'MB'; }
/** 递归统计目录占用的字节数（用于日志里报「释放了多少」）。 */
function dirBytes(dir) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      try {
        if (entry.isDirectory()) total += dirBytes(full);
        else total += fs.statSync(full).size;
      } catch (e) { }
    }
  } catch (e) { }
  return total;
}
/** 清理下载目录里遗留的临时目录（.bili-parts-* 分片工作目录 / .bili-mux-* 合流目录）。
 *  崩溃、强杀或取消任务后这些目录会一直留在用户的下载文件夹里，单个能占满接近成品的大小；
 *  为免误删正在用或刚暂停待续的进度，只删「不在当前续传列表里」且「超过 2 小时没改动」的目录。 */
function cleanupTempDirs(liveDirs) {
  const root = getDownloadDir();
  const live = new Set();
  for (const dir of (liveDirs || [])) {
    try { live.add(fs.realpathSync(dir)); } catch (e) { }
  }
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return { removed: 0, bytes: 0 }; }
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  let removed = 0, bytes = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\.bili-(parts|mux)-/.test(entry.name)) continue;
    const full = path.join(root, entry.name);
    let real, mtime;
    try { real = fs.realpathSync(full); mtime = fs.statSync(real).mtimeMs; } catch (e) { continue; }
    if (live.has(real) || mtime > cutoff) continue;
    const size = dirBytes(real);
    try { fs.rmSync(real, { recursive: true, force: true }); removed += 1; bytes += size; } catch (e) { return { removed, bytes }; }
  }
  if (removed) logMsg('cleanup', '清理残留临时目录 ' + removed + ' 个，释放约 ' + fmtBytes(bytes));
  return { removed: removed, bytes: bytes };
}
/** 同一路媒体的多个 CDN 备选指向同一份内容：取最大值，不能累加。
 *  （主 CDN + backupUrl 通常 2~3 个，累加会把预检值放大数倍，误报「磁盘空间不足」） */
async function maxUrlBytes(urls) {
  const results = await Promise.allSettled((urls || []).map(u =>
    downloader.probe(u, new AbortController().signal)));
  let max = 0;
  for (const r of results) {
    if (r.status === 'fulfilled' && Number.isFinite(r.value.total)) max = Math.max(max, r.value.total);
  }
  return max;
}
/** 下载前磁盘空间预检（直链流式下载）。
 *  1.9 起落盘是「单个工作文件 + 完成后改名」，不再额外留一份拼装副本，实际只需要约 1 倍空间；
 *  urls 是同一路媒体的多个 CDN 备选（镜像），必须取最大值而不是累加——累加会把预检值放大数倍，
 *  在磁盘还剩大半空间时误报「磁盘空间不足」。留 20% 余量覆盖稀疏预占与元数据。 */
async function precheckUrls(dir, urls) {
  const free = diskFreeBytes(dir);
  if (!Number.isFinite(free)) return;              // 无法探测则不阻断
  let est = 0;
  try { est = await maxUrlBytes(urls); } catch (e) { }
  const need = est * 1.2;
  if (est > 0 && need > free) {
    throw new Error('磁盘空间不足：预计需约 ' + fmtBytes(need) + '，当前剩余 ' + fmtBytes(free) + '。请清理空间或更换下载目录后重试。');
  }
}
/** DASH 合流下载前的磁盘预检：视频取各 CDN 备选的最大值 + 音频最大值。
 *  合流期间临时目录里同时存在「两路流」和「合并输出」，所以按 2 倍估（faststart 是原地重排，
 *  不再额外多一份）。旧版按 2.5 倍且把镜像地址累加，经常在空间充足时误报不足。 */
async function precheckDiskSpace(dir, payload) {
  const free = diskFreeBytes(dir);
  if (!Number.isFinite(free)) return;              // 无法探测则不阻断
  let est = 0;
  try {
    const vids = payload.videoUrls || (payload.videoUrl ? [payload.videoUrl] : []);
    const auds = payload.audioUrls || (payload.audioUrl ? [payload.audioUrl] : []);
    const [v, a] = await Promise.all([maxUrlBytes(vids), maxUrlBytes(auds)]);
    est = v + a;
  } catch (e) { }
  const need = est * 2.1;
  if (est > 0 && need > free) {
    throw new Error('磁盘空间不足：预计需约 ' + fmtBytes(need) + '，当前剩余 ' + fmtBytes(free) + '。请清理空间或更换下载目录后重试。');
  }
}
/** 直接下载（弹幕/字幕等非媒体文件）：带 UA/Referer、禁用压缩，不经分片下载器，
 *  规避 Range/probe/压缩限制导致的失败 */
function directDownload(url, dest, depth) {
  depth = depth || 0;
  return new Promise((resolve, reject) => {
    if (depth > 5) return reject(new Error('重定向次数过多'));
    // 只允许 B 站 API / 媒体白名单域名，避免渲染层传入任意地址导致 SSRF 或重定向到任意主机
    let safeUrl;
    try { safeUrl = security.validateUrl(url, 'media').href; } catch (e) { return reject(e); }
    const u = new URL(safeUrl);
    const mod = u.protocol === 'http:' ? require('http') : require('https');
    const req = mod.request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, method: 'GET',
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://www.bilibili.com/', 'Accept-Encoding': 'identity' }
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.destroy();
        return directDownload(new URL(res.headers.location, safeUrl).href, dest, depth + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.destroy();
        return reject(new Error('下载失败（HTTP ' + res.statusCode + '）'));
      }
      // B 站部分接口（如弹幕 dm/list.so）即使请求 identity 仍返回 gzip/deflate：全量缓冲后同步解压写入
      const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => {
        try {
          let buf = Buffer.concat(chunks);
          if (encoding.indexOf('gzip') >= 0) buf = zlib.gunzipSync(buf);
          else if (encoding.indexOf('deflate') >= 0) {
            try { buf = zlib.inflateSync(buf); } catch (e) { buf = zlib.inflateRawSync(buf); }
          }
          fs.writeFile(dest, buf, (err) => err ? reject(err) : resolve());
        } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('下载超时')));
    req.end();
  });
}
function runFfmpeg(args, onProgress, control) {
  return control.run(signal => new Promise((resolve, reject) => {
    const ff = ffmpegPath();
    if (!ff) return reject(new Error('未找到 ffmpeg，请运行 npm ci 后重试'));
    const child = childProcess.spawn(ff, ['-nostdin', '-progress', 'pipe:1', ...args], { windowsHide: true });
    let errorText = '', duration = 0;
    const abort = () => child.kill();
    signal.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', data => {
      const match = /out_time_us=(\d+)/.exec(String(data));
      if (match && duration && onProgress) onProgress(Math.min(Number(match[1]) / duration, 1));
    });
    child.stderr.on('data', data => {
      errorText = (errorText + data).slice(-8192);
      const match = /Duration:\s*(\d+):(\d+):(\d+\.\d+)/.exec(errorText);
      if (match) duration = (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1e6;
    });
    child.on('error', reject);
    child.on('close', code => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(signal.reason);
      else if (code === 0) resolve();
      else reject(new Error('ffmpeg 合并失败：' + errorText.slice(-400)));
    });
  }));
}
async function muxDownload(payload) {
  const token = payload.token;
  const control = controlFor(token);
  const dir = getDownloadDir();
  let tmpDir, outPath, complete = false, videoResume = null, audioResume = null;
  try {
    await precheckDiskSpace(dir, payload);
    outPath = security.reserveOutput(dir, payload.filename);
    tmpDir = fs.mkdtempSync(path.join(dir, '.bili-mux-'));
    const video = path.join(tmpDir, 'video.m4s');
    const audio = path.join(tmpDir, 'audio.m4s');
    const progress = { v: 0, a: 0 };
    const totals = { v: 0, a: 0 };          // 两路流的真实字节数，用来按「字节占比」算总进度
    const got = { v: 0, a: 0 };             // 两路流已下载的字节数
    const videoUrls = payload.videoUrls || [payload.videoUrl];
    const audioUrls = payload.audioUrls || (payload.audioUrl ? [payload.audioUrl] : []);
    // 旧算法把视频流和音频流各自的比例直接平均：音频只有几十兆、视频几个 G 时，
    // 音频一下完进度条就冲到接近 90%，随后又被视频拉回来，看起来像「进度倒退」。
    // 现在按已下载字节 / 总字节算，续传时也能从真实位置接着走。
    const report = (key, fraction, bytes, speed) => {
      progress[key] = fraction;
      got[key] = Number(bytes) || 0;
      const denom = totals.v + totals.a;
      const frac = denom > 0
        ? .9 * Math.min((got.v + got.a) / denom, 1)
        : .9 * (progress.v + progress.a) / (audioUrls.length ? 2 : 1);
      sendProgress('bili:mux-progress', { token, frac, speed, stage: '下载中' });
    };
    const resumeDirs = (payload.resumeDirs && Array.isArray(payload.resumeDirs)) ? payload.resumeDirs : [];
    // 复用的分片目录来自上一次的临时容器；成功合并后要把那个旧容器一起收掉，否则空目录会留在下载文件夹里
    videoResume = security.assertResumeDir(resumeDirs[0] || payload.resumeDir, getDownloadDir()) || undefined;
    audioResume = security.assertResumeDir(resumeDirs[1], getDownloadDir()) || undefined;
    const partOpts = { threads: payload.threads, control, keepPartsOnAbort: payload.persistParts === true,
      onProgress: (...args) => report('v', ...args),
      onTotal: total => { totals.v = Number(total) || 0; },
      onTemp: td => sendProgress('bili:mux-progress', { token, tempDir: td, resKey: 'v', stage: '下载中' }) };
    const jobs = [downloader.download(videoUrls, video, { ...partOpts, resumeDir: videoResume })];
    if (audioUrls.length) jobs.push(downloader.download(audioUrls, audio, {
      ...partOpts, resumeDir: audioResume,
      onProgress: (...args) => report('a', ...args),
      onTotal: total => { totals.a = Number(total) || 0; },
      onTemp: td => sendProgress('bili:mux-progress', { token, tempDir: td, resKey: 'a', stage: '下载中' })
    }));
    const results = await Promise.allSettled(jobs.map(job => job.catch(error => { control.cancel(); throw error; })));
    const failed = results.find(result => result.status === 'rejected' && result.reason.code !== 'CANCELLED') || results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    await control.ready();
    control.phase = 'merging';
    sendProgress('bili:mux-progress', { token, frac: .9, speed: 0, stage: '正在合并音视频', phase: 'merging' });
    const start = Number(payload.start) || 0, end = Number(payload.end) || 0;
    if (start < 0 || end < 0 || (end && end <= start)) throw new Error('无效的片段时间');
    const isMp4 = path.extname(outPath).toLowerCase() === '.mp4';
    const ext = path.extname(outPath);
    const staged = path.join(tmpDir, 'output' + ext);
    const onMerge = fraction => sendProgress('bili:mux-progress', { token, frac: .9 + fraction * .1, stage: '正在合并音视频', phase: 'merging' });
    if (!start && !end) {
      // 无片段：视频流 + 音频流一步无损合并
      let args = ['-y', '-i', video];
      if (audioUrls.length) args.push('-i', audio);
      args.push('-c', 'copy');
      if (isMp4) args.push('-movflags', '+faststart');
      args.push(staged);
      await runFfmpeg(args, onMerge, control);
    } else {
      // 片段裁剪：先无损合并视频流与音频流为单个文件，让音视频在同一文件内拥有统一时间戳，
      // 再对该单文件做 input seek 裁剪。若直接对视频流 / 音频流两个独立输入分别 seek，
      // -c copy 流复制下视频按关键帧、音频按精确点定位，二者起始时间戳会错位（前几秒黑屏或无声）、
      // 且音频不 seek 时输出会错误地保留整片时长。合并后单输入 seek 可保证音画同步且时长正确。
      const merged = path.join(tmpDir, 'merged' + ext);
      let mergeArgs = ['-y', '-i', video];
      if (audioUrls.length) mergeArgs.push('-i', audio);
      mergeArgs.push('-c', 'copy');
      if (isMp4) mergeArgs.push('-movflags', '+faststart');
      mergeArgs.push(merged);
      await runFfmpeg(mergeArgs, onMerge, control);
      await control.ready();
      // input seek：视频从最近关键帧开始输出，避免 -c copy 下开头卡首帧；
      // make_zero 将起始时间戳归零，保证音视频起点对齐、开头即有音频。
      let clipArgs = ['-y'];
      if (start > 0) clipArgs.push('-ss', String(start));
      clipArgs.push('-i', merged);
      if (end) clipArgs.push('-t', String(start > 0 ? (end - start) : end));
      clipArgs.push('-c', 'copy', '-avoid_negative_ts', 'make_zero');
      if (isMp4) clipArgs.push('-movflags', '+faststart');
      clipArgs.push(staged);
      await runFfmpeg(clipArgs, onMerge, control);
    }
    await control.ready();
    fs.renameSync(staged, outPath); rememberFile(outPath); complete = true;
    return { ok: true, path: outPath, filename: path.basename(outPath), size: fs.statSync(outPath).size };
  } catch (error) {
    return { ok: false, error: error.message, cancelled: error.code === 'CANCELLED' };
  } finally {
    controls.delete(token);
    // 暂停 / 取消且要求保留分片时，容器目录里还放着两路工作文件与 ranges.json，
    // 一并删掉就等于把已下好的分片扔了：会话内「继续下载」和跨重启续传都会从头重下。
    // 只有真正的成功（或调用方不要分片）才清理。
    const keepTemp = payload.persistParts === true && (control.paused || control.cancelled);
    if (tmpDir && !keepTemp) fs.rmSync(tmpDir, { recursive: true, force: true });
    if (complete) {
      // 续传用的是上一次的容器，成功后那个容器只剩空壳，一并清掉
      [videoResume, audioResume].forEach(dir => {
        if (!dir) return;
        const parent = path.dirname(dir);
        if (parent === tmpDir || !/^\.bili-mux-/.test(path.basename(parent))) return;
        try { fs.rmSync(parent, { recursive: true, force: true }); } catch (e) { }
      });
    }
    if (!complete && outPath) fs.rmSync(outPath, { force: true });
  }
}

/* ---------- 增量更新：只替换 resources/app.asar ---------- */
// GitHub 域名白名单：不复用 security.validateUrl（那里只放行 B 站域名）
const UPDATE_HOSTS = new Set([
  'api.github.com', 'github.com', 'objects.githubusercontent.com',
  'release-assets.githubusercontent.com', 'raw.githubusercontent.com',
  'cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'gcore.jsdelivr.net'
]);
const UPDATE_JSON_LIMIT = 256 * 1024;
let updateJob = null;

/* 国内网络对 GitHub 的资产域名经常直接 RST，单次失败不代表地址不可用：
 * 瞬时错误按 0.4s / 1s / 2s 退避重试，共 4 次；4xx 这类确定性错误不重试。 */
const UPDATE_RETRY_DELAYS = [400, 1000, 2000];
function isTransientError(err) {
  const msg = String((err && (err.code || err.message)) || '');
  return /ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|EAI_AGAIN|ENETUNREACH|socket hang up|更新请求超时/i.test(msg);
}

function updateRequest(url, depth) {
  let attempt = 0;
  const run = () => updateRequestOnce(url, depth).catch(err => {
    if (!isTransientError(err) || attempt >= UPDATE_RETRY_DELAYS.length) throw err;
    const wait = UPDATE_RETRY_DELAYS[attempt++];
    return new Promise(r => setTimeout(r, wait)).then(run);
  });
  return run();
}

function updateRequestOnce(url, depth) {
  depth = depth || 0;
  return new Promise((resolve, reject) => {
    if (depth > 5) return reject(new Error('重定向次数过多'));
    let u;
    try { u = new URL(String(url)); } catch (e) { return reject(new Error('更新地址不合法')); }
    if (u.protocol !== 'https:' || !UPDATE_HOSTS.has(u.hostname)) return reject(new Error('更新地址不在允许的域名内'));
    const req = require('https').get({
      hostname: u.hostname, port: 443, path: u.pathname + u.search,
      headers: {
        'User-Agent': 'BiliDownloader-Updater',
        'Accept': 'application/vnd.github+json, application/octet-stream',
        'Accept-Encoding': 'identity'
      }
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return updateRequest(new URL(res.headers.location, u).href, depth + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        // 5xx 属于服务端瞬时问题，标成可重试
        const code = res.statusCode;
        if (code === 502 || code === 503 || code === 504) {
          const e = new Error('更新请求失败（HTTP ' + code + '）');
          e.code = 'ECONNRESET';
          return reject(e);
        }
        return reject(new Error('更新请求失败（HTTP ' + code + '）'));
      }
      res.responseUrl = u.href;
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('更新请求超时')));
  });
}

function updateJson(url) {
  return updateRequest(url).then(res => new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    res.on('data', c => {
      size += c.length;
      if (size > UPDATE_JSON_LIMIT) { res.destroy(); return reject(new Error('更新元数据过大')); }
      chunks.push(c);
    });
    res.on('error', reject);
    res.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('更新元数据解析失败')); }
    });
  }));
}

/* 只探测资产是否存在（HEAD，跟随跳转）：用于 API 不可用时按命名约定拼出的地址 */
function updateHead(url, depth) {
  depth = depth || 0;
  return new Promise(resolve => {
    if (depth > 5) return resolve(false);
    let u;
    try { u = new URL(String(url)); } catch (e) { return resolve(false); }
    if (u.protocol !== 'https:' || !UPDATE_HOSTS.has(u.hostname)) return resolve(false);
    const req = require('https').request({
      hostname: u.hostname, port: 443, path: u.pathname + u.search, method: 'HEAD',
      headers: { 'User-Agent': 'BiliDownloader-Updater', 'Accept': '*/*' }
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return updateHead(new URL(res.headers.location, u).href, depth + 1).then(resolve);
      }
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(9000, () => { req.destroy(); resolve(false); });
    req.end();
  });
}

/* api.github.com 被限流 / 被墙时的兜底：github.com/.../releases/latest 的跳转地址里带版本号 */
function latestTagViaRedirect() {
  return updateRequest('https://github.com/' + updater.RELEASE_REPO + '/releases/latest').then(res => {
    const finalUrl = res.responseUrl || '';
    res.destroy();
    const tag = updater.tagFromReleaseUrl(finalUrl);
    if (!tag) throw new Error('无法从发布页确认最新版本');
    return tag;
  });
}

/* 补丁元数据拿不到就只给整包，不能拿“可能有”的地址糊弄用户 */
function patchMetaCachePath() {
  return path.join(app.getPath('userData'), 'patch-meta.json');
}

function readPatchMetaCache(tag) {
  try {
    const raw = JSON.parse(fs.readFileSync(patchMetaCachePath(), 'utf8'));
    if (raw && raw.tag === tag && raw.meta) return updater.normalizePatchMeta(raw.meta);
  } catch (e) { }
  return null;
}

function writePatchMetaCache(tag, meta) {
  try {
    fs.writeFileSync(patchMetaCachePath(), JSON.stringify({ tag: tag, meta: meta }), 'utf8');
  } catch (e) { }
}

/* 补丁元数据拿不到就只给整包，不能拿“可能有”的地址糊弄用户。
 * 依次尝试：发布资产 → jsDelivr 镜像 → 上次成功缓存（同一版本才用）。 */
async function attachPatch(result, metaUrls, asarUrl, tag) {
  const list = (Array.isArray(metaUrls) ? metaUrls : [metaUrls]).filter(Boolean);
  const errors = [];
  for (const url of list) {
    try {
      const meta = updater.normalizePatchMeta(await updateJson(url));
      if (meta.version !== tag) throw new Error('补丁版本与发布不一致');
      if (meta.arch && meta.arch !== updater.normalizeArch(process.arch)) {
        throw new Error('补丁架构（' + meta.arch + '）与当前程序（' + updater.normalizeArch(process.arch) + '）不一致');
      }
      result.patch = { version: meta.version, size: meta.size, sha256: meta.sha256, arch: meta.arch, url: asarUrl };
      result.patchError = '';
      writePatchMetaCache(tag, meta);
      return result;
    } catch (e) {
      errors.push(e.message || '未知错误');
    }
  }
  const cached = readPatchMetaCache(tag);
  if (cached && (!cached.arch || cached.arch === updater.normalizeArch(process.arch))) {
    result.patch = { version: cached.version, size: cached.size, sha256: cached.sha256, arch: cached.arch, url: asarUrl };
    result.patchError = '';
    return result;
  }
  result.patch = null;
  const uniq = Array.from(new Set(errors));
  result.patchError = '增量包信息获取失败（' + (uniq[0] || '网络波动') + '）'
    + (uniq.length > 1 ? '，已尝试 ' + uniq.length + ' 个来源' : '')
    + '。可点「检查更新」重试，或直接下载完整安装包';
  return result;
}

/* 0.8MB 的补丁重下成本很低，中途被 RST 就整块重来，别让用户看到「下载失败」 */
function updateDownload(url, dest, total, onProgress) {
  let attempt = 0;
  const run = () => updateDownloadOnce(url, dest, total, onProgress).catch(err => {
    if (!isTransientError(err) || attempt >= 2) throw err;
    attempt += 1;
    return new Promise(r => setTimeout(r, 600 * attempt)).then(run);
  });
  return run();
}

function updateDownloadOnce(url, dest, total, onProgress) {
  return new Promise((resolve, reject) => {
    updateRequest(url).then(res => {
      const expected = Number(res.headers['content-length']) || Number(total) || 0;
      let received = 0;
      const part = dest + updater.PART_SUFFIX;
      const out = fs.createWriteStream(part);
      let failed = false;
      const fail = err => {
        if (failed) return;
        failed = true;
        out.destroy();
        try { fs.unlinkSync(part); } catch (_) {}
        reject(err);
      };
      res.on('data', chunk => {
        received += chunk.length;
        if (expected && received > expected) return fail(new Error('补丁比预期大，已中止'));
        if (onProgress) onProgress(received, expected);
      });
      res.on('error', fail);
      out.on('error', fail);
      out.on('finish', () => {
        if (failed) return;
        if (expected && received !== expected) return fail(new Error('补丁下载不完整'));
        out.close(() => {
          if (failed) return;
          try {
            // 必须真正落到 dest：早期版本只写了 .part 就当成完成（用户实测报 Invalid package）
            const fin = updater.finalizeDownload(part, dest);
            resolve({ received: received, total: expected, size: fin.size });
          } catch (e) { fail(e); }
        });
      });
      res.pipe(out);
    }).catch(reject);
  });
}

function updateWorkDir() {
  const dir = path.join(app.getPath('userData'), 'update');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function registerIpc() {
  ipcHandle('bili:proxy-config', async () => { await proxyStart; return { port: PROXY_PORT, token: proxy.getAccessToken() }; });
  // 合并阶段无法暂停：必须把原因带回去，渲染进程才能给出「正在合并，请稍等」而不是毫无反应
  ipcHandle('bili:download-pause', (_, token) => pauseOutcome(controls.get(token)));
  ipcHandle('bili:download-resume', (_, token) => {
    const control = controls.get(token);
    if (!control) return { ok: false };
    control.resume(); return { ok: true };
  });
  // 渲染进程错误上报：只接收短文本，落到同一份 bili.log，便于用户反馈时对照
  ipcHandle('bili:log', function (_, level, message) {
    var text = String(message == null ? '' : message).slice(0, 2000);
    logMsg(level === 'error' ? 'renderer-error' : 'renderer', text);
    return { ok: true };
  });
  ipcHandle('bili:login', function () {
    if (loginWin) return { ok: false, error: '登录窗口已打开' };
    return openLoginWindow();
  });
  ipcHandle('bili:login-state', function () {
    return loginStateWithProbe(false);
  });
  // 强制重新探测：下载/解析遇到 -101 时前端会立即调一次，让徽章马上变成「登录过期」
  ipcHandle('bili:login-probe', function () {
    return loginStateWithProbe(true);
  });
  ipcHandle('bili:logout', async function () {
    await session.defaultSession.clearStorageData({ storages: ['cookies'] });
    proxy.setUserCookies({});
    // 统一走 CookieStore.clear()：密文、无密钥环时的明文、以及旧版遗留文件都要清掉
    cookieStore.clear();
    clearLoginMeta();
    resetLoginProbe();
    return { ok: true };
  });
  ipcHandle('bili:restart-proxy', function () {
    return restartProxy();
  });
  ipcHandle('bili:get-download-dir', function () {
    return { dir: getDownloadDir() };
  });
  ipcHandle('bili:set-download-dir', async function () {
    var r = await dialog.showOpenDialog(win, {
      title: '选择下载目录',
      defaultPath: getDownloadDir(),
      properties: ['openDirectory', 'createDirectory']
    });
    if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
    downloadDir = r.filePaths[0];
    saveDownloadDir(downloadDir);
    return { ok: true, dir: downloadDir };
  });
  // 直接保存用户输入的绝对路径：先创建目录，再持久化，避免输入后重启又回到系统下载目录
  ipcHandle('bili:set-download-dir-path', function (event, input) {
    var raw = String(input == null ? '' : input).trim().replace(/^"+|"+$/g, '');
    if (!raw) return { ok: false, error: '请输入下载目录路径' };
    if (!path.isAbsolute(raw)) return { ok: false, error: '请输入绝对路径，例如 D:\\B站下载' };
    var target = path.normalize(raw);
    try {
      fs.mkdirSync(target, { recursive: true });
      if (!fs.statSync(target).isDirectory()) return { ok: false, error: '该路径不是目录' };
    } catch (e) {
      return { ok: false, error: '无法创建或访问该目录：' + (e && e.message ? e.message : '未知错误') };
    }
    downloadDir = target;
    saveDownloadDir(downloadDir);
    return { ok: true, dir: downloadDir };
  });
  ipcHandle('bili:reset-download-dir', function () {
    downloadDir = app.getPath('downloads');
    saveDownloadDir(downloadDir);
    return { ok: true, dir: downloadDir };
  });
  // 启动后由渲染进程带上「仍可续传的目录」调用，清掉崩溃 / 强退留下的残渣
  ipcHandle('bili:cleanup-temp', function (event, liveDirs) {
    return cleanupTempDirs(Array.isArray(liveDirs) ? liveDirs : []);
  });
  ipcHandle('bili:open-download-dir', function () {
    var dir = getDownloadDir();
    try {
      shell.openPath(dir);
    } catch (e) { }
    return { ok: true, dir: dir };
  });

  /* ---- 用系统默认浏览器打开外部链接（开源仓库等） ---- */
  ipcHandle('bili:open-external', function (event, url) {
    if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false };
    try {
      shell.openExternal(url);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  /* ---- DASH 高清合并 ---- */
  ipcHandle('bili:mux-available', function () {
    return { ok: !!ffmpegPath() };
  });
  ipcHandle('bili:mux-download', function (event, payload) {
    return muxDownload(payload || {}, event);
  });
  ipcHandle('bili:mux-cancel', function (event, token) {
    if (controls.has(token)) controls.get(token).cancel();
    return { ok: true };
  });

  /* ---- 直链流式下载（durl / 音频走主进程：低内存 + 会话内暂停恢复 + 实时速度） ---- */
  async function streamDownload(payload) {
    const token = payload.token;
    const control = controlFor(token);
    let dest, complete = false;
    try {
      dest = security.reserveOutput(getDownloadDir(), payload.filename);
      await precheckUrls(getDownloadDir(), payload.urls || [payload.url]);   // 直链流式下载同样做磁盘预检
      await downloader.download(payload.urls || [payload.url], dest, {
        threads: payload.threads, control,
        keepPartsOnAbort: payload.persistParts === true,
        resumeDir: security.assertResumeDir(payload.resumeDir, getDownloadDir()) || undefined,
        onProgress: (frac, bytes, speed) => sendProgress('bili:stream-progress', { token, frac, speed, stage: '下载中 ' + (frac * 100).toFixed(0) + '%' }),
        onTemp: td => sendProgress('bili:stream-progress', { token, tempDir: td, speed: 0 })
      });
      rememberFile(dest); complete = true;
      return { ok: true, path: dest, filename: path.basename(dest), size: fs.statSync(dest).size };
    } catch (error) {
      return { ok: false, error: error.message, cancelled: error.code === 'CANCELLED' };
    } finally {
      controls.delete(token);
      if (!complete && dest) fs.rmSync(dest, { force: true });
    }
  }

  ipcHandle('bili:stream-download', function (event, payload) {
    return streamDownload(payload || {});
  });
  ipcMain.on('bili:stream-cancel', function (event, token) {
    if (!trustedSender(event)) return;
    if (controls.has(token)) controls.get(token).cancel();
  });

  /* ---- 全局限速 / 下载统计（优化：限速 · 统计） ---- */
  /* ---- v1.6.6：一键网络重置（被 B 站临时拉黑 / 清晰度降级时使用） ---- */
  ipcHandle('bili:net-reset', function () {
    return new Promise(function (resolve) {
      try {
        const batPath = path.join(app.getPath('userData'), 'net-reset.bat');
        const logPath = netReset.defaultLogPath(process.env) || path.join(os.tmpdir(), 'bili-net-reset.log');
        fs.writeFileSync(batPath, netReset.buildBat(), 'utf8');
        // 上一次的日志必须清掉：否则用户在 UAC 里点了取消，读到的会是旧结果，又变成「假成功」
        try { fs.rmSync(logPath, { force: true }); } catch (e) { }
        // netsh reset 需要管理员权限，以 RunAs 弹出 UAC 授权后执行。
        // 别用 -Command 内联带引号脚本：batPath 含中文（哔哩下载器）或空格时，Node 的 spawn/execFile
        // 在 Windows 上会把内部双引号转义成 \"，PowerShell 解析规则与 C 运行时不一致，UAC 一闪而过、
        // 脚本根本没跑起来。与增量更新提权是同一类问题，统一走 -EncodedCommand。
        const launch = 'Start-Process -FilePath "' + String(batPath).replace(/"/g, '') + '" -Verb RunAs -Wait';
        childProcess.execFile('powershell.exe', ['-NoProfile', '-EncodedCommand', updater.encodePsCommand(launch)], { windowsHide: true }, function (err) {
          let parsed = null;
          try { parsed = netReset.parseLog(fs.readFileSync(logPath, 'utf8')); } catch (e) { parsed = null; }
          if (err && !parsed) {
            // 用户取消 UAC 或执行失败
            resolve({ ok: false, msg: err && err.message ? err.message : '未获得管理员授权', steps: netReset.summarize(null).steps });
            return;
          }
          const summary = netReset.summarize(parsed);
          resolve({ ok: summary.ok, msg: (err && !summary.ok ? '（授权窗口返回：' + err.message + '）' : '') + summary.msg, steps: summary.steps });
        });
      } catch (e) {
        resolve({ ok: false, msg: e && e.message ? e.message : '网络重置失败', steps: netReset.summarize(null).steps });
      }
    });
  });
  ipcHandle('bili:set-rate-limit', function (event, kbps) {
    downloader.setRate(kbps);
    return { ok: true, limit: downloader.rate };
  });
  ipcHandle('bili:get-dl-stats', function () {
    return { bytes: downloader.bytes, rateLimit: downloader.rate };
  });

  /* ---- 视频信息 / 封面导出（功能5 · 功能18） ---- */
  ipcHandle('bili:export-info', async function (event, data) {
    try {
      var dir = getDownloadDir();
      var base = safeName(data.filename || 'video-info');
      var jsonPath = security.reserveOutput(dir, base + '.json');
      fs.writeFileSync(jsonPath, JSON.stringify(data.info || {}, null, 2), 'utf8');
      var coverPath = null;
      var coverError = '';
      if (data.coverUrl) {
        coverPath = security.reserveOutput(dir, base + '.jpg');
        // 封面为小图，用直连下载（GET + UA/Referer + 禁压缩）而非分片下载器：
        // 避免 Range/probe 对图片 CDN 的兼容问题与额外往返开销。
        // 封面失败不能连累已写好的 JSON：旧实现直接抛到外层 catch，
        // 界面显示「导出失败」，可 JSON 其实已在磁盘上，还多留一个 0 字节的 .jpg。
        try {
          await directDownload(data.coverUrl, coverPath);
          if (!fs.existsSync(coverPath) || fs.statSync(coverPath).size < 100) {
            try { fs.unlinkSync(coverPath); } catch (e2) { }
            coverPath = null;
            coverError = '封面内容为空';
          }
        } catch (e) {
          try { fs.unlinkSync(coverPath); } catch (e2) { }
          coverPath = null;
          coverError = (e && e.message) || '封面下载失败';
        }
      }
      return { ok: true, json: jsonPath, cover: coverPath, coverError: coverError };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ---- 弹幕 XML + 字幕 SRT 下载（功能4） ---- */
  ipcHandle('bili:fetch-danmaku', async function (event, payload) {
    try {
      var dir = getDownloadDir();
      var base = safeName(payload.filename || 'danmaku');
      var dmPath = null;
      var dmError = '';
      if (payload.danmaku !== false) {
        dmPath = security.reserveOutput(dir, base + '.xml');
        await directDownload('https://api.bilibili.com/x/v1/dm/list.so?oid=' + encodeURIComponent(payload.cid), dmPath);
        // 接口被风控时会给 HTML/JSON，压缩时是二进制：不校验就会留下一个打不开的 .xml 还报成功
        const raw = fs.readFileSync(dmPath);
        const checked = danmaku.normalizeDanmaku(raw);
        if (checked.ok) {
          if (checked.xml.length !== raw.toString('utf8').length || !raw.equals(Buffer.from(checked.xml, 'utf8'))) {
            fs.writeFileSync(dmPath, checked.xml, 'utf8');
          }
        } else {
          try { fs.unlinkSync(dmPath); } catch (e) { }
          dmPath = null;
          dmError = checked.reason;
        }
      }
      var srtPath = null;
      var subError = '';
      if (payload.subUrl) {
        srtPath = security.reserveOutput(dir, base + '.srt');
        try {
          await directDownload(payload.subUrl, srtPath);
          // 与弹幕同级校验：接口返回 HTML 错误页 / 风控 JSON 时不能原样留成 .srt 还报成功
          const sub = danmaku.normalizeSubtitle(fs.readFileSync(srtPath, 'utf8'));
          if (sub.ok && sub.srt) {
            fs.writeFileSync(srtPath, sub.srt, 'utf8');
          } else {
            try { fs.unlinkSync(srtPath); } catch (e) { }
            srtPath = null;
            if (sub.ok && sub.skip === 'danmaku-id') subError = '接口返回的是弹幕 ID，暂无可用字幕';
            else subError = sub.reason || '字幕内容不可用';
          }
        } catch (e) {
          try { fs.unlinkSync(srtPath); } catch (e2) { }
          srtPath = null;
          subError = (e && e.message) || '字幕下载失败';
        }
      }
      return { ok: true, danmaku: dmPath, srt: srtPath, danmakuError: dmError, subtitleError: subError };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ---- 设置导出 / 导入（功能12 替代：本地文件同步） ---- */
  ipcHandle('bili:export-settings', async function (event, data) {
    try {
      var r = await dialog.showSaveDialog(win, { title: '导出设置', defaultPath: 'bili-settings.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(r.filePath, JSON.stringify(data || {}, null, 2), 'utf8');
      return { ok: true, path: r.filePath };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcHandle('bili:import-settings', async function () {
    try {
      var r = await dialog.showOpenDialog(win, { title: '导入设置', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
      var j = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
      return { ok: true, settings: j };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ---- 增量更新 ---- */
  ipcHandle('bili:update-check', async function () {
    const current = app.getVersion();
    const result = {
      ok: true, current: current, latest: '', newer: false,
      assets: [], releaseUrl: '', patch: null, patchError: '', source: 'api'
    };
    let rel = null;
    let apiError = '';
    try {
      rel = await updateJson('https://api.github.com/repos/' + updater.RELEASE_REPO + '/releases/latest');
    } catch (e) {
      apiError = e.message || '检查更新失败';
      result.source = 'redirect';
    }

    if (rel) {
      const tag = String(rel.tag_name || '').replace(/^v/i, '');
      result.latest = tag;
      result.newer = updater.isNewer(tag, current);
      result.assets = (rel.assets || []).map(a => ({ name: a.name, size: a.size, url: a.browser_download_url }));
      result.releaseUrl = String(rel.html_url || '');
      if (!result.newer) return result;
      const pair = updater.pickPatchAssets(rel.assets || [], process.arch);
      if (!pair || pair.version !== tag) {
        result.patchError = '本次发布没有提供增量包，只能下载完整安装包';
        return result;
      }
      await attachPatch(result,
        [pair.meta.browser_download_url].concat(updater.patchMirrorUrls(tag).meta),
        pair.asar.browser_download_url, tag);
      return result;
    }

    // API 不可用：用发布页跳转判断版本，再按发布命名约定拼补丁地址并逐个探测
    let rawTag = '';
    try {
      rawTag = await latestTagViaRedirect();
    } catch (e) {
      return { ok: false, error: apiError || e.message || '检查更新失败', current: current };
    }
    const tag = String(rawTag || '').replace(/^v/i, '');
    result.latest = tag;
    result.newer = updater.isNewer(tag, current);
    if (!result.newer) return result;
    const urls = updater.patchAssetUrls(tag, process.arch);
    result.releaseUrl = urls.release;
    const candidates = [
      { url: urls.setup, name: decodeURIComponent(urls.setup.split('/').pop()) },
      { url: urls.portable, name: decodeURIComponent(urls.portable.split('/').pop()) }
    ];
    // 串行探测最坏要 2×2×15s，api.github.com 被墙时（国内常态）用户会盯着转圈一分钟。
    // 两个资产互不依赖，并发探测即可，单个请求超时也收紧到 9s。
    const probes = await Promise.all(candidates.map(async item => {
      // HEAD 也可能被 RST，第二次成功即算数
      if (await updateHead(item.url) || await updateHead(item.url)) return item;
      return null;
    }));
    probes.forEach(item => {
      if (item) result.assets.push({ name: item.name, size: 0, url: item.url });
    });
    await attachPatch(result, [urls.meta].concat(updater.patchMirrorUrls(tag).meta), urls.asar, tag);
    if (!result.patch && !result.patchError) {
      result.patchError = '增量包信息不可用，请到发布页下载完整安装包';
    }
    return result;
  });

  ipcHandle('bili:update-download', async function (event, payload) {
    const info = payload && payload.patch ? payload.patch : payload || {};
    try {
      if (updateJob) throw new Error('已有更新正在下载');
      if (!updater.isSafeVersion(info.version)) throw new Error('版本号不合法');
      if (!/^[a-f0-9]{64}$/i.test(String(info.sha256 || ''))) throw new Error('校验值不合法');
      const root = updateWorkDir();
      // 只保留本次要装的版本，避免历史补丁在用户目录里越积越多
      if (fs.existsSync(root)) {
        for (const name of fs.readdirSync(root)) {
          if (name !== info.version && /^\d+\.\d+(\.\d+)?$/.test(name)) {
            fs.rmSync(path.join(root, name), { recursive: true, force: true });
          }
        }
      }
      const dir = path.join(root, info.version);
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, updater.STAGED_NAME);
      updateJob = { version: info.version };
      const started = Date.now();
      let lastSent = 0;
      await updateDownload(info.url, dest, info.size, (received, total) => {
        const now = Date.now();
        if (now - lastSent < 120 && received !== total) return;
        lastSent = now;
        const speed = received / Math.max(0.001, (now - started) / 1000);
        sendProgress('bili:update-progress', { received: received, total: total, speed: speed });
      });
      const actual = await updater.sha256File(dest);
      if (actual.toLowerCase() !== String(info.sha256).toLowerCase()) {
        fs.unlinkSync(dest);
        throw new Error('补丁校验失败（sha256 不匹配），请改用完整安装包');
      }
      return { ok: true, path: dest, version: info.version };
    } catch (e) {
      return { ok: false, error: e.message || '下载失败' };
    } finally {
      updateJob = null;
    }
  });

  ipcHandle('bili:update-apply', async function (event, payload) {
    try {
      const info = payload || {};
      const root = path.resolve(updateWorkDir());
      const staged = path.resolve(String(info.path || ''));
      // 只允许安装自己下到 update 目录里的暂存文件；带 .asar 后缀的路径会被 Electron
      // 的 fs 当成归档打开（"Invalid package"），也要拒掉
      if (!staged.startsWith(root + path.sep) || /\.asar$/i.test(staged)) {
        throw new Error('待安装补丁不合法');
      }
      if (!fs.existsSync(staged)) throw new Error('补丁文件已不存在，请重新下载');
      // 不能用 fs.existsSync(targetAsar)：那会把 app.asar 当归档打开并抛 Invalid package
      const targets = updater.inspectInstallDir(path.dirname(process.execPath));
      if (!targets.installed) {
        throw new Error('当前目录里找不到 resources/app.asar，无法就地更新（请使用完整安装包）');
      }
      if (info.sha256) {
        const actual = await updater.sha256File(staged);
        if (actual.toLowerCase() !== String(info.sha256).toLowerCase()) throw new Error('补丁校验失败，请重新下载');
      }
      const exePath = process.execPath;
      // 就绪握手标记：便携版（可写目录）用它确认更新脚本已真正启动，再退出主进程
      const readyPath = path.join(updateWorkDir(), 'apply-ready.tmp');
      const script = updater.buildApplyScript({
        pid: process.pid,
        stagedAsar: staged,
        targetAsar: targets.targetAsar,
        exePath: exePath,
        sha256: info.sha256 || '',
        readyPath: readyPath
      });
      const scriptPath = path.join(updateWorkDir(), 'apply-update.ps1');
      const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
      const writable = updater.isWritableDir(targets.resources);
      if (writable) {
        // 修复「点了重启并安装，程序关了却没替换、没重启」：
        // detached:true 会让 PowerShell 进程被创建却不执行 -File 脚本（实测稳定复现），
        // 结果脚本从未运行、应用却已退出。改为非 detached + 就绪握手：脚本一启动就写
        // ready 标记，主进程确认脚本已真正运行后才退出；spawn 失败或超时则返回失败，程序不退出。
        fs.writeFileSync(scriptPath, '\ufeff' + script, 'utf8');
        try { fs.unlinkSync(readyPath); } catch (_) {}
        const child = childProcess.spawn('powershell.exe', args, { stdio: 'ignore', windowsHide: true });
        let spawnError = '';
        child.on('error', function (e) { spawnError = (e && e.message) || '无法启动更新脚本'; });
        child.unref();
        const ready = await updater.waitForFile(readyPath, 8000, 100, function () { return !!spawnError; });
        if (!ready) {
          // 超时 = 脚本可能还在被安全软件扫描/慢启动：必须把它结束掉并清掉脚本与标记。
          // 否则这里报「更新失败」、程序没退出，几秒后迟到的脚本却会开始等旧进程退出，
          // 超时后 Fail 再拉起一个窗口；或用户随后手动关软件时被它偷偷替换文件。
          try { child.kill(); } catch (_) {}
          try { fs.unlinkSync(readyPath); } catch (_) {}
          try { fs.unlinkSync(scriptPath); } catch (_) {}
          return { ok: false, error: spawnError || '更新脚本未能启动（可能被安全软件拦截），请重试或改用完整安装包' };
        }
        try { fs.unlinkSync(readyPath); } catch (_) {}
        app.quit();
        return { ok: true, elevated: false };
      }
      // Program Files 下要管理员权限：拉起 UAC，并等用户做完决定再退出。
      // 用户点「否」时 PowerShell 会以非 0 退出，这里把结果回给界面，保持当前版本不变。
      // 脚本内容本身经 -EncodedCommand 编码传递，路径只作为脚本里的字面量，不经过命令行解析，
      // 因此提权模式不需要写 apply-update.ps1 到磁盘。
      try { fs.unlinkSync(readyPath); } catch (_) {}
      const launch = updater.buildElevateCommand(script);
      const code = await new Promise(function (resolve) {
        const child = childProcess.spawn('powershell.exe', ['-NoProfile', '-EncodedCommand', updater.encodePsCommand(launch)], { windowsHide: true, stdio: 'ignore' });
        const timer = setTimeout(function () { try { child.kill(); } catch (e) {} resolve(-1); }, 60000);
        child.on('error', function () { clearTimeout(timer); resolve(-1); });
        child.on('close', function (c) { clearTimeout(timer); resolve(c); });
      });
      if (code !== 0) {
        throw new Error(code === 1223 ? '已取消管理员授权，当前版本没有改动' : '无法启动安装程序，请改用完整安装包');
      }
      // 外层 exit 0 只说明「提权进程已拉起」，用户点了「是」之后还要等提权脚本真的开始执行
      // （它会先写 ready 标记），确认握手成功再退出，否则提权窗口一闪而过时程序已经关了。
      const elevatedReady = await updater.waitForFile(readyPath, 15000, 150);
      if (!elevatedReady) {
        throw new Error('更新脚本未能启动（可能被安全软件拦截），请重试或改用完整安装包');
      }
      try { fs.unlinkSync(readyPath); } catch (_) {}
      setTimeout(function () { app.quit(); }, 300);
      return { ok: true, elevated: true };
    } catch (e) {
      return { ok: false, error: e.message || '安装失败' };
    }
  });

  /* ---- 下载历史 + 文件操作 ---- */
  ipcHandle('bili:get-history', function () {
    return getHistory();
  });
  ipcHandle('bili:add-history', function (event, rec) {
    return addHistory(rec || {});
  });
  ipcHandle('bili:remove-history', function (event, id) {
    try {
      var list = getHistory().filter(function (x) { return String(x.id) !== String(id); });
      writeHistory(list);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcHandle('bili:clear-history', function () {
    try {
      writeHistory([]);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcHandle('bili:delete-file', function (event, p) {
    try {
      fs.unlinkSync(checkedFile(p && p.path));
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcHandle('bili:open-file', async function (event, p) {
    if (!p || !p.path || !fs.existsSync(p.path)) return { ok: false, error: '文件不存在' };
    var err = await shell.openPath(checkedFile(p.path));
    return { ok: !err, error: err || '' };
  });
  ipcHandle('bili:open-folder', function (event, p) {
    if (!p || !p.path || !fs.existsSync(p.path)) return { ok: false, error: '文件不存在' };
    shell.showItemInFolder(checkedFile(p.path));
    return { ok: true };
  });
}

/* ---------- 主窗口 ---------- */
function createWindow() {
  win = new BrowserWindow({
    show: process.env.BILI_HEADLESS !== '1',
    width: 900,
    height: 880,
    minWidth: 640,
    minHeight: 640,
    autoHideMenuBar: true,
    title: '哔哩下载器 · GenshinplayerDom',
    backgroundColor: '#f4f6f9',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('closed', function () {
    win = null;
  });
  return win;
}

/* ---------- 应用生命周期 ---------- */
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(function () {
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(false));
  // 在线播放兜底：拦截 B 站视频 CDN 请求，注入 Referer / UA，
  // 即使 <video> 跟随 302 到直链也不会被防盗链 403
  try {
    session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
      // 域名集合与 security.js 的 MEDIA_DOMAINS 对齐：所有可能的视频 CDN 直链均注入 Referer/UA，
      // 避免在线播放落到 bilivideo.cn / .net / mountaintoys.cn / biliyungic.com 等节点时漏注入而防盗链 403
      if (/bilivideo\.com|bilivideo\.cn|bilivideo\.net|hdslb\.com|acgvideo\.com|mountaintoys\.cn|biliyungic\.com/i.test(details.url)) {
        details.requestHeaders['Referer'] = 'https://www.bilibili.com/';
        details.requestHeaders['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
      }
      callback({ requestHeaders: details.requestHeaders });
    });
  } catch (_) { /* 旧版 Electron 无 webRequest 时忽略 */ }
  try { managed = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'managed-files.json'), 'utf8')); if (!Array.isArray(managed)) managed = []; } catch (_) {}
  // 恢复上次登录态（若存在），必须在代理启动前注入，保证代理的首个请求就带登录身份
  restoreLoginCookies();
  proxyStart = startProxy();
  proxyStart.catch(error => logError('代理启动失败：' + error.message));
  registerIpc();
  setupGlobalDownload();
  // 先创建窗口立即显示 UI（避免代理网络初始化阻塞启动、造成卡顿白屏），
  // 代理异步就绪；页面加载后会自行探测并轮询等待代理连接。
  createWindow();


  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  app.quit();
});

app.on('before-quit', function () {
  controls.forEach(control => control.cancel());
  proxy.stop();
});
