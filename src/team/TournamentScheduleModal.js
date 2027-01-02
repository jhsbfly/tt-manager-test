// src/team/TournamentScheduleModal.js
// v15.3 운영자 전용 대회 진행 시간표 작성 · 수정 모달
// - 시작 시각 / 경기 진행 순서 / 경기별 소요시간 / 토너먼트 몇 강까지 진행 & 라운드별 분할
// - 점심시간 4가지 방식(없음 / 경기 중 자율 식사 / 특정 경기 종료 후 부여 / 지정 시각 부여)
// - 하단 실시간 자동 완성 시간표 미리보기 + 저장/수정/삭제

import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  Platform,
  Alert,
  StyleSheet,
} from 'react-native';
import {
  LUNCH_MODES,
  FIXED_LUNCH_BEHAVIORS,
  TOURNEY_ROUND_OPTIONS,
  SCHEDULE_ITEM_TEMPLATES,
  SCHEDULE_ITEM_KINDS,
  createDefaultScheduleConfig,
  createScheduleItemFromTemplate,
  getTourneyRoundLabel,
  getTourneyRoundSequence,
  getLunchAfterAnchorOptions,
  computeScheduleTimeline,
  formatDurationKorean,
  parseTimeToMinutes,
  formatMinutesToTime,
} from './tournamentScheduleUtils';

const QUICK_START_TIMES = ['08:30', '09:00', '09:30', '10:00', '13:00', '18:30'];
const QUICK_DURATIONS = [15, 20, 30, 45, 60, 90, 120];
const QUICK_PER_ROUND = [15, 20, 25, 30, 40];
const QUICK_LUNCH_TIMES = ['11:30', '12:00', '12:30', '13:00'];
const QUICK_LUNCH_DURS = [30, 40, 50, 60, 70, 90];

const notify = (t, m) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${t}\n\n${m}`);
  else Alert.alert(t, m);
};

const askConfirm = (title, message, onOk) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) onOk();
  } else {
    Alert.alert(title, message, [
      { text: '취소', style: 'cancel' },
      { text: '확인', style: 'destructive', onPress: onOk },
    ]);
  }
};

export default function TournamentScheduleModal({
  visible,
  tournament,
  initialSchedule = null,
  onSave,   // async (scheduleConfigOrNull) => boolean
  onClose,
}) {
  const [config, setConfig] = useState(() => createDefaultScheduleConfig(tournament));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    if (initialSchedule && Array.isArray(initialSchedule.items) && initialSchedule.items.length > 0) {
      setConfig({
        ...createDefaultScheduleConfig(tournament),
        ...initialSchedule,
        items: initialSchedule.items.map((it) => ({ ...it })),
      });
    } else {
      setConfig(createDefaultScheduleConfig(tournament));
    }
    setSaving(false);
  }, [visible, initialSchedule, tournament?.id]);

  const timeline = useMemo(() => computeScheduleTimeline(config), [config]);
  const lunchAnchorOptions = useMemo(
    () => getLunchAfterAnchorOptions(config.items || []),
    [config.items]
  );

  // 선택된 lunchAfterKey가 삭제되어 없어졌을 때 첫 번째 후보로 안전 보정
  useEffect(() => {
    if (config.lunchMode !== LUNCH_MODES.AFTER_STAGE) return;
    if (lunchAnchorOptions.length === 0) return;
    const exists = lunchAnchorOptions.some(
      (o) => o.key === config.lunchAfterKey || o.parentItemId === config.lunchAfterKey
    );
    if (!exists) {
      setConfig((prev) => ({ ...prev, lunchAfterKey: lunchAnchorOptions[0].key }));
    }
  }, [config.lunchMode, config.lunchAfterKey, lunchAnchorOptions]);

  const patchConfig = (patch) => setConfig((prev) => ({ ...prev, ...patch }));

  const adjustTimeField = (field, deltaMin) => {
    setConfig((prev) => {
      const cur = parseTimeToMinutes(prev[field], field === 'lunchStartTime' ? 12 * 60 : 9 * 60);
      const next = Math.max(0, Math.min(23 * 60 + 55, cur + deltaMin));
      return { ...prev, [field]: formatMinutesToTime(next) };
    });
  };

  const handleApplyOrderPreset = (orderPreset) => {
    const fresh = createDefaultScheduleConfig(tournament, orderPreset);
    setConfig((prev) => ({
      ...prev,
      items: fresh.items,
      lunchAfterKey: fresh.lunchAfterKey,
    }));
  };

  const handleAddItem = (kind) => {
    const item = createScheduleItemFromTemplate(kind);
    setConfig((prev) => ({
      ...prev,
      items: [...(prev.items || []), item],
    }));
  };

  const handleUpdateItem = (id, patch) => {
    setConfig((prev) => ({
      ...prev,
      items: (prev.items || []).map((it) => {
        if (it.id !== id) return it;
        const next = { ...it, ...patch };
        if (next.isTourney) {
          const sR = Math.max(2, Number(next.startRound) || 16);
          const eR = Math.max(2, Math.min(sR, Number(next.endRound) || 2));
          next.startRound = sR;
          next.endRound = eR;
          if (patch.startRound !== undefined || patch.endRound !== undefined || patch.perRoundMin !== undefined) {
            const seq = getTourneyRoundSequence(sR, eR);
            if (next.expandRounds) {
              next.durationMin = seq.length * Math.max(5, Number(next.perRoundMin) || 25);
            }
          }
        }
        return next;
      }),
    }));
  };

  const handleMoveItem = (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= (config.items || []).length) return;
    setConfig((prev) => {
      const next = [...(prev.items || [])];
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...prev, items: next };
    });
  };

  const handleRemoveItem = (id) => {
    if ((config.items || []).length <= 1) {
      notify('안내', '최소 1개 이상의 일정 항목이 필요합니다.');
      return;
    }
    setConfig((prev) => ({
      ...prev,
      items: (prev.items || []).filter((it) => it.id !== id),
    }));
  };

  // 토너먼트를 오전(예: 16강~8강) + 오후(4강~결승) 2개 블록으로 손쉽게 분할
  const handleSplitTourneyItem = (item, idx) => {
    const seq = getTourneyRoundSequence(item.startRound, item.endRound);
    if (seq.length < 2) {
      notify('안내', '2개 라운드 이상일 때 오전/오후로 분할할 수 있습니다.');
      return;
    }
    const splitAt = Math.ceil(seq.length / 2);
    const firstEnd = seq[splitAt - 1];
    const secondStart = seq[splitAt];
    const perMin = Math.max(5, Number(item.perRoundMin) || 25);

    const part1 = {
      ...item,
      endRound: firstEnd,
      durationMin: splitAt * perMin,
    };
    const part2 = createScheduleItemFromTemplate(item.kind, {
      title: `${item.title.replace(/\s*\(오전\)|\s*\(오후\)/g, '')}`,
      startRound: secondStart,
      endRound: item.endRound,
      expandRounds: item.expandRounds,
      perRoundMin: perMin,
      durationMin: (seq.length - splitAt) * perMin,
      note: '오후 결선 진행',
    });

    setConfig((prev) => {
      const next = [...(prev.items || [])];
      next.splice(idx, 1, part1, part2);
      return {
        ...prev,
        items: next,
        lunchMode: LUNCH_MODES.AFTER_STAGE,
        lunchAfterKey: part1.id,
      };
    });
  };

  const handleSavePress = async () => {
    if (saving) return;
    if (!config.items || config.items.length === 0) {
      notify('확인', '최소 1개 이상의 경기 일정을 추가해 주세요.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...config,
        enabled: true,
        updatedAt: Date.now(),
      };
      const ok = await onSave?.(payload);
      if (ok !== false) {
        onClose?.();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSchedule = () => {
    askConfirm(
      '진행 시간표 삭제',
      '대회현황에 표시된 진행 시간표를 삭제(숨김)하시겠습니까?\n언제든 다시 작성할 수 있습니다.',
      async () => {
        setSaving(true);
        try {
          await onSave?.(null);
          onClose?.();
        } finally {
          setSaving(false);
        }
      }
    );
  };

  const isMorningStart = parseTimeToMinutes(config.startTime, 540) < 11 * 60 + 30;
  const hasBothEvents = tournament?.enableIndividual !== false && Boolean(tournament?.enableTeam);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          {/* 상단 헤더 */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle}>🗓️ 대회 진행 시간표 설정</Text>
              <Text style={styles.headerSub}>
                시작 시각 · 경기 순서 · 소요시간 · 토너먼트 강수 · 점심시간을 선택하면 자동 완성됩니다.
              </Text>
            </View>
            <TouchableOpacity style={styles.closeIconBtn} onPress={onClose}>
              <Text style={styles.closeIconTxt}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
            {/* ==================== 1. 경기 시작 시각 & 전환 여유시간 ==================== */}
            <View style={styles.sectionCard}>
              <Text style={styles.secTitle}>1. 경기 시작 시각 &amp; 경기 간 여유시간</Text>
              <View style={styles.timeControlRow}>
                <TouchableOpacity style={styles.stepBtn} onPress={() => adjustTimeField('startTime', -10)}>
                  <Text style={styles.stepBtnTxt}>-10분</Text>
                </TouchableOpacity>
                <TextInput
                  style={styles.timeInput}
                  value={config.startTime}
                  onChangeText={(v) => patchConfig({ startTime: v })}
                  placeholder="09:00"
                  maxLength={5}
                />
                <TouchableOpacity style={styles.stepBtn} onPress={() => adjustTimeField('startTime', 10)}>
                  <Text style={styles.stepBtnTxt}>+10분</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.chipWrap}>
                {QUICK_START_TIMES.map((tm) => {
                  const active = config.startTime === tm;
                  return (
                    <TouchableOpacity
                      key={tm}
                      style={[styles.chip, active && styles.chipOn]}
                      onPress={() => {
                        const mins = parseTimeToMinutes(tm, 540);
                        patchConfig({
                          startTime: tm,
                          ...(mins >= 12 * 60 && config.lunchMode !== LUNCH_MODES.NONE
                            ? { lunchMode: LUNCH_MODES.NONE }
                            : {}),
                        });
                      }}
                    >
                      <Text style={[styles.chipTxt, active && styles.chipTxtOn]}>{tm}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={[styles.smallLabel, { marginTop: 10 }]}>경기 종목/라운드 사이 전환 여유시간</Text>
              <View style={styles.chipWrap}>
                {[0, 5, 10, 15].map((g) => (
                  <TouchableOpacity
                    key={`gap-${g}`}
                    style={[styles.chip, Number(config.transitionGapMin || 0) === g && styles.chipOn]}
                    onPress={() => patchConfig({ transitionGapMin: g })}
                  >
                    <Text
                      style={[
                        styles.chipTxt,
                        Number(config.transitionGapMin || 0) === g && styles.chipTxtOn,
                      ]}
                    >
                      {g === 0 ? '없음 (바로 연결)' : `${g}분 여유`}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* ==================== 2. 진행 순서 · 경기 선택 · 소요시간 & 토너먼트 강수 ==================== */}
            <View style={styles.sectionCard}>
              <Text style={styles.secTitle}>2. 진행 경기 순서 · 소요시간 · 토너먼트 라운드</Text>

              {hasBothEvents && (
                <View style={{ marginBottom: 10 }}>
                  <Text style={styles.smallLabel}>⚡ 빠른 진행 순서 추천</Text>
                  <View style={styles.chipWrap}>
                    <TouchableOpacity
                      style={styles.presetBtn}
                      onPress={() => handleApplyOrderPreset('ind_first')}
                    >
                      <Text style={styles.presetBtnTxt}>개인전 먼저 → 단체전</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.presetBtn}
                      onPress={() => handleApplyOrderPreset('team_first')}
                    >
                      <Text style={styles.presetBtnTxt}>단체전 먼저 → 개인전</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.presetBtn}
                      onPress={() => handleApplyOrderPreset('leagues_then_ko')}
                    >
                      <Text style={styles.presetBtnTxt}>예선 모두 먼저 → 본선 순차</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {(config.items || []).map((item, idx) => {
                const isTourney =
                  Boolean(item.isTourney) ||
                  item.kind === SCHEDULE_ITEM_KINDS.IND_TOURNEY ||
                  item.kind === SCHEDULE_ITEM_KINDS.TEAM_TOURNEY;
                const roundSeq = isTourney
                  ? getTourneyRoundSequence(item.startRound, item.endRound)
                  : [];

                return (
                  <View key={item.id} style={styles.itemCard}>
                    <View style={styles.itemTopRow}>
                      <View style={styles.orderNumPill}>
                        <Text style={styles.orderNumTxt}>{idx + 1}</Text>
                      </View>
                      <Text style={{ fontSize: 16 }}>{item.icon || '🏓'}</Text>
                      <TextInput
                        style={styles.itemTitleInput}
                        value={item.title}
                        onChangeText={(v) => handleUpdateItem(item.id, { title: v })}
                        placeholder="일정 제목 입력"
                      />
                      <View style={{ flexDirection: 'row', gap: 4 }}>
                        <TouchableOpacity
                          disabled={idx === 0}
                          style={[styles.miniMoveBtn, idx === 0 && { opacity: 0.3 }]}
                          onPress={() => handleMoveItem(idx, -1)}
                        >
                          <Text style={styles.miniMoveTxt}>▲</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          disabled={idx === config.items.length - 1}
                          style={[styles.miniMoveBtn, idx === config.items.length - 1 && { opacity: 0.3 }]}
                          onPress={() => handleMoveItem(idx, 1)}
                        >
                          <Text style={styles.miniMoveTxt}>▼</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.miniDelBtn}
                          onPress={() => handleRemoveItem(item.id)}
                        >
                          <Text style={styles.miniDelTxt}>✕</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {/* 토너먼트 전용 설정: 시작 강 ~ 몇 강까지 진행 + 라운드별 분할 */}
                    {isTourney ? (
                      <View style={styles.tourneyBox}>
                        <View style={styles.rowBetween}>
                          <Text style={styles.tourneyBoxTitle}>🏆 토너먼트 진행 범위 (몇 강부터 ~ 몇 강까지)</Text>
                          {roundSeq.length >= 2 && (
                            <TouchableOpacity
                              style={styles.splitBtn}
                              onPress={() => handleSplitTourneyItem(item, idx)}
                            >
                              <Text style={styles.splitBtnTxt}>✂️ 오전/오후 분할</Text>
                            </TouchableOpacity>
                          )}
                        </View>

                        <Text style={styles.tinyLabel}>시작 라운드</Text>
                        <View style={styles.chipWrap}>
                          {TOURNEY_ROUND_OPTIONS.map((r) => {
                            const active = Number(item.startRound || 16) === r.value;
                            return (
                              <TouchableOpacity
                                key={`sr-${r.value}`}
                                style={[styles.miniChip, active && styles.miniChipOn]}
                                onPress={() =>
                                  handleUpdateItem(item.id, {
                                    startRound: r.value,
                                    endRound: Math.min(r.value, Number(item.endRound || 2)),
                                  })
                                }
                              >
                                <Text style={[styles.miniChipTxt, active && styles.miniChipTxtOn]}>
                                  {r.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>

                        <Text style={[styles.tinyLabel, { marginTop: 6 }]}>어느 라운드(몇 강)까지 진행할까요?</Text>
                        <View style={styles.chipWrap}>
                          {TOURNEY_ROUND_OPTIONS.filter((r) => r.value <= Number(item.startRound || 16)).map((r) => {
                            const active = Number(item.endRound || 2) === r.value;
                            return (
                              <TouchableOpacity
                                key={`er-${r.value}`}
                                style={[styles.miniChip, active && styles.miniChipTeal]}
                                onPress={() => handleUpdateItem(item.id, { endRound: r.value })}
                              >
                                <Text style={[styles.miniChipTxt, active && styles.miniChipTxtOn]}>
                                  {r.value === 2 ? '결승까지 (우승)' : `${r.label}까지`}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>

                        <View style={[styles.rowBetween, { marginTop: 8 }]}>
                          <Text style={styles.tinyLabel}>라운드별 세부 시간표로 자동 펼치기 ({roundSeq.map(getTourneyRoundLabel).join(' → ')})</Text>
                          <Switch
                            value={item.expandRounds !== false}
                            onValueChange={(v) => handleUpdateItem(item.id, { expandRounds: v })}
                          />
                        </View>

                        {item.expandRounds !== false && roundSeq.length > 1 ? (
                          <View style={{ marginTop: 6 }}>
                            <View style={styles.rowBetween}>
                              <Text style={styles.tinyLabel}>
                                라운드당 소요시간 (총 {roundSeq.length}라운드 · 합계 {roundSeq.length * (Number(item.perRoundMin) || 25)}분)
                              </Text>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                <TouchableOpacity
                                  style={styles.durStepBtn}
                                  onPress={() =>
                                    handleUpdateItem(item.id, {
                                      perRoundMin: Math.max(5, (Number(item.perRoundMin) || 25) - 5),
                                    })
                                  }
                                >
                                  <Text style={styles.durStepTxt}>-5</Text>
                                </TouchableOpacity>
                                <Text style={styles.durVal}>{Number(item.perRoundMin) || 25}분</Text>
                                <TouchableOpacity
                                  style={styles.durStepBtn}
                                  onPress={() =>
                                    handleUpdateItem(item.id, {
                                      perRoundMin: Math.min(120, (Number(item.perRoundMin) || 25) + 5),
                                    })
                                  }
                                >
                                  <Text style={styles.durStepTxt}>+5</Text>
                                </TouchableOpacity>
                              </View>
                            </View>
                            <View style={styles.chipWrap}>
                              {QUICK_PER_ROUND.map((m) => (
                                <TouchableOpacity
                                  key={`pr-${m}`}
                                  style={[styles.miniChip, Number(item.perRoundMin || 25) === m && styles.miniChipOn]}
                                  onPress={() => handleUpdateItem(item.id, { perRoundMin: m })}
                                >
                                  <Text
                                    style={[
                                      styles.miniChipTxt,
                                      Number(item.perRoundMin || 25) === m && styles.miniChipTxtOn,
                                    ]}
                                  >
                                    {m}분/라운드
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                          </View>
                        ) : (
                          <View style={{ marginTop: 6 }}>
                            <View style={styles.rowBetween}>
                              <Text style={styles.tinyLabel}>전체 소요시간</Text>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                <TouchableOpacity
                                  style={styles.durStepBtn}
                                  onPress={() =>
                                    handleUpdateItem(item.id, {
                                      durationMin: Math.max(5, (Number(item.durationMin) || 60) - 5),
                                    })
                                  }
                                >
                                  <Text style={styles.durStepTxt}>-5</Text>
                                </TouchableOpacity>
                                <Text style={styles.durVal}>{Number(item.durationMin) || 60}분</Text>
                                <TouchableOpacity
                                  style={styles.durStepBtn}
                                  onPress={() =>
                                    handleUpdateItem(item.id, {
                                      durationMin: Math.min(360, (Number(item.durationMin) || 60) + 5),
                                    })
                                  }
                                >
                                  <Text style={styles.durStepTxt}>+5</Text>
                                </TouchableOpacity>
                              </View>
                            </View>
                            <View style={styles.chipWrap}>
                              {QUICK_DURATIONS.map((m) => (
                                <TouchableOpacity
                                  key={`td-${m}`}
                                  style={[styles.miniChip, Number(item.durationMin) === m && styles.miniChipOn]}
                                  onPress={() => handleUpdateItem(item.id, { durationMin: m })}
                                >
                                  <Text style={[styles.miniChipTxt, Number(item.durationMin) === m && styles.miniChipTxtOn]}>
                                    {m}분
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                          </View>
                        )}
                      </View>
                    ) : (
                      /* 일반 경기 / 개회식 / 휴식 / 시상식 소요시간 선택 */
                      <View style={{ marginTop: 6 }}>
                        <View style={styles.rowBetween}>
                          <Text style={styles.tinyLabel}>소요시간 선택</Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <TouchableOpacity
                              style={styles.durStepBtn}
                              onPress={() =>
                                handleUpdateItem(item.id, {
                                  durationMin: Math.max(5, (Number(item.durationMin) || 30) - 5),
                                })
                              }
                            >
                              <Text style={styles.durStepTxt}>-5</Text>
                            </TouchableOpacity>
                            <Text style={styles.durVal}>{Number(item.durationMin) || 30}분</Text>
                            <TouchableOpacity
                              style={styles.durStepBtn}
                              onPress={() =>
                                handleUpdateItem(item.id, {
                                  durationMin: Math.min(360, (Number(item.durationMin) || 30) + 5),
                                })
                              }
                            >
                              <Text style={styles.durStepTxt}>+5</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                        <View style={styles.chipWrap}>
                          {QUICK_DURATIONS.map((m) => (
                            <TouchableOpacity
                              key={`d-${m}`}
                              style={[styles.miniChip, Number(item.durationMin) === m && styles.miniChipOn]}
                              onPress={() => handleUpdateItem(item.id, { durationMin: m })}
                            >
                              <Text style={[styles.miniChipTxt, Number(item.durationMin) === m && styles.miniChipTxtOn]}>
                                {m}분
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      </View>
                    )}

                    <TextInput
                      style={styles.noteInput}
                      value={item.note || ''}
                      onChangeText={(v) => handleUpdateItem(item.id, { note: v })}
                      placeholder="세부 안내 메모 (선택 · 예: 1~8번 탁구대 동시 진행)"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>
                );
              })}

              {/* 경기 / 일정 항목 추가 버튼 바 */}
              <Text style={[styles.smallLabel, { marginTop: 6 }]}>+ 경기 · 일정 추가하기</Text>
              <View style={styles.chipWrap}>
                {SCHEDULE_ITEM_TEMPLATES.map((tpl) => (
                  <TouchableOpacity
                    key={`add-${tpl.kind}`}
                    style={styles.addChip}
                    onPress={() => handleAddItem(tpl.kind)}
                  >
                    <Text style={styles.addChipTxt}>+ {tpl.icon} {tpl.title}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* ==================== 3. 점심시간 운영 방식 선택 (4가지 객관식) ==================== */}
            <View style={styles.sectionCard}>
              <Text style={styles.secTitle}>3. 점심시간 운영 방식 선택</Text>
              {isMorningStart && (
                <Text style={styles.morningHint}>
                  ☀️ 오전({config.startTime}) 시작 대회입니다. 아래 4가지 중 현장 운영에 맞는 점심 방식을 선택해 주세요.
                </Text>
              )}

              {[
                {
                  id: LUNCH_MODES.AFTER_STAGE,
                  icon: '🏁',
                  title: '특정 경기 종료 후 별도 점심시간 부여',
                  desc: '선택한 경기(또는 토너먼트 특정 강)가 끝난 직후 점심시간을 자동 삽입합니다.',
                },
                {
                  id: LUNCH_MODES.FIXED_TIME,
                  icon: '⏰',
                  title: '특정 시각으로 점심시간 지정 (예: 12:00 ~ 13:00)',
                  desc: '지정한 시각에 점심시간을 고정 배치하고 이후 경기를 자동 조정합니다.',
                },
                {
                  id: LUNCH_MODES.SELF,
                  icon: '🍱',
                  title: '경기 중 자율 식사 (별도 중단 없음)',
                  desc: '경기를 멈추지 않고 선수들이 경기 대기 시간에 자율적으로 식사합니다.',
                },
                {
                  id: LUNCH_MODES.NONE,
                  icon: '➖',
                  title: '점심시간 없음 (오후·야간·단시간 대회)',
                  desc: '별도 점심시간 없이 전 일정을 연속 진행합니다.',
                },
              ].map((opt) => {
                const active = config.lunchMode === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    style={[styles.lunchModeCard, active && styles.lunchModeCardOn]}
                    onPress={() => patchConfig({ lunchMode: opt.id })}
                  >
                    <Text style={{ fontSize: 20 }}>{opt.icon}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.lunchModeTitle, active && { color: '#1E3A8A' }]}>
                        {opt.title}
                      </Text>
                      <Text style={styles.lunchModeDesc}>{opt.desc}</Text>
                    </View>
                    <Text style={[styles.radioMark, active && { color: '#1D4ED8' }]}>
                      {active ? '●' : '○'}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              {/* 모드별 세부 설정 */}
              {config.lunchMode === LUNCH_MODES.SELF && (
                <View style={styles.lunchDetailBox}>
                  <Text style={styles.smallLabel}>🍱 자율 식사 안내 문구</Text>
                  <TextInput
                    style={styles.textInput}
                    value={config.lunchSelfNote || ''}
                    onChangeText={(v) => patchConfig({ lunchSelfNote: v })}
                    placeholder="예: 별도 중단 없이 11:30~13:30 사이 경기 대기 시간에 자율 식사"
                  />
                </View>
              )}

              {config.lunchMode === LUNCH_MODES.AFTER_STAGE && (
                <View style={styles.lunchDetailBox}>
                  <Text style={styles.smallLabel}>🏁 어느 경기가 끝난 뒤 점심시간을 부여할까요?</Text>
                  <View style={styles.chipWrap}>
                    {lunchAnchorOptions.map((opt) => {
                      const active =
                        config.lunchAfterKey === opt.key ||
                        config.lunchAfterKey === opt.parentItemId;
                      return (
                        <TouchableOpacity
                          key={opt.key}
                          style={[styles.anchorChip, active && styles.anchorChipOn]}
                          onPress={() => patchConfig({ lunchAfterKey: opt.key })}
                        >
                          <Text style={[styles.anchorChipTxt, active && styles.anchorChipTxtOn]}>
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <Text style={[styles.smallLabel, { marginTop: 10 }]}>🍽️ 점심시간 소요시간</Text>
                  <View style={styles.chipWrap}>
                    {QUICK_LUNCH_DURS.map((m) => (
                      <TouchableOpacity
                        key={`ld-${m}`}
                        style={[styles.chip, Number(config.lunchDurationMin) === m && styles.chipOn]}
                        onPress={() => patchConfig({ lunchDurationMin: m })}
                      >
                        <Text style={[styles.chipTxt, Number(config.lunchDurationMin) === m && styles.chipTxtOn]}>
                          {m}분
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {config.lunchMode === LUNCH_MODES.FIXED_TIME && (
                <View style={styles.lunchDetailBox}>
                  <Text style={styles.smallLabel}>⏰ 점심 시작 시각 지정</Text>
                  <View style={styles.timeControlRow}>
                    <TouchableOpacity style={styles.stepBtn} onPress={() => adjustTimeField('lunchStartTime', -10)}>
                      <Text style={styles.stepBtnTxt}>-10분</Text>
                    </TouchableOpacity>
                    <TextInput
                      style={styles.timeInput}
                      value={config.lunchStartTime}
                      onChangeText={(v) => patchConfig({ lunchStartTime: v })}
                      placeholder="12:00"
                      maxLength={5}
                    />
                    <TouchableOpacity style={styles.stepBtn} onPress={() => adjustTimeField('lunchStartTime', 10)}>
                      <Text style={styles.stepBtnTxt}>+10분</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.chipWrap}>
                    {QUICK_LUNCH_TIMES.map((tm) => (
                      <TouchableOpacity
                        key={`lt-${tm}`}
                        style={[styles.chip, config.lunchStartTime === tm && styles.chipOn]}
                        onPress={() => patchConfig({ lunchStartTime: tm })}
                      >
                        <Text style={[styles.chipTxt, config.lunchStartTime === tm && styles.chipTxtOn]}>{tm}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <Text style={[styles.smallLabel, { marginTop: 10 }]}>🍽️ 점심시간 소요시간</Text>
                  <View style={styles.chipWrap}>
                    {QUICK_LUNCH_DURS.map((m) => (
                      <TouchableOpacity
                        key={`fld-${m}`}
                        style={[styles.chip, Number(config.lunchDurationMin) === m && styles.chipOn]}
                        onPress={() => patchConfig({ lunchDurationMin: m })}
                      >
                        <Text style={[styles.chipTxt, Number(config.lunchDurationMin) === m && styles.chipTxtOn]}>
                          {m}분
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <Text style={[styles.smallLabel, { marginTop: 10 }]}>진행 중 경기가 점심 시각에 걸릴 때 처리 방식</Text>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    <TouchableOpacity
                      style={[
                        styles.behBtn,
                        config.lunchFixedBehavior === FIXED_LUNCH_BEHAVIORS.SPLIT_AT_TIME && styles.behBtnOn,
                      ]}
                      onPress={() => patchConfig({ lunchFixedBehavior: FIXED_LUNCH_BEHAVIORS.SPLIT_AT_TIME })}
                    >
                      <Text
                        style={[
                          styles.behTxt,
                          config.lunchFixedBehavior === FIXED_LUNCH_BEHAVIORS.SPLIT_AT_TIME && { color: '#FFFFFF' },
                        ]}
                      >
                        지정 시각에 중단 → 오후 재개
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.behBtn,
                        config.lunchFixedBehavior === FIXED_LUNCH_BEHAVIORS.FINISH_CURRENT && styles.behBtnOn,
                      ]}
                      onPress={() => patchConfig({ lunchFixedBehavior: FIXED_LUNCH_BEHAVIORS.FINISH_CURRENT })}
                    >
                      <Text
                        style={[
                          styles.behTxt,
                          config.lunchFixedBehavior === FIXED_LUNCH_BEHAVIORS.FINISH_CURRENT && { color: '#FFFFFF' },
                        ]}
                      >
                        해당 경기 종료 직후 점심
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              <Text style={[styles.smallLabel, { marginTop: 10 }]}>하단 안내 문구 (선택)</Text>
              <TextInput
                style={styles.textInput}
                value={config.noticeNote || ''}
                onChangeText={(v) => patchConfig({ noticeNote: v })}
                placeholder="예: ※ 현장 경기 진행 상황에 따라 시간표가 일부 변동될 수 있습니다."
              />
            </View>

            {/* ==================== 4. 실시간 자동 생성 시간표 미리보기 ==================== */}
            <View style={styles.previewCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.previewTitle}>📋 자동 생성 시간표 미리보기</Text>
                <Text style={styles.previewMeta}>
                  {timeline.startTime} ~ {timeline.endTime} ({formatDurationKorean(timeline.totalDurationMin)})
                </Text>
              </View>
              {Boolean(timeline.lunchSummaryText) && timeline.lunchMode !== LUNCH_MODES.NONE && (
                <View style={styles.previewLunchBanner}>
                  <Text style={styles.previewLunchTxt}>{timeline.lunchSummaryText}</Text>
                </View>
              )}
              {timeline.rows.map((row) => (
                <View
                  key={row.id}
                  style={[
                    styles.previewRow,
                    row.isLunch && styles.previewRowLunch,
                  ]}
                >
                  <View style={styles.previewTimeCol}>
                    <Text style={[styles.previewTimeTxt, row.isLunch && { color: '#B45309' }]}>
                      {row.startTime}~{row.endTime}
                    </Text>
                    <Text style={styles.previewDurTxt}>{row.durationMin}분</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.previewItemTitle, row.isLunch && { color: '#92400E' }]}>
                      {row.icon} {row.title}
                    </Text>
                    {Boolean(row.subLabel || row.note) && (
                      <Text style={styles.previewItemSub}>
                        {[row.subLabel, row.note].filter(Boolean).join(' · ')}
                      </Text>
                    )}
                  </View>
                </View>
              ))}
            </View>
          </ScrollView>

          {/* 하단 버튼 바 */}
          <View style={styles.footer}>
            {Boolean(initialSchedule?.items?.length) && (
              <TouchableOpacity
                disabled={saving}
                style={styles.delBtn}
                onPress={handleDeleteSchedule}
              >
                <Text style={styles.delBtnTxt}>삭제</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity disabled={saving} style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnTxt}>취소</Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={saving}
              style={[styles.saveBtn, saving && { opacity: 0.65 }]}
              onPress={handleSavePress}
            >
              <Text style={styles.saveBtnTxt}>
                {saving ? '저장 중...' : '✅ 대회현황에 시간표 저장'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#F1F5F9',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    maxHeight: '94%',
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0F172A',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    gap: 10,
  },
  headerTitle: { fontSize: 16.5, fontWeight: '900', color: '#FFFFFF' },
  headerSub: { fontSize: 11.5, color: '#CBD5E1', marginTop: 2 },
  closeIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeIconTxt: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },

  body: { padding: 14 },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  secTitle: { fontSize: 15, fontWeight: '900', color: '#0F172A', marginBottom: 10 },
  smallLabel: { fontSize: 12, fontWeight: '800', color: '#334155', marginBottom: 5 },
  tinyLabel: { fontSize: 11.5, fontWeight: '700', color: '#475569', marginBottom: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },

  timeControlRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  stepBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: '#E2E8F0',
  },
  stepBtnTxt: { fontSize: 12.5, fontWeight: '800', color: '#1E293B' },
  timeInput: {
    width: 96,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '900',
    color: '#1E3A8A',
    backgroundColor: '#EFF6FF',
    borderWidth: 1.5,
    borderColor: '#93C5FD',
    borderRadius: 10,
    paddingVertical: 7,
  },

  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  chipOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  chipTxt: { fontSize: 12, fontWeight: '700', color: '#475569' },
  chipTxtOn: { color: '#FFFFFF', fontWeight: '800' },

  presetBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
  },
  presetBtnTxt: { fontSize: 11.5, fontWeight: '800', color: '#1D4ED8' },

  itemCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
  },
  itemTopRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  orderNumPill: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#1E3A8A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderNumTxt: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  itemTitleInput: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  miniMoveBtn: {
    width: 26,
    height: 26,
    borderRadius: 6,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniMoveTxt: { fontSize: 10, fontWeight: '800', color: '#334155' },
  miniDelBtn: {
    width: 26,
    height: 26,
    borderRadius: 6,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniDelTxt: { fontSize: 11, fontWeight: '800', color: '#DC2626' },

  tourneyBox: {
    marginTop: 6,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 9,
    padding: 9,
  },
  tourneyBoxTitle: { fontSize: 12, fontWeight: '800', color: '#1E3A8A', marginBottom: 4, flex: 1 },
  splitBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  splitBtnTxt: { fontSize: 10.5, fontWeight: '800', color: '#1D4ED8' },
  miniChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  miniChipOn: { backgroundColor: '#1D4ED8', borderColor: '#1D4ED8' },
  miniChipTeal: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  miniChipTxt: { fontSize: 11, fontWeight: '700', color: '#334155' },
  miniChipTxtOn: { color: '#FFFFFF', fontWeight: '800' },

  durStepBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#E2E8F0',
  },
  durStepTxt: { fontSize: 11, fontWeight: '800', color: '#0F172A' },
  durVal: { minWidth: 42, textAlign: 'center', fontSize: 12.5, fontWeight: '900', color: '#1D4ED8' },

  noteInput: {
    marginTop: 7,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12,
    color: '#334155',
  },
  addChip: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#5EEAD4',
  },
  addChipTxt: { fontSize: 11.5, fontWeight: '800', color: '#0F766E' },

  morningHint: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    padding: 8,
    marginBottom: 8,
  },
  lunchModeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    marginBottom: 7,
  },
  lunchModeCardOn: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  lunchModeTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  lunchModeDesc: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  radioMark: { fontSize: 17, fontWeight: '900', color: '#94A3B8' },

  lunchDetailBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
  },
  anchorChip: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  anchorChipOn: { backgroundColor: '#D97706', borderColor: '#D97706' },
  anchorChipTxt: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  anchorChipTxtOn: { color: '#FFFFFF', fontWeight: '800' },

  behBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
  },
  behBtnOn: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  behTxt: { fontSize: 11.5, fontWeight: '800', color: '#334155', textAlign: 'center' },

  textInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
  },

  previewCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#93C5FD',
  },
  previewTitle: { fontSize: 14.5, fontWeight: '900', color: '#1E3A8A' },
  previewMeta: { fontSize: 12, fontWeight: '800', color: '#2563EB' },
  previewLunchBanner: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    padding: 8,
    marginTop: 8,
    marginBottom: 4,
  },
  previewLunchTxt: { fontSize: 12, fontWeight: '800', color: '#B45309' },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: '#F1F5F9',
  },
  previewRowLunch: {
    backgroundColor: '#FFFBEB',
    borderRadius: 8,
    paddingHorizontal: 8,
    marginVertical: 3,
    borderBottomWidth: 0,
  },
  previewTimeCol: { width: 92 },
  previewTimeTxt: { fontSize: 12.5, fontWeight: '900', color: '#1D4ED8' },
  previewDurTxt: { fontSize: 10.5, color: '#64748B', fontWeight: '700' },
  previewItemTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  previewItemSub: { fontSize: 11.5, color: '#64748B', marginTop: 2 },

  footer: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
  },
  delBtn: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    alignItems: 'center',
  },
  delBtnTxt: { fontSize: 13, fontWeight: '800', color: '#DC2626' },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
  },
  cancelBtnTxt: { fontSize: 14, fontWeight: '800', color: '#334155' },
  saveBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#1D4ED8',
    alignItems: 'center',
  },
  saveBtnTxt: { fontSize: 14.5, fontWeight: '800', color: '#FFFFFF' },
});
