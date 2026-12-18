// src/team/firestoreOptimizedUtils.js
// v10-1 동시 입력 덮어쓰기 방지(runTransaction + matchesMap 부분 업데이트) & v9-1 잠금 트랜잭션 이중 검증

import { doc, runTransaction, updateDoc, serverTimestamp } from 'firebase/firestore';
import { applyKnockoutMatchResult } from './teamDivisionUtils';
import {
  prepareMatchScoreSave,
  applyManualLockToMatch,
  DEFAULT_AUTO_LOCK_MINUTES,
} from './teamLockUtils';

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
    const nowMs = Date.now();

    if (data.matchesMap && data.matchesMap[matchId]) {
      const prevMatch = data.matchesMap[matchId];
      const finalMatch = prepareMatchScoreSave({
        prevMatch,
        nextMatch,
        scope,
        autoLockMinutes: serverLockMinutes,
        nowMs,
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

    const finalMatch = prepareMatchScoreSave({
      prevMatch,
      nextMatch,
      scope,
      autoLockMinutes: serverLockMinutes,
      nowMs,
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
  roundIdx,
  matchIdx,
  nextMatch,
  scope,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  formatId,
}) => {
  const tourneyRef = doc(db, 'tournaments', tournamentId);
  const bracketRef = doc(db, 'tournaments', tournamentId, 'brackets', structureId);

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

    const finalMatch = prepareMatchScoreSave({
      prevMatch,
      nextMatch,
      scope,
      autoLockMinutes: serverLockMinutes,
      nowMs: Date.now(),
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

  const bracketRef = doc(db, 'tournaments', tournamentId, 'brackets', structureId);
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
