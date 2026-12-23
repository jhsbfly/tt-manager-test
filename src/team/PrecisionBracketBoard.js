// src/team/PrecisionBracketBoard.js
// 개인전·단체전 공용 정밀 토너먼트 브래킷 보드
// - 정확한 직각 합류 연결선(┐ ┘ → ─) + 승자 경로 테마색 하이라이트
// - 75% / 100% / 125% 배율 전환 & 라운드 빠른 이동 칩 (16강 · 8강 · 4강 · 결승)
// - react-native-svg 없이 순수 View 좌표로 웹·모바일·html2canvas 이미지 저장·인쇄 100% 호환

import React, { useState, useRef, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from 'react-native';

// 단체전 팀명에서 예선 순위 출처 "(5조 1위)" 등을 분리해 깔끔한 보조 태그로 축약
// 개인전 부수 표기 "홍길동(3)" 등은 건드리지 않음
export function splitTeamOriginTag(rawName) {
  const s = String(rawName || '').trim();
  if (!s) return { main: '', sub: '' };
  const m = s.match(/^(.+?)\s*\(([^()]*조\s*\d+위|[^()]*풀리그\s*\d+위|[^()]*시드[^()]*)\)\s*$/);
  if (m) {
    return {
      main: m[1].trim(),
      sub: m[2].replace(/\s+/g, '').trim(),
    };
  }
  return { main: s, sub: '' };
}

const ZOOM_OPTIONS = [
  { val: 0.75, label: '75%' },
  { val: 1, label: '100%' },
  { val: 1.25, label: '125%' },
];

export default function PrecisionBracketBoard({
  rounds = [],
  themeColor = '#1E3A8A',
  themeSoftBg = '#EFF6FF',
  themeSoftBorder = '#BFDBFE',
  isTeam = false,
  tournamentTitle = '',
  eventLabel = '',
  bracketTitle = '',
  championName = '',
  championMembers = '',
  captureRef = null,
}) {
  const [zoom, setZoom] = useState(1);
  const hScrollRef = useRef(null);

  const safeRounds = Array.isArray(rounds) ? rounds : [];
  const firstCount = Math.max(1, safeRounds[0]?.matches?.length || 1);

  const hasMemberMeta = useMemo(
    () =>
      Boolean(
        isTeam &&
          safeRounds.some((r) =>
            (r?.matches || []).some((m) => Boolean(m?.p1Members || m?.p2Members))
          )
      ),
    [isTeam, safeRounds]
  );

  const metrics = useMemo(() => {
    const cardW = Math.round((isTeam ? (hasMemberMeta ? 304 : 202) : 174) * zoom);
    const cardH = Math.round((hasMemberMeta ? 90 : 70) * zoom);
    const baseSlotH = Math.round((hasMemberMeta ? 110 : 92) * zoom);
    const connW = Math.round(44 * zoom);
    const colStride = cardW + connW;
    const totalBodyH = firstCount * baseSlotH;
    const championGap = championName ? Math.round(30 * zoom) : 0;
    const championW = championName ? Math.round((hasMemberMeta ? 212 : 156) * zoom) : 0;
    const totalBoardW =
      safeRounds.length * cardW +
      Math.max(0, safeRounds.length - 1) * connW +
      championGap +
      championW;

    return {
      cardW,
      cardH,
      baseSlotH,
      connW,
      colStride,
      totalBodyH,
      championGap,
      championW,
      totalBoardW,
      fontMain: Math.max(10, Math.round(12.5 * zoom)),
      fontMembers: Math.max(9, Math.round(10.5 * zoom)),
      fontSub: Math.max(8.5, Math.round(9.5 * zoom)),
      fontScore: Math.max(10, Math.round(12 * zoom)),
      fontLock: Math.max(8, Math.round(8.5 * zoom)),
      padH: Math.max(6, Math.round(9 * zoom)),
      radius: Math.max(7, Math.round(10 * zoom)),
    };
  }, [isTeam, hasMemberMeta, zoom, firstCount, safeRounds.length, championName]);

  const handleJumpToRound = (rIdx) => {
    const targetX = Math.max(0, rIdx * metrics.colStride - 12);
    hScrollRef.current?.scrollTo?.({ x: targetX, animated: true });
  };

  if (safeRounds.length === 0) return null;

  const finalRoundIdx = safeRounds.length - 1;
  const finalMatch = safeRounds[finalRoundIdx]?.matches?.[0] || null;
  const finalCenterY = metrics.totalBodyH / 2;

  return (
    <View style={{ flex: 1, backgroundColor: '#F1F5F9' }}>
      {/* 상단 브래킷 컨트롤 툴바: 라운드 빠른 이동 칩 + 75%/100%/125% 배율 (이미지 저장 영역 밖) */}
      <View style={styles.toolbar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.roundJumpList}
        >
          {safeRounds.map((rnd, rIdx) => (
            <TouchableOpacity
              key={`jump-${rIdx}`}
              style={[
                styles.jumpChip,
                { backgroundColor: themeSoftBg, borderColor: themeSoftBorder },
              ]}
              onPress={() => handleJumpToRound(rIdx)}
            >
              <Text style={[styles.jumpChipTxt, { color: themeColor }]}>
                {rnd.roundName}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <View style={styles.zoomGroup}>
          {ZOOM_OPTIONS.map((opt) => {
            const on = zoom === opt.val;
            return (
              <TouchableOpacity
                key={`z-${opt.val}`}
                style={[
                  styles.zoomBtn,
                  on && { backgroundColor: themeColor, borderColor: themeColor },
                ]}
                onPress={() => setZoom(opt.val)}
              >
                <Text style={[styles.zoomTxt, on && styles.zoomTxtOn]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* 스크롤 가능한 정밀 토너먼트 보드 */}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
        <ScrollView
          ref={hScrollRef}
          horizontal
          showsHorizontalScrollIndicator
          contentContainerStyle={{ padding: 16, paddingBottom: 110 }}
        >
          <View
            ref={captureRef}
            collapsable={false}
            style={[styles.boardCard, { minWidth: metrics.totalBoardW + 40 }]}
          >
            {/* 보드 상단 제목 헤더 (이미지 저장·인쇄 시 자동 포함) */}
            {(Boolean(tournamentTitle) || Boolean(eventLabel) || Boolean(bracketTitle)) && (
              <View style={styles.boardHeader}>
                {Boolean(tournamentTitle) && (
                  <Text style={styles.boardTourneyTitle}>🏆 {tournamentTitle}</Text>
                )}
                {Boolean(eventLabel) && (
                  <Text style={[styles.boardEventTitle, { color: themeColor }]}>
                    🏓 {eventLabel}
                  </Text>
                )}
                {Boolean(bracketTitle) && (
                  <View
                    style={[
                      styles.boardMainBadge,
                      { backgroundColor: themeSoftBg, borderColor: themeSoftBorder },
                    ]}
                  >
                    <Text style={[styles.boardMainBadgeTxt, { color: themeColor }]}>
                      {bracketTitle}
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* 라운드 헤더 행 */}
            <View style={{ flexDirection: 'row', marginBottom: Math.round(12 * zoom) }}>
              {safeRounds.map((rnd, rIdx) => (
                <View
                  key={`rh-${rIdx}`}
                  style={{
                    width: metrics.cardW,
                    marginRight: rIdx < safeRounds.length - 1 ? metrics.connW : 0,
                    alignItems: 'center',
                  }}
                >
                  <View
                    style={[
                      styles.roundHeaderPill,
                      {
                        backgroundColor: rIdx === finalRoundIdx ? themeColor : themeSoftBg,
                        borderColor: rIdx === finalRoundIdx ? themeColor : themeSoftBorder,
                        width: '100%',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.roundHeaderTxt,
                        {
                          color: rIdx === finalRoundIdx ? '#FFFFFF' : themeColor,
                          fontSize: Math.max(11, Math.round(13 * zoom)),
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {rnd.roundName}
                    </Text>
                  </View>
                </View>
              ))}
              {Boolean(championName) && (
                <View
                  style={{
                    width: metrics.championW,
                    marginLeft: metrics.championGap,
                    alignItems: 'center',
                  }}
                >
                  <View
                    style={[
                      styles.roundHeaderPill,
                      { backgroundColor: '#FEF3C7', borderColor: '#FCD34D', width: '100%' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.roundHeaderTxt,
                        { color: '#92400E', fontSize: Math.max(11, Math.round(13 * zoom)) },
                      ]}
                    >
                      🏆 우승
                    </Text>
                  </View>
                </View>
              )}
            </View>

            {/* 좌표 기반 브래킷 캔버스 (연결선 + 매치 카드 + 우승 배지) */}
            <View
              style={{
                position: 'relative',
                width: metrics.totalBoardW,
                height: metrics.totalBodyH,
              }}
            >
              {/* 1) 직각 합류 연결선 레이어 (┐ ┘ → ─) + 승자 경로 하이라이트 */}
              {safeRounds.slice(0, -1).map((rnd, rIdx) => {
                const curMatches = rnd.matches || [];
                const nextMatches = safeRounds[rIdx + 1]?.matches || [];
                const curSlotH = metrics.totalBodyH / Math.max(1, curMatches.length);
                const nextSlotH = metrics.totalBodyH / Math.max(1, nextMatches.length);
                const xStart = rIdx * metrics.colStride + metrics.cardW;
                const xEnd = (rIdx + 1) * metrics.colStride;
                const xMid = xStart + Math.round(metrics.connW / 2);

                return nextMatches.map((nextM, k) => {
                  const topM = curMatches[2 * k];
                  const botM = curMatches[2 * k + 1];
                  const topVis = Boolean(topM && !topM.isEmptyHidden);
                  const botVis = Boolean(botM && !botM.isEmptyHidden);
                  if (!topVis && !botVis) return null;

                  const yTop = (2 * k + 0.5) * curSlotH;
                  const yBot = (2 * k + 1.5) * curSlotH;
                  const yMid = (k + 0.5) * nextSlotH;

                  const topActive = Boolean(topVis && topM.winnerSide);
                  const botActive = Boolean(botVis && botM.winnerSide);
                  const stemActive = Boolean(topActive || botActive || nextM?.winnerSide);

                  const topThick = topActive ? 2.5 : 1.5;
                  const botThick = botActive ? 2.5 : 1.5;
                  const stemThick = stemActive ? 2.5 : 1.5;

                  const topColor = topActive ? themeColor : '#CBD5E1';
                  const botColor = botActive ? themeColor : '#CBD5E1';
                  const stemColor = stemActive ? themeColor : '#CBD5E1';

                  return (
                    <React.Fragment key={`conn-${rIdx}-${k}`}>
                      {/* 위쪽 경기 → 중앙 세로선 */}
                      {topVis && (
                        <>
                          <View
                            pointerEvents="none"
                            style={{
                              position: 'absolute',
                              left: xStart,
                              top: yTop - topThick / 2,
                              width: xMid - xStart + topThick / 2,
                              height: topThick,
                              backgroundColor: topColor,
                              zIndex: topActive ? 2 : 1,
                            }}
                          />
                          <View
                            pointerEvents="none"
                            style={{
                              position: 'absolute',
                              left: xMid - topThick / 2,
                              top: yTop - topThick / 2,
                              width: topThick,
                              height: Math.max(0, yMid - yTop) + topThick,
                              backgroundColor: topColor,
                              zIndex: topActive ? 2 : 1,
                            }}
                          />
                        </>
                      )}

                      {/* 아래쪽 경기 → 중앙 세로선 */}
                      {botVis && (
                        <>
                          <View
                            pointerEvents="none"
                            style={{
                              position: 'absolute',
                              left: xStart,
                              top: yBot - botThick / 2,
                              width: xMid - xStart + botThick / 2,
                              height: botThick,
                              backgroundColor: botColor,
                              zIndex: botActive ? 2 : 1,
                            }}
                          />
                          <View
                            pointerEvents="none"
                            style={{
                              position: 'absolute',
                              left: xMid - botThick / 2,
                              top: yMid - botThick / 2,
                              width: botThick,
                              height: Math.max(0, yBot - yMid) + botThick,
                              backgroundColor: botColor,
                              zIndex: botActive ? 2 : 1,
                            }}
                          />
                        </>
                      )}

                      {/* 합류 지점 → 다음 라운드 카드 왼쪽 중앙 */}
                      <View
                        pointerEvents="none"
                        style={{
                          position: 'absolute',
                          left: xMid - stemThick / 2,
                          top: yMid - stemThick / 2,
                          width: xEnd - xMid + stemThick / 2,
                          height: stemThick,
                          backgroundColor: stemColor,
                          zIndex: stemActive ? 2 : 1,
                        }}
                      />
                    </React.Fragment>
                  );
                });
              })}

              {/* 결승 → 우승 트로피 연결선 & 카드 */}
              {Boolean(championName) && finalMatch && (
                <>
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: finalRoundIdx * metrics.colStride + metrics.cardW,
                      top: finalCenterY - 1.25,
                      width: metrics.championGap,
                      height: 2.5,
                      backgroundColor: '#D97706',
                      zIndex: 2,
                    }}
                  />
                  <View
                    style={[
                      styles.championCard,
                      {
                        position: 'absolute',
                        left: finalRoundIdx * metrics.colStride + metrics.cardW + metrics.championGap,
                        top: finalCenterY - Math.round(metrics.cardH * 0.48),
                        width: metrics.championW,
                        height: Math.round(metrics.cardH * 0.96),
                        borderRadius: metrics.radius,
                      },
                    ]}
                  >
                    <Text style={{ fontSize: Math.max(10, Math.round(11 * zoom)), fontWeight: '800', color: '#B45309' }}>
                      🏆 CHAMPION
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: Math.max(12, Math.round(14 * zoom)),
                        fontWeight: '800',
                        color: '#78350F',
                        marginTop: 2,
                      }}
                    >
                      {splitTeamOriginTag(championName).main}
                    </Text>
                    {Boolean(championMembers) && (
                      <Text
                        numberOfLines={2}
                        style={{
                          fontSize: Math.max(9, Math.round(10.5 * zoom)),
                          fontWeight: '600',
                          color: '#92400E',
                          textAlign: 'center',
                          marginTop: 2,
                        }}
                      >
                        {championMembers}
                      </Text>
                    )}
                  </View>
                </>
              )}

              {/* 2) 매치 카드 레이어 */}
              {safeRounds.map((rnd, rIdx) => {
                const curMatches = rnd.matches || [];
                const slotH = metrics.totalBodyH / Math.max(1, curMatches.length);
                const cardLeft = rIdx * metrics.colStride;

                return curMatches.map((m, mIdx) => {
                  if (!m || m.isEmptyHidden) return null;
                  const centerY = (mIdx + 0.5) * slotH;
                  const cardTop = centerY - metrics.cardH / 2;
                  const p1Win = m.winnerSide === 'A';
                  const p2Win = m.winnerSide === 'B';
                  const showScores =
                    !m.isBye &&
                    ((m.s1 !== null && m.s1 !== undefined && String(m.s1) !== '') ||
                      (m.s2 !== null && m.s2 !== undefined && String(m.s2) !== ''));

                  const cornerBadgeText = m.isBye
                    ? '부전승'
                    : m.lockLabel
                    ? m.lockLabel
                    : m.isLocked
                    ? '🔒'
                    : '';

                  const renderSlot = (name, members, sub, score, isWin, isMuted) => (
                    <View
                      style={[
                        styles.slotRow,
                        {
                          paddingHorizontal: metrics.padH,
                          paddingVertical: hasMemberMeta ? Math.max(2, Math.round(3 * zoom)) : 0,
                          backgroundColor: isWin ? themeColor : '#FFFFFF',
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.slotNameWrap,
                          hasMemberMeta && styles.slotNameWrapMulti,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.slotName,
                            {
                              fontSize: metrics.fontMain,
                              color: isWin ? '#FFFFFF' : isMuted ? '#94A3B8' : '#0F172A',
                              fontWeight: isWin ? '800' : '600',
                            },
                          ]}
                        >
                          {name}
                        </Text>
                        {Boolean(members) && (
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.slotMembers,
                              {
                                fontSize: metrics.fontMembers,
                                color: isWin ? 'rgba(255,255,255,0.92)' : '#475569',
                              },
                            ]}
                          >
                            {members}
                          </Text>
                        )}
                        {Boolean(sub) && (
                          <View
                            style={[
                              styles.originTag,
                              isWin
                                ? { backgroundColor: 'rgba(255,255,255,0.22)' }
                                : { backgroundColor: '#F1F5F9' },
                            ]}
                          >
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.originTagTxt,
                                {
                                  fontSize: metrics.fontSub,
                                  color: isWin ? '#FFFFFF' : '#64748B',
                                },
                              ]}
                            >
                              {sub}
                            </Text>
                          </View>
                        )}
                      </View>
                      {showScores && !isMuted && (
                        <View
                          style={[
                            styles.scoreBadge,
                            isWin
                              ? { backgroundColor: 'rgba(255,255,255,0.24)' }
                              : { backgroundColor: '#F1F5F9' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.scoreBadgeTxt,
                              {
                                fontSize: metrics.fontScore,
                                color: isWin ? '#FFFFFF' : '#334155',
                              },
                            ]}
                          >
                            {score ?? '0'}
                          </Text>
                        </View>
                      )}
                    </View>
                  );

                  return (
                    <TouchableOpacity
                      key={m.id || `m-${rIdx}-${mIdx}`}
                      activeOpacity={0.82}
                      disabled={m.disabled}
                      onPress={m.onPress}
                      style={[
                        styles.matchCard,
                        {
                          position: 'absolute',
                          left: cardLeft,
                          top: cardTop,
                          width: metrics.cardW,
                          height: metrics.cardH,
                          borderRadius: metrics.radius,
                          borderColor: m.isMyMatch
                            ? '#2563EB'
                            : m.winnerSide && !m.isBye
                            ? themeColor
                            : '#CBD5E1',
                          borderWidth: m.isMyMatch ? 2 : m.winnerSide && !m.isBye ? 1.5 : 1,
                          borderStyle: m.isBye ? 'dashed' : 'solid',
                          opacity: m.isBye ? 0.78 : 1,
                          zIndex: 3,
                        },
                      ]}
                    >
                      {Boolean(m.tableLabel) && !m.isBye && (
                        <View
                          pointerEvents="none"
                          style={[
                            styles.tableChip,
                            m.tableStatus === 'calling'
                              ? { backgroundColor: '#EA580C' }
                              : m.tableStatus === 'playing'
                              ? { backgroundColor: '#2563EB' }
                              : { backgroundColor: '#E2E8F0' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.cornerChipTxt,
                              {
                                fontSize: metrics.fontLock,
                                color:
                                  m.tableStatus === 'calling' || m.tableStatus === 'playing'
                                    ? '#FFFFFF'
                                    : '#334155',
                              },
                            ]}
                          >
                            🏓 {m.tableLabel}
                          </Text>
                        </View>
                      )}

                      {Boolean(cornerBadgeText) && (
                        <View
                          pointerEvents="none"
                          style={[
                            styles.cornerChip,
                            m.isBye
                              ? { backgroundColor: '#E2E8F0' }
                              : m.isLocked
                              ? { backgroundColor: 'rgba(15, 23, 42, 0.78)' }
                              : { backgroundColor: '#FEF3C7', borderWidth: 1, borderColor: '#FCD34D' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.cornerChipTxt,
                              {
                                fontSize: metrics.fontLock,
                                color: m.isBye
                                  ? '#475569'
                                  : m.isLocked
                                  ? '#FFFFFF'
                                  : '#92400E',
                              },
                            ]}
                          >
                            {cornerBadgeText}
                          </Text>
                        </View>
                      )}

                      {renderSlot(m.p1Name, m.p1Members, m.p1Sub, m.s1, p1Win, m.p1Muted)}
                      <View style={styles.slotDivider} />
                      {renderSlot(m.p2Name, m.p2Members, m.p2Sub, m.s2, p2Win, m.p2Muted)}
                    </TouchableOpacity>
                  );
                });
              })}
            </View>
          </View>
        </ScrollView>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 7,
    gap: 8,
  },
  roundJumpList: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  jumpChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  jumpChipTxt: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  zoomGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  zoomBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  zoomTxt: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  zoomTxtOn: {
    color: '#FFFFFF',
  },

  boardCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 20,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  boardHeader: {
    marginBottom: 14,
    alignItems: 'flex-start',
  },
  boardTourneyTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 2,
  },
  boardEventTitle: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 6,
  },
  boardMainBadge: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  boardMainBadgeTxt: {
    fontSize: 15,
    fontWeight: '800',
  },

  roundHeaderPill: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
  },
  roundHeaderTxt: {
    fontWeight: '800',
  },

  matchCard: {
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  slotRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  slotNameWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  slotNameWrapMulti: {
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 4,
    rowGap: 2,
  },
  slotName: {
    flexShrink: 1,
  },
  slotMembers: {
    fontWeight: '500',
    maxWidth: '100%',
  },
  originTag: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    flexShrink: 0,
  },
  originTagTxt: {
    fontWeight: '700',
  },
  scoreBadge: {
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreBadgeTxt: {
    fontWeight: '800',
  },
  slotDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    width: '100%',
  },
  tableChip: {
    position: 'absolute',
    top: 2,
    left: 3,
    zIndex: 10,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  cornerChip: {
    position: 'absolute',
    top: 2,
    right: 3,
    zIndex: 10,
    borderRadius: 5,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  cornerChipTxt: {
    fontWeight: '700',
  },
  championCard: {
    backgroundColor: '#FFFBEB',
    borderWidth: 2,
    borderColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    shadowColor: '#D97706',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 6,
    elevation: 3,
  },
});
