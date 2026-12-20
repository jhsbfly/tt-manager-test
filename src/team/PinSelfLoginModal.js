// src/team/PinSelfLoginModal.js
// v12 동명이인 완전 대응 (조기 break 제거 + 이름·PIN 동시 일치 전수 탐색 + 동일 PIN 충돌 시 소속 선택 UI)
// - 소수점 부수 입력 오류 감지 안내 + 엔터키(onSubmitEditing) 즉시 인증 지원

import React, { useState, useEffect } from 'react';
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
import { stripGradeSuffix, hasDecimalGradeError } from '../../appUtils';

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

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
  const [ambiguousCandidates, setAmbiguousCandidates] = useState([]);

  useEffect(() => {
    if (!visible) {
      setAmbiguousCandidates([]);
      setPin('');
    }
  }, [visible]);

  const completeVerification = (candidate, cleanPin) => {
    const displayName = candidate.displayName || name.trim();
    onVerified({
      verified: true,
      name: displayName,
      realName: candidate.realName || stripGradeSuffix(displayName),
      pin: cleanPin,
      playerId: candidate.playerId || null,
      teamId: candidate.teamId,
      teamName: candidate.teamName,
      groupId: candidate.groupId,
      groupName: candidate.groupName,
    });

    notify(
      '셀프 입력 인증 완료',
      `${candidate.groupName} [${candidate.teamName}] 소속으로 인증되었습니다.\n이제 ${candidate.groupName} 경기 점수를 입력할 수 있습니다.`
    );
    setPin('');
    setAmbiguousCandidates([]);
    onClose();
  };

  const handleVerify = () => {
    const rawName = String(name || '').trim();
    if (hasDecimalGradeError(rawName)) {
      notify(
        '입력 오류',
        '성명이나 부수에 소수점(예: 7.2)은 입력할 수 없습니다. 본인 성명만 정확히 입력해 주세요.'
      );
      return;
    }

    const cleanName = stripGradeSuffix(rawName);
    const cleanPin = String(pin || '').replace(/[^0-9]/g, '').trim();

    if (!cleanName || cleanPin.length !== 4) {
      notify('입력 확인', '성명과 4자리 숫자 PIN 번호를 정확히 입력해 주세요.');
      return;
    }

    // 1) 전체 조·전체 팀을 끝까지 탐색하여 이름이 일치하는 모든 후보 수집 (동명이인 조기 break 제거)
    const nameMatchedCandidates = [];
    const matchingDbPlayers = (playerDB || []).filter(
      (p) => stripGradeSuffix(p.realName || p.name) === cleanName
    );

    groups.forEach((g) => {
      (g.entries || []).forEach((team) => {
        const matchedMembers = (team.members || []).filter(
          (m) => stripGradeSuffix(m.realName || m.name) === cleanName
        );
        const captainMatched =
          stripGradeSuffix(team.captainRealName || team.captainName) === cleanName;

        if (matchedMembers.length > 0) {
          matchedMembers.forEach((member) => {
            const dbHit =
              (member.playerId && matchingDbPlayers.find((p) => p.playerId === member.playerId)) ||
              matchingDbPlayers.find((p) => {
                const dbPin = String(p.pin || p.scorerPin || '').replace(/[^0-9]/g, '');
                return dbPin && dbPin === cleanPin;
              }) ||
              matchingDbPlayers[0];

            const allowedPins = [
              member.pin,
              team.captainPin,
              dbHit?.pin,
              dbHit?.scorerPin,
              tournamentFallbackPin,
            ]
              .map((v) => String(v || '').replace(/[^0-9]/g, ''))
              .filter((v) => v.length === 4);

            nameMatchedCandidates.push({
              key: `${g.groupId}_${team.id}_${member.playerId || member.name}`,
              groupId: g.groupId,
              groupName: g.groupName,
              teamId: team.id,
              teamName: team.teamName,
              clubName: member.club || team.clubName || '',
              displayName: member.name || rawName,
              realName: member.realName || rawName,
              playerId: member.playerId || dbHit?.playerId || dbHit?.id || null,
              allowedPins,
            });
          });
        } else if (captainMatched) {
          const dbHit =
            matchingDbPlayers.find((p) => {
              const dbPin = String(p.pin || p.scorerPin || '').replace(/[^0-9]/g, '');
              return dbPin && dbPin === cleanPin;
            }) || matchingDbPlayers[0];

          const allowedPins = [
            team.captainPin,
            dbHit?.pin,
            dbHit?.scorerPin,
            tournamentFallbackPin,
          ]
            .map((v) => String(v || '').replace(/[^0-9]/g, ''))
            .filter((v) => v.length === 4);

          nameMatchedCandidates.push({
            key: `${g.groupId}_${team.id}_captain`,
            groupId: g.groupId,
            groupName: g.groupName,
            teamId: team.id,
            teamName: team.teamName,
            clubName: team.clubName || '',
            displayName: team.captainName || rawName,
            realName: team.captainRealName || rawName,
            playerId: team.captainPlayerId || dbHit?.playerId || dbHit?.id || null,
            allowedPins,
          });
        }
      });
    });

    if (nameMatchedCandidates.length === 0) {
      notify('명단 미확인', '현재 단체전 부서에 등록된 선수(또는 팀 대표)가 아닙니다.');
      return;
    }

    // 2) 이름 + PIN이 모두 일치하는 후보 필터링 (팀 단위 중복 제거)
    const pinMatched = [];
    const seenTeamKeys = new Set();
    nameMatchedCandidates.forEach((cand) => {
      if (!cand.allowedPins.includes(cleanPin)) return;
      const dedupKey = `${cand.groupId}::${cand.teamId}`;
      if (seenTeamKeys.has(dedupKey)) return;
      seenTeamKeys.add(dedupKey);
      pinMatched.push(cand);
    });

    if (pinMatched.length === 0) {
      notify('PIN 불일치', '등록된 4자리 PIN 번호가 일치하지 않습니다. 운영본부에 문의해 주세요.');
      return;
    }

    // 3) 동명이인 + 동일 PIN이 2개 팀 이상에서 겹치면 소속 팀 선택 화면 표시
    if (pinMatched.length > 1) {
      setAmbiguousCandidates(pinMatched);
      return;
    }

    completeVerification(pinMatched[0], cleanPin);
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>참가자 PIN 셀프 점수 입력 인증</Text>
          <Text style={styles.desc}>
            본인 성명과 신청 시 등록한 4자리 PIN 번호를 입력하면 소속 조의 단체전 점수를 직접 입력할 수 있습니다.
          </Text>

          {ambiguousCandidates.length > 1 ? (
            <View>
              <Text style={styles.ambigNotice}>
                동명이인(동일 PIN)이 {ambiguousCandidates.length}건 확인되었습니다. 본인의 소속 조·팀을 선택해 주세요.
              </Text>
              <ScrollView style={{ maxHeight: 220, marginBottom: 12 }}>
                {ambiguousCandidates.map((cand) => (
                  <TouchableOpacity
                    key={cand.key}
                    style={styles.candBtn}
                    onPress={() =>
                      completeVerification(
                        cand,
                        String(pin || '').replace(/[^0-9]/g, '').trim()
                      )
                    }
                  >
                    <Text style={styles.candTitle}>
                      [{cand.groupName}] {cand.teamName}
                    </Text>
                    <Text style={styles.candMeta}>
                      선수: {cand.displayName}
                      {cand.clubName ? ` · 동호회: ${cand.clubName}` : ''}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setAmbiguousCandidates([])}
              >
                <Text style={styles.cancelText}>← 다시 입력</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <TextInput
                style={styles.input}
                placeholder="선수(팀 대표) 성명"
                value={name}
                onChangeText={(v) => {
                  setName(v);
                  setAmbiguousCandidates([]);
                }}
              />
              <TextInput
                style={styles.input}
                placeholder="4자리 PIN 번호"
                keyboardType="numeric"
                maxLength={4}
                secureTextEntry
                returnKeyType="done"
                value={pin}
                onChangeText={(v) => {
                  setPin(v.replace(/[^0-9]/g, '').slice(0, 4));
                  setAmbiguousCandidates([]);
                }}
                onSubmitEditing={handleVerify}
              />

              <View style={styles.btnRow}>
                <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
                  <Text style={styles.cancelText}>취소</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.confirmBtn} onPress={handleVerify}>
                  <Text style={styles.confirmText}>인증하기</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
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
  ambigNotice: { fontSize: 12.5, fontWeight: '700', color: '#B45309', backgroundColor: '#FEF3C7', padding: 10, borderRadius: 8, marginBottom: 10, lineHeight: 18 },
  candBtn: { borderWidth: 1.5, borderColor: '#93C5FD', backgroundColor: '#EFF6FF', borderRadius: 10, padding: 11, marginBottom: 8 },
  candTitle: { fontSize: 14, fontWeight: '800', color: '#1E3A8A' },
  candMeta: { fontSize: 12, color: '#475569', marginTop: 2 },
});
