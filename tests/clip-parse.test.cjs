/* 「只下片段」的校验测试。
   背景：片段框里填的东西解析失败时，旧实现直接按完整视频下载——用户要 30 秒，
   拿到 1 小时全片，界面还显示成功。这里锁住两条：
   1) 填了片段但解析不出来 → 必须报错，不能静默下全片；
   2) 片段越界（起点超过时长 / 结束超过时长）→ 报错或截断，而不是原样丢给 ffmpeg。 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const APP = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function extractFunction(name) {
  const head = 'function ' + name + '(';
  const start = APP.indexOf(head);
  assert.ok(start >= 0, 'app.js 里找不到 ' + name);
  let i = APP.indexOf('{', start);
  let depth = 0;
  for (; i < APP.length; i++) {
    if (APP[i] === '{') depth++;
    else if (APP[i] === '}') {
      depth--;
      if (depth === 0) return APP.slice(start, i + 1);
    }
  }
  throw new Error(name + ' 源码不完整');
}

// prepareClip 内部会调用 fmtDur 生成提示文案，这里给个等价实现即可
const fmtDur = total => {
  const s = Math.max(0, Math.round(Number(total) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const pad = n => (n < 10 ? '0' + n : String(n));
  return h ? h + ':' + pad(m) + ':' + pad(r) : m + ':' + pad(r);
};
const parseClip = new Function(extractFunction('parseClip') + '\nreturn parseClip;')();
const prepareClip = new Function('fmtDur', extractFunction('parseClip') + extractFunction('prepareClip') + '\nreturn prepareClip;')(fmtDur);

test('正常片段被解析成秒', () => {
  assert.deepStrictEqual(parseClip('00:30-01:20'), { start: 30, end: 80 });
  assert.deepStrictEqual(parseClip('1:00:00 ~ 1:00:30'), { start: 3600, end: 3630 });
  assert.deepStrictEqual(parseClip('10-25'), { start: 10, end: 25 });
});

test('片段框为空时不做裁剪', () => {
  assert.strictEqual(prepareClip({ settings: { clip: '' } }, { duration: 600 }), null);
  assert.strictEqual(prepareClip({ settings: {} }, { duration: 600 }), null);
});

test('填了片段却解析不出来时必须报错，不能静默下全片', () => {
  ['瞎写一段', '00:30', '1:20-0:40', '3:00-3:00'].forEach(raw => {
    assert.throws(() => prepareClip({ settings: { clip: raw } }, { duration: 600 }),
      /片段格式无法识别/, '「' + raw + '」应报错');
  });
});

test('片段起点超过视频时长时报错', () => {
  assert.throws(() => prepareClip({ settings: { clip: '10:00-10:30' } }, { duration: 300 }), /超过视频时长/);
});

test('片段结束超过时长时截断到结尾并标记', () => {
  const clip = prepareClip({ settings: { clip: '00:10-10:00' } }, { duration: 125 });
  assert.strictEqual(clip.start, 10);
  assert.strictEqual(clip.end, 125);
  assert.strictEqual(clip.clamped, true);
});

test('时长未知时不做越界判断（不阻断下载）', () => {
  const clip = prepareClip({ settings: { clip: '00:10-10:00' } }, {});
  assert.deepStrictEqual(clip, { start: 10, end: 600 });
});
