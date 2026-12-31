// src/team/TeamMatchModal.js
// v11.1.1:
// - 고정 3:0~0:3 버튼 대신 직접 숫자 입력 + (- / +) 증감 버튼으로 교체 (3세트·5세트·7세트 등 모든 세트제 자유 입력)
// - localStorage 임시저장 키를 대회·부서·매치·양팀 ID 조합으로 격리하여 이전 팀(예: 해오름 3팀 vs 푸른A팀) 잔여 캐시 덮어쓰기 원천 차단

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Platform,
  StyleSheet,
} from 'react-native';
import { evaluateTeamMatch, TEAM_SCORING_MODES, resolveTeamFormatMeta } from './teamDivisionUtils';
import {
  getMatchLockStatus,
  getSubMatchLockStatus,
  hasSubMatchScore,
  DEFAULT_AUTO_LOCK_MINUTES,
} from './teamLockUtils';
import { getServerNowMs, confirmAction } from '../../appUtils';

// 체육관 통신 음영 대비 로컬 임시저장(대회·부서·양팀 ID까지 포함해 타 매치 오염 원천 차단)
const draftMemoryStore = {};

const buildDraftKey = (scopeKey, match) => {
  if (!match?.matchId) return '';
  return `${scopeKey || 'default'}__${match.matchId}__${match.teamAId || 'A'}__${match.teamBId || 'B'}`;
};

const saveLocalDraft = (key, data) => {
  if (!key) return;
  draftMemoryStore[key] = data;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(`tt_draft_${key}`, JSON.stringify(data));
    } catch (_) {}
  }
};

const loadLocalDraft = (key) => {
  if (!key) return null;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(`tt_draft_${key}`);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
  }
  return draftMemoryStore[key] || null;
};

const clearLocalDraft = (key, legacyMatchId = null) => {
  if (key) {
    delete draftMemoryStore[key];
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.removeItem(`tt_draft_${key}`);
      } catch (_) {}
    }
  }
  // 구버전(v10-1~v11.1) 단일 matchId 키(tt_draft_G1_M1 등) 잔여 캐시도 함께 정리
  if (legacyMatchId) {
    delete draftMemoryStore[legacyMatchId];
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.removeItem(`tt_draft_${legacyMatchId}`);
      } catch (_) {}
    }
  }
};

export default function TeamMatchModal({
  visible,
  match,
  draftScopeKey = '',
  teamAMembers = [],
  teamBMembers = [],
  stopOnDecided = true,
  autoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES,
  readOnly = false,
  permissionReason = '',
  isNextRoundStarted = false,
  editorScope = null,
  onToggleManualLock = null, // 운영자 전용: (action: 'lock' | 'unlock') => Promise<void>
  onPrintOrder = null,
  onClose,
  onSave, // async (draft) => void
}) {
  const [draft, setDraft] = useState(match);
  const [nowMs, setNowMs] = useState(() => getServerNowMs());
  const [isSaving, setIsSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState(null); // { type: 'ok'|'err', text }
  const [hasUnsavedLocalDraft, setHasUnsavedLocalDraft] = useState(false);
  const initializedKeyRef = useRef('');

  const storageKey = useMemo(
    () => buildDraftKey(draftScopeKey, match),
    [draftScopeKey, match?.matchId, match?.teamAId, match?.teamBId]
  );

  // 모달이 열리거나 대상 매치(storageKey)가 바뀔 때 1회만 초기화
  // (편집 도중 타 탁구대 onSnapshot 갱신이 들어와도 입력값·피드백을 방해하지 않음)
  useEffect(() => {
    if (!visible || !match) {
      initializedKeyRef.current = '';
      return;
    }
    if (initializedKeyRef.current === storageKey) {
      // 팀명만 최신 서버 기준으로 조용히 동기화
      setDraft((prev) =>
        prev
          ? { ...prev, teamAName: match.teamAName, teamBName: match.teamBName }
          : match
      );
      return;
    }
    initializedKeyRef.current = storageKey;

    // 구버전 비격리 키(tt_draft_G1_M1)가 남아 있으면 무조건 삭제
    clearLocalDraft(null, match.matchId);

    const cached = loadLocalDraft(storageKey);
    const isValidCached =
      cached &&
      cached.matchId === match.matchId &&
      cached.teamAId === match.teamAId &&
      cached.teamBId === match.teamBId &&
      cached.formatId === match.formatId;

    if (isValidCached) {
      setDraft({
        ...cached,
        teamAName: match.teamAName,
        teamBName: match.teamBName,
      });
      setHasUnsavedLocalDraft(true);
    } else {
      if (cached) clearLocalDraft(storageKey, match.matchId);
      setDraft(match);
      setHasUnsavedLocalDraft(false);
    }
    setNowMs(getServerNowMs());
    setSaveFeedback(null);
  }, [visible, storageKey]);

  // 10초 간격 실시간 타이머 갱신 (⏳ 4분 후 잠금 -> 🔒 자동 잠금 자동 전환)
  useEffect(() => {
    if (!visible) return undefined;
    const timer = setInterval(() => setNowMs(getServerNowMs()), 10000);
    return () => clearInterval(timer);
  }, [visible]);

  const lockStatus = useMemo(
    () => getMatchLockStatus(match || draft, autoLockMinutes, nowMs),
    [match, draft, autoLockMinutes, nowMs]
  );

  // 화면 머무는 중 5분 만료 또는 다음 라운드 진행 시 입력칸 즉시 비활성화
  const effectiveReadOnly =
    readOnly || isNextRoundStarted || (!editorScope?.canBypassLock && lockStatus.isLocked);

  if (!draft) return null;

  const formatMeta = resolveTeamFormatMeta(draft);
  const isPointsMode = formatMeta.scoringMode === TEAM_SCORING_MODES.POINTS;

  const isSubReadOnly = (order) => {
    if (effectiveReadOnly) return true;
    if (editorScope?.canBypassLock) return false;
    const serverSub = (match?.subMatches || draft?.subMatches || []).find((s) => s.order === order);
    const st = getSubMatchLockStatus(serverSub, autoLockMinutes, nowMs, match || draft);
    return st.isLocked;
  };

  const handleSetSubScore = (order, scoreA, scoreB) => {
    if (isSubReadOnly(order) || isSaving) return;
    const safeA = Math.max(0, Math.min(99, Number(scoreA) || 0));
    const safeB = Math.max(0, Math.min(99, Number(scoreB) || 0));
    const nextSubs = (draft.subMatches || []).map((sub) =>
      sub.order === order ? { ...sub, setScoreA: safeA, setScoreB: safeB } : sub
    );
    const evaluated = evaluateTeamMatch({ ...draft, subMatches: nextSubs }, stopOnDecided);
    setDraft(evaluated);
    saveLocalDraft(storageKey, evaluated);
  };

  const handleAdjustSubScore = (order, side, delta) => {
    if (isSubReadOnly(order) || isSaving) return;
    const target = (draft.subMatches || []).find((s) => s.order === order);
    if (!target) return;
    const curA = Number(target.setScoreA || 0);
    const curB = Number(target.setScoreB || 0);
    if (side === 'A') {
      handleSetSubScore(order, Math.max(0, curA + delta), curB);
    } else {
      handleSetSubScore(order, curA, Math.max(0, curB + delta));
    }
  };

  const handleChangeSubScoreInput = (order, side, rawText) => {
    if (isSubReadOnly(order) || isSaving) return;
    const cleaned = String(rawText || '').replace(/[^0-9]/g, '');
    const parsed = cleaned === '' ? 0 : Math.min(99, parseInt(cleaned, 10));
    const target = (draft.subMatches || []).find((s) => s.order === order);
    if (!target) return;
    if (side === 'A') {
      handleSetSubScore(order, parsed, Number(target.setScoreB || 0));
    } else {
      handleSetSubScore(order, Number(target.setScoreA || 0), parsed);
    }
  };

  const togglePlayer = (order, side, playerName) => {
    if (isSubReadOnly(order) || isSaving) return;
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
    saveLocalDraft(storageKey, nextDraft);
  };

  const handleDiscardLocalDraft = () => {
    clearLocalDraft(storageKey, match?.matchId);
    setDraft(match);
    setHasUnsavedLocalDraft(false);
    setSaveFeedback(null);
  };

  const executeSave = async ({
    targetSubOrder = null,
    lockSubOrder = null,
    lockEntireMatch = false,
    closeAfter = false,
    okLabel = '저장 완료 ✓',
  } = {}) => {
    if (effectiveReadOnly || isSaving) return;
    setIsSaving(true);
    setSaveFeedback(null);
    try {
      const committed = await onSave(draft, {
        targetSubOrder,
        lockSubOrder,
        lockEntireMatch,
        stopOnDecided,
      });
      clearLocalDraft(storageKey, draft.matchId);
      setHasUnsavedLocalDraft(false);
      if (committed) setDraft(committed);
      setNowMs(getServerNowMs());
      setSaveFeedback({ type: 'ok', text: okLabel });
      if (closeAfter) {
        setTimeout(() => {
          setIsSaving(false);
          onClose();
        }, 450);
      } else {
        setIsSaving(false);
      }
    } catch (err) {
      saveLocalDraft(storageKey, draft);
      setHasUnsavedLocalDraft(true);
      setSaveFeedback({
        type: 'err',
        text: err?.message || '통신이 불안정합니다. 입력값이 기기에 임시 보관되었으니 잠시 후 다시 눌러주세요.',
      });
      setIsSaving(false);
    }
  };

  const handleSaveSingleSub = (order) => {
    executeSave({
      targetSubOrder: order,
      closeAfter: false,
      okLabel: `✓ ${order}경기 점수가 저장되었습니다 (다른 경기도 계속 입력 가능)`,
    });
  };

  const handleLockSingleSub = (sub) => {
    if (!hasSubMatchScore(sub)) return;
    confirmAction(
      `🔒 ${sub.order}경기 점수 확정 잠금`,
      `점수를 잠금하면 이후에는 참가자가 점수를 수정할 수 없습니다.\n(수정이 필요할 경우 운영자에게 문의해야 합니다.)\n\n${sub.order}경기 점수 (${sub.setScoreA || 0} : ${sub.setScoreB || 0})를 저장하고 확정 잠금하시겠습니까?`,
      () => {
        executeSave({
          targetSubOrder: sub.order,
          lockSubOrder: sub.order,
          closeAfter: false,
          okLabel: `🔒 ${sub.order}경기 점수가 저장 및 확정 잠금되었습니다.`,
        });
      },
      '저장 후 잠금',
      '취소'
    );
  };

  const handlePressSave = () => {
    executeSave({
      closeAfter: false,
      okLabel: '✓ 점수가 저장되었습니다. 확인 후 [🔒 잠금]을 누르면 확정할 수 있습니다.',
    });
  };

  const handlePressSaveAndLockAll = () => {
    confirmAction(
      '🔒 입력된 경기 점수 일괄 잠금',
      '점수를 잠금하면 이후에는 참가자가 점수를 수정할 수 없습니다.\n(수정이 필요할 경우 운영자에게 문의해야 합니다.)\n\n현재 입력된 모든 경기 점수를 저장하고 확정 잠금하시겠습니까?',
      () => {
        executeSave({
          lockEntireMatch: true,
          closeAfter: true,
          okLabel: '🔒 모든 입력 점수가 저장 및 잠금되었습니다.',
        });
      },
      '저장 후 잠금',
      '취소'
    );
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
              <Text style={[styles.teamName, styles.teamNameLeft]} numberOfLines={1}>
                {draft.teamAName}
              </Text>
              <Text style={styles.bigScore}>
                {draft.teamScoreA} : {draft.teamScoreB}
              </Text>
              <Text style={[styles.teamName, styles.teamNameRight]} numberOfLines={1}>
                {draft.teamBName}
              </Text>
            </View>
            {draft.winnerTeamId ? (
              <Text style={styles.winnerTag}>
                승리 확정: {draft.winnerTeamId === draft.teamAId ? draft.teamAName : draft.teamBName}
                {draft.tieBrokenBySets ? ' (동점 · 세트 득실 우위)' : ''}
              </Text>
            ) : draft.isDraw ? (
              <Text style={styles.winnerTag}>🤝 무승부 확정 ({draft.teamScoreA} : {draft.teamScoreB})</Text>
            ) : null}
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
                  조회 전용: {isNextRoundStarted
                    ? '이미 다음 라운드 경기가 진행되어 이전 라운드 결과를 변경할 수 없습니다.'
                    : lockStatus.isLocked && !readOnly
                    ? `자동 잠금 시간(${autoLockMinutes}분)이 경과하여 수정이 잠겼습니다.`
                    : permissionReason || '점수 수정 권한이 없습니다.'}
                </Text>
              </View>
            )}

            {hasUnsavedLocalDraft && (
              <View style={styles.draftNoticeBox}>
                <Text style={[styles.draftNoticeText, { flex: 1 }]}>
                  기기에 임시 보관된 미전송 입력값이 복구되었습니다. 통신 확인 후 저장해 주세요.
                </Text>
                <TouchableOpacity style={styles.discardDraftBtn} onPress={handleDiscardLocalDraft}>
                  <Text style={styles.discardDraftTxt}>임시값 버리기</Text>
                </TouchableOpacity>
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

          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            {(draft.subMatches || []).map((sub) => {
              const sA = Number(sub.setScoreA || 0);
              const sB = Number(sub.setScoreB || 0);
              const aWon = sub.winner === 'A';
              const bWon = sub.winner === 'B';
              const serverSub = (match?.subMatches || []).find((ps) => ps.order === sub.order) || sub;
              const subLock = getSubMatchLockStatus(serverSub, autoLockMinutes, nowMs, match || draft);
              const subRO = effectiveReadOnly || (!editorScope?.canBypassLock && subLock.isLocked);
              return (
                <View
                  key={sub.order}
                  style={[
                    styles.subCard,
                    sub.isSkipped && styles.subCardSkipped,
                    subLock.isLocked && !sub.isSkipped && styles.subCardLocked,
                  ]}
                >
                  <View style={styles.subHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 1 }}>
                      <Text style={styles.subTitle}>
                        {sub.order}경기 ({sub.type === 'doubles' ? '복식' : '단식'}
                        {isPointsMode
                          ? ` · ${Number(sub.pointValue) || (sub.type === 'doubles' ? formatMeta.doublesPoints : formatMeta.singlesPoints)}점`
                          : ''}
                        )
                      </Text>
                      {!sub.isSkipped && Boolean(subLock.badgeText) && (
                        <View
                          style={[
                            styles.subLockPill,
                            subLock.isLocked
                              ? styles.subLockPillRed
                              : subLock.mode === 'manual_unlocked'
                              ? styles.subLockPillGreen
                              : styles.subLockPillAmber,
                          ]}
                        >
                          <Text
                            style={[
                              styles.subLockPillTxt,
                              subLock.isLocked
                                ? { color: '#DC2626' }
                                : subLock.mode === 'manual_unlocked'
                                ? { color: '#047857' }
                                : { color: '#B45309' },
                            ]}
                          >
                            {subLock.badgeText}
                          </Text>
                        </View>
                      )}
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={styles.subScoreText}>
                        {sub.isSkipped ? '승부 확정(미진행)' : `${sA} : ${sB}`}
                      </Text>
                      {!sub.isSkipped && !subRO && (sA > 0 || sB > 0) && (
                        <TouchableOpacity
                          style={styles.resetSubBtn}
                          onPress={() => handleSetSubScore(sub.order, 0, 0)}
                        >
                          <Text style={styles.resetSubTxt}>초기화</Text>
                        </TouchableOpacity>
                      )}
                    </View>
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
                                  disabled={subRO || isSaving}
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
                          <View style={[styles.orderCol, styles.orderColRight]}>
                            {teamBMembers.map((m) => {
                              const active = (sub.playersB || []).includes(m.name);
                              return (
                                <TouchableOpacity
                                  key={m.name}
                                  disabled={subRO || isSaving}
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

                      {/* 세트 점수 직접 입력 + (- / +) 증감 버튼 (3세트·5세트·7세트 자유 입력) */}
                      <View style={styles.scoreStepperBar}>
                        {/* A팀 점수 조절 */}
                        <View style={styles.sideScoreWrap}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.sideTeamLabel,
                              { textAlign: 'left' },
                              aWon && { color: '#1D4ED8', fontWeight: '800' },
                            ]}
                          >
                            {aWon ? '🏆 ' : ''}
                            {(sub.playersA || []).length > 0
                              ? sub.playersA.join('·')
                              : draft.teamAName}
                          </Text>
                          <View style={styles.stepperGroup}>
                            <TouchableOpacity
                              disabled={subRO || isSaving || sA <= 0}
                              style={[
                                styles.stepBtn,
                                (subRO || sA <= 0) && styles.stepBtnDisabled,
                              ]}
                              onPress={() => handleAdjustSubScore(sub.order, 'A', -1)}
                            >
                              <Text style={styles.stepBtnTxt}>-</Text>
                            </TouchableOpacity>
                            <TextInput
                              editable={!subRO && !isSaving}
                              keyboardType="number-pad"
                              maxLength={2}
                              selectTextOnFocus
                              style={[
                                styles.scoreInput,
                                aWon && styles.scoreInputWinA,
                                subRO && styles.scoreInputReadOnly,
                              ]}
                              value={String(sA)}
                              onChangeText={(txt) => handleChangeSubScoreInput(sub.order, 'A', txt)}
                            />
                            <TouchableOpacity
                              disabled={subRO || isSaving}
                              style={[
                                styles.stepBtn,
                                styles.stepBtnPlusA,
                                subRO && styles.stepBtnDisabled,
                              ]}
                              onPress={() => handleAdjustSubScore(sub.order, 'A', 1)}
                            >
                              <Text style={[styles.stepBtnTxt, { color: '#1D4ED8' }]}>+</Text>
                            </TouchableOpacity>
                          </View>
                        </View>

                        <Text style={styles.scoreColon}>:</Text>

                        {/* B팀 점수 조절 */}
                        <View style={[styles.sideScoreWrap, styles.sideScoreWrapRight]}>
                          <View style={styles.stepperGroup}>
                            <TouchableOpacity
                              disabled={subRO || isSaving || sB <= 0}
                              style={[
                                styles.stepBtn,
                                (subRO || sB <= 0) && styles.stepBtnDisabled,
                              ]}
                              onPress={() => handleAdjustSubScore(sub.order, 'B', -1)}
                            >
                              <Text style={styles.stepBtnTxt}>-</Text>
                            </TouchableOpacity>
                            <TextInput
                              editable={!subRO && !isSaving}
                              keyboardType="number-pad"
                              maxLength={2}
                              selectTextOnFocus
                              style={[
                                styles.scoreInput,
                                bWon && styles.scoreInputWinB,
                                subRO && styles.scoreInputReadOnly,
                              ]}
                              value={String(sB)}
                              onChangeText={(txt) => handleChangeSubScoreInput(sub.order, 'B', txt)}
                            />
                            <TouchableOpacity
                              disabled={subRO || isSaving}
                              style={[
                                styles.stepBtn,
                                styles.stepBtnPlusB,
                                subRO && styles.stepBtnDisabled,
                              ]}
                              onPress={() => handleAdjustSubScore(sub.order, 'B', 1)}
                            >
                              <Text style={[styles.stepBtnTxt, { color: '#DC2626' }]}>+</Text>
                            </TouchableOpacity>
                          </View>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.sideTeamLabel,
                              { textAlign: 'right' },
                              bWon && { color: '#DC2626', fontWeight: '800' },
                            ]}
                          >
                            {bWon ? '🏆 ' : ''}
                            {(sub.playersB || []).length > 0
                              ? sub.playersB.join('·')
                              : draft.teamBName}
                          </Text>
                        </View>
                      </View>

                      {!subRO && (
                        <View style={styles.subActionBar}>
                          <TouchableOpacity
                            disabled={isSaving}
                            style={[styles.subSaveBtn, isSaving && { opacity: 0.6 }]}
                            onPress={() => handleSaveSingleSub(sub.order)}
                          >
                            <Text style={styles.subSaveBtnTxt}>💾 {sub.order}경기 저장</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            disabled={isSaving || (sA === 0 && sB === 0)}
                            style={[
                              styles.subLockBtn,
                              (isSaving || (sA === 0 && sB === 0)) && styles.subLockBtnDisabled,
                            ]}
                            onPress={() => handleLockSingleSub(sub)}
                          >
                            <Text
                              style={[
                                styles.subLockBtnTxt,
                                (sA === 0 && sB === 0) && { color: '#94A3B8' },
                              ]}
                            >
                              🔒 저장 후 잠금
                            </Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </>
                  )}
                </View>
              );
            })}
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
              <Text style={styles.cancelText}>닫기</Text>
            </TouchableOpacity>
            {!effectiveReadOnly && (
              <>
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
                    <Text style={styles.saveText}>💾 전체 저장</Text>
                  )}
                </TouchableOpacity>
                {(draft.subMatches || []).some(
                  (s) => !s.isSkipped && hasSubMatchScore(s) && !isSubReadOnly(s.order)
                ) && (
                  <TouchableOpacity
                    disabled={isSaving}
                    style={[styles.saveLockAllBtn, isSaving && { opacity: 0.7 }]}
                    onPress={handlePressSaveAndLockAll}
                  >
                    <Text style={styles.saveLockAllTxt}>🔒 전체 잠금</Text>
                  </TouchableOpacity>
                )}
              </>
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
  teamNameLeft: { textAlign: 'left' },
  teamNameRight: { textAlign: 'right' },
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
  draftNoticeBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#EFF6FF', padding: 8, borderRadius: 8, marginBottom: 6, borderWidth: 1, borderColor: '#93C5FD' },
  draftNoticeText: { fontSize: 11.5, color: '#1D4ED8', fontWeight: '600' },
  discardDraftBtn: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#93C5FD', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  discardDraftTxt: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },
  feedbackBox: { padding: 8, borderRadius: 8, marginBottom: 6 },
  feedbackOk: { backgroundColor: '#DCFCE7' },
  feedbackErr: { backgroundColor: '#FEE2E2' },
  feedbackText: { fontSize: 12, fontWeight: '700', textAlign: 'center' },
  feedbackOkText: { color: '#15803D' },
  feedbackErrText: { color: '#B91C1C' },
  auditText: { fontSize: 11, color: '#64748B', marginBottom: 4 },

  body: { padding: 14 },
  subCard: { backgroundColor: '#F8FAFC', borderRadius: 10, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: '#E2E8F0' },
  subCardSkipped: { opacity: 0.5, backgroundColor: '#EDF2F7' },
  subHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  subTitle: { fontSize: 14, fontWeight: '700', color: '#1E293B' },
  subScoreText: { fontSize: 14, fontWeight: '800', color: '#2563EB' },
  resetSubBtn: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E1' },
  resetSubTxt: { fontSize: 10.5, fontWeight: '700', color: '#64748B' },
  orderRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginBottom: 10 },
  orderCol: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  orderColRight: { justifyContent: 'flex-end' },
  playerChip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF' },
  playerChipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  playerChipActiveB: { backgroundColor: '#DC2626', borderColor: '#DC2626' },
  playerText: { fontSize: 11, color: '#334155' },
  playerTextActive: { color: '#FFF', fontWeight: '700' },

  scoreStepperBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 10,
    paddingHorizontal: 10,
    gap: 8,
  },
  sideScoreWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sideScoreWrapRight: {
    justifyContent: 'space-between',
  },
  sideTeamLabel: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: '#334155',
  },
  stepperGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnPlusA: {
    backgroundColor: '#EFF6FF',
    borderColor: '#93C5FD',
  },
  stepBtnPlusB: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  stepBtnDisabled: {
    opacity: 0.4,
  },
  stepBtnTxt: {
    fontSize: 18,
    fontWeight: '800',
    color: '#334155',
  },
  scoreInput: {
    width: 44,
    height: 36,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    padding: 0,
  },
  scoreInputWinA: {
    borderColor: '#2563EB',
    backgroundColor: '#EFF6FF',
    color: '#1D4ED8',
  },
  scoreInputWinB: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
    color: '#DC2626',
  },
  scoreInputReadOnly: {
    backgroundColor: '#F1F5F9',
    color: '#64748B',
  },
  scoreColon: {
    fontSize: 18,
    fontWeight: '800',
    color: '#94A3B8',
    marginHorizontal: 2,
  },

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
  saveText: { fontWeight: '700', color: '#FFF', fontSize: 13.5 },
  subCardLocked: { borderColor: '#FCA5A5', backgroundColor: '#FFFDFD' },
  subLockPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, borderWidth: 1 },
  subLockPillRed: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  subLockPillAmber: { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
  subLockPillGreen: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
  subLockPillTxt: { fontSize: 10.5, fontWeight: '800' },
  subActionBar: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
  },
  subSaveBtn: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  subSaveBtnTxt: { color: '#1D4ED8', fontSize: 12.5, fontWeight: '800' },
  subLockBtn: {
    flex: 1,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FB923C',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  subLockBtnDisabled: { backgroundColor: '#F1F5F9', borderColor: '#CBD5E1' },
  subLockBtnTxt: { color: '#C2410C', fontSize: 12.5, fontWeight: '800' },
  saveLockAllBtn: {
    backgroundColor: '#C2410C',
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveLockAllTxt: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
});
