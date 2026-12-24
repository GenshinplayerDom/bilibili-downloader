/* 弹幕 XML 落盘前的校验与解压。
   背景：bili:fetch-danmaku 把接口响应直接写成 .xml。接口被风控时返回的是 HTML/JSON、
   返回压缩体时是二进制，旧代码一律照写，用户拿到一个打不开的 .xml，界面还显示「已附带下载：弹幕」。 */
'use strict';

const zlib = require('zlib');

const GZIP_MAGIC = 0x1f8b;
const MIN_XML_BYTES = 100;          // 正常弹幕 XML 至少几百字节（空弹幕也有 <i> 包裹）

function looksLikeGzip(buf) {
  return buf.length > 1 && buf.readUInt16BE(0) === GZIP_MAGIC;
}

function tryInflate(buf) {
  const attempts = [zlib.gunzipSync, zlib.inflateSync, zlib.brotliDecompressSync];
  for (const fn of attempts) {
    try {
      const out = fn(buf);
      if (out && out.length) return out;
    } catch (e) { /* 换下一种 */ }
  }
  return null;
}

/** 只认「含 <i> 或 <?xml 的文本」，其余一律当失败 */
function looksLikeDanmakuXml(text) {
  const head = String(text || '').trim();
  if (!head) return false;
  return /<i>|<\/i>|<\?xml/i.test(head);
}

/** 返回 { ok: true, xml } 或 { ok: false, reason } */
function normalizeDanmaku(buffer) {
  let buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (!buf.length) return { ok: false, reason: '弹幕接口返回了空内容' };
  if (looksLikeGzip(buf)) {
    const out = tryInflate(buf);
    if (!out) return { ok: false, reason: '弹幕压缩流无法解压' };
    buf = out;
  } else if (!/^\s*</.test(buf.toString('utf8').slice(0, 64))) {
    // 不是以 < 开头：可能是 deflate/brotli 或 JSON/HTML 错误页，都先尝试解压
    const out = tryInflate(buf);
    if (out) buf = out;
  }
  const text = buf.toString('utf8');
  if (!looksLikeDanmakuXml(text)) {
    const brief = text.replace(/\s+/g, ' ').slice(0, 60);
    return { ok: false, reason: '弹幕接口返回了非弹幕内容（' + (brief || '空') + '）' };
  }
  if (buf.length < MIN_XML_BYTES) {
    return { ok: false, reason: '弹幕内容不完整（仅 ' + buf.length + ' 字节）' };
  }
  return { ok: true, xml: text };
}

module.exports = { normalizeDanmaku, looksLikeDanmakuXml, MIN_XML_BYTES };

/* ---- 字幕（x/player/v2 返回的 JSON 字幕，转 SRT） ----
 * 旧实现把响应直接当 SRT 读：接口被风控返回 HTML / JSON 错误体时，
 * 原样写进 .srt 还报「已附带下载：字幕」。这里做与弹幕同级的校验。 */
function srtTime(sec) {
  const ms = Math.max(0, Math.round((Number(sec) || 0) * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000), s = Math.floor(ms % 60000 / 1000), r = ms % 1000;
  const p = (n, w) => String(n).padStart(w, '0');
  return p(h, 2) + ':' + p(m, 2) + ':' + p(s, 2) + ',' + p(r, 3);
}

/** 返回 { ok:true, srt } | { ok:true, skip:'danmaku-id' } | { ok:false, reason } */
function normalizeSubtitle(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return { ok: false, reason: '字幕内容为空' };
  if (/^\d+$/.test(raw)) return { ok: true, skip: 'danmaku-id' };   // 接口按字幕 URL 返回的其实是弹幕 ID
  let j = null;
  try { j = JSON.parse(raw); } catch (e) { j = null; }
  if (!j || typeof j !== 'object' || !Array.isArray(j.body)) {
    const brief = raw.replace(/\s+/g, ' ').slice(0, 60);
    return { ok: false, reason: '字幕接口返回了非字幕内容（' + brief + '）' };
  }
  const body = j.body.filter(b => b && typeof b === 'object');
  if (!body.length) return { ok: false, reason: '字幕内容为空（body 为 0 条）' };
  const lines = body.map((b, i) => (i + 1) + '\n' + srtTime(b.from) + ' --> ' + srtTime(b.to) + '\n' + String(b.content == null ? '' : b.content) + '\n');
  return { ok: true, srt: lines.join('\n') };
}

module.exports.normalizeSubtitle = normalizeSubtitle;
module.exports.srtTime = srtTime;
