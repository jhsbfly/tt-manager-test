// src/team/CertificatePrintModal.js
// v13.4 운영자(전체 인쇄·PDF·PNG·서식 서버저장) & 참가 선수 본인(본인인증 후 내 상장 PNG 저장) 공용 A4 상장 모달

import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  StyleSheet,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import {
  extractPhoneLast4,
  hasDecimalGradeError,
  normalizeName,
  showNotice,
  stripGradeSuffix,
} from '../../appUtils';
import {
  DEFAULT_CERTIFICATE_CONFIG,
  buildAwardeeList,
  compressTransparentPngOnWeb,
  extractIsoDateString,
  matchAwardeeToPlayer,
  renderCertificateToCanvas,
  printCertificatesA4Web,
  exportCertificatesToA4Pdf,
  exportCertificatePng,
} from './certificateUtils';

const LOCAL_KEY_PREFIX = 'tt_manager_cert_cfg_v1_';

export default function CertificatePrintModal({
  visible,
  onClose,
  isAdmin = false,
  tournament = null,
  rawAwardees = [],
  globalPlayers = [],
  groupAssignmentsMap = {},
  playerScorer = null,
}) {
  const { width: winW } = useWindowDimensions();
  const isWide = winW >= 920;
  const tournamentId = tournament?.id || 'default';
  const tournamentName = tournament?.name || '탁구대회';
  const details = tournament?.details || {};

  const initialDefaultConfig = useMemo(() => {
    const orgBase = String(details.organizer || details.host || '').trim();
    const defaultIssuer = orgBase ? `${orgBase}장` : '탁구협회장';
    return {
      ...DEFAULT_CERTIFICATE_CONFIG,
      awardDate: extractIsoDateString(details.eventDate),
      issuerTitle: defaultIssuer,
      autoSealText: `${defaultIssuer}인`,
    };
  }, [details.eventDate, details.organizer, details.host]);

  const [config, setConfig] = useState(initialDefaultConfig);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  const [awardees, setAwardees] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [previewDataUrl, setPreviewDataUrl] = useState('');
  const [busy, setBusy] = useState(false);

  // 참가 선수 본인 인증 상태 (이미 PIN 로그인 되어 있으면 자동 반영, 미로그인·대회 종료 후에도 모달 내 즉시 인증)
  const [verifiedPlayer, setVerifiedPlayer] = useState(null);
  const [verifyNameInput, setVerifyNameInput] = useState('');
  const [verifyPinInput, setVerifyPinInput] = useState('');
  const [verifying, setVerifying] = useState(false);

  // 모달 열릴 때 Firestore(tournaments/{id}/assets/certificate) -> localStorage 순으로 서식 로드
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoadingConfig(true);

    const loadSavedConfig = async () => {
      let merged = { ...initialDefaultConfig };

      if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
        try {
          const localRaw = localStorage.getItem(`${LOCAL_KEY_PREFIX}${tournamentId}`);
          if (localRaw) merged = { ...merged, ...JSON.parse(localRaw) };
        } catch (_) {}
      }

      if (tournament?.id) {
        try {
          const snap = await getDoc(doc(db, 'tournaments', tournament.id, 'assets', 'certificate'));
          if (snap.exists() && snap.data()?.config) {
            merged = { ...merged, ...snap.data().config };
          }
        } catch (_) {}
      }

      if (!cancelled) {
        setConfig(merged);
        setLoadingConfig(false);
      }
    };

    loadSavedConfig();
    return () => {
      cancelled = true;
    };
  }, [visible, tournamentId, initialDefaultConfig]);

  // 기존 PIN 세션 자동 연결
  useEffect(() => {
    if (!visible) return;
    if (!isAdmin && playerScorer?.name) {
      setVerifiedPlayer({
        name: playerScorer.name,
        realName: stripGradeSuffix(playerScorer.name),
        playerId: playerScorer.playerId || null,
        teamId: playerScorer.teamId || null,
      });
    } else if (!isAdmin && !playerScorer) {
      setVerifiedPlayer(null);
    }
  }, [visible, isAdmin, playerScorer]);

  // 수상자 목록 생성
  useEffect(() => {
    if (!visible) return;
    const list = buildAwardeeList(rawAwardees, config);
    setAwardees(list);
    setActiveIndex(0);
  }, [visible, rawAwardees, config.splitTeamMembers]);

  // 참가 선수 본인 모드일 때 본인 수상 상장만 엄격하게 필터링 (4강 이상 / 풀리그 1~3위)
  const visibleAwardees = useMemo(() => {
    if (isAdmin) return awardees;
    if (!verifiedPlayer) return [];
    return awardees.filter((item) => matchAwardeeToPlayer(item, verifiedPlayer));
  }, [isAdmin, awardees, verifiedPlayer]);

  // 인덱스 안전 보정
  useEffect(() => {
    if (activeIndex >= visibleAwardees.length) {
      setActiveIndex(0);
    }
  }, [visibleAwardees.length, activeIndex]);

  const activeAwardee = visibleAwardees[activeIndex] || null;

  // 설정 변경 시 로컬 즉시 백업
  const updateConfig = useCallback(
    (patch) => {
      setConfig((prev) => {
        const next = { ...prev, ...patch };
        if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(`${LOCAL_KEY_PREFIX}${tournamentId}`, JSON.stringify(next));
          } catch (_) {}
        }
        return next;
      });
    },
    [tournamentId]
  );

  // 운영자 전용: 상장 서식·로고·직인을 Firestore(assets/certificate)에 저장 (참가 선수에게 동일 반영)
  const handleSaveConfigToServer = async () => {
    if (!isAdmin || !tournament?.id || savingConfig) return;
    setSavingConfig(true);
    try {
      const serializedSize = JSON.stringify(config).length;
      if (serializedSize > 780000) {
        showNotice(
          '용량 초과',
          '업로드한 로고·직인 이미지 용량이 너무 큽니다. 더 작은 이미지로 다시 등록해 주세요.'
        );
        return;
      }
      await setDoc(
        doc(db, 'tournaments', tournament.id, 'assets', 'certificate'),
        {
          config,
          updatedAt: Date.now(),
        },
        { merge: true }
      );
      showNotice(
        '저장 완료',
        '상장 서식(기관명·직인·로고·호수 설정)이 대회 서버에 저장되었습니다.\n참가 선수가 본인 상장을 저장할 때도 동일한 서식이 적용됩니다.'
      );
    } catch (err) {
      showNotice(
        '서버 저장 안내',
        `로컬에는 저장되었으나 서버 저장 권한이 제한되었습니다.\n(${err?.message || 'firestore.rules의 assets 규칙을 확인해 주세요.'})`
      );
    } finally {
      setSavingConfig(false);
    }
  };

  // 시작 호수 변경 시 전체 수상자 일괄 연번 재계산
  const handleStartNumberChange = (val) => {
    const startNum = Math.max(1, parseInt(val, 10) || 1);
    updateConfig({ serialStartNumber: startNum });
    setAwardees((prev) => prev.map((item, idx) => ({ ...item, serialNo: startNum + idx })));
  };

  // 워터마크 / 직인 투명 PNG 업로드
  const handleImageUpload = (fieldKey, maxDim = 480) => {
    if (!isAdmin || Platform.OS !== 'web') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const resized = await compressTransparentPngOnWeb(reader.result, maxDim);
          updateConfig({ [fieldKey]: resized });
        } catch (err) {
          showNotice('이미지 오류', err?.message || '이미지 처리에 실패했습니다.');
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  // 실시간 A4 미리보기 렌더링
  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || !activeAwardee) {
      setPreviewDataUrl('');
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const canvas = await renderCertificateToCanvas(activeAwardee, config, tournamentName);
        if (!cancelled) setPreviewDataUrl(canvas.toDataURL('image/jpeg', 0.88));
        canvas.width = 1;
        canvas.height = 1;
      } catch (_) {}
    }, 160);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, activeAwardee, config, tournamentName]);

  // 참가 선수 본인 확인 (성명 + 4자리 PIN 대조 — 대회 종료 후에도 동작)
  const handleVerifyParticipant = async () => {
    const rawName = verifyNameInput.trim();
    const cleanPin = verifyPinInput.replace(/[^0-9]/g, '').trim();
    if (hasDecimalGradeError(rawName)) {
      showNotice('입력 확인', '성명에는 소수점 부수를 빼고 이름만 입력해 주세요.');
      return;
    }
    if (!rawName || cleanPin.length !== 4) {
      showNotice('입력 확인', '성명과 4자리 숫자 PIN 번호를 정확히 입력해 주세요.');
      return;
    }

    setVerifying(true);
    try {
      const normIn = normalizeName(rawName);
      const pureIn = stripGradeSuffix(rawName);
      const nameHit = (cName, cReal = '') => {
        const n1 = normalizeName(cName || '');
        const p1 = stripGradeSuffix(cReal || cName || '');
        return (normIn && n1 && normIn === n1) || (pureIn && p1 && pureIn === p1);
      };
      const pinHit = (candidatePins = []) =>
        candidatePins
          .map((v) => String(v || '').replace(/[^0-9]/g, ''))
          .some((p) => p.length === 4 && p === cleanPin);

      const fallbackPin = tournament?.selfScoringPin || '';
      let matchedIdentity = null;

      // 1) 수상자 원천 데이터 내장 PIN 대조
      for (const a of rawAwardees || []) {
        if (!a.isTeam && nameHit(a.name, a.realName) && pinHit([a.pin, fallbackPin])) {
          matchedIdentity = {
            name: a.name || a.realName || rawName,
            realName: a.realName || stripGradeSuffix(a.name || rawName),
            playerId: a.playerId || null,
            teamId: null,
          };
          break;
        }
        if (a.isTeam && Array.isArray(a.members)) {
          const m = a.members.find(
            (mem) =>
              nameHit(mem.name, mem.realName) &&
              pinHit([mem.pin, a.captainPin, fallbackPin])
          );
          if (m) {
            matchedIdentity = {
              name: m.name || m.realName || rawName,
              realName: m.realName || stripGradeSuffix(m.name || rawName),
              playerId: m.playerId || null,
              teamId: a.teamId || null,
            };
            break;
          }
        }
      }

      // 2) 공용 선수 DB 대조
      if (!matchedIdentity) {
        const dbHit = (globalPlayers || []).find(
          (p) =>
            nameHit(p.name, p.realName) &&
            pinHit([p.pin, p.scorerPin, extractPhoneLast4(p.phone)])
        );
        if (dbHit) {
          matchedIdentity = {
            name: dbHit.name || dbHit.realName || rawName,
            realName: dbHit.realName || stripGradeSuffix(dbHit.name || rawName),
            playerId: dbHit.playerId || null,
            teamId: null,
          };
        }
      }

      // 3) 구형 registrations 대조
      if (!matchedIdentity) {
        const regHit = (tournament?.registrations || []).find(
          (r) =>
            r.status !== 'rejected' &&
            nameHit(r.name, r.realName) &&
            pinHit([r.pin, extractPhoneLast4(r.phone), fallbackPin])
        );
        if (regHit) {
          matchedIdentity = {
            name: regHit.name || regHit.realName || rawName,
            realName: regHit.realName || stripGradeSuffix(regHit.name || rawName),
            playerId: regHit.playerId || null,
            teamId: null,
          };
        }
      }

      // 4) groupAssignmentsMap 전체 조 대조
      if (!matchedIdentity) {
        Object.values(groupAssignmentsMap || {}).some((assignDoc) =>
          (assignDoc?.groups || []).some((g) =>
            (g.entries || []).some((entry) => {
              if (Array.isArray(entry.members)) {
                const mem = entry.members.find(
                  (m) =>
                    nameHit(m.name, m.realName) &&
                    pinHit([m.pin, entry.captainPin, fallbackPin])
                );
                if (mem) {
                  matchedIdentity = {
                    name: mem.name || mem.realName || rawName,
                    realName: mem.realName || stripGradeSuffix(mem.name || rawName),
                    playerId: mem.playerId || null,
                    teamId: entry.id || null,
                  };
                  return true;
                }
              } else if (
                nameHit(entry.name, entry.realName) &&
                pinHit([entry.pin, fallbackPin])
              ) {
                matchedIdentity = {
                  name: entry.name || entry.realName || rawName,
                  realName: entry.realName || stripGradeSuffix(entry.name || rawName),
                  playerId: entry.playerId || null,
                  teamId: null,
                };
                return true;
              }
              return false;
            })
          )
        );
      }

      // 5) 오픈·단체전 참가신청 원본 서브컬렉션 지연 조회
      if (!matchedIdentity && tournament?.id) {
        const [iSnap, tSnap] = await Promise.all([
          getDocs(collection(db, 'tournaments', tournament.id, 'entries_individual')).catch(() => null),
          getDocs(collection(db, 'tournaments', tournament.id, 'entries_team')).catch(() => null),
        ]);
        if (iSnap) {
          const hit = iSnap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .find((e) => e.status !== 'rejected' && nameHit(e.name, e.realName) && pinHit([e.pin, fallbackPin]));
          if (hit) {
            matchedIdentity = {
              name: hit.name || hit.realName || rawName,
              realName: hit.realName || stripGradeSuffix(hit.name || rawName),
              playerId: hit.playerId || null,
              teamId: null,
            };
          }
        }
        if (!matchedIdentity && tSnap) {
          const teams = tSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          for (const team of teams) {
            if (team.status === 'rejected') continue;
            const mem = (team.members || []).find(
              (m) =>
                nameHit(m.name, m.realName) &&
                pinHit([m.pin, team.captainPin, team.pin, fallbackPin])
            );
            if (mem) {
              matchedIdentity = {
                name: mem.name || mem.realName || rawName,
                realName: mem.realName || stripGradeSuffix(mem.name || rawName),
                playerId: mem.playerId || null,
                teamId: team.id || null,
              };
              break;
            }
          }
        }
      }

      if (!matchedIdentity) {
        showNotice(
          '본인 확인 실패',
          '성명 또는 4자리 PIN 번호가 일치하지 않습니다.\n참가 신청 또는 선수 DB에 등록된 성명과 4자리 PIN을 확인해 주세요.'
        );
        return;
      }

      setVerifiedPlayer(matchedIdentity);
      setVerifyPinInput('');
    } finally {
      setVerifying(false);
    }
  };

  const updateAwardee = (idx, patch) => {
    setAwardees((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const addManualAwardee = () => {
    const nextSerial =
      awardees.length > 0
        ? Math.max(...awardees.map((a) => Number(a.serialNo) || 0)) + 1
        : Math.max(1, parseInt(config.serialStartNumber, 10) || 1);
    const nextList = [
      ...awardees,
      {
        id: `manual_${Date.now()}`,
        selected: true,
        serialNo: nextSerial,
        eventName: '개인전',
        rank: '장려상',
        club: '',
        name: '홍길동',
        rawName: '홍길동',
        grade: '',
        plusMinus: '',
        isTeam: false,
        isSplitMember: false,
        members: [],
      },
    ];
    setAwardees(nextList);
    setActiveIndex(nextList.length - 1);
  };

  const runAction = async (fn, successMsg = '') => {
    setBusy(true);
    try {
      const res = await fn();
      if (successMsg && res?.method === 'download') {
        showNotice('저장 완료', successMsg);
      }
    } catch (err) {
      showNotice('출력 오류', err?.message || '상장 출력 중 오류가 발생했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const selectedCount = awardees.filter((a) => a.selected !== false).length;

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <View style={styles.root}>
        {/* 최상단 헤더 */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>
              {isAdmin ? '📜 수상자 상장 출력 · 관리 (A4)' : '📜 내 수상 상장 저장 (A4 이미지)'}
            </Text>
            <Text style={styles.headerSub}>
              {isAdmin
                ? '운영자 모드 · A4 정사이즈 인쇄 / 다중 PDF / PNG 저장 및 공식 서식 서버 저장'
                : verifiedPlayer
                ? `참가 선수 본인 모드 · ${verifiedPlayer.name}님 본인 수상 상장만 이미지 저장 가능`
                : '참가 선수 본인 확인 후 본인 수상 상장을 A4 이미지(PNG)로 저장할 수 있습니다.'}
            </Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>닫기</Text>
          </TouchableOpacity>
        </View>

        {loadingConfig ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#B45309" />
            <Text style={{ marginTop: 10, color: '#64748B', fontSize: 13 }}>상장 서식을 불러오는 중...</Text>
          </View>
        ) : !isAdmin && config.allowPlayerImageSave === false ? (
          <View style={styles.centerBox}>
            <View style={styles.noticeCard}>
              <Text style={styles.noticeTitle}>🔒 참가 선수 상장 저장 비활성화</Text>
              <Text style={styles.noticeDesc}>
                현재 대회 운영자가 참가 선수 본인의 상장 이미지 저장 기능을 비활성화해 두었습니다.{'\n'}
                상장 발급이 필요하시면 대회 운영자에게 문의해 주세요.
              </Text>
            </View>
          </View>
        ) : !isAdmin && !verifiedPlayer ? (
          <ScrollView contentContainerStyle={styles.verifyWrap} keyboardShouldPersistTaps="handled">
            <View style={styles.verifyCard}>
              <Text style={styles.verifyTitle}>🎯 참가 선수 본인 확인</Text>
              <Text style={styles.verifyDesc}>
                개인정보 보호를 위해 본인 성명과 4자리 PIN 번호를 확인한 뒤{'\n'}
                본인이 수상한 상장(4강 이상 · 풀리그 1~3위)만 A4 고화질 이미지(PNG)로 저장할 수 있습니다.
              </Text>

              <Text style={styles.label}>성명</Text>
              <TextInput
                style={[styles.input, { marginBottom: 10 }]}
                placeholder="예: 홍길동"
                value={verifyNameInput}
                onChangeText={setVerifyNameInput}
                returnKeyType="next"
              />

              <Text style={styles.label}>4자리 PIN 번호</Text>
              <TextInput
                style={[styles.input, { marginBottom: 14 }]}
                placeholder="참가 신청 또는 선수 DB의 숫자 4자리"
                keyboardType="number-pad"
                maxLength={4}
                secureTextEntry
                value={verifyPinInput}
                onChangeText={(v) => setVerifyPinInput(v.replace(/[^0-9]/g, '').slice(0, 4))}
                returnKeyType="done"
                onSubmitEditing={handleVerifyParticipant}
              />

              <TouchableOpacity
                disabled={verifying}
                style={styles.verifyBtn}
                onPress={handleVerifyParticipant}
              >
                <Text style={styles.verifyBtnText}>
                  {verifying ? '본인 확인 중...' : '본인 확인 후 내 상장 보기'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        ) : !isAdmin ? (
          <ScrollView contentContainerStyle={styles.body}>
            <View style={styles.section}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>
                  🏆 {verifiedPlayer.name}님 수상 상장 ({visibleAwardees.length}건)
                </Text>
                <TouchableOpacity
                  style={styles.smallBtnGray}
                  onPress={() => {
                    setVerifiedPlayer(null);
                    setVerifyNameInput('');
                    setVerifyPinInput('');
                  }}
                >
                  <Text style={styles.smallBtnText}>다른 선수 인증</Text>
                </TouchableOpacity>
              </View>

              {visibleAwardees.length === 0 ? (
                <Text style={{ fontSize: 13.5, color: '#64748B', paddingVertical: 18, lineHeight: 21 }}>
                  본인 확인은 완료되었으나, 현재 확정된 입상(4강 이상 · 풀리그 1~3위) 결과에서{' '}
                  <Text style={{ fontWeight: '800', color: '#0F172A' }}>{verifiedPlayer.name}</Text>님의 수상 기록을 찾지 못했습니다.{'\n'}
                  경기가 진행 중이거나 성명 표기가 다른 경우 대회 운영자에게 문의해 주세요.
                </Text>
              ) : (
                <>
                  {visibleAwardees.length > 1 && (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                      {visibleAwardees.map((item, idx) => (
                        <TouchableOpacity
                          key={item.id}
                          onPress={() => setActiveIndex(idx)}
                          style={[styles.chip, idx === activeIndex && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, idx === activeIndex && { color: '#1D4ED8', fontWeight: '800' }]}>
                            [{item.rank}] {item.eventName} · {item.name}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  )}

                  {Platform.OS === 'web' && Boolean(previewDataUrl) && (
                    <View style={styles.previewWrap}>
                      <img
                        src={previewDataUrl}
                        alt="내 상장 A4 미리보기"
                        style={{
                          width: '100%',
                          maxWidth: 460,
                          aspectRatio: '210 / 297',
                          boxShadow: '0 6px 20px rgba(15,23,42,0.18)',
                          borderRadius: 4,
                          display: 'block',
                        }}
                      />
                    </View>
                  )}
                </>
              )}
            </View>
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={styles.body}>
            <View style={isWide ? styles.wideRow : null}>
              <View style={isWide ? styles.wideLeft : null}>
                {/* 1. 수상자 선택 및 개별 수정 */}
                <View style={styles.section}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.sectionTitle}>
                      1. 수상자 목록 ({selectedCount}/{awardees.length}명 선택)
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        style={styles.smallBtnGray}
                        onPress={() => {
                          const allChecked = selectedCount === awardees.length;
                          setAwardees((prev) => prev.map((a) => ({ ...a, selected: !allChecked })));
                        }}
                      >
                        <Text style={styles.smallBtnText}>
                          {selectedCount === awardees.length ? '전체 해제' : '전체 선택'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={addManualAwardee} style={styles.smallBtn}>
                        <Text style={styles.smallBtnText}>+ 수동 추가</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {awardees.length === 0 ? (
                    <Text style={{ fontSize: 12.5, color: '#64748B', paddingVertical: 10 }}>
                      확정된 토너먼트 수상자가 아직 없습니다. [+ 수동 추가]로 상장을 직접 작성할 수 있습니다.
                    </Text>
                  ) : (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 8 }}>
                      {awardees.map((item, idx) => (
                        <TouchableOpacity
                          key={item.id}
                          onPress={() => setActiveIndex(idx)}
                          style={[styles.chip, idx === activeIndex && styles.chipActive]}
                        >
                          <TouchableOpacity
                            onPress={() => updateAwardee(idx, { selected: !item.selected })}
                            style={[styles.checkbox, item.selected !== false && styles.checkboxOn]}
                          >
                            <Text style={{ color: '#fff', fontSize: 11 }}>
                              {item.selected !== false ? '✓' : ''}
                            </Text>
                          </TouchableOpacity>
                          <Text style={[styles.chipText, idx === activeIndex && { color: '#1D4ED8', fontWeight: '800' }]}>
                            [{item.rank}] {item.name}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  )}

                  {activeAwardee && (
                    <View style={styles.grid2}>
                      <View style={styles.field}>
                        <Text style={styles.label}>호수 번호</Text>
                        <TextInput
                          style={styles.input}
                          value={String(activeAwardee.serialNo ?? '')}
                          onChangeText={(v) => updateAwardee(activeIndex, { serialNo: v })}
                        />
                      </View>
                      <View style={styles.field}>
                        <Text style={styles.label}>순위</Text>
                        <TextInput
                          style={styles.input}
                          value={activeAwardee.rank}
                          onChangeText={(v) => updateAwardee(activeIndex, { rank: v })}
                        />
                      </View>
                      <View style={styles.field}>
                        <Text style={styles.label}>종목</Text>
                        <TextInput
                          style={styles.input}
                          value={activeAwardee.eventName}
                          onChangeText={(v) => updateAwardee(activeIndex, { eventName: v })}
                        />
                      </View>
                      <View style={styles.field}>
                        <Text style={styles.label}>소속</Text>
                        <TextInput
                          style={styles.input}
                          value={activeAwardee.club}
                          onChangeText={(v) => updateAwardee(activeIndex, { club: v })}
                        />
                      </View>
                      <View style={styles.field}>
                        <Text style={styles.label}>성명</Text>
                        <TextInput
                          style={styles.input}
                          value={activeAwardee.name}
                          onChangeText={(v) => updateAwardee(activeIndex, { name: v })}
                        />
                      </View>
                      <View style={styles.field}>
                        <Text style={styles.label}>부수 (괄호 표기용)</Text>
                        <TextInput
                          style={styles.input}
                          value={String(activeAwardee.grade ?? '')}
                          onChangeText={(v) => updateAwardee(activeIndex, { grade: v })}
                        />
                      </View>
                    </View>
                  )}
                </View>

                {/* 2. A4 상장 서식 · 기관 · 직인 · 권한 설정 */}
                <View style={styles.section}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.sectionTitle}>2. A4 상장 서식 · 기관 · 직인 설정</Text>
                    <TouchableOpacity
                      disabled={savingConfig}
                      onPress={handleSaveConfigToServer}
                      style={[styles.smallBtn, { backgroundColor: '#0F766E' }]}
                    >
                      <Text style={styles.smallBtnText}>
                        {savingConfig ? '저장 중...' : '☁️ 서식 서버 저장'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>참가 선수 본인 상장 이미지(PNG) 저장 허용</Text>
                    <Switch
                      value={config.allowPlayerImageSave !== false}
                      onValueChange={(v) => updateConfig({ allowPlayerImageSave: v })}
                    />
                  </View>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>금박 테두리 포함 (OFF 시 기성 상장용지 내용만 인쇄)</Text>
                    <Switch
                      value={config.includeBorder !== false}
                      onValueChange={(v) => updateConfig({ includeBorder: v })}
                    />
                  </View>

                  {config.includeBorder === false && (
                    <View style={styles.grid2}>
                      <View style={styles.field}>
                        <Text style={styles.label}>좌우 위치 보정 (mm, +/-)</Text>
                        <TextInput
                          style={styles.input}
                          keyboardType="numeric"
                          value={String(config.offsetXmm ?? 0)}
                          onChangeText={(v) => updateConfig({ offsetXmm: v })}
                        />
                      </View>
                      <View style={styles.field}>
                        <Text style={styles.label}>상하 위치 보정 (mm, +/-)</Text>
                        <TextInput
                          style={styles.input}
                          keyboardType="numeric"
                          value={String(config.offsetYmm ?? 0)}
                          onChangeText={(v) => updateConfig({ offsetYmm: v })}
                        />
                      </View>
                    </View>
                  )}

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>성명 뒤 부수 괄호 표기 (예: 정용준(8))</Text>
                    <Switch
                      value={Boolean(config.showGradeInName)}
                      onValueChange={(v) => updateConfig({ showGradeInName: v })}
                    />
                  </View>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>단체전 팀원별 개별 1인 1장 자동 분할</Text>
                    <Switch
                      value={Boolean(config.splitTeamMembers)}
                      onValueChange={(v) => updateConfig({ splitTeamMembers: v })}
                    />
                  </View>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>붉은 사각 직인 표시</Text>
                    <Switch
                      value={config.showSeal !== false}
                      onValueChange={(v) => updateConfig({ showSeal: v })}
                    />
                  </View>

                  <View style={styles.grid2}>
                    <View style={styles.field}>
                      <Text style={styles.label}>호수 접두사</Text>
                      <TextInput
                        style={styles.input}
                        value={config.serialPrefix}
                        onChangeText={(v) => updateConfig({ serialPrefix: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>시작 번호 (일괄 연번)</Text>
                      <TextInput
                        style={styles.input}
                        keyboardType="numeric"
                        value={String(config.serialStartNumber ?? 1)}
                        onChangeText={handleStartNumberChange}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>수여일자 (YYYY-MM-DD)</Text>
                      <TextInput
                        style={styles.input}
                        value={config.awardDate}
                        onChangeText={(v) => updateConfig({ awardDate: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>글꼴</Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {[
                          { k: 'gungsuh', l: '궁서체' },
                          { k: 'batang', l: '바탕체' },
                        ].map((opt) => (
                          <TouchableOpacity
                            key={opt.k}
                            onPress={() => updateConfig({ fontStyle: opt.k })}
                            style={[styles.fontBtn, config.fontStyle === opt.k && styles.fontBtnActive]}
                          >
                            <Text style={{ fontSize: 12, fontWeight: '700', color: config.fontStyle === opt.k ? '#fff' : '#334155' }}>
                              {opt.l}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>
                  </View>

                  <View style={{ marginTop: 8 }}>
                    <Text style={styles.label}>
                      본문 문구 ({'{subject}'}, {'{tournamentName}'} 자동 치환)
                    </Text>
                    <TextInput
                      style={[styles.input, { height: 74, textAlignVertical: 'top' }]}
                      multiline
                      value={config.bodyTemplate}
                      onChangeText={(v) => updateConfig({ bodyTemplate: v })}
                    />
                  </View>

                  <View style={styles.grid2}>
                    <View style={styles.field}>
                      <Text style={styles.label}>수여기관 직함</Text>
                      <TextInput
                        style={styles.input}
                        value={config.issuerTitle}
                        onChangeText={(v) => updateConfig({ issuerTitle: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>기관장 성명</Text>
                      <TextInput
                        style={styles.input}
                        value={config.issuerName}
                        onChangeText={(v) => updateConfig({ issuerName: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>영문/부제 (선택)</Text>
                      <TextInput
                        style={styles.input}
                        value={config.issuerSubtitle}
                        onChangeText={(v) => updateConfig({ issuerSubtitle: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>자동 사각 직인 문구</Text>
                      <TextInput
                        style={styles.input}
                        value={config.autoSealText}
                        onChangeText={(v) => updateConfig({ autoSealText: v })}
                      />
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                    <TouchableOpacity onPress={() => handleImageUpload('watermarkDataUrl', 520)} style={styles.smallBtn}>
                      <Text style={styles.smallBtnText}>🖼️ 배경 로고 업로드</Text>
                    </TouchableOpacity>
                    {Boolean(config.watermarkDataUrl) && (
                      <TouchableOpacity onPress={() => updateConfig({ watermarkDataUrl: '' })} style={styles.smallBtnGray}>
                        <Text style={styles.smallBtnText}>로고 제거</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity onPress={() => handleImageUpload('sealDataUrl', 360)} style={[styles.smallBtn, { backgroundColor: '#B91C1C' }]}>
                      <Text style={styles.smallBtnText}>🔴 직인 PNG 업로드</Text>
                    </TouchableOpacity>
                    {Boolean(config.sealDataUrl) && (
                      <TouchableOpacity onPress={() => updateConfig({ sealDataUrl: '' })} style={styles.smallBtnGray}>
                        <Text style={styles.smallBtnText}>자동 직인 복원</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              </View>

              {/* 우측/하단: 실시간 A4 미리보기 */}
              {Platform.OS === 'web' && (
                <View style={[styles.section, isWide && styles.wideRight]}>
                  <Text style={styles.sectionTitle}>
                    3. A4 실시간 미리보기 {activeAwardee ? `(${activeAwardee.name})` : ''}
                  </Text>
                  {previewDataUrl ? (
                    <View style={styles.previewWrap}>
                      <img
                        src={previewDataUrl}
                        alt="상장 A4 미리보기"
                        style={{
                          width: '100%',
                          maxWidth: 440,
                          aspectRatio: '210 / 297',
                          boxShadow: '0 6px 20px rgba(15,23,42,0.18)',
                          borderRadius: 4,
                          display: 'block',
                        }}
                      />
                    </View>
                  ) : (
                    <Text style={{ fontSize: 12.5, color: '#94A3B8', textAlign: 'center', paddingVertical: 40 }}>
                      수상자를 선택하면 A4 미리보기가 표시됩니다.
                    </Text>
                  )}
                </View>
              )}
            </View>
          </ScrollView>
        )}

        {/* 하단 액션 바 (권한별 완전 분리) */}
        {!loadingConfig && (isAdmin || (verifiedPlayer && config.allowPlayerImageSave !== false && activeAwardee)) && (
          <View style={styles.footerBar}>
            {busy ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
                <ActivityIndicator size="small" color="#1D4ED8" />
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#1E293B' }}>
                  A4 고해상도 상장 생성 중...
                </Text>
              </View>
            ) : isAdmin ? (
              <>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#1E3A8A' }]}
                  onPress={() => runAction(() => printCertificatesA4Web(awardees, config, tournamentName))}
                >
                  <Text style={styles.actionBtnText}>🖨️ A4 인쇄 ({selectedCount}매)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#DC2626' }]}
                  onPress={() =>
                    runAction(
                      () => exportCertificatesToA4Pdf(awardees, config, tournamentName),
                      `선택된 ${selectedCount}매의 A4 상장 PDF 파일이 저장되었습니다.`
                    )
                  }
                >
                  <Text style={styles.actionBtnText}>📄 A4 PDF ({selectedCount}매)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#059669' }]}
                  onPress={() =>
                    activeAwardee &&
                    runAction(
                      () => exportCertificatePng(activeAwardee, config, tournamentName),
                      `${activeAwardee.name} 상장 이미지(PNG)가 저장되었습니다.`
                    )
                  }
                >
                  <Text style={styles.actionBtnText}>🖼️ 현재 PNG 저장</Text>
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: '#B45309' }]}
                onPress={() =>
                  activeAwardee &&
                  runAction(
                    () => exportCertificatePng(activeAwardee, config, tournamentName),
                    `${activeAwardee.name} 상장 A4 이미지(PNG)가 저장되었습니다.`
                  )
                }
              >
                <Text style={styles.actionBtnText}>🖼️ 내 상장 A4 이미지(PNG) 저장 · 공유</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F1F5F9' },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#0F172A',
    gap: 10,
  },
  headerTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  headerSub: { color: '#94A3B8', fontSize: 11.5, marginTop: 2 },
  closeBtn: { paddingHorizontal: 13, paddingVertical: 7, backgroundColor: '#334155', borderRadius: 8 },
  closeBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  body: { padding: 12, paddingBottom: 32, width: '100%', maxWidth: 1160, alignSelf: 'center' },
  wideRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  wideLeft: { flex: 1.15 },
  wideRight: { flex: 0.85 },
  section: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, gap: 8 },
  switchLabel: { flex: 1, fontSize: 12.5, color: '#334155', fontWeight: '600' },
  grid2: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  field: { width: '48%', minWidth: 140, flexGrow: 1 },
  label: { fontSize: 12, color: '#334155', marginBottom: 4, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    marginRight: 8,
    backgroundColor: '#F8FAFC',
  },
  chipActive: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  chipText: { fontSize: 12, color: '#1E293B', marginLeft: 6, fontWeight: '600' },
  checkbox: {
    width: 17,
    height: 17,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  checkboxOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  smallBtn: { backgroundColor: '#2563EB', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
  smallBtnGray: { backgroundColor: '#64748B', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
  smallBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  fontBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 7, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC' },
  fontBtnActive: { backgroundColor: '#0F172A', borderColor: '#0F172A' },
  previewWrap: { alignItems: 'center', paddingVertical: 6 },
  footerBar: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 10,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  actionBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center', maxWidth: 360 },
  actionBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  noticeCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 22,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  noticeTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  noticeDesc: { fontSize: 13.5, color: '#475569', lineHeight: 21 },
  verifyWrap: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 16 },
  verifyCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  verifyTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A', marginBottom: 6 },
  verifyDesc: { fontSize: 12.5, color: '#64748B', lineHeight: 19, marginBottom: 16 },
  verifyBtn: { backgroundColor: '#B45309', paddingVertical: 13, borderRadius: 10, alignItems: 'center' },
  verifyBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
