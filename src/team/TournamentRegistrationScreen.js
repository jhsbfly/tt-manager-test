// src/team/TournamentRegistrationScreen.js
import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  StyleSheet,
} from 'react-native';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import {
  MAX_GRADE,
  GRADES,
  getGradeLabel,
  getEligibleDivisions,
  validateTeamEntry,
} from './teamDivisionUtils';

export default function TournamentRegistrationScreen({ db, tournament, onRegistered }) {
  const [name, setName] = useState('');
  const [clubName, setClubName] = useState('');
  const [pinLast4, setPinLast4] = useState(''); // 셀프 점수 입력용 4자리 PIN(휴대폰 뒷4자리)
  const [gender, setGender] = useState('male');
  const [grade, setGrade] = useState(6);

  const [joinIndividual, setJoinIndividual] = useState(!!tournament.enableIndividual);
  const [joinTeam, setJoinTeam] = useState(false);

  const [selectedIndDivId, setSelectedIndDivId] = useState(null);
  const [selectedTeamDivId, setSelectedTeamDivId] = useState(null);

  const [teamName, setTeamName] = useState('');
  const [teammates, setTeammates] = useState([
    { name: '', gender: 'male', grade: 6 },
    { name: '', gender: 'male', grade: 7 },
  ]);

  const eligibleIndDivisions = useMemo(
    () => getEligibleDivisions(tournament.divisions, 'individual', gender, grade),
    [tournament.divisions, gender, grade]
  );

  const eligibleTeamDivisions = useMemo(
    () => getEligibleDivisions(tournament.divisions, 'team', gender, grade),
    [tournament.divisions, gender, grade]
  );

  const activeTeamDivision = useMemo(
    () => eligibleTeamDivisions.find((d) => d.id === selectedTeamDivId) || eligibleTeamDivisions[0] || null,
    [eligibleTeamDivisions, selectedTeamDivId]
  );

  const allTeamMembers = useMemo(
    () => [{ name: name || '본인', gender, grade, pin: pinLast4 }, ...teammates],
    [name, gender, grade, pinLast4, teammates]
  );

  const teamValidation = useMemo(() => {
    if (!joinTeam || !activeTeamDivision) return null;
    return validateTeamEntry(allTeamMembers, activeTeamDivision);
  }, [joinTeam, activeTeamDivision, allTeamMembers]);

  const updateTeammate = (idx, patch) => {
    setTeammates((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
  };

  const addTeammateSlot = () => {
    const maxExtra = (activeTeamDivision?.teamConfig?.maxPlayers || 4) - 1;
    if (teammates.length >= maxExtra) return;
    setTeammates((prev) => [...prev, { name: '', gender, grade: 7 }]);
  };

  const removeTeammateSlot = (idx) => {
    if (teammates.length <= 2) return;
    setTeammates((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async () => {
    if (tournament?.isClosed) {
      Alert.alert('마감 안내', '최종 종료된 대회는 참가 신청이 마감되었습니다.');
      return;
    }
    if (!name.trim()) {
      Alert.alert('확인', '참가자 성명을 입력해 주세요.');
      return;
    }
    if (!joinIndividual && !joinTeam) {
      Alert.alert('확인', '개인전 또는 단체전 중 하나 이상 체크해 주세요.');
      return;
    }

    try {
      if (joinIndividual) {
        const indDiv =
          eligibleIndDivisions.find((d) => d.id === selectedIndDivId) ||
          eligibleIndDivisions[0];
        if (!indDiv) {
          Alert.alert('신청 불가', '본인 성별·부수에 해당하는 개인전 부서가 없습니다.');
          return;
        }
        await addDoc(collection(db, 'tournaments', tournament.id, 'entries_individual'), {
          divisionId: indDiv.id,
          divisionName: indDiv.name,
          name: name.trim(),
          clubName: clubName.trim(),
          pin: pinLast4.trim() || null,
          gender,
          grade,
          createdAt: serverTimestamp(),
        });
      }

      if (joinTeam) {
        if (!activeTeamDivision) {
          Alert.alert('신청 불가', '출전 가능한 단체전 부서가 없습니다.');
          return;
        }
        if (!teamName.trim()) {
          Alert.alert('확인', '단체전 팀명을 입력해 주세요.');
          return;
        }
        if (teammates.some((m) => !m.name.trim())) {
          Alert.alert('확인', '모든 팀원의 성명을 입력해 주세요.');
          return;
        }
        if (!teamValidation?.isValid) {
          Alert.alert('단체전 조건 미충족', teamValidation.errors.join('\n'));
          return;
        }

        await addDoc(collection(db, 'tournaments', tournament.id, 'entries_team'), {
          divisionId: activeTeamDivision.id,
          divisionName: activeTeamDivision.name,
          teamName: teamName.trim(),
          clubName: clubName.trim(),
          captainName: name.trim(),
          captainPin: pinLast4.trim() || null,
          gradeSum: teamValidation.gradeSum,
          members: allTeamMembers.map((m) => ({
            name: m.name.trim(),
            gender: m.gender,
            grade: m.grade,
            pin: m.pin || null,
          })),
          createdAt: serverTimestamp(),
        });
      }

      Alert.alert('신청 완료', '대회 참가 신청이 접수되었습니다.');
      if (onRegistered) onRegistered();
    } catch (err) {
      Alert.alert('신청 오류', err.message);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={styles.heading}>{tournament.name || tournament.title} 참가 신청</Text>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>1. 신청자 정보</Text>
        <TextInput style={styles.input} placeholder="성명" value={name} onChangeText={setName} />
        <TextInput style={styles.input} placeholder="소속 클럽명" value={clubName} onChangeText={setClubName} />
        <TextInput
          style={styles.input}
          placeholder="휴대폰 뒷 4자리 (셀프 점수 입력 PIN용·선택)"
          keyboardType="numeric"
          maxLength={4}
          value={pinLast4}
          onChangeText={setPinLast4}
        />

        <Text style={styles.smallLabel}>성별</Text>
        <View style={styles.row}>
          {[
            { v: 'male', l: '남자' },
            { v: 'female', l: '여자' },
          ].map((item) => (
            <TouchableOpacity
              key={item.v}
              style={[styles.chip, gender === item.v && styles.chipActive]}
              onPress={() => setGender(item.v)}
            >
              <Text style={[styles.chipText, gender === item.v && styles.chipTextActive]}>{item.l}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.smallLabel}>부수 선택 (선수부 ~ 15부)</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 4 }}>
          {GRADES.map((g) => (
            <TouchableOpacity
              key={g.value}
              style={[styles.gradePill, grade === g.value && styles.chipActive]}
              onPress={() => setGrade(g.value)}
            >
              <Text style={[styles.gradePillText, grade === g.value && styles.chipTextActive]}>
                {g.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>2. 참가 종목 선택</Text>

        {tournament.enableIndividual && (
          <TouchableOpacity
            style={styles.checkRow}
            onPress={() => setJoinIndividual((v) => !v)}
          >
            <View style={[styles.checkbox, joinIndividual && styles.checkboxChecked]}>
              {joinIndividual && <Text style={styles.checkMark}>✓</Text>}
            </View>
            <Text style={styles.checkLabel}>개인전 참가 신청</Text>
          </TouchableOpacity>
        )}

        {tournament.enableTeam && (
          <TouchableOpacity
            style={styles.checkRow}
            onPress={() => setJoinTeam((v) => !v)}
          >
            <View style={[styles.checkbox, joinTeam && styles.checkboxChecked]}>
              {joinTeam && <Text style={styles.checkMark}>✓</Text>}
            </View>
            <Text style={styles.checkLabel}>단체전 참가 신청</Text>
          </TouchableOpacity>
        )}
      </View>

      {joinIndividual && tournament.enableIndividual && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>3. 개인전 출전 부서</Text>
          {eligibleIndDivisions.length === 0 ? (
            <Text style={styles.errorText}>현재 성별·부수에 해당하는 개인전 부서가 없습니다.</Text>
          ) : (
            eligibleIndDivisions.map((div) => {
              const selected = (selectedIndDivId || eligibleIndDivisions[0].id) === div.id;
              return (
                <TouchableOpacity
                  key={div.id}
                  style={[styles.divOption, selected && styles.divOptionActive]}
                  onPress={() => setSelectedIndDivId(div.id)}
                >
                  <Text style={styles.divTitle}>{div.name}</Text>
                  <Text style={styles.divMeta}>
                    {getGradeLabel(div.minGrade)} ~ {getGradeLabel(div.maxGrade)}
                  </Text>
                </TouchableOpacity>
              );
            })
          )}
        </View>
      )}

      {joinTeam && tournament.enableTeam && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>4. 단체전 팀 신청</Text>

          {eligibleTeamDivisions.map((div) => {
            const selected = activeTeamDivision?.id === div.id;
            return (
              <TouchableOpacity
                key={div.id}
                style={[styles.divOption, selected && styles.divOptionActive]}
                onPress={() => setSelectedTeamDivId(div.id)}
              >
                <Text style={styles.divTitle}>{div.name}</Text>
                <Text style={styles.divMeta}>
                  인원 {div.teamConfig.minPlayers}~{div.teamConfig.maxPlayers}명
                  {div.teamConfig.gradeSumLimit?.enabled
                    ? ` · 합산 ${div.teamConfig.gradeSumLimit.minSum ?? 0}부 이상`
                    : ''}
                </Text>
              </TouchableOpacity>
            );
          })}

          <TextInput
            style={[styles.input, { marginTop: 10 }]}
            placeholder="팀명 (예: 규암탁구 A팀)"
            value={teamName}
            onChangeText={setTeamName}
          />

          <Text style={styles.smallLabel}>
            1번 선수(본인/대표): {name || '미입력'} / {gender === 'male' ? '남' : '여'} / {getGradeLabel(grade)}
          </Text>

          {teammates.map((m, idx) => (
            <View key={idx} style={styles.memberBox}>
              <View style={styles.rowBetween}>
                <Text style={styles.memberTitle}>{idx + 2}번 팀원</Text>
                {idx >= 2 && (
                  <TouchableOpacity onPress={() => removeTeammateSlot(idx)}>
                    <Text style={styles.deleteText}>제거</Text>
                  </TouchableOpacity>
                )}
              </View>
              <TextInput
                style={styles.input}
                placeholder="팀원 성명"
                value={m.name}
                onChangeText={(v) => updateTeammate(idx, { name: v })}
              />
              <View style={styles.row}>
                <TouchableOpacity
                  style={[styles.smallBtn, m.gender === 'male' && styles.chipActive]}
                  onPress={() => updateTeammate(idx, { gender: 'male' })}
                >
                  <Text style={m.gender === 'male' ? styles.chipTextActive : styles.chipText}>남</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.smallBtn, m.gender === 'female' && styles.chipActive]}
                  onPress={() => updateTeammate(idx, { gender: 'female' })}
                >
                  <Text style={m.gender === 'female' ? styles.chipTextActive : styles.chipText}>여</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.smallBtn}
                  onPress={() => updateTeammate(idx, { grade: Math.max(0, m.grade - 1) })}
                >
                  <Text>-</Text>
                </TouchableOpacity>
                <Text style={styles.gradeInline}>{getGradeLabel(m.grade)}</Text>
                <TouchableOpacity
                  style={styles.smallBtn}
                  onPress={() => updateTeammate(idx, { grade: Math.min(MAX_GRADE, m.grade + 1) })}
                >
                  <Text>+</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}

          <TouchableOpacity style={styles.addMemberBtn} onPress={addTeammateSlot}>
            <Text style={styles.addMemberText}>+ 후보/4번째 팀원 추가</Text>
          </TouchableOpacity>

          {teamValidation && (
            <View
              style={[
                styles.validationBox,
                teamValidation.isValid ? styles.validOk : styles.validFail,
              ]}
            >
              <Text style={styles.validationTitle}>
                현재 팀 부수 합산({teamValidation.calcMode === 'top3' ? '상위 3명' : '전체'}):{' '}
                {teamValidation.gradeSum}부 — {teamValidation.isValid ? '출전 가능' : '조건 확인 필요'}
              </Text>
              {teamValidation.errors.map((e, i) => (
                <Text key={i} style={styles.errorText}>• {e}</Text>
              ))}
            </View>
          )}
        </View>
      )}

      <TouchableOpacity style={styles.submitBtn} onPress={handleSubmit}>
        <Text style={styles.submitBtnText}>참가 신청 완료</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FA', padding: 14 },
  heading: { fontSize: 19, fontWeight: '700', marginBottom: 12, color: '#1A202C' },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, marginBottom: 12, elevation: 2 },
  sectionTitle: { fontSize: 15, fontWeight: '700', marginBottom: 8, color: '#2D3748' },
  smallLabel: { fontSize: 12, color: '#4A5568', marginVertical: 4 },
  input: { borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8, backgroundColor: '#FFF' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chip: { flex: 1, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', alignItems: 'center' },
  chipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  chipText: { color: '#4A5568', fontWeight: '600' },
  chipTextActive: { color: '#FFF', fontWeight: '700' },
  gradePill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: '#CBD5E0', marginRight: 6, backgroundColor: '#FFF' },
  gradePillText: { fontSize: 13, color: '#334155' },
  checkRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  checkbox: { width: 22, height: 22, borderRadius: 5, borderWidth: 2, borderColor: '#2563EB', justifyContent: 'center', alignItems: 'center', marginRight: 10 },
  checkboxChecked: { backgroundColor: '#2563EB' },
  checkMark: { color: '#FFF', fontWeight: '700' },
  checkLabel: { fontSize: 15, fontWeight: '600', color: '#1E293B' },
  divOption: { padding: 10, borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 6, backgroundColor: '#F8FAFC' },
  divOptionActive: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  divTitle: { fontSize: 14, fontWeight: '700', color: '#1E293B' },
  divMeta: { fontSize: 12, color: '#64748B', marginTop: 2 },
  memberBox: { backgroundColor: '#F8FAFC', borderRadius: 8, padding: 10, marginTop: 8, borderWidth: 1, borderColor: '#E2E8F0' },
  memberTitle: { fontSize: 13, fontWeight: '700', marginBottom: 6 },
  smallBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF' },
  gradeInline: { minWidth: 46, textAlign: 'center', fontWeight: '700', color: '#1E40AF' },
  addMemberBtn: { marginTop: 10, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: '#2563EB', alignItems: 'center' },
  addMemberText: { color: '#2563EB', fontWeight: '600' },
  deleteText: { color: '#DC2626', fontSize: 12, fontWeight: '600' },
  validationBox: { marginTop: 12, padding: 10, borderRadius: 8 },
  validOk: { backgroundColor: '#DCFCE7', borderWidth: 1, borderColor: '#22C55E' },
  validFail: { backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#EF4444' },
  validationTitle: { fontSize: 13, fontWeight: '700', color: '#1E293B' },
  errorText: { fontSize: 12, color: '#B91C1C', marginTop: 4 },
  submitBtn: { backgroundColor: '#1D4ED8', paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
  submitBtnText: { color: '#FFF', fontSize: 16, fontWeight: '700' },
});
