// appUtils.js — 공통 상수, Firebase 보조 인스턴스, 유틸리티·순위·대진 알고리즘, 다국어 사전, 전역 Context, UI 스타일시트

import { createContext } from 'react';
import { StyleSheet, Alert, Platform } from 'react-native';
import { auth } from './firebaseConfig';
import { initializeApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';

// ⭐️ 최고 관리자 이메일 설정
export const SUPER_ADMIN_EMAIL = 'jhsbfly@naver.com';

// 🎨 통합 디자인 시스템 토큰 (브랜드·종목·상태 색상 단일화)
export const THEME = {
  canvas: '#F1F5F9',
  surface: '#FFFFFF',
  surfaceMuted: '#F8FAFC',
  surfaceClosed: '#F1F5F9',
  border: '#E2E8F0',
  borderStrong: '#CBD5E1',
  navy: '#0F172A',
  navySoft: '#1E293B',
  primary: '#2563EB',
  primarySoft: '#EFF6FF',
  primaryBorder: '#BFDBFE',
  singles: '#0F766E',
  team: '#1E3A8A',
  success: '#059669',
  successSoft: '#ECFDF5',
  successBorder: '#6EE7B7',
  warning: '#D97706',
  warningSoft: '#FFFBEB',
  warningBorder: '#FDE68A',
  danger: '#DC2626',
  dangerSoft: '#FEF2F2',
  dangerBorder: '#FECACA',
  text: '#0F172A',
  textSub: '#475569',
  textMuted: '#64748B'
};

// 🌐 웹 전용 Pretendard 폰트 · 숫자 정렬(tabular-nums) · 커스텀 스크롤바 주입
export function injectWebDesignStyles() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  try {
    if (!document.getElementById('tt-pretendard-font')) {
      const link = document.createElement('link');
      link.id = 'tt-pretendard-font';
      link.rel = 'stylesheet';
      link.crossOrigin = 'anonymous';
      link.href =
        'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css';
      document.head.appendChild(link);
    }
    if (!document.getElementById('tt-design-global-css')) {
      const style = document.createElement('style');
      style.id = 'tt-design-global-css';
      style.textContent = `
        html, body, #root {
          background-color: #F1F5F9;
          font-family: 'Pretendard Variable', Pretendard, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans KR', sans-serif;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        * {
          font-family: inherit;
          font-variant-numeric: tabular-nums;
        }
        ::-webkit-scrollbar {
          width: 8px;
          height: 8px;
        }
        ::-webkit-scrollbar-track {
          background: transparent;
        }
        ::-webkit-scrollbar-thumb {
          background: #CBD5E1;
          border-radius: 999px;
        }
        ::-webkit-scrollbar-thumb:hover {
          background: #94A3B8;
        }
        input:focus, textarea:focus {
          outline: 2px solid rgba(37, 99, 235, 0.22);
          border-color: #2563EB !important;
        }
      `;
      document.head.appendChild(style);
    }
  } catch (_) {}
}

// 📅 대회일자 기반 D-Day 배지 계산 (예: '2027-1-2' -> 'D-13', 당일 -> 'D-DAY')
export function computeDdayLabel(dateStr) {
  if (!dateStr) return null;
  const m = String(dateStr).trim().match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const target = new Date(y, mo - 1, d);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (diffDays === 0) return { label: 'D-DAY', isToday: true, isPast: false, diffDays: 0 };
  if (diffDays > 0 && diffDays <= 180) {
    return { label: `D-${diffDays}`, isToday: false, isPast: false, diffDays };
  }
  return null;
}

// ==========================================
// ⏱️ 서버 시각 오프셋 보정 (0 Firestore 읽기 — HTTP Date 헤더 기반 기기 시계 오차 보정)
// ==========================================
let _serverTimeOffsetMs = 0;

export function getServerNowMs() {
  return Date.now() + _serverTimeOffsetMs;
}

export function setServerTimeOffsetMs(offsetMs) {
  const n = Number(offsetMs);
  if (!Number.isNaN(n) && Number.isFinite(n)) {
    _serverTimeOffsetMs = Math.abs(n) > 5000 ? Math.round(n) : 0;
  }
}

export function getServerTimeOffsetMs() {
  return _serverTimeOffsetMs;
}

export async function syncServerTimeOffset() {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof fetch !== 'function') {
    return _serverTimeOffsetMs;
  }
  try {
    const t0 = Date.now();
    const res = await fetch(`${window.location.origin}/?ts=${t0}`, {
      method: 'HEAD',
      cache: 'no-store'
    });
    const t1 = Date.now();
    const dateHdr = res.headers?.get?.('date');
    if (dateHdr) {
      const serverMs = Date.parse(dateHdr);
      if (!Number.isNaN(serverMs)) {
        const midpoint = Math.round((t0 + t1) / 2);
        setServerTimeOffsetMs(serverMs - midpoint);
      }
    }
  } catch (_) {}
  return _serverTimeOffsetMs;
}

// Firestore Timestamp / 직렬화 객체({seconds}) / 숫자 / 문자열 통합 ms 변환
export function toSafeMs(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  if (typeof val?._seconds === 'number') return val._seconds * 1000;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? null : parsed;
}

// ==========================================
// 🌐 카카오톡 · 네이버 · 밴드 등 인앱 브라우저 감지 및 외부 브라우저 전환
// ==========================================
export function detectInAppBrowser() {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') {
    return { isInApp: false, appName: '', isKakao: false, isAndroid: false, isIOS: false };
  }
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isKakao = /KAKAOTALK/i.test(ua);
  const isNaver = /NAVER\(|NAVER;/i.test(ua);
  const isBand = /BAND\//i.test(ua);
  const isLine = /Line\//i.test(ua);
  const isInstagram = /Instagram/i.test(ua);
  const isFacebook = /FBAN|FBAV/i.test(ua);

  const isInApp = isKakao || isNaver || isBand || isLine || isInstagram || isFacebook;
  const appName = isKakao
    ? '카카오톡'
    : isNaver
    ? '네이버'
    : isBand
    ? '네이버 밴드'
    : isLine
    ? '라인'
    : isInstagram
    ? '인스타그램'
    : isFacebook
    ? '페이스북'
    : '';

  return { isInApp, appName, isKakao, isNaver, isBand, isAndroid, isIOS };
}

export function openInExternalBrowser(targetUrl = '') {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return { opened: false, needsManualGuide: false };
  }
  const url = targetUrl || window.location.href;
  const info = detectInAppBrowser();

  try {
    // 1) 카카오톡: 공식 외부 브라우저 열기 스킴 (Android & iOS 공통 즉시 동작)
    if (info.isKakao) {
      window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(url)}`;
      return { opened: true, method: 'kakao', needsManualGuide: false };
    }

    // 2) 안드로이드 기타 인앱 브라우저(네이버·밴드·인스타 등): Chrome Intent 전환
    if (info.isAndroid) {
      const stripped = url.replace(/^https?:\/\//i, '');
      const scheme = /^http:\/\//i.test(url) ? 'http' : 'https';
      window.location.href = `intent://${stripped}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;
      return { opened: true, method: 'android_intent', needsManualGuide: false };
    }

    // 3) iOS 네이버·밴드 등 기타 인앱 브라우저: 시스템 제약으로 우측 하단 Safari 열기 안내 필요
    return {
      opened: false,
      method: 'ios_guide',
      needsManualGuide: true,
      appName: info.appName || '인앱 브라우저'
    };
  } catch (_) {
    return { opened: false, method: 'fallback', needsManualGuide: true, appName: info.appName };
  }
}

// Firestore 문서 ID 안전 변환 (부서명에 '/' 포함 시 경로 크래시 방지, 기존 한글/영문 부서명 100% 호환)
export function toSafeDocId(raw) {
  const str = String(raw || 'default').trim();
  if (!str) return 'default';
  return str.replace(/\//g, '__SLASH__').replace(/^\.+$/, '_');
}

// 웹/모바일 공용 클립보드 복사 헬퍼 (비보안 환경 및 구형 브라우저 3중 폴백)
export async function copyTextToClipboard(text) {
  const str = String(text ?? '');
  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(str);
        return true;
      } catch (e) {}
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = str;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (ok) return true;
    } catch (e) {}
    throw new Error('클립보드 복사가 브라우저에서 차단되었습니다.');
  } else {
    const Clipboard = require('expo-clipboard');
    await Clipboard.setStringAsync(str);
    return true;
  }
}

// 웹/모바일 공용 텍스트 공유 헬퍼 (데스크톱 브라우저 Share 미지원 시 자동 클립보드 복사)
export async function shareTextSafe(message, title = '') {
  const str = String(message ?? '');
  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: title || undefined, text: str });
        return { method: 'share' };
      } catch (e) {
        if (e?.name === 'AbortError') return { method: 'cancelled' };
      }
    }
    await copyTextToClipboard(str);
    return { method: 'clipboard' };
  } else {
    const { Share } = require('react-native');
    await Share.share({ message: str, title: title || undefined });
    return { method: 'share' };
  }
}

// 웹 환경 이미지 자동 리사이즈·압축 헬퍼 (Firestore 1MB 문서 한도 보호)
export async function compressImageOnWeb(sourceUri, maxWidth = 1200, quality = 0.72) {
  if (Platform.OS !== 'web' || !sourceUri) return sourceUri;
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, w);
        canvas.height = Math.max(1, h);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        let q = quality;
        let dataUrl = canvas.toDataURL('image/jpeg', q);
        // base64 용량이 650KB를 넘으면 품질을 단계적으로 낮춰 안전 저장
        while (dataUrl.length > 680000 && q > 0.3) {
          q = Math.max(0.25, q - 0.12);
          dataUrl = canvas.toDataURL('image/jpeg', q);
        }
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('이미지 디코딩에 실패했습니다.'));
    img.src = sourceUri;
  });
}

// 웹 html2canvas-pro 로더 (번들 내장 모듈 최우선 사용, 미설치 환경 시 다중 CDN 폴백)
let _cachedHtml2Canvas = null;
async function resolveHtml2Canvas() {
  if (_cachedHtml2Canvas) return _cachedHtml2Canvas;
  if (typeof window !== 'undefined' && typeof window.html2canvas === 'function') {
    _cachedHtml2Canvas = window.html2canvas;
    return _cachedHtml2Canvas;
  }
  try {
    const mod = await import('html2canvas-pro');
    const fn = mod?.default || mod;
    if (typeof fn === 'function') {
      _cachedHtml2Canvas = fn;
      return _cachedHtml2Canvas;
    }
  } catch (e) {
    console.warn('Local html2canvas-pro import failed, trying CDN fallback:', e);
  }

  const cdnUrls = [
    'https://cdn.jsdelivr.net/npm/html2canvas-pro/dist/html2canvas-pro.min.js',
    'https://cdn.jsdelivr.net/npm/html2canvas-pro/dist/html2canvas-pro.js',
    'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js'
  ];

  for (const url of cdnUrls) {
    try {
      const fn = await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = url;
        script.async = true;
        script.onload = () => {
          if (typeof window.html2canvas === 'function') resolve(window.html2canvas);
          else reject(new Error('html2canvas global missing'));
        };
        script.onerror = () => reject(new Error('CDN load error: ' + url));
        document.head.appendChild(script);
      });
      _cachedHtml2Canvas = fn;
      return _cachedHtml2Canvas;
    } catch (err) {
      console.warn(err.message);
    }
  }
  throw new Error('이미지 캡처 엔진(html2canvas-pro)을 불러오지 못했습니다.');
}

// 웹(HTML5 Canvas) 및 모바일(react-native-view-shot) 공용 화면 캡처 헬퍼
// - 숨겨진 기록지(top:-10000, opacity:0) 및 ScrollView/overflow:hidden 클리핑 완전 해결
// - 대형 64~256강 대진표 캔버스 한도 자동 스케일링 및 Blob URL 반환
export async function captureViewToImage(targetRefOrEl, options = {}) {
  if (Platform.OS !== 'web') {
    const { captureRef } = require('react-native-view-shot');
    return await captureRef(targetRefOrEl, options);
  }

  const rawEl = targetRefOrEl?.current || targetRefOrEl;
  const domEl =
    rawEl && rawEl.nodeType === 1
      ? rawEl
      : rawEl?._nativeTag && rawEl._nativeTag.nodeType === 1
      ? rawEl._nativeTag
      : null;

  if (!domEl) {
    throw new Error('캡처할 화면 요소를 찾을 수 없습니다.');
  }

  // 모달 닫힘·레이아웃 반영을 위해 1프레임 대기
  await new Promise((resolve) =>
    typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => setTimeout(resolve, 30))
      : setTimeout(resolve, 40)
  );

  const html2canvas = await resolveHtml2Canvas();
  const captureId = `tt-cap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  domEl.setAttribute('data-tt-capture-id', captureId);

  try {
    const fullWidth = Math.max(domEl.scrollWidth, domEl.offsetWidth, 1);
    const fullHeight = Math.max(domEl.scrollHeight, domEl.offsetHeight, 1);

    // 브라우저 최대 캔버스 크기/면적 초과로 인한 빈 이미지 방지
    const baseScale = options.quality && options.quality < 0.7 ? 1.25 : 2;
    const maxDim = 4096;
    const maxArea = 14000000;
    let safeScale = Math.min(
      baseScale,
      maxDim / fullWidth,
      maxDim / fullHeight,
      Math.sqrt(maxArea / (fullWidth * fullHeight))
    );
    safeScale = Math.max(0.5, Math.min(2, safeScale));

    const canvas = await html2canvas(domEl, {
      backgroundColor: '#ffffff',
      scale: safeScale,
      useCORS: true,
      allowTaint: false,
      logging: false,
      scrollX: 0,
      scrollY: 0,
      width: fullWidth,
      height: fullHeight,
      windowWidth: Math.max(document.documentElement.clientWidth, fullWidth + 60),
      windowHeight: Math.max(document.documentElement.clientHeight, fullHeight + 60),
      onclone: (clonedDoc) => {
        const clonedTarget = clonedDoc.querySelector(`[data-tt-capture-id="${captureId}"]`);
        if (!clonedTarget) return;

        // 숨김 wrapper(top:-10000, opacity:0) 및 상위 ScrollView/overflow:hidden 클리핑 완전 제거
        const stage = clonedDoc.createElement('div');
        stage.style.position = 'fixed';
        stage.style.top = '0px';
        stage.style.left = '0px';
        stage.style.margin = '0px';
        stage.style.padding = '0px';
        stage.style.backgroundColor = '#ffffff';
        stage.style.overflow = 'visible';
        stage.style.zIndex = '2147483647';
        stage.style.width = `${fullWidth}px`;
        stage.style.height = `${fullHeight}px`;

        clonedTarget.style.position = 'relative';
        clonedTarget.style.top = '0px';
        clonedTarget.style.left = '0px';
        clonedTarget.style.opacity = '1';
        clonedTarget.style.visibility = 'visible';
        clonedTarget.style.transform = 'none';
        clonedTarget.style.overflow = 'visible';
        clonedTarget.style.width = `${fullWidth}px`;
        clonedTarget.style.minHeight = `${fullHeight}px`;

        clonedDoc.body.innerHTML = '';
        clonedDoc.body.style.margin = '0px';
        clonedDoc.body.style.padding = '0px';
        clonedDoc.body.style.overflow = 'visible';
        clonedDoc.body.style.backgroundColor = '#ffffff';
        stage.appendChild(clonedTarget);
        clonedDoc.body.appendChild(stage);
      }
    });

    if (options.returnDataUrl) {
      return canvas.toDataURL('image/png');
    }

    // 대용량 이미지도 크롬 URL 길이 제한 없이 저장되도록 Blob URL 생성
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob) {
      return URL.createObjectURL(blob);
    }
    return canvas.toDataURL('image/png');
  } finally {
    domEl.removeAttribute('data-tt-capture-id');
  }
}

// 웹 브라우저 PNG 파일 안전 다운로드 (Blob URL 자동 해제 포함)
export function downloadImageOnWeb(uri, filename) {
  if (Platform.OS !== 'web' || !uri) return;
  const link = document.createElement('a');
  link.href = uri;
  link.download = filename || `tt_manager_${Date.now()}.png`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (String(uri).startsWith('blob:')) {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(uri);
      } catch (e) {}
    }, 15000);
  }
}

// 웹 전용 잘림 없는 전체 인쇄 헬퍼 (팝업 차단 우회용 숨김 iframe 방식)
export async function printViewOnWeb(targetRefOrEl, title = '인쇄', options = {}) {
  if (Platform.OS !== 'web') {
    showNotice('알림', 'PC 웹 환경에서 인쇄할 수 있습니다.');
    return;
  }
  const imgUri = await captureViewToImage(targetRefOrEl, {
    ...options,
    returnDataUrl: true
  });

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow.document;
  const safeTitle = String(title || '인쇄').replace(/[<>]/g, '');
  doc.open();
  doc.write(`<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>${safeTitle}</title>
<style>
  @page { size: auto; margin: 10mm; }
  html, body { margin: 0; padding: 0; background: #fff; text-align: center; }
  img { max-width: 100%; height: auto; display: block; margin: 0 auto; }
</style>
</head>
<body>
  <img id="print-img" src="${imgUri}" alt="${safeTitle}" />
</body>
</html>`);
  doc.close();

  await new Promise((resolve) => {
    const imgEl = doc.getElementById('print-img');
    if (!imgEl || imgEl.complete) {
      setTimeout(resolve, 120);
    } else {
      imgEl.onload = () => setTimeout(resolve, 120);
      imgEl.onerror = () => resolve();
    }
  });

  try {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
  } finally {
    setTimeout(() => {
      try {
        if (iframe.parentNode) document.body.removeChild(iframe);
      } catch (e) {}
    }, 3000);
  }
}

// 웹(window.alert) 및 모바일(Alert.alert) 공용 알림 헬퍼
export function showNotice(title, message) {
  const fullText = message ? `${title}\n\n${message}` : String(title || '');
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(fullText);
    }
  } else {
    Alert.alert(title, message);
  }
}

// 웹(window.confirm) 및 모바일(Alert.alert) 공용 확인창 헬퍼
export function confirmAction(title, message, onConfirm, confirmText = '확인', cancelText = '취소') {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) {
      onConfirm();
    }
  } else {
    Alert.alert(title, message, [
      { text: cancelText, style: 'cancel' },
      { text: confirmText, style: 'destructive', onPress: onConfirm }
    ]);
  }
}

// 최고 관리자가 로그인 상태를 유지한 채 새 운영자 계정을 발급할 수 있도록 보조 Auth 인스턴스 구성
export const secondaryApp =
  getApps().find((a) => a.name === 'SecondaryAdminCreator') ||
  initializeApp(auth.app.options, 'SecondaryAdminCreator');
export const secondaryAuth = getAuth(secondaryApp);

// ==========================================
// 1. 공통 유틸리티 및 데이터 정규화 헬퍼
// ==========================================

export const DEFAULT_CLUB_KEY = '__DEFAULT_CLUB__';

export function getDisplayClubName(clubKey, t) {
  if (!clubKey || clubKey === DEFAULT_CLUB_KEY || clubKey === '기본클럽' || clubKey === '기본동호회') {
    return t('defaultClub');
  }
  return clubKey;
}

export function normalizeName(item) {
  const raw = typeof item === 'string' ? item : item?.name || '';
  return raw.replace(/\s+/g, '').toLowerCase();
}

// 부수 상수 (선수부=0, 1부=1 ... 15부=15)
export const PLAYER_GRADES = [
  { value: 0, label: '선수부', short: '선' },
  ...Array.from({ length: 15 }, (_, i) => ({
    value: i + 1,
    label: `${i + 1}부`,
    short: String(i + 1)
  }))
];

// 소수점 부수 입력 오류 감지 (공개 부수는 선수부 또는 1~15 정수 + 선택적 +/- 만 허용)
export function hasDecimalGradeError(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return false;
  return /\d+\.\d+/.test(s);
}

// 공개 부수 엄격 검증 파서 (선수부=0 또는 정수 1~15, 선택: '+' | '-' | '')
export function parseStrictPublicGrade(raw, { required = true } = {}) {
  const s = String(raw ?? '').trim();
  if (!s) {
    if (required) {
      return {
        ok: false,
        grade: null,
        plusMinus: '',
        error: '부수를 반드시 선택하거나 입력해 주세요. (선수부 또는 1~15 정수)'
      };
    }
    return { ok: true, grade: null, plusMinus: '', error: '' };
  }

  if (hasDecimalGradeError(s)) {
    return {
      ok: false,
      grade: null,
      plusMinus: '',
      error: '부수에는 소수점(예: 7.2)을 입력할 수 없습니다. 선수부 또는 1~15 정수와 + / - 만 입력해 주세요.'
    };
  }

  const proMatch = s.match(/^선(?:수부?)?\s*([+-])?$/);
  if (proMatch) {
    return { ok: true, grade: 0, plusMinus: proMatch[1] || '', error: '' };
  }

  const numMatch = s.match(/^(\d{1,2})\s*([+-])?\s*부?\s*([+-])?$/);
  if (numMatch) {
    const g = parseInt(numMatch[1], 10);
    if (g >= 0 && g <= 15) {
      const pm = numMatch[2] || numMatch[3] || '';
      return { ok: true, grade: g, plusMinus: pm, error: '' };
    }
    return {
      ok: false,
      grade: null,
      plusMinus: '',
      error: '부수는 선수부(0) 또는 1부~15부 사이의 정수만 입력할 수 있습니다.'
    };
  }

  return {
    ok: false,
    grade: null,
    plusMinus: '',
    error: '올바른 부수 형식이 아닙니다. 선수부 또는 1~15 정수(+ / - 선택)를 입력해 주세요.'
  };
}

// 공용 순수 성명 추출기 (PinSelfLoginModal · teamPermissionUtils · App.js · 신청서 단일 기준)
export function stripGradeSuffix(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s
    .replace(/\((?:선수부|선|\d{1,2})(?:[+-]?부?|부?[+-]?)(?:·[^)]+)?\)\s*$/g, '')
    .replace(/\s*\d{1,2}[+-]?$/g, '')
    .replace(/^\d{1,2}[+-]?\s*/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
}

// 선수 고유 ID 생성 / 보장 (동명이인 내부 식별용)
export function generatePlayerId() {
  return `p_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function ensurePlayerId(record) {
  if (record && typeof record === 'object') {
    if (record.playerId) return String(record.playerId);
    if (record.id) return String(record.id);
  }
  return generatePlayerId();
}

// 동명이인(동일 성명 + 동일 부수) 자동 구분 표기 맵 생성
// - 1명이면 그대로 '홍길동(6)'
// - 2명 이상이면 동호회 약칭 병기 '홍길동(6·해오름)', 동호회까지 같으면 '홍길동A(6)' / '홍길동B(6)'
export function buildHomonymDisplayMap(entries = []) {
  const buckets = {};
  (entries || []).forEach((item, idx) => {
    const parsed = splitPlayerNameAndGrade(item?.name || item?.realName || '', item?.grade);
    const pureName = (item?.realName || parsed.realName || '').trim();
    const gKey = parsed.grade !== null ? String(parsed.grade) : 'none';
    const key = `${pureName.replace(/\s+/g, '').toLowerCase()}__${gKey}`;
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push({ item, idx, parsed, pureName });
  });

  const displayMap = {};
  Object.values(buckets).forEach((list) => {
    if (list.length <= 1) return;
    const clubCounts = {};
    list.forEach(({ item }) => {
      const c = String(item?.club || item?.clubName || '').trim();
      const shortClub =
        !c || c === DEFAULT_CLUB_KEY || c === '기본동호회' || c === '기본클럽'
          ? ''
          : c.replace(/(탁구동호회|탁구클럽|동호회|클럽)$/g, '').trim().slice(0, 3) || c.slice(0, 3);
      clubCounts[shortClub] = (clubCounts[shortClub] || 0) + 1;
    });

    const alphaSeq = {};
    list.forEach(({ item, idx, parsed, pureName }) => {
      const c = String(item?.club || item?.clubName || '').trim();
      const shortClub =
        !c || c === DEFAULT_CLUB_KEY || c === '기본동호회' || c === '기본클럽'
          ? ''
          : c.replace(/(탁구동호회|탁구클럽|동호회|클럽)$/g, '').trim().slice(0, 3) || c.slice(0, 3);
      const pm = item?.plusMinus || (item?.gradePlus ? '+' : parsed.plusMinus || '');
      const gShort =
        parsed.grade === null ? '' : parsed.grade === 0 ? `선${pm}` : `${parsed.grade}${pm}`;
      const idKey = item?.playerId || item?.id || `${pureName}_${idx}`;

      if (shortClub && clubCounts[shortClub] === 1) {
        displayMap[idKey] = gShort ? `${pureName}(${gShort}·${shortClub})` : `${pureName}(${shortClub})`;
      } else {
        const seq = alphaSeq[shortClub] || 0;
        alphaSeq[shortClub] = seq + 1;
        const letter = String.fromCharCode(65 + (seq % 26));
        const suffix = shortClub ? `${shortClub}${letter}` : letter;
        displayMap[idKey] = gShort ? `${pureName}(${gShort}·${suffix})` : `${pureName}(${suffix})`;
      }
    });
  });

  return displayMap;
}

// 기존 '홍길동6', '홍길동8+', '1홍길동', '홍길동(6)', '홍길동(선수부)' 등 자동 분리
// - 소수점 부수(예: '홍길동7.2') 포함 시 hasDecimalError: true 플래그 반환하여 입력 오류 차단 지원
export function splitPlayerNameAndGrade(rawName, explicitGrade = null) {
  const raw = String(rawName || '').trim();
  const hasDecimalError = hasDecimalGradeError(raw);
  let realName = raw;
  let grade =
    explicitGrade !== null && explicitGrade !== undefined && explicitGrade !== ''
      ? Number(explicitGrade)
      : null;
  let plusMinus = '';

  if (Number.isNaN(grade) || (grade !== null && !Number.isInteger(grade))) {
    grade = null;
  }

  if (hasDecimalError) {
    return { realName: raw, grade: null, plusMinus: '', hasDecimalError: true };
  }

  // 1) 괄호 형태: 홍길동(6), 홍길동(6부), 홍길동(5+부), 홍길동(5-), 홍길동(6·해오름), 홍길동(선), 홍길동(선수부)
  const parenMatch = raw.match(/^(.+?)\s*\(\s*(선수부|선|\d{1,2})\s*([+-])?\s*부?\s*([+-])?(?:·[^)]+)?\s*\)$/);
  if (parenMatch) {
    realName = parenMatch[1].trim();
    if (grade === null) {
      grade = parenMatch[2].includes('선') ? 0 : Math.min(15, parseInt(parenMatch[2], 10));
    }
    plusMinus = parenMatch[3] || parenMatch[4] || '';
    return { realName, grade, plusMinus, hasDecimalError: false };
  }

  // 2) 뒤 숫자 형태: 홍길동6, 홍길동8+, 김철수10-
  const suffixMatch = raw.match(/^([^0-9]+?)\s*(\d{1,2})\s*([+-])?$/);
  if (suffixMatch) {
    realName = suffixMatch[1].trim();
    if (grade === null) {
      grade = Math.min(15, parseInt(suffixMatch[2], 10));
    }
    plusMinus = suffixMatch[3] || '';
    return { realName, grade, plusMinus, hasDecimalError: false };
  }

  // 3) 앞 숫자 형태: 1홍길동, 6홍길동
  const prefixMatch = raw.match(/^(\d{1,2})\s*([+-])?\s*([^0-9]+)$/);
  if (prefixMatch) {
    realName = prefixMatch[3].trim();
    if (grade === null) {
      grade = Math.min(15, parseInt(prefixMatch[1], 10));
    }
    plusMinus = prefixMatch[2] || '';
    return { realName, grade, plusMinus, hasDecimalError: false };
  }

  return { realName, grade, plusMinus, hasDecimalError: false };
}

// 대진표·리그표용 짧은 표기: 김철수(6), 이순신(5+), 홍길동(선)
export function formatPlayerShortName(realName, grade = null, plusMinus = '') {
  const clean = String(realName || '').trim();
  if (!clean) return '';
  if (grade === null || grade === undefined || grade === '') return clean;
  const num = Number(grade);
  if (Number.isNaN(num)) return clean;
  const pm = plusMinus === true ? '+' : String(plusMinus || '');
  const gShort = num === 0 ? `선${pm}` : `${num}${pm}`;
  return `${clean}(${gShort})`;
}

// 선수 관리 DB 목록·미리보기용 풀 표기: 홍길동(6부), 홍길동(5+부), 홍길동(선수부)
export function formatPlayerDbLabel(playerOrName) {
  if (!playerOrName) return '';
  if (typeof playerOrName === 'string') {
    const parsed = splitPlayerNameAndGrade(playerOrName, null);
    if (parsed.grade === null) return parsed.realName;
    const gLabel =
      parsed.grade === 0
        ? `선수부${parsed.plusMinus || ''}`
        : `${parsed.grade}${parsed.plusMinus || ''}부`;
    return `${parsed.realName}(${gLabel})`;
  }
  const parsed = splitPlayerNameAndGrade(playerOrName.name || playerOrName.realName, playerOrName.grade);
  const rName = (playerOrName.realName || parsed.realName || playerOrName.name || '').trim();
  const gVal =
    playerOrName.grade !== null && playerOrName.grade !== undefined && playerOrName.grade !== ''
      ? Number(playerOrName.grade)
      : parsed.grade;
  if (gVal === null || Number.isNaN(gVal)) return rName;
  const pm =
    playerOrName.plusMinus === '+' || playerOrName.plusMinus === '-'
      ? playerOrName.plusMinus
      : playerOrName.gradePlus === true
      ? '+'
      : parsed.plusMinus || '';
  const gLabel = gVal === 0 ? `선수부${pm}` : `${gVal}${pm}부`;
  return `${rName}(${gLabel})`;
}

export function extractNumber(str) {
  if (!str) return 9999;
  const text = String(str);
  if (/\(\s*선(수부)?\s*\)/.test(text) || text.includes('선수부')) return 0;
  const match = text.match(/\d+/);
  return match ? parseInt(match[0], 10) : 9999;
}

// 휴대폰 번호 뒷 4자리 추출 헬퍼 (간편인증 PIN 자동 적용·대조용)
export function extractPhoneLast4(phone) {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  return digits.length >= 4 ? digits.slice(-4) : '';
}

// 특정 경기(m.p1, m.p2)에 해당 선수가 출전했는지 판별 (본인 출전 경기만 허용, 심판 배정 경기 제외)
export function isPlayerInMatch(match, playerName) {
  if (!match || !playerName) return false;
  const target = normalizeName(playerName);
  const pureTarget = stripGradeSuffix(playerName);
  if (!target && !pureTarget) return false;
  const checkSide = (side) => {
    if (!side || side === 'BYE' || side === 'WAITING') return false;
    if (target && normalizeName(side) === target) return true;
    if (pureTarget && pureTarget.length >= 2 && stripGradeSuffix(side) === pureTarget) return true;
    return false;
  };
  return checkSide(match.p1) || checkSide(match.p2);
}

// 개별 경기 점수 잠금 상태 계산 (운영자 수동 잠금 + 최초 입력 후 N분 자동 잠금 + 운영자 수동 잠금 해제)
export function getMatchScoreLockState(match, lockMinutes = 5, nowMs = getServerNowMs()) {
  if (!match) {
    return { isLocked: false, reason: null, remainingMs: 0, isManualUnlocked: false, isScored: false };
  }
  const isScored = Boolean(
    match.completed ||
      (match.winner && match.winner !== 'BYE' && match.winner !== 'WAITING') ||
      (match.s1 !== undefined && match.s1 !== null && String(match.s1).trim() !== '') ||
      (match.s2 !== undefined && match.s2 !== null && String(match.s2).trim() !== '')
  );
  if (match.scoreLocked === true) {
    return { isLocked: true, reason: 'manual', remainingMs: 0, isManualUnlocked: false, isScored };
  }
  if (!isScored) {
    return { isLocked: false, reason: null, remainingMs: 0, isManualUnlocked: false, isScored: false };
  }
  const firstMs = toSafeMs(match.firstScoredAt);
  if (match.scoreManualUnlocked === true && !firstMs) {
    return { isLocked: false, reason: 'unlocked', remainingMs: 0, isManualUnlocked: true, isScored: true };
  }
  const mins = Number(lockMinutes);
  if (!mins || mins <= 0) {
    return { isLocked: false, reason: null, remainingMs: 0, isManualUnlocked: false, isScored: true };
  }
  const anchor = firstMs || toSafeMs(match.lastScoredAt) || 0;
  if (!anchor) {
    return { isLocked: false, reason: null, remainingMs: 0, isManualUnlocked: false, isScored: true };
  }
  const lockMs = mins * 60 * 1000;
  const elapsed = Math.max(0, nowMs - anchor);
  if (elapsed >= lockMs) {
    return { isLocked: true, reason: 'auto', remainingMs: 0, isManualUnlocked: false, isScored: true };
  }
  return {
    isLocked: false,
    reason: 'countdown',
    remainingMs: lockMs - elapsed,
    isManualUnlocked: false,
    isScored: true
  };
}

// 개별 경기 점수/승자 입력 권한 판별 (운영자 · 스태프 진행자 · 선수 DB 지정 진행자 · 참가 선수 본인)
export function canPlayerScoreMatch(match, authState, stage = 'any') {
  if (!match || !authState) return false;
  if (authState.isTournamentClosed) return false;
  if (authState.isAdmin || authState.isStaffScorer) return true;
  const ps = authState.playerScorer;
  if (!ps || !ps.name) return false;
  // 선수 관리 DB에서 '전체 경기 진행자(all)'로 지정된 경우
  if (ps.scope === 'all') return true;
  // '본인 출전 경기만(own)' 권한인 경우 (일반 참가 선수는 리그/토너먼트 ON/OFF 스위치 준수)
  if (ps.source !== 'playerDb') {
    if (stage === 'league' && authState.allowLeagueSelfScore === false) return false;
    if (stage === 'tournament' && authState.allowTourneySelfScore === false) return false;
    if (stage === 'any' && authState.activeTournamentAllowSelfScore === false) return false;
  }
  if (ps.tournamentId && authState.activeTourneyId && ps.tournamentId !== authState.activeTourneyId) {
    return false;
  }
  if (!isPlayerInMatch(match, ps.name)) return false;

  // 하이브리드 잠금 검증 (운영자 수동 잠금 또는 최초 점수 입력 후 N분 경과 시 자동 잠금)
  const lockMinutes =
    authState.selfScoreLockMinutes !== undefined ? authState.selfScoreLockMinutes : 5;
  const lockState = getMatchScoreLockState(match, lockMinutes, authState.nowMs || getServerNowMs());
  if (lockState.isLocked) return false;

  return true;
}

// 확장된 선수 DB 객체 정규화 (v10-2: realName + grade + gender + 4자리 pin 통합, 기존 데이터 100% 하위 호환)
export function normalizePlayerRecord(item) {
  if (typeof item === 'string') {
    const parsed = splitPlayerNameAndGrade(item.trim(), null);
    const isPlus = parsed.plusMinus === '+';
    return {
      name: item.trim(),
      realName: parsed.realName,
      grade: parsed.grade,
      gradePlus: isPlus,
      plusMinus: parsed.plusMinus || '',
      gender: 'male',
      club: DEFAULT_CLUB_KEY,
      teamName: '',
      detailRating: '',
      note: '',
      phone: '',
      pin: '',
      isScorer: false,
      scorerScope: 'own',
      scorerPin: ''
    };
  }
  const rawName = (item?.name || '').trim();
  const explicitGrade =
    item?.grade !== undefined && item?.grade !== null && item?.grade !== ''
      ? Number(item.grade)
      : null;
  const parsed = splitPlayerNameAndGrade(rawName || item?.realName || '', explicitGrade);
  const finalRealName = (item?.realName || parsed.realName || rawName).trim();
  const finalGrade = explicitGrade !== null && !Number.isNaN(explicitGrade) ? explicitGrade : parsed.grade;
  const finalGradePlus =
    item?.gradePlus !== undefined
      ? Boolean(item.gradePlus)
      : item?.plusMinus !== undefined
      ? item.plusMinus === '+'
      : parsed.plusMinus === '+';
  const finalPlusMinus = finalGradePlus
    ? '+'
    : item?.plusMinus === '-' || parsed.plusMinus === '-'
    ? '-'
    : '';
  const finalName = rawName || formatPlayerShortName(finalRealName, finalGrade, finalPlusMinus);
  const cleanPin = String(item?.pin || item?.scorerPin || '').replace(/[^0-9]/g, '').slice(0, 4);

  return {
    playerId: item?.playerId ? String(item.playerId) : (item?.id ? String(item.id) : ''),
    name: finalName,
    realName: finalRealName,
    grade: finalGrade,
    gradePlus: finalGradePlus,
    plusMinus: finalPlusMinus,
    gender: item?.gender === 'female' ? 'female' : 'male',
    club: (item?.club || '').trim() || DEFAULT_CLUB_KEY,
    teamName: (item?.teamName || '').trim(),
    detailRating:
      item?.detailRating !== undefined && item?.detailRating !== null
        ? String(item.detailRating).trim()
        : '',
    note: (item?.note || '').trim(),
    phone: (item?.phone || '').trim(),
    pin: cleanPin,
    isScorer: Boolean(item?.isScorer),
    scorerScope: item?.scorerScope === 'all' ? 'all' : 'own',
    scorerPin: cleanPin
  };
}

// 세부 부수(부수.0 ~ 부수.9) 유효성 정리 헬퍼
export function sanitizeDetailRating(raw) {
  if (raw === undefined || raw === null) return '';
  const cleaned = String(raw).replace(/[^0-9.]/g, '');
  if (!cleaned) return '';
  const parts = cleaned.split('.');
  if (parts.length === 1) return parts[0].slice(0, 2);
  const intPart = parts[0].slice(0, 2);
  const decPart = parts[1].slice(0, 1); // 소수점 첫째 자리(0~9)만 허용
  return `${intPart}.${decPart}`;
}

export function sortPlayers(list) {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    const nameA = typeof a === 'string' ? a : a?.name || '';
    const nameB = typeof b === 'string' ? b : b?.name || '';
    const numA = extractNumber(nameA);
    const numB = extractNumber(nameB);
    if (numA !== numB) return numA - numB;
    const plusA = (typeof a === 'object' && a?.gradePlus) || nameA.includes('+') ? 0 : 1;
    const plusB = (typeof b === 'object' && b?.gradePlus) || nameB.includes('+') ? 0 : 1;
    if (plusA !== plusB) return plusA - plusB;
    return nameA.localeCompare(nameB, 'ko');
  });
}

// ==========================================
// 자동 조 편성 마법사 알고리즘 (부수 균등 · 동호회 분산 · 동급 랜덤)
// ==========================================

// 선수의 유효 실력 점수 산정 (숫자가 낮을수록 상위 실력)
// 1순위: 운영자 전용 세부 부수(detailRating: .0 최상위 ~ .9 하위, 예: 5.0 최상위 > 5.5 보통 > 5.9 하위)
// 2순위: 부수 + 기호 보정 ('5+' -> 5.0 해당 부수 최상위, '5' -> 5.5 보통, '5-' -> 5.8 하위)
export function getEffectiveSkillRating(item, useDetailRating = true) {
  const isObj = item && typeof item === 'object';
  const rawDetail = isObj ? item.detailRating : '';
  if (useDetailRating && rawDetail !== undefined && rawDetail !== null && String(rawDetail).trim() !== '') {
    const parsed = parseFloat(String(rawDetail).trim());
    if (!Number.isNaN(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  const name = isObj ? String(item.name || '') : String(item || '');
  const hasPlus =
    (isObj && (item.gradePlus === true || item.plusMinus === '+')) || name.includes('+');
  const hasMinus =
    (isObj && item.plusMinus === '-') || (!hasPlus && name.includes('-'));

  if (isObj && item.grade !== null && item.grade !== undefined && item.grade !== '') {
    const gNum = Number(item.grade);
    if (!Number.isNaN(gNum)) {
      if (hasPlus) return gNum;        // 예: 5+ -> 5.0 (해당 부수 최상위)
      if (hasMinus) return gNum + 0.8;
      return gNum + 0.5;
    }
  }
  if (/\(\s*선(수부)?\+?\s*\)/.test(name) || name.includes('선수부')) {
    return hasPlus ? 0.0 : 0.5;
  }
  const match = name.match(/([+-])?\s*(\d+)\s*([+-])?/);
  if (!match) return 9999;
  const base = parseInt(match[2], 10);
  const sign = match[3] || match[1];
  if (sign === '+' || hasPlus) return base; // 예: 5+ -> 5.0 (최상위)
  if (sign === '-' || hasMinus) return base + 0.8;
  return base + 0.5;
}

// 조 편성 분할 계획 계산 (조 개수 기준 또는 조당 인원 기준)
export function calculateGroupSplitPlan(totalPlayers, splitMode, inputValue, remainderMode = 'expand', tr = null) {
  const tx = (key, params) => {
    if (typeof tr === 'function') return tr(key, params);
    let str = translations.ko[key] || key;
    if (params && typeof params === 'object') {
      Object.entries(params).forEach(([k, v]) => {
        str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
      });
    }
    return str;
  };
  const total = parseInt(totalPlayers, 10) || 0;
  if (total < 3) {
    return { valid: false, error: tx('wizErrMinPlayers'), groupCount: 0, sizes: [], summaryText: '' };
  }

  const val = parseInt(String(inputValue || '').replace(/[^0-9]/g, ''), 10);
  let groupCount = 1;

  if (splitMode === 'byGroupCount') {
    if (!val || val < 1) {
      return { valid: false, error: tx('wizErrMinGroups'), groupCount: 0, sizes: [], summaryText: '' };
    }
    groupCount = val;
  } else {
    if (!val || val < 3 || val > 20) {
      return { valid: false, error: tx('wizErrGroupSizeRange'), groupCount: 0, sizes: [], summaryText: '' };
    }
    if (total <= val) {
      groupCount = 1;
    } else {
      const rem = total % val;
      if (rem === 0) {
        groupCount = total / val;
      } else if (remainderMode === 'newGroup') {
        groupCount = Math.ceil(total / val);
      } else {
        groupCount = Math.max(1, Math.floor(total / val));
      }
    }
  }

  const base = Math.floor(total / groupCount);
  const rem = total % groupCount;
  const sizes = Array.from({ length: groupCount }, (_, i) => base + (i < rem ? 1 : 0));
  const minSize = Math.min(...sizes);
  const maxSize = Math.max(...sizes);

  if (minSize < 3) {
    return {
      valid: false,
      error:
        splitMode === 'byGroupCount'
          ? tx('wizErrMinPerGroup', { maxGroups: Math.floor(total / 3) })
          : tx('wizErrNewGroupTooSmall'),
      groupCount,
      sizes,
      summaryText: ''
    };
  }
  if (maxSize > 20) {
    return {
      valid: false,
      error: tx('wizErrMaxPerGroup', { minGroups: Math.ceil(total / 20) }),
      groupCount,
      sizes,
      summaryText: ''
    };
  }

  const countBySize = {};
  sizes.forEach((sz) => {
    countBySize[sz] = (countBySize[sz] || 0) + 1;
  });
  const breakdown = Object.entries(countBySize)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([sz, cnt]) => tx('wizPlanBreakdownItem', { size: sz, count: cnt }))
    .join(', ');

  return {
    valid: true,
    error: '',
    groupCount,
    sizes,
    summaryText: tx('wizPlanSummary', { count: groupCount, breakdown })
  };
}

// 단일 조의 평균 부수 및 동호회 중복 현황 계산 (미리보기 및 수동 맞교환 시 실시간 재계산용)
export function computeGroupPreviewStats(playerNames, playerLookupMap, useDetailRating = true) {
  const names = Array.isArray(playerNames) ? playerNames : [];
  let sum = 0;
  let ratedCount = 0;
  let femaleCount = 0;
  const clubCounts = {};

  names.forEach((name) => {
    const rec = playerLookupMap?.[normalizeName(name)] || { name, club: DEFAULT_CLUB_KEY, detailRating: '' };
    if (rec.gender === 'female') femaleCount += 1;
    const r = getEffectiveSkillRating(rec, useDetailRating);
    if (r < 9000) {
      sum += r;
      ratedCount += 1;
    }
    const club = (rec.club || '').trim() || DEFAULT_CLUB_KEY;
    if (club !== DEFAULT_CLUB_KEY && club !== '기본클럽' && club !== '기본동호회') {
      clubCounts[club] = (clubCounts[club] || 0) + 1;
    }
  });

  const clubConflicts = Object.entries(clubCounts)
    .filter(([, cnt]) => cnt > 1)
    .map(([club, count]) => ({ club, count }))
    .sort((a, b) => b.count - a.count);

  const conflictPairCount = clubConflicts.reduce((acc, item) => acc + (item.count * (item.count - 1)) / 2, 0);

  return {
    avgRating: ratedCount > 0 ? (sum / ratedCount).toFixed(2) : null,
    ratedCount,
    femaleCount,
    clubConflicts,
    conflictPairCount
  };
}

// 동호회 분산 + 부수 균등 스네이크 + 동급 랜덤 자동 조 편성 실행
export function autoGenerateLeagueGroups(selectedPlayerRecords, options = {}) {
  const {
    groupCount = 1,
    sizes = null,
    useDetailRating = true,
    avoidSameClub = true,
    balanceSkill = true,
    balanceFemale = false,
    namingStyle = 'number', // 'number' (1조, 2조...) | 'alpha' (A조, B조...)
    groupPrefix = '',
    startNumber = 1,
    existingNames = [],
    lang = 'ko'
  } = options;

  const normalized = (selectedPlayerRecords || []).map(normalizePlayerRecord).filter((p) => p.name);
  const n = normalized.length;
  const k = Math.max(1, Math.min(groupCount, n));
  if (n === 0) return [];

  let targetSizes;
  if (Array.isArray(sizes) && sizes.length === k && sizes.reduce((a, b) => a + b, 0) === n) {
    targetSizes = [...sizes];
  } else {
    const base = Math.floor(n / k);
    const rem = n % k;
    targetSizes = Array.from({ length: k }, (_, i) => base + (i < rem ? 1 : 0));
  }

  const enriched = normalized.map((p) => ({
    ...p,
    _rating: getEffectiveSkillRating(p, useDetailRating),
    _female: p.gender === 'female'
  }));

  const sortBySkillOrShuffle = (arr) => {
    if (!balanceSkill) return shuffleArray(arr);
    const buckets = {};
    arr.forEach((p) => {
      const key = p._rating.toFixed(2);
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push(p);
    });
    const out = [];
    Object.keys(buckets)
      .sort((a, b) => parseFloat(a) - parseFloat(b))
      .forEach((key) => {
        out.push(...shuffleArray(buckets[key]));
      });
    return out;
  };

  const ordered = balanceFemale
    ? [
        ...sortBySkillOrShuffle(enriched.filter((p) => p._female)),
        ...sortBySkillOrShuffle(enriched.filter((p) => !p._female))
      ]
    : sortBySkillOrShuffle(enriched);

  // 스네이크(지그재그) 배정
  const groups = Array.from({ length: k }, () => []);
  let idx = 0;
  let pot = 0;
  while (idx < n) {
    const active = [];
    for (let g = 0; g < k; g++) {
      if (groups[g].length < targetSizes[g]) active.push(g);
    }
    if (active.length === 0) break;
    if (pot % 2 === 1) active.reverse();
    for (let a = 0; a < active.length && idx < n; a++) {
      groups[active[a]].push(ordered[idx++]);
    }
    pot++;
  }

  // 같은 동호회 분산 최적화 (기본동호회 제외, 실력 균형을 해치지 않는 범위에서 최적 맞교환)
  const calcGroupConflict = (arr) => {
    const counts = {};
    for (let i = 0; i < arr.length; i++) {
      const c = arr[i].club || DEFAULT_CLUB_KEY;
      if (c === DEFAULT_CLUB_KEY || c === '기본클럽' || c === '기본동호회') continue;
      counts[c] = (counts[c] || 0) + 1;
    }
    let pairs = 0;
    Object.values(counts).forEach((cnt) => {
      if (cnt > 1) pairs += (cnt * (cnt - 1)) / 2;
    });
    return pairs;
  };

  if (avoidSameClub && k > 1) {
    const maxAllowedDiff = balanceSkill ? 1.2 : 100000;
    for (let iter = 0; iter < 250; iter++) {
      let totalConf = 0;
      const groupConfs = groups.map((g) => {
        const c = calcGroupConflict(g);
        totalConf += c;
        return c;
      });
      if (totalConf === 0) break;

      let bestSwap = null;
      let bestGain = 0;
      let bestDiff = Infinity;

      for (let g1 = 0; g1 < k; g1++) {
        for (let g2 = g1 + 1; g2 < k; g2++) {
          if (groupConfs[g1] === 0 && groupConfs[g2] === 0) continue;
          const beforePair = groupConfs[g1] + groupConfs[g2];

          for (let i1 = 0; i1 < groups[g1].length; i1++) {
            const p1 = groups[g1][i1];
            for (let i2 = 0; i2 < groups[g2].length; i2++) {
              const p2 = groups[g2][i2];
              if (p1.club === p2.club) continue;
              if (balanceFemale && p1._female !== p2._female) continue;
              const diff = Math.abs(p1._rating - p2._rating);
              if (diff > maxAllowedDiff) continue;

              // 임시 맞교환 평가
              groups[g1][i1] = p2;
              groups[g2][i2] = p1;
              const afterPair = calcGroupConflict(groups[g1]) + calcGroupConflict(groups[g2]);
              groups[g1][i1] = p1;
              groups[g2][i2] = p2;

              const gain = beforePair - afterPair;
              if (gain > 0) {
                if (gain > bestGain || (gain === bestGain && diff < bestDiff)) {
                  bestGain = gain;
                  bestDiff = diff;
                  bestSwap = { g1, i1, g2, i2 };
                }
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

  // 조 이름 생성 (기존 유지 조 이름과 중복 방지)
  const usedNames = new Set((existingNames || []).map((x) => String(x || '').trim()));
  const formatGroupName = (num) => {
    if (namingStyle === 'alpha') {
      let nVal = num;
      let label = '';
      while (nVal > 0) {
        const rem = (nVal - 1) % 26;
        label = String.fromCharCode(65 + rem) + label;
        nVal = Math.floor((nVal - 1) / 26);
      }
      return lang === 'en' ? `${groupPrefix}Group ${label}` : `${groupPrefix}${label}조`;
    }
    return lang === 'en' ? `${groupPrefix}Group ${num}` : `${groupPrefix}${num}조`;
  };

  let cursor = Math.max(1, parseInt(startNumber, 10) || 1);
  return groups.map((g, gIdx) => {
    let candidate = formatGroupName(cursor);
    while (usedNames.has(candidate)) {
      cursor += 1;
      candidate = formatGroupName(cursor);
    }
    usedNames.add(candidate);
    cursor += 1;
    return {
      tempId: `auto_prev_${gIdx}`,
      name: candidate,
      players: sortPlayers(g).map((p) => p.name)
    };
  });
}

// 참가신청 / 신청조회·수정 마감 일시 문자열 파싱 ('YYYY-MM-DD' 또는 'YYYY-MM-DD HH:mm')
export function parseDeadlineMs(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hasTime = m[4] !== undefined && m[5] !== undefined;
  const hh = hasTime ? Number(m[4]) : 23;
  const mm = hasTime ? Number(m[5]) : 59;
  const ss = m[6] !== undefined ? Number(m[6]) : 59;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) return null;
  const dt = new Date(y, mo - 1, d, hh, mm, ss, 999);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt.getTime();
}

// 참가신청 마감 / 신청조회·수정 마감 통합 상태 계산
export function getRegistrationCloseState(tournament, nowMs = Date.now()) {
  const d = tournament?.details || {};
  const tourneyClosed = Boolean(tournament?.isClosed);
  const manualRegClosed = Boolean(tournament?.registrationClosed ?? d.registrationClosed);
  const manualEditClosed = Boolean(tournament?.registrationEditClosed ?? d.registrationEditClosed);
  const regDeadline = String(tournament?.registrationDeadline ?? d.registrationDeadline ?? '').trim();
  const editDeadline = String(tournament?.registrationEditDeadline ?? d.registrationEditDeadline ?? '').trim();
  const regDeadlineMs = parseDeadlineMs(regDeadline);
  const editDeadlineMs = parseDeadlineMs(editDeadline);
  const autoRegExpired = Boolean(regDeadlineMs && nowMs >= regDeadlineMs);
  const autoEditExpired = Boolean(editDeadlineMs && nowMs >= editDeadlineMs);

  const isRegClosed = tourneyClosed || manualRegClosed || autoRegExpired;
  const isEditClosed = tourneyClosed || manualEditClosed || autoEditExpired;

  return {
    tourneyClosed,
    manualRegClosed,
    manualEditClosed,
    regDeadline,
    editDeadline,
    regDeadlineMs,
    editDeadlineMs,
    autoRegExpired,
    autoEditExpired,
    regCloseReason: tourneyClosed
      ? 'tournament'
      : manualRegClosed
      ? 'manual'
      : autoRegExpired
      ? 'deadline'
      : null,
    editCloseReason: tourneyClosed
      ? 'tournament'
      : manualEditClosed
      ? 'manual'
      : autoEditExpired
      ? 'deadline'
      : null,
    isRegClosed,
    isEditClosed
  };
}

// 대회 현황 기본 상세 데이터 템플릿 (18개 항목 구조화)
export function createDefaultTourneyDetails() {
  return {
    summary: '',                     // 간략 요약 (목록 표시용)
    eventDate: '',                   // 대회일자 (YYYY-MM-DD 권장)
    regPeriod: '',                   // 접수일자
    venue: '',                       // 기본 장소
    address: '',                     // 기본 주소
    host: '',            // 주최
    organizer: '',       // 주관
    sponsor: '',         // 후원
    supporter: '',       // 협찬
    entryFee: '',        // 참가비
    bankAccount: '',     // 계좌번호
    contactInfo: '',     // 담당자 정보
    events: '',          // 경기종목
    matchFormat: '',     // 경기 방식
    eligibility: '',     // 참가자격
    awards: '',          // 시상
    posterImage: '',            // (구버전 호환용) 대회 포스터 Data URL — 신규 대회는 assets/poster 서브컬렉션 저장
    hasSeparatePoster: false,   // assets/poster 서브컬렉션 분리 저장 여부
    guideLink: '',              // 구글 드라이브 등 외부 대회 요강 문서 링크
    attachmentNote: '',         // 추가 파일·안내 메모
    allowPlayerSelfScore: true, // 참가 선수 본인 출전 경기 점수 입력 허용 (전체 기본값)
    allowLeagueSelfScore: true, // 리그전 참가자 전체 본인 출전 경기 진행자 권한 ON/OFF
    allowTourneySelfScore: true, // 토너먼트 참가자 전체 본인 출전 경기 진행자 권한 ON/OFF
    selfScoreLockMinutes: 5,    // 참가자 최초 점수 입력 후 자동 잠금 대기 시간(분 · 0이면 자동 잠금 끄기)
    registrationClosed: false,  // 참가신청 수동 마감 여부
    registrationEditClosed: false, // 신청조회·수정(취소) 수동 마감 여부
    registrationDeadline: '',   // 참가신청 자동 마감 일시 ('YYYY-MM-DD HH:mm')
    registrationEditDeadline: '', // 신청조회·수정 자동 마감 일시 ('YYYY-MM-DD HH:mm')
    registrationDeadlineMs: null,
    registrationEditDeadlineMs: null,
    enableTableBoard: false
  };
}

// 대회 목록 최신순 정렬 (대회일자 우선, 동일하거나 미입력 시 개설일시 내림차순)
export function sortTournamentsByLatest(list) {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    const dateA = String(a?.details?.eventDate || a?.eventDate || '').replace(/[^0-9]/g, '');
    const dateB = String(b?.details?.eventDate || b?.eventDate || '').replace(/[^0-9]/g, '');
    if (dateA.length >= 8 && dateB.length >= 8 && dateA !== dateB) {
      return Number(dateB.slice(0, 8)) - Number(dateA.slice(0, 8));
    }
    return (b?.createdAt || 0) - (a?.createdAt || 0);
  });
}

export function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function getMatchKey(p1, p2) {
  return [p1, p2].sort().join('__VS__');
}

// Firestore 중첩 배열(Array<Array>) 안전 변환
export function serializeRoundsForFirestore(rounds) {
  if (!Array.isArray(rounds) || rounds.length === 0) return {};
  const map = {};
  rounds.forEach((roundArr, idx) => {
    map[String(idx)] = Array.isArray(roundArr) ? roundArr : [];
  });
  return map;
}

export function deserializeRoundsFromFirestore(roundsField, roundsMapField) {
  if (Array.isArray(roundsField) && roundsField.length > 0) {
    return roundsField;
  }
  if (roundsMapField && typeof roundsMapField === 'object' && !Array.isArray(roundsMapField)) {
    const keys = Object.keys(roundsMapField)
      .filter((k) => /^\d+$/.test(k))
      .sort((a, b) => Number(a) - Number(b));
    if (keys.length > 0) {
      return keys.map((k) => (Array.isArray(roundsMapField[k]) ? roundsMapField[k] : []));
    }
  }
  if (typeof roundsField === 'string' && roundsField.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(roundsField);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {}
  }
  return [];
}

export function serializeTourneySessionsForFirestore(sessions) {
  if (!Array.isArray(sessions)) return [];
  return sessions.map((s) => {
    const roundsArr = deserializeRoundsFromFirestore(s.rounds, s.roundsMap);
    const hasRounds = roundsArr.length > 0;
    const { rounds, ...rest } = s;
    return {
      ...rest,
      roundsMap: serializeRoundsForFirestore(roundsArr),
      isCreated: hasRounds,
      isActive: hasRounds ? true : Boolean(s.isActive),
      isLocked: hasRounds ? true : Boolean(s.isLocked)
    };
  });
}

export function deserializeTourneySessionsFromFirestore(rawSessions) {
  if (!Array.isArray(rawSessions)) return [];
  return rawSessions.map((s) => {
    const roundsArr = deserializeRoundsFromFirestore(s.rounds, s.roundsMap);
    const hasRounds = roundsArr.length > 0;
    const hasCustomManualSeeds = Object.values(s.seeds || {}).some(
      (v) => v && v !== 'UNSELECTED'
    );
    // 명시적으로 '직접 인원/시드 설정'을 선택한 경우가 아니면 '리그전 결과 불러오기'를 기본 선택
    const resolvedImportMode =
      s.manualModeExplicit === true
        ? false
        : s.importMode === true
        ? true
        : hasRounds || hasCustomManualSeeds
        ? Boolean(s.importMode)
        : true;
    return {
      ...s,
      importMode: resolvedImportMode,
      rounds: roundsArr,
      isActive: hasRounds ? true : Boolean(s.isActive),
      isLocked: hasRounds ? true : Boolean(s.isLocked)
    };
  });
}

export const PLAYER_COLORS = [
  '#1A73E8', '#D93025', '#188038', '#E37400', '#8E24AA',
  '#00838F', '#C2185B', '#3949AB', '#558B2F', '#6D4C41',
  '#0277BD', '#AD1457', '#2E7D32', '#EF6C00', '#5E35B1'
];

export function getColorForPlayer(name, isColorMode) {
  if (!isColorMode || !name) return '#333';
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return PLAYER_COLORS[Math.abs(hash) % PLAYER_COLORS.length];
}

export function calculateStandingsData(players, matches, rankingSystem, matchMap, tieBreakers = {}) {
  if (!Array.isArray(players) || players.length === 0) return [];

  const stats = {};
  players.forEach((p) => {
    stats[p] = { name: p, win: 0, lose: 0, scoreSum: 0, scoreAgainst: 0, diff: 0 };
  });

  (matches || []).forEach((m) => {
    if (m.isVoid) return;
    if (!m.completed && m.s1 === '' && m.s2 === '') return;
    if (!stats[m.p1] || !stats[m.p2]) return;
    const s1 = parseInt(m.s1 || '0', 10);
    const s2 = parseInt(m.s2 || '0', 10);
    stats[m.p1].scoreSum += s1;
    stats[m.p1].scoreAgainst += s2;
    stats[m.p2].scoreSum += s2;
    stats[m.p2].scoreAgainst += s1;

    if (s1 > s2) {
      stats[m.p1].win += 1;
      stats[m.p2].lose += 1;
    } else if (s2 > s1) {
      stats[m.p2].win += 1;
      stats[m.p1].lose += 1;
    }
  });

  Object.values(stats).forEach((s) => {
    s.diff = s.scoreSum - s.scoreAgainst;
  });

  const getMainKey = (s) => {
    const tb = tieBreakers[s.name] > 0 ? tieBreakers[s.name] : 9999;
    return `${s.win}|${s.lose}|${s.scoreSum}|${s.diff}|${tb}`;
  };

  // 1차 정렬: 기본 성적(승수/득점/득실차) 및 수동 우선순위
  const baseSorted = Object.values(stats).sort((a, b) => {
    if (rankingSystem === 'wins') {
      if (b.win !== a.win) return b.win - a.win;
      if (b.scoreSum !== a.scoreSum) return b.scoreSum - a.scoreSum;
    } else {
      if (b.scoreSum !== a.scoreSum) return b.scoreSum - a.scoreSum;
      if (b.win !== a.win) return b.win - a.win;
    }
    if (b.diff !== a.diff) return b.diff - a.diff;

    const tbA = tieBreakers[a.name] > 0 ? tieBreakers[a.name] : 9999;
    const tbB = tieBreakers[b.name] > 0 ? tieBreakers[b.name] : 9999;
    if (tbA !== tbB) return tbA - tbB;

    return a.name.localeCompare(b.name, 'ko');
  });

  // 2차: 동률 그룹별 승자승(2인) 또는 그룹 내 미니리그(3인 이상) 공정 처리
  const finalOrdered = [];
  let idx = 0;
  while (idx < baseSorted.length) {
    const key = getMainKey(baseSorted[idx]);
    const group = [];
    while (idx < baseSorted.length && getMainKey(baseSorted[idx]) === key) {
      group.push(baseSorted[idx]);
      idx++;
    }

    const baseRank = finalOrdered.length + 1;

    if (group.length === 1) {
      finalOrdered.push({ ...group[0], rank: baseRank, internalRank: finalOrdered.length + 1 });
    } else if (group.length === 2) {
      const [a, b] = group;
      const h2h = matchMap?.[getMatchKey(a.name, b.name)];
      let resolved = false;
      if (h2h && (h2h.completed || h2h.s1 !== '' || h2h.s2 !== '')) {
        const hs1 = parseInt(h2h.s1 || '0', 10);
        const hs2 = parseInt(h2h.s2 || '0', 10);
        if (hs1 !== hs2) {
          const winnerName = hs1 > hs2 ? h2h.p1 : h2h.p2;
          const orderedPair = winnerName === a.name ? [a, b] : [b, a];
          finalOrdered.push({ ...orderedPair[0], rank: baseRank, internalRank: finalOrdered.length + 1 });
          finalOrdered.push({ ...orderedPair[1], rank: baseRank + 1, internalRank: finalOrdered.length + 1 });
          resolved = true;
        }
      }
      if (!resolved) {
        group.forEach((item) => {
          finalOrdered.push({ ...item, rank: baseRank, internalRank: finalOrdered.length + 1 });
        });
      }
    } else {
      // 3인 이상 동률: 동률 선수들 간의 상대전적(미니리그 승수 -> 득실차) 계산
      const groupNames = new Set(group.map((g) => g.name));
      const mini = {};
      group.forEach((g) => {
        mini[g.name] = { win: 0, diff: 0 };
      });
      (matches || []).forEach((m) => {
        if (!m.completed && m.s1 === '' && m.s2 === '') return;
        if (!groupNames.has(m.p1) || !groupNames.has(m.p2)) return;
        const s1 = parseInt(m.s1 || '0', 10);
        const s2 = parseInt(m.s2 || '0', 10);
        mini[m.p1].diff += s1 - s2;
        mini[m.p2].diff += s2 - s1;
        if (s1 > s2) mini[m.p1].win += 1;
        else if (s2 > s1) mini[m.p2].win += 1;
      });

      group.sort((a, b) => {
        if (mini[b.name].win !== mini[a.name].win) return mini[b.name].win - mini[a.name].win;
        if (mini[b.name].diff !== mini[a.name].diff) return mini[b.name].diff - mini[a.name].diff;
        return a.name.localeCompare(b.name, 'ko');
      });

      let prevMiniKey = null;
      let prevAssignedRank = baseRank;
      group.forEach((item, gIdx) => {
        const mKey = `${mini[item.name].win}|${mini[item.name].diff}`;
        const assignedRank = gIdx > 0 && mKey === prevMiniKey ? prevAssignedRank : baseRank + gIdx;
        prevMiniKey = mKey;
        prevAssignedRank = assignedRank;
        finalOrdered.push({ ...item, rank: assignedRank, internalRank: finalOrdered.length + 1 });
      });
    }
  }

  return finalOrdered;
}

export function getStandardBracketOrder(size) {
  let order = [1, 2];
  let currentSize = 2;
  while (currentSize < size) {
    let nextSize = currentSize * 2;
    let nextOrder = [];
    for (let i = 0; i < order.length; i++) {
      nextOrder.push(order[i]);
      nextOrder.push(nextSize + 1 - order[i]);
    }
    order = nextOrder;
    currentSize = nextSize;
  }
  return order;
}

// 토너먼트 부서(조)별 1위(우승)·2위(준우승)·공동 3위 자동 추출 헬퍼
export function extractTournamentDivisionRanking(session) {
  if (!session) {
    return {
      id: '',
      name: '',
      size: 0,
      status: 'waiting',
      winner: null,
      runnerUp: null,
      thirds: [],
      finalScore: ''
    };
  }
  const rounds = deserializeRoundsFromFirestore(session.rounds, session.roundsMap);
  const size = session.size || (rounds[0] ? rounds[0].length * 2 : 0);
  if (!Array.isArray(rounds) || rounds.length === 0) {
    return {
      id: session.id || '',
      name: session.name || '',
      size,
      status: 'waiting',
      winner: null,
      runnerUp: null,
      thirds: [],
      finalScore: ''
    };
  }

  const isRealPlayer = (p) => Boolean(p && p !== 'BYE' && p !== 'WAITING');
  const finalMatch = rounds[rounds.length - 1]?.[0] || null;
  const semiRound = rounds.length >= 2 ? rounds[rounds.length - 2] : null;

  const thirds = [];
  if (Array.isArray(semiRound)) {
    semiRound.forEach((m) => {
      if (m && isRealPlayer(m.winner)) {
        const loser = m.p1 === m.winner ? m.p2 : m.p1;
        if (isRealPlayer(loser) && !thirds.includes(loser)) {
          thirds.push(loser);
        }
      }
    });
  }

  let winner = null;
  let runnerUp = null;
  let finalScore = '';
  let status = 'in_progress';

  if (finalMatch && isRealPlayer(finalMatch.winner)) {
    winner = finalMatch.winner;
    const rawRunnerUp = finalMatch.p1 === winner ? finalMatch.p2 : finalMatch.p1;
    runnerUp = isRealPlayer(rawRunnerUp) ? rawRunnerUp : null;
    status = 'completed';

    const s1 = finalMatch.s1 !== undefined && finalMatch.s1 !== null ? String(finalMatch.s1).trim() : '';
    const s2 = finalMatch.s2 !== undefined && finalMatch.s2 !== null ? String(finalMatch.s2).trim() : '';
    if (s1 !== '' || s2 !== '') {
      const wScore = finalMatch.p1 === winner ? (s1 || '0') : (s2 || '0');
      const lScore = finalMatch.p1 === winner ? (s2 || '0') : (s1 || '0');
      finalScore = `${wScore} : ${lScore}`;
    }
  }

  return {
    id: session.id || '',
    name: session.name || '',
    size,
    status,
    winner,
    runnerUp,
    thirds,
    finalScore
  };
}

export function createDefaultLeagueSessions() {
  return [{ id: 'g1', name: '1조', players: [], matches: [], tieBreakers: {} }];
}

export function createDefaultTourneySessions(t) {
  const tr = typeof t === 'function' ? t : (k) => translations.ko[k] || k;
  return [
    {
      id: 't1',
      name: tr('integrated'),
      isActive: false,
      isLocked: false,
      importMode: true,
      manualModeExplicit: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 4,
      entryList: [],
      rounds: []
    },
    {
      id: 't2',
      name: tr('upperBracket'),
      isActive: false,
      isLocked: false,
      importMode: true,
      manualModeExplicit: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 4,
      entryList: [],
      rounds: []
    },
    {
      id: 't3',
      name: tr('lowerBracket'),
      isActive: false,
      isLocked: false,
      importMode: true,
      manualModeExplicit: false,
      rankStart: '3',
      rankEnd: '4',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 4,
      entryList: [],
      rounds: []
    }
  ];
}

// ==========================================
// 2. 다국어(한/영) 사전 및 전역 Context
// ==========================================

export const translations = {
  ko: {
    appName: '탁구 대회 실시간 운영 관리',
    langSwitch: 'English',
    superAdminBanner: '👑 최고 관리자 모드 (전체 대회 개설 · 권한 관리 · 운영 가능)',
    adminBanner: '🛡️ 대회 운영자 모드 (대회 개설 · 선수 DB · 조 편성 · 점수/대진 관리)',
    scorerBanner: '✍️ 경기 진행자 모드 (리그 점수 및 토너먼트 승자 입력 전용)',
    spectatorBanner: '👀 일반 관전자 모드 (대회 현황 조회 · 참가 신청 · 실시간 관전)',
    playerDbBtn: '👥 선수 관리 DB (전체 공용)',
    leagueBtn: '🔄 리그전 (조별 예선)',
    leagueScoreBtn: '🔄 리그전 (점수 입력·수정)',
    leagueSpectateBtn: '🔄 리그전 현황판 (실시간 관전)',
    tournamentBtn: '🏆 토너먼트 (본선 대진)',
    tournamentScoreBtn: '🏆 토너먼트 (승자 입력·수정)',
    tournamentSpectateBtn: '🏆 토너먼트 대진표 (실시간 관전)',
    manualBtn: '📖 앱 사용 설명서',
    backToMain: '← 메인',
    backToTournaments: '◀ 대회 목록',
    manualTitle: '앱 사용 설명서',
    manualTabGuide: '📘 공식 그림 설명서 (Ch.1~11)',
    manualTabSummary: '📋 간단 요약',
    manualOpenNewTab: '↗ 새 창 · PDF',
    manualLoading: '공식 그림 설명서(28쪽)를 불러오는 중입니다...',
    manualOpenFallbackBtn: '새 창에서 열기 / PDF 저장',
    manualNativeNotice: '모바일 앱 환경에서는 간단 요약 설명서를 제공합니다. 그림 설명서(PDF)는 웹 버전에서 열람 및 저장할 수 있습니다.',
    manualIframeTip: '모바일 인쇄·PDF 저장이 원활하지 않으면 우측 상단 [↗ 새 창 · PDF]를 눌러 저장해 주세요.',
    manualGoVisualBanner: '📘 화면 캡처가 포함된 공식 그림 설명서 (Ch.1~11 · A4 PDF 저장 지원) 보기 →',
    playerManagerTitle: '선수 관리 DB (전체 공용)',
    addClubBtn: '+ 동호회',
    newPlayerModalBtn: '+ 새 선수 등록',
    export: '내보내기',
    all: '전체',
    defaultClub: '기본동호회',
    addingToClubHint: '현재 [{club}] 탭 기준입니다. (새 선수 등록 창에서 동호회·팀명·세부부수 입력 가능)',
    add: '추가',
    edit: '수정',
    import: '일괄 추가',
    searchPlayerPlaceholder: '이름, 부수, 동호회, 팀명, 비고 검색...',
    clearSearch: '지우기',
    noSearchResults: "'{query}'에 대한 검색 결과가 없습니다.",
    previewDisplayName: '미리보기: [{club}] {name}',
    playerNameLabel: '이름과 부수 (예: 홍길동6 또는 1홍길동)',
    playerNamePlaceholder: '예: 홍길동6',
    playerClubLabel: '소속 동호회',
    playerClubPlaceholder: '미입력 시 기본동호회로 저장',
    playerTeamLabel: '팀명 (단체전 구분)',
    playerTeamPlaceholder: '예: 한빛A팀 (개인전 전용이면 비워둠)',
    playerDetailRatingLabel: '세부 부수 조정 (부수.0 ~ 부수.9 · 운영자 전용 열람)',
    playerDetailRatingPlaceholder: '예: 7.2 (숫자가 낮을수록 상위 실력)',
    playerDetailRatingGuide: '※ 숫자가 낮을수록 상위 실력입니다. (.0 최상위 · .5 보통 · .9 하위 / 예: 7.2부가 7.7부보다 실력이 높으며, "+" 표기(예: 5+)는 해당 부수 최상위 .0(5.0)으로 자동 반영됩니다.)',
    autoGroupBtn: '🪄 자동 조 편성',
    playerNoteLabel: '비고',
    playerNotePlaceholder: '특이사항 메모 (예: 전형, 연락처 등)',
    saveChanges: '수정 완료',
    exportSelectTitle: '내보낼 대상 선택',
    exportAllPlayers: '전체 선수 명단',
    newClubTitle: '새 동호회 추가',
    clubNamePlaceholder: '동호회 이름 입력 (예: 해오름)',
    notice: '알림',
    enterName: '이름을 입력해주세요.',
    alreadyRegistered: '이미 등록된 선수입니다.',
    clubCreateHint: '새 동호회 탭이 선택되었습니다. 선수를 추가하면 동호회가 생성됩니다.',
    noPlayerImport: '가져올 선수 명단이 없습니다.',
    importConfirmTitle: '선수 명단 일괄 추가',
    importConfirmMsg: '총 {count}명의 선수를 [{club}] 탭에 추가하시겠습니까? (중복 선수 자동 제외)',
    cancel: '취소',
    addBtn: '추가하기',
    noPlayersToExport: '내보낼 선수가 없습니다.',
    exportSuccess: '내보내기 완료',
    exportSuccessMsg: '선택된 선수 명단이 클립보드에 복사되었습니다.',
    pasteModalTitle: '선수 명단 일괄 추가',
    pasteModalDesc: '카톡이나 메모장에서 복사한 선수 명단을 아래에 붙여넣으세요.\n(쉼표, 띄어쓰기, 줄바꿈으로 자동 구분되며 기존 선수와 중복된 이름은 제외됩니다.)',
    pastePlaceholder: '예시: 홍길동6, 2이순신 3강감찬...',
    registeredCount: '등록된 선수: {count}명',
    deleteClubBtn: '동호회 삭제',
    delClubTitle: '동호회 삭제',
    delClubMsg: '[{club}] 동호회와 소속된 선수 {count}명을 모두 삭제하시겠습니까?',
    delete: '삭제',
    noPlayersInClub: '등록된 선수가 없습니다.',
    minPlayersReq: '최소 3명 이상 선택해주세요.',
    leagueMaxError: '리그전은 한 조당 최대 20명까지 권장합니다.',
    apply: '진행',
    resetAlertTitle: '조 초기화',
    resetAlertDesc: '현재 조의 선수 명단과 점수가 모두 삭제됩니다. 진행하시겠습니까?',
    reset: '초기화',
    needPermission: '권한 필요',
    permissionDesc: '갤러리 접근 권한이 필요합니다.',
    saveSuccess: '저장 완료',
    saveImageSuccess: '이미지가 갤러리에 저장되었습니다.',
    error: '오류',
    warning: '경고',
    saveFailed: '이미지 저장에 실패했습니다.',
    individualSaveDone: '총 {count}장의 개별 기록지가 저장되었습니다.',
    prelimSetup: '리그전 (조별 예선) 편성',
    addGroup: '+ 조 추가',
    delGroup: '조 삭제',
    loadFromDb: '공용 선수 DB에서 선택:',
    swipeInstruction: '※ 아래 선수 이름을 터치하면 현재 조에 추가됩니다. (좌우 스크롤)',
    noAvailablePlayers: '추가할 수 있는 남은 선수가 없습니다.',
    confirmedPlayers: '✅ {groupName} 확정 명단 ({count}/20명) — 터치 시 제외',
    noSelectedPlayers: '선택된 선수가 없습니다.',
    enterBoardBtn: '{groupName} 현황판 입장 →',
    resetBoardBtn: '초기화',
    genMatchesBtn: '대진표 생성 및 경기 시작',
    rankingMethodTitle: '순위 산정 기준 설정',
    rankPoints: '승점(득점) 우선제',
    rankWins: '다승(승수) 우선제',
    savedGroupsInfo: '📂 저장된 명단 템플릿 (최대 10개)',
    saveCurrentList: '💾 현재 명단 저장',
    noSavedGroups: '저장된 명단 템플릿이 없습니다.',
    template: '명단 #{index}',
    load: '불러오기',
    saveListEmpty: '저장할 선수가 없습니다. 먼저 조에 선수를 추가해주세요.',
    saveListMax: '명단 템플릿은 최대 10개까지 저장할 수 있습니다.',
    saveListSuccess: '현재 조 선수 명단이 저장되었습니다.',
    loadGroupSuccess: '저장된 선수 명단을 불러왔습니다.',
    backToSetup: '← 조 편성',
    prelimBoard: '{groupName} 현황판',
    leagueBoardTitle: '{groupName} 대진 현황판',
    saveProgress: '💾 저장확인',
    saveProgressMsg: '현재까지 입력된 모든 경기 점수와 순위가 실시간으로 저장되었습니다.',
    waitingLeagueStart: '⏳ 아직 [{groupName}]의 리그전 대진표가 생성되지 않았습니다.\n운영자가 대진표를 생성하면 실시간으로 표시됩니다.',
    summaryBtn: '🏆 전체 조 순위',
    summaryTitle: '🏆 전체 조 상위권 요약',
    noDataGroup: '아직 편성된 경기가 없습니다.',
    saveImage: '📸 이미지 저장',
    colorMode: '🎨 색상 구분',
    matchOrder: '진행 순서:',
    scoreBoard: '📝 경기별 점수 입력 (심판 자동 배정)',
    spectatorScoreBoard: '📋 경기별 진행 현황 (실시간)',
    sortDefault: '순서순',
    sortName: '이름순',
    sortClass: '부수순',
    detailedStandings: '📊 상세 순위표 (실시간)',
    tieBreakerBtn: '⚖️ 동률 순위 수동 결정',
    tieBreakerTitle: '동률 순위 수동 결정',
    tieBreakerDesc: '승패, 득점, 득실차, 승자승이 모두 같은 동률 선수가 있습니다.\n추첨(가위바위보 등) 결과에 따라 우선 순위를 지정하세요.',
    rank: '순위',
    player: '선수',
    name: '선수명',
    winLoss: '승/패',
    winLossFormat: '{win}승 {lose}패',
    totalPoints: '총점',
    leagueRankLine: '{rank}위: {name} ({win}승 {lose}패 / {pts}점)',
    leagueResultText: '🔄 [{groupName} 리그전 최종 순위]\n\n{text}',
    selectSaveOption: '저장 및 출력 옵션 선택',
    saveGrid: '현황판(교차표) 이미지 저장',
    saveStandings: '상세 순위표 이미지 저장',
    savePrintableScorecards: '심판 기록지 전체(모아찍기) 이미지 저장',
    saveIndividualScorecards: '개별 경기 심판 기록지 (1장씩 이미지 저장)',
    saveScorecardsPdfCurrent: '현재 조 심판 기록지 PDF 저장 (A4 · 4경기/장)',
    saveScorecardsPdfAll: '전체 조 심판 기록지 일괄 PDF 저장 (A4 · 4경기/장)',
    saveTourneyScorecardsPdf: '본선 경기 기록지 PDF 저장 (A4 · 4경기/장)',
    pdfSaveDoneMsg: 'A4 PDF 저장 완료 (총 {cards}경기 · {pages}페이지)',
    pdfNoMatchesMsg: 'PDF로 저장할 경기 기록지가 없습니다.',
    pdfSaveFailed: 'PDF 저장 중 오류가 발생했습니다.',
    close: '닫기',
    groupNameInputTitle: '새 그룹(조) 이름 입력',
    groupNamePlaceholder: '예: 2조, B조, 4부리그 등',
    renameGroupBtn: '✏️ 이름수정',
    renameGroupModalTitle: '✏️ 조 이름 수정',
    renameGroupModalDesc: '진행 중인 경기와 점수는 그대로 유지되며, 현황판·대진표·기록지·PDF에 새 조 이름이 즉시 반영됩니다.',
    renameGroupPlaceholder: '새 조 이름 입력 (예: A조, 1조, 상위부)',
    renameGroupDupMsg: '이미 같은 이름의 조가 있습니다. 다른 이름을 입력해 주세요.',
    renameGroupSuccessMsg: '조 이름이 [{name}](으)로 수정되었습니다.',
    matchNumber: '제 {num}경기 | 심판: {ref}',
    gameNum: '{num}세트',
    waiting: '대기',
    bye: '부전승',
    integrated: '통합부',
    upperBracket: '상위부',
    lowerBracket: '하위부',
    noImportData: '가져올 리그전 데이터가 없거나 해당 순위 선수가 없습니다.',
    importRequiredFirst: '먼저 [리그전 순위 자동 불러오기] 버튼을 눌러 본선 진출 명단을 불러와 주세요.',
    importSuccess: '리그전 순위를 반영하여 총 {count}명의 시드를 자동 배정했습니다.',
    maxPlayersReq: '최대 256명까지 가능합니다.',
    notFinished: '아직 결승전이 완료되지 않았습니다.',
    tourneyResultText: '🏆 [{groupName} 토너먼트 최종 결과]\n\n🥇 우승: {winner}\n🥈 준우승: {runnerUp}\n🥉 공동 3위: {thirds}',
    none: '없음',
    bracketBoard: '{groupName} 대진표',
    tournamentBracket: '{groupName} ({size}강 대진표)',
    finals: '결승',
    roundOf: '{size}강',
    saveFullImage: '전체 대진표 이미지 저장',
    selectWinner: '승자 선택',
    tourneyMatchModalTitle: '경기 결과 · 세트 점수 입력',
    tourneySetScoreLabel: '세트 점수 입력',
    tourneyWinnerLabel: '승자 선택 (세트 점수 입력 시 자동 선택)',
    tourneySaveResultBtn: '결과 저장',
    tourneySelectWinnerRequired: '세트 점수를 입력하거나 승자를 선택해 주세요.',
    matchScorecardTitle: '{groupName} 경기 기록지',
    matchRefAndTable: '심판: {ref} | 탁구대: ____',
    finalWinner: '최종 승자: ______________________ (서명)',
    tournamentSetupTitle: '{groupName} 설정',
    goToActiveGame: '대진표 →',
    basicInfo: '기본 정보 설정',
    importLeague: '리그전 결과 불러오기',
    manualSelect: '직접 인원/시드 설정',
    rankRange: '순위 범위:',
    toRank: '위까지',
    importBtn: '리그전 순위 자동 불러오기',
    importedCount: '불러온 선수 명단 ({count}명):',
    totalPlayers: '총 참가 인원 (2~256명)',
    prelimGroups: '예선 조 개수 (시드 분산용)',
    autoByeInfo: '* 자동 {size}강 편성 (부전승 {byes}명 자동 배치)',
    seedAssignment: '시드 배정 (강자 분산)',
    seedSlot: '{num}번 시드',
    unselected: '미지정(랜덤)',
    genBracketBtn: '대진표 생성하기',
    editPlayerTitle: '선수 정보 수정',
    editPlayerDesc: '이름이나 부수 오타를 수정하면 현재 열려 있는 모든 대회 대진표와 명단에도 자동 반영됩니다.',
    syncSaving: '저장 중...',
    syncSaved: '✓ 자동 저장됨',
    syncError: '⚠️ 저장 재시도',
    waitingTourneyStart: '⏳ 아직 [{groupName}]의 토너먼트 대진표가 생성되지 않았습니다.\n운영자가 대진표를 생성하면 실시간으로 표시됩니다.',
    bracketLockedBanner: '🔒 대진표 생성 완료 (잠금 보호 중) — 선수 관리 DB의 이름·부수 오타 수정만 자동 반영되며, 대진표 변경은 [초기화] 후 가능합니다.',
    bracketLockedAlertTitle: '대진표 잠금 보호 안내',
    bracketLockedAlertDesc: '이미 대진표가 생성되어 명단이나 설정을 임의로 변경할 수 없습니다.\n이름·부수 오타는 [선수 관리 DB]에서 수정하면 자동 반영되며, 대진표를 새로 짜려면 먼저 [초기화]를 눌러주세요.',
    manualSec1Title: '👥 1. 공용 선수 관리 DB',
    manualS1B1Title: '전체 대회 공용 DB:',
    manualS1B1Desc: '한 번 등록한 동호회와 선수 명단은 개설되는 모든 대회에서 공통으로 불러와 사용할 수 있습니다.',
    manualS1B2Title: '이름 앞 숫자(부수) 자동 정렬:',
    manualS1B2Desc: "이름과 부수를 적으면(예: '홍길동6', '1홍길동') 부수순 및 가나다순으로 자동 정렬됩니다.",
    manualS1B3Title: '오타 수정 일괄 반영:',
    manualS1B3Desc: '선수 DB에서 이름이나 부수 오타를 수정하면 대진표와 기록지에도 즉시 반영됩니다.',
    manualSec2Title: '🔄 2. 리그전 (조별 예선)',
    manualS2B0Title: '공용 DB 연동 및 대진 잠금:',
    manualS2B0Desc: '공용 선수 DB에서 선수를 선택해 조를 편성하며, 예선 종료 후 대진표 잠금 버튼으로 점수 수정 및 초기화를 보호할 수 있습니다.',
    manualS2B1Title: '다중 조 운영 및 공정 배정:',
    manualS2B1Desc: '조를 자유롭게 추가하고, 연속 경기를 피하며 심판을 공평하게 자동 배정합니다.',
    manualS2B2Title: '실시간 순위 및 동률 결정:',
    manualS2B2Desc: '점수 입력 즉시 승패·득점·득실·승자승 순위가 계산되며, 완전 동률 시 수동으로 순위를 지정할 수 있습니다.',
    manualS2B3Title: '다중 기기 동시 점수 입력:',
    manualS2B3Desc: '여러 명의 진행자가 각자 폰에서 동시에 점수를 입력해도 경기별로 안전하게 병합 저장됩니다.',
    manualSec3Title: '🏆 3. 토너먼트 (본선 대진)',
    manualS3B1Title: '자동 부전승 및 스네이크 시드:',
    manualS3B1Desc: '8강~256강 대진표를 자동 생성하고, 1·2번 시드를 양 끝으로 분산 배치합니다.',
    manualS3B2Title: '리그전 순위 자동 연동:',
    manualS3B2Desc: '예선 성적(예: 각 조 1~2위 상위부, 3~4위 하위부)을 버튼 하나로 불러와 본선 시드를 자동 배정합니다.',
    manualS3B3Title: '기록지 및 대진표 출력:',
    manualS3B3Desc: '대진표의 경기를 터치하면 1:1 경기 기록지를 이미지로 저장하거나 전체 대진표를 인쇄할 수 있습니다.',
    manualS3B4Title: '승자 선택 및 번복 기능:',
    manualS3B4Desc: '승리한 선수를 터치하면 다음 라운드로 자동 진출하며, 잘못 입력 시 언제든 수정할 수 있습니다.',
    manualSec4Title: '👑 4. 등급별 권한 안내',
    manualS4B1Title: '최고 관리자:',
    manualS4B1Desc: '대회 생성/삭제 및 운영자·진행자 계정(이름·전화번호·이메일)을 발급하거나 권한을 부여·해제할 수 있습니다.',
    manualS4B2Title: '운영자:',
    manualS4B2Desc: '대회 개설·현황 관리, 참가자 승인, 공용 선수 DB 관리(지정 진행자·PIN 설정), 조 편성, 리그전·토너먼트 참가자 본인 경기 진행자 권한 ON/OFF 제어 등 모든 경기 운영 기능을 수행합니다.',
    manualS4ScorerTitle: '진행자 (스태프 · 선수 DB 지정):',
    manualS4ScorerDesc: '이메일로 발급받은 스태프 진행자 또는 선수 DB에서 권한을 부여받은 지정 진행자(전체 경기 또는 본인 출전 경기)가 대진 설정 화면 없이 리그 점수 및 토너먼트 승자를 안전하게 입력·수정합니다.',
    manualS4PlayerTitle: '참가 선수 (참가선수 로그인):',
    manualS4PlayerDesc: '참가 신청 시 등록한 4자리 PIN 또는 휴대폰 번호 뒷 4자리로 [참가선수 로그인]을 하면, 운영자가 리그전·토너먼트에서 본인 입력 권한을 ON으로 허용한 경우 본인이 출전한 경기의 점수·승자만 직접 입력할 수 있습니다.',
    manualS4B3Title: '일반 관전자:',
    manualS4B3Desc: '별도 로그인 없이 대회 현황 열람, 참가 신청/조회/수정 및 실시간 현황판·대진표를 관전할 수 있습니다.',
    // --- 확장 다국어 키 (로비 · 인증 · 권한 · 대회 현황 · 신청 · 대진표 · 자동 조 편성) ---
    superAdminName: '최고 관리자',
    confirm: '확인',
    roleManageBtn: '👑 권한/계정 관리',
    roleManagePendingBtn: '👑 권한/계정 관리 (대기 {count})',
    logoutBtn: '로그아웃 ({name})',
    adminLoginBtn: '🔐 운영자 로그인(신청)',
    staffApplyTopBtn: '📝 운영자·스태프 신청',
    staffReapplyBtn: '📝 권한 재신청',
    staffPendingBanner: '⏳ 권한 승인 대기 중 ({name} · 희망: {role})',
    staffRejectedBanner: '❌ 권한 신청 반려됨 ({name})',
    createTourneyBtn: '+ 새 대회 개설',
    tourneyListHeader: '🏆 대회 목록 (최신순 · {count}개)',
    tourneyListHint: '대회를 선택하면 대회 현황으로 이동합니다',
    noTournamentsYet: '현재 개설된 대회가 없습니다.',
    noTournamentsAdminHint: '상단 [+ 새 대회 개설] 버튼을 눌러 첫 대회를 등록해 보세요.',
    noTournamentsGuestHint: '운영자가 대회를 개설하면 이곳에 표시됩니다.',
    dateTbd: '일정 미정',
    confirmedCountText: '👥 확정 {count}명',
    pendingCountSuffix: ' (대기 {count})',
    playModeAdminPill: '🛡️ 운영자 모드: 조 편성 · 대진표 생성 · 점수 입력 가능',
    playModeScorerPill: '✍️ 진행자 모드: 리그전 점수 및 토너먼트 승자 입력 전용',
    playModeSpectatorPill: '👀 관전 모드: 실시간 경기 현황 및 대진표 열람',
    loginModalTitle: '🔐 운영자 · 진행자 로그인',
    loginModalDesc: '일반 참가자 및 관전자는 로그인 없이 대회 열람과 참가 신청이 가능합니다.',
    emailLabel: '이메일',
    passwordLabel: '비밀번호',
    passwordPlaceholder: '비밀번호 입력',
    loggingIn: '로그인 중...',
    loginBtn: '로그인',
    inputCheckTitle: '입력 확인',
    enterEmailAndPw: '이메일과 비밀번호를 모두 입력해 주세요.',
    loginFailTitle: '로그인 실패',
    loginFailMsg: '이메일 또는 비밀번호를 확인해 주세요.\n{msg}',
    roleModalTitle: '👑 운영자 · 진행자 계정 발급 및 권한 관리',
    newStaffSectionTitle: '➕ 새 운영자 / 진행자 계정 발급',
    staffNameLabel: '이름 / 직책 표시',
    staffNamePlaceholder: '예: 홍길동 운영위원',
    staffPhoneLabel: '전화번호 (연락처)',
    staffPhonePlaceholder: '예: 010-1234-5678',
    staffEmailLabel: '로그인 이메일 *',
    staffPasswordLabel: '초기 비밀번호 (6자 이상) *',
    staffPasswordPlaceholder: '6자리 이상 입력',
    assignRoleLabel: '부여할 권한 등급',
    roleAdminOption: '🛡️ 운영자 (전체 운영)',
    roleScorerOption: '✍️ 진행자 (점수만 입력)',
    creatingStaffBtn: '계정 생성 중...',
    createStaffBtn: '새 계정 발급하기',
    registeredStaffHeader: '📋 등록된 계정 목록 ({count}명)',
    noRegisteredStaff: '등록된 스태프 계정이 없습니다.',
    superAdminFixed: '👑 최고 관리자 (고정)',
    roleAdminShort: '운영자',
    roleScorerShort: '진행자',
    roleRevokeShort: '권한해제',
    enterEmailAndPw6: '이메일과 6자리 이상의 비밀번호를 입력해 주세요.',
    staffCreatedTitle: '계정 발급 완료',
    staffCreatedMsg: '{email} 계정이 [{role}] 권한으로 생성되었습니다.',
    staffCreateErrTitle: '계정 생성 오류',
    staffCreateErrMsg: '계정 생성에 실패했습니다.',
    roleChangeErrMsg: '권한 변경 중 오류가 발생했습니다.',
    staffSubLoginTab: '🔐 로그인',
    staffSubApplyTab: '📝 운영자·스태프 신청',
    staffApplyModalTitle: '📝 운영자 · 스태프 권한 신청',
    staffApplyModalDesc: '대회 운영자 또는 경기 진행자(스태프) 계정을 신청합니다. 신청 후 최고 관리자가 승인하면 즉시 권한이 활성화됩니다.',
    staffApplyNameLabel: '이름 / 직책 표시 *',
    staffApplyPhoneLabel: '전화번호 (연락처) *',
    staffApplyPasswordConfirmLabel: '비밀번호 확인 *',
    staffApplyPasswordConfirmPlaceholder: '비밀번호 한 번 더 입력',
    staffApplyRoleLabel: '희망 권한 등급 *',
    staffApplyNoteLabel: '소속 / 신청 메모 (선택)',
    staffApplyNotePlaceholder: '예: 한빛탁구협회 경기이사, 동호회 총무 등',
    staffApplySubmitBtn: '운영자·스태프 권한 신청하기',
    staffApplyingBtn: '신청 처리 중...',
    staffApplySwitchHint: '아직 운영자·스태프 계정이 없으신가요? ',
    staffApplySwitchLink: '권한 신청하기 →',
    staffLoginSwitchHint: '이미 승인된 계정이 있으신가요? ',
    staffLoginSwitchLink: '로그인하기 →',
    staffApplyMissingFields: '이름, 전화번호, 이메일을 모두 입력해 주세요.',
    staffApplyPwTooShort: '비밀번호는 6자리 이상 입력해 주세요.',
    staffApplyPwMismatch: '비밀번호와 비밀번호 확인이 일치하지 않습니다.',
    staffApplyAlreadyHasRole: '이미 [{role}] 권한이 부여된 계정입니다. 로그인하여 바로 이용하실 수 있습니다.',
    staffApplyEmailInUse: '이미 가입된 이메일입니다. 비밀번호를 확인하시거나 로그인 탭에서 로그인해 주세요.',
    staffApplyDoneTitle: '권한 신청 완료',
    staffApplyDoneMsg: '[{name}] 님의 [{role}] 권한 신청이 접수되었습니다.\n최고 관리자 승인 후 즉시 운영자/진행자 모드로 전환됩니다.',
    staffApplyPermErr: 'Firestore 보안 규칙(users 컬렉션)에서 신청 쓰기가 차단되었습니다. 최고 관리자에게 규칙 업데이트를 요청해 주세요.',
    staffApplyErrMsg: '권한 신청 처리 중 오류가 발생했습니다: {msg}',
    pendingStaffSectionTitle: '⏳ 운영자 · 스태프 신청 대기 목록 ({count}명)',
    noPendingStaffRequests: '현재 승인 대기 중인 운영자·스태프 신청이 없습니다.',
    requestedRoleBadge: '희망: {role}',
    approveAsAdminBtn: '✅ 운영자 승인',
    approveAsScorerBtn: '✅ 진행자 승인',
    rejectStaffBtn: '반려',
    staffApprovedDoneTitle: '권한 승인 완료',
    staffApprovedDoneMsg: '[{name}] 님에게 [{role}] 권한이 부여되었습니다.',
    staffRejectedDoneTitle: '신청 반려 완료',
    staffRejectedDoneMsg: '[{name}] 님의 권한 신청이 반려되었습니다.',
    playerDbSaveErr: '선수 DB 저장 중 오류가 발생했습니다: {msg}',
    tourneyCreatedTitle: '대회 개설 완료',
    tourneyCreatedMsg: '[{name}] 대회가 개설되었습니다.',
    tourneyCreateErr: '대회 개설 중 오류가 발생했습니다: {msg}',
    deleteTourneyTitle: '대회 삭제',
    deleteTourneyMsg: '[{name}] 대회를 정말 삭제하시겠습니까?\n삭제된 대회 기록은 복구할 수 없습니다.',
    deleteTourneyErr: '대회 삭제 중 오류가 발생했습니다.',
    tourneyInfoSaveErr: '대회 현황 저장 중 오류가 발생했습니다: {msg}',
    regSaveErr: '참가 신청 내역 저장 중 오류가 발생했습니다: {msg}',

    // 상단 4대 메뉴 & 대회 개설/현황
    navOverview: '메인',
    navRegistration: '신청/조회/수정',
    navRegistrationPending: '신청/조회/수정 ({count})',
    navBracketOverview: '전체 대진표 현황',
    navPlay: '대회보기',
    navTableBoard: '테이블 현황',
    navResults: '대회 결과',
    tourneyDetailDefault: '대회 상세',
    formEditTitle: '✏️ 대회 현황 정보 수정',
    formCreateTitle: '🏆 새 대회 개설 및 현황 등록',
    formSec1: '📌 1. 대회 기본 개요',
    formNameLabel: '대회명 *',
    formNamePlaceholder: '예: 제15회 한빛배 오픈 탁구대회',
    formSummaryLabel: '간략 요약 (대회 목록 화면에 표시)',
    formSummaryPlaceholder: '예: 해오름 탁구장에서 열리는 개인단식·단체전 오픈 탁구대회입니다.',
    formSec2: '📅 2. 일시 및 장소',
    formEventDateLabel: '대회일자 (최신순 정렬 기준, 예: 2026-05-16)',
    formEventDatePlaceholder: '예: 2026-05-16 (토) 09:00 ~ 18:00',
    formRegPeriodLabel: '접수일자',
    formRegPeriodPlaceholder: '예: 2026-04-20 ~ 2026-05-10 18:00 마감',
    formVenueLabel: '장소',
    formVenuePlaceholder: '예: 해오름 탁구장',
    formAddressLabel: '주소',
    formAddressPlaceholder: '예: OO시 OO구 탁구로 123',
    formSec3: '🏢 3. 주최 · 주관 · 후원 · 협찬',
    formHostLabel: '주최',
    formHostPlaceholder: '예: 한빛시체육회',
    formOrganizerLabel: '주관',
    formOrganizerPlaceholder: '예: 한빛탁구협회 · 해오름탁구동호회',
    formSponsorLabel: '후원',
    formSponsorPlaceholder: '예: 한빛시',
    formSupporterLabel: '협찬',
    formSupporterPlaceholder: '예: 푸른스포츠, 지역 탁구용품점 등',
    formSec4: '💳 4. 참가비 · 입금계좌 · 담당자',
    formEntryFeeLabel: '참가비',
    formEntryFeePlaceholder: '예: 개인전 20,000원 / 단체전 팀당 40,000원',
    formBankLabel: '계좌번호',
    formBankPlaceholder: '예: OO은행 123-XXXX-XXXX-XX (예금주: 한빛탁구협회)',
    formContactLabel: '담당자 정보',
    formContactPlaceholder: '예: 경기이사 홍길동 (010-XXXX-XXXX)',
    formSec5: '🏓 5. 경기종목 · 방식 · 참가자격 · 시상',
    formEventsLabel: '경기종목',
    formEventsPlaceholder: '예: 개인단식(선수부~희망부), 단체전(3인 1팀 단·단·복)',
    formFormatLabel: '경기 방식',
    formFormatPlaceholder: '예: 예선 조별 풀리그(3~4명 1조) 후 각 조 1·2위 본선 토너먼트, 5전 3선승제(11점)',
    formEligibilityLabel: '참가자격',
    formEligibilityPlaceholder: '예: 지역 동호인 및 생활체육 탁구 등록 동호인 (하향 출전 불가)',
    formAwardsLabel: '시상',
    formAwardsPlaceholder: '예: 우승 상장 및 트로피·시상품, 준우승, 공동 3위',
    formSec6: '🖼️ 6. 대회 포스터 / 요강 이미지 · 추가 안내 첨부',
    formPickPosterBtn: '📎 요강/포스터 이미지 선택',
    formDeletePosterBtn: '이미지 삭제',
    formAttachNoteLabel: '첨부 파일 링크 또는 추가 안내 메모',
    formAttachNotePlaceholder: '예: 상세 요강 PDF 다운로드 링크 또는 주차·중식 안내 사항을 입력하세요.',
    formSaveEditBtn: '수정 내용 저장',
    formCreateSubmitBtn: '대회 개설 완료',
    imgSizeAlertTitle: '이미지 용량 안내',
    imgSizeCompressedTooBig: '압축 후에도 이미지 용량이 큽니다. 해상도가 조금 더 작은 이미지를 선택해 주세요.',
    imgSizeTooBig: '첨부 이미지 용량이 너무 큽니다. 500KB 이하의 이미지를 선택하거나 해상도를 줄여서 첨부해 주세요.',
    imgLoadErr: '이미지를 불러오는 중 오류가 발생했습니다: {msg}',
    enterTourneyName: '대회명을 반드시 입력해 주세요.',
    overviewApprovedBadge: '✅ 참가 확정 {count}명',
    overviewPendingBadge: '⏳ 승인 대기 {count}명',
    overviewEditBtn: '✏️ 현황 수정',
    overviewSec1: '📅 일시 및 장소',
    overviewSec2: '🏢 주최 · 주관 · 후원 · 협찬',
    overviewSec3: '💳 참가비 · 계좌번호 · 담당자',
    overviewSec4: '🏓 경기종목 · 방식 · 참가자격 · 시상',
    overviewSec5: '📎 대회 요강 및 첨부 자료',
    notEntered: '미입력',
    labelEventDate: '대회일자',
    labelRegPeriod: '접수일자',
    labelVenue: '장소',
    labelAddress: '주소',
    labelHost: '주최',
    labelOrganizer: '주관',
    labelSponsor: '후원',
    labelSupporter: '협찬',
    labelEntryFee: '참가비',
    labelBankAccount: '계좌번호',
    labelContactInfo: '담당자 정보',
    labelEvents: '경기종목',
    labelMatchFormat: '경기 방식',
    labelEligibility: '참가자격',
    labelAwards: '시상',
    quickRegBtn: '📝 참가 신청 / 조회',
    quickPlayBtn: '🏓 실시간 대회보기',
    editDoneTitle: '수정 완료',
    tourneyInfoSavedMsg: '대회 현황 정보가 저장되었습니다.',

    // 참가 신청 / 조회 / 수정 / 승인
    regSubApply: '✍️ 참가 신청하기',
    regSubLookup: '🔍 신청 조회 · 수정',
    regSubManage: '🛡️ 승인 관리 ({count})',
    regFormTitle: '✍️ 대회 참가 신청서',
    regFormDesc: '참가 신청 후 운영자가 승인하면 공용 선수 DB에 자동 등록되며 대진표 편성 대상에 포함됩니다.',
    regNameFieldLabel: '이름과 부수 * (예: 홍길동6 또는 1홍길동)',
    regNamePlaceholder: '예: 홍길동',
    regClubFieldLabel: '소속 동호회 (미입력 시 기본동호회)',
    regClubPlaceholder: '예: 해오름',
    regTeamFieldLabel: '팀명 (단체전 출전 시 입력)',
    regTeamPlaceholder: '예: 한빛A팀',
    regDivisionLabel: '참가 종목 / 부서',
    regDivisionPlaceholder: '예: 개인단식 5~7부, 단체전',
    regPhoneLabel: '연락처 (운영진 확인용)',
    regPhonePlaceholder: '예: 010-1234-5678',
    regPinLabel: '조회·수정용 비밀번호 (숫자 4자리) *',
    regPinPlaceholder: '예: 1234',
    regNoteFieldLabel: '비고 / 입금자명',
    regNotePlaceholder: '예: 입금자 홍길동',
    regSubmitAdminBtn: '참가 등록 및 즉시 승인 (선수 DB 등록)',
    regSubmitGuestBtn: '참가 신청서 제출하기',
    regEnterNameMsg: '참가자 이름과 부수(예: 홍길동6)를 입력해 주세요.',
    regPinCheckTitle: '비밀번호 확인',
    regEnterPinMsg: '추후 조회 및 수정을 위해 4자리 숫자 비밀번호를 입력해 주세요.',
    regDupTitle: '중복 신청 안내',
    regDupMsg: '[{name}] 님은 이미 이 대회에 신청되어 있습니다.',
    regDoneTitle: '신청 완료',
    regDoneAdminMsg: '[{name}] 님이 참가 확정(승인)되어 선수 DB에 자동 등록되었습니다.',
    regDoneGuestMsg: '[{name}] 님의 참가 신청이 접수되었습니다.\n운영자 승인 후 선수 DB 및 대진표에 자동 등록됩니다.',
    regLookupTitle: '🔍 참가 신청 내역 조회 및 수정',
    regLookupAdminDesc: '운영자 권한으로 이름만 입력하면 바로 조회 및 수정할 수 있습니다.',
    regLookupGuestDesc: '신청 시 입력한 성명과 4자리 비밀번호를 입력해 주세요.',
    regLookupNameLabel: '이름과 부수',
    regLookupPinLabel: '비밀번호 (숫자 4자리)',
    regLookupPinPlaceholder: '4자리 숫자',
    regLookupBtn: '신청 내역 조회하기',
    regLookupEnterName: '조회할 성명을 입력해 주세요.',
    regLookupEmptyTitle: '조회 결과 없음',
    regLookupEmptyAdmin: '해당 이름의 신청 내역을 찾을 수 없습니다.',
    regLookupEmptyGuest: '성명 또는 4자리 비밀번호가 일치하지 않습니다.',
    regDetailTitle: '📋 신청 상세 내역',
    regCancelBtn: '신청 취소',
    regEditRestrictedTitle: '수정 제한 안내',
    regEditRestrictedMsg: '운영자 승인이 완료된 신청 건은 직접 수정할 수 없습니다. 운영자에게 문의해 주세요.',
    regEnterNameDivMsg: '이름과 부수를 입력해 주세요.',
    regDupNameTitle: '중복 이름 안내',
    regDupNameMsg: '[{name}] 님은 이미 이 대회에 등록되어 있습니다.',
    regEditSavedMsg: '참가 신청 내역이 수정되었습니다.',
    regCancelRestrictedTitle: '취소 제한 안내',
    regCancelRestrictedMsg: '이미 승인 완료된 신청은 운영자에게 취소를 요청해 주세요.',
    regCancelConfirmMsg: '[{name}] 님의 참가 신청을 취소하시겠습니까?',
    regApprovedPublicTitle: '✅ 참가 승인 완료 명단 ({count}명)',
    regNoApprovedYet: '아직 승인된 참가자가 없습니다.',
    regPendingListTitle: '⏳ 승인 대기 목록 ({count}명)',
    regApproveAllBtn: '✅ 전체 일괄 승인',
    regNoPending: '현재 승인 대기 중인 신청 건이 없습니다.',
    regDivisionPrefix: '종목: {val} · ',
    regPhonePrefix: '연락처: {val}',
    regMemoPrefix: '메모: {val}',
    regApproveBtn: '승인(DB등록)',
    regRejectBtn: '반려',
    regApprovedDbTitle: '✅ 승인 완료 및 선수 DB 자동 등록됨 ({count}명)',
    regNoApproved: '승인 완료된 참가자가 없습니다.',
    regRejectedTitle: '❌ 반려된 신청 ({count}건)',
    regReapproveBtn: '재승인',
    regApprovedDoneTitle: '승인 및 DB 등록 완료',
    regApprovedDoneMsg: '[{name}] 님이 승인되어 [선수 관리 DB]에 자동 등록되었습니다.',
    regApproveAllTitle: '전체 일괄 승인',
    regApproveAllMsg: '대기 중인 {count}명을 모두 승인하고 선수 DB에 자동 등록하시겠습니까?',
    regApproveAllDoneTitle: '일괄 승인 완료',
    regApproveAllDoneMsg: '{count}명이 승인되어 선수 DB에 등록되었습니다.',
    regApproveAllConfirmBtn: '전체 승인',
    statusApprovedBadge: '✅ 승인완료(DB등록)',
    statusRejectedBadge: '❌ 반려됨',
    statusPendingBadge: '⏳ 승인 대기중',

    // 전체 대진표 현황
    bracketOvTitle: '📊 전체 대진표 및 조 편성 현황',
    bracketOvSummary: '예선 총 {groups}개 조 · 배정 인원 {players}명',
    bracketOvLeagueTitle: '🔄 예선 조별 편성 명단',
    bracketOvNoLeague: '아직 편성된 예선 조가 없습니다.',
    bracketOvGroupFallback: '{num}조',
    bracketOvCountUnit: '({count}명)',
    bracketOvNoPlayers: '배정된 선수가 없습니다.',
    bracketOvMatchProgress: '경기 진행: {done} / {total}경기 완료',
    bracketOvTourneyTitle: '🏆 본선 토너먼트 편성 현황',
    bracketOvTourneyActive: '{size}강 토너먼트 진행 중 (참가 {count}명)',
    bracketOvTourneyWaiting: '아직 본선 대진표가 편성되지 않았습니다.',
    bracketOvGoPlayBtn: '🏓 대회보기 (실시간 점수 · 대진표 이동)',

    // 선수 DB · 토너먼트 · 리그전 잔여 UI
    manualCreator: '만든이: 대한민국 충청남도 부여군 부여굿뜨래탁구동호회 청마산성',
    deletePlayerConfirm: '[{club}] {name} 선수를 DB에서 삭제하시겠습니까?',
    clipboardCopyErr: '클립보드 복사에 실패했습니다: {msg}',
    detailBadge: '세부 {val}',
    detailPreviewSuffix: ' (세부 {val})',
    ratingHighHint: '◀ 높음 (.0 최상위)',
    ratingMidHint: '.5 보통',
    ratingLowHint: '낮음 (.9 하위) ▶',
    clearRatingBtn: '지움',
    personUnit: '{count}명',
    deleteDivConfirm: '[{name}] 부서를 삭제하시겠습니까?',
    playerFallbackName: '선수{num}',
    overrideWinnerWarnTitle: '승자 번복 경고',
    overrideWinnerWarnMsg: '이미 상위 라운드가 진행 중입니다.\n승자를 번복하면 연관된 상위 라운드 결과가 초기화됩니다. 계속하시겠습니까?',
    captureNotReady: '저장할 화면이 아직 준비되지 않았습니다.',
    unknownError: '알 수 없는 오류',
    tourneyResultCopied: '최종 결과가 클립보드에 복사되었습니다.',
    shareErrMsg: '결과 공유 중 오류가 발생했습니다.',
    scorerTag: '(진행자)',
    spectatorTag: '(관전)',
    shareResultBtn: '📤 결과 공유',
    saveImageBtn: '⬇️ 이미지 · PDF 저장',
    printResultBtn: '🖨️ 결과 인쇄',
    printPrepErr: '인쇄 화면 준비에 실패했습니다: {msg}',
    saveScorecardBtn: '기록지 저장(출력)',
    matchOrderSuffix: '- {num}경기',
    minOneGroupErr: '최소 1개의 조는 있어야 합니다.',
    deleteGroupConfirm: "'{name}'를 삭제하시겠습니까?",
    leagueResultCopied: '결과가 클립보드에 복사되었습니다.',
    remarksCol: '비고',
    rankUnit: '{rank}위',
    summaryStatLine: '{win}승 {lose}패 ({pts}점)',
    tiedGroupHeader: '공동 {rank}위 그룹',
    priorityLabel: '우선순위:',
    confirmApplyBtn: '확인 및 적용',
    matchNumTitle: '제 {num}경기',
    groupRosterTitle: '📌 [{groupName}] 명단 설정',

    // 자동 조 편성 마법사
    wizErrMinPlayers: '자동 조 편성은 최소 3명 이상 선택해야 합니다.',
    wizErrMinGroups: '조 개수는 1 이상 입력해 주세요.',
    wizErrGroupSizeRange: '조당 인원은 3~20명 사이로 입력해 주세요.',
    wizErrMinPerGroup: '한 조당 최소 3명 이상이어야 합니다. (최대 {maxGroups}개 조 가능)',
    wizErrNewGroupTooSmall: '조 추가 시 3명 미만인 조가 생깁니다. [인원 추가형]을 선택하거나 조당 인원을 조정해 주세요.',
    wizErrMaxPerGroup: '리그전은 한 조당 최대 20명까지 권장합니다. (최소 {minGroups}개 조 필요)',
    wizPlanBreakdownItem: '{size}명 × {count}조',
    wizPlanSummary: '총 {count}개 조 생성 ({breakdown})',
    wizBannerTitle: '🪄 자동 조 편성 마법사 (동호회 분산 · 부수 균등)',
    wizBannerDesc: '참가자 일괄 선택 후 조 개수/인원에 맞춰 세부 부수 기준 자동 랜덤 편성',
    wizOpenBtn: '열기 →',
    wizTitle: '🪄 자동 조 편성 마법사',
    wizSubtitle: '세부 부수 우선 반영 · 스네이크 균등 배정 · 같은 동호회 분산',
    wizStep1: '1. 선수 선택 ({count}명)',
    wizStep2: '2. 조 분할 · 옵션',
    wizStep3: '3. 미리보기 · 확정',
    wizApprovedBtn: '✅ 대회 승인자 ({count}명)',
    wizUnassignedBtn: '📋 미배정 전체 ({count}명)',
    wizAllDbBtn: '👥 DB 전체 ({count}명)',
    wizClearAllBtn: '✕ 전체 해제',
    wizSearchPlaceholder: '이름, 부수, 동호회 검색...',
    wizToggleViewBtn: '현재 목록 토글',
    wizLockedHint: '🔒 이미 경기가 시작(잠금)된 조의 선수 {count}명은 중복 방지를 위해 선택에서 제외됩니다.',
    wizNoCandidates: '표시할 선수가 없습니다.',
    wizCountCheckTitle: '인원 확인',
    wizNextStep2Btn: '다음: 조 분할 설정 ({count}명) →',
    wizSelectedSummary: '선택된 참가 선수: 총 {count}명',
    wizReselectBtn: '선수 다시 선택',
    wizSplitSecTitle: '1. 조 분할 기준',
    wizBySizeLabel: '조당 인원 기준 (예: 4명씩)',
    wizByCountLabel: '조 개수 기준 (예: 8개 조)',
    wizPerGroupInputLabel: '한 조당 인원 수 (3~20명)',
    wizPerGroupPreset: '{size}명씩',
    wizRemainderTitle: '나머지 인원 배분 방식 ({total}명 ÷ {size}명)',
    wizRemainderExpand: '인원 추가형 (일부 조 +1명)',
    wizRemainderNewGroup: '조 추가형 (조 1개 늘림)',
    wizGroupCountInputLabel: '생성할 조 개수 (최대 {max}개)',
    wizGroupCountPreset: '{count}개 조',
    wizOptionsSecTitle: '2. 실력 균등 · 동호회 분산 옵션',
    wizBalanceTitle: '⚖️ 부수 균등 배정 (스네이크 + 동급 랜덤)',
    wizBalanceDesc: '켜면 부수별 스네이크로 실력을 균등 배분, 끄면 완전 랜덤 배정',
    wizDetailTitle: '🔒 세부 부수 우선 반영 (낮을수록 상위 실력)',
    wizDetailDesc: '세부 부수(예: 7.2 > 7.7) 우선, 미입력 시 부수(\'+\'는 .0 최상위 / 일반 .5) 적용',
    wizClubTitle: '🏢 같은 동호회 분산 배치 (기본동호회 제외)',
    wizClubDesc: '같은 소속 동호회 선수가 가급적 서로 다른 조에 배치되도록 자동 조정',
    wizFemaleTitle: '👩 여성 균등 분산 배치',
    wizFemaleDesc: '여성 선수가 특정 조에 몰리지 않고 각 조에 고르게 분산되도록 자동 배정',
    wizFemaleBadge: '여 {count}명',
    wizNamingSecTitle: '3. 조 이름 형식 및 반영 방식',
    wizNamingNum: '숫자형 (1조, 2조...)',
    wizNamingAlpha: '알파벳형 (A조, B조...)',
    wizApplyReplace: '미진행 조 교체 (잠금 조 유지)',
    wizApplyAppend: '기존 조 뒤에 새로 추가',
    wizPrevBtn: '← 이전',
    wizPreviewBtn: '🎲 자동 편성 미리보기 →',
    wizConfigCheckTitle: '편성 설정 확인',
    wizPreviewSummary: '총 {groups}개 조 · {players}명 편성됨',
    wizNoConflicts: '✓ 모든 조 동호회 중복 없음 (분산 완료)',
    wizHasConflicts: '⚠️ 불가피한 같은 동호회 중복 {count}쌍 (터치로 맞교환 가능)',
    wizRedrawBtn: '🎲 다시 추첨',
    wizSwapSelectedHint: '🔄 [{group}] {player} 선택됨 — 맞바꿀 다른 조 선수를 터치하세요. (다시 터치 시 취소)',
    wizSwapDefaultHint: '※ 선수를 터치한 뒤 다른 조의 선수를 터치하면 자리를 즉시 맞교환할 수 있습니다.',
    wizAvgRating: '평균 {avg}',
    wizConflictBadge: '⚠️ 같은 동호회: {list}',
    wizClubOkBadge: '✓ 동호회 분산',
    wizBackToConfigBtn: '← 설정 수정',
    wizConfirmApplyBtn: '✅ 이대로 조 편성 확정',
    wizDoneTitle: '자동 조 편성 완료',
    wizDoneMsg: '총 {groups}개 조({players}명) 편성이 반영되었습니다.\n각 조에서 [대진표 생성 및 경기 시작]을 눌러 경기를 진행해 주세요.',
    // --- 선수 간편 PIN 인증 · 선수 DB 지정 진행자 · 본인 경기 입력 ---
    playerScorerAllBanner: '✍️ 지정 진행자 모드 ({name}) — 전체 경기 점수·승자 입력 가능',
    playerScorerOwnBanner: '🎯 선수 본인 입력 모드 ({name}) — 본인이 출전한 경기만 입력 가능',
    playerQuickLoginBtn: '🎯 참가선수 로그인(셀프점수입력)',
    playerLoginTab: '🎯 참가선수 로그인 (PIN)',
    staffLoginTab: '🛡️ 운영자 · 스태프',
    playerLoginDesc: '참가 신청 또는 선수 DB에 등록된 성명과 4자리 PIN 번호로 로그인하여 본인 출전 경기의 점수를 입력할 수 있습니다.',
    playerLoginNameLabel: '참가선수 성명 (예: 홍길동)',
    playerLoginPinLabel: '간편인증 4자리 PIN 번호',
    playerLoginPinPlaceholder: '숫자 4자리 입력',
    playerLoginSubmitBtn: '참가선수 로그인',
    playerLoginEnterBoth: '성명과 4자리 숫자 PIN 번호를 모두 입력해 주세요.',
    playerLoginPendingMsg: '[{name}] 님은 아직 운영자 승인 대기 상태입니다. 승인 후 점수 입력이 가능합니다.',
    playerLoginDisabledMsg: '현재 이 대회는 참가 선수 본인 경기 점수 입력이 비활성화되어 있습니다.',
    playerLoginNotFoundMsg: '성명 또는 4자리 PIN 번호가 일치하지 않습니다.\n참가 신청 PIN 또는 휴대폰 뒷 4자리를 확인해 주세요.',
    playerLoginSuccessTitle: '간편 인증 완료',
    playerLoginSuccessAll: '[{name}] 님이 지정 진행자(전체 경기 입력)로 인증되었습니다.',
    playerLoginSuccessOwn: '[{name}] 님으로 인증되었습니다.\n본인이 출전한 경기의 점수·승자만 입력할 수 있습니다.',
    playerLogoutConfirm: '[{name}] 간편 인증을 해제(로그아웃)하시겠습니까?',
    playModePlayerOwnPill: '🎯 [{name}] 본인 경기 입력 모드: 본인이 출전한 경기만 점수·승자 입력 가능',
    playModePlayerAllPill: '✍️ [{name}] 지정 진행자 모드: 전체 경기 점수·승자 입력 가능',
    myMatchBadge: '🎯 내 경기',
    onlyMyMatchesBtn: '🎯 내 경기만',
    lastScoredByLabel: '최근 입력: {name}',
    ownScorerDownstreamBlocked: '이미 다음 라운드 경기가 진행되어 승자를 변경할 수 없습니다. 운영자에게 문의해 주세요.',
    firestorePermErr: 'Firestore 보안 규칙에 의해 점수 저장이 차단되었습니다. Firebase 콘솔의 Firestore 규칙 설정을 확인해 주세요.',
    playerPhoneLabel: '연락처 (휴대폰 번호 · 뒷 4자리 간편 PIN 활용 가능)',
    playerPhonePlaceholder: '예: 010-1234-5678',
    playerScorerSecTitle: '✍️ 진행자 권한 및 간편인증 PIN 설정 (운영자 전용)',
    playerScorerToggleLabel: '선수 DB 지정 진행자 권한 부여',
    playerScorerScopeAll: '전체 경기 진행 (대회 전체)',
    playerScorerScopeOwn: '본인 출전 경기만 입력',
    playerScorerPinLabel: '간편인증 4자리 PIN 번호 (셀프 점수 입력 · 신청 조회용)',
    playerScorerPinPlaceholder: '숫자 4자리',
    usePhoneLast4Btn: '📱 휴대폰 뒷 4자리 적용',
    phoneLast4MissingMsg: '먼저 연락처(휴대폰 번호)를 4자리 이상 입력해 주세요.',
    scorerPinRequiredMsg: '진행자 권한을 부여하려면 4자리 숫자 PIN 번호를 입력해 주세요.',
    scorerBadgeAll: '✍️ 진행자(전체)',
    scorerBadgeOwn: '🎯 진행자(본인)',
    formAllowSelfScoreTitle: '🎯 참가 선수 본인 경기 점수 입력 허용 (간편 PIN)',
    formAllowSelfScoreDesc: 'ON: 참가 선수가 이름 + 4자리 PIN(또는 휴대폰 뒷 4자리)으로 본인 출전 경기만 점수 입력 가능',
    overviewSelfScoreOn: '🎯 선수 본인 점수입력 허용',
    overviewSelfScoreOff: '🔒 운영진 전용 점수입력',
    overviewTableBoardOn: '🏓 테이블 현황판 ON',
    formEnableTableBoardTitle: '🏓 테이블 현황 관리(코트 배정판) 사용',
    formEnableTableBoardDesc: 'ON: 경기장 테이블 구조도, 경기 매칭·자동 호출, 전광판 현황판 탭을 활성화합니다.',
    regPinLabelEnhanced: '간편인증 PIN (숫자 4자리 · 조회/수정 및 본인 경기 점수 입력용) *',
    regPinAutoHint: '※ 휴대폰 번호를 입력하면 [휴대폰 뒷 4자리 적용] 버튼으로 간편하게 설정할 수 있습니다.',
    leagueSelfScoreToggleTitle: '🎯 참가자 전체 본인 경기 진행자 권한 (리그전)',
    tourneySelfScoreToggleTitle: '🎯 참가자 전체 본인 경기 진행자 권한 (토너먼트)',
    selfScoreToggleSubOn: 'ON: 참가 선수가 휴대폰 뒷 4자리(또는 PIN)로 로그인해 본인 출전 경기만 입력 가능',
    selfScoreToggleSubOff: 'OFF: 운영자·지정 진행자만 입력 가능 (일반 참가자 점수 입력 제한)',
    leagueSelfScorePausedBanner: '🔒 현재 리그전은 운영자에 의해 참가 선수 본인 점수 입력이 OFF 상태입니다.',
    tourneySelfScorePausedBanner: '🔒 현재 토너먼트는 운영자에 의해 참가 선수 본인 승자 입력이 OFF 상태입니다.',
    tourneySummaryBtn: '🏆 전체 조 순위',
    tourneySummaryTitle: '🏆 토너먼트 조(부서)별 순위표',
    tourneyResultsPageTitle: '🏆 대회 최종 결과',
    tourneyResultsPageSub: '토너먼트 조(부서)별 1위 · 2위 · 공동 3위 최종 입상 현황',
    rank1Label: '1위 (우승)',
    rank2Label: '2위 (준우승)',
    rank3Label: '3위 (공동)',
    divStatusCompleted: '✅ 경기 완료',
    divStatusInProgress: '⏳ 경기 진행 중',
    divStatusWaiting: '대진 미편성',
    noTourneyDivisions: '등록된 토너먼트 조(부서)가 없습니다.',
    finalScoreLabel: '결승 {score}',
    allResultsShareTitle: '🏆 [{name}] 최종 대회 결과',
    allResultsCopied: '전체 대회 결과가 클립보드에 복사되었습니다.',
    closedBadge: '🔒 대회 종료',
    ongoingBadge: '🟢 진행 중',
    closedTag: '(종료)',
    tourneyClosedBanner: '🔒 최종 종료된 대회입니다 — 모든 기록이 잠금 처리되어 수정할 수 없습니다.',
    tourneyClosedNotice: '최종 종료된 대회는 수정할 수 없습니다.',
    tourneyClosedRegNotice: '🔒 대회가 최종 종료되어 신규 신청 및 수정·승인이 마감되었습니다.',
    closeTourneySectionTitle: '🔒 최종 대회 종료 및 잠금 관리 (운영자 이상)',
    closeTourneyDesc: '모든 경기를 마친 뒤 대회를 종료하면 현황·참가신청·리그전·토너먼트의 모든 수정과 점수 변경이 차단되어 최종 결과가 영구 보존됩니다.',
    closeTourneyBtn: '🔒 대회 최종 종료 및 잠금',
    closeTourneyConfirmTitle: '최종 대회 종료 및 잠금',
    closeTourneyConfirmMsg: '[{name}] 대회를 최종 종료하고 수정 불가 상태로 잠그시겠습니까?\n종료 후에는 모든 경기 점수, 대진표, 참가 신청, 대회 현황을 수정할 수 없습니다.',
    closeTourneyDoneTitle: '대회 종료 완료',
    closeTourneyDoneMsg: '[{name}] 대회가 최종 종료되어 수정 불가 상태로 잠금 처리되었습니다.',
    closeTourneyMeta: '종료 일시: {date} · 처리자: {by}',
    closeTourneyErr: '대회 종료 처리 중 오류가 발생했습니다: {msg}',
    reopenTourneyBtn: '🔓 종료 잠금 해제 (최고관리자 전용)',
    reopenTourneyConfirmTitle: '대회 종료 잠금 해제',
    reopenTourneyConfirmMsg: '[{name}] 대회의 종료 잠금을 해제하고 다시 수정 가능 상태로 전환하시겠습니까?',
    reopenTourneyDoneTitle: '잠금 해제 완료',
    reopenTourneyDoneMsg: '[{name}] 대회가 다시 수정 가능한 상태로 전환되었습니다.',
    goToResultsBtn: '🏆 대회 결과 보기',
    // --- 점수 입력 5분 자동 잠금 & 하이브리드 운영자 수동 잠금/해제 ---
    autoLockOptionLabel: '⏱️ 자동 잠금: {val}',
    autoLockMinutesVal: '{mins}분',
    autoLockSecondsVal: '{secs}초',
    autoLockOffVal: '끄기',
    formAutoLockTitle: '⏱️ 참가자 점수 입력 후 자동 잠금 시간 (하이브리드)',
    formAutoLockDesc: '참가자가 점수를 처음 입력한 뒤 설정 시간이 지나면 자동으로 수정이 잠깁니다. 운영자는 언제든 수동 잠금·해제가 가능합니다.',
    matchLockBadgeManual: '🔒 운영자 잠금',
    matchLockBadgeAuto: '🔒 자동 잠금',
    matchLockBadgeUnlocked: '🔓 잠금 해제됨',
    matchLockCountdownMin: '⏳ {mins}분 후 잠금',
    matchLockCountdownSec: '⏳ {secs}초 후 잠금',
    matchLockBtn: '🔒 잠금',
    matchUnlockBtn: '🔓 잠금 해제',
    batchLockCompletedBtn: '🔒 완료경기 일괄잠금 ({count})',
    batchUnlockGroupBtn: '🔓 조 전체 잠금해제 ({count})',
    batchLockDoneMsg: '완료된 {count}개 경기를 잠금 처리했습니다.',
    batchUnlockDoneMsg: '잠겨 있던 {count}개 경기의 잠금을 해제했습니다.',
    matchScoreLockedTitle: '점수 수정 잠금 안내',
    matchScoreLockedAlert: '점수 입력 후 제한 시간({mins}분)이 지났거나 운영자가 확정 잠금 처리한 경기입니다.\n수정이 필요하면 운영자에게 잠금 해제를 요청해 주세요.',
    matchScoreLockedManualAlert: '운영자가 확정 잠금 처리한 경기입니다.\n수정이 필요하면 운영자에게 잠금 해제를 요청해 주세요.',
    tourneyModalLockStatusManual: '🔒 운영자 수동 잠금 상태 (참가자 수정 불가)',
    tourneyModalLockStatusAuto: '🔒 {mins}분 경과로 자동 잠금 상태 (참가자 수정 불가)',
    tourneyModalLockStatusUnlocked: '🔓 운영자가 잠금을 해제함 (참가자 재입력 시 {mins}분 후 재잠금)',
    tourneyModalLockStatusCountdown: '⏳ 참가자 수정 가능 ({time} 후 자동 잠금)',
    tourneyModalManualLockBtn: '🔒 운영자 확인 · 즉시 잠금',
    tourneyModalManualUnlockBtn: '🔓 참가자 수정 잠금 해제',
    tourneyMatchLockedDone: '경기가 잠금 처리되었습니다. (운영자는 언제든 수정 가능)',
    tourneyMatchUnlockedDone: '경기 잠금이 해제되었습니다. 참가자가 다시 수정할 수 있습니다.',
    // --- v10-1 단체전 · 다중부서 · 4대 최적화 ---
    navOperation: '구조화·매칭',
    createEnhancedTourneyBtn: '+ 단체전·오픈 개설',
    teamDivisionBtn: '🤝 단체전 · 다중부서 통합 진행',
    enhancedTourneyBadge: '🏆 오픈·다중부서',
    quickIndBadge: '⚡ 약식 개인전',
    quickTeamBadge: '🤝 약식 단체전',
    refreshListBtn: '🔄 목록 새로고침',
    refreshBoardBtn: '🔄 새로고침',
    liveSyncOn: '● 실시간 ON',
    liveSyncOff: '○ 실시간 OFF',
    savingInProgress: '저장 중...',
    savedToastMsg: '✓ 저장 완료',
    offlineRetryMsg: '⚠️ 통신 지연 — 잠시 후 다시 시도해 주세요',
    regModeEnhancedTab: '🤝 단체전·부서별 신청 (v10-1)',
    regModeLegacyTab: '📋 기존 간편 신청·조회·승인',
    // --- 참가신청 마감 · 신청조회/수정 마감 ---
    regClosedBadge: '🔒 신청 마감',
    regEditClosedBadge: '🔒 조회·수정 마감',
    regDeadlineLabel: '참가신청 자동 마감 일시',
    regEditDeadlineLabel: '조회·수정 자동 마감 일시',
    regClosedNoticeTitle: '참가신청 마감 안내',
    regClosedNoticeMsg: '참가신청이 마감되어 신규 신청할 수 없습니다.',
    regEditClosedNoticeTitle: '조회·수정 마감 안내',
    regEditClosedNoticeMsg: '신청 조회 및 수정·취소가 마감되었습니다. 변경 문의는 운영자에게 연락해 주세요.',
    regControlSavedMsg: '마감 설정이 저장되었습니다.',
    regControlSaveErr: '마감 설정 저장 중 오류가 발생했습니다: {msg}',
    regDeadlineInvalidMsg: '날짜 형식을 확인해 주세요. (예: 2026-12-25 또는 2026-12-25 18:00)',
    // --- v12 보안·정수부수·동명이인·외부브라우저·부수정정·입상포스터 ---
    gradeRequiredErr: '성명과 부수(선수부 또는 1~15 정수)를 반드시 입력해 주세요.',
    gradeDecimalErr: '부수에는 소수점(예: 7.2)을 입력할 수 없습니다. 선수부 또는 1~15 정수(+ / - 선택)만 입력해 주세요.',
    inAppBannerTitle: '{app} 내부 브라우저로 접속하셨습니다',
    inAppBannerDesc: 'PDF 저장·전광판 새 창·인쇄 기능을 원활히 사용하려면 외부 브라우저(Chrome/Safari)로 열어주세요.',
    inAppOpenExternalBtn: '🌐 외부 브라우저로 열기',
    inAppIosGuideTitle: 'Safari 외부 브라우저로 여는 방법',
    inAppIosGuideMsg: '화면 우측 하단(또는 우측 상단)의 [공유 / ⋯] 버튼을 누른 뒤 [Safari로 열기]를 선택해 주세요.',
    guideLinkLabel: '📎 대회 요강 · 문서 링크 (구글 드라이브 등)',
    guideLinkPlaceholder: '예: https://drive.google.com/file/d/.../view',
    guideLinkHelpBtn: '❓ 구글 드라이브 공유 방법',
    guideLinkOpenBtn: '📄 대회 요강 문서 열기',
    gradeCorrectionTab: '부수 정정',
    nextRoundStartedBlockMsg: '이미 다음 라운드 경기가 진행되어 이전 라운드 결과를 변경할 수 없습니다.',
    tieBreakerReasonBtn: '산출 근거 ?',
    bracketOvShareBtn: '📤 현황표 공유',
    bracketOvShareTitle: '📊 [{name}] 전체 대진표 현황',
    bracketOvCopied: '대진표 현황이 클립보드에 복사되었습니다.',
    bracketOvSaveImgBtn: '🖼️ 이미지 저장'
  },
  en: {
    appName: 'Table Tennis Live Manager',
    langSwitch: '한국어',
    superAdminBanner: '👑 Super Admin Mode (Create Tournaments · Manage Roles · Full Control)',
    adminBanner: '🛡️ Operator Mode (Create Tournaments · Player DB · Group Setup · Brackets)',
    scorerBanner: '✍️ Scorer Mode (League Score & Tournament Winner Entry Only)',
    spectatorBanner: '👀 Spectator Mode (Tournament Info · Registration · Live View)',
    playerDbBtn: '👥 Global Player DB',
    leagueBtn: '🔄 League (Group Stage)',
    leagueScoreBtn: '🔄 League (Score Entry)',
    leagueSpectateBtn: '🔄 League Board (Live View)',
    tournamentBtn: '🏆 Tournament (Knockout)',
    tournamentScoreBtn: '🏆 Tournament (Winner Entry)',
    tournamentSpectateBtn: '🏆 Tournament Bracket (Live)',
    manualBtn: '📖 User Manual',
    backToMain: '← Main',
    backToTournaments: '◀ Tournaments',
    manualTitle: 'User Manual',
    manualTabGuide: '📘 Visual Guide (KR · Ch.1~11)',
    manualTabSummary: '📋 Quick Summary',
    manualOpenNewTab: '↗ New Tab · PDF',
    manualLoading: 'Loading visual user guide (28 pages)...',
    manualOpenFallbackBtn: 'Open in New Tab / Save PDF',
    manualNativeNotice: 'The quick summary is shown in native mode. The illustrated 28-page PDF guide is available on the web version.',
    manualIframeTip: 'For best mobile printing or PDF export, tap [↗ New Tab · PDF] at the top right.',
    manualGoVisualBanner: '📘 View Illustrated User Guide (Ch.1~11 · Korean · A4 PDF Export) →',
    playerManagerTitle: 'Global Player DB',
    addClubBtn: '+ Club',
    newPlayerModalBtn: '+ New Player',
    export: 'Export',
    all: 'All',
    defaultClub: 'Default Club',
    addingToClubHint: 'Default tab: [{club}]. (Set club, team name, and detail rating in New Player window)',
    add: 'Add',
    edit: 'Edit',
    import: 'Import',
    searchPlayerPlaceholder: 'Search name, division, club, team, note...',
    clearSearch: 'Clear',
    noSearchResults: "No results found for '{query}'.",
    previewDisplayName: 'Preview: [{club}] {name}',
    playerNameLabel: 'Name & Division (e.g., Hong6 or 1John)',
    playerNamePlaceholder: 'e.g., Hong6',
    playerClubLabel: 'Club',
    playerClubPlaceholder: 'Leave blank for Default Club',
    playerTeamLabel: 'Team Name (For Team Events)',
    playerTeamPlaceholder: 'e.g., Hanbit Team A (Optional)',
    playerDetailRatingLabel: 'Detail Rating (0.0 ~ 9.9 · Admin Only)',
    playerDetailRatingPlaceholder: 'e.g., 7.2 (Lower number = higher skill)',
    playerDetailRatingGuide: '※ Lower number means higher skill (.0 top · .5 average · .9 lower / e.g., 7.2 is stronger than 7.7; "+" marks the top .0 of that division, e.g., 5+ = 5.0).',
    autoGroupBtn: '🪄 Auto Group',
    playerNoteLabel: 'Note',
    playerNotePlaceholder: 'Additional notes',
    saveChanges: 'Save Changes',
    exportSelectTitle: 'Select Export Target',
    exportAllPlayers: 'All Players',
    newClubTitle: 'Add New Club',
    clubNamePlaceholder: 'Enter club name (e.g., Haeoreum)',
    notice: 'Notice',
    enterName: 'Please enter a name.',
    alreadyRegistered: 'Player already registered.',
    clubCreateHint: 'New club tab selected. Add a player to create it.',
    noPlayerImport: 'No players found to import.',
    importConfirmTitle: 'Bulk Add Players',
    importConfirmMsg: 'Add {count} players to [{club}]? (Duplicates excluded)',
    cancel: 'Cancel',
    addBtn: 'Add',
    noPlayersToExport: 'No players to export.',
    exportSuccess: 'Export Complete',
    exportSuccessMsg: 'Selected player list copied to clipboard.',
    pasteModalTitle: 'Bulk Add Players',
    pasteModalDesc: 'Paste player list below.\n(Separated by commas, spaces, or newlines. Duplicates are excluded.)',
    pastePlaceholder: 'e.g., Hong6, 2Jane 3Mike...',
    registeredCount: 'Registered: {count}',
    deleteClubBtn: 'Delete Club',
    delClubTitle: 'Delete Club',
    delClubMsg: 'Delete [{club}] and all {count} players in it?',
    delete: 'Delete',
    noPlayersInClub: 'No players registered.',
    minPlayersReq: 'Please select at least 3 players.',
    leagueMaxError: 'Maximum 20 players per group recommended.',
    apply: 'Proceed',
    resetAlertTitle: 'Reset Group',
    resetAlertDesc: 'Delete all players and scores in this group?',
    reset: 'Reset',
    needPermission: 'Permission Required',
    permissionDesc: 'Gallery access permission is needed.',
    saveSuccess: 'Saved',
    saveImageSuccess: 'Image saved to gallery.',
    error: 'Error',
    warning: 'Warning',
    saveFailed: 'Failed to save image.',
    individualSaveDone: 'Saved {count} individual scorecards.',
    prelimSetup: 'League (Group Stage) Setup',
    addGroup: '+ Add Group',
    delGroup: 'Delete Group',
    loadFromDb: 'Select from Global Player DB:',
    swipeInstruction: '※ Tap a player below to add to this group. (Scroll horizontally)',
    noAvailablePlayers: 'No more players available.',
    confirmedPlayers: '✅ {groupName} Roster ({count}/20) — Tap to remove',
    noSelectedPlayers: 'No players selected.',
    enterBoardBtn: 'Enter {groupName} Board →',
    resetBoardBtn: 'Reset',
    genMatchesBtn: 'Generate Schedule & Start',
    rankingMethodTitle: 'Ranking Criteria',
    rankPoints: 'Points First',
    rankWins: 'Wins First',
    savedGroupsInfo: '📂 Saved Roster Templates (Max 10)',
    saveCurrentList: '💾 Save Current List',
    noSavedGroups: 'No saved roster templates.',
    template: 'List #{index}',
    load: 'Load',
    saveListEmpty: 'No players to save. Add players to the group first.',
    saveListMax: 'You can save up to 10 roster templates.',
    saveListSuccess: 'Current group roster saved.',
    loadGroupSuccess: 'Saved roster loaded.',
    backToSetup: '← Setup',
    prelimBoard: '{groupName} Board',
    leagueBoardTitle: '{groupName} Match Matrix',
    saveProgress: '💾 Save',
    saveProgressMsg: 'All scores and standings have been saved in real time.',
    waitingLeagueStart: '⏳ League schedule for [{groupName}] has not been generated yet.\nIt will appear automatically once an operator creates it.',
    summaryBtn: '🏆 Summary',
    summaryTitle: '🏆 All Groups Summary',
    noDataGroup: 'No matches scheduled yet.',
    saveImage: '📸 Save Image',
    colorMode: '🎨 Color Mode',
    matchOrder: 'Order:',
    scoreBoard: '📝 Match Scores (Auto Referee)',
    spectatorScoreBoard: '📋 Match Results (Live)',
    sortDefault: 'Order',
    sortName: 'By Name',
    sortClass: 'By Class',
    detailedStandings: '📊 Detailed Standings (Live)',
    tieBreakerBtn: '⚖️ Manual Tie-Breaker',
    tieBreakerTitle: 'Manual Tie-Breaker',
    tieBreakerDesc: 'Players are completely tied. Assign priority based on draw/RPS.',
    rank: 'Rank',
    player: 'Player',
    name: 'Player',
    winLoss: 'W/L',
    winLossFormat: '{win}W {lose}L',
    totalPoints: 'Pts',
    leagueRankLine: '#{rank}: {name} ({win}W {lose}L / {pts} pts)',
    leagueResultText: '🔄 [{groupName} League Standings]\n\n{text}',
    selectSaveOption: 'Select Export Option',
    saveGrid: 'Save Matrix Board Image',
    saveStandings: 'Save Standings Image',
    savePrintableScorecards: 'Save All Scorecards (Combined Image)',
    saveIndividualScorecards: 'Save Individual Scorecards (Images)',
    saveScorecardsPdfCurrent: 'Save Group Scorecards PDF (A4 · 4/page)',
    saveScorecardsPdfAll: 'Save ALL Groups Scorecards PDF (A4 · 4/page)',
    saveTourneyScorecardsPdf: 'Save Bracket Scorecards PDF (A4 · 4/page)',
    pdfSaveDoneMsg: 'A4 PDF saved ({cards} matches · {pages} pages)',
    pdfNoMatchesMsg: 'No match scorecards available to export as PDF.',
    pdfSaveFailed: 'Failed to save PDF.',
    close: 'Close',
    groupNameInputTitle: 'New Group Name',
    groupNamePlaceholder: 'e.g., Group 2, Group B',
    renameGroupBtn: '✏️ Rename',
    renameGroupModalTitle: '✏️ Rename Group',
    renameGroupModalDesc: 'In-progress matches and scores are preserved. The new name updates boards, brackets, scorecards, and PDFs immediately.',
    renameGroupPlaceholder: 'Enter new group name',
    renameGroupDupMsg: 'A group with this name already exists. Please enter a different name.',
    renameGroupSuccessMsg: 'Group renamed to [{name}].',
    matchNumber: 'Match {num} | Ref: {ref}',
    gameNum: 'Set {num}',
    waiting: 'TBD',
    bye: 'BYE',
    integrated: 'Open',
    upperBracket: 'Upper',
    lowerBracket: 'Lower',
    noImportData: 'No league data or matching players found.',
    importRequiredFirst: 'Please tap [Auto-Import League Standings] first to load participants.',
    importSuccess: 'Auto-seeded {count} players from league standings.',
    maxPlayersReq: 'Maximum 256 players allowed.',
    notFinished: 'Finals not yet completed.',
    tourneyResultText: '🏆 [{groupName} Tournament Results]\n\n🥇 1st: {winner}\n🥈 2nd: {runnerUp}\n🥉 3rd: {thirds}',
    none: 'None',
    bracketBoard: '{groupName} Bracket',
    tournamentBracket: '{groupName} (Round of {size})',
    finals: 'Finals',
    roundOf: 'Round of {size}',
    saveFullImage: 'Save Full Bracket Image',
    selectWinner: 'Select Winner',
    tourneyMatchModalTitle: 'Match Result & Set Score',
    tourneySetScoreLabel: 'Set Score',
    tourneyWinnerLabel: 'Winner (Auto-selected by score)',
    tourneySaveResultBtn: 'Save Result',
    tourneySelectWinnerRequired: 'Please enter set scores or select a winner.',
    matchScorecardTitle: '{groupName} Match Card',
    matchRefAndTable: 'Ref: {ref} | Table: ____',
    finalWinner: 'Winner: ______________________ (Sign)',
    tournamentSetupTitle: '{groupName} Setup',
    goToActiveGame: 'Bracket →',
    basicInfo: 'Basic Settings',
    importLeague: 'Import League Results',
    manualSelect: 'Manual Setup',
    rankRange: 'Rank Range:',
    toRank: 'to',
    importBtn: 'Auto-Import League Standings',
    importedCount: 'Imported Players ({count}):',
    totalPlayers: 'Total Players (2~256)',
    prelimGroups: 'Prelim Groups (for seeding)',
    autoByeInfo: '* Auto {size}-slot bracket ({byes} BYEs)',
    seedAssignment: 'Seed Assignment',
    seedSlot: 'Seed #{num}',
    unselected: 'Random',
    genBracketBtn: 'Generate Bracket',
    editPlayerTitle: 'Edit Player Info',
    editPlayerDesc: 'Changes to player name or division will automatically update across active brackets and lists.',
    syncSaving: 'Saving...',
    syncSaved: '✓ Saved',
    syncError: '⚠️ Retry Save',
    waitingTourneyStart: '⏳ Tournament bracket for [{groupName}] has not been generated yet.\nIt will appear automatically once an operator creates it.',
    bracketLockedBanner: '🔒 Bracket Generated (Locked) — Only Player DB name/division typo edits are synced automatically. Click [Reset] to rebuild.',
    bracketLockedAlertTitle: 'Bracket Locked',
    bracketLockedAlertDesc: 'This bracket is already generated and locked. Edit player typos in [Player DB] to sync automatically, or click [Reset] first to rebuild.',
    manualSec1Title: '👥 1. Global Player DB',
    manualS1B1Title: 'Shared Across Tournaments:',
    manualS1B1Desc: 'Clubs and players registered here are shared across all tournaments.',
    manualS1B2Title: 'Auto Division Sorting:',
    manualS1B2Desc: "Prefix or suffix names with division numbers (e.g., 'Hong6', '1John') for automatic sorting.",
    manualS1B3Title: 'Live Typo Sync:',
    manualS1B3Desc: 'Editing a player name or division in the DB automatically updates active brackets.',
    manualSec2Title: '🔄 2. League (Group Stage)',
    manualS2B0Title: 'Global DB Integration & Bracket Lock:',
    manualS2B0Desc: 'Select players from the Global DB to form groups, and lock completed league brackets to protect scores and rosters.',
    manualS2B1Title: 'Fair Scheduling:',
    manualS2B1Desc: 'Minimizes consecutive matches and assigns referees fairly.',
    manualS2B2Title: 'Live Standings & Tie-Breakers:',
    manualS2B2Desc: 'Calculates wins, points, diff, head-to-head, plus manual tie-breakers.',
    manualS2B3Title: 'Multi-Device Concurrent Scoring:',
    manualS2B3Desc: 'Multiple scorers can enter match results simultaneously without overwriting each other.',
    manualSec3Title: '🏆 3. Tournament',
    manualS3B1Title: 'Auto BYEs & Snake Seed:',
    manualS3B1Desc: 'Creates 8~256 bracket and separates strong players.',
    manualS3B2Title: 'League Integration:',
    manualS3B2Desc: 'Automatically import players based on league rankings to create Upper/Lower brackets.',
    manualS3B3Title: 'Scorecards & Bracket Export:',
    manualS3B3Desc: 'Tap a match to export a 1:1 scorecard or save the entire bracket.',
    manualS3B4Title: 'Winner Selection:',
    manualS3B4Desc: 'Tap winner to advance or modify results anytime.',
    manualSec4Title: '👑 4. Role & Permission System',
    manualS4B1Title: 'Super Admin:',
    manualS4B1Desc: 'Can create/delete tournaments and issue or manage operator/scorer accounts (name, phone, email).',
    manualS4B2Title: 'Operator (Admin):',
    manualS4B2Desc: 'Can create tournaments, approve entries, manage Global Player DB (designated scorers & PINs), form groups, and toggle player self-scoring ON/OFF in League and Tournament screens.',
    manualS4ScorerTitle: 'Scorer (Staff · DB Designated):',
    manualS4ScorerDesc: 'Staff scorers (email) or players designated in Player DB (All Matches or Own Matches) can enter and update scores/winners without access to setup screens.',
    manualS4PlayerTitle: 'Participant (Player Login):',
    manualS4PlayerDesc: 'Approved players can log in via [Player Login] using their 4-digit PIN or last 4 digits of their registered phone number to enter scores/winners for their own matches only when enabled by an operator.',
    manualS4B3Title: 'Spectator (Guest):',
    manualS4B3Desc: 'Can view tournament details, register/check entries, and watch live boards and brackets.',
    // --- Extended i18n keys (Lobby · Auth · Roles · Overview · Registration · Brackets · Auto Group Wizard) ---
    superAdminName: 'Super Admin',
    confirm: 'OK',
    roleManageBtn: '👑 Roles / Accounts',
    roleManagePendingBtn: '👑 Roles / Accounts ({count} Pending)',
    logoutBtn: 'Logout ({name})',
    adminLoginBtn: '🔐 Admin Login / Apply',
    staffApplyTopBtn: '📝 Staff Apply',
    staffReapplyBtn: '📝 Re-apply',
    staffPendingBanner: '⏳ Pending Approval ({name} · Requested: {role})',
    staffRejectedBanner: '❌ Staff Request Rejected ({name})',
    createTourneyBtn: '+ New Tournament',
    tourneyListHeader: '🏆 Tournaments (Latest · {count})',
    tourneyListHint: 'Select a tournament to view its details',
    noTournamentsYet: 'No tournaments created yet.',
    noTournamentsAdminHint: 'Tap [+ New Tournament] above to create your first tournament.',
    noTournamentsGuestHint: 'Tournaments will appear here once an operator creates them.',
    dateTbd: 'Date TBD',
    confirmedCountText: '👥 Confirmed {count}',
    pendingCountSuffix: ' (Pending {count})',
    playModeAdminPill: '🛡️ Operator Mode: Group Setup · Brackets · Score Entry',
    playModeScorerPill: '✍️ Scorer Mode: League Score & Tournament Winner Entry Only',
    playModeSpectatorPill: '👀 Spectator Mode: Live Boards & Brackets View',
    loginModalTitle: '🔐 Operator · Scorer Login',
    loginModalDesc: 'Players and spectators can view tournaments and register without logging in.',
    emailLabel: 'Email',
    passwordLabel: 'Password',
    passwordPlaceholder: 'Enter password',
    loggingIn: 'Logging in...',
    loginBtn: 'Login',
    inputCheckTitle: 'Check Input',
    enterEmailAndPw: 'Please enter both email and password.',
    loginFailTitle: 'Login Failed',
    loginFailMsg: 'Please check your email or password.\n{msg}',
    roleModalTitle: '👑 Operator · Scorer Account & Role Manager',
    newStaffSectionTitle: '➕ Create New Operator / Scorer Account',
    staffNameLabel: 'Name / Title',
    staffNamePlaceholder: 'e.g., Hong Staff',
    staffPhoneLabel: 'Phone Number',
    staffPhonePlaceholder: 'e.g., 010-1234-5678',
    staffEmailLabel: 'Login Email *',
    staffPasswordLabel: 'Initial Password (6+ chars) *',
    staffPasswordPlaceholder: 'Enter 6+ characters',
    assignRoleLabel: 'Assign Role',
    roleAdminOption: '🛡️ Operator (Full Control)',
    roleScorerOption: '✍️ Scorer (Scores Only)',
    creatingStaffBtn: 'Creating...',
    createStaffBtn: 'Create Account',
    registeredStaffHeader: '📋 Registered Accounts ({count})',
    noRegisteredStaff: 'No staff accounts registered.',
    superAdminFixed: '👑 Super Admin (Fixed)',
    roleAdminShort: 'Operator',
    roleScorerShort: 'Scorer',
    roleRevokeShort: 'Revoke',
    enterEmailAndPw6: 'Please enter an email and a password of at least 6 characters.',
    staffCreatedTitle: 'Account Created',
    staffCreatedMsg: '{email} has been created with [{role}] role.',
    staffCreateErrTitle: 'Account Error',
    staffCreateErrMsg: 'Failed to create account.',
    roleChangeErrMsg: 'Failed to update role.',
    staffSubLoginTab: '🔐 Login',
    staffSubApplyTab: '📝 Staff Apply',
    staffApplyModalTitle: '📝 Operator · Staff Role Application',
    staffApplyModalDesc: 'Apply for an Operator or Scorer (Staff) account. Once approved by the Super Admin, your permissions activate immediately.',
    staffApplyNameLabel: 'Name / Title *',
    staffApplyPhoneLabel: 'Phone Number *',
    staffApplyPasswordConfirmLabel: 'Confirm Password *',
    staffApplyPasswordConfirmPlaceholder: 'Re-enter password',
    staffApplyRoleLabel: 'Requested Role *',
    staffApplyNoteLabel: 'Affiliation / Note (Optional)',
    staffApplyNotePlaceholder: 'e.g., Club manager, tournament director',
    staffApplySubmitBtn: 'Submit Staff Application',
    staffApplyingBtn: 'Submitting...',
    staffApplySwitchHint: 'Need an operator or staff account? ',
    staffApplySwitchLink: 'Apply here →',
    staffLoginSwitchHint: 'Already have an approved account? ',
    staffLoginSwitchLink: 'Log in →',
    staffApplyMissingFields: 'Please enter name, phone number, and email.',
    staffApplyPwTooShort: 'Password must be at least 6 characters.',
    staffApplyPwMismatch: 'Passwords do not match.',
    staffApplyAlreadyHasRole: 'This account already has [{role}] permissions. You can use it right away.',
    staffApplyEmailInUse: 'This email is already registered. Check your password or use the Login tab.',
    staffApplyDoneTitle: 'Application Submitted',
    staffApplyDoneMsg: 'Your [{role}] application for [{name}] has been submitted.\nYour access will activate automatically once approved by the Super Admin.',
    staffApplyPermErr: 'Firestore security rules blocked the staff application (users collection). Please ask the Super Admin to update the rules.',
    staffApplyErrMsg: 'Error submitting application: {msg}',
    pendingStaffSectionTitle: '⏳ Pending Operator / Staff Applications ({count})',
    noPendingStaffRequests: 'No pending operator or staff applications.',
    requestedRoleBadge: 'Requested: {role}',
    approveAsAdminBtn: '✅ Approve Admin',
    approveAsScorerBtn: '✅ Approve Scorer',
    rejectStaffBtn: 'Reject',
    staffApprovedDoneTitle: 'Approved',
    staffApprovedDoneMsg: '[{name}] has been granted [{role}] permissions.',
    staffRejectedDoneTitle: 'Rejected',
    staffRejectedDoneMsg: 'Application for [{name}] has been rejected.',
    playerDbSaveErr: 'Error saving Player DB: {msg}',
    tourneyCreatedTitle: 'Tournament Created',
    tourneyCreatedMsg: 'Tournament [{name}] has been created.',
    tourneyCreateErr: 'Error creating tournament: {msg}',
    deleteTourneyTitle: 'Delete Tournament',
    deleteTourneyMsg: 'Delete [{name}]?\nDeleted tournament records cannot be recovered.',
    deleteTourneyErr: 'Error deleting tournament.',
    tourneyInfoSaveErr: 'Error saving tournament info: {msg}',
    regSaveErr: 'Error saving registration: {msg}',

    // Top 4 Nav Tabs & Tournament Form/Overview
    navOverview: 'Overview',
    navRegistration: 'Register / Check',
    navRegistrationPending: 'Register / Check ({count})',
    navBracketOverview: 'All Brackets',
    navPlay: 'Live Play',
    navTableBoard: 'Tables',
    navResults: 'Results',
    tourneyDetailDefault: 'Tournament Details',
    formEditTitle: '✏️ Edit Tournament Info',
    formCreateTitle: '🏆 Create New Tournament',
    formSec1: '📌 1. Basic Overview',
    formNameLabel: 'Tournament Name *',
    formNamePlaceholder: 'e.g., 15th Hanbit Open Table Tennis Championship',
    formSummaryLabel: 'Short Summary (Shown on Tournament List)',
    formSummaryPlaceholder: 'e.g., Singles & Team Open Table Tennis Tournament at Haeoreum TT Hall.',
    formSec2: '📅 2. Date & Venue',
    formEventDateLabel: 'Event Date (Sorted by latest, e.g., 2026-05-16)',
    formEventDatePlaceholder: 'e.g., 2026-05-16 (Sat) 09:00 ~ 18:00',
    formRegPeriodLabel: 'Registration Period',
    formRegPeriodPlaceholder: 'e.g., 2026-04-20 ~ 2026-05-10 18:00',
    formVenueLabel: 'Venue',
    formVenuePlaceholder: 'e.g., Haeoreum Table Tennis Hall',
    formAddressLabel: 'Address',
    formAddressPlaceholder: 'e.g., 123 Sports Ave, Hanbit City',
    formSec3: '🏢 3. Host · Organizer · Sponsor · Supporter',
    formHostLabel: 'Host',
    formHostPlaceholder: 'e.g., Hanbit Sports Council',
    formOrganizerLabel: 'Organizer',
    formOrganizerPlaceholder: 'e.g., Hanbit TT Assoc. · Haeoreum TT Club',
    formSponsorLabel: 'Sponsor',
    formSponsorPlaceholder: 'e.g., Hanbit City',
    formSupporterLabel: 'Supporter',
    formSupporterPlaceholder: 'e.g., Blue Sports, local TT shops',
    formSec4: '💳 4. Entry Fee · Bank Account · Contact',
    formEntryFeeLabel: 'Entry Fee',
    formEntryFeePlaceholder: 'e.g., Singles 20,000 KRW / Team 40,000 KRW',
    formBankLabel: 'Bank Account',
    formBankPlaceholder: 'e.g., Bank 123-XXXX-XXXX-XX (Hanbit TT Assoc.)',
    formContactLabel: 'Contact Info',
    formContactPlaceholder: 'e.g., Director Hong (010-XXXX-XXXX)',
    formSec5: '🏓 5. Events · Match Format · Eligibility · Awards',
    formEventsLabel: 'Events',
    formEventsPlaceholder: 'e.g., Men/Women Singles, 3-Player Team Event',
    formFormatLabel: 'Match Format',
    formFormatPlaceholder: 'e.g., Group Round-Robin (3-4/group) -> Knockout, Best of 5 (11 pts)',
    formEligibilityLabel: 'Eligibility',
    formEligibilityPlaceholder: 'e.g., Registered club & recreational table tennis players',
    formAwardsLabel: 'Awards',
    formAwardsPlaceholder: 'e.g., Trophies & prizes for 1st, 2nd, and joint 3rd place',
    formSec6: '🖼️ 6. Poster / Brochure Image & Additional Notes',
    formPickPosterBtn: '📎 Select Poster / Brochure Image',
    formDeletePosterBtn: 'Remove Image',
    formAttachNoteLabel: 'Attachment Link or Additional Notes',
    formAttachNotePlaceholder: 'e.g., PDF download link, parking or lunch information.',
    formSaveEditBtn: 'Save Changes',
    formCreateSubmitBtn: 'Create Tournament',
    imgSizeAlertTitle: 'Image Size Notice',
    imgSizeCompressedTooBig: 'Image is still too large after compression. Please select a smaller resolution image.',
    imgSizeTooBig: 'Image file is too large. Please select an image under 500KB.',
    imgLoadErr: 'Error loading image: {msg}',
    enterTourneyName: 'Please enter a tournament name.',
    overviewApprovedBadge: '✅ Confirmed {count}',
    overviewPendingBadge: '⏳ Pending {count}',
    overviewEditBtn: '✏️ Edit Info',
    overviewSec1: '📅 Date & Venue',
    overviewSec2: '🏢 Host · Organizer · Sponsor · Supporter',
    overviewSec3: '💳 Entry Fee · Bank Account · Contact',
    overviewSec4: '🏓 Events · Match Format · Eligibility · Awards',
    overviewSec5: '📎 Brochure & Attachments',
    notEntered: 'Not specified',
    labelEventDate: 'Event Date',
    labelRegPeriod: 'Registration',
    labelVenue: 'Venue',
    labelAddress: 'Address',
    labelHost: 'Host',
    labelOrganizer: 'Organizer',
    labelSponsor: 'Sponsor',
    labelSupporter: 'Supporter',
    labelEntryFee: 'Entry Fee',
    labelBankAccount: 'Account',
    labelContactInfo: 'Contact',
    labelEvents: 'Events',
    labelMatchFormat: 'Format',
    labelEligibility: 'Eligibility',
    labelAwards: 'Awards',
    quickRegBtn: '📝 Register / Check',
    quickPlayBtn: '🏓 Live Play',
    editDoneTitle: 'Saved',
    tourneyInfoSavedMsg: 'Tournament info has been saved.',

    // Registration / Lookup / Approval
    regSubApply: '✍️ Register',
    regSubLookup: '🔍 Check / Edit',
    regSubManage: '🛡️ Approvals ({count})',
    regFormTitle: '✍️ Tournament Registration Form',
    regFormDesc: 'Once approved by an operator, you are automatically added to the Global Player DB and eligible for brackets.',
    regNameFieldLabel: 'Name & Division * (e.g., Hong6 or 1John)',
    regNamePlaceholder: 'e.g., Hong',
    regClubFieldLabel: 'Club (Leave blank for Default Club)',
    regClubPlaceholder: 'e.g., Haeoreum',
    regTeamFieldLabel: 'Team Name (For Team Events)',
    regTeamPlaceholder: 'e.g., Hanbit Team A',
    regDivisionLabel: 'Event / Division',
    regDivisionPlaceholder: 'e.g., Singles Div 5-7, Team Event',
    regPhoneLabel: 'Phone (For Operators Only)',
    regPhonePlaceholder: 'e.g., 010-1234-5678',
    regPinLabel: '4-Digit PIN (For Check/Edit) *',
    regPinPlaceholder: 'e.g., 1234',
    regNoteFieldLabel: 'Note / Depositor Name',
    regNotePlaceholder: 'e.g., Depositor Hong',
    regSubmitAdminBtn: 'Register & Auto-Approve (Add to DB)',
    regSubmitGuestBtn: 'Submit Registration',
    regEnterNameMsg: 'Please enter player name and division (e.g., Hong6).',
    regPinCheckTitle: 'Check PIN',
    regEnterPinMsg: 'Please enter a 4-digit PIN for future lookup and editing.',
    regDupTitle: 'Duplicate Registration',
    regDupMsg: '[{name}] is already registered for this tournament.',
    regDoneTitle: 'Registration Complete',
    regDoneAdminMsg: '[{name}] has been approved and added to the Player DB.',
    regDoneGuestMsg: 'Registration submitted for [{name}].\nYou will be added to the Player DB once approved by an operator.',
    regLookupTitle: '🔍 Check & Edit Registration',
    regLookupAdminDesc: 'As an operator, enter only the name to check or edit.',
    regLookupGuestDesc: 'Enter the name and 4-digit PIN used when registering.',
    regLookupNameLabel: 'Name & Division',
    regLookupPinLabel: '4-Digit PIN',
    regLookupPinPlaceholder: '4 digits',
    regLookupBtn: 'Look Up Registration',
    regLookupEnterName: 'Please enter the name to look up.',
    regLookupEmptyTitle: 'Not Found',
    regLookupEmptyAdmin: 'No registration found under that name.',
    regLookupEmptyGuest: 'Name or 4-digit PIN does not match.',
    regDetailTitle: '📋 Registration Details',
    regCancelBtn: 'Cancel Entry',
    regEditRestrictedTitle: 'Edit Restricted',
    regEditRestrictedMsg: 'Approved entries cannot be edited directly. Please contact an operator.',
    regEnterNameDivMsg: 'Please enter name and division.',
    regDupNameTitle: 'Duplicate Name',
    regDupNameMsg: '[{name}] is already registered in this tournament.',
    regEditSavedMsg: 'Registration has been updated.',
    regCancelRestrictedTitle: 'Cancel Restricted',
    regCancelRestrictedMsg: 'Please contact an operator to cancel an approved registration.',
    regCancelConfirmMsg: 'Cancel registration for [{name}]?',
    regApprovedPublicTitle: '✅ Approved Participants ({count})',
    regNoApprovedYet: 'No approved participants yet.',
    regPendingListTitle: '⏳ Pending Approvals ({count})',
    regApproveAllBtn: '✅ Approve All',
    regNoPending: 'No pending registrations.',
    regDivisionPrefix: 'Event: {val} · ',
    regPhonePrefix: 'Phone: {val}',
    regMemoPrefix: 'Note: {val}',
    regApproveBtn: 'Approve',
    regRejectBtn: 'Reject',
    regApprovedDbTitle: '✅ Approved & Added to Player DB ({count})',
    regNoApproved: 'No approved participants.',
    regRejectedTitle: '❌ Rejected ({count})',
    regReapproveBtn: 'Re-approve',
    regApprovedDoneTitle: 'Approved & Added to DB',
    regApprovedDoneMsg: '[{name}] has been approved and registered in the Global Player DB.',
    regApproveAllTitle: 'Approve All Pending',
    regApproveAllMsg: 'Approve all {count} pending entries and add them to the Player DB?',
    regApproveAllDoneTitle: 'Batch Approval Complete',
    regApproveAllDoneMsg: '{count} participants have been approved and added to the Player DB.',
    regApproveAllConfirmBtn: 'Approve All',
    statusApprovedBadge: '✅ Approved (In DB)',
    statusRejectedBadge: '❌ Rejected',
    statusPendingBadge: '⏳ Pending',

    // Bracket Overview
    bracketOvTitle: '📊 All Brackets & Group Overview',
    bracketOvSummary: 'Prelims: {groups} Groups · {players} Players Assigned',
    bracketOvLeagueTitle: '🔄 Preliminary Group Rosters',
    bracketOvNoLeague: 'No preliminary groups assigned yet.',
    bracketOvGroupFallback: 'Group {num}',
    bracketOvCountUnit: '({count})',
    bracketOvNoPlayers: 'No players assigned.',
    bracketOvMatchProgress: 'Progress: {done} / {total} matches completed',
    bracketOvTourneyTitle: '🏆 Knockout Tournament Overview',
    bracketOvTourneyActive: 'Round of {size} In Progress ({count} players)',
    bracketOvTourneyWaiting: 'Knockout bracket has not been created yet.',
    bracketOvGoPlayBtn: '🏓 Go to Live Play (Scores & Brackets)',

    // Player DB · Tournament · League Remaining UI
    manualCreator: 'Created by: Buyeo Goodtrae TT Club (Cheongmasanseong), Buyeo-gun, South Korea',
    deletePlayerConfirm: 'Delete [{club}] {name} from the Player DB?',
    clipboardCopyErr: 'Failed to copy to clipboard: {msg}',
    detailBadge: 'Rating {val}',
    detailPreviewSuffix: ' (Rating {val})',
    ratingHighHint: '◀ High (.0 Top)',
    ratingMidHint: '.5 Avg',
    ratingLowHint: 'Low (.9 Bottom) ▶',
    clearRatingBtn: 'Clear',
    personUnit: '{count}',
    deleteDivConfirm: 'Delete division [{name}]?',
    playerFallbackName: 'Player {num}',
    overrideWinnerWarnTitle: 'Override Winner Warning',
    overrideWinnerWarnMsg: 'Next rounds are already in progress.\nChanging the winner will reset affected downstream matches. Continue?',
    captureNotReady: 'The view to save is not ready yet.',
    unknownError: 'Unknown error',
    tourneyResultCopied: 'Final results copied to clipboard.',
    shareErrMsg: 'Error sharing results.',
    scorerTag: '(Scorer)',
    spectatorTag: '(View)',
    shareResultBtn: '📤 Share',
    saveImageBtn: '⬇️ Save Image / PDF',
    printResultBtn: '🖨️ Print',
    printPrepErr: 'Failed to prepare print view: {msg}',
    saveScorecardBtn: 'Save Scorecard',
    matchOrderSuffix: '- Match {num}',
    minOneGroupErr: 'At least one group is required.',
    deleteGroupConfirm: "Delete '{name}'?",
    leagueResultCopied: 'Results copied to clipboard.',
    remarksCol: 'Note',
    rankUnit: '#{rank}',
    summaryStatLine: '{win}W {lose}L ({pts} pts)',
    tiedGroupHeader: 'Tied #{rank} Group',
    priorityLabel: 'Priority:',
    confirmApplyBtn: 'Apply & Close',
    matchNumTitle: 'Match {num}',
    groupRosterTitle: '📌 [{groupName}] Roster Setup',

    // Auto Group Wizard
    wizErrMinPlayers: 'Select at least 3 players for auto grouping.',
    wizErrMinGroups: 'Enter at least 1 group.',
    wizErrGroupSizeRange: 'Players per group must be between 3 and 20.',
    wizErrMinPerGroup: 'Each group needs at least 3 players (max {maxGroups} groups).',
    wizErrNewGroupTooSmall: 'Adding a group creates a group under 3 players. Choose [Add to existing] or adjust size.',
    wizErrMaxPerGroup: 'Max 20 players per group recommended (min {minGroups} groups needed).',
    wizPlanBreakdownItem: '{size} players × {count}',
    wizPlanSummary: 'Create {count} groups ({breakdown})',
    wizBannerTitle: '🪄 Auto Group Wizard (Club Split · Skill Balance)',
    wizBannerDesc: 'Batch-select players and auto-assign balanced random groups by rating & club',
    wizOpenBtn: 'Open →',
    wizTitle: '🪄 Auto Group Wizard',
    wizSubtitle: 'Detail Rating Priority · Snake Skill Balance · Club Separation',
    wizStep1: '1. Select ({count})',
    wizStep2: '2. Split · Options',
    wizStep3: '3. Preview · Apply',
    wizApprovedBtn: '✅ Approved ({count})',
    wizUnassignedBtn: '📋 Unassigned ({count})',
    wizAllDbBtn: '👥 All DB ({count})',
    wizClearAllBtn: '✕ Clear All',
    wizSearchPlaceholder: 'Search name, division, club...',
    wizToggleViewBtn: 'Toggle Shown',
    wizLockedHint: '🔒 {count} players in locked (started) groups are excluded to prevent duplicates.',
    wizNoCandidates: 'No players to display.',
    wizCountCheckTitle: 'Check Player Count',
    wizNextStep2Btn: 'Next: Split Settings ({count}) →',
    wizSelectedSummary: 'Selected Players: {count}',
    wizReselectBtn: 'Reselect Players',
    wizSplitSecTitle: '1. Split Mode',
    wizBySizeLabel: 'By Players/Group (e.g., 4)',
    wizByCountLabel: 'By Group Count (e.g., 8)',
    wizPerGroupInputLabel: 'Players per Group (3~20)',
    wizPerGroupPreset: '{size}/grp',
    wizRemainderTitle: 'Remainder Handling ({total} ÷ {size})',
    wizRemainderExpand: 'Add to Groups (+1 player)',
    wizRemainderNewGroup: 'Add Extra Group (+1 group)',
    wizGroupCountInputLabel: 'Number of Groups (max {max})',
    wizGroupCountPreset: '{count} grps',
    wizOptionsSecTitle: '2. Skill Balance & Club Split Options',
    wizBalanceTitle: '⚖️ Skill Balance (Snake + Random within Tier)',
    wizBalanceDesc: 'ON balances skill via snake seeding; OFF assigns purely randomly',
    wizDetailTitle: '🔒 Use Detail Rating First (Lower = Stronger)',
    wizDetailDesc: 'Uses detail rating (e.g., 7.2 > 7.7) first; falls back to name division (\'+\'=.0 top, normal=.5)',
    wizClubTitle: '🏢 Separate Same Club (Excludes Default Club)',
    wizClubDesc: 'Automatically minimizes teammates from the same club in the same group',
    wizFemaleTitle: '👩 Distribute Female Players Evenly',
    wizFemaleDesc: 'Spreads female players evenly across all groups without clustering',
    wizFemaleBadge: '{count}F',
    wizNamingSecTitle: '3. Group Naming & Apply Mode',
    wizNamingNum: 'Numbers (Group 1, 2...)',
    wizNamingAlpha: 'Letters (Group A, B...)',
    wizApplyReplace: 'Replace Unlocked Groups',
    wizApplyAppend: 'Append After Existing',
    wizPrevBtn: '← Back',
    wizPreviewBtn: '🎲 Generate Preview →',
    wizConfigCheckTitle: 'Check Settings',
    wizPreviewSummary: '{groups} Groups · {players} Players Assigned',
    wizNoConflicts: '✓ No same-club conflicts in any group',
    wizHasConflicts: '⚠️ {count} unavoidable same-club pairs (tap players to swap)',
    wizRedrawBtn: '🎲 Redraw',
    wizSwapSelectedHint: '🔄 [{group}] {player} selected — tap a player in another group to swap (tap again to cancel).',
    wizSwapDefaultHint: '※ Tap a player, then tap another player in a different group to swap slots.',
    wizAvgRating: 'Avg {avg}',
    wizConflictBadge: '⚠️ Club: {list}',
    wizClubOkBadge: '✓ Clubs Split',
    wizBackToConfigBtn: '← Edit Options',
    wizConfirmApplyBtn: '✅ Confirm & Apply Groups',
    wizDoneTitle: 'Auto Grouping Complete',
    wizDoneMsg: '{groups} groups ({players} players) have been created.\nOpen each group and tap [Generate Schedule & Start] to begin.',
    // --- Player Quick PIN Auth · DB Designated Scorer · Own Match Scoring ---
    playerScorerAllBanner: '✍️ Designated Scorer ({name}) — Can score all matches',
    playerScorerOwnBanner: '🎯 Player Self-Score ({name}) — Own matches only',
    playerQuickLoginBtn: '🎯 Player Login (Self-Score)',
    playerLoginTab: '🎯 Player Login (PIN)',
    staffLoginTab: '🛡️ Staff Login',
    playerLoginDesc: 'Log in with your registered name and 4-digit PIN (or last 4 digits of your phone) to score your own matches.',
    playerLoginNameLabel: 'Player Name (e.g., Hong)',
    playerLoginPinLabel: '4-Digit PIN (or Phone Last 4)',
    playerLoginPinPlaceholder: '4 digits',
    playerLoginSubmitBtn: 'Player Login',
    playerLoginEnterBoth: 'Please enter both name and a 4-digit PIN.',
    playerLoginPendingMsg: '[{name}] is still pending operator approval.',
    playerLoginDisabledMsg: 'Player self-scoring is currently disabled for this tournament.',
    playerLoginNotFoundMsg: 'Name or 4-digit PIN does not match.\nCheck your registration PIN or phone last 4 digits.',
    playerLoginSuccessTitle: 'Verified',
    playerLoginSuccessAll: '[{name}] verified as Designated Scorer (all matches).',
    playerLoginSuccessOwn: 'Verified as [{name}].\nYou can enter scores for your own matches only.',
    playerLogoutConfirm: 'Log out from [{name}] scorer session?',
    playModePlayerOwnPill: '🎯 [{name}] Self-Score Mode: Own matches only',
    playModePlayerAllPill: '✍️ [{name}] Designated Scorer Mode: All matches',
    myMatchBadge: '🎯 My Match',
    onlyMyMatchesBtn: '🎯 My Matches',
    lastScoredByLabel: 'Last updated by: {name}',
    ownScorerDownstreamBlocked: 'Cannot change winner because next round has already started. Please contact an operator.',
    firestorePermErr: 'Score update blocked by Firestore Security Rules. Please check your Firebase Rules.',
    playerPhoneLabel: 'Phone Number (Optional · Last 4 digits can be used as PIN)',
    playerPhonePlaceholder: 'e.g., 010-1234-5678',
    playerScorerSecTitle: '✍️ Scorer Role & Quick PIN Settings (Admin Only)',
    playerScorerToggleLabel: 'Grant Designated Scorer Role',
    playerScorerScopeAll: 'All Matches',
    playerScorerScopeOwn: 'Own Matches Only',
    playerScorerPinLabel: '4-Digit Quick PIN (Defaults to phone last 4)',
    playerScorerPinPlaceholder: '4 digits',
    usePhoneLast4Btn: '📱 Use Phone Last 4',
    phoneLast4MissingMsg: 'Enter at least 4 digits in phone number first.',
    scorerPinRequiredMsg: 'Enter a 4-digit PIN or phone number to grant Scorer role.',
    scorerBadgeAll: '✍️ Scorer(All)',
    scorerBadgeOwn: '🎯 Scorer(Own)',
    formAllowSelfScoreTitle: '🎯 Allow Player Self-Scoring (Quick PIN)',
    formAllowSelfScoreDesc: 'ON: Approved players can score their own matches using Name + 4-digit PIN',
    overviewSelfScoreOn: '🎯 Self-Scoring ON',
    overviewSelfScoreOff: '🔒 Staff Scoring Only',
    overviewTableBoardOn: '🏓 Table Board ON',
    formEnableTableBoardTitle: '🏓 Enable Table Board (Court Manager)',
    formEnableTableBoardDesc: 'ON: Enables interactive venue table map, auto-queue calling, and scoreboard view.',
    regPinLabelEnhanced: '4-Digit PIN (For Lookup/Edit & Own Match Scoring) *',
    regPinAutoHint: '※ Enter your phone number and tap [Use Phone Last 4] for quick setup.',
    leagueSelfScoreToggleTitle: '🎯 All Players Own-Match Scorer Permission (League)',
    tourneySelfScoreToggleTitle: '🎯 All Players Own-Match Scorer Permission (Tournament)',
    selfScoreToggleSubOn: 'ON: Players can log in with phone last 4 digits (or PIN) to score their own matches only',
    selfScoreToggleSubOff: 'OFF: Operators & designated scorers only (general player scoring locked)',
    leagueSelfScorePausedBanner: '🔒 Player self-scoring is currently turned OFF for League by the operator.',
    tourneySelfScorePausedBanner: '🔒 Player self-scoring is currently turned OFF for Tournament by the operator.',
    tourneySummaryBtn: '🏆 Division Ranks',
    tourneySummaryTitle: '🏆 Tournament Division Standings',
    tourneyResultsPageTitle: '🏆 Final Tournament Results',
    tourneyResultsPageSub: '1st, 2nd, and Joint 3rd Place Standings by Division',
    rank1Label: '1st (Champion)',
    rank2Label: '2nd (Runner-up)',
    rank3Label: '3rd (Joint)',
    divStatusCompleted: '✅ Completed',
    divStatusInProgress: '⏳ In Progress',
    divStatusWaiting: 'Not Started',
    noTourneyDivisions: 'No tournament divisions registered.',
    finalScoreLabel: 'Final {score}',
    allResultsShareTitle: '🏆 [{name}] Final Tournament Results',
    allResultsCopied: 'Final tournament results copied to clipboard.',
    closedBadge: '🔒 Closed',
    ongoingBadge: '🟢 Ongoing',
    closedTag: '(Closed)',
    tourneyClosedBanner: '🔒 Tournament Closed — All records are locked and cannot be modified.',
    tourneyClosedNotice: 'This tournament is closed and cannot be modified.',
    tourneyClosedRegNotice: '🔒 Tournament is closed. Registration and editing are locked.',
    closeTourneySectionTitle: '🔒 Finalize & Lock Tournament (Operators)',
    closeTourneyDesc: 'Closing the tournament locks all info, registrations, league scores, and knockout brackets so final records are permanently preserved.',
    closeTourneyBtn: '🔒 Close & Lock Tournament',
    closeTourneyConfirmTitle: 'Close & Lock Tournament',
    closeTourneyConfirmMsg: 'Close and lock [{name}]?\nOnce closed, no scores, brackets, registrations, or tournament details can be edited.',
    closeTourneyDoneTitle: 'Tournament Closed',
    closeTourneyDoneMsg: '[{name}] has been closed and locked as read-only.',
    closeTourneyMeta: 'Closed at: {date} · By: {by}',
    closeTourneyErr: 'Failed to close tournament: {msg}',
    reopenTourneyBtn: '🔓 Unlock Tournament (Super Admin Only)',
    reopenTourneyConfirmTitle: 'Unlock Closed Tournament',
    reopenTourneyConfirmMsg: 'Unlock [{name}] and allow editing again?',
    reopenTourneyDoneTitle: 'Tournament Unlocked',
    reopenTourneyDoneMsg: '[{name}] is now open for editing again.',
    goToResultsBtn: '🏆 View Results',
    // --- 5-Minute Auto Score Lock & Hybrid Operator Lock/Unlock ---
    autoLockOptionLabel: '⏱️ Auto-Lock: {val}',
    autoLockMinutesVal: '{mins}m',
    autoLockSecondsVal: '{secs}s',
    autoLockOffVal: 'OFF',
    formAutoLockTitle: '⏱️ Auto-Lock Timer After Player Score Entry (Hybrid)',
    formAutoLockDesc: 'Automatically locks player score edits after the set time. Operators can manually lock or unlock any match anytime.',
    matchLockBadgeManual: '🔒 Locked',
    matchLockBadgeAuto: '🔒 Auto-Locked',
    matchLockBadgeUnlocked: '🔓 Unlocked',
    matchLockCountdownMin: '⏳ Locks in {mins}m',
    matchLockCountdownSec: '⏳ Locks in {secs}s',
    matchLockBtn: '🔒 Lock',
    matchUnlockBtn: '🔓 Unlock',
    batchLockCompletedBtn: '🔒 Lock Completed ({count})',
    batchUnlockGroupBtn: '🔓 Unlock All ({count})',
    batchLockDoneMsg: 'Locked {count} completed matches.',
    batchUnlockDoneMsg: 'Unlocked {count} locked matches.',
    matchScoreLockedTitle: 'Score Locked',
    matchScoreLockedAlert: 'This match is locked because the {mins}-minute edit window expired or an operator confirmed it.\nPlease ask an operator to unlock it if a correction is needed.',
    matchScoreLockedManualAlert: 'This match was locked by an operator.\nPlease ask an operator to unlock it if a correction is needed.',
    tourneyModalLockStatusManual: '🔒 Manually locked by operator (Player edit blocked)',
    tourneyModalLockStatusAuto: '🔒 Auto-locked after {mins}m (Player edit blocked)',
    tourneyModalLockStatusUnlocked: '🔓 Unlocked by operator (Re-locks {mins}m after next player edit)',
    tourneyModalLockStatusCountdown: '⏳ Player editable (Auto-locks in {time})',
    tourneyModalManualLockBtn: '🔒 Confirm & Lock Now',
    tourneyModalManualUnlockBtn: '🔓 Unlock for Player Edit',
    tourneyMatchLockedDone: 'Match locked for players (operators can still edit anytime).',
    tourneyMatchUnlockedDone: 'Match unlocked. Players can edit this match again.',
    // --- v10-1 Team Events · Multi-Division · Optimization ---
    navOperation: 'Setup·Match',
    createEnhancedTourneyBtn: '+ Team / Open Event',
    teamDivisionBtn: '🤝 Team & Multi-Division Play',
    enhancedTourneyBadge: '🏆 Open · Multi-Div',
    quickIndBadge: '⚡ Quick Singles',
    quickTeamBadge: '🤝 Quick Team',
    refreshListBtn: '🔄 Refresh List',
    refreshBoardBtn: '🔄 Refresh',
    liveSyncOn: '● Live ON',
    liveSyncOff: '○ Live OFF',
    savingInProgress: 'Saving...',
    savedToastMsg: '✓ Saved',
    offlineRetryMsg: '⚠️ Network slow — please retry',
    regModeEnhancedTab: '🤝 Team / Division Reg (v10-1)',
    regModeLegacyTab: '📋 Classic Quick Reg & Lookup',
    // --- Registration & Lookup/Edit Closing ---
    regClosedBadge: '🔒 Reg Closed',
    regEditClosedBadge: '🔒 Edit Closed',
    regDeadlineLabel: 'Auto-Close Registration At',
    regEditDeadlineLabel: 'Auto-Close Lookup/Edit At',
    regClosedNoticeTitle: 'Registration Closed',
    regClosedNoticeMsg: 'New registrations are currently closed.',
    regEditClosedNoticeTitle: 'Lookup / Edit Closed',
    regEditClosedNoticeMsg: 'Registration lookup, editing, and cancellation are closed. Please contact an operator for changes.',
    regControlSavedMsg: 'Closing settings saved.',
    regControlSaveErr: 'Failed to save closing settings: {msg}',
    regDeadlineInvalidMsg: 'Please check the date format (e.g., 2026-12-25 or 2026-12-25 18:00).',
    // --- v12 Security, Integer Grade, Homonyms, External Browser, Grade Correction, Winner Poster ---
    gradeRequiredErr: 'Please enter both player name and division (Pro or integer 1–15).',
    gradeDecimalErr: 'Decimal divisions (e.g., 7.2) are not allowed. Use Pro or integer 1–15 with optional +/-.',
    inAppBannerTitle: 'Opened inside {app} in-app browser',
    inAppBannerDesc: 'Open in Chrome or Safari for smooth PDF export, scoreboard popup, and printing.',
    inAppOpenExternalBtn: '🌐 Open in Browser',
    inAppIosGuideTitle: 'How to Open in Safari',
    inAppIosGuideMsg: 'Tap the Share / Menu icon at the bottom or top right and select [Open in Safari].',
    guideLinkLabel: '📎 Official Brochure / Document Link (Google Drive, etc.)',
    guideLinkPlaceholder: 'e.g., https://drive.google.com/file/d/.../view',
    guideLinkHelpBtn: '❓ Google Drive Guide',
    guideLinkOpenBtn: '📄 Open Official Document',
    gradeCorrectionTab: 'Fix Division',
    nextRoundStartedBlockMsg: 'Cannot modify this match because the next round has already started.',
    tieBreakerReasonBtn: 'Tie-break ?',
    bracketOvShareBtn: '📤 Share Draws',
    bracketOvShareTitle: '📊 [{name}] Tournament Draws Overview',
    bracketOvCopied: 'Tournament draws overview copied to clipboard.',
    bracketOvSaveImgBtn: '🖼️ Save Image'
  }
};

export const TranslationContext = createContext();
export const AuthContext = createContext();
export const TournamentContext = createContext();

// ==========================================
// 3. 전체 UI 스타일시트
// ==========================================

export const styles = StyleSheet.create({
  // --- 전역 레이아웃 & 캔버스 ---
  safeArea: { flex: 1, backgroundColor: '#F1F5F9' },
  container: { flex: 1, backgroundColor: '#F1F5F9' },
  screenContainer: {
    flex: 1,
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
    backgroundColor: '#F1F5F9'
  },
  pageContentWrap: {
    width: '100%',
    maxWidth: 1040,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 52
  },

  // --- 상단 헤더 & 네비게이션 ---
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF'
  },
  topAuthHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    paddingHorizontal: 16,
    paddingVertical: 11,
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2
  },
  // 대회 상세 상단 4대 메뉴 바 (세그먼트 스타일)
  topNavBar: {
    flexDirection: 'row',
    backgroundColor: '#EEF2F7',
    marginHorizontal: 12,
    marginVertical: 8,
    padding: 4,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 4
  },
  topNavTab: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 9,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center'
  },
  topNavTabActive: {
    backgroundColor: '#0F172A',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 5,
    elevation: 2
  },
  topNavTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    textAlign: 'center'
  },
  topNavTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700'
  },
  headerActionGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%'
  },
  headerActionBtn: {
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0'
  },
  adminInfoBadge: {
    paddingVertical: 5,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '100%',
    flexShrink: 1
  },
  dashboardLockSummaryPill: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    marginBottom: 20
  },
  dashboardLockSummaryText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1D4ED8',
    textAlign: 'center'
  },
  backBtn: { fontSize: 14, color: '#2563EB', fontWeight: '600' },
  headerTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', letterSpacing: -0.2 },
  homeContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center'
  },
  langSwitchBtnInline: {
    backgroundColor: '#F8FAFC',
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#E2E8F0'
  },
  langSwitchText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  mainLogo: { fontSize: 48, marginBottom: 8 },
  mainTitle: { fontSize: 22, fontWeight: '800', marginBottom: 24, color: '#0F172A', letterSpacing: -0.3 },

  // --- 허브 / 메뉴 카드 버튼 ---
  menuBtn: {
    width: '100%',
    backgroundColor: '#2563EB',
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderRadius: 14,
    marginBottom: 12,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2
  },
  menuBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  hubCardBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 15,
    paddingHorizontal: 16,
    borderRadius: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2
  },
  hubCardIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14
  },
  manualMenuBtn: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginTop: 4
  },
  manualMenuBtnText: { color: '#475569', fontSize: 14, fontWeight: '600', textAlign: 'center' },

  // --- 사용 설명서 ---
  manualContent: {
    padding: 18,
    paddingBottom: 56,
    width: '100%',
    maxWidth: 840,
    alignSelf: 'center'
  },
  manualSection: { marginBottom: 22 },
  manualSectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 10,
    paddingBottom: 6,
    borderBottomWidth: 1.5,
    borderColor: '#CBD5E1'
  },
  manualBox: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 6,
    elevation: 1
  },
  manualText: { fontSize: 14, color: '#334155', lineHeight: 23, marginBottom: 9 },
  boldText: { fontWeight: '700', color: '#0F172A' },

  // --- 공용 카드 & 섹션 ---
  cardBox: {
    backgroundColor: '#FFFFFF',
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2
  },
  infoSectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 20,
    marginBottom: 14,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2
  },
  infoSectionHeader: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderColor: '#F1F5F9'
  },
  infoFieldRow: {
    flexDirection: 'row',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderColor: '#F1F5F9',
    alignItems: 'flex-start'
  },
  infoFieldLabel: {
    width: 96,
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
    paddingRight: 10
  },
  infoFieldValue: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    lineHeight: 21
  },

  // --- 모던 입력창 ---
  fieldLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6, marginLeft: 2 },
  inputRowBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0'
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    marginRight: 8,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14.5,
    color: '#0F172A',
    minHeight: 44
  },
  textAreaInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
    color: '#0F172A',
    minHeight: 78,
    textAlignVertical: 'top',
    marginBottom: 12
  },

  // --- 전체 대진표 현황(조별 요약 표) ---
  groupTableContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    marginBottom: 16,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2
  },
  groupTableRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderColor: '#F1F5F9',
    alignItems: 'stretch'
  },
  groupTableCellGroup: {
    width: 82,
    backgroundColor: '#EFF6FF',
    paddingVertical: 14,
    paddingHorizontal: 8,
    justifyContent: 'center',
    alignItems: 'center',
    borderRightWidth: 1,
    borderColor: '#E2E8F0'
  },
  groupTableCellPlayers: {
    flex: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
    justifyContent: 'center',
    backgroundColor: '#FFFFFF'
  },

  // --- 상태 배지 ---
  statusBadgePending: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999
  },
  statusBadgeApproved: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999
  },
  statusBadgeRejected: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999
  },
  statusBadgeClosed: {
    backgroundColor: '#1E293B',
    borderColor: '#0F172A',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999
  },
  closedBannerBar: {
    backgroundColor: '#1E293B',
    paddingVertical: 7,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center'
  },
  podiumRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    marginBottom: 8
  },

  // --- 버튼 · 태그 · 라디오 ---
  addBtn: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 10,
    minHeight: 44
  },
  addBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  tagWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  tag: {
    backgroundColor: '#EFF6FF',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    marginRight: 7,
    marginBottom: 7,
    borderWidth: 1,
    borderColor: '#BFDBFE'
  },
  inactiveTag: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    marginRight: 7,
    marginBottom: 7,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed'
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 10,
    color: '#0F172A',
    letterSpacing: -0.2
  },
  infoText: { fontSize: 13, color: '#64748B', marginBottom: 12, lineHeight: 19 },
  radioGroup: { flexDirection: 'row', marginBottom: 14, gap: 8 },
  radioBtn: {
    flex: 1,
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#F8FAFC'
  },
  radioBtnActive: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  radioText: { fontSize: 13, color: '#64748B', fontWeight: '600' },
  radioTextActive: { color: '#1D4ED8', fontWeight: '700' },
  seedRow: { marginBottom: 14, paddingBottom: 10, borderBottomWidth: 1, borderColor: '#F1F5F9' },
  seedLabel: { fontSize: 13, marginBottom: 8, color: '#334155', fontWeight: '700' },
  smallTag: {
    backgroundColor: '#F8FAFC',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    marginRight: 7,
    borderWidth: 1,
    borderColor: '#E2E8F0'
  },
  genBtn: {
    backgroundColor: '#2563EB',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 2
  },
  genBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },

  // --- 모달 ---
  modalBg: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16
  },
  modalBox: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: '#FFFFFF',
    padding: 22,
    borderRadius: 20,
    alignItems: 'stretch',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.18,
    shadowRadius: 24,
    elevation: 8
  },
  winnerBtn: {
    backgroundColor: '#2563EB',
    paddingVertical: 15,
    paddingHorizontal: 12,
    borderRadius: 12,
    width: '46%',
    alignItems: 'center'
  },
  winnerBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },

  // --- 토너먼트 대진표 ---
  bracketBoard: {
    backgroundColor: '#FFFFFF',
    minHeight: 620,
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignSelf: 'flex-start',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2
  },
  roundColumn: { width: 152, marginRight: 36, alignItems: 'center' },
  roundTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1D4ED8',
    marginBottom: 18,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#DBEAFE',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999
  },
  matchesColumn: { flex: 1, justifyContent: 'space-around', width: '100%' },
  matchWrapper: { flexDirection: 'row', alignItems: 'center', marginVertical: 10 },
  treeMatchCard: {
    backgroundColor: '#FFFFFF',
    width: 144,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2
  },
  playerSlot: {
    flexDirection: 'row',
    paddingVertical: 8,
    paddingHorizontal: 9,
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF'
  },
  winnerSlot: { backgroundColor: '#059669' },
  treeDivider: { height: 1, backgroundColor: '#E2E8F0', width: '100%' },
  treePlayerText: { flex: 1, fontSize: 13, color: '#0F172A', fontWeight: '500', textAlign: 'center' },
  treeScoreBadge: {
    minWidth: 20,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6
  },
  treeScoreBadgeWinner: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)'
  },
  treeScoreText: { fontSize: 11, fontWeight: '800', color: '#475569' },
  treeScoreTextWinner: { color: '#FFFFFF' },
  connectorLine: { height: 2, width: 36, backgroundColor: '#CBD5E1', position: 'absolute', right: -36 },

  // --- 리그전 현황판 & 순위표 & 경기 카드 ---
  leagueSection: {
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    margin: 14,
    maxWidth: 960,
    width: 'auto',
    alignSelf: 'stretch'
  },
  captureTitle: {
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 16,
    color: '#0F172A'
  },
  gridContainer: { width: '100%' },
  row: { flexDirection: 'row' },
  cell: {
    width: 66,
    height: 42,
    borderWidth: 0.5,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
    backgroundColor: '#FFFFFF'
  },
  headerCell: { backgroundColor: '#F8FAFC' },
  headerText: { fontSize: 11, fontWeight: '700', color: '#334155', textAlign: 'center' },
  labelCell: { backgroundColor: '#F8FAFC', paddingHorizontal: 4 },
  labelText: { fontSize: 11, fontWeight: '700', color: '#0F172A', textAlign: 'center' },
  gridScore: { fontSize: 14, fontWeight: '700', color: '#2563EB' },
  rankSection: { padding: 16 },
  rankRow: {
    flexDirection: 'row',
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderColor: '#F1F5F9',
    alignItems: 'center',
    borderRadius: 8
  },
  leagueMatchCard: {
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 5,
    elevation: 1
  },
  matchInfo: { fontSize: 12, color: '#64748B', fontWeight: '600', marginBottom: 8 },
  leagueMatchPlayer: { flex: 1, textAlign: 'center', fontWeight: '700', fontSize: 15, color: '#0F172A' },
  scoreControl: { flexDirection: 'row', alignItems: 'center' },
  scoreBtn: {
    width: 32,
    height: 32,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1'
  },
  scoreBtnText: { fontSize: 17, fontWeight: '700', color: '#334155' },
  scoreInput: {
    width: 40,
    height: 36,
    textAlign: 'center',
    fontSize: 18,
    color: '#0F172A',
    fontWeight: '800',
    padding: 0,
    marginHorizontal: 5,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 9,
    backgroundColor: '#F8FAFC'
  },
  actionBtn: { justifyContent: 'center', alignItems: 'center' },

  // --- 동호회 탭 & 선수 DB 카드 ---
  clubTabChip: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0'
  },
  clubTabChipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  clubTab: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    marginRight: 8,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignSelf: 'center'
  },
  clubTabActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  clubTabText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  clubTabTextActive: { color: '#FFFFFF', fontWeight: '700' },
  addingToClubHint: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
    marginBottom: 10,
    paddingHorizontal: 2
  },
  playerDbCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0'
  },
  teamBadge: {
    backgroundColor: '#F3E8FF',
    paddingVertical: 2,
    paddingHorizontal: 7,
    borderRadius: 6,
    marginRight: 4
  },
  ratingSecretBadge: {
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    paddingVertical: 2,
    paddingHorizontal: 7,
    borderRadius: 6,
    marginRight: 4
  },
  exportListItem: { paddingVertical: 14, borderBottomWidth: 1, borderColor: '#F1F5F9' },
  exportListText: { fontSize: 15, color: '#0F172A', fontWeight: '600' },
  sortBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    marginLeft: 4
  },
  sortBtnText: { fontSize: 11, color: '#475569', fontWeight: '600' },

  // --- 조/부서 탭 & 컨트롤 스트립 ---
  sessionTabContainer: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderColor: '#E2E8F0'
  },
  sessionTab: {
    paddingVertical: 7,
    paddingHorizontal: 15,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0'
  },
  sessionTabActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  sessionTabText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  sessionTabTextActive: { color: '#FFFFFF', fontWeight: '700' },
  sessionTabAdd: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderStyle: 'dashed',
    justifyContent: 'center'
  },
  sessionTabAddText: { color: '#2563EB', fontWeight: '700', fontSize: 12 },
  summaryBtn: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    marginLeft: 8,
    justifyContent: 'center'
  },
  summaryBtnText: { color: '#C2410C', fontWeight: '700', fontSize: 12 },
  operatorControlStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#FFFFFF',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderColor: '#E2E8F0'
  },
  saveGroupBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999
  },
  saveGroupBtnText: { color: '#1D4ED8', fontSize: 12, fontWeight: '700' },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0'
  },
  groupName: { width: 70, fontWeight: '700', color: '#2563EB', fontSize: 13 },
  groupPlayers: { flex: 1, fontSize: 12, color: '#475569', paddingRight: 10 },
  groupActionBtnWrap: { flexDirection: 'row' },
  groupLoadBtn: { backgroundColor: '#059669', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 7, marginRight: 6 },
  groupDelBtn: { backgroundColor: '#EF4444', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 7 },
  groupActionText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  actionBtn3: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center'
  },
  actionBtn3Text: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 }
});
