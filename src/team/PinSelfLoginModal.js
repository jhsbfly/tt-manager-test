// src/team/PinSelfLoginModal.js
import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Alert,
  StyleSheet,
} from 'react-native';

const normalizeName = (s) => String(s || '').replace(/\s+/g, '').trim();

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
    const cleanName = normalizeName(name);
    const cleanPin = String(pin || '').trim();

    if (!cleanName || cleanPin.length !== 4) {
      Alert.alert('입력 확인', '성명과 4자리 PIN(휴대폰 뒷 4자리)을 정확히 입력해 주세요.');
      return;
    }

    let matchedGroup = null;
    let matchedTeam = null;
    let matchedMember = null;

    for (const g of groups) {
      for (const team of g.entries || []) {
        const member = (team.members || []).find((m) => normalizeName(m.name) === cleanName);
        if (member || normalizeName(team.captainName) === cleanName) {
          matchedGroup = g;
          matchedTeam = team;
          matchedMember = member || { name: cleanName, pin: team.captainPin };
          break;
        }
      }
      if (matchedTeam) break;
    }

    if (!matchedTeam) {
      Alert.alert('명단 미확인', '현재 단체전 부서에 등록된 선수(또는 팀 대표)가 아닙니다.');
      return;
    }

    const dbPlayer = playerDB.find((p) => normalizeName(p.name) === cleanName);
    const expectedPin =
      matchedMember?.pin ||
      matchedMember?.phoneLast4 ||
      dbPlayer?.pin ||
      (dbPlayer?.phone ? String(dbPlayer.phone).replace(/\D/g, '').slice(-4) : null) ||
      tournamentFallbackPin;

    if (!expectedPin || String(expectedPin) !== cleanPin) {
      Alert.alert('PIN 불일치', 'PIN 번호(휴대폰 뒷 4자리)가 일치하지 않습니다. 운영본부에 문의해 주세요.');
      return;
    }

    onVerified({
      verified: true,
      name: cleanName,
      pin: cleanPin,
      playerId: matchedMember?.playerId || dbPlayer?.id || null,
      teamName: matchedTeam.teamName,
      groupName: matchedGroup.groupName,
    });

    Alert.alert(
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
            본인 성명과 4자리 PIN(휴대폰 뒷 4자리)을 입력하면 소속 조의 단체전 점수를 직접 입력할 수 있습니다.
          </Text>

          <TextInput
            style={styles.input}
            placeholder="선수(팀 대표) 성명"
            value={name}
            onChangeText={setName}
          />
          <TextInput
            style={styles.input}
            placeholder="4자리 PIN (휴대폰 뒷 4자리)"
            keyboardType="numeric"
            maxLength={4}
            secureTextEntry
            value={pin}
            onChangeText={setPin}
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
  card: { backgroundColor: '#FFF', borderRadius: 14, padding: 18 },
  title: { fontSize: 17, fontWeight: '800', color: '#1E3A8A', marginBottom: 6 },
  desc: { fontSize: 12, color: '#475569', marginBottom: 14, lineHeight: 18 },
  input: { borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10, fontSize: 15 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelBtn: { flex: 1, paddingVertical: 12, borderRadius: 8, backgroundColor: '#E2E8F0', alignItems: 'center' },
  cancelText: { fontWeight: '700', color: '#334155' },
  confirmBtn: { flex: 1.5, paddingVertical: 12, borderRadius: 8, backgroundColor: '#2563EB', alignItems: 'center' },
  confirmText: { fontWeight: '700', color: '#FFF' },
});
