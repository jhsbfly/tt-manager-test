// src/team/AutoTeamBuilderWizardModal.js
// v11.1: 단체전 전용 3단계 자동 팀편성 마법사
// - 1단계: 공용 선수 DB에서 동호회별/부수별/성별/전체선택으로 참가 선수 선택 (기배정 선수 중복 차단)
// - 2단계: 팀당 인원(3인/4인) 또는 팀 개수, 나머지 처리, 스네이크+2-opt 부수 합산 균등화, 동호회·여성 분산, 팀명 형식
// - 3단계: 팀별 합산 부수·평균 실력 미리보기, 다시 추첨, 원터치 멤버 맞교환, writeBatch 일괄 팀 생성

import React, { useState, useMemo, useEffect } from 'react';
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
import {
  collection,
  doc,
  setDoc,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import {
  getGradeLabel,
  formatShortPlayerName,
  isGradeInRange,
  getEffectiveTeamMinPlayers,
  getUniformMemberClub,
  resolveSameClubTeamName,
} from './teamDivisionUtils';
import {
  DEFAULT_CLUB_KEY,
  normalizePlayerRecord,
  formatPlayerDbLabel,
  splitPlayerNameAndGrade,
  getEffectiveSkillRating,
  shuffleArray,
} from '../../appUtils';

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

const normKey = (s) =>
  String(s || '')
    .replace(/\((선수부|선|\d+[+-]?부?|\d+부?[+-]?)\)\s*$/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();

const sanitizeFirestoreData = (val) => {
  if (val === undefined) return null;
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((item) => (item === undefined ? null : sanitizeFirestoreData(item)));
  const proto = Object.getPrototypeOf(val);
  if (proto !== Object.prototype && proto !== null) return val;
  const out = {};
  Object.keys(val).forEach((k) => {
    if (val[k] !== undefined) out[k] = sanitizeFirestoreData(val[k]);
  });
  return out;
};

// 팀 분할 계획 계산
const computeTeamBuildPlan = (total, splitMode, rawVal, remainderMode) => {
  if (total < 4) {
    return {
      valid: false,
      error: '자동 팀편성은 최소 4명 이상(2팀 이상) 선택해야 합니다.',
      teamCount: 0,
      sizes: [],
      excludedCount: 0,
      summary: '',
    };
  }

  const val = parseInt(String(rawVal || '').replace(/[^0-9]/g, ''), 10);
  let teamCount = 2;
  let sizes = [];
  let excludedCount = 0;

  if (splitMode === 'byTeamCount') {
    if (!val || val < 2) {
      return { valid: false, error: '생성할 팀 개수는 최소 2팀 이상 입력해 주세요.', teamCount: 0, sizes: [], excludedCount: 0, summary: '' };
    }
    if (Math.floor(total / val) < 2) {
      return { valid: false, error: `팀당 최소 2명 이상 필요합니다. (최대 ${Math.floor(total / 2)}팀 가능)`, teamCount: 0, sizes: [], excludedCount: 0, summary: '' };
    }
    teamCount = val;
    const base = Math.floor(total / teamCount);
    const rem = total % teamCount;
    sizes = Array.from({ length: teamCount }, (_, i) => base + (i < rem ? 1 : 0));
  } else {
    const teamSize = val || 3;
    if (teamSize < 2 || teamSize > 6) {
      return { valid: false, error: '팀당 인원은 2~6명 사이로 선택해 주세요.', teamCount: 0, sizes: [], excludedCount: 0, summary: '' };
    }
    teamCount = Math.floor(total / teamSize);
    if (teamCount < 2) {
      return { valid: false, error: `${teamSize}인 1팀으로 최소 2팀(${teamSize * 2}명) 이상 필요합니다.`, teamCount: 0, sizes: [], excludedCount: 0, summary: '' };
    }
    const rem = total % teamSize;
    if (rem === 0) {
      sizes = Array.from({ length: teamCount }, () => teamSize);
    } else if (remainderMode === 'exclude') {
      sizes = Array.from({ length: teamCount }, () => teamSize);
      excludedCount = rem;
    } else {
      // 남은 인원을 앞 팀들에 +1명(후보)으로 분산 배정
      sizes = Array.from({ length: teamCount }, (_, i) => teamSize + (i < rem ? 1 : 0));
    }
  }

  const map = {};
  sizes.forEach((s) => {
    map[s] = (map[s] || 0) + 1;
  });
  const detail = Object.entries(map)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([sz, cnt]) => `${sz}인 × ${cnt}팀`)
    .join(', ');

  return {
    valid: true,
    error: '',
    teamCount,
    sizes,
    excludedCount,
    summary: `총 ${teamCount}팀 편성 (${detail})${excludedCount > 0 ? ` · ${excludedCount}명 예비 제외` : ''}`,
  };
};

// 팀 실력 합산(스네이크·2-opt용: 상위 3명 또는 전체 실력 합)
const calcTeamSkillSum = (members, calcMode = 'top3') => {
  const sorted = [...members].sort((a, b) => a._skill - b._skill);
  const target = calcMode === 'top3' && sorted.length >= 3 ? sorted.slice(0, 3) : sorted;
  return target.reduce((acc, m) => acc + m._skill, 0);
};

// 공식 정수 부수 합산(gradeSum)
const calcTeamGradeSum = (members, calcMode = 'top3') => {
  const sorted = [...members].map((m) => Number(m.resolvedGrade ?? m.grade ?? 6)).sort((a, b) => a - b);
  const target = calcMode === 'top3' && sorted.length >= 3 ? sorted.slice(0, 3) : sorted;
  return target.reduce((acc, v) => acc + v, 0);
};

// 팀 내 같은 동호회 쌍 수 계산 (동호회 묶기 점수용 · 기본동호회/미입력 제외)
const calcTeamSameClubPairs = (members) => {
  const counts = {};
  for (let i = 0; i < members.length; i += 1) {
    const c = members[i]._club;
    if (!c) continue;
    counts[c] = (counts[c] || 0) + 1;
  }
  let pairs = 0;
  Object.values(counts).forEach((cnt) => {
    if (cnt > 1) pairs += (cnt * (cnt - 1)) / 2;
  });
  return pairs;
};

// 스네이크 배정 + 다중 목표(실력 균등 · 같은 동호회 묶기 · 여성 균등 분산) 고속 2-opt 알고리즘
const runAutoTeamBuilder = ({
  players,
  sizes,
  calcMode = 'top3',
  balanceSkill = true,
  useDetailRating = true,
  mixBySkill = true,
  groupSameClub = false,
  balanceFemale = false,
  namingStyle = 'number',  // 'number' | 'alpha' | 'custom'
  customPrefix = '',
  autoNameSameClub = true,
  existingTeamNames = [],
}) => {
  const k = sizes.length;
  const totalSlots = sizes.reduce((a, b) => a + b, 0);

  const enriched = players.map((p) => ({
    ...p,
    _skill: getEffectiveSkillRating(p, useDetailRating),
    _club: p.club && p.club !== DEFAULT_CLUB_KEY && p.club !== '기본클럽' && p.club !== '기본동호회' ? p.club : '',
    _female: p.resolvedGender === 'female',
  }));

  const shouldOrderBySkill = Boolean(balanceSkill || mixBySkill);

  // 티어 내 동급 랜덤 셔플 후 정렬
  const sortWithRandomTies = (arr) => {
    if (!shouldOrderBySkill) return shuffleArray(arr);
    const buckets = {};
    arr.forEach((p) => {
      const key = p._skill.toFixed(2);
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push(p);
    });
    const out = [];
    Object.keys(buckets)
      .sort((a, b) => parseFloat(a) - parseFloat(b))
      .forEach((key) => out.push(...shuffleArray(buckets[key])));
    return out;
  };

  const sortGroupedByClub = (arr) => {
    const byClub = {};
    arr.forEach((p) => {
      const ck = p._club || '__NONE__';
      if (!byClub[ck]) byClub[ck] = [];
      byClub[ck].push(p);
    });
    const out = [];
    Object.keys(byClub)
      .sort((a, b) => {
        if (a === '__NONE__') return 1;
        if (b === '__NONE__') return -1;
        return byClub[b].length - byClub[a].length;
      })
      .forEach((ck) => out.push(...sortWithRandomTies(byClub[ck])));
    return out;
  };

  const teams = Array.from({ length: k }, () => []);

  const snakePlaceIntoTeams = (list) => {
    let cursor = 0;
    let pot = 0;
    while (cursor < list.length) {
      const active = [];
      for (let t = 0; t < k; t += 1) {
        if (teams[t].length < sizes[t]) active.push(t);
      }
      if (active.length === 0) break;
      if (pot % 2 === 1) active.reverse();
      for (let i = 0; i < active.length && cursor < list.length; i += 1) {
        teams[active[i]].push(list[cursor]);
        cursor += 1;
      }
      pot += 1;
    }
  };

  // 1단계: 조합 옵션에 따른 초기 배치
  if (balanceFemale) {
    const females = enriched.filter((p) => p._female);
    const males = enriched.filter((p) => !p._female);
    const orderedFemales = groupSameClub ? sortGroupedByClub(females) : sortWithRandomTies(females);
    const orderedMales = groupSameClub ? sortGroupedByClub(males) : sortWithRandomTies(males);

    const selectedFemales = orderedFemales.slice(0, totalSlots);
    const selectedMales = orderedMales.slice(0, Math.max(0, totalSlots - selectedFemales.length));

    // 여성 선수를 모든 팀에 1명씩 스네이크 균등 분산
    snakePlaceIntoTeams(selectedFemales);

    if (groupSameClub) {
      // 같은 동호회 묶기 병행 시: 이미 팀에 배정된 여성/팀원과 같은 동호회 팀에 남성 우선 배치
      const leftovers = [];
      selectedMales.forEach((m) => {
        if (m._club) {
          let bestT = -1;
          let bestScore = -1;
          for (let t = 0; t < k; t += 1) {
            if (teams[t].length >= sizes[t]) continue;
            const sameCnt = teams[t].filter((x) => x._club === m._club).length;
            if (sameCnt > 0 && sameCnt > bestScore) {
              bestScore = sameCnt;
              bestT = t;
            }
          }
          if (bestT >= 0) {
            teams[bestT].push(m);
            return;
          }
        }
        leftovers.push(m);
      });
      let cursor = 0;
      for (let t = 0; t < k; t += 1) {
        while (teams[t].length < sizes[t] && cursor < leftovers.length) {
          teams[t].push(leftovers[cursor]);
          cursor += 1;
        }
      }
    } else {
      snakePlaceIntoTeams(selectedMales);
    }
  } else if (groupSameClub) {
    const pickedPool = sortGroupedByClub(enriched).slice(0, totalSlots);
    let cursor = 0;
    for (let t = 0; t < k; t += 1) {
      while (teams[t].length < sizes[t] && cursor < pickedPool.length) {
        teams[t].push(pickedPool[cursor]);
        cursor += 1;
      }
    }
  } else {
    const pickedPool = sortWithRandomTies(enriched).slice(0, totalSlots);
    snakePlaceIntoTeams(pickedPool);
  }

  // 2단계: 고속 다중 목표 2-opt 최적화 (실력 균등 + 같은 동호회 묶기 + 여성 균등 유지)
  const wSkill =
    mixBySkill || (balanceSkill && !groupSameClub)
      ? 1.0
      : balanceSkill && groupSameClub
      ? 0.08
      : 0;
  const wClub = groupSameClub ? (mixBySkill ? 6.0 : 50.0) : 0;

  if ((wSkill > 0 || wClub > 0) && k > 1) {
    const teamSums = teams.map((t) => calcTeamSkillSum(t, calcMode));
    const teamClubPairs = teams.map((t) => calcTeamSameClubPairs(t));
    let totalSum = teamSums.reduce((a, b) => a + b, 0);
    let sumSq = teamSums.reduce((a, b) => a + b * b, 0);
    let totalClubPairs = teamClubPairs.reduce((a, b) => a + b, 0);

    const calcStateCost = (sumsArr, tSum, sSq, clubPairsSum) => {
      let skillPart = 0;
      if (wSkill > 0) {
        let minV = sumsArr[0];
        let maxV = sumsArr[0];
        for (let i = 1; i < k; i += 1) {
          if (sumsArr[i] < minV) minV = sumsArr[i];
          if (sumsArr[i] > maxV) maxV = sumsArr[i];
        }
        const variance = Math.max(0, sSq - (tSum * tSum) / k);
        skillPart = wSkill * ((maxV - minV) * 10 + variance);
      }
      return skillPart - wClub * clubPairsSum;
    };

    const maxIters = k > 25 ? 80 : 180;
    for (let iter = 0; iter < maxIters; iter += 1) {
      const curCost = calcStateCost(teamSums, totalSum, sumSq, totalClubPairs);
      let bestSwap = null;
      let bestCost = curCost - 0.001;

      for (let t1 = 0; t1 < k; t1 += 1) {
        const oldS1 = teamSums[t1];
        const oldC1 = teamClubPairs[t1];
        for (let t2 = t1 + 1; t2 < k; t2 += 1) {
          const oldS2 = teamSums[t2];
          const oldC2 = teamClubPairs[t2];
          for (let i1 = 0; i1 < teams[t1].length; i1 += 1) {
            const p1 = teams[t1][i1];
            for (let i2 = 0; i2 < teams[t2].length; i2 += 1) {
              const p2 = teams[t2][i2];
              if (balanceFemale && p1._female !== p2._female) continue;
              if (wClub === 0 && p1._skill === p2._skill) continue;
              if (wSkill === 0 && p1._club === p2._club) continue;

              teams[t1][i1] = p2;
              teams[t2][i2] = p1;
              const newS1 = wSkill > 0 ? calcTeamSkillSum(teams[t1], calcMode) : oldS1;
              const newS2 = wSkill > 0 ? calcTeamSkillSum(teams[t2], calcMode) : oldS2;
              const newC1 = wClub > 0 ? calcTeamSameClubPairs(teams[t1]) : oldC1;
              const newC2 = wClub > 0 ? calcTeamSameClubPairs(teams[t2]) : oldC2;
              teams[t1][i1] = p1;
              teams[t2][i2] = p2;

              teamSums[t1] = newS1;
              teamSums[t2] = newS2;
              const nextTotal = totalSum - oldS1 - oldS2 + newS1 + newS2;
              const nextSumSq = sumSq - oldS1 * oldS1 - oldS2 * oldS2 + newS1 * newS1 + newS2 * newS2;
              const nextClubPairs = totalClubPairs - oldC1 - oldC2 + newC1 + newC2;
              const nextCost = calcStateCost(teamSums, nextTotal, nextSumSq, nextClubPairs);
              teamSums[t1] = oldS1;
              teamSums[t2] = oldS2;

              if (nextCost < bestCost) {
                bestCost = nextCost;
                bestSwap = { t1, i1, t2, i2, newS1, newS2, newC1, newC2 };
              }
            }
          }
        }
      }

      if (!bestSwap) break;
      const { t1, i1, t2, i2, newS1, newS2, newC1, newC2 } = bestSwap;
      const tmp = teams[t1][i1];
      teams[t1][i1] = teams[t2][i2];
      teams[t2][i2] = tmp;
      totalSum = totalSum - teamSums[t1] - teamSums[t2] + newS1 + newS2;
      sumSq =
        sumSq -
        teamSums[t1] * teamSums[t1] -
        teamSums[t2] * teamSums[t2] +
        newS1 * newS1 +
        newS2 * newS2;
      totalClubPairs = totalClubPairs - teamClubPairs[t1] - teamClubPairs[t2] + newC1 + newC2;
      teamSums[t1] = newS1;
      teamSums[t2] = newS2;
      teamClubPairs[t1] = newC1;
      teamClubPairs[t2] = newC2;
    }
  }

  // 알파벳 26진법 라벨 변환 (1->A, 26->Z, 27->AA, 28->AB ... 무한 루프 원천 차단)
  const toAlphaLabel = (num) => {
    let n = Math.max(1, num);
    let label = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      label = String.fromCharCode(65 + rem) + label;
      n = Math.floor((n - 1) / 26);
    }
    return label;
  };

  // 기존 팀명과 중복 없는 자동 팀명 부여 (v15.2: 전원 동일 동호회 팀 -> '동호회명 A팀, B팀, C팀...' 자동 부여)
  const usedNames = new Set((existingTeamNames || []).map((n) => String(n || '').trim()));
  const nextFallbackLabel = (() => {
    let cursor = 1;
    return () => {
      for (let guard = 0; guard < 10000; guard += 1) {
        let candidate;
        if (namingStyle === 'alpha') {
          candidate = `${toAlphaLabel(cursor)}팀`;
        } else if (namingStyle === 'custom' && customPrefix.trim()) {
          candidate = `${customPrefix.trim()}${cursor}팀`;
        } else {
          candidate = `단체${cursor}팀`;
        }
        cursor += 1;
        if (!usedNames.has(candidate)) {
          usedNames.add(candidate);
          return candidate;
        }
      }
      return `단체${Date.now()}_${cursor}팀`;
    };
  })();

  return teams.map((members, idx) => {
    const sortedMembers = [...members].sort((a, b) => a._skill - b._skill);
    let teamName = '';
    if (autoNameSameClub) {
      const sameClubRes = resolveSameClubTeamName(sortedMembers, Array.from(usedNames), '');
      if (sameClubRes.isSameClub && sameClubRes.teamName) {
        teamName = sameClubRes.teamName;
        usedNames.add(teamName);
      }
    }
    if (!teamName) {
      teamName = nextFallbackLabel();
    }
    return {
      tempId: `ateam_${idx}_${Date.now()}`,
      teamName,
      uniformClub: getUniformMemberClub(sortedMembers),
      members: sortedMembers,
      gradeSum: calcTeamGradeSum(sortedMembers, calcMode),
      skillSum: Number(calcTeamSkillSum(sortedMembers, calcMode).toFixed(1)),
      femaleCount: sortedMembers.filter((m) => m._female).length,
      sameClubPairs: calcTeamSameClubPairs(sortedMembers),
    };
  });
};

export default function AutoTeamBuilderWizardModal({
  visible,
  db,
  tournament,
  structure,
  playerDB = [],
  existingTeams = [],
  soloTeamEntries = [],
  individualPlayers = [],
  individualEntriesCount = 0,
  onTeamsCreated,
  onClose,
}) {
  const [step, setStep] = useState(1);

  // 1단계 필터 & 선택 상태
  const [search, setSearch] = useState('');
  const [filterStrict, setFilterStrict] = useState(true);
  const [clubFilter, setClubFilter] = useState('ALL');
  const [clubFilterExpanded, setClubFilterExpanded] = useState(false); // 동호회별 필터 감추기/펼치기
  const [gradeFilters, setGradeFilters] = useState([]);
  const [genderFilter, setGenderFilter] = useState('ALL');
  const [hideAssigned, setHideAssigned] = useState(true);
  const [pickedNames, setPickedNames] = useState([]);

  // 2단계 옵션 상태 (동호회 · 성별 조합 3종 독립 복수 선택 가능)
  const [splitMode, setSplitMode] = useState('byTeamSize'); // 'byTeamSize' | 'byTeamCount'
  const [teamSizeInput, setTeamSizeInput] = useState('3');
  const [teamCountInput, setTeamCountInput] = useState('4');
  const [remainderMode, setRemainderMode] = useState('expand'); // 'expand' | 'exclude'
  const [balanceSkill, setBalanceSkill] = useState(true);
  const [useDetailRating, setUseDetailRating] = useState(true);
  const [mixBySkill, setMixBySkill] = useState(true);
  const [groupSameClub, setGroupSameClub] = useState(false);
  const [balanceFemale, setBalanceFemale] = useState(false);
  const [namingStyle, setNamingStyle] = useState('number');    // 'number' | 'alpha' | 'custom'
  const [customPrefix, setCustomPrefix] = useState('');
  const [autoNameSameClub, setAutoNameSameClub] = useState(true); // v15.2 동일 동호회 팀 -> 동호회명 A/B/C팀 자동 부여

  // 3단계 미리보기 & 저장 상태
  const [previewTeams, setPreviewTeams] = useState([]);
  const [swapOrigin, setSwapOrigin] = useState(null);
  const [saving, setSaving] = useState(false);

  const calcMode = structure?.teamConfig?.gradeSumLimit?.calcMode || 'top3';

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

    // 공용 DB에 아직 없는 개인전 신청/편성 선수도 누락 없이 선택 가능하도록 병합
    const seenKeys = new Set(baseList.map((p) => normKey(p.realName || p.name)));
    const extras = [];
    (individualPlayers || []).forEach((ind) => {
      if (!ind || ind.status === 'rejected') return;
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

    // 공용 DB에 아직 없는 단체전 개인신청자(팀 미배정)도 자동 팀편성에서 불러올 수 있도록 병합
    (soloTeamEntries || []).forEach((te) => {
      if (!te || te.status === 'rejected') return;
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
  }, [playerDB, individualPlayers, soloTeamEntries]);

  // 이미 기존 팀에 편성된 선수 맵
  const assignedTeamMap = useMemo(() => {
    const map = {};
    (existingTeams || []).forEach((team) => {
      if (team.status === 'rejected') return;
      (team.members || []).forEach((m) => {
        const k = normKey(m.realName || m.name);
        if (k) map[k] = team.teamName || '편성됨';
      });
    });
    return map;
  }, [existingTeams]);

  const getAssignedTeam = (p) => {
    const k = normKey(p.realName || p.name);
    return (k && assignedTeamMap[k]) || '';
  };

  const getClubLabel = (p) => {
    const c = String(p.club || '').trim();
    return !c || c === DEFAULT_CLUB_KEY || c === '기본클럽' || c === '기본동호회' ? '기본동호회' : c;
  };

  useEffect(() => {
    if (!visible) return;
    setStep(1);
    setSearch('');
    setFilterStrict(true);
    setClubFilter('ALL');
    const initialClubCount = new Set(
      (playerDB || [])
        .map(normalizePlayerRecord)
        .filter((p) => {
          if (!p.name || !structure) return false;
          const parsed = splitPlayerNameAndGrade(p.name || p.realName, p.grade);
          const g = p.grade !== null && p.grade !== undefined ? Number(p.grade) : parsed.grade ?? 6;
          const gen = p.gender === 'female' ? 'female' : 'male';
          const gOk = structure.gender === 'mixed' || gen === structure.gender;
          const rOk = isGradeInRange(g, structure.minGrade, structure.maxGrade);
          return gOk && rOk;
        })
        .map((p) => getClubLabel(p))
    ).size;
    setClubFilterExpanded(initialClubCount <= 6);
    setGradeFilters([]);
    setGenderFilter('ALL');
    setHideAssigned(true);
    setPickedNames([]);
    setPreviewTeams([]);
    setSwapOrigin(null);
    setSaving(false);
    setTeamSizeInput(String(getEffectiveTeamMinPlayers(structure)));
  }, [visible, structure]);

  const baseCandidates = useMemo(() => {
    if (!structure) return [];
    return normalizedDb.filter((p) => {
      if (filterStrict) {
        const gOk = structure.gender === 'mixed' || p.resolvedGender === structure.gender;
        const rOk = isGradeInRange(p.resolvedGrade, structure.minGrade, structure.maxGrade);
        if (!gOk || !rOk) return false;
      }
      return true;
    });
  }, [normalizedDb, structure, filterStrict]);

  const availableClubs = useMemo(() => {
    const map = {};
    baseCandidates.forEach((p) => {
      const label = getClubLabel(p);
      if (!map[label]) map[label] = { label, total: 0, selected: 0 };
      map[label].total += 1;
      if (pickedNames.includes(p.name)) map[label].selected += 1;
    });
    return Object.values(map).sort((a, b) => {
      if (a.label === '기본동호회') return -1;
      if (b.label === '기본동호회') return 1;
      return a.label.localeCompare(b.label, 'ko');
    });
  }, [baseCandidates, pickedNames]);

  const availableGrades = useMemo(() => {
    const map = {};
    baseCandidates.forEach((p) => {
      const g = Number(p.resolvedGrade);
      if (Number.isNaN(g)) return;
      if (!map[g]) map[g] = { value: g, label: getGradeLabel(g), total: 0, selected: 0 };
      map[g].total += 1;
      if (pickedNames.includes(p.name)) map[g].selected += 1;
    });
    return Object.values(map).sort((a, b) => a.value - b.value);
  }, [baseCandidates, pickedNames]);

  const visibleCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return baseCandidates.filter((p) => {
      if (clubFilter !== 'ALL' && getClubLabel(p) !== clubFilter) return false;
      if (gradeFilters.length > 0 && !gradeFilters.includes(Number(p.resolvedGrade))) return false;
      if (genderFilter !== 'ALL' && p.resolvedGender !== genderFilter) return false;
      if (hideAssigned && getAssignedTeam(p)) return false;
      if (!q) return true;
      return (
        p.realName.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        getClubLabel(p).toLowerCase().includes(q) ||
        getGradeLabel(p.resolvedGrade).toLowerCase().includes(q)
      );
    });
  }, [baseCandidates, clubFilter, gradeFilters, genderFilter, hideAssigned, search, assignedTeamMap]);

  const selectableVisible = useMemo(
    () => visibleCandidates.filter((p) => !getAssignedTeam(p)),
    [visibleCandidates, assignedTeamMap]
  );

  const isAllVisiblePicked = useMemo(
    () => selectableVisible.length > 0 && selectableVisible.every((p) => pickedNames.includes(p.name)),
    [selectableVisible, pickedNames]
  );

  const handleToggleAllVisible = () => {
    const keys = selectableVisible.map((p) => p.name);
    if (keys.length === 0) return;
    if (isAllVisiblePicked) {
      const rem = new Set(keys);
      setPickedNames((prev) => prev.filter((n) => !rem.has(n)));
    } else {
      setPickedNames((prev) => Array.from(new Set([...prev, ...keys])));
    }
  };

  // 개인전에서 선택(등록·조편성)된 선수 중 아직 팀 미배정 선수 목록
  const individualKeySet = useMemo(() => {
    const s = new Set();
    (individualPlayers || []).forEach((ind) => {
      if (!ind || ind.status === 'rejected') return;
      const k = normKey(ind.realName || ind.name);
      if (k) s.add(k);
    });
    return s;
  }, [individualPlayers]);

  const selectableIndividualPlayers = useMemo(
    () =>
      normalizedDb.filter((p) => {
        if (getAssignedTeam(p)) return false;
        const k = normKey(p.realName || p.name);
        return Boolean(k && individualKeySet.has(k));
      }),
    [normalizedDb, individualKeySet, assignedTeamMap]
  );

  const isAllIndividualPicked = useMemo(
    () =>
      selectableIndividualPlayers.length > 0 &&
      selectableIndividualPlayers.every((p) => pickedNames.includes(p.name)),
    [selectableIndividualPlayers, pickedNames]
  );

  const handleImportIndividualPlayers = () => {
    if (selectableIndividualPlayers.length === 0) return;
    const keys = selectableIndividualPlayers.map((p) => p.name);
    if (isAllIndividualPicked) {
      const rem = new Set(keys);
      setPickedNames((prev) => prev.filter((n) => !rem.has(n)));
    } else {
      const visibleBaseSet = new Set(baseCandidates.map((p) => p.name));
      if (keys.some((k) => !visibleBaseSet.has(k))) {
        setFilterStrict(false);
      }
      setPickedNames((prev) => Array.from(new Set([...prev, ...keys])));
    }
  };

  // 단체전 개인신청(팀 미배정) 선수 목록 및 원클릭 불러오기
  const soloTeamKeySet = useMemo(() => {
    const s = new Set();
    (soloTeamEntries || []).forEach((te) => {
      if (!te || te.status === 'rejected') return;
      const m = (te.members || [])[0];
      const k = normKey(m?.realName || m?.name || te.captainRealName || te.captainName);
      if (k) s.add(k);
    });
    return s;
  }, [soloTeamEntries]);

  const selectableSoloPlayers = useMemo(
    () =>
      normalizedDb.filter((p) => {
        if (getAssignedTeam(p)) return false;
        const k = normKey(p.realName || p.name);
        return Boolean(k && soloTeamKeySet.has(k));
      }),
    [normalizedDb, soloTeamKeySet, assignedTeamMap]
  );

  const isAllSoloPicked = useMemo(
    () =>
      selectableSoloPlayers.length > 0 &&
      selectableSoloPlayers.every((p) => pickedNames.includes(p.name)),
    [selectableSoloPlayers, pickedNames]
  );

  const handleImportSoloPlayers = () => {
    if (selectableSoloPlayers.length === 0) return;
    const keys = selectableSoloPlayers.map((p) => p.name);
    if (isAllSoloPicked) {
      const rem = new Set(keys);
      setPickedNames((prev) => prev.filter((n) => !rem.has(n)));
    } else {
      const visibleBaseSet = new Set(baseCandidates.map((p) => p.name));
      if (keys.some((k) => !visibleBaseSet.has(k))) {
        setFilterStrict(false);
      }
      setPickedNames((prev) => Array.from(new Set([...prev, ...keys])));
    }
  };

  const selectedPlayers = useMemo(
    () => normalizedDb.filter((p) => pickedNames.includes(p.name) && !getAssignedTeam(p)),
    [normalizedDb, pickedNames, assignedTeamMap]
  );

  const plan = useMemo(
    () =>
      computeTeamBuildPlan(
        selectedPlayers.length,
        splitMode,
        splitMode === 'byTeamCount' ? teamCountInput : teamSizeInput,
        remainderMode
      ),
    [selectedPlayers.length, splitMode, teamCountInput, teamSizeInput, remainderMode]
  );

  const hasRemainder = useMemo(() => {
    if (splitMode !== 'byTeamSize') return false;
    const sz = parseInt(teamSizeInput, 10) || 3;
    return selectedPlayers.length >= sz * 2 && selectedPlayers.length % sz !== 0;
  }, [splitMode, teamSizeInput, selectedPlayers.length]);

  const handleGeneratePreview = () => {
    if (!plan.valid) {
      notify('설정 확인', plan.error);
      return;
    }
    const existingNames = (existingTeams || []).map((t) => t.teamName);
    const built = runAutoTeamBuilder({
      players: selectedPlayers,
      sizes: plan.sizes,
      calcMode,
      balanceSkill,
      useDetailRating,
      mixBySkill,
      groupSameClub,
      balanceFemale,
      namingStyle,
      customPrefix,
      autoNameSameClub,
      existingTeamNames: existingNames,
    });
    setPreviewTeams(built);
    setSwapOrigin(null);
    setStep(3);
  };

  const handleTapMemberSwap = (teamIdx, memberName) => {
    if (!swapOrigin) {
      setSwapOrigin({ teamIdx, memberName });
      return;
    }
    if (swapOrigin.teamIdx === teamIdx && swapOrigin.memberName === memberName) {
      setSwapOrigin(null);
      return;
    }
    if (swapOrigin.teamIdx === teamIdx) {
      setSwapOrigin({ teamIdx, memberName });
      return;
    }

    const fromMem = previewTeams[swapOrigin.teamIdx]?.members.find((m) => m.name === swapOrigin.memberName);
    const toMem = previewTeams[teamIdx]?.members.find((m) => m.name === memberName);
    if (!fromMem || !toMem) return;

    setPreviewTeams((prev) => {
      const updated = prev.map((team, idx) => {
        if (idx !== swapOrigin.teamIdx && idx !== teamIdx) return team;
        const nextMembers = team.members
          .map((m) => {
            if (idx === swapOrigin.teamIdx && m.name === swapOrigin.memberName) return toMem;
            if (idx === teamIdx && m.name === memberName) return fromMem;
            return m;
          })
          .sort((a, b) => a._skill - b._skill);
        return {
          ...team,
          uniformClub: getUniformMemberClub(nextMembers),
          members: nextMembers,
          gradeSum: calcTeamGradeSum(nextMembers, calcMode),
          skillSum: Number(calcTeamSkillSum(nextMembers, calcMode).toFixed(1)),
          femaleCount: nextMembers.filter((m) => m._female).length,
          sameClubPairs: calcTeamSameClubPairs(nextMembers),
        };
      });
      if (!autoNameSameClub) return updated;
      const usedSet = new Set((existingTeams || []).map((t) => String(t.teamName || '').trim()).filter(Boolean));
      let fallbackCursor = 1;
      return updated.map((team) => {
        const res = resolveSameClubTeamName(team.members, Array.from(usedSet), '');
        if (res.isSameClub && res.teamName) {
          usedSet.add(res.teamName);
          return { ...team, teamName: res.teamName };
        }
        const hadOldClubName = Boolean(team.teamName && /\s+[A-Z]+팀$/.test(team.teamName));
        if (!hadOldClubName && team.teamName && !usedSet.has(team.teamName)) {
          usedSet.add(team.teamName);
          return team;
        }
        let cand = `단체${fallbackCursor}팀`;
        while (usedSet.has(cand)) {
          fallbackCursor += 1;
          cand = `단체${fallbackCursor}팀`;
        }
        fallbackCursor += 1;
        usedSet.add(cand);
        return { ...team, teamName: cand };
      });
    });
    setSwapOrigin(null);
  };

  const previewSummaryStats = useMemo(() => {
    if (previewTeams.length === 0) return null;
    const sums = previewTeams.map((t) => t.gradeSum);
    const skillSums = previewTeams.map((t) => t.skillSum);
    return {
      minGrade: Math.min(...sums),
      maxGrade: Math.max(...sums),
      diffGrade: Math.max(...sums) - Math.min(...sums),
      minSkill: Math.min(...skillSums).toFixed(1),
      maxSkill: Math.max(...skillSums).toFixed(1),
      totalPlayers: previewTeams.reduce((acc, t) => acc + t.members.length, 0),
    };
  }, [previewTeams]);

  // Firestore writeBatch로 생성된 모든 팀 일괄 등록
  const handleCommitTeams = async () => {
    if (saving || previewTeams.length === 0) return;
    setSaving(true);
    try {
      const targetDivId = structure?.sourceDivisionIds?.[0] || structure?.structureId;
      const teamColRef = collection(db, 'tournaments', tournament.id, 'entries_team');
      const batch = writeBatch(db);

      previewTeams.forEach((team) => {
        const cleanMembers = team.members.map((m) => ({
          name: formatShortPlayerName(m.realName, m.resolvedGrade, m.gradePlus ? '+' : ''),
          realName: m.realName || '',
          gender: m.resolvedGender || 'male',
          grade: m.resolvedGrade,
          gradePlus: Boolean(m.gradePlus),
          plusMinus: m.gradePlus ? '+' : '',
          club: m.club && m.club !== DEFAULT_CLUB_KEY && m.club !== '기본클럽' && m.club !== '기본동호회' ? m.club : '',
          pin: m.pin || m.scorerPin || '',
        }));

        const docRef = doc(teamColRef);
        batch.set(
          docRef,
          sanitizeFirestoreData({
            divisionId: targetDivId,
            divisionName: structure?.name || '',
            teamName: team.teamName,
            clubName: cleanMembers[0]?.club || '',
            captainName: cleanMembers[0]?.name || '',
            captainRealName: cleanMembers[0]?.realName || '',
            captainPin: cleanMembers[0]?.pin || '',
            gradeSum: team.gradeSum,
            members: cleanMembers,
            status: 'approved',
            createdAt: serverTimestamp(),
          })
        );
      });

      // 편성된 팀에 포함된 단체전 개인신청(1인 대기) 문서 자동 정리
      const placedKeys = new Set();
      previewTeams.forEach((team) => {
        (team.members || []).forEach((m) => {
          const k = normKey(m.realName || m.name);
          if (k) placedKeys.add(k);
        });
      });
      (soloTeamEntries || []).forEach((se) => {
        if (!se?.id) return;
        const sm = (se.members || [])[0];
        const sk = normKey(sm?.realName || sm?.name || se.captainRealName || se.captainName);
        if (sk && placedKeys.has(sk)) {
          batch.delete(doc(db, 'tournaments', tournament.id, 'entries_team', se.id));
        }
      });

      await batch.commit();

      const nextTeamCount =
        (existingTeams || []).filter((e) => e.status !== 'rejected').length + previewTeams.length;
      setDoc(
        doc(db, 'tournaments', tournament.id),
        {
          entrySummary: {
            individual: individualEntriesCount,
            team: nextTeamCount,
          },
        },
        { merge: true }
      ).catch(() => {});

      notify(
        '자동 팀편성 완료',
        `총 ${previewTeams.length}개 팀(${previewSummaryStats?.totalPlayers || 0}명)이 균등 편성되어 대기 명단에 추가되었습니다.\n이제 [🪄 자동 조편성 마법사]로 조를 배정해 주세요.`
      );
      if (onTeamsCreated) onTeamsCreated(previewTeams.length);
      onClose();
    } catch (err) {
      notify('팀 생성 오류', err.message);
    } finally {
      setSaving(false);
    }
  };

  if (!visible) return null;

  return (
    <Modal visible={true} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>🪄 자동 팀편성 마법사 (단체전)</Text>
              <Text style={styles.subtitle}>
                {structure?.name} · 선수 부수 합산 균등 자동 팀 구성 (+ = .0 최상위 반영)
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={{ padding: 6 }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: '#64748B' }}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 3단계 인디케이터 */}
          <View style={styles.stepRow}>
            {[
              { n: 1, l: `1. 선수 선택 (${selectedPlayers.length}명)` },
              { n: 2, l: '2. 팀 인원 · 옵션' },
              { n: 3, l: '3. 미리보기 · 일괄생성' },
            ].map((s) => {
              const active = step === s.n;
              const done = step > s.n;
              return (
                <TouchableOpacity
                  key={s.n}
                  disabled={s.n === 3 && previewTeams.length === 0}
                  onPress={() => {
                    if (s.n < 3 || previewTeams.length > 0) setStep(s.n);
                  }}
                  style={[styles.stepPill, active && styles.stepPillOn, done && styles.stepPillDone]}
                >
                  <Text numberOfLines={1} style={[styles.stepTxt, active && styles.stepTxtOn, done && styles.stepTxtDone]}>
                    {s.l}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* ==================== STEP 1: 참가 선수 일괄 선택 ==================== */}
          {step === 1 && (
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
                <TextInput
                  style={[styles.input, { flex: 1, marginBottom: 0 }]}
                  placeholder="선수 이름·부수·동호회 검색..."
                  value={search}
                  onChangeText={setSearch}
                />
                <TouchableOpacity
                  style={[styles.filterToggle, !filterStrict && styles.filterToggleAll]}
                  onPress={() => {
                    setFilterStrict((v) => !v);
                    setClubFilter('ALL');
                    setGradeFilters([]);
                  }}
                >
                  <Text style={[styles.filterToggleTxt, !filterStrict && { color: '#FFF' }]}>
                    {filterStrict ? '부서 조건만' : 'DB 전체'}
                  </Text>
                </TouchableOpacity>
              </View>

              {availableClubs.length > 0 && (
                <View style={styles.filterBox}>
                  <View style={styles.filterHeaderRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, flex: 1 }}>
                      <Text style={[styles.filterLabel, { marginBottom: 0 }]}>
                        🏢 동호회별 필터 ({availableClubs.length}개)
                      </Text>
                      {!clubFilterExpanded && clubFilter !== 'ALL' && (
                        <TouchableOpacity
                          style={styles.activeFilterBadge}
                          onPress={() => setClubFilter('ALL')}
                        >
                          <Text style={styles.activeFilterBadgeTxt}>{clubFilter} ✕</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <TouchableOpacity
                      style={styles.filterToggleMiniBtn}
                      onPress={() => setClubFilterExpanded((v) => !v)}
                    >
                      <Text style={styles.filterToggleMiniTxt}>
                        {clubFilterExpanded ? '감추기 ▲' : '펼치기 ▼'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {clubFilterExpanded && (
                    <ScrollView
                      style={{ maxHeight: 150, marginTop: 6 }}
                      nestedScrollEnabled
                      showsVerticalScrollIndicator
                    >
                      <View style={styles.chipWrap}>
                        <TouchableOpacity
                          style={[styles.miniChip, clubFilter === 'ALL' && styles.miniChipBlue]}
                          onPress={() => setClubFilter('ALL')}
                        >
                          <Text style={[styles.miniTxt, clubFilter === 'ALL' && styles.miniTxtOn]}>
                            전체 동호회 ({baseCandidates.length})
                          </Text>
                        </TouchableOpacity>
                        {availableClubs.map((c) => {
                          const on = clubFilter === c.label;
                          return (
                            <TouchableOpacity
                              key={c.label}
                              style={[styles.miniChip, on && styles.miniChipBlue]}
                              onPress={() => setClubFilter(on ? 'ALL' : c.label)}
                            >
                              <Text style={[styles.miniTxt, on && styles.miniTxtOn]}>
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

              {availableGrades.length > 0 && (
                <View style={styles.filterBox}>
                  <Text style={styles.filterLabel}>🏓 부수별 필터 (복수 선택)</Text>
                  <View style={styles.chipWrap}>
                    <TouchableOpacity
                      style={[styles.miniChip, gradeFilters.length === 0 && styles.miniChipPurple]}
                      onPress={() => setGradeFilters([])}
                    >
                      <Text style={[styles.miniTxt, gradeFilters.length === 0 && styles.miniTxtOn]}>
                        전체 부수
                      </Text>
                    </TouchableOpacity>
                    {availableGrades.map((g) => {
                      const on = gradeFilters.includes(g.value);
                      return (
                        <TouchableOpacity
                          key={g.value}
                          style={[styles.miniChip, on && styles.miniChipPurple]}
                          onPress={() =>
                            setGradeFilters((prev) =>
                              prev.includes(g.value) ? prev.filter((x) => x !== g.value) : [...prev, g.value]
                            )
                          }
                        >
                          <Text style={[styles.miniTxt, on && styles.miniTxtOn]}>
                            {g.label} ({g.selected > 0 ? `${g.selected}/${g.total}` : g.total})
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}

              <View style={styles.bulkBar}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <TouchableOpacity
                    disabled={selectableVisible.length === 0}
                    style={[
                      styles.selectAllBtn,
                      isAllVisiblePicked && styles.selectAllBtnOn,
                      selectableVisible.length === 0 && { opacity: 0.45 },
                    ]}
                    onPress={handleToggleAllVisible}
                  >
                    <Text style={[styles.selectAllTxt, isAllVisiblePicked && { color: '#FFF' }]}>
                      {isAllVisiblePicked
                        ? `✓ 표시 ${selectableVisible.length}명 해제`
                        : `✓ 표시 ${selectableVisible.length}명 전체선택`}
                    </Text>
                  </TouchableOpacity>
                  {pickedNames.length > 0 && (
                    <TouchableOpacity style={styles.clearBtn} onPress={() => setPickedNames([])}>
                      <Text style={styles.clearTxt}>✕ 해제</Text>
                    </TouchableOpacity>
                  )}
                  <View style={{ flexDirection: 'row', gap: 4 }}>
                    {[
                      { v: 'ALL', l: '남여' },
                      { v: 'male', l: '남' },
                      { v: 'female', l: '여' },
                    ].map((opt) => (
                      <TouchableOpacity
                        key={opt.v}
                        style={[styles.gMini, genderFilter === opt.v && styles.gMiniOn]}
                        onPress={() => setGenderFilter(opt.v)}
                      >
                        <Text style={[styles.gMiniTxt, genderFilter === opt.v && { color: '#FFF' }]}>
                          {opt.l}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  {selectableSoloPlayers.length > 0 && (
                    <TouchableOpacity
                      style={[
                        styles.importIndBtn,
                        { borderColor: '#D97706', backgroundColor: '#FFFBEB' },
                        isAllSoloPicked && { backgroundColor: '#D97706', borderColor: '#D97706' },
                      ]}
                      onPress={handleImportSoloPlayers}
                    >
                      <Text
                        style={[
                          styles.importIndTxt,
                          { color: '#B45309' },
                          isAllSoloPicked && { color: '#FFFFFF' },
                        ]}
                      >
                        {isAllSoloPicked
                          ? `✓ 단체 개인신청 ${selectableSoloPlayers.length}명 불러옴`
                          : `👤 단체 개인신청 불러오기 (${selectableSoloPlayers.length}명)`}
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    disabled={selectableIndividualPlayers.length === 0}
                    style={[
                      styles.importIndBtn,
                      isAllIndividualPicked && styles.importIndBtnOn,
                      selectableIndividualPlayers.length === 0 && styles.importIndBtnDisabled,
                    ]}
                    onPress={handleImportIndividualPlayers}
                  >
                    <Text
                      style={[
                        styles.importIndTxt,
                        isAllIndividualPicked && { color: '#FFFFFF' },
                        selectableIndividualPlayers.length === 0 && styles.importIndTxtDisabled,
                      ]}
                    >
                      {selectableIndividualPlayers.length === 0
                        ? '🏓 개인전 선수 불러오기'
                        : isAllIndividualPicked
                        ? `✓ 개인전 ${selectableIndividualPlayers.length}명 불러옴`
                        : `🏓 개인전 선수 불러오기 (${selectableIndividualPlayers.length}명)`}
                    </Text>
                  </TouchableOpacity>
                  {Object.keys(assignedTeamMap).length > 0 && (
                    <TouchableOpacity
                      style={[styles.gMini, hideAssigned && styles.gMiniOn]}
                      onPress={() => setHideAssigned((v) => !v)}
                    >
                      <Text style={[styles.gMiniTxt, hideAssigned && { color: '#FFF' }]}>
                        {hideAssigned ? '미배정만 표시' : '기배정 포함'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#1D4ED8', marginTop: 6 }}>
                  선택됨: {selectedPlayers.length}명 (최소 4명 이상 선택)
                </Text>
              </View>

              <ScrollView style={{ maxHeight: clubFilterExpanded ? 190 : 360, flexShrink: 1, minHeight: 130 }}>
                {visibleCandidates.length === 0 ? (
                  <Text style={styles.emptyTxt}>
                    선택 가능한 선수가 없습니다. 필터를 조정하거나 [DB 전체]를 눌러 확인해 주세요.
                  </Text>
                ) : (
                  <View style={styles.chipWrap}>
                    {visibleCandidates.map((p, idx) => {
                      const assignedTeam = getAssignedTeam(p);
                      const locked = Boolean(assignedTeam);
                      const checked = pickedNames.includes(p.name);
                      return (
                        <TouchableOpacity
                          key={`atp-${p.name}-${idx}`}
                          disabled={locked}
                          style={[
                            styles.playerChip,
                            checked && styles.playerChipOn,
                            locked && styles.playerChipLocked,
                          ]}
                          onPress={() =>
                            setPickedNames((prev) =>
                              prev.includes(p.name)
                                ? prev.filter((n) => n !== p.name)
                                : [...prev, p.name]
                            )
                          }
                        >
                          <Text
                            style={[
                              styles.playerChipTxt,
                              checked && { color: '#FFF' },
                              locked && { color: '#94A3B8' },
                            ]}
                          >
                            {locked ? '🔒 ' : checked ? '✓ ' : '+ '}
                            {formatPlayerDbLabel(p)}
                            {assignedTeam ? ` · ${assignedTeam}` : p.teamName ? ` · ${p.teamName}` : ''}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </ScrollView>

              <View style={styles.footerRow}>
                <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
                  <Text style={styles.cancelTxt}>취소</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primaryBtn, selectedPlayers.length < 4 && { backgroundColor: '#94A3B8' }]}
                  onPress={() => {
                    if (selectedPlayers.length < 4) {
                      notify('인원 확인', '자동 팀편성은 최소 4명 이상(2팀 이상) 선택해야 합니다.');
                      return;
                    }
                    setTeamCountInput(String(Math.max(2, Math.floor(selectedPlayers.length / 3))));
                    setStep(2);
                  }}
                >
                  <Text style={styles.primaryTxt}>다음: 팀 편성 옵션 ({selectedPlayers.length}명) →</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ==================== STEP 2: 팀 구성 · 균등 옵션 ==================== */}
          {step === 2 && (
            <ScrollView style={{ maxHeight: 440 }} keyboardShouldPersistTaps="handled">
              <Text style={styles.label}>1. 팀당 인원 / 팀 개수 설정</Text>
              <View style={styles.segRow}>
                <TouchableOpacity
                  style={[styles.segBtn, splitMode === 'byTeamSize' && styles.segBtnOn]}
                  onPress={() => setSplitMode('byTeamSize')}
                >
                  <Text style={[styles.segTxt, splitMode === 'byTeamSize' && styles.segTxtOn]}>
                    팀당 인원 기준 (2인/3인/4인)
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segBtn, splitMode === 'byTeamCount' && styles.segBtnOn]}
                  onPress={() => setSplitMode('byTeamCount')}
                >
                  <Text style={[styles.segTxt, splitMode === 'byTeamCount' && styles.segTxtOn]}>
                    팀 개수 직접 지정
                  </Text>
                </TouchableOpacity>
              </View>

              {splitMode === 'byTeamSize' ? (
                <View style={styles.boxSection}>
                  <View style={styles.chipWrap}>
                    {[
                      { v: '2', l: '2인 1팀' },
                      { v: '3', l: '3인 1팀' },
                      { v: '4', l: '4인 1팀' },
                    ].map((opt) => (
                      <TouchableOpacity
                        key={opt.v}
                        style={[styles.presetBtn, teamSizeInput === opt.v && styles.presetBtnOn]}
                        onPress={() => setTeamSizeInput(opt.v)}
                      >
                        <Text style={[styles.presetTxt, teamSizeInput === opt.v && styles.presetTxtOn]}>
                          {opt.l}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {hasRemainder && (
                    <View style={{ marginTop: 10 }}>
                      <Text style={styles.subLabel}>
                        나머지 인원 처리 ({selectedPlayers.length}명 ÷ {teamSizeInput}명)
                      </Text>
                      <View style={[styles.segRow, { marginTop: 6 }]}>
                        <TouchableOpacity
                          style={[styles.segBtn, remainderMode === 'expand' && styles.segBtnOn]}
                          onPress={() => setRemainderMode('expand')}
                        >
                          <Text style={[styles.segTxt, remainderMode === 'expand' && styles.segTxtOn]}>
                            기존 팀 +1명 편성 (전원 참여)
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.segBtn, remainderMode === 'exclude' && styles.segBtnOn]}
                          onPress={() => setRemainderMode('exclude')}
                        >
                          <Text style={[styles.segTxt, remainderMode === 'exclude' && styles.segTxtOn]}>
                            남은 인원 예비 제외
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              ) : (
                <View style={styles.boxSection}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.subLabel}>생성할 팀 개수</Text>
                    <TextInput
                      style={styles.numInput}
                      keyboardType="numeric"
                      maxLength={2}
                      value={teamCountInput}
                      onChangeText={(v) => setTeamCountInput(v.replace(/[^0-9]/g, ''))}
                    />
                  </View>
                  <View style={styles.chipWrap}>
                    {['2', '3', '4', '6', '8', '10', '12'].map((v) => (
                      <TouchableOpacity
                        key={v}
                        style={[styles.presetBtn, teamCountInput === v && styles.presetBtnOn]}
                        onPress={() => setTeamCountInput(v)}
                      >
                        <Text style={[styles.presetTxt, teamCountInput === v && styles.presetTxtOn]}>
                          {v}팀
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              <View style={[styles.planBox, plan.valid ? styles.planOk : styles.planErr]}>
                <Text style={[styles.planTxt, plan.valid ? styles.planOkTxt : styles.planErrTxt]}>
                  {plan.valid ? `✅ ${plan.summary}` : `⚠️ ${plan.error}`}
                </Text>
              </View>

              <Text style={styles.label}>2. 실력(부수 합산) 균등화 옵션</Text>
              <TouchableOpacity
                style={[styles.optCard, balanceSkill && styles.optCardBlue]}
                onPress={() => setBalanceSkill((v) => !v)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.optTitle}>⚖️ 부수 합산 균등 배정 (스네이크 + 2-opt 최적화)</Text>
                  <Text style={styles.optDesc}>
                    모든 팀의 부수 합산 편차가 최소화되도록 상·중·하위 선수를 자동 조합합니다.
                  </Text>
                </View>
                <Text style={[styles.optState, balanceSkill && { color: '#1D4ED8' }]}>
                  {balanceSkill ? 'ON' : 'OFF'}
                </Text>
              </TouchableOpacity>

              {balanceSkill && (
                <TouchableOpacity
                  style={[styles.optCard, useDetailRating && styles.optCardAmber]}
                  onPress={() => setUseDetailRating((v) => !v)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.optTitle, { color: '#B45309' }]}>
                      🔒 세부 부수 &amp; &apos;+&apos; 최상위(.0) 우선 반영
                    </Text>
                    <Text style={styles.optDesc}>
                      5+는 5.0(최상위), 일반 5부는 5.5로 계산해 정밀하게 전력을 맞춥니다.
                    </Text>
                  </View>
                  <Text style={[styles.optState, useDetailRating && { color: '#B45309' }]}>
                    {useDetailRating ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>
              )}

              <Text style={styles.label}>3. 동호회 · 성별 조합 방식 (복수 선택 가능)</Text>
              <View style={styles.segRow}>
                {[
                  {
                    id: 'mixBySkill',
                    l: '실력 균등 혼합',
                    active: mixBySkill,
                    toggle: () => setMixBySkill((v) => !v),
                  },
                  {
                    id: 'groupSameClub',
                    l: '같은 동호회 묶기',
                    active: groupSameClub,
                    toggle: () => setGroupSameClub((v) => !v),
                  },
                  {
                    id: 'balanceFemale',
                    l: '여성 균등 분산',
                    active: balanceFemale,
                    toggle: () => setBalanceFemale((v) => !v),
                  },
                ].map((opt) => (
                  <TouchableOpacity
                    key={opt.id}
                    style={[styles.segBtn, opt.active && styles.segBtnOn]}
                    onPress={opt.toggle}
                  >
                    <Text style={[styles.segTxt, opt.active && styles.segTxtOn]}>
                      {opt.active ? `✓ ${opt.l}` : opt.l}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.comboHint}>
                {(() => {
                  const chosen = [
                    mixBySkill ? '실력 균등 혼합' : '',
                    groupSameClub ? '같은 동호회 묶기' : '',
                    balanceFemale ? '여성 균등 분산' : '',
                  ].filter(Boolean);
                  return chosen.length > 0
                    ? `적용 조합: ${chosen.join(' + ')}`
                    : '선택된 조합 없음 (기본 배정 적용)';
                })()}
              </Text>

              <Text style={styles.label}>4. 자동 팀명 형식</Text>
              <TouchableOpacity
                style={[styles.optCard, autoNameSameClub && styles.optCardBlue]}
                onPress={() => setAutoNameSameClub((v) => !v)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.optTitle}>🏢 같은 동호회 팀은 &apos;동호회이름 A·B·C팀&apos; 자동 부여</Text>
                  <Text style={styles.optDesc}>
                    팀원 전원이 같은 동호회 소속이면 동호회명+A팀, B팀, C팀으로 자동 명명합니다. (혼합 팀은 아래 형식 적용)
                  </Text>
                </View>
                <Text style={[styles.optState, autoNameSameClub && { color: '#1D4ED8' }]}>
                  {autoNameSameClub ? 'ON' : 'OFF'}
                </Text>
              </TouchableOpacity>
              <View style={styles.segRow}>
                {[
                  { id: 'number', l: '단체1팀, 단체2팀' },
                  { id: 'alpha', l: 'A팀, B팀' },
                  { id: 'custom', l: '직접 접두사' },
                ].map((opt) => (
                  <TouchableOpacity
                    key={opt.id}
                    style={[styles.segBtn, namingStyle === opt.id && styles.segBtnOn]}
                    onPress={() => setNamingStyle(opt.id)}
                  >
                    <Text style={[styles.segTxt, namingStyle === opt.id && styles.segTxtOn]}>
                      {opt.l}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {namingStyle === 'custom' && (
                <TextInput
                  style={styles.input}
                  placeholder="접두사 입력 (예: 한빛 → 한빛1팀, 한빛2팀)"
                  value={customPrefix}
                  onChangeText={setCustomPrefix}
                />
              )}

              <View style={styles.footerRow}>
                <TouchableOpacity style={styles.cancelBtn} onPress={() => setStep(1)}>
                  <Text style={styles.cancelTxt}>← 이전</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primaryBtn, !plan.valid && { backgroundColor: '#94A3B8' }]}
                  onPress={handleGeneratePreview}
                >
                  <Text style={styles.primaryTxt}>🎲 자동 팀편성 미리보기 →</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          )}

          {/* ==================== STEP 3: 미리보기 · 맞교환 · 일괄 생성 ==================== */}
          {step === 3 && (
            <View style={{ flex: 1 }}>
              <View style={styles.previewTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.optTitle}>
                    총 {previewTeams.length}팀 · {previewSummaryStats?.totalPlayers || 0}명 편성됨
                  </Text>
                  {previewSummaryStats && (
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#15803D', marginTop: 2 }}>
                      부수 합산: {previewSummaryStats.minGrade}부 ~ {previewSummaryStats.maxGrade}부
                      (편차 {previewSummaryStats.diffGrade}부 · 세부합 {previewSummaryStats.minSkill}~{previewSummaryStats.maxSkill})
                    </Text>
                  )}
                </View>
                <TouchableOpacity style={styles.redrawBtn} onPress={handleGeneratePreview}>
                  <Text style={styles.redrawTxt}>🎲 다시 추첨</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.swapHint}>
                {swapOrigin
                  ? '🔄 맞교환할 다른 팀의 선수를 터치하세요. (같은 선수 재터치 시 취소)'
                  : '※ 다른 팀 선수 2명을 연달아 터치하면 즉시 멤버를 맞교환하고 합산 부수가 재계산됩니다.'}
              </Text>

              <ScrollView style={{ maxHeight: 330 }}>
                {previewTeams.map((team, tIdx) => (
                  <View key={team.tempId} style={styles.previewTeamCard}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.previewTeamTitle}>
                        🤝 {team.teamName} ({team.members.length}명)
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 5, flexWrap: 'wrap' }}>
                        {(team.femaleCount || 0) > 0 && (
                          <Text style={styles.femaleBadge}>여 {team.femaleCount}명</Text>
                        )}
                        <Text style={styles.sumBadge}>합 {team.gradeSum}부</Text>
                        <Text style={styles.skillBadge}>세부합 {team.skillSum}</Text>
                      </View>
                    </View>
                    <View style={[styles.chipWrap, { marginTop: 6 }]}>
                      {team.members.map((m) => {
                        const picked =
                          swapOrigin && swapOrigin.teamIdx === tIdx && swapOrigin.memberName === m.name;
                        return (
                          <TouchableOpacity
                            key={`${team.tempId}-${m.name}`}
                            style={[styles.memberChip, picked && styles.memberChipOn]}
                            onPress={() => handleTapMemberSwap(tIdx, m.name)}
                          >
                            <Text style={[styles.memberChipTxt, picked && { color: '#C2410C' }]}>
                              {picked ? '🔄 ' : ''}
                              {formatShortPlayerName(m.realName, m.resolvedGrade, m.gradePlus ? '+' : '')}
                              {m.resolvedGender === 'female' ? '(여)' : ''}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                ))}
              </ScrollView>

              <View style={styles.footerRow}>
                <TouchableOpacity disabled={saving} style={styles.cancelBtn} onPress={() => setStep(2)}>
                  <Text style={styles.cancelTxt}>← 옵션 수정</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={saving}
                  style={[styles.primaryBtn, { backgroundColor: '#16A34A' }, saving && { opacity: 0.65 }]}
                  onPress={handleCommitTeams}
                >
                  <Text style={styles.primaryTxt}>
                    {saving ? '팀 생성 중...' : `✅ ${previewTeams.length}개 팀 일괄 생성`}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.58)', justifyContent: 'center', padding: 14 },
  card: { backgroundColor: '#FFF', borderRadius: 16, padding: 16, width: '100%', maxWidth: 660, maxHeight: '92%', alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: '#E2E8F0', paddingBottom: 10, marginBottom: 10 },
  title: { fontSize: 17, fontWeight: '800', color: '#0F766E' },
  subtitle: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  stepRow: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  stepPill: { flex: 1, paddingVertical: 7, paddingHorizontal: 6, borderRadius: 8, backgroundColor: '#F1F5F9', alignItems: 'center' },
  stepPillOn: { backgroundColor: '#0D9488' },
  stepPillDone: { backgroundColor: '#CCFBF1', borderWidth: 1, borderColor: '#5EEAD4' },
  stepTxt: { fontSize: 11, fontWeight: '700', color: '#64748B' },
  stepTxtOn: { color: '#FFF' },
  stepTxtDone: { color: '#0F766E' },
  input: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8, fontSize: 13.5, backgroundColor: '#FFF' },
  filterToggle: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', borderRadius: 8, paddingHorizontal: 10, justifyContent: 'center' },
  filterToggleAll: { backgroundColor: '#475569', borderColor: '#475569' },
  filterToggleTxt: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },
  filterBox: { marginBottom: 7, padding: 8, backgroundColor: '#F8FAFC', borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0' },
  filterLabel: { fontSize: 11.5, fontWeight: '700', color: '#475569', marginBottom: 5 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  miniChip: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 14, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFF' },
  miniChipBlue: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  miniChipPurple: { backgroundColor: '#7C3AED', borderColor: '#7C3AED' },
  miniTxt: { fontSize: 11, fontWeight: '600', color: '#334155' },
  miniTxtOn: { color: '#FFF', fontWeight: '700' },
  bulkBar: { marginBottom: 8, padding: 8, backgroundColor: '#EFF6FF', borderRadius: 8, borderWidth: 1, borderColor: '#BFDBFE' },
  selectAllBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#2563EB' },
  selectAllBtnOn: { backgroundColor: '#2563EB' },
  selectAllTxt: { fontSize: 11.5, fontWeight: '700', color: '#1D4ED8' },
  clearBtn: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#FCA5A5' },
  clearTxt: { fontSize: 11, fontWeight: '700', color: '#DC2626' },
  gMini: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#CBD5E1' },
  gMiniOn: { backgroundColor: '#334155', borderColor: '#334155' },
  gMiniTxt: { fontSize: 11, fontWeight: '700', color: '#475569' },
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
  comboHint: { fontSize: 11, color: '#0F766E', fontWeight: '600', marginBottom: 6, marginTop: -2 },
  femaleBadge: { backgroundColor: '#FCE7F3', color: '#BE185D', fontSize: 11, fontWeight: '800', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  emptyTxt: { textAlign: 'center', color: '#64748B', fontSize: 13, paddingVertical: 20 },
  playerChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F1F5F9' },
  playerChipOn: { backgroundColor: '#0D9488', borderColor: '#0D9488' },
  playerChipLocked: { backgroundColor: '#F8FAFC', borderColor: '#E2E8F0', opacity: 0.65 },
  playerChipTxt: { fontSize: 12, fontWeight: '600', color: '#1E293B' },
  label: { fontSize: 13, fontWeight: '700', color: '#1E293B', marginTop: 8, marginBottom: 6 },
  subLabel: { fontSize: 12, fontWeight: '600', color: '#334155' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  segRow: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  segBtn: { flex: 1, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC', alignItems: 'center' },
  segBtnOn: { backgroundColor: '#CCFBF1', borderColor: '#0D9488' },
  segTxt: { fontSize: 11.5, fontWeight: '600', color: '#475569' },
  segTxtOn: { color: '#0F766E', fontWeight: '800' },
  boxSection: { backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 8 },
  numInput: { width: 58, borderWidth: 1, borderColor: '#5EEAD4', borderRadius: 8, textAlign: 'center', paddingVertical: 5, fontSize: 14, fontWeight: '800', backgroundColor: '#FFF', color: '#0F766E' },
  presetBtn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFF' },
  presetBtnOn: { backgroundColor: '#0D9488', borderColor: '#0D9488' },
  presetTxt: { fontSize: 12, fontWeight: '700', color: '#334155' },
  presetTxtOn: { color: '#FFF' },
  planBox: { padding: 10, borderRadius: 8, borderWidth: 1, marginVertical: 6, alignItems: 'center' },
  planOk: { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' },
  planErr: { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
  planTxt: { fontSize: 12.5, fontWeight: '700' },
  planOkTxt: { color: '#15803D' },
  planErrTxt: { color: '#DC2626' },
  optCard: { flexDirection: 'row', alignItems: 'center', padding: 10, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFF', marginBottom: 8, gap: 8 },
  optCardBlue: { borderColor: '#93C5FD', backgroundColor: '#EFF6FF' },
  optCardAmber: { borderColor: '#FCD34D', backgroundColor: '#FFFBEB' },
  optTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  optDesc: { fontSize: 11, color: '#64748B', marginTop: 2 },
  optState: { fontSize: 12.5, fontWeight: '800', color: '#94A3B8' },
  previewTop: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, padding: 10, marginBottom: 6, gap: 8 },
  redrawBtn: { backgroundColor: '#0D9488', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  redrawTxt: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  swapHint: { fontSize: 11, color: '#64748B', marginBottom: 8 },
  previewTeamCard: { backgroundColor: '#FFF', borderRadius: 10, borderWidth: 1, borderColor: '#99F6E4', padding: 10, marginBottom: 8 },
  previewTeamTitle: { fontSize: 14, fontWeight: '800', color: '#0F766E' },
  sumBadge: { backgroundColor: '#EFF6FF', color: '#1D4ED8', fontSize: 11, fontWeight: '800', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  skillBadge: { backgroundColor: '#FFFBEB', color: '#B45309', fontSize: 11, fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  memberChip: { backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 14, paddingHorizontal: 9, paddingVertical: 5 },
  memberChipOn: { backgroundColor: '#FFF7ED', borderColor: '#FB923C', borderWidth: 2 },
  memberChipTxt: { fontSize: 12, fontWeight: '700', color: '#1E293B' },
  footerRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  cancelBtn: { flex: 1, backgroundColor: '#E2E8F0', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  cancelTxt: { fontSize: 14, fontWeight: '700', color: '#334155' },
  primaryBtn: { flex: 2, backgroundColor: '#0D9488', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  primaryTxt: { fontSize: 14, fontWeight: '700', color: '#FFF' },
  filterHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  filterToggleMiniBtn: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD' },
  filterToggleMiniTxt: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },
  activeFilterBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: '#2563EB' },
  activeFilterBadgeTxt: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
});
