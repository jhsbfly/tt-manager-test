// src/team/MatchAssignmentScreen.js
import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Alert,
  StyleSheet,
} from 'react-native';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { getGradeLabel, autoMatchEntriesToGroups } from './teamDivisionUtils';

export default function MatchAssignmentScreen({
  db,
  tournament,
  structures = [],
  individualEntries = [],
  teamEntries = [],
  onConfirmMatches,
}) {
  const activeStructures = useMemo(
    () => structures.filter((s) => s.isActive),
    [structures]
  );

  const [activeStructureId, setActiveStructureId] = useState(
    activeStructures[0]?.structureId || null
  );
  const [showAllPool, setShowAllPool] = useState(false);
  const [groupsByStructure, setGroupsByStructure] = useState({});
  const [picked, setPicked] = useState(null);

  const currentStructure = activeStructures.find(
    (s) => s.structureId === activeStructureId
  );

  const currentPool = useMemo(() => {
    if (!currentStructure) return [];
    const basePool =
      currentStructure.eventType === 'team' ? teamEntries : individualEntries;
    if (showAllPool) return basePool;
    return basePool.filter((e) =>
      currentStructure.sourceDivisionIds.includes(e.divisionId)
    );
  }, [currentStructure, individualEntries, teamEntries, showAllPool]);

  useEffect(() => {
    if (!currentStructure) return;
    setGroupsByStructure((prev) => {
      if (prev[currentStructure.structureId]) return prev;
      const gCount =
        currentStructure.stageMode === 'full_league'
          ? 1
          : Math.max(1, currentStructure.groupCount);
      return {
        ...prev,
        [currentStructure.structureId]: Array.from({ length: gCount }, (_, i) => ({
          groupId: `G${i + 1}`,
          groupName: gCount === 1 ? '풀리그' : `${i + 1}조`,
          entries: [],
        })),
      };
    });
    setPicked(null);
  }, [currentStructure]);

  const currentGroups = groupsByStructure[activeStructureId] || [];

  const assignedIds = useMemo(() => {
    const set = new Set();
    currentGroups.forEach((g) => g.entries.forEach((e) => set.add(e.id)));
    return set;
  }, [currentGroups]);

  const unassignedEntries = useMemo(
    () => currentPool.filter((e) => !assignedIds.has(e.id)),
    [currentPool, assignedIds]
  );

  const handleAutoMatch = () => {
    if (!currentStructure) return;
    const autoGroups = autoMatchEntriesToGroups(currentPool, currentStructure);
    setGroupsByStructure((prev) => ({
      ...prev,
      [currentStructure.structureId]: autoGroups,
    }));
    setPicked(null);
  };

  const handleClearGroups = () => {
    setGroupsByStructure((prev) => ({
      ...prev,
      [activeStructureId]: currentGroups.map((g) => ({ ...g, entries: [] })),
    }));
    setPicked(null);
  };

  const handleTapEntry = (entry, sourceGroupId) => {
    if (!picked) {
      setPicked({ entry, sourceGroupId });
      return;
    }
    if (picked.entry.id === entry.id) {
      setPicked(null);
      return;
    }
    if (picked.sourceGroupId && sourceGroupId && picked.sourceGroupId !== sourceGroupId) {
      const nextGroups = currentGroups.map((g) => {
        if (g.groupId === picked.sourceGroupId) {
          return {
            ...g,
            entries: g.entries.map((e) => (e.id === picked.entry.id ? entry : e)),
          };
        }
        if (g.groupId === sourceGroupId) {
          return {
            ...g,
            entries: g.entries.map((e) => (e.id === entry.id ? picked.entry : e)),
          };
        }
        return g;
      });
      setGroupsByStructure((prev) => ({ ...prev, [activeStructureId]: nextGroups }));
      setPicked(null);
      return;
    }
    setPicked({ entry, sourceGroupId });
  };

  const handleMoveToGroup = (targetGroupId) => {
    if (!picked) return;
    if (picked.sourceGroupId === targetGroupId) {
      setPicked(null);
      return;
    }

    const nextGroups = currentGroups.map((g) => {
      let nextEntries = g.entries.filter((e) => e.id !== picked.entry.id);
      if (g.groupId === targetGroupId) {
        nextEntries = [...nextEntries, picked.entry];
      }
      return { ...g, entries: nextEntries };
    });

    setGroupsByStructure((prev) => ({ ...prev, [activeStructureId]: nextGroups }));
    setPicked(null);
  };

  const handleRemoveToUnassigned = () => {
    if (!picked || !picked.sourceGroupId) return;
    const nextGroups = currentGroups.map((g) => ({
      ...g,
      entries: g.entries.filter((e) => e.id !== picked.entry.id),
    }));
    setGroupsByStructure((prev) => ({ ...prev, [activeStructureId]: nextGroups }));
    setPicked(null);
  };

  const persistAssignment = async () => {
    try {
      await setDoc(
        doc(db, 'tournaments', tournament.id, 'group_assignments', activeStructureId),
        {
          structure: currentStructure,
          groups: currentGroups,
          locked: true,
          updatedAt: serverTimestamp(),
        }
      );
      Alert.alert('매칭 확정', `${currentStructure.name} 조편성이 저장되었습니다.`);
      if (onConfirmMatches) onConfirmMatches(currentStructure, currentGroups);
    } catch (err) {
      Alert.alert('저장 오류', err.message);
    }
  };

  const handleConfirm = async () => {
    if (unassignedEntries.length > 0) {
      Alert.alert(
        '미배정 인원 확인',
        `아직 배정되지 않은 ${unassignedEntries.length}명(팀)이 있습니다. 그대로 확정하시겠습니까?`,
        [
          { text: '취소', style: 'cancel' },
          { text: '확정 진행', onPress: persistAssignment },
        ]
      );
      return;
    }
    await persistAssignment();
  };

  const renderEntryLabel = (entry) => {
    if (currentStructure?.eventType === 'team') {
      return `${entry.teamName} (합 ${entry.gradeSum ?? '-'}부)`;
    }
    return `${entry.name} (${getGradeLabel(entry.grade)}${entry.clubName ? ` · ${entry.clubName}` : ''})`;
  };

  if (!currentStructure) {
    return (
      <View style={styles.emptyBox}>
        <Text>활성화된 경기 구조가 없습니다. 1단계에서 부서를 확인해 주세요.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabBar}>
        {activeStructures.map((s) => {
          const active = s.structureId === activeStructureId;
          return (
            <TouchableOpacity
              key={s.structureId}
              style={[styles.tab, active && styles.tabActive]}
              onPress={() => setActiveStructureId(s.structureId)}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{s.name}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <View style={styles.toolbar}>
        <TouchableOpacity style={styles.autoBtn} onPress={handleAutoMatch}>
          <Text style={styles.autoBtnText}>부수·클럽 분산 자동 매칭</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.filterBtn, showAllPool && styles.filterBtnOn]}
          onPress={() => setShowAllPool((v) => !v)}
        >
          <Text style={[styles.filterBtnText, showAllPool && { color: '#FFF' }]}>
            {showAllPool ? '전체 신청자 표시 중' : '타 부서 신청자 보기'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.clearBtn} onPress={handleClearGroups}>
          <Text style={styles.clearBtnText}>비우기</Text>
        </TouchableOpacity>
      </View>

      {picked && (
        <View style={styles.pickedBanner}>
          <Text style={styles.pickedText}>
            선택됨: {renderEntryLabel(picked.entry)} — 이동할 조 또는 맞교환할 상대를 터치하세요.
          </Text>
          {picked.sourceGroupId && (
            <TouchableOpacity onPress={handleRemoveToUnassigned}>
              <Text style={styles.removeLink}>대기열로 빼기</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 90 }}>
        <View style={styles.poolCard}>
          <Text style={styles.poolTitle}>
            미배정 대기 ({unassignedEntries.length}
            {currentStructure.eventType === 'team' ? '팀' : '명'})
          </Text>
          <View style={styles.chipWrap}>
            {unassignedEntries.length === 0 ? (
              <Text style={styles.allDoneText}>모든 신청자가 배정되었습니다.</Text>
            ) : (
              unassignedEntries.map((entry) => {
                const isPicked = picked?.entry.id === entry.id;
                return (
                  <TouchableOpacity
                    key={entry.id}
                    style={[styles.entryChip, isPicked && styles.entryChipPicked]}
                    onPress={() => handleTapEntry(entry, null)}
                  >
                    <Text style={[styles.entryChipText, isPicked && styles.entryChipTextPicked]}>
                      {renderEntryLabel(entry)}
                    </Text>
                  </TouchableOpacity>
                );
              })
            )}
          </View>
        </View>

        {currentGroups.map((group) => (
          <View key={group.groupId} style={styles.groupCard}>
            <View style={styles.groupHeader}>
              <Text style={styles.groupTitle}>
                {group.groupName} ({group.entries.length}
                {currentStructure.eventType === 'team' ? '팀' : '명'})
              </Text>
              {picked && picked.sourceGroupId !== group.groupId && (
                <TouchableOpacity
                  style={styles.dropHereBtn}
                  onPress={() => handleMoveToGroup(group.groupId)}
                >
                  <Text style={styles.dropHereText}>+ 이 조에 넣기</Text>
                </TouchableOpacity>
              )}
            </View>

            {group.entries.length === 0 ? (
              <Text style={styles.emptyGroupText}>배정된 참가자가 없습니다.</Text>
            ) : (
              group.entries.map((entry, idx) => {
                const isPicked = picked?.entry.id === entry.id;
                return (
                  <TouchableOpacity
                    key={entry.id}
                    style={[styles.slotRow, isPicked && styles.slotRowPicked]}
                    onPress={() => handleTapEntry(entry, group.groupId)}
                  >
                    <Text style={styles.slotIndex}>{idx + 1}</Text>
                    <Text style={styles.slotName}>{renderEntryLabel(entry)}</Text>
                    <Text style={styles.swapHint}>
                      {picked && picked.entry.id !== entry.id && picked.sourceGroupId
                        ? '터치해 맞교환'
                        : '선택'}
                    </Text>
                  </TouchableOpacity>
                );
              })
            )}
          </View>
        ))}
      </ScrollView>

      <View style={styles.bottomBar}>
        <TouchableOpacity style={styles.confirmBtn} onPress={handleConfirm}>
          <Text style={styles.confirmBtnText}>
            {currentStructure.name} 매칭 확정 및 대진표 생성
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FA' },
  emptyBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  tabBar: { backgroundColor: '#FFF', maxHeight: 50, borderBottomWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 10 },
  tab: { paddingHorizontal: 14, paddingVertical: 12, marginRight: 6, borderBottomWidth: 2, borderColor: 'transparent' },
  tabActive: { borderColor: '#1D4ED8' },
  tabText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  tabTextActive: { color: '#1D4ED8', fontWeight: '700' },
  toolbar: { flexDirection: 'row', gap: 6, padding: 10, backgroundColor: '#FFF', borderBottomWidth: 1, borderColor: '#E2E8F0' },
  autoBtn: { flex: 1.4, backgroundColor: '#2563EB', paddingVertical: 9, borderRadius: 8, alignItems: 'center' },
  autoBtnText: { color: '#FFF', fontWeight: '700', fontSize: 12 },
  filterBtn: { flex: 1, backgroundColor: '#EDF2F7', paddingVertical: 9, borderRadius: 8, alignItems: 'center' },
  filterBtnOn: { backgroundColor: '#475569' },
  filterBtnText: { color: '#334155', fontWeight: '600', fontSize: 12 },
  clearBtn: { paddingHorizontal: 12, backgroundColor: '#FEE2E2', paddingVertical: 9, borderRadius: 8, justifyContent: 'center' },
  clearBtnText: { color: '#DC2626', fontWeight: '700', fontSize: 12 },
  pickedBanner: { backgroundColor: '#FEF3C7', paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pickedText: { flex: 1, fontSize: 12, fontWeight: '700', color: '#92400E' },
  removeLink: { fontSize: 12, fontWeight: '700', color: '#DC2626', marginLeft: 10 },
  poolCard: { backgroundColor: '#FFF', borderRadius: 12, padding: 12, marginBottom: 14, borderWidth: 1, borderColor: '#CBD5E0' },
  poolTitle: { fontSize: 14, fontWeight: '700', color: '#1E293B', marginBottom: 8 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  allDoneText: { fontSize: 12, color: '#16A34A', fontWeight: '600' },
  entryChip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E0' },
  entryChipPicked: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  entryChipText: { fontSize: 12, color: '#1E293B', fontWeight: '600' },
  entryChipTextPicked: { color: '#FFF' },
  groupCard: { backgroundColor: '#FFF', borderRadius: 12, padding: 12, marginBottom: 12, elevation: 1, borderWidth: 1, borderColor: '#E2E8F0' },
  groupHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  groupTitle: { fontSize: 15, fontWeight: '700', color: '#1E3A8A' },
  dropHereBtn: { backgroundColor: '#DCFCE7', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: '#22C55E' },
  dropHereText: { color: '#15803D', fontWeight: '700', fontSize: 12 },
  emptyGroupText: { fontSize: 12, color: '#94A3B8', paddingVertical: 6 },
  slotRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, paddingHorizontal: 8, borderRadius: 8, backgroundColor: '#F8FAFC', marginBottom: 6, borderWidth: 1, borderColor: '#E2E8F0' },
  slotRowPicked: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  slotIndex: { width: 22, fontWeight: '700', color: '#64748B' },
  slotName: { flex: 1, fontSize: 13, fontWeight: '600', color: '#1E293B' },
  swapHint: { fontSize: 11, color: '#2563EB', fontWeight: '600' },
  bottomBar: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 12, backgroundColor: '#FFF', borderTopWidth: 1, borderColor: '#E2E8F0' },
  confirmBtn: { backgroundColor: '#16A34A', paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
  confirmBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
});
