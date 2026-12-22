// src/team/teamLockUtils.js
// v12 하이브리드 점수 자동 잠금(최초 입력 후 N분) 및 운영자 수동 잠금·해제 공용 엔진
// - 직렬화 Timestamp({seconds}) 안전 파싱 + 서버 시각 오프셋(getServerNowMs) 적용
// - 점수 0:0 초기화 시 firstScoredAt 리셋 및 잠금 해제 후 재저장 시 꼬리표 일관 정리

import { getServerNowMs, toSafeMs } from '../../appUtils';

export const AUTO_LOCK_OPTIONS = [
  { minutes: 0, label: '끄기' },
  { minutes: 3, label: '3분' },
  { minutes: 5, label: '5분' },
  { minutes: 10, label: '10분' },
];

export const DEFAULT_AUTO_LOCK_MINUTES = 5;

export const toMs = (val) => toSafeMs(val);

// 매치에 점수가 실제로 기록되어 있는지 판별
export const hasAnyScoreRecorded = (match) => {
  if (!match) return false;
  if (match.winnerTeamId) return true;
  if ((match.teamScoreA || 0) > 0 || (match.teamScoreB || 0) > 0) return true;
  return (match.subMatches || []).some(
    (sub) => (sub.setScoreA || 0) > 0 || (sub.setScoreB || 0) > 0 || !!sub.winner
  );
};

/**
 * 현재 시각(nowMs, 기본값: 서버 보정 시각) 기준 매치의 잠금 상태 및 남은 시간 계산
 * @param {object} match
 * @param {number} autoLockMinutes - 0이면 자동 잠금 끄기 (기본 5분)
 * @param {number} nowMs - getServerNowMs()
 */
export const getMatchLockStatus = (
  match,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  nowMs = getServerNowMs()
) => {
  if (!match) {
    return { isLocked: false, mode: 'none', remainingMs: 0, remainingMinCeil: 0, badgeText: '' };
  }

  // 1) 운영자 수동 즉시 잠금
  if (match.manualLockState === 'locked') {
    return {
      isLocked: true,
      mode: 'manual_locked',
      remainingMs: 0,
      remainingMinCeil: 0,
      badgeText: '🔒 운영자 잠금',
    };
  }

  // 2) 운영자가 잠금 해제한 직후 (아직 재저장하기 전)
  const firstScoredMs = toMs(match.firstScoredAt);
  if (match.manualLockState === 'unlocked' && !firstScoredMs) {
    return {
      isLocked: false,
      mode: 'manual_unlocked',
      remainingMs: 0,
      remainingMinCeil: 0,
      badgeText: '🔓 잠금 해제됨',
    };
  }

  // 3) 최초 입력 시각 기준 자동 잠금 계산 (마감 직전 재입력으로 타이머 연장 불가)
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

  return {
    isLocked: false,
    mode: 'none',
    remainingMs: 0,
    remainingMinCeil: 0,
    badgeText: '',
  };
};

/**
 * 점수 저장 시(트랜잭션 내부) 최초 입력 시각 유지·기록 및 잠금 이중 차단
 */
export const prepareMatchScoreSave = ({
  prevMatch,
  nextMatch,
  scope,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  nowMs = getServerNowMs(),
}) => {
  const lockStatus = getMatchLockStatus(prevMatch, autoLockMinutes, nowMs);

  // 일반 참가 선수(PIN)는 트랜잭션 내부에서 한 번 더 잠금 차단
  if (!scope?.canBypassLock && lockStatus.isLocked) {
    const err = new Error(
      lockStatus.mode === 'manual_locked'
        ? '운영자가 잠근 경기는 수정할 수 없습니다.'
        : `최초 점수 입력 후 ${autoLockMinutes}분이 경과하여 자동 잠금되었습니다.`
    );
    err.code = 'MATCH_LOCKED';
    throw err;
  }

  const prevFirstMs = toMs(prevMatch?.firstScoredAt);
  const scoredNow = hasAnyScoreRecorded(nextMatch);

  // 핵심 규칙:
  // - 점수를 모두 0:0으로 비우면 firstScoredAt 초기화 (빈 경기가 자동 잠금되는 오작동 방지)
  // - 이미 firstScoredAt이 있으면 절대 갱신하지 않음 (타이머 무한 연장 방지)
  // - 운영자가 잠금 해제(firstScoredAt=null, manualLockState='unlocked')한 뒤
  //   새로 점수를 저장하면 해제 꼬리표를 떼고 새 카운트다운 진입
  let nextFirstScoredAt = prevFirstMs;
  let nextManualLockState = prevMatch?.manualLockState || null;

  if (!scoredNow) {
    nextFirstScoredAt = null;
    if (nextManualLockState !== 'locked') {
      nextManualLockState = null;
    }
  } else if (!prevFirstMs) {
    nextFirstScoredAt = nowMs;
    if (nextManualLockState === 'unlocked') {
      nextManualLockState = null;
    }
  }

  return {
    ...nextMatch,
    firstScoredAt: nextFirstScoredAt,
    manualLockState: nextManualLockState,
    lastEditedBy: {
      role: scope?.role || 'viewer',
      name: scope?.displayName || '사용자',
      uid: scope?.uid || null,
      editedAt: new Date(nowMs).toISOString(),
    },
  };
};

/**
 * 운영자 수동 잠금 / 잠금 해제 상태 적용
 * - 'lock': 즉시 잠금
 * - 'unlock': 잠금 해제 및 firstScoredAt 초기화(참가자 재저장 시 새 카운트다운 시작)
 */
export const applyManualLockToMatch = (match, action, scope, nowMs = getServerNowMs()) => {
  if (action === 'lock') {
    return {
      ...match,
      manualLockState: 'locked',
      manualLockedBy: scope?.displayName || '운영자',
      manualLockedAt: nowMs,
    };
  }
  return {
    ...match,
    manualLockState: 'unlocked',
    firstScoredAt: null,
    manualUnlockedBy: scope?.displayName || '운영자',
    manualUnlockedAt: nowMs,
  };
};
