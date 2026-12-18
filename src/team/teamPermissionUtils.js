// src/team/teamPermissionUtils.js
// v10-1 통합 권한 판별 — v9-1 AuthContext(superAdmin/admin/scorer/playerScorer/isClosed) 100% 연동
import { getMatchLockStatus, DEFAULT_AUTO_LOCK_MINUTES } from './teamLockUtils';

export const ROLES = {
  ADMIN: 'admin',
  STAFF: 'staff',
  PIN_PLAYER: 'pin_player',
  VIEWER: 'viewer',
};

const SUPER_ADMIN_EMAIL = 'jhsbfly@naver.com';
const normalizeName = (s) => String(s || '').replace(/\s+/g, '').trim().toLowerCase();
const stripGradeSuffix = (s) =>
  String(s || '')
    .replace(/\((선수부|선|\d+부?|\d+[+-]?)\)\s*$/g, '')
    .replace(/\d+[+-]?$/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
const isSamePlayerName = (a, b) => {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const sa = stripGradeSuffix(a);
  const sb = stripGradeSuffix(b);
  return Boolean(sa && sb && sa === sb);
};

/**
 * 현재 사용자의 단체전 권한 범위 판별
 * - v9-1 AuthContext의 role('superAdmin'|'admin'|'scorer'|'spectator') 및 playerScorer와 완전 호환
 * - 대회가 최종 종료(isClosed)되면 모든 수정/예외 처리 권한 차단
 */
export const resolveTeamUserScope = ({
  authUser = null,
  userRoleDoc = null,
  pinSession = null,
  groups = [],
  tournament = {},
}) => {
  const isClosed = Boolean(tournament?.isClosed);
  const rawRole = userRoleDoc?.role || 'spectator';
  const isSuperEmail =
    Boolean(authUser?.email) &&
    authUser.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();

  const isAdmin =
    isSuperEmail ||
    rawRole === 'superAdmin' ||
    rawRole === 'superadmin' ||
    rawRole === 'admin' ||
    userRoleDoc?.isAdmin === true ||
    (authUser?.uid && tournament?.createdBy === authUser.uid) ||
    (authUser?.email && tournament?.createdBy === authUser.email);

  if (isAdmin) {
    return {
      role: ROLES.ADMIN,
      isAdmin: true,
      isClosed,
      canBypassLock: !isClosed,
      canManageExceptions: !isClosed,
      displayName: userRoleDoc?.name || userRoleDoc?.displayName || authUser?.displayName || authUser?.email || '운영자',
      uid: authUser?.uid || 'admin',
      myTeamIds: [],
      myGroupIds: [],
    };
  }

  // v9-1 스태프 진행자('scorer') 또는 'staff'
  if (rawRole === 'scorer' || rawRole === 'staff' || userRoleDoc?.isFullModerator === true) {
    return {
      role: ROLES.STAFF,
      isAdmin: false,
      isClosed,
      canBypassLock: !isClosed,
      canManageExceptions: false,
      displayName: userRoleDoc?.name || userRoleDoc?.displayName || authUser?.email || '진행자',
      uid: authUser?.uid || 'staff',
      assignedGroupIds: userRoleDoc?.assignedGroupIds || null,
      myTeamIds: [],
      myGroupIds: [],
    };
  }

  // PIN 셀프 입력 참가자 (Team PinSelfLoginModal 또는 v9-1 App.js의 playerScorer 세션 모두 호환)
  const effectivePinName = pinSession?.name;
  const isPinVerified = Boolean(effectivePinName && (pinSession?.verified !== false));
  if (isPinVerified) {
    const targetName = normalizeName(effectivePinName);
    const myTeamIds = [];
    const myGroupIds = [];

    groups.forEach((group) => {
      (group.entries || []).forEach((team) => {
        const isCaptain = isSamePlayerName(team.captainName, effectivePinName);
        const isMember = (team.members || []).some(
          (m) =>
            isSamePlayerName(m.name, effectivePinName) || isSamePlayerName(m.realName, effectivePinName) ||
            (pinSession.playerId && m.playerId === pinSession.playerId)
        );
        if (isCaptain || isMember) {
          myTeamIds.push(team.id);
          if (!myGroupIds.includes(group.groupId)) {
            myGroupIds.push(group.groupId);
          }
        }
      });
    });

    // v9-1 선수 DB 지정 전체 진행자(scope === 'all' 또는 'all_matches') 지원
    const isDesignatedFullMod = pinSession.scope === 'all' || pinSession.scope === 'all_matches';
    return {
      role: ROLES.PIN_PLAYER,
      isAdmin: false,
      isClosed,
      canBypassLock: !isClosed && isDesignatedFullMod,
      canManageExceptions: false,
      displayName: effectivePinName,
      uid: `pin_${effectivePinName}_${pinSession.pin || 'auth'}`,
      myTeamIds,
      myGroupIds,
    };
  }

  return {
    role: ROLES.VIEWER,
    isAdmin: false,
    isClosed,
    canBypassLock: false,
    canManageExceptions: false,
    displayName: '관전자',
    uid: null,
    myTeamIds: [],
    myGroupIds: [],
  };
};

export const canEditTeamMatch = ({
  scope,
  match,
  tournament = {},
  nowMs = Date.now(),
}) => {
  if (!match) return { allowed: false, reason: '경기 정보가 없습니다.' };
  if (tournament?.isClosed || scope?.isClosed) {
    return { allowed: false, reason: '최종 종료된 대회는 수정할 수 없습니다.' };
  }

  if (scope.role === ROLES.ADMIN) {
    return { allowed: true, reason: '운영자 전체 권한' };
  }

  if (match.isBye) {
    return { allowed: false, reason: '부전승(BYE) 경기는 입력할 수 없습니다.' };
  }
  if (match.isWalkover || match.isVoid) {
    return { allowed: false, reason: '운영자가 기권·무효 처리한 경기는 수정할 수 없습니다.' };
  }

  if (scope.canBypassLock) {
    if (
      scope.role === ROLES.STAFF &&
      match.stage === 'group' &&
      Array.isArray(scope.assignedGroupIds) &&
      scope.assignedGroupIds.length > 0 &&
      !scope.assignedGroupIds.includes(match.groupId)
    ) {
      return { allowed: false, reason: '담당 배정된 조의 경기만 입력할 수 있습니다.' };
    }
    return { allowed: true, reason: '진행자 점수 입력 권한' };
  }

  const autoLockMinutes =
    tournament?.autoLockMinutes ??
    tournament?.details?.selfScoreLockMinutes ??
    DEFAULT_AUTO_LOCK_MINUTES;

  const lockStatus = getMatchLockStatus(match, autoLockMinutes, nowMs);
  if (lockStatus.isLocked) {
    return {
      allowed: false,
      reason:
        lockStatus.mode === 'manual_locked'
          ? '운영자가 확인·잠금 처리한 경기입니다. 수정이 필요하면 운영본부에 잠금 해제를 요청해 주세요.'
          : `최초 점수 입력 후 ${autoLockMinutes}분이 지나 자동 잠금되었습니다. 수정은 운영본부에 요청해 주세요.`,
    };
  }

  if (scope.role === ROLES.PIN_PLAYER) {
    const allowSelf =
      tournament?.allowSelfScoring !== false &&
      tournament?.details?.allowPlayerSelfScore !== false;
    if (!allowSelf) {
      return { allowed: false, reason: '현재 대회는 참가자 셀프 점수 입력이 꺼져 있습니다.' };
    }

    if (match.stage === 'group') {
      if (scope.myGroupIds.includes(match.groupId)) {
        return { allowed: true, reason: '본인 소속 조 셀프 입력 권한' };
      }
      return { allowed: false, reason: '본인이 속한 조의 경기만 점수를 입력할 수 있습니다.' };
    }

    if (match.stage === 'knockout') {
      const isMyTeamMatch =
        scope.myTeamIds.includes(match.teamAId) ||
        scope.myTeamIds.includes(match.teamBId);
      if (isMyTeamMatch) {
        return { allowed: true, reason: '본인 팀 본선 경기 셀프 입력 권한' };
      }
      return { allowed: false, reason: '본선에서는 본인 팀이 출전한 경기만 입력할 수 있습니다.' };
    }
  }

  return {
    allowed: false,
    reason: '점수를 입력하려면 본인 이름과 4자리 PIN으로 셀프 입력 인증을 해주세요.',
  };
};
