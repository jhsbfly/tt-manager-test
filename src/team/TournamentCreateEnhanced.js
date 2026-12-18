// src/team/TournamentCreateEnhanced.js
import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  Alert,
  StyleSheet,
} from 'react-native';
import { collection, doc, setDoc } from 'firebase/firestore';
import {
  createDefaultTourneyDetails,
  createDefaultLeagueSessions,
  createDefaultTourneySessions,
  serializeTourneySessionsForFirestore,
} from '../../appUtils';
import {
  MAX_GRADE,
  GENDER_MODES,
  DIVISION_GENDERS,
  TEAM_MATCH_FORMATS,
  getGradeLabel,
} from './teamDivisionUtils';
import { AUTO_LOCK_OPTIONS, DEFAULT_AUTO_LOCK_MINUTES } from './teamLockUtils';

const uid = () => `div_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

export default function TournamentCreateEnhanced({ db, authUser = null, onCreated, onCancel = null }) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [enableIndividual, setEnableIndividual] = useState(true);
  const [enableTeam, setEnableTeam] = useState(true);
  const [allowSelfScoring, setAllowSelfScoring] = useState(true);
  const [autoLockMinutes, setAutoLockMinutes] = useState(DEFAULT_AUTO_LOCK_MINUTES);
  const [genderMode, setGenderMode] = useState(GENDER_MODES.SEPARATED);

  const [individualDivisions, setIndividualDivisions] = useState([
    { id: uid(), eventType: 'individual', name: '남자 개인전 (선수부~6부)', gender: 'male', minGrade: 0, maxGrade: 6 },
    { id: uid(), eventType: 'individual', name: '남자 개인전 (7부~9부)', gender: 'male', minGrade: 7, maxGrade: 9 },
    { id: uid(), eventType: 'individual', name: '여자 개인전 (선수부~6부)', gender: 'female', minGrade: 0, maxGrade: 6 },
  ]);

  const [teamDivisions, setTeamDivisions] = useState([
    {
      id: uid(),
      eventType: 'team',
      name: '통합 단체전 (선수부~15부)',
      gender: 'mixed',
      minGrade: 0,
      maxGrade: MAX_GRADE,
      teamConfig: {
        minPlayers: 3,
        maxPlayers: 4,
        formatId: 'BO3_SDS',
        stopOnDecided: true,
        gradeSumLimit: {
          enabled: true,
          minSum: '15',
          maxSum: '',
          calcMode: 'top3',
        },
      },
    },
  ]);

  const handleGenderModeChange = (mode) => {
    setGenderMode(mode);
    if (mode === GENDER_MODES.MIXED) {
      setIndividualDivisions((prev) =>
        prev.map((d) => ({
          ...d,
          gender: 'mixed',
          name: `통합 개인전 (${getGradeLabel(d.minGrade)}~${getGradeLabel(d.maxGrade)})`,
        }))
      );
      setTeamDivisions((prev) =>
        prev.map((d) => ({
          ...d,
          gender: 'mixed',
          name: `통합 단체전 (${getGradeLabel(d.minGrade)}~${getGradeLabel(d.maxGrade)})`,
        }))
      );
    }
  };

  const addIndividualDivision = () => {
    const defaultGender = genderMode === GENDER_MODES.MIXED ? 'mixed' : 'male';
    const genderTxt = defaultGender === 'mixed' ? '통합' : '남자';
    setIndividualDivisions((prev) => [
      ...prev,
      {
        id: uid(),
        eventType: 'individual',
        name: `${genderTxt} 개인전 (10부~15부)`,
        gender: defaultGender,
        minGrade: 10,
        maxGrade: MAX_GRADE,
      },
    ]);
  };

  const addTeamDivision = () => {
    const defaultGender = genderMode === GENDER_MODES.MIXED ? 'mixed' : 'male';
    const genderTxt = defaultGender === 'mixed' ? '통합' : '남자';
    setTeamDivisions((prev) => [
      ...prev,
      {
        id: uid(),
        eventType: 'team',
        name: `${genderTxt} 단체전 (선수부~9부)`,
        gender: defaultGender,
        minGrade: 0,
        maxGrade: 9,
        teamConfig: {
          minPlayers: 3,
          maxPlayers: 4,
          formatId: 'BO5_SSDSS',
          stopOnDecided: true,
          gradeSumLimit: {
            enabled: false,
            minSum: '15',
            maxSum: '',
            calcMode: 'top3',
          },
        },
      },
    ]);
  };

  const updateDiv = (setter, id, patch) => {
    setter((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const updateTeamConfig = (id, patch) => {
    setTeamDivisions((prev) =>
      prev.map((d) =>
        d.id === id ? { ...d, teamConfig: { ...d.teamConfig, ...patch } } : d
      )
    );
  };

  const updateTeamSumLimit = (id, patch) => {
    setTeamDivisions((prev) =>
      prev.map((d) =>
        d.id === id
          ? {
              ...d,
              teamConfig: {
                ...d.teamConfig,
                gradeSumLimit: { ...d.teamConfig.gradeSumLimit, ...patch },
              },
            }
          : d
      )
    );
  };

  const GradeStepper = ({ label, value, onChange }) => (
    <View style={styles.stepperRow}>
      <Text style={styles.smallLabel}>{label}</Text>
      <View style={styles.stepperControls}>
        <TouchableOpacity
          style={styles.stepBtn}
          onPress={() => onChange(Math.max(0, value - 1))}
        >
          <Text style={styles.stepBtnText}>-</Text>
        </TouchableOpacity>
        <Text style={styles.gradeBadge}>{getGradeLabel(value)}</Text>
        <TouchableOpacity
          style={styles.stepBtn}
          onPress={() => onChange(Math.min(MAX_GRADE, value + 1))}
        >
          <Text style={styles.stepBtnText}>+</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const handleSaveTournament = async () => {
    if (!title.trim()) {
      Alert.alert('확인', '대회명을 입력해 주세요.');
      return;
    }
    if (!enableIndividual && !enableTeam) {
      Alert.alert('확인', '개인전 또는 단체전 중 최소 하나는 선택해야 합니다.');
      return;
    }

    const divisions = [
      ...(enableIndividual ? individualDivisions : []),
      ...(enableTeam
        ? teamDivisions.map((td) => ({
            ...td,
            teamConfig: {
              ...td.teamConfig,
              gradeSumLimit: {
                ...td.teamConfig.gradeSumLimit,
                minSum: td.teamConfig.gradeSumLimit.minSum === '' ? null : Number(td.teamConfig.gradeSumLimit.minSum),
                maxSum: td.teamConfig.gradeSumLimit.maxSum === '' ? null : Number(td.teamConfig.gradeSumLimit.maxSum),
              },
            },
          }))
        : []),
    ];

    try {
      const newId = `tourney_${Date.now()}`;
      const cleanTitle = title.trim();
      const cleanDate = date.trim();
      const baseDetails = createDefaultTourneyDetails();
      await setDoc(doc(db, 'tournaments', newId), {
        name: cleanTitle,
        title: cleanTitle,
        date: cleanDate,
        details: {
          ...baseDetails,
          eventDate: cleanDate,
          allowPlayerSelfScore: allowSelfScoring,
          allowLeagueSelfScore: allowSelfScoring,
          allowTourneySelfScore: allowSelfScoring,
          selfScoreLockMinutes: Number(autoLockMinutes) || 0,
        },
        registrations: [],
        leagueSessions: createDefaultLeagueSessions(),
        tourneySessions: serializeTourneySessionsForFirestore(createDefaultTourneySessions()),
        rankingSystem: 'wins',
        savedBrackets: [],
        enableIndividual,
        enableTeam,
        allowSelfScoring,
        autoLockMinutes: Number(autoLockMinutes) || 0,
        genderMode,
        divisions,
        isClosed: false,
        status: 'registration_open',
        createdBy: authUser?.email || authUser?.uid || 'admin',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      Alert.alert('개설 완료', '대회가 정상적으로 개설되었습니다.');
      if (onCreated) onCreated(newId);
    } catch (err) {
      Alert.alert('저장 오류', err.message);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <Text style={[styles.heading, { marginBottom: 0 }]}>대회 개설 (개인전 · 단체전 통합)</Text>
        {onCancel && (
          <TouchableOpacity onPress={onCancel} style={{ paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#E2E8F0', borderRadius: 8 }}>
            <Text style={{ fontWeight: '700', color: '#334155', fontSize: 13 }}>닫기</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>1. 기본 정보</Text>
        <TextInput
          style={styles.input}
          placeholder="대회명 (예: 제1회 부여군수배 오픈 탁구대회)"
          value={title}
          onChangeText={setTitle}
        />
        <TextInput
          style={styles.input}
          placeholder="대회 일자 (예: 2027-03-15)"
          value={date}
          onChangeText={setDate}
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>2. 경기 종목 · 성별 · 점수 자동 잠금</Text>

        <View style={styles.rowBetween}>
          <Text style={styles.label}>개인전 개설 (참가자 체크 가능)</Text>
          <Switch value={enableIndividual} onValueChange={setEnableIndividual} />
        </View>
        <View style={styles.rowBetween}>
          <Text style={styles.label}>단체전 개설 (참가자 체크 가능)</Text>
          <Switch value={enableTeam} onValueChange={setEnableTeam} />
        </View>
        <View style={styles.rowBetween}>
          <Text style={styles.label}>참가자 PIN 셀프 점수 입력 허용</Text>
          <Switch value={allowSelfScoring} onValueChange={setAllowSelfScoring} />
        </View>

        {/* v9-1: 대회별 자동 잠금 시간 설정 (끄기 / 3분 / 5분 / 10분) */}
        <Text style={[styles.label, { marginTop: 10 }]}>
          ⏱️ 최초 점수 입력 후 자동 잠금 시간 (참가자 수정 제한)
        </Text>
        <View style={styles.chipRow}>
          {AUTO_LOCK_OPTIONS.map((opt) => (
            <TouchableOpacity
              key={opt.minutes}
              style={[styles.chip, autoLockMinutes === opt.minutes && styles.chipActive]}
              onPress={() => setAutoLockMinutes(opt.minutes)}
            >
              <Text style={[styles.chipText, autoLockMinutes === opt.minutes && styles.chipTextActive]}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={[styles.label, { marginTop: 10 }]}>성별 운영 방식</Text>
        <View style={styles.chipRow}>
          <TouchableOpacity
            style={[styles.chip, genderMode === GENDER_MODES.SEPARATED && styles.chipActive]}
            onPress={() => handleGenderModeChange(GENDER_MODES.SEPARATED)}
          >
            <Text style={[styles.chipText, genderMode === GENDER_MODES.SEPARATED && styles.chipTextActive]}>
              남녀 분리 (남자부 / 여자부)
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.chip, genderMode === GENDER_MODES.MIXED && styles.chipActive]}
            onPress={() => handleGenderModeChange(GENDER_MODES.MIXED)}
          >
            <Text style={[styles.chipText, genderMode === GENDER_MODES.MIXED && styles.chipTextActive]}>
              남녀 통합 (혼합 진행)
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {enableIndividual && (
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>3. 개인전 부수별 범위 설정 (선수부~15부)</Text>
            <TouchableOpacity style={styles.addBtn} onPress={addIndividualDivision}>
              <Text style={styles.addBtnText}>+ 부서 추가</Text>
            </TouchableOpacity>
          </View>

          {individualDivisions.map((div) => (
            <View key={div.id} style={styles.subCard}>
              <View style={styles.rowBetween}>
                <TextInput
                  style={[styles.input, { flex: 1, marginBottom: 6 }]}
                  value={div.name}
                  onChangeText={(v) => updateDiv(setIndividualDivisions, div.id, { name: v })}
                />
                <TouchableOpacity
                  onPress={() =>
                    setIndividualDivisions((prev) => prev.filter((d) => d.id !== div.id))
                  }
                >
                  <Text style={styles.deleteText}>삭제</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.chipRow}>
                {DIVISION_GENDERS.map((g) => (
                  <TouchableOpacity
                    key={g.value}
                    style={[styles.smallChip, div.gender === g.value && styles.chipActive]}
                    onPress={() => updateDiv(setIndividualDivisions, div.id, { gender: g.value })}
                  >
                    <Text style={[styles.smallChipText, div.gender === g.value && styles.chipTextActive]}>
                      {g.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.rangeRow}>
                <GradeStepper
                  label="최고 부수"
                  value={div.minGrade}
                  onChange={(v) =>
                    updateDiv(setIndividualDivisions, div.id, {
                      minGrade: Math.min(v, div.maxGrade),
                    })
                  }
                />
                <GradeStepper
                  label="최저 부수"
                  value={div.maxGrade}
                  onChange={(v) =>
                    updateDiv(setIndividualDivisions, div.id, {
                      maxGrade: Math.max(v, div.minGrade),
                    })
                  }
                />
              </View>
            </View>
          ))}
        </View>
      )}

      {enableTeam && (
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>4. 단체전 부수·방식·합산제한 설정</Text>
            <TouchableOpacity style={styles.addBtn} onPress={addTeamDivision}>
              <Text style={styles.addBtnText}>+ 단체부 추가</Text>
            </TouchableOpacity>
          </View>

          {teamDivisions.map((div) => {
            const cfg = div.teamConfig;
            const sumCfg = cfg.gradeSumLimit;
            return (
              <View key={div.id} style={styles.subCard}>
                <View style={styles.rowBetween}>
                  <TextInput
                    style={[styles.input, { flex: 1, marginBottom: 6 }]}
                    value={div.name}
                    onChangeText={(v) => updateDiv(setTeamDivisions, div.id, { name: v })}
                  />
                  <TouchableOpacity
                    onPress={() => setTeamDivisions((prev) => prev.filter((d) => d.id !== div.id))}
                  >
                    <Text style={styles.deleteText}>삭제</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.chipRow}>
                  {DIVISION_GENDERS.map((g) => (
                    <TouchableOpacity
                      key={g.value}
                      style={[styles.smallChip, div.gender === g.value && styles.chipActive]}
                      onPress={() => updateDiv(setTeamDivisions, div.id, { gender: g.value })}
                    >
                      <Text style={[styles.smallChipText, div.gender === g.value && styles.chipTextActive]}>
                        {g.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <View style={styles.rangeRow}>
                  <GradeStepper
                    label="허용 최고"
                    value={div.minGrade}
                    onChange={(v) =>
                      updateDiv(setTeamDivisions, div.id, { minGrade: Math.min(v, div.maxGrade) })
                    }
                  />
                  <GradeStepper
                    label="허용 최저"
                    value={div.maxGrade}
                    onChange={(v) =>
                      updateDiv(setTeamDivisions, div.id, { maxGrade: Math.max(v, div.minGrade) })
                    }
                  />
                </View>

                <Text style={styles.smallLabel}>경기 방식 (3전 2선승 / 5전 3선승)</Text>
                <View style={[styles.chipRow, { flexWrap: 'wrap' }]}>
                  {Object.values(TEAM_MATCH_FORMATS).map((fmt) => (
                    <TouchableOpacity
                      key={fmt.id}
                      style={[styles.smallChip, cfg.formatId === fmt.id && styles.chipActive]}
                      onPress={() => updateTeamConfig(div.id, { formatId: fmt.id })}
                    >
                      <Text style={[styles.smallChipText, cfg.formatId === fmt.id && styles.chipTextActive]}>
                        {fmt.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <View style={styles.rowBetween}>
                  <Text style={styles.smallLabel}>승부 확정 시 잔여 경기 자동 생략 (예: 2:0, 3:0)</Text>
                  <Switch
                    value={cfg.stopOnDecided}
                    onValueChange={(v) => updateTeamConfig(div.id, { stopOnDecided: v })}
                  />
                </View>

                <View style={[styles.rowBetween, { marginTop: 8 }]}>
                  <Text style={styles.label}>팀 부수 합산 제한 사용</Text>
                  <Switch
                    value={sumCfg.enabled}
                    onValueChange={(v) => updateTeamSumLimit(div.id, { enabled: v })}
                  />
                </View>

                {sumCfg.enabled && (
                  <View style={styles.sumLimitBox}>
                    <View style={styles.chipRow}>
                      <TouchableOpacity
                        style={[styles.smallChip, sumCfg.calcMode === 'top3' && styles.chipActive]}
                        onPress={() => updateTeamSumLimit(div.id, { calcMode: 'top3' })}
                      >
                        <Text style={[styles.smallChipText, sumCfg.calcMode === 'top3' && styles.chipTextActive]}>
                          상위 3명 합산 기준
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.smallChip, sumCfg.calcMode === 'all' && styles.chipActive]}
                        onPress={() => updateTeamSumLimit(div.id, { calcMode: 'all' })}
                      >
                        <Text style={[styles.smallChipText, sumCfg.calcMode === 'all' && styles.chipTextActive]}>
                          등록 전원 합산
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View style={styles.rangeRow}>
                      <View style={{ flex: 1, marginRight: 6 }}>
                        <Text style={styles.smallLabel}>최소 합산 (이상)</Text>
                        <TextInput
                          style={styles.input}
                          keyboardType="numeric"
                          placeholder="예: 15"
                          value={String(sumCfg.minSum ?? '')}
                          onChangeText={(v) => updateTeamSumLimit(div.id, { minSum: v })}
                        />
                      </View>
                      <View style={{ flex: 1, marginLeft: 6 }}>
                        <Text style={styles.smallLabel}>최대 합산 (이하·선택)</Text>
                        <TextInput
                          style={styles.input}
                          keyboardType="numeric"
                          placeholder="제한 없음"
                          value={String(sumCfg.maxSum ?? '')}
                          onChangeText={(v) => updateTeamSumLimit(div.id, { maxSum: v })}
                        />
                      </View>
                    </View>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      <TouchableOpacity style={styles.submitBtn} onPress={handleSaveTournament}>
        <Text style={styles.submitBtnText}>대회 개설 완료</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FA', padding: 14 },
  heading: { fontSize: 20, fontWeight: '700', marginBottom: 12, color: '#1A202C' },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, marginBottom: 14, elevation: 2 },
  subCard: { backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, marginTop: 10, borderWidth: 1, borderColor: '#E2E8F0' },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#2D3748', marginBottom: 8 },
  label: { fontSize: 14, fontWeight: '600', color: '#2D3748' },
  smallLabel: { fontSize: 12, color: '#4A5568', marginVertical: 4 },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8, fontSize: 14 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 4 },
  chipRow: { flexDirection: 'row', gap: 6, marginVertical: 6 },
  chip: { flex: 1, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', alignItems: 'center', backgroundColor: '#FFF' },
  smallChip: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF', marginBottom: 4 },
  chipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  chipText: { fontSize: 12.5, color: '#4A5568', fontWeight: '600' },
  smallChipText: { fontSize: 12, color: '#4A5568' },
  chipTextActive: { color: '#FFF', fontWeight: '700' },
  rangeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  stepperRow: { flex: 1, marginRight: 6 },
  stepperControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: { width: 30, height: 30, borderRadius: 6, backgroundColor: '#E2E8F0', justifyContent: 'center', alignItems: 'center' },
  stepBtnText: { fontSize: 16, fontWeight: '700', color: '#1A202C' },
  gradeBadge: { minWidth: 52, textAlign: 'center', fontWeight: '700', color: '#1E40AF' },
  addBtn: { backgroundColor: '#EFF6FF', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  addBtnText: { color: '#2563EB', fontWeight: '700', fontSize: 12 },
  deleteText: { color: '#DC2626', fontWeight: '600', marginLeft: 10 },
  sumLimitBox: { backgroundColor: '#EDF2F7', padding: 10, borderRadius: 8, marginTop: 6 },
  submitBtn: { backgroundColor: '#1D4ED8', paddingVertical: 14, borderRadius: 10, alignItems: 'center', marginTop: 6 },
  submitBtnText: { color: '#FFF', fontSize: 16, fontWeight: '700' },
});
