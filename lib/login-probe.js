'use strict';

/* 登录过期判定的纯逻辑：把「缓存 → 下一次判定」的规则从 main.js 的网络/IPC 管道里抽出来，
 * 这样「断网不能把已过期翻回已登录」这类回归可以直接单测，不必等 10 分钟缓存过期。
 */

const PROBE_TTL = 600e3;   // nav 明确给出结论（成功 / 过期）后可信任 10 分钟
const ERROR_TTL = 60e3;    // 探测失败时只压 1 分钟，网络恢复后能较快自愈

/** SESSDATA 的到期时间已过：直接判过期，不依赖网络 */
function expiredByClock(sessdataExp, now) {
  const exp = Number(sessdataExp) || 0;
  return !!(exp && Number(now) >= exp);
}

/** 剩余天数（向上取整），未知到期时间返回 0 */
function daysLeft(sessdataExp, now) {
  const exp = Number(sessdataExp) || 0;
  if (!exp) return 0;
  return Math.max(0, Math.ceil((exp - Number(now)) / 86400e3));
}

function cacheFresh(cache, uid, now) {
  const hit = cache || {};
  if (!hit.at || hit.uid !== uid) return false;
  return Number(now) - hit.at < (hit.ttl || PROBE_TTL);
}

/**
 * 根据本次探测结果算出新的缓存。
 * outcome:
 *   'ok'      —— nav 返回 code 0 且 isLogin 为真
 *   'expired' —— nav 返回 -101，或 code 0 + isLogin:false
 *   'error'   —— 网络异常 / 超时 / 代理不可达
 * 关键约束：error 必须沿用上一次对同一账号的结论，不能写成 logged:true。
 * 旧实现就是写了 true，于是 10 分钟缓存一过，断网或代理抖动会把「登录已过期」翻回「已登录」。
 */
function nextCache(prev, uid, outcome, now) {
  const hit = prev || {};
  if (outcome === 'expired') return { at: now, logged: false, uid, ttl: PROBE_TTL, verified: true };
  if (outcome === 'ok') return { at: now, logged: true, uid, ttl: PROBE_TTL, verified: true };
  const logged = (hit.at && hit.uid === uid) ? !!hit.logged : true;
  return { at: now, logged, uid, ttl: ERROR_TTL, verified: false };
}

/** 组装给渲染进程的登录态：本地判断 + 探测结论 + 到期时间，一次给全 */
function toState(info, cache, sessdataExp, now) {
  const base = info || {};
  if (!base.logged) return base;
  const exp = Number(sessdataExp) || 0;
  const hit = cache || {};
  const expired = expiredByClock(exp, now) ? true : !hit.logged;
  return Object.assign({}, base, {
    expired,
    verified: hit.verified !== false,
    expiresAt: exp,
    daysLeft: daysLeft(exp, now)
  });
}

module.exports = { PROBE_TTL, ERROR_TTL, expiredByClock, daysLeft, cacheFresh, nextCache, toState };
