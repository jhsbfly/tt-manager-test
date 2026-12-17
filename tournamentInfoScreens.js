// tournamentInfoScreens.js — 대회 상단 4대 메뉴(메인·신청/조회/수정·전체 대진표 현황·대회보기), 대회 개설/수정 모달, 참가 신청 및 승인(선수 DB 자동 등록), 조별 편성 현황표

import React, { useState, useMemo, useContext } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  Image,
  Platform
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  DEFAULT_CLUB_KEY,
  compressImageOnWeb,
  getDisplayClubName,
  normalizeName,
  normalizePlayerRecord,
  extractPhoneLast4,
  sortPlayers,
  createDefaultTourneyDetails,
  deserializeRoundsFromFirestore,
  TranslationContext,
  AuthContext,
  TournamentContext,
  styles,
  showNotice,
  confirmAction
} from './appUtils';

// =========================================================
// 1. 대회 상세 상단 4대 메뉴 네비게이션 바
//    (1. 메인 | 2. 신청 / 조회 / 수정 | 3. 전체 대진표 현황 | 4. 대회보기)
// =========================================================
export function TournamentTopNavBar({
  activeTab,
  onSelectTab,
  onBackToList,
  tournamentName,
  pendingCount = 0
}) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};

  const tabs = [
    { key: 'overview', label: t('navOverview') },
    {
      key: 'registration',
      label:
        pendingCount > 0
          ? t('navRegistrationPending', { count: pendingCount })
          : t('navRegistration')
    },
    { key: 'bracketOverview', label: t('navBracketOverview') },
    { key: 'play', label: t('navPlay') }
  ];

  return (
    <View style={{ backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderColor: '#E2E8F0' }}>
      <View style={{ width: '100%', maxWidth: 960, alignSelf: 'center' }}>
      {/* 최상단 대회 제목 & 목록 복귀 헤더 */}
      <View style={[styles.header, { paddingVertical: 10, paddingHorizontal: 14, borderBottomWidth: 0 }]}>
        <TouchableOpacity onPress={onBackToList} style={{ paddingRight: 8 }}>
          <Text style={styles.backBtn}>{t('backToTournaments')}</Text>
        </TouchableOpacity>
        <Text
          numberOfLines={1}
          style={[styles.headerTitle, { flex: 1, textAlign: 'center', fontSize: 16 }]}
        >
          {tournamentName || t('tourneyDetailDefault')}
        </Text>
        {authCtx.isPlayerScorer ? (
          <TouchableOpacity
            style={{
              backgroundColor: '#E8F5E9',
              borderWidth: 1,
              borderColor: '#81C784',
              paddingVertical: 4,
              paddingHorizontal: 8,
              borderRadius: 14
            }}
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
            <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#2E7D32' }}>
              🎯 {authCtx.playerScorer?.name} ✕
            </Text>
          </TouchableOpacity>
        ) : !authCtx.isAdmin && !authCtx.isStaffScorer && authCtx.openLoginModal ? (
          <TouchableOpacity
            style={{
              backgroundColor: '#E8F5E9',
              borderWidth: 1,
              borderColor: '#81C784',
              paddingVertical: 5,
              paddingHorizontal: 9,
              borderRadius: 14
            }}
            onPress={() => authCtx.openLoginModal('player')}
          >
            <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#2E7D32' }}>
              {t('playerQuickLoginBtn')}
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 64 }} />
        )}
      </View>

      {/* 4대 핵심 메뉴 탭 바 */}
      <View style={styles.topNavBar}>
        {tabs.map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.topNavTab, isActive && styles.topNavTabActive]}
              onPress={() => onSelectTab(tab.key)}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit={Platform.OS !== 'web'}
                style={[styles.topNavTabText, isActive && styles.topNavTabTextActive]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      </View>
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
  const [attachmentNote, setAttachmentNote] = useState(initDetails.attachmentNote || '');
  const [allowPlayerSelfScore, setAllowPlayerSelfScore] = useState(
    initDetails.allowPlayerSelfScore !== false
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
      setAttachmentNote(d.attachmentNote || '');
      setAllowPlayerSelfScore(d.allowPlayerSelfScore !== false);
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
          if (compressed.length > 750000) {
            showNotice(t('imgSizeAlertTitle'), t('imgSizeCompressedTooBig'));
            return;
          }
          setPosterImage(compressed);
        } else if (asset.base64) {
          if (asset.base64.length > 750000) {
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
        attachmentNote: attachmentNote.trim(),
        allowPlayerSelfScore,
        allowLeagueSelfScore: allowPlayerSelfScore,
        allowTourneySelfScore: allowPlayerSelfScore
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
  onUpdateTournamentInfo,
  onSelectTab,
  onBackToList
}) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};
  const isAdmin = Boolean(authCtx.isSuperAdmin || authCtx.isAdmin);
  const [editModalVisible, setEditModalVisible] = useState(false);

  const details = useMemo(
    () => ({
      ...createDefaultTourneyDetails(),
      ...(tournament?.details || {})
    }),
    [tournament]
  );

  const registrations = Array.isArray(tournament?.registrations) ? tournament.registrations : [];
  const approvedCount = registrations.filter((r) => r.status === 'approved').length;
  const pendingCount = registrations.filter((r) => r.status === 'pending').length;

  const renderInfoRow = (label, value) => {
    if (!value) return null;
    return (
      <View style={styles.infoFieldRow}>
        <Text style={styles.infoFieldLabel}>{label}</Text>
        <Text style={styles.infoFieldValue}>{value}</Text>
      </View>
    );
  };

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
        {/* 상단 요약 배너 및 운영자 수정 버튼 */}
        <View style={styles.infoSectionCard}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 10
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 20, fontWeight: 'bold', color: '#222', marginBottom: 6 }}>
                🏆 {tournament?.name}
              </Text>
              {Boolean(details.summary) && (
                <Text style={{ fontSize: 14, color: '#555', lineHeight: 20, marginBottom: 10 }}>
                  {details.summary}
                </Text>
              )}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <View style={styles.statusBadgeApproved}>
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#2E7D32' }}>
                    {t('overviewApprovedBadge', { count: approvedCount })}
                  </Text>
                </View>
                {pendingCount > 0 && (
                  <View style={styles.statusBadgePending}>
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#E65100' }}>
                      {t('overviewPendingBadge', { count: pendingCount })}
                    </Text>
                  </View>
                )}
                <View
                  style={
                    details.allowPlayerSelfScore !== false
                      ? styles.statusBadgeApproved
                      : {
                          backgroundColor: '#f1f3f4',
                          borderColor: '#ddd',
                          borderWidth: 1,
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 12
                        }
                  }
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: 'bold',
                      color: details.allowPlayerSelfScore !== false ? '#2E7D32' : '#666'
                    }}
                  >
                    {details.allowPlayerSelfScore !== false
                      ? t('overviewSelfScoreOn')
                      : t('overviewSelfScoreOff')}
                  </Text>
                </View>
              </View>
            </View>

            {isAdmin && (
              <TouchableOpacity
                style={{
                  backgroundColor: '#1A73E8',
                  paddingVertical: 8,
                  paddingHorizontal: 12,
                  borderRadius: 8
                }}
                onPress={() => setEditModalVisible(true)}
              >
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>
                  {t('overviewEditBtn')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* 섹션 1: 일시 및 장소 */}
        <View style={styles.infoSectionCard}>
          <Text style={styles.infoSectionHeader}>{t('overviewSec1')}</Text>
          {renderInfoRow(t('labelEventDate'), details.eventDate || t('notEntered'))}
          {renderInfoRow(t('labelRegPeriod'), details.regPeriod || t('notEntered'))}
          {renderInfoRow(t('labelVenue'), details.venue || t('notEntered'))}
          {renderInfoRow(t('labelAddress'), details.address)}
        </View>

        {/* 섹션 2: 주최·주관·후원·협찬 */}
        {(details.host || details.organizer || details.sponsor || details.supporter) && (
          <View style={styles.infoSectionCard}>
            <Text style={styles.infoSectionHeader}>{t('overviewSec2')}</Text>
            {renderInfoRow(t('labelHost'), details.host)}
            {renderInfoRow(t('labelOrganizer'), details.organizer)}
            {renderInfoRow(t('labelSponsor'), details.sponsor)}
            {renderInfoRow(t('labelSupporter'), details.supporter)}
          </View>
        )}

        {/* 섹션 3: 참가비·계좌번호·담당자 정보 */}
        {(details.entryFee || details.bankAccount || details.contactInfo) && (
          <View style={styles.infoSectionCard}>
            <Text style={styles.infoSectionHeader}>{t('overviewSec3')}</Text>
            {renderInfoRow(t('labelEntryFee'), details.entryFee)}
            {renderInfoRow(t('labelBankAccount'), details.bankAccount)}
            {renderInfoRow(t('labelContactInfo'), details.contactInfo)}
          </View>
        )}

        {/* 섹션 4: 경기종목·경기 방식·참가자격·시상 */}
        {(details.events || details.matchFormat || details.eligibility || details.awards) && (
          <View style={styles.infoSectionCard}>
            <Text style={styles.infoSectionHeader}>{t('overviewSec4')}</Text>
            {renderInfoRow(t('labelEvents'), details.events)}
            {renderInfoRow(t('labelMatchFormat'), details.matchFormat)}
            {renderInfoRow(t('labelEligibility'), details.eligibility)}
            {renderInfoRow(t('labelAwards'), details.awards)}
          </View>
        )}

        {/* 섹션 5: 첨부 이미지 / 요강 안내 */}
        {(details.posterImage || details.attachmentNote) && (
          <View style={styles.infoSectionCard}>
            <Text style={styles.infoSectionHeader}>{t('overviewSec5')}</Text>
            {Boolean(details.posterImage) && (
              <Image
                source={{ uri: details.posterImage }}
                style={{
                  width: '100%',
                  height: 360,
                  borderRadius: 8,
                  backgroundColor: '#f8f9fa',
                  marginBottom: details.attachmentNote ? 10 : 0
                }}
                resizeMode="contain"
              />
            )}
            {Boolean(details.attachmentNote) && (
              <Text style={{ fontSize: 13, color: '#333', lineHeight: 20 }}>
                {details.attachmentNote}
              </Text>
            )}
          </View>
        )}

        {/* 하단 빠른 이동 버튼 */}
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
          <TouchableOpacity
            style={[styles.genBtn, { flex: 1, backgroundColor: '#34A853', paddingVertical: 14 }]}
            onPress={() => onSelectTab('registration')}
          >
            <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('quickRegBtn')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.genBtn, { flex: 1, backgroundColor: '#1A73E8', paddingVertical: 14 }]}
            onPress={() => onSelectTab('play')}
          >
            <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('quickPlayBtn')}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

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
    </View>
  );
}

// =========================================================
// 4. 메뉴 2: [신청 / 조회 / 수정] 참가 신청 및 운영자 승인 → 선수 DB 자동 등록
// =========================================================
export function TournamentRegistrationScreen({
  tournament,
  onUpdateRegistrations,
  onSelectTab,
  onBackToList
}) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};
  const tourneyCtx = useContext(TournamentContext) || {};

const isAdmin = Boolean(authCtx.isSuperAdmin || authCtx.isAdmin);
  const canApprove = isAdmin;
  // 하위 탭: 'apply'(참가 신청) | 'lookup'(내 신청 조회/수정) | 'manage'(운영자 승인 관리)
  const [subTab, setSubTab] = useState(canApprove ? 'manage' : 'apply');

  React.useEffect(() => {
    if (!canApprove && subTab === 'manage') {
      setSubTab('apply');
    }
  }, [canApprove, subTab]);

  const globalPlayers = tourneyCtx.globalPlayers || [];
  const setGlobalPlayers = tourneyCtx.setGlobalPlayers;
  const globalClubs = tourneyCtx.globalClubs || [];
  const setGlobalClubs = tourneyCtx.setGlobalClubs;
  const onRenameGlobalPlayer = tourneyCtx.onRenameGlobalPlayer;

  const registrations = useMemo(
    () => (Array.isArray(tournament?.registrations) ? tournament.registrations : []),
    [tournament]
  );

  // 참가 신청 폼 상태
  const [regName, setRegName] = useState('');
  const [regClub, setRegClub] = useState('');
  const [regTeamName, setRegTeamName] = useState('');
  const [regDivision, setRegDivision] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPin, setRegPin] = useState('');
  const [regNote, setRegNote] = useState('');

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
        const newRecord = normalizePlayerRecord({
          name: regItem.name.trim(),
          club: targetClub,
          teamName: (regItem.teamName || '').trim(),
          detailRating: existing ? existing.detailRating : '',
          note: (regItem.note || '').trim() || (existing ? existing.note : ''),
          phone: (regItem.phone || '').trim() || (existing ? existing.phone : ''),
          isScorer: existing ? existing.isScorer : false,
          scorerScope: existing ? existing.scorerScope : 'own',
          scorerPin: (existing && existing.scorerPin) || derivedPin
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
    const trimmedName = regName.trim();
    const autoPhonePin = extractPhoneLast4(regPhone);
    const trimmedPin = regPin.trim() || autoPhonePin;
    if (!trimmedName) {
      showNotice(t('inputCheckTitle'), t('regEnterNameMsg'));
      return;
    }
    if (trimmedPin.length < 4) {
      showNotice(t('regPinCheckTitle'), t('regEnterPinMsg'));
      return;
    }

    const newEntry = {
      id: `reg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      club: regClub.trim() || DEFAULT_CLUB_KEY,
      teamName: regTeamName.trim(),
      division: regDivision.trim(),
      phone: regPhone.trim(),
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
    });

    if (isDup) {
      showNotice(t('regDupTitle'), t('regDupMsg', { name: trimmedName }));
      return;
    }
    if (!saved) return;

    // 운영자가 직접 등록해 즉시 승인된 경우 공용 선수 DB에도 바로 추가
    if (newEntry.status === 'approved') {
      await registerPlayersBatchIntoGlobalDb([newEntry]);
    }

    setRegName('');
    setRegClub('');
    setRegTeamName('');
    setRegDivision('');
    setRegPhone('');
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
    const qName = normalizeName(searchName);
    const qPin = searchPin.trim();
    if (!qName) {
      showNotice(t('inputCheckTitle'), t('regLookupEnterName'));
      return;
    }
    const matched = registrations.find((r) => {
      if (normalizeName(r.name) !== qName) return false;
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
    });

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
    if (targetItem.status === 'approved' && !canApprove) {
      showNotice(t('regCancelRestrictedTitle'), t('regCancelRestrictedMsg'));
      return;
    }
    confirmAction(
      t('regCancelBtn'),
      t('regCancelConfirmMsg', { name: targetItem.name }),
      async () => {
        await onUpdateRegistrations((serverRegs) =>
          (serverRegs || []).filter((r) => r.id !== targetItem.id)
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
              {t('regSubApply')}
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
              {t('regSubLookup')}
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
        {/* ===================================================== */}
        {/* SUB-TAB 1: 참가 신청하기 */}
        {/* ===================================================== */}
        {subTab === 'apply' && (
          <View style={styles.cardBox}>
            <Text style={styles.sectionTitle}>{t('regFormTitle')}</Text>
            <Text style={styles.infoText}>
              {t('regFormDesc')}
            </Text>

            <Text style={styles.fieldLabel}>{t('regNameFieldLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('regNamePlaceholder')}
              value={regName}
              onChangeText={setRegName}
            />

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

            <Text style={styles.fieldLabel}>{t('regPhoneLabel')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder={t('regPhonePlaceholder')}
              keyboardType="phone-pad"
              value={regPhone}
              onChangeText={setRegPhone}
            />

            <Text style={styles.fieldLabel}>{t('regPinLabelEnhanced')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <TextInput
                style={[styles.input, { flex: 1, marginRight: 0 }]}
                placeholder={t('regPinPlaceholder')}
                keyboardType="number-pad"
                maxLength={4}
                secureTextEntry
                value={regPin}
                onChangeText={(txt) => setRegPin(txt.replace(/[^0-9]/g, ''))}
              />
              <TouchableOpacity
                style={{
                  backgroundColor: '#E8F5E9',
                  borderWidth: 1,
                  borderColor: '#81C784',
                  paddingVertical: 10,
                  paddingHorizontal: 10,
                  borderRadius: 8
                }}
                onPress={() => {
                  const last4 = extractPhoneLast4(regPhone);
                  if (!last4) {
                    showNotice(t('notice'), t('phoneLast4MissingMsg'));
                    return;
                  }
                  setRegPin(last4);
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#2E7D32' }}>
                  {t('usePhoneLast4Btn')}
                </Text>
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 11, color: '#666', marginBottom: 12 }}>
              {t('regPinAutoHint')}
            </Text>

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

            {foundItem && (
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

                <Text style={styles.fieldLabel}>{t('regPhoneLabel')}</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editPhone}
                  onChangeText={setEditPhone}
                />

                <Text style={styles.fieldLabel}>{t('regNoteFieldLabel')}</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 14 }]}
                  value={editNote}
                  onChangeText={setEditNote}
                />

                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <TouchableOpacity
                    style={[styles.genBtn, { flex: 1, backgroundColor: '#EA4335', paddingVertical: 12 }]}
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
              </View>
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
//    (예: 1조: 홍길동1, 김철수2, 이영희3, 박민수4 ...)
// =========================================================
export function TournamentBracketOverviewScreen({
  tournament,
  onSelectTab,
  onBackToList
}) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};
  const isAdmin = Boolean(authCtx.isSuperAdmin || authCtx.isAdmin);

  const leagueSessions = useMemo(
    () => (Array.isArray(tournament?.leagueSessions) ? tournament.leagueSessions : []),
    [tournament]
  );
  const tourneySessions = useMemo(
    () => (Array.isArray(tournament?.tourneySessions) ? tournament.tourneySessions : []),
    [tournament]
  );

  const pendingCount = (tournament?.registrations || []).filter((r) => r.status === 'pending').length;

  const totalAssignedPlayers = useMemo(() => {
    return leagueSessions.reduce((acc, g) => acc + (Array.isArray(g.players) ? g.players.length : 0), 0);
  }, [leagueSessions]);

  return (
    <View style={styles.screenContainer}>
      <TournamentTopNavBar
        activeTab="bracketOverview"
        onSelectTab={onSelectTab}
        onBackToList={onBackToList}
        tournamentName={tournament?.name}
        pendingCount={isAdmin ? pendingCount : 0}
      />

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.pageContentWrap}>
        {/* 상단 요약 헤더 */}
        <View style={styles.infoSectionCard}>
          <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#222', marginBottom: 4 }}>
            {t('bracketOvTitle')}
          </Text>
          <Text style={{ fontSize: 13, color: '#666' }}>
            {t('bracketOvSummary', { groups: leagueSessions.length, players: totalAssignedPlayers })}
          </Text>
        </View>

        {/* 1. 예선 리그 조별 편성 표 */}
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
                  {/* 왼쪽 조 이름 칸 (1조, 2조...) */}
                  <View style={styles.groupTableCellGroup}>
                    <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1A73E8' }}>
                      {group.name || t('bracketOvGroupFallback', { num: idx + 1 })}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                      {t('bracketOvCountUnit', { count: pList.length })}
                    </Text>
                  </View>

                  {/* 오른쪽 선수 명단 칸 (홍길동1, 김철수2...) */}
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

        {/* 2. 본선 토너먼트 부서별 편성 요약 */}
        <Text style={[styles.sectionTitle, { marginTop: 8 }]}>{t('bracketOvTourneyTitle')}</Text>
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

        {/* 하단 대회보기 바로가기 버튼 */}
        <TouchableOpacity
          style={[styles.genBtn, { marginTop: 6 }]}
          onPress={() => onSelectTab('play')}
        >
          <Text style={styles.genBtnText}>{t('bracketOvGoPlayBtn')}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}
