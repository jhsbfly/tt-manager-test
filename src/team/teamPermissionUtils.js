// src/team/teamPermissionUtils.js
// v12 통합 권한 판별 — firestore.rules 정합성 통일 + 동명이인 소속 격리 + 서버 시각 기반 잠금 판정

import { getMatchLockStatus, DEFAULT_AUTO_LOCK_MINUTES } from './teamLockUtils';
import { SUPER_ADMIN_EMAIL, stripGradeSuffix, getServerNowMs } from '../../appUtils';

export const ROLES = {
  ADMIN: 'admin',
  STAFF: 'staff',
  PIN_PLAYER: 'pin_player',
  VIEWER: 'viewer',
};

const normalizeName = (s) => String(s || '').replace(/\s+/g, '').trim().toLowerCase();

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
 * - firestore.rules의 isSuperAdmin / isAdmin / isStaff 판정 조건과 100% 일치
 * - 동명이인(PIN_PLAYER)은 playerId > teamId > (teamName+groupName) 순으로 본인 소속만 엄격 격리
 * - 대회가 최종 종료(isClosed)되면 모든 수정/예외 처리 권한 차단 (종료 해제는 최고관리자 전용 별도 경로)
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
  const isSuperAdmin =
    isSuperEmail || rawRole === 'superAdmin' || rawRole === 'superadmin';

  // firestore.rules와 동일한 운영자 판별 (createdBy는 보안 규칙 불일치 방지를 위해 제외)
  const isAdmin =
    isSuperAdmin ||
    rawRole === 'admin' ||
    userRoleDoc?.isAdmin === true;

  if (isAdmin) {
    return {
      role: ROLES.ADMIN,
      isSuperAdmin,
      isAdmin: true,
      isClosed,
      canBypassLock: !isClosed,
      canManageExceptions: !isClosed,
      displayName:
        userRoleDoc?.name ||
        userRoleDoc?.displayName ||
        authUser?.displayName ||
        authUser?.email ||
        '운영자',
      uid: authUser?.uid || 'admin',
      myTeamIds: [],
      myGroupIds: [],
    };
  }

  // 스태프 진행자('scorer' | 'staff' | isFullModerator)
  if (rawRole === 'scorer' || rawRole === 'staff' || userRoleDoc?.isFullModerator === true) {
    return {
      role: ROLES.STAFF,
      isSuperAdmin: false,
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

  // PIN 셀프 입력 참가자 (동명이인 타 조 권한 누수 원천 차단)
  const effectivePinName = pinSession?.name;
  const isPinVerified = Boolean(effectivePinName && pinSession?.verified !== false);
  if (isPinVerified) {
    const myTeamIds = [];
    const myGroupIds = [];
    const hasScopedIdentity = Boolean(
      pinSession.playerId ||
      pinSession.teamId ||
      (pinSession.teamName && pinSession.groupName)
    );
    const sessionPin = String(pinSession.pin || '').replace(/[^0-9]/g, '');

    const registerTeam = (team, group) => {
      if (team?.id && !myTeamIds.includes(team.id)) {
        myTeamIds.push(team.id);
      }
      if (group?.groupId && !myGroupIds.includes(group.groupId)) {
        myGroupIds.push(group.groupId);
      }
    };

    // 1단계: 고유 식별자(playerId / teamId / teamName+groupName) 우선 매칭
    if (hasScopedIdentity) {
      groups.forEach((group) => {
        (group.entries || []).forEach((team) => {
          const teamIdMatch = pinSession.teamId && team.id === pinSession.teamId;
          const teamAndGroupMatch =
            pinSession.teamName &&
            pinSession.groupName &&
            normalizeName(team.teamName) === normalizeName(pinSession.teamName) &&
            normalizeName(group.groupName) === normalizeName(pinSession.groupName);
          const playerIdMatch =
            pinSession.playerId &&
            (team.captainPlayerId === pinSession.playerId ||
              (team.members || []).some((m) => m.playerId === pinSession.playerId));

          if (teamIdMatch || teamAndGroupMatch || playerIdMatch) {
            registerTeam(team, group);
          }
        });
      });
    }

    // 2단계: 구버전 세션이거나 식별자 매칭 결과가 없는 경우 이름 + PIN 보조 매칭
    if (myTeamIds.length === 0) {
      groups.forEach((group) => {
        (group.entries || []).forEach((team) => {
          const isCaptain =
            isSamePlayerName(team.captainRealName, effectivePinName) ||
            isSamePlayerName(team.captainName, effectivePinName);
          const matchedMember = (team.members || []).find(
            (m) =>
              isSamePlayerName(m.realName, effectivePinName) ||
              isSamePlayerName(m.name, effectivePinName)
          );

          if (!isCaptain && !matchedMember) return;

          // 동명이인 방어: 세션에 PIN이 있고 팀/선수에 등록된 PIN이 다르면 제외
          const entryPin = String(matchedMember?.pin || team.captainPin || '').replace(/[^0-9]/g, '');
          if (sessionPin && entryPin && entryPin !== sessionPin) return;

          registerTeam(team, group);
        });
      });
    }

    const isDesignatedFullMod = pinSession.scope === 'all' || pinSession.scope === 'all_matches';
    return {
      role: ROLES.PIN_PLAYER,
      isSuperAdmin: false,
      isAdmin: false,
      isClosed,
      canBypassLock: !isClosed && isDesignatedFullMod,
      canManageExceptions: false,
      displayName: effectivePinName,
      uid: `pin_${pinSession.playerId || effectivePinName}_${sessionPin || 'auth'}`,
      myTeamIds,
      myGroupIds,
    };
  }

  return {
    role: ROLES.VIEWER,
    isSuperAdmin: false,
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
  nowMs = getServerNowMs(),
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
          : lockStatus.mode === 'sub_locked'
          ? '모든 세부 경기가 확정 잠금되었습니다. 수정이 필요하면 운영본부에 잠금 해제를 요청해 주세요.'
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
