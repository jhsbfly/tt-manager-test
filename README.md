# tt-manager (탁구 대회 실시간 운영 관리 웹앱)

GitHub와 Vercel을 통해 로컬 빌드 없이 웹에서 바로 배포·운영하기 위한 구성입니다.

## 폴더 파일 구성
- `App.js` (붙임 `App_2.js` 파일명을 `App.js`로 변경)
- `appScreens.js` (붙임 `appScreens_2.js` 파일명을 `appScreens.js`로 변경)
- `appUtils.js` (붙임 `appUtils_2.js` 파일명을 `appUtils.js`로 변경)
- `tournamentInfoScreens.js` (붙임 `tournamentInfoScreens_2.js` 파일명을 `tournamentInfoScreens.js`로 변경)
- `index.js` : Expo 웹 진입점
- `package.json` : 웹 빌드 및 Firebase/이미지 캡처 의존성 정의
- `app.json` : Expo Web(Metro/SPA) 설정
- `vercel.json` : Vercel 빌드 명령(`npx expo export -p web`) 및 라우팅 설정
- `babel.config.js` : Expo Babel 프리셋
- `firebaseConfig.js` : Firebase Auth 및 Firestore 연결 설정
- `.npmrc` : Vercel `npm install` 시 React 19 peer dependency 충돌 방지
