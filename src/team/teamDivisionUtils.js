// src/team/teamDivisionUtils.js
// v12 정수 부수 엄격 검증(소수점 입력 차단 + +/- 지원) · 단체전 2면 진행 점수 보존 · 본선 다음 라운드 진행 시 수정 차단

import { parseStrictPublicGrade, hasDecimalGradeError } from '../../appUtils';

// 1. 부수 체계 (선수부 = 0, 1부 = 1, ... 15부 = 15)
export const MAX_GRADE = 15;

export const GRADES = [
  { value: 0, label: '선수부' },
  ...Array.from({ length: MAX_GRADE }, (_, i) => ({
    value: i + 1,
    label: `${i + 1}부`,
  })),
];

export const getGradeLabel = (value, plusMinus = '') => {
  if (value === null || value === undefined || value === '') return '';
  const pm = plusMinus === true ? '+' : (plusMinus === '+' || plusMinus === '-' ? plusMinus : '');
  const found = GRADES.find((g) => g.value === Number(value));
  if (found) {
    return found.value === 0 ? `선수부${pm}` : `${found.value}${pm}부`;
  }
  return `${value}${pm}부`;
};

// 짧은 부수 표기 (선수부 -> 선, 6부 -> 6)
export const getShortGradeText = (value) => {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  if (Number.isNaN(num) || !Number.isInteger(num)) return '';
  return num === 0 ? '선' : String(num);
};

// 대진표·매칭용 짧은 선수 표기: 홍길동(6), 김철수(5+), 이영희(7-), 이순신(선)
export const formatShortPlayerName = (name, grade, plusMinus = '') => {
  const clean = String(name || '').trim();
  if (!clean) return '';
  // 이미 '(6)', '(5+)', '(7-)', '(선)', '(6·해오름)' 형태가 붙어 있으면 그대로 유지
  if (/\((?:선|\d{1,2})[+-]?(?:·[^)]+)?\)$/.test(clean)) return clean;
  const gTxt = getShortGradeText(grade);
  const pm = plusMinus === true ? '+' : (plusMinus === '+' || plusMinus === '-' ? plusMinus : '');
  return gTxt !== '' ? `${clean}(${gTxt}${pm})` : clean;
};

// 단체전 팀 표기: 팀이름(홍길동5+, 김철수6, 이영희6- · 합17부)
export const formatTeamWithMembers = (entry) => {
  if (!entry) return '';
  const tName = entry.teamName || entry.name || '팀';
  const members = Array.isArray(entry.members) ? entry.members : [];
  const memberStr = members
    .map((m) => {
      const rawName = String(m.name || '');
      const pure = String(m.realName || rawName)
        .replace(/\((?:선수부|선|\d{1,2})[+-]?부?[+-]?(?:·[^)]+)?\)\s*$/g, '')
        .trim();
      const gTxt = getShortGradeText(m.grade);
      const pm =
        m.plusMinus === '+' || m.plusMinus === '-'
          ? m.plusMinus
          : m.gradePlus === true || rawName.includes('+')
          ? '+'
          : rawName.includes('-')
          ? '-'
          : '';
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

// 엄격한 공개 부수 파싱 (빈값·소수점 차단, 정수 0~15 및 '5+'/'5-'/'선수부' 허용)
export const parseGradeNumericValue = (gradeValue) => {
  if (gradeValue === null || gradeValue === undefined || gradeValue === '') return null;
  if (typeof gradeValue === 'number') {
    if (!Number.isFinite(gradeValue) || !Number.isInteger(gradeValue)) return null;
    return gradeValue >= 0 && gradeValue <= MAX_GRADE ? gradeValue : null;
  }
  const parsed = parseStrictPublicGrade(String(gradeValue), { required: true });
  return parsed.ok ? parsed.grade : null;
};

export const isGradeInRange = (gradeValue, minGrade, maxGrade) => {
  const v = parseGradeNumericValue(gradeValue);
  if (v === null) return false;
  const minV = Number(minGrade);
  const maxV = Number(maxGrade);
  if (Number.isNaN(minV) || Number.isNaN(maxV)) return false;
  return v >= minV && v <= maxV;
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
    label: '3전 2선승 (단-복-단 · 2인 가능)',
    winTarget: 2,
    slots: ['singles', 'doubles', 'singles'],
  },
  BO3_SSD: {
    id: 'BO3_SSD',
    label: '3전 2선승 (단-단-복 · 2인 가능)',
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

// 4-B. 단체전 집계 방식 (승패제 / 승점제) 및 커스텀 경기 구성(몇단 몇복 · 순서 · 단/복 차등 배점) 유틸
export const TEAM_SCORING_MODES = {
  WIN_LOSS: 'win_loss', // 승패제 (단식·복식 모두 1승 동일)
  POINTS: 'points',     // 승점제 (단식·복식 각각 지정 승점 배점)
};

export const formatSlotsShortText = (slots = []) =>
  (slots || []).map((t) => (t === 'doubles' ? '복' : '단')).join('-');

export const matchPresetFormatId = (slots = []) => {
  const key = (slots || []).join(',');
  const found = Object.values(TEAM_MATCH_FORMATS).find((f) => f.slots.join(',') === key);
  return found ? found.id : 'CUSTOM';
};

export const buildSlotsFromCounts = (singlesCount = 2, doublesCount = 1, currentSlots = []) => {
  const sCnt = Math.max(0, Math.min(7, Number(singlesCount) || 0));
  const dCnt = Math.max(0, Math.min(5, Number(doublesCount) || 0));
  if (sCnt + dCnt === 0) return ['singles'];

  const next = [];
  let remS = sCnt;
  let remD = dCnt;

  (Array.isArray(currentSlots) ? currentSlots : []).forEach((slot) => {
    if (slot === 'singles' && remS > 0) {
      next.push('singles');
      remS -= 1;
    } else if (slot === 'doubles' && remD > 0) {
      next.push('doubles');
      remD -= 1;
    }
  });

  while (remS > 0) {
    next.push('singles');
    remS -= 1;
  }
  while (remD > 0) {
    next.push('doubles');
    remD -= 1;
  }
  return next;
};

export const getQuickOrderPatterns = (singlesCount = 2, doublesCount = 1) => {
  const s = Math.max(0, Number(singlesCount) || 0);
  const d = Math.max(0, Number(doublesCount) || 0);
  const total = s + d;
  if (total === 0) return [];
  if (s === 0) return [Array(d).fill('doubles')];
  if (d === 0) return [Array(s).fill('singles')];

  const seen = new Set();
  const patterns = [];
  const push = (arr) => {
    if (arr.length !== total) return;
    const key = arr.join(',');
    if (seen.has(key)) return;
    seen.add(key);
    patterns.push(arr);
  };

  push([...Array(s).fill('singles'), ...Array(d).fill('doubles')]);

  const alt = [];
  let rs = s;
  let rd = d;
  while (rs > 0 || rd > 0) {
    if (rs > 0) { alt.push('singles'); rs -= 1; }
    if (rd > 0) { alt.push('doubles'); rd -= 1; }
  }
  push(alt);

  if (s >= 2 && d >= 1) {
    const leftS = Math.ceil(s / 2);
    const rightS = s - leftS;
    push([...Array(leftS).fill('singles'), ...Array(d).fill('doubles'), ...Array(rightS).fill('singles')]);
  }

  push([...Array(d).fill('doubles'), ...Array(s).fill('singles')]);

  return patterns.slice(0, 4);
};

export const resolveTeamFormatMeta = (configOrMatch = null) => {
  const cfg = configOrMatch?.teamConfig || configOrMatch || {};
  const preset = TEAM_MATCH_FORMATS[cfg.formatId] || null;

  let slots = [];
  if (Array.isArray(cfg.customSlots) && cfg.customSlots.length > 0) {
    slots = cfg.customSlots.map((t) => (t === 'doubles' ? 'doubles' : 'singles'));
  } else if (Array.isArray(cfg.subMatches) && cfg.subMatches.length > 0) {
    slots = cfg.subMatches.map((s) => (s.type === 'doubles' ? 'doubles' : 'singles'));
  } else if (preset) {
    slots = [...preset.slots];
  } else {
    slots = [...TEAM_MATCH_FORMATS.BO3_SSS.slots];
  }

  const scoringMode =
    cfg.scoringMode === TEAM_SCORING_MODES.POINTS
      ? TEAM_SCORING_MODES.POINTS
      : TEAM_SCORING_MODES.WIN_LOSS;
  const singlesPoints =
    scoringMode === TEAM_SCORING_MODES.POINTS
      ? Math.max(1, Math.min(10, Number(cfg.singlesPoints) || 1))
      : 1;
  const doublesPoints =
    scoringMode === TEAM_SCORING_MODES.POINTS
      ? Math.max(1, Math.min(10, Number(cfg.doublesPoints) || 2))
      : 1;

  const singlesCount = slots.filter((t) => t === 'singles').length;
  const doublesCount = slots.filter((t) => t === 'doubles').length;
  const totalMatches = slots.length;
  const totalPossiblePoints = slots.reduce(
    (sum, t) => sum + (t === 'doubles' ? doublesPoints : singlesPoints),
    0
  );
  const winTarget = Math.floor(totalPossiblePoints / 2) + 1;
  const orderShort = formatSlotsShortText(slots);
  const matchedId = matchPresetFormatId(slots);

  const countLabel =
    doublesCount === 0
      ? `${singlesCount}단식`
      : singlesCount === 0
      ? `${doublesCount}복식`
      : `${singlesCount}단 ${doublesCount}복`;

  const label =
    scoringMode === TEAM_SCORING_MODES.POINTS
      ? `승점제 · ${countLabel} (${orderShort} · 단${singlesPoints}점/복${doublesPoints}점)`
      : `${totalMatches}전 ${winTarget}선승 (${orderShort})`;

  const signature = `${slots.join(',')}__${scoringMode}__${singlesPoints}__${doublesPoints}`;

  return {
    id: matchedId,
    slots,
    singlesCount,
    doublesCount,
    totalMatches,
    scoringMode,
    singlesPoints,
    doublesPoints,
    totalPossiblePoints,
    winTarget,
    orderShort,
    countLabel,
    label,
    signature,
  };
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

// 5-B. 단체전 최소 인원 판별 (v14.5: 기존 대회 포함 2인 이상 기본 허용 · 운영자가 명시 지정 시 해당 인원 적용)
export const getEffectiveTeamMinPlayers = (divisionOrConfig) => {
  const cfg = divisionOrConfig?.teamConfig || divisionOrConfig || {};
  if (cfg.explicitMinPlayers === true && Number(cfg.minPlayers) >= 2) {
    return Math.max(2, Number(cfg.minPlayers));
  }
  const rawMin = Number(cfg.minPlayers);
  if (rawMin >= 2 && rawMin <= 2) return 2;
  return 2;
};

// 5-C. 단체전 개인(팀명·팀원 미입력) 신청 건 판별
export const isSoloTeamEntry = (entry) => {
  if (!entry) return false;
  if (entry.isSoloEntry === true) return true;
  if (Array.isArray(entry.members) && entry.members.length === 1) return true;
  return false;
};

// 6. 단체전 팀 구성 및 부수 합산 제한 엄격 검증 (v14.5: 2인 이상 지원 + 개인 신청 allowSolo 지원)
export const validateTeamEntry = (members, division, options = {}) => {
  const errors = [];
  const cfg = division?.teamConfig || {};
  const minPlayers = getEffectiveTeamMinPlayers(division);
  const maxPlayers = Math.max(minPlayers, Number(cfg.maxPlayers) || 4);
  const allowSolo = Boolean(options?.allowSolo);
  const isSolo = allowSolo && members.length === 1;
  const validNumericGrades = [];

  if (!isSolo && (members.length < minPlayers || members.length > maxPlayers)) {
    errors.push(`팀 인원은 ${minPlayers}~${maxPlayers}명이어야 합니다. (현재 ${members.length}명)`);
  }

  members.forEach((m, idx) => {
    const nameLabel = m.realName?.trim() || m.name?.trim() || `${idx + 1}번 선수`;
    if (division?.gender && division.gender !== 'mixed' && m.gender !== division.gender) {
      const reqLabel = division.gender === 'male' ? '남자' : '여자';
      errors.push(`${nameLabel}: ${reqLabel}부 출전 조건과 맞지 않습니다.`);
    }

    if (hasDecimalGradeError(m.grade)) {
      errors.push(`${nameLabel}: 부수에 소수점(${m.grade})은 입력할 수 없습니다. 선수부 또는 1~15 정수만 입력해 주세요.`);
      return;
    }

    const parsedGrade = parseGradeNumericValue(m.grade);
    if (parsedGrade === null) {
      errors.push(`${nameLabel}: 부수(선수부 또는 1~15 정수)를 반드시 입력해 주세요.`);
      return;
    }

    validNumericGrades.push(parsedGrade);
    if (division && !isGradeInRange(parsedGrade, division.minGrade, division.maxGrade)) {
      errors.push(
        `${nameLabel}(${getGradeLabel(parsedGrade)}): 허용 부수(${getGradeLabel(division.minGrade)}~${getGradeLabel(division.maxGrade)}) 범위 밖입니다.`
      );
    }
  });

  const sortedGrades = [...validNumericGrades].sort((a, b) => a - b);

  const sumConfig = cfg.gradeSumLimit || { enabled: false };
  const targetGrades =
    sumConfig.calcMode === 'top3' && sortedGrades.length >= 3
      ? sortedGrades.slice(0, 3)
      : sortedGrades;

  const gradeSum = targetGrades.reduce((acc, cur) => acc + cur, 0);

  if (!isSolo && sumConfig.enabled && validNumericGrades.length === members.length && members.length >= minPlayers) {
    if (sumConfig.minSum !== null && sumConfig.minSum !== undefined && sumConfig.minSum !== '' && gradeSum < Number(sumConfig.minSum)) {
      errors.push(
        `팀 부수 합산(${gradeSum}부)이 최소 기준(${sumConfig.minSum}부 이상)보다 낮습니다.`
      );
    }
    if (sumConfig.maxSum !== null && sumConfig.maxSum !== undefined && sumConfig.maxSum !== '' && gradeSum > Number(sumConfig.maxSum)) {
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

// 7. 단체전 빈 매치(세부 경기 슬롯) 생성 (v15.1: 커스텀 몇단·몇복/순서 + 승점제 배점 지원)
export const createInitialTeamMatch = ({
  matchId,
  stage,
  groupId = null,
  teamA,
  teamB,
  formatId,
  teamConfig = null,
}) => {
  const meta = resolveTeamFormatMeta(
    teamConfig ? { ...teamConfig, formatId: formatId || teamConfig.formatId } : { formatId }
  );
  return {
    matchId,
    stage,
    groupId,
    formatId: meta.id,
    customSlots: [...meta.slots],
    scoringMode: meta.scoringMode,
    singlesPoints: meta.singlesPoints,
    doublesPoints: meta.doublesPoints,
    totalPossiblePoints: meta.totalPossiblePoints,
    winTarget: meta.winTarget,
    teamAId: teamA?.id || null,
    teamAName: teamA?.teamName || teamA?.name || 'TBD',
    teamBId: teamB?.id || null,
    teamBName: teamB?.teamName || teamB?.name || 'TBD',
    teamScoreA: 0,
    teamScoreB: 0,
    subWinsA: 0,
    subWinsB: 0,
    isDraw: false,
    tieBrokenBySets: false,
    winnerTeamId: null,
    status: 'pending',
    subMatches: meta.slots.map((type, idx) => ({
      order: idx + 1,
      type,
      pointValue:
        meta.scoringMode === TEAM_SCORING_MODES.POINTS
          ? type === 'doubles'
            ? meta.doublesPoints
            : meta.singlesPoints
          : 1,
      playersA: [],
      playersB: [],
      setScoreA: 0,
      setScoreB: 0,
      winner: null,
      isSkipped: false,
    })),
  };
};

// 8. 단체전 세부 경기 결과 -> 팀 스코어(승패제/승점제) 자동 집계 & 2면 동시 진행 점수 안전 보존
export const evaluateTeamMatch = (match, stopOnDecided = true) => {
  const meta = resolveTeamFormatMeta(match);
  const winTarget = Number(match?.winTarget) || meta.winTarget;
  const isPointsMode = meta.scoringMode === TEAM_SCORING_MODES.POINTS;

  let scoreA = 0;
  let scoreB = 0;
  let subWinsA = 0;
  let subWinsB = 0;
  let totalSetsA = 0;
  let totalSetsB = 0;
  let decided = false;

  const updatedSubMatches = (match.subMatches || []).map((sub) => {
    const sA = Math.max(0, Number(sub.setScoreA || 0));
    const sB = Math.max(0, Number(sub.setScoreB || 0));
    const hasEnteredScore = sA > 0 || sB > 0;
    const ptVal = isPointsMode
      ? Number(sub.pointValue) || (sub.type === 'doubles' ? meta.doublesPoints : meta.singlesPoints)
      : 1;

    if (decided && stopOnDecided && !hasEnteredScore) {
      return { ...sub, pointValue: ptVal, isSkipped: true, winner: null, setScoreA: 0, setScoreB: 0 };
    }

    let winner = null;
    if (sA > sB && sA > 0) winner = 'A';
    else if (sB > sA && sB > 0) winner = 'B';

    if (!decided || !stopOnDecided || hasEnteredScore) {
      if (winner === 'A') {
        scoreA += ptVal;
        subWinsA += 1;
      }
      if (winner === 'B') {
        scoreB += ptVal;
        subWinsB += 1;
      }
      totalSetsA += sA;
      totalSetsB += sB;
    }

    if (scoreA >= winTarget || scoreB >= winTarget) {
      decided = true;
    }

    return { ...sub, pointValue: ptVal, setScoreA: sA, setScoreB: sB, winner, isSkipped: false };
  });

  const activeSubs = updatedSubMatches.filter((s) => !s.isSkipped);
  const allSubsDecided = activeSubs.length > 0 && activeSubs.every((s) => Boolean(s.winner));

  let winnerTeamId = null;
  let isDraw = false;
  let tieBrokenBySets = false;

  if (scoreA >= winTarget && scoreA > scoreB) {
    winnerTeamId = match.teamAId;
  } else if (scoreB >= winTarget && scoreB > scoreA) {
    winnerTeamId = match.teamBId;
  } else if (allSubsDecided) {
    if (scoreA > scoreB) {
      winnerTeamId = match.teamAId;
    } else if (scoreB > scoreA) {
      winnerTeamId = match.teamBId;
    } else if (totalSetsA > totalSetsB) {
      winnerTeamId = match.teamAId;
      tieBrokenBySets = true;
    } else if (totalSetsB > totalSetsA) {
      winnerTeamId = match.teamBId;
      tieBrokenBySets = true;
    } else {
      isDraw = true;
    }
  }

  const hasAnySubScore = updatedSubMatches.some((s) => s.setScoreA > 0 || s.setScoreB > 0);
  const status =
    winnerTeamId || isDraw
      ? 'finished'
      : scoreA > 0 || scoreB > 0 || hasAnySubScore
      ? 'playing'
      : 'pending';

  return {
    ...match,
    scoringMode: meta.scoringMode,
    singlesPoints: meta.singlesPoints,
    doublesPoints: meta.doublesPoints,
    totalPossiblePoints: meta.totalPossiblePoints,
    winTarget,
    subMatches: updatedSubMatches,
    teamScoreA: scoreA,
    teamScoreB: scoreB,
    subWinsA,
    subWinsB,
    isDraw,
    tieBrokenBySets,
    winnerTeamId,
    status,
  };
};

// 9. 대회 개설 부서 + 실제 신청자 수로 초기 경기 구조 자동 생성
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
    const scoreA = structure.eventType === 'team' ? (a.gradeSum ?? 99) : (parseGradeNumericValue(a.grade) ?? 99);
    const scoreB = structure.eventType === 'team' ? (b.gradeSum ?? 99) : (parseGradeNumericValue(b.grade) ?? 99);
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
            teamConfig: structure?.teamConfig || null,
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
        teamConfig: structure?.teamConfig || null,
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

// 14-A. 바로 다음 라운드 경기가 이미 시작·입력되었는지 판별 (2-3 정책: 다음 라운드 진행 전까지만 이전 라운드 수정 허용)
export const isNextKnockoutRoundStarted = (rounds = [], roundIndex, matchIndex) => {
  if (!Array.isArray(rounds) || roundIndex + 1 >= rounds.length) return false;
  const nextMatchIdx = Math.floor(matchIndex / 2);
  const nextMatch = rounds[roundIndex + 1]?.matches?.[nextMatchIdx];
  if (!nextMatch) return false;
  if (nextMatch.status && nextMatch.status !== 'pending') return true;
  if (nextMatch.winnerTeamId) return true;
  if ((nextMatch.teamScoreA || 0) > 0 || (nextMatch.teamScoreB || 0) > 0) return true;
  return (nextMatch.subMatches || []).some(
    (s) => (s.setScoreA || 0) > 0 || (s.setScoreB || 0) > 0 || Boolean(s.winner)
  );
};

// 14-B. 본선 경기 결과 저장 시 다음 라운드 자동 진출 처리
// - 바로 다음 라운드 경기가 이미 진행되었다면 이전 라운드 결과 변경 차단
export const applyKnockoutMatchResult = (rounds, roundIndex, matchIndex, savedMatch, formatId) => {
  const prevMatch = rounds[roundIndex]?.matches?.[matchIndex];
  const prevWinnerId = prevMatch?.winnerTeamId || null;
  const nextWinnerId = savedMatch?.winnerTeamId || null;

  if (
    prevWinnerId &&
    prevWinnerId !== nextWinnerId &&
    isNextKnockoutRoundStarted(rounds, roundIndex, matchIndex)
  ) {
    const err = new Error('이미 다음 라운드 경기가 진행되어 이전 라운드 결과를 변경할 수 없습니다.');
    err.code = 'NEXT_ROUND_STARTED';
    throw err;
  }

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
      if (isNextKnockoutRoundStarted(rounds, roundIndex, matchIndex)) {
        const err = new Error('이미 다음 라운드 경기가 진행되어 이전 라운드 결과를 변경할 수 없습니다.');
        err.code = 'NEXT_ROUND_STARTED';
        throw err;
      }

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
        teamConfig: nextMatch.customSlots
          ? {
              formatId: nextMatch.formatId,
              customSlots: nextMatch.customSlots,
              scoringMode: nextMatch.scoringMode,
              singlesPoints: nextMatch.singlesPoints,
              doublesPoints: nextMatch.doublesPoints,
            }
          : savedMatch?.customSlots
          ? {
              formatId: savedMatch.formatId,
              customSlots: savedMatch.customSlots,
              scoringMode: savedMatch.scoringMode,
              singlesPoints: savedMatch.singlesPoints,
              doublesPoints: savedMatch.doublesPoints,
            }
          : null,
      });

      // 다음 라운드 상대가 이미 기권 대기(withdrawnId) 상태였다면 새로 진출한 팀이 자동 부전승 진출
      if (nextMatch.withdrawnId && winnerId && nextMatch.withdrawnId !== winnerId) {
        resetMatch.status = 'finished';
        resetMatch.isWalkover = true;
        resetMatch.withdrawnId = nextMatch.withdrawnId;
        resetMatch.winnerTeamId = winnerId;
        resetMatch.teamScoreA = side === 'A' ? resetMatch.winTarget : 0;
        resetMatch.teamScoreB = side === 'B' ? resetMatch.winTarget : 0;
        resetMatch.subMatches = resetMatch.subMatches.map((sub) => ({ ...sub, isSkipped: true }));
        cloned[roundIndex + 1].matches[nextMatchIdx] = resetMatch;
        return applyKnockoutMatchResult(cloned, roundIndex + 1, nextMatchIdx, resetMatch, formatId);
      }

      cloned[roundIndex + 1].matches[nextMatchIdx] = resetMatch;
    }
  }

  return cloned;
};


// =========================================================
// 15. 본선 토너먼트 연동 프리셋 · 단체전 멀티 브래킷(상위부/하위부) 공용 헬퍼
// =========================================================
export const getDefaultKnockoutPresets = (structure = {}) => {
  const defaultFmt = structure?.teamConfig?.formatId || 'BO3_SSS';
  if (Array.isArray(structure?.knockoutPresets) && structure.knockoutPresets.length > 0) {
    return structure.knockoutPresets.map((p, idx) => {
      const rs = Math.max(1, Number(p.rankStart || 1));
      const re = Math.max(rs, Number(p.rankEnd || rs));
      return {
        id: p.id || `tk${idx + 1}`,
        name: String(p.name || (idx === 0 ? '통합부' : `부서 ${idx + 1}`)).trim(),
        rankStart: rs,
        rankEnd: re,
        formatId: p.formatId || defaultFmt,
      };
    });
  }
  const adv = Math.max(1, Number(structure?.advancePerGroup || 2));
  return [
    {
      id: 'tk1',
      name: '통합부',
      rankStart: 1,
      rankEnd: adv,
      formatId: defaultFmt,
    },
  ];
};

// 단체전 멀티 브래킷 문서 ID 생성 (첫 번째/기본 세션은 기존 structureId 유지 -> 100% 하위 호환)
export const getTeamBracketDocId = (structureId, sessionId = 'tk1', isPrimary = false) => {
  if (!structureId) return '';
  if (isPrimary || !sessionId || sessionId === 'tk1') {
    return structureId;
  }
  const safeId = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${structureId}__TK_${safeId}`;
};

// 특정 단체전 부서에 속하는 모든 brackets 서브컬렉션 문서 목록 추출 (하위 호환 + 멀티 부서)
export const extractTeamBracketDocsForStructure = (structure, bracketsMap = {}) => {
  const sid = structure?.structureId;
  if (!sid || !bracketsMap) return [];
  const presets = getDefaultKnockoutPresets(structure);
  const docs = [];
  const seenDocIds = new Set();

  presets.forEach((p, idx) => {
    const docId = getTeamBracketDocId(sid, p.id, idx === 0);
    const bDoc = bracketsMap[docId];
    if (bDoc && Array.isArray(bDoc.rounds) && bDoc.rounds.length > 0) {
      seenDocIds.add(docId);
      docs.push({
        docId,
        preset: p,
        bracketName: bDoc.bracketName || p.name || (idx === 0 ? '본선 토너먼트' : `본선 ${idx + 1}부`),
        isPrimary: idx === 0,
        data: bDoc,
      });
    }
  });

  // 프리셋 목록 외에 추가로 생성된 brackets/{sid}__TK_* 문서도 누락 없이 수집
  const prefix = `${sid}__TK_`;
  Object.entries(bracketsMap).forEach(([docId, bDoc]) => {
    if (seenDocIds.has(docId)) return;
    if (docId !== sid && !docId.startsWith(prefix)) return;
    if (!bDoc || !Array.isArray(bDoc.rounds) || bDoc.rounds.length === 0) return;
    seenDocIds.add(docId);
    docs.push({
      docId,
      preset: null,
      bracketName: bDoc.bracketName || (docId === sid ? '본선 토너먼트' : docId.slice(prefix.length)),
      isPrimary: docId === sid,
      data: bDoc,
    });
  });

  return docs;
};

// 구조화 knockoutPresets -> 개인전 ind_divisions tourneySessions 변환 (기존 잠금·생성된 세션은 100% 보존)
export const buildTourneySessionsFromPresets = (presets = [], existingSessions = []) => {
  const existing = Array.isArray(existingSessions) ? existingSessions : [];
  const usedIds = new Set();
  const result = [];

  const hasRounds = (s) => {
    if (!s) return false;
    if (Array.isArray(s.rounds) && s.rounds.length > 0) return true;
    if (s.roundsMap && typeof s.roundsMap === 'object' && Object.keys(s.roundsMap).length > 0) return true;
    return false;
  };

  (presets || []).forEach((p, idx) => {
    const pId = p.id || `t${idx + 1}`;
    const pName = String(p.name || (idx === 0 ? '통합부' : `부서 ${idx + 1}`)).trim();
    const rStart = String(Math.max(1, Number(p.rankStart || 1)));
    const rEnd = String(Math.max(Number(rStart), Number(p.rankEnd || rStart)));

    const matched =
      existing.find((s) => s.id === pId) ||
      existing.find((s) => !usedIds.has(s.id) && String(s.name || '').trim() === pName);

    if (matched) {
      usedIds.add(matched.id);
      if (hasRounds(matched) || matched.isLocked) {
        result.push(matched);
      } else {
        result.push({
          ...matched,
          name: pName,
          importMode: true,
          manualModeExplicit: false,
          rankStart: rStart,
          rankEnd: rEnd,
        });
      }
    } else {
      usedIds.add(pId);
      result.push({
        id: pId,
        name: pName,
        isActive: false,
        isLocked: false,
        importMode: true,
        manualModeExplicit: false,
        rankStart: rStart,
        rankEnd: rEnd,
        importedPlayers: null,
        numPlayers: '4',
        numGroups: '1',
        seeds: {},
        size: 4,
        entryList: [],
        rounds: [],
        roundsMap: {},
      });
    }
  });

  // 이미 대진표가 생성·진행 중인 기존 세션이 프리셋에 없더라도 절대 삭제하지 않고 뒤에 보존
  existing.forEach((s) => {
    if (!usedIds.has(s.id) && (hasRounds(s) || s.isLocked)) {
      result.push(s);
    }
  });

  return result;
};


// =========================================================
// 16. 동일 동호회 구성 팀 자동 명명 ('동호회이름 A팀', 'B팀', 'C팀'...)
// =========================================================
const IGNORED_CLUB_LABELS = new Set(['', '기본동호회', '기본클럽', '무소속', '미지정', '개인', 'DEFAULT']);

export const toAlphaSuffix = (num) => {
  let n = Math.max(1, Number(num) || 1);
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
};

export const getUniformMemberClub = (members = []) => {
  if (!Array.isArray(members) || members.length === 0) return '';
  let commonClub = '';
  for (let i = 0; i < members.length; i += 1) {
    const raw = String(members[i]?.club || members[i]?.clubName || '').trim();
    if (!raw || IGNORED_CLUB_LABELS.has(raw) || IGNORED_CLUB_LABELS.has(raw.toUpperCase())) {
      return '';
    }
    if (!commonClub) {
      commonClub = raw;
    } else if (commonClub !== raw) {
      return '';
    }
  }
  return commonClub;
};

export const resolveSameClubTeamName = (
  members = [],
  existingTeamNames = [],
  fallbackName = '단체1팀'
) => {
  const clubName = getUniformMemberClub(members);
  if (!clubName) {
    return { isSameClub: false, clubName: '', teamName: fallbackName };
  }
  const used = new Set(
    (existingTeamNames || [])
      .map((n) => String(n || '').replace(/\s+/g, '').trim())
      .filter(Boolean)
  );
  for (let i = 1; i <= 702; i += 1) {
    const alpha = toAlphaSuffix(i);
    const candidate = `${clubName} ${alpha}팀`;
    const compactKey = candidate.replace(/\s+/g, '');
    const altNoSuffix = `${clubName}${alpha}`.replace(/\s+/g, '');
    if (!used.has(compactKey) && !used.has(altNoSuffix)) {
      return { isSameClub: true, clubName, teamName: candidate };
    }
  }
  return { isSameClub: true, clubName, teamName: `${clubName} 팀` };
};
