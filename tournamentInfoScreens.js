// tournamentInfoScreens.js — 대회 상단 4대 메뉴(메인·신청/조회/수정·전체 대진표 현황·대회보기), 대회 개설/수정 모달, 참가 신청 및 승인(선수 DB 자동 등록), 조별 편성 현황표

import React, { useState, useEffect, useMemo, useRef, useContext } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  Image,
  Alert,
  ActivityIndicator,
  Keyboard,
  Platform,
  Linking,
  useWindowDimensions
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as MediaLibrary from 'expo-media-library';
import { collection, doc, getDoc, getDocs, onSnapshot } from 'firebase/firestore';
import { db } from './firebaseConfig';
import {
  DEFAULT_CLUB_KEY,
  computeDdayLabel,
  copyTextToClipboard,
  toSafeDocId,
  parseDeadlineMs,
  getRegistrationCloseState,
  compressImageOnWeb,
  captureViewToImage,
  downloadImageOnWeb,
  printViewOnWeb,
  shareTextSafe,
  getDisplayClubName,
  normalizeName,
  normalizePlayerRecord,
  PLAYER_GRADES,
  splitPlayerNameAndGrade,
  formatPlayerShortName,
  formatPlayerDbLabel,
  extractPhoneLast4,
  sortPlayers,
  createDefaultTourneyDetails,
  deserializeRoundsFromFirestore,
  calculateStandingsData,
  getMatchKey,
  extractTournamentDivisionRanking,
  TranslationContext,
  AuthContext,
  TournamentContext,
  styles,
  showNotice,
  confirmAction,
  hasDecimalGradeError,
  parseStrictPublicGrade,
  stripGradeSuffix
} from './appUtils';
import { formatTeamWithMembers, extractTeamBracketDocsForStructure } from './src/team/teamDivisionUtils';
import { calculateStandingsWithExceptions } from './src/team/dayOfExceptionUtils';
import { extractLeagueMatches } from './src/team/firestoreOptimizedUtils';
import CertificatePrintModal from './src/team/CertificatePrintModal';
import TournamentScheduleModal from './src/team/TournamentScheduleModal';
import {
  LUNCH_MODES,
  computeScheduleTimeline,
  formatDurationKorean,
  buildScheduleShareText
} from './src/team/tournamentScheduleUtils';

// =========================================================
// 1. 대회 상세 상단 4대 메뉴 네비게이션 바
//    (1. 메인 | 2. 신청 / 조회 / 수정 | 3. 전체 대진표 현황 | 4. 대회보기)
// =========================================================
export function TournamentTopNavBar({
  activeTab,
  onSelectTab,
  onBackToList,
  tournamentName,
  pendingCount = 0,
  isClosed,
  isEnhancedTournament,
  enableTableBoard
}) {
  const { t, lang } = useContext(TranslationContext);
  const { width: winWidth } = useWindowDimensions();
  const isWideNav = winWidth >= 780;
  const authCtx = useContext(AuthContext) || {};
  const tourneyCtx = useContext(TournamentContext) || {};
  const closed = isClosed !== undefined ? Boolean(isClosed) : Boolean(tourneyCtx.isTournamentClosed);
  const isEnhanced =
    isEnhancedTournament !== undefined
      ? Boolean(isEnhancedTournament)
      : Boolean(tourneyCtx.isEnhancedTournament);
  const hasTableBoard =
    enableTableBoard !== undefined
      ? Boolean(enableTableBoard)
      : Boolean(tourneyCtx.activeTournament?.enableTableBoard || tourneyCtx.activeTournament?.details?.enableTableBoard);
  const isAdmin = Boolean(authCtx.isSuperAdmin || authCtx.isAdmin);
  const isViewerOnly = !isAdmin && !authCtx.isStaffScorer && !authCtx.isPlayerScorer;
  const regCloseState = getRegistrationCloseState(tourneyCtx.activeTournament);
  const isRegTabLockedForGuest =
    !isAdmin && (closed || (regCloseState.isRegClosed && regCloseState.isEditClosed));

  const formatSyncClock = (ms) => {
    if (!ms) return '';
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  const isEn = lang === 'en';
  const tabs = [
    ...(authCtx.isPlayerScorer
      ? [{ key: 'myHome', icon: '🎯', label: isEn ? 'My Matches' : '내 경기 홈', shortLabel: isEn ? 'My Home' : '내 경기', badgeCount: 0 }]
      : []),
    { key: 'overview', icon: '🏠', label: t('navOverview'), shortLabel: isEn ? 'Home' : '메인', badgeCount: 0 },
    {
      key: 'registration',
      icon: isRegTabLockedForGuest ? '🔒' : '✍️',
      label: isRegTabLockedForGuest
        ? (isEn ? 'Closed' : '신청·조회 마감')
        : !closed && pendingCount > 0
        ? t('navRegistrationPending', { count: pendingCount })
        : t('navRegistration'),
      shortLabel: isRegTabLockedForGuest ? (isEn ? 'Closed' : '접수마감') : (isEn ? 'Reg' : '신청·조회'),
      badgeCount: !closed && pendingCount > 0 ? pendingCount : 0,
      locked: isRegTabLockedForGuest
    },
    ...(isAdmin && isEnhanced && !closed
      ? [{ key: 'operation', icon: '🧩', label: t('navOperation'), shortLabel: isEn ? 'Setup' : '구조·매칭', badgeCount: 0 }]
      : []),
    { key: 'bracketOverview', icon: '📊', label: t('navBracketOverview'), shortLabel: isEn ? 'Draws' : '대진현황', badgeCount: 0 },
    { key: 'play', icon: '🏓', label: t('navPlay'), shortLabel: isEn ? 'Play' : '대회보기', badgeCount: 0 },
    ...(hasTableBoard
      ? [{ key: 'tableBoard', icon: '📋', label: t('navTableBoard'), shortLabel: isEn ? 'Tables' : '테이블', badgeCount: 0 }]
      : []),
    { key: 'results', icon: '🏆', label: t('navResults'), shortLabel: isEn ? 'Results' : '결과', badgeCount: 0 }
  ];

  return (
    <View
      style={{
        backgroundColor: '#FFFFFF',
        borderBottomWidth: 1,
        borderColor: '#E2E8F0',
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.04,
        shadowRadius: 5,
        elevation: 2
      }}
    >
      <View style={{ width: '100%', maxWidth: 1040, alignSelf: 'center' }}>
        {/* 최상단 대회 제목 & 목록 복귀 헤더 */}
        <View style={[styles.header, { paddingVertical: 10, paddingHorizontal: 14, borderBottomWidth: 0 }]}>
          <TouchableOpacity
            onPress={onBackToList}
            style={{
              backgroundColor: '#F1F5F9',
              borderWidth: 1,
              borderColor: '#E2E8F0',
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: 999
            }}
          >
            <Text style={{ fontSize: 12.5, color: '#1E293B', fontWeight: '700' }}>
              {t('backToTournaments')}
            </Text>
          </TouchableOpacity>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8 }}>
            <Text
              numberOfLines={1}
              style={[styles.headerTitle, { fontSize: 16.5, fontWeight: '800', flexShrink: 1 }]}
            >
              {tournamentName || t('tourneyDetailDefault')}
            </Text>
            {closed && (
              <View style={styles.statusBadgeClosed}>
                <Text style={{ fontSize: 10, fontWeight: '700', color: '#FFFFFF' }}>
                  {t('closedBadge')}
                </Text>
              </View>
            )}
          </View>
          {closed ? (
            <View style={{ width: 64 }} />
          ) : authCtx.isPlayerScorer ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: '#ECFDF5',
                borderWidth: 1,
                borderColor: '#6EE7B7',
                borderRadius: 999,
                paddingLeft: 8,
                paddingRight: 5,
                paddingVertical: 3,
                gap: 5,
                flexShrink: 0
              }}
            >
              <Text
                numberOfLines={1}
                style={{ fontSize: 11, fontWeight: '800', color: '#047857', maxWidth: 96 }}
              >
                🎯 {authCtx.playerScorer?.name}
              </Text>
              {authCtx.openPlayerProfileModal && (
                <TouchableOpacity
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderWidth: 1,
                    borderColor: '#93C5FD',
                    paddingVertical: 2.5,
                    paddingHorizontal: 7,
                    borderRadius: 999
                  }}
                  onPress={() => authCtx.openPlayerProfileModal()}
                >
                  <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#1D4ED8' }}>
                    정보수정
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={{ paddingHorizontal: 4, paddingVertical: 2 }}
                onPress={() =>
                  confirmAction(
                    t('notice'),
                    t('playerLogoutConfirm', { name: authCtx.playerScorer?.name || '' }),
                    () => authCtx.logoutPlayerScorer?.(),
                    t('confirm'),
                    t('cancel')
                  )
                }
              >
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#047857' }}>✕</Text>
              </TouchableOpacity>
            </View>
          ) : !authCtx.isAdmin && !authCtx.isStaffScorer && authCtx.openLoginModal ? (
            <TouchableOpacity
              style={{
                backgroundColor: '#ECFDF5',
                borderWidth: 1,
                borderColor: '#6EE7B7',
                paddingVertical: 5,
                paddingHorizontal: 9,
                borderRadius: 999,
                flexShrink: 1,
                maxWidth: '52%'
              }}
              onPress={() => authCtx.openLoginModal('player')}
            >
              <Text numberOfLines={1} style={{ fontSize: 10.5, fontWeight: '700', color: '#047857' }}>
                {t('playerQuickLoginBtn')}
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 64 }} />
          )}
        </View>

        {/* 반응형 균등 배치 세그먼트 탭 바 (모바일: 좌우 균등 아이콘+라벨 세로 배치 / PC: 가로 1줄 균등 배치) */}
        <View
          style={{
            marginHorizontal: isWideNav ? 12 : 10,
            marginBottom: 8,
            flexDirection: 'row',
            alignItems: 'stretch',
            backgroundColor: '#EEF2F7',
            padding: 4,
            borderRadius: 13,
            borderWidth: 1,
            borderColor: '#E2E8F0',
            gap: isWideNav ? 4 : 3
          }}
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.key;
            const mobileFontSize = tabs.length >= 7 && winWidth < 400 ? 9.5 : 10.5;
            return (
              <TouchableOpacity
                key={tab.key}
                activeOpacity={0.8}
                style={[
                  styles.topNavTab,
                  {
                    flex: 1,
                    minWidth: 0,
                    position: 'relative',
                    flexDirection: isWideNav ? 'row' : 'column',
                    paddingHorizontal: isWideNav ? 8 : 2,
                    paddingVertical: isWideNav ? 9 : 7,
                    gap: isWideNav ? 5 : 3
                  },
                  isActive && styles.topNavTabActive,
                  tab.locked && { opacity: 0.48 }
                ]}
                onPress={() => {
                  if (tab.locked) {
                    showNotice(
                      isEn ? 'Registration Closed' : '접수 · 조회 마감 안내',
                      isEn
                        ? 'Registration and lookup are closed for this tournament.'
                        : '참가 신청 및 신청 조회가 모두 마감되어 접근할 수 없습니다.\n대진현황 또는 대회보기를 이용해 주세요.'
                    );
                    return;
                  }
                  onSelectTab(tab.key);
                }}
              >
                <Text style={{ fontSize: isWideNav ? 13 : 16, lineHeight: isWideNav ? 16 : 19 }}>
                  {tab.icon}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.topNavTabText,
                    {
                      fontSize: isWideNav ? 12.5 : mobileFontSize,
                      fontWeight: isActive ? '800' : '700',
                      letterSpacing: isWideNav ? 0 : -0.3
                    },
                    isActive && styles.topNavTabTextActive
                  ]}
                >
                  {isWideNav ? tab.label : tab.shortLabel}
                </Text>
                {!isWideNav && tab.badgeCount > 0 && (
                  <View
                    style={{
                      position: 'absolute',
                      top: 2,
                      right: 3,
                      backgroundColor: '#DC2626',
                      borderRadius: 999,
                      minWidth: 15,
                      height: 15,
                      paddingHorizontal: 3.5,
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Text style={{ fontSize: 9, fontWeight: '800', color: '#FFFFFF' }}>
                      {tab.badgeCount > 99 ? '99+' : tab.badgeCount}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* v10-1 최적화: 관전자 전용 수동 새로고침(getDoc) & 실시간 ON/OFF 절감 바 */}
      {isViewerOnly && !closed && typeof tourneyCtx.refreshActiveTournament === 'function' && (
        <View
          style={{
            backgroundColor: '#F8FAFC',
            borderTopWidth: 1,
            borderColor: '#E2E8F0',
            paddingVertical: 6,
            paddingHorizontal: 14
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 1040,
              alignSelf: 'center',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8
            }}
          >
            <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '600' }}>
              {tourneyCtx.viewerLiveSync
                ? '● 실시간 자동 동기화 중'
                : `절약 모드(수동 갱신)${tourneyCtx.lastTourneySyncAt ? ` · ${formatSyncClock(tourneyCtx.lastTourneySyncAt)}` : ''}`}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TouchableOpacity
                disabled={Boolean(tourneyCtx.tourneyRefreshing)}
                style={{
                  backgroundColor: '#0284C7',
                  paddingVertical: 4,
                  paddingHorizontal: 10,
                  borderRadius: 999,
                  opacity: tourneyCtx.tourneyRefreshing ? 0.65 : 1
                }}
                onPress={() => tourneyCtx.refreshActiveTournament?.()}
              >
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#FFFFFF' }}>
                  {tourneyCtx.tourneyRefreshing ? t('savingInProgress') : t('refreshBoardBtn')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  backgroundColor: tourneyCtx.viewerLiveSync ? '#059669' : '#E2E8F0',
                  paddingVertical: 4,
                  paddingHorizontal: 9,
                  borderRadius: 999
                }}
                onPress={() => tourneyCtx.toggleViewerLiveSync?.()}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: tourneyCtx.viewerLiveSync ? '#FFFFFF' : '#334155'
                  }}
                >
                  {tourneyCtx.viewerLiveSync ? t('liveSyncOn') : t('liveSyncOff')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {closed && (
        <View style={styles.closedBannerBar}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: '#F8FAFC', textAlign: 'center' }}>
            {t('tourneyClosedBanner')}
          </Text>
        </View>
      )}
    </View>
  );
}

// =========================================================
// 2. 새 대회 개설 / 대회 현황 수정 공용 폼 모달 (운영자 이상 전용)
// =========================================================
export function TournamentFormModal({ visible, onClose, initialData, onSubmit }) {
  const { t } = useContext(TranslationContext);
  const initDetails = useMemo(
    () => ({
      ...createDefaultTourneyDetails(),
      ...(initialData?.details || {})
    }),
    [initialData]
  );

  const [name, setName] = useState(initialData?.name || '');
  const [summary, setSummary] = useState(initDetails.summary || '');
  const [eventDate, setEventDate] = useState(initDetails.eventDate || '');
  const [regPeriod, setRegPeriod] = useState(initDetails.regPeriod || '');
  const [venue, setVenue] = useState(initDetails.venue || '');
  const [address, setAddress] = useState(initDetails.address || '');
  const [host, setHost] = useState(initDetails.host || '');
  const [organizer, setOrganizer] = useState(initDetails.organizer || '');
  const [sponsor, setSponsor] = useState(initDetails.sponsor || '');
  const [supporter, setSupporter] = useState(initDetails.supporter || '');
  const [entryFee, setEntryFee] = useState(initDetails.entryFee || '');
  const [bankAccount, setBankAccount] = useState(initDetails.bankAccount || '');
  const [contactInfo, setContactInfo] = useState(initDetails.contactInfo || '');
  const [events, setEvents] = useState(initDetails.events || '');
  const [matchFormat, setMatchFormat] = useState(initDetails.matchFormat || '');
  const [eligibility, setEligibility] = useState(initDetails.eligibility || '');
  const [awards, setAwards] = useState(initDetails.awards || '');
  const [posterImage, setPosterImage] = useState(initDetails.posterImage || '');
  const [guideLink, setGuideLink] = useState(initDetails.guideLink || '');
  const [attachmentNote, setAttachmentNote] = useState(initDetails.attachmentNote || '');
  const [allowPlayerSelfScore, setAllowPlayerSelfScore] = useState(
    initDetails.allowPlayerSelfScore !== false
  );
  const [selfScoreLockMinutes, setSelfScoreLockMinutes] = useState(
    initDetails.selfScoreLockMinutes !== undefined ? Number(initDetails.selfScoreLockMinutes) : 5
  );
  const [registrationClosed, setRegistrationClosed] = useState(
    Boolean(initialData?.registrationClosed ?? initDetails.registrationClosed)
  );
  const [registrationEditClosed, setRegistrationEditClosed] = useState(
    Boolean(initialData?.registrationEditClosed ?? initDetails.registrationEditClosed)
  );
  const [registrationDeadline, setRegistrationDeadline] = useState(
    String(initialData?.registrationDeadline ?? initDetails.registrationDeadline ?? '')
  );
  const [registrationEditDeadline, setRegistrationEditDeadline] = useState(
    String(initialData?.registrationEditDeadline ?? initDetails.registrationEditDeadline ?? '')
  );
  const [enableTableBoard, setEnableTableBoard] = useState(
    Boolean(initialData?.enableTableBoard ?? initDetails.enableTableBoard)
  );

  // 모달 열릴 때마다 최신 initialData 동기화
  React.useEffect(() => {
    if (visible) {
      const d = {
        ...createDefaultTourneyDetails(),
        ...(initialData?.details || {})
      };
      setName(initialData?.name || '');
      setSummary(d.summary || '');
      setEventDate(d.eventDate || '');
      setRegPeriod(d.regPeriod || '');
      setVenue(d.venue || '');
      setAddress(d.address || '');
      setHost(d.host || '');
      setOrganizer(d.organizer || '');
      setSponsor(d.sponsor || '');
      setSupporter(d.supporter || '');
      setEntryFee(d.entryFee || '');
      setBankAccount(d.bankAccount || '');
      setContactInfo(d.contactInfo || '');
      setEvents(d.events || '');
      setMatchFormat(d.matchFormat || '');
      setEligibility(d.eligibility || '');
      setAwards(d.awards || '');
      setPosterImage(d.posterImage || '');
      setGuideLink(d.guideLink || '');
      setAttachmentNote(d.attachmentNote || '');
      if (initialData?.id && d.hasSeparatePoster && !d.posterImage) {
        getDoc(doc(db, 'tournaments', initialData.id, 'assets', 'poster'))
          .then((snap) => {
            if (snap.exists() && snap.data()?.posterImage) {
              setPosterImage(snap.data().posterImage);
            }
          })
          .catch(() => {});
      }
      setAllowPlayerSelfScore(d.allowPlayerSelfScore !== false);
      setSelfScoreLockMinutes(
        d.selfScoreLockMinutes !== undefined ? Number(d.selfScoreLockMinutes) : 5
      );
      setRegistrationClosed(Boolean(initialData?.registrationClosed ?? d.registrationClosed));
      setRegistrationEditClosed(Boolean(initialData?.registrationEditClosed ?? d.registrationEditClosed));
      setRegistrationDeadline(String(initialData?.registrationDeadline ?? d.registrationDeadline ?? ''));
      setRegistrationEditDeadline(String(initialData?.registrationEditDeadline ?? d.registrationEditDeadline ?? ''));
      setEnableTableBoard(Boolean(initialData?.enableTableBoard ?? d.enableTableBoard));
    }
  }, [visible, initialData]);

  // 대회 요강 / 포스터 이미지 첨부 (Expo SDK 54 표준 API + 웹 자동 리사이즈 압축)
  const handlePickImage = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.5,
        base64: Platform.OS !== 'web'
      });
      if (!res.canceled && res.assets && res.assets[0]) {
        const asset = res.assets[0];
        if (Platform.OS === 'web') {
          const rawSrc = asset.uri || (asset.base64 ? `data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}` : '');
          if (!rawSrc) return;
          const compressed = await compressImageOnWeb(rawSrc, 1200, 0.72);
          if (compressed.length > 520000) {
            showNotice(t('imgSizeAlertTitle'), t('imgSizeCompressedTooBig'));
            return;
          }
          setPosterImage(compressed);
        } else if (asset.base64) {
          if (asset.base64.length > 520000) {
            showNotice(t('imgSizeAlertTitle'), t('imgSizeTooBig'));
            return;
          }
          const mime = asset.mimeType || 'image/jpeg';
          setPosterImage(`data:${mime};base64,${asset.base64}`);
        } else if (asset.uri) {
          setPosterImage(asset.uri);
        }
      }
    } catch (e) {
      console.error('Image picker error:', e);
      showNotice(t('error'), t('imgLoadErr', { msg: e?.message || '' }));
    }
  };

  const handleSave = () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      showNotice(t('inputCheckTitle'), t('enterTourneyName'));
      return;
    }
    const cleanRegDl = registrationDeadline.trim();
    const cleanEditDl = registrationEditDeadline.trim();
    if (cleanRegDl && parseDeadlineMs(cleanRegDl) === null) {
      showNotice(t('inputCheckTitle'), t('regDeadlineInvalidMsg'));
      return;
    }
    if (cleanEditDl && parseDeadlineMs(cleanEditDl) === null) {
      showNotice(t('inputCheckTitle'), t('regDeadlineInvalidMsg'));
      return;
    }
    onSubmit({
      name: trimmedName,
      details: {
        summary: summary.trim(),
        eventDate: eventDate.trim(),
        regPeriod: regPeriod.trim(),
        venue: venue.trim(),
        address: address.trim(),
        host: host.trim(),
        organizer: organizer.trim(),
        sponsor: sponsor.trim(),
        supporter: supporter.trim(),
        entryFee: entryFee.trim(),
        bankAccount: bankAccount.trim(),
        contactInfo: contactInfo.trim(),
        events: events.trim(),
        matchFormat: matchFormat.trim(),
        eligibility: eligibility.trim(),
        awards: awards.trim(),
        posterImage,
        guideLink: guideLink.trim(),
        attachmentNote: attachmentNote.trim(),
        allowPlayerSelfScore,
        allowLeagueSelfScore: allowPlayerSelfScore
          ? (initDetails.allowPlayerSelfScore !== false && initDetails.allowLeagueSelfScore !== undefined
              ? initDetails.allowLeagueSelfScore
              : true)
          : false,
        allowTourneySelfScore: allowPlayerSelfScore
          ? (initDetails.allowPlayerSelfScore !== false && initDetails.allowTourneySelfScore !== undefined
              ? initDetails.allowTourneySelfScore
              : true)
          : false,
        selfScoreLockMinutes: Number(selfScoreLockMinutes) || 0,
        registrationClosed,
        registrationEditClosed,
        registrationDeadline: cleanRegDl,
        registrationEditDeadline: cleanEditDl,
        registrationDeadlineMs: parseDeadlineMs(cleanRegDl),
        registrationEditDeadlineMs: parseDeadlineMs(cleanEditDl),
        enableTableBoard
      }
    });
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBg}>
        <View style={[styles.modalBox, { maxWidth: 640, width: '95%', maxHeight: '92%', padding: 18 }]}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              borderBottomWidth: 1,
              borderColor: '#eee',
              paddingBottom: 10,
              marginBottom: 12
            }}
          >
            <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#1A73E8' }}>
              {initialData ? t('formEditTitle') : t('formCreateTitle')}
            </Text>
            <TouchableOpacity onPress={onClose}>
              <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#888' }}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {/* 1. 기본 개요 */}
            <Text style={styles.infoSectionHeader}>{t('formSec1')}</Text>
            <Text style={styles.fieldLabel}>{t('formNameLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('formNamePlaceholder')}
              value={name}
              onChangeText={setName}
            />

            <Text style={styles.fieldLabel}>{t('formSummaryLabel')}</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder={t('formSummaryPlaceholder')}
              value={summary}
              onChangeText={setSummary}
            />

            {/* 2. 일시 및 장소 */}
            <Text style={styles.infoSectionHeader}>{t('formSec2')}</Text>
            <Text style={styles.fieldLabel}>{t('formEventDateLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('formEventDatePlaceholder')}
              value={eventDate}
              onChangeText={setEventDate}
            />

            <Text style={styles.fieldLabel}>{t('formRegPeriodLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('formRegPeriodPlaceholder')}
              value={regPeriod}
              onChangeText={setRegPeriod}
            />

            <Text style={styles.fieldLabel}>{t('formVenueLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('formVenuePlaceholder')}
              value={venue}
              onChangeText={setVenue}
            />

            <Text style={styles.fieldLabel}>{t('formAddressLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('formAddressPlaceholder')}
              value={address}
              onChangeText={setAddress}
            />

            {/* 3. 주최·주관·후원·협찬 */}
            <Text style={styles.infoSectionHeader}>{t('formSec3')}</Text>
            <Text style={styles.fieldLabel}>{t('formHostLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder={t('formHostPlaceholder')}
              value={host}
              onChangeText={setHost}
            />

            <Text style={styles.fieldLabel}>{t('formOrganizerLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder={t('formOrganizerPlaceholder')}
              value={organizer}
              onChangeText={setOrganizer}
            />

            <Text style={styles.fieldLabel}>{t('formSponsorLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder={t('formSponsorPlaceholder')}
              value={sponsor}
              onChangeText={setSponsor}
            />

            <Text style={styles.fieldLabel}>{t('formSupporterLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('formSupporterPlaceholder')}
              value={supporter}
              onChangeText={setSupporter}
            />

            {/* 4. 참가비 · 입금계좌 · 담당자 정보 */}
            <Text style={styles.infoSectionHeader}>{t('formSec4')}</Text>
            <Text style={styles.fieldLabel}>{t('formEntryFeeLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder={t('formEntryFeePlaceholder')}
              value={entryFee}
              onChangeText={setEntryFee}
            />

            <Text style={styles.fieldLabel}>{t('formBankLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder={t('formBankPlaceholder')}
              value={bankAccount}
              onChangeText={setBankAccount}
            />

            <Text style={styles.fieldLabel}>{t('formContactLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('formContactPlaceholder')}
              value={contactInfo}
              onChangeText={setContactInfo}
            />

            {/* 5. 경기종목 · 방식 · 참가자격 · 시상 */}
            <Text style={styles.infoSectionHeader}>{t('formSec5')}</Text>
            <Text style={styles.fieldLabel}>{t('formEventsLabel')}</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder={t('formEventsPlaceholder')}
              value={events}
              onChangeText={setEvents}
            />

            <Text style={styles.fieldLabel}>{t('formFormatLabel')}</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder={t('formFormatPlaceholder')}
              value={matchFormat}
              onChangeText={setMatchFormat}
            />

            <Text style={styles.fieldLabel}>{t('formEligibilityLabel')}</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder={t('formEligibilityPlaceholder')}
              value={eligibility}
              onChangeText={setEligibility}
            />

            <Text style={styles.fieldLabel}>{t('formAwardsLabel')}</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder={t('formAwardsPlaceholder')}
              value={awards}
              onChangeText={setAwards}
            />

            {/* 테이블 현황 관리(코트 배정판) 운영 ON/OFF */}
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: 12,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: enableTableBoard ? '#2563EB' : '#ddd',
                backgroundColor: enableTableBoard ? '#EFF6FF' : '#f8f9fa',
                marginBottom: 14
              }}
              onPress={() => setEnableTableBoard((v) => !v)}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: 'bold',
                    color: enableTableBoard ? '#1D4ED8' : '#444'
                  }}
                >
                  {t('formEnableTableBoardTitle')}
                </Text>
                <Text style={{ fontSize: 11, color: '#555', marginTop: 3, lineHeight: 16 }}>
                  {t('formEnableTableBoardDesc')}
                </Text>
              </View>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: 'bold',
                  color: enableTableBoard ? '#1D4ED8' : '#888'
                }}
              >
                {enableTableBoard ? 'ON' : 'OFF'}
              </Text>
            </TouchableOpacity>

            {/* 참가 선수 본인 경기 점수 입력 허용 ON/OFF */}
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: 12,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: allowPlayerSelfScore ? '#34A853' : '#ddd',
                backgroundColor: allowPlayerSelfScore ? '#EAF3DE' : '#f8f9fa',
                marginBottom: 14
              }}
              onPress={() => setAllowPlayerSelfScore((v) => !v)}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: 'bold',
                    color: allowPlayerSelfScore ? '#2E7D32' : '#444'
                  }}
                >
                  {t('formAllowSelfScoreTitle')}
                </Text>
                <Text style={{ fontSize: 11, color: '#555', marginTop: 3, lineHeight: 16 }}>
                  {t('formAllowSelfScoreDesc')}
                </Text>
              </View>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: 'bold',
                  color: allowPlayerSelfScore ? '#2E7D32' : '#888'
                }}
              >
                {allowPlayerSelfScore ? 'ON' : 'OFF'}
              </Text>
            </TouchableOpacity>

            {/* 참가자 점수 입력 후 자동 잠금 시간 (기본 5분 · 하이브리드) */}
            {allowPlayerSelfScore && (
              <View
                style={{
                  backgroundColor: '#F8FAFC',
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                  borderRadius: 10,
                  padding: 12,
                  marginBottom: 14
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A', marginBottom: 4 }}>
                  {t('formAutoLockTitle')}
                </Text>
                <Text style={{ fontSize: 11, color: '#64748B', lineHeight: 16, marginBottom: 10 }}>
                  {t('formAutoLockDesc')}
                </Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {[
                    { val: 0, label: t('autoLockOffVal') },
                    { val: 3, label: t('autoLockMinutesVal', { mins: 3 }) },
                    { val: 5, label: t('autoLockMinutesVal', { mins: 5 }) },
                    { val: 10, label: t('autoLockMinutesVal', { mins: 10 }) }
                  ].map((opt) => {
                    const active = Number(selfScoreLockMinutes) === opt.val;
                    return (
                      <TouchableOpacity
                        key={`lock-opt-${opt.val}`}
                        style={{
                          flex: 1,
                          paddingVertical: 8,
                          borderRadius: 8,
                          borderWidth: 1,
                          alignItems: 'center',
                          backgroundColor: active ? '#2563EB' : '#FFFFFF',
                          borderColor: active ? '#2563EB' : '#CBD5E1'
                        }}
                        onPress={() => setSelfScoreLockMinutes(opt.val)}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: '700',
                            color: active ? '#FFFFFF' : '#475569'
                          }}
                        >
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            {/* 참가신청 마감 & 신청조회·수정 마감 설정 */}
            <View
              style={{
                backgroundColor: '#F8FAFC',
                borderWidth: 1,
                borderColor: '#CBD5E1',
                borderRadius: 10,
                padding: 12,
                marginBottom: 14
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A', marginBottom: 8 }}>
                🔒 참가신청 · 신청조회/수정 마감 설정
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: 10,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: registrationClosed ? '#FCA5A5' : '#86EFAC',
                    backgroundColor: registrationClosed ? '#FEF2F2' : '#F0FDF4'
                  }}
                  onPress={() => setRegistrationClosed((v) => !v)}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: registrationClosed ? '#B91C1C' : '#047857' }}>
                    참가신청
                  </Text>
                  <Text style={{ fontSize: 11, fontWeight: '800', color: registrationClosed ? '#DC2626' : '#059669' }}>
                    {registrationClosed ? '마감' : '진행중'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: 10,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: registrationEditClosed ? '#FCD34D' : '#86EFAC',
                    backgroundColor: registrationEditClosed ? '#FFFBEB' : '#F0FDF4'
                  }}
                  onPress={() => setRegistrationEditClosed((v) => !v)}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: registrationEditClosed ? '#B45309' : '#047857' }}>
                    조회·수정
                  </Text>
                  <Text style={{ fontSize: 11, fontWeight: '800', color: registrationEditClosed ? '#D97706' : '#059669' }}>
                    {registrationEditClosed ? '마감' : '허용중'}
                  </Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.fieldLabel}>참가신청 자동 마감 일시 (예: 2026-12-25 18:00)</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 8, backgroundColor: '#FFF' }]}
                placeholder="비워두면 자동 마감 없음"
                value={registrationDeadline}
                onChangeText={setRegistrationDeadline}
              />
              <Text style={styles.fieldLabel}>조회·수정 자동 마감 일시 (예: 2026-12-26 23:59)</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 0, backgroundColor: '#FFF' }]}
                placeholder="비워두면 자동 마감 없음"
                value={registrationEditDeadline}
                onChangeText={setRegistrationEditDeadline}
              />
            </View>

            {/* 6. 대회 요강 이미지 및 파일 메모 첨부 */}
            <Text style={styles.infoSectionHeader}>{t('formSec6')}</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, paddingVertical: 11, backgroundColor: '#34A853' }]}
                onPress={handlePickImage}
              >
                <Text style={[styles.genBtnText, { fontSize: 13 }]}>
                  {t('formPickPosterBtn')}
                </Text>
              </TouchableOpacity>
              {Boolean(posterImage) && (
                <TouchableOpacity
                  style={[
                    styles.genBtn,
                    { paddingVertical: 11, paddingHorizontal: 14, backgroundColor: '#EA4335' }
                  ]}
                  onPress={() => setPosterImage('')}
                >
                  <Text style={[styles.genBtnText, { fontSize: 13 }]}>{t('formDeletePosterBtn')}</Text>
                </TouchableOpacity>
              )}
            </View>

            {Boolean(posterImage) && (
              <View
                style={{
                  alignItems: 'center',
                  backgroundColor: '#f8f9fa',
                  padding: 8,
                  borderRadius: 8,
                  marginBottom: 12,
                  borderWidth: 1,
                  borderColor: '#ddd'
                }}
              >
                <Image
                  source={{ uri: posterImage }}
                  style={{ width: '100%', height: 220, borderRadius: 6 }}
                  resizeMode="contain"
                />
              </View>
            )}

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <Text style={[styles.fieldLabel, { marginBottom: 0 }]}>{t('guideLinkLabel')}</Text>
              <TouchableOpacity
                onPress={() =>
                  showNotice(
                    '구글 드라이브 요강·문서 공유 방법',
                    '1. 구글 드라이브에 PDF·한글(HWP)·포스터 파일을 업로드합니다.\n2. 파일 우클릭 → [공유] → [일반 액세스]를 "링크가 있는 모든 사용자(뷰어)"로 변경합니다.\n3. [링크 복사]를 눌러 아래 입력칸에 붙여넣으면 참가자가 바로 열람할 수 있습니다.'
                  )
                }
              >
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#2563EB' }}>
                  {t('guideLinkHelpBtn')}
                </Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('guideLinkPlaceholder')}
              autoCapitalize="none"
              value={guideLink}
              onChangeText={setGuideLink}
            />

            <Text style={styles.fieldLabel}>{t('formAttachNoteLabel')}</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder={t('formAttachNotePlaceholder')}
              value={attachmentNote}
              onChangeText={setAttachmentNote}
            />
          </ScrollView>

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
            <TouchableOpacity
              style={[styles.genBtn, { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12 }]}
              onPress={onClose}
            >
              <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                {t('cancel')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.genBtn, { flex: 2, paddingVertical: 12 }]}
              onPress={handleSave}
            >
              <Text style={[styles.genBtnText, { fontSize: 15 }]}>
                {initialData ? t('formSaveEditBtn') : t('formCreateSubmitBtn')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// =========================================================
// 3. 메뉴 1: [메인] 대회 현황 페이지 (TournamentOverviewScreen)
// =========================================================
export function TournamentOverviewScreen({
  tournament,
  pendingCount: externalPendingCount = undefined,
  onUpdateTournamentInfo,
  onUpdateTournamentSchedule = null,
  onOpenInviteModal = null,
  onSelectTab,
  onBackToList
}) {
  const { t, lang } = useContext(TranslationContext);
  const { width: winWidth } = useWindowDimensions();
  const isWideOverview = winWidth >= 768;
  const authCtx = useContext(AuthContext) || {};
  const isAdmin = Boolean(authCtx.isSuperAdmin || authCtx.isAdmin);
  const isClosed = Boolean(tournament?.isClosed);
  const closeState = useMemo(() => getRegistrationCloseState(tournament), [tournament]);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [scheduleModalVisible, setScheduleModalVisible] = useState(false);
  const [scheduleCopied, setScheduleCopied] = useState(false);
  const [posterZoomVisible, setPosterZoomVisible] = useState(false);
  const [bankCopied, setBankCopied] = useState(false);

  const scheduleConfig = tournament?.tournamentSchedule || null;
  const hasSchedule = Boolean(
    scheduleConfig &&
      scheduleConfig.enabled !== false &&
      Array.isArray(scheduleConfig.items) &&
      scheduleConfig.items.length > 0
  );
  const scheduleTimeline = useMemo(
    () => (hasSchedule ? computeScheduleTimeline(scheduleConfig) : null),
    [hasSchedule, scheduleConfig]
  );

  const handleCopyScheduleText = async () => {
    if (!scheduleTimeline || !scheduleConfig) return;
    const text = buildScheduleShareText({
      tournamentName: tournament?.name || '',
      eventDate: details.eventDate || '',
      venue: details.venue || '',
      config: scheduleConfig,
      timeline: scheduleTimeline
    });
    try {
      await copyTextToClipboard(text);
      setScheduleCopied(true);
      setTimeout(() => setScheduleCopied(false), 2200);
    } catch (_) {
      shareTextSafe(text, `${tournament?.name || '대회'} 진행 시간표`);
    }
  };
  const [separatePosterUri, setSeparatePosterUri] = useState('');

  const details = useMemo(
    () => ({
      ...createDefaultTourneyDetails(),
      ...(tournament?.details || {})
    }),
    [tournament]
  );

  // 분리 저장된 포스터(tournaments/{id}/assets/poster) 지연 로드 (로비 읽기 0회 유지)
  useEffect(() => {
    setSeparatePosterUri('');
    if (!tournament?.id || !details.hasSeparatePoster) return;
    let cancelled = false;
    getDoc(doc(db, 'tournaments', tournament.id, 'assets', 'poster'))
      .then((snap) => {
        if (!cancelled && snap.exists() && snap.data()?.posterImage) {
          setSeparatePosterUri(snap.data().posterImage);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tournament?.id, details.hasSeparatePoster, tournament?.updatedAt]);

  const resolvedPosterImage = separatePosterUri || details.posterImage || '';

  const registrations = Array.isArray(tournament?.registrations) ? tournament.registrations : [];
  const approvedCount = registrations.filter((r) => r.status === 'approved').length;
  const pendingCount =
    externalPendingCount !== undefined
      ? externalPendingCount
      : registrations.filter((r) => r.status === 'pending').length;
  const dday = !isClosed ? computeDdayLabel(details.eventDate) : null;
  const isRecruiting = !isClosed && !closeState.isRegClosed;

  const handleCopyBankAccount = async () => {
    if (!details.bankAccount) return;
    try {
      await copyTextToClipboard(details.bankAccount);
      setBankCopied(true);
      setTimeout(() => setBankCopied(false), 2000);
    } catch (_) {
      showNotice(t('labelBankAccount'), details.bankAccount);
    }
  };

  const renderInfoRow = (label, value, extraAction = null) => {
    if (!value) return null;
    return (
      <View style={styles.infoFieldRow}>
        <Text style={styles.infoFieldLabel}>{label}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.infoFieldValue}>{value}</Text>
          {extraAction}
        </View>
      </View>
    );
  };

  const summaryTiles = [
    {
      icon: '📅',
      label: t('labelEventDate'),
      value: details.eventDate || t('notEntered'),
      accentBg: '#EFF6FF',
      accentText: '#1D4ED8'
    },
    {
      icon: '📍',
      label: t('labelVenue'),
      value: details.venue || t('notEntered'),
      accentBg: '#F0FDFA',
      accentText: '#0F766E'
    },
    {
      icon: '💳',
      label: t('labelEntryFee'),
      value: details.entryFee || t('notEntered'),
      accentBg: '#FFFBEB',
      accentText: '#B45309'
    },
    {
      icon: '🗓️',
      label: t('labelRegPeriod'),
      value: details.regPeriod || closeState.regDeadline || t('notEntered'),
      accentBg: '#F5F3FF',
      accentText: '#6D28D9'
    }
  ];

  const hasHostSec = Boolean(details.host || details.organizer || details.sponsor || details.supporter);
  const hasFeeSec = Boolean(details.entryFee || details.bankAccount || details.contactInfo);
  const hasRulesSec = Boolean(details.events || details.matchFormat || details.eligibility || details.awards);

  return (
    <View style={styles.screenContainer}>
      <TournamentTopNavBar
        activeTab="overview"
        onSelectTab={onSelectTab}
        onBackToList={onBackToList}
        tournamentName={tournament?.name}
        pendingCount={isAdmin ? pendingCount : 0}
      />

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.pageContentWrap}>
        {/* 1. 딥 네이비 히어로 요약 배너 */}
        <View
          style={{
            backgroundColor: '#0F172A',
            borderRadius: 20,
            borderWidth: 1,
            borderColor: '#1E293B',
            padding: 22,
            marginBottom: 14,
            shadowColor: '#0F172A',
            shadowOffset: { width: 0, height: 6 },
            shadowOpacity: 0.14,
            shadowRadius: 14,
            elevation: 4
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              flexWrap: 'wrap',
              gap: 12
            }}
          >
            <View style={{ flex: 1, minWidth: 220 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7, marginBottom: 8 }}>
                {isClosed ? (
                  <View style={{ backgroundColor: '#475569', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 }}>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: '#FFFFFF' }}>
                      {t('closedBadge')}
                    </Text>
                  </View>
                ) : isRecruiting ? (
                  <View
                    style={{
                      backgroundColor: 'rgba(16, 185, 129, 0.2)',
                      borderWidth: 1,
                      borderColor: 'rgba(52, 211, 153, 0.5)',
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 999
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '800', color: '#6EE7B7' }}>
                      {lang === 'en' ? '● Registration Open' : '● 참가 신청 중'}
                    </Text>
                  </View>
                ) : (
                  <View
                    style={{
                      backgroundColor: 'rgba(239, 68, 68, 0.2)',
                      borderWidth: 1,
                      borderColor: 'rgba(248, 113, 113, 0.5)',
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 999
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '800', color: '#FCA5A5' }}>
                      {t('regClosedBadge')}
                    </Text>
                  </View>
                )}

                {!isClosed && closeState.isEditClosed && (
                  <View
                    style={{
                      backgroundColor: 'rgba(245, 158, 11, 0.2)',
                      borderWidth: 1,
                      borderColor: 'rgba(251, 191, 36, 0.45)',
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 999
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#FDE68A' }}>
                      {t('regEditClosedBadge')}
                    </Text>
                  </View>
                )}

                {dday && (
                  <View
                    style={{
                      backgroundColor: dday.isToday ? '#DC2626' : '#2563EB',
                      paddingHorizontal: 9,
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

              <Text style={{ fontSize: 22, fontWeight: '800', color: '#FFFFFF', letterSpacing: -0.3, marginBottom: 6 }}>
                🏆 {tournament?.name}
              </Text>

              {Boolean(details.summary) && (
                <Text style={{ fontSize: 13.5, color: '#CBD5E1', lineHeight: 21, marginBottom: 12 }}>
                  {details.summary}
                </Text>
              )}

              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: details.summary ? 0 : 6 }}>
                <View
                  style={{
                    backgroundColor: 'rgba(255,255,255,0.1)',
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    borderRadius: 999
                  }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#E2E8F0' }}>
                    {tournament?.entrySummary
                      ? `👥 확정 개인 ${tournament.entrySummary.individual || 0}명${
                          (tournament.entrySummary.team || 0) > 0 || tournament.enableTeam
                            ? ` · 단체 ${tournament.entrySummary.team || 0}팀`
                            : ''
                        }`
                      : t('overviewApprovedBadge', { count: approvedCount })}
                  </Text>
                </View>

                {pendingCount > 0 && (
                  <View
                    style={{
                      backgroundColor: 'rgba(251, 191, 36, 0.2)',
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 999
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#FDE68A' }}>
                      {t('overviewPendingBadge', { count: pendingCount })}
                    </Text>
                  </View>
                )}

                <View
                  style={{
                    backgroundColor:
                      details.allowPlayerSelfScore !== false
                        ? 'rgba(16, 185, 129, 0.18)'
                        : 'rgba(148, 163, 184, 0.16)',
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    borderRadius: 999
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: '700',
                      color: details.allowPlayerSelfScore !== false ? '#6EE7B7' : '#CBD5E1'
                    }}
                  >
                    {details.allowPlayerSelfScore !== false
                      ? t('overviewSelfScoreOn')
                      : t('overviewSelfScoreOff')}
                  </Text>
                </View>

                {Boolean(tournament?.enableTableBoard || details.enableTableBoard) && (
                  <View
                    style={{
                      backgroundColor: 'rgba(56, 189, 248, 0.18)',
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 999
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#7DD3FC' }}>
                      {t('overviewTableBoardOn')}
                    </Text>
                  </View>
                )}
              </View>
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {onOpenInviteModal && !isClosed && (
                <TouchableOpacity
                  style={{
                    backgroundColor: '#0F766E',
                    paddingVertical: 9,
                    paddingHorizontal: 13,
                    borderRadius: 10
                  }}
                  onPress={() => onOpenInviteModal(tournament)}
                >
                  <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' }}>
                    📤 초대장 · 링크 공유
                  </Text>
                </TouchableOpacity>
              )}
              {isAdmin && !isClosed && (
                <>
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#7C3AED',
                      paddingVertical: 9,
                      paddingHorizontal: 13,
                      borderRadius: 10
                    }}
                    onPress={() => setScheduleModalVisible(true)}
                  >
                    <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' }}>
                      {hasSchedule ? '🗓️ 시간표 수정' : '🗓️ 시간표 만들기'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#2563EB',
                      paddingVertical: 9,
                      paddingHorizontal: 14,
                      borderRadius: 10
                    }}
                    onPress={() => setEditModalVisible(true)}
                  >
                    <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' }}>
                      {t('overviewEditBtn')}
                    </Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </View>
        </View>

        {/* 2. 핵심 요약 4칸 타일 (PC 4열 / 모바일 2×2 그리드) */}
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: 10,
            marginBottom: 14
          }}
        >
          {summaryTiles.map((tile, idx) => (
            <View
              key={`tile-${idx}`}
              style={{
                width: isWideOverview ? '23.8%' : '48.3%',
                backgroundColor: '#FFFFFF',
                borderRadius: 14,
                borderWidth: 1,
                borderColor: '#E2E8F0',
                padding: 14,
                shadowColor: '#0F172A',
                shadowOffset: { width: 0, height: 2 },
                shadowOpacity: 0.04,
                shadowRadius: 6,
                elevation: 1
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <View
                  style={{
                    backgroundColor: tile.accentBg,
                    paddingHorizontal: 7,
                    paddingVertical: 3,
                    borderRadius: 7
                  }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: tile.accentText }}>
                    {tile.icon} {tile.label}
                  </Text>
                </View>
              </View>
              <Text
                numberOfLines={2}
                style={{
                  fontSize: 13.5,
                  fontWeight: '700',
                  color: tile.value === t('notEntered') ? '#94A3B8' : '#0F172A',
                  lineHeight: 19
                }}
              >
                {tile.value}
              </Text>
            </View>
          ))}
        </View>

        {/* 2-B. v15.3 대회 진행 시간표 섹션 (대회현황 메인 표시 + 운영자 작성/수정) */}
        {hasSchedule && scheduleTimeline ? (
          <View
            style={[
              styles.infoSectionCard,
              {
                marginBottom: 14,
                borderWidth: 1.5,
                borderColor: '#BFDBFE'
              }
            ]}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
                marginBottom: 10,
                paddingBottom: 10,
                borderBottomWidth: 1,
                borderColor: '#E2E8F0'
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text style={{ fontSize: 15.5, fontWeight: '900', color: '#0F172A' }}>
                  🗓️ 대회 진행 시간표
                </Text>
                <View
                  style={{
                    backgroundColor: '#EFF6FF',
                    borderWidth: 1,
                    borderColor: '#93C5FD',
                    paddingHorizontal: 9,
                    paddingVertical: 3,
                    borderRadius: 999
                  }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#1D4ED8' }}>
                    ⏰ {scheduleTimeline.startTime} ~ {scheduleTimeline.endTime} (약 {formatDurationKorean(scheduleTimeline.totalDurationMin)})
                  </Text>
                </View>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <TouchableOpacity
                  onPress={handleCopyScheduleText}
                  style={{
                    backgroundColor: scheduleCopied ? '#ECFDF5' : '#F8FAFC',
                    borderWidth: 1,
                    borderColor: scheduleCopied ? '#6EE7B7' : '#CBD5E1',
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 8
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: '800',
                      color: scheduleCopied ? '#047857' : '#334155'
                    }}
                  >
                    {scheduleCopied ? '✅ 시간표 복사됨' : '📋 시간표 복사'}
                  </Text>
                </TouchableOpacity>
                {isAdmin && !isClosed && (
                  <TouchableOpacity
                    onPress={() => setScheduleModalVisible(true)}
                    style={{
                      backgroundColor: '#EFF6FF',
                      borderWidth: 1,
                      borderColor: '#93C5FD',
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 8
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#1D4ED8' }}>
                      ✏️ 시간표 수정
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {Boolean(scheduleTimeline.lunchSummaryText) && scheduleTimeline.lunchMode !== LUNCH_MODES.NONE && (
              <View
                style={{
                  backgroundColor: '#FFFBEB',
                  borderWidth: 1,
                  borderColor: '#FDE68A',
                  borderRadius: 10,
                  paddingVertical: 8,
                  paddingHorizontal: 11,
                  marginBottom: 10
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#B45309', lineHeight: 18 }}>
                  {scheduleTimeline.lunchSummaryText}
                </Text>
              </View>
            )}

            <View>
              {scheduleTimeline.rows.map((row, idx) => (
                <View
                  key={row.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    paddingVertical: 9,
                    paddingHorizontal: row.isLunch ? 10 : 4,
                    borderBottomWidth: idx === scheduleTimeline.rows.length - 1 ? 0 : 1,
                    borderColor: '#F1F5F9',
                    backgroundColor: row.isLunch ? '#FFFBEB' : 'transparent',
                    borderRadius: row.isLunch ? 10 : 0,
                    marginVertical: row.isLunch ? 3 : 0,
                    gap: 10
                  }}
                >
                  <View style={{ width: isWideOverview ? 116 : 96 }}>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: '900',
                        color: row.isLunch ? '#B45309' : '#1D4ED8'
                      }}
                    >
                      {row.startTime} ~ {row.endTime}
                    </Text>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#64748B', marginTop: 1 }}>
                      ({row.durationMin}분)
                    </Text>
                  </View>

                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      marginTop: 5,
                      backgroundColor: row.isLunch
                        ? '#F59E0B'
                        : row.isTourney
                        ? '#7C3AED'
                        : row.isBreak
                        ? '#94A3B8'
                        : '#2563EB'
                    }}
                  />

                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                      <Text
                        style={{
                          fontSize: 14,
                          fontWeight: '800',
                          color: row.isLunch ? '#92400E' : '#0F172A'
                        }}
                      >
                        {row.icon} {row.title}
                      </Text>
                      {Boolean(row.subLabel) && (
                        <View
                          style={{
                            backgroundColor: row.isLunch ? '#FEF3C7' : row.isTourney ? '#F3E8FF' : '#EFF6FF',
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: 999
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 10.5,
                              fontWeight: '800',
                              color: row.isLunch ? '#B45309' : row.isTourney ? '#7C3AED' : '#1D4ED8'
                            }}
                          >
                            {row.subLabel}
                          </Text>
                        </View>
                      )}
                    </View>
                    {Boolean(row.note) && (
                      <Text style={{ fontSize: 12, color: '#64748B', marginTop: 3, lineHeight: 17 }}>
                        {row.note}
                      </Text>
                    )}
                  </View>
                </View>
              ))}
            </View>

            {Boolean(scheduleConfig?.noticeNote) && (
              <Text
                style={{
                  fontSize: 11.5,
                  color: '#64748B',
                  marginTop: 8,
                  paddingTop: 8,
                  borderTopWidth: 1,
                  borderColor: '#F1F5F9'
                }}
              >
                {scheduleConfig.noticeNote}
              </Text>
            )}
          </View>
        ) : (
          isAdmin &&
          !isClosed && (
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setScheduleModalVisible(true)}
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: 14,
                padding: 15,
                marginBottom: 14,
                borderWidth: 1.5,
                borderStyle: 'dashed',
                borderColor: '#93C5FD',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14.5, fontWeight: '900', color: '#1E3A8A', marginBottom: 3 }}>
                  🗓️ 대회 진행 시간표 만들기 (운영자 설정)
                </Text>
                <Text style={{ fontSize: 12, color: '#64748B', lineHeight: 18 }}>
                  경기 시작 시각, 종목 순서, 소요시간, 토너먼트 몇 강 진행, 점심시간 방식을 선택하면 대회현황에 시간표가 자동 표시됩니다.
                </Text>
              </View>
              <View
                style={{
                  backgroundColor: '#2563EB',
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 9
                }}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' }}>+ 작성하기</Text>
              </View>
            </TouchableOpacity>
          )
        )}

        {/* 3. 상세 정보 섹션 (PC 2열 배치 / 모바일 1열) */}
        <View
          style={{
            flexDirection: isWideOverview ? 'row' : 'column',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'stretch',
            gap: 14
          }}
        >
          {/* 섹션 1: 일시 및 장소 */}
          <View style={[styles.infoSectionCard, { width: isWideOverview ? '48.8%' : '100%', marginBottom: 0 }]}>
            <Text style={styles.infoSectionHeader}>{t('overviewSec1')}</Text>
            {renderInfoRow(t('labelEventDate'), details.eventDate || t('notEntered'))}
            {renderInfoRow(t('labelRegPeriod'), details.regPeriod || t('notEntered'))}
            {renderInfoRow(t('regDeadlineLabel'), closeState.regDeadline)}
            {renderInfoRow(t('regEditDeadlineLabel'), closeState.editDeadline)}
            {renderInfoRow(t('labelVenue'), details.venue || t('notEntered'))}
            {renderInfoRow(t('labelAddress'), details.address)}
          </View>

          {/* 섹션 3: 참가비·계좌번호(원터치 복사)·담당자 정보 */}
          {hasFeeSec && (
            <View style={[styles.infoSectionCard, { width: isWideOverview ? '48.8%' : '100%', marginBottom: 0 }]}>
              <Text style={styles.infoSectionHeader}>{t('overviewSec3')}</Text>
              {renderInfoRow(t('labelEntryFee'), details.entryFee)}
              {renderInfoRow(
                t('labelBankAccount'),
                details.bankAccount,
                Boolean(details.bankAccount) && (
                  <TouchableOpacity
                    onPress={handleCopyBankAccount}
                    style={{
                      alignSelf: 'flex-start',
                      marginTop: 6,
                      backgroundColor: bankCopied ? '#ECFDF5' : '#EFF6FF',
                      borderWidth: 1,
                      borderColor: bankCopied ? '#6EE7B7' : '#BFDBFE',
                      paddingHorizontal: 9,
                      paddingVertical: 4,
                      borderRadius: 7
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: '700',
                        color: bankCopied ? '#047857' : '#1D4ED8'
                      }}
                    >
                      {bankCopied ? '✅ 계좌번호 복사됨' : '📋 계좌번호 복사'}
                    </Text>
                  </TouchableOpacity>
                )
              )}
              {renderInfoRow(t('labelContactInfo'), details.contactInfo)}
            </View>
          )}

          {/* 섹션 2: 주최·주관·후원·협찬 */}
          {hasHostSec && (
            <View style={[styles.infoSectionCard, { width: isWideOverview && hasRulesSec ? '48.8%' : '100%', marginBottom: 0 }]}>
              <Text style={styles.infoSectionHeader}>{t('overviewSec2')}</Text>
              {renderInfoRow(t('labelHost'), details.host)}
              {renderInfoRow(t('labelOrganizer'), details.organizer)}
              {renderInfoRow(t('labelSponsor'), details.sponsor)}
              {renderInfoRow(t('labelSupporter'), details.supporter)}
            </View>
          )}

          {/* 섹션 4: 경기종목·경기 방식·참가자격·시상 */}
          {hasRulesSec && (
            <View style={[styles.infoSectionCard, { width: isWideOverview && hasHostSec ? '48.8%' : '100%', marginBottom: 0 }]}>
              <Text style={styles.infoSectionHeader}>{t('overviewSec4')}</Text>
              {renderInfoRow(t('labelEvents'), details.events)}
              {renderInfoRow(t('labelMatchFormat'), details.matchFormat)}
              {renderInfoRow(t('labelEligibility'), details.eligibility)}
              {renderInfoRow(t('labelAwards'), details.awards)}
            </View>
          )}
        </View>

        {/* 섹션 5: 첨부 포스터 이미지(서브컬렉션 분리) / 구글 드라이브 요강 문서 링크 / 안내 */}
        {(resolvedPosterImage || details.guideLink || details.attachmentNote) && (
          <View style={[styles.infoSectionCard, { marginTop: 14 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 6 }}>
              <Text style={[styles.infoSectionHeader, { marginBottom: 0, paddingBottom: 0, borderBottomWidth: 0 }]}>
                {t('overviewSec5')}
              </Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {Boolean(details.guideLink) && (
                  <TouchableOpacity
                    onPress={() => {
                      const rawUrl = details.guideLink.trim();
                      const safeUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
                      if (Platform.OS === 'web' && typeof window !== 'undefined') {
                        window.open(safeUrl, '_blank', 'noopener,noreferrer');
                      } else {
                        Linking.openURL(safeUrl).catch(() => showNotice(t('notice'), safeUrl));
                      }
                    }}
                    style={{
                      backgroundColor: '#EFF6FF',
                      borderWidth: 1,
                      borderColor: '#93C5FD',
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 999
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#1D4ED8' }}>
                      {t('guideLinkOpenBtn')}
                    </Text>
                  </TouchableOpacity>
                )}
                {Boolean(resolvedPosterImage) && (
                  <TouchableOpacity
                    onPress={() => setPosterZoomVisible(true)}
                    style={{
                      backgroundColor: '#F1F5F9',
                      borderWidth: 1,
                      borderColor: '#CBD5E1',
                      paddingHorizontal: 9,
                      paddingVertical: 5,
                      borderRadius: 999
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#334155' }}>
                      🔍 크게 보기
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
            {Boolean(resolvedPosterImage) && (
              <TouchableOpacity activeOpacity={0.9} onPress={() => setPosterZoomVisible(true)}>
                <Image
                  source={{ uri: resolvedPosterImage }}
                  style={{
                    width: '100%',
                    height: 380,
                    borderRadius: 12,
                    backgroundColor: '#F8FAFC',
                    borderWidth: 1,
                    borderColor: '#E2E8F0',
                    marginBottom: details.attachmentNote ? 12 : 0
                  }}
                  resizeMode="contain"
                />
              </TouchableOpacity>
            )}
            {Boolean(details.attachmentNote) && (
              <Text style={{ fontSize: 13.5, color: '#334155', lineHeight: 21 }}>
                {details.attachmentNote}
              </Text>
            )}
          </View>
        )}

        {/* 하단 빠른 이동 버튼 */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
          {isClosed ? (
            <TouchableOpacity
              style={[styles.genBtn, { flex: 1, minWidth: 150, backgroundColor: '#059669', paddingVertical: 14 }]}
              onPress={() => onSelectTab('results')}
            >
              <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('goToResultsBtn')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.genBtn, { flex: 1, minWidth: 150, backgroundColor: '#059669', paddingVertical: 14 }]}
              onPress={() => onSelectTab('registration')}
            >
              <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('quickRegBtn')}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.genBtn, { flex: 1, minWidth: 150, backgroundColor: '#2563EB', paddingVertical: 14 }]}
            onPress={() => onSelectTab('play')}
          >
            <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('quickPlayBtn')}</Text>
          </TouchableOpacity>
          {onOpenInviteModal && !isClosed && (
            <TouchableOpacity
              style={[styles.genBtn, { flex: 1, minWidth: 150, backgroundColor: '#0F766E', paddingVertical: 14 }]}
              onPress={() => onOpenInviteModal(tournament)}
            >
              <Text style={[styles.genBtnText, { fontSize: 14 }]}>📤 초대장 · 신청 링크 공유</Text>
            </TouchableOpacity>
          )}
          {Boolean(tournament?.enableTableBoard || details.enableTableBoard) && (
            <TouchableOpacity
              style={[styles.genBtn, { flex: 1, minWidth: 150, backgroundColor: '#0F172A', paddingVertical: 14 }]}
              onPress={() => onSelectTab('tableBoard')}
            >
              <Text style={[styles.genBtnText, { fontSize: 14 }]}>🏓 {t('navTableBoard')}</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>

      {/* 포스터 전체화면 확대 모달 */}
      {Boolean(resolvedPosterImage) && posterZoomVisible && (
        <Modal visible={true} transparent animationType="fade" onRequestClose={() => setPosterZoomVisible(false)}>
          <View
            style={{
              flex: 1,
              backgroundColor: 'rgba(2, 6, 23, 0.9)',
              justifyContent: 'center',
              alignItems: 'center',
              padding: 16
            }}
          >
            <TouchableOpacity
              onPress={() => setPosterZoomVisible(false)}
              style={{
                position: 'absolute',
                top: 22,
                right: 22,
                zIndex: 10,
                backgroundColor: 'rgba(255,255,255,0.16)',
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 999
              }}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }}>✕ 닫기</Text>
            </TouchableOpacity>
            <Image
              source={{ uri: resolvedPosterImage }}
              style={{ width: '100%', height: '86%', maxWidth: 960 }}
              resizeMode="contain"
            />
          </View>
        </Modal>
      )}

      {/* 운영자 전용 대회 현황 수정 모달 */}
      <TournamentFormModal
        visible={editModalVisible}
        onClose={() => setEditModalVisible(false)}
        initialData={tournament}
        onSubmit={async (updatedPayload) => {
          if (onUpdateTournamentInfo) {
            const ok = await onUpdateTournamentInfo(updatedPayload);
            if (ok) {
              setEditModalVisible(false);
              showNotice(t('editDoneTitle'), t('tourneyInfoSavedMsg'));
            }
          }
        }}
      />

      {/* v15.3 운영자 전용 대회 진행 시간표 작성 · 수정 모달 */}
      {isAdmin && !isClosed && (
        <TournamentScheduleModal
          visible={scheduleModalVisible}
          tournament={tournament}
          initialSchedule={scheduleConfig}
          onClose={() => setScheduleModalVisible(false)}
          onSave={async (nextSchedule) => {
            if (onUpdateTournamentSchedule) {
              return onUpdateTournamentSchedule(nextSchedule);
            }
            return false;
          }}
        />
      )}
    </View>
  );
}

// =========================================================
// 4. 메뉴 2: [신청 / 조회 / 수정] 참가 신청 및 운영자 승인 → 선수 DB 자동 등록
// =========================================================
export function TournamentRegistrationScreen({
  tournament,
  onUpdateRegistrations,
  onUpdateRegistrationControls = null,
  onSelectTab,
  onBackToList
}) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};
  const tourneyCtx = useContext(TournamentContext) || {};

  const isAdmin = Boolean(authCtx.isSuperAdmin || authCtx.isAdmin);
  const isClosed = Boolean(tournament?.isClosed);
  const canApprove = isAdmin && !isClosed;

  const [nowMs, setNowMs] = useState(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const closeState = useMemo(
    () => getRegistrationCloseState(tournament, nowMs),
    [tournament, nowMs]
  );
  const isRegClosed = closeState.isRegClosed;
  const isEditClosed = closeState.isEditClosed;

  const updateRegControls = onUpdateRegistrationControls || tourneyCtx.updateRegistrationControls;
  const [showDeadlineForm, setShowDeadlineForm] = useState(false);
  const [draftRegDeadline, setDraftRegDeadline] = useState(closeState.regDeadline || '');
  const [draftEditDeadline, setDraftEditDeadline] = useState(closeState.editDeadline || '');
  const [savingControls, setSavingControls] = useState(false);

  React.useEffect(() => {
    setDraftRegDeadline(closeState.regDeadline || '');
    setDraftEditDeadline(closeState.editDeadline || '');
  }, [closeState.regDeadline, closeState.editDeadline]);

  const applyLegacyControls = async (patch) => {
    if (!canApprove || !updateRegControls || savingControls) return false;
    setSavingControls(true);
    try {
      return await updateRegControls(patch);
    } finally {
      setSavingControls(false);
    }
  };

  const handleToggleRegClosed = () => {
    if (!canApprove) return;
    if (isRegClosed) {
      if (closeState.autoRegExpired) {
        confirmAction(
          '참가신청 마감 해제',
          `설정된 자동 마감 일시(${closeState.regDeadline})가 이미 지났습니다.\n자동 마감 일시를 지우고 참가신청을 다시 열까요?`,
          () => applyLegacyControls({ registrationClosed: false, registrationDeadline: '' }),
          t('confirm'),
          t('cancel')
        );
        return;
      }
      applyLegacyControls({ registrationClosed: false });
    } else {
      applyLegacyControls({ registrationClosed: true });
    }
  };

  const handleToggleEditClosed = () => {
    if (!canApprove) return;
    if (isEditClosed) {
      if (closeState.autoEditExpired) {
        confirmAction(
          '신청 조회·수정 마감 해제',
          `설정된 자동 마감 일시(${closeState.editDeadline})가 이미 지났습니다.\n자동 마감 일시를 지우고 신청 조회·수정을 다시 열까요?`,
          () => applyLegacyControls({ registrationEditClosed: false, registrationEditDeadline: '' }),
          t('confirm'),
          t('cancel')
        );
        return;
      }
      applyLegacyControls({ registrationEditClosed: false });
    } else {
      applyLegacyControls({ registrationEditClosed: true });
    }
  };

  const handleSaveDeadlines = async () => {
    const rStr = draftRegDeadline.trim();
    const eStr = draftEditDeadline.trim();
    if (rStr && parseDeadlineMs(rStr) === null) {
      showNotice(t('inputCheckTitle'), t('regDeadlineInvalidMsg'));
      return;
    }
    if (eStr && parseDeadlineMs(eStr) === null) {
      showNotice(t('inputCheckTitle'), t('regDeadlineInvalidMsg'));
      return;
    }
    const ok = await applyLegacyControls({
      registrationDeadline: rStr,
      registrationEditDeadline: eStr
    });
    if (ok) setShowDeadlineForm(false);
  };

  // 하위 탭: 'apply'(참가 신청) | 'lookup'(내 신청 조회/수정) | 'manage'(운영자 승인 관리)
  const [subTab, setSubTab] = useState(
    isClosed ? 'lookup' : canApprove ? 'manage' : isRegClosed ? 'lookup' : 'apply'
  );

  React.useEffect(() => {
    if (!canApprove && subTab === 'manage') {
      setSubTab(isRegClosed ? 'lookup' : 'apply');
    }
  }, [canApprove, subTab, isRegClosed]);

  const globalPlayers = tourneyCtx.globalPlayers || [];
  const setGlobalPlayers = tourneyCtx.setGlobalPlayers;
  const globalClubs = tourneyCtx.globalClubs || [];
  const setGlobalClubs = tourneyCtx.setGlobalClubs;
  const onRenameGlobalPlayer = tourneyCtx.onRenameGlobalPlayer;

  const registrations = useMemo(
    () => (Array.isArray(tournament?.registrations) ? tournament.registrations : []),
    [tournament]
  );

  // 참가 신청 폼 상태 (v10-2: 성명 + 부수 분리, 전화번호 제거 -> 4자리 PIN 단일화 + 선수 DB 자동완성)
  const [regRealName, setRegRealName] = useState('');
  const [regGrade, setRegGrade] = useState(6);
  const [regGradePlus, setRegGradePlus] = useState(false);
  const [regGradePm, setRegGradePm] = useState('');
  const [regGradeText, setRegGradeText] = useState('6');
  const [regGender, setRegGender] = useState('male');
  const [showDbSuggest, setShowDbSuggest] = useState(false);
  const [regClub, setRegClub] = useState('');
  const [regTeamName, setRegTeamName] = useState('');
  const [regDivision, setRegDivision] = useState('');
  const [regPin, setRegPin] = useState('');
  const [regNote, setRegNote] = useState('');

  const normalizedDbForReg = useMemo(
    () => (globalPlayers || []).map(normalizePlayerRecord).filter((p) => p.name),
    [globalPlayers]
  );

  const regDbSuggestions = useMemo(() => {
    const q = regRealName.trim().toLowerCase();
    if (!q || !showDbSuggest) return [];
    return normalizedDbForReg
      .filter(
        (p) =>
          (p.realName && p.realName.toLowerCase().includes(q)) ||
          p.name.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [regRealName, showDbSuggest, normalizedDbForReg]);

  const handlePickFromDbLegacy = (p) => {
    const parsed = splitPlayerNameAndGrade(p.name || p.realName, p.grade);
    const gVal = p.grade !== null && p.grade !== undefined ? Number(p.grade) : parsed.grade ?? 6;
    const isPlus = Boolean(p.gradePlus || p.plusMinus === '+' || parsed.plusMinus === '+');
    setRegRealName(p.realName || parsed.realName || p.name);
    setRegGrade(gVal);
    setRegGradePlus(isPlus);
    setRegGradeText(gVal === 0 ? `선수부${isPlus ? '+' : ''}` : `${gVal}${isPlus ? '+' : ''}`);
    setRegGender(p.gender === 'female' ? 'female' : 'male');
    setRegClub(p.club && p.club !== DEFAULT_CLUB_KEY ? p.club : '');
    setRegTeamName(p.teamName || '');
    if (p.pin || p.scorerPin) setRegPin(p.pin || p.scorerPin);
    setShowDbSuggest(false);
  };

  // 내 신청 조회 / 수정 상태
  const [searchName, setSearchName] = useState('');
  const [searchPin, setSearchPin] = useState('');
  const [foundItemId, setFoundItemId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editClub, setEditClub] = useState('');
  const [editTeamName, setEditTeamName] = useState('');
  const [editDivision, setEditDivision] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editNote, setEditNote] = useState('');

  const pendingList = useMemo(
    () => registrations.filter((r) => r.status === 'pending'),
    [registrations]
  );
  const approvedList = useMemo(
    () => registrations.filter((r) => r.status === 'approved'),
    [registrations]
  );
  const rejectedList = useMemo(
    () => registrations.filter((r) => r.status === 'rejected'),
    [registrations]
  );

  // 승인된 참가자(단건 또는 다건 일괄)를 공용 선수 DB에 트랜잭션으로 안전 등록/동기화
  const registerPlayersBatchIntoGlobalDb = async (regItems) => {
    const items = (Array.isArray(regItems) ? regItems : [regItems]).filter((x) => x && x.name);
    if (items.length === 0 || !setGlobalPlayers) return;

    const newClubs = Array.from(
      new Set(
        items
          .map((item) => (item.club || '').trim())
          .filter((c) => c && c !== DEFAULT_CLUB_KEY)
      )
    );

    if (newClubs.length > 0 && setGlobalClubs) {
      await setGlobalClubs((serverClubs) => [...(serverClubs || []), ...newClubs]);
    }

    await setGlobalPlayers((serverPlayers) => {
      const nextPlayers = [...(serverPlayers || []).map(normalizePlayerRecord).filter((p) => p.name)];
      items.forEach((regItem) => {
        const targetClub = (regItem.club || '').trim() || DEFAULT_CLUB_KEY;
        const existIdx = nextPlayers.findIndex(
          (p) => normalizeName(p.name) === normalizeName(regItem.name)
        );
        const existing = existIdx >= 0 ? nextPlayers[existIdx] : null;
        const derivedPin =
          String(regItem.pin || '').replace(/[^0-9]/g, '').slice(0, 4) ||
          extractPhoneLast4(regItem.phone);
        const parsedReg = splitPlayerNameAndGrade(regItem.realName || regItem.name, regItem.grade);
        const resolvedGrade =
          regItem.grade !== undefined && regItem.grade !== null && regItem.grade !== ''
            ? Number(regItem.grade)
            : parsedReg.grade;
        const resolvedRealName = (regItem.realName || parsedReg.realName || regItem.name).trim();
        const resolvedPm =
          regItem.plusMinus === '+' || regItem.plusMinus === '-'
            ? regItem.plusMinus
            : regItem.gradePlus === true
            ? '+'
            : parsedReg.plusMinus || '';
        const shortName = formatPlayerShortName(resolvedRealName, resolvedGrade, resolvedPm);
        const newRecord = normalizePlayerRecord({
          name: shortName,
          realName: resolvedRealName,
          grade: resolvedGrade,
          gradePlus: resolvedPm === '+',
          plusMinus: resolvedPm,
          gender: regItem.gender || (existing ? existing.gender : 'male'),
          club: targetClub,
          teamName: (regItem.teamName || '').trim(),
          detailRating: existing ? existing.detailRating : '',
          note: (regItem.note || '').trim() || (existing ? existing.note : ''),
          phone: '',
          pin: derivedPin || (existing ? existing.pin || existing.scorerPin : ''),
          isScorer: existing ? existing.isScorer : false,
          scorerScope: existing ? existing.scorerScope : 'own',
          scorerPin: derivedPin || (existing ? existing.scorerPin : '')
        });
        if (existIdx >= 0) {
          nextPlayers[existIdx] = newRecord;
        } else {
          nextPlayers.push(newRecord);
        }
      });
      return sortPlayers(nextPlayers);
    });
  };

  // 참가 신청 제출 (트랜잭션으로 동시 신청 덮어쓰기 방지)
  const handleSubmitRegistration = async () => {
    if (isClosed) {
      showNotice(t('notice'), t('tourneyClosedNotice'));
      return;
    }
    if (!canApprove && getRegistrationCloseState(tournament, Date.now()).isRegClosed) {
      showNotice(t('regClosedNoticeTitle'), t('regClosedNoticeMsg'));
      return;
    }
    const cleanReal = regRealName.trim();
    const trimmedPin = regPin.replace(/[^0-9]/g, '').trim();
    if (!cleanReal) {
      showNotice(t('inputCheckTitle'), t('gradeRequiredErr'));
      return;
    }
    if (hasDecimalGradeError(cleanReal) || hasDecimalGradeError(regGradeText)) {
      showNotice(t('inputCheckTitle'), t('gradeDecimalErr'));
      return;
    }
    if (regGrade === null || regGrade === undefined || !Number.isInteger(Number(regGrade))) {
      showNotice(t('inputCheckTitle'), t('gradeRequiredErr'));
      return;
    }
    if (trimmedPin.length < 4) {
      showNotice(t('regPinCheckTitle'), '조회·수정 및 셀프 점수 입력용 4자리 숫자 PIN 번호를 입력해 주세요.');
      return;
    }

    // 동명이인 PIN 중복 경고
    const homonymPinConflict = registrations.find(
      (r) =>
        r.status !== 'rejected' &&
        stripGradeSuffix(r.realName || r.name) === stripGradeSuffix(cleanReal) &&
        String(r.pin || '') === trimmedPin
    );
    if (homonymPinConflict) {
      showNotice(
        '동명이인 PIN 중복 확인',
        '동명이인이 동일한 4자리 PIN 번호를 사용 중입니다. 본인 구분을 위해 다른 4자리 번호를 입력해 주세요.'
      );
      return;
    }

    const trimmedName = formatPlayerShortName(cleanReal, regGrade, regGradePm);

    const newEntry = {
      id: `reg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      realName: cleanReal,
      grade: regGrade,
      gradePlus: regGradePm === '+',
      plusMinus: regGradePm,
      gender: regGender,
      club: regClub.trim() || DEFAULT_CLUB_KEY,
      teamName: regTeamName.trim(),
      division: regDivision.trim(),
      phone: '',
      pin: trimmedPin,
      note: regNote.trim(),
      status: canApprove ? 'approved' : 'pending', // 운영자가 직접 등록 시 즉시 승인
      createdAt: Date.now()
    };

    let isDup = false;
    const saved = await onUpdateRegistrations((serverRegs) => {
      const dup = (serverRegs || []).some(
        (r) => r.status !== 'rejected' && normalizeName(r.name) === normalizeName(trimmedName)
      );
      if (dup) {
        isDup = true;
        return null;
      }
      return [...(serverRegs || []), newEntry];
    }, { guard: 'apply' });

    if (isDup) {
      showNotice(t('regDupTitle'), t('regDupMsg', { name: trimmedName }));
      return;
    }
    if (!saved) return;

    // 운영자가 직접 등록해 즉시 승인된 경우 공용 선수 DB에도 바로 추가
    if (newEntry.status === 'approved') {
      await registerPlayersBatchIntoGlobalDb([newEntry]);
    }

    setRegRealName('');
    setRegClub('');
    setRegTeamName('');
    setRegDivision('');
    setRegPin('');
    setRegNote('');

    showNotice(
      t('regDoneTitle'),
      newEntry.status === 'approved'
        ? t('regDoneAdminMsg', { name: trimmedName })
        : t('regDoneGuestMsg', { name: trimmedName })
    );
  };

  // 내 신청 내역 검색
  const foundItem = useMemo(
    () => registrations.find((r) => r.id === foundItemId) || null,
    [registrations, foundItemId]
  );

  const handleSearchMyRegistration = () => {
    if (!canApprove && getRegistrationCloseState(tournament, Date.now()).isEditClosed) {
      showNotice(t('regEditClosedNoticeTitle'), t('regEditClosedNoticeMsg'));
      return;
    }
    const qName = normalizeName(searchName);
    const qPin = searchPin.trim();
    if (!qName) {
      showNotice(t('inputCheckTitle'), t('regLookupEnterName'));
      return;
    }
    const matched = registrations.find((r) => {
      const pureR = normalizeName(splitPlayerNameAndGrade(r.realName || r.name, r.grade).realName);
      const nameHit = normalizeName(r.name) === qName || pureR === qName;
      if (!nameHit) return false;
      if (canApprove) return true; // 운영자는 비밀번호 없이도 조회·수정 가능
      return r.pin === qPin;
    });

    if (!matched) {
      setFoundItemId(null);
      showNotice(
        t('regLookupEmptyTitle'),
        canApprove ? t('regLookupEmptyAdmin') : t('regLookupEmptyGuest')
      );
      return;
    }

    setFoundItemId(matched.id);
    setEditName(matched.name || '');
    setEditClub(matched.club === DEFAULT_CLUB_KEY ? '' : matched.club || '');
    setEditTeamName(matched.teamName || '');
    setEditDivision(matched.division || '');
    setEditPhone(matched.phone || '');
    setEditNote(matched.note || '');
  };

  // 내 신청 내역 수정 저장
  const handleSaveEditedRegistration = async () => {
    if (!foundItem) return;
    if (isClosed) {
      showNotice(t('notice'), t('tourneyClosedNotice'));
      return;
    }
    if (!canApprove && getRegistrationCloseState(tournament, Date.now()).isEditClosed) {
      showNotice(t('regEditClosedNoticeTitle'), t('regEditClosedNoticeMsg'));
      return;
    }
    if (foundItem.status === 'approved' && !canApprove) {
      showNotice(t('regEditRestrictedTitle'), t('regEditRestrictedMsg'));
      return;
    }
    const trimmedName = editName.trim();
    if (!trimmedName) {
      showNotice(t('inputCheckTitle'), t('regEnterNameDivMsg'));
      return;
    }

    const updatedItem = {
      ...foundItem,
      name: trimmedName,
      club: editClub.trim() || DEFAULT_CLUB_KEY,
      teamName: editTeamName.trim(),
      division: editDivision.trim(),
      phone: editPhone.trim(),
      note: editNote.trim(),
      updatedAt: Date.now()
    };

    let isDup = false;
    const saved = await onUpdateRegistrations((serverRegs) => {
      const dup = (serverRegs || []).some(
        (r) =>
          r.id !== foundItem.id &&
          r.status !== 'rejected' &&
          normalizeName(r.name) === normalizeName(trimmedName)
      );
      if (dup) {
        isDup = true;
        return null;
      }
      return (serverRegs || []).map((r) => (r.id === foundItem.id ? updatedItem : r));
    }, { guard: 'edit' });

    if (isDup) {
      showNotice(t('regDupNameTitle'), t('regDupNameMsg', { name: trimmedName }));
      return;
    }
    if (!saved) return;

    // 이미 승인된 참가자를 운영자가 수정한 경우 공용 선수 DB 및 활성 대진표에도 동기화
    if (updatedItem.status === 'approved') {
      await registerPlayersBatchIntoGlobalDb([updatedItem]);
      if (
        onRenameGlobalPlayer &&
        (foundItem.name !== updatedItem.name || foundItem.club !== updatedItem.club)
      ) {
        await onRenameGlobalPlayer(foundItem.name, updatedItem.name, updatedItem.club);
      }
    }

    showNotice(t('editDoneTitle'), t('regEditSavedMsg'));
  };

  // 신청 취소(삭제)
  const handleCancelRegistration = (targetItem) => {
    if (isClosed) {
      showNotice(t('notice'), t('tourneyClosedNotice'));
      return;
    }
    if (!canApprove && getRegistrationCloseState(tournament, Date.now()).isEditClosed) {
      showNotice(t('regEditClosedNoticeTitle'), t('regEditClosedNoticeMsg'));
      return;
    }
    if (targetItem.status === 'approved' && !canApprove) {
      showNotice(t('regCancelRestrictedTitle'), t('regCancelRestrictedMsg'));
      return;
    }
    confirmAction(
      t('regCancelBtn'),
      t('regCancelConfirmMsg', { name: targetItem.name }),
      async () => {
        await onUpdateRegistrations((serverRegs) =>
          (serverRegs || []).filter((r) => r.id !== targetItem.id),
          { guard: 'edit' }
        );
        if (foundItemId === targetItem.id) setFoundItemId(null);
      },
      t('regCancelBtn'),
      t('cancel')
    );
  };

  // 운영자 승인 처리 → 상태 'approved' 변경 + 공용 선수 DB 자동 등록!
  const handleApproveRegistration = async (item) => {
    if (!canApprove) return;
    const ok = await onUpdateRegistrations((serverRegs) =>
      (serverRegs || []).map((r) =>
        r.id === item.id ? { ...r, status: 'approved', approvedAt: Date.now() } : r
      )
    );
    if (!ok) return;
    await registerPlayersBatchIntoGlobalDb([item]);
    showNotice(
      t('regApprovedDoneTitle'),
      t('regApprovedDoneMsg', { name: item.name })
    );
  };

  // 대기 중인 전체 신청 일괄 승인 (단일 배치 트랜잭션으로 전체 인원 유실 없이 DB 등록)
  const handleApproveAllPending = () => {
    if (!canApprove || pendingList.length === 0) return;
    const targets = [...pendingList];
    const targetIds = new Set(targets.map((x) => x.id));
    confirmAction(
      t('regApproveAllTitle'),
      t('regApproveAllMsg', { count: targets.length }),
      async () => {
        const ok = await onUpdateRegistrations((serverRegs) =>
          (serverRegs || []).map((r) =>
            r.status === 'pending' && targetIds.has(r.id)
              ? { ...r, status: 'approved', approvedAt: Date.now() }
              : r
          )
        );
        if (!ok) return;
        await registerPlayersBatchIntoGlobalDb(targets);
        showNotice(t('regApproveAllDoneTitle'), t('regApproveAllDoneMsg', { count: targets.length }));
      },
      t('regApproveAllConfirmBtn'),
      t('cancel')
    );
  };

  const handleRejectRegistration = async (item) => {
    if (!canApprove) return;
    await onUpdateRegistrations((serverRegs) =>
      (serverRegs || []).map((r) => (r.id === item.id ? { ...r, status: 'rejected' } : r))
    );
  };

  const renderStatusBadge = (status) => {
    if (status === 'approved') {
      return (
        <View style={styles.statusBadgeApproved}>
          <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#2E7D32' }}>{t('statusApprovedBadge')}</Text>
        </View>
      );
    }
    if (status === 'rejected') {
      return (
        <View style={styles.statusBadgeRejected}>
          <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#D93025' }}>{t('statusRejectedBadge')}</Text>
        </View>
      );
    }
    return (
      <View style={styles.statusBadgePending}>
        <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#E65100' }}>{t('statusPendingBadge')}</Text>
      </View>
    );
  };

  return (
    <View style={styles.screenContainer}>
      <TournamentTopNavBar
        activeTab="registration"
        onSelectTab={onSelectTab}
        onBackToList={onBackToList}
        tournamentName={tournament?.name}
        pendingCount={canApprove ? pendingList.length : 0}
      />

      {/* 서브 탭 바 (세그먼트 컨트롤) */}
      <View style={{ backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 14, paddingVertical: 8 }}>
        <View
          style={{
            flexDirection: 'row',
            width: '100%',
            maxWidth: 960,
            alignSelf: 'center',
            backgroundColor: '#F1F5F9',
            borderRadius: 10,
            padding: 3,
            gap: 4
          }}
        >
          <TouchableOpacity
            style={[
              styles.topNavTab,
              { paddingVertical: 8 },
              subTab === 'apply' && { backgroundColor: '#FFFFFF', elevation: 1 }
            ]}
            onPress={() => setSubTab('apply')}
          >
            <Text style={[styles.topNavTabText, subTab === 'apply' && { color: '#2563EB', fontWeight: '700' }]}>
              {!isClosed && isRegClosed ? '🔒 참가신청 마감' : t('regSubApply')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.topNavTab,
              { paddingVertical: 8 },
              subTab === 'lookup' && { backgroundColor: '#FFFFFF', elevation: 1 }
            ]}
            onPress={() => setSubTab('lookup')}
          >
            <Text style={[styles.topNavTabText, subTab === 'lookup' && { color: '#2563EB', fontWeight: '700' }]}>
              {!isClosed && isEditClosed ? '🔒 조회·수정 마감' : t('regSubLookup')}
            </Text>
          </TouchableOpacity>

          {canApprove && (
            <TouchableOpacity
              style={[
                styles.topNavTab,
                { paddingVertical: 8 },
                subTab === 'manage' && { backgroundColor: '#FFFFFF', elevation: 1 }
              ]}
              onPress={() => setSubTab('manage')}
            >
              <Text style={[styles.topNavTabText, subTab === 'manage' && { color: '#2563EB', fontWeight: '700' }]}>
                {t('regSubManage', { count: pendingList.length })}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.pageContentWrap}>
        {canApprove && (
          <View style={[styles.cardBox, { padding: 14, borderColor: '#CBD5E1' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A', flexShrink: 1 }}>
                🔒 신청 · 조회·수정 마감 설정 (운영자 전용)
              </Text>
              <TouchableOpacity
                style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E1' }}
                onPress={() => setShowDeadlineForm((v) => !v)}
              >
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155' }}>
                  {showDeadlineForm ? '일시 설정 ▲' : '자동 마감 일시 ▼'}
                </Text>
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <TouchableOpacity
                disabled={savingControls}
                style={{
                  flex: 1,
                  minWidth: 210,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingVertical: 10,
                  paddingHorizontal: 12,
                  borderRadius: 10,
                  borderWidth: 1.5,
                  gap: 8,
                  backgroundColor: isRegClosed ? '#FEF2F2' : '#F0FDF4',
                  borderColor: isRegClosed ? '#FCA5A5' : '#86EFAC'
                }}
                onPress={handleToggleRegClosed}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: isRegClosed ? '#B91C1C' : '#0F172A' }}>
                    참가신청
                  </Text>
                  <Text style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
                    {isRegClosed
                      ? closeState.regCloseReason === 'deadline'
                        ? `자동 마감됨 (${closeState.regDeadline})`
                        : '수동 마감됨 (신규 신청 차단)'
                      : closeState.regDeadline
                      ? `진행 중 · 자동 ${closeState.regDeadline}`
                      : '진행 중 (신규 신청 가능)'}
                  </Text>
                </View>
                <View style={{ backgroundColor: isRegClosed ? '#DC2626' : '#059669', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8 }}>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFF' }}>
                    {isRegClosed ? '마감 해제' : '마감하기'}
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                disabled={savingControls}
                style={{
                  flex: 1,
                  minWidth: 210,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingVertical: 10,
                  paddingHorizontal: 12,
                  borderRadius: 10,
                  borderWidth: 1.5,
                  gap: 8,
                  backgroundColor: isEditClosed ? '#FFFBEB' : '#F0FDF4',
                  borderColor: isEditClosed ? '#FCD34D' : '#86EFAC'
                }}
                onPress={handleToggleEditClosed}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: isEditClosed ? '#B45309' : '#0F172A' }}>
                    신청 조회 · 수정
                  </Text>
                  <Text style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
                    {isEditClosed
                      ? closeState.editCloseReason === 'deadline'
                        ? `자동 마감됨 (${closeState.editDeadline})`
                        : '수동 마감됨 (조회·취소 차단)'
                      : closeState.editDeadline
                      ? `허용 중 · 자동 ${closeState.editDeadline}`
                      : '허용 중 (조회·취소 가능)'}
                  </Text>
                </View>
                <View style={{ backgroundColor: isEditClosed ? '#D97706' : '#059669', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8 }}>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#FFF' }}>
                    {isEditClosed ? '마감 해제' : '마감하기'}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
            {showDeadlineForm && (
              <View style={{ marginTop: 10, padding: 10, backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0' }}>
                <Text style={styles.fieldLabel}>참가신청 자동 마감 일시 (예: 2026-12-25 18:00)</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 8, backgroundColor: '#FFF' }]}
                  placeholder="비워두면 자동 마감 없음 (날짜만 입력 시 23:59)"
                  value={draftRegDeadline}
                  onChangeText={setDraftRegDeadline}
                />
                <Text style={styles.fieldLabel}>신청 조회·수정 자동 마감 일시 (예: 2026-12-26 23:59)</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 8, backgroundColor: '#FFF' }]}
                  placeholder="비워두면 자동 마감 없음 (날짜만 입력 시 23:59)"
                  value={draftEditDeadline}
                  onChangeText={setDraftEditDeadline}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    disabled={savingControls}
                    style={{ flex: 1, backgroundColor: '#E2E8F0', paddingVertical: 9, borderRadius: 8, alignItems: 'center' }}
                    onPress={() => {
                      setDraftRegDeadline('');
                      setDraftEditDeadline('');
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#334155' }}>일시 비우기</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={savingControls}
                    style={{ flex: 2, backgroundColor: '#2563EB', paddingVertical: 9, borderRadius: 8, alignItems: 'center' }}
                    onPress={handleSaveDeadlines}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFF' }}>
                      {savingControls ? '저장 중...' : '자동 마감 일시 저장'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        )}

        {isClosed && (
          <View
            style={[
              styles.cardBox,
              { backgroundColor: '#F8FAFC', borderColor: '#CBD5E1', paddingVertical: 14 }
            ]}
          >
            <Text style={{ fontSize: 13, fontWeight: '700', color: '#334155', textAlign: 'center' }}>
              {t('tourneyClosedRegNotice')}
            </Text>
          </View>
        )}

        {/* ===================================================== */}
        {/* SUB-TAB 1: 참가 신청하기 */}
        {/* ===================================================== */}
        {subTab === 'apply' && !isClosed && isRegClosed && !canApprove && (
          <View style={[styles.cardBox, { borderColor: '#FCA5A5', alignItems: 'center', paddingVertical: 24 }]}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: '#B91C1C', marginBottom: 6 }}>
              🔒 참가신청이 마감되었습니다
            </Text>
            <Text style={{ fontSize: 13, color: '#475569', textAlign: 'center', lineHeight: 20 }}>
              {closeState.regCloseReason === 'deadline'
                ? `마감 일시(${closeState.regDeadline})가 지나 신규 참가신청이 종료되었습니다.`
                : '운영자에 의해 참가신청이 마감되어 신규 신청할 수 없습니다.'}
            </Text>
            {!isEditClosed && (
              <TouchableOpacity
                style={{ marginTop: 12, backgroundColor: '#2563EB', paddingVertical: 9, paddingHorizontal: 16, borderRadius: 9 }}
                onPress={() => setSubTab('lookup')}
              >
                <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '700' }}>신청 조회 · 수정으로 이동 →</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {subTab === 'apply' && !isClosed && (!isRegClosed || canApprove) && (
          <View style={styles.cardBox}>
            {isRegClosed && canApprove && (
              <View style={{ backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 10, padding: 10, marginBottom: 12 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#B45309', textAlign: 'center' }}>
                  🔒 현재 일반 참가신청 마감 상태입니다. (운영자 권한으로 현장 추가 등록 가능)
                </Text>
              </View>
            )}
            <Text style={styles.sectionTitle}>{t('regFormTitle')}</Text>
            <Text style={styles.infoText}>
              {t('regFormDesc')}
            </Text>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <Text style={[styles.fieldLabel, { marginBottom: 0 }]}>성명 * (입력 시 공용 선수 DB 자동 검색)</Text>
              {regRealName.trim() !== '' && (
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#2563EB' }}>
                  대진표 표기: {formatPlayerShortName(regRealName.trim(), regGrade, regGradePlus ? '+' : '')}
                </Text>
              )}
            </View>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 8 }]}
              placeholder="성명 입력 (예: 홍길동)"
              value={regRealName}
              onChangeText={(txt) => {
                setRegRealName(txt);
                setShowDbSuggest(true);
              }}
            />

            {regDbSuggestions.length > 0 && (
              <View
                style={{
                  backgroundColor: '#F8FAFC',
                  borderWidth: 1,
                  borderColor: '#93C5FD',
                  borderRadius: 10,
                  marginBottom: 12,
                  overflow: 'hidden'
                }}
              >
                <Text style={{ backgroundColor: '#EFF6FF', fontSize: 11, fontWeight: '700', color: '#1D4ED8', paddingHorizontal: 10, paddingVertical: 5 }}>
                  👥 공용 선수 DB에서 바로 선택
                </Text>
                {regDbSuggestions.map((p, idx) => (
                  <TouchableOpacity
                    key={`lreg-sug-${p.name}-${idx}`}
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      borderTopWidth: 1,
                      borderColor: '#E2E8F0'
                    }}
                    onPress={() => handlePickFromDbLegacy(p)}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A' }}>
                      {formatPlayerDbLabel(p)}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#64748B' }}>
                      {getDisplayClubName(p.club, t)} · {p.gender === 'female' ? '여' : '남'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <Text style={styles.fieldLabel}>성별</Text>
            <View style={[styles.radioGroup, { marginBottom: 12 }]}>
              <TouchableOpacity
                style={[styles.radioBtn, { paddingVertical: 8 }, regGender === 'male' && styles.radioBtnActive]}
                onPress={() => setRegGender('male')}
              >
                <Text style={[styles.radioText, regGender === 'male' && styles.radioTextActive]}>남자</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.radioBtn, { paddingVertical: 8 }, regGender === 'female' && styles.radioBtnActive]}
                onPress={() => setRegGender('female')}
              >
                <Text style={[styles.radioText, regGender === 'female' && styles.radioTextActive]}>여자</Text>
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <Text style={[styles.fieldLabel, { marginBottom: 0 }]}>부수 선택 (선수부 ~ 15부)</Text>
              <TextInput
                style={{
                  borderWidth: 1,
                  borderColor: '#93C5FD',
                  borderRadius: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  width: 72,
                  textAlign: 'center',
                  fontSize: 12,
                  fontWeight: '700',
                  backgroundColor: '#EFF6FF',
                  color: '#1D4ED8'
                }}
                placeholder="부수"
                value={regGradeText}
                onChangeText={(txt) => {
                  setRegGradeText(txt);
                  const s = txt.trim();
                  if (!s || hasDecimalGradeError(s)) {
                    setRegGrade(null);
                    return;
                  }
                  const parsed = parseStrictPublicGrade(s, { required: true });
                  if (parsed.ok) {
                    setRegGrade(parsed.grade);
                    setRegGradePm(parsed.plusMinus);
                    setRegGradePlus(parsed.plusMinus === '+');
                  }
                }}
              />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {PLAYER_GRADES.map((g) => {
                const active = regGrade === g.value;
                return (
                  <TouchableOpacity
                    key={`rg-${g.value}`}
                    style={[
                      styles.smallTag,
                      { marginRight: 0 },
                      active && { backgroundColor: '#2563EB', borderColor: '#2563EB' }
                    ]}
                    onPress={() => {
                      setRegGrade(g.value);
                      setRegGradeText(
                        g.value === 0
                          ? `선수부${regGradePlus ? '+' : ''}`
                          : `${g.value}${regGradePlus ? '+' : ''}`
                      );
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: active ? '#FFF' : '#334155' }}>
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
                    paddingHorizontal: 14,
                    borderColor: '#DC2626',
                    backgroundColor: regGradePlus ? '#DC2626' : '#FEF2F2'
                  }
                ]}
                onPress={() => {
                  const target = regGrade === null ? 6 : regGrade;
                  const nextPm = regGradePm === '+' ? '' : '+';
                  if (regGrade === null) setRegGrade(target);
                  setRegGradePm(nextPm);
                  setRegGradePlus(nextPm === '+');
                  setRegGradeText(target === 0 ? `선수부${nextPm}` : `${target}${nextPm}`);
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '800', color: regGradePm === '+' ? '#FFFFFF' : '#DC2626' }}>
                  {regGradePm === '+' ? '✓ +' : '+'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.smallTag,
                  {
                    marginRight: 0,
                    paddingHorizontal: 14,
                    borderColor: '#2563EB',
                    backgroundColor: regGradePm === '-' ? '#2563EB' : '#EFF6FF'
                  }
                ]}
                onPress={() => {
                  const target = regGrade === null ? 6 : regGrade;
                  const nextPm = regGradePm === '-' ? '' : '-';
                  if (regGrade === null) setRegGrade(target);
                  setRegGradePm(nextPm);
                  setRegGradePlus(false);
                  setRegGradeText(target === 0 ? `선수부${nextPm}` : `${target}${nextPm}`);
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '800', color: regGradePm === '-' ? '#FFFFFF' : '#2563EB' }}>
                  {regGradePm === '-' ? '✓ -' : '-'}
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.fieldLabel}>{t('regClubFieldLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('regClubPlaceholder')}
              value={regClub}
              onChangeText={setRegClub}
            />

            <Text style={styles.fieldLabel}>{t('regTeamFieldLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('regTeamPlaceholder')}
              value={regTeamName}
              onChangeText={setRegTeamName}
            />

            <Text style={styles.fieldLabel}>{t('regDivisionLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('regDivisionPlaceholder')}
              value={regDivision}
              onChangeText={setRegDivision}
            />

            <Text style={styles.fieldLabel}>간편인증 4자리 PIN 번호 * (신청 조회·수정 및 본인 경기 점수 입력용)</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="숫자 4자리 입력 (예: 1234)"
              keyboardType="number-pad"
              maxLength={4}
              secureTextEntry
              value={regPin}
              onChangeText={(txt) => setRegPin(txt.replace(/[^0-9]/g, '').slice(0, 4))}
            />

            <Text style={styles.fieldLabel}>{t('regNoteFieldLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 16 }]}
              placeholder={t('regNotePlaceholder')}
              value={regNote}
              onChangeText={setRegNote}
            />

            <TouchableOpacity style={styles.genBtn} onPress={handleSubmitRegistration}>
              <Text style={styles.genBtnText}>
                {canApprove ? t('regSubmitAdminBtn') : t('regSubmitGuestBtn')}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ===================================================== */}
        {/* SUB-TAB 2: 내 신청 조회 및 수정 */}
        {/* ===================================================== */}
        {subTab === 'lookup' && (
          <View>
            {!isClosed && isEditClosed && !canApprove ? (
              <View style={[styles.cardBox, { borderColor: '#FCA5A5', alignItems: 'center', paddingVertical: 24 }]}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: '#B91C1C', marginBottom: 6 }}>
                  🔒 신청 조회 · 수정이 마감되었습니다
                </Text>
                <Text style={{ fontSize: 13, color: '#475569', textAlign: 'center', lineHeight: 20 }}>
                  {closeState.editCloseReason === 'deadline'
                    ? `마감 일시(${closeState.editDeadline})가 지나 개별 신청 조회 및 수정·취소가 제한됩니다.`
                    : '운영자에 의해 신청 조회 및 수정·취소가 마감되었습니다.'}
                  {'\n'}변경이 필요한 경우 대회 운영자에게 문의해 주세요.
                </Text>
              </View>
            ) : (
            <>
            {!isClosed && isEditClosed && canApprove && (
              <View style={{ backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 10, padding: 10, marginBottom: 12 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#B45309', textAlign: 'center' }}>
                  🔒 현재 일반 신청 조회·수정 마감 상태입니다. (운영자 권한으로 조회·수정·취소 가능)
                </Text>
              </View>
            )}
            <View style={styles.cardBox}>
              <Text style={styles.sectionTitle}>{t('regLookupTitle')}</Text>
              <Text style={styles.infoText}>
                {canApprove ? t('regLookupAdminDesc') : t('regLookupGuestDesc')}
              </Text>

              <Text style={styles.fieldLabel}>{t('regLookupNameLabel')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                placeholder={t('regNamePlaceholder')}
                value={searchName}
                onChangeText={setSearchName}
              />

              {!canApprove && (
                <>
                  <Text style={styles.fieldLabel}>{t('regLookupPinLabel')}</Text>
                  <TextInput
                    style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 14 }]}
                    placeholder={t('regLookupPinPlaceholder')}
                    keyboardType="number-pad"
                    maxLength={4}
                    secureTextEntry
                    value={searchPin}
                    onChangeText={(txt) => setSearchPin(txt.replace(/[^0-9]/g, ''))}
                  />
                </>
              )}

              <TouchableOpacity style={styles.genBtn} onPress={handleSearchMyRegistration}>
                <Text style={styles.genBtnText}>{t('regLookupBtn')}</Text>
              </TouchableOpacity>
            </View>

            {foundItem && (!isEditClosed || canApprove) && (
              <View style={styles.cardBox}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 12
                  }}
                >
                  <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#222' }}>
                    {t('regDetailTitle')}
                  </Text>
                  {renderStatusBadge(foundItem.status)}
                </View>

                <Text style={styles.fieldLabel}>{t('regLookupNameLabel')}</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editName}
                  onChangeText={setEditName}
                />

                <Text style={styles.fieldLabel}>{t('playerClubLabel')}</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editClub}
                  onChangeText={setEditClub}
                />

                <Text style={styles.fieldLabel}>{t('playerTeamLabel')}</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editTeamName}
                  onChangeText={setEditTeamName}
                />

                <Text style={styles.fieldLabel}>{t('regDivisionLabel')}</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editDivision}
                  onChangeText={setEditDivision}
                />



                <Text style={styles.fieldLabel}>{t('regNoteFieldLabel')}</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 14 }]}
                  value={editNote}
                  onChangeText={setEditNote}
                />

                {!isClosed && (
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TouchableOpacity
                      style={[styles.genBtn, { flex: 1, backgroundColor: '#EF4444', paddingVertical: 12 }]}
                      onPress={() => handleCancelRegistration(foundItem)}
                    >
                      <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('regCancelBtn')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.genBtn, { flex: 2, paddingVertical: 12 }]}
                      onPress={handleSaveEditedRegistration}
                    >
                      <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('formSaveEditBtn')}</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            )}

            </>
            )}

            {/* 현재 확정 참가자 공개 명단 */}
            <View style={styles.cardBox}>
              <Text style={styles.sectionTitle}>
                {t('regApprovedPublicTitle', { count: approvedList.length })}
              </Text>
              {approvedList.length === 0 ? (
                <Text style={{ color: '#888', fontSize: 13 }}>{t('regNoApprovedYet')}</Text>
              ) : (
                <View style={styles.tagWrap}>
                  {sortPlayers(approvedList).map((p) => (
                    <View key={p.id} style={styles.tag}>
                      <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#222' }}>
                        [{getDisplayClubName(p.club, t)}] {p.name}
                        {p.teamName ? ` (${p.teamName})` : ''}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </View>
        )}

        {/* ===================================================== */}
        {/* SUB-TAB 3: 운영자 승인 관리 (승인 시 선수 DB 자동 등록) */}
        {/* ===================================================== */}
        {canApprove && subTab === 'manage' && (
          <View>
            {/* 승인 대기 목록 */}
            <View style={styles.cardBox}>
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 10
                }}
              >
                <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>
                  {t('regPendingListTitle', { count: pendingList.length })}
                </Text>
                {pendingList.length > 0 && (
                  <TouchableOpacity style={styles.saveGroupBtn} onPress={handleApproveAllPending}>
                    <Text style={styles.saveGroupBtnText}>{t('regApproveAllBtn')}</Text>
                  </TouchableOpacity>
                )}
              </View>

              {pendingList.length === 0 ? (
                <Text style={{ color: '#888', fontSize: 13, paddingVertical: 10 }}>
                  {t('regNoPending')}
                </Text>
              ) : (
                pendingList.map((item) => (
                  <View
                    key={item.id}
                    style={{
                      paddingVertical: 12,
                      borderBottomWidth: 1,
                      borderColor: '#eee'
                    }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#222' }}>
                          [{getDisplayClubName(item.club, t)}] {item.name}
                          {item.teamName ? ` · ${item.teamName}` : ''}
                        </Text>
                        <Text style={{ fontSize: 12, color: '#666', marginTop: 2 }}>
                          {item.division ? t('regDivisionPrefix', { val: item.division }) : ''}
                          {item.phone ? t('regPhonePrefix', { val: item.phone }) : ''}
                        </Text>
                        {Boolean(item.note) && (
                          <Text style={{ fontSize: 12, color: '#1A73E8', marginTop: 2 }}>
                            {t('regMemoPrefix', { val: item.note })}
                          </Text>
                        )}
                      </View>

                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TouchableOpacity
                          style={{
                            backgroundColor: '#34A853',
                            paddingVertical: 7,
                            paddingHorizontal: 11,
                            borderRadius: 6
                          }}
                          onPress={() => handleApproveRegistration(item)}
                        >
                          <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>
                            {t('regApproveBtn')}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={{
                            backgroundColor: '#FDECEA',
                            borderWidth: 1,
                            borderColor: '#f5c2c7',
                            paddingVertical: 7,
                            paddingHorizontal: 9,
                            borderRadius: 6
                          }}
                          onPress={() => handleRejectRegistration(item)}
                        >
                          <Text style={{ color: '#D93025', fontSize: 12, fontWeight: 'bold' }}>
                            {t('regRejectBtn')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                ))
              )}
            </View>

            {/* 승인 완료 목록 */}
            <View style={styles.cardBox}>
              <Text style={styles.sectionTitle}>
                {t('regApprovedDbTitle', { count: approvedList.length })}
              </Text>
              {approvedList.length === 0 ? (
                <Text style={{ color: '#888', fontSize: 13 }}>{t('regNoApproved')}</Text>
              ) : (
                sortPlayers(approvedList).map((item, idx) => (
                  <View
                    key={item.id}
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      paddingVertical: 9,
                      borderBottomWidth: 1,
                      borderColor: '#f0f0f0'
                    }}
                  >
                    <Text style={{ fontSize: 14, color: '#222', flex: 1 }}>
                      {idx + 1}. [{getDisplayClubName(item.club, t)}] <Text style={{ fontWeight: 'bold' }}>{item.name}</Text>
                      {item.teamName ? ` (${item.teamName})` : ''}
                    </Text>
                    <TouchableOpacity
                      onPress={() => handleCancelRegistration(item)}
                      style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                    >
                      <Text style={{ fontSize: 12, color: '#D93025' }}>{t('delete')}</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </View>

            {rejectedList.length > 0 && (
              <View style={styles.cardBox}>
                <Text style={[styles.sectionTitle, { color: '#888' }]}>
                  {t('regRejectedTitle', { count: rejectedList.length })}
                </Text>
                {rejectedList.map((item) => (
                  <View
                    key={item.id}
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      paddingVertical: 8
                    }}
                  >
                    <Text style={{ fontSize: 13, color: '#777' }}>
                      [{getDisplayClubName(item.club, t)}] {item.name}
                    </Text>
                    <TouchableOpacity
                      style={{
                        backgroundColor: '#eef4fd',
                        paddingVertical: 5,
                        paddingHorizontal: 10,
                        borderRadius: 6
                      }}
                      onPress={() => handleApproveRegistration(item)}
                    >
                      <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#1A73E8' }}>
                        {t('regReapproveBtn')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

// =========================================================
// 5. 메뉴 3: [전체 대진표 현황] 조별 편성 및 본선 진출 현황표
//    (예: 1조: 홍길동1, 김철수2, 이영희3, 이순신4 ...)
// =========================================================
export function TournamentBracketOverviewScreen({
  tournament,
  groupAssignmentsMap = {},
  pendingCount: externalPendingCount = undefined,
  onSelectTab,
  onBackToList
}) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};
  const tourneyCtx = useContext(TournamentContext) || {};
  const isAdmin = Boolean(authCtx.isSuperAdmin || authCtx.isAdmin);
  const isEnhanced = Array.isArray(tournament?.divisions) && tournament.divisions.length > 0;
  const shouldUseLiveSync = tourneyCtx.shouldUseLiveSync ?? true;
  const lastTourneySyncAt = tourneyCtx.lastTourneySyncAt ?? 0;

  // 대회보기에서 최종 확정·진행 중인 서브컬렉션(brackets, team_leagues, ind_divisions) 동기화
  const [bracketsMap, setBracketsMap] = useState({});
  const [teamLeaguesMap, setTeamLeaguesMap] = useState({});
  const [indDivisionsMap, setIndDivisionsMap] = useState({});
  const [loadingEnhanced, setLoadingEnhanced] = useState(false);
  const [selectedDivisionId, setSelectedDivisionId] = useState(null);
  const [legacyStageTab, setLegacyStageTab] = useState('league');
  const overviewScrollRef = useRef(null);
  const overviewCaptureRef = useRef(null);

  useEffect(() => {
    setSelectedDivisionId(null);
    setLegacyStageTab('league');
  }, [tournament?.id]);

  useEffect(() => {
    if (!isEnhanced || !tournament?.id) {
      setBracketsMap({});
      setTeamLeaguesMap({});
      setIndDivisionsMap({});
      setLoadingEnhanced(false);
      return;
    }

    const bracketsCol = collection(db, 'tournaments', tournament.id, 'brackets');
    const leaguesCol = collection(db, 'tournaments', tournament.id, 'team_leagues');
    const indDivCol = collection(db, 'tournaments', tournament.id, 'ind_divisions');

    const snapToMap = (snap) => {
      const m = {};
      snap.docs.forEach((d) => {
        m[d.id] = d.data();
      });
      return m;
    };

    if (!shouldUseLiveSync) {
      let cancelled = false;
      setLoadingEnhanced(true);
      Promise.all([
        getDocs(bracketsCol).catch(() => null),
        getDocs(leaguesCol).catch(() => null),
        getDocs(indDivCol).catch(() => null)
      ]).then(([bSnap, lSnap, iSnap]) => {
        if (cancelled) return;
        if (bSnap) setBracketsMap(snapToMap(bSnap));
        if (lSnap) setTeamLeaguesMap(snapToMap(lSnap));
        if (iSnap) setIndDivisionsMap(snapToMap(iSnap));
        setLoadingEnhanced(false);
      });
      return () => {
        cancelled = true;
      };
    }

    setLoadingEnhanced(true);
    let readyMask = 0;
    const markReady = (bit) => {
      readyMask |= bit;
      if (readyMask === 7) setLoadingEnhanced(false);
    };

    const unsubB = onSnapshot(
      bracketsCol,
      (snap) => {
        setBracketsMap(snapToMap(snap));
        markReady(1);
      },
      () => markReady(1)
    );
    const unsubL = onSnapshot(
      leaguesCol,
      (snap) => {
        setTeamLeaguesMap(snapToMap(snap));
        markReady(2);
      },
      () => markReady(2)
    );
    const unsubI = onSnapshot(
      indDivCol,
      (snap) => {
        setIndDivisionsMap(snapToMap(snap));
        markReady(4);
      },
      () => markReady(4)
    );

    return () => {
      unsubB();
      unsubL();
      unsubI();
    };
  }, [isEnhanced, tournament?.id, shouldUseLiveSync, lastTourneySyncAt]);

  const activeStructures = useMemo(() => {
    if (Array.isArray(tournament?.matchStructures) && tournament.matchStructures.length > 0) {
      return tournament.matchStructures.filter((s) => s.isActive !== false);
    }
    return (tournament?.divisions || []).map((d) => ({
      structureId: `str_${d.id}`,
      name: d.name,
      eventType: d.eventType,
      stageMode: 'league_knockout'
    }));
  }, [tournament?.matchStructures, tournament?.divisions]);

  const leagueSessions = useMemo(
    () => (Array.isArray(tournament?.leagueSessions) ? tournament.leagueSessions : []),
    [tournament]
  );
  const tourneySessions = useMemo(
    () => (Array.isArray(tournament?.tourneySessions) ? tournament.tourneySessions : []),
    [tournament]
  );

  const pendingCount =
    externalPendingCount !== undefined
      ? externalPendingCount
      : (tournament?.registrations || []).filter((r) => r.status === 'pending').length;

  const totalAssignedPlayers = useMemo(() => {
    return leagueSessions.reduce((acc, g) => acc + (Array.isArray(g.players) ? g.players.length : 0), 0);
  }, [leagueSessions]);

  const formatOverviewTeamLabel = (e) => {
    const tName = e.teamName || e.name || '팀';
    const membersTxt = (e.members || [])
      .map((m) => {
        const parsed = splitPlayerNameAndGrade(m.realName || m.name, m.grade);
        const rName = (m.realName || parsed.realName || m.name || '').trim();
        const gVal =
          m.grade !== null && m.grade !== undefined && m.grade !== ''
            ? Number(m.grade)
            : parsed.grade;
        const pm = m.gradePlus || m.plusMinus === '+' || parsed.plusMinus === '+' ? '+' : '';
        const gTxt =
          gVal === null || Number.isNaN(gVal) ? '' : gVal === 0 ? `선${pm}` : `${gVal}${pm}`;
        return `${rName}${gTxt}`;
      })
      .filter(Boolean)
      .join(', ');
    const sumTxt =
      e.gradeSum !== null && e.gradeSum !== undefined && e.gradeSum !== ''
        ? `합${e.gradeSum}부`
        : '';
    const withdrawnSuffix = e.withdrawn ? ' (기권)' : '';
    if (membersTxt && sumTxt) return `${tName}(${membersTxt} · ${sumTxt})${withdrawnSuffix}`;
    if (membersTxt) return `${tName}(${membersTxt})${withdrawnSuffix}`;
    if (sumTxt) return `${tName}(${sumTxt})${withdrawnSuffix}`;
    return `${tName}${withdrawnSuffix}`;
  };

  // 부서별 표시 데이터 생성 (대회보기 확정 데이터 최우선 -> 미생성 시 구조화·매칭 초안 폴백)
  const enhancedOverviewItems = useMemo(() => {
    if (!isEnhanced) return [];

    return activeStructures.map((str) => {
      const sid = str.structureId;
      const isTeam = str.eventType === 'team';
      const assignedGroups = groupAssignmentsMap?.[sid]?.groups || [];

      if (isTeam) {
        const teamById = {};
        assignedGroups.forEach((g) => {
          (g.entries || []).forEach((team) => {
            if (team?.id) teamById[team.id] = team;
          });
        });

        const leagueDoc = teamLeaguesMap?.[sid];
        const leagueMatches = extractLeagueMatches(leagueDoc);
        const hasFinalizedLeague = leagueMatches.length > 0;

        const matchesByGroup = {};
        leagueMatches.forEach((m) => {
          const gid = m?.groupId || 'G1';
          if (!matchesByGroup[gid]) matchesByGroup[gid] = [];
          matchesByGroup[gid].push(m);
        });

        let leagueGroups = [];
        let leagueStatus = 'empty'; // 'finalized' | 'draft' | 'empty'

        if (hasFinalizedLeague) {
          leagueStatus = 'finalized';
          const orderedIds = [];
          const groupMetaById = {};
          assignedGroups.forEach((g) => {
            const gid = g.groupId;
            groupMetaById[gid] = g;
            if (matchesByGroup[gid]) orderedIds.push(gid);
          });
          Object.keys(matchesByGroup).forEach((gid) => {
            if (!orderedIds.includes(gid)) orderedIds.push(gid);
          });

          leagueGroups = orderedIds.map((gid, idx) => {
            const gMeta = groupMetaById[gid];
            const gMatches = matchesByGroup[gid] || [];
            const activeMatches = gMatches.filter((m) => !m.isVoid);
            const doneCount = activeMatches.filter((m) => m.status === 'finished').length;
            const voidCount = gMatches.length - activeMatches.length;

            // team_leagues에 실제 반영된 팀 목록 우선 추출 (팀명·기권·현장추가 최신 반영)
            const seenIds = new Set();
            const teamLabels = [];
            const pushTeam = (tid, fallbackName) => {
              if (!tid || seenIds.has(tid)) return;
              seenIds.add(tid);
              const rec = teamById[tid];
              if (rec) {
                teamLabels.push(
                  formatOverviewTeamLabel({
                    ...rec,
                    teamName: fallbackName || rec.teamName
                  })
                );
              } else {
                teamLabels.push(String(fallbackName || '팀').trim());
              }
            };
            gMatches.forEach((m) => {
              pushTeam(m.teamAId, m.teamAName);
              pushTeam(m.teamBId, m.teamBName);
            });

            return {
              id: gid,
              name: gMeta?.groupName || (orderedIds.length === 1 ? '풀리그' : `${idx + 1}조`),
              count: teamLabels.length,
              unit: '팀',
              text: teamLabels.join('\n'),
              hasMatches: activeMatches.length > 0 || voidCount > 0,
              done: doneCount,
              total: activeMatches.length,
              voidCount
            };
          });
        } else if (assignedGroups.length > 0) {
          leagueStatus = 'draft';
          leagueGroups = assignedGroups.map((g, idx) => {
            const entries = g.entries || [];
            return {
              id: g.groupId || `draft-${idx}`,
              name: g.groupName || `${idx + 1}조`,
              count: entries.length,
              unit: '팀',
              text: entries.map((e) => formatOverviewTeamLabel(e)).join('\n'),
              hasMatches: false,
              done: 0,
              total: 0,
              voidCount: 0
            };
          });
        }

        // 단체전 본선 토너먼트 (단일 및 상위부·하위부 멀티 브래킷 모두 지원)
        const teamBracketDocs = extractTeamBracketDocsForStructure(str, bracketsMap);
        const knockouts = [];
        teamBracketDocs.forEach(({ docId, bracketName, data: bracketDoc }) => {
          const rounds = Array.isArray(bracketDoc?.rounds) ? bracketDoc.rounds : [];
          if (rounds.length === 0) return;
          const size = (rounds[0]?.matches?.length || 0) * 2;
          const seenTeamIds = new Set();
          const teamNames = [];
          (rounds[0]?.matches || []).forEach((m) => {
            if (m?.teamAId && m.teamAName && m.teamAName !== '부전승(BYE)' && m.teamAName !== 'TBD') {
              if (!seenTeamIds.has(m.teamAId)) {
                seenTeamIds.add(m.teamAId);
                teamNames.push(m.teamAName);
              }
            }
            if (m?.teamBId && m.teamBName && m.teamBName !== '부전승(BYE)' && m.teamBName !== 'TBD') {
              if (!seenTeamIds.has(m.teamBId)) {
                seenTeamIds.add(m.teamBId);
                teamNames.push(m.teamBName);
              }
            }
          });

          let totalM = 0;
          let doneM = 0;
          rounds.forEach((rnd) => {
            (rnd?.matches || []).forEach((m) => {
              if (!m || m.isBye || !m.teamAId || !m.teamBId) return;
              totalM += 1;
              if (m.status === 'finished' || m.winnerTeamId) doneM += 1;
            });
          });

          const finalMatch = rounds[rounds.length - 1]?.matches?.[0] || null;
          const winnerName = finalMatch?.winnerTeamId
            ? finalMatch.winnerTeamId === finalMatch.teamAId
              ? finalMatch.teamAName
              : finalMatch.teamBName
            : null;

          knockouts.push({
            id: docId,
            name: teamBracketDocs.length > 1 ? `본선 ${bracketName}` : (bracketName && bracketName !== '통합부' ? `본선 ${bracketName}` : '본선 토너먼트'),
            size,
            count: teamNames.length,
            unit: '팀',
            text: teamNames.join('\n'),
            done: doneM,
            total: totalM,
            winner: winnerName
          });
        });

        return {
          str,
          isTeam: true,
          leagueStatus,
          leagueGroups,
          knockouts
        };
      }

      // 개인전 부서 (ind_divisions/{structureId} + brackets/{safeSid}__{safeDivName})
      const indDoc = indDivisionsMap?.[sid];
      const indLeagues = Array.isArray(indDoc?.leagueSessions) ? indDoc.leagueSessions : [];
      const hasIndMatches = indLeagues.some((g) => Array.isArray(g.matches) && g.matches.length > 0);
      const hasIndLeagueDoc = indLeagues.length > 0;

      let leagueGroups = [];
      let leagueStatus = 'empty'; // 'finalized' | 'roster_only' | 'draft' | 'empty'

      if (hasIndLeagueDoc) {
        leagueStatus = hasIndMatches ? 'finalized' : 'roster_only';
        leagueGroups = indLeagues.map((g, idx) => {
          const pList = Array.isArray(g.players) ? g.players : [];
          const mList = Array.isArray(g.matches) ? g.matches : [];
          const doneCnt = mList.filter((m) => m.completed).length;
          return {
            id: g.id || `ind-g-${idx}`,
            name: g.name || `${idx + 1}조`,
            count: pList.length,
            unit: '명',
            text: pList.join(', '),
            hasMatches: mList.length > 0,
            done: doneCnt,
            total: mList.length,
            voidCount: 0
          };
        });
      } else if (assignedGroups.length > 0) {
        leagueStatus = 'draft';
        leagueGroups = assignedGroups.map((g, idx) => {
          const entries = g.entries || [];
          return {
            id: g.groupId || `ind-draft-${idx}`,
            name: g.groupName || `${idx + 1}조`,
            count: entries.length,
            unit: '명',
            text: entries
              .map((e) => formatPlayerShortName(e.realName || e.name, e.grade))
              .join(', '),
            hasMatches: false,
            done: 0,
            total: 0,
            voidCount: 0
          };
        });
      }

      // 개인전 본선 토너먼트 추출
      const knockouts = [];
      const seenBracketIds = new Set();
      const safePrefix = `${toSafeDocId(sid)}__`;

      const pushIndBracket = (id, name, rawSize, rawEntryList, roundsArr) => {
        if (!Array.isArray(roundsArr) || roundsArr.length === 0) return;
        const size = rawSize || (roundsArr[0]?.length || 0) * 2;
        const validFromEntry = Array.isArray(rawEntryList)
          ? rawEntryList.filter((n) => n && n !== 'BYE' && n !== 'WAITING')
          : [];
        const entryNames = [...validFromEntry];
        if (entryNames.length === 0) {
          (roundsArr[0] || []).forEach((m) => {
            if (m?.p1 && m.p1 !== 'BYE' && m.p1 !== 'WAITING' && !entryNames.includes(m.p1)) {
              entryNames.push(m.p1);
            }
            if (m?.p2 && m.p2 !== 'BYE' && m.p2 !== 'WAITING' && !entryNames.includes(m.p2)) {
              entryNames.push(m.p2);
            }
          });
        }

        let totalM = 0;
        let doneM = 0;
        roundsArr.forEach((rnd) => {
          (rnd || []).forEach((m) => {
            if (!m || m.p1 === 'BYE' || m.p2 === 'BYE' || m.p1 === 'WAITING' || m.p2 === 'WAITING') return;
            totalM += 1;
            if (m.winner && m.winner !== 'BYE' && m.winner !== 'WAITING') doneM += 1;
          });
        });

        const finalMatch = roundsArr[roundsArr.length - 1]?.[0] || null;
        const winnerName =
          finalMatch?.winner && finalMatch.winner !== 'BYE' && finalMatch.winner !== 'WAITING'
            ? finalMatch.winner
            : null;

        knockouts.push({
          id,
          name: name || '본선 토너먼트',
          size,
          count: entryNames.length,
          unit: '명',
          text: entryNames.join(', '),
          done: doneM,
          total: totalM,
          winner: winnerName
        });
      };

      (Array.isArray(indDoc?.tourneySessions) ? indDoc.tourneySessions : []).forEach((ts) => {
        const scopedId = `${safePrefix}${toSafeDocId(ts.name)}`;
        const subDoc = bracketsMap?.[scopedId];
        let roundsArr = deserializeRoundsFromFirestore(ts.rounds, ts.roundsMap);
        if (roundsArr.length === 0 && subDoc) {
          roundsArr = deserializeRoundsFromFirestore(subDoc.rounds, subDoc.roundsMap);
        }
        if (roundsArr.length > 0) {
          seenBracketIds.add(scopedId);
          pushIndBracket(
            ts.id || scopedId,
            ts.name,
            ts.size || subDoc?.size,
            (Array.isArray(ts.entryList) && ts.entryList.length > 0) ? ts.entryList : subDoc?.entryList,
            roundsArr
          );
        }
      });

      Object.entries(bracketsMap || {}).forEach(([docId, bDoc]) => {
        if (!docId.startsWith(safePrefix) || seenBracketIds.has(docId)) return;
        const roundsArr = deserializeRoundsFromFirestore(bDoc?.rounds, bDoc?.roundsMap);
        if (roundsArr.length > 0) {
          pushIndBracket(
            docId,
            bDoc?.division || docId.slice(safePrefix.length),
            bDoc?.size,
            bDoc?.entryList,
            roundsArr
          );
        }
      });

      return {
        str,
        isTeam: false,
        leagueStatus,
        leagueGroups,
        knockouts
      };
    });
  }, [isEnhanced, activeStructures, groupAssignmentsMap, teamLeaguesMap, indDivisionsMap, bracketsMap]);

  const enhancedSummary = useMemo(() => {
    if (!isEnhanced) return null;
    let totalGroups = 0;
    let totalInd = 0;
    let totalTeams = 0;
    let totalBrackets = 0;
    let doneMatches = 0;
    let totalMatches = 0;

    enhancedOverviewItems.forEach((item) => {
      totalGroups += item.leagueGroups.length;
      item.leagueGroups.forEach((g) => {
        if (item.isTeam) totalTeams += g.count;
        else totalInd += g.count;
        if (g.hasMatches) {
          doneMatches += g.done;
          totalMatches += g.total;
        }
      });
      totalBrackets += item.knockouts.length;
      item.knockouts.forEach((k) => {
        doneMatches += k.done;
        totalMatches += k.total;
      });
    });

    return { totalGroups, totalInd, totalTeams, totalBrackets, doneMatches, totalMatches };
  }, [isEnhanced, enhancedOverviewItems]);

  // 경기(부서)별 선택 탭: 기본값은 대진이 있는 첫 번째 경기 (없으면 첫 번째 부서)
  const activeDivisionId = useMemo(() => {
    if (!isEnhanced || enhancedOverviewItems.length === 0) return null;
    if (selectedDivisionId === '__ALL__' && enhancedOverviewItems.length > 1) return '__ALL__';
    if (
      selectedDivisionId &&
      enhancedOverviewItems.some((item) => item.str.structureId === selectedDivisionId)
    ) {
      return selectedDivisionId;
    }
    const firstWithData = enhancedOverviewItems.find(
      (item) => item.leagueGroups.length > 0 || item.knockouts.length > 0
    );
    return (firstWithData || enhancedOverviewItems[0])?.str?.structureId || null;
  }, [isEnhanced, enhancedOverviewItems, selectedDivisionId]);

  const visibleEnhancedItems = useMemo(() => {
    if (!isEnhanced || enhancedOverviewItems.length === 0) return [];
    if (activeDivisionId === '__ALL__') return enhancedOverviewItems;
    return enhancedOverviewItems.filter((item) => item.str.structureId === activeDivisionId);
  }, [isEnhanced, enhancedOverviewItems, activeDivisionId]);

  const handleSelectDivisionTab = (nextId) => {
    setSelectedDivisionId(nextId);
    overviewScrollRef.current?.scrollTo?.({ y: 0, animated: false });
  };

  // 대진표 현황 텍스트 공유 / 클립보드 복사 (현재 선택된 부서 또는 전체)
  const handleShareBracketOverview = async () => {
    const details = tournament?.details || {};
    const lines = [t('bracketOvShareTitle', { name: tournament?.name || '' })];
    if (details.eventDate) lines.push(`📅 ${details.eventDate}`);
    if (details.venue) lines.push(`📍 ${details.venue}`);
    lines.push('');

    if (isEnhanced) {
      const targetItems = visibleEnhancedItems.length > 0 ? visibleEnhancedItems : enhancedOverviewItems;
      if (targetItems.length === 0) {
        showNotice(t('notice'), t('bracketOvNoLeague'));
        return;
      }
      targetItems.forEach(({ str, isTeam, leagueGroups, knockouts }) => {
        lines.push(`📌 [${isTeam ? '단체전' : '개인전'}] ${str.name}`);
        if (leagueGroups.length > 0) {
          leagueGroups.forEach((g) => {
            const progressTxt = g.hasMatches ? ` (${g.done}/${g.total}경기)` : '';
            if (isTeam) {
              lines.push(`  ■ ${g.name} (${g.count}${g.unit})${progressTxt}`);
              String(g.text || '')
                .split('\n')
                .filter(Boolean)
                .forEach((teamLine) => lines.push(`    - ${teamLine}`));
            } else {
              lines.push(`  - ${g.name}(${g.count}${g.unit}): ${g.text || '-'}${progressTxt}`);
            }
          });
        }
        if (knockouts.length > 0) {
          knockouts.forEach((ko) => {
            const winSuffix = ko.winner ? ` · 우승: ${ko.winner}` : '';
            const koProgress = ko.total > 0 ? ` (${ko.done}/${ko.total}경기)` : '';
            lines.push(`  🏆 ${ko.name} (${ko.size}강 · 참가 ${ko.count}${ko.unit})${winSuffix}${koProgress}`);
            if (ko.text) {
              if (isTeam) {
                String(ko.text)
                  .split('\n')
                  .filter(Boolean)
                  .forEach((teamLine) => lines.push(`    · ${teamLine}`));
              } else {
                lines.push(`    ${ko.text}`);
              }
            }
          });
        }
        if (leagueGroups.length === 0 && knockouts.length === 0) {
          lines.push('  - 대진표 미편성');
        }
        lines.push('');
      });
    } else {
      if (leagueSessions.length > 0) {
        lines.push(`🔄 ${t('bracketOvLeagueTitle')}`);
        leagueSessions.forEach((group, idx) => {
          const pList = Array.isArray(group.players) ? group.players : [];
          const gName = group.name || t('bracketOvGroupFallback', { num: idx + 1 });
          lines.push(`  - ${gName}(${pList.length}명): ${pList.length > 0 ? pList.join(', ') : '-'}`);
        });
        lines.push('');
      }
      const activeTourneys = tourneySessions.filter((ts) => {
        const roundsArr = deserializeRoundsFromFirestore(ts.rounds, ts.roundsMap);
        return ts.isActive && roundsArr.length > 0;
      });
      if (activeTourneys.length > 0) {
        lines.push(`🏆 ${t('bracketOvTourneyTitle')}`);
        activeTourneys.forEach((ts) => {
          const entries = Array.isArray(ts.entryList)
            ? ts.entryList.filter((n) => n && n !== 'BYE' && n !== 'WAITING')
            : [];
          lines.push(`  - ${ts.name} (${ts.size}강 · 참가 ${entries.length}명): ${entries.join(', ')}`);
        });
        lines.push('');
      }
    }

    try {
      const res = await shareTextSafe(
        lines.join('\n').trim(),
        `${tournament?.name || '대회'} 대진표 현황`
      );
      if (res?.method === 'clipboard') {
        showNotice(t('notice'), t('bracketOvCopied'));
      }
    } catch (e) {
      showNotice(t('error'), t('shareErrMsg'));
    }
  };

  // 대진표 현황 이미지 저장
  const handleSaveBracketOverviewImage = async () => {
    try {
      if (!overviewCaptureRef?.current) {
        showNotice(t('error'), t('captureNotReady'));
        return;
      }
      Keyboard.dismiss();
      const localUri = await captureViewToImage(overviewCaptureRef, { format: 'png', quality: 0.9 });
      if (Platform.OS === 'web') {
        downloadImageOnWeb(localUri, `대진표현황_${tournament?.name || '현황'}_${Date.now()}.png`);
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
      console.error('Bracket overview image capture error:', e);
      showNotice(t('error'), `${t('saveFailed')}\n(${e?.message || t('unknownError')})`);
    }
  };

  const renderLeagueStatusBadge = (status) => {
    if (status === 'finalized') {
      return (
        <View style={styles.statusBadgeApproved}>
          <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#047857' }}>
            ✅ 예선 대진 확정
          </Text>
        </View>
      );
    }
    if (status === 'roster_only') {
      return (
        <View
          style={{
            backgroundColor: '#EFF6FF',
            borderWidth: 1,
            borderColor: '#BFDBFE',
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 999
          }}
        >
          <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#1D4ED8' }}>
            조 편성 완료 · 대진 생성 전
          </Text>
        </View>
      );
    }
    if (status === 'draft') {
      return (
        <View style={styles.statusBadgePending}>
          <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#B45309' }}>
            매칭 초안 (대회보기 확정 전)
          </Text>
        </View>
      );
    }
    return null;
  };

  return (
    <View style={styles.screenContainer}>
      <TournamentTopNavBar
        activeTab="bracketOverview"
        onSelectTab={onSelectTab}
        onBackToList={onBackToList}
        tournamentName={tournament?.name}
        pendingCount={isAdmin ? pendingCount : 0}
      />

      <ScrollView ref={overviewScrollRef} style={{ flex: 1 }} contentContainerStyle={styles.pageContentWrap}>
        <View
          ref={overviewCaptureRef}
          collapsable={false}
          style={{ backgroundColor: '#F1F5F9', padding: 2 }}
        >
        {/* 상단 요약 헤더 */}
        <View style={styles.infoSectionCard}>
          <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#222', marginBottom: 4 }}>
            {t('bracketOvTitle')}
          </Text>
          <Text style={{ fontSize: 13, color: '#666', lineHeight: 19 }}>
            {isEnhanced && enhancedSummary
              ? `예선 총 ${enhancedSummary.totalGroups}개 조 · 배정 ${
                  enhancedSummary.totalInd > 0 ? `개인 ${enhancedSummary.totalInd}명` : ''
                }${enhancedSummary.totalInd > 0 && enhancedSummary.totalTeams > 0 ? ' / ' : ''}${
                  enhancedSummary.totalTeams > 0 ? `단체 ${enhancedSummary.totalTeams}팀` : ''
                }${enhancedSummary.totalInd === 0 && enhancedSummary.totalTeams === 0 ? '0명' : ''}${
                  enhancedSummary.totalBrackets > 0 ? ` · 본선 토너먼트 ${enhancedSummary.totalBrackets}개 확정` : ''
                }${
                  enhancedSummary.totalMatches > 0
                    ? ` · 전체 진행 ${enhancedSummary.doneMatches}/${enhancedSummary.totalMatches}경기`
                    : ''
                }`
              : t('bracketOvSummary', { groups: leagueSessions.length, players: totalAssignedPlayers })}
          </Text>
        </View>

        {isEnhanced && loadingEnhanced && (
          <View style={[styles.cardBox, { alignItems: 'center', paddingVertical: 20 }]}>
            <ActivityIndicator size="small" color="#2563EB" />
            <Text style={{ fontSize: 12, color: '#64748B', marginTop: 8 }}>
              대회보기 최종 확정 대진표를 불러오는 중...
            </Text>
          </View>
        )}

        {/* 오픈·단체전 경기(부서)별 탭 전환 + 최종 확정 예선 리그·본선 토너먼트 현황 */}
        {isEnhanced && !loadingEnhanced && (
          <View style={{ marginBottom: 16 }}>
            <Text style={styles.sectionTitle}>
              🤝 경기별 확정 대진표 현황 ({enhancedOverviewItems.length}개 경기)
            </Text>
            {enhancedOverviewItems.length === 0 ? (
              <View style={styles.cardBox}>
                <Text style={{ color: '#888', fontSize: 13 }}>
                  아직 [구조화·매칭] 및 [대회보기]에서 확정된 부서 대진표가 없습니다.
                </Text>
              </View>
            ) : (
              <>
                {/* 경기별 선택 탭 바 (2개 이상 경기일 때 표시) */}
                {enhancedOverviewItems.length > 1 && (
                  <View
                    style={{
                      backgroundColor: '#FFFFFF',
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: '#E2E8F0',
                      padding: 10,
                      marginBottom: 12,
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      gap: 6
                    }}
                  >
                    {enhancedOverviewItems.map(({ str, isTeam, leagueStatus, leagueGroups, knockouts }) => {
                      const active = activeDivisionId === str.structureId;
                      const hasData = leagueGroups.length > 0 || knockouts.length > 0;
                      const activeBg = isTeam ? '#1E3A8A' : '#115E59';
                      return (
                        <TouchableOpacity
                          key={str.structureId}
                          onPress={() => handleSelectDivisionTab(str.structureId)}
                          style={{
                            paddingHorizontal: 12,
                            paddingVertical: 8,
                            borderRadius: 16,
                            borderWidth: 1,
                            borderColor: active ? activeBg : '#CBD5E1',
                            backgroundColor: active ? activeBg : '#F8FAFC',
                            opacity: !hasData && !active ? 0.65 : 1
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12.5,
                              fontWeight: active ? '700' : '600',
                              color: active ? '#FFFFFF' : '#334155'
                            }}
                          >
                            [{isTeam ? '단체' : '개인'}] {str.name}
                            {leagueGroups.length > 0 ? ` (${leagueGroups.length}조)` : ''}
                            {leagueStatus === 'finalized' ? ' ✓' : ''}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                    <TouchableOpacity
                      onPress={() => handleSelectDivisionTab('__ALL__')}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 16,
                        borderWidth: 1,
                        borderColor: activeDivisionId === '__ALL__' ? '#0F172A' : '#CBD5E1',
                        backgroundColor: activeDivisionId === '__ALL__' ? '#0F172A' : '#FFFFFF'
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: activeDivisionId === '__ALL__' ? '700' : '600',
                          color: activeDivisionId === '__ALL__' ? '#FFFFFF' : '#475569'
                        }}
                      >
                        📋 전체 보기
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {visibleEnhancedItems.map(({ str, isTeam, leagueStatus, leagueGroups, knockouts }) => (
                <View key={str.structureId} style={styles.cardBox}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 6,
                      marginBottom: 10
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: '800',
                        color: isTeam ? '#7C3AED' : '#1D4ED8',
                        flexShrink: 1
                      }}
                    >
                      [{isTeam ? '단체전' : '개인전'}] {str.name}
                      {leagueGroups.length > 0 ? ` (${leagueGroups.length}개 조)` : ''}
                    </Text>
                    {renderLeagueStatusBadge(leagueStatus)}
                  </View>

                  {/* 예선 리그 표 */}
                  {leagueGroups.length === 0 ? (
                    str.stageMode === 'knockout_only' && knockouts.length > 0 ? null : (
                      <Text style={{ fontSize: 12.5, color: '#94A3B8', marginBottom: knockouts.length > 0 ? 12 : 0 }}>
                        아직 예선 조편성 및 대진표가 확정되지 않았습니다.
                      </Text>
                    )
                  ) : (
                    <>
                      <View style={[styles.groupTableContainer, { marginBottom: knockouts.length > 0 || str.stageMode !== 'full_league' ? 12 : 0 }]}>
                        {leagueGroups.map((g, gIdx) => (
                          <View
                            key={g.id || gIdx}
                            style={[
                              styles.groupTableRow,
                              gIdx === leagueGroups.length - 1 && { borderBottomWidth: 0 }
                            ]}
                          >
                            <View
                              style={[
                                styles.groupTableCellGroup,
                                isTeam && { backgroundColor: '#F3E8FF' }
                              ]}
                            >
                              <Text style={{ fontSize: 14, fontWeight: 'bold', color: isTeam ? '#7C3AED' : '#1A73E8' }}>
                                {g.name}
                              </Text>
                              <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                                ({g.count}{g.unit})
                              </Text>
                            </View>
                            <View style={styles.groupTableCellPlayers}>
                              <Text style={{ fontSize: 13.5, color: '#1E293B', lineHeight: 21, fontWeight: '600' }}>
                                {g.text || '배정 인원 없음'}
                              </Text>
                              {g.hasMatches ? (
                                <Text style={{ fontSize: 11, color: '#047857', marginTop: 4, fontWeight: '700' }}>
                                  대진 확정 · 경기 진행: {g.done} / {g.total}경기 완료
                                  {g.voidCount > 0 ? ` (무효 ${g.voidCount}경기)` : ''}
                                </Text>
                              ) : leagueStatus === 'roster_only' ? (
                                <Text style={{ fontSize: 11, color: '#1D4ED8', marginTop: 4, fontWeight: '600' }}>
                                  대회보기에서 [대진표 생성 및 경기 시작] 대기 중
                                </Text>
                              ) : (
                                <Text style={{ fontSize: 11, color: '#B45309', marginTop: 4, fontWeight: '600' }}>
                                  구조화·매칭 초안 — 대회보기에서 확정 시 자동 갱신
                                </Text>
                              )}
                            </View>
                          </View>
                        ))}
                      </View>
                    </>
                  )}

                  {/* 본선 토너먼트 현황 */}
                  {knockouts.length > 0 ? (
                    <View style={[styles.groupTableContainer, { marginBottom: 0 }]}>
                      {knockouts.map((ko, kIdx) => (
                        <View
                          key={ko.id || kIdx}
                          style={[
                            styles.groupTableRow,
                            kIdx === knockouts.length - 1 && { borderBottomWidth: 0 }
                          ]}
                        >
                          <View style={[styles.groupTableCellGroup, { backgroundColor: '#ECFDF5' }]}>
                            <Text style={{ fontSize: 13, fontWeight: '800', color: '#047857', textAlign: 'center' }}>
                              {ko.name}
                            </Text>
                            <Text style={{ fontSize: 11, color: '#059669', marginTop: 2, fontWeight: '700' }}>
                              {ko.size}강
                            </Text>
                          </View>
                          <View style={styles.groupTableCellPlayers}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
                              <Text style={{ fontSize: 13, fontWeight: '800', color: '#047857' }}>
                                🏆 {ko.size}강 본선 대진 확정 (참가 {ko.count}{ko.unit})
                              </Text>
                              {ko.winner && (
                                <View style={{ backgroundColor: '#FEF3C7', paddingVertical: 2, paddingHorizontal: 8, borderRadius: 999 }}>
                                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#92400E' }}>
                                    우승: {ko.winner}
                                  </Text>
                                </View>
                              )}
                            </View>
                            <Text style={{ fontSize: 13, color: '#334155', lineHeight: 20, fontWeight: '600' }}>
                              {ko.text || '진출자 집계 중'}
                            </Text>
                            {ko.total > 0 && (
                              <Text style={{ fontSize: 11, color: '#1D4ED8', marginTop: 4, fontWeight: '700' }}>
                                본선 진행: {ko.done} / {ko.total}경기 완료
                              </Text>
                            )}
                          </View>
                        </View>
                      ))}
                    </View>
                  ) : (
                    str.stageMode !== 'full_league' &&
                    leagueGroups.length > 0 && (
                      <Text style={{ fontSize: 12, color: '#64748B', paddingHorizontal: 2 }}>
                        ※ 본선 토너먼트: 아직 생성되지 않았습니다. ([대회보기]에서 본선 대진 생성 시 자동 표시)
                      </Text>
                    )
                  )}
                </View>
              ))}
              </>
            )}
          </View>
        )}

        {/* 구형 단일대회 하위 호환 (예선 리그 / 본선 토너먼트 탭 전환) */}
        {!isEnhanced && (
        <>
        <View
          style={{
            backgroundColor: '#FFFFFF',
            borderRadius: 14,
            borderWidth: 1,
            borderColor: '#E2E8F0',
            padding: 8,
            marginBottom: 12,
            flexDirection: 'row',
            gap: 6
          }}
        >
          <TouchableOpacity
            onPress={() => setLegacyStageTab('league')}
            style={{
              flex: 1,
              paddingVertical: 9,
              paddingHorizontal: 10,
              borderRadius: 10,
              backgroundColor: legacyStageTab === 'league' ? '#115E59' : '#F8FAFC',
              borderWidth: 1,
              borderColor: legacyStageTab === 'league' ? '#115E59' : '#CBD5E1',
              alignItems: 'center'
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: '700',
                color: legacyStageTab === 'league' ? '#FFFFFF' : '#334155'
              }}
            >
              🔄 {t('bracketOvLeagueTitle')} ({leagueSessions.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setLegacyStageTab('tournament')}
            style={{
              flex: 1,
              paddingVertical: 9,
              paddingHorizontal: 10,
              borderRadius: 10,
              backgroundColor: legacyStageTab === 'tournament' ? '#1E3A8A' : '#F8FAFC',
              borderWidth: 1,
              borderColor: legacyStageTab === 'tournament' ? '#1E3A8A' : '#CBD5E1',
              alignItems: 'center'
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: '700',
                color: legacyStageTab === 'tournament' ? '#FFFFFF' : '#334155'
              }}
            >
              🏆 {t('bracketOvTourneyTitle')} ({tourneySessions.length})
            </Text>
          </TouchableOpacity>
        </View>

        {legacyStageTab === 'league' && (
        <>
        <Text style={styles.sectionTitle}>{t('bracketOvLeagueTitle')}</Text>
        {leagueSessions.length === 0 ? (
          <View style={styles.cardBox}>
            <Text style={{ color: '#888', fontSize: 14 }}>{t('bracketOvNoLeague')}</Text>
          </View>
        ) : (
          <View style={styles.groupTableContainer}>
            {leagueSessions.map((group, idx) => {
              const pList = Array.isArray(group.players) ? group.players : [];
              const hasMatches = Array.isArray(group.matches) && group.matches.length > 0;
              const completedCnt = hasMatches
                ? group.matches.filter((m) => m.completed).length
                : 0;

              return (
                <View
                  key={group.id || idx}
                  style={[
                    styles.groupTableRow,
                    idx === leagueSessions.length - 1 && { borderBottomWidth: 0 }
                  ]}
                >
                  <View style={styles.groupTableCellGroup}>
                    <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1A73E8' }}>
                      {group.name || t('bracketOvGroupFallback', { num: idx + 1 })}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                      {t('bracketOvCountUnit', { count: pList.length })}
                    </Text>
                  </View>

                  <View style={styles.groupTableCellPlayers}>
                    {pList.length === 0 ? (
                      <Text style={{ fontSize: 13, color: '#999' }}>{t('bracketOvNoPlayers')}</Text>
                    ) : (
                      <Text style={{ fontSize: 14, color: '#222', lineHeight: 22, fontWeight: '500' }}>
                        {pList.join(', ')}
                      </Text>
                    )}

                    {hasMatches && (
                      <Text style={{ fontSize: 11, color: '#2E7D32', marginTop: 4, fontWeight: 'bold' }}>
                        {t('bracketOvMatchProgress', { done: completedCnt, total: group.matches.length })}
                      </Text>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}

        </>
        )}

        {legacyStageTab === 'tournament' && (
        <>
        <Text style={styles.sectionTitle}>{t('bracketOvTourneyTitle')}</Text>
        <View style={styles.groupTableContainer}>
          {tourneySessions.map((ts, idx) => {
            const roundsArr = deserializeRoundsFromFirestore(ts.rounds, ts.roundsMap);
            const active = ts.isActive && roundsArr.length > 0;
            const entries = Array.isArray(ts.entryList)
              ? ts.entryList.filter((n) => n && n !== 'BYE' && n !== 'WAITING')
              : [];

            return (
              <View
                key={ts.id || idx}
                style={[
                  styles.groupTableRow,
                  idx === tourneySessions.length - 1 && { borderBottomWidth: 0 }
                ]}
              >
                <View style={[styles.groupTableCellGroup, { backgroundColor: '#EAF3DE' }]}>
                  <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#2E7D32', textAlign: 'center' }}>
                    {ts.name}
                  </Text>
                </View>
                <View style={styles.groupTableCellPlayers}>
                  {active ? (
                    <>
                      <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1A73E8', marginBottom: 4 }}>
                        {t('bracketOvTourneyActive', { size: ts.size, count: entries.length })}
                      </Text>
                      <Text style={{ fontSize: 13, color: '#444', lineHeight: 20 }}>
                        {entries.join(', ')}
                      </Text>
                    </>
                  ) : (
                    <Text style={{ fontSize: 13, color: '#999' }}>
                      {t('bracketOvTourneyWaiting')}
                    </Text>
                  )}
                </View>
              </View>
            );
          })}
        </View>
        </>
        )}
        </>
        )}

        </View>

        {/* 하단 대진표 현황 공유 · 이미지 저장 바 */}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6, marginBottom: 10 }}>
          <TouchableOpacity
            style={[
              styles.actionBtn3,
              {
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: '#CBD5E1',
                paddingVertical: 13
              }
            ]}
            onPress={handleShareBracketOverview}
          >
            <Text style={[styles.actionBtn3Text, { color: '#0F172A', fontSize: 14 }]}>
              {t('bracketOvShareBtn')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.actionBtn3,
              {
                backgroundColor: '#0F766E',
                paddingVertical: 13
              }
            ]}
            onPress={handleSaveBracketOverviewImage}
          >
            <Text style={[styles.actionBtn3Text, { color: '#FFFFFF', fontSize: 14 }]}>
              {t('bracketOvSaveImgBtn')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* 하단 대회보기 바로가기 버튼 */}
        <TouchableOpacity
          style={[styles.genBtn, { marginTop: 0 }]}
          onPress={() => onSelectTab('play')}
        >
          <Text style={styles.genBtnText}>{t('bracketOvGoPlayBtn')}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

// =========================================================
// 6. 메뉴 5: [대회 결과] 단체전·개인전 부서별 1위·2위·공동 3위 최종 결과 & 대회 종료 잠금
// =========================================================
export function TournamentResultsScreen({
  tournament,
  groupAssignmentsMap = {},
  pendingCount: externalPendingCount = undefined,
  onSelectTab,
  onBackToList,
  onCloseTournament,
  onReopenTournament
}) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};
  const tourneyCtx = useContext(TournamentContext) || {};
  const isSuperAdmin = Boolean(authCtx.isSuperAdmin);
  const isAdmin = Boolean(authCtx.isSuperAdmin || authCtx.isAdmin);
  const isClosed = Boolean(tournament?.isClosed);
  const isEnhanced = Array.isArray(tournament?.divisions) && tournament.divisions.length > 0;
  const shouldUseLiveSync = tourneyCtx.shouldUseLiveSync ?? true;
  const lastTourneySyncAt = tourneyCtx.lastTourneySyncAt ?? 0;

  const resultsCaptureRef = useRef(null);
  const [certModalVisible, setCertModalVisible] = useState(false);

  // v11.1.2: 단체전·다중부서 결과 서브컬렉션(brackets, team_leagues, ind_divisions) 실시간/수동 동기화
  const [bracketsMap, setBracketsMap] = useState({});
  const [teamLeaguesMap, setTeamLeaguesMap] = useState({});
  const [indDivisionsMap, setIndDivisionsMap] = useState({});
  const [loadingEnhanced, setLoadingEnhanced] = useState(false);

  useEffect(() => {
    if (!isEnhanced || !tournament?.id) {
      setBracketsMap({});
      setTeamLeaguesMap({});
      setIndDivisionsMap({});
      setLoadingEnhanced(false);
      return;
    }

    const bracketsCol = collection(db, 'tournaments', tournament.id, 'brackets');
    const leaguesCol = collection(db, 'tournaments', tournament.id, 'team_leagues');
    const indDivCol = collection(db, 'tournaments', tournament.id, 'ind_divisions');

    const snapToMap = (snap) => {
      const m = {};
      snap.docs.forEach((d) => {
        m[d.id] = d.data();
      });
      return m;
    };

    if (!shouldUseLiveSync) {
      let cancelled = false;
      setLoadingEnhanced(true);
      Promise.all([
        getDocs(bracketsCol).catch(() => null),
        getDocs(leaguesCol).catch(() => null),
        getDocs(indDivCol).catch(() => null)
      ]).then(([bSnap, lSnap, iSnap]) => {
        if (cancelled) return;
        if (bSnap) setBracketsMap(snapToMap(bSnap));
        if (lSnap) setTeamLeaguesMap(snapToMap(lSnap));
        if (iSnap) setIndDivisionsMap(snapToMap(iSnap));
        setLoadingEnhanced(false);
      });
      return () => {
        cancelled = true;
      };
    }

    setLoadingEnhanced(true);
    let readyMask = 0;
    const markReady = (bit) => {
      readyMask |= bit;
      if (readyMask === 7) setLoadingEnhanced(false);
    };

    const unsubB = onSnapshot(
      bracketsCol,
      (snap) => {
        setBracketsMap(snapToMap(snap));
        markReady(1);
      },
      () => markReady(1)
    );
    const unsubL = onSnapshot(
      leaguesCol,
      (snap) => {
        setTeamLeaguesMap(snapToMap(snap));
        markReady(2);
      },
      () => markReady(2)
    );
    const unsubI = onSnapshot(
      indDivCol,
      (snap) => {
        setIndDivisionsMap(snapToMap(snap));
        markReady(4);
      },
      () => markReady(4)
    );

    return () => {
      unsubB();
      unsubL();
      unsubI();
    };
  }, [isEnhanced, tournament?.id, shouldUseLiveSync, lastTourneySyncAt]);

  const pendingCount =
    externalPendingCount !== undefined
      ? externalPendingCount
      : (tournament?.registrations || []).filter((r) => r.status === 'pending').length;
  const details = tournament?.details || {};

  const divisionResults = useMemo(() => {
    // 구형 단일 개인전 약식대회 하위 호환
    if (!isEnhanced) {
      const rawSessions = Array.isArray(tournament?.tourneySessions) ? tournament.tourneySessions : [];
      return rawSessions.map((s) => ({
        ...extractTournamentDivisionRanking(s),
        eventType: 'individual',
        isFullLeague: false,
        stageBadge: '',
        waitingMessage: ''
      }));
    }

    const structures =
      Array.isArray(tournament?.matchStructures) && tournament.matchStructures.length > 0
        ? tournament.matchStructures.filter((s) => s.isActive !== false)
        : (tournament?.divisions || []).map((d) => ({
            structureId: `str_${d.id}`,
            name: d.name,
            eventType: d.eventType,
            stageMode: 'league_knockout'
          }));

    const results = [];

    structures.forEach((str) => {
      const sid = str.structureId;

      if (str.eventType === 'team') {
        const groups = groupAssignmentsMap?.[sid]?.groups || [];
        const teamById = {};
        groups.forEach((g) => {
          (g.entries || []).forEach((team) => {
            if (team?.id) teamById[team.id] = team;
          });
        });

        const formatTeamLabel = (teamId, fallbackName) => {
          if (teamId && teamById[teamId]) {
            return formatTeamWithMembers(teamById[teamId]);
          }
          return String(fallbackName || '').trim();
        };

        const teamBracketDocs = extractTeamBracketDocsForStructure(str, bracketsMap);

        // 1) 단체전 본선 토너먼트 브래킷 결과가 존재하는 경우 (단일 및 상위부·하위부 멀티 브래킷 지원)
        if (teamBracketDocs.length > 0) {
          teamBracketDocs.forEach(({ docId, bracketName, data: bracketDoc }) => {
            const rounds = Array.isArray(bracketDoc?.rounds) ? bracketDoc.rounds : [];
            if (rounds.length === 0) return;
            const size = (rounds[0]?.matches?.length || 0) * 2;
            const finalMatch = rounds[rounds.length - 1]?.matches?.[0] || null;
            const semiMatches = rounds.length >= 2 ? rounds[rounds.length - 2]?.matches || [] : [];
            const displayDivName =
              teamBracketDocs.length > 1 || (bracketName && bracketName !== '통합부' && bracketName !== '본선 토너먼트')
                ? `${str.name} · ${bracketName}`
                : str.name;

            const thirds = [];
            semiMatches.forEach((m) => {
              if (!m || m.isBye || !m.winnerTeamId) return;
              const loserId = m.winnerTeamId === m.teamAId ? m.teamBId : m.teamAId;
              const loserFallback = m.winnerTeamId === m.teamAId ? m.teamBName : m.teamAName;
              if (!loserId || loserFallback === '부전승(BYE)' || loserFallback === 'TBD') return;
              const label = formatTeamLabel(loserId, loserFallback);
              if (label && !thirds.includes(label)) thirds.push(label);
            });

            if (finalMatch && finalMatch.winnerTeamId) {
              const wId = finalMatch.winnerTeamId;
              const rId = wId === finalMatch.teamAId ? finalMatch.teamBId : finalMatch.teamAId;
              const wFallback = wId === finalMatch.teamAId ? finalMatch.teamAName : finalMatch.teamBName;
              const rFallback = wId === finalMatch.teamAId ? finalMatch.teamBName : finalMatch.teamAName;
              const wScore = wId === finalMatch.teamAId ? finalMatch.teamScoreA : finalMatch.teamScoreB;
              const lScore = wId === finalMatch.teamAId ? finalMatch.teamScoreB : finalMatch.teamScoreA;

              results.push({
                id: docId,
                eventType: 'team',
                name: displayDivName,
                size,
                stageBadge: size > 0 ? `${size}강` : '',
                status: 'completed',
                winner: formatTeamLabel(wId, wFallback),
                runnerUp: rId ? formatTeamLabel(rId, rFallback) : null,
                thirds,
                finalScore: `${wScore ?? 0} : ${lScore ?? 0}`,
                isFullLeague: false,
                waitingMessage: ''
              });
            } else {
              results.push({
                id: docId,
                eventType: 'team',
                name: displayDivName,
                size,
                stageBadge: size > 0 ? `${size}강` : '',
                status: 'in_progress',
                winner: null,
                runnerUp: null,
                thirds,
                finalScore: '',
                isFullLeague: false,
                waitingMessage: ''
              });
            }
          });
          return;
        }

        // 2) 본선 브래킷이 아직 없는 경우: 단일 풀리그 결과 집계 또는 예선 진행률 표시
        const leagueDoc = teamLeaguesMap?.[sid];
        const leagueMatches = extractLeagueMatches(leagueDoc);
        const activeMatches = leagueMatches.filter((m) => !m.isVoid);
        const finishedCount = activeMatches.filter((m) => m.status === 'finished').length;
        const isSingleFullLeague =
          str.stageMode === 'full_league' ||
          (groups.length === 1 && groups[0]?.groupName === '풀리그');

        if (isSingleFullLeague && groups.length > 0) {
          const singleGroup = groups[0];
          const entries = singleGroup?.entries || [];
          let ranked = calculateStandingsWithExceptions(entries, leagueMatches, str?.teamConfig || null);
          const overrideOrder = leagueDoc?.manualOverrides?.[singleGroup.groupId];
          if (Array.isArray(overrideOrder) && overrideOrder.length === ranked.length) {
            ranked = overrideOrder
              .map((tid, idx) => {
                const found = ranked.find((r) => r.teamId === tid);
                return found ? { ...found, rank: idx + 1 } : null;
              })
              .filter(Boolean);
          }
          const activeRanked = ranked.filter((r) => !r.withdrawn);

          if (activeMatches.length > 0 && finishedCount === activeMatches.length && activeRanked.length > 0) {
            results.push({
              id: sid,
              eventType: 'team',
              name: str.name,
              size: 0,
              stageBadge: '단일 풀리그',
              status: 'completed',
              winner: formatTeamLabel(activeRanked[0].teamId, activeRanked[0].teamName),
              runnerUp: activeRanked[1]
                ? formatTeamLabel(activeRanked[1].teamId, activeRanked[1].teamName)
                : null,
              thirds: activeRanked[2]
                ? [formatTeamLabel(activeRanked[2].teamId, activeRanked[2].teamName)]
                : [],
              finalScore: `${activeRanked[0].wins}승 ${activeRanked[0].losses}패 · 승점 ${activeRanked[0].points}`,
              isFullLeague: true,
              waitingMessage: ''
            });
          } else {
            results.push({
              id: sid,
              eventType: 'team',
              name: str.name,
              size: 0,
              stageBadge: '단일 풀리그',
              status: 'waiting',
              winner: null,
              runnerUp: null,
              thirds: [],
              finalScore: '',
              isFullLeague: true,
              waitingMessage:
                activeMatches.length > 0
                  ? `단일 풀리그 진행 중 (${finishedCount} / ${activeMatches.length}경기 완료) — 전 경기 완료 시 1·2·3위 최종 결과가 반영됩니다.`
                  : '아직 풀리그 경기가 시작되지 않았습니다.'
            });
          }
          return;
        }

        // 예선+본선 방식인데 아직 본선 브래킷이 생성되지 않은 상태
        results.push({
          id: sid,
          eventType: 'team',
          name: str.name,
          size: 0,
          stageBadge: '',
          status: 'waiting',
          winner: null,
          runnerUp: null,
          thirds: [],
          finalScore: '',
          isFullLeague: false,
          waitingMessage:
            activeMatches.length > 0
              ? `예선 리그 진행 중 (${finishedCount} / ${activeMatches.length}경기 완료) — [대회보기 → 본선 토너먼트 생성] 후 최종 결과가 표시됩니다.`
              : ''
        });
        return;
      }

      // 3) 개인전 부서 (ind_divisions/{structureId})
      const indDoc = indDivisionsMap?.[sid];
      const indTourneySessions = Array.isArray(indDoc?.tourneySessions) ? indDoc.tourneySessions : [];
      const activeRankings = indTourneySessions
        .map((s) => extractTournamentDivisionRanking(s))
        .filter((r) => r.status !== 'waiting');

      if (activeRankings.length > 0) {
        activeRankings.forEach((r) => {
          results.push({
            ...r,
            id: `${sid}_${r.id}`,
            eventType: 'individual',
            name: activeRankings.length === 1 ? str.name : `${str.name} · ${r.name}`,
            stageBadge: r.size > 0 ? `${r.size}강` : '',
            isFullLeague: false,
            waitingMessage: ''
          });
        });
        return;
      }

      const indLeagues = Array.isArray(indDoc?.leagueSessions) ? indDoc.leagueSessions : [];
      const isIndFullLeague =
        str.stageMode === 'full_league' ||
        (indLeagues.length === 1 && indLeagues[0]?.name === '풀리그');

      if (isIndFullLeague && indLeagues.length === 1) {
        const g = indLeagues[0];
        const mList = (g.matches || []).filter((m) => !m.isVoid);
        const doneCnt = mList.filter((m) => m.completed).length;
        if (mList.length > 0 && doneCnt === mList.length) {
          const mMap = {};
          mList.forEach((m) => {
            mMap[getMatchKey(m.p1, m.p2)] = m;
          });
          const st = calculateStandingsData(
            g.players || [],
            mList,
            indDoc?.rankingSystem || tournament?.rankingSystem || 'wins',
            mMap,
            g.tieBreakers || {}
          );
          results.push({
            id: sid,
            eventType: 'individual',
            name: str.name,
            size: 0,
            stageBadge: '단일 풀리그',
            status: 'completed',
            winner: st[0]?.name || null,
            runnerUp: st[1]?.name || null,
            thirds: st[2]?.name ? [st[2].name] : [],
            finalScore: st[0] ? `${st[0].win}승 ${st[0].lose}패 · ${st[0].scoreSum}점` : '',
            isFullLeague: true,
            waitingMessage: ''
          });
          return;
        }
      }

      const totalM = indLeagues.reduce(
        (acc, g) => acc + ((g.matches || []).filter((m) => !m.isVoid).length || 0),
        0
      );
      const doneM = indLeagues.reduce(
        (acc, g) => acc + ((g.matches || []).filter((m) => !m.isVoid && m.completed).length || 0),
        0
      );
      results.push({
        id: sid,
        eventType: 'individual',
        name: str.name,
        size: 0,
        stageBadge: isIndFullLeague ? '단일 풀리그' : '',
        status: 'waiting',
        winner: null,
        runnerUp: null,
        thirds: [],
        finalScore: '',
        isFullLeague: isIndFullLeague,
        waitingMessage:
          totalM > 0
            ? isIndFullLeague
              ? `단일 풀리그 진행 중 (${doneM} / ${totalM}경기 완료)`
              : `예선 리그 진행 중 (${doneM} / ${totalM}경기 완료) — 본선 토너먼트 생성 후 최종 결과가 표시됩니다.`
            : ''
      });
    });

    return results;
  }, [isEnhanced, tournament, groupAssignmentsMap, bracketsMap, teamLeaguesMap, indDivisionsMap]);

  const completedDivisionsCount = useMemo(
    () => divisionResults.filter((d) => d.status === 'completed').length,
    [divisionResults]
  );

  const certificateRawAwardees = useMemo(() => {
    const globalPlayers = Array.isArray(tourneyCtx.globalPlayers) ? tourneyCtx.globalPlayers : [];
    const regs = Array.isArray(tournament?.registrations) ? tournament.registrations : [];

    // 개인전 표시 문자열('홍길동(6)' 등)에서 소속·부수·playerId·PIN 역추적
    const lookupIndMeta = (displayStr) => {
      const raw = String(displayStr || '').trim();
      const parsed = splitPlayerNameAndGrade(raw);
      const normRaw = normalizeName(raw);
      const pureRaw = stripGradeSuffix(raw);

      const matchRec = (r) => {
        if (!r) return false;
        const n1 = normalizeName(r.name || '');
        const p1 = stripGradeSuffix(r.realName || r.name || '');
        return (normRaw && n1 && normRaw === n1) || (pureRaw && p1 && pureRaw === p1);
      };

      let found = null;
      Object.values(groupAssignmentsMap || {}).some((assignDoc) =>
        (assignDoc?.groups || []).some((g) => {
          const hit = (g.entries || []).find((e) => !Array.isArray(e.members) && matchRec(e));
          if (hit) {
            found = hit;
            return true;
          }
          return false;
        })
      );
      if (!found) found = regs.find((r) => r.status !== 'rejected' && matchRec(r)) || null;
      if (!found) found = globalPlayers.find((p) => matchRec(p)) || null;

      return {
        name: raw,
        realName: found?.realName || parsed.realName || raw,
        grade:
          found?.grade !== undefined && found?.grade !== null && found?.grade !== ''
            ? found.grade
            : parsed.grade ?? '',
        plusMinus: found?.plusMinus || (found?.gradePlus ? '+' : '') || parsed.plusMinus || '',
        club: found?.club && found.club !== DEFAULT_CLUB_KEY ? found.club : '',
        playerId: found?.playerId || null,
        pin: found?.pin || found?.scorerPin || extractPhoneLast4(found?.phone || '') || '',
      };
    };

    // 단체전 표시 문자열에서 원본 팀 객체(팀명·소속·팀원 명단·PIN) 역추적
    const allTeamEntries = [];
    Object.values(groupAssignmentsMap || {}).forEach((assignDoc) => {
      (assignDoc?.groups || []).forEach((g) => {
        (g.entries || []).forEach((entry) => {
          if (Array.isArray(entry.members)) allTeamEntries.push(entry);
        });
      });
    });

    const lookupTeamMeta = (formattedLabel) => {
      const raw = String(formattedLabel || '').trim();
      const baseName = raw.split('(')[0].trim();
      const hit =
        allTeamEntries.find((t) => formatTeamWithMembers(t) === raw) ||
        allTeamEntries.find((t) => String(t.teamName || t.name || '').trim() === baseName) ||
        null;

      const firstMemberClub =
        hit?.members?.find((m) => m.club && m.club !== DEFAULT_CLUB_KEY)?.club || '';
      const fallbackParsedMembers = (() => {
        const parenMatch = raw.match(/\(([^)]+)\)/);
        if (!parenMatch) return [];
        const beforeDot = parenMatch[1].split('·')[0];
        return beforeDot
          .split(',')
          .map((token) => token.trim())
          .filter(Boolean)
          .map((token) => {
            const p = splitPlayerNameAndGrade(token);
            return {
              name: token,
              realName: p.realName || token,
              grade: p.grade ?? '',
              plusMinus: p.plusMinus || '',
              club: '',
              playerId: null,
              pin: '',
            };
          });
      })();

      const resolvedMembers =
        Array.isArray(hit?.members) && hit.members.length > 0
          ? hit.members.map((m) => {
              const p = splitPlayerNameAndGrade(m.realName || m.name || '', m.grade);
              return {
                name: m.name || m.realName || '',
                realName: m.realName || p.realName || m.name || '',
                grade:
                  m.grade !== undefined && m.grade !== null && m.grade !== ''
                    ? m.grade
                    : p.grade ?? '',
                plusMinus: m.plusMinus || (m.gradePlus ? '+' : '') || p.plusMinus || '',
                club: m.club && m.club !== DEFAULT_CLUB_KEY ? m.club : '',
                playerId: m.playerId || null,
                pin: m.pin || '',
              };
            })
          : fallbackParsedMembers;

      return {
        teamId: hit?.id || null,
        teamName: hit?.teamName || baseName || raw,
        club: (hit?.club && hit.club !== DEFAULT_CLUB_KEY ? hit.club : '') || firstMemberClub,
        captainPin: hit?.captainPin || hit?.pin || '',
        members: resolvedMembers,
      };
    };

    const list = [];
    (divisionResults || []).forEach((div, dIdx) => {
      if (!div || div.status === 'waiting') return;
      const isTeam = div.eventType === 'team';
      const eventLabel = `${isTeam ? '단체전' : '개인전'}_${div.name}`;

      const pushEntry = (rankLabel, rawValue, suffix) => {
        if (!rawValue) return;
        if (isTeam) {
          const tm = lookupTeamMeta(rawValue);
          list.push({
            id: `${div.id || dIdx}_${suffix}`,
            divisionId: div.id || '',
            eventName: eventLabel,
            rank: rankLabel,
            club: tm.club,
            name: tm.teamName,
            realName: tm.teamName,
            teamId: tm.teamId,
            teamName: tm.teamName,
            captainPin: tm.captainPin,
            isTeam: true,
            members: tm.members,
          });
        } else {
          const im = lookupIndMeta(rawValue);
          list.push({
            id: `${div.id || dIdx}_${suffix}`,
            divisionId: div.id || '',
            eventName: eventLabel,
            rank: rankLabel,
            club: im.club,
            name: im.name,
            realName: im.realName,
            grade: im.grade,
            plusMinus: im.plusMinus,
            playerId: im.playerId,
            pin: im.pin,
            isTeam: false,
            members: [],
          });
        }
      };

      if (div.winner) pushEntry('우승', div.winner, '1st');
      if (div.runnerUp) pushEntry('준우승', div.runnerUp, '2nd');
      if (Array.isArray(div.thirds) && div.thirds.length > 0) {
        const rank3 = div.isFullLeague ? '3위' : div.thirds.length > 1 ? '공동 3위' : '3위';
        div.thirds.forEach((th, tIdx) => pushEntry(rank3, th, `3rd_${tIdx}`));
      }
    });

    return list;
  }, [divisionResults, groupAssignmentsMap, tournament, tourneyCtx.globalPlayers]);

  const formattedClosedAt = useMemo(() => {
    if (!tournament?.closedAt) return '-';
    try {
      return new Date(tournament.closedAt).toLocaleString();
    } catch (e) {
      return '-';
    }
  }, [tournament?.closedAt]);

  // 전체 대회 결과 텍스트 공유 / 클립보드 복사
  const handleShareAllResults = async () => {
    const lines = [t('allResultsShareTitle', { name: tournament?.name || '' })];
    if (details.eventDate) lines.push(`📅 ${details.eventDate}`);
    if (details.venue) lines.push(`📍 ${details.venue}`);
    lines.push('');

    divisionResults.forEach((div) => {
      const tag = div.eventType === 'team' ? '[단체전] ' : isEnhanced ? '[개인전] ' : '';
      const stageTxt = div.stageBadge || (div.size ? `${div.size}강` : '');
      lines.push(`📌 ${tag}${div.name}${stageTxt ? ` (${stageTxt})` : ''}`);
      if (div.status === 'waiting') {
        lines.push(`  - ${div.waitingMessage || t('divStatusWaiting')}`);
      } else {
        const finalSuffix = div.finalScore
          ? ` (${div.isFullLeague ? div.finalScore : t('finalScoreLabel', { score: div.finalScore })})`
          : '';
        lines.push(`  🥇 ${t('rank1Label')}: ${div.winner || t('divStatusInProgress')}${div.winner ? finalSuffix : ''}`);
        lines.push(`  🥈 ${t('rank2Label')}: ${div.runnerUp || t('divStatusInProgress')}`);
        if (div.size >= 4 || div.thirds.length > 0) {
          const rank3Title = div.isFullLeague ? '3위' : t('rank3Label');
          lines.push(`  🥉 ${rank3Title}: ${div.thirds.length > 0 ? div.thirds.join(', ') : t('divStatusInProgress')}`);
        }
      }
      lines.push('');
    });

    try {
      const res = await shareTextSafe(lines.join('\n').trim(), `${tournament?.name || ''} 최종 결과`);
      if (res?.method === 'clipboard') {
        showNotice(t('notice'), t('allResultsCopied'));
      }
    } catch (e) {
      showNotice(t('error'), t('shareErrMsg'));
    }
  };

  // 결과표 이미지 저장
  const handleSaveResultsImage = async () => {
    try {
      if (!resultsCaptureRef?.current) {
        showNotice(t('error'), t('captureNotReady'));
        return;
      }
      Keyboard.dismiss();
      const localUri = await captureViewToImage(resultsCaptureRef, { format: 'png', quality: 0.9 });
      if (Platform.OS === 'web') {
        downloadImageOnWeb(localUri, `대회결과_${tournament?.name || '결과'}_${Date.now()}.png`);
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
      console.error('Results image capture error:', e);
      showNotice(t('error'), `${t('saveFailed')}\n(${e?.message || t('unknownError')})`);
    }
  };

  // 결과표 인쇄
  const handlePrintResults = async () => {
    try {
      await printViewOnWeb(resultsCaptureRef, `${tournament?.name || '대회'} 최종 결과`);
    } catch (e) {
      console.error('Results print error:', e);
      showNotice(t('error'), t('printPrepErr', { msg: e?.message || '' }));
    }
  };

  // 운영자 이상: 최종 대회 종료 및 수정 불가 잠금
  const handleRequestCloseTournament = () => {
    if (!isAdmin || isClosed || !onCloseTournament) return;
    confirmAction(
      t('closeTourneyConfirmTitle'),
      t('closeTourneyConfirmMsg', { name: tournament?.name || '' }),
      async () => {
        const ok = await onCloseTournament();
        if (ok) {
          showNotice(
            t('closeTourneyDoneTitle'),
            t('closeTourneyDoneMsg', { name: tournament?.name || '' })
          );
        }
      },
      t('confirm'),
      t('cancel')
    );
  };

  // 최고 관리자 전용: 종료 잠금 해제
  const handleRequestReopenTournament = () => {
    if (!isSuperAdmin || !isClosed || !onReopenTournament) return;
    confirmAction(
      t('reopenTourneyConfirmTitle'),
      t('reopenTourneyConfirmMsg', { name: tournament?.name || '' }),
      async () => {
        const ok = await onReopenTournament();
        if (ok) {
          showNotice(
            t('reopenTourneyDoneTitle'),
            t('reopenTourneyDoneMsg', { name: tournament?.name || '' })
          );
        }
      },
      t('confirm'),
      t('cancel')
    );
  };

  return (
    <View style={styles.screenContainer}>
      <TournamentTopNavBar
        activeTab="results"
        onSelectTab={onSelectTab}
        onBackToList={onBackToList}
        tournamentName={tournament?.name}
        pendingCount={isAdmin ? pendingCount : 0}
        isClosed={isClosed}
      />

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.pageContentWrap}>
        {/* 캡처/인쇄 영역 (상단 타이틀 + 부서별 1·2·공동 3위 입상 결과) */}
        <View
          ref={resultsCaptureRef}
          collapsable={false}
          style={{ backgroundColor: '#F1F5F9', padding: 2 }}
        >
          {/* 상단 대회 결과 딥 네이비 히어로 배너 */}
          <View
            style={{
              backgroundColor: '#0F172A',
              borderRadius: 20,
              borderWidth: 1,
              borderColor: '#1E293B',
              padding: 22,
              marginBottom: 14,
              shadowColor: '#0F172A',
              shadowOffset: { width: 0, height: 6 },
              shadowOpacity: 0.14,
              shadowRadius: 14,
              elevation: 4
            }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 11, fontWeight: '800', color: '#FBBF24', letterSpacing: 0.5, marginBottom: 4 }}>
                  OFFICIAL PODIUM RESULTS
                </Text>
                <Text style={{ fontSize: 21, fontWeight: '800', color: '#FFFFFF', marginBottom: 4 }}>
                  {t('tourneyResultsPageTitle')}
                </Text>
                <Text style={{ fontSize: 15, fontWeight: '700', color: '#38BDF8', marginBottom: 6 }}>
                  {tournament?.name}
                </Text>
                <Text style={{ fontSize: 12.5, color: '#94A3B8', lineHeight: 18 }}>
                  {t('tourneyResultsPageSub')}
                </Text>
              </View>

              <View
                style={{
                  backgroundColor: isClosed ? '#475569' : 'rgba(16, 185, 129, 0.2)',
                  borderWidth: 1,
                  borderColor: isClosed ? '#64748B' : 'rgba(52, 211, 153, 0.5)',
                  paddingHorizontal: 11,
                  paddingVertical: 4,
                  borderRadius: 999
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: isClosed ? '#FFFFFF' : '#6EE7B7' }}>
                  {isClosed ? t('closedBadge') : t('ongoingBadge')}
                </Text>
              </View>
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
              {Boolean(details.eventDate) && (
                <View style={{ backgroundColor: 'rgba(255,255,255,0.1)', paddingVertical: 4.5, paddingHorizontal: 11, borderRadius: 999 }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#E2E8F0' }}>
                    📅 {details.eventDate}
                  </Text>
                </View>
              )}
              {Boolean(details.venue) && (
                <View style={{ backgroundColor: 'rgba(255,255,255,0.1)', paddingVertical: 4.5, paddingHorizontal: 11, borderRadius: 999 }}>
                  <Text style={{ fontSize: 12, fontWeight: '600', color: '#CBD5E1' }}>📍 {details.venue}</Text>
                </View>
              )}
              <View
                style={{
                  backgroundColor: 'rgba(16, 185, 129, 0.18)',
                  borderWidth: 1,
                  borderColor: 'rgba(52, 211, 153, 0.4)',
                  paddingVertical: 4.5,
                  paddingHorizontal: 11,
                  borderRadius: 999
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#6EE7B7' }}>
                  ✅ 완료 {completedDivisionsCount} / {divisionResults.length}
                </Text>
              </View>
            </View>
          </View>

          {loadingEnhanced && (
            <View style={[styles.cardBox, { alignItems: 'center', paddingVertical: 20 }]}>
              <ActivityIndicator size="small" color="#2563EB" />
              <Text style={{ fontSize: 12, color: '#64748B', marginTop: 8 }}>
                부서별 경기 결과를 불러오는 중...
              </Text>
            </View>
          )}

          {/* 부서별 입상 순위 카드 목록 */}
          {!loadingEnhanced && divisionResults.length === 0 ? (
            <View style={[styles.cardBox, { alignItems: 'center', paddingVertical: 32 }]}>
              <Text style={{ fontSize: 14, color: '#64748B' }}>{t('noTourneyDivisions')}</Text>
            </View>
          ) : (
            divisionResults.map((div, idx) => {
              const isCompleted = div.status === 'completed';
              const isWaiting = div.status === 'waiting';
              const isTeamDiv = div.eventType === 'team';
              const showThirdRow = div.size >= 4 || div.thirds.length > 0;
              const badgeTxt = div.stageBadge || (div.size > 0 && !isWaiting ? t('roundOf', { size: div.size }) : '');

              return (
                <View
                  key={div.id || `res-div-${idx}`}
                  style={[styles.cardBox, { padding: 0, overflow: 'hidden' }]}
                >
                  {/* 종목 구분 상단 컬러 바 (단체전 딥 인디고 / 개인전 딥 틸) */}
                  <View
                    style={{
                      height: 4,
                      width: '100%',
                      backgroundColor: isTeamDiv ? '#1E3A8A' : '#0F766E'
                    }}
                  />
                  <View style={{ padding: 18 }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        paddingBottom: 11,
                        marginBottom: 12,
                        borderBottomWidth: 1,
                        borderColor: '#F1F5F9',
                        gap: 8
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, flexShrink: 1 }}>
                        {isEnhanced && (
                          <View
                            style={{
                              backgroundColor: isTeamDiv ? '#EFF6FF' : '#F0FDFA',
                              borderWidth: 1,
                              borderColor: isTeamDiv ? '#BFDBFE' : '#99F6E4',
                              paddingVertical: 2.5,
                              paddingHorizontal: 8,
                              borderRadius: 999
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: '800',
                                color: isTeamDiv ? '#1E3A8A' : '#0F766E'
                              }}
                            >
                              {isTeamDiv ? '단체전' : '개인전'}
                            </Text>
                          </View>
                        )}
                        <Text style={{ fontSize: 16.5, fontWeight: '800', color: '#0F172A' }}>
                          {div.name}
                        </Text>
                        {Boolean(badgeTxt) && (
                          <View style={{ backgroundColor: '#F1F5F9', paddingVertical: 2.5, paddingHorizontal: 8, borderRadius: 999 }}>
                            <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155' }}>
                              {badgeTxt}
                            </Text>
                          </View>
                        )}
                      </View>

                      <View
                        style={
                          isCompleted
                            ? styles.statusBadgeApproved
                            : isWaiting
                            ? {
                                backgroundColor: '#F1F5F9',
                                borderWidth: 1,
                                borderColor: '#E2E8F0',
                                paddingHorizontal: 9,
                                paddingVertical: 3,
                                borderRadius: 999
                              }
                            : styles.statusBadgePending
                        }
                      >
                        <Text
                          style={{
                            fontSize: 11,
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
                      <Text style={{ fontSize: 13, color: '#64748B', paddingVertical: 8, lineHeight: 20 }}>
                        {div.waitingMessage || t('bracketOvTourneyWaiting')}
                      </Text>
                    ) : (
                      <View>
                        {/* 1위 (우승 · 골드 강조) */}
                        <View
                          style={[
                            styles.podiumRow,
                            {
                              backgroundColor: '#FFFBEB',
                              borderColor: '#FDE68A',
                              borderLeftWidth: 4,
                              borderLeftColor: '#F59E0B',
                              paddingVertical: 13
                            }
                          ]}
                        >
                          <Text style={{ width: 98, fontSize: 13, fontWeight: '800', color: '#B45309' }}>
                            🥇 {t('rank1Label')}
                          </Text>
                          <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '800', color: '#0F172A', lineHeight: 22 }}>
                            {div.winner || t('divStatusInProgress')}
                          </Text>
                          {Boolean(div.finalScore) && (
                            <View style={{ backgroundColor: '#FEF3C7', borderWidth: 1, borderColor: '#FCD34D', paddingVertical: 3, paddingHorizontal: 9, borderRadius: 999, marginLeft: 6 }}>
                              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#92400E' }}>
                                {div.isFullLeague
                                  ? div.finalScore
                                  : t('finalScoreLabel', { score: div.finalScore })}
                              </Text>
                            </View>
                          )}
                        </View>

                        {/* 2위 (준우승 · 실버 강조) */}
                        <View
                          style={[
                            styles.podiumRow,
                            {
                              backgroundColor: '#F8FAFC',
                              borderColor: '#CBD5E1',
                              borderLeftWidth: 4,
                              borderLeftColor: '#94A3B8'
                            }
                          ]}
                        >
                          <Text style={{ width: 98, fontSize: 13, fontWeight: '700', color: '#475569' }}>
                            🥈 {t('rank2Label')}
                          </Text>
                          <Text style={{ flex: 1, fontSize: 14.5, fontWeight: '700', color: '#1E293B', lineHeight: 20 }}>
                            {div.runnerUp || t('divStatusInProgress')}
                          </Text>
                        </View>

                        {/* 3위 (공동 또는 풀리그 3위 · 브론즈 강조) */}
                        {showThirdRow && (
                          <View
                            style={[
                              styles.podiumRow,
                              {
                                marginBottom: 0,
                                backgroundColor: '#FFF7ED',
                                borderColor: '#FED7AA',
                                borderLeftWidth: 4,
                                borderLeftColor: '#EA580C'
                              }
                            ]}
                          >
                            <Text style={{ width: 98, fontSize: 13, fontWeight: '700', color: '#9A3412' }}>
                              🥉 {div.isFullLeague ? '3위' : t('rank3Label')}
                            </Text>
                            <Text style={{ flex: 1, fontSize: 14, fontWeight: '600', color: '#334155', lineHeight: 20 }}>
                              {div.thirds.length > 0 ? div.thirds.join('\n') : t('divStatusInProgress')}
                            </Text>
                          </View>
                        )}
                      </View>
                    )}
                  </View>
                </View>
              );
            })
          )}
        </View>

        {/* 결과 공유 · 상장 출력 · 이미지 저장 · 인쇄 바 */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4, marginBottom: 18 }}>
          <TouchableOpacity
            style={[styles.actionBtn3, { minWidth: 120, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1' }]}
            onPress={handleShareAllResults}
          >
            <Text style={[styles.actionBtn3Text, { color: '#0F172A' }]}>{t('shareResultBtn')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn3, { minWidth: 130, backgroundColor: '#B45309' }]}
            onPress={() => {
              if (!isAdmin && certificateRawAwardees.length === 0) {
                showNotice('안내', '아직 확정된 토너먼트 수상 결과가 없습니다.');
                return;
              }
              setCertModalVisible(true);
            }}
          >
            <Text style={[styles.actionBtn3Text, { color: '#FFFFFF' }]}>
              {isAdmin ? '📜 상장 출력 (A4)' : '📜 내 상장 저장 (A4)'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn3, { minWidth: 120, backgroundColor: '#2563EB' }]}
            onPress={handleSaveResultsImage}
          >
            <Text style={styles.actionBtn3Text}>{t('saveImageBtn')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn3, { minWidth: 110, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1' }]}
            onPress={handlePrintResults}
          >
            <Text style={[styles.actionBtn3Text, { color: '#0F172A' }]}>{t('printResultBtn')}</Text>
          </TouchableOpacity>
        </View>

        {/* 운영자 이상 전용: 최종 대회 종료 및 수정 불가 잠금 관리 카드 */}
        {isAdmin && (
          <View
            style={[
              styles.cardBox,
              isClosed
                ? { backgroundColor: '#F8FAFC', borderColor: '#94A3B8' }
                : { backgroundColor: '#FFFDF7', borderColor: '#FCD34D' }
            ]}
          >
            <Text style={[styles.sectionTitle, { color: isClosed ? '#0F172A' : '#B45309' }]}>
              {t('closeTourneySectionTitle')}
            </Text>

            {isClosed ? (
              <>
                <Text style={{ fontSize: 13, color: '#334155', lineHeight: 20, marginBottom: 6, fontWeight: '600' }}>
                  {t('tourneyClosedBanner')}
                </Text>
                <Text style={{ fontSize: 12, color: '#64748B', marginBottom: isSuperAdmin ? 14 : 0 }}>
                  {t('closeTourneyMeta', {
                    date: formattedClosedAt,
                    by: tournament?.closedBy || t('roleAdminShort')
                  })}
                </Text>
                {isSuperAdmin && (
                  <TouchableOpacity
                    style={[
                      styles.genBtn,
                      {
                        backgroundColor: '#FFFFFF',
                        borderWidth: 1,
                        borderColor: '#CBD5E1',
                        shadowOpacity: 0,
                        elevation: 0,
                        paddingVertical: 11
                      }
                    ]}
                    onPress={handleRequestReopenTournament}
                  >
                    <Text style={[styles.genBtnText, { color: '#475569', fontSize: 13 }]}>
                      {t('reopenTourneyBtn')}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            ) : (
              <>
                <Text style={{ fontSize: 13, color: '#475569', lineHeight: 20, marginBottom: 14 }}>
                  {t('closeTourneyDesc')}
                </Text>
                <TouchableOpacity
                  style={[styles.genBtn, { backgroundColor: '#DC2626', shadowColor: '#DC2626' }]}
                  onPress={handleRequestCloseTournament}
                >
                  <Text style={styles.genBtnText}>{t('closeTourneyBtn')}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}
      </ScrollView>

      <CertificatePrintModal
        visible={certModalVisible}
        onClose={() => setCertModalVisible(false)}
        isAdmin={isAdmin}
        tournament={tournament}
        rawAwardees={certificateRawAwardees}
        globalPlayers={tourneyCtx.globalPlayers || []}
        groupAssignmentsMap={groupAssignmentsMap}
        playerScorer={authCtx.playerScorer || null}
      />
    </View>
  );
}
