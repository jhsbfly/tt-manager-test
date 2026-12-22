// src/team/winnerPosterUtils.js
// v12 대회 종료 입상 결과 SNS 공유용 시상 포스터(PNG) 원클릭 생성기 (Canvas 기반 · 외부 라이브러리 불필요)

import { Platform } from 'react-native';
import { downloadImageOnWeb } from '../../appUtils';

const FONT_STACK =
  "'Pretendard Variable', 'Pretendard', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";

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

function drawEllipsisText(ctx, text, x, y, maxW, fontSize, opts = {}) {
  const { weight = '700', color = '#0F172A', align = 'left', minSize = 18 } = opts;
  const raw = String(text ?? '');
  if (!raw) return;

  let size = fontSize;
  ctx.font = `${weight} ${size}px ${FONT_STACK}`;
  while (size > minSize && ctx.measureText(raw).width > maxW) {
    size -= 1;
    ctx.font = `${weight} ${size}px ${FONT_STACK}`;
  }

  let out = raw;
  if (ctx.measureText(out).width > maxW) {
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) {
      out = out.slice(0, -1);
    }
    out = `${out}…`;
  }

  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(out, x, y);
}

/**
 * 입상 포스터(PNG) 생성 및 저장/공유 (밴드·카카오톡 단톡방 공유 최적화 1080px 폭)
 */
export async function exportWinnerPosterPng({
  tournamentName = '탁구대회',
  eventDate = '',
  venue = '',
  organizer = '',
  divisions = [],
} = {}) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    throw new Error('입상 포스터(PNG) 생성은 웹 브라우저 환경에서 지원됩니다.');
  }

  const completedOrActive = (divisions || []).filter((d) => d && d.status !== 'waiting');
  const list = completedOrActive.length > 0 ? completedOrActive : divisions || [];
  if (list.length === 0) {
    throw new Error('포스터에 표시할 부서 결과가 없습니다.');
  }

  const W = 1080;
  const headerH = 270;
  const cardH = 270;
  const cardGap = 24;
  const footerH = 110;
  const H = Math.max(1080, headerH + list.length * (cardH + cardGap) + footerH + 40);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // 배경 그라데이션
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, '#0F172A');
  bgGrad.addColorStop(0.28, '#1E293B');
  bgGrad.addColorStop(1, '#F1F5F9');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 상단 골드 장식 바
  const goldGrad = ctx.createLinearGradient(0, 0, W, 0);
  goldGrad.addColorStop(0, '#F59E0B');
  goldGrad.addColorStop(0.5, '#FDE047');
  goldGrad.addColorStop(1, '#F59E0B');
  ctx.fillStyle = goldGrad;
  ctx.fillRect(0, 0, W, 12);

  // 헤더 배지 & 제목
  drawRoundedRect(ctx, W / 2 - 190, 40, 380, 42, 21);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();

  drawEllipsisText(ctx, 'OFFICIAL TOURNAMENT RESULTS', W / 2, 62, 340, 19, {
    weight: '800',
    color: '#FDE047',
    align: 'center',
    minSize: 14,
  });

  drawEllipsisText(ctx, `🏆 ${tournamentName}`, W / 2, 134, W - 100, 46, {
    weight: '900',
    color: '#FFFFFF',
    align: 'center',
    minSize: 28,
  });

  const metaParts = [
    eventDate ? `📅 ${eventDate}` : '',
    venue ? `📍 ${venue}` : '',
    organizer ? `🏢 ${organizer}` : '',
  ].filter(Boolean);
  if (metaParts.length > 0) {
    drawEllipsisText(ctx, metaParts.join('   ·   '), W / 2, 198, W - 120, 23, {
      weight: '600',
      color: '#CBD5E1',
      align: 'center',
      minSize: 16,
    });
  }

  // 부서별 입상 카드 렌더링
  let curY = headerH;
  const padX = 56;
  const cardW = W - padX * 2;

  list.forEach((div) => {
    const isTeam = div.eventType === 'team';
    const accent = isTeam ? '#1E3A8A' : '#0F766E';

    // 카드 그림자 + 배경
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    drawRoundedRect(ctx, padX, curY, cardW, cardH, 22);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();

    // 좌측 종목 컬러 스트라이프
    drawRoundedRect(ctx, padX, curY, 12, cardH, 6);
    ctx.fillStyle = accent;
    ctx.fill();

    // 부서명 헤더
    const typeTag = isTeam ? '[단체전]' : '[개인전]';
    const stageTag = div.stageBadge || (div.size > 0 ? `${div.size}강` : '');
    drawEllipsisText(
      ctx,
      `${typeTag} ${div.name}${stageTag ? ` (${stageTag})` : ''}`,
      padX + 34,
      curY + 42,
      cardW - 220,
      27,
      { weight: '800', color: accent, align: 'left', minSize: 19 }
    );

    if (div.finalScore) {
      drawRoundedRect(ctx, padX + cardW - 190, curY + 24, 164, 34, 17);
      ctx.fillStyle = '#FEF3C7';
      ctx.fill();
      drawEllipsisText(ctx, div.finalScore, padX + cardW - 108, curY + 42, 148, 17, {
        weight: '800',
        color: '#92400E',
        align: 'center',
        minSize: 13,
      });
    }

    // 구분선
    ctx.beginPath();
    ctx.moveTo(padX + 30, curY + 72);
    ctx.lineTo(padX + cardW - 26, curY + 72);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 1위 (우승)
    drawRoundedRect(ctx, padX + 30, curY + 86, cardW - 56, 56, 12);
    ctx.fillStyle = '#FFFBEB';
    ctx.fill();
    ctx.strokeStyle = '#FCD34D';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    drawEllipsisText(ctx, '🥇 우승', padX + 50, curY + 115, 130, 23, {
      weight: '800',
      color: '#B45309',
    });
    drawEllipsisText(ctx, div.winner || '진행 중', padX + 195, curY + 115, cardW - 245, 28, {
      weight: '900',
      color: '#0F172A',
      minSize: 19,
    });

    // 2위 (준우승)
    drawRoundedRect(ctx, padX + 30, curY + 152, cardW - 56, 48, 10);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    drawEllipsisText(ctx, '🥈 준우승', padX + 50, curY + 177, 130, 21, {
      weight: '700',
      color: '#475569',
    });
    drawEllipsisText(ctx, div.runnerUp || '진행 중', padX + 195, curY + 177, cardW - 245, 24, {
      weight: '700',
      color: '#1E293B',
      minSize: 17,
    });

    // 공동 3위
    const thirdsText =
      Array.isArray(div.thirds) && div.thirds.length > 0 ? div.thirds.join('  ·  ') : '-';
    drawRoundedRect(ctx, padX + 30, curY + 208, cardW - 56, 46, 10);
    ctx.fillStyle = '#FFF7ED';
    ctx.fill();
    drawEllipsisText(ctx, div.isFullLeague ? '🥉 3위' : '🥉 공동 3위', padX + 50, curY + 232, 135, 20, {
      weight: '700',
      color: '#9A3412',
    });
    drawEllipsisText(ctx, thirdsText, padX + 195, curY + 232, cardW - 245, 22, {
      weight: '700',
      color: '#334155',
      minSize: 15,
    });

    curY += cardH + cardGap;
  });

  // 하단 워터마크 푸터
  drawEllipsisText(
    ctx,
    'TT-Manager Live  ·  입상을 진심으로 축하드립니다!',
    W / 2,
    H - 54,
    W - 100,
    22,
    { weight: '700', color: '#475569', align: 'center', minSize: 16 }
  );

  const safeName = String(tournamentName || '탁구대회')
    .replace(/[\\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const filename = `입상포스터_${safeName}_${Date.now()}.png`;

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    const dataUrl = canvas.toDataURL('image/png');
    downloadImageOnWeb(dataUrl, filename);
    return { method: 'download', filename };
  }

  // 모바일 공유 시트 우선 시도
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
        await navigator.share({ files: [pngFile], title: `${tournamentName} 입상 결과` });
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
