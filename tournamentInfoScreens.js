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

  const tabs = [
    { key: 'overview', label: '메인' },
    {
      key: 'registration',
      label: pendingCount > 0 ? `신청/조회/수정 (${pendingCount})` : '신청/조회/수정'
    },
    { key: 'bracketOverview', label: '전체 대진표 현황' },
    { key: 'play', label: '대회보기' }
  ];

  return (
    <View style={{ backgroundColor: '#fff' }}>
      {/* 최상단 대회 제목 & 목록 복귀 헤더 */}
      <View style={[styles.header, { paddingVertical: 11, paddingHorizontal: 14 }]}>
        <TouchableOpacity onPress={onBackToList} style={{ paddingRight: 8 }}>
          <Text style={styles.backBtn}>{t('backToTournaments')}</Text>
        </TouchableOpacity>
        <Text
          numberOfLines={1}
          style={[styles.headerTitle, { flex: 1, textAlign: 'center', fontSize: 16 }]}
        >
          {tournamentName || '대회 상세'}
        </Text>
        <View style={{ width: 64 }} />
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
            showNotice(
              '이미지 용량 안내',
              '압축 후에도 이미지 용량이 큽니다. 해상도가 조금 더 작은 이미지를 선택해 주세요.'
            );
            return;
          }
          setPosterImage(compressed);
        } else if (asset.base64) {
          if (asset.base64.length > 750000) {
            showNotice(
              '이미지 용량 안내',
              '첨부 이미지 용량이 너무 큽니다. 500KB 이하의 이미지를 선택하거나 해상도를 줄여서 첨부해 주세요.'
            );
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
      showNotice(t('error'), '이미지를 불러오는 중 오류가 발생했습니다: ' + (e?.message || ''));
    }
  };

  const handleSave = () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      showNotice('입력 확인', '대회명을 반드시 입력해 주세요.');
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
        attachmentNote: attachmentNote.trim()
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
              {initialData ? '✏️ 대회 현황 정보 수정' : '🏆 새 대회 개설 및 현황 등록'}
            </Text>
            <TouchableOpacity onPress={onClose}>
              <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#888' }}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {/* 1. 기본 개요 */}
            <Text style={styles.infoSectionHeader}>📌 1. 대회 기본 개요</Text>
            <Text style={styles.fieldLabel}>대회명 *</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 제15회 부여군수배 오픈 탁구대회"
              value={name}
              onChangeText={setName}
            />

            <Text style={styles.fieldLabel}>간략 요약 (대회 목록 화면에 표시)</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder="예: 충남 부여군 실내체육관에서 열리는 개인단식·단체전 오픈 탁구대회입니다."
              value={summary}
              onChangeText={setSummary}
            />

            {/* 2. 일시 및 장소 */}
            <Text style={styles.infoSectionHeader}>📅 2. 일시 및 장소</Text>
            <Text style={styles.fieldLabel}>대회일자 (최신순 정렬 기준, 예: 2026-05-16)</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 2026-05-16 (토) 09:00 ~ 18:00"
              value={eventDate}
              onChangeText={setEventDate}
            />

            <Text style={styles.fieldLabel}>접수일자</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 2026-04-20 ~ 2026-05-10 18:00 마감"
              value={regPeriod}
              onChangeText={setRegPeriod}
            />

            <Text style={styles.fieldLabel}>장소</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 부여군민체육관"
              value={venue}
              onChangeText={setVenue}
            />

            <Text style={styles.fieldLabel}>주소</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 충청남도 부여군 규암면..."
              value={address}
              onChangeText={setAddress}
            />

            {/* 3. 주최·주관·후원·협찬 */}
            <Text style={styles.infoSectionHeader}>🏢 3. 주최 · 주관 · 후원 · 협찬</Text>
            <Text style={styles.fieldLabel}>주최</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder="예: 부여군체육회"
              value={host}
              onChangeText={setHost}
            />

            <Text style={styles.fieldLabel}>주관</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder="예: 부여군탁구협회 · 규암탁구동호회 청마산성"
              value={organizer}
              onChangeText={setOrganizer}
            />

            <Text style={styles.fieldLabel}>후원</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder="예: 부여군"
              value={sponsor}
              onChangeText={setSponsor}
            />

            <Text style={styles.fieldLabel}>협찬</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 굿뜨래, 지역 탁구용품점 등"
              value={supporter}
              onChangeText={setSupporter}
            />

            {/* 4. 참가비 · 입금계좌 · 담당자 정보 */}
            <Text style={styles.infoSectionHeader}>💳 4. 참가비 · 입금계좌 · 담당자</Text>
            <Text style={styles.fieldLabel}>참가비</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder="예: 개인전 20,000원 / 단체전 팀당 40,000원"
              value={entryFee}
              onChangeText={setEntryFee}
            />

            <Text style={styles.fieldLabel}>계좌번호</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
              placeholder="예: 농협 351-XXXX-XXXX-XX (예금주: 부여군탁구협회)"
              value={bankAccount}
              onChangeText={setBankAccount}
            />

            <Text style={styles.fieldLabel}>담당자 정보</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 경기이사 홍길동 (010-XXXX-XXXX)"
              value={contactInfo}
              onChangeText={setContactInfo}
            />

            {/* 5. 경기종목 · 방식 · 참가자격 · 시상 */}
            <Text style={styles.infoSectionHeader}>🏓 5. 경기종목 · 방식 · 참가자격 · 시상</Text>
            <Text style={styles.fieldLabel}>경기종목</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder="예: 개인단식(선수부~희망부), 단체전(3인 1팀 단·단·복)"
              value={events}
              onChangeText={setEvents}
            />

            <Text style={styles.fieldLabel}>경기 방식</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder="예: 예선 조별 풀리그(3~4명 1조) 후 각 조 1·2위 본선 토너먼트, 5전 3선승제(11점)"
              value={matchFormat}
              onChangeText={setMatchFormat}
            />

            <Text style={styles.fieldLabel}>참가자격</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder="예: 지역 동호인 및 생활체육 탁구 등록 동호인 (하향 출전 불가)"
              value={eligibility}
              onChangeText={setEligibility}
            />

            <Text style={styles.fieldLabel}>시상</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder="예: 우승 상장 및 트로피·시상품, 준우승, 공동 3위"
              value={awards}
              onChangeText={setAwards}
            />

            {/* 6. 대회 요강 이미지 및 파일 메모 첨부 */}
            <Text style={styles.infoSectionHeader}>🖼️ 6. 대회 포스터 / 요강 이미지 · 추가 안내 첨부</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, paddingVertical: 11, backgroundColor: '#34A853' }]}
                onPress={handlePickImage}
              >
                <Text style={[styles.genBtnText, { fontSize: 13 }]}>
                  📎 요강/포스터 이미지 선택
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
                  <Text style={[styles.genBtnText, { fontSize: 13 }]}>이미지 삭제</Text>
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

            <Text style={styles.fieldLabel}>첨부 파일 링크 또는 추가 안내 메모</Text>
            <TextInput
              style={styles.textAreaInput}
              multiline
              placeholder="예: 상세 요강 PDF 다운로드 링크 또는 주차·중식 안내 사항을 입력하세요."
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
                {initialData ? '수정 내용 저장' : '대회 개설 완료'}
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

      <ScrollView style={{ flex: 1, padding: 14 }} contentContainerStyle={{ paddingBottom: 44 }}>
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
                    ✅ 참가 확정 {approvedCount}명
                  </Text>
                </View>
                {pendingCount > 0 && (
                  <View style={styles.statusBadgePending}>
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#E65100' }}>
                      ⏳ 승인 대기 {pendingCount}명
                    </Text>
                  </View>
                )}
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
                  ✏️ 현황 수정
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* 섹션 1: 일시 및 장소 */}
        <View style={styles.infoSectionCard}>
          <Text style={styles.infoSectionHeader}>📅 일시 및 장소</Text>
          {renderInfoRow('대회일자', details.eventDate || '미입력')}
          {renderInfoRow('접수일자', details.regPeriod || '미입력')}
          {renderInfoRow('장소', details.venue || '미입력')}
          {renderInfoRow('주소', details.address)}
        </View>

        {/* 섹션 2: 주최·주관·후원·협찬 */}
        {(details.host || details.organizer || details.sponsor || details.supporter) && (
          <View style={styles.infoSectionCard}>
            <Text style={styles.infoSectionHeader}>🏢 주최 · 주관 · 후원 · 협찬</Text>
            {renderInfoRow('주최', details.host)}
            {renderInfoRow('주관', details.organizer)}
            {renderInfoRow('후원', details.sponsor)}
            {renderInfoRow('협찬', details.supporter)}
          </View>
        )}

        {/* 섹션 3: 참가비·계좌번호·담당자 정보 */}
        {(details.entryFee || details.bankAccount || details.contactInfo) && (
          <View style={styles.infoSectionCard}>
            <Text style={styles.infoSectionHeader}>💳 참가비 · 계좌번호 · 담당자</Text>
            {renderInfoRow('참가비', details.entryFee)}
            {renderInfoRow('계좌번호', details.bankAccount)}
            {renderInfoRow('담당자 정보', details.contactInfo)}
          </View>
        )}

        {/* 섹션 4: 경기종목·경기 방식·참가자격·시상 */}
        {(details.events || details.matchFormat || details.eligibility || details.awards) && (
          <View style={styles.infoSectionCard}>
            <Text style={styles.infoSectionHeader}>🏓 경기종목 · 방식 · 참가자격 · 시상</Text>
            {renderInfoRow('경기종목', details.events)}
            {renderInfoRow('경기 방식', details.matchFormat)}
            {renderInfoRow('참가자격', details.eligibility)}
            {renderInfoRow('시상', details.awards)}
          </View>
        )}

        {/* 섹션 5: 첨부 이미지 / 요강 안내 */}
        {(details.posterImage || details.attachmentNote) && (
          <View style={styles.infoSectionCard}>
            <Text style={styles.infoSectionHeader}>📎 대회 요강 및 첨부 자료</Text>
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
            <Text style={[styles.genBtnText, { fontSize: 14 }]}>📝 참가 신청 / 조회</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.genBtn, { flex: 1, backgroundColor: '#1A73E8', paddingVertical: 14 }]}
            onPress={() => onSelectTab('play')}
          >
            <Text style={[styles.genBtnText, { fontSize: 14 }]}>🏓 실시간 대회보기</Text>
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
              showNotice('수정 완료', '대회 현황 정보가 저장되었습니다.');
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
        const newRecord = normalizePlayerRecord({
          name: regItem.name.trim(),
          club: targetClub,
          teamName: (regItem.teamName || '').trim(),
          detailRating: existIdx >= 0 ? nextPlayers[existIdx].detailRating : '',
          note:
            (regItem.note || '').trim() ||
            (existIdx >= 0 ? nextPlayers[existIdx].note : '')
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
    const trimmedPin = regPin.trim();
    if (!trimmedName) {
      showNotice('입력 확인', '참가자 이름과 부수(예: 정하승7)를 입력해 주세요.');
      return;
    }
    if (trimmedPin.length < 4) {
      showNotice('비밀번호 확인', '추후 조회 및 수정을 위해 4자리 숫자 비밀번호를 입력해 주세요.');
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
      showNotice('중복 신청 안내', `[${trimmedName}] 님은 이미 이 대회에 신청되어 있습니다.`);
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
      '신청 완료',
      newEntry.status === 'approved'
        ? `[${trimmedName}] 님이 참가 확정(승인)되어 선수 DB에 자동 등록되었습니다.`
        : `[${trimmedName}] 님의 참가 신청이 접수되었습니다.\n운영자 승인 후 선수 DB 및 대진표에 자동 등록됩니다.`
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
      showNotice('입력 확인', '조회할 이름(부수 포함)을 입력해 주세요.');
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
        '조회 결과 없음',
        canApprove
          ? '해당 이름의 신청 내역을 찾을 수 없습니다.'
          : '이름(부수 포함) 또는 4자리 비밀번호가 일치하지 않습니다.'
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
      showNotice('수정 제한 안내', '운영자 승인이 완료된 신청 건은 직접 수정할 수 없습니다. 운영자에게 문의해 주세요.');
      return;
    }
    const trimmedName = editName.trim();
    if (!trimmedName) {
      showNotice('입력 확인', '이름과 부수를 입력해 주세요.');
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
      showNotice('중복 이름 안내', `[${trimmedName}] 님은 이미 이 대회에 등록되어 있습니다.`);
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

    showNotice('수정 완료', '참가 신청 내역이 수정되었습니다.');
  };

  // 신청 취소(삭제)
  const handleCancelRegistration = (targetItem) => {
    if (targetItem.status === 'approved' && !canApprove) {
      showNotice('취소 제한 안내', '이미 승인 완료된 신청은 운영자에게 취소를 요청해 주세요.');
      return;
    }
    confirmAction(
      '신청 취소',
      `[${targetItem.name}] 님의 참가 신청을 취소하시겠습니까?`,
      async () => {
        await onUpdateRegistrations((serverRegs) =>
          (serverRegs || []).filter((r) => r.id !== targetItem.id)
        );
        if (foundItemId === targetItem.id) setFoundItemId(null);
      },
      '신청 취소',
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
      '승인 및 DB 등록 완료',
      `[${item.name}] 님이 승인되어 [선수 관리 DB]에 자동 등록되었습니다.`
    );
  };

  // 대기 중인 전체 신청 일괄 승인 (단일 배치 트랜잭션으로 전체 인원 유실 없이 DB 등록)
  const handleApproveAllPending = () => {
    if (!canApprove || pendingList.length === 0) return;
    const targets = [...pendingList];
    const targetIds = new Set(targets.map((x) => x.id));
    confirmAction(
      '전체 일괄 승인',
      `대기 중인 ${targets.length}명을 모두 승인하고 선수 DB에 자동 등록하시겠습니까?`,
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
        showNotice('일괄 승인 완료', `${targets.length}명이 승인되어 선수 DB에 등록되었습니다.`);
      },
      '전체 승인',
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
          <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#2E7D32' }}>✅ 승인완료(DB등록)</Text>
        </View>
      );
    }
    if (status === 'rejected') {
      return (
        <View style={styles.statusBadgeRejected}>
          <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#D93025' }}>❌ 반려됨</Text>
        </View>
      );
    }
    return (
      <View style={styles.statusBadgePending}>
        <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#E65100' }}>⏳ 승인 대기중</Text>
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

      {/* 서브 탭 바 */}
      <View
        style={{
          flexDirection: 'row',
          backgroundColor: '#fff',
          padding: 8,
          gap: 8,
          borderBottomWidth: 1,
          borderColor: '#eee'
        }}
      >
        <TouchableOpacity
          style={[styles.radioBtn, { marginHorizontal: 0, paddingVertical: 9 }, subTab === 'apply' && styles.radioBtnActive]}
          onPress={() => setSubTab('apply')}
        >
          <Text style={[styles.radioText, subTab === 'apply' && styles.radioTextActive]}>
            ✍️ 참가 신청하기
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.radioBtn, { marginHorizontal: 0, paddingVertical: 9 }, subTab === 'lookup' && styles.radioBtnActive]}
          onPress={() => setSubTab('lookup')}
        >
          <Text style={[styles.radioText, subTab === 'lookup' && styles.radioTextActive]}>
            🔍 신청 조회 · 수정
          </Text>
        </TouchableOpacity>

        {canApprove && (
          <TouchableOpacity
            style={[styles.radioBtn, { marginHorizontal: 0, paddingVertical: 9 }, subTab === 'manage' && styles.radioBtnActive]}
            onPress={() => setSubTab('manage')}
          >
            <Text style={[styles.radioText, subTab === 'manage' && styles.radioTextActive]}>
              🛡️ 승인 관리 ({pendingList.length})
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView style={{ flex: 1, padding: 14 }} contentContainerStyle={{ paddingBottom: 44 }}>
        {/* ===================================================== */}
        {/* SUB-TAB 1: 참가 신청하기 */}
        {/* ===================================================== */}
        {subTab === 'apply' && (
          <View style={styles.cardBox}>
            <Text style={styles.sectionTitle}>✍️ 대회 참가 신청서</Text>
            <Text style={styles.infoText}>
              참가 신청 후 운영자가 승인하면 공용 선수 DB에 자동 등록되며 대진표 편성 대상에 포함됩니다.
            </Text>

            <Text style={styles.fieldLabel}>이름과 부수 * (예: 정하승7 또는 1홍길동)</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 정하승7"
              value={regName}
              onChangeText={setRegName}
            />

            <Text style={styles.fieldLabel}>소속 클럽 (미입력 시 기본클럽)</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 청마산성"
              value={regClub}
              onChangeText={setRegClub}
            />

            <Text style={styles.fieldLabel}>팀명 (단체전 출전 시 입력)</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 청마산성 A팀"
              value={regTeamName}
              onChangeText={setRegTeamName}
            />

            <Text style={styles.fieldLabel}>참가 종목 / 부서</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 개인단식 5~7부, 단체전"
              value={regDivision}
              onChangeText={setRegDivision}
            />

            <Text style={styles.fieldLabel}>연락처 (운영진 확인용)</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 010-1234-5678"
              keyboardType="phone-pad"
              value={regPhone}
              onChangeText={setRegPhone}
            />

            <Text style={styles.fieldLabel}>조회·수정용 비밀번호 (숫자 4자리) *</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 12 }]}
              placeholder="예: 1234"
              keyboardType="number-pad"
              maxLength={4}
              secureTextEntry
              value={regPin}
              onChangeText={(txt) => setRegPin(txt.replace(/[^0-9]/g, ''))}
            />

            <Text style={styles.fieldLabel}>비고 / 입금자명</Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 16 }]}
              placeholder="예: 입금자 홍길동"
              value={regNote}
              onChangeText={setRegNote}
            />

            <TouchableOpacity style={styles.genBtn} onPress={handleSubmitRegistration}>
              <Text style={styles.genBtnText}>
                {canApprove ? '참가 등록 및 즉시 승인 (선수 DB 등록)' : '참가 신청서 제출하기'}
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
              <Text style={styles.sectionTitle}>🔍 참가 신청 내역 조회 및 수정</Text>
              <Text style={styles.infoText}>
                {canApprove
                  ? '운영자 권한으로 이름만 입력하면 바로 조회 및 수정할 수 있습니다.'
                  : '신청 시 입력한 이름(부수 포함)과 4자리 비밀번호를 입력해 주세요.'}
              </Text>

              <Text style={styles.fieldLabel}>이름과 부수</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                placeholder="예: 정하승7"
                value={searchName}
                onChangeText={setSearchName}
              />

              {!canApprove && (
                <>
                  <Text style={styles.fieldLabel}>비밀번호 (숫자 4자리)</Text>
                  <TextInput
                    style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 14 }]}
                    placeholder="4자리 숫자"
                    keyboardType="number-pad"
                    maxLength={4}
                    secureTextEntry
                    value={searchPin}
                    onChangeText={(txt) => setSearchPin(txt.replace(/[^0-9]/g, ''))}
                  />
                </>
              )}

              <TouchableOpacity style={styles.genBtn} onPress={handleSearchMyRegistration}>
                <Text style={styles.genBtnText}>신청 내역 조회하기</Text>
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
                    📋 신청 상세 내역
                  </Text>
                  {renderStatusBadge(foundItem.status)}
                </View>

                <Text style={styles.fieldLabel}>이름과 부수</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editName}
                  onChangeText={setEditName}
                />

                <Text style={styles.fieldLabel}>소속 클럽</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editClub}
                  onChangeText={setEditClub}
                />

                <Text style={styles.fieldLabel}>팀명</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editTeamName}
                  onChangeText={setEditTeamName}
                />

                <Text style={styles.fieldLabel}>참가 종목 / 부서</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editDivision}
                  onChangeText={setEditDivision}
                />

                <Text style={styles.fieldLabel}>연락처</Text>
                <TextInput
                  style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 10 }]}
                  value={editPhone}
                  onChangeText={setEditPhone}
                />

                <Text style={styles.fieldLabel}>비고 / 입금자명</Text>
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
                    <Text style={[styles.genBtnText, { fontSize: 14 }]}>신청 취소</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.genBtn, { flex: 2, paddingVertical: 12 }]}
                    onPress={handleSaveEditedRegistration}
                  >
                    <Text style={[styles.genBtnText, { fontSize: 14 }]}>수정 내용 저장</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* 현재 확정 참가자 공개 명단 */}
            <View style={styles.cardBox}>
              <Text style={styles.sectionTitle}>
                ✅ 참가 승인 완료 명단 ({approvedList.length}명)
              </Text>
              {approvedList.length === 0 ? (
                <Text style={{ color: '#888', fontSize: 13 }}>아직 승인된 참가자가 없습니다.</Text>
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
                  ⏳ 승인 대기 목록 ({pendingList.length}명)
                </Text>
                {pendingList.length > 0 && (
                  <TouchableOpacity style={styles.saveGroupBtn} onPress={handleApproveAllPending}>
                    <Text style={styles.saveGroupBtnText}>✅ 전체 일괄 승인</Text>
                  </TouchableOpacity>
                )}
              </View>

              {pendingList.length === 0 ? (
                <Text style={{ color: '#888', fontSize: 13, paddingVertical: 10 }}>
                  현재 승인 대기 중인 신청 건이 없습니다.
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
                          {item.division ? `종목: ${item.division} · ` : ''}
                          {item.phone ? `연락처: ${item.phone}` : ''}
                        </Text>
                        {Boolean(item.note) && (
                          <Text style={{ fontSize: 12, color: '#1A73E8', marginTop: 2 }}>
                            메모: {item.note}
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
                            승인(DB등록)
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
                            반려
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
                ✅ 승인 완료 및 선수 DB 자동 등록됨 ({approvedList.length}명)
              </Text>
              {approvedList.length === 0 ? (
                <Text style={{ color: '#888', fontSize: 13 }}>승인 완료된 참가자가 없습니다.</Text>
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
                      <Text style={{ fontSize: 12, color: '#D93025' }}>삭제</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </View>

            {rejectedList.length > 0 && (
              <View style={styles.cardBox}>
                <Text style={[styles.sectionTitle, { color: '#888' }]}>
                  ❌ 반려된 신청 ({rejectedList.length}건)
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
                        재승인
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

      <ScrollView style={{ flex: 1, padding: 14 }} contentContainerStyle={{ paddingBottom: 44 }}>
        {/* 상단 요약 헤더 */}
        <View style={styles.infoSectionCard}>
          <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#222', marginBottom: 4 }}>
            📊 전체 대진표 및 조 편성 현황
          </Text>
          <Text style={{ fontSize: 13, color: '#666' }}>
            예선 총 {leagueSessions.length}개 조 · 배정 인원 {totalAssignedPlayers}명
          </Text>
        </View>

        {/* 1. 예선 리그 조별 편성 표 */}
        <Text style={styles.sectionTitle}>🔄 예선 조별 편성 명단</Text>
        {leagueSessions.length === 0 ? (
          <View style={styles.cardBox}>
            <Text style={{ color: '#888', fontSize: 14 }}>아직 편성된 예선 조가 없습니다.</Text>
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
                      {group.name || `${idx + 1}조`}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                      ({pList.length}명)
                    </Text>
                  </View>

                  {/* 오른쪽 선수 명단 칸 (홍길동1, 김철수2...) */}
                  <View style={styles.groupTableCellPlayers}>
                    {pList.length === 0 ? (
                      <Text style={{ fontSize: 13, color: '#999' }}>배정된 선수가 없습니다.</Text>
                    ) : (
                      <Text style={{ fontSize: 14, color: '#222', lineHeight: 22, fontWeight: '500' }}>
                        {pList.join(', ')}
                      </Text>
                    )}

                    {hasMatches && (
                      <Text style={{ fontSize: 11, color: '#2E7D32', marginTop: 4, fontWeight: 'bold' }}>
                        경기 진행: {completedCnt} / {group.matches.length}경기 완료
                      </Text>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* 2. 본선 토너먼트 부서별 편성 요약 */}
        <Text style={[styles.sectionTitle, { marginTop: 8 }]}>🏆 본선 토너먼트 편성 현황</Text>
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
                        {ts.size}강 토너먼트 진행 중 (참가 {entries.length}명)
                      </Text>
                      <Text style={{ fontSize: 13, color: '#444', lineHeight: 20 }}>
                        {entries.join(', ')}
                      </Text>
                    </>
                  ) : (
                    <Text style={{ fontSize: 13, color: '#999' }}>
                      아직 본선 대진표가 편성되지 않았습니다.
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
          <Text style={styles.genBtnText}>🏓 대회보기 (실시간 점수 · 대진표 이동)</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}
