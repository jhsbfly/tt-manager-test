// appScreens.js — 사용 설명서, 공용 선수 관리 DB, 토너먼트(본선 대진) 및 리그전(조별 예선) 화면

import React, { useState, useEffect, useMemo, useCallback, useRef, useContext } from 'react';
import {
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  Alert,
  Platform,
  Keyboard
} from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import { db } from './firebaseConfig';
import {
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp
} from 'firebase/firestore';
import {
  showNotice,
  captureViewToImage,
  downloadImageOnWeb,
  printViewOnWeb,
  copyTextToClipboard,
  shareTextSafe,
  toSafeDocId,
  DEFAULT_CLUB_KEY,
  getDisplayClubName,
  normalizeName,
  normalizePlayerRecord,
  sanitizeDetailRating,
  extractNumber,
  sortPlayers,
  shuffleArray,
  getMatchKey,
  serializeRoundsForFirestore,
  deserializeRoundsFromFirestore,
  serializeTourneySessionsForFirestore,
  getColorForPlayer,
  calculateStandingsData,
  getStandardBracketOrder,
  TranslationContext,
  AuthContext,
  TournamentContext,
  styles,
  confirmAction
} from './appUtils';

// ==========================================
// 📖 화면 1: 앱 사용 설명서
// ==========================================
export function ManualScreen({ setScreen, onBack, goBack }) {
  const handleBack = onBack || goBack || (() => setScreen?.('Home'));
  const { t, lang, locale } = useContext(TranslationContext);
  const currentLocale = locale || lang || 'ko';

  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBack}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('manualTitle')}</Text>
        <View style={{ width: 50 }} />
      </View>
      <ScrollView contentContainerStyle={styles.manualContent} showsVerticalScrollIndicator={false}>
        <View style={styles.manualSection}>
          <Text style={styles.manualSectionTitle}>{t('manualSec1Title')}</Text>
          <View style={styles.manualBox}>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS1B1Title')}</Text> {t('manualS1B1Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS1B2Title')}</Text> {t('manualS1B2Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS1B3Title')}</Text> {t('manualS1B3Desc')}
            </Text>
          </View>
        </View>
        <View style={styles.manualSection}>
          <Text style={styles.manualSectionTitle}>{t('manualSec2Title')}</Text>
          <View style={styles.manualBox}>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS2B0Title')}</Text> {t('manualS2B0Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS2B1Title')}</Text> {t('manualS2B1Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS2B2Title')}</Text> {t('manualS2B2Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS2B3Title')}</Text> {t('manualS2B3Desc')}
            </Text>
          </View>
        </View>
        <View style={styles.manualSection}>
          <Text style={styles.manualSectionTitle}>{t('manualSec3Title')}</Text>
          <View style={styles.manualBox}>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS3B1Title')}</Text> {t('manualS3B1Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS3B2Title')}</Text> {t('manualS3B2Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS3B3Title')}</Text> {t('manualS3B3Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS3B4Title')}</Text> {t('manualS3B4Desc')}
            </Text>
          </View>
        </View>

        <View style={styles.manualSection}>
          <Text style={[styles.manualSectionTitle, { color: '#EA4335', borderColor: '#EA4335' }]}>
            {t('manualSec4Title')}
          </Text>
          <View style={[styles.manualBox, { borderColor: '#fdeeea', backgroundColor: '#fffcfb' }]}>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS4B1Title')}</Text> {t('manualS4B1Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={[styles.boldText, { color: '#EA4335' }]}>{t('manualS4B2Title')}</Text>{' '}
              {t('manualS4B2Desc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={[styles.boldText, { color: '#00695C' }]}>{t('manualS4ScorerTitle')}</Text>{' '}
              {t('manualS4ScorerDesc')}
            </Text>
            <Text style={styles.manualText}>
              - <Text style={styles.boldText}>{t('manualS4B3Title')}</Text> {t('manualS4B3Desc')}
            </Text>
            <Text style={styles.manualText}>
              -{' '}
              <Text style={[styles.boldText, { color: '#B91C1C' }]}>
                {currentLocale === 'en'
                  ? '[Bracket Lock & Permanent Preservation]'
                  : '[대진표 잠금 보호 및 영구 보존]'}
              </Text>{' '}
              {currentLocale === 'en'
                ? 'Admins can lock completed League or Tournament brackets to prevent accidental score changes, resets, or seed edits, saving a permanent snapshot.'
                : '운영자는 리그전(조별) 및 토너먼트(부서별) 대진표를 잠금 설정하여 실수로 인한 점수 수정·초기화·재편성을 원천 차단하고 대진 기록을 영구 보존할 수 있습니다.'}
            </Text>
          </View>
        </View>

        <View style={{ marginTop: 20, alignItems: 'center', paddingBottom: 20 }}>
          <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#1A73E8', textAlign: 'center' }}>
            {currentLocale === 'en'
              ? 'Created by: Gyuam TT Club Cheongmasanseong, Buyeo-gun, South Korea'
              : '만든이: 대한민국 충청남도 부여군 규암탁구동호회 청마산성'}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

// ==========================================
// 👥 화면 2: 전체 대회 공용 선수 관리 DB
// ==========================================
export function PlayerManagerScreen(props) {
  const { t } = useContext(TranslationContext);
  const authCtx = useContext(AuthContext) || {};
  const tourneyCtx = useContext(TournamentContext) || {};

  // 권한 판별 (운영자 이상만 세부 부수 열람 및 DB 편집 가능)
  const userRole = props.userRole ?? authCtx.userRole ?? 'spectator';
  const isSuperAdmin = props.isSuperAdmin ?? authCtx.isSuperAdmin ?? userRole === 'superAdmin';
  const isAdmin = props.isAdmin ?? authCtx.isAdmin ?? (userRole === 'admin' || isSuperAdmin);
  const canManage = isSuperAdmin || isAdmin;

  // 전역 선수 DB 및 클럽 상태 연결 (props 및 Context 양쪽 모두 호환)
  const rawPlayers = props.globalPlayers ?? props.players ?? tourneyCtx.globalPlayers ?? [];
  const setGlobalPlayers = props.setGlobalPlayers ?? props.onUpdatePlayers ?? tourneyCtx.setGlobalPlayers;
  const rawClubs = props.globalClubs ?? props.clubs ?? tourneyCtx.globalClubs ?? [];
  const setGlobalClubs = props.setGlobalClubs ?? props.onUpdateClubs ?? tourneyCtx.setGlobalClubs;
  const onRenameGlobalPlayer = props.onRenameGlobalPlayer ?? tourneyCtx.onRenameGlobalPlayer;
  const onBack = props.onBack ?? props.goBack;

  // 기존 선수 데이터 정규화 ({ name, club, teamName, detailRating, note })
  const normalizedPlayers = useMemo(() => {
    return sortPlayers((rawPlayers || []).map(normalizePlayerRecord).filter((p) => p.name));
  }, [rawPlayers]);

  // 전체 클럽 목록 정리 (기본클럽 항상 맨 앞 배치)
  const allClubs = useMemo(() => {
    const set = new Set([DEFAULT_CLUB_KEY]);
    (rawClubs || []).forEach((c) => {
      if (c && c.trim()) set.add(c.trim());
    });
    normalizedPlayers.forEach((p) => {
      if (p.club && p.club.trim()) set.add(p.club.trim());
    });
    return Array.from(set);
  }, [rawClubs, normalizedPlayers]);

  const [selectedClub, setSelectedClub] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // 새 선수 등록 / 수정 공용 모달 상태
  const [playerModalVisible, setPlayerModalVisible] = useState(false);
  const [editingTarget, setEditingTarget] = useState(null); // null이면 신규 등록, 객체면 수정
  const [inputName, setInputName] = useState('');
  const [inputClub, setInputClub] = useState('');
  const [inputTeamName, setInputTeamName] = useState('');
  const [inputDetailRating, setInputDetailRating] = useState('');
  const [inputNote, setInputNote] = useState('');

  // 클럽 추가 / 일괄 추가 / 내보내기 모달 상태
  const [clubModalVisible, setClubModalVisible] = useState(false);
  const [newClubName, setNewClubName] = useState('');
  const [pasteModalVisible, setPasteModalVisible] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [exportModalVisible, setExportModalVisible] = useState(false);

  // 탭 및 검색어 필터링된 선수 목록
  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedPlayers.filter((p) => {
      if (selectedClub !== 'ALL' && p.club !== selectedClub) return false;
      if (!q) return true;
      const clubLabel = getDisplayClubName(p.club, t).toLowerCase();
      const matchBasic =
        p.name.toLowerCase().includes(q) ||
        clubLabel.includes(q) ||
        (p.teamName && p.teamName.toLowerCase().includes(q)) ||
        (p.note && p.note.toLowerCase().includes(q));
      const matchSecret = canManage && p.detailRating && p.detailRating.toLowerCase().includes(q);
      return matchBasic || matchSecret;
    });
  }, [normalizedPlayers, selectedClub, searchQuery, canManage, t]);

  // 현재 이름에서 숫자(부수) 추출 (예: '정하승7' -> '7')
  const detectedBaseDivision = useMemo(() => {
    const m = inputName.match(/\d+/);
    return m ? m[0].slice(0, 2) : '';
  }, [inputName]);

  // 새 선수 등록 창 열기
  const openCreatePlayerModal = () => {
    if (!canManage) return;
    setEditingTarget(null);
    setInputName('');
    setInputClub(
      selectedClub !== 'ALL' && selectedClub !== DEFAULT_CLUB_KEY ? selectedClub : ''
    );
    setInputTeamName('');
    setInputDetailRating('');
    setInputNote('');
    setPlayerModalVisible(true);
  };

  // 기존 선수 수정 창 열기
  const openEditPlayerModal = (player) => {
    if (!canManage) return;
    setEditingTarget(player);
    setInputName(player.name);
    setInputClub(player.club === DEFAULT_CLUB_KEY ? '' : player.club);
    setInputTeamName(player.teamName || '');
    setInputDetailRating(player.detailRating || '');
    setInputNote(player.note || '');
    setPlayerModalVisible(true);
  };

  // 선수 등록 또는 수정 저장 처리
  const handleSavePlayerModal = async () => {
    const trimmedName = inputName.trim();
    if (!trimmedName) {
      showNotice(t('notice'), t('enterName'));
      return;
    }

    const finalClub = inputClub.trim() || DEFAULT_CLUB_KEY;
    const finalTeam = inputTeamName.trim();
    const finalDetailRating = canManage
      ? sanitizeDetailRating(inputDetailRating)
      : editingTarget?.detailRating || '';
    const finalNote = inputNote.trim();

    // 중복 이름 검사 (수정 중인 본인 제외)
    const isDuplicate = normalizedPlayers.some((p) => {
      if (editingTarget && normalizeName(p.name) === normalizeName(editingTarget.name)) {
        return false;
      }
      return normalizeName(p.name) === normalizeName(trimmedName);
    });

    if (isDuplicate) {
      showNotice(t('notice'), t('alreadyRegistered'));
      return;
    }

    // 새 클럽명이 입력된 경우 클럽 목록에도 자동 추가
    if (finalClub !== DEFAULT_CLUB_KEY && !allClubs.includes(finalClub) && setGlobalClubs) {
      await setGlobalClubs([...allClubs.filter((c) => c !== DEFAULT_CLUB_KEY), finalClub]);
    }

    const updatedRecord = {
      name: trimmedName,
      club: finalClub,
      teamName: finalTeam,
      detailRating: finalDetailRating,
      note: finalNote
    };

    let nextList;
    if (editingTarget) {
      nextList = normalizedPlayers.map((p) =>
        normalizeName(p.name) === normalizeName(editingTarget.name) ? updatedRecord : p
      );
    } else {
      nextList = [...normalizedPlayers, updatedRecord];
    }

    if (setGlobalPlayers) {
      await setGlobalPlayers(sortPlayers(nextList));
    }

    // 이름(부수)이나 클럽 변경 시 전체 대회 대진표·참가 명단에도 자동 동기화
    if (
      editingTarget &&
      onRenameGlobalPlayer &&
      (editingTarget.name !== trimmedName || editingTarget.club !== finalClub)
    ) {
      await onRenameGlobalPlayer(editingTarget.name, trimmedName, finalClub);
    }

    setPlayerModalVisible(false);
  };

  // 개별 선수 삭제
  const handleDeletePlayer = (player) => {
    if (!canManage) return;
    confirmAction(
      t('delete'),
      `[${getDisplayClubName(player.club, t)}] ${player.name} 선수를 DB에서 삭제하시겠습니까?`,
      () => {
        if (setGlobalPlayers) {
          setGlobalPlayers(
            normalizedPlayers.filter((p) => normalizeName(p.name) !== normalizeName(player.name))
          );
        }
      },
      t('delete'),
      t('cancel')
    );
  };

  // 새 클럽 추가
  const handleAddClub = () => {
    const trimmed = newClubName.trim();
    if (!trimmed) return;
    if (!allClubs.includes(trimmed) && setGlobalClubs) {
      setGlobalClubs([...allClubs.filter((c) => c !== DEFAULT_CLUB_KEY), trimmed]);
    }
    setSelectedClub(trimmed);
    setNewClubName('');
    setClubModalVisible(false);
    showNotice(t('notice'), t('clubCreateHint'));
  };

  // 선택된 클럽 삭제
  const handleDeleteCurrentClub = () => {
    if (!canManage || selectedClub === 'ALL' || selectedClub === DEFAULT_CLUB_KEY) return;
    const clubPlayers = normalizedPlayers.filter((p) => p.club === selectedClub);
    confirmAction(
      t('delClubTitle'),
      t('delClubMsg')
        .replace('{club}', selectedClub)
        .replace('{count}', String(clubPlayers.length)),
      () => {
        if (setGlobalPlayers) {
          setGlobalPlayers(normalizedPlayers.filter((p) => p.club !== selectedClub));
        }
        if (setGlobalClubs) {
          setGlobalClubs(allClubs.filter((c) => c !== DEFAULT_CLUB_KEY && c !== selectedClub));
        }
        setSelectedClub('ALL');
      },
      t('delete'),
      t('cancel')
    );
  };

  // 명단 텍스트 일괄 추가
  const handleBulkPaste = () => {
    const targetClub = selectedClub === 'ALL' ? DEFAULT_CLUB_KEY : selectedClub;
    const tokens = pasteText
      .split(/[\n,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (tokens.length === 0) {
      showNotice(t('notice'), t('noPlayerImport'));
      return;
    }

    const existingSet = new Set(normalizedPlayers.map((p) => normalizeName(p.name)));
    const newRecords = [];
    tokens.forEach((rawName) => {
      const norm = normalizeName(rawName);
      if (norm && !existingSet.has(norm)) {
        existingSet.add(norm);
        newRecords.push(normalizePlayerRecord({ name: rawName, club: targetClub }));
      }
    });

    if (newRecords.length === 0) {
      showNotice(t('notice'), t('alreadyRegistered'));
      return;
    }

    confirmAction(
      t('importConfirmTitle'),
      t('importConfirmMsg')
        .replace('{count}', String(newRecords.length))
        .replace('{club}', getDisplayClubName(targetClub, t)),
      () => {
        if (setGlobalPlayers) {
          setGlobalPlayers(sortPlayers([...normalizedPlayers, ...newRecords]));
        }
        setPasteText('');
        setPasteModalVisible(false);
      },
      t('addBtn'),
      t('cancel')
    );
  };

  // 클립보드 내보내기 (운영자 전용 세부 부수는 외부 유출 방지를 위해 제외)
  const handleExportList = async (targetClubKey) => {
    const list =
      targetClubKey === 'ALL'
        ? normalizedPlayers
        : normalizedPlayers.filter((p) => p.club === targetClubKey);

    if (list.length === 0) {
      showNotice(t('notice'), t('noPlayersToExport'));
      return;
    }

    const formatted = list
      .map((p) => (p.teamName ? `${p.name}(${p.teamName})` : p.name))
      .join(', ');

    try {
      await copyTextToClipboard(formatted);
      setExportModalVisible(false);
      showNotice(t('exportSuccess'), t('exportSuccessMsg'));
    } catch (e) {
      showNotice(t('error'), '클립보드 복사에 실패했습니다: ' + (e?.message || ''));
    }
  };

  const activeTargetClubLabel = getDisplayClubName(
    selectedClub === 'ALL' ? DEFAULT_CLUB_KEY : selectedClub,
    t
  );

  return (
    <View style={styles.screenContainer}>
      {/* 상단 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('playerManagerTitle')}</Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {canManage && (
            <TouchableOpacity
              style={styles.headerActionBtn}
              onPress={() => setClubModalVisible(true)}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>
                {t('addClubBtn')}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.headerActionBtn}
            onPress={() => setExportModalVisible(true)}
          >
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>
              {t('export')}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={{ flex: 1, padding: 14 }} contentContainerStyle={{ paddingBottom: 40 }}>
        {/* 클럽 탭 영역 */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginBottom: 12 }}
          contentContainerStyle={{ alignItems: 'center', paddingVertical: 2 }}
        >
          <TouchableOpacity
            style={[styles.clubTab, selectedClub === 'ALL' && styles.clubTabActive]}
            onPress={() => setSelectedClub('ALL')}
          >
            <Text style={[styles.clubTabText, selectedClub === 'ALL' && styles.clubTabTextActive]}>
              {t('all')} ({normalizedPlayers.length})
            </Text>
          </TouchableOpacity>

          {allClubs.map((clubKey) => {
            const count = normalizedPlayers.filter((p) => p.club === clubKey).length;
            const active = selectedClub === clubKey;
            return (
              <TouchableOpacity
                key={clubKey}
                style={[styles.clubTab, active && styles.clubTabActive]}
                onPress={() => setSelectedClub(clubKey)}
              >
                <Text style={[styles.clubTabText, active && styles.clubTabTextActive]}>
                  {getDisplayClubName(clubKey, t)} ({count})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* 운영자 전용 상단 액션 바: [+ 새 선수 등록] 새 창 열기 + [일괄 추가] */}
        {canManage && (
          <View style={{ marginBottom: 12 }}>
            <Text style={styles.addingToClubHint}>
              {t('addingToClubHint').replace('{club}', activeTargetClubLabel)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 2, paddingVertical: 13 }]}
                onPress={openCreatePlayerModal}
              >
                <Text style={[styles.genBtnText, { fontSize: 15 }]}>
                  {t('newPlayerModalBtn')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.genBtn,
                  { flex: 1, paddingVertical: 13, backgroundColor: '#34A853' }
                ]}
                onPress={() => setPasteModalVisible(true)}
              >
                <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('import')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* 검색창 및 총 인원 표시 */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            marginBottom: 12
          }}
        >
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: '#fff',
              borderWidth: 1,
              borderColor: '#ddd',
              borderRadius: 10,
              paddingHorizontal: 12,
              minHeight: 42
            }}
          >
            <Text style={{ fontSize: 14, marginRight: 6 }}>🔍</Text>
            <TextInput
              style={{ flex: 1, fontSize: 14, color: '#333', paddingVertical: 8 }}
              placeholder={t('searchPlayerPlaceholder')}
              placeholderTextColor="#999"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Text style={{ fontSize: 12, color: '#888', fontWeight: 'bold' }}>
                  {t('clearSearch')}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#555' }}>
            {t('registeredCount').replace('{count}', String(filteredPlayers.length))}
          </Text>

          {canManage && selectedClub !== 'ALL' && selectedClub !== DEFAULT_CLUB_KEY && (
            <TouchableOpacity
              style={{
                paddingVertical: 8,
                paddingHorizontal: 10,
                borderRadius: 8,
                backgroundColor: '#FDECEA',
                borderWidth: 1,
                borderColor: '#F5C2C7'
              }}
              onPress={handleDeleteCurrentClub}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#D93025' }}>
                {t('deleteClubBtn')}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* 선수 목록 리스트 */}
        {filteredPlayers.length === 0 ? (
          <View style={[styles.cardBox, { alignItems: 'center', paddingVertical: 30 }]}>
            <Text style={{ color: '#888', fontSize: 14 }}>
              {searchQuery.trim()
                ? t('noSearchResults').replace('{query}', searchQuery.trim())
                : t('noPlayersInClub')}
            </Text>
          </View>
        ) : (
          filteredPlayers.map((player, idx) => (
            <View key={`${player.name}_${idx}`} style={styles.playerDbCard}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: 13, color: '#888', width: 26 }}>{idx + 1}.</Text>

                  {/* 소속 클럽 배지 */}
                  <View
                    style={{
                      backgroundColor: '#f1f3f4',
                      paddingVertical: 3,
                      paddingHorizontal: 8,
                      borderRadius: 6
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#555' }}>
                      {getDisplayClubName(player.club, t)}
                    </Text>
                  </View>

                  {/* 이름 및 부수 */}
                  <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#222' }}>
                    {player.name}
                  </Text>

                  {/* 팀명 배지 (입력된 경우) */}
                  {Boolean(player.teamName) && (
                    <View style={styles.teamBadge}>
                      <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#7B1FA2' }}>
                        {player.teamName}
                      </Text>
                    </View>
                  )}

                  {/* 세부 부수 배지 (운영자 이상에게만 노출) */}
                  {canManage && Boolean(player.detailRating) && (
                    <View style={styles.ratingSecretBadge}>
                      <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#E65100' }}>
                        세부 {player.detailRating}
                      </Text>
                    </View>
                  )}
                </View>

                {/* 비고 메모 (입력된 경우) */}
                {Boolean(player.note) && (
                  <Text
                    style={{
                      fontSize: 12,
                      color: '#666',
                      marginTop: 4,
                      marginLeft: 32
                    }}
                  >
                    📝 {player.note}
                  </Text>
                )}
              </View>

              {/* 수정 / 삭제 버튼 (운영자 이상) */}
              {canManage && (
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity
                    style={{
                      paddingVertical: 6,
                      paddingHorizontal: 11,
                      borderRadius: 6,
                      backgroundColor: '#eef4fd',
                      borderWidth: 1,
                      borderColor: '#c6dafc'
                    }}
                    onPress={() => openEditPlayerModal(player)}
                  >
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>
                      {t('edit')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{
                      paddingVertical: 6,
                      paddingHorizontal: 11,
                      borderRadius: 6,
                      backgroundColor: '#FDECEA',
                      borderWidth: 1,
                      borderColor: '#f5c2c7'
                    }}
                    onPress={() => handleDeletePlayer(player)}
                  >
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#D93025' }}>
                      {t('delete')}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ))
        )}
      </ScrollView>

      {/* ======================================================== */}
      {/* 새 선수 등록 / 수정 전용 모달 (새 창 입력) */}
      {/* ======================================================== */}
      <Modal
        visible={playerModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPlayerModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { maxHeight: '88%', padding: 20 }]}>
            <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#222', marginBottom: 6 }}>
              {editingTarget ? t('editPlayerTitle') : t('newPlayerModalBtn')}
            </Text>
            {editingTarget && (
              <Text style={{ fontSize: 12, color: '#666', marginBottom: 12 }}>
                {t('editPlayerDesc')}
              </Text>
            )}

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={{ marginBottom: 12 }}
            >
              {/* 실시간 미리보기 */}
              <View
                style={{
                  backgroundColor: '#eef4fd',
                  padding: 10,
                  borderRadius: 8,
                  marginBottom: 14,
                  borderWidth: 1,
                  borderColor: '#d2e3fc'
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1A73E8' }}>
                  {t('previewDisplayName')
                    .replace('{club}', inputClub.trim() || t('defaultClub'))
                    .replace('{name}', inputName.trim() || '홍길동7')}
                  {inputTeamName.trim() ? ` · [${inputTeamName.trim()}]` : ''}
                  {canManage && inputDetailRating.trim() ? ` (세부 ${inputDetailRating.trim()})` : ''}
                </Text>
              </View>

              {/* 1. 이름과 부수 */}
              <Text style={styles.fieldLabel}>{t('playerNameLabel')} *</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 14 }]}
                placeholder={t('playerNamePlaceholder')}
                placeholderTextColor="#999"
                value={inputName}
                onChangeText={setInputName}
              />

              {/* 2. 소속 클럽 (기존 클럽 빠른 선택 + 직접 입력) */}
              <Text style={styles.fieldLabel}>{t('playerClubLabel')}</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: 8 }}
              >
                {allClubs.map((cKey) => {
                  const label = getDisplayClubName(cKey, t);
                  const isCurrent =
                    (cKey === DEFAULT_CLUB_KEY && !inputClub.trim()) || inputClub.trim() === cKey;
                  return (
                    <TouchableOpacity
                      key={cKey}
                      style={[
                        styles.smallTag,
                        isCurrent && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }
                      ]}
                      onPress={() => setInputClub(cKey === DEFAULT_CLUB_KEY ? '' : cKey)}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: 'bold',
                          color: isCurrent ? '#fff' : '#444'
                        }}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 14 }]}
                placeholder={t('playerClubPlaceholder')}
                placeholderTextColor="#999"
                value={inputClub}
                onChangeText={setInputClub}
              />

              {/* 3. 팀명 (단체전 구분) */}
              <Text style={styles.fieldLabel}>{t('playerTeamLabel')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 14 }]}
                placeholder={t('playerTeamPlaceholder')}
                placeholderTextColor="#999"
                value={inputTeamName}
                onChangeText={setInputTeamName}
              />

              {/* 4. 세부 부수 조정 (부수.0 ~ 부수.9 · 운영자 이상 전용 열람) */}
              {canManage && (
                <View
                  style={{
                    backgroundColor: '#FFF8E1',
                    borderWidth: 1,
                    borderColor: '#FFE082',
                    borderRadius: 10,
                    padding: 12,
                    marginBottom: 14
                  }}
                >
                  <Text style={[styles.fieldLabel, { color: '#E65100' }]}>
                    🔒 {t('playerDetailRatingLabel')}
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        flex: 0,
                        marginRight: 0,
                        marginBottom: 8,
                        backgroundColor: '#fff',
                        borderColor: '#FB8C00'
                      }
                    ]}
                    placeholder={t('playerDetailRatingPlaceholder')}
                    placeholderTextColor="#999"
                    keyboardType="decimal-pad"
                    value={inputDetailRating}
                    onChangeText={(txt) => setInputDetailRating(sanitizeDetailRating(txt))}
                  />
                  {/* 원터치 소수점(.0 ~ .9) 선택 버튼 */}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
                    {['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((dec) => {
                      const base =
                        inputDetailRating.split('.')[0] || detectedBaseDivision || '7';
                      const candidate = `${base}.${dec}`;
                      const selected = inputDetailRating === candidate;
                      return (
                        <TouchableOpacity
                          key={dec}
                          style={{
                            paddingVertical: 5,
                            paddingHorizontal: 9,
                            borderRadius: 6,
                            backgroundColor: selected ? '#FB8C00' : '#fff',
                            borderWidth: 1,
                            borderColor: '#FFB74D'
                          }}
                          onPress={() => setInputDetailRating(candidate)}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: 'bold',
                              color: selected ? '#fff' : '#E65100'
                            }}
                          >
                            {candidate}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                    {Boolean(inputDetailRating) && (
                      <TouchableOpacity
                        style={{
                          paddingVertical: 5,
                          paddingHorizontal: 9,
                          borderRadius: 6,
                          backgroundColor: '#eee'
                        }}
                        onPress={() => setInputDetailRating('')}
                      >
                        <Text style={{ fontSize: 12, color: '#555' }}>지움</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )}

              {/* 5. 비고 */}
              <Text style={styles.fieldLabel}>{t('playerNoteLabel')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 6 }]}
                placeholder={t('playerNotePlaceholder')}
                placeholderTextColor="#999"
                value={inputNote}
                onChangeText={setInputNote}
              />
            </ScrollView>

            {/* 하단 저장 / 취소 버튼 */}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={[
                  styles.genBtn,
                  { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12 }
                ]}
                onPress={() => setPlayerModalVisible(false)}
              >
                <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                  {t('cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 2, paddingVertical: 12 }]}
                onPress={handleSavePlayerModal}
              >
                <Text style={[styles.genBtnText, { fontSize: 15 }]}>
                  {editingTarget ? t('saveChanges') : t('addBtn')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 새 클럽 추가 모달 */}
      <Modal
        visible={clubModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setClubModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modalBox}>
            <Text style={{ fontSize: 17, fontWeight: 'bold', marginBottom: 12 }}>
              {t('newClubTitle')}
            </Text>
            <TextInput
              style={[styles.input, { flex: 0, marginRight: 0, marginBottom: 16 }]}
              placeholder={t('clubNamePlaceholder')}
              value={newClubName}
              onChangeText={setNewClubName}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12 }]}
                onPress={() => setClubModalVisible(false)}
              >
                <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                  {t('cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, paddingVertical: 12 }]}
                onPress={handleAddClub}
              >
                <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('add')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 일괄 추가 모달 */}
      <Modal
        visible={pasteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPasteModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modalBox}>
            <Text style={{ fontSize: 17, fontWeight: 'bold', marginBottom: 8 }}>
              {t('pasteModalTitle')} ({activeTargetClubLabel})
            </Text>
            <Text style={{ fontSize: 12, color: '#666', lineHeight: 18, marginBottom: 12 }}>
              {t('pasteModalDesc')}
            </Text>
            <TextInput
              style={[styles.textAreaInput, { minHeight: 120 }]}
              multiline
              placeholder={t('pastePlaceholder')}
              value={pasteText}
              onChangeText={setPasteText}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, backgroundColor: '#e0e0e0', paddingVertical: 12 }]}
                onPress={() => setPasteModalVisible(false)}
              >
                <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                  {t('cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 2, backgroundColor: '#34A853', paddingVertical: 12 }]}
                onPress={handleBulkPaste}
              >
                <Text style={[styles.genBtnText, { fontSize: 14 }]}>{t('addBtn')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 내보내기 모달 */}
      <Modal
        visible={exportModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setExportModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modalBox}>
            <Text style={{ fontSize: 17, fontWeight: 'bold', marginBottom: 12 }}>
              {t('exportSelectTitle')}
            </Text>
            <ScrollView style={{ maxHeight: 280 }}>
              <TouchableOpacity
                style={styles.exportListItem}
                onPress={() => handleExportList('ALL')}
              >
                <Text style={styles.exportListText}>
                  📋 {t('exportAllPlayers')} ({normalizedPlayers.length}명)
                </Text>
              </TouchableOpacity>
              {allClubs.map((cKey) => {
                const cnt = normalizedPlayers.filter((p) => p.club === cKey).length;
                return (
                  <TouchableOpacity
                    key={cKey}
                    style={styles.exportListItem}
                    onPress={() => handleExportList(cKey)}
                  >
                    <Text style={styles.exportListText}>
                      🏢 {getDisplayClubName(cKey, t)} ({cnt}명)
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              style={[
                styles.genBtn,
                { backgroundColor: '#e0e0e0', paddingVertical: 12, marginTop: 12 }
              ]}
              onPress={() => setExportModalVisible(false)}
            >
              <Text style={[styles.genBtnText, { color: '#333', fontSize: 14 }]}>
                {t('close')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ==========================================
// 🏆 화면 3: 토너먼트 (본선 대진)
// ==========================================
const TournamentMatchCard = React.memo(({ m, rIdx, mIdx, isFinal, canScore, onSelect }) => {
  const { t } = useContext(TranslationContext);
  if (!m || (m.p1 === 'BYE' && m.p2 === 'BYE')) {
    return <View style={[styles.matchWrapper, { opacity: 0 }]} />;
  }

  const p1Display = m.p1 === 'WAITING' ? t('waiting') : m.p1 === 'BYE' ? t('bye') : m.p1;
  const p2Display = m.p2 === 'WAITING' ? t('waiting') : m.p2 === 'BYE' ? t('bye') : m.p2;
  const isDisabled = !canScore || m.p1 === 'WAITING' || m.p2 === 'WAITING' || m.p1 === 'BYE' || m.p2 === 'BYE';

  return (
    <View style={styles.matchWrapper}>
      <TouchableOpacity
        style={[styles.treeMatchCard, m.winner && { borderColor: '#34A853' }]}
        disabled={isDisabled}
        onPress={() => onSelect(rIdx, mIdx, m)}
      >
        <View style={[styles.playerSlot, m.winner === m.p1 && styles.winnerSlot]}>
          <Text
            numberOfLines={1}
            style={[styles.treePlayerText, m.winner === m.p1 && { color: '#fff', fontWeight: 'bold' }]}
          >
            {p1Display}
          </Text>
        </View>
        <View style={styles.treeDivider} />
        <View style={[styles.playerSlot, m.winner === m.p2 && styles.winnerSlot]}>
          <Text
            numberOfLines={1}
            style={[styles.treePlayerText, m.winner === m.p2 && { color: '#fff', fontWeight: 'bold' }]}
          >
            {p2Display}
          </Text>
        </View>
      </TouchableOpacity>
      {!isFinal && <View style={styles.connectorLine} />}
    </View>
  );
});

export function TournamentScreen({ setScreen, onBack, goBack }) {
  const handleBack = onBack || goBack || (() => setScreen?.('Home'));
  const { t } = useContext(TranslationContext);
  const { isAdmin, isScorer, canScore, activeTourneyId } = useContext(AuthContext);
  const {
    globalPlayers,
    leagueSessions,
    tourneySessions,
    updateTourneySessions,
    rankingSystem
  } = useContext(TournamentContext);

  const [activeSessionId, setActiveSessionId] = useState('t1');
  const [viewMode, setViewMode] = useState('auto'); // 'auto' | 'setup' | 'bracket'
  const [syncStatus, setSyncStatus] = useState('saved'); // 'saving' | 'saved' | 'error'
  const [liveBracketDoc, setLiveBracketDoc] = useState(null);

  // 새 부서 추가 모달
  const [showAddDivModal, setShowAddDivModal] = useState(false);
  const [newDivName, setNewDivName] = useState('');

  // 승자 선택 및 1:1 기록지 모달
  const [selectedMatchInfo, setSelectedMatchInfo] = useState(null);
  const [isTourneySaveModal, setIsTourneySaveModal] = useState(false);

  const bracketCaptureRef = useRef(null);
  const scorecardCaptureRef = useRef(null);

  const sessions = Array.isArray(tourneySessions) ? tourneySessions : [];
  const baseActiveSession = useMemo(() => {
    if (sessions.length === 0) return null;
    return sessions.find((s) => s.id === activeSessionId) || sessions[0];
  }, [sessions, activeSessionId]);

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  // 관전 화면 및 다중 기기 실시간 동기화를 위한 부서 서브컬렉션 구독 (tournaments/{id}/brackets/{safeDivisionKey})
  useEffect(() => {
    if (!activeTourneyId || !baseActiveSession?.name) {
      setLiveBracketDoc(null);
      return;
    }
    const divisionKey = baseActiveSession.name;
    const unsub = onSnapshot(
      doc(db, 'tournaments', activeTourneyId, 'brackets', toSafeDocId(divisionKey)),
      (snap) => {
        if (snap.exists()) {
          setLiveBracketDoc(snap.data());
        } else {
          setLiveBracketDoc(null);
        }
      },
      () => {
        setLiveBracketDoc(null);
      }
    );
    return () => unsub();
  }, [activeTourneyId, baseActiveSession?.name]);

  // 메인 문서(tourneySessions)와 서브컬렉션(brackets/{division}) 병합하여 최신 라운드 보장
  const activeSession = useMemo(() => {
    if (!baseActiveSession) return null;
    const baseRounds = deserializeRoundsFromFirestore(baseActiveSession.rounds, baseActiveSession.roundsMap);
    if (
      liveBracketDoc &&
      liveBracketDoc.division === baseActiveSession.name &&
      liveBracketDoc.isCreated !== false
    ) {
      const subRounds = deserializeRoundsFromFirestore(liveBracketDoc.rounds, liveBracketDoc.roundsMap);
      if (subRounds.length > 0 && baseRounds.length === 0) {
        return {
          ...baseActiveSession,
          size: liveBracketDoc.size || baseActiveSession.size,
          entryList: Array.isArray(liveBracketDoc.entryList) ? liveBracketDoc.entryList : baseActiveSession.entryList,
          rounds: subRounds,
          isActive: true,
          isLocked: true
        };
      }
    }
    return {
      ...baseActiveSession,
      rounds: baseRounds
    };
  }, [baseActiveSession, liveBracketDoc]);

  const activeRounds = activeSession?.rounds || [];
  const hasBracket = activeRounds.length > 0;
  const isLocked = Boolean(activeSession?.isLocked || hasBracket);

  // 실제 표시 화면 결정 (비관리자 또는 대진표 생성 완료 시 기본적으로 대진표 화면 표시)
  const effectiveView = useMemo(() => {
    if (!isAdmin) return 'bracket';
    if (viewMode === 'setup') return 'setup';
    if (viewMode === 'bracket') return 'bracket';
    return hasBracket ? 'bracket' : 'setup';
  }, [isAdmin, viewMode, hasBracket]);

  const allPlayerNames = useMemo(() => {
    return sortPlayers(globalPlayers || []).map((p) => (typeof p === 'string' ? p : p.name));
  }, [globalPlayers]);

  // Firestore 이중 자동 저장 헬퍼 (tournaments/{id} + tournaments/{id}/brackets/{safeDivision})
  const saveTournamentBracket = useCallback(
    async (nextAllSessions, targetSession) => {
      if (!canScore || !activeTourneyId || !targetSession) return;
      setSyncStatus('saving');
      try {
        const division = targetSession.name;
        const roundsArr = deserializeRoundsFromFirestore(targetSession.rounds, targetSession.roundsMap);
        const hasRounds = roundsArr.length > 0;
        const serializedSessions = serializeTourneySessionsForFirestore(nextAllSessions);

        await Promise.all([
          setDoc(
            doc(db, 'tournaments', activeTourneyId),
            {
              tourneySessions: serializedSessions,
              updatedAt: serverTimestamp()
            },
            { merge: true }
          ),
          setDoc(doc(db, 'tournaments', activeTourneyId, 'brackets', toSafeDocId(division)), {
            division,
            sessionId: targetSession.id,
            size: targetSession.size || 4,
            entryList: targetSession.entryList || [],
            roundsMap: hasRounds ? serializeRoundsForFirestore(roundsArr) : {},
            isCreated: hasRounds,
            isActive: hasRounds,
            isLocked: hasRounds,
            updatedAt: serverTimestamp()
          })
        ]);
        setSyncStatus('saved');
      } catch (e) {
        console.error('Tournament bracket auto-save error:', e);
        setSyncStatus('error');
      }
    },
    [canScore, activeTourneyId]
  );

  // 특정 세션 업데이트 헬퍼
  const updateSingleTourneySession = useCallback(
    (sessionId, updaterFn, persistToSubdoc = true) => {
      if (!sessionId) return;
      let updatedTarget = null;
      const nextSessions = sessions.map((s) => {
        if (s.id !== sessionId) return s;
        const nextObj = typeof updaterFn === 'function' ? updaterFn(s) : { ...s, ...updaterFn };
        updatedTarget = nextObj;
        return nextObj;
      });
      if (persistToSubdoc && updatedTarget) {
        saveTournamentBracket(nextSessions, updatedTarget);
      } else {
        updateTourneySessions(nextSessions);
      }
    },
    [sessions, updateTourneySessions, saveTournamentBracket]
  );

  // 수동 동기화 확인 버튼
  const handleManualSync = () => {
    if (!activeSession) return;
    saveTournamentBracket(sessions, activeSession);
    showNotice(t('notice'), t('saveProgressMsg'));
  };

  // 새 부서(토너먼트 탭) 추가
  const handleAddDivision = () => {
    if (!isAdmin) return;
    const trimmed = newDivName.trim();
    if (!trimmed) {
      showNotice(t('notice'), t('enterName'));
      return;
    }
    const newId = `t_${Date.now()}`;
    const newSession = {
      id: newId,
      name: trimmed,
      isActive: false,
      isLocked: false,
      importMode: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 4,
      entryList: [],
      rounds: [],
      roundsMap: {}
    };
    const nextSessions = [...sessions, newSession];
    updateTourneySessions(nextSessions);
    setActiveSessionId(newId);
    setViewMode('setup');
    setNewDivName('');
    setShowAddDivModal(false);
  };

  // 부서 삭제 (서브컬렉션 brackets/{division} 포함 정리)
  const handleDeleteDivision = (targetSession) => {
    if (!isAdmin || !targetSession || sessions.length <= 1) return;
    if (
      targetSession.isLocked ||
      deserializeRoundsFromFirestore(targetSession.rounds, targetSession.roundsMap).length > 0
    ) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    const doDeleteDiv = async () => {
      const remaining = sessions.filter((s) => s.id !== targetSession.id);
      updateTourneySessions(remaining);
      if (activeSessionId === targetSession.id && remaining.length > 0) {
        setActiveSessionId(remaining[0].id);
      }
      if (activeTourneyId && targetSession.name) {
        deleteDoc(
          doc(db, 'tournaments', activeTourneyId, 'brackets', toSafeDocId(targetSession.name))
        ).catch(() => {});
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`[${targetSession.name}] 부서를 삭제하시겠습니까?`)) {
        doDeleteDiv();
      }
    } else {
      Alert.alert(t('delGroup'), `[${targetSession.name}] 부서를 삭제하시겠습니까?`, [
        { text: t('cancel'), style: 'cancel' },
        { text: t('delete'), style: 'destructive', onPress: doDeleteDiv }
      ]);
    }
  };

  // 리그전 예선 결과 자동 불러오기
  const handleImportFromLeague = () => {
    if (!isAdmin || !activeSession) return;
    if (isLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    const rStart = Math.max(1, parseInt(activeSession.rankStart || '1', 10) || 1);
    const rEnd = Math.max(rStart, parseInt(activeSession.rankEnd || '2', 10) || rStart);

    const groupRankedLists = [];
    (leagueSessions || []).forEach((g) => {
      if (!Array.isArray(g.players) || g.players.length === 0) return;
      const matchMap = {};
      (g.matches || []).forEach((m) => {
        matchMap[getMatchKey(m.p1, m.p2)] = m;
      });
      const standings = calculateStandingsData(
        g.players,
        g.matches || [],
        rankingSystem,
        matchMap,
        g.tieBreakers || {}
      );
      const picked = standings
        .filter((row) => row.internalRank >= rStart && row.internalRank <= rEnd)
        .map((row) => row.name);
      if (picked.length > 0) {
        groupRankedLists.push(picked);
      }
    });

    const imported = [];
    const maxLen = groupRankedLists.reduce((acc, arr) => Math.max(acc, arr.length), 0);
    for (let rankIdx = 0; rankIdx < maxLen; rankIdx++) {
      const orderedGroups = rankIdx % 2 === 0 ? groupRankedLists : [...groupRankedLists].reverse();
      orderedGroups.forEach((grpArr) => {
        if (grpArr[rankIdx] && !imported.includes(grpArr[rankIdx])) {
          imported.push(grpArr[rankIdx]);
        }
      });
    }

    if (imported.length < 2) {
      showNotice(t('notice'), t('noImportData'));
      return;
    }
    if (imported.length > 256) {
      showNotice(t('notice'), t('maxPlayersReq'));
      return;
    }

    const autoSeeds = {};
    imported.forEach((name, idx) => {
      autoSeeds[String(idx + 1)] = name;
    });

    updateSingleTourneySession(
      activeSession.id,
      {
        importMode: true,
        importedPlayers: imported,
        numPlayers: String(imported.length),
        numGroups: String(Math.max(1, groupRankedLists.length)),
        seeds: autoSeeds
      },
      false
    );

    showNotice(t('notice'), t('importSuccess', { count: imported.length }));
  };

  // 브래킷 크기 및 부전승 계산
  const bracketSize = useMemo(() => {
    const n = parseInt(activeSession?.numPlayers || '0', 10) || 0;
    if (n <= 2) return 2;
    if (n <= 4) return 4;
    if (n <= 8) return 8;
    if (n <= 16) return 16;
    if (n <= 32) return 32;
    if (n <= 64) return 64;
    if (n <= 128) return 128;
    return 256;
  }, [activeSession?.numPlayers]);

  const numByes = useMemo(
    () => Math.max(0, bracketSize - (parseInt(activeSession?.numPlayers || '0', 10) || 0)),
    [bracketSize, activeSession?.numPlayers]
  );

  // 대진표 생성 실행 (생성 후 즉시 Firestore 자동 저장 + 잠금 보호)
  const handleGenerateBracket = () => {
    if (!isAdmin || !activeSession) return;
    if (isLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    let participants = [];
    if (
      activeSession.importMode &&
      Array.isArray(activeSession.importedPlayers) &&
      activeSession.importedPlayers.length >= 2
    ) {
      participants = [...activeSession.importedPlayers];
    } else {
      const count = parseInt(activeSession.numPlayers || '0', 10);
      if (isNaN(count) || count < 2) {
        showNotice(t('notice'), t('minPlayersReq'));
        return;
      }
      if (count > 256) {
        showNotice(t('notice'), t('maxPlayersReq'));
        return;
      }

      const seedsObj = activeSession.seeds || {};
      const seededList = [];
      for (let i = 1; i <= count; i++) {
        const picked = seedsObj[String(i)];
        if (picked && picked !== 'UNSELECTED' && !seededList.includes(picked)) {
          seededList.push(picked);
        }
      }

      const remainingPool = shuffleArray(allPlayerNames.filter((name) => !seededList.includes(name)));
      participants = [...seededList];
      let poolIdx = 0;
      while (participants.length < count) {
        if (poolIdx < remainingPool.length) {
          participants.push(remainingPool[poolIdx++]);
        } else {
          participants.push(`선수${participants.length + 1}`);
        }
      }
    }

    if (participants.length < 2) {
      showNotice(t('notice'), t('minPlayersReq'));
      return;
    }

    let targetSize = 2;
    while (targetSize < participants.length) {
      targetSize *= 2;
    }

    const seedOrder = getStandardBracketOrder(targetSize);
    const entryList = new Array(targetSize).fill('BYE');
    for (let i = 0; i < targetSize; i++) {
      const seedIdx = seedOrder[i] - 1;
      entryList[i] = seedIdx < participants.length ? participants[seedIdx] : 'BYE';
    }

    const initialRounds = [];
    let currentRoundSize = targetSize;
    while (currentRoundSize >= 2) {
      const matchCount = currentRoundSize / 2;
      const roundMatches = [];
      for (let i = 0; i < matchCount; i++) {
        if (currentRoundSize === targetSize) {
          const p1 = entryList[i * 2] || 'BYE';
          const p2 = entryList[i * 2 + 1] || 'BYE';
          let winner = null;
          if (p1 === 'BYE' && p2 === 'BYE') winner = 'BYE';
          else if (p1 !== 'BYE' && p2 === 'BYE') winner = p1;
          else if (p2 !== 'BYE' && p1 === 'BYE') winner = p2;
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1, p2, winner });
        } else {
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1: 'WAITING', p2: 'WAITING', winner: null });
        }
      }
      initialRounds.push(roundMatches);
      currentRoundSize /= 2;
    }

    // 1라운드 부전승 승자 자동 진출
    if (initialRounds.length > 1) {
      for (let i = 0; i < initialRounds[0].length; i++) {
        if (initialRounds[0][i].winner) {
          const nIdx = Math.floor(i / 2);
          const nPos = i % 2 === 0 ? 'p1' : 'p2';
          initialRounds[1][nIdx][nPos] = initialRounds[0][i].winner;
        }
      }
    }

    updateSingleTourneySession(
      activeSession.id,
      {
        size: targetSize,
        entryList,
        rounds: initialRounds,
        roundsMap: serializeRoundsForFirestore(initialRounds),
        isActive: true,
        isLocked: true
      },
      true
    );
    setViewMode('bracket');
  };

  // 승자 선택 및 번복 (최고 관리자·운영자·진행자 가능)
  const handleSelectWinner = (winnerName) => {
    if (!canScore || !activeSession || !selectedMatchInfo || !winnerName || winnerName === 'WAITING' || winnerName === 'BYE') return;
    const newRounds = JSON.parse(JSON.stringify(activeRounds));
    const { rIdx, mIdx } = selectedMatchInfo;
    const oldWinner = newRounds[rIdx][mIdx].winner;

    let isDownstreamPlayed = false;
    if (oldWinner && oldWinner !== winnerName) {
      let tempR = rIdx + 1;
      let tempM = Math.floor(mIdx / 2);
      while (tempR < newRounds.length) {
        if (newRounds[tempR][tempM].winner === oldWinner) {
          isDownstreamPlayed = true;
          break;
        }
        tempM = Math.floor(tempM / 2);
        tempR++;
      }
    }

    const applyWin = () => {
      const processWin = (currentName, currentRIdx, currentMIdx) => {
        const prevWinner = newRounds[currentRIdx][currentMIdx].winner;
        newRounds[currentRIdx][currentMIdx].winner = currentName;

        if (prevWinner && prevWinner !== currentName) {
          let tempR = currentRIdx + 1;
          let tempM = Math.floor(currentMIdx / 2);
          let tempPos = currentMIdx % 2 === 0 ? 'p1' : 'p2';
          while (tempR < newRounds.length) {
            if (newRounds[tempR][tempM][tempPos] === prevWinner) {
              newRounds[tempR][tempM][tempPos] = 'WAITING';
              if (newRounds[tempR][tempM].winner === prevWinner) {
                newRounds[tempR][tempM].winner = null;
              }
              tempPos = tempM % 2 === 0 ? 'p1' : 'p2';
              tempM = Math.floor(tempM / 2);
              tempR++;
            } else {
              break;
            }
          }
        }

        if (currentRIdx + 1 < newRounds.length) {
          const nIdx = Math.floor(currentMIdx / 2);
          const nPos = currentMIdx % 2 === 0 ? 'p1' : 'p2';
          newRounds[currentRIdx + 1][nIdx][nPos] = currentName;

          const nextMatch = newRounds[currentRIdx + 1][nIdx];
          if (nextMatch.p1 === 'BYE' && nextMatch.p2 !== 'BYE' && nextMatch.p2 !== 'WAITING') {
            processWin(nextMatch.p2, currentRIdx + 1, nIdx);
          } else if (nextMatch.p2 === 'BYE' && nextMatch.p1 !== 'BYE' && nextMatch.p1 !== 'WAITING') {
            processWin(nextMatch.p1, currentRIdx + 1, nIdx);
          }
        }
      };

      processWin(winnerName, rIdx, mIdx);
      updateSingleTourneySession(
        activeSession.id,
        {
          rounds: newRounds,
          roundsMap: serializeRoundsForFirestore(newRounds),
          isActive: true,
          isLocked: true
        },
        true
      );
      setSelectedMatchInfo(null);
    };

    if (isDownstreamPlayed) {
      if (Platform.OS === 'web') {
        if (window.confirm('이미 상위 라운드가 진행 중입니다.\n승자를 번복하면 연관된 상위 라운드 결과가 초기화됩니다. 계속하시겠습니까?')) {
          applyWin();
        }
      } else {
        Alert.alert('승자 번복 경고', '이미 상위 라운드가 진행 중입니다. 연관된 상위 라운드 결과가 초기화됩니다.', [
          { text: t('cancel'), style: 'cancel' },
          { text: t('apply'), style: 'destructive', onPress: applyWin }
        ]);
      }
    } else {
      applyWin();
    }
  };

  // 대진표 초기화 (운영자 전용 - 초기화 시에만 잠금 해제)
  const handleResetBracket = () => {
    if (!isAdmin || !activeSession) return;
    const doReset = () => {
      updateSingleTourneySession(
        activeSession.id,
        {
          rounds: [],
          roundsMap: {},
          entryList: [],
          isActive: false,
          isLocked: false
        },
        true
      );
      setViewMode('setup');
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        doReset();
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('reset'), style: 'destructive', onPress: doReset }
      ]);
    }
  };

  // 이미지 저장 (웹 Blob 다운로드 + 모바일 갤러리 저장)
  const captureAndSaveImage = async (targetRef, isLarge = false, customPrefix = '토너먼트') => {
    try {
      if (!targetRef?.current) {
        showNotice(t('error'), '저장할 화면이 아직 준비되지 않았습니다.');
        return;
      }
      Keyboard.dismiss();
      const localUri = await captureViewToImage(targetRef, {
        format: 'png',
        quality: isLarge ? 0.5 : 0.85
      });
      if (Platform.OS === 'web') {
        downloadImageOnWeb(
          localUri,
          `${customPrefix}_${activeSession?.name || '대진표'}_${Date.now()}.png`
        );
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
      }
    } catch (e) {
      console.error('Tournament image capture error:', e);
      showNotice(t('error'), `${t('saveFailed')}\n(${e?.message || '알 수 없는 오류'})`);
    }
  };

  // 최종 결과 공유 (웹 공유 미지원 시 클립보드 자동 복사)
  const handleShareTourneyResults = async () => {
    if (!hasBracket) return;
    const finalRound = activeRounds[activeRounds.length - 1];
    const semiRound = activeRounds.length > 1 ? activeRounds[activeRounds.length - 2] : null;
    if (!finalRound?.[0]?.winner) {
      showNotice(t('notice'), t('notFinished'));
      return;
    }
    const winner = finalRound[0].winner;
    const runnerUp = finalRound[0].p1 === winner ? finalRound[0].p2 : finalRound[0].p1;
    const thirds = [];
    if (semiRound) {
      semiRound.forEach((m) => {
        if (m?.winner) {
          const loser = m.p1 === m.winner ? m.p2 : m.p1;
          if (loser && loser !== 'WAITING' && loser !== 'BYE') thirds.push(loser);
        }
      });
    }
    const msg = t('tourneyResultText', {
      groupName: activeSession?.name || '',
      winner,
      runnerUp,
      thirds: thirds.join(', ') || t('none')
    });

    try {
      const res = await shareTextSafe(msg, `${activeSession?.name || ''} 토너먼트 결과`);
      if (res?.method === 'clipboard') {
        showNotice(t('notice'), '최종 결과가 클립보드에 복사되었습니다.');
      }
    } catch (e) {
      showNotice(t('error'), '결과 공유 중 오류가 발생했습니다.');
    }
  };

  // ==========================================
  // 1) 대진표 실시간 보드 화면 (관전자·진행자·생성 완료된 운영자)
  // ==========================================
  if (effectiveView === 'bracket') {
    return (
      <View style={styles.screenContainer}>
        <View style={[styles.header, { flexWrap: 'wrap', gap: 6 }]}>
          {isAdmin ? (
            <TouchableOpacity onPress={() => setViewMode('setup')}>
              <Text style={styles.backBtn}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={handleBack}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}

          <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1}>
            {t('bracketBoard', { groupName: activeSession?.name || '' })}{' '}
            {isScorer ? '(진행자)' : !isAdmin ? '(관전)' : ''}
          </Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {canScore && (
              <TouchableOpacity
                onPress={handleManualSync}
                style={{
                  paddingVertical: 5,
                  paddingHorizontal: 9,
                  borderRadius: 12,
                  backgroundColor: syncStatus === 'error' ? '#fdeeea' : '#EAF3DE',
                  borderWidth: 1,
                  borderColor: syncStatus === 'error' ? '#EA4335' : '#81C784'
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: 'bold',
                    color: syncStatus === 'error' ? '#EA4335' : '#2E7D32'
                  }}
                >
                  {syncStatus === 'saving'
                    ? t('syncSaving')
                    : syncStatus === 'error'
                    ? t('syncError')
                    : t('syncSaved')}
                </Text>
              </TouchableOpacity>
            )}

            {isAdmin && hasBracket && (
              <TouchableOpacity onPress={handleResetBracket}>
                <Text style={[styles.backBtn, { color: '#EA4335' }]}>{t('reset')}</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* 상단 부서 전환 탭 */}
        <View style={styles.sessionTabContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
          >
            {sessions.map((s) => (
              <TouchableOpacity
                key={s.id}
                style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
                onPress={() => {
                  setActiveSessionId(s.id);
                  setViewMode('auto');
                }}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {hasBracket && isAdmin && (
          <View style={{ backgroundColor: '#FFF8E1', paddingVertical: 7, paddingHorizontal: 14, borderBottomWidth: 1, borderColor: '#FFE082' }}>
            <Text style={{ fontSize: 11, color: '#8D6E63', fontWeight: '600' }}>
              {t('bracketLockedBanner')}
            </Text>
          </View>
        )}

        {!hasBracket ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
            <Text style={{ fontSize: 16, color: '#666', textAlign: 'center', lineHeight: 25 }}>
              {t('waitingTourneyStart', { groupName: activeSession?.name || '' })}
            </Text>
          </View>
        ) : (
          <>
            <ScrollView style={{ flex: 1, backgroundColor: '#fcfcfc' }}>
              <ScrollView horizontal contentContainerStyle={{ padding: 20, paddingBottom: 300 }}>
                <View ref={bracketCaptureRef} collapsable={false} style={styles.bracketBoard}>
                  <Text style={[styles.roundTitle, { fontSize: 17, marginBottom: 20, alignSelf: 'flex-start' }]}>
                    {t('tournamentBracket', { groupName: activeSession.name, size: activeSession.size })}
                  </Text>
                  <View style={{ flexDirection: 'row' }}>
                    {activeRounds.map((round, rIdx) => {
                      const isFinal = rIdx === activeRounds.length - 1;
                      const roundName = isFinal
                        ? t('finals')
                        : t('roundOf', { size: Math.pow(2, activeRounds.length - rIdx) });
                      return (
                        <View key={`round-${rIdx}`} style={styles.roundColumn}>
                          <Text style={styles.roundTitle}>{roundName}</Text>
                          <View style={styles.matchesColumn}>
                            {round.map((m, mIdx) => (
                              <TournamentMatchCard
                                key={m ? m.id : `empty-${mIdx}`}
                                m={m}
                                rIdx={rIdx}
                                mIdx={mIdx}
                                isFinal={isFinal}
                                canScore={canScore}
                                onSelect={(r, mId, matchObj) => {
                                  if (!canScore) return;
                                  setSelectedMatchInfo({
                                    rIdx: r,
                                    mIdx: mId,
                                    p1: matchObj.p1,
                                    p2: matchObj.p2
                                  });
                                }}
                              />
                            ))}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              </ScrollView>
            </ScrollView>

            {/* 하단 결과 공유·저장·인쇄 바 */}
            <View
              style={{
                flexDirection: 'row',
                padding: 14,
                paddingBottom: Platform.OS === 'android' ? 50 : 25,
                backgroundColor: '#fff',
                borderTopWidth: 1,
                borderColor: '#eee'
              }}
            >
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#FBBC04' }]} onPress={handleShareTourneyResults}>
                <Text style={styles.actionBtn3Text}>📤 결과 공유</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#34A853', marginHorizontal: 8 }]}
                onPress={() => setIsTourneySaveModal(true)}
              >
                <Text style={styles.actionBtn3Text}>⬇️ 이미지 저장</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#5F6368' }]}
                onPress={async () => {
                  try {
                    await printViewOnWeb(
                      bracketCaptureRef,
                      `${activeSession?.name || '토너먼트'} 대진표`,
                      { quality: activeSession?.size >= 64 ? 0.5 : 0.85 }
                    );
                  } catch (e) {
                    console.error('Tournament print error:', e);
                    showNotice(t('error'), '인쇄 화면 준비에 실패했습니다: ' + (e?.message || ''));
                  }
                }}
              >
                <Text style={styles.actionBtn3Text}>🖨️ 결과 인쇄</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* 이미지 저장 모달 */}
        {isTourneySaveModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsTourneySaveModal(false)}>
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={styles.sectionTitle}>{t('selectSaveOption')}</Text>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    setIsTourneySaveModal(false);
                    setTimeout(() => {
                      captureAndSaveImage(bracketCaptureRef, activeSession?.size >= 64);
                    }, 100);
                  }}
                >
                  <Text style={styles.exportListText}>📸 {t('saveFullImage')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, marginTop: 14 }]}
                  onPress={() => setIsTourneySaveModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {/* 승자 선택 및 1:1 경기 기록지 모달 */}
        {canScore && Boolean(selectedMatchInfo) && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setSelectedMatchInfo(null)}>
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={{ fontSize: 18, fontWeight: 'bold', marginBottom: 18, textAlign: 'center' }}>
                  {t('selectWinner')}
                </Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', width: '100%' }}>
                  <TouchableOpacity style={styles.winnerBtn} onPress={() => handleSelectWinner(selectedMatchInfo.p1)}>
                    <Text style={styles.winnerBtnText}>{selectedMatchInfo.p1}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.winnerBtn} onPress={() => handleSelectWinner(selectedMatchInfo.p2)}>
                    <Text style={styles.winnerBtnText}>{selectedMatchInfo.p2}</Text>
                  </TouchableOpacity>
                </View>

                <View style={{ flexDirection: 'row', marginTop: 26, justifyContent: 'center', alignItems: 'center', gap: 28 }}>
                  <TouchableOpacity onPress={() => setSelectedMatchInfo(null)}>
                    <Text style={{ color: '#888', fontSize: 15, fontWeight: 'bold' }}>{t('cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => captureAndSaveImage(scorecardCaptureRef, false, '토너먼트_기록지')}>
                    <Text style={{ color: '#1A73E8', fontSize: 15, fontWeight: 'bold' }}>기록지 저장(출력)</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
        )}

        {/* 숨겨진 1:1 기록지 캡처 뷰 */}
        <View pointerEvents="none" style={{ position: 'absolute', top: -10000, left: 0, opacity: 0 }}>
          <View ref={scorecardCaptureRef} collapsable={false} style={{ width: 400, backgroundColor: '#fff', padding: 20 }}>
            {selectedMatchInfo && hasBracket && (
              <View style={{ width: '100%', borderWidth: 2, borderColor: '#000', padding: 15, borderRadius: 10 }}>
                <Text style={{ fontSize: 20, fontWeight: 'bold', textAlign: 'center', marginBottom: 16 }}>
                  {t('matchScorecardTitle', { groupName: activeSession?.name || '' })}
                </Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#ccc', paddingBottom: 8, marginBottom: 14 }}>
                  <Text style={{ fontSize: 15, fontWeight: 'bold' }}>
                    {selectedMatchInfo.rIdx === activeRounds.length - 1
                      ? t('finals')
                      : t('roundOf', { size: Math.pow(2, activeRounds.length - selectedMatchInfo.rIdx) })}{' '}
                    - {selectedMatchInfo.mIdx + 1}경기
                  </Text>
                  <Text style={{ fontSize: 13 }}>{t('matchRefAndTable', { ref: '________' })}</Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', marginBottom: 18 }}>
                  <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{selectedMatchInfo.p1}</Text>
                  <Text style={{ fontSize: 15, color: '#666', marginHorizontal: 10 }}>VS</Text>
                  <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{selectedMatchInfo.p2}</Text>
                </View>
                {[1, 2, 3, 4, 5].map((g) => (
                  <View key={`g-${g}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
                    <Text style={{ width: 60, fontSize: 14, color: '#555' }}>{t('gameNum', { num: g })}</Text>
                    <View style={{ width: 60, height: 34, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                    <Text style={{ marginHorizontal: 14, fontSize: 16 }}>:</Text>
                    <View style={{ width: 60, height: 34, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                  </View>
                ))}
                <View style={{ borderTopWidth: 2, borderColor: '#000', paddingTop: 12, marginTop: 8, alignItems: 'center' }}>
                  <Text style={{ fontWeight: 'bold', fontSize: 14 }}>{t('finalWinner')}</Text>
                </View>
              </View>
            )}
          </View>
        </View>
      </View>
    );
  }

  // ==========================================
  // 2) 운영자 전용: 토너먼트 설정 및 시드 배정 화면
  // ==========================================
  const totalCountNum = Math.min(256, Math.max(0, parseInt(activeSession?.numPlayers || '0', 10) || 0));

  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBack}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1}>
          {t('tournamentSetupTitle', { groupName: activeSession?.name || '' })}
        </Text>
        {hasBracket ? (
          <TouchableOpacity onPress={() => setViewMode('bracket')}>
            <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('goToActiveGame')}</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 50 }} />
        )}
      </View>

      {/* 부서 탭 */}
      <View style={styles.sessionTabContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
        >
          {sessions.map((s) => (
            <TouchableOpacity
              key={s.id}
              style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
              onPress={() => {
                setActiveSessionId(s.id);
                setViewMode('auto');
              }}
            >
              <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                {s.name}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={styles.sessionTabAdd} onPress={() => setShowAddDivModal(true)}>
            <Text style={styles.sessionTabAddText}>{t('addGroup')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 100 }} keyboardShouldPersistTaps="always">
        {isLocked && (
          <View style={{ backgroundColor: '#FFF8E1', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#FFE082', marginBottom: 16 }}>
            <Text style={{ fontSize: 12, color: '#795548', fontWeight: 'bold', lineHeight: 18 }}>
              {t('bracketLockedBanner')}
            </Text>
          </View>
        )}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>{t('basicInfo')}</Text>
          {sessions.length > 1 && !isLocked && (
            <TouchableOpacity onPress={() => handleDeleteDivision(activeSession)}>
              <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.radioGroup}>
          <TouchableOpacity
            disabled={isLocked || !activeSession}
            style={[styles.radioBtn, activeSession?.importMode && styles.radioBtnActive]}
            onPress={() => activeSession && updateSingleTourneySession(activeSession.id, { importMode: true }, false)}
          >
            <Text style={[styles.radioText, activeSession?.importMode && styles.radioTextActive]}>
              {t('importLeague')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            disabled={isLocked || !activeSession}
            style={[styles.radioBtn, !activeSession?.importMode && styles.radioBtnActive]}
            onPress={() =>
              activeSession &&
              updateSingleTourneySession(activeSession.id, { importMode: false, importedPlayers: null, seeds: {} }, false)
            }
          >
            <Text style={[styles.radioText, !activeSession?.importMode && styles.radioTextActive]}>
              {t('manualSelect')}
            </Text>
          </TouchableOpacity>
        </View>

        {activeSession?.importMode && (
          <View style={{ backgroundColor: '#eef2f6', padding: 15, borderRadius: 8, marginBottom: 15 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
              <Text style={{ fontWeight: 'bold', color: '#1A73E8', marginRight: 10 }}>{t('rankRange')}</Text>
              <TextInput
                editable={!isLocked}
                style={[styles.input, { flex: 0, width: 44, textAlign: 'center', padding: 5, minHeight: 36, backgroundColor: '#fff' }]}
                keyboardType="numeric"
                value={activeSession.rankStart}
                onChangeText={(v) =>
                  updateSingleTourneySession(activeSession.id, { rankStart: v.replace(/[^0-9]/g, '') }, false)
                }
              />
              <Text> ~ </Text>
              <TextInput
                editable={!isLocked}
                style={[styles.input, { flex: 0, width: 44, textAlign: 'center', padding: 5, minHeight: 36, backgroundColor: '#fff' }]}
                keyboardType="numeric"
                value={activeSession.rankEnd}
                onChangeText={(v) =>
                  updateSingleTourneySession(activeSession.id, { rankEnd: v.replace(/[^0-9]/g, '') }, false)
                }
              />
              <Text style={{ marginLeft: 5 }}>{t('toRank')}</Text>
            </View>
            <TouchableOpacity
              disabled={isLocked}
              style={{ backgroundColor: isLocked ? '#aaa' : '#1A73E8', padding: 11, borderRadius: 6, alignItems: 'center' }}
              onPress={handleImportFromLeague}
            >
              <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('importBtn')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {activeSession?.importedPlayers && activeSession?.importMode && (
          <View style={{ marginBottom: 15 }}>
            <Text style={styles.addingToClubHint}>
              {t('importedCount', { count: activeSession.importedPlayers.length })}
            </Text>
            <View style={[styles.tagWrap, { minHeight: 40 }]}>
              {activeSession.importedPlayers.map((p, idx) => (
                <View key={`imp-${p}-${idx}`} style={[styles.tag, { backgroundColor: '#fff' }]}>
                  <Text style={{ fontSize: 12 }}>
                    {idx + 1}. {p}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {!activeSession?.importMode && (
          <>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('totalPlayers')}</Text>
              <TextInput
                editable={!isLocked && Boolean(activeSession)}
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={3}
                value={activeSession?.numPlayers || ''}
                onChangeText={(v) =>
                  activeSession &&
                  updateSingleTourneySession(activeSession.id, { numPlayers: v.replace(/[^0-9]/g, '') }, false)
                }
              />
            </View>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('prelimGroups')}</Text>
              <TextInput
                editable={!isLocked && Boolean(activeSession)}
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={2}
                value={activeSession?.numGroups || ''}
                onChangeText={(v) =>
                  activeSession &&
                  updateSingleTourneySession(activeSession.id, { numGroups: v.replace(/[^0-9]/g, '') }, false)
                }
              />
            </View>
          </>
        )}

        <Text style={styles.infoText}>{t('autoByeInfo', { size: bracketSize, byes: numByes })}</Text>

        {/* 시드 배정 (수동 설정 모드일 때 표시) */}
        {!activeSession?.importMode && activeSession && totalCountNum >= 2 && totalCountNum <= 64 && (
          <View style={{ marginTop: 16 }}>
            <Text style={styles.sectionTitle}>{t('seedAssignment')}</Text>
            {Array.from({ length: totalCountNum }).map((_, idx) => {
              const seedNum = idx + 1;
              const currentSeedVal = activeSession?.seeds?.[String(seedNum)] || 'UNSELECTED';
              const usedNames = Object.entries(activeSession?.seeds || {})
                .filter(([k, val]) => k !== String(seedNum) && val && val !== 'UNSELECTED')
                .map(([, val]) => val);
              const options = ['UNSELECTED', ...allPlayerNames.filter((n) => !usedNames.includes(n))];

              return (
                <View key={`seed-${seedNum}`} style={styles.seedRow}>
                  <Text style={styles.seedLabel}>{t('seedSlot', { num: seedNum })}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {options.map((pName) => {
                      const selected = currentSeedVal === pName;
                      return (
                        <TouchableOpacity
                          key={`${seedNum}-${pName}`}
                          disabled={isLocked}
                          onPress={() =>
                            updateSingleTourneySession(
                              activeSession.id,
                              { seeds: { ...(activeSession.seeds || {}), [String(seedNum)]: pName } },
                              false
                            )
                          }
                          style={[styles.smallTag, selected && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }]}
                        >
                          <Text style={{ color: selected ? '#fff' : '#333', fontSize: 12, fontWeight: 'bold' }}>
                            {pName === 'UNSELECTED' ? t('unselected') : pName}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              );
            })}
          </View>
        )}

        {hasBracket ? (
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 24 }}>
            <TouchableOpacity
              style={[styles.genBtn, { flex: 1, backgroundColor: '#34A853' }]}
              onPress={() => setViewMode('bracket')}
            >
              <Text style={styles.genBtnText}>{t('goToActiveGame')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.genBtn, { backgroundColor: '#EA4335', paddingHorizontal: 20 }]}
              onPress={handleResetBracket}
            >
              <Text style={styles.genBtnText}>{t('reset')}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity style={[styles.genBtn, { marginTop: 24 }]} onPress={handleGenerateBracket}>
            <Text style={styles.genBtnText}>{t('genBracketBtn')}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* 새 부서 추가 모달 */}
      {showAddDivModal && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setShowAddDivModal(false)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 24 }]}>
              <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, width: '100%', marginBottom: 20 }]}
                placeholder={t('groupNamePlaceholder')}
                placeholderTextColor="#999"
                value={newDivName}
                onChangeText={setNewDivName}
                maxLength={15}
              />
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={() => setShowAddDivModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={handleAddDivision}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

// ==========================================
// 🔄 화면 4: 리그전 (조별 예선) 편성 및 실시간 현황판
// ==========================================
const LeagueMatchCard = React.memo(({ matchInfo, idx, updateScore, isColorMode, canScore }) => {
  const { t } = useContext(TranslationContext);
  const [localS1, setLocalS1] = useState(matchInfo.s1);
  const [localS2, setLocalS2] = useState(matchInfo.s2);
  const debounceRef = useRef(null);
  const dirtyRef = useRef(false);
  const latestScoresRef = useRef({ s1: matchInfo.s1, s2: matchInfo.s2 });
  const updateScoreRef = useRef(updateScore);
  updateScoreRef.current = updateScore;

  useEffect(() => {
    setLocalS1(matchInfo.s1);
    setLocalS2(matchInfo.s2);
    latestScoresRef.current = { s1: matchInfo.s1, s2: matchInfo.s2 };
    dirtyRef.current = false;
  }, [matchInfo.s1, matchInfo.s2]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      if (dirtyRef.current && canScore) {
        dirtyRef.current = false;
        updateScoreRef.current(matchInfo.id, latestScoresRef.current.s1, latestScoresRef.current.s2);
      }
    };
  }, [matchInfo.id, canScore]);

  const scheduleDebouncedUpdate = (nextS1, nextS2) => {
    latestScoresRef.current = { s1: nextS1, s2: nextS2 };
    dirtyRef.current = true;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      dirtyRef.current = false;
      updateScoreRef.current(matchInfo.id, nextS1, nextS2);
    }, 350);
  };

  const handleBlur1 = () => {
    if (!canScore) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    let val1 = localS1;
    let val2 = localS2;
    if (val1 === '' && val2 !== '') {
      val1 = '0';
      setLocalS1('0');
    }
    latestScoresRef.current = { s1: val1, s2: val2 };
    dirtyRef.current = false;
    updateScore(matchInfo.id, val1, val2);
  };

  const handleBlur2 = () => {
    if (!canScore) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    let val1 = localS1;
    let val2 = localS2;
    if (val2 === '' && val1 !== '') {
      val2 = '0';
      setLocalS2('0');
    }
    latestScoresRef.current = { s1: val1, s2: val2 };
    dirtyRef.current = false;
    updateScore(matchInfo.id, val1, val2);
  };

  const adjustScore = (player, delta) => {
    if (!canScore) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (player === 1) {
      const current = parseInt(localS1 || '0', 10);
      const next = Math.max(0, current + delta).toString();
      setLocalS1(next);
      latestScoresRef.current = { s1: next, s2: localS2 };
      dirtyRef.current = false;
      updateScore(matchInfo.id, next, localS2);
    } else {
      const current = parseInt(localS2 || '0', 10);
      const next = Math.max(0, current + delta).toString();
      setLocalS2(next);
      latestScoresRef.current = { s1: localS1, s2: next };
      dirtyRef.current = false;
      updateScore(matchInfo.id, localS1, next);
    }
  };

  return (
    <View style={styles.leagueMatchCard}>
      <Text style={styles.matchInfo}>{t('matchNumber', { num: idx + 1, ref: matchInfo.referee || matchInfo.ref || '-' })}</Text>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1, alignItems: 'flex-end', paddingRight: 8 }}>
          <Text
            style={[
              styles.leagueMatchPlayer,
              { color: getColorForPlayer(matchInfo.p1, isColorMode), textAlign: 'right' }
            ]}
            numberOfLines={2}
          >
            {matchInfo.p1}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
          <View style={styles.scoreControl}>
            {canScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(1, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !canScore && { borderBottomWidth: 0, backgroundColor: '#f5f5f5', borderRadius: 6, paddingVertical: 4 }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#ccc"
              editable={canScore}
              value={localS1}
              onChangeText={(v) => {
                if (!canScore) return;
                const cleaned = v.replace(/[^0-9]/g, '');
                setLocalS1(cleaned);
                scheduleDebouncedUpdate(cleaned, localS2);
              }}
              onBlur={handleBlur1}
            />
            {canScore && (
              <TouchableOpacity
                style={[styles.scoreBtn, { backgroundColor: '#eef2f6', borderColor: '#1A73E8' }]}
                onPress={() => adjustScore(1, 1)}
              >
                <Text style={[styles.scoreBtnText, { color: '#1A73E8' }]}>+</Text>
              </TouchableOpacity>
            )}
          </View>

          <Text style={{ marginHorizontal: 6, color: '#888', fontWeight: 'bold' }}>:</Text>

          <View style={styles.scoreControl}>
            {canScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(2, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !canScore && { borderBottomWidth: 0, backgroundColor: '#f5f5f5', borderRadius: 6, paddingVertical: 4 }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#ccc"
              editable={canScore}
              value={localS2}
              onChangeText={(v) => {
                if (!canScore) return;
                const cleaned = v.replace(/[^0-9]/g, '');
                setLocalS2(cleaned);
                scheduleDebouncedUpdate(localS1, cleaned);
              }}
              onBlur={handleBlur2}
            />
            {canScore && (
              <TouchableOpacity
                style={[styles.scoreBtn, { backgroundColor: '#eef2f6', borderColor: '#1A73E8' }]}
                onPress={() => adjustScore(2, 1)}
              >
                <Text style={[styles.scoreBtnText, { color: '#1A73E8' }]}>+</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        <View style={{ flex: 1, alignItems: 'flex-start', paddingLeft: 8 }}>
          <Text
            style={[
              styles.leagueMatchPlayer,
              { color: getColorForPlayer(matchInfo.p2, isColorMode), textAlign: 'left' }
            ]}
            numberOfLines={2}
          >
            {matchInfo.p2}
          </Text>
        </View>
      </View>
    </View>
  );
});

export function LeagueScreen({ setScreen, onBack, goBack }) {
  const handleBack = onBack || goBack || (() => setScreen?.('Home'));
  const { t } = useContext(TranslationContext);
  const { isAdmin, isScorer, canScore } = useContext(AuthContext);
  const {
    globalPlayers,
    leagueSessions: sessions,
    updateLeagueSessions: setSessions,
    updateLeagueMatchScore,
    rankingSystem,
    updateRankingSystem: setRankingSystem,
    savedTemplates,
    updateSavedTemplates: setSavedTemplates
  } = useContext(TournamentContext);

  const [activeSessionId, setActiveSessionId] = useState(sessions[0]?.id || null);
  const [viewMode, setViewMode] = useState('auto'); // 'auto' | 'setup' | 'board'
  const [clubFilter, setClubFilter] = useState(null);

  const [scoreSort, setScoreSort] = useState('default');
  const [isColorMode, setIsColorMode] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('');
  const [isAddSessionModal, setIsAddSessionModal] = useState(false);

  const [isSummaryModal, setIsSummaryModal] = useState(false);
  const [isLeagueSaveModal, setIsLeagueSaveModal] = useState(false);
  const [isTieBreakerModal, setIsTieBreakerModal] = useState(false);

  const gridCaptureRef = useRef();
  const standingsCaptureRef = useRef();
  const printableScorecardsRef = useRef();
  const summaryCaptureRef = useRef();
  const individualScorecardRefs = useRef({});

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const leaguePlayers = activeSession?.players || [];
  const matches = activeSession?.matches || [];
  const tieBreakers = activeSession?.tieBreakers || {};
  const isBracketLocked = matches.length > 0;

  const effectiveView = useMemo(() => {
    if (!isAdmin) return 'board';
    if (viewMode === 'setup') return 'setup';
    if (viewMode === 'board') return 'board';
    return matches.length > 0 ? 'board' : 'setup';
  }, [isAdmin, viewMode, matches.length]);

  const clubs = useMemo(() => {
    const others = [...new Set(globalPlayers.map((p) => p.club || DEFAULT_CLUB_KEY))]
      .filter((c) => c !== DEFAULT_CLUB_KEY)
      .sort((a, b) => a.localeCompare(b, 'ko'));
    return [DEFAULT_CLUB_KEY, ...others];
  }, [globalPlayers]);

  const availablePlayers = useMemo(() => {
    const allAssignedNormals = sessions.flatMap((s) => s.players || []).map(normalizeName);
    const filteredObjs = globalPlayers
      .filter((p) => !allAssignedNormals.includes(normalizeName(p.name)))
      .filter((p) => !clubFilter || p.club === clubFilter);
    return sortPlayers(filteredObjs).map((p) => p.name);
  }, [globalPlayers, sessions, clubFilter]);

  const addPlayer = (name) => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const updated = sessions.map((s) => {
      if (s.id !== activeSession.id) return s;
      if (s.players.includes(name)) return s;
      const newPlayers = [...s.players, name];
      const sorted = sortPlayers(
        newPlayers.map((n) => globalPlayers.find((p) => p.name === n) || { name: n, club: DEFAULT_CLUB_KEY })
      ).map((p) => p.name);
      return { ...s, players: sorted };
    });
    setSessions(updated);
  };

  const removePlayer = (name) => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const updated = sessions.map((s) => {
      if (s.id === activeSession.id) {
        return { ...s, players: s.players.filter((p) => p !== name), matches: [] };
      }
      return s;
    });
    setSessions(updated);
  };

  const addNewSession = () => {
    if (!isAdmin) return;
    const sName = sessionNameInput.trim() || `${sessions.length + 1}조`;
    const newS = { id: Date.now().toString(), name: sName, players: [], matches: [], tieBreakers: {}, isLocked: false };
    const updated = [...sessions, newS];
    setSessions(updated);
    setActiveSessionId(newS.id);
    setViewMode('setup');
    setIsAddSessionModal(false);
    setSessionNameInput('');
  };

  const deleteActiveSession = () => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    if (sessions.length <= 1) {
      showNotice(t('error'), '최소 1개의 조는 있어야 합니다.');
      return;
    }
    if (Platform.OS === 'web') {
      if (window.confirm(`'${activeSession.name}'를 삭제하시겠습니까?`)) {
        const updated = sessions.filter((s) => s.id !== activeSession.id);
        setSessions(updated);
        setActiveSessionId(updated[0].id);
      }
    } else {
      Alert.alert(t('delGroup'), `'${activeSession.name}'를 삭제하시겠습니까?`, [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('delete'),
          style: 'destructive',
          onPress: () => {
            const updated = sessions.filter((s) => s.id !== activeSession.id);
            setSessions(updated);
            setActiveSessionId(updated[0].id);
          }
        }
      ]);
    }
  };

  const createMatches = () => {
    if (!isAdmin || !activeSession || isBracketLocked) return;
    let n = leaguePlayers.length;
    let playersList = [...leaguePlayers];
    if (n % 2 !== 0) {
      playersList.push('DUMMY');
      n += 1;
    }
    let rounds = [];
    let fixed = playersList[0];
    let rotating = playersList.slice(1);
    for (let r = 0; r < n - 1; r++) {
      let roundMatches = [];
      if (fixed !== 'DUMMY' && rotating[rotating.length - 1] !== 'DUMMY') {
        roundMatches.push({ p1: fixed, p2: rotating[rotating.length - 1] });
      }
      for (let i = 0; i < (n - 2) / 2; i++) {
        let p1 = rotating[i];
        let p2 = rotating[rotating.length - 2 - i];
        if (p1 !== 'DUMMY' && p2 !== 'DUMMY') roundMatches.push({ p1, p2 });
      }
      rounds.push(roundMatches);
      rotating.unshift(rotating.pop());
    }
    let tempMatches = rounds.flat();
    let finalMatches = [];
    let lastMatchPlayers = [];
    while (tempMatches.length > 0) {
      let foundIndex = tempMatches.findIndex(
        (m) => !lastMatchPlayers.includes(m.p1) && !lastMatchPlayers.includes(m.p2)
      );
      let match = foundIndex !== -1 ? tempMatches.splice(foundIndex, 1)[0] : tempMatches.splice(0, 1)[0];
      finalMatches.push(match);
      lastMatchPlayers = [match.p1, match.p2];
    }
    let refCounts = {};
    leaguePlayers.forEach((p) => (refCounts[p] = 0));
    const baseTime = Date.now();
    let scheduleWithRefs = finalMatches.map((match, idx) => {
      let possibleRefs = leaguePlayers.filter((p) => p !== match.p1 && p !== match.p2);
      possibleRefs = shuffleArray(possibleRefs);
      possibleRefs.sort((a, b) => refCounts[a] - refCounts[b]);
      const bestRef = possibleRefs[0];
      refCounts[bestRef] += 1;
      return { id: `LM-${baseTime}-${idx}`, orgIdx: idx, ...match, referee: bestRef, s1: '', s2: '', completed: false };
    });

    const updated = sessions.map((s) =>
      s.id === activeSession.id ? { ...s, matches: scheduleWithRefs, tieBreakers: {}, isLocked: true } : s
    );
    setSessions(updated);
    setViewMode('board');
  };

  const generateSchedule = () => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    if (leaguePlayers.length < 3) {
      showNotice(t('notice'), t('minPlayersReq'));
      return;
    }
    if (leaguePlayers.length > 20) {
      showNotice(t('error'), t('leagueMaxError'));
      return;
    }
    createMatches();
  };

  // 조 초기화 (초기화 시에만 기존 대진표·잠금 해제)
  const resetMatches = () => {
    if (!isAdmin || !activeSession) return;
    const doReset = () => {
      setSessions(
        sessions.map((s) =>
          s.id === activeSession.id ? { ...s, players: [], matches: [], tieBreakers: {}, isLocked: false } : s
        )
      );
      setViewMode('setup');
    };
    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        doReset();
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('apply'), style: 'destructive', onPress: doReset }
      ]);
    }
  };

  const matchMap = useMemo(() => {
    const map = {};
    matches.forEach((m) => {
      map[getMatchKey(m.p1, m.p2)] = m;
    });
    return map;
  }, [matches]);

  const standings = useMemo(
    () => calculateStandingsData(leaguePlayers, matches, rankingSystem, matchMap, tieBreakers),
    [leaguePlayers, matches, rankingSystem, matchMap, tieBreakers]
  );

  const hasTies = useMemo(
    () => standings.some((s, i, arr) => i > 0 && s.rank === arr[i - 1].rank),
    [standings]
  );

  // 경기 점수 원자적 업데이트
  const handleScoreChange = useCallback(
    (mId, s1, s2) => {
      if (!canScore || !activeSession) return;
      if (typeof updateLeagueMatchScore === 'function') {
        updateLeagueMatchScore(activeSession.id, mId, s1, s2);
      }
    },
    [canScore, activeSession, updateLeagueMatchScore]
  );

  const updateTieBreaker = (playerName, priorityValue) => {
    if (!isAdmin || !activeSession) return;
    const updated = sessions.map((s) => {
      if (s.id === activeSession.id) {
        return { ...s, tieBreakers: { ...s.tieBreakers, [playerName]: parseInt(priorityValue, 10) || 0 } };
      }
      return s;
    });
    setSessions(updated);
  };

  const displayedMatches = useMemo(() => {
    let list = [...matches];
    if (scoreSort === 'name') {
      list.sort((a, b) => a.p1.localeCompare(b.p1));
    } else if (scoreSort === 'class') {
      list.sort((a, b) => extractNumber(a.p1) - extractNumber(b.p1));
    } else {
      list.sort((a, b) => (a.orgIdx ?? 0) - (b.orgIdx ?? 0));
    }
    return list;
  }, [matches, scoreSort]);

  const playerIndexMap = useMemo(() => {
    const map = {};
    leaguePlayers.forEach((p, idx) => (map[p] = idx + 1));
    return map;
  }, [leaguePlayers]);

  const matchSequenceText = useMemo(() => {
    return [...matches]
      .sort((a, b) => (a.orgIdx ?? 0) - (b.orgIdx ?? 0))
      .map((m) => `${playerIndexMap[m.p1]}-${playerIndexMap[m.p2]}`)
      .join(', ');
  }, [matches, playerIndexMap]);

  const captureAndSaveImage = async (targetRef, customPrefix = '리그전') => {
    try {
      if (!targetRef?.current) {
        showNotice(t('error'), '저장할 화면이 아직 준비되지 않았습니다.');
        return;
      }
      Keyboard.dismiss();
      const localUri = await captureViewToImage(targetRef, { format: 'png', quality: 0.85 });

      if (Platform.OS === 'web') {
        downloadImageOnWeb(
          localUri,
          `${customPrefix}_${activeSession?.name || '결과'}_${Date.now()}.png`
        );
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
      }
    } catch (error) {
      console.error('League image capture error:', error);
      showNotice(t('error'), `${t('saveFailed')}\n(${error?.message || '알 수 없는 오류'})`);
    }
  };

  const captureAndSaveIndividualImages = async () => {
    try {
      Keyboard.dismiss();
      setIsLeagueSaveModal(false);
      await new Promise((res) => setTimeout(res, 100));

      if (Platform.OS !== 'web') {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
      }

      let successCount = 0;
      for (let i = 0; i < displayedMatches.length; i++) {
        const m = displayedMatches[i];
        const targetRef = individualScorecardRefs.current[m.id];
        if (!targetRef) continue;
        const localUri = await captureViewToImage(targetRef, { format: 'png', quality: 0.85 });

        if (Platform.OS === 'web') {
          downloadImageOnWeb(
            localUri,
            `기록지_${activeSession?.name || ''}_${(m.orgIdx ?? i) + 1}경기_${m.p1}_vs_${m.p2}.png`
          );
          await new Promise((res) => setTimeout(res, 250));
        } else {
          await MediaLibrary.saveToLibraryAsync(localUri);
        }
        successCount++;
      }

      showNotice(t('saveSuccess'), t('individualSaveDone', { count: successCount }));
    } catch (error) {
      console.error('Individual scorecard capture error:', error);
      showNotice(t('error'), `${t('saveFailed')}\n(${error?.message || '알 수 없는 오류'})`);
    }
  };

  const handleSaveProgress = () => {
    Keyboard.dismiss();
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.activeElement?.blur?.();
    }
    showNotice(t('notice'), t('saveProgressMsg'));
  };

  const shareStandings = async () => {
    if (leaguePlayers.length === 0) return;
    const mappedText = standings
      .map((s) => t('leagueRankLine', { rank: s.rank, name: s.name, win: s.win, lose: s.lose, pts: s.scoreSum }))
      .join('\n');
    const msg = t('leagueResultText', { groupName: activeSession?.name || '', text: mappedText });

    try {
      const res = await shareTextSafe(msg, `${activeSession?.name || ''} 리그전 결과`);
      if (res?.method === 'clipboard') {
        showNotice('알림', '결과가 클립보드에 복사되었습니다.');
      }
    } catch (e) {
      showNotice(t('error'), '결과 공유 중 오류가 발생했습니다.');
    }
  };

  const saveTemplate = () => {
    if (!isAdmin) return;
    if (leaguePlayers.length === 0) {
      showNotice(t('notice'), t('saveListEmpty'));
      return;
    }
    if (savedTemplates.length >= 10) {
      showNotice(t('warning'), t('saveListMax'));
      return;
    }
    const newTemplate = { id: Date.now().toString(), players: [...leaguePlayers] };
    setSavedTemplates([...savedTemplates, newTemplate]);
    showNotice(t('saveSuccess'), t('saveListSuccess'));
  };

  const loadTemplate = (players) => {
    if (!isAdmin || !activeSession) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const sorted = sortPlayers(
      players.map((n) => globalPlayers.find((p) => p.name === n) || { name: n, club: DEFAULT_CLUB_KEY })
    ).map((p) => p.name);

    setSessions(
      sessions.map((s) => {
        if (s.id === activeSession.id) return { ...s, players: sorted, matches: [] };
        return s;
      })
    );
    showNotice(t('notice'), t('loadGroupSuccess'));
  };

  const deleteTemplate = (id) => {
    if (!isAdmin) return;
    setSavedTemplates(savedTemplates.filter((tpl) => tpl.id !== id));
  };

  const renderGridBoard = useMemo(() => {
    const statsMap = {};
    standings.forEach((s) => {
      statsMap[s.name] = s;
    });
    const gridWidth = 90 + leaguePlayers.length * 65 + 50 + 70;

    return (
      <View style={styles.gridContainer}>
        <ScrollView horizontal style={{ width: '100%' }} showsHorizontalScrollIndicator={false}>
          <View
            ref={gridCaptureRef}
            collapsable={false}
            style={{ backgroundColor: '#fcfcfc', paddingHorizontal: 5, paddingVertical: 15, alignSelf: 'flex-start' }}
          >
            <Text style={[styles.captureTitle, { marginBottom: 20, textAlign: 'left', width: gridWidth, paddingLeft: 5 }]}>
              {t('leagueBoardTitle', { groupName: activeSession?.name || '' })}
            </Text>

            <View>
              <View style={styles.row}>
                <View style={[styles.cell, styles.headerCell, { width: 90 }]}>
                  <Text style={styles.headerText}>{t('player')}</Text>
                </View>
                {leaguePlayers.map((p, i) => (
                  <View key={`h-${p}`} style={[styles.cell, styles.headerCell]}>
                    <Text style={[styles.headerText, { color: getColorForPlayer(p, isColorMode) }]}>
                      {i + 1}. {p}
                    </Text>
                  </View>
                ))}
                <View style={[styles.cell, styles.headerCell, { width: 50, backgroundColor: '#eef2f6' }]}>
                  <Text style={[styles.headerText, { color: '#1A73E8' }]}>{t('totalPoints')}</Text>
                </View>
                <View style={[styles.cell, styles.headerCell, { width: 70, backgroundColor: '#eef2f6' }]}>
                  <Text style={[styles.headerText, { color: '#555' }]}>비고</Text>
                </View>
              </View>

              {leaguePlayers.map((rowPlayer, r) => {
                const playerStats = statsMap[rowPlayer];
                const totalScore = playerStats ? playerStats.scoreSum : 0;
                return (
                  <View key={`r-${r}`} style={styles.row}>
                    <View style={[styles.cell, styles.labelCell, { width: 90 }]}>
                      <Text style={[styles.labelText, { color: getColorForPlayer(rowPlayer, isColorMode) }]}>
                        {r + 1}. {rowPlayer}
                      </Text>
                    </View>
                    {leaguePlayers.map((colPlayer, c) => {
                      const match = matchMap[getMatchKey(rowPlayer, colPlayer)];
                      const isSelf = rowPlayer === colPlayer;
                      let displayScore = '';
                      if (!isSelf && match?.completed) {
                        displayScore = match.p1 === rowPlayer ? match.s1 || '0' : match.s2 || '0';
                      }
                      return (
                        <View key={`c-${c}`} style={[styles.cell, isSelf && { backgroundColor: '#eee' }]}>
                          {!isSelf && match?.completed && <Text style={styles.gridScore}>{displayScore}</Text>}
                        </View>
                      );
                    })}
                    <View style={[styles.cell, { width: 50, backgroundColor: '#f8f9fa' }]}>
                      <Text style={[styles.gridScore, { color: '#333' }]}>{totalScore}</Text>
                    </View>
                    <View style={[styles.cell, { width: 70, backgroundColor: '#fff' }]} />
                  </View>
                );
              })}
            </View>

            <View style={{ width: gridWidth, marginTop: 15, paddingHorizontal: 5 }}>
              <Text style={{ fontSize: 11, color: '#666', lineHeight: 18 }}>
                <Text style={{ fontWeight: 'bold' }}>{t('matchOrder')}</Text> {matchSequenceText}
              </Text>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }, [leaguePlayers, matchMap, standings, t, isColorMode, matchSequenceText, activeSession?.name]);

  // 전체 조 상위권 요약 모달 (현황판 및 편성 화면 공용)
  const renderSummaryModal = () =>
    isSummaryModal && (
      <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsSummaryModal(false)}>
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { height: '80%', padding: 0 }]}>
            <View style={{ backgroundColor: '#1A73E8', padding: 18, borderTopLeftRadius: 15, borderTopRightRadius: 15 }}>
              <Text style={{ color: '#fff', fontSize: 17, fontWeight: 'bold', textAlign: 'center' }}>
                {t('summaryTitle')}
              </Text>
            </View>
            <ScrollView style={{ flex: 1 }}>
              <View ref={summaryCaptureRef} collapsable={false} style={{ padding: 18, backgroundColor: '#fff' }}>
                {sessions.map((s) => {
                  const sMap = {};
                  (s.matches || []).forEach((m) => {
                    sMap[getMatchKey(m.p1, m.p2)] = m;
                  });
                  const st = calculateStandingsData(
                    s.players || [],
                    s.matches || [],
                    rankingSystem,
                    sMap,
                    s.tieBreakers || {}
                  );
                  return (
                    <View key={`sum-${s.id}`} style={{ marginBottom: 18, backgroundColor: '#f9f9f9', borderRadius: 10, padding: 14, borderWidth: 1, borderColor: '#eee' }}>
                      <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1A73E8', marginBottom: 8 }}>📌 {s.name}</Text>
                      {(s.matches || []).length === 0 ? (
                        <Text style={{ color: '#999', fontSize: 13 }}>{t('noDataGroup')}</Text>
                      ) : (
                        st.slice(0, 3).map((playerStat, i) => (
                          <View key={`sum-p-${playerStat.name}`} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                            <Text style={{ width: 35, fontWeight: 'bold', color: i === 0 ? '#FBC02D' : i === 1 ? '#9E9E9E' : '#795548' }}>
                              {playerStat.rank}위
                            </Text>
                            <Text style={{ flex: 1, fontWeight: '600', color: '#333' }}>{playerStat.name}</Text>
                            <Text style={{ fontSize: 12, color: '#666' }}>
                              {playerStat.win}승 {playerStat.lose}패 ({playerStat.scoreSum}점)
                            </Text>
                          </View>
                        ))
                      )}
                    </View>
                  );
                })}
              </View>
            </ScrollView>
            <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: '#eee' }}>
              <TouchableOpacity style={{ flex: 1, padding: 14, backgroundColor: '#f0f0f0', alignItems: 'center' }} onPress={() => setIsSummaryModal(false)}>
                <Text style={{ fontWeight: 'bold', color: '#555' }}>{t('close')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={{ flex: 1, padding: 14, backgroundColor: '#1A73E8', alignItems: 'center' }} onPress={() => captureAndSaveImage(summaryCaptureRef, '전체조_요약')}>
                <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveImage')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    );

  // ==========================================
  // 1) 실시간 리그전 현황판 (관전자·진행자·대진표 생성 완료된 운영자)
  // ==========================================
  if (effectiveView === 'board') {
    return (
      <View style={styles.screenContainer}>
        <View style={styles.header}>
          {isAdmin ? (
            <TouchableOpacity onPress={() => setViewMode('setup')}>
              <Text style={styles.backBtn}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={handleBack}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.headerTitle}>
            {t('prelimBoard', { groupName: activeSession?.name || '' })}{' '}
            {isScorer ? '(진행자)' : !isAdmin ? '(관전)' : ''}
          </Text>
          {canScore ? (
            <TouchableOpacity onPress={handleSaveProgress}>
              <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('saveProgress')}</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 50 }} />
          )}
        </View>

        {/* 상단 조 탭 */}
        <View style={styles.sessionTabContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
          >
            {sessions.map((s) => (
              <TouchableOpacity
                key={s.id}
                style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
                onPress={() => {
                  setActiveSessionId(s.id);
                  setViewMode('auto');
                }}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsSummaryModal(true)}>
              <Text style={styles.summaryBtnText}>{t('summaryBtn')}</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>

        {matches.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
            <Text style={{ fontSize: 16, color: '#666', textAlign: 'center', lineHeight: 24 }}>
              {t('waitingLeagueStart', { groupName: activeSession?.name || '' })}
            </Text>
          </View>
        ) : (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: 200, flexGrow: 1 }}
            keyboardShouldPersistTaps="always"
          >
            {/* 대진표 완료 후에도 운영자가 승점제/승패제를 선택할 수 있는 실시간 바 */}
            {isAdmin && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: '#f4f7fb',
                  paddingVertical: 8,
                  paddingHorizontal: 15,
                  borderBottomWidth: 1,
                  borderColor: '#dce6f7'
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>
                  ⚖️ {t('rankingMethodTitle')}
                </Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity
                    onPress={() => setRankingSystem('points')}
                    style={{
                      paddingVertical: 5,
                      paddingHorizontal: 10,
                      borderRadius: 14,
                      backgroundColor: rankingSystem === 'points' ? '#1A73E8' : '#fff',
                      borderWidth: 1,
                      borderColor: '#1A73E8'
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: 'bold', color: rankingSystem === 'points' ? '#fff' : '#1A73E8' }}>
                      {t('rankPoints')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setRankingSystem('wins')}
                    style={{
                      paddingVertical: 5,
                      paddingHorizontal: 10,
                      borderRadius: 14,
                      backgroundColor: rankingSystem === 'wins' ? '#1A73E8' : '#fff',
                      borderWidth: 1,
                      borderColor: '#1A73E8'
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: 'bold', color: rankingSystem === 'wins' ? '#fff' : '#1A73E8' }}>
                      {t('rankWins')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <View style={{ paddingTop: 15 }}>
              {renderGridBoard}
              <View
                ref={standingsCaptureRef}
                collapsable={false}
                style={[styles.rankSection, { backgroundColor: '#fcfcfc' }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.sectionTitle}>{t('detailedStandings')}</Text>
                  {isAdmin && hasTies && (
                    <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsTieBreakerModal(true)}>
                      <Text style={styles.summaryBtnText}>{t('tieBreakerBtn')}</Text>
                    </TouchableOpacity>
                  )}
                </View>

                <View style={[styles.rankRow, { borderBottomWidth: 1, borderColor: '#aaa', paddingBottom: 5 }]}>
                  <Text style={{ width: 45, fontSize: 12, color: '#666', fontWeight: 'bold' }}>{t('rank')}</Text>
                  <Text style={{ flex: 1, fontSize: 12, color: '#666', fontWeight: 'bold' }}>{t('name')}</Text>
                  <Text style={{ width: 65, fontSize: 12, color: '#666', fontWeight: 'bold', textAlign: 'center' }}>
                    {t('winLoss')}
                  </Text>
                  <Text style={{ width: 55, fontSize: 12, color: '#666', fontWeight: 'bold', textAlign: 'right' }}>
                    {t('totalPoints')}
                  </Text>
                </View>
                {standings.map((s, i) => {
                  const isTied =
                    (i > 0 && standings[i - 1].rank === s.rank) ||
                    (i < standings.length - 1 && standings[i + 1].rank === s.rank);
                  return (
                    <View key={`rank-${s.name}`} style={[styles.rankRow, isTied && { backgroundColor: '#FFF9C4' }]}>
                      <Text style={{ width: 45 }}>
                        {s.rank}
                        {isTied && <Text style={{ color: '#EA4335', fontSize: 10 }}>({s.internalRank})</Text>}
                      </Text>
                      <Text style={{ flex: 1, fontWeight: 'bold', color: getColorForPlayer(s.name, isColorMode) }}>
                        {s.name}
                      </Text>
                      <Text style={{ width: 65, textAlign: 'center' }}>
                        {t('winLossFormat', { win: s.win, lose: s.lose })}
                      </Text>
                      <Text style={{ width: 55, textAlign: 'right', color: '#1A73E8', fontWeight: 'bold' }}>
                        {s.scoreSum}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            <View style={{ paddingHorizontal: 15, marginTop: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 6 }}>
                <Text style={styles.sectionTitle}>{canScore ? t('scoreBoard') : t('spectatorScoreBoard')}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <TouchableOpacity
                    onPress={() => setIsColorMode(!isColorMode)}
                    style={[styles.sortBtn, isColorMode && { backgroundColor: '#eef2f6', borderColor: '#1A73E8' }]}
                  >
                    <Text style={[styles.sortBtnText, isColorMode && { color: '#1A73E8' }]}>{t('colorMode')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('default')}
                    style={[styles.sortBtn, scoreSort === 'default' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'default' && { color: '#fff' }]}>{t('sortDefault')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('name')}
                    style={[styles.sortBtn, scoreSort === 'name' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'name' && { color: '#fff' }]}>{t('sortName')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('class')}
                    style={[styles.sortBtn, scoreSort === 'class' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'class' && { color: '#fff' }]}>{t('sortClass')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            <View style={{ backgroundColor: '#fcfcfc', paddingVertical: 10 }}>
              {displayedMatches.map((m, i) => (
                <LeagueMatchCard
                  key={m.id}
                  matchInfo={m}
                  idx={m.orgIdx ?? i}
                  updateScore={handleScoreChange}
                  isColorMode={isColorMode}
                  canScore={canScore}
                />
              ))}
            </View>

            <View style={{ flexDirection: 'row', paddingHorizontal: 15, marginTop: 20, marginBottom: 15 }}>
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#FBBC04' }]} onPress={shareStandings}>
                <Text style={styles.actionBtn3Text}>📤 결과 공유</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#34A853', marginHorizontal: 8 }]}
                onPress={() => setIsLeagueSaveModal(true)}
              >
                <Text style={styles.actionBtn3Text}>⬇️ 이미지 저장</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#5F6368' }]}
                onPress={async () => {
                  try {
                    await printViewOnWeb(gridCaptureRef, `${activeSession?.name || '리그전'} 현황판`);
                  } catch (e) {
                    console.error('League print error:', e);
                    showNotice(t('error'), '인쇄 화면 준비에 실패했습니다: ' + (e?.message || ''));
                  }
                }}
              >
                <Text style={styles.actionBtn3Text}>🖨️ 결과 인쇄</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        )}

        {/* 동률 순위 결정 모달 */}
        {isAdmin && isTieBreakerModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsTieBreakerModal(false)}>
            <View style={styles.modalBg}>
              <View style={[styles.modalBox, { height: '70%', padding: 22 }]}>
                <Text style={styles.sectionTitle}>{t('tieBreakerTitle')}</Text>
                <Text style={{ fontSize: 12, color: '#666', marginBottom: 14 }}>{t('tieBreakerDesc')}</Text>
                <ScrollView style={{ flex: 1 }}>
                  {[
                    ...new Set(
                      standings
                        .filter(
                          (s, i, arr) =>
                            (i > 0 && s.rank === arr[i - 1].rank) ||
                            (i < arr.length - 1 && s.rank === arr[i + 1].rank)
                        )
                        .map((s) => s.rank)
                    )
                  ].map((r) => (
                    <View key={`tie-r-${r}`} style={{ marginBottom: 16, backgroundColor: '#f9f9f9', padding: 10, borderRadius: 8 }}>
                      <Text style={{ fontWeight: 'bold', color: '#1A73E8', marginBottom: 8 }}>공동 {r}위 그룹</Text>
                      {standings
                        .filter((s) => s.rank === r)
                        .map((p) => (
                          <View key={`tie-p-${p.name}`} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                            <Text style={{ flex: 1, fontWeight: '600', color: '#333' }}>{p.name}</Text>
                            <Text style={{ fontSize: 12, marginRight: 8 }}>우선순위:</Text>
                            <TextInput
                              style={{ borderWidth: 1, borderColor: '#ccc', borderRadius: 5, width: 42, textAlign: 'center', padding: 5, backgroundColor: '#fff' }}
                              keyboardType="numeric"
                              value={String(tieBreakers[p.name] || '')}
                              placeholder="0"
                              onChangeText={(v) => updateTieBreaker(p.name, v)}
                            />
                          </View>
                        ))}
                    </View>
                  ))}
                </ScrollView>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, marginTop: 12 }]}
                  onPress={() => setIsTieBreakerModal(false)}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>확인 및 적용</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {/* 이미지 저장 모달 */}
        {isLeagueSaveModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsLeagueSaveModal(false)}>
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={styles.sectionTitle}>{t('selectSaveOption')}</Text>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    setIsLeagueSaveModal(false);
                    setTimeout(() => {
                      captureAndSaveImage(gridCaptureRef, '리그전_현황판');
                    }, 100);
                  }}
                >
                  <Text style={styles.exportListText}>📊 {t('saveGrid')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    setIsLeagueSaveModal(false);
                    setTimeout(() => {
                      captureAndSaveImage(standingsCaptureRef, '리그전_순위표');
                    }, 100);
                  }}
                >
                  <Text style={styles.exportListText}>🏆 {t('saveStandings')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    setIsLeagueSaveModal(false);
                    setTimeout(() => {
                      captureAndSaveImage(printableScorecardsRef, '리그전_전체기록지');
                    }, 100);
                  }}
                >
                  <Text style={styles.exportListText}>🖨️ {t('savePrintableScorecards')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.exportListItem} onPress={captureAndSaveIndividualImages}>
                  <Text style={styles.exportListText}>🖨️ {t('saveIndividualScorecards')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, marginTop: 14 }]}
                  onPress={() => setIsLeagueSaveModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {renderSummaryModal()}

        {/* 숨겨진 심판 기록지 출력용 영역 */}
        <View pointerEvents="none" style={{ position: 'absolute', top: -10000, left: 0, opacity: 0 }}>
          <View ref={printableScorecardsRef} collapsable={false} style={{ width: 800, backgroundColor: '#fff', padding: 20 }}>
            <Text style={{ fontSize: 22, fontWeight: 'bold', textAlign: 'center', marginBottom: 24 }}>
              {t('matchScorecardTitle', { groupName: activeSession?.name || '' })}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              {displayedMatches.map((m, i) => (
                <View
                  key={`print-${m.id}`}
                  ref={(el) => (individualScorecardRefs.current[m.id] = el)}
                  collapsable={false}
                  style={{ width: '48%', borderWidth: 2, borderColor: '#000', marginBottom: 18, padding: 14, borderRadius: 10, backgroundColor: '#fff' }}
                >
                  <Text style={{ fontSize: 14, fontWeight: 'bold', textAlign: 'center', marginBottom: 12, color: '#1A73E8' }}>
                    [ {activeSession?.name} ]
                  </Text>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#ccc', paddingBottom: 8, marginBottom: 12 }}>
                    <Text style={{ fontSize: 16, fontWeight: 'bold' }}>제 {(m.orgIdx ?? i) + 1}경기</Text>
                    <Text style={{ fontSize: 14 }}>{t('matchRefAndTable', { ref: m.referee || m.ref || '______' })}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', marginBottom: 16 }}>
                    <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{m.p1}</Text>
                    <Text style={{ fontSize: 15, color: '#666', marginHorizontal: 8 }}>VS</Text>
                    <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{m.p2}</Text>
                  </View>
                  {[1, 2, 3, 4, 5].map((g) => (
                    <View key={`g-${g}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
                      <Text style={{ width: 60, fontSize: 14, color: '#555' }}>{t('gameNum', { num: g })}</Text>
                      <View style={{ width: 55, height: 32, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                      <Text style={{ marginHorizontal: 12, fontSize: 16 }}>:</Text>
                      <View style={{ width: 55, height: 32, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                    </View>
                  ))}
                  <View style={{ borderTopWidth: 2, borderColor: '#000', paddingTop: 10, marginTop: 8, alignItems: 'center' }}>
                    <Text style={{ fontWeight: 'bold', fontSize: 14 }}>{t('finalWinner')}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        </View>
      </View>
    );
  }

  // ==========================================
  // 2) 운영자 전용: 리그전 조 편성 및 순위 기준 설정 화면
  // ==========================================
  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBack}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('prelimSetup')}</Text>
        <View style={{ width: 50 }} />
      </View>

      <View style={styles.sessionTabContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
        >
          {sessions.map((s) => (
            <TouchableOpacity
              key={s.id}
              style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
              onPress={() => {
                setActiveSessionId(s.id);
                setViewMode('auto');
              }}
            >
              <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                {s.name}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={styles.sessionTabAdd} onPress={() => setIsAddSessionModal(true)}>
            <Text style={styles.sessionTabAddText}>{t('addGroup')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsSummaryModal(true)}>
            <Text style={styles.summaryBtnText}>{t('summaryBtn')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 60 }} keyboardShouldPersistTaps="always">
        <View style={styles.leagueSection}>
          {isBracketLocked && (
            <View style={{ backgroundColor: '#FFF8E1', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#FFE082', marginBottom: 14 }}>
              <Text style={{ fontSize: 12, color: '#795548', fontWeight: 'bold', lineHeight: 18 }}>
                {t('bracketLockedBanner')}
              </Text>
            </View>
          )}

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>📌 [{activeSession?.name}] 명단 설정</Text>
            {!isBracketLocked && (
              <TouchableOpacity onPress={deleteActiveSession}>
                <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
              </TouchableOpacity>
            )}
          </View>

          {!isBracketLocked && (
            <>
              <Text style={[styles.sectionTitle, { marginTop: 10 }]}>{t('loadFromDb')}</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: 10, maxHeight: 50 }}
                contentContainerStyle={{ alignItems: 'center' }}
              >
                <TouchableOpacity
                  style={[styles.clubTab, !clubFilter && styles.clubTabActive]}
                  onPress={() => setClubFilter(null)}
                >
                  <Text style={[styles.clubTabText, !clubFilter && styles.clubTabTextActive]}>{t('all')}</Text>
                </TouchableOpacity>
                {clubs.map((c) => (
                  <TouchableOpacity
                    key={c}
                    style={[styles.clubTab, clubFilter === c && styles.clubTabActive]}
                    onPress={() => setClubFilter(c)}
                  >
                    <Text style={[styles.clubTabText, clubFilter === c && styles.clubTabTextActive]}>
                      {getDisplayClubName(c, t)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <Text style={styles.infoText}>{t('swipeInstruction')}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 15, paddingBottom: 5 }}>
                {availablePlayers.length === 0 ? (
                  <Text style={{ color: '#999', marginVertical: 10 }}>{t('noAvailablePlayers')}</Text>
                ) : (
                  availablePlayers.map((pName) => (
                    <TouchableOpacity key={`avail-${pName}`} style={[styles.inactiveTag, { marginBottom: 0 }]} onPress={() => addPlayer(pName)}>
                      <Text style={{ color: '#555' }}>{pName} +</Text>
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            </>
          )}

          <Text style={[styles.sectionTitle, { marginTop: 8 }]}>
            {t('confirmedPlayers', { groupName: activeSession?.name || '', count: leaguePlayers.length })}
          </Text>
          <View style={[styles.tagWrap, { minHeight: 50, padding: 10, backgroundColor: '#f9f9f9', borderRadius: 8 }]}>
            {leaguePlayers.length === 0 ? <Text style={{ color: '#999' }}>{t('noSelectedPlayers')}</Text> : null}
            {leaguePlayers.map((p) => (
              <TouchableOpacity
                key={`selected-${p}`}
                disabled={isBracketLocked}
                style={[styles.tag, isBracketLocked && { opacity: 0.85 }]}
                onPress={() => removePlayer(p)}
              >
                <Text>{isBracketLocked ? p : `${p} ✕`}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {matches.length > 0 ? (
            <View style={{ flexDirection: 'row', marginTop: 20, gap: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, backgroundColor: '#34A853' }]}
                onPress={() => setViewMode('board')}
              >
                <Text style={styles.genBtnText}>{t('enterBoardBtn', { groupName: activeSession?.name || '' })}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.genBtn, { backgroundColor: '#EA4335' }]} onPress={resetMatches}>
                <Text style={styles.genBtnText}>{t('resetBoardBtn')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={[styles.genBtn, { marginTop: 20 }]} onPress={generateSchedule}>
              <Text style={styles.genBtnText}>{t('genMatchesBtn')}</Text>
            </TouchableOpacity>
          )}

          {/* 대진표 완료 후에도 항상 선택 가능한 순위 산정 기준 (승점제 / 승패제) */}
          <Text style={[styles.sectionTitle, { marginTop: 28 }]}>{t('rankingMethodTitle')}</Text>
          <View style={styles.radioGroup}>
            <TouchableOpacity
              style={[styles.radioBtn, rankingSystem === 'points' && styles.radioBtnActive]}
              onPress={() => setRankingSystem('points')}
            >
              <Text style={[styles.radioText, rankingSystem === 'points' && styles.radioTextActive]}>
                {t('rankPoints')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.radioBtn, rankingSystem === 'wins' && styles.radioBtnActive]}
              onPress={() => setRankingSystem('wins')}
            >
              <Text style={[styles.radioText, rankingSystem === 'wins' && styles.radioTextActive]}>
                {t('rankWins')}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={{ marginTop: 24, borderTopWidth: 1, borderColor: '#eee', paddingTop: 18 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.sectionTitle}>{t('savedGroupsInfo')}</Text>
              <TouchableOpacity style={styles.saveGroupBtn} onPress={saveTemplate}>
                <Text style={styles.saveGroupBtnText}>{t('saveCurrentList')}</Text>
              </TouchableOpacity>
            </View>
            {savedTemplates.length === 0 ? (
              <Text style={{ color: '#999', textAlign: 'center', padding: 10 }}>{t('noSavedGroups')}</Text>
            ) : (
              savedTemplates.map((template, index) => (
                <View key={template.id} style={styles.groupRow}>
                  <Text style={styles.groupName}>{t('template', { index: index + 1 })}</Text>
                  <Text style={styles.groupPlayers} numberOfLines={2}>
                    {template.players.join(', ')}
                  </Text>
                  <View style={styles.groupActionBtnWrap}>
                    {!isBracketLocked && (
                      <TouchableOpacity style={styles.groupLoadBtn} onPress={() => loadTemplate(template.players)}>
                        <Text style={styles.groupActionText}>{t('load')}</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={styles.groupDelBtn} onPress={() => deleteTemplate(template.id)}>
                      <Text style={styles.groupActionText}>{t('delete')}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </View>
        </View>
      </ScrollView>

      {renderSummaryModal()}

      {/* 조 추가 모달 */}
      {isAddSessionModal && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsAddSessionModal(false)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 24 }]}>
              <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, width: '100%', marginBottom: 20 }]}
                placeholder={t('groupNamePlaceholder')}
                placeholderTextColor="#999"
                value={sessionNameInput}
                onChangeText={setSessionNameInput}
                maxLength={15}
              />
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={() => setIsAddSessionModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={addNewSession}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}