// src/team/pwaUtils.js
// v14.4 PWA(Progressive Web App) 홈 화면 앱 설치 제어 유틸리티
// - Android Chrome · PC Chrome/Edge: beforeinstallprompt 이벤트 가로채기 후 원클릭 설치 팝업 호출
// - iOS Safari (iPhone/iPad): 설치 안내 모달로 분기
// - 이미 홈 화면 앱(standalone) 모드로 실행 중이면 설치 버튼 자동 숨김

import { Platform } from 'react-native';

let deferredInstallPrompt = null;
let swRegistration = null;
let onPwaChange = () => {};
let pwaInitialized = false;

export function setPwaStateCallback(cb) {
  onPwaChange = typeof cb === 'function' ? cb : () => {};
}

export function isRunningStandalone() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  try {
    return Boolean(
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
        window.matchMedia?.('(display-mode: fullscreen)')?.matches ||
        window.navigator?.standalone === true
    );
  } catch (_) {
    return false;
  }
}

export function isIOSDevice() {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1)
  );
}

export function hasDeferredInstallPrompt() {
  return Boolean(deferredInstallPrompt);
}

export function canTriggerInstallUI() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  if (isRunningStandalone()) return false;
  return Boolean(deferredInstallPrompt) || isIOSDevice();
}

function ensureRuntimeManifestLinks() {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.head) return;
  try {
    if (!document.querySelector('link[rel="manifest"]')) {
      const manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      manifestLink.href = '/manifest.webmanifest';
      document.head.appendChild(manifestLink);
    }
    if (!document.querySelector('link[rel="apple-touch-icon"]')) {
      const appleIcon = document.createElement('link');
      appleIcon.rel = 'apple-touch-icon';
      appleIcon.setAttribute('sizes', '180x180');
      appleIcon.href = '/icons/apple-touch-icon.png';
      document.head.appendChild(appleIcon);
    }
    if (!document.querySelector('meta[name="theme-color"]')) {
      const themeMeta = document.createElement('meta');
      themeMeta.name = 'theme-color';
      themeMeta.content = '#0F172A';
      document.head.appendChild(themeMeta);
    }
  } catch (_) {}
}

export function initPWA({ onToast } = {}) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return () => {};
  }

  ensureRuntimeManifestLinks();

  if (!pwaInitialized) {
    pwaInitialized = true;

    // 1) 서비스 워커 등록 (PWA 설치 자격 필수 조건)
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          swRegistration = reg;
        })
        .catch(() => {
          swRegistration = null;
        });
    }

    // 2) 크롬/엣지/안드로이드 설치 프롬프트 이벤트 가로채기
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      onPwaChange();
    });

    // 3) 설치 완료 감지 시 버튼 숨김
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      if (typeof onToast === 'function') {
        onToast('📲 홈 화면에 앱이 설치되었습니다!', 'ok');
      }
      onPwaChange();
    });

    // 4) display-mode 변화 감지 (설치 직후 standalone 전환)
    try {
      const mq = window.matchMedia?.('(display-mode: standalone)');
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', () => onPwaChange());
      }
    } catch (_) {}
  }

  onPwaChange();

  return () => {
    onPwaChange = () => {};
  };
}

export async function triggerPwaInstall({ onToast, onOpenGuideModal } = {}) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;

  if (isRunningStandalone()) {
    if (typeof onToast === 'function') {
      onToast('이미 설치된 앱 모드로 실행 중입니다.', 'ok');
    }
    return;
  }

  if (deferredInstallPrompt) {
    try {
      await deferredInstallPrompt.prompt();
      const result = await deferredInstallPrompt.userChoice;
      if (result?.outcome === 'accepted') {
        if (typeof onToast === 'function') {
          onToast('📲 홈 화면에 앱을 설치하고 있습니다...', 'ok');
        }
      }
      deferredInstallPrompt = null;
      onPwaChange();
      return;
    } catch (_) {
      deferredInstallPrompt = null;
      onPwaChange();
    }
  }

  // iOS Safari 등 beforeinstallprompt 미지원 환경은 설치 안내 모달 표시
  if (typeof onOpenGuideModal === 'function') {
    onOpenGuideModal();
  }
}

export function getSwRegistration() {
  return swRegistration;
}
