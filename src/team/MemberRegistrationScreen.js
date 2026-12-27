// src/team/MemberRegistrationScreen.js
// v14.2 공용 선수 관리 DB 사전 회원(선수) 등록 신청 · 조회 · 수정 · 운영자 승인 화면
// - 대회가 개설되기 전에도 참가신청 화면과 동일한 UI로 미리 회원(선수) 등록 신청
// - 운영자 승인 시 공용 선수 DB(global/playerDb)에 자동 등록되어 향후 모든 대회 참가신청 및 참가선수 PIN 로그인 즉시 사용

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  Platform,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import {
  collection,
  doc,
  addDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, ensureAnonymousAuth } from '../../firebaseConfig';
import {
  GRADES,
  getGradeLabel,
} from './teamDivisionUtils';
import {
  DEFAULT_CLUB_KEY,
  hasDecimalGradeError,
  parseStrictPublicGrade,
  stripGradeSuffix,
  ensurePlayerId,
  normalizePlayerRecord,
  formatPlayerDbLabel,
  formatPlayerShortName,
  splitPlayerNameAndGrade,
} from '../../appUtils';

const showMsg = (title, msg) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.alert(`${title}\n\n${msg}`);
  } else {
    Alert.alert(title, msg);
  }
};

const askConfirm = (title, msg, onYes) => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${msg}`)) onYes();
  } else {
    Alert.alert(title, msg, [
      { text: '취소', style: 'cancel' },
      { text: '확인', style: 'destructive', onPress: onYes },
    ]);
  }
};

const normPure = (s) => stripGradeSuffix(s);

export default function MemberRegistrationScreen({
  db,
  isAdmin = false,
  initialSubTab = null, // 'apply' | 'lookup' | 'manage'
  globalPlayers = [],
  globalClubs = [],
  onSyncPlayersToDb = null, // async (playerList) => void
  onOpenPlayerLogin = null,
  onOpenPlayerDb = null,
  onBack,
}) {
  const normalizedDb = useMemo(
    () => (globalPlayers || []).map(normalizePlayerRecord).filter((p) => p.name),
    [globalPlayers]
  );

  // 기존 등록된 동호회 빠른 선택 목록
  const availableClubs = useMemo(() => {
    const set = new Set();
    (globalClubs || []).forEach((c) => {
      const s = String(c || '').trim();
      if (s && s !== DEFAULT_CLUB_KEY && s !== '기본동호회' && s !== '기본클럽') set.add(s);
    });
    normalizedDb.forEach((p) => {
      const s = String(p.club || '').trim();
      if (s && s !== DEFAULT_CLUB_KEY && s !== '기본동호회' && s !== '기본클럽') set.add(s);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
  }, [globalClubs, normalizedDb]);

  // 회원 가입 신청 목록 (운영자는 실시간 구독, 일반 신청자는 조회·제출 시 안전 조회)
  const [requests, setRequests] = useState([]);
  const [loadingReqs, setLoadingReqs] = useState(Boolean(isAdmin));

  const fetchRequestsOnce = useCallback(async () => {
    if (!db) return [];
    await ensureAnonymousAuth().catch(() => null);
    try {
      const snap = await getDocs(collection(db, 'player_member_requests'));
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)));
      setRequests(list);
      return list;
    } catch (_) {
      return [];
    }
  }, [db]);

  useEffect(() => {
    if (!db) {
      setLoadingReqs(false);
      return;
    }
    if (!isAdmin) {
      setLoadingReqs(false);
      return;
    }
    setLoadingReqs(true);
    const unsub = onSnapshot(
      collection(db, 'player_member_requests'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)));
        setRequests(list);
        setLoadingReqs(false);
      },
      () => setLoadingReqs(false)
    );
    return () => unsub();
  }, [db, isAdmin]);

  const pendingReqs = useMemo(
    () => requests.filter((r) => r.status === 'pending'),
    [requests]
  );
  const processedReqs = useMemo(
    () => requests.filter((r) => r.status === 'approved' || r.status === 'rejected'),
    [requests]
  );

  // 내부 서브탭: 'apply' | 'lookup' | 'manage'
  const [subTab, setSubTab] = useState(() => {
    if (initialSubTab === 'manage' && isAdmin) return 'manage';
    if (initialSubTab === 'lookup') return 'lookup';
    if (isAdmin && initialSubTab !== 'apply') return 'manage';
    return 'apply';
  });

  useEffect(() => {
    if (initialSubTab === 'manage' && isAdmin) setSubTab('manage');
    else if (initialSubTab === 'apply') setSubTab('apply');
    else if (initialSubTab === 'lookup') setSubTab('lookup');
  }, [initialSubTab, isAdmin]);

  // ===== 1. 회원 등록 신청 폼 상태 (참가신청 화면 기반) =====
  const [realName, setRealName] = useState('');
  const [clubName, setClubName] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [gender, setGender] = useState('male');
  const [grade, setGrade] = useState(6);
  const [gradePlus, setGradePlus] = useState(false);
  const [gradePm, setGradePm] = useState('');
  const [gradeText, setGradeText] = useState('6');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // ===== 2. 내 신청 조회 · 수정 상태 =====
  const [lookupName, setLookupName] = useState('');
  const [lookupPin, setLookupPin] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupResult, setLookupResult] = useState(null); // { dbMatches: [], reqMatches: [] }
  const [editingReqId, setEditingReqId] = useState(null);
  const [editClub, setEditClub] = useState('');
  const [editGender, setEditGender] = useState('male');
  const [editGrade, setEditGrade] = useState(6);
  const [editGradePm, setEditGradePm] = useState('');
  const [editNote, setEditNote] = useState('');

  // 실시간 미리보기 표기
  const previewShortName = useMemo(
    () => formatPlayerShortName(realName.trim() || '홍길동', grade, gradePm),
    [realName, grade, gradePm]
  );
  const previewDbLabel = useMemo(
    () =>
      formatPlayerDbLabel({
        realName: realName.trim() || '홍길동',
        grade,
        gradePlus: gradePm === '+',
        plusMinus: gradePm,
      }),
    [realName, grade, gradePm]
  );

  // 입력 성명과 동일한 기존 공용 DB 선수 실시간 안내 (중복 가입 방지 도우미)
  const existingDbSameName = useMemo(() => {
    const pure = normPure(realName);
    if (!pure || pure.length < 2) return [];
    return normalizedDb.filter((p) => normPure(p.realName || p.name) === pure);
  }, [realName, normalizedDb]);

  // ===== 회원 등록 신청 제출 =====
  const handleSubmit = async () => {
    if (submitting) return;
    const cleanReal = realName.trim();
    const cleanPin = pinCode.replace(/[^0-9]/g, '').trim();
    const cleanClub = clubName.trim();

    if (!cleanReal) {
      showMsg('입력 확인', '성명을 반드시 입력해 주세요.');
      return;
    }
    if (hasDecimalGradeError(cleanReal) || hasDecimalGradeError(gradeText)) {
      showMsg('입력 오류', '부수에는 소수점(예: 7.2)을 입력할 수 없습니다. 선수부 또는 1~15 정수(+ / - 선택)만 입력해 주세요.');
      return;
    }
    if (grade === null || grade === undefined || !Number.isInteger(Number(grade))) {
      showMsg('부수 확인', '부수(선수부 또는 1~15 정수)를 반드시 선택하거나 입력해 주세요.');
      return;
    }
    if (cleanPin.length !== 4) {
      showMsg('PIN 확인', '향후 참가선수 로그인 및 대회 신청 조회용 4자리 숫자 PIN 번호를 입력해 주세요.');
      return;
    }

    setSubmitting(true);
    try {
      await ensureAnonymousAuth().catch(() => null);
      const latestReqs = isAdmin ? requests : await fetchRequestsOnce();

      const pureIn = normPure(cleanReal);
      const shortDisplayName = formatPlayerShortName(cleanReal, grade, gradePm);

      // 1) 공용 DB 동명이인 동일 PIN 충돌 검사
      const dupInDb = normalizedDb.find((p) => {
        const pPin = String(p.pin || p.scorerPin || '').replace(/[^0-9]/g, '');
        return normPure(p.realName || p.name) === pureIn && pPin === cleanPin;
      });
      if (dupInDb) {
        showMsg(
          '이미 등록된 회원',
          `[${formatPlayerDbLabel(dupInDb)}] 님은 이미 공용 선수 DB에 같은 PIN 번호로 등록되어 있습니다.\n바로 [참가선수 로그인]을 이용하시거나, 동명이인인 경우 다른 4자리 PIN 번호를 입력해 주세요.`
        );
        return;
      }

      // 2) 승인 대기 중인 신청서 중복 검사
      const dupInPending = (latestReqs || []).find(
        (r) =>
          r.status === 'pending' &&
          normPure(r.realName || r.name) === pureIn &&
          String(r.pin || '').replace(/[^0-9]/g, '') === cleanPin
      );
      if (dupInPending) {
        showMsg(
          '중복 신청 안내',
          `[${dupInPending.name || cleanReal}] 님의 회원 등록 신청이 이미 승인 대기 중입니다.\n[🔍 신청 조회 · 수정] 탭에서 진행 상태를 확인하실 수 있습니다.`
        );
        return;
      }

      const playerId = ensurePlayerId(null);

      // 운영자 직접 등록 시: 공용 선수 DB에 즉시 등록
      if (isAdmin && typeof onSyncPlayersToDb === 'function') {
        await onSyncPlayersToDb([
          {
            playerId,
            realName: cleanReal,
            grade,
            gradePlus: gradePm === '+',
            plusMinus: gradePm,
            gender,
            club: cleanClub,
            pin: cleanPin,
            note: note.trim(),
          },
        ]);

        setRealName('');
        setClubName('');
        setPinCode('');
        setNote('');
        showMsg(
          '회원 등록 완료',
          `[${shortDisplayName}] 회원이 공용 선수 DB에 즉시 등록되었습니다.\n이제 참가선수 PIN 로그인 및 모든 대회 참가 신청 시 바로 불러올 수 있습니다.`
        );
        return;
      }

      // 일반 방문자 신청 시: player_member_requests 컬렉션에 승인 대기(pending) 저장
      const uid = auth.currentUser?.uid || '';
      await addDoc(collection(db, 'player_member_requests'), {
        playerId,
        createdByUid: uid,
        name: shortDisplayName,
        realName: cleanReal,
        grade,
        gradePlus: gradePm === '+',
        plusMinus: gradePm,
        gender,
        club: cleanClub || DEFAULT_CLUB_KEY,
        clubName: cleanClub,
        pin: cleanPin,
        note: note.trim(),
        status: 'pending',
        createdAtMs: Date.now(),
        createdAt: serverTimestamp(),
      });

      setRealName('');
      setClubName('');
      setPinCode('');
      setNote('');

      showMsg(
        '회원 등록 신청 완료',
        `[${previewDbLabel}] 님의 공용 선수 DB 회원 등록 신청이 접수되었습니다.\n\n운영자 승인 후 공용 선수 DB에 등록되며, 승인 완료 즉시 입력하신 성명과 4자리 PIN으로 참가선수 로그인 및 대회 참가 신청을 간편하게 이용하실 수 있습니다.`
      );
    } catch (err) {
      showMsg(
        '신청 오류',
        `회원 등록 신청 중 오류가 발생했습니다.\n(${err?.message || 'Firestore 보안 규칙의 player_member_requests 설정을 확인해 주세요.'})`
      );
    } finally {
      setSubmitting(false);
    }
  };

  // ===== 내 회원 신청 조회 =====
  const handleLookup = async () => {
    const qPure = normPure(lookupName);
    const qPin = lookupPin.replace(/[^0-9]/g, '').trim();
    if (!qPure) {
      showMsg('입력 확인', '조회할 성명을 입력해 주세요.');
      return;
    }
    if (!isAdmin && qPin.length !== 4) {
      showMsg('PIN 확인', '신청 시 등록한 4자리 숫자 PIN 번호를 입력해 주세요.');
      return;
    }

    setLookingUp(true);
    try {
      const latestReqs = isAdmin ? requests : await fetchRequestsOnce();

      const dbMatches = normalizedDb.filter((p) => {
        if (normPure(p.realName || p.name) !== qPure) return false;
        if (isAdmin) return true;
        const pPin = String(p.pin || p.scorerPin || '').replace(/[^0-9]/g, '');
        return pPin.length === 4 && pPin === qPin;
      });

      const reqMatches = (latestReqs || []).filter((r) => {
        if (normPure(r.realName || r.name) !== qPure) return false;
        if (isAdmin) return true;
        const rPin = String(r.pin || '').replace(/[^0-9]/g, '');
        return rPin.length === 4 && rPin === qPin;
      });

      if (dbMatches.length === 0 && reqMatches.length === 0) {
        setLookupResult(null);
        showMsg(
          '조회 결과 없음',
          '일치하는 회원 등록 정보나 신청 내역을 찾을 수 없습니다.\n성명과 4자리 PIN 번호를 확인해 주세요.'
        );
        return;
      }

      setLookupResult({ dbMatches, reqMatches });
      setEditingReqId(null);
    } finally {
      setLookingUp(false);
    }
  };

  const startEditPendingReq = (req) => {
    setEditingReqId(req.id);
    setEditClub(req.clubName || (req.club !== DEFAULT_CLUB_KEY ? req.club : '') || '');
    setEditGender(req.gender === 'female' ? 'female' : 'male');
    setEditGrade(req.grade !== undefined && req.grade !== null ? Number(req.grade) : 6);
    setEditGradePm(req.plusMinus || (req.gradePlus ? '+' : ''));
    setEditNote(req.note || '');
  };

  const handleSaveEditPendingReq = async (req) => {
    try {
      await ensureAnonymousAuth().catch(() => null);
      const nextShort = formatPlayerShortName(req.realName, editGrade, editGradePm);
      const cleanClub = editClub.trim();
      const patch = {
        name: nextShort,
        grade: editGrade,
        gradePlus: editGradePm === '+',
        plusMinus: editGradePm,
        gender: editGender,
        club: cleanClub || DEFAULT_CLUB_KEY,
        clubName: cleanClub,
        note: editNote.trim(),
        status: 'pending',
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'player_member_requests', req.id), patch);
      setLookupResult((prev) =>
        prev
          ? {
              ...prev,
              reqMatches: prev.reqMatches.map((r) => (r.id === req.id ? { ...r, ...patch } : r)),
            }
          : prev
      );
      setEditingReqId(null);
      showMsg('수정 완료', '회원 신청 정보가 수정되었습니다.');
    } catch (err) {
      showMsg('수정 오류', err?.message || '본인이 신청한 기기/세션에서만 승인 전 수정이 가능합니다.');
    }
  };

  const handleCancelPendingReq = (req) => {
    askConfirm('회원 신청 취소', `[${req.name || req.realName}] 님의 회원 등록 신청을 취소하시겠습니까?`, async () => {
      try {
        await ensureAnonymousAuth().catch(() => null);
        await deleteDoc(doc(db, 'player_member_requests', req.id));
        setLookupResult((prev) =>
          prev
            ? { ...prev, reqMatches: prev.reqMatches.filter((r) => r.id !== req.id) }
            : prev
        );
        showMsg('취소 완료', '회원 등록 신청이 취소되었습니다.');
      } catch (err) {
        showMsg('취소 오류', err?.message || '신청 취소 중 오류가 발생했습니다.');
      }
    });
  };

  // ===== 운영자 승인 / 일괄 승인 / 반려 / 삭제 =====
  const handleApproveSingle = async (req) => {
    if (!isAdmin || typeof onSyncPlayersToDb !== 'function') return;
    try {
      const parsed = splitPlayerNameAndGrade(req.realName || req.name, req.grade);
      const resolvedGrade =
        req.grade !== undefined && req.grade !== null && req.grade !== ''
          ? Number(req.grade)
          : parsed.grade ?? 6;
      const pm = req.plusMinus || (req.gradePlus ? '+' : '') || parsed.plusMinus || '';
      const cleanClub = req.clubName || (req.club !== DEFAULT_CLUB_KEY ? req.club : '') || '';

      await onSyncPlayersToDb([
        {
          playerId: req.playerId || ensurePlayerId(null),
          realName: req.realName || parsed.realName || req.name,
          grade: resolvedGrade,
          gradePlus: pm === '+',
          plusMinus: pm,
          gender: req.gender === 'female' ? 'female' : 'male',
          club: cleanClub,
          pin: String(req.pin || '').replace(/[^0-9]/g, '').slice(0, 4),
          note: req.note || '',
        },
      ]);

      await updateDoc(doc(db, 'player_member_requests', req.id), {
        status: 'approved',
        approvedAt: Date.now(),
      });

      showMsg('승인 완료', `[${req.name || req.realName}] 님이 공용 선수 DB에 등록되었습니다.`);
    } catch (err) {
      showMsg('승인 오류', err?.message || '승인 처리 중 오류가 발생했습니다.');
    }
  };

  const handleApproveAll = () => {
    if (!isAdmin || pendingReqs.length === 0 || typeof onSyncPlayersToDb !== 'function') return;
    askConfirm(
      '회원 신청 전체 일괄 승인',
      `대기 중인 ${pendingReqs.length}명의 회원을 모두 승인하여 공용 선수 DB에 일괄 등록하시겠습니까?`,
      async () => {
        try {
          const syncList = pendingReqs.map((req) => {
            const parsed = splitPlayerNameAndGrade(req.realName || req.name, req.grade);
            const resolvedGrade =
              req.grade !== undefined && req.grade !== null && req.grade !== ''
                ? Number(req.grade)
                : parsed.grade ?? 6;
            const pm = req.plusMinus || (req.gradePlus ? '+' : '') || parsed.plusMinus || '';
            const cleanClub = req.clubName || (req.club !== DEFAULT_CLUB_KEY ? req.club : '') || '';
            return {
              playerId: req.playerId || ensurePlayerId(null),
              realName: req.realName || parsed.realName || req.name,
              grade: resolvedGrade,
              gradePlus: pm === '+',
              plusMinus: pm,
              gender: req.gender === 'female' ? 'female' : 'male',
              club: cleanClub,
              pin: String(req.pin || '').replace(/[^0-9]/g, '').slice(0, 4),
              note: req.note || '',
            };
          });

          await onSyncPlayersToDb(syncList);

          await Promise.all(
            pendingReqs.map((req) =>
              updateDoc(doc(db, 'player_member_requests', req.id), {
                status: 'approved',
                approvedAt: Date.now(),
              })
            )
          );

          showMsg('일괄 승인 완료', `${pendingReqs.length}명의 회원이 공용 선수 DB에 일괄 등록되었습니다.`);
        } catch (err) {
          showMsg('일괄 승인 오류', err?.message || '처리 중 오류가 발생했습니다.');
        }
      }
    );
  };

  const handleRejectSingle = async (req) => {
    if (!isAdmin) return;
    await updateDoc(doc(db, 'player_member_requests', req.id), {
      status: 'rejected',
      rejectedAt: Date.now(),
    });
  };

  const handleDeleteReq = (req) => {
    if (!isAdmin) return;
    askConfirm('신청 기록 삭제', `[${req.name || req.realName}] 신청 기록을 목록에서 삭제하시겠습니까?`, async () => {
      await deleteDoc(doc(db, 'player_member_requests', req.id));
    });
  };

  const renderStatusPill = (st) => {
    if (st === 'approved') return <Text style={styles.pillApproved}>승인완료(DB등록)</Text>;
    if (st === 'rejected') return <Text style={styles.pillRejected}>반려</Text>;
    return <Text style={styles.pillPending}>승인대기</Text>;
  };

  return (
    <View style={styles.root}>
      {/* 상단 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <Text style={styles.backBtnTxt}>◀ 대회 목록</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          👥 회원(선수) 등록 신청
        </Text>
        {isAdmin && onOpenPlayerDb ? (
          <TouchableOpacity onPress={onOpenPlayerDb} style={styles.headerRightBtn}>
            <Text style={styles.headerRightBtnTxt}>선수 DB →</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 72 }} />
        )}
      </View>

      {/* 서브탭 바 */}
      <View style={styles.subTabWrap}>
        <View style={styles.subTabBar}>
          <TouchableOpacity
            style={[styles.subTabBtn, subTab === 'apply' && styles.subTabBtnActive]}
            onPress={() => setSubTab('apply')}
          >
            <Text style={[styles.subTabTxt, subTab === 'apply' && styles.subTabTxtActive]}>
              ✍️ 회원 등록 신청
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.subTabBtn, subTab === 'lookup' && styles.subTabBtnActive]}
            onPress={() => setSubTab('lookup')}
          >
            <Text style={[styles.subTabTxt, subTab === 'lookup' && styles.subTabTxtActive]}>
              🔍 신청 조회 · 수정
            </Text>
          </TouchableOpacity>
          {isAdmin && (
            <TouchableOpacity
              style={[styles.subTabBtn, subTab === 'manage' && styles.subTabBtnActive]}
              onPress={() => setSubTab('manage')}
            >
              <Text style={[styles.subTabTxt, subTab === 'manage' && styles.subTabTxtActive]}>
                🛡️ 승인 관리 ({pendingReqs.length})
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.contentWrap} keyboardShouldPersistTaps="handled">
        {/* ==================== SUB-TAB 1: 회원(선수) 등록 신청 ==================== */}
        {subTab === 'apply' && (
          <>
            <View style={styles.heroInfoBox}>
              <Text style={styles.heroInfoTitle}>🏓 공용 선수 관리 DB 사전 회원 가입</Text>
              <Text style={styles.heroInfoDesc}>
                대회가 열리기 전이라도 미리 회원(선수) 등록을 해 두면, 향후 개설되는 모든 대회에서{'\n'}
                이름만 입력해 1초 만에 참가 신청하고 4자리 PIN으로 로그인해 내 경기 현황·점수 입력·상장 저장을 이용하실 수 있습니다.
              </Text>
            </View>

            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>회원(선수) 기본 정보</Text>
                <Text style={styles.previewShortBadge}>
                  DB 표기: {previewDbLabel} · 대진표: {previewShortName}
                </Text>
              </View>

              <Text style={styles.smallLabel}>성명 *</Text>
              <TextInput
                style={styles.input}
                placeholder="성명 입력 (예: 홍길동)"
                placeholderTextColor="#94A3B8"
                value={realName}
                onChangeText={setRealName}
              />

              {existingDbSameName.length > 0 && (
                <View style={styles.sameNameWarnBox}>
                  <Text style={styles.sameNameWarnTitle}>
                    ℹ️ 동일한 성명의 회원이 공용 선수 DB에 {existingDbSameName.length}명 등록되어 있습니다.
                  </Text>
                  <Text style={styles.sameNameWarnSub}>
                    {existingDbSameName
                      .slice(0, 4)
                      .map((p) => {
                        const c = p.club && p.club !== DEFAULT_CLUB_KEY ? p.club : '기본동호회';
                        return `${formatPlayerDbLabel(p)}(${c})`;
                      })
                      .join(', ')}
                    {'\n'}이미 본인이 등록되어 있다면 바로 [참가선수 로그인]을 이용하시고, 동명이인이라면 다른 4자리 PIN으로 신청해 주세요.
                  </Text>
                </View>
              )}

              <Text style={styles.smallLabel}>소속 동호회명 (선택 · 기존 동호회 빠른 선택 또는 직접 입력)</Text>
              {availableClubs.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ marginBottom: 6 }}
                  contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
                >
                  <TouchableOpacity
                    style={[styles.clubChip, !clubName.trim() && styles.clubChipOn]}
                    onPress={() => setClubName('')}
                  >
                    <Text style={[styles.clubChipTxt, !clubName.trim() && { color: '#FFFFFF' }]}>
                      기본동호회
                    </Text>
                  </TouchableOpacity>
                  {availableClubs.map((c) => {
                    const active = clubName.trim() === c;
                    return (
                      <TouchableOpacity
                        key={`mc-${c}`}
                        style={[styles.clubChip, active && styles.clubChipOn]}
                        onPress={() => setClubName(c)}
                      >
                        <Text style={[styles.clubChipTxt, active && { color: '#FFFFFF' }]}>{c}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}
              <TextInput
                style={styles.input}
                placeholder="소속 동호회명 직접 입력 (미입력 시 기본동호회)"
                placeholderTextColor="#94A3B8"
                value={clubName}
                onChangeText={setClubName}
              />

              <Text style={styles.smallLabel}>간편인증 4자리 PIN 번호 * (참가선수 로그인 · 대회 신청 조회용)</Text>
              <TextInput
                style={styles.input}
                placeholder="숫자 4자리 입력 (예: 1234)"
                placeholderTextColor="#94A3B8"
                keyboardType="number-pad"
                maxLength={4}
                secureTextEntry
                value={pinCode}
                onChangeText={(v) => setPinCode(v.replace(/[^0-9]/g, '').slice(0, 4))}
              />

              <Text style={styles.smallLabel}>성별</Text>
              <View style={styles.row}>
                {[
                  { v: 'male', l: '남자' },
                  { v: 'female', l: '여자' },
                ].map((item) => (
                  <TouchableOpacity
                    key={item.v}
                    style={[styles.chip, gender === item.v && styles.chipActive]}
                    onPress={() => setGender(item.v)}
                  >
                    <Text style={[styles.chipText, gender === item.v && styles.chipTextActive]}>
                      {item.l}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={[styles.rowBetween, { marginTop: 6 }]}>
                <Text style={styles.smallLabel}>부수 선택 (선수부 ~ 15부) 또는 직접 입력</Text>
                <TextInput
                  style={styles.gradeDirectInput}
                  placeholder="부수"
                  value={gradeText}
                  onChangeText={(v) => {
                    setGradeText(v);
                    const s = String(v || '').trim();
                    if (!s || hasDecimalGradeError(s)) {
                      setGrade(null);
                      return;
                    }
                    const parsed = parseStrictPublicGrade(s, { required: true });
                    if (parsed.ok) {
                      setGrade(parsed.grade);
                      setGradePm(parsed.plusMinus);
                      setGradePlus(parsed.plusMinus === '+');
                    }
                  }}
                />
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 6 }}>
                {GRADES.map((g) => (
                  <TouchableOpacity
                    key={g.value}
                    style={[styles.gradePill, grade === g.value && styles.chipActive]}
                    onPress={() => {
                      setGrade(g.value);
                      setGradeText(g.value === 0 ? `선수부${gradePm}` : `${g.value}${gradePm}`);
                    }}
                  >
                    <Text style={[styles.gradePillText, grade === g.value && styles.chipTextActive]}>
                      {g.label}
                    </Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={[
                    styles.gradePill,
                    {
                      paddingHorizontal: 14,
                      borderColor: '#DC2626',
                      backgroundColor: gradePlus ? '#DC2626' : '#FEF2F2',
                    },
                  ]}
                  onPress={() => {
                    const target = grade === null ? 6 : grade;
                    const nextPm = gradePm === '+' ? '' : '+';
                    if (grade === null) setGrade(target);
                    setGradePm(nextPm);
                    setGradePlus(nextPm === '+');
                    setGradeText(target === 0 ? `선수부${nextPm}` : `${target}${nextPm}`);
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '800', color: gradePm === '+' ? '#FFF' : '#DC2626' }}>
                    {gradePm === '+' ? '✓ +' : '+'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.gradePill,
                    {
                      paddingHorizontal: 14,
                      borderColor: '#2563EB',
                      backgroundColor: gradePm === '-' ? '#2563EB' : '#EFF6FF',
                    },
                  ]}
                  onPress={() => {
                    const target = grade === null ? 6 : grade;
                    const nextPm = gradePm === '-' ? '' : '-';
                    if (grade === null) setGrade(target);
                    setGradePm(nextPm);
                    setGradePlus(false);
                    setGradeText(target === 0 ? `선수부${nextPm}` : `${target}${nextPm}`);
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '800', color: gradePm === '-' ? '#FFF' : '#2563EB' }}>
                    {gradePm === '-' ? '✓ -' : '-'}
                  </Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.smallLabel}>비고 / 메모 (선택)</Text>
              <TextInput
                style={styles.input}
                placeholder="예: 셰이크핸드, 펜홀더 등 참고 사항 (선택)"
                placeholderTextColor="#94A3B8"
                value={note}
                onChangeText={setNote}
              />
            </View>

            <TouchableOpacity
              disabled={submitting}
              style={[styles.submitBtn, submitting && { opacity: 0.65 }]}
              onPress={handleSubmit}
            >
              <Text style={styles.submitBtnText}>
                {submitting
                  ? '처리 중...'
                  : isAdmin
                  ? '회원 등록 및 즉시 승인 (선수 DB 바로 추가)'
                  : '회원(선수) 등록 신청서 제출하기'}
              </Text>
            </TouchableOpacity>
          </>
        )}

        {/* ==================== SUB-TAB 2: 신청 조회 · 수정 ==================== */}
        {subTab === 'lookup' && (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>🔍 내 회원 등록 상태 조회 · 수정</Text>
              <Text style={styles.descSmall}>
                {isAdmin
                  ? '운영자 권한으로 성명만 입력해도 공용 선수 DB 및 가입 신청 내역을 바로 조회할 수 있습니다.'
                  : '회원 신청 시 입력한 성명과 4자리 PIN 번호를 입력하면 승인 상태 확인 및 승인 전 정보 수정·취소가 가능합니다.'}
              </Text>
              <TextInput
                style={styles.input}
                placeholder="성명 입력 (예: 홍길동)"
                placeholderTextColor="#94A3B8"
                value={lookupName}
                onChangeText={setLookupName}
              />
              {!isAdmin && (
                <TextInput
                  style={styles.input}
                  placeholder="4자리 PIN 번호"
                  placeholderTextColor="#94A3B8"
                  keyboardType="number-pad"
                  maxLength={4}
                  secureTextEntry
                  value={lookupPin}
                  onChangeText={(v) => setLookupPin(v.replace(/[^0-9]/g, '').slice(0, 4))}
                />
              )}
              <TouchableOpacity
                disabled={lookingUp}
                style={styles.submitBtn}
                onPress={handleLookup}
              >
                <Text style={styles.submitBtnText}>
                  {lookingUp ? '조회 중...' : '회원 등록 상태 조회하기'}
                </Text>
              </TouchableOpacity>
            </View>

            {lookupResult && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>📋 조회 결과</Text>

                {lookupResult.dbMatches.map((p, idx) => (
                  <View key={`dbm-${p.name}-${idx}`} style={styles.dbMatchedBox}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.divTitle}>
                        {formatPlayerDbLabel(p)} · {p.gender === 'female' ? '여자' : '남자'}
                      </Text>
                      <Text style={styles.pillApproved}>정식 회원 (DB 등록됨)</Text>
                    </View>
                    <Text style={styles.divMeta}>
                      소속: {p.club && p.club !== DEFAULT_CLUB_KEY ? p.club : '기본동호회'}
                      {p.note ? ` · 메모: ${p.note}` : ''}
                    </Text>
                    {!isAdmin && onOpenPlayerLogin && (
                      <TouchableOpacity
                        style={styles.quickLoginGoBtn}
                        onPress={onOpenPlayerLogin}
                      >
                        <Text style={styles.quickLoginGoTxt}>🎯 참가선수 로그인 바로가기 →</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}

                {lookupResult.reqMatches.map((req) => (
                  <View key={`reqm-${req.id}`} style={styles.reqItemBox}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.divTitle}>
                          {formatPlayerDbLabel({
                            realName: req.realName || req.name,
                            grade: req.grade,
                            gradePlus: req.gradePlus,
                            plusMinus: req.plusMinus,
                          })}{' '}
                          · {req.gender === 'female' ? '여자' : '남자'}
                        </Text>
                        <Text style={styles.divMeta}>
                          소속: {req.clubName || (req.club !== DEFAULT_CLUB_KEY ? req.club : '기본동호회')}
                          {req.note ? ` · 메모: ${req.note}` : ''}
                        </Text>
                      </View>
                      {renderStatusPill(req.status)}
                    </View>

                    {req.status === 'pending' && editingReqId !== req.id && (
                      <View style={[styles.row, { marginTop: 8 }]}>
                        <TouchableOpacity
                          style={styles.miniEditBtn}
                          onPress={() => startEditPendingReq(req)}
                        >
                          <Text style={styles.miniEditTxt}>✏️ 정보 수정</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.miniDelBtn}
                          onPress={() => handleCancelPendingReq(req)}
                        >
                          <Text style={styles.deleteText}>신청 취소</Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {editingReqId === req.id && (
                      <View style={styles.inlineEditBox}>
                        <Text style={styles.smallLabel}>소속 동호회</Text>
                        <TextInput
                          style={styles.input}
                          value={editClub}
                          onChangeText={setEditClub}
                          placeholder="미입력 시 기본동호회"
                        />
                        <Text style={styles.smallLabel}>성별 · 부수</Text>
                        <View style={styles.row}>
                          <TouchableOpacity
                            style={[styles.smallBtn, editGender === 'male' && styles.chipActive]}
                            onPress={() => setEditGender('male')}
                          >
                            <Text style={editGender === 'male' ? styles.chipTextActive : styles.chipText}>남</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.smallBtn, editGender === 'female' && styles.chipActive]}
                            onPress={() => setEditGender('female')}
                          >
                            <Text style={editGender === 'female' ? styles.chipTextActive : styles.chipText}>여</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.smallBtn}
                            onPress={() => setEditGrade((g) => Math.max(0, g - 1))}
                          >
                            <Text>-</Text>
                          </TouchableOpacity>
                          <Text style={styles.gradeInline}>
                            {getGradeLabel(editGrade, editGradePm)}
                          </Text>
                          <TouchableOpacity
                            style={styles.smallBtn}
                            onPress={() => setEditGrade((g) => Math.min(15, g + 1))}
                          >
                            <Text>+</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.smallBtn, editGradePm === '+' && { backgroundColor: '#DC2626', borderColor: '#DC2626' }]}
                            onPress={() => setEditGradePm((p) => (p === '+' ? '' : '+'))}
                          >
                            <Text style={{ color: editGradePm === '+' ? '#FFF' : '#DC2626', fontWeight: '800' }}>+</Text>
                          </TouchableOpacity>
                        </View>
                        <Text style={styles.smallLabel}>비고</Text>
                        <TextInput
                          style={styles.input}
                          value={editNote}
                          onChangeText={setEditNote}
                          placeholder="메모"
                        />
                        <View style={styles.row}>
                          <TouchableOpacity
                            style={[styles.miniEditBtn, { flex: 1, alignItems: 'center' }]}
                            onPress={() => setEditingReqId(null)}
                          >
                            <Text style={styles.miniEditTxt}>취소</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.approveBtn, { flex: 2, alignItems: 'center', paddingVertical: 8 }]}
                            onPress={() => handleSaveEditPendingReq(req)}
                          >
                            <Text style={styles.approveBtnTxt}>수정 저장</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    )}
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {/* ==================== SUB-TAB 3: 운영자 승인 관리 ==================== */}
        {isAdmin && subTab === 'manage' && (
          <>
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>⏳ 회원 가입 승인 대기 ({pendingReqs.length}명)</Text>
                {pendingReqs.length > 0 && (
                  <TouchableOpacity style={styles.approveAllBtn} onPress={handleApproveAll}>
                    <Text style={styles.approveAllTxt}>✅ 전체 일괄 승인 (DB 등록)</Text>
                  </TouchableOpacity>
                )}
              </View>

              {loadingReqs ? (
                <ActivityIndicator size="small" color="#2563EB" style={{ marginVertical: 20 }} />
              ) : pendingReqs.length === 0 ? (
                <Text style={styles.divMeta}>현재 승인 대기 중인 회원 등록 신청이 없습니다.</Text>
              ) : (
                pendingReqs.map((req) => (
                  <View key={req.id} style={styles.entryItemRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.divTitle}>
                        {formatPlayerDbLabel({
                          realName: req.realName || req.name,
                          grade: req.grade,
                          gradePlus: req.gradePlus,
                          plusMinus: req.plusMinus,
                        })}{' '}
                        ({req.gender === 'female' ? '여' : '남'})
                      </Text>
                      <Text style={styles.divMeta}>
                        소속: {req.clubName || (req.club !== DEFAULT_CLUB_KEY ? req.club : '기본동호회')}
                        {req.note ? ` · 메모: ${req.note}` : ''}
                      </Text>
                    </View>
                    <View style={styles.row}>
                      <TouchableOpacity
                        style={styles.approveBtn}
                        onPress={() => handleApproveSingle(req)}
                      >
                        <Text style={styles.approveBtnTxt}>승인(DB등록)</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.rejectBtn}
                        onPress={() => handleRejectSingle(req)}
                      >
                        <Text style={styles.deleteText}>반려</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                📋 처리 완료 내역 ({processedReqs.length}건)
              </Text>
              {processedReqs.length === 0 ? (
                <Text style={styles.divMeta}>아직 처리된 회원 신청 기록이 없습니다.</Text>
              ) : (
                processedReqs.slice(0, 50).map((req) => (
                  <View key={req.id} style={styles.entryItemRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.divTitle}>
                        {formatPlayerDbLabel({
                          realName: req.realName || req.name,
                          grade: req.grade,
                          gradePlus: req.gradePlus,
                          plusMinus: req.plusMinus,
                        })}
                      </Text>
                      <Text style={styles.divMeta}>
                        {req.clubName || (req.club !== DEFAULT_CLUB_KEY ? req.club : '기본동호회')}
                      </Text>
                    </View>
                    {renderStatusPill(req.status)}
                    <TouchableOpacity
                      style={{ paddingHorizontal: 6, paddingVertical: 4 }}
                      onPress={() => handleDeleteReq(req)}
                    >
                      <Text style={styles.deleteText}>삭제</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F5F7FA' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
  },
  backBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  backBtnTxt: { fontSize: 12.5, fontWeight: '700', color: '#1E293B' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '800', color: '#0F172A', paddingHorizontal: 8 },
  headerRightBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  headerRightBtnTxt: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },
  subTabWrap: { backgroundColor: '#FFF', borderBottomWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 14, paddingVertical: 8 },
  subTabBar: { flexDirection: 'row', width: '100%', maxWidth: 960, alignSelf: 'center', backgroundColor: '#F1F5F9', borderRadius: 10, padding: 3, gap: 4 },
  subTabBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  subTabBtnActive: { backgroundColor: '#FFF', elevation: 1 },
  subTabTxt: { fontSize: 12.5, fontWeight: '600', color: '#475569' },
  subTabTxtActive: { color: '#2563EB', fontWeight: '800' },
  contentWrap: { width: '100%', maxWidth: 960, alignSelf: 'center', padding: 14, paddingBottom: 44 },

  heroInfoBox: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
  },
  heroInfoTitle: { fontSize: 16, fontWeight: '800', color: '#FFFFFF', marginBottom: 6 },
  heroInfoDesc: { fontSize: 12.5, color: '#CBD5E1', lineHeight: 19 },

  card: { backgroundColor: '#FFF', borderRadius: 12, padding: 14, marginBottom: 12, elevation: 2, borderWidth: 1, borderColor: '#E2E8F0' },
  sectionTitle: { fontSize: 15, fontWeight: '700', marginBottom: 8, color: '#0F172A' },
  descSmall: { fontSize: 12.5, color: '#64748B', lineHeight: 19, marginBottom: 10 },
  previewShortBadge: { backgroundColor: '#EFF6FF', color: '#1D4ED8', fontSize: 11.5, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  smallLabel: { fontSize: 12, color: '#475569', marginVertical: 4, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, marginBottom: 8, backgroundColor: '#FFF', fontSize: 14, color: '#0F172A' },
  gradeDirectInput: { borderWidth: 1, borderColor: '#93C5FD', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, width: 74, textAlign: 'center', fontSize: 12, fontWeight: '700', backgroundColor: '#EFF6FF', color: '#1D4ED8' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  chip: { flex: 1, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', alignItems: 'center', backgroundColor: '#FFF' },
  chipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  chipText: { color: '#475569', fontWeight: '600' },
  chipTextActive: { color: '#FFF', fontWeight: '700' },
  clubChip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC' },
  clubChipOn: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  clubChipTxt: { fontSize: 12, fontWeight: '700', color: '#334155' },
  gradePill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFF' },
  gradePillText: { fontSize: 13, color: '#334155', fontWeight: '600' },
  submitBtn: { backgroundColor: '#1D4ED8', paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
  submitBtnText: { color: '#FFF', fontSize: 15, fontWeight: '800' },

  sameNameWarnBox: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FCD34D', borderRadius: 9, padding: 10, marginBottom: 10 },
  sameNameWarnTitle: { fontSize: 12, fontWeight: '800', color: '#B45309', marginBottom: 3 },
  sameNameWarnSub: { fontSize: 11.5, color: '#78350F', lineHeight: 17 },

  dbMatchedBox: { backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#6EE7B7', borderRadius: 10, padding: 12, marginBottom: 10 },
  quickLoginGoBtn: { marginTop: 10, backgroundColor: '#059669', paddingVertical: 9, borderRadius: 8, alignItems: 'center' },
  quickLoginGoTxt: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },

  reqItemBox: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, padding: 12, marginBottom: 10 },
  inlineEditBox: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderColor: '#CBD5E1' },
  entryItemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderColor: '#F1F5F9', gap: 8 },
  divTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  divMeta: { fontSize: 12, color: '#64748B', marginTop: 2 },
  pillApproved: { backgroundColor: '#DCFCE7', color: '#15803D', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  pillPending: { backgroundColor: '#FEF3C7', color: '#B45309', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  pillRejected: { backgroundColor: '#FEE2E2', color: '#B91C1C', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  approveAllBtn: { backgroundColor: '#16A34A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  approveAllTxt: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  approveBtn: { backgroundColor: '#16A34A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  approveBtnTxt: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  rejectBtn: { backgroundColor: '#FEE2E2', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 6 },
  deleteText: { color: '#DC2626', fontSize: 12, fontWeight: '700' },
  miniEditBtn: { backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
  miniEditTxt: { fontSize: 12, fontWeight: '700', color: '#1D4ED8' },
  miniDelBtn: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FCA5A5', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
  smallBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFF' },
  gradeInline: { minWidth: 52, textAlign: 'center', fontWeight: '700', color: '#1E40AF' },
});
