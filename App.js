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
  StatusBar
} from 'react-native';
import { auth, db } from './firebaseConfig';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  createUserWithEmailAndPassword
} from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  runTransaction
} from 'firebase/firestore';

import {
  SUPER_ADMIN_EMAIL,
  toSafeDocId,
  secondaryAuth,
  DEFAULT_CLUB_KEY,
  normalizeName,
  normalizePlayerRecord,
  extractPhoneLast4,
  canPlayerScoreMatch,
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
  confirmAction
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

export default function App() {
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
  // playerScorer: { name, scope: 'all' | 'own', source: 'playerDb' | 'registration' | 'playerDbSelf', tournamentId }
  const [playerScorer, setPlayerScorer] = useState(null);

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

  // 3. 공용 선수 DB 및 클럽 목록 (Firestore: global/playerDb)
  const [globalPlayers, setGlobalPlayersState] = useState([]);
  const [globalClubs, setGlobalClubsState] = useState([]);

  // 4. 전체 대회 목록 및 화면 라우팅 상태
  const [tournaments, setTournaments] = useState([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState(null);

  // 로비 서브 화면: 'lobby' | 'playerDb' | 'manual'
  const [lobbyScreen, setLobbyScreen] = useState('lobby');

  // 대회 내부 상단 4대 메뉴 탭: 'overview' | 'registration' | 'bracketOverview' | 'play'
  const [activeTourneyTab, setActiveTourneyTab] = useState('overview');

  // '대회보기(play)' 내부 화면: 'hub' | 'league' | 'tournament' | 'playerDb' | 'manual'
  const [playSubView, setPlaySubView] = useState('hub');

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
      setCurrentUser(user || null);
      if (unsubUserDoc) {
        unsubUserDoc();
        unsubUserDoc = null;
      }
      if (!user) {
        setUserRole('spectator');
        setUserProfileName('');
        setUserRequestStatus('');
        setUserRequestedRole('');
        return;
      }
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

  // 최고 관리자 로그인 시 전체 사용자 권한 목록 구독
  useEffect(() => {
    if (!isSuperAdmin) {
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
  }, [isSuperAdmin]);

  // =========================================================
  // 공용 선수 DB 실시간 구독 (global/playerDb)
  // =========================================================
  useEffect(() => {
    const dbRef = doc(db, 'global', 'playerDb');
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
  }, []);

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

  // =========================================================
  // 전체 대회 목록 실시간 구독 및 최신순 정렬 (collection: tournaments)
  // =========================================================
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'tournaments'),
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ...data,
            details: {
              ...createDefaultTourneyDetails(),
              ...(data.details || {})
            },
            registrations: Array.isArray(data.registrations) ? data.registrations : [],
            leagueSessions:
              Array.isArray(data.leagueSessions) && data.leagueSessions.length > 0
                ? data.leagueSessions
                : createDefaultLeagueSessions(),
            tourneySessions: (() => {
              const deserialized = deserializeTourneySessionsFromFirestore(data.tourneySessions);
              return deserialized.length > 0 ? deserialized : createDefaultTourneySessions();
            })()
          };
        });
        setTournaments(sortTournamentsByLatest(list));
      },
      (err) => {
        console.warn('Tournaments snapshot error:', err);
      }
    );
    return () => unsub();
  }, []);

  const activeTournament = useMemo(
    () => tournaments.find((item) => item.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId]
  );

  const isTournamentClosed = Boolean(activeTournament?.isClosed);

  const allowLeagueSelfScore =
    activeTournament?.details?.allowLeagueSelfScore ??
    (activeTournament?.details?.allowPlayerSelfScore !== false);
  const allowTourneySelfScore =
    activeTournament?.details?.allowTourneySelfScore ??
    (activeTournament?.details?.allowPlayerSelfScore !== false);
  const activeTournamentAllowSelfScore = allowLeagueSelfScore || allowTourneySelfScore;

  const canScoreMatch = useCallback(
    (match, stage = 'any') =>
      canPlayerScoreMatch(
        match,
        {
          isAdmin,
          isStaffScorer,
          playerScorer,
          isTournamentClosed,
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
        ...details
      },
      registrations: [],
      leagueSessions: createDefaultLeagueSessions(),
      tourneySessions: serializeTourneySessionsForFirestore(createDefaultTourneySessions(t)),
      rankingSystem: 'wins',
      savedBrackets: [],
      createdAt: Date.now(),
      createdBy: currentUser?.email || 'admin'
    };

    setSyncStatus('saving');
    try {
      await setDoc(doc(db, 'tournaments', newId), payload);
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
          // 하위 brackets 서브컬렉션 먼저 정리하여 고아 문서 방지
          const bracketsSnap = await getDocs(
            collection(db, 'tournaments', tourney.id, 'brackets')
          ).catch(() => null);
          if (bracketsSnap && !bracketsSnap.empty) {
            await Promise.allSettled(
              bracketsSnap.docs.map((bDoc) =>
                deleteDoc(doc(db, 'tournaments', tourney.id, 'brackets', bDoc.id))
              )
            );
          }

          await deleteDoc(doc(db, 'tournaments', tourney.id));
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
      await updateDoc(doc(db, 'tournaments', activeTournament.id), {
        name,
        details: {
          ...createDefaultTourneyDetails(),
          ...details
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

  const handleUpdateRegistrations = async (nextRegistrationsOrUpdater) => {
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
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(tourneyRef);
          if (!snap.exists() || snap.data()?.isClosed) {
            aborted = true;
            return;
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

  // 리그 개별 경기 점수 원자적 업데이트 (Firestore 트랜잭션 + 경기별 권한 검증 + 입력자 기록)
  const handleUpdateLeagueMatchScore = useCallback(
    async (sessionId, matchId, s1, s2) => {
      const tourneyId = activeTournament?.id;
      if (!tourneyId || activeTournament?.isClosed) return;
      setSyncStatus('saving');
      try {
        const tourneyRef = doc(db, 'tournaments', tourneyId);
        let denied = false;
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(tourneyRef);
          if (!snap.exists()) return;
          const data = snap.data();
          if (data.isClosed) {
            denied = true;
            return;
          }
          const current = Array.isArray(data.leagueSessions) ? data.leagueSessions : [];
          const next = current.map((session) => {
            if (session.id !== sessionId) return session;
            const nextMatches = (session.matches || []).map((m) => {
              if (m.id !== matchId) return m;
              if (!canScoreMatch(m, 'league')) {
                denied = true;
                return m;
              }
              return {
                ...m,
                s1: String(s1 ?? ''),
                s2: String(s2 ?? ''),
                completed: String(s1 ?? '') !== '' || String(s2 ?? '') !== '',
                lastScoredBy: scorerDisplayName || '',
                lastScoredAt: Date.now()
              };
            });
            return { ...session, matches: nextMatches };
          });
          if (denied) return;
          tx.update(tourneyRef, {
            leagueSessions: next,
            updatedAt: Date.now()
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
    [activeTournament?.id, canScoreMatch, scorerDisplayName, t]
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

  const handlePlayerScorerLogin = () => {
    const rawName = playerLoginName.trim();
    const pin = playerLoginPin.replace(/[^0-9]/g, '').trim();
    if (!rawName || pin.length !== 4) {
      showNotice(t('inputCheckTitle'), t('playerLoginEnterBoth'));
      return;
    }

    const normInput = normalizeName(rawName);
    const dbPlayer = (globalPlayers || []).find((p) => normalizeName(p.name) === normInput);

    // 1순위: 공용 선수 DB에서 운영자가 지정한 진행자(isScorer === true)
    if (dbPlayer && dbPlayer.isScorer) {
      const dbPin = dbPlayer.scorerPin || extractPhoneLast4(dbPlayer.phone);
      if (dbPin && dbPin === pin) {
        const scope = dbPlayer.scorerScope === 'all' ? 'all' : 'own';
        setPlayerScorer({
          name: dbPlayer.name,
          scope,
          source: 'playerDb',
          tournamentId: null
        });
        setLoginModalVisible(false);
        setPlayerLoginName('');
        setPlayerLoginPin('');
        showNotice(
          t('playerLoginSuccessTitle'),
          scope === 'all'
            ? t('playerLoginSuccessAll', { name: dbPlayer.name })
            : t('playerLoginSuccessOwn', { name: dbPlayer.name })
        );
        return;
      }
    }

    // 2순위: 대회 참가 신청(registrations)의 4자리 PIN 또는 휴대폰 뒷 4자리 (본인 출전 경기만 입력)
    const candidateTournaments = activeTournament ? [activeTournament] : tournaments;
    let foundPendingName = null;

    for (const tourney of candidateTournaments) {
      const regs = Array.isArray(tourney.registrations) ? tourney.registrations : [];
      const matched = regs.find((r) => {
        if (r.status === 'rejected') return false;
        if (normalizeName(r.name) !== normInput) return false;
        const phoneLast4 = extractPhoneLast4(r.phone);
        return r.pin === pin || (phoneLast4 && phoneLast4 === pin);
      });
      if (!matched) continue;

      if (matched.status !== 'approved') {
        foundPendingName = matched.name;
        continue;
      }
      const tLeagueAllow =
        tourney.details?.allowLeagueSelfScore ?? (tourney.details?.allowPlayerSelfScore !== false);
      const tTourneyAllow =
        tourney.details?.allowTourneySelfScore ?? (tourney.details?.allowPlayerSelfScore !== false);
      if (!tLeagueAllow && !tTourneyAllow) {
        showNotice(t('notice'), t('playerLoginDisabledMsg'));
        return;
      }

      setPlayerScorer({
        name: matched.name,
        scope: 'own',
        source: 'registration',
        tournamentId: tourney.id
      });
      setLoginModalVisible(false);
      setPlayerLoginName('');
      setPlayerLoginPin('');
      showNotice(
        t('playerLoginSuccessTitle'),
        t('playerLoginSuccessOwn', { name: matched.name })
      );
      return;
    }

    if (foundPendingName) {
      showNotice(t('notice'), t('playerLoginPendingMsg', { name: foundPendingName }));
      return;
    }

    // 3순위: 공용 선수 DB에 PIN 또는 휴대폰 번호가 등록된 선수 (본인 출전 경기만 입력)
    if (dbPlayer) {
      const phoneLast4 = extractPhoneLast4(dbPlayer.phone);
      const pinMatches =
        (dbPlayer.scorerPin && dbPlayer.scorerPin === pin) ||
        (phoneLast4 && phoneLast4 === pin);
      if (pinMatches) {
        if (activeTournament && !allowLeagueSelfScore && !allowTourneySelfScore) {
          showNotice(t('notice'), t('playerLoginDisabledMsg'));
          return;
        }
        setPlayerScorer({
          name: dbPlayer.name,
          scope: 'own',
          source: 'playerDbSelf',
          tournamentId: null
        });
        setLoginModalVisible(false);
        setPlayerLoginName('');
        setPlayerLoginPin('');
        showNotice(
          t('playerLoginSuccessTitle'),
          t('playerLoginSuccessOwn', { name: dbPlayer.name })
        );
        return;
      }
    }

    showNotice(t('loginFailTitle'), t('playerLoginNotFoundMsg'));
  };

  const handlePlayerScorerLogout = useCallback(() => {
    setPlayerScorer(null);
  }, []);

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

      // 이미 최고관리자·운영자·진행자인 경우 신청 절차 불필요
      if (targetUser.email && targetUser.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) {
        setLoginModalVisible(false);
        showNotice(t('notice'), t('staffApplyAlreadyHasRole', { role: t('superAdminName') }));
        return;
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
      scorerDisplayName,
      openLoginModal,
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
      scorerDisplayName,
      openLoginModal,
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
      toggleSelfScorePermission: handleToggleSelfScorePermission,
      syncStatus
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
      handleUpdateTourneySessions,
      handleUpdateRankingSystem,
      handleUpdateSavedBrackets,
      allowLeagueSelfScore,
      allowTourneySelfScore,
      handleToggleSelfScorePermission,
      syncStatus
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

    const roleText = isSuperAdmin
      ? t('superAdminBanner')
      : isAdmin
      ? t('adminBanner')
      : isStaffScorer
      ? t('scorerBanner')
      : isPlayerScorer
      ? playerScorer.scope === 'all'
        ? t('playerScorerAllBanner', { name: playerScorer.name })
        : t('playerScorerOwnBanner', { name: playerScorer.name })
      : isPendingApplicant
      ? t('staffPendingBanner', {
          name: userProfileName || currentUser.email,
          role: requestedRoleLabel
        })
      : isRejectedApplicant
      ? t('staffRejectedBanner', { name: userProfileName || currentUser.email })
      : t('spectatorBanner');

    const badgeBg = isSuperAdmin || isPendingApplicant
      ? '#FFFBEB'
      : isAdmin
      ? '#EFF6FF'
      : isScorer
      ? '#ECFDF5'
      : isRejectedApplicant
      ? '#FEF2F2'
      : '#F8FAFC';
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
            maxWidth: 960,
            alignSelf: 'center',
            gap: 8
          }}
        >
          <View
            style={[
              styles.adminInfoBadge,
              { backgroundColor: badgeBg, borderColor: badgeBorder }
            ]}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: badgeTextColor }} numberOfLines={1}>
              {roleText}
            </Text>
          </View>

          <View style={styles.headerActionGroup}>
            <TouchableOpacity
              style={styles.langSwitchBtnInline}
              onPress={() => setLang((prev) => (prev === 'ko' ? 'en' : 'ko'))}
            >
              <Text style={styles.langSwitchText}>{t('langSwitch')}</Text>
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
              <>
                <TouchableOpacity
                  style={[
                    styles.headerActionBtn,
                    { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7' }
                  ]}
                  onPress={() => openLoginModal('player')}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#047857' }}>
                    {t('playerQuickLoginBtn')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.headerActionBtn,
                    { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }
                  ]}
                  onPress={() => openLoginModal('staff', 'apply')}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#1D4ED8' }}>
                    {t('staffApplyTopBtn')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.headerActionBtn,
                    { backgroundColor: '#2563EB', borderColor: '#2563EB' }
                  ]}
                  onPress={() => openLoginModal('staff', 'login')}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>
                    {t('adminLoginBtn')}
                  </Text>
                </TouchableOpacity>
              </>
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
    // A. 대회 선택 전 (로비 / 공용 선수 DB / 사용 설명서)
    // ---------------------------------------------------------
    if (!activeTournament) {
      if (lobbyScreen === 'playerDb' && isAdmin) {
        return (
          <PlayerManagerScreen
            globalPlayers={globalPlayers}
            setGlobalPlayers={saveGlobalPlayers}
            globalClubs={globalClubs}
            setGlobalClubs={saveGlobalClubs}
            onRenameGlobalPlayer={handleRenameGlobalPlayer}
            onBack={() => setLobbyScreen('lobby')}
          />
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
              maxWidth: 960,
              alignSelf: 'center',
              padding: 16,
              paddingBottom: 24
            }}
          >
            {/* 깔끔한 브랜드 히어로 배너 */}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
                backgroundColor: '#FFFFFF',
                borderRadius: 18,
                borderWidth: 1,
                borderColor: '#E2E8F0',
                paddingVertical: 18,
                paddingHorizontal: 20,
                marginBottom: 18,
                shadowColor: '#0F172A',
                shadowOffset: { width: 0, height: 2 },
                shadowOpacity: 0.04,
                shadowRadius: 8,
                elevation: 2
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 }}>
                <View
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 14,
                    backgroundColor: '#EFF6FF',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  <Text style={{ fontSize: 26 }}>🏓</Text>
                </View>
                <View style={{ flexShrink: 1 }}>
                  <Text style={{ fontSize: 20, fontWeight: '800', color: '#0F172A', letterSpacing: -0.3 }}>
                    {t('appName')}
                  </Text>
                  <Text style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                    {t('tourneyListHint')}
                  </Text>
                </View>
              </View>

              {isAdmin && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#2563EB',
                      paddingVertical: 10,
                      paddingHorizontal: 15,
                      borderRadius: 11
                    }}
                    onPress={() => setCreateTourneyModalVisible(true)}
                  >
                    <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
                      {t('createTourneyBtn')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#F8FAFC',
                      borderWidth: 1,
                      borderColor: '#CBD5E1',
                      paddingVertical: 10,
                      paddingHorizontal: 14,
                      borderRadius: 11
                    }}
                    onPress={() => setLobbyScreen('playerDb')}
                  >
                    <Text style={{ color: '#0F172A', fontSize: 13, fontWeight: '700' }}>
                      {t('playerDbBtn')} ({globalPlayers.length})
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {/* 대회 목록 섹션 헤더 */}
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 10,
                paddingHorizontal: 2
              }}
            >
              <Text style={{ fontSize: 15, fontWeight: '700', color: '#0F172A' }}>
                {t('tourneyListHeader', { count: tournaments.length })}
              </Text>
            </View>

            {tournaments.length === 0 ? (
              <View style={[styles.cardBox, { alignItems: 'center', paddingVertical: 36 }]}>
                <Text style={{ fontSize: 15, color: '#666', marginBottom: 6 }}>
                  {t('noTournamentsYet')}
                </Text>
                {isAdmin ? (
                  <Text style={{ fontSize: 13, color: '#1A73E8' }}>
                    {t('noTournamentsAdminHint')}
                  </Text>
                ) : (
                  <Text style={{ fontSize: 12, color: '#888' }}>
                    {t('noTournamentsGuestHint')}
                  </Text>
                )}
              </View>
            ) : (
              tournaments.map((item) => {
                const d = item.details || {};
                const regList = Array.isArray(item.registrations) ? item.registrations : [];
                const approvedCnt = regList.filter((r) => r.status === 'approved').length;
                const pendingCnt = regList.filter((r) => r.status === 'pending').length;

                return (
                  <View
                    key={item.id}
                    style={[
                      styles.cardBox,
                      {
                        padding: 18,
                        marginBottom: 12
                      }
                    ]}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10
                      }}
                    >
                      <TouchableOpacity
                        activeOpacity={0.8}
                        style={{ flex: 1 }}
                        onPress={() => {
                          setSelectedTournamentId(item.id);
                          setActiveTourneyTab('overview');
                          setPlaySubView('hub');
                        }}
                      >
                        {/* 1. 대회명 및 종료 배지 */}
                        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                          <Text
                            style={{
                              fontSize: 17,
                              fontWeight: '700',
                              color: '#0F172A',
                              letterSpacing: -0.2
                            }}
                          >
                            {item.name}
                          </Text>
                          {Boolean(item.isClosed) && (
                            <View style={styles.statusBadgeClosed}>
                              <Text style={{ fontSize: 11, fontWeight: '700', color: '#FFFFFF' }}>
                                {t('closedBadge')}
                              </Text>
                            </View>
                          )}
                        </View>

                        {/* 2. 날짜 · 장소 · 참가 인원 메타 칩 */}
                        <View
                          style={{
                            flexDirection: 'row',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: 8,
                            marginBottom: d.summary ? 10 : 0
                          }}
                        >
                          <View
                            style={{
                              backgroundColor: '#EFF6FF',
                              paddingVertical: 3,
                              paddingHorizontal: 9,
                              borderRadius: 999
                            }}
                          >
                            <Text style={{ fontSize: 12, fontWeight: '600', color: '#1D4ED8' }}>
                              📅 {d.eventDate || t('dateTbd')}
                            </Text>
                          </View>

                          {Boolean(d.venue) && (
                            <Text style={{ fontSize: 12, color: '#475569' }}>📍 {d.venue}</Text>
                          )}

                          <View
                            style={{
                              backgroundColor: '#ECFDF5',
                              paddingVertical: 3,
                              paddingHorizontal: 9,
                              borderRadius: 999
                            }}
                          >
                            <Text style={{ fontSize: 12, color: '#047857', fontWeight: '600' }}>
                              {t('confirmedCountText', { count: approvedCnt })}
                              {isAdmin && pendingCnt > 0 ? t('pendingCountSuffix', { count: pendingCnt }) : ''}
                            </Text>
                          </View>
                        </View>

                        {/* 3. 대회 간략 요약 내용 */}
                        {Boolean(d.summary) && (
                          <Text
                            numberOfLines={2}
                            style={{
                              fontSize: 13,
                              color: '#475569',
                              lineHeight: 20,
                              backgroundColor: '#F8FAFC',
                              paddingVertical: 8,
                              paddingHorizontal: 10,
                              borderRadius: 10
                            }}
                          >
                            {d.summary}
                          </Text>
                        )}
                      </TouchableOpacity>

                      {/* 우측 액션 (삭제 또는 이동 화살표) */}
                      <View style={{ alignItems: 'flex-end', gap: 8 }}>
                        {isAdmin && (!item.isClosed || isSuperAdmin) ? (
                          <TouchableOpacity
                            style={{
                              paddingVertical: 5,
                              paddingHorizontal: 9,
                              borderRadius: 8,
                              backgroundColor: '#FEF2F2',
                              borderWidth: 1,
                              borderColor: '#FECACA'
                            }}
                            onPress={() => handleDeleteTournament(item)}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '700', color: '#DC2626' }}>
                              {t('delete')}
                            </Text>
                          </TouchableOpacity>
                        ) : (
                          <Text style={{ fontSize: 20, color: '#94A3B8', fontWeight: '300' }}>›</Text>
                        )}
                      </View>
                    </View>
                  </View>
                );
              })
            )}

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
    const handleSelectTopTab = (nextTab) => {
      setActiveTourneyTab(nextTab);
      if (nextTab === 'play') {
        setPlaySubView('hub');
      }
    };

    const handleBackToTournamentList = () => {
      setSelectedTournamentId(null);
      setActiveTourneyTab('overview');
      setPlaySubView('hub');
    };

    // 메뉴 1: 메인 (대회 현황 페이지)
    if (activeTourneyTab === 'overview') {
      return (
        <TournamentOverviewScreen
          tournament={activeTournament}
          onUpdateTournamentInfo={handleUpdateTournamentInfo}
          onSelectTab={handleSelectTopTab}
          onBackToList={handleBackToTournamentList}
        />
      );
    }

    // 메뉴 2: 신청 / 조회 / 수정 (참가 신청 및 운영자 승인 → 선수 DB 자동 등록)
    if (activeTourneyTab === 'registration') {
      return (
        <TournamentRegistrationScreen
          tournament={activeTournament}
          onUpdateRegistrations={handleUpdateRegistrations}
          onSelectTab={handleSelectTopTab}
          onBackToList={handleBackToTournamentList}
        />
      );
    }

    // 메뉴 3: 전체 대진표 현황 (1조: 홍길동1, 김철수2... 조별 편성 표)
    if (activeTourneyTab === 'bracketOverview') {
      return (
        <TournamentBracketOverviewScreen
          tournament={activeTournament}
          onSelectTab={handleSelectTopTab}
          onBackToList={handleBackToTournamentList}
        />
      );
    }

    // 메뉴 5: 대회 결과 (토너먼트 조별 1위·2위·공동 3위 최종 결과 & 최종 종료 잠금)
    if (activeTourneyTab === 'results') {
      return (
        <TournamentResultsScreen
          tournament={activeTournament}
          onSelectTab={handleSelectTopTab}
          onBackToList={handleBackToTournamentList}
          onCloseTournament={handleCloseTournament}
          onReopenTournament={handleReopenTournament}
        />
      );
    }

    // 메뉴 4: 대회보기 (실시간 리그전 / 토너먼트 / 선수 DB / 사용설명서)
    const pendingCount = (activeTournament.registrations || []).filter(
      (r) => r.status === 'pending'
    ).length;

    if (playSubView === 'league') {
      return (
        <View style={styles.screenContainer}>
          <TournamentTopNavBar
            activeTab="play"
            onSelectTab={handleSelectTopTab}
            onBackToList={handleBackToTournamentList}
            tournamentName={activeTournament.name}
            pendingCount={isAdmin ? pendingCount : 0}
          />
          <LeagueScreen onBack={() => setPlaySubView('hub')} />
        </View>
      );
    }

    if (playSubView === 'tournament') {
      return (
        <View style={styles.screenContainer}>
          <TournamentTopNavBar
            activeTab="play"
            onSelectTab={handleSelectTopTab}
            onBackToList={handleBackToTournamentList}
            tournamentName={activeTournament.name}
            pendingCount={isAdmin ? pendingCount : 0}
          />
          <TournamentScreen onBack={() => setPlaySubView('hub')} />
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
            <View style={styles.container}>{renderMainContent()}</View>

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
          </SafeAreaView>
        </TournamentContext.Provider>
      </AuthContext.Provider>
    </TranslationContext.Provider>
  );
}
