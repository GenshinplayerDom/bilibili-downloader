'use strict';
const test = require('node:test');
const assert = require('node:assert');
const lp = require('../lib/login-probe');

const NOW = 1_800_000_000_000;   // 固定时间基准，避免测试随系统时钟漂移

test('nav 明确返回未登录时判定为过期', () => {
  const cache = lp.nextCache({}, '42', 'expired', NOW);
  assert.strictEqual(cache.logged, false);
  assert.strictEqual(cache.verified, true);
  const state = lp.toState({ logged: true, uid: '42' }, cache, 0, NOW);
  assert.strictEqual(state.expired, true);
  assert.strictEqual(state.verified, true);
});

test('网络失败不会把已判定的过期翻回已登录', () => {
  // 旧实现这里写 logged:true，10 分钟后界面就从「登录过期」变回「已登录」
  const expired = lp.nextCache({}, '42', 'expired', NOW);
  const afterError = lp.nextCache(expired, '42', 'error', NOW + 11 * 60e3);
  assert.strictEqual(afterError.logged, false, '断网不能把过期翻成已登录');
  assert.strictEqual(afterError.verified, false, '未联网时不能标成已验证');
  const state = lp.toState({ logged: true, uid: '42' }, afterError, 0, NOW + 11 * 60e3);
  assert.strictEqual(state.expired, true);
});

test('网络失败时保留上一次「已登录」结论，并在验证恢复后转正', () => {
  const ok = lp.nextCache({}, '42', 'ok', NOW);
  const afterError = lp.nextCache(ok, '42', 'error', NOW + 11 * 60e3);
  assert.strictEqual(afterError.logged, true);
  assert.strictEqual(afterError.verified, false);
  const back = lp.nextCache(afterError, '42', 'ok', NOW + 12 * 60e3);
  assert.strictEqual(back.verified, true);
});

test('换了账号就没有「上一次判断」可沿用，默认按已登录（等探测）处理', () => {
  const expired = lp.nextCache({}, '42', 'expired', NOW);
  const other = lp.nextCache(expired, '99', 'error', NOW + 1000);
  assert.strictEqual(other.logged, true);
  assert.strictEqual(other.verified, false);
});

test('SESSDATA 到期时间已过：本地直接判过期，不依赖网络', () => {
  assert.strictEqual(lp.expiredByClock(NOW - 1, NOW), true);
  assert.strictEqual(lp.expiredByClock(NOW, NOW), true);
  assert.strictEqual(lp.expiredByClock(NOW + 1, NOW), false);
  assert.strictEqual(lp.expiredByClock(0, NOW), false, '未知到期时间不能当成已过期');
});

test('剩余天数向上取整，用于临近到期提醒', () => {
  assert.strictEqual(lp.daysLeft(0, NOW), 0);
  assert.strictEqual(lp.daysLeft(NOW + 6.2 * 86400e3, NOW), 7);
  assert.strictEqual(lp.daysLeft(NOW + 86400e3, NOW), 1);
  assert.strictEqual(lp.daysLeft(NOW - 86400e3, NOW), 0);
});

test('缓存只在同一账号、有效期内命中', () => {
  const cache = lp.nextCache({}, '42', 'ok', NOW);
  assert.strictEqual(lp.cacheFresh(cache, '42', NOW + 59e3), true);
  assert.strictEqual(lp.cacheFresh(cache, '42', NOW + 11 * 60e3), false, '超过 10 分钟要重新探测');
  assert.strictEqual(lp.cacheFresh(cache, '99', NOW + 1), false, '换账号必须重新探测');
  assert.strictEqual(lp.cacheFresh({}, '42', NOW), false);
});

test('未登录时直接返回原始信息，不伪造 expired / expiresAt', () => {
  const state = lp.toState({ logged: false, uid: '', hasSessdata: false }, {}, NOW + 86400e3, NOW);
  assert.strictEqual(state.logged, false);
  assert.strictEqual(state.expired, undefined);
});

test('到期前的状态带上 expiresAt 与 daysLeft，前端可提前提醒', () => {
  const exp = NOW + 3 * 86400e3;
  const state = lp.toState({ logged: true, uid: '42' }, lp.nextCache({}, '42', 'ok', NOW), exp, NOW);
  assert.strictEqual(state.expired, false);
  assert.strictEqual(state.expiresAt, exp);
  assert.strictEqual(state.daysLeft, 3);
});
