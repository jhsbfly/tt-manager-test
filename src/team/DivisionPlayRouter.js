// src/team/DivisionPlayRouter.js
// v10-1 부서 통합 진행 라우터: 개인전 부서는 v9-1 League/Tournament 화면으로, 단체전 부서는 TeamTournamentBoardScreen으로 안전 분기
import React, { useState, useMemo } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';

import TeamTournamentBoardScreen from './TeamTournamentBoardScreen';
import {
  buildGroupLeagueScorecardsHtml,
  buildMatchOrderAndScorecardHtml,
  printHtmlDocument,
} from './teamPrintUtils';

export default function DivisionPlayRouter({
  db,
  tournament,
  isEnhancedTournament,
  initialViewMode = 'auto',
  groupAssignmentsMap = {},
  authUser,
  userRoleDoc,
  playerDB,
  pinSession,
  setPinSession,
  LegacyIndividualLeagueScreen,
  LegacyIndividualBracketScreen,
  onBackToHub = null,
}) {
  const [indStageTab, setIndStageTab] = useState(
    initialViewMode === 'bracket' ? 'tournament' : 'league'
  );

  // 구버전(단일 개인전) 대회는 기존 v9-1 화면으로 100% 바이패스
  if (!isEnhancedTournament) {
    if (initialViewMode === 'bracket' && LegacyIndividualBracketScreen) {
      return <LegacyIndividualBracketScreen onBack={onBackToHub} />;
    }
    return LegacyIndividualLeagueScreen ? (
      <LegacyIndividualLeagueScreen onBack={onBackToHub} />
    ) : null;
  }

  const activeStructures = useMemo(
    () => (tournament.matchStructures || []).filter((s) => s.isActive),
    [tournament.matchStructures]
  );

  const [selectedStructureId, setSelectedStructureId] = useState(
    activeStructures[0]?.structureId || null
  );

  const currentStructure =
    activeStructures.find((s) => s.structureId === selectedStructureId) ||
    activeStructures[0] ||
    null;

  if (!currentStructure) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>
          아직 확정된 경기 구조가 없습니다.{'\n'}상단 [구조화·매칭] 탭에서 부서와 조편성을 확정해 주세요.
        </Text>
      </View>
    );
  }

  const assignedDoc = groupAssignmentsMap[currentStructure.structureId];
  const groups = assignedDoc?.groups || [];
  const tourneyName = tournament.name || tournament.title || '탁구대회';
  const tourneyDate = tournament.details?.eventDate || tournament.date || '';

  const handlePrintTeamLeague = async (leagueMatches, targetGroupId = null) => {
    const html = buildGroupLeagueScorecardsHtml({
      tournamentTitle: tourneyName,
      tournamentDate: tourneyDate,
      structure: currentStructure,
      groups,
      leagueMatches,
      targetGroupId,
    });
    await printHtmlDocument(html);
  };

  const handlePrintTeamOrder = async (match, roundLabel, teamAMembers, teamBMembers) => {
    const html = buildMatchOrderAndScorecardHtml({
      tournamentTitle: tourneyName,
      structure: currentStructure,
      match,
      roundLabel,
      teamAMembers,
      teamBMembers,
    });
    await printHtmlDocument(html);
  };

  return (
    <View style={{ flex: 1 }}>
      {/* 상단 부서 전환 바 (개인전 + 단체전) */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.divBar}
        contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 10 }}
      >
        {activeStructures.map((str) => {
          const active = str.structureId === currentStructure.structureId;
          const isTeam = str.eventType === 'team';
          return (
            <TouchableOpacity
              key={str.structureId}
              style={[
                styles.divChip,
                active && (isTeam ? styles.divChipTeamOn : styles.divChipIndOn),
              ]}
              onPress={() => setSelectedStructureId(str.structureId)}
            >
              <Text style={[styles.divChipText, active && styles.divChipTextOn]}>
                [{isTeam ? '단체' : '개인'}] {str.name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {groups.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>
            [{currentStructure.name}]의 조편성 매칭이 아직 확정되지 않았습니다.{'\n'}
            운영자는 [구조화·매칭] 탭 2단계에서 조편성을 확정해 주세요.
          </Text>
        </View>
      ) : currentStructure.eventType === 'team' ? (
        <TeamTournamentBoardScreen
          db={db}
          tournamentId={tournament.id}
          tournament={tournament}
          structure={currentStructure}
          groups={groups}
          authUser={authUser}
          userRoleDoc={userRoleDoc}
          playerDB={playerDB}
          pinSession={pinSession}
          setPinSession={setPinSession}
          onPrintLeagueSheet={handlePrintTeamLeague}
          onPrintMatchOrder={handlePrintTeamOrder}
        />
      ) : (
        <View style={{ flex: 1 }}>
          {/* 개인전 부서 선택 시 기존 v9-1 리그전 / 토너먼트 전환 바 */}
          <View style={styles.indSubBar}>
            <TouchableOpacity
              style={[styles.indSubBtn, indStageTab === 'league' && styles.indSubBtnOn]}
              onPress={() => setIndStageTab('league')}
            >
              <Text style={[styles.indSubTxt, indStageTab === 'league' && styles.indSubTxtOn]}>
                🔄 개인전 예선 리그
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.indSubBtn, indStageTab === 'tournament' && styles.indSubBtnOn]}
              onPress={() => setIndStageTab('tournament')}
            >
              <Text style={[styles.indSubTxt, indStageTab === 'tournament' && styles.indSubTxtOn]}>
                🏆 개인전 본선 토너먼트
              </Text>
            </TouchableOpacity>
          </View>

          {indStageTab === 'league' && LegacyIndividualLeagueScreen ? (
            <LegacyIndividualLeagueScreen onBack={onBackToHub} />
          ) : LegacyIndividualBracketScreen ? (
            <LegacyIndividualBracketScreen onBack={onBackToHub} />
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyText}>개인전 화면을 불러올 수 없습니다.</Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  divBar: { maxHeight: 48, backgroundColor: '#F8FAFC', borderBottomWidth: 1, borderColor: '#E2E8F0' },
  divChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: '#CBD5E0', backgroundColor: '#FFF', marginRight: 6 },
  divChipIndOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  divChipTeamOn: { backgroundColor: '#7C3AED', borderColor: '#7C3AED' },
  divChipText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  divChipTextOn: { color: '#FFF', fontWeight: '700' },
  indSubBar: { flexDirection: 'row', backgroundColor: '#EFF6FF', padding: 6, gap: 6, borderBottomWidth: 1, borderColor: '#DBEAFE' },
  indSubBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: '#FFF', alignItems: 'center' },
  indSubBtnOn: { backgroundColor: '#2563EB' },
  indSubTxt: { fontSize: 12, fontWeight: '700', color: '#334155' },
  indSubTxtOn: { color: '#FFF' },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center', lineHeight: 20 },
});
