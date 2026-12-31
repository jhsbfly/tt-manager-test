// src/team/teamLockUtils.js
// v15.0 하이브리드 점수 자동 잠금 + 단체전 세부 경기(1·2·3경기)별 독립 입력·잠금 엔진

import { getServerNowMs, toSafeMs } from '../../appUtils';
import { evaluateTeamMatch } from './teamDivisionUtils';

export const AUTO_LOCK_OPTIONS = [
  { minutes: 0, label: '끄기' },
  { minutes: 3, label: '3분' },
  { minutes: 5, label: '5분' },
  { minutes: 10, label: '10분' },
];

export const DEFAULT_AUTO_LOCK_MINUTES = 5;

export const toMs = (val) => toSafeMs(val);

export const hasSubMatchScore = (sub) => {
  if (!sub) return false;
  return Number(sub.setScoreA || 0) > 0 || Number(sub.setScoreB || 0) > 0 || Boolean(sub.winner);
};

export const hasAnyScoreRecorded = (match) => {
  if (!match) return false;
  if (match.winnerTeamId) return true;
  if ((match.teamScoreA || 0) > 0 || (match.teamScoreB || 0) > 0) return true;
  return (match.subMatches || []).some(hasSubMatchScore);
};

export const getSubMatchLockStatus = (
  sub,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  nowMs = getServerNowMs(),
  parentMatch = null
) => {
  if (parentMatch?.manualLockState === 'locked') {
    return {
      isLocked: true,
      mode: 'manual_locked',
      remainingMs: 0,
      remainingMinCeil: 0,
      badgeText: '🔒 운영자 잠금',
    };
  }
  if (!sub) {
    return { isLocked: false, mode: 'none', remainingMs: 0, remainingMinCeil: 0, badgeText: '' };
  }
  if (sub.scoreLocked === true) {
    return {
      isLocked: true,
      mode: 'sub_locked',
      remainingMs: 0,
      remainingMinCeil: 0,
      badgeText: '🔒 확정 잠금',
    };
  }
  const subFirstMs = toMs(sub.firstScoredAt);
  if (sub.scoreManualUnlocked === true && !subFirstMs) {
    return {
      isLocked: false,
      mode: 'manual_unlocked',
      remainingMs: 0,
      remainingMinCeil: 0,
      badgeText: '🔓 잠금 해제됨',
    };
  }
  const limitMin = Number(autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);
  if (limitMin > 0 && subFirstMs && hasSubMatchScore(sub)) {
    const limitMs = limitMin * 60 * 1000;
    const elapsedMs = Math.max(0, nowMs - subFirstMs);
    const remainingMs = Math.max(0, limitMs - elapsedMs);
    if (remainingMs <= 0) {
      return {
        isLocked: true,
        mode: 'auto_locked',
        remainingMs: 0,
        remainingMinCeil: 0,
        badgeText: '🔒 자동 잠금',
      };
    }
    const remainingMinCeil = Math.ceil(remainingMs / 60000);
    return {
      isLocked: false,
      mode: 'countdown',
      remainingMs,
      remainingMinCeil,
      badgeText: `⏳ ${remainingMinCeil}분 후 잠금`,
    };
  }
  return { isLocked: false, mode: 'none', remainingMs: 0, remainingMinCeil: 0, badgeText: '' };
};

export const getMatchLockStatus = (
  match,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  nowMs = getServerNowMs()
) => {
  if (!match) {
    return {
      isLocked: false,
      mode: 'none',
      remainingMs: 0,
      remainingMinCeil: 0,
      badgeText: '',
      lockedSubCount: 0,
      totalActiveSubs: 0,
    };
  }
  if (match.manualLockState === 'locked') {
    const activeSubs = (match.subMatches || []).filter((s) => !s.isSkipped);
    return {
      isLocked: true,
      mode: 'manual_locked',
      remainingMs: 0,
      remainingMinCeil: 0,
      badgeText: '🔒 운영자 잠금',
      lockedSubCount: activeSubs.length,
      totalActiveSubs: activeSubs.length,
    };
  }

  const subMatches = Array.isArray(match.subMatches) ? match.subMatches : [];
  if (subMatches.length > 0) {
    const activeSubs = subMatches.filter((s) => !s.isSkipped);
    const subStatuses = activeSubs.map((s) =>
      getSubMatchLockStatus(s, autoLockMinutes, nowMs, match)
    );
    const lockedCount = subStatuses.filter((st) => st.isLocked).length;
    const countdownStatuses = subStatuses.filter((st) => st.mode === 'countdown');
    const isFinished = match.status === 'finished' || Boolean(match.winnerTeamId);

    if (activeSubs.length > 0 && lockedCount === activeSubs.length) {
      const anyManual = subStatuses.some((st) => st.mode === 'sub_locked');
      return {
        isLocked: true,
        mode: anyManual ? 'sub_locked' : 'auto_locked',
        remainingMs: 0,
        remainingMinCeil: 0,
        badgeText: anyManual ? '🔒 확정 잠금' : '🔒 자동 잠금',
        lockedSubCount: lockedCount,
        totalActiveSubs: activeSubs.length,
      };
    }

    if (lockedCount > 0) {
      return {
        isLocked: false,
        mode: 'partial_locked',
        remainingMs: 0,
        remainingMinCeil: 0,
        badgeText: `🔒 ${lockedCount}/${activeSubs.length}경기 잠금 · 나머지 입력 가능`,
        lockedSubCount: lockedCount,
        totalActiveSubs: activeSubs.length,
      };
    }

    if (countdownStatuses.length > 0) {
      const minRem = Math.min(...countdownStatuses.map((st) => st.remainingMs));
      const minCeil = Math.ceil(minRem / 60000);
      return {
        isLocked: false,
        mode: 'countdown',
        remainingMs: minRem,
        remainingMinCeil: minCeil,
        badgeText: `⏳ ${minCeil}분 후 잠금`,
        lockedSubCount: 0,
        totalActiveSubs: activeSubs.length,
      };
    }

    const anySubHasTimer = activeSubs.some((s) => Boolean(toMs(s.firstScoredAt) || s.scoreLocked));
    const legacyFirstMs = toMs(match.firstScoredAt);
    const limitMin = Number(autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);
    if (!anySubHasTimer && isFinished && limitMin > 0 && legacyFirstMs) {
      const limitMs = limitMin * 60 * 1000;
      const elapsedMs = Math.max(0, nowMs - legacyFirstMs);
      const remainingMs = Math.max(0, limitMs - elapsedMs);
      if (remainingMs <= 0) {
        return {
          isLocked: true,
          mode: 'auto_locked',
          remainingMs: 0,
          remainingMinCeil: 0,
          badgeText: '🔒 자동 잠금',
          lockedSubCount: activeSubs.length,
          totalActiveSubs: activeSubs.length,
        };
      }
      const remainingMinCeil = Math.ceil(remainingMs / 60000);
      return {
        isLocked: false,
        mode: 'countdown',
        remainingMs,
        remainingMinCeil,
        badgeText: `⏳ ${remainingMinCeil}분 후 잠금`,
        lockedSubCount: 0,
        totalActiveSubs: activeSubs.length,
      };
    }

    if (match.manualLockState === 'unlocked') {
      return {
        isLocked: false,
        mode: 'manual_unlocked',
        remainingMs: 0,
        remainingMinCeil: 0,
        badgeText: '🔓 잠금 해제됨',
        lockedSubCount: 0,
        totalActiveSubs: activeSubs.length,
      };
    }

    return {
      isLocked: false,
      mode: 'none',
      remainingMs: 0,
      remainingMinCeil: 0,
      badgeText: '',
      lockedSubCount: 0,
      totalActiveSubs: activeSubs.length,
    };
  }

  const firstScoredMs = toMs(match.firstScoredAt);
  if (match.manualLockState === 'unlocked' && !firstScoredMs) {
    return {
      isLocked: false,
      mode: 'manual_unlocked',
      remainingMs: 0,
      remainingMinCeil: 0,
      badgeText: '🔓 잠금 해제됨',
      lockedSubCount: 0,
      totalActiveSubs: 0,
    };
  }

  const limitMin = Number(autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);
  if (limitMin > 0 && firstScoredMs) {
    const limitMs = limitMin * 60 * 1000;
    const elapsedMs = Math.max(0, nowMs - firstScoredMs);
    const remainingMs = Math.max(0, limitMs - elapsedMs);
    if (remainingMs <= 0) {
      return {
        isLocked: true,
        mode: 'auto_locked',
        remainingMs: 0,
        remainingMinCeil: 0,
        badgeText: '🔒 자동 잠금',
        lockedSubCount: 0,
        totalActiveSubs: 0,
      };
    }
    const remainingMinCeil = Math.ceil(remainingMs / 60000);
    return {
      isLocked: false,
      mode: 'countdown',
      remainingMs,
      remainingMinCeil,
      badgeText: `⏳ ${remainingMinCeil}분 후 잠금`,
      lockedSubCount: 0,
      totalActiveSubs: 0,
    };
  }

  return {
    isLocked: false,
    mode: 'none',
    remainingMs: 0,
    remainingMinCeil: 0,
    badgeText: '',
    lockedSubCount: 0,
    totalActiveSubs: 0,
  };
};

export const prepareMatchScoreSave = ({
  prevMatch,
  nextMatch,
  scope,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  nowMs = getServerNowMs(),
  targetSubOrder = null,
  lockSubOrder = null,
  lockEntireMatch = false,
  stopOnDecided = true,
}) => {
  if (!scope?.canBypassLock && prevMatch?.manualLockState === 'locked') {
    const err = new Error('운영자가 잠근 경기는 수정할 수 없습니다.');
    err.code = 'MATCH_LOCKED';
    throw err;
  }

  const prevSubs = Array.isArray(prevMatch?.subMatches) ? prevMatch.subMatches : [];
  const nextSubs = Array.isArray(nextMatch?.subMatches) ? nextMatch.subMatches : [];

  const mergedSubs = (nextSubs.length > 0 ? nextSubs : prevSubs).map((inSub, idx) => {
    const prevSub =
      prevSubs.find((ps) => ps.order === inSub.order) || prevSubs[idx] || {};

    if (targetSubOrder !== null && targetSubOrder !== undefined && inSub.order !== targetSubOrder) {
      return { ...prevSub };
    }

    const subLock = getSubMatchLockStatus(prevSub, autoLockMinutes, nowMs, prevMatch);
    const prevScoreA = Number(prevSub.setScoreA || 0);
    const prevScoreB = Number(prevSub.setScoreB || 0);
    const nextScoreA = Number(inSub.setScoreA || 0);
    const nextScoreB = Number(inSub.setScoreB || 0);
    const scoreChanged = prevScoreA !== nextScoreA || prevScoreB !== nextScoreB;

    if (!scope?.canBypassLock && subLock.isLocked) {
      if (targetSubOrder === inSub.order || lockSubOrder === inSub.order) {
        const err = new Error(
          subLock.mode === 'sub_locked'
            ? `${inSub.order}경기는 이미 확정 잠금되어 수정할 수 없습니다.`
            : `${inSub.order}경기는 최초 입력 후 ${autoLockMinutes}분이 경과하여 자동 잠금되었습니다.`
        );
        err.code = 'MATCH_LOCKED';
        throw err;
      }
      return { ...prevSub };
    }

    const scoredNow = hasSubMatchScore(inSub);
    const prevFirstMs = toMs(prevSub.firstScoredAt);
    const shouldLockThisSub =
      Boolean(prevSub.scoreLocked) ||
      (lockSubOrder !== null && lockSubOrder === inSub.order && scoredNow) ||
      (lockEntireMatch && scoredNow);

    let nextFirstScoredAt = prevFirstMs;
    if (!scoredNow) {
      nextFirstScoredAt = null;
    } else if (!prevFirstMs) {
      nextFirstScoredAt = nowMs;
    }

    return {
      ...prevSub,
      ...inSub,
      firstScoredAt: nextFirstScoredAt,
      scoreLocked: scoredNow ? shouldLockThisSub : false,
      scoreManualUnlocked: scoredNow ? false : Boolean(prevSub.scoreManualUnlocked),
      lockedBy:
        shouldLockThisSub && !prevSub.scoreLocked
          ? scope?.displayName || '참가자'
          : prevSub.lockedBy || null,
      lockedAt:
        shouldLockThisSub && !prevSub.scoreLocked
          ? nowMs
          : prevSub.lockedAt || null,
      lastScoredBy:
        scoreChanged || targetSubOrder === inSub.order || lockSubOrder === inSub.order
          ? scope?.displayName || '사용자'
          : prevSub.lastScoredBy || null,
      lastScoredAt:
        scoreChanged || targetSubOrder === inSub.order || lockSubOrder === inSub.order
          ? nowMs
          : prevSub.lastScoredAt || null,
    };
  });

  const evaluated = evaluateTeamMatch(
    {
      ...prevMatch,
      ...nextMatch,
      subMatches: mergedSubs,
    },
    stopOnDecided
  );

  const scoredNowOverall = hasAnyScoreRecorded(evaluated);
  const prevMatchFirstMs = toMs(prevMatch?.firstScoredAt);
  let nextMatchFirstScoredAt = prevMatchFirstMs;
  let nextManualLockState = prevMatch?.manualLockState || null;

  if (!scoredNowOverall) {
    nextMatchFirstScoredAt = null;
    if (nextManualLockState !== 'locked') nextManualLockState = null;
  } else if (!prevMatchFirstMs) {
    nextMatchFirstScoredAt = nowMs;
    if (nextManualLockState === 'unlocked') nextManualLockState = null;
  }

  return {
    ...evaluated,
    firstScoredAt: nextMatchFirstScoredAt,
    manualLockState: nextManualLockState,
    lastEditedBy: {
      role: scope?.role || 'viewer',
      name: scope?.displayName || '사용자',
      uid: scope?.uid || null,
      editedAt: new Date(nowMs).toISOString(),
    },
  };
};

export const applyManualLockToMatch = (match, action, scope, nowMs = getServerNowMs()) => {
  if (action === 'lock') {
    return {
      ...match,
      manualLockState: 'locked',
      manualLockedBy: scope?.displayName || '운영자',
      manualLockedAt: nowMs,
      subMatches: (match.subMatches || []).map((sub) => ({
        ...sub,
        scoreLocked: hasSubMatchScore(sub) ? true : Boolean(sub.scoreLocked),
      })),
    };
  }
  return {
    ...match,
    manualLockState: 'unlocked',
    firstScoredAt: null,
    manualUnlockedBy: scope?.displayName || '운영자',
    manualUnlockedAt: nowMs,
    subMatches: (match.subMatches || []).map((sub) => ({
      ...sub,
      scoreLocked: false,
      firstScoredAt: null,
      scoreManualUnlocked: true,
    })),
  };
};
