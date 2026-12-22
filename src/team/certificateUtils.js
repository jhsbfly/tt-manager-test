// src/team/certificateUtils.js
// v13.4 A4(210mm x 297mm) 수상자 상장 렌더링 · 인쇄 · 무의존성 다중페이지 PDF · 고해상도 PNG 저장/공유 엔진
// - 외부 npm 패키지 및 CDN 의존성 없음 (pdfDriver.web.js / winnerPosterUtils.js와 동일한 순수 Canvas + PDF 1.4 방식)

import { Platform } from 'react-native';
import {
  DEFAULT_CLUB_KEY,
  downloadImageOnWeb,
  normalizeName,
  stripGradeSuffix,
  splitPlayerNameAndGrade,
} from '../../appUtils';

export const A4_MM = { width: 210, height: 297 };
export const A4_PT = { width: 595.28, height: 841.89 };
export const A4_PX = { width: 1654, height: 2339 }; // A4 @ 200 DPI

export const DEFAULT_CERTIFICATE_CONFIG = {
  serialPrefix: `${new Date().getFullYear()}-`,
  serialStartNumber: 1,
  includeBorder: true, // true: 백지 인쇄·PDF·이미지용 금박 테두리 포함 / false: 기성 상장용지 내용만 인쇄
  offsetXmm: 0, // 기성 상장용지 좌우 미세 보정 (mm)
  offsetYmm: 0, // 기성 상장용지 상하 미세 보정 (mm)
  fontStyle: 'gungsuh', // 'gungsuh' | 'batang'
  showGradeInName: true, // 성명 뒤 부수 괄호 표기 (예: 정용준(8))
  splitTeamMembers: false, // 단체전 팀원별 개별 1장씩 자동 분할
  allowPlayerImageSave: true, // 참가 선수 본인 A4 이미지(PNG) 저장 권한 허용
  subjectPrefix: '귀하(팀)는',
  bodyTemplate:
    '{subject} {tournamentName}에서\n뛰어난 기량으로 위와 같은\n성적을 거두었기에 이 상장을 드립니다.',
  awardDate: '', // 'YYYY-MM-DD' (비어 있으면 오늘 날짜)
  issuerTitle: '탁구협회장',
  issuerSubtitle: 'Tabletennis Association',
  issuerName: '홍길동',
  watermarkDataUrl: '', // 중앙 배경 워터마크 이미지 (투명 PNG 권장)
  watermarkOpacity: 0.14,
  sealDataUrl: '', // 붉은 직인 PNG 이미지 (없으면 자동 사각 직인 생성)
  showSeal: true,
  autoSealText: '탁구협회장인',
};

let _webFontInjected = false;

/** 모바일·Mac 웹에서도 전통 명조/궁서 느낌을 유지하도록 웹폰트 지연 로드 (오프라인 시 즉시 폴백) */
export async function ensureCertificateWebFonts() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  try {
    if (!_webFontInjected && !document.getElementById('tt-cert-google-fonts')) {
      _webFontInjected = true;
      const link = document.createElement('link');
      link.id = 'tt-cert-google-fonts';
      link.rel = 'stylesheet';
      link.href =
        'https://fonts.googleapis.com/css2?family=Gowun+Batang:wght@400;700&family=Noto+Serif+KR:wght@600;700&display=swap';
      document.head.appendChild(link);
    }
    if (document.fonts && typeof document.fonts.load === 'function') {
      await Promise.race([
        Promise.all([
          document.fonts.load('700 48px "Gowun Batang"'),
          document.fonts.load('700 48px "Noto Serif KR"'),
        ]).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
    }
  } catch (_) {}
}

/** 투명 PNG 알파 채널을 유지하면서 Firestore 저장 한도 내로 리사이즈 (워터마크·직인 전용) */
export function compressTransparentPngOnWeb(sourceUri, maxDim = 480) {
  if (Platform.OS !== 'web' || !sourceUri || typeof document === 'undefined') {
    return Promise.resolve(sourceUri);
  }
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        let w = img.naturalWidth || img.width || 1;
        let h = img.naturalHeight || img.height || 1;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('이미지를 불러오지 못했습니다.'));
    img.src = sourceUri;
  });
}

function sanitizeFilename(raw, fallback = '상장_A4') {
  const clean = String(raw || fallback)
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || fallback;
}

export function formatRankDisplay(rank = '') {
  const clean = String(rank || '').trim();
  if (clean === '우승' || clean === '1위') return '우   승';
  if (clean === '준우승' || clean === '2위') return '준 우 승';
  if (clean === '3위') return '3    위';
  return clean;
}

export function formatSignerName(name = '') {
  const clean = String(name || '').trim().replace(/\s+/g, '');
  if (clean.length >= 2 && clean.length <= 4) {
    return clean.split('').join('  ');
  }
  return String(name || '').trim();
}

export function formatKoreanDate(dateStr) {
  const raw = String(dateStr || '').trim();
  if (raw) {
    const m = raw.match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
    if (m) return `${Number(m[1])}년 ${Number(m[2])}월 ${Number(m[3])}일`;
    return raw;
  }
  const d = new Date();
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
}

export function extractIsoDateString(rawDate = '') {
  const m = String(rawDate || '').match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
  if (m) {
    return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function cleanClubLabel(club) {
  const s = String(club || '').trim();
  if (!s || s === DEFAULT_CLUB_KEY || s === '무소속' || s === '미지정') return '';
  return s;
}

function formatGradeBadgeText(grade, plusMinus = '') {
  if (grade === null || grade === undefined || grade === '') return '';
  const num = Number(grade);
  const pm = plusMinus === '+' || plusMinus === '-' ? plusMinus : '';
  if (!Number.isNaN(num)) {
    return num === 0 ? `선${pm}` : `${num}${pm}`;
  }
  return `${String(grade).trim()}${pm}`;
}

/** 토너먼트 결과 원천 목록을 상장 발급 목록으로 정규화 */
export function buildAwardeeList(rawAwardees = [], config = DEFAULT_CERTIFICATE_CONFIG) {
  const result = [];
  let seq = Math.max(1, parseInt(config.serialStartNumber, 10) || 1);

  (rawAwardees || []).forEach((item, idx) => {
    if (!item) return;
    if (
      item.isTeam &&
      config.splitTeamMembers &&
      Array.isArray(item.members) &&
      item.members.length > 0
    ) {
      item.members.forEach((m, mIdx) => {
        const parsed = splitPlayerNameAndGrade(m.realName || m.name || '', m.grade);
        const pureName = (m.realName || parsed.realName || m.name || '').trim();
        const resolvedGrade =
          m.grade !== undefined && m.grade !== null && m.grade !== ''
            ? m.grade
            : parsed.grade ?? '';
        const resolvedPm = m.plusMinus || (m.gradePlus ? '+' : '') || parsed.plusMinus || '';
        result.push({
          id: `cert_${item.id || idx}_m${mIdx}`,
          selected: true,
          serialNo: seq++,
          divisionId: item.divisionId || '',
          eventName: item.eventName || '단체전',
          rank: item.rank || '우승',
          club: cleanClubLabel(m.club) || cleanClubLabel(item.club) || item.teamName || '',
          name: pureName,
          rawName: m.name || pureName,
          grade: resolvedGrade,
          plusMinus: resolvedPm,
          playerId: m.playerId || null,
          pin: m.pin || '',
          teamId: item.teamId || null,
          teamName: item.teamName || item.name || '',
          isTeam: true,
          isSplitMember: true,
          members: [m],
        });
      });
    } else {
      const parsed = item.isTeam
        ? { realName: item.teamName || item.name || '', grade: '', plusMinus: '' }
        : splitPlayerNameAndGrade(item.realName || item.name || '', item.grade);
      const displayName = item.isTeam
        ? (item.teamName || item.name || '').trim()
        : (item.realName || parsed.realName || item.name || '').trim();
      const resolvedGrade = item.isTeam
        ? ''
        : item.grade !== undefined && item.grade !== null && item.grade !== ''
        ? item.grade
        : parsed.grade ?? '';
      const resolvedPm = item.isTeam
        ? ''
        : item.plusMinus || (item.gradePlus ? '+' : '') || parsed.plusMinus || '';

      result.push({
        id: `cert_${item.id || idx}`,
        selected: true,
        serialNo: seq++,
        divisionId: item.divisionId || '',
        eventName: item.eventName || (item.isTeam ? '단체전' : '개인전'),
        rank: item.rank || '우승',
        club: cleanClubLabel(item.club),
        name: displayName,
        rawName: item.name || displayName,
        grade: resolvedGrade,
        plusMinus: resolvedPm,
        playerId: item.playerId || null,
        pin: item.pin || '',
        teamId: item.teamId || null,
        teamName: item.teamName || '',
        isTeam: Boolean(item.isTeam),
        isSplitMember: false,
        members: Array.isArray(item.members) ? item.members : [],
      });
    }
  });

  return result;
}

/** 참가 선수 본인 여부 판별 (개인전 본인 수상 + 단체전 입상팀 팀원 본인 모두 매칭) */
export function matchAwardeeToPlayer(awardee, playerIdentity) {
  if (!awardee || !playerIdentity) return false;
  const userPure = stripGradeSuffix(playerIdentity.realName || playerIdentity.name || '');
  const userNorm = normalizeName(playerIdentity.name || '');
  const userId = playerIdentity.playerId ? String(playerIdentity.playerId) : '';
  const userTeamId = playerIdentity.teamId ? String(playerIdentity.teamId) : '';

  const nameMatches = (candName, candReal = '') => {
    const p1 = stripGradeSuffix(candReal || candName || '');
    const n1 = normalizeName(candName || '');
    return (userPure && p1 && userPure === p1) || (userNorm && n1 && userNorm === n1);
  };

  if (!awardee.isTeam || awardee.isSplitMember) {
    if (userId && awardee.playerId && String(awardee.playerId) === userId) return true;
    return nameMatches(awardee.rawName || awardee.name, awardee.name);
  }

  // 단체전(팀 단위 상장): teamId 또는 소속 팀원 명단과 일치 시 본인 팀 상장으로 인정
  if (userTeamId && awardee.teamId && String(awardee.teamId) === userTeamId) return true;
  if (Array.isArray(awardee.members) && awardee.members.length > 0) {
    const memHit = awardee.members.some((m) => {
      if (userId && m?.playerId && String(m.playerId) === userId) return true;
      return nameMatches(m?.name, m?.realName);
    });
    if (memHit) return true;
  }
  return nameMatches(awardee.rawName || awardee.name, awardee.name);
}

export function resolveBodyLines(awardee, config, tournamentName = '') {
  const subject = String(config.subjectPrefix || '').trim() || '귀하(팀)는';
  const raw = String(config.bodyTemplate || DEFAULT_CERTIFICATE_CONFIG.bodyTemplate)
    .replace(/\{subject\}/g, subject)
    .replace(/\{tournamentName\}/g, String(tournamentName || '탁구대회').trim())
    .replace(/\{eventName\}/g, String(awardee?.eventName || '').trim())
    .replace(/\{rank\}/g, String(awardee?.rank || '').trim());

  const lines = [];
  raw.split('\n').forEach((paragraph) => {
    const trimmed = paragraph.trim();
    if (!trimmed) return;
    if (trimmed.length <= 23) {
      lines.push(trimmed);
    } else {
      const words = trimmed.split(/\s+/);
      let cur = '';
      words.forEach((word) => {
        if (cur && `${cur} ${word}`.length > 22) {
          lines.push(cur);
          cur = word;
        } else {
          cur = cur ? `${cur} ${word}` : word;
        }
      });
      if (cur) lines.push(cur);
    }
  });
  return lines;
}

function getFontFamily(fontStyle) {
  if (fontStyle === 'batang') {
    return '"Gowun Batang", "Noto Serif KR", "Batang", "바탕체", "AppleMyungjo", serif';
  }
  return '"Gungsuh", "궁서체", "궁서", "Noto Serif KR", "Gowun Batang", "AppleMyungjo", serif';
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    if (!src) return resolve(null);
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function drawFitSerifText(ctx, text, x, y, maxWidth, fontSize, fontFamily, opts = {}) {
  const { weight = '700', align = 'left', color = '#1c1f24', minSize = 18 } = opts;
  const raw = String(text ?? '');
  if (!raw) return 0;

  let size = fontSize;
  ctx.font = `${weight} ${size}px ${fontFamily}`;
  while (size > minSize && ctx.measureText(raw).width > maxWidth) {
    size -= 1;
    ctx.font = `${weight} ${size}px ${fontFamily}`;
  }

  let out = raw;
  if (ctx.measureText(out).width > maxWidth) {
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
      out = out.slice(0, -1);
    }
    out = `${out}…`;
  }

  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(out, x, y);
  return ctx.measureText(out).width;
}

/** 샘플 상장 스타일 금박 이중선 + 오목 곡선 코너 리프 장식 테두리 */
function drawGoldBorderCanvas(ctx, w, h) {
  const padX = w * 0.105;
  const padY = h * 0.068;
  const innerGap = w * 0.011;
  const cornerR = w * 0.044;

  const grad = ctx.createLinearGradient(padX, padY, w - padX, h - padY);
  grad.addColorStop(0.0, '#f0d264');
  grad.addColorStop(0.18, '#b58826');
  grad.addColorStop(0.38, '#f6df86');
  grad.addColorStop(0.58, '#8f6517');
  grad.addColorStop(0.78, '#e3be4f');
  grad.addColorStop(1.0, '#785312');

  const strokeConcaveRect = (left, top, right, bottom, r, lineWidth) => {
    ctx.save();
    ctx.strokeStyle = grad;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(left + r, top);
    ctx.lineTo(right - r, top);
    ctx.arc(right, top, r, Math.PI, Math.PI * 0.5, true);
    ctx.lineTo(right, bottom - r);
    ctx.arc(right, bottom, r, Math.PI * 1.5, Math.PI, true);
    ctx.lineTo(left + r, bottom);
    ctx.arc(left, bottom, r, 0, Math.PI * 1.5, true);
    ctx.lineTo(left, top + r);
    ctx.arc(left, top, r, Math.PI * 0.5, 0, true);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };

  strokeConcaveRect(padX, padY, w - padX, h - padY, cornerR, w * 0.0072);
  strokeConcaveRect(
    padX + innerGap,
    padY + innerGap,
    w - padX - innerGap,
    h - padY - innerGap,
    cornerR * 0.86,
    w * 0.0022
  );

  const corners = [
    { cx: padX, cy: padY, sx: 1, sy: 1 },
    { cx: w - padX, cy: padY, sx: -1, sy: 1 },
    { cx: padX, cy: h - padY, sx: 1, sy: -1 },
    { cx: w - padX, cy: h - padY, sx: -1, sy: -1 },
  ];

  corners.forEach(({ cx, cy, sx, sy }) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sx, sy);
    ctx.strokeStyle = grad;
    ctx.fillStyle = grad;
    ctx.lineCap = 'round';

    ctx.lineWidth = w * 0.0052;
    ctx.beginPath();
    ctx.moveTo(cornerR * 0.06, cornerR * 0.06);
    ctx.quadraticCurveTo(cornerR * 0.42, cornerR * 0.14, cornerR * 0.52, cornerR * 0.52);
    ctx.stroke();

    ctx.lineWidth = w * 0.0038;
    ctx.beginPath();
    ctx.moveTo(cornerR * 0.08, cornerR * 0.28);
    ctx.quadraticCurveTo(cornerR * 0.26, cornerR * 0.44, cornerR * 0.48, cornerR * 0.2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cornerR * 0.28, cornerR * 0.08);
    ctx.quadraticCurveTo(cornerR * 0.44, cornerR * 0.26, cornerR * 0.2, cornerR * 0.48);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cornerR * 0.09, cornerR * 0.09, w * 0.0052, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

function drawAutoSealCanvas(ctx, x, y, size, text = '탁구협회장인') {
  ctx.save();
  ctx.globalAlpha = 0.84;
  ctx.strokeStyle = '#b91c1c';
  ctx.fillStyle = '#b91c1c';

  ctx.lineWidth = Math.max(2, size * 0.048);
  ctx.strokeRect(x, y, size, size);
  ctx.lineWidth = Math.max(1, size * 0.015);
  ctx.strokeRect(x + size * 0.065, y + size * 0.065, size * 0.87, size * 0.87);

  const chars = Array.from(String(text || '협회장인').replace(/\s+/g, '')).slice(0, 9);
  if (chars.length > 0) {
    const cols = chars.length <= 4 ? 2 : 3;
    const rows = Math.ceil(chars.length / cols);
    const pad = size * 0.12;
    const cellW = (size - pad * 2) / cols;
    const cellH = (size - pad * 2) / rows;
    const fontSize = Math.min(cellW, cellH) * 0.82;

    ctx.font = `700 ${fontSize}px "Gungsuh", "궁서체", "Noto Serif KR", "Batang", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    chars.forEach((ch, idx) => {
      const colFromRight = Math.floor(idx / rows);
      const row = idx % rows;
      const col = cols - 1 - colFromRight;
      const cx = x + pad + cellW * (col + 0.5);
      const cy = y + pad + cellH * (row + 0.5);
      ctx.fillText(ch, cx, cy);
    });
  }
  ctx.restore();
}

/** 단일 A4 상장을 200 DPI Canvas(1654 x 2339)로 렌더링 */
export async function renderCertificateToCanvas(awardee, configInput, tournamentName = '') {
  if (typeof document === 'undefined') {
    throw new Error('브라우저 환경에서만 상장을 렌더링할 수 있습니다.');
  }
  await ensureCertificateWebFonts();

  const config = { ...DEFAULT_CERTIFICATE_CONFIG, ...(configInput || {}) };
  const canvas = document.createElement('canvas');
  canvas.width = A4_PX.width;
  canvas.height = A4_PX.height;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const fontFamily = getFontFamily(config.fontStyle);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  if (config.includeBorder !== false) {
    drawGoldBorderCanvas(ctx, w, h);
  }

  const pxPerMm = w / A4_MM.width;
  ctx.save();
  ctx.translate(
    (Number(config.offsetXmm) || 0) * pxPerMm,
    (Number(config.offsetYmm) || 0) * pxPerMm
  );

  // 1) 중앙 배경 워터마크 로고
  if (config.watermarkDataUrl) {
    try {
      const wmImg = await loadImage(config.watermarkDataUrl);
      if (wmImg) {
        const wmMax = w * 0.39;
        const aspect = (wmImg.naturalWidth || 1) / (wmImg.naturalHeight || 1);
        const drawW = aspect >= 1 ? wmMax : wmMax * aspect;
        const drawH = aspect >= 1 ? wmMax / aspect : wmMax;
        ctx.save();
        ctx.globalAlpha = Math.max(0.04, Math.min(0.45, Number(config.watermarkOpacity ?? 0.14)));
        ctx.drawImage(wmImg, (w - drawW) / 2, h * 0.585 - drawH / 2, drawW, drawH);
        ctx.restore();
      }
    } catch (_) {}
  }

  // 2) 좌상단 상장 호수
  const serialPrefix = String(config.serialPrefix ?? '').trim();
  const serialNoStr =
    awardee?.serialNo !== undefined && awardee?.serialNo !== null ? String(awardee.serialNo) : '';
  const serialLabel = serialNoStr
    ? `제 ${serialPrefix} ${serialNoStr} 호`.replace(/\s{2,}/g, ' ')
    : '';
  if (serialLabel) {
    drawFitSerifText(ctx, serialLabel, w * 0.162, h * 0.142, w * 0.4, Math.round(w * 0.022), fontFamily, {
      weight: '600',
      align: 'left',
      color: '#333840',
      minSize: 18,
    });
  }

  // 3) 중앙 제목
  drawFitSerifText(ctx, '상    장', w * 0.5, h * 0.274, w * 0.65, Math.round(w * 0.084), fontFamily, {
    weight: '700',
    align: 'center',
    color: '#1f2328',
    minSize: 56,
  });

  // 4) 2열 인적사항 블록
  const metaSize = Math.round(w * 0.0265);
  const leftX = w * 0.168;
  const rightX = w * 0.588;
  const leftMaxW = w * 0.395;
  const rightMaxW = w * 0.275;
  const row1Y = h * 0.392;
  const row2Y = h * 0.434;

  const gradeBadge =
    config.showGradeInName && awardee?.grade !== '' && awardee?.grade !== undefined && awardee?.grade !== null
      ? formatGradeBadgeText(awardee.grade, awardee.plusMinus)
      : '';
  const displayName = gradeBadge ? `${awardee?.name || ''}(${gradeBadge})` : String(awardee?.name || '');

  drawFitSerifText(ctx, `종목 : ${awardee?.eventName || ''}`, leftX, row1Y, leftMaxW, metaSize, fontFamily, {
    weight: '700',
    align: 'left',
    minSize: 22,
  });
  drawFitSerifText(
    ctx,
    `순위 : ${formatRankDisplay(awardee?.rank || '')}`,
    leftX,
    row2Y,
    leftMaxW,
    metaSize,
    fontFamily,
    { weight: '700', align: 'left', minSize: 22 }
  );
  drawFitSerifText(ctx, `소속 : ${awardee?.club || '-'}`, rightX, row1Y, rightMaxW, metaSize, fontFamily, {
    weight: '700',
    align: 'left',
    minSize: 22,
  });
  drawFitSerifText(ctx, `성명 : ${displayName}`, rightX, row2Y, rightMaxW, metaSize, fontFamily, {
    weight: '700',
    align: 'left',
    minSize: 22,
  });

  // 5) 중앙 본문
  const bodyLines = resolveBodyLines(awardee, config, tournamentName);
  const bodyFontSize = bodyLines.length > 3 ? Math.round(w * 0.031) : Math.round(w * 0.0345);
  const bodyLineH = bodyFontSize * 1.92;
  const bodyTotalH = (Math.max(1, bodyLines.length) - 1) * bodyLineH;
  const bodyStartY = h * 0.585 - bodyTotalH / 2;

  bodyLines.forEach((line, i) => {
    drawFitSerifText(ctx, line, w * 0.5, bodyStartY + i * bodyLineH, w * 0.69, bodyFontSize, fontFamily, {
      weight: '700',
      align: 'center',
      color: '#1b1f24',
      minSize: 26,
    });
  });

  // 6) 수여일자
  drawFitSerifText(ctx, formatKoreanDate(config.awardDate), w * 0.5, h * 0.728, w * 0.6, Math.round(w * 0.0255), fontFamily, {
    weight: '600',
    align: 'center',
    color: '#22262c',
    minSize: 22,
  });

  // 7) 하단 수여기관 + 영문부제 + 성명 + 붉은 사각 직인
  const footerY = h * 0.816;
  const titleFontSize = Math.round(w * 0.029);
  const subFontSize = Math.round(w * 0.016);
  const signerFontSize = Math.round(w * 0.043);

  const titleText = String(config.issuerTitle || '').trim();
  const subText = String(config.issuerSubtitle || '').trim();
  const signerText = formatSignerName(config.issuerName || '');

  ctx.font = `700 ${titleFontSize}px ${fontFamily}`;
  const titleW = Math.min(w * 0.36, ctx.measureText(titleText).width);
  ctx.font = `700 ${subFontSize}px "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
  const subW = subText ? Math.min(w * 0.36, ctx.measureText(subText).width) : 0;
  const leftBlockW = Math.max(titleW, subW);

  ctx.font = `700 ${signerFontSize}px ${fontFamily}`;
  const signerW = Math.min(w * 0.32, ctx.measureText(signerText).width);

  const gapBetween = w * 0.036;
  const sealSize = w * 0.108;
  const sealExtraRight = config.showSeal ? sealSize * 0.62 : 0;
  const totalFooterW = leftBlockW + gapBetween + signerW + sealExtraRight;
  const startFooterX = (w - totalFooterW) / 2;

  if (titleText) {
    drawFitSerifText(
      ctx,
      titleText,
      startFooterX,
      footerY - (subText ? titleFontSize * 0.22 : 0),
      w * 0.36,
      titleFontSize,
      fontFamily,
      { weight: '700', align: 'left', color: '#1f2328', minSize: 22 }
    );
  }

  if (subText) {
    drawFitSerifText(
      ctx,
      subText,
      startFooterX,
      footerY + titleFontSize * 0.62,
      w * 0.36,
      subFontSize,
      '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif',
      { weight: '700', align: 'left', color: '#374151', minSize: 14 }
    );
  }

  const signerX = startFooterX + leftBlockW + gapBetween;
  const renderedSignerW = signerText
    ? drawFitSerifText(
        ctx,
        signerText,
        signerX,
        footerY + (subText ? titleFontSize * 0.08 : 0),
        w * 0.32,
        signerFontSize,
        fontFamily,
        { weight: '700', align: 'left', color: '#1b1f24', minSize: 30 }
      )
    : 0;

  if (config.showSeal) {
    const sealX = signerX + renderedSignerW - sealSize * 0.28;
    const sealY = footerY - sealSize * 0.5;
    if (config.sealDataUrl) {
      try {
        const sealImg = await loadImage(config.sealDataUrl);
        if (sealImg) {
          ctx.save();
          ctx.globalAlpha = 0.88;
          ctx.drawImage(sealImg, sealX, sealY, sealSize, sealSize);
          ctx.restore();
        }
      } catch (_) {
        drawAutoSealCanvas(ctx, sealX, sealY, sealSize, config.autoSealText || `${titleText}인`);
      }
    } else {
      drawAutoSealCanvas(ctx, sealX, sealY, sealSize, config.autoSealText || `${titleText}인`);
    }
  }

  ctx.restore();
  return canvas;
}

// --- 무의존성 PDF 1.4 바이너리 생성기 ---
function dataUrlToUint8Array(dataUrl) {
  const b64 = String(dataUrl || '').split(',')[1] || '';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function asciiToUint8Array(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 0xff;
  return bytes;
}

function buildA4JpegPagesPdfBytes(jpegPages) {
  const chunks = [];
  let offset = 0;
  const pushBytes = (u8) => {
    chunks.push(u8);
    offset += u8.length;
  };
  const pushAscii = (str) => pushBytes(asciiToUint8Array(str));

  pushBytes(
    new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
  );

  const pageCount = jpegPages.length;
  const totalObjs = 2 + pageCount * 3;
  const offsets = new Array(totalObjs + 1).fill(0);

  offsets[1] = offset;
  pushAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const kids = [];
  for (let i = 0; i < pageCount; i++) kids.push(`${3 + i * 3} 0 R`);
  offsets[2] = offset;
  pushAscii(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageCount} >>\nendobj\n`);

  const contentStream = `q\n${A4_PT.width} 0 0 ${A4_PT.height} 0 0 cm\n/Im0 Do\nQ\n`;

  for (let i = 0; i < pageCount; i++) {
    const pg = jpegPages[i];
    const pageObjId = 3 + i * 3;
    const imgObjId = pageObjId + 1;
    const contentObjId = pageObjId + 2;

    offsets[pageObjId] = offset;
    pushAscii(
      `${pageObjId} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_PT.width} ${A4_PT.height}] ` +
        `/Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> ` +
        `/Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    offsets[imgObjId] = offset;
    pushAscii(
      `${imgObjId} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`
    );
    pushBytes(pg.bytes);
    pushAscii('\nendstream\nendobj\n');

    offsets[contentObjId] = offset;
    pushAscii(
      `${contentObjId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
    );
  }

  const xrefOffset = offset;
  pushAscii(`xref\n0 ${totalObjs + 1}\n`);
  pushAscii('0000000000 65535 f \n');
  for (let i = 1; i <= totalObjs; i++) {
    pushAscii(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushAscii(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const merged = new Uint8Array(offset);
  let cursor = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], cursor);
    cursor += chunks[i].length;
  }
  return merged;
}

/** 단일 상장 A4 PNG 이미지 저장 / 모바일 공유 시트 (운영자 & 참가 선수 본인 공용) */
export async function exportCertificatePng(awardee, config, tournamentName = '') {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    throw new Error('상장 이미지(PNG) 저장은 웹 브라우저 환경에서 지원됩니다.');
  }
  if (!awardee) throw new Error('저장할 상장 정보가 없습니다.');

  const canvas = await renderCertificateToCanvas(awardee, config, tournamentName);
  const safeBase = sanitizeFilename(
    `상장_${awardee.eventName || ''}_${awardee.rank || '수상'}_${awardee.name || '선수'}`
  );
  const filename = `${safeBase}.png`;

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    downloadImageOnWeb(canvas.toDataURL('image/png'), filename);
    return { method: 'download', filename };
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
  if (
    isMobile &&
    typeof File === 'function' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      const pngFile = new File([blob], filename, { type: 'image/png' });
      if (navigator.canShare({ files: [pngFile] })) {
        await navigator.share({
          files: [pngFile],
          title: `${tournamentName || '탁구대회'} 상장 (${awardee.name || ''})`,
        });
        return { method: 'share', filename };
      }
    } catch (err) {
      if (err?.name === 'AbortError') return { method: 'cancelled', filename };
    }
  }

  const blobUrl = URL.createObjectURL(blob);
  downloadImageOnWeb(blobUrl, filename);
  return { method: 'download', filename };
}

/** 선택된 수상자 전체 A4 다중 페이지 PDF 저장 (운영자 전용 · 무의존성) */
export async function exportCertificatesToA4Pdf(awardees, config, tournamentName = '') {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    throw new Error('A4 상장 PDF 저장은 웹 브라우저 환경에서 지원됩니다.');
  }
  const targets = (awardees || []).filter((a) => a && a.selected !== false);
  if (targets.length === 0) throw new Error('PDF로 저장할 수상자를 1명 이상 선택해 주세요.');

  const jpegQuality = targets.length >= 20 ? 0.8 : targets.length >= 10 ? 0.86 : 0.92;
  const jpegPages = [];
  for (let i = 0; i < targets.length; i++) {
    const canvas = await renderCertificateToCanvas(targets[i], config, tournamentName);
    jpegPages.push({
      bytes: dataUrlToUint8Array(canvas.toDataURL('image/jpeg', jpegQuality)),
      width: A4_PX.width,
      height: A4_PX.height,
    });
    canvas.width = 1;
    canvas.height = 1;
  }

  const pdfBytes = buildA4JpegPagesPdfBytes(jpegPages);
  const filename = `${sanitizeFilename(`${tournamentName || '탁구대회'}_상장_${targets.length}매`)}.pdf`;
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isInAppBrowser = /KAKAOTALK|NAVER|BAND\/|FBAN|FBAV|Instagram|Line/i.test(ua);

  if (
    (isIOS || isInAppBrowser) &&
    typeof File === 'function' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      const pdfFile = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare({ files: [pdfFile] })) {
        await navigator.share({ files: [pdfFile], title: filename });
        return { method: 'share', pageCount: targets.length, filename };
      }
    } catch (err) {
      if (err?.name === 'AbortError') return { method: 'cancelled', pageCount: targets.length, filename };
    }
  }

  const blobUrl = URL.createObjectURL(blob);
  if (isIOS) {
    const win = window.open(blobUrl, '_blank');
    if (win) {
      setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch (_) {} }, 120000);
      return { method: 'open', pageCount: targets.length, filename };
    }
  }

  if (isInAppBrowser) {
    try { window.open(blobUrl, '_blank'); } catch (_) {}
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(
        '인앱 브라우저 PDF 저장 안내\n\n카카오톡·네이버·밴드 내부 브라우저에서는 PDF 다운로드가 제한될 수 있습니다.\n우측 상단 [외부 브라우저로 열기]를 눌러 Chrome 또는 Safari에서 저장해 주세요.'
      );
    }
    setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch (_) {} }, 120000);
    return { method: 'inapp_fallback', pageCount: targets.length, filename };
  }

  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch (_) {} }, 60000);

  return { method: 'download', pageCount: targets.length, filename };
}

/** 선택된 수상자 전체 A4 정사이즈 인쇄 (운영자 전용 · 숨김 iframe) */
export async function printCertificatesA4Web(awardees, config, tournamentName = '') {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    throw new Error('상장 인쇄는 웹 브라우저 환경에서 지원됩니다.');
  }
  const targets = (awardees || []).filter((a) => a && a.selected !== false);
  if (targets.length === 0) throw new Error('인쇄할 수상자를 1명 이상 선택해 주세요.');

  const pageImgs = [];
  for (let i = 0; i < targets.length; i++) {
    const canvas = await renderCertificateToCanvas(targets[i], config, tournamentName);
    pageImgs.push(canvas.toDataURL('image/png'));
    canvas.width = 1;
    canvas.height = 1;
  }

  const safeTitle = String(tournamentName || '상장').replace(/[<>]/g, '');
  const html = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<title>${safeTitle} 상장 인쇄 (${targets.length}매)</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 210mm; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .cert-page { width: 210mm; height: 297mm; page-break-after: always; break-after: page; overflow: hidden; }
  .cert-page:last-child { page-break-after: auto; break-after: auto; }
  .cert-page img { width: 210mm; height: 297mm; display: block; object-fit: fill; }
</style>
</head>
<body>
  ${pageImgs.map((src) => `<div class="cert-page"><img src="${src}" /></div>`).join('\n')}
</body>
</html>`;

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
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    throw new Error('인쇄 영역을 초기화하지 못했습니다.');
  }

  frameDoc.open();
  frameDoc.write(html);
  frameDoc.close();

  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setTimeout(resolve, 250);
    };
    iframe.onload = finish;
    setTimeout(finish, 900);
  });

  iframe.contentWindow.focus();
  iframe.contentWindow.print();

  setTimeout(() => {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  }, 4000);

  return { method: 'print', pageCount: targets.length };
}
