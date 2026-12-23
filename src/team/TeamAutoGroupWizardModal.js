// src/team/TeamAutoGroupWizardModal.js
// v10-3: 선수·팀 매칭 화면 전용 개인전·단체전 공용 3단계 자동 조 편성 마법사
// - 개인전: 운영자 세부 부수(detailRating) 최우선 -> 기본 부수 스네이크 + 동일 동호회 분산
// - 단체전: 팀 부수 합산(gradeSum) 기준 스네이크 + 동일 소속 동호회(A팀/B팀 등) 분산
// - 미리보기에서 조별 평균 부수·같은 동호회 중복 확인, 다시 추첨, 원터치 맞교환 지원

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
import { formatShortPlayerName, formatTeamWithMembers, getGradeLabel } from './teamDivisionUtils';
import {
  DEFAULT_CLUB_KEY,
  normalizeName,
  normalizePlayerRecord,
  getEffectiveSkillRating,
  shuffleArray,
} from '../../appUtils';

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

// 조 분할 계획 계산 (단체전은 조당 최소 2팀, 개인전은 조당 최소 2명 허용)
const computeSplitPlan = (total, splitMode, rawVal, remainderMode, isTeam) => {
  const unit = isTeam ? '팀' : '명';
  if (total < 2) {
    return { valid: false, error: `자동 편성은 최소 2${unit} 이상 필요합니다.`, groupCount: 0, sizes: [], summary: '' };
  }
  const val = parseInt(String(rawVal || '').replace(/[^0-9]/g, ''), 10);
  let groupCount = 1;

  if (splitMode === 'byGroupCount') {
    if (!val || val < 1) {
      return { valid: false, error: '조 개수는 1 이상 입력해 주세요.', groupCount: 0, sizes: [], summary: '' };
    }
    if (val > total) {
      return { valid: false, error: `조 개수(${val})가 참가 수(${total}${unit})보다 많습니다.`, groupCount: 0, sizes: [], summary: '' };
    }
    groupCount = val;
  } else {
    if (!val || val < 2 || val > 20) {
      return { valid: false, error: `조당 인원/팀 수는 2~20${unit} 사이로 입력해 주세요.`, groupCount: 0, sizes: [], summary: '' };
    }
    if (total <= val) {
      groupCount = 1;
    } else {
      const rem = total % val;
      if (rem === 0) groupCount = total / val;
      else if (remainderMode === 'newGroup') groupCount = Math.ceil(total / val);
      else groupCount = Math.max(1, Math.floor(total / val));
    }
  }

  const base = Math.floor(total / groupCount);
  const rem = total % groupCount;
  const sizes = Array.from({ length: groupCount }, (_, i) => base + (i < rem ? 1 : 0));
  const minSz = Math.min(...sizes);
  const maxSz = Math.max(...sizes);

  if (minSz < 2 && groupCount > 1) {
    return {
      valid: false,
      error: `1${unit}만 배정되는 조가 생깁니다. 조 개수를 최대 ${Math.floor(total / 2)}개 이하로 줄여 주세요.`,
      groupCount,
      sizes,
      summary: '',
    };
  }
  if (maxSz > 20) {
    return {
      valid: false,
      error: `조당 최대 20${unit} 이하로 조 개수를 늘려 주세요.`,
      groupCount,
      sizes,
      summary: '',
    };
  }

  const counts = {};
  sizes.forEach((s) => {
    counts[s] = (counts[s] || 0) + 1;
  });
  const detail = Object.entries(counts)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([sz, cnt]) => `${sz}${unit} × ${cnt}조`)
    .join(', ');

  return {
    valid: true,
    error: '',
    groupCount,
    sizes,
    summary: `총 ${groupCount}개 조 편성 (${detail})`,
  };
};

// 실력 점수 산출 (낮을수록 상위 실력)
const getEntrySkillScore = (entry, isTeam, playerLookup, useDetailRating) => {
  if (isTeam) {
    if (entry.gradeSum !== undefined && entry.gradeSum !== null && !Number.isNaN(Number(entry.gradeSum))) {
      return Number(entry.gradeSum);
    }
    const members = entry.members || [];
    if (members.length > 0) {
      const sum = members
        .map((m) => Number(m.grade ?? 6))
        .sort((a, b) => a - b)
        .slice(0, 3)
        .reduce((acc, v) => acc + v, 0);
      return sum;
    }
    return 99;
  }
  const dbRec =
    playerLookup[normalizeName(entry.name)] ||
    playerLookup[normalizeName(entry.realName)];
  if (dbRec) {
    return getEffectiveSkillRating(dbRec, useDetailRating);
  }
  if (entry.grade !== undefined && entry.grade !== null && !Number.isNaN(Number(entry.grade))) {
    return Number(entry.grade) + 0.5;
  }
  return getEffectiveSkillRating(entry.name || '', false);
};

// 소속 동호회 키 추출 (기본동호회/미입력은 빈 문자열 -> 분산 제약 제외)
const getEntryClubKey = (entry, isTeam, playerLookup) => {
  const direct = String(entry.clubName || entry.club || '').trim();
  if (direct && direct !== DEFAULT_CLUB_KEY && direct !== '기본클럽' && direct !== '기본동호회') return direct;
  if (!isTeam) {
    const dbRec =
      playerLookup[normalizeName(entry.name)] ||
      playerLookup[normalizeName(entry.realName)];
    const dbClub = String(dbRec?.club || '').trim();
    if (dbClub && dbClub !== DEFAULT_CLUB_KEY && dbClub !== '기본클럽' && dbClub !== '기본동호회') return dbClub;
  }
  return '';
};

const calcGroupConflictPairs = (entries, isTeam, playerLookup) => {
  const counts = {};
  entries.forEach((e) => {
    const c = getEntryClubKey(e, isTeam, playerLookup);
    if (!c) return;
    counts[c] = (counts[c] || 0) + 1;
  });
  let pairs = 0;
  const conflicts = [];
  Object.entries(counts).forEach(([club, count]) => {
    if (count > 1) {
      pairs += (count * (count - 1)) / 2;
      conflicts.push({ club, count });
    }
  });
  return { pairs, conflicts };
};

// 개인전 여성 여부(0/1) 및 단체전 팀 내 여성 선수 수 계산
const getEntryFemaleCount = (entry, isTeam, playerLookup) => {
  if (!entry) return 0;
  if (isTeam) {
    const members = Array.isArray(entry.members) ? entry.members : [];
    let cnt = 0;
    members.forEach((m) => {
      if (m?.gender === 'female') {
        cnt += 1;
        return;
      }
      const rec =
        playerLookup[normalizeName(m?.name)] ||
        playerLookup[normalizeName(m?.realName)];
      if (rec?.gender === 'female') cnt += 1;
    });
    return cnt;
  }
  if (entry.gender === 'female') return 1;
  const dbRec =
    playerLookup[normalizeName(entry.name)] ||
    playerLookup[normalizeName(entry.realName)];
  return dbRec?.gender === 'female' ? 1 : 0;
};

// 스네이크 균등 + 동급 랜덤 + 동일 동호회 분산 + 여성 균등 분산 자동 조 편성 알고리즘
const runWizardAlgorithm = ({
  selectedEntries,
  sizes,
  isTeam,
  playerLookup,
  balanceSkill,
  useDetailRating,
  avoidSameClub,
  balanceFemale = false,
  namingStyle,
}) => {
  const k = sizes.length;
  const enriched = selectedEntries.map((e) => ({
    ...e,
    _skill: getEntrySkillScore(e, isTeam, playerLookup, useDetailRating),
    _club: getEntryClubKey(e, isTeam, playerLookup),
    _femaleCount: getEntryFemaleCount(e, isTeam, playerLookup),
  }));

  const sortBucketed = (arr) => {
    if (!balanceSkill) return shuffleArray(arr);
    const buckets = {};
    arr.forEach((item) => {
      const key = item._skill.toFixed(2);
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push(item);
    });
    const out = [];
    Object.keys(buckets)
      .sort((a, b) => parseFloat(a) - parseFloat(b))
      .forEach((key) => {
        out.push(...shuffleArray(buckets[key]));
      });
    return out;
  };

  let ordered;
  if (balanceFemale) {
    if (isTeam) {
      const withFemales = enriched.filter((e) => e._femaleCount > 0);
      const withoutFemales = enriched.filter((e) => e._femaleCount === 0);
      const byFCount = {};
      withFemales.forEach((item) => {
        const fk = String(item._femaleCount);
        if (!byFCount[fk]) byFCount[fk] = [];
        byFCount[fk].push(item);
      });
      const orderedFemaleTeams = [];
      Object.keys(byFCount)
        .map(Number)
        .sort((a, b) => b - a)
        .forEach((fk) => {
          orderedFemaleTeams.push(...sortBucketed(byFCount[String(fk)]));
        });
      ordered = [...orderedFemaleTeams, ...sortBucketed(withoutFemales)];
    } else {
      const females = enriched.filter((e) => e._femaleCount > 0);
      const males = enriched.filter((e) => e._femaleCount === 0);
      ordered = [...sortBucketed(females), ...sortBucketed(males)];
    }
  } else {
    ordered = sortBucketed(enriched);
  }

  // 스네이크(지그재그) 배정
  const groups = Array.from({ length: k }, () => []);
  let idx = 0;
  let pot = 0;
  while (idx < ordered.length) {
    const active = [];
    for (let g = 0; g < k; g += 1) {
      if (groups[g].length < sizes[g]) active.push(g);
    }
    if (active.length === 0) break;
    if (pot % 2 === 1) active.reverse();
    for (let a = 0; a < active.length && idx < ordered.length; a += 1) {
      groups[active[a]].push(ordered[idx]);
      idx += 1;
    }
    pot += 1;
  }

  // 동일 동호회 분산 최적화 (실력 편차 허용 범위 내 · 여성 균등 분산 ON 시 여성 수 보존)
  if (avoidSameClub && k > 1) {
    const maxAllowedDiff = balanceSkill ? (isTeam ? 4.0 : 1.5) : 99999;
    for (let iter = 0; iter < 250; iter += 1) {
      const confs = groups.map((g) => calcGroupConflictPairs(g, isTeam, playerLookup).pairs);
      const totalConf = confs.reduce((a, b) => a + b, 0);
      if (totalConf === 0) break;

      let bestSwap = null;
      let bestGain = 0;
      let bestDiff = Infinity;

      for (let g1 = 0; g1 < k; g1 += 1) {
        for (let g2 = g1 + 1; g2 < k; g2 += 1) {
          if (confs[g1] === 0 && confs[g2] === 0) continue;
          const before = confs[g1] + confs[g2];
          for (let i1 = 0; i1 < groups[g1].length; i1 += 1) {
            const p1 = groups[g1][i1];
            for (let i2 = 0; i2 < groups[g2].length; i2 += 1) {
              const p2 = groups[g2][i2];
              if (p1._club === p2._club) continue;
              if (balanceFemale && p1._femaleCount !== p2._femaleCount) continue;
              const diff = Math.abs(p1._skill - p2._skill);
              if (diff > maxAllowedDiff) continue;

              groups[g1][i1] = p2;
              groups[g2][i2] = p1;
              const after =
                calcGroupConflictPairs(groups[g1], isTeam, playerLookup).pairs +
                calcGroupConflictPairs(groups[g2], isTeam, playerLookup).pairs;
              groups[g1][i1] = p1;
              groups[g2][i2] = p2;

              const gain = before - after;
              if (gain > 0 && (gain > bestGain || (gain === bestGain && diff < bestDiff))) {
                bestGain = gain;
                bestDiff = diff;
                bestSwap = { g1, i1, g2, i2 };
              }
            }
          }
        }
      }
      if (!bestSwap) break;
      const { g1, i1, g2, i2 } = bestSwap;
      const tmp = groups[g1][i1];
      groups[g1][i1] = groups[g2][i2];
      groups[g2][i2] = tmp;
    }
  }

  const labelFor = (index) => {
    if (k === 1) return '풀리그';
    if (namingStyle === 'alpha') {
      let n = index + 1;
      let alpha = '';
      while (n > 0) {
        const rem = (n - 1) % 26;
        alpha = String.fromCharCode(65 + rem) + alpha;
        n = Math.floor((n - 1) / 26);
      }
      return `${alpha}조`;
    }
    return `${index + 1}조`;
  };

  return groups.map((g, gIdx) => {
    const cleaned = g
      .sort((a, b) => a._skill - b._skill)
      .map(({ _skill, _club, _femaleCount, ...rest }) => rest);
    return {
      groupId: `G${gIdx + 1}`,
      groupName: labelFor(gIdx),
      entries: cleaned,
    };
  });
};

export default function TeamAutoGroupWizardModal({
  visible,
  structure,
  poolEntries = [],
  playerDB = [],
  onApplyGroups,
  onClose,
}) {
  const isTeam = structure?.eventType === 'team';
  const unit = isTeam ? '팀' : '명';

  const [step, setStep] = useState(1);
  const [selectedIds, setSelectedIds] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');

  const [splitMode, setSplitMode] = useState('byGroupCount'); // 'byGroupCount' | 'byGroupSize'
  const [groupCountInput, setGroupCountInput] = useState('2');
  const [groupSizeInput, setGroupSizeInput] = useState('3');
  const [remainderMode, setRemainderMode] = useState('expand'); // 'expand' | 'newGroup'
  const [balanceSkill, setBalanceSkill] = useState(true);
  const [useDetailRating, setUseDetailRating] = useState(true);
  const [avoidSameClub, setAvoidSameClub] = useState(true);
  const [balanceFemale, setBalanceFemale] = useState(false);
  const [namingStyle, setNamingStyle] = useState('number'); // 'number' | 'alpha'

  const [previewGroups, setPreviewGroups] = useState([]);
  const [swapOrigin, setSwapOrigin] = useState(null);

  const playerLookup = useMemo(() => {
    const map = {};
    (playerDB || []).map(normalizePlayerRecord).forEach((p) => {
      if (p.name) map[normalizeName(p.name)] = p;
      if (p.realName) map[normalizeName(p.realName)] = p;
    });
    return map;
  }, [playerDB]);

  useEffect(() => {
    if (!visible) return;
    setStep(1);
    setSearchQuery('');
    setSwapOrigin(null);
    setPreviewGroups([]);
    const allIds = (poolEntries || []).map((e) => e.id);
    setSelectedIds(allIds);

    const defGroups =
      structure?.stageMode === 'full_league'
        ? 1
        : Math.max(1, Math.min(structure?.groupCount || 2, Math.max(1, Math.floor(allIds.length / 2))));
    setGroupCountInput(String(defGroups));
    setGroupSizeInput(isTeam ? '3' : '4');
    setSplitMode(structure?.stageMode === 'full_league' ? 'byGroupCount' : 'byGroupSize');
  }, [visible, poolEntries, structure, isTeam]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedEntries = useMemo(
    () => (poolEntries || []).filter((e) => selectedSet.has(e.id)),
    [poolEntries, selectedSet]
  );

  const filteredPool = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return poolEntries || [];
    return (poolEntries || []).filter((e) => {
      const label = isTeam
        ? `${e.teamName || ''} ${e.clubName || ''} ${(e.members || []).map((m) => m.name).join(' ')}`
        : `${e.realName || e.name || ''} ${e.clubName || ''}`;
      return label.toLowerCase().includes(q);
    });
  }, [poolEntries, searchQuery, isTeam]);

  const splitPlan = useMemo(
    () =>
      computeSplitPlan(
        selectedEntries.length,
        splitMode,
        splitMode === 'byGroupCount' ? groupCountInput : groupSizeInput,
        remainderMode,
        isTeam
      ),
    [selectedEntries.length, splitMode, groupCountInput, groupSizeInput, remainderMode, isTeam]
  );

  const hasRemainder = useMemo(() => {
    if (splitMode !== 'byGroupSize') return false;
    const sz = parseInt(groupSizeInput, 10);
    return sz >= 2 && selectedEntries.length > sz && selectedEntries.length % sz !== 0;
  }, [splitMode, groupSizeInput, selectedEntries.length]);

  const handleGeneratePreview = () => {
    if (!splitPlan.valid) {
      notify('편성 설정 확인', splitPlan.error);
      return;
    }
    const generated = runWizardAlgorithm({
      selectedEntries,
      sizes: splitPlan.sizes,
      isTeam,
      playerLookup,
      balanceSkill,
      useDetailRating,
      avoidSameClub,
      balanceFemale,
      namingStyle,
    });
    setPreviewGroups(generated);
    setSwapOrigin(null);
    setStep(3);
  };

  const handleTapPreviewItem = (gIdx, entryId) => {
    if (!swapOrigin) {
      setSwapOrigin({ gIdx, entryId });
      return;
    }
    if (swapOrigin.gIdx === gIdx && swapOrigin.entryId === entryId) {
      setSwapOrigin(null);
      return;
    }
    if (swapOrigin.gIdx === gIdx) {
      setSwapOrigin({ gIdx, entryId });
      return;
    }

    const fromEntry = previewGroups[swapOrigin.gIdx]?.entries.find((e) => e.id === swapOrigin.entryId);
    const toEntry = previewGroups[gIdx]?.entries.find((e) => e.id === entryId);
    if (!fromEntry || !toEntry) return;

    setPreviewGroups((prev) =>
      prev.map((g, idx) => {
        if (idx === swapOrigin.gIdx) {
          return { ...g, entries: g.entries.map((e) => (e.id === swapOrigin.entryId ? toEntry : e)) };
        }
        if (idx === gIdx) {
          return { ...g, entries: g.entries.map((e) => (e.id === entryId ? fromEntry : e)) };
        }
        return g;
      })
    );
    setSwapOrigin(null);
  };

  const previewStats = useMemo(
    () =>
      previewGroups.map((g) => {
        const scores = (g.entries || [])
          .map((e) => getEntrySkillScore(e, isTeam, playerLookup, useDetailRating))
          .filter((v) => v < 900);
        const avg = scores.length > 0 ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2) : null;
        const { pairs, conflicts } = calcGroupConflictPairs(g.entries || [], isTeam, playerLookup);
        const femaleCount = (g.entries || []).reduce(
          (acc, e) => acc + getEntryFemaleCount(e, isTeam, playerLookup),
          0
        );
        return { avg, pairs, conflicts, femaleCount };
      }),
    [previewGroups, isTeam, playerLookup, useDetailRating]
  );

  const totalConflicts = useMemo(
    () => previewStats.reduce((acc, s) => acc + s.pairs, 0),
    [previewStats]
  );

  const renderEntryChipLabel = (e) => {
    if (isTeam) {
      return formatTeamWithMembers(e);
    }
    const shortN = formatShortPlayerName(e.realName || e.name, e.grade);
    const club = getEntryClubKey(e, false, playerLookup);
    return club ? `${shortN} [${club}]` : shortN;
  };

  if (!visible) return null;

  return (
    <Modal visible={true} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          {/* 헤더 */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>🪄 자동 조 편성 마법사 ({isTeam ? '단체전' : '개인전'})</Text>
              <Text style={styles.subtitle}>
                {structure?.name} · {isTeam ? '팀 부수 합산 균등 + 동호회 분산' : '세부 부수 균등 + 동호회 분산'}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={{ padding: 6 }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: '#64748B' }}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* 3단계 인디케이터 */}
          <View style={styles.stepRow}>
            {[
              { n: 1, l: `1. 대상 선택 (${selectedEntries.length}${unit})` },
              { n: 2, l: '2. 분할 · 옵션' },
              { n: 3, l: '3. 미리보기 · 반영' },
            ].map((s) => {
              const active = step === s.n;
              const done = step > s.n;
              return (
                <TouchableOpacity
                  key={s.n}
                  disabled={s.n === 3 && previewGroups.length === 0}
                  onPress={() => {
                    if (s.n < 3 || previewGroups.length > 0) setStep(s.n);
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

          {/* ================= STEP 1: 편성 대상 선택 ================= */}
          {step === 1 && (
            <View style={{ flex: 1 }}>
              <View style={styles.rowBetween}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity
                    style={styles.quickBtn}
                    onPress={() => setSelectedIds((poolEntries || []).map((e) => e.id))}
                  >
                    <Text style={styles.quickBtnTxt}>전체 선택 ({poolEntries.length}{unit})</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.quickBtnGray} onPress={() => setSelectedIds([])}>
                    <Text style={styles.quickBtnGrayTxt}>전체 해제</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <TextInput
                style={styles.input}
                placeholder={isTeam ? '팀명 · 동호회 · 팀원 검색...' : '선수명 · 동호회 검색...'}
                value={searchQuery}
                onChangeText={setSearchQuery}
              />

              <ScrollView style={{ maxHeight: 310 }}>
                {filteredPool.length === 0 ? (
                  <Text style={styles.emptyTxt}>
                    표시할 {isTeam ? '팀' : '선수'}이 없습니다. 매칭 화면에서 먼저 [선수 DB 불러오기 / 팀 편성]을 진행해 주세요.
                  </Text>
                ) : (
                  <View style={styles.chipWrap}>
                    {filteredPool.map((e) => {
                      const on = selectedSet.has(e.id);
                      return (
                        <TouchableOpacity
                          key={e.id}
                          style={[styles.pickChip, on && styles.pickChipOn]}
                          onPress={() =>
                            setSelectedIds((prev) =>
                              prev.includes(e.id) ? prev.filter((id) => id !== e.id) : [...prev, e.id]
                            )
                          }
                        >
                          <Text style={[styles.pickChipTxt, on && styles.pickChipTxtOn]}>
                            {on ? '✓ ' : '+ '}
                            {renderEntryChipLabel(e)}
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
                  style={[styles.primaryBtn, selectedEntries.length < 2 && { backgroundColor: '#94A3B8' }]}
                  onPress={() => {
                    if (selectedEntries.length < 2) {
                      notify('인원 확인', `자동 편성은 최소 2${unit} 이상 선택해야 합니다.`);
                      return;
                    }
                    setStep(2);
                  }}
                >
                  <Text style={styles.primaryTxt}>다음: 분할 옵션 ({selectedEntries.length}{unit}) →</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ================= STEP 2: 조 분할 및 균등 옵션 ================= */}
          {step === 2 && (
            <ScrollView style={{ maxHeight: 440 }} keyboardShouldPersistTaps="handled">
              <Text style={styles.label}>1. 조 분할 기준</Text>
              <View style={styles.segRow}>
                <TouchableOpacity
                  style={[styles.segBtn, splitMode === 'byGroupSize' && styles.segBtnOn]}
                  onPress={() => setSplitMode('byGroupSize')}
                >
                  <Text style={[styles.segTxt, splitMode === 'byGroupSize' && styles.segTxtOn]}>
                    조당 {unit} 수 기준 (예: 3{unit}씩)
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segBtn, splitMode === 'byGroupCount' && styles.segBtnOn]}
                  onPress={() => setSplitMode('byGroupCount')}
                >
                  <Text style={[styles.segTxt, splitMode === 'byGroupCount' && styles.segTxtOn]}>
                    조 개수 기준 (예: 4개 조)
                  </Text>
                </TouchableOpacity>
              </View>

              {splitMode === 'byGroupSize' ? (
                <View style={styles.boxSection}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.subLabel}>한 조당 {unit} 수 (2~20{unit})</Text>
                    <TextInput
                      style={styles.numInput}
                      keyboardType="numeric"
                      maxLength={2}
                      value={groupSizeInput}
                      onChangeText={(v) => setGroupSizeInput(v.replace(/[^0-9]/g, ''))}
                    />
                  </View>
                  <View style={styles.chipWrap}>
                    {['3', '4', '5', '6', '8'].map((v) => (
                      <TouchableOpacity
                        key={v}
                        style={[styles.presetBtn, groupSizeInput === v && styles.presetBtnOn]}
                        onPress={() => setGroupSizeInput(v)}
                      >
                        <Text style={[styles.presetTxt, groupSizeInput === v && styles.presetTxtOn]}>
                          {v}{unit}씩
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {hasRemainder && (
                    <View style={{ marginTop: 8 }}>
                      <Text style={styles.subLabel}>나머지 {unit} 배분 방식</Text>
                      <View style={styles.segRow}>
                        <TouchableOpacity
                          style={[styles.segBtn, remainderMode === 'expand' && styles.segBtnOn]}
                          onPress={() => setRemainderMode('expand')}
                        >
                          <Text style={[styles.segTxt, remainderMode === 'expand' && styles.segTxtOn]}>
                            기존 조 +1{unit}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.segBtn, remainderMode === 'newGroup' && styles.segBtnOn]}
                          onPress={() => setRemainderMode('newGroup')}
                        >
                          <Text style={[styles.segTxt, remainderMode === 'newGroup' && styles.segTxtOn]}>
                            조 1개 추가
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              ) : (
                <View style={styles.boxSection}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.subLabel}>생성할 조 개수</Text>
                    <TextInput
                      style={styles.numInput}
                      keyboardType="numeric"
                      maxLength={2}
                      value={groupCountInput}
                      onChangeText={(v) => setGroupCountInput(v.replace(/[^0-9]/g, ''))}
                    />
                  </View>
                  <View style={styles.chipWrap}>
                    {['1', '2', '3', '4', '6', '8', '10'].map((v) => (
                      <TouchableOpacity
                        key={v}
                        style={[styles.presetBtn, groupCountInput === v && styles.presetBtnOn]}
                        onPress={() => setGroupCountInput(v)}
                      >
                        <Text style={[styles.presetTxt, groupCountInput === v && styles.presetTxtOn]}>
                          {v === '1' ? '풀리그(1조)' : `${v}개 조`}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* 분할 계획 요약 배지 */}
              <View style={[styles.planBox, splitPlan.valid ? styles.planOk : styles.planErr]}>
                <Text style={[styles.planTxt, splitPlan.valid ? styles.planOkTxt : styles.planErrTxt]}>
                  {splitPlan.valid ? `✅ ${splitPlan.summary}` : `⚠️ ${splitPlan.error}`}
                </Text>
              </View>

              <Text style={styles.label}>2. 실력 균등 · 동호회 분산 옵션</Text>
              <TouchableOpacity
                style={[styles.optCard, balanceSkill && styles.optCardBlue]}
                onPress={() => setBalanceSkill((v) => !v)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.optTitle}>
                    ⚖️ {isTeam ? '팀 부수 합산 균등 배정 (스네이크 + 동급 랜덤)' : '부수 균등 배정 (스네이크 + 동급 랜덤)'}
                  </Text>
                  <Text style={styles.optDesc}>
                    {isTeam
                      ? '강팀·중위팀·하위팀을 각 조에 고르게 분산 배치합니다.'
                      : '상·중·하위 부수를 스네이크 방식으로 각 조에 고르게 분산합니다.'}
                  </Text>
                </View>
                <Text style={[styles.optState, balanceSkill && { color: '#1D4ED8' }]}>
                  {balanceSkill ? 'ON' : 'OFF'}
                </Text>
              </TouchableOpacity>

              {!isTeam && balanceSkill && (
                <TouchableOpacity
                  style={[styles.optCard, useDetailRating && styles.optCardAmber]}
                  onPress={() => setUseDetailRating((v) => !v)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.optTitle, { color: '#B45309' }]}>
                      🔒 운영자 세부 부수 우선 반영 (7.2 &gt; 7.7)
                    </Text>
                    <Text style={styles.optDesc}>
                      선수 DB에 입력된 세부 부수(.0 최상위~.9 하위)를 우선 반영합니다.
                    </Text>
                  </View>
                  <Text style={[styles.optState, useDetailRating && { color: '#B45309' }]}>
                    {useDetailRating ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[styles.optCard, avoidSameClub && styles.optCardGreen]}
                onPress={() => setAvoidSameClub((v) => !v)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.optTitle, { color: '#15803D' }]}>
                    🏢 같은 소속 동호회 분산 배치 (기본동호회 제외)
                  </Text>
                  <Text style={styles.optDesc}>
                    {isTeam
                      ? '같은 동호회 A팀·B팀이 예선 같은 조에 몰리지 않게 자동 조정합니다.'
                      : '같은 동호회 선수들이 가급적 다른 조에 배치되도록 자동 조정합니다.'}
                  </Text>
                </View>
                <Text style={[styles.optState, avoidSameClub && { color: '#15803D' }]}>
                  {avoidSameClub ? 'ON' : 'OFF'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.optCard, balanceFemale && styles.optCardPink]}
                onPress={() => setBalanceFemale((v) => !v)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.optTitle, { color: '#BE185D' }]}>
                    👩 여성 균등 분산 배치
                  </Text>
                  <Text style={styles.optDesc}>
                    {isTeam
                      ? '여성 선수가 포함된 팀이 특정 조에 몰리지 않고 각 조에 고르게 배치됩니다.'
                      : '여성 선수가 특정 조에 편중되지 않도록 각 조에 균등하게 분산 배치됩니다.'}
                  </Text>
                </View>
                <Text style={[styles.optState, balanceFemale && { color: '#BE185D' }]}>
                  {balanceFemale ? 'ON' : 'OFF'}
                </Text>
              </TouchableOpacity>

              <Text style={styles.label}>3. 조 이름 형식</Text>
              <View style={styles.segRow}>
                <TouchableOpacity
                  style={[styles.segBtn, namingStyle === 'number' && styles.segBtnOn]}
                  onPress={() => setNamingStyle('number')}
                >
                  <Text style={[styles.segTxt, namingStyle === 'number' && styles.segTxtOn]}>
                    숫자형 (1조, 2조...)
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segBtn, namingStyle === 'alpha' && styles.segBtnOn]}
                  onPress={() => setNamingStyle('alpha')}
                >
                  <Text style={[styles.segTxt, namingStyle === 'alpha' && styles.segTxtOn]}>
                    알파벳형 (A조, B조...)
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.footerRow}>
                <TouchableOpacity style={styles.cancelBtn} onPress={() => setStep(1)}>
                  <Text style={styles.cancelTxt}>← 이전</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primaryBtn, !splitPlan.valid && { backgroundColor: '#94A3B8' }]}
                  onPress={handleGeneratePreview}
                >
                  <Text style={styles.primaryTxt}>🎲 자동 편성 미리보기 →</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          )}

          {/* ================= STEP 3: 미리보기 · 다시 추첨 · 맞교환 ================= */}
          {step === 3 && (
            <View style={{ flex: 1 }}>
              <View style={styles.previewTopBar}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.optTitle}>
                    총 {previewGroups.length}개 조 · {selectedEntries.length}{unit} 편성됨
                  </Text>
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: '700',
                      color: totalConflicts === 0 ? '#15803D' : '#C2410C',
                      marginTop: 2,
                    }}
                  >
                    {totalConflicts === 0
                      ? '✓ 모든 조 동일 동호회 중복 없음 (분산 완료)'
                      : `⚠️ 같은 동호회 중복 ${totalConflicts}쌍 (터치해 맞교환 가능)`}
                  </Text>
                </View>
                <TouchableOpacity style={styles.redrawBtn} onPress={handleGeneratePreview}>
                  <Text style={styles.redrawTxt}>🎲 다시 추첨</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.swapGuide}>
                {swapOrigin
                  ? '🔄 맞교환할 다른 조의 선수/팀을 터치하세요. (같은 항목 재터치 시 취소)'
                  : '※ 두 항목을 연달아 터치하면 조 사이 자리를 즉시 맞교환할 수 있습니다.'}
              </Text>

              <ScrollView style={{ maxHeight: 330 }}>
                {previewGroups.map((g, gIdx) => {
                  const st = previewStats[gIdx] || { avg: null, pairs: 0, conflicts: [] };
                  return (
                    <View
                      key={g.groupId}
                      style={[styles.previewCard, st.pairs > 0 && { borderColor: '#FDBA74' }]}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={styles.previewGroupTitle}>
                          📌 {g.groupName} ({g.entries.length}{unit})
                        </Text>
                        <View style={{ flexDirection: 'row', gap: 5, flexWrap: 'wrap' }}>
                          {(st.femaleCount || 0) > 0 && (
                            <Text style={styles.femaleBadge}>여 {st.femaleCount}명</Text>
                          )}
                          {st.avg !== null && (
                            <Text style={styles.avgBadge}>
                              {isTeam ? `평균 합 ${st.avg}부` : `평균 ${st.avg}`}
                            </Text>
                          )}
                          {st.conflicts.length > 0 ? (
                            <Text style={styles.warnBadge}>
                              같은 동호회: {st.conflicts.map((c) => `${c.club}(${c.count})`).join(', ')}
                            </Text>
                          ) : (
                            <Text style={styles.okBadge}>✓ 동호회 분산</Text>
                          )}
                        </View>
                      </View>

                      <View style={[styles.chipWrap, { marginTop: 8 }]}>
                        {g.entries.map((entry) => {
                          const picked =
                            swapOrigin && swapOrigin.gIdx === gIdx && swapOrigin.entryId === entry.id;
                          return (
                            <TouchableOpacity
                              key={entry.id}
                              style={[styles.previewItemChip, picked && styles.previewItemChipOn]}
                              onPress={() => handleTapPreviewItem(gIdx, entry.id)}
                            >
                              <Text style={[styles.previewItemTxt, picked && { color: '#C2410C' }]}>
                                {picked ? '🔄 ' : ''}
                                {renderEntryChipLabel(entry)}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  );
                })}
              </ScrollView>

              <View style={styles.footerRow}>
                <TouchableOpacity style={styles.cancelBtn} onPress={() => setStep(2)}>
                  <Text style={styles.cancelTxt}>← 옵션 수정</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primaryBtn, { backgroundColor: '#16A34A' }]}
                  onPress={() => {
                    onApplyGroups(previewGroups);
                    onClose();
                  }}
                >
                  <Text style={styles.primaryTxt}>✅ 매칭 화면에 반영 (수동 조정 가능)</Text>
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
  title: { fontSize: 17, fontWeight: '800', color: '#5B21B6' },
  subtitle: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  stepRow: { flexDirection: 'row', gap: 6, marginBottom: 12 },
  stepPill: { flex: 1, paddingVertical: 7, paddingHorizontal: 6, borderRadius: 8, backgroundColor: '#F1F5F9', alignItems: 'center' },
  stepPillOn: { backgroundColor: '#7C3AED' },
  stepPillDone: { backgroundColor: '#F3E8FF', borderWidth: 1, borderColor: '#D8B4FE' },
  stepTxt: { fontSize: 11, fontWeight: '700', color: '#64748B' },
  stepTxtOn: { color: '#FFF' },
  stepTxtDone: { color: '#6D28D9' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  quickBtn: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14 },
  quickBtnTxt: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },
  quickBtnGray: { backgroundColor: '#F1F5F9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14 },
  quickBtnGrayTxt: { fontSize: 12, fontWeight: '700', color: '#475569' },
  input: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 10, fontSize: 13.5, backgroundColor: '#FFF' },
  emptyTxt: { textAlign: 'center', color: '#64748B', fontSize: 13, paddingVertical: 24, lineHeight: 20 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pickChip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 16, borderWidth: 1.5, borderColor: '#CBD5E1', backgroundColor: '#FFF' },
  pickChipOn: { backgroundColor: '#F3E8FF', borderColor: '#7C3AED' },
  pickChipTxt: { fontSize: 12, fontWeight: '600', color: '#334155' },
  pickChipTxtOn: { color: '#5B21B6', fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '700', color: '#1E293B', marginTop: 8, marginBottom: 6 },
  subLabel: { fontSize: 12.5, fontWeight: '600', color: '#334155' },
  segRow: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  segBtn: { flex: 1, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC', alignItems: 'center' },
  segBtnOn: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  segTxt: { fontSize: 12, fontWeight: '600', color: '#475569' },
  segTxtOn: { color: '#1D4ED8', fontWeight: '800' },
  boxSection: { backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 8 },
  numInput: { width: 58, borderWidth: 1, borderColor: '#93C5FD', borderRadius: 8, textAlign: 'center', paddingVertical: 5, fontSize: 14, fontWeight: '800', backgroundColor: '#FFF', color: '#1D4ED8' },
  presetBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFF' },
  presetBtnOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  presetTxt: { fontSize: 12, fontWeight: '700', color: '#334155' },
  presetTxtOn: { color: '#FFF' },
  planBox: { padding: 10, borderRadius: 8, borderWidth: 1, marginVertical: 6, alignItems: 'center' },
  planOk: { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' },
  planErr: { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
  planTxt: { fontSize: 13, fontWeight: '700' },
  planOkTxt: { color: '#15803D' },
  planErrTxt: { color: '#DC2626' },
  optCard: { flexDirection: 'row', alignItems: 'center', padding: 10, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFF', marginBottom: 8, gap: 8 },
  optCardBlue: { borderColor: '#93C5FD', backgroundColor: '#EFF6FF' },
  optCardAmber: { borderColor: '#FCD34D', backgroundColor: '#FFFBEB' },
  optCardGreen: { borderColor: '#86EFAC', backgroundColor: '#F0FDF4' },
  optCardPink: { borderColor: '#F9A8D4', backgroundColor: '#FDF2F8' },
  femaleBadge: { backgroundColor: '#FCE7F3', borderWidth: 1, borderColor: '#FBCFE8', color: '#BE185D', fontSize: 10.5, fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  optTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  optDesc: { fontSize: 11, color: '#64748B', marginTop: 2 },
  optState: { fontSize: 12.5, fontWeight: '800', color: '#94A3B8' },
  previewTopBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, padding: 10, marginBottom: 6, gap: 8 },
  redrawBtn: { backgroundColor: '#7C3AED', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  redrawTxt: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  swapGuide: { fontSize: 11, color: '#64748B', marginBottom: 8 },
  previewCard: { backgroundColor: '#FFF', borderRadius: 10, borderWidth: 1, borderColor: '#BFDBFE', padding: 10, marginBottom: 8 },
  previewGroupTitle: { fontSize: 14, fontWeight: '800', color: '#1D4ED8' },
  avgBadge: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', color: '#B45309', fontSize: 10.5, fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  warnBadge: { backgroundColor: '#FEE2E2', color: '#B91C1C', fontSize: 10.5, fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  okBadge: { backgroundColor: '#DCFCE7', color: '#15803D', fontSize: 10.5, fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  previewItemChip: { backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 14, paddingHorizontal: 9, paddingVertical: 6 },
  previewItemChipOn: { backgroundColor: '#FFF7ED', borderColor: '#FB923C', borderWidth: 2 },
  previewItemTxt: { fontSize: 12, fontWeight: '700', color: '#1E293B' },
  footerRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  cancelBtn: { flex: 1, backgroundColor: '#E2E8F0', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  cancelTxt: { fontSize: 14, fontWeight: '700', color: '#334155' },
  primaryBtn: { flex: 2, backgroundColor: '#7C3AED', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  primaryTxt: { fontSize: 14, fontWeight: '700', color: '#FFF' },
});
