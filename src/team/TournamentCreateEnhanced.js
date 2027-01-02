// src/team/TournamentCreateEnhanced.js
// v15.2 객관식 시나리오 기반 대회 개설 마법사
// - 1단계: 기본 정보 (대회명, 날짜, 장소, 참가자격, 참가비, 참가신청기간·마감)
// - 2단계: 종목 선택 (약식 개인전 / 약식 단체전 / 개인전+단체전 동시 진행 + 향후 축소·확대 변경 가능 안내)
// - 3단계: 경기 방식 (풀리그 / 조별리그+토너먼트 / 바로 토너먼트 + 조별 인원·조 수 선택)
// - 4단계: 본선 토너먼트 설정 (통합부 / 상·하위부 / 상·중·하위부 + 조별 상위 몇 위 진출)
// - 5단계: 단체전 세부 구성 (팀 인원, 본인만 신청 허용, 몇단 몇복·순서, 승패제/승점제·단/복 배점)
// - 6단계: 운영 옵션 (탁구대 배치 현황판, 참가선수 셀프 점수 입력·자동잠금, 새 대회 알림 범위)
// - 7단계: 기타 정보 입력(계좌, 연락처, 시상, 포스터 등) 및 최종 요약 확인 -> 개설 완료

import React, { useState, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  Image,
  Alert,
  Platform,
  StyleSheet,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { doc, setDoc } from 'firebase/firestore';
import {
  MAX_GRADE,
  GENDER_MODES,
  DIVISION_GENDERS,
  TEAM_SCORING_MODES,
  getGradeLabel,
  buildInitialStructures,
  resolveTeamFormatMeta,
} from './teamDivisionUtils';
import TeamFormatBuilder from './TeamFormatBuilder';
import TournamentScheduleModal from './TournamentScheduleModal';
import {
  LUNCH_MODES,
  createDefaultScheduleConfig,
  computeScheduleTimeline,
  formatDurationKorean,
} from './tournamentScheduleUtils';
import { AUTO_LOCK_OPTIONS, DEFAULT_AUTO_LOCK_MINUTES } from './teamLockUtils';
import { NOTICE_SCOPES } from './tournamentNoticeUtils';
import {
  AUTO_ASSIGN_MODES,
  createDefaultTableBoardConfig,
  buildInitialTableBoardData,
  sanitizeTableBoardForFirestore,
} from './tableBoardUtils';
import {
  compressImageOnWeb,
  createDefaultTourneyDetails,
  createDefaultLeagueSessions,
  createDefaultTourneySessions,
  serializeTourneySessionsForFirestore,
  parseDeadlineMs,
} from '../../appUtils';

const uid = () => `div_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

const makeQuickIndDivisions = () => [
  {
    id: uid(),
    eventType: 'individual',
    name: '통합 개인전 (선수부~15부)',
    gender: 'mixed',
    minGrade: 0,
    maxGrade: MAX_GRADE,
  },
];

const makeQuickTeamDivisions = () => [
  {
    id: uid(),
    eventType: 'team',
    name: '통합 단체전 (선수부~15부)',
    gender: 'mixed',
    minGrade: 0,
    maxGrade: MAX_GRADE,
    teamConfig: {
      minPlayers: 2,
      maxPlayers: 4,
      explicitMinPlayers: false,
      allowSoloRegistration: true,
      formatId: 'BO3_SSD',
      customSlots: ['singles', 'singles', 'doubles'],
      scoringMode: 'win_loss',
      singlesPoints: 1,
      doublesPoints: 2,
      stopOnDecided: true,
      gradeSumLimit: {
        enabled: false,
        minSum: '15',
        maxSum: '',
        calcMode: 'top3',
      },
    },
  },
];

const makeOpenIndDivisions = () => [
  { id: uid(), eventType: 'individual', name: '통합 개인전 (선수부~6부)', gender: 'mixed', minGrade: 0, maxGrade: 6 },
  { id: uid(), eventType: 'individual', name: '통합 개인전 (6부~7부)', gender: 'mixed', minGrade: 6, maxGrade: 7 },
  { id: uid(), eventType: 'individual', name: '통합 개인전 (8부~9부)', gender: 'mixed', minGrade: 8, maxGrade: 9 },
  { id: uid(), eventType: 'individual', name: '초심부 개인전 (10부~15부)', gender: 'mixed', minGrade: 10, maxGrade: MAX_GRADE },
];

const makeOpenTeamDivisions = () => [
  {
    id: uid(),
    eventType: 'team',
    name: '통합 단체전 (선수부~15부)',
    gender: 'mixed',
    minGrade: 0,
    maxGrade: MAX_GRADE,
    teamConfig: {
      minPlayers: 2,
      maxPlayers: 4,
      explicitMinPlayers: false,
      allowSoloRegistration: true,
      formatId: 'BO3_SSD',
      customSlots: ['singles', 'singles', 'doubles'],
      scoringMode: 'win_loss',
      singlesPoints: 1,
      doublesPoints: 2,
      stopOnDecided: true,
      gradeSumLimit: {
        enabled: false,
        minSum: '15',
        maxSum: '',
        calcMode: 'top3',
      },
    },
  },
];

export default function TournamentCreateEnhanced({ db, authUser = null, globalClubs = [], onCreated, onCancel = null }) {
  const scrollRef = useRef(null);
  const defaultDetails = createDefaultTourneyDetails();

  // ===== 1단계: 기본 정보 =====
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [venue, setVenue] = useState(defaultDetails.venue || '');
  const [address, setAddress] = useState(defaultDetails.address || '');
  const [eligibility, setEligibility] = useState('');
  const [entryFee, setEntryFee] = useState('');
  const [regPeriod, setRegPeriod] = useState('');
  const [regDeadline, setRegDeadline] = useState('');
  const [editDeadline, setEditDeadline] = useState('');

  // ===== 2단계: 종목 형태 (약식 개인전 / 약식 단체전 / 동시 진행) =====
  const [preset, setPreset] = useState('quick_individual'); // 'quick_individual' | 'quick_team' | 'open_multi'
  const [enableIndividual, setEnableIndividual] = useState(true);
  const [enableTeam, setEnableTeam] = useState(false);
  const [genderMode, setGenderMode] = useState(GENDER_MODES.MIXED);
  const [individualDivisions, setIndividualDivisions] = useState(makeQuickIndDivisions);
  const [teamDivisions, setTeamDivisions] = useState(makeQuickTeamDivisions);
  const [showAdvancedDivs, setShowAdvancedDivs] = useState(false);
  const [activeTeamDivIdx, setActiveTeamDivIdx] = useState(0);

  // ===== 3단계: 경기 진행 방식 & 조 편성 기준 =====
  const [stageMode, setStageMode] = useState('league_knockout'); // 'full_league' | 'league_knockout' | 'knockout_only'
  const [leaguePlanMode, setLeaguePlanMode] = useState('byGroupSize'); // 'byGroupSize' | 'byGroupCount'
  const [targetGroupSize, setTargetGroupSize] = useState(4); // 조당 목표 인원/팀 수 (3~8)
  const [targetGroupCount, setTargetGroupCount] = useState(2); // 총 조 개수 (2~16)

  // ===== 4단계: 본선 토너먼트 방식 =====
  const [koSplitMode, setKoSplitMode] = useState('unified'); // 'unified' | 'upper_lower' | 'upper_mid_lower'
  const [koAdvanceRank, setKoAdvanceRank] = useState(2); // 예선 조 상위 몇 위까지 본선(상위부) 진출

  // ===== 6단계: 기타 운영 옵션 =====
  const [enableTableBoard, setEnableTableBoard] = useState(false);
  const [tbHasSecondFloor, setTbHasSecondFloor] = useState(false);
  const [tbFloor1Name, setTbFloor1Name] = useState('주경기장');
  const [tbFloor2Name, setTbFloor2Name] = useState('보조구장');
  const [tbFloor1Cols, setTbFloor1Cols] = useState(4);
  const [tbFloor1Rows, setTbFloor1Rows] = useState(4);
  const [tbFloor2Cols, setTbFloor2Cols] = useState(4);
  const [tbFloor2Rows, setTbFloor2Rows] = useState(2);
  const [tbAutoMode, setTbAutoMode] = useState(AUTO_ASSIGN_MODES.FULL_AUTO);

  const [allowSelfScoring, setAllowSelfScoring] = useState(true);
  const [autoLockMinutes, setAutoLockMinutes] = useState(DEFAULT_AUTO_LOCK_MINUTES);

  const [noticeScope, setNoticeScope] = useState(NOTICE_SCOPES.ALL);
  const [noticeTargetClubs, setNoticeTargetClubs] = useState([]);
  const [noticeClubInput, setNoticeClubInput] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');

  // ===== 7단계: 기타 정보 입력 (선택) =====
  const [summary, setSummary] = useState('');
  const [host, setHost] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [sponsor, setSponsor] = useState('');
  const [supporter, setSupporter] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [eventsText, setEventsText] = useState('');
  const [matchFormatText, setMatchFormatText] = useState('');
  const [awards, setAwards] = useState('');
  const [posterImage, setPosterImage] = useState('');
  const [guideLink, setGuideLink] = useState('');
  const [attachmentNote, setAttachmentNote] = useState('');
  const [saving, setSaving] = useState(false);

  // ===== 대회 진행 시간표 구성 상태 (선택 · 개설 후에도 대회현황에서 언제든 수정 가능) =====
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [tournamentSchedule, setTournamentSchedule] = useState(null);
  const [scheduleModalVisible, setScheduleModalVisible] = useState(false);

  const draftTournamentForSchedule = useMemo(
    () => ({
      id: 'draft_create',
      name: title.trim() || '새 대회',
      enableIndividual,
      enableTeam,
      matchStructures: [
        ...(enableIndividual
          ? [{ eventType: 'individual', stageMode, isActive: true }]
          : []),
        ...(enableTeam
          ? [{ eventType: 'team', stageMode, isActive: true }]
          : []),
      ],
    }),
    [title, enableIndividual, enableTeam, stageMode]
  );

  const schedulePreviewTimeline = useMemo(
    () =>
      scheduleEnabled && tournamentSchedule?.items?.length
        ? computeScheduleTimeline(tournamentSchedule)
        : null,
    [scheduleEnabled, tournamentSchedule]
  );

  const handleEnableScheduleNow = () => {
    setScheduleEnabled(true);
    if (!tournamentSchedule || !Array.isArray(tournamentSchedule.items) || tournamentSchedule.items.length === 0) {
      setTournamentSchedule(createDefaultScheduleConfig(draftTournamentForSchedule));
    }
    setScheduleModalVisible(true);
  };

  // ===== 시나리오 동적 단계 계산 (불필요한 단계는 자동 생략) =====
  const wizardSteps = useMemo(() => {
    const list = [
      { id: 'basic', short: '기본정보', title: '1. 대회 기본 정보를 입력해 주세요' },
      { id: 'event', short: '종목선택', title: '2. 어떤 종목의 대회를 개설하시겠습니까?' },
      { id: 'stage', short: '경기방식', title: '3. 풀리그 또는 조별리그+토너먼트 방식을 선택해 주세요' },
    ];
    if (stageMode === 'league_knockout') {
      list.push({
        id: 'knockout',
        short: '본선설정',
        title: '4. 본선 토너먼트 진행 방식을 선택해 주세요',
      });
    }
    if (enableTeam) {
      list.push({
        id: 'team',
        short: '단체전',
        title: '단체전 팀 인원 · 경기 형태 · 점수 산정 방식을 선택해 주세요',
      });
    }
    list.push({
      id: 'options',
      short: '운영옵션',
      title: '탁구대 배치 · 선수 점수 입력 · 알림 옵션을 선택해 주세요',
    });
    list.push({
      id: 'schedule',
      short: '시간표',
      title: '대회 진행 시간표를 구성하시겠습니까? (선택)',
    });
    list.push({
      id: 'extra',
      short: '기타·완료',
      title: '기타 안내 정보 입력 후 대회를 개설합니다',
    });
    return list;
  }, [stageMode, enableTeam]);

  const [currentStepId, setCurrentStepId] = useState('basic');

  const currentStepIdx = useMemo(() => {
    const idx = wizardSteps.findIndex((s) => s.id === currentStepId);
    return idx >= 0 ? idx : 0;
  }, [wizardSteps, currentStepId]);

  const activeStep = wizardSteps[currentStepIdx] || wizardSteps[0];

  const goToStepByIndex = (nextIdx) => {
    if (nextIdx < 0 || nextIdx >= wizardSteps.length) return;
    setCurrentStepId(wizardSteps[nextIdx].id);
    try {
      scrollRef.current?.scrollTo?.({ y: 0, animated: true });
    } catch (_) {}
  };

  const handleNextStep = () => {
    if (activeStep.id === 'basic' && !title.trim()) {
      notify('입력 확인', '대회 이름을 먼저 입력해 주세요.');
      return;
    }
    if (activeStep.id === 'event' && !enableIndividual && !enableTeam) {
      notify('종목 확인', '개인전 또는 단체전 중 하나 이상 선택해 주세요.');
      return;
    }
    goToStepByIndex(currentStepIdx + 1);
  };

  const handlePrevStep = () => {
    goToStepByIndex(currentStepIdx - 1);
  };

  // 프리셋 전환 핸들러
  const handleSelectPreset = (nextPreset) => {
    setPreset(nextPreset);
    if (nextPreset === 'quick_individual') {
      setEnableIndividual(true);
      setEnableTeam(false);
      setGenderMode(GENDER_MODES.MIXED);
      setIndividualDivisions(makeQuickIndDivisions());
    } else if (nextPreset === 'quick_team') {
      setEnableIndividual(false);
      setEnableTeam(true);
      setGenderMode(GENDER_MODES.MIXED);
      setTeamDivisions(makeQuickTeamDivisions());
      setActiveTeamDivIdx(0);
    } else {
      setEnableIndividual(true);
      setEnableTeam(true);
      setGenderMode(GENDER_MODES.MIXED);
      setIndividualDivisions(makeOpenIndDivisions());
      setTeamDivisions(makeOpenTeamDivisions());
      setActiveTeamDivIdx(0);
    }
  };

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
          minPlayers: 2,
          maxPlayers: 4,
          explicitMinPlayers: false,
          allowSoloRegistration: true,
          formatId: 'BO3_SSD',
          customSlots: ['singles', 'singles', 'doubles'],
          scoringMode: 'win_loss',
          singlesPoints: 1,
          doublesPoints: 2,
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

  const handlePickPoster = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.5,
        base64: Platform.OS !== 'web',
      });
      if (!res.canceled && res.assets && res.assets[0]) {
        const asset = res.assets[0];
        if (Platform.OS === 'web') {
          const rawSrc =
            asset.uri || (asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : '');
          const compressed = await compressImageOnWeb(rawSrc, 1280, 0.72);
          if (compressed) setPosterImage(compressed);
        } else if (asset.base64) {
          setPosterImage(`data:image/jpeg;base64,${asset.base64}`);
        } else if (asset.uri) {
          setPosterImage(asset.uri);
        }
      }
    } catch (e) {
      notify('이미지 오류', e?.message || '포스터 이미지를 불러올 수 없습니다.');
    }
  };

  const buildWizardKnockoutPresets = (formatId = 'BO3_SSD') => {
    const adv = Math.max(1, Number(koAdvanceRank) || 2);
    const maxGrpRank = Math.max(adv + 2, Number(targetGroupSize) || 4);
    if (koSplitMode === 'upper_lower') {
      return [
        { id: 'tk1', name: '상위부', rankStart: 1, rankEnd: adv, formatId },
        { id: 'tk2', name: '하위부', rankStart: adv + 1, rankEnd: maxGrpRank, formatId },
      ];
    }
    if (koSplitMode === 'upper_mid_lower') {
      return [
        { id: 'tk1', name: '상위부', rankStart: 1, rankEnd: adv, formatId },
        { id: 'tk2', name: '중위부', rankStart: adv + 1, rankEnd: adv + 1, formatId },
        { id: 'tk3', name: '하위부', rankStart: adv + 2, rankEnd: Math.max(adv + 2, maxGrpRank), formatId },
      ];
    }
    return [{ id: 'tk1', name: '통합부', rankStart: 1, rankEnd: adv, formatId }];
  };

  const activeTeamDiv = teamDivisions[Math.min(activeTeamDivIdx, Math.max(0, teamDivisions.length - 1))] || teamDivisions[0];
  const activeTeamMeta = useMemo(
    () => (activeTeamDiv ? resolveTeamFormatMeta(activeTeamDiv.teamConfig) : null),
    [activeTeamDiv]
  );

  // 자동 요약 문구 생성 (대회 메인 안내 기본값으로 활용)
  const autoMatchFormatSummary = useMemo(() => {
    const parts = [];
    if (stageMode === 'full_league') {
      parts.push('단일 풀리그전');
    } else if (stageMode === 'knockout_only') {
      parts.push('바로 토너먼트전');
    } else {
      const grpTxt =
        leaguePlanMode === 'byGroupCount'
          ? `예선 ${targetGroupCount}개 조 리그`
          : `예선 조당 ${targetGroupSize}${enableTeam && !enableIndividual ? '팀' : '명'} 리그`;
      const koTxt =
        koSplitMode === 'upper_lower'
          ? `본선 상·하위부 분리 (상위부 1~${koAdvanceRank}위 / 하위부 ${koAdvanceRank + 1}위~)`
          : koSplitMode === 'upper_mid_lower'
          ? `본선 상·중·하위부 분리 (상위부 1~${koAdvanceRank}위)`
          : `본선 통합부 (각 조 상위 ${koAdvanceRank}위 진출)`;
      parts.push(`${grpTxt} → ${koTxt}`);
    }
    if (enableTeam && activeTeamMeta) {
      const minP = activeTeamDiv?.teamConfig?.minPlayers || 2;
      const maxP = activeTeamDiv?.teamConfig?.maxPlayers || 4;
      parts.push(`단체전 ${minP}~${maxP}명 · ${activeTeamMeta.label}`);
    }
    return parts.join(' / ');
  }, [
    stageMode,
    leaguePlanMode,
    targetGroupCount,
    targetGroupSize,
    koSplitMode,
    koAdvanceRank,
    enableTeam,
    enableIndividual,
    activeTeamMeta,
    activeTeamDiv,
  ]);

  const handleSaveTournament = async () => {
    if (!title.trim()) {
      notify('입력 확인', '대회 이름을 입력해 주세요.');
      setCurrentStepId('basic');
      return;
    }
    if (!enableIndividual && !enableTeam) {
      notify('종목 확인', '개인전 또는 단체전 중 하나 이상 활성화해 주세요.');
      setCurrentStepId('event');
      return;
    }

    const divisions = [
      ...(enableIndividual ? individualDivisions : []),
      ...(enableTeam ? teamDivisions : []),
    ];

    if (divisions.length === 0) {
      notify('부서 확인', '최소 1개 이상의 부서를 추가해 주세요.');
      return;
    }

    // 마법사에서 선택한 진행 방식·조 편성·토너먼트 구성을 matchStructures에 정확히 반영 (향후 1·2단계에서 자유 변경 가능)
    const baseStructures = buildInitialStructures(divisions, [], []);
    const initialStructures = baseStructures.map((str) => {
      const fmtId = str.teamConfig?.formatId || 'BO3_SSD';
      const resolvedGroups =
        stageMode === 'full_league'
          ? 1
          : stageMode === 'knockout_only'
          ? 1
          : leaguePlanMode === 'byGroupCount'
          ? Math.max(1, targetGroupCount)
          : Math.max(2, targetGroupCount);
      return {
        ...str,
        stageMode,
        groupCount: resolvedGroups,
        preferredGroupSize: targetGroupSize,
        leaguePlanMode,
        advancePerGroup: stageMode === 'full_league' ? 0 : koAdvanceRank,
        knockoutPresets:
          stageMode === 'full_league'
            ? []
            : buildWizardKnockoutPresets(fmtId),
      };
    });

    const resolvedPreset =
      enableIndividual && enableTeam
        ? 'open_multi'
        : divisions.length === 1
        ? divisions[0].eventType === 'team'
          ? 'quick_team'
          : 'quick_individual'
        : 'open_multi';

    const cleanRegDl = regDeadline.trim();
    const cleanEditDl = editDeadline.trim();
    const regDlMs = cleanRegDl ? parseDeadlineMs(cleanRegDl) : null;
    const editDlMs = cleanEditDl ? parseDeadlineMs(cleanEditDl) : null;

    setSaving(true);
    try {
      const newId = `tourney_${Date.now()}`;
      const cleanTitle = title.trim();
      const cleanDate = date.trim();
      const baseDetails = createDefaultTourneyDetails();
      const autoEventsStr = [
        enableIndividual ? `개인전(${individualDivisions.length}개 부서)` : null,
        enableTeam ? `단체전(${teamDivisions.length}개 부서)` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      const tourneyPayload = {
        id: newId,
        name: cleanTitle,
        title: cleanTitle,
        date: cleanDate,
        tournamentPreset: resolvedPreset,
        details: {
          ...baseDetails,
          summary: summary.trim(),
          eventDate: cleanDate,
          regPeriod: regPeriod.trim(),
          venue: venue.trim() || baseDetails.venue,
          address: address.trim() || baseDetails.address,
          host: host.trim(),
          organizer: organizer.trim(),
          sponsor: sponsor.trim(),
          supporter: supporter.trim(),
          entryFee: entryFee.trim(),
          bankAccount: bankAccount.trim(),
          contactInfo: contactInfo.trim(),
          events: eventsText.trim() || autoEventsStr,
          matchFormat: matchFormatText.trim() || autoMatchFormatSummary,
          eligibility: eligibility.trim(),
          awards: awards.trim(),
          posterImage: '',
          hasSeparatePoster: Boolean(posterImage),
          guideLink: guideLink.trim(),
          attachmentNote: attachmentNote.trim(),
          allowPlayerSelfScore: allowSelfScoring,
          allowLeagueSelfScore: allowSelfScoring,
          allowTourneySelfScore: allowSelfScoring,
          selfScoreLockMinutes: Number(autoLockMinutes) || 0,
          enableTableBoard: Boolean(enableTableBoard),
          registrationDeadline: cleanRegDl,
          registrationEditDeadline: cleanEditDl,
          registrationDeadlineMs: regDlMs,
          registrationEditDeadlineMs: editDlMs,
        },
        registrations: [],
        entrySummary: { individual: 0, team: 0 },
        leagueSessions: createDefaultLeagueSessions(),
        tourneySessions: serializeTourneySessionsForFirestore(createDefaultTourneySessions()),
        rankingSystem: 'wins',
        savedBrackets: [],
        enableIndividual,
        enableTeam,
        allowSelfScoring,
        autoLockMinutes: Number(autoLockMinutes) || 0,
        enableTableBoard: Boolean(enableTableBoard),
        tableBoardConfig: {
          ...createDefaultTableBoardConfig(),
          hasSecondFloor: Boolean(tbHasSecondFloor),
          floor1Name: tbFloor1Name.trim() || '주경기장',
          floor2Name: tbFloor2Name.trim() || '보조구장',
          floor1Cols: tbFloor1Cols,
          floor1Rows: tbFloor1Rows,
          floor2Cols: tbFloor2Cols,
          floor2Rows: tbFloor2Rows,
          autoAssignMode: tbAutoMode,
        },
        genderMode,
        divisions,
        matchStructures: initialStructures,
        isClosed: false,
        registrationClosed: false,
        registrationEditClosed: false,
        registrationDeadline: cleanRegDl,
        registrationEditDeadline: cleanEditDl,
        registrationDeadlineMs: regDlMs,
        registrationEditDeadlineMs: editDlMs,
        noticeScope,
        noticeTargetClubs: noticeScope === NOTICE_SCOPES.CLUBS ? noticeTargetClubs : [],
        noticeMessage: noticeMessage.trim(),
        tournamentSchedule:
          scheduleEnabled && tournamentSchedule?.items?.length
            ? { ...tournamentSchedule, enabled: true, updatedAt: Date.now() }
            : null,
        status: 'registration_open',
        createdBy: authUser?.email || authUser?.uid || 'admin',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await setDoc(doc(db, 'tournaments', newId), tourneyPayload);

      if (posterImage) {
        await setDoc(doc(db, 'tournaments', newId, 'assets', 'poster'), {
          posterImage,
          updatedAt: Date.now(),
        }).catch(() => {});
      }

      if (enableTableBoard) {
        const initialBoard = buildInitialTableBoardData({
          hasSecondFloor: Boolean(tbHasSecondFloor),
          floor1Name: tbFloor1Name.trim() || '주경기장',
          floor2Name: tbFloor2Name.trim() || '보조구장',
          floor1Cols: tbFloor1Cols,
          floor1Rows: tbFloor1Rows,
          floor2Cols: tbFloor2Cols,
          floor2Rows: tbFloor2Rows,
          autoAssignMode: tbAutoMode,
        });
        await setDoc(
          doc(db, 'tournaments', newId, 'table_board', 'main'),
          sanitizeTableBoardForFirestore(initialBoard)
        ).catch(() => {});
      }

      const isQuick = resolvedPreset !== 'open_multi';
      if (noticeScope === NOTICE_SCOPES.NONE) {
        notify(
          '개설 완료',
          isQuick
            ? `[${cleanTitle}] 개설 완료!\n바로 선수·팀 매칭(자동 조 편성 마법사) 화면으로 이동합니다.`
            : `[${cleanTitle}] 대회가 개설되었습니다. 언제든 대회 설정 및 1단계 경기 구조화에서 변경할 수 있습니다.`
        );
      }
      if (onCreated) {
        onCreated(newId, {
          preset: resolvedPreset,
          isQuick,
          createdTournament: tourneyPayload,
          openInviteModal: noticeScope !== NOTICE_SCOPES.NONE,
        });
      }
    } catch (err) {
      notify('저장 오류', err.message);
    } finally {
      setSaving(false);
    }
  };

  const GradeStepper = ({ label, value, onChange }) => (
    <View style={styles.stepperRow}>
      <Text style={styles.smallLabel}>{label}</Text>
      <View style={styles.stepperControls}>
        <TouchableOpacity style={styles.stepBtn} onPress={() => onChange(Math.max(0, value - 1))}>
          <Text style={styles.stepBtnText}>-</Text>
        </TouchableOpacity>
        <Text style={styles.gradeBadge}>{getGradeLabel(value)}</Text>
        <TouchableOpacity style={styles.stepBtn} onPress={() => onChange(Math.min(MAX_GRADE, value + 1))}>
          <Text style={styles.stepBtnText}>+</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const isLastStep = currentStepIdx === wizardSteps.length - 1;
  const progressPct = Math.round(((currentStepIdx + 1) / wizardSteps.length) * 100);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.container}
      contentContainerStyle={styles.contentWrap}
      keyboardShouldPersistTaps="handled"
    >
      {/* 상단 타이틀 & 닫기 */}
      <View style={styles.topHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.heading}>🪄 새 대회 개설 마법사</Text>
          <Text style={styles.topSub}>
            단계별 질문에 답하며 쉽게 개설하세요 · 모든 설정은 개설 후에도 언제든 변경 가능
          </Text>
        </View>
        {onCancel && (
          <TouchableOpacity style={styles.closeBtn} onPress={onCancel}>
            <Text style={styles.closeBtnTxt}>← 목록</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* 단계 진행 표시기 */}
      <View style={styles.progressCard}>
        <View style={styles.progressTopRow}>
          <Text style={styles.progressStepBadge}>
            STEP {currentStepIdx + 1} / {wizardSteps.length} · {activeStep.short}
          </Text>
          <Text style={styles.progressPctTxt}>{progressPct}%</Text>
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {wizardSteps.map((s, idx) => {
              const isAct = idx === currentStepIdx;
              const isDone = idx < currentStepIdx;
              return (
                <TouchableOpacity
                  key={s.id}
                  style={[
                    styles.stepChip,
                    isAct && styles.stepChipActive,
                    isDone && styles.stepChipDone,
                  ]}
                  onPress={() => {
                    if (idx > 0 && !title.trim()) {
                      notify('입력 확인', '먼저 1단계에서 대회 이름을 입력해 주세요.');
                      return;
                    }
                    goToStepByIndex(idx);
                  }}
                >
                  <Text
                    style={[
                      styles.stepChipTxt,
                      isAct && styles.stepChipTxtActive,
                      isDone && styles.stepChipTxtDone,
                    ]}
                  >
                    {isDone ? `✓ ${idx + 1}.${s.short}` : `${idx + 1}.${s.short}`}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      </View>

      {/* ==================== STEP 1: 기본 정보 입력 ==================== */}
      {activeStep.id === 'basic' && (
        <View style={styles.card}>
          <Text style={styles.qTitle}>📝 대회 기본 정보를 입력해 주세요</Text>
          <Text style={styles.qSub}>
            대회 이름만 입력해도 바로 다음 단계로 진행할 수 있으며, 나머지 항목은 나중에 수정 가능합니다.
          </Text>

          <Text style={styles.smallLabel}>대회 이름 *</Text>
          <TextInput
            style={styles.input}
            placeholder="예: 2027 부여군 춘계 탁구대회 / 금요리그전"
            placeholderTextColor="#94A3B8"
            value={title}
            onChangeText={setTitle}
          />

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.smallLabel}>대회 날짜</Text>
              <TextInput
                style={styles.input}
                placeholder="예: 2027-03-15"
                placeholderTextColor="#94A3B8"
                value={date}
                onChangeText={setDate}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.smallLabel}>대회 장소</Text>
              <TextInput
                style={styles.input}
                placeholder="예: 부여군 군민체육센터"
                placeholderTextColor="#94A3B8"
                value={venue}
                onChangeText={setVenue}
              />
            </View>
          </View>

          <Text style={styles.smallLabel}>상세 주소 (선택)</Text>
          <TextInput
            style={styles.input}
            placeholder="예: 충남 부여군 부여읍 ..."
            placeholderTextColor="#94A3B8"
            value={address}
            onChangeText={setAddress}
          />

          <Text style={styles.smallLabel}>참가 자격 (선택)</Text>
          <TextInput
            style={styles.input}
            placeholder="예: 관내 동호인 누구나 / 지역 오픈 참가 가능"
            placeholderTextColor="#94A3B8"
            value={eligibility}
            onChangeText={setEligibility}
          />

          <Text style={styles.smallLabel}>참가비 (선택)</Text>
          <TextInput
            style={styles.input}
            placeholder="예: 개인전 10,000원 / 단체전 팀당 30,000원 (무료 시 비움)"
            placeholderTextColor="#94A3B8"
            value={entryFee}
            onChangeText={setEntryFee}
          />

          <Text style={styles.smallLabel}>참가 신청 기간 안내 (선택)</Text>
          <TextInput
            style={styles.input}
            placeholder="예: 2027-03-01 ~ 2027-03-12 18:00"
            placeholderTextColor="#94A3B8"
            value={regPeriod}
            onChangeText={setRegPeriod}
          />

          <View style={styles.softBox}>
            <Text style={styles.softBoxTitle}>⏰ 자동 마감 일시 설정 (선택 · 미입력 시 수동 마감)</Text>
            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Text style={styles.tinyLabel}>참가신청 마감 (YYYY-MM-DD HH:MM)</Text>
                <TextInput
                  style={[styles.input, { marginBottom: 4 }]}
                  placeholder="예: 2027-03-12 18:00"
                  placeholderTextColor="#94A3B8"
                  value={regDeadline}
                  onChangeText={setRegDeadline}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.tinyLabel}>조회·수정 마감 (YYYY-MM-DD HH:MM)</Text>
                <TextInput
                  style={[styles.input, { marginBottom: 4 }]}
                  placeholder="예: 2027-03-13 23:59"
                  placeholderTextColor="#94A3B8"
                  value={editDeadline}
                  onChangeText={setEditDeadline}
                />
              </View>
            </View>
          </View>
        </View>
      )}

      {/* ==================== STEP 2: 종목 형태 선택 ==================== */}
      {activeStep.id === 'event' && (
        <View style={styles.card}>
          <Text style={styles.qTitle}>🏓 어떤 종목으로 대회를 진행하시겠습니까?</Text>
          <Text style={styles.qSub}>
            대회 규모에 맞는 형태를 선택해 주세요.
          </Text>

          <View style={styles.flexGuideBanner}>
            <Text style={styles.flexGuideTxt}>
              💡 안내: 개설 후에도 실제 신청 인원에 따라 [1단계 경기 구조화]에서 부서를 축소(병합)·확대(추가)하거나 종목을 자유롭게 변경할 수 있습니다.
            </Text>
          </View>

          {[
            {
              id: 'quick_individual',
              emoji: '⚡',
              badge: '소규모 · 금요/월례 리그 추천',
              title: '약식 개인전',
              desc: '1개의 통합 개인전 부서로 빠르게 시작합니다. 개설 직후 바로 조 편성으로 이어집니다.',
            },
            {
              id: 'quick_team',
              emoji: '🤝',
              badge: '동호회 팀 대항전 추천',
              title: '약식 단체전',
              desc: '1개의 통합 단체전 부서(2~4인 팀 · 팀원 미입력 신청 지원)로 간편하게 운영합니다.',
            },
            {
              id: 'open_multi',
              emoji: '🏆',
              badge: '개인전 + 단체전 동시 진행',
              title: '개인전 · 단체전 동시 진행 (정식 오픈대회)',
              desc: '부수별 다중 개인전 부서와 단체전 부서를 동시에 운영합니다. (세부 부서 자유 편집 가능)',
            },
          ].map((opt) => {
            const active = preset === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                activeOpacity={0.85}
                style={[styles.choiceCard, active && styles.choiceCardActive]}
                onPress={() => handleSelectPreset(opt.id)}
              >
                <View style={[styles.choiceIconBox, active && { backgroundColor: '#DBEAFE' }]}>
                  <Text style={{ fontSize: 24 }}>{opt.emoji}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <View style={[styles.choicePill, active && { backgroundColor: '#1D4ED8' }]}>
                    <Text style={[styles.choicePillTxt, active && { color: '#FFFFFF' }]}>
                      {opt.badge}
                    </Text>
                  </View>
                  <Text style={[styles.choiceTitle, active && { color: '#1E3A8A' }]}>{opt.title}</Text>
                  <Text style={styles.choiceDesc}>{opt.desc}</Text>
                </View>
                <Text style={[styles.choiceRadio, active && { color: '#1D4ED8' }]}>
                  {active ? '●' : '○'}
                </Text>
              </TouchableOpacity>
            );
          })}

          {/* 성별 운영 방식 선택 */}
          <Text style={[styles.smallLabel, { marginTop: 10 }]}>성별 부서 구분 방식</Text>
          <View style={styles.chipRow}>
            <TouchableOpacity
              style={[styles.chip, genderMode === GENDER_MODES.MIXED && styles.chipActive]}
              onPress={() => handleGenderModeChange(GENDER_MODES.MIXED)}
            >
              <Text style={[styles.chipText, genderMode === GENDER_MODES.MIXED && styles.chipTextActive]}>
                남녀 통합 (기본)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.chip, genderMode === GENDER_MODES.SEPARATED && styles.chipActive]}
              onPress={() => handleGenderModeChange(GENDER_MODES.SEPARATED)}
            >
              <Text style={[styles.chipText, genderMode === GENDER_MODES.SEPARATED && styles.chipTextActive]}>
                남자부 / 여자부 분리
              </Text>
            </TouchableOpacity>
          </View>

          {/* 세부 부서 직접 편집 (선택 접이식) */}
          <TouchableOpacity
            style={styles.accordionBtn}
            onPress={() => setShowAdvancedDivs((v) => !v)}
          >
            <Text style={styles.accordionBtnTxt}>
              ⚙️ 세부 부서 목록 확인 · 추가 · 수정 (개인 {enableIndividual ? individualDivisions.length : 0} · 단체 {enableTeam ? teamDivisions.length : 0})
            </Text>
            <Text style={styles.accordionToggleTxt}>{showAdvancedDivs ? '접기 ▲' : '펼치기 ▼'}</Text>
          </TouchableOpacity>

          {showAdvancedDivs && (
            <View style={{ marginTop: 8 }}>
              {enableIndividual && (
                <View style={{ marginBottom: 10 }}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.subSecTitle}>개인전 부서 ({individualDivisions.length}개)</Text>
                    <TouchableOpacity style={styles.addBtn} onPress={addIndividualDivision}>
                      <Text style={styles.addBtnText}>+ 개인부 추가</Text>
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
                        {individualDivisions.length > 1 && (
                          <TouchableOpacity
                            onPress={() => setIndividualDivisions((prev) => prev.filter((d) => d.id !== div.id))}
                          >
                            <Text style={styles.deleteText}>삭제</Text>
                          </TouchableOpacity>
                        )}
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
                          label="허용 최고"
                          value={div.minGrade}
                          onChange={(v) => updateDiv(setIndividualDivisions, div.id, { minGrade: Math.min(v, div.maxGrade) })}
                        />
                        <GradeStepper
                          label="허용 최저"
                          value={div.maxGrade}
                          onChange={(v) => updateDiv(setIndividualDivisions, div.id, { maxGrade: Math.max(v, div.minGrade) })}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {enableTeam && (
                <View>
                  <View style={styles.rowBetween}>
                    <Text style={styles.subSecTitle}>단체전 부서 ({teamDivisions.length}개)</Text>
                    <TouchableOpacity style={styles.addBtn} onPress={addTeamDivision}>
                      <Text style={styles.addBtnText}>+ 단체부 추가</Text>
                    </TouchableOpacity>
                  </View>
                  {teamDivisions.map((div) => (
                    <View key={div.id} style={styles.subCard}>
                      <View style={styles.rowBetween}>
                        <TextInput
                          style={[styles.input, { flex: 1, marginBottom: 6 }]}
                          value={div.name}
                          onChangeText={(v) => updateDiv(setTeamDivisions, div.id, { name: v })}
                        />
                        {teamDivisions.length > 1 && (
                          <TouchableOpacity
                            onPress={() => setTeamDivisions((prev) => prev.filter((d) => d.id !== div.id))}
                          >
                            <Text style={styles.deleteText}>삭제</Text>
                          </TouchableOpacity>
                        )}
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
                          onChange={(v) => updateDiv(setTeamDivisions, div.id, { minGrade: Math.min(v, div.maxGrade) })}
                        />
                        <GradeStepper
                          label="허용 최저"
                          value={div.maxGrade}
                          onChange={(v) => updateDiv(setTeamDivisions, div.id, { maxGrade: Math.max(v, div.minGrade) })}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}
        </View>
      )}

      {/* ==================== STEP 3: 풀리그 vs 조별리그+토너먼트 & 조 편성 기준 ==================== */}
      {activeStep.id === 'stage' && (
        <View style={styles.card}>
          <Text style={styles.qTitle}>📋 경기를 어떤 방식으로 진행하시겠습니까?</Text>
          <Text style={styles.qSub}>
            인원이 적으면 단일 풀리그전을, 조별로 예선을 치른 뒤 결승을 가리려면 조별 리그+토너먼트를 선택하세요.
          </Text>

          {[
            {
              id: 'league_knockout',
              emoji: '🏟️',
              badge: '가장 많이 사용 · 추천',
              title: '조별 예선 리그 후 본선 토너먼트',
              desc: '예선 조별 풀리그를 치른 뒤, 상위권(또는 상·하위부)이 본선 토너먼트로 우승을 가립니다.',
            },
            {
              id: 'full_league',
              emoji: '🔄',
              badge: '소수 인원 · 전원 맞대결',
              title: '단일 풀리그전 (토너먼트 없음)',
              desc: '참가자(팀) 전원이 1개 조에서 서로 한 번씩 겨뤄 최종 순위를 결정합니다.',
            },
            {
              id: 'knockout_only',
              emoji: '🏆',
              badge: '단판 승부 · 빠른 진행',
              title: '바로 본선 토너먼트전',
              desc: '예선 리그 없이 바로 토너먼트 대진표로 경기를 진행합니다.',
            },
          ].map((opt) => {
            const active = stageMode === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                activeOpacity={0.85}
                style={[styles.choiceCard, active && styles.choiceCardActive]}
                onPress={() => setStageMode(opt.id)}
              >
                <View style={[styles.choiceIconBox, active && { backgroundColor: '#DBEAFE' }]}>
                  <Text style={{ fontSize: 22 }}>{opt.emoji}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <View style={[styles.choicePill, active && { backgroundColor: '#1D4ED8' }]}>
                    <Text style={[styles.choicePillTxt, active && { color: '#FFFFFF' }]}>{opt.badge}</Text>
                  </View>
                  <Text style={[styles.choiceTitle, active && { color: '#1E3A8A' }]}>{opt.title}</Text>
                  <Text style={styles.choiceDesc}>{opt.desc}</Text>
                </View>
                <Text style={[styles.choiceRadio, active && { color: '#1D4ED8' }]}>
                  {active ? '●' : '○'}
                </Text>
              </TouchableOpacity>
            );
          })}

          {stageMode === 'league_knockout' && (
            <View style={[styles.softBox, { marginTop: 10 }]}>
              <Text style={styles.softBoxTitle}>
                🧩 예선 리그 조 편성 기준을 선택해 주세요 ({enableTeam && !enableIndividual ? '팀' : '명/팀'} 기준)
              </Text>
              <View style={styles.chipRow}>
                <TouchableOpacity
                  style={[styles.chip, leaguePlanMode === 'byGroupSize' && styles.chipActive]}
                  onPress={() => setLeaguePlanMode('byGroupSize')}
                >
                  <Text style={[styles.chipText, leaguePlanMode === 'byGroupSize' && styles.chipTextActive]}>
                    조별 인원(팀) 수로 설정
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.chip, leaguePlanMode === 'byGroupCount' && styles.chipActive]}
                  onPress={() => setLeaguePlanMode('byGroupCount')}
                >
                  <Text style={[styles.chipText, leaguePlanMode === 'byGroupCount' && styles.chipTextActive]}>
                    총 조 개수로 설정
                  </Text>
                </TouchableOpacity>
              </View>

              {leaguePlanMode === 'byGroupSize' ? (
                <View style={{ marginTop: 6 }}>
                  <Text style={styles.tinyLabel}>1개 조에 몇 {enableTeam && !enableIndividual ? '팀' : '명(팀)'}씩 배정할까요?</Text>
                  <View style={[styles.chipRow, { flexWrap: 'wrap' }]}>
                    {[3, 4, 5, 6].map((sz) => (
                      <TouchableOpacity
                        key={`gsz-${sz}`}
                        style={[styles.smallChip, targetGroupSize === sz && styles.chipActive]}
                        onPress={() => setTargetGroupSize(sz)}
                      >
                        <Text style={[styles.smallChipText, targetGroupSize === sz && styles.chipTextActive]}>
                          조당 {sz}{enableTeam && !enableIndividual ? '팀' : '명(팀)'}{sz === 4 ? ' (추천)' : ''}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              ) : (
                <View style={{ marginTop: 6 }}>
                  <Text style={styles.tinyLabel}>총 몇 개 조로 운영할까요?</Text>
                  <View style={[styles.chipRow, { flexWrap: 'wrap' }]}>
                    {[2, 3, 4, 6, 8, 12].map((cnt) => (
                      <TouchableOpacity
                        key={`gcnt-${cnt}`}
                        style={[styles.smallChip, targetGroupCount === cnt && styles.chipActive]}
                        onPress={() => setTargetGroupCount(cnt)}
                      >
                        <Text style={[styles.smallChipText, targetGroupCount === cnt && styles.chipTextActive]}>
                          총 {cnt}개 조
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              <Text style={styles.helperHint}>
                ※ 실제 참가 신청 마감 후 [2단계 선수·팀 매칭]에서 참가 인원에 맞춰 조 수·인원을 언제든 조정할 수 있습니다.
              </Text>
            </View>
          )}
        </View>
      )}

      {/* ==================== STEP 4: 본선 토너먼트 설정 ==================== */}
      {activeStep.id === 'knockout' && (
        <View style={styles.card}>
          <Text style={styles.qTitle}>🏆 본선 토너먼트를 어떻게 운영하시겠습니까?</Text>
          <Text style={styles.qSub}>
            통합 진행 또는 상·하위부 분리 여부와 예선 조별 진출 순위를 선택해 주세요.
          </Text>

          <Text style={styles.smallLabel}>① 본선 토너먼트 부서 분할 방식</Text>
          {[
            {
              id: 'unified',
              emoji: '🏆',
              title: '통합 진행 (1개 본선 대진표)',
              desc: '각 조 상위 진출자(팀)만 모여 1개의 본선 토너먼트로 우승을 가립니다.',
            },
            {
              id: 'upper_lower',
              emoji: '🥇🥈',
              title: '상위부 · 하위부 분리 진행',
              desc: '상위권은 상위부, 하위권은 하위부 토너먼트로 나뉘어 모든 참가자가 본선을 즐길 수 있습니다.',
            },
            {
              id: 'upper_mid_lower',
              emoji: '🥇🥈🥉',
              title: '상위부 · 중위부 · 하위부 3부 분리',
              desc: '예선 성적에 따라 상·중·하위부 3개 본선 토너먼트를 각각 운영합니다.',
            },
          ].map((opt) => {
            const active = koSplitMode === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                activeOpacity={0.85}
                style={[styles.choiceCard, active && styles.choiceCardActive]}
                onPress={() => setKoSplitMode(opt.id)}
              >
                <View style={[styles.choiceIconBox, active && { backgroundColor: '#DBEAFE' }]}>
                  <Text style={{ fontSize: 20 }}>{opt.emoji}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.choiceTitle, active && { color: '#1E3A8A' }]}>{opt.title}</Text>
                  <Text style={styles.choiceDesc}>{opt.desc}</Text>
                </View>
                <Text style={[styles.choiceRadio, active && { color: '#1D4ED8' }]}>
                  {active ? '●' : '○'}
                </Text>
              </TouchableOpacity>
            );
          })}

          <View style={[styles.softBox, { marginTop: 10 }]}>
            <Text style={styles.softBoxTitle}>
              ② 예선 리그 각 조 상위 몇 위까지 본선({koSplitMode === 'unified' ? '통합부' : '상위부'})에 진출할까요?
            </Text>
            <View style={[styles.chipRow, { flexWrap: 'wrap' }]}>
              {[
                { v: 1, l: '상위 1위만' },
                { v: 2, l: '상위 2위까지 (추천)' },
                { v: 3, l: '상위 3위까지' },
                { v: 4, l: '상위 4위까지' },
              ].map((opt) => (
                <TouchableOpacity
                  key={`adv-${opt.v}`}
                  style={[styles.smallChip, koAdvanceRank === opt.v && styles.chipActive]}
                  onPress={() => setKoAdvanceRank(opt.v)}
                >
                  <Text style={[styles.smallChipText, koAdvanceRank === opt.v && styles.chipTextActive]}>
                    {opt.l}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.previewRuleBox}>
              <Text style={styles.previewRuleTxt}>
                📌 본선 구성 미리보기:{' '}
                {buildWizardKnockoutPresets()
                  .map((p) => `${p.name}(각 조 ${p.rankStart}~${p.rankEnd}위)`)
                  .join('  /  ')}
              </Text>
            </View>
          </View>
        </View>
      )}

      {/* ==================== STEP 5: 단체전 세부 구성 ==================== */}
      {activeStep.id === 'team' && activeTeamDiv && (
        <View style={styles.card}>
          <Text style={styles.qTitle}>🤝 단체전 팀 인원 · 경기 형태 · 점수 방식을 선택해 주세요</Text>
          <Text style={styles.qSub}>
            팀당 인원, 몇 단·몇 복 순서, 승패제/승점제(단·복 배점)를 원하는 대로 구성할 수 있습니다.
          </Text>

          {teamDivisions.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {teamDivisions.map((d, idx) => (
                  <TouchableOpacity
                    key={d.id}
                    style={[styles.smallChip, activeTeamDivIdx === idx && styles.chipActive]}
                    onPress={() => setActiveTeamDivIdx(idx)}
                  >
                    <Text style={[styles.smallChipText, activeTeamDivIdx === idx && styles.chipTextActive]}>
                      {d.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          )}

          {/* ① 팀당 인원 */}
          <Text style={styles.smallLabel}>① 몇 명이 한 팀으로 출전하나요?</Text>
          <View style={[styles.chipRow, { flexWrap: 'wrap', marginBottom: 6 }]}>
            {[
              { min: 2, max: 2, l: '2인 1팀' },
              { min: 2, max: 4, l: '2~4명 (추천)' },
              { min: 3, max: 4, l: '3~4명' },
              { min: 3, max: 5, l: '3~5명' },
            ].map((p) => {
              const cfg = activeTeamDiv.teamConfig;
              const on = (cfg.minPlayers || 2) === p.min && (cfg.maxPlayers || 4) === p.max;
              return (
                <TouchableOpacity
                  key={`tsz-${p.min}-${p.max}`}
                  style={[styles.smallChip, on && styles.chipActive]}
                  onPress={() =>
                    updateTeamConfig(activeTeamDiv.id, {
                      minPlayers: p.min,
                      maxPlayers: p.max,
                      explicitMinPlayers: true,
                    })
                  }
                >
                  <Text style={[styles.smallChipText, on && styles.chipTextActive]}>{p.l}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={[styles.rangeRow, { marginBottom: 8 }]}>
            <View style={styles.stepperRow}>
              <Text style={styles.smallLabel}>최소 인원</Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => {
                    const nextMin = Math.max(2, (activeTeamDiv.teamConfig.minPlayers || 2) - 1);
                    updateTeamConfig(activeTeamDiv.id, {
                      minPlayers: nextMin,
                      maxPlayers: Math.max(nextMin, activeTeamDiv.teamConfig.maxPlayers || 4),
                      explicitMinPlayers: true,
                    });
                  }}
                >
                  <Text style={styles.stepBtnText}>-</Text>
                </TouchableOpacity>
                <Text style={styles.gradeBadge}>{activeTeamDiv.teamConfig.minPlayers || 2}명</Text>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => {
                    const nextMin = Math.min(6, (activeTeamDiv.teamConfig.minPlayers || 2) + 1);
                    updateTeamConfig(activeTeamDiv.id, {
                      minPlayers: nextMin,
                      maxPlayers: Math.max(nextMin, activeTeamDiv.teamConfig.maxPlayers || 4),
                      explicitMinPlayers: true,
                    });
                  }}
                >
                  <Text style={styles.stepBtnText}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
            <View style={styles.stepperRow}>
              <Text style={styles.smallLabel}>최대 인원</Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => {
                    const minP = activeTeamDiv.teamConfig.minPlayers || 2;
                    const nextMax = Math.max(minP, (activeTeamDiv.teamConfig.maxPlayers || 4) - 1);
                    updateTeamConfig(activeTeamDiv.id, { maxPlayers: nextMax });
                  }}
                >
                  <Text style={styles.stepBtnText}>-</Text>
                </TouchableOpacity>
                <Text style={styles.gradeBadge}>{activeTeamDiv.teamConfig.maxPlayers || 4}명</Text>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => {
                    const nextMax = Math.min(8, (activeTeamDiv.teamConfig.maxPlayers || 4) + 1);
                    updateTeamConfig(activeTeamDiv.id, { maxPlayers: nextMax });
                  }}
                >
                  <Text style={styles.stepBtnText}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          <View style={[styles.rowBetween, { marginBottom: 10 }]}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.smallLabel}>👤 팀명·팀원 없이 본인만 신청 허용</Text>
              <Text style={{ fontSize: 11, color: '#64748B' }}>
                ON 시 혼자 신청하고 추후 운영자가 자동·수동 팀편성 가능
              </Text>
            </View>
            <Switch
              value={activeTeamDiv.teamConfig.allowSoloRegistration !== false}
              onValueChange={(v) => updateTeamConfig(activeTeamDiv.id, { allowSoloRegistration: v })}
            />
          </View>

          {/* ② 경기 형태(몇단 몇복 · 순서) + 승패제/승점제(단/복 배점) */}
          <Text style={styles.smallLabel}>② 경기 형태 (단·복 구성/순서) 및 승패제·승점제 설정</Text>
          <TeamFormatBuilder
            teamConfig={activeTeamDiv.teamConfig}
            onChange={(patch) => updateTeamConfig(activeTeamDiv.id, patch)}
          />

          <View style={styles.rowBetween}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.smallLabel}>승부 확정 시 잔여 경기 자동 생략</Text>
              <Text style={{ fontSize: 11, color: '#64748B' }}>
                {activeTeamDiv.teamConfig.scoringMode === TEAM_SCORING_MODES.POINTS
                  ? '승점제는 전 경기 승점을 합산하므로 OFF(전 경기 진행)를 권장합니다.'
                  : '과반 선승 도달 시 남은 경기를 미진행 처리합니다.'}
              </Text>
            </View>
            <Switch
              value={activeTeamDiv.teamConfig.stopOnDecided}
              onValueChange={(v) => updateTeamConfig(activeTeamDiv.id, { stopOnDecided: v })}
            />
          </View>

          <View style={[styles.rowBetween, { marginTop: 8 }]}>
            <Text style={styles.smallLabel}>팀 부수 합산 제한 사용 (선택)</Text>
            <Switch
              value={Boolean(activeTeamDiv.teamConfig.gradeSumLimit?.enabled)}
              onValueChange={(v) => updateTeamSumLimit(activeTeamDiv.id, { enabled: v })}
            />
          </View>

          {activeTeamDiv.teamConfig.gradeSumLimit?.enabled && (
            <View style={styles.sumLimitBox}>
              <View style={styles.chipRow}>
                <TouchableOpacity
                  style={[styles.smallChip, activeTeamDiv.teamConfig.gradeSumLimit.calcMode === 'top3' && styles.chipActive]}
                  onPress={() => updateTeamSumLimit(activeTeamDiv.id, { calcMode: 'top3' })}
                >
                  <Text style={[styles.smallChipText, activeTeamDiv.teamConfig.gradeSumLimit.calcMode === 'top3' && styles.chipTextActive]}>
                    상위 3명 합산
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.smallChip, activeTeamDiv.teamConfig.gradeSumLimit.calcMode === 'all' && styles.chipActive]}
                  onPress={() => updateTeamSumLimit(activeTeamDiv.id, { calcMode: 'all' })}
                >
                  <Text style={[styles.smallChipText, activeTeamDiv.teamConfig.gradeSumLimit.calcMode === 'all' && styles.chipTextActive]}>
                    등록 전원 합산
                  </Text>
                </TouchableOpacity>
              </View>
              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.tinyLabel}>최소 합산 (이상)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    placeholder="예: 15"
                    value={String(activeTeamDiv.teamConfig.gradeSumLimit.minSum ?? '')}
                    onChangeText={(v) => updateTeamSumLimit(activeTeamDiv.id, { minSum: v })}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.tinyLabel}>최대 합산 (선택)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    placeholder="제한 없음"
                    value={String(activeTeamDiv.teamConfig.gradeSumLimit.maxSum ?? '')}
                    onChangeText={(v) => updateTeamSumLimit(activeTeamDiv.id, { maxSum: v })}
                  />
                </View>
              </View>
            </View>
          )}
        </View>
      )}

      {/* ==================== STEP 6: 기타 운영 옵션 ==================== */}
      {activeStep.id === 'options' && (
        <View style={styles.card}>
          <Text style={styles.qTitle}>⚙️ 대회 운영 옵션을 선택해 주세요</Text>
          <Text style={styles.qSub}>
            탁구대 배치, 선수 셀프 점수 입력, 새 대회 알림 발송 여부를 객관식으로 선택합니다.
          </Text>

          {/* ① 탁구대 배치 */}
          <Text style={styles.smallLabel}>① 탁구대 배치 (구장 테이블 현황판 · 음성 호출)</Text>
          <View style={styles.chipRow}>
            <TouchableOpacity
              style={[styles.chip, !enableTableBoard && styles.chipActive]}
              onPress={() => setEnableTableBoard(false)}
            >
              <Text style={[styles.chipText, !enableTableBoard && styles.chipTextActive]}>
                사용 안 함 (기본)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.chip, enableTableBoard && styles.chipActive]}
              onPress={() => setEnableTableBoard(true)}
            >
              <Text style={[styles.chipText, enableTableBoard && styles.chipTextActive]}>
                📋 탁구대 배치 사용
              </Text>
            </TouchableOpacity>
          </View>

          {enableTableBoard && (
            <View style={[styles.softBox, { marginBottom: 12 }]}>
              <Text style={styles.tinyLabel}>구장 수</Text>
              <View style={styles.chipRow}>
                <TouchableOpacity
                  style={[styles.smallChip, !tbHasSecondFloor && styles.chipActive]}
                  onPress={() => setTbHasSecondFloor(false)}
                >
                  <Text style={[styles.smallChipText, !tbHasSecondFloor && styles.chipTextActive]}>단일 구장</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.smallChip, tbHasSecondFloor && styles.chipActive]}
                  onPress={() => setTbHasSecondFloor(true)}
                >
                  <Text style={[styles.smallChipText, tbHasSecondFloor && styles.chipTextActive]}>2개 구장 (보조구장 포함)</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.tinyLabel}>첫 번째 구장 이름</Text>
              <TextInput
                style={styles.input}
                placeholder="예: 주경기장, 1층 체육관"
                value={tbFloor1Name}
                onChangeText={setTbFloor1Name}
              />
              <View style={styles.rangeRow}>
                <View style={styles.stepperRow}>
                  <Text style={styles.tinyLabel}>가로(열)</Text>
                  <View style={styles.stepperControls}>
                    <TouchableOpacity style={styles.stepBtn} onPress={() => setTbFloor1Cols((v) => Math.max(1, v - 1))}>
                      <Text style={styles.stepBtnText}>-</Text>
                    </TouchableOpacity>
                    <Text style={styles.gradeBadge}>{tbFloor1Cols}열</Text>
                    <TouchableOpacity style={styles.stepBtn} onPress={() => setTbFloor1Cols((v) => Math.min(10, v + 1))}>
                      <Text style={styles.stepBtnText}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>
                <View style={styles.stepperRow}>
                  <Text style={styles.tinyLabel}>세로(행)</Text>
                  <View style={styles.stepperControls}>
                    <TouchableOpacity style={styles.stepBtn} onPress={() => setTbFloor1Rows((v) => Math.max(1, v - 1))}>
                      <Text style={styles.stepBtnText}>-</Text>
                    </TouchableOpacity>
                    <Text style={styles.gradeBadge}>{tbFloor1Rows}행</Text>
                    <TouchableOpacity style={styles.stepBtn} onPress={() => setTbFloor1Rows((v) => Math.min(10, v + 1))}>
                      <Text style={styles.stepBtnText}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
              <Text style={{ fontSize: 11.5, color: '#1D4ED8', fontWeight: '700', marginTop: 4 }}>
                {tbFloor1Name.trim() || '주경기장'} 탁구대: {tbFloor1Cols * tbFloor1Rows}대
              </Text>

              {tbHasSecondFloor && (
                <View style={{ marginTop: 8 }}>
                  <Text style={styles.tinyLabel}>두 번째 구장 이름</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="예: 보조구장, 2층 체육관"
                    value={tbFloor2Name}
                    onChangeText={setTbFloor2Name}
                  />
                  <View style={styles.rangeRow}>
                    <View style={styles.stepperRow}>
                      <Text style={styles.tinyLabel}>가로(열)</Text>
                      <View style={styles.stepperControls}>
                        <TouchableOpacity style={styles.stepBtn} onPress={() => setTbFloor2Cols((v) => Math.max(1, v - 1))}>
                          <Text style={styles.stepBtnText}>-</Text>
                        </TouchableOpacity>
                        <Text style={styles.gradeBadge}>{tbFloor2Cols}열</Text>
                        <TouchableOpacity style={styles.stepBtn} onPress={() => setTbFloor2Cols((v) => Math.min(10, v + 1))}>
                          <Text style={styles.stepBtnText}>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                    <View style={styles.stepperRow}>
                      <Text style={styles.tinyLabel}>세로(행)</Text>
                      <View style={styles.stepperControls}>
                        <TouchableOpacity style={styles.stepBtn} onPress={() => setTbFloor2Rows((v) => Math.max(1, v - 1))}>
                          <Text style={styles.stepBtnText}>-</Text>
                        </TouchableOpacity>
                        <Text style={styles.gradeBadge}>{tbFloor2Rows}행</Text>
                        <TouchableOpacity style={styles.stepBtn} onPress={() => setTbFloor2Rows((v) => Math.min(10, v + 1))}>
                          <Text style={styles.stepBtnText}>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                  <Text style={{ fontSize: 11.5, color: '#7C3AED', fontWeight: '700', marginTop: 4 }}>
                    전체 탁구대 합계: {tbFloor1Cols * tbFloor1Rows + tbFloor2Cols * tbFloor2Rows}대
                  </Text>
                </View>
              )}

              <Text style={[styles.tinyLabel, { marginTop: 8 }]}>경기 종료 시 다음 경기 배정 방식</Text>
              <View style={[styles.chipRow, { flexWrap: 'wrap' }]}>
                {[
                  { id: AUTO_ASSIGN_MODES.FULL_AUTO, l: '완전자동 (추천)' },
                  { id: AUTO_ASSIGN_MODES.SEMI_AUTO, l: '반자동' },
                  { id: AUTO_ASSIGN_MODES.MANUAL, l: '수동 배정' },
                ].map((m) => (
                  <TouchableOpacity
                    key={m.id}
                    style={[styles.smallChip, tbAutoMode === m.id && styles.chipActive]}
                    onPress={() => setTbAutoMode(m.id)}
                  >
                    <Text style={[styles.smallChipText, tbAutoMode === m.id && styles.chipTextActive]}>{m.l}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {/* ② 참가선수 셀프 점수 입력 */}
          <Text style={[styles.smallLabel, { marginTop: 8 }]}>② 참가선수 직접 점수 입력 기능</Text>
          <View style={styles.chipRow}>
            <TouchableOpacity
              style={[styles.chip, allowSelfScoring && styles.chipActive]}
              onPress={() => setAllowSelfScoring(true)}
            >
              <Text style={[styles.chipText, allowSelfScoring && styles.chipTextActive]}>
                🎯 허용 (추천 · PIN 본인 입력)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.chip, !allowSelfScoring && styles.chipActive]}
              onPress={() => setAllowSelfScoring(false)}
            >
              <Text style={[styles.chipText, !allowSelfScoring && styles.chipTextActive]}>
                🔒 운영자·진행자만 입력
              </Text>
            </TouchableOpacity>
          </View>

          {allowSelfScoring && (
            <View style={{ marginBottom: 12 }}>
              <Text style={styles.tinyLabel}>최초 점수 입력 후 자동 잠금 시간 (수동 확정 잠금도 지원)</Text>
              <View style={[styles.chipRow, { flexWrap: 'wrap' }]}>
                {AUTO_LOCK_OPTIONS.map((opt) => (
                  <TouchableOpacity
                    key={opt.minutes}
                    style={[styles.smallChip, autoLockMinutes === opt.minutes && styles.chipActive]}
                    onPress={() => setAutoLockMinutes(opt.minutes)}
                  >
                    <Text style={[styles.smallChipText, autoLockMinutes === opt.minutes && styles.chipTextActive]}>
                      {opt.label}{opt.minutes === 5 ? ' (추천)' : ''}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {/* ③ 새 대회 알림 범위 */}
          <Text style={[styles.smallLabel, { marginTop: 8 }]}>③ 새 대회 개설 알림 및 초대장 공유 범위</Text>
          <View style={[styles.chipRow, { flexWrap: 'wrap' }]}>
            {[
              { id: NOTICE_SCOPES.ALL, l: '🌐 전체 지역 회원 알림' },
              { id: NOTICE_SCOPES.CLUBS, l: '🏢 지정 동호회만' },
              { id: NOTICE_SCOPES.NONE, l: '🔕 알림 안 보냄' },
            ].map((opt) => (
              <TouchableOpacity
                key={opt.id}
                style={[styles.smallChip, noticeScope === opt.id && styles.chipActive]}
                onPress={() => setNoticeScope(opt.id)}
              >
                <Text style={[styles.smallChipText, noticeScope === opt.id && styles.chipTextActive]}>{opt.l}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {noticeScope === NOTICE_SCOPES.CLUBS && (
            <View style={styles.softBox}>
              <Text style={styles.tinyLabel}>알림을 받을 동호회 선택 (복수 선택)</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {(globalClubs || [])
                  .filter((c) => c && c !== '기본클럽' && c !== '기본동호회')
                  .map((club) => {
                    const active = noticeTargetClubs.includes(club);
                    return (
                      <TouchableOpacity
                        key={`nc-${club}`}
                        style={[styles.smallChip, active && styles.chipActive]}
                        onPress={() =>
                          setNoticeTargetClubs((prev) =>
                            prev.includes(club) ? prev.filter((x) => x !== club) : [...prev, club]
                          )
                        }
                      >
                        <Text style={[styles.smallChipText, active && styles.chipTextActive]}>
                          {active ? `✓ ${club}` : club}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
              </View>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <TextInput
                  style={[styles.input, { flex: 1, marginBottom: 0 }]}
                  placeholder="목록에 없는 동호회명 직접 입력"
                  value={noticeClubInput}
                  onChangeText={setNoticeClubInput}
                />
                <TouchableOpacity
                  style={styles.addBtn}
                  onPress={() => {
                    const c = noticeClubInput.trim();
                    if (!c) return;
                    setNoticeTargetClubs((prev) => (prev.includes(c) ? prev : [...prev, c]));
                    setNoticeClubInput('');
                  }}
                >
                  <Text style={styles.addBtnText}>+ 추가</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {noticeScope !== NOTICE_SCOPES.NONE && (
            <View style={{ marginTop: 6 }}>
              <Text style={styles.tinyLabel}>초대장 · 알림 한 줄 공지 (선택)</Text>
              <TextInput
                style={styles.input}
                placeholder="예: 많은 참여 부탁드립니다! 선착순 접수 마감"
                placeholderTextColor="#94A3B8"
                value={noticeMessage}
                onChangeText={setNoticeMessage}
              />
            </View>
          )}
        </View>
      )}

      {/* ==================== STEP 6-B: 대회 진행 시간표 구성 (선택 · 개설 후 수정 가능) ==================== */}
      {activeStep.id === 'schedule' && (
        <View style={styles.card}>
          <Text style={styles.qTitle}>🗓️ 대회 진행 시간표를 지금 구성하시겠습니까?</Text>
          <Text style={styles.qSub}>
            시작 시각, 경기 순서, 소요시간, 토너먼트 진행 강수, 점심시간 방식을 미리 설정하면 대회현황(메인)에 시간표가 바로 표시됩니다. (개설 후에도 언제든 수정·삭제 가능)
          </Text>

          <TouchableOpacity
            activeOpacity={0.85}
            style={[styles.choiceCard, scheduleEnabled && styles.choiceCardActive]}
            onPress={handleEnableScheduleNow}
          >
            <View style={[styles.choiceIconBox, scheduleEnabled && { backgroundColor: '#DBEAFE' }]}>
              <Text style={{ fontSize: 22 }}>🗓️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <View style={[styles.choicePill, scheduleEnabled && { backgroundColor: '#1D4ED8' }]}>
                <Text style={[styles.choicePillTxt, scheduleEnabled && { color: '#FFFFFF' }]}>
                  추천 · 참가자 안내 강화
                </Text>
              </View>
              <Text style={[styles.choiceTitle, scheduleEnabled && { color: '#1E3A8A' }]}>
                지금 대회 진행 시간표 구성하기
              </Text>
              <Text style={styles.choiceDesc}>
                선택하신 종목·경기방식에 맞춰 기본 시간표를 자동 생성하고, 시작 시각·토너먼트 강수·점심시간을 자유롭게 편집합니다.
              </Text>
            </View>
            <Text style={[styles.choiceRadio, scheduleEnabled && { color: '#1D4ED8' }]}>
              {scheduleEnabled ? '●' : '○'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.85}
            style={[styles.choiceCard, !scheduleEnabled && styles.choiceCardActive]}
            onPress={() => setScheduleEnabled(false)}
          >
            <View style={[styles.choiceIconBox, !scheduleEnabled && { backgroundColor: '#DBEAFE' }]}>
              <Text style={{ fontSize: 22 }}>⏭️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.choiceTitle, !scheduleEnabled && { color: '#1E3A8A' }]}>
                나중에 대회현황(메인)에서 작성하기
              </Text>
              <Text style={styles.choiceDesc}>
                시간표 없이 먼저 대회를 개설합니다. 개설 후 [메인 → 🗓️ 시간표 만들기]에서 언제든 추가·수정할 수 있습니다.
              </Text>
            </View>
            <Text style={[styles.choiceRadio, !scheduleEnabled && { color: '#1D4ED8' }]}>
              {!scheduleEnabled ? '●' : '○'}
            </Text>
          </TouchableOpacity>

          {scheduleEnabled && schedulePreviewTimeline && (
            <View style={[styles.softBox, { marginTop: 10, borderColor: '#93C5FD', backgroundColor: '#FFFFFF' }]}>
              <View style={[styles.rowBetween, { marginBottom: 8 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '900', color: '#1E3A8A' }}>
                    📋 구성된 진행 시간표 ({schedulePreviewTimeline.startTime} ~ {schedulePreviewTimeline.endTime})
                  </Text>
                  <Text style={{ fontSize: 11.5, color: '#2563EB', fontWeight: '700', marginTop: 2 }}>
                    총 약 {formatDurationKorean(schedulePreviewTimeline.totalDurationMin)}
                    {schedulePreviewTimeline.lunchSummaryText && schedulePreviewTimeline.lunchMode !== LUNCH_MODES.NONE
                      ? ` · ${schedulePreviewTimeline.lunchSummaryText}`
                      : ''}
                  </Text>
                </View>
                <TouchableOpacity
                  style={{
                    backgroundColor: '#2563EB',
                    paddingHorizontal: 11,
                    paddingVertical: 7,
                    borderRadius: 8,
                  }}
                  onPress={() => setScheduleModalVisible(true)}
                >
                  <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>✏️ 세부 수정</Text>
                </TouchableOpacity>
              </View>

              {schedulePreviewTimeline.rows.map((row) => (
                <View
                  key={row.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: 8,
                    paddingVertical: 6,
                    paddingHorizontal: row.isLunch ? 8 : 2,
                    borderBottomWidth: 1,
                    borderColor: '#F1F5F9',
                    backgroundColor: row.isLunch ? '#FFFBEB' : 'transparent',
                    borderRadius: row.isLunch ? 7 : 0,
                  }}
                >
                  <Text
                    style={{
                      width: 88,
                      fontSize: 12,
                      fontWeight: '800',
                      color: row.isLunch ? '#B45309' : '#1D4ED8',
                    }}
                  >
                    {row.startTime}~{row.endTime}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontWeight: '800',
                        color: row.isLunch ? '#92400E' : '#0F172A',
                      }}
                    >
                      {row.icon} {row.title} ({row.durationMin}분)
                    </Text>
                    {Boolean(row.subLabel || row.note) && (
                      <Text style={{ fontSize: 11, color: '#64748B', marginTop: 1 }}>
                        {[row.subLabel, row.note].filter(Boolean).join(' · ')}
                      </Text>
                    )}
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      {/* ==================== STEP 7: 기타 정보 입력 & 최종 확인 -> 개설 완료 ==================== */}
      {activeStep.id === 'extra' && (
        <>
          {/* 최종 설정 요약 카드 */}
          <View style={styles.summaryCard}>
            <Text style={styles.summaryCardTitle}>📋 개설 설정 최종 요약</Text>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryKey}>대회명</Text>
              <Text style={styles.summaryVal}>{title.trim() || '(미입력)'}</Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryKey}>일시 · 장소</Text>
              <Text style={styles.summaryVal}>
                {date.trim() || '일정 미정'} · {venue.trim() || defaultDetails.venue || '미정'}
              </Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryKey}>대회 종목</Text>
              <Text style={styles.summaryVal}>
                {[
                  enableIndividual ? `개인전(${individualDivisions.length}부)` : null,
                  enableTeam ? `단체전(${teamDivisions.length}부)` : null,
                ]
                  .filter(Boolean)
                  .join(' + ')}
              </Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryKey}>경기 방식</Text>
              <Text style={styles.summaryVal}>{autoMatchFormatSummary}</Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryKey}>운영 옵션</Text>
              <Text style={styles.summaryVal}>
                탁구대 배치 {enableTableBoard ? `ON (${tbFloor1Cols * tbFloor1Rows + (tbHasSecondFloor ? tbFloor2Cols * tbFloor2Rows : 0)}대)` : 'OFF'} · 셀프 점수입력 {allowSelfScoring ? `허용(${autoLockMinutes > 0 ? `${autoLockMinutes}분 잠금` : '자동잠금 끔'})` : '운영자 전용'}
              </Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryKey}>진행 시간표</Text>
              <Text style={styles.summaryVal}>
                {scheduleEnabled && schedulePreviewTimeline
                  ? `${schedulePreviewTimeline.startTime} ~ ${schedulePreviewTimeline.endTime} (${schedulePreviewTimeline.rows.length}개 일정)`
                  : '미설정 (개설 후 메인에서 작성 가능)'}
              </Text>
            </View>
            <Text style={styles.summaryReassure}>
              ✅ 개설 완료 후에도 [메인 → 정보 수정 / 시간표 수정] 및 [1단계 경기 구조화]에서 모든 설정을 축소·확대·변경할 수 있습니다.
            </Text>
          </View>

          {/* 기타 안내 정보 (모두 선택 입력) */}
          <View style={styles.card}>
            <Text style={styles.qTitle}>📄 기타 대회 안내 정보 (선택 입력)</Text>
            <Text style={styles.qSub}>
              입금 계좌, 연락처, 시상, 포스터 등 필요한 항목만 입력하고 바로 개설을 완료하세요.
            </Text>

            <Text style={styles.smallLabel}>입금 계좌번호</Text>
            <TextInput style={styles.input} placeholder="예: 농협 351-XXXX-XXXX-XX" value={bankAccount} onChangeText={setBankAccount} />

            <Text style={styles.smallLabel}>담당자 연락처</Text>
            <TextInput style={styles.input} placeholder="예: 경기이사 홍길동" value={contactInfo} onChangeText={setContactInfo} />

            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Text style={styles.smallLabel}>주최</Text>
                <TextInput style={styles.input} placeholder="예: 부여군탁구협회" value={host} onChangeText={setHost} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.smallLabel}>주관</Text>
                <TextInput style={styles.input} placeholder="예: 부여굿뜨래탁구동호회" value={organizer} onChangeText={setOrganizer} />
              </View>
            </View>

            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Text style={styles.smallLabel}>후원</Text>
                <TextInput style={styles.input} placeholder="예: 부여군" value={sponsor} onChangeText={setSponsor} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.smallLabel}>협찬</Text>
                <TextInput style={styles.input} placeholder="예: 지역 스포츠" value={supporter} onChangeText={setSupporter} />
              </View>
            </View>

            <Text style={styles.smallLabel}>대회 소개 · 요약</Text>
            <TextInput style={styles.textArea} multiline placeholder="대회 취지 및 환영 인사" value={summary} onChangeText={setSummary} />

            <Text style={styles.smallLabel}>시상 내역</Text>
            <TextInput style={styles.textArea} multiline placeholder="1·2·공동 3위 시상 안내" value={awards} onChangeText={setAwards} />

            <Text style={styles.smallLabel}>대회 요강 / 포스터 이미지</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
              <TouchableOpacity style={styles.posterBtn} onPress={handlePickPoster}>
                <Text style={styles.posterBtnTxt}>📎 포스터/요강 이미지 선택</Text>
              </TouchableOpacity>
              {Boolean(posterImage) && (
                <TouchableOpacity style={styles.posterDelBtn} onPress={() => setPosterImage('')}>
                  <Text style={styles.posterBtnTxt}>삭제</Text>
                </TouchableOpacity>
              )}
            </View>
            {Boolean(posterImage) && (
              <Image
                source={{ uri: posterImage }}
                style={{ width: '100%', height: 220, borderRadius: 8, marginBottom: 10, backgroundColor: '#F8FAFC' }}
                resizeMode="contain"
              />
            )}

            <Text style={styles.smallLabel}>📎 대회 요강 · 문서 링크 (구글 드라이브 등)</Text>
            <TextInput
              style={styles.input}
              placeholder="예: https://drive.google.com/file/d/.../view"
              autoCapitalize="none"
              value={guideLink}
              onChangeText={setGuideLink}
            />

            <Text style={styles.smallLabel}>추가 안내 메모 (주차·중식 등)</Text>
            <TextInput style={styles.textArea} multiline placeholder="주차·중식 안내 등" value={attachmentNote} onChangeText={setAttachmentNote} />
          </View>
        </>
      )}

      {/* 하단 이전 / 다음 / 개설 완료 네비게이션 */}
      <View style={styles.navFooter}>
        {currentStepIdx > 0 ? (
          <TouchableOpacity style={styles.prevBtn} onPress={handlePrevStep}>
            <Text style={styles.prevBtnTxt}>← 이전 단계</Text>
          </TouchableOpacity>
        ) : (
          onCancel && (
            <TouchableOpacity style={styles.prevBtn} onPress={onCancel}>
              <Text style={styles.prevBtnTxt}>취소</Text>
            </TouchableOpacity>
          )
        )}

        {isLastStep ? (
          <TouchableOpacity
            disabled={saving}
            style={[styles.submitBtn, { flex: 2.2 }, saving && { opacity: 0.65 }]}
            onPress={handleSaveTournament}
          >
            <Text style={styles.submitBtnText}>
              {saving ? '대회 개설 중...' : '🎉 대회 개설 완료하기'}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={[styles.submitBtn, { flex: 2.2 }]} onPress={handleNextStep}>
            <Text style={styles.submitBtnText}>
              다음 ({wizardSteps[currentStepIdx + 1]?.short}) →
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <TournamentScheduleModal
        visible={scheduleModalVisible}
        tournament={draftTournamentForSchedule}
        initialSchedule={tournamentSchedule}
        onClose={() => setScheduleModalVisible(false)}
        onSave={async (nextSchedule) => {
          if (!nextSchedule) {
            setScheduleEnabled(false);
            setTournamentSchedule(null);
          } else {
            setScheduleEnabled(true);
            setTournamentSchedule(nextSchedule);
          }
          return true;
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FA' },
  contentWrap: { width: '100%', maxWidth: 880, alignSelf: 'center', padding: 14, paddingBottom: 48 },
  topHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8 },
  heading: { fontSize: 20, fontWeight: '900', color: '#0F172A' },
  topSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  closeBtn: { paddingHorizontal: 12, paddingVertical: 7, backgroundColor: '#E2E8F0', borderRadius: 8 },
  closeBtnTxt: { fontWeight: '700', color: '#334155', fontSize: 13 },

  progressCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  progressTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  progressStepBadge: { fontSize: 12.5, fontWeight: '800', color: '#1D4ED8' },
  progressPctTxt: { fontSize: 12, fontWeight: '800', color: '#64748B' },
  progressTrack: { height: 7, backgroundColor: '#E2E8F0', borderRadius: 999, overflow: 'hidden' },
  progressFill: { height: 7, backgroundColor: '#2563EB', borderRadius: 999 },
  stepChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  stepChipActive: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  stepChipDone: { backgroundColor: '#DBEAFE', borderColor: '#93C5FD' },
  stepChipTxt: { fontSize: 11.5, fontWeight: '700', color: '#475569' },
  stepChipTxtActive: { color: '#FFFFFF', fontWeight: '800' },
  stepChipTxtDone: { color: '#1D4ED8', fontWeight: '800' },

  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 2,
  },
  subCard: { backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, marginTop: 8, borderWidth: 1, borderColor: '#E2E8F0' },
  qTitle: { fontSize: 17, fontWeight: '900', color: '#0F172A', marginBottom: 4 },
  qSub: { fontSize: 12.5, color: '#64748B', lineHeight: 18, marginBottom: 12 },

  flexGuideBanner: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  flexGuideTxt: { fontSize: 12, fontWeight: '700', color: '#065F46', lineHeight: 18 },

  choiceCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
  },
  choiceCardActive: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  choiceIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  choicePill: {
    alignSelf: 'flex-start',
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    marginBottom: 4,
  },
  choicePillTxt: { fontSize: 10.5, fontWeight: '800', color: '#475569' },
  choiceTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginBottom: 3 },
  choiceDesc: { fontSize: 12, color: '#475569', lineHeight: 17 },
  choiceRadio: { fontSize: 18, fontWeight: '900', color: '#94A3B8', marginTop: 4 },

  softBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    marginTop: 4,
  },
  softBoxTitle: { fontSize: 13, fontWeight: '800', color: '#1E293B', marginBottom: 6 },
  helperHint: { fontSize: 11.5, color: '#64748B', marginTop: 6, lineHeight: 17 },
  previewRuleBox: {
    marginTop: 8,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 8,
    padding: 9,
  },
  previewRuleTxt: { fontSize: 12, fontWeight: '800', color: '#1E3A8A', lineHeight: 18 },

  accordionBtn: {
    marginTop: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  accordionBtnTxt: { fontSize: 12.5, fontWeight: '700', color: '#334155', flex: 1 },
  accordionToggleTxt: { fontSize: 12, fontWeight: '800', color: '#2563EB' },

  summaryCard: {
    backgroundColor: '#F0FDFA',
    borderWidth: 1.5,
    borderColor: '#5EEAD4',
    borderRadius: 16,
    padding: 15,
    marginBottom: 14,
  },
  summaryCardTitle: { fontSize: 15.5, fontWeight: '900', color: '#0F766E', marginBottom: 10 },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderColor: '#CCFBF1',
    gap: 10,
  },
  summaryKey: { fontSize: 12, fontWeight: '700', color: '#475569', width: 78 },
  summaryVal: { fontSize: 12.5, fontWeight: '800', color: '#0F172A', flex: 1, textAlign: 'right' },
  summaryReassure: { fontSize: 11.5, fontWeight: '700', color: '#115E59', marginTop: 10, lineHeight: 17 },

  subSecTitle: { fontSize: 13.5, fontWeight: '700', color: '#1E3A8A' },
  smallLabel: { fontSize: 12.5, color: '#334155', fontWeight: '700', marginVertical: 4 },
  tinyLabel: { fontSize: 11.5, color: '#475569', fontWeight: '600', marginBottom: 4 },
  twoCol: { flexDirection: 'row', gap: 10 },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginBottom: 8,
    fontSize: 14,
  },
  textArea: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginBottom: 8,
    fontSize: 13.5,
    minHeight: 64,
    textAlignVertical: 'top',
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 4 },
  chipRow: { flexDirection: 'row', gap: 6, marginVertical: 6 },
  chip: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#CBD5E0',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  smallChip: {
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E0',
    backgroundColor: '#FFFFFF',
    marginBottom: 4,
  },
  chipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  chipText: { fontSize: 12.5, color: '#4A5568', fontWeight: '700' },
  smallChipText: { fontSize: 12, color: '#4A5568', fontWeight: '600' },
  chipTextActive: { color: '#FFFFFF', fontWeight: '800' },
  rangeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  stepperRow: { flex: 1, marginRight: 6 },
  stepperControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: { width: 30, height: 30, borderRadius: 6, backgroundColor: '#E2E8F0', justifyContent: 'center', alignItems: 'center' },
  stepBtnText: { fontSize: 16, fontWeight: '700', color: '#1A202C' },
  gradeBadge: { minWidth: 52, textAlign: 'center', fontWeight: '700', color: '#1E40AF' },
  addBtn: { backgroundColor: '#EFF6FF', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, justifyContent: 'center' },
  addBtnText: { color: '#2563EB', fontWeight: '700', fontSize: 12 },
  deleteText: { color: '#DC2626', fontWeight: '700', marginLeft: 10, fontSize: 12 },
  sumLimitBox: { backgroundColor: '#EDF2F7', padding: 10, borderRadius: 8, marginTop: 6 },
  posterBtn: { flex: 1, backgroundColor: '#059669', paddingVertical: 10, borderRadius: 8, alignItems: 'center' },
  posterDelBtn: { backgroundColor: '#DC2626', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, alignItems: 'center' },
  posterBtnTxt: { color: '#FFFFFF', fontWeight: '700', fontSize: 12.5 },

  navFooter: { flexDirection: 'row', gap: 10, marginTop: 2 },
  prevBtn: {
    flex: 1,
    backgroundColor: '#E2E8F0',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prevBtnTxt: { color: '#334155', fontSize: 14.5, fontWeight: '800' },
  submitBtn: {
    backgroundColor: '#1D4ED8',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '800' },
});
