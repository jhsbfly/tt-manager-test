// src/team/MatchKnockoutSetupScreen.js
// v13.2 [구조화·매칭] 3단계: 본선 토너먼트 연동 설정 화면 (개인전 · 단체전 공용)
// - 예선 조편성 결과를 바탕으로 본선 부서(통합부 / 상위부·하위부 / 상·중·하 등)와 진출 순위 범위를 사전 설계
// - 저장 시 개인전 ind_divisions.tourneySessions 및 matchStructures.knockoutPresets에 자동 동기화
// - 대회보기에서 예선 리그 종료 시 설정대로 진출 명단이 자동 준비되며, 운영자 확인 후 대진표 확정

import React, { useState, useMemo, useEffect } from 'react';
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
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  TEAM_MATCH_FORMATS,
  buildInitialStructures,
  getDefaultKnockoutPresets,
  buildTourneySessionsFromPresets,
} from './teamDivisionUtils';
import {
  serializeTourneySessionsForFirestore,
  deserializeTourneySessionsFromFirestore,
} from '../../appUtils';

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

const calcBracketEstimate = (count) => {
  const n = Math.max(0, Number(count) || 0);
  if (n < 2) return { size: 0, byes: 0 };
  let size = 2;
  while (size < n && size < 256) size *= 2;
  return { size, byes: Math.max(0, size - n) };
};

const QUICK_PRESET_TEMPLATES = [
  {
    key: 'single_1_2',
    label: '🏆 단일 본선 (각 조 1~2위)',
    make: (fmt) => [{ id: 'tk1', name: '통합부', rankStart: 1, rankEnd: 2, formatId: fmt }],
  },
  {
    key: 'upper_lower',
    label: '🥇🥈 상위부(1~2위) + 하위부(3~4위)',
    make: (fmt) => [
      { id: 'tk1', name: '상위부', rankStart: 1, rankEnd: 2, formatId: fmt },
      { id: 'tk2', name: '하위부', rankStart: 3, rankEnd: 4, formatId: fmt },
    ],
  },
  {
    key: 'three_tier',
    label: '🥇🥈🥉 상(1~2위) · 중(3위) · 하(4위)',
    make: (fmt) => [
      { id: 'tk1', name: '상위부', rankStart: 1, rankEnd: 2, formatId: fmt },
      { id: 'tk2', name: '중위부', rankStart: 3, rankEnd: 3, formatId: fmt },
      { id: 'tk3', name: '하위부', rankStart: 4, rankEnd: 4, formatId: fmt },
    ],
  },
  {
    key: 'all_advance',
    label: '🏆 전원 진출 (각 조 1~4위)',
    make: (fmt) => [{ id: 'tk1', name: '통합부', rankStart: 1, rankEnd: 4, formatId: fmt }],
  },
];

export default function MatchKnockoutSetupScreen({
  db,
  tournament,
  structures = [],
  existingAssignmentsMap = {},
  onGoToPlay = null,
}) {
  const effectiveStructures = useMemo(() => {
    if (Array.isArray(structures) && structures.length > 0) return structures;
    if (Array.isArray(tournament?.divisions) && tournament.divisions.length > 0) {
      return buildInitialStructures(tournament.divisions, [], []);
    }
    return [];
  }, [structures, tournament?.divisions]);

  const activeStructures = useMemo(
    () => effectiveStructures.filter((s) => s && s.isActive !== false),
    [effectiveStructures]
  );

  const [selectedStructureId, setSelectedStructureId] = useState(
    activeStructures[0]?.structureId || null
  );

  useEffect(() => {
    if (
      activeStructures.length > 0 &&
      !activeStructures.some((s) => s.structureId === selectedStructureId)
    ) {
      setSelectedStructureId(activeStructures[0].structureId);
    }
  }, [activeStructures, selectedStructureId]);

  const [presetsByStructure, setPresetsByStructure] = useState(() => {
    const map = {};
    (effectiveStructures || []).forEach((s) => {
      if (s?.structureId) {
        map[s.structureId] = getDefaultKnockoutPresets(s);
      }
    });
    return map;
  });

  useEffect(() => {
    setPresetsByStructure((prev) => {
      let changed = false;
      const next = { ...prev };
      activeStructures.forEach((s) => {
        if (!next[s.structureId]) {
          next[s.structureId] = getDefaultKnockoutPresets(s);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [activeStructures]);

  const [saving, setSaving] = useState(false);

  const currentStructure =
    activeStructures.find((s) => s.structureId === selectedStructureId) ||
    activeStructures[0] ||
    null;

  if (!currentStructure) {
    return (
      <View style={styles.emptyBox}>
        <Text style={styles.emptyTxt}>
          활성화된 경기 부서가 없습니다. 먼저 1단계 [경기 구조화]에서 부서를 설정해 주세요.
        </Text>
      </View>
    );
  }

  const sid = currentStructure.structureId;
  const isTeam = currentStructure.eventType === 'team';
  const defaultFmt = currentStructure?.teamConfig?.formatId || 'BO3_SSS';
  const currentPresets = presetsByStructure[sid] || getDefaultKnockoutPresets(currentStructure);

  const assignedGroups = existingAssignmentsMap?.[sid]?.groups || [];
  const groupSizes =
    assignedGroups.length > 0
      ? assignedGroups.map((g) => (g.entries || []).length)
      : Array.from({ length: Math.max(1, Number(currentStructure.groupCount || 2)) }, () => 3);
  const groupCount = groupSizes.length;
  const totalAssignedEntries = groupSizes.reduce((acc, n) => acc + n, 0);

  const estimateEntriesForPreset = (preset) => {
    const rStart = Math.max(1, Number(preset.rankStart || 1));
    const rEnd = Math.max(rStart, Number(preset.rankEnd || rStart));
    let count = 0;
    groupSizes.forEach((sz) => {
      if (sz >= rStart) {
        count += Math.max(0, Math.min(sz, rEnd) - rStart + 1);
      }
    });
    return count;
  };

  const setCurrentPresets = (updater) => {
    setPresetsByStructure((prev) => {
      const cur = prev[sid] || getDefaultKnockoutPresets(currentStructure);
      const nextList = typeof updater === 'function' ? updater(cur) : updater;
      return { ...prev, [sid]: nextList };
    });
  };

  const handleApplyTemplate = (tpl) => {
    setCurrentPresets(tpl.make(defaultFmt));
  };

  const handleUpdatePreset = (idx, patch) => {
    setCurrentPresets((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const merged = { ...item, ...patch };
        const s = Math.max(1, Math.min(20, Number(merged.rankStart || 1)));
        const e = Math.max(s, Math.min(20, Number(merged.rankEnd || s)));
        return { ...merged, rankStart: s, rankEnd: e };
      })
    );
  };

  const handleAddPreset = () => {
    const lastEnd = currentPresets.reduce((acc, p) => Math.max(acc, Number(p.rankEnd || 2)), 0);
    const nextStart = Math.min(20, lastEnd + 1);
    const nextEnd = Math.min(20, nextStart + 1);
    setCurrentPresets((prev) => [
      ...prev,
      {
        id: `tk_${Date.now()}_${prev.length + 1}`,
        name: prev.length === 1 ? '하위부' : `본선 ${prev.length + 1}부`,
        rankStart: nextStart,
        rankEnd: nextEnd,
        formatId: defaultFmt,
      },
    ]);
  };

  const handleDeletePreset = (idx) => {
    if (currentPresets.length <= 1) {
      notify('안내', '최소 1개 이상의 본선 토너먼트 부서가 필요합니다.');
      return;
    }
    setCurrentPresets((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveAllKnockoutConfigs = async (moveToPlay = false) => {
    if (saving || !db || !tournament?.id) return;
    setSaving(true);
    try {
      const updatedStructures = (tournament?.matchStructures?.length ? tournament.matchStructures : effectiveStructures).map((s) => {
        if (!s?.structureId) return s;
        const list = presetsByStructure[s.structureId] || getDefaultKnockoutPresets(s);
        const cleanList = list.map((p, idx) => {
          const rs = Math.max(1, Number(p.rankStart || 1));
          const re = Math.max(rs, Number(p.rankEnd || rs));
          return {
            id: p.id || `tk${idx + 1}`,
            name: String(p.name || (idx === 0 ? '통합부' : `부서 ${idx + 1}`)).trim(),
            rankStart: rs,
            rankEnd: re,
            formatId: p.formatId || s?.teamConfig?.formatId || 'BO3_SSS',
          };
        });
        return {
          ...s,
          advancePerGroup: cleanList[0]?.rankEnd || s.advancePerGroup || 2,
          knockoutPresets: cleanList,
        };
      });

      await updateDoc(doc(db, 'tournaments', tournament.id), {
        matchStructures: updatedStructures,
        updatedAt: Date.now(),
      });

      for (const str of updatedStructures) {
        if (str.isActive === false || str.eventType !== 'individual' || str.stageMode === 'full_league') {
          continue;
        }
        const indRef = doc(db, 'tournaments', tournament.id, 'ind_divisions', str.structureId);
        const snap = await getDoc(indRef).catch(() => null);
        const existingSessions =
          snap && snap.exists()
            ? deserializeTourneySessionsFromFirestore(snap.data()?.tourneySessions)
            : [];
        const syncedSessions = buildTourneySessionsFromPresets(
          str.knockoutPresets || [],
          existingSessions
        );
        await setDoc(
          indRef,
          {
            structureId: str.structureId,
            divisionName: str.name || '',
            tourneySessions: serializeTourneySessionsForFirestore(syncedSessions),
            updatedAt: Date.now(),
          },
          { merge: true }
        );
      }

      notify(
        '본선 토너먼트 연동 설정 저장 완료',
        '예선 리그가 종료되면 [대회보기 → 본선 토너먼트] 화면에 설정된 부서(상위부·하위부 등)와 진출 명단이 자동 준비되며, 운영자 확인 후 대진표가 확정 생성됩니다.'
      );
      if (moveToPlay && onGoToPlay) {
        onGoToPlay();
      }
    } catch (err) {
      notify('저장 오류', err?.message || '본선 토너먼트 설정 저장 중 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.divBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {activeStructures.map((str) => {
            const active = str.structureId === sid;
            const isT = str.eventType === 'team';
            const presetCnt = (presetsByStructure[str.structureId] || getDefaultKnockoutPresets(str)).length;
            return (
              <TouchableOpacity
                key={str.structureId}
                style={[
                  styles.divChip,
                  active && (isT ? styles.divChipTeamOn : styles.divChipIndOn),
                ]}
                onPress={() => setSelectedStructureId(str.structureId)}
              >
                <Text style={[styles.divChipText, active && styles.divChipTextOn]}>
                  [{isT ? '단체' : '개인'}] {str.name} ({presetCnt}부)
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.heroCard}>
          <Text style={styles.heroTitle}>
            🏆 [{isTeam ? '단체전' : '개인전'}] {currentStructure.name} — 본선 토너먼트 연동 설정
          </Text>
          <Text style={styles.heroDesc}>
            예선 리그({assignedGroups.length > 0 ? `${groupCount}개 조 · ${totalAssignedEntries}${isTeam ? '팀' : '명'} 편성됨` : `예정 ${groupCount}개 조`})가 끝난 뒤 본선 토너먼트를 어떤 부서(통합부 / 상위부·하위부 등)와 순위 범위로 넘길지 미리 설정합니다.{'\n'}※ 예선이 끝나도 대진표가 바로 덮어써지지 않고, [대회보기 → 본선]에서 진출 명단을 확인한 뒤 확정 생성됩니다.
          </Text>
        </View>

        {currentStructure.stageMode === 'full_league' ? (
          <View style={styles.warnCard}>
            <Text style={styles.warnTitle}>ℹ️ 현재 부서는 [단일 풀리그] 방식입니다</Text>
            <Text style={styles.warnText}>
              단일 풀리그 부서는 별도의 본선 토너먼트 없이 예선 풀리그 최종 순위로 입상자가 결정됩니다. 본선 토너먼트를 운영하려면 1단계 [경기 구조화]에서 진행 방식을 예선 리그 + 본선 토너먼트로 변경해 주세요.
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>1. 본선 구성 빠른 프리셋 선택</Text>
              <View style={styles.templateGrid}>
                {QUICK_PRESET_TEMPLATES.map((tpl) => (
                  <TouchableOpacity
                    key={tpl.key}
                    style={styles.templateBtn}
                    onPress={() => handleApplyTemplate(tpl)}
                  >
                    <Text style={styles.templateBtnTxt}>{tpl.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>
                  2. 본선 토너먼트 부서별 진출 순위 설정 ({currentPresets.length}개 부서)
                </Text>
                <TouchableOpacity style={styles.addBtn} onPress={handleAddPreset}>
                  <Text style={styles.addBtnTxt}>+ 본선 부서 추가</Text>
                </TouchableOpacity>
              </View>

              {currentPresets.map((preset, idx) => {
                const estCount = estimateEntriesForPreset(preset);
                const est = calcBracketEstimate(estCount);
                return (
                  <View key={preset.id || `ko-${idx}`} style={styles.presetCard}>
                    <View style={styles.rowBetween}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <View style={[styles.indexBadge, isTeam && { backgroundColor: '#1E3A8A' }]}>
                          <Text style={styles.indexBadgeTxt}>{idx + 1}</Text>
                        </View>
                        <Text style={styles.presetSubTitle}>
                          {idx === 0 ? '기본(대표) 본선 부서' : `추가 본선 부서 #${idx + 1}`}
                        </Text>
                      </View>
                      {currentPresets.length > 1 && (
                        <TouchableOpacity onPress={() => handleDeletePreset(idx)}>
                          <Text style={styles.delTxt}>삭제</Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    <Text style={styles.fieldLabel}>본선 부서명 (예: 통합부, 상위부, 하위부)</Text>
                    <TextInput
                      style={styles.input}
                      value={preset.name}
                      onChangeText={(v) => handleUpdatePreset(idx, { name: v })}
                      placeholder="예: 상위부"
                      maxLength={20}
                    />

                    <View style={styles.rankRow}>
                      <Text style={styles.fieldLabel}>예선 조별 진출 순위 범위:</Text>
                      <View style={styles.rankStepperGroup}>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() =>
                            handleUpdatePreset(idx, { rankStart: Math.max(1, preset.rankStart - 1) })
                          }
                        >
                          <Text style={styles.stepTxt}>-</Text>
                        </TouchableOpacity>
                        <Text style={styles.rankVal}>{preset.rankStart}위</Text>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() =>
                            handleUpdatePreset(idx, { rankStart: Math.min(20, preset.rankStart + 1) })
                          }
                        >
                          <Text style={styles.stepTxt}>+</Text>
                        </TouchableOpacity>
                        <Text style={styles.tildeTxt}>~</Text>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() =>
                            handleUpdatePreset(idx, {
                              rankEnd: Math.max(preset.rankStart, preset.rankEnd - 1),
                            })
                          }
                        >
                          <Text style={styles.stepTxt}>-</Text>
                        </TouchableOpacity>
                        <Text style={styles.rankVal}>{preset.rankEnd}위</Text>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() =>
                            handleUpdatePreset(idx, { rankEnd: Math.min(20, preset.rankEnd + 1) })
                          }
                        >
                          <Text style={styles.stepTxt}>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {isTeam && (
                      <View style={{ marginTop: 8 }}>
                        <Text style={styles.fieldLabel}>이 본선 부서 경기 방식</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                          {Object.values(TEAM_MATCH_FORMATS).map((fmt) => {
                            const active = (preset.formatId || defaultFmt) === fmt.id;
                            return (
                              <TouchableOpacity
                                key={fmt.id}
                                style={[styles.fmtChip, active && styles.fmtChipOn]}
                                onPress={() => handleUpdatePreset(idx, { formatId: fmt.id })}
                              >
                                <Text style={[styles.fmtChipTxt, active && styles.fmtChipTxtOn]}>
                                  {fmt.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </ScrollView>
                      </View>
                    )}

                    <View style={styles.estimatePill}>
                      <Text style={styles.estimateTxt}>
                        📊 예상 본선 규모: 각 조 {preset.rankStart}~{preset.rankEnd}위 →{' '}
                        <Text style={{ fontWeight: '800', color: '#1D4ED8' }}>
                          약 {estCount}{isTeam ? '팀' : '명'}
                        </Text>
                        {est.size >= 2
                          ? ` → 자동 ${est.size}강 (부전승 ${est.byes}${isTeam ? '팀' : '명'})`
                          : ' (2팀/명 이상 필요)'}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.bottomBar}>
        <View style={styles.bottomInner}>
          <TouchableOpacity
            disabled={saving}
            style={[styles.saveBtn, saving && { opacity: 0.65 }]}
            onPress={() => handleSaveAllKnockoutConfigs(false)}
          >
            <Text style={styles.saveBtnTxt}>
              {saving ? '저장 중...' : '💾 본선 연동 설정 저장'}
            </Text>
          </TouchableOpacity>
          {onGoToPlay && (
            <TouchableOpacity
              disabled={saving}
              style={[styles.goPlayBtn, saving && { opacity: 0.65 }]}
              onPress={() => handleSaveAllKnockoutConfigs(true)}
            >
              <Text style={styles.goPlayBtnTxt}>저장 후 대회보기 →</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FA' },
  emptyBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  emptyTxt: { fontSize: 13.5, color: '#64748B', textAlign: 'center', lineHeight: 20 },
  divBar: { backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, paddingVertical: 8 },
  divChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC' },
  divChipIndOn: { backgroundColor: '#115E59', borderColor: '#115E59' },
  divChipTeamOn: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  divChipText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  divChipTextOn: { color: '#FFFFFF', fontWeight: '700' },
  scrollContent: { padding: 14, paddingBottom: 100, width: '100%', maxWidth: 960, alignSelf: 'center' },
  heroCard: { backgroundColor: '#0F172A', borderRadius: 14, padding: 16, marginBottom: 12 },
  heroTitle: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '800', marginBottom: 6 },
  heroDesc: { color: '#CBD5E1', fontSize: 12.5, lineHeight: 19 },
  warnCard: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FCD34D', borderRadius: 12, padding: 16 },
  warnTitle: { fontSize: 14, fontWeight: '800', color: '#B45309', marginBottom: 6 },
  warnText: { fontSize: 12.5, color: '#78350F', lineHeight: 19 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  sectionTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A', marginBottom: 10 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' },
  templateGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  templateBtn: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', paddingVertical: 9, paddingHorizontal: 12, borderRadius: 9 },
  templateBtnTxt: { fontSize: 12.5, fontWeight: '700', color: '#1E40AF' },
  addBtn: { backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#6EE7B7', paddingHorizontal: 11, paddingVertical: 6, borderRadius: 8 },
  addBtnTxt: { fontSize: 12, fontWeight: '800', color: '#047857' },
  presetCard: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, padding: 12, marginTop: 8 },
  indexBadge: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#0F766E', alignItems: 'center', justifyContent: 'center' },
  indexBadgeTxt: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  presetSubTitle: { fontSize: 12.5, fontWeight: '700', color: '#334155' },
  delTxt: { fontSize: 12, fontWeight: '700', color: '#DC2626' },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 5 },
  input: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, fontWeight: '700', color: '#0F172A', marginBottom: 10 },
  rankRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rankStepperGroup: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: { width: 30, height: 30, borderRadius: 7, backgroundColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  stepTxt: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  rankVal: { minWidth: 36, textAlign: 'center', fontSize: 13.5, fontWeight: '800', color: '#1D4ED8' },
  tildeTxt: { fontSize: 14, fontWeight: '800', color: '#64748B', marginHorizontal: 2 },
  fmtChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFFFFF', marginRight: 6 },
  fmtChipOn: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  fmtChipTxt: { fontSize: 11.5, fontWeight: '600', color: '#475569' },
  fmtChipTxtOn: { color: '#FFFFFF', fontWeight: '700' },
  estimatePill: { marginTop: 10, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 },
  estimateTxt: { fontSize: 12, color: '#334155', fontWeight: '600' },
  bottomBar: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderColor: '#E2E8F0', padding: 12 },
  bottomInner: { flexDirection: 'row', gap: 8, width: '100%', maxWidth: 960, alignSelf: 'center' },
  saveBtn: { flex: 1, backgroundColor: '#1E3A8A', paddingVertical: 13, borderRadius: 10, alignItems: 'center' },
  saveBtnTxt: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  goPlayBtn: { flex: 1, backgroundColor: '#059669', paddingVertical: 13, borderRadius: 10, alignItems: 'center' },
  goPlayBtnTxt: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
