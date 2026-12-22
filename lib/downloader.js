'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { once } = require('node:events');
const { validateUrl, cookieHeaders } = require('./security');

// 落盘策略（v1.9）：
// 以前每个分片先写成独立文件 0..n，全部下完再顺序读一遍、写一遍拼成 complete 再改名，
// 等于同一份数据在磁盘上过两遍（1 GB 多花约 1.6 s，机械盘 7–10 s）。
// 现在所有 worker 直接按偏移写同一个工作文件（pwrite），下完直接改名，没有拼装阶段；
// 续传不再依赖「分片文件大小」，改为 ranges.json 记录「哪些分片完成 + 每个分片内已落盘多少字节」，
// 暂停 / 崩溃后从文件里已经写到的那个偏移继续，不用把整段重下。
const META_NAME = 'ranges.json';
const META_VERSION = 3;
const META_INTERVAL = 2000;        // 下载途中每 2 秒把「已落盘到哪」写进元数据，暂停/崩溃都不白下
const WRITE_BUFFER = 1024 * 1024;   // 合并 socket 小块，减少 pwrite 次数

function stopped(code = 'CANCELLED') {
  return Object.assign(new Error(code === 'PAUSED' ? '已暂停' : '已取消'), { code });
}
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(signal.reason);
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { if (signal) signal.removeEventListener('abort', abort); resolve(); }, ms);
    if (signal) signal.addEventListener('abort', abort, { once: true });
  });
}
// 定位写：Node 的 fs.write 带 position 走 pwrite，多 worker 共用一个 fd 也互不覆盖
function writeAllAt(fd, buffer, position) {
  return new Promise((resolve, reject) => {
    let offset = 0;
    const step = () => {
      fs.write(fd, buffer, offset, buffer.length - offset, position + offset, (error, written) => {
        if (error) return reject(error);
        if (!written) return reject(new Error('写入磁盘失败'));
        offset += written;
        if (offset >= buffer.length) return resolve();
        step();
      });
    };
    step();
  });
}

class DownloadControl {
  constructor() { this.paused = false; this.cancelled = false; this.phase = 'download'; this.controllers = new Set(); this.waiters = []; }
  pause() {
    if (this.cancelled || this.phase !== 'download') return false;
    this.paused = true;
    this.controllers.forEach(controller => controller.abort(stopped('PAUSED')));
    return true;
  }
  resume() { this.paused = false; this.waiters.splice(0).forEach(resolve => resolve()); }
  cancel() { this.cancelled = true; this.controllers.forEach(controller => controller.abort(stopped())); this.resume(); }
  async ready() {
    if (this.cancelled) throw stopped();
    while (this.paused) await new Promise(resolve => this.waiters.push(resolve));
    if (this.cancelled) throw stopped();
  }
  async run(fn) {
    for (;;) {
      await this.ready();
      const controller = new AbortController();
      this.controllers.add(controller);
      try { return await fn(controller.signal); }
      catch (error) {
        if (this.cancelled) throw stopped();
        if (!controller.signal.aborted || controller.signal.reason.code !== 'PAUSED') throw error;
      } finally { this.controllers.delete(controller); }
    }
  }
}

/** 暂停请求的真实结果：合并阶段 / 已取消 / 无控制通道时都要说明原因，
 *  以前统一回 ok:false，渲染进程只能沉默，用户点了没反应也不知道为什么。 */
function pauseOutcome(control) {
  if (!control) return { ok: false, reason: 'missing' };
  if (control.cancelled) return { ok: false, reason: 'cancelled' };
  if (control.phase !== 'download') return { ok: false, reason: control.phase || 'busy' };
  return control.pause() ? { ok: true, reason: 'paused' } : { ok: false, reason: 'not-paused' };
}

class Semaphore {
  constructor(limit) { this.limit = limit; this.active = 0; this.queue = []; }
  async use(fn, signal) {
    await new Promise((resolve, reject) => {
      const enter = () => {
        signal.removeEventListener('abort', abort);
        if (signal.aborted) { reject(signal.reason); this.drain(); return; }
        this.active++; resolve();
      };
      const abort = () => { this.queue = this.queue.filter(item => item !== enter); reject(signal.reason); };
      if (signal.aborted) return reject(signal.reason);
      if (this.active < this.limit) enter();
      else { this.queue.push(enter); signal.addEventListener('abort', abort, { once: true }); }
    });
    try { return await fn(); } finally { this.active--; this.drain(); }
  }
  drain() { while (this.active < this.limit && this.queue.length) this.queue.shift()(); }
}

class Downloader {
  constructor(options = {}) {
    this.request = options.request || https.request;
    this.validate = options.validate || (value => validateUrl(value, 'media'));
    this.cookie = options.cookie || (() => '');
    this.timeout = options.timeout || 30000;
    this.idleTimeout = options.idleTimeout || 20000;   // 传输中途无数据超过该时长视为停滞，中止并重试
    this.chunkSize = options.chunkSize || 8 * 1024 * 1024;   // 8MB 分片：减少分片数与信号量切换开销，大文件下载更稳更快
    this.retryDelay = options.retryDelay === undefined ? 500 : options.retryDelay;
    this.pool = new Semaphore(options.connections || 32);
    this.bytes = 0;
    this.rate = 0;
    this.nextByteTime = 0;
  }
  setRate(kbps) { this.rate = Math.max(0, Number(kbps) || 0) * 1024; this.nextByteTime = Date.now(); }
  async throttle(bytes, signal) {
    this.bytes += bytes;
    if (!this.rate) return;
    const now = Date.now();
    this.nextByteTime = Math.max(now, this.nextByteTime) + bytes / this.rate * 1000;
    await sleep(Math.max(0, this.nextByteTime - now), signal);
  }
  async response(value, headers, signal, depth = 0) {
    if (depth > 5) throw new Error('重定向次数过多');
    const url = this.validate(value);
    const res = await new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const req = this.request(url, { headers: {
        'User-Agent': 'Mozilla/5.0', Referer: 'https://www.bilibili.com/',
        'Accept-Encoding': 'identity', ...cookieHeaders(url, this.cookie()), ...headers
      } }, response => { response.on('error', () => {}); resolve(response); });
      // Reject explicitly; passing an error to a just-completed keep-alive socket
      // can emit an unhandled socket error after Node has detached its listeners.
      const abort = () => { reject(signal.reason); req.destroy(); };
      req.on('error', reject);
      req.on('close', () => signal.removeEventListener('abort', abort));
      req.setTimeout(this.timeout, () => req.destroy(new Error('下载连接超时')));
      signal.addEventListener('abort', abort, { once: true });
      req.end();
    });
    if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
      const location = res.headers.location;
      res.destroy();
      if (!location) throw new Error('重定向缺少目标地址');
      return this.response(new URL(location, url).href, headers, signal, depth + 1);
    }
    return res;
  }
  async probe(url, signal) {
    const res = await this.response(url, { Range: 'bytes=0-0' }, signal);
    try {
      if (res.statusCode === 200) {
        const size = Number(res.headers['content-length']);
        return { ranges: false, total: Number.isSafeInteger(size) && size > 0 ? size : 0 };
      }
      const range = /^bytes 0-0\/(\d+)$/.exec(res.headers['content-range'] || '');
      if (res.statusCode !== 206 || !range || !Number.isSafeInteger(Number(range[1])) || Number(range[1]) < 1) {
        throw new Error('媒体流探测失败（HTTP ' + res.statusCode + '）');
      }
      return { ranges: true, total: Number(range[1]) };
    } finally { res.destroy(); }
  }
  // 服务端不支持 Range 时的整段下载（顺序写，没有分片语义）
  async transfer(url, dest, range, total, signal, progress) {
    const res = await this.response(url, range ? { Range: 'bytes=' + range.start + '-' + range.end } : {}, signal);
    let out;
    try {
      if (range) {
        const expected = 'bytes ' + range.start + '-' + range.end + '/' + total;
        if (res.statusCode !== 206 || res.headers['content-range'] !== expected) throw new Error('服务器返回的分片范围不匹配');
      } else if (res.statusCode !== 200) throw new Error('下载失败（HTTP ' + res.statusCode + '）');
      if (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity') throw new Error('不支持压缩后的媒体流');
      const expected = range ? range.end - range.start + 1 : total;
      const declared = res.headers['content-length'];
      if (expected && declared !== undefined && Number(declared) !== expected) throw new Error('分片长度不匹配');
      out = fs.createWriteStream(dest);
      // Keep errors handled even while awaiting network reads; finished is awaited below.
      let writeError;
      out.on('error', error => { writeError = error; res.destroy(error); });
      let received = 0;
      // idle 停滞检测：CDN 传输中途若长时间无数据（TCP 心跳会让 socket 超时失效），
      // 主动中止该分片并触发外层重试，避免任务卡死在某一进度。
      const iterator = res[Symbol.asyncIterator]();
      let lastData = Date.now();
      const idleTimer = setInterval(() => {
        if (Date.now() - lastData > this.idleTimeout) res.destroy(new Error('下载停滞（' + Math.round(this.idleTimeout / 1000) + 's 无数据），已自动重试'));
      }, 5000);
      try {
        for (;;) {
          const { value: chunk, done } = await iterator.next();
          if (done) break;
          lastData = Date.now();
          if (signal.aborted) throw signal.reason;
          received += chunk.length;
          if (expected && received > expected) throw new Error('分片数据超过预期长度');
          if (!out.write(chunk)) await once(out, 'drain');
          await this.throttle(chunk.length, signal);
          if (writeError) throw writeError;
          progress(received);
        }
      } finally {
        clearInterval(idleTimer);
      }
      if (signal.aborted) throw signal.reason;
      if (expected && received !== expected) throw new Error('分片数据不完整');
      const finished = once(out, 'close');
      out.end();
      await finished;
      if (writeError) throw writeError;
      return received;
    } finally {
      res.destroy();
      if (out && !out.closed) { const closed = once(out, 'close').catch(() => {}); out.destroy(); await closed; }
    }
  }
  // 断点续传用：分片直接写到工作文件的对应偏移，不产生额外副本。
  // offset：该分片已经落盘的字节数（续传时从中间接上，不重下已写好的部分）；
  // onFlush(partBytes)：每次真正写盘后回调「本分片已落盘总量」，元数据只认这个值（不含还在缓冲里的数据）。
  async transferAt(url, fd, part, total, signal, progress, offset, onFlush) {
    const start = part.start + (offset || 0);
    const range = { start, end: part.end };
    const res = await this.response(url, { Range: 'bytes=' + range.start + '-' + range.end }, signal);
    try {
      const expectedHeader = 'bytes ' + range.start + '-' + range.end + '/' + total;
      if (res.statusCode !== 206 || res.headers['content-range'] !== expectedHeader) throw new Error('服务器返回的分片范围不匹配');
      if (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity') throw new Error('不支持压缩后的媒体流');
      const expected = range.end - range.start + 1;
      const declared = res.headers['content-length'];
      if (declared !== undefined && Number(declared) !== expected) throw new Error('分片长度不匹配');
      let position = range.start;
      let received = 0;
      let pending = [];
      let pendingBytes = 0;
      const flush = async () => {
        if (!pendingBytes) return;
        const buffer = pending.length === 1 ? pending[0] : Buffer.concat(pending, pendingBytes);
        pending = []; pendingBytes = 0;
        await writeAllAt(fd, buffer, position);
        position += buffer.length;
        if (onFlush) onFlush(position - part.start);
      };
      const iterator = res[Symbol.asyncIterator]();
      let lastData = Date.now();
      const idleTimer = setInterval(() => {
        if (Date.now() - lastData > this.idleTimeout) res.destroy(new Error('下载停滞（' + Math.round(this.idleTimeout / 1000) + 's 无数据），已自动重试'));
      }, 5000);
      let loopError = null;
      try {
        for (;;) {
          const { value: chunk, done } = await iterator.next();
          if (done) break;
          lastData = Date.now();
          if (signal.aborted) throw signal.reason;
          received += chunk.length;
          if (received > expected) throw new Error('分片数据超过预期长度');
          pending.push(chunk); pendingBytes += chunk.length;
          if (pendingBytes >= WRITE_BUFFER) await flush();
          await this.throttle(chunk.length, signal);
          progress(received);
        }
      } catch (error) {
        loopError = error;
      } finally {
        clearInterval(idleTimer);
      }
      // 暂停 / 断流 / 取消时，缓冲区里已经收到但还没写盘的数据先落盘再抛：
      // 8MB 分片配 16 线程时，每块缓冲区最多 1MB，丢一次就是白下的 16MB，
      // 而且片内进度（partial）会一直停在 0，续传只能从分片开头重来。
      // 中止有两条路：iterator 直接抛错，或被 destroy 后「干净地结束」但长度不够。
      // 两条路都要先把缓冲区落盘，否则这两种情况下 partial 永远是 0。
      if ((loopError || signal.aborted || received !== expected) && pendingBytes) {
        try { await flush(); } catch (error) { /* 写盘也失败时以原始错误为准 */ }
      }
      if (loopError) throw loopError;
      if (signal.aborted) throw signal.reason;
      if (received !== expected) throw new Error('分片数据不完整');
      await flush();
      return received;
    } finally { res.destroy(); }
  }
  async download(urls, dest, options = {}) {
    const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean).map(url => this.validate(url).href);
    if (!list.length) throw new Error('下载地址为空');
    const control = options.control || new DownloadControl();
    const threads = Math.max(1, Math.min(Number(options.threads) || 8, 16));
    let info;
    let chosen = 0;
    let lastError;
    for (let i = 0; i < list.length; i++) {
      try { info = await control.run(signal => this.pool.use(() => this.probe(list[i], signal), signal)); chosen = i; break; }
      catch (error) { lastError = error; if (control.cancelled) throw error; }
    }
    if (!info) throw lastError;
    // 把探测到的总长度上报给调用方：合流任务要按「字节占比」而不是「两路各占一半」算总进度
    if (typeof options.onTotal === 'function') { try { options.onTotal(info.total, info.ranges); } catch (e) { } }

    const safeBase = String(path.basename(dest) || 'dl').replace(/[^\w.-]/g, '_').slice(0, 60);
    const makeTemp = () => fs.mkdtempSync(path.join(path.dirname(dest), '.bili-parts-' + safeBase + '-'));

    // 分片清单
    const parts = [];
    if (info.ranges) {
      for (let start = 0; start < info.total; start += this.chunkSize) parts.push({ start, end: Math.min(info.total - 1, start + this.chunkSize - 1) });
    } else parts.push(null);
    const partSize = index => parts[index] ? parts[index].end - parts[index].start + 1 : info.total;

    let temp;
    let meta = null;
    if (options.resumeDir && fs.existsSync(options.resumeDir)) {
      temp = options.resumeDir;
      try { meta = JSON.parse(fs.readFileSync(path.join(temp, META_NAME), 'utf8')); } catch (e) { meta = null; }
    } else {
      temp = makeTemp();
    }
    // 续传元数据必须与本次分片方式完全一致；旧版本（逐分片文件）目录无法复用，直接重来。
    // v2 只有 done（整片），v3 额外带 partial（片内已落盘字节），两者都能安全复用。
    const reusable = !!(meta && (meta.version === 2 || meta.version === META_VERSION) && meta.total === info.total
      && meta.chunkSize === this.chunkSize && Array.isArray(meta.done));
    if (!reusable && options.resumeDir && temp === options.resumeDir) {
      // resumeDir 里是旧版分片文件（或元数据与本次不一致）：无法安全映射到偏移，清掉重下
      fs.rmSync(temp, { recursive: true, force: true });
      temp = makeTemp();
    }
    const workPath = path.join(temp, 'complete');
    if (typeof options.onTemp === 'function') { try { options.onTemp(temp); } catch (e) { } }

    const done = new Set();
    if (reusable) {
      meta.done.forEach(index => { if (Number.isInteger(index) && index >= 0 && index < parts.length) done.add(index); });
      if (done.size && !fs.existsSync(workPath)) done.clear();   // 元数据在但工作文件没了，重下
    }
    // 片内进度：每个分片已经真正写进文件的字节数（不含还在缓冲区里的数据）
    const partial = new Map();
    if (reusable && meta.partial && typeof meta.partial === 'object') {
      Object.keys(meta.partial).forEach(key => {
        const index = Number(key), bytes = Number(meta.partial[key]);
        if (!Number.isInteger(index) || index < 0 || index >= parts.length || done.has(index)) return;
        if (!Number.isFinite(bytes) || bytes <= 0) return;
        partial.set(index, Math.min(bytes, partSize(index)));
      });
    }

    const progress = new Map();
    done.forEach(index => progress.set(index, partSize(index)));
    partial.forEach((bytes, index) => progress.set(index, bytes));
    let keptTemp = null;
    let fd = null;
    const started = Date.now();
    let lastNotify = 0;
    const notify = force => {
      if (!options.onProgress || control.paused || control.cancelled) return;
      const now = Date.now();
      if (!force && now - lastNotify < 100) return;
      lastNotify = now;
      const bytes = [...progress.values()].reduce((sum, n) => sum + n, 0);
      options.onProgress(info.total ? Math.min(bytes / info.total, 1) : 0, bytes, bytes / Math.max(1, (now - started) / 1000));
    };
    // 把「整片完成」和「片内已落盘」一起落盘，供暂停 / 退出 / 崩溃后续传
    const saveMeta = () => {
      if (!info.ranges) return;
      try {
        const body = JSON.stringify({
          version: META_VERSION, total: info.total, chunkSize: this.chunkSize,
          done: [...done].sort((a, b) => a - b),
          partial: [...partial.entries()].filter(([index, bytes]) => !done.has(index) && bytes > 0 && bytes < partSize(index))
            .reduce((out, [index, bytes]) => { out[index] = bytes; return out; }, {})
        });
        const tmpMeta = path.join(temp, META_NAME + '.tmp');
        fs.writeFileSync(tmpMeta, body);
        fs.renameSync(tmpMeta, path.join(temp, META_NAME));
      } catch (e) { }
    };

    let next = 0;
    let failed;
    const worker = async () => {
      while (!failed && next < parts.length) {
        const index = next++;
        if (done.has(index)) { notify(false); continue; }
        // 该分片（可能上次已下了一部分）的落盘进度，重试 / 续传都从这里接着写
        let have = partial.get(index) || 0;
        let completed = false;
        for (let attempt = 0; attempt < Math.max(3, list.length) && !completed && !failed; attempt++) {
          try {
            await control.run(signal => this.pool.use(async () => {
              // base 是「本次请求的起点」。不能用 have 直接相加：have 会被 onFlush 实时推进，
              // 那样进度值 = 已落盘 + 本次接收，重复计数，界面上会虚高接近一倍。
              const base = have;
              progress.set(index, base);
              if (attempt) await sleep(this.retryDelay * attempt, signal);
              await this.transferAt(list[(chosen + attempt) % list.length], fd, parts[index], info.total, signal,
                bytes => { progress.set(index, base + bytes); notify(false); },
                base,
                partBytes => { have = partBytes; partial.set(index, partBytes); });
            }, signal));
            completed = true;
          } catch (error) {
            lastError = error;
            if (control.cancelled) throw error;
          }
        }
        if (!completed && !failed) throw lastError;
        if (!failed) {
          done.add(index);
          partial.delete(index);
          saveMeta();
          progress.set(index, partSize(index));
          notify(true);
        }
      }
    };

    let metaTimer = null;
    try {
      if (info.ranges) {
        if (!fs.existsSync(workPath)) fs.writeFileSync(workPath, '');
        fd = fs.openSync(workPath, 'r+');
        // 下载途中定期落盘进度：暂停、崩溃、强退都能从「已经写进文件的位置」接上
        metaTimer = setInterval(saveMeta, META_INTERVAL);
        notify(true);   // 续传时先报一次真实起点，界面上不会先掉到 0% 再涨回来
        // 预占最终大小：既是稀疏文件的长度声明，也能让磁盘不足更早暴露
        try { fs.ftruncateSync(fd, info.total); } catch (e) { }
        const workers = Array.from({ length: Math.min(threads, parts.length || 1) }, () => worker().catch(error => { failed = failed || error; }));
        await Promise.all(workers);
        if (failed) throw failed;
        await control.ready();
        if (done.size !== parts.length) throw new Error('分片未全部完成');
        fs.closeSync(fd); fd = null;
        if (info.total && fs.statSync(workPath).size !== info.total) throw new Error('文件总长度校验失败');
        saveMeta();
        fs.renameSync(workPath, dest);
      } else {
        // 服务端不支持 Range：整段顺序写入工作文件，同样只落一次盘
        if (!fs.existsSync(workPath)) fs.writeFileSync(workPath, '');
        await control.run(signal => this.pool.use(async () => {
          progress.set(0, 0);
          await this.transfer(list[chosen], workPath, null, info.total, signal, bytes => { progress.set(0, bytes); notify(false); });
        }, signal));
        await control.ready();
        if (info.total && fs.statSync(workPath).size !== info.total) throw new Error('文件总长度校验失败');
        fs.renameSync(workPath, dest);
      }
      notify(true);
      return { size: fs.statSync(dest).size, tempDir: null };
    } catch (error) {
      // 取消 / 暂停且要求保留分片时，不删除工作文件与区间元数据（供跨重启续传）；成功路径始终清理。
      // 注意：不能以 dest 是否存在作为条件 —— 调用方（main.js）会先用 reserveOutput
      // 独占创建空的目标文件，若判断 dest 存在则永远不保留分片，跨重启续传会直接失效。
      if (options.keepPartsOnAbort && (control.paused || control.cancelled)) {
        keptTemp = temp;
        saveMeta();   // 收尾再写一次，别丢最后一段已落盘的数据
        if (typeof options.onTemp === 'function') { try { options.onTemp(temp); } catch (e) { } }
      }
      throw error;
    } finally {
      // 注意：不得在此 return，否则会吞掉上面的异常
      if (metaTimer) clearInterval(metaTimer);
      if (fd !== null) { try { fs.closeSync(fd); } catch (e) { } }
      if (!keptTemp) fs.rmSync(temp, { recursive: true, force: true });
    }
  }
}

module.exports = { Downloader, DownloadControl, pauseOutcome };