// src/team/TeamTournamentBoardScreen.js
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Modal,
  TextInput,
  Alert,
  Platform,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { collection, doc, getDoc, getDocs, onSnapshot, setDoc, updateDoc, deleteDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
import TeamMatchModal from './TeamMatchModal';
import DayOfExceptionModal from './DayOfExceptionModal';
import * as MediaLibrary from 'expo-media-library';
import PinSelfLoginModal from './PinSelfLoginModal';
import PrecisionBracketBoard, { splitTeamOriginTag } from './PrecisionBracketBoard';
import {
  captureViewToImage,
  downloadImageOnWeb,
  printViewOnWeb,
  shareTextSafe,
  showNotice,
  confirmAction,
  getServerNowMs,
  splitPlayerNameAndGrade,
} from '../../appUtils';
import {
  TEAM_MATCH_FORMATS,
  TEAM_SCORING_MODES,
  resolveTeamFormatMeta,
  getShortGradeText,
  generateTeamLeagueMatches,
  generateTeamKnockoutBracket,
  isNextKnockoutRoundStarted,
  getDefaultKnockoutPresets,
  getTeamBracketDocId,
} from './teamDivisionUtils';
import { calculateStandingsWithExceptions, buildStandingsTieBreakReport } from './dayOfExceptionUtils';
import {
  ROLES,
  resolveTeamUserScope,
  canEditTeamMatch,
} from './teamPermissionUtils';
import {
  AUTO_LOCK_OPTIONS,
  DEFAULT_AUTO_LOCK_MINUTES,
  getMatchLockStatus,
} from './teamLockUtils';
import {
  extractLeagueMatches,
  buildMatchesMapPayload,
  saveLeagueMatchWithTransaction,
  saveKnockoutMatchWithTransaction,
  toggleSingleMatchLockTransaction,
  bulkLockGroupMatchesTransaction,
  updateTournamentAutoLockMinutes,
} from './firestoreOptimizedUtils';
import {
  notifyTableBoardMatchFinished,
  makeTeamLeagueMatchKey,
  makeTeamKnockoutMatchKey,
  formatTableBadgeText,
  resolveGroupTableLabel,
} from './tableBoardUtils';

const formatClock = (ms) => {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

// v11.1.1: 현재 확정 조(groups)와 team_leagues 문서 간 불일치(이전 팀 잔존·팀명 변경·누락 매치) 자동 복구
const reconcileTeamLeagueMatches = (existingMatches = [], groups = [], structure = {}) => {
  if (!Array.isArray(groups) || groups.length === 0) {
    return { matches: existingMatches, needsSync: false };
  }
  const teamMapById = {};
  const groupTeamIds = {};
  groups.forEach((g) => {
    const idSet = new Set();
    (g.entries || []).forEach((team) => {
      if (team?.id) {
        teamMapById[team.id] = team;
        idSet.add(team.id);
      }
    });
    groupTeamIds[g.groupId] = idSet;
  });

  const existingByPair = {};
  let hasOrphanOrMismatch = false;

  (existingMatches || []).forEach((m) => {
    const gSet = groupTeamIds[m?.groupId];
    const validTeams = Boolean(gSet && gSet.has(m?.teamAId) && gSet.has(m?.teamBId));
    if (!validTeams) {
      hasOrphanOrMismatch = true;
      return;
    }
    const pairKey = `${m.groupId}__${[m.teamAId, m.teamBId].sort().join('__')}`;
    existingByPair[pairKey] = m;
  });

  const expectedMatches = generateTeamLeagueMatches(groups, structure);
  let missingOrRenamed = false;

  const reconciled = expectedMatches.map((fresh) => {
    const pairKey = `${fresh.groupId}__${[fresh.teamAId, fresh.teamBId].sort().join('__')}`;
    const prev = existingByPair[pairKey];
    if (prev) {
      const latestAName = teamMapById[prev.teamAId]?.teamName || fresh.teamAName;
      const latestBName = teamMapById[prev.teamBId]?.teamName || fresh.teamBName;
      // 핵심 수정(3차 2-4): 기존 matchId(_WALKIN 포함)는 테이블 배정 matchKey 보존을 위해 절대 변경하지 않음
      const hasAnyEntered = (prev.subMatches || []).some(
        (s) => Number(s.setScoreA || 0) > 0 || Number(s.setScoreB || 0) > 0 || Boolean(s.winner)
      );
      if (
        !hasAnyEntered &&
        !prev.isWalkover &&
        !prev.isVoid &&
        resolveTeamFormatMeta(prev).signature !== resolveTeamFormatMeta(fresh).signature
      ) {
        missingOrRenamed = true;
        return {
          ...fresh,
          matchId: prev.matchId,
          teamAName: latestAName,
          teamBName: latestBName,
        };
      }
      if (prev.teamAName !== latestAName || prev.teamBName !== latestBName) {
        missingOrRenamed = true;
        return { ...prev, teamAName: latestAName, teamBName: latestBName };
      }
      return prev;
    }
    missingOrRenamed = true;
    return fresh;
  });

  const needsSync =
    hasOrphanOrMismatch ||
    missingOrRenamed ||
    reconciled.length !== (existingMatches || []).length;

  return { matches: reconciled, needsSync };
};

export default function TeamTournamentBoardScreen({
  db,
  tournamentId,
  tournament = {},
  structure,
  groups = [],
  authUser = null,
  userRoleDoc = null,
  playerDB = [],
  pinSession: externalPinSession = null,
  setPinSession: setExternalPinSession = null,
  onPrintLeagueSheet = null,
  onPrintMatchOrder = null,
  tableLookupMap = {},
  tableBoardHasTwoFloors = false,
  externalShouldUseLiveSync = undefined,
  externalLastSyncAt = 0,
  menuCollapsed = false,
  onToggleMenuCollapsed = null,
  initialFocus = null,
}) {
  const [activeTab, setActiveTab] = useState(
    structure?.stageMode === 'knockout_only' ? 'knockout' : 'league'
  );
  const [selectedGroupId, setSelectedGroupId] = useState(groups[0]?.groupId || 'ALL');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(Date.now());
  const [nowMs, setNowMs] = useState(() => getServerNowMs());
  const [toastMsg, setToastMsg] = useState('');
  const [renameTargetGroup, setRenameTargetGroup] = useState(null); // { groupId, groupName }
  const [renameGroupInput, setRenameGroupInput] = useState('');
  const [savingGroupName, setSavingGroupName] = useState(false);
  const [localGroupNames, setLocalGroupNames] = useState({});

  // 관전자용 실시간 구독 토글 (기본 false -> getDoc 수동 새로고침으로 읽기 80% 이상 절감)
  const [viewerLiveSync, setViewerLiveSync] = useState(false);

  const [leagueMatches, setLeagueMatches] = useState([]);
  const [manualOverrides, setManualOverrides] = useState({});
  const [teamBracketsByDocId, setTeamBracketsByDocId] = useState({});

  // 기본 부서 메타 상수 (하위 useMemo·본선 문서 ID 계산보다 먼저 선언하여 TDZ 오류 방지)
  const structureId = structure?.structureId;
  const formatId = structure?.teamConfig?.formatId || 'BO3_SSS';
  const formatMeta = resolveTeamFormatMeta(structure?.teamConfig || { formatId });
  const advancePerGroup = structure?.advancePerGroup || 2;
  const autoLockMinutes =
    tournament?.autoLockMinutes ??
    tournament?.details?.selfScoreLockMinutes ??
    DEFAULT_AUTO_LOCK_MINUTES;

  const getGroupDisplayName = useCallback(
    (group) => localGroupNames[group?.groupId] || group?.groupName || '',
    [localGroupNames]
  );

  // v13.2 단체전 본선 멀티 부서(통합부 / 상위부·하위부 등) 및 설정↔대진표 분리 상태
  const [koPresets, setKoPresets] = useState(() => getDefaultKnockoutPresets(structure));
  const [activeKoId, setActiveKoId] = useState(() => getDefaultKnockoutPresets(structure)[0]?.id || 'tk1');
  const [koViewMode, setKoViewMode] = useState('auto'); // 'auto' | 'setup' | 'bracket'
  const [koImportMode, setKoImportMode] = useState(true); // true: 리그전 결과 불러오기 | false: 직접 팀 선택
  const [manualKoTeamIds, setManualKoTeamIds] = useState([]);
  const [showAddKoDivModal, setShowAddKoDivModal] = useState(false);
  const [newKoDivName, setNewKoDivName] = useState('');
  const [showRenameKoDivModal, setShowRenameKoDivModal] = useState(false);
  const [renameKoDivInput, setRenameKoDivInput] = useState('');
  const [showKoSummaryModal, setShowKoSummaryModal] = useState(false);

  // 구조화 3단계에서 변경된 knockoutPresets 실시간 동기화
  const structurePresetsJson = JSON.stringify(structure?.knockoutPresets || null);
  useEffect(() => {
    const next = getDefaultKnockoutPresets(structure);
    setKoPresets(next);
    setActiveKoId((prev) => (next.some((p) => p.id === prev) ? prev : next[0]?.id || 'tk1'));
  }, [structure?.structureId, structurePresetsJson]);

  const activeKoIndex = Math.max(
    0,
    koPresets.findIndex((p) => p.id === activeKoId)
  );
  const activeKoPreset = koPresets[activeKoIndex] || koPresets[0] || {
    id: 'tk1',
    name: '통합부',
    rankStart: 1,
    rankEnd: structure?.advancePerGroup || 2,
    formatId: structure?.teamConfig?.formatId || 'BO3_SSS',
  };
  const activeBracketDocId = getTeamBracketDocId(structureId, activeKoPreset.id, activeKoIndex === 0);
  const activeBracketDoc = teamBracketsByDocId[activeBracketDocId] || null;
  const bracketRounds = Array.isArray(activeBracketDoc?.rounds) ? activeBracketDoc.rounds : [];
  const isBracketLocked = Boolean(activeBracketDoc?.locked || bracketRounds.length > 0);
  const activeKoFormatId = activeBracketDoc?.formatId || activeKoPreset.formatId || structure?.teamConfig?.formatId || 'BO3_SSS';

  const activeTeamBracketsCount = useMemo(() => {
    return koPresets.filter((p, idx) => {
      const dId = getTeamBracketDocId(structureId, p.id, idx === 0);
      return Array.isArray(teamBracketsByDocId[dId]?.rounds) && teamBracketsByDocId[dId].rounds.length > 0;
    }).length;
  }, [koPresets, structureId, teamBracketsByDocId]);

  const [localPinSession, setLocalPinSession] = useState(null);
  const pinSession = externalPinSession ?? localPinSession;
  const setPinSession = setExternalPinSession || setLocalPinSession;

  const [modalTarget, setModalTarget] = useState(null);
  const consumedFocusModalTsRef = useRef(0);
  const teamBracketCaptureRef = useRef(null);
  const teamLeagueCaptureRef = useRef(null);
  const [showPinModal, setShowPinModal] = useState(false);
  const [showExceptionModal, setShowExceptionModal] = useState(false);
  const [showLeagueExportModal, setShowLeagueExportModal] = useState(false);
  const [showLeaguePrintModal, setShowLeaguePrintModal] = useState(false);
  const [tieBreakReportModal, setTieBreakReportModal] = useState(null);



  const userScope = useMemo(
    () =>
      resolveTeamUserScope({
        authUser,
        userRoleDoc,
        pinSession,
        groups,
        tournament,
      }),
    [authUser, userRoleDoc, pinSession, groups, tournament]
  );

  // 실제 본선 표시 화면 결정 (비관리자는 항상 대진표, 관리자는 미생성 시 설정·확인 화면 자동 진입)
  const effectiveKoView = useMemo(() => {
    if (!userScope.canManageExceptions) return 'bracket';
    if (koViewMode === 'setup') return 'setup';
    if (koViewMode === 'bracket') return 'bracket';
    return bracketRounds.length > 0 ? 'bracket' : 'setup';
  }, [userScope.canManageExceptions, koViewMode, bracketRounds.length]);

  // 조 목록 변경 시 유효한 조 유지 (기본 1조 선택)
  useEffect(() => {
    if (!Array.isArray(groups) || groups.length === 0) return;
    if (selectedGroupId === 'ALL') return;
    if (!groups.some((g) => g.groupId === selectedGroupId)) {
      setSelectedGroupId(groups[0].groupId);
    }
  }, [groups, selectedGroupId]);

  // PIN 셀프 로그인 참가자는 본인 소속 조로 자동 이동
  useEffect(() => {
    if (userScope.role === ROLES.PIN_PLAYER && userScope.myGroupIds.length > 0) {
      setSelectedGroupId(userScope.myGroupIds[0]);
    }
  }, [userScope.role, userScope.myGroupIds]);

  // 참가자 '내 경기 홈'에서 특정 조·본선 브래킷을 클릭해 진입 시 즉시 포커스 전환
  useEffect(() => {
    if (!initialFocus?.ts) return;
    if (initialFocus.structureId && initialFocus.structureId !== structureId) return;
    if (initialFocus.stage === 'tournament' || initialFocus.stage === 'knockout') {
      setActiveTab('knockout');
      setKoViewMode('bracket');
      if (initialFocus.koPresetId && koPresets.some((p) => p.id === initialFocus.koPresetId)) {
        setActiveKoId(initialFocus.koPresetId);
      } else if (initialFocus.bracketDocId) {
        const hit = koPresets.find(
          (p, idx) => getTeamBracketDocId(structureId, p.id, idx === 0) === initialFocus.bracketDocId
        );
        if (hit) setActiveKoId(hit.id);
      }
    } else if (initialFocus.stage === 'league') {
      setActiveTab('league');
      if (initialFocus.groupId && groups.some((g) => g.groupId === initialFocus.groupId)) {
        setSelectedGroupId(initialFocus.groupId);
      }
    }
  }, [initialFocus?.ts, initialFocus?.structureId, initialFocus?.stage, initialFocus?.groupId, initialFocus?.koPresetId, initialFocus?.bracketDocId, structureId, groups, koPresets]);

  const activeSelectedGroup = useMemo(() => {
    if (selectedGroupId === 'ALL') return null;
    return groups.find((g) => g.groupId === selectedGroupId) || groups[0] || null;
  }, [groups, selectedGroupId]);

  const visibleLeagueGroups = useMemo(() => {
    if (selectedGroupId === 'ALL') return groups;
    return activeSelectedGroup ? [activeSelectedGroup] : groups;
  }, [groups, selectedGroupId, activeSelectedGroup]);

  // 상단 공용 네비게이션 바의 실시간 ON/OFF 및 새로고침과 동기화
  const shouldUseLiveSync =
    externalShouldUseLiveSync !== undefined
      ? Boolean(externalShouldUseLiveSync)
      : userScope.role !== ROLES.VIEWER || viewerLiveSync;

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? '' : cur)), 2500);
  };

  // v9-1: 10초 간격 실시간 타이머 갱신 (Firestore 추가 읽기 0회!)
  useEffect(() => {
    const timer = setInterval(() => setNowMs(getServerNowMs()), 10000);
    return () => clearInterval(timer);
  }, []);

  const teamMap = useMemo(() => {
    const map = {};
    groups.forEach((g) => {
      (g.entries || []).forEach((team) => {
        map[team.id] = { ...team, groupId: g.groupId, groupName: g.groupName };
      });
    });
    return map;
  }, [groups]);

  const teamMapByName = useMemo(() => {
    const map = {};
    groups.forEach((g) => {
      (g.entries || []).forEach((team) => {
        const key = String(team.teamName || team.name || '').trim();
        if (key && !map[key]) map[key] = team;
      });
    });
    return map;
  }, [groups]);

  // 팀 소속 선수 이름+부수 목록 반환: "(홍길동5+, 김철수6, 이영희7)"
  const getTeamMembersParen = useCallback(
    (teamId, rawTeamName = '') => {
      const baseName = splitTeamOriginTag(rawTeamName).main;
      const team = (teamId && teamMap[teamId]) || (baseName && teamMapByName[baseName]) || null;
      if (!team || !Array.isArray(team.members) || team.members.length === 0) return '';
      const names = team.members
        .map((m) => {
          const rawName = String(m?.name || '');
          const parsed = splitPlayerNameAndGrade(m?.realName || rawName, m?.grade);
          const pure = String(m?.realName || parsed.realName || rawName)
            .replace(/\((?:선수부|선|\d{1,2})[+-]?부?[+-]?(?:·[^)]+)?\)\s*$/g, '')
            .trim();
          if (!pure) return '';
          const resolvedGrade =
            m?.grade !== null && m?.grade !== undefined && m?.grade !== ''
              ? m.grade
              : parsed.grade;
          const gTxt = getShortGradeText(resolvedGrade);
          const pm =
            m?.plusMinus === '+' || m?.plusMinus === '-'
              ? m.plusMinus
              : m?.gradePlus === true || rawName.includes('+') || parsed.plusMinus === '+'
              ? '+'
              : rawName.includes('-') || parsed.plusMinus === '-'
              ? '-'
              : '';
          return `${pure}${gTxt}${pm}`;
        })
        .filter(Boolean);
      return names.length > 0 ? `(${names.join(', ')})` : '';
    },
    [teamMap, teamMapByName]
  );

  // 현재 탭의 단일 문서만 읽어오는 함수 (구독 범위 최소화)
  const fetchCurrentTabOnce = useCallback(async () => {
    if (!db || !tournamentId || !structureId) return;
    setRefreshing(true);
    try {
      if (activeTab === 'league') {
        const leagueRef = doc(db, 'tournaments', tournamentId, 'team_leagues', structureId);
        const snap = await getDoc(leagueRef);
        if (snap.exists()) {
          const data = snap.data();
          const rawMatches = extractLeagueMatches(data);
          const { matches: cleanMatches } = reconcileTeamLeagueMatches(rawMatches, groups, structure);
          setLeagueMatches(cleanMatches);
          setManualOverrides(data.manualOverrides || {});
        }
      } else {
        const bSnap = await getDocs(collection(db, 'tournaments', tournamentId, 'brackets'));
        const nextMap = {};
        const prefix = `${structureId}__TK_`;
        bSnap.docs.forEach((d) => {
          if (d.id === structureId || d.id.startsWith(prefix)) {
            nextMap[d.id] = d.data();
          }
        });
        setTeamBracketsByDocId(nextMap);
      }
      setLastSyncedAt(Date.now());
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, [db, tournamentId, structureId, activeTab, groups, structure]);

  // 현재 보고 있는 탭 1개만 선택적으로 구독 (예선 볼 때 본선 구독 안 함 -> 읽기 절반 절감)
  useEffect(() => {
    if (!db || !tournamentId || !structureId) return undefined;

    if (!shouldUseLiveSync) {
      fetchCurrentTabOnce();
      return undefined;
    }

    if (activeTab === 'league') {
      const leagueRef = doc(db, 'tournaments', tournamentId, 'team_leagues', structureId);
      const unsub = onSnapshot(leagueRef, async (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const rawMatches = extractLeagueMatches(data);
          const { matches: cleanMatches, needsSync } = reconcileTeamLeagueMatches(
            rawMatches,
            groups,
            structure
          );
          setLeagueMatches(cleanMatches);
          setManualOverrides(data.manualOverrides || {});

          // 운영자 화면에서 구 팀 잔존/불일치가 감지되면 Firestore team_leagues를 즉시 자동 정리
          if (
            needsSync &&
            groups.length > 0 &&
            structure.stageMode !== 'knockout_only' &&
            userScope.canManageExceptions
          ) {
            await runTransaction(db, async (tx) => {
              const latestSnap = await tx.get(leagueRef);
              if (!latestSnap.exists()) return;
              const latestData = latestSnap.data();
              const latestRaw = extractLeagueMatches(latestData);
              const { matches: txClean, needsSync: txNeeds } = reconcileTeamLeagueMatches(
                latestRaw,
                groups,
                structure
              );
              if (!txNeeds) return;
              const { matchesMap, matchOrder } = buildMatchesMapPayload(txClean);
              tx.set(
                leagueRef,
                {
                  structureId,
                  divisionName: structure.name,
                  formatId,
                  matchesMap,
                  matchOrder,
                  matches: txClean,
                  manualOverrides: latestData.manualOverrides || {},
                  updatedAt: serverTimestamp(),
                },
                { merge: true }
              );
            }).catch(() => {});
          }
        } else if (groups.length > 0 && structure.stageMode !== 'knockout_only' && userScope.canManageExceptions) {
          const initialMatches = generateTeamLeagueMatches(groups, structure);
          const { matchesMap, matchOrder } = buildMatchesMapPayload(initialMatches);
          setLeagueMatches(initialMatches);
          await setDoc(leagueRef, {
            structureId,
            divisionName: structure.name,
            formatId,
            matchesMap,
            matchOrder,
            matches: initialMatches,
            manualOverrides: {},
            updatedAt: serverTimestamp(),
          });
        }
        setLastSyncedAt(Date.now());
        setLoading(false);
      });
      // 본선 탭 배지 표시용으로 현재 부서 브래킷 요약 1회 조회
      getDocs(collection(db, 'tournaments', tournamentId, 'brackets'))
        .then((bSnap) => {
          const nextMap = {};
          const pfx = `${structureId}__TK_`;
          bSnap.docs.forEach((d) => {
            if (d.id === structureId || d.id.startsWith(pfx)) nextMap[d.id] = d.data();
          });
          setTeamBracketsByDocId(nextMap);
        })
        .catch(() => {});
      return () => unsub();
    }

    const bracketsCol = collection(db, 'tournaments', tournamentId, 'brackets');
    const prefix = `${structureId}__TK_`;
    const unsub = onSnapshot(bracketsCol, (snap) => {
      const nextMap = {};
      snap.docs.forEach((d) => {
        if (d.id === structureId || d.id.startsWith(prefix)) {
          nextMap[d.id] = d.data();
        }
      });
      setTeamBracketsByDocId(nextMap);
      setLastSyncedAt(Date.now());
      setLoading(false);
    });
    return () => unsub();
  }, [db, tournamentId, structureId, activeTab, shouldUseLiveSync, externalLastSyncAt, groups, userScope.canManageExceptions]);

  const { standingsByGroup, tieReportsByGroup } = useMemo(() => {
    const result = {};
    const reports = {};
    groups.forEach((group) => {
      const groupMatches = leagueMatches.filter((m) => m.groupId === group.groupId);
      const { ranked: baseRanked, tieGroups } = buildStandingsTieBreakReport(
        group.entries || [],
        groupMatches,
        structure?.teamConfig || null
      );
      result[group.groupId] = baseRanked;
      reports[group.groupId] = tieGroups || [];
    });
    return { standingsByGroup: result, tieReportsByGroup: reports };
  }, [groups, leagueMatches, manualOverrides]);

  const leagueProgress = useMemo(() => {
    const activeMatches = leagueMatches.filter((m) => !m.isVoid);
    const total = activeMatches.length;
    const finished = activeMatches.filter((m) => m.status === 'finished').length;
    return { total, finished, allDone: total > 0 && total === finished };
  }, [leagueMatches]);

  // v9-1: 상단 ⏱️ 자동 잠금 시간 칩 클릭 순환 (끄기 -> 3분 -> 5분 -> 10분)
  const handleCycleAutoLockMinutes = async () => {
    if (!userScope.canManageExceptions) return;
    const idx = AUTO_LOCK_OPTIONS.findIndex((o) => o.minutes === autoLockMinutes);
    const next = AUTO_LOCK_OPTIONS[(idx + 1) % AUTO_LOCK_OPTIONS.length];
    try {
      await updateTournamentAutoLockMinutes(db, tournamentId, next.minutes);
      showToast(`⏱️ 자동 잠금 설정: ${next.label}`);
    } catch (err) {
      showNotice('설정 오류', err.message);
    }
  };

  // v9-1: 단일 경기 수동 잠금 / 잠금 해제 (리그 카드 & 토너먼트 모달 공용)
  const handleToggleSingleLock = async ({ mode, matchId, roundIdx = null, matchIdx = null, action }) => {
    const updated = await toggleSingleMatchLockTransaction({
      db,
      tournamentId,
      structureId,
      bracketDocId: mode === 'knockout' ? activeBracketDocId : null,
      mode,
      matchId,
      roundIdx,
      matchIdx,
      action,
      scope: userScope,
    });
    if (updated && modalTarget?.match?.matchId === matchId) {
      setModalTarget((prev) => (prev ? { ...prev, match: updated } : null));
    }
    showToast(action === 'lock' ? '🔒 경기 잠금 완료' : '🔓 경기 잠금 해제됨');
  };

  // v9-1: 리그전 조 단위 일괄 잠금 / 해제
  const handleBulkGroupLock = async (groupId, groupName, action) => {
    try {
      const count = await bulkLockGroupMatchesTransaction({
        db,
        tournamentId,
        structureId,
        groupId,
        action,
        scope: userScope,
      });
      showToast(
        action === 'lock_completed'
          ? `🔒 ${groupName} 완료경기 ${count}건 일괄잠금`
          : `🔓 ${groupName} 전체 ${count}건 잠금해제`
      );
    } catch (err) {
      showNotice('처리 오류', err.message);
    }
  };

  // v15.0 참가자 '내 경기 홈'에서 특정 경기를 클릭해 진입 시 바로 해당 경기 점수 입력 모달 오픈
  useEffect(() => {
    if (!initialFocus?.ts || !initialFocus?.openScoreModal) return;
    if (consumedFocusModalTsRef.current === initialFocus.ts) return;
    if (initialFocus.structureId && initialFocus.structureId !== structureId) return;

    if (initialFocus.stage === 'league' && initialFocus.matchId && leagueMatches.length > 0) {
      const target = leagueMatches.find((m) => m.matchId === initialFocus.matchId);
      if (target) {
        consumedFocusModalTsRef.current = initialFocus.ts;
        const gObj = groups.find((g) => g.groupId === target.groupId);
        handleOpenMatchModal('league', target, null, null, gObj ? getGroupDisplayName(gObj) : '예선 리그');
      }
    } else if (
      (initialFocus.stage === 'tournament' || initialFocus.stage === 'knockout') &&
      bracketRounds.length > 0
    ) {
      const rIdx = Number(initialFocus.roundIdx);
      const mIdx = Number(initialFocus.matchIdx);
      const rnd = bracketRounds[rIdx];
      const target = rnd?.matches?.[mIdx];
      if (target && !target.isBye && target.teamAId && target.teamBId) {
        consumedFocusModalTsRef.current = initialFocus.ts;
        handleOpenMatchModal(
          'knockout',
          target,
          rIdx,
          mIdx,
          `${activeKoPreset.name} · ${rnd.roundName || ''}`
        );
      }
    }
  }, [initialFocus, structureId, leagueMatches, bracketRounds, groups, activeKoPreset?.name]);

  const handleOpenMatchModal = (mode, match, roundIdx = null, matchIdx = null, roundLabel = '예선 리그') => {
    const perm = canEditTeamMatch({
      scope: userScope,
      match,
      tournament,
      nowMs,
    });
    setModalTarget({
      mode,
      match,
      roundIdx,
      matchIdx,
      roundLabel,
      readOnly: !perm.allowed,
      permissionReason: perm.reason,
    });
  };

  const handleMoveRankUp = async (groupId, currentIndex) => {
    if (!userScope.canManageExceptions || currentIndex <= 0) return;
    const list = standingsByGroup[groupId] || [];
    const ids = list.map((item) => item.teamId);
    [ids[currentIndex - 1], ids[currentIndex]] = [ids[currentIndex], ids[currentIndex - 1]];

    const nextOverrides = { ...manualOverrides, [groupId]: ids };
    setManualOverrides(nextOverrides);

    await setDoc(
      doc(db, 'tournaments', tournamentId, 'team_leagues', structureId),
      { manualOverrides: nextOverrides, updatedAt: serverTimestamp() },
      { merge: true }
    );
  };

  // v15.0 동시 입력 방지 + 세부 경기별 독립 잠금/병합 저장 + 즉시 화면·순위 반영
  const handleSaveMatch = async (savedMatch, saveOpts = {}) => {
    if (!modalTarget) return null;

    const perm = canEditTeamMatch({
      scope: userScope,
      match: modalTarget.match,
      tournament,
      nowMs: getServerNowMs(),
    });
    if (!perm.allowed) {
      throw new Error(perm.reason);
    }

    let committedMatch = savedMatch;
    if (modalTarget.mode === 'league') {
      committedMatch = await saveLeagueMatchWithTransaction({
        db,
        tournamentId,
        structureId,
        matchId: savedMatch.matchId,
        nextMatch: savedMatch,
        scope: userScope,
        autoLockMinutes,
        targetSubOrder: saveOpts?.targetSubOrder ?? null,
        lockSubOrder: saveOpts?.lockSubOrder ?? null,
        lockEntireMatch: Boolean(saveOpts?.lockEntireMatch),
        stopOnDecided: saveOpts?.stopOnDecided ?? (structure?.teamConfig?.stopOnDecided !== false),
      });
      if (committedMatch) {
        setLeagueMatches((prev) =>
          prev.map((m) => (m.matchId === committedMatch.matchId ? committedMatch : m))
        );
        setModalTarget((prev) => (prev ? { ...prev, match: committedMatch } : null));
        setLastSyncedAt(Date.now());
      }
    } else if (modalTarget.mode === 'knockout') {
      const res = await saveKnockoutMatchWithTransaction({
        db,
        tournamentId,
        structureId,
        bracketDocId: activeBracketDocId,
        roundIdx: modalTarget.roundIdx,
        matchIdx: modalTarget.matchIdx,
        nextMatch: savedMatch,
        scope: userScope,
        autoLockMinutes,
        formatId: activeKoFormatId,
        targetSubOrder: saveOpts?.targetSubOrder ?? null,
        lockSubOrder: saveOpts?.lockSubOrder ?? null,
        lockEntireMatch: Boolean(saveOpts?.lockEntireMatch),
        stopOnDecided: saveOpts?.stopOnDecided ?? (structure?.teamConfig?.stopOnDecided !== false),
      });
      if (res?.finalMatch) {
        committedMatch = res.finalMatch;
        setModalTarget((prev) => (prev ? { ...prev, match: res.finalMatch } : null));
      }
      if (Array.isArray(res?.nextRounds)) {
        setTeamBracketsByDocId((prev) => ({
          ...prev,
          [activeBracketDocId]: {
            ...(prev[activeBracketDocId] || {}),
            rounds: res.nextRounds,
          },
        }));
        setLastSyncedAt(Date.now());
      }
    }

    if (
      (committedMatch?.status === 'finished' || Boolean(committedMatch?.winnerTeamId)) &&
      (tournament?.enableTableBoard || tournament?.details?.enableTableBoard)
    ) {
      const mk =
        modalTarget.mode === 'league'
          ? makeTeamLeagueMatchKey(structureId, committedMatch.matchId)
          : makeTeamKnockoutMatchKey(activeBracketDocId || structureId, modalTarget.roundIdx, modalTarget.matchIdx);
      const winName = committedMatch?.winnerTeamId
        ? committedMatch.winnerTeamId === committedMatch.teamAId
          ? committedMatch.teamAName
          : committedMatch.teamBName
        : '';
      notifyTableBoardMatchFinished({
        db,
        tournamentId,
        matchKey: mk,
        scoreA: String(committedMatch.teamScoreA ?? 0),
        scoreB: String(committedMatch.teamScoreB ?? 0),
        winnerLabel: winName,
        actorName: userScope?.displayName || '시스템',
      }).catch(() => {});
    }
    showToast(
      saveOpts?.lockSubOrder || saveOpts?.lockEntireMatch
        ? '🔒 점수가 저장 및 확정 잠금되었습니다.'
        : '✓ 경기 점수가 저장되고 순위에 즉시 반영되었습니다.'
    );
    return committedMatch;
  };

  // 현재 선택된 본선 부서의 knockoutPresets 변경 사항을 tournament.matchStructures에 영속 저장
  const persistTeamKoPresets = async (nextList) => {
    setKoPresets(nextList);
    if (!db || !tournamentId || !structureId || !userScope.canManageExceptions) return;
    try {
      const curStructures = Array.isArray(tournament?.matchStructures) ? tournament.matchStructures : [];
      if (curStructures.length === 0) return;
      const updated = curStructures.map((s) =>
        s.structureId === structureId
          ? { ...s, advancePerGroup: nextList[0]?.rankEnd || s.advancePerGroup || 2, knockoutPresets: nextList }
          : s
      );
      await updateDoc(doc(db, 'tournaments', tournamentId), {
        matchStructures: updated,
        updatedAt: Date.now(),
      });
    } catch (_) {}
  };

  const handleUpdateActiveKoPreset = (patch) => {
    if (!userScope.canManageExceptions || isBracketLocked) return;
    const nextList = koPresets.map((p) => {
      if (p.id !== activeKoPreset.id) return p;
      const merged = { ...p, ...patch };
      const rs = Math.max(1, Math.min(20, Number(merged.rankStart || 1)));
      const re = Math.max(rs, Math.min(20, Number(merged.rankEnd || rs)));
      return { ...merged, rankStart: rs, rankEnd: re };
    });
    persistTeamKoPresets(nextList);
  };

  // 현재 본선 부서(예: 상위부 1~2위 / 하위부 3~4위) 기준 예선 진출 예정 팀 실시간 자동 산출
  const leagueAdvancingPreview = useMemo(() => {
    const rStart = Math.max(1, Number(activeKoPreset?.rankStart || 1));
    const rEnd = Math.max(rStart, Number(activeKoPreset?.rankEnd || rStart));
    const list = [];
    groups.forEach((group) => {
      const ranked = (standingsByGroup[group.groupId] || []).filter((r) => !r.withdrawn);
      ranked.slice(rStart - 1, rEnd).forEach((item, idx) => {
        list.push({
          ...item,
          groupId: group.groupId,
          // 하위부(3~4위)에서도 3위가 1시드 그룹(groupRank: 1), 4위가 2시드 그룹이 되도록 상대 순위 부여
          groupRank: idx + 1,
          originalRank: item.rank,
          groupLabel: `${getGroupDisplayName(group)} ${item.rank}위`,
        });
      });
    });
    return list;
  }, [groups, standingsByGroup, activeKoPreset?.rankStart, activeKoPreset?.rankEnd, localGroupNames]);

  // 직접 팀 선택 모드용 전체 출전 팀 목록
  const allNonWithdrawnTeams = useMemo(() => {
    const list = [];
    groups.forEach((group) => {
      const ranked = (standingsByGroup[group.groupId] || []).filter((r) => !r.withdrawn);
      ranked.forEach((item) => {
        list.push({
          ...item,
          groupId: group.groupId,
          groupRank: item.rank,
          groupLabel: `${getGroupDisplayName(group)} ${item.rank}위`,
        });
      });
    });
    return list;
  }, [groups, standingsByGroup, localGroupNames]);

  const manualSelectedTeams = useMemo(() => {
    const map = {};
    allNonWithdrawnTeams.forEach((t) => { map[t.teamId] = t; });
    return manualKoTeamIds.map((id) => map[id]).filter(Boolean);
  }, [manualKoTeamIds, allNonWithdrawnTeams]);

  const effectiveKoPreviewTeams = koImportMode ? leagueAdvancingPreview : manualSelectedTeams;
  const koPreviewBracketSize = useMemo(() => {
    const n = effectiveKoPreviewTeams.length;
    if (n < 2) return 0;
    let s = 2;
    while (s < n && s < 256) s *= 2;
    return s;
  }, [effectiveKoPreviewTeams.length]);
  const koPreviewByes = Math.max(0, koPreviewBracketSize - effectiveKoPreviewTeams.length);

  // 새 본선 부서 추가 (예: 하위부)
  const handleAddTeamKoDivision = async () => {
    if (!userScope.canManageExceptions) return;
    const trimmed = newKoDivName.trim();
    if (!trimmed) {
      showNotice('입력 확인', '추가할 본선 부서명을 입력해 주세요. (예: 하위부)');
      return;
    }
    if (koPresets.some((p) => p.name === trimmed)) {
      showNotice('중복 확인', '이미 같은 이름의 본선 부서가 있습니다.');
      return;
    }
    const lastEnd = koPresets.reduce((acc, p) => Math.max(acc, Number(p.rankEnd || 2)), 0);
    const nextStart = Math.min(20, lastEnd + 1);
    const nextEnd = Math.min(20, nextStart + 1);
    const newId = `tk_${Date.now()}`;
    const nextList = [
      ...koPresets,
      { id: newId, name: trimmed, rankStart: nextStart, rankEnd: nextEnd, formatId },
    ];
    await persistTeamKoPresets(nextList);
    setActiveKoId(newId);
    setKoViewMode('setup');
    setNewKoDivName('');
    setShowAddKoDivModal(false);
    showToast(`✓ 본선 [${trimmed}] 부서가 추가되었습니다.`);
  };

  // 본선 부서 이름 수정
  const handleRenameTeamKoDivision = async () => {
    if (!userScope.canManageExceptions) return;
    const trimmed = renameKoDivInput.trim();
    if (!trimmed) {
      showNotice('입력 확인', '새 본선 부서명을 입력해 주세요.');
      return;
    }
    const nextList = koPresets.map((p) =>
      p.id === activeKoPreset.id ? { ...p, name: trimmed } : p
    );
    await persistTeamKoPresets(nextList);
    if (activeBracketDoc) {
      await setDoc(
        doc(db, 'tournaments', tournamentId, 'brackets', activeBracketDocId),
        { bracketName: trimmed, updatedAt: serverTimestamp() },
        { merge: true }
      ).catch(() => {});
    }
    setShowRenameKoDivModal(false);
    showToast(`✓ 본선 부서명이 "${trimmed}"(으)로 변경되었습니다.`);
  };

  // 본선 부서 삭제 (미생성 상태일 때만 가능)
  const handleDeleteTeamKoDivision = () => {
    if (!userScope.canManageExceptions || koPresets.length <= 1) return;
    if (isBracketLocked || bracketRounds.length > 0) {
      showNotice('삭제 불가', '이미 대진표가 생성된 본선 부서는 먼저 [초기화] 후 삭제할 수 있습니다.');
      return;
    }
    confirmAction(
      '본선 부서 삭제',
      `[${activeKoPreset.name}] 본선 부서를 삭제할까요?`,
      async () => {
        const remaining = koPresets.filter((p) => p.id !== activeKoPreset.id);
        await persistTeamKoPresets(remaining);
        setActiveKoId(remaining[0]?.id || 'tk1');
        setKoViewMode('auto');
      },
      '삭제',
      '취소'
    );
  };

  // 현재 본선 부서 대진표 초기화 (명시적 확인 후 해당 부서만 안전 초기화)
  const handleResetActiveTeamBracket = () => {
    if (!userScope.canManageExceptions || !activeBracketDocId) return;
    confirmAction(
      '본선 대진표 초기화',
      `[${activeKoPreset.name}] 본선 대진표와 입력된 본선 점수를 모두 초기화할까요?\n(예선 리그 기록 및 다른 본선 부서는 그대로 보존됩니다.)`,
      async () => {
        try {
          await deleteDoc(doc(db, 'tournaments', tournamentId, 'brackets', activeBracketDocId));
          setTeamBracketsByDocId((prev) => {
            const copy = { ...prev };
            delete copy[activeBracketDocId];
            return copy;
          });
          setKoViewMode('setup');
          showToast(`✓ [${activeKoPreset.name}] 본선 대진표가 초기화되었습니다.`);
        } catch (err) {
          showNotice('초기화 오류', err?.message || '초기화 중 오류가 발생했습니다.');
        }
      },
      '초기화',
      '취소'
    );
  };

  // 본선 설정 화면에서 운영자 최종 확인 후 대진표 생성 및 잠금
  const handleGenerateKnockout = () => {
    if (!userScope.canManageExceptions) return;
    if (isBracketLocked || bracketRounds.length > 0) {
      showNotice('대진표 잠금 보호', '이미 생성되어 잠금 보호 중인 본선 대진표입니다.\n새로 생성하려면 본선 대진표 화면 상단의 [초기화]를 먼저 실행해 주세요.');
      return;
    }

    const advancingTeams = effectiveKoPreviewTeams;
    if (advancingTeams.length < 2) {
      showNotice('진출 팀 부족', '본선 토너먼트를 생성하려면 최소 2팀 이상 필요합니다.');
      return;
    }

    const executeCreate = async () => {
      try {
        const targetFormatId = activeKoPreset.formatId || formatId;
        const isPresetOverride = Boolean(
          activeKoPreset.formatId &&
            activeKoPreset.formatId !== 'CUSTOM' &&
            activeKoPreset.formatId !== structure?.teamConfig?.formatId &&
            TEAM_MATCH_FORMATS[activeKoPreset.formatId]
        );
        const customStructure = {
          ...structure,
          teamConfig: {
            ...(structure?.teamConfig || {}),
            formatId: targetFormatId,
            customSlots: isPresetOverride
              ? [...TEAM_MATCH_FORMATS[activeKoPreset.formatId].slots]
              : structure?.teamConfig?.customSlots || null,
          },
        };
        const rounds = generateTeamKnockoutBracket(advancingTeams, customStructure);
        const payload = {
          structureId,
          bracketSessionId: activeKoPreset.id,
          bracketName: activeKoPreset.name,
          divisionName: structure.name,
          eventType: 'team',
          formatId: targetFormatId,
          rankStart: activeKoPreset.rankStart,
          rankEnd: activeKoPreset.rankEnd,
          locked: true,
          isLocked: true,
          rounds,
          updatedAt: serverTimestamp(),
        };
        await setDoc(doc(db, 'tournaments', tournamentId, 'brackets', activeBracketDocId), payload);
        setTeamBracketsByDocId((prev) => ({ ...prev, [activeBracketDocId]: payload }));
        setKoViewMode('bracket');
        showNotice(
          '본선 대진 생성 완료',
          `[${activeKoPreset.name}] 총 ${advancingTeams.length}팀(${koPreviewBracketSize}강) 본선 토너먼트가 생성 및 잠금되었습니다.`
        );
      } catch (err) {
        showNotice('생성 오류', err?.message || '본선 대진표 생성 중 오류가 발생했습니다.');
      }
    };

    if (koImportMode && !leagueProgress.allDone) {
      confirmAction(
        '미완료 예선 경기 존재',
        `아직 ${leagueProgress.total - leagueProgress.finished}경기가 종료되지 않았습니다.\n현재 순위 기준으로 [${activeKoPreset.name}] 본선 대진표를 생성할까요?`,
        executeCreate,
        '생성 진행',
        '취소'
      );
      return;
    }

    executeCreate();
  };



  const openRenameTeamGroupModal = (group) => {
    if (!userScope.canManageExceptions || !group?.groupId) return;
    setRenameTargetGroup({
      groupId: group.groupId,
      groupName: getGroupDisplayName(group),
    });
    setRenameGroupInput(getGroupDisplayName(group));
  };

  const handleSaveTeamGroupName = async () => {
    if (!userScope.canManageExceptions || !renameTargetGroup || savingGroupName) return;
    const trimmed = renameGroupInput.trim();
    if (!trimmed) {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert('새 조 이름을 입력해 주세요.');
      } else {
        Alert.alert('입력 확인', '새 조 이름을 입력해 주세요.');
      }
      return;
    }
    if (trimmed === renameTargetGroup.groupName) {
      setRenameTargetGroup(null);
      return;
    }
    const isDup = groups.some(
      (g) => g.groupId !== renameTargetGroup.groupId && getGroupDisplayName(g).trim() === trimmed
    );
    if (isDup) {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert('이미 같은 이름의 조가 있습니다. 다른 이름을 입력해 주세요.');
      } else {
        Alert.alert('중복 확인', '이미 같은 이름의 조가 있습니다. 다른 이름을 입력해 주세요.');
      }
      return;
    }

    setSavingGroupName(true);
    try {
      const assignRef = doc(db, 'tournaments', tournamentId, 'group_assignments', structureId);
      const snap = await getDoc(assignRef);
      const baseGroups =
        snap.exists() && Array.isArray(snap.data()?.groups) ? snap.data().groups : groups;
      const nextGroups = baseGroups.map((g) =>
        g.groupId === renameTargetGroup.groupId ? { ...g, groupName: trimmed } : g
      );
      await setDoc(
        assignRef,
        {
          groups: nextGroups,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setLocalGroupNames((prev) => ({ ...prev, [renameTargetGroup.groupId]: trimmed }));
      setRenameTargetGroup(null);
      showToast(`✓ 조 이름이 "${trimmed}"(으)로 변경되었습니다.`);
    } catch (err) {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(`조 이름 변경 실패: ${err.message}`);
      } else {
        Alert.alert('오류', err.message);
      }
    } finally {
      setSavingGroupName(false);
    }
  };

  const handleToggleLock = async () => {
    if (!userScope.canManageExceptions || !activeBracketDocId) return;
    await setDoc(
      doc(db, 'tournaments', tournamentId, 'brackets', activeBracketDocId),
      { locked: !isBracketLocked, isLocked: !isBracketLocked, updatedAt: serverTimestamp() },
      { merge: true }
    );
  };

  const teamBracketNormalizedRounds = useMemo(() => {
    if (!Array.isArray(bracketRounds) || bracketRounds.length === 0) return [];
    return bracketRounds.map((round, rIdx) => ({
      roundName: round.roundName || `${Math.pow(2, bracketRounds.length - rIdx)}강`,
      matches: (round.matches || []).map((m, mIdx) => {
        const canOpen = !m.isBye && m.teamAId && m.teamBId;
        const lockSt = getMatchLockStatus(m, autoLockMinutes, nowMs);
        const aParsed = splitTeamOriginTag(m.teamAName || '대기');
        const bParsed = splitTeamOriginTag(m.teamBName || '대기');
        const isByeA = !m.teamAId || m.teamAName === '부전승(BYE)' || m.teamAName === 'TBD';
        const isByeB = !m.teamBId || m.teamBName === '부전승(BYE)' || m.teamBName === 'TBD';
        const shortLockLabel = m.isBye
          ? ''
          : lockSt.isLocked
          ? '🔒'
          : lockSt.mode === 'countdown' && lockSt.remainingMs > 0
          ? `⏳${Math.max(1, Math.ceil(lockSt.remainingMs / 60000))}분`
          : '';
        const isMyTeamMatch =
          userScope.role === ROLES.PIN_PLAYER &&
          ((m.teamAId && userScope.myTeamIds?.includes?.(m.teamAId)) ||
            (m.teamBId && userScope.myTeamIds?.includes?.(m.teamBId)));
        const koKey = activeBracketDocId ? makeTeamKnockoutMatchKey(activeBracketDocId, rIdx, mIdx) : '';
        const koTblInfo = !m.isBye && koKey ? tableLookupMap[koKey] : null;
        const koTblLabel = formatTableBadgeText(koTblInfo, tableBoardHasTwoFloors, {
          includeQueue: true,
          forPrint: false,
        });

        return {
          id: m.matchId || `tko-${rIdx}-${mIdx}`,
          tableLabel: koTblLabel,
          tableStatus: koTblInfo?.status || '',
          p1Name: aParsed.main || (m.isBye ? '부전승' : '대기'),
          p1Members: isByeA ? '' : getTeamMembersParen(m.teamAId, m.teamAName),
          p1Sub: aParsed.sub,
          p2Name: bParsed.main || (m.isBye ? '부전승' : '대기'),
          p2Members: isByeB ? '' : getTeamMembersParen(m.teamBId, m.teamBName),
          p2Sub: bParsed.sub,
          p1Muted: isByeA,
          p2Muted: isByeB,
          s1: m.isBye ? null : m.status === 'pending' && !m.teamScoreA && !m.teamScoreB ? null : m.teamScoreA,
          s2: m.isBye ? null : m.status === 'pending' && !m.teamScoreA && !m.teamScoreB ? null : m.teamScoreB,
          winnerSide:
            m.winnerTeamId && m.winnerTeamId === m.teamAId
              ? 'A'
              : m.winnerTeamId && m.winnerTeamId === m.teamBId
              ? 'B'
              : null,
          isBye: Boolean(m.isBye),
          isEmptyHidden: false,
          isMyMatch: Boolean(isMyTeamMatch),
          isLocked: Boolean(lockSt.isLocked),
          lockLabel: shortLockLabel,
          disabled: !canOpen,
          onPress: () =>
            handleOpenMatchModal('knockout', m, rIdx, mIdx, `본선 ${round.roundName}`),
        };
      }),
    }));
  }, [bracketRounds, autoLockMinutes, nowMs, userScope, structureId, tableLookupMap, tableBoardHasTwoFloors, getTeamMembersParen]);

  const teamChampionInfo = useMemo(() => {
    if (!Array.isArray(bracketRounds) || bracketRounds.length === 0) {
      return { name: '', members: '' };
    }
    const finalM = bracketRounds[bracketRounds.length - 1]?.matches?.[0];
    if (!finalM?.winnerTeamId) return { name: '', members: '' };
    const name = finalM.winnerTeamId === finalM.teamAId ? finalM.teamAName : finalM.teamBName;
    const members = getTeamMembersParen(finalM.winnerTeamId, name);
    return { name, members };
  }, [bracketRounds, getTeamMembersParen]);
  const teamChampionName = teamChampionInfo.name;
  const teamChampionMembers = teamChampionInfo.members;

  const teamTourneyTitle = (tournament?.name || tournament?.title || '').trim();
  const teamBracketSize =
    bracketRounds.length > 0 ? (bracketRounds[0]?.matches?.length || 0) * 2 : 0;

  const handleShareTeamBracketResults = async () => {
    if (!bracketRounds.length) return;
    const finalM = bracketRounds[bracketRounds.length - 1]?.matches?.[0];
    if (!finalM?.winnerTeamId) {
      showNotice('알림', '아직 결승전이 완료되지 않았습니다.');
      return;
    }
    const winner = finalM.winnerTeamId === finalM.teamAId ? finalM.teamAName : finalM.teamBName;
    const runnerUp = finalM.winnerTeamId === finalM.teamAId ? finalM.teamBName : finalM.teamAName;
    const semiMatches = bracketRounds.length >= 2 ? bracketRounds[bracketRounds.length - 2]?.matches || [] : [];
    const thirds = semiMatches
      .map((sm) => {
        if (!sm?.winnerTeamId || sm.isBye) return null;
        return sm.winnerTeamId === sm.teamAId ? sm.teamBName : sm.teamAName;
      })
      .filter((n) => n && n !== '부전승(BYE)' && n !== 'TBD');

    const lines = [
      teamTourneyTitle ? `🏆 [${teamTourneyTitle}]` : null,
      `🤝 [${structure?.name || '단체전'} · 본선 토너먼트 최종 결과]`,
      '',
      `🥇 우승: ${winner} (${finalM.teamScoreA} : ${finalM.teamScoreB})`,
      `🥈 준우승: ${runnerUp}`,
      `🥉 공동 3위: ${thirds.length > 0 ? thirds.join(', ') : '없음'}`,
    ].filter((x) => x !== null);

    try {
      const res = await shareTextSafe(
        lines.join('\n'),
        `${teamTourneyTitle} ${structure?.name || '단체전'} 본선 결과`
      );
      if (res?.method === 'clipboard') {
        showNotice('알림', '최종 결과가 클립보드에 복사되었습니다.');
      }
    } catch (e) {
      showNotice('오류', '결과 공유 중 오류가 발생했습니다.');
    }
  };

  const handleSaveTeamBracketImage = async () => {
    try {
      if (!teamBracketCaptureRef?.current) {
        showNotice('오류', '저장할 대진표가 아직 준비되지 않았습니다.');
        return;
      }
      const localUri = await captureViewToImage(teamBracketCaptureRef, {
        format: 'png',
        quality: teamBracketSize >= 32 ? 0.65 : 0.9,
      });
      if (Platform.OS === 'web') {
        const clean = (s) =>
          String(s || '')
            .replace(/[\\\/:*?"<>|\s]+/g, '_')
            .replace(/^_+|_+$/g, '');
        const fname = [clean(teamTourneyTitle), clean(structure?.name), '본선대진표']
          .filter(Boolean)
          .join('_');
        downloadImageOnWeb(localUri, `${fname}_${Date.now()}.png`);
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert('권한 필요', '갤러리 접근 권한이 필요합니다.');
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert('저장 완료', '대진표 이미지가 갤러리에 저장되었습니다.');
      }
    } catch (e) {
      showNotice('오류', `이미지 저장에 실패했습니다.\n(${e?.message || '알 수 없는 오류'})`);
    }
  };

  const handleShareTeamLeagueResults = async () => {
    const targetGroups = visibleLeagueGroups || [];
    if (targetGroups.length === 0) return;
    const lines = [];
    if (teamTourneyTitle) lines.push(`🏆 [${teamTourneyTitle}]`);
    lines.push(`🤝 [${structure?.name || '단체전'} · 예선 리그 순위]`);
    lines.push('');

    targetGroups.forEach((g) => {
      const gName = getGroupDisplayName(g);
      const st = standingsByGroup[g.groupId] || [];
      lines.push(`📌 ${gName}`);
      if (st.length === 0) {
        lines.push('  - 등록된 팀 없음');
      } else {
        st.forEach((row) => {
          lines.push(
            `  ${row.withdrawn ? '(기권)' : `${row.rank}위`}: ${row.teamName} (${row.wins}승 ${row.losses}패 · 승점 ${row.points})`
          );
        });
      }
      lines.push('');
    });

    try {
      const res = await shareTextSafe(
        lines.join('\n').trim(),
        `${teamTourneyTitle} ${structure?.name || '단체전'} 예선 결과`
      );
      if (res?.method === 'clipboard') {
        showNotice('알림', '단체전 예선 결과가 클립보드에 복사되었습니다.');
      }
    } catch (e) {
      showNotice('오류', '결과 공유 중 오류가 발생했습니다.');
    }
  };

  const handleSaveTeamLeagueImage = async () => {
    try {
      if (!teamLeagueCaptureRef?.current) {
        showNotice('오류', '저장할 현황판이 아직 준비되지 않았습니다.');
        return;
      }
      const localUri = await captureViewToImage(teamLeagueCaptureRef, {
        format: 'png',
        quality: 0.9,
      });
      if (Platform.OS === 'web') {
        const clean = (s) =>
          String(s || '')
            .replace(/[\\/:*?"<>|\s]+/g, '_')
            .replace(/^_+|_+$/g, '');
        const grpLbl =
          selectedGroupId === 'ALL'
            ? '전체조'
            : activeSelectedGroup
            ? getGroupDisplayName(activeSelectedGroup)
            : '예선';
        const fname = [clean(teamTourneyTitle), clean(structure?.name), clean(grpLbl), '현황판']
          .filter(Boolean)
          .join('_');
        downloadImageOnWeb(localUri, `${fname}_${Date.now()}.png`);
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert('권한 필요', '갤러리 접근 권한이 필요합니다.');
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert('저장 완료', '현황판 이미지가 갤러리에 저장되었습니다.');
      }
    } catch (e) {
      showNotice('오류', `이미지 저장에 실패했습니다.\n(${e?.message || '알 수 없는 오류'})`);
    }
  };

  const handlePrintTeamLeagueBoard = async () => {
    try {
      if (!teamLeagueCaptureRef?.current) return;
      const grpLbl =
        selectedGroupId === 'ALL'
          ? '전체 조'
          : activeSelectedGroup
          ? getGroupDisplayName(activeSelectedGroup)
          : '예선 리그';
      const printTitle = [teamTourneyTitle, structure?.name, grpLbl, '현황판']
        .filter(Boolean)
        .join(' · ');
      await printViewOnWeb(teamLeagueCaptureRef, printTitle);
    } catch (e) {
      showNotice('오류', `인쇄 화면 준비에 실패했습니다: ${e?.message || ''}`);
    }
  };

  const handlePrintTeamBracket = async () => {
    try {
      if (!teamBracketCaptureRef?.current) return;
      const printTitle = [teamTourneyTitle, structure?.name, '본선 토너먼트 대진표']
        .filter(Boolean)
        .join(' · ');
      await printViewOnWeb(teamBracketCaptureRef, printTitle, {
        quality: teamBracketSize >= 32 ? 0.65 : 0.9,
      });
    } catch (e) {
      showNotice('오류', `인쇄 화면 준비에 실패했습니다: ${e?.message || ''}`);
    }
  };

  const formatRatio = (val) => (val >= 999 ? '∞' : Number(val || 0).toFixed(2));
  const autoLockLabel =
    AUTO_LOCK_OPTIONS.find((o) => o.minutes === autoLockMinutes)?.label || `${autoLockMinutes}분`;

  if (loading) {
    return (
      <View style={styles.centerBox}>
        <ActivityIndicator size="large" color="#1D4ED8" />
        <Text style={{ marginTop: 8, color: '#64748B' }}>단체전 경기 현황을 불러오는 중...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {menuCollapsed ? (
        /* 원터치 집중 모드: 단 1줄 초슬림 곤색 헤더 */
        <View style={styles.compactHeader}>
          <View style={styles.compactLeft}>
            <View style={styles.modeTagTeam}>
              <Text style={styles.modeTagTeamTxt}>단체전</Text>
            </View>
            <Text style={styles.compactTitle} numberOfLines={1}>
              {structure.name}
            </Text>
          </View>

          {structure.stageMode !== 'full_league' && (
            <View style={styles.compactTabGroup}>
              <TouchableOpacity
                style={[styles.compactTabBtn, activeTab === 'league' && styles.compactTabBtnOn]}
                onPress={() => setActiveTab('league')}
              >
                <Text style={[styles.compactTabTxt, activeTab === 'league' && styles.compactTabTxtOn]}>
                  예선 리그
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.compactTabBtn, activeTab === 'knockout' && styles.compactTabBtnOn]}
                onPress={() => setActiveTab('knockout')}
              >
                <Text style={[styles.compactTabTxt, activeTab === 'knockout' && styles.compactTabTxtOn]}>
                  본선{activeTeamBracketsCount > 0 ? ` (${activeTeamBracketsCount}개)` : leagueProgress.allDone ? ' (확인대기)' : ''}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {onToggleMenuCollapsed && (
            <TouchableOpacity style={styles.menuExpandBtn} onPress={onToggleMenuCollapsed}>
              <Text style={styles.menuExpandTxt}>☰ 메뉴 펼치기 ▼</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <View style={styles.header}>
          {/* 상단 1줄 반응형 배치: 좌측 부서명·진행요약 / 우측 컨트롤 칩·메뉴 감추기 */}
          <View style={styles.headerTopRow}>
            <View style={styles.headerTitleBlock}>
              <View style={styles.titleRow}>
                <View style={styles.modeTagTeam}>
                  <Text style={styles.modeTagTeamTxt}>단체전</Text>
                </View>
                <Text style={styles.title} numberOfLines={1}>{structure.name}</Text>
              </View>
              <Text style={styles.subtitle}>
                {formatMeta.label} · 예선 {groups.length}개 조 · 완료 {leagueProgress.finished}/{leagueProgress.total}경기
              </Text>
            </View>

            <View style={styles.quickActionBar}>
              {userScope.canManageExceptions && (
                <>
                  <TouchableOpacity
                    style={styles.autoLockChip}
                    onPress={handleCycleAutoLockMinutes}
                  >
                    <Text style={styles.autoLockChipTxt}>⏱️ 자동 잠금: {autoLockLabel}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.exceptionBtn}
                    onPress={() => setShowExceptionModal(true)}
                  >
                    <Text style={styles.quickBtnTxt}>당일 예외·기권</Text>
                  </TouchableOpacity>
                  {activeTab === 'knockout' && bracketRounds.length > 0 && (
                    <TouchableOpacity
                      style={[styles.structLockChip, !isBracketLocked && styles.structLockChipOpen]}
                      onPress={handleToggleLock}
                    >
                      <Text style={styles.structLockTxt}>
                        {isBracketLocked ? '🔒 구조 잠금 중' : '🔓 구조 잠금 해제'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {onToggleMenuCollapsed && (
                <TouchableOpacity style={styles.menuCollapseBtn} onPress={onToggleMenuCollapsed}>
                  <Text style={styles.menuCollapseTxt}>▲ 메뉴 감추기</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {structure.stageMode !== 'full_league' && (
            <View style={styles.tabRow}>
              <TouchableOpacity
                style={[styles.tabBtn, activeTab === 'league' && styles.tabBtnActive]}
                onPress={() => setActiveTab('league')}
              >
                <Text style={[styles.tabText, activeTab === 'league' && styles.tabTextActive]}>
                  예선 리그 현황판
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabBtn, activeTab === 'knockout' && styles.tabBtnActive]}
                onPress={() => setActiveTab('knockout')}
              >
                <Text style={[styles.tabText, activeTab === 'knockout' && styles.tabTextActive]}>
                  본선 토너먼트 {activeTeamBracketsCount > 0 ? `(${activeTeamBracketsCount}개 진행)` : leagueProgress.allDone ? '(예선완료 · 확인대기)' : ''}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {toastMsg !== '' && (
        <View style={styles.toastBar}>
          <Text style={styles.toastText}>{toastMsg}</Text>
        </View>
      )}

      {/* ==================== 예선 리그 조 선택 탭 바 (개인전과 동일한 가로 선택 방식) ==================== */}
      {activeTab === 'league' && groups.length > 0 && (
        <View style={styles.groupTabContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 14 }}
          >
            {groups.map((group) => {
              const isSelected = selectedGroupId === group.groupId;
              const isMyPin =
                userScope.role === ROLES.PIN_PLAYER &&
                userScope.myGroupIds.includes(group.groupId);
              const gMatches = leagueMatches.filter((m) => m.groupId === group.groupId && !m.isVoid);
              const isGroupDone =
                gMatches.length > 0 && gMatches.every((m) => m.status === 'finished');
              const label = getGroupDisplayName(group);
              return (
                <TouchableOpacity
                  key={`gtab-${group.groupId}`}
                  style={[styles.groupTabPill, isSelected && styles.groupTabPillActive]}
                  onPress={() => setSelectedGroupId(group.groupId)}
                >
                  <Text style={[styles.groupTabText, isSelected && styles.groupTabTextActive]}>
                    {isMyPin ? `🎯 ${label}` : label}
                    {isGroupDone ? ' ✓' : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}

            {userScope.canManageExceptions && activeSelectedGroup && (
              <TouchableOpacity
                style={styles.groupTabRenameBtn}
                onPress={() => openRenameTeamGroupModal(activeSelectedGroup)}
              >
                <Text style={styles.groupTabRenameTxt}>✏️ 이름수정</Text>
              </TouchableOpacity>
            )}

            {groups.length > 1 && (
              <TouchableOpacity
                style={[
                  styles.groupTabAllBtn,
                  selectedGroupId === 'ALL' && styles.groupTabAllBtnActive,
                ]}
                onPress={() => setSelectedGroupId(selectedGroupId === 'ALL' ? groups[0].groupId : 'ALL')}
              >
                <Text
                  style={[
                    styles.groupTabAllTxt,
                    selectedGroupId === 'ALL' && styles.groupTabAllTxtActive,
                  ]}
                >
                  📋 전체 조 ({groups.length})
                </Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      )}

      {/* ==================== 예선 리그 현황판 ==================== */}
      {activeTab === 'league' && (
        <ScrollView
          contentContainerStyle={{
            padding: 14,
            paddingBottom:
              structure.stageMode !== 'full_league' && userScope.canManageExceptions ? 120 : 40,
          }}
        >
          <View ref={teamLeagueCaptureRef} collapsable={false} style={{ backgroundColor: '#F5F7FA' }}>
          {visibleLeagueGroups.map((group) => {
            const rawGroupMatches = leagueMatches.filter((m) => m.groupId === group.groupId);
            const groupMatches = [...rawGroupMatches].sort((a, b) => {
              const aDone = a.status === 'finished' || a.isVoid ? 1 : 0;
              const bDone = b.status === 'finished' || b.isVoid ? 1 : 0;
              if (aDone !== bDone) return aDone - bDone;
              return 0;
            });
            const standings = standingsByGroup[group.groupId] || [];
            const isMyPinGroup =
              userScope.role === ROLES.PIN_PLAYER &&
              userScope.myGroupIds.includes(group.groupId);

            return (
              <View key={group.groupId} style={styles.groupCard}>
                <View style={styles.groupHeader}>
                  {/* 1행: 조 이름 · 내 조 배지 · 승점제/진출 메타 */}
                  <View style={styles.groupHeaderTopRow}>
                    <View style={styles.groupTitleLeftWrap}>
                      <Text style={styles.groupTitle} numberOfLines={1}>
                        {getGroupDisplayName(group)}
                      </Text>
                      {userScope.canManageExceptions && selectedGroupId === 'ALL' && (
                        <TouchableOpacity
                          style={styles.groupRenameBtn}
                          onPress={() => openRenameTeamGroupModal(group)}
                        >
                          <Text style={styles.groupRenameTxt}>✏️ 이름수정</Text>
                        </TouchableOpacity>
                      )}
                      {isMyPinGroup && (
                        <Text style={styles.myGroupBadge}>내 조 · 입력가능</Text>
                      )}
                    </View>
                    <View style={styles.groupMetaRightWrap}>
                      {formatMeta.scoringMode === TEAM_SCORING_MODES.POINTS && (
                        <View style={styles.pointsModeBadge}>
                          <Text style={styles.pointsModeBadgeTxt}>
                            ⭐ 승점제 (단{formatMeta.singlesPoints}·복{formatMeta.doublesPoints})
                          </Text>
                        </View>
                      )}
                      <Text style={styles.groupMeta}>
                        {structure.stageMode === 'full_league'
                          ? '단일 풀리그'
                          : `상위 ${advancePerGroup}팀 진출`}
                      </Text>
                    </View>
                  </View>

                  {/* 2행: 액션 버튼 줄 (모바일에서도 제목 찌그러짐·겹침·잘림 방지) */}
                  <View style={styles.groupHeaderActionRow}>
                    <TouchableOpacity
                      disabled={refreshing}
                      style={styles.standingsRefreshBtn}
                      onPress={async () => {
                        await fetchCurrentTabOnce();
                        showToast('✓ 최신 점수와 순위가 반영되었습니다.');
                      }}
                    >
                      <Text style={styles.standingsRefreshTxt}>
                        {refreshing ? '갱신 중...' : '🔄 순위 새로고침'}
                      </Text>
                    </TouchableOpacity>
                    {(tieReportsByGroup[group.groupId] || []).length > 0 && (
                      <TouchableOpacity
                        style={styles.tieReportBtn}
                        onPress={() =>
                          setTieBreakReportModal({
                            groupName: getGroupDisplayName(group),
                            tieGroups: tieReportsByGroup[group.groupId] || [],
                          })
                        }
                      >
                        <Text style={styles.tieReportBtnTxt}>📊 동률 산출 근거 ?</Text>
                      </TouchableOpacity>
                    )}
                    {onPrintLeagueSheet && (
                      <TouchableOpacity
                        style={styles.groupPrintBtn}
                        onPress={() => onPrintLeagueSheet(leagueMatches, group.groupId, manualOverrides)}
                      >
                        <Text style={styles.groupPrintTxt}>🖨️ 이 조 인쇄</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>

                <View style={styles.tableHeader}>
                  <Text style={[styles.th, { width: 34 }]}>순위</Text>
                  <Text style={[styles.th, { flex: 1, textAlign: 'left' }]}>팀명</Text>
                  <Text style={[styles.th, { width: 42 }]}>승-패</Text>
                  <Text style={[styles.th, { width: 36 }]}>승점</Text>
                  <Text style={[styles.th, { width: 50 }]}>매치율</Text>
                  <Text style={[styles.th, { width: 50 }]}>세트율</Text>
                </View>

                {standings.map((row, idx) => {
                  const isAdvancing =
                    !row.withdrawn &&
                    structure.stageMode !== 'full_league' &&
                    row.rank <= advancePerGroup;
                  const rowMembers = getTeamMembersParen(row.teamId, row.teamName);
                  return (
                    <View
                      key={row.teamId}
                      style={[
                        styles.tableRow,
                        isAdvancing && styles.advancingRow,
                        row.withdrawn && { opacity: 0.45 },
                      ]}
                    >
                      <View style={{ width: 34, alignItems: 'center' }}>
                        <Text style={[styles.rankBadge, isAdvancing && styles.rankBadgeAdv]}>
                          {row.withdrawn ? '-' : row.rank}
                        </Text>
                      </View>
                      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 4 }}>
                        <Text style={styles.teamCell} numberOfLines={2}>
                          {row.teamName}
                          {rowMembers ? (
                            <Text style={styles.teamMembersInline}> {rowMembers}</Text>
                          ) : null}
                          {row.withdrawn ? ' (기권)' : ''}
                        </Text>

                      </View>
                      <Text style={[styles.td, { width: 42 }]}>
                        {row.wins}-{row.losses}
                      </Text>
                      <Text style={[styles.tdBold, { width: 36 }]}>{row.points}</Text>
                      <Text style={[styles.td, { width: 50 }]}>{formatRatio(row.matchRatio)}</Text>
                      <Text style={[styles.td, { width: 50 }]}>{formatRatio(row.setRatio)}</Text>
                    </View>
                  );
                })}

                {/* v9-1: 경기별 점수 입력 헤더 + 조 단위 일괄 잠금/해제 버튼 */}
                <View style={styles.matchHeaderBar}>
                  <Text style={styles.matchSectionLabel}>예선 경기</Text>
                  {userScope.canManageExceptions && (
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        style={styles.bulkLockBtn}
                        onPress={() =>
                          handleBulkGroupLock(group.groupId, getGroupDisplayName(group), 'lock_completed')
                        }
                      >
                        <Text style={styles.bulkLockTxt}>🔒 완료경기 일괄잠금</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.bulkUnlockBtn}
                        onPress={() =>
                          handleBulkGroupLock(group.groupId, getGroupDisplayName(group), 'unlock_all')
                        }
                      >
                        <Text style={styles.bulkUnlockTxt}>🔓 조 전체 잠금해제</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>

                {groupMatches.map((m) => {
                  const lockSt = getMatchLockStatus(m, autoLockMinutes, nowMs);
                  const teamMk = structureId ? makeTeamLeagueMatchKey(structureId, m.matchId) : '';
                  const teamTblInfo = teamMk ? tableLookupMap[teamMk] : null;
                  const teamTblLabel = formatTableBadgeText(teamTblInfo, tableBoardHasTwoFloors, {
                    includeQueue: true,
                    forPrint: false,
                  });
                  return (
                    <View
                      key={m.matchId}
                      style={[
                        styles.matchCardWrap,
                        m.status === 'finished' && styles.matchRowFinished,
                        m.isVoid && { opacity: 0.5, backgroundColor: '#F3F4F6' },
                      ]}
                    >
                      {/* v9-1 + v11.2: 카드 상단 배정 테이블 뱃지 + 잠금 상태 + 운영자 개별 잠금/해제 버튼 */}
                      {(lockSt.badgeText !== '' || userScope.canManageExceptions || Boolean(teamTblLabel)) && !m.isVoid && (
                        <View style={styles.matchTopMeta}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            {Boolean(teamTblLabel) && (
                              <Text
                                style={[
                                  styles.tableAssignPill,
                                  teamTblInfo?.status === 'calling'
                                    ? styles.tableAssignCalling
                                    : teamTblInfo?.status === 'playing'
                                    ? styles.tableAssignPlaying
                                    : styles.tableAssignQueued,
                                ]}
                              >
                                🏓 {teamTblLabel}
                              </Text>
                            )}
                            <Text
                              style={[
                                styles.lockBadgeTxt,
                                lockSt.isLocked
                                  ? styles.lockBadgeRed
                                  : lockSt.mode === 'manual_unlocked'
                                  ? styles.lockBadgeGreen
                                  : styles.lockBadgeAmber,
                              ]}
                            >
                              {lockSt.badgeText || '입력 대기'}
                            </Text>
                          </View>

                          {userScope.canManageExceptions && (
                            <TouchableOpacity
                              style={[
                                styles.miniLockBtn,
                                lockSt.isLocked ? styles.miniUnlockBg : styles.miniLockBg,
                              ]}
                              onPress={() =>
                                handleToggleSingleLock({
                                  mode: 'league',
                                  matchId: m.matchId,
                                  action: lockSt.isLocked ? 'unlock' : 'lock',
                                })
                              }
                            >
                              <Text style={styles.miniLockTxt}>
                                {lockSt.isLocked ? '🔓 잠금 해제' : '🔒 잠금'}
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}

                      {(() => {
                        const membersA = getTeamMembersParen(m.teamAId, m.teamAName);
                        const membersB = getTeamMembersParen(m.teamBId, m.teamBName);
                        return (
                          <TouchableOpacity
                            style={styles.matchScoreRow}
                            onPress={() =>
                              handleOpenMatchModal('league', m, null, null, `${getGroupDisplayName(group)} 예선`)
                            }
                          >
                            <Text
                              style={[
                                styles.matchTeam,
                                m.winnerTeamId === m.teamAId && styles.winnerText,
                              ]}
                              numberOfLines={2}
                            >
                              {m.teamAName}
                              {membersA ? (
                                <Text
                                  style={[
                                    styles.matchTeamMembers,
                                    m.winnerTeamId === m.teamAId && styles.winnerMembersText,
                                  ]}
                                >
                                  {' '}{membersA}
                                </Text>
                              ) : null}
                            </Text>

                            <View style={styles.scorePill}>
                              <Text style={styles.scorePillText}>
                                {m.isVoid
                                  ? '무효'
                                  : m.isWalkover
                                  ? `부전승 ${m.teamScoreA}:${m.teamScoreB}`
                                  : m.status === 'pending'
                                  ? 'VS'
                                  : `${m.teamScoreA} : ${m.teamScoreB}`}
                              </Text>
                            </View>

                            <Text
                              style={[
                                styles.matchTeam,
                                { textAlign: 'right' },
                                m.winnerTeamId === m.teamBId && styles.winnerText,
                              ]}
                              numberOfLines={2}
                            >
                              {m.teamBName}
                              {membersB ? (
                                <Text
                                  style={[
                                    styles.matchTeamMembers,
                                    m.winnerTeamId === m.teamBId && styles.winnerMembersText,
                                  ]}
                                >
                                  {' '}{membersB}
                                </Text>
                              ) : null}
                            </Text>
                          </TouchableOpacity>
                        );
                      })()}
                    </View>
                  );
                })}
              </View>
            );
          })}
          </View>

          {/* 하단 결과 공유 · 이미지/PDF 저장 · 결과/전체조 인쇄 바 (개인전과 동일 위치) */}
          <View style={styles.leagueFooterBar}>
            <TouchableOpacity
              style={styles.koActionBtnSub}
              onPress={handleShareTeamLeagueResults}
            >
              <Text style={styles.koActionBtnSubTxt}>📤 결과 공유</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.koActionBtnPrimary}
              onPress={() => setShowLeagueExportModal(true)}
            >
              <Text style={styles.koActionBtnPrimaryTxt}>⬇️ 이미지 · PDF 저장</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.koActionBtnSub}
              onPress={() => setShowLeaguePrintModal(true)}
            >
              <Text style={styles.koActionBtnSubTxt}>🖨️ 결과 인쇄</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}

      {activeTab === 'league' && structure.stageMode !== 'full_league' && userScope.canManageExceptions && (
        <View style={styles.bottomBar}>
          <TouchableOpacity
            style={[styles.advanceBtn, leagueProgress.allDone && styles.advanceBtnReady]}
            onPress={() => {
              setActiveTab('knockout');
              setKoViewMode('auto');
            }}
          >
            <Text style={styles.advanceBtnText}>
              {activeTeamBracketsCount > 0
                ? `🏆 본선 토너먼트 보기 · 관리 (${activeTeamBracketsCount}/${koPresets.length}개 진행) →`
                : leagueProgress.allDone
                ? '✅ 예선 완료 · 본선 토너먼트 설정 확인으로 이동 →'
                : '🏆 본선 토너먼트 설정 · 확인으로 이동 →'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ==================== 본선 토너먼트 (설정·확인 ↔ 대진표 분리 + 상위부/하위부 멀티 부서) ==================== */}
      {activeTab === 'knockout' && (
        <View style={{ flex: 1 }}>
          {/* 본선 상단 서브 헤더: 설정 ↔ 대진표 전환 + 초기화 보호 */}
          {userScope.canManageExceptions && !menuCollapsed && (
            <View style={styles.koSubHeader}>
              {effectiveKoView === 'bracket' ? (
                <TouchableOpacity onPress={() => setKoViewMode('setup')}>
                  <Text style={styles.koSubNavLink}>← 본선 설정</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity onPress={() => setActiveTab('league')}>
                  <Text style={styles.koSubNavLink}>← 예선 리그</Text>
                </TouchableOpacity>
              )}

              <Text style={styles.koSubTitle} numberOfLines={1}>
                {effectiveKoView === 'setup'
                  ? `${activeKoPreset.name} 본선 설정`
                  : `${activeKoPreset.name} 대진표`}
              </Text>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                {effectiveKoView === 'setup' && bracketRounds.length > 0 && (
                  <TouchableOpacity onPress={() => setKoViewMode('bracket')}>
                    <Text style={[styles.koSubNavLink, { color: '#059669' }]}>대진표 →</Text>
                  </TouchableOpacity>
                )}
                {bracketRounds.length > 0 && (
                  <TouchableOpacity onPress={handleResetActiveTeamBracket}>
                    <Text style={[styles.koSubNavLink, { color: '#DC2626' }]}>초기화</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}

          {/* 본선 부서 탭 바 (통합부 / 상위부 / 하위부 + 부서 추가 + 이름수정 + 전체 부서 순위) */}
          <View style={styles.groupTabContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 14 }}
            >
              {koPresets.map((p, idx) => {
                const selected = p.id === activeKoPreset.id;
                const dId = getTeamBracketDocId(structureId, p.id, idx === 0);
                const created = Array.isArray(teamBracketsByDocId[dId]?.rounds) && teamBracketsByDocId[dId].rounds.length > 0;
                return (
                  <TouchableOpacity
                    key={`kotab-${p.id}`}
                    style={[styles.groupTabPill, selected && styles.groupTabPillActive]}
                    onPress={() => {
                      setActiveKoId(p.id);
                      setKoViewMode('auto');
                    }}
                  >
                    <Text style={[styles.groupTabText, selected && styles.groupTabTextActive]}>
                      {p.name}{created ? ' ✓' : ''}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              {userScope.canManageExceptions && (
                <>
                  <TouchableOpacity
                    style={styles.koAddDivChip}
                    onPress={() => {
                      setNewKoDivName(koPresets.length === 1 ? '하위부' : `본선 ${koPresets.length + 1}부`);
                      setShowAddKoDivModal(true);
                    }}
                  >
                    <Text style={styles.koAddDivChipTxt}>+ 부서 추가</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.groupTabRenameBtn}
                    onPress={() => {
                      setRenameKoDivInput(activeKoPreset.name);
                      setShowRenameKoDivModal(true);
                    }}
                  >
                    <Text style={styles.groupTabRenameTxt}>✏️ 이름수정</Text>
                  </TouchableOpacity>
                </>
              )}

              <TouchableOpacity
                style={styles.koSummaryChip}
                onPress={() => setShowKoSummaryModal(true)}
              >
                <Text style={styles.koSummaryChipTxt}>🏆 전체 부서 순위</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>

          {effectiveKoView === 'setup' && userScope.canManageExceptions ? (
            /* ==================== 단체전 본선 설정 · 확인 중간 화면 ==================== */
            <ScrollView contentContainerStyle={styles.koSetupScroll} keyboardShouldPersistTaps="handled">
              {isBracketLocked && bracketRounds.length > 0 && (
                <View style={styles.koLockWarnBanner}>
                  <Text style={styles.koLockWarnTxt}>
                    🔒 [{activeKoPreset.name}] 대진표 생성 완료 (잠금 보호 중) — 실수 덮어쓰기를 방지하기 위해 설정이 잠겨 있습니다. 대진표를 다시 짜려면 상단 [초기화] 후 진행해 주세요.
                  </Text>
                </View>
              )}

              {!isBracketLocked && koImportMode && leagueProgress.allDone && leagueAdvancingPreview.length >= 2 && (
                <View style={styles.koReadyConfirmBanner}>
                  <Text style={styles.koReadyConfirmTitle}>
                    ✅ 예선 리그 전 경기 완료 — 본선 진출 명단 자동 준비됨 (운영자 확인 대기)
                  </Text>
                  <Text style={styles.koReadyConfirmDesc}>
                    설정된 기준([{activeKoPreset.name}] 각 조 {activeKoPreset.rankStart}~{activeKoPreset.rankEnd}위)으로 총 {leagueAdvancingPreview.length}팀(자동 {koPreviewBracketSize}강 · 부전승 {koPreviewByes}팀)이 준비되었습니다. 아래 진출 팀과 경기 방식을 확인하신 뒤 하단 [본선 대진표 생성 및 잠금]을 눌러 확정해 주세요.
                  </Text>
                </View>
              )}

              <View style={styles.koSetupCard}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <Text style={styles.koSetupSecTitle}>기본 정보 · 진출 방식 설정</Text>
                  {koPresets.length > 1 && !isBracketLocked && (
                    <TouchableOpacity onPress={handleDeleteTeamKoDivision}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#DC2626' }}>이 부서 삭제</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {/* 리그전 결과 불러오기 vs 직접 팀 선택 전환 */}
                <View style={styles.koModeRow}>
                  <TouchableOpacity
                    disabled={isBracketLocked}
                    style={[styles.koModeBtn, koImportMode && styles.koModeBtnOn]}
                    onPress={() => setKoImportMode(true)}
                  >
                    <Text style={[styles.koModeBtnTxt, koImportMode && styles.koModeBtnTxtOn]}>
                      리그전 결과 불러오기
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={isBracketLocked}
                    style={[styles.koModeBtn, !koImportMode && styles.koModeBtnOn]}
                    onPress={() => {
                      setKoImportMode(false);
                      if (manualKoTeamIds.length === 0) {
                        setManualKoTeamIds(leagueAdvancingPreview.map((t) => t.teamId));
                      }
                    }}
                  >
                    <Text style={[styles.koModeBtnTxt, !koImportMode && styles.koModeBtnTxtOn]}>
                      직접 팀 선택 · 시드 설정
                    </Text>
                  </TouchableOpacity>
                </View>

                {koImportMode ? (
                  <View style={styles.koRangeBox}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                      <Text style={{ fontSize: 13, fontWeight: '800', color: '#1E3A8A' }}>순위 범위:</Text>
                      <TouchableOpacity
                        disabled={isBracketLocked}
                        style={styles.koMiniStepBtn}
                        onPress={() =>
                          handleUpdateActiveKoPreset({ rankStart: Math.max(1, activeKoPreset.rankStart - 1) })
                        }
                      >
                        <Text style={styles.koMiniStepTxt}>-</Text>
                      </TouchableOpacity>
                      <Text style={styles.koRankNumTxt}>{activeKoPreset.rankStart}위</Text>
                      <TouchableOpacity
                        disabled={isBracketLocked}
                        style={styles.koMiniStepBtn}
                        onPress={() =>
                          handleUpdateActiveKoPreset({ rankStart: Math.min(20, activeKoPreset.rankStart + 1) })
                        }
                      >
                        <Text style={styles.koMiniStepTxt}>+</Text>
                      </TouchableOpacity>
                      <Text style={{ fontWeight: '800', color: '#64748B' }}>~</Text>
                      <TouchableOpacity
                        disabled={isBracketLocked}
                        style={styles.koMiniStepBtn}
                        onPress={() =>
                          handleUpdateActiveKoPreset({
                            rankEnd: Math.max(activeKoPreset.rankStart, activeKoPreset.rankEnd - 1),
                          })
                        }
                      >
                        <Text style={styles.koMiniStepTxt}>-</Text>
                      </TouchableOpacity>
                      <Text style={styles.koRankNumTxt}>{activeKoPreset.rankEnd}위</Text>
                      <TouchableOpacity
                        disabled={isBracketLocked}
                        style={styles.koMiniStepBtn}
                        onPress={() =>
                          handleUpdateActiveKoPreset({ rankEnd: Math.min(20, activeKoPreset.rankEnd + 1) })
                        }
                      >
                        <Text style={styles.koMiniStepTxt}>+</Text>
                      </TouchableOpacity>
                      <Text style={{ fontSize: 12.5, color: '#475569', fontWeight: '600' }}>까지 진출</Text>
                    </View>
                    <Text style={{ fontSize: 11.5, color: '#475569' }}>
                      예선 진행 현황: {leagueProgress.finished} / {leagueProgress.total}경기 완료
                      {leagueProgress.allDone ? ' (전 경기 완료 ✓)' : ' (진행 중)'}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.koRangeBox}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#334155', marginBottom: 8 }}>
                      본선에 출전할 팀을 선택하세요 (선택 순서대로 시드 반영 · 현재 {manualSelectedTeams.length}팀)
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {allNonWithdrawnTeams.map((team) => {
                        const pickedIdx = manualKoTeamIds.indexOf(team.teamId);
                        const isPicked = pickedIdx >= 0;
                        return (
                          <TouchableOpacity
                            key={`mko-${team.teamId}`}
                            disabled={isBracketLocked}
                            style={[styles.koPickTeamChip, isPicked && styles.koPickTeamChipOn]}
                            onPress={() => {
                              setManualKoTeamIds((prev) =>
                                prev.includes(team.teamId)
                                  ? prev.filter((id) => id !== team.teamId)
                                  : [...prev, team.teamId]
                              );
                            }}
                          >
                            <Text style={[styles.koPickTeamTxt, isPicked && { color: '#FFFFFF' }]}>
                              {isPicked ? `${pickedIdx + 1}. ` : '+ '}{team.teamName} ({team.groupLabel})
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}

                {/* 본선 경기 방식 선택 */}
                <View style={{ marginTop: 12 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#334155', marginBottom: 6 }}>
                    본선 경기 방식 ({activeKoPreset.name})
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {Object.values(TEAM_MATCH_FORMATS).map((fmt) => {
                      const active = (activeKoPreset.formatId || formatId) === fmt.id;
                      return (
                        <TouchableOpacity
                          key={`kofmt-${fmt.id}`}
                          disabled={isBracketLocked}
                          style={[styles.koFmtChip, active && styles.koFmtChipOn]}
                          onPress={() => handleUpdateActiveKoPreset({ formatId: fmt.id })}
                        >
                          <Text style={[styles.koFmtChipTxt, active && { color: '#FFFFFF' }]}>
                            {fmt.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>

                {/* 진출 예정 팀 최종 확인 목록 */}
                <View style={{ marginTop: 14 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#1E293B', marginBottom: 6 }}>
                    진출 예정 팀 확인 ({effectiveKoPreviewTeams.length}팀)
                  </Text>
                  {effectiveKoPreviewTeams.length === 0 ? (
                    <Text style={{ fontSize: 12, color: '#94A3B8' }}>
                      해당 순위 범위에 해당하는 진출 팀이 없습니다.
                    </Text>
                  ) : (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {effectiveKoPreviewTeams.map((team, idx) => (
                        <View key={`prev-${team.teamId}`} style={styles.koPreviewChip}>
                          <Text style={styles.koPreviewChipTxt}>
                            {idx + 1}. {team.teamName} ({team.groupLabel} · {team.wins}승{team.losses}패)
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                  <Text style={{ fontSize: 12, color: '#2563EB', fontWeight: '700', marginTop: 8 }}>
                    {koPreviewBracketSize >= 2
                      ? `* 자동 ${koPreviewBracketSize}강 편성 (부전승 ${koPreviewByes}팀 자동 배치 · 같은 조 반대편 분산)`
                      : '* 본선 토너먼트 생성을 위해 최소 2팀 이상 필요합니다.'}
                  </Text>
                </View>

                {/* 하단 액션 버튼 */}
                {bracketRounds.length > 0 ? (
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
                    <TouchableOpacity
                      style={[styles.advanceBtn, { flex: 1, backgroundColor: '#059669' }]}
                      onPress={() => setKoViewMode('bracket')}
                    >
                      <Text style={styles.advanceBtnText}>대진표 보기 →</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.advanceBtn, { backgroundColor: '#DC2626', paddingHorizontal: 20 }]}
                      onPress={handleResetActiveTeamBracket}
                    >
                      <Text style={styles.advanceBtnText}>초기화</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={[
                      styles.advanceBtn,
                      { marginTop: 18, backgroundColor: effectiveKoPreviewTeams.length >= 2 ? '#1E3A8A' : '#94A3B8' },
                    ]}
                    onPress={handleGenerateKnockout}
                  >
                    <Text style={styles.advanceBtnText}>
                      ✅ 확인 완료 · [{activeKoPreset.name}] 본선 대진표 생성 및 잠금
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </ScrollView>
          ) : bracketRounds.length === 0 ? (
            <View style={styles.centerBox}>
              <Text style={styles.emptyBracketText}>
                아직 [{activeKoPreset.name}] 본선 토너먼트 대진표가 생성되지 않았습니다.
              </Text>
              <TouchableOpacity style={styles.goLeagueBtn} onPress={() => setActiveTab('league')}>
                <Text style={styles.goLeagueBtnText}>예선 현황판으로 이동</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <PrecisionBracketBoard
                rounds={teamBracketNormalizedRounds}
                themeColor="#1E3A8A"
                themeSoftBg="#EFF6FF"
                themeSoftBorder="#BFDBFE"
                isTeam
                tournamentTitle={teamTourneyTitle}
                eventLabel={`${structure?.name || '단체전'} · 본선 ${activeKoPreset.name}`}
                bracketTitle={`${structure?.name || '단체전'} · ${activeKoPreset.name} (${teamBracketSize}강 대진표)`}
                championName={teamChampionName}
                championMembers={teamChampionMembers}
                captureRef={teamBracketCaptureRef}
              />

              <View style={styles.koActionBar}>
                <TouchableOpacity
                  style={styles.koActionBtnSub}
                  onPress={handleShareTeamBracketResults}
                >
                  <Text style={styles.koActionBtnSubTxt}>📤 결과 공유</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.koActionBtnPrimary}
                  onPress={handleSaveTeamBracketImage}
                >
                  <Text style={styles.koActionBtnPrimaryTxt}>⬇️ 대진표 이미지 저장</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.koActionBtnSub}
                  onPress={handlePrintTeamBracket}
                >
                  <Text style={styles.koActionBtnSubTxt}>🖨️ 결과 인쇄</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      )}

      <TeamMatchModal
        visible={!!modalTarget}
        match={modalTarget?.match || null}
        draftScopeKey={`${tournamentId}_${structureId}`}
        teamAMembers={teamMap[modalTarget?.match?.teamAId]?.members || []}
        teamBMembers={teamMap[modalTarget?.match?.teamBId]?.members || []}
        stopOnDecided={
          modalTarget?.mode === 'knockout'
            ? true
            : structure?.teamConfig?.stopOnDecided ?? true
        }
        autoLockMinutes={autoLockMinutes}
        readOnly={!!modalTarget?.readOnly}
        permissionReason={modalTarget?.permissionReason || ''}
        isNextRoundStarted={
          modalTarget?.mode === 'knockout'
            ? isNextKnockoutRoundStarted(bracketRounds, modalTarget.roundIdx, modalTarget.matchIdx)
            : false
        }
        editorScope={userScope}
        onToggleManualLock={
          userScope.canManageExceptions && modalTarget
            ? (action) =>
                handleToggleSingleLock({
                  mode: modalTarget.mode,
                  matchId: modalTarget.match.matchId,
                  roundIdx: modalTarget.roundIdx,
                  matchIdx: modalTarget.matchIdx,
                  action,
                })
            : null
        }
        onPrintOrder={
          onPrintMatchOrder
            ? (draftMatch) => {
                const mk =
                  modalTarget?.mode === 'knockout'
                    ? makeTeamKnockoutMatchKey(activeBracketDocId || structureId, modalTarget.roundIdx, modalTarget.matchIdx)
                    : makeTeamLeagueMatchKey(structureId, draftMatch.matchId);
                const directTblTxt = formatTableBadgeText(
                  mk ? tableLookupMap[mk] : null,
                  tableBoardHasTwoFloors,
                  { includeQueue: false, forPrint: true }
                );
                let fallbackGroupTbl = '';
                if (!directTblTxt && modalTarget?.mode === 'league' && draftMatch?.groupId && structureId) {
                  const sameGroupKeys = leagueMatches
                    .filter((gm) => gm.groupId === draftMatch.groupId)
                    .map((gm) => makeTeamLeagueMatchKey(structureId, gm.matchId));
                  fallbackGroupTbl = resolveGroupTableLabel(
                    sameGroupKeys,
                    tableLookupMap,
                    tableBoardHasTwoFloors
                  );
                }
                const tblTxt = directTblTxt || fallbackGroupTbl;
                onPrintMatchOrder(
                  draftMatch,
                  modalTarget?.roundLabel || '단체전',
                  teamMap[draftMatch.teamAId]?.members || [],
                  teamMap[draftMatch.teamBId]?.members || [],
                  tblTxt
                );
              }
            : null
        }
        onClose={() => setModalTarget(null)}
        onSave={handleSaveMatch}
      />

      {userScope.canManageExceptions && (
        <DayOfExceptionModal
          visible={showExceptionModal}
          db={db}
          tournamentId={tournamentId}
          structure={structure}
          groups={groups}
          leagueMatches={leagueMatches}
          bracketRounds={bracketRounds}
          actorName={userScope?.displayName || '운영자'}
          onClose={() => setShowExceptionModal(false)}
        />
      )}
      {userScope.canManageExceptions && renameTargetGroup && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => !savingGroupName && setRenameTargetGroup(null)}
        >
          <View style={styles.renameModalBg}>
            <View style={styles.renameModalCard}>
              <Text style={styles.renameModalTitle}>✏️ 조 이름 수정</Text>
              <Text style={styles.renameModalDesc}>
                진행 중인 단체전 경기와 점수는 그대로 유지되며, 현황판·전체 대진표 현황·인쇄 기록지에 새 이름이 즉시 반영됩니다.
              </Text>
              <TextInput
                style={styles.renameModalInput}
                placeholder="새 조 이름 입력 (예: A조, 1조)"
                value={renameGroupInput}
                onChangeText={setRenameGroupInput}
                maxLength={20}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={handleSaveTeamGroupName}
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  disabled={savingGroupName}
                  style={styles.renameCancelBtn}
                  onPress={() => setRenameTargetGroup(null)}
                >
                  <Text style={styles.renameCancelTxt}>취소</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={savingGroupName}
                  style={styles.renameSaveBtn}
                  onPress={handleSaveTeamGroupName}
                >
                  <Text style={styles.renameSaveTxt}>
                    {savingGroupName ? '저장 중...' : '수정 완료'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}

      {/* 단체전 예선 이미지 · 기록지 저장/출력 옵션 모달 */}
      {showLeagueExportModal && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setShowLeagueExportModal(false)}
        >
          <View style={styles.renameModalBg}>
            <View style={styles.renameModalCard}>
              <Text style={styles.renameModalTitle}>저장 및 출력 옵션 선택</Text>
              <TouchableOpacity
                style={styles.exportOptRow}
                onPress={() => {
                  setShowLeagueExportModal(false);
                  setTimeout(() => handleSaveTeamLeagueImage(), 100);
                }}
              >
                <Text style={styles.exportOptTxt}>📊 현황판(순위·경기) 이미지 저장</Text>
              </TouchableOpacity>
              {onPrintLeagueSheet && activeSelectedGroup && (
                <TouchableOpacity
                  style={styles.exportOptRow}
                  onPress={() => {
                    setShowLeagueExportModal(false);
                    onPrintLeagueSheet(leagueMatches, activeSelectedGroup.groupId, manualOverrides);
                  }}
                >
                  <Text style={[styles.exportOptTxt, { color: '#DC2626' }]}>
                    📄 현재 조({getGroupDisplayName(activeSelectedGroup)}) 예선 기록지 PDF · 인쇄
                  </Text>
                </TouchableOpacity>
              )}
              {onPrintLeagueSheet && (
                <TouchableOpacity
                  style={styles.exportOptRow}
                  onPress={() => {
                    setShowLeagueExportModal(false);
                    onPrintLeagueSheet(leagueMatches, null, manualOverrides);
                  }}
                >
                  <Text style={[styles.exportOptTxt, { color: '#B91C1C' }]}>
                    📚 전체 조 예선 기록지 일괄 PDF · 인쇄
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[styles.renameCancelBtn, { flex: 0, marginTop: 12 }]}
                onPress={() => setShowLeagueExportModal(false)}
              >
                <Text style={styles.renameCancelTxt}>취소</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      {/* 단체전 예선 결과 인쇄 / 전체 조 인쇄 선택 모달 */}
      {showLeaguePrintModal && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setShowLeaguePrintModal(false)}
        >
          <View style={styles.renameModalBg}>
            <View style={styles.renameModalCard}>
              <Text style={styles.renameModalTitle}>🖨️ 단체전 인쇄 옵션</Text>
              <TouchableOpacity
                style={styles.exportOptRow}
                onPress={() => {
                  setShowLeaguePrintModal(false);
                  setTimeout(() => handlePrintTeamLeagueBoard(), 100);
                }}
              >
                <Text style={styles.exportOptTxt}>🖨️ 현재 화면 현황판 인쇄</Text>
              </TouchableOpacity>
              {onPrintLeagueSheet && activeSelectedGroup && (
                <TouchableOpacity
                  style={styles.exportOptRow}
                  onPress={() => {
                    setShowLeaguePrintModal(false);
                    onPrintLeagueSheet(leagueMatches, activeSelectedGroup.groupId, manualOverrides);
                  }}
                >
                  <Text style={styles.exportOptTxt}>
                    📄 현재 조({getGroupDisplayName(activeSelectedGroup)}) 기록지 인쇄
                  </Text>
                </TouchableOpacity>
              )}
              {onPrintLeagueSheet && (
                <TouchableOpacity
                  style={styles.exportOptRow}
                  onPress={() => {
                    setShowLeaguePrintModal(false);
                    onPrintLeagueSheet(leagueMatches, null, manualOverrides);
                  }}
                >
                  <Text style={[styles.exportOptTxt, { color: '#1D4ED8' }]}>
                    📚 전체 조 기록지 일괄 인쇄
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[styles.renameCancelBtn, { flex: 0, marginTop: 12 }]}
                onPress={() => setShowLeaguePrintModal(false)}
              >
                <Text style={styles.renameCancelTxt}>취소</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      {/* 동률 순위 산출 근거 투명 공개 팝업 (고도화 4) */}
      {tieBreakReportModal && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setTieBreakReportModal(null)}
        >
          <View style={styles.renameModalBg}>
            <View style={[styles.renameModalCard, { maxWidth: 520, maxHeight: '85%' }]}>
              <Text style={styles.renameModalTitle}>
                📊 {tieBreakReportModal.groupName} 동률 순위 산출 근거
              </Text>
              <Text style={styles.renameModalDesc}>
                공식 탁구 규정에 따라 2팀 동률은 승자승, 3팀 이상 동률은 동률 팀 간 상대 매치득실률 → 상대 세트득실률 순으로 순위를 결정합니다.
              </Text>
              <ScrollView style={{ maxHeight: 360 }}>
                {(tieBreakReportModal.tieGroups || []).map((tg) => (
                  <View
                    key={tg.key}
                    style={{
                      backgroundColor: '#F8FAFC',
                      borderWidth: 1,
                      borderColor: '#CBD5E1',
                      borderRadius: 10,
                      padding: 10,
                      marginBottom: 10,
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#1E3A8A', marginBottom: 6 }}>
                      {tg.type === 'h2h'
                        ? `⚖️ 2팀 동률 (승점 ${tg.tiedPoints}점 · 승자승 적용)`
                        : `⚖️ ${tg.tiedTeamNames.length}팀 동률 (승점 ${tg.tiedPoints}점 · 동률 팀 간 미니리그 적용)`}
                    </Text>
                    {(tg.rows || []).map((r, rIdx) => (
                      <View
                        key={`${tg.key}-${rIdx}`}
                        style={{
                          backgroundColor: '#FFFFFF',
                          borderWidth: 1,
                          borderColor: '#E2E8F0',
                          borderRadius: 8,
                          padding: 8,
                          marginBottom: 5,
                        }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>
                          {rIdx + 1}. {r.teamName}
                        </Text>
                        {tg.type === 'h2h' ? (
                          <Text style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                            맞대결: {r.h2hResult} · 전체 매치율 {r.matchRatio} · 세트율 {r.setRatio}
                          </Text>
                        ) : (
                          <Text style={{ fontSize: 12, color: '#475569', marginTop: 2, lineHeight: 17 }}>
                            동률간 전적: {r.subRecord} · 상대 매치율: {r.subMatchDetail}
                            {'\n'}상대 세트율: {r.subSetDetail} · (조 전체: 매치율 {r.overallMatchRatio})
                          </Text>
                        )}
                      </View>
                    ))}
                  </View>
                ))}
              </ScrollView>
              <TouchableOpacity
                style={[styles.renameSaveBtn, { flex: 0, marginTop: 10 }]}
                onPress={() => setTieBreakReportModal(null)}
              >
                <Text style={styles.renameSaveTxt}>확인</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      {/* 단체전 본선 부서 추가 모달 */}
      {userScope.canManageExceptions && showAddKoDivModal && (
        <Modal visible={true} transparent animationType="fade" onRequestClose={() => setShowAddKoDivModal(false)}>
          <View style={styles.renameModalBg}>
            <View style={styles.renameModalCard}>
              <Text style={styles.renameModalTitle}>+ 본선 토너먼트 부서 추가</Text>
              <Text style={styles.renameModalDesc}>
                예선 1~2위는 상위부, 3~4위는 하위부처럼 단체전 본선 부서를 추가로 개설할 수 있습니다.
              </Text>
              <TextInput
                style={styles.renameModalInput}
                placeholder="본선 부서명 (예: 하위부, 중위부)"
                value={newKoDivName}
                onChangeText={setNewKoDivName}
                maxLength={20}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={handleAddTeamKoDivision}
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity style={styles.renameCancelBtn} onPress={() => setShowAddKoDivModal(false)}>
                  <Text style={styles.renameCancelTxt}>취소</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.renameSaveBtn} onPress={handleAddTeamKoDivision}>
                  <Text style={styles.renameSaveTxt}>추가</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}

      {/* 단체전 본선 부서 이름 수정 모달 */}
      {userScope.canManageExceptions && showRenameKoDivModal && (
        <Modal visible={true} transparent animationType="fade" onRequestClose={() => setShowRenameKoDivModal(false)}>
          <View style={styles.renameModalBg}>
            <View style={styles.renameModalCard}>
              <Text style={styles.renameModalTitle}>✏️ 본선 부서 이름 수정</Text>
              <TextInput
                style={styles.renameModalInput}
                placeholder="새 본선 부서명 (예: 상위부, 통합부)"
                value={renameKoDivInput}
                onChangeText={setRenameKoDivInput}
                maxLength={20}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={handleRenameTeamKoDivision}
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity style={styles.renameCancelBtn} onPress={() => setShowRenameKoDivModal(false)}>
                  <Text style={styles.renameCancelTxt}>취소</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.renameSaveBtn} onPress={handleRenameTeamKoDivision}>
                  <Text style={styles.renameSaveTxt}>수정 완료</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}

      {/* 단체전 본선 전체 부서 순위 요약 모달 */}
      {showKoSummaryModal && (
        <Modal visible={true} transparent animationType="fade" onRequestClose={() => setShowKoSummaryModal(false)}>
          <View style={styles.renameModalBg}>
            <View style={[styles.renameModalCard, { maxWidth: 500, maxHeight: '85%' }]}>
              <Text style={styles.renameModalTitle}>🏆 {structure?.name || '단체전'} 본선 부서별 순위</Text>
              <ScrollView style={{ maxHeight: 380, marginTop: 6 }}>
                {koPresets.map((p, idx) => {
                  const dId = getTeamBracketDocId(structureId, p.id, idx === 0);
                  const bDoc = teamBracketsByDocId[dId];
                  const rnds = Array.isArray(bDoc?.rounds) ? bDoc.rounds : [];
                  const finalM = rnds.length > 0 ? rnds[rnds.length - 1]?.matches?.[0] : null;
                  const semiMs = rnds.length >= 2 ? rnds[rnds.length - 2]?.matches || [] : [];
                  const winner = finalM?.winnerTeamId
                    ? (finalM.winnerTeamId === finalM.teamAId ? finalM.teamAName : finalM.teamBName)
                    : null;
                  const runnerUp = finalM?.winnerTeamId
                    ? (finalM.winnerTeamId === finalM.teamAId ? finalM.teamBName : finalM.teamAName)
                    : null;
                  const thirds = semiMs
                    .map((sm) => {
                      if (!sm?.winnerTeamId || sm.isBye) return null;
                      return sm.winnerTeamId === sm.teamAId ? sm.teamBName : sm.teamAName;
                    })
                    .filter((n) => n && n !== '부전승(BYE)' && n !== 'TBD');

                  return (
                    <View
                      key={`kosum-${p.id}`}
                      style={{
                        backgroundColor: '#F8FAFC',
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                        borderRadius: 10,
                        padding: 12,
                        marginBottom: 10,
                      }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: '800', color: '#1E3A8A', marginBottom: 6 }}>
                        📌 {p.name} (예선 {p.rankStart}~{p.rankEnd}위)
                      </Text>
                      {rnds.length === 0 ? (
                        <Text style={{ fontSize: 12, color: '#94A3B8' }}>아직 대진표가 생성되지 않았습니다.</Text>
                      ) : (
                        <View style={{ gap: 4 }}>
                          <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>
                            🥇 우승: {winner || '진행 중'}{winner && finalM ? ` (${finalM.teamScoreA}:${finalM.teamScoreB})` : ''}
                          </Text>
                          <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#334155' }}>
                            🥈 준우승: {runnerUp || '진행 중'}
                          </Text>
                          <Text style={{ fontSize: 12, fontWeight: '600', color: '#475569' }}>
                            🥉 공동 3위: {thirds.length > 0 ? thirds.join(', ') : '진행 중'}
                          </Text>
                        </View>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
              <TouchableOpacity
                style={[styles.renameSaveBtn, { flex: 0, marginTop: 10 }]}
                onPress={() => setShowKoSummaryModal(false)}
              >
                <Text style={styles.renameSaveTxt}>닫기</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      <PinSelfLoginModal
        visible={showPinModal}
        groups={groups}
        playerDB={playerDB}
        tournamentFallbackPin={tournament?.selfScoringPin || null}
        onVerified={(session) => setPinSession(session)}
        onClose={() => setShowPinModal(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FA' },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  header: { backgroundColor: '#1E3A8A', paddingTop: 10, paddingHorizontal: 14, paddingBottom: 9 },
  headerTopRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 },
  headerTitleBlock: { flexShrink: 1, minWidth: 150 },
  compactHeader: { backgroundColor: '#1E3A8A', paddingVertical: 7, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  compactLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  compactTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '800', flexShrink: 1 },
  compactTabGroup: { flexDirection: 'row', gap: 4, backgroundColor: 'rgba(255,255,255,0.14)', padding: 3, borderRadius: 8 },
  compactTabBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  compactTabBtnOn: { backgroundColor: '#FFFFFF' },
  compactTabTxt: { fontSize: 12, fontWeight: '700', color: '#DBEAFE' },
  compactTabTxtOn: { color: '#1E3A8A' },
  menuCollapseBtn: { backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.34)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  menuCollapseTxt: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  menuExpandBtn: { backgroundColor: '#FDE047', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
  menuExpandTxt: { color: '#1E293B', fontSize: 11.5, fontWeight: '800' },
  structLockChip: { backgroundColor: '#FEF3C7', borderWidth: 1, borderColor: '#F59E0B', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  structLockChipOpen: { backgroundColor: '#DCFCE7', borderColor: '#22C55E' },
  structLockTxt: { color: '#1E293B', fontSize: 11.5, fontWeight: '800' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modeTagTeam: { backgroundColor: 'rgba(255,255,255,0.2)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.32)', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  modeTagTeamTxt: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  title: { color: '#FFF', fontSize: 18, fontWeight: '700', flexShrink: 1 },
  subtitle: { color: '#BFDBFE', fontSize: 12, marginTop: 2 },

  quickActionBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 6, marginLeft: 'auto' },
  autoLockChip: { backgroundColor: '#FEF3C7', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  autoLockChipTxt: { color: '#92400E', fontWeight: '800', fontSize: 12 },
  exceptionBtn: { backgroundColor: '#DC2626', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  pinActiveBtn: { backgroundColor: '#16A34A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  pinLoginBtn: { backgroundColor: '#F59E0B', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  pinLoginTxt: { color: '#1E293B', fontWeight: '800', fontSize: 12 },
  refreshBtn: { backgroundColor: '#0284C7', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  liveToggleBtn: { backgroundColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 6 },
  liveToggleOn: { backgroundColor: '#16A34A' },
  printAllBtn: { backgroundColor: 'rgba(255,255,255,0.2)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  quickBtnTxt: { color: '#FFF', fontWeight: '700', fontSize: 12 },

  tabRow: { flexDirection: 'row', gap: 8 },
  tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center' },
  tabBtnActive: { backgroundColor: '#FFF' },
  tabText: { color: '#DBEAFE', fontWeight: '700', fontSize: 13 },
  tabTextActive: { color: '#1E3A8A' },

  toastBar: { backgroundColor: '#0F172A', paddingVertical: 8, paddingHorizontal: 14, alignItems: 'center' },
  toastText: { color: '#FDE047', fontSize: 12.5, fontWeight: '700' },

  groupCard: { backgroundColor: '#FFF', borderRadius: 12, padding: 12, marginBottom: 14, elevation: 2, borderWidth: 1, borderColor: '#E2E8F0' },
  groupHeader: { marginBottom: 10, gap: 8 },
  groupHeaderTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  groupTitleLeftWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  groupMetaRightWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  groupHeaderActionRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  tieReportBtn: { backgroundColor: '#FEF3C7', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: '#F59E0B' },
  tieReportBtnTxt: { fontSize: 11, fontWeight: '800', color: '#B45309' },
  groupTitle: { fontSize: 16, fontWeight: '800', color: '#1E3A8A' },
  myGroupBadge: { backgroundColor: '#DCFCE7', color: '#15803D', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, fontSize: 11, fontWeight: '700', overflow: 'hidden' },
  groupPrintBtn: { backgroundColor: '#EFF6FF', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: '#93C5FD' },
  groupPrintTxt: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },
  groupMeta: { fontSize: 12, color: '#2563EB', fontWeight: '600' },

  tableHeader: { flexDirection: 'row', backgroundColor: '#F1F5F9', paddingVertical: 6, paddingHorizontal: 4, borderRadius: 6 },
  th: { fontSize: 11, fontWeight: '700', color: '#475569', textAlign: 'center' },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderBottomWidth: 1, borderColor: '#F1F5F9' },
  advancingRow: { backgroundColor: '#F0FDF4' },
  rankBadge: { width: 22, height: 22, lineHeight: 22, textAlign: 'center', borderRadius: 11, backgroundColor: '#E2E8F0', fontSize: 12, fontWeight: '700', color: '#334155', overflow: 'hidden' },
  rankBadgeAdv: { backgroundColor: '#16A34A', color: '#FFF' },
  teamCell: { flex: 1, fontSize: 13, fontWeight: '700', color: '#1E293B', paddingLeft: 4, lineHeight: 18 },
  teamMembersInline: { fontSize: 11.5, fontWeight: '500', color: '#475569' },
  upBtn: { paddingHorizontal: 6, paddingVertical: 2, marginLeft: 4, backgroundColor: '#E2E8F0', borderRadius: 4 },
  upBtnText: { fontSize: 10, color: '#334155' },
  td: { fontSize: 12, color: '#475569', textAlign: 'center' },
  tdBold: { fontSize: 12, fontWeight: '800', color: '#1E3A8A', textAlign: 'center' },

  matchHeaderBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 6, flexWrap: 'wrap', gap: 6 },
  matchSectionLabel: { fontSize: 12.5, fontWeight: '700', color: '#475569' },
  bulkLockBtn: { backgroundColor: '#334155', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  bulkLockTxt: { color: '#FFF', fontSize: 11, fontWeight: '700' },
  bulkUnlockBtn: { backgroundColor: '#DCFCE7', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: '#86EFAC' },
  bulkUnlockTxt: { color: '#15803D', fontSize: 11, fontWeight: '700' },

  matchCardWrap: { borderRadius: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 8, overflow: 'hidden' },
  matchRowFinished: { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' },
  matchTopMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 5, borderBottomWidth: 1, borderColor: 'rgba(148,163,184,0.25)', backgroundColor: 'rgba(255,255,255,0.65)' },
  tableAssignPill: { fontSize: 10.5, fontWeight: '800', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  tableAssignCalling: { backgroundColor: '#FFEDD5', color: '#C2410C' },
  tableAssignPlaying: { backgroundColor: '#DBEAFE', color: '#1D4ED8' },
  tableAssignQueued: { backgroundColor: '#E2E8F0', color: '#475569' },
  lockBadgeTxt: { fontSize: 11, fontWeight: '700' },
  lockBadgeRed: { color: '#DC2626' },
  lockBadgeGreen: { color: '#16A34A' },
  lockBadgeAmber: { color: '#B45309' },
  miniLockBtn: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 5 },
  miniLockBg: { backgroundColor: '#E2E8F0' },
  miniUnlockBg: { backgroundColor: '#DCFCE7' },
  miniLockTxt: { fontSize: 11, fontWeight: '700', color: '#1E293B' },

  matchScoreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, paddingHorizontal: 10 },
  matchTeam: { flex: 1, fontSize: 13, fontWeight: '700', color: '#1E293B', lineHeight: 18 },
  matchTeamMembers: { fontSize: 11.5, fontWeight: '500', color: '#64748B' },
  winnerMembersText: { color: '#2563EB', fontWeight: '600' },
  winnerText: { color: '#1D4ED8', fontWeight: '800' },
  scorePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: '#1E3A8A', marginHorizontal: 8 },
  scorePillText: { color: '#FFF', fontWeight: '800', fontSize: 11.5 },

  bottomBar: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 12, backgroundColor: '#FFF', borderTopWidth: 1, borderColor: '#E2E8F0' },
  advanceBtn: { backgroundColor: '#475569', paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
  advanceBtnReady: { backgroundColor: '#16A34A' },
  advanceBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },

  lockBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FEF3C7', paddingHorizontal: 14, paddingVertical: 8 },
  lockStatus: { fontSize: 12, fontWeight: '700', color: '#92400E' },
  lockToggleBtn: { backgroundColor: '#FFF', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: '#D97706' },
  lockToggleText: { fontSize: 12, fontWeight: '700', color: '#B45309' },

  roundColumn: { width: 225, marginRight: 14 },
  roundTitle: { fontSize: 15, fontWeight: '800', color: '#1E3A8A', textAlign: 'center', marginBottom: 10, backgroundColor: '#DBEAFE', paddingVertical: 6, borderRadius: 8 },
  koCard: { position: 'relative', backgroundColor: '#FFF', borderRadius: 10, padding: 10, marginBottom: 12, borderWidth: 1.5, borderColor: '#CBD5E0', elevation: 1 },
  koCardBye: { backgroundColor: '#F8FAFC', borderStyle: 'dashed', opacity: 0.75 },
  koCardDone: { borderColor: '#2563EB', backgroundColor: '#F0F9FF' },
  koLockCorner: { position: 'absolute', top: 4, right: 6, fontSize: 12, zIndex: 2 },
  koTeamLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4, paddingRight: 14 },
  koTeamName: { flex: 1, fontSize: 13, fontWeight: '600', color: '#1E293B', marginRight: 6 },
  koScore: { fontSize: 15, fontWeight: '800', color: '#1D4ED8', minWidth: 20, textAlign: 'right' },
  koDivider: { height: 1, backgroundColor: '#E2E8F0', marginVertical: 4 },
  koHint: { fontSize: 11, color: '#64748B', marginTop: 4, textAlign: 'right' },

  emptyBracketText: { fontSize: 14, color: '#64748B', marginBottom: 12 },
  goLeagueBtn: { backgroundColor: '#2563EB', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8 },
  goLeagueBtnText: { color: '#FFF', fontWeight: '700' },
  groupRenameBtn: { backgroundColor: '#FFFBEB', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: '#FCD34D' },
  groupRenameTxt: { fontSize: 10.5, fontWeight: '700', color: '#B45309' },
  renameModalBg: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', alignItems: 'center', padding: 16 },
  renameModalCard: { width: '100%', maxWidth: 420, backgroundColor: '#FFF', borderRadius: 14, padding: 20 },
  renameModalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginBottom: 6 },
  renameModalDesc: { fontSize: 12, color: '#64748B', lineHeight: 18, marginBottom: 14 },
  renameModalInput: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#0F172A', backgroundColor: '#F8FAFC', marginBottom: 16 },
  renameCancelBtn: { flex: 1, paddingVertical: 11, borderRadius: 8, backgroundColor: '#E2E8F0', alignItems: 'center' },
  renameCancelTxt: { fontSize: 13.5, fontWeight: '700', color: '#334155' },
  renameSaveBtn: { flex: 1, paddingVertical: 11, borderRadius: 8, backgroundColor: '#2563EB', alignItems: 'center' },
  renameSaveTxt: { fontSize: 13.5, fontWeight: '700', color: '#FFF' },
  groupTabContainer: { backgroundColor: '#FFFFFF', paddingVertical: 9, borderBottomWidth: 1, borderColor: '#E2E8F0' },
  groupTabPill: { paddingVertical: 7, paddingHorizontal: 15, borderRadius: 999, backgroundColor: '#F1F5F9', marginRight: 8, borderWidth: 1, borderColor: '#E2E8F0' },
  groupTabPillActive: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  groupTabText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  groupTabTextActive: { color: '#FFFFFF', fontWeight: '700' },
  groupTabRenameBtn: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FCD34D', marginRight: 8 },
  groupTabRenameTxt: { fontSize: 12, fontWeight: '700', color: '#B45309' },
  groupTabAllBtn: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE' },
  groupTabAllBtnActive: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  groupTabAllTxt: { fontSize: 12, fontWeight: '700', color: '#1E3A8A' },
  groupTabAllTxtActive: { color: '#FFFFFF' },
  koActionBar: { flexDirection: 'row', paddingHorizontal: 14, paddingVertical: 10, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderColor: '#E2E8F0', gap: 8 },
  koActionBtnSub: { flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center' },
  koActionBtnSubTxt: { fontSize: 12.5, fontWeight: '700', color: '#0F172A' },
  koActionBtnPrimary: { flex: 1.4, paddingVertical: 11, borderRadius: 10, backgroundColor: '#1E3A8A', alignItems: 'center', justifyContent: 'center' },
  koActionBtnPrimaryTxt: { fontSize: 12.5, fontWeight: '700', color: '#FFFFFF' },
  leagueFooterBar: { flexDirection: 'row', gap: 8, marginTop: 6, marginBottom: 8 },
  exportOptRow: { paddingVertical: 13, borderBottomWidth: 1, borderColor: '#F1F5F9' },
  exportOptTxt: { fontSize: 14.5, fontWeight: '700', color: '#0F172A' },
  koSubHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFFFFF', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderColor: '#E2E8F0' },
  koSubNavLink: { fontSize: 13, fontWeight: '700', color: '#1E3A8A' },
  koSubTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', flexShrink: 1, marginHorizontal: 8 },
  koAddDivChip: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', borderStyle: 'dashed', marginRight: 8 },
  koAddDivChipTxt: { fontSize: 12, fontWeight: '700', color: '#2563EB' },
  koSummaryChip: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#FFF7ED', borderWidth: 1, borderColor: '#FDBA74' },
  koSummaryChipTxt: { fontSize: 12, fontWeight: '700', color: '#C2410C' },
  koSetupScroll: { padding: 14, paddingBottom: 60, width: '100%', maxWidth: 960, alignSelf: 'center' },
  koLockWarnBanner: { backgroundColor: '#FFF8E1', borderWidth: 1, borderColor: '#FFE082', borderRadius: 10, padding: 12, marginBottom: 12 },
  koLockWarnTxt: { fontSize: 12.5, fontWeight: '700', color: '#795548', lineHeight: 19 },
  koReadyConfirmBanner: { backgroundColor: '#ECFDF5', borderWidth: 1.5, borderColor: '#34D399', borderRadius: 12, padding: 14, marginBottom: 12 },
  koReadyConfirmTitle: { fontSize: 13.5, fontWeight: '800', color: '#065F46', marginBottom: 4 },
  koReadyConfirmDesc: { fontSize: 12, color: '#047857', lineHeight: 18 },
  koSetupCard: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 16, borderWidth: 1, borderColor: '#E2E8F0' },
  koSetupSecTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  koModeRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  koModeBtn: { flex: 1, paddingVertical: 11, borderRadius: 10, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC', alignItems: 'center' },
  koModeBtnOn: { borderColor: '#1E3A8A', backgroundColor: '#EFF6FF' },
  koModeBtnTxt: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  koModeBtnTxtOn: { color: '#1E3A8A', fontWeight: '800' },
  koRangeBox: { backgroundColor: '#F1F5F9', borderRadius: 10, padding: 12 },
  koMiniStepBtn: { width: 28, height: 28, borderRadius: 7, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center' },
  koMiniStepTxt: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  koRankNumTxt: { minWidth: 32, textAlign: 'center', fontSize: 13.5, fontWeight: '800', color: '#1E3A8A' },
  koPickTeamChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFFFFF' },
  koPickTeamChipOn: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  koPickTeamTxt: { fontSize: 12, fontWeight: '700', color: '#334155' },
  koFmtChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFFFFF', marginRight: 6 },
  koFmtChipOn: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  koFmtChipTxt: { fontSize: 12, fontWeight: '600', color: '#475569' },
  koPreviewChip: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  koPreviewChipTxt: { fontSize: 12, fontWeight: '700', color: '#1E3A8A' },
  standingsRefreshBtn: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#60A5FA', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  standingsRefreshTxt: { fontSize: 11, fontWeight: '800', color: '#1D4ED8' },
  pointsModeBadge: { backgroundColor: '#F0FDFA', borderWidth: 1, borderColor: '#5EEAD4', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  pointsModeBadgeTxt: { fontSize: 10.5, fontWeight: '800', color: '#0F766E' },
});
