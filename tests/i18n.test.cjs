/* 界面文案一致性测试：键不重复、中英键集相同、代码与 HTML 引用的键都存在。
   背景：1.10.6 之前 zh/en 里各有一处重复的 maxConc，后定义的值静默覆盖前一个，
   排队任务的提示因此永远显示成设置项标签「同时下载数上限」；node --check 抓不到这种错。 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

/** 把字符串字面量内容替换成空格，避免值里的冒号 / 引号干扰键名解析 */
function blankStrings(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      out += c;
      i++;
      while (i < src.length) {
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        if (src[i] === c) { out += c; break; }
        out += ' ';
        i++;
      }
      if (i >= src.length) break;
      continue;
    }
    out += c;
  }
  return out;
}

// app.js 里还有别处的 qn 标签表也带 zh:/en: 键，必须先在 I18N 根对象范围内定位
const I18N_AT = APP.indexOf('var I18N = {');
assert.ok(I18N_AT > 0, '找不到 I18N 定义');
const I18N_BODY = APP.slice(I18N_AT, APP.indexOf('\n  var curLang', I18N_AT));

function sliceDict(lang) {
  const head = '\n    ' + lang + ': {';
  const start = I18N_BODY.indexOf(head);
  assert.ok(start >= 0, '找不到 ' + lang + ' 文案块');
  const bodyStart = start + head.length; // 从 '{' 之后开始，别把语言名自己也当成键
  // 中间语言以 '\n    },' 结尾，最后一个语言是 '\n    }' + '\n  };'
  const rest = I18N_BODY.slice(bodyStart);
  const m = /\n    }\s*(?:,\s*\n    \w+: \{|\n  \};)/.exec(rest);
  assert.ok(m, lang + ' 文案块没有结束');
  return rest.slice(0, m.index);
}

function keysOf(lang) {
  const body = blankStrings(sliceDict(lang));
  const keys = [];
  for (const m of body.matchAll(/(?:^|[\s,{])([A-Za-z_$][\w$]*)\s*:/g)) keys.push(m[1]);
  return keys;
}

test('文案键不重复（重复键会被后者静默覆盖）', () => {
  for (const lang of ['zh', 'en']) {
    const keys = keysOf(lang);
    const seen = new Set();
    const dup = [];
    keys.forEach((k) => { if (seen.has(k)) dup.push(k); seen.add(k); });
    assert.deepStrictEqual(dup, [], lang + ' 存在重复键：' + dup.join(', '));
  }
});

test('中英文案键集一致（避免某个语言少一条文案）', () => {
  const zh = new Set(keysOf('zh'));
  const en = new Set(keysOf('en'));
  assert.deepStrictEqual([...zh].filter((k) => !en.has(k)), [], 'en 缺少键');
  assert.deepStrictEqual([...en].filter((k) => !zh.has(k)), [], 'zh 缺少键');
});

test('代码里 T() 使用的键都存在', () => {
  const zh = new Set(keysOf('zh'));
  const used = new Set();
  for (const m of APP.matchAll(/\bT\(\s*'([A-Za-z_$][\w$]*)'/g)) used.add(m[1]);
  const missing = [...used].filter((k) => !zh.has(k));
  assert.deepStrictEqual(missing, [], 'T() 引用了不存在的键：' + missing.join(', '));
});

test('index.html 的 data-i18n 键都存在', () => {
  const zh = new Set(keysOf('zh'));
  const used = new Set();
  for (const m of HTML.matchAll(/data-i18n(?:-placeholder|-title)?="([A-Za-z_$][\w$]*)"/g)) used.add(m[1]);
  const missing = [...used].filter((k) => !zh.has(k));
  assert.deepStrictEqual(missing, [], 'HTML 引用了不存在的键：' + missing.join(', '));
});

test('排队提示与设置标签不再共用同一个键', () => {
  const zh = keysOf('zh');
  assert.ok(zh.includes('maxConcNote'), '排队提示应使用独立的 maxConcNote');
  assert.ok(zh.includes('maxConc'), '设置项标签应保留 maxConc');
});
