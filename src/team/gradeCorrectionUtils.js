// src/team/gradeCorrectionUtils.js
// v12 경기 진행 중 부수 이의 제기 -> 부수 정정 & 6개 저장소 무파괴 일괄 동기화 엔진
// 1) global/playerDb (트랜잭션)
// 2) entries_individual / entries_team / 레거시 registrations
// 3) group_assignments (단체전 팀 gradeSum 재계산 + 합산 제한 초과 경고 반환)
// 4) ind_divisions / 레거시 leagueSessions / team_leagues (진행 점수·잠금 100% 보존, 표시명만 치환)
// 5) tourneySessions / brackets (진출자·시드·라운드 표시명 치환)
// 6) table_board/main (배정·대기 경기 표시명 갱신) + exception_logs 영구 감사 기록

import {
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import {
  formatPlayerShortName,
  splitPlayerNameAndGrade,
  normalizePlayerRecord,
  sortPlayers,
  stripGradeSuffix,
  serializeTourneySessionsForFirestore,
  deserializeTourneySessionsFromFirestore,
  serializeRoundsForFirestore,
  deserializeRoundsFromFirestore,
  parseStrictPublicGrade,
} from '../../appUtils';
import {
  getGradeLabel,
  validateTeamEntry,
} from './teamDivisionUtils';
import { extractLeagueMatches, buildMatchesMapPayload } from './firestoreOptimizedUtils';
import { sanitizeTableBoardForFirestore } from './tableBoardUtils';

const normText = (s) => String(s || '').replace(/\s+/g, '').trim().toLowerCase();

/**
 * 경기 진행 중 선수 부수 정정 및 6단계 무파괴 일괄 동기화
 */
export async function syncPlayerGradeCorrectionAcrossTournament({
  db,
  tournamentId,
  structure = null, // 선택: 특정 부서에서 호출 시 해당 부서 기준 합산 검증
  oldDisplayName,   // 예: '홍길동(6)'
  realName = '',    // 예: '홍길동'
  playerId = null,  // 선택: 동명이인 식별용
  teamId = null,    // 선택: 단체전 팀원 부수 정정 시 대상 팀 ID
  memberIdx = null, // 선택: 단체전 팀원 인덱스
  newGrade,         // 0(선수부) ~ 15 정수
  newPlusMinus = '', // '' | '+' | '-'
  reason = '부수 이의 제기 정정',
  actorName = '운영자',
  syncGlobalDb = true,
}) {
  if (!db || !tournamentId) {
    throw new Error('대회 정보가 올바르지 않습니다.');
  }

  // 0. 엄격한 정수 부수 검증 (소수점 차단)
  const gradeCheck = parseStrictPublicGrade(
    newGrade === 0 ? `선수부${newPlusMinus || ''}` : `${newGrade}${newPlusMinus || ''}`,
    { required: true }
  );
  if (!gradeCheck.ok) {
    throw new Error(gradeCheck.error);
  }

  const parsedOld = splitPlayerNameAndGrade(oldDisplayName, null);
  const cleanReal = String(realName || parsedOld.realName || oldDisplayName || '').trim();
  if (!cleanReal) {
    throw new Error('대상 선수 성명을 확인할 수 없습니다.');
  }

  const finalGrade = gradeCheck.grade;
  const finalPm = gradeCheck.plusMinus;
  const newDisplayName = formatPlayerShortName(cleanReal, finalGrade, finalPm);

  const oldNorm = normText(oldDisplayName);
  const pureTarget = stripGradeSuffix(cleanReal);

  const isTargetStr = (val) => {
    if (!val || val === 'BYE' || val === 'WAITING' || val === 'TBD' || val === 'UNSELECTED') return false;
    return val === oldDisplayName || (oldNorm && normText(val) === oldNorm);
  };
  const replaceStr = (val) => (isTargetStr(val) ? newDisplayName : val);

  const summary = {
    oldDisplayName,
    newDisplayName,
    finalGrade,
    finalPm,
    updatedAreas: [],
    gradeSumWarnings: [],
  };

  // ---------------------------------------------------------
  // 1) 공용 선수 관리 DB (global/playerDb) 트랜잭션 동기화
  // ---------------------------------------------------------
  if (syncGlobalDb) {
    try {
      const dbRef = doc(db, 'global', 'playerDb');
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(dbRef);
        if (!snap.exists()) return;
        const rawPlayers = Array.isArray(snap.data().players) ? snap.data().players : [];
        let changed = false;
        const nextPlayers = rawPlayers.map((raw) => {
          const rec = normalizePlayerRecord(raw);
          const idHit = playerId && rec.playerId && rec.playerId === playerId;
          const exactHit = oldNorm && normText(rec.name) === oldNorm;
          const pureHit = !idHit && !exactHit && pureTarget && stripGradeSuffix(rec.realName || rec.name) === pureTarget;
          if (!idHit && !exactHit && !pureHit) return raw;

          changed = true;
          return normalizePlayerRecord({
            ...rec,
            name: newDisplayName,
            realName: cleanReal,
            grade: finalGrade,
            gradePlus: finalPm === '+',
            plusMinus: finalPm,
          });
        });
        if (changed) {
          tx.set(dbRef, { players: sortPlayers(nextPlayers), updatedAt: Date.now() }, { merge: true });
          summary.updatedAreas.push('선수 DB');
        }
      });
    } catch (e) {
      console.warn('Grade correction global/playerDb skipped:', e?.message || e);
    }
  }

  // ---------------------------------------------------------
  // 2) 대회 메인 문서(레거시 leagueSessions / tourneySessions / registrations) 동기화
  // ---------------------------------------------------------
  const tourneyRef = doc(db, 'tournaments', tournamentId);
  let tourneyData = null;
  try {
    const tSnap = await getDoc(tourneyRef);
    if (tSnap.exists()) {
      tourneyData = tSnap.data();
      let mainChanged = false;

      const nextRegs = (tourneyData.registrations || []).map((r) => {
        if (!isTargetStr(r.name)) return r;
        mainChanged = true;
        return {
          ...r,
          name: newDisplayName,
          realName: cleanReal,
          grade: finalGrade,
          gradePlus: finalPm === '+',
          plusMinus: finalPm,
        };
      });

      const nextLeague = (tourneyData.leagueSessions || []).map((g) => {
        const hit =
          (g.players || []).some(isTargetStr) ||
          (g.matches || []).some((m) => isTargetStr(m.p1) || isTargetStr(m.p2) || isTargetStr(m.referee) || isTargetStr(m.ref)) ||
          Object.keys(g.tieBreakers || {}).some(isTargetStr);
        if (!hit) return g;
        mainChanged = true;
        const nextTie = {};
        Object.entries(g.tieBreakers || {}).forEach(([k, v]) => {
          nextTie[replaceStr(k)] = v;
        });
        return {
          ...g,
          players: (g.players || []).map(replaceStr),
          matches: (g.matches || []).map((m) => ({
            ...m,
            p1: replaceStr(m.p1),
            p2: replaceStr(m.p2),
            ...(m.referee !== undefined ? { referee: replaceStr(m.referee) } : {}),
            ...(m.ref !== undefined ? { ref: replaceStr(m.ref) } : {}),
          })),
          tieBreakers: nextTie,
        };
      });

      const rawTS = deserializeTourneySessionsFromFirestore(tourneyData.tourneySessions);
      const nextTS = rawTS.map((ts) => {
        const hit =
          (ts.entryList || []).some(isTargetStr) ||
          Object.values(ts.seeds || {}).some(isTargetStr) ||
          (ts.rounds || []).some((rnd) =>
            (rnd || []).some((m) => isTargetStr(m?.p1) || isTargetStr(m?.p2) || isTargetStr(m?.winner))
          );
        if (!hit) return ts;
        mainChanged = true;
        const nextSeeds = {};
        Object.entries(ts.seeds || {}).forEach(([slot, v]) => {
          nextSeeds[slot] = replaceStr(v);
        });
        return {
          ...ts,
          entryList: (ts.entryList || []).map(replaceStr),
          seeds: nextSeeds,
          rounds: (ts.rounds || []).map((rnd) =>
            (rnd || []).map((m) => ({
              ...m,
              p1: replaceStr(m.p1),
              p2: replaceStr(m.p2),
              winner: replaceStr(m.winner),
            }))
          ),
        };
      });

      if (mainChanged) {
        await updateDoc(tourneyRef, {
          registrations: nextRegs,
          leagueSessions: nextLeague,
          tourneySessions: serializeTourneySessionsForFirestore(nextTS),
          updatedAt: Date.now(),
        });
        summary.updatedAreas.push('대회 메인 대진표');
      }
    }
  } catch (e) {
    console.warn('Grade correction main tourney skipped:', e?.message || e);
  }

  // ---------------------------------------------------------
  // 3) 참가 신청 원본 (entries_individual / entries_team) 동기화
  // ---------------------------------------------------------
  try {
    const indSnap = await getDocs(collection(db, 'tournaments', tournamentId, 'entries_individual'));
    for (const d of indSnap.docs) {
      const data = d.data();
      const idHit = playerId && data.playerId === playerId;
      if (!idHit && !isTargetStr(data.name) && stripGradeSuffix(data.realName || data.name) !== pureTarget) {
        continue;
      }
      await updateDoc(d.ref, {
        name: newDisplayName,
        realName: cleanReal,
        grade: finalGrade,
        gradePlus: finalPm === '+',
        plusMinus: finalPm,
      });
      if (!summary.updatedAreas.includes('개인 참가신청')) summary.updatedAreas.push('개인 참가신청');
    }

    const teamSnap = await getDocs(collection(db, 'tournaments', tournamentId, 'entries_team'));
    for (const d of teamSnap.docs) {
      const data = d.data();
      if (teamId && d.id !== teamId) continue;
      let tChanged = false;
      const nextMembers = (data.members || []).map((m, idx) => {
        const hit =
          (teamId && memberIdx !== null && idx === memberIdx) ||
          (playerId && m.playerId === playerId) ||
          isTargetStr(m.name);
        if (!hit) return m;
        tChanged = true;
        return {
          ...m,
          name: newDisplayName,
          realName: cleanReal,
          grade: finalGrade,
          gradePlus: finalPm === '+',
          plusMinus: finalPm,
        };
      });
      if (!tChanged) continue;

      const sortedG = nextMembers
        .map((m) => Number(m.grade))
        .filter((n) => !Number.isNaN(n))
        .sort((a, b) => a - b);
      const nextSum = (sortedG.length >= 3 ? sortedG.slice(0, 3) : sortedG).reduce((a, b) => a + b, 0);
      await updateDoc(d.ref, {
        members: nextMembers,
        gradeSum: nextSum,
        ...(isTargetStr(data.captainName) ? { captainName: newDisplayName } : {}),
      });
      if (!summary.updatedAreas.includes('단체 참가신청')) summary.updatedAreas.push('단체 참가신청');
    }
  } catch (e) {
    console.warn('Grade correction entries skipped:', e?.message || e);
  }

  // ---------------------------------------------------------
  // 4) 확정 조 배정 (group_assignments) 동기화 + 단체전 부수 합산 제한 검증
  // ---------------------------------------------------------
  const structuresById = {};
  (tourneyData?.matchStructures || []).forEach((s) => {
    if (s?.structureId) structuresById[s.structureId] = s;
  });
  if (structure?.structureId) structuresById[structure.structureId] = structure;

  try {
    const assignSnap = await getDocs(collection(db, 'tournaments', tournamentId, 'group_assignments'));
    for (const d of assignSnap.docs) {
      const data = d.data();
      const divStr = structuresById[d.id] || structure || null;
      let aChanged = false;

      const nextGroups = (data.groups || []).map((g) => ({
        ...g,
        entries: (g.entries || []).map((entry) => {
          // 단체전 팀원인 경우
          if (Array.isArray(entry.members) && entry.members.length > 0) {
            if (teamId && entry.id !== teamId) return entry;
            let memChanged = false;
            const nextMembers = entry.members.map((m, idx) => {
              const hit =
                (teamId && memberIdx !== null && idx === memberIdx) ||
                (playerId && m.playerId === playerId) ||
                isTargetStr(m.name);
              if (!hit) return m;
              memChanged = true;
              return {
                ...m,
                name: newDisplayName,
                realName: cleanReal,
                grade: finalGrade,
                gradePlus: finalPm === '+',
                plusMinus: finalPm,
              };
            });
            if (!memChanged) return entry;
            aChanged = true;

            const check = divStr?.eventType === 'team' ? validateTeamEntry(nextMembers, divStr) : null;
            const nextSum =
              check !== null
                ? check.gradeSum
                : nextMembers
                    .map((m) => Number(m.grade))
                    .filter((n) => !Number.isNaN(n))
                    .sort((a, b) => a - b)
                    .slice(0, 3)
                    .reduce((a, b) => a + b, 0);

            if (check && !check.isValid) {
              summary.gradeSumWarnings.push(
                `[${entry.teamName}] 부수 정정 후 팀 기준 초과 경고: ${check.errors.join(' / ')}`
              );
            }

            return {
              ...entry,
              members: nextMembers,
              gradeSum: nextSum,
              gradeSumWarning: check && !check.isValid ? check.errors.join(' / ') : '',
              ...(isTargetStr(entry.captainName) ? { captainName: newDisplayName } : {}),
            };
          }

          // 개인전 참가자인 경우
          const indHit =
            (playerId && entry.playerId === playerId) ||
            isTargetStr(entry.name);
          if (!indHit) return entry;
          aChanged = true;
          return {
            ...entry,
            name: newDisplayName,
            realName: cleanReal,
            grade: finalGrade,
            gradePlus: finalPm === '+',
            plusMinus: finalPm,
          };
        }),
      }));

      if (aChanged) {
        await setDoc(d.ref, { groups: nextGroups, updatedAt: serverTimestamp() }, { merge: true });
        if (!summary.updatedAreas.includes('조 배정')) summary.updatedAreas.push('조 배정');
      }
    }
  } catch (e) {
    console.warn('Grade correction group_assignments skipped:', e?.message || e);
  }

  // ---------------------------------------------------------
  // 5) 개인전 부서 (ind_divisions), 단체전 예선 (team_leagues), 본선 (brackets) 동기화
  // ---------------------------------------------------------
  try {
    // 5-A. ind_divisions
    const indDivSnap = await getDocs(collection(db, 'tournaments', tournamentId, 'ind_divisions'));
    for (const d of indDivSnap.docs) {
      const data = d.data();
      let changed = false;
      const nextLeagues = (data.leagueSessions || []).map((g) => {
        const hit =
          (g.players || []).some(isTargetStr) ||
          (g.matches || []).some((m) => isTargetStr(m.p1) || isTargetStr(m.p2) || isTargetStr(m.referee) || isTargetStr(m.ref)) ||
          (g.withdrawnPlayers || []).some(isTargetStr) ||
          Object.keys(g.tieBreakers || {}).some(isTargetStr);
        if (!hit) return g;
        changed = true;
        const nextTie = {};
        Object.entries(g.tieBreakers || {}).forEach(([k, v]) => {
          nextTie[replaceStr(k)] = v;
        });
        return {
          ...g,
          players: (g.players || []).map(replaceStr),
          ...(Array.isArray(g.withdrawnPlayers) ? { withdrawnPlayers: g.withdrawnPlayers.map(replaceStr) } : {}),
          matches: (g.matches || []).map((m) => ({
            ...m,
            p1: replaceStr(m.p1),
            p2: replaceStr(m.p2),
            ...(m.referee !== undefined ? { referee: replaceStr(m.referee) } : {}),
            ...(m.ref !== undefined ? { ref: replaceStr(m.ref) } : {}),
            ...(m.withdrawnPlayer ? { withdrawnPlayer: replaceStr(m.withdrawnPlayer) } : {}),
          })),
          tieBreakers: nextTie,
        };
      });

      const rawTS = deserializeTourneySessionsFromFirestore(data.tourneySessions);
      const nextTS = rawTS.map((ts) => {
        const hit =
          (ts.entryList || []).some(isTargetStr) ||
          Object.values(ts.seeds || {}).some(isTargetStr) ||
          (ts.rounds || []).some((rnd) =>
            (rnd || []).some((m) => isTargetStr(m?.p1) || isTargetStr(m?.p2) || isTargetStr(m?.winner))
          );
        if (!hit) return ts;
        changed = true;
        const nextSeeds = {};
        Object.entries(ts.seeds || {}).forEach(([slot, v]) => {
          nextSeeds[slot] = replaceStr(v);
        });
        return {
          ...ts,
          entryList: (ts.entryList || []).map(replaceStr),
          seeds: nextSeeds,
          rounds: (ts.rounds || []).map((rnd) =>
            (rnd || []).map((m) => ({
              ...m,
              p1: replaceStr(m.p1),
              p2: replaceStr(m.p2),
              winner: replaceStr(m.winner),
            }))
          ),
        };
      });

      if (changed) {
        await setDoc(
          d.ref,
          {
            leagueSessions: nextLeagues,
            tourneySessions: serializeTourneySessionsForFirestore(nextTS),
            updatedAt: Date.now(),
          },
          { merge: true }
        );
        if (!summary.updatedAreas.includes('개인전 대진표')) summary.updatedAreas.push('개인전 대진표');
      }
    }

    // 5-B. team_leagues (세부 경기 출전자명 playersA/playersB 동기화)
    const tlSnap = await getDocs(collection(db, 'tournaments', tournamentId, 'team_leagues'));
    for (const d of tlSnap.docs) {
      const data = d.data();
      const list = extractLeagueMatches(data);
      let changed = false;
      const nextList = list.map((m) => {
        const subHit = (m.subMatches || []).some(
          (sub) => (sub.playersA || []).some(isTargetStr) || (sub.playersB || []).some(isTargetStr)
        );
        if (!subHit) return m;
        changed = true;
        return {
          ...m,
          subMatches: (m.subMatches || []).map((sub) => ({
            ...sub,
            playersA: (sub.playersA || []).map(replaceStr),
            playersB: (sub.playersB || []).map(replaceStr),
          })),
        };
      });
      if (changed) {
        const { matchesMap, matchOrder } = buildMatchesMapPayload(nextList);
        await setDoc(
          d.ref,
          { matchesMap, matchOrder, matches: nextList, updatedAt: serverTimestamp() },
          { merge: true }
        );
        if (!summary.updatedAreas.includes('단체전 예선 오더')) summary.updatedAreas.push('단체전 예선 오더');
      }
    }

    // 5-C. brackets (개인전 및 단체전 본선 브래킷)
    const brSnap = await getDocs(collection(db, 'tournaments', tournamentId, 'brackets'));
    for (const d of brSnap.docs) {
      const data = d.data();
      let changed = false;

      if (data.eventType === 'team' && Array.isArray(data.rounds)) {
        const nextRounds = data.rounds.map((r) => ({
          ...r,
          matches: (r.matches || []).map((m) => {
            const subHit = (m.subMatches || []).some(
              (sub) => (sub.playersA || []).some(isTargetStr) || (sub.playersB || []).some(isTargetStr)
            );
            if (!subHit) return m;
            changed = true;
            return {
              ...m,
              subMatches: (m.subMatches || []).map((sub) => ({
                ...sub,
                playersA: (sub.playersA || []).map(replaceStr),
                playersB: (sub.playersB || []).map(replaceStr),
              })),
            };
          }),
        }));
        if (changed) {
          await setDoc(d.ref, { rounds: nextRounds, updatedAt: serverTimestamp() }, { merge: true });
          if (!summary.updatedAreas.includes('단체전 본선')) summary.updatedAreas.push('단체전 본선');
        }
      } else {
        const roundsArr = deserializeRoundsFromFirestore(data.rounds, data.roundsMap);
        const entryHit = (data.entryList || []).some(isTargetStr);
        const roundHit = roundsArr.some((rnd) =>
          (rnd || []).some((m) => isTargetStr(m?.p1) || isTargetStr(m?.p2) || isTargetStr(m?.winner))
        );
        if (entryHit || roundHit) {
          const nextRounds = roundsArr.map((rnd) =>
            (rnd || []).map((m) => ({
              ...m,
              p1: replaceStr(m.p1),
              p2: replaceStr(m.p2),
              winner: replaceStr(m.winner),
            }))
          );
          await setDoc(
            d.ref,
            {
              entryList: (data.entryList || []).map(replaceStr),
              roundsMap: serializeRoundsForFirestore(nextRounds),
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
          if (!summary.updatedAreas.includes('본선 토너먼트')) summary.updatedAreas.push('본선 토너먼트');
        }
      }
    }
  } catch (e) {
    console.warn('Grade correction divisions/brackets skipped:', e?.message || e);
  }

  // ---------------------------------------------------------
  // 6) 테이블 현황판 (table_board/main) & 감사 로그 (exception_logs)
  // ---------------------------------------------------------
  try {
    const boardRef = doc(db, 'tournaments', tournamentId, 'table_board', 'main');
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(boardRef);
      if (!snap.exists()) return;
      const board = snap.data();
      let bChanged = false;

      const patchSnap = (m) => {
        if (!m) return m;
        if (!isTargetStr(m.sideA) && !isTargetStr(m.sideB)) return m;
        bChanged = true;
        return { ...m, sideA: replaceStr(m.sideA), sideB: replaceStr(m.sideB) };
      };

      const nextFloors = (board.floors || []).map((fl) => ({
        ...fl,
        cells: (fl.cells || []).map((c) => ({
          ...c,
          currentMatch: patchSnap(c.currentMatch),
          lastFinishedMatch: patchSnap(c.lastFinishedMatch),
          queue: Array.isArray(c.queue) ? c.queue.map(patchSnap) : c.queue,
        })),
      }));
      const nextGlobalQ = Array.isArray(board.globalQueue) ? board.globalQueue.map(patchSnap) : [];
      const nextCalls = Array.isArray(board.recentCalls)
        ? board.recentCalls.map((call) => {
            if (!isTargetStr(call?.sideA) && !isTargetStr(call?.sideB)) return call;
            bChanged = true;
            return { ...call, sideA: replaceStr(call.sideA), sideB: replaceStr(call.sideB) };
          })
        : [];

      if (bChanged) {
        tx.update(
          boardRef,
          sanitizeTableBoardForFirestore({
            floors: nextFloors,
            globalQueue: nextGlobalQ,
            recentCalls: nextCalls,
            updatedAt: Date.now(),
            updatedBy: actorName || '운영자',
          })
        );
        summary.updatedAreas.push('테이블 현황판');
      }
    });
  } catch (e) {
    console.warn('Grade correction table_board skipped:', e?.message || e);
  }

  // 영구 감사 로그 기록
  try {
    const logRef = doc(collection(db, 'tournaments', tournamentId, 'exception_logs'));
    await setDoc(logRef, {
      structureId: structure?.structureId || 'global',
      divisionName: structure?.name || '전체',
      action: 'GRADE_CORRECTION',
      detail: `${oldDisplayName} → ${newDisplayName} (${getGradeLabel(finalGrade, finalPm)}) | 사유: ${reason || '부수 정정'} | 처리자: ${actorName}`,
      warnings: summary.gradeSumWarnings,
      createdAt: serverTimestamp(),
    });
  } catch (_) {}

  return summary;
}
