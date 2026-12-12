// App.js — 루트 진입점, 전역 Context 공급자(다국어·인증/권한·대회 데이터), Firestore 실시간 동기화 및 트랜잭션 저장, 로그인/회원가입 모달

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  SafeAreaView,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Modal,
  Platform,
  StatusBar,
  ActivityIndicator,
  ScrollView
} from 'react-native';
import { auth, db } from './firebaseConfig';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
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
  DEFAULT_CLUB_KEY,
  safeJsonParse,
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
  ManualScreen,
  PlayerManagerScreen
} from './appScreens';

// 웹 환경 인쇄(@media print) 시 스크롤 영역 잘림 방지 스타일 주입
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const styleId = 'tt-manager-print-style';
  if (!document.getElementById(styleId)) {
    const styleEl = document.createElement('style');
    styleEl.id = styleId;
    styleEl.textContent = `
      @media print {
        html, body, #root {
          height: auto !important;
          overflow: visible !important;
        }
        * {
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
      }
    `;
    document.head.appendChild(styleEl);
  }
}

// ==========================================
// 🚀 루트 App 컴포넌트
// ==========================================
export default function App() {
  // 1. 다국어(한/영) 상태
  const [locale, setLocale] = useState('ko');

  const toggleLocale = useCallback(() => {
    setLocale((prev) => (prev === 'ko' ? 'en' : 'ko'));
  }, []);

  const t = useCallback(
    (key, params = {}) => {
      let str = translations[locale]?.[key] ?? translations.ko?.[key] ?? key;
      if (params && typeof params === 'object') {
        Object.keys(params).forEach((k) => {
          str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(params[k] ?? ''));
        });
      }
      return str;
    },
    [locale]
  );

  // 2. 인증 및 등급별 권한 상태 ('superadmin' | 'admin' | 'scorer' | 'guest')
  const [user, setUser] = useState(null);
  const [userName, setUserName] = useState('');
  const [role, setRole] = useState('guest');
  const [authLoading, setAuthLoading] = useState(true);

  // 로그인 / 회원가입 모달 상태
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [authTab, setAuthTab] = useState('login'); // 'login' | 'signup'
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authNameInput, setAuthNameInput] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // 3. 활성 대회 및 로비 하위 화면 상태
  const [activeTourneyId, setActiveTourneyId] = useState(null);
  const [lobbySubScreen, setLobbySubScreen] = useState('list'); // 'list' | 'manual' | 'playerDb'

  // 4. 공용 선수 DB 및 선택된 대회의 실시간 데이터 상태
  const [globalPlayers, setGlobalPlayers] = useState([]);
  const [tourneyName, setTourneyName] = useState('');
  const [leagueSessions, setLeagueSessions] = useState(() => createDefaultLeagueSessions());
  const [tourneySessions, setTourneySessions] = useState(() => createDefaultTourneySessions(t));
  const [rankingSystem, setRankingSystem] = useState('points');
  const [savedTemplates, setSavedTemplates] = useState([]);

  const isSuperAdmin = role === 'superadmin';
  const isAdmin = role === 'superadmin' || role === 'admin';
  const isScorer = role === 'scorer';
  const canScore = role === 'superadmin' || role === 'admin' || role === 'scorer';

  // Firebase Auth 및 userRoles 실시간 구독
  useEffect(() => {
    let unsubRole = null;

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      if (unsubRole) {
        unsubRole();
        unsubRole = null;
      }

      if (!currentUser) {
        setUser(null);
        setUserName('');
        setRole('guest');
        setAuthLoading(false);
        return;
      }

      setUser(currentUser);
      const emailLower = (currentUser.email || '').toLowerCase();
      const isRootSuper = emailLower === SUPER_ADMIN_EMAIL.toLowerCase();

      if (isRootSuper) {
        setRole('superadmin');
        setUserName('최고관리자');
        setAuthLoading(false);
        setDoc(
          doc(db, 'userRoles', currentUser.uid),
          {
            email: currentUser.email || '',
            role: 'superadmin',
            updatedAt: serverTimestamp()
          },
          { merge: true }
        ).catch(() => {});
      }

      unsubRole = onSnapshot(
        doc(db, 'userRoles', currentUser.uid),
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() || {};
            const resolvedRole = isRootSuper ? 'superadmin' : data.role || 'guest';
            setRole(resolvedRole);
            setUserName(data.name || data.memo || (isRootSuper ? '최고관리자' : ''));
          } else {
            const defaultRole = isRootSuper ? 'superadmin' : 'guest';
            setRole(defaultRole);
            setUserName(isRootSuper ? '최고관리자' : '');
            setDoc(
              doc(db, 'userRoles', currentUser.uid),
              {
                email: currentUser.email || '',
                role: defaultRole,
                createdAt: serverTimestamp()
              },
              { merge: true }
            ).catch(() => {});
          }
          setAuthLoading(false);
        },
        (err) => {
          console.warn('userRoles doc listener error:', err?.message || err);
          if (!isRootSuper) setRole('guest');
          setAuthLoading(false);
        }
      );
    });

    return () => {
      if (unsubRole) unsubRole();
      unsubAuth();
    };
  }, []);

  // 전체 대회 공용 선수 DB 실시간 구독 (global/players)
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'global', 'players'),
      (snap) => {
        if (!snap.exists()) {
          setGlobalPlayers([]);
          return;
        }
        const rawList = safeJsonParse(snap.data()?.list, []);
        const normalized = (Array.isArray(rawList) ? rawList : [])
          .map((item) => {
            if (typeof item === 'string') {
              return { name: item.trim(), club: DEFAULT_CLUB_KEY };
            }
            return {
              name: (item?.name || '').trim(),
              club: (item?.club || '').trim() || DEFAULT_CLUB_KEY
            };
          })
          .filter((p) => p.name.length > 0);
        setGlobalPlayers(sortPlayers(normalized));
      },
      (err) => {
        console.warn('Global players listener error:', err?.message || err);
      }
    );

    return () => unsub();
  }, [user?.uid]);

  // 선택된 대회 문서 실시간 구독 (tournaments/{activeTourneyId})
  useEffect(() => {
    if (!activeTourneyId) {
      setTourneyName('');
      setLeagueSessions(createDefaultLeagueSessions());
      setTourneySessions(createDefaultTourneySessions(t));
      setRankingSystem('points');
      setSavedTemplates([]);
      return;
    }

    const unsub = onSnapshot(
      doc(db, 'tournaments', activeTourneyId),
      (snap) => {
        if (!snap.exists()) {
          setActiveTourneyId(null);
          return;
        }
        const data = snap.data() || {};
        setTourneyName(data.name || '');

        const parsedLeague = safeJsonParse(data.leagueSessions, null);
        if (Array.isArray(parsedLeague) && parsedLeague.length > 0) {
          setLeagueSessions(
            parsedLeague.map((s, idx) => ({
              id: s.id || `g${idx + 1}`,
              name: s.name || `${idx + 1}조`,
              players: Array.isArray(s.players) ? s.players : [],
              matches: Array.isArray(s.matches) ? s.matches : [],
              tieBreakers: s.tieBreakers && typeof s.tieBreakers === 'object' ? s.tieBreakers : {},
              isLocked: Boolean(s.isLocked || (Array.isArray(s.matches) && s.matches.length > 0))
            }))
          );
        } else {
          setLeagueSessions(createDefaultLeagueSessions());
        }

        const parsedTourney = safeJsonParse(data.tourneySessions, null);
        if (Array.isArray(parsedTourney) && parsedTourney.length > 0) {
          setTourneySessions(deserializeTourneySessionsFromFirestore(parsedTourney));
        } else {
          setTourneySessions(createDefaultTourneySessions(t));
        }

        setRankingSystem(data.rankingSystem === 'wins' ? 'wins' : 'points');

        const parsedTemplates = safeJsonParse(data.savedTemplates, []);
        setSavedTemplates(Array.isArray(parsedTemplates) ? parsedTemplates : []);
      },
      (err) => {
        console.warn('Active tournament listener error:', err?.message || err);
      }
    );

    return () => unsub();
  }, [activeTourneyId, t]);

  // 공용 선수 DB 저장 (운영자·최고관리자 전용)
  const updatePlayers = useCallback(
    async (nextPlayers) => {
      if (!isAdmin) return;
      const sorted = sortPlayers(
        (Array.isArray(nextPlayers) ? nextPlayers : []).map((p) =>
          typeof p === 'string'
            ? { name: p.trim(), club: DEFAULT_CLUB_KEY }
            : { name: (p?.name || '').trim(), club: (p?.club || '').trim() || DEFAULT_CLUB_KEY }
        )
      );
      setGlobalPlayers(sorted);
      try {
        await setDoc(
          doc(db, 'global', 'players'),
          {
            list: sorted,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.error('Failed to update global players:', e);
        showNotice(t('error'), '공용 선수 명단 저장 중 오류가 발생했습니다.');
      }
    },
    [isAdmin, t]
  );

  // 리그전 세션 전체 저장 (운영자·최고관리자 전용)
  const updateLeagueSessions = useCallback(
    async (nextSessions) => {
      if (!activeTourneyId || !isAdmin) return;
      setLeagueSessions(nextSessions);
      try {
        await setDoc(
          doc(db, 'tournaments', activeTourneyId),
          {
            leagueSessions: nextSessions,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.error('Failed to update league sessions:', e);
      }
    },
    [activeTourneyId, isAdmin]
  );

  // 리그전 개별 경기 점수 원자적 업데이트 (트랜잭션으로 다중 진행자 동시 입력 충돌 방지)
  const updateLeagueMatchScore = useCallback(
    async (sessionId, matchId, s1, s2) => {
      if (!activeTourneyId || !canScore) return;
      const isCompleted = s1 !== '' || s2 !== '';

      // 낙관적 로컬 상태 반영
      setLeagueSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          return {
            ...s,
            matches: (s.matches || []).map((m) =>
              m.id === matchId ? { ...m, s1, s2, completed: isCompleted } : m
            )
          };
        })
      );

      try {
        const tourneyRef = doc(db, 'tournaments', activeTourneyId);
        await runTransaction(db, async (transaction) => {
          const snap = await transaction.get(tourneyRef);
          if (!snap.exists()) return;
          const currentSessions = safeJsonParse(snap.data()?.leagueSessions, []);
          if (!Array.isArray(currentSessions) || currentSessions.length === 0) return;

          const mergedSessions = currentSessions.map((s) => {
            if (s.id !== sessionId) return s;
            return {
              ...s,
              matches: (s.matches || []).map((m) =>
                m.id === matchId ? { ...m, s1, s2, completed: isCompleted } : m
              )
            };
          });

          transaction.update(tourneyRef, {
            leagueSessions: mergedSessions,
            updatedAt: serverTimestamp()
          });
        });
      } catch (e) {
        console.error('Failed to update league match score via transaction:', e);
      }
    },
    [activeTourneyId, canScore]
  );

  // 토너먼트 세션 전체 저장 (Firestore 중첩 배열 안전 직렬화 포함)
  const updateTourneySessions = useCallback(
    async (nextSessions) => {
      if (!activeTourneyId || !canScore) return;
      const deserialized = deserializeTourneySessionsFromFirestore(nextSessions);
      const serialized = serializeTourneySessionsForFirestore(deserialized);
      setTourneySessions(deserialized);
      try {
        await setDoc(
          doc(db, 'tournaments', activeTourneyId),
          {
            tourneySessions: serialized,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.error('Failed to update tourney sessions:', e);
      }
    },
    [activeTourneyId, canScore]
  );

  // 순위 산정 기준(승점제/다승제) 저장
  const updateRankingSystem = useCallback(
    async (nextSystem) => {
      if (!activeTourneyId || !isAdmin) return;
      setRankingSystem(nextSystem);
      try {
        await setDoc(
          doc(db, 'tournaments', activeTourneyId),
          {
            rankingSystem: nextSystem,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.error('Failed to update ranking system:', e);
      }
    },
    [activeTourneyId, isAdmin]
  );

  // 저장된 조 명단 템플릿 저장
  const updateSavedTemplates = useCallback(
    async (nextTemplates) => {
      if (!activeTourneyId || !isAdmin) return;
      setSavedTemplates(nextTemplates);
      try {
        await setDoc(
          doc(db, 'tournaments', activeTourneyId),
          {
            savedTemplates: nextTemplates,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.error('Failed to update saved templates:', e);
      }
    },
    [activeTourneyId, isAdmin]
  );

  // 로그인 및 회원가입 처리
  const handleAuthSubmit = async () => {
    if (authSubmitting) return;
    const email = authEmail.trim();
    const pw = authPassword;

    if (!email || pw.length < 6) {
      showNotice('입력 확인', '이메일과 6자 이상의 비밀번호를 입력해주세요.');
      return;
    }

    setAuthSubmitting(true);
    try {
      if (authTab === 'login') {
        await signInWithEmailAndPassword(auth, email, pw);
        setShowLoginModal(false);
        setAuthEmail('');
        setAuthPassword('');
        setAuthNameInput('');
      } else {
        const trimmedName = authNameInput.trim();
        if (!trimmedName) {
          showNotice('입력 확인', '성함 또는 소속을 입력해주세요.');
          setAuthSubmitting(false);
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, email, pw);
        const isRootSuper = email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
        await setDoc(
          doc(db, 'userRoles', cred.user.uid),
          {
            email,
            name: trimmedName,
            role: isRootSuper ? 'superadmin' : 'guest',
            createdAt: serverTimestamp()
          },
          { merge: true }
        );
        setShowLoginModal(false);
        setAuthEmail('');
        setAuthPassword('');
        setAuthNameInput('');
        if (!isRootSuper) {
          showNotice(
            '가입 신청 완료',
            '회원가입이 완료되었습니다.\n최고 관리자가 운영자 또는 진행자 권한을 승인하면 즉시 활성화됩니다.'
          );
        }
      }
    } catch (e) {
      showNotice('인증 오류', e?.message || '이메일 또는 비밀번호를 다시 확인해주세요.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const logout = useCallback(async () => {
    try {
      await signOut(auth);
      setLobbySubScreen('list');
    } catch (e) {
      showNotice('오류', '로그아웃 중 문제가 발생했습니다.');
    }
  }, []);

  const openLoginModal = useCallback(() => {
    setAuthTab('login');
    setShowLoginModal(true);
  }, []);

  // 로비 권한 해제 시 공용 선수 DB 하위 화면 자동 복귀
  useEffect(() => {
    if (!isAdmin && lobbySubScreen === 'playerDb') {
      setLobbySubScreen('list');
    }
  }, [isAdmin, lobbySubScreen]);

  const translationCtxValue = useMemo(
    () => ({ t, locale, toggleLocale }),
    [t, locale, toggleLocale]
  );

  const authCtxValue = useMemo(
    () => ({
      user,
      userName,
      role,
      isSuperAdmin,
      isAdmin,
      isScorer,
      canScore,
      activeTourneyId,
      setActiveTourneyId: (id) => {
        setLobbySubScreen('list');
        setActiveTourneyId(id);
      },
      openLoginModal,
      logout
    }),
    [user, userName, role, isSuperAdmin, isAdmin, isScorer, canScore, activeTourneyId, openLoginModal, logout]
  );

  const tournamentCtxValue = useMemo(
    () => ({
      tourneyName,
      globalPlayers,
      updatePlayers,
      leagueSessions,
      updateLeagueSessions,
      updateLeagueMatchScore,
      tourneySessions,
      updateTourneySessions,
      rankingSystem,
      updateRankingSystem,
      savedTemplates,
      updateSavedTemplates
    }),
    [
      tourneyName,
      globalPlayers,
      updatePlayers,
      leagueSessions,
      updateLeagueSessions,
      updateLeagueMatchScore,
      tourneySessions,
      updateTourneySessions,
      rankingSystem,
      updateRankingSystem,
      savedTemplates,
      updateSavedTemplates
    ]
  );

  return (
    <TranslationContext.Provider value={translationCtxValue}>
      <AuthContext.Provider value={authCtxValue}>
        <TournamentContext.Provider value={tournamentCtxValue}>
          <SafeAreaView style={styles.safeArea}>
            <StatusBar barStyle="dark-content" backgroundColor="#fff" />

            {authLoading ? (
              <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                <ActivityIndicator size="large" color="#1A73E8" />
                <Text style={{ marginTop: 12, fontSize: 14, color: '#666' }}>
                  대회 운영 시스템 불러오는 중...
                </Text>
              </View>
            ) : activeTourneyId ? (
              <MainAppRouter />
            ) : lobbySubScreen === 'manual' ? (
              <ManualScreen setScreen={() => setLobbySubScreen('list')} />
            ) : lobbySubScreen === 'playerDb' && isAdmin ? (
              <PlayerManagerScreen
                setScreen={() => setLobbySubScreen('list')}
                backLabel={t('backToTournaments')}
              />
            ) : (
              <TournamentSelectScreen
                openManual={() => setLobbySubScreen('manual')}
                openGlobalPlayerDb={() => setLobbySubScreen('playerDb')}
              />
            )}

            {/* 운영자 · 진행자 로그인 및 권한 가입 신청 모달 */}
            {showLoginModal && (
              <Modal
                visible={true}
                transparent
                animationType="none"
                onRequestClose={() => setShowLoginModal(false)}
              >
                <View style={styles.modalBg}>
                  <ScrollView
                    contentContainerStyle={{
                      flexGrow: 1,
                      justifyContent: 'center',
                      alignItems: 'center',
                      padding: 16
                    }}
                    keyboardShouldPersistTaps="always"
                  >
                    <View style={[styles.modalBox, { width: '100%', maxWidth: 420 }]}>
                      <Text style={[styles.sectionTitle, { fontSize: 18, textAlign: 'center', marginBottom: 14 }]}>
                        🔐 운영자 · 진행자 계정 인증
                      </Text>

                      <View style={styles.radioGroup}>
                        <TouchableOpacity
                          style={[styles.radioBtn, authTab === 'login' && styles.radioBtnActive]}
                          onPress={() => setAuthTab('login')}
                        >
                          <Text style={[styles.radioText, authTab === 'login' && styles.radioTextActive]}>
                            로그인
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.radioBtn, authTab === 'signup' && styles.radioBtnActive]}
                          onPress={() => setAuthTab('signup')}
                        >
                          <Text style={[styles.radioText, authTab === 'signup' && styles.radioTextActive]}>
                            권한 가입 신청
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {authTab === 'signup' && (
                        <TextInput
                          style={[
                            styles.input,
                            {
                              flex: 0,
                              width: '100%',
                              backgroundColor: '#f9f9f9',
                              borderRadius: 8,
                              paddingHorizontal: 12,
                              marginBottom: 10
                            }
                          ]}
                          placeholder="성함 또는 소속 (예: 홍길동 / 경기부)"
                          placeholderTextColor="#999"
                          value={authNameInput}
                          onChangeText={setAuthNameInput}
                          maxLength={25}
                        />
                      )}

                      <TextInput
                        style={[
                          styles.input,
                          {
                            flex: 0,
                            width: '100%',
                            backgroundColor: '#f9f9f9',
                            borderRadius: 8,
                            paddingHorizontal: 12,
                            marginBottom: 10
                          }
                        ]}
                        placeholder="이메일 주소"
                        placeholderTextColor="#999"
                        autoCapitalize="none"
                        keyboardType="email-address"
                        value={authEmail}
                        onChangeText={setAuthEmail}
                      />

                      <TextInput
                        style={[
                          styles.input,
                          {
                            flex: 0,
                            width: '100%',
                            backgroundColor: '#f9f9f9',
                            borderRadius: 8,
                            paddingHorizontal: 12,
                            marginBottom: 14
                          }
                        ]}
                        placeholder="비밀번호 (6자 이상)"
                        placeholderTextColor="#999"
                        secureTextEntry
                        value={authPassword}
                        onChangeText={setAuthPassword}
                        onSubmitEditing={handleAuthSubmit}
                      />

                      {authTab === 'signup' && (
                        <Text style={{ fontSize: 12, color: '#666', lineHeight: 18, marginBottom: 14 }}>
                          ※ 일반 관전자는 로그인 없이 바로 대회를 조회할 수 있습니다. 가입 후 최고 관리자가 운영자 또는 진행자 권한을 승인하면 편집 기능이 활성화됩니다.
                        </Text>
                      )}

                      <View style={{ flexDirection: 'row', gap: 10 }}>
                        <TouchableOpacity
                          style={{
                            flex: 1,
                            backgroundColor: '#ccc',
                            padding: 13,
                            borderRadius: 8,
                            alignItems: 'center'
                          }}
                          onPress={() => setShowLoginModal(false)}
                        >
                          <Text style={{ fontWeight: 'bold', color: '#333' }}>닫기</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={{
                            flex: 1,
                            backgroundColor: '#1A73E8',
                            padding: 13,
                            borderRadius: 8,
                            alignItems: 'center'
                          }}
                          disabled={authSubmitting}
                          onPress={handleAuthSubmit}
                        >
                          <Text style={{ fontWeight: 'bold', color: '#fff' }}>
                            {authSubmitting ? '처리 중...' : authTab === 'login' ? '로그인' : '가입 신청'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </ScrollView>
                </View>
              </Modal>
            )}
          </SafeAreaView>
        </TournamentContext.Provider>
      </AuthContext.Provider>
    </TranslationContext.Provider>
  );
}