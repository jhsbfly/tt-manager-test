// src/team/printDriver.web.js
// 웹 빌드(npx expo export -p web) 전용 인쇄 드라이버 — expo-print 의존성 없이 동작
import { Alert } from 'react-native';

export const printHtmlDocument = async (html) => {
  if (typeof document === 'undefined') return;
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const frameDoc = iframe.contentWindow?.document;
  if (!frameDoc) {
    Alert.alert('인쇄 오류', '브라우저 인쇄 영역을 초기화하지 못했습니다.');
    return;
  }

  frameDoc.open();
  frameDoc.write(html);
  frameDoc.close();

  iframe.onload = () => {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => {
      if (document.body.contains(iframe)) document.body.removeChild(iframe);
    }, 1500);
  };
};
