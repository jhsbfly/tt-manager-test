// firebaseConfig.js
// 체육관 통신 음영 대비 오프라인 지속성(persistentLocalCache) + 환경변수 검증 + 익명 인증 자동 연결

import { Platform } from 'react-native';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { getAuth, signInAnonymously } from 'firebase/auth';

export const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

// 필수 환경변수 누락 조기 감지 (빌드/배포 오타 시 원인 즉시 파악)
const REQUIRED_FIREBASE_KEYS = [
  ['apiKey', 'EXPO_PUBLIC_FIREBASE_API_KEY'],
  ['authDomain', 'EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN'],
  ['projectId', 'EXPO_PUBLIC_FIREBASE_PROJECT_ID'],
  ['appId', 'EXPO_PUBLIC_FIREBASE_APP_ID'],
];
const missingFirebaseEnvs = REQUIRED_FIREBASE_KEYS
  .filter(([k]) => !firebaseConfig[k] || String(firebaseConfig[k]).trim() === '')
  .map(([, envName]) => envName);

if (missingFirebaseEnvs.length > 0 && typeof console !== 'undefined') {
  console.error(
    `[TT-Manager] Firebase 환경변수가 누락되었습니다: ${missingFirebaseEnvs.join(', ')}. Vercel 환경변수 또는 .env 설정을 확인해 주세요.`
  );
}

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// 웹 환경에서 IndexedDB 오프라인 영구 캐시 활성화 (다중 탭 안전 지원)
let db;
try {
  if (Platform.OS === 'web') {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } else {
    db = getFirestore(app);
  }
} catch (_) {
  // 이미 초기화된 HMR/재로딩 환경에서는 기존 인스턴스 재사용
  db = getFirestore(app);
}

const auth = getAuth(app);

// 비로그인 참가자·관전자 보안 규칙 통과용 익명 인증 자동 확보 (운영자/스태프 이메일 로그인 유지)
let _anonSignInPromise = null;
export async function ensureAnonymousAuth() {
  if (auth.currentUser) return auth.currentUser;
  if (_anonSignInPromise) return _anonSignInPromise;
  _anonSignInPromise = signInAnonymously(auth)
    .then((cred) => cred.user)
    .catch((err) => {
      if (typeof console !== 'undefined') {
        if (err?.code === 'auth/operation-not-allowed' || err?.code === 'auth/admin-restricted-operation') {
          console.warn(
            '[TT-Manager] Firebase 콘솔 > Authentication > Sign-in method에서 [익명(Anonymous)] 공급자를 활성화해 주세요.'
          );
        } else {
          console.warn('[TT-Manager] 익명 인증 연결 지연:', err?.code || err?.message);
        }
      }
      return null;
    })
    .finally(() => {
      _anonSignInPromise = null;
    });
  return _anonSignInPromise;
}

export { app, db, auth, missingFirebaseEnvs };
