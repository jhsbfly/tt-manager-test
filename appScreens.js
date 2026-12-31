// appScreens.js — 사용 설명서, 공용 선수 관리 DB, 토너먼트(본선 대진) 및 리그전(조별 예선) 화면

import React, { useState, useEffect, useMemo, useCallback, useRef, useContext } from 'react';
import {
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  Alert,
  Platform,
  Keyboard,
  ActivityIndicator
} from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import { db } from './firebaseConfig';
import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  runTransaction
} from 'firebase/firestore';
import {
  showNotice,
  captureViewToImage,
  downloadImageOnWeb,
  printViewOnWeb,
  copyTextToClipboard,
  shareTextSafe,
  toSafeDocId,
  DEFAULT_CLUB_KEY,
  getDisplayClubName,
  normalizeName,
  normalizePlayerRecord,
  PLAYER_GRADES,
  splitPlayerNameAndGrade,
  formatPlayerShortName,
  formatPlayerDbLabel,
  extractPhoneLast4,
  isPlayerInMatch,
  getMatchScoreLockState,
  sanitizeDetailRating,
  extractNumber,
  sortPlayers,
  getEffectiveSkillRating,
  calculateGroupSplitPlan,
  computeGroupPreviewStats,
  autoGenerateLeagueGroups,
  shuffleArray,
  getMatchKey,
  serializeRoundsForFirestore,
  deserializeRoundsFromFirestore,
  serializeTourneySessionsForFirestore,
  deserializeTourneySessionsFromFirestore,
  getColorForPlayer,
  calculateStandingsData,
  getStandardBracketOrder,
  extractTournamentDivisionRanking,
  TranslationContext,
  AuthContext,
  TournamentContext,
  styles,
  confirmAction,
  getServerNowMs,
  hasDecimalGradeError,
  parseStrictPublicGrade,
  ensurePlayerId,
  stripGradeSuffix
} from './appUtils';
import { exportScorecardsToA4Pdf } from './src/team/pdfDriver';
import PrecisionBracketBoard from './src/team/PrecisionBracketBoard';
import {
  notifyTableBoardMatchFinished,
  makeIndKnockoutMatchKey,
  makeIndDivLeagueMatchKey,
  makeLegacyIndLeagueMatchKey,
  formatTableBadgeText,
  resolveGroupTableLabel
} from './src/team/tableBoardUtils';

// ==========================================
// 📖 화면 1: 앱 사용 설명서
// ==========================================
const MANUAL_SECTIONS_DATA = {
  ko: [
    {
      id: 'create',
      title: '🏠 1. 대회 개설 및 참가 신청',
      accent: '#1E40AF',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: '간편 대회 개설:',
          body: '약식 개인전·약식 단체전·정식 오픈대회(개인+단체) 중 선택해 빠르게 대회를 열고 요강과 포스터를 등록합니다.'
        },
        {
          head: '온라인 신청 및 조회·수정:',
          body: '별도 로그인 없이 이름·부수·동호회·4자리 PIN으로 참가 신청과 수정이 가능하며, 운영자 승인 시 선수 DB에 자동 등록됩니다.'
        },
        {
          head: '마감 관리:',
          body: '운영자는 참가 신청 마감과 신청 조회·수정 마감을 각각 설정할 수 있습니다.'
        },
        {
          head: '새 대회 알림함 · 원클릭 초대장 공유:',
          body: '대회 개설 시 알림 범위(전체 지역/지정 동호회/알림 안 보냄)를 지정하고, 참가신청 직행 링크가 포함된 초대장을 단톡방·밴드에 1클릭으로 공유합니다.'
        }
      ]
    },
    {
      id: 'playerDb',
      title: '👥 2. 공용 선수 관리 DB',
      accent: '#0F766E',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: '전체 대회 공용 사용:',
          body: '한 번 등록한 동호회와 선수는 개설되는 모든 대회에서 공통으로 불러와 사용합니다.'
        },
        {
          head: '사전 회원(선수) 등록 신청:',
          body: '대회가 개설되기 전에도 메인 화면에서 미리 공용 선수 DB 회원 등록을 신청할 수 있으며, 운영자 승인 후 참가선수 로그인 및 모든 대회 간편 신청에 바로 활용됩니다.'
        },
        {
          head: '부수 자동 정렬:',
          body: '성명과 부수(선수부~15부, + 상위 포함)를 기준으로 부수순·가나다순으로 자동 정렬됩니다.'
        },
        {
          head: '수정 즉시 반영:',
          body: '선수 DB에서 이름이나 부수 오타를 고치면 진행 중인 대진표와 기록지에도 바로 반영됩니다.'
        }
      ]
    },
    {
      id: 'play',
      title: '🔄 3. 개인전 · 단체전 경기 운영',
      accent: '#115E59',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: '자동 팀·조 편성:',
          body: '공용 DB나 신청 명단에서 버튼 한 번으로 부수 균등 배정과 같은 동호회 분산 편성을 지원합니다.'
        },
        {
          head: '개인전 (리그전 · 토너먼트):',
          body: '연속 경기를 줄이고 심판을 공평하게 배정하며, 예선 순위를 불러와 2강~256강 본선 대진표를 자동 생성합니다.'
        },
        {
          head: '단체전 (팀대항):',
          body: '3~4인 팀 단위(3전 2선승 / 5전 3선승)로 예선과 본선을 진행하며, 세부 경기 점수를 입력하면 팀 승패와 순위가 자동 계산됩니다.'
        },
        {
          head: '당일 예외 처리:',
          body: '대회 당일 기권·부전승, 현장 추가, 팀원 교체를 기존 대진표 손상 없이 처리합니다.'
        }
      ]
    },
    {
      id: 'tableBoard',
      title: '🏓 4. 테이블 현황 관리 (선택 기능)',
      accent: '#C2410C',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: '구장 구조도 및 배정:',
          body: '대회 개설 시 사용 여부를 선택하며, 구장 모양에 맞게 탁구대를 배치하고 조별(개인 1면 / 단체 2면)로 배정합니다.'
        },
        {
          head: '자동 다음 경기 호출:',
          body: '[경기 시작] 후 결과가 입력되면 대기 중인 다음 경기가 자동으로 호출되며, 전광판 화면과 선수 검색을 지원합니다.'
        }
      ]
    },
    {
      id: 'printResult',
      title: '🖨️ 5. 기록지 · PDF 출력 · 대회 결과',
      accent: '#0369A1',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: '기록지 및 A4 PDF:',
          body: '심판 기록지(A4 4분할 PDF), 단체전 오더지·공식 기록지, 대진표를 이미지·PDF·인쇄로 간편하게 출력합니다. (배정 탁구대 번호 자동 표시)'
        },
        {
          head: '전체 현황 · A4 상장 출력 · 입상 결과:',
          body: '전체 조 편성 현황 공유·이미지 저장, 부서별 1위·2위·공동 3위 집계, A4 상장 일괄 출력(PDF/PNG) 및 입상자 본인 상장 저장을 지원합니다.'
        },
        {
          head: '참가자 전용 [🎯 내 경기 홈]:',
          body: '참가선수 PIN 로그인 즉시 내 참여 대회의 진행 상태, 배정 조, 호출 탁구대, 내 출전 경기 바로가기가 한눈에 표시됩니다.'
        }
      ]
    },
    {
      id: 'roles',
      title: '👑 6. 등급별 권한 및 잠금 보호',
      accent: '#EA4335',
      bg: '#FFFCFB',
      border: '#FDEEEA',
      items: [
        {
          head: '최고 관리자:',
          headColor: '#0F172A',
          body: '대회 삭제 및 운영자·진행자 계정 발급과 권한 관리를 담당합니다.'
        },
        {
          head: '운영자:',
          headColor: '#EA4335',
          body: '대회 개설, 참가 승인, 선수 DB 관리, 조 편성, 테이블 배정, 참가자 점수 입력 허용(ON/OFF) 등 전체 대회를 운영합니다.'
        },
        {
          head: '진행자 (스태프 · 지정 진행자):',
          headColor: '#00695C',
          body: '대진 설정 화면 없이 리그·단체전·토너먼트 점수를 안전하게 입력합니다.'
        },
        {
          head: '참가 선수 (참가선수 로그인):',
          headColor: '#1A73E8',
          body: '등록한 4자리 PIN으로 로그인해 허용된 본인 출전 경기의 점수를 직접 입력합니다.'
        },
        {
          head: '일반 관전자:',
          headColor: '#475569',
          body: '로그인 없이 대회 요강, 참가 신청, 실시간 대진표와 테이블 현황, 최종 결과를 확인합니다.'
        },
        {
          head: '[잠금 보호 및 기록 보존]',
          headColor: '#B91C1C',
          body: '참가자가 입력한 점수는 설정 시간(기본 5분) 후 자동 잠금되며(운영자 해제 가능), 대진표 잠금 및 [대회 최종 종료]로 경기 기록을 안전하게 보존합니다.'
        }
      ]
    }
  ],
  en: [
    {
      id: 'create',
      title: '🏠 1. Create & Register',
      accent: '#1E40AF',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: 'Quick Setup:',
          body: 'Choose Quick Singles, Quick Team, or Full Open (Singles + Team) and add event info and poster.'
        },
        {
          head: 'Online Registration:',
          body: 'Register, check, or edit entries without logging in using name, division, club, and a 4-digit PIN. Approved players sync to the Global DB.'
        },
        {
          head: 'Deadline Control:',
          body: 'Operators can close registration and entry editing separately.'
        },
        {
          head: 'New Tournament Alerts & Direct Invite Link:',
          body: 'Set notice scope (All/Selected Clubs/Off) when creating a tournament and share a 1-click invite with a direct registration URL.'
        }
      ]
    },
    {
      id: 'playerDb',
      title: '👥 2. Global Player DB',
      accent: '#0F766E',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: 'Shared Across Events:',
          body: 'Clubs and players registered once can be reused in every tournament.'
        },
        {
          head: 'Pre-Registration Membership:',
          body: 'Players can apply for Global Player DB membership from the lobby even before any tournament opens; once approved, PIN login and quick registration work immediately.'
        },
        {
          head: 'Auto Division Sort:',
          body: 'Automatically sorts players by division (Pro to Div 15, including + top-tier) and name.'
        },
        {
          head: 'Live Typo Sync:',
          body: 'Fixing a name or division in the DB immediately updates active brackets and scorecards.'
        }
      ]
    },
    {
      id: 'play',
      title: '🔄 3. Singles & Team Play',
      accent: '#115E59',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: 'Auto Team & Group Wizards:',
          body: 'Balance divisions and spread same-club players with one tap.'
        },
        {
          head: 'Singles (League & Knockout):',
          body: 'Fair match order and referee assignment, plus 2–256 knockout brackets imported from league rankings.'
        },
        {
          head: 'Team Matches:',
          body: 'Supports 3–4 player teams (Best-of-3 / Best-of-5) with automatic team scoring and standings.'
        },
        {
          head: 'Day-of Exceptions:',
          body: 'Handle walkovers, walk-in entries, and team substitutes without breaking the bracket.'
        }
      ]
    },
    {
      id: 'tableBoard',
      title: '🏓 4. Live Table Board (Optional)',
      accent: '#C2410C',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: 'Hall Layout & Assignment:',
          body: 'Enable per tournament, arrange tables to match the venue, and assign groups (1 table for singles, 2 for teams).'
        },
        {
          head: 'Auto Next-Match Call:',
          body: 'Automatically calls the next match once a result is saved, with spectator search and full-screen display.'
        }
      ]
    },
    {
      id: 'printResult',
      title: '🖨️ 5. Scorecards, PDF & Results',
      accent: '#0369A1',
      bg: '#FFFFFF',
      border: '#E2E8F0',
      items: [
        {
          head: 'Scorecards & A4 PDF:',
          body: 'Export 4-up A4 referee PDFs, team order/score sheets, and brackets with assigned table numbers.'
        },
        {
          head: 'Overview, A4 Certificates & Podium:',
          body: 'Share draws as text/image, export A4 award certificates (PDF/PNG), and let medalists download their own certificates.'
        },
        {
          head: 'Participant [🎯 My Matches] Hub:',
          body: 'After PIN login, jump directly to your active tournament status, assigned group, live table call badge, and 1-tap match score entry.'
        }
      ]
    },
    {
      id: 'roles',
      title: '👑 6. Roles & Lock Protection',
      accent: '#EA4335',
      bg: '#FFFCFB',
      border: '#FDEEEA',
      items: [
        {
          head: 'Super Admin:',
          headColor: '#0F172A',
          body: 'Deletes tournaments and manages operator/scorer accounts.'
        },
        {
          head: 'Operator:',
          headColor: '#EA4335',
          body: 'Runs tournaments, approves entries, manages Player DB, groups, tables, and player self-scoring.'
        },
        {
          head: 'Scorer (Staff · Designated):',
          headColor: '#00695C',
          body: 'Safely enters league, team, and knockout scores without setup access.'
        },
        {
          head: 'Participant (Player Login):',
          headColor: '#1A73E8',
          body: 'Logs in with a 4-digit PIN to enter scores for own matches when enabled.'
        },
        {
          head: 'Spectator:',
          headColor: '#475569',
          body: 'Views info, registers, and follows live brackets, tables, and results without login.'
        },
        {
          head: '[Lock & Preservation]',
          headColor: '#B91C1C',
          body: 'Player scores auto-lock after the set timer (default 5 min, unlockable by operators), and bracket/final close locks preserve all records.'
        }
      ]
    }
  ]
};

export function ManualScreen({ setScreen, onBack, goBack }) {
  const handleBack = onBack || goBack || (() => setScreen?.('Home'));
  const { t, lang, locale } = useContext(TranslationContext);
  const currentLocale = (locale || lang) === 'en' ? 'en' : 'ko';
  const sections = MANUAL_SECTIONS_DATA[currentLocale] || MANUAL_SECTIONS_DATA.ko;
  const isWeb = Platform.OS === 'web';

  // A안 하이브리드: 웹(한국어) 기본 진입은 공식 그림 설명서(Ch.1~11), 영문/네이티브는 간단 요약
  const [activeTab, setActiveTab] = useState(() =>
    isWeb && currentLocale === 'ko' ? 'guide' : 'summary'
  );
  const [iframeLoaded, setIframeLoaded] = useState(false);

  const handleOpenManualNewTab = useCallback(() => {
    if (!isWeb || typeof window === 'undefined') return;
    try {
      const opened = window.open('/manual.html', '_blank', 'noopener,noreferrer');
      if (!opened) {
        window.location.href = '/manual.html';
      }
    } catch (_) {
      window.location.href = '/manual.html';
    }
  }, [isWeb]);

  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBack} style={{ minWidth: 64 }}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {t('manualTitle')}
        </Text>
        {isWeb ? (
          <TouchableOpacity
            onPress={handleOpenManualNewTab}
            style={{
              backgroundColor: '#115E59',
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: 8
            }}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' }}>
              {t('manualOpenNewTab')}
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 64 }} />
        )}
      </View>

      {/* 하이브리드 탭 전환 바 (공식 그림 설명서 | 간단 요약) */}
      {isWeb && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
            backgroundColor: '#FFFFFF',
            borderBottomWidth: 1,
            borderColor: '#E2E8F0'
          }}
        >
          <TouchableOpacity
            onPress={() => setActiveTab('guide')}
            style={{
              flex: 1,
              maxWidth: 320,
              paddingVertical: 8,
              paddingHorizontal: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: activeTab === 'guide' ? '#115E59' : '#CBD5E1',
              backgroundColor: activeTab === 'guide' ? '#115E59' : '#F8FAFC',
              alignItems: 'center'
            }}
          >
            <Text
              style={{
                fontSize: 12.5,
                fontWeight: '800',
                color: activeTab === 'guide' ? '#FFFFFF' : '#334155'
              }}
              numberOfLines={1}
            >
              {t('manualTabGuide')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setActiveTab('summary')}
            style={{
              flex: 1,
              maxWidth: 220,
              paddingVertical: 8,
              paddingHorizontal: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: activeTab === 'summary' ? '#1E3A8A' : '#CBD5E1',
              backgroundColor: activeTab === 'summary' ? '#1E3A8A' : '#F8FAFC',
              alignItems: 'center'
            }}
          >
            <Text
              style={{
                fontSize: 12.5,
                fontWeight: '800',
                color: activeTab === 'summary' ? '#FFFFFF' : '#334155'
              }}
              numberOfLines={1}
            >
              {t('manualTabSummary')}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {isWeb && activeTab === 'guide' ? (
        <View style={{ flex: 1, width: '100%', backgroundColor: '#E2E8F0' }}>
          <View
            style={{
              backgroundColor: '#F0FDFA',
              borderBottomWidth: 1,
              borderColor: '#99F6E4',
              paddingVertical: 6,
              paddingHorizontal: 12,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <Text style={{ fontSize: 11.5, color: '#115E59', fontWeight: '600', textAlign: 'center' }}>
              💡 {t('manualIframeTip')}
            </Text>
          </View>

          <View style={{ flex: 1, width: '100%', minHeight: 420, position: 'relative' }}>
            {!iframeLoaded && (
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  zIndex: 10,
                  backgroundColor: '#F1F5F9',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 20,
                  gap: 12
                }}
              >
                <ActivityIndicator size="large" color="#115E59" />
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#334155', textAlign: 'center' }}>
                  {t('manualLoading')}
                </Text>
                <TouchableOpacity
                  onPress={handleOpenManualNewTab}
                  style={{
                    marginTop: 4,
                    backgroundColor: '#FFFFFF',
                    borderWidth: 1,
                    borderColor: '#115E59',
                    paddingVertical: 8,
                    paddingHorizontal: 14,
                    borderRadius: 8
                  }}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#115E59' }}>
                    {t('manualOpenFallbackBtn')}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {React.createElement('iframe', {
              title: 'TT-Manager Official User Manual',
              src: '/manual.html?embed=1',
              onLoad: () => setIframeLoaded(true),
              style: {
                width: '100%',
                height: '100%',
                border: 'none',
                display: 'block',
                backgroundColor: '#E2E8F0'
              }
            })}
          </View>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.manualContent} showsVerticalScrollIndicator={false}>
          {isWeb ? (
            <TouchableOpacity
              onPress={() => setActiveTab('guide')}
              style={{
                backgroundColor: '#F0FDFA',
                borderWidth: 1,
                borderColor: '#14B8A6',
                borderRadius: 12,
                paddingVertical: 12,
                paddingHorizontal: 14,
                marginBottom: 18,
                alignItems: 'center'
              }}
            >
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#115E59', textAlign: 'center' }}>
                {t('manualGoVisualBanner')}
              </Text>
            </TouchableOpacity>
          ) : (
            <View
              style={{
                backgroundColor: '#EFF6FF',
                borderWidth: 1,
                borderColor: '#BFDBFE',
                borderRadius: 10,
                padding: 12,
                marginBottom: 16
              }}
            >
              <Text style={{ fontSize: 12.5, color: '#1E3A8A', lineHeight: 19 }}>
                {t('manualNativeNotice')}
              </Text>
            </View>
          )}

          {sections.map((sec) => (
            <View key={sec.id} style={styles.manualSection}>
              <Text
                style={[
                  styles.manualSectionTitle,
                  { color: sec.accent, borderColor: sec.accent }
                ]}
              >
                {sec.title}
              </Text>
              <View
                style={[
                  styles.manualBox,
                  { borderColor: sec.border, backgroundColor: sec.bg }
                ]}
              >
                {sec.items.map((item, idx) => (
                  <Text
                    key={idx}
                    style={[
                      styles.manualText,
                      idx === sec.items.length - 1 && { marginBottom: 0 }
                    ]}
                  >
                    -{' '}
                    <Text
                      style={[
                        styles.boldText,
                        item.headColor ? { color: item.headColor } : null
                      ]}
                    >
                      {item.head}
                    </Text>{' '}
                    {item.body}
                  </Text>
                ))}
              </View>
            </View>
          ))}

          <View style={{ marginTop: 20, alignItems: 'center', paddingBottom: 20 }}>
            <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#1A73E8', textAlign: 'center' }}>
              {t('manualCreator')}
            </Text>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

// ==========================================
// 👥 화면 2: 전체 대회 공용 선수 관리 DB
// ==========================================
export function PlayerManagerScreen(props) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};
  const tourneyCtx = useContext(TournamentContext) || {};

  // 권한 판별 (운영자 이상만 세부 부수 열람 및 DB 편집 가능)
  const userRole = props.userRole ?? authCtx.userRole ?? 'spectator';
  const isSuperAdmin = props.isSuperAdmin ?? authCtx.isSuperAdmin ?? userRole === 'superAdmin';
  const isAdmin = props.isAdmin ?? authCtx.isAdmin ?? (userRole === 'admin' || isSuperAdmin);
  const canManage = isSuperAdmin || isAdmin;

  // 전역 선수 DB 및 동호회 상태 연결 (props 및 Context 양쪽 모두 호환)
  const rawPlayers = props.globalPlayers ?? props.players ?? tourneyCtx.globalPlayers ?? [];
  const setGlobalPlayers = props.setGlobalPlayers ?? props.onUpdatePlayers ?? tourneyCtx.setGlobalPlayers;
  const rawClubs = props.globalClubs ?? props.clubs ?? tourneyCtx.globalClubs ?? [];
  const setGlobalClubs = props.setGlobalClubs ?? props.onUpdateClubs ?? tourneyCtx.setGlobalClubs;
  const onRenameGlobalPlayer = props.onRenameGlobalPlayer ?? tourneyCtx.onRenameGlobalPlayer;
  const onBack = props.onBack ?? props.goBack;
  const pendingMemberCount = Number(props.pendingMemberCount || 0);
  const onOpenMemberApprovals = props.onOpenMemberApprovals || null;

  // 기존 선수 데이터 정규화 ({ name, club, teamName, detailRating, note })
  const normalizedPlayers = useMemo(() => {
    return sortPlayers((rawPlayers || []).map(normalizePlayerRecord).filter((p) => p.name));
  }, [rawPlayers]);

  // 전체 동호회 목록 정리 (기본동호회 항상 맨 앞 배치)
  const allClubs = useMemo(() => {
    const set = new Set([DEFAULT_CLUB_KEY]);
    (rawClubs || []).forEach((c) => {
      if (c && c.trim()) set.add(c.trim());
    });
    normalizedPlayers.forEach((p) => {
      if (p.club && p.club.trim()) set.add(p.club.trim());
    });
    return Array.from(set);
  }, [rawClubs, normalizedPlayers]);

  const [selectedClub, setSelectedClub] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // 선택 삭제 모드 상태
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedPlayerKeys, setSelectedPlayerKeys] = useState([]);

  // 새 선수 등록 / 수정 공용 모달 상태 (v10-2: 성명 + 부수 + 성별 + 4자리 PIN 단일화)
  const [playerModalVisible, setPlayerModalVisible] = useState(false);
  const [editingTarget, setEditingTarget] = useState(null); // null이면 신규 등록, 객체면 수정
  const [inputRealName, setInputRealName] = useState('');
  const [inputGrade, setInputGrade] = useState(6);          // 필수: 0(선수부)~15(15부) 정수
  const [inputGradePlus, setInputGradePlus] = useState(false); // true면 '+' 최상위 (예: 5+ = 5.0)
  const [inputGradePm, setInputGradePm] = useState('');     // '' | '+' | '-'
  const [inputGradeText, setInputGradeText] = useState('6');
  const [inputGender, setInputGender] = useState('male');   // 'male' | 'female'
  const [inputClub, setInputClub] = useState('');
  const [inputTeamName, setInputTeamName] = useState('');
  const [inputDetailRating, setInputDetailRating] = useState('');
  const [inputNote, setInputNote] = useState('');
  const [inputIsScorer, setInputIsScorer] = useState(false);
  const [inputScorerScope, setInputScorerScope] = useState('own'); // 'own' (기본값) | 'all'
  const [inputScorerPin, setInputScorerPin] = useState('');

  // 동호회 추가 / 일괄 추가(새 선수 등록 연동) / 내보내기 모달 상태
  const [clubModalVisible, setClubModalVisible] = useState(false);
  const [newClubName, setNewClubName] = useState('');
  const [pasteModalVisible, setPasteModalVisible] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [bulkInputMode, setBulkInputMode] = useState('auto'); // 'auto' | 'structured' | 'legacy'
  const [bulkDefaultGender, setBulkDefaultGender] = useState('male');
  const [bulkDefaultGrade, setBulkDefaultGrade] = useState(null); // null(미지정) 또는 0~15
  const [bulkDefaultGradePlus, setBulkDefaultGradePlus] = useState(false);
  const [bulkDefaultClub, setBulkDefaultClub] = useState('');
  const [bulkDefaultTeam, setBulkDefaultTeam] = useState('');
  const [bulkAutoAddClubs, setBulkAutoAddClubs] = useState(true);
  const [bulkDuplicateMode, setBulkDuplicateMode] = useState('skip'); // 'skip' | 'update'
  const [exportModalVisible, setExportModalVisible] = useState(false);

  // DB 목록 갱신 시 이미 삭제된 선수 키 자동 정리
  useEffect(() => {
    const validSet = new Set(normalizedPlayers.map((p) => normalizeName(p.name)));
    setSelectedPlayerKeys((prev) => {
      const next = prev.filter((k) => validSet.has(k));
      return next.length === prev.length ? prev : next;
    });
  }, [normalizedPlayers]);

  // 탭 및 검색어 필터링된 선수 목록
  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedPlayers.filter((p) => {
      if (selectedClub !== 'ALL' && p.club !== selectedClub) return false;
      if (!q) return true;
      const clubLabel = getDisplayClubName(p.club, t).toLowerCase();
      const dbLabel = formatPlayerDbLabel(p).toLowerCase();
      const matchBasic =
        p.name.toLowerCase().includes(q) ||
        (p.realName && p.realName.toLowerCase().includes(q)) ||
        dbLabel.includes(q) ||
        clubLabel.includes(q) ||
        (p.teamName && p.teamName.toLowerCase().includes(q)) ||
        (p.note && p.note.toLowerCase().includes(q));
      const matchSecret = canManage && p.detailRating && p.detailRating.toLowerCase().includes(q);
      return matchBasic || matchSecret;
    });
  }, [normalizedPlayers, selectedClub, searchQuery, canManage, t]);

  // 선택 삭제 파생 상태
  const selectedKeySet = useMemo(() => new Set(selectedPlayerKeys), [selectedPlayerKeys]);
  const filteredKeys = useMemo(
    () => filteredPlayers.map((p) => normalizeName(p.name)),
    [filteredPlayers]
  );
  const isAllFilteredSelected = useMemo(
    () => filteredKeys.length > 0 && filteredKeys.every((k) => selectedKeySet.has(k)),
    [filteredKeys, selectedKeySet]
  );

  // 현재 선택된 부수 기준 숫자 (세부 부수 퀵버튼 기준)
  const detectedBaseDivision = useMemo(() => {
    if (inputGrade !== null && inputGrade !== undefined) return String(inputGrade);
    return '7';
  }, [inputGrade]);

  // 새 선수 등록 · 일괄 추가 공용 레코드 빌더
  const buildSyncedPlayerRecord = useCallback(
    ({
      realName,
      grade,
      gradePlus = false,
      plusMinus = '',
      gender = 'male',
      club = '',
      teamName = '',
      detailRating = '',
      note = '',
      pin = '',
      isScorer = false,
      scorerScope = 'own',
      fallbackExisting = null
    }) => {
      const cleanReal = String(realName || '').trim();
      const resolvedGrade =
        grade !== null && grade !== undefined && grade !== '' && !Number.isNaN(Number(grade))
          ? Math.max(0, Math.min(15, Number(grade)))
          : null;
      const finalPm = resolvedGrade !== null
        ? (plusMinus === '+' || plusMinus === '-' ? plusMinus : (gradePlus ? '+' : ''))
        : '';
      const finalPlus = finalPm === '+';
      const trimmedName = formatPlayerShortName(cleanReal, resolvedGrade, finalPm);
      const rawClub = String(club || '').trim();
      const finalClub =
        !rawClub || rawClub === DEFAULT_CLUB_KEY || rawClub === '기본클럽' || rawClub === '기본동호회' || rawClub === t('defaultClub')
          ? DEFAULT_CLUB_KEY
          : rawClub;
      const rawDetailClean = sanitizeDetailRating(detailRating);
      const finalDetailRating = canManage
        ? rawDetailClean || (finalPlus && resolvedGrade !== null ? `${resolvedGrade}.0` : '')
        : fallbackExisting?.detailRating || '';
      const cleanPin = String(pin || '').replace(/[^0-9]/g, '').slice(0, 4);

      return normalizePlayerRecord({
        playerId: fallbackExisting?.playerId || ensurePlayerId(null),
        name: trimmedName,
        realName: cleanReal,
        grade: resolvedGrade,
        gradePlus: finalPlus,
        plusMinus: finalPm,
        gender: gender === 'female' ? 'female' : 'male',
        club: finalClub,
        teamName: String(teamName || '').trim(),
        detailRating: finalDetailRating,
        note: String(note || '').trim(),
        phone: fallbackExisting?.phone || '',
        pin: cleanPin,
        isScorer: canManage ? Boolean(isScorer) : Boolean(fallbackExisting?.isScorer),
        scorerScope: scorerScope === 'all' ? 'all' : 'own',
        scorerPin: cleanPin
      });
    },
    [canManage, t]
  );

  // 선택 삭제 핸들러 모음
  const handleToggleSelectMode = () => {
    if (!canManage) return;
    setIsSelectMode((prev) => {
      if (prev) setSelectedPlayerKeys([]);
      return !prev;
    });
  };

  const handleToggleSelectPlayer = (player) => {
    const key = normalizeName(player.name);
    if (!key) return;
    setSelectedPlayerKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleToggleSelectAllFiltered = () => {
    if (filteredKeys.length === 0) return;
    if (isAllFilteredSelected) {
      const removeSet = new Set(filteredKeys);
      setSelectedPlayerKeys((prev) => prev.filter((k) => !removeSet.has(k)));
    } else {
      setSelectedPlayerKeys((prev) => Array.from(new Set([...prev, ...filteredKeys])));
    }
  };

  const handleDeleteSelectedPlayers = () => {
    if (!canManage || selectedPlayerKeys.length === 0) return;
    const count = selectedPlayerKeys.length;
    const removeSet = new Set(selectedPlayerKeys);
    confirmAction(
      '선택 선수 삭제',
      `선택한 ${count}명의 선수를 선수 관리 DB에서 삭제하시겠습니까?\n삭제된 선수 데이터는 복구할 수 없습니다.`,
      async () => {
        if (setGlobalPlayers) {
          await setGlobalPlayers((serverPlayers) =>
            (serverPlayers || []).filter((p) => !removeSet.has(normalizeName(p.name)))
          );
        }
        setSelectedPlayerKeys([]);
        setIsSelectMode(false);
        showNotice(t('notice'), `선택한 ${count}명의 선수가 삭제되었습니다.`);
      },
      t('delete'),
      t('cancel')
    );
  };

  // 새 선수 등록 창 열기
  const openCreatePlayerModal = () => {
    if (!canManage) return;
    setEditingTarget(null);
    setInputRealName('');
    setInputGrade(6);
    setInputGradePlus(false);
    setInputGradePm('');
    setInputGradeText('6');
    setInputGender('male');
    setInputClub(
      selectedClub !== 'ALL' && selectedClub !== DEFAULT_CLUB_KEY ? selectedClub : ''
    );
    setInputTeamName('');
    setInputDetailRating('');
    setInputNote('');
    setInputIsScorer(false);
    setInputScorerScope('own');
    setInputScorerPin('');
    setPlayerModalVisible(true);
  };

  // 일괄 추가 창 열기 (현재 동호회 탭과 연동 초기화)
  const openBulkPasteModal = () => {
    if (!canManage) return;
    setBulkInputMode('auto');
    setBulkDefaultGender('male');
    setBulkDefaultGrade(null);
    setBulkDefaultGradePlus(false);
    setBulkDefaultClub(
      selectedClub !== 'ALL' && selectedClub !== DEFAULT_CLUB_KEY ? selectedClub : ''
    );
    setBulkDefaultTeam('');
    setBulkAutoAddClubs(true);
    setBulkDuplicateMode('skip');
    setPasteModalVisible(true);
  };

  // 기존 선수 수정 창 열기 (기존 '홍길동6', '홍길동8+' 레코드도 성명 + 부수 + '+'로 자동 분리)
  const openEditPlayerModal = (player) => {
    if (!canManage) return;
    const parsed = splitPlayerNameAndGrade(player.name || player.realName, player.grade);
    const resolvedG =
      player.grade !== null && player.grade !== undefined && player.grade !== ''
        ? Number(player.grade)
        : parsed.grade;
    const resolvedPlus =
      player.gradePlus !== undefined
        ? Boolean(player.gradePlus)
        : player.plusMinus !== undefined
        ? player.plusMinus === '+'
        : parsed.plusMinus === '+';
    setEditingTarget(player);
    setInputRealName(player.realName || parsed.realName || player.name);
    const resolvedPm =
      player.plusMinus === '+' || player.plusMinus === '-'
        ? player.plusMinus
        : resolvedPlus
        ? '+'
        : parsed.plusMinus || '';
    setInputGrade(resolvedG);
    setInputGradePlus(resolvedPm === '+');
    setInputGradePm(resolvedPm);
    setInputGradeText(
      resolvedG === null
        ? ''
        : resolvedG === 0
        ? `선수부${resolvedPm}`
        : `${resolvedG}${resolvedPm}`
    );
    setInputGender(player.gender === 'female' ? 'female' : 'male');
    setInputClub(player.club === DEFAULT_CLUB_KEY ? '' : player.club);
    setInputTeamName(player.teamName || '');
    setInputDetailRating(player.detailRating || '');
    setInputNote(player.note || '');
    setInputIsScorer(Boolean(player.isScorer));
    setInputScorerScope(player.scorerScope === 'all' ? 'all' : 'own');
    setInputScorerPin(player.pin || player.scorerPin || '');
    setPlayerModalVisible(true);
  };

  // 선수 등록 또는 수정 저장 처리 (성명 + 정수 부수 필수 · 소수점 차단 · 트랜잭션 안전 저장)
  const handleSavePlayerModal = async () => {
    const cleanReal = inputRealName.trim();
    if (!cleanReal) {
      showNotice(t('inputCheckTitle'), t('gradeRequiredErr'));
      return;
    }
    if (hasDecimalGradeError(cleanReal) || hasDecimalGradeError(inputGradeText)) {
      showNotice(t('inputCheckTitle'), t('gradeDecimalErr'));
      return;
    }
    if (inputGrade === null || inputGrade === undefined || !Number.isInteger(Number(inputGrade))) {
      showNotice(t('inputCheckTitle'), t('gradeRequiredErr'));
      return;
    }

    const finalScorerPin = inputScorerPin.replace(/[^0-9]/g, '').slice(0, 4);
    if (canManage && Boolean(inputIsScorer) && finalScorerPin.length < 4) {
      showNotice(t('inputCheckTitle'), t('scorerPinRequiredMsg'));
      return;
    }

    const updatedRecord = buildSyncedPlayerRecord({
      realName: cleanReal,
      grade: Number(inputGrade),
      gradePlus: inputGradePm === '+',
      plusMinus: inputGradePm,
      gender: inputGender,
      club: inputClub,
      teamName: inputTeamName,
      detailRating: inputDetailRating,
      note: inputNote,
      pin: finalScorerPin,
      isScorer: inputIsScorer,
      scorerScope: inputScorerScope,
      fallbackExisting: editingTarget
    });

    // 동명이인 동일 PIN 충돌 경고 (동명이인이 같은 4자리 PIN을 쓰면 인증 혼동 방지)
    if (finalScorerPin.length === 4) {
      const sameNamePinDup = normalizedPlayers.find((p) => {
        if (editingTarget && normalizeName(p.name) === normalizeName(editingTarget.name)) return false;
        const pPin = String(p.pin || p.scorerPin || '').replace(/[^0-9]/g, '');
        return stripGradeSuffix(p.realName || p.name) === stripGradeSuffix(cleanReal) && pPin === finalScorerPin;
      });
      if (sameNamePinDup) {
        showNotice(
          '동명이인 PIN 중복 확인',
          `동명이인 [${sameNamePinDup.name}] 선수가 동일한 PIN(${finalScorerPin})을 사용 중입니다.\n구분을 위해 다른 4자리 PIN 번호를 입력해 주세요.`
        );
        return;
      }
    }

    // 중복 이름 검사 (수정 중인 본인 제외)
    const isDuplicate = normalizedPlayers.some((p) => {
      if (editingTarget && normalizeName(p.name) === normalizeName(editingTarget.name)) {
        return false;
      }
      return normalizeName(p.name) === normalizeName(updatedRecord.name);
    });

    if (isDuplicate) {
      showNotice(t('notice'), t('alreadyRegistered'));
      return;
    }

    // 새 동호회명이 입력된 경우 함수형 트랜잭션으로 안전 추가
    if (updatedRecord.club !== DEFAULT_CLUB_KEY && !allClubs.includes(updatedRecord.club) && setGlobalClubs) {
      await setGlobalClubs((serverClubs) => [...(serverClubs || []), updatedRecord.club]);
    }

    // 핵심 수정(3차 3-3): 함수형 업데이터(트랜잭션)로 동시 등록·승인 유실 원천 차단
    if (setGlobalPlayers) {
      await setGlobalPlayers((serverPlayers) => {
        const base = (serverPlayers || []).map(normalizePlayerRecord).filter((p) => p.name);
        if (editingTarget) {
          const targetNorm = normalizeName(editingTarget.name);
          const replaced = base.map((p) => (normalizeName(p.name) === targetNorm ? updatedRecord : p));
          return sortPlayers(replaced);
        }
        return sortPlayers([...base, updatedRecord]);
      });
    }

    // 이름(부수)이나 동호회 변경 시 전체 대회 대진표·참가 명단에도 자동 동기화
    if (
      editingTarget &&
      onRenameGlobalPlayer &&
      (editingTarget.name !== updatedRecord.name || editingTarget.club !== updatedRecord.club)
    ) {
      await onRenameGlobalPlayer(editingTarget.name, updatedRecord.name, updatedRecord.club);
    }

    setPlayerModalVisible(false);
  };

  // 개별 선수 삭제
  const handleDeletePlayer = (player) => {
    if (!canManage) return;
    confirmAction(
      t('delete'),
      t('deletePlayerConfirm', { club: getDisplayClubName(player.club, t), name: player.name }),
      () => {
        if (setGlobalPlayers) {
          setGlobalPlayers((serverPlayers) =>
            (serverPlayers || []).filter((p) => normalizeName(p.name) !== normalizeName(player.name))
          );
        }
      },
      t('delete'),
      t('cancel')
    );
  };

  // 새 동호회 추가
  const handleAddClub = () => {
    const trimmed = newClubName.trim();
    if (!trimmed) return;
    if (!allClubs.includes(trimmed) && setGlobalClubs) {
      setGlobalClubs((serverClubs) => [...(serverClubs || []), trimmed]);
    }
    setSelectedClub(trimmed);
    setNewClubName('');
    setClubModalVisible(false);
    showNotice(t('notice'), t('clubCreateHint'));
  };

  // 선택된 동호회 삭제
  const handleDeleteCurrentClub = () => {
    if (!canManage || selectedClub === 'ALL' || selectedClub === DEFAULT_CLUB_KEY) return;
    const clubPlayers = normalizedPlayers.filter((p) => p.club === selectedClub);
    confirmAction(
      t('delClubTitle'),
      t('delClubMsg')
        .replace('{club}', selectedClub)
        .replace('{count}', String(clubPlayers.length)),
      () => {
        if (setGlobalPlayers) {
          setGlobalPlayers((serverPlayers) =>
            (serverPlayers || []).filter((p) => p.club !== selectedClub)
          );
        }
        if (setGlobalClubs) {
          setGlobalClubs((serverClubs) =>
            (serverClubs || []).filter((c) => c !== DEFAULT_CLUB_KEY && c !== selectedClub)
          );
        }
        setSelectedClub('ALL');
      },
      t('delete'),
      t('cancel')
    );
  };

  // ========================================================
  // 일괄 추가 실시간 파서 (새 선수 등록 항목 100% 연동)
  // - 표/CSV·엑셀(줄당 1명, 쉼표/탭 구분, 헤더 자동 매핑) + 기존 간편 복붙 동시 지원
  // ========================================================
  const bulkParsePreview = useMemo(() => {
    const empty = {
      resolvedMode: 'legacy',
      parsedTotal: 0,
      newRecords: [],
      updateRecords: [],
      allParsed: [],
      newClubs: []
    };
    const raw = pasteText.trim();
    if (!raw) return empty;

    const parseDivCell = (rawVal) => {
      const s = String(rawVal ?? '').trim();
      if (!s || /^(미지정|없음|-|none)$/i.test(s)) {
        return { grade: null, gradePlus: false, detailRating: '', matched: Boolean(s) };
      }
      const hasPlus = s.includes('+');
      if (/^선(수부?)?\s*\+?$/i.test(s)) {
        return { grade: 0, gradePlus: hasPlus, detailRating: hasPlus ? '0.0' : '', matched: true };
      }
      // 공개 부수 소수점 입력은 오류로 차단 (세부 부수는 별도 세부부수 열에서만 허용)
      if (/\d+\.\d+/.test(s)) {
        return { grade: null, gradePlus: false, detailRating: '', matched: false, hasDecimalError: true };
      }
      const intMatch = s.match(/^(\d{1,2})\s*(\+)?\s*부?\s*(\+)?$/);
      if (intMatch) {
        const g = Math.max(0, Math.min(15, parseInt(intMatch[1], 10)));
        const isPlus = Boolean(intMatch[2] || intMatch[3]);
        return { grade: g, gradePlus: isPlus, detailRating: isPlus ? `${g}.0` : '', matched: true };
      }
      return { grade: null, gradePlus: false, detailRating: '', matched: false };
    };

    const parseGenderCell = (rawVal) => {
      const s = String(rawVal ?? '').trim().toLowerCase();
      if (!s) return null;
      if (/^(여|여자|여성|f|female|w|woman)$/.test(s)) return 'female';
      if (/^(남|남자|남성|m|male|man)$/.test(s)) return 'male';
      return null;
    };

    const detectHeaderMap = (cols) => {
      const map = {};
      let hits = 0;
      cols.forEach((col, idx) => {
        const k = String(col || '').replace(/\s+/g, '').toLowerCase();
        if (!k) return;
        if (/^(이름|성명|선수명|선수|name)$/.test(k)) {
          map.name = idx;
          hits += 1;
        } else if (/^(부수|등급|급수|부|grade|division|class)$/.test(k)) {
          map.division = idx;
          hits += 1;
        } else if (/^(클럽|소속|소속클럽|소속동호회|동호회|club)$/.test(k)) {
          map.club = idx;
          hits += 1;
        } else if (/^(팀|팀명|단체팀|team|teamname)$/.test(k)) {
          map.teamName = idx;
          hits += 1;
        } else if (/^(성별|남녀|gender|sex)$/.test(k)) {
          map.gender = idx;
          hits += 1;
        } else if (/^(pin|핀|비밀번호|비번|뒷자리|휴대폰뒷자리)$/.test(k)) {
          map.pin = idx;
          hits += 1;
        } else if (/^(세부|세부부수|레이팅|rating|detail|detailrating)$/.test(k)) {
          map.detailRating = idx;
          hits += 1;
        } else if (/^(비고|메모|특이사항|note|memo)$/.test(k)) {
          map.note = idx;
          hits += 1;
        }
      });
      return map.name !== undefined && hits >= 2 ? map : null;
    };

    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const splitLine = (line) =>
      (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) => c.trim());

    const firstCols = lines.length > 0 ? splitLine(lines[0]) : [];
    const headerMap = detectHeaderMap(firstCols);

    let resolvedMode = bulkInputMode;
    if (resolvedMode === 'auto') {
      if (headerMap) {
        resolvedMode = 'structured';
      } else if (lines.some((l) => l.includes('\t'))) {
        resolvedMode = 'structured';
      } else if (lines.some((l) => l.includes(','))) {
        const sampleLine = lines.find((l) => l.includes(','));
        const sampleCols = splitLine(sampleLine || '');
        const col1IsDiv = sampleCols.length >= 2 && parseDivCell(sampleCols[1]).matched;
        const col1IsGender = sampleCols.length >= 2 && parseGenderCell(sampleCols[1]) !== null;
        const col1BlankStructured = sampleCols.length >= 3 && sampleCols[1] === '';
        resolvedMode = col1IsDiv || col1IsGender || col1BlankStructured ? 'structured' : 'legacy';
      } else {
        resolvedMode = 'legacy';
      }
    }

    const defaultClubKey =
      bulkDefaultClub.trim() &&
      bulkDefaultClub.trim() !== DEFAULT_CLUB_KEY &&
      bulkDefaultClub.trim() !== '기본클럽' &&
      bulkDefaultClub.trim() !== '기본동호회' &&
      bulkDefaultClub.trim() !== t('defaultClub')
        ? bulkDefaultClub.trim()
        : DEFAULT_CLUB_KEY;

    const existingClubSet = new Set(allClubs);
    const existingPlayerMap = new Map();
    normalizedPlayers.forEach((p) => existingPlayerMap.set(normalizeName(p.name), p));

    const seenInBatch = new Set();
    const newRecords = [];
    const updateRecords = [];
    const allParsed = [];
    const discoveredClubs = new Set();

    const pushCandidate = (record) => {
      const norm = normalizeName(record.name);
      if (!norm || seenInBatch.has(norm)) return;
      seenInBatch.add(norm);

      if (record.club && record.club !== DEFAULT_CLUB_KEY && !existingClubSet.has(record.club)) {
        discoveredClubs.add(record.club);
      }

      const existing = existingPlayerMap.get(norm);
      if (existing) {
        updateRecords.push(record);
        allParsed.push({ ...record, _status: 'duplicate' });
      } else {
        newRecords.push(record);
        allParsed.push({ ...record, _status: 'new' });
      }
    };

    if (resolvedMode === 'structured') {
      const colIdx = headerMap || {
        name: 0,
        division: 1,
        club: 2,
        teamName: 3,
        gender: 4,
        pin: 5,
        detailRating: 6,
        note: 7
      };
      const startRow = headerMap ? 1 : 0;

      for (let i = startRow; i < lines.length; i++) {
        const cols = splitLine(lines[i]);
        const getCol = (idx) => (idx !== undefined && idx < cols.length ? cols[idx] : '');

        const rawNameCell = getCol(colIdx.name);
        if (!rawNameCell) continue;

        const cleanedNameToken = rawNameCell.replace(/(\d{1,2}\s*[+-]?)\s*부$/, '$1');
        const nameParsed = splitPlayerNameAndGrade(cleanedNameToken, null);
        const divParsed = parseDivCell(getCol(colIdx.division));

        let finalGrade = bulkDefaultGrade;
        let finalGradePlus = bulkDefaultGrade !== null && bulkDefaultGradePlus;
        let derivedDetail = '';

        if (divParsed.matched) {
          finalGrade = divParsed.grade;
          finalGradePlus = divParsed.gradePlus;
          derivedDetail = divParsed.detailRating;
        } else if (nameParsed.grade !== null) {
          finalGrade = nameParsed.grade;
          finalGradePlus = nameParsed.plusMinus === '+';
        }

        const rawClubCell = getCol(colIdx.club).trim();
        let resolvedClub = rawClubCell || defaultClubKey;
        if (
          !bulkAutoAddClubs &&
          resolvedClub !== DEFAULT_CLUB_KEY &&
          !existingClubSet.has(resolvedClub)
        ) {
          resolvedClub = defaultClubKey;
        }

        const resolvedGender = parseGenderCell(getCol(colIdx.gender)) || bulkDefaultGender;
        const resolvedTeam = getCol(colIdx.teamName).trim() || bulkDefaultTeam.trim();
        const resolvedPin = getCol(colIdx.pin).replace(/[^0-9]/g, '').slice(0, 4);
        const explicitDetail = sanitizeDetailRating(getCol(colIdx.detailRating));
        const resolvedNote = getCol(colIdx.note).trim();

        const record = buildSyncedPlayerRecord({
          realName: nameParsed.realName || rawNameCell,
          grade: finalGrade,
          gradePlus: finalGradePlus,
          gender: resolvedGender,
          club: resolvedClub,
          teamName: resolvedTeam,
          detailRating: explicitDetail || derivedDetail,
          note: resolvedNote,
          pin: resolvedPin
        });

        if (record.realName) pushCandidate(record);
      }
    } else {
      // 기존 간편 모드: 쉼표·띄어쓰기·줄바꿈으로 구분된 '홍길동6, 2이순신 3강감찬' 등
      const tokens = raw
        .split(/[\n,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      tokens.forEach((rawToken) => {
        const cleanedToken = rawToken.replace(/(\d{1,2}\s*[+-]?)\s*부$/, '$1');
        const parsed = splitPlayerNameAndGrade(cleanedToken, null);
        if (!parsed.realName) return;

        const hasTokenGrade = parsed.grade !== null;
        const finalGrade = hasTokenGrade ? parsed.grade : bulkDefaultGrade;
        const finalGradePlus = hasTokenGrade
          ? parsed.plusMinus === '+'
          : bulkDefaultGrade !== null && bulkDefaultGradePlus;

        const record = buildSyncedPlayerRecord({
          realName: parsed.realName,
          grade: finalGrade,
          gradePlus: finalGradePlus,
          gender: bulkDefaultGender,
          club: defaultClubKey,
          teamName: bulkDefaultTeam.trim()
        });

        if (record.realName) pushCandidate(record);
      });
    }

    return {
      resolvedMode,
      parsedTotal: allParsed.length,
      newRecords,
      updateRecords,
      allParsed,
      newClubs: Array.from(discoveredClubs)
    };
  }, [
    pasteText,
    bulkInputMode,
    bulkDefaultGender,
    bulkDefaultGrade,
    bulkDefaultGradePlus,
    bulkDefaultClub,
    bulkDefaultTeam,
    bulkAutoAddClubs,
    allClubs,
    normalizedPlayers,
    buildSyncedPlayerRecord,
    t
  ]);

  // 일괄 추가 실행 (신규 동호회 자동 생성 + 트랜잭션 기반 선수 일괄 저장)
  const handleBulkPaste = () => {
    const { parsedTotal, newRecords, updateRecords, newClubs } = bulkParsePreview;
    if (parsedTotal === 0) {
      showNotice(t('notice'), t('noPlayerImport'));
      return;
    }

    const willUpdateCount = bulkDuplicateMode === 'update' ? updateRecords.length : 0;
    const totalApplyCount = newRecords.length + willUpdateCount;
    if (totalApplyCount === 0) {
      showNotice(t('notice'), t('alreadyRegistered'));
      return;
    }

    const clubsToCreate = bulkAutoAddClubs ? newClubs : [];
    const summaryLines = [];
    if (newRecords.length > 0) summaryLines.push(`• 신규 등록: ${newRecords.length}명`);
    if (willUpdateCount > 0) {
      summaryLines.push(`• 기존 선수 업데이트: ${willUpdateCount}명`);
    } else if (updateRecords.length > 0) {
      summaryLines.push(`• 중복 제외: ${updateRecords.length}명`);
    }
    if (clubsToCreate.length > 0) {
      summaryLines.push(
        `• 신규 동호회 자동 등록: ${clubsToCreate.length}개 (${clubsToCreate.slice(0, 5).join(', ')}${
          clubsToCreate.length > 5 ? ' 외' : ''
        })`
      );
    }

    confirmAction(
      t('importConfirmTitle'),
      `${summaryLines.join('\n')}\n\n선수 관리 DB에 일괄 반영하시겠습니까?`,
      async () => {
        if (clubsToCreate.length > 0 && setGlobalClubs) {
          await setGlobalClubs((serverClubs) => [...(serverClubs || []), ...clubsToCreate]);
        }
        if (setGlobalPlayers) {
          await setGlobalPlayers((serverPlayers) => {
            const base = [
              ...(serverPlayers || []).map(normalizePlayerRecord).filter((p) => p.name)
            ];
            const idxMap = new Map();
            base.forEach((p, idx) => idxMap.set(normalizeName(p.name), idx));

            if (bulkDuplicateMode === 'update') {
              updateRecords.forEach((rec) => {
                const key = normalizeName(rec.name);
                const idx = idxMap.get(key);
                if (idx !== undefined) {
                  const prev = base[idx];
                  base[idx] = normalizePlayerRecord({
                    ...prev,
                    ...rec,
                    detailRating: rec.detailRating || prev.detailRating || '',
                    note: rec.note || prev.note || '',
                    teamName: rec.teamName || prev.teamName || '',
                    pin: rec.pin || prev.pin || prev.scorerPin || '',
                    scorerPin: rec.scorerPin || prev.scorerPin || prev.pin || '',
                    isScorer: prev.isScorer,
                    scorerScope: prev.scorerScope
                  });
                }
              });
            }

            newRecords.forEach((rec) => {
              const key = normalizeName(rec.name);
              if (!idxMap.has(key)) {
                idxMap.set(key, base.length);
                base.push(rec);
              }
            });

            return sortPlayers(base);
          });
        }
        setPasteText('');
        setPasteModalVisible(false);
        showNotice(
          t('notice'),
          `일괄 추가 완료 — 신규 ${newRecords.length}명${
            willUpdateCount > 0 ? ` · 업데이트 ${willUpdateCount}명` : ''
          }${clubsToCreate.length > 0 ? ` · 신규 동호회 ${clubsToCreate.length}개` : ''}`
        );
      },
      t('addBtn'),
      t('cancel')
    );
  };

  // 클립보드 내보내기 (운영자 전용 세부 부수는 외부 유출 방지를 위해 제외)
  const handleExportList = async (targetClubKey) => {
    const list =
      targetClubKey === 'ALL'
        ? normalizedPlayers
        : normalizedPlayers.filter((p) => p.club === targetClubKey);

    if (list.length === 0) {
      showNotice(t('notice'), t('noPlayersToExport'));
      return;
    }

    const formatted = list
      .map((p) => (p.teamName ? `${p.name}(${p.teamName})` : p.name))
      .join(', ');

    try {
      await copyTextToClipboard(formatted);
      setExportModalVisible(false);
      showNotice(t('exportSuccess'), t('exportSuccessMsg'));
    } catch (e) {
      showNotice(t('error'), t('clipboardCopyErr', { msg: e?.message || '' }));
    }
  };

  const activeTargetClubLabel = getDisplayClubName(
    selectedClub === 'ALL' ? DEFAULT_CLUB_KEY : selectedClub,
    t
  );

  return (
    <View style={styles.screenContainer}>
      {/* 상단 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('playerManagerTitle')}</Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {canManage && (
            <TouchableOpacity
              style={styles.headerActionBtn}
              onPress={() => setClubModalVisible(true)}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>
                {t('addClubBtn')}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.headerActionBtn}
            onPress={() => setExportModalVisible(true)}
          >
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>
              {t('export')}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.pageContentWrap}>
        {/* 동호회 탭 영역 */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginBottom: 12 }}
          contentContainerStyle={{ alignItems: 'center', paddingVertical: 2 }}
        >
          <TouchableOpacity
            style={[styles.clubTab, selectedClub === 'ALL' && styles.clubTabActive]}
            onPress={() => setSelectedClub('ALL')}
          >
            <Text style={[styles.clubTabText, selectedClub === 'ALL' && styles.clubTabTextActive]}>
              {t('all')} ({normalizedPlayers.length})
            </Text>
          </TouchableOpacity>

          {allClubs.map((clubKey) => {
            const count = normalizedPlayers.filter((p) => p.club === clubKey).length;
            const active = selectedClub === clubKey;
            return (
              <TouchableOpacity
                key={clubKey}
                style={[styles.clubTab, active && styles.clubTabActive]}
                onPress={() => setSelectedClub(clubKey)}
              >
                <Text style={[styles.clubTabText, active && styles.clubTabTextActive]}>
                  {getDisplayClubName(clubKey, t)} ({count})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* 운영자 전용: 공용 회원(선수) 가입 승인 대기 바로가기 배너 */}
        {canManage && onOpenMemberApprovals && (
          <TouchableOpacity
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: pendingMemberCount > 0 ? '#FFFBEB' : '#F8FAFC',
              borderWidth: 1,
              borderColor: pendingMemberCount > 0 ? '#F59E0B' : '#CBD5E1',
              borderRadius: 12,
              paddingVertical: 10,
              paddingHorizontal: 14,
              marginBottom: 12,
              gap: 8
            }}
            onPress={onOpenMemberApprovals}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 13.5,
                  fontWeight: '800',
                  color: pendingMemberCount > 0 ? '#B45309' : '#334155'
                }}
              >
                {pendingMemberCount > 0
                  ? `⏳ 공용 회원(선수) 가입 승인 대기 ${pendingMemberCount}명`
                  : '✍️ 공용 회원(선수) 사전 등록 신청 · 승인 관리'}
              </Text>
              <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>
                {pendingMemberCount > 0
                  ? '승인하면 공용 선수 DB에 즉시 등록되어 모든 대회 신청·PIN 로그인이 가능합니다.'
                  : '메인 화면의 회원 등록 신청 내역을 확인하고 승인·관리합니다.'}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: pendingMemberCount > 0 ? '#D97706' : '#2563EB',
                paddingHorizontal: 11,
                paddingVertical: 6,
                borderRadius: 8
              }}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>
                {pendingMemberCount > 0 ? '승인하러 가기 →' : '열기 →'}
              </Text>
            </View>
          </TouchableOpacity>
        )}

        {/* 운영자 전용 상단 액션 바: [+ 새 선수 등록] + [일괄 추가] + [선택 삭제] */}
        {canManage && (
          <View style={{ marginBottom: 12 }}>
            <Text style={styles.addingToClubHint}>
              {t('addingToClubHint').replace('{club}', activeTargetClubLabel)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 2, paddingVertical: 13 }]}
                onPress={openCreatePlayerModal}
              >
                <Text style={[styles.genBtnText, { fontSize: 15 }]}>
                  {t('newPlayerModalBtn')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.genBtn,
                  {
                    flex: 1,
                    paddingVertical: 13,
                    backgroundColor: '#FFFFFF',
                    borderWidth: 1,
                    borderColor: '#CBD5E1',
                    shadowOpacity: 0,
                    elevation: 0
                  }
                ]}
                onPress={openBulkPasteModal}
              >
                <Text style={[styles.genBtnText, { fontSize: 14, color: '#0F172A' }]}>
                  {t('import')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.genBtn,
                  {
                    flex: 1,
                    paddingVertical: 13,
                    backgroundColor: isSelectMode ? '#DC2626' : '#FEF2F2',
                    borderWidth: 1,
                    borderColor: isSelectMode ? '#DC2626' : '#FECACA',
                    shadowOpacity: 0,
                    elevation: 0
                  }
                ]}
                onPress={handleToggleSelectMode}
              >
                <Text
                  style={[
                    styles.genBtnText,
                    { fontSize: 14, color: isSelectMode ? '#FFFFFF' : '#DC2626' }
                  ]}
                >
                  {isSelectMode ? '선택 종료' : '선택 삭제'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* 선택 삭제 모드 전용 일괄 제어 바 */}
        {canManage && isSelectMode && (
          <View
            style={{
              backgroundColor: '#FEF2F2',
              borderWidth: 1,
              borderColor: '#FECACA',
              borderRadius: 12,
              padding: 12,
              marginBottom: 12,
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8
            }}
          >
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <TouchableOpacity
                style={{
                  backgroundColor: isAllFilteredSelected ? '#2563EB' : '#FFFFFF',
                  borderWidth: 1,
                  borderColor: isAllFilteredSelected ? '#2563EB' : '#CBD5E1',
                  paddingVertical: 6,
                  paddingHorizontal: 10,
                  borderRadius: 8
                }}
                onPress={handleToggleSelectAllFiltered}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: isAllFilteredSelected ? '#FFFFFF' : '#334155'
                  }}
                >
                  {isAllFilteredSelected
                    ? `현재 목록 전체 해제 (${filteredPlayers.length})`
                    : `현재 목록 전체 선택 (${filteredPlayers.length})`}
                </Text>
              </TouchableOpacity>
              {selectedPlayerKeys.length > 0 && (
                <TouchableOpacity
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderWidth: 1,
                    borderColor: '#CBD5E1',
                    paddingVertical: 6,
                    paddingHorizontal: 10,
                    borderRadius: 8
                  }}
                  onPress={() => setSelectedPlayerKeys([])}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: '#475569' }}>
                    선택 초기화
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <TouchableOpacity
              disabled={selectedPlayerKeys.length === 0}
              style={{
                backgroundColor: selectedPlayerKeys.length > 0 ? '#DC2626' : '#FCA5A5',
                paddingVertical: 7,
                paddingHorizontal: 14,
                borderRadius: 8
              }}
              onPress={handleDeleteSelectedPlayers}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>
                선택한 {selectedPlayerKeys.length}명 삭제
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* 검색창 및 총 인원 표시 */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            marginBottom: 12
          }}
        >
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: '#fff',
              borderWidth: 1,
              borderColor: '#ddd',
              borderRadius: 10,
              paddingHorizontal: 12,
              minHeight: 42
            }}
          >
            <Text style={{ fontSize: 14, marginRight: 6 }}>🔍</Text>
            <TextInput
              style={{ flex: 1, fontSize: 14, color: '#333', paddingVertical: 8 }}
              placeholder={t('searchPlayerPlaceholder')}
              placeholderTextColor="#999"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Text style={{ fontSize: 12, color: '#888', fontWeight: 'bold' }}>
                  {t('clearSearch')}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#555' }}>
            {t('registeredCount').replace('{count}', String(filteredPlayers.length))}
          </Text>

          {canManage && selectedClub !== 'ALL' && selectedClub !== DEFAULT_CLUB_KEY && (
            <TouchableOpacity
              style={{
                paddingVertical: 8,
                paddingHorizontal: 10,
                borderRadius: 8,
                backgroundColor: '#FDECEA',
                borderWidth: 1,
                borderColor: '#F5C2C7'
              }}
              onPress={handleDeleteCurrentClub}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#D93025' }}>
                {t('deleteClubBtn')}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* 선수 목록 리스트 */}
        {filteredPlayers.length === 0 ? (
          <View style={[styles.cardBox, { alignItems: 'center', paddingVertical: 30 }]}>
            <Text style={{ color: '#888', fontSize: 14 }}>
              {searchQuery.trim()
                ? t('noSearchResults').replace('{query}', searchQuery.trim())
                : t('noPlayersInClub')}
            </Text>
          </View>
        ) : (
          filteredPlayers.map((player, idx) => {
            const pKey = normalizeName(player.name);
            const isChecked = isSelectMode && selectedKeySet.has(pKey);
            const CardWrap = isSelectMode ? TouchableOpacity : View;

            return (
              <CardWrap
                key={`${player.name}_${idx}`}
                activeOpacity={0.75}
                onPress={isSelectMode ? () => handleToggleSelectPlayer(player) : undefined}
                style={[
                  styles.playerDbCard,
                  isChecked && {
                    borderColor: '#DC2626',
                    backgroundColor: '#FEF2F2'
                  }
                ]}
              >
                {/* 선택 삭제 모드 체크박스 */}
                {isSelectMode && (
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 6,
                      borderWidth: 2,
                      borderColor: isChecked ? '#DC2626' : '#94A3B8',
                      backgroundColor: isChecked ? '#DC2626' : '#FFFFFF',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginRight: 10
                    }}
                  >
                    {isChecked && (
                      <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }}>✓</Text>
                    )}
                  </View>
                )}

                <View style={{ flex: 1, paddingRight: 8 }}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                    <Text style={{ fontSize: 13, color: '#888', width: 26 }}>{idx + 1}.</Text>

                    {/* 소속 동호회 배지 */}
                    <View
                      style={{
                        backgroundColor: '#f1f3f4',
                        paddingVertical: 3,
                        paddingHorizontal: 8,
                        borderRadius: 6
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#555' }}>
                        {getDisplayClubName(player.club, t)}
                      </Text>
                    </View>

                    {/* 이름(부수) 표시 (선수 DB: 홍길동(6부) / 대진표: 홍길동(6)) */}
                    <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#222' }}>
                      {formatPlayerDbLabel(player)}
                    </Text>
                    <View
                      style={{
                        backgroundColor: player.gender === 'female' ? '#FCE7F3' : '#EFF6FF',
                        paddingVertical: 2,
                        paddingHorizontal: 6,
                        borderRadius: 6
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 10,
                          fontWeight: '700',
                          color: player.gender === 'female' ? '#BE185D' : '#1D4ED8'
                        }}
                      >
                        {player.gender === 'female' ? '여' : '남'}
                      </Text>
                    </View>

                    {/* 팀명 배지 (입력된 경우) */}
                    {Boolean(player.teamName) && (
                      <View style={styles.teamBadge}>
                        <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#7B1FA2' }}>
                          {player.teamName}
                        </Text>
                      </View>
                    )}

                    {/* 세부 부수 배지 (운영자 이상에게만 노출) */}
                    {canManage && Boolean(player.detailRating) && (
                      <View style={styles.ratingSecretBadge}>
                        <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#E65100' }}>
                          {t('detailBadge', { val: player.detailRating })}
                        </Text>
                      </View>
                    )}

                    {/* 지정 진행자 배지 (운영자 이상에게만 노출) */}
                    {canManage && player.isScorer && (
                      <View
                        style={{
                          backgroundColor: '#E8F5E9',
                          borderWidth: 1,
                          borderColor: '#81C784',
                          paddingVertical: 2,
                          paddingHorizontal: 7,
                          borderRadius: 6
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#2E7D32' }}>
                          {player.scorerScope === 'own' ? t('scorerBadgeOwn') : t('scorerBadgeAll')}
                        </Text>
                      </View>
                    )}
                  </View>

                  {/* 비고 메모 (입력된 경우) */}
                  {Boolean(player.note) && (
                    <Text
                      style={{
                        fontSize: 12,
                        color: '#666',
                        marginTop: 4,
                        marginLeft: 32
                      }}
                    >
                      📝 {player.note}
                    </Text>
                  )}
                </View>

                {/* 수정 / 삭제 버튼 (선택 모드가 아닐 때만 노출) */}
                {canManage && !isSelectMode && (
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    <TouchableOpacity
                      style={{
                        paddingVertical: 6,
                        paddingHorizontal: 11,
                        borderRadius: 6,
                        backgroundColor: '#eef4fd',
                        borderWidth: 1,
                        borderColor: '#c6dafc'
                      }}
                      onPress={() => openEditPlayerModal(player)}
                    >
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>
                        {t('edit')}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{
                        paddingVertical: 6,
                        paddingHorizontal: 11,
                        borderRadius: 6,
                        backgroundColor: '#FDECEA',
                        borderWidth: 1,
                        borderColor: '#f5c2c7'
                      }}
                      onPress={() => handleDeletePlayer(player)}
                    >
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#D93025' }}>
                        {t('delete')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
              </CardWrap>
            );
          })
        )}
      </ScrollView>

      {/* ======================================================== */}
      {/* 새 선수 등록 / 수정 전용 모달 (새 창 입력) */}
      {/* ======================================================== */}
      <Modal
        visible={playerModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPlayerModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { maxHeight: '88%', padding: 20 }]}>
            <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#222', marginBottom: 6 }}>
              {editingTarget ? t('editPlayerTitle') : t('newPlayerModalBtn')}
            </Text>
            {editingTarget && (
              <Text style={{ fontSize: 12, color: '#666', marginBottom: 12 }}>
                {t('editPlayerDesc')}
              </Text>
            )}

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={{ marginBottom: 12 }}
            >
              {/* 실시간 미리보기 */}
              <View
                style={{
                  backgroundColor: '#eef4fd',
                  padding: 10,
                  borderRadius: 8,
                  marginBottom: 14,
                  borderWidth: 1,
                  borderColor: '#d2e3fc'
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1A73E8' }}>
                  DB 표기: [{inputClub.trim() || t('defaultClub')}]{' '}
                  {formatPlayerDbLabel({
                    realName: inputRealName.trim() || '홍길동',
                    grade: inputGrade,
                    gradePlus: inputGrade !== null && inputGradePlus
                  })}
                  {inputTeamName.trim() ? ` · [${inputTeamName.trim()}]` : ''}
                </Text>
                <Text style={{ fontSize: 11, color: '#475569', marginTop: 3 }}>
                  대진표 짧은 표기:{' '}
                  {formatPlayerShortName(
                    inputRealName.trim() || '홍길동',
                    inputGrade,
                    inputGrade !== null && inputGradePlus ? '+' : ''
                  )}
                  {canManage && (inputDetailRating.trim() || (inputGrade !== null && inputGradePlus))
                    ? t('detailPreviewSuffix', {
                        val: inputDetailRating.trim() || `${inputGrade}.0`
                      })
                    : ''}
                </Text>
              </View>

              {/* 1. 성명 */}
              <Text style={styles.fieldLabel}>성명 *</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
                placeholder="성명 입력 (예: 홍길동)"
                placeholderTextColor="#999"
                value={inputRealName}
                onChangeText={setInputRealName}
              />

              {/* 1-B. 성별 선택 */}
              <Text style={styles.fieldLabel}>성별</Text>
              <View style={[styles.radioGroup, { marginBottom: 12 }]}>
                <TouchableOpacity
                  style={[styles.radioBtn, { paddingVertical: 8 }, inputGender === 'male' && styles.radioBtnActive]}
                  onPress={() => setInputGender('male')}
                >
                  <Text style={[styles.radioText, inputGender === 'male' && styles.radioTextActive]}>남자</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.radioBtn, { paddingVertical: 8 }, inputGender === 'female' && styles.radioBtnActive]}
                  onPress={() => setInputGender('female')}
                >
                  <Text style={[styles.radioText, inputGender === 'female' && styles.radioTextActive]}>여자</Text>
                </TouchableOpacity>
              </View>

              {/* 1-C. 부수 선택 (선수부~15부 칩 또는 직접 입력) */}
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <Text style={[styles.fieldLabel, { marginBottom: 0 }]}>부수 선택 (선수부 ~ 15부)</Text>
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: '#93C5FD',
                    borderRadius: 6,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    width: 74,
                    textAlign: 'center',
                    fontSize: 12,
                    fontWeight: '700',
                    backgroundColor: '#EFF6FF',
                    color: '#1D4ED8'
                  }}
                  placeholder="직접입력"
                  placeholderTextColor="#94A3B8"
                  value={inputGradeText}
                  onChangeText={(txt) => {
                    setInputGradeText(txt);
                    const s = txt.trim();
                    if (!s) {
                      setInputGrade(null);
                      setInputGradePlus(false);
                      setInputGradePm('');
                      return;
                    }
                    if (hasDecimalGradeError(s)) {
                      setInputGrade(null);
                      return;
                    }
                    const parsed = parseStrictPublicGrade(s, { required: true });
                    if (parsed.ok) {
                      setInputGrade(parsed.grade);
                      setInputGradePm(parsed.plusMinus);
                      setInputGradePlus(parsed.plusMinus === '+');
                      if (parsed.plusMinus === '+') setInputDetailRating(`${parsed.grade}.0`);
                    }
                  }}
                />
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                <TouchableOpacity
                  style={[
                    styles.smallTag,
                    { marginRight: 0 },
                    inputGrade === null && { backgroundColor: '#64748B', borderColor: '#64748B' }
                  ]}
                  onPress={() => {
                    setInputGrade(null);
                    setInputGradePlus(false);
                    setInputGradeText('');
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: inputGrade === null ? '#fff' : '#444' }}>
                    미지정
                  </Text>
                </TouchableOpacity>
                {PLAYER_GRADES.map((g) => {
                  const active = inputGrade === g.value;
                  return (
                    <TouchableOpacity
                      key={`pg-${g.value}`}
                      style={[
                        styles.smallTag,
                        { marginRight: 0 },
                        active && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }
                      ]}
                      onPress={() => {
                        const prevAutoZero = inputGrade !== null ? `${inputGrade}.0` : '';
                        setInputGrade(g.value);
                        setInputGradeText(
                          g.value === 0
                            ? `선수부${inputGradePlus ? '+' : ''}`
                            : `${g.value}${inputGradePlus ? '+' : ''}`
                        );
                        if (inputGradePlus && (!inputDetailRating || inputDetailRating === prevAutoZero)) {
                          setInputDetailRating(`${g.value}.0`);
                        }
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: active ? '#fff' : '#444' }}>
                        {g.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
                {/* 부수 최상위(+ = .0) 빨간색 토글 버튼 */}
                <TouchableOpacity
                  style={[
                    styles.smallTag,
                    {
                      marginRight: 0,
                      paddingHorizontal: 14,
                      borderColor: '#DC2626',
                      backgroundColor: inputGradePlus ? '#DC2626' : '#FEF2F2'
                    }
                  ]}
                  onPress={() => {
                    const targetGrade = inputGrade === null ? 6 : inputGrade;
                    const nextPm = inputGradePm === '+' ? '' : '+';
                    if (inputGrade === null) setInputGrade(targetGrade);
                    setInputGradePm(nextPm);
                    setInputGradePlus(nextPm === '+');
                    setInputGradeText(
                      targetGrade === 0
                        ? `선수부${nextPm}`
                        : `${targetGrade}${nextPm}`
                    );
                    if (nextPm === '+') {
                      setInputDetailRating(`${targetGrade}.0`);
                    } else if (inputDetailRating === `${targetGrade}.0`) {
                      setInputDetailRating('');
                    }
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '800',
                      color: inputGradePm === '+' ? '#FFFFFF' : '#DC2626'
                    }}
                  >
                    {inputGradePm === '+' ? '✓ +' : '+'}
                  </Text>
                </TouchableOpacity>
                {/* 부수 하위(-) 토글 버튼 */}
                <TouchableOpacity
                  style={[
                    styles.smallTag,
                    {
                      marginRight: 0,
                      paddingHorizontal: 14,
                      borderColor: '#2563EB',
                      backgroundColor: inputGradePm === '-' ? '#2563EB' : '#EFF6FF'
                    }
                  ]}
                  onPress={() => {
                    const targetGrade = inputGrade === null ? 6 : inputGrade;
                    const nextPm = inputGradePm === '-' ? '' : '-';
                    if (inputGrade === null) setInputGrade(targetGrade);
                    setInputGradePm(nextPm);
                    setInputGradePlus(false);
                    setInputGradeText(
                      targetGrade === 0
                        ? `선수부${nextPm}`
                        : `${targetGrade}${nextPm}`
                    );
                    if (inputDetailRating === `${targetGrade}.0`) {
                      setInputDetailRating('');
                    }
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '800',
                      color: inputGradePm === '-' ? '#FFFFFF' : '#2563EB'
                    }}
                  >
                    {inputGradePm === '-' ? '✓ -' : '-'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* 2. 소속 동호회 (기존 동호회 빠른 선택 + 직접 입력) */}
              <Text style={styles.fieldLabel}>{t('playerClubLabel')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {allClubs.map((cKey) => {
                  const label = getDisplayClubName(cKey, t);
                  const isCurrent =
                    (cKey === DEFAULT_CLUB_KEY && !inputClub.trim()) || inputClub.trim() === cKey;
                  return (
                    <TouchableOpacity
                      key={cKey}
                      style={[
                        styles.smallTag,
                        { marginRight: 0 },
                        isCurrent && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }
                      ]}
                      onPress={() => setInputClub(cKey === DEFAULT_CLUB_KEY ? '' : cKey)}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: 'bold',
                          color: isCurrent ? '#fff' : '#444'
                        }}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 14 }]}
                placeholder={t('playerClubPlaceholder')}
                placeholderTextColor="#999"
                value={inputClub}
                onChangeText={setInputClub}
              />

              {/* 3. 팀명 (단체전 구분) */}
              <Text style={styles.fieldLabel}>{t('playerTeamLabel')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 14 }]}
                placeholder={t('playerTeamPlaceholder')}
                placeholderTextColor="#999"
                value={inputTeamName}
                onChangeText={setInputTeamName}
              />

              {/* 4. 세부 부수 조정 (부수.0 ~ 부수.9 · 운영자 이상 전용 열람) */}
              {canManage && (
                <View
                  style={{
                    backgroundColor: '#FFF8E1',
                    borderWidth: 1,
                    borderColor: '#FFE082',
                    borderRadius: 10,
                    padding: 12,
                    marginBottom: 14
                  }}
                >
                  <Text style={[styles.fieldLabel, { color: '#E65100' }]}>
                    🔒 {t('playerDetailRatingLabel')}
                  </Text>
                  <Text
                    style={{
                      fontSize: 11,
                      color: '#8D4E00',
                      lineHeight: 16,
                      marginBottom: 8,
                      backgroundColor: '#FFF3E0',
                      paddingVertical: 6,
                      paddingHorizontal: 8,
                      borderRadius: 6
                    }}
                  >
                    {t('playerDetailRatingGuide')}
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        flex: 0,
                        marginRight: 0,
                        marginBottom: 8,
                        backgroundColor: '#fff',
                        borderColor: '#FB8C00'
                      }
                    ]}
                    placeholder={t('playerDetailRatingPlaceholder')}
                    placeholderTextColor="#999"
                    keyboardType="decimal-pad"
                    value={inputDetailRating}
                    onChangeText={(txt) => setInputDetailRating(sanitizeDetailRating(txt))}
                  />
                  {/* 원터치 소수점(.0 ~ .9) 선택 버튼 */}
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      marginBottom: 6,
                      paddingHorizontal: 2
                    }}
                  >
                    <Text style={{ fontSize: 10, fontWeight: 'bold', color: '#D84315' }}>
                      {t('ratingHighHint')}
                    </Text>
                    <Text style={{ fontSize: 10, color: '#8D6E63' }}>{t('ratingMidHint')}</Text>
                    <Text style={{ fontSize: 10, fontWeight: 'bold', color: '#795548' }}>
                      {t('ratingLowHint')}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
                    {['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((dec) => {
                      const base =
                        inputDetailRating.split('.')[0] || detectedBaseDivision || '7';
                      const candidate = `${base}.${dec}`;
                      const selected = inputDetailRating === candidate;
                      return (
                        <TouchableOpacity
                          key={dec}
                          style={{
                            paddingVertical: 5,
                            paddingHorizontal: 9,
                            borderRadius: 6,
                            backgroundColor: selected ? '#FB8C00' : '#fff',
                            borderWidth: 1,
                            borderColor: '#FFB74D'
                          }}
                          onPress={() => setInputDetailRating(candidate)}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: 'bold',
                              color: selected ? '#fff' : '#E65100'
                            }}
                          >
                            {candidate}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                    {Boolean(inputDetailRating) && (
                      <TouchableOpacity
                        style={{
                          paddingVertical: 5,
                          paddingHorizontal: 9,
                          borderRadius: 6,
                          backgroundColor: '#eee'
                        }}
                        onPress={() => setInputDetailRating('')}
                      >
                        <Text style={{ fontSize: 12, color: '#555' }}>{t('clearRatingBtn')}</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )}

              {/* 5. 비고 */}
              <Text style={styles.fieldLabel}>{t('playerNoteLabel')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 6 }]}
                placeholder={t('playerNotePlaceholder')}
                placeholderTextColor="#999"
                value={inputNote}
                onChangeText={setInputNote}
              />

              {/* 6. 진행자 권한·PIN 설정 (운영자 전용) */}
              {canManage && (
                <View
                  style={{
                    backgroundColor: '#F1F8E9',
                    borderWidth: 1,
                    borderColor: '#A5D6A7',
                    borderRadius: 10,
                    padding: 12,
                    marginTop: 12,
                    marginBottom: 6
                  }}
                >
                  <Text style={[styles.fieldLabel, { color: '#2E7D32' }]}>
                    {t('playerScorerSecTitle')}
                  </Text>

                  <TouchableOpacity
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      backgroundColor: '#fff',
                      borderWidth: 1,
                      borderColor: inputIsScorer ? '#2E7D32' : '#ccc',
                      borderRadius: 8,
                      paddingVertical: 10,
                      paddingHorizontal: 12,
                      marginBottom: 10
                    }}
                    onPress={() => setInputIsScorer((v) => !v)}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: 'bold',
                        color: inputIsScorer ? '#2E7D32' : '#444'
                      }}
                    >
                      {t('playerScorerToggleLabel')}
                    </Text>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: 'bold',
                        color: inputIsScorer ? '#2E7D32' : '#888'
                      }}
                    >
                      {inputIsScorer ? 'ON' : 'OFF'}
                    </Text>
                  </TouchableOpacity>

                  {inputIsScorer && (
                    <View style={[styles.radioGroup, { marginBottom: 10 }]}>
                      <TouchableOpacity
                        style={[
                          styles.radioBtn,
                          { marginHorizontal: 0, marginRight: 6, paddingVertical: 8 },
                          inputScorerScope === 'all' && styles.radioBtnActive
                        ]}
                        onPress={() => setInputScorerScope('all')}
                      >
                        <Text
                          style={[
                            styles.radioText,
                            { fontSize: 12 },
                            inputScorerScope === 'all' && styles.radioTextActive
                          ]}
                        >
                          {t('playerScorerScopeAll')}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.radioBtn,
                          { marginHorizontal: 0, paddingVertical: 8 },
                          inputScorerScope === 'own' && styles.radioBtnActive
                        ]}
                        onPress={() => setInputScorerScope('own')}
                      >
                        <Text
                          style={[
                            styles.radioText,
                            { fontSize: 12 },
                            inputScorerScope === 'own' && styles.radioTextActive
                          ]}
                        >
                          {t('playerScorerScopeOwn')}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  <Text style={styles.fieldLabel}>{t('playerScorerPinLabel')}</Text>
                  <TextInput
                    style={[styles.input, { flex: 0, marginRight: 0, backgroundColor: '#fff' }]}
                    placeholder="숫자 4자리 입력 (예: 1234)"
                    placeholderTextColor="#999"
                    keyboardType="number-pad"
                    maxLength={4}
                    value={inputScorerPin}
                    onChangeText={(txt) => setInputScorerPin(txt.replace(/[^0-9]/g, '').slice(0, 4))}
                  />
                </View>
              )}
            </ScrollView>

            {/* 하단 저장 / 취소 버튼 */}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={[
                  styles.genBtn,
                  { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12 }
                ]}
                onPress={() => setPlayerModalVisible(false)}
              >
                <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                  {t('cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 2, paddingVertical: 12 }]}
                onPress={handleSavePlayerModal}
              >
                <Text style={[styles.genBtnText, { fontSize: 15 }]}>
                  {editingTarget ? t('saveChanges') : t('addBtn')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 새 동호회 추가 모달 */}
      <Modal
        visible={clubModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setClubModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modalBox}>
            <Text style={{ fontSize: 17, fontWeight: 'bold', marginBottom: 12 }}>
              {t('newClubTitle')}
            </Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 16 }]}
              placeholder={t('clubNamePlaceholder')}
              value={newClubName}
              onChangeText={setNewClubName}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12 }]}
                onPress={() => setClubModalVisible(false)}
              >
                <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                  {t('cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, paddingVertical: 12 }]}
                onPress={handleAddClub}
              >
                <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('add')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ======================================================== */}
      {/* 일괄 추가 모달 (새 선수 등록 항목과 완전 연동 + 실시간 미리보기) */}
      {/* ======================================================== */}
      <Modal
        visible={pasteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPasteModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { maxWidth: 580, maxHeight: '90%', padding: 20 }]}>
            <Text style={{ fontSize: 17, fontWeight: 'bold', color: '#0F172A', marginBottom: 4 }}>
              {t('pasteModalTitle')} (새 선수 등록 연동)
            </Text>
            <Text style={{ fontSize: 12, color: '#64748B', lineHeight: 18, marginBottom: 12 }}>
              엑셀·CSV(이름,부수,동호회,팀,성별,PIN,세부부수,비고) 또는 카톡 명단(홍길동6, 2이순신)을 붙여넣으면 자동 인식합니다. 누락된 항목은 아래 기본값이 적용됩니다.
            </Text>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={{ marginBottom: 12 }}
            >
              {/* 1. 입력 형식 선택 */}
              <Text style={styles.fieldLabel}>입력 형식</Text>
              <View style={[styles.radioGroup, { marginBottom: 12 }]}>
                {[
                  { key: 'auto', label: '자동 판별' },
                  { key: 'structured', label: '표/CSV (줄당 1명)' },
                  { key: 'legacy', label: '간편 명단 (카톡)' }
                ].map((opt) => (
                  <TouchableOpacity
                    key={opt.key}
                    style={[
                      styles.radioBtn,
                      { paddingVertical: 8 },
                      bulkInputMode === opt.key && styles.radioBtnActive
                    ]}
                    onPress={() => setBulkInputMode(opt.key)}
                  >
                    <Text
                      style={[
                        styles.radioText,
                        { fontSize: 12 },
                        bulkInputMode === opt.key && styles.radioTextActive
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* 2. 기본값 설정 (텍스트에 해당 열이 없을 때 적용) */}
              <View
                style={{
                  backgroundColor: '#F8FAFC',
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 12
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#1E293B', marginBottom: 8 }}>
                  ⚙️ 기본값 설정 (명단에 없는 항목에 자동 적용)
                </Text>

                {/* 기본 성별 */}
                <Text style={styles.fieldLabel}>기본 성별</Text>
                <View style={[styles.radioGroup, { marginBottom: 10 }]}>
                  <TouchableOpacity
                    style={[
                      styles.radioBtn,
                      { paddingVertical: 7 },
                      bulkDefaultGender === 'male' && styles.radioBtnActive
                    ]}
                    onPress={() => setBulkDefaultGender('male')}
                  >
                    <Text
                      style={[
                        styles.radioText,
                        { fontSize: 12 },
                        bulkDefaultGender === 'male' && styles.radioTextActive
                      ]}
                    >
                      남자
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.radioBtn,
                      { paddingVertical: 7 },
                      bulkDefaultGender === 'female' && styles.radioBtnActive
                    ]}
                    onPress={() => setBulkDefaultGender('female')}
                  >
                    <Text
                      style={[
                        styles.radioText,
                        { fontSize: 12 },
                        bulkDefaultGender === 'female' && styles.radioTextActive
                      ]}
                    >
                      여자
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* 기본 부수 */}
                <Text style={styles.fieldLabel}>기본 부수 (명단에 부수가 없을 때)</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ marginBottom: 10 }}
                  contentContainerStyle={{ gap: 5, alignItems: 'center', paddingVertical: 2 }}
                >
                  <TouchableOpacity
                    style={[
                      styles.smallTag,
                      { marginRight: 0, paddingVertical: 5, paddingHorizontal: 10 },
                      bulkDefaultGrade === null && { backgroundColor: '#64748B', borderColor: '#64748B' }
                    ]}
                    onPress={() => {
                      setBulkDefaultGrade(null);
                      setBulkDefaultGradePlus(false);
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: bulkDefaultGrade === null ? '#FFFFFF' : '#475569'
                      }}
                    >
                      미지정
                    </Text>
                  </TouchableOpacity>
                  {PLAYER_GRADES.map((g) => {
                    const active = bulkDefaultGrade === g.value;
                    return (
                      <TouchableOpacity
                        key={`bdg-${g.value}`}
                        style={[
                          styles.smallTag,
                          { marginRight: 0, paddingVertical: 5, paddingHorizontal: 10 },
                          active && { backgroundColor: '#2563EB', borderColor: '#2563EB' }
                        ]}
                        onPress={() => setBulkDefaultGrade(g.value)}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            color: active ? '#FFFFFF' : '#475569'
                          }}
                        >
                          {g.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                  <TouchableOpacity
                    style={[
                      styles.smallTag,
                      {
                        marginRight: 0,
                        paddingVertical: 5,
                        paddingHorizontal: 12,
                        borderColor: '#DC2626',
                        backgroundColor: bulkDefaultGradePlus ? '#DC2626' : '#FEF2F2'
                      }
                    ]}
                    onPress={() => {
                      if (bulkDefaultGrade === null) setBulkDefaultGrade(6);
                      setBulkDefaultGradePlus((v) => !v);
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '800',
                        color: bulkDefaultGradePlus ? '#FFFFFF' : '#DC2626'
                      }}
                    >
                      {bulkDefaultGradePlus ? '✓ +' : '+'}
                    </Text>
                  </TouchableOpacity>
                </ScrollView>

                {/* 기본 소속 동호회 */}
                <Text style={styles.fieldLabel}>기본 소속 동호회</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ marginBottom: 6 }}
                  contentContainerStyle={{ gap: 5, alignItems: 'center' }}
                >
                  {allClubs.map((cKey) => {
                    const label = getDisplayClubName(cKey, t);
                    const isCurrent =
                      (cKey === DEFAULT_CLUB_KEY && !bulkDefaultClub.trim()) ||
                      bulkDefaultClub.trim() === cKey;
                    return (
                      <TouchableOpacity
                        key={`bdc-${cKey}`}
                        style={[
                          styles.smallTag,
                          { marginRight: 0, paddingVertical: 5, paddingHorizontal: 10 },
                          isCurrent && { backgroundColor: '#2563EB', borderColor: '#2563EB' }
                        ]}
                        onPress={() => setBulkDefaultClub(cKey === DEFAULT_CLUB_KEY ? '' : cKey)}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            color: isCurrent ? '#FFFFFF' : '#475569'
                          }}
                        >
                          {label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                  <TextInput
                    style={[styles.input, { flex: 1, marginRight: 0, minHeight: 38, fontSize: 13, backgroundColor: '#FFFFFF' }]}
                    placeholder="기본 동호회 직접 입력"
                    placeholderTextColor="#94A3B8"
                    value={bulkDefaultClub}
                    onChangeText={setBulkDefaultClub}
                  />
                  <TextInput
                    style={[styles.input, { flex: 1, marginRight: 0, minHeight: 38, fontSize: 13, backgroundColor: '#FFFFFF' }]}
                    placeholder="기본 팀명 (선택)"
                    placeholderTextColor="#94A3B8"
                    value={bulkDefaultTeam}
                    onChangeText={setBulkDefaultTeam}
                  />
                </View>

                {/* 신규 동호회 자동 등록 & 중복 처리 옵션 */}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      minWidth: 160,
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      backgroundColor: bulkAutoAddClubs ? '#ECFDF5' : '#FFFFFF',
                      borderWidth: 1,
                      borderColor: bulkAutoAddClubs ? '#6EE7B7' : '#CBD5E1',
                      borderRadius: 8,
                      paddingVertical: 7,
                      paddingHorizontal: 10
                    }}
                    onPress={() => setBulkAutoAddClubs((v) => !v)}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: bulkAutoAddClubs ? '#047857' : '#64748B'
                      }}
                    >
                      신규 동호회 자동 등록
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '800',
                        color: bulkAutoAddClubs ? '#047857' : '#94A3B8'
                      }}
                    >
                      {bulkAutoAddClubs ? 'ON' : 'OFF'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={{
                      flex: 1,
                      minWidth: 160,
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      backgroundColor: bulkDuplicateMode === 'update' ? '#EFF6FF' : '#FFFFFF',
                      borderWidth: 1,
                      borderColor: bulkDuplicateMode === 'update' ? '#93C5FD' : '#CBD5E1',
                      borderRadius: 8,
                      paddingVertical: 7,
                      paddingHorizontal: 10
                    }}
                    onPress={() =>
                      setBulkDuplicateMode((prev) => (prev === 'skip' ? 'update' : 'skip'))
                    }
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155' }}>
                      중복 선수 처리
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '800',
                        color: bulkDuplicateMode === 'update' ? '#1D4ED8' : '#64748B'
                      }}
                    >
                      {bulkDuplicateMode === 'update' ? '정보 업데이트' : '건너뛰기'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* 3. 명단 입력 영역 */}
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <Text style={[styles.fieldLabel, { marginBottom: 0 }]}>선수 명단 붙여넣기</Text>
                {pasteText.length > 0 && (
                  <TouchableOpacity onPress={() => setPasteText('')}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#64748B' }}>내용 지우기</Text>
                  </TouchableOpacity>
                )}
              </View>
              <TextInput
                style={[styles.textAreaInput, { minHeight: 130, marginBottom: 10, fontSize: 13 }]}
                multiline
                placeholder={
                  'CSV 예시:\n이름,부수,동호회,팀,성별\n홍길동,3부,해오름탁구동호회,스매시팀,남\n이영희,5+부,해오름탁구동호회,스매시팀,여\n\n또는 간편 입력:\n홍길동6, 2이순신 3강감찬'
                }
                placeholderTextColor="#94A3B8"
                value={pasteText}
                onChangeText={setPasteText}
              />

              {/* 4. 실시간 파싱 미리보기 */}
              {bulkParsePreview.parsedTotal > 0 && (
                <View
                  style={{
                    backgroundColor: '#EFF6FF',
                    borderWidth: 1,
                    borderColor: '#BFDBFE',
                    borderRadius: 10,
                    padding: 10
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 6,
                      marginBottom: 8
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '800', color: '#1D4ED8' }}>
                      📋 미리보기 ({bulkParsePreview.resolvedMode === 'structured' ? '표/CSV' : '간편 명단'}) · 총 {bulkParsePreview.parsedTotal}명
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
                      <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#15803D' }}>
                          신규 {bulkParsePreview.newRecords.length}명
                        </Text>
                      </View>
                      {bulkParsePreview.updateRecords.length > 0 && (
                        <View style={{ backgroundColor: '#FEF3C7', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 }}>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: '#B45309' }}>
                            중복 {bulkParsePreview.updateRecords.length}명 ({bulkDuplicateMode === 'update' ? '업데이트' : '제외'})
                          </Text>
                        </View>
                      )}
                      {bulkAutoAddClubs && bulkParsePreview.newClubs.length > 0 && (
                        <View style={{ backgroundColor: '#F3E8FF', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 }}>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: '#7C3AED' }}>
                            신규 동호회 +{bulkParsePreview.newClubs.length}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>

                  <View style={{ maxHeight: 150 }}>
                    <ScrollView nestedScrollEnabled showsVerticalScrollIndicator>
                      {bulkParsePreview.allParsed.slice(0, 50).map((item, idx) => (
                        <View
                          key={`prev-${item.name}-${idx}`}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            backgroundColor: '#FFFFFF',
                            borderRadius: 7,
                            paddingVertical: 5,
                            paddingHorizontal: 8,
                            marginBottom: 4,
                            borderWidth: 1,
                            borderColor: item._status === 'duplicate' ? '#FDE68A' : '#E2E8F0'
                          }}
                        >
                          <Text
                            numberOfLines={1}
                            style={{ flex: 1, fontSize: 12, color: '#0F172A', fontWeight: '600' }}
                          >
                            {idx + 1}. [{getDisplayClubName(item.club, t)}] {formatPlayerDbLabel(item)} ·{' '}
                            {item.gender === 'female' ? '여' : '남'}
                            {item.teamName ? ` · ${item.teamName}` : ''}
                            {item.pin ? ` · PIN` : ''}
                          </Text>
                          <Text
                            style={{
                              fontSize: 10,
                              fontWeight: '700',
                              marginLeft: 6,
                              color:
                                item._status === 'new'
                                  ? '#15803D'
                                  : bulkDuplicateMode === 'update'
                                  ? '#1D4ED8'
                                  : '#B45309'
                            }}
                          >
                            {item._status === 'new'
                              ? '신규'
                              : bulkDuplicateMode === 'update'
                              ? '업데이트'
                              : '중복제외'}
                          </Text>
                        </View>
                      ))}
                      {bulkParsePreview.allParsed.length > 50 && (
                        <Text style={{ fontSize: 11, color: '#64748B', textAlign: 'center', paddingVertical: 4 }}>
                          외 {bulkParsePreview.allParsed.length - 50}명 더 있음 (전체 일괄 반영됨)
                        </Text>
                      )}
                    </ScrollView>
                  </View>
                </View>
              )}
            </ScrollView>

            {/* 하단 취소 / 추가하기 버튼 */}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12, shadowOpacity: 0, elevation: 0 }]}
                onPress={() => setPasteModalVisible(false)}
              >
                <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                  {t('cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 2, backgroundColor: '#34A853', paddingVertical: 12 }]}
                onPress={handleBulkPaste}
              >
                <Text style={[styles.genBtnText, { fontSize: 14 }]}>
                  {bulkParsePreview.newRecords.length +
                    (bulkDuplicateMode === 'update' ? bulkParsePreview.updateRecords.length : 0) >
                  0
                    ? `${
                        bulkParsePreview.newRecords.length +
                        (bulkDuplicateMode === 'update' ? bulkParsePreview.updateRecords.length : 0)
                      }명 일괄 추가하기`
                    : t('addBtn')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 내보내기 모달 */}
      <Modal
        visible={exportModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setExportModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modalBox}>
            <Text style={{ fontSize: 17, fontWeight: 'bold', marginBottom: 12 }}>
              {t('exportSelectTitle')}
            </Text>
            <ScrollView style={{ maxHeight: 280 }}>
              <TouchableOpacity
                style={styles.exportListItem}
                onPress={() => handleExportList('ALL')}
              >
                <Text style={styles.exportListText}>
                  📋 {t('exportAllPlayers')} ({t('personUnit', { count: normalizedPlayers.length })})
                </Text>
              </TouchableOpacity>
              {allClubs.map((cKey) => {
                const cnt = normalizedPlayers.filter((p) => p.club === cKey).length;
                return (
                  <TouchableOpacity
                    key={cKey}
                    style={styles.exportListItem}
                    onPress={() => handleExportList(cKey)}
                  >
                    <Text style={styles.exportListText}>
                      🏢 {getDisplayClubName(cKey, t)} ({t('personUnit', { count: cnt })})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              style={[
                styles.genBtn,
                { backgroundColor: '#e0e0e0', paddingVertical: 12, marginTop: 12 }
              ]}
              onPress={() => setExportModalVisible(false)}
            >
              <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                {t('close')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ==========================================
// 🏆 화면 3: 토너먼트 (본선 대진)
// ==========================================
const TournamentMatchCard = React.memo(({ m, rIdx, mIdx, isFinal, canScore, isMyMatch, isScoreLocked, onSelect, onLockedTap }) => {
  const { t } = useContext(TranslationContext);
  if (!m || (m.p1 === 'BYE' && m.p2 === 'BYE')) {
    return <View style={[styles.matchWrapper, { opacity: 0 }]} />;
  }

  const p1Display = m.p1 === 'WAITING' ? t('waiting') : m.p1 === 'BYE' ? t('bye') : m.p1;
  const p2Display = m.p2 === 'WAITING' ? t('waiting') : m.p2 === 'BYE' ? t('bye') : m.p2;
  const isPlayableMatch = m.p1 !== 'WAITING' && m.p2 !== 'WAITING' && m.p1 !== 'BYE' && m.p2 !== 'BYE';
  const allowLockedNoticeTap = isPlayableMatch && !canScore && isMyMatch && isScoreLocked;
  const isDisabled = !isPlayableMatch || (!canScore && !allowLockedNoticeTap);
  const s1Str = m.s1 !== undefined && m.s1 !== null ? String(m.s1).trim() : '';
  const s2Str = m.s2 !== undefined && m.s2 !== null ? String(m.s2).trim() : '';
  const hasScore = s1Str !== '' || s2Str !== '';
  const p1Win = m.winner === m.p1;
  const p2Win = m.winner === m.p2;

  return (
    <View style={styles.matchWrapper}>
      <TouchableOpacity
        style={[
          styles.treeMatchCard,
          m.winner && { borderColor: '#059669' },
          isMyMatch && { borderColor: '#2563EB', borderWidth: 2 }
        ]}
        disabled={isDisabled}
        onPress={() => {
          if (allowLockedNoticeTap) {
            onLockedTap?.(m);
            return;
          }
          onSelect(rIdx, mIdx, m);
        }}
      >
        {isScoreLocked && isPlayableMatch && (
          <View
            style={{
              position: 'absolute',
              top: 2,
              right: 2,
              zIndex: 5,
              backgroundColor: 'rgba(15, 23, 42, 0.72)',
              borderRadius: 6,
              paddingHorizontal: 3,
              paddingVertical: 1
            }}
          >
            <Text style={{ fontSize: 8, color: '#FFFFFF', fontWeight: '700' }}>🔒</Text>
          </View>
        )}
        <View style={[styles.playerSlot, p1Win && styles.winnerSlot]}>
          <Text
            numberOfLines={1}
            style={[
              styles.treePlayerText,
              hasScore && { textAlign: 'left' },
              p1Win && { color: '#FFFFFF', fontWeight: '700' }
            ]}
          >
            {p1Display}
          </Text>
          {hasScore && m.p1 !== 'WAITING' && m.p1 !== 'BYE' && (
            <View style={[styles.treeScoreBadge, p1Win && styles.treeScoreBadgeWinner]}>
              <Text style={[styles.treeScoreText, p1Win && styles.treeScoreTextWinner]}>
                {s1Str || '0'}
              </Text>
            </View>
          )}
        </View>
        <View style={styles.treeDivider} />
        <View style={[styles.playerSlot, p2Win && styles.winnerSlot]}>
          <Text
            numberOfLines={1}
            style={[
              styles.treePlayerText,
              hasScore && { textAlign: 'left' },
              p2Win && { color: '#FFFFFF', fontWeight: '700' }
            ]}
          >
            {p2Display}
          </Text>
          {hasScore && m.p2 !== 'WAITING' && m.p2 !== 'BYE' && (
            <View style={[styles.treeScoreBadge, p2Win && styles.treeScoreBadgeWinner]}>
              <Text style={[styles.treeScoreText, p2Win && styles.treeScoreTextWinner]}>
                {s2Str || '0'}
              </Text>
            </View>
          )}
        </View>
      </TouchableOpacity>
      {!isFinal && <View style={styles.connectorLine} />}
    </View>
  );
});

export function TournamentScreen({ setScreen, onBack, goBack, initialFocus = null }) {
  const handleBack = onBack || goBack || (() => setScreen?.('Home'));
  const { t } = useContext(TranslationContext);
  const {
    isAdmin,
    isScorer,
    isStaffScorer,
    isPlayerScorer,
    playerScorer,
    canScore,
    canScoreMatch,
    isTournamentClosed,
    allowTourneySelfScore,
    selfScoreLockMinutes,
    scorerDisplayName,
    activeTourneyId
  } = useContext(AuthContext);
  const isClosed = Boolean(isTournamentClosed);
  const canEditTourney = isAdmin && !isClosed;
  const canFullSync = !isClosed && (isAdmin || isStaffScorer || (isPlayerScorer && playerScorer?.scope === 'all'));
  const {
    activeTournament,
    indDivisionId = null,
    indDivisionName = '',
    divisionThemeColor = null,
    playMenuCollapsed = false,
    togglePlayMenuCollapsed = null,
    globalPlayers,
    leagueSessions,
    tourneySessions,
    updateTourneySessions,
    rankingSystem,
    toggleSelfScorePermission,
    updateSelfScoreLockMinutes,
    shouldUseLiveSync = true,
    lastTourneySyncAt = 0,
    showSaveToast,
    tableLookupMap = {},
    tableBoardHasTwoFloors = false
  } = useContext(TournamentContext);

  const getTargetTourneyDocRef = useCallback(
    () =>
      indDivisionId
        ? doc(db, 'tournaments', activeTourneyId, 'ind_divisions', indDivisionId)
        : doc(db, 'tournaments', activeTourneyId),
    [activeTourneyId, indDivisionId]
  );

  const getScopedBracketDocId = useCallback(
    (divisionName) =>
      indDivisionId
        ? `${toSafeDocId(indDivisionId)}__${toSafeDocId(divisionName)}`
        : toSafeDocId(divisionName),
    [indDivisionId]
  );

  const lockMinutes = selfScoreLockMinutes !== undefined ? Number(selfScoreLockMinutes) : 5;
  const [nowMs, setNowMs] = useState(() => getServerNowMs());
  useEffect(() => {
    if (isClosed || lockMinutes <= 0) return;
    const timer = setInterval(() => setNowMs(getServerNowMs()), 10000);
    return () => clearInterval(timer);
  }, [isClosed, lockMinutes]);

  const cycleAutoLockMinutes = () => {
    if (!canEditTourney || !updateSelfScoreLockMinutes) return;
    const seq = [5, 10, 0, 3];
    const idx = seq.indexOf(lockMinutes);
    const nextVal = seq[(idx + 1) % seq.length];
    updateSelfScoreLockMinutes(nextVal);
  };

  const [activeSessionId, setActiveSessionId] = useState('t1');
  const [viewMode, setViewMode] = useState('auto'); // 'auto' | 'setup' | 'bracket'
  const [syncStatus, setSyncStatus] = useState('saved'); // 'saving' | 'saved' | 'error'
  const [liveBracketDoc, setLiveBracketDoc] = useState(null);

  // 새 부서 추가 & 조(부서) 이름 수정 모달 (경기 진행 중에도 수정 가능)
  const [showAddDivModal, setShowAddDivModal] = useState(false);
  const [newDivName, setNewDivName] = useState('');
  const [showRenameDivModal, setShowRenameDivModal] = useState(false);
  const [renameDivInput, setRenameDivInput] = useState('');
  const [isRenamingDiv, setIsRenamingDiv] = useState(false);

  // 승자 선택 · 세트 점수 입력 · 전체 조 순위표 및 1:1 기록지 모달
  const [selectedMatchInfo, setSelectedMatchInfo] = useState(null);
  const [modalScore1, setModalScore1] = useState('');
  const [modalScore2, setModalScore2] = useState('');
  const [modalPickedWinner, setModalPickedWinner] = useState(null);
  const [isSavingWinner, setIsSavingWinner] = useState(false);
  const [isTourneySaveModal, setIsTourneySaveModal] = useState(false);
  const [isTourneySummaryModal, setIsTourneySummaryModal] = useState(false);

  const bracketCaptureRef = useRef(null);
  const scorecardCaptureRef = useRef(null);
  const tourneySummaryCaptureRef = useRef(null);
  const consumedTourneyFocusTsRef = useRef(0);

  const sessions = Array.isArray(tourneySessions) ? tourneySessions : [];
  const baseActiveSession = useMemo(() => {
    if (sessions.length === 0) return null;
    return sessions.find((s) => s.id === activeSessionId) || sessions[0];
  }, [sessions, activeSessionId]);

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  // 선수 간편인증 시 본인이 출전한 토너먼트 부서 탭으로 자동 이동
  useEffect(() => {
    if (!isPlayerScorer || !playerScorer?.name || sessions.length === 0) return;
    const myNorm = normalizeName(playerScorer.name);
    const myDiv = sessions.find((s) => {
      if ((s.entryList || []).some((p) => p && p !== 'BYE' && p !== 'WAITING' && normalizeName(p) === myNorm)) {
        return true;
      }
      const rnds = deserializeRoundsFromFirestore(s.rounds, s.roundsMap);
      return rnds.some((r) => (r || []).some((m) => isPlayerInMatch(m, playerScorer.name)));
    });
    if (myDiv) {
      setActiveSessionId(myDiv.id);
    }
  }, [isPlayerScorer, playerScorer?.name]);

  // 참가자 '내 경기 홈'에서 특정 본선 부서·경기 클릭 시 즉시 포커스 전환 및 점수 입력 모달 자동 오픈
  useEffect(() => {
    if (!initialFocus?.ts || initialFocus.stage !== 'tournament') return;
    if (initialFocus.sessionId && sessions.some((s) => s.id === initialFocus.sessionId)) {
      setActiveSessionId(initialFocus.sessionId);
      setViewMode('bracket');
    }
  }, [initialFocus?.ts, initialFocus?.stage, initialFocus?.sessionId, sessions]);

  useEffect(() => {
    if (!initialFocus?.ts || !initialFocus?.openScoreModal || initialFocus.stage !== 'tournament') return;
    if (consumedTourneyFocusTsRef.current === initialFocus.ts) return;
    if (initialFocus.sessionId && activeSession?.id !== initialFocus.sessionId) return;
    const rIdx = Number(initialFocus.roundIdx);
    const mIdx = Number(initialFocus.matchIdx);
    const target = activeRounds[rIdx]?.[mIdx];
    if (!target || target.p1 === 'WAITING' || target.p2 === 'WAITING' || target.p1 === 'BYE' || target.p2 === 'BYE') {
      return;
    }
    consumedTourneyFocusTsRef.current = initialFocus.ts;
    if (canScoreMatch(target, 'tournament', getServerNowMs())) {
      setSelectedMatchInfo({ rIdx, mIdx, p1: target.p1, p2: target.p2 });
      setModalScore1(target.s1 !== undefined && target.s1 !== null ? String(target.s1) : '');
      setModalScore2(target.s2 !== undefined && target.s2 !== null ? String(target.s2) : '');
      setModalPickedWinner(target.winner || null);
    }
  }, [initialFocus, activeSession?.id, activeRounds, canScoreMatch]);

  // 관전 화면(getDoc 절감) 및 운영자/참가자 실시간 동기화(onSnapshot)를 위한 부서 서브컬렉션 조회
  useEffect(() => {
    if (!activeTourneyId || !baseActiveSession?.name) {
      setLiveBracketDoc(null);
      return;
    }
    const divisionKey = baseActiveSession.name;
    const bracketRef = doc(db, 'tournaments', activeTourneyId, 'brackets', getScopedBracketDocId(divisionKey));

    // 관전자 절약 모드: 실시간 구독 대신 getDoc 1회 조회 (새로고침 버튼 누를 때 재조회)
    if (!shouldUseLiveSync) {
      let cancelled = false;
      getDoc(bracketRef)
        .then((snap) => {
          if (cancelled) return;
          setLiveBracketDoc(snap.exists() ? snap.data() : null);
        })
        .catch(() => {
          if (!cancelled) setLiveBracketDoc(null);
        });
      return () => {
        cancelled = true;
      };
    }

    const unsub = onSnapshot(
      bracketRef,
      (snap) => {
        if (snap.exists()) {
          setLiveBracketDoc(snap.data());
        } else {
          setLiveBracketDoc(null);
        }
      },
      () => {
        setLiveBracketDoc(null);
      }
    );
    return () => unsub();
  }, [activeTourneyId, baseActiveSession?.name, shouldUseLiveSync, lastTourneySyncAt]);

  // 메인 문서(tourneySessions)와 서브컬렉션(brackets/{division}) 병합하여 최신 라운드 보장
  const activeSession = useMemo(() => {
    if (!baseActiveSession) return null;
    const baseRounds = deserializeRoundsFromFirestore(baseActiveSession.rounds, baseActiveSession.roundsMap);
    if (
      liveBracketDoc &&
      liveBracketDoc.division === baseActiveSession.name &&
      liveBracketDoc.isCreated !== false
    ) {
      const subRounds = deserializeRoundsFromFirestore(liveBracketDoc.rounds, liveBracketDoc.roundsMap);
      if (subRounds.length > 0 && baseRounds.length === 0) {
        return {
          ...baseActiveSession,
          size: liveBracketDoc.size || baseActiveSession.size,
          entryList: Array.isArray(liveBracketDoc.entryList) ? liveBracketDoc.entryList : baseActiveSession.entryList,
          rounds: subRounds,
          isActive: true,
          isLocked: true
        };
      }
    }
    return {
      ...baseActiveSession,
      rounds: baseRounds
    };
  }, [baseActiveSession, liveBracketDoc]);

  const activeRounds = activeSession?.rounds || [];
  const hasBracket = activeRounds.length > 0;
  const isLocked = Boolean(activeSession?.isLocked || hasBracket);

  const tourneyTitle = (activeTournament?.name || activeTournament?.title || '').trim();
  const tourneyEventLabel = indDivisionName
    ? `${indDivisionName} · 본선 토너먼트`
    : '본선 토너먼트';
  const tourneyGroupLabel = (activeSession?.name || '').trim();
  const tourneyFullContextLabel = [tourneyTitle, tourneyEventLabel, tourneyGroupLabel]
    .filter(Boolean)
    .join(' · ');
  const sanitizeFilePart = (s) =>
    String(s || '')
      .replace(/[\\\/:*?"<>|\s]+/g, '_')
      .replace(/^_+|_+$/g, '');

  // 실제 표시 화면 결정 (종료된 대회·비관리자 또는 대진표 생성 완료 시 기본적으로 대진표 화면 표시)
  const effectiveView = useMemo(() => {
    if (!canEditTourney) return 'bracket';
    if (viewMode === 'setup') return 'setup';
    if (viewMode === 'bracket') return 'bracket';
    return hasBracket ? 'bracket' : 'setup';
  }, [canEditTourney, viewMode, hasBracket]);

  const allPlayerNames = useMemo(() => {
    return sortPlayers(globalPlayers || []).map((p) => (typeof p === 'string' ? p : p.name));
  }, [globalPlayers]);

  // Firestore 이중 자동 저장 헬퍼 (tournaments/{id} + tournaments/{id}/brackets/{safeDivision})
  const saveTournamentBracket = useCallback(
    async (nextAllSessions, targetSession) => {
      if (isClosed || !canScore || !activeTourneyId || !targetSession) return;
      setSyncStatus('saving');
      try {
        const division = targetSession.name;
        const roundsArr = deserializeRoundsFromFirestore(targetSession.rounds, targetSession.roundsMap);
        const hasRounds = roundsArr.length > 0;
        const serializedSessions = serializeTourneySessionsForFirestore(nextAllSessions);

        await Promise.all([
          setDoc(
            getTargetTourneyDocRef(),
            {
              tourneySessions: serializedSessions,
              updatedAt: serverTimestamp()
            },
            { merge: true }
          ),
          setDoc(doc(db, 'tournaments', activeTourneyId, 'brackets', getScopedBracketDocId(division)), {
            division,
            sessionId: targetSession.id,
            size: targetSession.size || 4,
            entryList: targetSession.entryList || [],
            roundsMap: hasRounds ? serializeRoundsForFirestore(roundsArr) : {},
            isCreated: hasRounds,
            isActive: hasRounds,
            isLocked: hasRounds,
            updatedAt: serverTimestamp()
          })
        ]);
        setSyncStatus('saved');
      } catch (e) {
        console.error('Tournament bracket auto-save error:', e);
        setSyncStatus('error');
      }
    },
    [isClosed, canScore, activeTourneyId, getTargetTourneyDocRef, getScopedBracketDocId]
  );

  // 특정 세션 업데이트 헬퍼
  const updateSingleTourneySession = useCallback(
    (sessionId, updaterFn, persistToSubdoc = true) => {
      if (!sessionId) return;
      let updatedTarget = null;
      const nextSessions = sessions.map((s) => {
        if (s.id !== sessionId) return s;
        const nextObj = typeof updaterFn === 'function' ? updaterFn(s) : { ...s, ...updaterFn };
        updatedTarget = nextObj;
        return nextObj;
      });
      if (persistToSubdoc && updatedTarget) {
        saveTournamentBracket(nextSessions, updatedTarget);
      } else {
        updateTourneySessions(nextSessions);
      }
    },
    [sessions, updateTourneySessions, saveTournamentBracket]
  );

  // 수동 동기화 확인 버튼
  const handleManualSync = () => {
    if (!activeSession) return;
    saveTournamentBracket(sessions, activeSession);
    showNotice(t('notice'), t('saveProgressMsg'));
  };

  // 새 부서(토너먼트 탭) 추가
  const handleAddDivision = () => {
    if (!canEditTourney) return;
    const trimmed = newDivName.trim();
    if (!trimmed) {
      showNotice(t('notice'), t('enterName'));
      return;
    }
    const newId = `t_${Date.now()}`;
    const newSession = {
      id: newId,
      name: trimmed,
      isActive: false,
      isLocked: false,
      importMode: true,
      manualModeExplicit: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 4,
      entryList: [],
      rounds: [],
      roundsMap: {}
    };
    const nextSessions = [...sessions, newSession];
    updateTourneySessions(nextSessions);
    setActiveSessionId(newId);
    setViewMode('setup');
    setNewDivName('');
    setShowAddDivModal(false);
  };

  // 조(부서) 이름 수정 모달 열기 (진행 중인 대진표도 안전하게 수정 가능)
  const openRenameDivModal = () => {
    if (!canEditTourney || !activeSession) return;
    setRenameDivInput(activeSession.name || '');
    setShowRenameDivModal(true);
  };

  // 조(부서) 이름 수정 저장 + Firestore brackets 서브컬렉션 안전 마이그레이션 (유령 대진표 방지)
  const handleRenameDivision = async () => {
    if (!canEditTourney || !activeSession || isRenamingDiv) return;
    const trimmed = renameDivInput.trim();
    if (!trimmed) {
      showNotice(t('notice'), t('enterName'));
      return;
    }
    const oldName = String(activeSession.name || '').trim();
    if (trimmed === oldName) {
      setShowRenameDivModal(false);
      return;
    }
    const isDup = sessions.some(
      (s) => s.id !== activeSession.id && String(s.name || '').trim() === trimmed
    );
    if (isDup) {
      showNotice(t('notice'), t('renameGroupDupMsg'));
      return;
    }

    setIsRenamingDiv(true);
    try {
      const updatedSession = {
        ...activeSession,
        name: trimmed
      };
      const nextSessions = sessions.map((s) =>
        s.id === activeSession.id ? updatedSession : s
      );
      updateTourneySessions(nextSessions);

      if (activeTourneyId && oldName) {
        const oldDocId = getScopedBracketDocId(oldName);
        const newDocId = getScopedBracketDocId(trimmed);
        if (oldDocId !== newDocId) {
          const oldRef = doc(db, 'tournaments', activeTourneyId, 'brackets', oldDocId);
          const newRef = doc(db, 'tournaments', activeTourneyId, 'brackets', newDocId);
          const oldSnap = await getDoc(oldRef).catch(() => null);
          const roundsArr = deserializeRoundsFromFirestore(
            updatedSession.rounds,
            updatedSession.roundsMap
          );
          const hasRounds = roundsArr.length > 0;
          if ((oldSnap && oldSnap.exists()) || hasRounds) {
            const payload =
              oldSnap && oldSnap.exists()
                ? {
                    ...oldSnap.data(),
                    division: trimmed,
                    sessionId: updatedSession.id,
                    updatedAt: serverTimestamp()
                  }
                : {
                    division: trimmed,
                    sessionId: updatedSession.id,
                    size: updatedSession.size || 4,
                    entryList: updatedSession.entryList || [],
                    roundsMap: hasRounds ? serializeRoundsForFirestore(roundsArr) : {},
                    isCreated: hasRounds,
                    isActive: hasRounds,
                    isLocked: hasRounds,
                    updatedAt: serverTimestamp()
                  };
            await setDoc(newRef, payload);
            setLiveBracketDoc({ ...payload, division: trimmed });
            if (oldSnap && oldSnap.exists()) {
              await deleteDoc(oldRef).catch(() => {});
            }
          }
        }
      }

      setShowRenameDivModal(false);
      if (typeof showSaveToast === 'function') {
        showSaveToast(t('renameGroupSuccessMsg', { name: trimmed }));
      } else {
        showNotice(t('editDoneTitle'), t('renameGroupSuccessMsg', { name: trimmed }));
      }
    } catch (e) {
      console.error('Rename tournament division error:', e);
      showNotice(t('error'), e?.message || t('unknownError'));
    } finally {
      setIsRenamingDiv(false);
    }
  };

  // 조(부서) 이름 수정 모달 렌더 (진행 중 대진표 & 설정 화면 공용)
  const renderRenameDivModal = () =>
    canEditTourney &&
    showRenameDivModal && (
      <Modal
        visible={true}
        transparent
        animationType="fade"
        onRequestClose={() => !isRenamingDiv && setShowRenameDivModal(false)}
      >
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 24 }]}>
            <Text style={styles.sectionTitle}>{t('renameGroupModalTitle')}</Text>
            <Text style={{ fontSize: 12, color: '#64748B', lineHeight: 18, marginBottom: 14 }}>
              {t('renameGroupModalDesc')}
            </Text>
            <TextInput
              style={[styles.input, { flex: 0, width: '100%', marginBottom: 18 }]}
              placeholder={t('renameGroupPlaceholder')}
              placeholderTextColor="#999"
              value={renameDivInput}
              onChangeText={setRenameDivInput}
              maxLength={20}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleRenameDivision}
            />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity
                disabled={isRenamingDiv}
                style={[styles.actionBtn, { backgroundColor: '#E2E8F0', padding: 12, borderRadius: 8, flex: 1 }]}
                onPress={() => setShowRenameDivModal(false)}
              >
                <Text style={{ fontWeight: 'bold', color: '#334155' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={isRenamingDiv}
                style={[styles.actionBtn, { backgroundColor: '#2563EB', padding: 12, borderRadius: 8, flex: 1 }]}
                onPress={handleRenameDivision}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>
                  {isRenamingDiv ? t('savingInProgress') : t('saveChanges')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    );

  // 부서 삭제 (서브컬렉션 brackets/{division} 포함 정리)
  const handleDeleteDivision = (targetSession) => {
    if (!canEditTourney || !targetSession || sessions.length <= 1) return;
    if (
      targetSession.isLocked ||
      deserializeRoundsFromFirestore(targetSession.rounds, targetSession.roundsMap).length > 0
    ) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    const doDeleteDiv = async () => {
      const remaining = sessions.filter((s) => s.id !== targetSession.id);
      updateTourneySessions(remaining);
      if (activeSessionId === targetSession.id && remaining.length > 0) {
        setActiveSessionId(remaining[0].id);
      }
      if (activeTourneyId && targetSession.name) {
        deleteDoc(
          doc(db, 'tournaments', activeTourneyId, 'brackets', getScopedBracketDocId(targetSession.name))
        ).catch(() => {});
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm(t('deleteDivConfirm', { name: targetSession.name }))) {
        doDeleteDiv();
      }
    } else {
      Alert.alert(t('delGroup'), t('deleteDivConfirm', { name: targetSession.name }), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('delete'), style: 'destructive', onPress: doDeleteDiv }
      ]);
    }
  };

  // 리그전 예선 결과 자동 불러오기
  const handleImportFromLeague = () => {
    if (!canEditTourney || !activeSession) return;
    if (isLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    const rStart = Math.max(1, parseInt(activeSession.rankStart || '1', 10) || 1);
    const rEnd = Math.max(rStart, parseInt(activeSession.rankEnd || '2', 10) || rStart);

    const groupRankedLists = [];
    (leagueSessions || []).forEach((g) => {
      if (!Array.isArray(g.players) || g.players.length === 0) return;
      const matchMap = {};
      (g.matches || []).forEach((m) => {
        matchMap[getMatchKey(m.p1, m.p2)] = m;
      });
      const standings = calculateStandingsData(
        g.players,
        g.matches || [],
        rankingSystem,
        matchMap,
        g.tieBreakers || {}
      );
      const picked = standings
        .filter((row) => row.internalRank >= rStart && row.internalRank <= rEnd)
        .map((row) => row.name);
      if (picked.length > 0) {
        groupRankedLists.push(picked);
      }
    });

    const imported = [];
    const maxLen = groupRankedLists.reduce((acc, arr) => Math.max(acc, arr.length), 0);
    for (let rankIdx = 0; rankIdx < maxLen; rankIdx++) {
      const orderedGroups = rankIdx % 2 === 0 ? groupRankedLists : [...groupRankedLists].reverse();
      orderedGroups.forEach((grpArr) => {
        if (grpArr[rankIdx] && !imported.includes(grpArr[rankIdx])) {
          imported.push(grpArr[rankIdx]);
        }
      });
    }

    if (imported.length < 2) {
      showNotice(t('notice'), t('noImportData'));
      return;
    }
    if (imported.length > 256) {
      showNotice(t('notice'), t('maxPlayersReq'));
      return;
    }

    const autoSeeds = {};
    imported.forEach((name, idx) => {
      autoSeeds[String(idx + 1)] = name;
    });

    updateSingleTourneySession(
      activeSession.id,
      {
        importMode: true,
        manualModeExplicit: false,
        importedPlayers: imported,
        numPlayers: String(imported.length),
        numGroups: String(Math.max(1, groupRankedLists.length)),
        seeds: autoSeeds
      },
      false
    );

    showNotice(t('notice'), t('importSuccess', { count: imported.length }));
  };

  // 예선 리그 전체 완료 여부 및 설정 순위 범위 기준 실시간 진출 명단 자동 준비 (운영자 확인 후 확정)
  const leagueCompletionState = useMemo(() => {
    let total = 0;
    let done = 0;
    (leagueSessions || []).forEach((g) => {
      const ms = (g.matches || []).filter((m) => !m.isVoid);
      total += ms.length;
      done += ms.filter((m) => isLeagueMatchCompleted(m)).length;
    });
    return { total, done, allDone: total > 0 && total === done };
  }, [leagueSessions]);

  const autoPreparedLeaguePlayers = useMemo(() => {
    if (!activeSession?.importMode || hasBracket || !leagueCompletionState.allDone) return [];
    const rStart = Math.max(1, parseInt(activeSession.rankStart || '1', 10) || 1);
    const rEnd = Math.max(rStart, parseInt(activeSession.rankEnd || '2', 10) || rStart);
    const groupRankedLists = [];
    (leagueSessions || []).forEach((g) => {
      if (!Array.isArray(g.players) || g.players.length === 0) return;
      const mMap = {};
      (g.matches || []).forEach((m) => {
        mMap[getMatchKey(m.p1, m.p2)] = m;
      });
      const st = calculateStandingsData(
        g.players,
        g.matches || [],
        rankingSystem,
        mMap,
        g.tieBreakers || {}
      );
      const picked = st
        .filter((row) => row.internalRank >= rStart && row.internalRank <= rEnd)
        .map((row) => row.name);
      if (picked.length > 0) groupRankedLists.push(picked);
    });
    const list = [];
    const maxLen = groupRankedLists.reduce((acc, arr) => Math.max(acc, arr.length), 0);
    for (let rankIdx = 0; rankIdx < maxLen; rankIdx++) {
      const ordered = rankIdx % 2 === 0 ? groupRankedLists : [...groupRankedLists].reverse();
      ordered.forEach((grpArr) => {
        if (grpArr[rankIdx] && !list.includes(grpArr[rankIdx])) {
          list.push(grpArr[rankIdx]);
        }
      });
    }
    return list;
  }, [activeSession?.importMode, activeSession?.rankStart, activeSession?.rankEnd, hasBracket, leagueCompletionState.allDone, leagueSessions, rankingSystem]);

  const effectiveImportedPlayers = useMemo(() => {
    if (!activeSession?.importMode) return [];
    if (Array.isArray(activeSession.importedPlayers) && activeSession.importedPlayers.length > 0) {
      return activeSession.importedPlayers;
    }
    return autoPreparedLeaguePlayers;
  }, [activeSession?.importMode, activeSession?.importedPlayers, autoPreparedLeaguePlayers]);

  const effectiveSetupPlayerCount = useMemo(() => {
    if (activeSession?.importMode && effectiveImportedPlayers.length > 0) {
      return effectiveImportedPlayers.length;
    }
    return parseInt(activeSession?.numPlayers || '0', 10) || 0;
  }, [activeSession?.importMode, activeSession?.numPlayers, effectiveImportedPlayers.length]);

  // 브래킷 크기 및 부전승 계산
  const bracketSize = useMemo(() => {
    const n = effectiveSetupPlayerCount;
    if (n <= 2) return 2;
    if (n <= 4) return 4;
    if (n <= 8) return 8;
    if (n <= 16) return 16;
    if (n <= 32) return 32;
    if (n <= 64) return 64;
    if (n <= 128) return 128;
    return 256;
  }, [effectiveSetupPlayerCount]);

  const numByes = useMemo(
    () => Math.max(0, bracketSize - effectiveSetupPlayerCount),
    [bracketSize, effectiveSetupPlayerCount]
  );

  // 대진표 생성 실행 (생성 후 즉시 Firestore 자동 저장 + 잠금 보호)
  const handleGenerateBracket = () => {
    if (!canEditTourney || !activeSession) return;
    if (isLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    let participants = [];
    if (activeSession.importMode) {
      const sourceImported =
        Array.isArray(activeSession.importedPlayers) && activeSession.importedPlayers.length >= 2
          ? activeSession.importedPlayers
          : autoPreparedLeaguePlayers;
      if (!Array.isArray(sourceImported) || sourceImported.length < 2) {
        showNotice(t('notice'), t('importRequiredFirst'));
        return;
      }
      participants = [...sourceImported];
    } else {
      const count = parseInt(activeSession.numPlayers || '0', 10);
      if (isNaN(count) || count < 2) {
        showNotice(t('notice'), t('minPlayersReq'));
        return;
      }
      if (count > 256) {
        showNotice(t('notice'), t('maxPlayersReq'));
        return;
      }

      const seedsObj = activeSession.seeds || {};
      const seededList = [];
      for (let i = 1; i <= count; i++) {
        const picked = seedsObj[String(i)];
        if (picked && picked !== 'UNSELECTED' && !seededList.includes(picked)) {
          seededList.push(picked);
        }
      }

      const remainingPool = shuffleArray(allPlayerNames.filter((name) => !seededList.includes(name)));
      participants = [...seededList];
      let poolIdx = 0;
      while (participants.length < count) {
        if (poolIdx < remainingPool.length) {
          participants.push(remainingPool[poolIdx++]);
        } else {
          participants.push(t('playerFallbackName', { num: participants.length + 1 }));
        }
      }
    }

    if (participants.length < 2) {
      showNotice(t('notice'), t('minPlayersReq'));
      return;
    }

    let targetSize = 2;
    while (targetSize < participants.length) {
      targetSize *= 2;
    }

    const seedOrder = getStandardBracketOrder(targetSize);
    const entryList = new Array(targetSize).fill('BYE');
    for (let i = 0; i < targetSize; i++) {
      const seedIdx = seedOrder[i] - 1;
      entryList[i] = seedIdx < participants.length ? participants[seedIdx] : 'BYE';
    }

    const initialRounds = [];
    let currentRoundSize = targetSize;
    while (currentRoundSize >= 2) {
      const matchCount = currentRoundSize / 2;
      const roundMatches = [];
      for (let i = 0; i < matchCount; i++) {
        if (currentRoundSize === targetSize) {
          const p1 = entryList[i * 2] || 'BYE';
          const p2 = entryList[i * 2 + 1] || 'BYE';
          let winner = null;
          if (p1 === 'BYE' && p2 === 'BYE') winner = 'BYE';
          else if (p1 !== 'BYE' && p2 === 'BYE') winner = p1;
          else if (p2 !== 'BYE' && p1 === 'BYE') winner = p2;
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1, p2, s1: '', s2: '', winner });
        } else {
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1: 'WAITING', p2: 'WAITING', s1: '', s2: '', winner: null });
        }
      }
      initialRounds.push(roundMatches);
      currentRoundSize /= 2;
    }

    // 1라운드 부전승 승자 자동 진출
    if (initialRounds.length > 1) {
      for (let i = 0; i < initialRounds[0].length; i++) {
        if (initialRounds[0][i].winner) {
          const nIdx = Math.floor(i / 2);
          const nPos = i % 2 === 0 ? 'p1' : 'p2';
          initialRounds[1][nIdx][nPos] = initialRounds[0][i].winner;
        }
      }
    }

    updateSingleTourneySession(
      activeSession.id,
      {
        size: targetSize,
        entryList,
        rounds: initialRounds,
        roundsMap: serializeRoundsForFirestore(initialRounds),
        isActive: true,
        isLocked: true
      },
      true
    );
    setViewMode('bracket');
  };

  // 토너먼트 모달 세트 점수 입력/증감 및 자동 승자 반영 헬퍼
  const syncTourneyModalScores = (nextS1, nextS2) => {
    setModalScore1(nextS1);
    setModalScore2(nextS2);
    if (!selectedMatchInfo) return;
    const hasAny = nextS1 !== '' || nextS2 !== '';
    if (!hasAny) return;
    const n1 = parseInt(nextS1 || '0', 10);
    const n2 = parseInt(nextS2 || '0', 10);
    if (n1 > n2) {
      setModalPickedWinner(selectedMatchInfo.p1);
    } else if (n2 > n1) {
      setModalPickedWinner(selectedMatchInfo.p2);
    } else {
      setModalPickedWinner(null);
    }
  };

  const adjustTourneyModalScore = (slot, delta) => {
    if (slot === 1) {
      const cur = parseInt(modalScore1 || '0', 10);
      const next1 = Math.max(0, cur + delta).toString();
      const next2 = modalScore2 === '' ? '0' : modalScore2;
      syncTourneyModalScores(next1, next2);
    } else {
      const cur = parseInt(modalScore2 || '0', 10);
      const next2 = Math.max(0, cur + delta).toString();
      const next1 = modalScore1 === '' ? '0' : modalScore1;
      syncTourneyModalScores(next1, next2);
    }
  };

  // 승자 선택 · 세트 점수 저장 및 번복 (최고 관리자·운영자·진행자·본인 출전 선수 가능 + 트랜잭션 동시성 보호)
  const handleSelectWinner = (winnerName, rawS1 = '', rawS2 = '', lockAfterSave = false) => {
    if (isClosed || !activeSession || !selectedMatchInfo) return;
    if (!winnerName || winnerName === 'WAITING' || winnerName === 'BYE') {
      showNotice(t('notice'), t('tourneySelectWinnerRequired'));
      return;
    }
    const { rIdx, mIdx } = selectedMatchInfo;
    const targetMatch = activeRounds[rIdx]?.[mIdx];
    if (!canScoreMatch(targetMatch, 'tournament')) return;

    const cleanS1 = String(rawS1 ?? '').replace(/[^0-9]/g, '');
    const cleanS2 = String(rawS2 ?? '').replace(/[^0-9]/g, '');
    const hasScoreInput = cleanS1 !== '' || cleanS2 !== '';
    const finalS1 = hasScoreInput ? (cleanS1 === '' ? '0' : cleanS1) : '';
    const finalS2 = hasScoreInput ? (cleanS2 === '' ? '0' : cleanS2) : '';

    const oldWinner = targetMatch?.winner;
    // 핵심 정책(2차 2-3): 바로 다음 라운드 경기가 이미 진행(점수·승자 기록)되었다면 이전 라운드 결과 변경 전면 차단
    const nextRoundMatch = rIdx + 1 < activeRounds.length
      ? activeRounds[rIdx + 1]?.[Math.floor(mIdx / 2)]
      : null;
    const isImmediateNextStarted = Boolean(
      nextRoundMatch &&
      (
        (nextRoundMatch.winner && nextRoundMatch.winner !== 'BYE' && nextRoundMatch.winner !== 'WAITING') ||
        (nextRoundMatch.s1 !== undefined && nextRoundMatch.s1 !== null && String(nextRoundMatch.s1).trim() !== '') ||
        (nextRoundMatch.s2 !== undefined && nextRoundMatch.s2 !== null && String(nextRoundMatch.s2).trim() !== '')
      )
    );

    if (oldWinner && oldWinner !== winnerName && isImmediateNextStarted) {
      showNotice(t('notice'), t('nextRoundStartedBlockMsg'));
      return;
    }

    const applyWinTransactional = async () => {
      if (!activeTourneyId || isSavingWinner) return;
      setIsSavingWinner(true);
      setSyncStatus('saving');
      try {
        const tourneyRef = getTargetTourneyDocRef();
        let committedSession = null;
        let deniedReason = null;

        await runTransaction(db, async (tx) => {
          const snap = await tx.get(tourneyRef);
          if (!snap.exists() || isClosed || snap.data()?.isClosed) {
            deniedReason = 'closed';
            return;
          }
          const nowServer = getServerNowMs();
          const serverSessions = deserializeTourneySessionsFromFirestore(snap.data().tourneySessions);
          const nextSessions = serverSessions.map((s) => {
            if (s.id !== activeSession.id) return s;
            const freshRounds = JSON.parse(JSON.stringify(s.rounds || []));
            const freshTarget = freshRounds[rIdx]?.[mIdx];
            if (!freshTarget || !canScoreMatch(freshTarget, 'tournament', nowServer)) {
              const ls = getMatchScoreLockState(freshTarget, lockMinutes, nowServer);
              deniedReason = ls.isLocked ? ls.reason : 'permission';
              return s;
            }
            const freshNext = rIdx + 1 < freshRounds.length
              ? freshRounds[rIdx + 1]?.[Math.floor(mIdx / 2)]
              : null;
            const freshNextStarted = Boolean(
              freshNext &&
              (
                (freshNext.winner && freshNext.winner !== 'BYE' && freshNext.winner !== 'WAITING') ||
                (freshNext.s1 !== undefined && freshNext.s1 !== null && String(freshNext.s1).trim() !== '') ||
                (freshNext.s2 !== undefined && freshNext.s2 !== null && String(freshNext.s2).trim() !== '')
              )
            );
            if (freshTarget.winner && freshTarget.winner !== winnerName && freshNextStarted) {
              deniedReason = 'next_started';
              return s;
            }

            const processWin = (currentName, currentRIdx, currentMIdx, scorePair = null) => {
              const now = Date.now();
              const prevWinner = freshRounds[currentRIdx][currentMIdx].winner;
              freshRounds[currentRIdx][currentMIdx].winner = currentName;
              if (scorePair) {
                freshRounds[currentRIdx][currentMIdx].s1 = scorePair.s1;
                freshRounds[currentRIdx][currentMIdx].s2 = scorePair.s2;
                if (!freshRounds[currentRIdx][currentMIdx].firstScoredAt) {
                  freshRounds[currentRIdx][currentMIdx].firstScoredAt = now;
                }
                if (lockAfterSave) {
                  freshRounds[currentRIdx][currentMIdx].scoreLocked = true;
                  freshRounds[currentRIdx][currentMIdx].lockedBy = scorerDisplayName || '참가자';
                  freshRounds[currentRIdx][currentMIdx].lockedAt = now;
                }
                freshRounds[currentRIdx][currentMIdx].scoreManualUnlocked = false;
              }
              freshRounds[currentRIdx][currentMIdx].lastScoredBy = scorerDisplayName || '';
              freshRounds[currentRIdx][currentMIdx].lastScoredAt = now;

              if (prevWinner && prevWinner !== currentName) {
                let tempR = currentRIdx + 1;
                let tempM = Math.floor(currentMIdx / 2);
                let tempPos = currentMIdx % 2 === 0 ? 'p1' : 'p2';
                while (tempR < freshRounds.length) {
                  if (freshRounds[tempR][tempM][tempPos] === prevWinner) {
                    freshRounds[tempR][tempM][tempPos] = 'WAITING';
                    if (freshRounds[tempR][tempM].winner === prevWinner) {
                      freshRounds[tempR][tempM].winner = null;
                      freshRounds[tempR][tempM].s1 = '';
                      freshRounds[tempR][tempM].s2 = '';
                      freshRounds[tempR][tempM].firstScoredAt = null;
                      freshRounds[tempR][tempM].scoreLocked = false;
                      freshRounds[tempR][tempM].scoreManualUnlocked = false;
                    }
                    tempPos = tempM % 2 === 0 ? 'p1' : 'p2';
                    tempM = Math.floor(tempM / 2);
                    tempR++;
                  } else {
                    break;
                  }
                }
              }

              if (currentRIdx + 1 < freshRounds.length) {
                const nIdx = Math.floor(currentMIdx / 2);
                const nPos = currentMIdx % 2 === 0 ? 'p1' : 'p2';
                freshRounds[currentRIdx + 1][nIdx][nPos] = currentName;

                const nextMatch = freshRounds[currentRIdx + 1][nIdx];
                if (nextMatch.p1 === 'BYE' && nextMatch.p2 !== 'BYE' && nextMatch.p2 !== 'WAITING') {
                  processWin(nextMatch.p2, currentRIdx + 1, nIdx);
                } else if (nextMatch.p2 === 'BYE' && nextMatch.p1 !== 'BYE' && nextMatch.p1 !== 'WAITING') {
                  processWin(nextMatch.p1, currentRIdx + 1, nIdx);
                }
              }
            };

            processWin(winnerName, rIdx, mIdx, { s1: finalS1, s2: finalS2 });
            committedSession = {
              ...s,
              rounds: freshRounds,
              roundsMap: serializeRoundsForFirestore(freshRounds),
              isActive: true,
              isLocked: true
            };
            return committedSession;
          });

          if (!committedSession) return;
          tx.set(
            tourneyRef,
            {
              tourneySessions: serializeTourneySessionsForFirestore(nextSessions),
              updatedAt: serverTimestamp()
            },
            { merge: true }
          );
        });

        // 관전용 서브컬렉션(brackets/{division})도 동기화
        if (committedSession) {
          await setDoc(
            doc(db, 'tournaments', activeTourneyId, 'brackets', getScopedBracketDocId(committedSession.name)),
            {
              division: committedSession.name,
              sessionId: committedSession.id,
              size: committedSession.size || 4,
              entryList: committedSession.entryList || [],
              roundsMap: committedSession.roundsMap || {},
              isCreated: true,
              isActive: true,
              isLocked: true,
              updatedAt: serverTimestamp()
            }
          );
        }

        setSyncStatus('saved');
        if (!committedSession || deniedReason) {
          if (deniedReason === 'next_started') {
            showNotice(t('notice'), t('nextRoundStartedBlockMsg'));
          } else if (deniedReason === 'auto') {
            showNotice(t('matchScoreLockedTitle'), t('matchScoreLockedAlert', { mins: lockMinutes }));
          } else if (deniedReason === 'manual') {
            showNotice(t('matchScoreLockedTitle'), t('matchScoreLockedManualAlert'));
          } else if (deniedReason === 'closed') {
            showNotice(t('notice'), t('tourneyClosedNotice'));
          } else {
            showNotice(t('notice'), t('firestorePermErr'));
          }
          return;
        }
        showSaveToast?.(t('savedToastMsg'));
        if (
          activeTournament?.enableTableBoard || activeTournament?.details?.enableTableBoard
        ) {
          notifyTableBoardMatchFinished({
            db,
            tournamentId: activeTourneyId,
            matchKey: makeIndKnockoutMatchKey(indDivisionId, committedSession.id, rIdx, mIdx),
            scoreA: finalS1,
            scoreB: finalS2,
            winnerLabel: winnerName,
            actorName: scorerDisplayName || '시스템'
          }).catch(() => {});
        }
        setSelectedMatchInfo(null);
      } catch (e) {
        console.error('Tournament winner transaction error:', e);
        setSyncStatus('error');
        if (e?.code === 'permission-denied') {
          showNotice(t('error'), t('firestorePermErr'));
        } else {
          showSaveToast?.(t('offlineRetryMsg'), 'error');
        }
      } finally {
        setIsSavingWinner(false);
      }
    };

    applyWinTransactional();
  };

  // 운영자 전용: 토너먼트 개별 경기 수동 잠금 / 잠금 해제 (하이브리드 제어)
  const handleToggleTourneyMatchLock = async (rIdx, mIdx, nextLocked) => {
    if (!canEditTourney || !activeTourneyId || !activeSession) return;
    setSyncStatus('saving');
    try {
      const tourneyRef = getTargetTourneyDocRef();
      const now = Date.now();
      let committedSession = null;

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(tourneyRef);
        if (!snap.exists() || isClosed || snap.data()?.isClosed) return;
        const serverSessions = deserializeTourneySessionsFromFirestore(snap.data().tourneySessions);
        const nextSessions = serverSessions.map((s) => {
          if (s.id !== activeSession.id) return s;
          const freshRounds = JSON.parse(JSON.stringify(s.rounds || []));
          const target = freshRounds[rIdx]?.[mIdx];
          if (!target) return s;
          if (nextLocked) {
            target.scoreLocked = true;
            target.scoreManualUnlocked = false;
            target.lockedBy = scorerDisplayName || t('roleAdminShort');
            target.lockedAt = now;
          } else {
            target.scoreLocked = false;
            target.firstScoredAt = null;
            target.scoreManualUnlocked = true;
            target.unlockedBy = scorerDisplayName || t('roleAdminShort');
            target.unlockedAt = now;
          }
          committedSession = {
            ...s,
            rounds: freshRounds,
            roundsMap: serializeRoundsForFirestore(freshRounds),
            isActive: true,
            isLocked: true
          };
          return committedSession;
        });
        if (!committedSession) return;
        tx.set(
          tourneyRef,
          {
            tourneySessions: serializeTourneySessionsForFirestore(nextSessions),
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      });

      if (committedSession) {
        await setDoc(
          doc(db, 'tournaments', activeTourneyId, 'brackets', getScopedBracketDocId(committedSession.name)),
          {
            division: committedSession.name,
            sessionId: committedSession.id,
            size: committedSession.size || 4,
            entryList: committedSession.entryList || [],
            roundsMap: committedSession.roundsMap || {},
            isCreated: true,
            isActive: true,
            isLocked: true,
            updatedAt: serverTimestamp()
          }
        );
      }

      setSyncStatus('saved');
      setNowMs(Date.now());
      showNotice(
        t('notice'),
        nextLocked ? t('tourneyMatchLockedDone') : t('tourneyMatchUnlockedDone')
      );
    } catch (e) {
      console.error('Tournament match lock toggle error:', e);
      setSyncStatus('error');
    }
  };

  // 대진표 초기화 (운영자 전용 - 초기화 시에만 잠금 해제)
  const handleResetBracket = () => {
    if (!canEditTourney || !activeSession) return;
    const doReset = () => {
      updateSingleTourneySession(
        activeSession.id,
        {
          rounds: [],
          roundsMap: {},
          entryList: [],
          isActive: false,
          isLocked: false
        },
        true
      );
      setViewMode('setup');
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        doReset();
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('reset'), style: 'destructive', onPress: doReset }
      ]);
    }
  };

  // 이미지 저장 (웹 Blob 다운로드 + 모바일 갤러리 저장)
  const captureAndSaveImage = async (targetRef, isLarge = false, customPrefix = '토너먼트') => {
    try {
      if (!targetRef?.current) {
        showNotice(t('error'), t('captureNotReady'));
        return;
      }
      Keyboard.dismiss();
      const localUri = await captureViewToImage(targetRef, {
        format: 'png',
        quality: isLarge ? 0.5 : 0.85
      });
      if (Platform.OS === 'web') {
        const fileParts = [
          sanitizeFilePart(tourneyTitle),
          sanitizeFilePart(indDivisionName),
          sanitizeFilePart(tourneyGroupLabel || '대진표'),
          sanitizeFilePart(customPrefix)
        ].filter(Boolean);
        downloadImageOnWeb(localUri, `${fileParts.join('_')}_${Date.now()}.png`);
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
      }
    } catch (e) {
      console.error('Tournament image capture error:', e);
      showNotice(t('error'), `${t('saveFailed')}\n(${e?.message || t('unknownError')})`);
    }
  };

  // 본선 토너먼트 경기 기록지 원클릭 A4 PDF 저장 (4경기/장)
  const handleExportTourneyScorecardsPdf = async () => {
    setIsTourneySaveModal(false);
    try {
      Keyboard.dismiss();
      const cards = [];
      const setLabels = [1, 2, 3, 4, 5].map((g) => t('gameNum', { num: g }));
      activeRounds.forEach((round, rIdx) => {
        const isFinal = rIdx === activeRounds.length - 1;
        const roundName = isFinal
          ? t('finals')
          : t('roundOf', { size: Math.pow(2, activeRounds.length - rIdx) });
        (round || []).forEach((m, mIdx) => {
          if (!m || m.p1 === 'BYE' || m.p2 === 'BYE') return;
          const p1Label = !m.p1 || m.p1 === 'WAITING' ? '____________' : m.p1;
          const p2Label = !m.p2 || m.p2 === 'WAITING' ? '____________' : m.p2;
          const koKey = activeSession?.id
            ? makeIndKnockoutMatchKey(indDivisionId, activeSession.id, rIdx, mIdx)
            : '';
          const koTableTxt = formatTableBadgeText(
            koKey ? tableLookupMap[koKey] : null,
            tableBoardHasTwoFloors,
            { includeQueue: false, forPrint: true }
          );
          const koRefTable = koTableTxt
            ? t('matchRefAndTable', { ref: '________' }).replace('____', koTableTxt)
            : t('matchRefAndTable', { ref: '________' });
          cards.push({
            tournamentTitle: tourneyTitle,
            eventLabel: tourneyEventLabel,
            groupLabel: tourneyGroupLabel,
            matchLabel: `${roundName} ${t('matchOrderSuffix', { num: mIdx + 1 })}`,
            refAndTableLabel: koRefTable,
            player1: p1Label,
            player2: p2Label,
            setCount: 5,
            setLabels,
            finalWinnerLabel: t('finalWinner'),
          });
        });
      });

      if (cards.length === 0) {
        showNotice(t('notice'), t('pdfNoMatchesMsg'));
        return;
      }

      const fileParts = [
        sanitizeFilePart(tourneyTitle),
        sanitizeFilePart(indDivisionName),
        sanitizeFilePart(tourneyGroupLabel || '본선'),
        '기록지_A4',
      ].filter(Boolean);

      const res = await exportScorecardsToA4Pdf({
        cards,
        filename: `${fileParts.join('_')}.pdf`,
        docTitle: `${tourneyFullContextLabel || '본선 토너먼트'} 경기 기록지`,
      });
      if (res?.method === 'download') {
        showNotice(
          t('saveSuccess'),
          t('pdfSaveDoneMsg', { cards: res.cardCount, pages: res.pageCount })
        );
      }
    } catch (e) {
      console.error('Tournament PDF export error:', e);
      showNotice(t('error'), `${t('pdfSaveFailed')}\n(${e?.message || t('unknownError')})`);
    }
  };

  // 최종 결과 공유 (웹 공유 미지원 시 클립보드 자동 복사)
  const handleShareTourneyResults = async () => {
    if (!hasBracket) return;
    const finalRound = activeRounds[activeRounds.length - 1];
    const semiRound = activeRounds.length > 1 ? activeRounds[activeRounds.length - 2] : null;
    if (!finalRound?.[0]?.winner) {
      showNotice(t('notice'), t('notFinished'));
      return;
    }
    const winner = finalRound[0].winner;
    const runnerUp = finalRound[0].p1 === winner ? finalRound[0].p2 : finalRound[0].p1;
    const thirds = [];
    if (semiRound) {
      semiRound.forEach((m) => {
        if (m?.winner) {
          const loser = m.p1 === m.winner ? m.p2 : m.p1;
          if (loser && loser !== 'WAITING' && loser !== 'BYE') thirds.push(loser);
        }
      });
    }
    const shareHeaderPrefix = tourneyTitle ? `🏆 [${tourneyTitle}]\n` : '';
    const shareGroupDesc = [tourneyEventLabel, tourneyGroupLabel].filter(Boolean).join(' · ');
    const msg = `${shareHeaderPrefix}${t('tourneyResultText', {
      groupName: shareGroupDesc,
      winner,
      runnerUp,
      thirds: thirds.join(', ') || t('none')
    })}`;

    try {
      const res = await shareTextSafe(msg, `${tourneyFullContextLabel || '토너먼트'} 결과`);
      if (res?.method === 'clipboard') {
        showNotice(t('notice'), t('tourneyResultCopied'));
      }
    } catch (e) {
      showNotice(t('error'), t('shareErrMsg'));
    }
  };

  // 토너먼트 전체 조(부서)별 순위표 모달 (우승·준우승·공동 3위)
  const renderTourneySummaryModal = () =>
    isTourneySummaryModal && (
      <Modal
        visible={true}
        transparent
        animationType="fade"
        onRequestClose={() => setIsTourneySummaryModal(false)}
      >
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { maxWidth: 520, maxHeight: '84%', padding: 0, overflow: 'hidden' }]}>
            <View style={{ backgroundColor: '#2563EB', paddingVertical: 16, paddingHorizontal: 18 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '800', textAlign: 'center' }}>
                {t('tourneySummaryTitle')}
              </Text>
            </View>
            <ScrollView style={{ flex: 1 }}>
              <View ref={tourneySummaryCaptureRef} collapsable={false} style={{ padding: 16, backgroundColor: '#FFFFFF' }}>
                <View style={{ marginBottom: 14, paddingBottom: 10, borderBottomWidth: 1.5, borderColor: '#E2E8F0' }}>
                  {Boolean(tourneyTitle) && (
                    <Text style={{ fontSize: 13, fontWeight: '700', color: '#475569' }}>
                      🏆 {tourneyTitle}
                    </Text>
                  )}
                  <Text style={{ fontSize: 15, fontWeight: '800', color: '#1D4ED8', marginTop: tourneyTitle ? 2 : 0 }}>
                    🏓 {tourneyEventLabel} · 전체 조 순위표
                  </Text>
                </View>
                {sessions.length === 0 ? (
                  <Text style={{ color: '#64748B', fontSize: 13, textAlign: 'center', paddingVertical: 20 }}>
                    {t('noTourneyDivisions')}
                  </Text>
                ) : (
                  sessions.map((s) => {
                    const div = extractTournamentDivisionRanking(s);
                    const isCompleted = div.status === 'completed';
                    const isWaiting = div.status === 'waiting';
                    const showThirdRow = div.size >= 4 || div.thirds.length > 0;
                    return (
                      <View
                        key={`tsum-${s.id}`}
                        style={{
                          marginBottom: 14,
                          backgroundColor: '#F8FAFC',
                          borderRadius: 12,
                          padding: 14,
                          borderWidth: 1,
                          borderColor: '#E2E8F0'
                        }}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBottom: 10,
                            gap: 8
                          }}
                        >
                          <Text style={{ fontSize: 15, fontWeight: '800', color: '#1D4ED8' }}>
                            📌 {div.name}{div.size > 0 && !isWaiting ? ` (${t('roundOf', { size: div.size })})` : ''}
                          </Text>
                          <View
                            style={
                              isCompleted
                                ? styles.statusBadgeApproved
                                : isWaiting
                                ? {
                                    backgroundColor: '#F1F5F9',
                                    borderWidth: 1,
                                    borderColor: '#CBD5E1',
                                    paddingHorizontal: 8,
                                    paddingVertical: 2,
                                    borderRadius: 999
                                  }
                                : styles.statusBadgePending
                            }
                          >
                            <Text
                              style={{
                                fontSize: 10,
                                fontWeight: '700',
                                color: isCompleted ? '#047857' : isWaiting ? '#64748B' : '#B45309'
                              }}
                            >
                              {isCompleted
                                ? t('divStatusCompleted')
                                : isWaiting
                                ? t('divStatusWaiting')
                                : t('divStatusInProgress')}
                            </Text>
                          </View>
                        </View>

                        {isWaiting ? (
                          <Text style={{ color: '#94A3B8', fontSize: 13 }}>{t('bracketOvTourneyWaiting')}</Text>
                        ) : (
                          <View style={{ gap: 6 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                              <Text style={{ width: 92, fontSize: 12, fontWeight: '800', color: '#B45309' }}>
                                🥇 {t('rank1Label')}
                              </Text>
                              <Text style={{ flex: 1, fontSize: 14, fontWeight: '800', color: '#0F172A' }}>
                                {div.winner || t('divStatusInProgress')}
                              </Text>
                              {Boolean(div.finalScore) && (
                                <Text style={{ fontSize: 11, fontWeight: '700', color: '#2563EB' }}>
                                  ({div.finalScore})
                                </Text>
                              )}
                            </View>
                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                              <Text style={{ width: 92, fontSize: 12, fontWeight: '700', color: '#475569' }}>
                                🥈 {t('rank2Label')}
                              </Text>
                              <Text style={{ flex: 1, fontSize: 13, fontWeight: '700', color: '#334155' }}>
                                {div.runnerUp || t('divStatusInProgress')}
                              </Text>
                            </View>
                            {showThirdRow && (
                              <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                                <Text style={{ width: 92, fontSize: 12, fontWeight: '700', color: '#9A3412' }}>
                                  🥉 {t('rank3Label')}
                                </Text>
                                <Text style={{ flex: 1, fontSize: 13, fontWeight: '600', color: '#475569', lineHeight: 19 }}>
                                  {div.thirds.length > 0 ? div.thirds.join(', ') : t('divStatusInProgress')}
                                </Text>
                              </View>
                            )}
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            </ScrollView>
            <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: '#E2E8F0' }}>
              <TouchableOpacity
                style={{ flex: 1, padding: 14, backgroundColor: '#F8FAFC', alignItems: 'center' }}
                onPress={() => setIsTourneySummaryModal(false)}
              >
                <Text style={{ fontWeight: '700', color: '#475569' }}>{t('close')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, padding: 14, backgroundColor: '#2563EB', alignItems: 'center' }}
                onPress={() => captureAndSaveImage(tourneySummaryCaptureRef, false, '토너먼트_전체순위')}
              >
                <Text style={{ fontWeight: '700', color: '#FFFFFF' }}>{t('saveImage')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    );

  // ==========================================
  const precisionTourneyRounds = useMemo(() => {
    if (!Array.isArray(activeRounds) || activeRounds.length === 0) return [];
    return activeRounds.map((round, rIdx) => {
      const isFinal = rIdx === activeRounds.length - 1;
      const roundName = isFinal
        ? t('finals')
        : t('roundOf', { size: Math.pow(2, activeRounds.length - rIdx) });
      return {
        roundName,
        matches: (round || []).map((m, mIdx) => {
          if (!m || (m.p1 === 'BYE' && m.p2 === 'BYE')) {
            return { id: `empty-${rIdx}-${mIdx}`, isEmptyHidden: true };
          }
          const p1Display = m.p1 === 'WAITING' ? t('waiting') : m.p1 === 'BYE' ? t('bye') : m.p1;
          const p2Display = m.p2 === 'WAITING' ? t('waiting') : m.p2 === 'BYE' ? t('bye') : m.p2;
          const isBye = m.p1 === 'BYE' || m.p2 === 'BYE';
          const isPlayableMatch =
            m.p1 !== 'WAITING' && m.p2 !== 'WAITING' && m.p1 !== 'BYE' && m.p2 !== 'BYE';
          const canScoreThis = canScoreMatch(m, 'tournament', nowMs);
          const isMyMatch = Boolean(playerScorer?.name) && isPlayerInMatch(m, playerScorer.name);
          const lockState = getMatchScoreLockState(m, lockMinutes, nowMs);
          const allowLockedNoticeTap = isPlayableMatch && !canScoreThis && isMyMatch && lockState.isLocked;
          const isDisabled = !isPlayableMatch || (!canScoreThis && !allowLockedNoticeTap);
          const s1Str = m.s1 !== undefined && m.s1 !== null ? String(m.s1).trim() : '';
          const s2Str = m.s2 !== undefined && m.s2 !== null ? String(m.s2).trim() : '';
          const hasScore = s1Str !== '' || s2Str !== '';
          const shortLockLabel = isBye
            ? ''
            : lockState.isLocked
            ? '🔒'
            : lockState.reason === 'countdown' && lockState.remainingMs > 0
            ? `⏳${Math.max(1, Math.ceil(lockState.remainingMs / 60000))}분`
            : '';
          const koKey = activeSession?.id
            ? makeIndKnockoutMatchKey(indDivisionId, activeSession.id, rIdx, mIdx)
            : '';
          const koTableInfo = !isBye && koKey ? tableLookupMap[koKey] : null;
          const koTableLabel = formatTableBadgeText(koTableInfo, tableBoardHasTwoFloors, {
            includeQueue: true,
            forPrint: false
          });

          return {
            id: m.id || `im-${rIdx}-${mIdx}`,
            tableLabel: koTableLabel,
            tableStatus: koTableInfo?.status || '',
            p1Name: p1Display,
            p1Sub: '',
            p2Name: p2Display,
            p2Sub: '',
            p1Muted: m.p1 === 'WAITING' || m.p1 === 'BYE',
            p2Muted: m.p2 === 'WAITING' || m.p2 === 'BYE',
            s1: hasScore ? s1Str || '0' : null,
            s2: hasScore ? s2Str || '0' : null,
            winnerSide:
              m.winner && m.winner === m.p1
                ? 'A'
                : m.winner && m.winner === m.p2
                ? 'B'
                : null,
            isBye,
            isEmptyHidden: false,
            isMyMatch,
            isLocked: Boolean(lockState.isLocked && isPlayableMatch),
            lockLabel: shortLockLabel,
            disabled: isDisabled,
            onPress: () => {
              const nowCheck = Date.now();
              if (!canScoreMatch(m, 'tournament', nowCheck)) {
                const ls = getMatchScoreLockState(m, lockMinutes, nowCheck);
                if (ls.isLocked) {
                  showNotice(
                    t('matchScoreLockedTitle'),
                    ls.reason === 'manual'
                      ? t('matchScoreLockedManualAlert')
                      : t('matchScoreLockedAlert', { mins: lockMinutes })
                  );
                }
                return;
              }
              setSelectedMatchInfo({
                rIdx,
                mIdx,
                p1: m.p1,
                p2: m.p2
              });
              setModalScore1(m.s1 !== undefined && m.s1 !== null ? String(m.s1) : '');
              setModalScore2(m.s2 !== undefined && m.s2 !== null ? String(m.s2) : '');
              setModalPickedWinner(m.winner || null);
            }
          };
        })
      };
    });
  }, [activeRounds, canScoreMatch, nowMs, playerScorer?.name, lockMinutes, t, activeSession?.id, indDivisionId, tableLookupMap, tableBoardHasTwoFloors]);

  const indChampionName = useMemo(() => {
    if (!Array.isArray(activeRounds) || activeRounds.length === 0) return '';
    const finalM = activeRounds[activeRounds.length - 1]?.[0];
    if (!finalM?.winner || finalM.winner === 'BYE' || finalM.winner === 'WAITING') return '';
    return finalM.winner;
  }, [activeRounds]);

  // 1) 대진표 실시간 보드 화면 (관전자·진행자·생성 완료된 운영자)
  // ==========================================
  if (effectiveView === 'bracket') {
    return (
      <View style={styles.screenContainer}>
        {!(indDivisionId && playMenuCollapsed) && (
        <View style={[styles.header, { flexWrap: 'wrap', gap: 6 }]}>
          {canEditTourney ? (
            <TouchableOpacity onPress={() => setViewMode('setup')}>
              <Text style={[styles.backBtn, divisionThemeColor && { color: divisionThemeColor }]}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={handleBack}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}

          <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1}>
            {t('bracketBoard', { groupName: activeSession?.name || '' })}{' '}
            {isClosed ? t('closedTag') : isScorer ? t('scorerTag') : !isAdmin ? t('spectatorTag') : ''}
          </Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {canFullSync && (
              <TouchableOpacity
                onPress={handleManualSync}
                style={{
                  paddingVertical: 5,
                  paddingHorizontal: 9,
                  borderRadius: 12,
                  backgroundColor: syncStatus === 'error' ? '#fdeeea' : '#EAF3DE',
                  borderWidth: 1,
                  borderColor: syncStatus === 'error' ? '#EA4335' : '#81C784'
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: 'bold',
                    color: syncStatus === 'error' ? '#EA4335' : '#2E7D32'
                  }}
                >
                  {syncStatus === 'saving'
                    ? t('syncSaving')
                    : syncStatus === 'error'
                    ? t('syncError')
                    : t('syncSaved')}
                </Text>
              </TouchableOpacity>
            )}

            {!indDivisionId && togglePlayMenuCollapsed && (
              <TouchableOpacity
                onPress={togglePlayMenuCollapsed}
                style={{ paddingVertical: 4, paddingHorizontal: 8, borderRadius: 6, backgroundColor: playMenuCollapsed ? '#FEF08A' : '#F1F5F9', borderWidth: 1, borderColor: playMenuCollapsed ? '#EAB308' : '#CBD5E1' }}
              >
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#1E293B' }}>
                  {playMenuCollapsed ? '☰ 펼치기 ▼' : '▲ 메뉴 감추기'}
                </Text>
              </TouchableOpacity>
            )}
            {canEditTourney && hasBracket && (
              <TouchableOpacity onPress={handleResetBracket}>
                <Text style={[styles.backBtn, { color: '#EA4335' }]}>{t('reset')}</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
        )}

        {/* 상단 부서 전환 탭 + 🏆 전체 조 순위 버튼 */}
        <View style={styles.sessionTabContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
          >
            {sessions.map((s) => (
              <TouchableOpacity
                key={s.id}
                style={[styles.sessionTab, activeSession?.id === s.id && (divisionThemeColor ? { backgroundColor: divisionThemeColor, borderColor: divisionThemeColor } : styles.sessionTabActive)]}
                onPress={() => {
                  setActiveSessionId(s.id);
                  setViewMode('auto');
                }}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
            {canEditTourney && activeSession && (
              <TouchableOpacity
                style={[styles.sessionTabAdd, { backgroundColor: '#FFFBEB', borderColor: '#FCD34D', borderStyle: 'solid' }]}
                onPress={openRenameDivModal}
              >
                <Text style={[styles.sessionTabAddText, { color: '#B45309' }]}>
                  {t('renameGroupBtn')}
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsTourneySummaryModal(true)}>
              <Text style={styles.summaryBtnText}>{t('tourneySummaryBtn')}</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>

        {canEditTourney && !playMenuCollapsed && (
          <View style={styles.operatorControlStrip}>
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                backgroundColor: allowTourneySelfScore ? '#ECFDF5' : '#F8FAFC',
                borderWidth: 1,
                borderColor: allowTourneySelfScore ? '#A7F3D0' : '#E2E8F0',
                paddingVertical: 6,
                paddingHorizontal: 11,
                borderRadius: 999
              }}
              onPress={() => toggleSelfScorePermission?.('tournament')}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '700',
                  color: allowTourneySelfScore ? '#047857' : '#475569'
                }}
              >
                {t('tourneySelfScoreToggleTitle')}
              </Text>
              <View
                style={{
                  backgroundColor: allowTourneySelfScore ? '#059669' : '#94A3B8',
                  paddingVertical: 2,
                  paddingHorizontal: 8,
                  borderRadius: 999
                }}
              >
                <Text style={{ fontSize: 10, fontWeight: '700', color: '#FFFFFF' }}>
                  {allowTourneySelfScore ? 'ON' : 'OFF'}
                </Text>
              </View>
            </TouchableOpacity>

            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <TouchableOpacity
                style={{
                  backgroundColor: lockMinutes > 0 ? '#EFF6FF' : '#F8FAFC',
                  borderWidth: 1,
                  borderColor: lockMinutes > 0 ? '#BFDBFE' : '#CBD5E1',
                  paddingVertical: 5,
                  paddingHorizontal: 10,
                  borderRadius: 999
                }}
                onPress={cycleAutoLockMinutes}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: lockMinutes > 0 ? '#1D4ED8' : '#64748B'
                  }}
                >
                  {t('autoLockOptionLabel', {
                    val:
                      lockMinutes > 0
                        ? t('autoLockMinutesVal', { mins: lockMinutes })
                        : t('autoLockOffVal')
                  })}
                </Text>
              </TouchableOpacity>

              {hasBracket && (
                <View
                  style={{
                    backgroundColor: '#FFFBEB',
                    borderWidth: 1,
                    borderColor: '#FDE68A',
                    paddingVertical: 5,
                    paddingHorizontal: 10,
                    borderRadius: 999
                  }}
                >
                  <Text style={{ fontSize: 11, color: '#B45309', fontWeight: '600' }}>
                    🔒 {t('bracketLockedAlertTitle')}
                  </Text>
                </View>
              )}
            </View>
          </View>
        )}

        {isPlayerScorer && (
          <View
            style={{
              backgroundColor:
                playerScorer.scope === 'own' && playerScorer.source !== 'playerDb' && !allowTourneySelfScore
                  ? '#FFF3E0'
                  : '#E8F5E9',
              paddingVertical: 7,
              paddingHorizontal: 14,
              borderBottomWidth: 1,
              borderColor:
                playerScorer.scope === 'own' && playerScorer.source !== 'playerDb' && !allowTourneySelfScore
                  ? '#FFCC80'
                  : '#A5D6A7'
            }}
          >
            <Text
              style={{
                fontSize: 12,
                color:
                  playerScorer.scope === 'own' && playerScorer.source !== 'playerDb' && !allowTourneySelfScore
                    ? '#E65100'
                    : '#2E7D32',
                fontWeight: 'bold'
              }}
            >
              {playerScorer.scope === 'all'
                ? t('playerScorerAllBanner', { name: playerScorer.name })
                : playerScorer.source !== 'playerDb' && !allowTourneySelfScore
                ? t('tourneySelfScorePausedBanner')
                : t('playerScorerOwnBanner', { name: playerScorer.name })}
            </Text>
          </View>
        )}

        {!hasBracket ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
            <Text style={{ fontSize: 16, color: '#666', textAlign: 'center', lineHeight: 25 }}>
              {t('waitingTourneyStart', { groupName: activeSession?.name || '' })}
            </Text>
          </View>
        ) : (
          <>
            <PrecisionBracketBoard
              rounds={precisionTourneyRounds}
              themeColor={divisionThemeColor || '#2563EB'}
              themeSoftBg={divisionThemeColor ? '#F0FDFA' : '#EFF6FF'}
              themeSoftBorder={divisionThemeColor ? '#99F6E4' : '#BFDBFE'}
              isTeam={false}
              tournamentTitle={tourneyTitle}
              eventLabel={tourneyEventLabel}
              bracketTitle={t('tournamentBracket', { groupName: activeSession.name, size: activeSession.size })}
              championName={indChampionName}
              captureRef={bracketCaptureRef}
            />

            {/* 하단 결과 공유·저장·인쇄 바 */}
            <View
              style={{
                flexDirection: 'row',
                paddingHorizontal: 14,
                paddingTop: 12,
                paddingBottom: Platform.OS === 'android' ? 44 : 20,
                backgroundColor: '#FFFFFF',
                borderTopWidth: 1,
                borderColor: '#E2E8F0',
                gap: 8
              }}
            >
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#CBD5E1' }]}
                onPress={handleShareTourneyResults}
              >
                <Text style={[styles.actionBtn3Text, { color: '#0F172A' }]}>{t('shareResultBtn')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#2563EB' }]}
                onPress={() => setIsTourneySaveModal(true)}
              >
                <Text style={styles.actionBtn3Text}>{t('saveImageBtn')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#CBD5E1' }]}
                onPress={async () => {
                  try {
                    await printViewOnWeb(
                      bracketCaptureRef,
                      `${tourneyFullContextLabel || '토너먼트'} 대진표`,
                      { quality: activeSession?.size >= 64 ? 0.5 : 0.85 }
                    );
                  } catch (e) {
                    console.error('Tournament print error:', e);
                    showNotice(t('error'), t('printPrepErr', { msg: e?.message || '' }));
                  }
                }}
              >
                <Text style={[styles.actionBtn3Text, { color: '#0F172A' }]}>{t('printResultBtn')}</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* 이미지 저장 모달 */}
        {isTourneySaveModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsTourneySaveModal(false)}>
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={styles.sectionTitle}>{t('selectSaveOption')}</Text>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    setIsTourneySaveModal(false);
                    setTimeout(() => {
                      captureAndSaveImage(bracketCaptureRef, activeSession?.size >= 64);
                    }, 100);
                  }}
                >
                  <Text style={styles.exportListText}>📸 {t('saveFullImage')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={handleExportTourneyScorecardsPdf}
                >
                  <Text style={[styles.exportListText, { color: '#DC2626' }]}>
                    📄 {t('saveTourneyScorecardsPdf')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, marginTop: 14 }]}
                  onPress={() => setIsTourneySaveModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {/* 승자 선택 · 세트 점수 입력 및 1:1 경기 기록지 모달 */}
        {canScore && Boolean(selectedMatchInfo) && (() => {
          const liveSelectedMatch = activeRounds[selectedMatchInfo.rIdx]?.[selectedMatchInfo.mIdx] || null;
          const modalLockState = getMatchScoreLockState(liveSelectedMatch, lockMinutes, nowMs);
          const remSecs = Math.max(1, Math.ceil((modalLockState.remainingMs || 0) / 1000));
          const remTimeText =
            remSecs >= 60
              ? t('autoLockMinutesVal', { mins: Math.ceil(remSecs / 60) })
              : t('autoLockSecondsVal', { secs: remSecs });
          return (
          <Modal visible={true} transparent animationType="fade" onRequestClose={() => setSelectedMatchInfo(null)}>
            <View style={styles.modalBg}>
              <View style={[styles.modalBox, { maxWidth: 440 }]}>
                <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A', marginBottom: 12, textAlign: 'center' }}>
                  {t('tourneyMatchModalTitle')}
                </Text>

                {/* 하이브리드 잠금 상태 배너 */}
                {(modalLockState.isLocked || modalLockState.reason === 'countdown' || modalLockState.isManualUnlocked) && (
                  <View
                    style={{
                      backgroundColor: modalLockState.isLocked
                        ? '#FEF2F2'
                        : modalLockState.isManualUnlocked
                        ? '#ECFDF5'
                        : '#FFFBEB',
                      borderWidth: 1,
                      borderColor: modalLockState.isLocked
                        ? '#FECACA'
                        : modalLockState.isManualUnlocked
                        ? '#A7F3D0'
                        : '#FDE68A',
                      borderRadius: 10,
                      paddingVertical: 8,
                      paddingHorizontal: 10,
                      marginBottom: 12
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: modalLockState.isLocked
                          ? '#DC2626'
                          : modalLockState.isManualUnlocked
                          ? '#047857'
                          : '#B45309',
                        textAlign: 'center'
                      }}
                    >
                      {modalLockState.reason === 'manual'
                        ? t('tourneyModalLockStatusManual')
                        : modalLockState.reason === 'auto'
                        ? t('tourneyModalLockStatusAuto', { mins: lockMinutes })
                        : modalLockState.isManualUnlocked
                        ? t('tourneyModalLockStatusUnlocked', { mins: lockMinutes })
                        : t('tourneyModalLockStatusCountdown', { time: remTimeText })}
                    </Text>
                  </View>
                )}

                {/* 세트 점수 입력 영역 (+/- 및 직접 입력) */}
                <View
                  style={{
                    backgroundColor: '#F8FAFC',
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: '#E2E8F0',
                    padding: 14,
                    marginBottom: 16
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 10 }}>
                    🏓 {t('tourneySetScoreLabel')}
                  </Text>

                  {/* 선수 1 세트 점수 */}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: 10
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        fontSize: 15,
                        fontWeight: '700',
                        color: modalPickedWinner === selectedMatchInfo.p1 ? '#059669' : '#0F172A',
                        paddingRight: 10
                      }}
                    >
                      {modalPickedWinner === selectedMatchInfo.p1 ? '🏆 ' : ''}
                      {selectedMatchInfo.p1}
                    </Text>
                    <View style={styles.scoreControl}>
                      <TouchableOpacity
                        style={styles.scoreBtn}
                        onPress={() => adjustTourneyModalScore(1, -1)}
                      >
                        <Text style={styles.scoreBtnText}>-</Text>
                      </TouchableOpacity>
                      <TextInput
                        style={styles.scoreInput}
                        keyboardType="numeric"
                        maxLength={2}
                        placeholder="0"
                        placeholderTextColor="#CBD5E1"
                        value={modalScore1}
                        onChangeText={(v) => {
                          const cleaned = v.replace(/[^0-9]/g, '');
                          syncTourneyModalScores(cleaned, modalScore2);
                        }}
                      />
                      <TouchableOpacity
                        style={[styles.scoreBtn, { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }]}
                        onPress={() => adjustTourneyModalScore(1, 1)}
                      >
                        <Text style={[styles.scoreBtnText, { color: '#2563EB' }]}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* 선수 2 세트 점수 */}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        fontSize: 15,
                        fontWeight: '700',
                        color: modalPickedWinner === selectedMatchInfo.p2 ? '#059669' : '#0F172A',
                        paddingRight: 10
                      }}
                    >
                      {modalPickedWinner === selectedMatchInfo.p2 ? '🏆 ' : ''}
                      {selectedMatchInfo.p2}
                    </Text>
                    <View style={styles.scoreControl}>
                      <TouchableOpacity
                        style={styles.scoreBtn}
                        onPress={() => adjustTourneyModalScore(2, -1)}
                      >
                        <Text style={styles.scoreBtnText}>-</Text>
                      </TouchableOpacity>
                      <TextInput
                        style={styles.scoreInput}
                        keyboardType="numeric"
                        maxLength={2}
                        placeholder="0"
                        placeholderTextColor="#CBD5E1"
                        value={modalScore2}
                        onChangeText={(v) => {
                          const cleaned = v.replace(/[^0-9]/g, '');
                          syncTourneyModalScores(modalScore1, cleaned);
                        }}
                      />
                      <TouchableOpacity
                        style={[styles.scoreBtn, { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }]}
                        onPress={() => adjustTourneyModalScore(2, 1)}
                      >
                        <Text style={[styles.scoreBtnText, { color: '#2563EB' }]}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>

                {/* 승자 선택 버튼 (점수 입력 시 자동 선택, 점수 없이도 직접 선택 가능) */}
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 8 }}>
                  {t('tourneyWinnerLabel')}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
                  <TouchableOpacity
                    style={[
                      styles.radioBtn,
                      { paddingVertical: 13 },
                      modalPickedWinner === selectedMatchInfo.p1 && {
                        backgroundColor: '#059669',
                        borderColor: '#059669'
                      }
                    ]}
                    onPress={() => setModalPickedWinner(selectedMatchInfo.p1)}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 15,
                        fontWeight: '700',
                        color: modalPickedWinner === selectedMatchInfo.p1 ? '#FFFFFF' : '#0F172A'
                      }}
                    >
                      {modalPickedWinner === selectedMatchInfo.p1 ? '✓ ' : ''}
                      {selectedMatchInfo.p1}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.radioBtn,
                      { paddingVertical: 13 },
                      modalPickedWinner === selectedMatchInfo.p2 && {
                        backgroundColor: '#059669',
                        borderColor: '#059669'
                      }
                    ]}
                    onPress={() => setModalPickedWinner(selectedMatchInfo.p2)}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 15,
                        fontWeight: '700',
                        color: modalPickedWinner === selectedMatchInfo.p2 ? '#FFFFFF' : '#0F172A'
                      }}
                    >
                      {modalPickedWinner === selectedMatchInfo.p2 ? '✓ ' : ''}
                      {selectedMatchInfo.p2}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* v15.0 저장 / 저장 후 잠금 / 취소 버튼 */}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    disabled={isSavingWinner}
                    style={[
                      styles.genBtn,
                      { flex: 0.9, backgroundColor: '#E2E8F0', paddingVertical: 12, shadowOpacity: 0, elevation: 0, opacity: isSavingWinner ? 0.6 : 1 }
                    ]}
                    onPress={() => setSelectedMatchInfo(null)}
                  >
                    <Text style={[styles.genBtnText, { color: '#334155', fontSize: 13.5 }]}>{t('cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={isSavingWinner}
                    style={[
                      styles.genBtn,
                      {
                        flex: 1.4,
                        paddingVertical: 12,
                        backgroundColor: isSavingWinner ? '#64748B' : modalPickedWinner ? '#2563EB' : '#94A3B8'
                      }
                    ]}
                    onPress={() => handleSelectWinner(modalPickedWinner, modalScore1, modalScore2, false)}
                  >
                    <Text style={[styles.genBtnText, { fontSize: 14 }]}>
                      {isSavingWinner ? t('savingInProgress') : '💾 저장'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={isSavingWinner || !modalPickedWinner}
                    style={[
                      styles.genBtn,
                      {
                        flex: 1.5,
                        paddingVertical: 12,
                        backgroundColor: isSavingWinner || !modalPickedWinner ? '#CBD5E1' : '#C2410C'
                      }
                    ]}
                    onPress={() => {
                      if (!modalPickedWinner) return;
                      confirmAction(
                        '🔒 경기 결과 확정 잠금',
                        `점수를 잠금하면 이후에는 참가자가 점수를 수정할 수 없습니다.\n(수정이 필요할 경우 운영자에게 문의해야 합니다.)\n\n승자 [${modalPickedWinner}] 결과를 저장하고 확정 잠금하시겠습니까?`,
                        () => handleSelectWinner(modalPickedWinner, modalScore1, modalScore2, true),
                        '저장 후 잠금',
                        '취소'
                      );
                    }}
                  >
                    <Text style={[styles.genBtnText, { fontSize: 13.5 }]}>🔒 저장 후 잠금</Text>
                  </TouchableOpacity>
                </View>

                {/* 운영자 전용: 수동 잠금 / 잠금 해제 버튼 */}
                {canEditTourney && modalLockState.isScored && (
                  <TouchableOpacity
                    style={{
                      marginTop: 10,
                      paddingVertical: 10,
                      borderRadius: 10,
                      borderWidth: 1,
                      alignItems: 'center',
                      backgroundColor: modalLockState.isLocked ? '#ECFDF5' : '#FFF7ED',
                      borderColor: modalLockState.isLocked ? '#6EE7B7' : '#FDBA74'
                    }}
                    onPress={() =>
                      handleToggleTourneyMatchLock(
                        selectedMatchInfo.rIdx,
                        selectedMatchInfo.mIdx,
                        !modalLockState.isLocked
                      )
                    }
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: '700',
                        color: modalLockState.isLocked ? '#047857' : '#C2410C'
                      }}
                    >
                      {modalLockState.isLocked
                        ? t('tourneyModalManualUnlockBtn')
                        : t('tourneyModalManualLockBtn')}
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={{ marginTop: 14, alignItems: 'center', paddingVertical: 4 }}
                  onPress={() => captureAndSaveImage(scorecardCaptureRef, false, '토너먼트_기록지')}
                >
                  <Text style={{ color: '#2563EB', fontSize: 13, fontWeight: '600' }}>
                    🖨️ {t('saveScorecardBtn')}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
          );
        })()}

        {renderTourneySummaryModal()}
        {renderRenameDivModal()}

        {/* 숨겨진 1:1 기록지 캡처 뷰 */}
        <View pointerEvents="none" style={{ position: 'absolute', top: -10000, left: 0, opacity: 0 }}>
          <View ref={scorecardCaptureRef} collapsable={false} style={{ width: 400, backgroundColor: '#fff', padding: 20 }}>
            {selectedMatchInfo && hasBracket && (
              <View style={{ width: '100%', borderWidth: 2, borderColor: '#000', padding: 15, borderRadius: 10 }}>
                <View style={{ alignItems: 'center', marginBottom: 12, paddingBottom: 10, borderBottomWidth: 1, borderColor: '#E2E8F0' }}>
                  {Boolean(tourneyTitle) && (
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#475569', textAlign: 'center', marginBottom: 2 }}>
                      {tourneyTitle}
                    </Text>
                  )}
                  <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1A73E8', textAlign: 'center', marginBottom: 4 }}>
                    {tourneyEventLabel}
                  </Text>
                  <Text style={{ fontSize: 19, fontWeight: 'bold', textAlign: 'center', color: '#0F172A' }}>
                    {t('matchScorecardTitle', { groupName: activeSession?.name || '' })}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#ccc', paddingBottom: 8, marginBottom: 14 }}>
                  <Text style={{ fontSize: 15, fontWeight: 'bold' }}>
                    {selectedMatchInfo.rIdx === activeRounds.length - 1
                      ? t('finals')
                      : t('roundOf', { size: Math.pow(2, activeRounds.length - selectedMatchInfo.rIdx) })}{' '}
                    {t('matchOrderSuffix', { num: selectedMatchInfo.mIdx + 1 })}
                  </Text>
                  <Text style={{ fontSize: 13, fontWeight: '700' }}>
                    {(() => {
                      const koKey = activeSession?.id
                        ? makeIndKnockoutMatchKey(indDivisionId, activeSession.id, selectedMatchInfo.rIdx, selectedMatchInfo.mIdx)
                        : '';
                      const tblTxt = formatTableBadgeText(
                        koKey ? tableLookupMap[koKey] : null,
                        tableBoardHasTwoFloors,
                        { includeQueue: false, forPrint: true }
                      );
                      return tblTxt
                        ? t('matchRefAndTable', { ref: '________' }).replace('____', tblTxt)
                        : t('matchRefAndTable', { ref: '________' });
                    })()}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', marginBottom: 18 }}>
                  <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{selectedMatchInfo.p1}</Text>
                  <Text style={{ fontSize: 15, color: '#666', marginHorizontal: 10 }}>VS</Text>
                  <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{selectedMatchInfo.p2}</Text>
                </View>
                {[1, 2, 3, 4, 5].map((g) => (
                  <View key={`g-${g}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
                    <Text style={{ width: 60, fontSize: 14, color: '#555' }}>{t('gameNum', { num: g })}</Text>
                    <View style={{ width: 60, height: 34, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                    <Text style={{ marginHorizontal: 14, fontSize: 16 }}>:</Text>
                    <View style={{ width: 60, height: 34, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                  </View>
                ))}
                <View style={{ borderTopWidth: 2, borderColor: '#000', paddingTop: 12, marginTop: 8, alignItems: 'center' }}>
                  <Text style={{ fontWeight: 'bold', fontSize: 14 }}>{t('finalWinner')}</Text>
                </View>
              </View>
            )}
          </View>
        </View>
      </View>
    );
  }

  // ==========================================
  // 2) 운영자 전용: 토너먼트 설정 및 시드 배정 화면
  // ==========================================
  const totalCountNum = Math.min(256, Math.max(0, parseInt(activeSession?.numPlayers || '0', 10) || 0));

  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBack}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1}>
          {t('tournamentSetupTitle', { groupName: activeSession?.name || '' })}
        </Text>
        {hasBracket ? (
          <TouchableOpacity onPress={() => setViewMode('bracket')}>
            <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('goToActiveGame')}</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 50 }} />
        )}
      </View>

      {/* 부서 탭 */}
      <View style={styles.sessionTabContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
        >
          {sessions.map((s) => (
            <TouchableOpacity
              key={s.id}
              style={[styles.sessionTab, activeSession?.id === s.id && (divisionThemeColor ? { backgroundColor: divisionThemeColor, borderColor: divisionThemeColor } : styles.sessionTabActive)]}
              onPress={() => {
                setActiveSessionId(s.id);
                setViewMode('auto');
              }}
            >
              <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                {s.name}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={styles.sessionTabAdd} onPress={() => setShowAddDivModal(true)}>
            <Text style={styles.sessionTabAddText}>{t('addGroup')}</Text>
          </TouchableOpacity>
          {canEditTourney && activeSession && (
            <TouchableOpacity
              style={[styles.sessionTabAdd, { marginLeft: 8, backgroundColor: '#FFFBEB', borderColor: '#FCD34D', borderStyle: 'solid' }]}
              onPress={openRenameDivModal}
            >
              <Text style={[styles.sessionTabAddText, { color: '#B45309' }]}>
                {t('renameGroupBtn')}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsTourneySummaryModal(true)}>
            <Text style={styles.summaryBtnText}>{t('tourneySummaryBtn')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 100 }} keyboardShouldPersistTaps="always">
        <TouchableOpacity
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: allowTourneySelfScore ? '#E8F5E9' : '#f5f5f5',
            borderWidth: 1,
            borderColor: allowTourneySelfScore ? '#81C784' : '#ddd',
            borderRadius: 10,
            paddingVertical: 10,
            paddingHorizontal: 12,
            marginBottom: 14
          }}
          onPress={() => toggleSelfScorePermission?.('tournament')}
        >
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text
              style={{
                fontSize: 13,
                fontWeight: 'bold',
                color: allowTourneySelfScore ? '#2E7D32' : '#555'
              }}
            >
              {t('tourneySelfScoreToggleTitle')}
            </Text>
            <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
              {allowTourneySelfScore ? t('selfScoreToggleSubOn') : t('selfScoreToggleSubOff')}
            </Text>
          </View>
          <View
            style={{
              backgroundColor: allowTourneySelfScore ? '#2E7D32' : '#9e9e9e',
              paddingVertical: 5,
              paddingHorizontal: 12,
              borderRadius: 14
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#fff' }}>
              {allowTourneySelfScore ? 'ON' : 'OFF'}
            </Text>
          </View>
        </TouchableOpacity>

        {isLocked && (
          <View style={{ backgroundColor: '#FFF8E1', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#FFE082', marginBottom: 16 }}>
            <Text style={{ fontSize: 12, color: '#795548', fontWeight: 'bold', lineHeight: 18 }}>
              {t('bracketLockedBanner')}
            </Text>
          </View>
        )}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>{t('basicInfo')}</Text>
          {sessions.length > 1 && !isLocked && (
            <TouchableOpacity onPress={() => handleDeleteDivision(activeSession)}>
              <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.radioGroup}>
          <TouchableOpacity
            disabled={isLocked || !activeSession}
            style={[styles.radioBtn, activeSession?.importMode && styles.radioBtnActive]}
            onPress={() =>
              activeSession &&
              updateSingleTourneySession(activeSession.id, { importMode: true, manualModeExplicit: false }, false)
            }
          >
            <Text style={[styles.radioText, activeSession?.importMode && styles.radioTextActive]}>
              {t('importLeague')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            disabled={isLocked || !activeSession}
            style={[styles.radioBtn, !activeSession?.importMode && styles.radioBtnActive]}
            onPress={() =>
              activeSession &&
              updateSingleTourneySession(
                activeSession.id,
                { importMode: false, manualModeExplicit: true, importedPlayers: null, seeds: {} },
                false
              )
            }
          >
            <Text style={[styles.radioText, !activeSession?.importMode && styles.radioTextActive]}>
              {t('manualSelect')}
            </Text>
          </TouchableOpacity>
        </View>

        {activeSession?.importMode && (
          <View style={{ backgroundColor: '#eef2f6', padding: 15, borderRadius: 8, marginBottom: 15 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
              <Text style={{ fontWeight: 'bold', color: '#1A73E8', marginRight: 10 }}>{t('rankRange')}</Text>
              <TextInput
                editable={!isLocked}
                style={[styles.input, { flex: 0, width: 44, textAlign: 'center', padding: 5, minHeight: 36, backgroundColor: '#fff' }]}
                keyboardType="numeric"
                value={activeSession.rankStart}
                onChangeText={(v) =>
                  updateSingleTourneySession(activeSession.id, { rankStart: v.replace(/[^0-9]/g, '') }, false)
                }
              />
              <Text> ~ </Text>
              <TextInput
                editable={!isLocked}
                style={[styles.input, { flex: 0, width: 44, textAlign: 'center', padding: 5, minHeight: 36, backgroundColor: '#fff' }]}
                keyboardType="numeric"
                value={activeSession.rankEnd}
                onChangeText={(v) =>
                  updateSingleTourneySession(activeSession.id, { rankEnd: v.replace(/[^0-9]/g, '') }, false)
                }
              />
              <Text style={{ marginLeft: 5 }}>{t('toRank')}</Text>
            </View>
            <TouchableOpacity
              disabled={isLocked}
              style={{ backgroundColor: isLocked ? '#aaa' : '#1A73E8', padding: 11, borderRadius: 6, alignItems: 'center' }}
              onPress={handleImportFromLeague}
            >
              <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('importBtn')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {!isLocked && activeSession?.importMode && leagueCompletionState.allDone && autoPreparedLeaguePlayers.length >= 2 && (
          <View style={{ backgroundColor: '#ECFDF5', borderWidth: 1.5, borderColor: '#34D399', borderRadius: 10, padding: 12, marginBottom: 14 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#065F46', marginBottom: 4 }}>
              ✅ 예선 리그 전 경기 완료 — 본선 진출 명단 자동 준비됨 (운영자 확인 대기)
            </Text>
            <Text style={{ fontSize: 12, color: '#047857', lineHeight: 18 }}>
              설정된 기준([{activeSession.name}] 각 조 {activeSession.rankStart || '1'}~{activeSession.rankEnd || '2'}위)으로 총 {effectiveImportedPlayers.length}명(자동 {bracketSize}강 · 부전승 {numByes}명)이 준비되었습니다. 아래 진출 명단을 확인하신 뒤 하단 [대진표 생성하기] 버튼을 눌러 확정해 주세요.
            </Text>
          </View>
        )}

        {effectiveImportedPlayers.length > 0 && activeSession?.importMode && (
          <View style={{ marginBottom: 15 }}>
            <Text style={styles.addingToClubHint}>
              {t('importedCount', { count: effectiveImportedPlayers.length })}
            </Text>
            <View style={[styles.tagWrap, { minHeight: 40 }]}>
              {effectiveImportedPlayers.map((p, idx) => (
                <View key={`imp-${p}-${idx}`} style={[styles.tag, { backgroundColor: '#fff' }]}>
                  <Text style={{ fontSize: 12 }}>
                    {idx + 1}. {p}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {!activeSession?.importMode && (
          <>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('totalPlayers')}</Text>
              <TextInput
                editable={!isLocked && Boolean(activeSession)}
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={3}
                value={activeSession?.numPlayers || ''}
                onChangeText={(v) =>
                  activeSession &&
                  updateSingleTourneySession(activeSession.id, { numPlayers: v.replace(/[^0-9]/g, '') }, false)
                }
              />
            </View>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('prelimGroups')}</Text>
              <TextInput
                editable={!isLocked && Boolean(activeSession)}
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={2}
                value={activeSession?.numGroups || ''}
                onChangeText={(v) =>
                  activeSession &&
                  updateSingleTourneySession(activeSession.id, { numGroups: v.replace(/[^0-9]/g, '') }, false)
                }
              />
            </View>
          </>
        )}

        <Text style={styles.infoText}>{t('autoByeInfo', { size: bracketSize, byes: numByes })}</Text>

        {/* 시드 배정 (수동 설정 모드일 때 표시) */}
        {!activeSession?.importMode && activeSession && totalCountNum >= 2 && totalCountNum <= 64 && (
          <View style={{ marginTop: 16 }}>
            <Text style={styles.sectionTitle}>{t('seedAssignment')}</Text>
            {Array.from({ length: totalCountNum }).map((_, idx) => {
              const seedNum = idx + 1;
              const currentSeedVal = activeSession?.seeds?.[String(seedNum)] || 'UNSELECTED';
              const usedNames = Object.entries(activeSession?.seeds || {})
                .filter(([k, val]) => k !== String(seedNum) && val && val !== 'UNSELECTED')
                .map(([, val]) => val);
              const options = ['UNSELECTED', ...allPlayerNames.filter((n) => !usedNames.includes(n))];

              return (
                <View key={`seed-${seedNum}`} style={styles.seedRow}>
                  <Text style={styles.seedLabel}>{t('seedSlot', { num: seedNum })}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {options.map((pName) => {
                      const selected = currentSeedVal === pName;
                      return (
                        <TouchableOpacity
                          key={`${seedNum}-${pName}`}
                          disabled={isLocked}
                          onPress={() =>
                            updateSingleTourneySession(
                              activeSession.id,
                              { seeds: { ...(activeSession.seeds || {}), [String(seedNum)]: pName } },
                              false
                            )
                          }
                          style={[styles.smallTag, selected && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }]}
                        >
                          <Text style={{ color: selected ? '#fff' : '#333', fontSize: 12, fontWeight: 'bold' }}>
                            {pName === 'UNSELECTED' ? t('unselected') : pName}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              );
            })}
          </View>
        )}

        {hasBracket ? (
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 24 }}>
            <TouchableOpacity
              style={[styles.genBtn, { flex: 1, backgroundColor: '#34A853' }]}
              onPress={() => setViewMode('bracket')}
            >
              <Text style={styles.genBtnText}>{t('goToActiveGame')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.genBtn, { backgroundColor: '#EA4335', paddingHorizontal: 20 }]}
              onPress={handleResetBracket}
            >
              <Text style={styles.genBtnText}>{t('reset')}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity style={[styles.genBtn, { marginTop: 24 }]} onPress={handleGenerateBracket}>
            <Text style={styles.genBtnText}>{t('genBracketBtn')}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {renderTourneySummaryModal()}
      {renderRenameDivModal()}

      {/* 새 부서 추가 모달 */}
      {showAddDivModal && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setShowAddDivModal(false)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 24 }]}>
              <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, width: '100%', marginBottom: 20 }]}
                placeholder={t('groupNamePlaceholder')}
                placeholderTextColor="#999"
                value={newDivName}
                onChangeText={setNewDivName}
                maxLength={15}
              />
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={() => setShowAddDivModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={handleAddDivision}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

// ==========================================
// 🔄 화면 4: 리그전 (조별 예선) 편성 및 실시간 현황판
// ==========================================
// 3전2선승 / 5전3선승 등 한쪽에 2점 이상 입력되고 반대쪽이 비어 있으면 자동으로 0점 보정
const resolveLeagueScorePair = (rawS1, rawS2) => {
  let s1 = String(rawS1 ?? '').trim();
  let s2 = String(rawS2 ?? '').trim();
  if (s1 !== '') s1 = s1.replace(/^0+(\d)/, '$1');
  if (s2 !== '') s2 = s2.replace(/^0+(\d)/, '$1');
  const n1 = s1 !== '' ? parseInt(s1, 10) : NaN;
  const n2 = s2 !== '' ? parseInt(s2, 10) : NaN;
  if (s1 !== '' && s2 === '' && !Number.isNaN(n1) && n1 >= 2) {
    s2 = '0';
  } else if (s2 !== '' && s1 === '' && !Number.isNaN(n2) && n2 >= 2) {
    s1 = '0';
  }
  const completed = s1 !== '' && s2 !== '';
  return { s1, s2, completed };
};

const isLeagueMatchCompleted = (m) => {
  if (!m || m.isVoid) return false;
  if (m.completed) return true;
  return resolveLeagueScorePair(m.s1, m.s2).completed;
};

const LeagueMatchCard = React.memo(({
  matchInfo,
  idx,
  updateScore,
  isColorMode,
  canScore,
  isMyMatch,
  lockReason,
  remainingLabel,
  canManageLock,
  onToggleLock,
  isFocusedHighlight = false,
  tableLabel = '',
  tableStatus = ''
}) => {
  const { t } = useContext(TranslationContext);
  const initialPair = resolveLeagueScorePair(matchInfo.s1, matchInfo.s2);
  const [localS1, setLocalS1] = useState(initialPair.s1);
  const [localS2, setLocalS2] = useState(initialPair.s2);
  const debounceRef = useRef(null);
  const dirtyRef = useRef(false);
  const latestScoresRef = useRef({ s1: initialPair.s1, s2: initialPair.s2 });
  const updateScoreRef = useRef(updateScore);
  updateScoreRef.current = updateScore;

  useEffect(() => {
    const resolved = resolveLeagueScorePair(matchInfo.s1, matchInfo.s2);
    setLocalS1(resolved.s1);
    setLocalS2(resolved.s2);
    latestScoresRef.current = { s1: resolved.s1, s2: resolved.s2 };
    dirtyRef.current = false;
  }, [matchInfo.s1, matchInfo.s2]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      if (dirtyRef.current && canScore) {
        dirtyRef.current = false;
        const resolved = resolveLeagueScorePair(latestScoresRef.current.s1, latestScoresRef.current.s2);
        updateScoreRef.current(matchInfo.id, resolved.s1, resolved.s2);
      }
    };
  }, [matchInfo.id, canScore]);

  const scheduleDebouncedUpdate = (nextS1, nextS2, delayMs = 450) => {
    latestScoresRef.current = { s1: nextS1, s2: nextS2 };
    dirtyRef.current = true;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    // 양쪽 모두 입력, 양쪽 모두 비움, 또는 한쪽에 2점 이상 입력(반대쪽 자동 0점 보정) 시 자동 저장
    const resolved = resolveLeagueScorePair(nextS1, nextS2);
    const bothEmpty = resolved.s1 === '' && resolved.s2 === '';
    if (!resolved.completed && !bothEmpty) return;
    debounceRef.current = setTimeout(() => {
      dirtyRef.current = false;
      if (resolved.s1 !== nextS1) setLocalS1(resolved.s1);
      if (resolved.s2 !== nextS2) setLocalS2(resolved.s2);
      latestScoresRef.current = { s1: resolved.s1, s2: resolved.s2 };
      updateScoreRef.current(matchInfo.id, resolved.s1, resolved.s2);
    }, delayMs);
  };

  const commitScoreOnBlur = (raw1, raw2) => {
    if (!canScore) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const resolved = resolveLeagueScorePair(raw1, raw2);
    const bothEmpty = resolved.s1 === '' && resolved.s2 === '';
    // 1점만 입력하고 상대 칸으로 이동하는 중에는 조기 완료를 막고 대기, 2점 이상 또는 양쪽 입력/초기화 시 즉시 반영
    if (!resolved.completed && !bothEmpty) {
      latestScoresRef.current = { s1: resolved.s1, s2: resolved.s2 };
      return;
    }
    if (resolved.s1 !== raw1) setLocalS1(resolved.s1);
    if (resolved.s2 !== raw2) setLocalS2(resolved.s2);
    latestScoresRef.current = { s1: resolved.s1, s2: resolved.s2 };
    dirtyRef.current = false;
    updateScore(matchInfo.id, resolved.s1, resolved.s2);
  };

  const handleBlur1 = () => commitScoreOnBlur(localS1, localS2);
  const handleBlur2 = () => commitScoreOnBlur(localS1, localS2);

  const adjustScore = (player, delta) => {
    if (!canScore) return;
    let next1 = localS1;
    let next2 = localS2;
    if (player === 1) {
      const current = parseInt(localS1 || '0', 10);
      next1 = Math.max(0, current + delta).toString();
    } else {
      const current = parseInt(localS2 || '0', 10);
      next2 = Math.max(0, current + delta).toString();
    }
    // 2점 이상 도달 시 반대쪽 미입력 칸을 즉시 '0'으로 표시하고 짧은 디바운스(450ms)로 일괄 저장
    const resolved = resolveLeagueScorePair(next1, next2);
    setLocalS1(resolved.s1);
    setLocalS2(resolved.s2);
    scheduleDebouncedUpdate(resolved.s1, resolved.s2, 450);
  };

  const isEffectivelyCompleted = isLeagueMatchCompleted(matchInfo);
  const cardAccentColor = matchInfo.isVoid
    ? '#94A3B8'
    : isMyMatch
    ? '#2563EB'
    : isEffectivelyCompleted
    ? '#10B981'
    : '#CBD5E1';

  return (
    <View
      style={[
        styles.leagueMatchCard,
        {
          borderLeftWidth: 4,
          borderLeftColor: cardAccentColor
        },
        isEffectivelyCompleted && !isMyMatch && { borderColor: '#A7F3D0', backgroundColor: '#FCFFFE' },
        isMyMatch && { borderColor: '#2563EB', borderWidth: 1.5, borderLeftWidth: 4, backgroundColor: '#F8FAFF' },
        isFocusedHighlight && { borderColor: '#EA580C', borderWidth: 2, borderLeftWidth: 5, backgroundColor: '#FFF7ED' },
        matchInfo.isVoid && { opacity: 0.55, backgroundColor: '#F1F5F9' }
      ]}
    >
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 10,
          gap: 8
        }}
      >
        <Text style={[styles.matchInfo, { marginBottom: 0, flexShrink: 1 }]} numberOfLines={1}>
          {t('matchNumber', { num: idx + 1, ref: matchInfo.referee || matchInfo.ref || '-' })}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 }}>
          {Boolean(tableLabel) && (
            <View
              style={{
                backgroundColor:
                  tableStatus === 'calling'
                    ? '#FFF7ED'
                    : tableStatus === 'playing'
                    ? '#EFF6FF'
                    : '#F1F5F9',
                borderWidth: 1,
                borderColor:
                  tableStatus === 'calling'
                    ? '#F97316'
                    : tableStatus === 'playing'
                    ? '#3B82F6'
                    : '#CBD5E1',
                paddingVertical: 2,
                paddingHorizontal: 7,
                borderRadius: 999
              }}
            >
              <Text
                style={{
                  fontSize: 10.5,
                  fontWeight: '800',
                  color:
                    tableStatus === 'calling'
                      ? '#C2410C'
                      : tableStatus === 'playing'
                      ? '#1D4ED8'
                      : '#475569'
                }}
              >
                🏓 {tableLabel}
              </Text>
            </View>
          )}
          {isEffectivelyCompleted && !matchInfo.isVoid && (
            <View style={{ backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', paddingVertical: 2, paddingHorizontal: 7, borderRadius: 999 }}>
              <Text style={{ fontSize: 10, fontWeight: '800', color: '#047857' }}>✓ 완료</Text>
            </View>
          )}
          {matchInfo.isVoid && (
            <View style={{ backgroundColor: '#E2E8F0', paddingVertical: 2, paddingHorizontal: 7, borderRadius: 999 }}>
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#475569' }}>기권 무효</Text>
            </View>
          )}
          {matchInfo.isWalkover && !matchInfo.isVoid && (
            <View style={{ backgroundColor: '#FEF3C7', paddingVertical: 2, paddingHorizontal: 7, borderRadius: 999 }}>
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#B45309' }}>부전승</Text>
            </View>
          )}
          {Boolean(matchInfo.lastScoredBy) && (
            <Text style={{ fontSize: 10, color: '#94A3B8' }}>
              {t('lastScoredByLabel', { name: matchInfo.lastScoredBy })}
            </Text>
          )}
          {(lockReason === 'manual' || lockReason === 'auto') && (
            <View style={{ backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', paddingVertical: 2, paddingHorizontal: 7, borderRadius: 999 }}>
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#DC2626' }}>
                {lockReason === 'manual' ? t('matchLockBadgeManual') : t('matchLockBadgeAuto')}
              </Text>
            </View>
          )}
          {lockReason === 'countdown' && Boolean(remainingLabel) && (
            <View style={{ backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', paddingVertical: 2, paddingHorizontal: 7, borderRadius: 999 }}>
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#B45309' }}>
                {remainingLabel}
              </Text>
            </View>
          )}
          {lockReason === 'unlocked' && (
            <View style={{ backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', paddingVertical: 2, paddingHorizontal: 7, borderRadius: 999 }}>
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#047857' }}>
                {t('matchLockBadgeUnlocked')}
              </Text>
            </View>
          )}
          {canManageLock && (isEffectivelyCompleted || lockReason === 'manual' || lockReason === 'auto') && (
            <TouchableOpacity
              style={{
                backgroundColor: lockReason === 'manual' || lockReason === 'auto' ? '#ECFDF5' : '#F8FAFC',
                borderWidth: 1,
                borderColor: lockReason === 'manual' || lockReason === 'auto' ? '#6EE7B7' : '#CBD5E1',
                paddingVertical: 2,
                paddingHorizontal: 8,
                borderRadius: 999
              }}
              onPress={() => onToggleLock?.(matchInfo.id, !(lockReason === 'manual' || lockReason === 'auto'))}
            >
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: '700',
                  color: lockReason === 'manual' || lockReason === 'auto' ? '#047857' : '#475569'
                }}
              >
                {lockReason === 'manual' || lockReason === 'auto' ? t('matchUnlockBtn') : t('matchLockBtn')}
              </Text>
            </TouchableOpacity>
          )}
          {isMyMatch && (
            <View style={{ backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', paddingVertical: 2, paddingHorizontal: 8, borderRadius: 999 }}>
              <Text style={{ fontSize: 11, fontWeight: '700', color: '#1D4ED8' }}>
                {t('myMatchBadge')}
              </Text>
            </View>
          )}
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1, alignItems: 'flex-end', paddingRight: 10 }}>
          <Text
            style={[
              styles.leagueMatchPlayer,
              { color: getColorForPlayer(matchInfo.p1, isColorMode), textAlign: 'right' }
            ]}
            numberOfLines={2}
          >
            {matchInfo.p1}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
          <View style={styles.scoreControl}>
            {canScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(1, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !canScore && { borderColor: '#E2E8F0', backgroundColor: '#F1F5F9', color: '#334155' }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#CBD5E1"
              selectTextOnFocus
              editable={canScore}
              value={localS1}
              onChangeText={(v) => {
                if (!canScore) return;
                const cleaned = v.replace(/[^0-9]/g, '').replace(/^0+(\d)/, '$1');
                setLocalS1(cleaned);
                scheduleDebouncedUpdate(cleaned, localS2);
              }}
              onBlur={handleBlur1}
            />
            {canScore && (
              <TouchableOpacity
                style={[styles.scoreBtn, { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }]}
                onPress={() => adjustScore(1, 1)}
              >
                <Text style={[styles.scoreBtnText, { color: '#2563EB' }]}>+</Text>
              </TouchableOpacity>
            )}
          </View>

          <Text style={{ marginHorizontal: 6, color: '#94A3B8', fontWeight: '800', fontSize: 16 }}>:</Text>

          <View style={styles.scoreControl}>
            {canScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(2, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !canScore && { borderColor: '#E2E8F0', backgroundColor: '#F1F5F9', color: '#334155' }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#CBD5E1"
              selectTextOnFocus
              editable={canScore}
              value={localS2}
              onChangeText={(v) => {
                if (!canScore) return;
                const cleaned = v.replace(/[^0-9]/g, '').replace(/^0+(\d)/, '$1');
                setLocalS2(cleaned);
                scheduleDebouncedUpdate(localS1, cleaned);
              }}
              onBlur={handleBlur2}
            />
            {canScore && (
              <TouchableOpacity
                style={[styles.scoreBtn, { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }]}
                onPress={() => adjustScore(2, 1)}
              >
                <Text style={[styles.scoreBtnText, { color: '#2563EB' }]}>+</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        <View style={{ flex: 1, alignItems: 'flex-start', paddingLeft: 10 }}>
          <Text
            style={[
              styles.leagueMatchPlayer,
              { color: getColorForPlayer(matchInfo.p2, isColorMode), textAlign: 'left' }
            ]}
            numberOfLines={2}
          >
            {matchInfo.p2}
          </Text>
        </View>
      </View>

      {/* v15.0 참가자/운영자 명시적 [💾 저장] 및 [🔒 저장 후 잠금] 버튼 */}
      {canScore && !matchInfo.isVoid && (
        <View
          style={{
            flexDirection: 'row',
            gap: 8,
            marginTop: 10,
            paddingTop: 8,
            borderTopWidth: 1,
            borderColor: '#E2E8F0'
          }}
        >
          <TouchableOpacity
            style={{
              flex: 1,
              backgroundColor: '#EFF6FF',
              borderWidth: 1,
              borderColor: '#93C5FD',
              paddingVertical: 7,
              borderRadius: 8,
              alignItems: 'center'
            }}
            onPress={() => {
              if (debounceRef.current) clearTimeout(debounceRef.current);
              const resolved = resolveLeagueScorePair(localS1, localS2);
              if (resolved.s1 !== localS1) setLocalS1(resolved.s1);
              if (resolved.s2 !== localS2) setLocalS2(resolved.s2);
              latestScoresRef.current = { s1: resolved.s1, s2: resolved.s2 };
              dirtyRef.current = false;
              updateScore(matchInfo.id, resolved.s1, resolved.s2, { lockAfterSave: false });
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '800', color: '#1D4ED8' }}>💾 점수 저장</Text>
          </TouchableOpacity>
          <TouchableOpacity
            disabled={!resolveLeagueScorePair(localS1, localS2).completed}
            style={{
              flex: 1,
              backgroundColor: resolveLeagueScorePair(localS1, localS2).completed ? '#FFF7ED' : '#F1F5F9',
              borderWidth: 1,
              borderColor: resolveLeagueScorePair(localS1, localS2).completed ? '#FB923C' : '#CBD5E1',
              paddingVertical: 7,
              borderRadius: 8,
              alignItems: 'center'
            }}
            onPress={() => {
              const resolved = resolveLeagueScorePair(localS1, localS2);
              if (!resolved.completed) return;
              confirmAction(
                '🔒 경기 점수 확정 잠금',
                `점수를 잠금하면 이후에는 참가자가 점수를 수정할 수 없습니다.\n(수정이 필요할 경우 운영자에게 문의해야 합니다.)\n\n[${matchInfo.p1} ${resolved.s1} : ${resolved.s2} ${matchInfo.p2}] 점수를 저장하고 확정 잠금하시겠습니까?`,
                () => {
                  if (debounceRef.current) clearTimeout(debounceRef.current);
                  setLocalS1(resolved.s1);
                  setLocalS2(resolved.s2);
                  latestScoresRef.current = { s1: resolved.s1, s2: resolved.s2 };
                  dirtyRef.current = false;
                  updateScore(matchInfo.id, resolved.s1, resolved.s2, { lockAfterSave: true });
                },
                '저장 후 잠금',
                '취소'
              );
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: '800',
                color: resolveLeagueScorePair(localS1, localS2).completed ? '#C2410C' : '#94A3B8'
              }}
            >
              🔒 저장 후 잠금
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
});

// ==========================================
// 🪄 동호회 분산 & 부수 균등 '자동 조 편성 마법사' 모달 (운영자 전용)
// ==========================================
function AutoGroupWizardModal({
  visible,
  onClose,
  globalPlayers,
  activeTournament,
  sessions,
  onApplyGroups
}) {
  const { t, lang } = useContext(TranslationContext);
  const [step, setStep] = useState(1); // 1: 선수 선택, 2: 편성 방식·옵션, 3: 미리보기·미세조정

  // 1단계 상태
  const [selectedNames, setSelectedNames] = useState([]);
  const [clubFilter, setClubFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // 2단계 상태
  const [splitMode, setSplitMode] = useState('byGroupSize'); // 'byGroupCount' | 'byGroupSize'
  const [groupCountInput, setGroupCountInput] = useState('4');
  const [groupSizeInput, setGroupSizeInput] = useState('4');
  const [remainderMode, setRemainderMode] = useState('expand'); // 'expand' | 'newGroup'
  const [balanceSkill, setBalanceSkill] = useState(true);
  const [useDetailRating, setUseDetailRating] = useState(true);
  const [avoidSameClub, setAvoidSameClub] = useState(true);
  const [balanceFemale, setBalanceFemale] = useState(false);
  const [namingStyle, setNamingStyle] = useState('number'); // 'number' | 'alpha'
  const [applyMode, setApplyMode] = useState('replaceUnlocked'); // 'replaceUnlocked' | 'append'

  // 3단계 상태
  const [previewGroups, setPreviewGroups] = useState([]);
  const [swapOrigin, setSwapOrigin] = useState(null); // { groupIdx, playerName } | null

  // 기존 리그 조 상태 분석 (진행 중/잠금된 조 선수는 중복 방지를 위해 보호)
  const lockedSessions = useMemo(
    () => (sessions || []).filter((s) => Array.isArray(s.matches) && s.matches.length > 0),
    [sessions]
  );
  const lockedPlayerNorms = useMemo(() => {
    const set = new Set();
    lockedSessions.forEach((s) => (s.players || []).forEach((p) => set.add(normalizeName(p))));
    return set;
  }, [lockedSessions]);

  const unlockedAssignedNorms = useMemo(() => {
    const set = new Set();
    (sessions || []).forEach((s) => {
      if (!Array.isArray(s.matches) || s.matches.length === 0) {
        (s.players || []).forEach((p) => set.add(normalizeName(p)));
      }
    });
    return set;
  }, [sessions]);

  // 공용 선수 DB + 현재 대회 승인자 통합 목록 (공용 DB 레코드 우선으로 세부 부수 유지)
  const allCandidatePlayers = useMemo(() => {
    const map = new Map();
    (globalPlayers || []).forEach((raw) => {
      const rec = normalizePlayerRecord(raw);
      if (rec.name) map.set(normalizeName(rec.name), rec);
    });
    const regs = Array.isArray(activeTournament?.registrations) ? activeTournament.registrations : [];
    regs
      .filter((r) => r && r.status === 'approved' && r.name)
      .forEach((r) => {
        const key = normalizeName(r.name);
        if (!map.has(key)) {
          map.set(
            key,
            normalizePlayerRecord({
              name: r.name,
              club: r.club || DEFAULT_CLUB_KEY,
              teamName: r.teamName || '',
              detailRating: '',
              note: r.note || ''
            })
          );
        }
      });
    return sortPlayers(Array.from(map.values()));
  }, [globalPlayers, activeTournament?.registrations]);

  const playerLookupMap = useMemo(() => {
    const map = {};
    allCandidatePlayers.forEach((p) => {
      map[normalizeName(p.name)] = p;
    });
    return map;
  }, [allCandidatePlayers]);

  // 현재 대회 승인자 목록 (잠금 조 선수 제외)
  const approvedSelectableNames = useMemo(() => {
    const regs = Array.isArray(activeTournament?.registrations) ? activeTournament.registrations : [];
    const seen = new Set();
    const list = [];
    regs
      .filter((r) => r && r.status === 'approved' && r.name)
      .forEach((r) => {
        const norm = normalizeName(r.name);
        if (!norm || seen.has(norm) || lockedPlayerNorms.has(norm)) return;
        seen.add(norm);
        const rec = playerLookupMap[norm];
        list.push(rec ? rec.name : r.name.trim());
      });
    return sortPlayers(list);
  }, [activeTournament?.registrations, lockedPlayerNorms, playerLookupMap]);

  // 전체 미배정 선수 (잠금 조 + 미진행 조 모두 제외)
  const unassignedSelectableNames = useMemo(() => {
    return allCandidatePlayers
      .filter((p) => {
        const norm = normalizeName(p.name);
        return !lockedPlayerNorms.has(norm) && !unlockedAssignedNorms.has(norm);
      })
      .map((p) => p.name);
  }, [allCandidatePlayers, lockedPlayerNorms, unlockedAssignedNorms]);

  // 잠금 조만 제외한 전체 선택 가능 선수
  const allSelectableNames = useMemo(() => {
    return allCandidatePlayers
      .filter((p) => !lockedPlayerNorms.has(normalizeName(p.name)))
      .map((p) => p.name);
  }, [allCandidatePlayers, lockedPlayerNorms]);

  const availableClubs = useMemo(() => {
    const others = [...new Set(allCandidatePlayers.map((p) => p.club || DEFAULT_CLUB_KEY))]
      .filter((c) => c !== DEFAULT_CLUB_KEY)
      .sort((a, b) => a.localeCompare(b, 'ko'));
    return [DEFAULT_CLUB_KEY, ...others];
  }, [allCandidatePlayers]);

  // 모달이 열릴 때 초기 상태 구성
  useEffect(() => {
    if (!visible) return;
    setStep(1);
    setClubFilter('ALL');
    setSearchQuery('');
    setSwapOrigin(null);
    setPreviewGroups([]);

    // 기본 선택 우선순위: 대회 승인자(3명 이상) > 미배정 선수(3명 이상) > 잠금 제외 전체 DB
    let initial = [];
    if (approvedSelectableNames.length >= 3) {
      initial = approvedSelectableNames;
    } else if (unassignedSelectableNames.length >= 3) {
      initial = unassignedSelectableNames;
    } else {
      initial = allSelectableNames;
    }
    setSelectedNames(initial);

    // 기본 조 개수 제안값 (4명 기준)
    const suggestedCount = Math.max(1, Math.round(initial.length / 4) || 1);
    setGroupCountInput(String(suggestedCount));
    setGroupSizeInput('4');
    setApplyMode(
      (sessions || []).some((s) => (s.players || []).length === 0 && (s.matches || []).length === 0)
        ? 'replaceUnlocked'
        : 'append'
    );
  }, [visible]);

  const selectedSet = useMemo(() => new Set(selectedNames), [selectedNames]);

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allCandidatePlayers.filter((p) => {
      if (clubFilter !== 'ALL' && p.club !== clubFilter) return false;
      if (!q) return true;
      const clubLabel = getDisplayClubName(p.club, t).toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        clubLabel.includes(q) ||
        (p.detailRating && p.detailRating.toLowerCase().includes(q))
      );
    });
  }, [allCandidatePlayers, clubFilter, searchQuery, t]);

  const togglePlayer = (name) => {
    if (lockedPlayerNorms.has(normalizeName(name))) return;
    setSelectedNames((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : sortPlayers([...prev, name])
    );
  };

  const toggleFilteredClubSelect = () => {
    const selectableInView = filteredCandidates
      .filter((p) => !lockedPlayerNorms.has(normalizeName(p.name)))
      .map((p) => p.name);
    if (selectableInView.length === 0) return;
    const allChecked = selectableInView.every((n) => selectedSet.has(n));
    if (allChecked) {
      const removeSet = new Set(selectableInView);
      setSelectedNames((prev) => prev.filter((n) => !removeSet.has(n)));
    } else {
      setSelectedNames((prev) => sortPlayers(Array.from(new Set([...prev, ...selectableInView]))));
    }
  };

  // 2단계: 실시간 분할 계획 계산
  const splitPlan = useMemo(() => {
    const rawVal = splitMode === 'byGroupCount' ? groupCountInput : groupSizeInput;
    return calculateGroupSplitPlan(selectedNames.length, splitMode, rawVal, remainderMode, t);
  }, [selectedNames.length, splitMode, groupCountInput, groupSizeInput, remainderMode, t]);

  const hasSizeRemainder = useMemo(() => {
    if (splitMode !== 'byGroupSize') return false;
    const sz = parseInt(groupSizeInput, 10);
    return sz >= 3 && selectedNames.length > sz && selectedNames.length % sz !== 0;
  }, [splitMode, groupSizeInput, selectedNames.length]);

  // 3단계 실행(생성 / 다시 추첨)
  const runAutoGeneration = () => {
    if (!splitPlan.valid) {
      showNotice(t('wizConfigCheckTitle'), splitPlan.error);
      return;
    }
    const selectedRecords = selectedNames.map(
      (name) => playerLookupMap[normalizeName(name)] || normalizePlayerRecord(name)
    );
    const retainedSessions = applyMode === 'append' ? sessions || [] : lockedSessions;
    const existingNames = retainedSessions.map((s) => s.name);
    const startNumber = retainedSessions.length + 1;

    const generated = autoGenerateLeagueGroups(selectedRecords, {
      groupCount: splitPlan.groupCount,
      sizes: splitPlan.sizes,
      useDetailRating: balanceSkill && useDetailRating,
      avoidSameClub,
      balanceSkill,
      balanceFemale,
      namingStyle,
      startNumber,
      existingNames,
      lang
    });

    setPreviewGroups(generated);
    setSwapOrigin(null);
    setStep(3);
  };

  // 3단계: 두 선수 원터치 맞교환
  const handleTapPreviewPlayer = (groupIdx, playerName) => {
    if (!swapOrigin) {
      setSwapOrigin({ groupIdx, playerName });
      return;
    }
    if (swapOrigin.groupIdx === groupIdx && swapOrigin.playerName === playerName) {
      setSwapOrigin(null);
      return;
    }
    if (swapOrigin.groupIdx === groupIdx) {
      setSwapOrigin({ groupIdx, playerName });
      return;
    }

    setPreviewGroups((prev) =>
      prev.map((g, idx) => {
        if (idx === swapOrigin.groupIdx) {
          const replaced = g.players.map((p) => (p === swapOrigin.playerName ? playerName : p));
          return { ...g, players: sortPlayers(replaced) };
        }
        if (idx === groupIdx) {
          const replaced = g.players.map((p) => (p === playerName ? swapOrigin.playerName : p));
          return { ...g, players: sortPlayers(replaced) };
        }
        return g;
      })
    );
    setSwapOrigin(null);
  };

  // 미리보기 전체 통계 계산
  const previewWithStats = useMemo(() => {
    return previewGroups.map((g) => ({
      ...g,
      stats: computeGroupPreviewStats(g.players, playerLookupMap, useDetailRating)
    }));
  }, [previewGroups, playerLookupMap, useDetailRating]);

  const totalPreviewConflicts = useMemo(
    () => previewWithStats.reduce((acc, g) => acc + g.stats.conflictPairCount, 0),
    [previewWithStats]
  );

  // 최종 확정 반영
  const handleConfirmApply = () => {
    if (previewGroups.length === 0) return;
    const baseTs = Date.now();
    const newSessions = previewGroups.map((g, idx) => ({
      id: `auto_${baseTs}_${idx}`,
      name: g.name,
      players: g.players,
      matches: [],
      tieBreakers: {},
      isLocked: false
    }));

    const retained = applyMode === 'append' ? sessions || [] : lockedSessions;
    const finalSessions = [...retained, ...newSessions];
    onApplyGroups(finalSessions, newSessions[0]?.id);
    onClose();
    showNotice(
      t('wizDoneTitle'),
      t('wizDoneMsg', { groups: newSessions.length, players: selectedNames.length })
    );
  };

  if (!visible) return null;

  return (
    <Modal visible={true} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBg}>
        <View style={[styles.modalBox, { maxWidth: 680, width: '95%', maxHeight: '92%', padding: 16 }]}>
          {/* 상단 타이틀 및 단계 표시 */}
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              borderBottomWidth: 1,
              borderColor: '#eee',
              paddingBottom: 10,
              marginBottom: 10
            }}
          >
            <View>
              <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#4A148C' }}>
                {t('wizTitle')}
              </Text>
              <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                {t('wizSubtitle')}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={{ padding: 6 }}>
              <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#888' }}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 3단계 스텝 인디케이터 */}
          <View style={{ flexDirection: 'row', gap: 6, marginBottom: 12 }}>
            {[
              { num: 1, label: t('wizStep1', { count: selectedNames.length }) },
              { num: 2, label: t('wizStep2') },
              { num: 3, label: t('wizStep3') }
            ].map((st) => {
              const active = step === st.num;
              const done = step > st.num;
              return (
                <TouchableOpacity
                  key={st.num}
                  disabled={st.num === 3 && previewGroups.length === 0}
                  onPress={() => {
                    if (st.num < 3 || previewGroups.length > 0) setStep(st.num);
                  }}
                  style={{
                    flex: 1,
                    paddingVertical: 7,
                    paddingHorizontal: 6,
                    borderRadius: 8,
                    backgroundColor: active ? '#6A1B9A' : done ? '#F3E5F5' : '#f5f5f5',
                    borderWidth: 1,
                    borderColor: active ? '#6A1B9A' : done ? '#CE93D8' : '#e0e0e0',
                    alignItems: 'center'
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 11,
                      fontWeight: 'bold',
                      color: active ? '#fff' : done ? '#6A1B9A' : '#777'
                    }}
                  >
                    {st.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* =================================================== */}
          {/* STEP 1: 참가 선수 일괄 선택 */}
          {/* =================================================== */}
          {step === 1 && (
            <View style={{ flex: 1 }}>
              {/* 원터치 선택 버튼 모음 */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                {approvedSelectableNames.length > 0 && (
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#E8F5E9',
                      borderWidth: 1,
                      borderColor: '#81C784',
                      paddingVertical: 6,
                      paddingHorizontal: 10,
                      borderRadius: 16
                    }}
                    onPress={() => setSelectedNames(approvedSelectableNames)}
                  >
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#2E7D32' }}>
                      {t('wizApprovedBtn', { count: approvedSelectableNames.length })}
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={{
                    backgroundColor: '#E8F0FE',
                    borderWidth: 1,
                    borderColor: '#90CAF9',
                    paddingVertical: 6,
                    paddingHorizontal: 10,
                    borderRadius: 16
                  }}
                  onPress={() => setSelectedNames(unassignedSelectableNames)}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>
                    {t('wizUnassignedBtn', { count: unassignedSelectableNames.length })}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={{
                    backgroundColor: '#F3E5F5',
                    borderWidth: 1,
                    borderColor: '#CE93D8',
                    paddingVertical: 6,
                    paddingHorizontal: 10,
                    borderRadius: 16
                  }}
                  onPress={() => setSelectedNames(allSelectableNames)}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#6A1B9A' }}>
                    {t('wizAllDbBtn', { count: allSelectableNames.length })}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={{
                    backgroundColor: '#f5f5f5',
                    borderWidth: 1,
                    borderColor: '#ddd',
                    paddingVertical: 6,
                    paddingHorizontal: 10,
                    borderRadius: 16
                  }}
                  onPress={() => setSelectedNames([])}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#666' }}>{t('wizClearAllBtn')}</Text>
                </TouchableOpacity>
              </View>

              {/* 검색창 + 현재 필터 일괄 토글 */}
              <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
                <TextInput
                  style={{
                    flex: 1,
                    borderWidth: 1,
                    borderColor: '#ddd',
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    fontSize: 13,
                    backgroundColor: '#fff'
                  }}
                  placeholder={t('wizSearchPlaceholder')}
                  placeholderTextColor="#999"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
                <TouchableOpacity
                  style={{
                    backgroundColor: '#eef4fd',
                    borderWidth: 1,
                    borderColor: '#c6dafc',
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    justifyContent: 'center'
                  }}
                  onPress={toggleFilteredClubSelect}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>
                    {t('wizToggleViewBtn')}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* 동호회 필터 탭 */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ maxHeight: 38, marginBottom: 8 }}
                contentContainerStyle={{ alignItems: 'center' }}
              >
                <TouchableOpacity
                  style={[styles.clubTab, { paddingVertical: 5, paddingHorizontal: 12 }, clubFilter === 'ALL' && styles.clubTabActive]}
                  onPress={() => setClubFilter('ALL')}
                >
                  <Text style={[styles.clubTabText, { fontSize: 12 }, clubFilter === 'ALL' && styles.clubTabTextActive]}>
                    {t('all')} ({allCandidatePlayers.length})
                  </Text>
                </TouchableOpacity>
                {availableClubs.map((cKey) => {
                  const cnt = allCandidatePlayers.filter((p) => p.club === cKey).length;
                  const active = clubFilter === cKey;
                  return (
                    <TouchableOpacity
                      key={cKey}
                      style={[styles.clubTab, { paddingVertical: 5, paddingHorizontal: 12 }, active && styles.clubTabActive]}
                      onPress={() => setClubFilter(cKey)}
                    >
                      <Text style={[styles.clubTabText, { fontSize: 12 }, active && styles.clubTabTextActive]}>
                        {getDisplayClubName(cKey, t)} ({cnt})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {lockedPlayerNorms.size > 0 && (
                <Text style={{ fontSize: 11, color: '#8D6E63', marginBottom: 6 }}>
                  {t('wizLockedHint', { count: lockedPlayerNorms.size })}
                </Text>
              )}

              {/* 선수 체크 칩 그리드 */}
              <ScrollView style={{ flex: 1, maxHeight: 320 }} contentContainerStyle={{ paddingBottom: 12 }}>
                {filteredCandidates.length === 0 ? (
                  <Text style={{ textAlign: 'center', color: '#888', paddingVertical: 24, fontSize: 13 }}>
                    {t('wizNoCandidates')}
                  </Text>
                ) : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {filteredCandidates.map((p) => {
                      const norm = normalizeName(p.name);
                      const isInLocked = lockedPlayerNorms.has(norm);
                      const isSelected = selectedSet.has(p.name);
                      const clubLabel =
                        p.club && p.club !== DEFAULT_CLUB_KEY && p.club !== '기본클럽' && p.club !== '기본동호회' ? p.club : '';
                      const effRating = getEffectiveSkillRating(p, true);

                      return (
                        <TouchableOpacity
                          key={`wiz-p-${p.name}`}
                          disabled={isInLocked}
                          onPress={() => togglePlayer(p.name)}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            paddingVertical: 7,
                            paddingHorizontal: 10,
                            borderRadius: 18,
                            borderWidth: 1.5,
                            backgroundColor: isInLocked
                              ? '#f5f5f5'
                              : isSelected
                              ? '#EDE7F6'
                              : '#fff',
                            borderColor: isInLocked
                              ? '#e0e0e0'
                              : isSelected
                              ? '#6A1B9A'
                              : '#d0d7de',
                            opacity: isInLocked ? 0.55 : 1
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: 'bold',
                              color: isInLocked ? '#999' : isSelected ? '#4A148C' : '#333'
                            }}
                          >
                            {isInLocked ? '🔒' : isSelected ? '✓' : '+'} {p.name}
                          </Text>
                          {Boolean(clubLabel) && (
                            <Text style={{ fontSize: 10, color: '#666' }}>({clubLabel})</Text>
                          )}
                          {Boolean(p.detailRating) ? (
                            <View
                              style={{
                                backgroundColor: '#FFF3E0',
                                paddingHorizontal: 4,
                                paddingVertical: 1,
                                borderRadius: 4
                              }}
                            >
                              <Text style={{ fontSize: 10, fontWeight: 'bold', color: '#E65100' }}>
                                {p.detailRating}
                              </Text>
                            </View>
                          ) : effRating < 9000 ? (
                            <Text style={{ fontSize: 10, color: '#888' }}>{effRating}</Text>
                          ) : null}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </ScrollView>

              {/* 하단 네비게이션 */}
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <TouchableOpacity
                  style={[styles.genBtn, { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12 }]}
                  onPress={onClose}
                >
                  <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.genBtn,
                    {
                      flex: 2,
                      backgroundColor: selectedNames.length >= 3 ? '#6A1B9A' : '#bbb',
                      paddingVertical: 12
                    }
                  ]}
                  onPress={() => {
                    if (selectedNames.length < 3) {
                      showNotice(t('wizCountCheckTitle'), t('wizErrMinPlayers'));
                      return;
                    }
                    const suggested = Math.max(1, Math.round(selectedNames.length / 4));
                    if (!groupCountInput || parseInt(groupCountInput, 10) > Math.floor(selectedNames.length / 3)) {
                      setGroupCountInput(String(Math.min(suggested, Math.floor(selectedNames.length / 3))));
                    }
                    setStep(2);
                  }}
                >
                  <Text style={[styles.genBtnText, { fontSize: 14 }]}>
                    {t('wizNextStep2Btn', { count: selectedNames.length })}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* =================================================== */}
          {/* STEP 2: 조 분할 방식 및 배정 옵션 설정 */}
          {/* =================================================== */}
          {step === 2 && (
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* 선택 인원 요약 배지 */}
              <View
                style={{
                  backgroundColor: '#F3E5F5',
                  padding: 10,
                  borderRadius: 8,
                  marginBottom: 14,
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#4A148C' }}>
                  {t('wizSelectedSummary', { count: selectedNames.length })}
                </Text>
                <TouchableOpacity onPress={() => setStep(1)}>
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>
                    {t('wizReselectBtn')}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* 1. 분할 기준 선택 */}
              <Text style={styles.fieldLabel}>{t('wizSplitSecTitle')}</Text>
              <View style={styles.radioGroup}>
                <TouchableOpacity
                  style={[styles.radioBtn, splitMode === 'byGroupSize' && styles.radioBtnActive]}
                  onPress={() => setSplitMode('byGroupSize')}
                >
                  <Text style={[styles.radioText, splitMode === 'byGroupSize' && styles.radioTextActive]}>
                    {t('wizBySizeLabel')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.radioBtn, splitMode === 'byGroupCount' && styles.radioBtnActive]}
                  onPress={() => setSplitMode('byGroupCount')}
                >
                  <Text style={[styles.radioText, splitMode === 'byGroupCount' && styles.radioTextActive]}>
                    {t('wizByCountLabel')}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* 2. 수치 입력 + 원터치 프리셋 */}
              {splitMode === 'byGroupSize' ? (
                <View style={{ marginBottom: 12 }}>
                  <View style={styles.inputRowBox}>
                    <Text style={{ flex: 1, alignSelf: 'center', fontSize: 14, fontWeight: '600' }}>
                      {t('wizPerGroupInputLabel')}
                    </Text>
                    <TextInput
                      style={[styles.input, { flex: 0.4, textAlign: 'center', backgroundColor: '#fff' }]}
                      keyboardType="numeric"
                      maxLength={2}
                      value={groupSizeInput}
                      onChangeText={(v) => setGroupSizeInput(v.replace(/[^0-9]/g, ''))}
                    />
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                    {['3', '4', '5', '6', '7', '8'].map((sz) => (
                      <TouchableOpacity
                        key={sz}
                        style={[
                          styles.smallTag,
                          groupSizeInput === sz && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }
                        ]}
                        onPress={() => setGroupSizeInput(sz)}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: 'bold',
                            color: groupSizeInput === sz ? '#fff' : '#333'
                          }}
                        >
                          {t('wizPerGroupPreset', { size: sz })}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {hasSizeRemainder && (
                    <View style={{ backgroundColor: '#f8f9fa', padding: 10, borderRadius: 8, borderWidth: 1, borderColor: '#e0e0e0' }}>
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#444', marginBottom: 6 }}>
                        {t('wizRemainderTitle', { total: selectedNames.length, size: groupSizeInput })}
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <TouchableOpacity
                          style={[
                            styles.radioBtn,
                            { marginHorizontal: 0, paddingVertical: 8 },
                            remainderMode === 'expand' && styles.radioBtnActive
                          ]}
                          onPress={() => setRemainderMode('expand')}
                        >
                          <Text
                            style={[
                              styles.radioText,
                              { fontSize: 12 },
                              remainderMode === 'expand' && styles.radioTextActive
                            ]}
                          >
                            {t('wizRemainderExpand')}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.radioBtn,
                            { marginHorizontal: 0, paddingVertical: 8 },
                            remainderMode === 'newGroup' && styles.radioBtnActive
                          ]}
                          onPress={() => setRemainderMode('newGroup')}
                        >
                          <Text
                            style={[
                              styles.radioText,
                              { fontSize: 12 },
                              remainderMode === 'newGroup' && styles.radioTextActive
                            ]}
                          >
                            {t('wizRemainderNewGroup')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              ) : (
                <View style={{ marginBottom: 12 }}>
                  <View style={styles.inputRowBox}>
                    <Text style={{ flex: 1, alignSelf: 'center', fontSize: 14, fontWeight: '600' }}>
                      {t('wizGroupCountInputLabel', { max: Math.max(1, Math.floor(selectedNames.length / 3)) })}
                    </Text>
                    <TextInput
                      style={[styles.input, { flex: 0.4, textAlign: 'center', backgroundColor: '#fff' }]}
                      keyboardType="numeric"
                      maxLength={2}
                      value={groupCountInput}
                      onChangeText={(v) => setGroupCountInput(v.replace(/[^0-9]/g, ''))}
                    />
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {['2', '3', '4', '6', '8', '10', '12', '16'].map((cnt) => (
                      <TouchableOpacity
                        key={cnt}
                        style={[
                          styles.smallTag,
                          groupCountInput === cnt && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }
                        ]}
                        onPress={() => setGroupCountInput(cnt)}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: 'bold',
                            color: groupCountInput === cnt ? '#fff' : '#333'
                          }}
                        >
                          {t('wizGroupCountPreset', { count: cnt })}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* 실시간 분할 결과 미리 안내 */}
              <View
                style={{
                  backgroundColor: splitPlan.valid ? '#EAF3DE' : '#FDECEA',
                  borderWidth: 1,
                  borderColor: splitPlan.valid ? '#81C784' : '#F5C2C7',
                  borderRadius: 8,
                  padding: 10,
                  marginBottom: 14
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: 'bold',
                    color: splitPlan.valid ? '#2E7D32' : '#D93025',
                    textAlign: 'center'
                  }}
                >
                  {splitPlan.valid ? `✅ ${splitPlan.summaryText}` : `⚠️ ${splitPlan.error}`}
                </Text>
              </View>

              {/* 3. 편성 알고리즘 옵션 */}
              <Text style={styles.fieldLabel}>{t('wizOptionsSecTitle')}</Text>
              <View style={{ gap: 8, marginBottom: 14 }}>
                <TouchableOpacity
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: 11,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: balanceSkill ? '#1A73E8' : '#ddd',
                    backgroundColor: balanceSkill ? '#eef4fd' : '#fff'
                  }}
                  onPress={() => setBalanceSkill((v) => !v)}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#222' }}>
                      {t('wizBalanceTitle')}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                      {t('wizBalanceDesc')}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 13, fontWeight: 'bold', color: balanceSkill ? '#1A73E8' : '#999' }}>
                    {balanceSkill ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>

                {balanceSkill && (
                  <TouchableOpacity
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: 11,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: useDetailRating ? '#FB8C00' : '#ddd',
                      backgroundColor: useDetailRating ? '#FFF8E1' : '#fff'
                    }}
                    onPress={() => setUseDetailRating((v) => !v)}
                  >
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#E65100' }}>
                        {t('wizDetailTitle')}
                      </Text>
                      <Text style={{ fontSize: 11, color: '#795548', marginTop: 2 }}>
                        {t('wizDetailDesc')}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: useDetailRating ? '#E65100' : '#999' }}>
                      {useDetailRating ? 'ON' : 'OFF'}
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: 11,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: avoidSameClub ? '#34A853' : '#ddd',
                    backgroundColor: avoidSameClub ? '#EAF3DE' : '#fff'
                  }}
                  onPress={() => setAvoidSameClub((v) => !v)}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#2E7D32' }}>
                      {t('wizClubTitle')}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#555', marginTop: 2 }}>
                      {t('wizClubDesc')}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 13, fontWeight: 'bold', color: avoidSameClub ? '#2E7D32' : '#999' }}>
                    {avoidSameClub ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: 11,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: balanceFemale ? '#EC4899' : '#ddd',
                    backgroundColor: balanceFemale ? '#FDF2F8' : '#fff'
                  }}
                  onPress={() => setBalanceFemale((v) => !v)}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#BE185D' }}>
                      {t('wizFemaleTitle')}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#555', marginTop: 2 }}>
                      {t('wizFemaleDesc')}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 13, fontWeight: 'bold', color: balanceFemale ? '#BE185D' : '#999' }}>
                    {balanceFemale ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* 4. 조 이름 형식 및 반영 방식 */}
              <Text style={styles.fieldLabel}>{t('wizNamingSecTitle')}</Text>
              <View style={[styles.radioGroup, { marginBottom: 10 }]}>
                <TouchableOpacity
                  style={[styles.radioBtn, { paddingVertical: 9 }, namingStyle === 'number' && styles.radioBtnActive]}
                  onPress={() => setNamingStyle('number')}
                >
                  <Text style={[styles.radioText, { fontSize: 12 }, namingStyle === 'number' && styles.radioTextActive]}>
                    {t('wizNamingNum')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.radioBtn, { paddingVertical: 9 }, namingStyle === 'alpha' && styles.radioBtnActive]}
                  onPress={() => setNamingStyle('alpha')}
                >
                  <Text style={[styles.radioText, { fontSize: 12 }, namingStyle === 'alpha' && styles.radioTextActive]}>
                    {t('wizNamingAlpha')}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={[styles.radioGroup, { marginBottom: 14 }]}>
                <TouchableOpacity
                  style={[styles.radioBtn, { paddingVertical: 9 }, applyMode === 'replaceUnlocked' && styles.radioBtnActive]}
                  onPress={() => setApplyMode('replaceUnlocked')}
                >
                  <Text style={[styles.radioText, { fontSize: 12 }, applyMode === 'replaceUnlocked' && styles.radioTextActive]}>
                    {t('wizApplyReplace')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.radioBtn, { paddingVertical: 9 }, applyMode === 'append' && styles.radioBtnActive]}
                  onPress={() => setApplyMode('append')}
                >
                  <Text style={[styles.radioText, { fontSize: 12 }, applyMode === 'append' && styles.radioTextActive]}>
                    {t('wizApplyAppend')}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* 하단 버튼 */}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  style={[styles.genBtn, { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12 }]}
                  onPress={() => setStep(1)}
                >
                  <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>{t('wizPrevBtn')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.genBtn,
                    { flex: 2, backgroundColor: splitPlan.valid ? '#6A1B9A' : '#bbb', paddingVertical: 12 }
                  ]}
                  onPress={runAutoGeneration}
                >
                  <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('wizPreviewBtn')}</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          )}

          {/* =================================================== */}
          {/* STEP 3: 미리보기 · 다시 추첨 · 원터치 맞교환 · 확정 */}
          {/* =================================================== */}
          {step === 3 && (
            <View style={{ flex: 1 }}>
              {/* 상단 결과 요약 + 다시 추첨 버튼 */}
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  backgroundColor: '#f8f9fa',
                  padding: 10,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: '#e0e0e0',
                  marginBottom: 8
                }}
              >
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#222' }}>
                    {t('wizPreviewSummary', { groups: previewGroups.length, players: selectedNames.length })}
                  </Text>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: 'bold',
                      color: totalPreviewConflicts === 0 ? '#2E7D32' : '#E65100',
                      marginTop: 2
                    }}
                  >
                    {totalPreviewConflicts === 0
                      ? t('wizNoConflicts')
                      : t('wizHasConflicts', { count: totalPreviewConflicts })}
                  </Text>
                </View>
                <TouchableOpacity
                  style={{
                    backgroundColor: '#6A1B9A',
                    paddingVertical: 8,
                    paddingHorizontal: 12,
                    borderRadius: 8
                  }}
                  onPress={runAutoGeneration}
                >
                  <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>{t('wizRedrawBtn')}</Text>
                </TouchableOpacity>
              </View>

              <Text style={{ fontSize: 11, color: '#666', marginBottom: 8 }}>
                {swapOrigin
                  ? t('wizSwapSelectedHint', {
                      group: previewGroups[swapOrigin.groupIdx]?.name || '',
                      player: swapOrigin.playerName
                    })
                  : t('wizSwapDefaultHint')}
              </Text>

              {/* 조별 미리보기 카드 목록 */}
              <ScrollView style={{ flex: 1, maxHeight: 350 }} contentContainerStyle={{ paddingBottom: 10 }}>
                {previewWithStats.map((g, gIdx) => (
                  <View
                    key={g.tempId}
                    style={{
                      backgroundColor: '#fff',
                      borderWidth: 1,
                      borderColor: g.stats.conflictPairCount > 0 ? '#FFB74D' : '#d2e3fc',
                      borderRadius: 10,
                      padding: 10,
                      marginBottom: 8
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 6,
                        marginBottom: 8
                      }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#1A73E8' }}>
                        📌 {g.name} ({t('personUnit', { count: g.players.length })})
                      </Text>

                      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        {(g.stats.femaleCount || 0) > 0 && (
                          <View
                            style={{
                              backgroundColor: '#FCE7F3',
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 10,
                              borderWidth: 1,
                              borderColor: '#FBCFE8'
                            }}
                          >
                            <Text style={{ fontSize: 10, fontWeight: 'bold', color: '#BE185D' }}>
                              {t('wizFemaleBadge', { count: g.stats.femaleCount })}
                            </Text>
                          </View>
                        )}
                        {g.stats.avgRating !== null && (
                          <View
                            style={{
                              backgroundColor: '#FFF8E1',
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 10,
                              borderWidth: 1,
                              borderColor: '#FFE082'
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#E65100' }}>
                              {t('wizAvgRating', { avg: g.stats.avgRating })}
                            </Text>
                          </View>
                        )}
                        {g.stats.clubConflicts.length > 0 ? (
                          <View
                            style={{
                              backgroundColor: '#FBE9E7',
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 10,
                              borderWidth: 1,
                              borderColor: '#FFAB91'
                            }}
                          >
                            <Text style={{ fontSize: 10, fontWeight: 'bold', color: '#D84315' }}>
                              {t('wizConflictBadge', { list: g.stats.clubConflicts.map((c) => `${c.club}(${c.count})`).join(', ') })}
                            </Text>
                          </View>
                        ) : (
                          <View
                            style={{
                              backgroundColor: '#EAF3DE',
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 10
                            }}
                          >
                            <Text style={{ fontSize: 10, fontWeight: 'bold', color: '#2E7D32' }}>
                              {t('wizClubOkBadge')}
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>

                    {/* 조 내 선수 칩 목록 */}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {g.players.map((pName) => {
                        const rec = playerLookupMap[normalizeName(pName)] || normalizePlayerRecord(pName);
                        const isPicked =
                          swapOrigin &&
                          swapOrigin.groupIdx === gIdx &&
                          swapOrigin.playerName === pName;
                        const clubLabel =
                          rec.club && rec.club !== DEFAULT_CLUB_KEY && rec.club !== '기본클럽' && rec.club !== '기본동호회' ? rec.club : '';
                        const eff = getEffectiveSkillRating(rec, useDetailRating);

                        return (
                          <TouchableOpacity
                            key={`${g.tempId}-${pName}`}
                            onPress={() => handleTapPreviewPlayer(gIdx, pName)}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 4,
                              paddingVertical: 6,
                              paddingHorizontal: 9,
                              borderRadius: 14,
                              borderWidth: isPicked ? 2 : 1,
                              backgroundColor: isPicked ? '#FFF3E0' : '#f4f7fb',
                              borderColor: isPicked ? '#FB8C00' : '#cfe0f5'
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                fontWeight: 'bold',
                                color: isPicked ? '#E65100' : '#222'
                              }}
                            >
                              {isPicked ? '🔄 ' : ''}
                              {pName}
                            </Text>
                            {Boolean(clubLabel) && (
                              <Text style={{ fontSize: 10, color: '#555' }}>[{clubLabel}]</Text>
                            )}
                            {eff < 9000 && (
                              <Text style={{ fontSize: 10, color: '#888' }}>({eff})</Text>
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                ))}
              </ScrollView>

              {/* 하단 확정 버튼 */}
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <TouchableOpacity
                  style={[styles.genBtn, { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12 }]}
                  onPress={() => setStep(2)}
                >
                  <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>{t('wizBackToConfigBtn')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.genBtn, { flex: 2, backgroundColor: '#34A853', paddingVertical: 12 }]}
                  onPress={handleConfirmApply}
                >
                  <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('wizConfirmApplyBtn')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

export function LeagueScreen({ setScreen, onBack, goBack, initialFocus = null }) {
  const handleBack = onBack || goBack || (() => setScreen?.('Home'));
  const { t } = useContext(TranslationContext);
  const {
    isAdmin,
    isScorer,
    isPlayerScorer,
    playerScorer,
    canScore,
    canScoreMatch,
    isTournamentClosed,
    allowLeagueSelfScore,
    selfScoreLockMinutes,
    activeTourneyId
  } = useContext(AuthContext);
  const isClosed = Boolean(isTournamentClosed);
  const canEditLeague = isAdmin && !isClosed;
  const {
    activeTournament,
    indDivisionId = null,
    indDivisionName = '',
    divisionThemeColor = null,
    playMenuCollapsed = false,
    togglePlayMenuCollapsed = null,
    globalPlayers,
    showSaveToast,
    leagueSessions: sessions,
    updateLeagueSessions: setSessions,
    updateLeagueMatchScore,
    toggleLeagueMatchLock,
    batchLeagueGroupLock,
    rankingSystem,
    updateRankingSystem: setRankingSystem,
    savedTemplates,
    updateSavedTemplates: setSavedTemplates,
    toggleSelfScorePermission,
    updateSelfScoreLockMinutes,
    syncStatus,
    refreshActiveTournament = null,
    refreshDivisionDoc = null,
    tableLookupMap = {},
    tableBoardHasTwoFloors = false
  } = useContext(TournamentContext);

  const lockMinutes = selfScoreLockMinutes !== undefined ? Number(selfScoreLockMinutes) : 5;
  const [nowMs, setNowMs] = useState(() => getServerNowMs());
  useEffect(() => {
    if (isClosed || lockMinutes <= 0) return;
    const timer = setInterval(() => setNowMs(getServerNowMs()), 10000);
    return () => clearInterval(timer);
  }, [isClosed, lockMinutes]);

  const cycleAutoLockMinutes = () => {
    if (!canEditLeague || !updateSelfScoreLockMinutes) return;
    const seq = [5, 10, 0, 3];
    const idx = seq.indexOf(lockMinutes);
    const nextVal = seq[(idx + 1) % seq.length];
    updateSelfScoreLockMinutes(nextVal);
  };

  const [activeSessionId, setActiveSessionId] = useState(sessions[0]?.id || null);
  const [viewMode, setViewMode] = useState('auto'); // 'auto' | 'setup' | 'board'
  const [clubFilter, setClubFilter] = useState(null);

  const [scoreSort, setScoreSort] = useState('default');
  const [onlyMyMatches, setOnlyMyMatches] = useState(false);
  const [isColorMode, setIsColorMode] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('');
  const [isAddSessionModal, setIsAddSessionModal] = useState(false);
  const [isRenameSessionModal, setIsRenameSessionModal] = useState(false);
  const [renameSessionInput, setRenameSessionInput] = useState('');
  const [isAutoWizardVisible, setIsAutoWizardVisible] = useState(false);

  const [isSummaryModal, setIsSummaryModal] = useState(false);
  const [isLeagueSaveModal, setIsLeagueSaveModal] = useState(false);
  const [mountPrintableScorecards, setMountPrintableScorecards] = useState(false);
  const [isTieBreakerModal, setIsTieBreakerModal] = useState(false);

  const gridCaptureRef = useRef();
  const standingsCaptureRef = useRef();
  const printableScorecardsRef = useRef();
  const summaryCaptureRef = useRef();
  const individualScorecardRefs = useRef({});

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  // 선수 간편인증 시 본인이 소속된 조 탭으로 자동 이동
  useEffect(() => {
    if (!isPlayerScorer || !playerScorer?.name || sessions.length === 0) return;
    const myNorm = normalizeName(playerScorer.name);
    const mySession = sessions.find((s) => (s.players || []).some((p) => normalizeName(p) === myNorm));
    if (mySession) {
      setActiveSessionId(mySession.id);
    }
  }, [isPlayerScorer, playerScorer?.name]);

  // 참가자 '내 경기 홈'에서 특정 예선 조 클릭 시 해당 조·내 경기만 필터로 즉시 이동
  useEffect(() => {
    if (!initialFocus?.ts || initialFocus.stage !== 'league') return;
    if (initialFocus.groupId && sessions.some((s) => s.id === initialFocus.groupId)) {
      setActiveSessionId(initialFocus.groupId);
      setViewMode('board');
    }
    if (initialFocus.onlyMyMatches && isPlayerScorer) {
      setOnlyMyMatches(true);
    }
  }, [initialFocus?.ts, initialFocus?.stage, initialFocus?.groupId, initialFocus?.onlyMyMatches, sessions, isPlayerScorer]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const leaguePlayers = activeSession?.players || [];
  const matches = activeSession?.matches || [];
  const tieBreakers = activeSession?.tieBreakers || {};
  const isBracketLocked = matches.length > 0;

  const leagueTourneyTitle = (activeTournament?.name || activeTournament?.title || '').trim();
  const leagueEventLabel = indDivisionName
    ? `${indDivisionName} · 예선 리그`
    : '예선 리그';
  const leagueGroupLabel = (activeSession?.name || '').trim();
  const leagueFullContextLabel = [leagueTourneyTitle, leagueEventLabel, leagueGroupLabel]
    .filter(Boolean)
    .join(' · ');
  const sanitizeLeagueFilePart = (s) =>
    String(s || '')
      .replace(/[\\\/:*?"<>|\s]+/g, '_')
      .replace(/^_+|_+$/g, '');

  const effectiveView = useMemo(() => {
    if (!canEditLeague) return 'board';
    if (viewMode === 'setup') return 'setup';
    if (viewMode === 'board') return 'board';
    return matches.length > 0 ? 'board' : 'setup';
  }, [canEditLeague, viewMode, matches.length]);

  const clubs = useMemo(() => {
    const others = [...new Set(globalPlayers.map((p) => p.club || DEFAULT_CLUB_KEY))]
      .filter((c) => c !== DEFAULT_CLUB_KEY)
      .sort((a, b) => a.localeCompare(b, 'ko'));
    return [DEFAULT_CLUB_KEY, ...others];
  }, [globalPlayers]);

  const availablePlayers = useMemo(() => {
    const allAssignedNormals = sessions.flatMap((s) => s.players || []).map(normalizeName);
    const filteredObjs = globalPlayers
      .filter((p) => !allAssignedNormals.includes(normalizeName(p.name)))
      .filter((p) => !clubFilter || p.club === clubFilter);
    return sortPlayers(filteredObjs).map((p) => p.name);
  }, [globalPlayers, sessions, clubFilter]);

  const addPlayer = (name) => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const updated = sessions.map((s) => {
      if (s.id !== activeSession.id) return s;
      if (s.players.includes(name)) return s;
      const newPlayers = [...s.players, name];
      const sorted = sortPlayers(
        newPlayers.map((n) => globalPlayers.find((p) => p.name === n) || { name: n, club: DEFAULT_CLUB_KEY })
      ).map((p) => p.name);
      return { ...s, players: sorted };
    });
    setSessions(updated);
  };

  const removePlayer = (name) => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const updated = sessions.map((s) => {
      if (s.id === activeSession.id) {
        return { ...s, players: s.players.filter((p) => p !== name), matches: [] };
      }
      return s;
    });
    setSessions(updated);
  };

  const addNewSession = () => {
    if (!isAdmin) return;
    const sName = sessionNameInput.trim() || t('bracketOvGroupFallback', { num: sessions.length + 1 });
    const newS = { id: Date.now().toString(), name: sName, players: [], matches: [], tieBreakers: {}, isLocked: false };
    const updated = [...sessions, newS];
    setSessions(updated);
    setActiveSessionId(newS.id);
    setViewMode('setup');
    setIsAddSessionModal(false);
    setSessionNameInput('');
  };

  const openRenameSessionModal = () => {
    if (!canEditLeague || !activeSession) return;
    setRenameSessionInput(activeSession.name || '');
    setIsRenameSessionModal(true);
  };

  // 조 이름 수정 (경기 진행 중에도 점수·대진표 유지한 채 안전하게 이름만 변경 + group_assignments 동기화)
  const handleRenameActiveSession = async () => {
    if (!canEditLeague || !activeSession) return;
    const trimmed = renameSessionInput.trim();
    if (!trimmed) {
      showNotice(t('notice'), t('enterName'));
      return;
    }
    const oldName = String(activeSession.name || '').trim();
    if (trimmed === oldName) {
      setIsRenameSessionModal(false);
      return;
    }
    const isDup = sessions.some(
      (s) => s.id !== activeSession.id && String(s.name || '').trim() === trimmed
    );
    if (isDup) {
      showNotice(t('notice'), t('renameGroupDupMsg'));
      return;
    }

    const updated = sessions.map((s) =>
      s.id === activeSession.id ? { ...s, name: trimmed } : s
    );
    setSessions(updated);
    setIsRenameSessionModal(false);

    // 오픈·다중부서 개인전인 경우 group_assignments 문서의 조 이름도 함께 동기화
    if (activeTourneyId && indDivisionId) {
      try {
        const assignRef = doc(db, 'tournaments', activeTourneyId, 'group_assignments', indDivisionId);
        const snap = await getDoc(assignRef);
        if (snap.exists()) {
          const data = snap.data();
          if (Array.isArray(data?.groups) && data.groups.some((g) => g.groupId === activeSession.id)) {
            const nextGroups = data.groups.map((g) =>
              g.groupId === activeSession.id ? { ...g, groupName: trimmed } : g
            );
            await setDoc(
              assignRef,
              { groups: nextGroups, updatedAt: serverTimestamp() },
              { merge: true }
            );
          }
        }
      } catch (e) {
        // group_assignments 동기화 실패 시에도 leagueSessions 변경은 유지
      }
    }

    if (typeof showSaveToast === 'function') {
      showSaveToast(t('renameGroupSuccessMsg', { name: trimmed }));
    } else {
      showNotice(t('editDoneTitle'), t('renameGroupSuccessMsg', { name: trimmed }));
    }
  };

  const renderRenameSessionModal = () =>
    canEditLeague &&
    isRenameSessionModal && (
      <Modal
        visible={true}
        transparent
        animationType="fade"
        onRequestClose={() => setIsRenameSessionModal(false)}
      >
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 24 }]}>
            <Text style={styles.sectionTitle}>{t('renameGroupModalTitle')}</Text>
            <Text style={{ fontSize: 12, color: '#64748B', lineHeight: 18, marginBottom: 14 }}>
              {t('renameGroupModalDesc')}
            </Text>
            <TextInput
              style={[styles.input, { flex: 0, width: '100%', marginBottom: 18 }]}
              placeholder={t('renameGroupPlaceholder')}
              placeholderTextColor="#999"
              value={renameSessionInput}
              onChangeText={setRenameSessionInput}
              maxLength={20}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleRenameActiveSession}
            />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: '#E2E8F0', padding: 12, borderRadius: 8, flex: 1 }]}
                onPress={() => setIsRenameSessionModal(false)}
              >
                <Text style={{ fontWeight: 'bold', color: '#334155' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: '#2563EB', padding: 12, borderRadius: 8, flex: 1 }]}
                onPress={handleRenameActiveSession}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('saveChanges')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    );

  const deleteActiveSession = () => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    if (sessions.length <= 1) {
      showNotice(t('error'), t('minOneGroupErr'));
      return;
    }
    if (Platform.OS === 'web') {
      if (window.confirm(t('deleteGroupConfirm', { name: activeSession.name }))) {
        const updated = sessions.filter((s) => s.id !== activeSession.id);
        setSessions(updated);
        setActiveSessionId(updated[0].id);
      }
    } else {
      Alert.alert(t('delGroup'), t('deleteGroupConfirm', { name: activeSession.name }), [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('delete'),
          style: 'destructive',
          onPress: () => {
            const updated = sessions.filter((s) => s.id !== activeSession.id);
            setSessions(updated);
            setActiveSessionId(updated[0].id);
          }
        }
      ]);
    }
  };

  const createMatches = () => {
    if (!isAdmin || !activeSession || isBracketLocked) return;
    let n = leaguePlayers.length;
    let playersList = [...leaguePlayers];
    if (n % 2 !== 0) {
      playersList.push('DUMMY');
      n += 1;
    }
    let rounds = [];
    let fixed = playersList[0];
    let rotating = playersList.slice(1);
    for (let r = 0; r < n - 1; r++) {
      let roundMatches = [];
      if (fixed !== 'DUMMY' && rotating[rotating.length - 1] !== 'DUMMY') {
        roundMatches.push({ p1: fixed, p2: rotating[rotating.length - 1] });
      }
      for (let i = 0; i < (n - 2) / 2; i++) {
        let p1 = rotating[i];
        let p2 = rotating[rotating.length - 2 - i];
        if (p1 !== 'DUMMY' && p2 !== 'DUMMY') roundMatches.push({ p1, p2 });
      }
      rounds.push(roundMatches);
      rotating.unshift(rotating.pop());
    }
    let tempMatches = rounds.flat();
    let finalMatches = [];
    let lastMatchPlayers = [];
    while (tempMatches.length > 0) {
      let foundIndex = tempMatches.findIndex(
        (m) => !lastMatchPlayers.includes(m.p1) && !lastMatchPlayers.includes(m.p2)
      );
      let match = foundIndex !== -1 ? tempMatches.splice(foundIndex, 1)[0] : tempMatches.splice(0, 1)[0];
      finalMatches.push(match);
      lastMatchPlayers = [match.p1, match.p2];
    }
    let refCounts = {};
    leaguePlayers.forEach((p) => (refCounts[p] = 0));
    const baseTime = Date.now();
    let scheduleWithRefs = finalMatches.map((match, idx) => {
      let possibleRefs = leaguePlayers.filter((p) => p !== match.p1 && p !== match.p2);
      possibleRefs = shuffleArray(possibleRefs);
      possibleRefs.sort((a, b) => refCounts[a] - refCounts[b]);
      const bestRef = possibleRefs[0];
      refCounts[bestRef] += 1;
      return { id: `LM-${baseTime}-${idx}`, orgIdx: idx, ...match, referee: bestRef, s1: '', s2: '', completed: false };
    });

    const updated = sessions.map((s) =>
      s.id === activeSession.id ? { ...s, matches: scheduleWithRefs, tieBreakers: {}, isLocked: true } : s
    );
    setSessions(updated);
    setViewMode('board');
  };

  const generateSchedule = () => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    if (leaguePlayers.length < 3) {
      showNotice(t('notice'), t('minPlayersReq'));
      return;
    }
    if (leaguePlayers.length > 20) {
      showNotice(t('error'), t('leagueMaxError'));
      return;
    }
    createMatches();
  };

  // 조 초기화 (초기화 시에만 기존 대진표·잠금 해제)
  const resetMatches = () => {
    if (!isAdmin || !activeSession) return;
    const doReset = () => {
      setSessions(
        sessions.map((s) =>
          s.id === activeSession.id ? { ...s, players: [], matches: [], tieBreakers: {}, isLocked: false } : s
        )
      );
      setViewMode('setup');
    };
    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        doReset();
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('apply'), style: 'destructive', onPress: doReset }
      ]);
    }
  };

  const matchMap = useMemo(() => {
    const map = {};
    matches.forEach((m) => {
      map[getMatchKey(m.p1, m.p2)] = m;
    });
    return map;
  }, [matches]);

  const standings = useMemo(
    () => calculateStandingsData(leaguePlayers, matches, rankingSystem, matchMap, tieBreakers),
    [leaguePlayers, matches, rankingSystem, matchMap, tieBreakers]
  );

  const hasTies = useMemo(
    () => standings.some((s, i, arr) => i > 0 && s.rank === arr[i - 1].rank),
    [standings]
  );

  // 경기 점수 원자적 업데이트 (개별 경기 권한 + 하이브리드 잠금 검증)
  const handleScoreChange = useCallback(
    (mId, s1, s2, opts = {}) => {
      if (isClosed || !activeSession) return;
      const targetMatch = (activeSession.matches || []).find((m) => m.id === mId);
      if (!targetMatch) return;
      const now = Date.now();
      if (!canScoreMatch(targetMatch, 'league', now)) {
        const ls = getMatchScoreLockState(targetMatch, lockMinutes, now);
        if (ls.isLocked) {
          showNotice(
            t('matchScoreLockedTitle'),
            ls.reason === 'manual'
              ? t('matchScoreLockedManualAlert')
              : t('matchScoreLockedAlert', { mins: lockMinutes })
          );
        }
        return;
      }
      if (typeof updateLeagueMatchScore === 'function') {
        updateLeagueMatchScore(activeSession.id, mId, s1, s2, opts);
      }
    },
    [isClosed, activeSession, canScoreMatch, lockMinutes, updateLeagueMatchScore, t]
  );

  // 운영자 개별 경기 수동 잠금 / 잠금 해제
  const handleToggleMatchLock = useCallback(
    (mId, nextLocked) => {
      if (!canEditLeague || !activeSession || typeof toggleLeagueMatchLock !== 'function') return;
      toggleLeagueMatchLock(activeSession.id, mId, nextLocked);
    },
    [canEditLeague, activeSession, toggleLeagueMatchLock]
  );

  const updateTieBreaker = (playerName, priorityValue) => {
    if (!canEditLeague || !activeSession) return;
    const updated = sessions.map((s) => {
      if (s.id === activeSession.id) {
        return { ...s, tieBreakers: { ...s.tieBreakers, [playerName]: parseInt(priorityValue, 10) || 0 } };
      }
      return s;
    });
    setSessions(updated);
  };

  const allSortedMatches = useMemo(() => {
    let list = [...matches];
    if (scoreSort === 'name') {
      list.sort((a, b) => a.p1.localeCompare(b.p1));
    } else if (scoreSort === 'class') {
      list.sort((a, b) => extractNumber(a.p1) - extractNumber(b.p1));
    } else {
      list.sort((a, b) => (a.orgIdx ?? 0) - (b.orgIdx ?? 0));
    }
    return list;
  }, [matches, scoreSort]);

  const displayedMatches = useMemo(() => {
    const base =
      isPlayerScorer && onlyMyMatches && playerScorer?.name
        ? allSortedMatches.filter((m) => isPlayerInMatch(m, playerScorer.name))
        : allSortedMatches;
    const focusedMatchId = initialFocus?.stage === 'league' ? initialFocus?.matchId : null;
    // v15.0 포커스된 내 경기 최상단 -> 미완료 경기(진행 순서) -> 완료 경기는 맨 아래(뒤)로 자동 이동
    return [...base].sort((a, b) => {
      if (focusedMatchId) {
        const aF = a.id === focusedMatchId ? 0 : 1;
        const bF = b.id === focusedMatchId ? 0 : 1;
        if (aF !== bF) return aF - bF;
      }
      const aDone = isLeagueMatchCompleted(a) || a.isVoid ? 1 : 0;
      const bDone = isLeagueMatchCompleted(b) || b.isVoid ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      return 0;
    });
  }, [allSortedMatches, isPlayerScorer, onlyMyMatches, playerScorer?.name, initialFocus?.stage, initialFocus?.matchId]);

  const playerIndexMap = useMemo(() => {
    const map = {};
    leaguePlayers.forEach((p, idx) => (map[p] = idx + 1));
    return map;
  }, [leaguePlayers]);

  const matchSequenceText = useMemo(() => {
    return [...matches]
      .sort((a, b) => (a.orgIdx ?? 0) - (b.orgIdx ?? 0))
      .map((m) => `${playerIndexMap[m.p1]}-${playerIndexMap[m.p2]}`)
      .join(', ');
  }, [matches, playerIndexMap]);

  const captureAndSaveImage = async (targetRef, customPrefix = '리그전') => {
    try {
      if (!targetRef?.current) {
        showNotice(t('error'), t('captureNotReady'));
        return;
      }
      Keyboard.dismiss();
      const localUri = await captureViewToImage(targetRef, { format: 'png', quality: 0.85 });

      if (Platform.OS === 'web') {
        const fileParts = [
          sanitizeLeagueFilePart(leagueTourneyTitle),
          sanitizeLeagueFilePart(indDivisionName),
          sanitizeLeagueFilePart(leagueGroupLabel || '결과'),
          sanitizeLeagueFilePart(customPrefix)
        ].filter(Boolean);
        downloadImageOnWeb(localUri, `${fileParts.join('_')}_${Date.now()}.png`);
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
      }
    } catch (error) {
      console.error('League image capture error:', error);
      showNotice(t('error'), `${t('saveFailed')}\n(${error?.message || t('unknownError')})`);
    }
  };

  const captureAndSaveIndividualImages = async () => {
    try {
      Keyboard.dismiss();
      setIsLeagueSaveModal(false);
      await new Promise((res) => setTimeout(res, 100));

      if (Platform.OS !== 'web') {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
      }

      let successCount = 0;
      for (let i = 0; i < allSortedMatches.length; i++) {
        const m = allSortedMatches[i];
        const targetRef = individualScorecardRefs.current[m.id];
        if (!targetRef) continue;
        const localUri = await captureViewToImage(targetRef, { format: 'png', quality: 0.85 });

        if (Platform.OS === 'web') {
          const indParts = [
            sanitizeLeagueFilePart(leagueTourneyTitle),
            sanitizeLeagueFilePart(indDivisionName),
            sanitizeLeagueFilePart(leagueGroupLabel),
            `${(m.orgIdx ?? i) + 1}경기`,
            `${sanitizeLeagueFilePart(m.p1)}_vs_${sanitizeLeagueFilePart(m.p2)}`,
            '기록지'
          ].filter(Boolean);
          downloadImageOnWeb(localUri, `${indParts.join('_')}.png`);
          await new Promise((res) => setTimeout(res, 250));
        } else {
          await MediaLibrary.saveToLibraryAsync(localUri);
        }
        successCount++;
      }

      showNotice(t('saveSuccess'), t('individualSaveDone', { count: successCount }));
    } catch (error) {
      console.error('Individual scorecard capture error:', error);
      showNotice(t('error'), `${t('saveFailed')}\n(${error?.message || t('unknownError')})`);
    }
  };

  // 리그전 심판 기록지 원클릭 A4 PDF 저장 (4경기/장 · 현재 조 또는 전체 조 일괄)
  const handleExportLeagueScorecardsPdf = async (scope = 'current') => {
    setIsLeagueSaveModal(false);
    try {
      Keyboard.dismiss();
      const setLabels = [1, 2, 3, 4, 5].map((g) => t('gameNum', { num: g }));
      const cards = [];

      if (scope === 'all') {
        sessions.forEach((sess) => {
          const sessMatches = [...(sess.matches || [])].sort(
            (a, b) => (a.orgIdx ?? 0) - (b.orgIdx ?? 0)
          );
          const sessKeys = sessMatches.map((m) =>
            indDivisionId
              ? makeIndDivLeagueMatchKey(indDivisionId, sess.id, m.id)
              : makeLegacyIndLeagueMatchKey(sess.id, m.id)
          );
          const sessGroupTbl = resolveGroupTableLabel(sessKeys, tableLookupMap, tableBoardHasTwoFloors);
          sessMatches.forEach((m, i) => {
            const mk = sessKeys[i];
            const tblTxt =
              formatTableBadgeText(tableLookupMap[mk], tableBoardHasTwoFloors, {
                includeQueue: false,
                forPrint: true,
              }) || sessGroupTbl;
            const baseRefTbl = t('matchRefAndTable', { ref: m.referee || m.ref || '______' });
            cards.push({
              tournamentTitle: leagueTourneyTitle,
              eventLabel: leagueEventLabel,
              groupLabel: sessGroupTbl ? `${sess.name || ''} · ${sessGroupTbl}` : sess.name || '',
              matchLabel: t('matchNumTitle', { num: (m.orgIdx ?? i) + 1 }),
              refAndTableLabel: tblTxt ? baseRefTbl.replace('____', tblTxt) : baseRefTbl,
              player1: m.p1 || '',
              player2: m.p2 || '',
              setCount: 5,
              setLabels,
              finalWinnerLabel: t('finalWinner'),
            });
          });
        });
      } else {
        const curKeys = allSortedMatches.map((m) =>
          activeSession?.id
            ? indDivisionId
              ? makeIndDivLeagueMatchKey(indDivisionId, activeSession.id, m.id)
              : makeLegacyIndLeagueMatchKey(activeSession.id, m.id)
            : ''
        );
        const curGroupTbl = resolveGroupTableLabel(curKeys, tableLookupMap, tableBoardHasTwoFloors);
        allSortedMatches.forEach((m, i) => {
          const mk = curKeys[i];
          const tblTxt =
            formatTableBadgeText(
              mk ? tableLookupMap[mk] : null,
              tableBoardHasTwoFloors,
              { includeQueue: false, forPrint: true }
            ) || curGroupTbl;
          const baseRefTbl = t('matchRefAndTable', { ref: m.referee || m.ref || '______' });
          cards.push({
            tournamentTitle: leagueTourneyTitle,
            eventLabel: leagueEventLabel,
            groupLabel: curGroupTbl ? `${leagueGroupLabel} · ${curGroupTbl}` : leagueGroupLabel,
            matchLabel: t('matchNumTitle', { num: (m.orgIdx ?? i) + 1 }),
            refAndTableLabel: tblTxt ? baseRefTbl.replace('____', tblTxt) : baseRefTbl,
            player1: m.p1 || '',
            player2: m.p2 || '',
            setCount: 5,
            setLabels,
            finalWinnerLabel: t('finalWinner'),
          });
        });
      }

      if (cards.length === 0) {
        showNotice(t('notice'), t('pdfNoMatchesMsg'));
        return;
      }

      const scopeLabel = scope === 'all' ? '전체조' : leagueGroupLabel || '리그전';
      const fileParts = [
        sanitizeLeagueFilePart(leagueTourneyTitle),
        sanitizeLeagueFilePart(indDivisionName),
        sanitizeLeagueFilePart(scopeLabel),
        '심판기록지_A4',
      ].filter(Boolean);

      const docTitle = [leagueTourneyTitle, leagueEventLabel, scope === 'all' ? '전체 조' : leagueGroupLabel]
        .filter(Boolean)
        .join(' · ');

      const res = await exportScorecardsToA4Pdf({
        cards,
        filename: `${fileParts.join('_')}.pdf`,
        docTitle: `${docTitle} 심판 기록지`,
      });
      if (res?.method === 'download') {
        showNotice(
          t('saveSuccess'),
          t('pdfSaveDoneMsg', { cards: res.cardCount, pages: res.pageCount })
        );
      }
    } catch (error) {
      console.error('League PDF export error:', error);
      showNotice(t('error'), `${t('pdfSaveFailed')}\n(${error?.message || t('unknownError')})`);
    }
  };

  const handleSaveProgress = () => {
    Keyboard.dismiss();
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.activeElement?.blur?.();
    }
    showNotice(t('notice'), t('saveProgressMsg'));
  };

  const shareStandings = async () => {
    if (leaguePlayers.length === 0) return;
    const mappedText = standings
      .map((s) => t('leagueRankLine', { rank: s.rank, name: s.name, win: s.win, lose: s.lose, pts: s.scoreSum }))
      .join('\n');
    const shareHeaderPrefix = leagueTourneyTitle ? `🏆 [${leagueTourneyTitle}]\n` : '';
    const shareGroupDesc = [leagueEventLabel, leagueGroupLabel].filter(Boolean).join(' · ');
    const msg = `${shareHeaderPrefix}${t('leagueResultText', { groupName: shareGroupDesc, text: mappedText })}`;

    try {
      const res = await shareTextSafe(msg, `${leagueFullContextLabel || '리그전'} 결과`);
      if (res?.method === 'clipboard') {
        showNotice(t('notice'), t('leagueResultCopied'));
      }
    } catch (e) {
      showNotice(t('error'), t('shareErrMsg'));
    }
  };

  const saveTemplate = () => {
    if (!isAdmin) return;
    if (leaguePlayers.length === 0) {
      showNotice(t('notice'), t('saveListEmpty'));
      return;
    }
    if (savedTemplates.length >= 10) {
      showNotice(t('warning'), t('saveListMax'));
      return;
    }
    const newTemplate = { id: Date.now().toString(), players: [...leaguePlayers] };
    setSavedTemplates([...savedTemplates, newTemplate]);
    showNotice(t('saveSuccess'), t('saveListSuccess'));
  };

  const loadTemplate = (players) => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const sorted = sortPlayers(
      players.map((n) => globalPlayers.find((p) => p.name === n) || { name: n, club: DEFAULT_CLUB_KEY })
    ).map((p) => p.name);

    setSessions(
      sessions.map((s) => {
        if (s.id === activeSession.id) return { ...s, players: sorted, matches: [] };
        return s;
      })
    );
    showNotice(t('notice'), t('loadGroupSuccess'));
  };

  const deleteTemplate = (id) => {
    if (!isAdmin) return;
    setSavedTemplates(savedTemplates.filter((tpl) => tpl.id !== id));
  };

  const renderGridBoard = useMemo(() => {
    const statsMap = {};
    standings.forEach((s) => {
      statsMap[s.name] = s;
    });
    const gridWidth = 90 + leaguePlayers.length * 66 + 68 + 54 + 70;

    return (
      <View style={[styles.cardBox, { padding: 12, marginBottom: 14 }]}>
        <ScrollView horizontal style={{ width: '100%' }} showsHorizontalScrollIndicator={false}>
          <View
            ref={gridCaptureRef}
            collapsable={false}
            style={{ backgroundColor: '#FFFFFF', paddingHorizontal: 6, paddingVertical: 8, alignSelf: 'flex-start' }}
          >
            <View style={{ width: gridWidth, paddingLeft: 5, marginBottom: 14 }}>
              {Boolean(leagueTourneyTitle) && (
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#475569', marginBottom: 2 }}>
                  🏆 {leagueTourneyTitle}
                </Text>
              )}
              <Text style={{ fontSize: 13, fontWeight: '700', color: '#1D4ED8', marginBottom: 4 }}>
                🏓 {leagueEventLabel}
              </Text>
              <Text style={[styles.captureTitle, { marginBottom: 0, textAlign: 'left' }]}>
                {t('leagueBoardTitle', { groupName: activeSession?.name || '' })}
              </Text>
            </View>

            <View>
              <View style={styles.row}>
                <View style={[styles.cell, styles.headerCell, { width: 90 }]}>
                  <Text style={styles.headerText}>{t('player')}</Text>
                </View>
                {leaguePlayers.map((p, i) => (
                  <View key={`h-${p}`} style={[styles.cell, styles.headerCell]}>
                    <Text style={[styles.headerText, { color: getColorForPlayer(p, isColorMode) }]}>
                      {i + 1}. {p}
                    </Text>
                  </View>
                ))}
                <View style={[styles.cell, styles.headerCell, { width: 68, backgroundColor: '#ECFDF5' }]}>
                  <Text style={[styles.headerText, { color: '#047857' }]}>{t('winLoss')}</Text>
                </View>
                <View style={[styles.cell, styles.headerCell, { width: 54, backgroundColor: '#EFF6FF' }]}>
                  <Text style={[styles.headerText, { color: '#1D4ED8' }]}>{t('totalPoints')}</Text>
                </View>
                <View style={[styles.cell, styles.headerCell, { width: 70, backgroundColor: '#F8FAFC' }]}>
                  <Text style={[styles.headerText, { color: '#475569' }]}>{t('remarksCol')}</Text>
                </View>
              </View>

              {leaguePlayers.map((rowPlayer, r) => {
                const playerStats = statsMap[rowPlayer];
                const wins = playerStats ? playerStats.win : 0;
                const losses = playerStats ? playerStats.lose : 0;
                const totalScore = playerStats ? playerStats.scoreSum : 0;
                return (
                  <View key={`r-${r}`} style={styles.row}>
                    <View style={[styles.cell, styles.labelCell, { width: 90 }]}>
                      <Text style={[styles.labelText, { color: getColorForPlayer(rowPlayer, isColorMode) }]}>
                        {r + 1}. {rowPlayer}
                      </Text>
                    </View>
                    {leaguePlayers.map((colPlayer, c) => {
                      const match = matchMap[getMatchKey(rowPlayer, colPlayer)];
                      const isSelf = rowPlayer === colPlayer;
                      let displayScore = '';
                      let cellBg = '#FFFFFF';
                      let scoreColor = '#2563EB';
                      if (isSelf) {
                        cellBg = '#E2E8F0';
                      } else if (match?.isVoid) {
                        cellBg = '#F1F5F9';
                        scoreColor = '#94A3B8';
                        displayScore = '-';
                      } else if (isLeagueMatchCompleted(match)) {
                        const resolvedPair = resolveLeagueScorePair(match.s1, match.s2);
                        const myRaw = match.p1 === rowPlayer ? (resolvedPair.s1 || '0') : (resolvedPair.s2 || '0');
                        const oppRaw = match.p1 === rowPlayer ? (resolvedPair.s2 || '0') : (resolvedPair.s1 || '0');
                        const myNum = parseInt(myRaw, 10) || 0;
                        const oppNum = parseInt(oppRaw, 10) || 0;
                        displayScore = myRaw;
                        if (myNum > oppNum) {
                          cellBg = '#ECFDF5';
                          scoreColor = '#047857';
                        } else if (myNum < oppNum) {
                          cellBg = '#FFF1F2';
                          scoreColor = '#BE123C';
                        } else {
                          cellBg = '#EFF6FF';
                          scoreColor = '#1D4ED8';
                        }
                      }
                      return (
                        <View key={`c-${c}`} style={[styles.cell, { backgroundColor: cellBg }]}>
                          {isSelf ? (
                            <Text style={{ fontSize: 12, color: '#94A3B8', fontWeight: '700' }}>—</Text>
                          ) : displayScore !== '' ? (
                            <Text style={[styles.gridScore, { color: scoreColor, fontWeight: '800' }]}>
                              {displayScore}
                            </Text>
                          ) : null}
                        </View>
                      );
                    })}
                    <View style={[styles.cell, { width: 68, backgroundColor: '#F8FAFC' }]}>
                      <Text style={[styles.gridScore, { fontSize: 12, color: '#0F172A' }]}>
                        {t('winLossFormat', { win: wins, lose: losses })}
                      </Text>
                    </View>
                    <View style={[styles.cell, { width: 54, backgroundColor: '#F8FAFC' }]}>
                      <Text style={[styles.gridScore, { color: '#2563EB' }]}>{totalScore}</Text>
                    </View>
                    <View style={[styles.cell, { width: 70, backgroundColor: '#FFFFFF' }]} />
                  </View>
                );
              })}
            </View>

            <View
              style={{
                width: gridWidth,
                marginTop: 14,
                paddingHorizontal: 5,
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8
              }}
            >
              <Text style={{ fontSize: 11, color: '#64748B', lineHeight: 18, flexShrink: 1 }}>
                <Text style={{ fontWeight: 'bold' }}>{t('matchOrder')}</Text> {matchSequenceText}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#047857', backgroundColor: '#ECFDF5', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                  ■ 승
                </Text>
                <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#BE123C', backgroundColor: '#FFF1F2', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                  ■ 패
                </Text>
              </View>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }, [leaguePlayers, matchMap, standings, t, isColorMode, matchSequenceText, activeSession?.name, leagueTourneyTitle, leagueEventLabel]);

  // 전체 조 상위권 요약 모달 (현황판 및 편성 화면 공용)
  const renderSummaryModal = () =>
    isSummaryModal && (
      <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsSummaryModal(false)}>
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { height: '80%', padding: 0 }]}>
            <View style={{ backgroundColor: '#1A73E8', padding: 18, borderTopLeftRadius: 15, borderTopRightRadius: 15 }}>
              <Text style={{ color: '#fff', fontSize: 17, fontWeight: 'bold', textAlign: 'center' }}>
                {t('summaryTitle')}
              </Text>
            </View>
            <ScrollView style={{ flex: 1 }}>
              <View ref={summaryCaptureRef} collapsable={false} style={{ padding: 18, backgroundColor: '#fff' }}>
                <View style={{ marginBottom: 14, paddingBottom: 10, borderBottomWidth: 1.5, borderColor: '#E2E8F0' }}>
                  {Boolean(leagueTourneyTitle) && (
                    <Text style={{ fontSize: 13, fontWeight: '700', color: '#475569' }}>
                      🏆 {leagueTourneyTitle}
                    </Text>
                  )}
                  <Text style={{ fontSize: 15, fontWeight: '800', color: '#1D4ED8', marginTop: leagueTourneyTitle ? 2 : 0 }}>
                    🏓 {leagueEventLabel} · 전체 조 상위권 요약
                  </Text>
                </View>
                {sessions.map((s) => {
                  const sMap = {};
                  (s.matches || []).forEach((m) => {
                    sMap[getMatchKey(m.p1, m.p2)] = m;
                  });
                  const st = calculateStandingsData(
                    s.players || [],
                    s.matches || [],
                    rankingSystem,
                    sMap,
                    s.tieBreakers || {}
                  );
                  return (
                    <View key={`sum-${s.id}`} style={{ marginBottom: 18, backgroundColor: '#f9f9f9', borderRadius: 10, padding: 14, borderWidth: 1, borderColor: '#eee' }}>
                      <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1A73E8', marginBottom: 8 }}>📌 {s.name}</Text>
                      {(s.matches || []).length === 0 ? (
                        <Text style={{ color: '#999', fontSize: 13 }}>{t('noDataGroup')}</Text>
                      ) : (
                        st.slice(0, 3).map((playerStat, i) => (
                          <View key={`sum-p-${playerStat.name}`} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                            <Text style={{ width: 35, fontWeight: 'bold', color: i === 0 ? '#FBC02D' : i === 1 ? '#9E9E9E' : '#795548' }}>
                              {t('rankUnit', { rank: playerStat.rank })}
                            </Text>
                            <Text style={{ flex: 1, fontWeight: '600', color: '#333' }}>{playerStat.name}</Text>
                            <Text style={{ fontSize: 12, color: '#666' }}>
                              {t('summaryStatLine', { win: playerStat.win, lose: playerStat.lose, pts: playerStat.scoreSum })}
                            </Text>
                          </View>
                        ))
                      )}
                    </View>
                  );
                })}
              </View>
            </ScrollView>
            <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: '#eee' }}>
              <TouchableOpacity style={{ flex: 1, padding: 14, backgroundColor: '#f0f0f0', alignItems: 'center' }} onPress={() => setIsSummaryModal(false)}>
                <Text style={{ fontWeight: 'bold', color: '#555' }}>{t('close')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={{ flex: 1, padding: 14, backgroundColor: '#1A73E8', alignItems: 'center' }} onPress={() => captureAndSaveImage(summaryCaptureRef, '전체조_요약')}>
                <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveImage')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    );

  // ==========================================
  // 1) 실시간 리그전 현황판 (관전자·진행자·대진표 생성 완료된 운영자)
  // ==========================================
  if (effectiveView === 'board') {
    return (
      <View style={styles.screenContainer}>
        {!(indDivisionId && playMenuCollapsed) && (
        <View style={styles.header}>
          {canEditLeague ? (
            <TouchableOpacity onPress={() => setViewMode('setup')}>
              <Text style={[styles.backBtn, divisionThemeColor && { color: divisionThemeColor }]}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={handleBack}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.headerTitle}>
            {t('prelimBoard', { groupName: activeSession?.name || '' })}{' '}
            {isClosed ? t('closedTag') : isScorer ? t('scorerTag') : !isAdmin ? t('spectatorTag') : ''}
          </Text>
          {canScore && !isClosed ? (
            <TouchableOpacity
              onPress={handleSaveProgress}
              style={{
                paddingVertical: 5,
                paddingHorizontal: 9,
                borderRadius: 12,
                backgroundColor:
                  syncStatus === 'error'
                    ? '#FEF2F2'
                    : syncStatus === 'saving'
                    ? '#FFFBEB'
                    : '#ECFDF5',
                borderWidth: 1,
                borderColor:
                  syncStatus === 'error'
                    ? '#FCA5A5'
                    : syncStatus === 'saving'
                    ? '#FCD34D'
                    : '#6EE7B7'
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '700',
                  color:
                    syncStatus === 'error'
                      ? '#DC2626'
                      : syncStatus === 'saving'
                      ? '#B45309'
                      : '#047857'
                }}
              >
                {syncStatus === 'saving'
                  ? t('syncSaving')
                  : syncStatus === 'error'
                  ? t('syncError')
                  : t('syncSaved')}
              </Text>
            </TouchableOpacity>
          ) : !indDivisionId && togglePlayMenuCollapsed ? (
            <TouchableOpacity
              onPress={togglePlayMenuCollapsed}
              style={{ paddingVertical: 4, paddingHorizontal: 8, borderRadius: 6, backgroundColor: playMenuCollapsed ? '#FEF08A' : '#F1F5F9', borderWidth: 1, borderColor: playMenuCollapsed ? '#EAB308' : '#CBD5E1' }}
            >
              <Text style={{ fontSize: 11, fontWeight: '700', color: '#1E293B' }}>
                {playMenuCollapsed ? '☰ 펼치기 ▼' : '▲ 감추기'}
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 50 }} />
          )}
        </View>
        )}

        {/* 상단 조 탭 */}
        <View style={styles.sessionTabContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
          >
            {sessions.map((s) => {
              const hasMe =
                isPlayerScorer &&
                playerScorer?.name &&
                (s.players || []).some((p) => normalizeName(p) === normalizeName(playerScorer.name));
              const activeGroupMatches = (s.matches || []).filter((m) => !m.isVoid);
              const isGroupDone =
                activeGroupMatches.length > 0 && activeGroupMatches.every((m) => isLeagueMatchCompleted(m));
              return (
                <TouchableOpacity
                  key={s.id}
                  style={[styles.sessionTab, activeSession?.id === s.id && (divisionThemeColor ? { backgroundColor: divisionThemeColor, borderColor: divisionThemeColor } : styles.sessionTabActive)]}
                  onPress={() => {
                    setActiveSessionId(s.id);
                    setViewMode('auto');
                  }}
                >
                  <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                    {hasMe ? `🎯 ${s.name}` : s.name}
                    {isGroupDone ? ' ✓' : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}
            {canEditLeague && activeSession && (
              <TouchableOpacity
                style={[styles.sessionTabAdd, { backgroundColor: '#FFFBEB', borderColor: '#FCD34D', borderStyle: 'solid' }]}
                onPress={openRenameSessionModal}
              >
                <Text style={[styles.sessionTabAddText, { color: '#B45309' }]}>
                  {t('renameGroupBtn')}
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsSummaryModal(true)}>
              <Text style={styles.summaryBtnText}>{t('summaryBtn')}</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>

        {/* 운영자 통합 컨트롤 바 (참가자 본인 입력 ON/OFF + 자동 잠금 시간 + 순위 기준) */}
        {canEditLeague && !playMenuCollapsed && (
          <View style={styles.operatorControlStrip}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <TouchableOpacity
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  backgroundColor: allowLeagueSelfScore ? '#ECFDF5' : '#F8FAFC',
                  borderWidth: 1,
                  borderColor: allowLeagueSelfScore ? '#A7F3D0' : '#E2E8F0',
                  paddingVertical: 6,
                  paddingHorizontal: 11,
                  borderRadius: 999
                }}
                onPress={() => toggleSelfScorePermission?.('league')}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: allowLeagueSelfScore ? '#047857' : '#475569'
                  }}
                >
                  {t('leagueSelfScoreToggleTitle')}
                </Text>
                <View
                  style={{
                    backgroundColor: allowLeagueSelfScore ? '#059669' : '#94A3B8',
                    paddingVertical: 2,
                    paddingHorizontal: 8,
                    borderRadius: 999
                  }}
                >
                  <Text style={{ fontSize: 10, fontWeight: '700', color: '#FFFFFF' }}>
                    {allowLeagueSelfScore ? 'ON' : 'OFF'}
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={{
                  backgroundColor: lockMinutes > 0 ? '#EFF6FF' : '#F8FAFC',
                  borderWidth: 1,
                  borderColor: lockMinutes > 0 ? '#BFDBFE' : '#CBD5E1',
                  paddingVertical: 6,
                  paddingHorizontal: 10,
                  borderRadius: 999
                }}
                onPress={cycleAutoLockMinutes}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: lockMinutes > 0 ? '#1D4ED8' : '#64748B'
                  }}
                >
                  {t('autoLockOptionLabel', {
                    val:
                      lockMinutes > 0
                        ? t('autoLockMinutesVal', { mins: lockMinutes })
                        : t('autoLockOffVal')
                  })}
                </Text>
              </TouchableOpacity>
            </View>

            {matches.length > 0 && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: '#F1F5F9',
                  borderRadius: 999,
                  padding: 3,
                  gap: 3
                }}
              >
                <TouchableOpacity
                  onPress={() => setRankingSystem('points')}
                  style={{
                    paddingVertical: 4,
                    paddingHorizontal: 10,
                    borderRadius: 999,
                    backgroundColor: rankingSystem === 'points' ? '#2563EB' : 'transparent'
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      color: rankingSystem === 'points' ? '#FFFFFF' : '#475569'
                    }}
                  >
                    {t('rankPoints')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setRankingSystem('wins')}
                  style={{
                    paddingVertical: 4,
                    paddingHorizontal: 10,
                    borderRadius: 999,
                    backgroundColor: rankingSystem === 'wins' ? '#2563EB' : 'transparent'
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      color: rankingSystem === 'wins' ? '#FFFFFF' : '#475569'
                    }}
                  >
                    {t('rankWins')}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {isPlayerScorer && (
          <View
            style={{
              backgroundColor:
                playerScorer.scope === 'own' && playerScorer.source !== 'playerDb' && !allowLeagueSelfScore
                  ? '#FFFBEB'
                  : '#ECFDF5',
              paddingVertical: 8,
              paddingHorizontal: 16,
              borderBottomWidth: 1,
              borderColor:
                playerScorer.scope === 'own' && playerScorer.source !== 'playerDb' && !allowLeagueSelfScore
                  ? '#FDE68A'
                  : '#A7F3D0'
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: '700',
                color:
                  playerScorer.scope === 'own' && playerScorer.source !== 'playerDb' && !allowLeagueSelfScore
                    ? '#B45309'
                    : '#047857'
              }}
            >
              {playerScorer.scope === 'all'
                ? t('playerScorerAllBanner', { name: playerScorer.name })
                : playerScorer.source !== 'playerDb' && !allowLeagueSelfScore
                ? t('leagueSelfScorePausedBanner')
                : t('playerScorerOwnBanner', { name: playerScorer.name })}
            </Text>
          </View>
        )}

        {matches.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
            <Text style={{ fontSize: 15, color: '#64748B', textAlign: 'center', lineHeight: 24 }}>
              {t('waitingLeagueStart', { groupName: activeSession?.name || '' })}
            </Text>
          </View>
        ) : (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={[styles.pageContentWrap, { paddingBottom: 140 }]}
            keyboardShouldPersistTaps="always"
          >
            {renderGridBoard}

            {/* 상세 순위표 카드 */}
            <View
              ref={standingsCaptureRef}
              collapsable={false}
              style={[styles.cardBox, { padding: 16, marginBottom: 18 }]}
            >
              <View style={{ marginBottom: 10, paddingBottom: 8, borderBottomWidth: 1, borderColor: '#E2E8F0' }}>
                {Boolean(leagueTourneyTitle) && (
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569' }}>
                    🏆 {leagueTourneyTitle}
                  </Text>
                )}
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#1D4ED8', marginTop: leagueTourneyTitle ? 2 : 0 }}>
                  🏓 {[leagueEventLabel, leagueGroupLabel].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>{t('detailedStandings')}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#EFF6FF',
                      borderWidth: 1,
                      borderColor: '#60A5FA',
                      paddingHorizontal: 9,
                      paddingVertical: 5,
                      borderRadius: 8
                    }}
                    onPress={async () => {
                      if (typeof refreshDivisionDoc === 'function') {
                        await refreshDivisionDoc();
                      } else if (typeof refreshActiveTournament === 'function') {
                        await refreshActiveTournament();
                        showSaveToast?.('✓ 최신 점수와 순위가 반영되었습니다.');
                      }
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#1D4ED8' }}>🔄 순위 새로고침</Text>
                  </TouchableOpacity>
                  {canEditLeague && hasTies && (
                    <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsTieBreakerModal(true)}>
                      <Text style={styles.summaryBtnText}>{t('tieBreakerBtn')}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              <View
                style={[
                  styles.rankRow,
                  { backgroundColor: '#F8FAFC', borderBottomWidth: 1, borderColor: '#E2E8F0', paddingVertical: 8 }
                ]}
              >
                <Text style={{ width: 52, fontSize: 12, color: '#64748B', fontWeight: '700' }}>{t('rank')}</Text>
                <Text style={{ flex: 1, fontSize: 12, color: '#64748B', fontWeight: '700' }}>{t('name')}</Text>
                <Text style={{ width: 72, fontSize: 12, color: '#64748B', fontWeight: '700', textAlign: 'center' }}>
                  {t('winLoss')}
                </Text>
                <Text style={{ width: 56, fontSize: 12, color: '#64748B', fontWeight: '700', textAlign: 'right' }}>
                  {t('totalPoints')}
                </Text>
              </View>
              {standings.map((s, i) => {
                const isTied =
                  (i > 0 && standings[i - 1].rank === s.rank) ||
                  (i < standings.length - 1 && standings[i + 1].rank === s.rank);
                const rankMedal = s.rank === 1 ? '🥇 ' : s.rank === 2 ? '🥈 ' : s.rank === 3 ? '🥉 ' : '';
                const podiumBg = isTied
                  ? '#FEF3C7'
                  : s.rank === 1
                  ? '#FFFBEB'
                  : s.rank === 2
                  ? '#F8FAFC'
                  : s.rank === 3
                  ? '#FFF7ED'
                  : '#FFFFFF';
                return (
                  <View
                    key={`rank-${s.name}`}
                    style={[
                      styles.rankRow,
                      { backgroundColor: podiumBg, marginBottom: 3 }
                    ]}
                  >
                    <Text style={{ width: 52, fontWeight: '700', color: '#0F172A', fontSize: 13 }}>
                      {rankMedal}{s.rank}
                      {isTied && <Text style={{ color: '#DC2626', fontSize: 10 }}>({s.internalRank})</Text>}
                    </Text>
                    <Text style={{ flex: 1, fontWeight: '700', fontSize: 14, color: getColorForPlayer(s.name, isColorMode) }}>
                      {s.name}
                    </Text>
                    <Text style={{ width: 72, textAlign: 'center', fontSize: 13, color: '#334155' }}>
                      {t('winLossFormat', { win: s.win, lose: s.lose })}
                    </Text>
                    <Text style={{ width: 56, textAlign: 'right', color: '#2563EB', fontWeight: '800', fontSize: 14 }}>
                      {s.scoreSum}
                    </Text>
                  </View>
                );
              })}
            </View>

            {/* 경기별 점수 입력 헤더 및 필터 */}
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 10,
                flexWrap: 'wrap',
                gap: 8
              }}
            >
              <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>
                {canScore ? t('scoreBoard') : t('spectatorScoreBoard')}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
                {canEditLeague && (() => {
                  const unlockableCount = matches.filter((m) => getMatchScoreLockState(m, lockMinutes, nowMs).isLocked).length;
                  const lockableCount = matches.filter((m) => {
                    const ls = getMatchScoreLockState(m, lockMinutes, nowMs);
                    return ls.isScored && m.scoreLocked !== true;
                  }).length;
                  return (
                    <>
                      {lockableCount > 0 && (
                        <TouchableOpacity
                          onPress={async () => {
                            const cnt = await batchLeagueGroupLock?.(activeSession.id, true);
                            if (cnt > 0) showNotice(t('notice'), t('batchLockDoneMsg', { count: cnt }));
                          }}
                          style={[styles.sortBtn, { backgroundColor: '#FFF7ED', borderColor: '#FDBA74' }]}
                        >
                          <Text style={[styles.sortBtnText, { color: '#C2410C' }]}>
                            {t('batchLockCompletedBtn', { count: lockableCount })}
                          </Text>
                        </TouchableOpacity>
                      )}
                      {unlockableCount > 0 && (
                        <TouchableOpacity
                          onPress={async () => {
                            const cnt = await batchLeagueGroupLock?.(activeSession.id, false);
                            if (cnt > 0) showNotice(t('notice'), t('batchUnlockDoneMsg', { count: cnt }));
                          }}
                          style={[styles.sortBtn, { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7' }]}
                        >
                          <Text style={[styles.sortBtnText, { color: '#047857' }]}>
                            {t('batchUnlockGroupBtn', { count: unlockableCount })}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </>
                  );
                })()}
                {isPlayerScorer && (
                  <TouchableOpacity
                    onPress={() => setOnlyMyMatches((v) => !v)}
                    style={[
                      styles.sortBtn,
                      onlyMyMatches && { backgroundColor: '#2563EB', borderColor: '#2563EB' }
                    ]}
                  >
                    <Text style={[styles.sortBtnText, onlyMyMatches && { color: '#FFFFFF' }]}>
                      {t('onlyMyMatchesBtn')}
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  onPress={() => setIsColorMode(!isColorMode)}
                  style={[styles.sortBtn, isColorMode && { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }]}
                >
                  <Text style={[styles.sortBtnText, isColorMode && { color: '#1D4ED8' }]}>{t('colorMode')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setScoreSort('default')}
                  style={[styles.sortBtn, scoreSort === 'default' && { backgroundColor: '#0F172A', borderColor: '#0F172A' }]}
                >
                  <Text style={[styles.sortBtnText, scoreSort === 'default' && { color: '#FFFFFF' }]}>{t('sortDefault')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setScoreSort('name')}
                  style={[styles.sortBtn, scoreSort === 'name' && { backgroundColor: '#0F172A', borderColor: '#0F172A' }]}
                >
                  <Text style={[styles.sortBtnText, scoreSort === 'name' && { color: '#FFFFFF' }]}>{t('sortName')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setScoreSort('class')}
                  style={[styles.sortBtn, scoreSort === 'class' && { backgroundColor: '#0F172A', borderColor: '#0F172A' }]}
                >
                  <Text style={[styles.sortBtnText, scoreSort === 'class' && { color: '#FFFFFF' }]}>{t('sortClass')}</Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={{ paddingVertical: 4 }}>
              {displayedMatches.map((m, i) => {
                const lockState = getMatchScoreLockState(m, lockMinutes, nowMs);
                let remainingLabel = '';
                if (lockState.reason === 'countdown') {
                  const secs = Math.max(1, Math.ceil(lockState.remainingMs / 1000));
                  remainingLabel =
                    secs >= 60
                      ? t('matchLockCountdownMin', { mins: Math.ceil(secs / 60) })
                      : t('matchLockCountdownSec', { secs });
                }
                const leagueMk = activeSession?.id
                  ? indDivisionId
                    ? makeIndDivLeagueMatchKey(indDivisionId, activeSession.id, m.id)
                    : makeLegacyIndLeagueMatchKey(activeSession.id, m.id)
                  : '';
                const leagueTblInfo = leagueMk ? tableLookupMap[leagueMk] : null;
                const leagueTblLabel = formatTableBadgeText(leagueTblInfo, tableBoardHasTwoFloors, {
                  includeQueue: true,
                  forPrint: false
                });
                return (
                  <LeagueMatchCard
                    key={m.id}
                    matchInfo={m}
                    idx={m.orgIdx ?? i}
                    updateScore={handleScoreChange}
                    isColorMode={isColorMode}
                    canScore={canScoreMatch(m, 'league', nowMs)}
                    isMyMatch={Boolean(playerScorer?.name) && isPlayerInMatch(m, playerScorer.name)}
                    lockReason={lockState.reason || ''}
                    remainingLabel={remainingLabel}
                    canManageLock={canEditLeague}
                    onToggleLock={handleToggleMatchLock}
                    isFocusedHighlight={Boolean(initialFocus?.stage === 'league' && initialFocus?.matchId && initialFocus.matchId === m.id)}
                    tableLabel={leagueTblLabel}
                    tableStatus={leagueTblInfo?.status || ''}
                  />
                );
              })}
            </View>

            {/* 하단 결과 공유 · 이미지 저장 · 인쇄 바 */}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1' }]}
                onPress={shareStandings}
              >
                <Text style={[styles.actionBtn3Text, { color: '#0F172A' }]}>{t('shareResultBtn')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#2563EB' }]}
                onPress={() => { setMountPrintableScorecards(true); setIsLeagueSaveModal(true); }}
              >
                <Text style={styles.actionBtn3Text}>{t('saveImageBtn')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1' }]}
                onPress={async () => {
                  try {
                    await printViewOnWeb(gridCaptureRef, `${leagueFullContextLabel || '리그전'} 현황판`);
                  } catch (e) {
                    console.error('League print error:', e);
                    showNotice(t('error'), t('printPrepErr', { msg: e?.message || '' }));
                  }
                }}
              >
                <Text style={[styles.actionBtn3Text, { color: '#0F172A' }]}>{t('printResultBtn')}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        )}

        {/* 동률 순위 결정 모달 */}
        {isAdmin && isTieBreakerModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsTieBreakerModal(false)}>
            <View style={styles.modalBg}>
              <View style={[styles.modalBox, { height: '70%', padding: 22 }]}>
                <Text style={styles.sectionTitle}>{t('tieBreakerTitle')}</Text>
                <Text style={{ fontSize: 12, color: '#666', marginBottom: 14 }}>{t('tieBreakerDesc')}</Text>
                <ScrollView style={{ flex: 1 }}>
                  {[
                    ...new Set(
                      standings
                        .filter(
                          (s, i, arr) =>
                            (i > 0 && s.rank === arr[i - 1].rank) ||
                            (i < arr.length - 1 && s.rank === arr[i + 1].rank)
                        )
                        .map((s) => s.rank)
                    )
                  ].map((r) => (
                    <View key={`tie-r-${r}`} style={{ marginBottom: 16, backgroundColor: '#f9f9f9', padding: 10, borderRadius: 8 }}>
                      <Text style={{ fontWeight: 'bold', color: '#1A73E8', marginBottom: 8 }}>{t('tiedGroupHeader', { rank: r })}</Text>
                      {standings
                        .filter((s) => s.rank === r)
                        .map((p) => (
                          <View key={`tie-p-${p.name}`} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                            <Text style={{ flex: 1, fontWeight: '600', color: '#333' }}>{p.name}</Text>
                            <Text style={{ fontSize: 12, marginRight: 8 }}>{t('priorityLabel')}</Text>
                            <TextInput
                              style={{ borderWidth: 1, borderColor: '#ccc', borderRadius: 5, width: 42, textAlign: 'center', padding: 5, backgroundColor: '#fff' }}
                              keyboardType="numeric"
                              value={String(tieBreakers[p.name] || '')}
                              placeholder="0"
                              onChangeText={(v) => updateTieBreaker(p.name, v)}
                            />
                          </View>
                        ))}
                    </View>
                  ))}
                </ScrollView>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, marginTop: 12 }]}
                  onPress={() => setIsTieBreakerModal(false)}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('confirmApplyBtn')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {/* 이미지 저장 모달 */}
        {isLeagueSaveModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsLeagueSaveModal(false)}>
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={styles.sectionTitle}>{t('selectSaveOption')}</Text>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    setIsLeagueSaveModal(false);
                    setTimeout(() => {
                      captureAndSaveImage(gridCaptureRef, '리그전_현황판');
                    }, 100);
                  }}
                >
                  <Text style={styles.exportListText}>📊 {t('saveGrid')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    setIsLeagueSaveModal(false);
                    setTimeout(() => {
                      captureAndSaveImage(standingsCaptureRef, '리그전_순위표');
                    }, 100);
                  }}
                >
                  <Text style={styles.exportListText}>🏆 {t('saveStandings')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    setIsLeagueSaveModal(false);
                    setTimeout(() => {
                      captureAndSaveImage(printableScorecardsRef, '리그전_전체기록지');
                    }, 100);
                  }}
                >
                  <Text style={styles.exportListText}>🖨️ {t('savePrintableScorecards')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.exportListItem} onPress={captureAndSaveIndividualImages}>
                  <Text style={styles.exportListText}>🖨️ {t('saveIndividualScorecards')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => handleExportLeagueScorecardsPdf('current')}
                >
                  <Text style={[styles.exportListText, { color: '#DC2626' }]}>
                    📄 {t('saveScorecardsPdfCurrent')}
                  </Text>
                </TouchableOpacity>
                {sessions.length > 1 && (
                  <TouchableOpacity
                    style={styles.exportListItem}
                    onPress={() => handleExportLeagueScorecardsPdf('all')}
                  >
                    <Text style={[styles.exportListText, { color: '#B91C1C' }]}>
                      📚 {t('saveScorecardsPdfAll')}
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, marginTop: 14 }]}
                  onPress={() => setIsLeagueSaveModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {renderSummaryModal()}
        {renderRenameSessionModal()}

        {/* 숨겨진 심판 기록지 출력용 영역 (성능 최적화: 저장 모달 오픈 시에만 지연 마운트) */}
        {mountPrintableScorecards && (
        <View pointerEvents="none" style={{ position: 'absolute', top: -10000, left: 0, opacity: 0 }}>
          <View ref={printableScorecardsRef} collapsable={false} style={{ width: 800, backgroundColor: '#fff', padding: 20 }}>
            <View style={{ alignItems: 'center', marginBottom: 20, paddingBottom: 12, borderBottomWidth: 1.5, borderColor: '#CBD5E1' }}>
              {Boolean(leagueTourneyTitle) && (
                <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#475569', textAlign: 'center', marginBottom: 3 }}>
                  {leagueTourneyTitle}
                </Text>
              )}
              <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1A73E8', textAlign: 'center', marginBottom: 4 }}>
                {leagueEventLabel}
              </Text>
              <Text style={{ fontSize: 22, fontWeight: 'bold', textAlign: 'center', color: '#0F172A' }}>
                {t('matchScorecardTitle', { groupName: activeSession?.name || '' })}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              {(() => {
                const printKeys = allSortedMatches.map((m) =>
                  activeSession?.id
                    ? indDivisionId
                      ? makeIndDivLeagueMatchKey(indDivisionId, activeSession.id, m.id)
                      : makeLegacyIndLeagueMatchKey(activeSession.id, m.id)
                    : ''
                );
                const printGroupTbl = resolveGroupTableLabel(
                  printKeys,
                  tableLookupMap,
                  tableBoardHasTwoFloors
                );
                return allSortedMatches.map((m, i) => {
                  const mk = printKeys[i];
                  const tblTxt =
                    formatTableBadgeText(
                      mk ? tableLookupMap[mk] : null,
                      tableBoardHasTwoFloors,
                      { includeQueue: false, forPrint: true }
                    ) || printGroupTbl;
                  const baseRefTbl = t('matchRefAndTable', { ref: m.referee || m.ref || '______' });
                  const refAndTableText = tblTxt ? baseRefTbl.replace('____', tblTxt) : baseRefTbl;
                  return (
                <View
                  key={`print-${m.id}`}
                  ref={(el) => (individualScorecardRefs.current[m.id] = el)}
                  collapsable={false}
                  style={{ width: '48%', borderWidth: 2, borderColor: '#000', marginBottom: 18, padding: 14, borderRadius: 10, backgroundColor: '#fff' }}
                >
                  <View style={{ alignItems: 'center', marginBottom: 10, paddingBottom: 8, borderBottomWidth: 1, borderColor: '#E2E8F0' }}>
                    {Boolean(leagueTourneyTitle) && (
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#475569', textAlign: 'center', marginBottom: 2 }}>
                        {leagueTourneyTitle}
                      </Text>
                    )}
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#334155', textAlign: 'center', marginBottom: 2 }}>
                      {leagueEventLabel}
                    </Text>
                    <Text style={{ fontSize: 15, fontWeight: 'bold', textAlign: 'center', color: '#1A73E8' }}>
                      [ {printGroupTbl ? `${activeSession?.name || ''} · ${printGroupTbl}` : activeSession?.name} ]
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#ccc', paddingBottom: 8, marginBottom: 12 }}>
                    <Text style={{ fontSize: 16, fontWeight: 'bold' }}>{t('matchNumTitle', { num: (m.orgIdx ?? i) + 1 })}</Text>
                    <Text style={{ fontSize: 14, fontWeight: '700' }}>{refAndTableText}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', marginBottom: 16 }}>
                    <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{m.p1}</Text>
                    <Text style={{ fontSize: 15, color: '#666', marginHorizontal: 8 }}>VS</Text>
                    <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{m.p2}</Text>
                  </View>
                  {[1, 2, 3, 4, 5].map((g) => (
                    <View key={`g-${g}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
                      <Text style={{ width: 60, fontSize: 14, color: '#555' }}>{t('gameNum', { num: g })}</Text>
                      <View style={{ width: 55, height: 32, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                      <Text style={{ marginHorizontal: 12, fontSize: 16 }}>:</Text>
                      <View style={{ width: 55, height: 32, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                    </View>
                  ))}
                  <View style={{ borderTopWidth: 2, borderColor: '#000', paddingTop: 10, marginTop: 8, alignItems: 'center' }}>
                    <Text style={{ fontWeight: 'bold', fontSize: 14 }}>{t('finalWinner')}</Text>
                  </View>
                </View>
                  );
                });
              })()}
            </View>
          </View>
        </View>
        )}
      </View>
    );
  }

  // ==========================================
  // 2) 운영자 전용: 리그전 조 편성 및 순위 기준 설정 화면
  // ==========================================
  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBack}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('prelimSetup')}</Text>
        <View style={{ width: 50 }} />
      </View>

      <View style={styles.sessionTabContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
        >
          {sessions.map((s) => {
            const activeGroupMatches = (s.matches || []).filter((m) => !m.isVoid);
            const isGroupDone =
              activeGroupMatches.length > 0 && activeGroupMatches.every((m) => isLeagueMatchCompleted(m));
            return (
              <TouchableOpacity
                key={s.id}
                style={[styles.sessionTab, activeSession?.id === s.id && (divisionThemeColor ? { backgroundColor: divisionThemeColor, borderColor: divisionThemeColor } : styles.sessionTabActive)]}
                onPress={() => {
                  setActiveSessionId(s.id);
                  setViewMode('auto');
                }}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.name}
                  {isGroupDone ? ' ✓' : ''}
                </Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity style={styles.sessionTabAdd} onPress={() => setIsAddSessionModal(true)}>
            <Text style={styles.sessionTabAddText}>{t('addGroup')}</Text>
          </TouchableOpacity>
          {canEditLeague && activeSession && (
            <TouchableOpacity
              style={[styles.sessionTabAdd, { marginLeft: 8, backgroundColor: '#FFFBEB', borderColor: '#FCD34D', borderStyle: 'solid' }]}
              onPress={openRenameSessionModal}
            >
              <Text style={[styles.sessionTabAddText, { color: '#B45309' }]}>
                {t('renameGroupBtn')}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={{
              paddingVertical: 8,
              paddingHorizontal: 14,
              borderRadius: 20,
              backgroundColor: '#F3E5F5',
              borderWidth: 1,
              borderColor: '#AB47BC',
              marginLeft: 8,
              justifyContent: 'center'
            }}
            onPress={() => setIsAutoWizardVisible(true)}
          >
            <Text style={{ color: '#6A1B9A', fontWeight: 'bold', fontSize: 13 }}>
              {t('autoGroupBtn')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsSummaryModal(true)}>
            <Text style={styles.summaryBtnText}>{t('summaryBtn')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 60 }} keyboardShouldPersistTaps="always">
        <View style={styles.leagueSection}>
          <TouchableOpacity
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: allowLeagueSelfScore ? '#E8F5E9' : '#f5f5f5',
              borderWidth: 1,
              borderColor: allowLeagueSelfScore ? '#81C784' : '#ddd',
              borderRadius: 10,
              paddingVertical: 10,
              paddingHorizontal: 12,
              marginBottom: 14
            }}
            onPress={() => toggleSelfScorePermission?.('league')}
          >
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: 'bold',
                  color: allowLeagueSelfScore ? '#2E7D32' : '#555'
                }}
              >
                {t('leagueSelfScoreToggleTitle')}
              </Text>
              <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                {allowLeagueSelfScore ? t('selfScoreToggleSubOn') : t('selfScoreToggleSubOff')}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: allowLeagueSelfScore ? '#2E7D32' : '#9e9e9e',
                paddingVertical: 5,
                paddingHorizontal: 12,
                borderRadius: 14
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#fff' }}>
                {allowLeagueSelfScore ? 'ON' : 'OFF'}
              </Text>
            </View>
          </TouchableOpacity>

          {isBracketLocked && (
            <View style={{ backgroundColor: '#FFF8E1', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#FFE082', marginBottom: 14 }}>
              <Text style={{ fontSize: 12, color: '#795548', fontWeight: 'bold', lineHeight: 18 }}>
                {t('bracketLockedBanner')}
              </Text>
            </View>
          )}

          {/* 대규모 인원 일괄 편성용 자동 조 편성 마법사 배너 버튼 */}
          <TouchableOpacity
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: '#F3E5F5',
              borderWidth: 1,
              borderColor: '#CE93D8',
              borderRadius: 10,
              paddingVertical: 11,
              paddingHorizontal: 14,
              marginBottom: 14
            }}
            onPress={() => setIsAutoWizardVisible(true)}
          >
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#4A148C' }}>
                {t('wizBannerTitle')}
              </Text>
              <Text style={{ fontSize: 11, color: '#6A1B9A', marginTop: 2 }}>
                {t('wizBannerDesc')}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: '#6A1B9A',
                paddingVertical: 6,
                paddingHorizontal: 11,
                borderRadius: 8
              }}
            >
              <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>{t('wizOpenBtn')}</Text>
            </View>
          </TouchableOpacity>

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>{t('groupRosterTitle', { groupName: activeSession?.name || '' })}</Text>
            {!isBracketLocked && (
              <TouchableOpacity onPress={deleteActiveSession}>
                <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
              </TouchableOpacity>
            )}
          </View>

          {!isBracketLocked && (
            <>
              <Text style={[styles.sectionTitle, { marginTop: 10 }]}>{t('loadFromDb')}</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: 10, maxHeight: 50 }}
                contentContainerStyle={{ alignItems: 'center' }}
              >
                <TouchableOpacity
                  style={[styles.clubTab, !clubFilter && styles.clubTabActive]}
                  onPress={() => setClubFilter(null)}
                >
                  <Text style={[styles.clubTabText, !clubFilter && styles.clubTabTextActive]}>{t('all')}</Text>
                </TouchableOpacity>
                {clubs.map((c) => (
                  <TouchableOpacity
                    key={c}
                    style={[styles.clubTab, clubFilter === c && styles.clubTabActive]}
                    onPress={() => setClubFilter(c)}
                  >
                    <Text style={[styles.clubTabText, clubFilter === c && styles.clubTabTextActive]}>
                      {getDisplayClubName(c, t)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <Text style={styles.infoText}>{t('swipeInstruction')}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 15, paddingBottom: 5 }}>
                {availablePlayers.length === 0 ? (
                  <Text style={{ color: '#999', marginVertical: 10 }}>{t('noAvailablePlayers')}</Text>
                ) : (
                  availablePlayers.map((pName) => (
                    <TouchableOpacity key={`avail-${pName}`} style={[styles.inactiveTag, { marginBottom: 0 }]} onPress={() => addPlayer(pName)}>
                      <Text style={{ color: '#555' }}>{pName} +</Text>
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            </>
          )}

          <Text style={[styles.sectionTitle, { marginTop: 8 }]}>
            {t('confirmedPlayers', { groupName: activeSession?.name || '', count: leaguePlayers.length })}
          </Text>
          <View style={[styles.tagWrap, { minHeight: 50, padding: 10, backgroundColor: '#f9f9f9', borderRadius: 8 }]}>
            {leaguePlayers.length === 0 ? <Text style={{ color: '#999' }}>{t('noSelectedPlayers')}</Text> : null}
            {leaguePlayers.map((p) => (
              <TouchableOpacity
                key={`selected-${p}`}
                disabled={isBracketLocked}
                style={[styles.tag, isBracketLocked && { opacity: 0.85 }]}
                onPress={() => removePlayer(p)}
              >
                <Text>{isBracketLocked ? p : `${p} ✕`}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {matches.length > 0 ? (
            <View style={{ flexDirection: 'row', marginTop: 20, gap: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, backgroundColor: '#34A853' }]}
                onPress={() => setViewMode('board')}
              >
                <Text style={styles.genBtnText}>{t('enterBoardBtn', { groupName: activeSession?.name || '' })}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.genBtn, { backgroundColor: '#EA4335' }]} onPress={resetMatches}>
                <Text style={styles.genBtnText}>{t('resetBoardBtn')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={[styles.genBtn, { marginTop: 20 }]} onPress={generateSchedule}>
              <Text style={styles.genBtnText}>{t('genMatchesBtn')}</Text>
            </TouchableOpacity>
          )}

          {/* 대진표 완료 후에도 항상 선택 가능한 순위 산정 기준 (승점제 / 승패제) */}
          <Text style={[styles.sectionTitle, { marginTop: 28 }]}>{t('rankingMethodTitle')}</Text>
          <View style={styles.radioGroup}>
            <TouchableOpacity
              style={[styles.radioBtn, rankingSystem === 'points' && styles.radioBtnActive]}
              onPress={() => setRankingSystem('points')}
            >
              <Text style={[styles.radioText, rankingSystem === 'points' && styles.radioTextActive]}>
                {t('rankPoints')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.radioBtn, rankingSystem === 'wins' && styles.radioBtnActive]}
              onPress={() => setRankingSystem('wins')}
            >
              <Text style={[styles.radioText, rankingSystem === 'wins' && styles.radioTextActive]}>
                {t('rankWins')}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={{ marginTop: 24, borderTopWidth: 1, borderColor: '#eee', paddingTop: 18 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.sectionTitle}>{t('savedGroupsInfo')}</Text>
              <TouchableOpacity style={styles.saveGroupBtn} onPress={saveTemplate}>
                <Text style={styles.saveGroupBtnText}>{t('saveCurrentList')}</Text>
              </TouchableOpacity>
            </View>
            {savedTemplates.length === 0 ? (
              <Text style={{ color: '#999', textAlign: 'center', padding: 10 }}>{t('noSavedGroups')}</Text>
            ) : (
              savedTemplates.map((template, index) => (
                <View key={template.id} style={styles.groupRow}>
                  <Text style={styles.groupName}>{t('template', { index: index + 1 })}</Text>
                  <Text style={styles.groupPlayers} numberOfLines={2}>
                    {template.players.join(', ')}
                  </Text>
                  <View style={styles.groupActionBtnWrap}>
                    {!isBracketLocked && (
                      <TouchableOpacity style={styles.groupLoadBtn} onPress={() => loadTemplate(template.players)}>
                        <Text style={styles.groupActionText}>{t('load')}</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={styles.groupDelBtn} onPress={() => deleteTemplate(template.id)}>
                      <Text style={styles.groupActionText}>{t('delete')}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </View>
        </View>
      </ScrollView>

      {renderSummaryModal()}

      {/* 동호회 분산 & 부수 균등 자동 조 편성 마법사 모달 */}
      <AutoGroupWizardModal
        visible={isAutoWizardVisible}
        onClose={() => setIsAutoWizardVisible(false)}
        globalPlayers={globalPlayers}
        activeTournament={activeTournament}
        sessions={sessions}
        onApplyGroups={(nextSessions, firstNewId) => {
          setSessions(nextSessions);
          if (firstNewId) {
            setActiveSessionId(firstNewId);
          } else if (nextSessions.length > 0) {
            setActiveSessionId(nextSessions[0].id);
          }
          setViewMode('setup');
        }}
      />

      {renderRenameSessionModal()}

      {/* 조 추가 모달 */}
      {isAddSessionModal && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsAddSessionModal(false)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 24 }]}>
              <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, width: '100%', marginBottom: 20 }]}
                placeholder={t('groupNamePlaceholder')}
                placeholderTextColor="#999"
                value={sessionNameInput}
                onChangeText={setSessionNameInput}
                maxLength={15}
              />
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={() => setIsAddSessionModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={addNewSession}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}