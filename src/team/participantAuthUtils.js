// src/team/participantAuthUtils.js
// v13.4.5 참가 선수 4자리 PIN 공용 본인 확인 엔진
// - App.js (참가선수 로그인 · 셀프 점수 입력) & CertificatePrintModal.js (내 상장 저장 본인 확인) 단일 공용 모듈
// - 익명 인증(ensureAnonymousAuth) 선행 보장 및 미로드 컬렉션(global/playerDb, group_assignments, entries_*) 지연 1회 조회 지원

import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { db as defaultDb, ensureAnonymousAuth } from '../../firebaseConfig';
import {
  extractPhoneLast4,
  hasDecimalGradeError,
  DEFAULT_CLUB_KEY,
  formatPlayerShortName,
  normalizeName,
  normalizePlayerRecord,
  stripGradeSuffix,
  toSafeDocId,
} from '../../appUtils';

export function makeSelfProfileDocId(realName = '') {
  const pure = stripGradeSuffix(realName || '').trim();
  return toSafeDocId(pure || 'player');
}

export function overlaySelfProfilesOnPlayers(players = [], selfProfiles = []) {
  const baseList = Array.isArray(players) ? players : [];
  const overrides = Array.isArray(selfProfiles) ? selfProfiles : [];
  if (overrides.length === 0) return baseList;

  const byPure = new Map();
  overrides.forEach((sp) => {
    if (!sp) return;
    const pure = stripGradeSuffix(sp.realName || sp.name || '');
    if (!pure) return;
    const prev = byPure.get(pure);
    if (!prev || Number(sp.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
      byPure.set(pure, sp);
    }
  });

  const matchedPure = new Set();
  const merged = baseList.map((p) => {
    const pure = stripGradeSuffix(p.realName || p.name || '');
    const ov = pure ? byPure.get(pure) : null;
    if (!ov) return p;
    matchedPure.add(pure);
    const nextGrade =
      ov.grade !== null && ov.grade !== undefined ? Number(ov.grade) : p.grade;
    const nextPm = ov.plusMinus !== undefined ? ov.plusMinus : p.plusMinus || '';
    const nextReal = ov.realName || p.realName || pure;
    const nextName =
      ov.name ||
      (nextGrade !== null && nextGrade !== undefined
        ? formatPlayerShortName(nextReal, nextGrade, nextPm)
        : p.name);
    const nextClub =
      ov.club !== undefined && ov.club !== null
        ? String(ov.club).trim() || DEFAULT_CLUB_KEY
        : p.club || DEFAULT_CLUB_KEY;
    const nextPin = String(ov.pin || '').replace(/[^0-9]/g, '').length === 4 ? String(ov.pin).replace(/[^0-9]/g, '') : p.pin;
    return normalizePlayerRecord({
      ...p,
      name: nextName,
      realName: nextReal,
      grade: nextGrade,
      gradePlus: nextPm === '+',
      plusMinus: nextPm,
      club: nextClub,
      teamName: ov.teamName !== undefined ? String(ov.teamName || '').trim() : p.teamName || '',
      pin: nextPin,
      scorerPin: p.isScorer ? nextPin || p.scorerPin : p.scorerPin,
      selfProfileUpdatedAt: ov.updatedAt || Date.now(),
    });
  });

  byPure.forEach((ov, pure) => {
    if (matchedPure.has(pure)) return;
    const nextReal = ov.realName || pure;
    const nextGrade = ov.grade !== null && ov.grade !== undefined ? Number(ov.grade) : 6;
    const nextPm = ov.plusMinus || (ov.gradePlus ? '+' : '');
    merged.push(
      normalizePlayerRecord({
        name: ov.name || formatPlayerShortName(nextReal, nextGrade, nextPm),
        realName: nextReal,
        grade: nextGrade,
        gradePlus: nextPm === '+',
        plusMinus: nextPm,
        club: String(ov.club || '').trim() || DEFAULT_CLUB_KEY,
        teamName: String(ov.teamName || '').trim(),
        pin: String(ov.pin || '').replace(/[^0-9]/g, ''),
        playerId: ov.playerId || null,
        selfProfileUpdatedAt: ov.updatedAt || Date.now(),
      })
    );
  });

  return merged;
}

function normalizePinDigits(val) {
  return String(val ?? '').replace(/[^0-9]/g, '').trim();
}

function makeNameMatcher(rawInput) {
  const normInput = normalizeName(rawInput);
  const pureInput = stripGradeSuffix(rawInput);
  return (candidateName, candidateReal = '') => {
    const n1 = normalizeName(candidateName || '');
    const p1 = stripGradeSuffix(candidateReal || candidateName || '');
    return Boolean((normInput && n1 && normInput === n1) || (pureInput && p1 && pureInput === p1));
  };
}

function makePinMatcher(cleanPin) {
  return (candidatePins = []) =>
    (candidatePins || [])
      .map((v) => normalizePinDigits(v))
      .some((p) => p.length === 4 && p === cleanPin);
}

/**
 * 참가 선수 성명 + 4자리 PIN 통합 검증 함수
 *
 * @param {Object} params
 * @param {string} params.rawName - 사용자 입력 성명
 * @param {string} params.rawPin - 사용자 입력 4자리 PIN
 * @param {'scoring'|'certificate'} [params.purpose='scoring'] - 용도 ('scoring': 점수 입력 로그인, 'certificate': 내 상장 본인 확인)
 * @param {Object} [params.db] - Firestore 인스턴스 (기본값: firebaseConfig.db)
 * @param {Object|null} [params.activeTournament] - 현재 활성 대회 객체
 * @param {Array} [params.tournaments] - 전체 대회 목록 (로비 로그인 폴백용)
 * @param {Array} [params.globalPlayers] - 메모리에 로드된 공용 선수 DB
 * @param {Array} [params.individualEntries] - 메모리에 로드된 개인전 신청 목록
 * @param {Array} [params.teamEntries] - 메모리에 로드된 단체전 신청 목록
 * @param {Object} [params.groupAssignmentsMap] - 메모리에 로드된 조 배정 맵
 * @param {Array} [params.rawAwardees] - (certificate 전용) 수상자 원천 데이터
 * @param {boolean} [params.allowLeagueSelfScore=true] - (scoring 전용) 리그 셀프 입력 허용 여부
 * @param {boolean} [params.allowTourneySelfScore=true] - (scoring 전용) 토너먼트 셀프 입력 허용 여부
 *
 * @returns {Promise<{
 *   ok: boolean,
 *   reason?: 'decimal_grade'|'invalid_input'|'pending'|'self_score_disabled'|'not_found',
 *   pendingName?: string,
 *   identity?: Object,
 *   loadedGlobalPlayers?: Array|null
 * }>}
 */
export async function verifyParticipantPin({
  rawName = '',
  rawPin = '',
  purpose = 'scoring',
  db = defaultDb,
  activeTournament = null,
  tournaments = [],
  globalPlayers = [],
  individualEntries = [],
  teamEntries = [],
  groupAssignmentsMap = {},
  rawAwardees = [],
  allowLeagueSelfScore = true,
  allowTourneySelfScore = true,
} = {}) {
  const trimmedName = String(rawName || '').trim();
  if (hasDecimalGradeError(trimmedName)) {
    return { ok: false, reason: 'decimal_grade', loadedGlobalPlayers: null };
  }

  const cleanPin = normalizePinDigits(rawPin);
  if (!trimmedName || cleanPin.length !== 4) {
    return { ok: false, reason: 'invalid_input', loadedGlobalPlayers: null };
  }

  // 비로그인 관전자 상태에서도 global/playerDb 읽기 규칙(isSignedIn)이 통과되도록 익명 세션 선행 확보
  await ensureAnonymousAuth().catch(() => null);

  const matchesPlayerName = makeNameMatcher(trimmedName);
  const matchesPin = makePinMatcher(cleanPin);
  const isCertificateMode = purpose === 'certificate';
  const fallbackPin = activeTournament?.selfScoringPin || '';
  const isEnhanced = Boolean(
    activeTournament &&
      Array.isArray(activeTournament.divisions) &&
      activeTournament.divisions.length > 0
  );

  let loadedGlobalPlayers = null;
  let loadedSelfProfiles = null;
  const resolveSelfProfiles = async () => {
    if (Array.isArray(loadedSelfProfiles)) return loadedSelfProfiles;
    if (!db) {
      loadedSelfProfiles = [];
      return loadedSelfProfiles;
    }
    try {
      const spSnap = await getDocs(collection(db, 'player_self_profiles'));
      loadedSelfProfiles = spSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      return loadedSelfProfiles;
    } catch (_) {
      loadedSelfProfiles = [];
      return loadedSelfProfiles;
    }
  };

  const resolveGlobalPlayers = async () => {
    const spList = await resolveSelfProfiles();
    if (Array.isArray(globalPlayers) && globalPlayers.length > 0) {
      return overlaySelfProfilesOnPlayers(globalPlayers, spList);
    }
    if (Array.isArray(loadedGlobalPlayers)) {
      return loadedGlobalPlayers;
    }
    if (!db) return overlaySelfProfilesOnPlayers([], spList);
    try {
      const snap = await getDoc(doc(db, 'global', 'playerDb'));
      if (snap.exists() && Array.isArray(snap.data()?.players)) {
        const base = snap
          .data()
          .players.map(normalizePlayerRecord)
          .filter((p) => p && p.name);
        loadedGlobalPlayers = overlaySelfProfilesOnPlayers(base, spList);
        return loadedGlobalPlayers;
      }
    } catch (_) {}
    loadedGlobalPlayers = overlaySelfProfilesOnPlayers([], spList);
    return loadedGlobalPlayers;
  };

  // =========================================================================
  // 0순위 (상장 전용): 수상자 원천 데이터 내장 PIN 즉시 대조 (추가 읽기 0회)
  // =========================================================================
  if (isCertificateMode && Array.isArray(rawAwardees) && rawAwardees.length > 0) {
    for (const a of rawAwardees) {
      if (!a) continue;
      if (!a.isTeam && matchesPlayerName(a.name, a.realName) && matchesPin([a.pin, fallbackPin])) {
        return {
          ok: true,
          loadedGlobalPlayers,
          identity: {
            name: a.name || a.realName || trimmedName,
            realName: a.realName || stripGradeSuffix(a.name || trimmedName),
            pin: cleanPin,
            playerId: a.playerId || null,
            teamId: null,
            teamName: '',
            scope: 'own',
            source: 'awardee',
            verified: true,
            tournamentId: activeTournament?.id || null,
          },
        };
      }
      if (a.isTeam && Array.isArray(a.members)) {
        const mem = a.members.find(
          (m) =>
            matchesPlayerName(m.name, m.realName) &&
            matchesPin([m.pin, a.captainPin, fallbackPin])
        );
        if (mem) {
          return {
            ok: true,
            loadedGlobalPlayers,
            identity: {
              name: mem.name || mem.realName || trimmedName,
              realName: mem.realName || stripGradeSuffix(mem.name || trimmedName),
              pin: cleanPin,
              playerId: mem.playerId || null,
              teamId: a.teamId || null,
              teamName: a.teamName || '',
              scope: 'own',
              source: 'awardee',
              verified: true,
              tournamentId: activeTournament?.id || null,
            },
          };
        }
      }
    }
  }

  // 공용 선수 DB + 본인 수정 프로필 확보
  const dbPlayersList = await resolveGlobalPlayers();
  const selfProfileHit = (loadedSelfProfiles || []).find((sp) =>
    matchesPlayerName(sp?.name, sp?.realName)
  );
  if (selfProfileHit && normalizePinDigits(selfProfileHit.pin).length === 4) {
    if (normalizePinDigits(selfProfileHit.pin) !== cleanPin) {
      return { ok: false, reason: 'not_found', loadedGlobalPlayers };
    }
  }
  const matchingDbList = (dbPlayersList || []).filter((p) =>
    matchesPlayerName(p.name, p.realName)
  );
  const dbScorerHit = matchingDbList.find(
    (p) => p.isScorer && matchesPin([p.scorerPin, p.pin, extractPhoneLast4(p.phone)])
  );
  const dbPinHit =
    dbScorerHit ||
    matchingDbList.find((p) =>
      matchesPin([p.pin, p.scorerPin, extractPhoneLast4(p.phone)])
    ) ||
    null;

  // =========================================================================
  // 1순위 (점수 입력): 공용 선수 DB에서 운영자가 지정한 진행자(isScorer === true)
  // =========================================================================
  if (!isCertificateMode && dbScorerHit) {
    const scope = dbScorerHit.scorerScope === 'all' ? 'all' : 'own';
    return {
      ok: true,
      loadedGlobalPlayers,
      identity: {
        name: dbScorerHit.name,
        realName: dbScorerHit.realName || stripGradeSuffix(dbScorerHit.name),
        pin: cleanPin,
        playerId: dbScorerHit.playerId || null,
        grade: dbScorerHit.grade ?? null,
        gradePlus: Boolean(dbScorerHit.gradePlus),
        plusMinus: dbScorerHit.plusMinus || (dbScorerHit.gradePlus ? '+' : ''),
        club: dbScorerHit.club || '',
        teamId: null,
        teamName: dbScorerHit.teamName || '',
        scope,
        source: 'playerDb',
        verified: true,
        tournamentId: null,
      },
    };
  }

  // =========================================================================
  // 1순위 (상장 전용): 공용 선수 DB PIN 일치 시 즉시 통과 (서브컬렉션 조회 생략)
  // =========================================================================
  if (isCertificateMode && dbPinHit) {
    return {
      ok: true,
      loadedGlobalPlayers,
      identity: {
        name: dbPinHit.name || dbPinHit.realName || trimmedName,
        realName: dbPinHit.realName || stripGradeSuffix(dbPinHit.name || trimmedName),
        pin: cleanPin,
        playerId: dbPinHit.playerId || null,
        grade: dbPinHit.grade ?? null,
        gradePlus: Boolean(dbPinHit.gradePlus),
        plusMinus: dbPinHit.plusMinus || (dbPinHit.gradePlus ? '+' : ''),
        club: dbPinHit.club || '',
        teamId: null,
        teamName: dbPinHit.teamName || '',
        scope: 'own',
        source: 'playerDbSelf',
        verified: true,
        tournamentId: activeTournament?.id || null,
      },
    };
  }

  // =========================================================================
  // 2순위: 오픈·다중부서 대회 참가신청(entries_individual / entries_team) 및 조배정(group_assignments)
  // =========================================================================
  if (activeTournament?.id && isEnhanced) {
    let indList = Array.isArray(individualEntries) ? individualEntries : [];
    let teamList = Array.isArray(teamEntries) ? teamEntries : [];
    let assignMap = groupAssignmentsMap && typeof groupAssignmentsMap === 'object' ? groupAssignmentsMap : {};

    const needFetchInd = indList.length === 0;
    const needFetchTeam = teamList.length === 0;
    const needFetchAssign = Object.keys(assignMap).length === 0;

    if (db && (needFetchInd || needFetchTeam || needFetchAssign)) {
      try {
        const [iSnap, tSnap, aSnap] = await Promise.all([
          needFetchInd
            ? getDocs(collection(db, 'tournaments', activeTournament.id, 'entries_individual')).catch(() => null)
            : Promise.resolve(null),
          needFetchTeam
            ? getDocs(collection(db, 'tournaments', activeTournament.id, 'entries_team')).catch(() => null)
            : Promise.resolve(null),
          needFetchAssign
            ? getDocs(collection(db, 'tournaments', activeTournament.id, 'group_assignments')).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (iSnap) indList = iSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (tSnap) teamList = tSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (aSnap) {
          const m = {};
          aSnap.docs.forEach((d) => {
            m[d.id] = d.data();
          });
          assignMap = m;
        }
      } catch (_) {}
    }

    // 2-A) 개인전 참가신청 원본
    const indHit = indList.find(
      (e) =>
        e &&
        e.status !== 'rejected' &&
        matchesPlayerName(e.name, e.realName) &&
        matchesPin([e.pin, fallbackPin])
    );
    if (indHit) {
      if (!isCertificateMode && indHit.status === 'pending') {
        return {
          ok: false,
          reason: 'pending',
          pendingName: indHit.name || trimmedName,
          loadedGlobalPlayers,
        };
      }
      return {
        ok: true,
        loadedGlobalPlayers,
        identity: {
          name: indHit.name || indHit.realName || trimmedName,
          realName: indHit.realName || stripGradeSuffix(indHit.name || trimmedName),
          pin: cleanPin,
          playerId: indHit.playerId || null,
          teamId: null,
          teamName: '',
          scope: 'own',
          source: 'registration',
          verified: true,
          tournamentId: activeTournament.id,
        },
      };
    }

    // 2-B) 단체전 참가신청 원본 (대표자 + 팀원 전체 대조)
    const teamHit = teamList.find((te) => {
      if (!te || te.status === 'rejected') return false;
      const captainHit =
        matchesPlayerName(te.captainName, te.captainRealName) &&
        matchesPin([te.captainPin, te.pin, fallbackPin]);
      const memberHit = (te.members || []).some(
        (m) =>
          matchesPlayerName(m.name, m.realName) &&
          matchesPin([m.pin, te.captainPin, te.pin, fallbackPin])
      );
      return captainHit || memberHit;
    });
    if (teamHit) {
      if (!isCertificateMode && teamHit.status === 'pending') {
        return {
          ok: false,
          reason: 'pending',
          pendingName: trimmedName,
          loadedGlobalPlayers,
        };
      }
      const matchedMem = (teamHit.members || []).find(
        (m) =>
          matchesPlayerName(m.name, m.realName) &&
          matchesPin([m.pin, teamHit.captainPin, teamHit.pin, fallbackPin])
      ) || (teamHit.members || []).find((m) => matchesPlayerName(m.name, m.realName));
      const resolvedName = matchedMem?.name || teamHit.captainName || trimmedName;
      return {
        ok: true,
        loadedGlobalPlayers,
        identity: {
          name: resolvedName,
          realName:
            matchedMem?.realName ||
            teamHit.captainRealName ||
            stripGradeSuffix(resolvedName),
          pin: cleanPin,
          playerId: matchedMem?.playerId || null,
          teamId: teamHit.id || null,
          teamName: teamHit.teamName || '',
          scope: 'own',
          source: 'registration',
          verified: true,
          tournamentId: activeTournament.id,
        },
      };
    }

    // 2-C) 확정 조 배정(group_assignments) 대조
    let assignedHit = null;
    Object.values(assignMap || {}).some((assignDoc) =>
      (assignDoc?.groups || []).some((g) =>
        (g.entries || []).some((entry) => {
          if (!entry) return false;
          if (Array.isArray(entry.members) && entry.members.length > 0) {
            const capHit =
              matchesPlayerName(entry.captainName, entry.captainRealName) &&
              matchesPin([entry.captainPin, entry.pin, fallbackPin]);
            const mem = entry.members.find(
              (m) =>
                matchesPlayerName(m.name, m.realName) &&
                matchesPin([m.pin, entry.captainPin, entry.pin, fallbackPin])
            );
            if (mem || capHit) {
              const rName = mem?.name || entry.captainName || trimmedName;
              assignedHit = {
                name: rName,
                realName:
                  mem?.realName ||
                  entry.captainRealName ||
                  stripGradeSuffix(rName),
                pin: cleanPin,
                playerId: mem?.playerId || null,
                teamId: entry.id || null,
                teamName: entry.teamName || '',
                scope: 'own',
                source: 'registration',
                verified: true,
                tournamentId: activeTournament.id,
              };
              return true;
            }
          } else if (
            matchesPlayerName(entry.name, entry.realName) &&
            matchesPin([entry.pin, fallbackPin])
          ) {
            const rName = entry.name || entry.realName || trimmedName;
            assignedHit = {
              name: rName,
              realName: entry.realName || stripGradeSuffix(rName),
              pin: cleanPin,
              playerId: entry.playerId || null,
              teamId: null,
              teamName: '',
              scope: 'own',
              source: 'registration',
              verified: true,
              tournamentId: activeTournament.id,
            };
            return true;
          }
          return false;
        })
      )
    );
    if (assignedHit) {
      return { ok: true, loadedGlobalPlayers, identity: assignedHit };
    }
  }

  // =========================================================================
  // 3순위: 구형 대회 registrations 배열 대조
  // =========================================================================
  const candidateTournaments = activeTournament
    ? [activeTournament]
    : Array.isArray(tournaments)
    ? tournaments
    : [];
  let foundPendingName = null;

  for (const tourney of candidateTournaments) {
    const regs = Array.isArray(tourney?.registrations) ? tourney.registrations : [];
    const tFallbackPin = tourney?.selfScoringPin || '';
    const matched = regs.find(
      (r) =>
        r &&
        r.status !== 'rejected' &&
        matchesPlayerName(r.name, r.realName) &&
        matchesPin([r.pin, extractPhoneLast4(r.phone), tFallbackPin])
    );
    if (!matched) continue;

    if (!isCertificateMode && matched.status !== 'approved') {
      foundPendingName = matched.name || trimmedName;
      continue;
    }

    if (!isCertificateMode) {
      const tLeagueAllow =
        tourney.details?.allowLeagueSelfScore ?? (tourney.details?.allowPlayerSelfScore !== false);
      const tTourneyAllow =
        tourney.details?.allowTourneySelfScore ?? (tourney.details?.allowPlayerSelfScore !== false);
      if (!tLeagueAllow && !tTourneyAllow) {
        return { ok: false, reason: 'self_score_disabled', loadedGlobalPlayers };
      }
    }

    return {
      ok: true,
      loadedGlobalPlayers,
      identity: {
        name: matched.name || matched.realName || trimmedName,
        realName: matched.realName || stripGradeSuffix(matched.name || trimmedName),
        pin: cleanPin,
        playerId: matched.playerId || null,
        teamId: null,
        teamName: '',
        scope: 'own',
        source: 'registration',
        verified: true,
        tournamentId: tourney.id,
      },
    };
  }

  if (foundPendingName) {
    return {
      ok: false,
      reason: 'pending',
      pendingName: foundPendingName,
      loadedGlobalPlayers,
    };
  }

  // =========================================================================
  // 4순위 (점수 입력): 공용 선수 DB 일반 선수 PIN / 휴대폰 뒷 4자리 대조
  // =========================================================================
  if (!isCertificateMode && dbPinHit) {
    if (activeTournament && !allowLeagueSelfScore && !allowTourneySelfScore) {
      return { ok: false, reason: 'self_score_disabled', loadedGlobalPlayers };
    }
    return {
      ok: true,
      loadedGlobalPlayers,
      identity: {
        name: dbPinHit.name || dbPinHit.realName || trimmedName,
        realName: dbPinHit.realName || stripGradeSuffix(dbPinHit.name || trimmedName),
        pin: cleanPin,
        playerId: dbPinHit.playerId || null,
        teamId: null,
        teamName: '',
        scope: 'own',
        source: 'playerDbSelf',
        verified: true,
        tournamentId: null,
      },
    };
  }

  // 5순위 (점수 입력/사전 회원 로그인): 아직 운영자 승인 대기 중인 공용 회원 가입 신청 여부 확인
  if (!isCertificateMode && db) {
    try {
      const mSnap = await getDocs(collection(db, 'player_member_requests'));
      const pendingMem = mSnap.docs
        .map((d) => d.data())
        .find(
          (r) =>
            r &&
            r.status === 'pending' &&
            matchesPlayerName(r.name, r.realName) &&
            matchesPin([r.pin])
        );
      if (pendingMem) {
        return {
          ok: false,
          reason: 'member_pending',
          pendingName: pendingMem.name || pendingMem.realName || trimmedName,
          loadedGlobalPlayers,
        };
      }
    } catch (_) {}
  }

  return { ok: false, reason: 'not_found', loadedGlobalPlayers };
}
