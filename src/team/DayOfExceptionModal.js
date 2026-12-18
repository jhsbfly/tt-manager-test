// src/team/DayOfExceptionModal.js
import React, { useState, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  StyleSheet,
} from 'react-native';
import { doc, collection, writeBatch, serverTimestamp } from 'firebase/firestore';
import { buildMatchesMapPayload } from './firestoreOptimizedUtils';
import {
  MAX_GRADE,
  getGradeLabel,
  validateTeamEntry,
} from './teamDivisionUtils';
import {
  applyLeagueWithdrawal,
  restoreLeagueWithdrawal,
  substituteWithdrawnEntry,
  appendWalkInToGroup,
  fillKnockoutByeSlot,
} from './dayOfExceptionUtils';

export default function DayOfExceptionModal({
  visible,
  db,
  tournamentId,
  structure,
  groups = [],
  leagueMatches = [],
  bracketRounds = [],
  onClose,
}) {
  const [tab, setTab] = useState('withdraw');
  const [withdrawMode, setWithdrawMode] = useState('remaining_walkover');

  const [walkInMode, setWalkInMode] = useState('substitute');
  const [walkInName, setWalkInName] = useState('');
  const [walkInClub, setWalkInClub] = useState('');
  const [walkInGrade, setWalkInGrade] = useState(6);
  const [selectedTargetId, setSelectedTargetId] = useState(null);

  const [rosterTeamId, setRosterTeamId] = useState(null);
  const [replaceMemberIdx, setReplaceMemberIdx] = useState(0);
  const [subPlayerName, setSubPlayerName] = useState('');
  const [subPlayerGrade, setSubPlayerGrade] = useState(6);

  const isTeamEvent = structure?.eventType === 'team';
  const structureId = structure?.structureId;

  const allEntries = useMemo(
    () =>
      groups.flatMap((g) =>
        (g.entries || []).map((e) => ({
          ...e,
          groupId: g.groupId,
          groupName: g.groupName,
        }))
      ),
    [groups]
  );

  const replaceableWithdrawn = useMemo(
    () =>
      allEntries.filter((e) => {
        if (!e.withdrawn) return false;
        const playedReal = leagueMatches.some(
          (m) =>
            (m.teamAId === e.id || m.teamBId === e.id) &&
            m.status === 'finished' &&
            !m.isWalkover &&
            !m.isVoid
        );
        return !playedReal;
      }),
    [allEntries, leagueMatches]
  );

  const openByeSlots = useMemo(() => {
    if (!bracketRounds?.length) return [];
    return bracketRounds[0].matches
      .map((m, idx) => ({ match: m, idx }))
      .filter(({ match }) => match.isBye);
  }, [bracketRounds]);

  const sortedGroupsBySize = useMemo(
    () => [...groups].sort((a, b) => (a.entries?.length || 0) - (b.entries?.length || 0)),
    [groups]
  );

  const commitChanges = async ({ nextGroups, nextMatches, nextRounds, logAction, logDetail }) => {
    const batch = writeBatch(db);

    if (nextGroups) {
      batch.set(
        doc(db, 'tournaments', tournamentId, 'group_assignments', structureId),
        { groups: nextGroups, updatedAt: serverTimestamp() },
        { merge: true }
      );
    }
    if (nextMatches) {
      const { matchesMap, matchOrder } = buildMatchesMapPayload(nextMatches);
      batch.set(
        doc(db, 'tournaments', tournamentId, 'team_leagues', structureId),
        { matches: nextMatches, matchesMap, matchOrder, updatedAt: serverTimestamp() },
        { merge: true }
      );
    }
    if (nextRounds) {
      batch.set(
        doc(db, 'tournaments', tournamentId, 'brackets', structureId),
        { rounds: nextRounds, updatedAt: serverTimestamp() },
        { merge: true }
      );
    }

    const logRef = doc(collection(db, 'tournaments', tournamentId, 'exception_logs'));
    batch.set(logRef, {
      structureId,
      divisionName: structure.name,
      action: logAction,
      detail: logDetail,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  };

  const handleToggleWithdraw = (entry) => {
    const label = entry.teamName || entry.name;

    if (entry.withdrawn) {
      Alert.alert('기권 취소 (복구)', `${label}의 기권을 취소하고 경기를 정상 복구할까요?`, [
        { text: '취소', style: 'cancel' },
        {
          text: '복구 실행',
          onPress: async () => {
            const nextGroups = groups.map((g) => ({
              ...g,
              entries: g.entries.map((e) =>
                e.id === entry.id ? { ...e, withdrawn: false } : e
              ),
            }));
            const nextMatches = restoreLeagueWithdrawal(leagueMatches, entry.id);
            await commitChanges({
              nextGroups,
              nextMatches,
              logAction: 'RESTORE_WITHDRAW',
              logDetail: `${entry.groupName} ${label} 기권 복구`,
            });
            Alert.alert('완료', `${label} 복구가 완료되었습니다.`);
          },
        },
      ]);
      return;
    }

    const modeDesc =
      withdrawMode === 'all_void'
        ? '전 경기 무효 처리 (순위표에서 제외)'
        : '잔여 경기 상대 부전승 (기권패 0점)';

    Alert.alert('기권 처리 확인', `${label}을(를) [${modeDesc}] 방식으로 기권 처리할까요?`, [
      { text: '취소', style: 'cancel' },
      {
        text: '기권 확정',
        style: 'destructive',
        onPress: async () => {
          const nextGroups = groups.map((g) => ({
            ...g,
            entries: g.entries.map((e) =>
              e.id === entry.id ? { ...e, withdrawn: true, withdrawMode } : e
            ),
          }));
          const nextMatches = applyLeagueWithdrawal(leagueMatches, entry.id, withdrawMode);
          await commitChanges({
            nextGroups,
            nextMatches,
            logAction: 'WITHDRAW',
            logDetail: `${entry.groupName} ${label} 기권 (${withdrawMode})`,
          });
          Alert.alert('처리 완료', `${label} 기권 및 부전승 반영이 완료되었습니다.`);
        },
      },
    ]);
  };

  const handleAddWalkIn = async () => {
    if (!walkInName.trim()) {
      Alert.alert('입력 확인', isTeamEvent ? '현장 등록 팀명을 입력해 주세요.' : '현장 등록 선수명을 입력해 주세요.');
      return;
    }

    const newEntry = {
      id: `walkin_${Date.now()}`,
      name: walkInName.trim(),
      teamName: walkInName.trim(),
      clubName: walkInClub.trim() || '현장등록',
      grade: walkInGrade,
      gradeSum: isTeamEvent ? walkInGrade * 3 : walkInGrade,
      members: isTeamEvent
        ? [
            { name: `${walkInName.trim()} 1`, gender: 'male', grade: walkInGrade },
            { name: `${walkInName.trim()} 2`, gender: 'male', grade: walkInGrade },
            { name: `${walkInName.trim()} 3`, gender: 'male', grade: walkInGrade },
          ]
        : [],
      isWalkIn: true,
    };

    try {
      if (walkInMode === 'substitute') {
        const oldId = selectedTargetId || replaceableWithdrawn[0]?.id;
        if (!oldId) {
          Alert.alert('대체 불가', '대체할 수 있는 기권자 자리가 없습니다. [조에 추가 편입]을 선택해 주세요.');
          return;
        }
        const res = substituteWithdrawnEntry({ groups, leagueMatches, oldId, newEntry });
        if (!res.ok) return Alert.alert('처리 불가', res.error);

        await commitChanges({
          nextGroups: res.groups,
          nextMatches: res.leagueMatches,
          logAction: 'WALKIN_SUBSTITUTE',
          logDetail: `기권자(${oldId}) 자리에 ${newEntry.teamName} 1:1 대체 투입`,
        });
        Alert.alert('대체 투입 완료', '기존 대진표 변경 없이 기권자 자리에 교체 투입되었습니다.');
      } else if (walkInMode === 'append') {
        const groupId = selectedTargetId || sortedGroupsBySize[0]?.groupId;
        const res = appendWalkInToGroup({
          groups,
          leagueMatches,
          targetGroupId: groupId,
          newEntry,
          structure,
        });
        if (!res.ok) return Alert.alert('처리 불가', res.error);

        await commitChanges({
          nextGroups: res.groups,
          nextMatches: res.leagueMatches,
          logAction: 'WALKIN_APPEND_GROUP',
          logDetail: `${groupId}에 ${newEntry.teamName} 추가 편입 (신규 ${res.addedCount}경기 생성)`,
        });
        Alert.alert(
          '조 편입 완료',
          `기존 경기 기록은 유지하고 신규 매치 ${res.addedCount}경기만 추가했습니다.`
        );
      } else if (walkInMode === 'fill_bye') {
        const matchIdx = selectedTargetId ?? openByeSlots[0]?.idx;
        if (matchIdx === undefined) {
          Alert.alert('투입 불가', '비어있는 본선 부전승(BYE) 슬롯이 없습니다.');
          return;
        }
        const res = fillKnockoutByeSlot(
          bracketRounds,
          matchIdx,
          newEntry,
          structure?.teamConfig?.formatId
        );
        if (!res.ok) return Alert.alert('처리 불가', res.error);

        await commitChanges({
          nextRounds: res.rounds,
          logAction: 'WALKIN_FILL_BYE',
          logDetail: `본선 1라운드 ${matchIdx + 1}경기 BYE 슬롯에 ${newEntry.teamName} 투입`,
        });
        Alert.alert('부전승 슬롯 투입 완료', '본선 1라운드 경기가 정상 생성되었습니다.');
      }

      setWalkInName('');
      setWalkInClub('');
      setSelectedTargetId(null);
    } catch (err) {
      Alert.alert('저장 오류', err.message);
    }
  };

  const selectedRosterTeam = allEntries.find((e) => e.id === (rosterTeamId || allEntries[0]?.id));

  const handleReplaceMember = async () => {
    if (!selectedRosterTeam || !subPlayerName.trim()) {
      Alert.alert('확인', '교체 투입할 선수 성명을 입력해 주세요.');
      return;
    }

    const updatedMembers = (selectedRosterTeam.members || []).map((m, idx) =>
      idx === replaceMemberIdx
        ? { ...m, name: subPlayerName.trim(), grade: subPlayerGrade }
        : m
    );

    const check = validateTeamEntry(updatedMembers, structure);
    const executeSave = async () => {
      const nextGroups = groups.map((g) => ({
        ...g,
        entries: g.entries.map((e) =>
          e.id === selectedRosterTeam.id
            ? { ...e, members: updatedMembers, gradeSum: check.gradeSum }
            : e
        ),
      }));

      await commitChanges({
        nextGroups,
        logAction: 'TEAM_ROSTER_SUB',
        logDetail: `${selectedRosterTeam.teamName} ${replaceMemberIdx + 1}번 선수 -> ${subPlayerName.trim()}(${getGradeLabel(subPlayerGrade)}) 교체`,
      });
      setSubPlayerName('');
      Alert.alert('팀원 교체 완료', '대진표 변동 없이 팀원 명단이 갱신되었습니다.');
    };

    if (!check.isValid) {
      Alert.alert(
        '부수 합산 기준 초과 경고',
        `${check.errors.join('\n')}\n\n운영자 권한으로 강제 교체하시겠습니까?`,
        [
          { text: '취소', style: 'cancel' },
          { text: '관리자 강제 승인', style: 'destructive', onPress: executeSave },
        ]
      );
      return;
    }
    await executeSave();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>대회 당일 현장 예외 처리</Text>
              <Text style={styles.sub}>{structure?.name} · 기존 대진표 무파괴 모드</Text>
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
                현장 추가 등록
              </Text>
            </TouchableOpacity>
            {isTeamEvent && (
              <TouchableOpacity
                style={[styles.tab, tab === 'roster' && styles.tabActive]}
                onPress={() => setTab('roster')}
              >
                <Text style={[styles.tabText, tab === 'roster' && styles.tabTextActive]}>
                  팀원 대타 교체
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 30 }}>
            {tab === 'withdraw' && (
              <>
                <Text style={styles.label}>기권 처리 기준 선택</Text>
                <View style={styles.chipRow}>
                  <TouchableOpacity
                    style={[styles.chip, withdrawMode === 'remaining_walkover' && styles.chipActive]}
                    onPress={() => setWithdrawMode('remaining_walkover')}
                  >
                    <Text style={[styles.chipText, withdrawMode === 'remaining_walkover' && styles.chipTextActive]}>
                      잔여 경기 부전승 (기권패 0점)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.chip, withdrawMode === 'all_void' && styles.chipActive]}
                    onPress={() => setWithdrawMode('all_void')}
                  >
                    <Text style={[styles.chipText, withdrawMode === 'all_void' && styles.chipTextActive]}>
                      전 경기 불참 무효 (순위 제외)
                    </Text>
                  </TouchableOpacity>
                </View>

                {allEntries.map((entry) => (
                  <View
                    key={entry.id}
                    style={[styles.rowCard, entry.withdrawn && styles.rowCardWithdrawn]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>
                        [{entry.groupName}] {entry.teamName || entry.name}
                      </Text>
                      <Text style={styles.rowMeta}>
                        {entry.withdrawn ? '기권 처리됨 (부전승 반영)' : '정상 출전 중'}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={[styles.actionBtn, entry.withdrawn ? styles.restoreBtn : styles.dangerBtn]}
                      onPress={() => handleToggleWithdraw(entry)}
                    >
                      <Text style={styles.actionBtnText}>
                        {entry.withdrawn ? '기권 복구' : '기권 처리'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </>
            )}

            {tab === 'walkin' && (
              <>
                <Text style={styles.label}>1. 대진표 투입 방식 (추천 순서)</Text>
                <View style={styles.chipRow}>
                  <TouchableOpacity
                    style={[styles.chip, walkInMode === 'substitute' && styles.chipActive]}
                    onPress={() => { setWalkInMode('substitute'); setSelectedTargetId(null); }}
                  >
                    <Text style={[styles.chipText, walkInMode === 'substitute' && styles.chipTextActive]}>
                      기권자 1:1 대체 ({replaceableWithdrawn.length})
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.chip, walkInMode === 'append' && styles.chipActive]}
                    onPress={() => { setWalkInMode('append'); setSelectedTargetId(null); }}
                  >
                    <Text style={[styles.chipText, walkInMode === 'append' && styles.chipTextActive]}>
                      조에 추가 편입
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.chip, walkInMode === 'fill_bye' && styles.chipActive]}
                    onPress={() => { setWalkInMode('fill_bye'); setSelectedTargetId(null); }}
                  >
                    <Text style={[styles.chipText, walkInMode === 'fill_bye' && styles.chipTextActive]}>
                      본선 BYE ({openByeSlots.length})
                    </Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.label}>2. 현장 등록자 정보</Text>
                <TextInput
                  style={styles.input}
                  placeholder={isTeamEvent ? '신규 팀명 (예: 부여현장팀)' : '선수 성명'}
                  value={walkInName}
                  onChangeText={setWalkInName}
                />
                <TextInput
                  style={styles.input}
                  placeholder="소속 동호회명 (선택)"
                  value={walkInClub}
                  onChangeText={setWalkInClub}
                />

                <View style={styles.stepperRow}>
                  <Text style={styles.label}>부수: {getGradeLabel(walkInGrade)}</Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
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
                  </View>
                </View>

                <Text style={[styles.label, { marginTop: 10 }]}>3. 투입 위치 선택</Text>

                {walkInMode === 'substitute' && (
                  replaceableWithdrawn.length === 0 ? (
                    <Text style={styles.warnText}>
                      대체 가능한 기권자가 없습니다. [조에 추가 편입]을 이용해 주세요.
                    </Text>
                  ) : (
                    replaceableWithdrawn.map((w) => {
                      const active = (selectedTargetId || replaceableWithdrawn[0].id) === w.id;
                      return (
                        <TouchableOpacity
                          key={w.id}
                          style={[styles.selectCard, active && styles.selectCardActive]}
                          onPress={() => setSelectedTargetId(w.id)}
                        >
                          <Text style={styles.rowTitle}>
                            [{w.groupName}] 기권자: {w.teamName || w.name} 자리 교체
                          </Text>
                        </TouchableOpacity>
                      );
                    })
                  )
                )}

                {walkInMode === 'append' &&
                  sortedGroupsBySize.map((g, idx) => {
                    const active = (selectedTargetId || sortedGroupsBySize[0].groupId) === g.groupId;
                    return (
                      <TouchableOpacity
                        key={g.groupId}
                        style={[styles.selectCard, active && styles.selectCardActive]}
                        onPress={() => setSelectedTargetId(g.groupId)}
                      >
                        <Text style={styles.rowTitle}>
                          {g.groupName} (현재 {g.entries.length}{isTeamEvent ? '팀' : '명'})
                          {idx === 0 ? ' — 최소 인원 추천' : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}

                {walkInMode === 'fill_bye' && (
                  openByeSlots.length === 0 ? (
                    <Text style={styles.warnText}>투입 가능한 본선 1라운드 부전승(BYE) 슬롯이 없습니다.</Text>
                  ) : (
                    openByeSlots.map(({ match, idx }) => {
                      const active = (selectedTargetId ?? openByeSlots[0].idx) === idx;
                      const opponentName = match.teamAId ? match.teamAName : match.teamBName;
                      return (
                        <TouchableOpacity
                          key={match.matchId}
                          style={[styles.selectCard, active && styles.selectCardActive]}
                          onPress={() => setSelectedTargetId(idx)}
                        >
                          <Text style={styles.rowTitle}>
                            1라운드 {idx + 1}경기: {opponentName} vs [BYE 자리 투입]
                          </Text>
                        </TouchableOpacity>
                      );
                    })
                  )
                )}

                <TouchableOpacity style={styles.submitBtn} onPress={handleAddWalkIn}>
                  <Text style={styles.submitText}>현장 추가 등록 확정</Text>
                </TouchableOpacity>
              </>
            )}

            {tab === 'roster' && isTeamEvent && (
              <>
                <Text style={styles.label}>1. 팀 선택</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                  {allEntries.map((t) => {
                    const active = selectedRosterTeam?.id === t.id;
                    return (
                      <TouchableOpacity
                        key={t.id}
                        style={[styles.pill, active && styles.chipActive]}
                        onPress={() => { setRosterTeamId(t.id); setReplaceMemberIdx(0); }}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {t.teamName}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                {selectedRosterTeam && (
                  <>
                    <Text style={styles.label}>2. 교체할 기존 팀원 선택</Text>
                    {(selectedRosterTeam.members || []).map((m, idx) => (
                      <TouchableOpacity
                        key={idx}
                        style={[styles.selectCard, replaceMemberIdx === idx && styles.selectCardActive]}
                        onPress={() => setReplaceMemberIdx(idx)}
                      >
                        <Text style={styles.rowTitle}>
                          {idx + 1}번 선수: {m.name} ({getGradeLabel(m.grade)})
                        </Text>
                      </TouchableOpacity>
                    ))}

                    <Text style={[styles.label, { marginTop: 10 }]}>3. 대타 선수 정보</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="대타 선수 성명"
                      value={subPlayerName}
                      onChangeText={setSubPlayerName}
                    />
                    <View style={styles.stepperRow}>
                      <Text style={styles.label}>대타 부수: {getGradeLabel(subPlayerGrade)}</Text>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => setSubPlayerGrade((g) => Math.max(0, g - 1))}
                        >
                          <Text style={styles.stepTxt}>-</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => setSubPlayerGrade((g) => Math.min(MAX_GRADE, g + 1))}
                        >
                          <Text style={styles.stepTxt}>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    <TouchableOpacity style={styles.submitBtn} onPress={handleReplaceMember}>
                      <Text style={styles.submitText}>팀원 교체 및 부수 합산 검증</Text>
                    </TouchableOpacity>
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
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, backgroundColor: '#0F172A', borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  title: { color: '#FFF', fontSize: 16, fontWeight: '700' },
  sub: { color: '#94A3B8', fontSize: 12, marginTop: 2 },
  closeBtn: { paddingHorizontal: 10, paddingVertical: 6, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 6 },
  closeText: { color: '#FFF', fontWeight: '700', fontSize: 12 },
  tabRow: { flexDirection: 'row', borderBottomWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' },
  tab: { flex: 1, paddingVertical: 11, alignItems: 'center', borderBottomWidth: 2, borderColor: 'transparent' },
  tabActive: { borderColor: '#1D4ED8', backgroundColor: '#FFF' },
  tabText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  tabTextActive: { color: '#1D4ED8', fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '700', color: '#1E293B', marginBottom: 6 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  chip: { flex: 1, minWidth: 100, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', alignItems: 'center', backgroundColor: '#FFF' },
  pill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: '#CBD5E0', marginRight: 6, backgroundColor: '#FFF' },
  chipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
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
  input: { borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8, backgroundColor: '#FFF' },
  stepperRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 6 },
  stepBtn: { width: 32, height: 32, borderRadius: 6, backgroundColor: '#E2E8F0', justifyContent: 'center', alignItems: 'center' },
  stepTxt: { fontSize: 16, fontWeight: '700' },
  selectCard: { padding: 10, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', marginBottom: 6, backgroundColor: '#FFF' },
  selectCardActive: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  warnText: { fontSize: 12, color: '#B45309', backgroundColor: '#FEF3C7', padding: 10, borderRadius: 8, marginBottom: 8 },
  submitBtn: { backgroundColor: '#1D4ED8', paddingVertical: 13, borderRadius: 10, alignItems: 'center', marginTop: 12 },
  submitText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
});
