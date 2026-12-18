// src/team/dayOfExceptionUtils.js
import {
  createInitialTeamMatch,
  applyKnockoutMatchResult,
  TEAM_MATCH_FORMATS,
} from './teamDivisionUtils';

// 1. 예선 리그 기권 처리 (개인전·단체전 공용)
export const applyLeagueWithdrawal = (matches = [], targetId, mode = 'remaining_walkover') => {
  return matches.map((m) => {
    const isA = m.teamAId === targetId;
    const isB = m.teamBId === targetId;
    if (!isA && !isB) return m;

    if (mode === 'remaining_walkover' && m.status === 'finished' && !m.isWalkover) {
      return m;
    }

    if (mode === 'all_void') {
      return {
        ...m,
        status: 'cancelled',
        isVoid: true,
        isWalkover: false,
        withdrawnId: targetId,
        winnerTeamId: null,
        teamScoreA: 0,
        teamScoreB: 0,
      };
    }

    const winnerId = isA ? m.teamBId : m.teamAId;
    const winTarget = m.winTarget || 2;
    return {
      ...m,
      status: 'finished',
      isWalkover: true,
      isVoid: false,
      withdrawnId: targetId,
      winnerTeamId: winnerId,
      teamScoreA: isA ? 0 : winTarget,
      teamScoreB: isB ? 0 : winTarget,
      subMatches: (m.subMatches || []).map((sub) => ({
        ...sub,
        isSkipped: true,
        winner: null,
        setScoreA: 0,
        setScoreB: 0,
      })),
    };
  });
};

// 2. 기권 오기/지각 도착 시 원상 복구
export const restoreLeagueWithdrawal = (matches = [], targetId) => {
  return matches.map((m) => {
    if (m.withdrawnId !== targetId) return m;
    return {
      ...m,
      status: 'pending',
      isWalkover: false,
      isVoid: false,
      withdrawnId: null,
      winnerTeamId: null,
      teamScoreA: 0,
      teamScoreB: 0,
      subMatches: (m.subMatches || []).map((sub) => ({
        ...sub,
        isSkipped: false,
      })),
    };
  });
};

// 3. 본선 토너먼트 기권 처리 (상대 자동 부전승 진출)
export const applyKnockoutWithdrawal = (rounds, roundIdx, matchIdx, withdrawnId, formatId) => {
  const targetMatch = rounds[roundIdx]?.matches[matchIdx];
  if (!targetMatch) return rounds;

  const isA = targetMatch.teamAId === withdrawnId;
  const winnerId = isA ? targetMatch.teamBId : targetMatch.teamAId;
  const winTarget = targetMatch.winTarget || 2;

  const walkoverMatch = {
    ...targetMatch,
    status: 'finished',
    isWalkover: true,
    withdrawnId,
    winnerTeamId: winnerId,
    teamScoreA: isA ? 0 : winTarget,
    teamScoreB: isA ? winTarget : 0,
    subMatches: (targetMatch.subMatches || []).map((sub) => ({
      ...sub,
      isSkipped: true,
    })),
  };

  return applyKnockoutMatchResult(rounds, roundIdx, matchIdx, walkoverMatch, formatId);
};

// 4. [현장추가 1순위] 미출전 기권자 자리에 1:1 대체 투입
export const substituteWithdrawnEntry = ({ groups, leagueMatches, oldId, newEntry }) => {
  const hasRealPlayedMatch = leagueMatches.some(
    (m) =>
      (m.teamAId === oldId || m.teamBId === oldId) &&
      m.status === 'finished' &&
      !m.isWalkover &&
      !m.isVoid
  );
  if (hasRealPlayedMatch) {
    return {
      ok: false,
      error: '이미 실제 경기를 치른 중도 기권자 자리는 1:1 대체할 수 없습니다. 조 추가 편입을 이용해 주세요.',
    };
  }

  const newName = newEntry.teamName || newEntry.name;

  const nextGroups = groups.map((g) => ({
    ...g,
    entries: (g.entries || []).map((e) =>
      e.id === oldId ? { ...newEntry, isWalkIn: true, replacedId: oldId } : e
    ),
  }));

  const nextMatches = leagueMatches.map((m) => {
    const isA = m.teamAId === oldId;
    const isB = m.teamBId === oldId;
    if (!isA && !isB) return m;

    return {
      ...m,
      teamAId: isA ? newEntry.id : m.teamAId,
      teamAName: isA ? newName : m.teamAName,
      teamBId: isB ? newEntry.id : m.teamBId,
      teamBName: isB ? newName : m.teamBName,
      status: 'pending',
      isWalkover: false,
      isVoid: false,
      withdrawnId: null,
      winnerTeamId: null,
      teamScoreA: 0,
      teamScoreB: 0,
      subMatches: (m.subMatches || []).map((sub) => ({
        ...sub,
        isSkipped: false,
        playersA: isA ? [] : sub.playersA,
        playersB: isB ? [] : sub.playersB,
        setScoreA: 0,
        setScoreB: 0,
        winner: null,
      })),
    };
  });

  return { ok: true, groups: nextGroups, leagueMatches: nextMatches };
};

// 5. [현장추가 2순위] 기존 예선 조에 추가 편입 (기존 매치 100% 보존, 신규 매치만 후미 추가)
export const appendWalkInToGroup = ({ groups, leagueMatches, targetGroupId, newEntry, structure }) => {
  const formatId = structure?.teamConfig?.formatId || 'BO3_SSS';
  const targetGroup = groups.find((g) => g.groupId === targetGroupId);
  if (!targetGroup) return { ok: false, error: '대상 조를 찾을 수 없습니다.' };

  const existingEntries = targetGroup.entries || [];
  const nextGroups = groups.map((g) =>
    g.groupId === targetGroupId
      ? { ...g, entries: [...existingEntries, { ...newEntry, isWalkIn: true }] }
      : g
  );

  const existingGroupMatches = leagueMatches.filter((m) => m.groupId === targetGroupId);
  let nextSeq = existingGroupMatches.length + 1;

  const addedMatches = existingEntries.map((opponent) => {
    const match = createInitialTeamMatch({
      matchId: `${targetGroupId}_M${nextSeq}_WALKIN`,
      stage: 'group',
      groupId: targetGroupId,
      teamA: opponent,
      teamB: { ...newEntry, teamName: newEntry.teamName || newEntry.name },
      formatId,
    });
    nextSeq += 1;

    if (opponent.withdrawn) {
      return {
        ...match,
        status: 'finished',
        isWalkover: true,
        withdrawnId: opponent.id,
        winnerTeamId: newEntry.id,
        teamScoreA: 0,
        teamScoreB: match.winTarget || 2,
      };
    }
    return match;
  });

  return {
    ok: true,
    groups: nextGroups,
    leagueMatches: [...leagueMatches, ...addedMatches],
    addedCount: addedMatches.length,
  };
};

// 6. [현장추가 3순위] 본선 1라운드 부전승(BYE) 빈 슬롯에 투입
export const fillKnockoutByeSlot = (rounds, matchIdx, newEntry, formatId) => {
  if (!rounds?.length) return { ok: false, error: '본선 대진표가 없습니다.' };
  const r1Match = rounds[0].matches[matchIdx];
  if (!r1Match || !r1Match.isBye) {
    return { ok: false, error: '부전승(BYE) 슬롯이 아닙니다.' };
  }

  const nextMatchIdx = Math.floor(matchIdx / 2);
  const r2Match = rounds[1]?.matches[nextMatchIdx];
  if (r2Match && r2Match.status !== 'pending') {
    return { ok: false, error: '이미 2라운드 경기가 진행되어 해당 부전승 자리에 투입할 수 없습니다.' };
  }

  const cloned = rounds.map((r) => ({
    ...r,
    matches: r.matches.map((m) => ({ ...m })),
  }));

  const newName = `${newEntry.teamName || newEntry.name} (현장)`;
  const emptyIsA = !r1Match.teamAId;
  const format = TEAM_MATCH_FORMATS[formatId] || TEAM_MATCH_FORMATS.BO3_SSS;

  cloned[0].matches[matchIdx] = createInitialTeamMatch({
    matchId: r1Match.matchId,
    stage: 'knockout',
    groupId: null,
    teamA: emptyIsA
      ? { id: newEntry.id, teamName: newName }
      : { id: r1Match.teamAId, teamName: r1Match.teamAName },
    teamB: !emptyIsA
      ? { id: newEntry.id, teamName: newName }
      : { id: r1Match.teamBId, teamName: r1Match.teamBName },
    formatId: format.id,
  });

  if (cloned[1]?.matches[nextMatchIdx]) {
    const side = matchIdx % 2 === 0 ? 'A' : 'B';
    if (side === 'A') {
      cloned[1].matches[nextMatchIdx].teamAId = null;
      cloned[1].matches[nextMatchIdx].teamAName = 'TBD';
    } else {
      cloned[1].matches[nextMatchIdx].teamBId = null;
      cloned[1].matches[nextMatchIdx].teamBName = 'TBD';
    }
  }

  return { ok: true, rounds: cloned };
};

// 7. 기권(0점 패배·무효 경기)을 반영한 예선 순위표 계산
export const calculateStandingsWithExceptions = (entries = [], groupMatches = []) => {
  const statsMap = {};
  entries.forEach((e) => {
    statsMap[e.id] = {
      teamId: e.id,
      teamName: e.teamName || e.name,
      withdrawn: !!e.withdrawn,
      played: 0,
      wins: 0,
      losses: 0,
      walkoverLosses: 0,
      points: 0,
      matchesWon: 0,
      matchesLost: 0,
      setsWon: 0,
      setsLost: 0,
    };
  });

  groupMatches
    .filter((m) => m.status === 'finished' && !m.isVoid)
    .forEach((m) => {
      const a = statsMap[m.teamAId];
      const b = statsMap[m.teamBId];
      if (!a || !b) return;

      a.played += 1;
      b.played += 1;

      const aWon = m.winnerTeamId === m.teamAId;
      if (aWon) {
        a.wins += 1;
        a.points += 2;
        b.losses += 1;
        if (m.isWalkover && m.withdrawnId === m.teamBId) {
          b.walkoverLosses += 1;
          b.points += 0;
        } else {
          b.points += 1;
        }
      } else if (m.winnerTeamId === m.teamBId) {
        b.wins += 1;
        b.points += 2;
        a.losses += 1;
        if (m.isWalkover && m.withdrawnId === m.teamAId) {
          a.walkoverLosses += 1;
          a.points += 0;
        } else {
          a.points += 1;
        }
      }

      a.matchesWon += m.teamScoreA;
      a.matchesLost += m.teamScoreB;
      b.matchesWon += m.teamScoreB;
      b.matchesLost += m.teamScoreA;

      if (!m.isWalkover) {
        (m.subMatches || []).forEach((sub) => {
          if (!sub.isSkipped) {
            a.setsWon += Number(sub.setScoreA || 0);
            a.setsLost += Number(sub.setScoreB || 0);
            b.setsWon += Number(sub.setScoreB || 0);
            b.setsLost += Number(sub.setScoreA || 0);
          }
        });
      }
    });

  const ratio = (w, l) => (l === 0 ? (w > 0 ? 999 : 0) : w / l);

  const list = Object.values(statsMap).map((s) => ({
    ...s,
    matchRatio: ratio(s.matchesWon, s.matchesLost),
    setRatio: ratio(s.setsWon, s.setsLost),
  }));

  list.sort((a, b) => {
    if (a.withdrawn !== b.withdrawn) return a.withdrawn ? 1 : -1;
    if (b.points !== a.points) return b.points - a.points;

    const samePointCount = list.filter((x) => !x.withdrawn && x.points === a.points).length;
    if (samePointCount === 2) {
      const h2h = groupMatches.find(
        (m) =>
          m.status === 'finished' &&
          !m.isVoid &&
          ((m.teamAId === a.teamId && m.teamBId === b.teamId) ||
            (m.teamAId === b.teamId && m.teamBId === a.teamId))
      );
      if (h2h) return h2h.winnerTeamId === a.teamId ? -1 : 1;
    }

    if (b.matchRatio !== a.matchRatio) return b.matchRatio - a.matchRatio;
    return b.setRatio - a.setRatio;
  });

  return list.map((item, idx) => ({ ...item, rank: idx + 1 }));
};
