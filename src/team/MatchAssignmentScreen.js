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
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import TeamAutoGroupWizardModal from './TeamAutoGroupWizardModal';
import AutoTeamBuilderWizardModal from './AutoTeamBuilderWizardModal';
import {
  getGradeLabel,
  formatShortPlayerName,
  formatTeamWithMembers,
  isGradeInRange,
  isSoloTeamEntry,
  getEffectiveTeamMinPlayers,
  resolveSameClubTeamName,
  validateTeamEntry,
  buildInitialStructures,
  autoMatchEntriesToGroups,
  generateTeamLeagueMatches,
  resolveTeamFormatMeta,
  getDefaultKnockoutPresets,
  buildTourneySessionsFromPresets,
} from './teamDivisionUtils';
import {
  extractLeagueMatches,
  buildMatchesMapPayload,
} from './firestoreOptimizedUtils';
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

const askConfirm = (title, msg, onYes) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${msg}`)) onYes();
  } else {
    Alert.alert(title, msg, [
      { text: '취소', style: 'cancel' },
      { text: '확인', style: 'destructive', onPress: onYes },
    ]);
  }
};

const normKey = (s) =>
  String(s || '')
    .replace(/\((선수부|선|\d+부?|\d+[+-]?)\)\s*$/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();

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
  const [renameGroupTarget, setRenameGroupTarget] = useState(null); // { groupId, groupName }
  const [renameGroupInput, setRenameGroupInput] = useState('');

  // v10-3 자동 조 편성 마법사 & v11.1 단체전 자동 팀편성 마법사 모달 상태
  const [wizardVisible, setWizardVisible] = useState(false);
  const [autoTeamWizardVisible, setAutoTeamWizardVisible] = useState(false);

  // 공용 선수 DB 직접 불러오기 / 단체전 팀 즉석 편성 모달 상태 (v11.0.2: 전체·동호회별·부수별·성별 선택 강화)
  const [dbPickerVisible, setDbPickerVisible] = useState(false);
  const [dbSearch, setDbSearch] = useState('');
  const [dbFilterStrict, setDbFilterStrict] = useState(true);
  const [dbClubFilter, setDbClubFilter] = useState('ALL');       // 'ALL' | clubName
  const [dbClubFilterExpanded, setDbClubFilterExpanded] = useState(false); // 동호회별 필터 감추기/펼치기
  const [dbGradeFilters, setDbGradeFilters] = useState([]);      // [] = 전체 부수, [6, 7] = 다중 부수 필터
  const [dbGenderFilter, setDbGenderFilter] = useState('ALL');   // 'ALL' | 'male' | 'female'
  const [dbHideExisting, setDbHideExisting] = useState(false);   // 이미 대기/조에 등록된 선수 숨김 토글
  const [dbOnlyIndividual, setDbOnlyIndividual] = useState(false); // 수동 팀 편성: 개인전 선택 선수만 불러오기 필터
  const [dbOnlySoloTeam, setDbOnlySoloTeam] = useState(false); // 수동 팀 편성: 단체전 개인신청자만 불러오기 필터
  const [dbPickedNames, setDbPickedNames] = useState([]);
  const [dbImporting, setDbImporting] = useState(false);
  const [quickTeamName, setQuickTeamName] = useState('');
  const [editingTeamEntry, setEditingTeamEntry] = useState(null);      // null=신규 팀 편성, teamObj=기존 팀 수정
  const [customTeamMembers, setCustomTeamMembers] = useState([]);      // DB에 없는 팀원 보존용

  useEffect(() => {
    if (activeStructures.length > 0 && !activeStructures.some((s) => s.structureId === activeStructureId)) {
      setActiveStructureId(activeStructures[0].structureId);
    }
  }, [activeStructures, activeStructureId]);

  const currentStructure = activeStructures.find(
    (s) => s.structureId === activeStructureId
  );

  // 개인전에서 선택(등록·조편성)된 전체 선수 목록 (단체전 자동·수동 팀편성 공용 불러오기)
  const individualSelectedPlayers = useMemo(() => {
    const byKey = new Map();
    const pushInd = (entry) => {
      if (!entry || entry.status === 'rejected' || Array.isArray(entry.members)) return;
      const k = normKey(entry.realName || entry.name);
      if (!k || byKey.has(k)) return;
      byKey.set(k, entry);
    };
    (individualEntries || []).forEach(pushInd);
    (effectiveStructures || [])
      .filter((s) => s && s.eventType === 'individual')
      .forEach((s) => {
        (groupsByStructure?.[s.structureId] || []).forEach((g) => {
          (g.entries || []).forEach(pushInd);
        });
        (existingAssignmentsMap?.[s.structureId]?.groups || []).forEach((g) => {
          (g.entries || []).forEach(pushInd);
        });
      });
    return Array.from(byKey.values());
  }, [individualEntries, effectiveStructures, groupsByStructure, existingAssignmentsMap]);

  const individualKeySet = useMemo(() => {
    const set = new Set();
    (individualSelectedPlayers || []).forEach((ind) => {
      const k = normKey(ind.realName || ind.name);
      if (k) set.add(k);
    });
    return set;
  }, [individualSelectedPlayers]);

  const normalizedDb = useMemo(() => {
    const baseList = (playerDB || [])
      .map(normalizePlayerRecord)
      .filter((p) => p.name)
      .map((p) => {
        const parsed = splitPlayerNameAndGrade(p.name || p.realName, p.grade);
        const g = p.grade !== null && p.grade !== undefined ? Number(p.grade) : parsed.grade ?? 6;
        const isPlus = Boolean(p.gradePlus || p.plusMinus === '+' || parsed.plusMinus === '+');
        return {
          ...p,
          realName: p.realName || parsed.realName || p.name,
          resolvedGrade: g,
          gradePlus: isPlus,
          plusMinus: isPlus ? '+' : p.plusMinus || '',
          resolvedGender: p.gender === 'female' ? 'female' : 'male',
        };
      });

    // 공용 DB에 아직 없는 개인전 신청/편성 선수도 수동 팀편성에서 누락 없이 불러올 수 있도록 병합
    const seenKeys = new Set(baseList.map((p) => normKey(p.realName || p.name)));
    const extras = [];
    (individualSelectedPlayers || []).forEach((ind) => {
      const k = normKey(ind.realName || ind.name);
      if (!k || seenKeys.has(k)) return;
      seenKeys.add(k);
      const parsed = splitPlayerNameAndGrade(ind.name || ind.realName, ind.grade);
      const g =
        ind.grade !== null && ind.grade !== undefined && ind.grade !== ''
          ? Number(ind.grade)
          : parsed.grade ?? 6;
      const isPlus = Boolean(ind.gradePlus || ind.plusMinus === '+' || parsed.plusMinus === '+');
      const rName = ind.realName || parsed.realName || ind.name || '';
      extras.push({
        ...normalizePlayerRecord({
          name: formatShortPlayerName(rName, g, isPlus ? '+' : ''),
          realName: rName,
          grade: g,
          gradePlus: isPlus,
          plusMinus: isPlus ? '+' : ind.plusMinus || '',
          gender: ind.gender === 'female' ? 'female' : 'male',
          club: ind.clubName || ind.club || DEFAULT_CLUB_KEY,
          pin: ind.pin || '',
        }),
        realName: rName,
        resolvedGrade: g,
        gradePlus: isPlus,
        plusMinus: isPlus ? '+' : ind.plusMinus || '',
        resolvedGender: ind.gender === 'female' ? 'female' : 'male',
      });
    });

    // 공용 DB에 아직 없는 단체전 개인신청자(팀 미배정)도 수동 팀편성에서 불러올 수 있도록 병합
    (teamEntries || []).forEach((te) => {
      if (!te || te.status === 'rejected' || !isSoloTeamEntry(te)) return;
      const m = (te.members || [])[0] || {
        name: te.captainName,
        realName: te.captainRealName,
        grade: te.gradeSum,
        gender: 'male',
        club: te.clubName,
        pin: te.captainPin,
      };
      const k = normKey(m.realName || m.name);
      if (!k || seenKeys.has(k)) return;
      seenKeys.add(k);
      const parsed = splitPlayerNameAndGrade(m.name || m.realName, m.grade);
      const g =
        m.grade !== null && m.grade !== undefined && m.grade !== ''
          ? Number(m.grade)
          : parsed.grade ?? 6;
      const isPlus = Boolean(m.gradePlus || m.plusMinus === '+' || parsed.plusMinus === '+');
      const rName = m.realName || parsed.realName || m.name || '';
      extras.push({
        ...normalizePlayerRecord({
          name: formatShortPlayerName(rName, g, isPlus ? '+' : ''),
          realName: rName,
          grade: g,
          gradePlus: isPlus,
          plusMinus: isPlus ? '+' : m.plusMinus || '',
          gender: m.gender === 'female' ? 'female' : 'male',
          club: m.club || te.clubName || DEFAULT_CLUB_KEY,
          pin: m.pin || te.captainPin || '',
        }),
        realName: rName,
        resolvedGrade: g,
        gradePlus: isPlus,
        plusMinus: isPlus ? '+' : m.plusMinus || '',
        resolvedGender: m.gender === 'female' ? 'female' : 'male',
      });
    });

    return [...baseList, ...extras];
  }, [playerDB, individualSelectedPlayers, teamEntries]);

  // 단체전 개인 신청자(팀명·팀원 미입력 · 1인 대기) 목록 분리
  const soloTeamEntries = useMemo(() => {
    if (!currentStructure || currentStructure.eventType !== 'team') return [];
    const base = (teamEntries || []).filter(
      (e) => e && e.status !== 'rejected' && isSoloTeamEntry(e)
    );
    if (showAllPool) return base;
    return base.filter((e) => currentStructure.sourceDivisionIds.includes(e.divisionId));
  }, [currentStructure, teamEntries, showAllPool]);

  const soloTeamKeySet = useMemo(() => {
    const s = new Set();
    soloTeamEntries.forEach((te) => {
      const m = (te.members || [])[0];
      const k = normKey(m?.realName || m?.name || te.captainRealName || te.captainName);
      if (k) s.add(k);
    });
    return s;
  }, [soloTeamEntries]);

  const currentPool = useMemo(() => {
    if (!currentStructure) return [];
    const basePool = (
      currentStructure.eventType === 'team'
        ? (teamEntries || []).filter((e) => e && e.status !== 'rejected' && !isSoloTeamEntry(e))
        : (individualEntries || []).filter((e) => e && e.status !== 'rejected')
    );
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

  // 현재 부서(개인전)에 이미 등록된 선수 식별 셋
  const existingIndNameSet = useMemo(() => {
    const set = new Set();
    if (currentStructure?.eventType !== 'individual') return set;
    (currentPool || []).forEach((e) => {
      const k1 = normKey(e.realName || e.name);
      if (k1) set.add(k1);
    });
    return set;
  }, [currentStructure?.eventType, currentPool]);


  // 현재 부서(단체전)에서 이미 다른 팀에 편성된 선수 -> 소속 팀명 맵 (수정 중인 본인 팀 제외)
  const assignedTeamMap = useMemo(() => {
    const map = {};
    if (currentStructure?.eventType !== 'team') return map;
    (currentPool || []).forEach((team) => {
      if (editingTeamEntry && team.id === editingTeamEntry.id) return;
      (team.members || []).forEach((m) => {
        const k = normKey(m.realName || m.name);
        if (k) map[k] = team.teamName || '편성됨';
      });
    });
    return map;
  }, [currentStructure?.eventType, currentPool, editingTeamEntry]);

  const getPlayerAssignedTeamName = (p) => {
    if (currentStructure?.eventType !== 'team') return '';
    const k = normKey(p.realName || p.name);
    return (k && assignedTeamMap[k]) || '';
  };

  // 이미 개인전 등록되었거나(개인전) 다른 팀에 중복 배정된(단체전) 선수 판별
  const isPlayerAlreadyRegistered = (p) => {
    if (currentStructure?.eventType === 'individual') {
      const k = normKey(p.realName || p.name);
      return Boolean(k && existingIndNameSet.has(k));
    }
    if (currentStructure?.eventType === 'team') {
      return Boolean(getPlayerAssignedTeamName(p));
    }
    return false;
  };

  // 미입력 시 '단체1팀', '단체2팀', ... 중복 없는 순번 자동 생성
  const getNextAutoTeamName = () => {
    const usedNums = new Set();
    (currentPool || []).forEach((t) => {
      const m = String(t.teamName || '').trim().match(/^단체(\d+)팀$/);
      if (m) usedNums.add(parseInt(m[1], 10));
    });
    let num = 1;
    while (usedNums.has(num)) num += 1;
    return `단체${num}팀`;
  };

  // v15.2 수동 팀편성: 전원 동일 동호회 소속이면 '동호회명 A팀, B팀, C팀...' 자동 부여
  const getAutoTeamNameForMembers = (memberList = [], excludeTeamId = null) => {
    const existingNames = (currentPool || [])
      .filter((t) => !excludeTeamId || t.id !== excludeTeamId)
      .map((t) => t.teamName);
    return resolveSameClubTeamName(memberList, existingNames, getNextAutoTeamName());
  };

  const manualPickedMembersPreview = useMemo(() => {
    if (currentStructure?.eventType !== 'team') return [];
    const pickedObjs = normalizedDb.filter((p) => dbPickedNames.includes(p.name));
    return [
      ...customTeamMembers,
      ...pickedObjs.map((p) => ({
        club: p.club && p.club !== DEFAULT_CLUB_KEY && p.club !== '기본클럽' && p.club !== '기본동호회' ? p.club : '',
      })),
    ];
  }, [currentStructure?.eventType, normalizedDb, dbPickedNames, customTeamMembers]);

  const manualAutoTeamNameInfo = useMemo(() => {
    if (currentStructure?.eventType !== 'team') {
      return { isSameClub: false, clubName: '', teamName: '' };
    }
    return getAutoTeamNameForMembers(manualPickedMembersPreview, editingTeamEntry?.id || null);
  }, [currentStructure?.eventType, manualPickedMembersPreview, currentPool, editingTeamEntry?.id]);

  // 동호회 키 정규화 (기본동호회 통일 · 기존 '기본클럽' 하위 호환)
  const getDbClubLabel = (p) => {
    const c = String(p.club || '').trim();
    return !c || c === DEFAULT_CLUB_KEY || c === '기본클럽' || c === '기본동호회' ? '기본동호회' : c;
  };

  // 수동 팀 편성용: 개인전에서 선택된 선수 중 아직 타 팀 미배정 선수 목록
  const selectableIndividualForTeam = useMemo(() => {
    if (currentStructure?.eventType !== 'team') return [];
    return normalizedDb.filter((p) => {
      if (getPlayerAssignedTeamName(p)) return false;
      const k = normKey(p.realName || p.name);
      return Boolean(k && individualKeySet.has(k));
    });
  }, [currentStructure?.eventType, normalizedDb, individualKeySet, assignedTeamMap]);

  // 수동 팀 편성용: 단체전 개인신청(팀 미배정) 선수 목록
  const selectableSoloForTeam = useMemo(() => {
    if (currentStructure?.eventType !== 'team') return [];
    return normalizedDb.filter((p) => {
      if (getPlayerAssignedTeamName(p)) return false;
      const k = normKey(p.realName || p.name);
      return Boolean(k && soloTeamKeySet.has(k));
    });
  }, [currentStructure?.eventType, normalizedDb, soloTeamKeySet, assignedTeamMap]);

  // 1차 필터(부서 조건만 / DB 전체 + 개인전·단체 개인신청 불러오기 필터) 적용된 기본 후보군
  const dbBaseCandidates = useMemo(() => {
    if (!currentStructure) return [];
    return normalizedDb.filter((p) => {
      if (currentStructure.eventType === 'team' && dbOnlySoloTeam) {
        const k = normKey(p.realName || p.name);
        if (!k || !soloTeamKeySet.has(k)) return false;
      } else if (currentStructure.eventType === 'team' && dbOnlyIndividual) {
        const k = normKey(p.realName || p.name);
        if (!k || !individualKeySet.has(k)) return false;
      }
      if (dbFilterStrict) {
        const gOk = currentStructure.gender === 'mixed' || p.resolvedGender === currentStructure.gender;
        const rOk = isGradeInRange(p.resolvedGrade, currentStructure.minGrade, currentStructure.maxGrade);
        if (!gOk || !rOk) return false;
      }
      return true;
    });
  }, [normalizedDb, currentStructure, dbFilterStrict, dbOnlyIndividual, dbOnlySoloTeam, individualKeySet, soloTeamKeySet]);

  const handleToggleManualImportIndividual = () => {
    if (selectableIndividualForTeam.length === 0) return;
    if (dbOnlyIndividual) {
      setDbOnlyIndividual(false);
    } else {
      const strictOkAll = selectableIndividualForTeam.every((p) => {
        const gOk = currentStructure.gender === 'mixed' || p.resolvedGender === currentStructure.gender;
        const rOk = isGradeInRange(p.resolvedGrade, currentStructure.minGrade, currentStructure.maxGrade);
        return gOk && rOk;
      });
      if (!strictOkAll) setDbFilterStrict(false);
      setDbOnlySoloTeam(false);
      setDbOnlyIndividual(true);
      setDbHideExisting(true);
      setDbClubFilter('ALL');
      setDbGradeFilters([]);
    }
  };

  const handleToggleManualImportSoloTeam = () => {
    if (selectableSoloForTeam.length === 0) return;
    if (dbOnlySoloTeam) {
      setDbOnlySoloTeam(false);
    } else {
      const strictOkAll = selectableSoloForTeam.every((p) => {
        const gOk = currentStructure.gender === 'mixed' || p.resolvedGender === currentStructure.gender;
        const rOk = isGradeInRange(p.resolvedGrade, currentStructure.minGrade, currentStructure.maxGrade);
        return gOk && rOk;
      });
      if (!strictOkAll) setDbFilterStrict(false);
      setDbOnlyIndividual(false);
      setDbOnlySoloTeam(true);
      setDbHideExisting(true);
      setDbClubFilter('ALL');
      setDbGradeFilters([]);
    }
  };

  // 사용 가능한 동호회 목록 (인원수 + 선택수 포함)
  const dbAvailableClubs = useMemo(() => {
    const map = {};
    dbBaseCandidates.forEach((p) => {
      const label = getDbClubLabel(p);
      if (!map[label]) map[label] = { label, total: 0, selected: 0 };
      map[label].total += 1;
      if (dbPickedNames.includes(p.name)) map[label].selected += 1;
    });
    return Object.values(map).sort((a, b) => {
      if (a.label === '기본동호회') return -1;
      if (b.label === '기본동호회') return 1;
      return a.label.localeCompare(b.label, 'ko');
    });
  }, [dbBaseCandidates, dbPickedNames]);

  // 사용 가능한 부수 목록 (선수부 0 -> 15부 오름차순, 인원수 + 선택수 포함)
  const dbAvailableGrades = useMemo(() => {
    const map = {};
    dbBaseCandidates.forEach((p) => {
      const g = Number(p.resolvedGrade);
      if (Number.isNaN(g)) return;
      if (!map[g]) map[g] = { value: g, label: getGradeLabel(g), total: 0, selected: 0 };
      map[g].total += 1;
      if (dbPickedNames.includes(p.name)) map[g].selected += 1;
    });
    return Object.values(map).sort((a, b) => a.value - b.value);
  }, [dbBaseCandidates, dbPickedNames]);

  // 최종 화면 표시 후보 목록 (동호회 + 부수 + 성별 + 검색어 + 미등록 필터 적용)
  const dbPickerCandidates = useMemo(() => {
    const q = dbSearch.trim().toLowerCase();
    return dbBaseCandidates.filter((p) => {
      if (dbClubFilter !== 'ALL' && getDbClubLabel(p) !== dbClubFilter) return false;
      if (dbGradeFilters.length > 0 && !dbGradeFilters.includes(Number(p.resolvedGrade))) return false;
      if (dbGenderFilter !== 'ALL' && p.resolvedGender !== dbGenderFilter) return false;
      if (dbHideExisting && isPlayerAlreadyRegistered(p)) return false;
      if (!q) return true;
      const clubLabel = getDbClubLabel(p).toLowerCase();
      const gradeLabel = getGradeLabel(p.resolvedGrade).toLowerCase();
      const teamLabel = (getPlayerAssignedTeamName(p) || p.teamName || '').toLowerCase();
      return (
        p.realName.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        clubLabel.includes(q) ||
        gradeLabel.includes(q) ||
        teamLabel.includes(q)
      );
    });
  }, [
    dbBaseCandidates,
    dbClubFilter,
    dbGradeFilters,
    dbGenderFilter,
    dbHideExisting,
    dbSearch,
    existingIndNameSet,
    assignedTeamMap,
    currentStructure?.eventType,
  ]);

  // 현재 표시 목록 중 신규 선택 가능한 선수들
  const selectableVisibleCandidates = useMemo(
    () => dbPickerCandidates.filter((p) => !isPlayerAlreadyRegistered(p)),
    [dbPickerCandidates, existingIndNameSet, assignedTeamMap, currentStructure?.eventType]
  );

  const isAllVisibleSelected = useMemo(() => {
    if (selectableVisibleCandidates.length === 0) return false;
    return selectableVisibleCandidates.every((p) => dbPickedNames.includes(p.name));
  }, [selectableVisibleCandidates, dbPickedNames]);

  const openDbPickerModal = () => {
    setEditingTeamEntry(null);
    setCustomTeamMembers([]);
    setDbSearch('');
    setDbPickedNames([]);
    setQuickTeamName('');
    setDbFilterStrict(true);
    setDbClubFilter('ALL');
    const initialClubCount = new Set(
      normalizedDb
        .filter((p) => {
          if (!currentStructure) return true;
          const gOk = currentStructure.gender === 'mixed' || p.resolvedGender === currentStructure.gender;
          const rOk = isGradeInRange(p.resolvedGrade, currentStructure.minGrade, currentStructure.maxGrade);
          return gOk && rOk;
        })
        .map((p) => getDbClubLabel(p))
    ).size;
    setDbClubFilterExpanded(initialClubCount <= 6);
    setDbGradeFilters([]);
    setDbGenderFilter('ALL');
    setDbHideExisting(false);
    setDbOnlyIndividual(false);
    setDbOnlySoloTeam(false);
    setDbImporting(false);
    setDbPickerVisible(true);
  };

  // 기존 편성된 단체전 팀 수정 모달 열기
  const openEditTeamModal = (teamEntry) => {
    if (!teamEntry) return;
    setEditingTeamEntry(teamEntry);
    setQuickTeamName(teamEntry.teamName || '');
    const matchedNames = [];
    const leftovers = [];
    (teamEntry.members || []).forEach((m) => {
      const mk = normKey(m.realName || m.name);
      const found = normalizedDb.find((p) => normKey(p.realName || p.name) === mk);
      if (found) matchedNames.push(found.name);
      else leftovers.push(m);
    });
    setDbPickedNames(matchedNames);
    setCustomTeamMembers(leftovers);
    setDbSearch('');
    setDbFilterStrict(true);
    setDbClubFilter('ALL');
    const initialClubCount = new Set(
      normalizedDb
        .filter((p) => {
          if (!currentStructure) return true;
          const gOk = currentStructure.gender === 'mixed' || p.resolvedGender === currentStructure.gender;
          const rOk = isGradeInRange(p.resolvedGrade, currentStructure.minGrade, currentStructure.maxGrade);
          return gOk && rOk;
        })
        .map((p) => getDbClubLabel(p))
    ).size;
    setDbClubFilterExpanded(initialClubCount <= 6);
    setDbGradeFilters([]);
    setDbGenderFilter('ALL');
    setDbHideExisting(false);
    setDbOnlyIndividual(false);
    setDbOnlySoloTeam(false);
    setDbImporting(false);
    setDbPickerVisible(true);
  };

  // 편성된 단체전 팀 삭제 (Firestore entries_team 삭제 + 현재 조 배정에서 제거)
  const handleDeleteTeamEntry = (teamEntry) => {
    if (!teamEntry?.id) return;
    askConfirm(
      '팀 편성 삭제',
      `[${formatTeamWithMembers(teamEntry)}] 팀을 삭제하시겠습니까?`,
      async () => {
        try {
          await deleteDoc(doc(db, 'tournaments', tournament.id, 'entries_team', teamEntry.id));
          setGroupsByStructure((prev) => {
            const cur = prev[activeStructureId] || [];
            return {
              ...prev,
              [activeStructureId]: cur.map((g) => ({
                ...g,
                entries: (g.entries || []).filter((e) => e.id !== teamEntry.id),
              })),
            };
          });
          if (picked?.entry?.id === teamEntry.id) setPicked(null);
          setDoc(
            doc(db, 'tournaments', tournament.id),
            {
              entrySummary: {
                individual: (individualEntries || []).filter((e) => e.status !== 'rejected').length,
                team: Math.max(0, (teamEntries || []).filter((e) => e.status !== 'rejected').length - 1),
              },
            },
            { merge: true }
          ).catch(() => {});
          notify('삭제 완료', `[${teamEntry.teamName}] 팀이 삭제되었습니다.`);
        } catch (err) {
          notify('삭제 오류', err.message);
        }
      }
    );
  };

  const toggleDbPick = (playerKey) => {
    setDbPickedNames((prev) =>
      prev.includes(playerKey) ? prev.filter((k) => k !== playerKey) : [...prev, playerKey]
    );
  };

  // 현재 필터링되어 표시 중인 목록 전체 선택 / 전체 해제 토글
  const handleToggleSelectAllVisible = () => {
    const targetNames = selectableVisibleCandidates.map((p) => p.name);
    if (targetNames.length === 0) return;
    if (isAllVisibleSelected) {
      const removeSet = new Set(targetNames);
      setDbPickedNames((prev) => prev.filter((n) => !removeSet.has(n)));
    } else {
      setDbPickedNames((prev) => Array.from(new Set([...prev, ...targetNames])));
    }
  };

  // 특정 부수 필터 다중 토글
  const toggleDbGradeFilter = (gradeVal) => {
    setDbGradeFilters((prev) =>
      prev.includes(gradeVal) ? prev.filter((g) => g !== gradeVal) : [...prev, gradeVal]
    );
  };

  // 선택한 DB 선수들을 개인전 신청 풀에 일괄 등록(writeBatch 고속 저장)하거나 단체전 팀으로 즉석 편성
  const handleConfirmDbImport = async () => {
    if (dbImporting) return;
    if (!currentStructure || dbPickedNames.length === 0) {
      notify('선택 확인', '불러올 선수를 선택해 주세요.');
      return;
    }

    const pickedObjs = normalizedDb.filter((p) => dbPickedNames.includes(p.name));
    const targetDivId = currentStructure.sourceDivisionIds?.[0] || currentStructure.structureId;

    setDbImporting(true);
    try {
      if (currentStructure.eventType === 'individual') {
        const toInsert = pickedObjs.filter((p) => !isPlayerAlreadyRegistered(p));
        if (toInsert.length === 0) {
          notify('안내', '선택한 선수가 이미 모두 등록되어 있습니다.');
          setDbImporting(false);
          return;
        }

        // Firestore writeBatch로 1회 고속 일괄 등록 (400명 단위 안전 분할)
        const indColRef = collection(db, 'tournaments', tournament.id, 'entries_individual');
        for (let i = 0; i < toInsert.length; i += 400) {
          const chunk = toInsert.slice(i, i + 400);
          const batch = writeBatch(db);
          chunk.forEach((p) => {
            const newDocRef = doc(indColRef);
            batch.set(
              newDocRef,
              sanitizeFirestoreData({
                divisionId: targetDivId,
                divisionName: currentStructure.name || '',
                name: formatShortPlayerName(p.realName, p.resolvedGrade, p.gradePlus ? '+' : ''),
                realName: p.realName || '',
                clubName: p.club && p.club !== DEFAULT_CLUB_KEY && p.club !== '기본클럽' && p.club !== '기본동호회' ? p.club : '',
                pin: p.pin || p.scorerPin || '',
                gender: p.resolvedGender || 'male',
                grade: p.resolvedGrade,
                gradePlus: Boolean(p.gradePlus),
                plusMinus: p.gradePlus ? '+' : '',
                status: 'approved',
                createdAt: serverTimestamp(),
              })
            );
          });
          await batch.commit();
        }

        setDoc(
          doc(db, 'tournaments', tournament.id),
          {
            entrySummary: {
              individual: (individualEntries || []).filter((e) => e.status !== 'rejected').length + toInsert.length,
              team: (teamEntries || []).filter((e) => e.status !== 'rejected').length,
            },
          },
          { merge: true }
        ).catch(() => {});

        setDbPickerVisible(false);
        notify('DB 불러오기 완료', `공용 선수 DB에서 ${toInsert.length}명이 대기 명단에 추가되었습니다.`);
      } else {
        // 단체전 팀 신규 편성 또는 기존 팀 수정 (기본 팀명: 단체1팀, 단체2팀...)
        const members = [
          ...customTeamMembers,
          ...pickedObjs.map((p) => ({
            name: formatShortPlayerName(p.realName, p.resolvedGrade, p.gradePlus ? '+' : ''),
            realName: p.realName,
            gender: p.resolvedGender,
            grade: p.resolvedGrade,
            gradePlus: Boolean(p.gradePlus),
            plusMinus: p.gradePlus ? '+' : '',
            club: p.club && p.club !== DEFAULT_CLUB_KEY && p.club !== '기본클럽' && p.club !== '기본동호회' ? p.club : '',
            pin: p.pin || p.scorerPin || '',
          })),
        ];
        if (members.length === 0) {
          notify('선택 확인', '팀에 포함할 선수를 선택해 주세요.');
          setDbImporting(false);
          return;
        }
        const check = validateTeamEntry(members, currentStructure);
        const tName = quickTeamName.trim() || editingTeamEntry?.teamName || getAutoTeamNameForMembers(members, editingTeamEntry?.id || null).teamName;

        const payload = sanitizeFirestoreData({
          divisionId: editingTeamEntry?.divisionId || targetDivId,
          divisionName: currentStructure.name || '',
          teamName: tName,
          clubName: members[0]?.club || '',
          captainName: members[0]?.name || '',
          captainRealName: members[0]?.realName || '',
          captainPin: members[0]?.pin || '',
          gradeSum: check.gradeSum,
          members,
          status: 'approved',
          updatedAt: serverTimestamp(),
        });

        const doSaveTeam = async () => {
          if (editingTeamEntry?.id) {
            await updateDoc(
              doc(db, 'tournaments', tournament.id, 'entries_team', editingTeamEntry.id),
              payload
            );
            const updatedEntry = { ...editingTeamEntry, ...payload, id: editingTeamEntry.id };
            setGroupsByStructure((prev) => {
              const cur = prev[activeStructureId] || [];
              return {
                ...prev,
                [activeStructureId]: cur.map((g) => ({
                  ...g,
                  entries: (g.entries || []).map((e) =>
                    e.id === editingTeamEntry.id ? updatedEntry : e
                  ),
                })),
              };
            });
            setDbPickerVisible(false);
            setEditingTeamEntry(null);
            notify('팀 수정 완료', `[${formatTeamWithMembers(updatedEntry)}] 정보가 수정되었습니다.`);
          } else {
            await addDoc(collection(db, 'tournaments', tournament.id, 'entries_team'), {
              ...payload,
              isSoloEntry: false,
              createdAt: serverTimestamp(),
            });
            // 새 팀에 편입된 단체전 개인신청(1인 대기) 문서 자동 정리
            const memberKeys = new Set(
              members.map((m) => normKey(m.realName || m.name)).filter(Boolean)
            );
            const consumedSolos = soloTeamEntries.filter((se) => {
              const sm = (se.members || [])[0];
              const sk = normKey(sm?.realName || sm?.name || se.captainRealName || se.captainName);
              return Boolean(sk && memberKeys.has(sk));
            });
            if (consumedSolos.length > 0) {
              await Promise.all(
                consumedSolos.map((se) =>
                  deleteDoc(doc(db, 'tournaments', tournament.id, 'entries_team', se.id)).catch(() => {})
                )
              );
            }
            const nextRealTeamCnt =
              (teamEntries || []).filter((e) => e.status !== 'rejected' && !isSoloTeamEntry(e)).length + 1;
            setDoc(
              doc(db, 'tournaments', tournament.id),
              {
                entrySummary: {
                  individual: (individualEntries || []).filter((e) => e.status !== 'rejected').length,
                  team: nextRealTeamCnt,
                },
              },
              { merge: true }
            ).catch(() => {});
            setDbPickerVisible(false);
            notify(
              '팀 편성 완료',
              `[${tName}] 팀(${members.length}명)이 단체전 대기 명단에 추가되었습니다.${
                consumedSolos.length > 0 ? `\n(개인신청 대기 ${consumedSolos.length}건 자동 편입)` : ''
              }`
            );
          }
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
    } finally {
      setDbImporting(false);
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

  const openRenameGroupModal = (group) => {
    if (!group?.groupId) return;
    setRenameGroupTarget({ groupId: group.groupId, groupName: group.groupName || '' });
    setRenameGroupInput(group.groupName || '');
  };

  const handleConfirmRenameGroup = () => {
    if (!renameGroupTarget || !activeStructureId) return;
    const trimmed = renameGroupInput.trim();
    if (!trimmed) {
      notify('입력 확인', '새 조 이름을 입력해 주세요.');
      return;
    }
    const isDup = currentGroups.some(
      (g) => g.groupId !== renameGroupTarget.groupId && String(g.groupName || '').trim() === trimmed
    );
    if (isDup) {
      notify('중복 확인', '이미 같은 이름의 조가 있습니다. 다른 이름을 입력해 주세요.');
      return;
    }
    setGroupsByStructure((prev) => ({
      ...prev,
      [activeStructureId]: currentGroups.map((g) =>
        g.groupId === renameGroupTarget.groupId ? { ...g, groupName: trimmed } : g
      ),
    }));
    setRenameGroupTarget(null);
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
                : serializeTourneySessionsForFirestore(
                    Array.isArray(currentStructure?.knockoutPresets) && currentStructure.knockoutPresets.length > 0
                      ? buildTourneySessionsFromPresets(currentStructure.knockoutPresets, [])
                      : createDefaultTourneySessions()
                  ),
            rankingSystem: prevData?.rankingSystem || tournament?.rankingSystem || 'wins',
            savedBrackets: Array.isArray(prevData?.savedBrackets) ? prevData.savedBrackets : [],
            updatedAt: Date.now(),
          }),
          { merge: true }
        );
      } else if (
        currentStructure.eventType === 'team' &&
        currentStructure.stageMode !== 'knockout_only'
      ) {
        // v11.1.1: 단체전 매칭 확정/재편성 시 team_leagues/{structureId}를 최신 조 편성으로 완전 동기화
        // (동일한 조 + 동일 양팀 조합의 기존 입력 기록만 보존하고, 삭제·변경된 구 팀 매치는 완전 제거)
        const leagueRef = doc(db, 'tournaments', tournament.id, 'team_leagues', activeStructureId);
        const prevSnap = await getDoc(leagueRef).catch(() => null);
        const prevData = prevSnap && prevSnap.exists() ? prevSnap.data() : null;
        const prevMatches = extractLeagueMatches(prevData);

        const prevByPairKey = {};
        prevMatches.forEach((m) => {
          if (!m?.groupId || !m?.teamAId || !m?.teamBId) return;
          const pairKey = `${m.groupId}__${[m.teamAId, m.teamBId].sort().join('__')}`;
          prevByPairKey[pairKey] = m;
        });

        const freshMatches = generateTeamLeagueMatches(currentGroups, currentStructure);
        const formatId = currentStructure?.teamConfig?.formatId || 'BO3_SSS';

        const mergedMatches = freshMatches.map((fresh) => {
          const pairKey = `${fresh.groupId}__${[fresh.teamAId, fresh.teamBId].sort().join('__')}`;
          const prev = prevByPairKey[pairKey];
          if (
            prev &&
            resolveTeamFormatMeta(prev).signature === resolveTeamFormatMeta(fresh).signature &&
            prev.teamAId === fresh.teamAId &&
            prev.teamBId === fresh.teamBId
          ) {
            return {
              ...prev,
              matchId: fresh.matchId,
              groupId: fresh.groupId,
              teamAName: fresh.teamAName,
              teamBName: fresh.teamBName,
            };
          }
          return fresh;
        });

        // 웹 브라우저에 구버전 비격리 임시저장 키(tt_draft_G1_M1 등)가 남아 있으면 함께 제거
        if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
          mergedMatches.forEach((m) => {
            try {
              window.localStorage.removeItem(`tt_draft_${m.matchId}`);
            } catch (_) {}
          });
        }

        const { matchesMap, matchOrder } = buildMatchesMapPayload(mergedMatches);
        await setDoc(
          leagueRef,
          sanitizeFirestoreData({
            structureId: activeStructureId,
            divisionName: currentStructure.name || '',
            formatId,
            matchesMap,
            matchOrder,
            matches: mergedMatches,
            manualOverrides: {},
            updatedAt: serverTimestamp(),
          })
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

  // 대진표·매칭 슬롯용 표기: 개인전 '홍길동(6)', 단체전 '단체1팀(홍길동5, 김철수6, 이영희6 · 합17부)'
  const renderEntryLabel = (entry) => {
    if (currentStructure?.eventType === 'team') {
      return formatTeamWithMembers(entry);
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
              ? '+ 수동 팀 편성'
              : '👥 선수 DB 불러오기'}
          </Text>
        </TouchableOpacity>
        {currentStructure.eventType === 'team' && (
          <TouchableOpacity
            style={styles.autoTeamBtn}
            onPress={() => setAutoTeamWizardVisible(true)}
          >
            <Text style={styles.autoTeamTxt}>🪄 자동 팀편성 마법사</Text>
          </TouchableOpacity>
        )}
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
        {currentStructure.eventType === 'team' && soloTeamEntries.length > 0 && (
          <View style={styles.soloPoolCard}>
            <View style={[styles.groupHeader, { marginBottom: 6 }]}>
              <Text style={styles.soloPoolTitle}>
                👤 단체전 개인 신청자 · 팀 미배정 ({soloTeamEntries.length}명)
              </Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <TouchableOpacity
                  style={styles.soloQuickBtn}
                  onPress={() => setAutoTeamWizardVisible(true)}
                >
                  <Text style={styles.soloQuickBtnTxt}>🪄 자동 팀편성</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.soloQuickBtn, { backgroundColor: '#1D4ED8' }]}
                  onPress={() => {
                    openDbPickerModal();
                    setTimeout(() => {
                      setDbFilterStrict(false);
                      setDbOnlySoloTeam(true);
                      setDbHideExisting(true);
                    }, 30);
                  }}
                >
                  <Text style={styles.soloQuickBtnTxt}>+ 수동 팀 편성</Text>
                </TouchableOpacity>
              </View>
            </View>
            <View style={styles.chipWrap}>
              {soloTeamEntries.map((se) => {
                const sm = (se.members || [])[0];
                const label = sm
                  ? formatShortPlayerName(sm.realName || sm.name, sm.grade, sm.plusMinus || (sm.gradePlus ? '+' : ''))
                  : se.captainName || se.captainRealName || '신청자';
                return (
                  <View key={se.id} style={styles.soloChip}>
                    <Text style={styles.soloChipTxt}>{label}</Text>
                    <TouchableOpacity onPress={() => handleDeleteTeamEntry(se)}>
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#DC2626', marginLeft: 4 }}>✕</Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          </View>
        )}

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
                if (currentStructure.eventType === 'team') {
                  return (
                    <View
                      key={entry.id}
                      style={[styles.teamPoolItem, isPicked && styles.teamPoolItemPicked]}
                    >
                      <TouchableOpacity
                        style={{ flex: 1 }}
                        onPress={() => handleTapEntry(entry, null)}
                      >
                        <Text style={[styles.entryChipText, isPicked && styles.entryChipTextPicked]}>
                          {renderEntryLabel(entry)}
                        </Text>
                      </TouchableOpacity>
                      <View style={styles.inlineActionRow}>
                        <TouchableOpacity
                          style={styles.miniEditBtn}
                          onPress={() => openEditTeamModal(entry)}
                        >
                          <Text style={styles.miniEditTxt}>수정</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.miniDelBtn}
                          onPress={() => handleDeleteTeamEntry(entry)}
                        >
                          <Text style={styles.miniDelTxt}>삭제</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                }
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
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                <Text style={styles.groupTitle}>
                  {group.groupName} ({group.entries.length}
                  {currentStructure.eventType === 'team' ? '팀' : '명'})
                </Text>
                <TouchableOpacity
                  style={styles.groupRenameBtn}
                  onPress={() => openRenameGroupModal(group)}
                >
                  <Text style={styles.groupRenameTxt}>✏️ 이름수정</Text>
                </TouchableOpacity>
              </View>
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
                  <View
                    key={entry.id}
                    style={[styles.slotRow, isPicked && styles.slotRowPicked]}
                  >
                    <TouchableOpacity
                      style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
                      onPress={() => handleTapEntry(entry, group.groupId)}
                    >
                      <Text style={styles.slotIndex}>{idx + 1}</Text>
                      <Text style={styles.slotName}>{renderEntryLabel(entry)}</Text>
                      <Text style={styles.swapHint}>
                        {picked && picked.entry.id !== entry.id && picked.sourceGroupId
                          ? '맞교환'
                          : '선택'}
                      </Text>
                    </TouchableOpacity>
                    {currentStructure.eventType === 'team' && (
                      <View style={[styles.inlineActionRow, { marginLeft: 8 }]}>
                        <TouchableOpacity
                          style={styles.miniEditBtn}
                          onPress={() => openEditTeamModal(entry)}
                        >
                          <Text style={styles.miniEditTxt}>수정</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.miniDelBtn}
                          onPress={() => handleDeleteTeamEntry(entry)}
                        >
                          <Text style={styles.miniDelTxt}>삭제</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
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

      {/* v11.1 단체전 자동 팀편성 마법사 모달 */}
      {currentStructure.eventType === 'team' && (
        <AutoTeamBuilderWizardModal
          visible={autoTeamWizardVisible}
          db={db}
          tournament={tournament}
          structure={currentStructure}
          playerDB={playerDB}
          existingTeams={currentPool}
          soloTeamEntries={soloTeamEntries}
          individualPlayers={individualSelectedPlayers}
          individualEntriesCount={(individualEntries || []).filter((e) => e.status !== 'rejected').length}
          onTeamsCreated={() => setPicked(null)}
          onClose={() => setAutoTeamWizardVisible(false)}
        />
      )}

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
                  ? editingTeamEntry
                    ? `✏️ 단체전 팀 수정 (${editingTeamEntry.teamName})`
                    : '👥 공용 DB 선수로 단체전 팀 편성'
                  : '👥 공용 선수 DB에서 참가자 불러오기'}
              </Text>
              <TouchableOpacity onPress={() => { setDbPickerVisible(false); setEditingTeamEntry(null); }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#64748B' }}>✕</Text>
              </TouchableOpacity>
            </View>

            {currentStructure.eventType === 'team' && (
              <>
                <TextInput
                  style={styles.modalInput}
                  placeholder={`팀명 입력 (미입력 시 '${editingTeamEntry?.teamName || manualAutoTeamNameInfo.teamName || getNextAutoTeamName()}' 자동 명명)`}
                  value={quickTeamName}
                  onChangeText={setQuickTeamName}
                />
                {!editingTeamEntry && !quickTeamName.trim() && manualAutoTeamNameInfo.isSameClub && (
                  <View
                    style={{
                      backgroundColor: '#ECFDF5',
                      borderWidth: 1,
                      borderColor: '#6EE7B7',
                      borderRadius: 8,
                      paddingVertical: 6,
                      paddingHorizontal: 10,
                      marginBottom: 8,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '800', color: '#047857' }}>
                      🏢 전원 [{manualAutoTeamNameInfo.clubName}] 소속 → 미입력 시 [{manualAutoTeamNameInfo.teamName}] 자동 부여
                    </Text>
                  </View>
                )}
                {customTeamMembers.length > 0 && (
                  <View style={styles.filterSection}>
                    <Text style={styles.filterSectionLabel}>직접 신청 팀원 (터치 시 제외)</Text>
                    <View style={styles.chipWrap}>
                      {customTeamMembers.map((cm, cIdx) => (
                        <TouchableOpacity
                          key={`cm-${cIdx}`}
                          style={[styles.entryChip, styles.entryChipPicked]}
                          onPress={() =>
                            setCustomTeamMembers((prev) => prev.filter((_, i) => i !== cIdx))
                          }
                        >
                          <Text style={[styles.entryChipText, styles.entryChipTextPicked]}>
                            {cm.name} ✕
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                )}
              </>
            )}

            {/* 검색창 + 부서조건/DB전체 전환 */}
            <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
              <TextInput
                style={[styles.modalInput, { flex: 1, marginBottom: 0 }]}
                placeholder="선수 이름·부수·동호회 검색..."
                value={dbSearch}
                onChangeText={setDbSearch}
              />
              <TouchableOpacity
                style={[styles.filterToggle, !dbFilterStrict && styles.filterToggleAll]}
                onPress={() => {
                  setDbFilterStrict((v) => !v);
                  setDbClubFilter('ALL');
                  setDbGradeFilters([]);
                }}
              >
                <Text style={[styles.filterToggleTxt, !dbFilterStrict && { color: '#FFF' }]}>
                  {dbFilterStrict ? '부서 조건만' : 'DB 전체'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* 1) 동호회별 선택 필터 (감추기 / 펼치기) */}
            {dbAvailableClubs.length > 0 && (
              <View style={styles.filterSection}>
                <View style={styles.filterHeaderRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, flex: 1 }}>
                    <Text style={[styles.filterSectionLabel, { marginBottom: 0 }]}>
                      🏢 동호회별 필터 ({dbAvailableClubs.length}개)
                    </Text>
                    {!dbClubFilterExpanded && dbClubFilter !== 'ALL' && (
                      <TouchableOpacity
                        style={styles.activeFilterBadge}
                        onPress={() => setDbClubFilter('ALL')}
                      >
                        <Text style={styles.activeFilterBadgeTxt}>{dbClubFilter} ✕</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <TouchableOpacity
                    style={styles.filterToggleMiniBtn}
                    onPress={() => setDbClubFilterExpanded((v) => !v)}
                  >
                    <Text style={styles.filterToggleMiniTxt}>
                      {dbClubFilterExpanded ? '감추기 ▲' : '펼치기 ▼'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {dbClubFilterExpanded && (
                  <ScrollView
                    style={{ maxHeight: 150, marginTop: 6 }}
                    nestedScrollEnabled
                    showsVerticalScrollIndicator
                  >
                    <View style={styles.chipWrap}>
                      <TouchableOpacity
                        style={[styles.miniFilterChip, dbClubFilter === 'ALL' && styles.miniFilterChipOn]}
                        onPress={() => setDbClubFilter('ALL')}
                      >
                        <Text style={[styles.miniFilterTxt, dbClubFilter === 'ALL' && styles.miniFilterTxtOn]}>
                          전체 동호회 ({dbBaseCandidates.length})
                        </Text>
                      </TouchableOpacity>
                      {dbAvailableClubs.map((c) => {
                        const active = dbClubFilter === c.label;
                        return (
                          <TouchableOpacity
                            key={`club-${c.label}`}
                            style={[styles.miniFilterChip, active && styles.miniFilterChipOn]}
                            onPress={() => setDbClubFilter(active ? 'ALL' : c.label)}
                          >
                            <Text style={[styles.miniFilterTxt, active && styles.miniFilterTxtOn]}>
                              {c.label} ({c.selected > 0 ? `${c.selected}/${c.total}` : c.total})
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </ScrollView>
                )}
              </View>
            )}

            {/* 2) 부수별 선택 필터 (다중 선택 가능) */}
            {dbAvailableGrades.length > 0 && (
              <View style={styles.filterSection}>
                <Text style={styles.filterSectionLabel}>🏓 부수별 필터 (복수 선택 가능)</Text>
                <View style={styles.chipWrap}>
                  <TouchableOpacity
                    style={[styles.miniFilterChip, dbGradeFilters.length === 0 && styles.miniFilterChipPurple]}
                    onPress={() => setDbGradeFilters([])}
                  >
                    <Text style={[styles.miniFilterTxt, dbGradeFilters.length === 0 && styles.miniFilterTxtOn]}>
                      전체 부수
                    </Text>
                  </TouchableOpacity>
                  {dbAvailableGrades.map((g) => {
                    const active = dbGradeFilters.includes(g.value);
                    return (
                      <TouchableOpacity
                        key={`grade-${g.value}`}
                        style={[styles.miniFilterChip, active && styles.miniFilterChipPurple]}
                        onPress={() => toggleDbGradeFilter(g.value)}
                      >
                        <Text style={[styles.miniFilterTxt, active && styles.miniFilterTxtOn]}>
                          {g.label} ({g.selected > 0 ? `${g.selected}/${g.total}` : g.total})
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            {/* 3) 전체 선택 / 해제 & 성별·미등록 퀵 액션 바 */}
            <View style={styles.bulkActionBar}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                <TouchableOpacity
                  style={[
                    styles.selectAllBtn,
                    isAllVisibleSelected && styles.selectAllBtnActive,
                    selectableVisibleCandidates.length === 0 && { opacity: 0.45 },
                  ]}
                  disabled={selectableVisibleCandidates.length === 0}
                  onPress={handleToggleSelectAllVisible}
                >
                  <Text style={[styles.selectAllTxt, isAllVisibleSelected && { color: '#FFF' }]}>
                    {isAllVisibleSelected
                      ? `✓ 표시된 ${selectableVisibleCandidates.length}명 해제`
                      : `✓ 표시된 ${selectableVisibleCandidates.length}명 전체선택`}
                  </Text>
                </TouchableOpacity>

                {dbPickedNames.length > 0 && (
                  <TouchableOpacity
                    style={styles.clearAllPickBtn}
                    onPress={() => setDbPickedNames([])}
                  >
                    <Text style={styles.clearAllPickTxt}>✕ 전체 해제</Text>
                  </TouchableOpacity>
                )}

                {(currentStructure.gender === 'mixed' || !dbFilterStrict) && (
                  <View style={{ flexDirection: 'row', gap: 4 }}>
                    {[
                      { v: 'ALL', l: '남여' },
                      { v: 'male', l: '남' },
                      { v: 'female', l: '여' },
                    ].map((gOpt) => (
                      <TouchableOpacity
                        key={gOpt.v}
                        style={[styles.genderMiniBtn, dbGenderFilter === gOpt.v && styles.genderMiniBtnOn]}
                        onPress={() => setDbGenderFilter(gOpt.v)}
                      >
                        <Text style={[styles.genderMiniTxt, dbGenderFilter === gOpt.v && { color: '#FFF' }]}>
                          {gOpt.l}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {currentStructure.eventType === 'team' && soloTeamEntries.length > 0 && (
                  <TouchableOpacity
                    disabled={selectableSoloForTeam.length === 0}
                    style={[
                      styles.importIndBtn,
                      { borderColor: '#D97706', backgroundColor: '#FFFBEB' },
                      dbOnlySoloTeam && { backgroundColor: '#D97706', borderColor: '#D97706' },
                      selectableSoloForTeam.length === 0 && styles.importIndBtnDisabled,
                    ]}
                    onPress={handleToggleManualImportSoloTeam}
                  >
                    <Text
                      style={[
                        styles.importIndTxt,
                        { color: '#B45309' },
                        dbOnlySoloTeam && { color: '#FFFFFF' },
                        selectableSoloForTeam.length === 0 && styles.importIndTxtDisabled,
                      ]}
                    >
                      {dbOnlySoloTeam
                        ? `✓ 단체 개인신청 불러옴 (${selectableSoloForTeam.length}명)`
                        : `👤 단체 개인신청 불러오기 (${selectableSoloForTeam.length}명)`}
                    </Text>
                  </TouchableOpacity>
                )}

                {currentStructure.eventType === 'team' && (
                  <TouchableOpacity
                    disabled={selectableIndividualForTeam.length === 0}
                    style={[
                      styles.importIndBtn,
                      dbOnlyIndividual && styles.importIndBtnOn,
                      selectableIndividualForTeam.length === 0 && styles.importIndBtnDisabled,
                    ]}
                    onPress={handleToggleManualImportIndividual}
                  >
                    <Text
                      style={[
                        styles.importIndTxt,
                        dbOnlyIndividual && { color: '#FFFFFF' },
                        selectableIndividualForTeam.length === 0 && styles.importIndTxtDisabled,
                      ]}
                    >
                      {selectableIndividualForTeam.length === 0
                        ? '🏓 개인전 선수 불러오기'
                        : dbOnlyIndividual
                        ? `✓ 개인전 불러옴 (${selectableIndividualForTeam.length}명)`
                        : `🏓 개인전 선수 불러오기 (${selectableIndividualForTeam.length}명)`}
                    </Text>
                  </TouchableOpacity>
                )}

                {((currentStructure.eventType === 'individual' && existingIndNameSet.size > 0) ||
                  (currentStructure.eventType === 'team' && Object.keys(assignedTeamMap).length > 0)) && (
                  <TouchableOpacity
                    style={[styles.genderMiniBtn, dbHideExisting && styles.genderMiniBtnOn]}
                    onPress={() => setDbHideExisting((v) => !v)}
                  >
                    <Text style={[styles.genderMiniTxt, dbHideExisting && { color: '#FFF' }]}>
                      {currentStructure.eventType === 'team'
                        ? dbHideExisting
                          ? '미배정만 표시 중'
                          : '미배정 선수만 보기'
                        : dbHideExisting
                        ? '미등록만 표시 중'
                        : '미등록만 보기'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              <Text style={{ fontSize: 12, color: '#1D4ED8', fontWeight: '800', marginTop: 6 }}>
                총 선택됨: {dbPickedNames.length + customTeamMembers.length}명 / 표시 목록: {dbPickerCandidates.length}명
                {currentStructure.eventType === 'team' ? ` (${getEffectiveTeamMinPlayers(currentStructure)}~${currentStructure.teamConfig?.maxPlayers || 4}명 선택 · 타 팀 소속 선수는 중복 선택 차단)` : ''}
              </Text>
            </View>

            {/* 4) 후보 선수 목록 (단체전: 이름·부수·팀이름 표시 & 타 팀 중복 차단) */}
            <ScrollView style={{ maxHeight: dbClubFilterExpanded ? 190 : 360, flexShrink: 1, minHeight: 130 }}>
              {dbPickerCandidates.length === 0 ? (
                <Text style={{ color: '#94A3B8', textAlign: 'center', paddingVertical: 20 }}>
                  조건에 맞는 선수가 없습니다. 필터를 조정하거나 [DB 전체]를 눌러 확인해 보세요.
                </Text>
              ) : (
                <View style={styles.chipWrap}>
                  {dbPickerCandidates.map((p, idx) => {
                    const alreadyAdded = isPlayerAlreadyRegistered(p);
                    const assignedTeamName = getPlayerAssignedTeamName(p);
                    const checked = dbPickedNames.includes(p.name);
                    const isTeamMode = currentStructure.eventType === 'team';
                    const suffix = isTeamMode
                      ? assignedTeamName
                        ? ` · ${assignedTeamName}`
                        : p.teamName
                        ? ` · ${p.teamName}`
                        : ''
                      : p.club && p.club !== DEFAULT_CLUB_KEY && p.club !== '기본클럽' && p.club !== '기본동호회'
                      ? ` · ${p.club}`
                      : '';
                    return (
                      <TouchableOpacity
                        key={`dbp-${p.name}-${idx}`}
                        disabled={alreadyAdded}
                        style={[
                          styles.entryChip,
                          checked && styles.entryChipPicked,
                          alreadyAdded && styles.entryChipDisabled,
                        ]}
                        onPress={() => toggleDbPick(p.name)}
                      >
                        <Text
                          style={[
                            styles.entryChipText,
                            checked && styles.entryChipTextPicked,
                            alreadyAdded && { color: '#94A3B8' },
                          ]}
                        >
                          {alreadyAdded
                            ? isTeamMode
                              ? '🔒 '
                              : '등록됨 · '
                            : checked
                            ? '✓ '
                            : '+ '}
                          {formatPlayerDbLabel(p)}
                          {suffix}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </ScrollView>

            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <TouchableOpacity
                disabled={dbImporting}
                style={[styles.clearBtn, { flex: 1, alignItems: 'center', backgroundColor: '#E2E8F0' }]}
                onPress={() => { setDbPickerVisible(false); setEditingTeamEntry(null); }}
              >
                <Text style={{ fontWeight: '700', color: '#334155' }}>취소</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={dbImporting || dbPickedNames.length + customTeamMembers.length === 0}
                style={[
                  styles.confirmBtn,
                  { flex: 2, paddingVertical: 11 },
                  (dbImporting || dbPickedNames.length + customTeamMembers.length === 0) && { opacity: 0.6 },
                ]}
                onPress={handleConfirmDbImport}
              >
                <Text style={styles.confirmBtnText}>
                  {dbImporting
                    ? '저장 중...'
                    : currentStructure.eventType === 'team'
                    ? editingTeamEntry
                      ? `팀 수정 저장 (${dbPickedNames.length + customTeamMembers.length}명)`
                      : `팀 편성 완료 (${dbPickedNames.length}명)`
                    : `선택 선수 ${dbPickedNames.length}명 불러오기`}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* 조 이름 수정 모달 */}
      {renameGroupTarget && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setRenameGroupTarget(null)}
        >
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalCard, { maxWidth: 420 }]}>
              <Text style={styles.modalTitle}>✏️ 조 이름 수정</Text>
              <Text style={{ fontSize: 12, color: '#64748B', marginTop: 4, marginBottom: 12 }}>
                이름 변경 후 하단 [매칭 확정 및 대진표 생성]을 누르면 대회보기에 반영됩니다.
              </Text>
              <TextInput
                style={styles.modalInput}
                placeholder="새 조 이름 입력 (예: A조, 1조)"
                value={renameGroupInput}
                onChangeText={setRenameGroupInput}
                maxLength={20}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={handleConfirmRenameGroup}
              />
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                <TouchableOpacity
                  style={{ flex: 1, paddingVertical: 11, borderRadius: 8, backgroundColor: '#E2E8F0', alignItems: 'center' }}
                  onPress={() => setRenameGroupTarget(null)}
                >
                  <Text style={{ fontWeight: '700', color: '#334155' }}>취소</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, paddingVertical: 11, borderRadius: 8, backgroundColor: '#2563EB', alignItems: 'center' }}
                  onPress={handleConfirmRenameGroup}
                >
                  <Text style={{ fontWeight: '700', color: '#FFF' }}>수정 완료</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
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
  autoTeamBtn: { backgroundColor: '#0D9488', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 8 },
  autoTeamTxt: { color: '#FFF', fontWeight: '800', fontSize: 12 },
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
  modalCard: { backgroundColor: '#FFF', borderRadius: 14, padding: 16, width: '100%', maxWidth: 640, maxHeight: '92%', alignSelf: 'center' },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#1E3A8A' },
  modalInput: { borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8, backgroundColor: '#FFF', fontSize: 13.5 },
  filterToggle: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', borderRadius: 8, paddingHorizontal: 10, justifyContent: 'center' },
  filterToggleAll: { backgroundColor: '#475569', borderColor: '#475569' },
  filterToggleTxt: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },
  filterSection: { marginBottom: 8, padding: 8, backgroundColor: '#F8FAFC', borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0' },
  filterSectionLabel: { fontSize: 11.5, fontWeight: '700', color: '#475569', marginBottom: 6 },
  miniFilterChip: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 14, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFF' },
  miniFilterChipOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  miniFilterChipPurple: { backgroundColor: '#7C3AED', borderColor: '#7C3AED' },
  miniFilterTxt: { fontSize: 11.5, fontWeight: '600', color: '#334155' },
  miniFilterTxtOn: { color: '#FFF', fontWeight: '700' },
  bulkActionBar: { marginBottom: 10, paddingVertical: 8, paddingHorizontal: 10, backgroundColor: '#EFF6FF', borderRadius: 8, borderWidth: 1, borderColor: '#BFDBFE' },
  selectAllBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#2563EB' },
  selectAllBtnActive: { backgroundColor: '#2563EB' },
  selectAllTxt: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },
  clearAllPickBtn: { paddingHorizontal: 9, paddingVertical: 6, borderRadius: 6, backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#FCA5A5' },
  clearAllPickTxt: { fontSize: 11.5, fontWeight: '700', color: '#DC2626' },
  genderMiniBtn: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#CBD5E1' },
  genderMiniBtnOn: { backgroundColor: '#334155', borderColor: '#334155' },
  genderMiniTxt: { fontSize: 11, fontWeight: '700', color: '#475569' },
  importIndBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#0D9488',
  },
  importIndBtnOn: {
    backgroundColor: '#0D9488',
    borderColor: '#0D9488',
  },
  importIndBtnDisabled: {
    backgroundColor: '#E2E8F0',
    borderColor: '#CBD5E1',
    opacity: 0.65,
  },
  importIndTxt: { fontSize: 11.5, fontWeight: '700', color: '#0F766E' },
  importIndTxtDisabled: { color: '#94A3B8' },
  entryChipDisabled: { backgroundColor: '#F1F5F9', borderColor: '#CBD5E1', opacity: 0.7 },
  teamPoolItem: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E0',
    gap: 8,
  },
  teamPoolItemPicked: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  inlineActionRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  miniEditBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD' },
  miniEditTxt: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },
  miniDelBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5' },
  miniDelTxt: { fontSize: 11, fontWeight: '700', color: '#DC2626' },
  filterHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  filterToggleMiniBtn: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD' },
  filterToggleMiniTxt: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },
  activeFilterBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: '#2563EB' },
  activeFilterBadgeTxt: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  groupRenameBtn: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FCD34D' },
  groupRenameTxt: { fontSize: 10.5, fontWeight: '700', color: '#B45309' },
  soloPoolCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1.5,
    borderColor: '#F59E0B',
  },
  soloPoolTitle: { fontSize: 13.5, fontWeight: '800', color: '#92400E', flex: 1 },
  soloQuickBtn: {
    backgroundColor: '#0D9488',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  soloQuickBtnTxt: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  soloChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  soloChipTxt: { fontSize: 12, fontWeight: '700', color: '#78350F' },
});
