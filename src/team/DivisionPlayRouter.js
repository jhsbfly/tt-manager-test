// src/team/DivisionPlayRouter.js
// v10-3 부서 통합 진행 라우터:
// - 단체전 부서 -> TeamTournamentBoardScreen
// - 개인전 부서 -> ind_divisions/{structureId} 전용 TournamentContext 브릿지로 기존 v9-1 League/Tournament 화면 100% 재사용
//   (2단계 매칭에서 확정한 1조, 2조, 3조가 그대로 기본 로드되며 수정 후 경기 시작 가능)

import React, { useState, useEffect, useMemo, useCallback, useContext, useRef } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import {
  doc,
  getDoc,
  setDoc,
  onSnapshot,
  runTransaction,
} from 'firebase/firestore';

import TeamTournamentBoardScreen from './TeamTournamentBoardScreen';
import IndDayOfExceptionModal from './IndDayOfExceptionModal';
import { AUTO_LOCK_OPTIONS, DEFAULT_AUTO_LOCK_MINUTES } from './teamLockUtils';
import { formatShortPlayerName } from './teamDivisionUtils';
import {
  notifyTableBoardMatchFinished,
  makeIndDivLeagueMatchKey,
} from './tableBoardUtils';
import {
  buildGroupLeagueScorecardsHtml,
  buildMatchOrderAndScorecardHtml,
  printHtmlDocument,
} from './teamPrintUtils';
import {
  TournamentContext,
  AuthContext,
  TranslationContext,
  getMatchScoreLockState,
  createDefaultTourneySessions,
  serializeTourneySessionsForFirestore,
  deserializeTourneySessionsFromFirestore,
  showNotice,
  getServerNowMs,
} from '../../appUtils';


// Firestore 저장 전 undefined 값 재귀 제거 (Timestamp / serverTimestamp 객체는 원형 보존)
const sanitizeFirestoreData = (val) => {
  if (val === undefined) return null;
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => (item === undefined ? null : sanitizeFirestoreData(item)));
  }
  const proto = Object.getPrototypeOf(val);
  if (proto !== Object.prototype && proto !== null) {
    return val;
  }
  const out = {};
  Object.keys(val).forEach((k) => {
    const v = val[k];
    if (v !== undefined) {
      out[k] = sanitizeFirestoreData(v);
    }
  });
  return out;
};

// 개인전 부서 전용 Firestore(tournaments/{tId}/ind_divisions/{structureId}) <-> v9-1 League/Tournament Context 브릿지
function IndividualDivisionBridge({
  db,
  tournament,
  structure,
  assignedGroups = [],
  indStageTab,
  onSelectIndStageTab,
  menuCollapsed = false,
  onToggleMenuCollapsed = null,
  LegacyIndividualLeagueScreen,
  LegacyIndividualBracketScreen,
  initialFocus = null,
  onBackToHub,
}) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};
  const parentCtx = useContext(TournamentContext) || {};

  const tournamentId = tournament?.id;
  const structureId = structure?.structureId;
  const shouldUseLiveSync = parentCtx.shouldUseLiveSync ?? true;
  const lastTourneySyncAt = parentCtx.lastTourneySyncAt ?? 0;

  const [divDoc, setDivDoc] = useState(null);
  const [loading, setLoading] = useState(true);
  const [divSyncStatus, setDivSyncStatus] = useState('saved');
  const [showIndExceptionModal, setShowIndExceptionModal] = useState(false);

  // group_assignments 기반 초기 leagueSessions 생성 (미배정 직행 시 기본 1조 제공)
  const fallbackLeagueSessions = useMemo(() => {
    if (!assignedGroups || assignedGroups.length === 0) {
      return [{ id: 'G1', name: '1조', players: [], matches: [], tieBreakers: {}, isLocked: false }];
    }
    return assignedGroups.map((g) => ({
      id: g.groupId,
      name: g.groupName,
      players: (g.entries || []).map((e) => formatShortPlayerName(e.realName || e.name, e.grade)),
      matches: [],
      tieBreakers: {},
      isLocked: false,
    }));
  }, [assignedGroups]);

  const fallbackTourneySessions = useMemo(() => createDefaultTourneySessions(t), [t]);
  const fallbackLeagueRef = useRef(fallbackLeagueSessions);
  fallbackLeagueRef.current = fallbackLeagueSessions;
  const fallbackTourneyRef = useRef(fallbackTourneySessions);
  fallbackTourneyRef.current = fallbackTourneySessions;

  useEffect(() => {
    if (!db || !tournamentId || !structureId) {
      setLoading(false);
      return;
    }
    const indRef = doc(db, 'tournaments', tournamentId, 'ind_divisions', structureId);

    const handleSnapData = (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        setDivDoc({
          ...d,
          leagueSessions:
            Array.isArray(d.leagueSessions) && d.leagueSessions.length > 0
              ? d.leagueSessions
              : fallbackLeagueRef.current,
          tourneySessions: (() => {
            const ds = deserializeTourneySessionsFromFirestore(d.tourneySessions);
            return ds.length > 0 ? ds : fallbackTourneyRef.current;
          })(),
        });
      } else {
        setDivDoc({
          structureId,
          divisionName: structure.name,
          leagueSessions: fallbackLeagueRef.current,
          tourneySessions: fallbackTourneyRef.current,
          rankingSystem: tournament?.rankingSystem || 'wins',
          savedBrackets: [],
        });
      }
      setLoading(false);
    };

    if (!shouldUseLiveSync) {
      let cancelled = false;
      getDoc(indRef)
        .then((snap) => {
          if (!cancelled) handleSnapData(snap);
        })
        .catch(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    const unsub = onSnapshot(
      indRef,
      (snap) => handleSnapData(snap),
      () => setLoading(false)
    );
    return () => unsub();
  }, [db, tournamentId, structureId, shouldUseLiveSync, lastTourneySyncAt]);

  const leagueSessions = divDoc?.leagueSessions || fallbackLeagueSessions;
  const tourneySessions = divDoc?.tourneySessions || fallbackTourneySessions;
  const rankingSystem = divDoc?.rankingSystem || tournament?.rankingSystem || 'wins';
  const savedBrackets = divDoc?.savedBrackets || [];

  const ensureAndUpdateIndDoc = useCallback(
    async (patch) => {
      if (!tournamentId || !structureId || tournament?.isClosed) return;
      setDivSyncStatus('saving');
      try {
        await setDoc(
          doc(db, 'tournaments', tournamentId, 'ind_divisions', structureId),
          sanitizeFirestoreData({
            structureId,
            divisionName: structure.name || '',
            ...patch,
            updatedAt: Date.now(),
          }),
          { merge: true }
        );
        setDivSyncStatus('saved');
      } catch (e) {
        setDivSyncStatus('error');
        parentCtx.showSaveToast?.(t('offlineRetryMsg'), 'error');
      }
    },
    [db, tournamentId, structureId, structure?.name, tournament?.isClosed, parentCtx, t]
  );

  const handleUpdateLeagueSessions = useCallback(
    async (updater) => {
      if (!tournamentId || !structureId || tournament?.isClosed) return;
      if (typeof updater === 'function') {
        setDivSyncStatus('saving');
        try {
          const indRef = doc(db, 'tournaments', tournamentId, 'ind_divisions', structureId);
          let committed = null;
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(indRef);
            const serverCurrent =
              snap.exists() && Array.isArray(snap.data().leagueSessions)
                ? snap.data().leagueSessions
                : leagueSessions;
            committed = updater(serverCurrent);
            tx.set(
              indRef,
              sanitizeFirestoreData({
                structureId,
                divisionName: structure.name || '',
                leagueSessions: committed,
                updatedAt: Date.now(),
              }),
              { merge: true }
            );
          });
          if (committed) setDivDoc((prev) => ({ ...(prev || {}), leagueSessions: committed }));
          setDivSyncStatus('saved');
        } catch (e) {
          setDivSyncStatus('error');
          parentCtx.showSaveToast?.(t('offlineRetryMsg'), 'error');
        }
        return;
      }
      setDivDoc((prev) => ({ ...(prev || {}), leagueSessions: updater }));
      await ensureAndUpdateIndDoc({ leagueSessions: updater });
    },
    [db, tournamentId, structureId, structure?.name, tournament?.isClosed, leagueSessions, ensureAndUpdateIndDoc, parentCtx, t]
  );

  const handleUpdateTourneySessions = useCallback(
    async (updater) => {
      const next = typeof updater === 'function' ? updater(tourneySessions) : updater;
      setDivDoc((prev) => ({ ...(prev || {}), tourneySessions: next }));
      await ensureAndUpdateIndDoc({
        tourneySessions: serializeTourneySessionsForFirestore(next),
      });
    },
    [tourneySessions, ensureAndUpdateIndDoc]
  );

  const handleUpdateRankingSystem = useCallback(
    async (nextSystem) => {
      setDivDoc((prev) => ({ ...(prev || {}), rankingSystem: nextSystem }));
      await ensureAndUpdateIndDoc({ rankingSystem: nextSystem });
    },
    [ensureAndUpdateIndDoc]
  );

  const handleUpdateSavedBrackets = useCallback(
    async (updater) => {
      const next = typeof updater === 'function' ? updater(savedBrackets) : updater;
      setDivDoc((prev) => ({ ...(prev || {}), savedBrackets: next }));
      await ensureAndUpdateIndDoc({ savedBrackets: next });
    },
    [savedBrackets, ensureAndUpdateIndDoc]
  );

  const refreshDivisionDoc = useCallback(async () => {
    if (!db || !tournamentId || !structureId) return;
    try {
      const snap = await getDoc(doc(db, 'tournaments', tournamentId, 'ind_divisions', structureId));
      if (snap.exists()) {
        const d = snap.data();
        setDivDoc({
          ...d,
          leagueSessions:
            Array.isArray(d.leagueSessions) && d.leagueSessions.length > 0
              ? d.leagueSessions
              : fallbackLeagueRef.current,
          tourneySessions: (() => {
            const ds = deserializeTourneySessionsFromFirestore(d.tourneySessions);
            return ds.length > 0 ? ds : fallbackTourneyRef.current;
          })(),
        });
      }
      parentCtx.showSaveToast?.('✓ 최신 점수와 순위가 반영되었습니다.');
    } catch (_) {}
  }, [db, tournamentId, structureId, parentCtx]);

  // 개인전 부서 리그 점수 원자적 저장 (runTransaction + 저장 후 잠금 + 즉시 로컬 상태 반영)
  const handleUpdateLeagueMatchScore = useCallback(
    async (sessionId, matchId, s1, s2, opts = {}) => {
      if (!tournamentId || !structureId || tournament?.isClosed) return;
      setDivSyncStatus('saving');
      try {
        const indRef = doc(db, 'tournaments', tournamentId, 'ind_divisions', structureId);
        let deniedReason = null;
        let committedNext = null;
        const lockMins = authCtx.selfScoreLockMinutes ?? 5;
        const lockAfterSave = Boolean(opts?.lockAfterSave);

        await runTransaction(db, async (tx) => {
          const snap = await tx.get(indRef);
          const now = getServerNowMs();
          const current = snap.exists() && Array.isArray(snap.data().leagueSessions)
            ? snap.data().leagueSessions
            : leagueSessions;

          const next = current.map((session) => {
            if (session.id !== sessionId) return session;
            const nextMatches = (session.matches || []).map((m) => {
              if (m.id !== matchId) return m;
              if (authCtx.canScoreMatch && !authCtx.canScoreMatch(m, 'league', now)) {
                const ls = getMatchScoreLockState(m, lockMins, now);
                deniedReason = ls.isLocked ? ls.reason : 'permission';
                return m;
              }
              let nextS1 = String(s1 ?? '').trim().replace(/^0+(\d)/, '$1');
              let nextS2 = String(s2 ?? '').trim().replace(/^0+(\d)/, '$1');
              const numS1 = nextS1 !== '' ? parseInt(nextS1, 10) : NaN;
              const numS2 = nextS2 !== '' ? parseInt(nextS2, 10) : NaN;
              if (nextS1 !== '' && nextS2 === '' && !Number.isNaN(numS1) && numS1 >= 2) {
                nextS2 = '0';
              } else if (nextS2 !== '' && nextS1 === '' && !Number.isNaN(numS2) && numS2 >= 2) {
                nextS1 = '0';
              }
              const isNowCompleted = nextS1 !== '' && nextS2 !== '';
              const nextLocked = isNowCompleted && (Boolean(m.scoreLocked) || lockAfterSave);
              return {
                ...m,
                s1: nextS1,
                s2: nextS2,
                completed: isNowCompleted,
                firstScoredAt: isNowCompleted ? (m.firstScoredAt || now) : null,
                scoreLocked: nextLocked,
                lockedBy: nextLocked && !m.scoreLocked ? (authCtx.scorerDisplayName || '참가자') : m.lockedBy || null,
                lockedAt: nextLocked && !m.scoreLocked ? now : m.lockedAt || null,
                scoreManualUnlocked: false,
                lastScoredBy: authCtx.scorerDisplayName || '',
                lastScoredAt: now,
              };
            });
            return { ...session, matches: nextMatches };
          });

          if (deniedReason) return;
          committedNext = next;
          tx.set(
            indRef,
            sanitizeFirestoreData({
              structureId,
              divisionName: structure.name || '',
              leagueSessions: next,
              updatedAt: now,
            }),
            { merge: true }
          );
        });

        setDivSyncStatus('saved');
        if (!deniedReason) {
          if (committedNext) {
            setDivDoc((prev) => ({ ...(prev || {}), leagueSessions: committedNext }));
          }
          parentCtx.showSaveToast?.(
            lockAfterSave ? '🔒 점수가 저장 및 확정 잠금되었습니다.' : t('savedToastMsg')
          );
          let normA = String(s1 ?? '').trim().replace(/^0+(\d)/, '$1');
          let normB = String(s2 ?? '').trim().replace(/^0+(\d)/, '$1');
          const nA = normA !== '' ? parseInt(normA, 10) : NaN;
          const nB = normB !== '' ? parseInt(normB, 10) : NaN;
          if (normA !== '' && normB === '' && !Number.isNaN(nA) && nA >= 2) normB = '0';
          else if (normB !== '' && normA === '' && !Number.isNaN(nB) && nB >= 2) normA = '0';
          const isCompletedScore = normA !== '' && normB !== '';
          if (
            isCompletedScore &&
            (tournament?.enableTableBoard || tournament?.details?.enableTableBoard)
          ) {
            notifyTableBoardMatchFinished({
              db,
              tournamentId,
              matchKey: makeIndDivLeagueMatchKey(structureId, sessionId, matchId),
              scoreA: normA,
              scoreB: normB,
              actorName: authCtx.scorerDisplayName || '시스템',
            }).catch(() => {});
          }
        } else if (deniedReason === 'auto') {
          showNotice(t('matchScoreLockedTitle'), t('matchScoreLockedAlert', { mins: lockMins }));
        } else if (deniedReason === 'manual') {
          showNotice(t('matchScoreLockedTitle'), t('matchScoreLockedManualAlert'));
        }
      } catch (e) {
        setDivSyncStatus('error');
        if (e?.code === 'permission-denied') {
          showNotice(t('error'), t('firestorePermErr'));
        } else {
          parentCtx.showSaveToast?.(t('offlineRetryMsg'), 'error');
        }
      }
    },
    [db, tournamentId, structureId, structure?.name, tournament?.isClosed, leagueSessions, authCtx, parentCtx, t]
  );

  // 운영자 개별 경기 수동 잠금 / 해제
  const handleToggleLeagueMatchLock = useCallback(
    async (sessionId, matchId, nextLocked) => {
      if (!authCtx.isAdmin || !tournamentId || !structureId || tournament?.isClosed) return;
      setDivSyncStatus('saving');
      try {
        const indRef = doc(db, 'tournaments', tournamentId, 'ind_divisions', structureId);
        const now = Date.now();
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(indRef);
          if (!snap.exists()) return;
          const current = Array.isArray(snap.data().leagueSessions) ? snap.data().leagueSessions : [];
          const next = current.map((session) => {
            if (session.id !== sessionId) return session;
            return {
              ...session,
              matches: (session.matches || []).map((m) => {
                if (m.id !== matchId) return m;
                if (nextLocked) {
                  return {
                    ...m,
                    scoreLocked: true,
                    scoreManualUnlocked: false,
                    lockedBy: authCtx.scorerDisplayName || t('roleAdminShort'),
                    lockedAt: now,
                  };
                }
                return {
                  ...m,
                  scoreLocked: false,
                  firstScoredAt: null,
                  scoreManualUnlocked: true,
                  unlockedBy: authCtx.scorerDisplayName || t('roleAdminShort'),
                  unlockedAt: now,
                };
              }),
            };
          });
          tx.update(indRef, { leagueSessions: next, updatedAt: now });
        });
        setDivSyncStatus('saved');
      } catch (e) {
        setDivSyncStatus('error');
      }
    },
    [db, authCtx.isAdmin, authCtx.scorerDisplayName, tournamentId, structureId, tournament?.isClosed, t]
  );

  // 운영자 조 단위 일괄 잠금 / 해제
  const handleBatchLeagueGroupLock = useCallback(
    async (sessionId, nextLocked) => {
      if (!authCtx.isAdmin || !tournamentId || !structureId || tournament?.isClosed) return 0;
      setDivSyncStatus('saving');
      let affectedCount = 0;
      try {
        const indRef = doc(db, 'tournaments', tournamentId, 'ind_divisions', structureId);
        const now = Date.now();
        const lockMins = authCtx.selfScoreLockMinutes ?? 5;
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(indRef);
          if (!snap.exists()) return;
          const current = Array.isArray(snap.data().leagueSessions) ? snap.data().leagueSessions : [];
          const next = current.map((session) => {
            if (session.id !== sessionId) return session;
            return {
              ...session,
              matches: (session.matches || []).map((m) => {
                const ls = getMatchScoreLockState(m, lockMins, now);
                if (nextLocked) {
                  if (!ls.isScored || m.scoreLocked === true) return m;
                  affectedCount += 1;
                  return {
                    ...m,
                    scoreLocked: true,
                    scoreManualUnlocked: false,
                    lockedBy: authCtx.scorerDisplayName || t('roleAdminShort'),
                    lockedAt: now,
                  };
                }
                if (!ls.isLocked) return m;
                affectedCount += 1;
                return {
                  ...m,
                  scoreLocked: false,
                  firstScoredAt: null,
                  scoreManualUnlocked: true,
                  unlockedBy: authCtx.scorerDisplayName || t('roleAdminShort'),
                  unlockedAt: now,
                };
              }),
            };
          });
          if (affectedCount > 0) {
            tx.update(indRef, { leagueSessions: next, updatedAt: now });
          }
        });
        setDivSyncStatus('saved');
        return affectedCount;
      } catch (e) {
        setDivSyncStatus('error');
        return 0;
      }
    },
    [db, authCtx.isAdmin, authCtx.selfScoreLockMinutes, authCtx.scorerDisplayName, tournamentId, structureId, tournament?.isClosed, t]
  );

  const scopedContextValue = useMemo(
    () => ({
      ...parentCtx,
      indDivisionId: structureId,
      indDivisionName: structure?.name || '',
      divisionThemeColor: '#115E59',
      playMenuCollapsed: menuCollapsed,
      togglePlayMenuCollapsed: onToggleMenuCollapsed,
      leagueSessions,
      setLeagueSessions: handleUpdateLeagueSessions,
      updateLeagueSessions: handleUpdateLeagueSessions,
      updateLeagueMatchScore: handleUpdateLeagueMatchScore,
      toggleLeagueMatchLock: handleToggleLeagueMatchLock,
      batchLeagueGroupLock: handleBatchLeagueGroupLock,
      tourneySessions,
      setTourneySessions: handleUpdateTourneySessions,
      updateTourneySessions: handleUpdateTourneySessions,
      rankingSystem,
      setRankingSystem: handleUpdateRankingSystem,
      updateRankingSystem: handleUpdateRankingSystem,
      savedBrackets,
      setSavedBrackets: handleUpdateSavedBrackets,
      savedTemplates: savedBrackets,
      updateSavedTemplates: handleUpdateSavedBrackets,
      syncStatus: divSyncStatus,
      refreshDivisionDoc,
    }),
    [
      parentCtx,
      structureId,
      structure?.name,
      leagueSessions,
      handleUpdateLeagueSessions,
      handleUpdateLeagueMatchScore,
      handleToggleLeagueMatchLock,
      handleBatchLeagueGroupLock,
      tourneySessions,
      handleUpdateTourneySessions,
      rankingSystem,
      handleUpdateRankingSystem,
      savedBrackets,
      handleUpdateSavedBrackets,
      divSyncStatus,
      refreshDivisionDoc,
      menuCollapsed,
      onToggleMenuCollapsed,
    ]
  );

  const canManageInd = Boolean(authCtx.isAdmin && !tournament?.isClosed);
  const indAutoLockMinutes =
    authCtx.selfScoreLockMinutes !== undefined
      ? Number(authCtx.selfScoreLockMinutes)
      : tournament?.autoLockMinutes ??
        tournament?.details?.selfScoreLockMinutes ??
        DEFAULT_AUTO_LOCK_MINUTES;
  const indAutoLockLabel =
    AUTO_LOCK_OPTIONS.find((o) => o.minutes === indAutoLockMinutes)?.label ||
    (indAutoLockMinutes > 0 ? `${indAutoLockMinutes}분` : '끄기');

  const handleCycleIndAutoLock = () => {
    if (!canManageInd || !parentCtx.updateSelfScoreLockMinutes) return;
    const idx = AUTO_LOCK_OPTIONS.findIndex((o) => o.minutes === indAutoLockMinutes);
    const next = AUTO_LOCK_OPTIONS[(idx + 1) % AUTO_LOCK_OPTIONS.length];
    parentCtx.updateSelfScoreLockMinutes(next.minutes);
    parentCtx.showSaveToast?.(`⏱️ 자동 잠금: ${next.label}`);
  };

  const indProgress = useMemo(() => {
    let totalMatches = 0;
    let doneMatches = 0;
    let totalPlayers = 0;
    (leagueSessions || []).forEach((g) => {
      totalPlayers += Array.isArray(g.players) ? g.players.length : 0;
      const ms = (Array.isArray(g.matches) ? g.matches : []).filter((m) => !m.isVoid);
      totalMatches += ms.length;
      doneMatches += ms.filter((m) => {
        if (m.completed) return true;
        const a = String(m.s1 ?? '').trim();
        const b = String(m.s2 ?? '').trim();
        return (a !== '' && b !== '') || parseInt(a, 10) >= 2 || parseInt(b, 10) >= 2;
      }).length;
    });
    const activeBrackets = (tourneySessions || []).filter(
      (s) => Array.isArray(s.rounds) && s.rounds.length > 0
    ).length;
    return {
      groupCount: (leagueSessions || []).length,
      totalPlayers,
      totalMatches,
      doneMatches,
      activeBrackets,
    };
  }, [leagueSessions, tourneySessions]);

  return (
    <View style={{ flex: 1 }}>
      {menuCollapsed ? (
        /* 개인전 원터치 집중 모드: 단 1줄 초슬림 딥 청록 헤더 */
        <View style={styles.indCompactHeader}>
          <View style={styles.indCompactLeft}>
            <View style={styles.modeTagInd}>
              <Text style={styles.modeTagIndTxt}>개인전</Text>
            </View>
            <Text style={styles.indCompactTitle} numberOfLines={1}>
              {structure?.name || '개인전'}
            </Text>
          </View>

          <View style={styles.indCompactTabGroup}>
            <TouchableOpacity
              style={[styles.indCompactTabBtn, indStageTab === 'league' && styles.indCompactTabBtnOn]}
              onPress={() => onSelectIndStageTab?.('league')}
            >
              <Text style={[styles.indCompactTabTxt, indStageTab === 'league' && styles.indCompactTabTxtOn]}>
                예선 리그
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.indCompactTabBtn, indStageTab === 'tournament' && styles.indCompactTabBtnOn]}
              onPress={() => onSelectIndStageTab?.('tournament')}
            >
              <Text style={[styles.indCompactTabTxt, indStageTab === 'tournament' && styles.indCompactTabTxtOn]}>
                본선{indProgress.activeBrackets > 0 ? ` (${indProgress.activeBrackets})` : ''}
              </Text>
            </TouchableOpacity>
          </View>

          {onToggleMenuCollapsed && (
            <TouchableOpacity style={styles.indMenuExpandBtn} onPress={onToggleMenuCollapsed}>
              <Text style={styles.indMenuExpandTxt}>☰ 메뉴 펼치기 ▼</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        /* 개인전 히어로 헤더 (단체전 곤색 #1E3A8A와 통일된 레이아웃 · 딥 청록 #115E59 구분 테마) */
        <View style={styles.indHeroHeader}>
          <View style={styles.indHeroTopRow}>
            <View style={{ flexShrink: 1 }}>
              <View style={styles.indHeroTitleRow}>
                <View style={styles.modeTagInd}>
                  <Text style={styles.modeTagIndTxt}>개인전</Text>
                </View>
                <Text style={styles.indHeroTitle} numberOfLines={1}>
                  {structure?.name || '개인전'}
                </Text>
              </View>
              <Text style={styles.indHeroSubtitle}>
                개인 단식 · 예선 {indProgress.groupCount}개 조 ({indProgress.totalPlayers}명)
                {indProgress.totalMatches > 0
                  ? ` · 예선 완료 ${indProgress.doneMatches}/${indProgress.totalMatches}경기`
                  : ' · 조 편성 대기/진행'}
              </Text>
            </View>

            <View style={styles.indHeroRightActions}>
              {canManageInd && (
                <>
                  <TouchableOpacity
                    style={styles.indAutoLockChip}
                    onPress={handleCycleIndAutoLock}
                  >
                    <Text style={styles.indAutoLockChipTxt}>⏱️ 자동 잠금: {indAutoLockLabel}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.indExceptionBtn}
                    onPress={() => setShowIndExceptionModal(true)}
                  >
                    <Text style={styles.indExceptionTxt}>당일 예외·기권</Text>
                  </TouchableOpacity>
                </>
              )}
              {onToggleMenuCollapsed && (
                <TouchableOpacity style={styles.indMenuCollapseBtn} onPress={onToggleMenuCollapsed}>
                  <Text style={styles.indMenuCollapseTxt}>▲ 메뉴 감추기</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          <View style={styles.indTabRow}>
            <TouchableOpacity
              style={[styles.indTabBtn, indStageTab === 'league' && styles.indTabBtnActive]}
              onPress={() => onSelectIndStageTab?.('league')}
            >
              <Text style={[styles.indTabText, indStageTab === 'league' && styles.indTabTextActive]}>
                🔄 예선 리그 (조 편성 수정 · 진행)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.indTabBtn, indStageTab === 'tournament' && styles.indTabBtnActive]}
              onPress={() => onSelectIndStageTab?.('tournament')}
            >
              <Text style={[styles.indTabText, indStageTab === 'tournament' && styles.indTabTextActive]}>
                🏆 본선 토너먼트{indProgress.activeBrackets > 0 ? ` (${indProgress.activeBrackets}개 진행)` : indProgress.totalMatches > 0 && indProgress.doneMatches === indProgress.totalMatches ? ' (예선완료 · 확인대기)' : ''}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {loading ? (
        <View style={styles.empty}>
          <ActivityIndicator size="large" color="#115E59" />
          <Text style={[styles.emptyText, { marginTop: 8 }]}>부서 편성 현황을 불러오는 중...</Text>
        </View>
      ) : (
        <TournamentContext.Provider value={scopedContextValue}>
          {indStageTab === 'league' && LegacyIndividualLeagueScreen ? (
            <LegacyIndividualLeagueScreen
              key={`ind-l-${structureId}`}
              initialFocus={initialFocus}
              onBack={onBackToHub}
            />
          ) : LegacyIndividualBracketScreen ? (
            <LegacyIndividualBracketScreen
              key={`ind-t-${structureId}`}
              initialFocus={initialFocus}
              onBack={onBackToHub}
            />
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyText}>개인전 화면을 불러올 수 없습니다.</Text>
            </View>
          )}
        </TournamentContext.Provider>
      )}

      {canManageInd && (
        <IndDayOfExceptionModal
          visible={showIndExceptionModal}
          db={db}
          tournamentId={tournamentId}
          structure={structure}
          leagueSessions={leagueSessions}
          actorName={authCtx.scorerDisplayName || '운영자'}
          onUpdateLeagueSessions={handleUpdateLeagueSessions}
          onClose={() => setShowIndExceptionModal(false)}
        />
      )}
    </View>
  );
}

export default function DivisionPlayRouter({
  db,
  tournament,
  isEnhancedTournament,
  initialViewMode = 'auto',
  groupAssignmentsMap = {},
  authUser,
  userRoleDoc,
  playerDB,
  pinSession,
  setPinSession,
  LegacyIndividualLeagueScreen,
  LegacyIndividualBracketScreen,
  onBackToHub = null,
  onGoToMatching = null,
  menuCollapsed = false,
  onToggleMenuCollapsed = null,
  initialFocus = null,
}) {
  const tourneyCtx = useContext(TournamentContext) || {};
  const authCtx = useContext(AuthContext) || {};
  const tableLookupMap = tourneyCtx.tableLookupMap || {};
  const tableBoardHasTwoFloors = Boolean(tourneyCtx.tableBoardHasTwoFloors);
  const [forceOpenEmptyInd, setForceOpenEmptyInd] = useState(false);
  const [indStageTab, setIndStageTab] = useState(
    initialViewMode === 'bracket' ? 'tournament' : 'league'
  );

  // 핵심 수정(2차 2-1): 모든 Hook을 조건부 return 위로 올려 React Rules of Hooks 준수
  const activeStructures = useMemo(() => {
    const list = tournament?.matchStructures || [];
    return list.filter((s) => s.isActive !== false);
  }, [tournament?.matchStructures]);

  // 이미 매칭이 확정된 부서를 우선 기본 선택 (딥링크 initialFocus 우선 반영)
  const [selectedStructureId, setSelectedStructureId] = useState(() => {
    if (
      initialFocus?.structureId &&
      activeStructures.some((s) => s.structureId === initialFocus.structureId)
    ) {
      return initialFocus.structureId;
    }
    const withAssigned = activeStructures.find(
      (s) => (groupAssignmentsMap?.[s.structureId]?.groups || []).length > 0
    );
    return withAssigned?.structureId || activeStructures[0]?.structureId || null;
  });

  // 참가자 '내 경기 홈'에서 특정 부서·단계·조 클릭 시 해당 화면으로 즉시 포커스 전환
  useEffect(() => {
    if (!initialFocus?.ts) return;
    if (
      initialFocus.structureId &&
      activeStructures.some((s) => s.structureId === initialFocus.structureId)
    ) {
      setSelectedStructureId(initialFocus.structureId);
      setForceOpenEmptyInd(false);
    }
    if (initialFocus.stage === 'tournament' || initialFocus.stage === 'knockout') {
      setIndStageTab('tournament');
    } else if (initialFocus.stage === 'league') {
      setIndStageTab('league');
    }
  }, [initialFocus?.ts, initialFocus?.structureId, initialFocus?.stage, activeStructures]);

  const canManageAdmin = Boolean(
    authCtx.isAdmin ||
    userRoleDoc?.isAdmin === true ||
    userRoleDoc?.role === 'admin' ||
    userRoleDoc?.role === 'superAdmin' ||
    userRoleDoc?.role === 'superadmin'
  );

  if (!isEnhancedTournament) {
    if (initialViewMode === 'bracket' && LegacyIndividualBracketScreen) {
      return <LegacyIndividualBracketScreen initialFocus={initialFocus} onBack={onBackToHub} />;
    }
    return LegacyIndividualLeagueScreen ? (
      <LegacyIndividualLeagueScreen initialFocus={initialFocus} onBack={onBackToHub} />
    ) : null;
  }

  const currentStructure =
    activeStructures.find((s) => s.structureId === selectedStructureId) ||
    activeStructures[0] ||
    null;

  if (!currentStructure) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>
          아직 확정된 경기 구조가 없습니다.{'\n'}상단 [구조화·매칭] 탭에서 부서와 조편성을 확정해 주세요.
        </Text>
      </View>
    );
  }

  const assignedDoc = groupAssignmentsMap[currentStructure.structureId];
  const groups = assignedDoc?.groups || [];
  const tourneyName = tournament.name || tournament.title || '탁구대회';
  const tourneyDate = tournament.details?.eventDate || tournament.date || '';

  const handlePrintTeamLeague = async (leagueMatches, targetGroupId = null, manualOverrides = {}) => {
    const html = buildGroupLeagueScorecardsHtml({
      tournamentTitle: tourneyName,
      tournamentDate: tourneyDate,
      structure: currentStructure,
      groups,
      leagueMatches,
      manualOverrides,
      targetGroupId,
      tableLookupMap,
      hasTwoFloors: tableBoardHasTwoFloors,
    });
    await printHtmlDocument(html);
  };

  const handlePrintTeamOrder = async (
    match,
    roundLabel,
    teamAMembers,
    teamBMembers,
    assignedTableLabel = ''
  ) => {
    const html = buildMatchOrderAndScorecardHtml({
      tournamentTitle: tourneyName,
      structure: currentStructure,
      match,
      roundLabel,
      teamAMembers,
      teamBMembers,
      assignedTableLabel,
    });
    await printHtmlDocument(html);
  };

  const isSingleDivision = activeStructures.length === 1;
  const allowDirectIndOpen =
    currentStructure.eventType === 'individual' && forceOpenEmptyInd;

  return (
    <View style={{ flex: 1 }}>
      {/* v11.0: 부서가 1개인 약식대회에서는 상단 다중 부서 전환 바 자동 숨김 */}
      {!isSingleDivision && !menuCollapsed && (
        <View style={styles.divBar}>
          {activeStructures.map((str) => {
            const active = str.structureId === currentStructure.structureId;
            const isTeam = str.eventType === 'team';
            const hasGroups = (groupAssignmentsMap?.[str.structureId]?.groups || []).length > 0;
            return (
              <TouchableOpacity
                key={str.structureId}
                style={[
                  styles.divChip,
                  active && (isTeam ? styles.divChipTeamOn : styles.divChipIndOn),
                  !hasGroups && !active && { opacity: 0.65 },
                ]}
                onPress={() => {
                  setSelectedStructureId(str.structureId);
                  setForceOpenEmptyInd(false);
                }}
              >
                <Text style={[styles.divChipText, active && styles.divChipTextOn]}>
                  [{isTeam ? '단체' : '개인'}] {str.name}
                  {hasGroups ? ' ✓' : ''}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {groups.length === 0 && !allowDirectIndOpen ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>
            [{currentStructure.name}]의 조편성 매칭이 아직 확정되지 않았습니다.{'\n'}
            운영자는 아래 버튼으로 바로 선수·팀 조편성을 진행해 주세요.
          </Text>
          {canManageAdmin && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16, justifyContent: 'center' }}>
              {onGoToMatching && (
                <TouchableOpacity
                  style={{ backgroundColor: '#7C3AED', paddingHorizontal: 16, paddingVertical: 11, borderRadius: 10 }}
                  onPress={onGoToMatching}
                >
                  <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13.5 }}>
                    🪄 선수·팀 매칭(자동 조 편성) 이동
                  </Text>
                </TouchableOpacity>
              )}
              {currentStructure.eventType === 'individual' && (
                <TouchableOpacity
                  style={{ backgroundColor: '#2563EB', paddingHorizontal: 16, paddingVertical: 11, borderRadius: 10 }}
                  onPress={() => setForceOpenEmptyInd(true)}
                >
                  <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13.5 }}>
                    ⚡ 빈 1조로 바로 편성하기
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      ) : currentStructure.eventType === 'team' ? (
        <TeamTournamentBoardScreen
          key={`team-${currentStructure.structureId}`}
          db={db}
          tournamentId={tournament.id}
          tournament={tournament}
          structure={currentStructure}
          groups={groups}
          authUser={authUser}
          userRoleDoc={userRoleDoc}
          playerDB={playerDB}
          pinSession={pinSession}
          setPinSession={setPinSession}
          onPrintLeagueSheet={handlePrintTeamLeague}
          onPrintMatchOrder={handlePrintTeamOrder}
          tableLookupMap={tableLookupMap}
          tableBoardHasTwoFloors={tableBoardHasTwoFloors}
          externalShouldUseLiveSync={tourneyCtx.shouldUseLiveSync}
          externalLastSyncAt={tourneyCtx.lastTourneySyncAt}
          menuCollapsed={menuCollapsed}
          onToggleMenuCollapsed={onToggleMenuCollapsed}
          initialFocus={initialFocus}
        />
      ) : (
        <IndividualDivisionBridge
          db={db}
          tournament={tournament}
          structure={currentStructure}
          assignedGroups={groups}
          indStageTab={indStageTab}
          onSelectIndStageTab={setIndStageTab}
          menuCollapsed={menuCollapsed}
          onToggleMenuCollapsed={onToggleMenuCollapsed}
          LegacyIndividualLeagueScreen={LegacyIndividualLeagueScreen}
          LegacyIndividualBracketScreen={LegacyIndividualBracketScreen}
          initialFocus={initialFocus}
          onBackToHub={onBackToHub}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  divBar: {
    flexShrink: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  divChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF' },
  divChipIndOn: { backgroundColor: '#115E59', borderColor: '#115E59' },
  divChipTeamOn: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  divChipText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  divChipTextOn: { color: '#FFF', fontWeight: '700' },
  indHeroHeader: { backgroundColor: '#115E59', paddingTop: 10, paddingHorizontal: 14, paddingBottom: 9 },
  indHeroTopRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 },
  indHeroRightActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 6, marginLeft: 'auto' },
  indAutoLockChip: { backgroundColor: '#FEF3C7', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 6 },
  indAutoLockChipTxt: { color: '#92400E', fontWeight: '800', fontSize: 11.5 },
  indExceptionBtn: { backgroundColor: '#DC2626', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 6 },
  indExceptionTxt: { color: '#FFFFFF', fontWeight: '700', fontSize: 11.5 },
  indMenuCollapseBtn: { backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.34)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  indMenuCollapseTxt: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  indCompactHeader: { backgroundColor: '#115E59', paddingVertical: 7, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  indCompactLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  indCompactTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '800', flexShrink: 1 },
  indCompactTabGroup: { flexDirection: 'row', gap: 4, backgroundColor: 'rgba(255,255,255,0.15)', padding: 3, borderRadius: 8 },
  indCompactTabBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  indCompactTabBtnOn: { backgroundColor: '#FFFFFF' },
  indCompactTabTxt: { fontSize: 12, fontWeight: '700', color: '#CCFBF1' },
  indCompactTabTxtOn: { color: '#115E59' },
  indMenuExpandBtn: { backgroundColor: '#FDE047', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
  indMenuExpandTxt: { color: '#1E293B', fontSize: 11.5, fontWeight: '800' },
  indHeroTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modeTagInd: { backgroundColor: 'rgba(255,255,255,0.2)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.32)', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  modeTagIndTxt: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  indHeroTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', flexShrink: 1 },
  indHeroSubtitle: { color: '#CCFBF1', fontSize: 12, marginTop: 2 },
  indTabRow: { flexDirection: 'row', gap: 8 },
  indTabBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center' },
  indTabBtnActive: { backgroundColor: '#FFFFFF' },
  indTabText: { color: '#CCFBF1', fontWeight: '700', fontSize: 13 },
  indTabTextActive: { color: '#115E59' },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center', lineHeight: 20 },
});
