// src/team/TeamFormatBuilder.js
// v15.1 단체전 경기 구성(몇단 몇복 · 순서 직접 배치) + 승패제/승점제(단식·복식 차등 배점) 공용 빌더

import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import {
  TEAM_MATCH_FORMATS,
  TEAM_SCORING_MODES,
  resolveTeamFormatMeta,
  buildSlotsFromCounts,
  getQuickOrderPatterns,
  formatSlotsShortText,
  matchPresetFormatId,
} from './teamDivisionUtils';

const QUICK_PRESETS = [
  { id: 'BO3_SSS', short: '단-단-단' },
  { id: 'BO3_SSD', short: '단-단-복' },
  { id: 'BO3_SDS', short: '단-복-단' },
  { id: 'BO5_SSDSS', short: '단-단-복-단-단' },
  { id: 'BO5_SSSSS', short: '5단식' },
  { id: 'BO5_SDSDS', short: '단-복-단-복-단' },
];

export default function TeamFormatBuilder({
  teamConfig,
  onChange,
  compact = false,
}) {
  const meta = resolveTeamFormatMeta(teamConfig);
  const {
    slots,
    singlesCount,
    doublesCount,
    scoringMode,
    singlesPoints,
    doublesPoints,
    totalPossiblePoints,
    winTarget,
  } = meta;

  const isPointsMode = scoringMode === TEAM_SCORING_MODES.POINTS;
  const quickOrders = getQuickOrderPatterns(singlesCount, doublesCount);

  const commitSlots = (nextSlots) => {
    const clean = (nextSlots || []).slice(0, 9);
    if (clean.length === 0) return;
    onChange?.({
      customSlots: clean,
      formatId: matchPresetFormatId(clean),
    });
  };

  const handleAdjustCount = (type, delta) => {
    const nextS = type === 'singles' ? Math.max(0, Math.min(7, singlesCount + delta)) : singlesCount;
    const nextD = type === 'doubles' ? Math.max(0, Math.min(5, doublesCount + delta)) : doublesCount;
    if (nextS + nextD < 1 || nextS + nextD > 9) return;
    commitSlots(buildSlotsFromCounts(nextS, nextD, slots));
  };

  const handleToggleSlot = (idx) => {
    const next = slots.map((t, i) => (i === idx ? (t === 'doubles' ? 'singles' : 'doubles') : t));
    commitSlots(next);
  };

  const handleMoveSlot = (idx, dir) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= slots.length) return;
    const next = [...slots];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    commitSlots(next);
  };

  const handleSelectScoringMode = (nextMode) => {
    if (nextMode === TEAM_SCORING_MODES.POINTS) {
      onChange?.({
        scoringMode: TEAM_SCORING_MODES.POINTS,
        singlesPoints: Number(teamConfig?.singlesPoints) || 1,
        doublesPoints: Number(teamConfig?.doublesPoints) || 2,
        stopOnDecided: false,
      });
    } else {
      onChange?.({
        scoringMode: TEAM_SCORING_MODES.WIN_LOSS,
        singlesPoints: 1,
        doublesPoints: 1,
        stopOnDecided: true,
      });
    }
  };

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      <Text style={styles.sectionLabel}>① 경기 구성 빠른 선택 (또는 아래에서 직접 구성)</Text>
      <View style={styles.chipRow}>
        {QUICK_PRESETS.map((p) => {
          const fmt = TEAM_MATCH_FORMATS[p.id];
          const active = fmt && fmt.slots.join(',') === slots.join(',');
          return (
            <TouchableOpacity
              key={p.id}
              style={[styles.presetChip, active && styles.presetChipOn]}
              onPress={() => commitSlots([...fmt.slots])}
            >
              <Text style={[styles.presetChipTxt, active && styles.presetChipTxtOn]}>
                {p.short}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text style={[styles.sectionLabel, { marginTop: 10 }]}>
        ② 몇 단 · 몇 복 직접 구성 (총 {slots.length}경기 · 최대 9경기)
      </Text>
      <View style={styles.stepperGrid}>
        <View style={styles.stepperCard}>
          <Text style={styles.stepperTitle}>단식 수</Text>
          <View style={styles.stepperControls}>
            <TouchableOpacity
              style={[styles.stepBtn, (singlesCount <= 0 || slots.length <= 1) && styles.stepBtnDis]}
              disabled={singlesCount <= 0 || slots.length <= 1}
              onPress={() => handleAdjustCount('singles', -1)}
            >
              <Text style={styles.stepBtnTxt}>-</Text>
            </TouchableOpacity>
            <Text style={styles.stepVal}>{singlesCount}단</Text>
            <TouchableOpacity
              style={[styles.stepBtn, (singlesCount >= 7 || slots.length >= 9) && styles.stepBtnDis]}
              disabled={singlesCount >= 7 || slots.length >= 9}
              onPress={() => handleAdjustCount('singles', 1)}
            >
              <Text style={styles.stepBtnTxt}>+</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.stepperCard}>
          <Text style={styles.stepperTitle}>복식 수</Text>
          <View style={styles.stepperControls}>
            <TouchableOpacity
              style={[styles.stepBtn, (doublesCount <= 0 || slots.length <= 1) && styles.stepBtnDis]}
              disabled={doublesCount <= 0 || slots.length <= 1}
              onPress={() => handleAdjustCount('doubles', -1)}
            >
              <Text style={styles.stepBtnTxt}>-</Text>
            </TouchableOpacity>
            <Text style={[styles.stepVal, { color: '#7C3AED' }]}>{doublesCount}복</Text>
            <TouchableOpacity
              style={[styles.stepBtn, (doublesCount >= 5 || slots.length >= 9) && styles.stepBtnDis]}
              disabled={doublesCount >= 5 || slots.length >= 9}
              onPress={() => handleAdjustCount('doubles', 1)}
            >
              <Text style={styles.stepBtnTxt}>+</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <Text style={[styles.sectionLabel, { marginTop: 10 }]}>
        ③ 경기 순서 배치 (패턴 선택 또는 ◀▶ 이동 · 탭하여 단/복 전환)
      </Text>
      {quickOrders.length > 1 && (
        <View style={[styles.chipRow, { marginBottom: 6 }]}>
          {quickOrders.map((pat, pIdx) => {
            const isSame = pat.join(',') === slots.join(',');
            return (
              <TouchableOpacity
                key={`ord-${pIdx}`}
                style={[styles.orderPatChip, isSame && styles.orderPatChipOn]}
                onPress={() => commitSlots(pat)}
              >
                <Text style={[styles.orderPatTxt, isSame && styles.orderPatTxtOn]}>
                  {formatSlotsShortText(pat)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      <View style={styles.slotsWrap}>
        {slots.map((slotType, idx) => {
          const isDbl = slotType === 'doubles';
          const pt = isPointsMode ? (isDbl ? doublesPoints : singlesPoints) : 1;
          return (
            <View
              key={`slot-${idx}`}
              style={[styles.slotCard, isDbl ? styles.slotCardDbl : styles.slotCardSgl]}
            >
              <Text style={styles.slotOrderTxt}>{idx + 1}경기</Text>
              <TouchableOpacity
                style={[styles.slotTypeBadge, isDbl ? styles.slotTypeDbl : styles.slotTypeSgl]}
                onPress={() => handleToggleSlot(idx)}
              >
                <Text style={styles.slotTypeTxt}>
                  {isDbl ? '복식' : '단식'}
                  {isPointsMode ? ` (${pt}점)` : ''}
                </Text>
              </TouchableOpacity>
              <View style={styles.slotMoveRow}>
                <TouchableOpacity
                  disabled={idx === 0}
                  style={[styles.moveBtn, idx === 0 && styles.moveBtnDis]}
                  onPress={() => handleMoveSlot(idx, -1)}
                >
                  <Text style={styles.moveBtnTxt}>◀</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={idx === slots.length - 1}
                  style={[styles.moveBtn, idx === slots.length - 1 && styles.moveBtnDis]}
                  onPress={() => handleMoveSlot(idx, 1)}
                >
                  <Text style={styles.moveBtnTxt}>▶</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })}
      </View>

      <Text style={[styles.sectionLabel, { marginTop: 12 }]}>④ 승부 집계 방식 (승패제 / 승점제)</Text>
      <View style={styles.modeRow}>
        <TouchableOpacity
          style={[styles.modeBtn, !isPointsMode && styles.modeBtnActiveBlue]}
          onPress={() => handleSelectScoringMode(TEAM_SCORING_MODES.WIN_LOSS)}
        >
          <Text style={[styles.modeBtnTitle, !isPointsMode && { color: '#FFFFFF' }]}>
            🏆 승패제 (기본)
          </Text>
          <Text style={[styles.modeBtnSub, !isPointsMode && { color: '#DBEAFE' }]}>
            단·복 동일 1승 · 과반 선승
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.modeBtn, isPointsMode && styles.modeBtnActiveTeal]}
          onPress={() => handleSelectScoringMode(TEAM_SCORING_MODES.POINTS)}
        >
          <Text style={[styles.modeBtnTitle, isPointsMode && { color: '#FFFFFF' }]}>
            ⭐ 승점제 (단·복 배점)
          </Text>
          <Text style={[styles.modeBtnSub, isPointsMode && { color: '#CCFBF1' }]}>
            단식·복식 점수 차등 부여
          </Text>
        </TouchableOpacity>
      </View>

      {isPointsMode && (
        <View style={styles.pointsBox}>
          <Text style={styles.pointsBoxTitle}>⭐ 단식 · 복식 승리 배점 설정</Text>
          <View style={styles.stepperGrid}>
            <View style={styles.stepperCard}>
              <Text style={styles.stepperTitle}>단식 1승 배점</Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  style={[styles.stepBtn, singlesPoints <= 1 && styles.stepBtnDis]}
                  disabled={singlesPoints <= 1}
                  onPress={() => onChange?.({ singlesPoints: Math.max(1, singlesPoints - 1) })}
                >
                  <Text style={styles.stepBtnTxt}>-</Text>
                </TouchableOpacity>
                <Text style={styles.stepVal}>{singlesPoints}점</Text>
                <TouchableOpacity
                  style={[styles.stepBtn, singlesPoints >= 5 && styles.stepBtnDis]}
                  disabled={singlesPoints >= 5}
                  onPress={() => onChange?.({ singlesPoints: Math.min(5, singlesPoints + 1) })}
                >
                  <Text style={styles.stepBtnTxt}>+</Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.stepperCard}>
              <Text style={styles.stepperTitle}>복식 1승 배점</Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  style={[styles.stepBtn, doublesPoints <= 1 && styles.stepBtnDis]}
                  disabled={doublesPoints <= 1}
                  onPress={() => onChange?.({ doublesPoints: Math.max(1, doublesPoints - 1) })}
                >
                  <Text style={styles.stepBtnTxt}>-</Text>
                </TouchableOpacity>
                <Text style={[styles.stepVal, { color: '#7C3AED' }]}>{doublesPoints}점</Text>
                <TouchableOpacity
                  style={[styles.stepBtn, doublesPoints >= 5 && styles.stepBtnDis]}
                  disabled={doublesPoints >= 5}
                  onPress={() => onChange?.({ doublesPoints: Math.min(5, doublesPoints + 1) })}
                >
                  <Text style={styles.stepBtnTxt}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
          <Text style={styles.pointsHint}>
            • 각 경기 승리 시 단식 {singlesPoints}점, 복식 {doublesPoints}점이 합산되며, 조별 순위는 누적 획득 승점 순으로 산정됩니다.
          </Text>
        </View>
      )}

      <View style={styles.summaryBar}>
        <Text style={styles.summaryTxt}>
          📋 적용 구성: {meta.label}
          {isPointsMode ? ` · 총 ${totalPossiblePoints}점 (${winTarget}점 이상 승리)` : ''}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    marginVertical: 8,
  },
  wrapCompact: { padding: 10, marginVertical: 6 },
  sectionLabel: { fontSize: 12, fontWeight: '800', color: '#334155', marginBottom: 6 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  presetChipOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  presetChipTxt: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  presetChipTxtOn: { color: '#FFFFFF' },
  stepperGrid: { flexDirection: 'row', gap: 8 },
  stepperCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  stepperTitle: { fontSize: 11.5, fontWeight: '700', color: '#475569', marginBottom: 5 },
  stepperControls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnDis: { opacity: 0.4 },
  stepBtnTxt: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  stepVal: { minWidth: 38, textAlign: 'center', fontSize: 14, fontWeight: '900', color: '#1D4ED8' },
  orderPatChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#93C5FD',
    backgroundColor: '#EFF6FF',
  },
  orderPatChipOn: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  orderPatTxt: { fontSize: 11.5, fontWeight: '800', color: '#1D4ED8' },
  orderPatTxtOn: { color: '#FFFFFF' },
  slotsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  slotCard: {
    minWidth: 74,
    borderRadius: 10,
    borderWidth: 1,
    padding: 6,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  slotCardSgl: { borderColor: '#BFDBFE' },
  slotCardDbl: { borderColor: '#DDD6FE', backgroundColor: '#FAF5FF' },
  slotOrderTxt: { fontSize: 10.5, fontWeight: '700', color: '#64748B', marginBottom: 3 },
  slotTypeBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, marginBottom: 4 },
  slotTypeSgl: { backgroundColor: '#2563EB' },
  slotTypeDbl: { backgroundColor: '#7C3AED' },
  slotTypeTxt: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  slotMoveRow: { flexDirection: 'row', gap: 4 },
  moveBtn: {
    width: 24,
    height: 22,
    borderRadius: 5,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveBtnDis: { opacity: 0.3 },
  moveBtnTxt: { fontSize: 10, fontWeight: '800', color: '#334155' },
  modeRow: { flexDirection: 'row', gap: 8 },
  modeBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
  },
  modeBtnActiveBlue: { backgroundColor: '#1D4ED8', borderColor: '#1D4ED8' },
  modeBtnActiveTeal: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  modeBtnTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  modeBtnSub: { fontSize: 10.5, color: '#64748B', marginTop: 2 },
  pointsBox: {
    marginTop: 8,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: 10,
    padding: 10,
  },
  pointsBoxTitle: { fontSize: 12, fontWeight: '800', color: '#0F766E', marginBottom: 6 },
  pointsHint: { fontSize: 11, color: '#115E59', marginTop: 6, lineHeight: 16 },
  summaryBar: {
    marginTop: 10,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  summaryTxt: { fontSize: 12, fontWeight: '800', color: '#1E3A8A' },
});
