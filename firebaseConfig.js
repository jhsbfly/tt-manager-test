import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

// Firebase Console > 프로젝트 설정 > 일반 > 내 앱(SDK 설정 및 구성)의 값으로 교체하세요.
const firebaseConfig = {
  apiKey: "AIzaSyBYNTUz87tHn6lKMfSy3Rvv2bhhO7LYmC8",
  authDomain: "tt-manager-buyeo.firebaseapp.com",
  projectId: "tt-manager-buyeo",
  storageBucket: "tt-manager-buyeo.firebasestorage.app",
  messagingSenderId: "794060776713",
  appId: "1:794060776713:web:73ec658eb6b0ba37f75fd8"
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

export const auth = getAuth(app);
export const db = getFirestore(app);