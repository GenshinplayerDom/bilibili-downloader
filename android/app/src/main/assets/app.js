/* ============================================================
 * 哔哩下载器 · app.js（v2）
 * 链接解析 → 信息获取 → 下载（视频 MP4 / 音频 M4A·MP3）
 *
 * v2 新增 / 变更：
 *   - 多任务并发：可同时下载多个视频 / 音频，每个任务独立进度
 *   - 音频默认 M4A 原版直取（MP3 转码为可选）
 *   - 音频下载不再显示视频清晰度选项
 *   - 下载地址缓存：首次下载获取直链并缓存（6 小时有效），
 *     后续自动复用；可在设置页清除 / 重新获取
 *   - 设置模块：代理方式（自动/本机/自定义）、一键修复、
 *     登录账号（客户端内嵌登录 / 网页版粘贴 Cookie）、使用教程
 *   - 精简主界面：代理状态收敛为头部状态点，设置移入抽屉
 * ============================================================ */

(function () {
  'use strict';
  var nativeFetch = window.fetch.bind(window);
  var tokenMeta = document.querySelector('meta[name="bili-proxy-token"]');
  var effectivePort = null;   // 实际代理端口（Electron 端口自动探测时可能与默认 8123 不同）
  var proxyAuthCache = null;
  var proxyAuthT = 0;
  // 动态获取代理认证（60s 缓存）；代理启动竞态导致首次获取失败时，后续请求自动重新拉取
  function getProxyAuth() {
    if (proxyAuthCache && Date.now() - proxyAuthT < 60000) return Promise.resolve(proxyAuthCache);
    if (window.biliAPI && window.biliAPI.proxyConfig) {
      return window.biliAPI.proxyConfig().then(function (a) {
        proxyAuthCache = a; proxyAuthT = Date.now();
        if (a && a.port) effectivePort = a.port;
        return a;
      }).catch(function () { return null; });
    }
    // 纯网站端（无客户端桥）：通过「显式配对」获取本机代理 token
    return webPairAuth();
  }
  var webPairError = '';
  function webPairAuth() {
    if (IS_ANDROID) return Promise.resolve(null);   // Android 用进程内 BiliProxy，不走网站配对
    if (tokenMeta) return Promise.resolve({ token: tokenMeta.content, port: Number(location.port) || 8123 });
    var base = customProxyBase() ? customProxyBase().replace(/\/+$/, '') : 'http://127.0.0.1:8123';
    var port = Number((base.match(/:(\d+)$/) || [])[1]) || 8123;
    var cached = null;
    try { cached = JSON.parse(localStorage.getItem('bili_web_auth') || 'null'); } catch (e) { }
    if (cached && cached.base === base && cached.token) return Promise.resolve({ token: cached.token, port: port });
    return nativeFetch(base + '/web-token', { credentials: 'omit' })
      .then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); })
      .then(function (res) {
        if (res.status === 200 && res.j && res.j.token) {
          try { localStorage.setItem('bili_web_auth', JSON.stringify({ base: base, token: res.j.token })); } catch (e) { }
          return { token: res.j.token, port: res.j.port || port };
        }
        // token 失效 / 未授权：清除本地缓存，避免旧 token 持续复用
        if (cached) { try { localStorage.removeItem('bili_web_auth'); } catch (e) { } }
        webPairError = res.j && res.j.error ? res.j.error : '网站端未连接到本地代理';
        return null;
      })
      .catch(function () { webPairError = '本地代理未启动'; return null; });
  }
  getProxyAuth();
  function fetch(url, options) {
    var target = new URL(url, location.href);
    if (!/^127\.0\.0\.[123]$|^localhost$/.test(target.hostname)) return nativeFetch(url, options);
    return getProxyAuth().then(function (auth) {
      var opts = Object.assign({}, options);
      if (auth && Number(target.port) === auth.port) {
        opts.headers = new Headers(opts.headers || {});
        opts.headers.set('X-Bili-Token', auth.token);
      }
      return nativeFetch(url, opts);
    });
  }

  /* ---------- DOM ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var inputEl = $('url-input');
  var clearBtn = $('clear-btn');
  var finder = $('finder');
  var statusEl = $('finder-status');
  // 桌面端内容频道：视频 / 番剧 / 电影
  var contentTabs = $('content-tabs');
  var videoWorkspace = $('video-workspace');
  var hotPage = $('hot-page');
  var hotGrid = $('hot-grid');
  var hotWatch = $('hot-watch');
  var hotVideo = $('hot-video');
  var hotWatchLoading = $('hot-watch-loading');
  var hotWatchTitle = $('hot-watch-title');
  var hotWatchMeta = $('hot-watch-meta');
  var hotWatchClose = $('hot-watch-close');
  var hotTypeSeg = $('hot-type-seg');
  var hotQn = $('hot-qn');
  var hotFmt = $('hot-fmt');
  var hotThread = $('hot-thread');
  var hotDlSize = $('hot-dl-size');
  var hotDownloadBtn = $('hot-download');
  var hotOpenDetail = $('hot-open-detail');
  var watchPage = $('watch-page');
  var watchBack = $('watch-back');
  var watchHome = $('watch-home');
  var watchTopbarTitle = $('watch-title');
  var watchKindLabel = $('watch-kind');
  var watchState = { from: null, scrollY: 0, returnFocus: null };
  var hotWatchState = { item: null, current: null, loading: false, requestId: 0 };
  var hotRefresh = $('hot-refresh');
  var hotRefreshText = $('hot-refresh-text');
  var hotStatus = $('hot-status');
  var hotUpdated = $('hot-updated');
  var hotEmpty = $('hot-empty');
  var hotEmptyTitle = $('hot-empty-title');
  var hotEmptyDesc = $('hot-empty-desc');
  var pgcSearchPage = $('pgc-search-page');
  var pgcSearchInput = $('pgc-search-input');
  var pgcSearchBtn = $('pgc-search-btn');
  var pgcSearchClear = $('pgc-search-clear');
  var pgcSearchKind = $('pgc-search-kind');
  var pgcSearchScope = $('pgc-search-scope');
  var pgcSearchTitle = $('pgc-search-title');
  var pgcSearchSub = $('pgc-search-sub');
  var pgcSearchHint = $('pgc-search-hint');
  var pgcSearchStatus = $('pgc-search-status');
  var pgcQuick = $('pgc-quick');
  var pgcResultsTitle = $('pgc-results-title');
  var pgcResultsSub = $('pgc-results-sub');
  var pgcResultsCount = $('pgc-results-count');
  var pgcResultGrid = $('pgc-result-grid');
  var pgcSearchEmpty = $('pgc-search-empty');
  var pgcEmptyTitle = $('pgc-empty-title');
  var pgcEmptyDesc = $('pgc-empty-desc');
  var pgcSearchPager = $('pgc-search-pager');
  var pgcPagePrev = $('pgc-page-prev');
  var pgcPageNext = $('pgc-page-next');
  var pgcPageInfo = $('pgc-page-info');
  var pgcDiscoverRefresh = $('pgc-discover-refresh');
  var upSearchPage = $('up-search-page');
  var upSearchInput = $('up-search-input');
  var upSearchBtn = $('up-search-btn');
  var upSearchClear = $('up-search-clear');
  var upSearchStatus = $('up-search-status');
  var upQuick = $('up-quick');
  var upResultsTitle = $('up-results-title');
  var upResultsSub = $('up-results-sub');
  var upResultsCount = $('up-results-count');
  var upBack = $('up-back');
  var upDiscoverRefresh = $('up-discover-refresh');
  var upResultGrid = $('up-result-grid');
  var upSearchEmpty = $('up-search-empty');
  var upEmptyTitle = $('up-empty-title');
  var upEmptyDesc = $('up-empty-desc');
  var upSearchPager = $('up-search-pager');
  var upPagePrev = $('up-page-prev');
  var upPageNext = $('up-page-next');
  var upPageInfo = $('up-page-info');
  var contentMode = 'video';
  var pgcSearchState = { kind: 'bangumi', kw: '', page: 1, pageSize: 20, total: 0 };
  var upSearchState = { mode: 'search', kw: '', page: 1, pageSize: 20, total: 0, user: null, users: [], usersTotal: 0, usersPage: 1 };
  var upSearchSeq = 0;
  var upVideoReqAt = 0;
  var UP_VIDEO_PAGE_SIZE = 50;
  var popularState = { items: [], loaded: false, loading: false, updatedAt: 0, error: '' };
  var resultEl = $('result');
  var typeSeg = $('type-seg');
  var qnSelect = $('qn-select');
  var encSelect = $('enc-select');
  var optEnc = $('opt-enc');
  var afSelect = $('af-select');
  var aqSelect = $('aq-select');
  var optVideo = $('opt-video');
  var optAudio = $('opt-audio');
  var optAq = $('opt-aq');
  var dlBtn = $('dl-btn');
  var dlNote = $('dl-note');
  var pagesPanel = $('pages-panel');
  var pagesList = $('pages-list');
  var threadSelect = $('thread-select');
  // 下载任务栏已移除；保留一个不挂载到页面的任务存储容器，供进度状态与队列复用。
  var tasksCard = $('tasks-card') || document.createElement('section');
  var tasksList = $('tasks-list') || document.createElement('div');
  if (!tasksList.parentNode) tasksCard.appendChild(tasksList);
  var queueBtn = $('queue-btn');
  var queuePanel = $('queue-panel');
  var queueList = $('queue-list');
  var queueBack = $('queue-back');
  var queueOrb = $('queue-orb');
  var queueOrbIcon = $('queue-orb-icon');
  var queueOrbBadge = $('queue-orb-badge');
  var queueCancelAll = $('queue-cancel-all');
  var queueClearDone = $('queue-clear-done');
  var queueSub = $('queue-sub');
  var railHomeBtn = $('rail-home-btn');
  // v1.2 新增
  var fmtSelect = $('fmt-select');
  var clipInput = $('clip-input');
  var timerInput = $('timer-input');
  var timerCheck = $('timer-check');
  var extraDanmaku = $('extra-danmaku');
  var extraSub = $('extra-sub');
  var btnAll = $('btn-all');
  var btnExport = $('btn-export');
  var playerModal = $('player-modal');
  var playerVideo = $('player-video');
  var onlinePlayerReq = 0;
  // v1.3：批量下载独立界面
  var batchPanel = $('batch-panel');
  var batchList = $('batch-list');
  var batchStart = $('batch-start');
  var batchDownloadAll = $('batch-download-all');
  var batchBack = $('batch-back');
  var batchSub = $('batch-sub');
  var batchSizeEl = $('batch-size');
  var batchTypeSeg = $('batch-type-seg');
  var batchQn = $('batch-qn');
  var batchEnc = $('batch-enc');
  var batchAf = $('batch-af');
  var batchAq = $('batch-aq');
  var batchThread = $('batch-thread');
  var batchFmt = $('batch-fmt');
  var batchActive = false;
  var batchRunToken = 0;
  var batchStates = null;
  var batchWasCanceled = false;
  var batchData = null;
  var batchStarted = false;
  // 番剧 / 电影独立下载页
  var pgcPage = $('pgc-page');
  var pgcQn = $('pgc-qn');
  var pgcFps = $('pgc-fps');
  var pgcDr = $('pgc-dr');
  var pgcAudio = $('pgc-audio');
  var pgcEnc = $('pgc-enc');
  var pgcFmt = $('pgc-fmt');
  var pgcThread = $('pgc-threads');
  var pgcClip = $('pgc-clip');
  var pgcDanmaku = $('pgc-danmaku');
  var pgcSub = $('pgc-sub');
  var pgcFilterEl = $('pgc-filter');
  var pgcActiveKey = '';
  var pgcFilterMode = 'full';
  var pgcReturnAfterBatch = false;
  var playerClose = $('player-close');
  var playerTitle = $('player-title');
  // v1.4：合集/收藏夹视频表格列表 + 并发调度 + 主菜单
  var listPanel = $('list-panel');
  var listTitle = $('list-title');
  var listSub = $('list-sub');
  var listTbody = $('list-tbody');
  var listTableWrap = document.querySelector('.list-table-wrap');
  var listBack = $('list-back');
  var listCheckAll = $('list-check-all');
  var listUncheckAll = $('list-uncheck-all');
  var listDlSelected = $('list-dl-selected');
  var listPager = $('list-pager');
  var listTypeSeg = $('list-type-seg');
  var listCancelAll = $('list-cancel-all');
  var listQn = $('list-qn');
  var listEnc = $('list-enc');
  var listFmt = $('list-fmt');
  var listAf = $('list-af');
  var listAq = $('list-aq');
  var listThread = $('list-thread');
  var listEmpty = $('list-empty');
  var homeBtn = $('home-btn');
  var tasksCancelAll = $('tasks-cancel-all');
  var batchCancelAll = $('batch-cancel-all');
  var maxConcurrentSelect = $('max-concurrent');
  var concNote = $('conc-note');
  var listState = null;      // { title, kind, items, checked:Set, backTo:null }
  var maxConcurrent = 8;     // 同时下载数上限（设置可调）
  var runningCount = 0;      // 正在执行的任务数
  var taskQueue = [];        // 排队等待的任务 { t, run }
  var favBtn = $('fav-btn');
  var favList = $('fav-list');
  var favNote = $('fav-note');
  var rateLimitInput = $('rate-limit');
  var cacheLock = $('cache-lock');
  var langSelect = $('lang-select');
  var themeSelect = $('theme-select');
  var setExport = $('set-export');
  var setImport = $('set-import');
  var speedtestBtn = $('speedtest-btn');

  // 设置
  var settingsPanel = $('settings-panel');
  var settingsMask = $('settings-mask');
  var settingsBtn = $('settings-btn');
  var settingsClose = $('settings-close');
  var proxyModeSelect = $('proxy-mode');
  var customProxyInput = $('custom-proxy');
  var customProxyBlock = $('custom-proxy-block');
  var proxyPortInput = $('proxy-port');
  var proxyTip = $('proxy-tip');
  var fixBtn = $('fix-btn');
  var fixLogs = $('fix-logs');
  var loginStateEl = $('login-state');
  var loginBadge = $('login-badge');
  var loginBtn = $('login-btn');
  var logoutBtn = $('logout-btn');
  var cookieRow = $('cookie-row');
  var cookieInput = $('cookie-input');
  var cookieSave = $('cookie-save');
  var loginNote = $('login-note');
  var dlCacheCount = $('dl-cache-count');
  var dlCacheClear = $('dl-cache-clear');
  var dlCacheRefresh = $('dl-cache-refresh');
  var dlDirSection = $('download-dir-section');
  var dlDirInput = $('dl-dir-input');
  var dlDirSave = $('dl-dir-save');
  var dlDirPick = $('dl-dir-pick');
  var dlDirOpen = $('dl-dir-open');
  var dlDirReset = $('dl-dir-reset');
  var dlDirNote = $('dl-dir-note');
  var toastEl = $('toast');

  // 下载记录
  var historyBtn = $('history-btn');
  var historyPanel = $('history-panel');
  var historyList = $('history-list');
  var historyBack = $('history-back');
  var historyEmpty = $('history-empty');
  var mainContainer = document.querySelector('main.container');

  // 头部状态
  var proxyDot = $('proxy-dot');
  var proxyState = $('proxy-state');

  /* ---------- 状态 ---------- */
  var current = null;        // 当前解析到的视频信息
  var busy = false;          // 解析中
  var taskSeq = 0;
  var tasks = [];            // 多任务列表
  var dlPathMap = {};        // filename → 实际保存路径（Electron will-download 回传）
  var pendingSaves = {};    // blob URL → 独立的保存任务

  /* ---------- 工具 ---------- */
  // 全局 fetch 超时保护：任何网络请求最多等待 25s，避免请求挂起导致页面卡死（Android 网络不稳时尤其重要）
  (function () {
    var origFetch = window.fetch;
    if (!origFetch) return;
    window.fetch = function (input, init) {
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { } }, 15000) : null;
      var opts = init || {};
      if (ctrl && !opts.signal) opts.signal = ctrl.signal;
      var p;
      try { p = origFetch(input, opts); } catch (e) { if (timer) clearTimeout(timer); throw e; }
      return p.then(function (r) { if (timer) clearTimeout(timer); return r; },
        function (e) { if (timer) clearTimeout(timer); throw e; });
    };
    })();

  /* ---------- 卡片标题被截断时，悬停显示完整标题 ---------- */
  (function () {
    var tip = $('title-tip');
    if (!tip) return;
    var currentCard = null;
    // -webkit-line-clamp 会把 scrollHeight 压成盒子高度，直接比 scrollHeight 永远相等，
    // 截断标题就永远弹不出浮层；改用同宽副本量一遍完整文本高度。
    function isClamped(el) {
      if (!el) return false;
      var rect = el.getBoundingClientRect();
      if (rect.width < 1) return false;
      var probe = el.cloneNode(true);
      probe.style.position = 'absolute';
      probe.style.left = '-9999px';
      probe.style.top = '0';
      probe.style.width = rect.width + 'px';
      probe.style.height = 'auto';
      probe.style.maxHeight = 'none';
      probe.style.overflow = 'visible';
      probe.style.visibility = 'hidden';
      probe.style.pointerEvents = 'none';
      probe.style.webkitLineClamp = 'unset';
      probe.style.lineClamp = 'unset';
      document.body.appendChild(probe);
      var full = probe.getBoundingClientRect().height;
      document.body.removeChild(probe);
      return full - el.clientHeight > 1;
    }
    // 浮层贴着被截断的那行标题：优先放标题上方（落在本卡封面下沿），
    // 上方空间不够才翻到标题下方，最后按窗口边界收敛水平位置
    function place(card, el) {
      var r = (el && el.getBoundingClientRect) ? el.getBoundingClientRect() : card.getBoundingClientRect();
      var w = tip.offsetWidth, h = tip.offsetHeight, gap = 8, pad = 8;
      var left = r.left + (r.width - w) / 2;
      left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
      var top = r.top - h - gap;
      if (top < pad) {
        var below = r.bottom + gap;
        top = (below + h <= window.innerHeight - pad) ? below : Math.max(pad, window.innerHeight - h - pad);
      }
      tip.style.left = Math.round(left) + 'px';
      tip.style.top = Math.round(top) + 'px';
    }
    function hide() {
      if (!tip.hidden) tip.hidden = true;
      currentCard = null;
    }
    function show(card, el) {
      var text = (el.textContent || '').trim();
      if (!text) return hide();
      tip.textContent = text;
      tip.hidden = false;
      place(card, el);
    }
    document.addEventListener('mouseover', function (ev) {
      var card = (ev.target && ev.target.closest) ? ev.target.closest('.hot-card, .pgc-result-card') : null;
      if (!card) return hide();
      if (card === currentCard) return;
      var el = card.querySelector('.hot-title, .pgc-result-name');
      if (!el || !isClamped(el)) return hide();
      currentCard = card;
      show(card, el);
    });
    document.addEventListener('mouseout', function (ev) {
      if (!currentCard) return;
      if (ev.relatedTarget && currentCard.contains(ev.relatedTarget)) return;
      hide();
    });
    document.addEventListener('mousedown', hide, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
  })();

  var IS_ANDROID = !!(window.biliAPI && typeof window.biliAPI.isAndroid === 'function' && window.biliAPI.isAndroid());
  var androidCbSeq = 0;
  if (IS_ANDROID) {
    // Android 无 ffmpeg：隐藏封装 / 片段 / 定时 / 附带选项
    ['opt-format', 'opt-clip', 'opt-timer', 'opt-extra', 'opt-actions'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
    ['queue-pause-all', 'queue-continue-all'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
    // Android 专用优化：隐藏桌面专属设置（网络重置 / 下载限速 / 代理方式与端口 / 自定义代理），保留代理状态与一键修复
    ['net-reset-btn', 'net-reset-logs', 'rate-limit', 'proxy-mode', 'proxy-port', 'custom-proxy-block', 'custom-proxy'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      if (el.id === 'rate-limit') {
        var row2 = el.closest('.set-row');
        if (row2) row2.hidden = true;
        return;
      }
      el.hidden = true;
    });
    // 代理区块：仅隐藏模式/端口/自定义相关行，保留「代理状态 / 一键修复 / 测速」
    var proxySection = document.getElementById('proxy-section');
    if (proxySection) {
      var head = proxySection.querySelector('h3');
      if (head && head.textContent.indexOf('代理') >= 0) {
        var rows = proxySection.querySelectorAll('.set-block, .set-row, .fix-logs');
        for (var ri = 0; ri < rows.length; ri++) {
          var t = rows[ri].textContent || '';
          if (t.indexOf('模式') >= 0 || t.indexOf('端口') >= 0 || t.indexOf('自定义地址') >= 0) rows[ri].hidden = true;
        }
      }
    }
    // 网络重置区块整段隐藏
    var secs = document.querySelectorAll('.settings-panel .set-section');
    for (var si = 0; si < secs.length; si++) {
      var h = secs[si].querySelector('h3');
      if (h && (h.textContent.indexOf('网络重置') >= 0)) secs[si].hidden = true;
    }
    // 使用教程里的网络重置条目删除
    var tut = document.querySelector('.tutorial');
    if (tut) {
      var lis = tut.querySelectorAll('li');
      for (var li = 0; li < lis.length; li++) {
        if (lis[li].textContent.indexOf('网络被限速') >= 0) lis[li].hidden = true;
      }
    }
  } else if (!tokenMeta && !window.biliAPI) {
    // 网站端（纯静态托管，无原生桥）：显示「自定义代理地址」输入框，支持填写电脑局域网地址（如 http://192.168.1.5:8123）
    // 注意：桌面端走 loadFile，没有 server.js 注入的 token，但本身有 biliAPI；不能再按网站端处理，否则会把
    // 「代理方式 / 端口」藏起来、只留一个填了也不生效的自定义地址框
    if (customProxyBlock) customProxyBlock.hidden = false;
    // 隐藏桌面专属的「代理方式」下拉与端口输入（网站端以自定义地址为准）
    var wm = document.getElementById('proxy-mode');
    var wp = document.getElementById('proxy-port');
    if (wm) { var wr = wm.closest('.set-block'); if (wr) wr.hidden = true; }
    if (wp) { var wpr = wp.closest('.set-block'); if (wpr) wpr.hidden = true; }
    // 纯浏览器无原生桥：隐藏仅客户端生效的「下载限速」（网页端无法对 fetch 分片做系统级限速）
    var wRl = document.getElementById('rate-limit');
    if (wRl) { var wRr = wRl.closest('.set-row'); if (wRr) wRr.hidden = true; }
    // 网页版前端分片下载只支持取消、不支持暂停 / 续传：隐藏各处「暂停全部 / 继续全部」按钮
    ['tasks-pause-all', 'tasks-continue-all', 'queue-pause-all', 'queue-continue-all'].forEach(function (id) {
      var e = document.getElementById(id);
      if (e) e.hidden = true;
    });
    // 隐藏「默认下载地址」（浏览器下载目录由浏览器管理，网页内无法更改 / 打开）与「网络重置」（需原生网络栈权限）整段
    var wSecs = document.querySelectorAll('.settings-panel .set-section');
    for (var wi = 0; wi < wSecs.length; wi++) {
      var wH = wSecs[wi].querySelector('h3');
      if (wH && (wH.textContent.indexOf('网络重置') >= 0 || wH.textContent.indexOf('默认下载地址') >= 0 || wH.textContent.indexOf('本地下载目录') >= 0)) wSecs[wi].hidden = true;
    }
    // 使用教程中与「网络重置 / 默认下载地址」相关的条目在网页端不适用，隐藏
    var wTut = document.querySelector('.tutorial');
    if (wTut) {
      var wLis = wTut.querySelectorAll('li');
      for (var wli = 0; wli < wLis.length; wli++) {
        var wtx = wLis[wli].textContent || '';
        if (wtx.indexOf('网络被限速') >= 0 || wtx.indexOf('网络重置') >= 0 || wtx.indexOf('默认下载地址') >= 0 || wtx.indexOf('本地下载目录') >= 0) wLis[wli].hidden = true;
      }
    }
    // 首次使用说明弹窗中「可在设置→本地下载目录更改」一条在网页端不适用，隐藏
    var wGuides = document.querySelectorAll('.guide-item');
    for (var wg = 0; wg < wGuides.length; wg++) {
      if ((wGuides[wg].textContent || '').indexOf('默认下载地址') >= 0 || (wGuides[wg].textContent || '').indexOf('本地下载目录') >= 0) wGuides[wg].hidden = true;
    }
  }

  function fmtCount(n) {
    n = Number(n) || 0;
    if (n >= 1e8) return (n / 1e8).toFixed(1) + ' 亿';
    if (n >= 1e4) return (n / 1e4).toFixed(1) + ' 万';
    return String(n);
  }
  function fmtDur(sec) {
    // 搜索接口时长可能是 "mm:ss" / "h:mm:ss" 字符串，直接透传
    if (typeof sec === 'string' && /^\d{1,3}(:\d{1,2}){1,2}$/.test(sec.trim())) return sec.trim();
    sec = Number(sec) || 0;
    var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = Math.floor(sec % 60);
    function p(v) { return v < 10 ? '0' + v : String(v); }
    return h > 0 ? h + ':' + p(m) + ':' + p(s) : p(m) + ':' + p(s);
  }
  function safeName(s) {
    var name = String(s || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim() || 'bilibili';
    // MediaStore/旧版文件系统对文件名字节长度有限制；中文标题很容易超过 255 字节
    return name.length > 80 ? name.slice(0, 80).trim() : name;
  }
  function setStatus(cls, text) {
    // 番剧 / 电影频道使用独立的搜索状态区，避免提示写到被隐藏的视频输入框
    if (contentMode !== 'video' && pgcSearchStatus) {
      pgcSearchStatus.className = 'pgc-search-status' + (cls ? ' ' + cls : '');
      pgcSearchStatus.textContent = text || '';
      return;
    }
    statusEl.className = cls || '';
    statusEl.textContent = text || '';
  }
  function setFinderState(state) {
    finder.classList.remove('scanning', 'done', 'error');
    if (state) finder.classList.add(state);
  }
  function setNote(cls, text) {
    dlNote.className = cls || '';
    dlNote.textContent = text || '';
    // PGC 页面替换了旧详情卡：提示也要同步到独立页面，避免「试看 / 未开播」只写在隐藏节点里
    if (pgcPage && !pgcPage.hidden) {
      var pn = document.getElementById('pgc-note');
      if (pn) { pn.className = 'pgc-note' + (cls ? ' ' + cls : ''); pn.textContent = text || ''; }
    }
  }

  /* ---------- 全局错误兜底：页面里任何未捕获异常都要留下痕迹 ---------- */
  var clientErrorAt = 0;
  function reportClientError(kind, detail) {
    var text = kind + '：' + String(detail == null ? '' : detail).slice(0, 1200);
    try { console.error(text); } catch (e) { }
    try { if (window.biliAPI && window.biliAPI.logError) window.biliAPI.logError(text); } catch (e) { }
    if (Date.now() - clientErrorAt < 30000) return;   // 连续报错时不刷屏
    clientErrorAt = Date.now();
    try {
      if (typeof setNote === 'function') setNote('err', '页面出现异常，已记录到 bili.log（' + kind + '）');
      if (typeof showToast === 'function') showToast('已记录错误，可在设置里反馈日志', 'warn');
    } catch (e) { }
  }
  window.addEventListener('error', function (e) {
    reportClientError('脚本错误', (e && e.message || '') + ' @' + (e && e.filename || '') + ':' + (e && e.lineno || ''));
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    reportClientError('未处理的 Promise 拒绝', r && (r.stack || r.message) ? (r.stack || r.message) : r);
  });

  /* ---------- 顶部轻提示（不遮挡操作，自动消失） ---------- */
  var toastTimer = null;
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.className = 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.className = '';
    }, 3200);
  }

  /* ---------- 代理方式 ----------
   * auto   自动：优先本机代理（多地址并发），不可达时尝试自定义地址，再直连兜底
   * local  仅本机代理
   * custom 仅使用自定义代理地址
   */
  var PROXY_HOSTS = ['127.0.0.1', '127.0.0.2', '127.0.0.3'];
  var proxyAlive = null;
  var useProxy = true;

  function proxyMode() {
    // 纯网站端（无客户端桥）：以「自定义代理地址」输入框为准；为空则视为本机代理
    if (!window.biliAPI && !tokenMeta) return customProxyBase() ? 'custom' : 'local';
    return proxyModeSelect ? proxyModeSelect.value : 'auto';
  }
  function customProxyBase() {
    var v = (customProxyInput && customProxyInput.value || '').trim();
    return v || '';
  }
  function proxyBase(host) {
    if (IS_ANDROID) return 'https://appassets.androidplatform.net/proxy';
    var p = parseInt(proxyPortInput && proxyPortInput.value, 10);
    // Electron：优先使用代理实际监听端口（端口自动探测时可能与 8123 不同）
    var port = effectivePort || (tokenMeta ? (Number(location.port) || 8123) : (p > 0 && p < 65536) ? p : 8123);
    if (proxyMode() === 'custom') {
      var c = customProxyBase();
      if (c) return c.replace(/\/+$/, '');
    }
    return 'http://' + (host || '127.0.0.1') + ':' + port;
  }
  function proxyUrl(kind, url) {
    return proxyBase() + '/' + kind + '?url=' + encodeURIComponent(url);
  }

  function updateProxyUi(alive) {
    if (proxyDot && proxyState) {
      if (!useProxy) {
        proxyDot.className = 'proxy-dot off';
        proxyState.textContent = T('proxyDirect');
      } else if (alive) {
        proxyDot.className = 'proxy-dot ok';
        proxyState.textContent = T('proxyOn');
      } else {
        proxyDot.className = 'proxy-dot bad';
        proxyState.textContent = T('proxyOff');
      }
    }
    if (proxyTip) {
      var tip = '';
      var tipHtml = null;
      if (!useProxy) {
        proxyTip.className = 'proxy-tip off';
        tip = T('proxyTipOff');
      } else if (alive) {
        proxyTip.className = 'proxy-tip ok';
        tip = T('proxyTipOk');
      } else {
        proxyTip.className = 'proxy-tip bad';
        if (!window.biliAPI && !tokenMeta) {
          var rawBase = customProxyBase();
          var pairBase = /^https?:\/\//i.test(rawBase) ? rawBase.replace(/\/+$/, '') : 'http://127.0.0.1:8123';
          // 带上自身 origin，便于代理把授权绑定到具体来源（防止同后缀站点复用授权）
          var pairLink = pairBase + '/pair' + (/^https?:\/\//i.test(location.origin) ? '?origin=' + encodeURIComponent(location.origin) : '');
          // pairBase 来自用户设置（可被导入的设置文件篡改），拼进 href 前必须转义，避免 DOM XSS
          tipHtml = '网站端需搭配本机代理并完成一次性授权：① 在电脑上运行 start-server.bat（Windows）或 node server.js（Mac / Linux）；② 在该电脑浏览器 <a href="' + escAttr(pairLink) + '" target="_blank" rel="noopener" style="color:#ff3b7a;font-weight:700;text-decoration:underline;">打开授权页并点击「授权」</a>；③ 回本页刷新。手机使用：电脑改用 start-server.bat --lan（或 node server.js --lan），并在设置-代理-自定义地址填 http://&lt;电脑局域网IP&gt;:8123';
        } else {
          tip = T('proxyDown', webPairError || T('proxyRunHint'));
        }
      }
      if (tipHtml) proxyTip.innerHTML = tipHtml; else proxyTip.textContent = tip;
      proxyTip.hidden = false;
    }
  }

  function checkProxy() {
    if (!useProxy) {
      proxyAlive = false;
      updateProxyUi(false);
      return Promise.resolve(false);
    }
    return fetch(proxyBase() + '/status', { credentials: 'omit' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        proxyAlive = !!(j && j.ok);
        updateProxyUi(proxyAlive);
        return proxyAlive;
      })
      .catch(function () {
        proxyAlive = false;
        updateProxyUi(false);
        return false;
      });
  }

  /* ---------- API ---------- */
  /** 封面 URL 统一为 https（处理 http: 与协议相对 // 两种格式，避免 file:// 解析失败） */
  function fixCover(u) {
    return (u || '').replace(/^\/\//, 'https://').replace(/^http:/i, 'https:');
  }
  /* B 站错误码友好化：充电专属 / 地区限制等直接给用户能看懂的提示 */
  function biliErrorText(json) {
    var code = json && json.code;
    var msg = (json && json.message) || ('接口返回错误 code=' + code);
    if (code === 87007 || /充电|upower/i.test(msg)) {
      return '该视频为「充电专属」内容：需要先为该 UP 主充电，并确保当前登录账号具备观看权限后再下载';
    }
    if (code === -101) {
      // Cookie 失效：立即让徽章与设置页变成「登录过期」，别只丢一句原始错误码
      markLoginExpired();
      return '登录已过期（Cookie 失效），请到「设置 → 登录哔哩哔哩」重新扫码后再试';
    }
    if (code === -10403) return '该内容在当前地区不可用（地区限制），请更换网络环境后重试';
    if (code === -352 || code === -799) return 'B 站短时间请求过多，已触发风控；请等待 1~2 分钟后再翻页';
    if (code === -404 || code === 62002) return '该内容不存在或已被下架/删除';
    return msg;
  }

  function apiGetRaw(url, opts) {
    var prefer = opts && opts.preferProxy;
    var doDirect = function () {
      return fetch(url, { credentials: 'omit' }).then(function (res) {
        if (res.status === 412) throw new Error('B 站风控拒绝了直连请求（HTTP 412）。请使用代理重试');
        if (!res.ok) throw new Error('接口请求失败（HTTP ' + res.status + '）');
        return res.json();
      });
    };
    var doProxy = function () {
      var target = proxyUrl('api', url);
      // 播放地址接口对 Referer 敏感：Android 原生代理会读取 ref 并用真实视频页发起请求，降低 412 概率。
      if (opts && opts.referer) target += '&ref=' + encodeURIComponent(opts.referer);
      return fetch(target, { credentials: 'omit' }).then(function (res) {
        if (res.status === 412) throw new Error('B 站风控拦截了请求（HTTP 412）。代理已自动换新设备身份重试仍被拦截，请稍等 1~2 分钟再试，或换一个视频');
        if (!res.ok) {
          return res.json().then(function (j) {
            throw new Error('代理转发失败：' + (j && j.error ? j.error : ('HTTP ' + res.status)));
          });
        }
        return res.json();
      });
    };

    var p;
    if (prefer || (useProxy && proxyMode() !== 'custom')) {
      // preferProxy（高清地址等关键请求）：始终优先走代理（代理转发带登录 Cookie 可解锁更高清晰度），失败再直连兜底
      p = (prefer || proxyAlive === true ? Promise.resolve(proxyAlive === true) : checkProxy()).then(function (alive) {
        if (alive) return doProxy();
        if (prefer) return doProxy().catch(function () { return doDirect(); });
        // auto：本机代理不可达 → 尝试自定义地址 → 最后直连兜底
        var c = customProxyBase();
        if (proxyMode() === 'auto' && c) {
          return fetch(c + '/api?url=' + encodeURIComponent(url), { credentials: 'omit' }).then(function (res) {
            if (!res.ok) throw new Error('自定义代理转发失败（HTTP ' + res.status + '）');
            return res.json();
          });
        }
        throw new Error('本地代理未连接：请点击设置中的「一键修复」，或（网页版）运行 start-server.bat');
      });
    } else if (proxyMode() === 'custom') {
      var base = proxyBase();
      p = fetch(base + '/api?url=' + encodeURIComponent(url), { credentials: 'omit' }).then(function (res) {
        if (!res.ok) throw new Error('自定义代理转发失败（HTTP ' + res.status + '）');
        return res.json();
      }).catch(function (e) {
        var err = new Error('自定义代理不可达：' + (e && e.message ? e.message : '网络错误') + '，请检查设置中的代理地址');
        throw err;
      });
    } else {
      p = doDirect().catch(function (err) {
        throw new Error('直接请求失败（' + err.message + '）。B 站接口默认不允许浏览器跨域直连，请使用本机代理');
      });
    }

    return p;
  }

  function apiGet(url, opts) {
    return apiGetRaw(url, opts).then(function (json) {
      if (json.code !== 0) throw new Error(biliErrorText(json));
      return json.data;
    });
  }

  /* PGC（番剧 / 影视）接口的返回体在 result 字段里，与普通接口的 data 不同 */
  function apiPgc(url, opts) {
    var requestOpts = { preferProxy: true };
    if (opts && opts.referer) requestOpts.referer = opts.referer;
    return apiGetRaw(url, requestOpts).then(function (json) {
      if (json.code !== 0) throw new Error(biliErrorText(json));
      if (!json.result) throw new Error('番剧接口未返回数据');
      return json.result;
    });
  }

  /* PGC 的 publish.pub_time 是 "2025-07-04 10:00:00"（北京时间），转成秒级时间戳 */
  function pgcPubdate(result) {
    var t = result && result.publish && result.publish.pub_time;
    if (!t) return 0;
    var ms = Date.parse(String(t).replace(' ', 'T') + '+08:00');
    return isFinite(ms) ? Math.floor(ms / 1000) : 0;
  }

  function mapPgcEpisode(ep, i) {
    return {
      id: ep.ep_id,
      ep_id: ep.ep_id,
      aid: ep.aid,
      bvid: ep.bvid,
      cid: ep.cid,
      title: ep.title || ('第 ' + (i + 1) + ' 话'),
      long_title: ep.long_title || '',
      pic: fixCover(ep.cover),
      // PGC 的 duration 是毫秒，界面统一按秒展示
      duration: Math.round((Number(ep.duration) || 0) / 1000),
      badge: ep.badge || '',
      badge_type: ep.badge_type || 0
    };
  }

  /* PGC 会把「预告 / PV / 花絮」当成剧集塞进 episodes：未登录的季度常见
     10 条预告 + 正片混排，编号还和正片重复（第 6 话既是 34 秒预告也是 18:42 正片）。
     这里把它们剔出剧集列表，避免误点；只有预告的季度仍全部保留。 */
  function isTrailerEpisode(ep) {
    // 只认「预告 / PV」：这类条目是 30~40 秒的预览，会和正片抢同一编号。
    // 番外 / OVA / OAD / 花絮本身是可观看内容，不能一起剔掉，否则会藏起真剧集。
    return /预告|PV|先导/i.test(String((ep && ep.badge) || ''));
  }

  /* 把 pgc/view/web/season 的返回映射成界面既有的 bangumi 结构 */
  function mapPgcSeason(result, keepEpId) {
    var eps = (result && result.episodes) || [];
    // 未开播 / 只有预告的季度，episodes 为空，内容都在 section 里；
    // 直接报「未获取到剧集列表」会让用户以为解析坏了
    var onlySection = false;
    if (!eps.length && result && Array.isArray(result.section)) {
      eps = result.section.reduce(function (all, sec) {
        return all.concat(sec && sec.episodes ? sec.episodes : []);
      }, []);
      onlySection = eps.length > 0;
    }
    var stat = result.stat || {};
    return {
      season_id: result.season_id,
      season_title: result.season_title,
      mediaType: result.type,   // 1 = 番剧，2 = 电影
      isMovie: result.type === 2,
      title: result.title || result.season_title || '番剧',
      pic: fixCover(result.cover),
      up: (result.up_info && (result.up_info.uname || result.up_info.name)) || '',
      stat: { view: stat.views, danmaku: stat.danmakus, like: stat.likes, reply: stat.reply },
      pubdate: pgcPubdate(result),
      onlySection: onlySection,
      episodes: trimTrailers(eps.map(mapPgcEpisode), keepEpId),
      // 预告 / PV / 花絮单独成组：正片列表保持干净，独立页面可切换查看
      extras: (result.section || []).reduce(function (all, sec) {
        var list = (sec && sec.episodes) || [];
        list.forEach(function (ep, i) {
          var item = mapPgcEpisode(ep, i);
          item.isExtra = true;
          item.sectionTitle = (sec && sec.title) || '预告 / 花絮';
          all.push(item);
        });
        return all;
      }, []),
      rating: result.rating || null,
      desc: result.desc || result.evaluate || '',
      areas: result.areas || [],
      styles: result.styles || [],
      publish: result.publish || null,
      payment: result.payment || null,
      rights: result.rights || null,
      statusText: (result.status || ''),
      total: result.total || 0
    };
  }

  function trimTrailers(episodes, keepEpId) {
    var full = episodes.filter(function (ep) { return !isTrailerEpisode(ep); });
    if (!full.length) return episodes;                 // 整季只有预告：全保留
    // 目标本身就是某条预告（用户直接粘了预告链接）：保留全部，否则索引会错位
    var target = episodes.filter(function (ep) { return String(ep.ep_id) === String(keepEpId || ''); })[0];
    if (target && isTrailerEpisode(target)) return episodes;
    return full;
  }

  function pgcSeason(query) {
    return apiPgc('https://api.bilibili.com/pgc/view/web/season?' + query).then(function (r) { return mapPgcSeason(r); });
  }

  function viewByVideo(q) {
    var p = q.bvid ? 'bvid=' + encodeURIComponent(q.bvid) : 'aid=' + encodeURIComponent(q.aid);
    var url = 'https://api.bilibili.com/x/web-interface/view?' + p;
    return apiGet(url, { preferProxy: true }).then(function (data) {
      return data;
    }, function (err) {
      if (/412|风控|拦截/i.test(err && err.message || '')) {
        var retryUrl = q.bvid
          ? 'https://api.bilibili.com/x/web-interface/view?aid=' + encodeURIComponent(q.aid || '')
          : 'https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(q.bvid || '');
        return new Promise(function (resolve) { setTimeout(resolve, 1800); }).then(function () {
          return apiGet(retryUrl).then(function (data) {
            return data;
          }, function (err2) {
            if (!/412|风控|拦截/i.test(err2 && err2.message || '')) throw err2;
            return apiGet('https://api.bilibili.com/x/player/pagelist?' + p).then(function (pl) {
              var first = pl && pl[0];
              if (!first || !first.cid) throw err;
              return {
                bvid: q.bvid || '',
                aid: q.aid || 0,
                cid: first.cid,
                title: first.part || '视频（' + (q.bvid || q.aid) + '）',
                pic: '',
                owner: null,
                duration: first.duration || 0,
                stat: null,
                pubdate: 0,
                pages: pl.map(function (pg) {
                  return { cid: pg.cid, page: pg.page, part: pg.part || ('P' + pg.page), duration: pg.duration };
                }),
                degraded: true
              };
            });
          });
        });
      }
      throw err;
    });
  }
  function viewByEp(epId) {
    return apiPgc('https://api.bilibili.com/pgc/view/web/season?ep_id=' + encodeURIComponent(epId)).then(function (result) {
      var season = mapPgcSeason(result, epId);
      var idx = -1;
      season.episodes.forEach(function (ep, i) { if (String(ep.ep_id) === String(epId)) idx = i; });
      if (idx >= 0) { season.initialIndex = idx; return season; }
      // 不是正片（PV / 花絮等放在 section 里）：只精确解析这一条，绝不回落到第 1 集
      var sections = result.section || [];
      var hit = null;
      sections.forEach(function (sec) {
        (sec.episodes || []).forEach(function (ep) {
          if (!hit && String(ep.ep_id) === String(epId)) hit = { ep: ep, secTitle: sec.title || '' };
        });
      });
      if (!hit) throw new Error('未找到该剧集（可能已下架或不在当前季度）');
      var only = mapPgcEpisode(hit.ep, 0);
      only.long_title = (hit.secTitle ? hit.secTitle + ' · ' : '') + (only.long_title || only.title);
      season.episodes = [only];
      season.initialIndex = 0;
      return season;
    });
  }
  function viewBySeason(ssId) {
    return pgcSeason('season_id=' + encodeURIComponent(ssId));
  }
  /* 媒体页（md…）本身不含剧集，先用 media 接口拿 season_id，再取季度数据 */
  function viewByMedia(mediaId) {
    return apiPgc('https://api.bilibili.com/pgc/view/web/media?media_id=' + encodeURIComponent(mediaId)).then(function (media) {
      if (!media || !media.season_id) throw new Error('未找到该作品所属的季度信息');
      return viewBySeason(String(media.season_id));
    });
  }

  /* ---------- 链接解析 ---------- */
  /** 从链接里取分 P 序号（?p=3 / &p=3），只认 1 起的正整数；取不到返回 0 */
  function pageParamOf(text) {
    var m = String(text || '').match(/[?&]p=(\d+)/i);
    var n = m ? Number(m[1]) : 0;
    return n > 0 && n < 10000 ? n : 0;
  }
  function parseLink(text) {
    text = String(text || '').trim()
      .replace(/[“”"'‘’《》<>【】]/g, '');
    if (!text) return null;
    var m;
    m = text.match(/(?:^|[^A-Za-z0-9])ss(\d+)/i);
    if (m) return { kind: 'season', ssId: m[1] };
    m = text.match(/(?:^|[^A-Za-z0-9])ep(\d+)/i);
    if (m) return { kind: 'bangumi', epId: m[1] };
    // 影视 / 番剧媒体页：/bangumi/media/md22630575（只有 media_id，需先换成 season_id）
    m = text.match(/bangumi\/media\/md(\d+)/i);
    if (m) return { kind: 'media', mediaId: m[1] };
    m = text.match(/favlist\?fid=(\d+)/i);
    if (m) return { kind: 'favlist', fid: m[1] };
    m = text.match(/collectiondetail\?sid=(\d+)/i);
    if (m) {
      var midMatch = text.match(/space\.bilibili\.com\/(\d+)/i);
      return { kind: 'collection', sid: m[1], mid: midMatch ? midMatch[1] : '' };
    }
    m = text.match(/medialist\/(?:play|detail)\/ml(\d+)/i);
    if (m) return { kind: 'collection', sid: m[1], mid: '', medialist: true };
    // 分 P 链接（?p=3）要带上集数：旧实现把 p 丢掉，粘 P3 的链接永远解析成 P1
    m = text.match(/BV[0-9A-Za-z]{10}/);
    if (m) return { kind: 'video', bvid: m[0], pageIndex: pageParamOf(text) };
    m = text.match(/(?:^|[^A-Za-z0-9])(?:av|AV)(\d+)/);
    if (m) return { kind: 'video', aid: m[1], pageIndex: pageParamOf(text) };
    if (/b23\.tv/i.test(text)) {
      var urlMatch = text.match(/https?:\/\/[^\s]+/);
      return { kind: 'short', url: urlMatch ? urlMatch[0] : 'https://' + text.trim() };
    }
    return null;
  }

  function expandShort(url) {
    function viaProxy() {
      return fetch(proxyUrl('expand', url), { credentials: 'omit' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j || !j.ok) throw new Error('短链展开失败');
          var finalUrl = j.finalUrl || '';
          if (/bilibili\.com/i.test(finalUrl) && /(BV[0-9A-Za-z]{10}|av\d+|ep\d+|ss\d+)/i.test(finalUrl)) {
            return finalUrl;
          }
          throw new Error('短链未指向哔哩哔哩视频页');
        });
    }
    if (!useProxy) {
      var e0 = new Error('短链展开需要本机代理：请在设置中开启代理后重试；或直接在 B 站打开短链后复制地址栏完整链接粘贴');
      e0.code = 'SHORT_EXPAND_BLOCKED';
      return Promise.reject(e0);
    }
    if (proxyAlive === true) return viaProxy();
    return checkProxy().then(function (alive) {
      if (alive) return viaProxy();
      var e = new Error('短链展开失败：需要本机代理。请在设置中点击「一键修复」，或（网页版）运行 start-server.bat 后重试；或直接在 B 站打开短链复制完整链接粘贴');
      e.code = 'SHORT_EXPAND_BLOCKED';
      throw e;
    });
  }

  /* ---------- 主流程 ---------- */
  function startParse(text) {
    if (busy) return;
    // 新链接解析：作废上一次在线播放请求，避免旧视频取流晚到后重新弹窗播放
    onlinePlayerReq++;
    if (playerVideo) playerVideo.pause();
    stopAudioStream();
    if (playerModal) playerModal.hidden = true;
    // 新链接解析：清空上一个视频残留的片段选择与定时
    if (clipInput) clipInput.value = '';
    if (timerInput) timerInput.value = '';
    if (timerCheck) timerCheck.checked = false;
    var parsed = parseLink(text);
    if (!parsed) {
      setFinderState('error');
      setStatus('fail', '无法识别的链接，请输入 B 站视频 BV 号 / av 号 / 完整链接或番剧剧集');
      return;
    }
    if (contentMode !== 'video' && ['video', 'favlist', 'collection'].indexOf(parsed.kind) >= 0) {
      setStatus('fail', '当前是' + pgcSearchKindLabel(contentMode) + '频道，普通视频链接请切换到「视频」后再解析。');
      return;
    }
    busy = true;
    setNote('', '');   // 新一次解析先清掉上一次的提示，避免试看/权限提示残留到别的视频
    setFinderState('scanning');
    setStatus('loading', '正在解析链接…');

    var chain;
    if (parsed.kind === 'short') {
      chain = expandShort(parsed.url).then(parseLink);
    } else {
      chain = Promise.resolve(parsed);
    }

    chain.then(function (p) {
      if (!p) throw new Error('短链展开后未识别到视频');
      if (contentMode !== 'video' && ['season', 'bangumi', 'media'].indexOf(p.kind) < 0) {
        throw new Error('当前是' + pgcSearchKindLabel(contentMode) + '频道，只支持番剧 / 电影链接；普通视频请切换到「视频」。');
      }
      if (p.kind === 'season' || p.kind === 'bangumi' || p.kind === 'media') {
        setStatus('loading', p.kind === 'bangumi' ? '正在获取剧集信息…' : '正在获取番剧 / 影视信息…');
        var seasonLoad = p.kind === 'season' ? viewBySeason(p.ssId)
          : p.kind === 'bangumi' ? viewByEp(p.epId)
          : viewByMedia(p.mediaId);
        return seasonLoad.then(function (data) { return { p: p, data: data }; });
      }
      if (p.kind === 'favlist') {
        setStatus('loading', '正在读取收藏夹视频…');
        return loadFavlistData(p.fid).then(function (data) { return { p: p, data: data }; });
      }
      if (p.kind === 'collection') {
        setStatus('loading', '正在读取合集视频…');
        return loadCollectionData(p).then(function (data) { return { p: p, data: data }; });
      }
      setStatus('loading', '正在获取视频信息…');
      return viewByVideo(p).then(function (data) { return { p: p, data: data }; });
    }).then(function (res) {
      var data = res.data;
      if (!data) throw new Error('未获取到视频数据');
      if (contentMode !== 'video' && (res.p.kind === 'season' || res.p.kind === 'bangumi' || res.p.kind === 'media')) {
        var wantMovie = contentMode === 'movie';
        if (!!data.isMovie !== wantMovie) {
          throw new Error('当前是' + (wantMovie ? '电影' : '番剧') + '频道，但该链接是' + (data.isMovie ? '电影' : '番剧') + '；请切换到对应频道后再打开。');
        }
      }
      if (res.p.kind === 'season' || res.p.kind === 'bangumi' || res.p.kind === 'media') {
        renderSeason(data, res.p.kind === 'bangumi' ? (data.initialIndex || 0) : 0);
      } else if (res.p.kind === 'favlist') {
        renderFavlist(data);
      } else if (res.p.kind === 'collection') {
        renderCollection(data);
      } else {
        // 单个视频链接只展示该视频本身，不扩展视频内其他合集/自动播放链接
        var vPages = (data.pages && data.pages.length) ? data.pages : [{ cid: data.cid, page: 1, part: data.title, duration: data.duration }];
        // 链接带 ?p=N 时直接落到那一 P：cid / 时长都必须换成分 P 自己的，
        // 否则标题显示 P3、实际下的却是 P1 的流
        var wantIdx = Math.max(0, (Number(res.p.pageIndex) || 1) - 1);
        var pageIdx = Math.min(wantIdx, vPages.length - 1);
        var chosenPage = vPages[pageIdx] || vPages[0];
        current = {
          kind: 'video',
          bvid: data.bvid,
          aid: data.aid,
          cid: (chosenPage && chosenPage.cid) || data.cid,
          title: data.title,
          pic: fixCover(data.pic),
          up: data.owner ? data.owner.name : '',
          duration: (chosenPage && chosenPage.duration) || data.duration || 0,
          stat: data.stat || {},
          pubdate: data.pubdate || 0,
          pages: vPages,
          pageIndex: pageIdx,
          degraded: !!data.degraded,
          upower: !!(data.is_upower_exclusive || (data.argue_info && data.argue_info.text))
        };
        renderCurrent();
        if (wantIdx > 0 && pageIdx !== wantIdx) setNote('warn', '链接里的 P' + (wantIdx + 1) + ' 不存在，已选择 P' + (pageIdx + 1));
        if (current.upower) setNote('warn', '该视频为充电专属内容，需先为 UP 主充电且登录账号具备观看权限才能下载');
        // 异步探测服务端可用清晰度（不阻塞信息展示；失败时保持全档可选）
        probeAcceptQuality().then(fillQnOptions);
      }
      setFinderState('done');
      setStatus('ok', '已识别，请选择下方下载选项');
      resultEl.hidden = false;
    }).catch(function (err) {
      console.warn('[哔哩下载器] 解析失败：', err);
      setFinderState('error');
      setStatus('fail', err && err.message ? err.message : '解析失败，请检查链接后重试');
    }).then(function () {
      busy = false;
    });
  }

  function renderSeason(data, initialIndex) {
    var episodes = (data && data.episodes) || [];
    if (!episodes.length) throw new Error('该番剧暂无剧集（可能尚未开播），可在 B 站页面确认后再试');
    current = {
      kind: 'bangumi',
      seasonId: data.season_id,
      seasonTitle: data.title || data.season_title || '',
      title: data.title || data.season_title || '',
      pic: fixCover((episodes[0] && episodes[0].pic) || data.pic),
      up: data.up || (data.up_info ? (data.up_info.uname || data.up_info.name) : ''),
      mediaType: data.mediaType,
      isMovie: !!data.isMovie,
      onlySection: !!data.onlySection,
      extras: data.extras || [],
      rating: data.rating || null,
      desc: data.desc || '',
      areas: data.areas || [],
      styles: data.styles || [],
      publish: data.publish || null,
      payment: data.payment || null,
      rights: data.rights || null,
      statusText: data.statusText || '',
      totalCount: data.total || 0,
      duration: (episodes[0] && episodes[0].duration) || 0,
      stat: data.stat || {},
      pubdate: 0,
      episodes: episodes,
      pageIndex: 0
    };
    current.title = current.title + (data.onlySection ? '（暂无正片）' : data.isMovie && episodes.length === 1 ? '（电影）' : '（' + episodes.length + ' 集）');
    if (data.onlySection) {
      setNote('warn', '该季度暂无正片（可能尚未开播），下面列出的是预告 / 花絮，可单独下载');
      pgcFilterMode = 'extras';
    }
    renderCard();
    // 单集作品没有「批量」可言；只有预告/花絮时也不算剧集，不给批量
    if (btnAll) btnAll.hidden = data.onlySection || episodes.length < 2;
    pagesPanel.hidden = false;
    pagesList.innerHTML = '';
    episodes.forEach(function (ep, i) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'page-chip' + (i === 0 ? ' active' : '');
      var t = String(ep.title || '').trim();
      var label;
      if (/第\s*.+?[话集]/.test(t)) label = t;                    // 第1话 / 第 2 集
      else if (t && /正片|预告|PV|花絮|访谈|彩蛋|番外|特典|OAD|OVA/i.test(t)) label = t;  // PGC 常见命名
      else label = t ? ('第 ' + t + ' 话') : ('第 ' + (i + 1) + ' 话');
      // 预告/PV 与正片同编号时加前缀，避免「第 6 话 00:34」被当成正片
      if (isTrailerEpisode(ep)) label = (ep.badge || '预告') + ' · ' + label;
      if (ep.long_title) label += ' · ' + ep.long_title;
      chip.innerHTML = '<span class="page-part">' + escHtml(label) + '</span>' +
        '<span class="page-dur">' + fmtDur(ep.duration || 0) + '</span>';
      chip.addEventListener('click', function () { selectEpisode(i); });
      pagesList.appendChild(chip);
    });
    selectEpisode(Math.max(0, Math.min(Number(initialIndex) || 0, episodes.length - 1)), true);
    pgcFilterMode = data.onlySection ? 'extras' : 'full';
    pgcActiveKey = data.onlySection ? 'extra:0' : ('full:' + Math.max(0, Math.min(Number(initialIndex) || 0, episodes.length - 1)));
    showPgcPage();
    // 清晰度探测是异步的：先展示全档，探测回来后按实际可用来更新（不重置用户已选）
    probeAcceptQuality().then(function () { fillPgcQuality(); });
  }

  /* ---------- 番剧 / 电影独立下载页 ---------- */
  function showPgcPage() {
    if (!current || current.kind !== 'bangumi' || !pgcPage) return;
    pgcApplyPlatformLimits();
    renderPgcPage();
    pgcPage.hidden = false;
    if (mainContainer) mainContainer.hidden = true;
    if (resultEl) resultEl.hidden = true;
    if (historyPanel) historyPanel.hidden = true;
    if (queuePanel) queuePanel.hidden = true;
    if (batchPanel) batchPanel.hidden = true;
    if (listPanel) listPanel.hidden = true;
    document.body.classList.add('overlay-active', 'pgc-open');
  }
  function androidMuxSupported() { return IS_ANDROID && muxReady; }
  function androidDownloadHint() {
    return androidMuxSupported()
      ? 'Android 原生 DASH 双轨合并，可下载账号可用的 H.264 高清；HDR / HEVC、片段与附带内容请在桌面端使用'
      : '当前设备不支持原生合并，已回退系统直链（最高 720P）；更高画质与片段裁剪请使用桌面端';
  }
  function pgcApplyPlatformLimits() {
    if (!IS_ANDROID) return;
    // Android MediaMuxer 仅开放 H.264 + AAC 的 MP4 合并；HDR、封装、裁剪等仍由桌面端承接。
    ['pgc-opt-dr', 'pgc-opt-enc', 'pgc-opt-fmt', 'pgc-opt-threads', 'pgc-opt-clip', 'pgc-opt-extras'].forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = true;
    });
    ['pgc-opt-fps', 'pgc-opt-audio'].forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = !androidMuxSupported();
    });
  }
  function hidePgcPage(keepResult) {
    if (pgcPage) pgcPage.hidden = true;
    document.body.classList.remove('overlay-active', 'pgc-open');
    if (mainContainer) mainContainer.hidden = false;
    if (keepResult === false && resultEl) resultEl.hidden = true;
  }
  function renderPgcPage() {
    if (!current || current.kind !== 'bangumi') return;
    var isMovie = !!current.isMovie;
    var kindEl = $('pgc-kind');
    if (kindEl) {
      kindEl.textContent = isMovie ? '电影下载' : '番剧下载';
      kindEl.classList.toggle('movie', isMovie);
    }
    var rawTitle = String(current.title || (isMovie ? '电影' : '番剧')).replace(/（(?:电影|\d+\s*集|暂无正片)）\s*$/, '');
    var topTitle = $('pgc-topbar-title');
    if (topTitle) topTitle.textContent = rawTitle;
    var titleEl = $('pgc-title');
    if (titleEl) titleEl.textContent = rawTitle;
    var cover = $('pgc-cover');
    if (cover) {
      cover.src = fixCover(current.pic || '');
      cover.alt = (current.title || '') + ' 封面';
      cover.onerror = function () { cover.style.visibility = 'hidden'; };
    }
    var desc = $('pgc-desc');
    if (desc) {
      desc.textContent = current.desc || (isMovie ? '暂无简介' : '暂无简介');
      desc.title = current.desc || '';
    }
    renderPgcMeta();
    renderPgcEpisodes();
    renderPgcSelected();
    fillPgcQuality();
    var allBtn = $('pgc-download-all');
    if (allBtn) {
      var fullCount = (current.episodes || []).length;
      allBtn.hidden = isMovie || fullCount < 2;
      allBtn.textContent = isMovie ? '下载全部正片' : ('下载全部正片（' + fullCount + ' 集）');
    }
    var filterWrap = pgcFilterEl;
    if (filterWrap) {
      var hasExtras = (current.extras || []).length > 0;
      filterWrap.querySelectorAll('.pgc-filter-btn').forEach(function (b) {
        var f = b.getAttribute('data-filter');
        b.hidden = (f === 'extras' || f === 'all') ? !hasExtras : false;
      });
    }
    if (IS_ANDROID) setPgcNote(androidMuxSupported() ? 'ok' : 'warn', androidDownloadHint());
    else if (current.onlySection) setPgcNote('warn', '该季度暂无正片（可能尚未开播），下面列出的是预告 / 花絮，可单独下载');
    else setPgcNote('ok', pgcSummaryText());
  }
  function renderPgcMeta() {
    var meta = $('pgc-meta');
    if (!meta) return;
    var chips = [];
    var r = current.rating || {};
    if (r.score) chips.push('<span class="pgc-chip score">★ <strong>' + escHtml(String(r.score)) + '</strong>' + (r.count ? ' · ' + Number(r.count).toLocaleString() + ' 人评分' : '') + '</span>');
    chips.push('<span class="pgc-chip">' + (current.isMovie ? '电影' : '番剧') + '</span>');
    if (current.up) chips.push('<span class="pgc-chip">' + escHtml(current.up) + '</span>');
    var areas = (current.areas || []).map(function (a) { return a && a.name; }).filter(Boolean);
    if (areas.length) chips.push('<span class="pgc-chip">' + escHtml(areas.join(' / ')) + '</span>');
    var styles = (current.styles || []).filter(Boolean);
    if (styles.length) chips.push('<span class="pgc-chip">' + escHtml(styles.slice(0, 4).join(' · ')) + '</span>');
    var p = current.publish || {};
    var pubText = String(p.pub_time || p.pub_time_show || '');
    if (/^\d{4}/.test(pubText)) chips.push('<span class="pgc-chip">' + escHtml(pubText.slice(0, 10)) + '</span>');
    var finished = p.is_finish === 1;
    if (p.is_started || p.is_finish) {
      chips.push('<span class="pgc-chip">' + (current.isMovie ? (finished ? '已上映' : '即将上映') : (finished ? '已完结' : '连载中')) + '</span>');
    }
    var eps = (current.episodes || []).length;
    var extras = (current.extras || []).length;
    if (!current.isMovie && eps) chips.push('<span class="pgc-chip">正片 <strong>' + eps + '</strong> 集</span>');
    if (extras) chips.push('<span class="pgc-chip">预告花絮 <strong>' + extras + '</strong> 条</span>');
    if (current.duration) chips.push('<span class="pgc-chip">本集 ' + escHtml(fmtDur(current.duration)) + '</span>');
    meta.innerHTML = chips.join('');
  }
  /* 批量下载文件名：番剧「番剧名 第n集 本集名」，视频「本视频标题」 */
  function stripEpisodePrefix(title) {
    return String(title || '').trim()
      .replace(/^第\s*(?:[0-9０-９]+|[一二三四五六七八九十百千]+)\s*[话集]\s*(?:[·:：\-—]\s*)?/, '')
      .trim();
  }
  function stripSeasonDecor(title) {
    return String(title || '').trim()
      .replace(/\s*[（(]\s*(?:共|全)?\s*[0-9０-９]+\s*集\s*[）)]\s*$/, '')
      .replace(/\s*[（(]\s*(?:电影|暂无正片)\s*[）)]\s*$/, '')
      .replace(/\s+/g, ' ').trim();
  }
  function pgcBatchEpisodeNumber(ep, idx) {
    var title = String((ep && ep.title) || '');
    var m = title.match(/第\s*([0-9０-９]+)\s*[话集]/);
    var n = m ? m[1] : String(Number(idx) + 1);
    n = String(n).replace(/[０-９]/g, function (d) { return String.fromCharCode(d.charCodeAt(0) - 0xFEE0); });
    return '第' + n + '集';
  }
  function stripEpisodeDecor(title) {
    return String(title || '').trim()
      .replace(/^[\[【]\s*/, '').replace(/\s*[\]】]$/, '')
      .replace(/^[（(]\s*/, '').replace(/\s*[）)]$/, '')
      .trim();
  }
  function pgcBatchEpisodeSubtitle(ep, idx) {
    var long = stripEpisodeDecor(stripEpisodePrefix(cleanSearchTitle((ep && ep.long_title) || '')));
    if (long) return long;
    return stripEpisodeDecor(stripEpisodePrefix(cleanSearchTitle((ep && ep.title) || '')));
  }
  function pgcBatchFileBase(seasonTitle, ep, idx) {
    var season = stripSeasonDecor(cleanSearchTitle(seasonTitle || ''));
    var num = pgcBatchEpisodeNumber(ep, idx);
    var sub = pgcBatchEpisodeSubtitle(ep, idx);
    return [season, num, sub].filter(Boolean).join(' ');
  }
  function videoBatchFileBase(ep, fallbackTitle) {
    var title = cleanSearchTitle((ep && (ep.part || ep.title)) || '');
    return title || cleanSearchTitle(fallbackTitle || '') || '视频';
  }
  function batchRowLabel(ep, idx, isSeason, fallbackTitle) {
    if (isSeason) {
      var num = pgcBatchEpisodeNumber(ep, idx);
      var sub = pgcBatchEpisodeSubtitle(ep, idx);
      return [num, sub].filter(Boolean).join(' ');
    }
    return cleanSearchTitle((ep && (ep.part || ep.title)) || '') || cleanSearchTitle(fallbackTitle || '') || '视频';
  }
  function pgcEpisodeName(ep, i) {
    var t = String((ep && ep.title) || '').trim();
    if (/第\s*.+?[话集]/.test(t)) return t;
    if (t) return t;
    return current.isMovie ? '正片' : ('第 ' + (i + 1) + ' 话');
  }
  function renderPgcEpisodes() {
    var listEl = $('pgc-ep-list');
    var emptyEl = $('pgc-ep-empty');
    if (!listEl) return;
    if (pgcFilterEl) {
      pgcFilterEl.querySelectorAll('.pgc-filter-btn').forEach(function (b) {
        var on = b.getAttribute('data-filter') === pgcFilterMode;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    var full = (current.episodes || []).map(function (ep, i) { return { ep: ep, key: 'full:' + i, type: 'full', index: i }; });
    var extras = (current.extras || []).map(function (ep, i) { return { ep: ep, key: 'extra:' + i, type: 'extra', index: i }; });
    var rows = pgcFilterMode === 'extras' ? extras : pgcFilterMode === 'all' ? full.concat(extras) : full;
    listEl.innerHTML = '';
    if (emptyEl) emptyEl.hidden = rows.length > 0;
    rows.forEach(function (row) {
      var ep = row.ep;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pgc-ep' + (row.key === pgcActiveKey ? ' active' : '');
      btn.setAttribute('aria-pressed', row.key === pgcActiveKey ? 'true' : 'false');
      var name = row.type === 'extra' ? (ep.sectionTitle + ' · ' + pgcEpisodeName(ep, row.index)) : pgcEpisodeName(ep, row.index);
      var badge = '';
      if (row.type === 'extra') badge = '<span class="pgc-ep-badge">预告花絮</span>';
      else if (ep.badge) badge = '<span class="pgc-ep-badge vip">' + escHtml(ep.badge) + '</span>';
      btn.innerHTML = '<span class="pgc-ep-top"><span class="pgc-ep-label">' + escHtml(name) + '</span>' + badge +
        '<span class="pgc-ep-dur">' + escHtml(fmtDur(ep.duration || 0)) + '</span></span>' +
        (ep.long_title ? '<span class="pgc-ep-sub">' + escHtml(ep.long_title) + '</span>' : '<span class="pgc-ep-sub">' + escHtml(row.type === 'extra' ? '单独下载' : (ep.badge || '正片')) + '</span>');
      btn.addEventListener('click', function () { selectPgcItem(row.type, row.index); });
      listEl.appendChild(btn);
    });
    var summary = $('pgc-ep-summary');
    if (summary) {
      var fullN = full.length;
      var extraN = extras.length;
      summary.textContent = pgcFilterMode === 'extras' ? (extraN + ' 条预告 / 花絮') : pgcFilterMode === 'all' ? ('共 ' + (fullN + extraN) + ' 条内容') : (current.isMovie ? '电影正片' : ('共 ' + fullN + ' 集正片'));
    }
  }
  function selectPgcItem(type, index) {
    if (!current) return;
    if (type === 'full') {
      if (!current.episodes || !current.episodes[index]) return;
      pgcActiveKey = 'full:' + index;
      current.isExtra = false;
      if (pgcClip) pgcClip.value = '';   // 切集后旧片段区间必须失效
      selectEpisode(index, true);
    } else {
      var ep = (current.extras || [])[index];
      if (!ep) return;
      pgcActiveKey = 'extra:' + index;
      current.isExtra = true;
      current.pageIndex = -1;
      current.bvid = ep.bvid;
      current.aid = ep.aid;
      current.cid = ep.cid;
      current.epId = ep.ep_id || ep.id;
      current.duration = ep.duration || 0;
      if (pgcClip) pgcClip.value = '';
      probeAcceptQuality().then(fillPgcQuality);
    }
    renderPgcEpisodes();
    renderPgcSelected();
    setPgcNote('ok', pgcSummaryText());
  }
  function pgcSelectedItem() {
    if (!current) return null;
    if (current.isExtra) {
      var ei = Number(pgcActiveKey.split(':')[1]);
      return (current.extras || [])[ei] || null;
    }
    var fi = Number(pgcActiveKey.split(':')[1]);
    return (current.episodes || [])[fi] || null;
  }
  function renderPgcSelected() {
    var el = $('pgc-selected');
    if (!el) return;
    var ep = pgcSelectedItem();
    if (!ep) { el.textContent = '尚未选择要下载的内容'; return; }
    var name = current.isExtra ? (ep.sectionTitle + ' · ' + pgcEpisodeName(ep, 0)) : pgcEpisodeName(ep, Number(pgcActiveKey.split(':')[1]));
    el.innerHTML = '已选：<strong>' + escHtml(name) + '</strong> · ' + escHtml(fmtDur(ep.duration || current.duration || 0));
  }
  function pgcSummaryText() {
    var eps = (current.episodes || []).length;
    var extras = (current.extras || []).length;
    if (current.isMovie) return '电影正片 1 部' + (extras ? ' · 另有 ' + extras + ' 条预告 / 花絮，可切换后单独下载' : '');
    return '番剧共 ' + eps + ' 集正片' + (extras ? ' · 另有 ' + extras + ' 条预告 / 花絮' : '');
  }
  function setPgcNote(kind, text) {
    var el = $('pgc-note');
    if (!el) return;
    el.className = 'pgc-note' + (kind ? ' ' + kind : '');
    el.textContent = text || '';
    updatePgcSize();
  }
  function updatePgcSize() {
    var el = $('pgc-size');
    if (!el) return;
    if (!current || current.kind !== 'bangumi') { el.hidden = true; el.textContent = ''; return; }
    var segBtn = typeSeg && typeSeg.querySelector('.seg-btn.active');
    var type = segBtn ? segBtn.dataset.type : 'video';
    var qn = Number(pgcQn && pgcQn.value) || 80;
    var ak = (pgcAudio && pgcAudio.value === 'std') ? 132 : 192;
    var size = estimateSizeText(pgcSelectedDuration(), qn, type, ak);
    if (!size) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = '预估' + (type === 'audio' ? '音频' : '视频') + '大小：' + size;
  }
  function fillPgcQuality() {
    if (!pgcQn) return;
    var prev = pgcQn.value;
    var aq = (current && Array.isArray(current.acceptQuality) && current.acceptQuality.length) ? current.acceptQuality : null;
    pgcQn.innerHTML = '';
    PGC_QNS.forEach(function (q) {
      var o = document.createElement('option');
      o.value = String(q[0]);
      var miss = aq && aq.indexOf(q[0]) < 0;
      var androidCapped = IS_ANDROID && !androidMuxSupported() && q[0] > 64;
      o.textContent = q[1] + (androidCapped ? '（当前设备直链最高 720P）' : (miss ? '（片源 / 账号不支持）' : ''));
      o.disabled = !!miss || androidCapped;
      pgcQn.appendChild(o);
    });
    var pick = prev && pgcQn.querySelector('option[value="' + prev + '"]:not([disabled])');
    if (pick) pgcQn.value = prev;
    else pickPgcPreference(true);
  }
  function pgcEnabledQn() {
    if (!pgcQn) return [];
    return Array.prototype.slice.call(pgcQn.options).filter(function (o) { return !o.disabled; });
  }
  function pickPgcPreference(initial) {
    if (!pgcQn) return;
    var opts = pgcEnabledQn();
    if (!opts.length) return;
    var has = function (qn) { return opts.some(function (o) { return Number(o.value) === qn; }); };
    if (IS_ANDROID && !androidMuxSupported()) {
      pgcQn.value = has(64) ? '64' : String(opts[0].value);
      setPgcNote('warn', androidDownloadHint());
      return;
    }
    var fps = pgcFps ? pgcFps.value : 'auto';
    var dr = pgcDr ? pgcDr.value : 'auto';
    var wantHdr = dr === 'hdr';
    var notes = [];
    if (wantHdr && !has(125)) {
      notes.push('当前片源或账号没有 HDR 档，已回退到最高可用 SDR 清晰度');
      wantHdr = false;
    } else if (wantHdr) {
      pgcQn.value = '125';
      notes.push('HDR 为 4K HEVC 10bit，整片体积明显大于普通 4K');
    }
    if (fps === '60') {
      if (has(116) || has(74)) {
        var sixty = has(116) ? 116 : 74;
        if (wantHdr && has(125)) {
          pgcQn.value = '125';
          notes.push('HDR 片源为 24 帧，已优先 HDR；60 帧档需关闭 HDR 后选择');
        } else {
          pgcQn.value = String(sixty);
        }
      } else {
        notes.push('该片源没有 60 帧档，已按片源帧率选择');
        fps = 'auto';
      }
    }
    if (dr === 'sdr' && Number(pgcQn.value) === 125) {
      pgcQn.value = has(120) ? '120' : has(112) ? '112' : String(opts[0].value);
    }
    if (initial || (fps !== '60' && !wantHdr)) {
      if (!pgcQn.value || pgcQn.value === '') {
        pgcQn.value = has(112) ? '112' : has(120) ? '120' : String(opts[0].value);
      } else if (initial) {
        pgcQn.value = has(112) ? '112' : has(120) ? '120' : String(opts[0].value);
      }
    }
    if (notes.length) setPgcNote('warn', notes.join('；'));
    else setPgcNote('ok', pgcQualityHint());
  }
  function pgcSelectedDuration() {
    if (!current) return 0;
    var idx = Number((pgcActiveKey || 'full:0').split(':')[1]);
    // 预告 / 花絮索引与正片 episodes 的索引不是同一套，优先按当前分组取时长
    if (current.isExtra) {
      var ex = current.extras && current.extras[idx];
      if (ex && ex.duration) return Number(ex.duration);
      return Number(current.duration) || 0;
    }
    var ep = current.episodes && current.episodes[idx];
    if (ep && ep.duration) return Number(ep.duration);
    return Number(current.duration) || 0;
  }
  function pgcQualityHint() {
    var qn = Number(pgcQn && pgcQn.value);
    if (IS_ANDROID) return androidDownloadHint();
    var label = (PGC_QNS.filter(function (q) { return q[0] === qn; })[0] || [])[1] || ('qn ' + qn);
    if (qn === 125) return '已选 ' + label + '：HEVC 10bit / BT.2020，文件体积明显大于 4K SDR';
    if (qn === 120) return '已选 ' + label + '：整部电影体积可能很大，建议先试片段';
    if (qn === 116 || qn === 74) return '已选 ' + label + '：60 帧优先';
    return '已选 ' + label + ' · 音轨 ' + (pgcAudio && pgcAudio.value === 'std' ? 'AAC 标准（约 132kbps）' : 'AAC 高码率（约 192kbps）');
  }
  function syncPgcToLegacy() {
    if (!current) return;
    if (pgcQn && qnSelect) {
      var q = pgcQn.value;
      if (qnSelect.querySelector('option[value="' + q + '"]')) qnSelect.value = q;
    }
    if (encSelect && pgcEnc) encSelect.value = pgcEnc.value;
    if (fmtSelect && pgcFmt) fmtSelect.value = pgcFmt.value;
    if (threadSelect && pgcThread) threadSelect.value = pgcThread.value;
    if (clipInput && pgcClip) clipInput.value = pgcClip.value;
    if (extraDanmaku && pgcDanmaku) extraDanmaku.checked = pgcDanmaku.checked;
    if (extraSub && pgcSub) extraSub.checked = pgcSub.checked;
    if (typeSeg) {
      typeSeg.querySelectorAll('.seg-btn').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-type') === 'video');
        b.setAttribute('aria-selected', b.getAttribute('data-type') === 'video' ? 'true' : 'false');
      });
    }
  }
  function startPgcDownload() {
    if (!current) return;
    syncPgcToLegacy();
    // 同一集重复点「下载本集」会在任务列表堆出多个同名任务和多个「继续下载」按钮。
    // 仅拦截仍在运行 / 暂停 / 排队中的同集任务；已完成或失败的任务仍允许重新下载。
    var segBtn = typeSeg.querySelector('.seg-btn.active');
    var type = segBtn ? segBtn.dataset.type : 'video';
    var existing = tasks.filter(function (t) {
      if (['running', 'paused', 'waiting', 'queued'].indexOf(t.status) < 0) return false;
      if (t.type !== type) return false;
      var s = t.source || {};
      return String(s.bvid || '') === String(current.bvid || '') &&
        String(s.cid || '') === String(current.cid || '');
    })[0];
    if (existing) {
      setPgcNote('warn', '该集已在下载队列中，请打开右下角队列使用「继续下载」，或先取消原任务');
      showToast('该集已有未完成任务，未重复创建', 'warn');
      return;
    }
    startDownload();
    setPgcNote('ok', '已开始下载：' + (pgcSelectedItem() ? '当前选中内容' : '当前视频') + '，进度显示在下方下载任务卡');
  }
  if (pgcFilterEl) {
    pgcFilterEl.addEventListener('click', function (ev) {
      var b = ev.target.closest('.pgc-filter-btn');
      if (!b || b.hidden) return;
      pgcFilterMode = b.getAttribute('data-filter') || 'full';
      pgcFilterEl.querySelectorAll('.pgc-filter-btn').forEach(function (x) {
        var on = x === b;
        x.classList.toggle('active', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      renderPgcEpisodes();
    });
  }
  if (pgcQn) pgcQn.addEventListener('change', function () { setPgcNote('ok', pgcQualityHint()); });
  if (pgcFps) pgcFps.addEventListener('change', function () { pickPgcPreference(false); });
  if (pgcDr) pgcDr.addEventListener('change', function () { pickPgcPreference(false); });
  if (pgcAudio) pgcAudio.addEventListener('change', function () { setPgcNote('ok', pgcQualityHint()); });
  var pgcBackBtn = $('pgc-back');
  if (pgcBackBtn) pgcBackBtn.addEventListener('click', function () {
    hidePgcPage(true);
    if (contentMode === 'video') {
      if (resultEl) resultEl.hidden = false;
    } else {
      if (resultEl) resultEl.hidden = true;
      if (pgcSearchPage) pgcSearchPage.hidden = false;
    }
  });
  var pgcHomeBtn = $('pgc-home');
  if (pgcHomeBtn) pgcHomeBtn.addEventListener('click', goHome);
  var pgcDlBtn = $('pgc-download');
  if (pgcDlBtn) pgcDlBtn.addEventListener('click', startPgcDownload);
  var pgcAllBtn = $('pgc-download-all');
  if (pgcAllBtn) pgcAllBtn.addEventListener('click', function () {
    if (!current) return;
    syncPgcToLegacy();
    pgcReturnAfterBatch = true;
    if (pgcPage) pgcPage.hidden = true;
    openBatchPanel();
  });
  var pgcPlayBtn = $('pgc-play-online');
  if (pgcPlayBtn) pgcPlayBtn.addEventListener('click', playOnlineVideo);
  var pgcDirBtn = $('pgc-open-dir');
  if (pgcDirBtn) pgcDirBtn.addEventListener('click', function () {
    if (!window.biliAPI || !window.biliAPI.openDownloadDir) return;
    invokeBridge(function () { return window.biliAPI.openDownloadDir(); }).catch(function () { });
  });

  function selectEpisode(idx, silent) {
    var ep = current.episodes[idx];
    current.pageIndex = idx;
    // 每集时长/时间轴独立：切集后旧的分片区间与定时设置必须失效
    if (clipInput) clipInput.value = '';
    if (timerInput) timerInput.value = '';
    if (timerCheck) timerCheck.checked = false;
    current.bvid = ep.bvid;
    current.aid = ep.aid;
    current.cid = ep.cid;
    current.epId = ep.ep_id || ep.id;
    // 之前这里没更新 duration，切到第 2 集仍显示第 1 集的时长
    if (ep.duration) current.duration = ep.duration;
    renderCard();
    var chips = pagesList.children;
    for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', i === idx);
    if (!silent) setNote('ok', '已切换到第 ' + (idx + 1) + ' 集');
    probeAcceptQuality().then(function () {
      fillQnOptions();
      if (pgcPage && !pgcPage.hidden) fillPgcQuality();
    });
  }

  function renderCard() {
    $('v-title').textContent = current.title;
    $('v-up').textContent = current.up;
    $('v-duration').textContent = fmtDur(current.duration);
    var cover = $('v-cover');
    cover.src = fixCover(current.pic);
    cover.onerror = function () { cover.style.visibility = 'hidden'; };
    var stat = current.stat || {};
    var deg = !!current.degraded;
    $('v-views').textContent = deg ? '—' : fmtCount(stat.view);
    $('v-danmaku').textContent = deg ? '—' : fmtCount(stat.danmaku);
    $('v-likes').textContent = deg ? '—' : fmtCount(stat.like);
    if ($('v-reply')) $('v-reply').textContent = deg ? '—' : fmtCount(stat.reply);
    updateDlSize();
  }

  /* 普通视频详情卡的预估大小（随类型 / 清晰度 / 音频格式实时变化） */
  var dlSizeEl = null;
  function dlCardDuration() {
    if (!current) return 0;
    var pages = current.pages || [];
    var p = pages[current.pageIndex || 0];
    var d = Number((p && p.duration) || current.duration) || 0;
    return d;
  }
  function updateDlSize() {
    if (!dlSizeEl) dlSizeEl = $('dl-size');
    if (!dlSizeEl) return;
    if (!current || current.kind !== 'video') { dlSizeEl.hidden = true; dlSizeEl.textContent = ''; return; }
    var type = estTypeOf(typeSeg);
    var qn = Number(qnSelect && qnSelect.value) || 80;
    var ak = estAudioKbps(afSelect, aqSelect);
    var size = estimateSizeText(dlCardDuration(), qn, type, ak);
    if (!size) { dlSizeEl.hidden = true; dlSizeEl.textContent = ''; return; }
    dlSizeEl.hidden = false;
    dlSizeEl.textContent = '预估' + (type === 'audio' ? '音频' : '视频') + '大小：' + size;
  }

  function renderCurrent() {
    renderCard();
    var hasMulti = current.kind === 'video' ? (current.pages && current.pages.length > 1) : (current.kind === 'bangumi' && current.episodes && current.episodes.length > 1);
    if (btnAll) {
      btnAll.hidden = !hasMulti;
      btnAll.textContent = current.favlist ? ('下载全部 P（' + (current.pages || []).length + ' 个视频）') : '下载全部 P / 集';
    }
    if (current.kind === 'video' && current.pages.length > 1) {
      pagesPanel.hidden = false;
      pagesList.innerHTML = '';
      current.pages.forEach(function (p, i) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'page-chip' + (i === (current.pageIndex || 0) ? ' active' : '');
        chip.innerHTML = '<span class="page-part">P' + escHtml(p.page) + ' · ' + escHtml(p.part) + '</span>' +
          '<span class="page-dur">' + fmtDur(p.duration || 0) + '</span>';
        chip.addEventListener('click', function () { selectPage(i); });
        pagesList.appendChild(chip);
      });
    } else if (current.kind === 'video') {
      pagesPanel.hidden = true;
    }
  }

  function selectPage(idx) {
    var p = current.pages[idx];
    current.pageIndex = idx;
    // 切换分 P：重置片段与定时（不同 P 的时间轴独立）
    if (clipInput) clipInput.value = '';
    if (timerInput) timerInput.value = '';
    if (timerCheck) timerCheck.checked = false;
    // 收藏夹 / 合集每个 P 可能是独立视频（独立 bvid），需一并切换
    if (p.bvid) current.bvid = p.bvid;
    if (p.aid) current.aid = p.aid;
    current.cid = p.cid;
    // 分 P 各自的时长不同，切 P 后卡片时长要跟着变（片段校验也依赖它）
    if (p.duration) current.duration = p.duration;
    renderCard();
    // 合集 API 不返回 cid：选中时异步补全，保证单集下载可用
    if (!p.cid && p.bvid) {
      viewByVideo({ bvid: p.bvid, aid: p.aid }).then(function (d) {
        if (d && d.cid && current.bvid === p.bvid) { current.cid = d.cid; p.cid = d.cid; if (d.aid) { p.aid = d.aid; current.aid = d.aid; } }
      }).catch(function () { });
    }
    var chips = pagesList.children;
    for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', i === idx);
    setNote('ok', '已切换到 P' + p.page + ' · ' + p.part);
    probeAcceptQuality().then(fillQnOptions);
  }

  /* ---------- 收藏夹网址解析（favlist?fid=xx） ---------- */
  // 合集：空间合集（collectiondetail?sid=）与视频内 ugc_season 合集
  function loadCollectionData(p) {
    var sid = p.sid;
    var mid = p.mid || '';
    if (p.medialist) {
      // 旧版 medialist（ml_id）：通过合集 API 取（需登录）
      var mu = proxyBase() + '/api?url=' + encodeURIComponent('https://api.bilibili.com/x/series/recArchivesBySeason?season_id=' + sid);
      return fetch(mu, { credentials: 'include' }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.code && j.code !== 0) throw new Error('读取合集失败：' + (j.message || j.code));
        var list = ((j && j.data && j.data.archives) || []).map(function (a) {
          return {
            bvid: a.bvid, aid: a.aid, cid: a.cid || 0, title: a.title, duration: a.duration || 0, pic: fixCover(a.cover || a.pic),
            stat: a.stat || { view: a.play || 0, danmaku: a.danmaku || 0 }
          };
        });
        if (!list.length) throw new Error('该合集暂无视频');
        return { title: (j.data && j.data.meta && j.data.meta.name) || ('合集 ' + sid), medias: list };
      });
    }
    // seasons_archives_list：返回合集视频列表（archives 不含 cid，下载时按 bvid 动态补全）
    // 循环分页拉取全部（page_size=50 为该接口较大单页；超过 50 集的合集必须翻页，否则漏视频）
    var LIST_MAX = 200, PAGE_SIZE = 50;
    var all = [], meta = {}, totalCount = 0;
    function fetchCollectionPage(pageNum) {
      var u = proxyBase() + '/api?url=' + encodeURIComponent('https://api.bilibili.com/x/polymer/web-space/seasons_archives_list?mid=' + mid + '&season_id=' + sid + '&page_num=' + pageNum + '&page_size=' + PAGE_SIZE);
      return fetch(u, { credentials: 'omit' }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.code && j.code !== 0) throw new Error('读取合集失败：' + (j.message || j.code));
        var d = (j && j.data) || {};
        if (d.meta) meta = d.meta;
        if (d.page && d.page.total) totalCount = d.page.total;
        var archives = (d.archives || []).filter(function (a) { return a && a.bvid; });
        all = all.concat(archives);
        if (archives.length > 0 && (all.length < totalCount || (archives.length >= PAGE_SIZE)) && all.length < LIST_MAX && pageNum < Math.ceil(LIST_MAX / PAGE_SIZE) + 1) {
          return fetchCollectionPage(pageNum + 1);
        }
      });
    }
    return fetchCollectionPage(1).then(function () {
      if (!all.length) throw new Error('该合集暂无视频');
      var medias = all.slice(0, LIST_MAX).map(function (a) {
        return {
          bvid: a.bvid, aid: a.aid, cid: a.cid || 0, title: a.title, duration: a.duration || 0, pic: fixCover(a.pic),
          stat: a.stat || { view: a.play || 0, danmaku: a.danmaku || 0 }
        };
      });
      return { title: meta.title || ('合集 ' + sid), medias: medias, author: meta.upper ? meta.upper.name : '', total: totalCount || medias.length };
    });
  }
  function renderCollection(data) {
    openListPanel(data.title || ('合集 ' + (listState && listState.sid || '')), '合集', data.medias);
  }
  function loadFavlistData(fid) {
    // 循环分页拉取收藏夹全部视频（ps=20 为接口上限，has_more 标记是否还有下一页）
    var LIST_MAX = 200, PAGE_SIZE = 20;
    var all = [], info = null;
    function fetchFavPage(pn) {
      var u = proxyBase() + '/api?url=' + encodeURIComponent('https://api.bilibili.com/x/v3/fav/resource/list?media_id=' + fid + '&pn=' + pn + '&ps=' + PAGE_SIZE);
      return fetch(u, { credentials: 'omit' }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.code && j.code !== 0) throw new Error('读取收藏夹失败：' + (j.message || j.code));
        var d = (j && j.data) || {};
        if (d.info) info = d.info;
        var medias = d.medias || [];
        all = all.concat(medias);
        if (d.has_more && medias.length > 0 && all.length < LIST_MAX && pn < Math.ceil(LIST_MAX / PAGE_SIZE) + 1) {
          return fetchFavPage(pn + 1);
        }
      });
    }
    return fetchFavPage(1).then(function () {
      if (!all.length) throw new Error('该收藏夹暂无视频');
      var medias = all.slice(0, LIST_MAX).map(function (m) {
        // fav/resource/list 返回 cover（非 pic）与 cnt_info（非 stat）
        var ci = m.cnt_info || {};
        return {
          bvid: m.bvid, aid: m.id || m.aid, cid: m.cid || 0,
          title: m.title || '', duration: m.duration || 0,
          pic: fixCover(m.cover || m.pic),
          stat: { view: ci.play || 0, danmaku: ci.danmaku || 0, like: ci.thumb_up || 0, reply: 0 }
        };
      });
      return { title: info ? info.title : ('收藏夹 ' + fid), medias: medias };
    });
  }
  function renderFavlist(data) {
    openListPanel(data.title || ('收藏夹 ' + (listState && listState.fid || '')), '收藏夹', data.medias);
  }

  /* ---------- v1.4：合集/收藏夹视频表格列表 ---------- */
  function openListPanel(title, kind, medias, searchKw) {
    var items = (medias || []).slice(0, 200).map(function (m, i) {
      return {
        bvid: m.bvid, aid: m.aid, cid: m.cid || 0,
        title: m.title || ('视频 ' + (i + 1)), duration: m.duration || 0,
        pic: fixCover(m.pic),
        stat: m.stat || {}, page: i + 1
      };
    });
    // 合集/收藏夹：一次加载全部后做客户端分页（每页数量取设置项，默认 30）；搜索结果为服务端分页（searchKw 非空）
    var paged = (kind === '合集' || kind === '收藏夹') && items.length > 0;
    var ps = paged ? searchPageSize() : items.length;
    listState = {
      title: title, kind: kind, items: items, checked: {}, backTo: null, searchKw: searchKw || '',
      paged: paged, page: 1, pageSize: paged ? ps : items.length,
      totalPages: paged ? Math.max(1, Math.ceil(items.length / ps)) : 1
    };
    // 同步当前全局下载偏好到列表面板（清晰度/线程/编码/封装/音频格式）
    if (listQn) {
      listQn.innerHTML = qnSelect.innerHTML;
      if (qnSelect.value) listQn.value = qnSelect.value;
    }
    if (listEnc && encSelect) listEnc.value = encSelect.value || 'auto';
    if (listFmt && fmtSelect) listFmt.value = fmtSelect.value || 'mp4';
    if (listAf && afSelect) listAf.value = afSelect.value || 'm4a';
    if (listAq && aqSelect) listAq.value = aqSelect.value || '192';
    if (listThread && threadSelect) listThread.value = threadSelect.value || '8';
    syncListTypeUi();
    if (listTitle) listTitle.textContent = title + '（' + kind + '）';
    if (listSub) listSub.textContent = '共 ' + items.length + ' 个视频 · 勾选后点击「一键下载勾选」加入下载队列；单击「标题」进入单个视频下载详情，点标题左侧区域可勾选。';
    renderListTable();
    if (paged) renderListClientPager(); else if (listPager) listPager.hidden = true;
    listPanel.hidden = false;
    mainContainer.hidden = true;
    document.body.classList.add('overlay-active');
    if (resultEl) resultEl.hidden = true;
    if (batchPanel) batchPanel.hidden = true;
    if (historyPanel) historyPanel.hidden = true;
    if (settingsPanel) settingsPanel.hidden = true;
    if (settingsMask) settingsMask.hidden = true;
    updateListDlBtn();
  }
  // 合集/收藏夹客户端分页：只渲染当前页切片（勾选状态按 bvid 存于 listState.checked，翻页不丢失）
  function listPageItems() {
    if (!listState) return [];
    if (!listState.paged) return listState.items;
    var start = (listState.page - 1) * listState.pageSize;
    return listState.items.slice(start, start + listState.pageSize);
  }
  function gotoListPage(n) {
    if (!listState || !listState.paged) return;
    n = Math.max(1, Math.min(listState.totalPages, Number(n) || 1));
    listState.page = n;
    renderListTable();
    renderListClientPager();
    if (listTableWrap) listTableWrap.scrollTop = 0;
  }
  function renderListClientPager() {
    if (!listPager || !listState || !listState.paged) { if (listPager) listPager.hidden = true; return; }
    var pg = listState.page, pages = listState.totalPages;
    if (pages <= 1) { listPager.hidden = true; return; }
    listPager.hidden = false;
    listPager.dataset.mode = 'client';
    var box = document.getElementById('pager-pages');
    box.innerHTML = '';
    function addBtn(n, label, active) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pager-page-btn' + (active ? ' active' : '');
      b.textContent = label;
      b.addEventListener('click', function () { gotoListPage(n); });
      box.appendChild(b);
    }
    for (var i = 1; i <= pages; i++) {
      if (pages > 11 && i > 2 && i < pages - 1 && Math.abs(i - pg) > 3) {
        if (box.lastChild && box.lastChild.textContent !== '…') {
          var e = document.createElement('span');
          e.textContent = '…';
          box.appendChild(e);
        }
        continue;
      }
      addBtn(i, String(i), i === pg);
    }
    var prev = document.getElementById('pager-prev');
    var next = document.getElementById('pager-next');
    if (prev) prev.disabled = pg <= 1;
    if (next) next.disabled = pg >= pages;
    var pi = document.getElementById('pager-input');
    if (pi) pi.value = String(pg);
  }
  function renderListTable() {
    if (!listTbody || !listState) return;
    listTbody.innerHTML = '';
    listPageItems().forEach(function (it) {
      var tr = document.createElement('tr');
      if (listState.checked[it.bvid]) tr.className = 'row-checked';
      var tdCk = document.createElement('td');
      tdCk.className = 'col-check';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!listState.checked[it.bvid];
      cb.addEventListener('change', function () {
        if (cb.checked) listState.checked[it.bvid] = true; else delete listState.checked[it.bvid];
        tr.classList.toggle('row-checked', cb.checked);
        updateListDlBtn();
      });
      tdCk.appendChild(cb);
      var tdCv = document.createElement('td');
      tdCv.className = 'col-cover';
      var img = document.createElement('img');
      img.className = 'list-cover';
      img.src = it.pic || '';
      img.alt = '';
      img.onerror = function () { this.style.visibility = 'hidden'; };
      tdCv.appendChild(img);
      var tdTi = document.createElement('td');
      tdTi.className = 'col-title list-title-cell';
      tdTi.textContent = 'P' + it.page + ' · ' + it.title;
      tdTi.title = it.title;
      var tdPl = document.createElement('td');
      tdPl.className = 'col-play';
      tdPl.textContent = fmtNum(it.stat.view);
      var tdDm = document.createElement('td');
      tdDm.className = 'col-danmaku';
      tdDm.textContent = fmtNum(it.stat.danmaku);
      var tdDu = document.createElement('td');
      tdDu.className = 'col-dur';
      tdDu.textContent = fmtDur(it.duration || 0);
      tr.appendChild(tdCk); tr.appendChild(tdCv); tr.appendChild(tdTi); tr.appendChild(tdPl); tr.appendChild(tdDm); tr.appendChild(tdDu);
      // 点击判定：仅「标题」单元格进入单个视频详情；标题左侧（勾选列/封面/其他区域）判定为勾选该项
      tr.addEventListener('click', function (ev) {
        if (ev.target.closest && ev.target.closest('.col-title')) {
          openVideoDetailFromList(it);
          return;
        }
        if (ev.target === cb || (cb.contains && cb.contains(ev.target))) return;
        cb.checked = !cb.checked;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      });
      listTbody.appendChild(tr);
    });
    if (listEmpty) listEmpty.hidden = listState.items.length > 0;
  }
  function syncListTypeUi() {
    var type = listTypeSeg ? ((listTypeSeg.querySelector('.seg-btn.active') || {}).dataset || {}).type || 'video' : 'video';
    var v = $('list-opt-video'), en = $('list-opt-enc'), fm = $('list-opt-format'), au = $('list-opt-audio'), aq = $('list-opt-aq');
    if (v) v.hidden = type !== 'video';
    if (en) en.hidden = type !== 'video' || IS_ANDROID;
    if (fm) fm.hidden = type !== 'video' || IS_ANDROID;
    if (au) au.hidden = type !== 'audio';
    if (aq) aq.hidden = !(type === 'audio' && listAf && listAf.value === 'mp3');
  }
  function fmtNum(n) {
    n = Number(n) || 0;
    if (n >= 100000000) return (n / 100000000).toFixed(1) + ' 亿';
    if (n >= 10000) return (n / 10000).toFixed(1) + ' 万';
    return String(n);
  }
  function updateListDlBtn() {
    if (!listDlSelected || !listState) return;
    var n = Object.keys(listState.checked).length;
    listDlSelected.disabled = n === 0;
    listDlSelected.textContent = '一键下载勾选（' + n + '）';
  }
  // 从列表单击某个视频 → 渲染为单个视频详情（主下载界面），可返回列表
  function openVideoDetailFromList(item) {
    if (!listState) return;
    listState.backTo = 'list';
    setFinderState('done');
    setStatus('loading', '正在获取视频详情…');
    // 构造单视频渲染数据
    var d = {
      bvid: item.bvid, aid: item.aid, cid: item.cid,
      title: item.title, pic: item.pic, duration: item.duration,
      stat: item.stat, pubdate: 0, owner: null,
      pages: [{ cid: item.cid, page: 1, part: item.title, duration: item.duration }],
      degraded: false
    };
    if (!item.cid || !item.pic || !item.title) {
      viewByVideo({ bvid: item.bvid, aid: item.aid }).then(function (v) {
        if (v) { d.title = v.title || d.title; d.pic = fixCover(v.pic || d.pic); d.duration = v.duration || d.duration; d.stat = v.stat || d.stat; d.owner = v.owner || null; d.cid = v.cid || d.cid; if (v.pages && v.pages.length) d.pages = v.pages; }
        finishDetail(d, item);
      }).catch(function () { finishDetail(d, item); });
    } else {
      finishDetail(d, item);
    }
  }
  function finishDetail(d, item) {
    current = {
      kind: 'video',
      bvid: d.bvid,
      aid: d.aid,
      cid: d.cid,
      title: d.title,
      pic: d.pic,
      up: d.owner ? d.owner.name : '',
      duration: d.duration || 0,
      stat: d.stat || {},
      pubdate: d.pubdate || 0,
      pages: (d.pages && d.pages.length) ? d.pages : [{ cid: d.cid, page: 1, part: d.title, duration: d.duration }],
      pageIndex: 0,
      degraded: !!d.degraded
    };
    // 列表项若有 cid 直接写入，避免重复补全
    if (item.cid) current.cid = item.cid;
    if (current.pages[0] && !current.pages[0].cid && item.cid) current.pages[0].cid = item.cid;
    // 进入单个视频详情：重置上一个视频残留的片段选择与定时
    if (clipInput) clipInput.value = '';
    if (timerInput) timerInput.value = '';
    if (timerCheck) timerCheck.checked = false;
    listPanel.hidden = true;
    if (listPager) listPager.hidden = true;
    mainContainer.hidden = false;
    resultEl.hidden = false;
    renderCurrent();
    setStatus('ok', '已从列表打开：' + current.title);
    probeAcceptQuality().then(fillQnOptions);
    // 显示返回列表按钮
    ensureDetailBackBtn();
  }
  /* ---------- 在线播放：默认 1080P（未登录时服务端自动降级 720P） ---------- */
  function playOnlineVideo() {
    if (!current || !current.bvid) { showToast('当前无视频信息', 'warn'); return; }
    if (!playerModal || !playerVideo) { showToast('当前环境不支持在线播放', 'warn'); return; }
    var req = ++onlinePlayerReq;
    // 新请求开始即停掉上一条视频 / DASH 音频，避免切换视频时旧声音继续播放
    playerVideo.pause();
    stopAudioStream();
    showToast('正在获取在线播放地址（默认 1080P）…', 'ok');
    // 在线播放全走 MP4（durl 合流，含音频轨道，确保有声音）；
    // DASH 为分离流（视频流无音频轨道），仅当全部 MP4 失败时兜底（有画面）。
    // 降级链：1080P MP4 → 720P MP4 → 480P MP4 → 720P DASH（无声）
    var tryDash = function (qn) {
      if (req !== onlinePlayerReq) return Promise.resolve();
      return fetchPlayurl(4048, qn, current).then(function (data) {
        if (req !== onlinePlayerReq) return;
        var arr = (data && data.dash && data.dash.video) || [];
        if (!arr.length) throw new Error('该视频暂无 DASH 视频流');
        // 按 B 站实际返回 quality 匹配流（未登录 qn=80 时返回 720P/480P，选返回的最高档），
        // 不再固定取 video[0]（可能是最低清晰度流）；不依赖数组顺序
        var q = (data && data.quality) || qn;
        var candidates = arr.filter(function (x) { return x.id <= q; });
        var v = candidates.length
          ? candidates.reduce(function (a, b) { return a.id > b.id ? a : b; })
          : arr.reduce(function (a, b) { return a.id < b.id ? a : b; });
        openOnlinePlayer(v.baseUrl || (v.backupUrl && v.backupUrl[0]), current.title, req);
      });
    };
    var tryMp4 = function (qn) {
      // fnval=1：传统 MP4 合流（必含音频轨），确保在线播放有声音；
      // fnval=16（DASH 标志）对部分视频返回的 durl 可能只有视频轨（无声）
      if (req !== onlinePlayerReq) return Promise.resolve();
      return fetchPlayurl(1, qn, current).then(function (data) {
        if (req !== onlinePlayerReq) return;
        if (!data || !data.durl || !data.durl.length) throw new Error('该视频暂无可播放地址');
        openOnlinePlayer(data.durl[0].url, current.title, req);
      });
    };
    // 全 MP4（合流含音频）降级链：1080P → 720P → 480P，确保在线播放有声音；
    // DASH（分离流无声）仅作为最后兜底（部分视频无 MP4 流时保证有画面）
    tryMp4(80).catch(function () { return tryMp4(64); }).catch(function () {
      return tryMp4(32);
    }).catch(function (e2) {
      return tryDash(64).catch(function () {
        if (req !== onlinePlayerReq) return;
        showToast('在线播放失败：' + (e2 && e2.message || '网络错误'), 'fail');
      });
    });
  }
  /* ---------- 在线播放音频：DASH 分离流时用 audio 元素同步播放音频轨道 ---------- */
  var playerAudio = null;
  function playAudioStream(url) {
    if (!url) return;
    var req = onlinePlayerReq;
    try {
      if (!playerAudio) {
        playerAudio = new Audio();
        playerAudio.style.display = 'none';
        document.body.appendChild(playerAudio);
        // 与 video 播放/暂停/音量同步；play/playing 事件内重试（处于用户手势链，避免 autoplay 拦截）
        var syncAudio = function () { try { if (playerAudio && playerAudio.src) { playerAudio.muted = playerVideo.muted; playerAudio.volume = playerVideo.volume; playerAudio.play().catch(function () { }); } } catch (e) { } };
        playerVideo.addEventListener('play', syncAudio);
        playerVideo.addEventListener('playing', syncAudio);
        playerVideo.addEventListener('volumechange', function () { try { if (playerAudio) { playerAudio.muted = playerVideo.muted; playerAudio.volume = playerVideo.volume; } } catch (e) { } });
        playerVideo.addEventListener('pause', function () { try { if (playerAudio) playerAudio.pause(); } catch (e) { } });
        playerVideo.addEventListener('ended', function () { try { if (playerAudio) playerAudio.pause(); } catch (e) { } });
      }
      var viaAudioProxy = function (tok) {
        return proxyBase() + '/stream?url=' + encodeURIComponent(url) + (tok ? '&token=' + encodeURIComponent(tok) : '');
      };
      getProxyAuth().then(function (auth) {
        // 鉴权期间可能已关闭播放器 / 切到别的视频，禁止迟到的音频请求重新开声
        if (req !== onlinePlayerReq) return;
        var tok = auth && auth.token ? auth.token : '';
        playerAudio.muted = playerVideo.muted;
        playerAudio.volume = playerVideo.volume;
        playerAudio.src = viaAudioProxy(tok);
        playerAudio.play().catch(function () {
          // 首次 play 可能被 autoplay 拦截：video 播放事件内会再次尝试，这里延迟补一次
          setTimeout(function () { try { if (playerAudio && playerAudio.src && !playerVideo.paused) playerAudio.play().catch(function () { }); } catch (e) { } }, 600);
        });
      });
    } catch (e) { }
  }
  function stopAudioStream() {
    if (playerAudio) { try { playerAudio.pause(); playerAudio.removeAttribute('src'); } catch (e) { } }
  }
  // 播放成功：清除"正在获取在线播放地址"提示
  (function () {
    if (!playerVideo) return;
    playerVideo.addEventListener('playing', function () { showToast('正在播放', 'ok'); });
  })();

  function showPlayerError(msg) {
    if (playerTitle) playerTitle.textContent = msg;
    if (playerVideo) { playerVideo.pause(); playerVideo.removeAttribute('src'); playerVideo.load(); }
    // DASH 兜底失败时同步停掉分离音频，避免只剩声音在后台播放
    stopAudioStream();
    showToast(msg, 'fail');
  }
  // 播放失败后的自动降级重试链：MP4(1080P) → DASH(720P) → MP4(720P)，尽力保证可播放
  function playerFallback(title, depth, req) {
    depth = depth || 0;
    if (req != null && req !== onlinePlayerReq) return;
    if (depth > 3) { showPlayerError('播放失败：无法获取可播放的视频流，请检查网络或稍后重试'); return; }
    stopAudioStream();
    var qn, fnval;
    if (depth === 0) { qn = 80; fnval = 1; }       // 1080P MP4 合流（必含音频轨）
    else if (depth === 1) { qn = 64; fnval = 1; }  // 720P MP4 合流（必含音频轨）
    else if (depth === 2) { qn = 32; fnval = 1; }  // 480P MP4 合流（必含音频轨）
    else { qn = 64; fnval = 4048; }                 // 720P DASH（分离流无声，最后兜底）
    fetchPlayurl(fnval, qn, current).then(function (data) {
      if (req != null && req !== onlinePlayerReq) return;
      // 每一级兜底都重新挂 onerror：加载失败时继续降级，而不是停在黑屏
      var advanced = false;
      var advance = function () {
        if (advanced) return;
        advanced = true;
        playerFallback(title, depth + 1, req);
      };
      playerVideo.onerror = advance;
      if (fnval === 4048) {
        var arr = (data && data.dash && data.dash.video) || [];
        if (!arr.length) throw new Error('无 DASH 流');
        var q = data.quality || qn;
        var cand = arr.filter(function (x) { return x.id <= q; });
        var v = cand.length ? cand.reduce(function (a, b) { return a.id > b.id ? a : b; }) : arr[0];
        if (!v || !v.baseUrl) throw new Error('DASH 地址为空');
        playerVideo.src = v.baseUrl || (v.backupUrl && v.backupUrl[0]);
        // DASH 分离流无声：同步播放音频流（audio 元素），保证在线播放始终有声音
        var aArr = (data && data.dash && data.dash.audio) || [];
        var bestAudio = aArr.length ? aArr.reduce(function (a, b) {
          return (Number(b.bandwidth) || 0) > (Number(a.bandwidth) || 0) ? b : a;
        }) : null;
        var au = bestAudio ? (bestAudio.baseUrl || (bestAudio.backupUrl && bestAudio.backupUrl[0])) : '';
        if (au) playAudioStream(au); else stopAudioStream();
        if (playerTitle) playerTitle.textContent = '在线播放（已降级·视频流无音频，建议 MP4 或下载）：' + (title || '');
      } else {
        if (!data || !data.durl || !data.durl.length) throw new Error('无 MP4 流');
        playerVideo.src = data.durl[0].url;
        stopAudioStream();
        if (playerTitle) playerTitle.textContent = '在线播放（已降级）：' + (title || '');
      }
      playerVideo.play().catch(advance);
    }).catch(function () {
      if (req != null && req !== onlinePlayerReq) return;
      // 取流接口失败 → 继续降级；不再重复 play 旧地址，避免重复触发 onerror
      playerFallback(title, depth + 1, req);
    });
  }
  function openOnlinePlayer(url, title, req) {
    if (req != null && req !== onlinePlayerReq) return;
    stopAudioStream();
    playerVideo.pause();
    playerVideo.removeAttribute('src');
    playerVideo.load();
    var triedFallback = false;
    // 优先本机代理流（带设备身份 / 登录 Cookie，可解锁更高清晰度，且代理转发带 B 站 Referer 规避防盗链）
    // video 标签无法携带自定义请求头，故通过 ?token= 参数完成代理认证
    var viaProxy = function (tok) {
      return proxyBase() + '/stream?url=' + encodeURIComponent(url) + (tok ? '&token=' + encodeURIComponent(tok) : '');
    };
    getProxyAuth().then(function (auth) {
      if (req != null && req !== onlinePlayerReq) return;
      var tok = auth && auth.token ? auth.token : '';
      playerVideo.onerror = function () {
        if (req != null && req !== onlinePlayerReq) return;
        if (!triedFallback) {
          triedFallback = true;
          // 代理流失败 → 先试直链（Electron 主进程 webRequest 会注入 Referer）
          // 不能清空 onerror，否则直链再失败时无法继续走 MP4 / DASH 降级链
          playerVideo.src = url;
          playerVideo.play().catch(function () { });
        } else {
          // 直链也失败 → 自动降级重试（MP4 / 720P / 更低）
          playerVideo.onerror = null;
          playerFallback(title, 0, req);
        }
      };
      playerVideo.src = viaProxy(tok);
      playerModal.hidden = false;
      if (playerTitle) playerTitle.textContent = '在线播放：' + (title || '');
      playerVideo.play().catch(function () { });
    }).catch(function () {
      if (req != null && req !== onlinePlayerReq) return;
      showPlayerError('播放失败：无法获取代理鉴权');
    });
  }
  var coverPlayBtn = $('cover-play-btn');
  if (coverPlayBtn) coverPlayBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    playOnlineVideo();
  });
  var playOnlineBtn = $('play-online-btn');
  if (playOnlineBtn) playOnlineBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    playOnlineVideo();
  });

  function ensureDetailBackBtn() {
    if (!listBack) return;
    if (!document.getElementById('detail-back-btn')) {
      var b = document.createElement('button');
      b.type = 'button';
      b.id = 'detail-back-btn';
      b.className = 'mini-btn list-detail-back';
      b.textContent = '← 返回列表';
      b.addEventListener('click', function () {
        if (listState) {
          listPanel.hidden = false;
          if (listState.paged) renderListClientPager();
          else if (listPager) listPager.hidden = true;
          mainContainer.hidden = true;
          if (resultEl) resultEl.hidden = true;
          renderListTable();
          updateListDlBtn();
        }
      });
      var wrap = $('opt-actions');
      if (wrap) wrap.appendChild(b);
    }
  }
  // 勾选一键下载：每个勾选视频以「单个视频下载」方式加入下载队列（并发由调度器控制）
  function downloadSelectedListItems() {
    if (!listState) return;
    var items = listState.items.filter(function (it) { return listState.checked[it.bvid]; });
    if (!items.length) { showToast('请先勾选要下载的视频', 'warn'); return; }
    var segBtn = listTypeSeg ? listTypeSeg.querySelector('.seg-btn.active') : null;
    var type = segBtn ? segBtn.dataset.type : 'video';
    // 快照列表面板下载选项（用户在此选择清晰度/线程/编码/封装/音频格式）
    var pref = {
      qn: listQn && listQn.value ? Number(listQn.value) : Number(qnSelect.value),
      threads: listThread && listThread.value ? Number(listThread.value) : currentThreads(),
      enc: (listEnc && listEnc.value) || encSelect.value || 'auto',
      format: (listFmt && listFmt.value) || (fmtSelect ? fmtSelect.value : 'mp4'),
      af: (listAf && listAf.value) || afSelect.value || 'm4a',
      aq: listAq && listAq.value ? Number(listAq.value) : Number(aqSelect.value),
      clip: '', danmaku: false, subtitle: false
    };
    var n = items.length;
    items.forEach(function (it) {
      var snap = {
        kind: 'video', bvid: it.bvid, aid: it.aid, cid: it.cid, title: it.title,
        pic: it.pic, up: '', duration: it.duration, stat: it.stat, pubdate: 0,
        pages: [{ cid: it.cid, page: 1, part: it.title, duration: it.duration }],
        pageIndex: 0, degraded: false, _listItem: true
      };
      // 复用主界面 current 以走 createTask（从快照恢复）
      var saved = current;
      current = snap;
      var t = createTask(safeName(it.title), type === 'video' ? '视频' : '音频');
      t.type = type;
      t.settings = Object.assign({}, pref);
      t.settings.clip = '';
      t.settings.danmaku = false;
      t.settings.subtitle = false;
      current = saved;
      queueTask(t, function () {
        if (type === 'video') downloadVideo(t); else downloadAudio(t);
      });
    });
    showToast('已加入 ' + n + ' 个下载任务（并发上限 ' + maxConcurrent + '，其余自动排队等待），可在右下角队列查看', 'ok');
    updateQueueOrb();
  }

  /* ---------- 清晰度档位（原视频无该分辨率 → 灰显禁用） ---------- */
  function probeAcceptQuality() {
    // PGC 的 HDR / 60 帧档只在 fnval=4048 的返回里出现；普通视频沿用轻量 16
    var fnval = (current && current.kind === 'bangumi') ? 4048 : 16;
    return fetchPlayurl(fnval, 16).then(function (pd) {
      current.acceptQuality = (pd && pd.accept_quality) || [];
      current.acceptDescription = (pd && pd.accept_description) || [];
      current.previewOnly = !!(pd && pd.is_preview === 1);
    }).catch(function (e) {
      current.acceptQuality = [];
      current.acceptDescription = [];
      current.previewOnly = !!(e && e.preview);
    });
  }
  function fillQnOptions() {
    // 解析阶段就看出只能试看时提前告知，别等点了下载才失败
    if (current && current.previewOnly) {
      setNote('warn', '当前账号对这部影片只有试看权限，下载会失败；请登录具有该影片/剧集权限的账号');
    }
    if (!qnSelect) return;
    var aq = (current && Array.isArray(current.acceptQuality) && current.acceptQuality.length) ? current.acceptQuality : null;
    // 没选过时沿用上次保存的清晰度（首次解析就带上用户偏好，而不是回到默认 720P）
    var prev = qnSelect.value || readPref('qn');
    qnSelect.innerHTML = '';
    var table = (current && current.kind === 'bangumi') ? PGC_QNS : QNS;
    table.forEach(function (q) {
      var o = document.createElement('option');
      o.value = q[0];
      var miss = aq && aq.indexOf(q[0]) < 0;
      o.textContent = qnTextOf(q[0], q[1]) + (miss ? qnMissSuffix() : '');
      o.disabled = !!miss;
      if (q[0] === 64 && !miss) o.selected = true;
      qnSelect.appendChild(o);
    });
    // 保留用户已选清晰度：异步探测完成时不得重置用户选择（避免高清被误降为 480P）
    // 即使探测认为该档受限，也保留选中值，下载时以 B 站实际返回为准（受限时提示但不强制降级）
    var cur = qnSelect.querySelector('option[value="' + prev + '"]');
    if (cur) {
      qnSelect.value = prev;
    } else if (aq) {
      var ok = qnSelect.querySelector('option:not([disabled])');
      if (ok) qnSelect.value = ok.value;
    }
  }

  /* ---------- v1.5：软件内搜索（关键词 → B 站搜索 → 列表复用） ---------- */
  function cleanSearchTitle(t) {
    return String(t || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
  }
  function fmtDuration(sec) {
    var n = Number(sec) || 0;
    var m = Math.floor(n / 60), s2 = n % 60;
    return m + ':' + String(s2).padStart(2, '0');
  }
  /** 搜索专用请求：优先走本机代理（设备身份，搜索接口风控较严），失败回退直连 */
  function searchApiGet(url) {
    var viaProxy = function () {
      return fetch(proxyBase() + '/api?url=' + encodeURIComponent(url), { credentials: 'omit' }).then(function (res) {
        if (!res.ok) throw new Error('代理搜索失败（HTTP ' + res.status + '）');
        return res.json();
      });
    };
    var viaDirect = function () {
      return fetch(url, { credentials: 'omit' }).then(function (res) {
        if (res.status === 412) throw new Error('B 站风控拒绝了直连搜索（HTTP 412）。请稍后重试或开启代理');
        if (!res.ok) throw new Error('搜索接口请求失败（HTTP ' + res.status + '）');
        return res.json();
      });
    };
    return viaProxy().catch(function () { return viaDirect(); });
  }

  /* 搜索分页：每页数量可在设置页调整（默认 30）；页码按钮 + 输入跳页 */
  var searchState = { kw: '', page: 1, pageSize: 30, total: 0 };
  function searchPageSize() {
    var n = Number(localStorage.getItem('bili_search_page_size') || 30);
    return (n >= 10 && n <= 100) ? n : 30;
  }
  function doSearch(keyword, page) {
    var kw = String(keyword || '').trim();
    if (!kw) { showToast('请输入搜索关键词', 'warn'); return; }
    var pg = Math.max(1, Number(page) || 1);
    var ps = searchPageSize();
    searchState = { kw: kw, page: pg, pageSize: ps, total: 0 };
    setFinderState('searching');
    // B 站搜索接口强制 WBI 签名（直连返回 HTML 风控页），签名后走代理 / 直连
    var signedPromise = wbiSign({ search_type: 'video', keyword: kw, page: pg, page_size: ps }).then(function (signed) {
      var q = Object.keys(signed).map(function (k) { return k + '=' + encodeURIComponent(signed[k]); }).join('&');
      return 'https://api.bilibili.com/x/web-interface/search/type?' + q;
    }).catch(function () {
      // 签名失败时退回未签名请求（部分环境仍可放行）
      return 'https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=' + encodeURIComponent(kw) + '&page=' + pg + '&page_size=' + ps;
    });
    signedPromise.then(function (url) { return searchApiGet(url); }).then(function (data) {
      var d = (data && data.data) || {};
      var results = d.result || [];
      var total = Number(d.numResults) || 0;
      var pages = Math.max(1, Math.ceil(total / ps));
      searchState.total = total;
      if (!results.length) {
        setFinderState('idle');
        showToast('未搜索到「' + kw + '」相关视频', 'warn');
        renderListPager(pg, pages);
        return;
      }
      var items = results.map(function (r) {
        return {
          bvid: r.bvid || '', aid: r.aid || null,
          pic: fixCover(r.pic), title: cleanSearchTitle(r.title) || (r.title || ''),
          duration: r.duration ? (typeof r.duration === 'string' ? r.duration.trim() : fmtDuration(r.duration)) : '',
          stat: { view: Number(r.play) || 0, danmaku: Number(r.video_review) || 0 },
          author: r.author || '', fromSearch: true, searchRank: r.rank || 0
        };
      });
      openListPanel('搜索「' + kw + '」（第 ' + pg + ' / ' + pages + ' 页）', '搜索结果', items, kw);
      renderListPager(pg, pages);
    }).catch(function (err) {
      setFinderState('idle');
      showToast('搜索失败：' + (err && err.message || '网络错误'), 'fail');
    });
  }
  /* 渲染分页栏：页码按钮（过多时省略）+ 跳页输入 */
  function renderListPager(pg, pages) {
    if (!listPager) return;
    if (!searchState.kw || pages <= 1) { listPager.hidden = true; return; }
    listPager.hidden = false;
    listPager.dataset.mode = 'server';
    var box = document.getElementById('pager-pages');
    box.innerHTML = '';
    function addBtn(n, label, active) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pager-page-btn' + (active ? ' active' : '');
      b.textContent = label;
      b.addEventListener('click', function () { doSearch(searchState.kw, n); });
      box.appendChild(b);
    }
    var win = 6; // 窗口大小：页码过多时省略中间
    for (var i = 1; i <= pages; i++) {
      if (pages > 11 && i > 2 && i < pages - 1 && Math.abs(i - pg) > win) {
        if (box.lastChild && box.lastChild.textContent !== '…') {
          var e = document.createElement('span');
          e.textContent = '…';
          box.appendChild(e);
        }
        continue;
      }
      addBtn(i, String(i), i === pg);
    }
    var prev = document.getElementById('pager-prev');
    var next = document.getElementById('pager-next');
    if (prev) prev.disabled = pg <= 1;
    if (next) next.disabled = pg >= pages;
    var pi = document.getElementById('pager-input');
    if (pi) pi.value = String(pg);
    if (listPager.dataset && listPager.dataset.pages !== String(pages)) {
      listPager.dataset.pages = String(pages);
    }
  }
  function bindPager() {
    var prev = document.getElementById('pager-prev');
    var next = document.getElementById('pager-next');
    var go = document.getElementById('pager-go');
    var pi = document.getElementById('pager-input');
    if (prev) prev.addEventListener('click', function () {
      if (listState && listState.paged) { gotoListPage(listState.page - 1); return; }
      if (searchState.kw && searchState.page > 1) doSearch(searchState.kw, searchState.page - 1);
    });
    if (next) next.addEventListener('click', function () {
      if (listState && listState.paged) { gotoListPage(listState.page + 1); return; }
      if (searchState.kw) doSearch(searchState.kw, searchState.page + 1);
    });
    if (go && pi) go.addEventListener('click', function () {
      var n = Number(pi.value);
      if (!n || n < 1) { showToast('请输入有效页码', 'warn'); return; }
      if (listState && listState.paged) { gotoListPage(n); return; }
      doSearch(searchState.kw, n);
    });
    if (pi) pi.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        var n = Number(pi.value);
        if (!n || n < 1) return;
        if (listState && listState.paged) { gotoListPage(n); return; }
        doSearch(searchState.kw, n);
      }
    });
  }
  var searchBtn = $('search-btn');
  if (searchBtn) searchBtn.addEventListener('click', function () {
    var v = inputEl.value.trim();
    if (!v) { showToast('请输入关键词或链接', 'warn'); return; }
    if (/^(https?:)?\/\//i.test(v) || /^BV[0-9A-Za-z]{10}/i.test(v) || /^(av|ss|ep)\d+/i.test(v) || /space\.bilibili\.com/i.test(v)) {
      startParse(v);
      return;
    }
    doSearch(v);
  });

  /* ---------- WBI 签名 ---------- */
  function md5(str) {
    function rotl(x, n) { return (x << n) | (x >>> (32 - n)); }
    function add32(x, y) { return (x + y) & 0xffffffff; }
    var s = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    var K = [];
    for (var i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
    var bytes = [];
    for (var c = 0; c < str.length; c++) {
      var code = str.charCodeAt(c);
      if (code < 128) bytes.push(code);
      else if (code < 2048) bytes.push(192 | (code >> 6), 128 | (code & 63));
      else if (code < 55296 || code >= 57344) bytes.push(224 | (code >> 12), 128 | ((code >> 6) & 63), 128 | (code & 63));
      else {
        c++;
        var code2 = str.charCodeAt(c);
        var cp = ((code - 55296) << 10) + (code2 - 56320) + 65536;
        bytes.push(240 | (cp >> 18), 128 | ((cp >> 12) & 63), 128 | ((cp >> 6) & 63), 128 | (cp & 63));
      }
    }
    var bitLen = bytes.length * 8;
    var padded = bytes.slice();
    padded.push(0x80);
    while (padded.length % 64 !== 56) padded.push(0);
    for (var b = 0; b < 8; b++) padded.push(Math.floor(bitLen / Math.pow(2, 8 * b)) % 256);
    var h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476;
    for (var i2 = 0; i2 < padded.length; i2 += 64) {
      var M = [];
      for (var j = 0; j < 16; j++) M[j] = padded[i2 + j * 4] | (padded[i2 + j * 4 + 1] << 8) | (padded[i2 + j * 4 + 2] << 16) | (padded[i2 + j * 4 + 3] << 24);
      var A = h0, B = h1, C = h2, D = h3;
      for (var j2 = 0; j2 < 64; j2++) {
        var F, g;
        if (j2 < 16) { F = (B & C) | (~B & D); g = j2; }
        else if (j2 < 32) { F = (D & B) | (~D & C); g = (5 * j2 + 1) % 16; }
        else if (j2 < 48) { F = B ^ C ^ D; g = (3 * j2 + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * j2) % 16; }
        var tmp = D;
        D = C; C = B;
        B = add32(B, rotl(add32(add32(A, F), add32(K[j2], M[g])), s[j2]));
        A = tmp;
      }
      h0 = add32(h0, A); h1 = add32(h1, B); h2 = add32(h2, C); h3 = add32(h3, D);
    }
    function hex(n) {
      var h = '';
      for (var x = 0; x < 4; x++) h += ('0' + ((n >>> (x * 8)) & 0xff).toString(16)).slice(-2);
      return h;
    }
    return hex(h0) + hex(h1) + hex(h2) + hex(h3);
  }

  function wbiMixinKey(raw) {
    var order = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13];
    if (raw.length !== 64) throw new Error('WBI 密钥长度无效');
    return order.map(function (index) { return raw[index]; }).join('');
  }
  var wbiCache = null;
  function fetchWbiKeys() {
    if (wbiCache && Date.now() - wbiCache.t < 3600e3) return Promise.resolve(wbiCache);
    return apiGet('https://api.bilibili.com/x/web-interface/nav').then(function (data) {
      if (!data || !data.wbi_img) throw new Error('获取 WBI 签名密钥失败（nav 返回数据不完整）');
      var img = (data.wbi_img.img_url || '').split('/').pop().split('.')[0];
      var sub = (data.wbi_img.sub_url || '').split('/').pop().split('.')[0];
      if (!img || !sub) throw new Error('WBI 签名密钥为空');
      wbiCache = { key: wbiMixinKey(img + sub), t: Date.now() };
      return wbiCache;
    }, function () {
      return fetch(proxyBase() + '/status', { credentials: 'omit' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var k = j && j.identity && j.identity.wbi_key;
          if (k && k.length === 64) {
            wbiCache = { key: wbiMixinKey(k), t: Date.now() };
            return wbiCache;
          }
          throw new Error('WBI 密钥获取失败');
        });
    });
  }

  function wbiSign(params) {
    return fetchWbiKeys().then(function (cache) {
      var p = {};
      for (var k in params) {
        if (params.hasOwnProperty(k) && params[k] !== undefined && params[k] !== null && params[k] !== '') {
          p[k] = params[k];
        }
      }
      p.wts = Math.floor(Date.now() / 1000);
      var keys = Object.keys(p).sort();
      var query = keys.map(function (k) {
        return k + '=' + encodeURIComponent(p[k]).replace(/[!'()*]/g, '');
      }).join('&');
      p.w_rid = md5(query + cache.key);
      return p;
    });
  }

  /* 真实视频页 Referer：B 站 playurl 风控会比对来源页，固定首页在移动网络下更容易被判成盗链 */
  function pageReferer(media) {
    if (!media) return null;
    if (media.epId) return 'https://www.bilibili.com/bangumi/play/ep' + media.epId;
    if (media.bvid && /^BV[0-9A-Za-z]{8,16}$/.test(media.bvid)) return 'https://www.bilibili.com/video/' + media.bvid;
    return null;
  }

  /* 番剧 / 影视剧集：必须走 pgc/player/web/playurl，普通 x/player/playurl 拿不到正片高清流 */
  /* 从任务快照里按 epId 找当前集，避免全局 pgcActiveKey 与后台任务错位 */
  function pgcEpisodeForMedia(media) {
    if (!media) return null;
    var groups = [media.episodes || [], media.extras || []];
    for (var g = 0; g < groups.length; g++) {
      for (var i = 0; i < groups[g].length; i++) {
        var ep = groups[g][i];
        if (media.epId && String(ep.ep_id || ep.id) === String(media.epId)) return ep;
        if (!media.epId && g === 0 && i === (media.pageIndex || 0)) return ep;
      }
    }
    return null;
  }
  function pgcAccessHint(media) {
    var ep = pgcEpisodeForMedia(media);
    var badge = String((ep && ep.badge) || '');
    var paid = /付费|购买|租用/.test(badge);
    var vip = /大会员|会员/.test(badge);
    var payment = (media && media.payment) || {};
    var price = Number(payment.price);
    if (!paid && !vip && (price > 0 || Number(payment.pay_type) === 2)) paid = true;
    if (paid) return '该影片为付费影片，请先购买 / 租用后再下载';
    if (vip) return '该影片需要大会员权限，请登录有权限的账号后重试';
    return '当前账号权限不足（可能需要购买或大会员），请登录有权限的账号后重试';
  }
  function fetchPgcPlayurl(media, fnval, qn) {
    var referer = pageReferer(media);
    var params = { ep_id: media.epId, cid: media.cid, qn: qn, fnval: fnval, fourk: 1 };
    var q = Object.keys(params).filter(function (k) { return params[k] !== undefined && params[k] !== null && params[k] !== ''; })
      .map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    return apiPgc('https://api.bilibili.com/pgc/player/web/playurl?' + q, { referer: referer }).catch(function (err) {
      if (!/412|风控|403/i.test(err && err.message || '')) throw err;
      // 风控时退到 HTML5 兼容接口：清晰度会降低，但通常还能拿到可直接保存的 MP4。
      var hp = { ep_id: media.epId, cid: media.cid, qn: 64, fnval: 1, fourk: 1, platform: 'html5', high_quality: 1 };
      var hq = Object.keys(hp).map(function (k) { return k + '=' + encodeURIComponent(hp[k]); }).join('&');
      return apiPgc('https://api.bilibili.com/pgc/player/web/playurl?' + hq, { referer: referer }).then(function (r) {
        if (r) r._html5 = true;
        return r;
      });
    }).then(function (result) {
      if (!result || (!result.durl && !result.dash)) throw new Error('该剧集暂无可下载地址：' + pgcAccessHint(media));
      // 大会员 / 付费影视在无权限账号下只返回试看片段：is_preview=1。
      // 直接拒绝，避免把 6 分钟试看当完整影片保存下来还显示「完成」。
      if (result.is_preview === 1) {
        var previewSec = 0;
        if (result.durl && result.durl.length && result.durl[0].length) previewSec = Number(result.durl[0].length) / 1000;
        else if (result.dash && result.dash.duration) previewSec = Number(result.dash.duration);
        var prevErr = new Error('当前账号只能观看试看片段' + (previewSec ? '（约 ' + fmtDur(Math.round(previewSec)) + '）' : '') +
          '，未保存文件。' + pgcAccessHint(media));
        prevErr.preview = true;
        throw prevErr;
      }
      return result;
    });
  }

  function fetchPlayurl(fnval, qn, source) {
    var media = source || current;
    if (media && media.epId) return fetchPgcPlayurl(media, fnval, qn || qnSelect.value);
    var referer = pageReferer(media);
    var params = {
      bvid: media.bvid,
      avid: media.aid,
      cid: media.cid,
      qn: qn || qnSelect.value,
      fnval: fnval,
      fourk: 1
    };
    if (!params.bvid) delete params.bvid;
    if (!params.avid) delete params.avid;
    function buildQuery(obj) {
      return Object.keys(obj).map(function (k) {
        return k + '=' + encodeURIComponent(obj[k]);
      }).join('&');
    }
    function html5Fallback() {
      // 最后兜底：HTML5 兼容接口通常返回可直接保存的 MP4（清晰度较低，但比 HTTP 412 失败更有用）。
      var hp = { bvid: params.bvid, avid: params.avid, cid: params.cid, qn: 64, fnval: 1, fourk: 1, platform: 'html5', high_quality: 1 };
      if (!hp.bvid) delete hp.bvid;
      if (!hp.avid) delete hp.avid;
      return apiGet('https://api.bilibili.com/x/player/playurl?' + buildQuery(hp), { preferProxy: true, referer: referer })
        .then(function (data) { if (data) data._html5 = true; return data; });
    }
    function unsignedFallback() {
      return apiGet('https://api.bilibili.com/x/player/playurl?' + buildQuery(params), { preferProxy: true, referer: referer });
    }
    return wbiSign(params).then(function (signed) {
      var q = buildQuery(signed);
      // 优先走 WBI 签名接口：B 站对未签名 playurl 更容易触发 HTTP 412
      return apiGet('https://api.bilibili.com/x/player/wbi/playurl?' + q, { preferProxy: true, referer: referer }).catch(function (err) {
        if (!/412|风控|403/i.test(err && err.message || '')) throw err;
        return unsignedFallback().catch(function (err2) {
          if (!/412|风控|403/i.test(err2 && err2.message || '')) throw err2;
          return html5Fallback();
        });
      });
    }, function () {
      // WBI 密钥接口本身也可能被风控；没有签名时仍尝试未签名地址，而不是直接放弃下载。
      return unsignedFallback().catch(function (err) {
        if (!/412|风控|403/i.test(err && err.message || '')) throw err;
        return html5Fallback();
      });
    });
  }

  /* ---------- 下载地址缓存 ----------
   * 首次下载获取直链后缓存（6 小时有效），后续下载自动复用；
   * 设置页可清除全部 / 重新获取当前视频地址。
   */
  // 直链默认有效期约 2 小时（B 站会在 playurl 里给出 deadline），这里额外兜一层 90 分钟，
  // 旧版按 6 小时缓存，放置两小时后再点下载必然 403，用户只能手动重试。
  var DL_CACHE_TTL = 90 * 60e3;
  var dlCache = loadDlCache();
  function loadDlCache() {
    try { return JSON.parse(localStorage.getItem('bili_dl_cache') || '{}'); }
    catch (e) { return {}; }
  }
  function saveDlCache() {
    try { localStorage.setItem('bili_dl_cache', JSON.stringify(dlCache)); } catch (e) { }
  }
  function dlCacheKey(bvid, cid, fnval, qn, enc, audioPref) {
    // 缓存键含登录 UID：未登录时缓存的低清直链，登录后不会复用（反之亦然）；编码偏好不同时缓存隔离
    return bvid + ':' + cid + ':' + fnval + ':' + (qn || 0) + ':' + (enc || '') + ':' + (audioPref || 'high') + ':' + (currentUid || (loginLogged ? 'L' : ''));
  }
  function getDlCache(key) {
    var e = dlCache[key];
    if (!e) return null;
    // deadline 是服务端给的权威到期时刻（unix 秒），比固定 TTL 可靠；无 deadline 的旧缓存退回 TTL
    var deadline = Number(e.deadline) || 0;
    if (deadline && Date.now() / 1000 >= deadline - 60) return null;
    if (Date.now() - e.t < DL_CACHE_TTL) return e;
    return null;
  }
  function setDlCache(key, entry) {
    dlCache[key] = entry;
    saveDlCache();
    updateDlCacheCount();
  }
  function clearDlCache() {
    dlCache = {};
    saveDlCache();
    updateDlCacheCount();
  }
  function updateDlCacheCount() {
    if (dlCacheCount) {
      var n = Object.keys(dlCache).length;
      dlCacheCount.textContent = T('cacheCountUnit', n);
    }
  }

  /* ---------- 下载核心 ---------- */
  // B 站多 CDN 调度可能返回 mcdn 域名（部分网络/区域下 403 无法下载），
  // 排序时优先主域（bilivideo.com / upos），下载器会按序尝试直至可用
  function cdnRank(urls) {
    return (urls || []).slice().filter(Boolean).sort(function (a, b) {
      var am = /mcdn|mountaintoys/i.test(a) ? 1 : 0;
      var bm = /mcdn|mountaintoys/i.test(b) ? 1 : 0;
      return am - bm;
    });
  }
  function currentThreads() {
    var v = parseInt(threadSelect && threadSelect.value, 10);
    return (v >= 4 && v <= 16) ? v : 8;
  }
  function rotateHost(target, i) {
    // 自定义代理为单地址，不轮换（多线程时受浏览器 6 连接上限影响）
    if (proxyMode() === 'custom') return target;
    var h = PROXY_HOSTS[i % PROXY_HOSTS.length];
    return target.replace(/^http:\/\/127\.0\.0\.1/, 'http://' + h);
  }
  function parseContentRange(v) {
    if (!v) return 0;
    var m = v.match(/\/(\d+)\s*$/);
    return m ? Number(m[1]) : 0;
  }

  function singleDownload(target, onProgress, check, signal) {
    return fetch(target, { credentials: 'omit', signal: signal }).then(function (res) {
      if (!res.ok) {
        var e = new Error('下载失败（HTTP ' + res.status + '）' + (res.status === 403 ? '，视频流受防盗链保护' : ''));
        e.status = res.status;
        throw e;
      }
      var total = Number(res.headers.get('content-length') || 0);
      if (!res.body || !res.body.getReader) {
        return res.blob().then(function (b) { return { blob: b, total: total }; });
      }
      var reader = res.body.getReader();
      var chunks = [];
      var received = 0;
      var lastReport = 0;
      function pump() {
        if (check && check()) { try { reader.cancel(); } catch (e) { } return Promise.reject(new Error('已取消')); }
        return reader.read().then(function (r) {
          if (r.done) {
            return { blob: new Blob(chunks, { type: res.headers.get('content-type') || 'application/octet-stream' }), total: total };
          }
          chunks.push(r.value);
          received += r.value.length;
          // 节流进度回调：逐 chunk 上报在高速网络下会产生大量无意义的上层更新
          if (onProgress && total > 0) {
            var now = Date.now();
            if (now - lastReport >= 100) { lastReport = now; onProgress(received / total); }
          }
          return pump();
        });
      }
      return pump();
    });
  }

  function segmentedDownload(targets, total, ctype, onProgress, threadCount, check, signal) {
    var n = threadCount || currentThreads();
    var part = Math.ceil(total / n);
    var chunks = new Array(n);
    var received = new Array(n).fill(0);
    var urls = Array.isArray(targets) && targets.length ? targets : [targets];

    function report(force) {
      if (!onProgress) return;
      // 节流：reader 每读到一个 chunk 都会回调，16 线程下可达数千次/秒；
      // 100ms 合并一次，避免高频求和与上层 DOM 更新造成的开销。
      var now = Date.now();
      if (!force && now - lastReport < 100) return;
      lastReport = now;
      var sum = 0;
      for (var k = 0; k < n; k++) sum += received[k];
      onProgress(Math.min(sum / total, 1));
    }
    var lastReport = 0;

    function fetchPart(i, attempt) {
      attempt = attempt || 0;
      if (check && check()) return Promise.reject(new Error('已取消'));
      var start = i * part;
      var end = Math.min(total - 1, (i + 1) * part - 1);
      if (start > end) { chunks[i] = new Uint8Array(0); return Promise.resolve(); }
      // attempt=0 固定用 probe 已验证的首选节点（仅轮换代理 host 127.0.0.1/.2/.3 绕开浏览器单地址 6 连接限制）；
      // 某分片失败时按 attempt 依次切换其余 backup CDN 节点，直到全部节点都试过。
      received[i] = 0;
      var cdnUrl = urls[attempt % urls.length];
      var t = rotateHost(cdnUrl, i);
      return fetch(t, { headers: { Range: 'bytes=' + start + '-' + end }, credentials: 'omit', signal: signal })
        .then(function (res) {
          if (res.status !== 206 || res.headers.get('Content-Range') !== 'bytes ' + start + '-' + end + '/' + total) throw new Error('分段 ' + (i + 1) + ' 返回范围不匹配');
          if (!res.body || !res.body.getReader) {
            return res.arrayBuffer().then(function (ab) {
              received[i] = ab.byteLength;
              report(true);
              return new Uint8Array(ab);
            });
          }
          var reader = res.body.getReader();
          var bufs = [];
          var got = 0;
          // idle 停滞检测：分片传输中途长时间无数据（TCP 心跳保持连接但数据中断）时中止并触发重试
          var idleTimer = null;
          var idleSince = Date.now();
          // 整段只建一个定时器，chunk 到达时仅刷新 idleSince；
          // 若每次 read 前后都 clearInterval/setInterval，会形成大量定时器抖动与 GC 压力。
          function startIdleWatch() {
            idleSince = Date.now();
            if (idleTimer) return;
            idleTimer = setInterval(function () {
              if (Date.now() - idleSince > 20000) {
                if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
                try { reader.cancel(); } catch (e) { }
              }
            }, 5000);
          }
          function stopIdleWatch() { if (idleTimer) { clearInterval(idleTimer); idleTimer = null; } }
          function pump() {
            if (check && check()) { stopIdleWatch(); try { reader.cancel(); } catch (e) { } return Promise.reject(new Error('已取消')); }
            startIdleWatch();
            return reader.read().then(function (r) {
              idleSince = Date.now();
              if (r.done) { stopIdleWatch(); }
              if (r.done) {
                var all = new Uint8Array(got);
                var off = 0;
                for (var b = 0; b < bufs.length; b++) { all.set(bufs[b], off); off += bufs[b].length; }
                return all;
              }
              bufs.push(r.value);
              got += r.value.length;
              received[i] += r.value.length;
              report();
              return pump();
            });
          }
          return pump();
        })
        .then(function (data) { if (data.length !== end - start + 1) throw new Error('分片数据不完整'); chunks[i] = data; })
        .catch(function (err) {
          if (attempt + 1 < urls.length && !(check && check())) return fetchPart(i, attempt + 1);
          throw err;
        });
    }

    var tasks = [];
    for (var i = 0; i < n; i++) tasks.push(fetchPart(i, 0));
    return Promise.all(tasks).then(function () {
      if (check && check()) throw new Error('已取消');
      var totalLen = 0;
      for (var i2 = 0; i2 < n; i2++) totalLen += chunks[i2].length;
      var merged = new Uint8Array(totalLen);
      var off = 0;
      for (var j = 0; j < n; j++) { merged.set(chunks[j], off); off += chunks[j].length; }
      if (onProgress) onProgress(1);
      return { blob: new Blob([merged], { type: ctype }), total: totalLen };
    });
  }

  // 返回 { promise, cancel }，支持取消（AbortController 中断网络 + 各阶段取消检查）
  function fetchStream(url, onProgress, threadCount, isCancelled) {
    var cancelled = false;
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var signal = controller ? controller.signal : undefined;
    var cancelFn = function () {
      cancelled = true;
      if (controller) { try { controller.abort(); } catch (e) { } }
    };
    var check = function () {
      return cancelled || (isCancelled ? isCancelled() : false);
    };

    var targets = Array.isArray(url) && url.length ? url : [url];
    // 把 CDN 直链统一映射为「实际请求地址」：走内置代理时包一层 /stream?url=（分片才能跨域 + 带防盗链），
    // 直连模式才使用原始 CDN 地址。已包装过（自定义代理）的地址不重复包装。
    function toReqUrl(cdnUrl) {
      if (/\/stream\?url=/.test(cdnUrl)) return cdnUrl;
      if (useProxy && proxyMode() !== 'custom') return proxyUrl('stream', cdnUrl);
      return cdnUrl;
    }
    var go = function (reqTargets) {
      // 依次探测主/备 CDN 节点：某个节点返回 5xx / 403 / 不支持 Range 或网络异常时，
      // 自动切换到下一个 backup 节点，避免单一坏节点导致整个任务必现失败（如 HTTP 502）。
      function probeAt(idx) {
        if (idx >= reqTargets.length) {
          return Promise.reject(new Error('所有下载节点均不可用（主/备 CDN 均返回错误），请稍后重试或点击「一键修复」切换网络'));
        }
        var t = reqTargets[idx];
        return fetch(t, { headers: { Range: 'bytes=0-0' }, credentials: 'omit', signal: signal }).then(function (probe) {
          if (check()) throw new Error('已取消');
          var total = parseContentRange(probe.headers.get('content-range'));
          if (probe.status === 206 && total > 0) {
            return { ok: true, index: idx, target: t, total: total, ctype: probe.headers.get('content-type') || 'application/octet-stream' };
          }
          // 节点返回 200（整包，不支持分段）→ 该节点直接整包下载
          if (probe.status === 200) {
            return { ok: true, index: idx, target: t, total: 0, whole: true };
          }
          // 403 / 5xx / 其它：换下一个 backup 节点
          return probeAt(idx + 1);
        }).catch(function (e) {
          if (check()) throw e;
          return probeAt(idx + 1);   // 网络错误 / DNS / 中断：换下一个节点
        });
      }
      return probeAt(0).then(function (found) {
        // 把探测成功的节点轮换到首位（分段首次固定它），其余节点作为重试备份
        var ordered = reqTargets.slice(found.index).concat(reqTargets.slice(0, found.index));
        if (found.whole) return singleDownload(found.target, onProgress, check, signal);
        return segmentedDownload(ordered, found.total, found.ctype, onProgress, threadCount, check, signal);
      }).catch(function (err) {
        if (err && err.status) throw err;
        if (check()) throw err;
        // 最后兜底：对首选节点做一次整包下载尝试
        return singleDownload(reqTargets[0], onProgress, check, signal).catch(function () { throw err; });
      });
    };

    var p;
    if (useProxy && proxyMode() !== 'custom') {
      if (proxyAlive === true) p = go(targets.map(toReqUrl));
      else p = checkProxy().then(function (alive) {
        if (alive) return go(targets.map(toReqUrl));
        var c = customProxyBase();
        if (proxyMode() === 'auto' && c) return go(targets.map(function (t) { return c + '/stream?url=' + encodeURIComponent(t); }));
        return go(targets);
      });
    } else if (proxyMode() === 'custom') {
      p = go(targets.map(function (t) { return proxyBase() + '/stream?url=' + encodeURIComponent(t); }));
    } else {
      p = go(targets);
    }
    return { promise: p, cancel: cancelFn };
  }

  function saveBlob(blob, filename, task, meta) {
    if (IS_ANDROID && window.biliAPI && window.biliAPI.saveStart) {
      androidSaveBlob(blob, filename, task || null, 0, meta);
      return;
    }
    var url = URL.createObjectURL(blob);
    var rec = { filename: filename, size: blob.size, type: meta && meta.type, quality: meta && meta.quality };
    if (task && window.biliAPI && window.biliAPI.isElectron) pendingSaves[url] = Object.assign({}, rec, { task: task });
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 800);
    // 下载记录：Electron 等待 will-download 回传精确路径；其他平台先记文件名
    if (!task) return;
    if (!(window.biliAPI && window.biliAPI.isElectron)) {
      addHistoryRecord(rec);
    }
  }

  /* ---------- Android 下载/保存（原生桥 window.biliAPI） ---------- */
  function androidDownload(urls, filename, task, meta) {
    var list = Array.isArray(urls) ? urls.filter(Boolean) : [urls];
    var cbId = 'dl' + (++androidCbSeq);
    window.__dlCbs = window.__dlCbs || {};
    window.__dlCbs[cbId] = {
      onProgress: function (frac) {
        if (task.cancelled) return;
        setTaskProgress(task, frac, '下载中 ' + (frac * 100).toFixed(1) + '%');
      },
      onDone: function (ok, msg) {
        delete window.__dlCbs[cbId];
        if (task.cancelled) { setTaskStatus(task, 'cancelled', T('cancelled')); setTaskNote(task, 'warn', T('taskCancelled')); return; }
        if (ok) {
          task.path = filename;
          setTaskStatus(task, 'done', T('done'));
          setTaskNote(task, 'ok', msg);
          showToast('✅ ' + msg, 'ok');
          addHistoryRecord({ filename: filename, path: filename, size: 0, type: meta && meta.type, quality: meta && meta.quality });
        } else {
          setTaskStatus(task, 'error', '保存失败');
          setTaskNote(task, 'fail', msg || '保存失败');
          showToast('❌ ' + (msg || '保存失败'), 'fail');
        }
      }
    };
    task.cancelFn = function () {
      task.cancelled = true;
      if (window.biliAPI && window.biliAPI.cancelDownload) window.biliAPI.cancelDownload(cbId);
    };
    var ref = pageReferer(task && task.source);
    if (window.biliAPI.downloadMultiReferer) window.biliAPI.downloadMultiReferer(list.join('\n'), filename, cbId, ref || '');
    else if (window.biliAPI.downloadMulti) window.biliAPI.downloadMulti(list.join('\n'), filename, cbId);
    else window.biliAPI.download(list[0], filename, cbId);
  }
  /** Android DASH 高清合并：原生下载视频轨 + 音频轨，MediaMuxer 封装 MP4 */
  function androidMuxDownload(task, entry, filename) {
    if (!entry.audioUrls || !entry.audioUrls.length) {
      // 部分稿件没有独立音频轨，或接口未返回音频；不要直接失败，改走兼容 MP4 直链保证能下载。
      return downloadVideoDurl(task, '该视频无独立音频轨，已回退兼容 MP4 直链');
    }
    task.token = 'mux' + task.id;
    var cbId = 'mux' + (++androidCbSeq);
    window.__dlCbs = window.__dlCbs || {};
    window.__dlCbs[cbId] = {
      onProgress: function (frac) {
        if (task.cancelled) return;
        setTaskProgress(task, frac, '高清下载合并中 ' + (frac * 100).toFixed(1) + '%');
      },
      onDone: function (ok, msg) {
        delete window.__dlCbs[cbId];
        if (task.cancelled) { setTaskStatus(task, 'cancelled', T('cancelled')); setTaskNote(task, 'warn', T('taskCancelled')); return; }
        if (ok) {
          task.path = filename;
          setTaskStatus(task, 'done', T('done'));
          setTaskNote(task, 'ok', msg);
          showToast('✅ ' + msg, 'ok');
          addHistoryRecord({ filename: filename, path: filename, size: 0, type: 'video', quality: entry.qualityName });
          clearResumeState(task);
        } else {
          // 原生双轨/MediaMuxer 失败（编码不兼容、轨道缺失、部分 ROM 限制等）不应让任务停在失败：
          // 退回 B 站兼容 MP4 直链，画质可能降一档，但优先保证真实手机能下载到文件。
          if (!task._durlFallback) {
            task._durlFallback = true;
            setTaskNote(task, 'warn', (msg || '高清合并失败') + '；正在回退兼容 MP4 直链…');
            downloadVideoDurl(task, '高清合并失败，已回退兼容 MP4 直链');
            return;
          }
          setTaskStatus(task, 'error', '合并失败');
          setTaskNote(task, 'fail', msg || '合并失败（该清晰度可能不支持）');
          showToast('❌ ' + (msg || '合并失败'), 'fail');
        }
      }
    };
    task.cancelFn = function () {
      task.cancelled = true;
      if (window.biliAPI && window.biliAPI.cancelDownload) window.biliAPI.cancelDownload(cbId);
    };
    setTaskStatus(task, 'running', '高清下载中（原生双轨 + 合并）…');
    var videoList = entry.videoUrls && entry.videoUrls.length ? entry.videoUrls : [entry.videoUrl];
    var audioList = entry.audioUrls && entry.audioUrls.length ? entry.audioUrls : [entry.audioUrl];
    var ref = pageReferer(task && task.source);
    if (window.biliAPI.muxDASHReferer) window.biliAPI.muxDASHReferer(videoList.filter(Boolean).join('\n'), audioList.filter(Boolean).join('\n'), filename, cbId, ref || '');
    else window.biliAPI.muxDASH(videoList.filter(Boolean).join('\n'), audioList.filter(Boolean).join('\n'), filename, cbId);
  }

  function androidSaveBlob(blob, filename, task, baseFrac, meta) {
    var cbId = 'mp3' + (++androidCbSeq);
    window.__dlCbs = window.__dlCbs || {};
    window.__dlCbs[cbId] = {
      onProgress: function (frac) {
        if (task && !task.cancelled) setTaskProgress(task, baseFrac + frac * (1 - baseFrac), '保存中 ' + (frac * 100).toFixed(0) + '%');
      },
      onDone: function (ok, msg) {
        delete window.__dlCbs[cbId];
        if (task && task.cancelled) { setTaskStatus(task, 'cancelled', T('cancelled')); setTaskNote(task, 'warn', T('taskCancelled')); return; }
        if (ok) {
          if (task) {
            task.path = filename;
            setTaskStatus(task, 'done', T('done'));
            setTaskNote(task, 'ok', msg);
            addHistoryRecord({ filename: filename, path: filename, size: blob.size, type: meta && meta.type, quality: meta && meta.quality });
          }
          showToast('✅ ' + msg, 'ok');
        } else {
          if (task) {
            setTaskStatus(task, 'error', '保存失败');
            setTaskNote(task, 'fail', msg || '保存失败');
          }
          showToast('❌ ' + (msg || '保存失败'), 'fail');
        }
      }
    };
    var started = false;
    try { started = window.biliAPI.saveStart(filename, 1, cbId) !== false; } catch (e) { started = false; }
    if (!started || !blob || !blob.size) {
      if (started) window.biliAPI.saveFinish(cbId, false);
      delete window.__dlCbs[cbId];
      if (task) { setTaskStatus(task, 'error', '保存失败'); setTaskNote(task, 'fail', '无法创建文件或内容为空'); }
      showToast('❌ 无法创建文件或内容为空', 'fail');
      return;
    }
    var CHUNK = 4 * 1024 * 1024;   // 每段 4MB 原始数据（base64 约 5.5MB）
    var reader = new FileReader();
    var offset = 0;
    var size = blob.size;
    function readNext() {
      if (offset >= size) {
        window.biliAPI.saveFinish(cbId, true);
        return;
      }
      var slice = blob.slice(offset, Math.min(offset + CHUNK, size));
      offset += CHUNK;
      reader.onload = function () {
        if (task && task.cancelled) { window.biliAPI.saveFinish(cbId, false); return; }
        var b64 = String(reader.result).split(',')[1];
        if (!window.biliAPI.saveChunk(cbId, b64)) { window.biliAPI.saveFinish(cbId, false); return; }
        if (window.__dlCbs[cbId]) window.__dlCbs[cbId].onProgress(Math.min(offset / size, 1));
        readNext();
      };
      reader.onerror = function () { window.biliAPI.saveFinish(cbId, false); };
      reader.readAsDataURL(slice);
    }
    readNext();
  }

  /* ---------- 下载历史（Electron 主进程文件 / 其他平台 localStorage） ---------- */
  var HIST_KEY = 'bili_history';
  function histLoad() {
    try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); }
    catch (e) { return []; }
  }
  function histSave(list) {
    try { localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, 300))); } catch (e) { }
  }
  function histClearLocal() {
    try { localStorage.removeItem(HIST_KEY); } catch (e) { }
  }
  function getHistoryData() {
    if (window.biliAPI && window.biliAPI.getHistory) {
      return window.biliAPI.getHistory().catch(function () { return histLoad(); });
    }
    return Promise.resolve(histLoad());
  }
  function addHistoryRecord(rec) {
    // Electron：主进程持久化；Android/网页：localStorage
    if (window.biliAPI && window.biliAPI.addHistory) {
      window.biliAPI.addHistory(rec).catch(function () { });
    }
    var list = histLoad();
    var item = Object.assign({ id: Date.now() + '-' + Math.floor(Math.random() * 9999), time: Date.now() }, rec || {});
    list.unshift(item);
    histSave(list);
    // 刷新主界面 / 历史面板列表（防重复渲染：仅当列表容器存在且非空时更新）
    if (typeof renderHistory === 'function') {
      try { renderHistory(); } catch (e) { }
    }
  }
  function removeHistoryRecord(id) {
    var list = histLoad().filter(function (x) { return String(x.id) !== String(id); });
    histSave(list);
    if (window.biliAPI && window.biliAPI.removeHistory) {
      window.biliAPI.removeHistory(id).catch(function () { });
    }
    if (!historyPanel.hidden) renderHistory();
  }

  function fileActionsAvailable() {
    return !!(window.biliAPI && (window.biliAPI.openFile || window.biliAPI.deleteFile));
  }

  // 暂停 / 继续依赖原生下载桥（Electron / Android）；纯网页版前端分片下载只支持取消，不支持暂停
  function pauseSupported() {
    return !!(window.biliAPI && window.biliAPI.pauseDownload && window.biliAPI.resumeDownload);
  }

  function invokeBridge(fn) {
    // Electron 返回 Promise，Android @JavascriptInterface 返回同步值 / void；统一成 Promise。
    return Promise.resolve().then(fn);
  }

  /** 主进程 IPC 抛出的错误带「Error invoking remote method ...」外壳和系统原文，统一整理成一句人话 */
  function ipcErrText(err, fallback) {
    var m = err && err.message ? String(err.message) : String(err == null ? '' : err);
    m = m.replace(/^Error invoking remote method '[^']*':\s*/i, '').replace(/^(Error|Uncaught Error):\s*/i, '').trim();
    if (!m) return fallback || '操作失败';
    if (/ENOENT|no such file/i.test(m) || m.indexOf('文件不存在') >= 0) return '文件不存在';
    if (m.indexOf('只能操作本程序保存的文件') >= 0) return '该文件不在本程序的下载记录中，已拒绝操作';
    if (m.indexOf('文件不在下载目录内') >= 0) return '该文件不在当前下载目录内，已拒绝操作';
    if (m.indexOf('不支持的文件类型') >= 0) return '不支持对该类型文件执行此操作';
    if (m.indexOf('无效文件路径') >= 0) return '文件路径无效';
    return m.length > 80 ? m.slice(0, 80) + '…' : m;
  }
  function isMissingFileErr(err) {
    return /ENOENT|no such file|文件不存在/i.test(String((err && err.message) || err || ''));
  }
  function actOpenFile(pathOrName) {
    if (window.biliAPI && window.biliAPI.openFile) {
      invokeBridge(function () { return window.biliAPI.openFile(pathOrName); }).then(function (r) {
        if (!IS_ANDROID && (!r || !r.ok)) showToast('❌ ' + ipcErrText(r && r.error, '文件不存在'), 'fail');
      }).catch(function (e) { showToast('❌ ' + ipcErrText(e, '无法打开文件'), 'fail'); });
    } else {
      showToast('当前环境不支持直接打开文件', 'warn');
    }
  }
  function actOpenFolder(pathOrName) {
    if (window.biliAPI && window.biliAPI.openFolder) {
      invokeBridge(function () { return window.biliAPI.openFolder(pathOrName); }).then(function (r) {
        if (!IS_ANDROID && (!r || !r.ok)) showToast('❌ ' + ipcErrText(r && r.error, '文件不存在'), 'fail');
      }).catch(function (e) { showToast('❌ ' + ipcErrText(e, '无法打开目录'), 'fail'); });
    } else if (window.biliAPI && window.biliAPI.openFile) {
      // 降级：无定位能力则尝试直接打开
      actOpenFile(pathOrName);
    } else {
      showToast('当前环境不支持定位文件', 'warn');
    }
  }
  function actDeleteFile(pathOrName, id, refreshFn) {
    if (!window.biliAPI || !window.biliAPI.deleteFile) { showToast('当前环境不支持删除文件', 'warn'); return; }
    if (!confirm('确定删除文件「' + (pathOrName.split(/[\\/]/).pop() || pathOrName) + '」吗？删除后不可恢复。')) return;
    invokeBridge(function () { return window.biliAPI.deleteFile(pathOrName); }).then(function (r) {
      var ok = IS_ANDROID ? r === true : !!(r && r.ok);
      if (ok) {
        showToast('🗑 文件已删除', 'ok');
        if (id) removeHistoryRecord(id);
        if (refreshFn) refreshFn();
        // 同步移除任务区 / 队列中指向该文件的残余任务卡
        tasks.slice().forEach(function (t) {
          var tp = t.path || '';
          if (tp && (tp === pathOrName || tp.indexOf(pathOrName) >= 0 || pathOrName.indexOf(tp) >= 0)) {
            removeTaskProcess(t);
          }
        });
      } else if (id && isMissingFileErr(r && r.error)) {
        // 文件已被手动删掉：留着这条记录只能靠「清空历史」整体清，直接允许移除这条僵尸记录
        removeHistoryRecord(id);
        showToast('文件已不存在，已从下载记录中移除', 'warn');
        if (refreshFn) refreshFn();
      } else {
        showToast('❌ ' + ipcErrText(r && r.error, '删除失败'), 'fail');
      }
    }).catch(function (e) {
      if (id && isMissingFileErr(e)) {
        removeHistoryRecord(id);
        showToast('文件已不存在，已从下载记录中移除', 'warn');
        if (refreshFn) refreshFn();
        return;
      }
      showToast('❌ ' + ipcErrText(e, '删除失败'), 'fail');
    });
  }

  /* ---------- v1.5：跨重启续传（保留分片目录，重启后继续下载） ---------- */
  var RESUME_KEY = 'bili_resume';
  function resumeLoad() {
    try { return JSON.parse(localStorage.getItem(RESUME_KEY) || '{}'); } catch (e) { return {}; }
  }
  function resumeSave(map) {
    try { localStorage.setItem(RESUME_KEY, JSON.stringify(map)); } catch (e) { }
  }
  function saveResumeState(t) {
    if (!t || !t._resumeMeta) return;
    var meta = t._resumeMeta;
    if (meta.kind === 'mux') meta.resumeDirs = t.resumeDirs || {};
    else if (meta.kind === 'stream') meta.resumeDir = t.resumeDir || null;
    if (meta.kind === 'stream' && !meta.urls) return;
    if (meta.kind === 'mux' && !(meta.videoUrls && meta.videoUrls.length)) return;
    var map = resumeLoad();
    map[meta.key] = meta;
    resumeSave(map);
  }
  function clearResumeState(t) {
    if (!t || !t._resumeMeta) return;
    var map = resumeLoad();
    delete map[t._resumeMeta.key];
    resumeSave(map);
  }
  /** 存进续传元信息的最小来源信息：够 fetchPlayurl 重新取流，又不会把整个 source 写进 localStorage */
  function resumeSource(media) {
    if (!media) return null;
    return {
      kind: media.kind || '', bvid: media.bvid || '', aid: media.aid || null, cid: media.cid || null,
      epId: media.epId || null, seasonId: media.seasonId || null, pageIndex: media.pageIndex || 0,
      title: media.title || '', isMovie: !!media.isMovie
    };
  }
  /** 续传前重新取流：返回 { videoUrls, audioUrls }（mux）或 { urls }（stream）；拿不到就 reject 由调用方兜底 */
  function refreshResumeUrls(meta) {
    if (!meta || !meta.source) return Promise.reject(new Error('这条续传记录来自旧版本，没有保存视频来源'));
    var src = meta.source;
    var st = meta.settings || {};
    var qn = Number(st.qn) || 80;
    if (meta.kind === 'mux') {
      return fetchPlayurl(4048, qn, src).then(function (data) {
        var pick = pickDash(data, qn, st.enc || 'auto', st.audioPref || 'high');
        if (!pick || !pick.video || !pick.video.baseUrl) throw new Error('取不到可用的高清流');
        var vUrls = [pick.video.baseUrl].concat(pick.video.backupUrl || []).filter(Boolean);
        var aUrls = pick.audio ? [pick.audio.baseUrl].concat(pick.audio.backupUrl || []).filter(Boolean) : [];
        return { videoUrls: cdnRank(vUrls), audioUrls: cdnRank(aUrls) };
      });
    }
    if (meta.type === 'audio') {
      return fetchPlayurl(4048, qn, src).then(function (data) {
        var auds = (data && data.dash && data.dash.audio) || [];
        if (!auds.length) throw new Error('取不到音频流');
        var best = auds.reduce(function (a, b) {
          return (Number(b.bandwidth) || 0) > (Number(a.bandwidth) || 0) ? b : a;
        });
        return { urls: cdnRank([best.baseUrl].concat(best.backupUrl || []).filter(Boolean)) };
      });
    }
    // 兼容 MP4 合流（含音频）
    return fetchPlayurl(1, qn, src).then(function (data) {
      if (!data || !data.durl || !data.durl.length) throw new Error('取不到 MP4 直链');
      var d = data.durl[0];
      return { urls: cdnRank([d.url].concat(d.backup_url || []).filter(Boolean)) };
    });
  }
  /** 从持久化元信息重建续传任务（不依赖当前页面解析状态）
   *  autoStart=false：仅恢复为「待继续」入队（重启恢复场景，不自动下载） */
  function resumeStoredTask(meta, autoStart) {
    var t = createTask(meta.name || meta.filename || '未完成任务', meta.badge || '续传');
    t.type = meta.type || 'video';
    t.settings = meta.settings || { threads: 8, format: 'mp4', af: 'm4a', aq: 192 };
    t.token = 'resume' + t.id;
    t.phase = 'downloading';
    t._resumeMeta = meta;
    t.cancelFn = function () {
      t.cancelled = true;
      if (window.biliAPI && window.biliAPI.muxCancel) window.biliAPI.muxCancel(t.token);
      if (window.biliAPI && window.biliAPI.streamCancel) window.biliAPI.streamCancel(t.token);
    };
    if (autoStart === false) {
      // 重启恢复：仅入队待继续，用户点击「继续下载」才恢复
      setTaskStatus(t, 'paused', '待继续（上次未完成）');
      setTaskNote(t, 'warn', '上次退出时任务未完成，点击「继续下载」恢复');
      return t;
    }
    // 没有可复用的分片目录时不要谎报「正在续传」——那其实是整段重下
    var hasParts = !!(meta.kind === 'mux'
      ? (meta.resumeDirs && (meta.resumeDirs.v || meta.resumeDirs.a))
      : meta.resumeDir);
    var begin = function (fresh) {
      // fresh 是刚取回的新直链；没有（无来源信息 / 刷新失败）就沿用上次存的地址
      var useMeta = fresh ? Object.assign({}, meta, fresh) : meta;
      setTaskStatus(t, 'running', '继续下载剩余分片…');
      var note = hasParts ? '正在续传（跨重启）' : '未找到可复用的分片，将从 0 重新下载';
      setTaskNote(t, 'warn', (fresh ? '已刷新下载地址，' : '') + note);
      if (meta.kind === 'mux' && window.biliAPI && window.biliAPI.muxDownload) {
        var rdirs = meta.resumeDirs || {};
        t.resumeDirs = rdirs;
        window.biliAPI.muxDownload({
          token: t.token,
          videoUrl: (useMeta.videoUrls && useMeta.videoUrls[0]) || undefined,
          videoUrls: useMeta.videoUrls,
          audioUrl: (useMeta.audioUrls && useMeta.audioUrls[0]) || undefined,
          audioUrls: useMeta.audioUrls,
          filename: meta.filename,
          threads: meta.threads || 8,
          format: meta.format || 'mp4',
          start: meta.start || null,
          end: meta.end || null,
          persistParts: true,
          resumeDirs: [rdirs.v, rdirs.a]
        }).then(function (res) {
          if (t.cancelled) throw new Error('已取消');
          if (!res || !res.ok) throw new Error((res && res.error) || '合并失败');
          t.path = res.path;
          setTaskStatus(t, 'done', T('done'));
          setTaskNote(t, 'ok', '已保存：' + (res.filename || meta.filename) + '（' + fmtSize(res.size) + '）');
          showToast('✅ 续传完成：' + (res.filename || meta.filename), 'ok');
          addHistoryRecord({ filename: res.filename || meta.filename, path: res.path, size: res.size, type: t.type, quality: '续传' });
          clearResumeState(t);
        }).catch(function (err) { handleTaskError(t, err); });
      } else if (meta.kind === 'stream' && window.biliAPI && window.biliAPI.streamDownload) {
        window.biliAPI.streamDownload({
          token: t.token,
          urls: useMeta.urls,
          filename: meta.filename,
          threads: meta.threads || 8,
          persistParts: true,
          resumeDir: meta.resumeDir || undefined
        }).then(function (res) {
          if (t.cancelled) throw new Error('已取消');
          if (!res || !res.ok) throw new Error((res && res.error) || '下载失败');
          t.path = res.path;
          setTaskStatus(t, 'done', T('done'));
          setTaskNote(t, 'ok', '已保存：' + (res.filename || meta.filename) + '（' + fmtSize(res.size) + '）');
          showToast('✅ 续传完成：' + (res.filename || meta.filename), 'ok');
          addHistoryRecord({ filename: res.filename || meta.filename, path: res.path, size: res.size, type: t.type });
          clearResumeState(t);
        }).catch(function (err) { handleTaskError(t, err); });
      } else {
        setTaskStatus(t, 'error', '无法续传');
        setTaskNote(t, 'warn', '当前环境不支持断点续传（需桌面客户端）');
      }
    };
    // 直链只有约 2 小时有效（主流程自 v1.10.5 起按 deadline 主动失效）。
    // 把上次存的 URL 直接拿去续传，隔天点「继续下载」必然 403，分片重试也全灭，
    // 用户只能取消重下、白丢已有分片 —— 所以先按保存的来源重新取一次流再续。
    setTaskStatus(t, 'running', '正在刷新下载地址…');
    setTaskNote(t, 'warn', hasParts ? '已检测到未完成分片，正在刷新下载地址…' : '正在刷新下载地址…');
    refreshResumeUrls(meta).then(begin).catch(function (e) {
      setTaskNote(t, 'warn', '刷新下载地址失败（' + ((e && e.message) || '网络错误') + '），改用上次保存的直链；若提示 403 请重新解析后再下载');
      begin(null);
    });
    return t;
  }
  /** 当前仍可续传的临时目录（用于启动清理时保护进度，别把待继续的任务目录当垃圾删了） */
  function liveResumeDirs() {
    var out = [], map = resumeLoad();
    Object.keys(map).forEach(function (k) {
      var m = map[k];
      if (!m) return;
      if (m.kind === 'mux') {
        if (m.resumeDirs) { if (m.resumeDirs.v) out.push(m.resumeDirs.v); if (m.resumeDirs.a) out.push(m.resumeDirs.a); }
      } else if (m.resumeDir) out.push(m.resumeDir);
    });
    return out;
  }
  /** 启动时恢复未完成任务（桌面端；网页 / Android 无分片续传能力） */
  function restoreResumeTasks() {
    if (IS_ANDROID || !window.biliAPI || !window.biliAPI.streamDownload) return;
    var map = resumeLoad();
    var keys = Object.keys(map);
    if (!keys.length) return;
    keys.forEach(function (k) {
      var meta = map[k];
      if (!meta || !meta.filename) return;
      try { resumeStoredTask(meta, false); } catch (e) { }
    });
  }
  /** 退出软件前保存未完成 / 已暂停任务（重启后转入下载队列待继续） */
  function savePendingOnExit() {
    tasks.forEach(function (t) {
      if (['done', 'error', 'cancelled'].indexOf(t.status) >= 0) return;
      try { saveResumeState(t); } catch (e) { }
    });
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', savePendingOnExit);
  }

  function renderHistory() {
    getHistoryData().then(function (list) {
      var items = list || [];
      historyList.innerHTML = '';
      historyEmpty.hidden = items.length > 0;
      items.forEach(function (rec) {
        var row = document.createElement('div');
        row.className = 'hist-item';
        var name = rec.filename || rec.path || 'Unknown';
        var p = rec.path || '';
        var sizeTxt = rec.size ? fmtSize(rec.size) : '';
        var timeTxt = rec.time ? new Date(rec.time).toLocaleString('zh-CN', { hour12: false }) : '';
        var typeTxt = rec.type || '';
        var icon = rec.type === 'video' ? '🎬' : rec.type === 'audio' ? '🎵' : '📄';
        var hasFile = p || (IS_ANDROID && name);
        var acts = '';
        if (fileActionsAvailable() && hasFile) {
          acts =
            '<button data-f="' + escAttr(p) + '" data-n="' + escAttr(name) + '" data-act="open">' + T('open') + '</button>' +
            '<button data-f="' + escAttr(p) + '" data-n="' + escAttr(name) + '" data-act="folder">' + T('location') + '</button>' +
            '<button class="danger" data-f="' + escAttr(p) + '" data-n="' + escAttr(name) + '" data-id="' + escAttr(rec.id) + '" data-act="del">' + T('deleteFile') + '</button>';
        }
        row.innerHTML =
          '<div class="hist-row1"><span class="hist-icon">' + icon + '</span>' +
          '<span class="hist-name" title="' + escAttr(name) + '">' + escHtml(name) + '</span></div>' +
          '<div class="hist-meta">' +
          (timeTxt ? '<span>' + timeTxt + '</span>' : '') +
          (typeTxt ? '<span>' + escHtml(typeTxt) + '</span>' : '') +
          (sizeTxt ? '<span>' + sizeTxt + '</span>' : '') +
          (p ? '<span class="hist-path" title="' + escAttr(p) + '">' + escHtml(p) + '</span>' : '') +
          '</div>' +
          (acts ? '<div class="hist-actions">' + acts + '</div>' : '');
        historyList.appendChild(row);
      });
      // 绑定操作
      historyList.querySelectorAll('[data-act]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var f = btn.getAttribute('data-f');
          var n = btn.getAttribute('data-n');
          var id = btn.getAttribute('data-id');
          var act = btn.getAttribute('data-act');
          var target = f || n;
          if (act === 'open') actOpenFile(target);
          else if (act === 'folder') actOpenFolder(target);
          else if (act === 'del') actDeleteFile(target, id, renderHistory);
        });
      });
    });
  }

  function openHistoryPanel() {
    leaveWatchForOverlay();
    capturePrevView();
    historyPanel.hidden = false;
    if (mainContainer) mainContainer.hidden = true;
    if (settingsPanel) settingsPanel.hidden = true;
    if (settingsMask) settingsMask.hidden = true;
    if (queuePanel) queuePanel.hidden = true;
    if (listPanel) listPanel.hidden = true;
    if (batchPanel) batchPanel.hidden = true;
    if (resultEl) resultEl.hidden = true;
    document.body.classList.remove('overlay-active');
    renderHistory();
  }
  function closeHistoryPanel() {
    historyPanel.hidden = true;
    if (mainContainer) mainContainer.hidden = false;
  }

  function fmtSize(bytes) {
    var n = Number(bytes) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return n + ' B';
  }
  // 按清晰度标称码率 + 音轨码率估算体积（仅用于下载前提示，实际以文件为准）
  var EST_VIDEO_KBPS = { 125: 6500, 120: 6000, 116: 4800, 112: 4200, 80: 3000, 74: 2200, 64: 1800, 32: 950, 16: 520 };
  function estimateSizeBytes(durationSec, qn, type, audioKbps) {
    var sec = Number(durationSec) || 0;
    if (sec <= 0) return 0;
    var vk = EST_VIDEO_KBPS[Number(qn)] || 3000;
    var ak = Number(audioKbps) || 192;
    var kbps = type === 'audio' ? ak : vk + ak;
    return Math.round(sec * kbps * 1000 / 8);
  }
  function estimateSizeText(durationSec, qn, type, audioKbps) {
    var sec = Number(durationSec) || 0;
    if (sec <= 0) return '';
    var bytes = estimateSizeBytes(sec, qn, type, audioKbps);
    var vk = EST_VIDEO_KBPS[Number(qn)] || 3000;
    var ak = Number(audioKbps) || 192;
    var kbps = type === 'audio' ? ak : vk + ak;
    return '约 ' + fmtSize(bytes) + '（' + fmtDur(sec) + ' · ' + kbps + ' kbps）';
  }
  // 列表里用的短格式：约 861 MB
  function estimateSizeShort(durationSec, qn, type, audioKbps) {
    var bytes = estimateSizeBytes(durationSec, qn, type, audioKbps);
    return bytes ? '约 ' + fmtSize(bytes) : '';
  }
  // 普通视频详情卡 / 批量页共用的「按当前选项估算」读取器
  function estTypeOf(seg) {
    var btn = seg && seg.querySelector('.seg-btn.active');
    return btn ? (btn.dataset.type || 'video') : 'video';
  }
  function estAudioKbps(af, aq) {
    if (af && af.value === 'mp3') return Number(aq && aq.value) || 192;
    return 192;
  }
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function escAttr(s) {
    return escHtml(s).replace(/'/g, '&#39;');
  }

  /* ---------- MP3 转码 ---------- */
  function encodeMp3(buffer, kbps, onProgress, isCancelled) {
    return new Promise(function (resolve, reject) {
      var Enc = (typeof lamejs !== 'undefined') && lamejs.Mp3Encoder;
      if (!Enc) { reject(new Error('MP3 编码器未就绪')); return; }
      var channels = buffer.numberOfChannels;
      var sampleRate = buffer.sampleRate;
      var enc;
      try {
        enc = new Enc(channels > 1 ? 2 : 1, sampleRate, kbps);
      } catch (e) { reject(e); return; }
      var leftFloat = buffer.getChannelData(0);
      var rightFloat = channels > 1 ? buffer.getChannelData(1) : null;
      var block = 1152;
      var chunks = [];
      var total = leftFloat.length;
      var i = 0;
      var lastTick = 0;
      var TARGET_BATCH_MS = 30;
      var blocksPerBatch = 16;
      var MIN_BLOCKS = 4;
      var MAX_BLOCKS = 128;
      var pcmLeft = new Int16Array(block * MAX_BLOCKS);
      var pcmRight = rightFloat ? new Int16Array(block * MAX_BLOCKS) : null;

      var scheduleNext;
      if (typeof MessageChannel !== 'undefined') {
        var mc = new MessageChannel();
        mc.port1.onmessage = function () { processBatch(); };
        scheduleNext = function () { mc.port2.postMessage(null); };
      } else {
        scheduleNext = function () { setTimeout(processBatch, 0); };
      }

      function fillPcm(start, blockCount) {
        for (var c = 0; c < blockCount; c++) {
          var srcIdx = start + c * block;
          var dstIdx = c * block;
          var segLen = Math.min(block, total - srcIdx);
          for (var s = 0; s < segLen; s++) {
            var v = leftFloat[srcIdx + s];
            if (v > 1) v = 1; else if (v < -1) v = -1;
            pcmLeft[dstIdx + s] = v < 0 ? v * 0x8000 : v * 0x7FFF;
          }
          if (pcmRight) {
            for (var s2 = 0; s2 < segLen; s2++) {
              var v2 = rightFloat[srcIdx + s2];
              if (v2 > 1) v2 = 1; else if (v2 < -1) v2 = -1;
              pcmRight[dstIdx + s2] = v2 < 0 ? v2 * 0x8000 : v2 * 0x7FFF;
            }
          }
        }
      }

      function processBatch() {
        try {
          if (isCancelled && isCancelled()) { reject(new Error('已取消')); return; }
          var startTime = performance.now ? performance.now() : Date.now();
          var remaining = total - i;
          if (remaining <= 0) {
            var end = enc.flush();
            if (end && end.length > 0) chunks.push(end);
            if (onProgress) onProgress(1);
            resolve(new Blob(chunks, { type: 'audio/mpeg' }));
            return;
          }
          var batchBlocks = Math.min(blocksPerBatch, Math.ceil(remaining / block));
          fillPcm(i, batchBlocks);
          for (var b = 0; b < batchBlocks; b++) {
            var offset = b * block;
            var srcIdx = i + b * block;
            var segLen = Math.min(block, total - srcIdx);
            var L = pcmLeft.subarray(offset, offset + segLen);
            var d;
            if (pcmRight) {
              d = enc.encodeBuffer(L, pcmRight.subarray(offset, offset + segLen));
            } else {
              d = enc.encodeBuffer(L);
            }
            if (d && d.length > 0) chunks.push(d);
          }
          i += batchBlocks * block;
          var elapsed = (performance.now ? performance.now() : Date.now()) - startTime;
          if (elapsed > 0 && batchBlocks === blocksPerBatch) {
            var factor = Math.max(0.5, Math.min(2, TARGET_BATCH_MS / elapsed));
            blocksPerBatch = Math.max(MIN_BLOCKS, Math.min(MAX_BLOCKS, Math.round(blocksPerBatch * factor)));
          }
          if (onProgress && i - lastTick > sampleRate * 5) {
            lastTick = i;
            onProgress(Math.min(i / total, 1));
          }
          if (i < total) { scheduleNext(); }
          else {
            var end2 = enc.flush();
            if (end2 && end2.length > 0) chunks.push(end2);
            if (onProgress) onProgress(1);
            resolve(new Blob(chunks, { type: 'audio/mpeg' }));
          }
        } catch (e) { reject(e); }
      }

      processBatch();
    });
  }

  function getAudioCtx() {
    var Ctor = window.AudioContext || window.webkitAudioContext;
    return Ctor ? new Ctor() : null;
  }

  function decodeAudio(ctx, blob) {
    var toArrayBuffer = function (b) {
      if (b && b.arrayBuffer) return Promise.resolve(b.arrayBuffer());
      return new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onload = function () { resolve(fr.result); };
        fr.onerror = function () { reject(new Error('读取音频数据失败')); };
        fr.readAsArrayBuffer(b);
      });
    };
    return toArrayBuffer(blob).then(function (ab) {
      return new Promise(function (resolve, reject) {
        var ret;
        try {
          ret = ctx.decodeAudioData(ab, function (buf) { if (buf) resolve(buf); }, function (err) {
            reject(err || new Error('音频解码失败'));
          });
        } catch (e) { reject(e); return; }
        if (ret && typeof ret.then === 'function') ret.then(resolve, reject);
      });
    });
  }

  /* ---------- 多任务管理器 ---------- */
  /* ---------- v1.4：并发调度器（同时下载数上限，其余排队等待） ---------- */
  function queueTask(t, run) {
    t._run = run;
    if (runningCount < maxConcurrent) {
      t._running = true;
      runningCount++;
      setTaskStatus(t, 'running', T('downloading'));
      try { run(); } catch (e) { handleTaskError(t, e); }
    } else {
      t._running = false;
      setTaskStatus(t, 'queued', T('queuedN', taskQueue.length + 1));
      setTaskNote(t, 'warn', T('maxConcNote', maxConcurrent));
      taskQueue.push(t);
    }
  }
  function refreshQueueOrder() {
    // 队列中等待任务的排队序号随状态自动刷新（完成/取消/继续后重新编号）
    if (!tasks) return;
    var n = 0;
    tasks.forEach(function (t) {
      if (t.status === 'queued') {
        n++;
        setTaskStatus(t, 'queued', T('queuedN', n));
      }
    });
  }
  var suppressQueuePump = false;
  function pumpQueue() {
    if (suppressQueuePump) return;
    while (runningCount < maxConcurrent && taskQueue.length) {
      var t = taskQueue.shift();
      if (t.cancelled) continue;   // 已被取消的任务不占槽位
      t._running = true;
      runningCount++;
      setTaskStatus(t, 'running', T('downloading'));
      setTaskNote(t, '', '');
      try { if (t._run) t._run(); } catch (e) { handleTaskError(t, e); }
    }
    refreshQueueOrder();
  }
  function onTaskFinished(t) {
    var qi = taskQueue.indexOf(t);
    if (qi >= 0) taskQueue.splice(qi, 1);
    if (t._running) { t._running = false; if (runningCount > 0) runningCount--; }
    pumpQueue();
  }
  /** 取消即删除进程：停止下载、移除任务卡、清除续传状态（不保留「继续下载」） */
  function removeTaskProcess(t) {
    if (!t) return;
    t.cancelled = true;
    if (t.timer) clearTimeout(t.timer);
    if (t._retryTimer) clearTimeout(t._retryTimer);
    if (t.cancelFn) { try { t.cancelFn(); } catch (e) { } }
    clearResumeState(t);
    // 排队中的任务也必须出队；运行中的任务释放并发槽位，否则取消后会继续拉起下一条
    var qi = taskQueue.indexOf(t);
    if (qi >= 0) taskQueue.splice(qi, 1);
    if (t._running) {
      t._running = false;
      if (runningCount > 0) runningCount--;
    }
    if (t.el && t.el.parentNode) t.el.parentNode.removeChild(t.el);
    var i = tasks.indexOf(t);
    if (i >= 0) tasks.splice(i, 1);
    renderQueue();
    pumpQueue();
  }
  function cancelAllTasks() {
    var count = 0;
    // 批量任务可能还在「获取视频信息」阶段（尚未生成 task）。递增 token 让这些
    // 迟到的 Promise 直接作废，避免取消全部后又冒出新的下载任务。
    if (batchActive) {
      batchRunToken++;
      batchActive = false;
      batchStarted = true;
      batchWasCanceled = true;
      if (batchStates) {
        batchStates.forEach(function (state) { if (state.status === 'queued' || state.status === 'running') state.status = 'cancelled'; });
        renderBatchList(batchStates);
        updateBatchStartLabel();
      }
    }
    var alive0 = tasks.slice();
    // 先冻结调度器：取消运行中的任务会异步触发 onTaskFinished，若此时 pumpQueue 仍可执行，
    // 就会在「取消全部」的循环处理到排队任务之前把它们拉起来。
    suppressQueuePump = true;
    try {
      alive0.forEach(function (t) {
        if (['done', 'error', 'cancelled'].indexOf(t.status) >= 0) return;
        count++;
        removeTaskProcess(t);
      });
      // 兜底清空队列，防止个别任务未挂在 tasks 上却被调度器继续消费
      taskQueue.length = 0;
      runningCount = 0;
    } finally {
      suppressQueuePump = false;
    }
    refreshQueueOrder();
    var alive = tasks.filter(function (t) { return ['done', 'error', 'cancelled'].indexOf(t.status) < 0; });
    if (tasksCancelAll) tasksCancelAll.hidden = alive.length === 0;
    if (batchCancelAll) batchCancelAll.hidden = alive.length === 0;
    if (listCancelAll) listCancelAll.hidden = alive.length === 0;
    if (queueCancelAll) queueCancelAll.hidden = alive.length === 0;
    showToast(count ? ('已取消 ' + count + ' 个下载任务') : '当前没有进行中的下载任务', count ? 'warn' : 'ok');
  }
  /** 暂停失败时告诉用户原因（合并阶段无法暂停，以前是彻底没反应） */
  function pauseFailureText(reason) {
    if (reason === 'merging') return '正在合并音视频，这一步无法暂停；合并完成后会自动保存，请稍等几秒';
    if (reason === 'cancelled') return '任务已取消，无需暂停';
    if (reason === 'missing') return '下载通道已结束（可能已经下完），无需暂停';
    return '暂时无法暂停，请稍后再试';
  }
  /** 一键暂停全部：逐个请求并如实反馈（合并中的任务跳过并说明），不再无条件报「已暂停 N 个」 */
  function pauseAllTasks() {
    if (!pauseSupported()) { showToast('网页版暂不支持暂停（仅客户端支持）；可取消任务后重新下载', 'warn'); return; }
    var targets = tasks.filter(function (t) { return t.status === 'running' && t.token; });
    if (!targets.length) { showToast('当前没有正在下载的任务', 'warn'); return; }
    Promise.all(targets.map(function (t) {
      return window.biliAPI.pauseDownload(t.token).then(function (result) {
        return { task: t, result: result || { ok: false } };
      }).catch(function () { return { task: t, result: { ok: false } }; });
    })).then(function (items) {
      var ok = 0, merging = 0;
      items.forEach(function (item) {
        if (item.result.ok) {
          ok++;
          if (item.task.status === 'running') {
            setTaskStatus(item.task, 'paused', '已暂停');
            setTaskNote(item.task, 'warn', '已完成分片保留，点击继续下载');
          }
          try { saveResumeState(item.task); } catch (e) { }
        } else if (item.result.reason === 'merging') {
          merging++;
        }
      });
      if (merging) showToast('已暂停 ' + ok + ' 个；' + merging + ' 个正在合并音视频，需等合并完成', 'warn');
      else showToast(ok ? ('已暂停 ' + ok + ' 个下载任务') : '当前没有正在下载的任务', ok ? 'ok' : 'warn');
    });
  }
  /** 一键继续全部：所有已暂停 / 待继续任务恢复（含跨重启续传任务） */
  function continueAllTasks() {
    if (!pauseSupported()) { showToast('网页版暂不支持继续（仅客户端支持暂停 / 续传）', 'warn'); return; }
    var count = 0;
    tasks.slice().forEach(function (t) {
      if (t.status !== 'paused') return;
      if (t._resumeMeta) {
        count++;
        removeTaskProcess(t);
        resumeStoredTask(t._resumeMeta);
      } else if (t.pauseEl && !t.pauseEl.disabled && !t.pauseEl.hidden) {
        count++;
        t.pauseEl.click();
      }
    });
    showToast(count ? ('已继续 ' + count + ' 个下载任务') : '当前没有已暂停的任务', count ? 'ok' : 'warn');
  }

  function createTask(name, badge, sourceOverride) {
    taskSeq++;
    var t = {
      id: taskSeq,
      source: JSON.parse(JSON.stringify(sourceOverride || current)),
      settings: { qn: Number(qnSelect.value), threads: currentThreads(), enc: encSelect.value || 'auto', format: fmtSelect ? fmtSelect.value : 'mp4', clip: clipInput ? clipInput.value : '', af: afSelect.value, aq: Number(aqSelect.value), danmaku: extraDanmaku ? extraDanmaku.checked : false, subtitle: extraSub ? extraSub.checked : false, audioPref: ((sourceOverride || current) && (sourceOverride || current).kind === 'bangumi' && $('pgc-audio')) ? $('pgc-audio').value : 'high' },
      name: name,
      badge: badge,
      status: 'running',
      cancelled: false,
      cancelFn: null,
      path: null,
      el: null, barEl: null, statusEl: null, noteEl: null, actionsEl: null
    };
    var card = document.createElement('div');
    card.className = 'task-card';
    card.innerHTML =
      '<div class="task-head">' +
      '<span class="task-name"></span>' +
      '<span class="task-badge"></span>' +
      '<span class="task-status">准备中</span>' +
      '<button type="button" class="task-pause" hidden>暂停</button>' +
      '<button type="button" class="task-retry" hidden>重试</button>' +
      '<button type="button" class="task-resume" hidden>继续下载</button>' +
      '<button type="button" class="task-cancel">取消</button>' +
      '</div>' +
      '<div class="task-bar" style="--p:0%"></div>' +
      '<div class="task-note"></div>' +
      '<div class="task-actions"></div>';
    card.querySelector('.task-name').textContent = name;
    card.querySelector('.task-badge').textContent = badge;
    t.el = card;
    t.barEl = card.querySelector('.task-bar');
    t.statusEl = card.querySelector('.task-status');
    t.noteEl = card.querySelector('.task-note');
    t.actionsEl = card.querySelector('.task-actions');
    t.resumeDirs = {}; t.resumeDir = null; t._resumeMeta = null; t.resumeEl = null;
    card.querySelector('.task-cancel').addEventListener('click', function () {
      if (['running', 'paused', 'waiting', 'queued'].indexOf(t.status) < 0) return;
      removeTaskProcess(t);
    });
    t.pauseEl = card.querySelector('.task-pause');
    t.retryEl = card.querySelector('.task-retry');
    t.resumeEl = card.querySelector('.task-resume');
    if (t.resumeEl) t.resumeEl.addEventListener('click', function () {
      if (!t._resumeMeta) { showToast('该任务无可用续传数据', 'warn'); return; }
      var meta = t._resumeMeta;
      removeTaskProcess(t);
      resumeStoredTask(meta);
    });
    t.pauseEl.addEventListener('click', function () {
      if (!(window.biliAPI && window.biliAPI.pauseDownload && window.biliAPI.resumeDownload)) { showToast('网页版暂不支持暂停 / 继续，可取消任务后重新下载', 'warn'); return; }
      var paused = t.status === 'paused';
      t.pauseEl.disabled = true;
      var operation = paused ? window.biliAPI.resumeDownload : window.biliAPI.pauseDownload;
      operation(t.token).then(function (result) {
        if (result && result.ok && ['running', 'paused'].indexOf(t.status) >= 0) {
          setTaskStatus(t, paused ? 'running' : 'paused', paused ? '继续下载中…' : '已暂停');
          setTaskNote(t, 'warn', paused ? '继续下载剩余分片' : '已完成分片保留，点击继续下载');
          if (paused) { try { saveResumeState(t); } catch (e) { } }
        } else if (!paused && result && !result.ok) {
          showToast(pauseFailureText(result.reason), 'warn');
        }
      }).catch(function (error) { showToast(error.message, 'fail'); }).finally(function () { t.pauseEl.disabled = false; });
    });
    t.retryEl.addEventListener('click', function () {
      var retry = createTask(t.name, t.badge);
      retry.source = JSON.parse(JSON.stringify(t.source)); retry.settings = Object.assign({}, t.settings);
      retry.type = t.type; retry._part = t._part;
      var prefix = t.source.bvid + ':' + t.source.cid + ':';
      Object.keys(dlCache).forEach(function (key) { if (key.indexOf(prefix) === 0) delete dlCache[key]; });
      saveDlCache(); updateDlCacheCount();
      // v1.10.5：重试也必须排进调度器。旧实现直接 runTaskByType，达到并发上限时
      // 仍然立刻开跑，实际并发数会超出设置（内存与 B 站风控都受影响）。
      queueTask(retry, function () { runTaskByType(retry); });
    });
    tasksList.appendChild(card);
    // 注册到全局任务列表（进度事件 / 状态遍历依赖此数组）
    tasks.push(t);
    // 队列是下载任务的唯一可见入口：即使浮层未展开也同步渲染，便于状态、角标与后续打开时即时可见。
    renderQueue();
    updateQueueOrb();
    if (queuePanel && !queuePanel.hidden && queueList) queueList.scrollTop = queueList.scrollHeight;
    return t;
  }

  /** 任务终态后显示文件操作键（预览 / 打开 / 所在位置 / 删除），主任务区与队列共用 */
  function fillTaskActions(t, host) {
    if (!host) return;
    host.innerHTML = '';
    var p = t.path;
    if (!p || !fileActionsAvailable()) return;
    var wrap = document.createElement('div');
    wrap.className = 'task-actions';
    var clearAll = function () {
      if (t.actionsEl) t.actionsEl.innerHTML = '';
      if (t._q && t._q.actions) t._q.actions.innerHTML = '';
    };
    var mk = function (label, cls, fn) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (cls) b.className = cls;
      b.addEventListener('click', fn);
      wrap.appendChild(b);
    };
    mk(T('preview'), '', function () { openPreview(p); });
    mk(T('open'), '', function () { actOpenFile(p); });
    mk(T('location'), '', function () { actOpenFolder(p); });
    mk(T('deleteFile'), 'danger', function () { actDeleteFile(p, null, clearAll); });
    host.appendChild(wrap);
  }
  function bindTaskActions(t) {
    fillTaskActions(t, t.actionsEl);
    if (t._q && t._q.actions) fillTaskActions(t, t._q.actions);
  }

  function updateTaskControls(t) {
    if (!t.pauseEl) return;
    // 有续传数据且处于暂停（含重启恢复的待继续）时由「继续下载」按钮承接，隐藏重复的「继续」
    var resumeActive = !!(t._resumeMeta && t.status === 'paused');
    t.pauseEl.hidden = !(window.biliAPI && window.biliAPI.pauseDownload && t.token && t.phase !== 'merging' && ['running', 'paused'].indexOf(t.status) >= 0) || resumeActive;
    t.pauseEl.textContent = t.status === 'paused' ? T('resume') : T('pause');
    t.retryEl.hidden = ['error', 'cancelled'].indexOf(t.status) < 0;
    // 跨重启/暂停任务：有续传数据且处于暂停（含重启恢复的待继续）时显示「继续下载」
    if (t.resumeEl) t.resumeEl.hidden = !resumeActive;
    t.el.querySelector('.task-cancel').hidden = ['done', 'error', 'cancelled'].indexOf(t.status) >= 0;
    updateQueueControls(t);
  }
  /** 队列行与旧任务区共享同一状态机：暂停 / 重试 / 继续 / 取消按钮必须随任务状态实时切换 */
  function updateQueueControls(t) {
    if (!t || !t._q) return;
    var q = t._q;
    var resumeActive = !!(t._resumeMeta && t.status === 'paused');
    if (q.pause) {
      q.pause.hidden = !((window.biliAPI && window.biliAPI.pauseDownload && t.token && t.phase !== 'merging' && ['running', 'paused'].indexOf(t.status) >= 0) && !resumeActive);
      q.pause.textContent = t.status === 'paused' ? T('resume') : T('pause');
    }
    if (q.retry) q.retry.hidden = ['error', 'cancelled'].indexOf(t.status) < 0;
    if (q.resume) q.resume.hidden = !resumeActive;
    if (q.cancel) q.cancel.hidden = ['done', 'error', 'cancelled'].indexOf(t.status) >= 0;
  }
  function setTaskStatus(t, status, text) {
    t.status = status;
    updateTaskControls(t);
    t.statusEl.textContent = text || status;
    t.statusEl.className = 'task-status' +
      (status === 'done' ? ' done' : status === 'error' ? ' error' : status === 'cancelled' ? ' cancelled' : status === 'queued' ? ' queued' : '');
    if (status === 'done' || status === 'error' || status === 'cancelled') {
      // 本次使用期间保留任务记录；有保存路径时展示文件操作键
      if (t.path) bindTaskActions(t);
      // v1.4：终态后释放并发槽位，自动补位下一个排队任务
      if (!t._ended) { t._ended = true; onTaskFinished(t); }
      // 隐藏无需再显示的中断按钮（若已无活跃任务）
      var alive = tasks.filter(function (x) { return ['done', 'error', 'cancelled'].indexOf(x.status) < 0; });
      if (tasksCancelAll) tasksCancelAll.hidden = alive.length === 0;
      if (batchCancelAll) batchCancelAll.hidden = alive.length === 0;
      if (listCancelAll) listCancelAll.hidden = alive.length === 0;
      if (queueCancelAll) queueCancelAll.hidden = alive.length === 0;
      if (queueClearDone) queueClearDone.hidden = tasks.filter(function (x) { return ['done', 'error', 'cancelled'].indexOf(x.status) >= 0; }).length === 0;
    }
    syncQueueRow(t);
  }
  function setTaskProgress(t, frac, text, speed) {
    if (t.cancelled || t.status === 'paused') return;
    updateTaskControls(t);
    t.barEl.style.setProperty('--p', Math.max(0, Math.min(100, frac * 100)) + '%');
    if (text) {
      if (speed && speed > 0) {
        text += ' · ' + (speed / 1048576).toFixed(1) + ' MB/s';
      }
      t.statusEl.textContent = text;
    }
    syncQueueRow(t);
  }
  function setTaskNote(t, cls, text) {
    t.noteEl.className = 'task-note' + (cls ? ' ' + cls : '');
    t.noteEl.textContent = text || '';
    syncQueueRow(t);
  }

  /* ---------- v1.6：下载队列页（左下入口，布局参考悬浮窗） ---------- */
  function renderQueue() {
    if (!queueList) return;
    refreshQueueOrder();
    queueList.innerHTML = '';
    if (!tasks.length) {
      var empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.textContent = T('emptyQueue');
      queueList.appendChild(empty);
      if (queueSub) queueSub.textContent = '暂无下载任务 · 解析视频后会自动进入队列';
      // 空队列时四个批量按钮都无用，统一隐藏，避免露出一个点了没反应的按钮
      [queueCancelAll, queueClearDone, $('queue-pause-all'), $('queue-continue-all')].forEach(function (btn) {
        if (btn) btn.hidden = true;
      });
      updateQueueOrb();
      return;
    }
    tasks.forEach(function (t) {
      var row = document.createElement('div');
      row.className = 'task-card';
      row.innerHTML =
        '<div class="task-head">' +
        '<span class="task-name"></span>' +
        '<span class="task-badge"></span>' +
        '<span class="task-status"></span>' +
        '<button type="button" class="task-pause" hidden>' + T('pause') + '</button>' +
        '<button type="button" class="task-retry" hidden>' + T('retry') + '</button>' +
        '<button type="button" class="task-resume" hidden>' + T('resumeDl') + '</button>' +
        '<button type="button" class="task-cancel">' + T('cancel') + '</button>' +
        '</div>' +
        '<div class="task-bar" style="--p:0%"></div>' +
        '<div class="task-note"></div>' +
        '<div class="task-actions-slot"></div>';
      row.querySelector('.task-name').textContent = t.name;
      row.querySelector('.task-badge').textContent = t.badge;
      var st = row.querySelector('.task-status');
      st.textContent = t.statusEl ? t.statusEl.textContent : t.status;
      st.className = 'task-status' + (t.status === 'done' ? ' done' : t.status === 'error' ? ' error' : t.status === 'cancelled' ? ' cancelled' : '');
      var bar = row.querySelector('.task-bar');
      if (t.barEl) bar.style.setProperty('--p', t.barEl.style.getPropertyValue('--p'));
      var note = row.querySelector('.task-note');
      if (t.noteEl && t.noteEl.textContent) {
        note.className = 'task-note' + (t.noteEl.className.indexOf('ok') >= 0 ? ' ok' : t.noteEl.className.indexOf('fail') >= 0 ? ' fail' : t.noteEl.className.indexOf('warn') >= 0 ? ' warn' : '');
        note.textContent = t.noteEl.textContent;
      }
      var actionsSlot = row.querySelector('.task-actions-slot');
      t._q = { row: row, status: st, bar: bar, note: note, actions: actionsSlot, pause: null, retry: null, resume: null, cancel: null };
      fillTaskActions(t, actionsSlot);
      var cancel = row.querySelector('.task-cancel');
      if (['running', 'paused', 'waiting', 'queued'].indexOf(t.status) < 0) cancel.hidden = true;
      cancel.addEventListener('click', function () {
        removeTaskProcess(t);
      });
      t._q.cancel = cancel;
      // 暂停 / 继续（普通暂停任务）：与主任务区一致；网页版无原生下载桥时不显示
      var pauseBtn = row.querySelector('.task-pause');
      pauseBtn.hidden = !((t.status === 'running' || t.status === 'paused') && window.biliAPI && window.biliAPI.pauseDownload && t.token);
      pauseBtn.addEventListener('click', function () {
        if (!(window.biliAPI && window.biliAPI.pauseDownload && window.biliAPI.resumeDownload)) { showToast('网页版暂不支持暂停 / 继续，可取消任务后重新下载', 'warn'); return; }
        var paused = t.status === 'paused';
        pauseBtn.disabled = true;
        var operation = paused ? window.biliAPI.resumeDownload : window.biliAPI.pauseDownload;
        operation(t.token).then(function (result) {
          if (result && result.ok && ['running', 'paused'].indexOf(t.status) >= 0) {
            setTaskStatus(t, paused ? 'running' : 'paused', paused ? '继续下载中…' : '已暂停');
            setTaskNote(t, 'warn', paused ? '继续下载剩余分片' : '已完成分片保留，点击继续下载');
            if (paused) { try { saveResumeState(t); } catch (e) { } }
            pauseBtn.textContent = paused ? T('pause') : T('resume');
            pauseBtn.hidden = !(t.status === 'running' || t.status === 'paused');
          } else if (!paused && result && !result.ok) {
            showToast(pauseFailureText(result.reason), 'warn');
          }
        }).catch(function (error) { showToast(error.message, 'fail'); }).finally(function () { pauseBtn.disabled = false; });
      });
      t._q.pause = pauseBtn;
      // 重试：失败 / 取消后重建任务
      var retryBtn = row.querySelector('.task-retry');
      retryBtn.hidden = !(t.status === 'error' || t.status === 'cancelled');
      retryBtn.addEventListener('click', function () {
        var retry = createTask(t.name, t.badge);
        retry.source = JSON.parse(JSON.stringify(t.source)); retry.settings = Object.assign({}, t.settings);
        retry.type = t.type; retry._part = t._part;
        var prefix = t.source.bvid + ':' + t.source.cid + ':';
        Object.keys(dlCache).forEach(function (key) { if (key.indexOf(prefix) === 0) delete dlCache[key]; });
        saveDlCache(); updateDlCacheCount();
        // v1.10.5：与主任务区一致，重试同样受并发上限约束
        queueTask(retry, function () { runTaskByType(retry); });
      });
      t._q.retry = retryBtn;
      // 队列「继续下载」：暂停 / 重启待继续任务一键恢复
      var resume = row.querySelector('.task-resume');
      resume.hidden = !(t._resumeMeta && t.status === 'paused');
      resume.addEventListener('click', function () {
        if (!t._resumeMeta) { showToast('该任务无可用续传数据', 'warn'); return; }
        removeTaskProcess(t);
        resumeStoredTask(t._resumeMeta);
      });
      t._q.resume = resume;
      updateQueueControls(t);
      queueList.appendChild(row);
    });
    if (queueCancelAll) {
      var alive = tasks.filter(function (x) { return ['done', 'error', 'cancelled'].indexOf(x.status) < 0; });
      queueCancelAll.hidden = alive.length === 0;
    }
    var finished = tasks.filter(function (x) { return ['done', 'error', 'cancelled'].indexOf(x.status) >= 0; });
    if (queueClearDone) queueClearDone.hidden = finished.length === 0;
    if (queueSub) queueSub.textContent = '共 ' + tasks.length + ' 个任务 · 列表上下滑动查看 · 已完成 ' + finished.length;
    updateQueueOrb();
  }
  function syncQueueRow(t) {
    if (!t || !t._q) return;
    try {
      if (t._q.status) {
        t._q.status.textContent = t.statusEl ? t.statusEl.textContent : t.status;
        t._q.status.className = 'task-status' + (t.status === 'done' ? ' done' : t.status === 'error' ? ' error' : t.status === 'cancelled' ? ' cancelled' : '');
      }
      if (t._q.bar && t.barEl) t._q.bar.style.setProperty('--p', t.barEl.style.getPropertyValue('--p'));
      if (t._q.note && t.noteEl) {
        t._q.note.className = 'task-note' + (t.noteEl.className.indexOf('ok') >= 0 ? ' ok' : t.noteEl.className.indexOf('fail') >= 0 ? ' fail' : t.noteEl.className.indexOf('warn') >= 0 ? ' warn' : '');
        t._q.note.textContent = t.noteEl.textContent;
      }
    } catch (e) { }
  }
  function updateQueueOrb() {
    if (!queueOrb) return;
    var open = !!(queuePanel && !queuePanel.hidden);
    queueOrb.classList.toggle('open', open);
    queueOrb.setAttribute('aria-expanded', open ? 'true' : 'false');
    queueOrb.title = open ? '收起下载队列' : '打开下载队列';
    if (queueOrbIcon) queueOrbIcon.textContent = open ? '✕' : '📥';
    if (queueOrbBadge) {
      // 角标只表示「还没结束的任务数」：全部完成后不再挂一个像在等待的数字
      var pending = tasks.filter(function (t) { return ['done', 'error', 'cancelled'].indexOf(t.status) < 0; }).length;
      queueOrbBadge.hidden = pending === 0;
      queueOrbBadge.textContent = String(pending);
    }
  }
  function clampQueuePanelPosition() {
    if (!queuePanel || queuePanel.hidden) return;
    if (!queuePanel.style.left && !queuePanel.style.top) return;
    var w = queuePanel.offsetWidth;
    var h = queuePanel.offsetHeight;
    if (!w || !h) return;
    var x = parseFloat(queuePanel.style.left) || 0;
    var y = parseFloat(queuePanel.style.top) || 0;
    var maxX = Math.max(8, window.innerWidth - w - 8);
    var maxY = Math.max(8, window.innerHeight - h - 8);
    queuePanel.style.left = Math.min(Math.max(8, x), maxX) + 'px';
    queuePanel.style.top = Math.min(Math.max(8, y), maxY) + 'px';
    queuePanel.style.right = 'auto';
    queuePanel.style.bottom = 'auto';
  }
  function openQueuePanel() {
    if (!queuePanel) return;
    leaveWatchForOverlay();
    queuePanel.hidden = false;
    document.body.classList.add('queue-open');
    renderQueue();
    if (queueList) queueList.scrollTop = queueList.scrollHeight;
    // 等待浮层完成首次布局后再校正位置，避免拖动后高度变化把面板顶出屏幕。
    if (window.requestAnimationFrame) window.requestAnimationFrame(clampQueuePanelPosition);
    updateQueueOrb();
  }
  function closeQueuePanel() {
    if (!queuePanel) return;
    queuePanel.hidden = true;
    queuePanel.classList.remove('dragging');
    document.body.classList.remove('queue-open');
    document.body.classList.remove('no-select');
    updateQueueOrb();
  }
  function toggleQueuePanel() {
    if (!queuePanel) return;
    if (queuePanel.hidden) openQueuePanel();
    else closeQueuePanel();
  }
  // 下载队列浮动窗拖动：仅拖动标题栏，避免拖动任务列表或按钮。
  (function bindQueueDrag() {
    var handle = $('queue-drag-handle');
    if (!queuePanel || !handle) return;
    var dragging = false;
    var offsetX = 0;
    var offsetY = 0;
    var onMobile = function () {
      return window.matchMedia && window.matchMedia('(max-width: 520px)').matches;
    };
    function start(x, y) {
      if (queuePanel.hidden || onMobile()) return;
      var rect = queuePanel.getBoundingClientRect();
      offsetX = x - rect.left;
      offsetY = y - rect.top;
      queuePanel.style.left = rect.left + 'px';
      queuePanel.style.top = rect.top + 'px';
      queuePanel.style.right = 'auto';
      queuePanel.style.bottom = 'auto';
      dragging = true;
      queuePanel.classList.add('dragging');
      document.body.classList.add('no-select');
    }
    function move(x, y) {
      if (!dragging) return;
      var w = queuePanel.offsetWidth;
      var h = queuePanel.offsetHeight;
      var maxX = Math.max(8, window.innerWidth - w - 8);
      var maxY = Math.max(8, window.innerHeight - h - 8);
      queuePanel.style.left = Math.min(Math.max(8, x - offsetX), maxX) + 'px';
      queuePanel.style.top = Math.min(Math.max(8, y - offsetY), maxY) + 'px';
    }
    function stop() {
      if (!dragging) return;
      dragging = false;
      queuePanel.classList.remove('dragging');
      document.body.classList.remove('no-select');
      clampQueuePanelPosition();
    }
    function isControl(target) {
      return !!(target && target.closest && target.closest('button,input,select,textarea,a'));
    }
    handle.addEventListener('mousedown', function (ev) {
      if (ev.button !== 0 || isControl(ev.target)) return;
      start(ev.clientX, ev.clientY);
      ev.preventDefault();
    });
    document.addEventListener('mousemove', function (ev) { move(ev.clientX, ev.clientY); });
    document.addEventListener('mouseup', stop);
    handle.addEventListener('touchstart', function (ev) {
      if (onMobile() || isControl(ev.target)) return;
      var touch = ev.touches[0];
      if (touch) start(touch.clientX, touch.clientY);
    }, { passive: true });
    document.addEventListener('touchmove', function (ev) {
      if (!dragging) return;
      var touch = ev.touches[0];
      if (touch) {
        ev.preventDefault();
        move(touch.clientX, touch.clientY);
      }
    }, { passive: false });
    document.addEventListener('touchend', stop);
    window.addEventListener('resize', clampQueuePanelPosition);
  })();

  /* ---------- 下载执行（多任务并发） ---------- */
  function qnName(qn) {
    var map = { 6: '240P', 16: '360P', 32: '480P', 64: '720P', 74: '720P60', 80: '1080P', 112: '1080P+', 116: '1080P60', 120: '4K', 125: '杜比视界', 126: '杜比视界', 127: '8K' };
    return map[qn] || '';
  }

  function startDownload() {
    if (!current) return;
    var segBtn = typeSeg.querySelector('.seg-btn.active');
    var type = segBtn ? segBtn.dataset.type : 'video';
    var page = current.pages && current.pages[current.pageIndex];
    var pgcLabel = '';
    if (current.kind === 'bangumi' && pgcPage && !pgcPage.hidden) {
      var selected = pgcSelectedItem();
      if (selected) {
        var ti = Number(pgcActiveKey.split(':')[1]);
        pgcLabel = ' ' + (current.isExtra ? (selected.sectionTitle + ' · ') : '') + pgcEpisodeName(selected, ti);
      }
    }
    var baseName = safeName(current.title) + pgcLabel + (page && current.pages.length > 1 ? ' [P' + page.page + ']' : '');
    var t;
    if (type === 'video') {
      t = createTask(baseName + '（视频）', '视频');
    } else {
      t = createTask(baseName + '（音频）', '音频');
    }
    t.type = type;
    if (pgcLabel) t._part = pgcLabel;   // 番剧 / 电影：文件名带上集名或预告标题，避免同剧互相覆盖
    var run = function () {
      queueTask(t, function () {
        if (type === 'video') downloadVideo(t);
        else downloadAudio(t);
      });
    };
    // 定时开始（功能9）
    if (timerCheck && timerCheck.checked && timerInput && timerInput.value) {
      var now = new Date();
      var hm = String(timerInput.value).split(':');
      var target = new Date();
      target.setHours(Number(hm[0]), Number(hm[1]), 0, 0);
      if (target <= now) target.setDate(target.getDate() + 1);
      var waitMs = target - now;
      setTaskStatus(t, 'waiting', T('waiting', timerInput.value));
      setTaskNote(t, 'warn', '已设置定时 ' + timerInput.value + ' 开始下载');
      t.timer = setTimeout(function () { if (!t.cancelled) run(); }, waitMs);
    } else {
      run();
    }
  }

  /** 从 DASH 结果中选择视频档（≤目标 qn 的最高档）与最佳音频档 */
  function pickDash(data, qn, encPref, audioPref) {
    var vids = (data.dash && data.dash.video) || [];
    var auds = (data.dash && data.dash.audio) || [];
    if (!vids.length) return null;
    // 编码选择：auto=兼容优先（H.264 > H.265 > AV1）；h264/h265/av1=仅指定编码
    // 指定编码不存在时自动顺延到更兼容的编码，并返回实际使用的编码类型
    var codecType = function (c) {
      var s = String(c || '');
      if (s.indexOf('avc1') >= 0) return 'h264';
      if (s.indexOf('hev1') >= 0 || s.indexOf('hvc1') >= 0) return 'h265';
      if (s.indexOf('av01') >= 0) return 'av1';
      return 'other';
    };
    var orderMap = { auto: ['h264', 'h265', 'av1', 'other'], h264: ['h264'], h265: ['h265'], av1: ['av1'] };
    var want = orderMap[encPref] || orderMap.auto;
    var chosen = null;
    var usedCodec = '';
    for (var oi = 0; oi < want.length && !chosen; oi++) {
      var group = [];
      for (var v = 0; v < vids.length; v++) {
        if (codecType(vids[v].codecs) === want[oi]) group.push(vids[v]);
      }
      if (!group.length) continue;
      group.sort(function (a, b) { return (a.id || 0) - (b.id || 0); });
      // 组内取 ≤目标清晰度的最高档；整组都高于目标则取最低档
      var best = group[0];
      for (var gi = 0; gi < group.length; gi++) {
        if (group[gi].id <= qn) best = group[gi];
        else break;
      }
      chosen = best;
      usedCodec = want[oi];
    }
    if (!chosen) return null;
    // 音频：在 AAC 三档（30216 / 30232 / 30280）里按实际码率取最高。
    // 旧逻辑把 30216 排在第一位，导致合流一律用 64k 低档，同接口里的 140k 高档被丢弃。
    // 非 AAC（杜比 / Hi-Res）不参与 mp4 合流，避免兼容性问题。
    var aud = null;
    var aScore = function (item) {
      var id = item && item.id;
      var isAac = id === 30216 || id === 30232 || id === 30280;
      if (audioPref === 'std') {
        // 标准音轨：优先 132k 的 30232；没有时退到 64k，最后才用 192k
        var stdRank = id === 30232 ? 2e9 : id === 30216 ? 1e9 : 0;
        return (isAac ? 1e9 : 0) + stdRank;
      }
      return (isAac ? 1e9 : 0) + (Number(item && item.bandwidth) || 0);
    };
    for (var j = 0; j < auds.length; j++) {
      if (!aud) { aud = auds[j]; continue; }
      if (aScore(auds[j]) > aScore(aud)) aud = auds[j];
    }
    return { video: chosen, audio: aud, codec: usedCodec };
  }

  function clientStreamDownload(task, urls, filename, meta) {
    task.token = 'stream' + task.id;
    task.cancelFn = function () { window.biliAPI.streamCancel(task.token); };
    updateTaskControls(task);
    task._resumeMeta = { key: filename, kind: 'stream', urls: urls, filename: filename, threads: task.settings.threads,
      name: task.name, badge: task.badge, type: task.type, settings: Object.assign({}, task.settings), resumeDir: task.resumeDir,
      source: resumeSource(task.source), time: Date.now() };
    return window.biliAPI.streamDownload({ token: task.token, urls: urls, filename: filename, threads: task.settings.threads,
      persistParts: true, resumeDir: task.resumeDir || undefined }).then(function (res) {
      if (task.cancelled) throw new Error('已取消');
      if (!res || !res.ok) throw new Error(res && res.error || '下载失败');
      filename = res.filename || filename;
      task.path = res.path; task.savedFilename = filename;
      setTaskStatus(task, 'done', T('done'));
      setTaskNote(task, 'ok', '已保存：' + filename + '（' + fmtSize(res.size) + '）');
      addHistoryRecord({ filename: filename, path: res.path, size: res.size, type: meta.type, quality: meta.quality });
      clearResumeState(task);
      showToast('下载完成：' + filename, 'ok');
    }).catch(function (error) { handleTaskError(task, error); });
  }
  function downloadVideo(task) {
    var src = task.source;
    // 合集等来源可能缺失 cid：下载前兜底补全，避免 playurl 请求失败
    var ensure = src.cid ? Promise.resolve() : viewByVideo({ bvid: src.bvid, aid: src.aid }).then(function (d) {
      if (!d || !d.cid) throw new Error('未获取到该视频信息');
      src.cid = d.cid;
      if (d.aid) src.aid = d.aid;
    });
    return ensure.catch(function (e) {
      if (task.cancelled) { setTaskStatus(task, 'cancelled', T('cancelled')); setTaskNote(task, 'warn', T('taskCancelled')); return; }
      setTaskStatus(task, 'error', '获取视频信息失败');
      setTaskNote(task, 'fail', e && e.message ? e.message : '未知错误');
      throw e;
    }).then(function () {
      if (task.cancelled) { setTaskStatus(task, 'cancelled', T('cancelled')); return; }
      // 先等待高清能力探测完成，避免探测前的点击误走直链降级
      return waitMuxReady().then(function () { return downloadVideoInner(task); });
    });
  }
  function downloadVideoInner(task) {
    var current = task.source;
    if (task.cancelled) return;
    var qn = task.settings.qn;
    var threads = task.settings.threads;
    var encPref = task.settings.enc;
    // Android 原生 MediaMuxer 兼容性：强制 H.264（HEVC/AV1 需设备支持，H.264 最稳）
    if (IS_ANDROID) encPref = 'h264';
    setTaskStatus(task, 'running', '正在获取视频流…');
    setTaskNote(task, '', '');

    // 高清（>480P）仅存在于 DASH 纯视频流 + 独立音频流；客户端内置 ffmpeg 时可合并下载
    if (muxReady) {
      var dashKey = dlCacheKey(current.bvid, current.cid, 4048, qn, encPref, task.settings.audioPref);
      var dCached = getDlCache(dashKey);
      var dashPromise;
      if (dCached && dCached.videoUrl) {
        setTaskNote(task, 'warn', '使用缓存的 DASH 高清地址（' + dCached.qualityName + '）');
        dCached.videoUrls = cdnRank(dCached.videoUrls || [dCached.videoUrl]);
        dCached.audioUrls = cdnRank(dCached.audioUrls || (dCached.audioUrl ? [dCached.audioUrl] : []));
        dCached.videoUrl = dCached.videoUrls[0];
        if (dCached.audioUrls.length) dCached.audioUrl = dCached.audioUrls[0];
        dashPromise = Promise.resolve(dCached);
      } else {
        setTaskStatus(task, 'running', '正在获取高清下载地址…');
        dashPromise = fetchPlayurl(4048, qn, current).then(function (data) {
          if (task.cancelled) throw new Error('已取消');
          var pick = pickDash(data, qn, encPref, task.settings.audioPref);
          if (!pick || !pick.video || !pick.video.baseUrl) throw new Error('未获取到 DASH 视频流');
          var vUrl = pick.video.baseUrl || (pick.video.backupUrl && pick.video.backupUrl[0]);
          if (!vUrl) throw new Error('DASH 视频流地址为空');
          var aUrl = pick.audio && (pick.audio.baseUrl || (pick.audio.backupUrl && pick.audio.backupUrl[0]));
          var vUrls = [vUrl];
          if (pick.video.backupUrl && pick.video.backupUrl.length) {
            pick.video.backupUrl.forEach(function (b) { if (b && vUrls.indexOf(b) < 0) vUrls.push(b); });
          }
          var aUrls = [];
          if (aUrl) {
            aUrls.push(aUrl);
            if (pick.audio.backupUrl && pick.audio.backupUrl.length) {
              pick.audio.backupUrl.forEach(function (b) { if (b && aUrls.indexOf(b) < 0) aUrls.push(b); });
            }
          }
          // 主 CDN 优先（规避 mcdn 域名在某些网络下的 403）
          vUrls = cdnRank(vUrls);
          aUrls = cdnRank(aUrls);
          var entry = {
            videoUrl: vUrls[0],
            videoUrls: vUrls,
            audioUrl: aUrl || '',
            audioUrls: aUrls,
            quality: pick.video.id || 0,
            qualityName: qnName(pick.video.id || 0) || ('档位 ' + (pick.video.id || 0)),
            codecs: pick.video.codecs || '',
            usedCodec: pick.codec || '',
            size: (pick.video.size || 0) + (pick.audio ? (pick.audio.size || 0) : 0),
            deadline: Number(data.deadline) || 0,
            t: Date.now()
          };
          setDlCache(dashKey, entry);
          return entry;
        });
      }
      return dashPromise.then(function (entry) {
        if (task.cancelled) throw new Error('已取消');
        var page2 = current.pages && current.pages[current.pageIndex];
        var fmt = task.settings.format === 'mkv' ? 'mkv' : 'mp4';
        var clip = prepareClip(task, current);
        if (clip && clip.clamped) {
          setTaskNote(task, 'warn', '片段结束时间超过视频时长，已截断到结尾（' + fmtDur(clip.end) + '）');
        }
        var ext = fmt === 'mkv' ? 'mkv' : 'mp4';
        var part = task._part != null ? task._part : (page2 && current.pages.length > 1 ? ' [P' + page2.page + ']' : '');
        var filename = safeName(current.title) + part + '_' + entry.qualityName + '.' + ext;
        var codecTip = '';
        if (entry.codecs && String(entry.codecs).indexOf('avc1') < 0) {
          codecTip = '（编码 ' + (/hev1|hvc1/i.test(entry.codecs) ? 'H.265' : 'AV1') + '，播放器不支持时请用 VLC / PotPlayer）';
        } else if (entry.usedCodec && encPref !== 'auto' && entry.usedCodec !== encPref) {
          codecTip = '（所选编码不可用，已使用 ' + ({ h264: 'H.264', h265: 'H.265', av1: 'AV1' }[entry.usedCodec] || entry.usedCodec) + '）';
        }
        setTaskNote(task, 'warn', '高清（DASH）' + entry.qualityName +
          (entry.quality < qn ? (loginExpiredHint() ? '，登录已过期（Cookie 失效），已按未登录环境降级' : '，当前账号该清晰度受限') : '') +
          codecTip + (clip ? '，片段 ' + clipInput.value : ''));
        setTaskStatus(task, 'running', '高清下载中（' + threads + ' 线程，视频流 + 音频流）…');
        task.token = 'mux' + task.id;
        // 多线程并发下载视频流 + 音频流（主进程分段），支持中途取消
        task.cancelFn = function () {
          task.cancelled = true;
          if (window.biliAPI && window.biliAPI.muxCancel) window.biliAPI.muxCancel(task.token);
        };
        task._resumeMeta = { key: filename, kind: 'mux', videoUrls: entry.videoUrls, audioUrls: entry.audioUrls,
          filename: filename, threads: threads, format: fmt, start: clip ? clip.start : null, end: clip ? clip.end : null,
          name: task.name, badge: task.badge, type: task.type, settings: Object.assign({}, task.settings), resumeDirs: task.resumeDirs,
          source: resumeSource(task.source), time: Date.now() };
        if (IS_ANDROID && window.biliAPI && window.biliAPI.muxDASH) {
          androidMuxDownload(task, entry, filename, fmt);
          return;
        }
        window.biliAPI.muxDownload({
          token: task.token,
          videoUrl: entry.videoUrl,
          videoUrls: entry.videoUrls,
          audioUrl: entry.audioUrl,
          audioUrls: entry.audioUrls,
          filename: filename,
          threads: threads,
          format: fmt,
          start: clip ? clip.start : null,
          end: clip ? clip.end : null,
          persistParts: true,
          resumeDirs: task.resumeDirs
        }).then(function (res) {
          if (task.cancelled) throw new Error('已取消');
          if (!res || !res.ok) throw new Error((res && res.error) || '合并失败');
          filename = res.filename || filename;
          task.path = res.path;
          setTaskStatus(task, 'done', T('done'));
          setTaskNote(task, 'ok', '已保存：' + filename + '（' + fmtSize(res.size) + '）');
          showToast('✅ 下载完成：' + filename, 'ok');
          addHistoryRecord({ filename: filename, path: res.path, size: res.size, type: 'video', quality: entry.qualityName });
          clearResumeState(task);
          downloadExtras(task, filename, page2);
        }).catch(function (err) {
          handleTaskError(task, err);
        });
      }).catch(function (err) {
        if (task.cancelled) { setTaskStatus(task, 'cancelled', T('cancelled')); return; }
        // 高清接口被风控或只返回 HTML5 直链时，不要停在失败；自动降级到兼容 MP4 直链。
        if (!task._durlFallback && /DASH|412|风控|403|高清/i.test(err && err.message || '')) {
          task._durlFallback = true;
          setTaskNote(task, 'warn', '高清通道不可用，已回退兼容 MP4 直链');
          return downloadVideoDurl(task, '高清通道不可用，已回退兼容 MP4 直链');
        }
        handleTaskError(task, err);
      });
      // 上面的 dashPromise 链已是 return，这里没有后续语句；旧版留着一条不可达的 return
    }
    // 无 ffmpeg 环境（Android/网页）：回落 durl 直链流程
    return downloadVideoDurl(task);
  }

  /** 兼容 MP4 直链下载：DASH/原生合并不可用时的兜底，保证仍能保存视频 */
  function downloadVideoDurl(task, fallbackReason) {
    var current = task.source;
    // 格式错误要在这里就失败，不能默默下全片；能解析时也得告诉用户这条通道裁不了片段
    var clipWanted = prepareClip(task, current);
    var clipNote = clipWanted ? '（MP4 直链通道不支持片段裁剪，本次为完整视频）' : '';
    var qn = task.settings.qn;
    var threads = task.settings.threads;
    if (fallbackReason) setTaskNote(task, 'warn', fallbackReason);
    var cacheKey = dlCacheKey(current.bvid, current.cid, 16, qn);
    // Android 直链通常有时效，且原生下载失败后不会自动换新地址；每次重新获取，避免复用过期缓存导致 403/下载为空
    var cached = IS_ANDROID ? null : getDlCache(cacheKey);

    var durlPromise;
    if (cached && cached.url) {
      setTaskNote(task, 'warn', '使用缓存的下载地址（' + cached.qualityName + '，' + new Date(cached.t).toLocaleTimeString() + ' 获取）');
      cached.urls = cdnRank(cached.urls || [cached.url]);
      cached.url = cached.urls[0];
      durlPromise = Promise.resolve(cached);
    } else {
      setTaskStatus(task, 'running', '正在获取下载地址…');
      durlPromise = fetchPlayurl(16, qn, current).then(function (data) {
        if (task.cancelled) throw new Error('已取消');
        if (data && data.quality && qn && data.quality < qn) {
          setTaskNote(task, 'warn', (loginExpiredHint() || '当前账号该清晰度受限（未登录或非会员）') +
            '，B 站实际返回 ' + qnName(data.quality) + '，已自动降级');
        }
        if (data.durl && data.durl.length) return data;
        // 降级 fnval=1 兼容格式
        return fetchPlayurl(1, qn, current).then(function (d2) {
          if (task.cancelled) throw new Error('已取消');
          if (!(d2.durl && d2.durl.length)) throw new Error('该清晰度暂无可直接下载的 MP4 流，请尝试其他清晰度或使用音频下载');
          d2._degraded = true;
          return d2;
        });
      }).then(function (data) {
        if (task.cancelled) throw new Error('已取消');
        var durl = data.durl && data.durl.length ? data.durl : null;
        var url = durl[0].url || (durl[0].backup_url && durl[0].backup_url[0]);
        if (!url) throw new Error('视频流地址为空');
        var urls = [url];
        if (durl[0].backup_url && durl[0].backup_url.length) {
          durl[0].backup_url.forEach(function (b) { if (b && urls.indexOf(b) < 0) urls.push(b); });
        }
        urls = cdnRank(urls);
        url = urls[0];
        var entry = {
          url: url,
          urls: urls,
          size: durl[0].size || 0,
          quality: data.quality || 0,
          qualityName: qnName(data.quality || 0) || ('档位 ' + (data.quality || 0)),
          degraded: !!data._degraded,
          deadline: Number(data.deadline) || 0,
          t: Date.now()
        };
        setDlCache(cacheKey, entry);
        return entry;
      });
    }

    return durlPromise.then(function (entry) {
      if (task.cancelled) throw new Error('已取消');
      var gotName = entry.qualityName;
      var got = entry.quality || 0;
      setTaskNote(task, 'warn', '服务端实际返回：' + gotName + (got < qn ? (loginExpiredHint() ? '（登录已过期，已降级）' : '（未登录环境清晰度受限）') : '') + (entry.degraded ? '（已自动切换兼容格式）' : '') + clipNote);
      var page2 = current.pages && current.pages[current.pageIndex];
      var part = task._part != null ? task._part : (page2 && current.pages.length > 1 ? ' [P' + page2.page + ']' : '');
      var filename = safeName(current.title) + part + '_' + gotName + '.mp4';
      var url = entry.url;
      if (IS_ANDROID && window.biliAPI && window.biliAPI.download) {
        // Android：原生流式下载直链（带 Referer/身份，绕开大文件 blob 内存限制）
        setTaskStatus(task, 'running', '开始下载（原生流式）…');
        androidDownload(entry.urls || url, filename, task, { type: 'video', quality: gotName });
        return;
      }
      if (window.biliAPI && window.biliAPI.streamDownload) {
        return clientStreamDownload(task, entry.urls || [entry.url], filename, { type: 'video', quality: gotName }).then(function () {
          if (task.status === 'done') downloadExtras(task, task.savedFilename || filename, page2);
        });
      }
      setTaskStatus(task, 'running', threads + ' 线程下载中（CDN 轮换）');
      var dl = fetchStream(entry.urls || url, function (frac) {
        setTaskProgress(task, frac, threads + ' 线程下载中 ' + (frac * 100).toFixed(1) + '%');
      }, threads, function () { return task.cancelled; });
      task.cancelFn = dl.cancel;
      return dl.promise.then(function (res) {
        if (task.cancelled) throw new Error('已取消');
        setTaskStatus(task, 'done', '下载完成，正在保存…');
        saveBlob(res.blob, filename, task, { type: 'video', quality: gotName });
        setTaskStatus(task, 'done', T('done'));
        setTaskNote(task, 'ok', '已保存：' + filename + '（' + (res.total / 1048576).toFixed(1) + ' MB）');
        showToast('✅ 下载完成：' + filename, 'ok');
        downloadExtras(task, filename, page2);
      });
    }).catch(function (err) {
      handleTaskError(task, err);
    });
  }

  /* ---------- v1.2：附带弹幕 / 字幕下载（功能4） ---------- */
  function fetchSubtitleUrl(current) {
    // 通过代理请求 x/player/v2 取字幕地址（可选；失败返回 null）
    if (!current || !current.bvid || !current.cid) return Promise.resolve(null);
    var params = { bvid: current.bvid, cid: current.cid };
    if (current.epId) params.ep_id = current.epId;   // 番剧字幕要 ep_id 才能按剧集权限返回
    return wbiSign(params).then(function (signed) {
      var q = Object.keys(signed).map(function (k) { return k + '=' + encodeURIComponent(signed[k]); }).join('&');
      return apiGet('https://api.bilibili.com/x/player/v2?' + q).then(function (j) {
        var subs = (j && j.subtitle && j.subtitle.subtitles) || [];
        if (!subs.length || !subs[0].subtitle_url) return null;
        var subUrl = subs[0].subtitle_url;
        if (subUrl.indexOf('//') === 0) subUrl = 'https:' + subUrl;
        return subUrl;
      }).catch(function () { return null; });
    }).catch(function () { return Promise.resolve(null); });
  }
  function downloadExtras(task, filename, page) {
    var current = task.source;
    if (!window.biliAPI || !window.biliAPI.fetchDanmaku) return;
    var wantDm = task.settings.danmaku;
    var wantSub = task.settings.subtitle;
    if (!wantDm && !wantSub) return;
    var base = String(filename).replace(/\.[^.]+$/, '');
    var cid = (page && page.cid) ? page.cid : (current ? current.cid : 0);
    if (!cid) return;
    setTaskNote(task, 'warn', '正在下载附带弹幕 / 字幕…');
    var subUrlPromise = wantSub ? fetchSubtitleUrl(current) : Promise.resolve(null);
    subUrlPromise.then(function (subUrl) {
      return window.biliAPI.fetchDanmaku({ cid: cid, filename: base, subUrl: subUrl, danmaku: wantDm });
    }).then(function (r) {
      if (r && r.ok) {
        var parts = [];
        if (r.danmaku) parts.push('弹幕');
        if (r.srt) parts.push('字幕');
        var warns = [];
        if (wantDm && !r.danmaku) warns.push('弹幕未保存' + (r.danmakuError ? '（' + r.danmakuError + '）' : ''));
        if (wantSub && !r.srt) warns.push('字幕未保存' + (r.subtitleError ? '（' + r.subtitleError + '）' : '（未找到可用字幕）'));
        if (warns.length) {
          setTaskNote(task, 'warn', (parts.length ? '已附带下载：' + parts.join('、') + '；' : '') + warns.join('；'));
        } else if (parts.length) {
          setTaskNote(task, 'ok', '已附带下载：' + parts.join('、'));
        }
      } else if (r && r.error) {
        setTaskNote(task, 'warn', '附带下载失败：' + r.error);
      }
    }).catch(function (e) {
      setTaskNote(task, 'warn', '附带下载失败：' + (e && e.message ? e.message : '未知错误'));
    });
  }

  function downloadAudio(task) {
    var src = task.source;
    if (task.cancelled) return;
    // 合集等来源可能缺失 cid：音频下载前兜底补全
    var ensure = src.cid ? Promise.resolve() : viewByVideo({ bvid: src.bvid, aid: src.aid }).then(function (d) {
      if (!d || !d.cid) throw new Error('未获取到该视频信息');
      src.cid = d.cid;
      if (d.aid) src.aid = d.aid;
    });
    return ensure.catch(function (e) {
      if (task.cancelled) { setTaskStatus(task, 'cancelled', T('cancelled')); setTaskNote(task, 'warn', T('taskCancelled')); return; }
      setTaskStatus(task, 'error', '获取视频信息失败');
      setTaskNote(task, 'fail', e && e.message ? e.message : '未知错误');
      throw e;
    }).then(function () {
      if (task.cancelled) { setTaskStatus(task, 'cancelled', T('cancelled')); return; }
      return downloadAudioInner(task);
    });
  }
  function downloadAudioInner(task) {
    var current = task.source;
    if (task.cancelled) return;
    // 音频模式没有裁剪能力：格式错要报错，格式对也要说明「这次是完整音频」
    var audioClip = prepareClip(task, current);
    var audioClipNote = audioClip ? '（音频模式不支持片段裁剪，本次为完整音频）' : '';
    var fmt = task.settings.af;        // m4a（默认原版）/ mp3（转码）
    var aq = task.settings.aq;
    var threads = task.settings.threads;
    setTaskStatus(task, 'running', '正在获取音频流…');
    setTaskNote(task, '', '');

    var cacheKey = dlCacheKey(current.bvid, current.cid, 4048, 0);
    var cached = getDlCache(cacheKey);

    var audioPromise;
    if (cached && cached.url) {
      setTaskNote(task, 'warn', '使用缓存的下载地址（' + cached.bandwidthName + '，' + new Date(cached.t).toLocaleTimeString() + ' 获取）');
      audioPromise = Promise.resolve(cached);
    } else {
      setTaskStatus(task, 'running', '正在获取下载地址…');
      audioPromise = fetchPlayurl(4048, task.settings.qn, current).then(function (data) {
        var dash = data.dash;
        var audio = dash && dash.audio && dash.audio.length ? dash.audio : null;
        if (!audio) throw new Error('未获取到音频流（该视频可能无 DASH 音频）');
        var best = audio[0];
        for (var i = 1; i < audio.length; i++) {
          if ((audio[i].bandwidth || 0) > (best.bandwidth || 0)) best = audio[i];
        }
        var url = best.baseUrl || (best.base_url) || (best.backupUrl && best.backupUrl[0]);
        if (!url) throw new Error('音频流地址为空');
        var urls = [url];
        if (best.backupUrl && best.backupUrl.length) {
          best.backupUrl.forEach(function (b) { if (b && urls.indexOf(b) < 0) urls.push(b); });
        }
        var entry = {
          url: url,
          urls: urls,
          size: 0,
          bandwidth: best.bandwidth || 0,
          bandwidthName: ((best.bandwidth || 0) / 1000 | 0) + 'k',
          deadline: Number(data.deadline) || 0,
          t: Date.now()
        };
        setDlCache(cacheKey, entry);
        return entry;
      });
    }

    return audioPromise.then(function (entry) {
      if (task.cancelled) throw new Error('已取消');
      var url = entry.url;
      var page = current.pages && current.pages[current.pageIndex];
      var part = task._part != null ? task._part : (page && current.pages.length > 1 ? ' [P' + page.page + ']' : '');
      var baseName = safeName(current.title) + part;

      if (fmt === 'm4a') {
        var filenameM4a = baseName + '_' + entry.bandwidthName + '.m4a';
        if (IS_ANDROID && window.biliAPI && window.biliAPI.download) {
          setTaskStatus(task, 'running', '开始下载（原生流式）…');
          androidDownload(entry.urls || url, filenameM4a, task, { type: 'audio', quality: entry.bandwidthName });
          return;
        }
        if (window.biliAPI && window.biliAPI.streamDownload) {
          return clientStreamDownload(task, entry.urls || [url], filenameM4a, { type: 'audio', quality: entry.bandwidthName });
        }
        setTaskStatus(task, 'running', threads + ' 线程下载中（CDN 轮换）');
        var dl1 = fetchStream(entry.urls || url, function (frac) {
          setTaskProgress(task, frac, threads + ' 线程下载中 ' + (frac * 100).toFixed(1) + '%');
        }, threads, function () { return task.cancelled; });
        task.cancelFn = dl1.cancel;
        return dl1.promise.then(function (res) {
          if (task.cancelled) throw new Error('已取消');
          setTaskStatus(task, 'done', '下载完成，正在保存…');
          saveBlob(res.blob, filenameM4a, task, { type: 'audio', quality: entry.bandwidthName });
          setTaskStatus(task, 'done', T('done'));
          setTaskNote(task, 'ok', '已保存 M4A 音频：' + filenameM4a + '（' + (res.total / 1048576).toFixed(1) + ' MB）' + audioClipNote);
          showToast('✅ 音频下载完成：' + filenameM4a, 'ok');
        });
      }

      // MP3：下载 → 解码 → lamejs 转码
      setTaskStatus(task, 'running', threads + ' 线程下载音频源');
      var dl2 = fetchStream(entry.urls || url, function (frac) {
        setTaskProgress(task, frac * 0.55, threads + ' 线程下载音频源 ' + (frac * 100).toFixed(1) + '%');
      }, threads, function () { return task.cancelled; });
      task.cancelFn = dl2.cancel;
      return dl2.promise.then(function (res) {
        if (task.cancelled) throw new Error('已取消');
        setTaskProgress(task, 0.57, '正在解码音频…');
        var ctx = getAudioCtx();
        if (!ctx) throw new Error('当前浏览器不支持 Web Audio 解码');
        return decodeAudio(ctx, res.blob).then(function (buffer) {
          if (task.cancelled) throw new Error('已取消');
          setTaskProgress(task, 0.61, '正在转码 MP3（' + aq + ' Kbps）…');
          return encodeMp3(buffer, aq, function (frac) {
            setTaskProgress(task, 0.61 + frac * 0.38, '转码中 ' + (frac * 100).toFixed(0) + '%');
          }, function () { return task.cancelled; }).then(function (mp3blob) {
            if (ctx.close) { try { ctx.close(); } catch (e) { } }
            if (task.cancelled) throw new Error('已取消');
            var filename = baseName + '_' + aq + 'k.mp3';
            if (IS_ANDROID && window.biliAPI && window.biliAPI.saveStart) {
              setTaskProgress(task, 1, '转码完成，正在保存…');
              androidSaveBlob(mp3blob, filename, task, 0.99, { type: 'audio', quality: aq + 'k' });
              return;
            }
            setTaskProgress(task, 1, '转码完成，正在保存…');
            saveBlob(mp3blob, filename, task, { type: 'audio', quality: aq + 'k' });
            setTaskStatus(task, 'done', T('done'));
            setTaskNote(task, 'ok', '已保存 MP3：' + filename + audioClipNote);
            showToast('✅ MP3 转码完成：' + filename, 'ok');
          });
        });
      });
    }).catch(function (err) {
      handleTaskError(task, err);
    });
  }

  /* ---------- v1.2：片段解析（功能15） ---------- */
  function parseClip(raw) {
    if (!raw || !String(raw).trim()) return null;
    var toSec = function (s) {
      var t = String(s).trim().split(':');
      if (t.length === 3) return Number(t[0]) * 3600 + Number(t[1]) * 60 + Number(t[2]);
      if (t.length === 2) return Number(t[0]) * 60 + Number(t[1]);
      return Number(t[0]) || 0;
    };
    var m = String(raw).match(/([\d:]+)\s*[-–~至]\s*([\d:]+)/);
    if (!m) return null;
    var start = toSec(m[1]);
    var end = toSec(m[2]);
    if (isNaN(start) || isNaN(end) || end <= start) return null;
    return { start: start, end: end };
  }

  /** 校验并修正「只下片段」：填了片段却解析不出来时直接报错。
   *  以前解析失败会静默下载完整视频——用户要 30 秒，拿到的是 1 小时全片，还显示成功。 */
  function prepareClip(task, media) {
    var raw = String((task.settings && task.settings.clip) || '').trim();
    if (!raw) return null;
    var clip = parseClip(raw);
    if (!clip) {
      throw new Error('片段格式无法识别：「' + raw + '」。请填写 00:30-01:20 这样的起止时间，且结束要晚于开始');
    }
    var dur = Number(media && media.duration) || 0;
    if (dur > 0) {
      if (clip.start >= dur) {
        throw new Error('片段起点 ' + fmtDur(clip.start) + ' 超过视频时长 ' + fmtDur(dur) + '，请调整后再下载');
      }
      if (clip.end > dur) return { start: clip.start, end: Math.floor(dur), clamped: true };
    }
    return clip;
  }

  /** 把落盘类系统错误翻译成用户能照着做的动作。
   *  以前磁盘满 / 路径过长 / 无写权限都只显示原始 errno 文案，用户看不出该干什么。 */
  function translateSaveError(msg) {
    var text = String(msg || '');
    if (/ENOSPC|no space left on device/i.test(text)) {
      return '磁盘空间不足，文件没能保存。请清理下载目录所在的磁盘后点「重试」，已下载的分片会接着用。';
    }
    if (/ENAMETOOLONG|name too long|文件名或扩展名太长/i.test(text)) {
      return '保存路径太长，Windows 无法创建这个文件。请把下载目录换成层级更浅的位置（例如 D:\\下载），然后重试。';
    }
    if (/EACCES|EPERM|permission denied|operation not permitted/i.test(text)) {
      return '没有写入权限：目标文件夹受保护，或文件正被其他程序占用。请关闭占用该文件的播放器/杀毒软件，或换一个下载目录后重试。';
    }
    if (/EBUSY/i.test(text)) {
      return '文件正被其他程序占用，暂时无法写入。请关闭正在播放该文件的程序后点「重试」。';
    }
    return '';
  }
  function handleTaskError(task, err) {
    console.warn('[哔哩下载器] 任务失败：', err);
    if (task.cancelled) { setTaskStatus(task, 'cancelled', T('cancelled')); return; }
    var msg = err && err.message ? err.message : '下载失败';
    if (/412|访问过于频繁|风控/i.test(msg)) {
      if (!task._autoRetried) {
        task._autoRetried = true;
        var waitSec = 8;
        setTaskStatus(task, 'queued', '风控冷却中');
        setTaskNote(task, 'warn', 'B 站要求冷却，' + waitSec + ' 秒后自动重试一次…');
        showToast('B 站风控冷却中，' + waitSec + ' 秒后自动重试', 'warn');
        clearTimeout(task._retryTimer);
        task._retryTimer = setTimeout(function () {
          if (task.cancelled) return;
          task._retryTimer = null;
          runTaskByType(task);
        }, waitSec * 1000);
        return;
      }
      msg = 'B 站风控拦截了本次请求（HTTP 412）。已自动重试 1 次仍未通过，请等待 1~2 分钟后再点「重试」，或先登录账号再下载。';
    } else if (/已取消|abort|AbortError/i.test(msg)) {
      // 取消后若被后续流程覆盖为 running，恢复为"已取消"状态
      if (task.status === 'running' || task.status === 'error') {
        setTaskStatus(task, 'cancelled', '已取消');
        setTaskNote(task, 'warn', '任务已取消');
      }
      showToast('已取消下载', 'warn');
      return;
    } else {
      var saveHint = translateSaveError(msg);
      if (saveHint) msg = saveHint;
    }
    setTaskStatus(task, 'error', '失败');
    setTaskNote(task, 'fail', msg);
    showToast('❌ ' + msg, 'fail');
  }

  /* ---------- 设置：一键修复 ---------- */
  function appendFixLog(text) {
    fixLogs.hidden = false;
    var div = document.createElement('div');
    div.textContent = text;
    fixLogs.appendChild(div);
    fixLogs.scrollTop = fixLogs.scrollHeight;
  }
  function clearFixLogs() {
    fixLogs.innerHTML = '';
    fixLogs.hidden = true;
  }

  function fixProxy() {
    if (fixBtn.disabled) return;
    fixBtn.disabled = true;
    clearFixLogs();
    appendFixLog('开始一键修复…');
    fixBtn.textContent = '修复中…';

    fetch(proxyBase() + '/fix', { method: 'POST', credentials: 'omit' })
      .then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); })
      .then(function (res) {
        var logs = res.j && res.j.logs ? res.j.logs : [];
        logs.forEach(appendFixLog);
        if (res.status !== 200 || !res.j || !res.j.ok) {
          throw new Error(res.j && res.j.error ? res.j.error : '修复失败');
        }
        appendFixLog('✅ 修复完成，正在重新检测代理…');
        return checkProxy();
      })
      .catch(function (err) {
        // 代理本身不可达：客户端版走 IPC 重启内置代理
        if (window.biliAPI && window.biliAPI.restartProxy) {
          appendFixLog('本地代理无响应，尝试通过客户端重启内置代理…');
          return window.biliAPI.restartProxy().then(function (r2) {
            if (r2 && r2.ok) {
              appendFixLog('✅ 已重启内置代理（端口 ' + r2.port + '）');
              return checkProxy();
            }
            throw new Error(r2 && r2.error ? r2.error : '重启失败');
          });
        }
        throw err;
      })
      .catch(function (err2) {
        appendFixLog('❌ 修复失败：' + (err2 && err2.message ? err2.message : '未知错误'));
        if (!window.biliAPI) {
          appendFixLog('（网页版）请确认已运行 start-server.bat 且端口未被占用。');
        }
        updateProxyUi(false);
      })
      .then(function () {
        fixBtn.disabled = false;
        fixBtn.textContent = '🔧 一键修复（无法获取代理时）';
      });
  }

  /* ---------- 设置：登录 ---------- */
  /* ---------- 登录状态 ---------- */
  var currentUid = null;   // 当前登录 UID（用于下载地址缓存隔离）
  var loginLogged = false; // 已登录标志（uid 可能为空时的兜底指纹）

  var lastLoginInfo = null;
  // 登录 Cookie 还在、但已被判定失效：降级原因要说清是「登录过期」，而不是笼统的「未登录或非会员」
  function loginExpiredHint() {
    return (lastLoginInfo && lastLoginInfo.logged && lastLoginInfo.expired)
      ? '登录已过期（Cookie 失效），已按未登录环境处理，请到设置重新登录'
      : '';
  }
  function renderLoginState(info) {
    lastLoginInfo = info || {};
    var logged = !!(info && info.logged);
    // SESSDATA 存在但 nav 判定未登录：Cookie 已过期，界面不能继续显示「已登录」
    var expired = logged && !!(info && info.expired);
    loginLogged = logged && !expired;
    var uid = info && info.uid ? String(info.uid) : '';
    if (currentUid !== null && uid !== currentUid) {
      // 登录 / 退出切换：清空下载地址缓存，避免复用旧账号（或未登录）的低清直链
      clearDlCache();
      updateDlCacheCount();
      // 已解析过视频时，清晰度列表是按旧账号探出来的：立即重探，否则扫码登录后
      // 下拉里仍然是匿名档位，用户看不到刚解锁的 1080P / 高码率
      if (current && current.episodes && current.pageIndex >= 0 && current.episodes[current.pageIndex]) {
        probeAcceptQuality().then(function () { fillQnOptions(); if (pgcPage && !pgcPage.hidden) fillPgcQuality(); }).catch(function () { });
      }
    }
    currentUid = uid;
    // SESSDATA 到期时间：临近 7 天提前提醒，避免某天下载突然只剩 480P 才发现登录没了
    var expiresAt = info && info.expiresAt ? Number(info.expiresAt) : 0;
    var daysLeft = expiresAt ? Math.ceil((expiresAt - Date.now()) / 86400e3) : 0;
    var expiring = logged && !expired && daysLeft > 0 && daysLeft <= 7;
    if (loginStateEl) {
      loginStateEl.textContent = expired
        ? T('loginExpired', info.uid || '')
        : expiring ? T('loginExpiring', daysLeft, info.uid || '')
        : logged ? T('loginOn', info.uid || '') : T('loginOff');
      loginStateEl.className = 'login-state' + (logged && !expired ? ' logged' : '');
      // 探测失败（离线）时不谎称「已验证」：悬停给出真实说明
      loginStateEl.title = (logged && !expired && info && info.verified === false)
        ? '上次登录态校验未能连接 B 站，显示的是本地缓存的判断'
        : '';
    }
    if (loginBadge) {
      loginBadge.textContent = expired ? T('badgeExpired') : logged ? T('badgeOn') : T('badgeOff');
      loginBadge.className = 'login-badge' + (logged && !expired ? ' on' : '');
    }
    if (loginBtn) loginBtn.hidden = logged && !expired;
    if (logoutBtn) logoutBtn.hidden = !logged;
    if (cookieRow && !window.biliAPI) cookieRow.hidden = false;
  }

  var lastForcedProbeAt = 0;
  // 遇到 -101 时调用：同一分钟内只强制探测一次，避免翻页/批量下载时打一串请求
  function markLoginExpired() {
    if (Date.now() - lastForcedProbeAt < 60e3) return;
    lastForcedProbeAt = Date.now();
    refreshLoginState(true);
  }

  function refreshLoginState(force) {
    var q;
    if (window.biliAPI && (window.biliAPI.loginProbe || window.biliAPI.loginState)) {
      var call = force && window.biliAPI.loginProbe ? window.biliAPI.loginProbe : window.biliAPI.loginState;
      q = call.call(window.biliAPI).catch(function () { return null; });
    } else {
      q = fetch(proxyBase() + '/login-cookies', { credentials: 'omit' })
        .then(function (r) { return r.json(); })
        .then(function (j) { return j.login; })
        .catch(function () { return null; });
    }
    return q.then(renderLoginState);
  }

  function doLogin() {
    if (IS_ANDROID && window.biliAPI && window.biliAPI.openBiliLogin) {
      // 手机端：直接跳转哔哩哔哩登录页授权，登录成功自动保存 Cookie 并返回本软件
      if (loginBtn.disabled) return;
      loginBtn.disabled = true;
      loginNote.textContent = '正在联动哔哩哔哩授权：请在哔哩哔哩 App（或网页扫码）完成登录授权，完成后将自动返回本软件并解锁更高清晰度…';
      window.biliAPI.openBiliLogin();
      // 页面已跳转，登录态由原生检测 SESSDATA 后回跳刷新
      setTimeout(function () { loginBtn.disabled = false; }, 120000);
      return;
    }
    if (window.biliAPI && window.biliAPI.login) {
      if (loginBtn.disabled) return;
      loginBtn.disabled = true;
      loginNote.textContent = '正在打开登录窗口，请在弹出的窗口中扫码或账号登录…';
      window.biliAPI.login().then(function (res) {
        loginBtn.disabled = false;
        if (res && res.ok) {
          loginNote.className = 'set-note';
          loginNote.textContent = '✅ 登录成功（UID ' + res.uid + '），清晰度列表已刷新，重新选择档位即可下载';
          refreshLoginState();
        } else {
          loginNote.className = 'set-note';
          loginNote.textContent = (res && res.error ? res.error : '登录未完成') + '，可重试';
        }
      }).catch(function (e) {
        loginBtn.disabled = false;
        loginNote.textContent = '登录失败：' + (e && e.message ? e.message : '未知错误');
      });
    } else {
      // 网页版 / Android：提示粘贴 Cookie
      loginNote.textContent = IS_ANDROID
        ? 'Android 版请在手机浏览器登录 B 站后，复制 Cookie（需含 SESSDATA）粘贴到上方输入框并保存，可解锁更高清晰度'
        : '网页版请在浏览器登录 B 站后，从开发者工具复制 Cookie（需含 SESSDATA）粘贴到上方输入框并保存';
      cookieRow.hidden = false;
    }
  }

  function doLogout() {
    var q;
    if (IS_ANDROID && window.biliAPI && window.biliAPI.clearCookies) {
      window.biliAPI.clearCookies();
      q = Promise.resolve({ ok: true });
    } else if (window.biliAPI && window.biliAPI.logout) {
      q = window.biliAPI.logout();
    } else {
      q = fetch(proxyBase() + '/login-logout', { credentials: 'omit' }).then(function () { return { ok: true }; });
    }
    q.then(function () {
      loginNote.textContent = '已退出登录';
      refreshLoginState();
    }).catch(function () { loginNote.textContent = '退出失败'; });
  }

  function saveCookiesFromInput() {
    var raw = cookieInput.value.trim();
    var map = {};
    raw.split(/[;\n]/).forEach(function (seg) {
      var i = seg.indexOf('=');
      if (i > 0) {
        var k = seg.slice(0, i).trim();
        var v = seg.slice(i + 1).trim();
        if (k) map[k] = v;
      }
    });
    if (!map.SESSDATA) {
      loginNote.textContent = 'Cookie 中未找到 SESSDATA，请复制完整 Cookie（含 SESSDATA=…）';
      return;
    }
    if (IS_ANDROID && window.biliAPI && window.biliAPI.setCookies) {
      // Android：拦截层无法读取 POST body，改用原生桥直存
      try {
        window.biliAPI.setCookies(JSON.stringify(map));
        loginNote.textContent = '✅ 已保存登录 Cookie，可解锁更高清晰度';
        refreshLoginState();
      } catch (e) {
        loginNote.textContent = '保存失败：' + (e && e.message ? e.message : '未知错误');
      }
      return;
    }
    fetch(proxyBase() + '/login-cookies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cookies: map }),
      credentials: 'omit'
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) {
        loginNote.textContent = '✅ 已保存登录 Cookie，可解锁更高清晰度；旧下载地址缓存已清除';
        refreshLoginState();
      } else {
        loginNote.textContent = '保存失败';
      }
    }).catch(function () { loginNote.textContent = '代理未连接，无法保存 Cookie'; });
  }

  /* ---------- 事件绑定 ---------- */
  /* v1.5：快捷键——Ctrl+D 下载；全局 Ctrl+V 粘贴 B 站链接自动解析 */
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key && e.key.toLowerCase() === 'd') {
      var db = $('dl-btn');
      if (db && !db.disabled) { e.preventDefault(); db.click(); }
    }
  });
  document.addEventListener('paste', function (e) {
    if (document.activeElement === inputEl) return;
    var txt = (e.clipboardData && e.clipboardData.getData) ? e.clipboardData.getData('text/plain') : '';
    if (!txt) return;
    if (/bilibili\.com|b23\.tv|BV[0-9A-Za-z]{10}|av\d+|ss\d+|ep\d+/i.test(txt)) {
      e.preventDefault();
      inputEl.value = txt.trim();
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      showToast('已粘贴链接并开始解析', 'ok');
    }
  });
  inputEl.addEventListener('input', function () {
    var v = inputEl.value.trim();
    clearBtn.hidden = !v;
    // 手动输入不再自动解析：仅清空输入框显隐；点击搜索 / 回车 / 粘贴时才触发加载
    if (v.length < 4) {
      setFinderState('');
      setStatus('', '');
      resultEl.hidden = true;
      current = null;
    }
  });
  inputEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && inputEl.value.trim()) {
      var v = inputEl.value.trim();
      // 链接形态 → 解析；关键词 → 直接搜索（修复关键词回车无响应）
      if (/^(https?:)?\/\//i.test(v) || /^BV[0-9A-Za-z]{10}/i.test(v) || /^(av|ss|ep)\d+/i.test(v) || /space\.bilibili\.com/i.test(v)) {
        startParse(v);
      } else {
        doSearch(v);
      }
    }
  });
  clearBtn.addEventListener('click', function () {
    inputEl.value = '';
    clearBtn.hidden = true;
    setFinderState('');
    setStatus('', '');
    resultEl.hidden = true;
    current = null;
    updateDlSize();
    inputEl.focus();
  });

  typeSeg.addEventListener('click', function (e) {
    var btn = e.target.closest('.seg-btn');
    if (!btn) return;
    typeSeg.querySelectorAll('.seg-btn').forEach(function (b) {
      b.classList.toggle('active', b === btn);
      b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
    });
    var type = btn.dataset.type;
    optVideo.hidden = type !== 'video';
    optEnc.hidden = type !== 'video' || IS_ANDROID;
    optAudio.hidden = type !== 'audio';
    optAq.hidden = !(type === 'audio' && afSelect.value === 'mp3');
    ['opt-format', 'opt-clip', 'opt-extra'].forEach(function (id) { var element = $(id); if (element) element.hidden = type !== 'video' || IS_ANDROID; });
    updatePgcSize();
    updateDlSize();
  });
  afSelect.addEventListener('change', function () {
    optAq.hidden = afSelect.value !== 'mp3';
    savePref('af', afSelect.value);
    updateDlSize();
  });
  // v1.10.4：下载偏好跨重启保留。旧版只记主题 / 语言 / 限速 / 格式 / 并发，清晰度、编码、
  // 音频格式与线程数每次重启都回到默认，用户设好的 4K + 16 线程等于白设。
  var PREF_KEYS = { qn: 'bili_qn', enc: 'bili_enc', af: 'bili_af', aq: 'bili_aq', threads: 'bili_threads' };
  function savePref(key, value) {
    try { localStorage.setItem(PREF_KEYS[key] || ('bili_' + key), String(value)); } catch (e) { }
  }
  function readPref(key) {
    try { return localStorage.getItem(PREF_KEYS[key] || ('bili_' + key)) || ''; } catch (e) { return ''; }
  }
  function setSelectValue(sel, value) {
    if (!sel || value === undefined || value === null || value === '') return false;
    var has = Array.prototype.some.call(sel.options, function (o) { return o.value === String(value); });
    if (!has) return false;
    sel.value = String(value);
    return true;
  }
  function restoreDownloadPrefs() {
    try {
      setSelectValue(encSelect, readPref('enc'));
      if (setSelectValue(afSelect, readPref('af')) && optAq) optAq.hidden = afSelect.value !== 'mp3';
      setSelectValue(aqSelect, readPref('aq'));
      setSelectValue(threadSelect, readPref('threads'));
      updateDlSize();
    } catch (e) { }
  }
  if (qnSelect) qnSelect.addEventListener('change', function () { savePref('qn', qnSelect.value); updateDlSize(); });
  if (encSelect) encSelect.addEventListener('change', function () { savePref('enc', encSelect.value); });
  if (threadSelect) threadSelect.addEventListener('change', function () { savePref('threads', threadSelect.value); });
  if (aqSelect) aqSelect.addEventListener('change', function () { savePref('aq', aqSelect.value); updateDlSize(); });
  if (IS_ANDROID && optEnc) optEnc.hidden = true;

  var QNS = [[120, '4K 超清'], [112, '1080P 高码率'], [80, '1080P 高清'], [64, '720P 高清'], [32, '480P 清晰'], [16, '360P 流畅']];
  // PGC 专属扩展档：HDR / 60 帧只在番剧 / 电影页展示
  var PGC_QNS = [[125, '真彩 HDR'], [120, '4K 超清'], [116, '1080P 60帧'], [112, '1080P 高码率'], [80, '1080P 高清'], [74, '720P 60帧'], [64, '720P 高清'], [32, '480P 清晰'], [16, '360P 流畅']];
  // 清晰度文案随界面语言走：上面两张表只作默认（中文）兜底，避免英文界面里一半中文一半英文
  var QN_TEXT = {
    zh: { '125': '真彩 HDR', '120': '4K 超清', '116': '1080P 60帧', '112': '1080P 高码率', '80': '1080P 高清', '74': '720P 60帧', '64': '720P 高清', '32': '480P 清晰', '16': '360P 流畅', '6': '240P 流畅' },
    en: { '125': 'HDR', '120': '4K Ultra HD', '116': '1080P 60fps', '112': '1080P High', '80': '1080P HD', '74': '720P 60fps', '64': '720P HD', '32': '480P', '16': '360P', '6': '240P' }
  };
  function qnTextOf(qn, fallback) {
    var table = QN_TEXT[curLang] || QN_TEXT.zh;
    return table[String(qn)] || fallback;
  }
  function qnMissSuffix() {
    return curLang === 'en' ? ' (not in source)' : '（原视频无该分辨率）';
  }
  fillQnOptions();

  dlBtn.addEventListener('click', startDownload);

  /* ---------- 首次使用说明弹窗（仅首次打开显示，重点加粗） ---------- */
  (function () {
    var GUIDE_KEY = 'bili_guide_seen_v2';
    var gModal = $('guide-modal');
    var gOk = $('guide-ok');
    if (!gModal || !gOk) return;
    var seen = false;
    try { seen = localStorage.getItem(GUIDE_KEY) === '1'; } catch (e) { }
    if (seen) return;
    var gClose = $('guide-close');
    var closeGuide = function () {
      gModal.hidden = true;
      try { localStorage.setItem(GUIDE_KEY, '1'); } catch (e) { }
    };
    var show = function () {
      gModal.hidden = false;
      // 旧实现只在「显示」时写标记；现在关闭动作也写，避免关闭失败后反复弹出
      try { localStorage.setItem(GUIDE_KEY, '1'); } catch (e) { }
      if (gClose) { try { gClose.focus(); } catch (e) { } }
    };
    gOk.addEventListener('click', closeGuide);
    if (gClose) gClose.addEventListener('click', closeGuide);
    gModal.addEventListener('click', function (e) {
      if (e.target === gModal) closeGuide();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !gModal.hidden) closeGuide();
    });
    // 页面就绪后稍作延迟弹出，保证视觉醒目
    setTimeout(show, 350);
  })();

  // 设置面板
  var prevView = 'main';   // 打开面板前所在界面（main/list/batch/detail），关闭后恢复
  function capturePrevView() {
    if (pgcPage && !pgcPage.hidden) prevView = 'pgc';
    else if (mainContainer && !mainContainer.hidden) prevView = 'main';
    else if (listPanel && !listPanel.hidden) prevView = 'list';
    else if (batchPanel && !batchPanel.hidden) prevView = 'batch';
    else if (resultEl && !resultEl.hidden) prevView = 'detail';
    else prevView = 'main';
  }
  function restorePrevView() {
    if (prevView === 'pgc' && pgcPage) {
      pgcPage.hidden = false;
      document.body.classList.add('pgc-open');
      if (mainContainer) mainContainer.hidden = true;
      if (resultEl) resultEl.hidden = true;
      return;
    }
    if (prevView === 'list') {
      if (listPanel) listPanel.hidden = false;
      if (typeof renderListTable === 'function') renderListTable();
    } else if (prevView === 'batch') {
      if (batchPanel) batchPanel.hidden = false;
    } else if (prevView === 'detail') {
      if (resultEl) resultEl.hidden = false;
    } else if (mainContainer) {
      mainContainer.hidden = false;
    }
  }
  function openSettings() {
    leaveWatchForOverlay();
    capturePrevView();
    settingsPanel.hidden = false;
    settingsMask.hidden = false;
    // 互斥：关闭其他面板（队列/历史/列表/批量/详情），保证从任意界面都能稳定打开设置
    if (historyPanel) historyPanel.hidden = true;
    if (queuePanel) queuePanel.hidden = true;
    if (listPanel) listPanel.hidden = true;
    if (batchPanel) batchPanel.hidden = true;
    if (resultEl) resultEl.hidden = true;
    if (mainContainer) mainContainer.hidden = true;
    if (pgcPage) pgcPage.hidden = true;
    document.body.classList.remove('overlay-active');
    refreshLoginState();
    updateDlCacheCount();
    refreshDlDir();
    checkProxy();
  }
  function closeSettings() {
    settingsPanel.hidden = true;
    settingsMask.hidden = true;
    // 关闭设置后恢复之前所在界面（主界面搜索框 / 列表 / 详情等）
    restorePrevView();
  }
  // toggle：设置已打开时再次点击 → 收起并返回上一级
  settingsBtn.addEventListener('click', function () {
    if (settingsPanel && !settingsPanel.hidden) { closeSettings(); return; }
    openSettings();
  });
  settingsClose.addEventListener('click', closeSettings);
  settingsMask.addEventListener('click', closeSettings);

  /* ---------- v1.6.6：网络重置（被 B 站临时拉黑 / 清晰度降级时一键重置） ---------- */
  var netResetBtn = $('net-reset-btn');
  var netResetLogs = $('net-reset-logs');
  if (netResetBtn && IS_ANDROID) { netResetBtn.hidden = true; if (netResetLogs) netResetLogs.hidden = true; }
  if (netResetBtn) netResetBtn.addEventListener('click', function () {
    if (!window.biliAPI || !window.biliAPI.netReset) {
      showToast('当前环境不支持一键网络重置（仅 Windows 客户端可用）', 'warn');
      return;
    }
    if (!confirm('即将执行网络重置：刷新 DNS、释放/重新获取 IP、重置 Winsock 与 IP 堆栈。\n需管理员授权且会短暂断网，重置完成后建议重启电脑。是否继续？')) return;
    if (netResetLogs) { netResetLogs.hidden = false; netResetLogs.textContent = '正在执行网络重置，请在弹出的系统授权窗口中确认…'; }
    netResetBtn.disabled = true;
    window.biliAPI.netReset().then(function (res) {
      netResetBtn.disabled = false;
      // 逐条列出每个系统命令的真实结果：以前只要 UAC 通过就显示「已执行」，
      // 静态 IP 的网卡、被安全软件拦掉的 netsh 都会被当成成功。
      var steps = (res && res.steps) || [];
      var okCount = steps.filter(function (x) { return x.state === 'ok'; }).length;
      var lines = [];
      steps.forEach(function (x) {
        lines.push((x.state === 'ok' ? '✅ ' : x.state === 'failed' ? '❌ ' : '⏸ ') + x.label +
          (x.state === 'failed' ? '（返回码 ' + x.rc + '）' : x.state === 'missing' ? '（未执行）' : ''));
      });
      var head = res && res.ok ? '✅ ' : (okCount ? '⚠️ ' : '❌ ');
      if (netResetLogs) netResetLogs.textContent = head + ((res && res.msg) || '未知结果') +
        (steps.length ? '\n' + lines.join('\n') : '');
      showToast(res && res.ok ? '网络重置已执行，请重启电脑生效' : (okCount ? '网络重置部分完成' : '网络重置失败'), res && res.ok ? 'ok' : 'warn');
    }).catch(function (e) {
      netResetBtn.disabled = false;
      if (netResetLogs) netResetLogs.textContent = '❌ 网络重置失败：' + (e && e.message || '未知错误');
    });
  });

  /* ---------- v1.6.6：支持作者（微信 / 支付宝收款码） ---------- */
  var supportBtn = $('support-btn');
  var supportModal = $('support-modal');
  var supportClose = $('support-close');
  var qrWechat = $('qr-wechat');
  var qrAlipay = $('qr-alipay');
  if (supportBtn) supportBtn.addEventListener('click', function () {
    if (!supportModal) return;
    supportModal.hidden = false;
    document.querySelectorAll('.support-tab').forEach(function (t) {
      t.classList.toggle('active', t.getAttribute('data-pay') === 'wechat');
    });
    if (qrWechat) qrWechat.hidden = false;
    if (qrAlipay) qrAlipay.hidden = true;
  });
  if (supportClose) supportClose.addEventListener('click', function () { if (supportModal) supportModal.hidden = true; });
  if (supportModal) supportModal.addEventListener('click', function (e) { if (e.target === supportModal) supportModal.hidden = true; });
  var supportTabs = document.querySelectorAll('.support-tab');
  for (var ti = 0; ti < supportTabs.length; ti++) {
    (function (tab) {
      tab.addEventListener('click', function () {
        var pay = tab.getAttribute('data-pay');
        supportTabs.forEach(function (t) { t.classList.toggle('active', t === tab); });
        if (qrWechat) qrWechat.hidden = pay !== 'wechat';
        if (qrAlipay) qrAlipay.hidden = pay !== 'alipay';
      });
    })(supportTabs[ti]);
  }
  // ESC 关闭设置面板 / 记录页 / 下载队列
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !settingsPanel.hidden) closeSettings();
    if (e.key === 'Escape' && !historyPanel.hidden) closeHistoryPanel();
    if (e.key === 'Escape' && !batchPanel.hidden) closeBatchPanel();
    if (e.key === 'Escape' && queuePanel && !queuePanel.hidden) closeQueuePanel();
  });

  /* 旧底部下载任务栏与最小化小球已移除，下载任务统一由右下角队列承载。 */

  /* ---------- 下载队列浮层 + 主菜单 ---------- */
  if (queueBtn) queueBtn.addEventListener('click', toggleQueuePanel);
  if (queueOrb) queueOrb.addEventListener('click', toggleQueuePanel);
  if (queueBack) queueBack.addEventListener('click', closeQueuePanel);
  updateQueueOrb();
  bindPager();  if (queueCancelAll) queueCancelAll.addEventListener('click', cancelAllTasks);
  if ($('queue-pause-all')) $('queue-pause-all').addEventListener('click', pauseAllTasks);
  if ($('queue-continue-all')) $('queue-continue-all').addEventListener('click', continueAllTasks);
  if (railHomeBtn) railHomeBtn.addEventListener('click', goHome);

  /* ---------- 下载记录页 ---------- */
  historyBtn.addEventListener('click', function () {
    if (historyPanel && !historyPanel.hidden) { closeHistoryPanel(); restorePrevView(); return; }
    openHistoryPanel();
  });
  historyBack.addEventListener('click', function () { closeHistoryPanel(); restorePrevView(); });
  function clearDoneTasks() {
    var done = tasks.filter(function (t) { return ['done', 'error', 'cancelled'].indexOf(t.status) >= 0; });
    if (!done.length) { showToast('暂无已完成的任务', 'warn'); return; }
    done.forEach(function (t) { try { t.el.remove(); } catch (e) { } });
    tasks = tasks.filter(function (t) { return ['done', 'error', 'cancelled'].indexOf(t.status) < 0; });
    renderQueue();
    updateQueueOrb();
    showToast('✅ 已清除 ' + done.length + ' 条已完成任务', 'ok');
  }
  if (queueClearDone) queueClearDone.addEventListener('click', clearDoneTasks);
  var historyClearBtn = $('history-clear');
  if (historyClearBtn) {
    historyClearBtn.addEventListener('click', function () {
      if (!confirm('确定要清空全部历史下载记录吗？\n（仅清除记录列表，不会删除已下载的文件）')) return;
      var doClear = function () {
        if (window.biliAPI && window.biliAPI.clearHistory) {
          window.biliAPI.clearHistory().then(function (r) {
            if (r && r.ok) {
              showToast('✅ 历史记录已清空', 'ok');
              renderHistory();
            } else {
              showToast('❌ ' + ((r && r.error) || '清空失败'), 'fail');
            }
          }).catch(function () { showToast('❌ 清空失败', 'fail'); });
        } else {
          histClearLocal();
          showToast('✅ 历史记录已清空', 'ok');
          renderHistory();
        }
      };
      doClear();
    });
  }

  /* ---------- v1.2：主题 / 语言 / 限速 / 缓存锁定（优化10 · 功能11 · 功能14） ---------- */
  var I18N = {
    zh: {
      appTitle: '哔哩下载器 · Dom', subTitle: '视频 / 番剧 / 电影 / UP 主，一键下载', searchPh: '粘贴 B 站链接 / BV 号，或输入关键词直接搜索',
      search: '🔍 搜索', clear: '清空', home: '🏠 主菜单', lite: '精简版', full: '完全版',
      video: '视频', audio: '音频', quality: '清晰度', codec: '编码', format: '封装', threads: '线程数', clip: '片段', timer: '定时', extras: '附带',
      export: '导出信息', download: '下载', thTitle: '标题', thViews: '播放量', thDanmaku: '弹幕', thDuration: '时长',
      settings: '设置', tutorial: '使用教程', update: '版本与更新', support: '支持作者', history: '下载记录', queue: '下载队列', batch: '批量下载',
      downloading: '下载中…', done: '已完成', cancelled: '已取消', paused: '已暂停', failed: '下载失败', taskCancelled: '任务已取消', waiting: '等待定时开始（%s）',
      queuedN: '等待中（排队第 %s 位）', maxConcNote: '已达到同时下载数上限（%s），自动排队等待',
      pause: '暂停', resume: '继续', cancel: '取消', retry: '重试', resumeDl: '继续下载', pauseAll: '暂停全部',
      preview: '预览', open: '打开', location: '所在位置', deleteFile: '删除文件',
      clearDone: '清除已完成', selectAll: '全选', unselectAll: '全不选', dlSelected: '一键下载勾选（%s）',
      interruptAll: '中断/取消全部', continueAll: '继续全部', emptyQueue: '暂无下载任务', emptyHistory: '暂无下载记录', clearHistory: '清空历史',
      audioFmt: '格式', mp3q: 'MP3 音质',
      // 设置面板（1.8.20 补全）
      langSwitched: '语言已切换：%s',
      proxyDirect: '直连', proxyOn: '已连接', proxyOff: '未连接',
      proxyTipOk: '代理已连接，可正常提取链接',
      proxyTipOff: '已选择直接请求模式：B 站接口默认不允许浏览器跨域直连，若提取失败请改回「自动」并启动本地代理',
      proxyRunHint: '请确认本地代理正在运行',
      proxyDown: '代理未连接：%s；网页版若刚重启过代理，请重新打开 http://127.0.0.1:8123/pair 授权后刷新，或点击设置中的「一键修复」',
      setUiMode: '界面模式', setLayout: '布局', optFull: '完全版（显示全部选项）', optLite: '精简版（隐藏高级选项）',
      liteNote: '精简版会隐藏编码、封装、片段、定时等高级下载选项，下载能力不变。原顶部切换已移到这里。',
      setDownloadDir: '默认下载地址', saveTo: '保存到', saveDir: '保存地址', pickFolder: '选择文件夹', openDir: '打开目录', resetDefault: '恢复默认',
      dirPh: '例如 D:\\B站下载 或 C:\\Users\\你的用户名\\Downloads',
      dirNoteInUse: '当前保存到：%s。可直接输入绝对路径，或点「选择文件夹」。',
      dirNoteFail: '读取当前下载地址失败，可重新输入后保存。',
      setProxy: '代理方式', proxyModeLabel: '模式', proxyAuto: '自动（推荐）', proxyLocal: '仅本机代理', proxyCustom: '自定义代理地址',
      customAddr: '自定义地址', proxyPort: '代理端口',
      portNote: '内置代理固定使用 8123 端口；自定义代理请直接在上方填写完整地址（含端口），此处无需修改。',
      fixBtn: '🔧 一键修复（无法获取代理时）', speedBtn: '⚡ 代理测速',
      loginTitle: '登录账号', loginHint: '（获取更高清晰度）', loginBtn: '登录哔哩哔哩', logoutBtn: '退出登录',
      cookieLabel: '网页版粘贴 Cookie', cookieSave: '保存 Cookie',
      favTitle: '收藏夹（登录后可用）', favBtn: '读取收藏夹',
      favNote: '读取后点视频标题可解析并下载。',
      prefTitle: '下载偏好', rateLimit: '下载限速', ratePh: '不限', rateUnit: 'KB/s（0 = 不限）',
      cacheLock: '锁定下载地址缓存（永不过期）', pageSize: '搜索每页数量', maxConc: '同时下载数上限', langLabel: '界面语言',
      exportBtn: '导出设置', importBtn: '导入设置',
      prefNote: '限速仅客户端生效；设置可导出为 JSON 文件迁移到其他设备。',
      concNote: '当前上限 %s：同时最多进行 %s 项下载，其余自动排队等待，避免内存溢出。',
      concNoteHint: '（检测到内存约 %s GB，建议上限 ≤%s）',
      cacheTitle: '下载地址', cacheCountLabel: '缓存条目', cacheCountUnit: '%s 条',
      cacheClear: '清除地址缓存', cacheRefresh: '重新获取当前地址',
      cacheNote: '首次下载自动获取直链并缓存（约 6 小时有效），后续下载自动复用，无需重复请求接口。',
      netTitle: '网络重置', netHint: '（被 B 站临时拉黑 / 清晰度降级时使用）', netBtn: '🔄 一键重置网络',
      curVersion: '当前版本', updateCheck: '更新检查', checkUpdateBtn: '检查更新',
      ossTitle: '开源信息', ossLicense: '开源协议', ossProject: '项目', ossRepo: '源码仓库', ossProjectName: '哔哩下载器 · GenshinplayerDom',
      ossNote: '本项目基于 MIT 协议开源，可自由使用、修改与分发，请保留署名「GenshinplayerDom」并遵循协议条款。点击上方仓库地址可在浏览器中打开 GitHub 源码页。',
      supportNote: '本软件完全免费开源。如果您觉得好用，可以请作者喝杯奶茶，您的支持便是我最大的动力 ❤', supportBtn: '❤ 支持作者',
      updateNote: '启动时自动检查 GitHub Releases 新版本；有更新时只下载变化的补丁（约数 MB），不必重下整个安装包。',
      upNewFound: '发现新版本 %s（当前 %s）',
      upDlBtn: '下载更新（%s）',
      upDlBtnBusy: '正在下载…',
      upDlNote: '只下载变化的部分，不用重下整个安装包',
      upPreparing: '准备下载…',
      upProgress: '已下载 %s%%（%s / %s）',
      upReady: '补丁已就绪（%s），点击后窗口会关闭并自动重启',
      upRestart: '重启并安装',
      upInstalling: '正在安装…',
      upRetry: '重新下载更新',
      upDoneToast: '✅ 更新已下载完成，点「重启并安装」即可',
      upFail: '更新下载失败：%s',
      upApplyFail: '安装失败：%s',
      upChecking: '正在检查更新…',
      upLatest: '当前已是最新版本 %s',
      upCheckFail: '检查更新失败：%s（可稍后重试）',
      upFullPkg: '完整安装包：',
      upReleaseNotes: '查看本版更新说明 →',
      loginExpired: '登录已过期（UID %s），请重新登录', loginExpiring: '登录将于 %s 天后过期（UID %s），建议重新登录', loginOn: '已登录（UID %s）', loginOff: '未登录',
      badgeExpired: '登录过期', badgeOn: '已登录', badgeOff: '未登录',
      qnLabels: { '116': '1080P60', '80': '1080P 高清', '64': '720P 高清', '32': '480P', '16': '360P', '6': '240P' },
      encLabels: { auto: '自动（兼容优先 · 推荐）', h264: 'H.264（最兼容）', h265: 'H.265（高压缩）', av1: 'AV1（最高压缩）' },
      fmtLabels: { mp4: 'MP4（通用兼容）', mkv: 'MKV（保留全部音轨/字幕）' },
      afLabels: { m4a: 'M4A（原版无损 · 最高品质）', mp3: 'MP3（浏览器内转码）' },
      aqLabels: { '128': '128 Kbps（良）', '192': '192 Kbps（优 · 推荐）', '320': '320 Kbps（极优）' },
      pageLabels: { '20': '20 个 / 页', '30': '30 个 / 页（默认）', '50': '50 个 / 页', '100': '100 个 / 页' }
    },
    en: {
      appTitle: 'Bili Downloader · Dom', subTitle: 'Videos / anime / movies / creators, one-click download', searchPh: 'Paste a Bilibili link / BV ID, or type keywords to search',
      search: '🔍 Search', clear: 'Clear', home: '🏠 Home', lite: 'Lite', full: 'Full',
      video: 'Video', audio: 'Audio', quality: 'Quality', codec: 'Codec', format: 'Container', threads: 'Threads', clip: 'Clip', timer: 'Timer', extras: 'Extras',
      export: 'Export Info', download: 'Download', thTitle: 'Title', thViews: 'Views', thDanmaku: 'Danmaku', thDuration: 'Duration',
      settings: 'Settings', tutorial: 'Tutorial', update: 'Version & Updates', support: 'Support Author', history: 'History', queue: 'Queue', batch: 'Batch Download',
      downloading: 'Downloading…', done: 'Done', cancelled: 'Cancelled', paused: 'Paused', failed: 'Failed', taskCancelled: 'Task cancelled', waiting: 'Scheduled (%s)',
      queuedN: 'Queued (#%s)', maxConcNote: 'Max concurrent reached (%s), queued',
      pause: 'Pause', resume: 'Resume', cancel: 'Cancel', retry: 'Retry', resumeDl: 'Resume', pauseAll: 'Pause All',
      preview: 'Preview', open: 'Open', location: 'Open Folder', deleteFile: 'Delete File',
      clearDone: 'Clear Done', selectAll: 'Select All', unselectAll: 'Unselect All', dlSelected: 'Download Selected (%s)',
      interruptAll: 'Stop All', continueAll: 'Resume All', emptyQueue: 'No tasks', emptyHistory: 'No history', clearHistory: 'Clear History',
      audioFmt: 'Format', mp3q: 'MP3 Quality',
      // Settings panel
      langSwitched: 'Language switched: %s',
      proxyDirect: 'Direct', proxyOn: 'Connected', proxyOff: 'Offline',
      proxyTipOk: 'Proxy connected — links can be fetched',
      proxyTipOff: 'Direct mode: Bilibili does not allow cross-origin calls from the page; switch back to Auto and start the local proxy if fetching fails',
      proxyRunHint: 'make sure the local proxy is running',
      proxyDown: 'Proxy not connected: %s. If the proxy just restarted, reopen http://127.0.0.1:8123/pair to authorize and refresh, or click "Repair proxy" in Settings',
      setUiMode: 'Interface', setLayout: 'Layout', optFull: 'Full (show all options)', optLite: 'Lite (hide advanced options)',
      liteNote: 'Lite mode hides codec, container, clip and timer options; downloading works the same.',
      setDownloadDir: 'Download folder', saveTo: 'Save to', saveDir: 'Save path', pickFolder: 'Choose folder', openDir: 'Open folder', resetDefault: 'Reset',
      dirPh: 'e.g. D:\\BiliDownloads or C:\\Users\\You\\Downloads',
      dirNoteInUse: 'Saving to: %s. Paste an absolute path, or click "Choose folder".',
      dirNoteFail: 'Could not read the current folder. Type a path and save again.',
      setProxy: 'Proxy', proxyModeLabel: 'Mode', proxyAuto: 'Auto (recommended)', proxyLocal: 'Local proxy only', proxyCustom: 'Custom proxy URL',
      customAddr: 'Custom URL', proxyPort: 'Proxy port',
      portNote: 'The built-in proxy always uses port 8123. For a custom proxy, put the full address (with port) above; nothing to change here.',
      fixBtn: '🔧 Repair proxy', speedBtn: '⚡ Test proxy speed',
      loginTitle: 'Account', loginHint: '(unlock higher quality)', loginBtn: 'Sign in to Bilibili', logoutBtn: 'Sign out',
      cookieLabel: 'Paste browser cookie', cookieSave: 'Save cookie',
      favTitle: 'Favorites (after sign-in)', favBtn: 'Load favorites',
      favNote: 'Click a title after loading to parse and download it.',
      prefTitle: 'Preferences', rateLimit: 'Speed limit', ratePh: 'unlimited', rateUnit: 'KB/s (0 = unlimited)',
      cacheLock: 'Lock URL cache (never expires)', pageSize: 'Results per page', maxConc: 'Concurrent downloads', langLabel: 'Language',
      exportBtn: 'Export', importBtn: 'Import',
      prefNote: 'Speed limit applies to the desktop app only; settings can be exported to JSON.',
      concNote: 'Up to %s downloads at once: %s running, the rest queue automatically to save memory.',
      concNoteHint: '(about %s GB RAM detected, keep the limit at or below %s)',
      cacheTitle: 'Download URLs', cacheCountLabel: 'Cached', cacheCountUnit: '%s entries',
      cacheClear: 'Clear URL cache', cacheRefresh: 'Refetch current URL',
      cacheNote: 'Direct links are fetched once and cached (valid ~6h), then reused.',
      netTitle: 'Network reset', netHint: '(when throttled or stuck at low quality)', netBtn: '🔄 Reset network',
      curVersion: 'Version', updateCheck: 'Check for updates', checkUpdateBtn: 'Check now',
      ossTitle: 'Open source', ossLicense: 'License', ossProject: 'Project', ossRepo: 'Repository', ossProjectName: 'Bili Downloader · GenshinplayerDom',
      ossNote: 'MIT licensed — free to use, modify and redistribute; keep the \'GenshinplayerDom\' credit and follow the license. Click the repository link above to open it on GitHub.',
      supportNote: 'This app is free and open source. If you find it useful, you can buy the author a coffee ❤', supportBtn: '❤ Support author',
      updateNote: 'Checks GitHub Releases on startup. Incremental updates download only the changed patch (a few MB) instead of the full installer.',
      upNewFound: 'New version %s (current %s)',
      upDlBtn: 'Download update (%s)',
      upDlBtnBusy: 'Downloading…',
      upDlNote: 'Downloads only what changed, no full installer needed',
      upPreparing: 'Preparing…',
      upProgress: '%s%% downloaded (%s / %s)',
      upReady: 'Patch ready (%s). The app will close and restart.',
      upRestart: 'Restart & install',
      upInstalling: 'Installing…',
      upRetry: 'Download again',
      upDoneToast: '✅ Update downloaded — click "Restart & install"',
      upFail: 'Update download failed: %s',
      upApplyFail: 'Install failed: %s',
      upChecking: 'Checking for updates…',
      upLatest: 'Already up to date (%s)',
      upCheckFail: 'Update check failed: %s (try again later)',
      upFullPkg: 'Full installer:',
      upReleaseNotes: "What's new in this release →",
      loginExpired: 'Session expired (UID %s), please sign in again', loginExpiring: 'Session expires in %s days (UID %s), please sign in again', loginOn: 'Signed in (UID %s)', loginOff: 'Not signed in',
      badgeExpired: 'Expired', badgeOn: 'Signed in', badgeOff: 'Guest',
      qnLabels: { '116': '1080P60', '80': '1080P HD', '64': '720P HD', '32': '480P', '16': '360P', '6': '240P' },
      encLabels: { auto: 'Auto (Compatible)', h264: 'H.264', h265: 'H.265', av1: 'AV1' },
      fmtLabels: { mp4: 'MP4', mkv: 'MKV' },
      afLabels: { m4a: 'M4A (Original)', mp3: 'MP3 (Converted)' },
      aqLabels: { '128': '128 Kbps (Good)', '192': '192 Kbps (Best)', '320': '320 Kbps (Excellent)' },
      pageLabels: { '20': '20 / page', '30': '30 / page (default)', '50': '50 / page', '100': '100 / page' }
    }
  };
  // 使用教程整段按语言替换（条目里带 <b>，逐条加 data-i18n 会丢标签）
  var TUTORIAL_ITEMS = {
    zh: [
      '<b>提取</b>：粘贴 B 站视频链接 / BV 号 / av 号 / 番剧链接，自动识别并显示视频信息。',
      '<b>下载视频</b>：选择清晰度与线程数，点击「下载」。未登录通常仅 360P~480P，登录后可解锁更高清晰度。',
      '<b>下载音频</b>：切换「音频」标签，默认 M4A 原版音频直取，可选 MP3 转码（码率可选）。',
      '<b>多任务</b>：可同时下载多个视频 / 音频，每个任务独立进度；任务在本次使用期间保留，可打开 / 定位 / 删除文件；左下角「🕘」查看历史下载记录。',
      '<b>登录</b>：Windows 客户端版点击「登录哔哩哔哩」在应用内扫码登录；Android / 网页版粘贴 Cookie（含 SESSDATA）。',
      '<b>代理异常</b>：确认左上角代理状态为绿色；异常时点击「一键修复」。Android 版代理内置于应用，无需额外操作。',
      '<b>网络被限速 / 清晰度降级</b>：固定网络中短时间向 bilibili.com 发送大量数据流，可能被哔哩哔哩临时拉黑（表现为视频只能获取低清晰度、下载速度骤降）。可在下方「网络重置」一键重置网络（刷新 DNS、释放/重新获取 IP、重置 Winsock 与 IP 堆栈），或切换网络后重启软件即可恢复。',
      '<b>在线播放</b>：视频详情页「返回列表」旁或封面播放三角可在线播放，默认 1080P（未登录自动 720P）。如遇无法播放，优先尝试网络重置后重试。'
    ],
    en: [
      '<b>Fetch</b>: paste a Bilibili video link, BV / av id or bangumi link — the title and details load automatically.',
      '<b>Download video</b>: pick quality and thread count, then hit Download. Without signing in you usually get 360P–480P; sign in to unlock higher quality.',
      '<b>Download audio</b>: switch to the Audio tab. M4A (original) is fetched directly; MP3 transcoding is optional with a bitrate choice.',
      '<b>Multiple tasks</b>: several videos / audios can run at once, each with its own progress. Tasks stay for the session and can be opened / revealed / deleted; the clock icon at bottom-left shows download history.',
      '<b>Sign in</b>: on Windows, click “Sign in to Bilibili” and scan the QR code in the app; on Android / web, paste a cookie containing SESSDATA.',
      '<b>Proxy problems</b>: make sure the proxy indicator at top-left is green, otherwise click “Repair proxy”. On Android the proxy is built in.',
      '<b>Throttled / low quality</b>: heavy traffic to bilibili.com in a short time can get you temporarily limited (only low quality available, slow downloads). Use “Network reset” below (flush DNS, renew IP, reset Winsock and IP stack), or switch networks and restart the app.',
      '<b>Online playback</b>: click the play triangle on the cover or next to “Back to list” to stream — 1080P by default, 720P when signed out. If playback fails, try a network reset first.'
    ]
  };
  function renderTutorial() {
    var ol = document.querySelector('.tutorial');
    if (!ol) return;
    var items = TUTORIAL_ITEMS[curLang] || TUTORIAL_ITEMS.zh;
    ol.innerHTML = items.map(function (t) { return '<li>' + t + '</li>'; }).join('');
  }
  var curLang = 'zh';
  function T(k, a1, a2, a3) {
    var d = I18N[curLang] || I18N.zh;
    var s = d[k] !== undefined ? d[k] : (I18N.zh[k] !== undefined ? I18N.zh[k] : k);
    if (a1 !== undefined) s = String(s).replace('%s', a1);
    if (a2 !== undefined) s = String(s).replace('%s', a2);
    if (a3 !== undefined) s = String(s).replace('%s', a3);
    return s;
  }
  // 语言切换后重建内置下拉选项文字（保留选中值）
  function rebuildSelectTexts() {
    var map = function (sel, labels) {
      if (!sel) return;
      var prev = sel.value;
      Array.prototype.forEach.call(sel.options, function (o) {
        if (labels && labels[o.value]) o.textContent = labels[o.value];
      });
      sel.value = prev;
    };
    // 清晰度档位按语言重建（QNS/PGC_QNS 里的中文只是兜底），禁用档保留「原视频无该分辨率」后缀
    if (qnSelect) {
      var qv = qnSelect.value;
      Array.prototype.forEach.call(qnSelect.options, function (o) {
        var miss = o.disabled;
        var base = qnTextOf(o.value, I18N.zh.qnLabels[o.value] || o.textContent);
        o.textContent = base + (miss ? qnMissSuffix() : '');
      });
      qnSelect.value = qv;
    }
    map(encSelect, I18N[curLang].encLabels || I18N.zh.encLabels);
    map(fmtSelect, I18N[curLang].fmtLabels || I18N.zh.fmtLabels);
    map(afSelect, I18N[curLang].afLabels || I18N.zh.afLabels);
    map(aqSelect, I18N[curLang].aqLabels || I18N.zh.aqLabels);
    if (searchPageSizeSelect) {
      var pv = searchPageSizeSelect.value;
      Array.prototype.forEach.call(searchPageSizeSelect.options, function (o) {
        var lbl = (I18N[curLang].pageLabels || I18N.zh.pageLabels)[o.value];
        if (lbl) o.textContent = lbl;
      });
      searchPageSizeSelect.value = pv;
    }
    if (threadSelect) {
      var tv = threadSelect.value;
      Array.prototype.forEach.call(threadSelect.options, function (o) {
        o.textContent = curLang === 'en' ? (o.value + ' threads') : (o.value + ' 线程');
      });
      threadSelect.value = tv;
    }
  }
  function applyLang(lang) {
    curLang = I18N[lang] ? lang : 'zh';
    var d = I18N[curLang];
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      var k = el.getAttribute('data-i18n');
      if (k && d[k] !== undefined) el.textContent = d[k];
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) {
      var k = el.getAttribute('data-i18n-placeholder');
      if (k && d[k] !== undefined) el.setAttribute('placeholder', d[k]);
    });
    rebuildSelectTexts();
    // 已解析出视频时，档位是按当前视频可用分辨率生成的，需按新语言整体重建一次
    if (current) fillQnOptions();
    document.title = d.appTitle;
    try { localStorage.setItem('bili_lang', curLang); } catch (e) { }
    // 重渲染当前可见的动态区域，让状态/按钮文案跟随语言
    // 任务卡片是动态生成的，没有 renderTasks 这种整体重绘函数；逐个刷新卡片与队列行按钮即可。
    // 旧写法调用不存在的 renderTasks()，只要界面里有任务，切语言就抛 ReferenceError，
    // 后面这几行（队列 / 历史 / 列表 / 设置文案 / 更新面板）全部不执行，界面停在半新半旧的语言。
    if (tasks && tasks.length) {
      tasks.forEach(function (t) {
        if (!t || !t.el) return;
        try {
          // 顺序要紧：队列行的文案是 syncQueueRow 从卡片元素复制过去的，
          // 先改卡片再同步，否则用户看到的队列行仍停在旧语言
          if (!t.statusEl) return;
          var label = '';
          if (t.status === 'paused') label = T('paused');
          else if (t.status === 'done') label = T('done');
          else if (t.status === 'cancelled') label = T('cancelled');
          else if (t.status === 'queued') {
            var qi = taskQueue.indexOf(t);
            label = T('queuedN', qi >= 0 ? qi + 1 : 1);
          } else if (t.status === 'running' && !/%|MB\/s/.test(t.statusEl.textContent || '')) {
            label = T('downloading');
          }
          if (label) t.statusEl.textContent = label;
          updateTaskControls(t);
          syncQueueRow(t);
        } catch (e) { }
      });
    }
    if (queuePanel && !queuePanel.hidden) renderQueue();
    if (historyPanel && !historyPanel.hidden) renderHistory();
    if (listPanel && !listPanel.hidden) renderListTable();
    // 设置面板里由脚本写入的文案（代理状态、保存目录、并发说明、缓存条数）也要跟着换语言
    try { if (typeof updateProxyUi === 'function') updateProxyUi(proxyAlive); } catch (e) { }
    if (dlDirNote && dlDirInput && dlDirInput.value) dlDirNote.textContent = T('dirNoteInUse', dlDirInput.value);
    if (typeof applyMaxConcurrent === 'function') applyMaxConcurrent(maxConcurrent);
    if (typeof updateDlCacheCount === 'function') updateDlCacheCount();
    if (typeof renderTutorial === 'function') renderTutorial();
    // 更新提示是脚本写进 innerHTML 的，会被上面的 data-i18n 覆盖，这里按状态重渲染
    if (updateState && updateState.newer) renderUpdateFound(updateState);
    // 登录状态：没有缓存过就不重新探测，避免切语言时误清下载地址缓存
    if (lastLoginInfo) { if (typeof renderLoginState === 'function') renderLoginState(lastLoginInfo); }
    else {
      if (loginStateEl) loginStateEl.textContent = T('loginOff');
      if (loginBadge) loginBadge.textContent = T('badgeOff');
    }
    showToast(T('langSwitched', curLang === 'en' ? 'English' : '中文'), 'ok');
  }
  var dlBtnText = $('dl-btn-text');
  if (dlBtnText) dlBtnText.textContent = T('download');
  function loadPrefs() {
    try {
      var th = localStorage.getItem('bili_theme');
      if (th) document.documentElement.setAttribute('data-theme', th);
      var lg = localStorage.getItem('bili_lang');
      if (lg && langSelect) { langSelect.value = lg; applyLang(lg); }
      if (rateLimitInput) {
        var rl = localStorage.getItem('bili_rate_kbps');
        if (rl) { rateLimitInput.value = rl; if (window.biliAPI && window.biliAPI.setRateLimit) window.biliAPI.setRateLimit(Number(rl) || 0); }
      }
      if (cacheLock) {
        cacheLock.checked = localStorage.getItem('bili_cache_lock') === '1';
        if (cacheLock.checked) DL_CACHE_TTL = Infinity;
      }
      var fm = localStorage.getItem('bili_fmt');
      if (fm && fmtSelect) fmtSelect.value = fm;
      var th2 = localStorage.getItem('bili_theme');
      if (th2 && themeSelect) { themeSelect.value = th2; applyTheme(th2); }
      else applyTheme(currentThemeMode());
      if (themeToggleBtn) updateThemeToggleUI(currentThemeMode());
      restoreDownloadPrefs();
    } catch (e) { }
  }
  // 主页面外观切换按钮（太阳=浅色，月亮=深色，点击切换形态并变色）
  var themeToggleBtn = $('theme-toggle-btn');
  function currentThemeMode() {
    var th = null;
    try { th = localStorage.getItem('bili_theme'); } catch (e) { }
    if (th === 'light' || th === 'dark') return th;
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  function updateThemeToggleUI(mode) {
    if (!themeToggleBtn) return;
    var dark = mode === 'dark';
    themeToggleBtn.textContent = dark ? '🌙' : '☀️';
    themeToggleBtn.classList.toggle('active', dark);
    themeToggleBtn.title = dark ? '切换外观（当前深色）' : '切换外观（当前浅色）';
  }
  if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', function () {
      var next = currentThemeMode() === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem('bili_theme', next); } catch (e) { }
      updateThemeToggleUI(next);
      showToast(next === 'dark' ? '🌙 已切换深色外观' : '☀️ 已切换浅色外观', 'ok');
    });
  }
  function applyTheme(mode) {
    var m = mode || 'system';
    if (m === 'system') {
      var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    } else {
      document.documentElement.setAttribute('data-theme', m);
    }
  }
  if (themeSelect) {
    applyTheme(themeSelect.value);
    themeSelect.addEventListener('change', function () {
      applyTheme(themeSelect.value);
      try { localStorage.setItem('bili_theme', themeSelect.value); } catch (e) { }
      showToast('外观已切换', 'ok');
    });
  }
  // 跟随系统：监听系统主题变化（仅 system 模式）
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onSysTheme = function () {
      if (themeSelect && themeSelect.value === 'system') applyTheme('system');
    };
    if (mq.addEventListener) mq.addEventListener('change', onSysTheme);
    else if (mq.addListener) mq.addListener(onSysTheme);
  }
  if (langSelect) {
    langSelect.addEventListener('change', function () { applyLang(langSelect.value); });
  }
  if (rateLimitInput) {
    rateLimitInput.addEventListener('change', function () {
      var v = Math.max(0, Number(rateLimitInput.value) || 0);
      try { localStorage.setItem('bili_rate_kbps', String(v)); } catch (e) { }
      if (window.biliAPI && window.biliAPI.setRateLimit) {
        window.biliAPI.setRateLimit(v).then(function (r) { showToast(r && r.ok ? '✅ 限速已设置' : '❌ 设置失败', r && r.ok ? 'ok' : 'fail'); });
      } else {
        showToast('限速仅客户端版支持', 'warn');
      }
    });
  }
  if (cacheLock) {
    cacheLock.addEventListener('change', function () {
      DL_CACHE_TTL = cacheLock.checked ? Infinity : 90 * 60e3;
      try { localStorage.setItem('bili_cache_lock', cacheLock.checked ? '1' : '0'); } catch (e) { }
      showToast(cacheLock.checked ? '✅ 地址缓存已锁定' : '缓存恢复 6 小时过期', 'ok');
    });
  }
  if (fmtSelect) {
    fmtSelect.addEventListener('change', function () {
      try { localStorage.setItem('bili_fmt', fmtSelect.value); } catch (e) { }
    });
  }

  /* ---------- v1.2：播放器预览（功能13） ---------- */
  function openPreview(path) {
    if (IS_ANDROID) { actOpenFile(path); return; }
    if (!playerModal || !playerVideo) return;
    onlinePlayerReq++;
    stopAudioStream();
    if (!path) { showToast('暂无文件可预览', 'warn'); return; }
    playerVideo.pause();
    playerVideo.removeAttribute('src');
    playerVideo.load();
    // file:// 本地路径（Windows 客户端）；其他平台禁用
    playerVideo.src = 'file:///' + String(path).replace(/\\/g, '/').replace(/^\/+/, '');
    playerModal.hidden = false;
    if (playerTitle) playerTitle.textContent = '预览：' + String(path).split(/[\\/]/).pop();
    playerVideo.play().catch(function () { });
  }
  if (playerClose) playerClose.addEventListener('click', function () {
    onlinePlayerReq++;
    playerModal.hidden = true;
    playerVideo.pause();
    stopAudioStream();
  });
  if (playerModal) playerModal.addEventListener('click', function (e) {
    if (e.target === playerModal) {
      onlinePlayerReq++;
      playerModal.hidden = true;
      playerVideo.pause();
      stopAudioStream();
    }
  });

  /* ---------- v1.3：批量下载独立界面 ---------- */
  function runTaskByType(t) {
    var type = t.type || 'video';
    if (type === 'audio') return downloadAudio(t);
    return downloadVideo(t);
  }
  // 打开批量下载面板（替换主界面），列出全部任务供预览，点击「开始」后并发入队
  function openBatchPanel() {
    if (!current) return;
    if (batchActive) {
      showToast('当前批量下载仍在进行，请在左下角下载队列查看进度', 'warn');
      return;
    }
    var isSeason = current.kind === 'bangumi';
    var list = isSeason ? (current.episodes || []) : (current.pages || []);
    if (!list.length) { showToast('无可批量下载的 P / 集', 'warn'); return; }
    batchData = { list: list, isSeason: isSeason, baseTitle: current.title || '', selected: list.map(function () { return true; }) };
    var sub = (isSeason ? '番剧 ' : '分P / 收藏夹 ') + list.length + ' 个任务，将按并发上限同时下载（当前最多 ' + maxConcurrent + ' 项），其余自动排队。点击条目可勾选 / 取消，默认全选。批量下载不支持片段裁剪与附带弹幕/字幕。';
    batchData.subBase = sub;
    if (batchSub) batchSub.textContent = sub;
    // 同步当前全局清晰度/线程等选项到批量面板
    if (batchQn) {
      batchQn.innerHTML = '';
      Array.prototype.forEach.call(qnSelect.options, function (o) {
        if (IS_ANDROID && !androidMuxSupported() && (o.disabled || Number(o.value) > 64)) return;
        batchQn.appendChild(o.cloneNode(true));
      });
      if (!batchQn.options.length) {
        var fallback = document.createElement('option');
        fallback.value = '64'; fallback.textContent = '720P 高清';
        batchQn.appendChild(fallback);
      }
      var wanted = IS_ANDROID && !androidMuxSupported() ? '64' : qnSelect.value;
      batchQn.value = wanted;
      if (!batchQn.value && batchQn.options.length) batchQn.selectedIndex = 0;
      updateBatchSizeText();
    }
    if (batchEnc && encSelect) batchEnc.value = encSelect.value || 'auto';
    if (batchAf && afSelect) batchAf.value = afSelect.value || 'm4a';
    if (batchAq && aqSelect) batchAq.value = aqSelect.value || '192';
    if (batchThread && threadSelect) batchThread.value = threadSelect.value || '8';
    if (batchFmt && fmtSelect) batchFmt.value = fmtSelect.value || 'mp4';
    if (IS_ANDROID) {
      // Android 只有系统直链 MP4：批量面板不暴露编码 / 封装 / 线程选项
      ['batch-opt-enc', 'batch-opt-format', 'batch-opt-thread'].forEach(function (id) {
        var el = $(id); if (el) el.hidden = true;
      });
      if (batchEnc) batchEnc.value = 'auto';
      if (batchFmt) batchFmt.value = 'mp4';
      if (batchThread) batchThread.value = '8';
    }
    // 渲染任务列表（当前全部选中、待下载）
    renderBatchList(list.map(function () { return { status: 'queued' }; }));
    batchStarted = false;
    if (batchStart) batchStart.disabled = false;
    updateBatchStartLabel();
    batchPanel.hidden = false;
    if (mainContainer) mainContainer.hidden = true;
    document.body.classList.add('overlay-active');
    if (settingsPanel) settingsPanel.hidden = true;
    if (settingsMask) settingsMask.hidden = true;
  }
  function closeBatchPanel() {
    batchPanel.hidden = true;
    document.body.classList.remove('overlay-active');
    if (pgcReturnAfterBatch && pgcPage && current && current.kind === 'bangumi') {
      pgcReturnAfterBatch = false;
      showPgcPage();
      return;
    }
    if (mainContainer) mainContainer.hidden = false;
  }
  function batchSelectedCount() {
    if (!batchData || !batchData.list) return 0;
    return batchData.list.reduce(function (n, _, i) {
      return n + (batchData.selected && batchData.selected[i] ? 1 : 0);
    }, 0);
  }
  function updateBatchSizeText() {
    if (!batchData) { if (batchSizeEl) { batchSizeEl.hidden = true; batchSizeEl.textContent = ''; } return; }
    if (batchSub && batchData.subBase) batchSub.textContent = batchData.subBase;
    var type = estTypeOf(batchTypeSeg);
    var qn = Number(batchQn && batchQn.value) || Number(qnSelect && qnSelect.value) || 80;
    var ak = estAudioKbps(batchAf, batchAq);
    var count = 0, totalSec = 0, totalBytes = 0;
    (batchData.list || []).forEach(function (p2, i) {
      if (!(batchData.selected && batchData.selected[i])) return;
      var sec = Number((p2 && p2.duration) || 0);
      count += 1;
      totalSec += sec;
      totalBytes += estimateSizeBytes(sec, qn, type, ak);
    });
    if (!batchSizeEl) return;
    if (!count || !totalBytes) { batchSizeEl.hidden = true; batchSizeEl.textContent = ''; return; }
    batchSizeEl.hidden = false;
    batchSizeEl.textContent = '已选 ' + count + ' 项 · 预估' + (type === 'audio' ? '音频' : '视频') + '总大小：约 ' + fmtSize(totalBytes) + '（合计时长 ' + fmtDur(totalSec) + '）';
  }
  function batchRowSizeText(p) {
    var type = estTypeOf(batchTypeSeg);
    var qn = Number(batchQn && batchQn.value) || Number(qnSelect && qnSelect.value) || 80;
    var ak = estAudioKbps(batchAf, batchAq);
    return estimateSizeShort(Number((p && p.duration) || 0), qn, type, ak);
  }
  function updateBatchStartLabel() {
    if (batchStart) {
      if (batchStarted) {
        batchStart.textContent = batchActive ? '批量下载中…' : '批量任务已结束';
        batchStart.disabled = true;
      } else {
        var count = batchSelectedCount();
        batchStart.textContent = '下载选中 (' + count + ')';
        batchStart.disabled = count === 0;
      }
    }
    if (batchDownloadAll) batchDownloadAll.disabled = batchStarted || batchActive;
  }
  function renderBatchList(states) {
    if (!batchList || !batchData) return;
    batchList.innerHTML = '';
    var list = batchData.list;
    var selected = batchData.selected || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      var label = batchRowLabel(p, i, batchData.isSeason, batchData.baseTitle);
      var isSelected = !!selected[i];
      var row = document.createElement('div');
      row.className = 'batch-item' + (isSelected ? ' selected' : '') + ((states[i] && states[i].status === 'running') ? ' running' : '');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'batch-check';
      cb.checked = isSelected;
      cb.disabled = batchStarted;
      cb.title = isSelected ? '取消选择该集' : '选择该集';
      cb.setAttribute('aria-label', cb.title);
      cb.addEventListener('click', function (ev) { ev.stopPropagation(); });
      cb.addEventListener('change', (function (idx) {
        return function () {
          if (batchStarted) return;
          batchData.selected[idx] = this.checked;
          renderBatchList(states);
        };
      })(i));
      var name = document.createElement('div');
      name.className = 'batch-item-name';
      name.textContent = label;
      name.title = label;
      var sz = document.createElement('span');
      sz.className = 'batch-item-size';
      sz.textContent = batchRowSizeText(p);
      var st = document.createElement('div');
      var key = isSelected ? ((states[i] && states[i].status) || 'queued') : 'skipped';
      st.className = 'batch-item-state ' + key;
      var map = { queued: '等待中', running: '下载中…', done: '✅ 完成', error: '❌ 失败', cancelled: '已取消', skipped: '未选择' };
      st.textContent = map[key] || key;
      st.title = (states[i] && states[i].note) || '';
      var noteText = (states[i] && states[i].note && key === 'error') ? states[i].note : '';
      row.appendChild(cb);
      row.appendChild(name);
      row.appendChild(sz);
      row.appendChild(st);
      if (noteText) {
        var nt = document.createElement('div');
        nt.className = 'batch-item-note';
        nt.textContent = noteText;
        row.appendChild(nt);
      }
      if (!batchStarted) {
        row.addEventListener('click', (function (idx) {
          return function (ev) {
            if (ev.target && ev.target.classList && ev.target.classList.contains('batch-check')) return;
            batchData.selected[idx] = !batchData.selected[idx];
            renderBatchList(states);
          };
        })(i));
      }
      batchList.appendChild(row);
    }
    updateBatchStartLabel();
    updateBatchSizeText();
  }
  // 批量开始：为每集生成独立 source 快照，全部并发入队，由全局调度器控制并发上限
  function startBatch() {
    if (!batchData || batchStarted || batchActive) return;
    var type = (batchTypeSeg.querySelector('.seg-btn.active') || { dataset: { type: 'video' } }).dataset.type || 'video';
    // 同步批量面板选项 → 全局（下载逻辑读取全局控件）
    if (batchQn && qnSelect && type === 'video') qnSelect.value = batchQn.value;
    if (batchEnc && encSelect) encSelect.value = batchEnc.value;
    if (batchAf && afSelect) afSelect.value = batchAf.value;
    if (batchAq && aqSelect) aqSelect.value = batchAq.value;
    if (batchThread && threadSelect) threadSelect.value = batchThread.value;
    if (batchFmt && fmtSelect) fmtSelect.value = batchFmt.value;
    // 这几个值刚被批量面板覆盖成全局设置，偏好也要一起落盘，
    // 否则批量里设的 16 线程 / H.265 到下次启动又变回默认（与主面板不一致）
    savePref('qn', qnSelect.value);
    savePref('enc', encSelect.value);
    savePref('af', afSelect.value);
    savePref('aq', aqSelect.value);
    savePref('threads', threadSelect.value);
    // 类型 seg 同步
    typeSeg.querySelectorAll('.seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-type') === type);
    });
    optVideo.hidden = type !== 'video';
    optEnc.hidden = type !== 'video' || IS_ANDROID;
    optAudio.hidden = type !== 'audio';
    optAq.hidden = !(type === 'audio' && afSelect.value === 'mp3');
    ['opt-clip', 'opt-extra'].forEach(function (id) { var element = $(id); if (element) element.hidden = type !== 'video' || IS_ANDROID; });

    batchActive = true;
    batchStarted = true;
    var list = batchData.list;
    var picked = [];
    for (var pi = 0; pi < list.length; pi++) {
      if (!batchData.selected || batchData.selected[pi]) picked.push(pi);
    }
    if (!picked.length) {
      batchActive = false;
      batchStarted = false;
      updateBatchStartLabel();
      showToast('请至少勾选一集再开始下载', 'warn');
      return;
    }
    var n = picked.length;
    var baseSource = JSON.parse(JSON.stringify(current));
    var pref = {
      qn: Number(batchQn && batchQn.value) || Number(qnSelect.value) || 80,
      threads: Number(batchThread && batchThread.value) || currentThreads(),
      enc: (batchEnc && batchEnc.value) || 'auto',
      format: (batchFmt && batchFmt.value) || 'mp4',
      clip: '',
      af: (batchAf && batchAf.value) || 'm4a',
      aq: Number(batchAq && batchAq.value) || 192,
      danmaku: false,
      subtitle: false,
      audioPref: (batchData.isSeason && $('pgc-audio')) ? $('pgc-audio').value : 'high'
    };
    var states = list.map(function (_, idx) {
      return { status: (batchData.selected && batchData.selected[idx]) ? 'queued' : 'skipped' };
    });
    var runId = ++batchRunToken;
    batchStates = states;
    batchWasCanceled = false;
    var finished = 0;
    renderBatchList(states);

    var finishOne = function () {
      finished++;
      if (finished < n) return;
      batchActive = false;
      updateBatchStartLabel();
      if (!batchWasCanceled) showToast('✅ 批量下载已全部结束（' + n + ' 个任务）', 'ok');
    };

    // 监听单个任务状态；任务取消后会被移出 tasks 列表，因此同时检查 cancelled 标记
    var watchTask = function (t, rowIdx) {
      var stopped = false;
      var tick = function () {
        if (stopped) return;
        var terminal = t.status === 'done' || t.status === 'error' || t.status === 'cancelled';
        if (terminal || t.cancelled) {
          stopped = true;
          clearInterval(iv);
          states[rowIdx] = { status: terminal ? t.status : 'cancelled' };
          renderBatchList(states);
          finishOne();
          return;
        }
        var shown = states[rowIdx] ? states[rowIdx].status : '';
        if (shown !== t.status) {
          states[rowIdx] = { status: t.status, note: t.status === 'queued' ? '等待中（并发上限 ' + maxConcurrent + '）' : '' };
          renderBatchList(states);
        }
      };
      var iv = setInterval(tick, 250);
      tick();
    };

    var startItem = function (p, rowIdx) {
      var fileBase = batchData.isSeason
        ? pgcBatchFileBase(baseSource.seasonTitle || baseSource.title, p, rowIdx)
        : videoBatchFileBase(p, baseSource.title);
      var source = JSON.parse(JSON.stringify(baseSource));
      source.bvid = p.bvid || baseSource.bvid;
      source.aid = p.aid || baseSource.aid;
      source.cid = p.cid || null;
      source.epId = batchData.isSeason ? (p.ep_id || p.id || null) : null;
      source.pageIndex = rowIdx;
      source.title = fileBase;
      var t = createTask(safeName(fileBase), batchData.isSeason ? (baseSource.isMovie ? '电影' : '番剧') : '分P', source);
      t.type = type;
      t._part = '';   // 显式置空：不再给文件名追加 [P1 · xxx] 或 [集名]
      t.settings = Object.assign({}, pref);
      states[rowIdx] = { status: 'running' };
      renderBatchList(states);
      try {
        queueTask(t, function () { runTaskByType(t); });
      } catch (e) {
        setTaskStatus(t, 'error', '启动失败');
        setTaskNote(t, 'fail', e && e.message ? e.message : '未知错误');
        states[rowIdx] = { status: 'error', note: '启动失败' };
        renderBatchList(states);
        finishOne();
        return;
      }
      watchTask(t, rowIdx);
    };

    var enqueueItem = function (p, rowIdx) {
      var stale = function () { return runId !== batchRunToken; };
      var cancelledBeforeStart = function () {
        states[rowIdx] = { status: 'cancelled' };
        renderBatchList(states);
        finishOne();
      };
      // 合集 API 不返回 cid：先补全（含标题/时长）再开始下载，避免任务启动即失败
      if (!p.cid && p.bvid) {
        states[rowIdx] = { status: 'queued', note: '正在获取视频信息…' };
        renderBatchList(states);
        viewByVideo({ bvid: p.bvid, aid: p.aid }).then(function (d) {
          if (stale()) { cancelledBeforeStart(); return; }
          if (!d || !d.cid) throw new Error('未获取到该视频信息');
          p.cid = d.cid;
          if (d.aid) p.aid = d.aid;
          startItem(p, rowIdx);
        }).catch(function (e) {
          if (stale()) { cancelledBeforeStart(); return; }
          states[rowIdx] = { status: 'error', note: (e && e.message ? e.message : '获取视频信息失败') };
          renderBatchList(states);
          finishOne();
        });
        return;
      }
      if (stale()) { cancelledBeforeStart(); return; }
      startItem(p, rowIdx);
    };

    showToast('⏳ 已加入 ' + n + ' 个下载任务（同时最多 ' + maxConcurrent + ' 项，其余自动排队）', 'ok');
    for (var k = 0; k < picked.length; k++) enqueueItem(list[picked[k]], picked[k]);
  }
  if (btnAll) {
    btnAll.addEventListener('click', openBatchPanel);
  }
  if (batchStart) batchStart.addEventListener('click', startBatch);
  if (batchDownloadAll) batchDownloadAll.addEventListener('click', function () {
    if (!batchData || batchStarted || batchActive) return;
    batchData.selected = batchData.list.map(function () { return true; });
    renderBatchList(batchData.list.map(function () { return { status: 'queued' }; }));
    startBatch();
  });
  if (batchBack) batchBack.addEventListener('click', function () {
    if (batchActive) { showToast('批量下载仍在进行，返回后任务会继续在下载任务列表显示', 'warn'); }
    closeBatchPanel();
  });
  if (batchCancelAll) batchCancelAll.addEventListener('click', cancelAllTasks);

  /* ---------- v1.4：合集/收藏夹列表面板 ---------- */
  if (listBack) listBack.addEventListener('click', function () {
    // 从单视频详情返回列表，或从列表返回主菜单
    listPanel.hidden = true;
    if (listPager) listPager.hidden = true;
    if (resultEl) resultEl.hidden = true;
    mainContainer.hidden = false;
    listState = null;
    setFinderState('idle');
    setStatus('', '');
  });
  if (listCheckAll) listCheckAll.addEventListener('click', function () {
    if (!listState) return;
    listState.items.forEach(function (it) { listState.checked[it.bvid] = true; });
    renderListTable(); updateListDlBtn();
  });
  if (listUncheckAll) listUncheckAll.addEventListener('click', function () {
    if (!listState) return;
    listState.checked = {};
    renderListTable(); updateListDlBtn();
  });
  if (listDlSelected) listDlSelected.addEventListener('click', downloadSelectedListItems);
  if (listTypeSeg) listTypeSeg.addEventListener('click', function (ev) {
    var btn = ev.target.closest ? ev.target.closest('.seg-btn') : null;
    if (!btn) return;
    listTypeSeg.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.toggle('active', b === btn); });
    syncListTypeUi();
  });
  if (listAf) listAf.addEventListener('change', function () {
    var aq = $('list-opt-aq');
    if (aq) aq.hidden = listAf.value !== 'mp3';
  });
  if (listCancelAll) listCancelAll.addEventListener('click', cancelAllTasks);

  /* ---------- v1.4：返回主菜单（保留本次下载历史） ---------- */
  function goHome() {
    if (watchPage && !watchPage.hidden) closeWatch();
    if (pgcPage) pgcPage.hidden = true;
    document.body.classList.remove('pgc-open');
    pgcReturnAfterBatch = false;
    pgcActiveKey = '';
    pgcFilterMode = 'full';
    if (listPanel) listPanel.hidden = true;
    if (listPager) listPager.hidden = true;
    if (batchPanel) batchPanel.hidden = true;
    document.body.classList.remove('overlay-active');
    if (historyPanel) historyPanel.hidden = true;
    if (settingsPanel) settingsPanel.hidden = true;
    if (settingsMask) settingsMask.hidden = true;
    if (queuePanel) queuePanel.hidden = true;
    if (resultEl) resultEl.hidden = true;
    if (mainContainer) mainContainer.hidden = false;
    listState = null;
    current = null;
    inputEl.value = '';
    if (clearBtn) clearBtn.hidden = true;
    setFinderState('idle');
    setStatus('', '');
    if (pgcSearchInput) pgcSearchInput.value = '';
    if (pgcSearchClear) pgcSearchClear.hidden = true;
    if (contentMode === 'hot') {
      if (hotPage) hotPage.hidden = false;
      if (pgcSearchPage) pgcSearchPage.hidden = true;
      if (videoWorkspace) videoWorkspace.hidden = true;
      if (!popularState.loaded && !popularState.loading) loadPopular({ force: true });
    } else if (contentMode === 'up') {
      if (upSearchPage) upSearchPage.hidden = false;
      if (pgcSearchPage) pgcSearchPage.hidden = true;
      if (hotPage) hotPage.hidden = true;
      if (videoWorkspace) videoWorkspace.hidden = true;
    } else if (contentMode !== 'video') {
      if (pgcSearchPage) pgcSearchPage.hidden = false;
      if (hotPage) hotPage.hidden = true;
      if (videoWorkspace) videoWorkspace.hidden = true;
      clearPgcSearchResults();
      updatePgcSearchLabels(contentMode);
    } else {
      if (pgcSearchPage) pgcSearchPage.hidden = true;
      if (hotPage) hotPage.hidden = true;
      if (videoWorkspace) videoWorkspace.hidden = false;
    }
    showToast('已返回主菜单', 'ok');
  }
  if (homeBtn) homeBtn.addEventListener('click', goHome);

  /* ---------- v1.4：一键中断/取消所有 ---------- */
  if (tasksCancelAll) tasksCancelAll.addEventListener('click', cancelAllTasks);
  if ($('tasks-pause-all')) $('tasks-pause-all').addEventListener('click', pauseAllTasks);
  if ($('tasks-continue-all')) $('tasks-continue-all').addEventListener('click', continueAllTasks);
  // 初始：无活跃任务时隐藏中断按钮
  (function () {
    var alive0 = tasks.filter(function (t) { return ['done', 'error', 'cancelled'].indexOf(t.status) < 0; });
    if (tasksCancelAll) tasksCancelAll.hidden = alive0.length === 0;
    if (batchCancelAll) batchCancelAll.hidden = alive0.length === 0;
    if (listCancelAll) listCancelAll.hidden = alive0.length === 0;
  })();

  /* ---------- v1.4：同时下载数上限（设置） ---------- */
  function applyMaxConcurrent(v) {
    var before = maxConcurrent;
    maxConcurrent = Math.max(1, Math.min(16, Number(v) || 8));
    if (maxConcurrentSelect) maxConcurrentSelect.value = String(maxConcurrent);
    if (concNote) {
      var mem = (typeof navigator !== 'undefined' && navigator.deviceMemory) ? navigator.deviceMemory : 0;
      var suggest = mem >= 16 ? 12 : mem >= 8 ? 8 : mem >= 4 ? 4 : 2;
      concNote.textContent = T('concNote', maxConcurrent, maxConcurrent) +
        (mem ? T('concNoteHint', mem, suggest) : '');
    }
    // 上限调高后必须立刻补位：否则排队中的任务要等某个正在下的任务结束才动，
    // 用户看到的是「上限改成 12 了，可队列里还是只有原来那几条在跑」。
    if (maxConcurrent > before && taskQueue.length && typeof pumpQueue === 'function') pumpQueue();
  }
  try {
    var savedConc = Number(localStorage.getItem('bili_max_concurrent') || 8);
    applyMaxConcurrent(savedConc);
  } catch (e) { applyMaxConcurrent(8); }
  var searchPageSizeSelect = $('search-page-size');
  if (searchPageSizeSelect) {
    var _sps = Number(localStorage.getItem('bili_search_page_size') || 30);
    if (_sps >= 10 && _sps <= 100) searchPageSizeSelect.value = String(_sps);
    searchPageSizeSelect.addEventListener('change', function () {
      localStorage.setItem('bili_search_page_size', searchPageSizeSelect.value);
      showToast('搜索每页数量已设为 ' + searchPageSizeSelect.value, 'ok');
    });
  }
  if (maxConcurrentSelect) maxConcurrentSelect.addEventListener('change', function () {
    applyMaxConcurrent(maxConcurrentSelect.value);
    try { localStorage.setItem('bili_max_concurrent', String(maxConcurrent)); } catch (e) { }
    showToast('同时下载数上限已设为 ' + maxConcurrent, 'ok');
  });
  // 批量面板：类型切换显示对应选项
  if (batchTypeSeg) {
    batchTypeSeg.addEventListener('click', function (e) {
      var btn = e.target.closest('.seg-btn');
      if (!btn) return;
      batchTypeSeg.querySelectorAll('.seg-btn').forEach(function (b) {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
      });
      var type = btn.dataset.type;
      var v = $('batch-opt-video'), en = $('batch-opt-enc'), fm = $('batch-opt-format'), au = $('batch-opt-audio'), aq = $('batch-opt-aq');
      if (v) v.hidden = type !== 'video';
      if (en) en.hidden = type !== 'video' || IS_ANDROID;
      if (fm) fm.hidden = type !== 'video' || IS_ANDROID;
      if (au) au.hidden = type !== 'audio';
      if (aq) aq.hidden = !(type === 'audio' && batchAf.value === 'mp3');
      updateBatchSizeText();
      if (batchData) renderBatchList(batchStates || []);
    });
    if (batchAf) {
      batchAf.addEventListener('change', function () {
        var aq = $('batch-opt-aq');
        if (aq) aq.hidden = batchAf.value !== 'mp3';
        updateBatchSizeText();
        if (batchData) renderBatchList(batchStates || []);
      });
    }
    if (batchQn) batchQn.addEventListener('change', function () { updateBatchSizeText(); if (batchData) renderBatchList(batchStates || []); });
    if (batchAq) batchAq.addEventListener('change', function () { updateBatchSizeText(); if (batchData) renderBatchList(batchStates || []); });
  }

  /* ---------- v1.2：导出信息（功能5 · 功能18） ---------- */
  function exportVideoInfo() {
    if (!current) { showToast('请先解析视频', 'warn'); return; }
    var page = current.pages && current.pages[current.pageIndex];
    var info = {
      title: current.title,
      bvid: current.bvid,
      aid: current.aid,
      up: current.up,
      duration: current.duration,
      views: (current.stat && current.stat.view) || 0,
      danmaku: (current.stat && current.stat.danmaku) || 0,
      likes: (current.stat && current.stat.like) || 0,
      pubdate: current.pubdate,
      page: page ? page.page : 1,
      part: page ? page.part : '',
      exportTime: new Date().toISOString(),
      summary: '《' + current.title + '》由 UP 主 ' + current.up + ' 发布于 ' + (current.pubdate ? new Date(current.pubdate * 1000).toLocaleDateString('zh-CN') : '未知') + '，时长 ' + fmtDur(current.duration) + '，播放量 ' + fmtCount((current.stat && current.stat.view) || 0) + '，弹幕 ' + fmtCount((current.stat && current.stat.danmaku) || 0) + '。'
    };
    var fn = safeName(current.title) + '_info';
    if (window.biliAPI && window.biliAPI.exportInfo) {
      window.biliAPI.exportInfo({ filename: fn, info: info, coverUrl: current.pic }).then(function (r) {
        if (r && r.ok) showToast('✅ 已导出信息' + (r.cover ? ' + 封面' : (r.coverError ? '（封面未导出：' + r.coverError + '）' : '')) + '：' + r.json, 'ok');
        else showToast('❌ ' + ((r && r.error) || '导出失败'), 'fail');
      }).catch(function () { showToast('❌ 导出失败', 'fail'); });
    } else {
      // 网页版：下载 JSON
      saveBlob(new Blob([JSON.stringify(info, null, 2)], { type: 'application/json' }), fn + '.json', null, {});
      showToast('✅ 已导出信息 JSON', 'ok');
    }
  }
  if (btnExport) btnExport.addEventListener('click', exportVideoInfo);

  /* ---------- v1.2：代理测速（功能7） ---------- */
  if (speedtestBtn) {
    speedtestBtn.addEventListener('click', function () {
      speedtestBtn.disabled = true;
      speedtestBtn.textContent = '测速中…';
      var p = proxyBase();
      var t0 = Date.now();
      fetch(p + '/status', { credentials: 'omit' }).then(function (r) { return r.json(); }).then(function () {
        var ms = Date.now() - t0;
        showToast('✅ 代理延迟：' + ms + ' ms', 'ok');
      }).catch(function () {
        showToast('❌ 代理不可达', 'fail');
      }).finally(function () {
        speedtestBtn.disabled = false;
        speedtestBtn.textContent = '⚡ 代理测速';
      });
    });
  }

  /* ---------- v1.2：收藏夹（功能10，登录后可用） ---------- */
  if (favBtn) {
    favBtn.addEventListener('click', function () {
      favList.innerHTML = '<div class="fav-loading">读取中…</div>';
      var uid = null;
      fetch(proxyBase() + '/login-cookies', { credentials: 'omit' }).then(function (r) { return r.json(); })
        .then(function (j) {
          var lg = (j && j.login) || {};
          if (!lg.logged || !lg.uid) throw new Error('请先登录（设置 → 登录哔哩哔哩）');
          uid = lg.uid;
          var u = proxyBase() + '/api?url=' + encodeURIComponent('https://api.bilibili.com/x/v3/fav/folder/created/list-all?up_mid=' + uid);
          return fetch(u, { credentials: 'omit' });
        }).then(function (r) { return r.json(); })
        .then(function (j) {
          var list = (j && j.data && j.data.list) || [];
          if (j && j.code && j.code !== 0) throw new Error('B 站返回：' + (j.message || j.code));
          if (!list.length) throw new Error('暂无收藏夹');
          favList.innerHTML = '';
          list.slice(0, 10).forEach(function (f) {
            var row = document.createElement('div');
            row.className = 'fav-item';
            // 收藏夹网址（功能：显示并一键复制）
            var favUrl = 'https://space.bilibili.com/' + uid + '/favlist?fid=' + f.id;
            var head = document.createElement('div');
            head.className = 'fav-head';
            head.innerHTML = '<span class="fav-title"></span>';
            head.querySelector('.fav-title').textContent = f.title + '（' + f.media_count + '）';
            row.appendChild(head);
            var urlRow = document.createElement('div');
            urlRow.className = 'fav-url';
            var a = document.createElement('span');
            a.textContent = favUrl;
            a.title = favUrl;
            var cp = document.createElement('button');
            cp.type = 'button';
            cp.className = 'mini-btn';
            cp.textContent = '复制网址';
            cp.addEventListener('click', function (ev) {
              ev.stopPropagation();
              copyText(favUrl);
            });
            urlRow.appendChild(a);
            urlRow.appendChild(cp);
            row.appendChild(urlRow);
            row.title = '点击下载其中前 20 个视频';
            row.addEventListener('click', function () { loadFavVideos(f.id, f.title); });
            favList.appendChild(row);
          });
          if (favNote) favNote.textContent = '共 ' + list.length + ' 个收藏夹，点击条目加载视频（前 10 个显示），点「复制网址」可复制收藏夹链接';
        }).catch(function (e) {
          favList.innerHTML = '<div class="fav-loading" style="color:#c0392b">' + escHtml(e.message) + '</div>';
        });
    });
  }
  function copyText(txt) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { showToast('✅ 网址已复制', 'ok'); }).catch(function () { fallbackCopy(txt); });
    } else {
      fallbackCopy(txt);
    }
  }
  function fallbackCopy(txt) {
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast('✅ 网址已复制', 'ok');
    } catch (e) {
      showToast('复制失败，请手动复制', 'fail');
    }
  }
  function loadFavVideos(mediaId, name) {
    favList.innerHTML = '<div class="fav-loading">加载收藏夹视频…</div>';
    var u = proxyBase() + '/api?url=' + encodeURIComponent('https://api.bilibili.com/x/v3/fav/resource/list?media_id=' + mediaId + '&pn=1&ps=20');
    fetch(u, { credentials: 'omit' }).then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.code && j.code !== 0) throw new Error('B 站返回：' + (j.message || j.code));
        var list = (j && j.data && j.data.medias) || [];
        if (!list.length) throw new Error('该收藏夹暂无视频');
        favList.innerHTML = '';
        list.forEach(function (m) {
          var row = document.createElement('div');
          row.className = 'fav-item';
          var bvid = m.bvid;
          row.textContent = m.title;
          row.title = '点击解析并下载';
          row.addEventListener('click', function () {
            inputEl.value = bvid;
            // 走与「解析」按钮同一个入口；旧写法调用不存在的 parseUrl()，
            // 点标题只会抛 ReferenceError，收藏夹等于不可用
            startParse(bvid);
          });
          favList.appendChild(row);
        });
        if (favNote) favNote.textContent = '收藏夹「' + name + '」前 20 个视频，点击解析下载';
      }).catch(function (e) {
        favList.innerHTML = '<div class="fav-loading" style="color:#c0392b">' + escHtml(e.message) + '</div>';
      });
  }

  /* ---------- v1.2：设置导出 / 导入（功能12） ---------- */
  function collectSettings() {
    // v1.10.4：把下载偏好也带上（旧版只导出 8 项，换机器后清晰度、编码、音频、线程全部丢失）
    return {
      version: APP_VERSION,
      proxyMode: proxyModeSelect ? proxyModeSelect.value : '',
      customProxy: customProxyInput ? customProxyInput.value : '',
      threads: threadSelect ? threadSelect.value : '',
      fmt: fmtSelect ? fmtSelect.value : '',
      qn: qnSelect ? qnSelect.value : '',
      enc: encSelect ? encSelect.value : '',
      af: afSelect ? afSelect.value : '',
      aq: aqSelect ? aqSelect.value : '',
      lang: langSelect ? langSelect.value : '',
      theme: currentThemeMode(),
      rateKbps: rateLimitInput ? rateLimitInput.value : '',
      cacheLock: cacheLock ? cacheLock.checked : false,
      maxConcurrent: String(maxConcurrent),
      searchPageSize: searchPageSizeSelect ? searchPageSizeSelect.value : ''
    };
  }
  if (setExport) {
    setExport.addEventListener('click', function () {
      var s = collectSettings();
      if (window.biliAPI && window.biliAPI.exportSettings) {
        window.biliAPI.exportSettings(s).then(function (r) {
          if (r && r.ok) showToast('✅ 设置已导出：' + r.path, 'ok');
          else if (r && r.canceled) { }
          else showToast('❌ 导出失败', 'fail');
        }).catch(function () { showToast('❌ 导出失败', 'fail'); });
      } else {
        saveBlob(new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' }), 'bili-settings.json', null, {});
      }
    });
  }
  // v1.5：自动更新——检测 GitHub Releases 最新版
  var APP_VERSION = '1.10.22';
  var UPDATE_TS_KEY = 'bili_update_ts';
  var updateInfo = $('update-info');
  var appVersionEl = $('app-version');
  if (appVersionEl) appVersionEl.textContent = 'v' + APP_VERSION;
  function openReleasePage(url) {
    if (window.biliAPI && window.biliAPI.openExternal) {
      window.biliAPI.openExternal(url).then(function (ok) { if (!ok) window.open(url, '_blank'); });
    } else {
      window.open(url, '_blank');
    }
  }
  function fmtMB(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }
  /* 更新面板用一个显式状态机，避免「下载完成」后按钮同时挂着两个点击处理
   * （旧写法 addEventListener + onclick 并存，点一次「重启并安装」会再触发一次下载）： */
  var updateState = null;   // 最近一次检查结果（切语言后据此重渲染）
  var updatePhase = '';     // '' | downloading | ready | installing | failed
  var updateStaged = null;  // 已校验的本地补丁
  var updateErr = '';       // 最近一次失败的原文
  var updateErrKind = 'download'; // download | apply，失败文案要说清是下载还是安装

  function updateUi() {
    var st = updateState;
    var btn = document.getElementById('update-download');
    var note = document.getElementById('update-progress');
    if (!st || !st.patch || !btn) return;
    var size = fmtMB(st.patch.size);
    if (updatePhase === 'downloading') {
      btn.disabled = true; btn.textContent = T('upDlBtnBusy');
      if (note && !note.textContent) note.textContent = T('upPreparing');
    } else if (updatePhase === 'installing') {
      btn.disabled = true; btn.textContent = T('upInstalling');
    } else if (updatePhase === 'ready') {
      btn.disabled = false; btn.textContent = T('upRestart');
      if (note) note.textContent = T('upReady', size);
    } else if (updatePhase === 'failed') {
      btn.disabled = false; btn.textContent = T('upRetry');
      if (note) note.textContent = T(updateErrKind === 'apply' ? 'upApplyFail' : 'upFail', updateErr || '网络错误');
    } else {
      btn.disabled = false; btn.textContent = T('upDlBtn', size);
      if (note) note.textContent = T('upDlNote');
    }
  }

  function renderUpdateFound(state) {
    var infoEl = updateInfo;
    if (!infoEl) return;
    // 已下载好的补丁属于旧版本时（比如下好 1.10.16 还没重启，又出了 1.10.17）必须丢弃旧暂存并离开 ready：
    // 否则按钮仍显示「重启并安装」，点下去拿旧文件对新 sha256 必然校验失败，之后一直卡在
    // 「校验失败 ↔ 补丁已就绪」，连新版本都下载不了，只能重启软件。
    if (updateStaged && state && state.latest && updateStaged.version !== state.latest) {
      updateStaged = null;
      updatePhase = '';
      updateErr = '';
    }
    updateState = state;
    var patch = state && state.patch;
    var html = T('upNewFound', '<b>v' + escHtml(state.latest) + '</b>', 'v' + escHtml(state.current));
    var assets = (state.assets || []).filter(function (a) { return a && a.name && /\.(exe|zip|apk)$/i.test(a.name); });
    if (patch) {
      html += '<div class="update-patch">' +
        '<button type="button" class="mini-btn" id="update-download"></button>' +
        '<span class="update-patch-note" id="update-progress"></span>' +
        '</div>';
    } else if (state.patchError) {
      html += '<div class="update-patch-note">' + escHtml(state.patchError) + '</div>';
    }
    if (state.releaseUrl) {
      html += '<div style="margin-top:2px"><a href="javascript:void(0)" data-url="' +
        escHtml(state.releaseUrl) + '" class="update-asset">' + T('upReleaseNotes') + '</a></div>';
    }
    if (assets.length) {
      html += '<div style="margin-top:6px;font-size:12px;line-height:1.9">' + T('upFullPkg') + ' ';
      assets.forEach(function (a, i) {
        html += '<a href="javascript:void(0)" data-url="' + escHtml(a.url) + '" class="update-asset">' + escHtml(a.name) + '</a>' + (i < assets.length - 1 ? ' ｜ ' : '');
      });
      html += '</div>';
    }
    if (patch && !/^(downloading|ready|installing)$/.test(updatePhase)) updatePhase = '';
    infoEl.innerHTML = html;
    updateUi();
    // 一个事件委托入口：按 id / class 分派，重渲染后不会残留旧监听
    infoEl.onclick = function (ev) {
      var target = ev.target;
      if (target && target.id === 'update-download') return onUpdatePrimary();
      var link = target && target.closest ? target.closest('.update-asset') : null;
      if (link) return openReleasePage(link.getAttribute('data-url'));
    };
  }

  function onUpdatePrimary() {
    if (updatePhase === 'downloading' || updatePhase === 'installing') return;
    if (updatePhase === 'ready') return applyIncrementalUpdate();
    if (updatePhase === 'failed') updateErr = '';
    startIncrementalUpdate(updateState);
  }

  function startIncrementalUpdate(state) {
    var note = document.getElementById('update-progress');
    if (!state || !state.patch || !window.biliAPI || !window.biliAPI.updateDownload) return;
    updatePhase = 'downloading';
    updateErr = '';
    updateErrKind = 'download';
    updateUi();
    if (note) note.textContent = T('upPreparing');
    if (window.biliAPI.onUpdateProgress) {
      window.biliAPI.onUpdateProgress(function (p) {
        // 重新渲染后旧节点已脱离文档，必须每次重新取，否则进度停在「准备下载…」
        var live = document.getElementById('update-progress');
        if (!live || updatePhase !== 'downloading') return;
        var total = Number(p && p.total) || state.patch.size;
        var pct = total ? Math.min(100, Math.round((Number(p.received) || 0) / total * 100)) : 0;
        var speed = p && p.speed ? (' · ' + fmtMB(p.speed) + '/s') : '';
        live.textContent = T('upProgress', pct, fmtMB(p && p.received), fmtMB(total)) + speed;
      });
    }
    window.biliAPI.updateDownload({ patch: state.patch }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || '下载失败');
      updateStaged = res;
      updatePhase = 'ready';
      updateUi();
      showToast(T('upDoneToast'), 'ok');
    }).catch(function (err) {
      updatePhase = 'failed';
      updateErr = (err && err.message) || '网络错误';
      updateUi();
      showToast(T('upFail', updateErr), 'fail');
    });
  }

  function applyIncrementalUpdate() {
    if (updatePhase !== 'ready' || !updateStaged) return;
    updatePhase = 'installing';
    updateUi();
    window.biliAPI.updateApply({ path: updateStaged.path, sha256: updateState.patch.sha256 }).then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.error) || '未知错误');
      // 成功时主进程会退出重启，这里不需要再改状态
    }).catch(function (err) {
      // 安装没成（例如在 UAC 里点了「否」）：保留已下好的补丁，允许直接重试
      updatePhase = updateStaged ? 'ready' : 'failed';
      updateErrKind = 'apply';
      updateErr = (err && err.message) || '未知错误';
      updateUi();
      showToast(T('upApplyFail', updateErr), 'fail');
    });
  }
  /* 无 Electron 桥（网页 / 油猴）时的旧逻辑：只列发布页与整包直链 */
  function checkUpdateLegacy(manual) {
    var infoEl = updateInfo || document.getElementById('update-info');
    if (infoEl && manual) infoEl.textContent = T('upChecking');
    fetch('https://api.github.com/repos/GenshinplayerDom/bilibili-downloader/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (rel) {
        var tag = String(rel.tag_name || '').replace(/^v/i, '');
        if (isNewerVersion(tag, APP_VERSION)) {
          renderUpdateFound({
            latest: tag,
            current: APP_VERSION,
            assets: (rel.assets || []).filter(function (a) { return a && a.name && a.browser_download_url; })
              .map(function (a) { return { name: a.name, size: a.size, url: a.browser_download_url }; }),
            patchError: curLang === 'en' ? 'Incremental update is not available in the web version — use the full installer' : '网页版不支持增量更新，请下载完整安装包'
          });
          showToast('🆕 ' + T('upNewFound', 'v' + tag, 'v' + APP_VERSION), 'warn');
        } else {
          if (infoEl) infoEl.textContent = manual ? T('upLatest', 'v' + APP_VERSION) : infoEl.textContent;
          if (manual) showToast(T('upLatest', 'v' + APP_VERSION), 'ok');
        }
      })
      .catch(function (err) {
        if (infoEl && manual) infoEl.textContent = T('upCheckFail', (err && err.message) || '网络错误');
      });
  }
  function isNewerVersion(latest, current) {
    var a = String(current || '').split('.').map(Number);
    var b = String(latest || '').split('.').map(Number);
    for (var i = 0; i < 3; i++) {
      if ((b[i] || 0) !== (a[i] || 0)) return (b[i] || 0) > (a[i] || 0);
    }
    return false;
  }
  var updateChecking = false;
  var updateToastedVersion = '';
  function checkUpdate(manual) {
    var infoEl = updateInfo || document.getElementById('update-info');
    if (updateChecking) {
      // 启动自动检查与手动点击可能撞在一起，只保留第一次请求，避免两次结果互相覆盖
      if (manual && infoEl) infoEl.textContent = T('upChecking');
      return;
    }
    if (manual && infoEl) infoEl.textContent = T('upChecking');
    if (!window.biliAPI || !window.biliAPI.updateCheck) return checkUpdateLegacy(manual);
    updateChecking = true;
    var checkOk = false;   // 只有真正拿到结果才记时间戳，见下方 finally 的说明
    window.biliAPI.updateCheck().then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || '检查更新失败');
      checkOk = true;
      if (res.newer) {
        // 正在下载 / 安装时只更新状态，不重渲染打断进度
        if (updatePhase === 'downloading' || updatePhase === 'installing') updateState = res;
        else renderUpdateFound(res);
        if (updateToastedVersion !== res.latest) {
          updateToastedVersion = res.latest;
          showToast('🆕 ' + T('upNewFound', 'v' + res.latest, 'v' + APP_VERSION) + (res.patch ? ' · ' + fmtMB(res.patch.size) : ''), 'warn');
        }
      } else if (infoEl) {
        infoEl.textContent = manual ? T('upLatest', 'v' + APP_VERSION) : infoEl.textContent;
        if (manual) showToast(T('upLatest', 'v' + APP_VERSION), 'ok');
      }
    }).catch(function (err) {
      if (infoEl && manual) infoEl.textContent = T('upCheckFail', (err && err.message) || '网络错误');
    }).then(function () {
      updateChecking = false;
      // 只有检查成功才记时间戳。之前这里无条件写入：一次网络抖动（国内连 GitHub 很常见）
      // 就会把「今天已经查过」记下来，启动时那个 24 小时闸门随即将自动检查压到明天，
      // 用户只能手动点——注释写的是「请求失败下次仍会重试」，实际做不到。
      if (!checkOk) return;
      try { localStorage.setItem(UPDATE_TS_KEY, String(Date.now())); } catch (e) { }
    });
  }
  var checkUpdateBtn = $('check-update-btn');
  if (checkUpdateBtn) checkUpdateBtn.addEventListener('click', function () { checkUpdate(true); });
  // 启动自动检查：每天最多一次
  (function () {
    var last = 0;
    try { last = Number(localStorage.getItem(UPDATE_TS_KEY) || 0); } catch (e) { }
    if (Date.now() - last > 86400000) setTimeout(function () { checkUpdate(false); }, 8000);
  })();
  // 长开不关的用户也能收到新版本：每 6 小时复查一次（窗口不可见时跳过）
  setInterval(function () {
    if (document.visibilityState === 'visible') checkUpdate(false);
  }, 6 * 3600 * 1000);

  // 开源声明：点击 GitHub 仓库链接用系统浏览器打开
  var githubLink = $('github-link');
  if (githubLink) {
    githubLink.addEventListener('click', function () {
      var url = 'https://github.com/GenshinplayerDom/bilibili-downloader';
      if (window.biliAPI && window.biliAPI.openExternal) {
        window.biliAPI.openExternal(url).then(function (ok) {
          if (!ok) window.open(url, '_blank');
        }).catch(function () { window.open(url, '_blank'); });
      } else {
        window.open(url, '_blank');
      }
    });
  }
  if (setImport) {
    setImport.addEventListener('click', function () {
      var apply = function (s) {
        if (!s) return;
        // 代理方式不是普通表单值：主进程按它切换代理，赋值不会触发 change，
        // 旧版导入后界面显示改了、实际下载仍走旧代理，必须显式派发一次。
        if (proxyModeSelect && s.proxyMode && proxyModeSelect.value !== s.proxyMode) {
          proxyModeSelect.value = s.proxyMode;
          proxyModeSelect.dispatchEvent(new Event('change'));
        }
        if (customProxyInput && s.customProxy) {
          customProxyInput.value = s.customProxy;
          customProxyInput.dispatchEvent(new Event('change'));
        }
        if (setSelectValue(threadSelect, s.threads)) savePref('threads', threadSelect.value);
        // 清晰度选项随解析结果重建，导入时可能还没有选项：无论能否立即选中都先记下来
        if (s.qn) { savePref('qn', s.qn); setSelectValue(qnSelect, s.qn); }
        if (setSelectValue(encSelect, s.enc)) savePref('enc', encSelect.value);
        if (setSelectValue(afSelect, s.af) && optAq) { optAq.hidden = afSelect.value !== 'mp3'; savePref('af', afSelect.value); }
        if (setSelectValue(aqSelect, s.aq)) savePref('aq', aqSelect.value);
        if (s.maxConcurrent) applyMaxConcurrent(s.maxConcurrent);
        if (searchPageSizeSelect && setSelectValue(searchPageSizeSelect, s.searchPageSize)) {
          try { localStorage.setItem('bili_search_page_size', searchPageSizeSelect.value); } catch (e) { }
        }
        if (fmtSelect && s.fmt) { fmtSelect.value = s.fmt; try { localStorage.setItem('bili_fmt', s.fmt); } catch (e) { } }
        if (langSelect && s.lang) { langSelect.value = s.lang; applyLang(s.lang); }
        if (s.theme) { applyTheme(s.theme); try { localStorage.setItem('bili_theme', s.theme); } catch (e) { } if (themeToggleBtn) updateThemeToggleUI(s.theme); }
        if (rateLimitInput && s.rateKbps) {
          rateLimitInput.value = s.rateKbps;
          try { localStorage.setItem('bili_rate_kbps', s.rateKbps); } catch (e) { }
          if (window.biliAPI && window.biliAPI.setRateLimit) window.biliAPI.setRateLimit(Number(s.rateKbps) || 0);
        }
        if (cacheLock && typeof s.cacheLock === 'boolean') {
          cacheLock.checked = s.cacheLock;
          DL_CACHE_TTL = s.cacheLock ? Infinity : 90 * 60e3;
          try { localStorage.setItem('bili_cache_lock', s.cacheLock ? '1' : '0'); } catch (e) { }
        }
        showToast('✅ 设置已导入', 'ok');
      };
      if (window.biliAPI && window.biliAPI.importSettings) {
        window.biliAPI.importSettings().then(function (r) {
          if (r && r.ok) apply(r.settings);
          else if (r && r.canceled) { }
          else showToast('❌ 导入失败', 'fail');
        }).catch(function () { showToast('❌ 导入失败', 'fail'); });
      } else {
        var inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = 'application/json';
        inp.addEventListener('change', function () {
          if (!inp.files || !inp.files[0]) return;
          var fr = new FileReader();
          fr.onload = function () {
            try { apply(JSON.parse(fr.result)); } catch (e) { showToast('❌ 设置文件无效', 'fail'); }
          };
          fr.readAsText(inp.files[0]);
        });
        inp.click();
      }
    });
  }
  loadPrefs();
  // v1.5：跨重启续传——启动时恢复上次未完成任务（桌面端）
  setTimeout(function () {
    restoreResumeTasks();
    // 崩溃 / 强退会留下 .bili-parts-* / .bili-mux-* 目录，带着接近成品的大小；
    // 启动后把「不在续传列表里」且两小时没动过的清掉
    try {
      if (window.biliAPI && window.biliAPI.cleanupTemp) {
        window.biliAPI.cleanupTemp(liveResumeDirs()).catch(function () { });
      }
    } catch (e) { }
  }, 500);

  /* ---------- 客户端：文件保存路径回传 + DASH 合并进度 ---------- */
  if (window.biliAPI && window.biliAPI.onDlPath) {
    window.biliAPI.onDlPath(function (d) {
      if (!d || !d.filename) return;
      dlPathMap[d.filename] = d.path;
      var pending = pendingSaves[d.url];
      if (pending) {
        delete pendingSaves[d.url];
        if (d.error) { handleTaskError(pending.task, new Error(d.error)); return; }
        pending.task.path = d.path;
        bindTaskActions(pending.task);
        setTaskNote(pending.task, 'ok', '已保存：' + d.filename);
        addHistoryRecord({ filename: d.filename, path: d.path, size: pending.size, type: pending.type, quality: pending.quality });
      }
    });
  }
  // 进度节流：16 线程高频进度事件按 120ms 合并更新，避免页面丢帧卡顿
  var _throttle = {};
  function throttledProgress(tk, frac, text, speed) {
    var now = Date.now();
    var rec = _throttle[tk.token];
    if (rec && now - rec.t < 120 && frac < 1) return;
    _throttle[tk.token] = { t: now, frac: frac };
    setTaskProgress(tk, frac, text, speed);
  }
  if (window.biliAPI && window.biliAPI.onMuxProgress) {
    window.biliAPI.onMuxProgress(function (d) {
      if (!d || !d.token) return;
      for (var i = 0; i < tasks.length; i++) {
        var tk = tasks[i];
        if (tk.token === d.token) {
          if (d.tempDir) { tk.resumeDirs = tk.resumeDirs || {}; tk.resumeDirs[d.resKey || 'v'] = d.tempDir; if (tk._resumeMeta) tk._resumeMeta.resumeDirs = tk.resumeDirs; }
          if (tk.status === 'running') {
            if (d.phase) tk.phase = d.phase;
            throttledProgress(tk, d.frac || 0, (d.stage || '下载中') + (d.frac >= 1 ? '' : ' ' + ((d.frac || 0) * 100).toFixed(1) + '%'), d.speed);
          }
        }
      }
    });
  }
  // 直链流式下载进度（Electron durl/音频：低内存 + 会话内暂停恢复 + 实时速度）
  if (window.biliAPI && window.biliAPI.onStreamProgress) {
    window.biliAPI.onStreamProgress(function (d) {
      if (!d || !d.token) return;
      for (var i = 0; i < tasks.length; i++) {
        var tk = tasks[i];
        if (tk.token === d.token) {
          if (d.tempDir) { tk.resumeDir = d.tempDir; if (tk._resumeMeta) tk._resumeMeta.resumeDir = d.tempDir; }
          if (tk.status === 'running') {
            throttledProgress(tk, d.frac || 0, (d.stage || '下载中') + (d.frac >= 1 ? '' : ' ' + ((d.frac || 0) * 100).toFixed(1) + '%'), d.speed);
          }
        }
      }
    });
  }
  // 高清能力探测（ffmpeg 是否随包分发）；null=未定，true=可用，false=不可用
  var muxReady = null;
  if (IS_ANDROID) {
    // Android：原生 MediaMuxer 合并桥（下载视频轨 + 音频轨 → MP4）
    muxReady = !!(window.biliAPI && window.biliAPI.muxDASH);
    if (!muxReady) console.log('[哔哩下载器] Android 原生合并桥不可用，高清走直链降级');
  } else if (window.biliAPI && window.biliAPI.muxAvailable) {
    window.biliAPI.muxAvailable().then(function (ok) {
      muxReady = !!ok;
      if (!ok) console.log('[哔哩下载器] 未找到 ffmpeg，高清 DASH 合并不可用，视频走直链降级');
    }).catch(function () { muxReady = false; });
  } else {
    muxReady = false;
  }
  /** 等待高清能力探测完成（最多 3s），避免下载开始时的竞态误走直链 */
  function waitMuxReady() {
    if (muxReady !== null) return Promise.resolve();
    return new Promise(function (resolve) {
      var t0 = Date.now();
      var timer = setInterval(function () {
        if (muxReady !== null || Date.now() - t0 > 3000) { clearInterval(timer); resolve(); }
      }, 40);
    });
  }

  /* ---------- 默认下载地址（客户端版，设置页顶部） ---------- */
  function refreshDlDir() {
    if (!dlDirSection) return;
    // Android 与网页版无法自定义本地目录：整段隐藏，避免展示不可用的输入框
    if (IS_ANDROID || !window.biliAPI || !window.biliAPI.getDownloadDir) {
      dlDirSection.hidden = true;
      return;
    }
    dlDirSection.hidden = false;
    var d = window.biliAPI.getDownloadDir();
    var render = function (dir) {
      if (!dir) return;
      if (dlDirInput) {
        dlDirInput.value = dir;
        dlDirInput.title = dir;
      }
      if (dlDirNote) dlDirNote.textContent = T('dirNoteInUse', dir);
    };
    if (d && typeof d.then === 'function') {
      d.then(render).catch(function () {
        if (dlDirNote) dlDirNote.textContent = T('dirNoteFail');
      });
    } else {
      render(d);
    }
  }
  function saveDlDir() {
    if (!window.biliAPI || !window.biliAPI.setDownloadDirPath) return;
    var dir = dlDirInput ? String(dlDirInput.value || '').trim() : '';
    if (!dir) {
      showToast('请输入下载目录的绝对路径', 'warn');
      if (dlDirInput) dlDirInput.focus();
      return;
    }
    if (dlDirSave) { dlDirSave.disabled = true; dlDirSave.textContent = '保存中…'; }
    window.biliAPI.setDownloadDirPath(dir).then(function (r) {
      if (r && r.ok) {
        if (dlDirInput) dlDirInput.value = r.dir;
        refreshDlDir();
        showToast('✅ 默认下载地址已保存：' + r.dir, 'ok');
      } else {
        showToast('保存失败：' + (r && r.error ? r.error : '未知错误'), 'fail');
      }
    }).catch(function (err) {
      showToast('保存失败：' + (err && err.message ? err.message : '无法访问该目录'), 'fail');
    }).then(function () {
      if (dlDirSave) { dlDirSave.disabled = false; dlDirSave.textContent = '保存地址'; }
    });
  }
  function resetDlDir() {
    if (!window.biliAPI || !window.biliAPI.resetDownloadDir) return;
    window.biliAPI.resetDownloadDir().then(function (r) {
      if (r && r.ok) {
        if (dlDirInput) dlDirInput.value = r.dir;
        refreshDlDir();
        showToast('✅ 已恢复系统默认下载地址：' + r.dir, 'ok');
      } else {
        showToast('恢复默认失败', 'fail');
      }
    }).catch(function () { showToast('恢复默认失败', 'fail'); });
  }
  function pickDlDir() {
    if (IS_ANDROID && window.biliAPI && window.biliAPI.chooseDownloadDir) {
      // Android：原生 SAF 目录选择（回调式）
      var cb = 'dir' + (++androidCbSeq);
      window.__dlCbs = window.__dlCbs || {};
      window.__dlCbs[cb] = {
        onDone: function (ok, msg) {
          delete window.__dlCbs[cb];
          if (ok === true) {
            refreshDlDir();
            showToast('✅ 下载目录已更改：' + (msg || ''), 'ok');
          } else {
            showToast(msg && msg.indexOf('取消') < 0 ? ('选择目录失败：' + msg) : '已取消选择', msg && msg.indexOf('取消') < 0 ? 'fail' : 'warn');
          }
        }
      };
      window.biliAPI.chooseDownloadDir(cb);
      return;
    }
    if (!window.biliAPI || !window.biliAPI.chooseDownloadDir) return;
    window.biliAPI.chooseDownloadDir().then(function (dir) {
      if (dir) {
        if (dlDirInput) dlDirInput.value = dir;
        refreshDlDir();
        showToast('✅ 下载目录已更改：' + dir, 'ok');
      }
    }).catch(function () {
      showToast('选择目录失败，请重试', 'fail');
    });
  }
  function openDlDir() {
    if (!window.biliAPI || !window.biliAPI.openDownloadDir) return;
    invokeBridge(function () { return window.biliAPI.openDownloadDir(); }).then(function (ok) {
      if (!IS_ANDROID && !ok) showToast('无法打开目录', 'fail');
    }).catch(function () { showToast('无法打开目录', 'fail'); });
  }
  if (dlDirSave) dlDirSave.addEventListener('click', saveDlDir);
  if (dlDirInput) dlDirInput.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); saveDlDir(); }
  });
  if (dlDirPick) dlDirPick.addEventListener('click', pickDlDir);
  if (dlDirOpen) dlDirOpen.addEventListener('click', openDlDir);
  if (dlDirReset) dlDirReset.addEventListener('click', resetDlDir);

  // 代理方式
  proxyModeSelect.addEventListener('change', function () {
    var m = proxyModeSelect.value;
    if (customProxyBlock) customProxyBlock.hidden = m !== 'custom';
    if (customProxyInput) customProxyInput.hidden = m !== 'custom';
    useProxy = m !== 'direct';
    checkProxy();
  });
  customProxyInput.addEventListener('change', function () {
    checkProxy();
    setNote('warn', '已切换自定义代理：' + (customProxyBase() || '（未填写）'));
  });
  proxyPortInput.addEventListener('change', function () {
    var p = parseInt(proxyPortInput.value, 10);
    if (!(p > 0 && p < 65536)) proxyPortInput.value = 8123;
    checkProxy();
  });

  // 一键修复
  fixBtn.addEventListener('click', fixProxy);

  // 登录
  loginBtn.addEventListener('click', doLogin);
  logoutBtn.addEventListener('click', doLogout);
  cookieSave.addEventListener('click', saveCookiesFromInput);

  // 下载地址缓存管理
  dlCacheClear.addEventListener('click', function () {
    clearDlCache();
    dlCacheCount.textContent = T('cacheCountUnit', 0);
    setNote('ok', '已清除全部下载地址缓存，下次下载将重新获取');
  });
  dlCacheRefresh.addEventListener('click', function () {
    if (!current) {
      setNote('warn', '请先提取一个视频，再刷新其下载地址');
      return;
    }
    var k1 = dlCacheKey(current.bvid, current.cid, 16, Number(qnSelect.value));
    var k2 = dlCacheKey(current.bvid, current.cid, 4048, 0);
    delete dlCache[k1];
    delete dlCache[k2];
    saveDlCache();
    updateDlCacheCount();
    setNote('ok', '已清除当前视频的缓存地址，下次下载将重新获取');
  });

  // 初始化
  if (IS_ANDROID) { var optThreadRow = $('opt-thread'); if (optThreadRow) optThreadRow.hidden = true; }   // Android 原生流式下载，线程数选项不适用
  checkProxy();
  refreshLoginState();
  // 长时间挂着不关时，登录态不能只在启动那一刻判断：每 15 分钟复查一次（主进程有 10 分钟缓存，
  // 实际请求很稀疏），窗口重新聚焦时也补一次，避免「界面显示已登录、下载却只有 480P」。
  setInterval(function () { refreshLoginState(); }, 15 * 60e3);
  window.addEventListener('focus', function () {
    if (Date.now() - lastForcedProbeAt < 5 * 60e3) return;
    lastForcedProbeAt = Date.now();
    refreshLoginState();
  });
  updateDlCacheCount();
  refreshDlDir();

  /* ---------- 桌面端内容频道：视频 / 番剧 / 电影 ---------- */
  function setPgcSearchStatus(cls, text) {
    if (!pgcSearchStatus) return;
    pgcSearchStatus.className = 'pgc-search-status' + (cls ? ' ' + cls : '');
    pgcSearchStatus.textContent = text || '';
  }
  function pgcSearchKindLabel(kind) {
    return kind === 'movie' ? '电影' : '番剧';
  }
  function pgcQuickKeywords(kind) {
    return kind === 'movie' ? ['流浪地球', '让子弹飞', '奥本海默'] : ['葬送的芙莉莲', '孤独摇滚', '排球少年'];
  }
  var UP_QUICK_KEYWORDS = ['影视飓风', '老师好我叫何同学', '罗翔说刑法'];
  // 快捷词跟着「本次推荐」走：每次启动 / 换一批都换词，且点进去一定搜得到
  function renderQuickChips(box, names, fallback) {
    if (!box) return;
    var words = [];
    (names || []).forEach(function (n) {
      var t = String(n || '').trim();
      if (t && words.indexOf(t) < 0 && words.length < 3) words.push(t);
    });
    (fallback || []).forEach(function (n) {
      if (words.length < 3 && words.indexOf(n) < 0) words.push(n);
    });
    var html = '<span class="pgc-quick-label">快捷搜索</span>';
    words.forEach(function (q) {
      html += '<button type="button" class="pgc-quick-chip" data-q="' + escHtml(q) + '">' + escHtml(q) + '</button>';
    });
    box.innerHTML = html;
  }
  function chipNames(items, skip) {
    var names = (items || []).map(function (x) { return (x && (x.title || x.name)) || ''; });
    var tail = names.slice(skip || 0);
    return (tail.length >= 3 ? tail : names).slice(0, 3);
  }
  function renderPgcQuick(kind, items) {
    renderQuickChips(pgcQuick, chipNames(items, 4), pgcQuickKeywords(kind));
  }
  function updatePgcSearchLabels(kind) {
    var movie = kind === 'movie';
    if (pgcSearchPage) pgcSearchPage.setAttribute('data-kind', kind);
    if (pgcSearchKind) pgcSearchKind.textContent = movie ? '电影专区' : '番剧专区';
    if (pgcSearchScope) pgcSearchScope.textContent = movie ? '仅检索电影' : '仅检索番剧';
    if (pgcSearchTitle) pgcSearchTitle.textContent = movie ? '找一部想看的电影' : '找一部想看的番剧';
    if (pgcSearchSub) pgcSearchSub.textContent = movie
      ? '粘贴电影链接、ss / ep 编号，或输入电影名称。这里不会解析普通视频链接。'
      : '粘贴番剧链接、ss / ep 编号，或输入番剧名称。这里不会解析普通视频链接。';
    if (pgcSearchInput) pgcSearchInput.placeholder = movie
      ? '电影名称、ss12345、ep123456 或电影页面链接'
      : '番剧名称、ss12345、ep123456 或番剧页面链接';
    if (pgcSearchBtn) pgcSearchBtn.textContent = movie ? '搜索电影' : '搜索番剧';
    if (pgcSearchHint) pgcSearchHint.textContent = movie
      ? '支持 ss / ep / bilibili.com/bangumi/play/…；普通视频或番剧请切换到对应频道。'
      : '支持 ss / ep / bilibili.com/bangumi/play/…；普通视频或电影请切换到对应频道。';
    if (pgcResultsSub) pgcResultsSub.textContent = movie
      ? '输入关键词开始搜索，或直接粘贴电影链接。'
      : '输入关键词开始搜索，或直接粘贴番剧链接。';
    if (pgcEmptyTitle) pgcEmptyTitle.textContent = movie ? '搜索想看的电影' : '搜索你的下一部番剧';
    if (pgcEmptyDesc) pgcEmptyDesc.textContent = movie
      ? '支持名称、ss / ep 编号和电影页面链接。搜索结果只会保留电影内容。'
      : '支持名称、ss / ep 编号和番剧页面链接。搜索结果只会保留番剧内容。';
    renderPgcQuick(kind);
  }
  function clearPgcSearchResults() {
    if (pgcResultsTitle) pgcResultsTitle.textContent = '搜索结果';
    if (pgcResultGrid) pgcResultGrid.innerHTML = '';
    if (pgcResultsCount) pgcResultsCount.textContent = '';
    if (pgcSearchPager) pgcSearchPager.hidden = true;
    if (pgcSearchEmpty) pgcSearchEmpty.hidden = false;
    setPgcSearchStatus('', '');
  }
  /* ---------- 热门推荐独立页 ---------- */
  function setHotStatus(cls, text) {
    if (!hotStatus) return;
    hotStatus.className = 'hot-toolbar-note' + (cls ? ' ' + cls : '');
    hotStatus.textContent = text || '';
  }
  function hotTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new Error('请求超时，请检查网络或代理后重试'));
      }, ms);
      promise.then(function (v) {
        if (settled) return;
        settled = true; clearTimeout(timer); resolve(v);
      }, function (e) {
        if (settled) return;
        settled = true; clearTimeout(timer); reject(e);
      });
    });
  }
  function normalizeHotItem(it, index) {
    it = it || {};
    var stat = it.stat || {};
    var owner = it.owner || {};
    var bvid = it.bvid || (it.aid ? 'av' + it.aid : '');
    // rcmd_reason 可能返回对象（content/ text），直接拼接会显示 [object Object]
    var reasonRaw = it.rcmd_reason;
    var reason = '';
    if (typeof reasonRaw === 'string') reason = reasonRaw;
    else if (reasonRaw && typeof reasonRaw === 'object') reason = reasonRaw.content || reasonRaw.text || '';
    if (typeof reason !== 'string') reason = '';
    return {
      bvid: bvid,
      title: cleanSearchTitle(it.title || '未命名视频'),
      cover: fixCover(it.pic || ''),
      owner: owner.name || '',
      view: Number(stat.view) || 0,
      danmaku: Number(stat.danmaku) || 0,
      duration: it.duration || 0,
      rank: index + 1,
      reason: cleanSearchTitle(reason)
    };
  }
  // 列数直接读 CSS auto-fill 实测结果（随容器宽度即时变化），
  // 再由它决定渲染条数，保证末行不会只剩一张卡片留空。
  function hotGridColumns() {
    if (!hotGrid) return 4;
    var gtc = '';
    try { gtc = getComputedStyle(hotGrid).gridTemplateColumns || ''; } catch (e) { }
    if (!gtc || gtc === 'none') return 4;
    var cols = gtc.split(' ').filter(Boolean).length;
    if (!cols) return 4;
    return Math.max(1, Math.min(6, cols));
  }
  // 卡片数取列数的整倍数：默认凑够 16 张，能被列数整除才渲染
  function hotCardCount(cols, pool) {
    if (pool <= 0) return 0;
    var target = cols * Math.ceil(16 / cols);
    var base = Math.min(pool, target);
    var count = Math.floor(base / cols) * cols;
    if (count < cols) count = Math.min(pool, cols);
    return count;
  }
  var hotRenderedCount = 0;
  function renderHotCards(items) {
    if (!hotGrid) return 0;
    var cols = hotGridColumns();
    var count = hotCardCount(cols, (items || []).length);
    hotGrid.innerHTML = '';
    (items || []).slice(0, count).forEach(function (item) {
      if (!item.bvid) return;
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'hot-card';
      card.setAttribute('aria-label', '打开《' + item.title + '》播放页');
      var rankCls = item.rank <= 3 ? 'hot-rank top' : 'hot-rank';
      card.innerHTML =
        '<div class="hot-cover">' +
          '<span class="hot-cover-fallback">BILI</span>' +
          '<img alt="" loading="lazy" referrerpolicy="no-referrer" src="' + escHtml(item.cover) + '">' +
          '<span class="' + rankCls + '">' + item.rank + '</span>' +
          (item.duration ? '<span class="hot-dur">' + escHtml(fmtDur(item.duration)) + '</span>' : '') +
        '</div>' +
        '<div class="hot-body">' +
          '<h4 class="hot-title">' + escHtml(item.title) + '</h4>' +
          '<div class="hot-meta">' +
            (item.owner ? '<span class="hot-up">UP · ' + escHtml(item.owner) + '</span>' : '<span class="hot-up"></span>') +
            '<span>▶ ' + escHtml(fmtCount(item.view)) + '</span>' +
          '</div>' +
          '<div class="hot-stats"><span>弹幕 ' + escHtml(fmtCount(item.danmaku)) + '</span>' +
            (item.reason ? '<span>· ' + escHtml(item.reason) + '</span>' : '') + '</div>' +
          '<span class="hot-cta">立即播放 →</span>' +
        '</div>';
      var img = card.querySelector('img');
      if (img) img.addEventListener('error', function () { img.style.display = 'none'; });
      card.addEventListener('click', function () { openWatch(item, 'hot'); });
      hotGrid.appendChild(card);
    });
    hotRenderedCount = hotGrid.children.length;
    return hotRenderedCount;
  }
  // 换列数重渲染后卡片数会变，标题栏的条数必须跟着刷新，避免出现「共 N 条」与网格数量不符
  function updateHotCountLabel() {
    if (!hotUpdated) return;
    var d = new Date(popularState.updatedAt || Date.now());
    var hh = d.getHours() < 10 ? '0' + d.getHours() : String(d.getHours());
    var mm = d.getMinutes() < 10 ? '0' + d.getMinutes() : String(d.getMinutes());
    var total = hotRenderedCount || popularState.items.length;
    hotUpdated.textContent = hh + ':' + mm + ' 更新 · 共 ' + total + ' 条';
  }
  // 内容区宽度变化（窗口缩放 / 分栏）后重算列数，条数不再整除就重渲染
  var hotResizeTimer = null;
  function reflowHotGrid() {
    if (hotResizeTimer) clearTimeout(hotResizeTimer);
    hotResizeTimer = setTimeout(function () {
      hotResizeTimer = null;
      if (!hotGrid || !popularState.items.length) return;
      var cols = hotGridColumns();
      if (hotRenderedCount !== hotCardCount(cols, popularState.items.length)) {
        renderHotCards(popularState.items);
        updateHotCountLabel();
      }
    }, 30);
  }
  window.addEventListener('resize', reflowHotGrid);
  if (hotGrid && typeof ResizeObserver === 'function') {
    new ResizeObserver(reflowHotGrid).observe(hotGrid);
  }
  /* ---------- 热门推荐：点击卡片直接播放，播放栏下方直接下载 ---------- */
  function videoCurrentFromData(data) {
    return {
      kind: 'video',
      bvid: data.bvid,
      aid: data.aid,
      cid: data.cid,
      title: data.title,
      pic: fixCover(data.pic),
      up: data.owner ? data.owner.name : '',
      duration: data.duration || 0,
      stat: data.stat || {},
      pubdate: data.pubdate || 0,
      pages: (data.pages && data.pages.length) ? data.pages : [{ cid: data.cid, page: 1, part: data.title, duration: data.duration }],
      pageIndex: 0,
      degraded: !!data.degraded,
      upower: !!(data.is_upower_exclusive || (data.argue_info && data.argue_info.text))
    };
  }
  function applyHotTypeUi() {
    if (!hotTypeSeg) return;
    var type = (hotTypeSeg.querySelector('.seg-btn.active') || { dataset: { type: 'video' } }).dataset.type;
    if (hotQn) { hotQn.disabled = type === 'audio'; }
    if (hotFmt) { hotFmt.disabled = type === 'audio'; }
    updateHotSize();
  }
  function hotDuration() {
    var cur = hotWatchState.current || {};
    var page = cur.pages && cur.pages[cur.pageIndex || 0];
    return Number(cur.duration) || Number(page && page.duration) || (hotWatchState.item && hotWatchState.item.duration) || 0;
  }
  function updateHotSize() {
    if (!hotDlSize) return;
    if (!hotWatchState.current && !hotWatchState.item) { hotDlSize.textContent = '选择视频后显示预估大小'; return; }
    var type = (hotTypeSeg && (hotTypeSeg.querySelector('.seg-btn.active') || {}).dataset.type) || 'video';
    var qn = Number(hotQn && hotQn.value) || 80;
    var text = estimateSizeText(hotDuration(), qn, type, 192);
    hotDlSize.textContent = text ? (type === 'audio' ? '预估音频大小：' + text : '预估视频大小：' + text) : '时长未知，下载后可查看实际大小';
  }
  function stopHotPlayback() {
    hotWatchState.requestId++;
    if (hotVideo) {
      try { hotVideo.pause(); } catch (e) { }
      try { hotVideo.removeAttribute('src'); hotVideo.load(); } catch (e) { }
    }
    setHotLoading('');
  }
  function setHotLoading(text) {
    if (!hotWatchLoading) return;
    if (!text) { hotWatchLoading.hidden = true; return; }
    hotWatchLoading.hidden = false;
    hotWatchLoading.textContent = text;
  }
  /* ---------- 视频播放页：热门推荐 / UP 主投稿共用 ---------- */
  function openWatch(item, from) {
    if (!item || !item.bvid) return;
    watchState.from = from === 'up' ? 'up' : 'hot';
    watchState.scrollY = window.scrollY || 0;
    // 记住入口元素，关闭播放页后把焦点还回去（键盘用户不会掉到 body）
    watchState.returnFocus = (document.activeElement && document.activeElement !== document.body) ? document.activeElement : null;
    if (watchKindLabel) watchKindLabel.textContent = watchState.from === 'up' ? 'UP 主投稿' : '热门推荐';
    if (watchTopbarTitle) watchTopbarTitle.textContent = item.title || '视频播放';
    if (mainContainer) mainContainer.hidden = true;
    if (hotPage) hotPage.hidden = true;
    if (upSearchPage) upSearchPage.hidden = true;
    if (pgcSearchPage) pgcSearchPage.hidden = true;
    if (pgcPage) pgcPage.hidden = true;
    if (videoWorkspace) videoWorkspace.hidden = true;
    if (listPanel) listPanel.hidden = true;
    if (watchPage) {
      watchPage.hidden = false;
      watchPage.scrollTop = 0;
      // 播放页是整页视图，打开后把焦点移进来，Esc/Tab 才有明确的起点
      if (!watchPage.hasAttribute('tabindex')) watchPage.setAttribute('tabindex', '-1');
      try { watchPage.focus({ preventScroll: true }); } catch (e) { watchPage.focus(); }
    }
    document.body.setAttribute('data-watch', watchState.from);
    selectHotVideo(item);
  }
  function closeWatch() {
    // 离开播放页必须彻底停住播放器并清空地址，否则音频会在后台继续输出
    stopHotPlayback();
    if (hotWatch) hotWatch.hidden = true;
    if (watchPage) watchPage.hidden = true;
    document.body.removeAttribute('data-watch');
    var from = watchState.from;
    var backY = watchState.scrollY || 0;
    var backFocus = watchState.returnFocus;
    watchState.from = null;
    watchState.scrollY = 0;
    watchState.returnFocus = null;
    if (mainContainer) mainContainer.hidden = false;
    if (from === 'up') {
      if (hotPage) hotPage.hidden = true;
      if (videoWorkspace) videoWorkspace.hidden = true;
      if (pgcSearchPage) pgcSearchPage.hidden = true;
      if (upSearchPage) upSearchPage.hidden = false;
    } else {
      if (upSearchPage) upSearchPage.hidden = true;
      if (pgcSearchPage) pgcSearchPage.hidden = true;
      if (videoWorkspace) videoWorkspace.hidden = true;
      if (hotPage) hotPage.hidden = false;
    }
    try { window.scrollTo(0, backY); } catch (e) { }
    // 焦点回到打开播放页的那张卡片，键盘用户接着从原位继续
    if (backFocus && backFocus.isConnected && typeof backFocus.focus === 'function') {
      try { backFocus.focus({ preventScroll: true }); } catch (e) { try { backFocus.focus(); } catch (e2) { } }
    }
  }
  // 播放页是整页视图且层级高于侧栏浮层：从侧栏开面板前先退出播放页，
  // 否则面板会被整页盖住，表现成「点了没反应」。同时把播放器停掉，避免音频在后台继续响。
  function leaveWatchForOverlay() {
    if (watchPage && !watchPage.hidden) closeWatch();
  }
  function selectHotVideo(item) {
    if (!item || !item.bvid || !hotWatch || !hotVideo) return;
    var requestId = ++hotWatchState.requestId;
    hotWatchState.item = item;
    hotWatchState.current = null;
    hotWatch.hidden = false;
    if (hotWatchTitle) hotWatchTitle.textContent = item.title || '正在加载视频…';
    if (hotWatchMeta) hotWatchMeta.textContent = (item.owner ? 'UP · ' + item.owner + ' · ' : '') + (item.duration ? fmtDur(item.duration) : '');
    hotVideo.pause();
    hotVideo.removeAttribute('src');
    hotVideo.load();
    setHotLoading('正在获取视频信息…');
    if (!hotQn.options.length && qnSelect) {
      Array.prototype.forEach.call(qnSelect.options, function (o) { hotQn.appendChild(o.cloneNode(true)); });
      hotQn.value = qnSelect.value || '80';
    }
    updateHotSize();
    hotWatch.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    viewByVideo({ bvid: item.bvid, aid: item.aid }).then(function (data) {
      if (requestId !== hotWatchState.requestId) return;
      if (!data || !data.bvid) throw new Error('未获取到视频信息');
      hotWatchState.current = videoCurrentFromData(data);
      if (hotWatchMeta) {
        var st = hotWatchState.current.stat || {};
        var bits = [hotWatchState.current.up ? 'UP · ' + hotWatchState.current.up : '', fmtDur(hotWatchState.current.duration || 0)];
        if (st.view) bits.push('▶ ' + fmtCount(st.view));
        if (st.danmaku) bits.push('弹幕 ' + fmtCount(st.danmaku));
        hotWatchMeta.textContent = bits.filter(Boolean).join(' · ');
      }
      updateHotSize();
      playHotVideo(requestId);
    }).catch(function (err) {
      if (requestId !== hotWatchState.requestId) return;
      setHotLoading('视频信息加载失败：' + (err && err.message ? err.message : '网络错误'));
    });
  }
  function playHotVideo(requestId) {
    var cur = hotWatchState.current;
    if (!cur || !hotVideo) return;
    var qn = Number(hotQn && hotQn.value) || 80;
    setHotLoading('正在获取播放地址…');
    var open = function (url) {
      if (!url) throw new Error('没有拿到播放地址');
      getProxyAuth().then(function (auth) {
        // 等鉴权期间用户可能已切清晰度 / 换视频，旧请求禁止再覆盖播放器
        if (requestId != null && requestId !== hotWatchState.requestId) return;
        var tok = auth && auth.token ? auth.token : '';
        var viaProxy = proxyBase() + '/stream?url=' + encodeURIComponent(url) + (tok ? '&token=' + encodeURIComponent(tok) : '');
        var triedDirect = false;
        hotVideo.onerror = function () {
          if (requestId != null && requestId !== hotWatchState.requestId) return;
          if (triedDirect) { setHotLoading('播放失败，可切换清晰度或使用完整下载选项'); return; }
          triedDirect = true;
          // 保留 onerror，直链也失败时才能把失败原因反馈到播放栏
          hotVideo.src = url;
          hotVideo.play().catch(function () {
            if (requestId != null && requestId !== hotWatchState.requestId) return;
            setHotLoading('点击播放器开始播放');
          });
        };
        hotVideo.src = viaProxy;
        hotVideo.play().catch(function () {
          // 自动播放被拦截时保留原生 controls，让用户手动点击播放
          if (requestId != null && requestId !== hotWatchState.requestId) return;
          setHotLoading('点击播放器开始播放');
        });
      }).catch(function () {
        if (requestId != null && requestId !== hotWatchState.requestId) return;
        setHotLoading('播放失败：代理鉴权失败');
      });
    };
    var tryMp4 = function (q) {
      return fetchPlayurl(1, q, cur).then(function (data) {
        if (!data || !data.durl || !data.durl.length) throw new Error('该视频暂无可播放地址');
        var url = data.durl[0].url;
        if (requestId != null && requestId !== hotWatchState.requestId) return;
        open(url);
      });
    };
    tryMp4(qn).catch(function () { return tryMp4(64); }).catch(function () { return tryMp4(32); })
      .catch(function (e) {
        if (requestId != null && requestId !== hotWatchState.requestId) return;
        setHotLoading('播放失败：' + (e && e.message ? e.message : '网络错误') + '，可切换清晰度或使用完整下载选项');
      });
  }
  function startHotDownload() {
    var cur = hotWatchState.current;
    if (!cur) { showToast('请先选择一个视频并等待信息加载完成', 'warn'); return; }
    var type = (hotTypeSeg.querySelector('.seg-btn.active') || { dataset: { type: 'video' } }).dataset.type || 'video';
    var page = cur.pages && cur.pages[cur.pageIndex || 0];
    var base = safeName(cur.title) + (cur.pages && cur.pages.length > 1 && page ? ' [P' + page.page + ']' : '');
    var t = createTask(base + (type === 'audio' ? '（音频）' : '（视频）'), type === 'audio' ? '音频' : '视频', cur);
    t.type = type;
    t.settings = {
      qn: Number(hotQn && hotQn.value) || 80,
      threads: Number(hotThread && hotThread.value) || 8,
      enc: 'auto',
      format: (hotFmt && hotFmt.value) || 'mp4',
      clip: '',
      af: 'm4a',
      aq: Number(aqSelect && aqSelect.value) || 192,
      danmaku: false,
      subtitle: false,
      audioPref: 'high'
    };
    queueTask(t, function () {
      if (type === 'video') downloadVideo(t); else downloadAudio(t);
    });
    showToast('⏳ 已加入下载队列：' + cur.title, 'ok');
  }
  if (watchBack) watchBack.addEventListener('click', function () { closeWatch(); });
  if (watchHome) watchHome.addEventListener('click', function () { closeWatch(); goHome(); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape' || !watchPage || watchPage.hidden) return;
    // 有浮层（设置 / 记录 / 队列 / 批量 / 详情 / 新手引导）盖在上面时，Esc 交给浮层处理，
    // 否则一次 Esc 会同时关掉浮层和播放页。
    var overlayOn = ['guide-modal', 'settings-panel', 'history-panel', 'queue-panel', 'batch-panel', 'list-panel', 'result'].some(function (id) {
      var el = $(id);
      return !!(el && !el.hidden);
    });
    if (overlayOn) return;
    ev.preventDefault();
    closeWatch();
  });
  if (hotWatchClose) hotWatchClose.addEventListener('click', function () {
    stopHotPlayback();
    if (hotWatch) hotWatch.hidden = true;
  });
  if (hotTypeSeg) hotTypeSeg.addEventListener('click', function (ev) {
    var btn = ev.target.closest ? ev.target.closest('.seg-btn') : null;
    if (!btn) return;
    hotTypeSeg.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.toggle('active', b === btn); });
    applyHotTypeUi();
  });
  if (hotQn) hotQn.addEventListener('change', function () {
    updateHotSize();
    if (hotWatchState.current) {
      // 换清晰度视为新请求，让旧的地址请求失效
      var rid = ++hotWatchState.requestId;
      playHotVideo(rid);
    }
  });
  if (hotDownloadBtn) hotDownloadBtn.addEventListener('click', startHotDownload);
  if (hotOpenDetail) hotOpenDetail.addEventListener('click', function () {
    if (hotWatchState.item) openHotVideo(hotWatchState.item);
  });
  if (hotVideo) {
    hotVideo.addEventListener('playing', function () { setHotLoading(''); });
    hotVideo.addEventListener('waiting', function () {
      if (hotVideo.src) setHotLoading('缓冲中…');
    });
  }
  function openHotVideo(item) {
    if (!item || !item.bvid) return;
    if (watchPage && !watchPage.hidden) closeWatch();
    stopHotPlayback();
    if (contentMode !== 'video') applyContentMode('video', { focus: true });
    if (inputEl) inputEl.value = item.bvid.indexOf('av') === 0 ? item.bvid : ('https://www.bilibili.com/video/' + item.bvid);
    if (typeof startParse === 'function') startParse(item.bvid);
  }
  /* ---------- 每次启动换一批：已展示过的 id 记在 localStorage，用来排除 ---------- */
  var SEEN_MAX = 80;
  function loadSeen(key) {
    try {
      var arr = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(arr) ? arr.filter(function (x) { return typeof x === 'string'; }) : [];
    } catch (e) { return []; }
  }
  function saveSeen(key, ids) {
    try {
      var next = [];
      var seen = {};
      (ids || []).forEach(function (id) {
        if (!id || seen[id]) return;
        seen[id] = 1; next.push(id);
      });
      localStorage.setItem(key, JSON.stringify(next.slice(0, SEEN_MAX)));
    } catch (e) { }
  }
  // 热门需要「最久没看过的先回填」，所以单独用带时间戳的表：{ id: 上次展示时刻 }
  function loadSeenAt(key) {
    var out = {};
    try {
      var raw = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(raw)) {
        raw.forEach(function (id, i) {
          if (typeof id === 'string' && id) out[id] = raw.length - i;  // 旧格式：越靠前越新
        });
      } else if (raw && typeof raw === 'object') {
        Object.keys(raw).forEach(function (k) { if (typeof raw[k] === 'number') out[k] = raw[k]; });
      }
    } catch (e) { }
    return out;
  }
  function saveSeenAt(key, map, max) {
    try {
      var keys = Object.keys(map || {});
      keys.sort(function (a, b) { return map[b] - map[a]; });
      var keep = {};
      keys.slice(0, max || SEEN_MAX).forEach(function (k) { keep[k] = map[k]; });
      localStorage.setItem(key, JSON.stringify(keep));
    } catch (e) { }
  }
  // Fisher–Yates：热门页用随机抽两页，番剧推荐用随机取样，都需要它
  function shuffleInPlace(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  var HOT_SEEN_KEY = 'bili_hot_seen';
  var HOT_SEEN_MAX = 260;  // 池子约 300 条：攒到 260 后靠「重开一轮」兜底，正常十几次启动不重样
  var HOT_PAGE_MAX = 15;  // popular 实测 pn=15 仍返回 20 条，池子约 300 条
  // 注意：旧的 pickHotPages()（只随机抽两页）已被 fetchHotList() 的整池洗牌 + 增量停止条件取代，
  // 抽两页只能覆盖约 40 条，撞上已展示内容的概率很高，别再回头用它。
  function fetchHotList(seenMap) {
    // 逐个页取，直到「没见过的」凑够一屏：
    // 热门榜是实时榜，新视频插到前面会把老视频整页往后挤，同一个视频在不同时刻
    // 会出现在不同 pn 上。只看合并去重（旧实现的写法）就会撞上大量已展示内容，
    // 所以这里以「相对已展示历史的增量」为停止条件。
    seenMap = seenMap || {};
    var pool = [];
    for (var i = 1; i <= HOT_PAGE_MAX; i++) pool.push(i);
    shuffleInPlace(pool);
    var queue = pool.slice(0, 10);
    var pages = [];
    var merged = [];
    var seen = {};
    var fresh = 0;
    function take(list) {
      list.forEach(function (it) {
        var id = it && (it.bvid || (it.aid ? 'av' + it.aid : ''));
        if (!id || seen[id]) return;
        seen[id] = 1;
        merged.push(it);
        if (!seenMap[id]) fresh++;
      });
    }
    function step() {
      if (!queue.length || fresh >= 20) return Promise.resolve();
      var pn = queue.shift();
      return hotTimeout(apiGet('https://api.bilibili.com/x/web-interface/popular?ps=20&pn=' + pn, { preferProxy: true }), 14000)
        .then(function (data) {
          var list = (data && Array.isArray(data.list)) ? data.list : [];
          if (!list.length) return;
          pages.push(pn);
          take(list);
        })
        .catch(function () { /* 这一页失败就换下一页 */ })
        .then(step);
    }
    return step().then(function () {
      if (!merged.length) throw new Error('热门接口没有返回视频');
      if (fresh >= 20) return { list: merged, pages: pages, source: 'popular' };
      // 热门榜分页之间位移很大，同一批 10 页里能拿到的独立条目有限（实测约 120 条），
      // 新内容不够一屏时再并一份站内排行榜：两个榜单重合度低，能把可选池子再抬一截。
      return hotTimeout(apiGet('https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all', { preferProxy: true }), 14000)
        .then(function (data) {
          var list = (data && Array.isArray(data.list)) ? data.list : [];
          take(list);
          return { list: merged, pages: pages, source: list.length ? 'popular+ranking' : 'popular' };
        })
        .catch(function () { return { list: merged, pages: pages, source: 'popular' }; });
    }).catch(function (firstError) {
      return hotTimeout(apiGet('https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all', { preferProxy: true }), 14000).then(function (data) {
        if (!data || !Array.isArray(data.list) || !data.list.length) throw new Error('排行榜接口没有返回视频');
        return { list: data.list, pages: [], source: 'ranking' };
      }).catch(function () {
        throw firstError || new Error('热门推荐加载失败');
      });
    });
  }
  function loadPopular(opts) {
    opts = opts || {};
    if (popularState.loading) return Promise.resolve();
    if (!opts.force && popularState.loaded && Date.now() - popularState.updatedAt < 5 * 60 * 1000) return Promise.resolve();
    popularState.loading = true;
    if (hotRefresh) { hotRefresh.disabled = true; hotRefresh.classList.add('loading'); }
    if (hotRefreshText) hotRefreshText.textContent = '刷新中…';
    setHotStatus('loading', '正在获取热门推荐…');
    if (!popularState.loaded && hotEmpty) hotEmpty.hidden = true;
    var seenAt = loadSeenAt(HOT_SEEN_KEY);
    var seenMap = {};
    Object.keys(seenAt).forEach(function (id) { seenMap[id] = 1; });
    return fetchHotList(seenMap).then(function (result) {
      var relevant = result.list.filter(function (it) { return it && (it.bvid || it.aid); });
      var fresh = [];
      var repeat = [];
      relevant.forEach(function (it) {
        var id = it.bvid || ('av' + it.aid);
        if (seenMap[id]) repeat.push(it); else fresh.push(it);
      });
      // 新内容优先；不够 20 条才回填见过的，避免第一屏空一半
      // 候选池约 300 条：历史攒到 200 条以上才判定「一轮看完」，只把「上一批 20 条」留作排除项，
      // 其余清掉重开一轮。历史还浅时不要重开——那等于把看过的内容又放回池子，重复率反而更高。
      var cycleRestart = false;
      if (fresh.length < 20 && Object.keys(seenAt).length >= 200) {
        cycleRestart = true;
        var recent = Object.keys(seenAt).sort(function (a, b) { return seenAt[b] - seenAt[a]; }).slice(0, 20);
        var keep = {};
        recent.forEach(function (id) { keep[id] = seenAt[id]; });
        seenAt = keep;
        seenMap = {};
        recent.forEach(function (id) { seenMap[id] = 1; });
        fresh = [];
        repeat = [];
        relevant.forEach(function (it) {
          var id = it.bvid || ('av' + it.aid);
          if (seenMap[id]) repeat.push(it); else fresh.push(it);
        });
        shuffleInPlace(fresh);
      }
      var picked = fresh.slice(0, 20);
      if (picked.length < 20) {
        // 回填挑「最久没出现过」的，别把上一批又原样端上来
        repeat.sort(function (a, b) {
          var ia = a.bvid || ('av' + a.aid);
          var ib = b.bvid || ('av' + b.aid);
          return (seenAt[ia] || 0) - (seenAt[ib] || 0);
        });
        picked = picked.concat(repeat.slice(0, 20 - picked.length));
      }
      var items = picked.map(normalizeHotItem);
      popularState.items = items;
      popularState.loaded = true;
      popularState.updatedAt = Date.now();
      popularState.error = '';
      // 只记本次真正展示的 20 条；历史按「最近展示时刻」排序，超上限淘汰最久没出现的
      var stamp = Date.now();
      picked.forEach(function (it, i) { seenAt[it.bvid || ('av' + it.aid)] = stamp + i; });
      saveSeenAt(HOT_SEEN_KEY, seenAt, HOT_SEEN_MAX);
      renderHotCards(items);
      if (hotEmpty) hotEmpty.hidden = items.length > 0;
      updateHotCountLabel();
      var freshShown = picked.filter(function (it) {
        var id = it.bvid || ('av' + it.aid);
        return !seenMap[id];
      }).length;
      var where = result.source === 'ranking'
        ? '站内排行榜'
        : ('热门榜第 ' + (result.pages.length ? result.pages.join(' / ') : '—') + ' 页' +
           (result.source === 'popular+ranking' ? ' + 排行榜' : ''));
      var tail = cycleRestart
        ? ' · 已看完一轮，从头再来'
        : (freshShown ? (' · 新内容 ' + freshShown + ' 条') : ' · 本批新内容不足，先补最久没出现的');
      setHotStatus('ok', '已更新 · ' + where + tail);
      if (opts.manual) showToast('✅ 热门推荐已换一批', 'ok');
    }).catch(function (error) {
      popularState.error = (error && error.message) || '加载失败';
      if (!popularState.items.length) {
        if (hotEmpty) hotEmpty.hidden = false;
        if (hotEmptyTitle) hotEmptyTitle.textContent = '暂时没有拿到推荐';
        if (hotEmptyDesc) hotEmptyDesc.textContent = popularState.error + '。点击右上角「刷新推荐」重试。';
        setHotStatus('fail', '加载失败');
      } else {
        setHotStatus('warn', '刷新失败，已保留上次推荐');
      }
      if (opts.manual) showToast('热门推荐刷新失败：' + popularState.error, 'fail');
    }).finally(function () {
      popularState.loading = false;
      if (hotRefresh) { hotRefresh.disabled = false; hotRefresh.classList.remove('loading'); }
      if (hotRefreshText) hotRefreshText.textContent = '刷新推荐';
    });
  }
  if (hotRefresh) {
    hotRefresh.addEventListener('click', function () {
      loadPopular({ force: true, manual: true });
    });
  }

  /* ---------- UP 主独立频道（与番剧 / 电影平级） ---------- */
  function setUpSearchStatus(cls, text) {
    if (!upSearchStatus) return;
    upSearchStatus.className = 'pgc-search-status' + (cls ? ' ' + cls : '');
    upSearchStatus.textContent = text || '';
  }
  function setUpSearchEmpty(title, desc) {
    if (upSearchEmpty) upSearchEmpty.hidden = false;
    if (upEmptyTitle) upEmptyTitle.textContent = title;
    if (upEmptyDesc) upEmptyDesc.textContent = desc;
  }
  function setUpSearchPager() {
    if (!upSearchPager) return;
    var per = upSearchState.mode === 'videos' ? UP_VIDEO_PAGE_SIZE : (upSearchState.pageSize || 20);
    var pages = Math.max(1, Math.ceil((upSearchState.total || 0) / per));
    upSearchPager.hidden = pages <= 1 || !upSearchState.kw;
    if (upPageInfo) upPageInfo.textContent = '第 ' + upSearchState.page + ' / ' + pages + ' 页' +
      (upSearchState.mode === 'videos' ? ' · 每页 ' + per : '');
    if (upPagePrev) upPagePrev.disabled = upSearchState.page <= 1;
    if (upPageNext) upPageNext.disabled = upSearchState.page >= pages;
  }
  function clearUpSearchResults() {
    if (upResultGrid) upResultGrid.innerHTML = '';
    if (upResultsCount) upResultsCount.textContent = '';
    if (upResultsTitle) upResultsTitle.textContent = '搜索结果';
    if (upResultsSub) upResultsSub.textContent = '输入 UP 主昵称或 UID 开始搜索。';
    if (upBack) upBack.hidden = true;
    if (upSearchPager) upSearchPager.hidden = true;
    setUpSearchEmpty('搜索 UP 主', '输入昵称或 UID，选中后查看其投稿视频。');
    setUpSearchStatus('', '');
  }
  function parseSpaceMid(text) {
    var v = String(text || '').trim();
    var m = v.match(/space\.bilibili\.com\/(\d{1,12})/i) || v.match(/^(?:uid\s*[:：]?\s*)?(\d{1,12})$/i);
    return m ? m[1] : '';
  }
  function normalizeUpUser(u, extra) {
    u = u || {};
    extra = extra || {};
    var mid = String(u.mid || extra.mid || '');
    var official = '';
    if (u.official_verify && u.official_verify.desc) official = u.official_verify.desc;
    else if (typeof u.verify_info === 'string') official = u.verify_info;
    return {
      mid: mid,
      name: cleanSearchTitle(u.uname || u.name || ('UID ' + mid)),
      face: fixCover(u.upic || u.face || ''),
      fans: Number(u.fans) || 0,
      videos: Number(u.videos || u.archive_count || extra.videos) || 0,
      sign: cleanSearchTitle(u.usign || u.sign || ''),
      verify: cleanSearchTitle(official || '')
    };
  }
  function clockToSeconds(text) {
    var parts = String(text || '').split(':').map(function (x) { return Number(x); });
    if (!parts.length || parts.some(function (x) { return !isFinite(x); })) return 0;
    return parts.reduce(function (sum, n) { return sum * 60 + n; }, 0);
  }
  function fmtVideoDuration(sec) {
    var n = Math.max(0, Number(sec) || 0);
    var h = Math.floor(n / 3600);
    var m = Math.floor((n % 3600) / 60);
    var s2 = Math.floor(n % 60);
    return h ? (h + ':' + String(m).padStart(2, '0') + ':' + String(s2).padStart(2, '0'))
      : (m + ':' + String(s2).padStart(2, '0'));
  }
  function normalizeUpVideo(v) {
    v = v || {};
    return {
      bvid: v.bvid || '',
      aid: v.aid || 0,
      title: cleanSearchTitle(v.title || '未命名视频'),
      cover: fixCover(v.pic || ''),
      duration: clockToSeconds(v.length),
      play: Number(v.play) || 0,
      desc: cleanSearchTitle(v.description || '')
    };
  }
  function renderUpSearchResults(users) {
    if (!upResultGrid) return;
    upResultGrid.innerHTML = '';
    if (upBack) upBack.hidden = true;
    if (upResultsTitle) upResultsTitle.textContent = '搜索结果';
    if (!users.length) {
      setUpSearchEmpty('没有找到相关 UP 主', '试试换一个昵称，或直接输入 UID / 空间链接。');
      return;
    }
    if (upSearchEmpty) upSearchEmpty.hidden = true;
    users.forEach(function (u) {
      if (!u.mid) return;
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'up-result-card';
      card.setAttribute('aria-label', '查看 UP 主 ' + u.name + ' 的投稿');
      var meta = 'UID ' + u.mid;
      if (u.fans) meta += ' · 粉丝 ' + fmtCount(u.fans);
      if (u.play) meta += ' · 近期热门播放 ' + fmtCount(u.play);
      else if (u.videos) meta += ' · 投稿 ' + fmtCount(u.videos);
      card.innerHTML = '<span class="up-avatar">' +
          '<img alt="" loading="lazy" referrerpolicy="no-referrer" src="' + escHtml(u.face) + '">' +
          '<span class="poster-fallback">' + escHtml(u.name.slice(0, 1) || 'U') + '</span>' +
        '</span>' +
        '<span class="up-main">' +
          '<span class="up-name">' + escHtml(u.name) + '</span>' +
          '<span class="up-meta">' + escHtml(meta) + '</span>' +
          (u.verify ? '<span class="up-verify">' + escHtml(u.verify) + '</span>' : '') +
          (u.sign ? '<span class="up-sign">' + escHtml(u.sign) + '</span>' : '') +
        '</span>' +
        '<span class="up-open">查看投稿 →</span>';
      var img = card.querySelector('img');
      var fb = card.querySelector('.poster-fallback');
      if (img && fb) {
        img.addEventListener('error', function () { img.style.display = 'none'; fb.hidden = false; });
        img.addEventListener('load', function () { if (fb) fb.hidden = true; });
      }
      card.addEventListener('click', function () { openUpVideos(u, 1); });
      upResultGrid.appendChild(card);
    });
  }
  function renderUpVideoResults(videos, user) {
    if (!upResultGrid) return;
    upResultGrid.innerHTML = '';
    if (upBack) upBack.hidden = false;
    if (upResultsTitle) upResultsTitle.textContent = '投稿视频';
    if (!videos.length) {
      setUpSearchEmpty('暂无投稿', '该 UP 主暂时没有可展示的投稿，或接口被风控拦截，请稍后重试。');
      return;
    }
    if (upSearchEmpty) upSearchEmpty.hidden = true;
    videos.forEach(function (v) {
      var item = normalizeUpVideo(v);
      if (!item.bvid) return;
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'pgc-result-card';
      card.setAttribute('aria-label', '打开投稿视频 ' + item.title);
      var meta = ['▶ ' + fmtCount(item.play), fmtVideoDuration(item.duration)].filter(Boolean).join(' · ');
      card.innerHTML = '<div class="pgc-result-poster">' +
        '<img alt="" loading="lazy" referrerpolicy="no-referrer" src="' + escHtml(item.cover) + '">' +
        '<span class="poster-fallback">' + escHtml(item.title.slice(0, 1) || '稿') + '</span>' +
        '<span class="pgc-result-badge">投稿</span>' +
        '</div>' +
        '<div class="pgc-result-body"><h4 class="pgc-result-name">' + escHtml(item.title) + '</h4>' +
        '<div class="pgc-result-meta">' + escHtml(meta) + '</div>' +
        (item.desc ? '<p class="pgc-result-desc">' + escHtml(item.desc) + '</p>' : '') +
        '<span class="pgc-result-open">播放并下载 →</span></div>';
      var img = card.querySelector('img');
      var fb = card.querySelector('.poster-fallback');
      if (img && fb) img.addEventListener('error', function () { img.style.display = 'none'; fb.hidden = false; });
      card.addEventListener('click', function () { openUpVideo(item); });
      upResultGrid.appendChild(card);
    });
  }
  function openUpVideo(v) {
    if (!v || !v.bvid) return;
    openWatch({
      bvid: v.bvid,
      aid: v.aid,
      title: v.title,
      owner: v.up || '',
      duration: v.duration || 0,
      pic: v.cover || ''
    }, 'up');
  }
  function restoreUpSearch() {
    if (!upSearchState.user || !upSearchState.users.length) return;
    upSearchSeq++;
    upSearchState.mode = 'search';
    upSearchState.page = upSearchState.usersPage || 1;
    upSearchState.pageSize = 20;
    upSearchState.total = upSearchState.usersTotal || upSearchState.users.length;
    if (upSearchInput) upSearchInput.value = upSearchState.kw;
    if (upSearchClear) upSearchClear.hidden = !upSearchState.kw;
    renderUpSearchResults(upSearchState.users);
    if (upResultsCount) upResultsCount.textContent = upSearchState.usersTotal ? ('共 ' + upSearchState.usersTotal + ' 位 UP 主') : '';
    if (upResultsSub) upResultsSub.textContent = '「' + upSearchState.kw + '」的 UP 主搜索结果';
    setUpSearchStatus('ok', '找到 ' + upSearchState.usersTotal + ' 位 UP 主，点击条目查看投稿');
    setUpSearchPager();
  }
  function searchUpByMid(mid) {
    var seq = ++upSearchSeq;
    upSearchState = { mode: 'search', kw: mid, page: 1, pageSize: 20, total: 0, user: null, users: [], usersTotal: 0, usersPage: 1 };
    clearUpSearchResults();
    if (upSearchInput) upSearchInput.value = mid;
    if (upSearchClear) upSearchClear.hidden = false;
    setUpSearchStatus('loading', '正在查找 UID ' + mid + ' 的 UP 主…');
    apiGet('https://api.bilibili.com/x/web-interface/card?mid=' + encodeURIComponent(mid), { preferProxy: true }).then(function (data) {
      if (seq !== upSearchSeq) return;
      var card = data && data.card;
      if (!card) throw new Error('未找到该 UID 对应的 UP 主');
      var user = normalizeUpUser(card, { mid: mid, videos: data && data.archive_count });
      upSearchState.user = user;
      upSearchState.users = [user];
      upSearchState.usersTotal = 1;
      upSearchState.total = 1;
      renderUpSearchResults([user]);
      if (upResultsCount) upResultsCount.textContent = 'UID ' + mid;
      if (upResultsSub) upResultsSub.textContent = 'UID ' + mid + ' 的 UP 主';
      setUpSearchStatus('ok', '找到「' + user.name + '」，点击条目查看投稿');
      setUpSearchPager();
    }).catch(function (err) {
      if (seq !== upSearchSeq) return;
      setUpSearchStatus('fail', '查找 UID 失败：' + (err && err.message ? err.message : '网络错误'));
      setUpSearchEmpty('没有找到该 UP 主', '请检查 UID 是否正确；也可以改用昵称搜索。');
    });
  }
  function doUpSearch(keyword, page) {
    var kw = String(keyword || '').trim();
    if (!kw) { setUpSearchStatus('warn', '请输入 UP 主昵称或 UID'); return; }
    var mid = parseSpaceMid(kw);
    if (mid) { searchUpByMid(mid); return; }
    var pg = Math.max(1, Number(page) || 1);
    var ps = 20;
    var seq = ++upSearchSeq;
    upSearchState = { mode: 'search', kw: kw, page: pg, pageSize: ps, total: 0, user: null, users: [], usersTotal: 0, usersPage: pg };
    clearUpSearchResults();
    setUpSearchStatus('loading', '正在搜索 UP 主「' + kw + '」…');
    var signedPromise = wbiSign({ search_type: 'bili_user', keyword: kw, page: pg, page_size: ps }).then(function (signed) {
      var q = Object.keys(signed).map(function (k) { return k + '=' + encodeURIComponent(signed[k]); }).join('&');
      return 'https://api.bilibili.com/x/web-interface/search/type?' + q;
    }).catch(function () {
      return 'https://api.bilibili.com/x/web-interface/search/type?search_type=bili_user&keyword=' + encodeURIComponent(kw) + '&page=' + pg + '&page_size=' + ps;
    });
    signedPromise.then(function (url) { return searchApiGet(url); }).then(function (json) {
      if (seq !== upSearchSeq) return;
      if (!json || json.code !== 0) throw new Error(biliErrorText(json));
      var d = json.data || {};
      var raw = Array.isArray(d.result) ? d.result : [];
      var users = raw.filter(function (u) { return u && u.mid; }).map(function (u) { return normalizeUpUser(u); });
      var total = Number(d.numResults) || users.length;
      upSearchState.users = users;
      upSearchState.usersTotal = total;
      upSearchState.total = total;
      upSearchState.user = users[0] || null;
      renderUpSearchResults(users);
      if (upResultsCount) upResultsCount.textContent = total ? ('共 ' + total + ' 位 UP 主') : '';
      if (upResultsSub) upResultsSub.textContent = '「' + kw + '」的 UP 主搜索结果';
      if (users.length) setUpSearchStatus('ok', '找到 ' + total + ' 位 UP 主，点击条目查看投稿');
      else setUpSearchStatus('warn', '未找到相关 UP 主，试试其他昵称或直接输入 UID');
      setUpSearchPager();
    }).catch(function (err) {
      if (seq !== upSearchSeq) return;
      setUpSearchStatus('fail', '搜索 UP 主失败：' + (err && err.message ? err.message : '网络错误'));
      setUpSearchEmpty('搜索失败', '请检查网络或稍后重试；也可以直接输入 UID。');
    });
  }
  function upVideoPageUrl(mid, pg) {
    // B 站新版空间接口会校验 dm_img 系列参数；固定一组合法浏览器指纹即可稳定翻页
    var params = {
      mid: mid,
      ps: UP_VIDEO_PAGE_SIZE,
      pn: pg,
      tid: 0,
      order: 'pubdate',
      platform: 'web',
      web_location: '333.1387',
      order_avoided: 'true',
      dm_img_list: '[]',
      dm_img_str: 'V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ',
      dm_cover_img_str: 'QU5HTEUgKE5WSURJQSwgTlZJRElBIEdlRm9yY2UgUlRYIDMwNjAgKDB4MDAwMDI1MDQpIERpcmVjdDNEMTEgdnNfNV8wIHBzXzVfMCwgRDNEMTEpR29vZ2xlIEluYy4gKE5WSURJQQ',
      dm_img_inter: '{"ds":[],"wh":[3711,4502,15],"of":[87,174,87]}'
    };
    return wbiSign(params).then(function (signed) {
      var q = Object.keys(signed).map(function (k) { return k + '=' + encodeURIComponent(signed[k]); }).join('&');
      return 'https://api.bilibili.com/x/space/wbi/arc/search?' + q;
    }).catch(function () {
      return 'https://api.bilibili.com/x/space/wbi/arc/search?mid=' + encodeURIComponent(mid) +
        '&ps=' + UP_VIDEO_PAGE_SIZE + '&pn=' + pg + '&tid=0&order=pubdate';
    });
  }
  function openUpVideos(user, page) {
    if (!user || !user.mid) return;
    var pg = Math.max(1, Number(page) || 1);
    var seq = ++upSearchSeq;
    upSearchState.mode = 'videos';
    upSearchState.user = user;
    upSearchState.page = pg;
    upSearchState.pageSize = UP_VIDEO_PAGE_SIZE;
    upSearchState.total = Number(user.videos) || 0;
    if (upResultGrid) upResultGrid.innerHTML = '';
    if (upResultsCount) upResultsCount.textContent = '';
    if (upSearchPager) upSearchPager.hidden = true;
    if (upSearchEmpty) upSearchEmpty.hidden = true;
    if (upBack) upBack.hidden = false;
    if (upResultsTitle) upResultsTitle.textContent = '投稿视频';
    if (upResultsSub) upResultsSub.textContent = 'UP 主「' + user.name + '」的投稿';
    setUpSearchStatus('loading', '正在获取「' + user.name + '」的投稿…');
    var delay = Math.max(0, 1600 - (Date.now() - upVideoReqAt));
    upVideoReqAt = Date.now() + delay;
    setTimeout(function () {
      if (seq !== upSearchSeq) return;
      upVideoPageUrl(user.mid, pg).then(function (url) { return apiGet(url, { preferProxy: true }); }).then(function (data) {
        if (seq !== upSearchSeq) return;
        var vlist = (data && data.list && Array.isArray(data.list.vlist)) ? data.list.vlist : [];
        var total = Number(data && data.page && data.page.count) || vlist.length;
        upSearchState.total = total;
        upSearchState.user.videos = Math.max(Number(upSearchState.user.videos) || 0, total);
        renderUpVideoResults(vlist, user);
        if (upResultsCount) upResultsCount.textContent = total ? ('共 ' + total + ' 个投稿') : '';
        if (upResultsSub) upResultsSub.textContent = 'UP 主「' + user.name + '」的投稿 · 第 ' + pg + ' 页';
        if (vlist.length) setUpSearchStatus('ok', '本页 ' + vlist.length + ' 个投稿，共 ' + total + ' 个；可用下方翻页查看全部');
        else setUpSearchStatus('warn', '该 UP 主暂时没有可展示的投稿');
        setUpSearchPager();
      }).catch(function (err) {
        if (seq !== upSearchSeq) return;
        var msg = err && err.message ? err.message : '网络错误';
        setUpSearchStatus('fail', '获取投稿失败：' + msg);
        setUpSearchEmpty('获取投稿失败', msg + '。可稍后重试，登录账号有助于降低风控概率。');
      });
    }, delay);
  }
  function pageUpSearch(delta) {
    var next = Math.max(1, (upSearchState.page || 1) + delta);
    if (upSearchState.mode === 'videos' && upSearchState.user) openUpVideos(upSearchState.user, next);
    else doUpSearch(upSearchState.kw, next);
  }
  if (upSearchBtn) upSearchBtn.addEventListener('click', function () { doUpSearch(upSearchInput ? upSearchInput.value : '', 1); });
  if (upSearchInput) {
    upSearchInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); doUpSearch(upSearchInput.value, 1); }
    });
    upSearchInput.addEventListener('input', function () {
      if (upSearchClear) upSearchClear.hidden = !upSearchInput.value.trim();
    });
  }
  if (upSearchClear) upSearchClear.addEventListener('click', function () {
    upSearchInput.value = '';
    upSearchClear.hidden = true;
    upSearchSeq++;
    upSearchState = { mode: 'search', kw: '', page: 1, pageSize: 20, total: 0, user: null, users: [], usersTotal: 0, usersPage: 1 };
    clearUpSearchResults();
    loadUpDiscover({ force: true });
    upSearchInput.focus();
  });
  if (upQuick) upQuick.addEventListener('click', function (ev) {
    var chip = ev.target.closest ? ev.target.closest('.pgc-quick-chip') : null;
    if (!chip) return;
    var q = chip.getAttribute('data-q') || '';
    if (!q) return;
    if (upSearchInput) upSearchInput.value = q;
    if (upSearchClear) upSearchClear.hidden = false;
    doUpSearch(q, 1);
  });
  if (upBack) upBack.addEventListener('click', restoreUpSearch);
  if (upPagePrev) upPagePrev.addEventListener('click', function () { if (upSearchState.page > 1) pageUpSearch(-1); });
  if (upPageNext) upPageNext.addEventListener('click', function () { pageUpSearch(1); });

  function applyContentMode(mode, opts) {
    if (mode !== 'hot' && mode !== 'bangumi' && mode !== 'movie' && mode !== 'video' && mode !== 'up') mode = 'video';
    if (watchPage && !watchPage.hidden) closeWatch();
    // 离开热门页时必须停止内嵌播放器，并作废仍在路上的播放请求，
    // 否则切到视频 / 番剧 / UP 主频道后音频可能在后台残留，或延迟请求把播放器重新拉起来
    if (mode !== 'hot') stopHotPlayback();
    // 手机端保持原有视频界面，桌面端才开放热门 / 番剧 / 电影频道
    if ((IS_ANDROID || (window.innerWidth && window.innerWidth <= 520)) && (!opts || !opts.force)) mode = 'video';
    var previous = contentMode;
    contentMode = mode;
    document.body.setAttribute('data-content-mode', mode);
    if (contentTabs) {
      var btns = contentTabs.querySelectorAll('.content-tab');
      for (var i = 0; i < btns.length; i++) {
        var active = btns[i].getAttribute('data-content') === mode;
        btns[i].classList.toggle('active', active);
        btns[i].setAttribute('aria-selected', active ? 'true' : 'false');
      }
    }
    if (videoWorkspace) videoWorkspace.hidden = mode !== 'video';
    if (hotPage) hotPage.hidden = mode !== 'hot';
    if (pgcSearchPage) pgcSearchPage.hidden = !(mode === 'bangumi' || mode === 'movie');
    if (upSearchPage) upSearchPage.hidden = mode !== 'up';
    try { localStorage.setItem('biliContentMode', mode); } catch (e) { }
    if (mode === 'video') return;
    if (pgcPage && !pgcPage.hidden) hidePgcPage(true);
    if (listPanel) listPanel.hidden = true;
    if (batchPanel) batchPanel.hidden = true;
    if (historyPanel) historyPanel.hidden = true;
    if (queuePanel) queuePanel.hidden = true;
    if (resultEl) resultEl.hidden = true;
    document.body.classList.remove('overlay-active');
    if (mode === 'hot') {
      if (!popularState.loaded && !popularState.loading) loadPopular({ force: true });
      return;
    }
    if (mode === 'up') {
      if (previous !== mode && upSearchInput && (!opts || opts.focus !== false)) upSearchInput.focus();
      // 和番剧 / 电影一致：进频道就给一批，不用先想关键词
      loadUpDiscover({});
      return;
    }
    updatePgcSearchLabels(mode);
    if (previous !== mode || !opts || opts.reset !== false) {
      pgcSearchState = { kind: mode, kw: '', page: 1, pageSize: 20, total: 0 };
      if (pgcSearchInput) { pgcSearchInput.value = ''; if (!opts || opts.focus !== false) pgcSearchInput.focus(); }
      if (pgcSearchClear) pgcSearchClear.hidden = true;
      if (pgcResultsSub) pgcResultsSub.textContent = mode === 'movie' ? '输入关键词开始搜索，或直接粘贴电影链接。' : '输入关键词开始搜索，或直接粘贴番剧链接。';
      clearPgcSearchResults();
      // 默认给一批「每次启动都不一样」的推荐，不用先想关键词
      loadPgcDiscover(mode);
    }
  }
  function updatePgcSearchPager() {
    if (!pgcSearchPager) return;
    var pages = Math.max(1, Math.ceil((pgcSearchState.total || 0) / pgcSearchState.pageSize));
    pgcSearchPager.hidden = pages <= 1 || !pgcSearchState.kw;
    if (pgcPageInfo) pgcPageInfo.textContent = '第 ' + pgcSearchState.page + ' / ' + pages + ' 页';
    if (pgcPagePrev) pgcPagePrev.disabled = pgcSearchState.page <= 1;
    if (pgcPageNext) pgcPageNext.disabled = pgcSearchState.page >= pages;
  }
  function pgcResultMatchesKind(r, kind) {
    // PGC 搜索接口通常按 media_bangumi / media_ft 分类；有 media_type 时再做一次保险过滤。
    var mt = Number(r && (r.media_type != null ? r.media_type : (r.season_type != null ? r.season_type : 0)));
    if (mt !== 1 && mt !== 2) return true;
    return kind === 'movie' ? mt === 2 : mt === 1;
  }
  function renderPgcSearchResults(items, kind) {
    if (!pgcResultGrid) return;
    pgcResultGrid.innerHTML = '';
    if (!items.length) {
      if (pgcSearchEmpty) pgcSearchEmpty.hidden = false;
      if (pgcEmptyTitle) pgcEmptyTitle.textContent = '没有找到相关' + pgcSearchKindLabel(kind);
      if (pgcEmptyDesc) pgcEmptyDesc.textContent = '试试换一个名称，或直接粘贴 ss / ep 编号或对应页面链接。';
      return;
    }
    if (pgcSearchEmpty) pgcSearchEmpty.hidden = true;
    items.forEach(function (r) {
      var seasonId = r.season_id || r.seasonId || '';
      var mediaId = r.media_id || r.mediaId || '';
      var ref = seasonId ? ('ss' + seasonId) : (mediaId ? ('md' + mediaId) : '');
      if (!ref) return;
      var title = cleanSearchTitle(r.title || r.title_display || '未命名');
      var desc = cleanSearchTitle(r.desc || r.summary || r.evaluate || '');
      var cover = fixCover(r.cover || r.image_url || '');
      var indexShow = r.index_show || r.indexShow || '';
      var score = '';
      if (r.media_score && typeof r.media_score === 'object') score = r.media_score.score || '';
      else if (typeof r.media_score === 'number') score = r.media_score;
      if (!score) score = (typeof r.rating === 'number' || typeof r.rating === 'string') ? r.rating : '';
      if (!score) score = (typeof r.score === 'number' || typeof r.score === 'string') ? r.score : '';
      var meta = [];
      if (score) meta.push('评分 ' + score);
      if (indexShow) meta.push(indexShow);
      var styles = Array.isArray(r.styles) ? r.styles.filter(Boolean).join(' / ') : '';
      if (styles) meta.push(styles);
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'pgc-result-card';
      card.setAttribute('aria-label', '打开' + title + '下载页');
      card.innerHTML = '<div class="pgc-result-poster">' +
        '<img alt="" loading="lazy" referrerpolicy="no-referrer" src="' + escHtml(cover) + '">' +
        '<span class="poster-fallback">' + escHtml(title.slice(0, 1) || pgcSearchKindLabel(kind).slice(0, 1)) + '</span>' +
        '<span class="pgc-result-badge">' + pgcSearchKindLabel(kind) + '</span>' +
        '</div>' +
        '<div class="pgc-result-body"><h4 class="pgc-result-name">' + escHtml(title) + '</h4>' +
        (meta.length ? '<div class="pgc-result-meta">' + escHtml(meta.join(' · ')) + '</div>' : '') +
        (desc ? '<p class="pgc-result-desc">' + escHtml(desc) + '</p>' : '') +
        '<span class="pgc-result-open">打开下载页 →</span></div>';
      var img = card.querySelector('img');
      var fb = card.querySelector('.poster-fallback');
      if (img && fb) img.addEventListener('error', function () { img.style.display = 'none'; fb.hidden = false; });
      card.addEventListener('click', function () { startParse(ref); });
      card.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); startParse(ref); }
      });
      pgcResultGrid.appendChild(card);
    });
    if (!pgcResultGrid.children.length && pgcSearchEmpty) pgcSearchEmpty.hidden = false;
  }
  /* ---------- 番剧 / 电影推荐：进频道就给一批，每次启动换一批 ---------- */
  var pgcDiscoverState = { kind: '', items: [], loading: false, updatedAt: 0, poolSize: 0 };
  var PGC_DISCOVER_COUNT = 12;
  var PGC_POOL_MAX = 90;  // 一池 90 部：够换七批，再靠「整池推完只排除上一批」兜底
  function pgcSeenKey(kind) { return 'bili_pgc_seen_' + (kind === 'movie' ? 'movie' : 'bangumi'); }
  // 「1341.8万追番」这种热度串转成数字，用来给同分作品排序
  function pgcHeatValue(str) {
    var m = String(str || '').match(/([\d.]+)\s*(亿|万)?/);
    if (!m) return 0;
    var n = Number(m[1]) || 0;
    if (m[2] === '亿') n *= 1e8;
    else if (m[2] === '万') n *= 1e4;
    return n;
  }
  function pgcIndexUrl(kind, page) {
    var seasonType = kind === 'movie' ? 2 : 1;
    return 'https://api.bilibili.com/pgc/season/index/result?st=1&order=3&season_type=' + seasonType +
      '&page=' + page + '&season_version=-1&spoken_language_type=-1&area=-1&is_finish=-1&copyright=-1' +
      '&season_status=-1&season_month=-1&year=-1&style_id=-1&sort=0&page_size=25&type=1';
  }
  function fetchPgcPool(kind) {
    var seasonType = kind === 'movie' ? 2 : 1;
    var rankUrl = 'https://api.bilibili.com/pgc/web/rank/list?day=3&season_type=' + seasonType;
    // 三日榜只有 48 部电影（按 7 分筛完 36 部），换三批就转完一圈；
    // 番剧索引库里还有几千部，并 3 页热度榜进来，池子能撑到几十批。
    var rankReq = hotTimeout(apiPgc(rankUrl), 14000).then(function (data) {
      var list = (data && Array.isArray(data.list)) ? data.list : [];
      return list.map(function (r) {
        var score = String(r.rating || '').replace(/[^0-9.]/g, '');
        return {
          season_id: r.season_id,
          title: cleanSearchTitle(r.title || ''),
          cover: fixCover(r.cover || r.ss_horizontal_cover || ''),
          media_score: { score: score },
          index_show: (r.new_ep && r.new_ep.index_show) || '',
          styles: [],
          desc: '',
          _score: Number(score) || 0,
          _views: Number((r.stat || {}).view) || 0
        };
      });
    }).catch(function () { return []; });
    var indexReq = Promise.all([1, 2, 3].map(function (page) {
      return hotTimeout(apiGet(pgcIndexUrl(kind, page), { preferProxy: true }), 14000).then(function (data) {
        var list = (data && Array.isArray(data.list)) ? data.list : [];
        return list.map(function (r) {
          var score = String(r.score || r.rating || '').replace(/[^0-9.]/g, '');
          return {
            season_id: r.season_id,
            title: cleanSearchTitle(r.title || ''),
            cover: fixCover(r.cover || ''),
            media_score: { score: score },
            index_show: r.index_show || '',
            styles: [],
            desc: '',
            _score: Number(score) || 0,
            _views: pgcHeatValue(r.order)
          };
        });
      }).catch(function () { return []; });
    })).then(function (pages) {
      return pages.reduce(function (all, one) { return all.concat(one); }, []);
    });
    return Promise.all([rankReq, indexReq]).then(function (res) {
      var byId = {};
      var all = [];
      res[0].concat(res[1]).forEach(function (x) {
        if (!x || !x.season_id || !x.title) return;
        var id = String(x.season_id);
        if (!byId[id]) { byId[id] = x; all.push(x); return; }
        // 同一部同时在榜和索引里出现时，保留信息更全的那条（榜带播放量、索引带热度）
        if (!byId[id]._views && x._views) byId[id]._views = x._views;
        if (!byId[id]._score && x._score) { byId[id]._score = x._score; byId[id].media_score = x.media_score; }
      });
      if (!all.length) throw new Error('榜单和索引都没有返回内容');
      // 先按评分和热度排一遍：随机换批，但不会把 6 分的塞进推荐位
      all.sort(function (a, b) { return (b._score - a._score) || (b._views - a._views); });
      // 榜单尾部混着 2.x 分的片子，直接推荐等于砸招牌：先卡 7.0，数量不够再退回 6.0
      var good = all.filter(function (x) { return x._score >= 7; });
      if (good.length < PGC_DISCOVER_COUNT) good = all.filter(function (x) { return x._score >= 6; });
      if (good.length < PGC_DISCOVER_COUNT) good = all;
      return good.slice(0, PGC_POOL_MAX);
    });
  }
  // 排除最近推荐过的，随机取 12 部；整池都推过就清空历史重新来一轮
  function pickPgcDiscover(pool, kind) {
    var key = pgcSeenKey(kind);
    var seenIds = loadSeen(key);
    var seedBase = {};
    var seen = {};
    seenIds.forEach(function (id) { seen[id] = 1; });
    var fresh = pool.filter(function (x) { return !seen[String(x.season_id)]; });
    if (fresh.length < Math.min(PGC_DISCOVER_COUNT, pool.length)) {
      // 整池都推过了：只保留上一批当排除项，保证「换一批」至少不会把刚看过的又端上来
      seenIds = seenIds.slice(0, PGC_DISCOVER_COUNT);
      seedBase = {};
      seenIds.forEach(function (id) { seedBase[id] = 1; });
      fresh = pool.filter(function (x) { return !seedBase[String(x.season_id)]; });
    }
    shuffleInPlace(fresh);
    var picked = fresh.slice(0, PGC_DISCOVER_COUNT);
    saveSeen(key, picked.map(function (x) { return String(x.season_id); }).concat(seenIds));
    return picked;
  }
  function renderPgcDiscover(kind, items, poolSize) {
    renderPgcSearchResults(items, kind);
    if (pgcResultsTitle) pgcResultsTitle.textContent = '为你推荐';
    if (pgcResultsSub) pgcResultsSub.textContent = '每部都是榜单里挑的，每次启动换一批（候选 ' + poolSize + ' 部' + pgcSearchKindLabel(kind) + '）';
    if (pgcResultsCount) pgcResultsCount.textContent = '本次推荐 ' + items.length + ' 部';
    if (pgcSearchPager) pgcSearchPager.hidden = true;
    if (pgcSearchEmpty) pgcSearchEmpty.hidden = items.length > 0;
    if (pgcDiscoverRefresh) pgcDiscoverRefresh.hidden = items.length === 0;
    renderPgcQuick(kind, items);
  }
  function loadPgcDiscover(kind, opts) {
    opts = opts || {};
    if (!pgcResultGrid) return Promise.resolve();
    kind = kind === 'movie' ? 'movie' : 'bangumi';
    if (pgcDiscoverState.loading) return Promise.resolve();
    if (!opts.force && pgcDiscoverState.kind === kind && pgcDiscoverState.items.length &&
        Date.now() - pgcDiscoverState.updatedAt < 5 * 60e3) {
      renderPgcDiscover(kind, pgcDiscoverState.items, pgcDiscoverState.poolSize);
      return Promise.resolve();
    }
    pgcDiscoverState.loading = true;
    if (pgcDiscoverRefresh) pgcDiscoverRefresh.disabled = true;
    if (pgcResultsSub) pgcResultsSub.textContent = '正在挑选' + pgcSearchKindLabel(kind) + '…';
    setPgcSearchStatus('loading', '正在获取' + pgcSearchKindLabel(kind) + '推荐…');
    return fetchPgcPool(kind).then(function (pool) {
      pgcDiscoverState.loading = false;
      // 用户在推荐回来之前已经自己搜了：别拿推荐覆盖搜索结果
      if (pgcSearchState && pgcSearchState.kw) return;
      var picked = pickPgcDiscover(pool, kind);
      pgcDiscoverState = { kind: kind, items: picked, loading: false, updatedAt: Date.now(), poolSize: pool.length };
      renderPgcDiscover(kind, picked, pool.length);
      setPgcSearchStatus('ok', '推荐已更新 · 想看别的点「换一批」，或直接搜索');
    }).catch(function (err) {
      pgcDiscoverState.loading = false;
      if (pgcSearchState && pgcSearchState.kw) return;
      // 拿不到推荐不能挡搜索：清掉旧的推荐卡片，把入口留给搜索
      if (pgcResultGrid) pgcResultGrid.innerHTML = '';
      if (pgcResultsSub) pgcResultsSub.textContent = '推荐暂时不可用，输入关键词直接搜索。';
      if (pgcResultsCount) pgcResultsCount.textContent = '';
      setPgcSearchStatus('warn', '推荐加载失败：' + ((err && err.message) || '网络错误') + '，可直接搜索');
      if (pgcSearchEmpty) pgcSearchEmpty.hidden = false;
      if (pgcEmptyTitle) pgcEmptyTitle.textContent = '搜索你的下一部' + pgcSearchKindLabel(kind);
      if (pgcEmptyDesc) pgcEmptyDesc.textContent = '支持名称、ss / ep 编号和页面链接。';
      if (pgcDiscoverRefresh) pgcDiscoverRefresh.hidden = false;
      renderPgcQuick(kind, null);
    }).finally(function () {
      if (pgcDiscoverRefresh) pgcDiscoverRefresh.disabled = false;
    });
  }
  if (pgcDiscoverRefresh) {
    pgcDiscoverRefresh.addEventListener('click', function () {
      loadPgcDiscover(contentMode, { force: true });
    });
  }

  /* ---------- UP 主推荐：取热门榜上的作者，每次启动换一批 ---------- */
  var upDiscoverState = { items: [], poolSize: 0, loading: false, updatedAt: 0 };
  var UP_SEEN_KEY = 'bili_up_seen';
  var UP_DISCOVER_COUNT = 12;
  function upCollectOwners(list, map) {
    (list || []).forEach(function (v) {
      var o = v && v.owner;
      if (!o || !o.mid) return;
      var id = String(o.mid);
      if (!map[id]) map[id] = { mid: o.mid, name: cleanSearchTitle(o.name || ''), face: fixCover(o.face || ''), videos: 0, play: 0 };
      map[id].videos += 1;
      map[id].play += Number((v.stat || {}).view) || 0;
    });
  }
  function fetchUpPool() {
    // 主用站内排行榜（作者信息全）；排行榜偶发 412 时退回热门榜前几页的作者，别让推荐整块空掉
    var rankingReq = hotTimeout(apiGet('https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all', { preferProxy: true }), 14000)
      .then(function (data) { return (data && Array.isArray(data.list)) ? data.list : []; })
      .catch(function () { return []; });
    return rankingReq.then(function (rankList) {
      var map = {};
      upCollectOwners(rankList, map);
      var pool = Object.keys(map).map(function (k) { return map[k]; });
      if (pool.length >= 20) return pool;
      var pages = [1, 2, 3].map(function (pn) {
        return hotTimeout(apiGet('https://api.bilibili.com/x/web-interface/popular?ps=20&pn=' + pn, { preferProxy: true }), 14000)
          .then(function (data) { return (data && Array.isArray(data.list)) ? data.list : []; })
          .catch(function () { return []; });
      });
      return Promise.all(pages).then(function (lists) {
        lists.forEach(function (one) { upCollectOwners(one, map); });
        var merged = Object.keys(map).map(function (k) { return map[k]; }).filter(function (u) { return u.mid && u.name; });
        if (!merged.length) throw new Error('没有拿到可用的 UP 主');
        return merged;
      });
    }).then(function (pool) {
      if (!pool.length) throw new Error('没有拿到可用的 UP 主');
      // 只在前 60 位里抽：能换批，但不会把冷门号塞进推荐位
      pool.sort(function (a, b) { return b.play - a.play; });
      return pool.slice(0, 60);
    });
  }
  function pickUpDiscover(pool) {
    var seenIds = loadSeen(UP_SEEN_KEY);
    var seen = {};
    seenIds.forEach(function (id) { seen[id] = 1; });
    var fresh = pool.filter(function (u) { return !seen[String(u.mid)]; });
    if (fresh.length < Math.min(UP_DISCOVER_COUNT, pool.length)) {
      seenIds = seenIds.slice(0, UP_DISCOVER_COUNT);
      var seed = {};
      seenIds.forEach(function (id) { seed[id] = 1; });
      fresh = pool.filter(function (u) { return !seed[String(u.mid)]; });
    }
    shuffleInPlace(fresh);
    var picked = fresh.slice(0, UP_DISCOVER_COUNT);
    saveSeen(UP_SEEN_KEY, picked.map(function (u) { return String(u.mid); }).concat(seenIds));
    return picked;
  }
  function renderUpDiscover(users, poolSize) {
    renderUpSearchResults(users);
    if (upResultsTitle) upResultsTitle.textContent = '为你推荐';
    if (upResultsSub) upResultsSub.textContent = '取热门榜上正火的 UP 主，每次启动换一批（候选 ' + poolSize + ' 位）';
    if (upResultsCount) upResultsCount.textContent = '本次推荐 ' + users.length + ' 位';
    if (upSearchPager) upSearchPager.hidden = true;
    if (upBack) upBack.hidden = true;
    if (upDiscoverRefresh) upDiscoverRefresh.hidden = users.length === 0;
    renderQuickChips(upQuick, chipNames(users, 3), UP_QUICK_KEYWORDS);
  }
  function loadUpDiscover(opts) {
    opts = opts || {};
    if (!upResultGrid) return Promise.resolve();
    if (upDiscoverState.loading) return Promise.resolve();
    if (!opts.force && upDiscoverState.items.length && Date.now() - upDiscoverState.updatedAt < 5 * 60e3) {
      renderUpDiscover(upDiscoverState.items, upDiscoverState.poolSize);
      return Promise.resolve();
    }
    upDiscoverState.loading = true;
    if (upDiscoverRefresh) upDiscoverRefresh.disabled = true;
    if (upResultsSub) upResultsSub.textContent = '正在挑选值得关注的 UP 主…';
    setUpSearchStatus('loading', '正在获取 UP 主推荐…');
    return fetchUpPool().then(function (pool) {
      upDiscoverState.loading = false;
      if (upSearchState && upSearchState.kw) return;
      var picked = pickUpDiscover(pool);
      upDiscoverState = { items: picked, poolSize: pool.length, loading: false, updatedAt: Date.now() };
      renderUpDiscover(picked, pool.length);
      setUpSearchStatus('ok', '推荐已更新 · 点条目看 TA 的投稿，或直接搜索昵称 / UID');
    }).catch(function (err) {
      upDiscoverState.loading = false;
      if (upSearchState && upSearchState.kw) return;
      if (upResultGrid) upResultGrid.innerHTML = '';
      if (upResultsSub) upResultsSub.textContent = '推荐暂时不可用，输入昵称或 UID 直接搜索。';
      if (upResultsCount) upResultsCount.textContent = '';
      setUpSearchStatus('warn', '推荐加载失败：' + ((err && err.message) || '网络错误') + '，可直接搜索');
      setUpSearchEmpty('搜索 UP 主', '输入昵称或 UID，选中后查看其投稿视频。');
      renderQuickChips(upQuick, null, UP_QUICK_KEYWORDS);
      if (upDiscoverRefresh) upDiscoverRefresh.hidden = false;
    }).finally(function () {
      if (upDiscoverRefresh) upDiscoverRefresh.disabled = false;
    });
  }
  if (upDiscoverRefresh) {
    upDiscoverRefresh.addEventListener('click', function () { loadUpDiscover({ force: true }); });
  }

  function doPgcSearch(keyword, page) {
    var kw = String(keyword || '').trim();
    var kind = contentMode === 'movie' ? 'movie' : 'bangumi';
    if (!kw) { setPgcSearchStatus('warn', '请输入' + pgcSearchKindLabel(kind) + '名称或链接'); return; }
    var pg = Math.max(1, Number(page) || 1);
    var ps = 20;
    pgcSearchState = { kind: kind, kw: kw, page: pg, pageSize: ps, total: 0 };
    setPgcSearchStatus('loading', '正在搜索' + pgcSearchKindLabel(kind) + '「' + kw + '」…');
    if (pgcResultsTitle) pgcResultsTitle.textContent = '搜索结果';
    if (pgcDiscoverRefresh) pgcDiscoverRefresh.hidden = true;
    if (pgcSearchEmpty) pgcSearchEmpty.hidden = true;
    if (pgcResultsCount) pgcResultsCount.textContent = '';
    if (pgcSearchPager) pgcSearchPager.hidden = true;
    var searchType = kind === 'movie' ? 'media_ft' : 'media_bangumi';
    var signedPromise = wbiSign({ search_type: searchType, keyword: kw, page: pg, page_size: ps }).then(function (signed) {
      var q = Object.keys(signed).map(function (k) { return k + '=' + encodeURIComponent(signed[k]); }).join('&');
      return 'https://api.bilibili.com/x/web-interface/search/type?' + q;
    }).catch(function () {
      return 'https://api.bilibili.com/x/web-interface/search/type?search_type=' + searchType + '&keyword=' + encodeURIComponent(kw) + '&page=' + pg + '&page_size=' + ps;
    });
    signedPromise.then(function (url) { return searchApiGet(url); }).then(function (data) {
      var d = (data && data.data) || {};
      var results = Array.isArray(d.result) ? d.result : [];
      results = results.filter(function (r) { return pgcResultMatchesKind(r, kind); });
      var total = Number(d.numResults) || results.length;
      pgcSearchState.total = total;
      renderPgcSearchResults(results, kind);
      if (pgcResultsCount) pgcResultsCount.textContent = total ? ('共 ' + total + ' 条' + pgcSearchKindLabel(kind)) : '';
      if (pgcResultsSub) pgcResultsSub.textContent = '「' + kw + '」的' + pgcSearchKindLabel(kind) + '搜索结果';
      if (results.length) setPgcSearchStatus('ok', '找到 ' + total + ' 条结果');
      else setPgcSearchStatus('warn', '未找到相关' + pgcSearchKindLabel(kind) + '，试试其他名称或编号');
      updatePgcSearchPager();
    }).catch(function (err) {
      setPgcSearchStatus('fail', '搜索失败：' + (err && err.message || '网络错误'));
      if (pgcSearchEmpty) pgcSearchEmpty.hidden = false;
      if (pgcEmptyTitle) pgcEmptyTitle.textContent = '搜索失败';
      if (pgcEmptyDesc) pgcEmptyDesc.textContent = '请检查网络或稍后重试；也可以直接粘贴 ss / ep 编号。';
    });
  }
  function submitPgcSearch() {
    var v = pgcSearchInput ? pgcSearchInput.value.trim() : '';
    if (!v) { setPgcSearchStatus('warn', '请输入' + pgcSearchKindLabel(contentMode) + '名称或链接'); return; }
    if (/^(https?:)?\/\//i.test(v) || /^(ss|ep|md)\d+/i.test(v) || /^BV[0-9A-Za-z]{10}/i.test(v) || /^(av|favlist)\d*/i.test(v)) {
      if (/^BV[0-9A-Za-z]{10}/i.test(v) || /^(av|favlist)\d*/i.test(v)) {
        setPgcSearchStatus('fail', '当前是' + pgcSearchKindLabel(contentMode) + '频道，普通视频链接请切换到「视频」后再解析。');
        return;
      }
      startParse(v);
      return;
    }
    doPgcSearch(v, 1);
  }
  if (contentTabs) {
    contentTabs.addEventListener('click', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('.content-tab') : null;
      if (!btn) return;
      applyContentMode(btn.getAttribute('data-content'));
    });
  }
  if (pgcSearchBtn) pgcSearchBtn.addEventListener('click', submitPgcSearch);
  if (pgcSearchInput) {
    pgcSearchInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); submitPgcSearch(); }
    });
    pgcSearchInput.addEventListener('input', function () {
      if (pgcSearchClear) pgcSearchClear.hidden = !pgcSearchInput.value.trim();
    });
  }
  if (pgcSearchClear) pgcSearchClear.addEventListener('click', function () {
    pgcSearchInput.value = '';
    pgcSearchClear.hidden = true;
    clearPgcSearchResults();
    loadPgcDiscover(contentMode);
    pgcSearchInput.focus();
  });
  if (pgcQuick) pgcQuick.addEventListener('click', function (ev) {
    var chip = ev.target.closest ? ev.target.closest('.pgc-quick-chip') : null;
    if (!chip) return;
    var q = chip.getAttribute('data-q') || '';
    if (!q) return;
    pgcSearchInput.value = q;
    pgcSearchClear.hidden = false;
    doPgcSearch(q, 1);
  });
  if (pgcPagePrev) pgcPagePrev.addEventListener('click', function () { if (pgcSearchState.page > 1) doPgcSearch(pgcSearchState.kw, pgcSearchState.page - 1); });
  if (pgcPageNext) pgcPageNext.addEventListener('click', function () { doPgcSearch(pgcSearchState.kw, pgcSearchState.page + 1); });

  // ---- UI 模式切换：已移入设置页（精简版 / 完全版） ----
  var uiModeSelect = $('ui-mode-select');
  function applyUiMode(mode) {
    var lite = mode === 'lite';
    if (uiModeSelect) uiModeSelect.value = lite ? 'lite' : 'full';
    // 只切换 body 级开关，不再逐个改 .hidden：
    // 这样切频道 / 切音频时其他逻辑写 hidden 也不会把精简版覆盖掉；
    // 切回完全版时也不会误把「音频模式该隐藏」的编码 / 封装选项放出来。
    document.body.classList.toggle('ui-lite', lite);
    document.body.setAttribute('data-ui-mode', lite ? 'lite' : 'full');
    try { localStorage.setItem('biliUiMode', mode); } catch (e) { }
  }
  if (uiModeSelect) {
    uiModeSelect.addEventListener('change', function () {
      var mode = uiModeSelect.value === 'lite' ? 'lite' : 'full';
      applyUiMode(mode);
      showToast(mode === 'lite' ? '已切换到精简版' : '已切换到完全版', 'ok');
    });
  }
  var savedMode = 'full';
  try { savedMode = localStorage.getItem('biliUiMode') || 'full'; } catch (e) { }
  applyUiMode(savedMode);

  // 初始化桌面端频道（手机端强制保持视频页）
  var savedContent = 'video';
  try { savedContent = localStorage.getItem('biliContentMode') || 'video'; } catch (e) { }
  applyContentMode(savedContent, { silent: true, focus: false });

  // 代理自动重连：客户端版代理异步就绪，未连接时每 2 秒自动重检，
  // 连接成功后停止；避免启动初期显示“未连接”需手动刷新
  var proxyRetryTimer = null;
  checkProxy().then(function (alive) {
    if (!alive && !proxyRetryTimer) {
      proxyRetryTimer = setInterval(function () {
        checkProxy().then(function (a2) {
          if (a2 && proxyRetryTimer) {
            clearInterval(proxyRetryTimer);
            proxyRetryTimer = null;
            setNote('ok', '本地代理已连接');
          }
        });
      }, 2000);
    }
  });
})();
