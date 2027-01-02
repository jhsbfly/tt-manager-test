// App.js — 최상위 라우터, 권한(최고관리자·운영자·진행자·관전자), 대회 목록(최신순), 상단 4대 메뉴 및 실시간 Firestore 동기화

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  SafeAreaView,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  StatusBar,
  Platform,
  ActivityIndicator,
  useWindowDimensions
} from 'react-native';
import { auth, db, ensureAnonymousAuth } from './firebaseConfig';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  createUserWithEmailAndPassword
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  runTransaction
} from 'firebase/firestore';

import {
  SUPER_ADMIN_EMAIL,
  THEME,
  injectWebDesignStyles,
  computeDdayLabel,
  toSafeDocId,
  secondaryAuth,
  DEFAULT_CLUB_KEY,
  normalizeName,
  normalizePlayerRecord,
  splitPlayerNameAndGrade,
  formatPlayerShortName,
  extractPhoneLast4,
  getMatchScoreLockState,
  canPlayerScoreMatch,
  parseDeadlineMs,
  getRegistrationCloseState,
  sortPlayers,
  createDefaultTourneyDetails,
  sortTournamentsByLatest,
  createDefaultLeagueSessions,
  createDefaultTourneySessions,
  serializeTourneySessionsForFirestore,
  serializeRoundsForFirestore,
  deserializeTourneySessionsFromFirestore,
  translations,
  TranslationContext,
  AuthContext,
  TournamentContext,
  styles,
  showNotice,
  confirmAction,
  syncServerTimeOffset,
  getServerNowMs,
  detectInAppBrowser,
  openInExternalBrowser,
  hasDecimalGradeError,
  stripGradeSuffix
} from './appUtils';

import {
  PlayerManagerScreen,
  ManualScreen,
  LeagueScreen,
  TournamentScreen
} from './appScreens';

import {
  TournamentTopNavBar,
  TournamentFormModal,
  TournamentOverviewScreen,
  TournamentRegistrationScreen,
  TournamentBracketOverviewScreen,
  TournamentResultsScreen
} from './tournamentInfoScreens';

// v10-1 단체전 · 다중부서 고도화 모듈
import TournamentCreateEnhanced from './src/team/TournamentCreateEnhanced';
import TeamRegistrationScreen from './src/team/TournamentRegistrationScreen';
import MatchStructureScreen from './src/team/MatchStructureScreen';
import MatchAssignmentScreen from './src/team/MatchAssignmentScreen';
import MatchKnockoutSetupScreen from './src/team/MatchKnockoutSetupScreen';
import DivisionPlayRouter from './src/team/DivisionPlayRouter';
import ParticipantHomeScreen from './src/team/ParticipantHomeScreen';
import MemberRegistrationScreen from './src/team/MemberRegistrationScreen';
import TableBoardScreen from './src/team/TableBoardScreen';
import { syncPlayerGradeCorrectionAcrossTournament } from './src/team/gradeCorrectionUtils';
import {
  verifyParticipantPin,
  makeSelfProfileDocId,
  overlaySelfProfilesOnPlayers
} from './src/team/participantAuthUtils';
import PlayerProfileEditModal from './src/team/PlayerProfileEditModal';
import {
  getInitialDeepLinkLaunch,
  clearDeepLinkQueryOnWeb,
  loadNoticePrefs,
  saveNoticePrefs,
  loadSeenTournamentIds,
  saveSeenTournamentIds,
  filterVisibleNoticeTournaments
} from './src/team/tournamentNoticeUtils';
import {
  TournamentInviteShareModal,
  TournamentNoticeCenterModal
} from './src/team/TournamentNoticeModals';
import {
  initPWA,
  setPwaStateCallback,
  canTriggerInstallUI,
  triggerPwaInstall
} from './src/team/pwaUtils';
import PwaInstallModal from './src/team/PwaInstallModal';
import RoleEntryGateScreen from './src/team/RoleEntryGateScreen';

const PLAYER_SESSION_KEY = 'tt_manager_player_scorer_v1';
const NAV_SESSION_KEY = 'tt_manager_nav_session_v1';
const PLAYER_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function loadSavedPlayerSession() {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(PLAYER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.identity?.name) return null;
    if (parsed.savedAt && Date.now() - parsed.savedAt > PLAYER_SESSION_TTL_MS) {
      window.localStorage.removeItem(PLAYER_SESSION_KEY);
      return null;
    }
    return parsed.identity;
  } catch (_) {
    return null;
  }
}

function persistPlayerSession(identity) {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (!identity) {
      window.localStorage.removeItem(PLAYER_SESSION_KEY);
    } else {
      window.localStorage.setItem(PLAYER_SESSION_KEY, JSON.stringify({ identity, savedAt: Date.now() }));
    }
  } catch (_) {}
}

function loadSavedNavSession() {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(NAV_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function persistNavSession(tid, tab) {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    if (!tid) {
      window.sessionStorage.removeItem(NAV_SESSION_KEY);
    } else {
      window.sessionStorage.setItem(NAV_SESSION_KEY, JSON.stringify({ tid, tab: tab || 'overview' }));
    }
  } catch (_) {}
}
import {
  notifyTableBoardMatchFinished,
  makeLegacyIndLeagueMatchKey,
  buildTableLookupMap
} from './src/team/tableBoardUtils';

function getInitialScoreboardLaunch() {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.location) {
    return { isStandalone: false, tournamentId: null, initialFloor: 'all' };
  }
  try {
    const params = new URLSearchParams(window.location.search || '');
    const flag = params.get('scoreboard');
    const tid = (params.get('tid') || '').trim();
    const floor = (params.get('floor') || 'all').trim() || 'all';
    if ((flag === '1' || flag === 'true') && tid) {
      return { isStandalone: true, tournamentId: tid, initialFloor: floor };
    }
  } catch (_) {}
  return { isStandalone: false, tournamentId: null, initialFloor: 'all' };
}

export default function App() {
  const { width: windowWidth } = useWindowDimensions();
  const isLobbyWide = windowWidth >= 768;

  // 웹 글로벌 폰트(Pretendard) · 숫자 정렬(tabular-nums) · 서버 시각 오프셋 1회 동기화
  const inAppInfo = useMemo(() => detectInAppBrowser(), []);
  const [inAppBannerDismissed, setInAppBannerDismissed] = useState(false);

  // v14.4 PWA 홈 화면 앱 설치 상태 & 수동 안내 모달
  const [canShowPwaInstall, setCanShowPwaInstall] = useState(() => canTriggerInstallUI());
  const [pwaGuideModalVisible, setPwaGuideModalVisible] = useState(false);

  useEffect(() => {
    injectWebDesignStyles();
    syncServerTimeOffset();
  }, []);

// 1. 다국어 설정
  const [lang, setLang] = useState('ko');
  const t = useCallback(
    (key, params) => {
      let str = translations[lang]?.[key] || translations.ko[key] || key;
      if (params && typeof params === 'object') {
        Object.entries(params).forEach(([k, v]) => {
          str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
        });
      }
      return str;
    },
    [lang]
  );

  // 2. 사용자 인증 및 등급(superAdmin | admin | scorer | spectator) + 선수 간편 진행자(PIN)
  const [currentUser, setCurrentUser] = useState(null);
  const [userRole, setUserRole] = useState('spectator');
  const [userProfileName, setUserProfileName] = useState('');
  const [userRequestStatus, setUserRequestStatus] = useState(''); // '' | 'pending' | 'approved' | 'rejected'
  const [userRequestedRole, setUserRequestedRole] = useState(''); // '' | 'admin' | 'scorer'
  // v15.0 참가선수 PIN 세션 영속화 (새로고침 시 재로그인 방지)
  const initialSavedPlayer = useMemo(() => loadSavedPlayerSession(), []);
  const initialSavedNav = useMemo(() => loadSavedNavSession(), []);
  const [playerScorer, setPlayerScorerState] = useState(() => initialSavedPlayer);
  const setPlayerScorer = useCallback((nextVal) => {
    setPlayerScorerState((prev) => {
      const resolved = typeof nextVal === 'function' ? nextVal(prev) : nextVal;
      persistPlayerSession(resolved);
      return resolved;
    });
  }, []);

  // 로그인 및 운영자·스태프 권한 신청 모달 상태
  const [loginModalVisible, setLoginModalVisible] = useState(false);
  const [loginMode, setLoginMode] = useState('player'); // 'player' | 'staff'
  const [staffModalTab, setStaffModalTab] = useState('login'); // 'login' | 'apply'
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [playerLoginName, setPlayerLoginName] = useState('');
  const [playerLoginPin, setPlayerLoginPin] = useState('');

  // 운영자 · 스태프 자가 신청 폼 상태
  const [applyStaffName, setApplyStaffName] = useState('');
  const [applyStaffPhone, setApplyStaffPhone] = useState('');
  const [applyStaffEmail, setApplyStaffEmail] = useState('');
  const [applyStaffPassword, setApplyStaffPassword] = useState('');
  const [applyStaffPasswordConfirm, setApplyStaffPasswordConfirm] = useState('');
  const [applyStaffRole, setApplyStaffRole] = useState('admin'); // 'admin' | 'scorer'
  const [applyStaffNote, setApplyStaffNote] = useState('');
  const [applyingStaff, setApplyingStaff] = useState(false);

  const openLoginModal = useCallback((mode = 'staff', subTab = 'login') => {
    setLoginMode(mode);
    if (mode === 'staff') {
      setStaffModalTab(subTab === 'apply' ? 'apply' : 'login');
    }
    setLoginModalVisible(true);
  }, []);

  // 최고 관리자 전용 계정·권한 관리 모달 상태
  const [roleModalVisible, setRoleModalVisible] = useState(false);
  const [allUsersList, setAllUsersList] = useState([]);
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffPhone, setNewStaffPhone] = useState('');
  const [newStaffRole, setNewStaffRole] = useState('admin'); // 'admin' | 'scorer'
  const [creatingStaff, setCreatingStaff] = useState(false);

  // 3. 공용 선수 DB 및 클럽 목록 (Firestore: global/playerDb + v15.4 player_self_profiles 자동 오버레이)
  const [rawGlobalPlayers, setGlobalPlayersState] = useState([]);
  const [selfProfilesList, setSelfProfilesList] = useState([]);
  const [globalClubs, setGlobalClubsState] = useState([]);
  const [playerProfileModalVisible, setPlayerProfileModalVisible] = useState(false);

  const globalPlayers = useMemo(
    () => sortPlayers(overlaySelfProfilesOnPlayers(rawGlobalPlayers, selfProfilesList)),
    [rawGlobalPlayers, selfProfilesList]
  );

  // URL 딥링크 / 전광판 새 창 진입 파라미터 (?scoreboard=1&tid=... 또는 ?tid=...&tab=registration)
  const initialScoreboardLaunch = useMemo(() => getInitialDeepLinkLaunch(), []);
  const [standaloneScoreboard, setStandaloneScoreboard] = useState(
    initialScoreboardLaunch.isStandalone
  );
  const [standaloneFloorTab, setStandaloneFloorTab] = useState(
    initialScoreboardLaunch.initialFloor
  );
  const [standaloneLoading, setStandaloneLoading] = useState(
    initialScoreboardLaunch.isStandalone
  );

  // 4. 전체 대회 목록 및 화면 라우팅 상태
  const [tournaments, setTournaments] = useState([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState(
    initialScoreboardLaunch.tournamentId || initialSavedNav?.tid || null
  );

  // 로비 서브 화면: 'roleGate' (최초 객관식 역할 선택) | 'lobby' | 'playerDb' | 'memberReg' | 'manual' | 'createEnhanced'
  const [lobbyScreen, setLobbyScreen] = useState(() => {
    if (
      initialScoreboardLaunch.isStandalone ||
      initialScoreboardLaunch.isDeepLink ||
      initialSavedPlayer ||
      initialSavedNav?.tid
    ) {
      return 'lobby';
    }
    return 'roleGate';
  });
  const [memberRegInitialTab, setMemberRegInitialTab] = useState('apply');
  const [regInitialSubTab, setRegInitialSubTab] = useState(null);
  const [pendingMemberCount, setPendingMemberCount] = useState(0);
  // 로비 대회 목록 필터: 'all' | 'active' | 'closed' + 검색어 + 종료 대회 섹션 접기 토글
  const [lobbyFilter, setLobbyFilter] = useState('all');
  const [lobbySearch, setLobbySearch] = useState('');
  const [closedSectionCollapsed, setClosedSectionCollapsed] = useState(false);

  // 대회 내부 상단 메뉴 탭: 'myHome' | 'overview' | 'registration' | 'operation' | 'bracketOverview' | 'play' | 'results'
  const [activeTourneyTab, setActiveTourneyTab] = useState(
    initialScoreboardLaunch.isStandalone
      ? 'tableBoard'
      : initialScoreboardLaunch.isDeepLink
      ? initialScoreboardLaunch.initialTab || 'registration'
      : initialSavedNav?.tid
      ? initialSavedNav.tab || (initialSavedPlayer ? 'myHome' : 'overview')
      : 'overview'
  );

  // 현재 선택한 대회·탭을 sessionStorage에 보존하여 새로고침(F5)해도 로그인·위치 유지
  useEffect(() => {
    if (standaloneScoreboard) return;
    persistNavSession(selectedTournamentId, activeTourneyTab);
  }, [selectedTournamentId, activeTourneyTab, standaloneScoreboard]);

  // v14.3 앱 내 새 대회 알림함 & 원클릭 초대장 공유 모달 상태
  const [noticePrefs, setNoticePrefs] = useState(() => loadNoticePrefs());
  const [seenTourneyIds, setSeenTourneyIds] = useState(() => loadSeenTournamentIds());
  const [noticeCenterVisible, setNoticeCenterVisible] = useState(false);
  const [inviteModalState, setInviteModalState] = useState({
    visible: false,
    tournament: null,
    justCreated: false
  });

  // '대회보기(play)' 내부 화면: 'hub' | 'teamDivision' | 'league' | 'tournament' | 'playerDb' | 'manual'
  const [playSubView, setPlaySubView] = useState('hub');
  const [playFocusTarget, setPlayFocusTarget] = useState(null);
  const [playMenuCollapsed, setPlayMenuCollapsed] = useState(false); // 기본: 펼침, 대회보기 원터치 감추기/펼치기
  const [tableMenuCollapsed, setTableMenuCollapsed] = useState(false); // 기본: 펼침, 테이블 현황 원터치 감추기/펼치기
  const [tableBoardScoreboardMode, setTableBoardScoreboardMode] = useState(
    initialScoreboardLaunch.isStandalone
  );
  const [tableBoardData, setTableBoardData] = useState(null);

  // v10-1 단체전 · 다중부서 상태 및 지연 구독 데이터
  const [operationStep, setOperationStep] = useState('structure'); // 'structure' | 'assignment' | 'knockoutSetup'
  const [regModeTab, setRegModeTab] = useState('enhanced');        // 'enhanced' | 'legacy'
  const [individualEntries, setIndividualEntries] = useState([]);
  const [teamEntries, setTeamEntries] = useState([]);
  const [groupAssignmentsMap, setGroupAssignmentsMap] = useState({});

  // 4대 최적화 상태: 관전자 수동 새로고침(getDoc) 기본 + 실시간 ON/OFF 토글 + 저장 토스트
  const [viewerLiveSync, setViewerLiveSync] = useState(false);
  const [lobbyRefreshing, setLobbyRefreshing] = useState(false);
  const [tourneyRefreshing, setTourneyRefreshing] = useState(false);
  const [lastTourneySyncAt, setLastTourneySyncAt] = useState(Date.now());
  const [activeTourneyDoc, setActiveTourneyDoc] = useState(null);
  const [saveToast, setSaveToast] = useState(null); // { text, type: 'ok' | 'error' }

  const showSaveToast = useCallback((text, type = 'ok') => {
    if (!text) return;
    setSaveToast({ text, type });
    setTimeout(() => {
      setSaveToast((cur) => (cur && cur.text === text ? null : cur));
    }, 2200);
  }, []);

  // v14.4 PWA 서비스 워커 등록 및 설치 버튼 노출 상태 동기화
  useEffect(() => {
    if (standaloneScoreboard) return;
    setPwaStateCallback(() => {
      setCanShowPwaInstall(canTriggerInstallUI());
    });
    const cleanup = initPWA({
      onToast: (msg, type = 'ok') => showSaveToast(msg, type)
    });
    return cleanup;
  }, [standaloneScoreboard, showSaveToast]);

  const handlePwaInstallClick = useCallback(() => {
    triggerPwaInstall({
      onToast: (msg, type = 'ok') => showSaveToast(msg, type),
      onOpenGuideModal: () => setPwaGuideModalVisible(true)
    });
  }, [showSaveToast]);

  // 로그인한 선수의 공용 DB 소속 동호회 조회 (알림함 '내 동호회만' 필터 연동)
  const myPlayerClub = useMemo(() => {
    if (!playerScorer?.name) return '';
    const pure = stripGradeSuffix(playerScorer.realName || playerScorer.name);
    const norm = normalizeName(playerScorer.name);
    const hit = (globalPlayers || []).find((p) => {
      const p1 = stripGradeSuffix(p.realName || p.name || '');
      const n1 = normalizeName(p.name || '');
      return Boolean((pure && p1 && pure === p1) || (norm && n1 && norm === n1));
    });
    const c = hit?.club || '';
    return c && c !== DEFAULT_CLUB_KEY && c !== '기본동호회' && c !== '기본클럽' ? c : '';
  }, [playerScorer, globalPlayers]);

  const noticeTournaments = useMemo(
    () => filterVisibleNoticeTournaments(tournaments, noticePrefs, myPlayerClub),
    [tournaments, noticePrefs, myPlayerClub]
  );

  const unreadNoticeTournaments = useMemo(() => {
    const seenSet = new Set(seenTourneyIds || []);
    return noticeTournaments.filter((item) => !seenSet.has(item.id));
  }, [noticeTournaments, seenTourneyIds]);

  const handleUpdateNoticePrefs = useCallback((nextPrefs) => {
    setNoticePrefs(nextPrefs);
    saveNoticePrefs(nextPrefs);
  }, []);

  const handleMarkTournamentSeen = useCallback((tid) => {
    if (!tid) return;
    setSeenTourneyIds((prev) => {
      if (prev.includes(tid)) return prev;
      const next = [...prev, tid];
      saveSeenTournamentIds(next);
      return next;
    });
  }, []);

  const handleMarkAllNoticesSeen = useCallback(() => {
    const allIds = noticeTournaments.map((item) => item.id).filter(Boolean);
    if (allIds.length === 0) return;
    setSeenTourneyIds((prev) => {
      const next = Array.from(new Set([...prev, ...allIds]));
      saveSeenTournamentIds(next);
      return next;
    });
  }, [noticeTournaments]);

  const handleOpenInviteModal = useCallback((tourneyObj, justCreated = false) => {
    if (!tourneyObj) return;
    setInviteModalState({
      visible: true,
      tournament: tourneyObj,
      justCreated: Boolean(justCreated)
    });
  }, []);

  // 대회를 열면 자동으로 해당 대회 알림 읽음 처리
  useEffect(() => {
    if (selectedTournamentId) {
      handleMarkTournamentSeen(selectedTournamentId);
    }
  }, [selectedTournamentId, handleMarkTournamentSeen]);

  // 새 대회 개설 모달
  const [createTourneyModalVisible, setCreateTourneyModalVisible] = useState(false);

  // 동기화 상태 표시 ('saved' | 'saving' | 'error')
  const [syncStatus, setSyncStatus] = useState('saved');

  // 권한 파생 플래그
  const isSuperAdmin =
    Boolean(currentUser?.email) &&
    (currentUser.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() ||
      userRole === 'superAdmin');
  const isAdmin = isSuperAdmin || userRole === 'admin';
  const isStaffScorer = !isAdmin && userRole === 'scorer';
  const isPlayerScorer = !isAdmin && !isStaffScorer && Boolean(playerScorer?.name);
  const isScorer = isStaffScorer || isPlayerScorer;

  // =========================================================
  // Firebase Auth 상태 감지 및 사용자 등급 구독
  // =========================================================
  useEffect(() => {
    let unsubUserDoc = null;
    const unsubAuth = onAuthStateChanged(auth, (user) => {
      if (unsubUserDoc) {
        unsubUserDoc();
        unsubUserDoc = null;
      }
      if (!user) {
        setCurrentUser(null);
        setUserRole('spectator');
        setUserProfileName('');
        setUserRequestStatus('');
        setUserRequestedRole('');
        // 보안 규칙(isSignedIn) 통과를 위해 비로그인 방문자 익명 세션 자동 연결
        ensureAnonymousAuth();
        return;
      }
      if (user.isAnonymous) {
        setCurrentUser(null);
        setUserRole('spectator');
        setUserProfileName('');
        setUserRequestStatus('');
        setUserRequestedRole('');
        return;
      }
      setCurrentUser(user);
      // 스태프/운영자 로그인 시 기존 선수 간편인증 세션 초기화
      setPlayerScorer(null);
      if (user.email && user.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) {
        setUserRole('superAdmin');
        setUserProfileName('');
        setUserRequestStatus('');
        setUserRequestedRole('');
      }
      const uRef = doc(db, 'users', user.uid);
      unsubUserDoc = onSnapshot(
        uRef,
        (snap) => {
          if (snap.exists()) {
            const d = snap.data();
            if (user.email && user.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) {
              setUserRole('superAdmin');
            } else {
              setUserRole(d.role || 'spectator');
            }
            setUserProfileName(d.displayName || user.email || '');
            setUserRequestStatus(d.requestStatus || '');
            setUserRequestedRole(d.requestedRole || '');
          } else if (user.email && user.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) {
            setUserRole('superAdmin');
            setUserRequestStatus('');
            setUserRequestedRole('');
          } else {
            setUserRole('spectator');
            setUserRequestStatus('');
            setUserRequestedRole('');
          }
        },
        () => {
          if (user.email && user.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) {
            setUserRole('superAdmin');
          }
        }
      );
    });

    return () => {
      unsubAuth();
      if (unsubUserDoc) unsubUserDoc();
    };
  }, []);

  // 최고 관리자 로그인 시 전체 사용자 권한 목록 구독 (전광판 전용 창에서는 생략)
  useEffect(() => {
    if (!isSuperAdmin || standaloneScoreboard) {
      setAllUsersList([]);
      return;
    }
    const unsub = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const list = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
        setAllUsersList(list);
      },
      () => {}
    );
    return () => unsub();
  }, [isSuperAdmin, standaloneScoreboard]);

  // =========================================================
  // 공용 선수 DB 지연 구독 (global/playerDb — 일반 관전자 불필요 읽기 절감)
  // =========================================================
  const needsLivePlayerDb =
    !standaloneScoreboard &&
    (isAdmin ||
      lobbyScreen === 'playerDb' ||
      playSubView === 'playerDb' ||
      activeTourneyTab === 'registration' ||
      activeTourneyTab === 'operation');

  useEffect(() => {
    const dbRef = doc(db, 'global', 'playerDb');

    // 전광판 전용 새 창 또는 테이블 현황판 진입 시에도 개인전 동호회 음성 호출용으로 1회만 가볍게 조회(getDoc)
    if (!needsLivePlayerDb) {
      const needsOneTimeLookup =
        standaloneScoreboard ||
        lobbyScreen === 'memberReg' ||
        activeTourneyTab === 'tableBoard' ||
        loginModalVisible ||
        isPlayerScorer;
      if (!needsOneTimeLookup) return;
      let cancelled = false;
      getDoc(dbRef)
        .then((snap) => {
          if (cancelled || !snap.exists()) return;
          const data = snap.data();
          const rawList = Array.isArray(data.players) ? data.players : [];
          setGlobalPlayersState(sortPlayers(rawList.map(normalizePlayerRecord)));
          setGlobalClubsState(Array.isArray(data.clubs) ? data.clubs : []);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }

    const unsub = onSnapshot(
      dbRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const rawList = Array.isArray(data.players) ? data.players : [];
          setGlobalPlayersState(sortPlayers(rawList.map(normalizePlayerRecord)));
          setGlobalClubsState(Array.isArray(data.clubs) ? data.clubs : []);
        } else {
          setGlobalPlayersState([]);
          setGlobalClubsState([]);
        }
      },
      (err) => {
        console.warn('Global playerDb snapshot error:', err);
      }
    );
    return () => unsub();
  }, [needsLivePlayerDb, loginModalVisible, isPlayerScorer, standaloneScoreboard, activeTourneyTab, lobbyScreen]);

  // v15.4 참가선수 본인 수정 프로필(player_self_profiles) 로드 및 공용 DB 오버레이 동기화
  useEffect(() => {
    const shouldFetch =
      needsLivePlayerDb ||
      loginModalVisible ||
      isPlayerScorer ||
      playerProfileModalVisible ||
      lobbyScreen === 'memberReg' ||
      activeTourneyTab === 'tableBoard';
    if (!shouldFetch) return;
    let cancelled = false;
    ensureAnonymousAuth()
      .catch(() => null)
      .then(() => getDocs(collection(db, 'player_self_profiles')))
      .then((snap) => {
        if (cancelled) return;
        setSelfProfilesList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [needsLivePlayerDb, loginModalVisible, isPlayerScorer, playerProfileModalVisible, lobbyScreen, activeTourneyTab]);

  // 운영자 전용: 공용 회원 가입 승인 대기 건수 구독 (로비 · 선수 DB 배지 표시용)
  useEffect(() => {
    if (!isAdmin || standaloneScoreboard) {
      setPendingMemberCount(0);
      return;
    }
    const unsub = onSnapshot(
      collection(db, 'player_member_requests'),
      (snap) => {
        const cnt = snap.docs.filter((d) => d.data()?.status === 'pending').length;
        setPendingMemberCount(cnt);
      },
      () => setPendingMemberCount(0)
    );
    return () => unsub();
  }, [isAdmin, standaloneScoreboard]);

  const saveGlobalPlayers = useCallback(
    async (nextPlayersOrUpdater) => {
      setSyncStatus('saving');
      try {
        const dbRef = doc(db, 'global', 'playerDb');
        let finalCleaned = [];
        if (typeof nextPlayersOrUpdater === 'function') {
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(dbRef);
            const serverRaw = snap.exists() && Array.isArray(snap.data().players) ? snap.data().players : [];
            const currentNorm = sortPlayers(serverRaw.map(normalizePlayerRecord).filter((p) => p.name));
            const resolved = nextPlayersOrUpdater(currentNorm);
            finalCleaned = sortPlayers((resolved || []).map(normalizePlayerRecord).filter((p) => p.name));
            tx.set(dbRef, { players: finalCleaned, updatedAt: Date.now() }, { merge: true });
          });
        } else {
          finalCleaned = sortPlayers((nextPlayersOrUpdater || []).map(normalizePlayerRecord).filter((p) => p.name));
          await setDoc(dbRef, { players: finalCleaned, updatedAt: Date.now() }, { merge: true });
        }
        setGlobalPlayersState(finalCleaned);
        setSyncStatus('saved');
        return true;
      } catch (e) {
        setSyncStatus('error');
        showNotice(t('error'), t('playerDbSaveErr', { msg: e?.message || '' }));
        return false;
      }
    },
    [t]
  );

  const saveGlobalClubs = useCallback(
    async (nextClubsOrUpdater) => {
      setSyncStatus('saving');
      try {
        const dbRef = doc(db, 'global', 'playerDb');
        let finalCleaned = [];
        if (typeof nextClubsOrUpdater === 'function') {
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(dbRef);
            const serverClubs = snap.exists() && Array.isArray(snap.data().clubs) ? snap.data().clubs : [];
            const resolved = nextClubsOrUpdater(serverClubs);
            finalCleaned = Array.from(
              new Set((resolved || []).map((c) => String(c || '').trim()).filter((c) => c && c !== DEFAULT_CLUB_KEY))
            );
            tx.set(dbRef, { clubs: finalCleaned, updatedAt: Date.now() }, { merge: true });
          });
        } else {
          finalCleaned = Array.from(
            new Set((nextClubsOrUpdater || []).map((c) => String(c || '').trim()).filter((c) => c && c !== DEFAULT_CLUB_KEY))
          );
          await setDoc(dbRef, { clubs: finalCleaned, updatedAt: Date.now() }, { merge: true });
        }
        setGlobalClubsState(finalCleaned);
        setSyncStatus('saved');
        return true;
      } catch (e) {
        setSyncStatus('error');
        return false;
      }
    },
    []
  );

  // v10-2: 통합 참가 신청(개인전/단체전 팀원) 승인·등록 시 공용 선수 DB 양방향 동기화
  const syncTeamEntriesToGlobalDb = useCallback(
    async (playersToSync = []) => {
      const items = (playersToSync || []).filter((x) => x && (x.realName || x.name));
      if (items.length === 0) return;

      const newClubs = Array.from(
        new Set(
          items
            .map((item) => String(item.club || '').trim())
            .filter((c) => c && c !== DEFAULT_CLUB_KEY)
        )
      );
      if (newClubs.length > 0) {
        await saveGlobalClubs((serverClubs) => [...(serverClubs || []), ...newClubs]);
      }

      await saveGlobalPlayers((serverPlayers) => {
        const nextList = [...(serverPlayers || []).map(normalizePlayerRecord).filter((p) => p.name)];
        items.forEach((raw) => {
          const parsed = splitPlayerNameAndGrade(raw.realName || raw.name, raw.grade);
          const cleanReal = String(raw.realName || parsed.realName || raw.name || '').trim();
          const finalGrade =
            raw.grade !== undefined && raw.grade !== null && raw.grade !== ''
              ? Number(raw.grade)
              : parsed.grade;
          const isPlus = Boolean(raw.gradePlus || raw.plusMinus === '+' || parsed.plusMinus === '+');
          const shortName = formatPlayerShortName(cleanReal, finalGrade, isPlus ? '+' : parsed.plusMinus);
          const cleanPin = String(raw.pin || '').replace(/[^0-9]/g, '').slice(0, 4);
          const targetClub = String(raw.club || '').trim() || DEFAULT_CLUB_KEY;

          const existIdx = nextList.findIndex(
            (p) =>
              normalizeName(p.name) === normalizeName(shortName) ||
              (cleanReal && normalizeName(p.realName) === normalizeName(cleanReal))
          );
          const existing = existIdx >= 0 ? nextList[existIdx] : null;
          const merged = normalizePlayerRecord({
            ...(existing || {}),
            name: shortName,
            realName: cleanReal,
            grade: finalGrade !== null ? finalGrade : existing?.grade ?? null,
            gradePlus: isPlus,
            plusMinus: isPlus ? '+' : '',
            gender: raw.gender || existing?.gender || 'male',
            club: targetClub !== DEFAULT_CLUB_KEY ? targetClub : existing?.club || DEFAULT_CLUB_KEY,
            playerId: raw.playerId || existing?.playerId || '',
            teamName: String(raw.teamName || '').trim() || existing?.teamName || '',
            note: String(raw.note || '').trim() || existing?.note || '',
            pin: cleanPin || existing?.pin || existing?.scorerPin || '',
            scorerPin: cleanPin || existing?.scorerPin || existing?.pin || ''
          });
          if (existIdx >= 0) nextList[existIdx] = merged;
          else nextList.push(merged);
        });
        return sortPlayers(nextList);
      });
    },
    [saveGlobalPlayers, saveGlobalClubs]
  );

  // =========================================================
  // 대회 문서 정규화 & 구독 범위 최소화 (로비 getDocs + 선택 대회 1건만 구독)
  // =========================================================
  const normalizeTournamentData = useCallback((id, data) => {
    const safe = data || {};
    return {
      id,
      ...safe,
      name: safe.name || safe.title || '탁구대회',
      details: {
        ...createDefaultTourneyDetails(),
        ...(safe.details || {})
      },
      registrations: Array.isArray(safe.registrations) ? safe.registrations : [],
      leagueSessions:
        Array.isArray(safe.leagueSessions) && safe.leagueSessions.length > 0
          ? safe.leagueSessions
          : createDefaultLeagueSessions(),
      tourneySessions: (() => {
        const deserialized = deserializeTourneySessionsFromFirestore(safe.tourneySessions);
        return deserialized.length > 0 ? deserialized : createDefaultTourneySessions();
      })()
    };
  }, []);

  // 로비 목록: 전체 실시간 구독 대신 1회 조회(getDocs) + 수동 새로고침 (대규모 관전자 읽기 90%+ 절감)
  const fetchTournamentsList = useCallback(async () => {
    setLobbyRefreshing(true);
    try {
      const snap = await getDocs(collection(db, 'tournaments'));
      const list = snap.docs.map((d) => normalizeTournamentData(d.id, d.data()));
      setTournaments(sortTournamentsByLatest(list));
    } catch (err) {
      console.warn('Tournaments getDocs error:', err);
    } finally {
      setLobbyRefreshing(false);
    }
  }, [normalizeTournamentData]);

  useEffect(() => {
    if (!selectedTournamentId && !standaloneScoreboard) {
      fetchTournamentsList();
    }
  }, [selectedTournamentId, standaloneScoreboard, fetchTournamentsList]);

  // 이미 로그인된 운영자/진행자/참가자는 역할 선택 화면을 건너뛰고 바로 로비로 전환
  useEffect(() => {
    if ((isAdmin || isStaffScorer || isPlayerScorer) && lobbyScreen === 'roleGate') {
      setLobbyScreen('lobby');
    }
  }, [isAdmin, isStaffScorer, isPlayerScorer, lobbyScreen]);

  // 운영자·진행자·PIN 로그인 사용자 및 전광판 전용 창은 실시간(onSnapshot) 강제 유지, 일반 관전자는 기본 절약 모드
  const shouldUseLiveSync =
    standaloneScoreboard || isAdmin || isStaffScorer || isPlayerScorer || viewerLiveSync;

  const refreshActiveTournament = useCallback(async () => {
    if (!selectedTournamentId) return;
    setTourneyRefreshing(true);
    try {
      const snap = await getDoc(doc(db, 'tournaments', selectedTournamentId));
      if (snap.exists()) {
        const normalized = normalizeTournamentData(snap.id, snap.data());
        setActiveTourneyDoc(normalized);
        setTournaments((prev) => {
          const exists = prev.some((x) => x.id === normalized.id);
          const next = exists
            ? prev.map((x) => (x.id === normalized.id ? normalized : x))
            : [normalized, ...prev];
          return sortTournamentsByLatest(next);
        });

        // 단체전·다중부서 대회라면 확정 조 배정도 함께 1회 갱신
        if (Array.isArray(normalized.divisions) && normalized.divisions.length > 0) {
          const aSnap = await getDocs(
            collection(db, 'tournaments', selectedTournamentId, 'group_assignments')
          ).catch(() => null);
          if (aSnap) {
            const map = {};
            aSnap.docs.forEach((d) => {
              map[d.id] = d.data();
            });
            setGroupAssignmentsMap(map);
          }
        }
      }
      setLastTourneySyncAt(Date.now());
    } catch (err) {
      console.warn('Active tournament refresh error:', err);
    } finally {
      setTourneyRefreshing(false);
    }
  }, [selectedTournamentId, normalizeTournamentData]);

  // 선택된 1개 대회 문서만 실시간 구독(또는 관전자 1회 조회)
  useEffect(() => {
    if (!selectedTournamentId) {
      setActiveTourneyDoc(null);
      setIndividualEntries([]);
      setTeamEntries([]);
      setGroupAssignmentsMap({});
      return;
    }

    if (!shouldUseLiveSync) {
      refreshActiveTournament();
      return;
    }

    const tRef = doc(db, 'tournaments', selectedTournamentId);
    const unsub = onSnapshot(
      tRef,
      (snap) => {
        if (snap.exists()) {
          const normalized = normalizeTournamentData(snap.id, snap.data());
          setActiveTourneyDoc(normalized);
          setTournaments((prev) => {
            const exists = prev.some((x) => x.id === normalized.id);
            const next = exists
              ? prev.map((x) => (x.id === normalized.id ? normalized : x))
              : [normalized, ...prev];
            return sortTournamentsByLatest(next);
          });
          setLastTourneySyncAt(Date.now());
          setStandaloneLoading(false);
        } else {
          setActiveTourneyDoc(null);
          setStandaloneLoading(false);
        }
      },
      (err) => {
        console.warn('Active tournament snapshot error:', err);
        setStandaloneLoading(false);
      }
    );
    return () => unsub();
  }, [selectedTournamentId, shouldUseLiveSync, normalizeTournamentData, refreshActiveTournament]);

  const activeTournament = useMemo(() => {
    if (!selectedTournamentId) return null;
    if (activeTourneyDoc && activeTourneyDoc.id === selectedTournamentId) {
      return activeTourneyDoc;
    }
    return tournaments.find((item) => item.id === selectedTournamentId) || null;
  }, [activeTourneyDoc, tournaments, selectedTournamentId]);

  const isEnhancedTournament = useMemo(
    () => Array.isArray(activeTournament?.divisions) && activeTournament.divisions.length > 0,
    [activeTournament]
  );

  const isTableBoardEnabled = Boolean(
    activeTournament?.enableTableBoard || activeTournament?.details?.enableTableBoard
  );

  // v11.2: 테이블 현황 관리가 ON인 대회는 단일 문서(table_board/main) 1회 구독으로 전 화면·기록지·대진 카드 공유
  // (전광판 전용 창에서는 TableBoardScreen이 직접 구독하므로 중복 리스너 방지)
  useEffect(() => {
    if (!selectedTournamentId || !isTableBoardEnabled || standaloneScoreboard) {
      setTableBoardData(null);
      return;
    }
    const tbRef = doc(db, 'tournaments', selectedTournamentId, 'table_board', 'main');
    if (!shouldUseLiveSync) {
      let cancelled = false;
      getDoc(tbRef)
        .then((snap) => {
          if (!cancelled) setTableBoardData(snap.exists() ? snap.data() : null);
        })
        .catch(() => {
          if (!cancelled) setTableBoardData(null);
        });
      return () => {
        cancelled = true;
      };
    }
    const unsub = onSnapshot(
      tbRef,
      (snap) => setTableBoardData(snap.exists() ? snap.data() : null),
      () => {}
    );
    return () => unsub();
  }, [selectedTournamentId, isTableBoardEnabled, standaloneScoreboard, shouldUseLiveSync, lastTourneySyncAt]);

  const tableLookupMap = useMemo(
    () => (isTableBoardEnabled && tableBoardData ? buildTableLookupMap(tableBoardData) : {}),
    [isTableBoardEnabled, tableBoardData]
  );
  const tableBoardHasTwoFloors = Boolean((tableBoardData?.floors || []).length > 1);

  // 전광판 전용 새 창일 때 브라우저 탭 제목 자동 설정
  useEffect(() => {
    if (!standaloneScoreboard || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const prevTitle = document.title;
    const tName = activeTournament?.name || '탁구 대회';
    document.title = `📺 ${tName} — 전광판`;
    return () => {
      document.title = prevTitle;
    };
  }, [standaloneScoreboard, activeTournament?.name]);

  // 전광판 별도 창 오픈 (웹: 독립 팝업 새 창 / 팝업 차단 시 현재 창 전광판 폴백, 모바일: 현재 화면 전환)
  const handleOpenScoreboardWindow = useCallback(
    (floorKey = 'all') => {
      if (Platform.OS !== 'web' || typeof window === 'undefined') {
        setTableBoardScoreboardMode((v) => !v);
        return;
      }
      const tid = activeTournament?.id || selectedTournamentId;
      if (!tid) {
        setTableBoardScoreboardMode(true);
        return;
      }
      try {
        const base = `${window.location.origin}${window.location.pathname}`;
        const params = new URLSearchParams();
        params.set('scoreboard', '1');
        params.set('tid', tid);
        if (floorKey && floorKey !== 'all') {
          params.set('floor', String(floorKey));
        }
        const url = `${base}?${params.toString()}`;
        const safeFloor = String(floorKey || 'all').replace(/[^a-zA-Z0-9_-]/g, '');
        const safeTid = String(tid).replace(/[^a-zA-Z0-9_-]/g, '');
        const winName = `tt_scoreboard_${safeTid}_${safeFloor}`;
        const features =
          'popup=yes,width=1440,height=900,menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes';
        const win = window.open(url, winName, features);
        if (win) {
          try {
            win.focus();
          } catch (_) {}
          showSaveToast(
            '📺 전광판 새 창을 열었습니다. 대형 모니터로 이동 후 [⛶ 전체화면]을 눌러주세요.'
          );
        } else {
          setTableBoardScoreboardMode(true);
          showSaveToast(
            '팝업이 차단되어 현재 창 전광판으로 전환했습니다. (브라우저 팝업 허용 시 새 창으로 열립니다)',
            'error'
          );
        }
      } catch (_) {
        setTableBoardScoreboardMode(true);
      }
    },
    [activeTournament?.id, selectedTournamentId, showSaveToast]
  );

  // 전광판 전용 새 창 닫기 (팝업으로 열린 창이면 window.close, 주소 붙여넣기 창이면 일반 모드로 복귀)
  const handleExitStandaloneScoreboard = useCallback(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        if (window.opener && !window.opener.closed) {
          window.close();
          return;
        }
      } catch (_) {}
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
      } catch (_) {}
      try {
        window.history?.replaceState?.(null, '', window.location.pathname);
      } catch (_) {}
    }
    setStandaloneScoreboard(false);
    setTableBoardScoreboardMode(false);
  }, []);

  // v10-1 지연 구독 1: 참가 신청 원본(entries_individual / entries_team)은 신청·구조화·매칭 탭에서만 구독
  useEffect(() => {
    if (!selectedTournamentId || !isEnhancedTournament) {
      setIndividualEntries([]);
      setTeamEntries([]);
      return;
    }
    const needsEntries = activeTourneyTab === 'registration' || activeTourneyTab === 'operation';
    if (!needsEntries) return;

    const unsubInd = onSnapshot(
      collection(db, 'tournaments', selectedTournamentId, 'entries_individual'),
      (snap) => setIndividualEntries(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );
    const unsubTeam = onSnapshot(
      collection(db, 'tournaments', selectedTournamentId, 'entries_team'),
      (snap) => setTeamEntries(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );
    return () => {
      unsubInd();
      unsubTeam();
    };
  }, [selectedTournamentId, isEnhancedTournament, activeTourneyTab]);

  // v10-1 지연 구독 2: 확정 조 배정(group_assignments)은 구조화·진행·대진현황 탭에서만 조회/구독
  useEffect(() => {
    if (!selectedTournamentId || !isEnhancedTournament) {
      setGroupAssignmentsMap({});
      return;
    }
    const needsAssign =
      activeTourneyTab === 'myHome' ||
      activeTourneyTab === 'operation' ||
      activeTourneyTab === 'play' ||
      activeTourneyTab === 'tableBoard' ||
      activeTourneyTab === 'bracketOverview' ||
      activeTourneyTab === 'results';
    if (!needsAssign) return;

    const assignCol = collection(db, 'tournaments', selectedTournamentId, 'group_assignments');
    if (!shouldUseLiveSync) {
      let cancelled = false;
      getDocs(assignCol)
        .then((snap) => {
          if (cancelled) return;
          const map = {};
          snap.docs.forEach((d) => {
            map[d.id] = d.data();
          });
          setGroupAssignmentsMap(map);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }

    const unsubAssign = onSnapshot(
      assignCol,
      (snap) => {
        const map = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data();
        });
        setGroupAssignmentsMap(map);
      },
      () => {}
    );
    return () => unsubAssign();
  }, [selectedTournamentId, isEnhancedTournament, activeTourneyTab, shouldUseLiveSync]);

  const isTournamentClosed = Boolean(activeTournament?.isClosed);

  const allowLeagueSelfScore =
    activeTournament?.details?.allowLeagueSelfScore ??
    (activeTournament?.details?.allowPlayerSelfScore !== false);
  const allowTourneySelfScore =
    activeTournament?.details?.allowTourneySelfScore ??
    (activeTournament?.details?.allowPlayerSelfScore !== false);
  const activeTournamentAllowSelfScore = allowLeagueSelfScore || allowTourneySelfScore;
  const selfScoreLockMinutes =
    activeTournament?.details?.selfScoreLockMinutes !== undefined
      ? Number(activeTournament.details.selfScoreLockMinutes)
      : 5;

  const canScoreMatch = useCallback(
    (match, stage = 'any', nowMs = Date.now()) =>
      canPlayerScoreMatch(
        match,
        {
          isAdmin,
          isStaffScorer,
          playerScorer,
          isTournamentClosed,
          selfScoreLockMinutes,
          nowMs,
          activeTourneyId: activeTournament?.id || null,
          activeTournamentAllowSelfScore,
          allowLeagueSelfScore,
          allowTourneySelfScore
        },
        stage
      ),
    [
      isAdmin,
      isStaffScorer,
      playerScorer,
      isTournamentClosed,
      selfScoreLockMinutes,
      activeTournament?.id,
      activeTournamentAllowSelfScore,
      allowLeagueSelfScore,
      allowTourneySelfScore
    ]
  );

  const scorerDisplayName = useMemo(() => {
    if (isAdmin) return userProfileName || t('roleAdminShort');
    if (isStaffScorer) return userProfileName || t('roleScorerShort');
    if (isPlayerScorer) return playerScorer.name;
    return '';
  }, [isAdmin, isStaffScorer, isPlayerScorer, userProfileName, playerScorer, t]);

  // 선수 DB에서 이름/부수/클럽 수정 시 전체 대회 대진표 및 참가 명단에도 자동 반영
  const handleRenameGlobalPlayer = useCallback(
    async (oldName, newName, newClub) => {
      if (!oldName || !newName) return;
      const toNorm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
      const oldNorm = toNorm(oldName);
      const isTargetPlayer = (str) => {
        if (!str || str === 'BYE' || str === 'WAITING' || str === 'UNSELECTED') return false;
        return str === oldName || (oldNorm && toNorm(str) === oldNorm);
      };
      const replaceName = (str) => (isTargetPlayer(str) ? newName : str);

      if (playerScorer?.name && isTargetPlayer(playerScorer.name)) {
        setPlayerScorer((prev) => (prev ? { ...prev, name: newName } : prev));
      }

      for (const tourney of tournaments) {
        if (tourney.isClosed) continue;
        let changed = false;

        const updatedLeague = (tourney.leagueSessions || []).map((g) => {
          const hasInPlayers = (g.players || []).some(isTargetPlayer);
          const hasInMatches = (g.matches || []).some(
            (m) =>
              isTargetPlayer(m.p1) ||
              isTargetPlayer(m.p2) ||
              isTargetPlayer(m.ref) ||
              isTargetPlayer(m.referee)
          );
          const hasInTie = Object.keys(g.tieBreakers || {}).some(isTargetPlayer);
          if (!hasInPlayers && !hasInMatches && !hasInTie) {
            return g;
          }
          changed = true;
          const nextTieBreakers = {};
          Object.entries(g.tieBreakers || {}).forEach(([k, v]) => {
            nextTieBreakers[replaceName(k)] = v;
          });
          return {
            ...g,
            players: (g.players || []).map(replaceName),
            matches: (g.matches || []).map((m) => ({
              ...m,
              p1: replaceName(m.p1),
              p2: replaceName(m.p2),
              ...(m.ref !== undefined ? { ref: replaceName(m.ref) } : {}),
              ...(m.referee !== undefined ? { referee: replaceName(m.referee) } : {})
            })),
            tieBreakers: nextTieBreakers
          };
        });

        const updatedTourney = (tourney.tourneySessions || []).map((ts) => {
          const hasInImported = Array.isArray(ts.importedPlayers)
            ? ts.importedPlayers.some((ip) => isTargetPlayer(typeof ip === 'string' ? ip : ip?.name))
            : false;
          const hasInEntry = Array.isArray(ts.entryList) && ts.entryList.some(isTargetPlayer);
          const hasInSeeds = Object.values(ts.seeds || {}).some(isTargetPlayer);
          const hasInRounds = (ts.rounds || []).some((rnd) =>
            (rnd || []).some(
              (m) => isTargetPlayer(m?.p1) || isTargetPlayer(m?.p2) || isTargetPlayer(m?.winner)
            )
          );
          if (!hasInImported && !hasInEntry && !hasInSeeds && !hasInRounds) return ts;

          changed = true;
          const nextSeeds = {};
          Object.entries(ts.seeds || {}).forEach(([slot, pName]) => {
            nextSeeds[slot] = replaceName(pName);
          });
          return {
            ...ts,
            importedPlayers: Array.isArray(ts.importedPlayers)
              ? ts.importedPlayers.map((ip) =>
                  typeof ip === 'string' ? replaceName(ip) : { ...ip, name: replaceName(ip.name) }
                )
              : ts.importedPlayers,
            entryList: Array.isArray(ts.entryList) ? ts.entryList.map(replaceName) : [],
            seeds: nextSeeds,
            rounds: (ts.rounds || []).map((rnd) =>
              (rnd || []).map((match) => ({
                ...match,
                p1: replaceName(match.p1),
                p2: replaceName(match.p2),
                winner: replaceName(match.winner)
              }))
            )
          };
        });

        const updatedRegs = (tourney.registrations || []).map((r) => {
          if (!isTargetPlayer(r.name)) return r;
          changed = true;
          return {
            ...r,
            name: newName,
            ...(newClub ? { club: newClub } : {})
          };
        });

        const updatedSavedBrackets = (tourney.savedBrackets || []).map((tpl) => {
          if (!(tpl.players || []).some(isTargetPlayer)) return tpl;
          changed = true;
          return { ...tpl, players: tpl.players.map(replaceName) };
        });

        // 오픈·다중부서·단체전 서브컬렉션에도 선수명/부수 정정 일괄 전파
        if (Array.isArray(tourney.divisions) && tourney.divisions.length > 0) {
          const parsedNew = splitPlayerNameAndGrade(newName, null);
          if (parsedNew.grade !== null) {
            await syncPlayerGradeCorrectionAcrossTournament({
              db,
              tournamentId: tourney.id,
              oldDisplayName: oldName,
              realName: parsedNew.realName || oldName,
              newGrade: parsedNew.grade,
              newPlusMinus: parsedNew.plusMinus || '',
              reason: '선수 관리 DB 수정 자동 동기화',
              actorName: userProfileName || currentUser?.email || '운영자',
              syncGlobalDb: false
            }).catch(() => {});
          }
        }

        if (!changed) continue;

        try {
          await updateDoc(doc(db, 'tournaments', tourney.id), {
            leagueSessions: updatedLeague,
            tourneySessions: serializeTourneySessionsForFirestore(updatedTourney),
            registrations: updatedRegs,
            savedBrackets: updatedSavedBrackets,
            updatedAt: Date.now()
          });

          // 본선 서브컬렉션(brackets/{division}) 동기화
          for (const ts of updatedTourney) {
            if (ts.rounds && ts.rounds.length > 0 && ts.name) {
              await setDoc(
                doc(db, 'tournaments', tourney.id, 'brackets', toSafeDocId(ts.name)),
                {
                  entryList: ts.entryList || [],
                  roundsMap: serializeRoundsForFirestore(ts.rounds),
                  updatedAt: Date.now()
                },
                { merge: true }
              );
            }
          }
        } catch (e) {
          console.warn('Sync renamed player to tournament error:', e);
        }
      }
    },
    [tournaments, playerScorer?.name]
  );

  // =========================================================
  // 대회 개설, 현황 수정, 참가 신청 업데이트, 리그/토너먼트 저장 핸들러
  // =========================================================
  const handleCreateTournament = async ({ name, details }) => {
    if (!isAdmin) return;
    const newId = `tourney_${Date.now()}`;
    const payload = {
      name,
      details: {
        ...createDefaultTourneyDetails(),
        ...details,
        posterImage: '',
        hasSeparatePoster: Boolean(details?.posterImage)
      },
      allowSelfScoring: details?.allowPlayerSelfScore !== false,
      registrations: [],
      leagueSessions: createDefaultLeagueSessions(),
      tourneySessions: serializeTourneySessionsForFirestore(createDefaultTourneySessions(t)),
      isClosed: false,
      registrationClosed: Boolean(details?.registrationClosed),
      registrationEditClosed: Boolean(details?.registrationEditClosed),
      registrationDeadline: String(details?.registrationDeadline || '').trim(),
      registrationEditDeadline: String(details?.registrationEditDeadline || '').trim(),
      registrationDeadlineMs: parseDeadlineMs(details?.registrationDeadline),
      registrationEditDeadlineMs: parseDeadlineMs(details?.registrationEditDeadline),
      enableTableBoard: Boolean(details?.enableTableBoard),
      rankingSystem: 'wins',
      savedBrackets: [],
      createdAt: Date.now(),
      createdBy: currentUser?.email || 'admin'
    };

    setSyncStatus('saving');
    try {
      await setDoc(doc(db, 'tournaments', newId), payload);
      if (details?.posterImage) {
        await setDoc(doc(db, 'tournaments', newId, 'assets', 'poster'), {
          posterImage: details.posterImage,
          updatedAt: Date.now()
        }).catch(() => {});
      }
      setSyncStatus('saved');
      setCreateTourneyModalVisible(false);
      setSelectedTournamentId(newId);
      setActiveTourneyTab('overview');
      setPlaySubView('hub');
      showNotice(t('tourneyCreatedTitle'), t('tourneyCreatedMsg', { name }));
    } catch (e) {
      setSyncStatus('error');
      showNotice(t('error'), t('tourneyCreateErr', { msg: e?.message || '' }));
    }
  };

  const handleDeleteTournament = (tourney) => {
    if (!isAdmin) return;
    if (tourney?.isClosed && !isSuperAdmin) {
      showNotice(t('notice'), t('tourneyClosedNotice'));
      return;
    }
    confirmAction(
      t('deleteTourneyTitle'),
      t('deleteTourneyMsg', { name: tourney.name }),
      async () => {
        try {
          // 하위 서브컬렉션(brackets + v10-1 단체전 컬렉션) 정리하여 고아 문서 방지
          const subCols = [
            'brackets',
            'entries_individual',
            'entries_team',
            'group_assignments',
            'team_leagues',
            'ind_divisions',
            'table_board',
            'assets'
          ];
          await Promise.allSettled(
            subCols.map(async (subName) => {
              const snap = await getDocs(
                collection(db, 'tournaments', tourney.id, subName)
              ).catch(() => null);
              if (snap && !snap.empty) {
                await Promise.allSettled(
                  snap.docs.map((subDoc) =>
                    deleteDoc(doc(db, 'tournaments', tourney.id, subName, subDoc.id))
                  )
                );
              }
            })
          );

          await deleteDoc(doc(db, 'tournaments', tourney.id));
          setTournaments((prev) => prev.filter((item) => item.id !== tourney.id));
          if (selectedTournamentId === tourney.id) {
            setSelectedTournamentId(null);
          }
        } catch (e) {
          showNotice(t('error'), t('deleteTourneyErr'));
        }
      },
      t('delete'),
      t('cancel')
    );
  };

  const handleUpdateTournamentInfo = async ({ name, details }) => {
    if (!activeTournament || !isAdmin) return false;
    if (activeTournament.isClosed) {
      showNotice(t('notice'), t('tourneyClosedNotice'));
      return false;
    }
    setSyncStatus('saving');
    try {
      const regClosed = Boolean(details?.registrationClosed);
      const editClosed = Boolean(details?.registrationEditClosed);
      const regDl = String(details?.registrationDeadline || '').trim();
      const editDl = String(details?.registrationEditDeadline || '').trim();
      const regDlMs = parseDeadlineMs(regDl);
      const editDlMs = parseDeadlineMs(editDl);
      const nextEnableTableBoard = Boolean(details?.enableTableBoard);
      const nextPosterImage = String(details?.posterImage || '');
      const hasPoster = Boolean(nextPosterImage);
      const nextAllowSelf = details?.allowPlayerSelfScore !== false;
      const nextLockMins =
        details?.selfScoreLockMinutes !== undefined ? Number(details.selfScoreLockMinutes) || 0 : 5;

      // 포스터 이미지를 별도 서브컬렉션(tournaments/{id}/assets/poster)으로 분리 저장하여 메인 문서 1MB 한도 보호
      if (hasPoster) {
        await setDoc(doc(db, 'tournaments', activeTournament.id, 'assets', 'poster'), {
          posterImage: nextPosterImage,
          updatedAt: Date.now()
        });
      } else {
        await deleteDoc(doc(db, 'tournaments', activeTournament.id, 'assets', 'poster')).catch(() => {});
      }

      await updateDoc(doc(db, 'tournaments', activeTournament.id), {
        name,
        allowSelfScoring: nextAllowSelf,
        autoLockMinutes: nextLockMins,
        enableTableBoard: nextEnableTableBoard,
        registrationClosed: regClosed,
        registrationEditClosed: editClosed,
        registrationDeadline: regDl,
        registrationEditDeadline: editDl,
        registrationDeadlineMs: regDlMs,
        registrationEditDeadlineMs: editDlMs,
        details: {
          ...createDefaultTourneyDetails(),
          ...details,
          posterImage: '',
          hasSeparatePoster: hasPoster,
          registrationClosed: regClosed,
          registrationEditClosed: editClosed,
          registrationDeadline: regDl,
          registrationEditDeadline: editDl,
          registrationDeadlineMs: regDlMs,
          registrationEditDeadlineMs: editDlMs,
          enableTableBoard: nextEnableTableBoard
        },
        updatedAt: Date.now()
      });
      setSyncStatus('saved');
      return true;
    } catch (e) {
      setSyncStatus('error');
      showNotice(t('error'), t('tourneyInfoSaveErr', { msg: e?.message || '' }));
      return false;
    }
  };

  const handleUpdateTournamentSchedule = async (nextSchedule) => {
    if (!activeTournament || !isAdmin) return false;
    if (activeTournament.isClosed) {
      showNotice(t('notice'), t('tourneyClosedNotice'));
      return false;
    }
    setSyncStatus('saving');
    try {
      const payload = {
        tournamentSchedule: nextSchedule || null,
        updatedAt: Date.now()
      };
      await updateDoc(doc(db, 'tournaments', activeTournament.id), payload);
      setActiveTourneyDoc((prev) =>
        prev && prev.id === activeTournament.id ? { ...prev, ...payload } : prev
      );
      setSyncStatus('saved');
      showSaveToast(nextSchedule ? '🗓️ 대회 진행 시간표가 저장되었습니다.' : '🗓️ 진행 시간표가 삭제되었습니다.');
      return true;
    } catch (e) {
      setSyncStatus('error');
      showNotice(t('error'), e?.message || '시간표 저장 중 오류가 발생했습니다.');
      return false;
    }
  };

  const handleUpdateRegistrations = async (nextRegistrationsOrUpdater, opts = {}) => {
    if (!activeTournament) return false;
    if (activeTournament.isClosed) {
      showNotice(t('notice'), t('tourneyClosedNotice'));
      return false;
    }
    setSyncStatus('saving');
    try {
      const tourneyRef = doc(db, 'tournaments', activeTournament.id);
      if (typeof nextRegistrationsOrUpdater === 'function') {
        let aborted = false;
        let blockedReason = null;
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(tourneyRef);
          if (!snap.exists() || snap.data()?.isClosed) {
            aborted = true;
            blockedReason = 'tournament';
            return;
          }
          if (!isAdmin && opts?.guard) {
            const serverClose = getRegistrationCloseState(snap.data(), Date.now());
            if (opts.guard === 'apply' && serverClose.isRegClosed) {
              aborted = true;
              blockedReason = 'regClosed';
              return;
            }
            if (opts.guard === 'edit' && serverClose.isEditClosed) {
              aborted = true;
              blockedReason = 'editClosed';
              return;
            }
          }
          const serverRegs = Array.isArray(snap.data().registrations) ? snap.data().registrations : [];
          const nextRegs = nextRegistrationsOrUpdater(serverRegs);
          if (nextRegs === null || nextRegs === undefined) {
            aborted = true;
            return;
          }
          tx.update(tourneyRef, {
            registrations: nextRegs,
            updatedAt: Date.now()
          });
        });
        setSyncStatus('saved');
        if (blockedReason === 'regClosed') {
          showNotice(t('regClosedNoticeTitle'), t('regClosedNoticeMsg'));
        } else if (blockedReason === 'editClosed') {
          showNotice(t('regEditClosedNoticeTitle'), t('regEditClosedNoticeMsg'));
        }
        return !aborted;
      } else {
        await updateDoc(tourneyRef, {
          registrations: nextRegistrationsOrUpdater,
          updatedAt: Date.now()
        });
        setSyncStatus('saved');
        return true;
      }
    } catch (e) {
      setSyncStatus('error');
      showNotice(t('error'), t('regSaveErr', { msg: e?.message || '' }));
      return false;
    }
  };

  const handleUpdateLeagueSessions = useCallback(
    async (updater) => {
      if (!activeTournament || activeTournament.isClosed) return;
      const current = activeTournament.leagueSessions || createDefaultLeagueSessions();
      const next = typeof updater === 'function' ? updater(current) : updater;
      setSyncStatus('saving');
      try {
        await updateDoc(doc(db, 'tournaments', activeTournament.id), {
          leagueSessions: next,
          updatedAt: Date.now()
        });
        setSyncStatus('saved');
      } catch (e) {
        setSyncStatus('error');
      }
    },
    [activeTournament]
  );

  const handleUpdateTourneySessions = useCallback(
    async (updater) => {
      if (!activeTournament || activeTournament.isClosed) return;
      const current = activeTournament.tourneySessions || createDefaultTourneySessions(t);
      const next = typeof updater === 'function' ? updater(current) : updater;
      setSyncStatus('saving');
      try {
        await updateDoc(doc(db, 'tournaments', activeTournament.id), {
          tourneySessions: serializeTourneySessionsForFirestore(next),
          updatedAt: Date.now()
        });
        setSyncStatus('saved');
      } catch (e) {
        setSyncStatus('error');
      }
    },
    [activeTournament, t]
  );

  const handleUpdateRankingSystem = useCallback(
    async (nextSystem) => {
      if (!activeTournament || activeTournament.isClosed) return;
      try {
        await updateDoc(doc(db, 'tournaments', activeTournament.id), {
          rankingSystem: nextSystem,
          updatedAt: Date.now()
        });
      } catch (e) {}
    },
    [activeTournament]
  );

  const handleUpdateSavedBrackets = useCallback(
    async (updater) => {
      if (!activeTournament || activeTournament.isClosed) return;
      const current = activeTournament.savedBrackets || [];
      const next = typeof updater === 'function' ? updater(current) : updater;
      try {
        await updateDoc(doc(db, 'tournaments', activeTournament.id), {
          savedBrackets: next,
          updatedAt: Date.now()
        });
      } catch (e) {}
    },
    [activeTournament]
  );

  // 운영자 전용: 리그전/토너먼트 참가자 전체 본인 경기 진행자 권한 ON/OFF 실시간 토글
  const handleToggleSelfScorePermission = useCallback(
    async (stage) => {
      if (!isAdmin || !activeTournament?.id || activeTournament.isClosed) return;
      const d = {
        ...createDefaultTourneyDetails(),
        ...(activeTournament.details || {})
      };
      const curLeague = d.allowLeagueSelfScore ?? (d.allowPlayerSelfScore !== false);
      const curTourney = d.allowTourneySelfScore ?? (d.allowPlayerSelfScore !== false);
      const nextLeague = stage === 'league' ? !curLeague : curLeague;
      const nextTourney = stage === 'tournament' ? !curTourney : curTourney;
      const nextOverall = nextLeague || nextTourney;

      setSyncStatus('saving');
      try {
        await updateDoc(doc(db, 'tournaments', activeTournament.id), {
          allowSelfScoring: nextOverall,
          details: {
            ...d,
            allowLeagueSelfScore: nextLeague,
            allowTourneySelfScore: nextTourney,
            allowPlayerSelfScore: nextOverall
          },
          updatedAt: Date.now()
        });
        setSyncStatus('saved');
      } catch (e) {
        setSyncStatus('error');
        showNotice(t('error'), t('tourneyInfoSaveErr', { msg: e?.message || '' }));
      }
    },
    [isAdmin, activeTournament, t]
  );

  // 운영자 이상 전용: 최종 대회 종료 및 영구 잠금
  const handleCloseTournament = useCallback(async () => {
    if (!isAdmin || !activeTournament?.id || activeTournament.isClosed) return false;
    setSyncStatus('saving');
    try {
      await updateDoc(doc(db, 'tournaments', activeTournament.id), {
        isClosed: true,
        closedAt: Date.now(),
        closedBy: userProfileName || currentUser?.email || t('roleAdminShort'),
        updatedAt: Date.now()
      });
      setSyncStatus('saved');
      return true;
    } catch (e) {
      setSyncStatus('error');
      showNotice(t('error'), t('closeTourneyErr', { msg: e?.message || '' }));
      return false;
    }
  }, [isAdmin, activeTournament, userProfileName, currentUser?.email, t]);

  // 최고 관리자 전용: 종료된 대회 잠금 해제
  const handleReopenTournament = useCallback(async () => {
    if (!isSuperAdmin || !activeTournament?.id || !activeTournament.isClosed) return false;
    setSyncStatus('saving');
    try {
      await updateDoc(doc(db, 'tournaments', activeTournament.id), {
        isClosed: false,
        reopenedAt: Date.now(),
        reopenedBy: userProfileName || currentUser?.email || t('superAdminName'),
        updatedAt: Date.now()
      });
      setSyncStatus('saved');
      return true;
    } catch (e) {
      setSyncStatus('error');
      showNotice(t('error'), t('closeTourneyErr', { msg: e?.message || '' }));
      return false;
    }
  }, [isSuperAdmin, activeTournament, userProfileName, currentUser?.email, t]);

  // 운영자 전용: 참가자 점수 입력 후 자동 잠금 시간(분) 실시간 변경 (0=끄기 / 3 / 5 / 10)
  const handleUpdateSelfScoreLockMinutes = useCallback(
    async (nextMinutes) => {
      if (!isAdmin || !activeTournament?.id || activeTournament.isClosed) return;
      const mins = Math.max(0, Number(nextMinutes) || 0);
      const d = {
        ...createDefaultTourneyDetails(),
        ...(activeTournament.details || {})
      };
      setSyncStatus('saving');
      try {
        await updateDoc(doc(db, 'tournaments', activeTournament.id), {
          autoLockMinutes: mins,
          details: {
            ...d,
            selfScoreLockMinutes: mins
          },
          updatedAt: Date.now()
        });
        setSyncStatus('saved');
      } catch (e) {
        setSyncStatus('error');
        showNotice(t('error'), t('tourneyInfoSaveErr', { msg: e?.message || '' }));
      }
    },
    [isAdmin, activeTournament, t]
  );

  // 운영자 이상 전용: 참가신청 마감 및 신청조회·수정 마감 즉시 토글 / 자동 마감 일시 저장
  const handleUpdateRegistrationControls = useCallback(
    async (patch = {}) => {
      if (!isAdmin || !activeTournament?.id || activeTournament.isClosed) return false;
      const d = {
        ...createDefaultTourneyDetails(),
        ...(activeTournament.details || {})
      };
      const nextRegClosed =
        patch.registrationClosed !== undefined
          ? Boolean(patch.registrationClosed)
          : Boolean(activeTournament.registrationClosed ?? d.registrationClosed);
      const nextEditClosed =
        patch.registrationEditClosed !== undefined
          ? Boolean(patch.registrationEditClosed)
          : Boolean(activeTournament.registrationEditClosed ?? d.registrationEditClosed);
      const nextRegDl =
        patch.registrationDeadline !== undefined
          ? String(patch.registrationDeadline || '').trim()
          : String(activeTournament.registrationDeadline ?? d.registrationDeadline ?? '').trim();
      const nextEditDl =
        patch.registrationEditDeadline !== undefined
          ? String(patch.registrationEditDeadline || '').trim()
          : String(activeTournament.registrationEditDeadline ?? d.registrationEditDeadline ?? '').trim();
      const nextRegDlMs = parseDeadlineMs(nextRegDl);
      const nextEditDlMs = parseDeadlineMs(nextEditDl);

      setSyncStatus('saving');
      try {
        await updateDoc(doc(db, 'tournaments', activeTournament.id), {
          registrationClosed: nextRegClosed,
          registrationEditClosed: nextEditClosed,
          registrationDeadline: nextRegDl,
          registrationEditDeadline: nextEditDl,
          registrationDeadlineMs: nextRegDlMs,
          registrationEditDeadlineMs: nextEditDlMs,
          details: {
            ...d,
            registrationClosed: nextRegClosed,
            registrationEditClosed: nextEditClosed,
            registrationDeadline: nextRegDl,
            registrationEditDeadline: nextEditDl,
            registrationDeadlineMs: nextRegDlMs,
            registrationEditDeadlineMs: nextEditDlMs
          },
          updatedAt: Date.now()
        });
        setSyncStatus('saved');
        showSaveToast(t('regControlSavedMsg'));
        return true;
      } catch (e) {
        setSyncStatus('error');
        showNotice(t('error'), t('regControlSaveErr', { msg: e?.message || '' }));
        return false;
      }
    },
    [isAdmin, activeTournament, showSaveToast, t]
  );

  // 운영자 전용: 리그전 개별 경기 수동 잠금 / 잠금 해제 (하이브리드 제어)
  const handleToggleLeagueMatchLock = useCallback(
    async (sessionId, matchId, nextLocked) => {
      const tourneyId = activeTournament?.id;
      if (!isAdmin || !tourneyId || activeTournament?.isClosed) return;
      setSyncStatus('saving');
      try {
        const tourneyRef = doc(db, 'tournaments', tourneyId);
        const now = Date.now();
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(tourneyRef);
          if (!snap.exists() || snap.data()?.isClosed) return;
          const current = Array.isArray(snap.data().leagueSessions) ? snap.data().leagueSessions : [];
          const next = current.map((session) => {
            if (session.id !== sessionId) return session;
            const nextMatches = (session.matches || []).map((m) => {
              if (m.id !== matchId) return m;
              if (nextLocked) {
                return {
                  ...m,
                  scoreLocked: true,
                  scoreManualUnlocked: false,
                  lockedBy: scorerDisplayName || t('roleAdminShort'),
                  lockedAt: now
                };
              }
              return {
                ...m,
                scoreLocked: false,
                firstScoredAt: null,
                scoreManualUnlocked: true,
                unlockedBy: scorerDisplayName || t('roleAdminShort'),
                unlockedAt: now
              };
            });
            return { ...session, matches: nextMatches };
          });
          tx.update(tourneyRef, {
            leagueSessions: next,
            updatedAt: now
          });
        });
        setSyncStatus('saved');
      } catch (e) {
        setSyncStatus('error');
        if (e?.code === 'permission-denied') {
          showNotice(t('error'), t('firestorePermErr'));
        }
      }
    },
    [isAdmin, activeTournament?.id, activeTournament?.isClosed, scorerDisplayName, t]
  );

  // 운영자 전용: 현재 조 완료 경기 일괄 잠금 또는 잠긴 경기 일괄 해제
  const handleBatchLeagueGroupLock = useCallback(
    async (sessionId, nextLocked) => {
      const tourneyId = activeTournament?.id;
      if (!isAdmin || !tourneyId || activeTournament?.isClosed) return 0;
      setSyncStatus('saving');
      let affectedCount = 0;
      try {
        const tourneyRef = doc(db, 'tournaments', tourneyId);
        const now = Date.now();
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(tourneyRef);
          if (!snap.exists() || snap.data()?.isClosed) return;
          const data = snap.data();
          const lockMins =
            data?.details?.selfScoreLockMinutes !== undefined
              ? Number(data.details.selfScoreLockMinutes)
              : 5;
          const current = Array.isArray(data.leagueSessions) ? data.leagueSessions : [];
          const next = current.map((session) => {
            if (session.id !== sessionId) return session;
            const nextMatches = (session.matches || []).map((m) => {
              const ls = getMatchScoreLockState(m, lockMins, now);
              if (nextLocked) {
                if (!ls.isScored || m.scoreLocked === true) return m;
                affectedCount += 1;
                return {
                  ...m,
                  scoreLocked: true,
                  scoreManualUnlocked: false,
                  lockedBy: scorerDisplayName || t('roleAdminShort'),
                  lockedAt: now
                };
              } else {
                if (!ls.isLocked) return m;
                affectedCount += 1;
                return {
                  ...m,
                  scoreLocked: false,
                  firstScoredAt: null,
                  scoreManualUnlocked: true,
                  unlockedBy: scorerDisplayName || t('roleAdminShort'),
                  unlockedAt: now
                };
              }
            });
            return { ...session, matches: nextMatches };
          });
          if (affectedCount === 0) return;
          tx.update(tourneyRef, {
            leagueSessions: next,
            updatedAt: now
          });
        });
        setSyncStatus('saved');
        return affectedCount;
      } catch (e) {
        setSyncStatus('error');
        if (e?.code === 'permission-denied') {
          showNotice(t('error'), t('firestorePermErr'));
        }
        return 0;
      }
    },
    [isAdmin, activeTournament?.id, activeTournament?.isClosed, scorerDisplayName, t]
  );

  // 리그 개별 경기 점수 원자적 업데이트 (Firestore 트랜잭션 + 저장 후 잠금 + 즉시 로컬 상태 반영)
  const handleUpdateLeagueMatchScore = useCallback(
    async (sessionId, matchId, s1, s2, opts = {}) => {
      const tourneyId = activeTournament?.id;
      if (!tourneyId || activeTournament?.isClosed) return;
      setSyncStatus('saving');
      const lockAfterSave = Boolean(opts?.lockAfterSave);
      try {
        const tourneyRef = doc(db, 'tournaments', tourneyId);
        let deniedReason = null;
        let committedNext = null;
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(tourneyRef);
          if (!snap.exists()) return;
          const data = snap.data();
          if (data.isClosed) {
            deniedReason = 'closed';
            return;
          }
          const now = getServerNowMs();
          const lockMins =
            data?.details?.selfScoreLockMinutes !== undefined
              ? Number(data.details.selfScoreLockMinutes)
              : 5;
          const current = Array.isArray(data.leagueSessions) ? data.leagueSessions : [];
          const next = current.map((session) => {
            if (session.id !== sessionId) return session;
            const nextMatches = (session.matches || []).map((m) => {
              if (m.id !== matchId) return m;
              if (!canScoreMatch(m, 'league', now)) {
                const ls = getMatchScoreLockState(m, lockMins, now);
                deniedReason = ls.isLocked ? ls.reason : 'permission';
                return m;
              }
              let nextS1 = String(s1 ?? '').trim().replace(/^0+(\d)/, '$1');
              let nextS2 = String(s2 ?? '').trim().replace(/^0+(\d)/, '$1');
              const numS1 = nextS1 !== '' ? parseInt(nextS1, 10) : NaN;
              const numS2 = nextS2 !== '' ? parseInt(nextS2, 10) : NaN;
              if (nextS1 !== '' && nextS2 === '' && !Number.isNaN(numS1) && numS1 >= 2) {
                nextS2 = '0';
              } else if (nextS2 !== '' && nextS1 === '' && !Number.isNaN(numS2) && numS2 >= 2) {
                nextS1 = '0';
              }
              const isNowCompleted = nextS1 !== '' && nextS2 !== '';
              const nextLocked = isNowCompleted && (Boolean(m.scoreLocked) || lockAfterSave);
              return {
                ...m,
                s1: nextS1,
                s2: nextS2,
                completed: isNowCompleted,
                firstScoredAt: isNowCompleted ? (m.firstScoredAt || now) : null,
                scoreLocked: nextLocked,
                lockedBy: nextLocked && !m.scoreLocked ? (scorerDisplayName || '참가자') : m.lockedBy || null,
                lockedAt: nextLocked && !m.scoreLocked ? now : m.lockedAt || null,
                scoreManualUnlocked: false,
                lastScoredBy: scorerDisplayName || '',
                lastScoredAt: now
              };
            });
            return { ...session, matches: nextMatches };
          });
          if (deniedReason) return;
          committedNext = next;
          tx.update(tourneyRef, {
            leagueSessions: next,
            updatedAt: now
          });
        });
        setSyncStatus('saved');
        if (!deniedReason) {
          if (committedNext) {
            setActiveTourneyDoc((prev) =>
              prev && prev.id === tourneyId ? { ...prev, leagueSessions: committedNext } : prev
            );
          }
          showSaveToast(
            lockAfterSave ? '🔒 점수가 저장 및 확정 잠금되었습니다.' : t('savedToastMsg')
          );
          let normA = String(s1 ?? '').trim().replace(/^0+(\d)/, '$1');
          let normB = String(s2 ?? '').trim().replace(/^0+(\d)/, '$1');
          const nA = normA !== '' ? parseInt(normA, 10) : NaN;
          const nB = normB !== '' ? parseInt(normB, 10) : NaN;
          if (normA !== '' && normB === '' && !Number.isNaN(nA) && nA >= 2) normB = '0';
          else if (normB !== '' && normA === '' && !Number.isNaN(nB) && nB >= 2) normA = '0';
          const isCompletedScore = normA !== '' && normB !== '';
          if (
            isCompletedScore &&
            (activeTournament?.enableTableBoard || activeTournament?.details?.enableTableBoard)
          ) {
            notifyTableBoardMatchFinished({
              db,
              tournamentId: tourneyId,
              matchKey: makeLegacyIndLeagueMatchKey(sessionId, matchId),
              scoreA: normA,
              scoreB: normB,
              actorName: scorerDisplayName || '시스템'
            }).catch(() => {});
          }
        } else if (deniedReason === 'auto') {
          showNotice(
            t('matchScoreLockedTitle'),
            t('matchScoreLockedAlert', { mins: selfScoreLockMinutes })
          );
        } else if (deniedReason === 'manual') {
          showNotice(t('matchScoreLockedTitle'), t('matchScoreLockedManualAlert'));
        }
      } catch (e) {
        setSyncStatus('error');
        if (e?.code === 'permission-denied') {
          showNotice(t('error'), t('firestorePermErr'));
        } else {
          showSaveToast(t('offlineRetryMsg'), 'error');
        }
      }
    },
    [activeTournament?.id, activeTournament?.isClosed, canScoreMatch, scorerDisplayName, selfScoreLockMinutes, showSaveToast, t]
  );

  // =========================================================
  // 로그인 / 로그아웃 / 최고관리자 권한 발급 처리
  // =========================================================
  const handleLogin = async () => {
    const email = loginEmail.trim();
    const pw = loginPassword;
    if (!email || !pw) {
      showNotice(t('inputCheckTitle'), t('enterEmailAndPw'));
      return;
    }
    setLoginLoading(true);
    try {
      await signInWithEmailAndPassword(auth, email, pw);
      setLoginModalVisible(false);
      setLoginEmail('');
      setLoginPassword('');
    } catch (e) {
      showNotice(t('loginFailTitle'), t('loginFailMsg', { msg: e?.message || '' }));
    } finally {
      setLoginLoading(false);
    }
  };

  const handlePlayerScorerLogin = async () => {
    const res = await verifyParticipantPin({
      rawName: playerLoginName,
      rawPin: playerLoginPin,
      purpose: 'scoring',
      db,
      activeTournament,
      tournaments,
      globalPlayers,
      individualEntries,
      teamEntries,
      groupAssignmentsMap,
      allowLeagueSelfScore,
      allowTourneySelfScore
    });

    if (Array.isArray(res.loadedGlobalPlayers) && res.loadedGlobalPlayers.length > 0 && globalPlayers.length === 0) {
      setGlobalPlayersState(sortPlayers(res.loadedGlobalPlayers));
    }

    if (!res.ok) {
      if (res.reason === 'decimal_grade') {
        showNotice(t('inputCheckTitle'), t('gradeDecimalErr'));
      } else if (res.reason === 'invalid_input') {
        showNotice(t('inputCheckTitle'), t('playerLoginEnterBoth'));
      } else if (res.reason === 'member_pending') {
        showNotice(
          '회원 승인 대기 안내',
          `[${res.pendingName || playerLoginName.trim()}] 님의 공용 선수 DB 회원 등록 신청이 운영자 승인 대기 중입니다.
운영자 승인 완료 후 바로 로그인하실 수 있습니다.`
        );
      } else if (res.reason === 'pending') {
        showNotice(t('notice'), t('playerLoginPendingMsg', { name: res.pendingName || playerLoginName.trim() }));
      } else if (res.reason === 'self_score_disabled') {
        showNotice(t('notice'), t('playerLoginDisabledMsg'));
      } else {
        showNotice(t('loginFailTitle'), t('playerLoginNotFoundMsg'));
      }
      return;
    }

    const identity = res.identity;
    setPlayerScorer(identity);
    setLoginModalVisible(false);
    setPlayerLoginName('');
    setPlayerLoginPin('');

    // 참가선수 로그인 시 대회 목록을 거치지 않고 본인 참여 진행 중 대회의 [🎯 내 경기 홈]으로 즉시 이동
    let targetTourneyId = activeTournament?.id || identity.tournamentId || null;
    if (!targetTourneyId) {
      const openList = (tournaments || []).filter((item) => item && !item.isClosed);
      const idPure = stripGradeSuffix(identity.realName || identity.name || '');
      const idNorm = normalizeName(identity.name || '');
      const matchesIdentityName = (cName, cReal = '') => {
        const p1 = stripGradeSuffix(cReal || cName || '');
        const n1 = normalizeName(cName || '');
        return Boolean((idPure && p1 && idPure === p1) || (idNorm && n1 && idNorm === n1));
      };

      // 1) 메모리 내 구형 신청/리그/토너먼트에서 본인 참여 대회 즉시 탐색 (추가 읽기 0회)
      const memHit = openList.find((item) => {
        if ((item.registrations || []).some((r) => r && r.status !== 'rejected' && matchesIdentityName(r.name, r.realName))) {
          return true;
        }
        if ((item.leagueSessions || []).some((g) => (g.players || []).some((p) => matchesIdentityName(p)))) {
          return true;
        }
        return (item.tourneySessions || []).some((ts) => (ts.entryList || []).some((p) => matchesIdentityName(p)));
      });

      if (memHit) {
        targetTourneyId = memHit.id;
      } else {
        // 2) 진행 중인 오픈·다중부서 대회(최대 5개)에서 본인 참여 여부 병렬 확인
        const enhancedOpen = openList
          .filter((item) => Array.isArray(item.divisions) && item.divisions.length > 0)
          .slice(0, 5);
        for (const cand of enhancedOpen) {
          try {
            const [aSnap, iSnap, tSnap] = await Promise.all([
              getDocs(collection(db, 'tournaments', cand.id, 'group_assignments')).catch(() => null),
              getDocs(collection(db, 'tournaments', cand.id, 'entries_individual')).catch(() => null),
              getDocs(collection(db, 'tournaments', cand.id, 'entries_team')).catch(() => null),
            ]);
            const hitInAssign =
              aSnap &&
              aSnap.docs.some((d) =>
                (d.data()?.groups || []).some((g) =>
                  (g.entries || []).some((e) => {
                    if (Array.isArray(e.members)) {
                      return (
                        matchesIdentityName(e.captainName, e.captainRealName) ||
                        e.members.some((m) => matchesIdentityName(m.name, m.realName))
                      );
                    }
                    return matchesIdentityName(e.name, e.realName);
                  })
                )
              );
            const hitInInd =
              iSnap &&
              iSnap.docs.some((d) => {
                const e = d.data();
                return e && e.status !== 'rejected' && matchesIdentityName(e.name, e.realName);
              });
            const hitInTeam =
              tSnap &&
              tSnap.docs.some((d) => {
                const te = d.data();
                if (!te || te.status === 'rejected') return false;
                return (
                  matchesIdentityName(te.captainName, te.captainRealName) ||
                  (te.members || []).some((m) => matchesIdentityName(m.name, m.realName))
                );
              });
            if (hitInAssign || hitInInd || hitInTeam) {
              targetTourneyId = cand.id;
              break;
            }
          } catch (_) {}
        }
        // 3) 아직 특정 대회에 신청 전이라도 진행 중 대회가 있으면 최신 진행 대회 현황으로 안내
        if (!targetTourneyId && openList.length > 0) {
          targetTourneyId = openList[0].id;
        }
      }
    }

    if (targetTourneyId) {
      setLobbyScreen('lobby');
      setSelectedTournamentId(targetTourneyId);
      setActiveTourneyTab('myHome');
      setPlaySubView('hub');
      setPlayFocusTarget(null);
      showSaveToast(
        identity.scope === 'all'
          ? `✍️ ${identity.name} 님 — 지정 진행자 모드로 연결되었습니다.`
          : `🎯 ${identity.name} 님 — 내 경기 현황으로 이동했습니다.`
      );
    } else {
      setLobbyScreen('lobby');
      showSaveToast(
        `🎯 ${identity.name} 님 — 회원 로그인 완료 (새 대회가 개설되면 바로 참가 신청할 수 있습니다)`
      );
    }
  };
  const handlePlayerScorerLogout = useCallback(() => {
    setPlayerScorer(null);
    setActiveTourneyTab((prev) => (prev === 'myHome' ? 'overview' : prev));
  }, []);

  const openPlayerProfileModal = useCallback(() => {
    if (!playerScorer) return;
    setPlayerProfileModalVisible(true);
  }, [playerScorer]);

  // 현재 로그인된 참가자의 공용 DB 레코드 탐색
  const currentPlayerDbRecord = useMemo(() => {
    if (!playerScorer) return null;
    const pure = stripGradeSuffix(playerScorer.realName || playerScorer.name || '');
    const norm = normalizeName(playerScorer.name || '');
    return (
      (globalPlayers || []).find((p) => {
        if (playerScorer.playerId && p.playerId && p.playerId === playerScorer.playerId) return true;
        const pPure = stripGradeSuffix(p.realName || p.name || '');
        const pNorm = normalizeName(p.name || '');
        return Boolean((pure && pPure && pure === pPure) || (norm && pNorm && norm === pNorm));
      }) || null
    );
  }, [playerScorer, globalPlayers]);

  // v15.4 참가선수 본인 정보(부수·동호회·팀·PIN) 수정 저장
  const handleSaveOwnPlayerProfile = useCallback(
    async ({ realName, name, grade, gradePlus, plusMinus, club, teamName, pin, playerId }) => {
      if (!playerScorer || !realName) return { ok: false };
      setSyncStatus('saving');
      try {
        await ensureAnonymousAuth().catch(() => null);
        const uid = auth.currentUser?.uid || '';
        const nowMs = Date.now();
        const docId = makeSelfProfileDocId(realName);
        const cleanClub =
          !club || club === DEFAULT_CLUB_KEY || club === '기본클럽' || club === '기본동호회'
            ? DEFAULT_CLUB_KEY
            : String(club).trim();
        const profileDoc = {
          realName,
          name,
          grade: Number(grade),
          gradePlus: Boolean(gradePlus),
          plusMinus: plusMinus || '',
          club: cleanClub,
          teamName: String(teamName || '').trim(),
          pin: String(pin || '').replace(/[^0-9]/g, '').slice(0, 4),
          playerId: playerId || null,
          updatedByUid: uid,
          updatedAt: nowMs
        };

        let savedDirectly = false;
        try {
          await setDoc(doc(db, 'player_self_profiles', docId), profileDoc, { merge: true });
          savedDirectly = true;
        } catch (err) {
          // 아직 Firebase Console에 신규 firestore.rules를 반영하기 전이면 기존 허용 컬렉션(player_member_requests)으로 안전 폴백
          if (err?.code === 'permission-denied') {
            await addDoc(collection(db, 'player_member_requests'), {
              ...profileDoc,
              requestType: 'profile_edit',
              status: 'pending',
              createdByUid: uid,
              createdAt: nowMs
            });
          } else {
            throw err;
          }
        }

        // 운영자 권한이 동시에 있는 경우 global/playerDb에도 즉시 동기화
        if (isAdmin) {
          const nextPlayers = overlaySelfProfilesOnPlayers(rawGlobalPlayers, [profileDoc]);
          const nextClubs =
            cleanClub !== DEFAULT_CLUB_KEY && !globalClubs.includes(cleanClub)
              ? [...globalClubs, cleanClub]
              : globalClubs;
          await saveGlobalPlayers(nextPlayers, nextClubs).catch(() => {});
        } else if (cleanClub !== DEFAULT_CLUB_KEY && !globalClubs.includes(cleanClub)) {
          setGlobalClubsState((prev) => (prev.includes(cleanClub) ? prev : [...prev, cleanClub]));
        }

        // 로컬 상태 및 로그인 세션 즉시 갱신
        setSelfProfilesList((prev) => {
          const pure = stripGradeSuffix(realName);
          const filtered = prev.filter((item) => stripGradeSuffix(item.realName || item.name) !== pure);
          return [...filtered, { id: docId, ...profileDoc }];
        });

        setPlayerScorer((prev) =>
          prev
            ? {
                ...prev,
                name,
                realName,
                grade: Number(grade),
                gradePlus: Boolean(gradePlus),
                plusMinus: plusMinus || '',
                club: cleanClub,
                teamName: String(teamName || '').trim(),
                pin: profileDoc.pin
              }
            : prev
        );

        setSyncStatus('saved');
        showSaveToast(
          savedDirectly
            ? `✓ 내 정보(${name})가 즉시 저장되었습니다.`
            : `✓ 내 정보(${name}) 수정이 반영(접수)되었습니다.`
        );
        return { ok: true, mode: savedDirectly ? 'direct' : 'request' };
      } catch (e) {
        setSyncStatus('error');
        showNotice(t('error'), e?.message || '정보 수정 저장 중 오류가 발생했습니다.');
        return { ok: false };
      }
    },
    [playerScorer, isAdmin, rawGlobalPlayers, globalClubs, saveGlobalPlayers, setPlayerScorer, showSaveToast, t]
  );

  const handleLogout = async () => {
    try {
      setPlayerScorer(null);
      if (currentUser) {
        await signOut(auth);
      }
      setLobbyScreen('lobby');
      setPlaySubView('hub');
    } catch (e) {}
  };

  const handleCreateStaffAccount = async () => {
    if (!isSuperAdmin) return;
    const email = newStaffEmail.trim();
    const pw = newStaffPassword.trim();
    if (!email || pw.length < 6) {
      showNotice(t('inputCheckTitle'), t('enterEmailAndPw6'));
      return;
    }
    setCreatingStaff(true);
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, email, pw);
      await setDoc(doc(db, 'users', cred.user.uid), {
        email,
        displayName: newStaffName.trim() || email.split('@')[0],
        phone: newStaffPhone.trim(),
        role: newStaffRole,
        createdAt: Date.now()
      });
      await signOut(secondaryAuth);
      setNewStaffEmail('');
      setNewStaffPassword('');
      setNewStaffName('');
      setNewStaffPhone('');
      showNotice(
        t('staffCreatedTitle'),
        t('staffCreatedMsg', { email, role: newStaffRole === 'admin' ? t('roleAdminShort') : t('roleScorerShort') })
      );
    } catch (e) {
      showNotice(t('staffCreateErrTitle'), e?.message || t('staffCreateErrMsg'));
    } finally {
      setCreatingStaff(false);
    }
  };

  // 운영자 · 스태프 초기 자가 신청 처리 (Firebase Auth 가입 + users/{uid} pending 신청서 저장)
  const handleStaffApplySubmit = async () => {
    const name = applyStaffName.trim();
    const phone = applyStaffPhone.trim();
    const email = applyStaffEmail.trim();
    const pw = applyStaffPassword;
    const pwConfirm = applyStaffPasswordConfirm;
    const note = applyStaffNote.trim();
    const reqRole = applyStaffRole === 'scorer' ? 'scorer' : 'admin';

    if (!name || !phone || !email) {
      showNotice(t('inputCheckTitle'), t('staffApplyMissingFields'));
      return;
    }
    if (!pw || pw.length < 6) {
      showNotice(t('inputCheckTitle'), t('staffApplyPwTooShort'));
      return;
    }
    if (pw !== pwConfirm) {
      showNotice(t('inputCheckTitle'), t('staffApplyPwMismatch'));
      return;
    }

    setApplyingStaff(true);
    try {
      let targetUser = null;
      try {
        const cred = await createUserWithEmailAndPassword(auth, email, pw);
        targetUser = cred.user;
      } catch (authErr) {
        if (authErr?.code === 'auth/email-already-in-use') {
          // 이미 계정이 있는 경우 본인 비밀번호로 로그인 검증 후 권한 미부여 계정이면 재신청 허용
          try {
            const signInCred = await signInWithEmailAndPassword(auth, email, pw);
            targetUser = signInCred.user;
          } catch (signInErr) {
            showNotice(t('staffCreateErrTitle'), t('staffApplyEmailInUse'));
            return;
          }
        } else {
          throw authErr;
        }
      }

      if (!targetUser) return;

      // 이미 최고관리자·운영자·진행자인 경우 신청 절차 불필요 (셀프 강등 사고 원천 차단)
      if (targetUser.email && targetUser.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) {
        setLoginModalVisible(false);
        showNotice(t('notice'), t('staffApplyAlreadyHasRole', { role: t('superAdminName') }));
        return;
      }
      const existingUserSnap = await getDoc(doc(db, 'users', targetUser.uid)).catch(() => null);
      if (existingUserSnap && existingUserSnap.exists()) {
        const existRole = existingUserSnap.data()?.role || 'spectator';
        if (existRole === 'admin' || existRole === 'scorer' || existRole === 'superAdmin' || existRole === 'superadmin') {
          setLoginModalVisible(false);
          const roleLabel =
            existRole === 'scorer'
              ? t('roleScorerShort')
              : existRole === 'admin'
              ? t('roleAdminShort')
              : t('superAdminName');
          showNotice(t('notice'), t('staffApplyAlreadyHasRole', { role: roleLabel }));
          return;
        }
      }

      const now = Date.now();
      await setDoc(
        doc(db, 'users', targetUser.uid),
        {
          email,
          displayName: name,
          phone,
          note,
          role: 'spectator',
          requestedRole: reqRole,
          requestStatus: 'pending',
          requestedAt: now,
          createdAt: now
        },
        { merge: true }
      );

      setApplyStaffName('');
      setApplyStaffPhone('');
      setApplyStaffEmail('');
      setApplyStaffPassword('');
      setApplyStaffPasswordConfirm('');
      setApplyStaffNote('');
      setLoginModalVisible(false);

      showNotice(
        t('staffApplyDoneTitle'),
        t('staffApplyDoneMsg', {
          name,
          role: reqRole === 'admin' ? t('roleAdminShort') : t('roleScorerShort')
        })
      );
    } catch (e) {
      console.error('Staff apply submit error:', e);
      if (e?.code === 'permission-denied') {
        showNotice(t('error'), t('staffApplyPermErr'));
      } else {
        showNotice(t('staffCreateErrTitle'), t('staffApplyErrMsg', { msg: e?.message || '' }));
      }
    } finally {
      setApplyingStaff(false);
    }
  };

  // 최고 관리자: 대기 중인 운영자·스태프 신청 승인
  const handleApproveStaffRequest = async (targetUser, approvedRole) => {
    if (!isSuperAdmin || !targetUser?.uid) return;
    try {
      await setDoc(
        doc(db, 'users', targetUser.uid),
        {
          role: approvedRole,
          requestStatus: 'approved',
          approvedAt: Date.now()
        },
        { merge: true }
      );
      showNotice(
        t('staffApprovedDoneTitle'),
        t('staffApprovedDoneMsg', {
          name: targetUser.displayName || targetUser.email,
          role: approvedRole === 'admin' ? t('roleAdminShort') : t('roleScorerShort')
        })
      );
    } catch (e) {
      showNotice(t('error'), t('roleChangeErrMsg'));
    }
  };

  // 최고 관리자: 대기 중인 운영자·스태프 신청 반려
  const handleRejectStaffRequest = async (targetUser) => {
    if (!isSuperAdmin || !targetUser?.uid) return;
    try {
      await setDoc(
        doc(db, 'users', targetUser.uid),
        {
          role: 'spectator',
          requestStatus: 'rejected',
          rejectedAt: Date.now()
        },
        { merge: true }
      );
      showNotice(
        t('staffRejectedDoneTitle'),
        t('staffRejectedDoneMsg', { name: targetUser.displayName || targetUser.email })
      );
    } catch (e) {
      showNotice(t('error'), t('roleChangeErrMsg'));
    }
  };

  const handleChangeUserRole = async (targetUid, nextRole) => {
    if (!isSuperAdmin) return;
    try {
      await setDoc(
        doc(db, 'users', targetUid),
        {
          role: nextRole,
          requestStatus: nextRole === 'spectator' ? 'revoked' : 'approved'
        },
        { merge: true }
      );
    } catch (e) {
      showNotice(t('error'), t('roleChangeErrMsg'));
    }
  };

  const pendingStaffRequests = useMemo(() => {
    return (allUsersList || [])
      .filter((u) => {
        const isRoot = u.email && u.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
        if (isRoot) return false;
        return u.requestStatus === 'pending' && u.role !== 'admin' && u.role !== 'scorer' && u.role !== 'superAdmin';
      })
      .sort((a, b) => (b.requestedAt || b.createdAt || 0) - (a.requestedAt || a.createdAt || 0));
  }, [allUsersList]);

  const registeredStaffList = useMemo(() => {
    const pendingIds = new Set(pendingStaffRequests.map((u) => u.uid));
    return (allUsersList || [])
      .filter((u) => !pendingIds.has(u.uid))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [allUsersList, pendingStaffRequests]);

  // =========================================================
  // Context 값 구성
  // =========================================================
  const authContextValue = useMemo(
    () => ({
      currentUser,
      userRole,
      isSuperAdmin,
      isAdmin,
      isStaffScorer,
      isPlayerScorer,
      isScorer,
      playerScorer,
      canScore: !isTournamentClosed && (isAdmin || isScorer),
      canScoreMatch,
      isTournamentClosed,
      allowLeagueSelfScore,
      allowTourneySelfScore,
      selfScoreLockMinutes,
      scorerDisplayName,
      openLoginModal,
      openPlayerProfileModal,
      logoutPlayerScorer: handlePlayerScorerLogout,
      activeTourneyId: activeTournament?.id || null
    }),
    [
      currentUser,
      userRole,
      isSuperAdmin,
      isAdmin,
      isStaffScorer,
      isPlayerScorer,
      isScorer,
      playerScorer,
      isTournamentClosed,
      canScoreMatch,
      allowLeagueSelfScore,
      allowTourneySelfScore,
      selfScoreLockMinutes,
      scorerDisplayName,
      openLoginModal,
      openPlayerProfileModal,
      handlePlayerScorerLogout,
      activeTournament?.id
    ]
  );

  const tournamentContextValue = useMemo(
    () => ({
      activeTournament,
      tournament: activeTournament,
      isTournamentClosed,
      onCloseTournament: handleCloseTournament,
      onReopenTournament: handleReopenTournament,
      globalPlayers,
      setGlobalPlayers: saveGlobalPlayers,
      globalClubs,
      setGlobalClubs: saveGlobalClubs,
      onRenameGlobalPlayer: handleRenameGlobalPlayer,
      leagueSessions: activeTournament?.leagueSessions || [],
      setLeagueSessions: handleUpdateLeagueSessions,
      updateLeagueSessions: handleUpdateLeagueSessions,
      updateLeagueMatchScore: handleUpdateLeagueMatchScore,
      toggleLeagueMatchLock: handleToggleLeagueMatchLock,
      batchLeagueGroupLock: handleBatchLeagueGroupLock,
      tourneySessions: activeTournament?.tourneySessions || [],
      setTourneySessions: handleUpdateTourneySessions,
      updateTourneySessions: handleUpdateTourneySessions,
      rankingSystem: activeTournament?.rankingSystem || 'wins',
      setRankingSystem: handleUpdateRankingSystem,
      updateRankingSystem: handleUpdateRankingSystem,
      savedBrackets: activeTournament?.savedBrackets || [],
      setSavedBrackets: handleUpdateSavedBrackets,
      savedTemplates: activeTournament?.savedBrackets || [],
      updateSavedTemplates: handleUpdateSavedBrackets,
      allowLeagueSelfScore,
      allowTourneySelfScore,
      selfScoreLockMinutes,
      toggleSelfScorePermission: handleToggleSelfScorePermission,
      updateSelfScoreLockMinutes: handleUpdateSelfScoreLockMinutes,
      updateRegistrationControls: handleUpdateRegistrationControls,
      playMenuCollapsed,
      togglePlayMenuCollapsed: () => setPlayMenuCollapsed((v) => !v),
      syncStatus,
      isEnhancedTournament,
      shouldUseLiveSync,
      viewerLiveSync,
      toggleViewerLiveSync: () => setViewerLiveSync((v) => !v),
      refreshActiveTournament,
      tourneyRefreshing,
      lastTourneySyncAt,
      showSaveToast,
      isTableBoardEnabled,
      tableBoardData,
      tableLookupMap,
      tableBoardHasTwoFloors
    }),
    [
      activeTournament,
      isTournamentClosed,
      handleCloseTournament,
      handleReopenTournament,
      globalPlayers,
      saveGlobalPlayers,
      globalClubs,
      saveGlobalClubs,
      handleRenameGlobalPlayer,
      handleUpdateLeagueSessions,
      handleUpdateLeagueMatchScore,
      handleToggleLeagueMatchLock,
      handleBatchLeagueGroupLock,
      handleUpdateTourneySessions,
      handleUpdateRankingSystem,
      handleUpdateSavedBrackets,
      allowLeagueSelfScore,
      allowTourneySelfScore,
      selfScoreLockMinutes,
      handleToggleSelfScorePermission,
      handleUpdateSelfScoreLockMinutes,
      handleUpdateRegistrationControls,
      playMenuCollapsed,
      syncStatus,
      isEnhancedTournament,
      shouldUseLiveSync,
      viewerLiveSync,
      refreshActiveTournament,
      tourneyRefreshing,
      lastTourneySyncAt,
      showSaveToast,
      isTableBoardEnabled,
      tableBoardData,
      tableLookupMap,
      tableBoardHasTwoFloors
    ]
  );

  // =========================================================
  // 상단 인증 & 권한 배너 바 (로비 전용)
  // =========================================================
  const renderTopAuthHeader = () => {
    const isPendingApplicant = Boolean(currentUser && !isAdmin && !isStaffScorer && userRequestStatus === 'pending');
    const isRejectedApplicant = Boolean(currentUser && !isAdmin && !isStaffScorer && userRequestStatus === 'rejected');
    const requestedRoleLabel =
      userRequestedRole === 'scorer' ? t('roleScorerShort') : t('roleAdminShort');

    const compactRoleText = isSuperAdmin
      ? lang === 'en' ? '👑 Super Admin' : '👑 최고관리자'
      : isAdmin
      ? lang === 'en' ? '👨‍💻 Operator' : '👨‍💻 운영자'
      : isStaffScorer
      ? lang === 'en' ? '📝 Scorer' : '📝 진행자'
      : isPlayerScorer
      ? `🎯 ${playerScorer.name}`
      : isPendingApplicant
      ? t('staffPendingBanner', {
          name: userProfileName || currentUser.email,
          role: requestedRoleLabel
        })
      : isRejectedApplicant
      ? t('staffRejectedBanner', { name: userProfileName || currentUser.email })
      : lang === 'en' ? '👀 Spectator' : '👀 관전자 모드';

    const badgeBg = isSuperAdmin || isPendingApplicant
      ? '#FFFBEB'
      : isAdmin
      ? '#EFF6FF'
      : isScorer
      ? '#ECFDF5'
      : isRejectedApplicant
      ? '#FEF2F2'
      : '#F1F5F9';
    const badgeBorder = isSuperAdmin || isPendingApplicant
      ? '#FDE68A'
      : isAdmin
      ? '#BFDBFE'
      : isScorer
      ? '#A7F3D0'
      : isRejectedApplicant
      ? '#FECACA'
      : '#E2E8F0';
    const badgeTextColor = isSuperAdmin || isPendingApplicant
      ? '#B45309'
      : isAdmin
      ? '#1D4ED8'
      : isScorer
      ? '#047857'
      : isRejectedApplicant
      ? '#DC2626'
      : '#475569';

    return (
      <View style={styles.topAuthHeader}>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            maxWidth: 1040,
            alignSelf: 'center',
            gap: 10
          }}
        >
          {/* 좌측: 통합 브랜드 로고 + 타이틀 + 현재 역할 칩 */}
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, flexShrink: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 11,
                  backgroundColor: '#0F172A',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <Text style={{ fontSize: 19 }}>🏓</Text>
              </View>
              <View>
                <Text
                  style={{
                    fontSize: 16,
                    fontWeight: '800',
                    color: '#0F172A',
                    letterSpacing: -0.3
                  }}
                >
                  {t('appName')}
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.adminInfoBadge,
                {
                  backgroundColor: badgeBg,
                  borderColor: badgeBorder,
                  paddingVertical: 4,
                  paddingHorizontal: 10
                }
              ]}
            >
              <Text style={{ fontSize: 11.5, fontWeight: '700', color: badgeTextColor }} numberOfLines={1}>
                {compactRoleText}
              </Text>
            </View>
          </View>

          {/* 우측: 알림함 · 로그인 · 권한 관리 액션 버튼 */}
          <View style={styles.headerActionGroup}>
            <TouchableOpacity
              style={[
                styles.headerActionBtn,
                unreadNoticeTournaments.length > 0
                  ? { backgroundColor: '#FEF3C7', borderColor: '#F59E0B' }
                  : { backgroundColor: '#F8FAFC', borderColor: '#CBD5E1' }
              ]}
              onPress={() => setNoticeCenterVisible(true)}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '700',
                  color: unreadNoticeTournaments.length > 0 ? '#B45309' : '#334155'
                }}
              >
                {unreadNoticeTournaments.length > 0
                  ? `🔔 새 대회 (${unreadNoticeTournaments.length})`
                  : '🔔 알림함'}
              </Text>
            </TouchableOpacity>
            {isSuperAdmin && (
              <TouchableOpacity
                style={[
                  styles.headerActionBtn,
                  pendingStaffRequests.length > 0
                    ? { backgroundColor: '#FEF3C7', borderColor: '#F59E0B' }
                    : { backgroundColor: '#FFFBEB', borderColor: '#FCD34D' }
                ]}
                onPress={() => setRoleModalVisible(true)}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#B45309' }}>
                  {pendingStaffRequests.length > 0
                    ? t('roleManagePendingBtn', { count: pendingStaffRequests.length })
                    : t('roleManageBtn')}
                </Text>
              </TouchableOpacity>
            )}

            {isRejectedApplicant && (
              <TouchableOpacity
                style={[
                  styles.headerActionBtn,
                  { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }
                ]}
                onPress={() => {
                  setApplyStaffEmail(currentUser?.email || '');
                  setApplyStaffName(userProfileName || '');
                  openLoginModal('staff', 'apply');
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#1D4ED8' }}>
                  {t('staffReapplyBtn')}
                </Text>
              </TouchableOpacity>
            )}

            {isPlayerScorer && (
              <TouchableOpacity
                style={[
                  styles.headerActionBtn,
                  { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }
                ]}
                onPress={openPlayerProfileModal}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#1D4ED8' }}>
                  ✏️ 정보수정
                </Text>
              </TouchableOpacity>
            )}

            {currentUser || isPlayerScorer ? (
              <TouchableOpacity
                style={[
                  styles.headerActionBtn,
                  { backgroundColor: '#FEF2F2', borderColor: '#FECACA' }
                ]}
                onPress={handleLogout}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#DC2626' }}>
                  {t('logoutBtn', {
                    name: isPlayerScorer
                      ? playerScorer.name
                      : userProfileName || (isSuperAdmin ? t('superAdminName') : currentUser.email)
                  })}
                </Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[
                  styles.headerActionBtn,
                  { backgroundColor: '#0F172A', borderColor: '#0F172A' }
                ]}
                onPress={() => openLoginModal('staff', 'login')}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>
                  {t('adminLoginBtn')}
                </Text>
              </TouchableOpacity>
            )}

            {/* v14.4 PWA 앱 설치 버튼 (상단 헤더 맨 우측 · 설치 완료/standalone 실행 시 자동 숨김) */}
            {canShowPwaInstall && (
              <TouchableOpacity
                style={[
                  styles.headerActionBtn,
                  { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7' }
                ]}
                onPress={handlePwaInstallClick}
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#047857' }}>
                  {lang === 'en' ? '📲 Install App' : '📲 앱 설치'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    );
  };

  // =========================================================
  // 메인 렌더링 분기
  // =========================================================
  const renderMainContent = () => {
    // ---------------------------------------------------------
    // 0. 전광판 전용 새 창 모드 (?scoreboard=1&tid=...) — 강제 읽기 전용 · 실시간 동기화 고정
    // ---------------------------------------------------------
    if (standaloneScoreboard) {
      if (!activeTournament) {
        return (
          <View
            style={{
              flex: 1,
              backgroundColor: '#0F172A',
              justifyContent: 'center',
              alignItems: 'center',
              padding: 24
            }}
          >
            {standaloneLoading ? (
              <>
                <ActivityIndicator size="large" color="#38BDF8" />
                <Text style={{ color: '#F8FAFC', fontSize: 16, fontWeight: '800', marginTop: 14 }}>
                  📺 실시간 전광판 연결 중...
                </Text>
                <Text style={{ color: '#94A3B8', fontSize: 12.5, marginTop: 6 }}>
                  대회 테이블 현황 데이터를 불러오고 있습니다.
                </Text>
              </>
            ) : (
              <>
                <Text style={{ color: '#F8FAFC', fontSize: 17, fontWeight: '800', marginBottom: 8 }}>
                  전광판 대회를 찾을 수 없습니다.
                </Text>
                <Text style={{ color: '#94A3B8', fontSize: 13, marginBottom: 18, textAlign: 'center' }}>
                  대회가 삭제되었거나 주소가 올바르지 않습니다.
                </Text>
                <TouchableOpacity
                  style={{
                    backgroundColor: '#2563EB',
                    paddingHorizontal: 18,
                    paddingVertical: 10,
                    borderRadius: 10
                  }}
                  onPress={() => {
                    setSelectedTournamentId(null);
                    handleExitStandaloneScoreboard();
                  }}
                >
                  <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' }}>
                    대회 목록으로 이동
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        );
      }

      if (!isTableBoardEnabled) {
        return (
          <View
            style={{
              flex: 1,
              backgroundColor: '#0F172A',
              justifyContent: 'center',
              alignItems: 'center',
              padding: 24
            }}
          >
            <Text style={{ color: '#F8FAFC', fontSize: 17, fontWeight: '800', marginBottom: 8 }}>
              [{activeTournament.name}] 테이블 현황 관리가 꺼져 있습니다.
            </Text>
            <Text style={{ color: '#94A3B8', fontSize: 13, marginBottom: 18, textAlign: 'center' }}>
              대회 설정에서 [🏓 테이블 현황 관리]를 ON으로 켜면 전광판을 사용할 수 있습니다.
            </Text>
            <TouchableOpacity
              style={{
                backgroundColor: '#334155',
                paddingHorizontal: 18,
                paddingVertical: 10,
                borderRadius: 10
              }}
              onPress={handleExitStandaloneScoreboard}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' }}>
                ✕ 창 닫기
              </Text>
            </TouchableOpacity>
          </View>
        );
      }

      return (
        <View style={[styles.screenContainer, { backgroundColor: '#0F172A' }]}>
          <TableBoardScreen
            db={db}
            tournament={activeTournament}
            groupAssignmentsMap={groupAssignmentsMap}
            playerDB={globalPlayers}
            isAdmin={false}
            isStaffScorer={false}
            actorName="전광판"
            shouldUseLiveSync={true}
            lastTourneySyncAt={lastTourneySyncAt}
            scoreboardMode={true}
            standaloneScoreboard={true}
            initialFloorTab={standaloneFloorTab}
            onToggleScoreboardMode={handleExitStandaloneScoreboard}
          />
        </View>
      );
    }

    // ---------------------------------------------------------
    // A. 대회 선택 전 (로비 / 공용 선수 DB / 사용 설명서)
    // ---------------------------------------------------------
    if (!activeTournament) {
      if (lobbyScreen === 'roleGate' && !isAdmin && !isStaffScorer && !isPlayerScorer) {
        return (
          <RoleEntryGateScreen
            tournaments={tournaments}
            onOpenStaffLogin={() => {
              setLobbyScreen('lobby');
              openLoginModal('staff', 'login');
            }}
            onOpenStaffApply={() => {
              setLobbyScreen('lobby');
              openLoginModal('staff', 'apply');
            }}
            onOpenPlayerLogin={() => {
              setLobbyScreen('lobby');
              openLoginModal('player');
            }}
            onGoToLobby={() => setLobbyScreen('lobby')}
            onOpenMemberReg={() => {
              setMemberRegInitialTab('apply');
              setLobbyScreen('memberReg');
            }}
            onSelectTournamentTab={(tid, targetTab) => {
              const targetItem = (tournaments || []).find((x) => x.id === tid);
              const isEnh = Array.isArray(targetItem?.divisions) && targetItem.divisions.length > 0;
              setLobbyScreen('lobby');
              setSelectedTournamentId(tid);
              setRegInitialSubTab(targetTab === 'registration' ? 'apply' : null);
              setActiveTourneyTab(targetTab || 'play');
              setPlaySubView(targetTab === 'play' ? (isEnh ? 'teamDivision' : 'hub') : 'hub');
              setPlayFocusTarget(null);
            }}
            onOpenManual={ManualScreen ? () => setLobbyScreen('manual') : null}
          />
        );
      }

      if (lobbyScreen === 'memberReg') {
        return (
          <MemberRegistrationScreen
            db={db}
            isAdmin={isAdmin}
            initialSubTab={memberRegInitialTab}
            globalPlayers={globalPlayers}
            globalClubs={globalClubs}
            onSyncPlayersToDb={syncTeamEntriesToGlobalDb}
            onOpenPlayerLogin={() => {
              setLobbyScreen('lobby');
              openLoginModal('player');
            }}
            onOpenPlayerDb={isAdmin ? () => setLobbyScreen('playerDb') : null}
            onBack={() => setLobbyScreen('lobby')}
          />
        );
      }

      if (lobbyScreen === 'playerDb' && isAdmin) {
        return (
          <PlayerManagerScreen
            globalPlayers={globalPlayers}
            setGlobalPlayers={saveGlobalPlayers}
            globalClubs={globalClubs}
            setGlobalClubs={saveGlobalClubs}
            onRenameGlobalPlayer={handleRenameGlobalPlayer}
            pendingMemberCount={pendingMemberCount}
            onOpenMemberApprovals={() => {
              setMemberRegInitialTab('manage');
              setLobbyScreen('memberReg');
            }}
            onBack={() => setLobbyScreen('lobby')}
          />
        );
      }

      if (lobbyScreen === 'createEnhanced' && isAdmin) {
        return (
          <View style={styles.screenContainer}>
            <TournamentCreateEnhanced
              db={db}
              authUser={currentUser}
              globalClubs={globalClubs}
              onCancel={() => setLobbyScreen('lobby')}
              onCreated={(newId, meta = {}) => {
                setLobbyScreen('lobby');
                setSelectedTournamentId(newId);
                setRegModeTab('enhanced');
                // v11.0: 약식대회는 개설 직후 바로 2단계 선수·팀 매칭(자동 조 편성 마법사)으로 직행!
                if (meta?.isQuick) {
                  setActiveTourneyTab('operation');
                  setOperationStep('assignment');
                  setPlaySubView('teamDivision');
                } else {
                  setActiveTourneyTab('overview');
                  setOperationStep('structure');
                  setPlaySubView('teamDivision');
                }
                if (meta?.openInviteModal && meta?.createdTournament) {
                  setTimeout(() => {
                    handleOpenInviteModal(meta.createdTournament, true);
                  }, 120);
                }
              }}
            />
          </View>
        );
      }

      if (lobbyScreen === 'manual' && ManualScreen) {
        return <ManualScreen onBack={() => setLobbyScreen('lobby')} />;
      }

      return (
        <View style={styles.screenContainer}>
          {renderTopAuthHeader()}

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{
              flexGrow: 1,
              width: '100%',
              maxWidth: 1040,
              alignSelf: 'center',
              paddingHorizontal: 16,
              paddingTop: 18,
              paddingBottom: 28
            }}
          >
            {(() => {
              const allActiveTourneys = tournaments.filter((item) => !item.isClosed);
              const allClosedTourneys = tournaments.filter((item) => Boolean(item.isClosed));
              const q = lobbySearch.trim().toLowerCase();
              const matchesSearch = (item) => {
                if (!q) return true;
                const d = item.details || {};
                return (
                  String(item.name || '').toLowerCase().includes(q) ||
                  String(d.venue || '').toLowerCase().includes(q) ||
                  String(d.eventDate || '').toLowerCase().includes(q) ||
                  String(d.summary || '').toLowerCase().includes(q)
                );
              };
              const activeTourneys = allActiveTourneys.filter(matchesSearch);
              const closedTourneys = allClosedTourneys.filter(matchesSearch);
              const showActiveSection = lobbyFilter === 'all' || lobbyFilter === 'active';
              const showClosedSection = lobbyFilter === 'all' || lobbyFilter === 'closed';

              const renderTournamentCard = (item) => {
                const d = item.details || {};
                const regList = Array.isArray(item.registrations) ? item.registrations : [];
                const approvedCnt = regList.filter((r) => r.status === 'approved').length;
                const pendingCnt = regList.filter((r) => r.status === 'pending').length;
                const isClosedItem = Boolean(item.isClosed);
                const cs = isClosedItem ? { isRegClosed: true, isEditClosed: true } : getRegistrationCloseState(item);
                const isRecruiting = !isClosedItem && !cs.isRegClosed;
                const dday = !isClosedItem ? computeDdayLabel(d.eventDate) : null;

                const topAccentColor = isClosedItem
                  ? '#94A3B8'
                  : isRecruiting
                  ? '#10B981'
                  : '#F59E0B';

                return (
                  <View
                    key={item.id}
                    style={{
                      width: isLobbyWide ? '48.8%' : '100%',
                      backgroundColor: isClosedItem ? '#F1F5F9' : '#FFFFFF',
                      borderRadius: 16,
                      borderWidth: 1,
                      borderColor: isClosedItem
                        ? '#CBD5E1'
                        : isRecruiting
                        ? '#E2E8F0'
                        : '#FDE68A',
                      overflow: 'hidden',
                      shadowColor: '#0F172A',
                      shadowOffset: { width: 0, height: isClosedItem ? 0 : 4 },
                      shadowOpacity: isClosedItem ? 0 : 0.06,
                      shadowRadius: isClosedItem ? 0 : 12,
                      elevation: isClosedItem ? 0 : 2
                    }}
                  >
                    {/* 상단 4px 상태 컬러 인디케이터 바 */}
                    <View style={{ height: 4, width: '100%', backgroundColor: topAccentColor }} />

                    <TouchableOpacity
                      activeOpacity={0.82}
                      style={{ flex: 1, padding: isClosedItem ? 15 : 18 }}
                      onPress={() => {
                        setSelectedTournamentId(item.id);
                        setActiveTourneyTab(
                          isClosedItem ? 'results' : isPlayerScorer ? 'myHome' : 'overview'
                        );
                        setPlaySubView('hub');
                        setPlayFocusTarget(null);
                      }}
                    >
                      {/* 1행: 상태 배지 + 종목 배지 + D-Day 배지 */}
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 6,
                          marginBottom: 10
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                          {isClosedItem ? (
                            <View
                              style={{
                                backgroundColor: '#64748B',
                                paddingHorizontal: 8,
                                paddingVertical: 3,
                                borderRadius: 999
                              }}
                            >
                              <Text style={{ fontSize: 11, fontWeight: '700', color: '#FFFFFF' }}>
                                {t('closedBadge')}
                              </Text>
                            </View>
                          ) : (
                            <>
                              {isRecruiting ? (
                                <View
                                  style={{
                                    backgroundColor: '#ECFDF5',
                                    borderWidth: 1,
                                    borderColor: '#6EE7B7',
                                    paddingHorizontal: 8.5,
                                    paddingVertical: 3,
                                    borderRadius: 999
                                  }}
                                >
                                  <Text style={{ fontSize: 11, fontWeight: '800', color: '#047857' }}>
                                    {lang === 'en' ? '● Open' : '● 신청 중'}
                                  </Text>
                                </View>
                              ) : (
                                <View
                                  style={{
                                    backgroundColor: '#FEF2F2',
                                    borderWidth: 1,
                                    borderColor: '#FECACA',
                                    paddingHorizontal: 8.5,
                                    paddingVertical: 3,
                                    borderRadius: 999
                                  }}
                                >
                                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#DC2626' }}>
                                    {t('regClosedBadge')}
                                  </Text>
                                </View>
                              )}
                              {cs.isEditClosed && (
                                <View
                                  style={{
                                    backgroundColor: '#FFFBEB',
                                    borderWidth: 1,
                                    borderColor: '#FDE68A',
                                    paddingHorizontal: 8,
                                    paddingVertical: 3,
                                    borderRadius: 999
                                  }}
                                >
                                  <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#B45309' }}>
                                    {t('regEditClosedBadge')}
                                  </Text>
                                </View>
                              )}
                            </>
                          )}

                          {/* 종목 프리셋 배지 */}
                          {Array.isArray(item.divisions) && item.divisions.length > 0 && (() => {
                            const isQuickInd =
                              item.tournamentPreset === 'quick_individual' ||
                              (item.divisions.length === 1 && item.divisions[0]?.eventType === 'individual');
                            const isQuickTeam =
                              item.tournamentPreset === 'quick_team' ||
                              (item.divisions.length === 1 && item.divisions[0]?.eventType === 'team');
                            const bg = isClosedItem
                              ? '#E2E8F0'
                              : isQuickInd
                              ? '#F0FDFA'
                              : isQuickTeam
                              ? '#EFF6FF'
                              : '#F5F3FF';
                            const bd = isClosedItem
                              ? '#CBD5E1'
                              : isQuickInd
                              ? '#99F6E4'
                              : isQuickTeam
                              ? '#BFDBFE'
                              : '#DDD6FE';
                            const fg = isClosedItem
                              ? '#475569'
                              : isQuickInd
                              ? '#0F766E'
                              : isQuickTeam
                              ? '#1E3A8A'
                              : '#6D28D9';
                            const label = isQuickInd
                              ? t('quickIndBadge')
                              : isQuickTeam
                              ? t('quickTeamBadge')
                              : t('enhancedTourneyBadge');
                            return (
                              <View
                                style={{
                                  backgroundColor: bg,
                                  borderWidth: 1,
                                  borderColor: bd,
                                  paddingHorizontal: 8,
                                  paddingVertical: 2.5,
                                  borderRadius: 999
                                }}
                              >
                                <Text style={{ fontSize: 11, fontWeight: '700', color: fg }}>
                                  {label}
                                </Text>
                              </View>
                            );
                          })()}
                        </View>

                        {/* D-Day 배지 */}
                        {dday && (
                          <View
                            style={{
                              backgroundColor: dday.isToday ? '#DC2626' : '#0F172A',
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              borderRadius: 999
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#FFFFFF' }}>
                              {dday.label}
                            </Text>
                          </View>
                        )}
                      </View>

                      {/* 2행: 대회 제목 */}
                      <Text
                        numberOfLines={2}
                        style={{
                          fontSize: isClosedItem ? 16.5 : 18,
                          fontWeight: isClosedItem ? '700' : '800',
                          color: isClosedItem ? '#475569' : '#0F172A',
                          letterSpacing: -0.3,
                          marginBottom: 10,
                          lineHeight: 24
                        }}
                      >
                        {item.name}
                      </Text>

                      {/* 3행: 날짜 · 장소 · 참가 인원 메타 정보 */}
                      <View
                        style={{
                          flexDirection: 'row',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: 7,
                          marginBottom: d.summary ? 10 : 12
                        }}
                      >
                        <View
                          style={{
                            backgroundColor: isClosedItem ? '#E2E8F0' : '#EFF6FF',
                            paddingVertical: 4,
                            paddingHorizontal: 9,
                            borderRadius: 8
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: '700',
                              color: isClosedItem ? '#475569' : '#1D4ED8'
                            }}
                          >
                            📅 {d.eventDate || t('dateTbd')}
                          </Text>
                        </View>

                        <View
                          style={{
                            backgroundColor: isClosedItem ? '#E2E8F0' : '#ECFDF5',
                            paddingVertical: 4,
                            paddingHorizontal: 9,
                            borderRadius: 8
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              color: isClosedItem ? '#475569' : '#047857',
                              fontWeight: '700'
                            }}
                          >
                            {item.entrySummary
                              ? `👥 개인 ${item.entrySummary.individual || 0}명${
                                  (item.entrySummary.team || 0) > 0 || item.enableTeam
                                    ? ` · 단체 ${item.entrySummary.team || 0}팀`
                                    : ''
                                }`
                              : `${t('confirmedCountText', { count: approvedCnt })}${
                                  isAdmin && pendingCnt > 0
                                    ? t('pendingCountSuffix', { count: pendingCnt })
                                    : ''
                                }`}
                          </Text>
                        </View>

                        {Boolean(d.venue) && (
                          <Text
                            numberOfLines={1}
                            style={{
                              fontSize: 12,
                              fontWeight: '600',
                              color: isClosedItem ? '#64748B' : '#475569',
                              flexShrink: 1
                            }}
                          >
                            📍 {d.venue}
                          </Text>
                        )}
                      </View>

                      {/* 4행: 대회 간략 요약 (있을 때만) */}
                      {Boolean(d.summary) && (
                        <Text
                          numberOfLines={2}
                          style={{
                            fontSize: 12.5,
                            color: isClosedItem ? '#64748B' : '#475569',
                            lineHeight: 19,
                            backgroundColor: isClosedItem ? '#E2E8F0' : '#F8FAFC',
                            paddingVertical: 8,
                            paddingHorizontal: 10,
                            borderRadius: 10,
                            marginBottom: 12
                          }}
                        >
                          {d.summary}
                        </Text>
                      )}

                      {/* 하단 푸터 액션 바 */}
                      <View
                        style={{
                          marginTop: 'auto',
                          paddingTop: 10,
                          borderTopWidth: 1,
                          borderColor: isClosedItem ? '#E2E8F0' : '#F1F5F9',
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: '700',
                            color: isClosedItem
                              ? '#64748B'
                              : isRecruiting
                              ? '#059669'
                              : '#2563EB'
                          }}
                        >
                          {isClosedItem
                            ? lang === 'en'
                              ? '🏆 View Final Results ›'
                              : '🏆 최종 결과 보기 ›'
                            : lang === 'en'
                            ? 'Open Tournament →'
                            : '대회 현황 · 신청 보기 →'}
                        </Text>

                        {isAdmin && (!isClosedItem || isSuperAdmin) && (
                          <TouchableOpacity
                            style={{
                              paddingVertical: 4,
                              paddingHorizontal: 9,
                              borderRadius: 7,
                              backgroundColor: '#FEF2F2',
                              borderWidth: 1,
                              borderColor: '#FECACA'
                            }}
                            onPress={(e) => {
                              e?.stopPropagation?.();
                              handleDeleteTournament(item);
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '700', color: '#DC2626' }}>
                              {t('delete')}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </TouchableOpacity>
                  </View>
                );
              };

              return (
                <>
                  {/* 딥 네이비 대시보드 히어로 배너 (v14.4.1 중복 KPI 배지 제거 · 모바일 버튼 줄바꿈 최적화) */}
                  <View
                    style={{
                      backgroundColor: '#0F172A',
                      borderRadius: 20,
                      borderWidth: 1,
                      borderColor: '#1E293B',
                      paddingVertical: isLobbyWide ? 18 : 16,
                      paddingHorizontal: isLobbyWide ? 22 : 16,
                      marginBottom: 16,
                      shadowColor: '#0F172A',
                      shadowOffset: { width: 0, height: 6 },
                      shadowOpacity: 0.14,
                      shadowRadius: 14,
                      elevation: 4
                    }}
                  >
                    <View
                      style={{
                        flexDirection: isLobbyWide ? 'row' : 'column',
                        alignItems: isLobbyWide ? 'center' : 'stretch',
                        justifyContent: 'space-between',
                        gap: 12
                      }}
                    >
                      <View style={{ flexShrink: 1 }}>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <View
                            style={{
                              backgroundColor: 'rgba(56, 189, 248, 0.16)',
                              borderWidth: 1,
                              borderColor: 'rgba(56, 189, 248, 0.35)',
                              paddingHorizontal: 8,
                              paddingVertical: 2.5,
                              borderRadius: 999
                            }}
                          >
                            <Text style={{ color: '#38BDF8', fontSize: 10.5, fontWeight: '800', letterSpacing: 0.4 }}>
                              TT-MANAGER LIVE
                            </Text>
                          </View>
                          <Text style={{ color: '#94A3B8', fontSize: 12, fontWeight: '600', flexShrink: 1 }}>
                            {t('tourneyListHint')}
                          </Text>
                        </View>
                      </View>

                      {/* 주요 액션 버튼 (운영자: 대회 개설 / 선수 DB / 회원 승인 · 일반: 사전 회원 등록 신청 / 참가선수 로그인) */}
                      {isAdmin ? (
                        <View
                          style={{
                            flexDirection: 'row',
                            flexWrap: 'wrap',
                            alignItems: 'stretch',
                            gap: 8,
                            width: isLobbyWide ? 'auto' : '100%',
                            maxWidth: '100%'
                          }}
                        >
                          <TouchableOpacity
                            style={{
                              flexGrow: isLobbyWide ? 0 : 1,
                              backgroundColor: '#2563EB',
                              paddingVertical: 11,
                              paddingHorizontal: 14,
                              borderRadius: 12,
                              justifyContent: 'center',
                              alignItems: 'center',
                              shadowColor: '#2563EB',
                              shadowOffset: { width: 0, height: 3 },
                              shadowOpacity: 0.35,
                              shadowRadius: 8,
                              elevation: 3
                            }}
                            onPress={() => setLobbyScreen('createEnhanced')}
                          >
                            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }} numberOfLines={1}>
                              {t('createTourneyBtn')}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={{
                              flexGrow: isLobbyWide ? 0 : 1,
                              backgroundColor: 'rgba(255, 255, 255, 0.1)',
                              borderWidth: 1,
                              borderColor: 'rgba(255, 255, 255, 0.22)',
                              paddingVertical: 11,
                              paddingHorizontal: 13,
                              borderRadius: 12,
                              justifyContent: 'center',
                              alignItems: 'center'
                            }}
                            onPress={() => setLobbyScreen('playerDb')}
                          >
                            <Text style={{ color: '#F8FAFC', fontSize: 13, fontWeight: '700' }} numberOfLines={1}>
                              {isLobbyWide
                                ? `${t('playerDbBtn')} (${globalPlayers.length})`
                                : lang === 'en'
                                ? `👥 Player DB (${globalPlayers.length})`
                                : `👥 선수 관리 DB (${globalPlayers.length})`}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={{
                              flexGrow: isLobbyWide ? 0 : 1,
                              backgroundColor:
                                pendingMemberCount > 0 ? '#D97706' : 'rgba(255, 255, 255, 0.1)',
                              borderWidth: 1,
                              borderColor:
                                pendingMemberCount > 0 ? '#F59E0B' : 'rgba(255, 255, 255, 0.22)',
                              paddingVertical: 11,
                              paddingHorizontal: 13,
                              borderRadius: 12,
                              justifyContent: 'center',
                              alignItems: 'center'
                            }}
                            onPress={() => {
                              setMemberRegInitialTab(pendingMemberCount > 0 ? 'manage' : 'apply');
                              setLobbyScreen('memberReg');
                            }}
                          >
                            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }} numberOfLines={1}>
                              {pendingMemberCount > 0
                                ? `⏳ 회원 승인 (${pendingMemberCount})`
                                : '✍️ 회원 등록·승인'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <View
                          style={{
                            flexDirection: 'row',
                            flexWrap: 'wrap',
                            alignItems: 'stretch',
                            gap: 8,
                            width: isLobbyWide ? 'auto' : '100%',
                            maxWidth: '100%'
                          }}
                        >
                          <TouchableOpacity
                            style={{
                              flexGrow: isLobbyWide ? 0 : 1,
                              backgroundColor: '#2563EB',
                              paddingVertical: 10,
                              paddingHorizontal: 14,
                              borderRadius: 12,
                              justifyContent: 'center',
                              alignItems: 'center',
                              minHeight: 48,
                              shadowColor: '#2563EB',
                              shadowOffset: { width: 0, height: 3 },
                              shadowOpacity: 0.35,
                              shadowRadius: 8,
                              elevation: 3
                            }}
                            onPress={() => {
                              setMemberRegInitialTab('apply');
                              setLobbyScreen('memberReg');
                            }}
                          >
                            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }}>
                              ✍️ 회원(선수) 사전 등록 신청
                            </Text>
                          </TouchableOpacity>
                          {!isPlayerScorer && !isStaffScorer && (
                            <TouchableOpacity
                              style={{
                                flexGrow: isLobbyWide ? 0 : 1,
                                backgroundColor: 'rgba(16, 185, 129, 0.2)',
                                borderWidth: 1,
                                borderColor: 'rgba(110, 231, 183, 0.45)',
                                paddingVertical: 8,
                                paddingHorizontal: 14,
                                borderRadius: 12,
                                justifyContent: 'center',
                                alignItems: 'center',
                                minHeight: 48
                              }}
                              onPress={() => openLoginModal('player')}
                            >
                              <Text style={{ color: '#6EE7B7', fontSize: 13, fontWeight: '800', lineHeight: 17 }}>
                                🎯 참가선수 로그인
                              </Text>
                              <Text style={{ color: '#A7F3D0', fontSize: 10.5, fontWeight: '600', marginTop: 1 }}>
                                (셀프점수입력)
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                    </View>
                  </View>

                  {/* v14.3 새 대회 개설 알림 배너 (미확인 신규 대회가 있을 때만 노출) */}
                  {unreadNoticeTournaments.length > 0 && (
                    <View
                      style={{
                        backgroundColor: '#FFFBEB',
                        borderWidth: 1.5,
                        borderColor: '#F59E0B',
                        borderRadius: 14,
                        paddingVertical: 11,
                        paddingHorizontal: 14,
                        marginBottom: 14,
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 200 }}>
                        <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#92400E' }}>
                          🔔 새로 개설된 대회 {unreadNoticeTournaments.length}건이 있습니다!
                        </Text>
                        <Text style={{ fontSize: 12, color: '#B45309', marginTop: 2 }} numberOfLines={1}>
                          {unreadNoticeTournaments
                            .slice(0, 2)
                            .map((x) => x.name)
                            .join(', ')}
                          {unreadNoticeTournaments.length > 2
                            ? ` 외 ${unreadNoticeTournaments.length - 2}건`
                            : ''}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TouchableOpacity
                          style={{
                            backgroundColor: '#D97706',
                            paddingVertical: 7,
                            paddingHorizontal: 12,
                            borderRadius: 9
                          }}
                          onPress={() => setNoticeCenterVisible(true)}
                        >
                          <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>
                            확인 · 바로 신청 →
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={{
                            backgroundColor: '#FFFFFF',
                            borderWidth: 1,
                            borderColor: '#FCD34D',
                            paddingVertical: 7,
                            paddingHorizontal: 10,
                            borderRadius: 9
                          }}
                          onPress={handleMarkAllNoticesSeen}
                        >
                          <Text style={{ color: '#92400E', fontSize: 11.5, fontWeight: '700' }}>
                            읽음
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {/* 필터 탭 + 빠른 검색 + 목록 새로고침 통합 바 */}
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      marginBottom: 14
                    }}
                  >
                    {/* 상태 필터 세그먼트 */}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {[
                        {
                          key: 'all',
                          label: lang === 'en' ? `All (${tournaments.length})` : `전체 (${tournaments.length})`,
                          activeBg: '#0F172A'
                        },
                        {
                          key: 'active',
                          label:
                            lang === 'en'
                              ? `🟢 Open · Live (${allActiveTourneys.length})`
                              : `🟢 신청 · 진행 중 (${allActiveTourneys.length})`,
                          activeBg: '#059669'
                        },
                        {
                          key: 'closed',
                          label:
                            lang === 'en'
                              ? `🏁 Closed (${allClosedTourneys.length})`
                              : `🏁 종료된 대회 (${allClosedTourneys.length})`,
                          activeBg: '#475569'
                        }
                      ].map((tab) => {
                        const active = lobbyFilter === tab.key;
                        return (
                          <TouchableOpacity
                            key={tab.key}
                            onPress={() => setLobbyFilter(tab.key)}
                            style={{
                              paddingVertical: 7.5,
                              paddingHorizontal: 13,
                              borderRadius: 999,
                              backgroundColor: active ? tab.activeBg : '#FFFFFF',
                              borderWidth: 1,
                              borderColor: active ? tab.activeBg : '#CBD5E1'
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 12.5,
                                fontWeight: '700',
                                color: active ? '#FFFFFF' : '#334155'
                              }}
                            >
                              {tab.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {/* 우측 검색창(4개 이상일 때) + 새로고침 */}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexGrow: isLobbyWide ? 0 : 1 }}>
                      {tournaments.length >= 4 && (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            backgroundColor: '#FFFFFF',
                            borderWidth: 1,
                            borderColor: '#CBD5E1',
                            borderRadius: 999,
                            paddingHorizontal: 11,
                            minWidth: isLobbyWide ? 190 : 140,
                            flex: isLobbyWide ? 0 : 1
                          }}
                        >
                          <Text style={{ fontSize: 12, marginRight: 5 }}>🔍</Text>
                          <TextInput
                            value={lobbySearch}
                            onChangeText={setLobbySearch}
                            placeholder={lang === 'en' ? 'Search event...' : '대회명 · 장소 검색'}
                            placeholderTextColor="#94A3B8"
                            style={{
                              flex: 1,
                              paddingVertical: 6.5,
                              fontSize: 12.5,
                              color: '#0F172A'
                            }}
                          />
                          {lobbySearch.length > 0 && (
                            <TouchableOpacity onPress={() => setLobbySearch('')}>
                              <Text style={{ color: '#64748B', fontSize: 12, fontWeight: '700' }}>✕</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}

                      <TouchableOpacity
                        disabled={lobbyRefreshing}
                        style={{
                          backgroundColor: '#FFFFFF',
                          borderWidth: 1,
                          borderColor: '#CBD5E1',
                          paddingVertical: 7,
                          paddingHorizontal: 12,
                          borderRadius: 999,
                          opacity: lobbyRefreshing ? 0.6 : 1
                        }}
                        onPress={fetchTournamentsList}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '700', color: '#334155' }}>
                          {lobbyRefreshing ? t('savingInProgress') : t('refreshListBtn')}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {tournaments.length === 0 ? (
                    <View style={[styles.cardBox, { alignItems: 'center', paddingVertical: 42 }]}>
                      <Text style={{ fontSize: 32, marginBottom: 8 }}>🏓</Text>
                      <Text style={{ fontSize: 15, fontWeight: '700', color: '#334155', marginBottom: 6 }}>
                        {t('noTournamentsYet')}
                      </Text>
                      {isAdmin ? (
                        <Text style={{ fontSize: 13, color: '#2563EB' }}>
                          {t('noTournamentsAdminHint')}
                        </Text>
                      ) : (
                        <Text style={{ fontSize: 12.5, color: '#64748B' }}>
                          {t('noTournamentsGuestHint')}
                        </Text>
                      )}
                    </View>
                  ) : (
                    <>
                      {/* 1) 신청 · 진행 중인 대회 섹션 */}
                      {showActiveSection && (
                        <View style={{ marginBottom: showClosedSection && (closedTourneys.length > 0 || lobbyFilter === 'closed') ? 18 : 0 }}>
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 8,
                              marginBottom: 10,
                              paddingHorizontal: 2
                            }}
                          >
                            <View
                              style={{
                                width: 9,
                                height: 9,
                                borderRadius: 5,
                                backgroundColor: '#10B981'
                              }}
                            />
                            <Text style={{ fontSize: 14.5, fontWeight: '800', color: '#065F46' }}>
                              {lang === 'en'
                                ? `Open & Ongoing Tournaments (${activeTourneys.length})`
                                : `신청 · 진행 중인 대회 (${activeTourneys.length}개)`}
                            </Text>
                          </View>

                          {activeTourneys.length === 0 ? (
                            <View
                              style={[
                                styles.cardBox,
                                {
                                  alignItems: 'center',
                                  paddingVertical: 24,
                                  backgroundColor: '#FFFFFF'
                                }
                              ]}
                            >
                              <Text style={{ fontSize: 13, color: '#64748B' }}>
                                {q
                                  ? lang === 'en'
                                    ? 'No matching active tournaments.'
                                    : '검색어와 일치하는 신청·진행 중인 대회가 없습니다.'
                                  : lang === 'en'
                                  ? 'No active tournaments at the moment.'
                                  : '현재 신청 또는 진행 중인 대회가 없습니다.'}
                              </Text>
                            </View>
                          ) : (
                            <View
                              style={{
                                flexDirection: 'row',
                                flexWrap: 'wrap',
                                justifyContent: 'space-between',
                                gap: 12
                              }}
                            >
                              {activeTourneys.map(renderTournamentCard)}
                            </View>
                          )}
                        </View>
                      )}

                      {/* 2) 종료된 대회 섹션 (회색 톤 구분 + 접기/펼치기 지원) */}
                      {showClosedSection && (closedTourneys.length > 0 || lobbyFilter === 'closed') && (
                        <View
                          style={{
                            marginTop: showActiveSection ? 6 : 0,
                            paddingTop: showActiveSection ? 16 : 0,
                            borderTopWidth: showActiveSection ? 1 : 0,
                            borderColor: '#CBD5E1'
                          }}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              marginBottom: 10,
                              paddingHorizontal: 2
                            }}
                          >
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                              <View
                                style={{
                                  width: 9,
                                  height: 9,
                                  borderRadius: 5,
                                  backgroundColor: '#94A3B8'
                                }}
                              />
                              <Text style={{ fontSize: 14.5, fontWeight: '800', color: '#64748B' }}>
                                {lang === 'en'
                                  ? `Completed Tournaments (${closedTourneys.length})`
                                  : `종료된 대회 (${closedTourneys.length}개)`}
                              </Text>
                            </View>

                            {lobbyFilter === 'all' && closedTourneys.length > 0 && (
                              <TouchableOpacity
                                onPress={() => setClosedSectionCollapsed((v) => !v)}
                                style={{
                                  backgroundColor: '#E2E8F0',
                                  paddingVertical: 4.5,
                                  paddingHorizontal: 11,
                                  borderRadius: 999
                                }}
                              >
                                <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#475569' }}>
                                  {closedSectionCollapsed
                                    ? lang === 'en'
                                      ? 'Show ▼'
                                      : '펼치기 ▼'
                                    : lang === 'en'
                                    ? 'Hide ▲'
                                    : '접기 ▲'}
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>

                          {closedTourneys.length === 0 ? (
                            <View
                              style={[
                                styles.cardBox,
                                {
                                  alignItems: 'center',
                                  paddingVertical: 24,
                                  backgroundColor: '#F1F5F9',
                                  borderColor: '#CBD5E1',
                                  shadowOpacity: 0,
                                  elevation: 0
                                }
                              ]}
                            >
                              <Text style={{ fontSize: 13, color: '#64748B' }}>
                                {q
                                  ? lang === 'en'
                                    ? 'No matching completed tournaments.'
                                    : '검색어와 일치하는 종료된 대회가 없습니다.'
                                  : lang === 'en'
                                  ? 'No completed tournaments yet.'
                                  : '종료된 대회가 없습니다.'}
                              </Text>
                            </View>
                          ) : (
                            !(lobbyFilter === 'all' && closedSectionCollapsed) && (
                              <View
                                style={{
                                  flexDirection: 'row',
                                  flexWrap: 'wrap',
                                  justifyContent: 'space-between',
                                  gap: 12
                                }}
                              >
                                {closedTourneys.map(renderTournamentCard)}
                              </View>
                            )
                          )}
                        </View>
                      )}
                    </>
                  )}
                </>
              );
            })()}

            {/* 하단 푸터를 화면 맨 아래 끝으로 밀어주는 여백 */}
            <View style={{ flex: 1, minHeight: 32 }} />

            {/* 하단 푸터: 앱 사용 설명서 + 저작권 표시 */}
            <View
              style={{
                borderTopWidth: 1,
                borderColor: '#e8ecf1',
                paddingTop: 18,
                paddingBottom: 8,
                alignItems: 'center',
                gap: 12
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 10 }}>
                <TouchableOpacity
                  style={{
                    backgroundColor: '#f1f5fb',
                    borderWidth: 1,
                    borderColor: '#d2e3fc',
                    paddingVertical: 10,
                    paddingHorizontal: 22,
                    borderRadius: 22
                  }}
                  onPress={() => setLobbyScreen('manual')}
                >
                  <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1A73E8' }}>
                    {t('manualBtn')}
                  </Text>
                </TouchableOpacity>
                {!isAdmin && !isStaffScorer && !isPlayerScorer && (
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#ECFDF5',
                      borderWidth: 1,
                      borderColor: '#A7F3D0',
                      paddingVertical: 10,
                      paddingHorizontal: 18,
                      borderRadius: 22
                    }}
                    onPress={() => setLobbyScreen('roleGate')}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '700', color: '#047857' }}>
                      🧭 역할 선택 안내
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderWidth: 1,
                    borderColor: '#CBD5E1',
                    paddingVertical: 10,
                    paddingHorizontal: 18,
                    borderRadius: 22
                  }}
                  onPress={() => setLang((prev) => (prev === 'ko' ? 'en' : 'ko'))}
                >
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#475569' }}>
                    🌐 {t('langSwitch')}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={{ alignItems: 'center', gap: 3 }}>
                <Text style={{ fontSize: 12, color: '#666', fontWeight: '600', textAlign: 'center' }}>
                  © 2026 TT-Manager. All rights reserved.
                </Text>
                <Text style={{ fontSize: 11, color: '#999', textAlign: 'center' }}>
                  Designed by Buyeo Goodtrae TT Club
                </Text>
              </View>
            </View>
          </ScrollView>
        </View>
      );
    }

    // ---------------------------------------------------------
    // B. 대회 선택 후 — 상단 4대 메뉴(메인 / 신청·조회·수정 / 전체 대진표 현황 / 대회보기)
    // ---------------------------------------------------------
    const activeRegCloseState = getRegistrationCloseState(activeTournament);
    const isRegScreenBlockedForGuest =
      !isAdmin &&
      (isTournamentClosed || (activeRegCloseState.isRegClosed && activeRegCloseState.isEditClosed));

    const handleSelectTopTab = (nextTab, opts = null) => {
      if (nextTab === 'registration' && isRegScreenBlockedForGuest) {
        showNotice(
          '접수 · 조회 마감 안내',
          '참가 신청 및 신청 조회가 모두 마감되어 접근할 수 없습니다.\n대진현황 또는 대회보기를 이용해 주세요.'
        );
        return;
      }
      if (nextTab === 'registration') {
        setRegInitialSubTab(opts?.regSubTab || null);
      }
      setActiveTourneyTab(nextTab);
      if (nextTab !== 'play') {
        setPlayMenuCollapsed(false);
      }
      if (nextTab !== 'tableBoard') {
        setTableBoardScoreboardMode(false);
        setTableMenuCollapsed(false);
      }
      if (nextTab === 'play') {
        // v10-3: 단체전·오픈 대회는 대회보기 클릭 시 편성된 부서 통합 화면으로 바로 직행
        setPlaySubView(isEnhancedTournament ? 'teamDivision' : 'hub');
      }
    };

    const handleBackToTournamentList = () => {
      clearDeepLinkQueryOnWeb();
      setSelectedTournamentId(null);
      setActiveTourneyTab('overview');
      setPlaySubView('hub');
      setPlayMenuCollapsed(false);
      setTableMenuCollapsed(false);
      setTableBoardScoreboardMode(false);
    };

    const pendingCount = isEnhancedTournament
      ? (individualEntries || []).filter((e) => e.status === 'pending').length +
        (teamEntries || []).filter((e) => e.status === 'pending').length
      : (activeTournament.registrations || []).filter((r) => r.status === 'pending').length;

    // 내 경기 홈에서 특정 경기·조·토너먼트 카드 클릭 시 해당 점수 입력 화면으로 즉시 딥링크 이동
    const handleOpenMatchPlay = (focusTarget) => {
      if (!focusTarget) {
        handleSelectTopTab('play');
        return;
      }
      setPlayFocusTarget({ ...focusTarget, ts: Date.now() });
      setActiveTourneyTab('play');
      setPlayMenuCollapsed(false);
      if (isEnhancedTournament) {
        setPlaySubView('teamDivision');
      } else {
        setPlaySubView(
          focusTarget.stage === 'tournament' || focusTarget.stage === 'knockout'
            ? 'tournament'
            : 'league'
        );
      }
    };

    // 메뉴 0 (참가선수 PIN 로그인 전용): 🎯 내 경기 홈 (대회 현황 · 내 조 · 내 경기 바로가기)
    if (activeTourneyTab === 'myHome' && isPlayerScorer) {
      const openTournamentsList = (tournaments || []).filter((item) => item && !item.isClosed);
      return (
        <ParticipantHomeScreen
          db={db}
          tournament={activeTournament}
          allActiveTournaments={openTournamentsList}
          onSwitchTournament={(nextId) => {
            setSelectedTournamentId(nextId);
            setActiveTourneyTab('myHome');
            setPlayFocusTarget(null);
          }}
          playerScorer={playerScorer}
          isEnhancedTournament={isEnhancedTournament}
          groupAssignmentsMap={groupAssignmentsMap}
          individualEntries={individualEntries}
          teamEntries={teamEntries}
          tableLookupMap={tableLookupMap}
          tableBoardHasTwoFloors={tableBoardHasTwoFloors}
          shouldUseLiveSync={shouldUseLiveSync}
          lastTourneySyncAt={lastTourneySyncAt}
          allowLeagueSelfScore={allowLeagueSelfScore}
          allowTourneySelfScore={allowTourneySelfScore}
          pendingCount={0}
          unreadNoticeCount={unreadNoticeTournaments.length}
          onOpenNoticeCenter={() => setNoticeCenterVisible(true)}
          onSelectTab={handleSelectTopTab}
          onOpenMatchPlay={handleOpenMatchPlay}
          onBackToList={handleBackToTournamentList}
        />
      );
    }

    // 메뉴 1: 메인 (대회 현황 페이지)
    if (activeTourneyTab === 'overview') {
      return (
        <TournamentOverviewScreen
          tournament={activeTournament}
          pendingCount={isAdmin ? pendingCount : 0}
          onUpdateTournamentInfo={handleUpdateTournamentInfo}
          onUpdateTournamentSchedule={handleUpdateTournamentSchedule}
          onOpenInviteModal={(tObj) => handleOpenInviteModal(tObj, false)}
          onSelectTab={handleSelectTopTab}
          onBackToList={handleBackToTournamentList}
        />
      );
    }

    const userRoleDocForTeam = {
      role: isSuperAdmin ? 'superAdmin' : userRole,
      isAdmin,
      name: userProfileName || currentUser?.email || ''
    };

    const teamPinSession = playerScorer ? { ...playerScorer, verified: true } : null;
    const handleSetTeamPinSession = (session) => {
      if (!session) {
        setPlayerScorer(null);
        return;
      }
      setPlayerScorer({
        name: session.name,
        pin: session.pin || '',
        playerId: session.playerId || null,
        teamId: session.teamId || null,
        teamName: session.teamName || '',
        groupId: session.groupId || null,
        groupName: session.groupName || '',
        scope: session.scope || 'own',
        source: 'teamPin',
        verified: true,
        tournamentId: activeTournament.id
      });
    };

    // 메뉴 2: 단일 통합 [신청 / 조회 / 수정] 화면 (신청·조회 모두 마감 시 관람자/참가자 접근 차단)
    if (activeTourneyTab === 'registration') {
      if (isRegScreenBlockedForGuest) {
        return (
          <View style={styles.screenContainer}>
            <TournamentTopNavBar
              activeTab="overview"
              onSelectTab={handleSelectTopTab}
              onBackToList={handleBackToTournamentList}
              tournamentName={activeTournament.name}
              pendingCount={0}
              isEnhancedTournament={isEnhancedTournament}
            />
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
              <View
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: 16,
                  padding: 24,
                  maxWidth: 440,
                  width: '100%',
                  borderWidth: 1.5,
                  borderColor: '#FCA5A5',
                  alignItems: 'center'
                }}
              >
                <Text style={{ fontSize: 32, marginBottom: 8 }}>🔒</Text>
                <Text style={{ fontSize: 17, fontWeight: '800', color: '#B91C1C', marginBottom: 6, textAlign: 'center' }}>
                  참가 신청 및 신청 조회가 마감되었습니다
                </Text>
                <Text style={{ fontSize: 13, color: '#475569', textAlign: 'center', lineHeight: 20, marginBottom: 16 }}>
                  마감 이후에는 관람자 및 참가자는 신청·조회 화면에 접속할 수 없습니다.{'\n'}
                  아래 버튼으로 대진현황 또는 실시간 대회보기로 이동해 주세요.
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, width: '100%' }}>
                  <TouchableOpacity
                    style={{ flex: 1, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
                    onPress={() => handleSelectTopTab('bracketOverview')}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#1D4ED8' }}>📊 대진현황</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{ flex: 1, backgroundColor: '#2563EB', paddingVertical: 11, borderRadius: 10, alignItems: 'center' }}
                    onPress={() => handleSelectTopTab('play')}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#FFFFFF' }}>🏓 대회보기 →</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>
        );
      }

      if (isEnhancedTournament) {
        return (
          <View style={styles.screenContainer}>
            <TournamentTopNavBar
              activeTab="registration"
              onSelectTab={handleSelectTopTab}
              onBackToList={handleBackToTournamentList}
              tournamentName={activeTournament.name}
              pendingCount={isAdmin ? pendingCount : 0}
              isEnhancedTournament={isEnhancedTournament}
            />
            <TeamRegistrationScreen
              db={db}
              tournament={activeTournament}
              isAdmin={isAdmin}
              initialSubTab={regInitialSubTab}
              playerDB={globalPlayers}
              individualEntries={individualEntries}
              teamEntries={teamEntries}
              onSyncPlayersToDb={syncTeamEntriesToGlobalDb}
              onUpdateRegistrationControls={handleUpdateRegistrationControls}
              onNavigateTab={(tabKey) => handleSelectTopTab(tabKey)}
              onRegistered={null}
            />
          </View>
        );
      }

      return (
        <TournamentRegistrationScreen
          tournament={activeTournament}
          onUpdateRegistrations={handleUpdateRegistrations}
          onUpdateRegistrationControls={handleUpdateRegistrationControls}
          onSelectTab={handleSelectTopTab}
          onBackToList={handleBackToTournamentList}
        />
      );
    }

    // 메뉴 2-B (운영자 전용 · 단체전/다중부서): [구조화·매칭] 1단계 경기 구조화 ↔ 2단계 선수·팀 매칭
    if (activeTourneyTab === 'operation' && isAdmin && isEnhancedTournament && !isTournamentClosed) {
      return (
        <View style={styles.screenContainer}>
          <TournamentTopNavBar
            activeTab="operation"
            onSelectTab={handleSelectTopTab}
            onBackToList={handleBackToTournamentList}
            tournamentName={activeTournament.name}
            pendingCount={pendingCount}
            isEnhancedTournament={isEnhancedTournament}
          />
          <View style={{ flexDirection: 'row', backgroundColor: '#EFF6FF', padding: 6, gap: 6, borderBottomWidth: 1, borderColor: '#DBEAFE' }}>
            <TouchableOpacity
              style={{
                flex: 1,
                paddingVertical: 8,
                paddingHorizontal: 4,
                borderRadius: 8,
                alignItems: 'center',
                backgroundColor: operationStep === 'structure' ? '#1D4ED8' : '#FFFFFF'
              }}
              onPress={() => setOperationStep('structure')}
            >
              <Text numberOfLines={1} style={{ fontSize: 11.5, fontWeight: '700', color: operationStep === 'structure' ? '#FFFFFF' : '#334155' }}>
                1. 경기 구조화
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={{
                flex: 1,
                paddingVertical: 8,
                paddingHorizontal: 4,
                borderRadius: 8,
                alignItems: 'center',
                backgroundColor: operationStep === 'assignment' ? '#1D4ED8' : '#FFFFFF'
              }}
              onPress={() => setOperationStep('assignment')}
            >
              <Text numberOfLines={1} style={{ fontSize: 11.5, fontWeight: '700', color: operationStep === 'assignment' ? '#FFFFFF' : '#334155' }}>
                2. 선수·팀 매칭
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={{
                flex: 1,
                paddingVertical: 8,
                paddingHorizontal: 4,
                borderRadius: 8,
                alignItems: 'center',
                backgroundColor: operationStep === 'knockoutSetup' ? '#0F766E' : '#FFFFFF'
              }}
              onPress={() => setOperationStep('knockoutSetup')}
            >
              <Text numberOfLines={1} style={{ fontSize: 11.5, fontWeight: '700', color: operationStep === 'knockoutSetup' ? '#FFFFFF' : '#334155' }}>
                3. 본선 토너먼트 설정
              </Text>
            </TouchableOpacity>
          </View>

          {operationStep === 'structure' ? (
            <MatchStructureScreen
              db={db}
              tournament={activeTournament}
              individualEntries={individualEntries}
              teamEntries={teamEntries}
              onNextToMatching={() => setOperationStep('assignment')}
            />
          ) : operationStep === 'assignment' ? (
            <MatchAssignmentScreen
              db={db}
              tournament={activeTournament}
              structures={activeTournament.matchStructures || []}
              individualEntries={individualEntries}
              teamEntries={teamEntries}
              playerDB={globalPlayers}
              existingAssignmentsMap={groupAssignmentsMap}
              onGoToKnockoutSetup={() => setOperationStep('knockoutSetup')}
              onConfirmMatches={() => {
                setActiveTourneyTab('play');
                setPlaySubView('teamDivision');
              }}
            />
          ) : (
            <MatchKnockoutSetupScreen
              db={db}
              tournament={activeTournament}
              structures={activeTournament.matchStructures || []}
              existingAssignmentsMap={groupAssignmentsMap}
              onGoToPlay={() => {
                setActiveTourneyTab('play');
                setPlaySubView('teamDivision');
              }}
            />
          )}
        </View>
      );
    }

    // 메뉴 3: 전체 대진표 현황 (1조: 홍길동1, 김철수2... + 오픈·단체전 부서별 편성 표)
    if (activeTourneyTab === 'bracketOverview') {
      return (
        <TournamentBracketOverviewScreen
          tournament={activeTournament}
          groupAssignmentsMap={groupAssignmentsMap}
          pendingCount={isAdmin ? pendingCount : 0}
          onSelectTab={handleSelectTopTab}
          onBackToList={handleBackToTournamentList}
        />
      );
    }

    // 메뉴 4-B: 테이블 현황 관리 (코트 배정판 · 전광판 · 자동 호출)
    if (
      activeTourneyTab === 'tableBoard' &&
      Boolean(activeTournament?.enableTableBoard || activeTournament?.details?.enableTableBoard)
    ) {
      return (
        <View style={styles.screenContainer}>
          {!tableBoardScoreboardMode && !tableMenuCollapsed && (
            <TournamentTopNavBar
              activeTab="tableBoard"
              onSelectTab={handleSelectTopTab}
              onBackToList={handleBackToTournamentList}
              tournamentName={activeTournament.name}
              pendingCount={isAdmin ? pendingCount : 0}
              isEnhancedTournament={isEnhancedTournament}
              enableTableBoard={true}
            />
          )}
          <TableBoardScreen
            db={db}
            tournament={activeTournament}
            groupAssignmentsMap={groupAssignmentsMap}
            playerDB={globalPlayers}
            isAdmin={isAdmin}
            isStaffScorer={isStaffScorer}
            actorName={scorerDisplayName || userProfileName || '운영자'}
            shouldUseLiveSync={shouldUseLiveSync}
            lastTourneySyncAt={lastTourneySyncAt}
            scoreboardMode={tableBoardScoreboardMode}
            standaloneScoreboard={false}
            menuCollapsed={tableMenuCollapsed}
            onToggleMenuCollapsed={() => setTableMenuCollapsed((v) => !v)}
            onOpenScoreboardWindow={handleOpenScoreboardWindow}
            onToggleScoreboardMode={() => setTableBoardScoreboardMode((v) => !v)}
          />
        </View>
      );
    }

    // 메뉴 5: 대회 결과 (단체전·개인전 다중부서 및 기존 단일대회 최종 입상 결과 & 종료 잠금)
    if (activeTourneyTab === 'results') {
      return (
        <TournamentResultsScreen
          tournament={activeTournament}
          groupAssignmentsMap={groupAssignmentsMap}
          pendingCount={isAdmin ? pendingCount : 0}
          onSelectTab={handleSelectTopTab}
          onBackToList={handleBackToTournamentList}
          onCloseTournament={handleCloseTournament}
          onReopenTournament={handleReopenTournament}
        />
      );
    }

    // 메뉴 4: 대회보기 (단체전·다중부서 통합 / 리그전 / 토너먼트 / 선수 DB / 사용설명서)
    if (playSubView === 'teamDivision' && isEnhancedTournament) {
      return (
        <View style={styles.screenContainer}>
          {!playMenuCollapsed && (
            <TournamentTopNavBar
              activeTab="play"
              onSelectTab={handleSelectTopTab}
              onBackToList={handleBackToTournamentList}
              tournamentName={activeTournament.name}
              pendingCount={isAdmin ? pendingCount : 0}
              isEnhancedTournament={isEnhancedTournament}
            />
          )}
          <DivisionPlayRouter
            db={db}
            tournament={activeTournament}
            isEnhancedTournament={isEnhancedTournament}
            initialViewMode="auto"
            groupAssignmentsMap={groupAssignmentsMap}
            authUser={currentUser}
            userRoleDoc={userRoleDocForTeam}
            playerDB={globalPlayers}
            pinSession={teamPinSession}
            setPinSession={handleSetTeamPinSession}
            LegacyIndividualLeagueScreen={LeagueScreen}
            LegacyIndividualBracketScreen={TournamentScreen}
            menuCollapsed={playMenuCollapsed}
            onToggleMenuCollapsed={() => setPlayMenuCollapsed((v) => !v)}
            initialFocus={playFocusTarget}
            onBackToHub={() => setPlaySubView('hub')}
            onGoToMatching={() => {
              setPlayMenuCollapsed(false);
              setActiveTourneyTab('operation');
              setOperationStep('assignment');
            }}
          />
        </View>
      );
    }

    if (playSubView === 'league') {
      return (
        <View style={styles.screenContainer}>
          {!playMenuCollapsed && (
            <TournamentTopNavBar
              activeTab="play"
              onSelectTab={handleSelectTopTab}
              onBackToList={handleBackToTournamentList}
              tournamentName={activeTournament.name}
              pendingCount={isAdmin ? pendingCount : 0}
            />
          )}
          <LeagueScreen initialFocus={playFocusTarget} onBack={() => setPlaySubView('hub')} />
        </View>
      );
    }

    if (playSubView === 'tournament') {
      return (
        <View style={styles.screenContainer}>
          {!playMenuCollapsed && (
            <TournamentTopNavBar
              activeTab="play"
              onSelectTab={handleSelectTopTab}
              onBackToList={handleBackToTournamentList}
              tournamentName={activeTournament.name}
              pendingCount={isAdmin ? pendingCount : 0}
            />
          )}
          <TournamentScreen initialFocus={playFocusTarget} onBack={() => setPlaySubView('hub')} />
        </View>
      );
    }

    if (playSubView === 'playerDb' && isAdmin) {
      return (
        <View style={styles.screenContainer}>
          <TournamentTopNavBar
            activeTab="play"
            onSelectTab={handleSelectTopTab}
            onBackToList={handleBackToTournamentList}
            tournamentName={activeTournament.name}
            pendingCount={isAdmin ? pendingCount : 0}
          />
          <PlayerManagerScreen
            globalPlayers={globalPlayers}
            setGlobalPlayers={saveGlobalPlayers}
            globalClubs={globalClubs}
            setGlobalClubs={saveGlobalClubs}
            onRenameGlobalPlayer={handleRenameGlobalPlayer}
            onBack={() => setPlaySubView('hub')}
          />
        </View>
      );
    }

    if (playSubView === 'manual' && ManualScreen) {
      return (
        <View style={styles.screenContainer}>
          <TournamentTopNavBar
            activeTab="play"
            onSelectTab={handleSelectTopTab}
            onBackToList={handleBackToTournamentList}
            tournamentName={activeTournament.name}
            pendingCount={isAdmin ? pendingCount : 0}
          />
          <ManualScreen onBack={() => setPlaySubView('hub')} />
        </View>
      );
    }

    // '대회보기(play)' 기본 허브 화면
    const leagueBtnLabel = isTournamentClosed
      ? t('leagueSpectateBtn')
      : isAdmin
      ? t('leagueBtn')
      : isScorer
      ? t('leagueScoreBtn')
      : t('leagueSpectateBtn');
    const tourneyBtnLabel = isTournamentClosed
      ? t('tournamentSpectateBtn')
      : isAdmin
      ? t('tournamentBtn')
      : isScorer
      ? t('tournamentScoreBtn')
      : t('tournamentSpectateBtn');

    return (
      <View style={styles.screenContainer}>
        <TournamentTopNavBar
          activeTab="play"
          onSelectTab={handleSelectTopTab}
          onBackToList={handleBackToTournamentList}
          tournamentName={activeTournament.name}
          pendingCount={isAdmin ? pendingCount : 0}
        />

        <ScrollView contentContainerStyle={styles.homeContainer}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              backgroundColor: '#EFF6FF',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 12
            }}
          >
            <Text style={{ fontSize: 34 }}>🏓</Text>
          </View>
          <Text style={[styles.mainTitle, { textAlign: 'center', marginBottom: 10 }]}>
            {activeTournament.name}
          </Text>

          <View
            style={[
              styles.dashboardLockSummaryPill,
              isTournamentClosed && { backgroundColor: '#1E293B', borderColor: '#0F172A' }
            ]}
          >
            <Text
              style={[
                styles.dashboardLockSummaryText,
                isTournamentClosed && { color: '#FFFFFF' }
              ]}
            >
              {isTournamentClosed
                ? t('tourneyClosedBanner')
                : isAdmin
                ? t('playModeAdminPill')
                : isPlayerScorer
                ? playerScorer.scope === 'all'
                  ? t('playModePlayerAllPill', { name: playerScorer.name })
                  : t('playModePlayerOwnPill', { name: playerScorer.name })
                : isScorer
                ? t('playModeScorerPill')
                : t('playModeSpectatorPill')}
            </Text>
          </View>

          {isEnhancedTournament && (
            <TouchableOpacity
              style={[styles.hubCardBtn, { borderColor: '#C4B5FD', backgroundColor: '#FAF5FF' }]}
              activeOpacity={0.8}
              onPress={() => setPlaySubView('teamDivision')}
            >
              <View style={[styles.hubCardIconBox, { backgroundColor: '#EDE9FE' }]}>
                <Text style={{ fontSize: 20 }}>🤝</Text>
              </View>
              <Text style={{ flex: 1, fontSize: 16, fontWeight: '800', color: '#5B21B6' }}>
                {t('teamDivisionBtn').replace(/^🤝\s*/, '')}
              </Text>
              <Text style={{ fontSize: 20, color: '#7C3AED' }}>›</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.hubCardBtn}
            activeOpacity={0.8}
            onPress={() => setPlaySubView('league')}
          >
            <View style={[styles.hubCardIconBox, { backgroundColor: '#EFF6FF' }]}>
              <Text style={{ fontSize: 20 }}>🔄</Text>
            </View>
            <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: '#0F172A' }}>
              {leagueBtnLabel.replace(/^🔄\s*/, '')}
            </Text>
            <Text style={{ fontSize: 20, color: '#94A3B8' }}>›</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.hubCardBtn}
            activeOpacity={0.8}
            onPress={() => setPlaySubView('tournament')}
          >
            <View style={[styles.hubCardIconBox, { backgroundColor: '#ECFDF5' }]}>
              <Text style={{ fontSize: 20 }}>🏆</Text>
            </View>
            <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: '#0F172A' }}>
              {tourneyBtnLabel.replace(/^🏆\s*/, '')}
            </Text>
            <Text style={{ fontSize: 20, color: '#94A3B8' }}>›</Text>
          </TouchableOpacity>

          {isAdmin && (
            <TouchableOpacity
              style={styles.hubCardBtn}
              activeOpacity={0.8}
              onPress={() => setPlaySubView('playerDb')}
            >
              <View style={[styles.hubCardIconBox, { backgroundColor: '#F5F3FF' }]}>
                <Text style={{ fontSize: 20 }}>👥</Text>
              </View>
              <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: '#0F172A' }}>
                {t('playerDbBtn').replace(/^👥\s*/, '')} ({globalPlayers.length})
              </Text>
              <Text style={{ fontSize: 20, color: '#94A3B8' }}>›</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.manualMenuBtn}
            onPress={() => setPlaySubView('manual')}
          >
            <Text style={styles.manualMenuBtnText}>{t('manualBtn')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  };

  return (
    <TranslationContext.Provider value={{ lang, setLang, t }}>
      <AuthContext.Provider value={authContextValue}>
        <TournamentContext.Provider value={tournamentContextValue}>
          <SafeAreaView style={styles.safeArea}>
            <StatusBar barStyle="dark-content" backgroundColor="#fff" />
            <View style={styles.container}>
              {/* 카카오톡·네이버·밴드 인앱 브라우저 감지 -> 외부 브라우저(Chrome/Safari) 원터치 전환 배너 */}
              {inAppInfo.isInApp && !inAppBannerDismissed && !standaloneScoreboard && (
                <View
                  style={{
                    backgroundColor: '#0F172A',
                    borderBottomWidth: 1,
                    borderColor: '#334155',
                    paddingVertical: 9,
                    paddingHorizontal: 14,
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8
                  }}
                >
                  <View style={{ flex: 1, minWidth: 200 }}>
                    <Text style={{ color: '#FDE047', fontSize: 12, fontWeight: '800' }}>
                      {t('inAppBannerTitle', { app: inAppInfo.appName || '인앱' })}
                    </Text>
                    <Text style={{ color: '#CBD5E1', fontSize: 11, marginTop: 2, lineHeight: 16 }}>
                      {t('inAppBannerDesc')}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <TouchableOpacity
                      style={{
                        backgroundColor: '#2563EB',
                        paddingHorizontal: 11,
                        paddingVertical: 7,
                        borderRadius: 8
                      }}
                      onPress={() => {
                        const res = openInExternalBrowser();
                        if (res?.needsManualGuide) {
                          showNotice(t('inAppIosGuideTitle'), t('inAppIosGuideMsg'));
                        }
                      }}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' }}>
                        {t('inAppOpenExternalBtn')}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{
                        backgroundColor: 'rgba(255,255,255,0.14)',
                        paddingHorizontal: 8,
                        paddingVertical: 7,
                        borderRadius: 8
                      }}
                      onPress={() => setInAppBannerDismissed(true)}
                    >
                      <Text style={{ color: '#E2E8F0', fontSize: 11.5, fontWeight: '700' }}>✕</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
              {renderMainContent()}
              {saveToast && (
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    bottom: 24,
                    left: 20,
                    right: 20,
                    alignItems: 'center',
                    zIndex: 9999
                  }}
                >
                  <View
                    style={{
                      backgroundColor: saveToast.type === 'error' ? '#DC2626' : '#0F172A',
                      paddingVertical: 10,
                      paddingHorizontal: 18,
                      borderRadius: 999,
                      shadowColor: '#000',
                      shadowOffset: { width: 0, height: 3 },
                      shadowOpacity: 0.2,
                      shadowRadius: 6,
                      elevation: 5
                    }}
                  >
                    <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
                      {saveToast.text}
                    </Text>
                  </View>
                </View>
              )}
            </View>

            {/* 새 대회 개설 모달 (운영자 이상) */}
            <TournamentFormModal
              visible={createTourneyModalVisible}
              onClose={() => setCreateTourneyModalVisible(false)}
              initialData={null}
              onSubmit={handleCreateTournament}
            />

            {/* 운영자/스태프 로그인·신청 및 선수 간편 PIN 로그인 모달 */}
            <Modal
              visible={loginModalVisible}
              transparent
              animationType="fade"
              onRequestClose={() => setLoginModalVisible(false)}
            >
              <View style={styles.modalBg}>
                <View style={[styles.modalBox, { maxHeight: '90%' }]}>
                  {/* 최상단 모드 전환 탭 (참가선수 PIN / 운영자·스태프) */}
                  <View style={[styles.radioGroup, { marginBottom: 12 }]}>
                    <TouchableOpacity
                      style={[
                        styles.radioBtn,
                        { paddingVertical: 10 },
                        loginMode === 'player' && styles.radioBtnActive
                      ]}
                      onPress={() => setLoginMode('player')}
                    >
                      <Text
                        style={[
                          styles.radioText,
                          loginMode === 'player' && styles.radioTextActive
                        ]}
                      >
                        {t('playerLoginTab')}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.radioBtn,
                        { paddingVertical: 10 },
                        loginMode === 'staff' && styles.radioBtnActive
                      ]}
                      onPress={() => setLoginMode('staff')}
                    >
                      <Text
                        style={[
                          styles.radioText,
                          loginMode === 'staff' && styles.radioTextActive
                        ]}
                      >
                        {t('staffLoginTab')}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                    {loginMode === 'player' ? (
                      <>
                        <Text style={{ fontSize: 12, color: '#475569', lineHeight: 19, marginBottom: 14 }}>
                          {t('playerLoginDesc')}
                        </Text>

                        <Text style={styles.fieldLabel}>{t('playerLoginNameLabel')}</Text>
                        <TextInput
                          style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
                          placeholder={t('regNamePlaceholder')}
                          value={playerLoginName}
                          onChangeText={setPlayerLoginName}
                        />

                        <Text style={styles.fieldLabel}>{t('playerLoginPinLabel')}</Text>
                        <TextInput
                          style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 16 }]}
                          placeholder={t('playerLoginPinPlaceholder')}
                          keyboardType="number-pad"
                          maxLength={4}
                          secureTextEntry
                          returnKeyType="done"
                          value={playerLoginPin}
                          onChangeText={(txt) => setPlayerLoginPin(txt.replace(/[^0-9]/g, ''))}
                          onSubmitEditing={handlePlayerScorerLogin}
                        />

                        <View style={{ flexDirection: 'row', gap: 10 }}>
                          <TouchableOpacity
                            style={[
                              styles.genBtn,
                              { flex: 1, backgroundColor: '#E2E8F0', paddingVertical: 12, shadowOpacity: 0, elevation: 0 }
                            ]}
                            onPress={() => setLoginModalVisible(false)}
                          >
                            <Text style={[styles.genBtnText, { color: '#334155', fontSize: 14 }]}>
                              {t('cancel')}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.genBtn,
                              { flex: 2, backgroundColor: '#059669', paddingVertical: 12 }
                            ]}
                            onPress={handlePlayerScorerLogin}
                          >
                            <Text style={[styles.genBtnText, { fontSize: 15 }]}>
                              {t('playerLoginSubmitBtn')}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </>
                    ) : (
                      <>
                        {/* 운영자 · 스태프 내부 세그먼트 전환 (로그인 / 권한 신청) */}
                        <View
                          style={{
                            flexDirection: 'row',
                            backgroundColor: '#F1F5F9',
                            borderRadius: 10,
                            padding: 3,
                            gap: 4,
                            marginBottom: 14
                          }}
                        >
                          <TouchableOpacity
                            style={[
                              styles.topNavTab,
                              { paddingVertical: 8 },
                              staffModalTab === 'login' && { backgroundColor: '#FFFFFF', elevation: 1 }
                            ]}
                            onPress={() => setStaffModalTab('login')}
                          >
                            <Text
                              style={[
                                styles.topNavTabText,
                                staffModalTab === 'login' && { color: '#2563EB', fontWeight: '700' }
                              ]}
                            >
                              {t('staffSubLoginTab')}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.topNavTab,
                              { paddingVertical: 8 },
                              staffModalTab === 'apply' && { backgroundColor: '#FFFFFF', elevation: 1 }
                            ]}
                            onPress={() => setStaffModalTab('apply')}
                          >
                            <Text
                              style={[
                                styles.topNavTabText,
                                staffModalTab === 'apply' && { color: '#2563EB', fontWeight: '700' }
                              ]}
                            >
                              {t('staffSubApplyTab')}
                            </Text>
                          </TouchableOpacity>
                        </View>

                        {staffModalTab === 'login' ? (
                          <>
                            <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A', marginBottom: 4 }}>
                              {t('loginModalTitle')}
                            </Text>
                            <Text style={{ fontSize: 12, color: '#64748B', lineHeight: 18, marginBottom: 14 }}>
                              {t('loginModalDesc')}
                            </Text>

                            <Text style={styles.fieldLabel}>{t('emailLabel')}</Text>
                            <TextInput
                              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
                              placeholder="example@email.com"
                              autoCapitalize="none"
                              keyboardType="email-address"
                              value={loginEmail}
                              onChangeText={setLoginEmail}
                            />

                            <Text style={styles.fieldLabel}>{t('passwordLabel')}</Text>
                            <TextInput
                              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 16 }]}
                              placeholder={t('passwordPlaceholder')}
                              secureTextEntry
                              returnKeyType="done"
                              value={loginPassword}
                              onChangeText={setLoginPassword}
                              onSubmitEditing={handleLogin}
                            />

                            <View style={{ flexDirection: 'row', gap: 10 }}>
                              <TouchableOpacity
                                style={[
                                  styles.genBtn,
                                  { flex: 1, backgroundColor: '#E2E8F0', paddingVertical: 12, shadowOpacity: 0, elevation: 0 }
                                ]}
                                onPress={() => setLoginModalVisible(false)}
                              >
                                <Text style={[styles.genBtnText, { color: '#334155', fontSize: 14 }]}>
                                  {t('cancel')}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.genBtn, { flex: 2, paddingVertical: 12 }]}
                                onPress={handleLogin}
                                disabled={loginLoading}
                              >
                                <Text style={[styles.genBtnText, { fontSize: 15 }]}>
                                  {loginLoading ? t('loggingIn') : t('loginBtn')}
                                </Text>
                              </TouchableOpacity>
                            </View>

                            <TouchableOpacity
                              style={{ marginTop: 14, alignItems: 'center', paddingVertical: 4 }}
                              onPress={() => setStaffModalTab('apply')}
                            >
                              <Text style={{ fontSize: 12, color: '#64748B' }}>
                                {t('staffApplySwitchHint')}
                                <Text style={{ color: '#2563EB', fontWeight: '700' }}>
                                  {t('staffApplySwitchLink')}
                                </Text>
                              </Text>
                            </TouchableOpacity>
                          </>
                        ) : (
                          <>
                            <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A', marginBottom: 4 }}>
                              {t('staffApplyModalTitle')}
                            </Text>
                            <Text style={{ fontSize: 12, color: '#64748B', lineHeight: 18, marginBottom: 14 }}>
                              {t('staffApplyModalDesc')}
                            </Text>

                            <Text style={styles.fieldLabel}>{t('staffApplyNameLabel')}</Text>
                            <TextInput
                              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                              placeholder={t('staffNamePlaceholder')}
                              value={applyStaffName}
                              onChangeText={setApplyStaffName}
                            />

                            <Text style={styles.fieldLabel}>{t('staffApplyPhoneLabel')}</Text>
                            <TextInput
                              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                              placeholder={t('staffPhonePlaceholder')}
                              keyboardType="phone-pad"
                              value={applyStaffPhone}
                              onChangeText={setApplyStaffPhone}
                            />

                            <Text style={styles.fieldLabel}>{t('staffEmailLabel')}</Text>
                            <TextInput
                              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                              placeholder="staff@example.com"
                              autoCapitalize="none"
                              keyboardType="email-address"
                              value={applyStaffEmail}
                              onChangeText={setApplyStaffEmail}
                            />

                            <Text style={styles.fieldLabel}>{t('staffPasswordLabel')}</Text>
                            <TextInput
                              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                              placeholder={t('staffPasswordPlaceholder')}
                              secureTextEntry
                              value={applyStaffPassword}
                              onChangeText={setApplyStaffPassword}
                            />

                            <Text style={styles.fieldLabel}>{t('staffApplyPasswordConfirmLabel')}</Text>
                            <TextInput
                              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
                              placeholder={t('staffApplyPasswordConfirmPlaceholder')}
                              secureTextEntry
                              value={applyStaffPasswordConfirm}
                              onChangeText={setApplyStaffPasswordConfirm}
                            />

                            <Text style={styles.fieldLabel}>{t('staffApplyRoleLabel')}</Text>
                            <View style={[styles.radioGroup, { marginBottom: 12 }]}>
                              <TouchableOpacity
                                style={[
                                  styles.radioBtn,
                                  { paddingVertical: 10 },
                                  applyStaffRole === 'admin' && styles.radioBtnActive
                                ]}
                                onPress={() => setApplyStaffRole('admin')}
                              >
                                <Text
                                  style={[
                                    styles.radioText,
                                    { fontSize: 12 },
                                    applyStaffRole === 'admin' && styles.radioTextActive
                                  ]}
                                >
                                  {t('roleAdminOption')}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[
                                  styles.radioBtn,
                                  { paddingVertical: 10 },
                                  applyStaffRole === 'scorer' && styles.radioBtnActive
                                ]}
                                onPress={() => setApplyStaffRole('scorer')}
                              >
                                <Text
                                  style={[
                                    styles.radioText,
                                    { fontSize: 12 },
                                    applyStaffRole === 'scorer' && styles.radioTextActive
                                  ]}
                                >
                                  {t('roleScorerOption')}
                                </Text>
                              </TouchableOpacity>
                            </View>

                            <Text style={styles.fieldLabel}>{t('staffApplyNoteLabel')}</Text>
                            <TextInput
                              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 16 }]}
                              placeholder={t('staffApplyNotePlaceholder')}
                              value={applyStaffNote}
                              onChangeText={setApplyStaffNote}
                            />

                            <View style={{ flexDirection: 'row', gap: 10 }}>
                              <TouchableOpacity
                                style={[
                                  styles.genBtn,
                                  { flex: 1, backgroundColor: '#E2E8F0', paddingVertical: 12, shadowOpacity: 0, elevation: 0 }
                                ]}
                                onPress={() => setLoginModalVisible(false)}
                              >
                                <Text style={[styles.genBtnText, { color: '#334155', fontSize: 14 }]}>
                                  {t('cancel')}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.genBtn, { flex: 2, paddingVertical: 12 }]}
                                onPress={handleStaffApplySubmit}
                                disabled={applyingStaff}
                              >
                                <Text style={[styles.genBtnText, { fontSize: 14 }]}>
                                  {applyingStaff ? t('staffApplyingBtn') : t('staffApplySubmitBtn')}
                                </Text>
                              </TouchableOpacity>
                            </View>

                            <TouchableOpacity
                              style={{ marginTop: 14, alignItems: 'center', paddingVertical: 4 }}
                              onPress={() => setStaffModalTab('login')}
                            >
                              <Text style={{ fontSize: 12, color: '#64748B' }}>
                                {t('staffLoginSwitchHint')}
                                <Text style={{ color: '#2563EB', fontWeight: '700' }}>
                                  {t('staffLoginSwitchLink')}
                                </Text>
                              </Text>
                            </TouchableOpacity>
                          </>
                        )}
                      </>
                    )}
                  </ScrollView>
                </View>
              </View>
            </Modal>

            {/* 최고 관리자 전용 계정 발급 및 권한 관리 모달 */}
            <Modal
              visible={roleModalVisible}
              transparent
              animationType="fade"
              onRequestClose={() => setRoleModalVisible(false)}
            >
              <View style={styles.modalBg}>
                <View style={[styles.modalBox, { maxWidth: 520, maxHeight: '88%' }]}>
                  <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#E65100', marginBottom: 10 }}>
                    {t('roleModalTitle')}
                  </Text>

                  <ScrollView showsVerticalScrollIndicator={false}>
                    {/* 1. 운영자 · 스태프 가입 신청 대기 목록 */}
                    <View
                      style={[
                        styles.infoSectionCard,
                        pendingStaffRequests.length > 0
                          ? { backgroundColor: '#FFFBEB', borderColor: '#F59E0B' }
                          : { backgroundColor: '#F8FAFC' }
                      ]}
                    >
                      <Text
                        style={[
                          styles.infoSectionHeader,
                          { color: pendingStaffRequests.length > 0 ? '#B45309' : '#475569' }
                        ]}
                      >
                        {t('pendingStaffSectionTitle', { count: pendingStaffRequests.length })}
                      </Text>

                      {pendingStaffRequests.length === 0 ? (
                        <Text style={{ fontSize: 13, color: '#64748B' }}>
                          {t('noPendingStaffRequests')}
                        </Text>
                      ) : (
                        pendingStaffRequests.map((u) => {
                          const reqLabel =
                            u.requestedRole === 'scorer' ? t('roleScorerShort') : t('roleAdminShort');
                          return (
                            <View
                              key={`pend-${u.uid}`}
                              style={{
                                backgroundColor: '#FFFFFF',
                                borderRadius: 12,
                                borderWidth: 1,
                                borderColor: '#FDE68A',
                                padding: 12,
                                marginBottom: 10
                              }}
                            >
                              <View
                                style={{
                                  flexDirection: 'row',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  flexWrap: 'wrap',
                                  gap: 6,
                                  marginBottom: 4
                                }}
                              >
                                <Text style={{ fontSize: 14, fontWeight: '800', color: '#0F172A' }}>
                                  {u.displayName || u.email}
                                </Text>
                                <View style={styles.statusBadgePending}>
                                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#B45309' }}>
                                    {t('requestedRoleBadge', { role: reqLabel })}
                                  </Text>
                                </View>
                              </View>
                              <Text style={{ fontSize: 12, color: '#475569' }}>✉️ {u.email}</Text>
                              {Boolean(u.phone) && (
                                <Text style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                                  📞 {u.phone}
                                </Text>
                              )}
                              {Boolean(u.note) && (
                                <Text style={{ fontSize: 12, color: '#2563EB', marginTop: 2 }}>
                                  📝 {u.note}
                                </Text>
                              )}

                              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                                <TouchableOpacity
                                  style={{
                                    backgroundColor: '#2563EB',
                                    paddingVertical: 7,
                                    paddingHorizontal: 10,
                                    borderRadius: 8
                                  }}
                                  onPress={() => handleApproveStaffRequest(u, 'admin')}
                                >
                                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }}>
                                    {t('approveAsAdminBtn')}
                                  </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={{
                                    backgroundColor: '#059669',
                                    paddingVertical: 7,
                                    paddingHorizontal: 10,
                                    borderRadius: 8
                                  }}
                                  onPress={() => handleApproveStaffRequest(u, 'scorer')}
                                >
                                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }}>
                                    {t('approveAsScorerBtn')}
                                  </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={{
                                    backgroundColor: '#FEF2F2',
                                    borderWidth: 1,
                                    borderColor: '#FECACA',
                                    paddingVertical: 7,
                                    paddingHorizontal: 10,
                                    borderRadius: 8
                                  }}
                                  onPress={() => handleRejectStaffRequest(u)}
                                >
                                  <Text style={{ color: '#DC2626', fontSize: 11, fontWeight: '700' }}>
                                    {t('rejectStaffBtn')}
                                  </Text>
                                </TouchableOpacity>
                              </View>
                            </View>
                          );
                        })
                      )}
                    </View>

                    {/* 2. 새 계정 직접 발급 폼 */}
                    <View style={[styles.infoSectionCard, { backgroundColor: '#FFFDF7' }]}>
                      <Text style={styles.infoSectionHeader}>{t('newStaffSectionTitle')}</Text>

                      <Text style={styles.fieldLabel}>{t('staffNameLabel')}</Text>
                      <TextInput
                        style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                        placeholder={t('staffNamePlaceholder')}
                        value={newStaffName}
                        onChangeText={setNewStaffName}
                      />

                      <Text style={styles.fieldLabel}>{t('staffPhoneLabel')}</Text>
                      <TextInput
                        style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                        placeholder={t('staffPhonePlaceholder')}
                        keyboardType="phone-pad"
                        value={newStaffPhone}
                        onChangeText={setNewStaffPhone}
                      />

                      <Text style={styles.fieldLabel}>{t('staffEmailLabel')}</Text>
                      <TextInput
                        style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                        placeholder="staff@example.com"
                        autoCapitalize="none"
                        keyboardType="email-address"
                        value={newStaffEmail}
                        onChangeText={setNewStaffEmail}
                      />

                      <Text style={styles.fieldLabel}>{t('staffPasswordLabel')}</Text>
                      <TextInput
                        style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
                        placeholder={t('staffPasswordPlaceholder')}
                        secureTextEntry
                        value={newStaffPassword}
                        onChangeText={setNewStaffPassword}
                      />

                      <Text style={styles.fieldLabel}>{t('assignRoleLabel')}</Text>
                      <View style={styles.radioGroup}>
                        <TouchableOpacity
                          style={[
                            styles.radioBtn,
                            newStaffRole === 'admin' && styles.radioBtnActive
                          ]}
                          onPress={() => setNewStaffRole('admin')}
                        >
                          <Text
                            style={[
                              styles.radioText,
                              newStaffRole === 'admin' && styles.radioTextActive
                            ]}
                          >
                            {t('roleAdminOption')}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.radioBtn,
                            newStaffRole === 'scorer' && styles.radioBtnActive
                          ]}
                          onPress={() => setNewStaffRole('scorer')}
                        >
                          <Text
                            style={[
                              styles.radioText,
                              newStaffRole === 'scorer' && styles.radioTextActive
                            ]}
                          >
                            {t('roleScorerOption')}
                          </Text>
                        </TouchableOpacity>
                      </View>

                      <TouchableOpacity
                        style={styles.genBtn}
                        onPress={handleCreateStaffAccount}
                        disabled={creatingStaff}
                      >
                        <Text style={styles.genBtnText}>
                          {creatingStaff ? t('creatingStaffBtn') : t('createStaffBtn')}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {/* 3. 등록된 계정 권한 변경 */}
                    <View style={styles.infoSectionCard}>
                      <Text style={styles.infoSectionHeader}>
                        {t('registeredStaffHeader', { count: registeredStaffList.length })}
                      </Text>
                      {registeredStaffList.length === 0 ? (
                        <Text style={{ fontSize: 13, color: '#888' }}>
                          {t('noRegisteredStaff')}
                        </Text>
                      ) : (
                        registeredStaffList.map((u) => {
                          const isRoot =
                            u.email &&
                            u.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
                          return (
                            <View
                              key={u.uid}
                              style={{
                                paddingVertical: 10,
                                borderBottomWidth: 1,
                                borderColor: '#eee'
                              }}
                            >
                              <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#222' }}>
                                {u.displayName || u.email} ({u.email})
                              </Text>
                              {Boolean(u.phone) && (
                                <Text style={{ fontSize: 12, color: '#555', marginTop: 2 }}>
                                  📞 {u.phone}
                                </Text>
                              )}
                              {isRoot ? (
                                <Text style={{ fontSize: 12, color: '#E65100', marginTop: 4 }}>
                                  {t('superAdminFixed')}
                                </Text>
                              ) : (
                                <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                                  {[
                                    { r: 'admin', label: t('roleAdminShort') },
                                    { r: 'scorer', label: t('roleScorerShort') },
                                    { r: 'spectator', label: t('roleRevokeShort') }
                                  ].map((opt) => (
                                    <TouchableOpacity
                                      key={opt.r}
                                      style={[
                                        styles.clubTabChip,
                                        u.role === opt.r && styles.clubTabChipActive
                                      ]}
                                      onPress={() => handleChangeUserRole(u.uid, opt.r)}
                                    >
                                      <Text
                                        style={{
                                          fontSize: 11,
                                          fontWeight: 'bold',
                                          color: u.role === opt.r ? '#fff' : '#555'
                                        }}
                                      >
                                        {opt.label}
                                      </Text>
                                    </TouchableOpacity>
                                  ))}
                                </View>
                              )}
                            </View>
                          );
                        })
                      )}
                    </View>
                  </ScrollView>

                  <TouchableOpacity
                    style={[
                      styles.genBtn,
                      { backgroundColor: '#e0e0e0', paddingVertical: 12, marginTop: 10 }
                    ]}
                    onPress={() => setRoleModalVisible(false)}
                  >
                    <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                      {t('close')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Modal>

            {/* v14.3 대회 개설 원클릭 초대장 · 직행 링크 공유 모달 */}
            <TournamentInviteShareModal
              visible={inviteModalState.visible}
              tournament={inviteModalState.tournament}
              justCreated={inviteModalState.justCreated}
              onClose={() =>
                setInviteModalState({ visible: false, tournament: null, justCreated: false })
              }
            />

            {/* v14.3 앱 내 새 대회 알림함 + 회원별 알림 수신 설정 모달 */}
            <TournamentNoticeCenterModal
              visible={noticeCenterVisible}
              onClose={() => setNoticeCenterVisible(false)}
              noticeTournaments={noticeTournaments}
              seenIds={seenTourneyIds}
              noticePrefs={noticePrefs}
              playerClub={myPlayerClub}
              availableClubs={globalClubs}
              onUpdatePrefs={handleUpdateNoticePrefs}
              onMarkAllSeen={handleMarkAllNoticesSeen}
              onOpenTournament={(tid, targetTab) => {
                handleMarkTournamentSeen(tid);
                setNoticeCenterVisible(false);
                setLobbyScreen('lobby');
                setSelectedTournamentId(tid);
                setActiveTourneyTab(targetTab || 'registration');
                setPlaySubView('hub');
              }}
              onShareTournament={(tourneyItem) => {
                setNoticeCenterVisible(false);
                handleOpenInviteModal(tourneyItem, false);
              }}
            />

            {/* v14.4 iOS Safari / 수동 홈 화면 앱 설치 안내 모달 */}
            <PwaInstallModal
              visible={pwaGuideModalVisible}
              onClose={() => setPwaGuideModalVisible(false)}
            />

            {/* v15.4 참가선수 본인 정보(부수·동호회·팀·PIN) 수정 모달 */}
            <PlayerProfileEditModal
              visible={playerProfileModalVisible}
              playerScorer={playerScorer}
              currentDbRecord={currentPlayerDbRecord}
              globalClubs={globalClubs}
              onSave={handleSaveOwnPlayerProfile}
              onClose={() => setPlayerProfileModalVisible(false)}
            />
          </SafeAreaView>
        </TournamentContext.Provider>
      </AuthContext.Provider>
    </TranslationContext.Provider>
  );
}
