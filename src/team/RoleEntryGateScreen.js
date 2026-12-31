// src/team/RoleEntryGateScreen.js
// v15.0 최초 접속 객관식 역할 선택 가이드 화면
// - 운영자·진행자 / 경기 참가자 / 경기 관람자 3가지 선택 후 역할별 맞춤 메뉴로 즉시 이동

import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { getRegistrationCloseState } from '../../appUtils';

export default function RoleEntryGateScreen({
  tournaments = [],
  onOpenStaffLogin,       // () => void
  onOpenStaffApply,       // () => void
  onOpenPlayerLogin,      // () => void
  onGoToLobby,            // () => void
  onOpenMemberReg,        // () => void
  onSelectTournamentTab,  // (tournamentId, tab) => void
  onOpenManual,           // () => void
}) {
  const [selectedRole, setSelectedRole] = useState(null); // null | 'staff' | 'participant' | 'spectator'
  const [pickerMode, setPickerMode] = useState(null); // null | 'participant_reg' | 'spectator_play' | 'spectator_reg'

  const openTournaments = useMemo(
    () => (tournaments || []).filter((t) => t && !t.isClosed),
    [tournaments]
  );

  const handleBack = () => {
    if (pickerMode) {
      setPickerMode(null);
      return;
    }
    setSelectedRole(null);
  };

  const renderTournamentPicker = (targetTab, title, emptyHint) => {
    const isRegTarget = targetTab === 'registration';
    return (
      <View style={styles.stepWrap}>
        <TouchableOpacity style={styles.backPill} onPress={handleBack}>
          <Text style={styles.backPillTxt}>← 이전</Text>
        </TouchableOpacity>

        <Text style={styles.stepTitle}>{title}</Text>
        <Text style={styles.stepSub}>
          {isRegTarget
            ? '참가 신청할 대회를 선택해 주세요. (신청 마감된 대회는 접근이 제한됩니다)'
            : '관람하실 대회를 선택하면 바로 실시간 대회보기 화면으로 이동합니다.'}
        </Text>

        {openTournaments.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>현재 진행 중인 대회가 없습니다</Text>
            <Text style={styles.emptyDesc}>{emptyHint}</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
              {isRegTarget && onOpenMemberReg && (
                <TouchableOpacity style={styles.primaryMiniBtn} onPress={onOpenMemberReg}>
                  <Text style={styles.primaryMiniTxt}>✍️ 사전 회원(선수) 등록</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.secondaryMiniBtn} onPress={onGoToLobby}>
                <Text style={styles.secondaryMiniTxt}>전체 대회 목록 보기 →</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={{ gap: 10, marginTop: 4 }}>
            {openTournaments.map((item) => {
              const d = item.details || {};
              const cs = getRegistrationCloseState(item);
              const blocked = isRegTarget && cs.isRegClosed;
              return (
                <TouchableOpacity
                  key={item.id}
                  disabled={blocked}
                  activeOpacity={0.82}
                  style={[styles.tourneyCard, blocked && styles.tourneyCardBlocked]}
                  onPress={() => onSelectTournamentTab?.(item.id, targetTab)}
                >
                  <View style={styles.tourneyTopRow}>
                    <Text style={[styles.tourneyName, blocked && { color: '#94A3B8' }]} numberOfLines={2}>
                      {item.name}
                    </Text>
                    <View
                      style={[
                        styles.stateBadge,
                        blocked ? styles.stateClosedBg : styles.stateOpenBg,
                      ]}
                    >
                      <Text
                        style={[
                          styles.stateBadgeTxt,
                          { color: blocked ? '#DC2626' : '#047857' },
                        ]}
                      >
                        {blocked ? '🔒 신청 마감' : isRegTarget ? '● 신청 가능' : '● 진행 중'}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.tourneyMeta}>
                    📅 {d.eventDate || item.date || '일정 미정'}
                    {d.venue ? `   ·   📍 ${d.venue}` : ''}
                  </Text>
                  {!blocked && (
                    <Text style={styles.tourneyCta}>
                      {isRegTarget ? '✍️ 이 대회 참가 신청하기 →' : '🏓 바로 대회보기 이동 →'}
                    </Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.scrollBody} showsVerticalScrollIndicator={false}>
        <View style={styles.brandHeader}>
          <View style={styles.logoCircle}>
            <Text style={{ fontSize: 30 }}>🏓</Text>
          </View>
          <Text style={styles.brandKicker}>TT-MANAGER</Text>
          <Text style={styles.brandTitle}>탁구 대회 실시간 운영 관리</Text>
          <Text style={styles.brandSub}>
            방문하신 목적을 선택하시면 필요한 화면으로 바로 안내해 드립니다.
          </Text>
        </View>

        {!selectedRole && (
          <View style={styles.stepWrap}>
            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.roleCard, styles.roleCardParticipant]}
              onPress={() => setSelectedRole('participant')}
            >
              <View style={[styles.roleIconBox, { backgroundColor: '#DCFCE7' }]}>
                <Text style={{ fontSize: 24 }}>🎯</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleTitle}>경기 참가자이신가요?</Text>
                <Text style={styles.roleDesc}>
                  참가자 로그인(내 경기 확인 · 직접 점수 입력), 경기 참가 신청, 회원 사전 등록, 대회 바로가기
                </Text>
              </View>
              <Text style={styles.roleArrow}>→</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.roleCard, styles.roleCardSpectator]}
              onPress={() => setSelectedRole('spectator')}
            >
              <View style={[styles.roleIconBox, { backgroundColor: '#DBEAFE' }]}>
                <Text style={{ fontSize: 24 }}>👀</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleTitle}>경기 관람자이신가요?</Text>
                <Text style={styles.roleDesc}>
                  대회 선택 후 바로 실시간 대회보기 화면 이동, 경기 참가 신청, 회원 사전 등록
                </Text>
              </View>
              <Text style={styles.roleArrow}>→</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.roleCard, styles.roleCardStaff]}
              onPress={() => setSelectedRole('staff')}
            >
              <View style={[styles.roleIconBox, { backgroundColor: '#FEF3C7' }]}>
                <Text style={{ fontSize: 24 }}>🛡️</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleTitle}>운영자 · 진행자이신가요?</Text>
                <Text style={styles.roleDesc}>
                  대회 개설, 참가 승인, 조·팀 편성, 경기 점수 관리 (로그인 / 회원가입)
                </Text>
              </View>
              <Text style={styles.roleArrow}>→</Text>
            </TouchableOpacity>

            <View style={styles.footerRow}>
              <TouchableOpacity style={styles.footerLinkBtn} onPress={onGoToLobby}>
                <Text style={styles.footerLinkTxt}>📋 전체 대회 목록 바로 보기</Text>
              </TouchableOpacity>
              {onOpenManual && (
                <TouchableOpacity style={styles.footerLinkBtn} onPress={onOpenManual}>
                  <Text style={styles.footerLinkTxt}>📖 앱 사용 설명서</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        {selectedRole === 'staff' && !pickerMode && (
          <View style={styles.stepWrap}>
            <TouchableOpacity style={styles.backPill} onPress={handleBack}>
              <Text style={styles.backPillTxt}>← 이전</Text>
            </TouchableOpacity>

            <Text style={styles.stepTitle}>🛡️ 운영자 · 진행자 메뉴</Text>
            <Text style={styles.stepSub}>
              기존 계정이 있으시면 로그인을, 처음이시면 회원가입(권한 신청)을 선택해 주세요.
            </Text>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, styles.actionCardNavy]}
              onPress={onOpenStaffLogin}
            >
              <Text style={[styles.actionTitle, { color: '#FFFFFF' }]}>🔐 운영자 · 진행자 로그인</Text>
              <Text style={[styles.actionDesc, { color: '#CBD5E1' }]}>
                승인된 이메일과 비밀번호로 로그인하여 대회를 개설·운영하거나 점수를 입력합니다.
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, styles.actionCardWhite]}
              onPress={onOpenStaffApply}
            >
              <Text style={styles.actionTitle}>📝 운영자 · 진행자 회원가입 (권한 신청)</Text>
              <Text style={styles.actionDesc}>
                신규 운영자 또는 진행자 계정을 신청합니다. 최고 관리자 승인 후 활성화됩니다.
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {selectedRole === 'participant' && !pickerMode && (
          <View style={styles.stepWrap}>
            <TouchableOpacity style={styles.backPill} onPress={handleBack}>
              <Text style={styles.backPillTxt}>← 이전</Text>
            </TouchableOpacity>

            <Text style={styles.stepTitle}>🎯 경기 참가자 메뉴</Text>
            <Text style={styles.stepSub}>
              복잡한 전체 메뉴를 알 필요 없이 원하는 항목을 선택해 바로 이동하세요.
            </Text>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, styles.actionCardGreen]}
              onPress={onOpenPlayerLogin}
            >
              <View style={styles.badgeTagGreen}>
                <Text style={styles.badgeTagGreenTxt}>추천 · 로그인 즉시 내 경기 홈 이동</Text>
              </View>
              <Text style={[styles.actionTitle, { color: '#064E3B' }]}>🎯 경기 참가자 로그인 (4자리 PIN)</Text>
              <Text style={[styles.actionDesc, { color: '#065F46' }]}>
                • 로그인하면 바로 [내 경기 홈]에서 본인 참가 경기를 확인하고 직접 점수 입력이 가능합니다.{'\n'}
                • 아직 참가 경기가 없어도 참가 신청·신청 조회·참가 경기(대회보기)로 바로 안내해 드립니다.
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, styles.actionCardBlue]}
              onPress={() => setPickerMode('participant_reg')}
            >
              <Text style={[styles.actionTitle, { color: '#1E3A8A' }]}>✍️ 경기 참가 신청</Text>
              <Text style={[styles.actionDesc, { color: '#1E40AF' }]}>
                대회를 선택해 본인 정보 입력 → 개인전·단체전 선택 순으로 간편 신청합니다.
              </Text>
            </TouchableOpacity>

            {onOpenMemberReg && (
              <TouchableOpacity
                activeOpacity={0.85}
                style={[styles.actionCard, styles.actionCardTeal]}
                onPress={onOpenMemberReg}
              >
                <Text style={[styles.actionTitle, { color: '#115E59' }]}>
                  🪪 회원(선수) 사전 등록 신청
                </Text>
                <Text style={[styles.actionDesc, { color: '#0F766E' }]}>
                  공용 선수 DB에 내 이름·동호회·부수·PIN을 미리 등록해 두면 모든 대회 신청과 참가자 로그인을 바로 이용할 수 있습니다.
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, styles.actionCardWhite]}
              onPress={onGoToLobby}
            >
              <Text style={styles.actionTitle}>🏓 대회로 바로가기 (전체 대회 목록)</Text>
              <Text style={styles.actionDesc}>
                개설된 전체 대회 목록과 새 대회 알림함, 종료된 대회 결과를 확인합니다.
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {selectedRole === 'spectator' && !pickerMode && (
          <View style={styles.stepWrap}>
            <TouchableOpacity style={styles.backPill} onPress={handleBack}>
              <Text style={styles.backPillTxt}>← 이전</Text>
            </TouchableOpacity>

            <Text style={styles.stepTitle}>👀 경기 관람자 메뉴</Text>
            <Text style={styles.stepSub}>
              별도 로그인 없이 대회를 선택해 실시간 경기와 대진표를 바로 확인하실 수 있습니다.
            </Text>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, styles.actionCardBlue]}
              onPress={() => setPickerMode('spectator_play')}
            >
              <Text style={[styles.actionTitle, { color: '#1E3A8A' }]}>🏓 대회 선택 · 바로 대회보기</Text>
              <Text style={[styles.actionDesc, { color: '#1E40AF' }]}>
                진행 중인 대회를 선택하면 곧바로 실시간 예선 리그·본선 토너먼트 화면으로 이동합니다.
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, styles.actionCardWhite]}
              onPress={() => setPickerMode('spectator_reg')}
            >
              <Text style={styles.actionTitle}>✍️ 경기 참가 신청</Text>
              <Text style={styles.actionDesc}>
                접수 중인 대회를 선택해 개인전 또는 단체전 참가 신청을 진행합니다.
              </Text>
            </TouchableOpacity>

            {onOpenMemberReg && (
              <TouchableOpacity
                activeOpacity={0.85}
                style={[styles.actionCard, styles.actionCardTeal]}
                onPress={onOpenMemberReg}
              >
                <Text style={[styles.actionTitle, { color: '#115E59' }]}>
                  🪪 회원(선수) 사전 등록 신청
                </Text>
                <Text style={[styles.actionDesc, { color: '#0F766E' }]}>
                  대회 참가 예정이시라면 공용 선수 DB에 미리 회원 등록을 신청해 두실 수 있습니다. (승인 후 PIN 로그인·간편 신청 가능)
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {pickerMode === 'participant_reg' &&
          renderTournamentPicker(
            'registration',
            '✍️ 참가 신청할 대회 선택',
            '새 대회가 개설되기 전이라면 공용 선수 DB 사전 회원 등록을 먼저 해 두실 수 있습니다.'
          )}
        {pickerMode === 'spectator_reg' &&
          renderTournamentPicker(
            'registration',
            '✍️ 참가 신청할 대회 선택',
            '현재 접수 중인 대회가 없습니다. 전체 대회 목록에서 종료된 대회 결과를 보실 수 있습니다.'
          )}
        {pickerMode === 'spectator_play' &&
          renderTournamentPicker(
            'play',
            '🏓 바로 대회보기 — 대회 선택',
            '현재 진행 중인 대회가 없습니다. 전체 대회 목록에서 과거 대회 결과를 확인하실 수 있습니다.'
          )}

        <View style={styles.copyright}>
          <Text style={styles.copyrightTxt}>© 2026 TT-Manager · Designed by Buyeo Goodtrae TT Club</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F1F5F9' },
  scrollBody: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingVertical: 28,
    justifyContent: 'center',
  },
  brandHeader: { alignItems: 'center', marginBottom: 24 },
  logoCircle: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 5,
  },
  brandKicker: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F766E',
    letterSpacing: 1.2,
    marginBottom: 3,
  },
  brandTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  brandSub: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  stepWrap: { gap: 12 },
  backPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    marginBottom: 4,
  },
  backPillTxt: { fontSize: 13, fontWeight: '800', color: '#334155' },
  stepTitle: { fontSize: 19, fontWeight: '900', color: '#0F172A' },
  stepSub: { fontSize: 13, color: '#64748B', lineHeight: 19, marginBottom: 4 },
  roleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 2,
  },
  roleCardParticipant: { borderColor: '#86EFAC' },
  roleCardSpectator: { borderColor: '#93C5FD' },
  roleCardStaff: { borderColor: '#FCD34D' },
  roleIconBox: {
    width: 50,
    height: 50,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleTitle: { fontSize: 16.5, fontWeight: '800', color: '#0F172A', marginBottom: 4 },
  roleDesc: { fontSize: 12.5, color: '#475569', lineHeight: 18 },
  roleArrow: { fontSize: 20, fontWeight: '800', color: '#94A3B8' },
  actionCard: {
    borderRadius: 16,
    padding: 18,
    borderWidth: 1.5,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 2,
  },
  actionCardNavy: { backgroundColor: '#0F172A', borderColor: '#0F172A' },
  actionCardGreen: { backgroundColor: '#ECFDF5', borderColor: '#34D399' },
  actionCardBlue: { backgroundColor: '#EFF6FF', borderColor: '#60A5FA' },
  actionCardTeal: { backgroundColor: '#F0FDFA', borderColor: '#5EEAD4' },
  actionCardWhite: { backgroundColor: '#FFFFFF', borderColor: '#CBD5E1' },
  badgeTagGreen: {
    alignSelf: 'flex-start',
    backgroundColor: '#059669',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    marginBottom: 8,
  },
  badgeTagGreenTxt: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  actionTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginBottom: 5 },
  actionDesc: { fontSize: 12.5, color: '#475569', lineHeight: 19 },
  tourneyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 15,
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
  },
  tourneyCardBlocked: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    opacity: 0.65,
  },
  tourneyTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  tourneyName: { flex: 1, fontSize: 15.5, fontWeight: '800', color: '#0F172A' },
  stateBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  stateOpenBg: { backgroundColor: '#ECFDF5' },
  stateClosedBg: { backgroundColor: '#FEF2F2' },
  stateBadgeTxt: { fontSize: 11, fontWeight: '800' },
  tourneyMeta: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  tourneyCta: { fontSize: 13, fontWeight: '800', color: '#2563EB', marginTop: 8 },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: '#334155', marginBottom: 6 },
  emptyDesc: { fontSize: 12.5, color: '#64748B', textAlign: 'center', lineHeight: 19 },
  primaryMiniBtn: { backgroundColor: '#2563EB', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 9 },
  primaryMiniTxt: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  secondaryMiniBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
  },
  secondaryMiniTxt: { color: '#334155', fontSize: 12.5, fontWeight: '700' },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    marginTop: 14,
  },
  footerLinkBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
  footerLinkTxt: { fontSize: 12.5, fontWeight: '700', color: '#475569' },
  copyright: { marginTop: 28, alignItems: 'center' },
  copyrightTxt: { fontSize: 11, color: '#94A3B8', textAlign: 'center' },
});
