// src/team/TableBoardScreen.js
// v11.1 경기 진행 테이블 현황 관리(코트 배정판) 화면
// - 단일 구장(1층) 기본 + 보조구장(2층) 전체 보기(반응형 좌우/상하 분할) 및 층별 확대 탭
// - 구조도 편집(탁구대/통로/본부석/출입구, 가로·세로·지그재그 넘버링, 구장 프리셋 저장/불러오기)
// - 완전자동 기본: ① 운영자·진행자 1클릭 [▶ 경기 시작] + ④ 결과 저장 시 자동 다음 경기 호출 + 직전 경기 복구
// - 개인전(예선/본선) + 단체전(예선/본선) 통합 관리 · 관람자 내 경기 검색 하이라이트 · 전광판 모드

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  Switch,
  ActivityIndicator,
  Alert,
  Platform,
  useWindowDimensions,
  StyleSheet,
} from 'react-native';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  onSnapshot,
  runTransaction,
} from 'firebase/firestore';
import {
  CELL_TYPES,
  TABLE_STATUS,
  AUTO_ASSIGN_MODES,
  NUMBERING_MODES,
  DEFAULT_PHASE_PRIORITY,
  PHASE_META,
  TABLE_STATUS_META,
  createDefaultTableBoardConfig,
  buildInitialTableBoardData,
  buildFloorObject,
  resizeFloorGrid,
  renumberAllFloors,
  extractLayoutPreset,
  applyLayoutPresetToBoard,
  collectAllTournamentMatches,
  getBusyPlayerSet,
  getAssignedMatchKeySet,
  hasPlayerConflict,
  sortMatchesByPriority,
  toMatchSnapshot,
  appendRecentCall,
  autoFillIdleTables,
  buildTableLookupMap,
  formatTableBadgeText,
  collectLeagueGroups,
  assignGroupMatchesToTables,
  unassignGroupFromBoard,
  autoAssignGroupsToTables,
  clearAllTablesBoard,
  sanitizeTableBoardForFirestore,
  normalizePurePlayerKey,
} from './tableBoardUtils';
import {
  DEFAULT_VOICE_SETTINGS,
  loadVoiceSettings,
  saveVoiceSettings,
  isSpeechSupported,
  unlockAudioEngine,
  getKoreanVoices,
  resolveKoreanVoiceAndPitch,
  cleanNameForSpeech,
  buildVoiceAnnouncementText,
  voiceQueue,
} from './voiceCallUtils';
import { buildTableSchedulePrintHtml, printHtmlDocument } from './teamPrintUtils';

const notify = (title, msg) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.alert(`${title}\n\n${msg}`);
  } else {
    Alert.alert(title, msg);
  }
};

const askConfirm = (title, msg, onYes) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${msg}`)) onYes();
  } else {
    Alert.alert(title, msg, [
      { text: '취소', style: 'cancel' },
      { text: '확인', style: 'destructive', onPress: onYes },
    ]);
  }
};

const formatElapsed = (startMs, nowMs) => {
  if (!startMs) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  if (mins < 1) return '방금';
  if (mins < 60) return `${mins}분`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}시간 ${rem}분`;
};

const formatClockShort = (ms) => {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const AUTO_MODE_LABELS = {
  [AUTO_ASSIGN_MODES.FULL_AUTO]: '완전자동',
  [AUTO_ASSIGN_MODES.SEMI_AUTO]: '반자동',
  [AUTO_ASSIGN_MODES.MANUAL]: '수동',
};

const CELL_TYPE_CYCLE = [
  CELL_TYPES.TABLE,
  CELL_TYPES.AISLE,
  CELL_TYPES.HQ,
  CELL_TYPES.ENTRANCE,
];

const PRIORITY_PRESETS = [
  {
    id: 'ind_first',
    label: '개인전 우선 (예선→본선→단체)',
    order: ['ind_league', 'ind_knockout', 'team_league', 'team_knockout'],
  },
  {
    id: 'team_first',
    label: '단체전 우선 (예선→본선→개인)',
    order: ['team_league', 'team_knockout', 'ind_league', 'ind_knockout'],
  },
  {
    id: 'league_first',
    label: '예선 리그 우선 (개인→단체→본선)',
    order: ['ind_league', 'team_league', 'ind_knockout', 'team_knockout'],
  },
  {
    id: 'ko_first',
    label: '본선 토너먼트 우선 (개인→단체)',
    order: ['ind_knockout', 'team_knockout', 'ind_league', 'team_league'],
  },
];

export default function TableBoardScreen({
  db,
  tournament,
  groupAssignmentsMap = {},
  playerDB = [],
  isAdmin = false,
  isStaffScorer = false,
  actorName = '운영자',
  shouldUseLiveSync = true,
  lastTourneySyncAt = 0,
  scoreboardMode = false,
  standaloneScoreboard = false,
  initialFloorTab = 'all',
  menuCollapsed = false,
  onToggleMenuCollapsed = null,
  onOpenScoreboardWindow = null,
  onToggleScoreboardMode = null,
}) {
  const { width: winWidth } = useWindowDimensions();
  const isWide = winWidth >= 860;
  const isCompactMobile = winWidth < 520;
  const isClosed = Boolean(tournament?.isClosed);
  const isReadOnlyDisplay = Boolean(scoreboardMode || standaloneScoreboard);
  const canManage = Boolean(isAdmin && !isClosed && !isReadOnlyDisplay);
  const canStartMatch = Boolean((isAdmin || isStaffScorer) && !isClosed && !isReadOnlyDisplay);
  const isEnhanced = Array.isArray(tournament?.divisions) && tournament.divisions.length > 0;
  const tournamentId = tournament?.id;

  // 실시간 데이터 상태
  const [boardData, setBoardData] = useState(null);
  const [loadingBoard, setLoadingBoard] = useState(true);
  const [indDivisionsMap, setIndDivisionsMap] = useState({});
  const [teamLeaguesMap, setTeamLeaguesMap] = useState({});
  const [bracketsMap, setBracketsMap] = useState({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [saving, setSaving] = useState(false);

  // 뷰 / 검색 / 필터 상태
  const [floorViewTab, setFloorViewTab] = useState(initialFloorTab || 'all'); // 'all' (기본) | '1' | '2'
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [urlCopiedNotice, setUrlCopiedNotice] = useState(false);
  const [scoreboardDark, setScoreboardDark] = useState(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search || '');
        const tParam = params.get('theme');
        if (tParam === 'light') return false;
        if (tParam === 'dark') return true;
        const saved = window.localStorage?.getItem('tt_scoreboard_theme');
        if (saved === 'light') return false;
        if (saved === 'dark') return true;
      } catch (_) {}
    }
    return true; // 대형 TV/모니터 눈부심 방지를 위해 전광판 기본값은 다크 테마
  });
  const isDarkBoard = Boolean(scoreboardMode && scoreboardDark);

  useEffect(() => {
    if (initialFloorTab) {
      setFloorViewTab(String(initialFloorTab));
    }
  }, [initialFloorTab]);
  const [searchQuery, setSearchQuery] = useState('');
  const [layoutEditMode, setLayoutEditMode] = useState(false);
  const [editDraftBoard, setEditDraftBoard] = useState(null);
  const [editBrush, setEditBrush] = useState('cycle'); // 'cycle' | 'table' | 'aisle' | 'hq' | 'entrance'

  // 조별 테이블 지정 모달 (개인전 1조=1면 / 단체전 1조=2면)
  const [showGroupAssignModal, setShowGroupAssignModal] = useState(false);
  const [groupAssignTab, setGroupAssignTab] = useState('ind_league'); // 'ind_league' | 'team_league'
  const [expandedGroupKey, setExpandedGroupKey] = useState(null);
  const [pickedTeamCellIds, setPickedTeamCellIds] = useState([]);

  // 테이블 상세 / 경기 배정 모달
  const [selectedCellInfo, setSelectedCellInfo] = useState(null); // { floor, cellId }
  const [assignPhaseFilter, setAssignPhaseFilter] = useState('all');
  const [assignSearch, setAssignSearch] = useState('');
  const [showGroupEnqueueBox, setShowGroupEnqueueBox] = useState(false);
  const [showTableMetaEdit, setShowTableMetaEdit] = useState(false);
  const [draftTableNo, setDraftTableNo] = useState('');
  const [draftTableLabel, setDraftTableLabel] = useState('');
  const [draftZoneTag, setDraftZoneTag] = useState('');

  // 구장 이름 변경 모달 (일반 모드에서 즉시 변경용)
  const [renameHallTarget, setRenameHallTarget] = useState(null); // { floor, name }
  const [renameHallInput, setRenameHallInput] = useState('');

  // 구장 프리셋 & 운영 설정 모달
  const [showPresetModal, setShowPresetModal] = useState(false);
  const [venuePresets, setVenuePresets] = useState([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [showPriorityModal, setShowPriorityModal] = useState(false);
  const [showWaitingDrawer, setShowWaitingDrawer] = useState(false);

  // =========================================================
  // v13.3 전광판 음성 호출 상태 & 단체전 선수명·개인전 동호회 조회 맵
  // =========================================================
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceSettings, setVoiceSettings] = useState(() => loadVoiceSettings());
  const [showVoiceSettingsModal, setShowVoiceSettingsModal] = useState(false);
  const [koreanVoices, setKoreanVoices] = useState(() => getKoreanVoices());
  const [activeVoiceBanner, setActiveVoiceBanner] = useState(null); // { tableLabel, stageText, sideAText, sideBText, spokenText, isRecall }

  const spokenCallIdsRef = useRef(new Set());
  const voiceInitializedRef = useRef(false);
  const autoRecalledStampRef = useRef(new Set());

  // 브라우저 한국어 음성 목록 비동기 로드 대응 (Chrome/Edge onvoiceschanged)
  useEffect(() => {
    if (!isSpeechSupported()) return undefined;
    const refreshVoices = () => setKoreanVoices(getKoreanVoices());
    refreshVoices();
    const synth = window.speechSynthesis;
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', refreshVoices);
      return () => synth.removeEventListener('voiceschanged', refreshVoices);
    }
    const prev = synth.onvoiceschanged;
    synth.onvoiceschanged = refreshVoices;
    return () => {
      synth.onvoiceschanged = prev;
    };
  }, []);

  // 음성 재생 시작/종료 시 전광판 대형 호출 배너 연동 및 언마운트 정리
  useEffect(() => {
    voiceQueue.setListeners({
      onStart: (item) => {
        if (item?.banner) setActiveVoiceBanner(item.banner);
      },
      onEnd: () => {
        setActiveVoiceBanner(null);
      },
    });
    return () => {
      voiceQueue.clear();
      voiceQueue.setListeners({});
    };
  }, []);

  // 단체전 팀 -> 소속 선수 명단 조회 맵 (팀 ID + 정제 팀명 이중 매칭으로 기존 배정 경기까지 100% 표시)
  const teamRosterLookup = useMemo(() => {
    const byId = {};
    const byName = {};
    const cleanTeamKey = (raw) =>
      String(raw || '')
        .replace(/\((?:\d+조\s*\d+위|풀리그\s*\d+위|현장)\)/g, '')
        .replace(/\s+/g, '')
        .trim()
        .toLowerCase();

    Object.values(groupAssignmentsMap || {}).forEach((assignDoc) => {
      (assignDoc?.groups || []).forEach((g) => {
        (g.entries || []).forEach((team) => {
          if (!Array.isArray(team?.members) || team.members.length === 0) return;
          const memberNames = team.members
            .map((m) => cleanNameForSpeech(m.realName || m.name))
            .filter(Boolean);
          if (memberNames.length === 0) return;
          const info = {
            teamName: team.teamName || team.name || '',
            members: memberNames,
            membersLine: memberNames.join(' · '),
          };
          if (team.id) byId[team.id] = info;
          const nk = cleanTeamKey(team.teamName || team.name);
          if (nk && !byName[nk]) byName[nk] = info;
        });
      });
    });

    return { byId, byName, cleanTeamKey };
  }, [groupAssignmentsMap]);

  const resolveTeamMembers = useCallback(
    (teamId, teamDisplayName) => {
      if (teamId && teamRosterLookup.byId[teamId]) {
        return teamRosterLookup.byId[teamId];
      }
      const nk = teamRosterLookup.cleanTeamKey(teamDisplayName);
      if (nk && teamRosterLookup.byName[nk]) {
        return teamRosterLookup.byName[nk];
      }
      return null;
    },
    [teamRosterLookup]
  );

  // 개인전 선수 -> 소속 동호회 조회 맵 (group_assignments + registrations + 공용 playerDB 통합)
  const playerClubLookup = useMemo(() => {
    const byPure = {};
    const registerClub = (rawName, rawClub) => {
      const club = String(rawClub || '').trim();
      if (!club || club === '__DEFAULT_CLUB__' || club === '기본동호회' || club === '기본클럽' || club === '현장등록') {
        return;
      }
      const key = normalizePurePlayerKey(rawName);
      if (key && !byPure[key]) byPure[key] = club;
    };

    Object.values(groupAssignmentsMap || {}).forEach((assignDoc) => {
      (assignDoc?.groups || []).forEach((g) => {
        (g.entries || []).forEach((entry) => {
          if (Array.isArray(entry?.members) && entry.members.length > 0) {
            entry.members.forEach((m) => registerClub(m.realName || m.name, m.club || entry.clubName));
          } else {
            registerClub(entry.realName || entry.name, entry.clubName || entry.club);
          }
        });
      });
    });

    (tournament?.registrations || []).forEach((r) => {
      if (r && r.status !== 'rejected') {
        registerClub(r.realName || r.name, r.club || r.clubName);
      }
    });

    (playerDB || []).forEach((p) => {
      if (p) registerClub(p.realName || p.name, p.club);
    });

    return byPure;
  }, [groupAssignmentsMap, tournament?.registrations, playerDB]);

  const resolvePlayerClub = useCallback(
    (rawPlayerName) => {
      const key = normalizePurePlayerKey(rawPlayerName);
      return key ? playerClubLookup[key] || '' : '';
    },
    [playerClubLookup]
  );

  const updateVoiceSetting = useCallback((patch) => {
    setVoiceSettings((prev) => {
      const next = { ...prev, ...patch };
      saveVoiceSettings(next);
      return next;
    });
  }, []);

  const enqueueCallAnnouncement = useCallback(
    (callObj, customSettings = null, forceRecall = false) => {
      if (!callObj) return;
      const cfg = customSettings || voiceSettings;
      const twoFloors = (boardData?.floors || []).length > 1;
      const isTeamCall = callObj.phase === 'team_league' || callObj.phase === 'team_knockout';

      let clubA = '';
      let clubB = '';
      let membersA = [];
      let membersB = [];

      if (isTeamCall) {
        const infoA = resolveTeamMembers(callObj.teamAId, callObj.sideA);
        const infoB = resolveTeamMembers(callObj.teamBId, callObj.sideB);
        membersA = infoA?.members || [];
        membersB = infoB?.members || [];
      } else {
        clubA = resolvePlayerClub(callObj.sideA);
        clubB = resolvePlayerClub(callObj.sideB);
      }

      const text = buildVoiceAnnouncementText({
        call: callObj,
        settings: cfg,
        hasTwoFloors: twoFloors,
        isRecall: forceRecall || Boolean(callObj.isRecall),
        clubA,
        clubB,
        membersA,
        membersB,
      });

      const tableDisplay =
        twoFloors && callObj.floorName && !String(callObj.tableLabel || '').startsWith(callObj.floorName)
          ? `${callObj.floorName} ${callObj.tableLabel}`
          : callObj.tableLabel || `${callObj.tableNo}번`;

      const sideADisplay = isTeamCall
        ? membersA.length > 0
          ? `${callObj.sideA} (${membersA.join('·')})`
          : callObj.sideA
        : clubA && cfg.includeClub !== false
        ? `[${clubA}] ${callObj.sideA}`
        : callObj.sideA;

      const sideBDisplay = isTeamCall
        ? membersB.length > 0
          ? `${callObj.sideB} (${membersB.join('·')})`
          : callObj.sideB
        : clubB && cfg.includeClub !== false
        ? `[${clubB}] ${callObj.sideB}`
        : callObj.sideB;

      voiceQueue.enqueue({
        id: `${callObj.id || Date.now()}_${forceRecall ? 'r' : 'n'}`,
        text,
        settings: cfg,
        banner: {
          tableLabel: tableDisplay,
          stageText: `${PHASE_META[callObj.phase]?.label || ''}${callObj.groupName ? ` · ${callObj.groupName}` : ''}`,
          sideAText: sideADisplay,
          sideBText: sideBDisplay,
          spokenText: text,
          isRecall: forceRecall || Boolean(callObj.isRecall),
          callDestination: callObj.callDestination || cfg.callDestination || 'table',
        },
      });
    },
    [voiceSettings, boardData?.floors, resolveTeamMembers, resolvePlayerClub]
  );

  // [🔊 음성 호출 ON/OFF] 원터치 토글 (브라우저 자동재생 정책 해제 + 과거 호출 스킵 + 활성화 안내)
  const handleToggleVoiceEnabled = useCallback(() => {
    if (Platform.OS !== 'web') {
      notify('안내', '음성 호출 기능은 웹 브라우저(PC·모바일 전광판)에서 지원됩니다.');
      return;
    }
    if (!isSpeechSupported()) {
      notify('미지원 브라우저', '현재 브라우저는 음성 합성(TTS)을 지원하지 않습니다. Chrome 또는 Edge 브라우저를 이용해 주세요.');
      return;
    }

    setVoiceEnabled((prev) => {
      const next = !prev;
      if (next) {
        unlockAudioEngine();
        // 켜는 시점에 이미 존재하는 과거 recentCalls ID들은 모두 읽음 처리하여 과거 방송 폭주 차단
        (boardData?.recentCalls || []).forEach((c) => {
          if (c?.id) spokenCallIdsRef.current.add(c.id);
        });
        voiceInitializedRef.current = true;
        const hallName =
          floorViewTab === 'all'
            ? ''
            : (boardData?.floors || []).find((f) => String(f.floor) === String(floorViewTab))?.name || '';
        voiceQueue.enqueue({
          id: `voice_on_${Date.now()}`,
          text: hallName
            ? `${hallName} 전광판 음성 호출을 시작합니다.`
            : '전광판 음성 호출을 시작합니다.',
          settings: { ...voiceSettings, repeatCount: 1 },
          banner: null,
        });
      } else {
        voiceQueue.clear();
        setActiveVoiceBanner(null);
      }
      return next;
    });
  }, [boardData?.recentCalls, boardData?.floors, floorViewTab, voiceSettings]);

  // 실시간 recentCalls 신규 호출 감지 -> 현재 구장 탭(floorViewTab)과 일치하는 호출만 자동 방송
  useEffect(() => {
    const calls = boardData?.recentCalls || [];
    if (!voiceInitializedRef.current) {
      calls.forEach((c) => {
        if (c?.id) spokenCallIdsRef.current.add(c.id);
      });
      if (boardData) voiceInitializedRef.current = true;
      return;
    }

    if (!voiceEnabled) {
      calls.forEach((c) => {
        if (c?.id) spokenCallIdsRef.current.add(c.id);
      });
      return;
    }

    const freshCalls = calls
      .filter((c) => c?.id && !spokenCallIdsRef.current.has(c.id))
      .reverse();

    if (freshCalls.length === 0) return;

    freshCalls.forEach((c) => {
      spokenCallIdsRef.current.add(c.id);
      // 구장별 분리 방송: 주경기장/보조구장 단독 탭일 때는 해당 구장 호출만 송출
      if (floorViewTab !== 'all' && String(c.floor || 1) !== String(floorViewTab)) {
        return;
      }
      enqueueCallAnnouncement(c);
    });
  }, [boardData?.recentCalls, voiceEnabled, floorViewTab, enqueueCallAnnouncement]);

  // 미입장 자동 재호출 (설정이 3분일 때 호출 후 3분 경과해도 미입장인 테이블 1회 자동 재호출)
  useEffect(() => {
    const recallMins = Number(voiceSettings?.autoRecallMinutes || 0);
    if (!voiceEnabled || recallMins <= 0 || !boardData?.floors) return;
    const thresholdMs = recallMins * 60 * 1000;
    const handledPairKeys = new Set();

    (boardData.floors || []).forEach((fl) => {
      if (floorViewTab !== 'all' && String(fl.floor) !== String(floorViewTab)) return;
      (fl.cells || []).forEach((cell) => {
        if (
          cell.type !== CELL_TYPES.TABLE ||
          cell.status !== TABLE_STATUS.CALLING ||
          !cell.currentMatch ||
          !cell.calledAt
        ) {
          return;
        }
        if (nowMs - cell.calledAt < thresholdMs) return;
        const dedupKey = cell.pairedTableLabel
          ? `pair_${cell.pairedTableLabel}_${cell.currentMatch.matchKey}_${cell.calledAt}`
          : `${cell.cellId}_${cell.currentMatch.matchKey}_${cell.calledAt}`;
        if (handledPairKeys.has(dedupKey) || autoRecalledStampRef.current.has(dedupKey)) return;
        handledPairKeys.add(dedupKey);
        autoRecalledStampRef.current.add(dedupKey);

        enqueueCallAnnouncement(
          {
            id: `autorecall_${dedupKey}`,
            cellId: cell.cellId,
            floor: fl.floor,
            floorName: fl.name || '',
            tableNo: cell.tableNo || '',
            tableLabel: cell.pairedTableLabel || cell.label || `${cell.tableNo}번`,
            phase: cell.currentMatch.phase,
            divisionName: cell.currentMatch.divisionName || '',
            groupName: cell.currentMatch.groupName || '',
            teamAId: cell.currentMatch.teamAId || null,
            teamBId: cell.currentMatch.teamBId || null,
            sideA: cell.currentMatch.sideA || '',
            sideB: cell.currentMatch.sideB || '',
            isRecall: true,
          },
          null,
          true
        );
      });
    });
  }, [nowMs, voiceEnabled, voiceSettings?.autoRecallMinutes, boardData, floorViewTab, enqueueCallAnnouncement]);

  // 경과 시간 및 전광판 시계 갱신 (전광판 모드에서는 5초, 일반 모드 15초)
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), scoreboardMode ? 5000 : 15000);
    return () => clearInterval(timer);
  }, [scoreboardMode]);

  // 웹 전광판: 전체화면 상태 동기화 및 화면 절전 방지(Screen Wake Lock)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const syncFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    };
    syncFs();
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
    };
  }, []);

  useEffect(() => {
    if (!scoreboardMode || Platform.OS !== 'web' || typeof navigator === 'undefined') return;
    let sentinel = null;
    let released = false;
    const requestWakeLock = async () => {
      try {
        if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
          sentinel = await navigator.wakeLock.request('screen');
          if (released && sentinel) {
            sentinel.release().catch(() => {});
          }
        }
      } catch (_) {}
    };
    requestWakeLock();
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        requestWakeLock();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      released = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      if (sentinel) {
        sentinel.release().catch(() => {});
      }
    };
  }, [scoreboardMode]);

  const handleToggleFullscreen = useCallback(async () => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    try {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (!fsEl) {
        const el = document.documentElement;
        if (el.requestFullscreen) await el.requestFullscreen();
        else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      } else {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) await document.webkitExitFullscreen();
      }
    } catch (_) {
      notify('전체화면 안내', '브라우저에서 F11 키를 눌러 전체화면으로 전환할 수 있습니다.');
    }
  }, []);

  const handleChangeScoreboardFloor = useCallback(
    (nextFloor) => {
      const val = String(nextFloor || 'all');
      setFloorViewTab(val);
      if (standaloneScoreboard && Platform.OS === 'web' && typeof window !== 'undefined' && tournamentId) {
        try {
          const params = new URLSearchParams(window.location.search || '');
          params.set('scoreboard', '1');
          params.set('tid', tournamentId);
          if (val === 'all') params.delete('floor');
          else params.set('floor', val);
          window.history?.replaceState?.(null, '', `${window.location.pathname}?${params.toString()}`);
        } catch (_) {}
      }
    },
    [standaloneScoreboard, tournamentId]
  );

  const handleToggleScoreboardTheme = useCallback(() => {
    setScoreboardDark((prev) => {
      const next = !prev;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        try {
          window.localStorage?.setItem('tt_scoreboard_theme', next ? 'dark' : 'light');
          if (standaloneScoreboard && tournamentId) {
            const params = new URLSearchParams(window.location.search || '');
            params.set('scoreboard', '1');
            params.set('tid', tournamentId);
            params.set('theme', next ? 'dark' : 'light');
            window.history?.replaceState?.(null, '', `${window.location.pathname}?${params.toString()}`);
          }
        } catch (_) {}
      }
      return next;
    });
  }, [standaloneScoreboard, tournamentId]);

  const handleCopyScoreboardUrl = useCallback(async () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !tournamentId) return;
    try {
      const base = `${window.location.origin}${window.location.pathname}`;
      const params = new URLSearchParams();
      params.set('scoreboard', '1');
      params.set('tid', tournamentId);
      if (floorViewTab && floorViewTab !== 'all') {
        params.set('floor', String(floorViewTab));
      }
      if (!scoreboardDark) {
        params.set('theme', 'light');
      }
      const shareUrl = `${base}?${params.toString()}`;
      let copied = false;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(shareUrl);
          copied = true;
        } catch (_) {}
      }
      if (!copied && typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = shareUrl;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          copied = document.execCommand('copy');
        } catch (_) {}
        document.body.removeChild(ta);
      }
      if (copied) {
        setUrlCopiedNotice(true);
        setTimeout(() => setUrlCopiedNotice(false), 2200);
      } else {
        notify('전광판 주소', shareUrl);
      }
    } catch (_) {}
  }, [tournamentId, floorViewTab, scoreboardDark]);

  // 1) table_board/main 구독 (미존재 시 운영자면 자동 초기화, 관전자면 초기 프리뷰 표시)
  useEffect(() => {
    if (!db || !tournamentId) {
      setLoadingBoard(false);
      return;
    }
    const boardRef = doc(db, 'tournaments', tournamentId, 'table_board', 'main');
    const fallbackInit = () =>
      buildInitialTableBoardData(tournament?.tableBoardConfig || createDefaultTableBoardConfig());

    const handleSnap = (snap) => {
      if (snap.exists()) {
        setBoardData(snap.data());
      } else {
        const init = fallbackInit();
        setBoardData(init);
        // 핵심 수정(3차 2-3): 오프라인 캐시 미스(fromCache)로 인한 기존 서버 구조도 덮어쓰기 원천 차단
        if (canManage && !snap.metadata?.fromCache) {
          runTransaction(db, async (tx) => {
            const fresh = await tx.get(boardRef);
            if (!fresh.exists()) {
              tx.set(boardRef, sanitizeTableBoardForFirestore(init));
            }
          }).catch(() => {});
        }
      }
      setLoadingBoard(false);
    };

    if (!shouldUseLiveSync) {
      let cancelled = false;
      setLoadingBoard(true);
      getDoc(boardRef)
        .then((snap) => {
          if (!cancelled) handleSnap(snap);
        })
        .catch(() => {
          if (!cancelled) {
            setBoardData(fallbackInit());
            setLoadingBoard(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    const unsub = onSnapshot(
      boardRef,
      (snap) => handleSnap(snap),
      () => {
        setBoardData(fallbackInit());
        setLoadingBoard(false);
      }
    );
    return () => unsub();
  }, [db, tournamentId, shouldUseLiveSync, lastTourneySyncAt, canManage]);

  // 2) 전 종목 경기 데이터 구독 (오픈·다중부서·단체전 서브컬렉션)
  useEffect(() => {
    if (!db || !tournamentId || !isEnhanced) {
      setIndDivisionsMap({});
      setTeamLeaguesMap({});
      setBracketsMap({});
      return;
    }

    const indCol = collection(db, 'tournaments', tournamentId, 'ind_divisions');
    const teamCol = collection(db, 'tournaments', tournamentId, 'team_leagues');
    const brCol = collection(db, 'tournaments', tournamentId, 'brackets');

    const toMap = (snap) => {
      const m = {};
      snap.docs.forEach((d) => {
        m[d.id] = d.data();
      });
      return m;
    };

    if (!shouldUseLiveSync) {
      let cancelled = false;
      Promise.all([
        getDocs(indCol).catch(() => null),
        getDocs(teamCol).catch(() => null),
        getDocs(brCol).catch(() => null),
      ]).then(([iSnap, tSnap, bSnap]) => {
        if (cancelled) return;
        if (iSnap) setIndDivisionsMap(toMap(iSnap));
        if (tSnap) setTeamLeaguesMap(toMap(tSnap));
        if (bSnap) setBracketsMap(toMap(bSnap));
      });
      return () => {
        cancelled = true;
      };
    }

    const unsubI = onSnapshot(indCol, (s) => setIndDivisionsMap(toMap(s)), () => {});
    const unsubT = onSnapshot(teamCol, (s) => setTeamLeaguesMap(toMap(s)), () => {});
    const unsubB = onSnapshot(brCol, (s) => setBracketsMap(toMap(s)), () => {});
    return () => {
      unsubI();
      unsubT();
      unsubB();
    };
  }, [db, tournamentId, isEnhanced, shouldUseLiveSync, lastTourneySyncAt]);

  // 3) 구장 프리셋 조회 (프리셋 모달 열릴 때)
  useEffect(() => {
    if (!showPresetModal || !db) return;
    getDoc(doc(db, 'global', 'venuePresets'))
      .then((snap) => {
        if (snap.exists() && Array.isArray(snap.data()?.presets)) {
          setVenuePresets(snap.data().presets);
        } else {
          setVenuePresets([]);
        }
      })
      .catch(() => {});
  }, [showPresetModal, db]);

  // 전체 대회 통합 경기 목록 및 매치 맵
  const allMatches = useMemo(
    () =>
      collectAllTournamentMatches({
        tournament,
        indDivisionsMap,
        teamLeaguesMap,
        bracketsMap,
        groupAssignmentsMap,
      }),
    [tournament, indDivisionsMap, teamLeaguesMap, bracketsMap, groupAssignmentsMap]
  );

  const liveMatchByKey = useMemo(() => {
    const map = {};
    allMatches.forEach((m) => {
      map[m.matchKey] = m;
    });
    return map;
  }, [allMatches]);

  // 보드 저장 헬퍼 (트랜잭션 기반 안전 업데이트)
  const mutateBoard = useCallback(
    async (mutatorFn) => {
      if (!db || !tournamentId || isClosed) return false;
      const boardRef = doc(db, 'tournaments', tournamentId, 'table_board', 'main');
      setSaving(true);
      try {
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(boardRef);
          const base = snap.exists()
            ? snap.data()
            : boardData ||
              buildInitialTableBoardData(
                tournament?.tableBoardConfig || createDefaultTableBoardConfig()
              );
          const next = mutatorFn(base);
          if (!next) return;
          const nowTs = Date.now();
          const byName = actorName || '운영자';
          if (snap.exists() && !canManage) {
            tx.update(
              boardRef,
              sanitizeTableBoardForFirestore({
                floors: next.floors || [],
                globalQueue: next.globalQueue || [],
                recentCalls: next.recentCalls || [],
                updatedAt: nowTs,
                updatedBy: byName,
              })
            );
          } else {
            tx.set(
              boardRef,
              sanitizeTableBoardForFirestore({
                ...next,
                updatedAt: nowTs,
                updatedBy: byName,
              })
            );
          }
        });
        return true;
      } catch (err) {
        notify('저장 오류', err?.message || '테이블 현황 저장 중 오류가 발생했습니다.');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [db, tournamentId, isClosed, boardData, tournament?.tableBoardConfig, actorName]
  );

  // 파생 통계 및 중복 체크 맵
  const busyPlayerSet = useMemo(() => getBusyPlayerSet(boardData), [boardData]);
  const assignedKeySet = useMemo(() => getAssignedMatchKeySet(boardData), [boardData]);

  const unassignedMatches = useMemo(() => {
    const priority = boardData?.phasePriority || DEFAULT_PHASE_PRIORITY;
    const raw = allMatches.filter(
      (m) => m.isPlayable && m.status !== 'finished' && !assignedKeySet.has(m.matchKey)
    );
    return sortMatchesByPriority(raw, priority);
  }, [allMatches, assignedKeySet, boardData?.phasePriority]);

  // 전체 예선 조 목록 (개인전 1면 / 단체전 2면 지정용)
  const allLeagueGroups = useMemo(() => collectLeagueGroups(allMatches), [allMatches]);
  const indLeagueGroups = useMemo(
    () => allLeagueGroups.filter((g) => g.phase === 'ind_league'),
    [allLeagueGroups]
  );
  const teamLeagueGroups = useMemo(
    () => allLeagueGroups.filter((g) => g.phase === 'team_league'),
    [allLeagueGroups]
  );
  const currentTableLookup = useMemo(
    () => (boardData ? buildTableLookupMap(boardData) : {}),
    [boardData]
  );

  // 활성 테이블 목록 & 인접 2면 짝 목록 (조별 지정 모달용)
  const activeTablesFlat = useMemo(() => {
    const list = [];
    (boardData?.floors || []).forEach((fl) => {
      const floorTables = (fl.cells || [])
        .filter((c) => c.type === CELL_TYPES.TABLE && c.status !== TABLE_STATUS.DISABLED)
        .sort((a, b) =>
          String(a.tableNo || a.label || '').localeCompare(
            String(b.tableNo || b.label || ''),
            'ko',
            { numeric: true }
          )
        );
      floorTables.forEach((c) => {
        list.push({
          ...c,
          floor: fl.floor,
          floorName: fl.name || (fl.floor === 1 ? '주경기장' : '보조구장'),
        });
      });
    });
    return list;
  }, [boardData]);

  const adjacentTablePairs = useMemo(() => {
    const pairs = [];
    const hasTwo = (boardData?.floors || []).length > 1;
    (boardData?.floors || []).forEach((fl) => {
      const floorTables = (fl.cells || [])
        .filter((c) => c.type === CELL_TYPES.TABLE && c.status !== TABLE_STATUS.DISABLED)
        .sort((a, b) =>
          String(a.tableNo || a.label || '').localeCompare(
            String(b.tableNo || b.label || ''),
            'ko',
            { numeric: true }
          )
        );
      for (let i = 0; i + 1 < floorTables.length; i += 2) {
        const t1 = floorTables[i];
        const t2 = floorTables[i + 1];
        const n1 = String(t1.tableNo || t1.label || '').replace(/번$/, '');
        const n2 = String(t2.tableNo || t2.label || '').replace(/번$/, '');
        const hallName = fl.name || (fl.floor === 1 ? '주경기장' : '보조구장');
        const label = `${hasTwo ? `${hallName} ` : ''}${n1}·${n2}번`;
        const bothIdle =
          t1.status === TABLE_STATUS.IDLE &&
          t2.status === TABLE_STATUS.IDLE &&
          !t1.currentMatch &&
          !t2.currentMatch;
        pairs.push({
          key: `${t1.cellId}__${t2.cellId}`,
          cellIds: [t1.cellId, t2.cellId],
          label,
          bothIdle,
        });
      }
    });
    return pairs;
  }, [boardData]);

  // 예선 조별 일괄 예약 후보 목록
  const enqueueableGroups = useMemo(() => {
    const map = {};
    unassignedMatches
      .filter((m) => m.stage === 'league')
      .forEach((m) => {
        const key = `${m.phase}::${m.groupId || m.groupName}`;
        if (!map[key]) {
          map[key] = {
            key,
            phase: m.phase,
            divisionName: m.divisionName,
            groupName: m.groupName,
            matches: [],
          };
        }
        map[key].matches.push(m);
      });
    return Object.values(map);
  }, [unassignedMatches]);

  // 상단 요약 카운트
  const summaryStats = useMemo(() => {
    let totalTables = 0;
    let playing = 0;
    let calling = 0;
    let idle = 0;
    let finishedWait = 0;
    (boardData?.floors || []).forEach((fl) => {
      (fl.cells || []).forEach((c) => {
        if (c.type !== CELL_TYPES.TABLE) return;
        if (c.status === TABLE_STATUS.DISABLED) return;
        totalTables += 1;
        if (c.status === TABLE_STATUS.PLAYING) playing += 1;
        else if (c.status === TABLE_STATUS.CALLING) calling += 1;
        else if (c.status === TABLE_STATUS.FINISHED_WAIT) finishedWait += 1;
        else idle += 1;
      });
    });
    const totalMatches = allMatches.filter((m) => m.isPlayable).length;
    const doneMatches = allMatches.filter((m) => m.isPlayable && m.status === 'finished').length;
    return { totalTables, playing, calling, idle, finishedWait, totalMatches, doneMatches };
  }, [boardData, allMatches]);

  // 관람자·선수 내 경기 검색 결과
  const searchMatchesSummary = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !boardData) return { matchedCellIds: new Set(), hits: [] };
    const matchedCellIds = new Set();
    const hits = [];

    (boardData.floors || []).forEach((fl) => {
      (fl.cells || []).forEach((c) => {
        if (c.type !== CELL_TYPES.TABLE) return;
        const tblName = c.label || `${c.tableNo}번`;
        const floorPrefix = (boardData.floors || []).length > 1 ? `${fl.name} ` : '';

        if (c.currentMatch) {
          const live = liveMatchByKey[c.currentMatch.matchKey];
          const text = `${c.currentMatch.sideA} ${c.currentMatch.sideB} ${c.currentMatch.divisionName} ${c.currentMatch.groupName} ${live?.searchText || ''}`.toLowerCase();
          if (text.includes(q)) {
            matchedCellIds.add(c.cellId);
            const whereLabel = c.pairedTableLabel || `${floorPrefix}${tblName}`;
            const dupKey = `cur::${c.currentMatch.matchKey}::${whereLabel}`;
            if (!hits.some((h) => h.dupKey === dupKey)) {
              hits.push({
                dupKey,
                cellId: c.cellId,
                where: whereLabel,
                stateLabel:
                  c.status === TABLE_STATUS.CALLING
                    ? '🔔 지금 호출 중 (입장하세요)'
                    : c.status === TABLE_STATUS.PLAYING
                    ? '🏓 현재 경기 진행 중'
                    : '✅ 경기 완료',
                matchText: `${c.currentMatch.sideA} vs ${c.currentMatch.sideB}`,
              });
            }
          }
        }

        (c.queue || []).forEach((qm, qIdx) => {
          const live = liveMatchByKey[qm.matchKey];
          const text = `${qm.sideA} ${qm.sideB} ${qm.divisionName} ${qm.groupName} ${live?.searchText || ''}`.toLowerCase();
          if (text.includes(q)) {
            matchedCellIds.add(c.cellId);
            hits.push({
              cellId: c.cellId,
              where: `${floorPrefix}${tblName}`,
              stateLabel: `⏳ 다음 순서 (대기 ${qIdx + 1}번)`,
              matchText: `${qm.sideA} vs ${qm.sideB}`,
            });
          }
        });
      });
    });

    return { matchedCellIds, hits };
  }, [searchQuery, boardData, liveMatchByKey]);

  // 현재 선택된 셀 객체
  const selectedCellObj = useMemo(() => {
    if (!selectedCellInfo || !boardData) return null;
    const fl = (boardData.floors || []).find((f) => f.floor === selectedCellInfo.floor);
    if (!fl) return null;
    const cell = (fl.cells || []).find((c) => c.cellId === selectedCellInfo.cellId);
    return cell ? { floorObj: fl, cell } : null;
  }, [selectedCellInfo, boardData]);

  // =========================================================
  // 핵심 액션 핸들러
  // =========================================================

  // 수동 [📢 재호출] 및 [🏛️ 본부석 호출] 핸들러 (연결된 모든 전광판에 즉시 음성 호출)
  const handleRecallTable = async (floorNum, cellId, overrideDestination = '') => {
    if (!canStartMatch) return;
    await mutateBoard((base) => {
      const now = Date.now();
      let targetFloor = null;
      let targetCell = null;
      (base.floors || []).forEach((fl) => {
        if (fl.floor !== floorNum) return;
        (fl.cells || []).forEach((c) => {
          if (c.cellId === cellId) {
            targetFloor = fl;
            targetCell = c;
          }
        });
      });
      if (!targetCell || !targetCell.currentMatch) return base;
      const nextRecentCalls = appendRecentCall(
        base.recentCalls || [],
        targetCell,
        targetFloor,
        targetCell.currentMatch,
        now,
        targetCell.pairedTableLabel || '',
        { isRecall: !overrideDestination, callDestination: overrideDestination }
      );
      return {
        ...base,
        recentCalls: nextRecentCalls,
      };
    });
  };

  // ① 운영자·진행자 1클릭 [▶ 경기 시작] (호출 중 -> 진행 중, 2면 연동 시 양쪽 동시 시작)
  const handleOneClickStartMatch = async (floorNum, cellId) => {
    if (!canStartMatch) return;
    await mutateBoard((base) => {
      const now = Date.now();
      let partnerId = null;
      (base.floors || []).forEach((fl) => {
        (fl.cells || []).forEach((c) => {
          if (c.cellId === cellId && c.pairedCellId) partnerId = c.pairedCellId;
        });
      });
      const targetIds = new Set([cellId, ...(partnerId ? [partnerId] : [])]);
      return {
        ...base,
        floors: (base.floors || []).map((fl) => ({
          ...fl,
          cells: (fl.cells || []).map((c) => {
            if (!targetIds.has(c.cellId) || !c.currentMatch) return c;
            return {
              ...c,
              status: TABLE_STATUS.PLAYING,
              startedAt: now,
            };
          }),
        })),
      };
    });
  };

  // 수동으로 현재 경기 종료 처리 & 다음 대기열 호출 (2면 연동 시 양쪽 동시 승격)
  const handleManualFinishAndNext = async (floorNum, cellId) => {
    if (!canStartMatch) return;
    await mutateBoard((base) => {
      const now = Date.now();
      let nextGlobalQueue = [...(base.globalQueue || [])];
      let nextRecentCalls = [...(base.recentCalls || [])];

      let primaryCell = null;
      let primaryFloor = null;
      (base.floors || []).forEach((fl) => {
        (fl.cells || []).forEach((c) => {
          if (c.cellId === cellId) {
            primaryCell = c;
            primaryFloor = fl;
          }
        });
      });
      if (!primaryCell) return base;

      const partnerId = primaryCell.pairedCellId || null;
      const targetIds = new Set([cellId, ...(partnerId ? [partnerId] : [])]);
      const isPaired = Boolean(partnerId);
      const busySet = getBusyPlayerSet(base, targetIds);
      const assignedKeys = getAssignedMatchKeySet(base);
      if (primaryCell.currentMatch?.matchKey) assignedKeys.delete(primaryCell.currentMatch.matchKey);

      const lastFin = primaryCell.currentMatch
        ? {
            ...primaryCell.currentMatch,
            finishedAt: now,
            _prevPairedCellId: primaryCell.pairedCellId || null,
            _prevPairedTableLabel: primaryCell.pairedTableLabel || '',
          }
        : primaryCell.lastFinishedMatch;

      // 1순위: 테이블(또는 2면 연동 조) 전용 대기열
      const cellQ = [...(primaryCell.queue || [])];
      const qIdx = cellQ.findIndex((q) => {
        const live = liveMatchByKey[q.matchKey];
        if (live?.status === 'finished') return false;
        return !hasPlayerConflict(q, busySet);
      });

      let nextM = null;
      let nextStatus = TABLE_STATUS.IDLE;
      let clearPair = false;

      if (qIdx >= 0) {
        nextM = cellQ.splice(qIdx, 1)[0];
        nextStatus = TABLE_STATUS.CALLING;
      } else if (
        !isPaired &&
        (base.autoAssignMode || AUTO_ASSIGN_MODES.FULL_AUTO) !== AUTO_ASSIGN_MODES.MANUAL
      ) {
        // 2순위: 단독 테이블이면 공용 대기열(globalQueue)
        const gIdx = nextGlobalQueue.findIndex((q) => {
          if (!q || assignedKeys.has(q.matchKey)) return false;
          const live = liveMatchByKey[q.matchKey];
          if (live?.status === 'finished') return false;
          if (hasPlayerConflict(q, busySet)) return false;
          if (primaryCell.zoneTag) {
            return q.phase === primaryCell.zoneTag || q.structureId === primaryCell.zoneTag;
          }
          return true;
        });
        if (gIdx >= 0) {
          nextM = nextGlobalQueue.splice(gIdx, 1)[0];
          nextStatus = TABLE_STATUS.CALLING;
        } else {
          clearPair = true;
        }
      } else {
        clearPair = true;
      }

      if (nextM) {
        nextRecentCalls = appendRecentCall(
          nextRecentCalls,
          primaryCell,
          primaryFloor,
          nextM,
          now,
          primaryCell.pairedTableLabel || ''
        );
      }

      const nextFloors = (base.floors || []).map((fl) => ({
        ...fl,
        cells: (fl.cells || []).map((c) => {
          if (!targetIds.has(c.cellId)) return c;
          return {
            ...c,
            status: nextStatus,
            currentMatch: nextM,
            calledAt: nextM ? now : null,
            startedAt: null,
            queue: cellQ,
            lastFinishedMatch: lastFin,
            ...(clearPair
              ? {
                  pairedCellId: null,
                  pairedTableLabel: '',
                  assignedGroupKey: '',
                  assignedGroupLabel: '',
                }
              : {}),
          };
        }),
      }));

      return {
        ...base,
        floors: nextFloors,
        globalQueue: nextGlobalQueue,
        recentCalls: nextRecentCalls,
      };
    });
  };

  // 직전 경기 복구 안전장치 (2면 연동 시 양쪽 동시 복구)
  const handleUndoLastFinished = async (floorNum, cellId) => {
    if (!canManage) return;
    await mutateBoard((base) => {
      const now = Date.now();
      let targetMatchKey = null;
      let partnerId = null;
      (base.floors || []).forEach((fl) => {
        (fl.cells || []).forEach((c) => {
          if (c.cellId === cellId) {
            targetMatchKey = c.lastFinishedMatch?.matchKey || null;
            partnerId = c.pairedCellId || null;
          }
        });
      });
      if (!targetMatchKey) return base;
      return {
        ...base,
        floors: (base.floors || []).map((fl) => ({
          ...fl,
          cells: (fl.cells || []).map((c) => {
            const isTarget =
              c.cellId === cellId ||
              (partnerId && c.cellId === partnerId) ||
              (c.lastFinishedMatch?.matchKey && c.lastFinishedMatch.matchKey === targetMatchKey);
            if (!isTarget || !c.lastFinishedMatch) return c;
            const pushedBackQueue = c.currentMatch
              ? [c.currentMatch, ...(c.queue || [])]
              : [...(c.queue || [])];
            return {
              ...c,
              status: TABLE_STATUS.PLAYING,
              currentMatch: c.lastFinishedMatch,
              startedAt: now,
              queue: pushedBackQueue,
              pairedCellId: c.pairedCellId || c.lastFinishedMatch._prevPairedCellId || null,
              pairedTableLabel: c.pairedTableLabel || c.lastFinishedMatch._prevPairedTableLabel || '',
              lastFinishedMatch: null,
            };
          }),
        })),
      };
    });
  };

  // 테이블 비우기 (2면 연동 시 양쪽 함께 정리 및 연동 해제)
  const handleClearTable = async (floorNum, cellId) => {
    if (!canManage) return;
    await mutateBoard((base) => {
      let partnerId = null;
      (base.floors || []).forEach((fl) => {
        (fl.cells || []).forEach((c) => {
          if (c.cellId === cellId && c.pairedCellId) partnerId = c.pairedCellId;
        });
      });
      const targetIds = new Set([cellId, ...(partnerId ? [partnerId] : [])]);
      return {
        ...base,
        floors: (base.floors || []).map((fl) => ({
          ...fl,
          cells: (fl.cells || []).map((c) => {
            if (!targetIds.has(c.cellId)) return c;
            return {
              ...c,
              status: TABLE_STATUS.IDLE,
              currentMatch: null,
              calledAt: null,
              startedAt: null,
              pairedCellId: null,
              pairedTableLabel: '',
              assignedGroupKey: '',
              assignedGroupLabel: '',
            };
          }),
        })),
      };
    });
  };

  // 특정 테이블에 경기 즉시 배정 또는 대기열 추가
  const handleAssignMatchToTable = async (floorNum, cellId, matchObj, mode = 'now') => {
    if (!canManage || !matchObj) return;
    const snap = toMatchSnapshot(matchObj);
    await mutateBoard((base) => {
      const now = Date.now();
      let nextRecentCalls = [...(base.recentCalls || [])];
      const nextGlobalQueue = (base.globalQueue || []).filter((q) => q?.matchKey !== snap.matchKey);

      let detachedPartnerId = null;
      (base.floors || []).forEach((fl) => {
        (fl.cells || []).forEach((c) => {
          if (c.cellId === cellId && c.pairedCellId) detachedPartnerId = c.pairedCellId;
        });
      });

      const nextFloors = (base.floors || []).map((fl) => ({
        ...fl,
        cells: (fl.cells || []).map((c) => {
          if (detachedPartnerId && c.cellId === detachedPartnerId) {
            return { ...c, pairedCellId: null, pairedTableLabel: '' };
          }
          if (fl.floor !== floorNum || c.cellId !== cellId) return c;
          if (mode === 'now' || !c.currentMatch) {
            nextRecentCalls = appendRecentCall(nextRecentCalls, c, fl, snap, now);
            return {
              ...c,
              status: TABLE_STATUS.CALLING,
              currentMatch: snap,
              calledAt: now,
              startedAt: null,
              pairedCellId: null,
              pairedTableLabel: '',
            };
          }
          const nextQueue = [...(c.queue || []).filter((q) => q.matchKey !== snap.matchKey), snap];
          return { ...c, queue: nextQueue };
        }),
      }));

      return {
        ...base,
        floors: nextFloors,
        globalQueue: nextGlobalQueue,
        recentCalls: nextRecentCalls,
      };
    });
  };

  // 조 전체 경기를 특정 테이블 대기열에 일괄 예약
  const handleEnqueueGroupToTable = async (floorNum, cellId, groupMatches = []) => {
    if (!canManage || groupMatches.length === 0) return;
    const snaps = groupMatches.map(toMatchSnapshot);
    const snapKeySet = new Set(snaps.map((s) => s.matchKey));

    const ok = await mutateBoard((base) => {
      const now = Date.now();
      let nextRecentCalls = [...(base.recentCalls || [])];
      const nextGlobalQueue = (base.globalQueue || []).filter((q) => !snapKeySet.has(q?.matchKey));

      const nextFloors = (base.floors || []).map((fl) => {
        if (fl.floor !== floorNum) return fl;
        return {
          ...fl,
          cells: (fl.cells || []).map((c) => {
            if (c.cellId !== cellId) return c;
            const existingQ = (c.queue || []).filter((q) => !snapKeySet.has(q.matchKey));
            if (!c.currentMatch && c.status === TABLE_STATUS.IDLE) {
              const [first, ...rest] = snaps;
              nextRecentCalls = appendRecentCall(nextRecentCalls, c, fl, first, now);
              return {
                ...c,
                status: TABLE_STATUS.CALLING,
                currentMatch: first,
                calledAt: now,
                startedAt: null,
                queue: [...existingQ, ...rest],
              };
            }
            return {
              ...c,
              queue: [...existingQ, ...snaps],
            };
          }),
        };
      });

      return {
        ...base,
        floors: nextFloors,
        globalQueue: nextGlobalQueue,
        recentCalls: nextRecentCalls,
      };
    });
    if (!ok) return;
    setShowGroupEnqueueBox(false);
    notify('일괄 예약 완료', `${snaps.length}경기가 해당 테이블 순서에 배정되었습니다.`);
  };

  // 테이블 대기열 순서 이동 / 삭제 (2면 연동 시 양쪽 동일 반영)
  const handleUpdateTableQueue = async (floorNum, cellId, action, idx) => {
    if (!canManage) return;
    await mutateBoard((base) => {
      let partnerId = null;
      (base.floors || []).forEach((fl) => {
        (fl.cells || []).forEach((c) => {
          if (c.cellId === cellId && c.pairedCellId) partnerId = c.pairedCellId;
        });
      });
      const targetIds = new Set([cellId, ...(partnerId ? [partnerId] : [])]);
      return {
        ...base,
        floors: (base.floors || []).map((fl) => ({
          ...fl,
          cells: (fl.cells || []).map((c) => {
            if (!targetIds.has(c.cellId)) return c;
            const q = [...(c.queue || [])];
            if (action === 'remove') {
              q.splice(idx, 1);
            } else if (action === 'up' && idx > 0) {
              [q[idx - 1], q[idx]] = [q[idx], q[idx - 1]];
            } else if (action === 'down' && idx < q.length - 1) {
              [q[idx], q[idx + 1]] = [q[idx + 1], q[idx]];
            }
            return { ...c, queue: q };
          }),
        })),
      };
    });
  };

  // 조별 테이블 지정 핸들러 (개인전 1조=1면 / 단체전 1조=2면)
  const handleAssignGroupToTables = async (group, targetCellIds) => {
    if (!canManage || !group || !targetCellIds?.length) return;
    const ok = await mutateBoard((base) =>
      assignGroupMatchesToTables({
        boardData: base,
        group,
        targetCellIds,
        actorName,
      })
    );
    if (ok) {
      setExpandedGroupKey(null);
      setPickedTeamCellIds([]);
    }
  };

  const handleUnassignGroup = async (group) => {
    if (!canManage || !group) return;
    await mutateBoard((base) =>
      unassignGroupFromBoard({
        boardData: base,
        group,
        actorName,
      })
    );
    setExpandedGroupKey(null);
    setPickedTeamCellIds([]);
  };

  const handleAutoAssignGroups = async (phase, tablesPerGroup) => {
    if (!canManage) return;
    let countRes = 0;
    const ok = await mutateBoard((base) => {
      const { nextBoard, assignedGroups } = autoAssignGroupsToTables({
        boardData: base,
        allMatches,
        phase,
        tablesPerGroup,
        actorName,
      });
      countRes = assignedGroups;
      return nextBoard;
    });
    if (!ok) return;
    notify(
      '조별 자동 배정 완료',
      countRes > 0
        ? tablesPerGroup === 2
          ? `미배정 단체전 ${countRes}개 조를 각 2개 테이블(짝)에 자동 배정했습니다.`
          : `미배정 개인전 ${countRes}개 조를 각 1개 테이블에 순차 배정했습니다.`
        : tablesPerGroup === 2
        ? '새로 배정할 미배정 단체전 조 또는 연속 빈 테이블 2면이 없습니다.'
        : '새로 배정할 미배정 개인전 조 또는 빈 테이블이 없습니다.'
    );
  };

  // 빈 테이블 일괄 자동 배정 + 공용 대기열(globalQueue) 자동 동기화
  const handleAutoFillAllIdle = async () => {
    if (!canManage) return;
    let countResult = 0;
    const ok = await mutateBoard((base) => {
      const { nextBoard, assignedCount } = autoFillIdleTables({
        boardData: base,
        allMatches,
        phaseFilter: base.activePhaseFilter || 'all',
        actorName,
      });
      countResult = assignedCount;
      // 남은 미배정 경기도 공용 자동 대기열(globalQueue)에 우선순위대로 채워두어
      // 경기 종료 시(④) 자동으로 다음 경기가 호출되도록 준비!
      const assignedNow = getAssignedMatchKeySet(nextBoard);
      const remainingQueue = sortMatchesByPriority(
        allMatches.filter((m) => {
          if (!m.isPlayable || m.status === 'finished') return false;
          if (assignedNow.has(m.matchKey)) return false;
          if (
            nextBoard.activePhaseFilter &&
            nextBoard.activePhaseFilter !== 'all' &&
            m.phase !== nextBoard.activePhaseFilter
          ) {
            return false;
          }
          return true;
        }),
        nextBoard.phasePriority || DEFAULT_PHASE_PRIORITY
      )
        .slice(0, 60)
        .map(toMatchSnapshot);

      return {
        ...nextBoard,
        globalQueue: remainingQueue,
      };
    });
    if (!ok) return;
    notify(
      '자동 배정 완료',
      countResult > 0
        ? `빈 테이블 ${countResult}곳에 우선순위 경기를 자동 호출하고, 후속 자동 대기열도 동기화했습니다.`
        : '새로 배정할 빈 테이블 또는 선수 중복 없는 대기 경기가 없습니다. (후속 자동 대기열은 최신화되었습니다.)'
    );
  };

  // 자동 배정 모드 순환 (완전자동 -> 반자동 -> 수동)
  const handleCycleAutoMode = async () => {
    if (!canManage) return;
    const seq = [AUTO_ASSIGN_MODES.FULL_AUTO, AUTO_ASSIGN_MODES.SEMI_AUTO, AUTO_ASSIGN_MODES.MANUAL];
    await mutateBoard((base) => {
      const cur = base.autoAssignMode || AUTO_ASSIGN_MODES.FULL_AUTO;
      const next = seq[(seq.indexOf(cur) + 1) % seq.length];
      return { ...base, autoAssignMode: next };
    });
  };

  // 우선 진행 단계 변경
  const handleSelectPriorityPreset = async (order) => {
    if (!canManage) return;
    await mutateBoard((base) => {
      const assignedNow = getAssignedMatchKeySet(base);
      const nextGlobalQ = sortMatchesByPriority(
        allMatches.filter((m) => m.isPlayable && m.status !== 'finished' && !assignedNow.has(m.matchKey)),
        order
      )
        .slice(0, 60)
        .map(toMatchSnapshot);
      return {
        ...base,
        phasePriority: order,
        globalQueue: nextGlobalQ,
      };
    });
    setShowPriorityModal(false);
  };

  // =========================================================
  // 구조도 편집 핸들러 (로컬 임시 편집 -> [완료] 저장 / [취소] 원복)
  // =========================================================
  // 진행 중이거나 호출 중인 경기가 1건이라도 있으면 구조도 편집 잠금 (3차 3-2)
  const activeMatchesOnBoardCount = summaryStats.playing + summaryStats.calling;
  const isLayoutEditLocked = activeMatchesOnBoardCount > 0;

  const handleEnterLayoutEditMode = () => {
    if (!canManage || !boardData) return;
    if (isLayoutEditLocked) {
      notify(
        '구조도 편집 잠금',
        `현재 진행 중(${summaryStats.playing}) 또는 호출 중(${summaryStats.calling})인 경기가 총 ${activeMatchesOnBoardCount}건 있어 구조도를 편집할 수 없습니다.\n진행 중인 경기를 모두 마친 뒤(또는 테이블을 비운 뒤) 구조도를 수정해 주세요.`
      );
      return;
    }
    setEditDraftBoard(JSON.parse(JSON.stringify(boardData)));
    setLayoutEditMode(true);
  };

  const handleSaveLayoutEdit = async () => {
    if (!canManage) return;
    if (editDraftBoard) {
      const ok = await mutateBoard((latestBase) => {
        // 저장 시점 서버 최신 진행 상태(currentMatch/queue/status) 보존 병합
        const liveCellById = {};
        (latestBase?.floors || []).forEach((fl) => {
          (fl.cells || []).forEach((c) => {
            if (c.type === CELL_TYPES.TABLE) liveCellById[c.cellId] = c;
          });
        });
        const mergedFloors = (editDraftBoard.floors || []).map((fl) => ({
          ...fl,
          cells: (fl.cells || []).map((c) => {
            if (c.type !== CELL_TYPES.TABLE) return c;
            const live = liveCellById[c.cellId];
            if (!live) return c;
            return {
              ...c,
              status: live.status,
              currentMatch: live.currentMatch,
              calledAt: live.calledAt,
              startedAt: live.startedAt,
              queue: live.queue || [],
              lastFinishedMatch: live.lastFinishedMatch || null,
              pairedCellId: live.pairedCellId || null,
              pairedTableLabel: live.pairedTableLabel || '',
              assignedGroupKey: live.assignedGroupKey || '',
              assignedGroupLabel: live.assignedGroupLabel || '',
            };
          }),
        }));
        return {
          ...latestBase,
          ...editDraftBoard,
          floors: mergedFloors,
          globalQueue: latestBase?.globalQueue || editDraftBoard.globalQueue || [],
          recentCalls: latestBase?.recentCalls || editDraftBoard.recentCalls || [],
        };
      });
      if (!ok) return;
    }
    setEditDraftBoard(null);
    setLayoutEditMode(false);
  };

  const handleCancelLayoutEdit = () => {
    setEditDraftBoard(null);
    setLayoutEditMode(false);
    setFloorViewTab('all');
  };

  const updateEditDraft = (updaterFn) => {
    setEditDraftBoard((prev) => {
      const base = prev || (boardData ? JSON.parse(JSON.stringify(boardData)) : null);
      if (!base) return prev;
      return updaterFn(base);
    });
  };

  // 전체 테이블 비우기 (확인창 후 모든 활성 테이블·대기열·호출 티커 일괄 초기화)
  const handleClearAllTables = () => {
    if (!canManage || saving) return;
    askConfirm(
      '전체 테이블 비우기',
      '모든 테이블의 현재 진행·호출 경기와 대기열을 모두 비우고 빈 테이블(대기) 상태로 초기화하시겠습니까?\n(입력된 경기 점수와 대진표 기록은 삭제되지 않습니다.)',
      async () => {
        const ok = await mutateBoard((base) => clearAllTablesBoard(base, actorName));
        if (ok) {
          notify('전체 비우기 완료', '모든 테이블이 빈 테이블(대기) 상태로 초기화되었습니다.');
        }
      }
    );
  };

  // 구조도 편집 모드 내 구장 이름 실시간 변경
  const handleRenameFloorInDraft = (floorNum, nextName) => {
    if (!canManage) return;
    updateEditDraft((base) => ({
      ...base,
      floors: (base.floors || []).map((fl) =>
        fl.floor === floorNum ? { ...fl, name: nextName } : fl
      ),
    }));
  };

  // 일반 운영 화면에서 구장 이름 즉시 변경 모달 저장
  const handleSaveHallRename = async () => {
    if (!canManage || !renameHallTarget) return;
    const trimmed = renameHallInput.trim();
    if (!trimmed) {
      notify('입력 확인', '변경할 구장 이름을 입력해 주세요.');
      return;
    }
    const ok = await mutateBoard((base) => ({
      ...base,
      floors: (base.floors || []).map((fl) =>
        fl.floor === renameHallTarget.floor ? { ...fl, name: trimmed } : fl
      ),
    }));
    if (ok) {
      setRenameHallTarget(null);
      setRenameHallInput('');
    }
  };

  const handleToggleSecondFloor = (nextVal) => {
    if (!canManage) return;
    updateEditDraft((base) => {
      const floors = [...(base.floors || [])];
      if (nextVal) {
        if (floors.length < 2) {
          const f1Tables = (floors[0]?.cells || []).filter((c) => c.type === CELL_TYPES.TABLE).length;
          const f2 = buildFloorObject({
            floor: 2,
            name: '보조구장',
            rows: 2,
            cols: 4,
            numberingMode: base.numberingMode || NUMBERING_MODES.ROW_LR,
            startNumber: f1Tables + 1,
          });
          floors.push(f2.floorObj);
        }
        return { ...base, hasSecondFloor: true, floors };
      }
      return { ...base, hasSecondFloor: false, floors: floors.slice(0, 1) };
    });
    if (!nextVal) setFloorViewTab('all');
  };

  const handleResizeFloor = (floorNum, dRows, dCols) => {
    if (!canManage) return;
    updateEditDraft((base) => {
      let seq = 1;
      const nextFloors = (base.floors || []).map((fl) => {
        const targetRows = fl.floor === floorNum ? Math.max(1, Math.min(10, (fl.rows || 4) + dRows)) : fl.rows;
        const targetCols = fl.floor === floorNum ? Math.max(1, Math.min(10, (fl.cols || 4) + dCols)) : fl.cols;
        const res = resizeFloorGrid(
          fl,
          targetRows,
          targetCols,
          base.numberingMode || NUMBERING_MODES.ROW_LR,
          seq
        );
        seq = res.nextSeq;
        return res.floorObj;
      });
      return { ...base, floors: nextFloors };
    });
  };

  const handleTapCellInEditMode = (floorNum, cell) => {
    if (!canManage) return;
    const nextType =
      editBrush === 'cycle'
        ? CELL_TYPE_CYCLE[(CELL_TYPE_CYCLE.indexOf(cell.type) + 1) % CELL_TYPE_CYCLE.length]
        : editBrush;

    updateEditDraft((base) => {
      const updated = {
        ...base,
        floors: (base.floors || []).map((fl) => {
          if (fl.floor !== floorNum) return fl;
          return {
            ...fl,
            cells: (fl.cells || []).map((c) => {
              if (c.cellId !== cell.cellId) return c;
              return {
                ...c,
                type: nextType,
                status: nextType === CELL_TYPES.TABLE ? TABLE_STATUS.IDLE : TABLE_STATUS.IDLE,
                currentMatch: nextType === CELL_TYPES.TABLE ? c.currentMatch : null,
                queue: nextType === CELL_TYPES.TABLE ? c.queue || [] : [],
                pairedCellId: nextType === CELL_TYPES.TABLE ? c.pairedCellId || null : null,
                pairedTableLabel: nextType === CELL_TYPES.TABLE ? c.pairedTableLabel || '' : '',
              };
            }),
          };
        }),
      };
      return renumberAllFloors(updated, base.numberingMode || NUMBERING_MODES.ROW_LR);
    });
  };

  const handleRenumberAll = (mode) => {
    if (!canManage) return;
    updateEditDraft((base) => renumberAllFloors(base, mode));
  };

  const handleSaveTableMeta = async () => {
    if (!canManage || !selectedCellObj) return;
    const { floorObj, cell } = selectedCellObj;
    await mutateBoard((base) => ({
      ...base,
      floors: (base.floors || []).map((fl) => {
        if (fl.floor !== floorObj.floor) return fl;
        return {
          ...fl,
          cells: (fl.cells || []).map((c) => {
            if (c.cellId !== cell.cellId) return c;
            const no = draftTableNo.trim() || c.tableNo;
            return {
              ...c,
              tableNo: no,
              label: draftTableLabel.trim() || `${no}번`,
              zoneTag: draftZoneTag,
            };
          }),
        };
      }),
    }));
    setShowTableMetaEdit(false);
  };

  const handleToggleTableDisabled = async (floorNum, cell) => {
    if (!canManage) return;
    await mutateBoard((base) => {
      let partnerId = null;
      (base.floors || []).forEach((fl) => {
        (fl.cells || []).forEach((c) => {
          if (c.cellId === cell.cellId && c.pairedCellId) partnerId = c.pairedCellId;
        });
      });
      return {
        ...base,
        floors: (base.floors || []).map((fl) => ({
          ...fl,
          cells: (fl.cells || []).map((c) => {
            if (partnerId && c.cellId === partnerId) {
              return { ...c, pairedCellId: null, pairedTableLabel: '' };
            }
            if (fl.floor !== floorNum || c.cellId !== cell.cellId) return c;
            const nextDisabled = c.status !== TABLE_STATUS.DISABLED;
            return {
              ...c,
              status: nextDisabled ? TABLE_STATUS.DISABLED : TABLE_STATUS.IDLE,
              currentMatch: nextDisabled ? null : c.currentMatch,
              calledAt: nextDisabled ? null : c.calledAt,
              startedAt: nextDisabled ? null : c.startedAt,
              ...(nextDisabled ? { pairedCellId: null, pairedTableLabel: '' } : {}),
            };
          }),
        })),
      };
    });
  };

  // 구장 프리셋 저장 / 불러오기
  const handleSavePreset = async () => {
    if (!canManage || !boardData) return;
    const name = newPresetName.trim() || `${tournament?.details?.venue || '우리 탁구장'} 배치`;
    const preset = extractLayoutPreset(boardData, name);
    try {
      const nextList = [preset, ...venuePresets.filter((p) => p.name !== name)].slice(0, 12);
      await setDoc(
        doc(db, 'global', 'venuePresets'),
        sanitizeTableBoardForFirestore({ presets: nextList, updatedAt: Date.now() }),
        { merge: true }
      );
      setVenuePresets(nextList);
      setNewPresetName('');
      notify('프리셋 저장 완료', `[${name}] 구장 구조도가 저장되었습니다.`);
    } catch (err) {
      notify('저장 오류', err?.message || '프리셋 저장 실패');
    }
  };

  const handleLoadPreset = (preset) => {
    if (!canManage) return;
    askConfirm(
      '구장 프리셋 불러오기',
      `[${preset.name}] 구조도를 적용할까요?\n(현재 테이블에 배정된 경기는 초기화됩니다.)`,
      async () => {
        await mutateBoard((base) => applyLayoutPresetToBoard(preset, base));
        setShowPresetModal(false);
      }
    );
  };

  // =========================================================
  // 테이블 카드 & 층별 그리드 렌더링
  // =========================================================
  const openTableModal = (floorObj, cell) => {
    if (isReadOnlyDisplay) return;
    if (layoutEditMode && canManage) {
      handleTapCellInEditMode(floorObj.floor, cell);
      return;
    }
    if (cell.type !== CELL_TYPES.TABLE) return;
    if (!canStartMatch && !canManage) return;

    setSelectedCellInfo({ floor: floorObj.floor, cellId: cell.cellId });
    setDraftTableNo(cell.tableNo || '');
    setDraftTableLabel(cell.label || '');
    setDraftZoneTag(cell.zoneTag || '');
    setShowTableMetaEdit(false);
    setShowGroupEnqueueBox(false);
    setAssignSearch('');
    setAssignPhaseFilter('all');
  };

  const renderFloorGrid = (floorObj, compactSplit = false) => {
    const cols = Math.max(1, floorObj.cols || 4);
    const rows = Math.max(1, floorObj.rows || 4);
    const cellMap = {};
    (floorObj.cells || []).forEach((c) => {
      cellMap[`${c.row}_${c.col}`] = c;
    });

    const tableCount = (floorObj.cells || []).filter((c) => c.type === CELL_TYPES.TABLE).length;

    return (
      <View
        key={`floor-${floorObj.floor}`}
        style={[
          styles.floorPanel,
          isDarkBoard && styles.floorPanelDark,
          compactSplit && { flex: 1, minWidth: 360 },
        ]}
      >
        {/* 구장 헤더 (층 구분 없이 구장명 자유 표시·수정) */}
        <View style={[styles.floorHeader, isDarkBoard && { borderColor: '#1E293B' }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1, flexWrap: 'wrap' }}>
            <View style={[styles.hallDot, floorObj.floor === 2 && { backgroundColor: '#7C3AED' }, isDarkBoard && { backgroundColor: floorObj.floor === 2 ? '#A78BFA' : '#38BDF8' }]} />
            {layoutEditMode && canManage ? (
              <TextInput
                style={styles.hallNameInput}
                value={floorObj.name || ''}
                onChangeText={(txt) => handleRenameFloorInDraft(floorObj.floor, txt)}
                placeholder={floorObj.floor === 1 ? '구장명 입력 (예: 주경기장)' : '구장명 입력 (예: 보조구장)'}
                placeholderTextColor="#94A3B8"
                maxLength={24}
              />
            ) : (
              <>
                <Text style={[styles.floorTitle, isDarkBoard && { color: '#F8FAFC', fontSize: 16.5 }]}>
                  {floorObj.name || (floorObj.floor === 1 ? '주경기장' : '보조구장')}
                </Text>
                {canManage && !scoreboardMode && (
                  <TouchableOpacity
                    style={styles.hallRenameBtn}
                    onPress={() => {
                      const curName = floorObj.name || (floorObj.floor === 1 ? '주경기장' : '보조구장');
                      setRenameHallTarget({ floor: floorObj.floor, name: curName });
                      setRenameHallInput(curName);
                    }}
                  >
                    <Text style={styles.hallRenameBtnTxt}>✏️ 이름변경</Text>
                  </TouchableOpacity>
                )}
              </>
            )}
            <Text style={[styles.floorMeta, isDarkBoard && { color: '#94A3B8' }]}>
              ({cols}×{rows} · 탁구대 {tableCount}대)
            </Text>
          </View>

          {layoutEditMode && canManage && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={styles.dimControl}>
                <Text style={styles.dimLbl}>가로</Text>
                <TouchableOpacity style={styles.dimBtn} onPress={() => handleResizeFloor(floorObj.floor, 0, -1)}>
                  <Text style={styles.dimBtnTxt}>-</Text>
                </TouchableOpacity>
                <Text style={styles.dimVal}>{cols}</Text>
                <TouchableOpacity style={styles.dimBtn} onPress={() => handleResizeFloor(floorObj.floor, 0, 1)}>
                  <Text style={styles.dimBtnTxt}>+</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.dimControl}>
                <Text style={styles.dimLbl}>세로</Text>
                <TouchableOpacity style={styles.dimBtn} onPress={() => handleResizeFloor(floorObj.floor, -1, 0)}>
                  <Text style={styles.dimBtnTxt}>-</Text>
                </TouchableOpacity>
                <Text style={styles.dimVal}>{rows}</Text>
                <TouchableOpacity style={styles.dimBtn} onPress={() => handleResizeFloor(floorObj.floor, 1, 0)}>
                  <Text style={styles.dimBtnTxt}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>

        {/* 격자 구조도 */}
        <ScrollView horizontal showsHorizontalScrollIndicator={cols > 4} contentContainerStyle={{ flexGrow: 1 }}>
          <View style={{ width: '100%', minWidth: cols * (scoreboardMode ? 164 : 132) }}>
            {Array.from({ length: rows }).map((_, r) => (
              <View key={`row-${floorObj.floor}-${r}`} style={styles.gridRow}>
                {Array.from({ length: cols }).map((__, c) => {
                  const cell = cellMap[`${r}_${c}`];
                  if (!cell) {
                    return <View key={`empty-${r}-${c}`} style={styles.gridCellWrap} />;
                  }

                  // 통로 / 본부석 / 출입구 셀
                  if (cell.type !== CELL_TYPES.TABLE) {
                    const icon =
                      cell.type === CELL_TYPES.HQ
                        ? '🏛️ 본부석'
                        : cell.type === CELL_TYPES.ENTRANCE
                        ? '🚪 출입구'
                        : '통로';
                    return (
                      <TouchableOpacity
                        key={cell.cellId}
                        disabled={!layoutEditMode || !canManage}
                        onPress={() => openTableModal(floorObj, cell)}
                        style={[
                          styles.gridCellWrap,
                          scoreboardMode && styles.gridCellWrapScoreboard,
                          styles.nonTableCell,
                          isDarkBoard && styles.nonTableCellDark,
                          cell.type === CELL_TYPES.HQ && (isDarkBoard ? styles.hqCellDark : styles.hqCell),
                          cell.type === CELL_TYPES.ENTRANCE && (isDarkBoard ? styles.entranceCellDark : styles.entranceCell),
                          layoutEditMode && styles.editOutline,
                        ]}
                      >
                        <Text
                          style={[
                            styles.nonTableTxt,
                            isDarkBoard && { color: '#CBD5E1' },
                            cell.type === CELL_TYPES.AISLE && { color: isDarkBoard ? '#64748B' : '#94A3B8', fontWeight: '500' },
                          ]}
                        >
                          {icon}
                        </Text>
                        {layoutEditMode && (
                          <Text style={styles.editTapHint}>탭하여 변경</Text>
                        )}
                      </TouchableOpacity>
                    );
                  }

                  // 탁구대 카드
                  const stMeta = TABLE_STATUS_META[cell.status] || TABLE_STATUS_META.idle;
                  const curMatch = cell.currentMatch;
                  const liveMatch = curMatch ? liveMatchByKey[curMatch.matchKey] : null;
                  const phaseMeta = curMatch ? PHASE_META[curMatch.phase] || PHASE_META.ind_league : null;
                  const isSearchHit = searchMatchesSummary.matchedCellIds.has(cell.cellId);
                  const nextUp = (cell.queue || [])[0] || null;
                  const scoreA = liveMatch ? liveMatch.scoreA : curMatch?.scoreA || '';
                  const scoreB = liveMatch ? liveMatch.scoreB : curMatch?.scoreB || '';
                  const hasScore = scoreA !== '' || scoreB !== '';
                  const liveAlreadyDone = Boolean(liveMatch && liveMatch.status === 'finished');
                  const cardBgColor = isDarkBoard
                    ? cell.status === TABLE_STATUS.CALLING
                      ? '#431407'
                      : cell.status === TABLE_STATUS.PLAYING
                      ? '#0F172A'
                      : cell.status === TABLE_STATUS.FINISHED_WAIT
                      ? '#052E16'
                      : cell.status === TABLE_STATUS.DISABLED
                      ? '#0B1120'
                      : '#1E293B'
                    : stMeta.bg;
                  const cardBorderColor = isSearchHit
                    ? '#FACC15'
                    : cell.status === TABLE_STATUS.CALLING
                    ? '#F97316'
                    : cell.status === TABLE_STATUS.PLAYING && phaseMeta
                    ? phaseMeta.color
                    : isDarkBoard
                    ? '#334155'
                    : stMeta.border;

                  return (
                    <TouchableOpacity
                      key={cell.cellId}
                      activeOpacity={layoutEditMode || canStartMatch ? 0.8 : 1}
                      onPress={() => openTableModal(floorObj, cell)}
                      style={[
                        styles.gridCellWrap,
                        scoreboardMode && styles.gridCellWrapScoreboard,
                        styles.tableCard,
                        {
                          backgroundColor: cardBgColor,
                          borderColor: cardBorderColor,
                          borderWidth: isSearchHit
                            ? 3
                            : cell.status === TABLE_STATUS.CALLING
                            ? 2.5
                            : isDarkBoard && cell.status === TABLE_STATUS.PLAYING
                            ? 2
                            : 1.5,
                        },
                        layoutEditMode && styles.editOutline,
                      ]}
                    >
                      {/* 종목/단계 컬러 상단 바 */}
                      <View
                        style={[
                          styles.tableColorBar,
                          {
                            backgroundColor:
                              cell.status === TABLE_STATUS.DISABLED
                                ? '#64748B'
                                : cell.status === TABLE_STATUS.CALLING
                                ? '#EA580C'
                                : phaseMeta
                                ? phaseMeta.color
                                : '#CBD5E1',
                          },
                        ]}
                      />

                      {/* 카드 헤더: 테이블 번호 (+ 2면 연동 배지) + 상태 배지 */}
                      <View style={styles.tableCardHead}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
                          <Text
                            style={[
                              styles.tableNoTxt,
                              scoreboardMode && styles.tableNoTxtScoreboard,
                              isDarkBoard && { color: '#F8FAFC' },
                            ]}
                            numberOfLines={1}
                          >
                            {cell.label || `${cell.tableNo}번`}
                          </Text>
                          {Boolean(cell.pairedTableLabel) && (
                            <View style={styles.pairBadge}>
                              <Text style={styles.pairBadgeTxt}>🤝 {cell.pairedTableLabel}</Text>
                            </View>
                          )}
                        </View>
                        <View
                          style={[
                            styles.statusPill,
                            {
                              backgroundColor:
                                cell.status === TABLE_STATUS.PLAYING && phaseMeta
                                  ? phaseMeta.color
                                  : stMeta.badgeBg,
                            },
                          ]}
                        >
                          <Text style={[styles.statusPillTxt, { color: stMeta.badgeTxt }]}>
                            {liveAlreadyDone && cell.status === TABLE_STATUS.PLAYING
                              ? '결과완료'
                              : stMeta.shortLabel}
                          </Text>
                        </View>
                      </View>

                      {/* 본문: 경기 내용 */}
                      {cell.status === TABLE_STATUS.DISABLED ? (
                        <View style={styles.tableBodyEmpty}>
                          <Text style={styles.disabledTxt}>사용 중지</Text>
                        </View>
                      ) : curMatch ? (
                        <View style={styles.tableBodyMatch}>
                          {/* 종목·조 태그 + 경과 시간 */}
                          <View style={styles.matchSubHeader}>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.matchPhaseTag,
                                { color: isDarkBoard ? '#93C5FD' : phaseMeta?.color || '#1D4ED8' },
                              ]}
                            >
                              {phaseMeta?.label} · {curMatch.groupName}
                            </Text>
                            {cell.status === TABLE_STATUS.PLAYING && cell.startedAt && (
                              <Text style={[styles.timerTxt, isDarkBoard && { color: '#CBD5E1' }]}>
                                ⏱{formatElapsed(cell.startedAt, nowMs)}
                              </Text>
                            )}
                          </View>

                          {/* 출전 선수/팀 (+ 단체전 소속 선수명) + 실시간 스코어 */}
                          {(() => {
                            const isTeamCard =
                              curMatch.phase === 'team_league' || curMatch.phase === 'team_knockout';
                            const rosterA = isTeamCard
                              ? resolveTeamMembers(curMatch.teamAId, curMatch.sideA)
                              : null;
                            const rosterB = isTeamCard
                              ? resolveTeamMembers(curMatch.teamBId, curMatch.sideB)
                              : null;
                            return (
                              <View style={styles.vsBlock}>
                                <Text
                                  numberOfLines={1}
                                  style={[
                                    styles.playerLine,
                                    scoreboardMode && styles.playerLineScoreboard,
                                    isDarkBoard && { color: '#FFFFFF' },
                                  ]}
                                >
                                  {curMatch.sideA}
                                </Text>
                                {Boolean(rosterA?.membersLine) && (
                                  <Text
                                    numberOfLines={1}
                                    style={[
                                      styles.teamMemberSubLine,
                                      scoreboardMode && styles.teamMemberSubLineScoreboard,
                                      isDarkBoard && { color: '#93C5FD' },
                                    ]}
                                  >
                                    {rosterA.membersLine}
                                  </Text>
                                )}
                                <View style={styles.vsScoreRow}>
                                  <Text style={[styles.vsSmall, isDarkBoard && { color: '#94A3B8' }]}>vs</Text>
                                  {hasScore && (
                                    <View style={[styles.liveScorePill, isDarkBoard && { backgroundColor: '#2563EB' }]}>
                                      <Text
                                        style={[
                                          styles.liveScoreTxt,
                                          scoreboardMode && styles.liveScoreTxtScoreboard,
                                        ]}
                                      >
                                        {scoreA || '0'} : {scoreB || '0'}
                                      </Text>
                                    </View>
                                  )}
                                </View>
                                <Text
                                  numberOfLines={1}
                                  style={[
                                    styles.playerLine,
                                    scoreboardMode && styles.playerLineScoreboard,
                                    isDarkBoard && { color: '#FFFFFF' },
                                  ]}
                                >
                                  {curMatch.sideB}
                                </Text>
                                {Boolean(rosterB?.membersLine) && (
                                  <Text
                                    numberOfLines={1}
                                    style={[
                                      styles.teamMemberSubLine,
                                      scoreboardMode && styles.teamMemberSubLineScoreboard,
                                      isDarkBoard && { color: '#93C5FD' },
                                    ]}
                                  >
                                    {rosterB.membersLine}
                                  </Text>
                                )}
                              </View>
                            );
                          })()}

                          {/* ① 운영자·진행자 1클릭 [▶ 경기 시작] + [📢 재호출] 버튼 (호출 중 상태일 때) */}
                          {!layoutEditMode &&
                            canStartMatch &&
                            cell.status === TABLE_STATUS.CALLING && (
                              <View style={{ flexDirection: 'row', gap: 4, marginTop: 5 }}>
                                <TouchableOpacity
                                  style={[styles.oneClickStartBtn, { flex: 1.5, marginTop: 0 }]}
                                  onPress={(e) => {
                                    e?.stopPropagation?.();
                                    handleOneClickStartMatch(floorObj.floor, cell.cellId);
                                  }}
                                >
                                  <Text style={styles.oneClickStartTxt}>▶ 경기 시작</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={styles.oneClickRecallBtn}
                                  onPress={(e) => {
                                    e?.stopPropagation?.();
                                    handleRecallTable(floorObj.floor, cell.cellId);
                                  }}
                                >
                                  <Text style={styles.oneClickRecallTxt}>📢 재호출</Text>
                                </TouchableOpacity>
                              </View>
                            )}

                          {/* 반자동 종료 대기 시 1클릭 [▶ 다음 호출] 버튼 */}
                          {!layoutEditMode &&
                            canStartMatch &&
                            (cell.status === TABLE_STATUS.FINISHED_WAIT || liveAlreadyDone) && (
                              <TouchableOpacity
                                style={styles.oneClickNextBtn}
                                onPress={(e) => {
                                  e?.stopPropagation?.();
                                  handleManualFinishAndNext(floorObj.floor, cell.cellId);
                                }}
                              >
                                <Text style={styles.oneClickNextTxt}>✅ 다음 경기 호출</Text>
                              </TouchableOpacity>
                            )}
                        </View>
                      ) : (
                        <View style={styles.tableBodyEmpty}>
                          <Text style={styles.idleHintTxt}>
                            {layoutEditMode ? '탁구대 (탭: 변경)' : '배정 가능'}
                          </Text>
                          {Boolean(cell.zoneTag) && (
                            <Text style={styles.zoneTagBadge} numberOfLines={1}>
                              전담: {PHASE_META[cell.zoneTag]?.label || cell.zoneTag}
                            </Text>
                          )}
                        </View>
                      )}

                      {/* 하단 다음 순서(Next Up) 미리보기 바 */}
                      {nextUp && cell.status !== TABLE_STATUS.DISABLED && (
                        <View style={[styles.nextUpStrip, isDarkBoard && styles.nextUpStripDark]}>
                          <Text numberOfLines={1} style={[styles.nextUpTxt, isDarkBoard && { color: '#CBD5E1' }]}>
                            다음: {nextUp.sideA} vs {nextUp.sideB}
                            {(cell.queue || []).length > 1 ? ` (+${cell.queue.length - 1})` : ''}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
    );
  };

  if (loadingBoard || !boardData) {
    return (
      <View style={styles.centerBox}>
        <ActivityIndicator size="large" color="#2563EB" />
        <Text style={{ marginTop: 10, color: '#64748B', fontSize: 13 }}>
          테이블 현황판을 불러오는 중...
        </Text>
      </View>
    );
  }

  const displayBoard = layoutEditMode && editDraftBoard ? editDraftBoard : boardData;
  const floors = displayBoard.floors || [];
  const hasTwoFloors = floors.length > 1;
  const visibleFloors =
    !hasTwoFloors || floorViewTab === 'all'
      ? floors
      : floors.filter((f) => String(f.floor) === String(floorViewTab));
  const useSideBySide = hasTwoFloors && floorViewTab === 'all' && isWide;

  const autoMode = boardData.autoAssignMode || AUTO_ASSIGN_MODES.FULL_AUTO;

  // 모달 내 미배정 경기 필터링
  const modalFilteredMatches = unassignedMatches.filter((m) => {
    if (assignPhaseFilter !== 'all' && m.phase !== assignPhaseFilter) return false;
    const q = assignSearch.trim().toLowerCase();
    if (!q) return true;
    return m.searchText.includes(q);
  });

  return (
    <View style={[styles.container, isDarkBoard && { backgroundColor: '#0B1120' }]}>
      {/* ========================================================= */}
      {/* 대형 모니터 전용 전광판 상단 헤더 바 (scoreboardMode 전용) */}
      {/* ========================================================= */}
      {scoreboardMode && (
        <View
          style={[
            styles.scoreboardHeaderBar,
            isCompactMobile && { paddingHorizontal: 10, paddingVertical: 8, gap: 8 },
          ]}
        >
          <View style={styles.scoreboardHeaderLeft}>
            <View style={styles.liveBadge}>
              <Text style={styles.liveBadgeTxt}>● LIVE</Text>
            </View>
            <Text numberOfLines={1} style={styles.scoreboardTitleTxt}>
              {tournament?.name || tournament?.title || '탁구 대회 전광판'}
            </Text>
            <View style={styles.scoreboardMiniStats}>
              <Text style={[styles.sbStatChip, { backgroundColor: '#1E3A8A', color: '#DBEAFE' }]}>
                진행 {summaryStats.playing}
              </Text>
              <Text style={[styles.sbStatChip, { backgroundColor: '#9A3412', color: '#FFEDD5' }]}>
                호출 {summaryStats.calling}
              </Text>
              <Text style={[styles.sbStatChip, { backgroundColor: '#166534', color: '#DCFCE7' }]}>
                빈 테이블 {summaryStats.idle}/{summaryStats.totalTables}
              </Text>
              <Text style={[styles.sbStatChip, { backgroundColor: '#334155', color: '#E2E8F0' }]}>
                대기 {unassignedMatches.length}
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.scoreboardHeaderRight,
              !isWide && { marginLeft: 0, width: '100%' },
            ]}
          >
            {hasTwoFloors && (
              <View style={styles.sbFloorTabGroup}>
                <TouchableOpacity
                  style={[styles.sbFloorTabBtn, floorViewTab === 'all' && styles.sbFloorTabBtnOn]}
                  onPress={() => handleChangeScoreboardFloor('all')}
                >
                  <Text
                    style={[styles.sbFloorTabTxt, floorViewTab === 'all' && styles.sbFloorTabTxtOn]}
                  >
                    전체
                  </Text>
                </TouchableOpacity>
                {floors.map((fl) => {
                  const active = String(floorViewTab) === String(fl.floor);
                  return (
                    <TouchableOpacity
                      key={`sb-ftab-${fl.floor}`}
                      style={[styles.sbFloorTabBtn, active && styles.sbFloorTabBtnOn]}
                      onPress={() => handleChangeScoreboardFloor(String(fl.floor))}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.sbFloorTabTxt, active && styles.sbFloorTabTxtOn]}
                      >
                        {fl.name || (fl.floor === 1 ? '주경기장' : '보조구장')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            <View style={styles.sbClockPill}>
              <Text style={styles.sbClockTxt}>🕒 {formatClockShort(nowMs)}</Text>
            </View>

            {Platform.OS === 'web' && (
              <>
                <TouchableOpacity
                  style={[
                    styles.sbActionBtn,
                    voiceEnabled && { backgroundColor: '#16A34A', borderColor: '#4ADE80' },
                  ]}
                  onPress={handleToggleVoiceEnabled}
                >
                  <Text
                    style={[
                      styles.sbActionBtnTxt,
                      voiceEnabled && { color: '#FFFFFF' },
                    ]}
                  >
                    {voiceEnabled ? '🔊 음성 ON' : '🔇 음성 OFF'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.sbActionBtn}
                  onPress={() => setShowVoiceSettingsModal(true)}
                >
                  <Text style={styles.sbActionBtnTxt}>⚙️ 음성설정</Text>
                </TouchableOpacity>
              </>
            )}

            <TouchableOpacity style={styles.sbActionBtn} onPress={handleToggleScoreboardTheme}>
              <Text style={styles.sbActionBtnTxt}>
                {scoreboardDark ? '☀️ 라이트' : '🌙 다크'}
              </Text>
            </TouchableOpacity>

            {Platform.OS === 'web' && (
              <TouchableOpacity style={styles.sbActionBtn} onPress={handleCopyScoreboardUrl}>
                <Text style={styles.sbActionBtnTxt}>
                  {urlCopiedNotice ? '✅ 주소 복사됨' : '🔗 주소 복사'}
                </Text>
              </TouchableOpacity>
            )}

            {Platform.OS === 'web' && (
              <TouchableOpacity style={styles.sbActionBtnPrimary} onPress={handleToggleFullscreen}>
                <Text style={styles.sbActionBtnPrimaryTxt}>
                  {isFullscreen ? '↙ 전체화면 해제' : '⛶ 전체화면'}
                </Text>
              </TouchableOpacity>
            )}

            {onToggleScoreboardMode && (
              <TouchableOpacity style={styles.exitScoreboardBtn} onPress={onToggleScoreboardMode}>
                <Text style={styles.exitScoreboardTxt}>
                  {standaloneScoreboard ? '✕ 창 닫기' : '✕ 전광판 닫기'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      {/* ========================================================= */}
      {/* 실시간 음성 호출 대형 강조 배너 (음성 송출 중 자동 표시) */}
      {/* ========================================================= */}
      {activeVoiceBanner && (
        <View style={styles.voiceLiveBanner}>
          <View style={styles.voiceLiveBadge}>
            <Text style={styles.voiceLiveBadgeTxt}>
              {activeVoiceBanner.callDestination === 'hq' || activeVoiceBanner.callDestination === 'hq_with_table'
                ? '🏛️ 본부석 호출 중'
                : activeVoiceBanner.isRecall
                ? '🔊 재호출 중'
                : '🔊 음성 호출 중'}
            </Text>
          </View>
          <Text style={styles.voiceLiveTable}>{activeVoiceBanner.tableLabel}</Text>
          {Boolean(activeVoiceBanner.stageText) && (
            <Text style={styles.voiceLiveStage}>[{activeVoiceBanner.stageText}]</Text>
          )}
          <Text style={styles.voiceLiveMatch} numberOfLines={2}>
            {activeVoiceBanner.sideAText}  VS  {activeVoiceBanner.sideBText}
          </Text>
        </View>
      )}

      {/* ========================================================= */}
      {/* 최근 호출 알림 티커 */}
      {/* ========================================================= */}
      {(scoreboardMode || (boardData.recentCalls || []).length > 0) && (
        <View style={[styles.tickerBar, scoreboardMode && styles.tickerBarScoreboard]}>
          <Text style={[styles.tickerLabel, scoreboardMode && { fontSize: 13.5 }]}>📢 최근 호출</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
            {(boardData.recentCalls || []).length === 0 ? (
              <Text style={[styles.tickerEmpty, scoreboardMode && { fontSize: 13 }]}>
                호출된 경기가 이곳에 실시간으로 표시됩니다.
              </Text>
            ) : (
              (boardData.recentCalls || []).slice(0, 6).map((call) => (
                <View key={call.id} style={[styles.tickerChip, scoreboardMode && styles.tickerChipScoreboard]}>
                  <Text style={[styles.tickerTable, scoreboardMode && { fontSize: 13.5 }]}>
                    {call.tableLabel}
                  </Text>
                  <Text style={[styles.tickerMatch, scoreboardMode && { fontSize: 13.5 }]}>
                    [{PHASE_META[call.phase]?.label || ''}] {call.sideA} vs {call.sideB}
                  </Text>
                  <Text style={styles.tickerTime}>{formatClockShort(call.calledAt)}</Text>
                </View>
              ))
            )}
          </ScrollView>
        </View>
      )}

      {/* ========================================================= */}
      {/* 원터치 집중 모드: 메뉴 감추기 시 초슬림 1줄 헤더 바 */}
      {/* ========================================================= */}
      {!scoreboardMode && menuCollapsed && (
        <View style={styles.compactMenuBar}>
          <View style={styles.compactMenuLeft}>
            <Text style={styles.compactMenuTitle} numberOfLines={1}>
              🏓 {tournament?.name || '테이블 현황'}
            </Text>
            <Text style={styles.compactMenuStat}>
              진행 {summaryStats.playing} · 호출 {summaryStats.calling}
            </Text>
          </View>

          <View style={styles.compactMenuRight}>
            {hasTwoFloors && (
              <View style={styles.compactFloorGroup}>
                <TouchableOpacity
                  style={[styles.compactFloorBtn, floorViewTab === 'all' && styles.compactFloorBtnOn]}
                  onPress={() => setFloorViewTab('all')}
                >
                  <Text style={[styles.compactFloorTxt, floorViewTab === 'all' && styles.compactFloorTxtOn]}>
                    전체
                  </Text>
                </TouchableOpacity>
                {floors.map((fl) => {
                  const active = String(floorViewTab) === String(fl.floor);
                  const shortHall = (fl.name || (fl.floor === 1 ? '주경기장' : '보조구장')).slice(0, 4);
                  return (
                    <TouchableOpacity
                      key={`cftab-${fl.floor}`}
                      style={[styles.compactFloorBtn, active && styles.compactFloorBtnOn]}
                      onPress={() => setFloorViewTab(String(fl.floor))}
                    >
                      <Text style={[styles.compactFloorTxt, active && styles.compactFloorTxtOn]}>
                        {shortHall}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {onToggleMenuCollapsed && (
              <TouchableOpacity style={styles.menuExpandBtn} onPress={onToggleMenuCollapsed}>
                <Text style={styles.menuExpandTxt}>☰ 메뉴 펼치기 ▼</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      {/* ========================================================= */}
      {/* 상단 현황 요약 & 검색 · 운영 툴바 (전광판·메뉴 감추기 모드에서는 숨김) */}
      {/* ========================================================= */}
      {!scoreboardMode && !menuCollapsed && (
        <View style={styles.topControlBox}>
          {/* 1행: 현황 배지 + 전광판/대기목록 버튼 */}
          <View style={styles.topRow}>
            <View style={styles.statsChipRow}>
              <View style={[styles.statPill, { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }]}>
                <Text style={[styles.statPillTxt, { color: '#1D4ED8' }]}>
                  진행 {summaryStats.playing}
                </Text>
              </View>
              <View style={[styles.statPill, { backgroundColor: '#FFF7ED', borderColor: '#FDBA74' }]}>
                <Text style={[styles.statPillTxt, { color: '#C2410C' }]}>
                  호출 {summaryStats.calling}
                </Text>
              </View>
              <View style={[styles.statPill, { backgroundColor: '#F0FDF4', borderColor: '#86EFAC' }]}>
                <Text style={[styles.statPillTxt, { color: '#15803D' }]}>
                  빈 테이블 {summaryStats.idle}/{summaryStats.totalTables}
                </Text>
              </View>
              <View style={[styles.statPill, { backgroundColor: '#F8FAFC', borderColor: '#CBD5E1' }]}>
                <Text style={[styles.statPillTxt, { color: '#334155' }]}>
                  대기 {unassignedMatches.length}경기 (완료 {summaryStats.doneMatches}/{summaryStats.totalMatches})
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.topActionBtnRow,
                !isWide && { width: '100%' },
              ]}
            >
              <TouchableOpacity
                style={styles.toolBtnSub}
                onPress={() => setShowWaitingDrawer(true)}
              >
                <Text style={styles.toolBtnSubTxt}>📋 대기 목록 ({unassignedMatches.length})</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.toolBtnSub}
                onPress={async () => {
                  try {
                    const html = buildTableSchedulePrintHtml({
                      tournamentTitle: tournament?.name || tournament?.title || '탁구대회',
                      tournamentDate: tournament?.details?.eventDate || tournament?.date || '',
                      boardData,
                      liveMatchByKey,
                    });
                    await printHtmlDocument(html);
                  } catch (err) {
                    notify('인쇄 오류', err?.message || '테이블 진행표 인쇄 중 오류가 발생했습니다.');
                  }
                }}
              >
                <Text style={styles.toolBtnSubTxt}>🖨️ 진행표 인쇄</Text>
              </TouchableOpacity>
              {Platform.OS === 'web' && (
                <>
                  <TouchableOpacity
                    style={[
                      styles.toolBtnSub,
                      voiceEnabled && { backgroundColor: '#DCFCE7', borderColor: '#22C55E' },
                    ]}
                    onPress={handleToggleVoiceEnabled}
                  >
                    <Text style={[styles.toolBtnSubTxt, voiceEnabled && { color: '#15803D', fontWeight: '800' }]}>
                      {voiceEnabled ? '🔊 음성 ON' : '🔇 음성 OFF'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.toolBtnSub}
                    onPress={() => setShowVoiceSettingsModal(true)}
                  >
                    <Text style={styles.toolBtnSubTxt}>⚙️ 음성</Text>
                  </TouchableOpacity>
                </>
              )}
              {(onOpenScoreboardWindow || onToggleScoreboardMode) && (
                <TouchableOpacity
                  style={styles.scoreboardBtn}
                  onPress={() => {
                    if (Platform.OS === 'web' && onOpenScoreboardWindow) {
                      onOpenScoreboardWindow(floorViewTab);
                    } else if (onToggleScoreboardMode) {
                      onToggleScoreboardMode();
                    }
                  }}
                >
                  <Text style={styles.scoreboardBtnTxt}>
                    {Platform.OS === 'web' && onOpenScoreboardWindow && !isCompactMobile
                      ? '📺 전광판 (새 창)'
                      : '📺 전광판'}
                  </Text>
                </TouchableOpacity>
              )}
              {onToggleMenuCollapsed && (
                <TouchableOpacity
                  style={styles.menuCollapseBtn}
                  onPress={onToggleMenuCollapsed}
                >
                  <Text style={styles.menuCollapseTxt}>▲ 메뉴 감추기</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* 2행: 관람자·선수 내 경기 검색 + 층 전환 탭(2층 있을 때) */}
          <View style={styles.searchAndFloorRow}>
            <View style={styles.searchInputWrap}>
              <Text style={{ fontSize: 13, marginRight: 6 }}>🔍</Text>
              <TextInput
                style={styles.searchInput}
                placeholder="내 이름 · 팀명 · 조 검색 (테이블 위치 바로 찾기)"
                placeholderTextColor="#94A3B8"
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
              {searchQuery !== '' && (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#64748B' }}>✕</Text>
                </TouchableOpacity>
              )}
            </View>

            {hasTwoFloors && (
              <View style={styles.floorTabGroup}>
                <TouchableOpacity
                  style={[styles.floorTabBtn, floorViewTab === 'all' && styles.floorTabBtnOn]}
                  onPress={() => setFloorViewTab('all')}
                >
                  <Text style={[styles.floorTabTxt, floorViewTab === 'all' && styles.floorTabTxtOn]}>
                    전체 보기
                  </Text>
                </TouchableOpacity>
                {floors.map((fl) => {
                  const active = String(floorViewTab) === String(fl.floor);
                  return (
                    <TouchableOpacity
                      key={`ftab-${fl.floor}`}
                      style={[styles.floorTabBtn, active && styles.floorTabBtnOn]}
                      onPress={() => setFloorViewTab(String(fl.floor))}
                    >
                      <Text numberOfLines={1} style={[styles.floorTabTxt, active && styles.floorTabTxtOn]}>
                        {fl.name || (fl.floor === 1 ? '주경기장' : '보조구장')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>

          {/* 검색 결과 바로 안내 배너 */}
          {searchQuery.trim() !== '' && (
            <View style={styles.searchResultBanner}>
              {searchMatchesSummary.hits.length === 0 ? (
                <Text style={styles.searchResultEmpty}>
                  '{searchQuery.trim()}' — 현재 테이블에 배정된 경기가 없습니다. (상단 대기 목록 확인)
                </Text>
              ) : (
                searchMatchesSummary.hits.slice(0, 4).map((h, idx) => (
                  <Text key={`hit-${idx}`} style={styles.searchResultHit}>
                    📍 <Text style={{ fontWeight: '800' }}>{h.where}</Text> · {h.stateLabel} ({h.matchText})
                  </Text>
                ))
              )}
            </View>
          )}

          {/* 3행: 운영자 전용 컨트롤 바 */}
          {canManage && (
            <View style={styles.adminBar}>
              {!layoutEditMode && (
                <>
                  <TouchableOpacity
                    disabled={saving}
                    style={styles.groupAssignOpenBtn}
                    onPress={() => {
                      setGroupAssignTab(
                        indLeagueGroups.length > 0 ? 'ind_league' : 'team_league'
                      );
                      setExpandedGroupKey(null);
                      setPickedTeamCellIds([]);
                      setShowGroupAssignModal(true);
                    }}
                  >
                    <Text style={styles.groupAssignOpenTxt}>📌 조별 테이블 배정</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    disabled={saving}
                    style={styles.autoFillBtn}
                    onPress={handleAutoFillAllIdle}
                  >
                    <Text style={styles.autoFillTxt}>⚡ 빈 테이블 자동 배정</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    disabled={saving}
                    style={styles.clearAllTablesBtn}
                    onPress={handleClearAllTables}
                  >
                    <Text style={styles.clearAllTablesTxt}>🧹 전체 테이블 비우기</Text>
                  </TouchableOpacity>

                  <TouchableOpacity style={styles.modeChipBtn} onPress={handleCycleAutoMode}>
                    <Text style={styles.modeChipTxt}>
                      ⚙️ 전환: {AUTO_MODE_LABELS[autoMode] || '완전자동'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.modeChipBtn}
                    onPress={() => setShowPriorityModal(true)}
                  >
                    <Text style={styles.modeChipTxt}>
                      🎯 우선: {PHASE_META[(boardData.phasePriority || DEFAULT_PHASE_PRIORITY)[0]]?.label}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.layoutEditBtn,
                      isLayoutEditLocked && { backgroundColor: '#F1F5F9', borderColor: '#CBD5E1', opacity: 0.78 }
                    ]}
                    onPress={handleEnterLayoutEditMode}
                  >
                    <Text
                      style={[
                        styles.layoutEditTxt,
                        isLayoutEditLocked && { color: '#64748B' }
                      ]}
                    >
                      {isLayoutEditLocked ? '🔒 구조도 편집 잠금' : '📐 구조도 편집'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.modeChipBtn}
                    onPress={() => setShowPresetModal(true)}
                  >
                    <Text style={styles.modeChipTxt}>💾 구장 프리셋</Text>
                  </TouchableOpacity>
                </>
              )}

              {layoutEditMode && (
                <>
                  <TouchableOpacity
                    disabled={saving}
                    style={[styles.layoutEditBtn, styles.layoutEditBtnOn]}
                    onPress={handleSaveLayoutEdit}
                  >
                    <Text style={[styles.layoutEditTxt, { color: '#FFFFFF' }]}>
                      {saving ? '저장 중...' : '✅ 구조 편집 완료'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    disabled={saving}
                    style={styles.layoutCancelBtn}
                    onPress={handleCancelLayoutEdit}
                  >
                    <Text style={styles.layoutCancelTxt}>✕ 편집 취소</Text>
                  </TouchableOpacity>

                  <Text style={styles.editDraftNotice}>
                    ※ 변경 사항은 [완료]를 눌러야 저장되며, [취소] 시 원래 구조도로 되돌아갑니다.
                  </Text>
                </>
              )}
            </View>
          )}

          {/* 구조도 편집 전용 보조 툴바 */}
          {canManage && layoutEditMode && (
            <View style={styles.editSubBar}>
              <View style={styles.editRowWrap}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={styles.editLabel}>보조구장(2번째 구장) 포함</Text>
                  <Switch
                    value={hasTwoFloors}
                    onValueChange={handleToggleSecondFloor}
                  />
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                  <Text style={styles.editLabel}>넘버링:</Text>
                  {[
                    { id: NUMBERING_MODES.ROW_LR, l: '가로 순차' },
                    { id: NUMBERING_MODES.COL_TB, l: '세로 순차' },
                    { id: NUMBERING_MODES.SNAKE, l: '지그재그' },
                  ].map((opt) => (
                    <TouchableOpacity
                      key={opt.id}
                      style={[
                        styles.miniEditChip,
                        displayBoard.numberingMode === opt.id && styles.miniEditChipOn,
                      ]}
                      onPress={() => handleRenumberAll(opt.id)}
                    >
                      <Text
                        style={[
                          styles.miniEditChipTxt,
                          displayBoard.numberingMode === opt.id && { color: '#FFF' },
                        ]}
                      >
                        {opt.l}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={[styles.editRowWrap, { marginTop: 6 }]}>
                <Text style={styles.editLabel}>칸 탭 동작:</Text>
                {[
                  { id: 'cycle', l: '순환 전환' },
                  { id: CELL_TYPES.TABLE, l: '🏓 탁구대' },
                  { id: CELL_TYPES.AISLE, l: '⬜ 통로' },
                  { id: CELL_TYPES.HQ, l: '🏛️ 본부석' },
                  { id: CELL_TYPES.ENTRANCE, l: '🚪 출입구' },
                ].map((b) => (
                  <TouchableOpacity
                    key={b.id}
                    style={[styles.miniEditChip, editBrush === b.id && styles.miniEditChipOn]}
                    onPress={() => setEditBrush(b.id)}
                  >
                    <Text style={[styles.miniEditChipTxt, editBrush === b.id && { color: '#FFF' }]}>
                      {b.l}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}
        </View>
      )}

      {/* ========================================================= */}
      {/* 메인 경기장 테이블 구조도 캔버스 */}
      {/* ========================================================= */}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.boardCanvas,
          useSideBySide && { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
        ]}
      >
        {visibleFloors.map((fl) => renderFloorGrid(fl, useSideBySide))}
      </ScrollView>

      {/* ========================================================= */}
      {/* 하단 범례 바 */}
      {/* ========================================================= */}
      <View style={[styles.legendBar, isDarkBoard && styles.legendBarDark]}>
        <Text style={[styles.legendItem, isDarkBoard && { color: '#FDBA74' }]}>🟧 호출 중</Text>
        <Text style={[styles.legendItem, { color: isDarkBoard ? '#2DD4BF' : '#0D9488' }]}>■ 개인 예선</Text>
        <Text style={[styles.legendItem, { color: isDarkBoard ? '#60A5FA' : '#2563EB' }]}>■ 개인 본선</Text>
        <Text style={[styles.legendItem, { color: isDarkBoard ? '#C084FC' : '#7C3AED' }]}>■ 단체 예선</Text>
        <Text style={[styles.legendItem, { color: isDarkBoard ? '#F87171' : '#DC2626' }]}>■ 단체 본선</Text>
        <Text style={[styles.legendHint, isDarkBoard && { color: '#94A3B8' }]}>
          {canStartMatch
            ? '※ 호출 중 테이블의 [▶ 경기 시작] 1클릭 · 결과 저장 시 다음 경기 자동 호출'
            : '※ 실시간 테이블 현황 및 다음 예정 경기 안내'}
        </Text>
      </View>

      {/* ========================================================= */}
      {/* 모달 1: 테이블 상세 관리 · 경기 배정 · 대기열 관리 */}
      {/* ========================================================= */}
      {selectedCellObj && (
        <Modal
          visible={true}
          transparent
          animationType="slide"
          onRequestClose={() => setSelectedCellInfo(null)}
        >
          <View style={styles.modalBg}>
            <View style={[styles.modalCard, { maxWidth: 680 }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle}>
                    🏓 {selectedCellObj.floorObj.name} · {selectedCellObj.cell.label || `${selectedCellObj.cell.tableNo}번`}
                  </Text>
                  <Text style={styles.modalSub}>
                    상태: {TABLE_STATUS_META[selectedCellObj.cell.status]?.label || '대기'}
                    {selectedCellObj.cell.pairedTableLabel
                      ? ` · 🤝 2면 동시연동 (${selectedCellObj.cell.pairedTableLabel})`
                      : ''}
                    {selectedCellObj.cell.zoneTag
                      ? ` · 전담: ${PHASE_META[selectedCellObj.cell.zoneTag]?.label || selectedCellObj.cell.zoneTag}`
                      : ''}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {canManage && (
                    <TouchableOpacity
                      style={styles.miniEditChip}
                      onPress={() => setShowTableMetaEdit((v) => !v)}
                    >
                      <Text style={styles.miniEditChipTxt}>
                        {showTableMetaEdit ? '설정 닫기' : '⚙️ 테이블 설정'}
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={() => setSelectedCellInfo(null)}>
                    <Text style={{ fontSize: 18, fontWeight: '800', color: '#64748B' }}>✕</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <ScrollView style={{ maxHeight: 520 }} keyboardShouldPersistTaps="handled">
                {/* 테이블 개별 번호/별칭/전담 구역 설정 */}
                {canManage && showTableMetaEdit && (
                  <View style={styles.metaEditBox}>
                    <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLbl}>테이블 번호</Text>
                        <TextInput
                          style={styles.textInput}
                          value={draftTableNo}
                          onChangeText={setDraftTableNo}
                          placeholder="예: 1, A-1"
                        />
                      </View>
                      <View style={{ flex: 1.5 }}>
                        <Text style={styles.fieldLbl}>표시 별칭</Text>
                        <TextInput
                          style={styles.textInput}
                          value={draftTableLabel}
                          onChangeText={setDraftTableLabel}
                          placeholder="예: 1번 테이블, 결승 코트"
                        />
                      </View>
                    </View>
                    <Text style={styles.fieldLbl}>전담 종목 지정 (자동 배정 시 우선 배정)</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginBottom: 10 }}>
                      {[
                        { k: '', l: '전체 허용' },
                        { k: 'ind_league', l: '개인 예선' },
                        { k: 'ind_knockout', l: '개인 본선' },
                        { k: 'team_league', l: '단체 예선' },
                        { k: 'team_knockout', l: '단체 본선' },
                      ].map((z) => (
                        <TouchableOpacity
                          key={`z-${z.k}`}
                          style={[styles.miniEditChip, draftZoneTag === z.k && styles.miniEditChipOn]}
                          onPress={() => setDraftZoneTag(z.k)}
                        >
                          <Text style={[styles.miniEditChipTxt, draftZoneTag === z.k && { color: '#FFF' }]}>
                            {z.l}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity style={styles.primarySmallBtn} onPress={handleSaveTableMeta}>
                        <Text style={styles.primarySmallTxt}>테이블 설정 저장</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.dangerSmallBtn, { flex: 1 }]}
                        onPress={() =>
                          handleToggleTableDisabled(selectedCellObj.floorObj.floor, selectedCellObj.cell)
                        }
                      >
                        <Text style={styles.dangerSmallTxt}>
                          {selectedCellObj.cell.status === TABLE_STATUS.DISABLED
                            ? '사용 재개'
                            : '테이블 사용 중지'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                {/* 1) 현재 배정 경기 제어 */}
                <View style={styles.modalSection}>
                  <Text style={styles.modalSecTitle}>현재 배정 경기</Text>
                  {selectedCellObj.cell.currentMatch ? (
                    <View style={styles.currentMatchBox}>
                      <Text style={styles.curMatchPhase}>
                        [{PHASE_META[selectedCellObj.cell.currentMatch.phase]?.fullLabel}] ·{' '}
                        {selectedCellObj.cell.currentMatch.divisionName} ·{' '}
                        {selectedCellObj.cell.currentMatch.groupName}
                      </Text>
                      <Text style={styles.curMatchVs}>
                        {selectedCellObj.cell.currentMatch.sideA}  VS  {selectedCellObj.cell.currentMatch.sideB}
                      </Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                        {selectedCellObj.cell.status === TABLE_STATUS.CALLING && (
                          <>
                            <TouchableOpacity
                              style={[styles.primarySmallBtn, { backgroundColor: '#EA580C' }]}
                              onPress={() =>
                                handleOneClickStartMatch(
                                  selectedCellObj.floorObj.floor,
                                  selectedCellObj.cell.cellId
                                )
                              }
                            >
                              <Text style={styles.primarySmallTxt}>▶ 경기 시작 (1클릭)</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.primarySmallBtn, { backgroundColor: '#D97706' }]}
                              onPress={() =>
                                handleRecallTable(
                                  selectedCellObj.floorObj.floor,
                                  selectedCellObj.cell.cellId
                                )
                              }
                            >
                              <Text style={styles.primarySmallTxt}>📢 음성 재호출</Text>
                            </TouchableOpacity>
                          </>
                        )}
                        <TouchableOpacity
                          style={[styles.primarySmallBtn, { backgroundColor: '#7C3AED' }]}
                          onPress={() =>
                            handleRecallTable(
                              selectedCellObj.floorObj.floor,
                              selectedCellObj.cell.cellId,
                              'hq'
                            )
                          }
                        >
                          <Text style={styles.primarySmallTxt}>🏛️ 본부석 호출</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.primarySmallBtn, { backgroundColor: '#059669' }]}
                          onPress={() =>
                            handleManualFinishAndNext(
                              selectedCellObj.floorObj.floor,
                              selectedCellObj.cell.cellId
                            )
                          }
                        >
                          <Text style={styles.primarySmallTxt}>✅ 경기 종료 · 다음 호출</Text>
                        </TouchableOpacity>
                        {canManage && (
                          <TouchableOpacity
                            style={styles.graySmallBtn}
                            onPress={() =>
                              handleClearTable(
                                selectedCellObj.floorObj.floor,
                                selectedCellObj.cell.cellId
                              )
                            }
                          >
                            <Text style={styles.graySmallTxt}>테이블 비우기</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  ) : (
                    <Text style={styles.emptySmallTxt}>
                      현재 배정된 경기가 없습니다. 아래 목록에서 경기를 선택해 배정하세요.
                    </Text>
                  )}

                  {/* 오입력 복구 안전장치 */}
                  {canManage && selectedCellObj.cell.lastFinishedMatch && (
                    <TouchableOpacity
                      style={styles.undoBar}
                      onPress={() =>
                        handleUndoLastFinished(
                          selectedCellObj.floorObj.floor,
                          selectedCellObj.cell.cellId
                        )
                      }
                    >
                      <Text style={styles.undoBarTxt}>
                        ↩ 직전 종료 경기 복구: {selectedCellObj.cell.lastFinishedMatch.sideA} vs{' '}
                        {selectedCellObj.cell.lastFinishedMatch.sideB}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {/* 2) 이 테이블 전용 대기열 (Queue) */}
                <View style={styles.modalSection}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.modalSecTitle}>
                      이 테이블 다음 순서 ({(selectedCellObj.cell.queue || []).length}경기)
                    </Text>
                    {canManage && enqueueableGroups.length > 0 && (
                      <TouchableOpacity
                        style={styles.groupReserveBtn}
                        onPress={() => setShowGroupEnqueueBox((v) => !v)}
                      >
                        <Text style={styles.groupReserveTxt}>
                          {showGroupEnqueueBox ? '▲ 닫기' : '+ 조 전체 일괄 예약'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {canManage && showGroupEnqueueBox && (
                    <View style={styles.groupReserveList}>
                      <Text style={{ fontSize: 11.5, color: '#475569', marginBottom: 6 }}>
                        조를 선택하면 해당 조의 남은 예선 경기가 이 테이블에 순서대로 일괄 배정됩니다.
                      </Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {enqueueableGroups.map((g) => (
                          <TouchableOpacity
                            key={g.key}
                            style={styles.groupChipBtn}
                            onPress={() =>
                              handleEnqueueGroupToTable(
                                selectedCellObj.floorObj.floor,
                                selectedCellObj.cell.cellId,
                                g.matches
                              )
                            }
                          >
                            <Text style={styles.groupChipTxt}>
                              [{PHASE_META[g.phase]?.label}] {g.divisionName} {g.groupName} ({g.matches.length}경기)
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>
                  )}

                  {(selectedCellObj.cell.queue || []).length === 0 ? (
                    <Text style={styles.emptySmallTxt}>
                      예약된 다음 경기가 없습니다. (완전자동 모드에서는 공용 대기열에서 자동 승격됩니다.)
                    </Text>
                  ) : (
                    (selectedCellObj.cell.queue || []).map((qm, qIdx) => (
                      <View key={`${qm.matchKey}-${qIdx}`} style={styles.queueRow}>
                        <Text style={styles.queueIdx}>{qIdx + 1}.</Text>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.queueTitle} numberOfLines={1}>
                            {qm.sideA} vs {qm.sideB}
                          </Text>
                          <Text style={styles.queueMeta}>
                            {PHASE_META[qm.phase]?.label} · {qm.divisionName} {qm.groupName}
                          </Text>
                        </View>
                        {canManage && (
                          <View style={{ flexDirection: 'row', gap: 4 }}>
                            <TouchableOpacity
                              style={styles.qCtrlBtn}
                              onPress={() =>
                                handleUpdateTableQueue(
                                  selectedCellObj.floorObj.floor,
                                  selectedCellObj.cell.cellId,
                                  'up',
                                  qIdx
                                )
                              }
                            >
                              <Text style={styles.qCtrlTxt}>▲</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.qCtrlBtn}
                              onPress={() =>
                                handleUpdateTableQueue(
                                  selectedCellObj.floorObj.floor,
                                  selectedCellObj.cell.cellId,
                                  'down',
                                  qIdx
                                )
                              }
                            >
                              <Text style={styles.qCtrlTxt}>▼</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.qCtrlBtn, { backgroundColor: '#FEE2E2' }]}
                              onPress={() =>
                                handleUpdateTableQueue(
                                  selectedCellObj.floorObj.floor,
                                  selectedCellObj.cell.cellId,
                                  'remove',
                                  qIdx
                                )
                              }
                            >
                              <Text style={[styles.qCtrlTxt, { color: '#DC2626' }]}>✕</Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    ))
                  )}
                </View>

                {/* 3) 미배정 경기 선택 및 배정 (운영자 전용) */}
                {canManage && selectedCellObj.cell.status !== TABLE_STATUS.DISABLED && (
                  <View style={styles.modalSection}>
                    <Text style={styles.modalSecTitle}>
                      미배정 대기 경기 ({modalFilteredMatches.length}건)
                    </Text>

                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>
                      {[
                        { k: 'all', l: '전체' },
                        { k: 'ind_league', l: '개인 예선' },
                        { k: 'ind_knockout', l: '개인 본선' },
                        { k: 'team_league', l: '단체 예선' },
                        { k: 'team_knockout', l: '단체 본선' },
                      ].map((pf) => (
                        <TouchableOpacity
                          key={`pf-${pf.k}`}
                          style={[
                            styles.miniEditChip,
                            assignPhaseFilter === pf.k && styles.miniEditChipOn,
                          ]}
                          onPress={() => setAssignPhaseFilter(pf.k)}
                        >
                          <Text
                            style={[
                              styles.miniEditChipTxt,
                              assignPhaseFilter === pf.k && { color: '#FFF' },
                            ]}
                          >
                            {pf.l}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>

                    <TextInput
                      style={[styles.textInput, { marginBottom: 8 }]}
                      placeholder="선수명 · 팀명 · 조 이름으로 필터..."
                      value={assignSearch}
                      onChangeText={setAssignSearch}
                    />

                    {modalFilteredMatches.length === 0 ? (
                      <Text style={styles.emptySmallTxt}>배정 가능한 대기 경기가 없습니다.</Text>
                    ) : (
                      modalFilteredMatches.slice(0, 40).map((m) => {
                        const conflict = hasPlayerConflict(m, busyPlayerSet);
                        const pm = PHASE_META[m.phase] || PHASE_META.ind_league;
                        return (
                          <View
                            key={m.matchKey}
                            style={[styles.candRow, conflict && styles.candRowConflict]}
                          >
                            <View style={{ flex: 1, paddingRight: 8 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                                <Text style={[styles.candPhase, { color: pm.color }]}>
                                  [{pm.label}] {m.divisionName} · {m.groupName}
                                </Text>
                                {conflict && (
                                  <Text style={styles.conflictBadge}>⚠️ 타 테이블 진행 중</Text>
                                )}
                              </View>
                              <Text style={styles.candVs} numberOfLines={1}>
                                {m.sideA} vs {m.sideB}
                              </Text>
                            </View>
                            <View style={{ flexDirection: 'row', gap: 5 }}>
                              <TouchableOpacity
                                style={styles.assignNowBtn}
                                onPress={() =>
                                  handleAssignMatchToTable(
                                    selectedCellObj.floorObj.floor,
                                    selectedCellObj.cell.cellId,
                                    m,
                                    'now'
                                  )
                                }
                              >
                                <Text style={styles.assignNowTxt}>즉시배정</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={styles.assignQueueBtn}
                                onPress={() =>
                                  handleAssignMatchToTable(
                                    selectedCellObj.floorObj.floor,
                                    selectedCellObj.cell.cellId,
                                    m,
                                    'queue'
                                  )
                                }
                              >
                                <Text style={styles.assignQueueTxt}>+대기열</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        );
                      })
                    )}
                  </View>
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* 모달 2: 진행 단계 우선순위 선택 */}
      {/* ========================================================= */}
      {showPriorityModal && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setShowPriorityModal(false)}
        >
          <View style={styles.modalBg}>
            <View style={[styles.modalCard, { maxWidth: 460 }]}>
              <Text style={styles.modalTitle}>🎯 자동 배정 종목·단계 우선순위</Text>
              <Text style={[styles.modalSub, { marginBottom: 12 }]}>
                예선 리그 종료 후 본선 토너먼트, 개인전 종료 후 단체전으로 전환할 때 원클릭으로 순서를 바꿀 수 있습니다.
              </Text>
              {PRIORITY_PRESETS.map((p) => {
                const isCur =
                  JSON.stringify(boardData.phasePriority || DEFAULT_PHASE_PRIORITY) ===
                  JSON.stringify(p.order);
                return (
                  <TouchableOpacity
                    key={p.id}
                    style={[styles.priorityOpt, isCur && styles.priorityOptOn]}
                    onPress={() => handleSelectPriorityPreset(p.order)}
                  >
                    <Text style={[styles.priorityOptTxt, isCur && { color: '#1D4ED8' }]}>
                      {isCur ? '✓ ' : ''}{p.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity
                style={[styles.graySmallBtn, { marginTop: 10, paddingVertical: 11 }]}
                onPress={() => setShowPriorityModal(false)}
              >
                <Text style={styles.graySmallTxt}>닫기</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* 모달 3: 구장 프리셋 저장 / 불러오기 */}
      {/* ========================================================= */}
      {showPresetModal && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setShowPresetModal(false)}
        >
          <View style={styles.modalBg}>
            <View style={[styles.modalCard, { maxWidth: 480 }]}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>💾 체육관 구장 구조도 프리셋</Text>
                <TouchableOpacity onPress={() => setShowPresetModal(false)}>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: '#64748B' }}>✕</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.fieldLbl}>현재 구조도를 프리셋으로 저장</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
                <TextInput
                  style={[styles.textInput, { flex: 1 }]}
                  placeholder="예: 해오름 탁구장 (16대)"
                  value={newPresetName}
                  onChangeText={setNewPresetName}
                />
                <TouchableOpacity style={styles.primarySmallBtn} onPress={handleSavePreset}>
                  <Text style={styles.primarySmallTxt}>저장</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.fieldLbl}>저장된 구장 프리셋 ({venuePresets.length}개)</Text>
              <ScrollView style={{ maxHeight: 240 }}>
                {venuePresets.length === 0 ? (
                  <Text style={styles.emptySmallTxt}>저장된 프리셋이 없습니다.</Text>
                ) : (
                  venuePresets.map((p) => {
                    const cnt = (p.floors || []).reduce(
                      (acc, fl) =>
                        acc + (fl.cells || []).filter((c) => c.type === CELL_TYPES.TABLE).length,
                      0
                    );
                    return (
                      <TouchableOpacity
                        key={p.id}
                        style={styles.presetItemRow}
                        onPress={() => handleLoadPreset(p)}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.queueTitle}>{p.name}</Text>
                          <Text style={styles.queueMeta}>
                            {p.hasSecondFloor
                              ? `2개 구장 (${(p.floors || []).map((f) => f.name).filter(Boolean).join(' · ') || '주·보조구장'})`
                              : `단일 구장 (${p.floors?.[0]?.name || '주경기장'})`}{' '}
                            · 탁구대 {cnt}대
                          </Text>
                        </View>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#2563EB' }}>적용 →</Text>
                      </TouchableOpacity>
                    );
                  })
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* 모달 5: 조별 테이블 배정 (개인전 1조=1테이블 / 단체전 1조=2테이블) */}
      {/* ========================================================= */}
      {showGroupAssignModal && canManage && (
        <Modal
          visible={true}
          transparent
          animationType="slide"
          onRequestClose={() => setShowGroupAssignModal(false)}
        >
          <View style={styles.modalBg}>
            <View style={[styles.modalCard, { maxWidth: 720 }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle}>📌 조별 테이블 배정</Text>
                  <Text style={styles.modalSub}>
                    개인전은 1조당 1개 테이블, 단체전은 1조당 2개 테이블(팀 대 팀 동시 진행)로 지정할 수 있습니다.
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setShowGroupAssignModal(false)}>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: '#64748B' }}>✕</Text>
                </TouchableOpacity>
              </View>

              {/* 개인전 / 단체전 전환 탭 */}
              <View style={styles.groupAssignTabBar}>
                <TouchableOpacity
                  style={[
                    styles.groupAssignTabBtn,
                    groupAssignTab === 'ind_league' && styles.groupAssignTabBtnInd,
                  ]}
                  onPress={() => {
                    setGroupAssignTab('ind_league');
                    setExpandedGroupKey(null);
                    setPickedTeamCellIds([]);
                  }}
                >
                  <Text
                    style={[
                      styles.groupAssignTabTxt,
                      groupAssignTab === 'ind_league' && styles.groupAssignTabTxtOn,
                    ]}
                  >
                    🏓 개인전 조별 (1조 → 1면 · {indLeagueGroups.length}조)
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.groupAssignTabBtn,
                    groupAssignTab === 'team_league' && styles.groupAssignTabBtnTeam,
                  ]}
                  onPress={() => {
                    setGroupAssignTab('team_league');
                    setExpandedGroupKey(null);
                    setPickedTeamCellIds([]);
                  }}
                >
                  <Text
                    style={[
                      styles.groupAssignTabTxt,
                      groupAssignTab === 'team_league' && styles.groupAssignTabTxtOn,
                    ]}
                  >
                    🤝 단체전 조별 (1조 → 2면 · {teamLeagueGroups.length}조)
                  </Text>
                </TouchableOpacity>
              </View>

              {/* 탭별 원클릭 자동 배정 바 */}
              <View style={styles.groupAssignAutoBar}>
                <Text style={styles.groupAssignAutoHint}>
                  {groupAssignTab === 'ind_league'
                    ? '빈 테이블에 미배정 개인전 조를 1조→1번, 2조→2번 순으로 자동 지정합니다.'
                    : '빈 테이블 2면씩 짝지어(1·2번, 3·4번...) 미배정 단체전 조를 자동 지정합니다.'}
                </Text>
                <TouchableOpacity
                  disabled={saving}
                  style={[
                    styles.groupAssignAutoBtn,
                    groupAssignTab === 'team_league' && { backgroundColor: '#7C3AED' },
                  ]}
                  onPress={() =>
                    handleAutoAssignGroups(
                      groupAssignTab,
                      groupAssignTab === 'team_league' ? 2 : 1
                    )
                  }
                >
                  <Text style={styles.groupAssignAutoBtnTxt}>
                    {groupAssignTab === 'ind_league'
                      ? '⚡ 개인전 조 일괄 1면 배정'
                      : '⚡ 단체전 조 일괄 2면 배정'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* 조 목록 및 인라인 테이블 피커 */}
              <ScrollView style={{ maxHeight: 440 }} keyboardShouldPersistTaps="handled">
                {(() => {
                  const targetGroups =
                    groupAssignTab === 'ind_league' ? indLeagueGroups : teamLeagueGroups;
                  if (targetGroups.length === 0) {
                    return (
                      <Text style={[styles.emptySmallTxt, { textAlign: 'center', paddingVertical: 24 }]}>
                        {groupAssignTab === 'ind_league'
                          ? '생성된 개인전 예선 리그 경기가 없습니다. 먼저 [대회보기]에서 조 대진표를 생성해 주세요.'
                          : '생성된 단체전 예선 리그 경기가 없습니다. 먼저 [구조화·매칭]에서 단체전 조편성을 확정해 주세요.'}
                      </Text>
                    );
                  }

                  return targetGroups.map((g) => {
                    const isExpanded = expandedGroupKey === g.groupKey;
                    const assignedSample = (g.remainingMatches || [])
                      .map((m) => currentTableLookup[m.matchKey])
                      .find(Boolean);
                    const assignedLabel = assignedSample
                      ? formatTableBadgeText(assignedSample, hasTwoFloors, {
                          includeQueue: false,
                          forPrint: false,
                        })
                      : '';
                    const isAllDone = g.remainingCount === 0;

                    return (
                      <View
                        key={g.groupKey}
                        style={[
                          styles.groupAssignCard,
                          isExpanded && styles.groupAssignCardOpen,
                          isAllDone && { opacity: 0.6 },
                        ]}
                      >
                        <TouchableOpacity
                          disabled={isAllDone}
                          style={styles.groupAssignCardHead}
                          onPress={() => {
                            if (isExpanded) {
                              setExpandedGroupKey(null);
                              setPickedTeamCellIds([]);
                            } else {
                              setExpandedGroupKey(g.groupKey);
                              setPickedTeamCellIds(assignedSample?.cellIds || []);
                            }
                          }}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={styles.groupAssignName}>
                              {g.divisionName ? `${g.divisionName} · ` : ''}
                              {g.groupName}
                            </Text>
                            <Text style={styles.groupAssignMeta}>
                              {isAllDone
                                ? `전 경기 완료 (${g.totalCount}/${g.totalCount})`
                                : `남은 ${g.remainingCount}경기 / 전체 ${g.totalCount}경기`}
                            </Text>
                          </View>

                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            {Boolean(assignedLabel) ? (
                              <View
                                style={[
                                  styles.assignedTableBadge,
                                  groupAssignTab === 'team_league' && {
                                    backgroundColor: '#F3E8FF',
                                    borderColor: '#C4B5FD',
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.assignedTableBadgeTxt,
                                    groupAssignTab === 'team_league' && { color: '#6D28D9' },
                                  ]}
                                >
                                  {groupAssignTab === 'team_league' ? '🤝' : '🏓'} {assignedLabel}
                                </Text>
                              </View>
                            ) : (
                              <Text style={styles.unassignedTagTxt}>미지정</Text>
                            )}
                            {!isAllDone && (
                              <Text style={{ fontSize: 12, fontWeight: '800', color: '#2563EB' }}>
                                {isExpanded ? '▲' : '지정 ▼'}
                              </Text>
                            )}
                          </View>
                        </TouchableOpacity>

                        {/* 펼쳐진 테이블 선택 영역 */}
                        {isExpanded && !isAllDone && (
                          <View style={styles.groupAssignPickerBody}>
                            {groupAssignTab === 'ind_league' ? (
                              <>
                                <Text style={styles.fieldLbl}>
                                  이 조가 사용할 테이블 1개를 선택하세요 (녹색 테두리 = 빈 테이블)
                                </Text>
                                <View style={styles.tablePickerWrap}>
                                  {activeTablesFlat.map((tbl) => {
                                    const isIdle =
                                      tbl.status === TABLE_STATUS.IDLE && !tbl.currentMatch;
                                    const isCur = assignedSample?.cellIds?.includes(tbl.cellId);
                                    return (
                                      <TouchableOpacity
                                        key={`ind-pick-${tbl.cellId}`}
                                        style={[
                                          styles.tblPickChip,
                                          isIdle && styles.tblPickChipIdle,
                                          isCur && styles.tblPickChipSelectedInd,
                                        ]}
                                        onPress={() => handleAssignGroupToTables(g, [tbl.cellId])}
                                      >
                                        <Text
                                          style={[
                                            styles.tblPickTxt,
                                            isCur && { color: '#FFFFFF' },
                                          ]}
                                        >
                                          {hasTwoFloors && tbl.floorName ? `${tbl.floorName} ` : ''}
                                          {tbl.label || `${tbl.tableNo}번`}
                                          {isIdle ? '' : isCur ? ' ✓' : ' (사용중)'}
                                        </Text>
                                      </TouchableOpacity>
                                    );
                                  })}
                                </View>
                                {Boolean(assignedLabel) && (
                                  <TouchableOpacity
                                    style={[styles.dangerSmallBtn, { marginTop: 8, alignSelf: 'flex-start' }]}
                                    onPress={() => handleUnassignGroup(g)}
                                  >
                                    <Text style={styles.dangerSmallTxt}>배정 해제</Text>
                                  </TouchableOpacity>
                                )}
                              </>
                            ) : (
                              <>
                                {/* 단체전: 빠른 2면 인접 짝 선택 */}
                                {adjacentTablePairs.length > 0 && (
                                  <View style={{ marginBottom: 10 }}>
                                    <Text style={styles.fieldLbl}>
                                      빠른 2면 짝 선택 (원클릭 즉시 배정 · 녹색 = 2면 모두 비어있음)
                                    </Text>
                                    <View style={styles.tablePickerWrap}>
                                      {adjacentTablePairs.map((pair) => (
                                        <TouchableOpacity
                                          key={pair.key}
                                          style={[
                                            styles.tblPickChip,
                                            pair.bothIdle && styles.tblPickChipIdle,
                                            { borderColor: pair.bothIdle ? '#7C3AED' : '#CBD5E1' },
                                          ]}
                                          onPress={() =>
                                            handleAssignGroupToTables(g, pair.cellIds)
                                          }
                                        >
                                          <Text
                                            style={[
                                              styles.tblPickTxt,
                                              pair.bothIdle && { color: '#6D28D9' },
                                            ]}
                                          >
                                            🤝 {pair.label}
                                            {pair.bothIdle ? '' : ' (사용중)'}
                                          </Text>
                                        </TouchableOpacity>
                                      ))}
                                    </View>
                                  </View>
                                )}

                                {/* 단체전: 자유 2개 테이블 직접 선택 */}
                                <Text style={styles.fieldLbl}>
                                  또는 원하는 테이블 2개 직접 선택 ({pickedTeamCellIds.length}/2 선택됨)
                                </Text>
                                <View style={styles.tablePickerWrap}>
                                  {activeTablesFlat.map((tbl) => {
                                    const isIdle =
                                      tbl.status === TABLE_STATUS.IDLE && !tbl.currentMatch;
                                    const isPicked = pickedTeamCellIds.includes(tbl.cellId);
                                    return (
                                      <TouchableOpacity
                                        key={`team-pick-${tbl.cellId}`}
                                        style={[
                                          styles.tblPickChip,
                                          isIdle && styles.tblPickChipIdle,
                                          isPicked && styles.tblPickChipSelectedTeam,
                                        ]}
                                        onPress={() => {
                                          setPickedTeamCellIds((prev) => {
                                            if (prev.includes(tbl.cellId)) {
                                              return prev.filter((id) => id !== tbl.cellId);
                                            }
                                            if (prev.length >= 2) {
                                              return [prev[1], tbl.cellId];
                                            }
                                            return [...prev, tbl.cellId];
                                          });
                                        }}
                                      >
                                        <Text
                                          style={[
                                            styles.tblPickTxt,
                                            isPicked && { color: '#FFFFFF' },
                                          ]}
                                        >
                                          {isPicked ? '✓ ' : ''}
                                          {hasTwoFloors && tbl.floorName ? `${tbl.floorName} ` : ''}
                                          {tbl.label || `${tbl.tableNo}번`}
                                        </Text>
                                      </TouchableOpacity>
                                    );
                                  })}
                                </View>

                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                                  <TouchableOpacity
                                    disabled={pickedTeamCellIds.length === 0}
                                    style={[
                                      styles.primarySmallBtn,
                                      { backgroundColor: '#7C3AED' },
                                      pickedTeamCellIds.length === 0 && { opacity: 0.45 },
                                    ]}
                                    onPress={() =>
                                      handleAssignGroupToTables(g, pickedTeamCellIds)
                                    }
                                  >
                                    <Text style={styles.primarySmallTxt}>
                                      {pickedTeamCellIds.length === 2
                                        ? '🤝 선택한 2개 테이블에 동시 배정'
                                        : pickedTeamCellIds.length === 1
                                        ? '🏓 선택한 1개 테이블에 단독 배정'
                                        : '테이블 2개를 선택하세요'}
                                    </Text>
                                  </TouchableOpacity>

                                  {Boolean(assignedLabel) && (
                                    <TouchableOpacity
                                      style={styles.dangerSmallBtn}
                                      onPress={() => handleUnassignGroup(g)}
                                    >
                                      <Text style={styles.dangerSmallTxt}>배정 해제</Text>
                                    </TouchableOpacity>
                                  )}
                                </View>
                              </>
                            )}
                          </View>
                        )}
                      </View>
                    );
                  });
                })()}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* 모달 6: 구장 이름 변경 (층 포함 자유 입력) */}
      {/* ========================================================= */}
      {renameHallTarget && canManage && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setRenameHallTarget(null)}
        >
          <View style={styles.modalBg}>
            <View style={[styles.modalCard, { maxWidth: 420 }]}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>✏️ 구장 이름 변경</Text>
                <TouchableOpacity onPress={() => setRenameHallTarget(null)}>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: '#64748B' }}>✕</Text>
                </TouchableOpacity>
              </View>
              <Text style={[styles.modalSub, { marginBottom: 10 }]}>
                층 구분을 포함하거나 제외하여 운영자와 참가자가 이해하기 쉬운 구장명을 자유롭게 입력하세요.
                {'\n'}(예: 주경기장, 보조구장, 1층 체육관, 본관, 신관, A구장)
              </Text>
              <TextInput
                style={[styles.textInput, { marginBottom: 14 }]}
                placeholder="구장 이름 입력"
                value={renameHallInput}
                onChangeText={setRenameHallInput}
                maxLength={24}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={handleSaveHallRename}
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity
                  style={[styles.graySmallBtn, { flex: 1, paddingVertical: 11 }]}
                  onPress={() => setRenameHallTarget(null)}
                >
                  <Text style={styles.graySmallTxt}>취소</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={saving}
                  style={[styles.primarySmallBtn, { flex: 1.5, paddingVertical: 11 }]}
                  onPress={handleSaveHallRename}
                >
                  <Text style={styles.primarySmallTxt}>
                    {saving ? '저장 중...' : '이름 저장'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* 모달 4: 전체 미배정 대기 경기 목록 (관람자·운영자 공용 확인) */}
      {/* ========================================================= */}
      {showWaitingDrawer && (
        <Modal
          visible={true}
          transparent
          animationType="slide"
          onRequestClose={() => setShowWaitingDrawer(false)}
        >
          <View style={styles.modalBg}>
            <View style={[styles.modalCard, { maxWidth: 600 }]}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>
                  📋 미배정 대기 경기 ({unassignedMatches.length}경기)
                </Text>
                <TouchableOpacity onPress={() => setShowWaitingDrawer(false)}>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: '#64748B' }}>✕</Text>
                </TouchableOpacity>
              </View>
              <Text style={[styles.modalSub, { marginBottom: 10 }]}>
                현재 우선순위 순서대로 표시됩니다. 완전자동 모드에서는 앞선 경기가 끝나면 순서대로 테이블에 호출됩니다.
              </Text>
              <ScrollView style={{ maxHeight: 420 }}>
                {unassignedMatches.length === 0 ? (
                  <Text style={styles.emptySmallTxt}>남은 미배정 경기가 없습니다.</Text>
                ) : (
                  unassignedMatches.slice(0, 80).map((m, idx) => {
                    const pm = PHASE_META[m.phase] || PHASE_META.ind_league;
                    const busy = hasPlayerConflict(m, busyPlayerSet);
                    return (
                      <View key={m.matchKey} style={styles.queueRow}>
                        <Text style={styles.queueIdx}>{idx + 1}.</Text>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.queueTitle}>
                            {m.sideA} vs {m.sideB}
                          </Text>
                          <Text style={[styles.queueMeta, { color: pm.color }]}>
                            [{pm.label}] {m.divisionName} · {m.groupName}
                            {busy ? ' · ⚠️ 선수 경기 중' : ''}
                          </Text>
                        </View>
                      </View>
                    );
                  })
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* 모달 7: 전광판 음성 호출 설정 (성별 · 호칭 · 동호회/팀원 · 속도 · 반복 · 테스트) */}
      {/* ========================================================= */}
      {showVoiceSettingsModal && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setShowVoiceSettingsModal(false)}
        >
          <View style={styles.modalBg}>
            <View style={[styles.modalCard, { maxWidth: 540 }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle}>🔊 전광판 음성 호출 설정</Text>
                  <Text style={styles.modalSub}>
                    현재 선택된 구장 탭({floorViewTab === 'all' ? '전체 구장' : (floors.find((f) => String(f.floor) === String(floorViewTab))?.name || `${floorViewTab}구장`)})의 호출을 실시간 음성 방송합니다.
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setShowVoiceSettingsModal(false)}>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: '#64748B' }}>✕</Text>
                </TouchableOpacity>
              </View>

              <ScrollView style={{ maxHeight: 490 }}>
                {/* 1. 목소리 성별 선택 (여자 / 남자 / 기본) */}
                <Text style={styles.fieldLbl}>1. 목소리 성별 선택</Text>
                <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
                  {[
                    { k: 'female', l: '👩 여자 목소리' },
                    { k: 'male', l: '👨 남자 목소리' },
                    { k: 'default', l: '🤖 기본' },
                  ].map((opt) => {
                    const active = voiceSettings.gender === opt.k && !voiceSettings.voiceURI;
                    return (
                      <TouchableOpacity
                        key={`vg-${opt.k}`}
                        style={[styles.voiceOptBtn, active && styles.voiceOptBtnOn]}
                        onPress={() => updateVoiceSetting({ gender: opt.k, voiceURI: '' })}
                      >
                        <Text style={[styles.voiceOptTxt, active && styles.voiceOptTxtOn]}>{opt.l}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {(() => {
                  const resolved = resolveKoreanVoiceAndPitch(voiceSettings);
                  return (
                    <Text style={{ fontSize: 11.5, color: '#475569', marginBottom: 10 }}>
                      적용 음성: <Text style={{ fontWeight: '800', color: '#1D4ED8' }}>{resolved.label}</Text>
                      {resolved.isPitchSimulatedMale
                        ? ' (기기에 한국어 남성 음성이 없어 저음 보정 모드로 재생됩니다)'
                        : ''}
                    </Text>
                  );
                })()}

                {/* 설치된 한국어 시스템 음성이 2개 이상이면 직접 선택 옵션도 제공 */}
                {koreanVoices.length > 1 && (
                  <View style={{ marginBottom: 12 }}>
                    <Text style={styles.fieldLbl}>설치된 한국어 음성 직접 선택 (선택 사항)</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
                      <TouchableOpacity
                        style={[styles.miniEditChip, !voiceSettings.voiceURI && styles.miniEditChipOn]}
                        onPress={() => updateVoiceSetting({ voiceURI: '' })}
                      >
                        <Text style={[styles.miniEditChipTxt, !voiceSettings.voiceURI && { color: '#FFF' }]}>
                          성별 자동 선택
                        </Text>
                      </TouchableOpacity>
                      {koreanVoices.map((kv) => {
                        const active = voiceSettings.voiceURI === kv.voiceURI;
                        return (
                          <TouchableOpacity
                            key={kv.voiceURI}
                            style={[styles.miniEditChip, active && styles.miniEditChipOn]}
                            onPress={() => updateVoiceSetting({ voiceURI: kv.voiceURI })}
                          >
                            <Text style={[styles.miniEditChipTxt, active && { color: '#FFF' }]}>
                              {kv.detectedGender === 'male' ? '👨 ' : kv.detectedGender === 'female' ? '👩 ' : ''}
                              {kv.name}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}

                {/* 2. 이름 뒤 호칭 선택 ('선수' vs '님') */}
                <Text style={styles.fieldLbl}>2. 선수 이름 뒤 호칭 선택</Text>
                <View style={{ flexDirection: 'row', gap: 6, marginBottom: 12 }}>
                  {[
                    { k: '선수', l: '🏓 ~ 선수 (예: 홍길동 선수)' },
                    { k: '님', l: '🙂 ~ 님 (예: 홍길동 님)' },
                  ].map((opt) => {
                    const active = (voiceSettings.honorific || '선수') === opt.k;
                    return (
                      <TouchableOpacity
                        key={`vh-${opt.k}`}
                        style={[styles.voiceOptBtn, active && styles.voiceOptBtnOn]}
                        onPress={() => updateVoiceSetting({ honorific: opt.k })}
                      >
                        <Text style={[styles.voiceOptTxt, active && styles.voiceOptTxtOn]}>{opt.l}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* 2-B. 호출 안내 문구 (탁구대 출전 vs 본부석 호출) */}
                <Text style={styles.fieldLbl}>3. 호출 안내 문구 (출전 위치)</Text>
                <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
                  {[
                    { k: 'table', l: '🏓 탁구대 출전' },
                    { k: 'hq', l: '🏛️ 본부석 호출' },
                    { k: 'hq_with_table', l: '🏛️ 본부석+탁구대' },
                  ].map((opt) => {
                    const active = (voiceSettings.callDestination || 'table') === opt.k;
                    return (
                      <TouchableOpacity
                        key={`vdest-${opt.k}`}
                        style={[styles.voiceOptBtn, active && styles.voiceOptBtnOn]}
                        onPress={() => updateVoiceSetting({ callDestination: opt.k })}
                      >
                        <Text style={[styles.voiceOptTxt, active && styles.voiceOptTxtOn]}>{opt.l}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* 실시간 멘트 미리보기 */}
                <View
                  style={{
                    backgroundColor: '#EFF6FF',
                    borderWidth: 1,
                    borderColor: '#BFDBFE',
                    borderRadius: 9,
                    padding: 10,
                    marginBottom: 12,
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '800', color: '#1E40AF', marginBottom: 3 }}>
                    📝 실제 방송 멘트 미리보기 (탁구대 번호: 일번·이번·삼번 자동 적용)
                  </Text>
                  <Text style={{ fontSize: 12, color: '#1E293B', lineHeight: 18 }}>
                    {buildVoiceAnnouncementText({
                      call: {
                        floor: 1,
                        floorName: floors[0]?.name || '주경기장',
                        tableLabel: '1번',
                        phase: 'ind_league',
                        groupName: '4조',
                        sideA: '홍길동(7)',
                        sideB: '이영희(8)',
                      },
                      settings: voiceSettings,
                      hasTwoFloors,
                      clubA: '해오름탁구장',
                      clubB: '푸른탁구동호회',
                    })}
                  </Text>
                </View>

                {/* 4. 호출 정보 포함 옵션 (동호회 / 단체전 선수명 / 차임벨) */}
                <Text style={styles.fieldLbl}>4. 호출 멘트 포함 정보</Text>
                <View style={styles.voiceSwitchBox}>
                  <View style={styles.voiceSwitchRow}>
                    <Text style={styles.voiceSwitchLbl}>개인전: 동호회 + 선수 이름 호출</Text>
                    <Switch
                      value={voiceSettings.includeClub !== false}
                      onValueChange={(v) => updateVoiceSetting({ includeClub: v })}
                    />
                  </View>
                  <View style={styles.voiceSwitchRow}>
                    <Text style={styles.voiceSwitchLbl}>단체전: 팀명 + 소속 선수 이름 호출</Text>
                    <Switch
                      value={voiceSettings.includeTeamMembers !== false}
                      onValueChange={(v) => updateVoiceSetting({ includeTeamMembers: v })}
                    />
                  </View>
                  <View style={[styles.voiceSwitchRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.voiceSwitchLbl}>안내 차임벨 (&quot;딩-동&quot;) 선행 송출</Text>
                    <Switch
                      value={voiceSettings.chime !== false}
                      onValueChange={(v) => updateVoiceSetting({ chime: v })}
                    />
                  </View>
                </View>

                {/* 4. 음성 속도 / 반복 / 미입장 자동 재호출 */}
                <Text style={styles.fieldLbl}>5. 음성 속도</Text>
                <View style={{ flexDirection: 'row', gap: 6, marginBottom: 12 }}>
                  {[
                    { k: 0.85, l: '천천히 (0.85x)' },
                    { k: 0.96, l: '보통 (1.0x)' },
                    { k: 1.12, l: '빠르게 (1.15x)' },
                  ].map((opt) => {
                    const active = Math.abs(Number(voiceSettings.rate || 0.96) - opt.k) < 0.05;
                    return (
                      <TouchableOpacity
                        key={`vr-${opt.k}`}
                        style={[styles.voiceOptBtn, active && styles.voiceOptBtnOn]}
                        onPress={() => updateVoiceSetting({ rate: opt.k })}
                      >
                        <Text style={[styles.voiceOptTxt, active && styles.voiceOptTxtOn]}>{opt.l}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLbl}>6. 반복 방송</Text>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {[
                        { k: 1, l: '1회' },
                        { k: 2, l: '2회 반복' },
                      ].map((opt) => {
                        const active = Number(voiceSettings.repeatCount || 1) === opt.k;
                        return (
                          <TouchableOpacity
                            key={`vrep-${opt.k}`}
                            style={[styles.voiceOptBtn, active && styles.voiceOptBtnOn]}
                            onPress={() => updateVoiceSetting({ repeatCount: opt.k })}
                          >
                            <Text style={[styles.voiceOptTxt, active && styles.voiceOptTxtOn]}>{opt.l}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLbl}>7. 미입장 자동 재호출</Text>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {[
                        { k: 0, l: '끄기' },
                        { k: 3, l: '3분 후 1회' },
                      ].map((opt) => {
                        const active = Number(voiceSettings.autoRecallMinutes || 0) === opt.k;
                        return (
                          <TouchableOpacity
                            key={`var-${opt.k}`}
                            style={[styles.voiceOptBtn, active && styles.voiceOptBtnOn]}
                            onPress={() => updateVoiceSetting({ autoRecallMinutes: opt.k })}
                          >
                            <Text style={[styles.voiceOptTxt, active && styles.voiceOptTxtOn]}>{opt.l}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                </View>

                {/* 테스트 방송 미리듣기 버튼 */}
                <Text style={styles.fieldLbl}>8. 스피커 테스트 방송 (현재 설정 즉시 미리듣기)</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                  <TouchableOpacity
                    style={[styles.primarySmallBtn, { flex: 1, backgroundColor: '#0F766E', paddingVertical: 10 }]}
                    onPress={() => {
                      unlockAudioEngine();
                      const sampleCall = {
                        id: `test_ind_${Date.now()}`,
                        floor: 1,
                        floorName: floors[0]?.name || '주경기장',
                        tableLabel: '4번',
                        phase: 'ind_league',
                        groupName: '4조',
                        sideA: '홍길동(7)',
                        sideB: '이영희(8)',
                      };
                      const txt = buildVoiceAnnouncementText({
                        call: sampleCall,
                        settings: voiceSettings,
                        hasTwoFloors,
                        clubA: '해오름탁구장',
                        clubB: '푸른탁구동호회',
                      });
                      voiceQueue.clear();
                      voiceQueue.enqueue({
                        id: sampleCall.id,
                        text: txt,
                        settings: voiceSettings,
                        banner: {
                          tableLabel: `${hasTwoFloors ? `${sampleCall.floorName} ` : ''}4번`,
                          stageText: '개인 예선 · 4조 (테스트)',
                          sideAText: voiceSettings.includeClub !== false ? '[해오름탁구장] 홍길동' : '홍길동',
                          sideBText: voiceSettings.includeClub !== false ? '[푸른탁구동호회] 이영희' : '이영희',
                          spokenText: txt,
                          isRecall: false,
                          callDestination: voiceSettings.callDestination || 'table',
                        },
                      });
                    }}
                  >
                    <Text style={styles.primarySmallTxt}>▶ 개인전 테스트</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primarySmallBtn, { flex: 1, backgroundColor: '#1E3A8A', paddingVertical: 10 }]}
                    onPress={() => {
                      unlockAudioEngine();
                      const sampleCall = {
                        id: `test_team_${Date.now()}`,
                        floor: 1,
                        floorName: floors[0]?.name || '주경기장',
                        tableLabel: '7·8번',
                        phase: 'team_league',
                        groupName: '2조',
                        sideA: '단체1팀',
                        sideB: '단체9팀',
                      };
                      const txt = buildVoiceAnnouncementText({
                        call: sampleCall,
                        settings: voiceSettings,
                        hasTwoFloors,
                        membersA: ['홍길동', '김철수', '신사임당'],
                        membersB: ['이영희', '이순신', '강감찬'],
                      });
                      voiceQueue.clear();
                      voiceQueue.enqueue({
                        id: sampleCall.id,
                        text: txt,
                        settings: voiceSettings,
                        banner: {
                          tableLabel: `${hasTwoFloors ? `${sampleCall.floorName} ` : ''}7·8번`,
                          stageText: '단체 예선 · 2조 (테스트)',
                          sideAText: '단체1팀 (홍길동·김철수·신사임당)',
                          sideBText: '단체9팀 (이영희·이순신·강감찬)',
                          spokenText: txt,
                          isRecall: false,
                          callDestination: voiceSettings.callDestination || 'table',
                        },
                      });
                    }}
                  >
                    <Text style={styles.primarySmallTxt}>▶ 단체전 테스트</Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={[styles.graySmallBtn, { paddingVertical: 11, marginTop: 4 }]}
                  onPress={() => setShowVoiceSettingsModal(false)}
                >
                  <Text style={styles.graySmallTxt}>설정 완료 · 닫기</Text>
                </TouchableOpacity>
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F1F5F9' },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },

  tickerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0F172A',
    paddingVertical: 7,
    paddingHorizontal: 12,
    gap: 10,
  },
  scoreboardHeaderBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#020617',
    borderBottomWidth: 1,
    borderColor: '#1E293B',
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  scoreboardHeaderLeft: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
    maxWidth: '100%',
  },
  scoreboardHeaderRight: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
    marginLeft: 'auto',
    flexShrink: 1,
    maxWidth: '100%',
  },
  liveBadge: {
    backgroundColor: '#14532D',
    borderWidth: 1,
    borderColor: '#22C55E',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  liveBadgeTxt: { color: '#4ADE80', fontSize: 11.5, fontWeight: '900' },
  scoreboardTitleTxt: { color: '#FFFFFF', fontSize: 18, fontWeight: '900', flexShrink: 1 },
  scoreboardMiniStats: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  sbStatChip: {
    fontSize: 12,
    fontWeight: '800',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: 'hidden',
  },
  sbFloorTabGroup: {
    flexDirection: 'row',
    backgroundColor: '#1E293B',
    padding: 3,
    borderRadius: 8,
    gap: 3,
  },
  sbFloorTabBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  sbFloorTabBtnOn: { backgroundColor: '#2563EB' },
  sbFloorTabTxt: { color: '#CBD5E1', fontSize: 12, fontWeight: '700' },
  sbFloorTabTxtOn: { color: '#FFFFFF', fontWeight: '800' },
  sbClockPill: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  sbClockTxt: { color: '#F8FAFC', fontSize: 12.5, fontWeight: '800' },
  sbActionBtn: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#475569',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  sbActionBtnTxt: { color: '#E2E8F0', fontSize: 12, fontWeight: '800' },
  sbActionBtnPrimary: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
  },
  sbActionBtnPrimaryTxt: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  tickerBarScoreboard: { paddingVertical: 10, paddingHorizontal: 16, backgroundColor: '#0F172A' },
  tickerChipScoreboard: { paddingHorizontal: 12, paddingVertical: 5 },
  gridCellWrapScoreboard: { minHeight: 146 },
  tableNoTxtScoreboard: { fontSize: 15 },
  playerLineScoreboard: { fontSize: 14 },
  liveScoreTxtScoreboard: { fontSize: 13 },
  floorPanelDark: { backgroundColor: '#111827', borderColor: '#1E293B' },
  nonTableCellDark: { backgroundColor: '#1E293B', borderColor: '#334155' },
  hqCellDark: { backgroundColor: '#1E1B4B', borderColor: '#6366F1', borderStyle: 'solid' },
  entranceCellDark: { backgroundColor: '#064E3B', borderColor: '#10B981', borderStyle: 'solid' },
  nextUpStripDark: { backgroundColor: '#0B1120', borderColor: '#334155' },
  legendBarDark: { backgroundColor: '#020617', borderColor: '#1E293B' },
  tickerLabel: { color: '#FDE047', fontSize: 12, fontWeight: '800', flexShrink: 0 },
  tickerEmpty: { color: '#94A3B8', fontSize: 12 },
  tickerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    gap: 6,
  },
  tickerTable: { color: '#FDBA74', fontSize: 12, fontWeight: '800' },
  tickerMatch: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  tickerTime: { color: '#94A3B8', fontSize: 10.5 },
  exitScoreboardBtn: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    flexShrink: 0,
  },
  exitScoreboardTxt: { color: '#FFF', fontSize: 12, fontWeight: '800' },

  topControlBox: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  statsChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', maxWidth: '100%', flexShrink: 1 },
  topActionBtnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', maxWidth: '100%', flexShrink: 1 },
  statPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  statPillTxt: { fontSize: 11.5, fontWeight: '800' },
  toolBtnSub: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  toolBtnSubTxt: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  scoreboardBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
  },
  scoreboardBtnTxt: { fontSize: 11.5, fontWeight: '800', color: '#FDE047' },

  searchAndFloorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  searchInputWrap: {
    flex: 1,
    minWidth: 210,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 9,
    paddingHorizontal: 10,
    minHeight: 36,
  },
  searchInput: { flex: 1, fontSize: 13, color: '#0F172A', paddingVertical: 5 },
  floorTabGroup: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 9,
    padding: 3,
    gap: 3,
  },
  floorTabBtn: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 7 },
  floorTabBtnOn: { backgroundColor: '#2563EB' },
  floorTabTxt: { fontSize: 12, fontWeight: '700', color: '#475569' },
  floorTabTxtOn: { color: '#FFFFFF' },

  searchResultBanner: {
    backgroundColor: '#FEFCE8',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 3,
  },
  searchResultHit: { fontSize: 12, color: '#854D0E' },
  searchResultEmpty: { fontSize: 12, color: '#64748B' },

  adminBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', maxWidth: '100%', flexShrink: 1 },
  autoFillBtn: { backgroundColor: '#2563EB', paddingHorizontal: 11, paddingVertical: 7, borderRadius: 8 },
  autoFillTxt: { color: '#FFF', fontSize: 12, fontWeight: '800' },
  clearAllTablesBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 8,
  },
  clearAllTablesTxt: { color: '#DC2626', fontSize: 12, fontWeight: '800' },
  hallDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#1E3A8A' },
  hallNameInput: {
    borderWidth: 1.5,
    borderColor: '#2563EB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    backgroundColor: '#EFF6FF',
    minWidth: 150,
  },
  hallRenameBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  hallRenameBtnTxt: { fontSize: 11, fontWeight: '700', color: '#475569' },
  modeChipBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  modeChipTxt: { color: '#1E40AF', fontSize: 11.5, fontWeight: '700' },
  layoutEditBtn: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  layoutEditBtnOn: { backgroundColor: '#059669', borderColor: '#059669' },
  layoutEditTxt: { color: '#B45309', fontSize: 11.5, fontWeight: '800' },
  layoutCancelBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
  },
  layoutCancelTxt: { color: '#DC2626', fontSize: 11.5, fontWeight: '800' },
  editDraftNotice: { fontSize: 11, color: '#B45309', fontWeight: '700' },
  groupAssignOpenBtn: {
    backgroundColor: '#0D9488',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
  },
  groupAssignOpenTxt: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  pairBadge: {
    backgroundColor: '#F3E8FF',
    borderWidth: 1,
    borderColor: '#C4B5FD',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  pairBadgeTxt: { fontSize: 9.5, fontWeight: '800', color: '#6D28D9' },
  groupAssignTabBar: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: '#F1F5F9',
    padding: 4,
    borderRadius: 10,
    marginBottom: 10,
  },
  groupAssignTabBtn: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  groupAssignTabBtnInd: { backgroundColor: '#0D9488' },
  groupAssignTabBtnTeam: { backgroundColor: '#7C3AED' },
  groupAssignTabTxt: { fontSize: 12, fontWeight: '700', color: '#475569' },
  groupAssignTabTxtOn: { color: '#FFFFFF' },
  groupAssignAutoBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  groupAssignAutoHint: { flex: 1, minWidth: 180, fontSize: 11.5, color: '#475569', fontWeight: '600' },
  groupAssignAutoBtn: {
    backgroundColor: '#0D9488',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  groupAssignAutoBtnTxt: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  groupAssignCard: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    marginBottom: 8,
    overflow: 'hidden',
  },
  groupAssignCardOpen: { borderColor: '#2563EB', backgroundColor: '#F8FAFF' },
  groupAssignCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  groupAssignName: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  groupAssignMeta: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  assignedTableBadge: {
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  assignedTableBadgeTxt: { fontSize: 11.5, fontWeight: '800', color: '#0F766E' },
  unassignedTagTxt: { fontSize: 11.5, fontWeight: '700', color: '#94A3B8' },
  groupAssignPickerBody: {
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    padding: 10,
  },
  tablePickerWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  tblPickChip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  tblPickChipIdle: { borderColor: '#22C55E', backgroundColor: '#F0FDF4' },
  tblPickChipSelectedInd: { borderColor: '#0D9488', backgroundColor: '#0D9488' },
  tblPickChipSelectedTeam: { borderColor: '#7C3AED', backgroundColor: '#7C3AED' },
  tblPickTxt: { fontSize: 12, fontWeight: '700', color: '#1E293B' },

  editSubBar: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 9,
  },
  editRowWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  editLabel: { fontSize: 12, fontWeight: '700', color: '#92400E' },
  miniEditChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  miniEditChipOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  miniEditChipTxt: { fontSize: 11.5, fontWeight: '700', color: '#334155' },

  boardCanvas: { padding: 12, paddingBottom: 32, gap: 14 },
  floorPanel: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 5,
    elevation: 1,
  },
  floorHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  floorNumPill: { backgroundColor: '#1E3A8A', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  floorNumTxt: { color: '#FFF', fontSize: 11, fontWeight: '800' },
  floorTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  floorMeta: { fontSize: 11.5, color: '#64748B', fontWeight: '600' },
  dimControl: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#F8FAFC', paddingHorizontal: 6, paddingVertical: 3, borderRadius: 7, borderWidth: 1, borderColor: '#E2E8F0' },
  dimLbl: { fontSize: 11, fontWeight: '700', color: '#475569' },
  dimBtn: { width: 22, height: 22, borderRadius: 5, backgroundColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  dimBtnTxt: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  dimVal: { fontSize: 12, fontWeight: '800', color: '#1D4ED8', minWidth: 16, textAlign: 'center' },

  gridRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  gridCellWrap: { flex: 1, minHeight: 128, borderRadius: 11, overflow: 'hidden' },
  nonTableCell: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
  },
  hqCell: { backgroundColor: '#EEF2FF', borderColor: '#818CF8', borderStyle: 'solid' },
  entranceCell: { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7', borderStyle: 'solid' },
  nonTableTxt: { fontSize: 12, fontWeight: '800', color: '#334155', textAlign: 'center' },
  editTapHint: { fontSize: 10, color: '#94A3B8', marginTop: 4 },
  editOutline: { borderStyle: 'dashed', borderColor: '#F59E0B' },

  tableCard: { justifyContent: 'space-between', elevation: 1 },
  tableColorBar: { height: 5, width: '100%' },
  tableCardHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 3,
    gap: 4,
  },
  tableNoTxt: { fontSize: 13, fontWeight: '800', color: '#0F172A', flexShrink: 1 },
  statusPill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 },
  statusPillTxt: { fontSize: 9.5, fontWeight: '800' },

  tableBodyEmpty: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 10 },
  idleHintTxt: { fontSize: 11.5, color: '#94A3B8', fontWeight: '600' },
  disabledTxt: { fontSize: 12, color: '#475569', fontWeight: '800' },
  zoneTagBadge: { marginTop: 4, fontSize: 10, fontWeight: '700', color: '#2563EB', backgroundColor: '#EFF6FF', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },

  tableBodyMatch: { flex: 1, paddingHorizontal: 8, paddingBottom: 6, justifyContent: 'space-between' },
  matchSubHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 4, marginBottom: 3 },
  matchPhaseTag: { fontSize: 10, fontWeight: '800', flexShrink: 1 },
  timerTxt: { fontSize: 10, fontWeight: '700', color: '#64748B' },
  vsBlock: { alignItems: 'center', paddingVertical: 2 },
  playerLine: { fontSize: 12, fontWeight: '800', color: '#0F172A', textAlign: 'center' },
  vsScoreRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginVertical: 2 },
  vsSmall: { fontSize: 10, fontWeight: '700', color: '#94A3B8' },
  liveScorePill: { backgroundColor: '#1E3A8A', paddingHorizontal: 7, paddingVertical: 1, borderRadius: 999 },
  liveScoreTxt: { color: '#FDE047', fontSize: 11, fontWeight: '800' },

  oneClickStartBtn: {
    marginTop: 5,
    backgroundColor: '#EA580C',
    paddingVertical: 5,
    borderRadius: 7,
    alignItems: 'center',
  },
  oneClickStartTxt: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  oneClickNextBtn: {
    marginTop: 5,
    backgroundColor: '#059669',
    paddingVertical: 5,
    borderRadius: 7,
    alignItems: 'center',
  },
  oneClickNextTxt: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },

  nextUpStrip: {
    backgroundColor: '#F1F5F9',
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  nextUpTxt: { fontSize: 10, fontWeight: '700', color: '#475569' },

  legendBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  legendItem: { fontSize: 11, fontWeight: '700', color: '#334155' },
  legendHint: { fontSize: 11, color: '#64748B', marginLeft: 'auto' },

  modalBg: { flex: 1, backgroundColor: 'rgba(15,23,42,0.58)', justifyContent: 'center', padding: 14 },
  modalCard: { backgroundColor: '#FFF', borderRadius: 16, padding: 16, width: '100%', maxHeight: '92%', alignSelf: 'center' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, borderColor: '#E2E8F0', paddingBottom: 10, marginBottom: 10 },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  modalSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  modalSection: { marginBottom: 14, paddingBottom: 12, borderBottomWidth: 1, borderColor: '#F1F5F9' },
  modalSecTitle: { fontSize: 13.5, fontWeight: '800', color: '#1E293B', marginBottom: 8 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },

  metaEditBox: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, padding: 10, marginBottom: 12 },
  fieldLbl: { fontSize: 11.5, fontWeight: '700', color: '#475569', marginBottom: 4 },
  textInput: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, fontSize: 13, backgroundColor: '#FFF', color: '#0F172A' },

  currentMatchBox: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 10, padding: 12 },
  curMatchPhase: { fontSize: 11.5, fontWeight: '700', color: '#1D4ED8', marginBottom: 4 },
  curMatchVs: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  emptySmallTxt: { fontSize: 12, color: '#94A3B8', paddingVertical: 6 },

  primarySmallBtn: { backgroundColor: '#2563EB', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  primarySmallTxt: { color: '#FFF', fontSize: 12, fontWeight: '800' },
  graySmallBtn: { backgroundColor: '#E2E8F0', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  graySmallTxt: { color: '#334155', fontSize: 12, fontWeight: '700' },
  dangerSmallBtn: { backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#FCA5A5', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  dangerSmallTxt: { color: '#DC2626', fontSize: 12, fontWeight: '800' },

  undoBar: { marginTop: 8, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FCD34D', borderRadius: 8, padding: 8 },
  undoBarTxt: { fontSize: 11.5, fontWeight: '700', color: '#B45309' },

  groupReserveBtn: { backgroundColor: '#F3E8FF', borderWidth: 1, borderColor: '#D8B4FE', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 7 },
  groupReserveTxt: { fontSize: 11.5, fontWeight: '800', color: '#7C3AED' },
  groupReserveList: { backgroundColor: '#FAF5FF', borderWidth: 1, borderColor: '#E9D5FF', borderRadius: 9, padding: 9, marginBottom: 8 },
  groupChipBtn: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#C4B5FD', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 8 },
  groupChipTxt: { fontSize: 11.5, fontWeight: '700', color: '#5B21B6' },

  queueRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7, borderBottomWidth: 1, borderColor: '#F1F5F9' },
  queueIdx: { width: 22, fontSize: 12, fontWeight: '800', color: '#2563EB' },
  queueTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  queueMeta: { fontSize: 11, color: '#64748B', marginTop: 1 },
  qCtrlBtn: { backgroundColor: '#F1F5F9', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6 },
  qCtrlTxt: { fontSize: 11, fontWeight: '800', color: '#334155' },

  candRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', marginBottom: 6 },
  candRowConflict: { borderColor: '#FDBA74', backgroundColor: '#FFF7ED' },
  candPhase: { fontSize: 11, fontWeight: '800' },
  conflictBadge: { fontSize: 10, fontWeight: '800', color: '#C2410C', backgroundColor: '#FFEDD5', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6 },
  candVs: { fontSize: 13, fontWeight: '700', color: '#0F172A', marginTop: 2 },
  assignNowBtn: { backgroundColor: '#2563EB', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 6 },
  assignNowTxt: { color: '#FFF', fontSize: 11, fontWeight: '800' },
  assignQueueBtn: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6 },
  assignQueueTxt: { color: '#1D4ED8', fontSize: 11, fontWeight: '800' },

  priorityOpt: { padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC', marginBottom: 8 },
  priorityOptOn: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  priorityOptTxt: { fontSize: 13, fontWeight: '700', color: '#334155' },

  presetItemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', marginBottom: 6 },
  teamMemberSubLine: { fontSize: 10, fontWeight: '600', color: '#475569', textAlign: 'center', marginTop: 1 },
  teamMemberSubLineScoreboard: { fontSize: 11.5, fontWeight: '700', color: '#1E40AF', marginTop: 2 },
  oneClickRecallBtn: { backgroundColor: '#FEF3C7', borderWidth: 1, borderColor: '#F59E0B', paddingVertical: 5, paddingHorizontal: 7, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  oneClickRecallTxt: { color: '#B45309', fontSize: 10.5, fontWeight: '800' },
  voiceLiveBanner: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, backgroundColor: '#EA580C', borderBottomWidth: 2, borderColor: '#FDE047', paddingVertical: 11, paddingHorizontal: 16 },
  voiceLiveBadge: { backgroundColor: '#7C2D12', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  voiceLiveBadgeTxt: { color: '#FDE047', fontSize: 12, fontWeight: '900' },
  voiceLiveTable: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' },
  voiceLiveStage: { color: '#FFEDD5', fontSize: 13.5, fontWeight: '800' },
  voiceLiveMatch: { color: '#FFFFFF', fontSize: 15, fontWeight: '900', flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  voiceOptBtn: { flex: 1, paddingVertical: 9, paddingHorizontal: 8, borderRadius: 9, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC', alignItems: 'center' },
  voiceOptBtnOn: { backgroundColor: '#1D4ED8', borderColor: '#1D4ED8' },
  voiceOptTxt: { fontSize: 12, fontWeight: '700', color: '#334155', textAlign: 'center' },
  voiceOptTxtOn: { color: '#FFFFFF', fontWeight: '800' },
  voiceSwitchBox: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingHorizontal: 12, marginBottom: 12 },
  voiceSwitchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9, borderBottomWidth: 1, borderColor: '#E2E8F0' },
  voiceSwitchLbl: { fontSize: 12.5, fontWeight: '700', color: '#1E293B', flex: 1, paddingRight: 8 },
  compactMenuBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#0F172A',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: '#1E293B',
  },
  compactMenuLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    minWidth: 0,
  },
  compactMenuTitle: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800', flexShrink: 1 },
  compactMenuStat: {
    color: '#93C5FD',
    fontSize: 11.5,
    fontWeight: '700',
    backgroundColor: 'rgba(59,130,246,0.18)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  compactMenuRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    marginLeft: 'auto',
  },
  compactFloorGroup: {
    flexDirection: 'row',
    backgroundColor: '#1E293B',
    borderRadius: 8,
    padding: 2,
    gap: 2,
  },
  compactFloorBtn: { paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6 },
  compactFloorBtnOn: { backgroundColor: '#2563EB' },
  compactFloorTxt: { color: '#CBD5E1', fontSize: 11, fontWeight: '700' },
  compactFloorTxtOn: { color: '#FFFFFF', fontWeight: '800' },
  menuCollapseBtn: {
    backgroundColor: '#E2E8F0',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  menuCollapseTxt: { color: '#1E293B', fontSize: 11.5, fontWeight: '800' },
  menuExpandBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  menuExpandTxt: { color: '#0F172A', fontSize: 11.5, fontWeight: '900' },
});
