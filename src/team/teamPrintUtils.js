// src/team/teamPrintUtils.js
import { TEAM_MATCH_FORMATS, getGradeLabel } from './teamDivisionUtils';
import { calculateStandingsWithExceptions } from './dayOfExceptionUtils';
import { printHtmlDocument } from './printDriver';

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
    margin: 14px 0;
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
    padding: 8px;
  }
  .order-slip-title {
    font-size: 12.5px;
    font-weight: 800;
    color: #1E3A8A;
    border-bottom: 1px solid #CBD5E1;
    padding-bottom: 4px;
    margin-bottom: 6px;
    display: flex;
    justify-content: space-between;
  }
  .roster-line {
    font-size: 9.5px;
    color: #4B5563;
    background: #F8FAFC;
    padding: 4px 6px;
    border-radius: 4px;
    margin-bottom: 6px;
  }
  .sign-row {
    display: flex;
    justify-content: space-between;
    margin-top: 8px;
    font-size: 10.5px;
  }
  .sign-box { border-bottom: 1px solid #374151; min-width: 110px; display: inline-block; margin-left: 4px; }
  .footer-note { font-size: 9.5px; color: #6B7280; margin-top: 6px; display: flex; justify-content: space-between; }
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

const renderLeagueMatchCardHtml = (match, seqNum, cardMeta = '') => {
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
        : '&nbsp;&nbsp;:&nbsp;&nbsp;';

      return `
        <tr class="${sub.isSkipped ? 'skipped-row' : ''}">
          <td style="width: 11%;">${sub.order}경기 (${typeLabel})</td>
          <td style="width: 31%;">${pA ? esc(pA) : ''}</td>
          <td style="width: 16%;" class="bold">${setTxt}</td>
          <td style="width: 31%;">${pB ? esc(pB) : ''}</td>
          <td style="width: 11%;">${sub.winner === 'A' ? 'A승' : sub.winner === 'B' ? 'B승' : ''}</td>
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
        <span style="font-size: 10px; font-weight: 500; color: #4B5563;">
          ${isFinished ? '완료' : '탁구대: ( &nbsp;&nbsp;&nbsp; )'}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th>구분</th>
            <th>${esc(match.teamAName)} 출전선수</th>
            <th>세트 스코어</th>
            <th>${esc(match.teamBName)} 출전선수</th>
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
  targetGroupId = null,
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
      const standings = calculateStandingsWithExceptions(entries, groupMatches);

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

      const cardMeta = `${esc(tournamentTitle)} · ${esc(structure?.name || '단체전')} · ${esc(group.groupName)}`;
      const matchesHtml = groupMatches
        .map((m, idx) => renderLeagueMatchCardHtml(m, idx + 1, cardMeta))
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
            <div class="group-badge">${esc(group.groupName)} (${entries.length}팀)</div>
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
            <span>※ 승점: 승 2점 · 패 1점 · 기권패 0점 / 3팀 동률 시 매치 득실률 → 세트 득실률 순</span>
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
}) => {
  const formatId = match?.formatId || structure?.teamConfig?.formatId || 'BO3_SSS';
  const formatMeta = TEAM_MATCH_FORMATS[formatId] || TEAM_MATCH_FORMATS.BO3_SSS;
  const subMatches = match?.subMatches || [];

  const renderOrderSlip = (sideLabel, teamName, members, prefilledKey) => {
    const orderRows = subMatches
      .map((sub) => {
        const typeTxt = sub.type === 'doubles' ? '복식 (2명)' : '단식 (1명)';
        const picked = (sub[prefilledKey] || []).join(' / ');
        return `
          <tr>
            <td style="width: 34%; font-weight: 700;">${sub.order}경기 ${typeTxt}</td>
            <td style="height: 24px;">${picked ? esc(picked) : ''}</td>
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
        <table>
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

  const officialRows = subMatches
    .map((sub) => {
      const typeTxt = sub.type === 'doubles' ? '복식' : '단식';
      const pA = (sub.playersA || []).join('·');
      const pB = (sub.playersB || []).join('·');
      const setScore = sub.isSkipped
        ? '미진행'
        : sub.setScoreA > 0 || sub.setScoreB > 0
        ? `${sub.setScoreA} : ${sub.setScoreB}`
        : ':';

      return `
        <tr class="${sub.isSkipped ? 'skipped-row' : ''}">
          <td style="width: 9%; font-weight: 700;">${sub.order}경기<br/><span style="font-size: 9px; font-weight: 400;">(${typeTxt})</span></td>
          <td style="width: 17%;">${esc(pA)}</td>
          <td style="width: 8%;"></td>
          <td style="width: 8%;"></td>
          <td style="width: 8%;"></td>
          <td style="width: 8%;"></td>
          <td style="width: 8%;"></td>
          <td style="width: 10%;" class="bold">${setScore}</td>
          <td style="width: 17%;">${esc(pB)}</td>
          <td style="width: 7%;">${sub.winner === 'A' ? 'A' : sub.winner === 'B' ? 'B' : ''}</td>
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
      <div class="group-badge" style="font-size: 12px;">탁구대 No. ( &nbsp;&nbsp; )</div>
    </div>

    <div class="order-grid">
      ${renderOrderSlip('A팀', match?.teamAName, teamAMembers, 'playersA')}
      ${renderOrderSlip('B팀', match?.teamBName, teamBMembers, 'playersB')}
    </div>

    <div class="cut-line"><span>✂ 절 취 선 (상단 오더지 제출 · 하단 공식 경기 기록지)</span></div>

    <div class="doc-header">
      <div>
        <div style="font-size: 10.5px; font-weight: 700; color: #475569; margin-bottom: 2px;">🏆 ${esc(tournamentTitle)}</div>
        <h2 class="doc-title">공식 단체전 경기 기록지 ${renderMatchStatusBadge(match)}</h2>
        <div class="doc-sub">경기: <strong>${esc(structure?.name)}</strong> · 조/라운드: <strong>${esc(roundLabel)}</strong> · ${esc(formatMeta.label)} · 탁구대: ( &nbsp;&nbsp; )</div>
      </div>
      <div style="font-size: 13px; font-weight: 800; color: #1E3A8A;">
        ${esc(match?.teamAName)} &nbsp;[&nbsp;${match?.status === 'pending' ? '&nbsp;&nbsp;' : match?.teamScoreA}&nbsp;]&nbsp; : &nbsp;[&nbsp;${match?.status === 'pending' ? '&nbsp;&nbsp;' : match?.teamScoreB}&nbsp;]&nbsp; ${esc(match?.teamBName)}
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>경기</th>
          <th>${esc(match?.teamAName)}<br/>(A팀 선수)</th>
          <th>1세트</th>
          <th>2세트</th>
          <th>3세트</th>
          <th>4세트</th>
          <th>5세트</th>
          <th>세트<br/>스코어</th>
          <th>${esc(match?.teamBName)}<br/>(B팀 선수)</th>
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

    <div style="border: 1px solid #9CA3AF; border-radius: 6px; padding: 10px; background: #F8FAFC; margin-top: 8px;">
      <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: 700;">
        <span>최종 승리 팀: <span class="sign-box" style="min-width: 150px;">${
          match?.winnerTeamId
            ? esc(match.winnerTeamId === match.teamAId ? match.teamAName : match.teamBName)
            : ''
        }</span></span>
        <span>최종 팀 스코어: ( &nbsp;&nbsp;&nbsp;&nbsp; : &nbsp;&nbsp;&nbsp;&nbsp; )</span>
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
