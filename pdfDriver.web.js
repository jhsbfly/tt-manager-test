// src/team/pdfDriver.web.js
// PC 및 모바일 웹 공용 A4 4분할(2x2) 심판 기록지 원클릭 PDF 생성·저장 드라이버
// - 외부 npm 패키지 및 CDN 의존성 없음 (오프라인·체육관 통신 혼잡 환경에서도 즉시 생성)
// - 1장의 A4 용지에 4경기(2열 x 2행)씩 자동 페이지 분할 + 중앙 점선 절취선 포함

const A4_PT_W = 595.28;
const A4_PT_H = 841.89;
const PAGE_W = 1654; // A4 @ 200 DPI
const PAGE_H = 2339;
const FONT_STACK =
  "'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', -apple-system, BlinkMacSystemFont, sans-serif";

function sanitizePdfFilename(raw) {
  const base = String(raw || '심판기록지_A4')
    .replace(/[\\\/:*?"<>|\r\n]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  const clean = base || '심판기록지_A4';
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawFitText(ctx, text, x, y, maxWidth, fontSize, options = {}) {
  const {
    weight = '400',
    align = 'center',
    color = '#0F172A',
    minSize = 15,
    baseline = 'middle',
  } = options;
  const raw = String(text ?? '');
  if (!raw) return;

  let size = fontSize;
  ctx.font = `${weight} ${size}px ${FONT_STACK}`;
  while (size > minSize && ctx.measureText(raw).width > maxWidth) {
    size -= 1;
    ctx.font = `${weight} ${size}px ${FONT_STACK}`;
  }

  let output = raw;
  if (ctx.measureText(output).width > maxWidth) {
    while (output.length > 1 && ctx.measureText(`${output}…`).width > maxWidth) {
      output = output.slice(0, -1);
    }
    output = `${output}…`;
  }

  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(output, x, y);
}

function drawScorecardOnPage(ctx, card, cx, cy, cw, ch) {
  // 카드 외곽 테두리
  ctx.save();
  drawRoundedRect(ctx, cx, cy, cw, ch, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = '#0F172A';
  ctx.stroke();

  const padX = 34;
  const innerW = cw - padX * 2;
  const centerX = cx + cw / 2;

  // 1) 상단 헤더: 대회명 · 경기명 · 조이름
  const hasTourney = Boolean(card.tournamentTitle);
  const hasEvent = Boolean(card.eventLabel);
  const hasGroup = Boolean(card.groupLabel);

  if (hasTourney) {
    drawFitText(ctx, card.tournamentTitle, centerX, cy + 54, innerW, 24, {
      weight: '700',
      color: '#475569',
      minSize: 16,
    });
  }
  if (hasEvent) {
    drawFitText(ctx, card.eventLabel, centerX, cy + (hasTourney ? 92 : 68), innerW, 24, {
      weight: '700',
      color: '#334155',
      minSize: 16,
    });
  }
  if (hasGroup) {
    drawFitText(
      ctx,
      `[ ${card.groupLabel} ]`,
      centerX,
      cy + (hasTourney ? 136 : hasEvent ? 116 : 94),
      innerW,
      30,
      {
        weight: '800',
        color: '#1A73E8',
        minSize: 20,
      }
    );
  }

  // 헤더 구분선
  ctx.beginPath();
  ctx.moveTo(cx + padX, cy + 168);
  ctx.lineTo(cx + cw - padX, cy + 168);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  // 2) 경기번호 & 심판 / 탁구대
  const matchRowY = cy + 208;
  drawFitText(ctx, card.matchLabel || '', cx + padX, matchRowY, 220, 29, {
    weight: '800',
    align: 'left',
    color: '#0F172A',
    minSize: 19,
  });
  drawFitText(ctx, card.refAndTableLabel || '', cx + cw - padX, matchRowY, innerW - 225, 24, {
    weight: '600',
    align: 'right',
    color: '#1E293B',
    minSize: 16,
  });

  // 경기 정보 하단 구분선
  ctx.beginPath();
  ctx.moveTo(cx + padX, cy + 240);
  ctx.lineTo(cx + cw - padX, cy + 240);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#CBD5E1';
  ctx.stroke();

  // 3) 선수 대진 (P1 VS P2)
  const vsY = cy + 314;
  const playerBoxW = (innerW - 76) / 2;
  drawFitText(ctx, card.player1 || '____________', cx + padX + playerBoxW / 2, vsY, playerBoxW, 38, {
    weight: '800',
    align: 'center',
    color: '#0F172A',
    minSize: 22,
  });
  drawFitText(ctx, 'VS', centerX, vsY, 64, 26, {
    weight: '700',
    align: 'center',
    color: '#64748B',
    minSize: 20,
  });
  drawFitText(
    ctx,
    card.player2 || '____________',
    cx + cw - padX - playerBoxW / 2,
    vsY,
    playerBoxW,
    38,
    {
      weight: '800',
      align: 'center',
      color: '#0F172A',
      minSize: 22,
    }
  );

  // 4) 1세트 ~ N세트 점수 기입란 (5세트 초과 시 간격·높이 자동 축소하여 서명란 겹침 방지)
  const setCount = Math.max(1, Number(card.setCount || 5));
  const setLabels = card.setLabels || Array.from({ length: setCount }, (_, i) => `${i + 1}세트`);
  const boxW = 156;
  const yStart = cy + 388;
  const availH = Math.max(200, (cy + ch - 134) - yStart);
  const yStep = setCount <= 5 ? 104 : Math.floor(availH / setCount);
  const boxH = setCount <= 5 ? 74 : Math.max(44, Math.min(70, yStep - 14));
  const colonGap = 56;
  const labelW = 96;
  const labelGap = 24;
  const rowTotalW = labelW + labelGap + boxW + colonGap + boxW;
  const rowStartX = cx + (cw - rowTotalW) / 2;
  const box1X = rowStartX + labelW + labelGap;
  const colonX = box1X + boxW + colonGap / 2;
  const box2X = box1X + boxW + colonGap;

  for (let s = 0; s < setCount; s++) {
    const rowTop = yStart + s * yStep;
    const rowMidY = rowTop + boxH / 2;

    drawFitText(ctx, setLabels[s] || `${s + 1}세트`, rowStartX + labelW, rowMidY, labelW, 27, {
      weight: '600',
      align: 'right',
      color: '#475569',
      minSize: 18,
    });

    drawRoundedRect(ctx, box1X, rowTop, boxW, boxH, 12);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#94A3B8';
    ctx.stroke();

    drawFitText(ctx, ':', colonX, rowMidY - 2, 30, 32, {
      weight: '700',
      align: 'center',
      color: '#334155',
    });

    drawRoundedRect(ctx, box2X, rowTop, boxW, boxH, 12);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#94A3B8';
    ctx.stroke();
  }

  // 5) 하단 최종 승자 서명란
  const footerLineY = cy + ch - 116;
  ctx.beginPath();
  ctx.moveTo(cx + padX, footerLineY);
  ctx.lineTo(cx + cw - padX, footerLineY);
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = '#0F172A';
  ctx.stroke();

  drawFitText(
    ctx,
    card.finalWinnerLabel || '최종 승자: ______________________ (서명)',
    centerX,
    footerLineY + 58,
    innerW,
    26,
    {
      weight: '800',
      align: 'center',
      color: '#0F172A',
      minSize: 17,
    }
  );

  ctx.restore();
}

function renderA4PageCanvas(canvas, pageCards, pageIndex, totalPages, docTitle) {
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d');

  // 흰색 A4 배경
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  const marginX = 62;
  const marginTop = 58;
  const marginBottom = 74;
  const gapX = 54;
  const gapY = 52;
  const cardW = Math.floor((PAGE_W - marginX * 2 - gapX) / 2);
  const cardH = Math.floor((PAGE_H - marginTop - marginBottom - gapY) / 2);

  // 중앙 4분할 점선 절취선
  const midX = Math.round(PAGE_W / 2);
  const midY = Math.round(marginTop + cardH + gapY / 2);

  ctx.save();
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 10]);

  ctx.beginPath();
  ctx.moveTo(midX, 34);
  ctx.lineTo(midX, PAGE_H - 52);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(34, midY);
  ctx.lineTo(PAGE_W - 34, midY);
  ctx.stroke();
  ctx.restore();

  // 절취선 가위 기호
  drawFitText(ctx, '✂', midX, 24, 32, 22, { color: '#64748B' });
  drawFitText(ctx, '✂', 22, midY, 32, 22, { color: '#64748B' });

  // 2열 x 2행 (최대 4장) 배치
  for (let i = 0; i < pageCards.length && i < 4; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const cx = marginX + col * (cardW + gapX);
    const cy = marginTop + row * (cardH + gapY);
    drawScorecardOnPage(ctx, pageCards[i], cx, cy, cardW, cardH);
  }

  // 하단 A4 페이지 번호 및 문서 제목
  const footerY = PAGE_H - 32;
  if (docTitle) {
    drawFitText(ctx, docTitle, marginX, footerY, PAGE_W - marginX * 2 - 140, 20, {
      weight: '600',
      align: 'left',
      color: '#64748B',
      minSize: 14,
    });
  }
  drawFitText(ctx, `${pageIndex + 1} / ${totalPages}`, PAGE_W - marginX, footerY, 120, 20, {
    weight: '700',
    align: 'right',
    color: '#64748B',
  });
}

function dataUrlToUint8Array(dataUrl) {
  const b64 = String(dataUrl || '').split(',')[1] || '';
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function asciiToUint8Array(str) {
  const len = str.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

// 표준 PDF 1.4 바이너리 조립 (A4 세로 페이지 + /DCTDecode JPEG 임베딩)
function buildJpegPagesPdfBytes(jpegPages) {
  const chunks = [];
  let offset = 0;

  const pushBytes = (u8) => {
    chunks.push(u8);
    offset += u8.length;
  };
  const pushAscii = (str) => {
    pushBytes(asciiToUint8Array(str));
  };

  // PDF 1.4 헤더 + 바이너리 마커
  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const pageCount = jpegPages.length;
  const totalObjs = 2 + pageCount * 3;
  const offsets = new Array(totalObjs + 1).fill(0);

  // 1: Catalog
  offsets[1] = offset;
  pushAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  const kids = [];
  for (let i = 0; i < pageCount; i++) {
    kids.push(`${3 + i * 3} 0 R`);
  }
  offsets[2] = offset;
  pushAscii(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageCount} >>\nendobj\n`);

  const contentStream = `q\n${A4_PT_W} 0 0 ${A4_PT_H} 0 0 cm\n/Im0 Do\nQ\n`;

  for (let i = 0; i < pageCount; i++) {
    const pg = jpegPages[i];
    const pageObjId = 3 + i * 3;
    const imgObjId = pageObjId + 1;
    const contentObjId = pageObjId + 2;

    // Page 객체
    offsets[pageObjId] = offset;
    pushAscii(
      `${pageObjId} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_PT_W} ${A4_PT_H}] ` +
        `/Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> ` +
        `/Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    // JPEG Image XObject
    offsets[imgObjId] = offset;
    pushAscii(
      `${imgObjId} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\n` +
        `stream\n`
    );
    pushBytes(pg.bytes);
    pushAscii('\nendstream\nendobj\n');

    // Page Content Stream
    offsets[contentObjId] = offset;
    pushAscii(
      `${contentObjId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
    );
  }

  // Cross-reference table (정확한 20바이트 엔트리 규격)
  const xrefOffset = offset;
  pushAscii(`xref\n0 ${totalObjs + 1}\n`);
  pushAscii('0000000000 65535 f \n');
  for (let i = 1; i <= totalObjs; i++) {
    pushAscii(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  // Trailer
  pushAscii(
    `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  // 단일 Uint8Array로 병합
  const merged = new Uint8Array(offset);
  let cursor = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], cursor);
    cursor += chunks[i].length;
  }
  return merged;
}

export async function exportScorecardsToA4Pdf({
  cards = [],
  filename = '심판기록지_A4.pdf',
  docTitle = '심판 기록지 (A4 · 4경기/장)',
} = {}) {
  if (typeof document === 'undefined') {
    throw new Error('브라우저 환경에서만 PDF를 생성할 수 있습니다.');
  }
  if (!Array.isArray(cards) || cards.length === 0) {
    throw new Error('저장할 경기 기록지가 없습니다.');
  }

  // 4경기씩 A4 페이지 단위로 분할
  const pageChunks = [];
  for (let i = 0; i < cards.length; i += 4) {
    pageChunks.push(cards.slice(i, i + 4));
  }

  // 단일 캔버스 재사용 + 대량 페이지(10장 이상) JPEG 품질 자동 경량화로 모바일 메모리 보호
  const jpegQuality = pageChunks.length >= 20 ? 0.75 : pageChunks.length >= 10 ? 0.82 : 0.9;
  const canvas = document.createElement('canvas');
  const jpegPages = [];
  for (let p = 0; p < pageChunks.length; p++) {
    renderA4PageCanvas(canvas, pageChunks[p], p, pageChunks.length, docTitle);
    const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    const jpegBytes = dataUrlToUint8Array(dataUrl);
    jpegPages.push({ bytes: jpegBytes, width: PAGE_W, height: PAGE_H });
  }
  canvas.width = 1;
  canvas.height = 1;

  const pdfBytes = buildJpegPagesPdfBytes(jpegPages);
  const safeFilename = sanitizePdfFilename(filename);
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isInAppBrowser = /KAKAOTALK|NAVER|BAND\/|FBAN|FBAV|Instagram|Line/i.test(ua);

  // iOS Safari 및 모바일 인앱 브라우저는 파일 공유 시트("파일에 저장") 우선 지원
  if (
    (isIOS || isInAppBrowser) &&
    typeof File === 'function' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      const pdfFile = new File([blob], safeFilename, { type: 'application/pdf' });
      if (navigator.canShare({ files: [pdfFile] })) {
        await navigator.share({
          files: [pdfFile],
          title: docTitle || safeFilename,
        });
        return { method: 'share', pageCount: pageChunks.length, cardCount: cards.length, filename: safeFilename };
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        return { method: 'cancelled', pageCount: pageChunks.length, cardCount: cards.length, filename: safeFilename };
      }
      // 공유 미지원 또는 제스처 만료 시 아래 다운로드/열기 폴백으로 자동 진행
    }
  }

  const blobUrl = URL.createObjectURL(blob);

  // iOS 구형 Safari 폴백: 새 탭 PDF 뷰어로 열기 (바로 저장/인쇄 가능)
  if (isIOS) {
    const win = window.open(blobUrl, '_blank');
    if (win) {
      setTimeout(() => {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch (e) {}
      }, 120000);
      return { method: 'open', pageCount: pageChunks.length, cardCount: cards.length, filename: safeFilename };
    }
  }

  // 인앱 브라우저(카카오톡·네이버·밴드 등)에서 공유 API가 미지원/실패한 경우:
  // WebView가 blob: 다운로드를 조용히 차단할 수 있으므로 외부 브라우저 안내를 명확히 제공
  if (isInAppBrowser) {
    try {
      window.open(blobUrl, '_blank');
    } catch (_) {}
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(
        '인앱 브라우저 PDF 저장 안내\n\n카카오톡·네이버·밴드 내부 브라우저에서는 PDF 파일 다운로드가 제한될 수 있습니다.\n화면 상단의 [🌐 외부 브라우저로 열기]를 눌러 Chrome 또는 Safari에서 저장해 주세요.'
      );
    }
    setTimeout(() => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch (e) {}
    }, 120000);
    return {
      method: 'inapp_fallback',
      pageCount: pageChunks.length,
      cardCount: cards.length,
      filename: safeFilename,
    };
  }

  // PC (Windows/Mac) 및 Android 모바일 브라우저: 원클릭 즉시 .pdf 다운로드
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = safeFilename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch (e) {}
  }, 60000);

  return { method: 'download', pageCount: pageChunks.length, cardCount: cards.length, filename: safeFilename };
}
