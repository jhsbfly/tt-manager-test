// src/team/TournamentCreateEnhanced.js
// v11.0 단일 통합 대회 개설 화면
// - 3종 빠른 프리셋: ⚡ 약식 개인 리그전 / 🤝 약식 단체 리그전 / 🏆 정식 오픈대회
// - 약식대회는 대회명·일자만 입력하면 3초 만에 개설 -> matchStructures 자동 생성 -> 바로 2단계 매칭 직행
// - 기존 대회 현황·요강 18개 항목 + 포스터 이미지 첨부 접이식 아코디언 완전 통합

import React, { useState } from 'react';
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
  TEAM_MATCH_FORMATS,
  getGradeLabel,
  buildInitialStructures,
} from './teamDivisionUtils';
import TeamFormatBuilder from './TeamFormatBuilder';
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
} from '../../appUtils';

const uid = () => `div_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

const PRESETS = [
  {
    id: 'quick_individual',
    emoji: '⚡',
    title: '약식 개인 리그전',
    desc: '금요리그·동호회 개인전\n(1개 통합부서·즉시 조편성)',
  },
  {
    id: 'quick_team',
    emoji: '🤝',
    title: '약식 단체 리그전',
    desc: '동호회 팀 대항전\n(2~4인 1팀·팀원/팀명 선택입력)',
  },
  {
    id: 'open_multi',
    emoji: '🏆',
    title: '정식 오픈대회',
    desc: '개인전 + 단체전 복합\n(부수별·남녀 다중부서)',
  },
];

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
        enabled: true,
        minSum: '15',
        maxSum: '',
        calcMode: 'top3',
      },
    },
  },
];

export default function TournamentCreateEnhanced({ db, authUser = null, globalClubs = [], onCreated, onCancel = null }) {
  const defaultDetails = createDefaultTourneyDetails();

  // 1. 프리셋 & 기본 정보
  const [preset, setPreset] = useState('quick_individual'); // 'quick_individual' | 'quick_team' | 'open_multi'
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [venue, setVenue] = useState(defaultDetails.venue || '');
  const [address, setAddress] = useState(defaultDetails.address || '');

  // 2. 종목·권한·잠금 설정
  const [enableIndividual, setEnableIndividual] = useState(true);
  const [enableTeam, setEnableTeam] = useState(false);
  const [allowSelfScoring, setAllowSelfScoring] = useState(true);
  const [autoLockMinutes, setAutoLockMinutes] = useState(DEFAULT_AUTO_LOCK_MINUTES);
  const [genderMode, setGenderMode] = useState(GENDER_MODES.MIXED);

  // 2-B. 테이블 현황 관리(코트 배정판) 사용 여부 및 초기 구장 설정
  const [enableTableBoard, setEnableTableBoard] = useState(false);
  const [tbHasSecondFloor, setTbHasSecondFloor] = useState(false);
  const [tbFloor1Name, setTbFloor1Name] = useState('주경기장');
  const [tbFloor2Name, setTbFloor2Name] = useState('보조구장');
  const [tbFloor1Cols, setTbFloor1Cols] = useState(4);
  const [tbFloor1Rows, setTbFloor1Rows] = useState(4);
  const [tbFloor2Cols, setTbFloor2Cols] = useState(4);
  const [tbFloor2Rows, setTbFloor2Rows] = useState(2);
  const [tbAutoMode, setTbAutoMode] = useState(AUTO_ASSIGN_MODES.FULL_AUTO);

  // 2-C. 신규 대회 개설 알림 범위 & 초대장 공지 문구 (v14.3)
  const [noticeScope, setNoticeScope] = useState(NOTICE_SCOPES.ALL);
  const [noticeTargetClubs, setNoticeTargetClubs] = useState([]);
  const [noticeClubInput, setNoticeClubInput] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');

  // 3. 부서 목록
  const [individualDivisions, setIndividualDivisions] = useState(makeQuickIndDivisions);
  const [teamDivisions, setTeamDivisions] = useState(makeQuickTeamDivisions);
  const [showDivisionEditor, setShowDivisionEditor] = useState(false);

  // 4. 접이식 대회 요강·계좌·포스터 상세 (18개 항목 통합)
  const [showDetailsAccordion, setShowDetailsAccordion] = useState(false);
  const [summary, setSummary] = useState('');
  const [regPeriod, setRegPeriod] = useState('');
  const [host, setHost] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [sponsor, setSponsor] = useState('');
  const [supporter, setSupporter] = useState('');
  const [entryFee, setEntryFee] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [eventsText, setEventsText] = useState('');
  const [matchFormatText, setMatchFormatText] = useState('');
  const [eligibility, setEligibility] = useState('');
  const [awards, setAwards] = useState('');
  const [posterImage, setPosterImage] = useState('');
  const [guideLink, setGuideLink] = useState('');
  const [attachmentNote, setAttachmentNote] = useState('');
  const [saving, setSaving] = useState(false);

  // 프리셋 전환 핸들러
  const handleSelectPreset = (nextPreset) => {
    setPreset(nextPreset);
    if (nextPreset === 'quick_individual') {
      setEnableIndividual(true);
      setEnableTeam(false);
      setGenderMode(GENDER_MODES.MIXED);
      setIndividualDivisions(makeQuickIndDivisions());
      setShowDivisionEditor(false);
    } else if (nextPreset === 'quick_team') {
      setEnableIndividual(false);
      setEnableTeam(true);
      setGenderMode(GENDER_MODES.MIXED);
      setTeamDivisions(makeQuickTeamDivisions());
      setShowDivisionEditor(true);
    } else {
      setEnableIndividual(true);
      setEnableTeam(true);
      setGenderMode(GENDER_MODES.MIXED);
      setIndividualDivisions(makeOpenIndDivisions());
      setTeamDivisions(makeOpenTeamDivisions());
      setShowDivisionEditor(true);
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
            asset.uri ||
            (asset.base64 ? `data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}` : '');
          if (!rawSrc) return;
          const compressed = await compressImageOnWeb(rawSrc, 1200, 0.72);
          if (compressed.length > 520000) {
            notify('용량 초과', '압축 후에도 이미지 용량이 큽니다. 더 작은 이미지를 선택해 주세요.');
            return;
          }
          setPosterImage(compressed);
        } else if (asset.base64) {
          if (asset.base64.length > 520000) {
            notify('용량 초과', '500KB 이하의 이미지를 선택해 주세요.');
            return;
          }
          setPosterImage(`data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}`);
        } else if (asset.uri) {
          setPosterImage(asset.uri);
        }
      }
    } catch (err) {
      notify('이미지 오류', err.message);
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

  const handleSaveTournament = async () => {
    if (saving) return;
    if (!title.trim()) {
      notify('입력 확인', '대회명을 입력해 주세요.');
      return;
    }
    if (!enableIndividual && !enableTeam) {
      notify('종목 확인', '개인전 또는 단체전 중 최소 하나는 선택해야 합니다.');
      return;
    }

    const divisions = [
      ...(enableIndividual ? individualDivisions : []),
      ...(enableTeam
        ? teamDivisions.map((td) => ({
            ...td,
            teamConfig: {
              ...td.teamConfig,
              gradeSumLimit: {
                ...td.teamConfig.gradeSumLimit,
                minSum: td.teamConfig.gradeSumLimit.minSum === '' ? null : Number(td.teamConfig.gradeSumLimit.minSum),
                maxSum: td.teamConfig.gradeSumLimit.maxSum === '' ? null : Number(td.teamConfig.gradeSumLimit.maxSum),
              },
            },
          }))
        : []),
    ];

    if (divisions.length === 0) {
      notify('부서 확인', '최소 1개 이상의 부서를 추가해 주세요.');
      return;
    }

    // 개설 시 초기 matchStructures 자동 생성 -> 약식대회는 즉시 2단계 매칭으로 직행 가능!
    const initialStructures = buildInitialStructures(divisions, [], []);
    const resolvedPreset =
      divisions.length === 1
        ? divisions[0].eventType === 'team'
          ? 'quick_team'
          : 'quick_individual'
        : 'open_multi';

    setSaving(true);
    try {
      const newId = `tourney_${Date.now()}`;
      const cleanTitle = title.trim();
      const cleanDate = date.trim();
      const baseDetails = createDefaultTourneyDetails();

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
          events: eventsText.trim(),
          matchFormat: matchFormatText.trim(),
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
        registrationDeadline: '',
        registrationEditDeadline: '',
        registrationDeadlineMs: null,
        registrationEditDeadlineMs: null,
        noticeScope,
        noticeTargetClubs: noticeScope === NOTICE_SCOPES.CLUBS ? noticeTargetClubs : [],
        noticeMessage: noticeMessage.trim(),
        status: 'registration_open',
        createdBy: authUser?.email || authUser?.uid || 'admin',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await setDoc(doc(db, 'tournaments', newId), tourneyPayload);

      // 포스터 이미지는 메인 문서 1MB 한도 보호를 위해 별도 서브컬렉션(assets/poster)에 분리 저장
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
            : `[${cleanTitle}] 정식 오픈대회가 개설되었습니다.`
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

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentWrap} keyboardShouldPersistTaps="handled">
      {/* 상단 타이틀 & 닫기 */}
      <View style={styles.topHeader}>
        <Text style={styles.heading}>🏆 새 대회 개설 (통합)</Text>
        {onCancel && (
          <TouchableOpacity onPress={onCancel} style={styles.closeBtn}>
            <Text style={styles.closeBtnTxt}>닫기</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* 0. 빠른 프리셋 선택 (3종) */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>1. 대회 유형 빠른 선택</Text>
        <View style={styles.presetGrid}>
          {PRESETS.map((p) => {
            const active = preset === p.id;
            return (
              <TouchableOpacity
                key={p.id}
                style={[styles.presetCard, active && styles.presetCardActive]}
                onPress={() => handleSelectPreset(p.id)}
              >
                <Text style={styles.presetEmoji}>{p.emoji}</Text>
                <Text style={[styles.presetTitle, active && styles.presetTitleActive]}>{p.title}</Text>
                <Text style={[styles.presetDesc, active && { color: '#1E40AF' }]}>{p.desc}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* 1. 기본 정보 */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>2. 대회 기본 정보</Text>
        <Text style={styles.smallLabel}>대회명 *</Text>
        <TextInput
          style={styles.input}
          placeholder={
            preset === 'quick_individual'
              ? '예: 제45회 금요리그 / 불꽃리그전'
              : preset === 'quick_team'
              ? '예: 해오름 탁구동호회 단체전'
              : '예: 제1회 한빛배 오픈 탁구대회'
          }
          value={title}
          onChangeText={setTitle}
        />

        <View style={styles.rangeRow}>
          <View style={{ flex: 1, marginRight: 6 }}>
            <Text style={styles.smallLabel}>대회 일자</Text>
            <TextInput
              style={styles.input}
              placeholder="예: 2027-03-15"
              value={date}
              onChangeText={setDate}
            />
          </View>
          <View style={{ flex: 1, marginLeft: 6 }}>
            <Text style={styles.smallLabel}>장소</Text>
            <TextInput
              style={styles.input}
              placeholder="예: 해오름 탁구장"
              value={venue}
              onChangeText={setVenue}
            />
          </View>
        </View>

        {/* 셀프 점수 입력 & 자동 잠금 */}
        <View style={styles.rowBetween}>
          <Text style={styles.label}>참가자 PIN 셀프 점수 입력 허용</Text>
          <Switch value={allowSelfScoring} onValueChange={setAllowSelfScoring} />
        </View>

        {allowSelfScoring && (
          <>
            <Text style={[styles.smallLabel, { marginTop: 4 }]}>
              ⏱️ 최초 점수 입력 후 자동 잠금 시간
            </Text>
            <View style={styles.chipRow}>
              {AUTO_LOCK_OPTIONS.map((opt) => (
                <TouchableOpacity
                  key={opt.minutes}
                  style={[styles.chip, autoLockMinutes === opt.minutes && styles.chipActive]}
                  onPress={() => setAutoLockMinutes(opt.minutes)}
                >
                  <Text style={[styles.chipText, autoLockMinutes === opt.minutes && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        {/* 테이블 현황 관리(코트 배정판) 사용 여부 */}
        <View style={[styles.rowBetween, { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderColor: '#E2E8F0' }]}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={styles.label}>🏓 테이블 현황 관리 (코트 배정판) 운영</Text>
            <Text style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
              ON 시 경기장 테이블 구조도, 경기 매칭·자동 호출, 관람자 현황판 탭이 활성화됩니다.
            </Text>
          </View>
          <Switch value={enableTableBoard} onValueChange={setEnableTableBoard} />
        </View>

        {/* 신규 대회 개설 알림 범위 설정 (v14.3) */}
        <View style={{ marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderColor: '#E2E8F0' }}>
          <Text style={styles.label}>🔔 새 대회 개설 알림 범위 (앱 알림함 · 초대장)</Text>
          <Text style={{ fontSize: 11, color: '#64748B', marginBottom: 8 }}>
            여러 동호회가 공용으로 사용할 때 불필요한 알림을 줄이도록 공개·알림 대상을 지정합니다.
          </Text>
          <View style={styles.chipRow}>
            {[
              { k: NOTICE_SCOPES.ALL, l: '🌐 전체 지역 회원' },
              { k: NOTICE_SCOPES.CLUBS, l: '🏢 지정 동호회만' },
              { k: NOTICE_SCOPES.NONE, l: '🔕 알림 안 보냄' },
            ].map((opt) => (
              <TouchableOpacity
                key={opt.k}
                style={[styles.chip, noticeScope === opt.k && styles.chipActive]}
                onPress={() => setNoticeScope(opt.k)}
              >
                <Text style={[styles.chipText, noticeScope === opt.k && styles.chipTextActive]}>
                  {opt.l}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {noticeScope === NOTICE_SCOPES.CLUBS && (
            <View style={{ marginTop: 6, backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: '#E2E8F0' }}>
              <Text style={styles.smallLabel}>알림 받을 동호회 선택 (복수 선택 가능)</Text>
              {Array.isArray(globalClubs) && globalClubs.length > 0 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                  {globalClubs
                    .filter((c) => c && c !== '__DEFAULT_CLUB__' && c !== '기본동호회' && c !== '기본클럽')
                    .map((club) => {
                      const picked = noticeTargetClubs.includes(club);
                      return (
                        <TouchableOpacity
                          key={`nc-${club}`}
                          style={[
                            styles.chip,
                            { flex: 0, paddingHorizontal: 10, paddingVertical: 6 },
                            picked && styles.chipActive,
                          ]}
                          onPress={() =>
                            setNoticeTargetClubs((prev) =>
                              prev.includes(club) ? prev.filter((x) => x !== club) : [...prev, club]
                            )
                          }
                        >
                          <Text style={[styles.chipText, { fontSize: 12 }, picked && styles.chipTextActive]}>
                            {picked ? `✓ ${club}` : `+ ${club}`}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                </View>
              )}
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <TextInput
                  style={[styles.input, { flex: 1, marginBottom: 0 }]}
                  placeholder="동호회명 직접 추가 (예: 해오름동호회)"
                  value={noticeClubInput}
                  onChangeText={setNoticeClubInput}
                />
                <TouchableOpacity
                  style={{ backgroundColor: '#1D4ED8', paddingHorizontal: 12, borderRadius: 8, justifyContent: 'center' }}
                  onPress={() => {
                    const c = noticeClubInput.trim();
                    if (!c) return;
                    if (!noticeTargetClubs.includes(c)) {
                      setNoticeTargetClubs((prev) => [...prev, c]);
                    }
                    setNoticeClubInput('');
                  }}
                >
                  <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '700' }}>추가</Text>
                </TouchableOpacity>
              </View>
              {noticeTargetClubs.length > 0 && (
                <Text style={{ fontSize: 11.5, color: '#0F766E', fontWeight: '700', marginTop: 6 }}>
                  선택된 대상 동호회: {noticeTargetClubs.join(', ')}
                </Text>
              )}
            </View>
          )}

          {noticeScope !== NOTICE_SCOPES.NONE && (
            <View style={{ marginTop: 8 }}>
              <Text style={styles.smallLabel}>초대장 한 줄 안내 문구 (선택)</Text>
              <TextInput
                style={[styles.input, { marginBottom: 0 }]}
                placeholder="예: 선착순 100명 마감! 많은 참여 부탁드립니다."
                value={noticeMessage}
                onChangeText={setNoticeMessage}
              />
            </View>
          )}
        </View>

        {enableTableBoard && (
          <View style={styles.sumLimitBox}>
            <Text style={styles.smallLabel}>구장 구조 (단일 구장 기본 · 보조구장 선택)</Text>
            <View style={styles.chipRow}>
              <TouchableOpacity
                style={[styles.chip, !tbHasSecondFloor && styles.chipActive]}
                onPress={() => setTbHasSecondFloor(false)}
              >
                <Text style={[styles.chipText, !tbHasSecondFloor && styles.chipTextActive]}>
                  단일 구장
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.chip, tbHasSecondFloor && styles.chipActive]}
                onPress={() => setTbHasSecondFloor(true)}
              >
                <Text style={[styles.chipText, tbHasSecondFloor && styles.chipTextActive]}>
                  2개 구장 (보조구장 포함)
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.smallLabel}>첫 번째 구장 이름 (층 포함 자유 입력)</Text>
            <TextInput
              style={styles.input}
              placeholder="예: 주경기장, 1층 체육관, 본관, A구장"
              value={tbFloor1Name}
              onChangeText={setTbFloor1Name}
            />

            <View style={styles.rangeRow}>
              <View style={styles.stepperRow}>
                <Text style={styles.smallLabel}>{tbFloor1Name.trim() || '주경기장'} 가로(열)</Text>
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
                <Text style={styles.smallLabel}>{tbFloor1Name.trim() || '주경기장'} 세로(행)</Text>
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
            <Text style={{ fontSize: 11, color: '#1D4ED8', fontWeight: '700', marginTop: 4 }}>
              {tbFloor1Name.trim() || '주경기장'} 탁구대: {tbFloor1Cols * tbFloor1Rows}대 (개설 후 구장명·통로·본부석 자유 수정 가능)
            </Text>

            {tbHasSecondFloor && (
              <>
                <Text style={[styles.smallLabel, { marginTop: 10 }]}>두 번째 구장 이름 (층 포함 자유 입력)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="예: 보조구장, 2층 체육관, 별관, B구장"
                  value={tbFloor2Name}
                  onChangeText={setTbFloor2Name}
                />
                <View style={[styles.rangeRow, { marginTop: 4 }]}>
                  <View style={styles.stepperRow}>
                    <Text style={styles.smallLabel}>{tbFloor2Name.trim() || '보조구장'} 가로(열)</Text>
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
                    <Text style={styles.smallLabel}>{tbFloor2Name.trim() || '보조구장'} 세로(행)</Text>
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
                <Text style={{ fontSize: 11, color: '#7C3AED', fontWeight: '700', marginTop: 4 }}>
                  {tbFloor2Name.trim() || '보조구장'}: {tbFloor2Cols * tbFloor2Rows}대 · 전체 합계 {tbFloor1Cols * tbFloor1Rows + tbFloor2Cols * tbFloor2Rows}대
                </Text>
              </>
            )}

            <Text style={[styles.smallLabel, { marginTop: 8 }]}>경기 종료 시 다음 경기 전환 방식</Text>
            <View style={styles.chipRow}>
              {[
                { id: AUTO_ASSIGN_MODES.FULL_AUTO, l: '완전자동 (추천)' },
                { id: AUTO_ASSIGN_MODES.SEMI_AUTO, l: '반자동' },
                { id: AUTO_ASSIGN_MODES.MANUAL, l: '수동 배정' },
              ].map((m) => (
                <TouchableOpacity
                  key={m.id}
                  style={[styles.chip, tbAutoMode === m.id && styles.chipActive]}
                  onPress={() => setTbAutoMode(m.id)}
                >
                  <Text style={[styles.chipText, tbAutoMode === m.id && styles.chipTextActive]}>
                    {m.l}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
      </View>

      {/* 2. 종목 · 부서 세부 설정 (약식 개인전은 기본 접힘으로 3초 개설, 필요 시 펼쳐서 수정) */}
      <View style={styles.card}>
        <TouchableOpacity
          style={styles.rowBetween}
          onPress={() => setShowDivisionEditor((v) => !v)}
        >
          <View style={{ flex: 1 }}>
            <Text style={[styles.sectionTitle, { marginBottom: 2 }]}>
              3. 종목 · 부서 · 경기 방식 설정
            </Text>
            <Text style={{ fontSize: 11.5, color: '#64748B' }}>
              {enableIndividual ? `개인전 ${individualDivisions.length}부` : ''}
              {enableIndividual && enableTeam ? ' + ' : ''}
              {enableTeam ? `단체전 ${teamDivisions.length}부` : ''}
            </Text>
          </View>
          <Text style={styles.accordionToggleTxt}>
            {showDivisionEditor ? '▲ 접기' : '▼ 세부 수정'}
          </Text>
        </TouchableOpacity>

        {showDivisionEditor && (
          <View style={{ marginTop: 10 }}>
            <View style={styles.rowBetween}>
              <Text style={styles.label}>개인전 포함</Text>
              <Switch value={enableIndividual} onValueChange={setEnableIndividual} />
            </View>
            <View style={styles.rowBetween}>
              <Text style={styles.label}>단체전 포함</Text>
              <Switch value={enableTeam} onValueChange={setEnableTeam} />
            </View>

            <Text style={[styles.smallLabel, { marginTop: 6 }]}>성별 운영 방식</Text>
            <View style={styles.chipRow}>
              <TouchableOpacity
                style={[styles.chip, genderMode === GENDER_MODES.SEPARATED && styles.chipActive]}
                onPress={() => handleGenderModeChange(GENDER_MODES.SEPARATED)}
              >
                <Text style={[styles.chipText, genderMode === GENDER_MODES.SEPARATED && styles.chipTextActive]}>
                  남녀 분리 (남/여)
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.chip, genderMode === GENDER_MODES.MIXED && styles.chipActive]}
                onPress={() => handleGenderModeChange(GENDER_MODES.MIXED)}
              >
                <Text style={[styles.chipText, genderMode === GENDER_MODES.MIXED && styles.chipTextActive]}>
                  남녀 통합 (혼합)
                </Text>
              </TouchableOpacity>
            </View>

            {/* 개인전 부서 목록 */}
            {enableIndividual && (
              <View style={{ marginTop: 10 }}>
                <View style={styles.rowBetween}>
                  <Text style={styles.subSecTitle}>개인전 부서 (선수부~15부)</Text>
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
                          onPress={() =>
                            setIndividualDivisions((prev) => prev.filter((d) => d.id !== div.id))
                          }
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
                        label="최고 부수"
                        value={div.minGrade}
                        onChange={(v) =>
                          updateDiv(setIndividualDivisions, div.id, {
                            minGrade: Math.min(v, div.maxGrade),
                          })
                        }
                      />
                      <GradeStepper
                        label="최저 부수"
                        value={div.maxGrade}
                        onChange={(v) =>
                          updateDiv(setIndividualDivisions, div.id, {
                            maxGrade: Math.max(v, div.minGrade),
                          })
                        }
                      />
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* 단체전 부서 목록 */}
            {enableTeam && (
              <View style={{ marginTop: 12 }}>
                <View style={styles.rowBetween}>
                  <Text style={styles.subSecTitle}>단체전 부서 (3전/5전 · 부수합산 제한)</Text>
                  <TouchableOpacity style={styles.addBtn} onPress={addTeamDivision}>
                    <Text style={styles.addBtnText}>+ 단체부 추가</Text>
                  </TouchableOpacity>
                </View>

                {teamDivisions.map((div) => {
                  const cfg = div.teamConfig;
                  const sumCfg = cfg.gradeSumLimit;
                  return (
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
                          onChange={(v) =>
                            updateDiv(setTeamDivisions, div.id, { minGrade: Math.min(v, div.maxGrade) })
                          }
                        />
                        <GradeStepper
                          label="허용 최저"
                          value={div.maxGrade}
                          onChange={(v) =>
                            updateDiv(setTeamDivisions, div.id, { maxGrade: Math.max(v, div.minGrade) })
                          }
                        />
                      </View>

                      <Text style={styles.smallLabel}>팀 인원 설정 (2인 이상 자유 설정)</Text>
                      <View style={[styles.chipRow, { flexWrap: 'wrap', marginBottom: 6 }]}>
                        {[
                          { min: 2, max: 2, l: '2인전 (2명)' },
                          { min: 2, max: 4, l: '2~4명 (추천)' },
                          { min: 3, max: 4, l: '3~4명' },
                          { min: 3, max: 5, l: '3~5명' },
                        ].map((p) => {
                          const on = (cfg.minPlayers || 2) === p.min && (cfg.maxPlayers || 4) === p.max;
                          return (
                            <TouchableOpacity
                              key={`ts-${p.min}-${p.max}`}
                              style={[styles.smallChip, on && styles.chipActive]}
                              onPress={() =>
                                updateTeamConfig(div.id, {
                                  minPlayers: p.min,
                                  maxPlayers: p.max,
                                  explicitMinPlayers: true,
                                })
                              }
                            >
                              <Text style={[styles.smallChipText, on && styles.chipTextActive]}>
                                {p.l}
                              </Text>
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
                                const nextMin = Math.max(2, (cfg.minPlayers || 2) - 1);
                                updateTeamConfig(div.id, {
                                  minPlayers: nextMin,
                                  maxPlayers: Math.max(nextMin, cfg.maxPlayers || 4),
                                  explicitMinPlayers: true,
                                });
                              }}
                            >
                              <Text style={styles.stepBtnText}>-</Text>
                            </TouchableOpacity>
                            <Text style={styles.gradeBadge}>{cfg.minPlayers || 2}명</Text>
                            <TouchableOpacity
                              style={styles.stepBtn}
                              onPress={() => {
                                const nextMin = Math.min(6, (cfg.minPlayers || 2) + 1);
                                updateTeamConfig(div.id, {
                                  minPlayers: nextMin,
                                  maxPlayers: Math.max(nextMin, cfg.maxPlayers || 4),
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
                                const minP = cfg.minPlayers || 2;
                                const nextMax = Math.max(minP, (cfg.maxPlayers || 4) - 1);
                                updateTeamConfig(div.id, { maxPlayers: nextMax });
                              }}
                            >
                              <Text style={styles.stepBtnText}>-</Text>
                            </TouchableOpacity>
                            <Text style={styles.gradeBadge}>{cfg.maxPlayers || 4}명</Text>
                            <TouchableOpacity
                              style={styles.stepBtn}
                              onPress={() => {
                                const nextMax = Math.min(8, (cfg.maxPlayers || 4) + 1);
                                updateTeamConfig(div.id, { maxPlayers: nextMax });
                              }}
                            >
                              <Text style={styles.stepBtnText}>+</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      </View>

                      <View style={[styles.rowBetween, { marginBottom: 8 }]}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={styles.smallLabel}>👤 팀명·팀원 미입력(개인) 신청 허용</Text>
                          <Text style={{ fontSize: 10.5, color: '#64748B' }}>
                            ON 시 팀원 없이 혼자 신청하고 운영자가 추후 팀 편성 가능
                          </Text>
                        </View>
                        <Switch
                          value={cfg.allowSoloRegistration !== false}
                          onValueChange={(v) => updateTeamConfig(div.id, { allowSoloRegistration: v })}
                        />
                      </View>

                      <Text style={styles.smallLabel}>단체전 경기 구성 (몇단 몇복 · 순서 · 승패제/승점제)</Text>
                      <TeamFormatBuilder
                        teamConfig={cfg}
                        onChange={(patch) => updateTeamConfig(div.id, patch)}
                      />

                      <View style={styles.rowBetween}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={styles.smallLabel}>승부 확정 시 잔여 경기 자동 생략</Text>
                          <Text style={{ fontSize: 10.5, color: '#64748B' }}>
                            {cfg.scoringMode === 'points'
                              ? '승점제는 모든 세부 경기 승점을 합산하므로 OFF(전 경기 진행)를 권장합니다.'
                              : '과반 선승 도달 시 남은 세부 경기를 미진행 처리합니다.'}
                          </Text>
                        </View>
                        <Switch
                          value={cfg.stopOnDecided}
                          onValueChange={(v) => updateTeamConfig(div.id, { stopOnDecided: v })}
                        />
                      </View>

                      <View style={[styles.rowBetween, { marginTop: 6 }]}>
                        <Text style={styles.label}>팀 부수 합산 제한 사용</Text>
                        <Switch
                          value={sumCfg.enabled}
                          onValueChange={(v) => updateTeamSumLimit(div.id, { enabled: v })}
                        />
                      </View>

                      {sumCfg.enabled && (
                        <View style={styles.sumLimitBox}>
                          <View style={styles.chipRow}>
                            <TouchableOpacity
                              style={[styles.smallChip, sumCfg.calcMode === 'top3' && styles.chipActive]}
                              onPress={() => updateTeamSumLimit(div.id, { calcMode: 'top3' })}
                            >
                              <Text style={[styles.smallChipText, sumCfg.calcMode === 'top3' && styles.chipTextActive]}>
                                상위 3명 합산
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.smallChip, sumCfg.calcMode === 'all' && styles.chipActive]}
                              onPress={() => updateTeamSumLimit(div.id, { calcMode: 'all' })}
                            >
                              <Text style={[styles.smallChipText, sumCfg.calcMode === 'all' && styles.chipTextActive]}>
                                등록 전원 합산
                              </Text>
                            </TouchableOpacity>
                          </View>
                          <View style={styles.rangeRow}>
                            <View style={{ flex: 1, marginRight: 6 }}>
                              <Text style={styles.smallLabel}>최소 합산 (이상)</Text>
                              <TextInput
                                style={styles.input}
                                keyboardType="numeric"
                                placeholder="예: 15"
                                value={String(sumCfg.minSum ?? '')}
                                onChangeText={(v) => updateTeamSumLimit(div.id, { minSum: v })}
                              />
                            </View>
                            <View style={{ flex: 1, marginLeft: 6 }}>
                              <Text style={styles.smallLabel}>최대 합산 (선택)</Text>
                              <TextInput
                                style={styles.input}
                                keyboardType="numeric"
                                placeholder="제한 없음"
                                value={String(sumCfg.maxSum ?? '')}
                                onChangeText={(v) => updateTeamSumLimit(div.id, { maxSum: v })}
                              />
                            </View>
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}
      </View>

      {/* 3. 접이식 대회 요강 · 계좌 · 포스터 이미지 상세 입력 (선택) */}
      <View style={styles.card}>
        <TouchableOpacity
          style={styles.rowBetween}
          onPress={() => setShowDetailsAccordion((v) => !v)}
        >
          <View style={{ flex: 1 }}>
            <Text style={[styles.sectionTitle, { marginBottom: 2 }]}>
              4. 대회 요강 · 계좌 · 포스터 상세 입력 (선택)
            </Text>
            <Text style={{ fontSize: 11.5, color: '#64748B' }}>
              약식대회는 비워두고 바로 개설 가능 · 개설 후 [메인 → 현황 수정]에서도 편집 가능
            </Text>
          </View>
          <Text style={styles.accordionToggleTxt}>
            {showDetailsAccordion ? '▲ 접기' : '▼ 펼치기'}
          </Text>
        </TouchableOpacity>

        {showDetailsAccordion && (
          <View style={{ marginTop: 12 }}>
            <Text style={styles.smallLabel}>간략 요약 (대회 목록에 표시)</Text>
            <TextInput
              style={styles.textArea}
              multiline
              placeholder="예: 해오름 탁구장에서 열리는 동호인 탁구대회입니다."
              value={summary}
              onChangeText={setSummary}
            />

            <Text style={styles.smallLabel}>접수 기간</Text>
            <TextInput style={styles.input} placeholder="예: 2027-03-01 ~ 03-10" value={regPeriod} onChangeText={setRegPeriod} />

            <Text style={styles.smallLabel}>상세 주소</Text>
            <TextInput style={styles.input} placeholder="예: OO시 OO구 탁구로 123" value={address} onChangeText={setAddress} />

            <View style={styles.rangeRow}>
              <View style={{ flex: 1, marginRight: 6 }}>
                <Text style={styles.smallLabel}>주최</Text>
                <TextInput style={styles.input} placeholder="예: 한빛시체육회" value={host} onChangeText={setHost} />
              </View>
              <View style={{ flex: 1, marginLeft: 6 }}>
                <Text style={styles.smallLabel}>주관</Text>
                <TextInput style={styles.input} placeholder="예: 해오름탁구동호회" value={organizer} onChangeText={setOrganizer} />
              </View>
            </View>

            <View style={styles.rangeRow}>
              <View style={{ flex: 1, marginRight: 6 }}>
                <Text style={styles.smallLabel}>후원</Text>
                <TextInput style={styles.input} placeholder="예: 한빛시" value={sponsor} onChangeText={setSponsor} />
              </View>
              <View style={{ flex: 1, marginLeft: 6 }}>
                <Text style={styles.smallLabel}>협찬</Text>
                <TextInput style={styles.input} placeholder="예: 푸른스포츠" value={supporter} onChangeText={setSupporter} />
              </View>
            </View>

            <Text style={styles.smallLabel}>참가비</Text>
            <TextInput style={styles.input} placeholder="예: 개인전 10,000원 / 단체전 팀당 30,000원" value={entryFee} onChangeText={setEntryFee} />

            <Text style={styles.smallLabel}>입금 계좌번호</Text>
            <TextInput style={styles.input} placeholder="예: 농협 351-XXXX-XXXX-XX" value={bankAccount} onChangeText={setBankAccount} />

            <Text style={styles.smallLabel}>담당자 연락처</Text>
            <TextInput style={styles.input} placeholder="예: 경기이사 홍길동" value={contactInfo} onChangeText={setContactInfo} />

            <Text style={styles.smallLabel}>경기 종목 안내</Text>
            <TextInput style={styles.textArea} multiline placeholder="경기 종목 세부 안내" value={eventsText} onChangeText={setEventsText} />

            <Text style={styles.smallLabel}>경기 방식 안내</Text>
            <TextInput style={styles.textArea} multiline placeholder="예선 리그 후 본선 토너먼트 등" value={matchFormatText} onChangeText={setMatchFormatText} />

            <Text style={styles.smallLabel}>참가 자격</Text>
            <TextInput style={styles.textArea} multiline placeholder="참가 자격 안내" value={eligibility} onChangeText={setEligibility} />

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

            <View style={styles.rowBetween}>
              <Text style={styles.smallLabel}>📎 대회 요강 · 문서 링크 (구글 드라이브 등)</Text>
              <TouchableOpacity
                onPress={() =>
                  notify(
                    '구글 드라이브 요강·문서 공유 방법',
                    '1. 구글 드라이브에 PDF·한글(HWP)·포스터 파일을 업로드합니다.\n2. 파일 우클릭 → [공유] → [일반 액세스]를 "링크가 있는 모든 사용자(뷰어)"로 설정합니다.\n3. [링크 복사] 후 아래 칸에 붙여넣으면 참가자가 바로 열람할 수 있습니다.'
                  )
                }
              >
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#2563EB' }}>
                  ❓ 구글 드라이브 공유 방법
                </Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.input}
              placeholder="예: https://drive.google.com/file/d/.../view"
              autoCapitalize="none"
              value={guideLink}
              onChangeText={setGuideLink}
            />

            <Text style={styles.smallLabel}>추가 안내 메모 / 파일 링크</Text>
            <TextInput style={styles.textArea} multiline placeholder="주차·중식 안내 등" value={attachmentNote} onChangeText={setAttachmentNote} />
          </View>
        )}
      </View>

      <TouchableOpacity
        disabled={saving}
        style={[styles.submitBtn, saving && { opacity: 0.65 }]}
        onPress={handleSaveTournament}
      >
        <Text style={styles.submitBtnText}>
          {saving
            ? '개설 중...'
            : preset === 'open_multi'
            ? '🏆 정식 오픈대회 개설 완료'
            : preset === 'quick_team'
            ? '🤝 약식 단체전 개설 → 바로 팀 편성'
            : '⚡ 약식 개인전 개설 → 바로 조 편성'}
        </Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7FA' },
  contentWrap: { width: '100%', maxWidth: 960, alignSelf: 'center', padding: 14, paddingBottom: 48 },
  topHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  heading: { fontSize: 20, fontWeight: '800', color: '#0F172A' },
  closeBtn: { paddingHorizontal: 12, paddingVertical: 7, backgroundColor: '#E2E8F0', borderRadius: 8 },
  closeBtnTxt: { fontWeight: '700', color: '#334155', fontSize: 13 },
  card: { backgroundColor: '#FFF', borderRadius: 14, padding: 15, marginBottom: 14, elevation: 2, borderWidth: 1, borderColor: '#E2E8F0' },
  subCard: { backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, marginTop: 8, borderWidth: 1, borderColor: '#E2E8F0' },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#1E293B', marginBottom: 10 },
  subSecTitle: { fontSize: 13.5, fontWeight: '700', color: '#1E3A8A' },
  presetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presetCard: { flex: 1, minWidth: 140, padding: 12, borderRadius: 12, borderWidth: 1.5, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC', alignItems: 'center' },
  presetCardActive: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  presetEmoji: { fontSize: 24, marginBottom: 4 },
  presetTitle: { fontSize: 13.5, fontWeight: '800', color: '#1E293B', textAlign: 'center' },
  presetTitleActive: { color: '#1D4ED8' },
  presetDesc: { fontSize: 11, color: '#64748B', textAlign: 'center', marginTop: 4, lineHeight: 15 },
  accordionToggleTxt: { fontSize: 12.5, fontWeight: '700', color: '#2563EB' },
  label: { fontSize: 13.5, fontWeight: '600', color: '#2D3748' },
  smallLabel: { fontSize: 12, color: '#475569', fontWeight: '600', marginVertical: 4 },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, marginBottom: 8, fontSize: 14 },
  textArea: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#CBD5E0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, marginBottom: 8, fontSize: 13.5, minHeight: 68, textAlignVertical: 'top' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 4 },
  chipRow: { flexDirection: 'row', gap: 6, marginVertical: 6 },
  chip: { flex: 1, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', alignItems: 'center', backgroundColor: '#FFF' },
  smallChip: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF', marginBottom: 4 },
  chipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  chipText: { fontSize: 12.5, color: '#4A5568', fontWeight: '600' },
  smallChipText: { fontSize: 12, color: '#4A5568' },
  chipTextActive: { color: '#FFF', fontWeight: '700' },
  rangeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  stepperRow: { flex: 1, marginRight: 6 },
  stepperControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: { width: 30, height: 30, borderRadius: 6, backgroundColor: '#E2E8F0', justifyContent: 'center', alignItems: 'center' },
  stepBtnText: { fontSize: 16, fontWeight: '700', color: '#1A202C' },
  gradeBadge: { minWidth: 52, textAlign: 'center', fontWeight: '700', color: '#1E40AF' },
  addBtn: { backgroundColor: '#EFF6FF', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  addBtnText: { color: '#2563EB', fontWeight: '700', fontSize: 12 },
  deleteText: { color: '#DC2626', fontWeight: '700', marginLeft: 10, fontSize: 12 },
  sumLimitBox: { backgroundColor: '#EDF2F7', padding: 10, borderRadius: 8, marginTop: 6 },
  posterBtn: { flex: 1, backgroundColor: '#059669', paddingVertical: 10, borderRadius: 8, alignItems: 'center' },
  posterDelBtn: { backgroundColor: '#DC2626', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, alignItems: 'center' },
  posterBtnTxt: { color: '#FFF', fontWeight: '700', fontSize: 12.5 },
  submitBtn: { backgroundColor: '#1D4ED8', paddingVertical: 15, borderRadius: 12, alignItems: 'center', marginTop: 4 },
  submitBtnText: { color: '#FFF', fontSize: 16, fontWeight: '800' },
});
