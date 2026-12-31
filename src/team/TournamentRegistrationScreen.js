// src/team/TournamentRegistrationScreen.js
// v10-2 통합 참가 신청·조회·수정·운영자 승인 화면
// - 공용 선수 DB(playerDB) 양방향 연동 (신청자 및 단체전 팀원 검색 자동완성 + 승인 시 DB 자동 등록)
// - 성명 / 부수(선수부~15부 선택 또는 직접 입력) 분리, DB 표기 홍길동(6부) / 대진표 짧은 표기 홍길동(6)
// - 전화번호 입력 제거 -> 4자리 PIN 단일화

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
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import {
  MAX_GRADE,
  GRADES,
  getGradeLabel,
  formatShortPlayerName,
  getEligibleDivisions,
  getEffectiveTeamMinPlayers,
  isSoloTeamEntry,
  validateTeamEntry,
} from './teamDivisionUtils';
import { auth } from '../../firebaseConfig';
import {
  DEFAULT_CLUB_KEY,
  hasDecimalGradeError,
  parseStrictPublicGrade,
  stripGradeSuffix,
  ensurePlayerId,
  normalizePlayerRecord,
  formatPlayerDbLabel,
  formatPlayerShortName,
  splitPlayerNameAndGrade,
  parseDeadlineMs,
  getRegistrationCloseState,
} from '../../appUtils';

const showMsg = (title, msg) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.alert(`${title}\n\n${msg}`);
  } else {
    Alert.alert(title, msg);
  }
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

const normPure = (s) => stripGradeSuffix(s);

export default function TournamentRegistrationScreen({
  db,
  tournament,
  isAdmin = false,
  initialSubTab = null,
  playerDB = [],
  individualEntries = [],
  teamEntries = [],
  onSyncPlayersToDb = null, // async (playerList) => void
  onUpdateRegistrationControls = null,
  onNavigateTab = null,
  onRegistered = null,
}) {
  const isClosed = Boolean(tournament?.isClosed);
  const canApprove = Boolean(isAdmin && !isClosed);

  // 자동 마감 일시 실시간 반영 (추가 Firestore 읽기 0회)
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const closeState = useMemo(
    () => getRegistrationCloseState(tournament, nowMs),
    [tournament, nowMs]
  );
  const isRegClosed = closeState.isRegClosed;
  const isEditClosed = closeState.isEditClosed;

  // 운영자 마감 설정 패널 상태
  const [showDeadlineForm, setShowDeadlineForm] = useState(false);
  const [draftRegDeadline, setDraftRegDeadline] = useState(closeState.regDeadline || '');
  const [draftEditDeadline, setDraftEditDeadline] = useState(closeState.editDeadline || '');
  const [savingControls, setSavingControls] = useState(false);

  useEffect(() => {
    setDraftRegDeadline(closeState.regDeadline || '');
    setDraftEditDeadline(closeState.editDeadline || '');
  }, [closeState.regDeadline, closeState.editDeadline]);

  const applyRegistrationControls = async (patch) => {
    if (!canApprove || !tournament?.id || savingControls) return false;
    setSavingControls(true);
    try {
      if (typeof onUpdateRegistrationControls === 'function') {
        return await onUpdateRegistrationControls(patch);
      }
      const d = tournament?.details || {};
      const nextRegClosed =
        patch.registrationClosed !== undefined
          ? Boolean(patch.registrationClosed)
          : closeState.manualRegClosed;
      const nextEditClosed =
        patch.registrationEditClosed !== undefined
          ? Boolean(patch.registrationEditClosed)
          : closeState.manualEditClosed;
      const nextRegDl =
        patch.registrationDeadline !== undefined
          ? String(patch.registrationDeadline || '').trim()
          : closeState.regDeadline;
      const nextEditDl =
        patch.registrationEditDeadline !== undefined
          ? String(patch.registrationEditDeadline || '').trim()
          : closeState.editDeadline;
      const nextRegDlMs = parseDeadlineMs(nextRegDl);
      const nextEditDlMs = parseDeadlineMs(nextEditDl);

      await updateDoc(doc(db, 'tournaments', tournament.id), {
        registrationClosed: nextRegClosed,
        registrationEditClosed: nextEditClosed,
        registrationDeadline: nextRegDl,
        registrationEditDeadline: nextEditDl,
        registrationDeadlineMs: nextRegDlMs,
        registrationEditDeadlineMs: nextEditDlMs,
        details: {
          ...d,
          registrationClosed: nextRegClosed,
          registrationEditClosed: nextEditClosed,
          registrationDeadline: nextRegDl,
          registrationEditDeadline: nextEditDl,
          registrationDeadlineMs: nextRegDlMs,
          registrationEditDeadlineMs: nextEditDlMs,
        },
        updatedAt: Date.now(),
      });
      showMsg('저장 완료', '마감 설정이 저장되었습니다.');
      return true;
    } catch (err) {
      showMsg('저장 오류', err.message);
      return false;
    } finally {
      setSavingControls(false);
    }
  };

  const handleToggleRegClosed = () => {
    if (!canApprove) return;
    if (isRegClosed) {
      // 자동 마감 일시가 이미 지나서 닫혀있는 경우 해제 시 일시도 함께 초기화할지 확인
      if (closeState.autoRegExpired && !closeState.manualRegClosed) {
        askConfirm(
          '참가신청 마감 해제',
          `설정된 자동 마감 일시(${closeState.regDeadline})가 이미 지났습니다.\n자동 마감 일시를 지우고 참가신청을 다시 열까요?`,
          () => applyRegistrationControls({ registrationClosed: false, registrationDeadline: '' })
        );
        return;
      }
      if (closeState.autoRegExpired) {
        askConfirm(
          '참가신청 마감 해제',
          `수동 마감과 자동 마감 일시(${closeState.regDeadline})가 모두 적용되어 있습니다.\n둘 다 해제하고 참가신청을 다시 열까요?`,
          () => applyRegistrationControls({ registrationClosed: false, registrationDeadline: '' })
        );
        return;
      }
      applyRegistrationControls({ registrationClosed: false });
    } else {
      applyRegistrationControls({ registrationClosed: true });
    }
  };

  const handleToggleEditClosed = () => {
    if (!canApprove) return;
    if (isEditClosed) {
      if (closeState.autoEditExpired) {
        askConfirm(
          '신청 조회·수정 마감 해제',
          `설정된 자동 마감 일시(${closeState.editDeadline})가 이미 지났습니다.\n자동 마감 일시를 지우고 신청 조회·수정을 다시 열까요?`,
          () => applyRegistrationControls({ registrationEditClosed: false, registrationEditDeadline: '' })
        );
        return;
      }
      applyRegistrationControls({ registrationEditClosed: false });
    } else {
      applyRegistrationControls({ registrationEditClosed: true });
    }
  };

  const handleSaveDeadlines = async () => {
    const rStr = draftRegDeadline.trim();
    const eStr = draftEditDeadline.trim();
    if (rStr && parseDeadlineMs(rStr) === null) {
      showMsg('입력 확인', '참가신청 자동 마감 일시 형식을 확인해 주세요.\n(예: 2026-12-25 또는 2026-12-25 18:00)');
      return;
    }
    if (eStr && parseDeadlineMs(eStr) === null) {
      showMsg('입력 확인', '조회·수정 자동 마감 일시 형식을 확인해 주세요.\n(예: 2026-12-26 또는 2026-12-26 23:59)');
      return;
    }
    const ok = await applyRegistrationControls({
      registrationDeadline: rStr,
      registrationEditDeadline: eStr,
    });
    if (ok) {
      setShowDeadlineForm(false);
    }
  };

  const pendingInd = useMemo(
    () => (individualEntries || []).filter((e) => e.status === 'pending'),
    [individualEntries]
  );
  const pendingTeam = useMemo(
    () => (teamEntries || []).filter((e) => e.status === 'pending'),
    [teamEntries]
  );
  const totalPendingCount = pendingInd.length + pendingTeam.length;

  const approvedInd = useMemo(
    () => (individualEntries || []).filter((e) => !e.status || e.status === 'approved'),
    [individualEntries]
  );
  const approvedTeam = useMemo(
    () => (teamEntries || []).filter((e) => !e.status || e.status === 'approved'),
    [teamEntries]
  );

  // 내부 통합 서브탭: 'apply' | 'lookup' | 'manage'
  const [subTab, setSubTab] = useState(() => {
    if (initialSubTab === 'lookup' && (canApprove || !isEditClosed)) return 'lookup';
    if (initialSubTab === 'apply' && (canApprove || !isRegClosed)) return 'apply';
    if (initialSubTab === 'manage' && canApprove) return 'manage';
    return isClosed
      ? 'lookup'
      : canApprove
      ? totalPendingCount > 0
        ? 'manage'
        : 'apply'
      : isRegClosed
      ? 'lookup'
      : 'apply';
  });

  // v15.1.1 참가신청 단계별 위저드:
  // 1(본인 정보) -> 2(개인전/단체전 종목 선택) -> 3(단체전 신청 방식: 본인만 vs 팀원 함께) -> 4(팀원 입력/최종 확인) -> 5(완료)
  const [applyStep, setApplyStep] = useState(1);
  const [lastSubmittedSummary, setLastSubmittedSummary] = useState(null);

  useEffect(() => {
    if (initialSubTab === 'lookup' && (canApprove || !isEditClosed)) {
      setSubTab('lookup');
    } else if (initialSubTab === 'apply' && (canApprove || !isRegClosed)) {
      setSubTab('apply');
      setApplyStep(1);
    }
  }, [initialSubTab, canApprove, isRegClosed, isEditClosed]);

  useEffect(() => {
    if (!canApprove && subTab === 'manage') {
      setSubTab(isRegClosed ? 'lookup' : 'apply');
    } else if (!canApprove && !isClosed) {
      if (subTab === 'apply' && isRegClosed && !isEditClosed) {
        setSubTab('lookup');
      } else if (subTab === 'lookup' && isEditClosed && !isRegClosed) {
        setSubTab('apply');
      }
    }
  }, [canApprove, isClosed, subTab, isRegClosed, isEditClosed]);

  // 공용 선수 DB 정규화 목록 (자동완성 검색용)
  const normalizedDb = useMemo(
    () => (playerDB || []).map(normalizePlayerRecord).filter((p) => p.name),
    [playerDB]
  );

  // ===== 1. 참가 신청 폼 상태 =====
  const [realName, setRealName] = useState('');
  const [clubName, setClubName] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [gender, setGender] = useState('male');
  const [grade, setGrade] = useState(6);
  const [gradePlus, setGradePlus] = useState(false);
  const [gradePm, setGradePm] = useState('');
  const [gradeText, setGradeText] = useState('6');
  const [showApplicantSuggest, setShowApplicantSuggest] = useState(false);

  const [joinIndividual, setJoinIndividual] = useState(tournament?.enableIndividual !== false);
  const [joinTeam, setJoinTeam] = useState(false);

  const [selectedIndDivId, setSelectedIndDivId] = useState(null);
  const [selectedTeamDivId, setSelectedTeamDivId] = useState(null);

  const [teamEntryMode, setTeamEntryMode] = useState('team'); // 'solo' (팀명·팀원 미입력) | 'team' (팀 직접 구성 2명 이상)
  const [teamName, setTeamName] = useState('');
  const [teammates, setTeammates] = useState([
    { realName: '', gender: 'male', grade: 6, gradeText: '6', club: '', pin: '' },
  ]);
  const [activeMemberSuggestIdx, setActiveMemberSuggestIdx] = useState(null);

  // ===== 2. 내 신청 조회 / 수정 상태 =====
  const [lookupName, setLookupName] = useState('');
  const [lookupPin, setLookupPin] = useState('');
  const [lookupResults, setLookupResults] = useState(null); // { ind: [], team: [] } | null

  // 신청자 성명 자동완성 추천 (공용 선수 DB 연동)
  const applicantSuggestions = useMemo(() => {
    const q = realName.trim().toLowerCase();
    if (!q || !showApplicantSuggest) return [];
    return normalizedDb
      .filter(
        (p) =>
          p.realName.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          (p.club && p.club !== DEFAULT_CLUB_KEY && p.club.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [realName, showApplicantSuggest, normalizedDb]);

  const handlePickApplicantFromDb = (dbPlayer) => {
    const parsed = splitPlayerNameAndGrade(dbPlayer.name, dbPlayer.grade);
    const resolvedGrade =
      dbPlayer.grade !== null && dbPlayer.grade !== undefined
        ? Number(dbPlayer.grade)
        : parsed.grade !== null
        ? parsed.grade
        : 6;
    const isPlus = Boolean(dbPlayer.gradePlus || dbPlayer.plusMinus === '+' || parsed.plusMinus === '+');
    setRealName(dbPlayer.realName || parsed.realName || dbPlayer.name);
    setClubName(dbPlayer.club && dbPlayer.club !== DEFAULT_CLUB_KEY && dbPlayer.club !== '기본클럽' && dbPlayer.club !== '기본동호회' ? dbPlayer.club : '');
    setGender(dbPlayer.gender === 'female' ? 'female' : 'male');
    const resolvedPm = dbPlayer.plusMinus === '+' || dbPlayer.plusMinus === '-' ? dbPlayer.plusMinus : (isPlus ? '+' : '');
    setGrade(resolvedGrade);
    setGradePm(resolvedPm);
    setGradePlus(resolvedPm === '+');
    setGradeText(resolvedGrade === 0 ? `선수부${resolvedPm}` : `${resolvedGrade}${resolvedPm}`);
    if (dbPlayer.pin || dbPlayer.scorerPin) {
      setPinCode(dbPlayer.pin || dbPlayer.scorerPin);
    }
    setShowApplicantSuggest(false);
  };

  const getMemberSuggestions = (query) => {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    return normalizedDb
      .filter(
        (p) =>
          p.realName.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q)
      )
      .slice(0, 5);
  };

  const handlePickMemberFromDb = (idx, dbPlayer) => {
    const parsed = splitPlayerNameAndGrade(dbPlayer.name, dbPlayer.grade);
    const resolvedGrade =
      dbPlayer.grade !== null && dbPlayer.grade !== undefined
        ? Number(dbPlayer.grade)
        : parsed.grade !== null
        ? parsed.grade
        : 6;
    updateTeammate(idx, {
      realName: dbPlayer.realName || parsed.realName || dbPlayer.name,
      gender: dbPlayer.gender === 'female' ? 'female' : 'male',
      grade: resolvedGrade,
      gradeText: resolvedGrade === 0 ? '선수부' : String(resolvedGrade),
      club: dbPlayer.club && dbPlayer.club !== DEFAULT_CLUB_KEY && dbPlayer.club !== '기본클럽' && dbPlayer.club !== '기본동호회' ? dbPlayer.club : '',
      pin: dbPlayer.pin || dbPlayer.scorerPin || '',
    });
    setActiveMemberSuggestIdx(null);
  };

  const eligibleIndDivisions = useMemo(
    () => getEligibleDivisions(tournament?.divisions, 'individual', gender, grade),
    [tournament?.divisions, gender, grade]
  );

  const eligibleTeamDivisions = useMemo(
    () => getEligibleDivisions(tournament?.divisions, 'team', gender, grade),
    [tournament?.divisions, gender, grade]
  );

  const activeTeamDivision = useMemo(
    () => eligibleTeamDivisions.find((d) => d.id === selectedTeamDivId) || eligibleTeamDivisions[0] || null,
    [eligibleTeamDivisions, selectedTeamDivId]
  );

  const applicantShortName = useMemo(
    () => formatPlayerShortName(realName.trim(), grade, gradePm),
    [realName, grade, gradePm]
  );

  const activeTeamMinPlayers = useMemo(
    () => getEffectiveTeamMinPlayers(activeTeamDivision),
    [activeTeamDivision]
  );
  const activeTeamMaxPlayers = useMemo(
    () => Math.max(activeTeamMinPlayers, Number(activeTeamDivision?.teamConfig?.maxPlayers) || 4),
    [activeTeamDivision, activeTeamMinPlayers]
  );
  const allowSoloTeamReg = activeTeamDivision?.teamConfig?.allowSoloRegistration !== false;
  const effectiveTeamEntryMode = allowSoloTeamReg ? teamEntryMode : 'team';

  // 부서의 최소 인원에 맞게 기본 팀원 입력 슬롯 수 자동 조정 (2인전은 1칸, 명시적 3인 이상은 2칸)
  useEffect(() => {
    const reqExtra = Math.max(1, activeTeamMinPlayers - 1);
    setTeammates((prev) => {
      if (prev.length >= reqExtra) return prev;
      const next = [...prev];
      while (next.length < reqExtra) {
        next.push({ realName: '', gender: 'male', grade: 6, gradeText: '6', club: '', pin: '' });
      }
      return next;
    });
  }, [activeTeamMinPlayers]);

  const filledTeammates = useMemo(
    () => teammates.filter((m) => String(m.realName || '').trim() !== ''),
    [teammates]
  );

  // v15.1.1 명시적 3단계 선택 기준: 'solo' 선택 시에만 본인 단독 신청, 'team' 선택 시 팀원 입력 검증
  const isSubmittingSoloTeam = effectiveTeamEntryMode === 'solo';

  const allTeamMembers = useMemo(() => {
    const selfMember = {
      name: applicantShortName || '본인',
      realName: realName.trim() || '본인',
      gender,
      grade,
      gradePlus,
      plusMinus: gradePm,
      club: clubName.trim(),
      pin: pinCode.trim(),
    };
    if (effectiveTeamEntryMode === 'solo') {
      return [selfMember];
    }
    return [
      selfMember,
      ...filledTeammates.map((m) => ({
        name: formatPlayerShortName(m.realName.trim(), m.grade),
        realName: m.realName.trim(),
        gender: m.gender,
        grade: m.grade,
        club: m.club || clubName.trim(),
        pin: m.pin || '',
      })),
    ];
  }, [
    applicantShortName,
    realName,
    gender,
    grade,
    gradePlus,
    gradePm,
    clubName,
    pinCode,
    effectiveTeamEntryMode,
    filledTeammates,
  ]);

  const teamValidation = useMemo(() => {
    if (!joinTeam || !activeTeamDivision) return null;
    return validateTeamEntry(allTeamMembers, activeTeamDivision, {
      allowSolo: allowSoloTeamReg,
    });
  }, [joinTeam, activeTeamDivision, allTeamMembers, allowSoloTeamReg]);

  const updateTeammate = (idx, patch) => {
    setTeammates((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
  };

  const addTeammateSlot = () => {
    const maxExtra = Math.max(1, activeTeamMaxPlayers - 1);
    if (teammates.length >= maxExtra) return;
    setTeammates((prev) => [
      ...prev,
      { realName: '', gender, grade: 7, gradeText: '7', club: '', pin: '' },
    ]);
  };

  const removeTeammateSlot = (idx) => {
    const minExtra = Math.max(1, activeTeamMinPlayers - 1);
    if (teammates.length <= minExtra) return;
    setTeammates((prev) => prev.filter((_, i) => i !== idx));
  };

  // 공용 선수 DB에 신청자/팀원 일괄 동기화
  const syncEntriesToPlayerDb = async (playersToSync = []) => {
    if (typeof onSyncPlayersToDb !== 'function' || playersToSync.length === 0) return;
    await onSyncPlayersToDb(playersToSync);
  };

  // 로비 카드 확정 인원 요약 경량 동기화 (운영자 권한일 때만 조용히 갱신)
  const syncLobbyEntrySummary = (deltaInd = 0, deltaTeam = 0) => {
    if (!canApprove || !tournament?.id) return;
    updateDoc(doc(db, 'tournaments', tournament.id), {
      entrySummary: {
        individual: Math.max(0, approvedInd.length + deltaInd),
        team: Math.max(0, approvedTeam.length + deltaTeam),
      },
    }).catch(() => {});
  };

  // ===== 참가 신청 제출 =====
  const handleProceedToStep2 = () => {
    const cleanRealName = realName.trim();
    const cleanPin = pinCode.replace(/[^0-9]/g, '').trim();
    if (!cleanRealName) {
      showMsg('입력 확인', '성명을 반드시 입력해 주세요.');
      return;
    }
    if (hasDecimalGradeError(cleanRealName) || hasDecimalGradeError(gradeText)) {
      showMsg('입력 오류', '부수에는 소수점(예: 7.2)을 입력할 수 없습니다. 선수부 또는 1~15 정수(+ / - 선택)만 입력해 주세요.');
      return;
    }
    if (grade === null || grade === undefined || !Number.isInteger(Number(grade))) {
      showMsg('부수 확인', '부수(선수부 또는 1~15 정수)를 반드시 선택하거나 입력해 주세요.');
      return;
    }
    if (cleanPin.length !== 4) {
      showMsg('PIN 확인', '향후 조회·수정 및 본인 경기 셀프 점수 입력용 4자리 숫자 PIN 번호를 입력해 주세요.');
      return;
    }
    if (tournament?.enableIndividual === false && tournament?.enableTeam) {
      setJoinIndividual(false);
      setJoinTeam(true);
    }
    setApplyStep(2);
  };

  // 2단계(종목 선택) -> 다음 이동:
  // - 단체전 체크됨: 개인신청 허용 시 3단계(본인만 vs 팀원 함께 선택)로 이동, 비허용 시 4단계(팀원 입력)로 이동
  // - 개인전만 체크됨: 바로 제출
  const handleProceedFromStep2 = () => {
    const indChecked = Boolean(joinIndividual && tournament?.enableIndividual !== false);
    const teamChecked = Boolean(joinTeam && tournament?.enableTeam);
    if (!indChecked && !teamChecked) {
      showMsg('종목 확인', '개인전 또는 단체전 중 하나 이상 선택해 주세요.');
      return;
    }
    if (indChecked && eligibleIndDivisions.length === 0) {
      showMsg('출전 불가', '현재 성별·부수로 출전 가능한 개인전 부서가 없습니다.');
      return;
    }
    if (teamChecked) {
      if (!activeTeamDivision) {
        showMsg('출전 불가', '현재 성별·부수로 출전 가능한 단체전 부서가 없습니다.');
        return;
      }
      if (allowSoloTeamReg) {
        setApplyStep(3);
      } else {
        setTeamEntryMode('team');
        setApplyStep(4);
      }
      return;
    }
    handleSubmit();
  };

  const handleSubmit = async () => {
    if (isClosed) {
      showMsg('마감 안내', '최종 종료된 대회는 참가 신청이 마감되었습니다.');
      return;
    }
    if (!canApprove && getRegistrationCloseState(tournament, Date.now()).isRegClosed) {
      showMsg('참가신청 마감 안내', '참가신청이 마감되어 신규 신청할 수 없습니다.');
      return;
    }
    const cleanRealName = realName.trim();
    const cleanPin = pinCode.replace(/[^0-9]/g, '').trim();
    if (!cleanRealName) {
      showMsg('입력 확인', '성명과 부수(선수부 또는 1~15 정수)를 반드시 입력해 주세요.');
      return;
    }
    if (hasDecimalGradeError(cleanRealName) || hasDecimalGradeError(gradeText)) {
      showMsg('입력 오류', '부수에는 소수점(예: 7.2)을 입력할 수 없습니다. 선수부 또는 1~15 정수(+ / - 선택)만 입력해 주세요.');
      return;
    }
    if (grade === null || grade === undefined || !Number.isInteger(Number(grade))) {
      showMsg('부수 확인', '부수(선수부 또는 1~15 정수)를 반드시 선택하거나 입력해 주세요.');
      return;
    }
    if (cleanPin.length !== 4) {
      showMsg('PIN 확인', '조회·수정 및 셀프 점수 입력용 4자리 숫자 PIN 번호를 입력해 주세요.');
      return;
    }
    if (!joinIndividual && !joinTeam) {
      showMsg('종목 확인', '개인전 또는 단체전 중 하나 이상 체크해 주세요.');
      return;
    }

    // 동명이인 동일 PIN 충돌 방지 안내
    const pureApplicant = normPure(cleanRealName);
    const indPinDup = (individualEntries || []).some(
      (e) => e.status !== 'rejected' && normPure(e.realName || e.name) === pureApplicant && String(e.pin || '') === cleanPin
    );
    const teamPinDup = (teamEntries || []).some(
      (te) =>
        te.status !== 'rejected' &&
        (
          (normPure(te.captainRealName || te.captainName) === pureApplicant && String(te.captainPin || '') === cleanPin) ||
          (te.members || []).some((m) => normPure(m.realName || m.name) === pureApplicant && String(m.pin || te.captainPin || '') === cleanPin)
        )
    );
    if (indPinDup || teamPinDup) {
      showMsg('동명이인 PIN 중복 확인', '같은 성명의 참가자가 동일한 4자리 PIN 번호를 사용 중입니다.\n본인 구분을 위해 다른 4자리 PIN 번호를 입력해 주세요.');
      return;
    }

    const initialStatus = canApprove ? 'approved' : 'pending';
    const shortDisplayName = formatPlayerShortName(cleanRealName, grade, gradePm);
    const currentAuthUid = auth.currentUser?.uid || '';
    const applicantPlayerId = ensurePlayerId(
      normalizedDb.find((p) => normPure(p.realName || p.name) === pureApplicant && String(p.pin || p.scorerPin || '') === cleanPin)
    );
    const playersForDbSync = [];

    try {
      if (joinIndividual && tournament?.enableIndividual !== false) {
        const indDiv =
          eligibleIndDivisions.find((d) => d.id === selectedIndDivId) ||
          eligibleIndDivisions[0];
        if (!indDiv) {
          showMsg('신청 불가', '현재 성별·부수에 해당하는 개인전 부서가 없습니다.');
          return;
        }
        await addDoc(collection(db, 'tournaments', tournament.id, 'entries_individual'), {
          divisionId: indDiv.id,
          divisionName: indDiv.name,
          playerId: applicantPlayerId,
          createdByUid: currentAuthUid,
          name: shortDisplayName, // 대진표 짧은 표기: 홍길동(6)
          realName: cleanRealName,
          clubName: clubName.trim(),
          pin: cleanPin,
          gender,
          grade,
          gradePlus: gradePm === '+',
          plusMinus: gradePm,
          status: initialStatus,
          createdAt: serverTimestamp(),
        });
        playersForDbSync.push({
          realName: cleanRealName,
          grade,
          gradePlus,
          plusMinus: gradePlus ? '+' : '',
          gender,
          club: clubName.trim(),
          pin: cleanPin,
        });
      }

      if (joinTeam && tournament?.enableTeam) {
        if (!activeTeamDivision) {
          showMsg('신청 불가', '출전 가능한 단체전 부서가 없습니다.');
          return;
        }
        if (!isSubmittingSoloTeam && filledTeammates.length < activeTeamMinPlayers - 1) {
          showMsg(
            '팀원 성명 확인',
            `함께 출전할 팀원 성명을 최소 ${activeTeamMinPlayers - 1}명 이상 입력해 주세요.${
              allowSoloTeamReg ? '\n(본인만 신청하시려면 [← 이전]에서 본인만 신청하기를 선택해 주세요.)' : ''
            }`
          );
          return;
        }
        if (!teamValidation?.isValid) {
          showMsg('단체전 조건 미충족', teamValidation.errors.join('\n'));
          return;
        }

        const resolvedTeamName = isSubmittingSoloTeam
          ? ''
          : teamName.trim() || `${cleanRealName} 팀`;

        const formattedMembers = allTeamMembers.map((m, mIdx) => ({
          name: formatPlayerShortName(
            m.realName,
            m.grade,
            mIdx === 0 ? gradePm : ''
          ),
          realName: m.realName,
          gender: m.gender,
          grade: m.grade,
          gradePlus: mIdx === 0 ? Boolean(gradePlus) : false,
          plusMinus: mIdx === 0 ? gradePm : '',
          club: m.club || clubName.trim(),
          pin: m.pin || null,
        }));

        await addDoc(collection(db, 'tournaments', tournament.id, 'entries_team'), {
          createdByUid: currentAuthUid,
          captainPlayerId: applicantPlayerId,
          divisionId: activeTeamDivision.id,
          divisionName: activeTeamDivision.name,
          isSoloEntry: isSubmittingSoloTeam,
          teamName: resolvedTeamName,
          clubName: clubName.trim(),
          captainName: shortDisplayName,
          captainRealName: cleanRealName,
          captainPin: cleanPin,
          gradeSum: teamValidation.gradeSum,
          members: formattedMembers,
          status: initialStatus,
          createdAt: serverTimestamp(),
        });

        formattedMembers.forEach((m) => {
          playersForDbSync.push({
            realName: m.realName,
            grade: m.grade,
            gradePlus: Boolean(m.gradePlus),
            plusMinus: m.plusMinus || '',
            gender: m.gender,
            club: m.club || clubName.trim(),
            teamName: isSubmittingSoloTeam ? '' : resolvedTeamName,
            pin: m.pin || '',
          });
        });
      }

      // 운영자 직접 등록 시 즉시 공용 선수 DB 및 로비 카운트 동기화
      if (initialStatus === 'approved') {
        if (playersForDbSync.length > 0) await syncEntriesToPlayerDb(playersForDbSync);
        syncLobbyEntrySummary(
          joinIndividual && tournament?.enableIndividual !== false ? 1 : 0,
          joinTeam && tournament?.enableTeam ? 1 : 0
        );
      }

      setRealName('');
      setClubName('');
      setPinCode('');
      setTeamName('');
      setTeammates(
        Array.from({ length: Math.max(1, activeTeamMinPlayers - 1) }, () => ({
          realName: '',
          gender: 'male',
          grade: 6,
          gradeText: '6',
          club: '',
          pin: '',
        }))
      );

      setLastSubmittedSummary({
        applicant: shortDisplayName,
        realName: cleanRealName,
        pin: cleanPin,
        approved: initialStatus === 'approved',
        events: [
          joinIndividual && tournament?.enableIndividual !== false ? '개인전' : null,
          joinTeam && tournament?.enableTeam
            ? isSubmittingSoloTeam
              ? '단체전(본인만 신청)'
              : '단체전(팀 구성)'
            : null,
        ].filter(Boolean),
      });
      setApplyStep(5);
      if (onRegistered) onRegistered();
    } catch (err) {
      showMsg('신청 오류', err.message);
    }
  };

  // ===== 내 신청 조회 =====
  const handleLookup = () => {
    if (!canApprove && getRegistrationCloseState(tournament, Date.now()).isEditClosed) {
      showMsg('조회·수정 마감 안내', '신청 조회 및 수정·취소가 마감되었습니다. 변경 문의는 운영자에게 연락해 주세요.');
      return;
    }
    const qName = normPure(lookupName);
    const qPin = lookupPin.replace(/[^0-9]/g, '').trim();
    if (!qName) {
      showMsg('입력 확인', '조회할 성명을 입력해 주세요.');
      return;
    }
    if (!canApprove && qPin.length !== 4) {
      showMsg('PIN 확인', '신청 시 등록한 4자리 PIN 번호를 입력해 주세요.');
      return;
    }

    const matchedInd = (individualEntries || []).filter((e) => {
      const nameOk = normPure(e.realName || e.name) === qName;
      if (!nameOk) return false;
      return canApprove || String(e.pin || '') === qPin;
    });

    const matchedTeam = (teamEntries || []).filter((e) => {
      const captainOk = normPure(e.captainRealName || e.captainName) === qName;
      const memberOk = (e.members || []).some((m) => normPure(m.realName || m.name) === qName);
      if (!captainOk && !memberOk) return false;
      return canApprove || String(e.captainPin || '') === qPin;
    });

    if (matchedInd.length === 0 && matchedTeam.length === 0) {
      setLookupResults(null);
      showMsg('조회 결과 없음', '일치하는 신청 내역을 찾을 수 없습니다. 성명과 4자리 PIN을 확인해 주세요.');
      return;
    }

    setLookupResults({ ind: matchedInd, team: matchedTeam });
  };

  const handleCancelEntry = (colName, entryId, label) => {
    if (isClosed) return;
    if (!canApprove && getRegistrationCloseState(tournament, Date.now()).isEditClosed) {
      showMsg('조회·수정 마감 안내', '신청 조회 및 수정·취소가 마감되어 취소할 수 없습니다.');
      return;
    }
    askConfirm('신청 취소', `[${label}] 신청을 취소(삭제)하시겠습니까?`, async () => {
      await deleteDoc(doc(db, 'tournaments', tournament.id, colName, entryId));
      setLookupResults((prev) =>
        prev
          ? {
              ind: colName === 'entries_individual' ? prev.ind.filter((x) => x.id !== entryId) : prev.ind,
              team: colName === 'entries_team' ? prev.team.filter((x) => x.id !== entryId) : prev.team,
            }
          : null
      );
      showMsg('취소 완료', '신청이 취소되었습니다.');
    });
  };

  // ===== 운영자 승인 / 일괄 승인 / 반려 =====
  const handleApproveSingle = async (type, item) => {
    if (!canApprove) return;
    const colName = type === 'team' ? 'entries_team' : 'entries_individual';
    await updateDoc(doc(db, 'tournaments', tournament.id, colName, item.id), {
      status: 'approved',
      approvedAt: Date.now(),
    });

    const syncList =
      type === 'team'
        ? (item.members || []).map((m) => ({
            realName: m.realName || splitPlayerNameAndGrade(m.name, m.grade).realName,
            grade: m.grade,
            gender: m.gender || 'male',
            club: m.club || item.clubName || '',
            teamName: isSoloTeamEntry(item) ? '' : item.teamName || '',
            pin: m.pin || '',
          }))
        : [
            {
              realName: item.realName || splitPlayerNameAndGrade(item.name, item.grade).realName,
              grade: item.grade,
              gender: item.gender || 'male',
              club: item.clubName || '',
              pin: item.pin || '',
            },
          ];

    await syncEntriesToPlayerDb(syncList);
    syncLobbyEntrySummary(type === 'team' ? 0 : 1, type === 'team' ? 1 : 0);
    showMsg('승인 완료', '승인 처리 및 공용 선수 DB 자동 등록이 완료되었습니다.');
  };

  const handleRejectSingle = async (type, item) => {
    if (!canApprove) return;
    const colName = type === 'team' ? 'entries_team' : 'entries_individual';
    await updateDoc(doc(db, 'tournaments', tournament.id, colName, item.id), {
      status: 'rejected',
    });
  };

  const handleApproveAll = () => {
    if (!canApprove || totalPendingCount === 0) return;
    askConfirm(
      '전체 일괄 승인',
      `대기 중인 개인전 ${pendingInd.length}건, 단체전 ${pendingTeam.length}건을 모두 승인하고 공용 선수 DB에 등록할까요?`,
      async () => {
        const allSync = [];
        for (const item of pendingInd) {
          await updateDoc(doc(db, 'tournaments', tournament.id, 'entries_individual', item.id), {
            status: 'approved',
            approvedAt: Date.now(),
          });
          allSync.push({
            realName: item.realName || splitPlayerNameAndGrade(item.name, item.grade).realName,
            grade: item.grade,
            gender: item.gender || 'male',
            club: item.clubName || '',
            pin: item.pin || '',
          });
        }
        for (const item of pendingTeam) {
          await updateDoc(doc(db, 'tournaments', tournament.id, 'entries_team', item.id), {
            status: 'approved',
            approvedAt: Date.now(),
          });
          (item.members || []).forEach((m) => {
            allSync.push({
              realName: m.realName || splitPlayerNameAndGrade(m.name, m.grade).realName,
              grade: m.grade,
              gender: m.gender || 'male',
              club: m.club || item.clubName || '',
              teamName: isSoloTeamEntry(item) ? '' : item.teamName || '',
              pin: m.pin || '',
            });
          });
        }
        await syncEntriesToPlayerDb(allSync);
        syncLobbyEntrySummary(pendingInd.length, pendingTeam.length);
        showMsg('일괄 승인 완료', '모든 대기 신청이 승인되어 공용 선수 DB에 등록되었습니다.');
      }
    );
  };

  const renderStatusPill = (st) => {
    if (st === 'rejected') return <Text style={styles.pillRejected}>반려</Text>;
    if (st === 'pending') return <Text style={styles.pillPending}>승인대기</Text>;
    return <Text style={styles.pillApproved}>승인완료</Text>;
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#F5F7FA' }}>
      {/* 통합 3대 서브탭 바 (참가 신청 / 조회·수정 / 운영자 승인 관리) */}
      <View style={styles.subTabWrap}>
        <View style={styles.subTabBar}>
          <TouchableOpacity
            style={[
              styles.subTabBtn,
              subTab === 'apply' && styles.subTabBtnActive,
              !canApprove && (isClosed || isRegClosed) && { opacity: 0.45 },
            ]}
            onPress={() => {
              if (!canApprove && (isClosed || isRegClosed)) {
                showMsg('참가신청 마감', '참가 신청이 마감되어 신청 화면에 접근할 수 없습니다.');
                return;
              }
              setSubTab('apply');
              if (applyStep === 5) setApplyStep(1);
            }}
          >
            <Text style={[styles.subTabTxt, subTab === 'apply' && styles.subTabTxtActive]}>
              {!isClosed && isRegClosed ? '🔒 참가신청 마감' : '✍️ 참가 신청하기'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.subTabBtn,
              subTab === 'lookup' && styles.subTabBtnActive,
              !canApprove && (isClosed || isEditClosed) && { opacity: 0.45 },
            ]}
            onPress={() => {
              if (!canApprove && (isClosed || isEditClosed)) {
                showMsg('조회·수정 마감', '신청 조회 및 수정이 마감되어 접근할 수 없습니다.');
                return;
              }
              setSubTab('lookup');
            }}
          >
            <Text style={[styles.subTabTxt, subTab === 'lookup' && styles.subTabTxtActive]}>
              {!isClosed && isEditClosed ? '🔒 조회·수정 마감' : '🔍 신청 조회 · 수정'}
            </Text>
          </TouchableOpacity>
          {canApprove && (
            <TouchableOpacity
              style={[styles.subTabBtn, subTab === 'manage' && styles.subTabBtnActive]}
              onPress={() => setSubTab('manage')}
            >
              <Text style={[styles.subTabTxt, subTab === 'manage' && styles.subTabTxtActive]}>
                🛡️ 승인 관리 ({totalPendingCount})
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.contentWrap} keyboardShouldPersistTaps="handled">
        {/* 운영자 전용: 참가신청 마감 & 신청조회·수정 마감 즉시 제어 */}
        {canApprove && (
          <View style={styles.closeControlCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.closeControlTitle}>🔒 신청 · 조회·수정 마감 설정 (운영자 전용)</Text>
              <TouchableOpacity
                style={styles.deadlineToggleBtn}
                onPress={() => setShowDeadlineForm((v) => !v)}
              >
                <Text style={styles.deadlineToggleTxt}>
                  {showDeadlineForm ? '일시 설정 ▲' : '자동 마감 일시 ▼'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.closeBtnGrid}>
              <TouchableOpacity
                disabled={savingControls}
                style={[styles.closeControlBtn, isRegClosed ? styles.closeControlBtnClosed : styles.closeControlBtnOpen]}
                onPress={handleToggleRegClosed}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.closeItemLabel, isRegClosed && { color: '#B91C1C' }]}>
                    참가신청
                  </Text>
                  <Text style={styles.closeItemMeta}>
                    {isRegClosed
                      ? closeState.regCloseReason === 'deadline'
                        ? `자동 마감됨 (${closeState.regDeadline})`
                        : '수동 마감됨 (신규 신청 차단)'
                      : closeState.regDeadline
                      ? `진행 중 · 자동 ${closeState.regDeadline}`
                      : '진행 중 (신규 신청 가능)'}
                  </Text>
                </View>
                <Text style={[styles.closeSwitchBadge, isRegClosed ? styles.closeSwitchRed : styles.closeSwitchGreen]}>
                  {isRegClosed ? '마감 해제' : '마감하기'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                disabled={savingControls}
                style={[styles.closeControlBtn, isEditClosed ? styles.closeControlBtnClosedAmber : styles.closeControlBtnOpen]}
                onPress={handleToggleEditClosed}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.closeItemLabel, isEditClosed && { color: '#B45309' }]}>
                    신청 조회 · 수정
                  </Text>
                  <Text style={styles.closeItemMeta}>
                    {isEditClosed
                      ? closeState.editCloseReason === 'deadline'
                        ? `자동 마감됨 (${closeState.editDeadline})`
                        : '수동 마감됨 (조회·취소 차단)'
                      : closeState.editDeadline
                      ? `허용 중 · 자동 ${closeState.editDeadline}`
                      : '허용 중 (조회·취소 가능)'}
                  </Text>
                </View>
                <Text style={[styles.closeSwitchBadge, isEditClosed ? styles.closeSwitchAmber : styles.closeSwitchGreen]}>
                  {isEditClosed ? '마감 해제' : '마감하기'}
                </Text>
              </TouchableOpacity>
            </View>

            {showDeadlineForm && (
              <View style={styles.deadlineFormBox}>
                <Text style={styles.smallLabel}>참가신청 자동 마감 일시 (예: 2026-12-25 18:00)</Text>
                <TextInput
                  style={[styles.input, { marginBottom: 8 }]}
                  placeholder="비워두면 자동 마감 없음 (날짜만 입력 시 23:59)"
                  value={draftRegDeadline}
                  onChangeText={setDraftRegDeadline}
                />
                <Text style={styles.smallLabel}>신청 조회·수정 자동 마감 일시 (예: 2026-12-26 23:59)</Text>
                <TextInput
                  style={[styles.input, { marginBottom: 8 }]}
                  placeholder="비워두면 자동 마감 없음 (날짜만 입력 시 23:59)"
                  value={draftEditDeadline}
                  onChangeText={setDraftEditDeadline}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    disabled={savingControls}
                    style={[styles.deadlineActionBtn, { backgroundColor: '#E2E8F0', flex: 1 }]}
                    onPress={() => {
                      setDraftRegDeadline('');
                      setDraftEditDeadline('');
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#334155' }}>일시 비우기</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={savingControls}
                    style={[styles.deadlineActionBtn, { backgroundColor: '#2563EB', flex: 2 }]}
                    onPress={handleSaveDeadlines}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>
                      {savingControls ? '저장 중...' : '자동 마감 일시 저장'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        )}

        {isClosed && (
          <View style={styles.closedNotice}>
            <Text style={styles.closedNoticeTxt}>🔒 대회가 최종 종료되어 신규 신청 및 수정이 마감되었습니다.</Text>
          </View>
        )}

        {/* ==================== SUB-TAB 1: 통합 참가 신청 ==================== */}
        {subTab === 'apply' && !isClosed && isRegClosed && !canApprove && (
          <View style={styles.closedBlockCard}>
            <Text style={styles.closedBlockTitle}>🔒 참가신청이 마감되었습니다</Text>
            <Text style={styles.closedBlockDesc}>
              {closeState.regCloseReason === 'deadline'
                ? `마감 일시(${closeState.regDeadline})가 지나 신규 참가신청이 종료되었습니다.`
                : '운영자에 의해 참가신청이 마감되어 신규 신청할 수 없습니다.'}
            </Text>
            {!isEditClosed && (
              <TouchableOpacity
                style={styles.closedJumpBtn}
                onPress={() => setSubTab('lookup')}
              >
                <Text style={styles.closedJumpTxt}>신청 조회 · 수정으로 이동 →</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {subTab === 'apply' && !isClosed && (!isRegClosed || canApprove) && (
          <>
            {isRegClosed && canApprove && (
              <View style={styles.adminOverrideBanner}>
                <Text style={styles.adminOverrideTxt}>
                  🔒 현재 일반 참가신청 마감 상태입니다. (운영자 권한으로 현장 추가 등록 가능)
                </Text>
              </View>
            )}
            <Text style={styles.heading}>{tournament.name || tournament.title} 참가 신청</Text>

            {applyStep !== 5 && (
              <View style={styles.wizardStepRow}>
                {[
                  { n: 1, label: '1. 본인정보' },
                  { n: 2, label: '2. 종목선택' },
                  ...(joinTeam && tournament.enableTeam && allowSoloTeamReg
                    ? [
                        { n: 3, label: '3. 신청방식' },
                        { n: 4, label: effectiveTeamEntryMode === 'solo' ? '4. 최종확인' : '4. 팀원입력' },
                      ]
                    : joinTeam && tournament.enableTeam
                    ? [{ n: 4, label: '3. 팀원입력' }]
                    : []),
                ].map((s) => {
                  const isActive = applyStep === s.n;
                  const isDone = applyStep > s.n;
                  return (
                    <TouchableOpacity
                      key={`step-${s.n}`}
                      disabled={s.n > applyStep && !(s.n === 2 && applyStep === 1)}
                      style={[
                        styles.wizardStepPill,
                        isActive && styles.wizardStepPillOn,
                        isDone && styles.wizardStepPillDone,
                      ]}
                      onPress={() => {
                        if (s.n === 1) setApplyStep(1);
                        else if (s.n === 2) {
                          if (applyStep === 1) handleProceedToStep2();
                          else setApplyStep(2);
                        } else if (s.n < applyStep) {
                          setApplyStep(s.n);
                        }
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.wizardStepTxt,
                          isActive && styles.wizardStepTxtOn,
                          isDone && styles.wizardStepTxtDone,
                        ]}
                      >
                        {isDone ? `✓ ${s.label}` : s.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {applyStep === 1 && (
            <>
            {/* 1. 신청자 정보 (공용 선수 DB 자동완성 연동 + PIN 단일화) */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>1. 신청자 정보 (선수 DB 자동 연동)</Text>
                {realName.trim() !== '' && (
                  <Text style={styles.previewShortBadge}>
                    대진표 표기: {applicantShortName}
                  </Text>
                )}
              </View>

              <Text style={styles.smallLabel}>성명 * (기존 DB 등록 선수는 입력 시 자동 검색)</Text>
              <TextInput
                style={styles.input}
                placeholder="성명 입력 (예: 홍길동)"
                value={realName}
                onChangeText={(v) => {
                  setRealName(v);
                  setShowApplicantSuggest(true);
                }}
              />

              {/* 공용 선수 DB 실시간 추천 드롭다운 */}
              {applicantSuggestions.length > 0 && (
                <View style={styles.suggestBox}>
                  <Text style={styles.suggestHeader}>👥 기존 공용 선수 DB에서 바로 선택</Text>
                  {applicantSuggestions.map((p, i) => (
                    <TouchableOpacity
                      key={`sug-${p.name}-${i}`}
                      style={styles.suggestRow}
                      onPress={() => handlePickApplicantFromDb(p)}
                    >
                      <Text style={styles.suggestName}>{formatPlayerDbLabel(p)}</Text>
                      <Text style={styles.suggestMeta}>
                        {p.club && p.club !== DEFAULT_CLUB_KEY && p.club !== '기본클럽' && p.club !== '기본동호회' ? p.club : '기본동호회'} ·{' '}
                        {p.gender === 'female' ? '여' : '남'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <Text style={styles.smallLabel}>소속 동호회명</Text>
              <TextInput
                style={styles.input}
                placeholder="소속 동호회명 (미입력 시 기본동호회)"
                value={clubName}
                onChangeText={setClubName}
              />

              <Text style={styles.smallLabel}>간편인증 4자리 PIN 번호 * (조회·수정 및 본인 경기 점수 입력용)</Text>
              <TextInput
                style={styles.input}
                placeholder="숫자 4자리 입력 (예: 1234)"
                keyboardType="number-pad"
                maxLength={4}
                secureTextEntry
                value={pinCode}
                onChangeText={(v) => setPinCode(v.replace(/[^0-9]/g, '').slice(0, 4))}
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

              <View style={styles.rowBetween}>
                <Text style={styles.smallLabel}>부수 선택 (선수부 ~ 15부) 또는 직접 입력</Text>
                <TextInput
                  style={styles.gradeDirectInput}
                  placeholder="부수"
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
                      setGradePm(parsed.plusMinus);
                      setGradePlus(parsed.plusMinus === '+');
                    }
                  }}
                />
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 6 }}>
                {GRADES.map((g) => (
                  <TouchableOpacity
                    key={g.value}
                    style={[styles.gradePill, { marginRight: 0 }, grade === g.value && styles.chipActive]}
                    onPress={() => {
                      setGrade(g.value);
                      setGradeText(g.value === 0 ? `선수부${gradePlus ? '+' : ''}` : `${g.value}${gradePlus ? '+' : ''}`);
                    }}
                  >
                    <Text style={[styles.gradePillText, grade === g.value && styles.chipTextActive]}>
                      {g.label}
                    </Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={[
                    styles.gradePill,
                    {
                      marginRight: 0,
                      paddingHorizontal: 14,
                      borderColor: '#DC2626',
                      backgroundColor: gradePlus ? '#DC2626' : '#FEF2F2',
                    },
                  ]}
                  onPress={() => {
                    const target = grade === null ? 6 : grade;
                    const nextPm = gradePm === '+' ? '' : '+';
                    if (grade === null) setGrade(target);
                    setGradePm(nextPm);
                    setGradePlus(nextPm === '+');
                    setGradeText(target === 0 ? `선수부${nextPm}` : `${target}${nextPm}`);
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '800', color: gradePm === '+' ? '#FFF' : '#DC2626' }}>
                    {gradePm === '+' ? '✓ +' : '+'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.gradePill,
                    {
                      marginRight: 0,
                      paddingHorizontal: 14,
                      borderColor: '#2563EB',
                      backgroundColor: gradePm === '-' ? '#2563EB' : '#EFF6FF',
                    },
                  ]}
                  onPress={() => {
                    const target = grade === null ? 6 : grade;
                    const nextPm = gradePm === '-' ? '' : '-';
                    if (grade === null) setGrade(target);
                    setGradePm(nextPm);
                    setGradePlus(false);
                    setGradeText(target === 0 ? `선수부${nextPm}` : `${target}${nextPm}`);
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '800', color: gradePm === '-' ? '#FFF' : '#2563EB' }}>
                    {gradePm === '-' ? '✓ -' : '-'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <TouchableOpacity style={styles.submitBtn} onPress={handleProceedToStep2}>
              <Text style={styles.submitBtnText}>다음: 개인전 / 단체전 종목 선택 →</Text>
            </TouchableOpacity>
            </>
            )}

            {/* ==================== 2단계: 참가 종목(개인전/단체전) 및 출전 부서 선택 ==================== */}
            {applyStep === 2 && (
            <>
            <View style={styles.applicantSummaryBar}>
              <View style={{ flex: 1 }}>
                <Text style={styles.applicantSummaryTitle}>
                  신청자: {applicantShortName || realName.trim()} ({gender === 'female' ? '여' : '남'})
                </Text>
                <Text style={styles.applicantSummarySub}>
                  소속: {clubName.trim() || '기본동호회'} · PIN 설정됨
                </Text>
              </View>
              <TouchableOpacity style={styles.backStepBtn} onPress={() => setApplyStep(1)}>
                <Text style={styles.backStepBtnTxt}>← 정보 수정</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>2. 참가 종목을 선택해 주세요</Text>
              <Text style={[styles.divMeta, { marginBottom: 10 }]}>
                출전할 종목을 체크해 주세요. 단체전을 선택하면 다음 화면에서 [본인만 신청] 또는 [다른 팀원도 함께 신청]을 고를 수 있습니다.
              </Text>

              {tournament.enableIndividual !== false && (
                <TouchableOpacity
                  activeOpacity={0.82}
                  style={[styles.eventPickCard, joinIndividual && styles.eventPickCardOn]}
                  onPress={() => setJoinIndividual((v) => !v)}
                >
                  <View style={[styles.checkbox, joinIndividual && styles.checkboxChecked]}>
                    {joinIndividual && <Text style={styles.checkMark}>✓</Text>}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.eventPickTitle, joinIndividual && { color: '#1E3A8A' }]}>
                      🏓 개인전 참가 신청
                    </Text>
                    <Text style={styles.eventPickDesc}>
                      본인 개인 단식 부서에 출전합니다.
                    </Text>
                  </View>
                </TouchableOpacity>
              )}

              {tournament.enableTeam && (
                <TouchableOpacity
                  activeOpacity={0.82}
                  style={[styles.eventPickCard, joinTeam && styles.eventPickCardOnTeam]}
                  onPress={() => setJoinTeam((v) => !v)}
                >
                  <View style={[styles.checkbox, joinTeam && styles.checkboxCheckedTeam]}>
                    {joinTeam && <Text style={styles.checkMark}>✓</Text>}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.eventPickTitle, joinTeam && { color: '#0F766E' }]}>
                      🤝 단체전 참가 신청
                    </Text>
                    <Text style={styles.eventPickDesc}>
                      {allowSoloTeamReg
                        ? '다음 화면에서 [본인만 신청] 또는 [다른 팀원도 함께 신청]을 선택합니다.'
                        : `${activeTeamMinPlayers}~${activeTeamMaxPlayers}명 팀을 구성하여 출전합니다.`}
                    </Text>
                  </View>
                </TouchableOpacity>
              )}
            </View>

            {/* 개인전 출전 부서 */}
            {joinIndividual && tournament.enableIndividual !== false && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>개인전 출전 부서 선택</Text>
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

            {/* 단체전 출전 부서 */}
            {joinTeam && tournament.enableTeam && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>단체전 출전 부서 선택</Text>
                {eligibleTeamDivisions.length === 0 ? (
                  <Text style={styles.errorText}>현재 성별·부수에 해당하는 단체전 부서가 없습니다.</Text>
                ) : (
                  eligibleTeamDivisions.map((div) => {
                    const selected = activeTeamDivision?.id === div.id;
                    const divMin = getEffectiveTeamMinPlayers(div);
                    const divMax = Math.max(divMin, Number(div.teamConfig?.maxPlayers) || 4);
                    return (
                      <TouchableOpacity
                        key={div.id}
                        style={[styles.divOption, selected && styles.divOptionActive]}
                        onPress={() => setSelectedTeamDivId(div.id)}
                      >
                        <Text style={styles.divTitle}>{div.name}</Text>
                        <Text style={styles.divMeta}>
                          팀 인원 {divMin}~{divMax}명
                          {div.teamConfig?.allowSoloRegistration !== false ? ' · 본인만 신청 가능' : ''}
                          {div.teamConfig?.gradeSumLimit?.enabled
                            ? ` · 합산 ${div.teamConfig.gradeSumLimit.minSum ?? 0}부 이상`
                            : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })
                )}
              </View>
            )}

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={[styles.submitBtn, { flex: 1, backgroundColor: '#E2E8F0' }]}
                onPress={() => setApplyStep(1)}
              >
                <Text style={[styles.submitBtnText, { color: '#334155' }]}>← 이전</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.submitBtn, { flex: 2.3 }]} onPress={handleProceedFromStep2}>
                <Text style={styles.submitBtnText}>
                  {joinTeam && tournament.enableTeam
                    ? allowSoloTeamReg
                      ? '다음: 단체전 신청 방식 선택 →'
                      : '다음: 팀원 정보 입력 →'
                    : canApprove
                    ? '참가 등록 및 즉시 승인'
                    : '참가 신청 제출하기'}
                </Text>
              </TouchableOpacity>
            </View>
            </>
            )}

            {/* ==================== 3단계: 단체전 신청 방식 선택 (전용 고가독성 선택 화면) ==================== */}
            {applyStep === 3 && joinTeam && tournament.enableTeam && (
            <>
            <View style={styles.applicantSummaryBar}>
              <View style={{ flex: 1 }}>
                <Text style={styles.applicantSummaryTitle}>
                  신청자: {applicantShortName || realName.trim()} ({gender === 'female' ? '여' : '남'})
                </Text>
                <Text style={styles.applicantSummarySub}>
                  {joinIndividual && tournament.enableIndividual !== false ? '개인전 + ' : ''}
                  단체전: {activeTeamDivision?.name || '단체전'}
                </Text>
              </View>
              <TouchableOpacity style={styles.backStepBtn} onPress={() => setApplyStep(2)}>
                <Text style={styles.backStepBtnTxt}>← 종목 변경</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.card}>
              <Text style={styles.modeGateTitle}>단체전을 어떤 방식으로 신청하시겠습니까?</Text>
              <Text style={styles.modeGateSub}>
                아래 두 가지 방법 중 원하시는 방식을 선택해 주세요.
              </Text>

              {/* 선택 카드 1: 본인만 신청하기 */}
              <TouchableOpacity
                activeOpacity={0.85}
                style={[styles.modeChoiceCard, styles.modeChoiceSolo]}
                onPress={() => {
                  setTeamEntryMode('solo');
                  setApplyStep(4);
                }}
              >
                <View style={[styles.modeChoiceIconBox, { backgroundColor: '#CCFBF1' }]}>
                  <Text style={{ fontSize: 26 }}>👤</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <View style={[styles.modeChoiceTag, { backgroundColor: '#0F766E' }]}>
                    <Text style={styles.modeChoiceTagTxt}>간편 신청 · 팀명/팀원 입력 안 함</Text>
                  </View>
                  <Text style={[styles.modeChoiceTitle, { color: '#134E4A' }]}>
                    본인만 신청하기
                  </Text>
                  <Text style={[styles.modeChoiceDesc, { color: '#115E59' }]}>
                    팀원이 아직 정해지지 않았거나 운영자 배정을 원하실 때 선택하세요. 본인 정보만으로 바로 신청할 수 있습니다.
                  </Text>
                  <Text style={[styles.modeChoiceCta, { color: '#0F766E' }]}>
                    본인만 신청으로 진행하기 →
                  </Text>
                </View>
              </TouchableOpacity>

              {/* 선택 카드 2: 다른 팀원도 함께 신청하기 */}
              <TouchableOpacity
                activeOpacity={0.85}
                style={[styles.modeChoiceCard, styles.modeChoiceTeam]}
                onPress={() => {
                  setTeamEntryMode('team');
                  setApplyStep(4);
                }}
              >
                <View style={[styles.modeChoiceIconBox, { backgroundColor: '#DBEAFE' }]}>
                  <Text style={{ fontSize: 26 }}>🤝</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <View style={[styles.modeChoiceTag, { backgroundColor: '#1D4ED8' }]}>
                    <Text style={styles.modeChoiceTagTxt}>
                      팀 직접 구성 · {activeTeamMinPlayers}~{activeTeamMaxPlayers}명 입력
                    </Text>
                  </View>
                  <Text style={[styles.modeChoiceTitle, { color: '#1E3A8A' }]}>
                    다른 팀원도 함께 신청하기
                  </Text>
                  <Text style={[styles.modeChoiceDesc, { color: '#1E40AF' }]}>
                    함께 출전할 팀원({activeTeamMinPlayers}명 이상)을 선수 DB 자동 검색으로 추가해 팀으로 한 번에 신청합니다.
                  </Text>
                  <Text style={[styles.modeChoiceCta, { color: '#1D4ED8' }]}>
                    팀원 입력 화면으로 이동 →
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.submitBtn, { backgroundColor: '#E2E8F0' }]}
              onPress={() => setApplyStep(2)}
            >
              <Text style={[styles.submitBtnText, { color: '#334155' }]}>← 이전 (참가 종목 선택)</Text>
            </TouchableOpacity>
            </>
            )}

            {/* ==================== 4단계: 본인만 신청 최종 확인 OR 다른 팀원 함께 입력 화면 ==================== */}
            {applyStep === 4 && joinTeam && tournament.enableTeam && (
            <>
            <View style={styles.applicantSummaryBar}>
              <View style={{ flex: 1 }}>
                <Text style={styles.applicantSummaryTitle}>
                  {effectiveTeamEntryMode === 'solo'
                    ? '👤 단체전 · 본인만 신청 확인'
                    : '🤝 단체전 · 다른 팀원도 함께 신청'}
                </Text>
                <Text style={styles.applicantSummarySub}>
                  신청자: {applicantShortName || realName.trim()} ({gender === 'female' ? '여' : '남'}) · {activeTeamDivision?.name}
                </Text>
              </View>
              {allowSoloTeamReg && (
                <TouchableOpacity style={styles.backStepBtn} onPress={() => setApplyStep(3)}>
                  <Text style={styles.backStepBtnTxt}>← 방식 변경</Text>
                </TouchableOpacity>
              )}
            </View>

            {effectiveTeamEntryMode === 'solo' ? (
              <View style={styles.card}>
                <View style={styles.soloConfirmBox}>
                  <Text style={styles.soloConfirmTitle}>
                    👤 팀명 · 팀원 입력 없이 본인만 신청합니다
                  </Text>
                  <View style={styles.soloConfirmRow}>
                    <Text style={styles.soloConfirmKey}>신청자</Text>
                    <Text style={styles.soloConfirmVal}>
                      {applicantShortName || realName.trim()} ({gender === 'female' ? '여' : '남'}) · {clubName.trim() || '기본동호회'}
                    </Text>
                  </View>
                  <View style={styles.soloConfirmRow}>
                    <Text style={styles.soloConfirmKey}>신청 종목</Text>
                    <Text style={styles.soloConfirmVal}>
                      {joinIndividual && tournament.enableIndividual !== false
                        ? '개인전 + 단체전 (본인만 신청)'
                        : '단체전 (본인만 신청 · 팀 미배정)'}
                    </Text>
                  </View>
                  <View style={styles.soloConfirmRow}>
                    <Text style={styles.soloConfirmKey}>단체전 부서</Text>
                    <Text style={styles.soloConfirmVal}>{activeTeamDivision?.name || '단체전'}</Text>
                  </View>
                  <Text style={styles.soloConfirmNote}>
                    ※ 신청 제출 후 운영자가 추후 팀을 편성해 드립니다. 함께 나갈 팀원이 있다면 아래에서 팀원 입력 화면으로 바꿀 수 있습니다.
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.switchToTeamBtn}
                  onPress={() => setTeamEntryMode('team')}
                >
                  <Text style={styles.switchToTeamTxt}>🤝 다른 팀원도 함께 입력하기 →</Text>
                </TouchableOpacity>

                {teamValidation && (
                  <View
                    style={[
                      styles.validationBox,
                      teamValidation.isValid ? styles.validOk : styles.validFail,
                    ]}
                  >
                    <Text style={styles.validationTitle}>
                      본인 단독 신청 ({getGradeLabel(grade)}) — {teamValidation.isValid ? '출전 가능' : '조건 확인 필요'}
                    </Text>
                    {teamValidation.errors.map((e, i) => (
                      <Text key={i} style={styles.errorText}>• {e}</Text>
                    ))}
                  </View>
                )}
              </View>
            ) : (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>단체전 팀명 · 팀원 입력 (DB 자동 검색)</Text>

                <TextInput
                  style={[styles.input, { marginTop: 4 }]}
                  placeholder="팀명 (선택 · 미입력 시 '성명 팀' 자동 지정)"
                  placeholderTextColor="#94A3B8"
                  value={teamName}
                  onChangeText={setTeamName}
                />

                <View style={styles.captainBox}>
                  <Text style={styles.captainBoxTxt}>
                    1번 선수 (본인 · 대표): {applicantShortName || '미입력'} / {gender === 'male' ? '남' : '여'}
                  </Text>
                </View>

                {teammates.map((m, idx) => {
                  const mSuggests = activeMemberSuggestIdx === idx ? getMemberSuggestions(m.realName) : [];
                  const minExtra = Math.max(1, activeTeamMinPlayers - 1);
                  return (
                    <View key={idx} style={styles.memberBox}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.memberTitle}>
                          {idx + 2}번 팀원 {m.realName.trim() ? `→ ${formatPlayerShortName(m.realName.trim(), m.grade)}` : '(필수 입력)'}
                        </Text>
                        {idx >= minExtra && (
                          <TouchableOpacity onPress={() => removeTeammateSlot(idx)}>
                            <Text style={styles.deleteText}>제거</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                      <TextInput
                        style={styles.input}
                        placeholder="팀원 성명 입력 (공용 선수 DB 자동 검색)"
                        placeholderTextColor="#94A3B8"
                        value={m.realName}
                        onChangeText={(v) => {
                          updateTeammate(idx, { realName: v });
                          setActiveMemberSuggestIdx(idx);
                        }}
                      />

                      {mSuggests.length > 0 && (
                        <View style={styles.suggestBox}>
                          {mSuggests.map((p, sIdx) => (
                            <TouchableOpacity
                              key={`msug-${idx}-${sIdx}`}
                              style={styles.suggestRow}
                              onPress={() => handlePickMemberFromDb(idx, p)}
                            >
                              <Text style={styles.suggestName}>{formatPlayerDbLabel(p)}</Text>
                              <Text style={styles.suggestMeta}>
                                {p.club && p.club !== DEFAULT_CLUB_KEY && p.club !== '기본클럽' && p.club !== '기본동호회' ? p.club : '기본동호회'}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}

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
                          onPress={() => {
                            const nextG = Math.max(0, m.grade - 1);
                            updateTeammate(idx, { grade: nextG, gradeText: nextG === 0 ? '선수부' : String(nextG) });
                          }}
                        >
                          <Text>-</Text>
                        </TouchableOpacity>
                        <Text style={styles.gradeInline}>{getGradeLabel(m.grade)}</Text>
                        <TouchableOpacity
                          style={styles.smallBtn}
                          onPress={() => {
                            const nextG = Math.min(MAX_GRADE, m.grade + 1);
                            updateTeammate(idx, { grade: nextG, gradeText: nextG === 0 ? '선수부' : String(nextG) });
                          }}
                        >
                          <Text>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}

                {teammates.length < activeTeamMaxPlayers - 1 && (
                  <TouchableOpacity style={styles.addMemberBtn} onPress={addTeammateSlot}>
                    <Text style={styles.addMemberText}>
                      + {teammates.length + 2}번 팀원 추가 (최대 {activeTeamMaxPlayers}명)
                    </Text>
                  </TouchableOpacity>
                )}

                {teamValidation && (
                  <View
                    style={[
                      styles.validationBox,
                      teamValidation.isValid && filledTeammates.length >= activeTeamMinPlayers - 1
                        ? styles.validOk
                        : styles.validFail,
                    ]}
                  >
                    <Text style={styles.validationTitle}>
                      {filledTeammates.length < activeTeamMinPlayers - 1
                        ? `현재 ${allTeamMembers.length}명 입력됨 — 최소 ${activeTeamMinPlayers}명 이상 팀원 성명을 입력해 주세요`
                        : `팀 ${allTeamMembers.length}명 · 부수 합산(${teamValidation.calcMode === 'top3' ? '상위 3명' : '전체'}): ${teamValidation.gradeSum}부 — ${teamValidation.isValid ? '출전 가능' : '조건 확인 필요'}`}
                    </Text>
                    {teamValidation.errors.map((e, i) => (
                      <Text key={i} style={styles.errorText}>• {e}</Text>
                    ))}
                  </View>
                )}
              </View>
            )}

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={[styles.submitBtn, { flex: 1, backgroundColor: '#E2E8F0' }]}
                onPress={() => setApplyStep(allowSoloTeamReg ? 3 : 2)}
              >
                <Text style={[styles.submitBtnText, { color: '#334155' }]}>← 이전</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.submitBtn, { flex: 2.3 }]} onPress={handleSubmit}>
                <Text style={styles.submitBtnText}>
                  {canApprove
                    ? '참가 등록 및 즉시 승인'
                    : effectiveTeamEntryMode === 'solo'
                    ? '✅ 본인 정보로 참가 신청 제출'
                    : '✅ 팀 참가 신청 제출하기'}
                </Text>
              </TouchableOpacity>
            </View>
            </>
            )}

            {applyStep === 5 && lastSubmittedSummary && (
              <View style={styles.doneCard}>
                <Text style={styles.doneIcon}>✅</Text>
                <Text style={styles.doneTitle}>
                  {lastSubmittedSummary.approved
                    ? '참가 등록 및 즉시 승인이 완료되었습니다!'
                    : '참가 신청이 정상 접수되었습니다!'}
                </Text>
                <Text style={styles.doneDesc}>
                  신청자: {lastSubmittedSummary.applicant} ({lastSubmittedSummary.events.join(' · ')})
                  {'\n'}
                  {lastSubmittedSummary.approved
                    ? '공용 선수 DB에도 자동 등록되어 바로 대진표 편성에 참여합니다.'
                    : '운영자 승인 후 공용 선수 DB 및 대진표에 자동 반영됩니다.'}
                </Text>

                <View style={styles.doneActionGrid}>
                  {(!isEditClosed || canApprove) && (
                    <TouchableOpacity
                      style={[styles.doneActionBtn, { backgroundColor: '#2563EB', borderColor: '#2563EB' }]}
                      onPress={() => {
                        setLookupName(lastSubmittedSummary.realName || '');
                        setLookupPin(lastSubmittedSummary.pin || '');
                        setSubTab('lookup');
                      }}
                    >
                      <Text style={[styles.doneActionTxt, { color: '#FFFFFF' }]}>🔍 신청 조회 · 수정</Text>
                    </TouchableOpacity>
                  )}
                  {onNavigateTab && (
                    <>
                      <TouchableOpacity
                        style={[styles.doneActionBtn, { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }]}
                        onPress={() => onNavigateTab('bracketOverview')}
                      >
                        <Text style={[styles.doneActionTxt, { color: '#1D4ED8' }]}>📊 대진현황 보기</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.doneActionBtn, { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7' }]}
                        onPress={() => onNavigateTab('play')}
                      >
                        <Text style={[styles.doneActionTxt, { color: '#047857' }]}>🏓 대회보기 이동</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>

                <TouchableOpacity
                  style={styles.doneNewBtn}
                  onPress={() => {
                    setLastSubmittedSummary(null);
                    setApplyStep(1);
                  }}
                >
                  <Text style={styles.doneNewBtnTxt}>+ 다른 참가자 추가 신청하기</Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}

        {/* ==================== SUB-TAB 2: 내 신청 조회·수정 및 승인 공개 명단 ==================== */}
        {subTab === 'lookup' && (
          <>
            {!isClosed && isEditClosed && !canApprove ? (
              <View style={styles.closedBlockCard}>
                <Text style={styles.closedBlockTitle}>🔒 신청 조회 · 수정이 마감되었습니다</Text>
                <Text style={styles.closedBlockDesc}>
                  {closeState.editCloseReason === 'deadline'
                    ? `마감 일시(${closeState.editDeadline})가 지나 개별 신청 조회 및 수정·취소가 제한됩니다.`
                    : '운영자에 의해 신청 조회 및 수정·취소가 마감되었습니다.'}
                  {'\n'}변경이 필요한 경우 대회 운영자에게 문의해 주세요.
                </Text>
              </View>
            ) : (
              <>
                {!isClosed && isEditClosed && canApprove && (
                  <View style={styles.adminOverrideBanner}>
                    <Text style={styles.adminOverrideTxt}>
                      🔒 현재 일반 신청 조회·수정 마감 상태입니다. (운영자 권한으로 조회·수정·취소 가능)
                    </Text>
                  </View>
                )}
                <View style={styles.card}>
                  <Text style={styles.sectionTitle}>🔍 내 신청 내역 조회</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="신청자 성명 (예: 홍길동)"
                    value={lookupName}
                    onChangeText={setLookupName}
                  />
                  {!canApprove && (
                    <TextInput
                      style={styles.input}
                      placeholder="신청 시 입력한 4자리 PIN 번호"
                      keyboardType="number-pad"
                      maxLength={4}
                      secureTextEntry
                      value={lookupPin}
                      onChangeText={(v) => setLookupPin(v.replace(/[^0-9]/g, '').slice(0, 4))}
                    />
                  )}
                  <TouchableOpacity style={styles.submitBtn} onPress={handleLookup}>
                    <Text style={styles.submitBtnText}>신청 내역 조회</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            {lookupResults && (!isEditClosed || canApprove) && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>📋 조회된 신청 내역</Text>
                {lookupResults.ind.map((e) => (
                  <View key={e.id} style={styles.entryItemRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.divTitle}>
                        [개인] {formatShortPlayerName(e.realName || e.name, e.grade)} · {e.divisionName}
                      </Text>
                      <Text style={styles.divMeta}>{e.clubName && e.clubName !== '기본클럽' && e.clubName !== '기본동호회' ? e.clubName : '기본동호회'}</Text>
                    </View>
                    {renderStatusPill(e.status)}
                    {!isClosed && (canApprove || (!isEditClosed && e.status === 'pending')) && (
                      <TouchableOpacity
                        style={styles.cancelSmallBtn}
                        onPress={() => handleCancelEntry('entries_individual', e.id, e.name)}
                      >
                        <Text style={styles.deleteText}>취소</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
                {lookupResults.team.map((e) => (
                  <View key={e.id} style={styles.entryItemRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.divTitle}>
                        {isSoloTeamEntry(e) ? `[단체·개인신청] ${e.captainName || e.captainRealName || '신청자'} (${e.divisionName} · 팀 미배정)` : `[단체] ${e.teamName || '단체팀'} (${e.divisionName})`}
                      </Text>
                      <Text style={styles.divMeta}>
                        {(e.members || []).map((m) => formatShortPlayerName(m.realName || m.name, m.grade)).join(', ')}
                      </Text>
                    </View>
                    {renderStatusPill(e.status)}
                    {!isClosed && (canApprove || (!isEditClosed && e.status === 'pending')) && (
                      <TouchableOpacity
                        style={styles.cancelSmallBtn}
                        onPress={() => handleCancelEntry('entries_team', e.id, e.teamName || e.captainName || '단체전 신청')}
                      >
                        <Text style={styles.deleteText}>취소</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
              </View>
            )}

            {/* 승인 완료 공개 명단 (조회·수정 마감 전 또는 운영자에게만 표시) */}
            {(!isEditClosed || canApprove) && (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                ✅ 참가 확정 명단 (개인 {approvedInd.length}명 · 단체 {approvedTeam.length}팀)
              </Text>
              {approvedInd.length === 0 && approvedTeam.length === 0 ? (
                <Text style={styles.divMeta}>아직 확정된 참가자가 없습니다.</Text>
              ) : (
                <>
                  {approvedInd.length > 0 && (
                    <View style={{ marginBottom: 10 }}>
                      <Text style={styles.smallLabel}>개인전 확정 ({approvedInd.length}명)</Text>
                      <View style={styles.pillWrap}>
                        {approvedInd.map((e) => (
                          <View key={e.id} style={styles.publicChip}>
                            <Text style={styles.publicChipTxt}>
                              {formatShortPlayerName(e.realName || e.name, e.grade)}
                            </Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  )}
                  {approvedTeam.length > 0 && (
                    <View>
                      <Text style={styles.smallLabel}>단체전 확정 ({approvedTeam.length}팀)</Text>
                      {approvedTeam.map((tItem) => (
                        <View key={tItem.id} style={styles.publicTeamRow}>
                          <Text style={styles.divTitle}>{isSoloTeamEntry(tItem) ? `👤 [개인신청] ${tItem.captainName || tItem.captainRealName} (${tItem.divisionName} · 팀 미배정)` : `${tItem.teamName} (${tItem.divisionName})`}</Text>
                          <Text style={styles.divMeta}>
                            {(tItem.members || []).map((m) => formatShortPlayerName(m.realName || m.name, m.grade)).join(', ')}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                </>
              )}
            </View>
            )}
          </>
        )}

        {/* ==================== SUB-TAB 3: 운영자 승인 관리 ==================== */}
        {canApprove && subTab === 'manage' && (
          <>
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>⏳ 승인 대기 ({totalPendingCount}건)</Text>
                {totalPendingCount > 0 && (
                  <TouchableOpacity style={styles.approveAllBtn} onPress={handleApproveAll}>
                    <Text style={styles.approveAllTxt}>✅ 전체 일괄 승인 (DB 등록)</Text>
                  </TouchableOpacity>
                )}
              </View>

              {totalPendingCount === 0 ? (
                <Text style={styles.divMeta}>승인 대기 중인 신청 건이 없습니다.</Text>
              ) : (
                <>
                  {pendingInd.map((item) => (
                    <View key={item.id} style={styles.entryItemRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.divTitle}>
                          [개인] {formatShortPlayerName(item.realName || item.name, item.grade)}
                        </Text>
                        <Text style={styles.divMeta}>
                          {item.divisionName} · {item.clubName && item.clubName !== '기본클럽' && item.clubName !== '기본동호회' ? item.clubName : '기본동호회'}
                        </Text>
                      </View>
                      <View style={styles.row}>
                        <TouchableOpacity
                          style={styles.approveBtn}
                          onPress={() => handleApproveSingle('individual', item)}
                        >
                          <Text style={styles.approveBtnTxt}>승인</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          onPress={() => handleRejectSingle('individual', item)}
                        >
                          <Text style={styles.deleteText}>반려</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}

                  {pendingTeam.map((item) => (
                    <View key={item.id} style={styles.entryItemRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.divTitle}>
                          {isSoloTeamEntry(item) ? `[단체·개인신청] ${item.captainName || item.captainRealName} (팀 미배정)` : `[단체] ${item.teamName || '단체팀'} (합 ${item.gradeSum ?? '-'}부)`}
                        </Text>
                        <Text style={styles.divMeta}>
                          {item.divisionName} ·{' '}
                          {(item.members || [])
                            .map((m) => formatShortPlayerName(m.realName || m.name, m.grade))
                            .join(', ')}
                        </Text>
                      </View>
                      <View style={styles.row}>
                        <TouchableOpacity
                          style={styles.approveBtn}
                          onPress={() => handleApproveSingle('team', item)}
                        >
                          <Text style={styles.approveBtnTxt}>승인</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          onPress={() => handleRejectSingle('team', item)}
                        >
                          <Text style={styles.deleteText}>반려</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                ✅ 승인 완료 목록 (개인 {approvedInd.length} · 단체 {approvedTeam.length})
              </Text>
              {approvedInd.map((e) => (
                <View key={e.id} style={styles.entryItemRow}>
                  <Text style={[styles.divTitle, { flex: 1 }]}>
                    [개인] {formatShortPlayerName(e.realName || e.name, e.grade)} ({e.divisionName})
                  </Text>
                  <TouchableOpacity
                    onPress={() => handleCancelEntry('entries_individual', e.id, e.name)}
                  >
                    <Text style={styles.deleteText}>삭제</Text>
                  </TouchableOpacity>
                </View>
              ))}
              {approvedTeam.map((e) => (
                <View key={e.id} style={styles.entryItemRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.divTitle}>
                      {isSoloTeamEntry(e) ? `[단체·개인신청] ${e.captainName || e.captainRealName || '신청자'} (${e.divisionName} · 팀 미배정)` : `[단체] ${e.teamName || '단체팀'} (${e.divisionName})`}
                    </Text>
                    <Text style={styles.divMeta}>
                      {(e.members || []).map((m) => formatShortPlayerName(m.realName || m.name, m.grade)).join(', ')}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => handleCancelEntry('entries_team', e.id, e.teamName || e.captainName || '단체전 신청')}
                  >
                    <Text style={styles.deleteText}>삭제</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  subTabWrap: { backgroundColor: '#FFF', borderBottomWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 14, paddingVertical: 8 },
  subTabBar: { flexDirection: 'row', width: '100%', maxWidth: 960, alignSelf: 'center', backgroundColor: '#F1F5F9', borderRadius: 10, padding: 3, gap: 4 },
  subTabBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  subTabBtnActive: { backgroundColor: '#FFF', elevation: 1 },
  subTabTxt: { fontSize: 12.5, fontWeight: '600', color: '#475569' },
  subTabTxtActive: { color: '#2563EB', fontWeight: '800' },
  container: { flex: 1, backgroundColor: '#F5F7FA' },
  contentWrap: { width: '100%', maxWidth: 960, alignSelf: 'center', padding: 14, paddingBottom: 44 },
  closedNotice: { backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, padding: 12, marginBottom: 12 },
  closedNoticeTxt: { textAlign: 'center', fontWeight: '700', color: '#334155', fontSize: 13 },
  heading: { fontSize: 19, fontWeight: '700', marginBottom: 12, color: '#1A202C' },
  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, marginBottom: 12, elevation: 2, borderWidth: 1, borderColor: '#E2E8F0' },
  sectionTitle: { fontSize: 15, fontWeight: '700', marginBottom: 8, color: '#2D3748' },
  previewShortBadge: { backgroundColor: '#EFF6FF', color: '#1D4ED8', fontSize: 11.5, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  smallLabel: { fontSize: 12, color: '#4A5568', marginVertical: 4, fontWeight: '600' },
  input: { borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, marginBottom: 8, backgroundColor: '#FFF', fontSize: 14 },
  gradeDirectInput: { borderWidth: 1, borderColor: '#93C5FD', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, width: 72, textAlign: 'center', fontSize: 12, fontWeight: '700', backgroundColor: '#EFF6FF', color: '#1D4ED8' },
  suggestBox: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#93C5FD', borderRadius: 8, marginBottom: 10, overflow: 'hidden' },
  suggestHeader: { backgroundColor: '#EFF6FF', fontSize: 11, fontWeight: '700', color: '#1D4ED8', paddingHorizontal: 10, paddingVertical: 5 },
  suggestRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, borderTopWidth: 1, borderColor: '#E2E8F0' },
  suggestName: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  suggestMeta: { fontSize: 11.5, color: '#64748B' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chip: { flex: 1, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', alignItems: 'center', backgroundColor: '#FFF' },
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
  memberTitle: { fontSize: 13, fontWeight: '700', marginBottom: 6, color: '#1E3A8A' },
  smallBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF' },
  gradeInline: { minWidth: 46, textAlign: 'center', fontWeight: '700', color: '#1E40AF' },
  addMemberBtn: { marginTop: 10, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: '#2563EB', alignItems: 'center' },
  addMemberText: { color: '#2563EB', fontWeight: '700' },
  deleteText: { color: '#DC2626', fontSize: 12, fontWeight: '700' },
  validationBox: { marginTop: 12, padding: 10, borderRadius: 8 },
  validOk: { backgroundColor: '#DCFCE7', borderWidth: 1, borderColor: '#22C55E' },
  validFail: { backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#EF4444' },
  validationTitle: { fontSize: 13, fontWeight: '700', color: '#1E293B' },
  errorText: { fontSize: 12, color: '#B91C1C', marginTop: 4 },
  submitBtn: { backgroundColor: '#1D4ED8', paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
  submitBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
  entryItemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderColor: '#F1F5F9', gap: 8 },
  pillApproved: { backgroundColor: '#DCFCE7', color: '#15803D', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  pillPending: { backgroundColor: '#FEF3C7', color: '#B45309', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  pillRejected: { backgroundColor: '#FEE2E2', color: '#B91C1C', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  cancelSmallBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  pillWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  publicChip: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4 },
  publicChipTxt: { fontSize: 12, fontWeight: '700', color: '#1E3A8A' },
  publicTeamRow: { backgroundColor: '#F8FAFC', borderRadius: 8, padding: 8, marginTop: 6, borderWidth: 1, borderColor: '#E2E8F0' },
  approveAllBtn: { backgroundColor: '#16A34A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  approveAllTxt: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  approveBtn: { backgroundColor: '#16A34A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  approveBtnTxt: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  rejectBtn: { backgroundColor: '#FEE2E2', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 6 },
  closeControlCard: { backgroundColor: '#FFF', borderRadius: 12, padding: 12, marginBottom: 12, borderWidth: 1, borderColor: '#CBD5E1' },
  closeControlTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F172A', flexShrink: 1 },
  deadlineToggleBtn: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E1' },
  deadlineToggleTxt: { fontSize: 11, fontWeight: '700', color: '#334155' },
  closeBtnGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  closeControlBtn: { flex: 1, minWidth: 220, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1.5, gap: 8 },
  closeControlBtnOpen: { backgroundColor: '#F0FDF4', borderColor: '#86EFAC' },
  closeControlBtnClosed: { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
  closeControlBtnClosedAmber: { backgroundColor: '#FFFBEB', borderColor: '#FCD34D' },
  closeItemLabel: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  closeItemMeta: { fontSize: 11, color: '#475569', marginTop: 2 },
  closeSwitchBadge: { fontSize: 11.5, fontWeight: '800', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8, overflow: 'hidden', color: '#FFF' },
  closeSwitchGreen: { backgroundColor: '#059669' },
  closeSwitchRed: { backgroundColor: '#DC2626' },
  closeSwitchAmber: { backgroundColor: '#D97706' },
  deadlineFormBox: { marginTop: 10, padding: 10, backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0' },
  deadlineActionBtn: { paddingVertical: 9, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  closedBlockCard: { backgroundColor: '#FFF', borderRadius: 12, padding: 20, marginBottom: 12, borderWidth: 1.5, borderColor: '#FCA5A5', alignItems: 'center' },
  closedBlockTitle: { fontSize: 16, fontWeight: '800', color: '#B91C1C', marginBottom: 6, textAlign: 'center' },
  closedBlockDesc: { fontSize: 13, color: '#475569', lineHeight: 20, textAlign: 'center' },
  closedJumpBtn: { marginTop: 12, backgroundColor: '#2563EB', paddingVertical: 9, paddingHorizontal: 16, borderRadius: 9 },
  closedJumpTxt: { color: '#FFF', fontSize: 13, fontWeight: '700' },
  adminOverrideBanner: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 10, padding: 10, marginBottom: 10 },
  adminOverrideTxt: { fontSize: 12, fontWeight: '700', color: '#B45309', textAlign: 'center' },
  soloInfoBox: { backgroundColor: '#F0FDFA', borderWidth: 1, borderColor: '#99F6E4', borderRadius: 10, padding: 12, marginTop: 8 },
  soloInfoTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F766E', marginBottom: 4 },
  soloInfoDesc: { fontSize: 12, color: '#334155', lineHeight: 18 },
  wizardStepRow: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  wizardStepPill: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
  },
  wizardStepPillOn: { backgroundColor: '#1E3A8A' },
  wizardStepTxt: { fontSize: 12.5, fontWeight: '700', color: '#475569' },
  wizardStepTxtOn: { color: '#FFFFFF', fontWeight: '800' },
  applicantSummaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    gap: 8,
  },
  applicantSummaryTitle: { fontSize: 14, fontWeight: '800', color: '#1E3A8A' },
  applicantSummarySub: { fontSize: 12, color: '#475569', marginTop: 2 },
  backStepBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  backStepBtnTxt: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },
  doneCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#86EFAC',
    marginBottom: 14,
  },
  doneIcon: { fontSize: 38, marginBottom: 8 },
  doneTitle: { fontSize: 17, fontWeight: '800', color: '#065F46', textAlign: 'center', marginBottom: 6 },
  doneDesc: { fontSize: 13, color: '#475569', textAlign: 'center', lineHeight: 20, marginBottom: 16 },
  doneActionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, width: '100%' },
  doneActionBtn: {
    flex: 1,
    minWidth: 130,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  doneActionTxt: { fontSize: 12.5, fontWeight: '800' },
  doneNewBtn: { marginTop: 14, paddingVertical: 8, paddingHorizontal: 14 },
  doneNewBtnTxt: { fontSize: 12.5, fontWeight: '700', color: '#64748B', textDecorationLine: 'underline' },
  wizardStepPillDone: { backgroundColor: '#DBEAFE' },
  wizardStepTxtDone: { color: '#1D4ED8', fontWeight: '800' },
  eventPickCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
    gap: 10,
  },
  eventPickCardOn: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  eventPickCardOnTeam: { borderColor: '#0F766E', backgroundColor: '#F0FDFA' },
  checkboxCheckedTeam: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  eventPickTitle: { fontSize: 15.5, fontWeight: '800', color: '#0F172A' },
  eventPickDesc: { fontSize: 12, color: '#64748B', marginTop: 2 },
  modeGateTitle: { fontSize: 17.5, fontWeight: '900', color: '#0F172A', marginBottom: 4 },
  modeGateSub: { fontSize: 13, color: '#64748B', marginBottom: 14 },
  modeChoiceCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    borderRadius: 16,
    padding: 16,
    borderWidth: 2,
    marginBottom: 12,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  modeChoiceSolo: { backgroundColor: '#F0FDFA', borderColor: '#2DD4BF' },
  modeChoiceTeam: { backgroundColor: '#EFF6FF', borderColor: '#3B82F6' },
  modeChoiceIconBox: {
    width: 52,
    height: 52,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeChoiceTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    marginBottom: 6,
  },
  modeChoiceTagTxt: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  modeChoiceTitle: { fontSize: 17, fontWeight: '900', marginBottom: 5 },
  modeChoiceDesc: { fontSize: 12.5, lineHeight: 19, marginBottom: 8 },
  modeChoiceCta: { fontSize: 13.5, fontWeight: '900' },
  soloConfirmBox: {
    backgroundColor: '#F0FDFA',
    borderWidth: 1.5,
    borderColor: '#5EEAD4',
    borderRadius: 12,
    padding: 14,
  },
  soloConfirmTitle: { fontSize: 15.5, fontWeight: '900', color: '#0F766E', marginBottom: 10 },
  soloConfirmRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderColor: '#CCFBF1',
    gap: 8,
  },
  soloConfirmKey: { fontSize: 12.5, fontWeight: '700', color: '#475569' },
  soloConfirmVal: { fontSize: 13, fontWeight: '800', color: '#0F172A', flexShrink: 1, textAlign: 'right' },
  soloConfirmNote: { fontSize: 12, color: '#115E59', marginTop: 10, lineHeight: 18 },
  switchToTeamBtn: {
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#93C5FD',
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
  },
  switchToTeamTxt: { fontSize: 13, fontWeight: '800', color: '#1D4ED8' },
  captainBox: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 4,
  },
  captainBoxTxt: { fontSize: 13, fontWeight: '800', color: '#1E3A8A' },
});
