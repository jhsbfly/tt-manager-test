// src/team/teamPrintUtils.js
import { TEAM_MATCH_FORMATS, getGradeLabel } from './teamDivisionUtils';
import { calculateStandingsWithExceptions } from './dayOfExceptionUtils';
import { printHtmlDocument } from './printDriver';
import {
  CELL_TYPES,
  PHASE_META,
  makeTeamLeagueMatchKey,
  formatTableBadgeText,
  resolveGroupTableLabel,
} from './tableBoardUtils';

export { printHtmlDocument };

const esc = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const COMMON_PRINT_CSS = `
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    font-family: 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif;
    color: #111827;
    margin: 0;
    padding: 0;
    font-size: 11px;
    line-height: 1.35;
  }
  .page { page-break-after: always; }
  .page:last-child { page-break-after: auto; }
  .avoid-break { break-inside: avoid; page-break-inside: avoid; }
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 2px solid #1E3A8A;
    padding-bottom: 6px;
    margin-bottom: 10px;
  }
  .doc-title { font-size: 16px; font-weight: 800; color: #1E3A8A; margin: 0; }
  .doc-sub { font-size: 11px; color: #4B5563; margin-top: 2px; }
  .group-badge {
    background: #1E3A8A;
    color: #FFF;
    font-size: 14px;
    font-weight: 800;
    padding: 4px 12px;
    border-radius: 6px;
  }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  th, td { border: 1px solid #9CA3AF; padding: 4px 5px; text-align: center; vertical-align: middle; }
  th { background: #F1F5F9; font-weight: 700; color: #1F2937; font-size: 10.5px; }
  .left { text-align: left; }
  .bold { font-weight: 700; }
  .badge {
    display: inline-block;
    font-size: 9px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 3px;
    margin-left: 4px;
    vertical-align: middle;
  }
  .badge-walkin { background: #DBEAFE; color: #1D4ED8; border: 1px solid #93C5FD; }
  .badge-withdrawn { background: #FEE2E2; color: #B91C1C; border: 1px solid #FCA5A5; }
  .badge-walkover { background: #FEF3C7; color: #B45309; border: 1px solid #FCD34D; }
  .badge-void { background: #E5E7EB; color: #4B5563; border: 1px solid #9CA3AF; }
  .strike { text-decoration: line-through; color: #9CA3AF; }
  .match-card {
    border: 1.2px solid #374151;
    border-radius: 6px;
    margin-bottom: 9px;
    overflow: hidden;
  }
  .match-card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #EFF6FF;
    border-bottom: 1px solid #9CA3AF;
    padding: 5px 8px;
    font-weight: 700;
    font-size: 11.5px;
  }
  .match-card-header.void-bg { background: #F3F4F6; color: #6B7280; }
  .match-card-header.wo-bg { background: #FFFBEB; }
  .match-card table { margin-bottom: 0; }
  .match-card td, .match-card th { border-color: #CBD5E1; }
  .league-sub-row td { height: 28px; padding: 5px 6px; }
  .score-box {
    display: inline-block;
    min-width: 54px;
    padding: 2px 6px;
    border: 1px solid #1E3A8A;
    border-radius: 4px;
    background: #FFF;
    font-weight: 800;
    color: #1E3A8A;
    text-align: center;
  }
  .skipped-row td { background: #F9FAFB; color: #9CA3AF; font-style: italic; }
  .cut-line {
    border-top: 1.5px dashed #6B7280;
    margin: 11px 0;
    position: relative;
    text-align: center;
  }
  .cut-line span {
    position: relative;
    top: -8px;
    background: #FFF;
    padding: 0 8px;
    font-size: 9.5px;
    color: #6B7280;
  }
  .order-grid { display: flex; gap: 10px; }
  .order-slip {
    flex: 1;
    border: 1.5px solid #1F2937;
    border-radius: 6px;
    padding: 7px 8px;
  }
  .order-slip-title {
    font-size: 12px;
    font-weight: 800;
    color: #1E3A8A;
    border-bottom: 1px solid #CBD5E1;
    padding-bottom: 4px;
    margin-bottom: 5px;
    display: flex;
    justify-content: space-between;
  }
  .roster-line {
    font-size: 9.5px;
    color: #4B5563;
    background: #F8FAFC;
    padding: 4px 6px;
    border-radius: 4px;
    margin-bottom: 5px;
  }
  .sign-row {
    display: flex;
    justify-content: space-between;
    margin-top: 8px;
    font-size: 10.5px;
  }
  .sign-box { border-bottom: 1px solid #374151; min-width: 110px; display: inline-block; margin-left: 4px; }
  .footer-note { font-size: 9.5px; color: #6B7280; margin-top: 6px; display: flex; justify-content: space-between; }

  /* 공식 단체전 경기 기록지 전용: 넉넉한 수기 기입 높이 + 사선(좌상 A / 우하 B) 세트 칸 */
  .official-guide-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #F8FAFC;
    border: 1px solid #CBD5E1;
    border-radius: 5px;
    padding: 4px 9px;
    margin-bottom: 6px;
    font-size: 10px;
    color: #334155;
  }
  .official-table { table-layout: fixed; margin-bottom: 8px; }
  .official-table th {
    padding: 6px 4px;
    font-size: 10.5px;
    border-color: #64748B;
    background: #EEF2FF;
    color: #1E293B;
  }
  .official-table td {
    border-color: #64748B;
    padding: 4px;
  }
  .official-row-bo3 td { height: 26mm; }
  .official-row-bo5 td { height: 16.5mm; }
  .player-cell {
    font-size: 12px;
    font-weight: 700;
    color: #0F172A;
    word-break: keep-all;
    line-height: 1.4;
  }
  .set-slash-cell {
    padding: 0 !important;
    vertical-align: top !important;
  }
  .set-slash-wrap {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  .official-row-bo3 .set-slash-wrap { height: 26mm; }
  .official-row-bo5 .set-slash-wrap { height: 16.5mm; }
  .set-slash-svg {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    display: block;
    pointer-events: none;
  }
  .set-corner-a {
    position: absolute;
    top: 3px;
    left: 4px;
    font-size: 8px;
    font-weight: 700;
    color: #94A3B8;
    line-height: 1;
  }
  .set-corner-b {
    position: absolute;
    bottom: 3px;
    right: 4px;
    font-size: 8px;
    font-weight: 700;
    color: #94A3B8;
    line-height: 1;
  }
  .set-score-cell {
    font-size: 15px;
    font-weight: 800;
    color: #1E3A8A;
    letter-spacing: 1px;
    background: #FAFCFF;
  }
  .set-score-colon {
    color: #64748B;
    font-weight: 800;
    font-size: 16px;
  }
  .winner-pick-guide {
    font-size: 11px;
    font-weight: 700;
    color: #94A3B8;
    letter-spacing: 1px;
  }
  .winner-picked {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 999px;
    background: #DBEAFE;
    color: #1D4ED8;
    font-size: 12px;
    font-weight: 800;
  }
  .winner-picked-b {
    background: #FEE2E2;
    color: #B91C1C;
  }
`;

const formatRosterText = (members = []) => {
  if (!members.length) return '현장 오더 기입';
  return members.map((m) => `${esc(m.name)}(${esc(getGradeLabel(m.grade))})`).join(', ');
};

const renderMatchStatusBadge = (match) => {
  if (match?.isVoid) return `<span class="badge badge-void">불참 무효</span>`;
  if (match?.isWalkover) return `<span class="badge badge-walkover">기권 부전승</span>`;
  if (match?.matchId?.includes('_WALKIN')) return `<span class="badge badge-walkin">현장추가 경기</span>`;
  return '';
};

// 사선 분할 세트 점수 칸 HTML (인쇄 시 '배경 그래픽' 해제해도 선이 유지되도록 인라인 SVG + 내부 래퍼 사용)
const renderSlashSetCellHtml = (isSkipped = false) => {
  if (isSkipped) {
    return `<td style="color: #9CA3AF; font-size: 9.5px;">-</td>`;
  }
  return `
    <td class="set-slash-cell">
      <div class="set-slash-wrap">
        <svg class="set-slash-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" y1="100" x2="100" y2="0" stroke="#94A3B8" stroke-width="1.2" vector-effect="non-scaling-stroke" />
        </svg>
        <span class="set-corner-a">A</span>
        <span class="set-corner-b">B</span>
      </div>
    </td>
  `;
};

const renderLeagueMatchCardHtml = (match, seqNum, cardMeta = '', assignedTableLabel = '') => {
  const isFinished = match.status === 'finished' || match.isVoid;
  const headerClass = match.isVoid
    ? 'match-card-header void-bg'
    : match.isWalkover
    ? 'match-card-header wo-bg'
    : 'match-card-header';

  const scoreLabel = match.isVoid
    ? '무효'
    : match.isWalkover
    ? `${match.teamScoreA} : ${match.teamScoreB} (부전승)`
    : match.status === 'pending'
    ? '&nbsp;&nbsp;&nbsp;:&nbsp;&nbsp;&nbsp;'
    : `${match.teamScoreA} : ${match.teamScoreB}`;

  const rowsHtml = (match.subMatches || [])
    .map((sub) => {
      const typeLabel = sub.type === 'doubles' ? '복식' : '단식';
      const pA = (sub.playersA || []).join('·');
      const pB = (sub.playersB || []).join('·');
      const setTxt = sub.isSkipped
        ? '미진행'
        : sub.setScoreA > 0 || sub.setScoreB > 0
        ? `${sub.setScoreA} : ${sub.setScoreB}`
        : '<span style="color:#64748B;">&nbsp;&nbsp;&nbsp;:&nbsp;&nbsp;&nbsp;</span>';
      const winCell = sub.isSkipped
        ? '-'
        : sub.winner === 'A'
        ? '<span class="winner-picked">A승</span>'
        : sub.winner === 'B'
        ? '<span class="winner-picked winner-picked-b">B승</span>'
        : '<span class="winner-pick-guide">A / B</span>';

      return `
        <tr class="league-sub-row ${sub.isSkipped ? 'skipped-row' : ''}">
          <td style="width: 12%; font-weight: 700;">${sub.order}경기 (${typeLabel})</td>
          <td style="width: 30%; font-weight: 600;">${pA ? esc(pA) : ''}</td>
          <td style="width: 16%; font-size: 13px;" class="bold">${setTxt}</td>
          <td style="width: 30%; font-weight: 600;">${pB ? esc(pB) : ''}</td>
          <td style="width: 12%;">${winCell}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="match-card avoid-break">
      ${
        cardMeta
          ? `<div style="background: #F8FAFC; border-bottom: 1px solid #E2E8F0; padding: 3px 8px; font-size: 9.5px; font-weight: 700; color: #475569; display: flex; justify-content: space-between;">
               <span>${cardMeta}</span>
               <span>단체전 예선 기록지</span>
             </div>`
          : ''
      }
      <div class="${headerClass}">
        <span>제 ${seqNum} 경기 ${renderMatchStatusBadge(match)}</span>
        <span>
          ${esc(match.teamAName)}
          &nbsp;<span class="score-box">${scoreLabel}</span>&nbsp;
          ${esc(match.teamBName)}
        </span>
        <span style="font-size: 10px; font-weight: 700; color: ${assignedTableLabel ? '#1D4ED8' : '#4B5563'};">
          ${
            assignedTableLabel
              ? `🏓 탁구대: ${esc(assignedTableLabel)}${isFinished ? ' (완료)' : ''}`
              : isFinished
              ? '완료'
              : '탁구대: ( &nbsp;&nbsp;&nbsp; )'
          }
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th>구분</th>
            <th>${esc(match.teamAName)} (A팀)</th>
            <th>세트 스코어 (A : B)</th>
            <th>${esc(match.teamBName)} (B팀)</th>
            <th>승자</th>
          </tr>
        </thead>
        <tbody>
          ${
            match.isVoid
              ? `<tr><td colspan="5" style="padding: 8px; color: #6B7280;">불참으로 인해 본 경기는 무효 처리되었습니다.</td></tr>`
              : match.isWalkover
              ? `<tr><td colspan="5" style="padding: 8px; color: #B45309; font-weight: 700;">기권으로 인해 ${esc(
                  match.winnerTeamId === match.teamAId ? match.teamAName : match.teamBName
                )} 팀 부전승 (${match.teamScoreA}:${match.teamScoreB}) 처리되었습니다.</td></tr>`
              : rowsHtml
          }
        </tbody>
      </table>
    </div>
  `;
};

export const buildGroupLeagueScorecardsHtml = ({
  tournamentTitle = '탁구대회',
  tournamentDate = '',
  structure,
  groups = [],
  leagueMatches = [],
  manualOverrides = {},
  targetGroupId = null,
  tableLookupMap = {},
  hasTwoFloors = false,
}) => {
  const formatId = structure?.teamConfig?.formatId || 'BO3_SSS';
  const formatMeta = TEAM_MATCH_FORMATS[formatId] || TEAM_MATCH_FORMATS.BO3_SSS;
  const printGroups = targetGroupId
    ? groups.filter((g) => g.groupId === targetGroupId)
    : groups;

  const pagesHtml = printGroups
    .map((group) => {
      const entries = group.entries || [];
      const groupMatches = leagueMatches.filter((m) => m.groupId === group.groupId);
      let standings = calculateStandingsWithExceptions(entries, groupMatches);
      const overrideOrder = manualOverrides?.[group.groupId];
      if (Array.isArray(overrideOrder) && overrideOrder.length === standings.length) {
        standings = overrideOrder
          .map((tid, idx) => {
            const found = standings.find((r) => r.teamId === tid);
            return found ? { ...found, rank: idx + 1 } : null;
          })
          .filter(Boolean);
      }

      const rosterRows = entries
        .map((team, idx) => {
          const st = standings.find((s) => s.teamId === team.id);
          const badges = [
            team.isWalkIn ? `<span class="badge badge-walkin">현장추가</span>` : '',
            team.withdrawn ? `<span class="badge badge-withdrawn">기권</span>` : '',
          ].join('');

          return `
            <tr>
              <td style="width: 6%;">${idx + 1}</td>
              <td style="width: 22%;" class="left bold ${team.withdrawn ? 'strike' : ''}">
                ${esc(team.teamName)}${badges}
              </td>
              <td style="width: 44%; font-size: 10px;" class="left">
                ${formatRosterText(team.members)}
              </td>
              <td style="width: 8%;">${team.gradeSum != null ? `${team.gradeSum}부` : '-'}</td>
              <td style="width: 10%;">${st && st.played > 0 ? `${st.wins}승 ${st.losses}패` : ''}</td>
              <td style="width: 10%;" class="bold">${st && st.played > 0 ? `${st.rank}위` : ''}</td>
            </tr>
          `;
        })
        .join('');

      const sid = structure?.structureId || '';
      const groupMatchKeys = groupMatches.map((m) =>
        sid ? makeTeamLeagueMatchKey(sid, m.matchId) : ''
      );
      const groupTableLabel = resolveGroupTableLabel(
        groupMatchKeys,
        tableLookupMap,
        hasTwoFloors
      );
      const cardMeta = `${esc(tournamentTitle)} · ${esc(structure?.name || '단체전')} · ${esc(group.groupName)}${
        groupTableLabel ? ` · 🏓 ${esc(groupTableLabel)}` : ''
      }`;
      const matchesHtml = groupMatches
        .map((m, idx) => {
          const mk = groupMatchKeys[idx];
          const tblTxt =
            formatTableBadgeText(
              mk ? tableLookupMap[mk] : null,
              hasTwoFloors,
              { includeQueue: true, forPrint: true }
            ) || groupTableLabel;
          return renderLeagueMatchCardHtml(m, idx + 1, cardMeta, tblTxt);
        })
        .join('');

      return `
        <div class="page">
          <div class="doc-header">
            <div>
              <h1 class="doc-title">${esc(tournamentTitle)} — 단체전 예선 기록지</h1>
              <div class="doc-sub">
                경기: <strong>${esc(structure?.name)}</strong> ·
                조: <strong>${esc(group.groupName)}</strong> ·
                방식: <strong>${esc(formatMeta.label)}</strong>
                ${tournamentDate ? ` · 일자: ${esc(tournamentDate)}` : ''}
              </div>
            </div>
            <div class="group-badge">${esc(group.groupName)} (${entries.length}팀)${
              groupTableLabel ? ` · ${esc(groupTableLabel)}` : ''
            }</div>
          </div>

          <table>
            <thead>
              <tr>
                <th>번</th>
                <th>팀명</th>
                <th>등록 선수 (부수)</th>
                <th>합산</th>
                <th>전적</th>
                <th>최종순위</th>
              </tr>
            </thead>
            <tbody>${rosterRows}</tbody>
          </table>

          ${matchesHtml}

          <div class="footer-note">
            <span>※ 승점: 승 2점 · 패 1점 · 기권패 0점 / 2팀 동률: 승자승 · 3팀 이상 동률: 동률 팀 간 상대 매치득실률 → 상대 세트득실률 순</span>
            <span>조별 대표 확인 서명: ___________________</span>
          </div>
        </div>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${esc(tournamentTitle)} 단체전 예선 기록지</title>
  <style>${COMMON_PRINT_CSS}</style>
</head>
<body>${pagesHtml}</body>
</html>`;
};

export const buildMatchOrderAndScorecardHtml = ({
  tournamentTitle = '탁구대회',
  structure,
  match,
  roundLabel = '예선 리그',
  teamAMembers = [],
  teamBMembers = [],
  assignedTableLabel = '',
}) => {
  const formatId = match?.formatId || structure?.teamConfig?.formatId || 'BO3_SSS';
  const formatMeta = TEAM_MATCH_FORMATS[formatId] || TEAM_MATCH_FORMATS.BO3_SSS;
  const subMatches = match?.subMatches || [];
  const rowSizeClass = subMatches.length >= 4 ? 'official-row-bo5' : 'official-row-bo3';
  const orderRowHeight = subMatches.length >= 4 ? '22px' : '26px';

  const renderOrderSlip = (sideLabel, teamName, members, prefilledKey) => {
    const orderRows = subMatches
      .map((sub) => {
        const typeTxt = sub.type === 'doubles' ? '복식 (2명)' : '단식 (1명)';
        const picked = (sub[prefilledKey] || []).join(' / ');
        return `
          <tr>
            <td style="width: 34%; font-weight: 700;">${sub.order}경기 ${typeTxt}</td>
            <td style="height: ${orderRowHeight};">${picked ? esc(picked) : ''}</td>
          </tr>
        `;
      })
      .join('');

    return `
      <div class="order-slip">
        <div class="order-slip-title">
          <span>출전 오더지 (${sideLabel})</span>
          <span>${esc(teamName)}</span>
        </div>
        <div class="roster-line">
          <strong>등록선수:</strong> ${formatRosterText(members)}
        </div>
        <table style="margin-bottom: 6px;">
          <thead>
            <tr>
              <th>경기 순서</th>
              <th>출전 선수 성명</th>
            </tr>
          </thead>
          <tbody>${orderRows}</tbody>
        </table>
        <div class="sign-row">
          <span>${esc(roundLabel)}</span>
          <span>팀 주장 확인: <span class="sign-box" style="min-width: 70px;"></span></span>
        </div>
      </div>
    `;
  };

  const formatPlayerHtml = (list) =>
    Array.isArray(list) && list.length > 0 ? list.map((n) => esc(n)).join('<br/>') : '';

  const officialRows = subMatches
    .map((sub) => {
      const typeTxt = sub.type === 'doubles' ? '복식' : '단식';
      const setScoreHtml = sub.isSkipped
        ? '<span style="font-size: 10px; color: #9CA3AF;">미진행</span>'
        : sub.setScoreA > 0 || sub.setScoreB > 0
        ? `${sub.setScoreA} : ${sub.setScoreB}`
        : '<span class="set-score-colon">&nbsp;&nbsp;:&nbsp;&nbsp;</span>';

      const winnerHtml = sub.isSkipped
        ? '<span style="font-size: 10px; color: #9CA3AF;">-</span>'
        : sub.winner === 'A'
        ? '<span class="winner-picked">A</span>'
        : sub.winner === 'B'
        ? '<span class="winner-picked winner-picked-b">B</span>'
        : '<span class="winner-pick-guide">A / B</span>';

      return `
        <tr class="${rowSizeClass} ${sub.isSkipped ? 'skipped-row' : ''}">
          <td style="font-weight: 800; background: #F8FAFC;">
            <div style="font-size: 12px;">${sub.order}경기</div>
            <div style="font-size: 9.5px; font-weight: 600; color: #64748B; margin-top: 2px;">(${typeTxt})</div>
          </td>
          <td class="player-cell">${formatPlayerHtml(sub.playersA)}</td>
          ${renderSlashSetCellHtml(sub.isSkipped)}
          ${renderSlashSetCellHtml(sub.isSkipped)}
          ${renderSlashSetCellHtml(sub.isSkipped)}
          ${renderSlashSetCellHtml(sub.isSkipped)}
          ${renderSlashSetCellHtml(sub.isSkipped)}
          <td class="set-score-cell">${setScoreHtml}</td>
          <td class="player-cell">${formatPlayerHtml(sub.playersB)}</td>
          <td>${winnerHtml}</td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${esc(tournamentTitle)} · ${esc(structure?.name)} · ${esc(roundLabel)} (${esc(match?.teamAName)} vs ${esc(match?.teamBName)})</title>
  <style>${COMMON_PRINT_CSS}</style>
</head>
<body>
  <div class="page">
    <div class="doc-header" style="margin-bottom: 8px;">
      <div>
        <h1 class="doc-title" style="font-size: 14px;">${esc(tournamentTitle)} · ${esc(structure?.name)} · ${esc(roundLabel)}</h1>
        <div class="doc-sub">${esc(formatMeta.label)} (경기 시작 전 작성 후 절취 제출)</div>
      </div>
      <div class="group-badge" style="font-size: 12px;">${
        assignedTableLabel
          ? `🏓 탁구대: ${esc(assignedTableLabel)}`
          : '탁구대 No. ( &nbsp;&nbsp; )'
      }</div>
    </div>

    <div class="order-grid">
      ${renderOrderSlip('A팀', match?.teamAName, teamAMembers, 'playersA')}
      ${renderOrderSlip('B팀', match?.teamBName, teamBMembers, 'playersB')}
    </div>

    <div class="cut-line"><span>✂ 절 취 선 (상단 오더지 제출 · 하단 공식 경기 기록지)</span></div>

    <div class="doc-header" style="margin-bottom: 6px;">
      <div>
        <div style="font-size: 10.5px; font-weight: 700; color: #475569; margin-bottom: 2px;">🏆 ${esc(tournamentTitle)}</div>
        <h2 class="doc-title">공식 단체전 경기 기록지 ${renderMatchStatusBadge(match)}</h2>
        <div class="doc-sub">경기: <strong>${esc(structure?.name)}</strong> · 조/라운드: <strong>${esc(roundLabel)}</strong> · ${esc(formatMeta.label)} · 탁구대: <strong>${
          assignedTableLabel ? esc(assignedTableLabel) : '( &nbsp;&nbsp; )'
        }</strong></div>
      </div>
      <div style="font-size: 13px; font-weight: 800; color: #1E3A8A;">
        ${esc(match?.teamAName)} &nbsp;[&nbsp;${match?.status === 'pending' ? '&nbsp;&nbsp;' : match?.teamScoreA}&nbsp;]&nbsp; : &nbsp;[&nbsp;${match?.status === 'pending' ? '&nbsp;&nbsp;' : match?.teamScoreB}&nbsp;]&nbsp; ${esc(match?.teamBName)}
      </div>
    </div>

    <div class="official-guide-bar">
      <span>📝 <strong>세트 점수 기입법:</strong> 사선 기준 <strong>좌상(A팀: ${esc(match?.teamAName)})</strong> / <strong>우하(B팀: ${esc(match?.teamBName)})</strong> · 예) 11 / 9</span>
      <span>승팀 칸: <strong>A · B</strong> 중 동그라미(○)</span>
    </div>

    <table class="official-table">
      <colgroup>
        <col style="width: 7%;" />
        <col style="width: 14.5%;" />
        <col style="width: 10%;" />
        <col style="width: 10%;" />
        <col style="width: 10%;" />
        <col style="width: 10%;" />
        <col style="width: 10%;" />
        <col style="width: 8%;" />
        <col style="width: 14.5%;" />
        <col style="width: 6%;" />
      </colgroup>
      <thead>
        <tr>
          <th>경기</th>
          <th>${esc(match?.teamAName)}<br/><span style="font-size:9px; color:#1D4ED8;">(A팀 선수)</span></th>
          <th>1세트<br/><span style="font-size:8.5px; color:#64748B;">A / B</span></th>
          <th>2세트<br/><span style="font-size:8.5px; color:#64748B;">A / B</span></th>
          <th>3세트<br/><span style="font-size:8.5px; color:#64748B;">A / B</span></th>
          <th>4세트<br/><span style="font-size:8.5px; color:#64748B;">A / B</span></th>
          <th>5세트<br/><span style="font-size:8.5px; color:#64748B;">A / B</span></th>
          <th>세트<br/>스코어</th>
          <th>${esc(match?.teamBName)}<br/><span style="font-size:9px; color:#B91C1C;">(B팀 선수)</span></th>
          <th>승팀</th>
        </tr>
      </thead>
      <tbody>
        ${
          match?.isWalkover
            ? `<tr><td colspan="10" style="padding: 18px; font-size: 13px; font-weight: 700; color: #B45309;">
                기권으로 인해 ${esc(
                  match.winnerTeamId === match.teamAId ? match.teamAName : match.teamBName
                )} 팀 부전승 처리됨 (${match.teamScoreA} : ${match.teamScoreB})
              </td></tr>`
            : officialRows
        }
      </tbody>
    </table>

    <div style="border: 1.2px solid #64748B; border-radius: 6px; padding: 10px 12px; background: #F8FAFC; margin-top: 8px;">
      <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: 700;">
        <span>최종 승리 팀: <span class="sign-box" style="min-width: 160px;">${
          match?.winnerTeamId
            ? esc(match.winnerTeamId === match.teamAId ? match.teamAName : match.teamBName)
            : ''
        }</span></span>
        <span>최종 팀 스코어: ( &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;:&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; )</span>
      </div>
      <div class="sign-row" style="margin-top: 14px;">
        <span>A팀 주장 확인: <span class="sign-box"></span></span>
        <span>B팀 주장 확인: <span class="sign-box"></span></span>
        <span>심판 / 본부 확인: <span class="sign-box"></span></span>
      </div>
    </div>
  </div>
</body>
</html>`;
};

// =========================================================
// 본부석 및 코트 부착용 '테이블별 경기 진행 순서표' A4 인쇄 HTML
// =========================================================
export const buildTableSchedulePrintHtml = ({
  tournamentTitle = '탁구대회',
  tournamentDate = '',
  boardData = null,
  liveMatchByKey = {},
}) => {
  const floors = Array.isArray(boardData?.floors) ? boardData.floors : [];
  const hasTwoFloors = floors.length > 1;
  const activeTables = [];

  floors.forEach((fl) => {
    (fl.cells || []).forEach((cell) => {
      if (cell.type !== CELL_TYPES.TABLE || cell.status === 'disabled') return;
      activeTables.push({
        floor: fl.floor,
        floorName: fl.name || (fl.floor === 1 ? '주경기장' : '보조구장'),
        cell,
      });
    });
  });

  const chunks = [];
  for (let i = 0; i < activeTables.length; i += 4) {
    chunks.push(activeTables.slice(i, i + 4));
  }
  if (chunks.length === 0) chunks.push([]);

  const printedAt = new Date().toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const renderMatchLine = (m, orderBadge, isCurrent = false) => {
    const live = liveMatchByKey?.[m.matchKey];
    const phaseLbl = PHASE_META[m.phase]?.label || '';
    const sA = live ? live.scoreA : m.scoreA || '';
    const sB = live ? live.scoreB : m.scoreB || '';
    const scoreTxt = sA !== '' || sB !== '' ? `${sA || '0'} : ${sB || '0'}` : '   :   ';
    return `
      <tr style="${isCurrent ? 'background:#EFF6FF; font-weight:700;' : ''}">
        <td style="width:15%; font-weight:800; color:${isCurrent ? '#1D4ED8' : '#475569'};">${esc(orderBadge)}</td>
        <td style="width:23%; font-size:9.5px; color:#334155;">${esc(phaseLbl)}<br/>${esc(m.groupName || '')}</td>
        <td style="width:44%; text-align:left; font-size:11px; font-weight:700;">${esc(m.sideA)} <span style="color:#64748B; font-weight:500;">vs</span> ${esc(m.sideB)}</td>
        <td style="width:18%; font-weight:800; color:#1E3A8A;">${esc(scoreTxt)}</td>
      </tr>
    `;
  };

  const pagesHtml = chunks
    .map((pageItems, pIdx) => {
      const cardsHtml = pageItems
        .map(({ floorName, cell }) => {
          const tblLabel = cell.pairedTableLabel
            ? `${hasTwoFloors ? `${floorName} · ` : ''}${cell.label || `${cell.tableNo}번`} (🤝 ${cell.pairedTableLabel} 2면 동시)`
            : `${hasTwoFloors ? `${floorName} · ` : ''}${cell.label || `${cell.tableNo}번`}`;
          const rows = [];
          if (cell.currentMatch) {
            const stTxt =
              cell.status === 'calling'
                ? '호출'
                : cell.status === 'playing'
                ? '진행'
                : '완료';
            rows.push(renderMatchLine(cell.currentMatch, stTxt, true));
          }
          (cell.queue || []).forEach((qm, qIdx) => {
            rows.push(renderMatchLine(qm, `대기${qIdx + 1}`, false));
          });
          const actualMatchCount = rows.length;
          if (actualMatchCount === 0) {
            rows.push(
              `<tr><td colspan="4" style="padding:18px; color:#94A3B8;">배정된 경기 없음 (대기 테이블)</td></tr>`
            );
          }

          return `
            <div class="avoid-break" style="border:1.5px solid #1E3A8A; border-radius:8px; overflow:hidden; background:#FFF;">
              <div style="background:#1E3A8A; color:#FFF; padding:6px 10px; display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:13px; font-weight:800;">🏓 ${esc(tblLabel)}</span>
                <span style="font-size:10px; color:#BFDBFE;">${
                  cell.zoneTag
                    ? `전담: ${esc(PHASE_META[cell.zoneTag]?.label || cell.zoneTag)}`
                    : actualMatchCount > 0
                    ? `예정 ${actualMatchCount}경기`
                    : '대기 (비어있음)'
                }</span>
              </div>
              <table style="margin-bottom:0;">
                <thead>
                  <tr>
                    <th>순서</th>
                    <th>종목 · 조</th>
                    <th>대진 (선수 / 팀)</th>
                    <th>점수</th>
                  </tr>
                </thead>
                <tbody>${rows.join('')}</tbody>
              </table>
            </div>
          `;
        })
        .join('');

      return `
        <div class="page">
          <div class="doc-header">
            <div>
              <h1 class="doc-title">🏓 ${esc(tournamentTitle)} — 테이블별 경기 진행 순서표</h1>
              <div class="doc-sub">
                ${tournamentDate ? `대회일자: ${esc(tournamentDate)} · ` : ''}출력시각: ${esc(printedAt)} · 활성 테이블 총 ${activeTables.length}대
              </div>
            </div>
            <div class="group-badge">${pIdx + 1} / ${chunks.length}</div>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
            ${cardsHtml || '<div style="grid-column:1/-1; text-align:center; padding:30px; color:#64748B;">출력할 활성 테이블이 없습니다.</div>'}
          </div>
        </div>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${esc(tournamentTitle)} 테이블별 진행 순서표</title>
  <style>${COMMON_PRINT_CSS}</style>
</head>
<body>${pagesHtml}</body>
</html>`;
};
