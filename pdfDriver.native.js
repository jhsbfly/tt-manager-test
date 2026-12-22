// src/team/pdfDriver.native.js
// Android / iOS 네이티브 앱 빌드 전용 A4 4분할(2x2) 심판 기록지 PDF 생성·저장 드라이버

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildA4ScorecardsHtml(cards, docTitle) {
  const chunks = [];
  for (let i = 0; i < cards.length; i += 4) {
    chunks.push(cards.slice(i, i + 4));
  }

  const pagesHtml = chunks
    .map((pageCards, pIdx) => {
      const cardsHtml = pageCards
        .map((c) => {
          const setCount = c.setCount || 5;
          const setLabels = c.setLabels || Array.from({ length: setCount }, (_, i) => `${i + 1}세트`);
          const setsHtml = setLabels
            .map(
              (lbl) => `
                <div class="set-row">
                  <span class="set-lbl">${escHtml(lbl)}</span>
                  <span class="score-box"></span>
                  <span class="colon">:</span>
                  <span class="score-box"></span>
                </div>`
            )
            .join('');

          return `
            <div class="card">
              <div class="card-head">
                ${c.tournamentTitle ? `<div class="tourney">${escHtml(c.tournamentTitle)}</div>` : ''}
                ${c.eventLabel ? `<div class="event">${escHtml(c.eventLabel)}</div>` : ''}
                ${c.groupLabel ? `<div class="grp">[ ${escHtml(c.groupLabel)} ]</div>` : ''}
              </div>
              <div class="meta-row">
                <span class="match-no">${escHtml(c.matchLabel || '')}</span>
                <span class="ref-tbl">${escHtml(c.refAndTableLabel || '')}</span>
              </div>
              <div class="vs-row">
                <span class="player">${escHtml(c.player1 || '____________')}</span>
                <span class="vs">VS</span>
                <span class="player">${escHtml(c.player2 || '____________')}</span>
              </div>
              <div class="sets">${setsHtml}</div>
              <div class="winner">${escHtml(c.finalWinnerLabel || '최종 승자: ______________________ (서명)')}</div>
            </div>`;
        })
        .join('');

      return `
        <div class="a4-page">
          <div class="cut-v"></div>
          <div class="cut-h"></div>
          <div class="grid">${cardsHtml}</div>
          <div class="page-foot">
            <span>${escHtml(docTitle || '')}</span>
            <span>${pIdx + 1} / ${chunks.length}</span>
          </div>
        </div>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; font-family: 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif; color: #0F172A; }
  .a4-page { position: relative; width: 210mm; height: 297mm; padding: 8mm 8mm 10mm 8mm; page-break-after: always; overflow: hidden; }
  .a4-page:last-child { page-break-after: auto; }
  .cut-v { position: absolute; left: 50%; top: 4mm; bottom: 7mm; border-left: 1px dashed #94A3B8; }
  .cut-h { position: absolute; top: 147.5mm; left: 4mm; right: 4mm; border-top: 1px dashed #94A3B8; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 7mm; width: 100%; height: 100%; }
  .card { border: 1.6px solid #0F172A; border-radius: 3mm; padding: 4mm 4.5mm; display: flex; flex-direction: column; justify-content: space-between; background: #fff; }
  .card-head { text-align: center; border-bottom: 1px solid #E2E8F0; padding-bottom: 2.5mm; }
  .tourney { font-size: 9pt; font-weight: 700; color: #475569; }
  .event { font-size: 9pt; font-weight: 700; color: #334155; margin-top: 0.5mm; }
  .grp { font-size: 11.5pt; font-weight: 800; color: #1A73E8; margin-top: 1mm; }
  .meta-row { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #CBD5E1; padding: 2mm 0; }
  .match-no { font-size: 11pt; font-weight: 800; }
  .ref-tbl { font-size: 9pt; color: #1E293B; }
  .vs-row { display: flex; align-items: center; justify-content: space-between; padding: 2.5mm 0; }
  .player { flex: 1; text-align: center; font-size: 14pt; font-weight: 800; word-break: keep-all; }
  .vs { font-size: 10pt; font-weight: 700; color: #64748B; margin: 0 2mm; }
  .sets { display: flex; flex-direction: column; gap: 2.5mm; align-items: center; }
  .set-row { display: flex; align-items: center; justify-content: center; gap: 3mm; }
  .set-lbl { width: 13mm; text-align: right; font-size: 9.5pt; color: #475569; }
  .score-box { display: inline-block; width: 19mm; height: 9mm; border: 1px solid #94A3B8; border-radius: 1.5mm; }
  .colon { font-size: 11pt; font-weight: 700; color: #334155; }
  .winner { border-top: 1.6px solid #0F172A; padding-top: 2.5mm; text-align: center; font-size: 10pt; font-weight: 800; }
  .page-foot { position: absolute; left: 8mm; right: 8mm; bottom: 3mm; display: flex; justify-content: space-between; font-size: 8pt; color: #64748B; }
</style>
</head>
<body>${pagesHtml}</body>
</html>`;
}

export async function exportScorecardsToA4Pdf({
  cards = [],
  filename = '심판기록지_A4.pdf',
  docTitle = '심판 기록지 (A4 · 4경기/장)',
} = {}) {
  if (!Array.isArray(cards) || cards.length === 0) {
    throw new Error('저장할 경기 기록지가 없습니다.');
  }
  const html = buildA4ScorecardsHtml(cards, docTitle);
  const pageCount = Math.ceil(cards.length / 4);

  let Print = null;
  try {
    Print = require('expo-print');
  } catch (e) {
    throw new Error('모바일 앱에서 PDF를 저장하려면 expo-print 패키지가 필요합니다. (웹 브라우저에서는 바로 저장 가능)');
  }

  let Sharing = null;
  try {
    Sharing = require('expo-sharing');
  } catch (e) {}

  if (Print.printToFileAsync && Sharing && (await Sharing.isAvailableAsync())) {
    const { uri } = await Print.printToFileAsync({ html });
    await Sharing.shareAsync(uri, {
      mimeType: 'application/pdf',
      dialogTitle: docTitle || filename,
      UTI: 'com.adobe.pdf',
    });
    return { method: 'share', pageCount, cardCount: cards.length, filename };
  }

  await Print.printAsync({ html });
  return { method: 'print', pageCount, cardCount: cards.length, filename };
}
