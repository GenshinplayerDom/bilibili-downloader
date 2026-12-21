/* ============================================================
 * 哔哩下载器 · preload.js（渲染进程桥）
 * 通过 contextBridge 向页面暴露最小 API：
 *   window.biliAPI.login()                打开登录窗口（Electron）
 *   window.biliAPI.loginState()           查询登录态
 *   window.biliAPI.logout()               退出登录
 *   window.biliAPI.restartProxy()         重启内置代理（一键修复联动）
 *   window.biliAPI.getDownloadDir()       读取本地下载目录
 *   window.biliAPI.chooseDownloadDir()    弹出目录选择器
 *   window.biliAPI.setDownloadDirPath(dir) 直接保存下载目录路径
 *   window.biliAPI.resetDownloadDir()     恢复系统默认下载目录
 *   window.biliAPI.openDownloadDir()      在资源管理器中打开目录
 *   window.biliAPI.muxAvailable()         DASH 高清合并能力（ffmpeg）
 *   window.biliAPI.muxDownload(cfg)       DASH 高清下载 + 合并（返回 Promise）
 *   window.biliAPI.onMuxProgress(cb)      DASH 合并进度事件
 *   window.biliAPI.getHistory()           读取历史下载记录
 *   window.biliAPI.addHistory(rec)        追加历史下载记录
 *   window.biliAPI.deleteFile(path)       删除文件
 *   window.biliAPI.openFile(path)         打开文件
 *   window.biliAPI.openFolder(path)       打开文件所在位置
 *   window.biliAPI.onDlPath(cb)           收到浏览器下载的最终保存路径
 * 网页版（无 Electron）时 window.biliAPI 不存在，页面自动降级。
 * ============================================================ */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('biliAPI', {
  isElectron: true,
  proxyConfig: function () { return ipcRenderer.invoke('bili:proxy-config'); },
  netReset: function () { return ipcRenderer.invoke('bili:net-reset'); },
  pauseDownload: function (token) { return ipcRenderer.invoke('bili:download-pause', token); },
  resumeDownload: function (token) { return ipcRenderer.invoke('bili:download-resume', token); },
  login: function () {
    return ipcRenderer.invoke('bili:login');
  },
  logError: function (message) {
    return ipcRenderer.invoke('bili:log', 'error', String(message == null ? '' : message));
  },
  loginState: function () {
    return ipcRenderer.invoke('bili:login-state');
  },
  // 绕过 10 分钟探测缓存强制校验（下载遇到 -101 或窗口重新聚焦时用）
  loginProbe: function () {
    return ipcRenderer.invoke('bili:login-probe');
  },
  logout: function () {
    return ipcRenderer.invoke('bili:logout');
  },
  restartProxy: function () {
    return ipcRenderer.invoke('bili:restart-proxy');
  },
  getDownloadDir: function () {
    return ipcRenderer.invoke('bili:get-download-dir').then(function (r) {
      return r && r.dir ? r.dir : null;
    });
  },
  chooseDownloadDir: function () {
    return ipcRenderer.invoke('bili:set-download-dir').then(function (r) {
      return r && r.ok ? r.dir : null;
    });
  },
  setDownloadDirPath: function (dir) {
    return ipcRenderer.invoke('bili:set-download-dir-path', String(dir == null ? '' : dir));
  },
  resetDownloadDir: function () {
    return ipcRenderer.invoke('bili:reset-download-dir');
  },
  openDownloadDir: function () {
    return ipcRenderer.invoke('bili:open-download-dir').then(function (r) {
      return !!(r && r.ok);
    });
  },
  openExternal: function (url) {
    return ipcRenderer.invoke('bili:open-external', url).then(function (r) {
      return !!(r && r.ok);
    });
  },
  /* DASH 高清 */
  muxAvailable: function () {
    return ipcRenderer.invoke('bili:mux-available').then(function (r) {
      return !!(r && r.ok);
    });
  },
  muxDownload: function (cfg) {
    return ipcRenderer.invoke('bili:mux-download', cfg || {});
  },
  muxCancel: function (token) {
    return ipcRenderer.invoke('bili:mux-cancel', token);
  },
  onMuxProgress: function (cb) {
    // 幂等：重复注册前先移除旧监听，避免多次初始化累积监听器（重复回调/内存泄漏）
    ipcRenderer.removeAllListeners('bili:mux-progress');
    ipcRenderer.on('bili:mux-progress', function (e, data) {
      if (cb) cb(data);
    });
  },
  /* 下载历史 + 文件 */
  getHistory: function () {
    return ipcRenderer.invoke('bili:get-history');
  },
  addHistory: function (rec) {
    return ipcRenderer.invoke('bili:add-history', rec || {});
  },
  removeHistory: function (id) {
    return ipcRenderer.invoke('bili:remove-history', id);
  },
  clearHistory: function () {
    return ipcRenderer.invoke('bili:clear-history');
  },
  deleteFile: function (p) {
    return ipcRenderer.invoke('bili:delete-file', { path: p });
  },
  openFile: function (p) {
    return ipcRenderer.invoke('bili:open-file', { path: p });
  },
  openFolder: function (p) {
    return ipcRenderer.invoke('bili:open-folder', { path: p });
  },
  /* 清理崩溃 / 强退留下的临时目录，传入仍可续传的目录白名单 */
  cleanupTemp: function (liveDirs) {
    return ipcRenderer.invoke('bili:cleanup-temp', Array.isArray(liveDirs) ? liveDirs : []);
  },
  onDlPath: function (cb) {
    ipcRenderer.removeAllListeners('bili:dl-path');
    ipcRenderer.on('bili:dl-path', function (e, data) {
      if (cb) cb(data);
    });
  },
  /* 直链流式下载（低内存 + 会话内暂停恢复 + 实时速度） */
  streamDownload: function (payload) {
    return ipcRenderer.invoke('bili:stream-download', payload || {});
  },
  streamCancel: function (token) {
    ipcRenderer.send('bili:stream-cancel', token);
  },
  onStreamProgress: function (cb) {
    ipcRenderer.removeAllListeners('bili:stream-progress');
    ipcRenderer.on('bili:stream-progress', function (e, data) {
      if (cb) cb(data);
    });
  },
  /* 限速 / 统计 */
  setRateLimit: function (kbps) {
    return ipcRenderer.invoke('bili:set-rate-limit', kbps);
  },
  getDlStats: function () {
    return ipcRenderer.invoke('bili:get-dl-stats');
  },
  /* 视频信息 / 封面导出 */
  exportInfo: function (data) {
    return ipcRenderer.invoke('bili:export-info', data || {});
  },
  /* 弹幕 / 字幕 */
  fetchDanmaku: function (payload) {
    return ipcRenderer.invoke('bili:fetch-danmaku', payload || {});
  },
  /* 增量更新（只替换 app.asar，不重下整包） */
  updateCheck: function () { return ipcRenderer.invoke('bili:update-check'); },
  updateDownload: function (payload) { return ipcRenderer.invoke('bili:update-download', payload || {}); },
  updateApply: function (payload) { return ipcRenderer.invoke('bili:update-apply', payload || {}); },
  onUpdateProgress: function (cb) {
    ipcRenderer.removeAllListeners('bili:update-progress');
    ipcRenderer.on('bili:update-progress', function (e, data) { if (cb) cb(data); });
  },
  /* 设置导出 / 导入 */
  exportSettings: function (data) {
    return ipcRenderer.invoke('bili:export-settings', data || {});
  },
  importSettings: function () {
    return ipcRenderer.invoke('bili:import-settings');
  }
});
