// src/team/tournamentScheduleUtils.js
// v15.3 대회 진행 시간표 자동 계산 · 라운드별 분할 · 점심시간 4종 운영 · 공유 텍스트 엔진

export const LUNCH_MODES = {
  NONE: 'none',               // 점심시간 없음 (오후/야간/단시간 대회)
  SELF: 'self',               // 경기 중 자율 식사 (별도 중단 없음)
  AFTER_STAGE: 'after_stage', // 특정 경기(또는 토너먼트 라운드) 종료 후 점심시간 부여
  FIXED_TIME: 'fixed_time',   // 지정 시각(예: 12:00)으로 점심시간 부여
};

export const FIXED_LUNCH_BEHAVIORS = {
  SPLIT_AT_TIME: 'split_at_time',     // 지정 시각에 일시 중단 -> 점심 후 오후 재개
  FINISH_CURRENT: 'finish_current',   // 진행 중인 경기 종료 직후 점심 부여
};

export const TOURNEY_ROUND_OPTIONS = [
  { value: 64, label: '64강' },
  { value: 32, label: '32강' },
  { value: 16, label: '16강' },
  { value: 8, label: '8강' },
  { value: 4, label: '4강' },
  { value: 2, label: '결승' },
];

export const getTourneyRoundLabel = (val) => {
  const n = Number(val);
  if (n <= 2) return '결승';
  return `${n}강`;
};

export const getTourneyRoundSequence = (startRound = 16, endRound = 2) => {
  const start = Math.max(2, Number(startRound) || 16);
  const end = Math.max(2, Number(endRound) || 2);
  const validRounds = [64, 32, 16, 8, 4, 2];
  const seq = validRounds.filter((r) => r <= start && r >= end);
  return seq.length > 0 ? seq : [start];
};

export const SCHEDULE_ITEM_KINDS = {
  CEREMONY: 'ceremony',
  IND_LEAGUE: 'ind_league',
  IND_TOURNEY: 'ind_tourney',
  TEAM_LEAGUE: 'team_league',
  TEAM_TOURNEY: 'team_tourney',
  BREAK: 'break',
  AWARDS: 'awards',
  CUSTOM: 'custom',
};

export const SCHEDULE_ITEM_TEMPLATES = [
  {
    kind: SCHEDULE_ITEM_KINDS.CEREMONY,
    icon: '🎤',
    title: '선수 입장 · 개회식',
    durationMin: 20,
    isTourney: false,
    note: '출석 확인 및 대진표 안내',
  },
  {
    kind: SCHEDULE_ITEM_KINDS.IND_LEAGUE,
    icon: '🏓',
    title: '개인전 예선 리그',
    durationMin: 90,
    isTourney: false,
    note: '전 조 동시 진행',
  },
  {
    kind: SCHEDULE_ITEM_KINDS.IND_TOURNEY,
    icon: '🏆',
    title: '개인전 본선 토너먼트',
    durationMin: 90,
    isTourney: true,
    startRound: 16,
    endRound: 2,
    expandRounds: true,
    perRoundMin: 25,
    note: '',
  },
  {
    kind: SCHEDULE_ITEM_KINDS.TEAM_LEAGUE,
    icon: '🤝',
    title: '단체전 예선 리그',
    durationMin: 120,
    isTourney: false,
    note: '조별 풀리그 진행',
  },
  {
    kind: SCHEDULE_ITEM_KINDS.TEAM_TOURNEY,
    icon: '🥇',
    title: '단체전 본선 토너먼트',
    durationMin: 90,
    isTourney: true,
    startRound: 8,
    endRound: 2,
    expandRounds: true,
    perRoundMin: 30,
    note: '',
  },
  {
    kind: SCHEDULE_ITEM_KINDS.BREAK,
    icon: '☕',
    title: '휴식 · 대진 정비',
    durationMin: 15,
    isTourney: false,
    note: '본선 대진표 확정 및 휴식',
  },
  {
    kind: SCHEDULE_ITEM_KINDS.AWARDS,
    icon: '🎖️',
    title: '시상식 및 폐회',
    durationMin: 20,
    isTourney: false,
    note: '입상자 시상 및 기념촬영',
  },
  {
    kind: SCHEDULE_ITEM_KINDS.CUSTOM,
    icon: '📌',
    title: '기타 일정',
    durationMin: 30,
    isTourney: false,
    note: '',
  },
];

export const makeScheduleItemId = () =>
  `sch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

export const parseTimeToMinutes = (hhmm, fallbackMin = 9 * 60) => {
  const m = String(hhmm || '').trim().match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
  if (!m) return fallbackMin;
  const h = Math.max(0, Math.min(23, parseInt(m[1], 10)));
  const min = Math.max(0, Math.min(59, parseInt(m[2], 10)));
  return h * 60 + min;
};

export const formatMinutesToTime = (totalMin) => {
  const safe = Math.max(0, Math.round(Number(totalMin) || 0));
  const wrapped = safe % (24 * 60);
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

export const formatDurationKorean = (mins) => {
  const n = Math.max(0, Math.round(Number(mins) || 0));
  if (n < 60) return `${n}분`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
};

export const createScheduleItemFromTemplate = (kind, overrides = {}) => {
  const tpl =
    SCHEDULE_ITEM_TEMPLATES.find((t) => t.kind === kind) ||
    SCHEDULE_ITEM_TEMPLATES[SCHEDULE_ITEM_TEMPLATES.length - 1];
  return {
    id: makeScheduleItemId(),
    kind: tpl.kind,
    icon: tpl.icon,
    title: tpl.title,
    durationMin: tpl.durationMin,
    isTourney: Boolean(tpl.isTourney),
    startRound: tpl.startRound || 16,
    endRound: tpl.endRound || 2,
    expandRounds: tpl.expandRounds !== false,
    perRoundMin: tpl.perRoundMin || 25,
    note: tpl.note || '',
    ...overrides,
  };
};

// 대회 구성(개인전/단체전/풀리그/토너먼트)을 읽어 맞춤형 초기 시간표 구성 자동 생성
export const createDefaultScheduleConfig = (tournament = null, orderPreset = 'auto') => {
  const hasInd = tournament?.enableIndividual !== false;
  const hasTeam = Boolean(tournament?.enableTeam);
  const structs = Array.isArray(tournament?.matchStructures) ? tournament.matchStructures : [];
  const indStruct = structs.find((s) => s?.eventType === 'individual' && s?.isActive !== false);
  const teamStruct = structs.find((s) => s?.eventType === 'team' && s?.isActive !== false);
  const indFullLeague = indStruct?.stageMode === 'full_league';
  const teamFullLeague = teamStruct?.stageMode === 'full_league';

  const items = [];
  items.push(
    createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.CEREMONY, {
      title: '선수 출석 확인 · 개회식',
      durationMin: 20,
    })
  );

  const pushIndividual = () => {
    if (!hasInd) return;
    items.push(
      createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.IND_LEAGUE, {
        title: indFullLeague ? '개인전 풀리그' : '개인전 예선 리그',
        durationMin: indFullLeague ? 120 : 90,
      })
    );
    if (!indFullLeague) {
      items.push(
        createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.IND_TOURNEY, {
          title: '개인전 본선 토너먼트',
          startRound: 16,
          endRound: 2,
          expandRounds: true,
          perRoundMin: 25,
          durationMin: 100,
        })
      );
    }
  };

  const pushTeam = () => {
    if (!hasTeam) return;
    items.push(
      createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.TEAM_LEAGUE, {
        title: teamFullLeague ? '단체전 풀리그' : '단체전 예선 리그',
        durationMin: teamFullLeague ? 150 : 120,
      })
    );
    if (!teamFullLeague) {
      items.push(
        createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.TEAM_TOURNEY, {
          title: '단체전 본선 토너먼트',
          startRound: 8,
          endRound: 2,
          expandRounds: true,
          perRoundMin: 30,
          durationMin: 90,
        })
      );
    }
  };

  if (orderPreset === 'team_first') {
    pushTeam();
    pushIndividual();
  } else if (orderPreset === 'leagues_then_ko' && hasInd && hasTeam) {
    items.push(
      createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.IND_LEAGUE, {
        title: indFullLeague ? '개인전 풀리그' : '개인전 예선 리그',
        durationMin: 90,
      })
    );
    items.push(
      createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.TEAM_LEAGUE, {
        title: teamFullLeague ? '단체전 풀리그' : '단체전 예선 리그',
        durationMin: 110,
      })
    );
    if (!indFullLeague) {
      items.push(
        createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.IND_TOURNEY, {
          title: '개인전 본선 토너먼트',
          startRound: 16,
          endRound: 2,
          expandRounds: true,
          perRoundMin: 25,
          durationMin: 100,
        })
      );
    }
    if (!teamFullLeague) {
      items.push(
        createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.TEAM_TOURNEY, {
          title: '단체전 본선 토너먼트',
          startRound: 8,
          endRound: 2,
          expandRounds: true,
          perRoundMin: 30,
          durationMin: 90,
        })
      );
    }
  } else {
    pushIndividual();
    pushTeam();
  }

  items.push(
    createScheduleItemFromTemplate(SCHEDULE_ITEM_KINDS.AWARDS, {
      title: '시상식 및 폐회',
      durationMin: 20,
    })
  );

  // 기본 점심 시점 후보: 첫 번째 예선 리그 종료 후
  const firstLeague = items.find(
    (it) => it.kind === SCHEDULE_ITEM_KINDS.IND_LEAGUE || it.kind === SCHEDULE_ITEM_KINDS.TEAM_LEAGUE
  );

  return {
    enabled: true,
    startTime: '09:00',
    transitionGapMin: 5,
    items,
    lunchMode: LUNCH_MODES.AFTER_STAGE,
    lunchAfterKey: firstLeague ? firstLeague.id : items[0]?.id || '',
    lunchStartTime: '12:00',
    lunchDurationMin: 60,
    lunchFixedBehavior: FIXED_LUNCH_BEHAVIORS.SPLIT_AT_TIME,
    lunchSelfNote: '별도 중단 없이 경기 대기 시간에 자율 식사 (권장 11:30 ~ 13:30)',
    lunchTitle: '점심시간 (휴식)',
    noticeNote: '※ 현장 경기 진행 상황에 따라 시간표가 일부 변동될 수 있습니다.',
    updatedAt: Date.now(),
  };
};

// 원본 항목 목록을 실행 단위 블록(토너먼트 라운드 분할 포함)으로 전개
export const expandScheduleUnits = (items = []) => {
  const units = [];
  (items || []).forEach((item) => {
    if (!item) return;
    const isTourney =
      Boolean(item.isTourney) ||
      item.kind === SCHEDULE_ITEM_KINDS.IND_TOURNEY ||
      item.kind === SCHEDULE_ITEM_KINDS.TEAM_TOURNEY;

    if (isTourney) {
      const startR = Math.max(2, Number(item.startRound) || 16);
      const endR = Math.max(2, Math.min(startR, Number(item.endRound) || 2));
      const seq = getTourneyRoundSequence(startR, endR);
      const rangeText =
        startR === endR
          ? `${getTourneyRoundLabel(startR)} 단판`
          : endR === 2
          ? `${getTourneyRoundLabel(startR)} ~ 결승까지`
          : `${getTourneyRoundLabel(startR)} ~ ${getTourneyRoundLabel(endR)}까지 진행`;

      if (item.expandRounds && seq.length > 1) {
        const perMin = Math.max(5, Number(item.perRoundMin) || 25);
        seq.forEach((rVal, rIdx) => {
          const rLabel = getTourneyRoundLabel(rVal);
          const isLastRound = rIdx === seq.length - 1;
          units.push({
            unitKey: `${item.id}__R${rVal}`,
            parentItemId: item.id,
            kind: item.kind,
            icon: item.icon || '🏆',
            title: `${item.title} (${rLabel})`,
            subLabel: isLastRound && endR > 2 ? `${rLabel}까지 진행` : rangeText,
            durationMin: perMin,
            note: rIdx === 0 ? item.note || '' : '',
            isTourney: true,
            roundValue: rVal,
            roundLabel: rLabel,
          });
        });
      } else {
        const totalMin = Math.max(5, Number(item.durationMin) || seq.length * 25);
        units.push({
          unitKey: item.id,
          parentItemId: item.id,
          kind: item.kind,
          icon: item.icon || '🏆',
          title: item.title,
          subLabel: rangeText,
          durationMin: totalMin,
          note: item.note || '',
          isTourney: true,
          roundRangeLabel: rangeText,
        });
      }
    } else {
      units.push({
        unitKey: item.id,
        parentItemId: item.id,
        kind: item.kind,
        icon: item.icon || '🏓',
        title: item.title || '경기 일정',
        subLabel: '',
        durationMin: Math.max(5, Number(item.durationMin) || 30),
        note: item.note || '',
        isTourney: false,
      });
    }
  });
  return units;
};

// 특정 경기 종료 후 점심 선택지 목록 반환 (세부 라운드 분할 시 라운드 단위까지 선택 가능)
export const getLunchAfterAnchorOptions = (items = []) => {
  const units = expandScheduleUnits(items);
  return units
    .filter((u) => u.kind !== SCHEDULE_ITEM_KINDS.AWARDS)
    .map((u) => ({
      key: u.unitKey,
      parentItemId: u.parentItemId,
      label: `${u.icon} ${u.title} 종료 후`,
    }));
};

// 전체 진행 시간표 자동 계산 엔진
export const computeScheduleTimeline = (config = null) => {
  if (!config || !Array.isArray(config.items) || config.items.length === 0) {
    return {
      rows: [],
      startTime: '09:00',
      endTime: '09:00',
      totalDurationMin: 0,
      lunchMode: LUNCH_MODES.NONE,
      lunchSummaryText: '',
      lunchRow: null,
    };
  }

  const startMin = parseTimeToMinutes(config.startTime, 9 * 60);
  const gapMin = Math.max(0, Math.min(30, Number(config.transitionGapMin) || 0));
  const lunchMode = config.lunchMode || LUNCH_MODES.NONE;
  const lunchDur = Math.max(15, Math.min(180, Number(config.lunchDurationMin) || 60));
  const lunchFixedMin = parseTimeToMinutes(config.lunchStartTime, 12 * 60);
  const lunchFixedBehavior = config.lunchFixedBehavior || FIXED_LUNCH_BEHAVIORS.SPLIT_AT_TIME;
  const lunchTitle = String(config.lunchTitle || '점심시간 (휴식)').trim() || '점심시간 (휴식)';
  const units = expandScheduleUnits(config.items);

  const rows = [];
  let cursor = startMin;
  let lunchInserted = false;
  let lunchRow = null;

  const pushLunchBlock = (atMin, customNote = '') => {
    const start = Math.max(cursor, atMin);
    const end = start + lunchDur;
    const row = {
      id: `lunch_${start}`,
      unitKey: '__LUNCH__',
      kind: 'lunch',
      icon: '🍽️',
      title: lunchTitle,
      subLabel:
        lunchMode === LUNCH_MODES.FIXED_TIME
          ? '지정 점심시간'
          : '경기 후 별도 점심시간',
      startMin: start,
      endMin: end,
      startTime: formatMinutesToTime(start),
      endTime: formatMinutesToTime(end),
      durationMin: lunchDur,
      note: customNote || '식사 후 오후 경기가 재개됩니다.',
      isLunch: true,
      isBreak: true,
      isTourney: false,
    };
    rows.push(row);
    lunchRow = row;
    cursor = end;
    lunchInserted = true;
  };

  // after_stage 대상 키 결정 (정확히 unitKey 매칭 또는 parentItemId 마지막 라운드 매칭)
  let resolvedAfterUnitKey = '';
  if (lunchMode === LUNCH_MODES.AFTER_STAGE && config.lunchAfterKey) {
    const direct = units.find((u) => u.unitKey === config.lunchAfterKey);
    if (direct) {
      resolvedAfterUnitKey = direct.unitKey;
    } else {
      const byParent = units.filter((u) => u.parentItemId === config.lunchAfterKey);
      if (byParent.length > 0) {
        resolvedAfterUnitKey = byParent[byParent.length - 1].unitKey;
      }
    }
  }

  units.forEach((unit, idx) => {
    const isBreakKind =
      unit.kind === SCHEDULE_ITEM_KINDS.BREAK ||
      unit.kind === SCHEDULE_ITEM_KINDS.CEREMONY ||
      unit.kind === SCHEDULE_ITEM_KINDS.AWARDS;

    if (idx > 0 && gapMin > 0 && !isBreakKind && rows.length > 0 && !rows[rows.length - 1].isLunch && rows[rows.length - 1].kind !== SCHEDULE_ITEM_KINDS.BREAK) {
      cursor += gapMin;
    }

    // FIXED_TIME 모드: 이 경기를 시작하기 전에 이미 점심 시각에 도달/초과한 경우 점심 먼저 삽입
    if (lunchMode === LUNCH_MODES.FIXED_TIME && !lunchInserted && cursor >= lunchFixedMin) {
      pushLunchBlock(cursor, `지정 점심시간 (${formatMinutesToTime(cursor)} ~ ${formatMinutesToTime(cursor + lunchDur)})`);
    }

    // FIXED_TIME 모드: 이 경기가 지정 점심 시각을 가로지르는 경우
    if (
      lunchMode === LUNCH_MODES.FIXED_TIME &&
      !lunchInserted &&
      cursor < lunchFixedMin &&
      cursor + unit.durationMin > lunchFixedMin
    ) {
      if (
        lunchFixedBehavior === FIXED_LUNCH_BEHAVIORS.SPLIT_AT_TIME &&
        !isBreakKind &&
        lunchFixedMin - cursor >= 10 &&
        cursor + unit.durationMin - lunchFixedMin >= 10
      ) {
        const morningDur = lunchFixedMin - cursor;
        const afternoonDur = unit.durationMin - morningDur;
        rows.push({
          id: `${unit.unitKey}_am`,
          unitKey: `${unit.unitKey}_am`,
          kind: unit.kind,
          icon: unit.icon,
          title: `${unit.title} (오전 진행)`,
          subLabel: unit.subLabel,
          startMin: cursor,
          endMin: lunchFixedMin,
          startTime: formatMinutesToTime(cursor),
          endTime: formatMinutesToTime(lunchFixedMin),
          durationMin: morningDur,
          note: unit.note || '점심시간 전까지 진행 후 오후 재개',
          isLunch: false,
          isBreak: false,
          isTourney: unit.isTourney,
        });
        cursor = lunchFixedMin;
        pushLunchBlock(lunchFixedMin, '지정 시각 점심시간 (오후 재개)');
        rows.push({
          id: `${unit.unitKey}_pm`,
          unitKey: `${unit.unitKey}_pm`,
          kind: unit.kind,
          icon: unit.icon,
          title: `${unit.title} (오후 재개)`,
          subLabel: unit.subLabel,
          startMin: cursor,
          endMin: cursor + afternoonDur,
          startTime: formatMinutesToTime(cursor),
          endTime: formatMinutesToTime(cursor + afternoonDur),
          durationMin: afternoonDur,
          note: '점심 식사 후 잔여 경기 진행',
          isLunch: false,
          isBreak: false,
          isTourney: unit.isTourney,
        });
        cursor += afternoonDur;
        return;
      }

      // FINISH_CURRENT: 현재 경기 완료 직후 점심 부여
      const end = cursor + unit.durationMin;
      rows.push({
        id: unit.unitKey,
        unitKey: unit.unitKey,
        kind: unit.kind,
        icon: unit.icon,
        title: unit.title,
        subLabel: unit.subLabel,
        startMin: cursor,
        endMin: end,
        startTime: formatMinutesToTime(cursor),
        endTime: formatMinutesToTime(end),
        durationMin: unit.durationMin,
        note: unit.note,
        isLunch: false,
        isBreak: isBreakKind,
        isTourney: unit.isTourney,
      });
      cursor = end;
      pushLunchBlock(
        cursor,
        `지정 시각(${formatMinutesToTime(lunchFixedMin)}) 경과 · 직전 경기 종료 후 점심`
      );
      return;
    }

    // 일반 배치
    const start = cursor;
    const end = start + unit.durationMin;
    rows.push({
      id: unit.unitKey,
      unitKey: unit.unitKey,
      kind: unit.kind,
      icon: unit.icon,
      title: unit.title,
      subLabel: unit.subLabel,
      startMin: start,
      endMin: end,
      startTime: formatMinutesToTime(start),
      endTime: formatMinutesToTime(end),
      durationMin: unit.durationMin,
      note: unit.note,
      isLunch: false,
      isBreak: isBreakKind,
      isTourney: unit.isTourney,
    });
    cursor = end;

    // AFTER_STAGE 모드: 지정한 경기(또는 라운드)가 방금 끝났다면 점심 삽입
    if (
      lunchMode === LUNCH_MODES.AFTER_STAGE &&
      !lunchInserted &&
      resolvedAfterUnitKey &&
      unit.unitKey === resolvedAfterUnitKey
    ) {
      pushLunchBlock(cursor, `${unit.title} 종료 후 점심시간`);
    }
  });

  const endMin = rows.length > 0 ? rows[rows.length - 1].endMin : startMin;

  let lunchSummaryText = '';
  if (lunchMode === LUNCH_MODES.SELF) {
    lunchSummaryText = `🍱 경기 중 자율 식사 — ${config.lunchSelfNote || '별도 중단 없이 경기 없는 시간에 자율 식사'}`;
  } else if (lunchMode === LUNCH_MODES.AFTER_STAGE && lunchRow) {
    lunchSummaryText = `🍽️ 별도 점심시간: ${lunchRow.startTime} ~ ${lunchRow.endTime} (${lunchRow.durationMin}분 · ${lunchRow.note})`;
  } else if (lunchMode === LUNCH_MODES.FIXED_TIME && lunchRow) {
    lunchSummaryText = `🍽️ 지정 점심시간: ${lunchRow.startTime} ~ ${lunchRow.endTime} (${lunchRow.durationMin}분)`;
  } else if (lunchMode === LUNCH_MODES.NONE) {
    lunchSummaryText = '점심시간 별도 없음';
  }

  return {
    rows,
    startTime: formatMinutesToTime(startMin),
    endTime: formatMinutesToTime(endMin),
    totalDurationMin: Math.max(0, endMin - startMin),
    lunchMode,
    lunchSummaryText,
    lunchRow,
  };
};

// 카카오톡·문자 공지용 시간표 텍스트 생성
export const buildScheduleShareText = ({ tournamentName = '', eventDate = '', venue = '', config, timeline }) => {
  const lines = [];
  lines.push(`🏓 [${tournamentName || '탁구대회'}] 대회 진행 시간표`);
  if (eventDate || venue) {
    lines.push(`📅 ${eventDate || '일정 미정'}${venue ? `  |  📍 ${venue}` : ''}`);
  }
  lines.push(`⏰ 전체 일정: ${timeline.startTime} ~ ${timeline.endTime} (약 ${formatDurationKorean(timeline.totalDurationMin)})`);
  if (timeline.lunchSummaryText && timeline.lunchMode !== LUNCH_MODES.NONE) {
    lines.push(timeline.lunchSummaryText);
  }
  lines.push('────────────────────');
  (timeline.rows || []).forEach((r) => {
    const sub = r.subLabel ? ` [${r.subLabel}]` : '';
    const note = r.note ? ` · ${r.note}` : '';
    lines.push(`${r.startTime}~${r.endTime} (${r.durationMin}분) ${r.icon} ${r.title}${sub}${note}`);
  });
  if (config?.noticeNote) {
    lines.push('────────────────────');
    lines.push(config.noticeNote);
  }
  return lines.join('\n');
};
