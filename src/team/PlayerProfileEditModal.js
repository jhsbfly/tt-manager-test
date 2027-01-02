// src/team/PlayerProfileEditModal.js
// v15.4 참가선수 로그인 후 본인 정보(부수 · 동호회 · 소속 팀 · 4자리 PIN) 직접 수정 모달

import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Platform,
  Alert,
  StyleSheet,
} from 'react-native';
import {
  GRADES,
  MAX_GRADE,
  getGradeLabel,
} from './teamDivisionUtils';
import {
  DEFAULT_CLUB_KEY,
  hasDecimalGradeError,
  parseStrictPublicGrade,
  splitPlayerNameAndGrade,
  formatPlayerShortName,
  stripGradeSuffix,
} from '../../appUtils';

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

export default function PlayerProfileEditModal({
  visible,
  playerScorer = null,
  currentDbRecord = null,
  globalClubs = [],
  onSave, // async ({ realName, name, grade, gradePlus, plusMinus, club, teamName, pin, playerId }) => { ok, mode, message }
  onClose,
}) {
  const [realName, setRealName] = useState('');
  const [grade, setGrade] = useState(6);
  const [gradePm, setGradePm] = useState('');
  const [gradeText, setGradeText] = useState('6');
  const [club, setClub] = useState('');
  const [teamName, setTeamName] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible || !playerScorer) return;
    const baseName =
      currentDbRecord?.realName ||
      playerScorer.realName ||
      stripGradeSuffix(currentDbRecord?.name || playerScorer.name || '');
    const parsed = splitPlayerNameAndGrade(
      currentDbRecord?.name || playerScorer.name || baseName,
      currentDbRecord?.grade ?? playerScorer.grade
    );
    const resolvedG =
      currentDbRecord?.grade !== null && currentDbRecord?.grade !== undefined
        ? Number(currentDbRecord.grade)
        : playerScorer.grade !== null && playerScorer.grade !== undefined
        ? Number(playerScorer.grade)
        : parsed.grade !== null && parsed.grade !== undefined
        ? Number(parsed.grade)
        : 6;
    const resolvedPm =
      currentDbRecord?.plusMinus ||
      (currentDbRecord?.gradePlus ? '+' : '') ||
      playerScorer.plusMinus ||
      (playerScorer.gradePlus ? '+' : '') ||
      parsed.plusMinus ||
      '';
    const rawClub = String(currentDbRecord?.club || playerScorer.club || '').trim();
    const cleanClub =
      !rawClub || rawClub === DEFAULT_CLUB_KEY || rawClub === '기본클럽' || rawClub === '기본동호회'
        ? ''
        : rawClub;
    const rawTeam = String(currentDbRecord?.teamName || playerScorer.teamName || '').trim();
    const rawPin = String(playerScorer.pin || currentDbRecord?.pin || '')
      .replace(/[^0-9]/g, '')
      .slice(0, 4);

    setRealName(baseName);
    setGrade(Number.isNaN(resolvedG) ? 6 : resolvedG);
    setGradePm(resolvedPm);
    setGradeText(
      resolvedG === 0 ? `선수부${resolvedPm}` : `${Number.isNaN(resolvedG) ? 6 : resolvedG}${resolvedPm}`
    );
    setClub(cleanClub);
    setTeamName(rawTeam);
    setPin(rawPin);
    setShowPin(false);
    setSaving(false);
  }, [visible, playerScorer, currentDbRecord]);

  const clubChips = useMemo(
    () =>
      (globalClubs || [])
        .map((c) => String(c || '').trim())
        .filter((c) => c && c !== DEFAULT_CLUB_KEY && c !== '기본클럽' && c !== '기본동호회'),
    [globalClubs]
  );

  const previewShortName = useMemo(() => {
    if (!realName) return '';
    if (grade === null || grade === undefined) return realName;
    return formatPlayerShortName(realName, grade, gradePm);
  }, [realName, grade, gradePm]);

  const handlePressSave = async () => {
    if (saving || !realName) return;
    if (hasDecimalGradeError(gradeText)) {
      notify(
        '부수 입력 오류',
        '부수에는 소수점(예: 7.2)을 입력할 수 없습니다.\n선수부 또는 1~15 정수(+ / - 선택)만 입력해 주세요.'
      );
      return;
    }
    if (grade === null || grade === undefined || !Number.isInteger(Number(grade))) {
      notify('부수 확인', '부수(선수부 또는 1~15 정수)를 선택하거나 입력해 주세요.');
      return;
    }
    const cleanPin = String(pin || '').replace(/[^0-9]/g, '').trim();
    if (cleanPin.length !== 4) {
      notify('PIN 번호 확인', 'PIN 번호는 반드시 4자리 숫자로 입력해 주세요.');
      return;
    }

    const nextShortName = formatPlayerShortName(realName, grade, gradePm);
    setSaving(true);
    try {
      const res = await onSave?.({
        realName,
        name: nextShortName,
        grade: Number(grade),
        gradePlus: gradePm === '+',
        plusMinus: gradePm,
        club: club.trim() || DEFAULT_CLUB_KEY,
        teamName: teamName.trim(),
        pin: cleanPin,
        playerId: currentDbRecord?.playerId || playerScorer?.playerId || null,
      });
      if (res?.ok !== false) {
        onClose?.();
      }
    } finally {
      setSaving(false);
    }
  };

  if (!playerScorer) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle}>✏️ 내 참가자 정보 수정</Text>
              <Text style={styles.headerSub}>
                본인의 부수 · 동호회 · 소속 팀 · PIN 번호를 직접 수정할 수 있습니다.
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeBtnTxt}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={{ paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
            {/* 1. 본인 성명 (읽기 전용) + 변경 후 표기 미리보기 */}
            <View style={styles.nameCard}>
              <View>
                <Text style={styles.nameCardLabel}>로그인된 참가자 성명 (변경 불가)</Text>
                <Text style={styles.nameCardVal}>{realName}</Text>
              </View>
              <View style={styles.previewBadge}>
                <Text style={styles.previewBadgeLabel}>대진표 표기</Text>
                <Text style={styles.previewBadgeVal}>{previewShortName || realName}</Text>
              </View>
            </View>

            {/* 2. 부수 수정 */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.secLabel}>🏅 내 부수 (선수부 ~ 15부)</Text>
                <TextInput
                  style={styles.gradeDirectInput}
                  placeholder="예: 6, 7+"
                  value={gradeText}
                  onChangeText={(v) => {
                    setGradeText(v);
                    const s = String(v || '').trim();
                    if (!s || hasDecimalGradeError(s)) {
                      setGrade(null);
                      return;
                    }
                    const parsed = parseStrictPublicGrade(s, { required: true });
                    if (parsed.ok) {
                      setGrade(parsed.grade);
                      setGradePm(parsed.plusMinus || '');
                    }
                  }}
                />
              </View>

              <View style={styles.pillWrap}>
                {GRADES.map((g) => {
                  const active = grade === g.value;
                  return (
                    <TouchableOpacity
                      key={`g-${g.value}`}
                      style={[styles.gradePill, active && styles.gradePillOn]}
                      onPress={() => {
                        setGrade(g.value);
                        setGradeText(g.value === 0 ? `선수부${gradePm}` : `${g.value}${gradePm}`);
                      }}
                    >
                      <Text style={[styles.gradePillTxt, active && styles.gradePillTxtOn]}>
                        {g.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
                <TouchableOpacity
                  style={[
                    styles.gradePill,
                    { borderColor: '#DC2626', backgroundColor: gradePm === '+' ? '#DC2626' : '#FEF2F2' },
                  ]}
                  onPress={() => {
                    const target = grade === null ? 6 : grade;
                    const nextPm = gradePm === '+' ? '' : '+';
                    if (grade === null) setGrade(target);
                    setGradePm(nextPm);
                    setGradeText(target === 0 ? `선수부${nextPm}` : `${target}${nextPm}`);
                  }}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: '800', color: gradePm === '+' ? '#FFF' : '#DC2626' }}>
                    {gradePm === '+' ? '✓ +' : '+'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.gradePill,
                    { borderColor: '#2563EB', backgroundColor: gradePm === '-' ? '#2563EB' : '#EFF6FF' },
                  ]}
                  onPress={() => {
                    const target = grade === null ? 6 : grade;
                    const nextPm = gradePm === '-' ? '' : '-';
                    if (grade === null) setGrade(target);
                    setGradePm(nextPm);
                    setGradeText(target === 0 ? `선수부${nextPm}` : `${target}${nextPm}`);
                  }}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: '800', color: gradePm === '-' ? '#FFF' : '#2563EB' }}>
                    {gradePm === '-' ? '✓ -' : '-'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* 3. 소속 동호회 수정 */}
            <View style={styles.card}>
              <Text style={styles.secLabel}>🏢 소속 동호회</Text>
              <TextInput
                style={styles.input}
                placeholder="동호회명 입력 (비워두면 기본동호회)"
                placeholderTextColor="#94A3B8"
                value={club}
                onChangeText={setClub}
              />
              {clubChips.length > 0 && (
                <View style={styles.pillWrap}>
                  <TouchableOpacity
                    style={[styles.clubChip, !club.trim() && styles.clubChipOn]}
                    onPress={() => setClub('')}
                  >
                    <Text style={[styles.clubChipTxt, !club.trim() && styles.clubChipTxtOn]}>
                      기본동호회
                    </Text>
                  </TouchableOpacity>
                  {clubChips.slice(0, 18).map((c) => {
                    const active = club.trim() === c;
                    return (
                      <TouchableOpacity
                        key={`c-${c}`}
                        style={[styles.clubChip, active && styles.clubChipOn]}
                        onPress={() => setClub(c)}
                      >
                        <Text style={[styles.clubChipTxt, active && styles.clubChipTxtOn]}>{c}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>

            {/* 4. 소속 팀명 수정 */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.secLabel}>🤝 소속 팀명 (단체전 팀 · 선택)</Text>
                {Boolean(teamName) && (
                  <TouchableOpacity onPress={() => setTeamName('')}>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#DC2626' }}>비우기</Text>
                  </TouchableOpacity>
                )}
              </View>
              <TextInput
                style={styles.input}
                placeholder="예: 부여군청 A팀, 청마산성 1팀 (없으면 비움)"
                placeholderTextColor="#94A3B8"
                value={teamName}
                onChangeText={setTeamName}
              />
            </View>

            {/* 5. 4자리 PIN 번호 수정 */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.secLabel}>🔐 로그인 PIN 번호 (4자리 숫자)</Text>
                <TouchableOpacity
                  style={styles.eyeBtn}
                  onPress={() => setShowPin((v) => !v)}
                >
                  <Text style={styles.eyeBtnTxt}>{showPin ? '🙈 숨기기' : '👁️ 번호 보기'}</Text>
                </TouchableOpacity>
              </View>
              <TextInput
                style={[styles.input, { letterSpacing: 4, fontSize: 16, fontWeight: '800' }]}
                placeholder="숫자 4자리 (예: 1234)"
                placeholderTextColor="#94A3B8"
                keyboardType="number-pad"
                maxLength={4}
                secureTextEntry={!showPin}
                value={pin}
                onChangeText={(v) => setPin(v.replace(/[^0-9]/g, '').slice(0, 4))}
              />
              <Text style={styles.pinHint}>
                ※ 변경한 4자리 PIN 번호는 다음 참가선수 로그인 및 내 상장 본인확인에 즉시 적용됩니다.
              </Text>
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity disabled={saving} style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnTxt}>취소</Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={saving}
              style={[styles.saveBtn, saving && { opacity: 0.65 }]}
              onPress={handlePressSave}
            >
              <Text style={styles.saveBtnTxt}>
                {saving ? '저장 중...' : '✅ 내 정보 저장하기'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#F1F5F9',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    maxHeight: '92%',
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0F172A',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    gap: 10,
  },
  headerTitle: { fontSize: 16.5, fontWeight: '900', color: '#FFFFFF' },
  headerSub: { fontSize: 11.5, color: '#CBD5E1', marginTop: 2 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnTxt: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },

  body: { padding: 14 },
  nameCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1.5,
    borderColor: '#6EE7B7',
    borderRadius: 14,
    padding: 13,
    marginBottom: 12,
  },
  nameCardLabel: { fontSize: 11, fontWeight: '700', color: '#047857' },
  nameCardVal: { fontSize: 18, fontWeight: '900', color: '#064E3B', marginTop: 2 },
  previewBadge: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'flex-end',
  },
  previewBadgeLabel: { fontSize: 10, fontWeight: '700', color: '#64748B' },
  previewBadgeVal: { fontSize: 14, fontWeight: '900', color: '#1D4ED8' },

  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  secLabel: { fontSize: 13.5, fontWeight: '800', color: '#0F172A', marginBottom: 4 },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
    color: '#0F172A',
    marginBottom: 6,
  },
  gradeDirectInput: {
    borderWidth: 1.5,
    borderColor: '#93C5FD',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    width: 82,
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '800',
    backgroundColor: '#EFF6FF',
    color: '#1D4ED8',
  },
  pillWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  gradePill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  gradePillOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  gradePillTxt: { fontSize: 12.5, fontWeight: '700', color: '#334155' },
  gradePillTxtOn: { color: '#FFFFFF', fontWeight: '800' },

  clubChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  clubChipOn: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  clubChipTxt: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  clubChipTxtOn: { color: '#FFFFFF', fontWeight: '800' },

  eyeBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  eyeBtnTxt: { fontSize: 11, fontWeight: '700', color: '#334155' },
  pinHint: { fontSize: 11.5, color: '#64748B', lineHeight: 17, marginTop: 2 },

  footer: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
  },
  cancelBtnTxt: { fontSize: 14, fontWeight: '800', color: '#334155' },
  saveBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#1D4ED8',
    alignItems: 'center',
  },
  saveBtnTxt: { fontSize: 14.5, fontWeight: '800', color: '#FFFFFF' },
});
