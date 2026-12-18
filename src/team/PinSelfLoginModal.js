// src/team/PinSelfLoginModal.js
import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Alert,
  Platform,
  StyleSheet,
} from 'react-native';

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

const normPure = (s) =>
  String(s || '')
    .replace(/\((선수부|선|\d+부?|\d+[+-]?)\)\s*$/g, '')
    .replace(/\d+[+-]?$/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();

export default function PinSelfLoginModal({
  visible,
  groups = [],
  playerDB = [],
  tournamentFallbackPin = null,
  onVerified,
  onClose,
}) {
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');

  const handleVerify = () => {
    const cleanName = normPure(name);
    const cleanPin = String(pin || '').replace(/[^0-9]/g, '').trim();

    if (!cleanName || cleanPin.length !== 4) {
      notify('입력 확인', '성명과 4자리 숫자 PIN 번호를 정확히 입력해 주세요.');
      return;
    }

    let matchedGroup = null;
    let matchedTeam = null;
    let matchedMember = null;

    for (const g of groups) {
      for (const team of g.entries || []) {
        const member = (team.members || []).find(
          (m) => normPure(m.realName || m.name) === cleanName
        );
        if (member || normPure(team.captainRealName || team.captainName) === cleanName) {
          matchedGroup = g;
          matchedTeam = team;
          matchedMember = member || { name: name.trim(), pin: team.captainPin };
          break;
        }
      }
      if (matchedTeam) break;
    }

    if (!matchedTeam) {
      notify('명단 미확인', '현재 단체전 부서에 등록된 선수(또는 팀 대표)가 아닙니다.');
      return;
    }

    const dbPlayer = (playerDB || []).find(
      (p) => normPure(p.realName || p.name) === cleanName
    );
    const expectedPin =
      matchedMember?.pin ||
      dbPlayer?.pin ||
      dbPlayer?.scorerPin ||
      tournamentFallbackPin;

    if (!expectedPin || String(expectedPin) !== cleanPin) {
      notify('PIN 불일치', '등록된 4자리 PIN 번호가 일치하지 않습니다. 운영본부에 문의해 주세요.');
      return;
    }

    const displayName = matchedMember?.name || name.trim();
    onVerified({
      verified: true,
      name: displayName,
      pin: cleanPin,
      playerId: matchedMember?.playerId || dbPlayer?.id || null,
      teamName: matchedTeam.teamName,
      groupName: matchedGroup.groupName,
    });

    notify(
      '셀프 입력 인증 완료',
      `${matchedGroup.groupName} [${matchedTeam.teamName}] 소속으로 인증되었습니다.\n이제 ${matchedGroup.groupName} 경기 점수를 입력할 수 있습니다.`
    );
    setPin('');
    onClose();
  };

  return (
    <Modal visible={visible} animationType="fade" transparent>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>참가자 PIN 셀프 점수 입력 인증</Text>
          <Text style={styles.desc}>
            본인 성명과 신청 시 등록한 4자리 PIN 번호를 입력하면 소속 조의 단체전 점수를 직접 입력할 수 있습니다.
          </Text>

          <TextInput
            style={styles.input}
            placeholder="선수(팀 대표) 성명"
            value={name}
            onChangeText={setName}
          />
          <TextInput
            style={styles.input}
            placeholder="4자리 PIN 번호"
            keyboardType="numeric"
            maxLength={4}
            secureTextEntry
            value={pin}
            onChangeText={(v) => setPin(v.replace(/[^0-9]/g, '').slice(0, 4))}
          />

          <View style={styles.btnRow}>
            <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelText}>취소</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.confirmBtn} onPress={handleVerify}>
              <Text style={styles.confirmText}>인증하기</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 20 },
  card: { backgroundColor: '#FFF', borderRadius: 14, padding: 18, maxWidth: 420, width: '100%', alignSelf: 'center' },
  title: { fontSize: 17, fontWeight: '800', color: '#1E3A8A', marginBottom: 6 },
  desc: { fontSize: 12, color: '#475569', marginBottom: 14, lineHeight: 18 },
  input: { borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10, fontSize: 15 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelBtn: { flex: 1, paddingVertical: 12, borderRadius: 8, backgroundColor: '#E2E8F0', alignItems: 'center' },
  cancelText: { fontWeight: '700', color: '#334155' },
  confirmBtn: { flex: 1.5, paddingVertical: 12, borderRadius: 8, backgroundColor: '#2563EB', alignItems: 'center' },
  confirmText: { fontWeight: '700', color: '#FFF' },
});
