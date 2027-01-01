// src/team/dayOfExceptionUtils.js
// v12 공식 3자 이상 동률 미니리그 상대전적 + 산출 근거 리포트 + 기권 백업·복구 + 안전 Walk-in ID

import {
  createInitialTeamMatch,
  applyKnockoutMatchResult,
  isNextKnockoutRoundStarted,
  TEAM_MATCH_FORMATS,
  TEAM_SCORING_MODES,
  resolveTeamFormatMeta,
} from './teamDivisionUtils';

// 1. 예선 리그 기권 처리 (개인전·단체전 공용, all_void 시 기존 실제 점수 백업 보존)
export const applyLeagueWithdrawal = (matches = [], targetId, mode = 'remaining_walkover') => {
  return matches.map((m) => {
    const isA = m.teamAId === targetId;
    const isB = m.teamBId === targetId;
    if (!isA && !isB) return m;

    if (mode === 'remaining_walkover' && m.status === 'finished' && !m.isWalkover) {
      return m;
    }

    // 기존에 실제 진행된 경기였다면 복구 시 되살릴 수 있도록 원본 백업
    const hadRealScore =
      !m.isWalkover &&
      !m.isVoid &&
      (m.status === 'finished' || m.status === 'playing' || (m.teamScoreA || 0) > 0 || (m.teamScoreB || 0) > 0);
    const prevResultBackup =
      m.prevResultBackup ||
      (hadRealScore
        ? {
            status: m.status,
            winnerTeamId: m.winnerTeamId || null,
            teamScoreA: m.teamScoreA || 0,
            teamScoreB: m.teamScoreB || 0,
            subMatches: m.subMatches || [],
            firstScoredAt: m.firstScoredAt || null,
          }
        : null);

    if (mode === 'all_void') {
      return {
        ...m,
        prevResultBackup,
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
      prevResultBackup,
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

// 2. 기권 오기/지각 도착 시 원상 복구 (이전 실제 점수가 백업되어 있으면 복원 + 잠금 상태 초기화)
export const restoreLeagueWithdrawal = (matches = [], targetId) => {
  return matches.map((m) => {
    if (m.withdrawnId !== targetId) return m;

    if (m.prevResultBackup) {
      const bk = m.prevResultBackup;
      return {
        ...m,
        status: bk.status || 'pending',
        isWalkover: false,
        isVoid: false,
        withdrawnId: null,
        winnerTeamId: bk.winnerTeamId || null,
        teamScoreA: bk.teamScoreA || 0,
        teamScoreB: bk.teamScoreB || 0,
        subMatches: Array.isArray(bk.subMatches) ? bk.subMatches : m.subMatches,
        firstScoredAt: bk.firstScoredAt || null,
        manualLockState: null,
        prevResultBackup: null,
      };
    }

    return {
      ...m,
      status: 'pending',
      isWalkover: false,
      isVoid: false,
      withdrawnId: null,
      winnerTeamId: null,
      teamScoreA: 0,
      teamScoreB: 0,
      firstScoredAt: null,
      manualLockState: null,
      prevResultBackup: null,
      subMatches: (m.subMatches || []).map((sub) => ({
        ...sub,
        isSkipped: false,
      })),
    };
  });
};

// 3. 본선 토너먼트 기권 처리 (소속 검증 + 상대 TBD 대기 안전 처리 + 다음 라운드 진행 차단)
export const applyKnockoutWithdrawal = (rounds, roundIdx, matchIdx, withdrawnId, formatId) => {
  const targetMatch = rounds[roundIdx]?.matches?.[matchIdx];
  if (!targetMatch) return rounds;

  const isA = targetMatch.teamAId === withdrawnId;
  const isB = targetMatch.teamBId === withdrawnId;
  if (!isA && !isB) return rounds;

  if (isNextKnockoutRoundStarted(rounds, roundIdx, matchIdx)) {
    const err = new Error('이미 다음 라운드 경기가 진행되어 이전 라운드 기권 처리를 할 수 없습니다.');
    err.code = 'NEXT_ROUND_STARTED';
    throw err;
  }

  const winnerId = isA ? targetMatch.teamBId : targetMatch.teamAId;
  const winTarget = targetMatch.winTarget || 2;

  // 상대가 아직 TBD(미정)인 상태에서 한 팀이 기권한 경우:
  // finished로 조기 마감하지 않고 기권 표식(withdrawnId)만 남겨 상대 진출 시 자동 부전승 연결
  if (!winnerId) {
    const cloned = rounds.map((r) => ({
      ...r,
      matches: r.matches.map((m) => ({ ...m })),
    }));
    cloned[roundIdx].matches[matchIdx] = {
      ...targetMatch,
      status: 'pending',
      isWalkover: true,
      withdrawnId,
      winnerTeamId: null,
    };
    return cloned;
  }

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
      firstScoredAt: null,
      manualLockState: null,
      prevResultBackup: null,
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

// 5. [현장추가 2순위] 기존 예선 조에 추가 편입 (충돌 없는 maxSeq ID + 기권자 상대 subMatches isSkipped 보장)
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

  // 삭제·재추가 후에도 matchId가 절대 충돌하지 않도록 기존 최대 순번 + 1 계산
  const existingGroupMatches = leagueMatches.filter((m) => m.groupId === targetGroupId);
  let maxSeq = existingGroupMatches.length;
  existingGroupMatches.forEach((m) => {
    const hit = String(m.matchId || '').match(/_M(\d+)/);
    if (hit) {
      const n = parseInt(hit[1], 10);
      if (!Number.isNaN(n) && n > maxSeq) maxSeq = n;
    }
  });
  let nextSeq = maxSeq + 1;

  const addedMatches = existingEntries.map((opponent) => {
    const match = createInitialTeamMatch({
      matchId: `${targetGroupId}_M${nextSeq}_WALKIN`,
      stage: 'group',
      groupId: targetGroupId,
      teamA: opponent,
      teamB: { ...newEntry, teamName: newEntry.teamName || newEntry.name },
      formatId,
      teamConfig: structure?.teamConfig || null,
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
        subMatches: (match.subMatches || []).map((sub) => ({
          ...sub,
          isSkipped: true,
          winner: null,
          setScoreA: 0,
          setScoreB: 0,
        })),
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

  if (isNextKnockoutRoundStarted(rounds, 0, matchIdx)) {
    return { ok: false, error: '이미 2라운드 경기가 진행되어 해당 부전승 자리에 투입할 수 없습니다.' };
  }

  const nextMatchIdx = Math.floor(matchIdx / 2);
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

// =========================================================
// 7. 공식 탁구 규정 예선 순위표 계산 (2자 승자승 · 3자 이상 동률 팀 간 미니리그 우선)
//    + 산출 근거 팝업용 tieBreakInfo 첨부
// =========================================================
const safeRatio = (w, l) => (l === 0 ? (w > 0 ? 999 : 0) : w / l);
const fmtRatioText = (val) => (val >= 999 ? '∞' : Number(val || 0).toFixed(2));

export const calculateStandingsWithExceptions = (entries = [], groupMatches = [], teamConfig = null) => {
  const statsMap = {};
  entries.forEach((e) => {
    statsMap[e.id] = {
      teamId: e.id,
      teamName: e.teamName || e.name,
      withdrawn: !!e.withdrawn,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      walkoverLosses: 0,
      points: 0,
      matchesWon: 0,
      matchesLost: 0,
      setsWon: 0,
      setsLost: 0,
      tieBreakInfo: null,
    };
  });

  const validMatches = (groupMatches || []).filter((m) => m && m.status === 'finished' && !m.isVoid);
  const isPointsMode =
    teamConfig?.scoringMode === TEAM_SCORING_MODES.POINTS ||
    validMatches.some((m) => m.scoringMode === TEAM_SCORING_MODES.POINTS);

  validMatches.forEach((m) => {
    const a = statsMap[m.teamAId];
    const b = statsMap[m.teamBId];
    if (!a || !b) return;

    a.played += 1;
    b.played += 1;

    const aWon = m.winnerTeamId === m.teamAId;
    const bWon = m.winnerTeamId === m.teamBId;

    if (isPointsMode) {
      const mMeta = resolveTeamFormatMeta(m);
      const walkoverPts = Number(m.totalPossiblePoints || mMeta.totalPossiblePoints || m.winTarget || 2);
      if (aWon) {
        a.wins += 1;
        b.losses += 1;
        if (m.isWalkover && m.withdrawnId === m.teamBId) {
          b.walkoverLosses += 1;
          a.points += walkoverPts;
          b.points += 0;
        } else {
          a.points += Number(m.teamScoreA || 0);
          b.points += Number(m.teamScoreB || 0);
        }
      } else if (bWon) {
        b.wins += 1;
        a.losses += 1;
        if (m.isWalkover && m.withdrawnId === m.teamAId) {
          a.walkoverLosses += 1;
          b.points += walkoverPts;
          a.points += 0;
        } else {
          a.points += Number(m.teamScoreA || 0);
          b.points += Number(m.teamScoreB || 0);
        }
      } else {
        a.draws += 1;
        b.draws += 1;
        a.points += Number(m.teamScoreA || 0);
        b.points += Number(m.teamScoreB || 0);
      }
    } else {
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
      } else if (bWon) {
        b.wins += 1;
        b.points += 2;
        a.losses += 1;
        if (m.isWalkover && m.withdrawnId === m.teamAId) {
          a.walkoverLosses += 1;
          a.points += 0;
        } else {
          a.points += 1;
        }
      } else {
        a.draws += 1;
        b.draws += 1;
        a.points += 1;
        b.points += 1;
      }
    }

    a.matchesWon += Number(m.teamScoreA || 0);
    a.matchesLost += Number(m.teamScoreB || 0);
    b.matchesWon += Number(m.teamScoreB || 0);
    b.matchesLost += Number(m.teamScoreA || 0);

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

  const allStats = Object.values(statsMap).map((s) => ({
    ...s,
    matchRatio: safeRatio(s.matchesWon, s.matchesLost),
    setRatio: safeRatio(s.setsWon, s.setsLost),
  }));

  const activeTeams = allStats.filter((s) => !s.withdrawn);
  const withdrawnTeams = allStats.filter((s) => s.withdrawn);

  // 승점(points) 기준으로 동률 그룹 분할
  const pointBuckets = {};
  activeTeams.forEach((t) => {
    const k = String(t.points);
    if (!pointBuckets[k]) pointBuckets[k] = [];
    pointBuckets[k].push(t);
  });

  const sortedPoints = Object.keys(pointBuckets)
    .map(Number)
    .sort((a, b) => b - a);

  const rankedActive = [];

  sortedPoints.forEach((pt) => {
    const group = pointBuckets[String(pt)];

    if (group.length === 1) {
      rankedActive.push(group[0]);
      return;
    }

    // 2팀 동률: 승자승(H2H) 최우선
    if (group.length === 2) {
      const [tA, tB] = group;
      const h2h = validMatches.find(
        (m) =>
          (m.teamAId === tA.teamId && m.teamBId === tB.teamId) ||
          (m.teamAId === tB.teamId && m.teamBId === tA.teamId)
      );

      if (h2h && h2h.winnerTeamId) {
        const winner = h2h.winnerTeamId === tA.teamId ? tA : tB;
        const loser = winner === tA ? tB : tA;
        const winScore = h2h.winnerTeamId === h2h.teamAId ? h2h.teamScoreA : h2h.teamScoreB;
        const loseScore = h2h.winnerTeamId === h2h.teamAId ? h2h.teamScoreB : h2h.teamScoreA;

        winner.tieBreakInfo = {
          type: 'h2h',
          tiedPoints: pt,
          tiedTeamNames: [winner.teamName, loser.teamName],
          reasonText: `2팀 동률(승점 ${pt}) — 승자승 우위 (${loser.teamName} 상대 ${winScore}:${loseScore} 승)`,
          rows: [
            { teamName: winner.teamName, h2hResult: `승 (${winScore}:${loseScore})`, matchRatio: fmtRatioText(winner.matchRatio), setRatio: fmtRatioText(winner.setRatio) },
            { teamName: loser.teamName, h2hResult: `패 (${loseScore}:${winScore})`, matchRatio: fmtRatioText(loser.matchRatio), setRatio: fmtRatioText(loser.setRatio) },
          ],
        };
        loser.tieBreakInfo = {
          ...winner.tieBreakInfo,
          reasonText: `2팀 동률(승점 ${pt}) — 승자승 열위 (${winner.teamName} 상대 ${loseScore}:${winScore} 패)`,
        };

        rankedActive.push(winner, loser);
        return;
      }

      // 미경기 시 전체 매치득실률 -> 세트득실률
      group.sort((a, b) => {
        if (b.matchRatio !== a.matchRatio) return b.matchRatio - a.matchRatio;
        return b.setRatio - a.setRatio;
      });
      rankedActive.push(...group);
      return;
    }

    // 3팀 이상 동률: 공식 탁구 규정 — 동률 팀들 간의 맞대결(미니리그) 매치득실률 -> 세트득실률 우선!
    const tiedIdSet = new Set(group.map((t) => t.teamId));
    const miniStats = {};
    group.forEach((t) => {
      miniStats[t.teamId] = {
        teamId: t.teamId,
        teamName: t.teamName,
        subWins: 0,
        subLosses: 0,
        subMatchesWon: 0,
        subMatchesLost: 0,
        subSetsWon: 0,
        subSetsLost: 0,
      };
    });

    const miniMatches = validMatches.filter(
      (m) => tiedIdSet.has(m.teamAId) && tiedIdSet.has(m.teamBId)
    );

    miniMatches.forEach((m) => {
      const ma = miniStats[m.teamAId];
      const mb = miniStats[m.teamBId];
      if (!ma || !mb) return;

      if (m.winnerTeamId === m.teamAId) {
        ma.subWins += 1;
        mb.subLosses += 1;
      } else if (m.winnerTeamId === m.teamBId) {
        mb.subWins += 1;
        ma.subLosses += 1;
      }

      ma.subMatchesWon += Number(m.teamScoreA || 0);
      ma.subMatchesLost += Number(m.teamScoreB || 0);
      mb.subMatchesWon += Number(m.teamScoreB || 0);
      mb.subMatchesLost += Number(m.teamScoreA || 0);

      if (!m.isWalkover) {
        (m.subMatches || []).forEach((sub) => {
          if (!sub.isSkipped) {
            ma.subSetsWon += Number(sub.setScoreA || 0);
            ma.subSetsLost += Number(sub.setScoreB || 0);
            mb.subSetsWon += Number(sub.setScoreB || 0);
            mb.subSetsLost += Number(sub.setScoreA || 0);
          }
        });
      }
    });

    Object.values(miniStats).forEach((ms) => {
      ms.subMatchRatio = safeRatio(ms.subMatchesWon, ms.subMatchesLost);
      ms.subSetRatio = safeRatio(ms.subSetsWon, ms.subSetsLost);
    });

    group.sort((a, b) => {
      const ma = miniStats[a.teamId];
      const mb = miniStats[b.teamId];
      if (mb.subMatchRatio !== ma.subMatchRatio) return mb.subMatchRatio - ma.subMatchRatio;
      if (mb.subSetRatio !== ma.subSetRatio) return mb.subSetRatio - ma.subSetRatio;
      if (b.matchRatio !== a.matchRatio) return b.matchRatio - a.matchRatio;
      if (b.setRatio !== a.setRatio) return b.setRatio - a.setRatio;
      return String(a.teamName || '').localeCompare(String(b.teamName || ''), 'ko');
    });

    const summaryRows = group.map((t) => {
      const ms = miniStats[t.teamId];
      return {
        teamId: t.teamId,
        teamName: t.teamName,
        subRecord: `${ms.subWins}승 ${ms.subLosses}패`,
        subMatchDetail: `${ms.subMatchesWon}:${ms.subMatchesLost} (${fmtRatioText(ms.subMatchRatio)})`,
        subSetDetail: `${ms.subSetsWon}:${ms.subSetsLost} (${fmtRatioText(ms.subSetRatio)})`,
        overallMatchRatio: fmtRatioText(t.matchRatio),
        overallSetRatio: fmtRatioText(t.setRatio),
      };
    });

    const hasPlayedAnyInBucket = group.some((t) => Number(t.played || 0) > 0);
    const tiedNames = group.map((t) => t.teamName);
    group.forEach((t) => {
      const ms = miniStats[t.teamId];
      t.subMatchRatio = ms.subMatchRatio;
      t.subSetRatio = ms.subSetRatio;
      if (hasPlayedAnyInBucket) {
        t.tieBreakInfo = {
          type: 'multi_mini_league',
          tiedPoints: pt,
          tiedTeamNames: tiedNames,
          reasonText: `${group.length}팀 동률(승점 ${pt}) — 동률 팀 간 상대 매치득실률(${ms.subMatchesWon}/${ms.subMatchesLost}=${fmtRatioText(ms.subMatchRatio)}) → 상대 세트득실률(${ms.subSetsWon}/${ms.subSetsLost}=${fmtRatioText(ms.subSetRatio)}) 기준`,
          rows: summaryRows,
        };
      }
    });

    rankedActive.push(...group);
  });

  // 기권 팀은 항상 최하위 정렬
  withdrawnTeams.sort((a, b) => b.points - a.points);

  return [...rankedActive, ...withdrawnTeams].map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
};

// 동률 순위 산출 근거 팝업용 요약 리포트 생성기
export const buildStandingsTieBreakReport = (entries = [], groupMatches = [], teamConfig = null) => {
  const ranked = calculateStandingsWithExceptions(entries, groupMatches, teamConfig);
  const groups = [];
  const seenKeys = new Set();

  ranked.forEach((row) => {
    if (!row.tieBreakInfo) return;
    const key = `${row.tieBreakInfo.type}::${row.tieBreakInfo.tiedPoints}::${row.tieBreakInfo.tiedTeamNames.join('|')}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    groups.push({
      key,
      type: row.tieBreakInfo.type,
      tiedPoints: row.tieBreakInfo.tiedPoints,
      tiedTeamNames: row.tieBreakInfo.tiedTeamNames,
      rows: row.tieBreakInfo.rows || [],
    });
  });

  return { ranked, tieGroups: groups };
};
