// src/team/printDriver.native.js
// Android / iOS 네이티브 빌드 전용 인쇄 드라이버
import { Alert } from 'react-native';

export const printHtmlDocument = async (html) => {
  try {
    const Print = require('expo-print');
    await Print.printAsync({ html });
  } catch (err) {
    Alert.alert(
      '모바일 인쇄 안내',
      '모바일 앱에서 인쇄하려면 expo-print 패키지가 필요합니다. (npx expo install expo-print)'
    );
  }
};
