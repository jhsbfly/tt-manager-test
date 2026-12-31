// src/team/MatchStructureScreen.js
// v10-2: 신청 선수가 0명이어도 부서가 기본 활성화되어 구조 개설 및 2단계 선수·팀 매칭으로 바로 진행 가능
import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  Platform,
  StyleSheet,
} from 'react-native';
import { doc, updateDoc } from 'firebase/firestore';
import TeamFormatBuilder from './TeamFormatBuilder';
import {
  MAX_GRADE,
  STAGE_MODES,
  TEAM_MATCH_FORMATS,
  getGradeLabel,
  getEffectiveTeamMinPlayers,
  buildInitialStructures,
  mergeStructures,
} from './teamDivisionUtils';

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

export default function MatchStructureScreen({
  db,
  tournament,
  individualEntries = [],
  teamEntries = [],
  onNextToMatching,
}) {
  const [structures, setStructures] = useState(() => {
    if (Array.isArray(tournament.matchStructures) && tournament.matchStructures.length > 0) {
      return tournament.matchStructures;
    }
    return buildInitialStructures(tournament.divisions, individualEntries, teamEntries);
  });
  const [selectedForMerge, setSelectedForMerge] = useState([]);

  const entryCounts = useMemo(() => {
    const map = {};
    structures.forEach((str) => {
      const pool = str.eventType === 'team' ? teamEntries : individualEntries;
      map[str.structureId] = pool.filter(
        (e) => e.status !== 'rejected' && str.sourceDivisionIds.includes(e.divisionId)
      ).length;
    });
    return map;
  }, [structures, individualEntries, teamEntries]);

  const toggleSelect = (str) => {
    setSelectedForMerge((prev) => {
      if (prev.includes(str.structureId)) {
        return prev.filter((id) => id !== str.structureId);
      }
      if (prev.length > 0) {
        const first = structures.find((s) => s.structureId === prev[0]);
        if (first && first.eventType !== str.eventType) {
          notify('병합 불가', '개인전과 단체전은 서로 병합할 수 없습니다.');
          return prev;
        }
      }
      return [...prev, str.structureId];
    });
  };

  const handleMergeSelected = () => {
    if (selectedForMerge.length < 2) {
      notify('안내', '병합할 부서를 2개 이상 선택해 주세요.');
      return;
    }
    setStructures((prev) => mergeStructures(prev, selectedForMerge));
    setSelectedForMerge([]);
  };

  // 신청 선수가 없어도 운영자가 1단계에서 개인부/단체부를 바로 추가 개설
  const handleAddQuickDivision = (eventType) => {
    const newDivId = `custom_${eventType}_${Date.now()}`;
    const newStr = {
      structureId: `str_${newDivId}`,
      sourceDivisionIds: [newDivId],
      name: eventType === 'team' ? '신규 단체전 (선수부~15부)' : '신규 개인전 (선수부~15부)',
      eventType,
      gender: 'mixed',
      minGrade: 0,
      maxGrade: MAX_GRADE,
      stageMode: 'league_knockout',
      groupCount: 2,
      advancePerGroup: 2,
      teamConfig:
        eventType === 'team'
          ? {
              minPlayers: 2,
              maxPlayers: 4,
              explicitMinPlayers: false,
              allowSoloRegistration: true,
              formatId: 'BO3_SSD',
              customSlots: ['singles', 'singles', 'doubles'],
              scoringMode: 'win_loss',
              singlesPoints: 1,
              doublesPoints: 2,
              stopOnDecided: true,
              gradeSumLimit: { enabled: false, minSum: null, maxSum: null, calcMode: 'top3' },
            }
          : null,
      isActive: true,
    };
    setStructures((prev) => [...prev, newStr]);
  };

  const updateStructure = (structureId, patch) => {
    setStructures((prev) =>
      prev.map((s) => (s.structureId === structureId ? { ...s, ...patch } : s))
    );
  };

  const handleResetFromOriginal = () => {
    setStructures(buildInitialStructures(tournament.divisions, individualEntries, teamEntries));
    setSelectedForMerge([]);
  };

  const handleSaveAndProceed = async () => {
    const activeCount = structures.filter((s) => s.isActive).length;
    if (activeCount === 0) {
      notify('확인', '최소 1개 이상의 부서를 활성화해야 2단계 매칭으로 이동할 수 있습니다.');
      return;
    }
    try {
      const syncedDivisions = Array.isArray(tournament?.divisions)
        ? tournament.divisions.map((div) => {
            if (div.eventType !== 'team') return div;
            const matchedStr = structures.find(
              (s) => s.eventType === 'team' && (s.sourceDivisionIds || []).includes(div.id)
            );
            if (!matchedStr?.teamConfig) return div;
            return {
              ...div,
              teamConfig: {
                ...(div.teamConfig || {}),
                ...matchedStr.teamConfig,
              },
            };
          })
        : tournament?.divisions;

      const updatePayload = {
        matchStructures: structures,
        updatedAt: Date.now(),
      };
      if (Array.isArray(syncedDivisions)) {
        updatePayload.divisions = syncedDivisions;
      }
      await updateDoc(doc(db, 'tournaments', tournament.id), updatePayload);
      if (onNextToMatching) onNextToMatching(structures);
    } catch (err) {
      notify('저장 오류', err.message);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <Text style={styles.heading}>1단계: 경기 구조화 (부서·방식 조정)</Text>
        <Text style={styles.subHint}>
          ※ 신청자가 0명인 부서도 활성화 상태로 개설되며, 2단계에서 공용 선수 DB로 바로 매칭할 수 있습니다.
        </Text>
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[styles.mergeBtn, selectedForMerge.length < 2 && styles.btnDisabled]}
            onPress={handleMergeSelected}
            disabled={selectedForMerge.length < 2}
          >
            <Text style={styles.mergeBtnText}>선택 부서 병합 ({selectedForMerge.length})</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.addDivBtn} onPress={() => handleAddQuickDivision('individual')}>
            <Text style={styles.addDivTxt}>+ 개인부 추가</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.addTeamBtn} onPress={() => handleAddQuickDivision('team')}>
            <Text style={styles.addTeamTxt}>+ 단체부 추가</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.resetBtn} onPress={handleResetFromOriginal}>
            <Text style={styles.resetBtnText}>초기화</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {structures.map((str) => {
          const count = entryCounts[str.structureId] || 0;
          const isSelected = selectedForMerge.includes(str.structureId);
          const isLowCount = count > 0 && count <= 3;

          return (
            <View
              key={str.structureId}
              style={[
                styles.card,
                isSelected && styles.cardSelected,
                !str.isActive && styles.cardInactive,
              ]}
            >
              <View style={styles.rowBetween}>
                <TouchableOpacity style={styles.checkWrap} onPress={() => toggleSelect(str)}>
                  <View style={[styles.checkbox, isSelected && styles.checkboxOn]}>
                    {isSelected && <Text style={styles.checkMark}>✓</Text>}
                  </View>
                  <Text style={styles.typeTag}>
                    {str.eventType === 'team' ? '단체전' : '개인전'} ·{' '}
                    {str.gender === 'mixed' ? '통합' : str.gender === 'male' ? '남자' : '여자'}
                  </Text>
                </TouchableOpacity>

                <View style={[styles.countBadge, isLowCount && styles.countWarn]}>
                  <Text style={[styles.countText, isLowCount && styles.countWarnText]}>
                    신청 {count}{str.eventType === 'team' ? '팀' : '명'}
                    {count === 0 ? ' (DB 직접 매칭 가능)' : isLowCount ? ' (조정 권장)' : ''}
                  </Text>
                </View>
              </View>

              <TextInput
                style={styles.input}
                value={str.name}
                onChangeText={(v) => updateStructure(str.structureId, { name: v })}
              />

              <Text style={styles.metaText}>
                부수 범위: {getGradeLabel(str.minGrade)} ~ {getGradeLabel(str.maxGrade)}
                {str.sourceDivisionIds.length > 1
                  ? ` (${str.sourceDivisionIds.length}개 부서 병합됨)`
                  : ''}
              </Text>

              <View style={styles.chipRow}>
                {Object.values(STAGE_MODES).map((mode) => (
                  <TouchableOpacity
                    key={mode.id}
                    style={[styles.chip, str.stageMode === mode.id && styles.chipActive]}
                    onPress={() =>
                      updateStructure(str.structureId, {
                        stageMode: mode.id,
                        groupCount: mode.id === 'full_league' ? 1 : Math.max(1, str.groupCount),
                      })
                    }
                  >
                    <Text style={[styles.chipText, str.stageMode === mode.id && styles.chipTextActive]}>
                      {mode.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {str.stageMode === 'league_knockout' && (
                <View style={styles.stepperGroup}>
                  <View style={styles.stepperBox}>
                    <Text style={styles.smallLabel}>예선 조 개수</Text>
                    <View style={styles.stepperRow}>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          updateStructure(str.structureId, {
                            groupCount: Math.max(1, str.groupCount - 1),
                          })
                        }
                      >
                        <Text style={styles.stepTxt}>-</Text>
                      </TouchableOpacity>
                      <Text style={styles.stepVal}>{str.groupCount}개 조</Text>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          updateStructure(str.structureId, {
                            groupCount: str.groupCount + 1,
                          })
                        }
                      >
                        <Text style={styles.stepTxt}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.stepperBox}>
                    <Text style={styles.smallLabel}>조당 본선 진출</Text>
                    <View style={styles.stepperRow}>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          updateStructure(str.structureId, {
                            advancePerGroup: Math.max(1, str.advancePerGroup - 1),
                          })
                        }
                      >
                        <Text style={styles.stepTxt}>-</Text>
                      </TouchableOpacity>
                      <Text style={styles.stepVal}>상위 {str.advancePerGroup}</Text>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          updateStructure(str.structureId, {
                            advancePerGroup: Math.min(4, str.advancePerGroup + 1),
                          })
                        }
                      >
                        <Text style={styles.stepTxt}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              )}

              {str.eventType === 'team' && str.teamConfig && (
                <View style={{ marginTop: 8 }}>
                  <View style={[styles.stepperGroup, { marginBottom: 8 }]}>
                    <View style={styles.stepperBox}>
                      <Text style={styles.smallLabel}>팀 최소 인원</Text>
                      <View style={styles.stepperRow}>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => {
                            const curMin = getEffectiveTeamMinPlayers(str);
                            const nextMin = Math.max(2, curMin - 1);
                            updateStructure(str.structureId, {
                              teamConfig: {
                                ...str.teamConfig,
                                minPlayers: nextMin,
                                maxPlayers: Math.max(nextMin, str.teamConfig.maxPlayers || 4),
                                explicitMinPlayers: true,
                              },
                            });
                          }}
                        >
                          <Text style={styles.stepTxt}>-</Text>
                        </TouchableOpacity>
                        <Text style={styles.stepVal}>{getEffectiveTeamMinPlayers(str)}명</Text>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => {
                            const curMin = getEffectiveTeamMinPlayers(str);
                            const nextMin = Math.min(6, curMin + 1);
                            updateStructure(str.structureId, {
                              teamConfig: {
                                ...str.teamConfig,
                                minPlayers: nextMin,
                                maxPlayers: Math.max(nextMin, str.teamConfig.maxPlayers || 4),
                                explicitMinPlayers: true,
                              },
                            });
                          }}
                        >
                          <Text style={styles.stepTxt}>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={styles.stepperBox}>
                      <Text style={styles.smallLabel}>팀 최대 인원</Text>
                      <View style={styles.stepperRow}>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => {
                            const minP = getEffectiveTeamMinPlayers(str);
                            const nextMax = Math.max(minP, (str.teamConfig.maxPlayers || 4) - 1);
                            updateStructure(str.structureId, {
                              teamConfig: { ...str.teamConfig, maxPlayers: nextMax },
                            });
                          }}
                        >
                          <Text style={styles.stepTxt}>-</Text>
                        </TouchableOpacity>
                        <Text style={styles.stepVal}>{str.teamConfig.maxPlayers || 4}명</Text>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => {
                            const nextMax = Math.min(8, (str.teamConfig.maxPlayers || 4) + 1);
                            updateStructure(str.structureId, {
                              teamConfig: { ...str.teamConfig, maxPlayers: nextMax },
                            });
                          }}
                        >
                          <Text style={styles.stepTxt}>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.fmtChip,
                      { alignSelf: 'flex-start', marginBottom: 8 },
                      str.teamConfig.allowSoloRegistration !== false && styles.chipActive,
                    ]}
                    onPress={() =>
                      updateStructure(str.structureId, {
                        teamConfig: {
                          ...str.teamConfig,
                          allowSoloRegistration: str.teamConfig.allowSoloRegistration === false,
                        },
                      })
                    }
                  >
                    <Text
                      style={[
                        styles.chipText,
                        str.teamConfig.allowSoloRegistration !== false && styles.chipTextActive,
                      ]}
                    >
                      {str.teamConfig.allowSoloRegistration !== false
                        ? '✓ 팀명·팀원 미입력(개인) 신청 허용 ON'
                        : '팀명·팀원 미입력(개인) 신청 OFF'}
                    </Text>
                  </TouchableOpacity>

                  <Text style={styles.smallLabel}>단체전 경기 구성 · 승패제/승점제 (현장 조정)</Text>
                  <TeamFormatBuilder
                    compact
                    teamConfig={str.teamConfig}
                    onChange={(patch) =>
                      updateStructure(str.structureId, {
                        teamConfig: { ...str.teamConfig, ...patch },
                      })
                    }
                  />
                  <TouchableOpacity
                    style={[
                      styles.fmtChip,
                      { alignSelf: 'flex-start', marginTop: 4 },
                      str.teamConfig.stopOnDecided !== false && styles.chipActive,
                    ]}
                    onPress={() =>
                      updateStructure(str.structureId, {
                        teamConfig: {
                          ...str.teamConfig,
                          stopOnDecided: str.teamConfig.stopOnDecided === false,
                        },
                      })
                    }
                  >
                    <Text
                      style={[
                        styles.chipText,
                        str.teamConfig.stopOnDecided !== false && styles.chipTextActive,
                      ]}
                    >
                      {str.teamConfig.stopOnDecided !== false
                        ? '✓ 승부 확정 시 잔여 경기 자동 생략 ON'
                        : '전 경기 모두 진행 (자동 생략 OFF)'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              <TouchableOpacity
                style={styles.toggleActiveBtn}
                onPress={() =>
                  updateStructure(str.structureId, { isActive: !str.isActive })
                }
              >
                <Text style={styles.toggleActiveText}>
                  {str.isActive ? '✅ 이 부서 운영 중 (클릭 시 제외)' : '제외된 부서 (클릭 시 다시 활성화)'}
                </Text>
              </TouchableOpacity>
            </View>
          );
        })}
      </ScrollView>

      <View style={styles.bottomBar}>
        <TouchableOpacity style={styles.nextBtn} onPress={handleSaveAndProceed}>
          <Text style={styles.nextBtnText}>구조 저장 후 2단계(선수·팀 매칭)로 이동 →</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FA' },
  topBar: { backgroundColor: '#FFF', padding: 14, borderBottomWidth: 1, borderColor: '#E2E8F0' },
  heading: { fontSize: 18, fontWeight: '700', color: '#1A202C', marginBottom: 4 },
  subHint: { fontSize: 12, color: '#475569', marginBottom: 8 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  mergeBtn: { backgroundColor: '#7C3AED', paddingHorizontal: 11, paddingVertical: 8, borderRadius: 8 },
  btnDisabled: { backgroundColor: '#CBD5E0' },
  mergeBtnText: { color: '#FFF', fontWeight: '700', fontSize: 12.5 },
  addDivBtn: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8 },
  addDivTxt: { color: '#1D4ED8', fontWeight: '700', fontSize: 12.5 },
  addTeamBtn: { backgroundColor: '#F3E8FF', borderWidth: 1, borderColor: '#D8B4FE', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8 },
  addTeamTxt: { color: '#7C3AED', fontWeight: '700', fontSize: 12.5 },
  resetBtn: { backgroundColor: '#EDF2F7', paddingHorizontal: 11, paddingVertical: 8, borderRadius: 8 },
  resetBtnText: { color: '#334155', fontWeight: '600', fontSize: 12.5 },
  scrollContent: { padding: 14, paddingBottom: 90, width: '100%', maxWidth: 960, alignSelf: 'center' },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 1.5, borderColor: '#E2E8F0' },
  cardSelected: { borderColor: '#7C3AED', backgroundColor: '#FAF5FF' },
  cardInactive: { opacity: 0.45 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  checkWrap: { flexDirection: 'row', alignItems: 'center' },
  checkbox: { width: 20, height: 20, borderRadius: 4, borderWidth: 2, borderColor: '#7C3AED', marginRight: 8, justifyContent: 'center', alignItems: 'center' },
  checkboxOn: { backgroundColor: '#7C3AED' },
  checkMark: { color: '#FFF', fontWeight: '700', fontSize: 12 },
  typeTag: { fontSize: 13, fontWeight: '700', color: '#334155' },
  countBadge: { backgroundColor: '#DBEAFE', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  countWarn: { backgroundColor: '#FEF3C7' },
  countText: { color: '#1D4ED8', fontWeight: '700', fontSize: 11.5 },
  countWarnText: { color: '#B45309' },
  input: { borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, fontWeight: '700', backgroundColor: '#FFF', marginBottom: 6 },
  metaText: { fontSize: 12, color: '#64748B', marginBottom: 8 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 4 },
  chip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF' },
  fmtChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF', marginRight: 6 },
  chipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  chipText: { fontSize: 12, color: '#475569', fontWeight: '600' },
  chipTextActive: { color: '#FFF', fontWeight: '700' },
  stepperGroup: { flexDirection: 'row', gap: 12, marginTop: 10, backgroundColor: '#F8FAFC', padding: 10, borderRadius: 8 },
  stepperBox: { flex: 1 },
  smallLabel: { fontSize: 12, color: '#475568', marginBottom: 4 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepBtn: { width: 30, height: 30, borderRadius: 6, backgroundColor: '#E2E8F0', justifyContent: 'center', alignItems: 'center' },
  stepTxt: { fontSize: 16, fontWeight: '700' },
  stepVal: { fontWeight: '700', color: '#1E3A8A', minWidth: 52, textAlign: 'center' },
  toggleActiveBtn: { marginTop: 10, alignItems: 'flex-end' },
  toggleActiveText: { fontSize: 12, color: '#2563EB', fontWeight: '600', textDecorationLine: 'underline' },
  bottomBar: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 12, backgroundColor: '#FFF', borderTopWidth: 1, borderColor: '#E2E8F0' },
  nextBtn: { backgroundColor: '#1D4ED8', paddingVertical: 14, borderRadius: 10, alignItems: 'center', maxWidth: 960, width: '100%', alignSelf: 'center' },
  nextBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
});
