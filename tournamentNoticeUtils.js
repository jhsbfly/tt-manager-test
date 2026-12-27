// src/team/tournamentNoticeUtils.js
// v14.3 대회 개설 알림함 · 참가신청 직행 URL 딥링크 · 단톡방/밴드 원클릭 초대장 유틸리티

import { Platform } from 'react-native';
import { DEFAULT_CLUB_KEY } from '../../appUtils';

export const NOTICE_SCOPES = {
  ALL: 'all',       // 전체 지역 공용 DB 회원
  CLUBS: 'clubs',   // 지정 동호회 회원만
  NONE: 'none',     // 알림 안 보냄 (자체 연습·테스트)
};

export const MEMBER_NOTICE_MODES = {
  ALL: 'all',       // 전체 지역 대회 알림 받기
  MY_CLUB: 'myClub',// 내 동호회 대회만 받기
  MUTE: 'mute',     // 알림 끄기
};

const PREFS_STORAGE_KEY = 'tt_manager_notice_prefs_v1';
const SEEN_IDS_STORAGE_KEY = 'tt_manager_seen_tourneys_v1';

const VALID_DEEP_LINK_TABS = new Set([
  'overview',
  'registration',
  'bracketOverview',
  'play',
  'tableBoard',
  'results',
]);

/**
 * 초기 진입 URL 쿼리 파싱
 * - 전광판 새 창: ?scoreboard=1&tid=xxx&floor=all
 * - 대회/참가신청 직행 딥링크: ?tid=xxx&tab=registration (기본 tab: registration)
 */
export function getInitialDeepLinkLaunch() {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.location) {
    return {
      isStandalone: false,
      tournamentId: null,
      initialFloor: 'all',
      initialTab: 'overview',
      isDeepLink: false,
    };
  }
  try {
    const params = new URLSearchParams(window.location.search || '');
    const flag = params.get('scoreboard');
    const tid = (params.get('tid') || '').trim();
    const floor = (params.get('floor') || 'all').trim() || 'all';
    const rawTab = (params.get('tab') || '').trim();

    if ((flag === '1' || flag === 'true') && tid) {
      return {
        isStandalone: true,
        tournamentId: tid,
        initialFloor: floor,
        initialTab: 'tableBoard',
        isDeepLink: false,
      };
    }

    if (tid) {
      const safeTab = VALID_DEEP_LINK_TABS.has(rawTab) ? rawTab : 'registration';
      return {
        isStandalone: false,
        tournamentId: tid,
        initialFloor: 'all',
        initialTab: safeTab,
        isDeepLink: true,
      };
    }
  } catch (_) {}

  return {
    isStandalone: false,
    tournamentId: null,
    initialFloor: 'all',
    initialTab: 'overview',
    isDeepLink: false,
  };
}

/** URL에서 ?tid=... 파라미터 제거 (대회 목록 복귀 시 새로고침 재진입 방지) */
export function clearDeepLinkQueryOnWeb() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    if (window.location?.search && window.history?.replaceState) {
      const params = new URLSearchParams(window.location.search);
      if (params.has('tid') || params.has('tab')) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
  } catch (_) {}
}

/** 대회 참가신청 / 대회 요강 직행 URL 생성 */
export function buildTournamentDirectUrl(tournamentId, tab = 'registration') {
  const tid = String(tournamentId || '').trim();
  if (!tid) return '';
  const safeTab = VALID_DEEP_LINK_TABS.has(tab) ? tab : 'registration';
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
    const base = `${window.location.origin}${window.location.pathname}`;
    const params = new URLSearchParams();
    params.set('tid', tid);
    params.set('tab', safeTab);
    return `${base}?${params.toString()}`;
  }
  return `?tid=${encodeURIComponent(tid)}&tab=${encodeURIComponent(safeTab)}`;
}

/** 단톡방 · 네이버 밴드 공유용 대회 개설 초대 문구 생성 */
export function buildTournamentInviteMessage(tournament, options = {}) {
  if (!tournament) return '';
  const d = tournament.details || {};
  const title = tournament.name || tournament.title || '탁구대회';
  const regUrl = buildTournamentDirectUrl(tournament.id, 'registration');
  const overviewUrl = buildTournamentDirectUrl(tournament.id, 'overview');

  const lines = [`🏓 [${title}] 참가 접수 안내`];
  if (d.summary) {
    lines.push(String(d.summary).trim());
  }
  lines.push('');

  if (d.eventDate || tournament.date) {
    lines.push(`📅 일시: ${d.eventDate || tournament.date}`);
  }
  if (d.venue) {
    lines.push(`📍 장소: ${d.venue}${d.address ? ` (${d.address})` : ''}`);
  }
  if (d.regPeriod) {
    lines.push(`🗓️ 접수기간: ${d.regPeriod}`);
  }
  if (d.events) {
    lines.push(`🎯 종목: ${d.events}`);
  } else if (Array.isArray(tournament.divisions) && tournament.divisions.length > 0) {
    const divNames = tournament.divisions.map((dv) => dv.name).filter(Boolean).slice(0, 5);
    if (divNames.length > 0) {
      lines.push(`🎯 종목: ${divNames.join(', ')}${tournament.divisions.length > 5 ? ' 외' : ''}`);
    }
  }
  if (d.entryFee) {
    lines.push(`💳 참가비: ${d.entryFee}`);
  }
  if (d.organizer || d.host) {
    lines.push(`🏢 주관/주최: ${[d.organizer, d.host].filter(Boolean).join(' / ')}`);
  }

  const scope = tournament.noticeScope || NOTICE_SCOPES.ALL;
  const targetClubs = Array.isArray(tournament.noticeTargetClubs)
    ? tournament.noticeTargetClubs.filter(Boolean)
    : [];
  if (scope === NOTICE_SCOPES.CLUBS && targetClubs.length > 0) {
    lines.push(`📌 대상 동호회: ${targetClubs.join(', ')}`);
  }

  if (tournament.noticeMessage && String(tournament.noticeMessage).trim()) {
    lines.push('');
    lines.push(`📢 ${String(tournament.noticeMessage).trim()}`);
  }

  lines.push('');
  if (regUrl) {
    lines.push(`👉 참가 신청 바로가기:\n${regUrl}`);
  }
  if (options.includeOverviewLink && overviewUrl) {
    lines.push(`📄 대회 요강 보기:\n${overviewUrl}`);
  }
  lines.push('');
  lines.push('※ 공용 선수 DB에 사전 등록된 회원은 성명 입력만으로 간편 신청이 가능합니다.');

  return lines.join('\n').trim();
}

/** 알림 범위 표시 라벨 반환 */
export function getNoticeScopeBadgeText(tournament) {
  const scope = tournament?.noticeScope || NOTICE_SCOPES.ALL;
  if (scope === NOTICE_SCOPES.NONE) return '알림 비공개';
  if (scope === NOTICE_SCOPES.CLUBS) {
    const clubs = Array.isArray(tournament?.noticeTargetClubs)
      ? tournament.noticeTargetClubs.filter(Boolean)
      : [];
    if (clubs.length === 0) return '동호회 전용';
    if (clubs.length === 1) return `${clubs[0]} 대상`;
    return `${clubs[0]} 외 ${clubs.length - 1}곳`;
  }
  return '전체 지역 오픈';
}

/** 로컬 저장된 사용자 알림 수신 설정 로드 */
export function loadNoticePrefs() {
  const fallback = { mode: MEMBER_NOTICE_MODES.ALL, myClub: '' };
  if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const mode = Object.values(MEMBER_NOTICE_MODES).includes(parsed?.mode)
      ? parsed.mode
      : MEMBER_NOTICE_MODES.ALL;
    return {
      mode,
      myClub: String(parsed?.myClub || '').trim(),
    };
  } catch (_) {
    return fallback;
  }
}

export function saveNoticePrefs(prefs) {
  if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        mode: prefs?.mode || MEMBER_NOTICE_MODES.ALL,
        myClub: String(prefs?.myClub || '').trim(),
      })
    );
  } catch (_) {}
}

/** 읽음 처리된 대회 ID 집합 로드/저장 */
export function loadSeenTournamentIds() {
  if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SEEN_IDS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

export function saveSeenTournamentIds(ids = []) {
  if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return;
  try {
    const deduped = Array.from(new Set((ids || []).filter(Boolean))).slice(-200);
    localStorage.setItem(SEEN_IDS_STORAGE_KEY, JSON.stringify(deduped));
  } catch (_) {}
}

function normClubKey(c) {
  const s = String(c || '').trim();
  if (!s || s === DEFAULT_CLUB_KEY || s === '기본동호회' || s === '기본클럽') return '';
  return s.replace(/\s+/g, '').toLowerCase();
}

/**
 * 사용자의 알림 설정 + 대회의 알림 범위를 교차 필터링하여 알림함에 표시할 대회 목록 반환
 */
export function filterVisibleNoticeTournaments(
  tournaments = [],
  prefs = { mode: MEMBER_NOTICE_MODES.ALL, myClub: '' },
  playerClub = ''
) {
  const mode = prefs?.mode || MEMBER_NOTICE_MODES.ALL;
  if (mode === MEMBER_NOTICE_MODES.MUTE) return [];

  const effectiveMyClub = normClubKey(prefs?.myClub || playerClub);

  return (tournaments || [])
    .filter((item) => {
      if (!item || item.isClosed) return false;
      const scope = item.noticeScope || NOTICE_SCOPES.ALL;
      if (scope === NOTICE_SCOPES.NONE) return false;

      const targetClubs = Array.isArray(item.noticeTargetClubs)
        ? item.noticeTargetClubs.map(normClubKey).filter(Boolean)
        : [];

      // 1) 대회가 '지정 동호회 전용'이면, 내 동호회가 지정된 경우 일치해야 표시 (동호회 미설정 방문자는 공개 표시하되 배지 안내)
      if (scope === NOTICE_SCOPES.CLUBS && targetClubs.length > 0 && effectiveMyClub) {
        if (!targetClubs.includes(effectiveMyClub)) return false;
      }

      // 2) 회원이 '내 동호회 대회만' 모드를 켠 경우
      if (mode === MEMBER_NOTICE_MODES.MY_CLUB && effectiveMyClub) {
        if (scope === NOTICE_SCOPES.CLUBS && targetClubs.length > 0) {
          return targetClubs.includes(effectiveMyClub);
        }
        // 전체 대회라도 주최·주관·장소·제목에 내 동호회명이 포함되면 표시
        const haystack = normClubKey(
          `${item.name || ''} ${item.details?.organizer || ''} ${item.details?.host || ''} ${item.details?.venue || ''}`
        );
        return haystack.includes(effectiveMyClub);
      }

      return true;
    })
    .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
}
