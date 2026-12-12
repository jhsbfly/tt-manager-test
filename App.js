// App.js — 루트 App 컴포넌트 (인증·DB 실시간 동기화, 전역 Context 공급 및 로그인/회원가입 모달)

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  Platform,
  KeyboardAvoidingView
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from './firebaseConfig';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut
} from 'firebase/auth';
import {
  doc,
  setDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp
} from 'firebase/firestore';
import {
  SUPER_ADMIN_EMAIL,
  showNotice,
  sortPlayers,
  serializeTourneySessionsForFirestore,
  deserializeTourneySessionsFromFirestore,
  createDefaultLeagueSessions,
  createDefaultTourneySessions,
  translations,
  TranslationContext,
  AuthContext,
  TournamentContext,
  styles
} from './appUtils';
import {
  TournamentSelectScreen,
  MainAppRouter,
  PlayerManagerScreen,
  ManualScreen
} from './appScreens';

// ==========================================
// 🚀 메인 App 컴포넌트
// ==========================================
export default function App() {
  const [locale, setLocale] = useState('ko');
  const [user, setUser] = useState(null);
  const [userName, setUserName] = useState('');
  const [role, setRole] = useState('guest'); // 'guest' | 'scorer' | 'admin' | 'superadmin'
  const [activeTourneyId, setActiveTourneyId] = useState(null);
  const [showGlobalManual, setShowGlobalManual] = useState(false);
  const [showGlobalPlayerDb, setShowGlobalPlayerDb] = useState(false);

  // 전체 대회 공용 선수 관리 DB 상태 (global/playerDB)
  const [globalPlayers, setGlobalPlayers] = useState([]);
  const [globalDbExists, setGlobalDbExists] = useState(null);
  const hasServerSyncedGlobalRef = useRef(false);

  // 선택된 대회의 실시간 동기화 상태
  const [tourneyName, setTourneyName] = useState('');
  const [leagueSessions, setLeagueSessions] = useState([]);
  const [tourneySessions, setTourneySessions] = useState([]);
  const [rankingSystem, setRankingSystem] = useState('points');
  const [savedTemplates, setSavedTemplates] = useState([]);

  // 공용 운영자 로그인 모달 상태 (로그인 전용)
  const [isLoginModal, setIsLoginModal] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPw, setLoginPw] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // 신규 운영자 계정 등록(권한 신청) 전용 화면 상태
  const [isSignupScreen, setIsSignupScreen] = useState(false);
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPw, setSignupPw] = useState('');
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupError, setSignupError] = useState('');

  const isAdmin = role === 'admin' || role === 'superadmin';
  const isScorer = role === 'scorer';
  const canScore = isAdmin || isScorer;

  const t = useCallback(
    (key, params = {}) => {
      let str = translations[locale][key] || translations['ko'][key] || key;
      Object.keys(params).forEach((k) => {
        str = str.split(`{${k}}`).join(String(params[k] ?? ''));
      });
      return str;
    },
    [locale]
  );

  // 1. 웹 브라우저 인쇄·스크롤 최적화 및 과거 서비스워커/캐시 스토리지 정리
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      if (!document.getElementById('tt-manager-web-style')) {
        const style = document.createElement('style');
        style.id = 'tt-manager-web-style';
        style.innerHTML = `
          html, body {
            width: 100%;
            height: 100%;
            margin: 0;
            padding: 0;
            overflow: hidden !important;
          }
          #root {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            display: flex;
            flex-direction: column;
            overflow: hidden !important;
          }
          input, textarea {
            user-select: auto !important;
            pointer-events: auto !important;
          }
          @media print {
            html, body, #root { position: static; height: auto !important; overflow: visible !important; display: block; }
            div { overflow: visible !important; }
            ::-webkit-scrollbar { display: none; }
          }
        `;
        document.head.appendChild(style);
      }

      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => {
            regs.forEach((reg) => reg.unregister().catch(() => {}));
          })
          .catch(() => {});
      }
      if (typeof window !== 'undefined' && 'caches' in window) {
        window.caches
          .keys()
          .then((keys) => {
            keys.forEach((key) => window.caches.delete(key).catch(() => {}));
          })
          .catch(() => {});
      }
    }
  }, []);

  // 2. 인증 상태 및 실시간 권한(userRoles) 구독
  useEffect(() => {
    let unsubRole = null;

    const unsubAuth = onAuthStateChanged(auth, async (currentUser) => {
      if (unsubRole) {
        unsubRole();
        unsubRole = null;
      }

      setUser(currentUser);
      if (!currentUser) {
        setRole('guest');
        setUserName('');
        return;
      }

      const emailLower = (currentUser.email || '').toLowerCase();
      if (emailLower === SUPER_ADMIN_EMAIL.toLowerCase()) {
        setRole('superadmin');
        setUserName(currentUser.displayName || '최고관리자');
        setDoc(
          doc(db, 'userRoles', currentUser.uid),
          {
            email: currentUser.email,
            role: 'superadmin',
            updatedAt: serverTimestamp()
          },
          { merge: true }
        ).catch(() => {});
        return;
      }

      const roleDocRef = doc(db, 'userRoles', currentUser.uid);
      unsubRole = onSnapshot(
        roleDocRef,
        (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            setUserName(data.name || currentUser.displayName || '');
            if (data.role === 'superadmin') setRole('superadmin');
            else if (data.role === 'admin') setRole('admin');
            else if (data.role === 'scorer') setRole('scorer');
            else setRole('guest');
          } else {
            setRole('guest');
            setUserName(currentUser.displayName || '');
            setDoc(
              roleDocRef,
              {
                name: currentUser.displayName || '',
                email: currentUser.email,
                role: 'guest',
                createdAt: serverTimestamp()
              },
              { merge: true }
            ).catch(() => {});
          }
        },
        () => {
          setRole('guest');
        }
      );
    });

    return () => {
      if (unsubRole) unsubRole();
      unsubAuth();
    };
  }, []);

  // 3. 전체 대회 공용 선수 관리 DB 실시간 구독 (global/playerDB)
  useEffect(() => {
    const unsubGlobalPlayers = onSnapshot(
      doc(db, 'global', 'playerDB'),
      (docSnap) => {
        hasServerSyncedGlobalRef.current = true;
        if (docSnap.exists()) {
          setGlobalDbExists(true);
          const data = docSnap.data();
          const rawPlayers = Array.isArray(data.players)
            ? data.players
            : data.players
            ? JSON.parse(data.players)
            : [];
          setGlobalPlayers(sortPlayers(rawPlayers));
        } else {
          setGlobalDbExists(false);
          setGlobalPlayers([]);
        }
      },
      (error) => {
        console.warn('Global PlayerDB sync error:', error.message);
      }
    );

    return () => unsubGlobalPlayers();
  }, []);

  // 4. 선택된 대회 데이터 실시간 구독 (onSnapshot)
  useEffect(() => {
    if (!activeTourneyId) {
      setTourneyName('');
      setLeagueSessions([]);
      setTourneySessions([]);
      setRankingSystem('points');
      setSavedTemplates([]);
      return;
    }

    const unsub = onSnapshot(
      doc(db, 'tournaments', activeTourneyId),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          setTourneyName(data.name || '');

          if (hasServerSyncedGlobalRef.current && globalDbExists === false && isAdmin && data.players) {
            const legacyPlayers = Array.isArray(data.players)
              ? data.players
              : JSON.parse(data.players || '[]');
            if (legacyPlayers.length > 0) {
              setDoc(
                doc(db, 'global', 'playerDB'),
                {
                  players: sortPlayers(legacyPlayers),
                  updatedAt: serverTimestamp()
                },
                { merge: true }
              ).catch(() => {});
            }
          }

          const rawLeague = Array.isArray(data.leagueSessions)
            ? data.leagueSessions
            : data.leagueSessions
            ? JSON.parse(data.leagueSessions)
            : [];
          setLeagueSessions(rawLeague.length > 0 ? rawLeague : createDefaultLeagueSessions());

          const rawTourney = Array.isArray(data.tourneySessions)
            ? data.tourneySessions
            : data.tourneySessions
            ? JSON.parse(data.tourneySessions)
            : [];
          const normalizedTourney = deserializeTourneySessionsFromFirestore(rawTourney);
          setTourneySessions(
            normalizedTourney.length > 0 ? normalizedTourney : createDefaultTourneySessions(t)
          );

          setRankingSystem(data.rankingSystem || 'points');

          const rawTpl = Array.isArray(data.savedTemplates)
            ? data.savedTemplates
            : data.savedTemplates
            ? JSON.parse(data.savedTemplates)
            : [];
          setSavedTemplates(rawTpl);
        } else {
          setActiveTourneyId(null);
        }
      },
      (error) => {
        console.warn('Tournament sync error:', error.message);
      }
    );

    return () => unsub();
  }, [activeTourneyId, t, globalDbExists, isAdmin]);

  // 5. 전체 공용 선수 DB 업데이트 헬퍼 (운영자/최고관리자 전용 - 진행자 불가)
  const updateGlobalPlayers = useCallback(
    async (list) => {
      const sorted = sortPlayers(list);
      setGlobalPlayers(sorted);
      if (!isAdmin) return;
      try {
        await setDoc(
          doc(db, 'global', 'playerDB'),
          {
            players: sorted,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
        hasServerSyncedGlobalRef.current = true;
        setGlobalDbExists(true);
      } catch (e) {
        console.error('Firestore global playerDB update error:', e);
        showNotice('오류', '공용 선수 DB 저장에 실패했습니다.');
      }
    },
    [isAdmin]
  );

  // 6. 선택된 대회 Firestore 실시간 업데이트 헬퍼 (토너먼트 중첩 배열 자동 직렬화 포함)
  const updateTourneyField = useCallback(
    async (field, value) => {
      if (!canScore || !activeTourneyId) return;
      try {
        const payloadValue =
          field === 'tourneySessions' ? serializeTourneySessionsForFirestore(value) : value;
        await setDoc(
          doc(db, 'tournaments', activeTourneyId),
          {
            [field]: payloadValue,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.error('Firestore update error:', e);
      }
    },
    [canScore, activeTourneyId]
  );

  // 7. 리그전 개별 경기 점수 원자적 병합 업데이트 (복수 진행자·운영자 동시 입력 시 덮어쓰기 방지)
  const updateLeagueMatchScore = useCallback(
    async (sessionId, matchId, s1, s2) => {
      if (!canScore || !activeTourneyId || !sessionId || !matchId) return;
      const completed = s1 !== '' || s2 !== '';

      setLeagueSessions((prev) =>
        prev.map((session) => {
          if (session.id !== sessionId) return session;
          return {
            ...session,
            matches: (session.matches || []).map((m) =>
              m.id === matchId ? { ...m, s1, s2, completed } : m
            )
          };
        })
      );

      try {
        const tourneyRef = doc(db, 'tournaments', activeTourneyId);
        await runTransaction(db, async (transaction) => {
          const snap = await transaction.get(tourneyRef);
          if (!snap.exists()) return;
          const data = snap.data();
          const latestSessions = Array.isArray(data.leagueSessions)
            ? data.leagueSessions
            : data.leagueSessions
            ? JSON.parse(data.leagueSessions)
            : [];
          const mergedSessions = latestSessions.map((session) => {
            if (session.id !== sessionId) return session;
            return {
              ...session,
              matches: (session.matches || []).map((m) =>
                m.id === matchId ? { ...m, s1, s2, completed } : m
              )
            };
          });
          transaction.update(tourneyRef, {
            leagueSessions: mergedSessions,
            updatedAt: serverTimestamp()
          });
        });
      } catch (e) {
        console.error('Firestore match score transaction error:', e);
      }
    },
    [canScore, activeTourneyId]
  );

  // 로그인 전용 처리 함수
  const handleLogin = async () => {
    const email = loginEmail.trim();
    if (!email || loginPw.length < 6) {
      setAuthError('올바른 이메일과 6자 이상의 비밀번호를 입력해주세요.');
      return;
    }
    setAuthBusy(true);
    setAuthError('');
    try {
      await signInWithEmailAndPassword(auth, email, loginPw);
      setLoginPw('');
      setIsLoginModal(false);
    } catch (e) {
      setAuthError('로그인 실패: 이메일 또는 비밀번호를 확인해주세요.');
    } finally {
      setAuthBusy(false);
    }
  };

  // 로그인 화면 -> 신규 운영자 계정 등록(권한 신청) 화면 전환
  const openSignupScreen = () => {
    setAuthError('');
    setSignupError('');
    setSignupName('');
    setSignupEmail(loginEmail.trim());
    setSignupPw('');
    setIsLoginModal(false);
    setIsSignupScreen(true);
  };

  // 신규 운영자 계정 등록(권한 신청) 처리 함수
  const handleSignup = async () => {
    const trimmedName = signupName.trim();
    const email = signupEmail.trim();
    if (!trimmedName) {
      setSignupError('이름을 입력해주세요.');
      return;
    }
    if (!email || signupPw.length < 6) {
      setSignupError('올바른 이메일과 6자 이상의 비밀번호를 입력해주세요.');
      return;
    }
    setSignupBusy(true);
    setSignupError('');
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, signupPw);
      await updateProfile(cred.user, { displayName: trimmedName }).catch(() => {});
      const isSuper = email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
      await setDoc(
        doc(db, 'userRoles', cred.user.uid),
        {
          name: trimmedName,
          email,
          role: isSuper ? 'superadmin' : 'guest',
          createdAt: serverTimestamp()
        },
        { merge: true }
      );
      setSignupName('');
      setSignupEmail('');
      setSignupPw('');
      setIsSignupScreen(false);
      showNotice(
        '신청 완료',
        isSuper
          ? `${trimmedName}님, 최고 관리자 계정으로 등록되었습니다.`
          : `${trimmedName}님의 신규 계정 등록(권한 신청)이 완료되었습니다.\n최고 관리자가 승인하면 운영자 또는 진행자 권한이 활성화됩니다.`
      );
    } catch (e) {
      setSignupError(`계정 등록 오류: ${e.message}`);
    } finally {
      setSignupBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setShowGlobalPlayerDb(false);
    } catch (e) {}
  };

  const handleOpenGlobalPlayerDb = useCallback(() => {
    setShowGlobalManual(false);
    setShowGlobalPlayerDb(true);
  }, []);

  const RootWrapper = Platform.OS === 'web' ? View : KeyboardAvoidingView;
  const rootWrapperProps =
    Platform.OS === 'web'
      ? { style: styles.container }
      : { style: styles.container, behavior: Platform.OS === 'ios' ? 'padding' : undefined };

  return (
    <SafeAreaProvider>
      <TranslationContext.Provider
        value={{ locale, toggleLocale: () => setLocale((l) => (l === 'ko' ? 'en' : 'ko')), t }}
      >
        <AuthContext.Provider
          value={{
            user,
            userName,
            role,
            isAdmin,
            isSuperAdmin: role === 'superadmin',
            isScorer,
            canScore,
            activeTourneyId,
            setActiveTourneyId,
            openLoginModal: () => {
              setAuthError('');
              setIsLoginModal(true);
            },
            logout: handleLogout
          }}
        >
          <TournamentContext.Provider
            value={{
              tourneyName,
              globalPlayers,
              updatePlayers: updateGlobalPlayers,
              refreshGlobalPlayers: () => {},
              leagueSessions,
              updateLeagueSessions: (sessions) => {
                setLeagueSessions(sessions);
                updateTourneyField('leagueSessions', sessions);
              },
              updateLeagueMatchScore,
              tourneySessions,
              updateTourneySessions: (sessions) => {
                setTourneySessions(sessions);
                updateTourneyField('tourneySessions', sessions);
              },
              rankingSystem,
              updateRankingSystem: (sys) => {
                setRankingSystem(sys);
                updateTourneyField('rankingSystem', sys);
              },
              savedTemplates,
              updateSavedTemplates: (tpls) => {
                setSavedTemplates(tpls);
                updateTourneyField('savedTemplates', tpls);
              }
            }}
          >
            <SafeAreaView style={styles.safeArea}>
              <RootWrapper {...rootWrapperProps}>
                {showGlobalManual ? (
                  <ManualScreen setScreen={() => setShowGlobalManual(false)} />
                ) : showGlobalPlayerDb && isAdmin ? (
                  <PlayerManagerScreen
                    setScreen={() => setShowGlobalPlayerDb(false)}
                    backLabel={t('backToTournaments')}
                  />
                ) : !activeTourneyId ? (
                  <TournamentSelectScreen
                    openManual={() => setShowGlobalManual(true)}
                    openGlobalPlayerDb={handleOpenGlobalPlayerDb}
                  />
                ) : (
                  <MainAppRouter />
                )}
              </RootWrapper>

              {/* 🔐 운영자·진행자 로그인 모달 (로그인 전용 - 열릴 때만 마운트) */}
              {isLoginModal && (
                <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsLoginModal(false)}>
                  <View style={styles.modalBg}>
                    <View style={[styles.modalBox, { padding: 25 }]}>
                      <Text style={[styles.sectionTitle, { fontSize: 18, marginBottom: 8 }]}>🔐 운영자 · 진행자 로그인</Text>
                      <Text style={{ fontSize: 12, color: '#666', marginBottom: 18, lineHeight: 18 }}>
                        일반 관전자는 로그인 없이 대회를 선택해 바로 관람할 수 있습니다. 최고 관리자, 운영자, 진행자만 로그인하세요.
                      </Text>

                      <TextInput
                        style={[
                          styles.input,
                          {
                            flex: 0,
                            width: '100%',
                            marginBottom: 12,
                            backgroundColor: '#f9f9f9',
                            borderRadius: 8,
                            paddingHorizontal: 12
                          }
                        ]}
                        placeholder="이메일 주소"
                        placeholderTextColor="#999"
                        keyboardType="email-address"
                        autoCapitalize="none"
                        value={loginEmail}
                        onChangeText={setLoginEmail}
                      />
                      <TextInput
                        style={[
                          styles.input,
                          {
                            flex: 0,
                            width: '100%',
                            marginBottom: 15,
                            backgroundColor: '#f9f9f9',
                            borderRadius: 8,
                            paddingHorizontal: 12
                          }
                        ]}
                        placeholder="비밀번호 (6자 이상)"
                        placeholderTextColor="#999"
                        secureTextEntry
                        value={loginPw}
                        onChangeText={setLoginPw}
                        onSubmitEditing={handleLogin}
                      />

                      {authError ? (
                        <Text style={{ color: '#EA4335', fontSize: 12, marginBottom: 12 }}>{authError}</Text>
                      ) : null}

                      <TouchableOpacity
                        style={[styles.genBtn, { backgroundColor: '#1A73E8', marginBottom: 14 }]}
                        disabled={authBusy}
                        onPress={handleLogin}
                      >
                        <Text style={styles.genBtnText}>로그인</Text>
                      </TouchableOpacity>

                      <View style={{ borderTopWidth: 1, borderColor: '#eee', paddingTop: 14, marginBottom: 10 }}>
                        <Text style={{ fontSize: 12, color: '#777', textAlign: 'center', marginBottom: 8 }}>
                          운영자·진행자 계정이 없으신가요?
                        </Text>
                        <TouchableOpacity
                          style={[styles.genBtn, { backgroundColor: '#34A853' }]}
                          disabled={authBusy}
                          onPress={openSignupScreen}
                        >
                          <Text style={styles.genBtnText}>신규 계정 등록(권한 신청)</Text>
                        </TouchableOpacity>
                      </View>

                      <TouchableOpacity
                        style={{ backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                        onPress={() => setIsLoginModal(false)}
                      >
                        <Text style={{ fontWeight: 'bold', color: '#333' }}>취소</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </Modal>
              )}

              {/* 📝 신규 계정 등록(권한 신청) 전용 화면 (열릴 때만 마운트) */}
              {isSignupScreen && (
                <Modal visible={true} transparent={false} animationType="none" onRequestClose={() => setIsSignupScreen(false)}>
                  <SafeAreaView style={styles.safeArea}>
                    <View style={styles.screenContainer}>
                      <View style={styles.header}>
                        <TouchableOpacity
                          onPress={() => {
                            setIsSignupScreen(false);
                            setIsLoginModal(true);
                          }}
                        >
                          <Text style={styles.backBtn}>← 로그인</Text>
                        </TouchableOpacity>
                        <Text style={styles.headerTitle}>신규 계정 등록(권한 신청)</Text>
                        <TouchableOpacity onPress={() => setIsSignupScreen(false)}>
                          <Text style={[styles.backBtn, { color: '#666' }]}>닫기</Text>
                        </TouchableOpacity>
                      </View>

                      <ScrollView
                        contentContainerStyle={{
                          flexGrow: 1,
                          justifyContent: 'center',
                          alignItems: 'center',
                          padding: 20,
                          paddingBottom: 60
                        }}
                        keyboardShouldPersistTaps="always"
                      >
                        <View
                          style={{
                            width: '100%',
                            maxWidth: 460,
                            backgroundColor: '#fff',
                            padding: 25,
                            borderRadius: 16,
                            borderWidth: 1,
                            borderColor: '#e0e0e0',
                            elevation: 3
                          }}
                        >
                          <Text style={{ fontSize: 36, textAlign: 'center', marginBottom: 10 }}>📝</Text>
                          <Text style={[styles.sectionTitle, { fontSize: 19, textAlign: 'center', marginBottom: 8 }]}>
                            신규 계정 등록(권한 신청)
                          </Text>
                          <Text
                            style={{
                              fontSize: 13,
                              color: '#666',
                              textAlign: 'center',
                              lineHeight: 20,
                              marginBottom: 22
                            }}
                          >
                            이름, 이메일, 비밀번호를 입력하여 계정을 신청하세요.{'\n'}
                            등록 후 최고 관리자가 승인하면 운영자 또는 진행자 권한이 부여됩니다.
                          </Text>

                          <Text style={styles.fieldLabel}>이름</Text>
                          <TextInput
                            style={[
                              styles.input,
                              {
                                flex: 0,
                                width: '100%',
                                marginBottom: 14,
                                backgroundColor: '#f9f9f9',
                                borderRadius: 8,
                                paddingHorizontal: 12
                              }
                            ]}
                            placeholder="이름을 입력하세요 (예: 홍길동)"
                            placeholderTextColor="#999"
                            value={signupName}
                            onChangeText={setSignupName}
                            maxLength={20}
                          />

                          <Text style={styles.fieldLabel}>이메일</Text>
                          <TextInput
                            style={[
                              styles.input,
                              {
                                flex: 0,
                                width: '100%',
                                marginBottom: 14,
                                backgroundColor: '#f9f9f9',
                                borderRadius: 8,
                                paddingHorizontal: 12
                              }
                            ]}
                            placeholder="이메일 주소를 입력하세요"
                            placeholderTextColor="#999"
                            keyboardType="email-address"
                            autoCapitalize="none"
                            value={signupEmail}
                            onChangeText={setSignupEmail}
                          />

                          <Text style={styles.fieldLabel}>비밀번호</Text>
                          <TextInput
                            style={[
                              styles.input,
                              {
                                flex: 0,
                                width: '100%',
                                marginBottom: 18,
                                backgroundColor: '#f9f9f9',
                                borderRadius: 8,
                                paddingHorizontal: 12
                              }
                            ]}
                            placeholder="비밀번호를 입력하세요 (6자 이상)"
                            placeholderTextColor="#999"
                            secureTextEntry
                            value={signupPw}
                            onChangeText={setSignupPw}
                          />

                          {signupError ? (
                            <Text style={{ color: '#EA4335', fontSize: 13, marginBottom: 14 }}>{signupError}</Text>
                          ) : null}

                          <TouchableOpacity
                            style={[styles.genBtn, { backgroundColor: '#34A853', marginBottom: 12 }]}
                            disabled={signupBusy}
                            onPress={handleSignup}
                          >
                            <Text style={styles.genBtnText}>
                              {signupBusy ? '신청 처리 중...' : '신규 계정 등록 신청'}
                            </Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={{
                              backgroundColor: '#eef2f6',
                              padding: 13,
                              borderRadius: 8,
                              alignItems: 'center',
                              borderWidth: 1,
                              borderColor: '#d2e3fc'
                            }}
                            onPress={() => {
                              setIsSignupScreen(false);
                              setIsLoginModal(true);
                            }}
                          >
                            <Text style={{ fontWeight: 'bold', color: '#1A73E8', fontSize: 14 }}>
                              ← 로그인 화면으로 돌아가기
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </ScrollView>
                    </View>
                  </SafeAreaView>
                </Modal>
              )}
            </SafeAreaView>
          </TournamentContext.Provider>
        </AuthContext.Provider>
      </TranslationContext.Provider>
    </SafeAreaProvider>
  );
}

// Part 4. 루트 App 컴포넌트 — 인증·DB 실시간 동기화 및 로그인/가입 모달 끝까지
