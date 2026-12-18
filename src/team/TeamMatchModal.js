// src/team/TeamMatchModal.js
import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Platform,
  StyleSheet,
} from 'react-native';
import { evaluateTeamMatch, TEAM_MATCH_FORMATS } from './teamDivisionUtils';
import { getMatchLockStatus, DEFAULT_AUTO_LOCK_MINUTES } from './teamLockUtils';

const QUICK_SCORES = [
  [3, 0],
  [3, 1],
  [3, 2],
  [2, 3],
  [1, 3],
  [0, 3],
];

// 체육관 통신 음영 대비 로컬 임시저장(웹 localStorage, 실패 시 메모리 안전 폴백)
const draftMemoryStore = {};
const saveLocalDraft = (key, data) => {
  draftMemoryStore[key] = data;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(`tt_draft_${key}`, JSON.stringify(data));
    } catch (_) {}
  }
};
const loadLocalDraft = (key) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(`tt_draft_${key}`);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
  }
  return draftMemoryStore[key] || null;
};
const clearLocalDraft = (key) => {
  delete draftMemoryStore[key];
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(`tt_draft_${key}`);
    } catch (_) {}
  }
};

export default function TeamMatchModal({
  visible,
  match,
  teamAMembers = [],
  teamBMembers = [],
  stopOnDecided = true,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  readOnly = false,
  permissionReason = '',
  editorScope = null,
  onToggleManualLock = null, // 운영자 전용: (action: 'lock' | 'unlock') => Promise<void>
  onPrintOrder = null,
  onClose,
  onSave, // async (draft) => void
}) {
  const [draft, setDraft] = useState(match);
  const [nowMs, setNowMs] = useState(Date.now());
  const [isSaving, setIsSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState(null); // { type: 'ok'|'err', text }
  const [hasUnsavedLocalDraft, setHasUnsavedLocalDraft] = useState(false);

  // 모달이 열릴 때 서버 매치 로드 + 미전송 로컬 임시저장 복구 감지
  useEffect(() => {
    if (!visible || !match) return;
    const cached = loadLocalDraft(match.matchId);
    if (cached) {
      setDraft(cached);
      setHasUnsavedLocalDraft(true);
    } else {
      setDraft(match);
      setHasUnsavedLocalDraft(false);
    }
    setNowMs(Date.now());
    setSaveFeedback(null);
  }, [visible, match]);

  // 10초 간격 실시간 타이머 갱신 (⏳ 4분 후 잠금 -> 🔒 자동 잠금 자동 전환)
  useEffect(() => {
    if (!visible) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 10000);
    return () => clearInterval(timer);
  }, [visible]);

  const lockStatus = useMemo(
    () => getMatchLockStatus(match || draft, autoLockMinutes, nowMs),
    [match, draft, autoLockMinutes, nowMs]
  );

  // 화면 머무는 중 5분 만료 시 참가자 입력칸 즉시 비활성화
  const effectiveReadOnly =
    readOnly || (!editorScope?.canBypassLock && lockStatus.isLocked);

  if (!draft) return null;

  const formatMeta = TEAM_MATCH_FORMATS[draft.formatId] || TEAM_MATCH_FORMATS.BO3_SDS;

  const handleSetSubScore = (order, scoreA, scoreB) => {
    if (effectiveReadOnly || isSaving) return;
    const nextSubs = (draft.subMatches || []).map((sub) =>
      sub.order === order ? { ...sub, setScoreA: scoreA, setScoreB: scoreB } : sub
    );
    const evaluated = evaluateTeamMatch({ ...draft, subMatches: nextSubs }, stopOnDecided);
    setDraft(evaluated);
    saveLocalDraft(draft.matchId, evaluated);
  };

  const togglePlayer = (order, side, playerName) => {
    if (effectiveReadOnly || isSaving) return;
    const key = side === 'A' ? 'playersA' : 'playersB';
    const nextSubs = (draft.subMatches || []).map((sub) => {
      if (sub.order !== order) return sub;
      const limit = sub.type === 'doubles' ? 2 : 1;
      const current = sub[key] || [];
      const exists = current.includes(playerName);
      let updated;
      if (exists) {
        updated = current.filter((n) => n !== playerName);
      } else {
        updated = current.length >= limit ? [...current.slice(1), playerName] : [...current, playerName];
      }
      return { ...sub, [key]: updated };
    });
    const nextDraft = { ...draft, subMatches: nextSubs };
    setDraft(nextDraft);
    saveLocalDraft(draft.matchId, nextDraft);
  };

  // 중복 클릭 차단 + 저장 완료/통신 지연 명확 피드백
  const handlePressSave = async () => {
    if (effectiveReadOnly || isSaving) return;
    setIsSaving(true);
    setSaveFeedback(null);
    try {
      await onSave(draft);
      clearLocalDraft(draft.matchId);
      setHasUnsavedLocalDraft(false);
      setSaveFeedback({ type: 'ok', text: '저장 완료 ✓' });
      setTimeout(() => {
        setIsSaving(false);
        onClose();
      }, 450);
    } catch (err) {
      // 통신 지연/오프라인 실패 시 로컬 임시저장 보존 -> 입력값 유실 제로
      saveLocalDraft(draft.matchId, draft);
      setHasUnsavedLocalDraft(true);
      setSaveFeedback({
        type: 'err',
        text: err?.message || '통신이 불안정합니다. 입력값이 기기에 임시 보관되었으니 잠시 후 다시 눌러주세요.',
      });
      setIsSaving(false);
    }
  };

  const handleAdminLockToggle = async (action) => {
    if (!onToggleManualLock || isSaving) return;
    setIsSaving(true);
    setSaveFeedback(null);
    try {
      await onToggleManualLock(action);
      setSaveFeedback({
        type: 'ok',
        text: action === 'lock' ? '🔒 운영자 즉시 잠금 완료' : '🔓 잠금 해제됨 (참가자 재수정 가능)',
      });
    } catch (err) {
      setSaveFeedback({ type: 'err', text: err?.message || '잠금 상태 변경 실패' });
    } finally {
      setIsSaving(false);
    }
  };

  const lockBannerStyle =
    lockStatus.isLocked
      ? styles.lockBannerLocked
      : lockStatus.mode === 'manual_unlocked'
      ? styles.lockBannerUnlocked
      : styles.lockBannerCountdown;

  const saveButtonLabel =
    editorScope?.role === 'admin' ? '결과 저장 (운영자)' : '점수 저장';

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.banner}>
            <Text style={styles.formatLabel}>{formatMeta.label}</Text>
            <View style={styles.scoreHeader}>
              <Text style={styles.teamName} numberOfLines={1}>{draft.teamAName}</Text>
              <Text style={styles.bigScore}>
                {draft.teamScoreA} : {draft.teamScoreB}
              </Text>
              <Text style={styles.teamName} numberOfLines={1}>{draft.teamBName}</Text>
            </View>
            {draft.winnerTeamId && (
              <Text style={styles.winnerTag}>
                승리 확정: {draft.winnerTeamId === draft.teamAId ? draft.teamAName : draft.teamBName}
              </Text>
            )}
          </View>

          <View style={styles.metaBar}>
            {/* v9-1: 실시간 잠금 상태 배너 (10초 간격 자동 갱신) */}
            {lockStatus.badgeText !== '' && (
              <View style={[styles.lockBanner, lockBannerStyle]}>
                <Text style={styles.lockBannerText}>
                  {lockStatus.badgeText}
                  {editorScope?.canBypassLock && lockStatus.isLocked
                    ? ' (운영자·진행자는 수정 가능)'
                    : ''}
                </Text>
              </View>
            )}

            {effectiveReadOnly && (
              <View style={styles.readOnlyBox}>
                <Text style={styles.readOnlyText}>
                  조회 전용: {lockStatus.isLocked && !readOnly
                    ? `자동 잠금 시간(${autoLockMinutes}분)이 경과하여 수정이 잠겼습니다.`
                    : permissionReason || '점수 수정 권한이 없습니다.'}
                </Text>
              </View>
            )}

            {hasUnsavedLocalDraft && (
              <View style={styles.draftNoticeBox}>
                <Text style={styles.draftNoticeText}>
                  기기에 임시 보관된 미전송 입력값이 복구되었습니다. 통신 확인 후 저장해 주세요.
                </Text>
              </View>
            )}

            {saveFeedback && (
              <View
                style={[
                  styles.feedbackBox,
                  saveFeedback.type === 'ok' ? styles.feedbackOk : styles.feedbackErr,
                ]}
              >
                <Text
                  style={[
                    styles.feedbackText,
                    saveFeedback.type === 'ok' ? styles.feedbackOkText : styles.feedbackErrText,
                  ]}
                >
                  {saveFeedback.text}
                </Text>
              </View>
            )}

            {draft.lastEditedBy && (
              <Text style={styles.auditText}>
                최근 입력: {draft.lastEditedBy.name} (
                {draft.lastEditedBy.role === 'admin'
                  ? '운영자'
                  : draft.lastEditedBy.role === 'staff'
                  ? '진행자'
                  : 'PIN 셀프 입력'}
                )
              </Text>
            )}
          </View>

          <ScrollView style={styles.body}>
            {(draft.subMatches || []).map((sub) => (
              <View
                key={sub.order}
                style={[styles.subCard, sub.isSkipped && styles.subCardSkipped]}
              >
                <View style={styles.subHeader}>
                  <Text style={styles.subTitle}>
                    {sub.order}경기 ({sub.type === 'doubles' ? '복식' : '단식'})
                  </Text>
                  <Text style={styles.subScoreText}>
                    {sub.isSkipped ? '승부 확정(미진행)' : `${sub.setScoreA} : ${sub.setScoreB}`}
                  </Text>
                </View>

                {!sub.isSkipped && (
                  <>
                    {(teamAMembers.length > 0 || teamBMembers.length > 0) && (
                      <View style={styles.orderRow}>
                        <View style={styles.orderCol}>
                          {teamAMembers.map((m) => {
                            const active = (sub.playersA || []).includes(m.name);
                            return (
                              <TouchableOpacity
                                key={m.name}
                                disabled={effectiveReadOnly || isSaving}
                                style={[styles.playerChip, active && styles.playerChipActive]}
                                onPress={() => togglePlayer(sub.order, 'A', m.name)}
                              >
                                <Text style={[styles.playerText, active && styles.playerTextActive]}>
                                  {m.name}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                        <View style={styles.orderCol}>
                          {teamBMembers.map((m) => {
                            const active = (sub.playersB || []).includes(m.name);
                            return (
                              <TouchableOpacity
                                key={m.name}
                                disabled={effectiveReadOnly || isSaving}
                                style={[styles.playerChip, active && styles.playerChipActiveB]}
                                onPress={() => togglePlayer(sub.order, 'B', m.name)}
                              >
                                <Text style={[styles.playerText, active && styles.playerTextActive]}>
                                  {m.name}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                    )}

                    <View style={styles.quickRow}>
                      {QUICK_SCORES.map(([sA, sB]) => {
                        const isPicked = sub.setScoreA === sA && sub.setScoreB === sB;
                        return (
                          <TouchableOpacity
                            key={`${sA}-${sB}`}
                            disabled={effectiveReadOnly || isSaving}
                            style={[
                              styles.quickBtn,
                              isPicked && styles.quickBtnActive,
                              effectiveReadOnly && { opacity: 0.55 },
                            ]}
                            onPress={() => handleSetSubScore(sub.order, sA, sB)}
                          >
                            <Text style={[styles.quickBtnText, isPicked && styles.quickBtnTextActive]}>
                              {sA}:{sB}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                )}
              </View>
            ))}
          </ScrollView>

          {/* v9-1: 운영자 전용 하단 수동 잠금 / 잠금 해제 제어 바 */}
          {editorScope?.canManageExceptions && onToggleManualLock && (
            <View style={styles.adminLockBar}>
              {lockStatus.isLocked ? (
                <TouchableOpacity
                  disabled={isSaving}
                  style={styles.unlockAdminBtn}
                  onPress={() => handleAdminLockToggle('unlock')}
                >
                  <Text style={styles.unlockAdminText}>🔓 참가자 수정 잠금 해제</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  disabled={isSaving}
                  style={styles.lockAdminBtn}
                  onPress={() => handleAdminLockToggle('lock')}
                >
                  <Text style={styles.lockAdminText}>🔒 운영자 확인 · 즉시 잠금</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          <View style={styles.footer}>
            {onPrintOrder && (
              <TouchableOpacity
                disabled={isSaving}
                style={styles.printBtn}
                onPress={() => onPrintOrder(draft)}
              >
                <Text style={styles.printText}>오더지 인쇄</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity disabled={isSaving} style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelText}>{effectiveReadOnly ? '닫기' : '취소'}</Text>
            </TouchableOpacity>
            {!effectiveReadOnly && (
              <TouchableOpacity
                disabled={isSaving}
                style={[styles.saveBtn, isSaving && { opacity: 0.7 }]}
                onPress={handlePressSave}
              >
                {isSaving ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <ActivityIndicator size="small" color="#FFF" />
                    <Text style={styles.saveText}>저장 중...</Text>
                  </View>
                ) : (
                  <Text style={styles.saveText}>{saveButtonLabel}</Text>
                )}
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '92%' },
  banner: { backgroundColor: '#1E3A8A', padding: 14, borderTopLeftRadius: 16, borderTopRightRadius: 16, alignItems: 'center' },
  formatLabel: { color: '#BFDBFE', fontSize: 12, fontWeight: '600' },
  scoreHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%', marginTop: 6 },
  teamName: { flex: 1, color: '#FFF', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  bigScore: { color: '#FDE047', fontSize: 24, fontWeight: '800', marginHorizontal: 10 },
  winnerTag: { marginTop: 6, backgroundColor: '#22C55E', color: '#FFF', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, fontSize: 12, fontWeight: '700' },

  metaBar: { paddingHorizontal: 14, paddingTop: 8 },
  lockBanner: { paddingVertical: 7, paddingHorizontal: 10, borderRadius: 8, marginBottom: 6, alignItems: 'center' },
  lockBannerLocked: { backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#FCA5A5' },
  lockBannerUnlocked: { backgroundColor: '#DCFCE7', borderWidth: 1, borderColor: '#86EFAC' },
  lockBannerCountdown: { backgroundColor: '#FEF3C7', borderWidth: 1, borderColor: '#FCD34D' },
  lockBannerText: { fontSize: 12.5, fontWeight: '800', color: '#1E293B' },

  readOnlyBox: { backgroundColor: '#F1F5F9', padding: 8, borderRadius: 8, marginBottom: 6 },
  readOnlyText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  draftNoticeBox: { backgroundColor: '#EFF6FF', padding: 8, borderRadius: 8, marginBottom: 6, borderWidth: 1, borderColor: '#93C5FD' },
  draftNoticeText: { fontSize: 11.5, color: '#1D4ED8', fontWeight: '600' },
  feedbackBox: { padding: 8, borderRadius: 8, marginBottom: 6 },
  feedbackOk: { backgroundColor: '#DCFCE7' },
  feedbackErr: { backgroundColor: '#FEE2E2' },
  feedbackText: { fontSize: 12, fontWeight: '700', textAlign: 'center' },
  feedbackOkText: { color: '#15803D' },
  feedbackErrText: { color: '#B91C1C' },
  auditText: { fontSize: 11, color: '#64748B', marginBottom: 4 },

  body: { padding: 14 },
  subCard: { backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, marginBottom: 10, borderWidth: 1, borderColor: '#E2E8F0' },
  subCardSkipped: { opacity: 0.5, backgroundColor: '#EDF2F7' },
  subHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  subTitle: { fontSize: 14, fontWeight: '700', color: '#1E293B' },
  subScoreText: { fontSize: 14, fontWeight: '700', color: '#2563EB' },
  orderRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginBottom: 8 },
  orderCol: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  playerChip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF' },
  playerChipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  playerChipActiveB: { backgroundColor: '#DC2626', borderColor: '#DC2626' },
  playerText: { fontSize: 11, color: '#334155' },
  playerTextActive: { color: '#FFF', fontWeight: '700' },
  quickRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  quickBtn: { flex: 1, paddingVertical: 8, borderRadius: 6, borderWidth: 1, borderColor: '#CBD5E0', alignItems: 'center', backgroundColor: '#FFF' },
  quickBtnActive: { backgroundColor: '#1D4ED8', borderColor: '#1D4ED8' },
  quickBtnText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  quickBtnTextActive: { color: '#FFF' },

  adminLockBar: { paddingHorizontal: 14, paddingTop: 8, paddingBottom: 4, borderTopWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' },
  lockAdminBtn: { backgroundColor: '#334155', paddingVertical: 10, borderRadius: 8, alignItems: 'center' },
  lockAdminText: { color: '#FFF', fontWeight: '700', fontSize: 13 },
  unlockAdminBtn: { backgroundColor: '#16A34A', paddingVertical: 10, borderRadius: 8, alignItems: 'center' },
  unlockAdminText: { color: '#FFF', fontWeight: '700', fontSize: 13 },

  footer: { flexDirection: 'row', padding: 14, gap: 8, borderTopWidth: 1, borderColor: '#E2E8F0' },
  printBtn: { paddingHorizontal: 12, paddingVertical: 12, borderRadius: 8, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', justifyContent: 'center' },
  printText: { fontWeight: '700', color: '#1D4ED8', fontSize: 12 },
  cancelBtn: { flex: 1, paddingVertical: 12, borderRadius: 8, backgroundColor: '#E2E8F0', alignItems: 'center' },
  cancelText: { fontWeight: '700', color: '#334155' },
  saveBtn: { flex: 1.8, paddingVertical: 12, borderRadius: 8, backgroundColor: '#1D4ED8', alignItems: 'center', justifyContent: 'center' },
  saveText: { fontWeight: '700', color: '#FFF' },
});
