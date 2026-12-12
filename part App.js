// Part 1. 임포트 및 Firebase 초기 설정 - 주요 내용: React Native / Expo 핵심 모듈 임포트, 최고 관리자 이메일(SUPER_ADMIN_EMAIL) 상수, 최고 관리자 로그인 세션을 유지한 채 새 운영자 계정을 생성하기 위한 보조 Firebase 인스턴스(secondaryAuth).

import React, { useState, useEffect, useMemo, useCallback, useRef, createContext, useContext } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  FlatList,
  Modal,
  Alert,
  Share,
  Platform,
  Keyboard,
  KeyboardAvoidingView
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';
import * as MediaLibrary from 'expo-media-library';
import { auth, db } from './firebaseConfig';
import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut
} from 'firebase/auth';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  onSnapshot,
  serverTimestamp
} from 'firebase/firestore';

// ⭐️ 최고 관리자 이메일 설정 (해당 이메일로 로그인 시 대회 생성/삭제 및 운영자 권한 관리 가능)
const SUPER_ADMIN_EMAIL = 'jhsbfly@naver.com';

// 최고 관리자가 로그인 상태를 유지한 채 새 운영자 계정을 발급할 수 있도록 보조 Auth 인스턴스 구성
const secondaryApp =
  getApps().find((a) => a.name === 'SecondaryAdminCreator') ||
  initializeApp(auth.app.options, 'SecondaryAdminCreator');
const secondaryAuth = getAuth(secondaryApp);

// Part 1. 임포트 및 Firebase 초기 설정 끝부분


// Part 2. 공통 유틸리티 및 순위·대진 알고리즘
// 주요 내용: 선수 정렬 및 이름 정규화(sortPlayers, normalizeName, extractNumber)  선수별 고유 색상 해시(PLAYER_COLORS, getColorForPlayer)  리그전 승패·득점·득실차·승자승·수동 동률 순위 계산 엔진(calculateStandingsData) 표준 토너먼트 시드 배치 순서 생성기(getStandardBracketOrder)

const DEFAULT_CLUB_KEY = '__DEFAULT_CLUB__';

function getDisplayClubName(clubKey, t) {
  if (!clubKey || clubKey === DEFAULT_CLUB_KEY) return t('defaultClub');
  return clubKey;
}

function normalizeName(item) {
  const raw = typeof item === 'string' ? item : item?.name || '';
  return raw.replace(/\s+/g, '').toLowerCase();
}

function extractNumber(str) {
  if (!str) return 9999;
  const match = String(str).match(/\d+/);
  return match ? parseInt(match[0], 10) : 9999;
}

function sortPlayers(list) {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    const nameA = typeof a === 'string' ? a : a?.name || '';
    const nameB = typeof b === 'string' ? b : b?.name || '';
    const numA = extractNumber(nameA);
    const numB = extractNumber(nameB);
    if (numA !== numB) return numA - numB;
    return nameA.localeCompare(nameB, 'ko');
  });
}

function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getMatchKey(p1, p2) {
  return [p1, p2].sort().join('__VS__');
}

const PLAYER_COLORS = [
  '#1A73E8', '#D93025', '#188038', '#E37400', '#8E24AA',
  '#00838F', '#C2185B', '#3949AB', '#558B2F', '#6D4C41',
  '#0277BD', '#AD1457', '#2E7D32', '#EF6C00', '#5E35B1'
];

function getColorForPlayer(name, isColorMode) {
  if (!isColorMode || !name) return '#333';
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return PLAYER_COLORS[Math.abs(hash) % PLAYER_COLORS.length];
}

function calculateStandingsData(players, matches, rankingSystem, matchMap, tieBreakers = {}) {
  if (!Array.isArray(players) || players.length === 0) return [];

  const stats = {};
  players.forEach((p) => {
    stats[p] = { name: p, win: 0, lose: 0, scoreSum: 0, scoreAgainst: 0, diff: 0 };
  });

  (matches || []).forEach((m) => {
    if (!m.completed && m.s1 === '' && m.s2 === '') return;
    if (!stats[m.p1] || !stats[m.p2]) return;
    const s1 = parseInt(m.s1 || '0', 10);
    const s2 = parseInt(m.s2 || '0', 10);
    stats[m.p1].scoreSum += s1;
    stats[m.p1].scoreAgainst += s2;
    stats[m.p2].scoreSum += s2;
    stats[m.p2].scoreAgainst += s1;

    if (s1 > s2) {
      stats[m.p1].win += 1;
      stats[m.p2].lose += 1;
    } else if (s2 > s1) {
      stats[m.p2].win += 1;
      stats[m.p1].lose += 1;
    }
  });

  Object.values(stats).forEach((s) => {
    s.diff = s.scoreSum - s.scoreAgainst;
  });

  const sorted = Object.values(stats).sort((a, b) => {
    if (rankingSystem === 'wins') {
      if (b.win !== a.win) return b.win - a.win;
      if (b.scoreSum !== a.scoreSum) return b.scoreSum - a.scoreSum;
    } else {
      if (b.scoreSum !== a.scoreSum) return b.scoreSum - a.scoreSum;
      if (b.win !== a.win) return b.win - a.win;
    }
    if (b.diff !== a.diff) return b.diff - a.diff;

    const tbA = tieBreakers[a.name] > 0 ? tieBreakers[a.name] : 9999;
    const tbB = tieBreakers[b.name] > 0 ? tieBreakers[b.name] : 9999;
    if (tbA !== tbB) return tbA - tbB;

    const h2h = matchMap?.[getMatchKey(a.name, b.name)];
    if (h2h && (h2h.completed || h2h.s1 !== '' || h2h.s2 !== '')) {
      const hs1 = parseInt(h2h.s1 || '0', 10);
      const hs2 = parseInt(h2h.s2 || '0', 10);
      if (hs1 !== hs2) {
        const winner = hs1 > hs2 ? h2h.p1 : h2h.p2;
        if (winner === a.name) return -1;
        if (winner === b.name) return 1;
      }
    }

    return a.name.localeCompare(b.name, 'ko');
  });

  return sorted.map((item, idx) => {
    let rank = idx + 1;
    if (idx > 0) {
      const prev = sorted[idx - 1];
      const sameMain =
        prev.win === item.win &&
        prev.lose === item.lose &&
        prev.scoreSum === item.scoreSum &&
        prev.diff === item.diff;
      const tbPrev = tieBreakers[prev.name] > 0 ? tieBreakers[prev.name] : 9999;
      const tbCurr = tieBreakers[item.name] > 0 ? tieBreakers[item.name] : 9999;
      let hasH2HWinner = false;
      const h2h = matchMap?.[getMatchKey(prev.name, item.name)];
      if (h2h && (h2h.completed || h2h.s1 !== '' || h2h.s2 !== '')) {
        const hs1 = parseInt(h2h.s1 || '0', 10);
        const hs2 = parseInt(h2h.s2 || '0', 10);
        if (hs1 !== hs2) hasH2HWinner = true;
      }
      if (sameMain && tbPrev === tbCurr && !hasH2HWinner) {
        rank = prev._assignedRank;
      }
    }
    item._assignedRank = rank;
    return {
      ...item,
      rank,
      internalRank: idx + 1
    };
  });
}

function getStandardBracketOrder(size) {
  let order = [1, 2];
  let currentSize = 2;
  while (currentSize < size) {
    let nextSize = currentSize * 2;
    let nextOrder = [];
    for (let i = 0; i < order.length; i++) {
      nextOrder.push(order[i]);
      nextOrder.push(nextSize + 1 - order[i]);
    }
    order = nextOrder;
    currentSize = nextSize;
  }
  return order;
}

// Part 2. 공통 유틸리티 및 순위·대진 알고리즘 끝까지


// Part 3. 다국어(한/영) 사전 및 전역 Context
// 주요 내용: 한국어(ko) 및 영어(en) UI 텍스트 사전과 앱 전역 상태 공유용 Context 객체(TranslationContext, AuthContext, TournamentContext).


const translations = {
  ko: {
    appName: '탁구 대회 실시간 매니저',
    langSwitch: 'English',
    playerDbBtn: '👥 선수 관리 DB (전체 공용)',
    leagueBtn: '🔄 리그전 (조별 예선)',
    leagueScoreBtn: '🔄 리그전 (점수 입력·수정)',
    leagueSpectateBtn: '🔄 리그전 현황판 (실시간 관전)',
    tournamentBtn: '🏆 토너먼트 (본선 대진)',
    tournamentScoreBtn: '🏆 토너먼트 (승자 입력·수정)',
    tournamentSpectateBtn: '🏆 토너먼트 대진표 (실시간 관전)',
    manualBtn: '📖 앱 사용 설명서',
    backToMain: '← 메인',
    backToTournaments: '◀ 대회 목록',
    manualTitle: '앱 사용 설명서',
    playerManagerTitle: '선수 관리 DB (전체 공용)',
    addClubBtn: '+ 클럽',
    export: '내보내기',
    all: '전체',
    defaultClub: '기본클럽',
    addingToClubHint: '현재 [{club}] 탭에 선수를 추가합니다. (모든 대회에 공통 적용)',
    nameInputPlaceholder: '선수 이름 (예: 1홍길동)',
    add: '추가',
    pasteListBtn: '📋 명단 텍스트로 일괄 추가',
    notice: '알림',
    enterName: '이름을 입력해주세요.',
    alreadyRegistered: '이미 등록된 선수입니다.',
    clubCreateHint: '새 클럽 탭이 선택되었습니다. 선수를 추가하면 클럽이 생성됩니다.',
    noPlayerImport: '가져올 선수 명단이 없습니다.',
    import: '가져오기',
    importConfirm: '{count}명의 선수를 추가하시겠습니까?',
    cancel: '취소',
    apply: '적용',
    edit: '수정',
    delete: '삭제',
    editPlayerTitle: '선수 정보 수정',
    playerDivisionLabel: '부수 (숫자 입력, 미입력 시 생략)',
    playerDivisionPlaceholder: '예: 1',
    playerNameLabel: '선수 이름',
    playerNameOnlyPlaceholder: '예: 홍길동',
    playerClubLabel: '소속 클럽 (직접 입력 또는 아래에서 선택)',
    playerClubPlaceholder: '클럽명 입력 (비워두면 기본클럽)',
    previewDisplayName: '최종 저장 표기: [{club}] {name}',
    saveChanges: '수정 저장',
    exportSelectTitle: '내보낼 대상 선택',
    exportAllPlayers: '전체 선수 내보내기',
    pasteListTitle: '선수 명단 붙여넣기',
    pastePlaceholder: '한 줄에 한 명씩 입력하세요.\n예:\n[청마산성] 1홍길동\n2김철수',
    newClubTitle: '새 클럽(소속) 추가',
    clubNamePlaceholder: '클럽 이름 입력',
    error: '오류',
    delGroup: '조/그룹 삭제',
    noImportData: '가져올 리그전 순위 데이터가 없습니다.',
    importSuccess: '총 {count}명의 선수를 리그전 순위대로 불러왔습니다.',
    groupRank: '{group}조 {rank}위',
    minPlayersReq: '최소 인원 조건을 충족하지 않았습니다.',
    maxPlayersReq: '최대 256명까지 지원됩니다.',
    resetAlertTitle: '초기화 확인',
    resetAlertDesc: '현재 진행 중인 대진과 기록이 모두 초기화됩니다.',
    reset: '초기화',
    needPermission: '권한 필요',
    permissionDesc: '이미지를 저장하려면 갤러리 접근 권한이 필요합니다.',
    saveSuccess: '저장 완료',
    saveImageSuccess: '이미지가 앨범에 저장되었습니다.',
    saveFailed: '저장에 실패했습니다.',
    notFinished: '아직 결승전 승자가 결정되지 않았습니다.',
    tourneyResultText: '🏆 [{groupName}] 토너먼트 결과\n🥇 우승: {winner}\n🥈 준우승: {runnerUp}\n🥉 공동 3위: {thirds}',
    none: '없음',
    backToSetup: '← 설정',
    bracketBoard: '{groupName} 대진표',
    tournamentBracket: '🏆 {groupName} ({size}강 토너먼트)',
    finals: '결승전',
    roundOf: '{size}강',
    selectSaveOption: '저장 옵션 선택',
    saveFullImage: '전체 대진표 이미지 저장',
    selectWinner: '승자를 선택하세요',
    wait: '대기',
    waiting: '대기중',
    bye: '부전승',
    tournamentSetupTitle: '{groupName} 토너먼트 설정',
    goToActiveGame: '대진표 →',
    addGroup: '+ 조 추가',
    basicInfo: '기본 설정',
    importLeague: '리그전 순위 연동',
    manualSelect: '직접 인원/시드 설정',
    rankRange: '추출 순위:',
    toRank: '위까지',
    importBtn: '📥 리그전 결과 불러오기',
    importedCount: '불러온 인원: 총 {count}명',
    totalPlayers: '총 참가 인원 (2~256명)',
    prelimGroups: '예선 조 개수 (시드 분산용)',
    autoByeInfo: '자동 편성: {size}강 대진표 (부전승 {byes}명)',
    seedAssignment: '시드 배정 (선택 사항)',
    seedSlot: '{num}번 시드',
    unselected: '랜덤(미지정)',
    genBracketBtn: '🏆 토너먼트 대진표 생성',
    groupNameInputTitle: '새 조(그룹) 이름',
    groupNamePlaceholder: '예: 2조, 상위부, 하위부',
    matchNumber: '제 {num}경기 (심판: {ref})',
    leagueMaxError: '한 조당 최대 20명까지 가능합니다.',
    matchWarningTitle: '대진표 재생성',
    matchWarningDesc: '이미 입력된 경기 점수가 초기화됩니다. 계속하시겠습니까?',
    saveProgressMsg: '현재 진행 상황이 클라우드에 동기화되었습니다.',
    leagueRankLine: '{rank}위: {name} ({win}승 {lose}패 / {pts}점)',
    leagueResultText: '📊 [{groupName}] 리그전 순위 결과\n{text}',
    saveListEmpty: '저장할 선수가 없습니다.',
    warning: '주의',
    saveListMax: '최대 10개까지 저장할 수 있습니다.',
    saveListSuccess: '현재 선수 명단이 템플릿으로 저장되었습니다.',
    loadGroupSuccess: '명단을 불러왔습니다.',
    leagueBoardTitle: '📊 {groupName} 리그전 대진 현황판',
    player: '선수',
    totalPoints: '총점',
    matchOrder: '경기 순서',
    prelimBoard: '{groupName} 리그전',
    saveProgress: '동기화확인',
    detailedStandings: '🏆 상세 순위표',
    rank: '순위',
    name: '이름',
    winLoss: '승/패',
    winLossFormat: '{win}승 {lose}패',
    scoreBoard: '📝 경기 점수 입력',
    spectatorScoreBoard: '📝 경기별 진행 현황 (관전)',
    colorMode: '색상구분',
    sortDefault: '경기순',
    sortName: '이름순',
    sortClass: '부수순',
    saveGrid: '대진 현황판(표) 이미지 저장',
    saveStandings: '상세 순위표 이미지 저장',
    savePrintableScorecards: '전체 심판 기록지(모아찍기) 저장',
    saveIndividualScorecards: '개별 경기 기록지 한 장씩 저장',
    prelimSetup: '리그전 조 편성',
    summaryBtn: '📊 전체 조 요약',
    loadFromDb: '선수 DB에서 선택',
    swipeInstruction: '← 좌우로 밀어서 선수를 터치해 추가하세요',
    noAvailablePlayers: '추가 가능한 선수가 없습니다.',
    confirmedPlayers: '확정 명단 - {groupName} ({count}명)',
    noSelectedPlayers: '위에서 선수를 터치하여 추가하세요.',
    enterBoardBtn: '{groupName} 경기장 입장 →',
    resetBoardBtn: '조 초기화',
    genMatchesBtn: '🔄 리그 대진표 생성',
    rankingMethodTitle: '순위 산정 기준',
    rankPoints: '총점(득점) 우선',
    rankWins: '다승(승수) 우선',
    savedGroupsInfo: '자주 쓰는 조 명단 (템플릿)',
    saveCurrentList: '+ 현재 명단 저장',
    noSavedGroups: '저장된 명단 템플릿이 없습니다.',
    template: '템플릿 {index}',
    load: '불러오기',
    summaryTitle: '📊 전체 조 상위권 요약',
    noDataGroup: '아직 생성된 경기가 없습니다.',
    saveImage: '이미지로 저장',
    integrated: '통합부',
    upperBracket: '상위부',
    lowerBracket: '하위부',
    matchScorecardTitle: '{groupName} - 경기 기록지',
    matchRefAndTable: '심판: {ref} / 탁구대: ________',
    finalScore: '최종 스코어',
    finalWinner: '최종 승자: _________________',
    gameNum: '{num}세트',
    spectatorBanner: '👀 실시간 관전 모드 (새로고침 없이 자동 갱신)',
    scorerBanner: '📝 진행자 모드 (실시간 점수 입력·수정 전용)',
    adminBanner: '👨‍💻 운영자 모드 (실시간 공동 편집 중)',
    superAdminBanner: '👑 최고 관리자 모드 (실시간 공동 편집 중)',
    waitingLeagueStart: '⏳ 아직 [{groupName}]의 리그전 대진표가 생성되지 않았습니다.\n운영자가 대진표를 생성하면 실시간으로 표시됩니다.',
    waitingTourneyStart: '⏳ 아직 [{groupName}]의 토너먼트 대진표가 생성되지 않았습니다.\n운영자가 대진표를 생성하면 실시간으로 표시됩니다.',
    manualSec1Title: '🏟️ 다중 대회 선택 및 실시간 관전',
    manualS1B1Title: '대회별 독립 운영:',
    manualS1B1Desc: '초기 화면에서 진행 중인 대회를 선택해 입장하며, 여러 대회를 동시에 독립적으로 운영할 수 있습니다.',
    manualS1B4Title: '일반 유저 실시간 관전:',
    manualS1B4Desc: '로그인 없이 대회를 선택하면 리그전 전체 그리드, 실시간 순위표, 토너먼트 대진표를 새로고침 없이 관전할 수 있습니다.',
    manualSec2Title: '👥 공용 선수 관리 DB & 🔄 리그전 (운영자 전용)',
    manualS2B0Title: '복수 운영자 실시간 공동 작업:',
    manualS2B0Desc: '여러 명의 운영자가 동시에 로그인하여 각 조의 점수를 입력하면 모든 화면에 즉시 반영됩니다.',
    manualS2B1Title: '전체 대회 공용 선수 DB:',
    manualS2B1Desc: '한 번 등록한 선수 명단은 모든 대회에서 공통으로 불러와 조 편성 및 시드 배정에 활용할 수 있습니다.',
    manualS2B2Title: '공정한 심판 및 휴식 배정:',
    manualS2B2Desc: '연속 경기를 최소화하고 모든 선수가 공평하게 심판을 보도록 대진을 자동 배정합니다.',
    manualS2B3Title: '이미지 및 기록지 저장:',
    manualS2B3Desc: '현황판, 순위표, 심판 기록지를 이미지나 PDF로 저장하여 공유할 수 있습니다.',
    manualSec3Title: '🏆 토너먼트 (본선 대진)',
    manualS3B1Title: '자동 부전승 및 시드 분산:',
    manualS3B1Desc: '2~256명 인원에 맞춰 표준 토너먼트 대진과 부전승을 자동 배치합니다.',
    manualS3B2Title: '리그전 순위 자동 연동:',
    manualS3B2Desc: '예선 리그전 각 조의 상위권/하위권 선수를 불러와 상위부·하위부 본선을 바로 생성합니다.',
    manualS3B3Title: '개별 기록지 및 대진표 출력:',
    manualS3B3Desc: '경기 카드를 눌러 1:1 기록지를 출력하거나 전체 대진표를 이미지·인쇄로 저장합니다.',
    manualS3B4Title: '승자 선택 및 번복:',
    manualS3B4Desc: '승자를 터치하면 다음 라운드로 자동 진출하며, 잘못 누른 경우 다시 터치해 수정할 수 있습니다.',
    manualSec4Title: '👑 최고 관리자 및 권한 체계 안내',
    manualS4B1Title: '최고 관리자 (Super Admin):',
    manualS4B1Desc: '새로운 대회를 생성·삭제할 수 있으며, [운영자 권한 관리] 메뉴에서 운영자·진행자 계정을 발급하거나 일반 가입자에게 권한을 부여/회수할 수 있습니다.',
    manualS4B2Title: '운영자 (Admin):',
    manualS4B2Desc: '선수 등록, 조 편성, 점수 입력, 대진표 생성 등 모든 경기 운영 기능을 실시간으로 수행합니다.',
    manualS4ScorerTitle: '진행자 (Scorer):',
    manualS4ScorerDesc: '선수 관리 DB나 대진표 생성·설정 화면은 열람할 수 없으며, 이미 생성된 리그전 및 토너먼트 경기의 점수·승자 입력 및 수정만 수행합니다.',
    manualS4B3Title: '일반 관전자 (Guest):',
    manualS4B3Desc: '점수 수정이나 설정 변경 권한 없이 진행 상황만 안전하게 실시간 열람합니다.'
  },
  en: {
    appName: 'TT Live Tournament Manager',
    langSwitch: '한국어',
    playerDbBtn: '👥 Shared Player Database',
    leagueBtn: '🔄 League (Group Stage)',
    leagueScoreBtn: '🔄 League (Score Entry)',
    leagueSpectateBtn: '🔄 League Standings (Live View)',
    tournamentBtn: '🏆 Tournament (Knockout)',
    tournamentScoreBtn: '🏆 Tournament (Score Entry)',
    tournamentSpectateBtn: '🏆 Tournament Bracket (Live View)',
    manualBtn: '📖 User Manual',
    backToMain: '← Home',
    backToTournaments: '◀ Tournaments',
    manualTitle: 'User Manual',
    playerManagerTitle: 'Shared Player Database',
    addClubBtn: '+ Club',
    export: 'Export',
    all: 'All',
    defaultClub: 'General',
    addingToClubHint: 'Adding players to [{club}] (Shared across all tournaments).',
    nameInputPlaceholder: 'Player name (e.g. 1John)',
    add: 'Add',
    pasteListBtn: '📋 Bulk Add via Text',
    notice: 'Notice',
    enterName: 'Please enter a name.',
    alreadyRegistered: 'Player already registered.',
    clubCreateHint: 'New club selected. Add a player to create the club.',
    noPlayerImport: 'No players to import.',
    import: 'Import',
    importConfirm: 'Add {count} players?',
    cancel: 'Cancel',
    apply: 'Apply',
    edit: 'Edit',
    delete: 'Delete',
    editPlayerTitle: 'Edit Player Info',
    playerDivisionLabel: 'Division / Class (number, optional)',
    playerDivisionPlaceholder: 'e.g. 1',
    playerNameLabel: 'Player Name',
    playerNameOnlyPlaceholder: 'e.g. John',
    playerClubLabel: 'Club (type or select below)',
    playerClubPlaceholder: 'Club name (leave blank for General)',
    previewDisplayName: 'Preview: [{club}] {name}',
    saveChanges: 'Save',
    exportSelectTitle: 'Select Export Target',
    exportAllPlayers: 'Export All Players',
    pasteListTitle: 'Paste Player List',
    pastePlaceholder: 'One player per line.\ne.g.\n[ClubA] 1John\n2Jane',
    newClubTitle: 'Add New Club',
    clubNamePlaceholder: 'Enter club name',
    error: 'Error',
    delGroup: 'Delete Group',
    noImportData: 'No league standings data found.',
    importSuccess: 'Imported {count} players from league standings.',
    groupRank: 'Group {group} #{rank}',
    minPlayersReq: 'Minimum player count not met.',
    maxPlayersReq: 'Maximum 256 players supported.',
    resetAlertTitle: 'Confirm Reset',
    resetAlertDesc: 'All current matches and scores will be reset.',
    reset: 'Reset',
    needPermission: 'Permission Required',
    permissionDesc: 'Gallery permission is required to save images.',
    saveSuccess: 'Saved',
    saveImageSuccess: 'Image saved to gallery.',
    saveFailed: 'Failed to save.',
    notFinished: 'Final match winner is not decided yet.',
    tourneyResultText: '🏆 [{groupName}] Tournament Results\n🥇 1st: {winner}\n🥈 2nd: {runnerUp}\n🥉 3rd: {thirds}',
    none: 'None',
    backToSetup: '← Setup',
    bracketBoard: '{groupName} Bracket',
    tournamentBracket: '🏆 {groupName} ({size}-Player Bracket)',
    finals: 'Finals',
    roundOf: 'Round of {size}',
    selectSaveOption: 'Select Save Option',
    saveFullImage: 'Save Full Bracket Image',
    selectWinner: 'Select Winner',
    wait: 'Wait',
    waiting: 'Waiting',
    bye: 'BYE',
    tournamentSetupTitle: '{groupName} Setup',
    goToActiveGame: 'Bracket →',
    addGroup: '+ Add Group',
    basicInfo: 'Basic Settings',
    importLeague: 'Import from League',
    manualSelect: 'Manual Setup',
    rankRange: 'Rank Range:',
    toRank: 'rank',
    importBtn: '📥 Import League Results',
    importedCount: 'Imported: {count} players',
    totalPlayers: 'Total Players (2~256)',
    prelimGroups: 'Prelim Groups (for seeding)',
    autoByeInfo: 'Auto Bracket: {size}-draw ({byes} BYEs)',
    seedAssignment: 'Seed Assignment (Optional)',
    seedSlot: 'Seed #{num}',
    unselected: 'Random',
    genBracketBtn: '🏆 Generate Bracket',
    groupNameInputTitle: 'New Group Name',
    groupNamePlaceholder: 'e.g. Group B, Upper',
    matchNumber: 'Match {num} (Ref: {ref})',
    leagueMaxError: 'Max 20 players per group.',
    matchWarningTitle: 'Regenerate Matches',
    matchWarningDesc: 'Existing scores will be cleared. Continue?',
    saveProgressMsg: 'Synced with cloud.',
    leagueRankLine: '#{rank}: {name} ({win}W {lose}L / {pts} pts)',
    leagueResultText: '📊 [{groupName}] League Standings\n{text}',
    saveListEmpty: 'No players to save.',
    warning: 'Warning',
    saveListMax: 'Up to 10 templates allowed.',
    saveListSuccess: 'Player list saved as template.',
    loadGroupSuccess: 'Template loaded.',
    leagueBoardTitle: '📊 {groupName} League Matrix',
    player: 'Player',
    totalPoints: 'Pts',
    matchOrder: 'Match Order',
    prelimBoard: '{groupName} League',
    saveProgress: 'Synced',
    detailedStandings: '🏆 Standings',
    rank: 'Rank',
    name: 'Name',
    winLoss: 'W/L',
    winLossFormat: '{win}W-{lose}L',
    scoreBoard: '📝 Match Scores',
    spectatorScoreBoard: '📝 Live Match Results',
    colorMode: 'Colors',
    sortDefault: 'Order',
    sortName: 'Name',
    sortClass: 'Class',
    saveGrid: 'Save Matrix Image',
    saveStandings: 'Save Standings Image',
    savePrintableScorecards: 'Save All Scorecards',
    saveIndividualScorecards: 'Save Individual Scorecards',
    prelimSetup: 'League Setup',
    summaryBtn: '📊 All Groups',
    loadFromDb: 'Select from Player DB',
    swipeInstruction: '← Swipe and tap players to add',
    noAvailablePlayers: 'No available players.',
    confirmedPlayers: 'Confirmed - {groupName} ({count})',
    noSelectedPlayers: 'Tap players above to add.',
    enterBoardBtn: 'Enter {groupName} Board →',
    resetBoardBtn: 'Reset',
    genMatchesBtn: '🔄 Generate League Matches',
    rankingMethodTitle: 'Ranking Priority',
    rankPoints: 'Points Priority',
    rankWins: 'Wins Priority',
    savedGroupsInfo: 'Saved Templates',
    saveCurrentList: '+ Save Current',
    noSavedGroups: 'No saved templates.',
    template: 'Template {index}',
    load: 'Load',
    summaryTitle: '📊 All Groups Top 3 Summary',
    noDataGroup: 'No matches generated yet.',
    saveImage: 'Save Image',
    integrated: 'Integrated',
    upperBracket: 'Upper',
    lowerBracket: 'Lower',
    matchScorecardTitle: '{groupName} - Match Scorecard',
    matchRefAndTable: 'Ref: {ref} / Table: ________',
    finalScore: 'Final Score',
    finalWinner: 'Final Winner: _________________',
    gameNum: 'Game {num}',
    spectatorBanner: '👀 Live Spectator Mode (Auto-updating)',
    scorerBanner: '📝 Scorer Mode (Live Score Entry Only)',
    adminBanner: '👨‍💻 Operator Mode (Live Collaborative Editing)',
    superAdminBanner: '👑 Super Admin Mode (Live Collaborative Editing)',
    waitingLeagueStart: '⏳ League matches for [{groupName}] have not been generated yet.\nIt will appear automatically once an operator starts it.',
    waitingTourneyStart: '⏳ Tournament bracket for [{groupName}] have not been generated yet.\nIt will appear automatically once an operator creates it.',
    manualSec1Title: '🏟️ Multi-Tournament & Live Spectator',
    manualS1B1Title: 'Independent Tournaments:',
    manualS1B1Desc: 'Select any ongoing tournament from the lobby. Multiple tournaments run independently in real time.',
    manualS1B4Title: 'Guest Spectator View:',
    manualS1B4Desc: 'Guests can enter without logging in to view live league grids, standings, and knockout brackets.',
    manualSec2Title: '👥 Shared Player DB & 🔄 League (Operators)',
    manualS2B0Title: 'Multi-Admin Live Sync:',
    manualS2B0Desc: 'Multiple operators can log in simultaneously and enter scores in real time.',
    manualS2B1Title: 'Shared Global Player DB:',
    manualS2B1Desc: 'Players registered once are shared across all tournaments for group setup and seeding.',
    manualS2B2Title: 'Fair Ref & Rest:',
    manualS2B2Desc: 'Maximizes rest time and distributes referee duties fairly.',
    manualS2B3Title: 'Safe Image Export:',
    manualS2B3Desc: 'Save matrices, standings, and referee scorecards as PNG or PDF.',
    manualSec3Title: '🏆 Tournament',
    manualS3B1Title: 'Auto BYEs & Snake Seed:',
    manualS3B1Desc: 'Creates 8~256 bracket and separates strong players.',
    manualS3B2Title: 'League Integration:',
    manualS3B2Desc: 'Automatically import players based on league rankings to create Upper/Lower brackets.',
    manualS3B3Title: 'Scorecards & Bracket Export:',
    manualS3B3Desc: 'Tap a match to export a 1:1 scorecard or save the entire bracket.',
    manualS3B4Title: 'Winner Selection:',
    manualS3B4Desc: 'Tap winner to advance or modify results anytime.',
    manualSec4Title: '👑 Role & Permission System',
    manualS4B1Title: 'Super Admin:',
    manualS4B1Desc: 'Can create/delete tournaments and create or manage operator/scorer permissions.',
    manualS4B2Title: 'Operator (Admin):',
    manualS4B2Desc: 'Full editing access to players, groups, scores, and brackets in real time.',
    manualS4ScorerTitle: 'Scorer:',
    manualS4ScorerDesc: 'Cannot view Player DB or bracket setup screens; can only enter and modify match scores and winners.',
    manualS4B3Title: 'Spectator (Guest):',
    manualS4B3Desc: 'Read-only live access to boards and brackets without editing risk.'
  }
};

const TranslationContext = createContext();
const AuthContext = createContext();
const TournamentContext = createContext();

// Part 3. 다국어(한/영) 사전 및 전역 Context 끝까지



// Part 4. 루트 App 컴포넌트 — 인증·DB 실시간 동기화 및 로그인/가입 모달
// 주요 내용: 웹 브라우저 스크롤 및 인쇄(@media print) CSS 주입  Firebase Auth 상태 및 userRoles, global/playerDB, 선택된 tournaments/{id} 실시간 구독(onSnapshot)  운영자 로그인 모달(isLoginModal) 및 신규 운영자 계정 신청 화면(isSignupScreen)


function createDefaultLeagueSessions() {
  return [{ id: 'g1', name: '1조', players: [], matches: [], tieBreakers: {} }];
}

function createDefaultTourneySessions(t) {
  return [
    {
      id: 't1',
      name: t('integrated'),
      isActive: false,
      importMode: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 8,
      entryList: [],
      rounds: []
    },
    {
      id: 't2',
      name: t('upperBracket'),
      isActive: false,
      importMode: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 8,
      entryList: [],
      rounds: []
    },
    {
      id: 't3',
      name: t('lowerBracket'),
      isActive: false,
      importMode: false,
      rankStart: '3',
      rankEnd: '4',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 8,
      entryList: [],
      rounds: []
    }
  ];
}

// ==========================================
// 🚀 메인 App 컴포넌트
// ==========================================
export default function App() {
  const [locale, setLocale] = useState('ko');
  const [user, setUser] = useState(null);
  const [userName, setUserName] = useState('');
  const [role, setRole] = useState('guest'); // 'guest' | 'scorer' | 'admin' | 'superadmin'
  const [activeTourneyId, setActiveTourneyId] = useState(null);
  const [showGlobalManual, setShowGlobalManual] = useState(false);
  const [showGlobalPlayerDb, setShowGlobalPlayerDb] = useState(false);

  // 전체 대회 공용 선수 관리 DB 상태 (global/playerDB)
  const [globalPlayers, setGlobalPlayers] = useState([]);
  const [globalDbExists, setGlobalDbExists] = useState(null);

  // 선택된 대회의 실시간 동기화 상태
  const [tourneyName, setTourneyName] = useState('');
  const [leagueSessions, setLeagueSessions] = useState([]);
  const [tourneySessions, setTourneySessions] = useState([]);
  const [rankingSystem, setRankingSystem] = useState('points');
  const [savedTemplates, setSavedTemplates] = useState([]);

  // 공용 운영자 로그인 모달 상태 (로그인 전용)
  const [isLoginModal, setIsLoginModal] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPw, setLoginPw] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // 신규 운영자 계정 등록(권한 신청) 전용 화면 상태
  const [isSignupScreen, setIsSignupScreen] = useState(false);
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPw, setSignupPw] = useState('');
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupError, setSignupError] = useState('');

  const isAdmin = role === 'admin' || role === 'superadmin';
  const isScorer = role === 'scorer';
  const canScore = isAdmin || isScorer;

  const t = useCallback(
    (key, params = {}) => {
      let str = translations[locale][key] || translations['ko'][key] || key;
      Object.keys(params).forEach((k) => {
        str = str.replace(`{${k}}`, params[k]);
      });
      return str;
    },
    [locale]
  );

  // 1. 웹 브라우저 인쇄 & 스크롤 최적화
  useEffect(() => {
    if (Platform.OS === 'web') {
      const style = document.createElement('style');
      style.innerHTML = `
        html, body {
          width: 100%;
          height: 100%;
          margin: 0;
          padding: 0;
          overflow: hidden !important;
        }
        #root {
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          display: flex;
          flex-direction: column;
          overflow: hidden !important;
        }
        input, textarea {
          user-select: auto !important;
          pointer-events: auto !important;
        }
        @media print {
          html, body, #root { position: static; height: auto !important; overflow: visible !important; display: block; }
          div { overflow: visible !important; }
          ::-webkit-scrollbar { display: none; }
        }
      `;
      document.head.appendChild(style);
    }
  }, []);

  // 2. 인증 상태 및 실시간 권한(userRoles) 구독
  useEffect(() => {
    let unsubRole = null;

    const unsubAuth = onAuthStateChanged(auth, async (currentUser) => {
      if (unsubRole) {
        unsubRole();
        unsubRole = null;
      }

      setUser(currentUser);
      if (!currentUser) {
        setRole('guest');
        setUserName('');
        return;
      }

      const emailLower = (currentUser.email || '').toLowerCase();
      if (emailLower === SUPER_ADMIN_EMAIL.toLowerCase()) {
        setRole('superadmin');
        setUserName(currentUser.displayName || '최고관리자');
        setDoc(
          doc(db, 'userRoles', currentUser.uid),
          {
            email: currentUser.email,
            role: 'superadmin',
            updatedAt: serverTimestamp()
          },
          { merge: true }
        ).catch(() => {});
        return;
      }

      const roleDocRef = doc(db, 'userRoles', currentUser.uid);
      unsubRole = onSnapshot(
        roleDocRef,
        (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            setUserName(data.name || currentUser.displayName || '');
            if (data.role === 'superadmin') setRole('superadmin');
            else if (data.role === 'admin') setRole('admin');
            else if (data.role === 'scorer') setRole('scorer');
            else setRole('guest');
          } else {
            setRole('guest');
            setUserName(currentUser.displayName || '');
            setDoc(
              roleDocRef,
              {
                name: currentUser.displayName || '',
                email: currentUser.email,
                role: 'guest',
                createdAt: serverTimestamp()
              },
              { merge: true }
            ).catch(() => {});
          }
        },
        () => {
          setRole('guest');
        }
      );
    });

    return () => {
      if (unsubRole) unsubRole();
      unsubAuth();
    };
  }, []);

  // 3. 전체 대회 공용 선수 관리 DB 실시간 구독 (global/playerDB)
  useEffect(() => {
    const unsubGlobalPlayers = onSnapshot(
      doc(db, 'global', 'playerDB'),
      (docSnap) => {
        if (docSnap.exists()) {
          setGlobalDbExists(true);
          const data = docSnap.data();
          const rawPlayers = Array.isArray(data.players)
            ? data.players
            : data.players
            ? JSON.parse(data.players)
            : [];
          setGlobalPlayers(sortPlayers(rawPlayers));
        } else {
          setGlobalDbExists(false);
          setGlobalPlayers([]);
        }
      },
      (error) => {
        console.warn('Global PlayerDB sync error:', error.message);
      }
    );

    return () => unsubGlobalPlayers();
  }, []);

  // 4. 선택된 대회 데이터 실시간 구독 (onSnapshot)
  useEffect(() => {
    if (!activeTourneyId) {
      setTourneyName('');
      setLeagueSessions([]);
      setTourneySessions([]);
      setRankingSystem('points');
      setSavedTemplates([]);
      return;
    }

    const unsub = onSnapshot(
      doc(db, 'tournaments', activeTourneyId),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          setTourneyName(data.name || '');

          // 기존 대회 문서에만 선수 명단이 있고 공용 DB(global/playerDB)가 아직 없는 경우 최초 1회 자동 이관
          if (globalDbExists === false && isAdmin && data.players) {
            const legacyPlayers = Array.isArray(data.players)
              ? data.players
              : JSON.parse(data.players || '[]');
            if (legacyPlayers.length > 0) {
              setDoc(
                doc(db, 'global', 'playerDB'),
                {
                  players: sortPlayers(legacyPlayers),
                  updatedAt: serverTimestamp()
                },
                { merge: true }
              ).catch(() => {});
            }
          }

          const rawLeague = Array.isArray(data.leagueSessions)
            ? data.leagueSessions
            : data.leagueSessions
            ? JSON.parse(data.leagueSessions)
            : [];
          setLeagueSessions(rawLeague.length > 0 ? rawLeague : createDefaultLeagueSessions());

          const rawTourney = Array.isArray(data.tourneySessions)
            ? data.tourneySessions
            : data.tourneySessions
            ? JSON.parse(data.tourneySessions)
            : [];
          setTourneySessions(rawTourney.length > 0 ? rawTourney : createDefaultTourneySessions(t));

          setRankingSystem(data.rankingSystem || 'points');

          const rawTpl = Array.isArray(data.savedTemplates)
            ? data.savedTemplates
            : data.savedTemplates
            ? JSON.parse(data.savedTemplates)
            : [];
          setSavedTemplates(rawTpl);
        } else {
          setActiveTourneyId(null);
        }
      },
      (error) => {
        console.warn('Tournament sync error:', error.message);
      }
    );

    return () => unsub();
  }, [activeTourneyId, t, globalDbExists, isAdmin]);

  // 5. 전체 공용 선수 DB 업데이트 헬퍼 (운영자/최고관리자 전용 - 진행자 불가)
  const updateGlobalPlayers = useCallback(
    async (list) => {
      const sorted = sortPlayers(list);
      setGlobalPlayers(sorted);
      if (!isAdmin) return;
      try {
        await setDoc(
          doc(db, 'global', 'playerDB'),
          {
            players: sorted,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.error('Firestore global playerDB update error:', e);
        Alert.alert('오류', '공용 선수 DB 저장에 실패했습니다.');
      }
    },
    [isAdmin]
  );

  // 6. 선택된 대회 Firestore 실시간 업데이트 헬퍼 (운영자/최고관리자 및 진행자 점수 저장 허용)
  const updateTourneyField = useCallback(
    async (field, value) => {
      if (!canScore || !activeTourneyId) return;
      try {
        await updateDoc(doc(db, 'tournaments', activeTourneyId), {
          [field]: value,
          updatedAt: serverTimestamp()
        });
      } catch (e) {
        console.error('Firestore update error:', e);
      }
    },
    [canScore, activeTourneyId]
  );

  // 로그인 전용 처리 함수
  const handleLogin = async () => {
    const email = loginEmail.trim();
    if (!email || loginPw.length < 6) {
      setAuthError('올바른 이메일과 6자 이상의 비밀번호를 입력해주세요.');
      return;
    }
    setAuthBusy(true);
    setAuthError('');
    try {
      await signInWithEmailAndPassword(auth, email, loginPw);
      setLoginPw('');
      setIsLoginModal(false);
    } catch (e) {
      setAuthError('로그인 실패: 이메일 또는 비밀번호를 확인해주세요.');
    } finally {
      setAuthBusy(false);
    }
  };

  // 로그인 화면 -> 신규 운영자 계정 등록(권한 신청) 화면 전환
  const openSignupScreen = () => {
    setAuthError('');
    setSignupError('');
    setSignupName('');
    setSignupEmail(loginEmail.trim());
    setSignupPw('');
    setIsLoginModal(false);
    setIsSignupScreen(true);
  };

  // 신규 운영자 계정 등록(권한 신청) 처리 함수
  const handleSignup = async () => {
    const trimmedName = signupName.trim();
    const email = signupEmail.trim();
    if (!trimmedName) {
      setSignupError('이름을 입력해주세요.');
      return;
    }
    if (!email || signupPw.length < 6) {
      setSignupError('올바른 이메일과 6자 이상의 비밀번호를 입력해주세요.');
      return;
    }
    setSignupBusy(true);
    setSignupError('');
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, signupPw);
      await updateProfile(cred.user, { displayName: trimmedName }).catch(() => {});
      const isSuper = email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
      await setDoc(
        doc(db, 'userRoles', cred.user.uid),
        {
          name: trimmedName,
          email,
          role: isSuper ? 'superadmin' : 'guest',
          createdAt: serverTimestamp()
        },
        { merge: true }
      );
      setSignupName('');
      setSignupEmail('');
      setSignupPw('');
      setIsSignupScreen(false);
      Alert.alert(
        '신청 완료',
        isSuper
          ? `${trimmedName}님, 최고 관리자 계정으로 등록되었습니다.`
          : `${trimmedName}님의 신규 계정 등록(권한 신청)이 완료되었습니다.\n최고 관리자가 승인하면 운영자 또는 진행자 권한이 활성화됩니다.`
      );
    } catch (e) {
      setSignupError(`계정 등록 오류: ${e.message}`);
    } finally {
      setSignupBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setShowGlobalPlayerDb(false);
    } catch (e) {}
  };

  return (
    <SafeAreaProvider>
      <TranslationContext.Provider
        value={{ locale, toggleLocale: () => setLocale((l) => (l === 'ko' ? 'en' : 'ko')), t }}
      >
        <AuthContext.Provider
          value={{
            user,
            userName,
            role,
            isAdmin,
            isSuperAdmin: role === 'superadmin',
            isScorer,
            canScore,
            activeTourneyId,
            setActiveTourneyId,
            openLoginModal: () => {
              setAuthError('');
              setIsLoginModal(true);
            },
            logout: handleLogout
          }}
        >
          <TournamentContext.Provider
            value={{
              tourneyName,
              globalPlayers,
              updatePlayers: updateGlobalPlayers,
              leagueSessions,
              updateLeagueSessions: (sessions) => {
                setLeagueSessions(sessions);
                updateTourneyField('leagueSessions', sessions);
              },
              tourneySessions,
              updateTourneySessions: (sessions) => {
                setTourneySessions(sessions);
                updateTourneyField('tourneySessions', sessions);
              },
              rankingSystem,
              updateRankingSystem: (sys) => {
                setRankingSystem(sys);
                updateTourneyField('rankingSystem', sys);
              },
              savedTemplates,
              updateSavedTemplates: (tpls) => {
                setSavedTemplates(tpls);
                updateTourneyField('savedTemplates', tpls);
              }
            }}
          >
            <SafeAreaView style={styles.safeArea}>
              <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                {showGlobalManual ? (
                  <ManualScreen setScreen={() => setShowGlobalManual(false)} />
                ) : showGlobalPlayerDb && isAdmin ? (
                  <PlayerManagerScreen setScreen={() => setShowGlobalPlayerDb(false)} />
                ) : !activeTourneyId ? (
                  <TournamentSelectScreen
                    openManual={() => setShowGlobalManual(true)}
                    openGlobalPlayerDb={() => setShowGlobalPlayerDb(true)}
                  />
                ) : (
                  <MainAppRouter />
                )}
              </KeyboardAvoidingView>

              {/* 🔐 운영자·진행자 로그인 모달 (로그인 전용) */}
              <Modal visible={isLoginModal} transparent animationType="fade">
                <View style={styles.modalBg}>
                  <View style={[styles.modalBox, { padding: 25 }]}>
                    <Text style={[styles.sectionTitle, { fontSize: 18, marginBottom: 8 }]}>🔐 운영자 · 진행자 로그인</Text>
                    <Text style={{ fontSize: 12, color: '#666', marginBottom: 18, lineHeight: 18 }}>
                      일반 관전자는 로그인 없이 대회를 선택해 바로 관람할 수 있습니다. 최고 관리자, 운영자, 진행자만 로그인하세요.
                    </Text>

                    <TextInput
                      style={[
                        styles.input,
                        {
                          flex: 0,
                          width: '100%',
                          marginBottom: 12,
                          backgroundColor: '#f9f9f9',
                          borderRadius: 8,
                          paddingHorizontal: 12
                        }
                      ]}
                      placeholder="이메일 주소"
                      placeholderTextColor="#999"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      value={loginEmail}
                      onChangeText={setLoginEmail}
                    />
                    <TextInput
                      style={[
                        styles.input,
                        {
                          flex: 0,
                          width: '100%',
                          marginBottom: 15,
                          backgroundColor: '#f9f9f9',
                          borderRadius: 8,
                          paddingHorizontal: 12
                        }
                      ]}
                      placeholder="비밀번호 (6자 이상)"
                      placeholderTextColor="#999"
                      secureTextEntry
                      value={loginPw}
                      onChangeText={setLoginPw}
                    />

                    {authError ? (
                      <Text style={{ color: '#EA4335', fontSize: 12, marginBottom: 12 }}>{authError}</Text>
                    ) : null}

                    <TouchableOpacity
                      style={[styles.genBtn, { backgroundColor: '#1A73E8', marginBottom: 14 }]}
                      disabled={authBusy}
                      onPress={handleLogin}
                    >
                      <Text style={styles.genBtnText}>로그인</Text>
                    </TouchableOpacity>

                    <View style={{ borderTopWidth: 1, borderColor: '#eee', paddingTop: 14, marginBottom: 10 }}>
                      <Text style={{ fontSize: 12, color: '#777', textAlign: 'center', marginBottom: 8 }}>
                        운영자·진행자 계정이 없으신가요?
                      </Text>
                      <TouchableOpacity
                        style={[styles.genBtn, { backgroundColor: '#34A853' }]}
                        disabled={authBusy}
                        onPress={openSignupScreen}
                      >
                        <Text style={styles.genBtnText}>신규 계정 등록(권한 신청)</Text>
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                      style={{ backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                      onPress={() => setIsLoginModal(false)}
                    >
                      <Text style={{ fontWeight: 'bold', color: '#333' }}>취소</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </Modal>

              {/* 📝 신규 계정 등록(권한 신청) 전용 화면 */}
              <Modal visible={isSignupScreen} transparent={false} animationType="slide">
                <SafeAreaView style={styles.safeArea}>
                  <KeyboardAvoidingView
                    style={styles.screenContainer}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                  >
                    <View style={styles.header}>
                      <TouchableOpacity
                        onPress={() => {
                          setIsSignupScreen(false);
                          setIsLoginModal(true);
                        }}
                      >
                        <Text style={styles.backBtn}>← 로그인</Text>
                      </TouchableOpacity>
                      <Text style={styles.headerTitle}>신규 계정 등록(권한 신청)</Text>
                      <TouchableOpacity onPress={() => setIsSignupScreen(false)}>
                        <Text style={[styles.backBtn, { color: '#666' }]}>닫기</Text>
                      </TouchableOpacity>
                    </View>

                    <ScrollView
                      contentContainerStyle={{
                        flexGrow: 1,
                        justifyContent: 'center',
                        alignItems: 'center',
                        padding: 20,
                        paddingBottom: 60
                      }}
                      keyboardShouldPersistTaps="handled"
                    >
                      <View
                        style={{
                          width: '100%',
                          maxWidth: 460,
                          backgroundColor: '#fff',
                          padding: 25,
                          borderRadius: 16,
                          borderWidth: 1,
                          borderColor: '#e0e0e0',
                          elevation: 3
                        }}
                      >
                        <Text style={{ fontSize: 36, textAlign: 'center', marginBottom: 10 }}>📝</Text>
                        <Text style={[styles.sectionTitle, { fontSize: 19, textAlign: 'center', marginBottom: 8 }]}>
                          신규 계정 등록(권한 신청)
                        </Text>
                        <Text
                          style={{
                            fontSize: 13,
                            color: '#666',
                            textAlign: 'center',
                            lineHeight: 20,
                            marginBottom: 22
                          }}
                        >
                          이름, 이메일, 비밀번호를 입력하여 계정을 신청하세요.{'\n'}
                          등록 후 최고 관리자가 승인하면 운영자 또는 진행자 권한이 부여됩니다.
                        </Text>

                        <Text style={styles.fieldLabel}>이름</Text>
                        <TextInput
                          style={[
                            styles.input,
                            {
                              flex: 0,
                              width: '100%',
                              marginBottom: 14,
                              backgroundColor: '#f9f9f9',
                              borderRadius: 8,
                              paddingHorizontal: 12
                            }
                          ]}
                          placeholder="이름을 입력하세요 (예: 홍길동)"
                          placeholderTextColor="#999"
                          value={signupName}
                          onChangeText={setSignupName}
                          maxLength={20}
                        />

                        <Text style={styles.fieldLabel}>이메일</Text>
                        <TextInput
                          style={[
                            styles.input,
                            {
                              flex: 0,
                              width: '100%',
                              marginBottom: 14,
                              backgroundColor: '#f9f9f9',
                              borderRadius: 8,
                              paddingHorizontal: 12
                            }
                          ]}
                          placeholder="이메일 주소를 입력하세요"
                          placeholderTextColor="#999"
                          keyboardType="email-address"
                          autoCapitalize="none"
                          value={signupEmail}
                          onChangeText={setSignupEmail}
                        />

                        <Text style={styles.fieldLabel}>비밀번호</Text>
                        <TextInput
                          style={[
                            styles.input,
                            {
                              flex: 0,
                              width: '100%',
                              marginBottom: 18,
                              backgroundColor: '#f9f9f9',
                              borderRadius: 8,
                              paddingHorizontal: 12
                            }
                          ]}
                          placeholder="비밀번호를 입력하세요 (6자 이상)"
                          placeholderTextColor="#999"
                          secureTextEntry
                          value={signupPw}
                          onChangeText={setSignupPw}
                        />

                        {signupError ? (
                          <Text style={{ color: '#EA4335', fontSize: 13, marginBottom: 14 }}>{signupError}</Text>
                        ) : null}

                        <TouchableOpacity
                          style={[styles.genBtn, { backgroundColor: '#34A853', marginBottom: 12 }]}
                          disabled={signupBusy}
                          onPress={handleSignup}
                        >
                          <Text style={styles.genBtnText}>
                            {signupBusy ? '신청 처리 중...' : '신규 계정 등록 신청'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={{
                            backgroundColor: '#eef2f6',
                            padding: 13,
                            borderRadius: 8,
                            alignItems: 'center',
                            borderWidth: 1,
                            borderColor: '#d2e3fc'
                          }}
                          onPress={() => {
                            setIsSignupScreen(false);
                            setIsLoginModal(true);
                          }}
                        >
                          <Text style={{ fontWeight: 'bold', color: '#1A73E8', fontSize: 14 }}>
                            ← 로그인 화면으로 돌아가기
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </ScrollView>
                  </KeyboardAvoidingView>
                </SafeAreaView>
              </Modal>
            </SafeAreaView>
          </TournamentContext.Provider>
        </AuthContext.Provider>
      </TranslationContext.Provider>
    </SafeAreaProvider>
  );
}


// Part 4. 루트 App 컴포넌트 — 인증·DB 실시간 동기화 및 로그인/가입 모달 끝까지



// Part 5. 로비 화면 — 다중 대회 선택 및 최고 관리자 권한 관리
// 주요 내용: 진행 중인 대회 목록 실시간 조회, 새 대회 개설/삭제(최고 관리자 전용) 공용 선수 DB 바로가기 버튼(운영자/최고관리자 전용) 최고 관리자 전용 운영자·진행자 ID 즉시 발급 및 기존 가입자 권한 지정/해제/삭제 모달(showAdminManage)


// ==========================================
// 🚀 화면 1: 다중 대회 선택 로비 및 최고 관리자 권한 관리
// ==========================================
function TournamentSelectScreen({ openManual, openGlobalPlayerDb }) {
  const { t, toggleLocale } = useContext(TranslationContext);
  const { user, userName, role, isAdmin, isSuperAdmin, isScorer, setActiveTourneyId, openLoginModal, logout } =
    useContext(AuthContext);
  const { globalPlayers } = useContext(TournamentContext);

  const [tournaments, setTournaments] = useState([]);
  const [newTourneyName, setNewTourneyName] = useState('');
  const [creatingTourney, setCreatingTourney] = useState(false);

  // 최고 관리자 전용: 운영자·진행자 ID 권한 관리 모달 상태
  const [showAdminManage, setShowAdminManage] = useState(false);
  const [userRolesList, setUserRolesList] = useState([]);
  const [newOpEmail, setNewOpEmail] = useState('');
  const [newOpPw, setNewOpPw] = useState('');
  const [newOpMemo, setNewOpMemo] = useState('');
  const [newOpRole, setNewOpRole] = useState('admin'); // 'admin' | 'scorer'
  const [opCreating, setOpCreating] = useState(false);

  // 실시간 진행 중 대회 목록 구독
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'tournaments'), (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() });
      });
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setTournaments(list);
    });
    return () => unsub();
  }, []);

  // 최고 관리자 권한 관리 모달 열릴 때 전체 사용자/운영자/진행자 목록 실시간 구독
  useEffect(() => {
    if (!isSuperAdmin || !showAdminManage) return;
    const unsub = onSnapshot(collection(db, 'userRoles'), (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() });
      });
      list.sort((a, b) => {
        const order = { superadmin: 0, admin: 1, scorer: 2, guest: 3 };
        return (order[a.role] ?? 4) - (order[b.role] ?? 4);
      });
      setUserRolesList(list);
    });
    return () => unsub();
  }, [isSuperAdmin, showAdminManage]);

  const handleCreateTournament = async () => {
    const trimmed = newTourneyName.trim();
    if (!trimmed || !isSuperAdmin || creatingTourney) return;
    setCreatingTourney(true);
    try {
      await addDoc(collection(db, 'tournaments'), {
        name: trimmed,
        createdAt: Date.now(),
        createdBy: user?.email || '',
        leagueSessions: createDefaultLeagueSessions(),
        tourneySessions: createDefaultTourneySessions(t),
        rankingSystem: 'points',
        savedTemplates: []
      });
      setNewTourneyName('');
    } catch (e) {
      Alert.alert('오류', e.message || '대회 생성에 실패했습니다.');
    } finally {
      setCreatingTourney(false);
    }
  };

  const handleDeleteTournament = (item) => {
    if (!isSuperAdmin) return;
    const executeDelete = async () => {
      try {
        await deleteDoc(doc(db, 'tournaments', item.id));
      } catch (e) {
        Alert.alert('오류', '대회 삭제에 실패했습니다.');
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`'[${item.name}]' 대회를 정말 삭제하시겠습니까?\n해당 대회의 경기 기록이 영구 삭제됩니다. (공용 선수 DB는 유지됩니다)`)) {
        executeDelete();
      }
    } else {
      Alert.alert('대회 삭제', `'[${item.name}]' 대회를 정말 삭제하시겠습니까?\n(공용 선수 DB는 유지됩니다)`, [
        { text: '취소', style: 'cancel' },
        { text: '삭제', style: 'destructive', onPress: executeDelete }
      ]);
    }
  };

  // 최고 관리자 전용: 새 운영자 또는 진행자 계정 직접 발급
  const handleCreateOperatorAccount = async () => {
    const email = newOpEmail.trim();
    if (!email || newOpPw.length < 6) {
      Alert.alert('입력 확인', '이메일과 6자 이상의 초기 비밀번호를 입력해주세요.');
      return;
    }
    setOpCreating(true);
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, email, newOpPw);
      await setDoc(doc(db, 'userRoles', cred.user.uid), {
        name: newOpMemo.trim(),
        email,
        memo: newOpMemo.trim(),
        role: newOpRole,
        createdAt: serverTimestamp()
      });
      await signOut(secondaryAuth);
      const createdRoleLabel = newOpRole === 'scorer' ? '진행자' : '운영자';
      setNewOpEmail('');
      setNewOpPw('');
      setNewOpMemo('');
      Alert.alert('발급 완료', `[${email}] ${createdRoleLabel} 계정이 생성되었습니다.`);
    } catch (e) {
      Alert.alert('계정 생성 오류', e.message);
    } finally {
      setOpCreating(false);
    }
  };

  // 최고 관리자 전용: 기존 계정의 권한 지정 ('admin' | 'scorer' | 'guest')
  const handleSetUserRole = async (targetUser, nextRole) => {
    if (!isSuperAdmin || targetUser.role === 'superadmin' || targetUser.role === nextRole) return;
    try {
      await updateDoc(doc(db, 'userRoles', targetUser.id), {
        role: nextRole,
        updatedAt: serverTimestamp()
      });
    } catch (e) {
      Alert.alert('오류', '권한 변경에 실패했습니다.');
    }
  };

  const handleRemoveUserRoleDoc = async (targetUser) => {
    if (!isSuperAdmin || targetUser.role === 'superadmin') return;
    const run = async () => {
      try {
        await deleteDoc(doc(db, 'userRoles', targetUser.id));
      } catch (e) {}
    };
    if (Platform.OS === 'web') {
      if (window.confirm(`[${targetUser.email}] 항목을 권한 목록에서 삭제하시겠습니까?`)) run();
    } else {
      Alert.alert('목록 삭제', `[${targetUser.email}] 항목을 삭제하시겠습니까?`, [
        { text: '취소', style: 'cancel' },
        { text: '삭제', style: 'destructive', onPress: run }
      ]);
    }
  };

  const displayIdentity = userName ? `${userName} · ${user?.email}` : user?.email;

  return (
    <View style={styles.screenContainer}>
      {/* 상단 바 */}
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          {!user ? (
            <TouchableOpacity style={styles.smallBadge} onPress={openLoginModal}>
              <Text style={{ color: '#1A73E8', fontWeight: 'bold', fontSize: 13 }}>🔐 운영자 · 진행자 로그인</Text>
            </TouchableOpacity>
          ) : (
            <>
              <View
                style={[
                  styles.smallBadge,
                  {
                    backgroundColor:
                      role === 'superadmin'
                        ? '#FFF8E1'
                        : role === 'admin'
                        ? '#EAF3DE'
                        : role === 'scorer'
                        ? '#E0F2F1'
                        : '#f0f0f0',
                    borderColor:
                      role === 'superadmin'
                        ? '#FBC02D'
                        : role === 'admin'
                        ? '#81C784'
                        : role === 'scorer'
                        ? '#4DB6AC'
                        : '#ccc'
                  }
                ]}
              >
                <Text
                  style={{
                    fontWeight: 'bold',
                    fontSize: 12,
                    color:
                      role === 'superadmin'
                        ? '#F57F17'
                        : role === 'admin'
                        ? '#2E7D32'
                        : role === 'scorer'
                        ? '#00695C'
                        : '#666'
                  }}
                >
                  {role === 'superadmin'
                    ? `👑 최고관리자 (${displayIdentity})`
                    : role === 'admin'
                    ? `👨‍💻 운영자 (${displayIdentity})`
                    : role === 'scorer'
                    ? `📝 진행자 (${displayIdentity})`
                    : `👀 승인대기 (${displayIdentity})`}
                </Text>
              </View>

              {isSuperAdmin && (
                <TouchableOpacity
                  style={[styles.smallBadge, { backgroundColor: '#E8F0FE', borderColor: '#1A73E8' }]}
                  onPress={() => setShowAdminManage(true)}
                >
                  <Text style={{ color: '#1A73E8', fontWeight: 'bold', fontSize: 12 }}>⚙️ 운영자·진행자 권한 관리</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[styles.smallBadge, { backgroundColor: '#fdeeea', borderColor: '#f5c6cb' }]}
                onPress={logout}
              >
                <Text style={{ color: '#EA4335', fontWeight: 'bold', fontSize: 12 }}>로그아웃</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity style={styles.smallBadge} onPress={openManual}>
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#555' }}>📖 설명서</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.smallBadge} onPress={toggleLocale}>
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>🌐 {t('langSwitch')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, alignItems: 'center', paddingBottom: 60 }}>
        <Text style={styles.mainLogo}>🏓</Text>
        <Text style={[styles.mainTitle, { marginBottom: 8 }]}>{t('appName')}</Text>
        <Text style={{ fontSize: 14, color: '#666', marginBottom: 22, textAlign: 'center' }}>
          참가 또는 실시간 관전할 대회를 선택해주세요
        </Text>

        {/* 운영자/최고관리자 전용: 로비에서 공용 선수 DB 바로 관리 (진행자·일반 관전자는 숨김) */}
        {isAdmin && (
          <View style={{ width: '100%', maxWidth: 560, marginBottom: 14 }}>
            <TouchableOpacity
              style={[styles.menuBtn, { backgroundColor: '#34A853', marginBottom: 0, paddingVertical: 15 }]}
              onPress={openGlobalPlayerDb}
            >
              <Text style={[styles.menuBtnText, { fontSize: 16 }]}>
                👥 전체 대회 공용 선수 관리 DB ({globalPlayers.length}명 등록됨)
              </Text>
            </TouchableOpacity>
          </View>
        )}

        <View
          style={{
            width: '100%',
            maxWidth: 560,
            backgroundColor: '#fff',
            padding: 20,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: '#e0e0e0',
            elevation: 2
          }}
        >
          <Text style={[styles.sectionTitle, { textAlign: 'center', fontSize: 17, marginBottom: 18 }]}>
            🏟️ 진행 중인 대회 목록 ({tournaments.length})
          </Text>

          {tournaments.length === 0 ? (
            <View style={{ paddingVertical: 30, alignItems: 'center' }}>
              <Text style={{ color: '#888', fontSize: 14, textAlign: 'center', lineHeight: 22 }}>
                현재 개설된 대회가 없습니다.
                {isSuperAdmin ? '\n아래에서 새 대회를 생성해주세요.' : '\n최고 관리자가 대회를 개설하면 목록에 표시됩니다.'}
              </Text>
            </View>
          ) : (
            tournaments.map((item) => {
              const lCount = Array.isArray(item.leagueSessions)
                ? item.leagueSessions.length
                : typeof item.leagueSessions === 'string'
                ? JSON.parse(item.leagueSessions || '[]').length
                : 0;

              return (
                <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
                  <TouchableOpacity
                    style={[
                      styles.menuBtn,
                      {
                        flex: 1,
                        marginBottom: 0,
                        paddingVertical: 16,
                        paddingHorizontal: 18,
                        backgroundColor: '#1A73E8'
                      }
                    ]}
                    onPress={() => setActiveTourneyId(item.id)}
                  >
                    <Text style={[styles.menuBtnText, { fontSize: 17, textAlign: 'left' }]}>🏆 {item.name}</Text>
                    <Text style={{ color: '#dce8fc', fontSize: 12, marginTop: 4 }}>
                      {isAdmin ? `공용 선수 DB ${globalPlayers.length}명 · ` : ''}예선 {lCount}개 조 ·{' '}
                      {isAdmin
                        ? '운영 관리 입장 →'
                        : isScorer
                        ? '점수 입력 입장 →'
                        : '실시간 관전 입장 →'}
                    </Text>
                  </TouchableOpacity>

                  {isSuperAdmin && (
                    <TouchableOpacity
                      onPress={() => handleDeleteTournament(item)}
                      style={{
                        backgroundColor: '#EA4335',
                        paddingVertical: 18,
                        paddingHorizontal: 14,
                        borderRadius: 12,
                        marginLeft: 8
                      }}
                    >
                      <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 13 }}>삭제</Text>
                    </TouchableOpacity>
                  )}
                </View>
              );
            })
          )}

          {isSuperAdmin && (
            <View style={{ marginTop: 20, borderTopWidth: 1, borderColor: '#eee', paddingTop: 18 }}>
              <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#333', marginBottom: 10 }}>
                ➕ 새 대회 개설 (최고 관리자 전용)
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <TextInput
                  style={[
                    styles.input,
                    { flex: 1, backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginRight: 8 }
                  ]}
                  placeholder="예: 제15회 부여군수배 탁구대회"
                  placeholderTextColor="#999"
                  value={newTourneyName}
                  onChangeText={setNewTourneyName}
                />
                <TouchableOpacity
                  style={[styles.addBtn, { height: 45, paddingHorizontal: 18 }]}
                  disabled={creatingTourney}
                  onPress={handleCreateTournament}
                >
                  <Text style={styles.addBtnText}>대회 생성</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </ScrollView>

      {/* 👑 최고 관리자 전용: 운영자·진행자 ID 권한 관리 모달 */}
      <Modal visible={showAdminManage} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { maxWidth: 540, maxHeight: '88%', padding: 22 }]}>
            <Text style={[styles.sectionTitle, { fontSize: 18, marginBottom: 6 }]}>👑 운영자 · 진행자 ID 및 권한 관리</Text>
            <Text style={{ fontSize: 12, color: '#666', marginBottom: 14, lineHeight: 18 }}>
              • <Text style={{ fontWeight: 'bold', color: '#2E7D32' }}>운영자</Text>: 선수 DB, 조 편성, 대진표 생성 및 점수 입력 전체 권한{'\n'}
              • <Text style={{ fontWeight: 'bold', color: '#00695C' }}>진행자</Text>: 선수 DB·대진표 생성 불가, 경기 점수 및 승자 입력·수정 전용
            </Text>

            {/* 새 운영자·진행자 계정 직접 발급 영역 */}
            <View
              style={{
                backgroundColor: '#f4f7fb',
                padding: 14,
                borderRadius: 10,
                marginBottom: 16,
                borderWidth: 1,
                borderColor: '#d2e3fc'
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1A73E8', marginBottom: 8 }}>
                1. 새 운영자 · 진행자 ID 즉시 발급
              </Text>

              {/* 발급 권한 선택 */}
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                <TouchableOpacity
                  onPress={() => setNewOpRole('admin')}
                  style={{
                    flex: 1,
                    paddingVertical: 8,
                    borderRadius: 8,
                    borderWidth: 1.5,
                    borderColor: newOpRole === 'admin' ? '#2E7D32' : '#ccc',
                    backgroundColor: newOpRole === 'admin' ? '#EAF3DE' : '#fff',
                    alignItems: 'center'
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: newOpRole === 'admin' ? '#2E7D32' : '#666' }}>
                    👨‍💻 운영자 (전체 운영)
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setNewOpRole('scorer')}
                  style={{
                    flex: 1,
                    paddingVertical: 8,
                    borderRadius: 8,
                    borderWidth: 1.5,
                    borderColor: newOpRole === 'scorer' ? '#00695C' : '#ccc',
                    backgroundColor: newOpRole === 'scorer' ? '#E0F2F1' : '#fff',
                    alignItems: 'center'
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: newOpRole === 'scorer' ? '#00695C' : '#666' }}>
                    📝 진행자 (점수 입력 전용)
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                <TextInput
                  style={[
                    styles.input,
                    { flex: 1, minHeight: 38, backgroundColor: '#fff', borderRadius: 6, paddingHorizontal: 10, marginRight: 0 }
                  ]}
                  placeholder="이메일 주소"
                  placeholderTextColor="#999"
                  autoCapitalize="none"
                  value={newOpEmail}
                  onChangeText={setNewOpEmail}
                />
                <TextInput
                  style={[
                    styles.input,
                    { flex: 1, minHeight: 38, backgroundColor: '#fff', borderRadius: 6, paddingHorizontal: 10, marginRight: 0 }
                  ]}
                  placeholder="초기 비밀번호(6자+)"
                  placeholderTextColor="#999"
                  secureTextEntry
                  value={newOpPw}
                  onChangeText={setNewOpPw}
                />
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  style={[
                    styles.input,
                    { flex: 1, minHeight: 38, backgroundColor: '#fff', borderRadius: 6, paddingHorizontal: 10, marginRight: 0 }
                  ]}
                  placeholder="담당자 이름/메모 (예: 홍길동 / 1코트)"
                  placeholderTextColor="#999"
                  value={newOpMemo}
                  onChangeText={setNewOpMemo}
                />
                <TouchableOpacity
                  style={[
                    styles.addBtn,
                    { height: 38, backgroundColor: newOpRole === 'scorer' ? '#00897B' : '#34A853' }
                  ]}
                  disabled={opCreating}
                  onPress={handleCreateOperatorAccount}
                >
                  <Text style={styles.addBtnText}>계정 생성</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* 등록된 사용자 목록 및 권한 지정 */}
            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#333', marginBottom: 8 }}>
              2. 등록된 계정 권한 목록 ({userRolesList.length}명)
            </Text>
            <ScrollView style={{ maxHeight: 280, marginBottom: 15 }}>
              {userRolesList.map((uItem) => {
                const isItemSuper = uItem.role === 'superadmin';
                const isItemAdmin = uItem.role === 'admin';
                const isItemScorer = uItem.role === 'scorer';
                const isItemGuest = !isItemSuper && !isItemAdmin && !isItemScorer;
                const displayName = uItem.name || uItem.memo || '';
                return (
                  <View
                    key={uItem.id}
                    style={{
                      paddingVertical: 10,
                      paddingHorizontal: 10,
                      borderBottomWidth: 1,
                      borderColor: '#eee',
                      backgroundColor: isItemSuper ? '#FFFDE7' : '#fff'
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#333' }}>
                          {displayName ? `${displayName} (${uItem.email})` : uItem.email}
                        </Text>
                        <Text
                          style={{
                            fontSize: 11,
                            marginTop: 2,
                            fontWeight: '600',
                            color: isItemSuper
                              ? '#F57F17'
                              : isItemAdmin
                              ? '#2E7D32'
                              : isItemScorer
                              ? '#00695C'
                              : '#666'
                          }}
                        >
                          {isItemSuper
                            ? '👑 최고 관리자 (변경 불가)'
                            : isItemAdmin
                            ? '👨‍💻 운영자 (전체 편집 권한)'
                            : isItemScorer
                            ? '📝 진행자 (점수 입력·수정 전용)'
                            : '👀 일반/승인대기 (관전 전용)'}
                          {uItem.memo && uItem.memo !== displayName ? ` · ${uItem.memo}` : ''}
                        </Text>
                      </View>

                      {!isItemSuper && (
                        <TouchableOpacity
                          onPress={() => handleRemoveUserRoleDoc(uItem)}
                          style={{
                            paddingVertical: 5,
                            paddingHorizontal: 8,
                            borderRadius: 6,
                            backgroundColor: '#fdeeea'
                          }}
                        >
                          <Text style={{ color: '#EA4335', fontSize: 11, fontWeight: 'bold' }}>삭제</Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    {!isItemSuper && (
                      <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
                        <TouchableOpacity
                          onPress={() => handleSetUserRole(uItem, 'admin')}
                          style={{
                            flex: 1,
                            paddingVertical: 6,
                            borderRadius: 6,
                            alignItems: 'center',
                            backgroundColor: isItemAdmin ? '#2E7D32' : '#f0f0f0',
                            borderWidth: 1,
                            borderColor: isItemAdmin ? '#2E7D32' : '#ddd'
                          }}
                        >
                          <Text style={{ color: isItemAdmin ? '#fff' : '#555', fontSize: 11, fontWeight: 'bold' }}>
                            운영자
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          onPress={() => handleSetUserRole(uItem, 'scorer')}
                          style={{
                            flex: 1,
                            paddingVertical: 6,
                            borderRadius: 6,
                            alignItems: 'center',
                            backgroundColor: isItemScorer ? '#00897B' : '#f0f0f0',
                            borderWidth: 1,
                            borderColor: isItemScorer ? '#00897B' : '#ddd'
                          }}
                        >
                          <Text style={{ color: isItemScorer ? '#fff' : '#555', fontSize: 11, fontWeight: 'bold' }}>
                            진행자
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          onPress={() => handleSetUserRole(uItem, 'guest')}
                          style={{
                            flex: 1,
                            paddingVertical: 6,
                            borderRadius: 6,
                            alignItems: 'center',
                            backgroundColor: isItemGuest ? '#757575' : '#f0f0f0',
                            borderWidth: 1,
                            borderColor: isItemGuest ? '#757575' : '#ddd'
                          }}
                        >
                          <Text style={{ color: isItemGuest ? '#fff' : '#555', fontSize: 11, fontWeight: 'bold' }}>
                            관전(해제)
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                );
              })}
            </ScrollView>

            <TouchableOpacity
              style={{ backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
              onPress={() => setShowAdminManage(false)}
            >
              <Text style={{ fontWeight: 'bold', color: '#333' }}>닫기</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Part 5. 로비 화면 — 다중 대회 선택 및 최고 관리자 권한 관리 끝까지



// Part 6. 대회 내부 라우터, 홈 대시보드 및 사용 설명서
// 주요 내용: 대회 입장 후 화면 전환 라우터(MainAppRouter) 대회 메인 대시보드 및 권한 배너 표시(HomeScreen) 4개 섹션으로 구성된 앱 사용 설명서(ManualScreen)



// ==========================================
// 🚀 화면 2: 선택된 대회 내부 라우터 및 대시보드
// ==========================================
function MainAppRouter() {
  const [currentScreen, setCurrentScreen] = useState('Home');
  const { isAdmin } = useContext(AuthContext);

  useEffect(() => {
    if (!isAdmin && currentScreen === 'PlayerManager') {
      setCurrentScreen('Home');
    }
  }, [isAdmin, currentScreen]);

  return (
    <>
      {currentScreen === 'Home' && <HomeScreen setScreen={setCurrentScreen} />}
      {currentScreen === 'PlayerManager' && isAdmin && <PlayerManagerScreen setScreen={setCurrentScreen} />}
      {currentScreen === 'League' && <LeagueScreen setScreen={setCurrentScreen} />}
      {currentScreen === 'Tournament' && <TournamentScreen setScreen={setCurrentScreen} />}
      {currentScreen === 'Manual' && <ManualScreen setScreen={setCurrentScreen} />}
    </>
  );
}

function HomeScreen({ setScreen }) {
  const { t, toggleLocale } = useContext(TranslationContext);
  const { user, role, isAdmin, isScorer, setActiveTourneyId, openLoginModal, logout } = useContext(AuthContext);
  const { tourneyName } = useContext(TournamentContext);

  return (
    <View style={styles.homeContainer}>
      <TouchableOpacity
        style={[styles.langSwitchBtn, { left: 20, right: undefined }]}
        onPress={() => setActiveTourneyId(null)}
      >
        <Text style={styles.langSwitchText}>{t('backToTournaments')}</Text>
      </TouchableOpacity>

      <View style={{ position: 'absolute', top: 20, right: 20, flexDirection: 'row', gap: 8 }}>
        {!user ? (
          <TouchableOpacity style={styles.langSwitchBtnInline} onPress={openLoginModal}>
            <Text style={[styles.langSwitchText, { color: '#1A73E8' }]}>🔐 운영자 · 진행자 로그인</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.langSwitchBtnInline, { backgroundColor: '#fdeeea', borderColor: '#f5c6cb' }]}
            onPress={logout}
          >
            <Text style={[styles.langSwitchText, { color: '#EA4335' }]}>로그아웃</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.langSwitchBtnInline} onPress={toggleLocale}>
          <Text style={styles.langSwitchText}>🌐 {t('langSwitch')}</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.mainLogo}>🏓</Text>
      <Text style={[styles.mainTitle, { marginBottom: 12, textAlign: 'center' }]}>[{tourneyName}]</Text>

      <View
        style={{
          paddingVertical: 6,
          paddingHorizontal: 14,
          borderRadius: 20,
          backgroundColor: isAdmin ? '#EAF3DE' : isScorer ? '#E0F2F1' : '#FFF3E0',
          borderWidth: 1,
          borderColor: isAdmin ? '#81C784' : isScorer ? '#4DB6AC' : '#FFB74D',
          marginBottom: 28
        }}
      >
        <Text
          style={{
            fontSize: 13,
            fontWeight: 'bold',
            color: isAdmin ? '#2E7D32' : isScorer ? '#00695C' : '#E65100'
          }}
        >
          {role === 'superadmin'
            ? t('superAdminBanner')
            : isAdmin
            ? t('adminBanner')
            : isScorer
            ? t('scorerBanner')
            : t('spectatorBanner')}
        </Text>
      </View>

      <View style={{ width: '100%', maxWidth: 480, marginBottom: 25 }}>
        {isAdmin && (
          <TouchableOpacity style={styles.menuBtn} onPress={() => setScreen('PlayerManager')}>
            <Text style={styles.menuBtnText}>{t('playerDbBtn')}</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={[styles.menuBtn, { backgroundColor: '#1A73E8' }]} onPress={() => setScreen('League')}>
          <Text style={styles.menuBtnText}>
            {isAdmin ? t('leagueBtn') : isScorer ? t('leagueScoreBtn') : t('leagueSpectateBtn')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.menuBtn, { backgroundColor: '#FBBC04' }]}
          onPress={() => setScreen('Tournament')}
        >
          <Text style={styles.menuBtnText}>
            {isAdmin ? t('tournamentBtn') : isScorer ? t('tournamentScoreBtn') : t('tournamentSpectateBtn')}
          </Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={[styles.manualMenuBtn, { maxWidth: 480 }]} onPress={() => setScreen('Manual')}>
        <Text style={styles.manualMenuBtnText}>{t('manualBtn')}</Text>
      </TouchableOpacity>
    </View>
  );
}

// ==========================================
// 📖 사용 설명서 화면
// ==========================================
function ManualScreen({ setScreen }) {
  const { t, locale } = useContext(TranslationContext);
  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('manualTitle')}</Text>
        <View style={{ width: 50 }} />
      </View>
      <ScrollView contentContainerStyle={styles.manualContent} showsVerticalScrollIndicator={false}>
        <View style={styles.manualSection}>
          <Text style={styles.manualSectionTitle}>{t('manualSec1Title')}</Text>
          <View style={styles.manualBox}>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS1B1Title')}</Text> {t('manualS1B1Desc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS1B4Title')}</Text> {t('manualS1B4Desc')}
            </Text>
          </View>
        </View>
        <View style={styles.manualSection}>
          <Text style={styles.manualSectionTitle}>{t('manualSec2Title')}</Text>
          <View style={styles.manualBox}>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS2B0Title')}</Text> {t('manualS2B0Desc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS2B1Title')}</Text> {t('manualS2B1Desc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS2B2Title')}</Text> {t('manualS2B2Desc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS2B3Title')}</Text> {t('manualS2B3Desc')}
            </Text>
          </View>
        </View>
        <View style={styles.manualSection}>
          <Text style={styles.manualSectionTitle}>{t('manualSec3Title')}</Text>
          <View style={styles.manualBox}>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS3B1Title')}</Text> {t('manualS3B1Desc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS3B2Title')}</Text> {t('manualS3B2Desc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS3B3Title')}</Text> {t('manualS3B3Desc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS3B4Title')}</Text> {t('manualS3B4Desc')}
            </Text>
          </View>
        </View>

        <View style={styles.manualSection}>
          <Text style={[styles.manualSectionTitle, { color: '#EA4335', borderColor: '#EA4335' }]}>
            {t('manualSec4Title')}
          </Text>
          <View style={[styles.manualBox, { borderColor: '#fdeeea', backgroundColor: '#fffcfb' }]}>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS4B1Title')}</Text> {t('manualS4B1Desc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={[styles.boldText, { color: '#EA4335' }]}>{t('manualS4B2Title')}</Text>{' '}
              {t('manualS4B2Desc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={[styles.boldText, { color: '#00695C' }]}>{t('manualS4ScorerTitle')}</Text>{' '}
              {t('manualS4ScorerDesc')}
            </Text>
            <Text style={styles.manualText}>
              • <Text style={styles.boldText}>{t('manualS4B3Title')}</Text> {t('manualS4B3Desc')}
            </Text>
          </View>
        </View>

        <View style={{ marginTop: 20, alignItems: 'center', paddingBottom: 20 }}>
          <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#1A73E8', textAlign: 'center' }}>
            {locale === 'en'
              ? 'Created by: Gyuam TT Club Cheongmasanseong, Buyeo-gun, South Korea'
              : '만든이: 대한민국 충청남도 부여군 규암탁구동호회 청마산성'}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

// Part 6. 대회 내부 라우터, 홈 대시보드 및 사용 설명서 끝까지



// Part 7. 전체 대회 공용 선수 관리 DB 화면 
// 주요 내용: 클럽(소속)별 필터 탭 및 새 클럽 생성(isAddClubModal) 선수 개별 등록/수정/삭제(addPlayer, openEditModal, handleSaveEditPlayer, renderPlayerItem) 텍스트 붙여넣기 일괄 등록(handleImport) 및 클럽별/전체 명단 공유(handleExportTarget)


// ==========================================
// 👥 선수 관리 DB (전체 대회 공용 - 운영자/최고관리자 전용)
// ==========================================
function PlayerManagerScreen({ setScreen }) {
  const { t } = useContext(TranslationContext);
  const { activeTourneyId } = useContext(AuthContext);
  const {
    globalPlayers,
    updatePlayers,
    leagueSessions,
    updateLeagueSessions,
    tourneySessions,
    updateTourneySessions,
    savedTemplates,
    updateSavedTemplates
  } = useContext(TournamentContext);

  const [name, setName] = useState('');
  const [selectedClub, setSelectedClub] = useState(null);
  const [isAddClubModal, setIsAddClubModal] = useState(false);
  const [newClubName, setNewClubName] = useState('');
  const [importText, setImportText] = useState('');
  const [isImportModal, setIsImportModal] = useState(false);
  const [isExportModal, setIsExportModal] = useState(false);

  // 선수 정보 수정 모달 상태
  const [editingPlayer, setEditingPlayer] = useState(null);
  const [editDivision, setEditDivision] = useState('');
  const [editPlayerName, setEditPlayerName] = useState('');
  const [editClub, setEditClub] = useState('');

  const clubs = useMemo(() => {
    const set = new Set(globalPlayers.map((p) => p.club || DEFAULT_CLUB_KEY));
    return [...set].sort();
  }, [globalPlayers]);

  const displayedPlayers = useMemo(() => {
    if (!selectedClub) return globalPlayers;
    return globalPlayers.filter((p) => p.club === selectedClub);
  }, [globalPlayers, selectedClub]);

  const addPlayer = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      Alert.alert(t('notice'), t('enterName'));
      return;
    }
    const isDuplicate = globalPlayers.some((p) => normalizeName(p) === normalizeName(trimmed));
    if (isDuplicate) {
      Alert.alert(t('notice'), t('alreadyRegistered'));
      return;
    }
    updatePlayers([...globalPlayers, { name: trimmed, club: selectedClub || DEFAULT_CLUB_KEY }]);
    setName('');
  };

  // 선수 수정 모달 열기 (기존 이름에서 부수 숫자와 순수 이름 분리)
  const openEditModal = (player) => {
    const rawName = String(player?.name || '').trim();
    const match = rawName.match(/^(\d+)\s*(.+)$/);
    if (match) {
      setEditDivision(match[1]);
      setEditPlayerName(match[2]);
    } else {
      setEditDivision('');
      setEditPlayerName(rawName);
    }
    setEditClub(!player?.club || player.club === DEFAULT_CLUB_KEY ? '' : player.club);
    setEditingPlayer(player);
  };

  // 수정된 선수 정보 저장 및 현재 대회 데이터 동기화
  const handleSaveEditPlayer = () => {
    if (!editingPlayer) return;
    const rawNameInput = editPlayerName.trim();
    if (!rawNameInput) {
      Alert.alert(t('notice'), t('enterName'));
      return;
    }

    const cleanDivision = editDivision.trim();
    const pureName = cleanDivision ? rawNameInput.replace(/^\d+\s*/, '') : rawNameInput;
    if (!pureName) {
      Alert.alert(t('notice'), t('enterName'));
      return;
    }

    const finalName = cleanDivision ? `${cleanDivision}${pureName}` : pureName;
    const trimmedClub = editClub.trim();
    const finalClub = !trimmedClub || trimmedClub === t('defaultClub') ? DEFAULT_CLUB_KEY : trimmedClub;

    const isDuplicate = globalPlayers.some(
      (p) => p.name !== editingPlayer.name && normalizeName(p) === normalizeName(finalName)
    );
    if (isDuplicate) {
      Alert.alert(t('notice'), t('alreadyRegistered'));
      return;
    }

    const oldName = editingPlayer.name;
    const updatedGlobal = globalPlayers.map((p) =>
      p.name === oldName ? { ...p, name: finalName, club: finalClub, division: cleanDivision } : p
    );
    updatePlayers(updatedGlobal);

    // 이름(또는 부수)이 변경된 경우 현재 입장한 대회의 리그전·토너먼트·템플릿 데이터에도 반영
    if (oldName !== finalName && activeTourneyId) {
      if (Array.isArray(leagueSessions) && leagueSessions.length > 0) {
        let leagueChanged = false;
        const nextLeague = leagueSessions.map((s) => {
          const hasInPlayers = (s.players || []).includes(oldName);
          const hasInMatches = (s.matches || []).some(
            (m) => m.p1 === oldName || m.p2 === oldName || m.referee === oldName
          );
          const hasInTie = s.tieBreakers && Object.prototype.hasOwnProperty.call(s.tieBreakers, oldName);
          if (!hasInPlayers && !hasInMatches && !hasInTie) return s;

          leagueChanged = true;
          const nextPlayers = sortPlayers(
            (s.players || []).map((n) => (n === oldName ? finalName : n))
          );
          const nextMatches = (s.matches || []).map((m) => ({
            ...m,
            p1: m.p1 === oldName ? finalName : m.p1,
            p2: m.p2 === oldName ? finalName : m.p2,
            referee: m.referee === oldName ? finalName : m.referee
          }));
          const nextTieBreakers = { ...(s.tieBreakers || {}) };
          if (hasInTie) {
            nextTieBreakers[finalName] = nextTieBreakers[oldName];
            delete nextTieBreakers[oldName];
          }
          return { ...s, players: nextPlayers, matches: nextMatches, tieBreakers: nextTieBreakers };
        });
        if (leagueChanged) updateLeagueSessions(nextLeague);
      }

      if (Array.isArray(tourneySessions) && tourneySessions.length > 0) {
        let tourneyChanged = false;
        const nextTourney = tourneySessions.map((s) => {
          const hasImported = (s.importedPlayers || []).includes(oldName);
          const hasSeed = s.seeds && Object.values(s.seeds).includes(oldName);
          const hasEntry = (s.entryList || []).includes(oldName);
          const hasRound = (s.rounds || []).some((r) =>
            r.some((m) => m && (m.p1 === oldName || m.p2 === oldName || m.winner === oldName))
          );
          if (!hasImported && !hasSeed && !hasEntry && !hasRound) return s;

          tourneyChanged = true;
          const nextImported = s.importedPlayers
            ? s.importedPlayers.map((n) => (n === oldName ? finalName : n))
            : null;
          const nextSeeds = { ...(s.seeds || {}) };
          Object.keys(nextSeeds).forEach((k) => {
            if (nextSeeds[k] === oldName) nextSeeds[k] = finalName;
          });
          const nextEntry = (s.entryList || []).map((n) => (n === oldName ? finalName : n));
          const nextRounds = (s.rounds || []).map((r) =>
            r.map((m) =>
              !m
                ? m
                : {
                    ...m,
                    p1: m.p1 === oldName ? finalName : m.p1,
                    p2: m.p2 === oldName ? finalName : m.p2,
                    winner: m.winner === oldName ? finalName : m.winner
                  }
            )
          );
          return {
            ...s,
            importedPlayers: nextImported,
            seeds: nextSeeds,
            entryList: nextEntry,
            rounds: nextRounds
          };
        });
        if (tourneyChanged) updateTourneySessions(nextTourney);
      }

      if (Array.isArray(savedTemplates) && savedTemplates.length > 0) {
        let tplChanged = false;
        const nextTemplates = savedTemplates.map((tpl) => {
          if (!(tpl.players || []).includes(oldName)) return tpl;
          tplChanged = true;
          return {
            ...tpl,
            players: sortPlayers(tpl.players.map((n) => (n === oldName ? finalName : n)))
          };
        });
        if (tplChanged) updateSavedTemplates(nextTemplates);
      }
    }

    setEditingPlayer(null);
  };

  const addClub = () => {
    const trimmed = newClubName.trim();
    if (!trimmed || clubs.includes(trimmed)) return;
    setSelectedClub(trimmed);
    setNewClubName('');
    setIsAddClubModal(false);
    Alert.alert(t('notice'), t('clubCreateHint'));
  };

  const handleExportTarget = async (targetClub) => {
    const listToExport = targetClub === 'ALL' ? globalPlayers : globalPlayers.filter((p) => p.club === targetClub);
    if (listToExport.length === 0) return;
    const exportText = listToExport.map((p) => `[${getDisplayClubName(p.club, t)}] ${p.name}`).join('\n');
    try {
      await Share.share({ message: `[Player List - 전체 공용]\n${exportText}` });
      setIsExportModal(false);
    } catch (e) {}
  };

  const handleImport = () => {
    const rawLines = importText
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s !== '' && !s.startsWith('[Player List'));
    if (rawLines.length === 0) {
      Alert.alert(t('notice'), t('noPlayerImport'));
      return;
    }
    const uniqueMap = new Map();
    globalPlayers.forEach((p) => uniqueMap.set(normalizeName(p), p));
    let addedCount = 0;
    rawLines.forEach((line) => {
      const match = line.match(/^\[([^\]]+)\]\s*(.+)$/);
      let pName = line;
      let pClub = selectedClub || DEFAULT_CLUB_KEY;
      if (match) {
        pClub = match[1].trim();
        pName = match[2].trim();
        if (pClub === t('defaultClub')) pClub = DEFAULT_CLUB_KEY;
      }
      const key = normalizeName(pName);
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, { name: pName, club: pClub });
        addedCount++;
      }
    });
    if (addedCount === 0) {
      Alert.alert(t('notice'), t('alreadyRegistered'));
      return;
    }

    if (Platform.OS === 'web') {
      const confirmed = window.confirm(`${t('import')}\n${t('importConfirm', { count: addedCount })}`);
      if (confirmed) {
        updatePlayers(Array.from(uniqueMap.values()));
        setImportText('');
        setIsImportModal(false);
      }
    } else {
      Alert.alert(t('import'), t('importConfirm', { count: addedCount }), [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('apply'),
          onPress: () => {
            updatePlayers(Array.from(uniqueMap.values()));
            setImportText('');
            setIsImportModal(false);
          }
        }
      ]);
    }
  };

  const renderPlayerItem = ({ item }) => (
    <View style={styles.playerListItem}>
      <View style={{ flex: 1, paddingRight: 10 }}>
        <Text style={styles.playerListName}>{item.name}</Text>
        <Text style={styles.playerListSub}>[{getDisplayClubName(item.club, t)}]</Text>
      </View>
      <View style={styles.playerItemActions}>
        <TouchableOpacity style={styles.playerEditBtn} onPress={() => openEditModal(item)}>
          <Text style={{ color: '#1A73E8', fontWeight: 'bold' }}>{t('edit')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.playerDeleteBtn}
          onPress={() => updatePlayers(globalPlayers.filter((x) => x.name !== item.name))}
        >
          <Text style={{ color: '#EA4335', fontWeight: 'bold' }}>{t('delete')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  // 수정 모달 미리보기 문자열 계산
  const previewCombinedName = useMemo(() => {
    const cleanDiv = editDivision.trim();
    const cleanNm = cleanDiv ? editPlayerName.trim().replace(/^\d+\s*/, '') : editPlayerName.trim();
    return cleanDiv ? `${cleanDiv}${cleanNm}` : cleanNm;
  }, [editDivision, editPlayerName]);

  const previewClubLabel = useMemo(() => {
    const trimmed = editClub.trim();
    return !trimmed || trimmed === t('defaultClub') ? t('defaultClub') : trimmed;
  }, [editClub, t]);

  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('playerManagerTitle')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity onPress={() => setIsAddClubModal(true)} style={{ marginRight: 15 }}>
            <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('addClubBtn')}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setIsExportModal(true)}>
            <Text style={styles.backBtn}>{t('export')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={{ height: 55 }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.clubTabBar}
          contentContainerStyle={{ paddingHorizontal: 15, alignItems: 'center' }}
        >
          <TouchableOpacity
            style={[styles.clubTab, !selectedClub && styles.clubTabActive]}
            onPress={() => setSelectedClub(null)}
          >
            <Text style={[styles.clubTabText, !selectedClub && styles.clubTabTextActive]}>
              {t('all')} {globalPlayers.length}
            </Text>
          </TouchableOpacity>
          {clubs.map((c) => {
            const count = globalPlayers.filter((p) => p.club === c).length;
            const isActive = selectedClub === c;
            return (
              <TouchableOpacity
                key={c}
                style={[styles.clubTab, isActive && styles.clubTabActive]}
                onPress={() => setSelectedClub(c)}
              >
                <Text style={[styles.clubTabText, isActive && styles.clubTabTextActive]}>
                  {getDisplayClubName(c, t)} {count}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <View style={{ padding: 20, paddingBottom: 10 }}>
        {selectedClub && (
          <Text style={styles.addingToClubHint}>
            {t('addingToClubHint', { club: getDisplayClubName(selectedClub, t) })}
          </Text>
        )}
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder={t('nameInputPlaceholder')}
            placeholderTextColor="#999"
            value={name}
            onChangeText={setName}
            maxLength={12}
          />
          <TouchableOpacity style={styles.addBtn} onPress={addPlayer}>
            <Text style={styles.addBtnText}>{t('add')}</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity style={styles.importBtn} onPress={() => setIsImportModal(true)}>
          <Text style={styles.importBtnText}>{t('pasteListBtn')}</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={displayedPlayers}
        keyExtractor={(item) => item.name}
        renderItem={renderPlayerItem}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 50 }}
        initialNumToRender={20}
        maxToRenderPerBatch={20}
        windowSize={10}
      />

      {/* ✏️ 선수 정보(부수·이름·클럽) 수정 모달 */}
      <Modal visible={!!editingPlayer} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 25 }]}>
            <Text style={[styles.sectionTitle, { fontSize: 18, marginBottom: 12 }]}>
              ✏️ {t('editPlayerTitle')}
            </Text>

            <View
              style={{
                backgroundColor: '#eef2f6',
                paddingVertical: 8,
                paddingHorizontal: 12,
                borderRadius: 8,
                marginBottom: 16
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1A73E8', textAlign: 'center' }}>
                {t('previewDisplayName', {
                  club: previewClubLabel,
                  name: previewCombinedName || '-'
                })}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
              <View style={{ flex: 0.42 }}>
                <Text style={styles.fieldLabel}>{t('playerDivisionLabel')}</Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      flex: 0,
                      width: '100%',
                      marginRight: 0,
                      backgroundColor: '#f9f9f9',
                      borderRadius: 8,
                      paddingHorizontal: 10,
                      textAlign: 'center'
                    }
                  ]}
                  placeholder={t('playerDivisionPlaceholder')}
                  placeholderTextColor="#999"
                  keyboardType="numeric"
                  value={editDivision}
                  onChangeText={(v) => setEditDivision(v.replace(/[^0-9]/g, ''))}
                  maxLength={3}
                />
              </View>

              <View style={{ flex: 0.58 }}>
                <Text style={styles.fieldLabel}>{t('playerNameLabel')}</Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      flex: 0,
                      width: '100%',
                      marginRight: 0,
                      backgroundColor: '#f9f9f9',
                      borderRadius: 8,
                      paddingHorizontal: 12
                    }
                  ]}
                  placeholder={t('playerNameOnlyPlaceholder')}
                  placeholderTextColor="#999"
                  value={editPlayerName}
                  onChangeText={setEditPlayerName}
                  maxLength={12}
                />
              </View>
            </View>

            <Text style={styles.fieldLabel}>{t('playerClubLabel')}</Text>
            <TextInput
              style={[
                styles.input,
                {
                  flex: 0,
                  width: '100%',
                  marginRight: 0,
                  marginBottom: 10,
                  backgroundColor: '#f9f9f9',
                  borderRadius: 8,
                  paddingHorizontal: 12
                }
              ]}
              placeholder={t('playerClubPlaceholder')}
              placeholderTextColor="#999"
              value={editClub}
              onChangeText={setEditClub}
              maxLength={15}
            />

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 22, maxHeight: 42 }}
              contentContainerStyle={{ alignItems: 'center' }}
            >
              <TouchableOpacity
                style={[styles.smallTag, editClub.trim() === '' && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }]}
                onPress={() => setEditClub('')}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: editClub.trim() === '' ? '#fff' : '#333' }}>
                  {t('defaultClub')}
                </Text>
              </TouchableOpacity>
              {clubs
                .filter((c) => c !== DEFAULT_CLUB_KEY)
                .map((c) => {
                  const isSelected = editClub.trim() === c;
                  return (
                    <TouchableOpacity
                      key={`edit-club-${c}`}
                      style={[styles.smallTag, isSelected && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }]}
                      onPress={() => setEditClub(c)}
                    >
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: isSelected ? '#fff' : '#333' }}>{c}</Text>
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>

            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 13, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={() => setEditingPlayer(null)}
              >
                <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#1A73E8', padding: 13, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={handleSaveEditPlayer}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('saveChanges')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={isExportModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { maxHeight: '70%', padding: 25 }]}>
            <Text style={styles.sectionTitle}>{t('exportSelectTitle')}</Text>
            <ScrollView style={{ marginTop: 10, marginBottom: 20 }}>
              <TouchableOpacity style={styles.exportListItem} onPress={() => handleExportTarget('ALL')}>
                <Text style={styles.exportListText}>
                  🌟 {t('exportAllPlayers')} ({globalPlayers.length})
                </Text>
              </TouchableOpacity>
              {clubs.map((c) => {
                const count = globalPlayers.filter((p) => p.club === c).length;
                return (
                  <TouchableOpacity key={c} style={styles.exportListItem} onPress={() => handleExportTarget(c)}>
                    <Text style={styles.exportListText}>
                      📁 [{getDisplayClubName(c, t)}] ({count})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }]}
              onPress={() => setIsExportModal(false)}
            >
              <Text>{t('cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={isImportModal} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { height: '60%' }]}>
            <Text style={styles.sectionTitle}>{t('pasteListTitle')}</Text>
            <TextInput
              style={styles.textArea}
              multiline
              placeholder={t('pastePlaceholder')}
              placeholderTextColor="#999"
              value={importText}
              onChangeText={setImportText}
            />
            <View style={{ flexDirection: 'row', marginTop: 20 }}>
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 10, borderRadius: 5, marginRight: 10 }]}
                onPress={() => setIsImportModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: '#1A73E8', padding: 10, borderRadius: 5 }]}
                onPress={handleImport}
              >
                <Text style={{ color: '#fff' }}>{t('import')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={isAddClubModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 30 }]}>
            <Text style={styles.sectionTitle}>{t('newClubTitle')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, width: '100%', marginBottom: 25, fontSize: 16 }]}
              placeholder={t('clubNamePlaceholder')}
              placeholderTextColor="#999"
              value={newClubName}
              onChangeText={setNewClubName}
              maxLength={15}
            />
            <View style={{ flexDirection: 'row', gap: 15 }}>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={() => setIsAddClubModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={addClub}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Part 7. 전체 대회 공용 선수 관리 DB 화면 끝까지



// Part 8. 토너먼트(본선) 편성 및 실시간 대진표
// 주요 내용: 개별 경기 카드(TournamentMatchCard)  운영자 설정 뷰: 그룹 추가/삭제, 리그전 순위 자동 연동(handleImportLeague), 인원·부전승 계산, 시드 수동 배정, 대진표 생성(startTournament) 실시간 대진표 보드: 승자 선택 및 상위 라운드 진출·번복 경고(selectWinner), 전체 대진표 이미지 캡처/인쇄, 1:1 개별 경기 기록지 이미지 저장(singleScorecardRef)



// ==========================================
// 🏆 토너먼트 (운영자: 편성/승자입력, 진행자: 승자입력/수정, 일반유저: 실시간 대진표 관전)
// ==========================================
const TournamentMatchCard = React.memo(({ m, rIdx, mIdx, isFinal, canScore, onSelect }) => {
  const { t } = useContext(TranslationContext);
  if (!m || (m.p1 === 'BYE' && m.p2 === 'BYE')) return <View style={[styles.matchWrapper, { opacity: 0 }]} />;

  const p1Display = m.p1 === 'WAITING' ? t('waiting') : m.p1 === 'BYE' ? t('bye') : m.p1;
  const p2Display = m.p2 === 'WAITING' ? t('waiting') : m.p2 === 'BYE' ? t('bye') : m.p2;
  const isDisabled = !canScore || m.p1 === 'WAITING' || m.p2 === 'WAITING' || m.p1 === 'BYE' || m.p2 === 'BYE';

  return (
    <View style={styles.matchWrapper}>
      <TouchableOpacity
        style={[styles.treeMatchCard, m.winner && { borderColor: '#34A853' }]}
        disabled={isDisabled}
        onPress={() => onSelect(rIdx, mIdx, m.p1, m.p2)}
      >
        <View style={[styles.playerSlot, m.winner === m.p1 && styles.winnerSlot]}>
          <Text style={[styles.treePlayerText, m.winner === m.p1 && { color: '#fff', fontWeight: 'bold' }]}>
            {p1Display}
          </Text>
        </View>
        <View style={styles.treeDivider} />
        <View style={[styles.playerSlot, m.winner === m.p2 && styles.winnerSlot]}>
          <Text style={[styles.treePlayerText, m.winner === m.p2 && { color: '#fff', fontWeight: 'bold' }]}>
            {p2Display}
          </Text>
        </View>
      </TouchableOpacity>
      {!isFinal && <View style={styles.connectorLine} />}
    </View>
  );
});

function TournamentScreen({ setScreen }) {
  const { t } = useContext(TranslationContext);
  const { isAdmin, isScorer, canScore } = useContext(AuthContext);
  const {
    globalPlayers,
    leagueSessions,
    rankingSystem,
    tourneySessions: sessions,
    updateTourneySessions: setSessions
  } = useContext(TournamentContext);

  const [activeSessionId, setActiveSessionId] = useState(sessions[0]?.id || null);
  const [selectedClub, setSelectedClub] = useState(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedMatch, setSelectedMatch] = useState(null);
  const [isTourneySaveModal, setIsTourneySaveModal] = useState(false);
  const [isAddSessionModal, setIsAddSessionModal] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('');

  const captureViewRef = useRef();
  const singleScorecardRef = useRef();

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];

  const updateActiveSession = (newProps) => {
    if (!canScore || !activeSession) return;
    const updated = sessions.map((s) => (s.id === activeSession.id ? { ...s, ...newProps } : s));
    setSessions(updated);
  };

  const clubs = useMemo(() => {
    const set = new Set(globalPlayers.map((p) => p.club || DEFAULT_CLUB_KEY));
    return [...set].sort();
  }, [globalPlayers]);

  const addNewSession = () => {
    if (!isAdmin) return;
    const sName = sessionNameInput.trim() || `${sessions.length + 1}조`;
    const newS = {
      id: Date.now().toString(),
      name: sName,
      isActive: false,
      importMode: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 8,
      entryList: [],
      rounds: []
    };
    const updated = [...sessions, newS];
    setSessions(updated);
    setActiveSessionId(newS.id);
    setIsAddSessionModal(false);
    setSessionNameInput('');
  };

  const deleteActiveSession = () => {
    if (!isAdmin) return;
    if (sessions.length <= 1) {
      Alert.alert(t('error'), '최소 1개의 그룹은 있어야 합니다.');
      return;
    }
    if (Platform.OS === 'web') {
      if (window.confirm(`'${activeSession.name}'를 삭제하시겠습니까?`)) {
        const updated = sessions.filter((s) => s.id !== activeSession.id);
        setSessions(updated);
        setActiveSessionId(updated[0].id);
      }
    } else {
      Alert.alert(t('delGroup'), `'${activeSession.name}'를 삭제하시겠습니까?`, [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('delete'),
          style: 'destructive',
          onPress: () => {
            const updated = sessions.filter((s) => s.id !== activeSession.id);
            setSessions(updated);
            setActiveSessionId(updated[0].id);
          }
        }
      ]);
    }
  };

  // 현재 대회의 실시간 리그전 순위를 직접 연동 (운영자 전용)
  const handleImportLeague = () => {
    if (!isAdmin) return;
    let extracted = [];
    let rankGroups = {};
    const min = parseInt(activeSession.rankStart, 10) || 1;
    const max = parseInt(activeSession.rankEnd, 10) || 1;

    leagueSessions.forEach((s) => {
      const matchMap = {};
      (s.matches || []).forEach((m) => {
        matchMap[getMatchKey(m.p1, m.p2)] = m;
      });
      const st = calculateStandingsData(s.players || [], s.matches || [], rankingSystem, matchMap, s.tieBreakers || {});
      st.forEach((p) => {
        if (p.rank >= min && p.rank <= max) {
          extracted.push(p.name);
          if (!rankGroups[p.internalRank]) rankGroups[p.internalRank] = [];
          rankGroups[p.internalRank].push(p.name);
        }
      });
    });

    if (extracted.length === 0) {
      Alert.alert(t('notice'), t('noImportData'));
      return;
    }

    let newSeeds = {};
    let currentSeed = 1;
    const sortedRanks = Object.keys(rankGroups)
      .map(Number)
      .sort((a, b) => a - b);

    sortedRanks.forEach((r) => {
      const playersInRank = rankGroups[r];
      playersInRank.forEach((player) => {
        newSeeds[currentSeed] = player;
        currentSeed++;
      });
    });

    updateActiveSession({ importedPlayers: extracted, numPlayers: String(extracted.length), seeds: newSeeds });
    Alert.alert(t('notice'), t('importSuccess', { count: extracted.length }));
  };

  const bracketSize = useMemo(() => {
    const n = parseInt(activeSession?.numPlayers, 10) || 0;
    if (n <= 8) return 8;
    if (n <= 16) return 16;
    if (n <= 32) return 32;
    if (n <= 64) return 64;
    if (n <= 128) return 128;
    return 256;
  }, [activeSession?.numPlayers]);

  const numByes = useMemo(
    () => Math.max(0, bracketSize - (parseInt(activeSession?.numPlayers, 10) || 0)),
    [bracketSize, activeSession?.numPlayers]
  );

  const seedHints = useMemo(() => {
    const total = parseInt(activeSession?.numPlayers, 10) || 0;
    if (total > 256) return [];
    if (activeSession?.importMode) {
      let hints = [];
      for (let i = 0; i < total; i++) hints.push(`${i + 1}순위`);
      return hints;
    }
    const groups = parseInt(activeSession?.numGroups, 10) || 1;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let hints = [];
    let rank = 1;
    let groupIdx = 0;
    let forward = true;
    for (let i = 0; i < total; i++) {
      hints.push(t('groupRank', { group: alphabet[groupIdx % 26], rank: rank }));
      if (forward) {
        groupIdx++;
        if (groupIdx >= groups) {
          groupIdx = groups - 1;
          forward = false;
          rank++;
        }
      } else {
        groupIdx--;
        if (groupIdx < 0) {
          groupIdx = 0;
          forward = true;
          rank++;
        }
      }
    }
    return hints;
  }, [activeSession?.numPlayers, activeSession?.numGroups, activeSession?.importMode, t]);

  const startTournament = () => {
    if (!isAdmin) return;
    const n = parseInt(activeSession.numPlayers, 10) || 0;
    if (n < 2) {
      Alert.alert(t('error'), t('minPlayersReq'));
      return;
    }
    if (n > 256) {
      Alert.alert(t('error'), t('maxPlayersReq'));
      updateActiveSession({ numPlayers: '256' });
      return;
    }

    let seedsList = new Array(bracketSize).fill('BYE');
    const assignedNames = Object.values(activeSession.seeds || {}).filter((p) => p !== 'UNSELECTED');

    Object.keys(activeSession.seeds || {}).forEach((seedNum) => {
      if (activeSession.seeds[seedNum] !== 'UNSELECTED') {
        seedsList[parseInt(seedNum, 10) - 1] = activeSession.seeds[seedNum];
      }
    });

    const pool =
      activeSession.importMode && activeSession.importedPlayers
        ? activeSession.importedPlayers
        : globalPlayers.map((p) => p.name);

    const remainingPlayers = shuffleArray(pool.filter((name) => !assignedNames.includes(name)));
    let remainIdx = 0;
    for (let i = 0; i < n; i++) {
      if (seedsList[i] === 'BYE' && remainIdx < remainingPlayers.length) {
        seedsList[i] = remainingPlayers[remainIdx++];
      }
    }

    const order = getStandardBracketOrder(bracketSize);
    let entryList = new Array(bracketSize).fill('BYE');
    for (let i = 0; i < bracketSize; i++) {
      entryList[i] = seedsList[order[i] - 1];
    }

    let initialRounds = [];
    let currentRoundSize = bracketSize;
    while (currentRoundSize >= 2) {
      let matchCount = currentRoundSize / 2;
      let roundMatches = [];
      for (let i = 0; i < matchCount; i++) {
        if (currentRoundSize === bracketSize) {
          let p1 = entryList[i * 2] || 'WAITING';
          let p2 = entryList[i * 2 + 1] || 'WAITING';
          let winner = p1 !== 'BYE' && p2 === 'BYE' ? p1 : p2 !== 'BYE' && p1 === 'BYE' ? p2 : null;
          if (p1 === 'BYE' && p2 === 'BYE') winner = 'BYE';
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1, p2, winner });
        } else {
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1: 'WAITING', p2: 'WAITING', winner: null });
        }
      }
      initialRounds.push(roundMatches);
      currentRoundSize /= 2;
    }
    for (let i = 0; i < initialRounds[0].length; i++) {
      if (initialRounds[0][i].winner && initialRounds[1]) {
        let nIdx = Math.floor(i / 2);
        let nPos = i % 2 === 0 ? 'p1' : 'p2';
        initialRounds[1][nIdx][nPos] = initialRounds[0][i].winner;
      }
    }
    updateActiveSession({ size: bracketSize, entryList, rounds: initialRounds, isActive: true });
  };

  // 승자 선택 및 수정 (최고 관리자·운영자·진행자 가능)
  const selectWinner = (name) => {
    if (!canScore || !selectedMatch || !name || name === 'WAITING' || name === 'BYE') return;
    let newRounds = JSON.parse(JSON.stringify(activeSession.rounds));
    const { rIdx, mIdx } = selectedMatch;
    const oldWinner = newRounds[rIdx][mIdx].winner;

    let isDownstreamPlayed = false;
    if (oldWinner && oldWinner !== name) {
      let tempR = rIdx + 1;
      let tempM = Math.floor(mIdx / 2);
      while (tempR < newRounds.length) {
        if (newRounds[tempR][tempM].winner === oldWinner) {
          isDownstreamPlayed = true;
          break;
        }
        tempM = Math.floor(tempM / 2);
        tempR++;
      }
    }

    const applyWin = () => {
      const processWin = (currentName, currentRIdx, currentMIdx) => {
        const prevWinner = newRounds[currentRIdx][currentMIdx].winner;
        newRounds[currentRIdx][currentMIdx].winner = currentName;

        if (prevWinner && prevWinner !== currentName) {
          let tempR = currentRIdx + 1;
          let tempM = Math.floor(currentMIdx / 2);
          let tempPos = currentMIdx % 2 === 0 ? 'p1' : 'p2';
          while (tempR < newRounds.length) {
            if (newRounds[tempR][tempM][tempPos] === prevWinner) {
              newRounds[tempR][tempM][tempPos] = 'WAITING';
              if (newRounds[tempR][tempM].winner === prevWinner) {
                newRounds[tempR][tempM].winner = null;
              }
              tempPos = tempM % 2 === 0 ? 'p1' : 'p2';
              tempM = Math.floor(tempM / 2);
              tempR++;
            } else {
              break;
            }
          }
        }

        if (currentRIdx + 1 < newRounds.length) {
          const nIdx = Math.floor(currentMIdx / 2);
          const nPos = currentMIdx % 2 === 0 ? 'p1' : 'p2';
          newRounds[currentRIdx + 1][nIdx][nPos] = currentName;

          const nextMatch = newRounds[currentRIdx + 1][nIdx];
          if (nextMatch.p1 === 'BYE' && nextMatch.p2 !== 'BYE' && nextMatch.p2 !== 'WAITING') {
            processWin(nextMatch.p2, currentRIdx + 1, nIdx);
          } else if (nextMatch.p2 === 'BYE' && nextMatch.p1 !== 'BYE' && nextMatch.p1 !== 'WAITING') {
            processWin(nextMatch.p1, currentRIdx + 1, nIdx);
          }
        }
      };

      processWin(name, rIdx, mIdx);
      updateActiveSession({ rounds: newRounds });
      setModalVisible(false);
      setSelectedMatch(null);
    };

    if (isDownstreamPlayed) {
      if (Platform.OS === 'web') {
        if (
          window.confirm(
            '경고\n이미 상위 라운드가 진행 중입니다.\n승자를 번복하면 연관된 상위 라운드의 경기 결과가 모두 초기화됩니다.\n정말 번복하시겠습니까?'
          )
        ) {
          applyWin();
        }
      } else {
        Alert.alert(
          '경고',
          '이미 상위 라운드가 진행 중입니다.\n승자를 번복하면 연관된 상위 라운드의 경기 결과가 모두 초기화됩니다.\n정말 번복하시겠습니까?',
          [
            { text: '취소', style: 'cancel' },
            { text: '확인', style: 'destructive', onPress: applyWin }
          ]
        );
      }
    } else {
      applyWin();
    }
  };

  const resetTournament = () => {
    if (!isAdmin) return;
    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        updateActiveSession({ rounds: [], entryList: [], isActive: false });
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('reset'),
          style: 'destructive',
          onPress: () => {
            updateActiveSession({ rounds: [], entryList: [], isActive: false });
          }
        }
      ]);
    }
  };

  const captureAndSaveImage = async (targetRef, isLarge = false) => {
    try {
      if (!targetRef.current) return;
      Keyboard.dismiss();
      const captureQuality = isLarge ? 0.4 : 0.8;
      const localUri = await captureRef(targetRef, { format: 'png', quality: captureQuality });

      if (Platform.OS === 'web') {
        const link = document.createElement('a');
        link.href = localUri;
        link.download = `탁구대회_결과_${Date.now()}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
      }
    } catch (error) {
      Alert.alert(t('error'), t('saveFailed'));
    }
  };

  const handlePrint = () => {
    Keyboard.dismiss();
    if (Platform.OS === 'web') {
      window.print();
    } else {
      Alert.alert('알림', 'PC 환경에서만 인쇄 기능이 지원됩니다.');
    }
  };

  const shareResults = async () => {
    const rounds = activeSession?.rounds;
    if (!rounds || rounds.length === 0) return;
    const finalRound = rounds[rounds.length - 1];
    const semiRound = rounds.length > 1 ? rounds[rounds.length - 2] : null;

    if (!finalRound[0] || !finalRound[0].winner) {
      Alert.alert(t('notice'), t('notFinished'));
      return;
    }

    const winner = finalRound[0].winner;
    const runnerUp = finalRound[0].p1 === winner ? finalRound[0].p2 : finalRound[0].p1;
    let thirdPlaces = [];
    if (semiRound) {
      semiRound.forEach((m) => {
        if (m && m.winner) {
          const loser = m.p1 === m.winner ? m.p2 : m.p1;
          if (loser && loser !== 'WAITING' && loser !== 'BYE') thirdPlaces.push(loser);
        }
      });
    }

    const msg = t('tourneyResultText', {
      groupName: activeSession.name,
      winner,
      runnerUp,
      thirds: thirdPlaces.join(', ') || t('none')
    });

    if (Platform.OS === 'web' && !navigator.share) {
      navigator.clipboard.writeText(msg);
      Alert.alert('알림', '결과가 클립보드에 복사되었습니다. (Ctrl+V로 붙여넣으세요)');
    } else {
      try {
        await Share.share({ message: msg });
      } catch (e) {}
    }
  };

  const hasActiveBracket = activeSession?.isActive && activeSession?.rounds && activeSession.rounds.length > 0;

  // 진행자(!isAdmin) 및 일반 관전자는 설정 화면 없이 대진표 보드 뷰로만 진입
  if (hasActiveBracket || !isAdmin) {
    const rounds = activeSession?.rounds || [];

    return (
      <View style={styles.screenContainer}>
        <View style={styles.header}>
          {isAdmin ? (
            <TouchableOpacity onPress={() => updateActiveSession({ isActive: false })}>
              <Text style={styles.backBtn}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={() => setScreen('Home')}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.headerTitle}>
            {t('bracketBoard', { groupName: activeSession?.name || '' })}{' '}
            {isScorer ? '(진행자)' : !isAdmin ? '(관전)' : ''}
          </Text>
          {isAdmin ? (
            <TouchableOpacity onPress={resetTournament}>
              <Text style={[styles.backBtn, { color: '#EA4335' }]}>{t('reset')}</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 50 }} />
          )}
        </View>

        <View style={styles.sessionTabContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
          >
            {sessions.map((s) => (
              <TouchableOpacity
                key={s.id}
                style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
                onPress={() => setActiveSessionId(s.id)}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {!hasActiveBracket ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
            <Text style={{ fontSize: 16, color: '#666', textAlign: 'center', lineHeight: 24 }}>
              {t('waitingTourneyStart', { groupName: activeSession?.name || '' })}
            </Text>
          </View>
        ) : (
          <>
            <ScrollView horizontal={false} removeClippedSubviews={true} style={{ flex: 1, backgroundColor: '#fcfcfc' }}>
              <ScrollView
                horizontal={true}
                removeClippedSubviews={true}
                contentContainerStyle={{ padding: 20, paddingBottom: 400 }}
              >
                <View ref={captureViewRef} collapsable={false} style={styles.bracketBoard}>
                  <Text style={[styles.roundTitle, { position: 'absolute', top: 10, left: 20, fontSize: 18 }]}>
                    {t('tournamentBracket', { groupName: activeSession.name, size: activeSession.size })}
                  </Text>
                  <View style={{ flexDirection: 'row', marginTop: 40 }}>
                    {rounds.map((round, rIdx) => {
                      const isFinal = rIdx === rounds.length - 1;
                      const roundName = isFinal
                        ? t('finals')
                        : t('roundOf', { size: Math.pow(2, rounds.length - rIdx) });
                      return (
                        <View key={`round-${rIdx}`} style={styles.roundColumn}>
                          <Text style={styles.roundTitle}>{roundName}</Text>
                          <View style={styles.matchesColumn}>
                            {round.map((m, mIdx) => (
                              <TournamentMatchCard
                                key={m ? m.id : `empty-${mIdx}`}
                                m={m}
                                rIdx={rIdx}
                                mIdx={mIdx}
                                isFinal={isFinal}
                                canScore={canScore}
                                onSelect={(r, mId, p1, p2) => {
                                  if (!canScore) return;
                                  setSelectedMatch({ rIdx: r, mIdx: mId, p1, p2 });
                                  setModalVisible(true);
                                }}
                              />
                            ))}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              </ScrollView>
            </ScrollView>

            <View
              style={{
                flexDirection: 'row',
                padding: 15,
                paddingBottom: Platform.OS === 'android' ? 60 : 45,
                backgroundColor: '#fff',
                borderTopWidth: 1,
                borderColor: '#eee'
              }}
            >
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#FBBC04' }]} onPress={shareResults}>
                <Text style={styles.actionBtn3Text}>📤 결과 공유</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#34A853', marginLeft: 8, marginRight: 8 }]}
                onPress={() => setIsTourneySaveModal(true)}
              >
                <Text style={styles.actionBtn3Text}>⬇️ 이미지 저장</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#5F6368' }]} onPress={handlePrint}>
                <Text style={styles.actionBtn3Text}>🖨️ 결과 인쇄</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        <Modal visible={isTourneySaveModal} transparent animationType="fade">
          <View style={styles.modalBg}>
            <View style={styles.modalBox}>
              <Text style={styles.sectionTitle}>{t('selectSaveOption')}</Text>
              <TouchableOpacity
                style={styles.exportListItem}
                onPress={() => {
                  captureAndSaveImage(captureViewRef, activeSession.size >= 64);
                  setIsTourneySaveModal(false);
                }}
              >
                <Text style={styles.exportListText}>📸 {t('saveFullImage')}</Text>
              </TouchableOpacity>

              <Text style={{ fontSize: 12, color: '#EA4335', marginTop: 15, textAlign: 'center' }}>
                ※ 웹 브라우저나 대규모 대진표(64강 이상) 캡처 시 화면이 잘릴 수 있습니다. 가급적 [결과 인쇄하기(PDF
                저장)]를 권장합니다.
              </Text>

              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 15 }
                ]}
                onPress={() => setIsTourneySaveModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {canScore && (
          <Modal visible={modalVisible} transparent animationType="fade">
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={{ fontSize: 18, fontWeight: 'bold', marginBottom: 20 }}>{t('selectWinner')}</Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', width: '100%' }}>
                  <TouchableOpacity style={styles.winnerBtn} onPress={() => selectWinner(selectedMatch?.p1)}>
                    <Text style={styles.winnerBtnText}>
                      {selectedMatch?.p1 === 'WAITING' ? t('wait') : selectedMatch?.p1 || t('wait')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.winnerBtn} onPress={() => selectWinner(selectedMatch?.p2)}>
                    <Text style={styles.winnerBtnText}>
                      {selectedMatch?.p2 === 'WAITING' ? t('wait') : selectedMatch?.p2 || t('wait')}
                    </Text>
                  </TouchableOpacity>
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    marginTop: 30,
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: 30
                  }}
                >
                  <TouchableOpacity onPress={() => setModalVisible(false)}>
                    <Text style={{ color: '#888', fontSize: 16 }}>{t('cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => captureAndSaveImage(singleScorecardRef, false)}>
                    <Text style={{ color: '#1A73E8', fontSize: 16, fontWeight: 'bold' }}>대진표 저장(출력)</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
        )}

        <View pointerEvents="none" style={{ position: 'absolute', top: -10000, left: 0, opacity: 0 }}>
          <View ref={singleScorecardRef} collapsable={false} style={{ width: 400, backgroundColor: '#fff', padding: 20 }}>
            {selectedMatch &&
              hasActiveBracket &&
              (() => {
                const rIdx = selectedMatch.rIdx;
                const isFinal = rIdx === activeSession.rounds.length - 1;
                const roundName = isFinal
                  ? t('finals')
                  : t('roundOf', { size: Math.pow(2, activeSession.rounds.length - rIdx) });
                const matchNum = selectedMatch.mIdx + 1;
                const p1Display = selectedMatch.p1 === 'WAITING' ? t('waiting') : selectedMatch.p1;
                const p2Display = selectedMatch.p2 === 'WAITING' ? t('waiting') : selectedMatch.p2;

                return (
                  <View style={{ width: '100%', borderWidth: 2, borderColor: '#000', padding: 15, borderRadius: 10 }}>
                    <Text style={{ fontSize: 20, fontWeight: 'bold', textAlign: 'center', marginBottom: 20 }}>
                      {t('matchScorecardTitle', { groupName: activeSession?.name })}
                    </Text>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        borderBottomWidth: 1,
                        borderColor: '#ccc',
                        paddingBottom: 10,
                        marginBottom: 15
                      }}
                    >
                      <Text style={{ fontSize: 16, fontWeight: 'bold' }}>
                        {roundName} - {matchNum}경기
                      </Text>
                      <Text style={{ fontSize: 14 }}>{t('matchRefAndTable', { ref: '________' })}</Text>
                    </View>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-around',
                        alignItems: 'center',
                        marginBottom: 20
                      }}
                    >
                      <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center', color: '#000' }}>
                        {p1Display}
                      </Text>
                      <Text style={{ fontSize: 16, color: '#666', marginHorizontal: 10 }}>VS</Text>
                      <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center', color: '#000' }}>
                        {p2Display}
                      </Text>
                    </View>
                    {[1, 2, 3, 4, 5].map((g) => (
                      <View
                        key={`g-${g}`}
                        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}
                      >
                        <Text style={{ width: 60, fontSize: 14, fontWeight: '500', color: '#555' }}>
                          {t('gameNum', { num: g })}
                        </Text>
                        <View style={{ width: 60, height: 35, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                        <Text style={{ marginHorizontal: 15, fontSize: 16 }}> : </Text>
                        <View style={{ width: 60, height: 35, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                      </View>
                    ))}
                    <View
                      style={{
                        borderTopWidth: 2,
                        borderColor: '#000',
                        paddingTop: 15,
                        marginTop: 10,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <Text style={{ fontWeight: 'bold', marginRight: 15, fontSize: 14 }}>{t('finalScore')}</Text>
                      <View style={{ width: 50, height: 35, borderWidth: 3, borderColor: '#000', borderRadius: 5 }} />
                      <Text style={{ marginHorizontal: 10, fontSize: 16 }}>:</Text>
                      <View style={{ width: 50, height: 35, borderWidth: 3, borderColor: '#000', borderRadius: 5 }} />
                    </View>
                    <View style={{ marginTop: 15, alignItems: 'center' }}>
                      <Text style={{ fontWeight: 'bold', fontSize: 14 }}>{t('finalWinner')}</Text>
                    </View>
                  </View>
                );
              })()}
          </View>
        </View>
      </View>
    );
  }

  // 운영자 전용: 토너먼트 시드 설정 화면
  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          {t('tournamentSetupTitle', { groupName: activeSession?.name || '' })}
        </Text>
        {activeSession?.rounds && activeSession.rounds.length > 0 ? (
          <TouchableOpacity onPress={() => updateActiveSession({ isActive: true })}>
            <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('goToActiveGame')}</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 50 }} />
        )}
      </View>

      <View style={styles.sessionTabContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
        >
          {sessions.map((s) => (
            <TouchableOpacity
              key={s.id}
              style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
              onPress={() => setActiveSessionId(s.id)}
            >
              <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                {s.name}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={styles.sessionTabAdd} onPress={() => setIsAddSessionModal(true)}>
            <Text style={styles.sessionTabAddText}>{t('addGroup')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 100 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
          <Text style={styles.sectionTitle}>{t('basicInfo')}</Text>
          <TouchableOpacity onPress={deleteActiveSession}>
            <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.radioGroup}>
          <TouchableOpacity
            style={[styles.radioBtn, activeSession?.importMode && styles.radioBtnActive]}
            onPress={() => updateActiveSession({ importMode: true })}
          >
            <Text style={[styles.radioText, activeSession?.importMode && styles.radioTextActive]}>
              {t('importLeague')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.radioBtn, !activeSession?.importMode && styles.radioBtnActive]}
            onPress={() => updateActiveSession({ importMode: false, importedPlayers: null, seeds: {} })}
          >
            <Text style={[styles.radioText, !activeSession?.importMode && styles.radioTextActive]}>
              {t('manualSelect')}
            </Text>
          </TouchableOpacity>
        </View>

        {activeSession?.importMode && (
          <View style={{ backgroundColor: '#eef2f6', padding: 15, borderRadius: 8, marginBottom: 15 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
              <Text style={{ fontWeight: 'bold', color: '#1A73E8', marginRight: 10 }}>{t('rankRange')}</Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    flex: 0,
                    width: 40,
                    textAlign: 'center',
                    padding: 5,
                    minHeight: 35,
                    borderBottomWidth: 1,
                    backgroundColor: '#fff'
                  }
                ]}
                keyboardType="numeric"
                value={activeSession.rankStart}
                onChangeText={(v) => updateActiveSession({ rankStart: v.replace(/[^0-9]/g, '') })}
              />
              <Text> ~ </Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    flex: 0,
                    width: 40,
                    textAlign: 'center',
                    padding: 5,
                    minHeight: 35,
                    borderBottomWidth: 1,
                    backgroundColor: '#fff'
                  }
                ]}
                keyboardType="numeric"
                value={activeSession.rankEnd}
                onChangeText={(v) => updateActiveSession({ rankEnd: v.replace(/[^0-9]/g, '') })}
              />
              <Text style={{ marginLeft: 5 }}>{t('toRank')}</Text>
            </View>
            <TouchableOpacity
              style={{ backgroundColor: '#1A73E8', padding: 10, borderRadius: 5, alignItems: 'center' }}
              onPress={handleImportLeague}
            >
              <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('importBtn')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {activeSession?.importedPlayers && activeSession?.importMode ? (
          <View style={{ marginBottom: 15 }}>
            <Text style={styles.addingToClubHint}>
              {t('importedCount', { count: activeSession.importedPlayers.length })}
            </Text>
            <View style={[styles.tagWrap, { minHeight: 40 }]}>
              {activeSession.importedPlayers.map((p) => (
                <View key={`imp-${p}`} style={[styles.tag, { backgroundColor: '#fff' }]}>
                  <Text style={{ fontSize: 12 }}>{p}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {!activeSession?.importMode && (
          <>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('totalPlayers')}</Text>
              <TextInput
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={3}
                value={activeSession?.numPlayers || ''}
                onChangeText={(v) => updateActiveSession({ numPlayers: v.replace(/[^0-9]/g, '') })}
              />
            </View>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('prelimGroups')}</Text>
              <TextInput
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={2}
                value={activeSession?.numGroups || ''}
                onChangeText={(v) => updateActiveSession({ numGroups: v.replace(/[^0-9]/g, '') })}
              />
            </View>
          </>
        )}

        <Text style={styles.infoText}>{t('autoByeInfo', { size: bracketSize, byes: numByes })}</Text>

        <Text style={[styles.sectionTitle, { marginTop: 20 }]}>{t('seedAssignment')}</Text>

        {(!activeSession?.importMode || !activeSession?.importedPlayers) && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ marginBottom: 10, maxHeight: 50 }}
            contentContainerStyle={{ alignItems: 'center' }}
          >
            <TouchableOpacity
              style={[styles.clubTab, !selectedClub && styles.clubTabActive]}
              onPress={() => setSelectedClub(null)}
            >
              <Text style={[styles.clubTabText, !selectedClub && styles.clubTabTextActive]}>{t('all')}</Text>
            </TouchableOpacity>
            {clubs.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.clubTab, selectedClub === c && styles.clubTabActive]}
                onPress={() => setSelectedClub(c)}
              >
                <Text style={[styles.clubTabText, selectedClub === c && styles.clubTabTextActive]}>
                  {getDisplayClubName(c, t)}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {parseInt(activeSession?.numPlayers, 10) <= 256 &&
          seedHints.map((hint, idx) => {
            const seedNum = idx + 1;
            const assignedPlayers = Object.values(activeSession?.seeds || {}).filter((p) => p !== 'UNSELECTED');

            let pool = [];
            if (activeSession?.importMode && activeSession?.importedPlayers) {
              pool = activeSession.importedPlayers.map((p) => ({ name: p, club: DEFAULT_CLUB_KEY }));
            } else {
              pool = globalPlayers;
            }

            const filteredObjs = pool.filter((p) => {
              if (activeSession?.seeds?.[seedNum] === p.name) return true;
              if (assignedPlayers.includes(p.name)) return false;
              if (!activeSession?.importMode && selectedClub && p.club !== selectedClub) return false;
              return true;
            });

            const availablePlayers = ['UNSELECTED', ...sortPlayers(filteredObjs).map((p) => p.name)];

            return (
              <View key={seedNum} style={styles.seedRow}>
                <Text style={styles.seedLabel}>
                  <Text style={{ color: '#1A73E8', fontWeight: 'bold' }}>[{hint}]</Text>{' '}
                  {t('seedSlot', { num: seedNum })}
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                  {availablePlayers.map((p) => {
                    const isSelected = activeSession?.seeds?.[seedNum] === p;
                    return (
                      <TouchableOpacity
                        key={p}
                        onPress={() => updateActiveSession({ seeds: { ...activeSession.seeds, [seedNum]: p } })}
                        style={[styles.smallTag, isSelected && { backgroundColor: '#1A73E8' }]}
                      >
                        <Text style={{ color: isSelected ? '#fff' : '#333', fontSize: 13, fontWeight: '500' }}>
                          {p === 'UNSELECTED' ? t('unselected') : p}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            );
          })}
        <TouchableOpacity style={[styles.genBtn, { marginTop: 30 }]} onPress={startTournament}>
          <Text style={styles.genBtnText}>{t('genBracketBtn')}</Text>
        </TouchableOpacity>
      </ScrollView>

      <Modal visible={isAddSessionModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 30 }]}>
            <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, width: '100%', marginBottom: 25, fontSize: 16 }]}
              placeholder={t('groupNamePlaceholder')}
              placeholderTextColor="#999"
              value={sessionNameInput}
              onChangeText={setSessionNameInput}
              maxLength={15}
            />
            <View style={{ flexDirection: 'row', gap: 15 }}>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={() => setIsAddSessionModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={addNewSession}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Part 8. 토너먼트(본선) 편성 및 실시간 대진표 끝까지



// Part 9. 리그전(조별 예선) 편성 및 실시간 현황판
// 주요 내용: 경기별 점수 입력 카드(LeagueMatchCard)  운영자 조 편성 뷰: 조 추가/삭제, 공용 DB에서 선수 선택, 연속 경기 최소화 및 공정 심판 배정 스케줄러(createMatches), 순위 기준 설정, 명단 템플릿 저장/불러오기  실시간 현황판 보드: 교차 대진 현황판 표(renderGridBoard), 상세 순위표 및 동률 순위 수동 결정 모달(isTieBreakerModal), 전체 조 상위권 요약 모달(isSummaryModal), 현황판/순위표/모아찍기·개별 심판 기록지 이미지 저장



// ==========================================
// 🔄 리그전 매치 카드 & 실시간 보드
// ==========================================
const LeagueMatchCard = React.memo(({ matchInfo, idx, updateScore, isColorMode, canScore }) => {
  const { t } = useContext(TranslationContext);
  const [localS1, setLocalS1] = useState(matchInfo.s1);
  const [localS2, setLocalS2] = useState(matchInfo.s2);

  useEffect(() => {
    setLocalS1(matchInfo.s1);
    setLocalS2(matchInfo.s2);
  }, [matchInfo.s1, matchInfo.s2]);

  const handleBlur1 = () => {
    if (!canScore) return;
    let val1 = localS1;
    let val2 = localS2;
    if (val1 === '' && val2 !== '') {
      val1 = '0';
      setLocalS1('0');
    }
    updateScore(matchInfo.id, val1, val2);
  };
  const handleBlur2 = () => {
    if (!canScore) return;
    let val1 = localS1;
    let val2 = localS2;
    if (val2 === '' && val1 !== '') {
      val2 = '0';
      setLocalS2('0');
    }
    updateScore(matchInfo.id, val1, val2);
  };

  const adjustScore = (player, delta) => {
    if (!canScore) return;
    if (player === 1) {
      const current = parseInt(localS1 || '0', 10);
      const next = Math.max(0, current + delta).toString();
      setLocalS1(next);
      updateScore(matchInfo.id, next, localS2);
    } else {
      const current = parseInt(localS2 || '0', 10);
      const next = Math.max(0, current + delta).toString();
      setLocalS2(next);
      updateScore(matchInfo.id, localS1, next);
    }
  };

  return (
    <View style={styles.leagueMatchCard}>
      <Text style={styles.matchInfo}>{t('matchNumber', { num: idx + 1, ref: matchInfo.referee })}</Text>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1, alignItems: 'flex-end', paddingRight: 8 }}>
          <Text
            style={[
              styles.leagueMatchPlayer,
              { color: getColorForPlayer(matchInfo.p1, isColorMode), textAlign: 'right' }
            ]}
            numberOfLines={2}
          >
            {matchInfo.p1}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
          <View style={styles.scoreControl}>
            {canScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(1, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !canScore && { borderBottomWidth: 0, backgroundColor: '#f5f5f5', borderRadius: 6, paddingVertical: 4 }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#ccc"
              editable={canScore}
              value={localS1}
              onChangeText={(v) => {
                if (!canScore) return;
                const cleaned = v.replace(/[^0-9]/g, '');
                setLocalS1(cleaned);
                updateScore(matchInfo.id, cleaned, localS2);
              }}
              onBlur={handleBlur1}
            />
            {canScore && (
              <TouchableOpacity
                style={[styles.scoreBtn, { backgroundColor: '#eef2f6', borderColor: '#1A73E8' }]}
                onPress={() => adjustScore(1, 1)}
              >
                <Text style={[styles.scoreBtnText, { color: '#1A73E8' }]}>+</Text>
              </TouchableOpacity>
            )}
          </View>

          <Text style={{ marginHorizontal: 6, color: '#888', fontWeight: 'bold' }}>:</Text>

          <View style={styles.scoreControl}>
            {canScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(2, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !canScore && { borderBottomWidth: 0, backgroundColor: '#f5f5f5', borderRadius: 6, paddingVertical: 4 }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#ccc"
              editable={canScore}
              value={localS2}
              onChangeText={(v) => {
                if (!canScore) return;
                const cleaned = v.replace(/[^0-9]/g, '');
                setLocalS2(cleaned);
                updateScore(matchInfo.id, localS1, cleaned);
              }}
              onBlur={handleBlur2}
            />
            {canScore && (
              <TouchableOpacity
                style={[styles.scoreBtn, { backgroundColor: '#eef2f6', borderColor: '#1A73E8' }]}
                onPress={() => adjustScore(2, 1)}
              >
                <Text style={[styles.scoreBtnText, { color: '#1A73E8' }]}>+</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        <View style={{ flex: 1, alignItems: 'flex-start', paddingLeft: 8 }}>
          <Text
            style={[
              styles.leagueMatchPlayer,
              { color: getColorForPlayer(matchInfo.p2, isColorMode), textAlign: 'left' }
            ]}
            numberOfLines={2}
          >
            {matchInfo.p2}
          </Text>
        </View>
      </View>
    </View>
  );
});

function LeagueScreen({ setScreen }) {
  const { t } = useContext(TranslationContext);
  const { isAdmin, isScorer, canScore } = useContext(AuthContext);
  const {
    globalPlayers,
    leagueSessions: sessions,
    updateLeagueSessions: setSessions,
    rankingSystem,
    updateRankingSystem: setRankingSystem,
    savedTemplates,
    updateSavedTemplates: setSavedTemplates
  } = useContext(TournamentContext);

  const [activeSessionId, setActiveSessionId] = useState(sessions[0]?.id || null);
  const [isMatchActive, setIsMatchActive] = useState(false);
  const [clubFilter, setClubFilter] = useState(null);

  const [scoreSort, setScoreSort] = useState('default');
  const [isColorMode, setIsColorMode] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('');
  const [isAddSessionModal, setIsAddSessionModal] = useState(false);

  const [isSummaryModal, setIsSummaryModal] = useState(false);
  const [isLeagueSaveModal, setIsLeagueSaveModal] = useState(false);
  const [isTieBreakerModal, setIsTieBreakerModal] = useState(false);

  const gridCaptureRef = useRef();
  const standingsCaptureRef = useRef();
  const printableScorecardsRef = useRef();
  const summaryCaptureRef = useRef();
  const individualScorecardRefs = useRef({});

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const leaguePlayers = activeSession?.players || [];
  const matches = activeSession?.matches || [];
  const tieBreakers = activeSession?.tieBreakers || {};

  // 다른 운영자가 대진표를 생성하거나 초기화했을 때 실시간 연동
  useEffect(() => {
    if (!isAdmin) {
      setIsMatchActive(true);
    } else if (matches.length > 0 && !isMatchActive) {
      setIsMatchActive(true);
    } else if (matches.length === 0 && isMatchActive) {
      setIsMatchActive(false);
    }
  }, [activeSession?.id, matches.length, isAdmin]);

  const clubs = useMemo(() => {
    const set = new Set(globalPlayers.map((p) => p.club || DEFAULT_CLUB_KEY));
    return [...set].sort();
  }, [globalPlayers]);

  const availablePlayers = useMemo(() => {
    const allAssignedNormals = sessions.flatMap((s) => s.players || []).map(normalizeName);
    const filteredObjs = globalPlayers
      .filter((p) => !allAssignedNormals.includes(normalizeName(p.name)))
      .filter((p) => !clubFilter || p.club === clubFilter);
    return sortPlayers(filteredObjs).map((p) => p.name);
  }, [globalPlayers, sessions, clubFilter]);

  const addPlayer = (name) => {
    if (!isAdmin) return;
    const updated = sessions.map((s) => {
      if (s.id !== activeSession.id) return s;
      if (s.players.includes(name)) return s;
      const newPlayers = [...s.players, name];
      const sorted = sortPlayers(
        newPlayers.map((n) => globalPlayers.find((p) => p.name === n) || { name: n, club: DEFAULT_CLUB_KEY })
      ).map((p) => p.name);
      return { ...s, players: sorted };
    });
    setSessions(updated);
  };

  const removePlayer = (name) => {
    if (!isAdmin) return;
    const updated = sessions.map((s) => {
      if (s.id === activeSession.id) {
        return { ...s, players: s.players.filter((p) => p !== name), matches: [] };
      }
      return s;
    });
    setSessions(updated);
  };

  const addNewSession = () => {
    if (!isAdmin) return;
    const sName = sessionNameInput.trim() || `${sessions.length + 1}조`;
    const newS = { id: Date.now().toString(), name: sName, players: [], matches: [], tieBreakers: {} };
    const updated = [...sessions, newS];
    setSessions(updated);
    setActiveSessionId(newS.id);
    setIsAddSessionModal(false);
    setSessionNameInput('');
  };

  const deleteActiveSession = () => {
    if (!isAdmin) return;
    if (sessions.length <= 1) {
      Alert.alert(t('error'), '최소 1개의 조는 있어야 합니다.');
      return;
    }
    if (Platform.OS === 'web') {
      if (window.confirm(`'${activeSession.name}'를 삭제하시겠습니까?`)) {
        const updated = sessions.filter((s) => s.id !== activeSession.id);
        setSessions(updated);
        setActiveSessionId(updated[0].id);
      }
    } else {
      Alert.alert(t('delGroup'), `'${activeSession.name}'를 삭제하시겠습니까?`, [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('delete'),
          style: 'destructive',
          onPress: () => {
            const updated = sessions.filter((s) => s.id !== activeSession.id);
            setSessions(updated);
            setActiveSessionId(updated[0].id);
          }
        }
      ]);
    }
  };

  const createMatches = () => {
    if (!isAdmin) return;
    let n = leaguePlayers.length;
    let playersList = [...leaguePlayers];
    if (n % 2 !== 0) {
      playersList.push('DUMMY');
      n += 1;
    }
    let rounds = [];
    let fixed = playersList[0];
    let rotating = playersList.slice(1);
    for (let r = 0; r < n - 1; r++) {
      let roundMatches = [];
      if (fixed !== 'DUMMY' && rotating[rotating.length - 1] !== 'DUMMY') {
        roundMatches.push({ p1: fixed, p2: rotating[rotating.length - 1] });
      }
      for (let i = 0; i < (n - 2) / 2; i++) {
        let p1 = rotating[i];
        let p2 = rotating[rotating.length - 2 - i];
        if (p1 !== 'DUMMY' && p2 !== 'DUMMY') roundMatches.push({ p1, p2 });
      }
      rounds.push(roundMatches);
      rotating.unshift(rotating.pop());
    }
    let tempMatches = rounds.flat();
    let finalMatches = [];
    let lastMatchPlayers = [];
    while (tempMatches.length > 0) {
      let foundIndex = tempMatches.findIndex(
        (m) => !lastMatchPlayers.includes(m.p1) && !lastMatchPlayers.includes(m.p2)
      );
      let match = foundIndex !== -1 ? tempMatches.splice(foundIndex, 1)[0] : tempMatches.splice(0, 1)[0];
      finalMatches.push(match);
      lastMatchPlayers = [match.p1, match.p2];
    }
    let refCounts = {};
    leaguePlayers.forEach((p) => (refCounts[p] = 0));
    const baseTime = Date.now();
    let scheduleWithRefs = finalMatches.map((match, idx) => {
      let possibleRefs = leaguePlayers.filter((p) => p !== match.p1 && p !== match.p2);
      possibleRefs = shuffleArray(possibleRefs);
      possibleRefs.sort((a, b) => refCounts[a] - refCounts[b]);
      const bestRef = possibleRefs[0];
      refCounts[bestRef] += 1;
      return { id: `LM-${baseTime}-${idx}`, orgIdx: idx, ...match, referee: bestRef, s1: '', s2: '', completed: false };
    });

    const updated = sessions.map((s) =>
      s.id === activeSession.id ? { ...s, matches: scheduleWithRefs, tieBreakers: {} } : s
    );
    setSessions(updated);
    setIsMatchActive(true);
  };

  const generateSchedule = () => {
    if (!isAdmin) return;
    if (leaguePlayers.length < 3) {
      Alert.alert(t('notice'), t('minPlayersReq'));
      return;
    }
    if (leaguePlayers.length > 20) {
      Alert.alert(t('error'), t('leagueMaxError'));
      return;
    }
    if (matches.length > 0 && matches.some((m) => m.completed)) {
      if (Platform.OS === 'web') {
        if (window.confirm(`${t('matchWarningTitle')}\n${t('matchWarningDesc')}`)) createMatches();
      } else {
        Alert.alert(t('matchWarningTitle'), t('matchWarningDesc'), [
          { text: t('cancel'), style: 'cancel' },
          { text: t('apply'), style: 'destructive', onPress: () => createMatches() }
        ]);
      }
      return;
    }
    createMatches();
  };

  const resetMatches = () => {
    if (!isAdmin) return;
    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        setSessions(
          sessions.map((s) => (s.id === activeSession.id ? { ...s, players: [], matches: [], tieBreakers: {} } : s))
        );
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('apply'),
          style: 'destructive',
          onPress: () => {
            setSessions(
              sessions.map((s) => (s.id === activeSession.id ? { ...s, players: [], matches: [], tieBreakers: {} } : s))
            );
          }
        }
      ]);
    }
  };

  const matchMap = useMemo(() => {
    const map = {};
    matches.forEach((m) => {
      map[getMatchKey(m.p1, m.p2)] = m;
    });
    return map;
  }, [matches]);

  const standings = useMemo(
    () => calculateStandingsData(leaguePlayers, matches, rankingSystem, matchMap, tieBreakers),
    [leaguePlayers, matches, rankingSystem, matchMap, tieBreakers]
  );

  const hasTies = useMemo(
    () => standings.some((s, i, arr) => i > 0 && s.rank === arr[i - 1].rank),
    [standings]
  );

  // 경기 점수 입력 및 수정 (최고 관리자·운영자·진행자 가능)
  const updateScore = useCallback(
    (mId, s1, s2) => {
      if (!canScore || !activeSession) return;
      const updated = sessions.map((session) => {
        if (session.id === activeSession.id) {
          const newMatches = session.matches.map((m) => {
            if (m.id === mId) {
              return { ...m, s1, s2, completed: s1 !== '' || s2 !== '' };
            }
            return m;
          });
          return { ...session, matches: newMatches };
        }
        return session;
      });
      setSessions(updated);
    },
    [canScore, activeSession, sessions, setSessions]
  );

  const updateTieBreaker = (playerName, priorityValue) => {
    if (!isAdmin) return;
    const updated = sessions.map((s) => {
      if (s.id === activeSession.id) {
        return { ...s, tieBreakers: { ...s.tieBreakers, [playerName]: parseInt(priorityValue, 10) || 0 } };
      }
      return s;
    });
    setSessions(updated);
  };

  const displayedMatches = useMemo(() => {
    let list = [...matches];
    if (scoreSort === 'name') {
      list.sort((a, b) => a.p1.localeCompare(b.p1));
    } else if (scoreSort === 'class') {
      list.sort((a, b) => extractNumber(a.p1) - extractNumber(b.p1));
    } else {
      list.sort((a, b) => a.orgIdx - b.orgIdx);
    }
    return list;
  }, [matches, scoreSort]);

  const playerIndexMap = useMemo(() => {
    const map = {};
    leaguePlayers.forEach((p, idx) => (map[p] = idx + 1));
    return map;
  }, [leaguePlayers]);

  const matchSequenceText = useMemo(() => {
    return [...matches]
      .sort((a, b) => a.orgIdx - b.orgIdx)
      .map((m) => `${playerIndexMap[m.p1]}-${playerIndexMap[m.p2]}`)
      .join(', ');
  }, [matches, playerIndexMap]);

  const captureAndSaveImage = async (targetRef) => {
    try {
      if (!targetRef.current) return;
      Keyboard.dismiss();
      const localUri = await captureRef(targetRef, { format: 'png', quality: 0.8 });

      if (Platform.OS === 'web') {
        const link = document.createElement('a');
        link.href = localUri;
        link.download = `탁구대회_결과_${Date.now()}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
      }
    } catch (error) {
      Alert.alert(t('error'), t('saveFailed'));
    }
  };

  const captureAndSaveIndividualImages = async () => {
    try {
      Keyboard.dismiss();
      setIsLeagueSaveModal(false);

      if (Platform.OS !== 'web') {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
      }

      let successCount = 0;
      for (let i = 0; i < displayedMatches.length; i++) {
        const m = displayedMatches[i];
        const targetRef = individualScorecardRefs.current[m.id];
        if (!targetRef) continue;

        const localUri = await captureRef(targetRef, { format: 'png', quality: 0.8 });

        if (Platform.OS === 'web') {
          const link = document.createElement('a');
          link.href = localUri;
          link.download = `기록지_${activeSession?.name}_${i + 1}경기_${m.p1}_vs_${m.p2}.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          await new Promise((res) => setTimeout(res, 300));
        } else {
          await MediaLibrary.saveToLibraryAsync(localUri);
        }
        successCount++;
      }

      if (Platform.OS !== 'web') {
        Alert.alert(t('saveSuccess'), `${successCount}개의 기록지가 앨범에 각각 저장되었습니다. 📸`);
      } else {
        Alert.alert(
          '알림',
          `${successCount}개의 기록지 다운로드가 시작되었습니다.\n(※ 브라우저 설정에 따라 '다중 다운로드 허용' 팝업이 뜰 수 있습니다)`
        );
      }
    } catch (error) {
      Alert.alert(t('error'), t('saveFailed'));
    }
  };

  const handlePrint = () => {
    Keyboard.dismiss();
    if (Platform.OS === 'web') {
      window.print();
    } else {
      Alert.alert('알림', 'PC 환경에서만 인쇄 기능이 지원됩니다.');
    }
  };

  const handleSaveProgress = () => {
    Keyboard.dismiss();
    setSessions([...sessions]);
    Alert.alert(t('notice'), t('saveProgressMsg'));
  };

  const shareStandings = () => {
    if (leaguePlayers.length === 0) return;
    const mappedText = standings
      .map((s) => t('leagueRankLine', { rank: s.rank, name: s.name, win: s.win, lose: s.lose, pts: s.scoreSum }))
      .join('\n');
    const msg = t('leagueResultText', { groupName: activeSession?.name || '', text: mappedText });

    if (Platform.OS === 'web' && !navigator.share) {
      navigator.clipboard.writeText(msg);
      Alert.alert('알림', '결과가 클립보드에 복사되었습니다. (Ctrl+V로 붙여넣으세요)');
    } else {
      Share.share({ message: msg });
    }
  };

  const saveTemplate = () => {
    if (!isAdmin) return;
    if (leaguePlayers.length === 0) {
      Alert.alert(t('notice'), t('saveListEmpty'));
      return;
    }
    if (savedTemplates.length >= 10) {
      Alert.alert(t('warning'), t('saveListMax'));
      return;
    }
    const newTemplate = { id: Date.now().toString(), players: [...leaguePlayers] };
    setSavedTemplates([...savedTemplates, newTemplate]);
    Alert.alert(t('saveSuccess'), t('saveListSuccess'));
  };

  const loadTemplate = (players) => {
    if (!isAdmin) return;
    const sorted = sortPlayers(
      players.map((n) => globalPlayers.find((p) => p.name === n) || { name: n, club: DEFAULT_CLUB_KEY })
    ).map((p) => p.name);

    setSessions(
      sessions.map((s) => {
        if (s.id === activeSession.id) return { ...s, players: sorted, matches: [] };
        return s;
      })
    );
    Alert.alert(t('notice'), t('loadGroupSuccess'));
  };

  const deleteTemplate = (id) => {
    if (!isAdmin) return;
    setSavedTemplates(savedTemplates.filter((tpl) => tpl.id !== id));
  };

  const renderGridBoard = useMemo(() => {
    const statsMap = {};
    standings.forEach((s) => {
      statsMap[s.name] = s;
    });
    const gridWidth = 90 + leaguePlayers.length * 65 + 50 + 70;

    return (
      <View style={styles.gridContainer}>
        <ScrollView horizontal style={{ width: '100%' }} showsHorizontalScrollIndicator={false}>
          <View
            ref={gridCaptureRef}
            collapsable={false}
            style={{ backgroundColor: '#fcfcfc', paddingHorizontal: 5, paddingVertical: 15, alignSelf: 'flex-start' }}
          >
            <Text style={[styles.captureTitle, { marginBottom: 20, textAlign: 'left', width: gridWidth, paddingLeft: 5 }]}>
              {t('leagueBoardTitle', { groupName: activeSession?.name || '' })}
            </Text>

            <View>
              <View style={styles.row}>
                <View style={[styles.cell, styles.headerCell, { width: 90 }]}>
                  <Text style={styles.headerText}>{t('player')}</Text>
                </View>
                {leaguePlayers.map((p, i) => (
                  <View key={`h-${p}`} style={[styles.cell, styles.headerCell]}>
                    <Text style={[styles.headerText, { color: getColorForPlayer(p, isColorMode) }]}>
                      {i + 1}. {p}
                    </Text>
                  </View>
                ))}
                <View style={[styles.cell, styles.headerCell, { width: 50, backgroundColor: '#eef2f6' }]}>
                  <Text style={[styles.headerText, { color: '#1A73E8' }]}>{t('totalPoints')}</Text>
                </View>
                <View style={[styles.cell, styles.headerCell, { width: 70, backgroundColor: '#eef2f6' }]}>
                  <Text style={[styles.headerText, { color: '#555' }]}>비고</Text>
                </View>
              </View>

              {leaguePlayers.map((rowPlayer, r) => {
                const playerStats = statsMap[rowPlayer];
                const totalScore = playerStats ? playerStats.scoreSum : 0;
                return (
                  <View key={`r-${r}`} style={styles.row}>
                    <View style={[styles.cell, styles.labelCell, { width: 90 }]}>
                      <Text style={[styles.labelText, { color: getColorForPlayer(rowPlayer, isColorMode) }]}>
                        {r + 1}. {rowPlayer}
                      </Text>
                    </View>
                    {leaguePlayers.map((colPlayer, c) => {
                      const match = matchMap[getMatchKey(rowPlayer, colPlayer)];
                      const isSelf = rowPlayer === colPlayer;
                      let displayScore = '';
                      if (!isSelf && match?.completed) {
                        displayScore = match.p1 === rowPlayer ? match.s1 || '0' : match.s2 || '0';
                      }
                      return (
                        <View key={`c-${c}`} style={[styles.cell, isSelf && { backgroundColor: '#eee' }]}>
                          {!isSelf && match?.completed && <Text style={styles.gridScore}>{displayScore}</Text>}
                        </View>
                      );
                    })}
                    <View style={[styles.cell, { width: 50, backgroundColor: '#f8f9fa' }]}>
                      <Text style={[styles.gridScore, { color: '#333' }]}>{totalScore}</Text>
                    </View>
                    <View style={[styles.cell, { width: 70, backgroundColor: '#fff' }]} />
                  </View>
                );
              })}
            </View>

            <View style={{ width: gridWidth, marginTop: 15, paddingHorizontal: 5 }}>
              <Text style={{ fontSize: 11, color: '#666', lineHeight: 18 }}>
                <Text style={{ fontWeight: 'bold' }}>{t('matchOrder')}:</Text> {matchSequenceText}
              </Text>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }, [leaguePlayers, matchMap, standings, t, isColorMode, matchSequenceText, activeSession?.name]);

  // 실시간 보드 화면 (운영자 경기 진행 중 OR 진행자 OR 일반 관전자)
  if ((isMatchActive && matches.length > 0) || !isAdmin) {
    return (
      <View style={styles.screenContainer}>
        <View style={styles.header}>
          {isAdmin ? (
            <TouchableOpacity onPress={() => setIsMatchActive(false)}>
              <Text style={styles.backBtn}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={() => setScreen('Home')}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.headerTitle}>
            {t('prelimBoard', { groupName: activeSession?.name || '' })}{' '}
            {isScorer ? '(진행자)' : !isAdmin ? '(관전)' : ''}
          </Text>
          {canScore ? (
            <TouchableOpacity onPress={handleSaveProgress}>
              <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('saveProgress')}</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 50 }} />
          )}
        </View>

        {/* 상단 조 탭 (진행자·관전자도 모든 조 전환 가능) */}
        <View style={styles.sessionTabContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
          >
            {sessions.map((s) => (
              <TouchableOpacity
                key={s.id}
                style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
                onPress={() => setActiveSessionId(s.id)}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsSummaryModal(true)}>
              <Text style={styles.summaryBtnText}>{t('summaryBtn')}</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>

        {matches.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
            <Text style={{ fontSize: 16, color: '#666', textAlign: 'center', lineHeight: 24 }}>
              {t('waitingLeagueStart', { groupName: activeSession?.name || '' })}
            </Text>
          </View>
        ) : (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: 200, flexGrow: 1 }}
            keyboardShouldPersistTaps="always"
          >
            <View style={{ paddingTop: 20 }}>
              {renderGridBoard}
              <View
                ref={standingsCaptureRef}
                collapsable={false}
                style={[styles.rankSection, { backgroundColor: '#fcfcfc' }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.sectionTitle}>{t('detailedStandings')}</Text>
                  {isAdmin && hasTies && (
                    <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsTieBreakerModal(true)}>
                      <Text style={styles.summaryBtnText}>🏆 동률 순위 결정</Text>
                    </TouchableOpacity>
                  )}
                </View>
                {isAdmin && hasTies && (
                  <Text style={{ fontSize: 12, color: '#EA4335', marginBottom: 10 }}>
                    ※ 토너먼트 자동 연동을 위해 순위가 같은 그룹의 [내부 순위]를 정해주세요.
                  </Text>
                )}

                <View style={[styles.rankRow, { borderBottomWidth: 1, borderColor: '#aaa', paddingBottom: 5 }]}>
                  <Text style={{ width: 40, fontSize: 12, color: '#666', fontWeight: 'bold' }}>{t('rank')}</Text>
                  <Text style={{ flex: 1, fontSize: 12, color: '#666', fontWeight: 'bold' }}>{t('name')}</Text>
                  <Text style={{ width: 60, fontSize: 12, color: '#666', fontWeight: 'bold', textAlign: 'center' }}>
                    {t('winLoss')}
                  </Text>
                  <Text style={{ width: 60, fontSize: 12, color: '#666', fontWeight: 'bold', textAlign: 'right' }}>
                    {t('totalPoints')}
                  </Text>
                </View>
                {standings.map((s, i) => {
                  const isTied =
                    (i > 0 && standings[i - 1].rank === s.rank) ||
                    (i < standings.length - 1 && standings[i + 1].rank === s.rank);
                  return (
                    <View key={`rank-${s.name}`} style={[styles.rankRow, isTied && { backgroundColor: '#FFF9C4' }]}>
                      <Text style={{ width: 40 }}>
                        {s.rank}{' '}
                        {isTied && <Text style={{ color: '#EA4335', fontSize: 10 }}>(내부 {s.internalRank})</Text>}
                      </Text>
                      <Text style={{ flex: 1, fontWeight: 'bold', color: getColorForPlayer(s.name, isColorMode) }}>
                        {s.name}
                      </Text>
                      <Text style={{ width: 60, textAlign: 'center' }}>
                        {t('winLossFormat', { win: s.win, lose: s.lose })}
                      </Text>
                      <Text style={{ width: 60, textAlign: 'right', color: '#1A73E8', fontWeight: 'bold' }}>
                        {s.scoreSum}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            <View style={{ paddingHorizontal: 15, marginTop: 10 }}>
              <View
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}
              >
                <Text style={styles.sectionTitle}>{canScore ? t('scoreBoard') : t('spectatorScoreBoard')}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <TouchableOpacity
                    onPress={() => setIsColorMode(!isColorMode)}
                    style={[styles.sortBtn, isColorMode && { backgroundColor: '#eef2f6', borderColor: '#1A73E8' }]}
                  >
                    <Text style={[styles.sortBtnText, isColorMode && { color: '#1A73E8' }]}>{t('colorMode')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('default')}
                    style={[styles.sortBtn, scoreSort === 'default' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'default' && { color: '#fff' }]}>
                      {t('sortDefault')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('name')}
                    style={[styles.sortBtn, scoreSort === 'name' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'name' && { color: '#fff' }]}>
                      {t('sortName')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('class')}
                    style={[styles.sortBtn, scoreSort === 'class' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'class' && { color: '#fff' }]}>
                      {t('sortClass')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            <View style={{ backgroundColor: '#fcfcfc', paddingVertical: 10 }}>
              {displayedMatches.map((m) => (
                <LeagueMatchCard
                  key={m.id}
                  matchInfo={m}
                  idx={m.orgIdx}
                  updateScore={updateScore}
                  isColorMode={isColorMode}
                  canScore={canScore}
                />
              ))}
            </View>

            <View style={{ flexDirection: 'row', paddingHorizontal: 15, marginTop: 20, marginBottom: 15 }}>
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#FBBC04' }]} onPress={shareStandings}>
                <Text style={styles.actionBtn3Text}>📤 결과 공유</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#34A853', marginLeft: 8, marginRight: 8 }]}
                onPress={() => setIsLeagueSaveModal(true)}
              >
                <Text style={styles.actionBtn3Text}>⬇️ 이미지 저장</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#5F6368' }]} onPress={handlePrint}>
                <Text style={styles.actionBtn3Text}>🖨️ 결과 인쇄</Text>
              </TouchableOpacity>
            </View>

            <View style={{ height: 400 }} />
          </ScrollView>
        )}

        {isAdmin && (
          <Modal visible={isTieBreakerModal} transparent animationType="slide">
            <View style={styles.modalBg}>
              <View style={[styles.modalBox, { height: '70%', padding: 25 }]}>
                <Text style={styles.sectionTitle}>🏆 동률 순위 수동 결정</Text>
                <Text style={{ fontSize: 12, color: '#666', marginBottom: 15 }}>
                  순위가 동일한 선수 그룹에 대해 토너먼트 진출 시 적용될 내부 순위(우선순위) 숫자를 지정해주세요. (낮은
                  숫자 우선)
                </Text>
                <ScrollView style={{ flex: 1 }}>
                  {(() => {
                    const tiedRanks = [
                      ...new Set(
                        standings
                          .filter(
                            (s, i, arr) =>
                              (i > 0 && s.rank === arr[i - 1].rank) ||
                              (i < arr.length - 1 && s.rank === arr[i + 1].rank)
                          )
                          .map((s) => s.rank)
                      )
                    ];
                    return tiedRanks.map((r) => {
                      const playersInRank = standings.filter((s) => s.rank === r);
                      return (
                        <View
                          key={`tie-r-${r}`}
                          style={{ marginBottom: 20, backgroundColor: '#f9f9f9', padding: 10, borderRadius: 8 }}
                        >
                          <Text style={{ fontWeight: 'bold', color: '#1A73E8', marginBottom: 10 }}>
                            공동 {r}위 그룹
                          </Text>
                          {playersInRank.map((p) => (
                            <View
                              key={`tie-p-${p.name}`}
                              style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}
                            >
                              <Text style={{ flex: 1, fontWeight: '500', color: '#333' }}>{p.name}</Text>
                              <Text style={{ fontSize: 12, marginRight: 10 }}>내부 순위:</Text>
                              <TextInput
                                style={{
                                  borderWidth: 1,
                                  borderColor: '#ccc',
                                  borderRadius: 5,
                                  width: 40,
                                  textAlign: 'center',
                                  padding: 5,
                                  backgroundColor: '#fff'
                                }}
                                keyboardType="numeric"
                                value={String(tieBreakers[p.name] || '')}
                                placeholder="0"
                                onChangeText={(v) => updateTieBreaker(p.name, v)}
                              />
                            </View>
                          ))}
                        </View>
                      );
                    });
                  })()}
                </ScrollView>
                <TouchableOpacity
                  style={[
                    styles.actionBtn,
                    { backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 15 }
                  ]}
                  onPress={() => setIsTieBreakerModal(false)}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>확인 및 적용</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        <Modal visible={isLeagueSaveModal} transparent animationType="fade">
          <View style={styles.modalBg}>
            <View style={styles.modalBox}>
              <Text style={styles.sectionTitle}>{t('selectSaveOption')}</Text>
              <TouchableOpacity
                style={styles.exportListItem}
                onPress={() => {
                  captureAndSaveImage(gridCaptureRef);
                  setIsLeagueSaveModal(false);
                }}
              >
                <Text style={styles.exportListText}>📊 {t('saveGrid')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.exportListItem}
                onPress={() => {
                  captureAndSaveImage(standingsCaptureRef);
                  setIsLeagueSaveModal(false);
                }}
              >
                <Text style={styles.exportListText}>🏆 {t('saveStandings')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.exportListItem}
                onPress={() => {
                  captureAndSaveImage(printableScorecardsRef);
                  setIsLeagueSaveModal(false);
                }}
              >
                <Text style={styles.exportListText}>🖨️ {t('savePrintableScorecards')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.exportListItem} onPress={captureAndSaveIndividualImages}>
                <Text style={styles.exportListText}>🖨️ {t('saveIndividualScorecards')}</Text>
              </TouchableOpacity>

              <Text style={{ fontSize: 12, color: '#EA4335', marginTop: 15, textAlign: 'center' }}>
                ※ 모바일 웹 브라우저 캡처 시 화면이 잘릴 수 있습니다. 가급적 [결과 인쇄하기(PDF)]를 권장합니다.
              </Text>

              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 15 }
                ]}
                onPress={() => setIsLeagueSaveModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        <Modal visible={isSummaryModal} transparent animationType="slide">
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { height: '80%', padding: 0 }]}>
              <View style={{ backgroundColor: '#1A73E8', padding: 20, borderTopLeftRadius: 15, borderTopRightRadius: 15 }}>
                <Text style={{ color: '#fff', fontSize: 18, fontWeight: 'bold', textAlign: 'center' }}>
                  {t('summaryTitle')}
                </Text>
              </View>

              <ScrollView style={{ flex: 1 }}>
                <View ref={summaryCaptureRef} collapsable={false} style={{ padding: 20, backgroundColor: '#fff' }}>
                  {sessions.map((s) => {
                    const sMap = {};
                    (s.matches || []).forEach((m) => {
                      sMap[getMatchKey(m.p1, m.p2)] = m;
                    });
                    const st = calculateStandingsData(
                      s.players || [],
                      s.matches || [],
                      rankingSystem,
                      sMap,
                      s.tieBreakers || {}
                    );
                    const hasMatches = (s.matches || []).length > 0;

                    return (
                      <View
                        key={`sum-${s.id}`}
                        style={{
                          marginBottom: 25,
                          backgroundColor: '#f9f9f9',
                          borderRadius: 10,
                          padding: 15,
                          borderWidth: 1,
                          borderColor: '#eee'
                        }}
                      >
                        <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#1A73E8', marginBottom: 10 }}>
                          📌 {s.name}
                        </Text>
                        {!hasMatches ? (
                          <Text style={{ color: '#999', fontSize: 13 }}>{t('noDataGroup')}</Text>
                        ) : (
                          st.slice(0, 3).map((playerStat, i) => (
                            <View
                              key={`sum-p-${playerStat.name}`}
                              style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 5 }}
                            >
                              <Text
                                style={{
                                  width: 35,
                                  fontWeight: 'bold',
                                  color: i === 0 ? '#FBC02D' : i === 1 ? '#9E9E9E' : '#795548'
                                }}
                              >
                                {playerStat.rank}위
                              </Text>
                              <Text style={{ flex: 1, fontWeight: '600', color: '#333' }}>{playerStat.name}</Text>
                              <Text style={{ fontSize: 12, color: '#666' }}>
                                {playerStat.win}승 {playerStat.lose}패 ({playerStat.scoreSum}점)
                              </Text>
                            </View>
                          ))
                        )}
                      </View>
                    );
                  })}
                </View>
              </ScrollView>

              <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: '#eee' }}>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    padding: 15,
                    backgroundColor: '#f0f0f0',
                    alignItems: 'center',
                    borderBottomLeftRadius: 15
                  }}
                  onPress={() => setIsSummaryModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#555' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    padding: 15,
                    backgroundColor: '#1A73E8',
                    alignItems: 'center',
                    borderBottomRightRadius: 15
                  }}
                  onPress={() => captureAndSaveImage(summaryCaptureRef)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveImage')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        <View pointerEvents="none" style={{ position: 'absolute', top: -10000, left: 0, opacity: 0 }}>
          <View ref={printableScorecardsRef} collapsable={false} style={{ width: 800, backgroundColor: '#fff', padding: 20 }}>
            <Text style={{ fontSize: 24, fontWeight: 'bold', textAlign: 'center', marginBottom: 30 }}>
              {t('matchScorecardTitle', { groupName: activeSession?.name })}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              {displayedMatches.map((m, i) => (
                <View
                  key={`print-${m.id}`}
                  ref={(el) => (individualScorecardRefs.current[m.id] = el)}
                  collapsable={false}
                  style={{
                    width: '48%',
                    borderWidth: 2,
                    borderColor: '#000',
                    marginBottom: 20,
                    padding: 15,
                    borderRadius: 10,
                    backgroundColor: '#fff'
                  }}
                >
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: 'bold',
                      textAlign: 'center',
                      marginBottom: 15,
                      color: '#1A73E8'
                    }}
                  >
                    [ {activeSession?.name} ]
                  </Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      borderBottomWidth: 1,
                      borderColor: '#ccc',
                      paddingBottom: 10,
                      marginBottom: 15
                    }}
                  >
                    <Text style={{ fontSize: 18, fontWeight: 'bold' }}>Match {i + 1}</Text>
                    <Text style={{ fontSize: 16 }}>{t('matchRefAndTable', { ref: m.referee || '         ' })}</Text>
                  </View>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-around',
                      alignItems: 'center',
                      marginBottom: 20
                    }}
                  >
                    <Text style={{ fontSize: 22, fontWeight: 'bold', flex: 1, textAlign: 'center', color: '#000' }}>
                      {m.p1}
                    </Text>
                    <Text style={{ fontSize: 16, color: '#666', marginHorizontal: 10 }}>VS</Text>
                    <Text style={{ fontSize: 22, fontWeight: 'bold', flex: 1, textAlign: 'center', color: '#000' }}>
                      {m.p2}
                    </Text>
                  </View>
                  {[1, 2, 3, 4, 5].map((g) => (
                    <View
                      key={`g-${g}`}
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}
                    >
                      <Text style={{ width: 60, fontSize: 16, fontWeight: '500', color: '#555' }}>
                        {t('gameNum', { num: g })}
                      </Text>
                      <View style={{ width: 60, height: 35, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                      <Text style={{ marginHorizontal: 15, fontSize: 18 }}> : </Text>
                      <View style={{ width: 60, height: 35, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                    </View>
                  ))}
                  <View
                    style={{
                      borderTopWidth: 2,
                      borderColor: '#000',
                      paddingTop: 15,
                      marginTop: 10,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Text style={{ fontWeight: 'bold', marginRight: 15, fontSize: 16 }}>{t('finalScore')}</Text>
                    <View style={{ width: 50, height: 35, borderWidth: 3, borderColor: '#000', borderRadius: 5 }} />
                    <Text style={{ marginHorizontal: 10, fontSize: 18 }}>:</Text>
                    <View style={{ width: 50, height: 35, borderWidth: 3, borderColor: '#000', borderRadius: 5 }} />
                  </View>
                  <View style={{ marginTop: 15, alignItems: 'center' }}>
                    <Text style={{ fontWeight: 'bold', fontSize: 16 }}>{t('finalWinner')}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        </View>
      </View>
    );
  }

  // 운영자 전용: 리그전 조 편성 화면
  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('prelimSetup')}</Text>
        <View style={{ width: 50 }} />
      </View>

      <View style={styles.sessionTabContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
        >
          {sessions.map((s) => (
            <TouchableOpacity
              key={s.id}
              style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
              onPress={() => setActiveSessionId(s.id)}
            >
              <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                {s.name}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={styles.sessionTabAdd} onPress={() => setIsAddSessionModal(true)}>
            <Text style={styles.sessionTabAddText}>{t('addGroup')}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsSummaryModal(true)}>
            <Text style={styles.summaryBtnText}>{t('summaryBtn')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 50 }} keyboardShouldPersistTaps="handled">
        <View style={styles.leagueSection}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
            <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>📌 [{activeSession?.name}] 명단 설정</Text>
            <TouchableOpacity onPress={deleteActiveSession}>
              <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.sectionTitle, { marginTop: 15 }]}>{t('loadFromDb')}</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ marginBottom: 10, maxHeight: 50 }}
            contentContainerStyle={{ alignItems: 'center' }}
          >
            <TouchableOpacity
              style={[styles.clubTab, !clubFilter && styles.clubTabActive]}
              onPress={() => setClubFilter(null)}
            >
              <Text style={[styles.clubTabText, !clubFilter && styles.clubTabTextActive]}>{t('all')}</Text>
            </TouchableOpacity>
            {clubs.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.clubTab, clubFilter === c && styles.clubTabActive]}
                onPress={() => setClubFilter(c)}
              >
                <Text style={[styles.clubTabText, clubFilter === c && styles.clubTabTextActive]}>
                  {getDisplayClubName(c, t)}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <Text style={styles.infoText}>{t('swipeInstruction')}</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ marginBottom: 15, paddingBottom: 5 }}
            keyboardShouldPersistTaps="handled"
          >
            {availablePlayers.length === 0 ? (
              <Text style={{ color: '#999', marginVertical: 10, marginHorizontal: 5 }}>{t('noAvailablePlayers')}</Text>
            ) : null}
            {availablePlayers.map((pName) => (
              <TouchableOpacity
                key={`avail-${pName}`}
                style={[styles.inactiveTag, { marginBottom: 0 }]}
                onPress={() => addPlayer(pName)}
              >
                <Text style={{ color: '#555' }}>{pName} +</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <Text style={[styles.sectionTitle, { marginTop: 10 }]}>
            {t('confirmedPlayers', { groupName: activeSession?.name || '', count: leaguePlayers.length })}
          </Text>
          <View style={[styles.tagWrap, { minHeight: 50, padding: 10, backgroundColor: '#f9f9f9', borderRadius: 8 }]}>
            {leaguePlayers.length === 0 ? <Text style={{ color: '#999' }}>{t('noSelectedPlayers')}</Text> : null}
            {leaguePlayers.map((p) => (
              <TouchableOpacity key={`selected-${p}`} style={styles.tag} onPress={() => removePlayer(p)}>
                <Text>{p} ✕</Text>
              </TouchableOpacity>
            ))}
          </View>

          {matches.length > 0 ? (
            <View style={{ flexDirection: 'row', marginTop: 20, gap: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, backgroundColor: '#34A853' }]}
                onPress={() => setIsMatchActive(true)}
              >
                <Text style={styles.genBtnText}>{t('enterBoardBtn', { groupName: activeSession?.name || '' })}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.genBtn, { backgroundColor: '#EA4335' }]} onPress={resetMatches}>
                <Text style={styles.genBtnText}>{t('resetBoardBtn')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={[styles.genBtn, { marginTop: 20 }]} onPress={generateSchedule}>
              <Text style={styles.genBtnText}>{t('genMatchesBtn')}</Text>
            </TouchableOpacity>
          )}

          <Text style={[styles.sectionTitle, { marginTop: 30 }]}>{t('rankingMethodTitle')}</Text>
          <View style={styles.radioGroup}>
            <TouchableOpacity
              style={[styles.radioBtn, rankingSystem === 'points' && styles.radioBtnActive]}
              onPress={() => setRankingSystem('points')}
            >
              <Text style={[styles.radioText, rankingSystem === 'points' && styles.radioTextActive]}>
                {t('rankPoints')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.radioBtn, rankingSystem === 'wins' && styles.radioBtnActive]}
              onPress={() => setRankingSystem('wins')}
            >
              <Text style={[styles.radioText, rankingSystem === 'wins' && styles.radioTextActive]}>
                {t('rankWins')}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={{ marginTop: 30, borderTopWidth: 1, borderColor: '#eee', paddingTop: 20 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
              <Text style={styles.sectionTitle}>{t('savedGroupsInfo')}</Text>
              <TouchableOpacity style={styles.saveGroupBtn} onPress={saveTemplate}>
                <Text style={styles.saveGroupBtnText}>{t('saveCurrentList')}</Text>
              </TouchableOpacity>
            </View>
            {savedTemplates.length === 0 ? (
              <Text style={{ color: '#999', textAlign: 'center', padding: 10 }}>{t('noSavedGroups')}</Text>
            ) : (
              savedTemplates.map((template, index) => (
                <View key={template.id} style={styles.groupRow}>
                  <Text style={styles.groupName}>{t('template', { index: index + 1 })}</Text>
                  <Text style={styles.groupPlayers} numberOfLines={2}>
                    {template.players.join(', ')}
                  </Text>
                  <View style={styles.groupActionBtnWrap}>
                    <TouchableOpacity style={styles.groupLoadBtn} onPress={() => loadTemplate(template.players)}>
                      <Text style={styles.groupActionText}>{t('load')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.groupDelBtn} onPress={() => deleteTemplate(template.id)}>
                      <Text style={styles.groupActionText}>{t('delete')}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </View>
        </View>
      </ScrollView>

      <Modal visible={isAddSessionModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 30 }]}>
            <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, width: '100%', marginBottom: 25, fontSize: 16 }]}
              placeholder={t('groupNamePlaceholder')}
              placeholderTextColor="#999"
              value={sessionNameInput}
              onChangeText={setSessionNameInput}
              maxLength={15}
            />
            <View style={{ flexDirection: 'row', gap: 15 }}>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={() => setIsAddSessionModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={addNewSession}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={isSummaryModal} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { height: '80%', padding: 0 }]}>
            <View style={{ backgroundColor: '#1A73E8', padding: 20, borderTopLeftRadius: 15, borderTopRightRadius: 15 }}>
              <Text style={{ color: '#fff', fontSize: 18, fontWeight: 'bold', textAlign: 'center' }}>
                {t('summaryTitle')}
              </Text>
            </View>

            <ScrollView style={{ flex: 1 }}>
              <View ref={summaryCaptureRef} collapsable={false} style={{ padding: 20, backgroundColor: '#fff' }}>
                {sessions.map((s) => {
                  const sMap = {};
                  (s.matches || []).forEach((m) => {
                    sMap[getMatchKey(m.p1, m.p2)] = m;
                  });
                  const st = calculateStandingsData(
                    s.players || [],
                    s.matches || [],
                    rankingSystem,
                    sMap,
                    s.tieBreakers || {}
                  );
                  const hasMatches = (s.matches || []).length > 0;

                  return (
                    <View
                      key={`sum-${s.id}`}
                      style={{
                        marginBottom: 25,
                        backgroundColor: '#f9f9f9',
                        borderRadius: 10,
                        padding: 15,
                        borderWidth: 1,
                        borderColor: '#eee'
                      }}
                    >
                      <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#1A73E8', marginBottom: 10 }}>
                        📌 {s.name}
                      </Text>
                      {!hasMatches ? (
                        <Text style={{ color: '#999', fontSize: 13 }}>{t('noDataGroup')}</Text>
                      ) : (
                        st.slice(0, 3).map((playerStat, i) => (
                          <View
                            key={`sum-p-${playerStat.name}`}
                            style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 5 }}
                          >
                            <Text
                              style={{
                                width: 35,
                                fontWeight: 'bold',
                                color: i === 0 ? '#FBC02D' : i === 1 ? '#9E9E9E' : '#795548'
                              }}
                            >
                              {playerStat.rank}위
                            </Text>
                            <Text style={{ flex: 1, fontWeight: '600', color: '#333' }}>{playerStat.name}</Text>
                            <Text style={{ fontSize: 12, color: '#666' }}>
                              {playerStat.win}승 {playerStat.lose}패 ({playerStat.scoreSum}점)
                            </Text>
                          </View>
                        ))
                      )}
                    </View>
                  );
                })}
              </View>
            </ScrollView>

            <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: '#eee' }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 15,
                  backgroundColor: '#f0f0f0',
                  alignItems: 'center',
                  borderBottomLeftRadius: 15
                }}
                onPress={() => setIsSummaryModal(false)}
              >
                <Text style={{ fontWeight: 'bold', color: '#555' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 15,
                  backgroundColor: '#1A73E8',
                  alignItems: 'center',
                  borderBottomRightRadius: 15
                }}
                onPress={() => captureAndSaveImage(summaryCaptureRef)}
              >
                <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveImage')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Part 9. 리그전(조별 예선) 편성 및 실시간 현황판 끝까지



// Part 10. 전체 UI 스타일시트
// 주요 내용: 앱 전반의 레이아웃, 버튼, 입력창, 모달, 대진표 트리, 리그전 그리드 표 스타일 정의.


// ==========================================
// 🎨 스타일 시트
// ==========================================
const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#fcfcfc' },
  container: { flex: 1 },
  screenContainer: { flex: 1, width: '100%', maxWidth: '100%', overflow: 'hidden' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 15,
    borderBottomWidth: 1,
    borderColor: '#ddd',
    backgroundColor: '#fff'
  },
  backBtn: { fontSize: 14, color: '#1A73E8', fontWeight: 'bold' },
  headerTitle: { fontSize: 18, fontWeight: 'bold', color: '#333' },
  homeContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  smallBadge: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    borderWidth: 1,
    borderColor: '#ddd'
  },
  langSwitchBtn: {
    position: 'absolute',
    top: 20,
    right: 20,
    backgroundColor: '#f0f0f0',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#ddd'
  },
  langSwitchBtnInline: {
    backgroundColor: '#f0f0f0',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#ddd'
  },
  langSwitchText: { fontSize: 13, fontWeight: 'bold', color: '#333' },
  mainLogo: { fontSize: 60, marginBottom: 10 },
  mainTitle: { fontSize: 26, fontWeight: 'bold', marginBottom: 40, color: '#333' },
  menuBtn: { width: '100%', backgroundColor: '#34A853', padding: 20, borderRadius: 15, marginBottom: 15, elevation: 3 },
  menuBtnText: { color: '#fff', fontSize: 18, fontWeight: 'bold', textAlign: 'center' },
  manualMenuBtn: {
    width: '100%',
    backgroundColor: '#f8f9fa',
    padding: 15,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#ddd',
    elevation: 1
  },
  manualMenuBtnText: { color: '#555', fontSize: 16, fontWeight: 'bold', textAlign: 'center' },
  manualContent: { padding: 20, paddingBottom: 50 },
  manualSection: { marginBottom: 30 },
  manualSectionTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#1A73E8',
    marginBottom: 15,
    borderBottomWidth: 2,
    borderColor: '#1A73E8',
    paddingBottom: 5
  },
  manualBox: { backgroundColor: '#fff', padding: 15, borderRadius: 10, borderWidth: 1, borderColor: '#eee', elevation: 1 },
  manualText: { fontSize: 14, color: '#444', lineHeight: 22, marginBottom: 8 },
  boldText: { fontWeight: 'bold', color: '#222' },
  fieldLabel: { fontSize: 13, fontWeight: 'bold', color: '#333', marginBottom: 6, marginLeft: 2 },
  inputRow: { flexDirection: 'row', marginBottom: 10 },
  inputRowBox: { flexDirection: 'row', marginBottom: 10, backgroundColor: '#f5f5f5', padding: 10, borderRadius: 8 },
  input: {
    flex: 1,
    borderBottomWidth: 2,
    borderColor: '#1A73E8',
    marginRight: 10,
    padding: 8,
    fontSize: 15,
    color: '#333',
    minHeight: 45
  },
  addBtn: { backgroundColor: '#1A73E8', paddingHorizontal: 15, justifyContent: 'center', borderRadius: 8 },
  addBtnText: { color: '#fff', fontWeight: 'bold' },
  importBtn: { backgroundColor: '#f0f0f0', padding: 10, borderRadius: 8, marginBottom: 15, alignItems: 'center' },
  importBtnText: { color: '#555', fontSize: 13, fontWeight: 'bold' },
  tagWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  tag: {
    backgroundColor: '#eef2f6',
    padding: 10,
    borderRadius: 20,
    marginRight: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#d1e3f8'
  },
  inactiveTag: {
    backgroundColor: '#fff',
    padding: 10,
    borderRadius: 20,
    marginRight: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#ccc',
    borderStyle: 'dashed'
  },
  sectionTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 10, color: '#1A73E8' },
  infoText: { fontSize: 13, color: '#666', marginBottom: 10 },
  radioGroup: { flexDirection: 'row', marginBottom: 15 },
  radioBtn: {
    flex: 1,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#ccc',
    alignItems: 'center',
    marginHorizontal: 5,
    borderRadius: 8,
    backgroundColor: '#f9f9f9'
  },
  radioBtnActive: { borderColor: '#1A73E8', backgroundColor: '#eef2f6' },
  radioText: { fontSize: 14, color: '#555', fontWeight: 'bold' },
  radioTextActive: { color: '#1A73E8' },
  seedRow: { marginBottom: 15, paddingBottom: 10, borderBottomWidth: 1, borderColor: '#eee' },
  seedLabel: { fontSize: 14, marginBottom: 8, color: '#333' },
  smallTag: {
    backgroundColor: '#f0f0f0',
    padding: 10,
    borderRadius: 20,
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#ddd'
  },
  genBtn: { backgroundColor: '#1A73E8', padding: 15, borderRadius: 8, alignItems: 'center', elevation: 2 },
  genBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  modalBox: { width: '90%', maxWidth: 460, backgroundColor: '#fff', padding: 25, borderRadius: 15, alignItems: 'stretch' },
  textArea: {
    width: '100%',
    height: 200,
    backgroundColor: '#f9f9f9',
    padding: 10,
    borderRadius: 8,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: '#eee',
    color: '#333'
  },
  winnerBtn: { backgroundColor: '#1A73E8', padding: 15, borderRadius: 10, width: '45%', alignItems: 'center' },
  winnerBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  bracketBoard: { backgroundColor: '#ffffff', minHeight: 700, padding: 10, alignSelf: 'flex-start' },
  roundColumn: { width: 140, marginRight: 35, alignItems: 'center' },
  roundTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#1A73E8',
    marginBottom: 20,
    backgroundColor: '#eef2f6',
    paddingHorizontal: 15,
    paddingVertical: 5,
    borderRadius: 15
  },
  matchesColumn: { flex: 1, justifyContent: 'space-around', width: '100%' },
  matchWrapper: { flexDirection: 'row', alignItems: 'center', marginVertical: 10 },
  treeMatchCard: {
    backgroundColor: '#fff',
    width: 130,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#ccc',
    overflow: 'hidden',
    elevation: 2
  },
  playerSlot: { paddingVertical: 8, paddingHorizontal: 5, alignItems: 'center', backgroundColor: '#fdfdfd' },
  winnerSlot: { backgroundColor: '#34A853' },
  treeDivider: { height: 1, backgroundColor: '#eee', width: '100%' },
  treePlayerText: { fontSize: 13, color: '#333' },
  connectorLine: { height: 2, width: 35, backgroundColor: '#ccc', position: 'absolute', right: -35 },
  leagueSection: { padding: 15, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eee' },
  captureTitle: { fontSize: 18, fontWeight: 'bold', textAlign: 'center', marginBottom: 20, color: '#333' },
  gridContainer: { paddingHorizontal: 15, width: '100%' },
  row: { flexDirection: 'row' },
  cell: {
    width: 65,
    height: 40,
    borderWidth: 0.5,
    borderColor: '#ddd',
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0
  },
  headerCell: { backgroundColor: '#f8f9fa' },
  headerText: { fontSize: 10, fontWeight: 'bold', textAlign: 'center' },
  labelCell: { backgroundColor: '#f8f9fa', paddingHorizontal: 2 },
  labelText: { fontSize: 11, fontWeight: 'bold', textAlign: 'center' },
  gridScore: { fontSize: 13, fontWeight: 'bold', color: '#1A73E8' },
  rankSection: { padding: 15, marginTop: 10 },
  rankRow: { flexDirection: 'row', paddingVertical: 10, borderBottomWidth: 0.5, borderColor: '#eee', alignItems: 'center' },
  leagueMatchCard: {
    backgroundColor: '#fff',
    marginHorizontal: 15,
    marginBottom: 8,
    padding: 15,
    borderRadius: 10,
    elevation: 1,
    borderWidth: 1,
    borderColor: '#eee'
  },
  matchInfo: { fontSize: 12, color: '#1A73E8', marginBottom: 10 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  leagueMatchPlayer: { flex: 1, textAlign: 'center', fontWeight: '600', fontSize: 15 },
  scoreControl: { flexDirection: 'row', alignItems: 'center' },
  scoreBtn: {
    width: 28,
    height: 28,
    backgroundColor: '#f0f0f0',
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#ddd'
  },
  scoreBtnText: { fontSize: 16, fontWeight: 'bold', color: '#555' },
  scoreInput: {
    width: 34,
    textAlign: 'center',
    fontSize: 18,
    color: '#333',
    fontWeight: 'bold',
    padding: 0,
    marginHorizontal: 3,
    borderBottomWidth: 1,
    borderColor: '#1A73E8'
  },
  actionBtn: { justifyContent: 'center', alignItems: 'center' },
  clubTabBar: {
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderColor: '#eee',
    maxHeight: 55,
    minHeight: 50,
    flexGrow: 0,
    paddingVertical: 8
  },
  clubTab: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginRight: 8,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    borderWidth: 1,
    borderColor: '#ddd',
    alignSelf: 'center'
  },
  clubTabActive: { backgroundColor: '#1A73E8', borderColor: '#1A73E8' },
  clubTabText: { fontSize: 13, fontWeight: 'bold', color: '#555' },
  clubTabTextActive: { color: '#fff' },
  addingToClubHint: {
    fontSize: 13,
    color: '#34A853',
    fontWeight: 'bold',
    marginBottom: 15,
    backgroundColor: '#EAF3DE',
    padding: 10,
    borderRadius: 8,
    textAlign: 'center'
  },
  exportListItem: { paddingVertical: 15, borderBottomWidth: 1, borderColor: '#eee' },
  exportListText: { fontSize: 16, color: '#333', fontWeight: '500' },
  sortBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 15, borderWidth: 1, borderColor: '#ddd', marginLeft: 5 },
  sortBtnText: { fontSize: 11, color: '#555', fontWeight: 'bold' },
  playerListItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: '#eee'
  },
  playerListName: { fontSize: 16, fontWeight: 'bold', color: '#333' },
  playerListSub: { fontSize: 12, color: '#666', marginTop: 4 },
  playerItemActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  playerEditBtn: { padding: 10, backgroundColor: '#E8F0FE', borderRadius: 8 },
  playerDeleteBtn: { padding: 10, backgroundColor: '#fdeeea', borderRadius: 8 },
  sessionTabContainer: { backgroundColor: '#fff', paddingVertical: 10, borderBottomWidth: 1, borderColor: '#ddd' },
  sessionTab: {
    paddingVertical: 8,
    paddingHorizontal: 20,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    marginRight: 10,
    borderWidth: 1,
    borderColor: '#ccc'
  },
  sessionTabActive: { backgroundColor: '#1A73E8', borderColor: '#1A73E8' },
  sessionTabText: { fontSize: 14, fontWeight: 'bold', color: '#555' },
  sessionTabTextActive: { color: '#fff' },
  sessionTabAdd: {
    paddingVertical: 8,
    paddingHorizontal: 15,
    borderRadius: 20,
    backgroundColor: '#eef2f6',
    borderWidth: 1,
    borderColor: '#1A73E8',
    borderStyle: 'dashed',
    justifyContent: 'center'
  },
  sessionTabAddText: { color: '#1A73E8', fontWeight: 'bold', fontSize: 13 },
  summaryBtn: {
    paddingVertical: 8,
    paddingHorizontal: 15,
    borderRadius: 20,
    backgroundColor: '#FBE9E7',
    borderWidth: 1,
    borderColor: '#FF7043',
    marginLeft: 15,
    justifyContent: 'center'
  },
  summaryBtnText: { color: '#D84315', fontWeight: 'bold', fontSize: 13 },
  saveGroupBtn: { backgroundColor: '#1A73E8', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 20, elevation: 1 },
  saveGroupBtnText: { color: '#fff', fontSize: 12, fontWeight: 'bold' },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f9f9f9',
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#eee'
  },
  groupName: { width: 70, fontWeight: 'bold', color: '#1A73E8', fontSize: 13 },
  groupPlayers: { flex: 1, fontSize: 12, color: '#555', paddingRight: 10 },
  groupActionBtnWrap: { flexDirection: 'row' },
  groupLoadBtn: { backgroundColor: '#34A853', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 5, marginRight: 5 },
  groupDelBtn: { backgroundColor: '#EA4335', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 5 },
  groupActionText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
  actionBtn3: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 1.5
  },
  actionBtn3Text: { color: '#fff', fontWeight: 'bold', fontSize: 13 }
});

// Part 10. 전체 UI 스타일시트 끝까지