// src/team/MatchAssignmentScreen.js
// v10-2: 신청 선수가 0명이어도 공용 선수 DB에서 개인전 선수 불러오기 / 단체전 팀 즉석 편성으로 매칭 진행 가능
import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  Alert,
  Platform,
  StyleSheet,
} from 'react-native';
import {
  collection,
  doc,
  getDoc,
  addDoc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import TeamAutoGroupWizardModal from './TeamAutoGroupWizardModal';
import {
  formatShortPlayerName,
  isGradeInRange,
  validateTeamEntry,
  buildInitialStructures,
  autoMatchEntriesToGroups,
} from './teamDivisionUtils';
import {
  DEFAULT_CLUB_KEY,
  normalizePlayerRecord,
  formatPlayerDbLabel,
  splitPlayerNameAndGrade,
  createDefaultTourneySessions,
  serializeTourneySessionsForFirestore,
} from '../../appUtils';

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

// Firestore 저장 전 undefined 값 재귀 제거 (Timestamp / serverTimestamp 객체는 원형 보존)
const sanitizeFirestoreData = (val) => {
  if (val === undefined) return null;
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => (item === undefined ? null : sanitizeFirestoreData(item)));
  }
  const proto = Object.getPrototypeOf(val);
  if (proto !== Object.prototype && proto !== null) {
    return val;
  }
  const out = {};
  Object.keys(val).forEach((k) => {
    const v = val[k];
    if (v !== undefined) {
      out[k] = sanitizeFirestoreData(v);
    }
  });
  return out;
};


export default function MatchAssignmentScreen({
  db,
  tournament,
  structures = [],
  individualEntries = [],
  teamEntries = [],
  playerDB = [],
  existingAssignmentsMap = {},
  onConfirmMatches,
}) {
  // 1단계 저장 전에도 divisions 기반 자동 폴백해 빈 화면이 뜨지 않게 보장
  const effectiveStructures = useMemo(() => {
    if (Array.isArray(structures) && structures.length > 0) return structures;
    return buildInitialStructures(tournament?.divisions || [], individualEntries, teamEntries);
  }, [structures, tournament?.divisions, individualEntries, teamEntries]);

  const activeStructures = useMemo(
    () => effectiveStructures.filter((s) => s.isActive !== false),
    [effectiveStructures]
  );

  const [activeStructureId, setActiveStructureId] = useState(
    activeStructures[0]?.structureId || null
  );
  const [showAllPool, setShowAllPool] = useState(false);
  const [groupsByStructure, setGroupsByStructure] = useState({});
  const [picked, setPicked] = useState(null);

  // v10-3 자동 조 편성 마법사 모달 상태
  const [wizardVisible, setWizardVisible] = useState(false);

  // 공용 선수 DB 직접 불러오기 / 단체전 팀 즉석 편성 모달 상태
  const [dbPickerVisible, setDbPickerVisible] = useState(false);
  const [dbSearch, setDbSearch] = useState('');
  const [dbFilterStrict, setDbFilterStrict] = useState(true);
  const [dbPickedNames, setDbPickedNames] = useState([]);
  const [quickTeamName, setQuickTeamName] = useState('');

  useEffect(() => {
    if (activeStructures.length > 0 && !activeStructures.some((s) => s.structureId === activeStructureId)) {
      setActiveStructureId(activeStructures[0].structureId);
    }
  }, [activeStructures, activeStructureId]);

  const currentStructure = activeStructures.find(
    (s) => s.structureId === activeStructureId
  );

  const normalizedDb = useMemo(
    () =>
      (playerDB || [])
        .map(normalizePlayerRecord)
        .filter((p) => p.name)
        .map((p) => {
          const parsed = splitPlayerNameAndGrade(p.name, p.grade);
          const g = p.grade !== null && p.grade !== undefined ? Number(p.grade) : parsed.grade ?? 6;
          return {
            ...p,
            realName: p.realName || parsed.realName || p.name,
            resolvedGrade: g,
            resolvedGender: p.gender === 'female' ? 'female' : 'male',
          };
        }),
    [playerDB]
  );

  const currentPool = useMemo(() => {
    if (!currentStructure) return [];
    const basePool = (
      currentStructure.eventType === 'team' ? teamEntries : individualEntries
    ).filter((e) => e.status !== 'rejected');
    if (showAllPool) return basePool;
    return basePool.filter((e) =>
      currentStructure.sourceDivisionIds.includes(e.divisionId)
    );
  }, [currentStructure, individualEntries, teamEntries, showAllPool]);

  // 탭 전환 시 기존 저장된 조 배정 불러오기 또는 빈 조 슬롯 초기화
  useEffect(() => {
    if (!currentStructure) return;
    setGroupsByStructure((prev) => {
      if (prev[currentStructure.structureId]) return prev;
      const saved = existingAssignmentsMap?.[currentStructure.structureId]?.groups;
      if (Array.isArray(saved) && saved.length > 0) {
        return { ...prev, [currentStructure.structureId]: saved };
      }
      const gCount =
        currentStructure.stageMode === 'full_league'
          ? 1
          : Math.max(1, currentStructure.groupCount || 2);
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
  }, [currentStructure, existingAssignmentsMap]);

  const currentGroups = groupsByStructure[activeStructureId] || [];

  const assignedIds = useMemo(() => {
    const set = new Set();
    currentGroups.forEach((g) => (g.entries || []).forEach((e) => set.add(e.id)));
    return set;
  }, [currentGroups]);

  const unassignedEntries = useMemo(
    () => currentPool.filter((e) => !assignedIds.has(e.id)),
    [currentPool, assignedIds]
  );

  // DB 불러오기 모달 후보 목록
  const dbPickerCandidates = useMemo(() => {
    if (!currentStructure) return [];
    const q = dbSearch.trim().toLowerCase();
    return normalizedDb.filter((p) => {
      if (dbFilterStrict) {
        const gOk = currentStructure.gender === 'mixed' || p.resolvedGender === currentStructure.gender;
        const rOk = isGradeInRange(p.resolvedGrade, currentStructure.minGrade, currentStructure.maxGrade);
        if (!gOk || !rOk) return false;
      }
      if (!q) return true;
      return (
        p.realName.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.club && p.club.toLowerCase().includes(q))
      );
    });
  }, [normalizedDb, currentStructure, dbFilterStrict, dbSearch]);

  const openDbPickerModal = () => {
    setDbSearch('');
    setDbPickedNames([]);
    setQuickTeamName('');
    setDbFilterStrict(true);
    setDbPickerVisible(true);
  };

  const toggleDbPick = (playerKey) => {
    setDbPickedNames((prev) =>
      prev.includes(playerKey) ? prev.filter((k) => k !== playerKey) : [...prev, playerKey]
    );
  };

  // 선택한 DB 선수들을 개인전 신청 풀에 일괄 등록하거나 단체전 팀으로 즉석 편성
  const handleConfirmDbImport = async () => {
    if (!currentStructure || dbPickedNames.length === 0) {
      notify('선택 확인', '불러올 선수를 선택해 주세요.');
      return;
    }

    const pickedObjs = normalizedDb.filter((p) => dbPickedNames.includes(p.name));
    const targetDivId = currentStructure.sourceDivisionIds?.[0] || currentStructure.structureId;

    try {
      if (currentStructure.eventType === 'individual') {
        const existingNames = new Set(currentPool.map((e) => e.realName || e.name));
        let added = 0;
        for (const p of pickedObjs) {
          if (existingNames.has(p.realName) || existingNames.has(p.name)) continue;
          await addDoc(collection(db, 'tournaments', tournament.id, 'entries_individual'), {
            divisionId: targetDivId,
            divisionName: currentStructure.name,
            name: formatShortPlayerName(p.realName, p.resolvedGrade),
            realName: p.realName,
            clubName: p.club && p.club !== DEFAULT_CLUB_KEY ? p.club : '',
            pin: p.pin || p.scorerPin || '',
            gender: p.resolvedGender,
            grade: p.resolvedGrade,
            status: 'approved',
            createdAt: serverTimestamp(),
          });
          added += 1;
        }
        if (added > 0) {
          setDoc(
            doc(db, 'tournaments', tournament.id),
            {
              entrySummary: {
                individual: (individualEntries || []).filter((e) => e.status !== 'rejected').length + added,
                team: (teamEntries || []).filter((e) => e.status !== 'rejected').length,
              },
            },
            { merge: true }
          ).catch(() => {});
        }
        setDbPickerVisible(false);
        notify('DB 불러오기 완료', `공용 선수 DB에서 ${added}명이 대기 명단에 추가되었습니다.`);
      } else {
        // 단체전 팀 즉석 편성
        const members = pickedObjs.map((p) => ({
          name: formatShortPlayerName(p.realName, p.resolvedGrade),
          realName: p.realName,
          gender: p.resolvedGender,
          grade: p.resolvedGrade,
          club: p.club && p.club !== DEFAULT_CLUB_KEY ? p.club : '',
          pin: p.pin || p.scorerPin || '',
        }));
        const check = validateTeamEntry(members, currentStructure);
        const tName =
          quickTeamName.trim() ||
          `${members[0]?.club || '부여'} ${teamEntries.length + 1}팀`;

        const doSaveTeam = async () => {
          await addDoc(collection(db, 'tournaments', tournament.id, 'entries_team'), {
            divisionId: targetDivId,
            divisionName: currentStructure.name,
            teamName: tName,
            clubName: members[0]?.club || '',
            captainName: members[0]?.name || '',
            captainRealName: members[0]?.realName || '',
            captainPin: members[0]?.pin || '',
            gradeSum: check.gradeSum,
            members,
            status: 'approved',
            createdAt: serverTimestamp(),
          });
          setDoc(
            doc(db, 'tournaments', tournament.id),
            {
              entrySummary: {
                individual: (individualEntries || []).filter((e) => e.status !== 'rejected').length,
                team: (teamEntries || []).filter((e) => e.status !== 'rejected').length + 1,
              },
            },
            { merge: true }
          ).catch(() => {});
          setDbPickerVisible(false);
          notify('팀 편성 완료', `[${tName}] 팀이 단체전 대기 명단에 추가되었습니다.`);
        };

        if (!check.isValid) {
          if (Platform.OS === 'web' && typeof window !== 'undefined') {
            if (window.confirm(`부수/인원 조건 안내:\n${check.errors.join('\n')}\n\n운영자 권한으로 그대로 팀을 편성할까요?`)) {
              await doSaveTeam();
            }
          } else {
            Alert.alert('조건 확인', `${check.errors.join('\n')}\n\n운영자 권한으로 팀을 편성할까요?`, [
              { text: '취소', style: 'cancel' },
              { text: '편성 진행', onPress: doSaveTeam },
            ]);
          }
          return;
        }
        await doSaveTeam();
      }
    } catch (err) {
      notify('오류', err.message);
    }
  };

  const handleAutoMatch = () => {
    if (!currentStructure) return;
    if (currentPool.length === 0) {
      notify('명단 없음', '먼저 [공용 DB 불러오기] 또는 참가 신청으로 선수/팀을 추가해 주세요.');
      return;
    }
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
      // 아직 matchStructures가 저장 안 된 상태였다면 함께 저장
      if (!tournament.matchStructures?.length) {
        await setDoc(
          doc(db, 'tournaments', tournament.id),
          { matchStructures: effectiveStructures, updatedAt: Date.now() },
          { merge: true }
        );
      }

      await setDoc(
        doc(db, 'tournaments', tournament.id, 'group_assignments', activeStructureId),
        sanitizeFirestoreData({
          structure: currentStructure,
          groups: currentGroups,
          locked: true,
          updatedAt: serverTimestamp(),
        })
      );

      // v10-3: 개인전 부서 확정 시 부서 전용 ind_divisions/{structureId} 문서에 조 명단 자동 동기화
      // (v11.0.1 수정: hasStarted를 Boolean()으로 강제 변환 및 sanitizeFirestoreData로 undefined 저장 원천 차단)
      if (currentStructure.eventType === 'individual') {
        const indRef = doc(db, 'tournaments', tournament.id, 'ind_divisions', activeStructureId);
        const prevSnap = await getDoc(indRef).catch(() => null);
        const prevData = prevSnap && prevSnap.exists() ? prevSnap.data() : null;
        const prevLeagueMap = {};
        (prevData?.leagueSessions || []).forEach((ls) => {
          if (ls?.id) prevLeagueMap[ls.id] = ls;
        });

        const nextLeagueSessions = currentGroups.map((g, gIdx) => {
          const prev = prevLeagueMap[g.groupId] || null;
          const players = (g.entries || []).map((e) =>
            formatShortPlayerName(e.realName || e.name, e.grade)
          );
          const hasStarted = Boolean(prev && Array.isArray(prev.matches) && prev.matches.length > 0);
          return {
            id: g.groupId || `G${gIdx + 1}`,
            name: g.groupName || `${gIdx + 1}조`,
            players,
            matches: hasStarted ? prev.matches : [],
            tieBreakers: hasStarted ? prev.tieBreakers || {} : {},
            isLocked: hasStarted,
          };
        });

        await setDoc(
          indRef,
          sanitizeFirestoreData({
            structureId: activeStructureId,
            divisionName: currentStructure.name || '',
            leagueSessions: nextLeagueSessions,
            tourneySessions:
              Array.isArray(prevData?.tourneySessions) && prevData.tourneySessions.length > 0
                ? prevData.tourneySessions
                : serializeTourneySessionsForFirestore(createDefaultTourneySessions()),
            rankingSystem: prevData?.rankingSystem || tournament?.rankingSystem || 'wins',
            savedBrackets: Array.isArray(prevData?.savedBrackets) ? prevData.savedBrackets : [],
            updatedAt: Date.now(),
          }),
          { merge: true }
        );
      }

      notify(
        '매칭 확정',
        `${currentStructure.name} 조편성이 저장되었습니다.
[대회보기] 화면에서 확정된 조편성을 확인·수정하고 경기를 시작할 수 있습니다.`
      );
      if (onConfirmMatches) onConfirmMatches(currentStructure, currentGroups);
    } catch (err) {
      notify('저장 오류', err.message);
    }
  };

  const handleConfirm = async () => {
    const totalAssigned = currentGroups.reduce((acc, g) => acc + (g.entries?.length || 0), 0);
    if (totalAssigned === 0) {
      notify('배정 확인', '최소 1명(팀) 이상 조에 배정한 뒤 확정해 주세요.');
      return;
    }
    if (unassignedEntries.length > 0) {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (window.confirm(`아직 배정되지 않은 ${unassignedEntries.length}명(팀)이 있습니다. 그대로 확정하시겠습니까?`)) {
          await persistAssignment();
        }
      } else {
        Alert.alert(
          '미배정 인원 확인',
          `아직 배정되지 않은 ${unassignedEntries.length}명(팀)이 있습니다. 그대로 확정하시겠습니까?`,
          [
            { text: '취소', style: 'cancel' },
            { text: '확정 진행', onPress: persistAssignment },
          ]
        );
      }
      return;
    }
    await persistAssignment();
  };

  // 대진표·매칭 슬롯용 짧은 표기: 박상일(6)
  const renderEntryLabel = (entry) => {
    if (currentStructure?.eventType === 'team') {
      return `${entry.teamName} (합 ${entry.gradeSum ?? '-'}부)`;
    }
    const shortName = formatShortPlayerName(entry.realName || entry.name, entry.grade);
    return entry.clubName ? `${shortName} · ${entry.clubName}` : shortName;
  };

  if (!currentStructure) {
    return (
      <View style={styles.emptyBox}>
        <Text>활성화된 경기 구조가 없습니다. 1단계에서 부서를 추가하거나 활성화해 주세요.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* v11.0: 부서가 2개 이상일 때만 상단 부서 전환 탭 표시 (단일 약식대회는 깔끔하게 숨김) */}
      {activeStructures.length > 1 && (
      <View style={styles.tabBar}>
        {activeStructures.map((s) => {
          const active = s.structureId === activeStructureId;
          const isTeam = s.eventType === 'team';
          return (
            <TouchableOpacity
              key={s.structureId}
              style={[
                styles.tab,
                active && (isTeam ? styles.tabActiveTeam : styles.tabActive),
              ]}
              onPress={() => setActiveStructureId(s.structureId)}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>
                [{isTeam ? '단체' : '개인'}] {s.name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      )}

      {/* 툴바: 공용 선수 DB 불러오기 / 자동 조 편성 마법사 / 빠른 분산 / 타 부서 보기 / 비우기 */}
      <View style={styles.toolbar}>
        <TouchableOpacity style={styles.dbImportBtn} onPress={openDbPickerModal}>
          <Text style={styles.dbImportTxt}>
            {currentStructure.eventType === 'team'
              ? '+ DB 선수로 팀 편성'
              : '👥 선수 DB 불러오기'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.wizardBtn}
          onPress={() => {
            if (currentPool.length < 2) {
              notify('명단 부족', '먼저 [선수 DB 불러오기 / 팀 편성]으로 2명(팀) 이상 추가해 주세요.');
              return;
            }
            setWizardVisible(true);
          }}
        >
          <Text style={styles.wizardBtnTxt}>🪄 자동 조 편성 마법사</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.autoBtn} onPress={handleAutoMatch}>
          <Text style={styles.autoBtnText}>빠른 균등 배치</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.filterBtn, showAllPool && styles.filterBtnOn]}
          onPress={() => setShowAllPool((v) => !v)}
        >
          <Text style={[styles.filterBtnText, showAllPool && { color: '#FFF' }]}>
            {showAllPool ? '전체 보기' : '타 부서 보기'}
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

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.poolCard}>
          <Text style={styles.poolTitle}>
            미배정 대기 ({unassignedEntries.length}
            {currentStructure.eventType === 'team' ? '팀' : '명'})
          </Text>
          <View style={styles.chipWrap}>
            {unassignedEntries.length === 0 ? (
              <Text style={styles.allDoneText}>
                {currentPool.length === 0
                  ? '신청자가 없습니다. 상단 [선수 DB 불러오기 / 팀 편성] 버튼으로 바로 추가해 매칭하세요.'
                  : '모든 참가자가 조에 배정되었습니다.'}
              </Text>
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

      {/* v10-3 개인전·단체전 공용 자동 조 편성 마법사 모달 */}
      <TeamAutoGroupWizardModal
        visible={wizardVisible}
        structure={currentStructure}
        poolEntries={currentPool}
        playerDB={playerDB}
        onApplyGroups={(newGroups) => {
          setGroupsByStructure((prev) => ({
            ...prev,
            [activeStructureId]: newGroups,
          }));
          setPicked(null);
        }}
        onClose={() => setWizardVisible(false)}
      />

      {/* 공용 선수 DB 불러오기 / 단체전 팀 즉석 편성 모달 */}
      <Modal visible={dbPickerVisible} transparent animationType="slide" onRequestClose={() => setDbPickerVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.groupHeader}>
              <Text style={styles.modalTitle}>
                {currentStructure.eventType === 'team'
                  ? '👥 공용 DB 선수로 단체전 팀 편성'
                  : '👥 공용 선수 DB에서 참가자 불러오기'}
              </Text>
              <TouchableOpacity onPress={() => setDbPickerVisible(false)}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#64748B' }}>✕</Text>
              </TouchableOpacity>
            </View>

            {currentStructure.eventType === 'team' && (
              <TextInput
                style={styles.modalInput}
                placeholder="편성할 팀명 입력 (예: 부여굿뜨래 A)"
                value={quickTeamName}
                onChangeText={setQuickTeamName}
              />
            )}

            <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
              <TextInput
                style={[styles.modalInput, { flex: 1, marginBottom: 0 }]}
                placeholder="선수 이름·클럽 검색..."
                value={dbSearch}
                onChangeText={setDbSearch}
              />
              <TouchableOpacity
                style={[styles.filterToggle, !dbFilterStrict && styles.filterToggleAll]}
                onPress={() => setDbFilterStrict((v) => !v)}
              >
                <Text style={[styles.filterToggleTxt, !dbFilterStrict && { color: '#FFF' }]}>
                  {dbFilterStrict ? '부서 조건만' : 'DB 전체'}
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 12, color: '#2563EB', fontWeight: '700', marginBottom: 6 }}>
              선택됨: {dbPickedNames.length}명
              {currentStructure.eventType === 'team' ? ' (3~4명 선택 권장)' : ''}
            </Text>

            <ScrollView style={{ maxHeight: 320 }}>
              {dbPickerCandidates.length === 0 ? (
                <Text style={{ color: '#94A3B8', textAlign: 'center', paddingVertical: 20 }}>
                  조건에 맞는 선수가 없습니다. [부서 조건만] 버튼을 눌러 DB 전체를 확인해 보세요.
                </Text>
              ) : (
                <View style={styles.chipWrap}>
                  {dbPickerCandidates.map((p, idx) => {
                    const checked = dbPickedNames.includes(p.name);
                    return (
                      <TouchableOpacity
                        key={`dbp-${p.name}-${idx}`}
                        style={[styles.entryChip, checked && styles.entryChipPicked]}
                        onPress={() => toggleDbPick(p.name)}
                      >
                        <Text style={[styles.entryChipText, checked && styles.entryChipTextPicked]}>
                          {checked ? '✓ ' : '+ '}
                          {formatPlayerDbLabel(p)}
                          {p.club && p.club !== DEFAULT_CLUB_KEY ? ` · ${p.club}` : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </ScrollView>

            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <TouchableOpacity
                style={[styles.clearBtn, { flex: 1, alignItems: 'center', backgroundColor: '#E2E8F0' }]}
                onPress={() => setDbPickerVisible(false)}
              >
                <Text style={{ fontWeight: '700', color: '#334155' }}>취소</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmBtn, { flex: 2, paddingVertical: 11 }]}
                onPress={handleConfirmDbImport}
              >
                <Text style={styles.confirmBtnText}>
                  {currentStructure.eventType === 'team'
                    ? `팀 편성 완료 (${dbPickedNames.length}명)`
                    : `선택 선수 ${dbPickedNames.length}명 불러오기`}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FA' },
  emptyBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  tabBar: {
    flexShrink: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  tab: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  tabActive: { backgroundColor: '#1D4ED8', borderColor: '#1D4ED8' },
  tabActiveTeam: { backgroundColor: '#7C3AED', borderColor: '#7C3AED' },
  tabText: { fontSize: 12.5, fontWeight: '600', color: '#475569' },
  tabTextActive: { color: '#FFF', fontWeight: '700' },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 10, backgroundColor: '#FFF', borderBottomWidth: 1, borderColor: '#E2E8F0' },
  dbImportBtn: { backgroundColor: '#7C3AED', paddingHorizontal: 11, paddingVertical: 9, borderRadius: 8 },
  dbImportTxt: { color: '#FFF', fontWeight: '700', fontSize: 12 },
  wizardBtn: { backgroundColor: '#6D28D9', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 8 },
  wizardBtnTxt: { color: '#FFF', fontWeight: '800', fontSize: 12 },
  autoBtn: { backgroundColor: '#2563EB', paddingHorizontal: 11, paddingVertical: 9, borderRadius: 8 },
  autoBtnText: { color: '#FFF', fontWeight: '700', fontSize: 12 },
  filterBtn: { backgroundColor: '#EDF2F7', paddingHorizontal: 10, paddingVertical: 9, borderRadius: 8 },
  filterBtnOn: { backgroundColor: '#475569' },
  filterBtnText: { color: '#334155', fontWeight: '600', fontSize: 12 },
  clearBtn: { paddingHorizontal: 11, backgroundColor: '#FEE2E2', paddingVertical: 9, borderRadius: 8, justifyContent: 'center' },
  clearBtnText: { color: '#DC2626', fontWeight: '700', fontSize: 12 },
  pickedBanner: { backgroundColor: '#FEF3C7', paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pickedText: { flex: 1, fontSize: 12, fontWeight: '700', color: '#92400E' },
  removeLink: { fontSize: 12, fontWeight: '700', color: '#DC2626', marginLeft: 10 },
  scrollContent: { padding: 14, paddingBottom: 90, width: '100%', maxWidth: 960, alignSelf: 'center' },
  poolCard: { backgroundColor: '#FFF', borderRadius: 12, padding: 12, marginBottom: 14, borderWidth: 1, borderColor: '#CBD5E0' },
  poolTitle: { fontSize: 14, fontWeight: '700', color: '#1E293B', marginBottom: 8 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  allDoneText: { fontSize: 12, color: '#475569', fontWeight: '600', lineHeight: 18 },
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
  confirmBtn: { backgroundColor: '#16A34A', paddingVertical: 14, borderRadius: 10, alignItems: 'center', maxWidth: 960, width: '100%', alignSelf: 'center' },
  confirmBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: 16 },
  modalCard: { backgroundColor: '#FFF', borderRadius: 14, padding: 16, width: '100%', maxWidth: 560, alignSelf: 'center' },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#1E3A8A' },
  modalInput: { borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8, backgroundColor: '#FFF', fontSize: 13.5 },
  filterToggle: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', borderRadius: 8, paddingHorizontal: 10, justifyContent: 'center' },
  filterToggleAll: { backgroundColor: '#475569', borderColor: '#475569' },
  filterToggleTxt: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },
});
