// src/team/tableBoardUtils.js
// v11.1 경기 진행 테이블 현황 관리(코트 배정판) 핵심 엔진
// - 단일 구장(1층) 기본 + 2층(보조구장) 구조도 격자 생성·리사이즈·자동 넘버링
// - 개인전(레거시·다중부서 예선/본선) + 단체전(예선/본선) 전 종목 통합 경기 수집
// - 진행 우선순위(개인 예선 -> 개인 본선 -> 단체 예선 -> 단체 본선) & 선수 중복 출전 방지
// - 경기 결과 저장 시 자동 다음 경기 호출(트랜잭션) + 직전 경기 복구 안전장치

import { doc, runTransaction } from 'firebase/firestore';
import { extractLeagueMatches } from './firestoreOptimizedUtils';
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
  floor1Name: '1층 주경기장',
  floor2Name: '2층 보조구장',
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
  name = '1층 주경기장',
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
    name: cfg.floor1Name || '1층 주경기장',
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
      name: cfg.floor2Name || '2층 보조구장',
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

      // 2) 단체전 본선 토너먼트
      const bDoc = bracketsMap?.[sid];
      const rounds = Array.isArray(bDoc?.rounds) ? bDoc.rounds : [];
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
            matchKey: makeTeamKnockoutMatchKey(sid, rIdx, mIdx),
            phase: 'team_knockout',
            eventType: 'team',
            stage: 'knockout',
            structureId: sid,
            divisionName: divName,
            groupId: `${sid}__KO_R${rIdx}`,
            groupName: `본선 ${roundName}`,
            matchOrder: mIdx + 1,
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
            searchText: `단체전 본선 ${divName} ${roundName} ${m.teamAName || ''} ${m.teamBName || ''} ${players.join(' ')}`.toLowerCase(),
          });
        });
      });
    } else {
      // 3) 개인전 부서 (ind_divisions/{structureId})
      const indDoc = indDivisionsMap?.[sid];
      const leagueSessions = Array.isArray(indDoc?.leagueSessions) ? indDoc.leagueSessions : [];
      leagueSessions.forEach((sess) => {
        (sess.matches || []).forEach((m, idx) => {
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

export const getBusyPlayerSet = (boardData, excludeCellId = null) => {
  const busy = new Set();
  (boardData?.floors || []).forEach((fl) => {
    (fl.cells || []).forEach((c) => {
      if (c.type !== CELL_TYPES.TABLE || c.cellId === excludeCellId) return;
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
    const divCmp = String(a.divisionName || '').localeCompare(String(b.divisionName || ''), 'ko');
    if (divCmp !== 0) return divCmp;
    const grpCmp = String(a.groupName || '').localeCompare(String(b.groupName || ''), 'ko');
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
    sideA: m.sideA || '',
    sideB: m.sideB || '',
    scoreA: m.scoreA || '',
    scoreB: m.scoreB || '',
    players: Array.isArray(m.players) ? m.players : [],
    referee: m.referee || '',
  };
};

// 매치 키 -> 배정된 테이블 정보 조회 맵 (현황판·기록지·대진 카드 공용)
export const buildTableLookupMap = (boardData) => {
  const map = {};
  (boardData?.floors || []).forEach((fl) => {
    (fl.cells || []).forEach((c) => {
      if (c.type !== CELL_TYPES.TABLE) return;
      const baseInfo = {
        cellId: c.cellId,
        floor: fl.floor,
        floorName: fl.name || `${fl.floor}층`,
        tableNo: c.tableNo || '',
        label: c.label || (c.tableNo ? `${c.tableNo}번` : ''),
      };
      if (c.currentMatch?.matchKey) {
        map[c.currentMatch.matchKey] = {
          ...baseInfo,
          status: c.status,
          queuePosition: 0,
        };
      }
      (c.queue || []).forEach((q, idx) => {
        if (q?.matchKey && !map[q.matchKey]) {
          map[q.matchKey] = {
            ...baseInfo,
            status: 'queued',
            queuePosition: idx + 1,
          };
        }
      });
    });
  });
  return map;
};

// UI 뱃지 / 경기 기록지용 배정 테이블 표시 문자열 생성
export const formatTableBadgeText = (
  tableInfo,
  hasTwoFloors = false,
  { includeQueue = true, forPrint = false } = {}
) => {
  if (!tableInfo) return '';
  const baseLabel =
    tableInfo.label || (tableInfo.tableNo ? `${tableInfo.tableNo}번` : '');
  if (!baseLabel) return '';
  const floorPrefix = hasTwoFloors
    ? forPrint
      ? `${tableInfo.floor || 1}층 `
      : `${tableInfo.floor || 1}F `
    : '';
  const queueSuffix =
    includeQueue && tableInfo.status === 'queued' && tableInfo.queuePosition > 0
      ? forPrint
        ? ` (순번 ${tableInfo.queuePosition})`
        : `(대기${tableInfo.queuePosition})`
      : '';
  return `${floorPrefix}${baseLabel}${queueSuffix}`;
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

// 호출 알림 티커 항목 추가 헬퍼
export const appendRecentCall = (recentCalls = [], cell, floorObj, matchSnap, nowMs = Date.now()) => {
  const entry = {
    id: `call_${nowMs}_${cell.cellId}`,
    cellId: cell.cellId,
    floor: floorObj?.floor || cell.floor || 1,
    floorName: floorObj?.name || '',
    tableNo: cell.tableNo || '',
    tableLabel: cell.label || `${cell.tableNo}번`,
    phase: matchSnap.phase,
    divisionName: matchSnap.divisionName || '',
    groupName: matchSnap.groupName || '',
    sideA: matchSnap.sideA || '',
    sideB: matchSnap.sideB || '',
    calledAt: nowMs,
  };
  return [entry, ...(recentCalls || []).filter((x) => x.cellId !== cell.cellId)].slice(0, 8);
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

  const nextFloors = boardData.floors.map((fl) => ({
    ...fl,
    cells: (fl.cells || []).map((cell) => {
      if (cell.type !== CELL_TYPES.TABLE || cell.status !== TABLE_STATUS.IDLE) return cell;

      // 1순위: 해당 테이블의 대기열(queue)에 예약된 경기 중 중복 없는 첫 경기
      const cellQueue = [...(cell.queue || [])];
      const qIdx = cellQueue.findIndex((q) => !hasPlayerConflict(q, busySet));
      if (qIdx >= 0) {
        const picked = cellQueue.splice(qIdx, 1)[0];
        (picked.players || []).forEach((p) => busySet.add(p));
        assignedCount += 1;
        nextRecentCalls = appendRecentCall(nextRecentCalls, cell, fl, picked, nowMs);
        return {
          ...cell,
          status: TABLE_STATUS.CALLING,
          currentMatch: picked,
          calledAt: nowMs,
          startedAt: null,
          queue: cellQueue,
        };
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

      if (matchIdx < 0) return cell;

      const pickedMatch = availableMatches.splice(matchIdx, 1)[0];
      const snap = toMatchSnapshot(pickedMatch);
      assignedKeys.add(snap.matchKey);
      (snap.players || []).forEach((p) => busySet.add(p));
      assignedCount += 1;
      nextRecentCalls = appendRecentCall(nextRecentCalls, cell, fl, snap, nowMs);

      return {
        ...cell,
        status: TABLE_STATUS.CALLING,
        currentMatch: snap,
        calledAt: nowMs,
        startedAt: null,
      };
    }),
  }));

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

      let targetFloorIdx = -1;
      let targetCellIdx = -1;
      let removedFromQueues = false;

      // 1) 완료된 경기가 배정된 테이블 탐색 + 타 대기열에서 중복 정리
      const nextFloors = board.floors.map((fl, fIdx) => ({
        ...fl,
        cells: (fl.cells || []).map((cell, cIdx) => {
          if (cell.type !== CELL_TYPES.TABLE) return cell;
          if (cell.currentMatch?.matchKey === matchKey) {
            targetFloorIdx = fIdx;
            targetCellIdx = cIdx;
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

      if (targetFloorIdx < 0 || targetCellIdx < 0) {
        if (!removedFromQueues) return { updated: false };
        tx.update(boardRef, sanitizeTableBoardForFirestore({
          floors: nextFloors,
          globalQueue: nextGlobalQueue,
          updatedAt: nowMs,
          updatedBy: actorName,
        }));
        return { updated: true, promoted: false };
      }

      const targetFloor = nextFloors[targetFloorIdx];
      const targetCell = targetFloor.cells[targetCellIdx];
      const finishedSnapshot = {
        ...targetCell.currentMatch,
        scoreA: String(scoreA ?? ''),
        scoreB: String(scoreB ?? ''),
        winnerLabel: String(winnerLabel || ''),
        finishedAt: nowMs,
      };

      // 다른 테이블에서 현재 호출·진행 중인 선수 집합 (중복 호출 방지)
      const busySet = getBusyPlayerSet({ floors: nextFloors }, targetCell.cellId);
      const activeKeySet = getAssignedMatchKeySet({ floors: nextFloors });
      activeKeySet.delete(matchKey);

      let nextRecentCalls = [...(board.recentCalls || [])];
      let nextCell = { ...targetCell, lastFinishedMatch: finishedSnapshot };
      let promotedMatch = null;

      if (autoMode === AUTO_ASSIGN_MODES.FULL_AUTO) {
        // 1순위: 해당 테이블 전용 대기열(queue)에서 선수 중복 없는 다음 경기 승격
        const cellQ = [...(targetCell.queue || [])];
        const qIdx = cellQ.findIndex((q) => q && !hasPlayerConflict(q, busySet));
        if (qIdx >= 0) {
          promotedMatch = cellQ.splice(qIdx, 1)[0];
          nextCell = {
            ...nextCell,
            status: TABLE_STATUS.CALLING,
            currentMatch: promotedMatch,
            calledAt: nowMs,
            startedAt: null,
            queue: cellQ,
          };
        } else {
          // 2순위: 공용 자동 대기열(globalQueue)에서 구역 일치 & 선수 중복 없는 1순위 경기 승격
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
            nextCell = {
              ...nextCell,
              status: TABLE_STATUS.CALLING,
              currentMatch: promotedMatch,
              calledAt: nowMs,
              startedAt: null,
            };
          } else {
            // 대기열에 바로 올릴 경기가 없으면 빈 테이블(idle)로 전환
            nextCell = {
              ...nextCell,
              status: TABLE_STATUS.IDLE,
              currentMatch: null,
              calledAt: null,
              startedAt: null,
            };
          }
        }

        if (promotedMatch) {
          nextRecentCalls = appendRecentCall(
            nextRecentCalls,
            nextCell,
            targetFloor,
            promotedMatch,
            nowMs
          );
        }
      } else if (autoMode === AUTO_ASSIGN_MODES.SEMI_AUTO) {
        // 반자동: 종료 완료 강조 표시 유지 -> 운영자 1클릭으로 다음 경기 시작
        nextCell = {
          ...nextCell,
          status: TABLE_STATUS.FINISHED_WAIT,
          currentMatch: finishedSnapshot,
          startedAt: null,
        };
      } else {
        // 수동: 테이블 즉시 비움
        nextCell = {
          ...nextCell,
          status: TABLE_STATUS.IDLE,
          currentMatch: null,
          calledAt: null,
          startedAt: null,
        };
      }

      targetFloor.cells[targetCellIdx] = nextCell;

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
