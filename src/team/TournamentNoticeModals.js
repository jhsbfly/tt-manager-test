// src/team/TournamentNoticeModals.js
// v14.3 1) 대회 개설 초대장 · 직행 링크 원클릭 공유 모달
//       2) 앱 내 새 대회 알림함 + 회원별 알림 수신 설정 모달

import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from 'react-native';
import {
  copyTextToClipboard,
  shareTextSafe,
  showNotice,
  DEFAULT_CLUB_KEY,
  getRegistrationCloseState,
} from '../../appUtils';
import {
  MEMBER_NOTICE_MODES,
  buildTournamentDirectUrl,
  buildTournamentInviteMessage,
  getNoticeScopeBadgeText,
} from './tournamentNoticeUtils';

/**
 * 1. 원클릭 단톡방 · 밴드 대회 초대장 공유 모달
 */
export function TournamentInviteShareModal({
  visible,
  tournament,
  justCreated = false,
  onClose,
}) {
  const [messageText, setMessageText] = useState('');
  const [copiedFlag, setCopiedFlag] = useState('');

  const directRegUrl = useMemo(
    () => (tournament?.id ? buildTournamentDirectUrl(tournament.id, 'registration') : ''),
    [tournament?.id]
  );

  useEffect(() => {
    if (!visible || !tournament) return;
    setMessageText(buildTournamentInviteMessage(tournament));
    setCopiedFlag('');
  }, [visible, tournament]);

  if (!visible || !tournament) return null;

  const flashCopied = (label) => {
    setCopiedFlag(label);
    setTimeout(() => setCopiedFlag((cur) => (cur === label ? '' : cur)), 2400);
  };

  const handleShareNative = async () => {
    try {
      const res = await shareTextSafe(messageText, `${tournament.name || '탁구대회'} 참가 안내`);
      if (res?.method === 'clipboard') {
        flashCopied('초대 문구가 클립보드에 복사되었습니다! 단톡방·밴드에 붙여넣기 하세요.');
      }
    } catch (e) {
      showNotice('공유 오류', e?.message || '초대장 공유 중 오류가 발생했습니다.');
    }
  };

  const handleCopyMessage = async () => {
    try {
      await copyTextToClipboard(messageText);
      flashCopied('초대 문구 전체가 복사되었습니다. 단톡방·밴드에 바로 붙여넣기 하세요.');
    } catch (e) {
      showNotice('복사 오류', e?.message || '클립보드 복사에 실패했습니다.');
    }
  };

  const handleCopyUrlOnly = async () => {
    try {
      await copyTextToClipboard(directRegUrl);
      flashCopied('참가신청 바로가기 링크가 복사되었습니다.');
    } catch (e) {
      showNotice('복사 오류', e?.message || '링크 복사에 실패했습니다.');
    }
  };

  return (
    <Modal visible={true} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { maxWidth: 540 }]}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>
                {justCreated ? '🎉 대회 개설 완료 · 초대장 공유' : '📤 대회 초대장 · 신청 링크 공유'}
              </Text>
              <Text style={styles.subtitle}>
                지역 동호회 단톡방·네이버 밴드에 붙여넣으면 링크 클릭만으로 바로 참가 신청 화면이 열립니다.
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnTxt}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ maxHeight: 440 }} keyboardShouldPersistTaps="handled">
            {/* 참가신청 직행 링크 박스 */}
            <View style={styles.linkBox}>
              <Text style={styles.linkLabel}>🔗 참가신청 직행 링크</Text>
              <Text style={styles.linkValue} selectable numberOfLines={2}>
                {directRegUrl}
              </Text>
            </View>

            {/* 편집 가능한 초대 문구 */}
            <View style={styles.rowBetween}>
              <Text style={styles.fieldLabel}>초대장 문구 (보내기 전 자유 수정 가능)</Text>
              <TouchableOpacity
                onPress={() => setMessageText(buildTournamentInviteMessage(tournament))}
              >
                <Text style={styles.resetLinkTxt}>기본 문구 복원</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.textArea}
              multiline
              value={messageText}
              onChangeText={setMessageText}
            />

            {Boolean(copiedFlag) && (
              <View style={styles.copiedBanner}>
                <Text style={styles.copiedBannerTxt}>✅ {copiedFlag}</Text>
              </View>
            )}
          </ScrollView>

          <View style={styles.btnCol}>
            <TouchableOpacity style={styles.primaryBtn} onPress={handleShareNative}>
              <Text style={styles.primaryBtnTxt}>📤 카카오톡 · 밴드 바로 공유하기</Text>
            </TouchableOpacity>
            <View style={styles.btnRow}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={handleCopyMessage}>
                <Text style={styles.secondaryBtnTxt}>📋 초대 문구 복사</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.secondaryBtn} onPress={handleCopyUrlOnly}>
                <Text style={styles.secondaryBtnTxt}>🔗 신청 링크만 복사</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnTxt}>닫기</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/**
 * 2. 앱 내 새 대회 알림함 + 회원별 알림 수신 설정 모달
 */
export function TournamentNoticeCenterModal({
  visible,
  onClose,
  noticeTournaments = [],
  seenIds = [],
  noticePrefs = { mode: MEMBER_NOTICE_MODES.ALL, myClub: '' },
  playerClub = '',
  availableClubs = [],
  onUpdatePrefs,
  onMarkAllSeen,
  onOpenTournament, // (tournamentId, tab) => void
  onShareTournament, // (tournament) => void
}) {
  const seenSet = useMemo(() => new Set(seenIds || []), [seenIds]);
  const [showPrefBox, setShowPrefBox] = useState(false);

  const unreadCount = useMemo(
    () => (noticeTournaments || []).filter((t) => !seenSet.has(t.id)).length,
    [noticeTournaments, seenSet]
  );

  const cleanClubs = useMemo(() => {
    const set = new Set();
    if (playerClub && playerClub !== DEFAULT_CLUB_KEY) set.add(playerClub);
    (availableClubs || []).forEach((c) => {
      const s = String(c || '').trim();
      if (s && s !== DEFAULT_CLUB_KEY && s !== '기본동호회' && s !== '기본클럽') set.add(s);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
  }, [availableClubs, playerClub]);

  if (!visible) return null;

  const curMode = noticePrefs?.mode || MEMBER_NOTICE_MODES.ALL;
  const curClub = noticePrefs?.myClub || playerClub || '';

  return (
    <Modal visible={true} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { maxWidth: 600, maxHeight: '88%' }]}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>🔔 새 대회 개설 알림함</Text>
              <Text style={styles.subtitle}>
                진행 중인 지역 대회 소식을 확인하고 바로 참가 신청할 수 있습니다.
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnTxt}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 알림 수신 설정 접이식 바 */}
          <View style={styles.prefBar}>
            <TouchableOpacity
              style={styles.rowBetween}
              onPress={() => setShowPrefBox((v) => !v)}
            >
              <Text style={styles.prefSummaryTxt}>
                ⚙️ 알림 수신:{' '}
                <Text style={{ color: '#1D4ED8', fontWeight: '800' }}>
                  {curMode === MEMBER_NOTICE_MODES.MUTE
                    ? '알림 끄기'
                    : curMode === MEMBER_NOTICE_MODES.MY_CLUB
                    ? `내 동호회만${curClub ? ` (${curClub})` : ''}`
                    : '전체 지역 대회'}
                </Text>
              </Text>
              <Text style={styles.prefToggleTxt}>{showPrefBox ? '접기 ▲' : '설정 변경 ▼'}</Text>
            </TouchableOpacity>

            {showPrefBox && (
              <View style={{ marginTop: 10 }}>
                <View style={styles.modeRow}>
                  {[
                    { k: MEMBER_NOTICE_MODES.ALL, l: '🌐 전체 지역 대회' },
                    { k: MEMBER_NOTICE_MODES.MY_CLUB, l: '🏢 내 동호회만' },
                    { k: MEMBER_NOTICE_MODES.MUTE, l: '🔕 알림 끄기' },
                  ].map((opt) => {
                    const active = curMode === opt.k;
                    return (
                      <TouchableOpacity
                        key={opt.k}
                        style={[styles.modeBtn, active && styles.modeBtnOn]}
                        onPress={() =>
                          onUpdatePrefs?.({
                            mode: opt.k,
                            myClub: curClub,
                          })
                        }
                      >
                        <Text style={[styles.modeBtnTxt, active && { color: '#FFFFFF' }]}>
                          {opt.l}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {curMode === MEMBER_NOTICE_MODES.MY_CLUB && (
                  <View style={{ marginTop: 8 }}>
                    <Text style={styles.fieldLabel}>내 소속 동호회 선택 (필터 기준)</Text>
                    {cleanClubs.length > 0 && (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ marginBottom: 6 }}
                        contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
                      >
                        {cleanClubs.map((c) => {
                          const on = curClub === c;
                          return (
                            <TouchableOpacity
                              key={`nc-${c}`}
                              style={[styles.clubChip, on && styles.clubChipOn]}
                              onPress={() => onUpdatePrefs?.({ mode: curMode, myClub: c })}
                            >
                              <Text style={[styles.clubChipTxt, on && { color: '#FFFFFF' }]}>
                                {c}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                    )}
                    <TextInput
                      style={styles.clubInput}
                      placeholder="동호회명 직접 입력"
                      placeholderTextColor="#94A3B8"
                      value={noticePrefs?.myClub ?? ''}
                      onChangeText={(v) => onUpdatePrefs?.({ mode: curMode, myClub: v })}
                    />
                  </View>
                )}
              </View>
            )}
          </View>

          {/* 목록 상단 액션 */}
          <View style={[styles.rowBetween, { marginBottom: 8 }]}>
            <Text style={styles.listCountTxt}>
              표시 중인 대회 {noticeTournaments.length}건
              {unreadCount > 0 ? ` · 새 알림 ${unreadCount}건` : ''}
            </Text>
            {unreadCount > 0 && onMarkAllSeen && (
              <TouchableOpacity onPress={onMarkAllSeen} style={styles.markReadBtn}>
                <Text style={styles.markReadTxt}>✓ 모두 읽음</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* 알림 목록 */}
          <ScrollView style={{ flex: 1, maxHeight: 420 }}>
            {curMode === MEMBER_NOTICE_MODES.MUTE ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>🔕 새 대회 알림이 꺼져 있습니다</Text>
                <Text style={styles.emptyDesc}>
                  상단 [설정 변경]에서 '전체 지역 대회' 또는 '내 동호회만'을 선택하면 신규 개설 대회를 받아볼 수 있습니다.
                </Text>
              </View>
            ) : noticeTournaments.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>표시할 신규 개설 대회가 없습니다</Text>
                <Text style={styles.emptyDesc}>
                  {curMode === MEMBER_NOTICE_MODES.MY_CLUB
                    ? '선택하신 동호회 대상의 진행 중 대회가 아직 없습니다.'
                    : '새로운 대회가 개설되면 이곳에 실시간으로 안내됩니다.'}
                </Text>
              </View>
            ) : (
              noticeTournaments.map((item) => {
                const isNew = !seenSet.has(item.id);
                const d = item.details || {};
                const cs = getRegistrationCloseState(item);
                const scopeLabel = getNoticeScopeBadgeText(item);
                return (
                  <View
                    key={item.id}
                    style={[styles.noticeCard, isNew && styles.noticeCardUnread]}
                  >
                    <View style={styles.noticeTopRow}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap', flex: 1 }}>
                        {isNew && (
                          <View style={styles.newBadge}>
                            <Text style={styles.newBadgeTxt}>NEW</Text>
                          </View>
                        )}
                        <View style={styles.scopeBadge}>
                          <Text style={styles.scopeBadgeTxt}>{scopeLabel}</Text>
                        </View>
                        <View
                          style={[
                            styles.regStateBadge,
                            cs.isRegClosed ? styles.regClosedBg : styles.regOpenBg,
                          ]}
                        >
                          <Text
                            style={[
                              styles.regStateTxt,
                              { color: cs.isRegClosed ? '#DC2626' : '#047857' },
                            ]}
                          >
                            {cs.isRegClosed ? '접수 마감' : '참가 접수 중'}
                          </Text>
                        </View>
                      </View>
                    </View>

                    <Text style={styles.noticeTitle} numberOfLines={2}>
                      {item.name}
                    </Text>

                    <Text style={styles.noticeMeta}>
                      📅 {d.eventDate || item.date || '일정 미정'}
                      {d.venue ? `   ·   📍 ${d.venue}` : ''}
                    </Text>

                    {Boolean(item.noticeMessage) && (
                      <Text style={styles.noticeCustomMsg} numberOfLines={2}>
                        📢 {item.noticeMessage}
                      </Text>
                    )}

                    <View style={styles.noticeActionRow}>
                      <TouchableOpacity
                        style={[
                          styles.goRegBtn,
                          cs.isRegClosed && { backgroundColor: '#475569' },
                        ]}
                        onPress={() => onOpenTournament?.(item.id, cs.isRegClosed ? 'overview' : 'registration')}
                      >
                        <Text style={styles.goRegBtnTxt}>
                          {cs.isRegClosed ? '🏠 대회 현황 보기' : '✍️ 바로 참가 신청 →'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.goInfoBtn}
                        onPress={() => onOpenTournament?.(item.id, 'overview')}
                      >
                        <Text style={styles.goInfoBtnTxt}>요강</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.goInfoBtn}
                        onPress={() => onShareTournament?.(item)}
                      >
                        <Text style={styles.goInfoBtnTxt}>📤 공유</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>

          <TouchableOpacity style={[styles.cancelBtn, { marginTop: 10 }]} onPress={onClose}>
            <Text style={styles.cancelBtnTxt}>닫기</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  card: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    paddingBottom: 10,
    marginBottom: 12,
  },
  title: { fontSize: 16.5, fontWeight: '800', color: '#0F172A' },
  subtitle: { fontSize: 12, color: '#64748B', marginTop: 3, lineHeight: 17 },
  closeBtn: { padding: 4 },
  closeBtnTxt: { fontSize: 18, fontWeight: '800', color: '#64748B' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },

  linkBox: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  linkLabel: { fontSize: 11.5, fontWeight: '800', color: '#1D4ED8', marginBottom: 3 },
  linkValue: { fontSize: 12, color: '#1E3A8A', fontWeight: '600' },

  fieldLabel: { fontSize: 12, fontWeight: '700', color: '#334155', marginBottom: 5 },
  resetLinkTxt: { fontSize: 11.5, fontWeight: '700', color: '#2563EB' },
  textArea: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 11,
    minHeight: 190,
    fontSize: 13,
    lineHeight: 20,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
    textAlignVertical: 'top',
    marginBottom: 10,
  },
  copiedBanner: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    borderRadius: 9,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 10,
  },
  copiedBannerTxt: { fontSize: 12, fontWeight: '700', color: '#047857', textAlign: 'center' },

  btnCol: { gap: 8, marginTop: 4 },
  btnRow: { flexDirection: 'row', gap: 8 },
  primaryBtn: {
    backgroundColor: '#2563EB',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryBtnTxt: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  secondaryBtn: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  secondaryBtnTxt: { color: '#1D4ED8', fontSize: 12.5, fontWeight: '800' },
  cancelBtn: {
    backgroundColor: '#E2E8F0',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  cancelBtnTxt: { color: '#334155', fontSize: 13.5, fontWeight: '700' },

  prefBar: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 11,
    padding: 10,
    marginBottom: 10,
  },
  prefSummaryTxt: { fontSize: 12.5, fontWeight: '700', color: '#334155' },
  prefToggleTxt: { fontSize: 11.5, fontWeight: '700', color: '#2563EB' },
  modeRow: { flexDirection: 'row', gap: 6 },
  modeBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
  },
  modeBtnOn: { backgroundColor: '#1D4ED8', borderColor: '#1D4ED8' },
  modeBtnTxt: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  clubChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  clubChipOn: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  clubChipTxt: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  clubInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
  },

  listCountTxt: { fontSize: 12, fontWeight: '700', color: '#475569' },
  markReadBtn: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  markReadTxt: { fontSize: 11.5, fontWeight: '700', color: '#047857' },

  emptyBox: { paddingVertical: 28, alignItems: 'center', paddingHorizontal: 14 },
  emptyTitle: { fontSize: 14, fontWeight: '800', color: '#334155', marginBottom: 4 },
  emptyDesc: { fontSize: 12, color: '#64748B', textAlign: 'center', lineHeight: 18 },

  noticeCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 9,
  },
  noticeCardUnread: {
    backgroundColor: '#FFFDF5',
    borderColor: '#F59E0B',
    borderWidth: 1.5,
  },
  noticeTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  newBadge: { backgroundColor: '#DC2626', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  newBadgeTxt: { color: '#FFFFFF', fontSize: 10, fontWeight: '900' },
  scopeBadge: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  scopeBadgeTxt: { color: '#1D4ED8', fontSize: 10.5, fontWeight: '700' },
  regStateBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  regOpenBg: { backgroundColor: '#ECFDF5' },
  regClosedBg: { backgroundColor: '#FEF2F2' },
  regStateTxt: { fontSize: 10.5, fontWeight: '800' },
  noticeTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginBottom: 4 },
  noticeMeta: { fontSize: 12, color: '#475569', fontWeight: '600', marginBottom: 6 },
  noticeCustomMsg: { fontSize: 12, color: '#0F766E', fontWeight: '600', marginBottom: 8 },
  noticeActionRow: { flexDirection: 'row', gap: 6, marginTop: 2 },
  goRegBtn: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  goRegBtnTxt: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  goInfoBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  goInfoBtnTxt: { color: '#334155', fontSize: 12, fontWeight: '700' },
});
