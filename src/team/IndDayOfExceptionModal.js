// src/team/IndDayOfExceptionModal.js
// v12 개인전 부서 전용 대회 당일 현장 예외 처리 + [부수 정정] 탭 추가
// - 기권·부전승 / 기권 복구 / 현장 추가 대체·편입 / 경기 중 부수 정정 6단계 일괄 동기화

import React, { useState, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  Platform,
  StyleSheet,
} from 'react-native';
import { doc, collection, setDoc, serverTimestamp } from 'firebase/firestore';
import { MAX_GRADE, getGradeLabel, formatShortPlayerName } from './teamDivisionUtils';
import { syncPlayerGradeCorrectionAcrossTournament } from './gradeCorrectionUtils';
import { hasDecimalGradeError, splitPlayerNameAndGrade } from '../../appUtils';

const notify = (title, msg) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.alert(`${title}\n\n${msg}`);
  } else {
    Alert.alert(title, msg);
  }
};

const askConfirm = (title, msg, onYes) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${msg}`)) onYes();
  } else {
    Alert.alert(title, msg, [
      { text: '취소', style: 'cancel' },
      { text: '확인', style: 'destructive', onPress: onYes },
    ]);
  }
};

const PM_OPTIONS = [
  { val: '', label: '선택안함' },
  { val: '+', label: '+' },
  { val: '-', label: '-' },
];

export default function IndDayOfExceptionModal({
  visible,
  db,
  tournamentId,
  structure,
  leagueSessions = [],
  actorName = '운영자',
  onUpdateLeagueSessions,
  onClose,
}) {
  const [tab, setTab] = useState('withdraw'); // 'withdraw' | 'walkin' | 'grade'
  const [withdrawMode, setWithdrawMode] = useState('remaining_walkover'); // 'remaining_walkover' | 'all_void'
  const [walkInMode, setWalkInMode] = useState('substitute'); // 'substitute' | 'append'
  const [walkInName, setWalkInName] = useState('');
  const [walkInGrade, setWalkInGrade] = useState(6);
  const [walkInPm, setWalkInPm] = useState('');
  const [selectedTargetKey, setSelectedTargetKey] = useState(null);
  const [saving, setSaving] = useState(false);

  // 부수 정정 탭 상태
  const [gradeTargetKey, setGradeTargetKey] = useState(null);
  const [newGradeVal, setNewGradeVal] = useState(6);
  const [newGradePm, setNewGradePm] = useState('');
  const [gradeReason, setGradeReason] = useState('부수 이의 제기 정정');

  const structureId = structure?.structureId || '';

  // 조별 전체 선수 목록 평탄화
  const allPlayers = useMemo(() => {
    const list = [];
    (leagueSessions || []).forEach((sess) => {
      const withdrawnSet = new Set(Array.isArray(sess.withdrawnPlayers) ? sess.withdrawnPlayers : []);
      (sess.players || []).forEach((pName) => {
        const matches = sess.matches || [];
        const hasRealPlayed = matches.some(
          (m) =>
            (m.p1 === pName || m.p2 === pName) &&
            m.completed &&
            !m.isWalkover &&
            !m.isVoid
        );
        list.push({
          key: `${sess.id}::${pName}`,
          sessionId: sess.id,
          groupName: sess.name || '1조',
          name: pName,
          withdrawn: withdrawnSet.has(pName),
          hasRealPlayed,
        });
      });
    });
    return list;
  }, [leagueSessions]);

  const replaceableWithdrawn = useMemo(
    () => allPlayers.filter((p) => p.withdrawn && !p.hasRealPlayed),
    [allPlayers]
  );

  const sortedSessionsBySize = useMemo(
    () =>
      [...(leagueSessions || [])].sort(
        (a, b) => (a.players?.length || 0) - (b.players?.length || 0)
      ),
    [leagueSessions]
  );

  const logException = async (action, detail) => {
    if (!db || !tournamentId) return;
    try {
      const logRef = doc(collection(db, 'tournaments', tournamentId, 'exception_logs'));
      await setDoc(logRef, {
        structureId,
        divisionName: structure?.name || '개인전',
        action,
        detail,
        createdAt: serverTimestamp(),
      });
    } catch (_) {}
  };

  // 기권 처리 / 기권 복구
  const handleToggleWithdraw = (item) => {
    if (saving) return;

    if (item.withdrawn) {
      askConfirm(
        '기권 취소 (복구)',
        `[${item.groupName}] ${item.name} 선수의 기권을 취소하고 경기를 정상 복구할까요?`,
        async () => {
          setSaving(true);
          try {
            const nextSessions = (leagueSessions || []).map((sess) => {
              if (sess.id !== item.sessionId) return sess;
              const nextWithdrawn = (sess.withdrawnPlayers || []).filter((n) => n !== item.name);
              const nextMatches = (sess.matches || []).map((m) => {
                if (m.withdrawnPlayer !== item.name) return m;
                if (m.prevResultBackup) {
                  const bk = m.prevResultBackup;
                  return {
                    ...m,
                    s1: bk.s1 ?? '',
                    s2: bk.s2 ?? '',
                    completed: Boolean(bk.completed),
                    isWalkover: false,
                    isVoid: false,
                    withdrawnPlayer: null,
                    prevResultBackup: null,
                  };
                }
                return {
                  ...m,
                  s1: '',
                  s2: '',
                  completed: false,
                  isWalkover: false,
                  isVoid: false,
                  withdrawnPlayer: null,
                  firstScoredAt: null,
                  scoreLocked: false,
                };
              });
              return { ...sess, withdrawnPlayers: nextWithdrawn, matches: nextMatches };
            });
            await onUpdateLeagueSessions(nextSessions);
            await logException('IND_RESTORE_WITHDRAW', `${item.groupName} ${item.name} 기권 복구`);
            notify('복구 완료', `${item.name} 선수의 기권이 복구되었습니다.`);
          } catch (err) {
            notify('오류', err?.message || '복구 처리 중 오류가 발생했습니다.');
          } finally {
            setSaving(false);
          }
        }
      );
      return;
    }

    const modeDesc =
      withdrawMode === 'all_void'
        ? '전 경기 불참 무효 (순위 집계 제외)'
        : '잔여 경기 상대 부전승 (3:0 승 처리)';

    askConfirm(
      '기권 처리 확인',
      `[${item.groupName}] ${item.name} 선수를 [${modeDesc}] 방식으로 기권 처리할까요?`,
      async () => {
        setSaving(true);
        try {
          const now = Date.now();
          const nextSessions = (leagueSessions || []).map((sess) => {
            if (sess.id !== item.sessionId) return sess;
            const prevWithdrawn = Array.isArray(sess.withdrawnPlayers) ? sess.withdrawnPlayers : [];
            const nextWithdrawn = prevWithdrawn.includes(item.name)
              ? prevWithdrawn
              : [...prevWithdrawn, item.name];

            const nextMatches = (sess.matches || []).map((m) => {
              const isP1 = m.p1 === item.name;
              const isP2 = m.p2 === item.name;
              if (!isP1 && !isP2) return m;

              if (withdrawMode === 'remaining_walkover' && m.completed && !m.isWalkover && !m.isVoid) {
                return m;
              }

              const backup =
                m.prevResultBackup ||
                (m.completed && !m.isWalkover && !m.isVoid
                  ? { s1: m.s1, s2: m.s2, completed: m.completed }
                  : null);

              if (withdrawMode === 'all_void') {
                return {
                  ...m,
                  prevResultBackup: backup,
                  s1: '',
                  s2: '',
                  completed: false,
                  isVoid: true,
                  isWalkover: false,
                  withdrawnPlayer: item.name,
                  lastScoredAt: now,
                };
              }
              return {
                ...m,
                prevResultBackup: backup,
                s1: isP1 ? '0' : '3',
                s2: isP2 ? '0' : '3',
                completed: true,
                isWalkover: true,
                isVoid: false,
                withdrawnPlayer: item.name,
                lastScoredAt: now,
              };
            });

            return { ...sess, withdrawnPlayers: nextWithdrawn, matches: nextMatches };
          });

          await onUpdateLeagueSessions(nextSessions);
          await logException('IND_WITHDRAW', `${item.groupName} ${item.name} 기권 (${withdrawMode})`);
          notify('처리 완료', `${item.name} 선수의 기권 처리가 반영되었습니다.`);
        } catch (err) {
          notify('오류', err?.message || '기권 처리 중 오류가 발생했습니다.');
        } finally {
          setSaving(false);
        }
      }
    );
  };

  // 현장 추가 등록 (1:1 대체 또는 조에 추가 편입)
  const handleAddWalkIn = async () => {
    if (saving) return;
    const raw = walkInName.trim();
    if (!raw) {
      notify('입력 확인', '현장 등록할 선수 성명을 입력해 주세요.');
      return;
    }
    if (hasDecimalGradeError(raw)) {
      notify('입력 오류', '선수 성명/부수에 소수점(예: 7.2)은 입력할 수 없습니다.');
      return;
    }

    const formattedName = formatShortPlayerName(raw, walkInGrade, walkInPm);

    setSaving(true);
    try {
      if (walkInMode === 'substitute') {
        const target =
          replaceableWithdrawn.find((p) => p.key === selectedTargetKey) ||
          replaceableWithdrawn[0];
        if (!target) {
          notify('대체 불가', '대체할 수 있는 미출전 기권자가 없습니다. [조에 추가 편입]을 선택해 주세요.');
          setSaving(false);
          return;
        }

        const nextSessions = (leagueSessions || []).map((sess) => {
          if (sess.id !== target.sessionId) return sess;
          const nextPlayers = (sess.players || []).map((p) =>
            p === target.name ? formattedName : p
          );
          const nextWithdrawn = (sess.withdrawnPlayers || []).filter((n) => n !== target.name);
          const nextMatches = (sess.matches || []).map((m) => {
            const isP1 = m.p1 === target.name;
            const isP2 = m.p2 === target.name;
            const isRef = m.referee === target.name || m.ref === target.name;
            if (!isP1 && !isP2 && !isRef) return m;
            return {
              ...m,
              p1: isP1 ? formattedName : m.p1,
              p2: isP2 ? formattedName : m.p2,
              ...(m.referee !== undefined ? { referee: m.referee === target.name ? formattedName : m.referee } : {}),
              ...(m.ref !== undefined ? { ref: m.ref === target.name ? formattedName : m.ref } : {}),
              ...(isP1 || isP2
                ? {
                    s1: '',
                    s2: '',
                    completed: false,
                    isWalkover: false,
                    isVoid: false,
                    withdrawnPlayer: null,
                    firstScoredAt: null,
                    scoreLocked: false,
                  }
                : {}),
            };
          });
          return {
            ...sess,
            players: nextPlayers,
            withdrawnPlayers: nextWithdrawn,
            matches: nextMatches,
          };
        });

        await onUpdateLeagueSessions(nextSessions);
        await logException(
          'IND_WALKIN_SUBSTITUTE',
          `${target.groupName} 기권자(${target.name}) 자리에 ${formattedName} 1:1 대체 투입`
        );
        setWalkInName('');
        setSelectedTargetKey(null);
        notify('대체 투입 완료', `[${target.groupName}] ${target.name} 자리에 ${formattedName} 선수가 교체 투입되었습니다.`);
      } else {
        const targetSess =
          sortedSessionsBySize.find((s) => s.id === selectedTargetKey) ||
          sortedSessionsBySize[0];
        if (!targetSess) {
          notify('오류', '편입할 조가 없습니다.');
          setSaving(false);
          return;
        }
        if ((targetSess.players || []).includes(formattedName)) {
          notify('중복 확인', `이미 [${targetSess.name}]에 같은 이름(${formattedName})의 선수가 있습니다.`);
          setSaving(false);
          return;
        }

        const now = Date.now();
        let addedMatchCount = 0;
        const nextSessions = (leagueSessions || []).map((sess) => {
          if (sess.id !== targetSess.id) return sess;
          const prevPlayers = Array.isArray(sess.players) ? sess.players : [];
          const prevMatches = Array.isArray(sess.matches) ? sess.matches : [];
          const withdrawnSet = new Set(Array.isArray(sess.withdrawnPlayers) ? sess.withdrawnPlayers : []);
          const nextPlayers = [...prevPlayers, formattedName];

          let nextMatches = [...prevMatches];
          if (prevMatches.length > 0) {
            const baseIdx = prevMatches.length;
            const added = prevPlayers.map((opp, idx) => {
              const otherRef = prevPlayers.find((p) => p !== opp) || '';
              const oppWithdrawn = withdrawnSet.has(opp);
              return {
                id: `LM-WI-${now}-${idx}`,
                orgIdx: baseIdx + idx,
                p1: opp,
                p2: formattedName,
                referee: otherRef,
                s1: oppWithdrawn ? '0' : '',
                s2: oppWithdrawn ? '3' : '',
                completed: oppWithdrawn,
                isWalkover: oppWithdrawn,
                withdrawnPlayer: oppWithdrawn ? opp : null,
              };
            });
            addedMatchCount = added.length;
            nextMatches = [...prevMatches, ...added];
          }

          return {
            ...sess,
            players: nextPlayers,
            matches: nextMatches,
          };
        });

        await onUpdateLeagueSessions(nextSessions);
        await logException(
          'IND_WALKIN_APPEND',
          `${targetSess.name}에 ${formattedName} 현장 편입 (신규 ${addedMatchCount}경기)`
        );
        setWalkInName('');
        setSelectedTargetKey(null);
        notify(
          '조 편입 완료',
          `[${targetSess.name}]에 ${formattedName} 선수가 편입되었습니다.${
            addedMatchCount > 0 ? `\n(기존 경기 보존 · 신규 ${addedMatchCount}경기 추가)` : ''
          }`
        );
      }
    } catch (err) {
      notify('저장 오류', err?.message || '현장 추가 처리 중 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  // ===== 개인전 경기 중 부수 정정 =====
  const selectedGradePlayer =
    allPlayers.find((p) => p.key === gradeTargetKey) || allPlayers[0] || null;

  const pickPlayerForGradeFix = (item) => {
    setGradeTargetKey(item.key);
    const parsed = splitPlayerNameAndGrade(item.name, null);
    setNewGradeVal(parsed.grade !== null ? parsed.grade : 6);
    setNewGradePm(parsed.plusMinus || '');
  };

  const handleApplyIndGradeCorrection = () => {
    if (saving || !selectedGradePlayer) return;
    const parsed = splitPlayerNameAndGrade(selectedGradePlayer.name, null);
    const cleanReal = parsed.realName || selectedGradePlayer.name;
    const previewNew = formatShortPlayerName(cleanReal, newGradeVal, newGradePm);

    if (previewNew === selectedGradePlayer.name) {
      notify('확인', '현재 부수와 동일합니다. 변경할 새 부수를 선택해 주세요.');
      return;
    }

    askConfirm(
      '경기 중 부수 정정 확인',
      `[${selectedGradePlayer.groupName}] ${selectedGradePlayer.name} → ${previewNew}\n진행 중인 점수와 대진표 구조는 그대로 유지되며, 선수 DB·예선·본선·현황판에 일괄 반영됩니다.\n\n정정을 적용할까요?`,
      async () => {
        setSaving(true);
        try {
          const res = await syncPlayerGradeCorrectionAcrossTournament({
            db,
            tournamentId,
            structure,
            oldDisplayName: selectedGradePlayer.name,
            realName: cleanReal,
            newGrade: newGradeVal,
            newPlusMinus: newGradePm,
            reason: gradeReason.trim() || '부수 이의 제기 정정',
            actorName,
            syncGlobalDb: true,
          });
          notify(
            '부수 정정 완료',
            `${res.oldDisplayName} → ${res.newDisplayName}\n반영 영역: ${res.updatedAreas.join(', ') || '완료'}`
          );
          setGradeTargetKey(null);
        } catch (err) {
          notify('부수 정정 오류', err?.message || '부수 정정 중 오류가 발생했습니다.');
        } finally {
          setSaving(false);
        }
      }
    );
  };

  if (!visible) return null;

  return (
    <Modal visible={true} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>개인전 당일 현장 예외 · 부수 정정</Text>
              <Text style={styles.sub}>
                {structure?.name || '개인전'} · 기존 대진표 무파괴 모드
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>닫기</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.tabRow}>
            <TouchableOpacity
              style={[styles.tab, tab === 'withdraw' && styles.tabActive]}
              onPress={() => setTab('withdraw')}
            >
              <Text style={[styles.tabText, tab === 'withdraw' && styles.tabTextActive]}>
                기권 / 부전승
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tab, tab === 'walkin' && styles.tabActive]}
              onPress={() => setTab('walkin')}
            >
              <Text style={[styles.tabText, tab === 'walkin' && styles.tabTextActive]}>
                현장 추가
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tab, tab === 'grade' && styles.tabActive]}
              onPress={() => {
                setTab('grade');
                if (!gradeTargetKey && allPlayers[0]) {
                  pickPlayerForGradeFix(allPlayers[0]);
                }
              }}
            >
              <Text style={[styles.tabText, tab === 'grade' && styles.tabTextActive]}>
                부수 정정
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 30 }} keyboardShouldPersistTaps="handled">
            {tab === 'withdraw' && (
              <>
                <Text style={styles.label}>기권 처리 기준 선택</Text>
                <View style={styles.chipRow}>
                  <TouchableOpacity
                    style={[styles.chip, withdrawMode === 'remaining_walkover' && styles.chipActive]}
                    onPress={() => setWithdrawMode('remaining_walkover')}
                  >
                    <Text style={[styles.chipText, withdrawMode === 'remaining_walkover' && styles.chipTextActive]}>
                      잔여 경기 부전승 (상대 3:0)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.chip, withdrawMode === 'all_void' && styles.chipActive]}
                    onPress={() => setWithdrawMode('all_void')}
                  >
                    <Text style={[styles.chipText, withdrawMode === 'all_void' && styles.chipTextActive]}>
                      전 경기 불참 무효 (집계 제외)
                    </Text>
                  </TouchableOpacity>
                </View>

                {allPlayers.length === 0 ? (
                  <Text style={styles.warnText}>배정된 선수가 없습니다.</Text>
                ) : (
                  allPlayers.map((item) => (
                    <View
                      key={item.key}
                      style={[styles.rowCard, item.withdrawn && styles.rowCardWithdrawn]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle}>
                          [{item.groupName}] {item.name}
                        </Text>
                        <Text style={styles.rowMeta}>
                          {item.withdrawn ? '기권 처리됨' : '정상 출전 중'}
                        </Text>
                      </View>
                      <TouchableOpacity
                        disabled={saving}
                        style={[styles.actionBtn, item.withdrawn ? styles.restoreBtn : styles.dangerBtn]}
                        onPress={() => handleToggleWithdraw(item)}
                      >
                        <Text style={styles.actionBtnText}>
                          {item.withdrawn ? '기권 복구' : '기권 처리'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ))
                )}
              </>
            )}

            {tab === 'walkin' && (
              <>
                <Text style={styles.label}>1. 대진표 투입 방식</Text>
                <View style={styles.chipRow}>
                  <TouchableOpacity
                    style={[styles.chip, walkInMode === 'substitute' && styles.chipActive]}
                    onPress={() => {
                      setWalkInMode('substitute');
                      setSelectedTargetKey(null);
                    }}
                  >
                    <Text style={[styles.chipText, walkInMode === 'substitute' && styles.chipTextActive]}>
                      기권자 1:1 대체 ({replaceableWithdrawn.length})
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.chip, walkInMode === 'append' && styles.chipActive]}
                    onPress={() => {
                      setWalkInMode('append');
                      setSelectedTargetKey(null);
                    }}
                  >
                    <Text style={[styles.chipText, walkInMode === 'append' && styles.chipTextActive]}>
                      조에 추가 편입
                    </Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.label}>2. 현장 등록 선수 정보</Text>
                <TextInput
                  style={styles.input}
                  placeholder="선수 성명 (예: 홍길동)"
                  value={walkInName}
                  onChangeText={setWalkInName}
                />

                <View style={styles.stepperRow}>
                  <Text style={styles.label}>
                    부수: {getGradeLabel(walkInGrade, walkInPm)}
                    {walkInName.trim() ? ` → ${formatShortPlayerName(walkInName.trim(), walkInGrade, walkInPm)}` : ''}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                    <TouchableOpacity
                      style={styles.stepBtn}
                      onPress={() => setWalkInGrade((g) => Math.max(0, g - 1))}
                    >
                      <Text style={styles.stepTxt}>-</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.stepBtn}
                      onPress={() => setWalkInGrade((g) => Math.min(MAX_GRADE, g + 1))}
                    >
                      <Text style={styles.stepTxt}>+</Text>
                    </TouchableOpacity>
                    {PM_OPTIONS.map((opt) => (
                      <TouchableOpacity
                        key={`ind-wi-pm-${opt.val}`}
                        style={[styles.pmBtn, walkInPm === opt.val && styles.pmBtnActive]}
                        onPress={() => setWalkInPm(opt.val)}
                      >
                        <Text style={[styles.pmTxt, walkInPm === opt.val && { color: '#FFF' }]}>{opt.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                <Text style={[styles.label, { marginTop: 10 }]}>3. 투입 위치 선택</Text>

                {walkInMode === 'substitute' && (
                  replaceableWithdrawn.length === 0 ? (
                    <Text style={styles.warnText}>
                      대체 가능한 미출전 기권자가 없습니다. [조에 추가 편입]을 이용해 주세요.
                    </Text>
                  ) : (
                    replaceableWithdrawn.map((w) => {
                      const active = (selectedTargetKey || replaceableWithdrawn[0].key) === w.key;
                      return (
                        <TouchableOpacity
                          key={w.key}
                          style={[styles.selectCard, active && styles.selectCardActive]}
                          onPress={() => setSelectedTargetKey(w.key)}
                        >
                          <Text style={styles.rowTitle}>
                            [{w.groupName}] 기권자: {w.name} 자리 교체
                          </Text>
                        </TouchableOpacity>
                      );
                    })
                  )
                )}

                {walkInMode === 'append' &&
                  sortedSessionsBySize.map((s, idx) => {
                    const active = (selectedTargetKey || sortedSessionsBySize[0]?.id) === s.id;
                    return (
                      <TouchableOpacity
                        key={s.id}
                        style={[styles.selectCard, active && styles.selectCardActive]}
                        onPress={() => setSelectedTargetKey(s.id)}
                      >
                        <Text style={styles.rowTitle}>
                          {s.name} (현재 {s.players?.length || 0}명)
                          {idx === 0 ? ' — 최소 인원 추천' : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}

                <TouchableOpacity
                  disabled={saving}
                  style={[styles.submitBtn, saving && { opacity: 0.6 }]}
                  onPress={handleAddWalkIn}
                >
                  <Text style={styles.submitText}>
                    {saving ? '처리 중...' : '현장 추가 등록 확정'}
                  </Text>
                </TouchableOpacity>
              </>
            )}

            {tab === 'grade' && (
              <>
                <Text style={styles.infoNote}>
                  경기 진행 중 부수 이의 제기로 부수를 수정해야 할 때 사용합니다. 기존 점수는 유지되며 선수 DB·예선·본선 대진표·현황판에 일괄 반영됩니다.
                </Text>

                {allPlayers.length === 0 ? (
                  <Text style={styles.warnText}>배정된 선수가 없습니다.</Text>
                ) : (
                  <>
                    <Text style={styles.label}>1. 부수 정정 대상 선수 선택</Text>
                    <View style={{ maxHeight: 200, marginBottom: 10 }}>
                      <ScrollView nestedScrollEnabled>
                        {allPlayers.map((item) => {
                          const active = selectedGradePlayer?.key === item.key;
                          return (
                            <TouchableOpacity
                              key={`ig-${item.key}`}
                              style={[styles.selectCard, active && styles.selectCardActive]}
                              onPress={() => pickPlayerForGradeFix(item)}
                            >
                              <Text style={styles.rowTitle}>
                                [{item.groupName}] {item.name}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                    </View>

                    {selectedGradePlayer && (
                      <>
                        <Text style={styles.label}>2. 변경할 부수 (선수부~15부 정수 · 소수점 불가)</Text>
                        <View style={styles.stepperRow}>
                          <Text style={styles.label}>
                            새 표기:{' '}
                            {formatShortPlayerName(
                              splitPlayerNameAndGrade(selectedGradePlayer.name, null).realName || selectedGradePlayer.name,
                              newGradeVal,
                              newGradePm
                            )}
                          </Text>
                          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                            <TouchableOpacity
                              style={styles.stepBtn}
                              onPress={() => setNewGradeVal((g) => Math.max(0, g - 1))}
                            >
                              <Text style={styles.stepTxt}>-</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.stepBtn}
                              onPress={() => setNewGradeVal((g) => Math.min(MAX_GRADE, g + 1))}
                            >
                              <Text style={styles.stepTxt}>+</Text>
                            </TouchableOpacity>
                            {PM_OPTIONS.map((opt) => (
                              <TouchableOpacity
                                key={`ind-fix-pm-${opt.val}`}
                                style={[styles.pmBtn, newGradePm === opt.val && styles.pmBtnActive]}
                                onPress={() => setNewGradePm(opt.val)}
                              >
                                <Text style={[styles.pmTxt, newGradePm === opt.val && { color: '#FFF' }]}>{opt.label}</Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        </View>

                        <Text style={[styles.label, { marginTop: 8 }]}>3. 정정 사유 (감사 로그 기록)</Text>
                        <TextInput
                          style={styles.input}
                          placeholder="예: 부수 이의 제기 정정 (실제 5부 확인)"
                          value={gradeReason}
                          onChangeText={setGradeReason}
                        />

                        <TouchableOpacity
                          disabled={saving}
                          style={[styles.submitBtn, saving && { opacity: 0.6 }]}
                          onPress={handleApplyIndGradeCorrection}
                        >
                          <Text style={styles.submitText}>
                            {saving ? '일괄 반영 중...' : '부수 정정 및 대진표 일괄 반영'}
                          </Text>
                        </TouchableOpacity>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '90%' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, backgroundColor: '#115E59', borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  title: { color: '#FFF', fontSize: 16, fontWeight: '700' },
  sub: { color: '#CCFBF1', fontSize: 12, marginTop: 2 },
  closeBtn: { paddingHorizontal: 10, paddingVertical: 6, backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 6 },
  closeText: { color: '#FFF', fontWeight: '700', fontSize: 12 },
  tabRow: { flexDirection: 'row', borderBottomWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' },
  tab: { flex: 1, paddingVertical: 11, alignItems: 'center', borderBottomWidth: 2, borderColor: 'transparent' },
  tabActive: { borderColor: '#115E59', backgroundColor: '#FFF' },
  tabText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  tabTextActive: { color: '#115E59', fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '700', color: '#1E293B', marginBottom: 6 },
  infoNote: { fontSize: 12, color: '#0F766E', backgroundColor: '#F0FDFA', borderWidth: 1, borderColor: '#99F6E4', padding: 10, borderRadius: 8, marginBottom: 12, lineHeight: 18 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  chip: { flex: 1, minWidth: 110, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', alignItems: 'center', backgroundColor: '#FFF' },
  chipActive: { backgroundColor: '#115E59', borderColor: '#115E59' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  chipTextActive: { color: '#FFF', fontWeight: '700' },
  rowCard: { flexDirection: 'row', alignItems: 'center', padding: 10, borderRadius: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 8 },
  rowCardWithdrawn: { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
  rowTitle: { fontSize: 13, fontWeight: '700', color: '#1E293B' },
  rowMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  actionBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 6 },
  dangerBtn: { backgroundColor: '#DC2626' },
  restoreBtn: { backgroundColor: '#16A34A' },
  actionBtnText: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, marginBottom: 8, backgroundColor: '#FFF', fontSize: 14 },
  stepperRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 6, flexWrap: 'wrap', gap: 6 },
  stepBtn: { width: 32, height: 32, borderRadius: 6, backgroundColor: '#E2E8F0', justifyContent: 'center', alignItems: 'center' },
  stepTxt: { fontSize: 16, fontWeight: '700' },
  pmBtn: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC' },
  pmBtnActive: { backgroundColor: '#115E59', borderColor: '#115E59' },
  pmTxt: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  selectCard: { padding: 10, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', marginBottom: 6, backgroundColor: '#FFF' },
  selectCardActive: { borderColor: '#115E59', backgroundColor: '#F0FDFA' },
  warnText: { fontSize: 12, color: '#B45309', backgroundColor: '#FEF3C7', padding: 10, borderRadius: 8, marginBottom: 8 },
  submitBtn: { backgroundColor: '#115E59', paddingVertical: 13, borderRadius: 10, alignItems: 'center', marginTop: 12 },
  submitText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
});
