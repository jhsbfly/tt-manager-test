// src/team/tableBoardUtils.js
// v11.1 경기 진행 테이블 현황 관리(코트 배정판) 핵심 엔진
// - 단일 구장(1층) 기본 + 2층(보조구장) 구조도 격자 생성·리사이즈·자동 넘버링
// - 개인전(레거시·다중부서 예선/본선) + 단체전(예선/본선) 전 종목 통합 경기 수집
// - 진행 우선순위(개인 예선 -> 개인 본선 -> 단체 예선 -> 단체 본선) & 선수 중복 출전 방지
// - 경기 결과 저장 시 자동 다음 경기 호출(트랜잭션) + 직전 경기 복구 안전장치

import { doc, runTransaction } from 'firebase/firestore';
import { extractLeagueMatches } from './firestoreOptimizedUtils';
import { extractTeamBracketDocsForStructure } from './teamDivisionUtils';
import {
  deserializeRoundsFromFirestore,
  splitPlayerNameAndGrade,
  toSafeDocId,
} from '../../appUtils';

export const CELL_TYPES = {
  TABLE: 'table',
  AISLE: 'aisle',
  HQ: 'hq',
  ENTRANCE: 'entrance',
};

export const TABLE_STATUS = {
  IDLE: 'idle',
  CALLING: 'calling',
  PLAYING: 'playing',
  FINISHED_WAIT: 'finished_wait',
  DISABLED: 'disabled',
};

export const AUTO_ASSIGN_MODES = {
  FULL_AUTO: 'full_auto', // 종료 시 대기열 다음 경기 즉시 호출(기본)
  SEMI_AUTO: 'semi_auto', // 종료 시 완료 강조 표시 후 운영자 1클릭 다음 호출
  MANUAL: 'manual',       // 종료 시 테이블 비움(수동 배정)
};

export const NUMBERING_MODES = {
  ROW_LR: 'row_lr', // 가로 순차 (좌->우, 위->아래)
  COL_TB: 'col_tb', // 세로 순차 (위->아래, 좌->우)
  SNAKE: 'snake',   // 지그재그(S자)
};

export const DEFAULT_PHASE_PRIORITY = [
  'ind_league',
  'ind_knockout',
  'team_league',
  'team_knockout',
];

export const PHASE_META = {
  ind_league: {
    key: 'ind_league',
    label: '개인 예선',
    fullLabel: '개인전 예선 리그',
    color: '#0D9488',
    softBg: '#F0FDFA',
    border: '#99F6E4',
  },
  ind_knockout: {
    key: 'ind_knockout',
    label: '개인 본선',
    fullLabel: '개인전 본선 토너먼트',
    color: '#2563EB',
    softBg: '#EFF6FF',
    border: '#BFDBFE',
  },
  team_league: {
    key: 'team_league',
    label: '단체 예선',
    fullLabel: '단체전 예선 리그',
    color: '#7C3AED',
    softBg: '#F5F3FF',
    border: '#DDD6FE',
  },
  team_knockout: {
    key: 'team_knockout',
    label: '단체 본선',
    fullLabel: '단체전 본선 토너먼트',
    color: '#DC2626',
    softBg: '#FEF2F2',
    border: '#FECACA',
  },
};

export const TABLE_STATUS_META = {
  idle: {
    label: '대기 (비어있음)',
    shortLabel: '대기',
    bg: '#F8FAFC',
    border: '#CBD5E1',
    badgeBg: '#E2E8F0',
    badgeTxt: '#475569',
  },
  calling: {
    label: '호출 중 (입장 대기)',
    shortLabel: '호출 중',
    bg: '#FFF7ED',
    border: '#F97316',
    badgeBg: '#EA580C',
    badgeTxt: '#FFFFFF',
  },
  playing: {
    label: '경기 진행 중',
    shortLabel: '진행 중',
    bg: '#FFFFFF',
    border: '#2563EB',
    badgeBg: '#2563EB',
    badgeTxt: '#FFFFFF',
  },
  finished_wait: {
    label: '종료 · 다음 대기',
    shortLabel: '종료됨',
    bg: '#ECFDF5',
    border: '#10B981',
    badgeBg: '#059669',
    badgeTxt: '#FFFFFF',
  },
  disabled: {
    label: '사용 중지',
    shortLabel: '중지',
    bg: '#E2E8F0',
    border: '#94A3B8',
    badgeBg: '#64748B',
    badgeTxt: '#FFFFFF',
  },
};

// =========================================================
// 1. 공용 유틸: 선수명 정규화 & Firestore 안전 정제
// =========================================================
export const normalizePurePlayerKey = (raw) => {
  const s = String(raw || '').trim();
  if (!s || s === 'BYE' || s === 'WAITING' || s === 'TBD' || s === '부전승(BYE)') return '';
  const parsed = splitPlayerNameAndGrade(s, null);
  return String(parsed.realName || s)
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
};

export const sanitizeTableBoardForFirestore = (val) => {
  if (val === undefined) return null;
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => (item === undefined ? null : sanitizeTableBoardForFirestore(item)));
  }
  const proto = Object.getPrototypeOf(val);
  if (proto !== Object.prototype && proto !== null) {
    return val;
  }
  const out = {};
  Object.keys(val).forEach((k) => {
    const v = val[k];
    if (v !== undefined) {
      out[k] = sanitizeTableBoardForFirestore(v);
    }
  });
  return out;
};

// =========================================================
// 2. 결정적 매치 키 생성기 (전 종목 공통 식별자)
// =========================================================
export const makeLegacyIndLeagueMatchKey = (sessionId, matchId) =>
  `legacy_ind_league::${sessionId}::${matchId}`;

export const makeIndDivLeagueMatchKey = (structureId, sessionId, matchId) =>
  `ind_league::${structureId}::${sessionId}::${matchId}`;

export const makeIndKnockoutMatchKey = (structureId, sessionId, rIdx, mIdx) =>
  structureId
    ? `ind_ko::${structureId}::${sessionId}::R${rIdx}_M${mIdx}`
    : `legacy_ind_ko::${sessionId}::R${rIdx}_M${mIdx}`;

export const makeTeamLeagueMatchKey = (structureId, matchId) =>
  `team_league::${structureId}::${matchId}`;

export const makeTeamKnockoutMatchKey = (structureId, roundIdx, matchIdx) =>
  `team_ko::${structureId}::R${roundIdx}_M${matchIdx}`;

// =========================================================
// 3. 경기장 구조도 생성 · 리사이즈 · 넘버링 엔진
// =========================================================
export const createDefaultTableBoardConfig = () => ({
  hasSecondFloor: false,
  floor1Name: '주경기장',
  floor2Name: '보조구장',
  floor1Cols: 4,
  floor1Rows: 4,
  floor2Cols: 4,
  floor2Rows: 2,
  autoAssignMode: AUTO_ASSIGN_MODES.FULL_AUTO,
  numberingMode: NUMBERING_MODES.ROW_LR,
});

const clampGridDim = (v, min = 1, max = 10, fallback = 4) => {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};

export const renumberFloorCells = (
  floorObj,
  numberingMode = NUMBERING_MODES.ROW_LR,
  startNumber = 1,
  prefix = ''
) => {
  if (!floorObj) return floorObj;
  const rows = clampGridDim(floorObj.rows, 1, 10, 4);
  const cols = clampGridDim(floorObj.cols, 1, 10, 4);
  const cellMap = {};
  (floorObj.cells || []).forEach((c) => {
    cellMap[`${c.row}_${c.col}`] = c;
  });

  const orderedCoords = [];
  if (numberingMode === NUMBERING_MODES.COL_TB) {
    for (let c = 0; c < cols; c += 1) {
      for (let r = 0; r < rows; r += 1) {
        orderedCoords.push({ r, c });
      }
    }
  } else if (numberingMode === NUMBERING_MODES.SNAKE) {
    for (let r = 0; r < rows; r += 1) {
      for (let idx = 0; idx < cols; idx += 1) {
        const c = r % 2 === 0 ? idx : cols - 1 - idx;
        orderedCoords.push({ r, c });
      }
    }
  } else {
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        orderedCoords.push({ r, c });
      }
    }
  }

  let seq = startNumber;
  const numberByKey = {};
  orderedCoords.forEach(({ r, c }) => {
    const key = `${r}_${c}`;
    const cell = cellMap[key];
    if (cell && cell.type === CELL_TYPES.TABLE) {
      const no = prefix ? `${prefix}${seq}` : String(seq);
      numberByKey[key] = {
        tableNo: no,
        label: `${no}번`,
      };
      seq += 1;
    }
  });

  const nextCells = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const key = `${r}_${c}`;
      const existing = cellMap[key];
      const assigned = numberByKey[key];
      if (existing) {
        nextCells.push({
          ...existing,
          tableNo: assigned ? assigned.tableNo : '',
          label:
            existing.type === CELL_TYPES.TABLE
              ? assigned?.label || existing.label || ''
              : existing.type === CELL_TYPES.HQ
              ? '본부석'
              : existing.type === CELL_TYPES.ENTRANCE
              ? '출입구'
              : '통로',
        });
      }
    }
  }

  return {
    ...floorObj,
    rows,
    cols,
    cells: nextCells,
    nextSeq: seq,
  };
};

export const buildFloorObject = ({
  floor = 1,
  name = '주경기장',
  rows = 4,
  cols = 4,
  numberingMode = NUMBERING_MODES.ROW_LR,
  startNumber = 1,
  prefix = '',
}) => {
  const safeRows = clampGridDim(rows, 1, 10, 4);
  const safeCols = clampGridDim(cols, 1, 10, 4);
  const cells = [];
  for (let r = 0; r < safeRows; r += 1) {
    for (let c = 0; c < safeCols; c += 1) {
      cells.push({
        cellId: `f${floor}_r${r}_c${c}`,
        floor,
        row: r,
        col: c,
        type: CELL_TYPES.TABLE,
        tableNo: '',
        label: '',
        zoneTag: '',
        status: TABLE_STATUS.IDLE,
        currentMatch: null,
        calledAt: null,
        startedAt: null,
        queue: [],
        lastFinishedMatch: null,
      });
    }
  }
  const numbered = renumberFloorCells(
    { floor, name, rows: safeRows, cols: safeCols, cells },
    numberingMode,
    startNumber,
    prefix
  );
  const { nextSeq, ...cleanFloor } = numbered;
  return { floorObj: cleanFloor, nextSeq };
};

export const resizeFloorGrid = (
  floorObj,
  nextRows,
  nextCols,
  numberingMode = NUMBERING_MODES.ROW_LR,
  startNumber = 1,
  prefix = ''
) => {
  const safeRows = clampGridDim(nextRows, 1, 10, floorObj?.rows || 4);
  const safeCols = clampGridDim(nextCols, 1, 10, floorObj?.cols || 4);
  const floorNum = floorObj?.floor || 1;
  const oldMap = {};
  (floorObj?.cells || []).forEach((cell) => {
    oldMap[`${cell.row}_${cell.col}`] = cell;
  });

  const cells = [];
  for (let r = 0; r < safeRows; r += 1) {
    for (let c = 0; c < safeCols; c += 1) {
      const prev = oldMap[`${r}_${c}`];
      if (prev) {
        cells.push({ ...prev, floor: floorNum, row: r, col: c });
      } else {
        cells.push({
          cellId: `f${floorNum}_r${r}_c${c}`,
          floor: floorNum,
          row: r,
          col: c,
          type: CELL_TYPES.TABLE,
          tableNo: '',
          label: '',
          zoneTag: '',
          status: TABLE_STATUS.IDLE,
          currentMatch: null,
          calledAt: null,
          startedAt: null,
          queue: [],
          lastFinishedMatch: null,
        });
      }
    }
  }

  const numbered = renumberFloorCells(
    { ...floorObj, floor: floorNum, rows: safeRows, cols: safeCols, cells },
    numberingMode,
    startNumber,
    prefix
  );
  const { nextSeq, ...cleanFloor } = numbered;
  return { floorObj: cleanFloor, nextSeq };
};

export const buildInitialTableBoardData = (rawConfig = {}) => {
  const cfg = { ...createDefaultTableBoardConfig(), ...(rawConfig || {}) };
  const f1 = buildFloorObject({
    floor: 1,
    name: cfg.floor1Name || '주경기장',
    rows: cfg.floor1Rows,
    cols: cfg.floor1Cols,
    numberingMode: cfg.numberingMode,
    startNumber: 1,
    prefix: '',
  });

  const floors = [f1.floorObj];
  if (cfg.hasSecondFloor) {
    const f2 = buildFloorObject({
      floor: 2,
      name: cfg.floor2Name || '보조구장',
      rows: cfg.floor2Rows,
      cols: cfg.floor2Cols,
      numberingMode: cfg.numberingMode,
      startNumber: f1.nextSeq,
      prefix: '',
    });
    floors.push(f2.floorObj);
  }

  return {
    version: 1,
    autoAssignMode: cfg.autoAssignMode || AUTO_ASSIGN_MODES.FULL_AUTO,
    numberingMode: cfg.numberingMode || NUMBERING_MODES.ROW_LR,
    hasSecondFloor: Boolean(cfg.hasSecondFloor),
    floors,
    phasePriority: [...DEFAULT_PHASE_PRIORITY],
    activePhaseFilter: 'all',
    globalQueue: [],
    recentCalls: [],
    updatedAt: Date.now(),
    updatedBy: 'system',
  };
};

// 전체 층 재넘버링 (1층 이어서 2층 연속 번호 부여)
export const renumberAllFloors = (boardData, numberingMode = NUMBERING_MODES.ROW_LR) => {
  let seq = 1;
  const nextFloors = (boardData?.floors || []).map((fl) => {
    const res = renumberFloorCells(fl, numberingMode, seq, '');
    seq = res.nextSeq;
    const { nextSeq, ...clean } = res;
    return clean;
  });
  return {
    ...boardData,
    numberingMode,
    floors: nextFloors,
  };
};

// 구장 프리셋 추출 (진행 경기·대기열 비우고 순수 구조도만 저장)
export const extractLayoutPreset = (boardData, presetName) => {
  const cleanFloors = (boardData?.floors || []).map((fl) => ({
    floor: fl.floor,
    name: fl.name,
    rows: fl.rows,
    cols: fl.cols,
    cells: (fl.cells || []).map((c) => ({
      cellId: c.cellId,
      floor: fl.floor,
      row: c.row,
      col: c.col,
      type: c.type,
      tableNo: c.tableNo || '',
      label: c.label || '',
      zoneTag: c.zoneTag || '',
      status: c.status === TABLE_STATUS.DISABLED ? TABLE_STATUS.DISABLED : TABLE_STATUS.IDLE,
      currentMatch: null,
      calledAt: null,
      startedAt: null,
      queue: [],
      lastFinishedMatch: null,
    })),
  }));
  return {
    id: `preset_${Date.now()}`,
    name: String(presetName || '내 탁구장').trim(),
    hasSecondFloor: cleanFloors.length > 1,
    numberingMode: boardData?.numberingMode || NUMBERING_MODES.ROW_LR,
    floors: cleanFloors,
    createdAt: Date.now(),
  };
};

// 저장된 구장 프리셋을 현재 현황판에 적용 (구조도 교체)
export const applyLayoutPresetToBoard = (preset, prevBoard = {}) => {
  if (!preset || !Array.isArray(preset.floors) || preset.floors.length === 0) return prevBoard;
  return {
    ...buildInitialTableBoardData(),
    ...prevBoard,
    hasSecondFloor: preset.floors.length > 1,
    numberingMode: preset.numberingMode || prevBoard.numberingMode || NUMBERING_MODES.ROW_LR,
    floors: preset.floors.map((fl) => ({
      ...fl,
      cells: (fl.cells || []).map((c) => ({
        ...c,
        status: c.status === TABLE_STATUS.DISABLED ? TABLE_STATUS.DISABLED : TABLE_STATUS.IDLE,
        currentMatch: null,
        calledAt: null,
        startedAt: null,
        queue: [],
        lastFinishedMatch: null,
      })),
    })),
    updatedAt: Date.now(),
  };
};

// =========================================================
// 4. 전체 대회 경기 통합 수집기 (개인 예선/본선 + 단체 예선/본선)
// =========================================================
const getRoundDisplayName = (totalRounds, rIdx, matchCount) => {
  if (rIdx === totalRounds - 1 || matchCount === 1) return '결승';
  if (matchCount === 2) return '4강';
  return `${matchCount * 2}강`;
};

const isRealCompetitor = (name) => {
  const s = String(name || '').trim();
  return Boolean(s && s !== 'BYE' && s !== 'WAITING' && s !== 'TBD' && s !== '부전승(BYE)');
};

export const collectAllTournamentMatches = ({
  tournament,
  indDivisionsMap = {},
  teamLeaguesMap = {},
  bracketsMap = {},
  groupAssignmentsMap = {},
}) => {
  if (!tournament) return [];
  const isEnhanced = Array.isArray(tournament.divisions) && tournament.divisions.length > 0;
  const collected = [];

  // 팀 ID -> 소속 멤버 순수 성명 배열 맵 구축 (단체전 선수 중복 출전 검사용)
  const teamMembersByTeamId = {};
  Object.values(groupAssignmentsMap || {}).forEach((assignDoc) => {
    (assignDoc?.groups || []).forEach((g) => {
      (g.entries || []).forEach((team) => {
        if (!team?.id) return;
        const names = new Set();
        if (team.captainRealName) {
          const k = normalizePurePlayerKey(team.captainRealName);
          if (k) names.add(k);
        }
        if (team.captainName) {
          const k = normalizePurePlayerKey(team.captainName);
          if (k) names.add(k);
        }
        (team.members || []).forEach((m) => {
          const k = normalizePurePlayerKey(m.realName || m.name);
          if (k) names.add(k);
        });
        teamMembersByTeamId[team.id] = Array.from(names);
      });
    });
  });

  // -------------------------------------------------------
  // A. 구형 단일 개인전 대회 (레거시)
  // -------------------------------------------------------
  if (!isEnhanced) {
    (tournament.leagueSessions || []).forEach((sess) => {
      (sess.matches || []).forEach((m, idx) => {
        if (!m || m.isVoid) return;
        const p1 = m.p1 || '';
        const p2 = m.p2 || '';
        const playable = isRealCompetitor(p1) && isRealCompetitor(p2);
        const isDone = Boolean(m.completed);
        const players = [normalizePurePlayerKey(p1), normalizePurePlayerKey(p2)].filter(Boolean);
        collected.push({
          matchKey: makeLegacyIndLeagueMatchKey(sess.id, m.id),
          phase: 'ind_league',
          eventType: 'individual',
          stage: 'league',
          structureId: null,
          divisionName: '개인전',
          groupId: sess.id,
          groupName: sess.name || '1조',
          matchOrder: (m.orgIdx ?? idx) + 1,
          sideA: p1,
          sideB: p2,
          scoreA: m.s1 !== undefined && m.s1 !== null ? String(m.s1) : '',
          scoreB: m.s2 !== undefined && m.s2 !== null ? String(m.s2) : '',
          status: isDone ? 'finished' : 'pending',
          isPlayable: playable,
          players,
          referee: m.referee || m.ref || '',
          searchText: `개인전 ${sess.name || ''} ${p1} ${p2}`.toLowerCase(),
        });
      });
    });

    (tournament.tourneySessions || []).forEach((ts) => {
      const rounds = deserializeRoundsFromFirestore(ts.rounds, ts.roundsMap);
      rounds.forEach((rnd, rIdx) => {
        const roundName = getRoundDisplayName(rounds.length, rIdx, (rnd || []).length);
        (rnd || []).forEach((m, mIdx) => {
          if (!m || m.p1 === 'BYE' || m.p2 === 'BYE') return;
          const p1 = m.p1 || 'WAITING';
          const p2 = m.p2 || 'WAITING';
          const playable = isRealCompetitor(p1) && isRealCompetitor(p2);
          const isDone = Boolean(m.winner && isRealCompetitor(m.winner));
          const players = [normalizePurePlayerKey(p1), normalizePurePlayerKey(p2)].filter(Boolean);
          collected.push({
            matchKey: makeIndKnockoutMatchKey(null, ts.id, rIdx, mIdx),
            phase: 'ind_knockout',
            eventType: 'individual',
            stage: 'knockout',
            structureId: null,
            divisionName: ts.name || '본선',
            groupId: `${ts.id}_R${rIdx}`,
            groupName: `${ts.name || '본선'} ${roundName}`,
            matchOrder: mIdx + 1,
            sideA: p1 === 'WAITING' ? '대기' : p1,
            sideB: p2 === 'WAITING' ? '대기' : p2,
            scoreA: m.s1 !== undefined && m.s1 !== null ? String(m.s1) : '',
            scoreB: m.s2 !== undefined && m.s2 !== null ? String(m.s2) : '',
            status: isDone ? 'finished' : 'pending',
            isPlayable: playable,
            players,
            referee: '',
            searchText: `개인전 본선 ${ts.name || ''} ${roundName} ${p1} ${p2}`.toLowerCase(),
          });
        });
      });
    });

    return collected;
  }

  // -------------------------------------------------------
  // B. 통합 오픈·다중부서·단체전 대회 (v10~v11)
  // -------------------------------------------------------
  const activeStructures =
    Array.isArray(tournament.matchStructures) && tournament.matchStructures.length > 0
      ? tournament.matchStructures.filter((s) => s.isActive !== false)
      : (tournament.divisions || []).map((d) => ({
          structureId: `str_${d.id}`,
          name: d.name,
          eventType: d.eventType,
        }));

  activeStructures.forEach((str) => {
    const sid = str.structureId;
    const divName = str.name || (str.eventType === 'team' ? '단체전' : '개인전');

    if (str.eventType === 'team') {
      // 1) 단체전 예선 리그
      const leagueDoc = teamLeaguesMap?.[sid];
      const tMatches = extractLeagueMatches(leagueDoc);
      const groupNameMap = {};
      (groupAssignmentsMap?.[sid]?.groups || []).forEach((g) => {
        groupNameMap[g.groupId] = g.groupName;
      });

      tMatches.forEach((m, idx) => {
        if (!m || m.isVoid || m.isBye) return;
        const playable =
          !m.isWalkover &&
          isRealCompetitor(m.teamAName) &&
          isRealCompetitor(m.teamBName);
        const isDone = m.status === 'finished' || Boolean(m.winnerTeamId);
        const isPlaying = !isDone && m.status === 'playing';
        const players = [
          ...(teamMembersByTeamId[m.teamAId] || []),
          ...(teamMembersByTeamId[m.teamBId] || []),
        ];
        const gName = groupNameMap[m.groupId] || m.groupId || '예선';
        collected.push({
          matchKey: makeTeamLeagueMatchKey(sid, m.matchId),
          phase: 'team_league',
          eventType: 'team',
          stage: 'league',
          structureId: sid,
          divisionName: divName,
          groupId: `${sid}__${m.groupId || 'G1'}`,
          groupName: gName,
          matchOrder: idx + 1,
          teamAId: m.teamAId || null,
          teamBId: m.teamBId || null,
          sideA: m.teamAName || 'A팀',
          sideB: m.teamBName || 'B팀',
          scoreA:
            m.status === 'pending' && !m.teamScoreA && !m.teamScoreB
              ? ''
              : String(m.teamScoreA ?? 0),
          scoreB:
            m.status === 'pending' && !m.teamScoreA && !m.teamScoreB
              ? ''
              : String(m.teamScoreB ?? 0),
          status: isDone ? 'finished' : isPlaying ? 'playing' : 'pending',
          isPlayable: playable,
          players,
          referee: '',
          searchText: `단체전 ${divName} ${gName} ${m.teamAName || ''} ${m.teamBName || ''} ${players.join(' ')}`.toLowerCase(),
        });
      });

      // 2) 단체전 본선 토너먼트 (단일 및 상위부·하위부 멀티 브래킷 모두 지원)
      const teamBracketDocs = extractTeamBracketDocsForStructure(str, bracketsMap);
      const isMultiTeamBrackets = teamBracketDocs.length > 1;
      teamBracketDocs.forEach(({ docId, bracketName, data: bDoc }) => {
        const rounds = Array.isArray(bDoc?.rounds) ? bDoc.rounds : [];
        const bracketLabelPrefix = isMultiTeamBrackets && bracketName ? `${bracketName} ` : '';
        rounds.forEach((rnd, rIdx) => {
          const roundName =
            rnd?.roundName || getRoundDisplayName(rounds.length, rIdx, (rnd?.matches || []).length);
          (rnd?.matches || []).forEach((m, mIdx) => {
            if (!m || m.isBye) return;
            const playable = Boolean(m.teamAId && m.teamBId);
            const isDone = m.status === 'finished' || Boolean(m.winnerTeamId);
            const isPlaying = !isDone && m.status === 'playing';
            const players = [
              ...(teamMembersByTeamId[m.teamAId] || []),
              ...(teamMembersByTeamId[m.teamBId] || []),
            ];
            collected.push({
              matchKey: makeTeamKnockoutMatchKey(docId, rIdx, mIdx),
              phase: 'team_knockout',
              eventType: 'team',
              stage: 'knockout',
              structureId: sid,
              divisionName: isMultiTeamBrackets && bracketName ? `${divName} (${bracketName})` : divName,
              groupId: `${docId}__KO_R${rIdx}`,
              groupName: `본선 ${bracketLabelPrefix}${roundName}`,
              matchOrder: mIdx + 1,
              teamAId: m.teamAId || null,
              teamBId: m.teamBId || null,
              sideA: m.teamAName || '대기',
              sideB: m.teamBName || '대기',
              scoreA:
                m.status === 'pending' && !m.teamScoreA && !m.teamScoreB
                  ? ''
                  : String(m.teamScoreA ?? 0),
              scoreB:
                m.status === 'pending' && !m.teamScoreA && !m.teamScoreB
                  ? ''
                  : String(m.teamScoreB ?? 0),
              status: isDone ? 'finished' : isPlaying ? 'playing' : 'pending',
              isPlayable: playable,
              players,
              referee: '',
              searchText: `단체전 본선 ${divName} ${bracketName || ''} ${roundName} ${m.teamAName || ''} ${m.teamBName || ''} ${players.join(' ')}`.toLowerCase(),
            });
          });
        });
      });
    } else {
      // 3) 개인전 부서 (ind_divisions/{structureId})
      const indDoc = indDivisionsMap?.[sid];
      const leagueSessions = Array.isArray(indDoc?.leagueSessions) ? indDoc.leagueSessions : [];
      leagueSessions.forEach((sess) => {
        (sess.matches || []).forEach((m, idx) => {
          if (!m || m.isVoid) return;
          const p1 = m.p1 || '';
          const p2 = m.p2 || '';
          const playable = isRealCompetitor(p1) && isRealCompetitor(p2);
          const isDone = Boolean(m.completed);
          const players = [normalizePurePlayerKey(p1), normalizePurePlayerKey(p2)].filter(Boolean);
          collected.push({
            matchKey: makeIndDivLeagueMatchKey(sid, sess.id, m.id),
            phase: 'ind_league',
            eventType: 'individual',
            stage: 'league',
            structureId: sid,
            divisionName: divName,
            groupId: `${sid}__${sess.id}`,
            groupName: sess.name || '1조',
            matchOrder: (m.orgIdx ?? idx) + 1,
            sideA: p1,
            sideB: p2,
            scoreA: m.s1 !== undefined && m.s1 !== null ? String(m.s1) : '',
            scoreB: m.s2 !== undefined && m.s2 !== null ? String(m.s2) : '',
            status: isDone ? 'finished' : 'pending',
            isPlayable: playable,
            players,
            referee: m.referee || m.ref || '',
            searchText: `개인전 ${divName} ${sess.name || ''} ${p1} ${p2}`.toLowerCase(),
          });
        });
      });

      // 4) 개인전 본선 토너먼트
      const safePrefix = `${toSafeDocId(sid)}__`;
      const tourneySessions = Array.isArray(indDoc?.tourneySessions) ? indDoc.tourneySessions : [];
      tourneySessions.forEach((ts) => {
        const scopedId = `${safePrefix}${toSafeDocId(ts.name)}`;
        const subDoc = bracketsMap?.[scopedId];
        let rounds = deserializeRoundsFromFirestore(ts.rounds, ts.roundsMap);
        if (rounds.length === 0 && subDoc) {
          rounds = deserializeRoundsFromFirestore(subDoc.rounds, subDoc.roundsMap);
        }
        rounds.forEach((rnd, rIdx) => {
          const roundName = getRoundDisplayName(rounds.length, rIdx, (rnd || []).length);
          (rnd || []).forEach((m, mIdx) => {
            if (!m || m.p1 === 'BYE' || m.p2 === 'BYE') return;
            const p1 = m.p1 || 'WAITING';
            const p2 = m.p2 || 'WAITING';
            const playable = isRealCompetitor(p1) && isRealCompetitor(p2);
            const isDone = Boolean(m.winner && isRealCompetitor(m.winner));
            const players = [normalizePurePlayerKey(p1), normalizePurePlayerKey(p2)].filter(Boolean);
            collected.push({
              matchKey: makeIndKnockoutMatchKey(sid, ts.id, rIdx, mIdx),
              phase: 'ind_knockout',
              eventType: 'individual',
              stage: 'knockout',
              structureId: sid,
              divisionName: divName,
              groupId: `${sid}__${ts.id}_R${rIdx}`,
              groupName: `${ts.name || '본선'} ${roundName}`,
              matchOrder: mIdx + 1,
              sideA: p1 === 'WAITING' ? '대기' : p1,
              sideB: p2 === 'WAITING' ? '대기' : p2,
              scoreA: m.s1 !== undefined && m.s1 !== null ? String(m.s1) : '',
              scoreB: m.s2 !== undefined && m.s2 !== null ? String(m.s2) : '',
              status: isDone ? 'finished' : 'pending',
              isPlayable: playable,
              players,
              referee: '',
              searchText: `개인전 본선 ${divName} ${ts.name || ''} ${roundName} ${p1} ${p2}`.toLowerCase(),
            });
          });
        });
      });
    }
  });

  return collected;
};

// =========================================================
// 5. 배정·중복 방지·우선순위 매칭 엔진
// =========================================================
export const getAllTableCells = (boardData) => {
  const list = [];
  (boardData?.floors || []).forEach((fl) => {
    (fl.cells || []).forEach((c) => {
      if (c.type === CELL_TYPES.TABLE) {
        list.push({ ...c, floorName: fl.name });
      }
    });
  });
  return list;
};

export const getBusyPlayerSet = (boardData, excludeCellIds = null) => {
  const busy = new Set();
  const excludeSet =
    excludeCellIds instanceof Set
      ? excludeCellIds
      : Array.isArray(excludeCellIds)
      ? new Set(excludeCellIds.filter(Boolean))
      : excludeCellIds
      ? new Set([excludeCellIds])
      : null;
  (boardData?.floors || []).forEach((fl) => {
    (fl.cells || []).forEach((c) => {
      if (c.type !== CELL_TYPES.TABLE || (excludeSet && excludeSet.has(c.cellId))) return;
      if (
        (c.status === TABLE_STATUS.CALLING || c.status === TABLE_STATUS.PLAYING) &&
        c.currentMatch
      ) {
        (c.currentMatch.players || []).forEach((p) => {
          if (p) busy.add(p);
        });
      }
    });
  });
  return busy;
};

export const getAssignedMatchKeySet = (boardData) => {
  const keys = new Set();
  (boardData?.floors || []).forEach((fl) => {
    (fl.cells || []).forEach((c) => {
      if (c.type !== CELL_TYPES.TABLE) return;
      if (c.currentMatch?.matchKey) keys.add(c.currentMatch.matchKey);
      (c.queue || []).forEach((q) => {
        if (q?.matchKey) keys.add(q.matchKey);
      });
    });
  });
  return keys;
};

export const hasPlayerConflict = (match, busySet) => {
  if (!match || !busySet || busySet.size === 0) return false;
  return (match.players || []).some((p) => p && busySet.has(p));
};

export const sortMatchesByPriority = (matches = [], phasePriority = DEFAULT_PHASE_PRIORITY) => {
  const orderMap = {};
  (phasePriority || DEFAULT_PHASE_PRIORITY).forEach((p, idx) => {
    orderMap[p] = idx;
  });
  return [...matches].sort((a, b) => {
    const pa = orderMap[a.phase] ?? 99;
    const pb = orderMap[b.phase] ?? 99;
    if (pa !== pb) return pa - pb;
    const divCmp = String(a.divisionName || '').localeCompare(String(b.divisionName || ''), 'ko', { numeric: true });
    if (divCmp !== 0) return divCmp;
    const grpCmp = String(a.groupName || '').localeCompare(String(b.groupName || ''), 'ko', { numeric: true });
    if (grpCmp !== 0) return grpCmp;
    return (a.matchOrder || 0) - (b.matchOrder || 0);
  });
};

// 특정 경기 스냅샷 경량화 (Firestore 저장 크기 최적화)
export const toMatchSnapshot = (m) => {
  if (!m) return null;
  return {
    matchKey: m.matchKey,
    phase: m.phase,
    eventType: m.eventType,
    stage: m.stage,
    structureId: m.structureId || null,
    divisionName: m.divisionName || '',
    groupId: m.groupId || null,
    groupName: m.groupName || '',
    matchOrder: m.matchOrder || 1,
    teamAId: m.teamAId || null,
    teamBId: m.teamBId || null,
    sideA: m.sideA || '',
    sideB: m.sideB || '',
    scoreA: m.scoreA || '',
    scoreB: m.scoreB || '',
    players: Array.isArray(m.players) ? m.players : [],
    referee: m.referee || '',
  };
};

// 1~2개 테이블 조합 표시명 생성 (예: ['1','2'] -> '1·2번', 구장명 자유 반영)
export const formatCombinedTableLabel = (cells = [], hasTwoFloors = false) => {
  const valid = (cells || []).filter(Boolean);
  if (valid.length === 0) return '';
  if (valid.length === 1) {
    const c = valid[0];
    return c.label || (c.tableNo ? `${c.tableNo}번` : '');
  }
  const sorted = [...valid].sort((a, b) => {
    if ((a.floor || 1) !== (b.floor || 1)) return (a.floor || 1) - (b.floor || 1);
    return String(a.tableNo || a.label || '').localeCompare(
      String(b.tableNo || b.label || ''),
      'ko',
      { numeric: true }
    );
  });
  const sameFloor = sorted.every((c) => (c.floor || 1) === (sorted[0].floor || 1));
  if (sameFloor) {
    const nos = sorted
      .map((c) => String(c.tableNo || c.label || '').replace(/번$/, '').trim())
      .filter(Boolean);
    return nos.length > 0 ? `${nos.join('·')}번` : sorted.map((c) => c.label).join('·');
  }
  return sorted
    .map((c) => {
      const prefix = hasTwoFloors && c.floorName ? `${c.floorName} ` : '';
      return `${prefix}${c.label || `${c.tableNo}번`}`;
    })
    .join('·');
};

// 매치 키 -> 배정된 테이블 정보 조회 맵 (단독 1면 및 단체전 2면 연동 모두 지원)
export const buildTableLookupMap = (boardData) => {
  const map = {};
  const hasTwoFloors = (boardData?.floors || []).length > 1;

  const registerEntry = (matchKey, cell, floorObj, status, queuePosition) => {
    if (!matchKey) return;
    const singleLabel = cell.label || (cell.tableNo ? `${cell.tableNo}번` : '');
    const existing = map[matchKey];
    if (!existing) {
      map[matchKey] = {
        cellId: cell.cellId,
        cellIds: [cell.cellId],
        floor: floorObj.floor,
        floorName: floorObj.name || (floorObj.floor === 1 ? '주경기장' : '보조구장'),
        tableNo: cell.tableNo || '',
        tableNos: cell.tableNo ? [cell.tableNo] : [],
        label: cell.pairedTableLabel || singleLabel,
        isPaired: Boolean(cell.pairedCellId),
        status,
        queuePosition,
      };
      return;
    }

    // 이미 다른 테이블(2면 연동 파트너)에 등록된 동일 매치인 경우 병합
    if (!existing.cellIds.includes(cell.cellId)) {
      existing.cellIds.push(cell.cellId);
      if (cell.tableNo && !existing.tableNos.includes(cell.tableNo)) {
        existing.tableNos.push(cell.tableNo);
      }
      existing.isPaired = true;
      if (cell.pairedTableLabel) {
        existing.label = cell.pairedTableLabel;
      } else {
        const sortedNos = [...existing.tableNos].sort((a, b) =>
          String(a).localeCompare(String(b), 'ko', { numeric: true })
        );
        if (sortedNos.length >= 2) {
          existing.label = `${sortedNos.join('·')}번`;
        }
      }
      // 진행/호출 상태를 대기 상태보다 우선 반영
      if (existing.status === 'queued' && status !== 'queued') {
        existing.status = status;
        existing.queuePosition = queuePosition;
      }
    }
  };

  (boardData?.floors || []).forEach((fl) => {
    (fl.cells || []).forEach((c) => {
      if (c.type !== CELL_TYPES.TABLE) return;
      if (c.currentMatch?.matchKey) {
        registerEntry(c.currentMatch.matchKey, c, fl, c.status, 0);
      }
      (c.queue || []).forEach((q, idx) => {
        if (q?.matchKey) {
          registerEntry(q.matchKey, c, fl, 'queued', idx + 1);
        }
      });
    });
  });

  // 2층 구장이고 pairedTableLabel에 이미 '1F '가 붙어있지 않은 경우 일관성 유지
  if (hasTwoFloors) {
    Object.values(map).forEach((info) => {
      if (info.label && /^(\d+F|\d+층)\s/.test(info.label)) {
        info.hasFloorInLabel = true;
      }
    });
  }

  return map;
};

// UI 뱃지 / 경기 기록지용 배정 테이블 표시 문자열 생성 (층 하드코딩 없이 구장명 유연 반영)
export const formatTableBadgeText = (
  tableInfo,
  hasTwoFloors = false,
  { includeQueue = true, forPrint = false } = {}
) => {
  if (!tableInfo) return '';
  const baseLabel =
    tableInfo.label || (tableInfo.tableNo ? `${tableInfo.tableNo}번` : '');
  if (!baseLabel) return '';
  const hallName = String(tableInfo.floorName || '').trim();
  const alreadyHasHall = Boolean(hallName && baseLabel.startsWith(hallName));
  const hallPrefix =
    hasTwoFloors && hallName && !alreadyHasHall
      ? forPrint
        ? `${hallName} `
        : hallName.length <= 6
        ? `${hallName} `
        : `${hallName.slice(0, 5)}… `
      : '';
  const queueSuffix =
    includeQueue && tableInfo.status === 'queued' && tableInfo.queuePosition > 0
      ? forPrint
        ? ` (순번 ${tableInfo.queuePosition})`
        : `(대기${tableInfo.queuePosition})`
      : '';
  return `${hallPrefix}${baseLabel}${queueSuffix}`;
};

// 한 조의 경기들이 단일 테이블에 배정되어 있을 때 조 헤더용 대표 테이블 라벨 반환
export const resolveGroupTableLabel = (
  matchKeys = [],
  tableLookupMap = {},
  hasTwoFloors = false
) => {
  if (!Array.isArray(matchKeys) || matchKeys.length === 0 || !tableLookupMap) return '';
  const labels = new Set();
  matchKeys.forEach((k) => {
    const info = tableLookupMap[k];
    if (info) {
      const txt = formatTableBadgeText(info, hasTwoFloors, {
        includeQueue: false,
        forPrint: true,
      });
      if (txt) labels.add(txt);
    }
  });
  if (labels.size === 1) return Array.from(labels)[0];
  return '';
};

// 호출 알림 티커 항목 추가 헬퍼 (isRecall 지원 + 팀 ID 전달)
export const appendRecentCall = (
  recentCalls = [],
  cell,
  floorObj,
  matchSnap,
  nowMs = Date.now(),
  overrideTableLabel = '',
  { isRecall = false, callDestination = '' } = {}
) => {
  const resolvedLabel =
    overrideTableLabel || cell.pairedTableLabel || cell.label || `${cell.tableNo}번`;
  const entry = {
    id: `call_${nowMs}_${cell.cellId}${isRecall ? '_recall' : ''}${callDestination ? `_${callDestination}` : ''}`,
    cellId: cell.cellId,
    floor: floorObj?.floor || cell.floor || 1,
    floorName: floorObj?.name || '',
    tableNo: cell.tableNo || '',
    tableLabel: resolvedLabel,
    phase: matchSnap.phase,
    divisionName: matchSnap.divisionName || '',
    groupName: matchSnap.groupName || '',
    teamAId: matchSnap.teamAId || null,
    teamBId: matchSnap.teamBId || null,
    sideA: matchSnap.sideA || '',
    sideB: matchSnap.sideB || '',
    isRecall: Boolean(isRecall),
    ...(callDestination ? { callDestination } : {}),
    calledAt: nowMs,
  };
  const deduped = (recentCalls || []).filter(
    (x) =>
      x.cellId !== cell.cellId &&
      (!cell.pairedCellId || x.cellId !== cell.pairedCellId) &&
      x.tableLabel !== resolvedLabel
  );
  return [entry, ...deduped].slice(0, 8);
};

// =========================================================
// 5-B. 조별 테이블 지정 엔진 (개인전 1조=1테이블 / 단체전 1조=2테이블 동시 연동)
// =========================================================
export const collectLeagueGroups = (allMatches = []) => {
  const map = {};
  (allMatches || [])
    .filter((m) => m && m.stage === 'league' && m.isPlayable)
    .forEach((m) => {
      const groupKey = `${m.phase}::${m.groupId || m.groupName}`;
      if (!map[groupKey]) {
        map[groupKey] = {
          groupKey,
          phase: m.phase,
          eventType: m.eventType,
          structureId: m.structureId || null,
          divisionName: m.divisionName || '',
          groupId: m.groupId || null,
          groupName: m.groupName || '',
          allMatches: [],
          remainingMatches: [],
          totalCount: 0,
          doneCount: 0,
          remainingCount: 0,
        };
      }
      const g = map[groupKey];
      g.allMatches.push(m);
      g.totalCount += 1;
      if (m.status === 'finished') {
        g.doneCount += 1;
      } else {
        g.remainingMatches.push(m);
        g.remainingCount += 1;
      }
    });

  return Object.values(map)
    .map((g) => ({
      ...g,
      allMatches: [...g.allMatches].sort((a, b) => (a.matchOrder || 0) - (b.matchOrder || 0)),
      remainingMatches: [...g.remainingMatches].sort((a, b) => (a.matchOrder || 0) - (b.matchOrder || 0)),
    }))
    .sort((a, b) => {
      const pCmp = String(a.phase).localeCompare(String(b.phase));
      if (pCmp !== 0) return pCmp;
      const dCmp = String(a.divisionName).localeCompare(String(b.divisionName), 'ko', { numeric: true });
      if (dCmp !== 0) return dCmp;
      return String(a.groupName).localeCompare(String(b.groupName), 'ko', { numeric: true });
    });
};

// 특정 조(개인전 1면 또는 단체전 2면)를 지정된 테이블(1개 또는 2개)에 배정
export const assignGroupMatchesToTables = ({
  boardData,
  group,
  targetCellIds = [],
  actorName = '운영자',
  nowMs = Date.now(),
}) => {
  if (!boardData || !group || !Array.isArray(targetCellIds) || targetCellIds.length === 0) {
    return boardData;
  }

  const uniqueTargetIds = Array.from(new Set(targetCellIds.filter(Boolean))).slice(0, 2);
  if (uniqueTargetIds.length === 0) return boardData;

  const hasTwoFloors = (boardData.floors || []).length > 1;
  const cellIndex = {};
  (boardData.floors || []).forEach((fl) => {
    (fl.cells || []).forEach((c) => {
      if (c.type === CELL_TYPES.TABLE) {
        cellIndex[c.cellId] = { cell: c, floorObj: fl };
      }
    });
  });

  const targetEntries = uniqueTargetIds.map((id) => cellIndex[id]).filter(Boolean);
  if (targetEntries.length === 0) return boardData;

  const isPaired = targetEntries.length === 2;
  const pairLabel = isPaired
    ? formatCombinedTableLabel(
        targetEntries.map((t) => ({
          ...t.cell,
          floor: t.floorObj.floor,
          floorName: t.floorObj.name || '',
        })),
        hasTwoFloors
      )
    : '';

  const targetIdSet = new Set(targetEntries.map((t) => t.cell.cellId));
  // 기존에 타겟 테이블과 묶여 있던 구 파트너들도 연동 해제 대상
  const oldPartnerIds = new Set();
  targetEntries.forEach((t) => {
    if (t.cell.pairedCellId && !targetIdSet.has(t.cell.pairedCellId)) {
      oldPartnerIds.add(t.cell.pairedCellId);
    }
  });

  const groupMatches = (group.remainingMatches || []).map(toMatchSnapshot);
  const groupMatchKeySet = new Set(
    (group.allMatches || []).map((m) => m.matchKey)
  );
  const [firstMatch, ...restMatches] = groupMatches;
  const groupLabel = `${PHASE_META[group.phase]?.label || ''} · ${group.groupName}`;

  let nextRecentCalls = [...(boardData.recentCalls || [])];
  const nextGlobalQueue = (boardData.globalQueue || []).filter(
    (q) => !groupMatchKeySet.has(q?.matchKey)
  );

  const nextFloors = (boardData.floors || []).map((fl) => ({
    ...fl,
    cells: (fl.cells || []).map((c) => {
      if (c.type !== CELL_TYPES.TABLE) return c;

      // 1) 새로 지정된 타겟 테이블(1개 또는 2개)
      if (targetIdSet.has(c.cellId)) {
        const partnerId = isPaired
          ? targetEntries.find((t) => t.cell.cellId !== c.cellId)?.cell?.cellId || null
          : null;
        if (firstMatch) {
          return {
            ...c,
            status: TABLE_STATUS.CALLING,
            currentMatch: firstMatch,
            calledAt: nowMs,
            startedAt: null,
            queue: restMatches,
            pairedCellId: partnerId,
            pairedTableLabel: pairLabel,
            assignedGroupKey: group.groupKey,
            assignedGroupLabel: groupLabel,
          };
        }
        return {
          ...c,
          status: TABLE_STATUS.IDLE,
          currentMatch: null,
          calledAt: null,
          startedAt: null,
          queue: [],
          pairedCellId: partnerId,
          pairedTableLabel: pairLabel,
          assignedGroupKey: group.groupKey,
          assignedGroupLabel: groupLabel,
        };
      }

      // 2) 기존에 이 조가 배정돼 있었거나, 타겟과 묶여 있던 구 파트너 테이블 정리
      let updated = { ...c };
      let changed = false;

      if (oldPartnerIds.has(c.cellId)) {
        updated.pairedCellId = null;
        updated.pairedTableLabel = '';
        changed = true;
      }

      if (updated.assignedGroupKey === group.groupKey) {
        updated.assignedGroupKey = '';
        updated.assignedGroupLabel = '';
        updated.pairedCellId = null;
        updated.pairedTableLabel = '';
        changed = true;
      }

      const filteredQ = (updated.queue || []).filter((q) => !groupMatchKeySet.has(q?.matchKey));
      if (filteredQ.length !== (updated.queue || []).length) {
        updated.queue = filteredQ;
        changed = true;
      }

      if (updated.currentMatch && groupMatchKeySet.has(updated.currentMatch.matchKey)) {
        updated.currentMatch = null;
        updated.status = TABLE_STATUS.IDLE;
        updated.calledAt = null;
        updated.startedAt = null;
        updated.pairedCellId = null;
        updated.pairedTableLabel = '';
        changed = true;
      }

      return changed ? updated : c;
    }),
  }));

  if (firstMatch) {
    const primary = targetEntries[0];
    nextRecentCalls = appendRecentCall(
      nextRecentCalls,
      {
        ...primary.cell,
        pairedCellId: isPaired ? targetEntries[1].cell.cellId : null,
        pairedTableLabel: pairLabel,
      },
      primary.floorObj,
      firstMatch,
      nowMs,
      pairLabel
    );
  }

  return {
    ...boardData,
    floors: nextFloors,
    globalQueue: nextGlobalQueue,
    recentCalls: nextRecentCalls,
    updatedAt: nowMs,
    updatedBy: actorName,
  };
};

// 특정 조의 테이블 배정 해제 (단독/2면 연동 모두 깔끔히 해제)
export const unassignGroupFromBoard = ({
  boardData,
  group,
  actorName = '운영자',
  nowMs = Date.now(),
}) => {
  if (!boardData || !group) return boardData;
  const groupKey = group.groupKey;
  const matchKeys = new Set((group.allMatches || []).map((m) => m.matchKey));

  const nextFloors = (boardData.floors || []).map((fl) => ({
    ...fl,
    cells: (fl.cells || []).map((c) => {
      if (c.type !== CELL_TYPES.TABLE) return c;
      const isGroupCell =
        c.assignedGroupKey === groupKey ||
        (c.currentMatch && matchKeys.has(c.currentMatch.matchKey));
      const filteredQ = (c.queue || []).filter((q) => !matchKeys.has(q?.matchKey));
      if (!isGroupCell && filteredQ.length === (c.queue || []).length) return c;

      if (isGroupCell) {
        return {
          ...c,
          status: TABLE_STATUS.IDLE,
          currentMatch: null,
          calledAt: null,
          startedAt: null,
          queue: filteredQ,
          pairedCellId: null,
          pairedTableLabel: '',
          assignedGroupKey: '',
          assignedGroupLabel: '',
        };
      }
      return { ...c, queue: filteredQ };
    }),
  }));

  return {
    ...boardData,
    floors: nextFloors,
    updatedAt: nowMs,
    updatedBy: actorName,
  };
};

// 미배정 조 일괄 자동 테이블 배정 (개인전: 1조=1테이블 / 단체전: 1조=2테이블 짝 배정)
export const autoAssignGroupsToTables = ({
  boardData,
  allMatches = [],
  phase = 'ind_league',
  tablesPerGroup = 1,
  actorName = '운영자',
  nowMs = Date.now(),
}) => {
  if (!boardData) return { nextBoard: boardData, assignedGroups: 0 };

  const groups = collectLeagueGroups(allMatches).filter(
    (g) => g.phase === phase && g.remainingCount > 0
  );
  const lookup = buildTableLookupMap(boardData);

  // 이미 어떤 경기라도 테이블에 배정된 조는 건너뜀
  const unassignedGroups = groups.filter(
    (g) => !g.remainingMatches.some((m) => Boolean(lookup[m.matchKey]))
  );
  if (unassignedGroups.length === 0) {
    return { nextBoard: boardData, assignedGroups: 0 };
  }

  // 층별 빈 테이블 목록 추출 (번호 자연 정렬)
  const idleByFloor = (boardData.floors || []).map((fl) =>
    (fl.cells || [])
      .filter(
        (c) =>
          c.type === CELL_TYPES.TABLE &&
          c.status === TABLE_STATUS.IDLE &&
          !c.currentMatch &&
          !c.pairedCellId &&
          (c.queue || []).length === 0
      )
      .sort((a, b) =>
        String(a.tableNo || a.label || '').localeCompare(
          String(b.tableNo || b.label || ''),
          'ko',
          { numeric: true }
        )
      )
      .map((c) => c.cellId)
  );

  // 할당 슬롯 구성 (1테이블 단위 또는 같은 층 우선 2테이블 짝 단위)
  const slots = [];
  if (tablesPerGroup === 2) {
    const leftovers = [];
    idleByFloor.forEach((ids) => {
      for (let i = 0; i + 1 < ids.length; i += 2) {
        slots.push([ids[i], ids[i + 1]]);
      }
      if (ids.length % 2 === 1) {
        leftovers.push(ids[ids.length - 1]);
      }
    });
    for (let i = 0; i + 1 < leftovers.length; i += 2) {
      slots.push([leftovers[i], leftovers[i + 1]]);
    }
  } else {
    idleByFloor.forEach((ids) => {
      ids.forEach((id) => slots.push([id]));
    });
  }

  let curBoard = boardData;
  let assignedGroups = 0;

  for (let i = 0; i < unassignedGroups.length && i < slots.length; i += 1) {
    curBoard = assignGroupMatchesToTables({
      boardData: curBoard,
      group: unassignedGroups[i],
      targetCellIds: slots[i],
      actorName,
      nowMs: nowMs + i,
    });
    assignedGroups += 1;
  }

  return { nextBoard: curBoard, assignedGroups };
};

// 전체 테이블 비우기 (진행·호출 경기, 대기열, 2면 연동, 최근 호출 티커 모두 초기화 · 구조도와 사용중지 유지)
export const clearAllTablesBoard = (boardData, actorName = '운영자', nowMs = Date.now()) => {
  if (!boardData || !Array.isArray(boardData.floors)) return boardData;
  const nextFloors = boardData.floors.map((fl) => ({
    ...fl,
    cells: (fl.cells || []).map((c) => {
      if (c.type !== CELL_TYPES.TABLE) return c;
      if (c.status === TABLE_STATUS.DISABLED) return c;
      return {
        ...c,
        status: TABLE_STATUS.IDLE,
        currentMatch: null,
        calledAt: null,
        startedAt: null,
        queue: [],
        lastFinishedMatch: null,
        pairedCellId: null,
        pairedTableLabel: '',
        assignedGroupKey: '',
        assignedGroupLabel: '',
      };
    }),
  }));
  return {
    ...boardData,
    floors: nextFloors,
    globalQueue: [],
    recentCalls: [],
    updatedAt: nowMs,
    updatedBy: actorName,
  };
};

// 빈 테이블 일괄 자동 배정 (진행 단계 우선순위 + 구역 전담 + 선수 중복 방지)
export const autoFillIdleTables = ({
  boardData,
  allMatches = [],
  phaseFilter = 'all',
  actorName = '운영자',
  nowMs = Date.now(),
}) => {
  if (!boardData || !Array.isArray(boardData.floors)) return { nextBoard: boardData, assignedCount: 0 };

  const assignedKeys = getAssignedMatchKeySet(boardData);
  const busySet = getBusyPlayerSet(boardData);

  const availableMatches = sortMatchesByPriority(
    allMatches.filter((m) => {
      if (!m.isPlayable || m.status === 'finished') return false;
      if (assignedKeys.has(m.matchKey)) return false;
      if (phaseFilter && phaseFilter !== 'all' && m.phase !== phaseFilter) return false;
      return true;
    }),
    boardData.phasePriority || DEFAULT_PHASE_PRIORITY
  );

  let assignedCount = 0;
  let nextRecentCalls = [...(boardData.recentCalls || [])];

  // 2면 연동 테이블 쌍을 안전하게 동시 처리하기 위한 셀 인덱스 구축
  const nextFloors = boardData.floors.map((fl) => ({
    ...fl,
    cells: (fl.cells || []).map((cell) => ({ ...cell })),
  }));
  const cellLookup = {};
  nextFloors.forEach((fl) => {
    fl.cells.forEach((cell) => {
      cellLookup[cell.cellId] = { cell, fl };
    });
  });

  const handledPairedIds = new Set();

  nextFloors.forEach((fl) => {
    fl.cells.forEach((cell, cIdx) => {
      if (cell.type !== CELL_TYPES.TABLE || cell.status !== TABLE_STATUS.IDLE) return;
      if (handledPairedIds.has(cell.cellId)) return;

      // 2면 연동 단체전 테이블 처리: 파트너와 함께 전용 대기열에서만 동시 승격 (중복 호출·단독 경기 혼입 원천 차단)
      if (cell.pairedCellId) {
        const partnerEntry = cellLookup[cell.pairedCellId];
        handledPairedIds.add(cell.cellId);
        if (partnerEntry) handledPairedIds.add(partnerEntry.cell.cellId);

        if (
          !partnerEntry ||
          partnerEntry.cell.type !== CELL_TYPES.TABLE ||
          partnerEntry.cell.status !== TABLE_STATUS.IDLE
        ) {
          return;
        }

        const cellQueue = [...(cell.queue || [])];
        const qIdx = cellQueue.findIndex((q) => !hasPlayerConflict(q, busySet));
        if (qIdx >= 0) {
          const picked = cellQueue.splice(qIdx, 1)[0];
          (picked.players || []).forEach((p) => busySet.add(p));
          assignedCount += 1;
          nextRecentCalls = appendRecentCall(
            nextRecentCalls,
            cell,
            fl,
            picked,
            nowMs,
            cell.pairedTableLabel || ''
          );
          const patch = {
            status: TABLE_STATUS.CALLING,
            currentMatch: picked,
            calledAt: nowMs,
            startedAt: null,
            queue: cellQueue,
          };
          fl.cells[cIdx] = { ...cell, ...patch };
          const pFloor = partnerEntry.fl;
          const pIdx = pFloor.cells.findIndex((x) => x.cellId === partnerEntry.cell.cellId);
          if (pIdx >= 0) {
            pFloor.cells[pIdx] = { ...pFloor.cells[pIdx], ...patch };
          }
        }
        return;
      }

      // 1순위: 해당 단독 테이블의 대기열(queue)에 예약된 경기 중 중복 없는 첫 경기
      const cellQueue = [...(cell.queue || [])];
      const qIdx = cellQueue.findIndex((q) => !hasPlayerConflict(q, busySet));
      if (qIdx >= 0) {
        const picked = cellQueue.splice(qIdx, 1)[0];
        (picked.players || []).forEach((p) => busySet.add(p));
        assignedCount += 1;
        nextRecentCalls = appendRecentCall(nextRecentCalls, cell, fl, picked, nowMs);
        fl.cells[cIdx] = {
          ...cell,
          status: TABLE_STATUS.CALLING,
          currentMatch: picked,
          calledAt: nowMs,
          startedAt: null,
          queue: cellQueue,
        };
        return;
      }

      // 2순위: 미배정 대기 경기 중 구역(zoneTag) 일치 & 선수 중복 없는 최우선 경기
      const matchIdx = availableMatches.findIndex((m) => {
        if (assignedKeys.has(m.matchKey)) return false;
        if (hasPlayerConflict(m, busySet)) return false;
        if (cell.zoneTag) {
          return m.phase === cell.zoneTag || m.structureId === cell.zoneTag;
        }
        return true;
      });

      if (matchIdx < 0) return;

      const pickedMatch = availableMatches.splice(matchIdx, 1)[0];
      const snap = toMatchSnapshot(pickedMatch);
      assignedKeys.add(snap.matchKey);
      (snap.players || []).forEach((p) => busySet.add(p));
      assignedCount += 1;
      nextRecentCalls = appendRecentCall(nextRecentCalls, cell, fl, snap, nowMs);

      fl.cells[cIdx] = {
        ...cell,
        status: TABLE_STATUS.CALLING,
        currentMatch: snap,
        calledAt: nowMs,
        startedAt: null,
      };
    });
  });

  return {
    assignedCount,
    nextBoard: {
      ...boardData,
      floors: nextFloors,
      recentCalls: nextRecentCalls,
      updatedAt: nowMs,
      updatedBy: actorName,
    },
  };
};

// =========================================================
// 6. 핵심 트리거 ④: 경기 종료 결과 저장 시 자동 다음 경기 호출 (Firestore 트랜잭션)
// =========================================================
export const notifyTableBoardMatchFinished = async ({
  db,
  tournamentId,
  matchKey,
  scoreA = '',
  scoreB = '',
  winnerLabel = '',
  actorName = '시스템',
}) => {
  if (!db || !tournamentId || !matchKey) return { updated: false };

  const boardRef = doc(db, 'tournaments', tournamentId, 'table_board', 'main');

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(boardRef);
      if (!snap.exists()) return { updated: false };

      const board = snap.data();
      if (!Array.isArray(board?.floors)) return { updated: false };

      const nowMs = Date.now();
      const autoMode = board.autoAssignMode || AUTO_ASSIGN_MODES.FULL_AUTO;

      const matchedTargets = [];
      let removedFromQueues = false;

      // 1) 완료된 경기가 배정된 모든 테이블 탐색(단독 1면 또는 단체전 2면 연동) + 타 대기열 중복 정리
      const nextFloors = board.floors.map((fl, fIdx) => ({
        ...fl,
        cells: (fl.cells || []).map((cell, cIdx) => {
          if (cell.type !== CELL_TYPES.TABLE) return cell;
          if (cell.currentMatch?.matchKey === matchKey) {
            matchedTargets.push({ fIdx, cIdx, cellId: cell.cellId });
          }
          const origQueue = cell.queue || [];
          const filteredQueue = origQueue.filter((q) => q?.matchKey !== matchKey);
          if (filteredQueue.length !== origQueue.length) {
            removedFromQueues = true;
            return { ...cell, queue: filteredQueue };
          }
          return cell;
        }),
      }));

      let nextGlobalQueue = (board.globalQueue || []).filter((q) => q?.matchKey !== matchKey);
      if (nextGlobalQueue.length !== (board.globalQueue || []).length) {
        removedFromQueues = true;
      }

      if (matchedTargets.length === 0) {
        if (!removedFromQueues) return { updated: false };
        tx.update(boardRef, sanitizeTableBoardForFirestore({
          floors: nextFloors,
          globalQueue: nextGlobalQueue,
          updatedAt: nowMs,
          updatedBy: actorName,
        }));
        return { updated: true, promoted: false };
      }

      const primaryTarget = matchedTargets[0];
      const targetFloor = nextFloors[primaryTarget.fIdx];
      const targetCell = targetFloor.cells[primaryTarget.cIdx];
      const isPairedMatch = matchedTargets.length >= 2 || Boolean(targetCell.pairedCellId);
      const excludeIds = new Set(matchedTargets.map((t) => t.cellId));
      if (targetCell.pairedCellId) excludeIds.add(targetCell.pairedCellId);

      const finishedSnapshot = {
        ...targetCell.currentMatch,
        scoreA: String(scoreA ?? ''),
        scoreB: String(scoreB ?? ''),
        winnerLabel: String(winnerLabel || ''),
        finishedAt: nowMs,
      };

      // 다른 테이블에서 현재 호출·진행 중인 선수 집합 (연동 파트너 테이블 제외)
      const busySet = getBusyPlayerSet({ floors: nextFloors }, excludeIds);
      const activeKeySet = getAssignedMatchKeySet({ floors: nextFloors });
      activeKeySet.delete(matchKey);

      let nextRecentCalls = [...(board.recentCalls || [])];
      let promotedMatch = null;
      let nextQueueAfter = [...(targetCell.queue || [])];
      let nextStatus = TABLE_STATUS.IDLE;
      let nextCurrentMatch = null;
      let nextCalledAt = null;
      let clearGroupLink = false;

      if (autoMode === AUTO_ASSIGN_MODES.FULL_AUTO) {
        // 1순위: 해당 테이블(또는 2면 연동 조) 전용 대기열에서 선수 중복 없는 다음 경기 승격
        const qIdx = nextQueueAfter.findIndex((q) => q && !hasPlayerConflict(q, busySet));
        if (qIdx >= 0) {
          promotedMatch = nextQueueAfter.splice(qIdx, 1)[0];
          nextStatus = TABLE_STATUS.CALLING;
          nextCurrentMatch = promotedMatch;
          nextCalledAt = nowMs;
        } else if (!isPairedMatch) {
          // 2순위: 단독 테이블이면 공용 대기열(globalQueue)에서 1순위 경기 승격
          const gIdx = nextGlobalQueue.findIndex((q) => {
            if (!q || activeKeySet.has(q.matchKey)) return false;
            if (hasPlayerConflict(q, busySet)) return false;
            if (targetCell.zoneTag) {
              return q.phase === targetCell.zoneTag || q.structureId === targetCell.zoneTag;
            }
            return true;
          });
          if (gIdx >= 0) {
            promotedMatch = nextGlobalQueue.splice(gIdx, 1)[0];
            nextStatus = TABLE_STATUS.CALLING;
            nextCurrentMatch = promotedMatch;
            nextCalledAt = nowMs;
          } else {
            nextStatus = TABLE_STATUS.IDLE;
            clearGroupLink = nextQueueAfter.length === 0;
          }
        } else {
          // 2면 연동 단체전: 대기열에 남은 경기가 있으면(예: 타 부서 선수 중복으로 임시 대기) 연동 유지!
          // 조 경기가 완전히 소진되었을 때(nextQueueAfter.length === 0)만 두 테이블 연동 해제
          nextStatus = TABLE_STATUS.IDLE;
          clearGroupLink = nextQueueAfter.length === 0;
        }

        if (promotedMatch) {
          nextRecentCalls = appendRecentCall(
            nextRecentCalls,
            targetCell,
            targetFloor,
            promotedMatch,
            nowMs,
            targetCell.pairedTableLabel || ''
          );
        }
      } else if (autoMode === AUTO_ASSIGN_MODES.SEMI_AUTO) {
        nextStatus = TABLE_STATUS.FINISHED_WAIT;
        nextCurrentMatch = finishedSnapshot;
        nextCalledAt = targetCell.calledAt || nowMs;
      } else {
        nextStatus = TABLE_STATUS.IDLE;
        clearGroupLink = nextQueueAfter.length === 0;
      }

      // 매칭된 모든 테이블(단독 1면 또는 연동 2면)에 동일한 전환 상태를 일괄 반영
      matchedTargets.forEach(({ fIdx, cIdx }) => {
        const cur = nextFloors[fIdx].cells[cIdx];
        nextFloors[fIdx].cells[cIdx] = {
          ...cur,
          status: nextStatus,
          currentMatch: nextCurrentMatch,
          calledAt: nextCalledAt,
          startedAt: null,
          queue: nextQueueAfter,
          lastFinishedMatch: finishedSnapshot,
          ...(clearGroupLink
            ? {
                pairedCellId: null,
                pairedTableLabel: '',
                assignedGroupKey: '',
                assignedGroupLabel: '',
              }
            : {}),
        };
      });

      tx.update(
        boardRef,
        sanitizeTableBoardForFirestore({
          floors: nextFloors,
          globalQueue: nextGlobalQueue,
          recentCalls: nextRecentCalls,
          updatedAt: nowMs,
          updatedBy: actorName,
        })
      );

      return {
        updated: true,
        promoted: Boolean(promotedMatch),
        tableNo: targetCell.tableNo,
        nextMatch: promotedMatch,
      };
    });
  } catch (err) {
    // 권한 부족·네트워크 지연 시 본 점수 저장을 방해하지 않도록 조용히 경고 로그만 출력
    console.warn('TableBoard auto-advance skipped:', err?.message || err);
    return { updated: false, error: err?.message || '' };
  }
};
