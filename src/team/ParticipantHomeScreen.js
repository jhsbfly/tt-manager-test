// src/team/ParticipantHomeScreen.js
// v14.1 참가 선수 전용 메인 허브 ('🎯 내 경기 홈')
// - 로그인 즉시 대회 진행 단계(접수 중 / 조 편성 완료 / 경기 진행 중 / 완료·종료)를 자동 판별
// - 배정된 조·팀원 명단, 미완료 우선 내 출전 경기 목록, 배정 탁구대 호출 배지, 원클릭 점수 입력 딥링크 제공

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { collection, getDocs, onSnapshot } from 'firebase/firestore';
import { TournamentTopNavBar } from '../../tournamentInfoScreens';
import {
  normalizeName,
  stripGradeSuffix,
  isPlayerInMatch,
  calculateStandingsData,
  getMatchKey,
  deserializeRoundsFromFirestore,
  deserializeTourneySessionsFromFirestore,
  getRegistrationCloseState,
  splitPlayerNameAndGrade,
  DEFAULT_CLUB_KEY,
} from '../../appUtils';
import {
  formatShortPlayerName,
  getShortGradeText,
  getDefaultKnockoutPresets,
  getTeamBracketDocId,
  isSoloTeamEntry,
} from './teamDivisionUtils';
import { extractLeagueMatches } from './firestoreOptimizedUtils';
import { calculateStandingsWithExceptions } from './dayOfExceptionUtils';
import { splitTeamOriginTag } from './PrecisionBracketBoard';
import {
  makeLegacyIndLeagueMatchKey,
  makeIndDivLeagueMatchKey,
  makeIndKnockoutMatchKey,
  makeTeamLeagueMatchKey,
  makeTeamKnockoutMatchKey,
  formatTableBadgeText,
} from './tableBoardUtils';

const isIndMatchDone = (m) => {
  if (!m || m.isVoid) return false;
  if (m.completed) return true;
  const s1 = String(m.s1 ?? '').trim();
  const s2 = String(m.s2 ?? '').trim();
  return s1 !== '' && s2 !== '';
};

const formatTeamMembersShort = (members = []) => {
  if (!Array.isArray(members) || members.length === 0) return '';
  return members
    .map((m) => {
      const rawName = String(m?.name || '');
      const parsed = splitPlayerNameAndGrade(m?.realName || rawName, m?.grade);
      const pure = String(m?.realName || parsed.realName || rawName)
        .replace(/\((?:선수부|선|\d{1,2})[+-]?부?[+-]?(?:·[^)]+)?\)\s*$/g, '')
        .trim();
      if (!pure) return '';
      const resolvedGrade =
        m?.grade !== null && m?.grade !== undefined && m?.grade !== ''
          ? m.grade
          : parsed.grade;
      const gTxt = getShortGradeText(resolvedGrade);
      const pm =
        m?.plusMinus === '+' || m?.plusMinus === '-'
          ? m.plusMinus
          : m?.gradePlus === true || rawName.includes('+') || parsed.plusMinus === '+'
          ? '+'
          : rawName.includes('-') || parsed.plusMinus === '-'
          ? '-'
          : '';
      return `${pure}${gTxt}${pm}`;
    })
    .filter(Boolean)
    .join(', ');
};

export default function ParticipantHomeScreen({
  db,
  tournament,
  allActiveTournaments = [],
  onSwitchTournament = null,
  playerScorer = null,
  isEnhancedTournament = false,
  groupAssignmentsMap = {},
  individualEntries = [],
  teamEntries = [],
  tableLookupMap = {},
  tableBoardHasTwoFloors = false,
  shouldUseLiveSync = true,
  lastTourneySyncAt = 0,
  allowLeagueSelfScore = true,
  allowTourneySelfScore = true,
  pendingCount = 0,
  unreadNoticeCount = 0,
  onOpenNoticeCenter = null,
  onSelectTab,
  onOpenMatchPlay,
  onBackToList,
}) {
  const tournamentId = tournament?.id;
  const isClosed = Boolean(tournament?.isClosed);
  const details = tournament?.details || {};
  const closeState = useMemo(() => getRegistrationCloseState(tournament), [tournament]);

  const [loading, setLoading] = useState(Boolean(isEnhancedTournament));
  const [indDivisionsMap, setIndDivisionsMap] = useState({});
  const [teamLeaguesMap, setTeamLeaguesMap] = useState({});
  const [bracketsMap, setBracketsMap] = useState({});
  const [localIndEntries, setLocalIndEntries] = useState([]);
  const [localTeamEntries, setLocalTeamEntries] = useState([]);
  const [matchFilter, setMatchFilter] = useState('all'); // 'all' | 'pending' | 'done'

  const effectiveIndEntries =
    Array.isArray(individualEntries) && individualEntries.length > 0
      ? individualEntries
      : localIndEntries;
  const effectiveTeamEntries =
    Array.isArray(teamEntries) && teamEntries.length > 0
      ? teamEntries
      : localTeamEntries;

  // 오픈·다중부서 대회일 때 내 경기 진행 데이터 구독/조회 (ind_divisions, team_leagues, brackets + 신청 원본 1회 조회)
  useEffect(() => {
    if (!db || !tournamentId || !isEnhancedTournament) {
      setIndDivisionsMap({});
      setTeamLeaguesMap({});
      setBracketsMap({});
      setLocalIndEntries([]);
      setLocalTeamEntries([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    // 신청 현황(승인대기/승인완료 및 전체 인원)은 가볍게 1회 getDocs로 확인
    Promise.all([
      getDocs(collection(db, 'tournaments', tournamentId, 'entries_individual')).catch(() => null),
      getDocs(collection(db, 'tournaments', tournamentId, 'entries_team')).catch(() => null),
    ]).then(([iSnap, tSnap]) => {
      if (cancelled) return;
      if (iSnap) setLocalIndEntries(iSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      if (tSnap) setLocalTeamEntries(tSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    const indCol = collection(db, 'tournaments', tournamentId, 'ind_divisions');
    const teamCol = collection(db, 'tournaments', tournamentId, 'team_leagues');
    const brCol = collection(db, 'tournaments', tournamentId, 'brackets');

    const toMap = (snap) => {
      const m = {};
      snap.docs.forEach((d) => {
        m[d.id] = d.data();
      });
      return m;
    };

    if (!shouldUseLiveSync) {
      Promise.all([
        getDocs(indCol).catch(() => null),
        getDocs(teamCol).catch(() => null),
        getDocs(brCol).catch(() => null),
      ])
        .then(([iSnap, tSnap, bSnap]) => {
          if (cancelled) return;
          if (iSnap) setIndDivisionsMap(toMap(iSnap));
          if (tSnap) setTeamLeaguesMap(toMap(tSnap));
          if (bSnap) setBracketsMap(toMap(bSnap));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    let loadedCount = 0;
    const markLoaded = () => {
      loadedCount += 1;
      if (!cancelled && loadedCount >= 3) setLoading(false);
    };

    const unsubI = onSnapshot(
      indCol,
      (s) => {
        if (!cancelled) setIndDivisionsMap(toMap(s));
        markLoaded();
      },
      () => markLoaded()
    );
    const unsubT = onSnapshot(
      teamCol,
      (s) => {
        if (!cancelled) setTeamLeaguesMap(toMap(s));
        markLoaded();
      },
      () => markLoaded()
    );
    const unsubB = onSnapshot(
      brCol,
      (s) => {
        if (!cancelled) setBracketsMap(toMap(s));
        markLoaded();
      },
      () => markLoaded()
    );

    const safetyTimer = setTimeout(() => {
      if (!cancelled) setLoading(false);
    }, 1500);

    return () => {
      cancelled = true;
      clearTimeout(safetyTimer);
      unsubI();
      unsubT();
      unsubB();
    };
  }, [db, tournamentId, isEnhancedTournament, shouldUseLiveSync, lastTourneySyncAt]);

  // 본인 식별 매칭 헬퍼 (이름 · 순수이름 · playerId)
  const myName = playerScorer?.name || '';
  const myPure = stripGradeSuffix(playerScorer?.realName || myName);
  const myNorm = normalizeName(myName);
  const myPlayerId = playerScorer?.playerId ? String(playerScorer.playerId) : '';

  const isMe = useCallback(
    (candName, candReal = '', candId = null) => {
      if (myPlayerId && candId && String(candId) === myPlayerId) return true;
      const p1 = stripGradeSuffix(candReal || candName || '');
      const n1 = normalizeName(candName || '');
      return Boolean((myPure && p1 && myPure === p1) || (myNorm && n1 && myNorm === n1));
    },
    [myPlayerId, myPure, myNorm]
  );

  // 참가자 관점의 전체 요약 데이터(신청 현황 · 배정 부서/조 · 내 경기 목록 · 입상 여부) 통합 산출
  const dashboardData = useMemo(() => {
    const myRegistrations = [];
    const myDivisions = [];
    const myMatches = [];
    let hasPodium = false;

    const totalEntriesCount = isEnhancedTournament
      ? {
          ind: effectiveIndEntries.filter((e) => e.status !== 'rejected').length,
          team: effectiveTeamEntries.filter((e) => e.status !== 'rejected').length,
        }
      : {
          ind: (tournament?.registrations || []).filter((r) => r.status !== 'rejected').length,
          team: 0,
        };

    // 1) 신청 현황 수집
    if (isEnhancedTournament) {
      effectiveIndEntries.forEach((e) => {
        if (!e || e.status === 'rejected') return;
        if (isMe(e.name, e.realName, e.playerId)) {
          myRegistrations.push({
            id: `reg_ind_${e.id}`,
            eventType: 'individual',
            divisionName: e.divisionName || '개인전',
            status: e.status || 'approved',
            label: formatShortPlayerName(e.realName || e.name, e.grade, e.plusMinus || (e.gradePlus ? '+' : '')),
            club: e.clubName && e.clubName !== DEFAULT_CLUB_KEY ? e.clubName : '',
          });
        }
      });

      effectiveTeamEntries.forEach((te) => {
        if (!te || te.status === 'rejected') return;
        const capMatch = isMe(te.captainName, te.captainRealName, te.captainPlayerId);
        const memMatch = (te.members || []).some((m) => isMe(m.name, m.realName, m.playerId));
        if (capMatch || memMatch) {
          const isSolo = isSoloTeamEntry(te);
          myRegistrations.push({
            id: `reg_team_${te.id}`,
            eventType: 'team',
            divisionName: te.divisionName || '단체전',
            status: te.status || 'approved',
            label: isSolo
              ? `${te.captainName || te.captainRealName || '본인'} (개인신청 · 팀 미배정)`
              : te.teamName || '단체팀',
            membersText: isSolo ? '' : formatTeamMembersShort(te.members),
            club: te.clubName && te.clubName !== DEFAULT_CLUB_KEY ? te.clubName : '',
          });
        }
      });
    } else {
      (tournament?.registrations || []).forEach((r, idx) => {
        if (!r || r.status === 'rejected') return;
        if (isMe(r.name, r.realName, r.playerId)) {
          myRegistrations.push({
            id: `reg_leg_${idx}`,
            eventType: 'individual',
            divisionName: r.division || '개인전',
            status: r.status || 'approved',
            label: r.name,
            club: r.club && r.club !== DEFAULT_CLUB_KEY ? r.club : '',
          });
        }
      });
    }

    // 2) 대진표(조 편성 · 예선 경기 · 본선 토너먼트) 수집
    if (isEnhancedTournament) {
      const structures = (tournament?.matchStructures || []).filter((s) => s && s.isActive !== false);

      structures.forEach((str) => {
        const sid = str.structureId;
        const assignDoc = groupAssignmentsMap?.[sid];
        const assignedGroups = Array.isArray(assignDoc?.groups) ? assignDoc.groups : [];

        if (str.eventType === 'team') {
          // 단체전: 내가 속한 팀 & 조 탐색
          let myTeamObj = null;
          let myGroupObj = null;
          assignedGroups.forEach((g) => {
            if (myTeamObj) return;
            const found = (g.entries || []).find(
              (team) =>
                isMe(team.captainName, team.captainRealName, team.captainPlayerId) ||
                (team.members || []).some((m) => isMe(m.name, m.realName, m.playerId))
            );
            if (found) {
              myTeamObj = found;
              myGroupObj = g;
            }
          });

          if (!myTeamObj) return;

          const teamById = {};
          const teamByName = {};
          assignedGroups.forEach((g) => {
            (g.entries || []).forEach((team) => {
              if (team.id) teamById[team.id] = team;
              const tk = String(team.teamName || team.name || '').trim();
              if (tk) teamByName[tk] = team;
            });
          });

          const getMembersLabel = (tId, rawName) => {
            const base = splitTeamOriginTag(rawName).main;
            const tObj = (tId && teamById[tId]) || (base && teamByName[base]) || null;
            return tObj ? formatTeamMembersShort(tObj.members) : '';
          };

          const leagueDoc = teamLeaguesMap?.[sid];
          const allLeagueMs = extractLeagueMatches(leagueDoc);
          const groupMs = allLeagueMs.filter((m) => m.groupId === myGroupObj.groupId);
          const myLeagueMs = groupMs.filter(
            (m) => !m.isVoid && (m.teamAId === myTeamObj.id || m.teamBId === myTeamObj.id)
          );

          const standings = calculateStandingsWithExceptions(myGroupObj.entries || [], groupMs, str?.teamConfig || null);
          const myStanding = standings.find((r) => r.teamId === myTeamObj.id) || null;
          const allGroupDone =
            groupMs.length > 0 && groupMs.filter((m) => !m.isVoid).every((m) => m.status === 'finished');
          if (str.stageMode === 'full_league' && allGroupDone && myStanding && myStanding.rank <= 3) {
            hasPodium = true;
          }

          myLeagueMs.forEach((m, idx) => {
            const mk = makeTeamLeagueMatchKey(sid, m.matchId);
            const tblInfo = tableLookupMap[mk] || null;
            const tblLabel = formatTableBadgeText(tblInfo, tableBoardHasTwoFloors, {
              includeQueue: true,
              forPrint: false,
            });
            const isFinished = m.status === 'finished';
            const isSideA = m.teamAId === myTeamObj.id;
            const won = isFinished && m.winnerTeamId === myTeamObj.id;

            myMatches.push({
              id: `tl_${sid}_${m.matchId}`,
              matchKey: mk,
              isTeam: true,
              stage: 'league',
              stageBadge: `단체 예선 · ${myGroupObj.groupName}`,
              divisionName: str.name,
              orderLabel: `${idx + 1}경기`,
              seqOrder: idx,
              mySideLabel: isSideA ? m.teamAName : m.teamBName,
              mySideMembers: getMembersLabel(myTeamObj.id, isSideA ? m.teamAName : m.teamBName),
              oppLabel: isSideA ? m.teamBName : m.teamAName,
              oppMembers: getMembersLabel(
                isSideA ? m.teamBId : m.teamAId,
                isSideA ? m.teamBName : m.teamAName
              ),
              myScore: isSideA ? m.teamScoreA : m.teamScoreB,
              oppScore: isSideA ? m.teamScoreB : m.teamScoreA,
              isFinished,
              won,
              tableInfo: tblInfo,
              tableLabel: tblLabel,
              canSelfScore: !isClosed && (allowLeagueSelfScore || playerScorer?.scope === 'all'),
              focusTarget: {
                isTeam: true,
                structureId: sid,
                stage: 'league',
                groupId: myGroupObj.groupId,
                matchId: m.matchId,
                openScoreModal: true,
                onlyMyMatches: true,
              },
            });
          });

          // 단체전 본선 브래킷 탐색 (통합부 / 상위부·하위부 등 멀티 브래킷 지원)
          const koPresets = getDefaultKnockoutPresets(str);
          const myKoMatches = [];
          const seenDocIds = new Set();

          koPresets.forEach((preset, pIdx) => {
            const docId = getTeamBracketDocId(sid, preset.id, pIdx === 0);
            seenDocIds.add(docId);
            const bDoc = bracketsMap?.[docId];
            const rnds = Array.isArray(bDoc?.rounds) ? bDoc.rounds : [];
            if (rnds.length === 0) return;

            const bracketLabel = bDoc?.bracketName || preset.name || '본선';
            rnds.forEach((rnd, rIdx) => {
              (rnd?.matches || []).forEach((m, mIdx) => {
                if (!m || m.isBye) return;
                const isA = m.teamAId === myTeamObj.id;
                const isB = m.teamBId === myTeamObj.id;
                if (!isA && !isB) return;

                // 4강 이상 진출 여부 체크 (우승/준우승/4강 패자)
                const roundsFromEnd = rnds.length - 1 - rIdx;
                if (roundsFromEnd <= 1 && m.winnerTeamId) {
                  hasPodium = true;
                }

                const oppReady = isA ? Boolean(m.teamBId) : Boolean(m.teamAId);
                const mk = makeTeamKnockoutMatchKey(docId, rIdx, mIdx);
                const tblInfo = tableLookupMap[mk] || null;
                const tblLabel = formatTableBadgeText(tblInfo, tableBoardHasTwoFloors, {
                  includeQueue: true,
                  forPrint: false,
                });
                const isFinished = m.status === 'finished' || Boolean(m.winnerTeamId);
                const won = isFinished && m.winnerTeamId === myTeamObj.id;
                const roundTitle = rnd.roundName || `${Math.pow(2, rnds.length - rIdx)}강`;

                myKoMatches.push({
                  id: `tko_${docId}_${rIdx}_${mIdx}`,
                  matchKey: mk,
                  isTeam: true,
                  stage: 'tournament',
                  stageBadge: `단체 본선(${bracketLabel}) · ${roundTitle}`,
                  divisionName: str.name,
                  orderLabel: roundTitle,
                  mySideLabel: splitTeamOriginTag(isA ? m.teamAName : m.teamBName).main,
                  mySideMembers: getMembersLabel(myTeamObj.id, isA ? m.teamAName : m.teamBName),
                  oppLabel: oppReady
                    ? splitTeamOriginTag(isA ? m.teamBName : m.teamAName).main
                    : '상대 경기 대기 중',
                  oppMembers: oppReady
                    ? getMembersLabel(isA ? m.teamBId : m.teamAId, isA ? m.teamBName : m.teamAName)
                    : '',
                  myScore: isA ? m.teamScoreA : m.teamScoreB,
                  oppScore: isA ? m.teamScoreB : m.teamScoreA,
                  isFinished,
                  isWaitingOpp: !oppReady,
                  won,
                  tableInfo: tblInfo,
                  tableLabel: tblLabel,
                  canSelfScore: !isClosed && oppReady && (allowTourneySelfScore || playerScorer?.scope === 'all'),
                  seqOrder: 1000 + rIdx * 100 + mIdx,
                  focusTarget: {
                    isTeam: true,
                    structureId: sid,
                    stage: 'tournament',
                    bracketDocId: docId,
                    koPresetId: preset.id,
                    roundIdx: rIdx,
                    matchIdx: mIdx,
                    openScoreModal: oppReady,
                    onlyMyMatches: true,
                  },
                });
              });
            });
          });

          myMatches.push(...myKoMatches);

          const groupRoster = (myGroupObj.entries || []).map((t) => t.teamName || t.name).filter(Boolean);
          myDivisions.push({
            id: `div_${sid}`,
            isTeam: true,
            structureId: sid,
            divisionName: str.name,
            groupId: myGroupObj.groupId,
            groupName: myGroupObj.groupName,
            myTeamName: myTeamObj.teamName || myTeamObj.name,
            myMembersText: formatTeamMembersShort(myTeamObj.members),
            groupRoster,
            rank: myStanding?.rank || null,
            wins: myStanding?.wins || 0,
            losses: myStanding?.losses || 0,
            totalMatches: myLeagueMs.length + myKoMatches.length,
            doneMatches:
              myLeagueMs.filter((m) => m.status === 'finished').length +
              myKoMatches.filter((m) => m.isFinished).length,
            hasLeagueMatches: myLeagueMs.length > 0,
            hasKnockoutMatches: myKoMatches.length > 0,
            focusLeague: {
              isTeam: true,
              structureId: sid,
              stage: 'league',
              groupId: myGroupObj.groupId,
              onlyMyMatches: true,
            },
            focusKnockout: myKoMatches[0]?.focusTarget || {
              isTeam: true,
              structureId: sid,
              stage: 'tournament',
              onlyMyMatches: true,
            },
          });
        } else {
          // 개인전 다중부서: ind_divisions/{sid} 우선, 미생성 시 group_assignments 기반
          const indDoc = indDivisionsMap?.[sid];
          const lSessions =
            Array.isArray(indDoc?.leagueSessions) && indDoc.leagueSessions.length > 0
              ? indDoc.leagueSessions
              : assignedGroups.map((g) => ({
                  id: g.groupId,
                  name: g.groupName,
                  players: (g.entries || []).map((e) =>
                    formatShortPlayerName(e.realName || e.name, e.grade, e.plusMinus || (e.gradePlus ? '+' : ''))
                  ),
                  matches: [],
                  tieBreakers: {},
                }));

          const myGroup = lSessions.find((g) =>
            (g.players || []).some((pName) => isMe(pName))
          );

          const tSessions = deserializeTourneySessionsFromFirestore(indDoc?.tourneySessions);
          const myKoMatches = [];

          tSessions.forEach((ts) => {
            const rnds = deserializeRoundsFromFirestore(ts.rounds, ts.roundsMap);
            if (rnds.length === 0) return;
            rnds.forEach((rnd, rIdx) => {
              (rnd || []).forEach((m, mIdx) => {
                if (!m || m.p1 === 'BYE' || m.p2 === 'BYE') return;
                const isP1 = m.p1 && m.p1 !== 'WAITING' && isMe(m.p1);
                const isP2 = m.p2 && m.p2 !== 'WAITING' && isMe(m.p2);
                if (!isP1 && !isP2) return;

                const roundsFromEnd = rnds.length - 1 - rIdx;
                if (roundsFromEnd <= 1 && m.winner && m.winner !== 'BYE' && m.winner !== 'WAITING') {
                  hasPodium = true;
                }

                const oppRaw = isP1 ? m.p2 : m.p1;
                const oppReady = Boolean(oppRaw && oppRaw !== 'WAITING' && oppRaw !== 'BYE');
                const mk = makeIndKnockoutMatchKey(sid, ts.id, rIdx, mIdx);
                const tblInfo = tableLookupMap[mk] || null;
                const tblLabel = formatTableBadgeText(tblInfo, tableBoardHasTwoFloors, {
                  includeQueue: true,
                  forPrint: false,
                });
                const isFinished = Boolean(m.winner && m.winner !== 'BYE' && m.winner !== 'WAITING');
                const won = isFinished && isMe(m.winner);
                const roundSize = Math.pow(2, rnds.length - rIdx);
                const roundTitle = roundSize === 2 ? '결승' : `${roundSize}강`;

                myKoMatches.push({
                  id: `iko_${sid}_${ts.id}_${rIdx}_${mIdx}`,
                  matchKey: mk,
                  isTeam: false,
                  stage: 'tournament',
                  stageBadge: `개인 본선(${ts.name}) · ${roundTitle}`,
                  divisionName: str.name,
                  orderLabel: roundTitle,
                  mySideLabel: isP1 ? m.p1 : m.p2,
                  mySideMembers: '',
                  oppLabel: oppReady ? oppRaw : '상대 경기 대기 중',
                  oppMembers: '',
                  myScore: isP1 ? m.s1 : m.s2,
                  oppScore: isP1 ? m.s2 : m.s1,
                  isFinished,
                  isWaitingOpp: !oppReady,
                  won,
                  tableInfo: tblInfo,
                  tableLabel: tblLabel,
                  canSelfScore: !isClosed && oppReady && (allowTourneySelfScore || playerScorer?.scope === 'all'),
                  seqOrder: 1000 + rIdx * 100 + mIdx,
                  focusTarget: {
                    isTeam: false,
                    structureId: sid,
                    stage: 'tournament',
                    sessionId: ts.id,
                    roundIdx: rIdx,
                    matchIdx: mIdx,
                    openScoreModal: oppReady,
                    onlyMyMatches: true,
                  },
                });
              });
            });
          });

          if (!myGroup && myKoMatches.length === 0) return;

          const groupMatches = myGroup ? (myGroup.matches || []).filter((m) => !m.isVoid) : [];
          const myLeagueMs = groupMatches.filter((m) => isMe(m.p1) || isMe(m.p2));

          let myStanding = null;
          if (myGroup && (myGroup.players || []).length > 0) {
            const mMap = {};
            (myGroup.matches || []).forEach((m) => {
              mMap[getMatchKey(m.p1, m.p2)] = m;
            });
            const st = calculateStandingsData(
              myGroup.players || [],
              myGroup.matches || [],
              indDoc?.rankingSystem || tournament?.rankingSystem || 'wins',
              mMap,
              myGroup.tieBreakers || {}
            );
            myStanding = st.find((r) => isMe(r.name)) || null;
            const allGroupDone = groupMatches.length > 0 && groupMatches.every(isIndMatchDone);
            if (str.stageMode === 'full_league' && allGroupDone && myStanding && myStanding.rank <= 3) {
              hasPodium = true;
            }
          }

          myLeagueMs.forEach((m, idx) => {
            const mk = makeIndDivLeagueMatchKey(sid, myGroup.id, m.id);
            const tblInfo = tableLookupMap[mk] || null;
            const tblLabel = formatTableBadgeText(tblInfo, tableBoardHasTwoFloors, {
              includeQueue: true,
              forPrint: false,
            });
            const isP1 = isMe(m.p1);
            const isFinished = isIndMatchDone(m);
            const s1 = Number(m.s1 || 0);
            const s2 = Number(m.s2 || 0);
            const won = isFinished && (isP1 ? s1 > s2 : s2 > s1);

            myMatches.push({
              id: `il_${sid}_${myGroup.id}_${m.id}`,
              matchKey: mk,
              isTeam: false,
              stage: 'league',
              stageBadge: `개인 예선 · ${myGroup.name}`,
              divisionName: str.name,
              orderLabel: `제 ${(m.orgIdx ?? idx) + 1}경기`,
              mySideLabel: isP1 ? m.p1 : m.p2,
              mySideMembers: '',
              oppLabel: isP1 ? m.p2 : m.p1,
              oppMembers: '',
              myScore: isP1 ? m.s1 : m.s2,
              oppScore: isP1 ? m.s2 : m.s1,
              isFinished,
              won,
              tableInfo: tblInfo,
              tableLabel: tblLabel,
              canSelfScore: !isClosed && (allowLeagueSelfScore || playerScorer?.scope === 'all'),
              seqOrder: Number(m.orgIdx ?? idx),
              focusTarget: {
                isTeam: false,
                structureId: sid,
                stage: 'league',
                groupId: myGroup.id,
                matchId: m.id,
                openScoreModal: true,
                onlyMyMatches: true,
              },
            });
          });

          myMatches.push(...myKoMatches);

          myDivisions.push({
            id: `div_${sid}`,
            isTeam: false,
            structureId: sid,
            divisionName: str.name,
            groupId: myGroup?.id || null,
            groupName: myGroup?.name || '본선 진출',
            myTeamName: '',
            myMembersText: '',
            groupRoster: myGroup?.players || [],
            rank: myStanding?.rank || null,
            wins: myStanding?.win || 0,
            losses: myStanding?.lose || 0,
            totalMatches: myLeagueMs.length + myKoMatches.length,
            doneMatches:
              myLeagueMs.filter(isIndMatchDone).length +
              myKoMatches.filter((m) => m.isFinished).length,
            hasLeagueMatches: myLeagueMs.length > 0,
            hasKnockoutMatches: myKoMatches.length > 0,
            focusLeague: {
              isTeam: false,
              structureId: sid,
              stage: 'league',
              groupId: myGroup?.id || null,
              onlyMyMatches: true,
            },
            focusKnockout: myKoMatches[0]?.focusTarget || {
              isTeam: false,
              structureId: sid,
              stage: 'tournament',
              onlyMyMatches: true,
            },
          });
        }
      });
    } else {
      // 구형 단일 개인전 대회
      const lSessions = Array.isArray(tournament?.leagueSessions) ? tournament.leagueSessions : [];
      const myGroup = lSessions.find((g) => (g.players || []).some((pName) => isMe(pName)));
      const tSessions = deserializeTourneySessionsFromFirestore(tournament?.tourneySessions);

      const myKoMatches = [];
      tSessions.forEach((ts) => {
        const rnds = deserializeRoundsFromFirestore(ts.rounds, ts.roundsMap);
        rnds.forEach((rnd, rIdx) => {
          (rnd || []).forEach((m, mIdx) => {
            if (!m || m.p1 === 'BYE' || m.p2 === 'BYE') return;
            const isP1 = m.p1 && m.p1 !== 'WAITING' && isMe(m.p1);
            const isP2 = m.p2 && m.p2 !== 'WAITING' && isMe(m.p2);
            if (!isP1 && !isP2) return;

            const roundsFromEnd = rnds.length - 1 - rIdx;
            if (roundsFromEnd <= 1 && m.winner && m.winner !== 'BYE' && m.winner !== 'WAITING') {
              hasPodium = true;
            }
            const oppRaw = isP1 ? m.p2 : m.p1;
            const oppReady = Boolean(oppRaw && oppRaw !== 'WAITING' && oppRaw !== 'BYE');
            const mk = makeIndKnockoutMatchKey(null, ts.id, rIdx, mIdx);
            const tblInfo = tableLookupMap[mk] || null;
            const tblLabel = formatTableBadgeText(tblInfo, tableBoardHasTwoFloors, {
              includeQueue: true,
              forPrint: false,
            });
            const isFinished = Boolean(m.winner && m.winner !== 'BYE' && m.winner !== 'WAITING');
            const won = isFinished && isMe(m.winner);
            const roundSize = Math.pow(2, rnds.length - rIdx);
            const roundTitle = roundSize === 2 ? '결승' : `${roundSize}강`;

            myKoMatches.push({
              id: `lko_${ts.id}_${rIdx}_${mIdx}`,
              matchKey: mk,
              isTeam: false,
              stage: 'tournament',
              stageBadge: `본선(${ts.name}) · ${roundTitle}`,
              divisionName: ts.name,
              orderLabel: roundTitle,
              mySideLabel: isP1 ? m.p1 : m.p2,
              mySideMembers: '',
              oppLabel: oppReady ? oppRaw : '상대 경기 대기 중',
              oppMembers: '',
              myScore: isP1 ? m.s1 : m.s2,
              oppScore: isP1 ? m.s2 : m.s1,
              isFinished,
              isWaitingOpp: !oppReady,
              won,
              tableInfo: tblInfo,
              tableLabel: tblLabel,
              canSelfScore: !isClosed && oppReady && (allowTourneySelfScore || playerScorer?.scope === 'all'),
              seqOrder: 1000 + rIdx * 100 + mIdx,
              focusTarget: {
                isTeam: false,
                structureId: null,
                stage: 'tournament',
                sessionId: ts.id,
                roundIdx: rIdx,
                matchIdx: mIdx,
                openScoreModal: oppReady,
                onlyMyMatches: true,
              },
            });
          });
        });
      });

      if (myGroup || myKoMatches.length > 0) {
        const groupMatches = myGroup ? (myGroup.matches || []).filter((m) => !m.isVoid) : [];
        const myLeagueMs = groupMatches.filter((m) => isMe(m.p1) || isMe(m.p2));

        let myStanding = null;
        if (myGroup && (myGroup.players || []).length > 0) {
          const mMap = {};
          (myGroup.matches || []).forEach((m) => {
            mMap[getMatchKey(m.p1, m.p2)] = m;
          });
          const st = calculateStandingsData(
            myGroup.players || [],
            myGroup.matches || [],
            tournament?.rankingSystem || 'points',
            mMap,
            myGroup.tieBreakers || {}
          );
          myStanding = st.find((r) => isMe(r.name)) || null;
        }

        myLeagueMs.forEach((m, idx) => {
          const mk = makeLegacyIndLeagueMatchKey(myGroup.id, m.id);
          const tblInfo = tableLookupMap[mk] || null;
          const tblLabel = formatTableBadgeText(tblInfo, tableBoardHasTwoFloors, {
            includeQueue: true,
            forPrint: false,
          });
          const isP1 = isMe(m.p1);
          const isFinished = isIndMatchDone(m);
          const s1 = Number(m.s1 || 0);
          const s2 = Number(m.s2 || 0);
          const won = isFinished && (isP1 ? s1 > s2 : s2 > s1);

          myMatches.push({
            id: `leg_l_${myGroup.id}_${m.id}`,
            matchKey: mk,
            isTeam: false,
            stage: 'league',
            stageBadge: `예선 리그 · ${myGroup.name}`,
            divisionName: '개인전',
            orderLabel: `제 ${(m.orgIdx ?? idx) + 1}경기`,
            mySideLabel: isP1 ? m.p1 : m.p2,
            mySideMembers: '',
            oppLabel: isP1 ? m.p2 : m.p1,
            oppMembers: '',
            myScore: isP1 ? m.s1 : m.s2,
            oppScore: isP1 ? m.s2 : m.s1,
            isFinished,
            won,
            tableInfo: tblInfo,
            tableLabel: tblLabel,
            canSelfScore: !isClosed && (allowLeagueSelfScore || playerScorer?.scope === 'all'),
            seqOrder: Number(m.orgIdx ?? idx),
            focusTarget: {
              isTeam: false,
              structureId: null,
              stage: 'league',
              groupId: myGroup.id,
              matchId: m.id,
              openScoreModal: true,
              onlyMyMatches: true,
            },
          });
        });

        myMatches.push(...myKoMatches);

        myDivisions.push({
          id: 'div_legacy',
          isTeam: false,
          structureId: null,
          divisionName: '개인전',
          groupId: myGroup?.id || null,
          groupName: myGroup?.name || '본선 진출',
          myTeamName: '',
          myMembersText: '',
          groupRoster: myGroup?.players || [],
          rank: myStanding?.rank || null,
          wins: myStanding?.win || 0,
          losses: myStanding?.lose || 0,
          totalMatches: myLeagueMs.length + myKoMatches.length,
          doneMatches:
            myLeagueMs.filter(isIndMatchDone).length +
            myKoMatches.filter((m) => m.isFinished).length,
          hasLeagueMatches: myLeagueMs.length > 0,
          hasKnockoutMatches: myKoMatches.length > 0,
          focusLeague: {
            isTeam: false,
            structureId: null,
            stage: 'league',
            groupId: myGroup?.id || null,
            onlyMyMatches: true,
          },
          focusKnockout: myKoMatches[0]?.focusTarget || {
            isTeam: false,
            structureId: null,
            stage: 'tournament',
            onlyMyMatches: true,
          },
        });
      }
    }

    // 경기 정렬: ① 호출 중/진행 중 테이블 최상단 → ② 미완료 경기 → ③ 완료 경기
    const rankMatchUrgency = (m) => {
      if (!m.isFinished && m.tableInfo?.status === 'calling') return 0;
      if (!m.isFinished && m.tableInfo?.status === 'playing') return 1;
      if (!m.isFinished && !m.isWaitingOpp) return 2;
      if (!m.isFinished && m.isWaitingOpp) return 3;
      return 4;
    };
    const sortedMatches = [...myMatches].sort((a, b) => {
      const uDiff = rankMatchUrgency(a) - rankMatchUrgency(b);
      if (uDiff !== 0) return uDiff;
      return Number(a.seqOrder ?? 0) - Number(b.seqOrder ?? 0);
    });

    const pendingMatches = sortedMatches.filter((m) => !m.isFinished);
    const finishedMatches = sortedMatches.filter((m) => m.isFinished);
    const activeTableCalls = pendingMatches.filter(
      (m) => m.tableInfo?.status === 'calling' || m.tableInfo?.status === 'playing'
    );

    // 4단계 상태 자동 판별
    let phaseState = 'recruiting';
    if (isClosed) {
      phaseState = 'finished';
    } else if (sortedMatches.length > 0) {
      phaseState = pendingMatches.length === 0 ? 'finished' : 'playing';
    } else if (myDivisions.length > 0) {
      phaseState = 'grouped';
    } else {
      phaseState = 'recruiting';
    }

    return {
      phaseState,
      totalEntriesCount,
      myRegistrations,
      myDivisions,
      sortedMatches,
      pendingMatches,
      finishedMatches,
      activeTableCalls,
      hasPodium,
    };
  }, [
    isEnhancedTournament,
    effectiveIndEntries,
    effectiveTeamEntries,
    tournament,
    groupAssignmentsMap,
    indDivisionsMap,
    teamLeaguesMap,
    bracketsMap,
    tableLookupMap,
    tableBoardHasTwoFloors,
    isMe,
    isClosed,
    allowLeagueSelfScore,
    allowTourneySelfScore,
    playerScorer?.scope,
  ]);

  const displayedMatches = useMemo(() => {
    if (matchFilter === 'pending') return dashboardData.pendingMatches;
    if (matchFilter === 'done') return dashboardData.finishedMatches;
    return dashboardData.sortedMatches;
  }, [matchFilter, dashboardData]);

  const stageMeta = {
    recruiting: {
      badge: '📝 접수 · 준비 중',
      color: '#1D4ED8',
      bg: '#EFF6FF',
      desc: '아직 대진표가 편성되지 않았습니다. 아래 신청 현황과 대회 진행 안내를 확인해 주세요.',
    },
    grouped: {
      badge: '📋 조 편성 완료',
      color: '#0F766E',
      bg: '#F0FDFA',
      desc: '배정된 조 명단이 확정되었습니다. 운영자가 경기를 시작하면 이곳에 내 경기가 바로 표시됩니다.',
    },
    playing: {
      badge: '🏓 경기 진행 중',
      color: '#059669',
      bg: '#ECFDF5',
      desc: '아래 내 경기를 터치하면 점수 입력 화면으로 바로 이동합니다.',
    },
    finished: {
      badge: isClosed ? '🔒 대회 종료' : '🏆 내 경기 완료',
      color: '#B45309',
      bg: '#FFFBEB',
      desc: dashboardData.hasPodium
        ? '입상을 축하합니다! 결과 화면에서 본인 상장을 A4 이미지로 저장할 수 있습니다.'
        : '예정된 경기가 모두 완료되었습니다. 전체 결과 및 타 부서 진행 현황을 확인해 보세요.',
    },
  }[dashboardData.phaseState];

  return (
    <View style={styles.root}>
      <TournamentTopNavBar
        activeTab="myHome"
        onSelectTab={onSelectTab}
        onBackToList={onBackToList}
        tournamentName={tournament?.name}
        pendingCount={pendingCount}
        isEnhancedTournament={isEnhancedTournament}
      />

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.scrollBody}>
        {/* 새로 개설된 다른 대회 알림 배너 */}
        {unreadNoticeCount > 0 && onOpenNoticeCenter && (
          <TouchableOpacity
            activeOpacity={0.85}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: '#FFFBEB',
              borderWidth: 1.5,
              borderColor: '#F59E0B',
              borderRadius: 12,
              paddingVertical: 10,
              paddingHorizontal: 14,
              marginBottom: 10,
              gap: 8,
            }}
            onPress={onOpenNoticeCenter}
          >
            <Text style={{ flex: 1, fontSize: 12.5, fontWeight: '800', color: '#92400E' }}>
              🔔 새로 개설된 대회 알림이 {unreadNoticeCount}건 있습니다!
            </Text>
            <Text style={{ fontSize: 12, fontWeight: '800', color: '#B45309' }}>알림함 보기 →</Text>
          </TouchableOpacity>
        )}

        {/* 복수 진행 중 대회가 있을 때 빠른 대회 전환 바 */}
        {Array.isArray(allActiveTournaments) && allActiveTournaments.length > 1 && onSwitchTournament && (
          <View style={styles.tourneySwitchBar}>
            <Text style={styles.tourneySwitchLbl}>진행 중 대회 전환:</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {allActiveTournaments.map((tItem) => {
                const active = tItem.id === tournamentId;
                return (
                  <TouchableOpacity
                    key={tItem.id}
                    style={[styles.tourneySwitchPill, active && styles.tourneySwitchPillOn]}
                    onPress={() => !active && onSwitchTournament(tItem.id)}
                  >
                    <Text style={[styles.tourneySwitchTxt, active && { color: '#FFFFFF' }]} numberOfLines={1}>
                      {tItem.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* 1. 참가자 환영 · 현재 진행 단계 히어로 카드 */}
        <View style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroGreeting}>🎯 {myName} 님의 경기 현황</Text>
              <Text style={styles.heroTourneyName} numberOfLines={2}>
                {tournament?.name}
              </Text>
            </View>
            <View style={[styles.stagePill, { backgroundColor: stageMeta.bg }]}>
              <Text style={[styles.stagePillTxt, { color: stageMeta.color }]}>{stageMeta.badge}</Text>
            </View>
          </View>

          {(details.eventDate || details.venue) && (
            <Text style={styles.heroMeta}>
              {details.eventDate ? `📅 ${details.eventDate}` : ''}
              {details.eventDate && details.venue ? '   ·   ' : ''}
              {details.venue ? `📍 ${details.venue}` : ''}
            </Text>
          )}

          <Text style={styles.heroDesc}>{stageMeta.desc}</Text>

          {/* 요약 수치 KPI */}
          <View style={styles.kpiRow}>
            <View style={styles.kpiBox}>
              <Text style={styles.kpiNum}>{dashboardData.myDivisions.length || dashboardData.myRegistrations.length}</Text>
              <Text style={styles.kpiLbl}>참가 종목</Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={[styles.kpiNum, { color: '#EA580C' }]}>
                {dashboardData.pendingMatches.length}
              </Text>
              <Text style={styles.kpiLbl}>남은 경기</Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={[styles.kpiNum, { color: '#059669' }]}>
                {dashboardData.finishedMatches.length}
              </Text>
              <Text style={styles.kpiLbl}>완료 경기</Text>
            </View>
          </View>
        </View>

        {loading ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color="#2563EB" />
            <Text style={styles.loadingTxt}>내 출전 경기와 대진 현황을 불러오는 중...</Text>
          </View>
        ) : (
          <>
            {/* 2. 실시간 테이블 호출/진행 긴급 배너 (테이블 현황판 연동 시) */}
            {dashboardData.activeTableCalls.length > 0 && (
              <View style={styles.callAlertWrap}>
                {dashboardData.activeTableCalls.map((cm) => {
                  const isCalling = cm.tableInfo?.status === 'calling';
                  return (
                    <TouchableOpacity
                      key={`call_${cm.id}`}
                      activeOpacity={0.85}
                      style={[
                        styles.callAlertCard,
                        isCalling ? styles.callAlertOrange : styles.callAlertBlue,
                      ]}
                      onPress={() => onOpenMatchPlay?.(cm.focusTarget)}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.callAlertTitle}>
                          {isCalling
                            ? `🔔 지금 ${cm.tableLabel} 호출 중! 바로 입장해 주세요`
                            : `🏓 ${cm.tableLabel}에서 경기 진행 중`}
                        </Text>
                        <Text style={styles.callAlertSub}>
                          [{cm.stageBadge}] {cm.mySideLabel} vs {cm.oppLabel}
                        </Text>
                      </View>
                      <View style={styles.callAlertBtn}>
                        <Text style={styles.callAlertBtnTxt}>
                          {cm.canSelfScore ? '점수 입력 →' : '경기 보기 →'}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* 3. 입상 시 상장 바로 저장 배너 */}
            {dashboardData.hasPodium && (
              <TouchableOpacity
                activeOpacity={0.85}
                style={styles.podiumBanner}
                onPress={() => onSelectTab?.('results')}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.podiumTitle}>🏆 입상을 축하합니다! 내 상장 저장 가능</Text>
                  <Text style={styles.podiumSub}>
                    결과 화면에서 본인 상장을 A4 고화질 이미지(PNG)로 바로 저장할 수 있습니다.
                  </Text>
                </View>
                <View style={styles.podiumBtn}>
                  <Text style={styles.podiumBtnTxt}>📜 상장 저장 →</Text>
                </View>
              </TouchableOpacity>
            )}

            {/* 3-B. 참가 경기가 아직 없을 때: 참가신청 · 신청조회 · 참가경기 직관적 안내 카드 */}
            {dashboardData.sortedMatches.length === 0 && (
              <View style={styles.emptyGuideCard}>
                <Text style={styles.emptyGuideTitle}>
                  {dashboardData.myDivisions.length > 0
                    ? '📋 조 편성은 완료되었고 경기 시작 대기 중입니다'
                    : dashboardData.myRegistrations.length > 0
                    ? '✅ 참가 신청이 확인되었습니다 (대진표 편성 대기 중)'
                    : '🎯 아직 이 대회에 배정된 참가 경기가 없습니다'}
                </Text>
                <Text style={styles.emptyGuideDesc}>
                  {dashboardData.myDivisions.length > 0
                    ? '아래 버튼으로 배정된 조와 대진 현황을 바로 확인하실 수 있습니다.'
                    : dashboardData.myRegistrations.length > 0
                    ? '신청 내역 조회·수정 또는 전체 대진표 현황을 바로 확인해 보세요.'
                    : '아래에서 참가 신청을 진행하거나 신청 조회 · 참가 경기(대회보기)로 바로 이동하세요.'}
                </Text>
                <View style={styles.emptyGuideGrid}>
                  {!isClosed && !closeState.isRegClosed && (
                    <TouchableOpacity
                      style={[styles.emptyGuideBtn, { backgroundColor: '#2563EB', borderColor: '#2563EB' }]}
                      onPress={() => onSelectTab?.('registration', { regSubTab: 'apply' })}
                    >
                      <Text style={[styles.emptyGuideBtnTxt, { color: '#FFFFFF' }]}>
                        ✍️ 참가 신청하기 →
                      </Text>
                    </TouchableOpacity>
                  )}
                  {!isClosed && !closeState.isEditClosed && (
                    <TouchableOpacity
                      style={[styles.emptyGuideBtn, { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' }]}
                      onPress={() => onSelectTab?.('registration', { regSubTab: 'lookup' })}
                    >
                      <Text style={[styles.emptyGuideBtnTxt, { color: '#1D4ED8' }]}>
                        🔍 신청 조회 · 수정 →
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[styles.emptyGuideBtn, { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7' }]}
                    onPress={() => onSelectTab?.('play')}
                  >
                    <Text style={[styles.emptyGuideBtnTxt, { color: '#047857' }]}>
                      🏓 참가 경기 / 대회보기 →
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.emptyGuideBtn, { backgroundColor: '#F8FAFC', borderColor: '#CBD5E1' }]}
                    onPress={() => onSelectTab?.('bracketOverview')}
                  >
                    <Text style={[styles.emptyGuideBtnTxt, { color: '#334155' }]}>
                      📊 전체 대진표 현황 →
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* 4. 경기 진행 중 / 완료: 내 출전 경기 바로가기 목록 (진행 순서대로, 마친 경기는 맨 아래) */}
            {dashboardData.sortedMatches.length > 0 && (
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeadRow}>
                  <Text style={styles.sectionTitle}>
                    🏓 내 출전 경기 ({dashboardData.sortedMatches.length}경기)
                  </Text>
                  <View style={styles.filterPills}>
                    {[
                      { k: 'all', l: `전체 (${dashboardData.sortedMatches.length})` },
                      { k: 'pending', l: `예정 (${dashboardData.pendingMatches.length})` },
                      { k: 'done', l: `완료 (${dashboardData.finishedMatches.length})` },
                    ].map((f) => (
                      <TouchableOpacity
                        key={f.k}
                        style={[styles.filterPill, matchFilter === f.k && styles.filterPillOn]}
                        onPress={() => setMatchFilter(f.k)}
                      >
                        <Text
                          style={[
                            styles.filterPillTxt,
                            matchFilter === f.k && styles.filterPillTxtOn,
                          ]}
                        >
                          {f.l}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                {displayedMatches.length === 0 ? (
                  <Text style={styles.emptySmallTxt}>해당 조건의 경기가 없습니다.</Text>
                ) : (
                  displayedMatches.map((m) => {
                    const hasScore =
                      m.isFinished ||
                      (m.myScore !== '' && m.myScore !== undefined && m.myScore !== null && Number(m.myScore) > 0) ||
                      (m.oppScore !== '' && m.oppScore !== undefined && m.oppScore !== null && Number(m.oppScore) > 0);
                    return (
                      <TouchableOpacity
                        key={m.id}
                        activeOpacity={0.82}
                        style={[
                          styles.matchCard,
                          m.tableInfo?.status === 'calling' && styles.matchCardCalling,
                          m.isFinished && styles.matchCardDone,
                        ]}
                        onPress={() => onOpenMatchPlay?.(m.focusTarget)}
                      >
                        <View style={styles.matchTopRow}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, flex: 1 }}>
                            <View
                              style={[
                                styles.stageTag,
                                m.isTeam ? styles.stageTagTeam : styles.stageTagInd,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.stageTagTxt,
                                  m.isTeam ? { color: '#1E3A8A' } : { color: '#0F766E' },
                                ]}
                              >
                                {m.stageBadge}
                              </Text>
                            </View>
                            {Boolean(m.tableLabel) && (
                              <View
                                style={[
                                  styles.tableTag,
                                  m.tableInfo?.status === 'calling' && { backgroundColor: '#EA580C' },
                                  m.tableInfo?.status === 'playing' && { backgroundColor: '#2563EB' },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.tableTagTxt,
                                    (m.tableInfo?.status === 'calling' || m.tableInfo?.status === 'playing') && {
                                      color: '#FFFFFF',
                                    },
                                  ]}
                                >
                                  🏓 {m.tableLabel}
                                </Text>
                              </View>
                            )}
                          </View>

                          {m.isFinished ? (
                            <View
                              style={[
                                styles.resultBadge,
                                m.won ? styles.resultBadgeWin : styles.resultBadgeLose,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.resultBadgeTxt,
                                  m.won ? { color: '#047857' } : { color: '#BE123C' },
                                ]}
                              >
                                {m.won ? '승리' : '패배'}
                              </Text>
                            </View>
                          ) : (
                            <Text style={styles.ctaLinkTxt}>
                              {m.isWaitingOpp
                                ? '대진 확인 →'
                                : m.canSelfScore
                                ? '점수 입력 →'
                                : '대진 보기 →'}
                            </Text>
                          )}
                        </View>

                        <View style={styles.matchBodyRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.mySideTxt} numberOfLines={1}>
                              {m.mySideLabel} <Text style={styles.meMarker}>(나)</Text>
                            </Text>
                            {Boolean(m.mySideMembers) && (
                              <Text style={styles.memberSubTxt} numberOfLines={1}>
                                ({m.mySideMembers})
                              </Text>
                            )}
                          </View>

                          <View style={[styles.scoreBox, m.isFinished && styles.scoreBoxDone]}>
                            <Text style={styles.scoreBoxTxt}>
                              {hasScore ? `${m.myScore || 0} : ${m.oppScore || 0}` : 'VS'}
                            </Text>
                          </View>

                          <View style={{ flex: 1, alignItems: 'flex-end' }}>
                            <Text
                              style={[
                                styles.oppSideTxt,
                                m.isWaitingOpp && { color: '#94A3B8', fontWeight: '600' },
                              ]}
                              numberOfLines={1}
                            >
                              {m.oppLabel}
                            </Text>
                            {Boolean(m.oppMembers) && (
                              <Text style={[styles.memberSubTxt, { textAlign: 'right' }]} numberOfLines={1}>
                                ({m.oppMembers})
                              </Text>
                            )}
                          </View>
                        </View>
                      </TouchableOpacity>
                    );
                  })
                )}
              </View>
            )}

            {/* 5. 내 배정 부서 · 조 편성 현황 카드 (조 편성 완료 이후 표시) */}
            {dashboardData.myDivisions.length > 0 && (
              <View style={styles.sectionCard}>
                <Text style={styles.sectionTitle}>
                  📋 내 배정 부서 · 조 현황 ({dashboardData.myDivisions.length}개)
                </Text>
                {dashboardData.myDivisions.map((div) => (
                  <View key={div.id} style={styles.divSummaryCard}>
                    <View style={styles.divHeadRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.divTitleTxt}>
                          [{div.isTeam ? '단체전' : '개인전'}] {div.divisionName} ·{' '}
                          <Text style={{ color: '#2563EB' }}>{div.groupName}</Text>
                        </Text>
                        {div.isTeam && Boolean(div.myTeamName) && (
                          <Text style={styles.divTeamInfo}>
                            우리 팀: <Text style={{ fontWeight: '800', color: '#0F172A' }}>{div.myTeamName}</Text>
                            {div.myMembersText ? ` (${div.myMembersText})` : ''}
                          </Text>
                        )}
                      </View>
                      {div.rank !== null && div.hasLeagueMatches && (
                        <View style={styles.rankPill}>
                          <Text style={styles.rankPillTxt}>
                            현재 {div.rank}위 ({div.wins}승 {div.losses}패)
                          </Text>
                        </View>
                      )}
                    </View>

                    {div.groupRoster.length > 0 && (
                      <Text style={styles.rosterLine}>
                        같은 조 편성: {div.groupRoster.join(', ')}
                      </Text>
                    )}

                    <View style={styles.divBtnRow}>
                      <TouchableOpacity
                        style={[styles.divGoBtn, div.isTeam ? styles.divGoBtnTeam : styles.divGoBtnInd]}
                        onPress={() => onOpenMatchPlay?.(div.focusLeague)}
                      >
                        <Text style={styles.divGoBtnTxt}>
                          {div.hasLeagueMatches ? '🔄 내 조 예선 · 점수입력 →' : '🔄 내 조 현황판 →'}
                        </Text>
                      </TouchableOpacity>
                      {div.hasKnockoutMatches && (
                        <TouchableOpacity
                          style={[styles.divGoBtn, { backgroundColor: '#B45309' }]}
                          onPress={() => onOpenMatchPlay?.(div.focusKnockout)}
                        >
                          <Text style={styles.divGoBtnTxt}>🏆 본선 토너먼트 →</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* 6. 대진표 미편성 상태(접수 중) 또는 내 신청 현황 요약 */}
            {(dashboardData.phaseState === 'recruiting' || dashboardData.myRegistrations.length > 0) && (
              <View style={styles.sectionCard}>
                <Text style={styles.sectionTitle}>✍️ 내 참가 신청 및 대회 접수 현황</Text>

                {dashboardData.myRegistrations.length === 0 ? (
                  <View style={styles.infoNoticeBox}>
                    <Text style={styles.infoNoticeTxt}>
                      아직 이 대회에 등록된 신청 내역이 없습니다.
                      {!isClosed && !closeState.isRegClosed
                        ? '\n아래 [참가 신청하기] 버튼으로 바로 신청하실 수 있습니다.'
                        : '\n운영자 승인 대기 중이거나 선수 DB 기반 로그인 상태입니다.'}
                    </Text>
                  </View>
                ) : (
                  dashboardData.myRegistrations.map((reg) => {
                    const isPending = reg.status === 'pending';
                    return (
                      <View key={reg.id} style={styles.regRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.regTitle}>
                            [{reg.eventType === 'team' ? '단체전' : '개인전'}] {reg.divisionName} · {reg.label}
                          </Text>
                          {Boolean(reg.membersText) && (
                            <Text style={styles.regSub}>팀원: {reg.membersText}</Text>
                          )}
                          {Boolean(reg.club) && <Text style={styles.regSub}>소속: {reg.club}</Text>}
                        </View>
                        <View
                          style={[
                            styles.statusBadge,
                            isPending ? styles.statusPending : styles.statusApproved,
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusBadgeTxt,
                              isPending ? { color: '#B45309' } : { color: '#047857' },
                            ]}
                          >
                            {isPending ? '⏳ 승인 대기' : '✅ 승인 완료'}
                          </Text>
                        </View>
                      </View>
                    );
                  })
                )}

                <View style={styles.progressSummaryBox}>
                  <Text style={styles.progressSummaryTxt}>
                    현재 대회 접수 현황: 개인 {dashboardData.totalEntriesCount.ind}명
                    {tournament?.enableTeam || dashboardData.totalEntriesCount.team > 0
                      ? ` · 단체 ${dashboardData.totalEntriesCount.team}팀`
                      : ''}
                    {closeState.isRegClosed ? ' (접수 마감)' : ' (접수 중)'}
                  </Text>
                </View>
              </View>
            )}

            {/* 7. 하단 빠른 이동 메뉴 */}
            <View style={styles.quickNavGrid}>
              <TouchableOpacity
                style={styles.quickNavBtn}
                onPress={() => onSelectTab?.('overview')}
              >
                <Text style={styles.quickNavBtnTxt}>🏠 대회 요강 · 현황</Text>
              </TouchableOpacity>
              {!isClosed && !(closeState.isRegClosed && closeState.isEditClosed) && (
                <TouchableOpacity
                  style={styles.quickNavBtn}
                  onPress={() => onSelectTab?.('registration')}
                >
                  <Text style={styles.quickNavBtnTxt}>✍️ 신청 · 조회 · 수정</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.quickNavBtn}
                onPress={() => onSelectTab?.('bracketOverview')}
              >
                <Text style={styles.quickNavBtnTxt}>📊 전체 대진표 현황</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.quickNavBtn, styles.quickNavBtnPrimary]}
                onPress={() => onSelectTab?.('play')}
              >
                <Text style={[styles.quickNavBtnTxt, { color: '#FFFFFF' }]}>🏓 전체 대회보기</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F1F5F9' },
  scrollBody: {
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
    padding: 14,
    paddingBottom: 42,
  },
  tourneySwitchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
    backgroundColor: '#FFFFFF',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  tourneySwitchLbl: { fontSize: 11.5, fontWeight: '700', color: '#64748B' },
  tourneySwitchPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    maxWidth: 200,
  },
  tourneySwitchPillOn: { backgroundColor: '#0F172A', borderColor: '#0F172A' },
  tourneySwitchTxt: { fontSize: 12, fontWeight: '700', color: '#334155' },

  heroCard: {
    backgroundColor: '#0F172A',
    borderRadius: 18,
    padding: 18,
    marginBottom: 14,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 4,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  heroGreeting: { fontSize: 13, fontWeight: '800', color: '#38BDF8', marginBottom: 4 },
  heroTourneyName: { fontSize: 19, fontWeight: '800', color: '#FFFFFF', lineHeight: 25 },
  stagePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    flexShrink: 0,
  },
  stagePillTxt: { fontSize: 11.5, fontWeight: '800' },
  heroMeta: { fontSize: 12, color: '#CBD5E1', marginTop: 8, fontWeight: '600' },
  heroDesc: { fontSize: 12.5, color: '#94A3B8', marginTop: 6, lineHeight: 19 },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  kpiBox: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  kpiNum: { fontSize: 20, fontWeight: '800', color: '#FFFFFF' },
  kpiLbl: { fontSize: 11, fontWeight: '600', color: '#94A3B8', marginTop: 2 },

  loadingCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 32,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  loadingTxt: { marginTop: 10, fontSize: 13, color: '#64748B', fontWeight: '600' },

  callAlertWrap: { gap: 8, marginBottom: 14 },
  callAlertCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    padding: 14,
    borderWidth: 2,
  },
  callAlertOrange: { backgroundColor: '#FFF7ED', borderColor: '#EA580C' },
  callAlertBlue: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  callAlertTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  callAlertSub: { fontSize: 12.5, fontWeight: '600', color: '#475569', marginTop: 3 },
  callAlertBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  callAlertBtnTxt: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },

  podiumBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  podiumTitle: { fontSize: 14, fontWeight: '800', color: '#92400E' },
  podiumSub: { fontSize: 12, color: '#B45309', marginTop: 3, lineHeight: 17 },
  podiumBtn: {
    backgroundColor: '#B45309',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  podiumBtnTxt: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },

  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 15,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionHeadRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  filterPills: { flexDirection: 'row', gap: 5 },
  filterPill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterPillOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  filterPillTxt: { fontSize: 11.5, fontWeight: '700', color: '#475569' },
  filterPillTxtOn: { color: '#FFFFFF' },
  emptySmallTxt: { fontSize: 13, color: '#94A3B8', textAlign: 'center', paddingVertical: 14 },

  matchCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    marginBottom: 9,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
  },
  matchCardCalling: {
    backgroundColor: '#FFF7ED',
    borderColor: '#EA580C',
  },
  matchCardDone: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E2E8F0',
  },
  matchTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  stageTag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  stageTagInd: { backgroundColor: '#CCFBF1' },
  stageTagTeam: { backgroundColor: '#DBEAFE' },
  stageTagTxt: { fontSize: 11, fontWeight: '800' },
  tableTag: {
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  tableTagTxt: { fontSize: 10.5, fontWeight: '800', color: '#334155' },
  resultBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  resultBadgeWin: { backgroundColor: '#DCFCE7' },
  resultBadgeLose: { backgroundColor: '#FFE4E6' },
  resultBadgeTxt: { fontSize: 11, fontWeight: '800' },
  ctaLinkTxt: { fontSize: 12, fontWeight: '800', color: '#2563EB' },

  matchBodyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  mySideTxt: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  meMarker: { fontSize: 11, fontWeight: '700', color: '#2563EB' },
  oppSideTxt: { fontSize: 14, fontWeight: '700', color: '#334155', textAlign: 'right' },
  memberSubTxt: { fontSize: 11, color: '#64748B', marginTop: 2 },
  scoreBox: {
    minWidth: 56,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: '#1E3A8A',
    alignItems: 'center',
  },
  scoreBoxDone: { backgroundColor: '#334155' },
  scoreBoxTxt: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },

  divSummaryCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  divHeadRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    marginBottom: 6,
  },
  divTitleTxt: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  divTeamInfo: { fontSize: 12, color: '#475569', marginTop: 3 },
  rankPill: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  rankPillTxt: { fontSize: 11, fontWeight: '800', color: '#1D4ED8' },
  rosterLine: { fontSize: 12, color: '#475569', lineHeight: 18, marginBottom: 10 },
  divBtnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  divGoBtn: {
    flex: 1,
    minWidth: 150,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 9,
    alignItems: 'center',
  },
  divGoBtnInd: { backgroundColor: '#0F766E' },
  divGoBtnTeam: { backgroundColor: '#1E3A8A' },
  divGoBtnTxt: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },

  infoNoticeBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  infoNoticeTxt: { fontSize: 12.5, color: '#475569', lineHeight: 19 },
  regRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderColor: '#F1F5F9',
  },
  regTitle: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  regSub: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  statusBadge: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  statusApproved: { backgroundColor: '#ECFDF5' },
  statusPending: { backgroundColor: '#FFFBEB' },
  statusBadgeTxt: { fontSize: 11, fontWeight: '800' },
  progressSummaryBox: {
    marginTop: 10,
    backgroundColor: '#EFF6FF',
    borderRadius: 9,
    paddingVertical: 8,
    paddingHorizontal: 11,
  },
  progressSummaryTxt: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },

  quickNavGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  quickNavBtn: {
    flex: 1,
    minWidth: 145,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  quickNavBtnPrimary: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  quickNavBtnTxt: { fontSize: 12.5, fontWeight: '800', color: '#1E293B' },
  emptyGuideCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1.5,
    borderColor: '#93C5FD',
  },
  emptyGuideTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginBottom: 4 },
  emptyGuideDesc: { fontSize: 12.5, color: '#475569', lineHeight: 19, marginBottom: 12 },
  emptyGuideGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  emptyGuideBtn: {
    flex: 1,
    minWidth: 150,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
  },
  emptyGuideBtnTxt: { fontSize: 13, fontWeight: '800' },
});
