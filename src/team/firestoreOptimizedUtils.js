// src/team/firestoreOptimizedUtils.js
// v12 동시 입력 덮어쓰기 방지(runTransaction + matchesMap 부분 업데이트)
// - 기권·무효·부전승 매치 참가자 덮어쓰기 차단
// - 본선 다음 라운드 진행 시 이전 라운드 수정 차단
// - 서버 시각 오프셋(getServerNowMs) 적용

import { doc, runTransaction, updateDoc, serverTimestamp } from 'firebase/firestore';
import { applyKnockoutMatchResult, isNextKnockoutRoundStarted } from './teamDivisionUtils';
import {
  prepareMatchScoreSave,
  applyManualLockToMatch,
  DEFAULT_AUTO_LOCK_MINUTES,
} from './teamLockUtils';
import { getServerNowMs } from '../../appUtils';

export const extractLeagueMatches = (leagueDocData) => {
  if (!leagueDocData) return [];
  if (leagueDocData.matchesMap && typeof leagueDocData.matchesMap === 'object') {
    const order = leagueDocData.matchOrder || Object.keys(leagueDocData.matchesMap);
    return order.map((id) => leagueDocData.matchesMap[id]).filter(Boolean);
  }
  return leagueDocData.matches || [];
};

export const buildMatchesMapPayload = (matches = []) => {
  const matchesMap = {};
  const matchOrder = [];
  matches.forEach((m) => {
    matchesMap[m.matchId] = m;
    matchOrder.push(m.matchId);
  });
  return { matchesMap, matchOrder };
};

export const saveLeagueMatchWithTransaction = async ({
  db,
  tournamentId,
  structureId,
  matchId,
  nextMatch,
  scope,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  targetSubOrder = null,
  lockSubOrder = null,
  lockEntireMatch = false,
  stopOnDecided = true,
}) => {
  const tourneyRef = doc(db, 'tournaments', tournamentId);
  const leagueRef = doc(db, 'tournaments', tournamentId, 'team_leagues', structureId);

  return runTransaction(db, async (tx) => {
    const [tSnap, snap] = await Promise.all([tx.get(tourneyRef), tx.get(leagueRef)]);
    if (tSnap.exists() && tSnap.data()?.isClosed) {
      throw new Error('최종 종료된 대회는 수정할 수 없습니다.');
    }
    if (!snap.exists()) throw new Error('리그전 데이터를 찾을 수 없습니다.');

    const data = snap.data();
    const serverLockMinutes =
      tSnap.data()?.autoLockMinutes ??
      tSnap.data()?.details?.selfScoreLockMinutes ??
      autoLockMinutes;
    const nowMs = getServerNowMs();

    const guardProtectedMatch = (prevMatch) => {
      if (!scope?.isAdmin && (prevMatch.isWalkover || prevMatch.isVoid || prevMatch.isBye)) {
        throw new Error('운영자가 기권·무효·부전승 처리한 경기는 수정할 수 없습니다.');
      }
    };

    if (data.matchesMap && data.matchesMap[matchId]) {
      const prevMatch = data.matchesMap[matchId];
      guardProtectedMatch(prevMatch);

      const finalMatch = prepareMatchScoreSave({
        prevMatch,
        nextMatch,
        scope,
        autoLockMinutes: serverLockMinutes,
        nowMs,
        targetSubOrder,
        lockSubOrder,
        lockEntireMatch,
        stopOnDecided,
      });

      tx.update(leagueRef, {
        [`matchesMap.${matchId}`]: finalMatch,
        updatedAt: serverTimestamp(),
      });
      return finalMatch;
    }

    const list = data.matches || [];
    const prevMatch = list.find((m) => m.matchId === matchId);
    if (!prevMatch) throw new Error('대상 경기를 찾을 수 없습니다.');
    guardProtectedMatch(prevMatch);

    const finalMatch = prepareMatchScoreSave({
      prevMatch,
      nextMatch,
      scope,
      autoLockMinutes: serverLockMinutes,
      nowMs,
      targetSubOrder,
      lockSubOrder,
      lockEntireMatch,
      stopOnDecided,
    });

    const updatedList = list.map((m) => (m.matchId === matchId ? finalMatch : m));
    const { matchesMap, matchOrder } = buildMatchesMapPayload(updatedList);

    tx.update(leagueRef, {
      matchesMap,
      matchOrder,
      matches: updatedList,
      updatedAt: serverTimestamp(),
    });
    return finalMatch;
  });
};

export const saveKnockoutMatchWithTransaction = async ({
  db,
  tournamentId,
  structureId,
  bracketDocId = null,
  roundIdx,
  matchIdx,
  nextMatch,
  scope,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  formatId,
  targetSubOrder = null,
  lockSubOrder = null,
  lockEntireMatch = false,
  stopOnDecided = true,
}) => {
  const tourneyRef = doc(db, 'tournaments', tournamentId);
  const bracketRef = doc(db, 'tournaments', tournamentId, 'brackets', bracketDocId || structureId);

  return runTransaction(db, async (tx) => {
    const [tSnap, snap] = await Promise.all([tx.get(tourneyRef), tx.get(bracketRef)]);
    if (tSnap.exists() && tSnap.data()?.isClosed) {
      throw new Error('최종 종료된 대회는 수정할 수 없습니다.');
    }
    if (!snap.exists()) throw new Error('본선 대진표 데이터를 찾을 수 없습니다.');

    const data = snap.data();
    const serverLockMinutes =
      tSnap.data()?.autoLockMinutes ??
      tSnap.data()?.details?.selfScoreLockMinutes ??
      autoLockMinutes;
    const rounds = data.rounds || [];
    const prevMatch = rounds[roundIdx]?.matches?.[matchIdx];
    if (!prevMatch) throw new Error('대상 본선 경기를 찾을 수 없습니다.');

    if (!scope?.isAdmin && (prevMatch.isWalkover || prevMatch.isVoid || prevMatch.isBye)) {
      throw new Error('운영자가 기권·무효·부전승 처리한 경기는 수정할 수 없습니다.');
    }

    // 바로 다음 라운드 경기가 이미 진행되었다면 이전 라운드 결과 변경 차단
    if (
      prevMatch.winnerTeamId &&
      prevMatch.winnerTeamId !== nextMatch?.winnerTeamId &&
      isNextKnockoutRoundStarted(rounds, roundIdx, matchIdx)
    ) {
      const err = new Error('이미 다음 라운드 경기가 진행되어 이전 라운드 결과를 변경할 수 없습니다.');
      err.code = 'NEXT_ROUND_STARTED';
      throw err;
    }

    const finalMatch = prepareMatchScoreSave({
      prevMatch,
      nextMatch,
      scope,
      autoLockMinutes: serverLockMinutes,
      nowMs: getServerNowMs(),
      targetSubOrder,
      lockSubOrder,
      lockEntireMatch,
      stopOnDecided,
    });

    const nextRounds = applyKnockoutMatchResult(
      rounds,
      roundIdx,
      matchIdx,
      finalMatch,
      formatId || data.formatId
    );

    tx.update(bracketRef, {
      rounds: nextRounds,
      updatedAt: serverTimestamp(),
    });
    return { finalMatch, nextRounds };
  });
};

export const toggleSingleMatchLockTransaction = async ({
  db,
  tournamentId,
  structureId,
  bracketDocId = null,
  mode,
  matchId,
  roundIdx = null,
  matchIdx = null,
  action,
  scope,
}) => {
  if (!scope?.canManageExceptions) {
    throw new Error('운영자만 수동 잠금·해제를 실행할 수 있습니다.');
  }

  if (mode === 'league') {
    const leagueRef = doc(db, 'tournaments', tournamentId, 'team_leagues', structureId);
    return runTransaction(db, async (tx) => {
      const snap = await tx.get(leagueRef);
      if (!snap.exists()) return null;
      const data = snap.data();

      if (data.matchesMap && data.matchesMap[matchId]) {
        const updated = applyManualLockToMatch(data.matchesMap[matchId], action, scope);
        tx.update(leagueRef, {
          [`matchesMap.${matchId}`]: updated,
          updatedAt: serverTimestamp(),
        });
        return updated;
      }

      const list = data.matches || [];
      const updatedList = list.map((m) =>
        m.matchId === matchId ? applyManualLockToMatch(m, action, scope) : m
      );
      const { matchesMap, matchOrder } = buildMatchesMapPayload(updatedList);
      tx.update(leagueRef, {
        matchesMap,
        matchOrder,
        matches: updatedList,
        updatedAt: serverTimestamp(),
      });
      return updatedList.find((m) => m.matchId === matchId);
    });
  }

  const bracketRef = doc(db, 'tournaments', tournamentId, 'brackets', bracketDocId || structureId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(bracketRef);
    if (!snap.exists()) return null;
    const rounds = (snap.data().rounds || []).map((r) => ({
      ...r,
      matches: r.matches.map((m) => ({ ...m })),
    }));
    const target = rounds[roundIdx]?.matches?.[matchIdx];
    if (!target) return null;

    const updated = applyManualLockToMatch(target, action, scope);
    rounds[roundIdx].matches[matchIdx] = updated;
    tx.update(bracketRef, {
      rounds,
      updatedAt: serverTimestamp(),
    });
    return updated;
  });
};

export const bulkLockGroupMatchesTransaction = async ({
  db,
  tournamentId,
  structureId,
  groupId,
  action,
  scope,
}) => {
  if (!scope?.canManageExceptions) {
    throw new Error('운영자만 조 단위 일괄 잠금·해제를 실행할 수 있습니다.');
  }

  const leagueRef = doc(db, 'tournaments', tournamentId, 'team_leagues', structureId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(leagueRef);
    if (!snap.exists()) return 0;

    const data = snap.data();
    const list = extractLeagueMatches(data);
    let affected = 0;

    const updatedList = list.map((m) => {
      if (m.groupId !== groupId || m.isVoid) return m;
      if (action === 'lock_completed') {
        if (m.status === 'finished' && m.manualLockState !== 'locked') {
          affected += 1;
          return applyManualLockToMatch(m, 'lock', scope);
        }
        return m;
      }
      if (action === 'unlock_all') {
        affected += 1;
        return applyManualLockToMatch(m, 'unlock', scope);
      }
      return m;
    });

    const { matchesMap, matchOrder } = buildMatchesMapPayload(updatedList);
    tx.update(leagueRef, {
      matchesMap,
      matchOrder,
      matches: updatedList,
      updatedAt: serverTimestamp(),
    });
    return affected;
  });
};

// v9-1(details.selfScoreLockMinutes)과 v10-1(autoLockMinutes) 필드 동시 동기화
export const updateTournamentAutoLockMinutes = async (db, tournamentId, minutes) => {
  const num = Math.max(0, Number(minutes) || 0);
  await updateDoc(doc(db, 'tournaments', tournamentId), {
    autoLockMinutes: num,
    'details.selfScoreLockMinutes': num,
    updatedAt: Date.now(),
  });
};
