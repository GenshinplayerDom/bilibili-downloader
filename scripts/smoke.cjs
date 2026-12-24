'use strict';
const { _electron: electron } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

(async () => {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-ui-test-'));
  const downloads = path.join(temp, 'downloads'); fs.mkdirSync(downloads);
  const dataDir = path.join(temp, 'profile'); fs.mkdirSync(dataDir);
  fs.writeFileSync(path.join(dataDir, 'download_dir.txt'), downloads);
  const launchEnv = { ...process.env, BILI_HEADLESS: '1', BILI_DATA_DIR: dataDir };
  delete launchEnv.ELECTRON_RUN_AS_NODE;
  const executablePath = process.env.BILI_SMOKE_EXECUTABLE || require('electron');
  const application = await electron.launch({ executablePath, args: process.env.BILI_SMOKE_EXECUTABLE ? [] : [root], env: launchEnv });
  let page;
  const errors = [];
  try {
    // Replace only the transport in this isolated app instance. No real Bilibili
    // requests, user credentials, or user download folders are used by this test.
    await application.evaluate(({ app }, rootDir) => {
      const require = process.mainModule.require.bind(process.mainModule);
      const { Readable } = require('stream');
      const { Downloader } = require(app.getAppPath() + '/lib/downloader.js');
      globalThis.smokeFail = false;
      Downloader.prototype.response = async function (url, headers, signal) {
        if (globalThis.smokeFail) throw new Error('模拟网络中断');
        // 直链过期：B 站直链约 2 小时失效，续传若沿用旧地址就是这里的效果
        if (/expired/.test(new URL(url).pathname)) throw new Error('HTTP 403');
        const fixture = globalThis.smokeMedia && globalThis.smokeMedia[new URL(url).pathname];
        const data = fixture ? require('fs').readFileSync(fixture) : Buffer.alloc(64 * 1024, 0x5a);
        const range = /bytes=(\d+)-(\d+)/.exec(headers.Range || '');
        const start = range ? Number(range[1]) : 0, end = range ? Number(range[2]) : data.length - 1;
        const response = Readable.from((async function* () {
          for (let i = start; i <= end; i += 1024) {
            if (signal.aborted) throw signal.reason;
            if (end > 0) await new Promise(resolve => setTimeout(resolve, 80));
            yield data.subarray(i, Math.min(i + 1024, end + 1));
          }
        })());
        response.statusCode = range ? 206 : 200;
        response.headers = { 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${data.length}` };
        response.on('error', () => {});
        return response;
      };
    }, root);
    const context = application.context();
    const upstreamUrls = [];
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.protocol === 'file:') return route.continue();
      const upstream = new URL(url.searchParams.get('url') || 'https://api.bilibili.com/');
      upstreamUrls.push(url.searchParams.get('url') || '');
      let body = { ok: true, login: { logged: false }, identity: {} };
      if (url.pathname === '/api') {
        let data = {};
        if (upstream.pathname.endsWith('/nav')) data = { wbi_img: { img_url: 'https://i0.hdslb.com/' + 'a'.repeat(32) + '.png', sub_url: 'https://i0.hdslb.com/' + 'b'.repeat(32) + '.png' } };
        if (upstream.pathname.endsWith('/x/web-interface/popular')) {
          const palettes = [['#ff8aa0', '#7b6cf6'], ['#4facfe', '#00f2fe'], ['#f6d365', '#fda085'], ['#a18cd1', '#fbc2eb'], ['#43e97b', '#38f9d7']];
          const cover = (i) => {
            const [a, b] = palettes[i % palettes.length];
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><circle cx="${80 + (i * 37) % 460}" cy="${70 + (i * 29) % 200}" r="120" fill="rgba(255,255,255,.30)"/><circle cx="${560 - (i * 23) % 400}" cy="${300 - (i * 17) % 180}" r="78" fill="rgba(255,255,255,.18)"/><text x="42" y="318" font-family="Arial, sans-serif" font-size="62" font-weight="700" fill="rgba(255,255,255,.92)">HOT ${String(i + 1).padStart(2, '0')}</text></svg>`;
            return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
          };
          data = {
            list: Array.from({ length: 20 }, (_, i) => ({
              bvid: 'BV1hot0000' + String(10 + i), aid: 500 + i, cid: 600 + i,
              title: '热门视频 ' + (i + 1), pic: cover(i), duration: 600 + i * 30,
              owner: { name: '热门UP主' + (i + 1) }, stat: { view: 100000 + i * 5000, danmaku: 1000 + i * 100 },
              rcmd_reason: { content: '正在热播' }
            }))
          };
        }
        if (upstream.pathname.endsWith('/x/web-interface/search/type') && upstream.searchParams.get('search_type') === 'bili_user') {
          const avatar = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#00aeec"/><text x="64" y="82" text-anchor="middle" font-family="Arial" font-size="58" font-weight="700" fill="#fff">影</text></svg>');
          data = {
            numResults: 2,
            result: [
              { mid: 946974, uname: '影视飓风', usign: '无限进步｜影视制作与数码评测', fans: 19159960, videos: 939, upic: avatar, verify_info: '2025百大UP主' },
              { mid: 123456, uname: '测试UP主', usign: '一个用来验证昵称搜索的账号', fans: 12000, videos: 8, upic: '', verify_info: '' }
            ]
          };
        }
        if (upstream.pathname.endsWith('/x/space/wbi/arc/search')) {
          const pn = Number(upstream.searchParams.get('pn')) || 1;
          const ps = Number(upstream.searchParams.get('ps')) || 50;
          const total = 120;
          const start = (pn - 1) * ps;
          data = {
            page: { pn, ps, count: total },
            list: { vlist: Array.from({ length: Math.max(0, Math.min(ps, total - start)) }, (_, i) => {
              const n = start + i + 1;
              return {
                bvid: n === 1 ? 'BV1up0000012' : ('BV1up' + String(100000 + n)),
                aid: 900 + n, title: 'UP 投稿视频 ' + n,
                pic: '', length: n === 2 ? '1:02:03' : ((10 + n) + ':00'), play: 1000 * n,
                description: '投稿视频简介 ' + n, author: '影视飓风', mid: 946974, created: 1700000000 + n
              };
            }) }
          };
        }
        if (upstream.pathname.endsWith('/x/web-interface/card')) {
          const avatar = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#00aeec"/><text x="64" y="82" text-anchor="middle" font-family="Arial" font-size="58" font-weight="700" fill="#fff">影</text></svg>');
          data = {
            card: { mid: '946974', name: '影视飓风', face: avatar, fans: 19159960, sign: '无限进步｜影视制作与数码评测', official_verify: { desc: '2025百大UP主' } },
            archive_count: 939
          };
        }
        if (upstream.pathname.endsWith('/view') && upstream.searchParams.get('bvid') === 'BV1upower1x7') data = {
          bvid: 'BV1upower1x7', aid: 7, cid: 70, title: '充电专属测试', pic: '', duration: 10, owner: { name: 'UP' },
          stat: { view: 1 }, is_upower_exclusive: true, pages: [{ page: 1, cid: 70, part: '正片', duration: 10 }]
        };
        else if (upstream.pathname.endsWith('/view')) data = {
          bvid: 'BV1xx411c7mD', aid: 1, cid: 10, title: '下载体验测试', pic: '', duration: 10, owner: { name: '本地测试' }, stat: { view: 10 },
          pages: [{ page: 1, cid: 10, part: '<img src=x onerror="window.injected=true">', duration: 10 }, { page: 2, cid: 20, part: '第二分 P', duration: 10 }]
        };
        if (upstream.pathname.endsWith('/playurl') && upstream.searchParams.get('cid') === '70') {
          // 模拟未充电账号取流：错误码 + 服务端文案
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 87007, message: '充电专属视频，请先充电' }) });
          return;
        }
        if (upstream.pathname.endsWith('/playurl')) data = { quality: 80, accept_quality: [80, 64, 32], dash: { video: [{ id: 80, baseUrl: 'https://test.bilivideo.com/video', codecs: 'avc1', bandwidth: 1000 }], audio: [{ id: 30216, baseUrl: 'https://test.bilivideo.com/audio-lo', bandwidth: 67169 }, { id: 30280, baseUrl: 'https://test.bilivideo.com/audio', bandwidth: 140764 }] } };
        if (upstream.pathname.startsWith('/x/web-interface/ranking/v2')) {
          // 站内排行榜：热门新内容不足时的补充池，也是 UP 主推荐的来源
          data = { list: Array.from({ length: 36 }, (_, i) => ({
            bvid: 'BV1rank00' + String(10 + i), aid: 8000 + i, cid: 9000 + i,
            title: '排行榜视频 ' + (i + 1), pic: '', duration: 300,
            owner: { mid: 600000 + i, name: '排行UP' + (i + 1), face: '' },
            stat: { view: 500000 - i * 5000, danmaku: 100 }
          })) };
        }
        if (upstream.pathname.startsWith('/pgc/web/rank/list')) {
          // 番剧推荐候选池：负载挂在 result 下（不是 data），season_type=1 番剧、2 电影
          const st = upstream.searchParams.get('season_type') === '2' ? 2 : 1;
          body = { code: 0, result: { list: Array.from({ length: 60 }, (_, i) => ({
            season_id: (st === 2 ? 70000 : 80000) + i, title: (st === 2 ? '测试电影 ' : '测试番剧 ') + (i + 1),
            cover: 'https://i0.hdslb.com/rank' + i + '.jpg', rating: (9.8 - i * 0.01).toFixed(1),
            new_ep: { index_show: '全' + (10 + i) + '话' }, stat: { view: 100000 - i * 1000 }
          })) } };
        } else if (upstream.pathname.startsWith('/pgc/view/web/media')) {
          body = { code: 0, result: { media_id: 22630575, season_id: 48412, title: '免费电影测试', type: 2 } };
        } else if (upstream.pathname.startsWith('/pgc/view/web/season') && upstream.searchParams.get('ep_id') === '900001') {
          body = { code: 0, result: {
            season_id: 48411, type: 2, title: '电影解析测试', season_title: '电影解析测试', cover: 'https://i0.hdslb.com/m.jpg',
            up_info: { uname: '哔哩哔哩电影' }, actors: '甲\\n乙', stat: { views: 100, danmakus: 5, likes: 7, reply: 1 },
            rights: { is_preview: 1, only_vip_download: 1 },
            episodes: [{ ep_id: 900001, aid: 900001, bvid: 'BV1movie1x7', cid: 900001, title: '正片', long_title: '', cover: 'https://i0.hdslb.com/e.jpg', duration: 7182000 }]
          } };
        } else if (upstream.pathname.startsWith('/pgc/view/web/season') &&
                   (upstream.searchParams.get('ep_id') === '900002' || upstream.searchParams.get('season_id') === '48412')) {
          body = { code: 0, result: {
            season_id: 48412, type: 2, title: '免费电影测试', season_title: '免费电影测试', cover: 'https://i0.hdslb.com/m2.jpg',
            up_info: { uname: '哔哩哔哩电影' }, stat: { views: 1 }, rights: { is_preview: 0 },
            episodes: [{ ep_id: 900002, aid: 900002, bvid: 'BV1movie2x7', cid: 900002, title: '正片', cover: 'https://i0.hdslb.com/e2.jpg', duration: 3600000 }]
          } };
        } else if (upstream.pathname.startsWith('/pgc/view/web/season') && upstream.searchParams.get('season_id') === '77001') {
          body = { code: 0, result: {
            season_id: 77001, type: 1, title: '未开播测试', season_title: '未开播测试', cover: 'https://i0.hdslb.com/nc.jpg',
            up_info: { uname: '测试番组' }, stat: {}, episodes: [],
            section: [{ id: 1, title: '预告', episodes: [{ ep_id: 900010, aid: 900010, bvid: 'BV1pre1x7', cid: 900010, title: '预告', cover: 'https://i0.hdslb.com/pv.jpg', duration: 120000 }] }]
          } };
        } else if (upstream.pathname.startsWith('/pgc/view/web/season')) {
          // 番剧季度：3 集，含 ep_id / cid / 毫秒时长
          body = { code: 0, result: {
            season_id: 33145, title: '番剧解析测试', season_title: '番剧解析测试', cover: 'https://i0.hdslb.com/cover.jpg',
            up_info: { name: '测试番组' }, stat: { views: 10, danmakus: 2, likes: 3, reply: 1 },
            episodes: [1, 2, 3].map(i => ({ ep_id: 318440 + i, aid: 1000 + i, bvid: 'BV1xx411c7m' + i, cid: 2000 + i,
              title: '第 ' + i + ' 话', long_title: '[剧集 ' + i + ']', cover: 'https://i0.hdslb.com/ep' + i + '.jpg', duration: [600000, 1200000, 300000][i - 1] }))
          } };
        } else if (upstream.pathname.startsWith('/pgc/player/web/playurl') && upstream.searchParams.get('ep_id') === '900001') {
          // 大会员电影、无权限账号：只给 6 分钟试看
          body = { code: 0, result: { quality: 32, is_preview: 1, durl: [{ url: 'https://test.bilivideo.com/video', length: 360708, size: 65536 }], accept_quality: [112, 80] } };
        } else if (upstream.pathname.startsWith('/pgc/player/web/playurl')) {
          body = { code: 0, result: { quality: 80, accept_quality: [80], durl: [{ url: 'https://test.bilivideo.com/video', size: 65536, length: 60 }],
            dash: { video: [{ id: 80, baseUrl: 'https://test.bilivideo.com/video', codecs: 'avc1', bandwidth: 1000 }],
              audio: [{ id: 30216, baseUrl: 'https://test.bilivideo.com/audio-lo', bandwidth: 67169 },
                      { id: 30280, baseUrl: 'https://test.bilivideo.com/audio', bandwidth: 140764 }] } } };
        } else {
          body = { code: 0, data };
        }
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    page = await application.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluate(() => localStorage.setItem('bili_guide_seen_v2', '1'));
    await page.reload();
    await page.locator('#url-input').fill('BV1xx411c7mD');
    // 当前 UI 设计为「手动输入不自动解析」，需回车（或粘贴）才触发解析
    await page.locator('#url-input').press('Enter');
    await page.locator('#result').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('.page-chip img').count(), 0);
    assert.equal(await page.evaluate(() => !!window.injected), false);

    // v1.10.7：分 P 链接必须落到那一 P。旧实现把 ?p= 丢掉，粘 P2 的链接永远给 P1，
    // 用户以为下的是第二集，实际下的是第一集。
    await page.locator('#url-input').fill('https://www.bilibili.com/video/BV1xx411c7mD?p=2');
    await page.locator('#url-input').press('Enter');
    await page.waitForFunction(() => {
      const chip = document.querySelector('#pages-list .page-chip.active');
      return !!(chip && /P2/.test(chip.textContent));
    }, null, { timeout: 10000 });
    assert.equal(await page.evaluate(() => document.querySelectorAll('#pages-list .page-chip.active').length), 1, '分 P 选中态只能有一个');
    // 回到普通链接，后续下载用例仍从 P1 开始
    await page.locator('#url-input').fill('BV1xx411c7mD');
    await page.locator('#url-input').press('Enter');
    await page.waitForFunction(() => {
      const chip = document.querySelector('#pages-list .page-chip.active');
      return !!(chip && /P1/.test(chip.textContent));
    }, null, { timeout: 10000 });
    // 下载任务统一进入右下角队列；冒烟测试需要显式打开浮层才能操作任务按钮。
    const queueCards = () => page.locator('#queue-list .task-card');
    const openQueue = async () => {
      if (await page.locator('#queue-panel').isHidden()) {
        await page.locator('#queue-orb').click();
        await page.locator('#queue-panel').waitFor({ state: 'visible' });
      }
    };
    const closeQueue = async () => {
      if (!(await page.locator('#queue-panel').isHidden())) {
        await page.locator('#queue-back').click();
        assert.equal(await page.locator('#queue-panel').isHidden(), true, '关闭按钮应能收起下载队列');
      }
    };
    const waitQueueCard = async (index, selector, timeout = 15000) => {
      await page.waitForFunction(({ index, selector }) => {
        const card = document.querySelectorAll('#queue-list .task-card')[index];
        return !!(card && card.querySelector(selector));
      }, { index, selector }, { timeout });
    };
    const waitLastQueueCard = async (selector, timeout = 15000) => {
      await page.waitForFunction(selector => {
        const cards = document.querySelectorAll('#queue-list .task-card');
        const card = cards[cards.length - 1];
        return !!(card && card.querySelector(selector));
      }, selector, { timeout });
    };
    await page.locator('#type-seg [data-type="audio"]').click();
    await page.locator('#dl-btn').click();
    await page.waitForFunction(() => {
      const btn = document.querySelector('#queue-list .task-card .task-pause');
      return !!(btn && !btn.hidden);
    }, null, { timeout: 10000 });
    await openQueue();
    const first = queueCards().nth(0);
    // 模拟流只有 ~1.3s，暂停按钮可能在等待『元素稳定』时就随任务完成而消失，故跳过稳定性检查
    await first.locator('.task-pause').click({ force: true });
    await page.waitForFunction(() => document.querySelector('#queue-list .task-status').textContent === '已暂停');
    // 「继续下载」必须是统一样式的任务按钮，不能落回浏览器默认 button 的黑色边框
    const resumeStyle = await first.locator('.task-resume').evaluate(el => {
      const s = getComputedStyle(el);
      return { radius: s.borderRadius, style: s.borderTopStyle, width: s.borderTopWidth, display: s.display };
    });
    assert.equal(resumeStyle.radius, '6px');
    assert.equal(resumeStyle.style, 'solid');
    assert.equal(resumeStyle.width, '1px');
    assert.notEqual(resumeStyle.display, 'none');
    // 没有终态任务时不提供「清除完成」，避免误删正在下载 / 暂停的任务。
    assert.equal(await page.locator('#queue-clear-done').isHidden(), true, '没有已完成任务时清除完成应隐藏');
    assert.equal(await queueCards().count(), 1);
    // 暂停态按钮为 .task-resume（.task-pause 此时是隐藏的）
    await first.locator('.task-resume').click({ force: true });
    await closeQueue();
    await waitQueueCard(0, '.task-status.done');
    const original = fs.readdirSync(downloads).find(name => name.endsWith('.m4a'));
    assert.ok(original); assert.equal(fs.statSync(path.join(downloads, original)).size, 65536);
    await page.locator('#dl-btn').click();
    await waitQueueCard(1, '.task-status.done');
    assert.equal(fs.readdirSync(downloads).filter(name => name.endsWith('.m4a')).length, 2);
    assert.ok(fs.readdirSync(downloads).some(name => name.includes('(1)')));
    await application.evaluate(() => { globalThis.smokeFail = true; });
    await page.locator('#dl-btn').click();
    await waitQueueCard(2, '.task-status.error');
    await application.evaluate(() => { globalThis.smokeFail = false; });
    await openQueue();
    await queueCards().nth(2).locator('.task-retry').click();
    await closeQueue();
    await waitQueueCard(3, '.task-status.done');
    // v1.10.6：界面里已经有任务时，切语言必须整段跑完。
    // 旧版这一步调用并不存在的 renderTasks()，只要任务列表非空就抛 ReferenceError，
    // 其后的代理文案 / 保存目录说明 / 并发说明 / 更新面板全部停在旧语言（pageerror 也会记到 errors）。
    const taskCount = await page.evaluate(() => document.querySelectorAll('.task-card').length);
    assert.ok(taskCount >= 4, '语言切换用例需要在「已有任务」的界面上执行，当前任务卡 ' + taskCount + ' 张');
    const langSwitched = await page.evaluate(() => {
      const sel = document.getElementById('lang-select');
      sel.value = 'en';
      sel.dispatchEvent(new Event('change'));
      const proxy = document.getElementById('proxy-state');
      return {
        proxy: proxy ? proxy.textContent.trim() : '',
        done: [...document.querySelectorAll('.task-card .task-status')].map(n => n.textContent.trim()),
      };
    });
    // 代理状态文案由 applyLang 中「任务重渲染」之后的语句写入，它变了说明整段没被异常打断
    assert.ok(langSwitched.proxy && !/[\u4e00-\u9fa5]/.test(langSwitched.proxy),
      '切英文后代理状态文案仍含中文：' + langSwitched.proxy);
    assert.ok(langSwitched.done.some(t => t === 'Done'), '已完成任务的英文状态应为 Done，实际：' + langSwitched.done.join('|'));
    await page.evaluate(() => {
      const sel = document.getElementById('lang-select');
      sel.value = 'zh';
      sel.dispatchEvent(new Event('change'));
    });
    assert.equal(await page.locator('#proxy-state').innerText().then(t => /[\u4e00-\u9fa5]/.test(t)), true, '切回中文后代理状态应恢复中文');

    // IPC cannot delete an unrelated existing media file, even in Downloads.
    const unrelated = path.join(downloads, 'unrelated.mp4'); fs.writeFileSync(unrelated, 'keep');
    const result = await page.evaluate(file => window.biliAPI.deleteFile(file), unrelated);
    assert.equal(result.ok, false); assert.equal(fs.readFileSync(unrelated, 'utf8'), 'keep');
    // Exercise actual FFmpeg muxing with synthetic local media, without network access.
    const ffmpeg = require('ffmpeg-static');
    const video = path.join(temp, 'video.mp4'), audio = path.join(temp, 'audio.m4a');
    execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=12', '-t', '1', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { stdio: 'ignore', windowsHide: true });
    execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '1', '-c:a', 'aac', audio], { stdio: 'ignore', windowsHide: true });
    await application.evaluate((_, media) => { globalThis.smokeMedia = media; }, { '/real-video': video, '/real-audio': audio });
    const merged = await page.evaluate(() => window.biliAPI.muxDownload({ token: 'smoke_mux', videoUrls: ['https://test.bilivideo.com/real-video'], audioUrls: ['https://test.bilivideo.com/real-audio'], filename: 'merged.mp4', threads: 4 }));
    assert.equal(merged.ok, true, merged.error);
    execFileSync(ffmpeg, ['-v', 'error', '-i', merged.path, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'], { stdio: 'pipe', windowsHide: true });
    // 番剧：ep 链接 → PGC 季度解析 → 独立番剧下载页 → 选集 → 按 PGC 取流下载
    await openQueue();
    await page.locator('#queue-clear-done').click();
    await closeQueue();
    await page.locator('#url-input').fill('https://www.bilibili.com/bangumi/play/ep318443');
    await page.locator('#url-input').press('Enter');
    await page.locator('#pgc-page').waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForFunction(() => document.querySelectorAll('#pgc-ep-list .pgc-ep').length === 3, null, { timeout: 10000 });
    assert.equal(await page.locator('#pgc-kind').innerText(), '番剧下载');
    assert.equal(await page.locator('#pgc-ep-list .pgc-ep').nth(2).getAttribute('class'), 'pgc-ep active', '应默认选中链接对应的第 3 集');
    // PGC 的 duration 是毫秒：600000ms 必须显示成 10:00，而不是 166 小时
    assert.match(await page.locator('#pgc-ep-list .pgc-ep').first().innerText(), /10:00/, '剧集时长应按秒格式化');
    assert.match(await page.locator('#pgc-selected').innerText(), /05:00/, '默认选中的第 3 集应显示自己的时长');
    // 底部操作栏必须为右下角队列小球让位，且保持紧凑，不能盖住「下载本集」
    const actionBox = await page.locator('.pgc-actionbar').boundingBox();
    const orbBox = await page.locator('#queue-orb').boundingBox();
    assert.ok(actionBox && orbBox, '番剧页底部操作栏与队列小球都应可见');
    assert.ok(actionBox.x + actionBox.width <= orbBox.x - 4 || actionBox.y >= orbBox.y + orbBox.height + 4,
      '底部操作栏不得与右下角队列小球重叠');
    assert.ok(actionBox.height <= 72, '底部操作栏应保持单行紧凑高度，实际 ' + actionBox.height);

    // 切集时旧的分片区间必须失效，否则会按上一集的时间轴去截取
    await page.locator('#pgc-clip').fill('00:01-00:02');
    await page.locator('#pgc-ep-list .pgc-ep').first().click();
    assert.match(await page.locator('#pgc-selected').innerText(), /10:00/, '切集后已选时长必须跟着变');
    assert.equal(await page.locator('#pgc-clip').inputValue(), '', '切集应清空上一集的分片区间');
    await page.locator('#pgc-ep-list .pgc-ep').nth(2).click();
    // 番剧取流复用上面的真实音视频样本，确保 DASH 合流走真实 FFmpeg 路径
    await application.evaluate((_, media) => { globalThis.smokeMedia = Object.assign(globalThis.smokeMedia || {}, media); }, { '/video': video, '/audio': audio });
    await page.locator('#pgc-download').click();
    await waitQueueCard(0, '.task-bar', 5000);
    const episodeTask = queueCards().last();
    // 番剧页是 z-index:75 的全屏覆盖层：下载队列必须同样盖在详情页上方，
    // 打开后能看到新任务的进度，而不是被详情页遮住。
    await openQueue();
    const queueBlur = await page.evaluate(() => {
      const panel = document.getElementById('queue-panel');
      const style = getComputedStyle(panel);
      return style.backdropFilter || style.webkitBackdropFilter || '';
    });
    assert.match(queueBlur, /blur/, '下载队列浮层应使用毛玻璃虚化背景');
    const taskCardVisible = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('#queue-list .task-card'));
      const card = cards[cards.length - 1];
      const box = document.getElementById('queue-list');
      if (!card || !box) return false;
      const rect = card.getBoundingClientRect();
      const boxRect = box.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(24, rect.height / 2));
      return rect.top >= boxRect.top - 1 && rect.bottom <= boxRect.bottom + 1 &&
        !!(hit && hit.closest('.task-card') === card);
    });
    assert.equal(taskCardVisible, true, '番剧下载任务应显示在下载队列中并位于详情页上方');
    assert.ok((await episodeTask.locator('.task-status').textContent()).trim().length > 0, '新任务应显示进度状态');
    assert.ok(await episodeTask.locator('.task-bar').count(), '新任务应显示进度条');
    fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
    await page.screenshot({ path: path.join(root, 'artifacts/pgc-download-progress.png'), fullPage: true });
    await closeQueue();
    await waitQueueCard(0, '.task-status.done', 20000);
    assert.ok(upstreamUrls.some(u => u.includes('/pgc/view/web/season') && u.includes('ep_id=318443')), '应使用 PGC 季度接口解析');
    assert.ok(upstreamUrls.some(u => u.includes('/pgc/player/web/playurl') && u.includes('ep_id=318443')), '剧集取流必须走 PGC playurl 并带 ep_id');
    assert.ok(fs.readdirSync(downloads).some(name => name.endsWith('.mp4')), '番剧应落盘为 mp4');
    // 音频档位必须取最高码率（30280），不能因为 30216 排在前面就选 64k 低档
    assert.equal(upstreamUrls.filter(u => u.includes('audio-lo')).length, 0, '不得请求 64k 低档音频');
    // 整季批量：每集都要带上自己的 ep_id，否则只有第一集会走 PGC 取流
    const mp4Before = fs.readdirSync(downloads).filter(n => n.endsWith('.mp4')).length;
    await page.locator('#pgc-download-all').click();
    await page.locator('#batch-panel').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#batch-start').click();
    // 整季 3 集必须一次性全部入队并同时开跑，不能只启动第 1 集后串行等待
    await page.waitForFunction(() => document.querySelectorAll('#queue-list .task-card').length >= 4, null, { timeout: 5000 });
    await openQueue();
    await page.screenshot({ path: path.join(root, 'artifacts/pgc-batch-concurrent.png'), fullPage: false });
    await closeQueue();
    await page.waitForFunction(() => /批量下载已全部结束/.test(document.body.innerText), null, { timeout: 60000 });
    assert.ok(fs.readdirSync(downloads).filter(n => n.endsWith('.mp4')).length >= mp4Before + 3, '整季批量应下载 3 集');
    assert.equal(new Set(upstreamUrls.filter(u => u.includes('/pgc/player/web/playurl')).map(u => (/ep_id=(\d+)/.exec(u) || [])[1])).size, 3, '三个剧集应分别带自己的 ep_id 取流');
    const pgcBatchNames = fs.readdirSync(downloads).filter(n => n.endsWith('.mp4') && n.startsWith('番剧解析测试 第'));
    assert.ok(pgcBatchNames.some(n => n.startsWith('番剧解析测试 第1集 剧集 1_')), '番剧批量文件名应为「番剧名 第n集 本集名」');
    assert.ok(pgcBatchNames.some(n => n.startsWith('番剧解析测试 第3集 剧集 3_')), '番剧批量文件应使用每集自己的集号');
    assert.equal(pgcBatchNames.some(n => n.includes('[剧集')), false, '番剧批量文件不应再保留 [集名] 标签');
    assert.equal(pgcBatchNames.some(n => n.includes('（3 集）')), false, '番剧批量文件不应带季度集数后缀');
    await page.locator('#batch-back').click();
    await page.locator('#pgc-back').click();
    // 电影（大会员）：能读出来，但试看片段必须拒绝保存，不能当完整影片交付
    await page.locator('#url-input').fill('https://www.bilibili.com/bangumi/play/ep900001');
    await page.locator('#url-input').press('Enter');
    await page.locator('#pgc-page').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#pgc-kind').innerText(), '电影下载');
    assert.equal(await page.locator('#pgc-title').innerText(), '电影解析测试');
    assert.match(await page.locator('#pgc-meta').innerText(), /哔哩哔哩电影/, '电影制作方应取 up_info.uname');
    assert.match(await page.locator('#pgc-selected').innerText(), /1:59:42/, '电影时长应按毫秒换算');
    // 探测阶段就应提示只有试看权限，而不是等用户点下载才失败
    await page.waitForFunction(() => /试看/.test(document.querySelector('#pgc-note').textContent), null, { timeout: 10000 });
    const movieMp4Before = fs.readdirSync(downloads).filter(n => n.endsWith('.mp4')).length;
    await page.locator('#pgc-download').click();
    const movieTask = queueCards().last();
    await waitLastQueueCard('.task-status.error');
    assert.match(await movieTask.textContent(), /试看|大会员/, '试看片段应明确拒绝并说明原因');
    assert.equal(fs.readdirSync(downloads).filter(n => n.endsWith('.mp4')).length, movieMp4Before, '试看片段不得落盘');

    // 电影（免费）：完整读取并保存
    await page.locator('#pgc-back').click();
    await page.locator('#url-input').fill('https://www.bilibili.com/bangumi/play/ep900002');
    await page.locator('#url-input').press('Enter');
    await page.locator('#pgc-page').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#pgc-title').innerText(), '免费电影测试');
    assert.equal((await page.locator('#pgc-note').innerText()).includes('试看'), false, '换片后不应残留上一部影片的试看提示');
    await page.locator('#pgc-download').click();
    await waitLastQueueCard('.task-status.done', 20000);
    assert.ok(fs.readdirSync(downloads).filter(n => n.endsWith('.mp4')).length > movieMp4Before, '免费电影应落盘');

    // 未开播季度：episodes 为空但 section 有预告，必须能展示并提示，不能停在空白
    await page.locator('#pgc-back').click();
    await page.locator('#url-input').fill('https://www.bilibili.com/bangumi/play/ss77001');
    await page.locator('#url-input').press('Enter');
    await page.locator('#pgc-page').waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForFunction(() => /暂无正片/.test(document.getElementById('pgc-note').textContent), null, { timeout: 10000 });
    assert.equal(await page.locator('#pgc-title').innerText(), '未开播测试');
    assert.equal(await page.locator('#pgc-ep-list .pgc-ep').count(), 1, '应回落到 section 里的预告');
    assert.equal(await page.locator('#pgc-download-all').isVisible(), false, '只有一条预告时不应显示下载全部');

    // 媒体页（md…）：不含剧集，需 media → season 两级解析；单集电影不该出现「下载全部」
    const mdMp4Before = fs.readdirSync(downloads).filter(n => n.endsWith('.mp4')).length;
    await page.locator('#pgc-back').click();
    await page.locator('#url-input').fill('https://www.bilibili.com/bangumi/media/md22630575');
    await page.locator('#url-input').press('Enter');
    await page.locator('#pgc-page').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#pgc-title').innerText(), '免费电影测试');
    assert.equal(await page.locator('#pgc-download-all').isVisible(), false, '单集电影不应显示下载全部');
    assert.ok(upstreamUrls.some(u => u.includes('/pgc/view/web/media') && u.includes('media_id=22630575')), '应通过 media 接口解析 md 页');
    await page.locator('#pgc-download').click();
    await waitLastQueueCard('.task-status.done', 20000);
    assert.ok(fs.readdirSync(downloads).filter(n => n.endsWith('.mp4')).length > mdMp4Before, 'md 页应能正常下载');

    await page.locator('#pgc-back').click();
    // 充电专属：解析后明确提示，取流被拒时给出可理解的失败原因
    await page.locator('#url-input').fill('BV1upower1x7');
    await page.locator('#url-input').press('Enter');
    await page.waitForFunction(() => /充电专属/.test(document.body.innerText), null, { timeout: 10000 });
    await page.locator('#dl-btn').click();
    const upowerTask = queueCards().last();
    await waitLastQueueCard('.task-status.error');
    assert.ok(/充电专属/.test(await upowerTask.textContent()), '失败提示应说明是充电专属内容');
    // 右下角下载队列小球：打开 → 可拖动浮层 → 再次点击收起 → 再点击弹出
    const queueOrb = page.locator('#queue-orb');
    await queueOrb.click();
    await page.locator('#queue-panel').waitFor({ state: 'visible' });
    await page.waitForTimeout(150);
    assert.equal(await queueOrb.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#queue-orb-icon').innerText(), '✕');
    assert.ok(await page.locator('#queue-list .task-card').count() > 0, '队列浮层应展示任务');
    const queueFirstHeight = await page.locator('#queue-list .task-card').first().evaluate(el => el.getBoundingClientRect().height);
    assert.ok(queueFirstHeight > 20, '已完成任务在队列中不应被折叠为 0 高');
    const queueBox = await page.locator('#queue-panel').boundingBox();
    assert.ok(queueBox.width <= 660, '桌面端队列应为浮动窗，而不是整页全屏');
    assert.ok(queueBox.height > 300 && queueBox.height <= 420, '队列篇幅应受限，靠列表内部滑动查看');
    assert.ok(queueBox.x > 0 && queueBox.y > 0, '队列浮层应位于右下角而非贴满屏幕');
    assert.equal(await page.locator('#queue-clear-done').isVisible(), true, '队列应提供清除完成按钮');
    fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
    await page.screenshot({ path: path.join(root, 'artifacts/queue-compact.png') });
    const dragStart = await page.locator('#queue-drag-handle').boundingBox();
    await page.mouse.move(dragStart.x + 40, dragStart.y + 20);
    await page.mouse.down();
    await page.mouse.move(dragStart.x - 90, dragStart.y + 70, { steps: 6 });
    await page.mouse.up();
    const movedBox = await page.locator('#queue-panel').boundingBox();
    assert.ok(Math.abs(movedBox.x - queueBox.x) > 20, '拖动标题栏应能水平移动队列浮层（受屏幕边界夹取）');
    assert.ok(Math.abs(movedBox.y - queueBox.y) > 20, '拖动标题栏应能垂直移动队列浮层');
    await queueOrb.click();
    assert.equal(await page.locator('#queue-panel').isHidden(), true, '再次点击小球应收起队列');
    assert.equal(await queueOrb.getAttribute('aria-expanded'), 'false');
    await queueOrb.click();
    await page.locator('#queue-panel').waitFor({ state: 'visible' });
    await page.locator('#queue-clear-done').click();
    assert.equal(await page.locator('#queue-list .task-card').count(), 0, '清除完成应移除终态任务');
    await page.locator('#queue-back').click();
    assert.equal(await page.locator('#queue-panel').isHidden(), true, '队列关闭按钮应能收起浮层');
    assert.equal(await queueOrb.getAttribute('aria-expanded'), 'false');

    // 视频批量命名：每个分P只保留本视频 / 分P名称，不再拼接 P 序号与父标题
    await page.locator('.content-tab[data-content="video"]').click();
    await page.locator('#url-input').fill('BV1xx411c7mD');
    await page.locator('#url-input').press('Enter');
    await page.waitForFunction(() => /下载体验测试/.test(document.querySelector('#v-title').textContent), null, { timeout: 10000 });
    // 普通视频详情卡必须给出预估大小（随清晰度 / 类型变化）
    const dlSizeText = (await page.locator('#dl-size').textContent()).trim();
    assert.match(dlSizeText, /预估视频大小：约/, '普通视频详情卡应显示预估大小');
    assert.equal(await page.locator('#dl-size').isVisible(), true, '预估大小应可见');
    await page.locator('#btn-all').click();
    await page.locator('#batch-panel').waitFor({ state: 'visible', timeout: 10000 });
    const videoBatchNames = await page.locator('.batch-item-name').allTextContents();
    assert.deepEqual(videoBatchNames, ['下载体验测试', '第二分 P'], '视频批量列表只显示原视频 / 分P名称');
    // 批量下载页：勾选总量 + 每行单集预估
    assert.match((await page.locator('#batch-size').textContent()).trim(), /已选 2 项 · 预估视频总大小：约/, '批量页应显示勾选总量预估');
    const rowSizes = await page.locator('.batch-item-size').allTextContents();
    assert.equal(rowSizes.length, 2, '每个批量条目都应显示单集预估大小');
    assert.ok(rowSizes.every(t => /^约 /.test(t.trim())), '单集预估值格式应为「约 X」');
    const videoBatchBefore = fs.readdirSync(downloads).filter(n => n.endsWith('.mp4')).length;
    await page.locator('#batch-start').click();
    await page.waitForFunction(() => /批量下载已全部结束/.test(document.body.innerText), null, { timeout: 60000 });
    const videoFiles = fs.readdirSync(downloads).filter(n => n.endsWith('.mp4'));
    assert.ok(videoFiles.length >= videoBatchBefore + 2, '视频批量应下载两个分P');
    assert.ok(videoFiles.some(n => n.startsWith('第二分 P_')), '视频批量文件应保留分P原名');
    assert.ok(videoFiles.some(n => n.startsWith('下载体验测试_')), '清理后标题为空的分P应回退原视频名');
    assert.equal(videoFiles.some(n => n.includes('[P')), false, '视频批量文件不应再拼接 [P 序号]');
    await page.locator('#batch-back').click();

    // 热门推荐独立频道：桌面端首次进入自动加载，页面没有搜索栏，刷新按钮重新请求
    await page.locator('.content-tab[data-content="hot"]').click();
    await page.locator('#hot-page').waitFor({ state: 'visible', timeout: 10000 });
    // 卡片数量必须能被当前列数整除（末行填满，不留孤儿卡空位）
    const hotFilled = () => page.evaluate(() => {
      const g = document.getElementById('hot-grid');
      const n = g.querySelectorAll('.hot-card').length;
      const cols = getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
      return { n, cols, ok: n >= 15 && n % cols === 0 };
    });
    await page.waitForFunction(() => {
      const g = document.getElementById('hot-grid');
      const n = g.querySelectorAll('.hot-card').length;
      const cols = getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
      return n >= 15 && n % cols === 0;
    }, null, { timeout: 15000 });
    assert.equal(await page.locator('#url-input').isVisible(), false, '热门页不应显示搜索栏');
    assert.match(await page.locator('#hot-title').textContent(), /今天大家在看什么/);
    assert.ok((await page.locator('#hot-updated').textContent()).trim().length > 0, '热门页应显示更新时间');
    const hotCard = page.locator('#hot-grid .hot-card').first();
    assert.equal(await hotCard.locator('.hot-cover img').count(), 1, '热门卡片应保留封面');
    assert.ok((await hotCard.locator('.hot-title').textContent()).trim().length > 0, '热门卡片应保留标题');
    assert.equal(await page.locator('#hot-refresh').isVisible(), true, '热门页应有专属刷新按钮');
    // 桌面软件缩放：窗口变窄时列数应跟着减少，而不是固定列宽溢出。
    const hotColumns = () => page.evaluate(() => getComputedStyle(document.getElementById('hot-grid')).gridTemplateColumns.split(' ').filter(Boolean).length);
    // 隐藏窗口的原生 setSize 在 Linux 下不触发重排，这里直接改变内容区宽度，
    // 验证软件缩放时网格会自动增减列数而不是溢出。
    const setHotWidth = async (width) => {
      await page.evaluate(w => {
        const el = document.getElementById('hot-page');
        el.style.width = w + 'px';
        el.style.maxWidth = 'none';
      }, width);
      await page.waitForTimeout(120);
    };
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.waitForTimeout(260);
    assert.equal(await hotColumns(), 4, '宽屏窗口热门网格应为四列');
    await page.waitForTimeout(400);
    let filled = await hotFilled();
    assert.ok(filled.ok, `四列时卡片数应能被 4 整除，实际 ${filled.n} 张 / ${filled.cols} 列`);
    await setHotWidth(900);
    assert.equal(await hotColumns(), 3, '900px 内容区热门网格应为三列');
    await page.waitForTimeout(360);
    filled = await hotFilled();
    assert.ok(filled.ok, `三列时卡片数应能被 3 整除，实际 ${filled.n} 张 / ${filled.cols} 列`);
    await setHotWidth(700);
    assert.equal(await hotColumns(), 2, '700px 内容区热门网格应为两列');
    await page.waitForTimeout(360);
    filled = await hotFilled();
    assert.ok(filled.ok, `两列时卡片数应能被 2 整除，实际 ${filled.n} 张 / ${filled.cols} 列`);
    await page.evaluate(() => {
      const el = document.getElementById('hot-page');
      el.style.width = '';
      el.style.maxWidth = '';
    });
    await page.waitForTimeout(160);
    const hotRequestsBefore = upstreamUrls.filter(u => u.includes('/x/web-interface/popular')).length;
    await page.locator('#hot-refresh').click();
    // 热门改版后不再是「翻到第 2 页」，而是重新抽一批候选页；等按钮从禁用恢复即视为本次刷新结束。
    await page.waitForFunction(() => /正在/.test(document.querySelector('#hot-status').textContent), null, { timeout: 8000 });
    await page.waitForFunction(() => {
      const st = document.querySelector('#hot-status');
      return !/正在/.test(st.textContent) && document.querySelectorAll('#hot-grid .hot-card').length >= 15;
    }, null, { timeout: 30000 });
    assert.ok(upstreamUrls.filter(u => u.includes('/x/web-interface/popular')).length > hotRequestsBefore, '刷新应重新请求热门接口');
    assert.match(await page.locator('#hot-status').innerText(), /热门榜|新内容/, '刷新后状态应说明取了几页、换出多少新内容');
    assert.equal(await page.locator('#hot-refresh').isDisabled(), false, '刷新结束后按钮应恢复可用');

    // 点击热门卡片应进入独立的视频播放页（左上角返回键回到推荐页），而不是在推荐页里塞一块播放栏。
    // 刷新后第一批可能换成了排行榜来源，标题按点中的那张卡本身来校验
    const firstHotTitle = (await page.locator('#hot-grid .hot-card .hot-title').first().innerText()).trim();
    await hotCard.click();
    await page.locator('#watch-page').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#hot-page').isHidden(), true, '打开播放页后推荐页应让位');
    assert.equal(await page.locator('#watch-kind').innerText(), '热门推荐', '播放页应标明来源频道');
    assert.ok((await page.locator('#hot-watch-title').textContent()).includes(firstHotTitle.slice(0, 6)), '播放页应显示所选视频标题');
    assert.equal(await page.locator('#hot-download').isVisible(), true, '播放页应提供下载本视频按钮');
    assert.ok(await page.locator('#hot-qn option').count() > 0, '播放页应同步清晰度选项');
    await page.waitForFunction(() => document.querySelector('#hot-dl-size').textContent.includes('预估'), null, { timeout: 10000 });
    await page.locator('#watch-back').click();
    await page.locator('#hot-page').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#watch-page').isHidden(), true, '返回键应关闭播放页');
    const stopped = await page.evaluate(() => {
      const v = document.getElementById('hot-video');
      return { paused: v.paused, src: v.getAttribute('src'), loadingHidden: document.getElementById('hot-watch-loading').hidden };
    });
    assert.equal(stopped.paused, true, '退出播放页后视频必须暂停');
    assert.equal(stopped.src, null, '退出播放页后应清空视频地址，避免后台残留音频');
    assert.equal(stopped.loadingHidden, true, '退出播放页后应清空加载提示');

    // UP 主是顶层独立频道：与番剧 / 电影平级，不在番剧搜索页内切换
    await page.locator('.content-tab[data-content="up"]').click();
    await page.locator('#up-search-page').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#pgc-search-page').isHidden(), true, 'UP 主频道不应复用番剧搜索页');
    assert.equal(await page.locator('.content-tab[data-content="up"]').getAttribute('aria-selected'), 'true');
    assert.match(await page.locator('#up-search-input').getAttribute('placeholder'), /UP 主/, 'UP 主频道应有独立搜索框');
    const upWideBox = await page.locator('#up-search-page').boundingBox();
    assert.ok(upWideBox && upWideBox.width >= 900, 'UP 页应使用桌面宽版布局，实际 ' + (upWideBox && upWideBox.width));
    // UP 主频道和番剧 / 电影一样：进来先给一批推荐，可换一批，快捷词跟着推荐走
    await page.waitForFunction(() => document.querySelectorAll('#up-result-grid .up-result-card').length >= 6, null, { timeout: 20000 });
    assert.equal((await page.locator('#up-results-title').innerText()).trim(), '为你推荐', 'UP 频道进入即推荐，标题应是「为你推荐」');
    assert.equal(await page.locator('#up-discover-refresh').isVisible(), true, 'UP 推荐态应提供「换一批」');
    const upNames = () => page.evaluate(() => [...document.querySelectorAll('#up-result-grid .up-name')].map(n => n.textContent.trim()));
    const upBatch1 = await upNames();
    assert.equal(new Set(upBatch1).size, upBatch1.length, '同一批 UP 推荐不应重复');
    const upChips1 = await page.evaluate(() => [...document.querySelectorAll('#up-quick .pgc-quick-chip')].map(n => n.textContent.trim()));
    assert.ok(upChips1.length >= 2, 'UP 快捷词应随推荐动态生成');
    await page.locator('#up-discover-refresh').click();
    await page.waitForFunction(prev => {
      const now = [...document.querySelectorAll('#up-result-grid .up-name')].map(n => n.textContent.trim()).join('|');
      return now && now !== prev;
    }, upBatch1.join('|'), { timeout: 20000 });
    const upBatch2 = await upNames();
    assert.ok(upBatch2.filter(n => upBatch1.includes(n)).length <= 2, '换一批应换掉大部分 UP 主');

    await page.locator('#up-search-input').fill('影视飓风');
    await page.locator('#up-search-btn').click();
    await page.waitForFunction(() => document.querySelectorAll('#up-result-grid .up-result-card').length === 2, null, { timeout: 15000 });
    assert.match(await page.locator('#up-result-grid .up-result-card').first().innerText(), /影视飓风[\s\S]*UID 946974/, '昵称搜索应返回 UP 主与 UID');
    const showWindow = (height) => application.evaluate(({ BrowserWindow }, h) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win.isVisible()) win.show();
      if (h) win.setSize(1440, h);
    }, height);
    const captureWindow = async (name, height) => {
      await showWindow(height);
      await page.waitForTimeout(150);
      const shot = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
      fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
      fs.writeFileSync(path.join(root, 'artifacts', name), Buffer.from(shot, 'base64'));
    };
    await captureWindow('up-search.png');
    await page.locator('#up-result-grid .up-result-card').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#up-result-grid .pgc-result-card').length === 50, null, { timeout: 15000 });
    assert.equal(await page.locator('#up-results-title').innerText(), '投稿视频');
    assert.equal(await page.locator('#up-back').isVisible(), true, '投稿页应能返回 UP 主搜索结果');
    assert.match(await page.locator('#up-result-grid .pgc-result-card').nth(1).innerText(), /1:02:03/, '投稿时长应按 h:mm:ss 展示');
    assert.match(await page.locator('#up-results-count').innerText(), /共 120 个投稿/, '投稿总数应取自接口 page.count');
    assert.equal(await page.locator('#up-search-pager').isVisible(), true, '投稿超过一页时应显示分页器');
    assert.match(await page.locator('#up-page-info').innerText(), /第 1 \/ 3 页 · 每页 50/, '投稿应每页 50 条并显示页数');
    await page.locator('#up-page-next').click();
    await page.waitForFunction(() => document.querySelector('#up-page-info')?.textContent.includes('第 2 / 3 页'), null, { timeout: 15000 });
    assert.match(await page.locator('#up-result-grid .pgc-result-card').first().innerText(), /UP 投稿视频 51/, '第 2 页应展示第 51 条起的投稿');
    const upVideoReqs = upstreamUrls.filter(u => u.includes('/x/space/wbi/arc/search'));
    const lastUpVideoReq = new URL(upVideoReqs[upVideoReqs.length - 1]);
    assert.equal(lastUpVideoReq.searchParams.get('ps'), '50', '投稿接口应每页请求 50 条');
    assert.equal(lastUpVideoReq.searchParams.get('pn'), '2', '翻页应请求第 2 页');
    assert.equal(lastUpVideoReq.searchParams.get('dm_img_list'), '[]', '投稿请求应带 dm 风控参数');
    assert.ok(lastUpVideoReq.searchParams.get('w_rid'), '投稿请求应带 WBI 签名');
    await page.locator('#up-page-prev').click();
    await page.waitForFunction(() => document.querySelector('#up-page-info')?.textContent.includes('第 1 / 3 页'), null, { timeout: 15000 });
    await captureWindow('up-videos.png', 1160);
    // 窄窗口下左侧固定操作栏不能压住 UP 页内容
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 700));
    await page.waitForTimeout(250);
    const upNarrowBox = await page.locator('#up-search-page').boundingBox();
    const railBox = await page.locator('#theme-toggle-btn').boundingBox();
    assert.ok(upNarrowBox && railBox && upNarrowBox.x >= railBox.x + railBox.width + 4,
      '窄窗口下 UP 页应为左侧操作栏预留间距，实际页 x=' + (upNarrowBox && upNarrowBox.x));
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.locator('#up-back').click();
    await page.waitForFunction(() => document.querySelectorAll('#up-result-grid .up-result-card').length === 2, null, { timeout: 10000 });
    await page.locator('#up-result-grid .up-result-card').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#up-result-grid .pgc-result-card').length === 50, null, { timeout: 10000 });
    await page.locator('#up-result-grid .pgc-result-card').first().click();
    // 点击 UP 投稿同样进入独立播放页，返回键回到投稿列表，不切到「视频」频道
    await page.locator('#watch-page').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#watch-kind').innerText(), 'UP 主投稿', 'UP 投稿播放页应标明来源');
    assert.equal(await page.locator('#up-search-page').isHidden(), true, '打开播放页后 UP 列表应让位');
    assert.match(await page.locator('#hot-watch-title').textContent(), /UP 投稿视频 1/, '播放页应显示投稿标题');
    await page.locator('#watch-back').click();
    await page.locator('#up-search-page').waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForFunction(() => document.querySelectorAll('#up-result-grid .pgc-result-card').length === 50, null, { timeout: 10000 });
    assert.equal(await page.locator('#watch-page').isHidden(), true, '从 UP 播放页返回后应关闭播放页');
    assert.equal(await page.locator('.content-tab[data-content="up"]').getAttribute('aria-selected'), 'true', '返回后仍停留在 UP 主频道');

    await page.locator('.content-tab[data-content="up"]').click();
    await page.locator('#up-search-input').fill('946974');
    await page.locator('#up-search-btn').click();
    await page.waitForFunction(() => document.querySelectorAll('#up-result-grid .up-result-card').length === 1, null, { timeout: 15000 });
    assert.match(await page.locator('#up-result-grid .up-result-card').first().innerText(), /影视飓风[\s\S]*UID 946974/, 'UID 搜索应直接找到对应 UP 主');

    // 默认下载地址必须在设置页可直接输入并持久化，不能只能弹目录选择器
    await page.locator('#settings-btn').click();
    await page.locator('#settings-panel').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#download-dir-section').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await page.locator('#dl-dir-input').inputValue(), downloads, '设置页应回填当前下载目录');
    const customDir = path.join(temp, 'custom-downloads');
    const badDir = await page.evaluate(() => window.biliAPI.setDownloadDirPath('relative-downloads'));
    assert.equal(badDir.ok, false, '相对路径必须被拒绝，避免下载到应用目录');
    await page.locator('#dl-dir-input').fill(customDir);
    await page.locator('#dl-dir-save').click();
    await page.waitForFunction(dir => window.biliAPI.getDownloadDir().then(d => d === dir), customDir, { timeout: 5000 });
    assert.ok(fs.statSync(customDir).isDirectory(), '保存地址时应自动创建目录');
    assert.equal(fs.readFileSync(path.join(dataDir, 'download_dir.txt'), 'utf8').trim(), customDir, '下载地址必须写入配置文件');
    assert.match(await page.locator('#dl-dir-note').innerText(), /custom-downloads/, '设置页应显示当前保存目录');
    await page.evaluate(() => { const body = document.querySelector('#settings-panel .settings-body'); if (body) body.scrollTop = 0; });
    await page.waitForTimeout(3800);
    await captureWindow('download-dir.png');
    await page.locator('#dl-dir-reset').click();
    await page.waitForFunction(() => window.biliAPI.getDownloadDir().then(d => !/custom-downloads/.test(d)), null, { timeout: 5000 });
    await page.locator('#settings-close').click();

    // 增量更新：点「检查更新」只给补丁按钮（不重下整包），下载后转成「重启并安装」
    await page.locator('#settings-btn').click();
    await page.locator('#settings-panel').waitFor({ state: 'visible', timeout: 5000 });
    await application.evaluate(({ ipcMain, app }) => {
      const require = process.mainModule.require.bind(process.mainModule);
      const current = app.getVersion();
      const bump = current.split('.').map(Number);
      bump[2] = (bump[2] || 0) + 1;
      const latest = bump.join('.');
      globalThis.__upd = { check: 0, download: 0, apply: 0, payload: null, latest: latest,
        newerLatest: latest.split('.').map((n, i) => i === 2 ? Number(n) + 1 : Number(n)).join('.') };

      // 真跑一次下载：只把 https.get 换成本地数据，验证落盘用的是 app.bin 而不是 app.asar。
      // （以 .asar 结尾的路径在 Electron 里 existsSync 恒为 false、readFileSync 抛 Invalid package）
      const https = require('https');
      const { Readable } = require('stream');
      const payload = Buffer.from('fake-asar-payload-' + Date.now());
      globalThis.__upd.buf = payload;
      https.get = (opts, cb) => {
        const res = Readable.from([payload]);
        res.statusCode = 200;
        res.headers = { 'content-length': String(payload.length) };
        process.nextTick(() => cb(res));
        return { on() { return this; }, setTimeout() { return this; }, destroy() {} };
      };
      const sha256 = require('crypto').createHash('sha256').update(payload).digest('hex');

      ipcMain.removeHandler('bili:update-check');
      ipcMain.handle('bili:update-check', async () => {
        globalThis.__upd.check += 1;
        await new Promise(r => setTimeout(r, 300)); // 让两次点击落在同一个请求里
        return {
        ok: true,
        current: current,
        latest: latest,
        newer: true,
        assets: [
          { name: 'BiliDownloader-' + latest + '-x64-Setup.exe', size: 188000000, url: 'https://github.com/x/y/releases/download/v' + latest + '/setup.exe' },
          { name: 'BiliDownloader-' + latest + '-app.asar', size: payload.length, url: 'https://github.com/x/y/releases/download/v' + latest + '/app.asar' },
          { name: 'BiliDownloader-' + latest + '-patch.json', size: 400, url: 'https://github.com/x/y/releases/download/v' + latest + '/patch.json' }
        ],
        releaseUrl: 'https://github.com/x/y/releases/tag/v' + latest,
        patch: { version: latest, size: payload.length, sha256: sha256, url: 'https://github.com/x/y/releases/download/v' + latest + '/app.asar' }
        };
      });
      // 注意：不要 removeHandler('bili:update-download')——真实下载处理器要留着跑，
      // 只替换它依赖的 https 传输层
      ipcMain.removeHandler('bili:update-apply');
      ipcMain.handle('bili:update-apply', (event, payloadIn) => {
        globalThis.__upd.apply += 1;
        globalThis.__upd.payload = payloadIn;
        return { ok: true, elevated: false };
      });
    });
    await page.locator('#check-update-btn').click();
    await page.waitForTimeout(50);
    await page.locator('#check-update-btn').click(); // 连点两下也只应发一次请求
    await page.locator('#update-download').waitFor({ state: 'visible', timeout: 8000 });
    assert.equal(await application.evaluate(() => globalThis.__upd.check), 1, '并发检查应去重，只发一次请求');
    const patchText = await page.locator('#update-download').innerText();
    assert.match(patchText, /下载更新/, '有增量包时应给增量下载按钮');
    assert.match(patchText, /\d+\s*(B|KB|MB)/, '按钮上应标出补丁体积');
    assert.match(await page.locator('#update-info').innerText(), /完整安装包/, '仍应保留完整安装包作为兜底');
    await page.locator('#update-download').click();
    await page.waitForFunction(() => {
      const b = document.getElementById('update-download');
      return b && /重启并安装/.test(b.textContent);
    }, null, { timeout: 8000 });
    // 落盘文件必须是 app.bin：叫 app.asar 的话 Electron 的 fs 根本读不了（用户实测 Invalid package）
    const staged = await application.evaluate(() => {
      const buf = globalThis.__upd.buf;
      return { buf: buf.toString('utf8') };
    });
    assert.ok(staged.buf.startsWith('fake-asar-payload-'), '测试数据应为注入的补丁内容');
    assert.match(await page.locator('#update-progress').innerText(), /补丁已就绪/, '下载完成后应提示补丁就绪，等待重启');
    await captureWindow('update-incremental.png');
    // 已下好的补丁属于旧版本时，检查到再出新版必须丢掉旧暂存、回到「下载更新」。
    // 旧实现保留 ready 状态：按钮仍是「重启并安装」，点下去拿旧文件对新 sha256 必然校验失败，
    // 卡在「校验失败 ↔ 补丁已就绪」，连新版本都下不了，只能重启软件。
    await application.evaluate(() => {
      const require = process.mainModule.require.bind(process.mainModule);
      const { ipcMain } = require('electron');
      const info = globalThis.__upd;
      const origSha = require('crypto').createHash('sha256').update(info.buf).digest('hex');
      const cur = '1.0.0';
      const make = (ver, sha, size) => ({
        ok: true, current: cur, latest: ver, newer: true, assets: [],
        releaseUrl: 'https://github.com/x/y/releases/tag/v' + ver,
        patch: { version: ver, size: size, sha256: sha, url: 'https://github.com/x/y/releases/download/v' + ver + '/app.asar' }
      });
      globalThis.__updMacro = {
        orig: make(info.latest, origSha, info.buf.length),
        next: make(info.newerLatest, 'a'.repeat(64), 1234)
      };
      ipcMain.removeHandler('bili:update-check');
      ipcMain.handle('bili:update-check', async () => globalThis.__updMacro.next);
    });
    await page.locator('#check-update-btn').click();
    await page.waitForFunction(() => {
      const b = document.getElementById('update-download');
      return b && /下载更新/.test(b.textContent || '');
    }, null, { timeout: 8000 });
    assert.doesNotMatch(await page.locator('#update-download').innerText(), /重启并安装/,
      '新版本发布后不能还挂着旧补丁的「重启并安装」');
    await application.evaluate(() => {
      const require = process.mainModule.require.bind(process.mainModule);
      const { ipcMain } = require('electron');
      ipcMain.removeHandler('bili:update-check');
      ipcMain.handle('bili:update-check', async () => globalThis.__updMacro.orig);
    });
    await page.locator('#check-update-btn').click();
    await page.waitForTimeout(400);
    await page.locator('#update-download').click();
    await page.waitForFunction(() => {
      const b = document.getElementById('update-download');
      return b && /重启并安装/.test(b.textContent || '');
    }, null, { timeout: 8000 });
    // 旧实现里按钮同时挂着 addEventListener 和 onclick，点「重启并安装」会再触发一次下载；
    // 这里直接数 IPC 次数，钉住「一次下载、一次安装」
    await page.locator('#update-download').click();
    await page.waitForTimeout(400);
    await page.locator('#update-download').click({ force: true }).catch(() => {});
    await page.waitForTimeout(200);
    const updCalls = await application.evaluate(() => {
      const require = process.mainModule.require.bind(process.mainModule);
      const fs = require('fs');
      const info = globalThis.__upd;
      const exists = !!(info.payload && info.payload.path && fs.existsSync(info.payload.path));
      let same = false;
      let base = '';
      if (exists) {
        base = require('path').basename(info.payload.path);
        same = Buffer.compare(fs.readFileSync(info.payload.path), info.buf) === 0;
      }
      return { apply: info.apply, path: info.payload && info.payload.path, exists: exists, same: same, base: base };
    });
    assert.equal(updCalls.apply, 1, `安装只应调用一次，实际 ${updCalls.apply} 次`);
    assert.ok(updCalls.path, '下载完成后应把暂存文件路径交给安装');
    assert.match(String(updCalls.base), /^app\.bin$/, '暂存文件必须是 app.bin（app.asar 会被 Electron 当成归档，读不到）');
    assert.equal(updCalls.exists, true, '暂存文件必须真的落在磁盘上（旧实现只写了 .part）');
    assert.equal(updCalls.same, true, '暂存文件内容应与下载到的一致');
    assert.match(await page.locator('#update-download').innerText(), /正在安装/, '安装中按钮应锁住');

    // v1.10.9：检查更新失败不能记「今天已查过」。
    // 旧实现把写时间戳放在链尾的 .then 里，成功失败都会执行，于是一次网络抖动就能把
    // 启动自动检查压到 24 小时之后——国内连 GitHub 抖一下很常见，用户完全无感。
    await page.evaluate(() => { try { localStorage.removeItem('bili_update_ts'); } catch (e) { } });
    await application.evaluate(() => {
      const req = process.mainModule.require.bind(process.mainModule);
      const { ipcMain } = req('electron');
      ipcMain.removeHandler('bili:update-check');
      ipcMain.handle('bili:update-check', async () => ({ ok: false, error: '模拟 ECONNRESET' }));
    });
    await page.locator('#check-update-btn').click();
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => localStorage.getItem('bili_update_ts')), null,
      '检查失败不应写入检查时间戳，否则自动检查会被推迟 24 小时');
    assert.match(await page.locator('#update-info').innerText(), /模拟 ECONNRESET/, '失败应把原因显示出来');
    await application.evaluate(() => {
      const req = process.mainModule.require.bind(process.mainModule);
      const { ipcMain } = req('electron');
      ipcMain.removeHandler('bili:update-check');
      ipcMain.handle('bili:update-check', async () => ({
        ok: true, current: '1.0.0', latest: '1.0.0', newer: false,
        assets: [], releaseUrl: '', patch: null, patchError: ''
      }));
    });
    await page.locator('#check-update-btn').click();
    await page.waitForTimeout(700);
    const tsAfterOk = await page.evaluate(() => Number(localStorage.getItem('bili_update_ts') || 0));
    assert.ok(tsAfterOk > 0, '检查成功应记录时间戳，用来做「每天一次」的自动检查');
    await page.locator('#settings-close').click();

    // 番剧频道：进来就有推荐，不用先搜索；标题「为你推荐」，可「换一批」，两批不重复
    await page.locator('.content-tab[data-content="bangumi"]').click();
    await page.locator('#pgc-result-grid .pgc-result-card').first().waitFor({ state: 'visible', timeout: 15000 });
    assert.equal((await page.locator('#pgc-results-title').innerText()).trim(), '为你推荐', '番剧频道进入即推荐，标题应是「为你推荐」而不是「搜索结果」');
    assert.equal(await page.locator('#pgc-discover-refresh').isVisible(), true, '推荐态应提供「换一批」');
    const pgcTitles = () => page.evaluate(() => [...document.querySelectorAll('#pgc-result-grid .pgc-result-card .pgc-result-name')].map(n => n.textContent.trim()));
    const bangumiBatch1 = await pgcTitles();
    assert.ok(bangumiBatch1.length >= 8, `番剧推荐应给一批卡片，实际 ${bangumiBatch1.length}`);
    assert.equal(new Set(bangumiBatch1).size, bangumiBatch1.length, '同一批推荐不应重复');
    await page.locator('#pgc-discover-refresh').click();
    await page.waitForFunction(prev => {
      const now = [...document.querySelectorAll('#pgc-result-grid .pgc-result-card .pgc-result-name')].map(n => n.textContent.trim()).join('|');
      return now && now !== prev;
    }, bangumiBatch1.join('|'), { timeout: 15000 });
    const bangumiBatch2 = await pgcTitles();
    assert.equal(new Set(bangumiBatch2).size, bangumiBatch2.length, '换一批后不应有重复');
    assert.ok(bangumiBatch2.filter(t => bangumiBatch1.includes(t)).length <= 3, '候选池 60 部时，换一批最多只该重复 3 部');
    // 搜索时应隐藏「换一批」并回到「搜索结果」，清空后恢复推荐
    await page.locator('#pgc-search-input').fill('测试番剧 3');
    await page.locator('#pgc-search-btn').click();
    await page.waitForTimeout(600);
    assert.equal(await page.locator('#pgc-discover-refresh').isVisible(), false, '搜索态应隐藏「换一批」');
    assert.equal((await page.locator('#pgc-results-title').innerText()).trim(), '搜索结果', '搜索态标题应为「搜索结果」');
    await page.locator('#pgc-search-clear').click();
    await page.waitForFunction(() => {
      const t = document.querySelector('#pgc-results-title');
      return t && t.textContent.trim() === '为你推荐';
    }, null, { timeout: 15000 });
    assert.ok((await pgcTitles()).length >= 8, '清空搜索后应恢复推荐');
    await page.locator('.content-tab[data-content="hot"]').click();
    await page.locator('#hot-page').waitFor({ state: 'visible', timeout: 10000 });

    // 等顶部刷新提示自动消失，截图只保留页面本身
    await page.waitForTimeout(1600);
    assert.deepEqual(errors, []);
    fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
    await page.screenshot({ path: path.join(root, 'artifacts/smoke-desktop.png'), fullPage: true });

    // v1.10.4：下载偏好（清晰度以外四项）必须跨重启保留，否则用户设好的编码 / 线程每次都被重置
    // 此时停在热门频道，选项区不可见；偏好持久化验证的是「改值 → 重启 → 还在」，
    // 直接改 DOM 并派发 change 即可（与用户点选走的是同一套监听器）。
    await page.evaluate(() => {
      const set = (id, value) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.value = value;
        el.dispatchEvent(new Event('change'));
      };
      set('enc-select', 'h265');
      set('thread-select', '16');
      set('af-select', 'mp3');
      set('aq-select', '320');
    });
    await page.reload();
    await page.waitForSelector('#enc-select', { state: 'attached', timeout: 15000 });
    assert.equal(await page.inputValue('#enc-select'), 'h265', '编码应跨重启保留');
    assert.equal(await page.inputValue('#thread-select'), '16', '线程数应跨重启保留');
    assert.equal(await page.inputValue('#af-select'), 'mp3', '音频格式应跨重启保留');
    assert.equal(await page.inputValue('#aq-select'), '320', '音频码率应跨重启保留');
    // 切成音频类型时，MP3 音质行必须跟着保存的格式显示，否则用户看不到自己存的码率
    await page.evaluate(() => document.querySelector('#type-seg [data-type="audio"]').click());
    assert.equal(await page.evaluate(() => document.getElementById('opt-aq').hidden), false, '音频格式为 mp3 时音质行应显示');
    // v1.10.8：跨重启续传必须先刷新直链。
    // 旧版直接把 localStorage 里存的 URL 拿去续传，隔天点「继续下载」必然 403，
    // 用户只能取消重下、白丢已有分片。这里塞一条指向过期地址的续传记录：
    // 只有「续传前重新取流」跑通，文件才下得下来。
    await page.evaluate(() => {
      const meta = {
        key: 'resume-check.m4a', kind: 'stream', type: 'audio',
        urls: ['https://test.bilivideo.com/expired-audio'],
        filename: 'resume-check.m4a', threads: 4,
        name: '续传直链刷新测试', badge: '续传',
        settings: { qn: 80, enc: 'auto', af: 'm4a', aq: 192, threads: 4, format: 'mp4' },
        resumeDir: null,
        source: { kind: 'video', bvid: 'BV1xx411c7mD', aid: 1, cid: 10, pageIndex: 0, title: '下载体验测试' },
        time: Date.now()
      };
      localStorage.setItem('bili_resume', JSON.stringify({ [meta.key]: meta }));
    });
    await page.reload();
    await page.waitForSelector('#queue-orb', { timeout: 15000 });
    await openQueue();
    const resumeCard = page.locator('#queue-list .task-card', { hasText: '续传直链刷新测试' });
    await resumeCard.waitFor({ state: 'visible', timeout: 15000 });
    await resumeCard.locator('.task-resume').click({ force: true });
    await page.waitForFunction(() => {
      const card = [...document.querySelectorAll('#queue-list .task-card')].find(c => /续传直链刷新测试/.test(c.textContent));
      return !!(card && card.querySelector('.task-status.done'));
    }, null, { timeout: 25000 });
    // 落盘位置受前面「自定义下载目录」用例影响，这里只断言主进程回报的保存结果：
    // 没有刷新直链时这一步会是「下载失败 HTTP 403」，卡片停在 error。
    const savedNote = await resumeCard.locator('.task-note').innerText().catch(() => '');
    const dlDirNow = await page.evaluate(() => window.biliAPI.getDownloadDir().catch(() => ''));
    assert.match(savedNote, /已保存：resume-check/, '续传应使用刷新后的直链并保存成功，实际备注：' + savedNote + '（下载目录 ' + dlDirNow + '）');
    await closeQueue();

    console.log('PASS: Electron launch, safe title rendering, multi-part link routing, pause/resume, task preservation, collision protection, resume URL refresh, retry, IPC file protection, live language switch, real FFmpeg audio/video mux, PGC bangumi download, standalone UP channel, custom download directory, recommendation rotation, update-check timestamp gate and upower-exclusive handling.');
  } catch (error) {
    if (page) { console.error('Page errors:', errors); console.error(await page.locator('body').innerText().catch(() => '')); }
    throw error;
  } finally {
    await application.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
