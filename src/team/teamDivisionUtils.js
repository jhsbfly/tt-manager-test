// src/team/teamDivisionUtils.js

// 1. 부수 체계 (선수부 = 0, 1부 = 1, ... 15부 = 15)
export const MAX_GRADE = 15;

export const GRADES = [
  { value: 0, label: '선수부' },
  ...Array.from({ length: MAX_GRADE }, (_, i) => ({
    value: i + 1,
    label: `${i + 1}부`,
  })),
];

export const getGradeLabel = (value) => {
  if (value === null || value === undefined || value === '') return '';
  const found = GRADES.find((g) => g.value === Number(value));
  return found ? found.label : `${value}부`;
};

// 짧은 부수 표기 (선수부 -> 선, 6부 -> 6)
export const getShortGradeText = (value) => {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return num === 0 ? '선' : String(num);
};

// 대진표·매칭용 짧은 선수 표기: 박상일(6), 김태민(5+), 홍길동(선)
export const formatShortPlayerName = (name, grade, plusMinus = '') => {
  const clean = String(name || '').trim();
  if (!clean) return '';
  // 이미 '(6)' 또는 '(5+)' 또는 '(선)' 형태가 붙어 있으면 그대로 유지
  if (/\((선\+?\s*|\d+[+-]?)\)$/.test(clean)) return clean;
  const gTxt = getShortGradeText(grade);
  const pm = plusMinus === true ? '+' : String(plusMinus || '');
  return gTxt !== '' ? `${clean}(${gTxt}${pm})` : clean;
};

// 단체전 팀 표기: 팀이름(김태민5+, 박상일6, 신사임당6 · 합17부)
export const formatTeamWithMembers = (entry) => {
  if (!entry) return '';
  const tName = entry.teamName || entry.name || '팀';
  const members = Array.isArray(entry.members) ? entry.members : [];
  const memberStr = members
    .map((m) => {
      const rawName = String(m.name || '');
      const pure = String(m.realName || rawName)
        .replace(/\((선수부|선|\d+[+-]?부?|\d+부?[+-]?)\)\s*$/g, '')
        .trim();
      const gTxt = getShortGradeText(m.grade);
      const pm =
        m.gradePlus === true || m.plusMinus === '+' || rawName.includes('+') ? '+' : '';
      return `${pure}${gTxt}${pm}`;
    })
    .filter(Boolean)
    .join(', ');
  const sumTxt =
    entry.gradeSum !== null && entry.gradeSum !== undefined && entry.gradeSum !== ''
      ? `합${entry.gradeSum}부`
      : '';

  if (memberStr && sumTxt) return `${tName}(${memberStr} · ${sumTxt})`;
  if (memberStr) return `${tName}(${memberStr})`;
  if (sumTxt) return `${tName}(${sumTxt})`;
  return tName;
};

export const isGradeInRange = (gradeValue, minGrade, maxGrade) => {
  const v = Number(gradeValue);
  return v >= Number(minGrade) && v <= Number(maxGrade);
};

// 2. 성별 모드
export const GENDER_MODES = {
  SEPARATED: 'separated', // 남자부 / 여자부 분리
  MIXED: 'mixed',         // 남녀 통합(혼합)
};

export const DIVISION_GENDERS = [
  { value: 'male', label: '남자부' },
  { value: 'female', label: '여자부' },
  { value: 'mixed', label: '남녀통합' },
];

// 3. 진행 방식 (인원이 적을 때 풀리그로 즉시 전환 가능)
export const STAGE_MODES = {
  LEAGUE_KNOCKOUT: { id: 'league_knockout', label: '예선 리그 + 본선 토너먼트' },
  FULL_LEAGUE: { id: 'full_league', label: '단일 풀리그 (소수 인원 추천)' },
  KNOCKOUT_ONLY: { id: 'knockout_only', label: '바로 토너먼트' },
};

// 4. 단체전 경기 방식 (3전 2선승제 / 5전 3선승제)
export const TEAM_MATCH_FORMATS = {
  BO3_SSS: {
    id: 'BO3_SSS',
    label: '3전 2선승 (단-단-단)',
    winTarget: 2,
    slots: ['singles', 'singles', 'singles'],
  },
  BO3_SDS: {
    id: 'BO3_SDS',
    label: '3전 2선승 (단-복-단)',
    winTarget: 2,
    slots: ['singles', 'doubles', 'singles'],
  },
  BO3_SSD: {
    id: 'BO3_SSD',
    label: '3전 2선승 (단-단-복)',
    winTarget: 2,
    slots: ['singles', 'singles', 'doubles'],
  },
  BO5_SSDSS: {
    id: 'BO5_SSDSS',
    label: '5전 3선승 (단-단-복-단-단)',
    winTarget: 3,
    slots: ['singles', 'singles', 'doubles', 'singles', 'singles'],
  },
  BO5_SSSSS: {
    id: 'BO5_SSSSS',
    label: '5전 3선승 (5단식)',
    winTarget: 3,
    slots: ['singles', 'singles', 'singles', 'singles', 'singles'],
  },
  BO5_SDSDS: {
    id: 'BO5_SDSDS',
    label: '5전 3선승 (단-복-단-복-단)',
    winTarget: 3,
    slots: ['singles', 'doubles', 'singles', 'doubles', 'singles'],
  },
};

// 5. 부서 자동 매칭 (참가자 성별·부수 기준)
export const getEligibleDivisions = (divisions, eventType, playerGender, playerGrade) => {
  return (divisions || []).filter((div) => {
    if (div.eventType !== eventType) return false;
    const genderOk = div.gender === 'mixed' || div.gender === playerGender;
    const gradeOk = isGradeInRange(playerGrade, div.minGrade, div.maxGrade);
    return genderOk && gradeOk;
  });
};

// 6. 단체전 팀 구성 및 부수 합산 제한 검증
export const validateTeamEntry = (members, division) => {
  const errors = [];
  const cfg = division?.teamConfig || {};
  const minPlayers = cfg.minPlayers || 3;
  const maxPlayers = cfg.maxPlayers || 4;

  if (members.length < minPlayers || members.length > maxPlayers) {
    errors.push(`팀 인원은 ${minPlayers}~${maxPlayers}명이어야 합니다. (현재 ${members.length}명)`);
  }

  members.forEach((m, idx) => {
    const nameLabel = m.name?.trim() || `${idx + 1}번 선수`;
    if (division?.gender && division.gender !== 'mixed' && m.gender !== division.gender) {
      const reqLabel = division.gender === 'male' ? '남자' : '여자';
      errors.push(`${nameLabel}: ${reqLabel}부 출전 조건과 맞지 않습니다.`);
    }
    if (division && !isGradeInRange(m.grade, division.minGrade, division.maxGrade)) {
      errors.push(
        `${nameLabel}(${getGradeLabel(m.grade)}): 허용 부수(${getGradeLabel(division.minGrade)}~${getGradeLabel(division.maxGrade)}) 범위 밖입니다.`
      );
    }
  });

  const sortedGrades = members
    .map((m) => Number(m.grade))
    .sort((a, b) => a - b);

  const sumConfig = cfg.gradeSumLimit || { enabled: false };
  const targetGrades =
    sumConfig.calcMode === 'top3' && sortedGrades.length >= 3
      ? sortedGrades.slice(0, 3)
      : sortedGrades;

  const gradeSum = targetGrades.reduce((acc, cur) => acc + cur, 0);

  if (sumConfig.enabled && members.length >= minPlayers) {
    if (sumConfig.minSum !== null && sumConfig.minSum !== '' && gradeSum < Number(sumConfig.minSum)) {
      errors.push(
        `팀 부수 합산(${gradeSum}부)이 최소 기준(${sumConfig.minSum}부 이상)보다 낮습니다.`
      );
    }
    if (sumConfig.maxSum !== null && sumConfig.maxSum !== '' && gradeSum > Number(sumConfig.maxSum)) {
      errors.push(
        `팀 부수 합산(${gradeSum}부)이 최대 기준(${sumConfig.maxSum}부 이하)을 초과합니다.`
      );
    }
  }

  return {
    isValid: errors.length === 0,
    gradeSum,
    calcMode: sumConfig.calcMode || 'top3',
    errors,
  };
};

// 7. 단체전 빈 매치(세부 경기 슬롯) 생성
export const createInitialTeamMatch = ({ matchId, stage, groupId = null, teamA, teamB, formatId }) => {
  const format = TEAM_MATCH_FORMATS[formatId] || TEAM_MATCH_FORMATS.BO3_SSS;
  return {
    matchId,
    stage,
    groupId,
    formatId: format.id,
    winTarget: format.winTarget,
    teamAId: teamA?.id || null,
    teamAName: teamA?.teamName || teamA?.name || 'TBD',
    teamBId: teamB?.id || null,
    teamBName: teamB?.teamName || teamB?.name || 'TBD',
    teamScoreA: 0,
    teamScoreB: 0,
    winnerTeamId: null,
    status: 'pending',
    subMatches: format.slots.map((type, idx) => ({
      order: idx + 1,
      type,
      playersA: [],
      playersB: [],
      setScoreA: 0,
      setScoreB: 0,
      winner: null,
      isSkipped: false,
    })),
  };
};

// 8. 단체전 세부 경기 결과 -> 팀 스코어 자동 집계 & 조기 종료 처리
export const evaluateTeamMatch = (match, stopOnDecided = true) => {
  const winTarget = match.winTarget || 2;
  let scoreA = 0;
  let scoreB = 0;
  let decided = false;

  const updatedSubMatches = (match.subMatches || []).map((sub) => {
    if (decided && stopOnDecided) {
      return { ...sub, isSkipped: true, winner: null, setScoreA: 0, setScoreB: 0 };
    }

    let winner = null;
    if (sub.setScoreA > sub.setScoreB && sub.setScoreA > 0) winner = 'A';
    else if (sub.setScoreB > sub.setScoreA && sub.setScoreB > 0) winner = 'B';

    if (winner === 'A') scoreA += 1;
    if (winner === 'B') scoreB += 1;

    if (scoreA >= winTarget || scoreB >= winTarget) {
      decided = true;
    }

    return { ...sub, winner, isSkipped: false };
  });

  const winnerTeamId =
    scoreA >= winTarget
      ? match.teamAId
      : scoreB >= winTarget
      ? match.teamBId
      : null;

  const status = winnerTeamId
    ? 'finished'
    : scoreA > 0 || scoreB > 0
    ? 'playing'
    : 'pending';

  return {
    ...match,
    subMatches: updatedSubMatches,
    teamScoreA: scoreA,
    teamScoreB: scoreB,
    winnerTeamId,
    status,
  };
};

// 9. 대회 개설 부서 + 실제 신청자 수로 초기 경기 구조 자동 생성
// (v10-2: 신청자가 0명이어도 기본 활성화하여 부서 구조 개설 및 공용 DB 직접 매칭 가능)
export const buildInitialStructures = (divisions = [], indEntries = [], teamEntries = []) => {
  return divisions.map((div) => {
    const entries =
      div.eventType === 'team'
        ? teamEntries.filter((e) => e.divisionId === div.id && e.status !== 'rejected')
        : indEntries.filter((e) => e.divisionId === div.id && e.status !== 'rejected');

    const count = entries.length;
    const isSmall = count > 0 && count <= 5;
    const recommendedGroups =
      count === 0 ? 2 : isSmall ? 1 : Math.max(1, Math.round(count / 3));

    return {
      structureId: `str_${div.id}`,
      sourceDivisionIds: [div.id],
      name: div.name,
      eventType: div.eventType,
      gender: div.gender,
      minGrade: div.minGrade,
      maxGrade: div.maxGrade,
      stageMode: isSmall ? 'full_league' : 'league_knockout',
      groupCount: recommendedGroups,
      advancePerGroup: isSmall ? 0 : 2,
      teamConfig: div.teamConfig || null,
      isActive: true,
    };
  });
};

// 10. 소수 인원 부서 병합 (같은 종목끼리 2개 이상 묶기)
export const mergeStructures = (structures, selectedIds, mergedName) => {
  const targets = structures.filter((s) => selectedIds.includes(s.structureId));
  if (targets.length < 2) return structures;

  const base = targets[0];
  const allSourceIds = targets.flatMap((t) => t.sourceDivisionIds);
  const allGenders = new Set(targets.map((t) => t.gender));

  const merged = {
    structureId: `str_merged_${Date.now()}`,
    sourceDivisionIds: allSourceIds,
    name: mergedName || targets.map((t) => t.name).join(' + '),
    eventType: base.eventType,
    gender: allGenders.size > 1 ? 'mixed' : base.gender,
    minGrade: Math.min(...targets.map((t) => Number(t.minGrade))),
    maxGrade: Math.max(...targets.map((t) => Number(t.maxGrade))),
    stageMode: 'league_knockout',
    groupCount: Math.max(1, targets.reduce((acc, t) => acc + t.groupCount, 0)),
    advancePerGroup: 2,
    teamConfig: base.teamConfig,
    isActive: true,
  };

  return [
    ...structures.filter((s) => !selectedIds.includes(s.structureId)),
    merged,
  ];
};

// 11. 구조화된 조(groupCount)에 신청자 자동 매칭 (부수 스네이크 + 동일 클럽 충돌 최소화)
export const autoMatchEntriesToGroups = (entries, structure) => {
  const groupCount = structure.stageMode === 'full_league' ? 1 : Math.max(1, structure.groupCount);

  const groups = Array.from({ length: groupCount }, (_, i) => ({
    groupId: `G${i + 1}`,
    groupName: groupCount === 1 ? '풀리그' : `${i + 1}조`,
    entries: [],
  }));

  if (entries.length === 0) return groups;

  const sorted = [...entries].sort((a, b) => {
    const scoreA = structure.eventType === 'team' ? (a.gradeSum ?? 99) : (a.grade ?? 99);
    const scoreB = structure.eventType === 'team' ? (b.gradeSum ?? 99) : (b.grade ?? 99);
    if (scoreA !== scoreB) return scoreA - scoreB;
    return (a.clubName || '').localeCompare(b.clubName || '');
  });

  sorted.forEach((entry, idx) => {
    const round = Math.floor(idx / groupCount);
    const pos = idx % groupCount;
    const defaultIdx = round % 2 === 0 ? pos : groupCount - 1 - pos;

    const minLen = Math.min(...groups.map((g) => g.entries.length));
    const candidates = groups
      .map((g, i) => ({ g, i }))
      .filter(({ g }) => g.entries.length === minLen);

    const noSameClub = candidates.find(
      ({ g }) =>
        !entry.clubName ||
        !g.entries.some((e) => e.clubName && e.clubName === entry.clubName)
    );

    const pickedIdx =
      candidates.some((c) => c.i === defaultIdx) &&
      (!entry.clubName ||
        !groups[defaultIdx].entries.some((e) => e.clubName === entry.clubName))
        ? defaultIdx
        : noSameClub
        ? noSameClub.i
        : candidates[0].i;

    groups[pickedIdx].entries.push(entry);
  });

  return groups;
};

// 12. 조별 예선 라운드로빈(리그전) 매치 일괄 생성
export const generateTeamLeagueMatches = (groups = [], structure) => {
  const formatId = structure?.teamConfig?.formatId || 'BO3_SSS';
  const matches = [];

  groups.forEach((group) => {
    const entries = group.entries || [];
    let seq = 1;
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        matches.push(
          createInitialTeamMatch({
            matchId: `${group.groupId}_M${seq}`,
            stage: 'group',
            groupId: group.groupId,
            teamA: entries[i],
            teamB: entries[j],
            formatId,
          })
        );
        seq += 1;
      }
    }
  });

  return matches;
};

// 내부 도우미: 표준 토너먼트 시드 배열 생성
const buildStandardSeedOrder = (bracketSize) => {
  let order = [1, 2];
  while (order.length < bracketSize) {
    const nextSize = order.length * 2;
    const nextOrder = [];
    order.forEach((seed) => {
      nextOrder.push(seed);
      nextOrder.push(nextSize + 1 - seed);
    });
    order = nextOrder;
  }
  return order;
};

const getRoundLabel = (matchCount) => {
  if (matchCount === 1) return '결승';
  if (matchCount === 2) return '4강 (준결승)';
  return `${matchCount * 2}강`;
};

// 13. 조 1·2위 본선 토너먼트 대진표 생성 (동일 조 반대편 배치 + 부전승 자동 진출)
export const generateTeamKnockoutBracket = (advancingTeams = [], structure) => {
  const totalTeams = advancingTeams.length;
  if (totalTeams < 2) return [];

  const formatId = structure?.teamConfig?.formatId || 'BO3_SSS';

  let bracketSize = 2;
  while (bracketSize < totalTeams) bracketSize *= 2;

  const seedOrder = buildStandardSeedOrder(bracketSize);
  const slots = Array(bracketSize).fill(null);

  const sortByRecord = (a, b) => {
    if ((b.points || 0) !== (a.points || 0)) return (b.points || 0) - (a.points || 0);
    if ((b.matchRatio || 0) !== (a.matchRatio || 0)) return (b.matchRatio || 0) - (a.matchRatio || 0);
    return (b.setRatio || 0) - (a.setRatio || 0);
  };

  const firsts = advancingTeams.filter((t) => t.groupRank === 1).sort(sortByRecord);
  const others = advancingTeams.filter((t) => t.groupRank !== 1).sort(sortByRecord);

  const firstHalfByGroup = {};
  const firstSeedIndices = seedOrder
    .map((seed, idx) => ({ seed, idx }))
    .filter((item) => item.seed <= firsts.length)
    .sort((a, b) => a.seed - b.seed);

  firsts.forEach((team, i) => {
    const slotIdx = firstSeedIndices[i].idx;
    slots[slotIdx] = team;
    firstHalfByGroup[team.groupId] = slotIdx < bracketSize / 2 ? 'top' : 'bottom';
  });

  const openIndices = seedOrder
    .map((seed, idx) => ({ seed, idx }))
    .filter((item) => slots[item.idx] === null && item.seed <= totalTeams)
    .sort((a, b) => a.seed - b.seed)
    .map((item) => item.idx);

  const usedIndices = new Set();
  others.forEach((team) => {
    const sameGroupHalf = firstHalfByGroup[team.groupId];
    const targetHalf = sameGroupHalf === 'top' ? 'bottom' : 'top';

    let pickedIdx = openIndices.find((idx) => {
      if (usedIndices.has(idx)) return false;
      const half = idx < bracketSize / 2 ? 'top' : 'bottom';
      return half === targetHalf;
    });

    if (pickedIdx === undefined) {
      pickedIdx = openIndices.find((idx) => {
        if (usedIndices.has(idx)) return false;
        const pairIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
        return slots[pairIdx]?.groupId !== team.groupId;
      });
    }

    if (pickedIdx === undefined) {
      pickedIdx = openIndices.find((idx) => !usedIndices.has(idx));
    }

    if (pickedIdx !== undefined) {
      slots[pickedIdx] = team;
      usedIndices.add(pickedIdx);
    }
  });

  const rounds = [];
  let matchCount = bracketSize / 2;
  let roundNum = 1;

  while (matchCount >= 1) {
    const roundMatches = [];
    for (let m = 0; m < matchCount; m += 1) {
      const teamA = roundNum === 1 ? slots[m * 2] : null;
      const teamB = roundNum === 1 ? slots[m * 2 + 1] : null;

      const baseMatch = createInitialTeamMatch({
        matchId: `KO_R${roundNum}_M${m + 1}`,
        stage: 'knockout',
        groupId: null,
        teamA: teamA ? { id: teamA.teamId, teamName: `${teamA.teamName} (${teamA.groupLabel})` } : null,
        teamB: teamB ? { id: teamB.teamId, teamName: `${teamB.teamName} (${teamB.groupLabel})` } : null,
        formatId,
      });

      const isBye = roundNum === 1 && ((teamA && !teamB) || (!teamA && teamB));
      if (isBye) {
        const winner = teamA || teamB;
        baseMatch.isBye = true;
        baseMatch.status = 'finished';
        baseMatch.winnerTeamId = winner.teamId;
        baseMatch.teamAName = teamA ? `${teamA.teamName} (${teamA.groupLabel})` : '부전승(BYE)';
        baseMatch.teamBName = teamB ? `${teamB.teamName} (${teamB.groupLabel})` : '부전승(BYE)';
      }

      roundMatches.push(baseMatch);
    }

    rounds.push({
      roundIndex: roundNum - 1,
      roundName: getRoundLabel(matchCount),
      matches: roundMatches,
    });

    matchCount /= 2;
    roundNum += 1;
  }

  if (rounds.length > 1) {
    rounds[0].matches.forEach((m, idx) => {
      if (m.isBye && m.winnerTeamId) {
        const nextIdx = Math.floor(idx / 2);
        const side = idx % 2 === 0 ? 'A' : 'B';
        const winnerName = m.winnerTeamId === m.teamAId ? m.teamAName : m.teamBName;
        const target = rounds[1].matches[nextIdx];
        if (side === 'A') {
          target.teamAId = m.winnerTeamId;
          target.teamAName = winnerName;
        } else {
          target.teamBId = m.winnerTeamId;
          target.teamBName = winnerName;
        }
      }
    });
  }

  return rounds;
};

// 14. 본선 경기 결과 저장 시 다음 라운드 자동 진출 처리
export const applyKnockoutMatchResult = (rounds, roundIndex, matchIndex, savedMatch, formatId) => {
  const cloned = rounds.map((r) => ({
    ...r,
    matches: r.matches.map((m) => ({ ...m })),
  }));

  cloned[roundIndex].matches[matchIndex] = savedMatch;

  if (roundIndex + 1 < cloned.length) {
    const nextMatchIdx = Math.floor(matchIndex / 2);
    const side = matchIndex % 2 === 0 ? 'A' : 'B';
    const nextMatch = cloned[roundIndex + 1].matches[nextMatchIdx];

    const winnerId = savedMatch.winnerTeamId || null;
    const winnerName = winnerId
      ? winnerId === savedMatch.teamAId
        ? savedMatch.teamAName
        : savedMatch.teamBName
      : 'TBD';

    const prevId = side === 'A' ? nextMatch.teamAId : nextMatch.teamBId;

    if (prevId !== winnerId) {
      const resetMatch = createInitialTeamMatch({
        matchId: nextMatch.matchId,
        stage: 'knockout',
        groupId: null,
        teamA:
          side === 'A'
            ? winnerId
              ? { id: winnerId, teamName: winnerName }
              : null
            : nextMatch.teamAId
            ? { id: nextMatch.teamAId, teamName: nextMatch.teamAName }
            : null,
        teamB:
          side === 'B'
            ? winnerId
              ? { id: winnerId, teamName: winnerName }
              : null
            : nextMatch.teamBId
            ? { id: nextMatch.teamBId, teamName: nextMatch.teamBName }
            : null,
        formatId: formatId || nextMatch.formatId,
      });
      cloned[roundIndex + 1].matches[nextMatchIdx] = resetMatch;
    }
  }

  return cloned;
};
