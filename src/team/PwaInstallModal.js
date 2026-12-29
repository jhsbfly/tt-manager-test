// src/team/PwaInstallModal.js
// v14.4 iOS Safari 및 수동 홈 화면 추가 안내 모달

import React from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { detectInAppBrowser, openInExternalBrowser } from '../../appUtils';
import { isIOSDevice } from './pwaUtils';

export default function PwaInstallModal({ visible, onClose }) {
  if (!visible) return null;

  const isIOS = isIOSDevice();
  const inAppInfo = detectInAppBrowser();

  return (
    <Modal visible={true} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>📲 홈 화면에 앱 설치 안내</Text>
              <Text style={styles.subtitle}>
                별도 앱스토어 없이 바탕화면에 아이콘을 추가해 전체 화면 앱처럼 바로 실행할 수 있습니다.
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnTxt}>✕</Text>
            </TouchableOpacity>
          </View>

          {inAppInfo.isInApp && (
            <View style={styles.inAppWarnBox}>
              <Text style={styles.inAppWarnTitle}>
                ⚠️ 현재 {inAppInfo.appName || '인앱'} 내부 브라우저로 열려 있습니다
              </Text>
              <Text style={styles.inAppWarnDesc}>
                홈 화면 설치는 {isIOS ? 'Safari' : 'Chrome / 삼성 인터넷'} 외부 브라우저에서만 지원됩니다.
              </Text>
              {!isIOS && (
                <TouchableOpacity
                  style={styles.externalBtn}
                  onPress={() => openInExternalBrowser()}
                >
                  <Text style={styles.externalBtnTxt}>🌐 외부 브라우저로 열기</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {isIOS ? (
            <View style={styles.guideBox}>
              <Text style={styles.guideHeading}>🍎 아이폰 · 아이패드 (Safari) 설치 방법</Text>
              <View style={styles.stepRow}>
                <Text style={styles.stepNum}>1</Text>
                <Text style={styles.stepTxt}>
                  화면 하단(또는 주소창 옆)의 <Text style={styles.bold}>공유 버튼 (⬆️)</Text>을 누릅니다.
                </Text>
              </View>
              <View style={styles.stepRow}>
                <Text style={styles.stepNum}>2</Text>
                <Text style={styles.stepTxt}>
                  메뉴를 아래로 내려 <Text style={styles.bold}>[홈 화면에 추가]</Text>를 선택합니다.
                </Text>
              </View>
              <View style={styles.stepRow}>
                <Text style={styles.stepNum}>3</Text>
                <Text style={styles.stepTxt}>
                  우측 상단 <Text style={styles.bold}>[추가]</Text>를 누르면 바탕화면에{' '}
                  <Text style={styles.bold}>탁구대진표</Text> 앱 아이콘이 생성됩니다.
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.guideBox}>
              <Text style={styles.guideHeading}>🤖 안드로이드 (Chrome / 삼성 인터넷) 설치 방법</Text>
              <View style={styles.stepRow}>
                <Text style={styles.stepNum}>1</Text>
                <Text style={styles.stepTxt}>
                  브라우저 우측 상단(또는 하단)의 <Text style={styles.bold}>메뉴 (⋮ 또는 ≡)</Text>를 누릅니다.
                </Text>
              </View>
              <View style={styles.stepRow}>
                <Text style={styles.stepNum}>2</Text>
                <Text style={styles.stepTxt}>
                  <Text style={styles.bold}>[앱 설치]</Text> 또는 <Text style={styles.bold}>[홈 화면에 추가]</Text>를 선택합니다.
                </Text>
              </View>
              <View style={styles.stepRow}>
                <Text style={styles.stepNum}>3</Text>
                <Text style={styles.stepTxt}>
                  확인 창에서 <Text style={styles.bold}>[설치]</Text>를 누르면 바탕화면에 앱 아이콘이 추가됩니다.
                </Text>
              </View>
            </View>
          )}

          <TouchableOpacity style={styles.confirmBtn} onPress={onClose}>
            <Text style={styles.confirmBtnTxt}>확인</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22,
    shadowRadius: 20,
    elevation: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  title: { fontSize: 16.5, fontWeight: '800', color: '#0F172A' },
  subtitle: { fontSize: 12, color: '#64748B', marginTop: 4, lineHeight: 18 },
  closeBtn: { padding: 4 },
  closeBtnTxt: { fontSize: 18, fontWeight: '800', color: '#64748B' },
  inAppWarnBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  inAppWarnTitle: { fontSize: 12.5, fontWeight: '800', color: '#92400E' },
  inAppWarnDesc: { fontSize: 12, color: '#B45309', marginTop: 3, lineHeight: 17 },
  externalBtn: {
    marginTop: 8,
    backgroundColor: '#D97706',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  externalBtnTxt: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  guideBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
    gap: 10,
  },
  guideHeading: { fontSize: 13.5, fontWeight: '800', color: '#0F766E', marginBottom: 2 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  stepNum: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#0F766E',
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: 20,
    overflow: 'hidden',
  },
  stepTxt: { flex: 1, fontSize: 13, color: '#334155', lineHeight: 20 },
  bold: { fontWeight: '800', color: '#0F172A' },
  confirmBtn: {
    backgroundColor: '#0F172A',
    paddingVertical: 13,
    borderRadius: 11,
    alignItems: 'center',
  },
  confirmBtnTxt: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
