// src/team/CertificatePrintModal.js
// v13.4.1 운영자(전체 인쇄·PDF·PNG·공용 서식 저장/불러오기) & 참가 선수 본인(본인인증 후 내 상장 PNG 저장) 공용 A4 상장 모달

import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  StyleSheet,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import {
  confirmAction,
  extractPhoneLast4,
  hasDecimalGradeError,
  normalizeName,
  showNotice,
  stripGradeSuffix,
} from '../../appUtils';
import {
  DEFAULT_CERTIFICATE_CONFIG,
  normalizeCertificateConfig,
  buildAwardeeList,
  formatTeamMembersLine,
  compressTransparentPngOnWeb,
  extractIsoDateString,
  matchAwardeeToPlayer,
  personalizeAwardeeForPlayer,
  renderCertificateToCanvas,
  printCertificatesA4Web,
  exportCertificatesToA4Pdf,
  exportCertificatePng,
  loadSavedCertificateTemplates,
  saveCertificateTemplate,
  loadCertificateTemplateConfig,
  deleteSavedCertificateTemplate,
} from './certificateUtils';

const LOCAL_KEY_PREFIX = 'tt_manager_cert_cfg_v2_';

function formatSavedShortDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

export default function CertificatePrintModal({
  visible,
  onClose,
  isAdmin = false,
  tournament = null,
  rawAwardees = [],
  globalPlayers = [],
  groupAssignmentsMap = {},
  playerScorer = null,
}) {
  const { width: winW } = useWindowDimensions();
  const isWide = winW >= 920;
  const tournamentId = tournament?.id || 'default';
  const tournamentName = tournament?.name || '탁구대회';
  const details = tournament?.details || {};

  const initialDefaultConfig = useMemo(() => {
    const orgBase = String(details.organizer || details.host || '').trim();
    const defaultIssuer = orgBase ? `${orgBase}장` : '탁구협회장';
    return {
      ...DEFAULT_CERTIFICATE_CONFIG,
      awardDate: extractIsoDateString(details.eventDate),
      issuerTitle: defaultIssuer,
      autoSealText: `${defaultIssuer}인`,
    };
  }, [details.eventDate, details.organizer, details.host]);

  const [config, setConfig] = useState(initialDefaultConfig);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // 공용 상장 서식 저장/불러오기 라이브러리 상태
  const [savedTemplates, setSavedTemplates] = useState([]);
  const [templateNameInput, setTemplateNameInput] = useState('');
  const [templateBusy, setTemplateBusy] = useState(false);
  const [showTemplatePanel, setShowTemplatePanel] = useState(false);

  const [awardees, setAwardees] = useState([]);
  const [activeAwardeeId, setActiveAwardeeId] = useState(null);
  const [eventFilter, setEventFilter] = useState('ALL'); // 'ALL' | 'IND' | 'TEAM' | 'EV::<eventName>'
  const [previewDataUrl, setPreviewDataUrl] = useState('');
  const [busy, setBusy] = useState(false);

  // 참가 선수 본인 인증 상태 (이미 PIN 로그인 되어 있으면 자동 반영, 미로그인·대회 종료 후에도 모달 내 즉시 인증)
  const [verifiedPlayer, setVerifiedPlayer] = useState(null);
  const [verifyNameInput, setVerifyNameInput] = useState('');
  const [verifyPinInput, setVerifyPinInput] = useState('');
  const [verifying, setVerifying] = useState(false);

  // 모달 열릴 때 Firestore(tournaments/{id}/assets/certificate) -> localStorage 순으로 서식 로드 + 공용 서식 목록 로드
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoadingConfig(true);

    const loadSavedConfig = async () => {
      let merged = { ...initialDefaultConfig };

      if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
        try {
          const localRaw = localStorage.getItem(`${LOCAL_KEY_PREFIX}${tournamentId}`);
          if (localRaw) merged = { ...merged, ...JSON.parse(localRaw) };
        } catch (_) {}
      }

      if (tournament?.id) {
        try {
          const snap = await getDoc(doc(db, 'tournaments', tournament.id, 'assets', 'certificate'));
          if (snap.exists() && snap.data()?.config) {
            merged = { ...merged, ...snap.data().config };
          }
        } catch (_) {}
      }

      const normalized = normalizeCertificateConfig(merged);
      if (!cancelled) {
        setConfig(normalized);
        setLoadingConfig(false);
      }

      if (isAdmin) {
        try {
          const tplList = await loadSavedCertificateTemplates(db);
          if (!cancelled) setSavedTemplates(tplList);
        } catch (_) {}
      }
    };

    loadSavedConfig();
    return () => {
      cancelled = true;
    };
  }, [visible, tournamentId, initialDefaultConfig, isAdmin]);

  // 기존 PIN 세션 자동 연결
  useEffect(() => {
    if (!visible) return;
    if (!isAdmin && playerScorer?.name) {
      setVerifiedPlayer({
        name: playerScorer.name,
        realName: stripGradeSuffix(playerScorer.name),
        playerId: playerScorer.playerId || null,
        teamId: playerScorer.teamId || null,
      });
    } else if (!isAdmin && !playerScorer) {
      setVerifiedPlayer(null);
    }
  }, [visible, isAdmin, playerScorer]);

  // 수상자 목록 생성 (단체전 순서 회전 생성 옵션 ON/OFF 실시간 반영)
  useEffect(() => {
    if (!visible) return;
    const list = buildAwardeeList(rawAwardees, config);
    setAwardees(list);
    setActiveAwardeeId((prevId) =>
      prevId && list.some((a) => a.id === prevId) ? prevId : list[0]?.id || null
    );
  }, [visible, rawAwardees, config.rotateTeamMemberCopies]);

  // 모달 새로 열릴 때 종목 필터 초기화
  useEffect(() => {
    if (visible) setEventFilter('ALL');
  }, [visible]);

  // 부수 괄호 표기 ON/OFF 전환 시 수동 편집되지 않은 단체전 성명 문자열 실시간 갱신
  useEffect(() => {
    setAwardees((prev) =>
      prev.map((item) => {
        if (!item.isTeam || item.manualNameEdited || !Array.isArray(item.orderedMembers) || item.orderedMembers.length === 0) {
          return item;
        }
        return {
          ...item,
          name: formatTeamMembersLine(item.orderedMembers, config.showGradeInName),
        };
      })
    );
  }, [config.showGradeInName]);

  // 운영자용 종목/경기별 필터 탭 목록 자동 구성
  const eventFilterTabs = useMemo(() => {
    if (!isAdmin || awardees.length === 0) return [];
    const tabs = [{ key: 'ALL', label: `전체 (${awardees.length}매)` }];
    const indCount = awardees.filter((a) => !a.isTeam).length;
    const teamCount = awardees.filter((a) => a.isTeam).length;
    const eventCounts = new Map();
    awardees.forEach((a) => {
      const ev = String(a.eventName || (a.isTeam ? '단체전' : '개인전')).trim();
      const prev = eventCounts.get(ev) || { count: 0, isTeam: Boolean(a.isTeam) };
      eventCounts.set(ev, { count: prev.count + 1, isTeam: prev.isTeam });
    });

    const uniqueEvents = Array.from(eventCounts.entries());
    const hasBothTypes = indCount > 0 && teamCount > 0;
    const indEventsCnt = uniqueEvents.filter(([, v]) => !v.isTeam).length;
    const teamEventsCnt = uniqueEvents.filter(([, v]) => v.isTeam).length;

    if (hasBothTypes && (indEventsCnt > 1 || teamEventsCnt > 1)) {
      tabs.push({ key: 'IND', label: `🏓 개인전 전체 (${indCount}매)` });
      tabs.push({ key: 'TEAM', label: `🤝 단체전 전체 (${teamCount}매)` });
    }

    if (uniqueEvents.length > 1) {
      uniqueEvents.forEach(([evName, info]) => {
        const icon = info.isTeam ? '🤝' : '🏓';
        tabs.push({ key: `EV::${evName}`, label: `${icon} ${evName} (${info.count}매)` });
      });
    }

    return tabs;
  }, [isAdmin, awardees]);

  // 현재 표시 대상 수상자 목록
  // - 운영자: 선택한 종목/경기 탭으로 필터링
  // - 참가 선수 본인: 본인 수상 상장만 필터링 (+ 단체전 팀당 1매 모드에서도 본인 이름·부수를 맨 앞으로 자동 배치)
  const visibleAwardees = useMemo(() => {
    if (isAdmin) {
      if (eventFilter === 'ALL') return awardees;
      if (eventFilter === 'IND') return awardees.filter((a) => !a.isTeam);
      if (eventFilter === 'TEAM') return awardees.filter((a) => a.isTeam);
      if (eventFilter.startsWith('EV::')) {
        const targetEv = eventFilter.slice(4);
        return awardees.filter((a) => String(a.eventName || '').trim() === targetEv);
      }
      return awardees;
    }
    if (!verifiedPlayer) return [];
    return awardees
      .filter((item) => matchAwardeeToPlayer(item, verifiedPlayer))
      .map((item) => personalizeAwardeeForPlayer(item, verifiedPlayer, config.showGradeInName));
  }, [isAdmin, awardees, eventFilter, verifiedPlayer, config.showGradeInName]);

  // 활성 선택 ID 안전 보정
  useEffect(() => {
    if (visibleAwardees.length === 0) return;
    if (!activeAwardeeId || !visibleAwardees.some((a) => a.id === activeAwardeeId)) {
      setActiveAwardeeId(visibleAwardees[0].id);
    }
  }, [visibleAwardees, activeAwardeeId]);

  const activeAwardee = useMemo(
    () => visibleAwardees.find((a) => a.id === activeAwardeeId) || visibleAwardees[0] || null,
    [visibleAwardees, activeAwardeeId]
  );

  // 설정 변경 시 현재 대회 로컬 즉시 백업
  const updateConfig = useCallback(
    (patch) => {
      setConfig((prev) => {
        const next = normalizeCertificateConfig({ ...prev, ...patch });
        if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(`${LOCAL_KEY_PREFIX}${tournamentId}`, JSON.stringify(next));
          } catch (_) {}
        }
        return next;
      });
    },
    [tournamentId]
  );

  // 운영자 전용: 현재 대회 공식 서식 서버 적용 (tournaments/{id}/assets/certificate)
  const handleSaveConfigToServer = async () => {
    if (!isAdmin || !tournament?.id || savingConfig) return;
    setSavingConfig(true);
    try {
      const serializedSize = JSON.stringify(config).length;
      if (serializedSize > 780000) {
        showNotice(
          '용량 초과',
          '업로드한 로고·직인 이미지 용량이 너무 큽니다. 더 작은 이미지로 다시 등록해 주세요.'
        );
        return;
      }
      await setDoc(
        doc(db, 'tournaments', tournament.id, 'assets', 'certificate'),
        {
          config,
          updatedAt: Date.now(),
        },
        { merge: true }
      );
      showNotice(
        '대회 서식 적용 완료',
        '현재 설정된 상장 서식(기관명·직인·로고·본문·호수)이 이 대회 서버에 저장되었습니다.\n참가 선수가 본인 상장을 저장할 때도 동일한 서식이 적용됩니다.'
      );
    } catch (err) {
      showNotice(
        '서버 저장 안내',
        `로컬에는 저장되었으나 서버 저장 권한이 제한되었습니다.\n(${err?.message || 'firestore.rules의 assets 규칙을 확인해 주세요.'})`
      );
    } finally {
      setSavingConfig(false);
    }
  };

  // 공용 상장 서식 프리셋 저장 (향후 다른 대회에서도 불러와 재사용 가능)
  const handleSaveReusableTemplate = async () => {
    if (!isAdmin || templateBusy) return;
    const trimmed = templateNameInput.trim();
    if (!trimmed) {
      showNotice('입력 확인', '저장할 서식 이름을 입력해 주세요. (예: 부여군탁구협회 기본 상장)');
      return;
    }
    setTemplateBusy(true);
    try {
      const res = await saveCertificateTemplate(db, trimmed, config);
      setSavedTemplates(res.templates);
      setTemplateNameInput('');
      showNotice(
        res.overwritten ? '서식 업데이트 완료' : '서식 저장 완료',
        `[${trimmed}] 서식이 저장되었습니다.${
          res.syncedToServer
            ? '\n전체 대회 공용 서버에 저장되어 향후 새 대회에서도 바로 불러와 사용할 수 있습니다.'
            : '\n현재 기기에 저장되었습니다.'
        }`
      );
    } catch (err) {
      showNotice('서식 저장 오류', err?.message || '서식 저장 중 오류가 발생했습니다.');
    } finally {
      setTemplateBusy(false);
    }
  };

  // 저장된 공용 상장 서식 불러오기 (현재 대회의 수여일자 awardDate는 유지)
  const handleLoadReusableTemplate = async (tplMeta) => {
    if (!isAdmin || templateBusy || !tplMeta?.id) return;
    setTemplateBusy(true);
    try {
      const loadedCfg = await loadCertificateTemplateConfig(db, tplMeta.id);
      const keepAwardDate = config.awardDate || extractIsoDateString(details.eventDate);
      const nextCfg = normalizeCertificateConfig({
        ...loadedCfg,
        awardDate: keepAwardDate,
      });
      updateConfig(nextCfg);

      // 불러온 시작 번호에 맞춰 호수 연번도 재정렬
      const startNum = Math.max(1, parseInt(nextCfg.serialStartNumber, 10) || 1);
      setAwardees((prev) => prev.map((item, idx) => ({ ...item, serialNo: startNum + idx })));

      showNotice(
        '서식 불러오기 완료',
        `[${tplMeta.name}] 서식을 불러왔습니다. (수여일자는 현재 대회 일정으로 유지됩니다.)\n참가 선수에게도 이 서식을 적용하려면 [☁️ 이 대회 적용]을 눌러주세요.`
      );
    } catch (err) {
      showNotice('불러오기 오류', err?.message || '저장된 서식을 불러오지 못했습니다.');
    } finally {
      setTemplateBusy(false);
    }
  };

  // 저장된 공용 상장 서식 삭제
  const handleDeleteReusableTemplate = (tplMeta) => {
    if (!isAdmin || templateBusy || !tplMeta?.id) return;
    confirmAction(
      '저장된 서식 삭제',
      `[${tplMeta.name}] 서식을 삭제하시겠습니까?`,
      async () => {
        setTemplateBusy(true);
        try {
          const nextList = await deleteSavedCertificateTemplate(db, tplMeta.id);
          setSavedTemplates(nextList);
        } catch (err) {
          showNotice('삭제 오류', err?.message || '서식 삭제 중 오류가 발생했습니다.');
        } finally {
          setTemplateBusy(false);
        }
      },
      '삭제',
      '취소'
    );
  };

  // 시작 호수 변경 시 전체 수상자 일괄 연번 재계산
  const handleStartNumberChange = (val) => {
    const startNum = Math.max(1, parseInt(val, 10) || 1);
    updateConfig({ serialStartNumber: startNum });
    setAwardees((prev) => prev.map((item, idx) => ({ ...item, serialNo: startNum + idx })));
  };

  // 워터마크 / 직인 투명 PNG 업로드 (원본 5MB 제한 + 자동 리사이즈 + 합산 저장 용량 검증)
  const handleImageUpload = (fieldKey, maxDim = 480) => {
    if (!isAdmin || Platform.OS !== 'web') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        showNotice(
          '파일 용량 초과',
          '원본 이미지 파일 용량은 5MB 이하만 업로드할 수 있습니다.\n이미지 크기를 줄인 뒤 다시 시도해 주세요.'
        );
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          let targetDim = maxDim;
          let resized = await compressTransparentPngOnWeb(reader.result, targetDim);
          // 단일 이미지가 과도하게 크면(Base64 420KB 초과) 해상도를 단계적으로 낮춰 안전 저장
          while (resized.length > 420000 && targetDim > 180) {
            targetDim = Math.round(targetDim * 0.78);
            resized = await compressTransparentPngOnWeb(reader.result, targetDim);
          }
          const nextCandidate = { ...config, [fieldKey]: resized };
          if (JSON.stringify(nextCandidate).length > 780000) {
            showNotice(
              '저장 용량 초과',
              '배경 로고와 직인 이미지의 합산 용량이 서버 저장 한도(약 550KB)를 초과했습니다.\n더 가벼운 투명 PNG 이미지로 등록해 주세요.'
            );
            return;
          }
          updateConfig({ [fieldKey]: resized });
        } catch (err) {
          showNotice('이미지 오류', err?.message || '이미지 처리에 실패했습니다.');
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  // 실시간 A4 미리보기 렌더링
  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || !activeAwardee) {
      setPreviewDataUrl('');
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const canvas = await renderCertificateToCanvas(activeAwardee, config, tournamentName);
        if (!cancelled) setPreviewDataUrl(canvas.toDataURL('image/jpeg', 0.88));
        canvas.width = 1;
        canvas.height = 1;
      } catch (_) {}
    }, 160);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, activeAwardee, config, tournamentName]);

  // 참가 선수 본인 확인 (성명 + 4자리 PIN 대조 — 대회 종료 후에도 동작)
  const handleVerifyParticipant = async () => {
    const rawName = verifyNameInput.trim();
    const cleanPin = verifyPinInput.replace(/[^0-9]/g, '').trim();
    if (hasDecimalGradeError(rawName)) {
      showNotice('입력 확인', '성명에는 소수점 부수를 빼고 이름만 입력해 주세요.');
      return;
    }
    if (!rawName || cleanPin.length !== 4) {
      showNotice('입력 확인', '성명과 4자리 숫자 PIN 번호를 정확히 입력해 주세요.');
      return;
    }

    setVerifying(true);
    try {
      const normIn = normalizeName(rawName);
      const pureIn = stripGradeSuffix(rawName);
      const nameHit = (cName, cReal = '') => {
        const n1 = normalizeName(cName || '');
        const p1 = stripGradeSuffix(cReal || cName || '');
        return (normIn && n1 && normIn === n1) || (pureIn && p1 && pureIn === p1);
      };
      const pinHit = (candidatePins = []) =>
        candidatePins
          .map((v) => String(v || '').replace(/[^0-9]/g, ''))
          .some((p) => p.length === 4 && p === cleanPin);

      const fallbackPin = tournament?.selfScoringPin || '';
      let matchedIdentity = null;

      // 1) 수상자 원천 데이터 내장 PIN 대조
      for (const a of rawAwardees || []) {
        if (!a.isTeam && nameHit(a.name, a.realName) && pinHit([a.pin, fallbackPin])) {
          matchedIdentity = {
            name: a.name || a.realName || rawName,
            realName: a.realName || stripGradeSuffix(a.name || rawName),
            playerId: a.playerId || null,
            teamId: null,
          };
          break;
        }
        if (a.isTeam && Array.isArray(a.members)) {
          const m = a.members.find(
            (mem) =>
              nameHit(mem.name, mem.realName) &&
              pinHit([mem.pin, a.captainPin, fallbackPin])
          );
          if (m) {
            matchedIdentity = {
              name: m.name || m.realName || rawName,
              realName: m.realName || stripGradeSuffix(m.name || rawName),
              playerId: m.playerId || null,
              teamId: a.teamId || null,
            };
            break;
          }
        }
      }

      // 2) 공용 선수 DB 대조
      if (!matchedIdentity) {
        const dbHit = (globalPlayers || []).find(
          (p) =>
            nameHit(p.name, p.realName) &&
            pinHit([p.pin, p.scorerPin, extractPhoneLast4(p.phone)])
        );
        if (dbHit) {
          matchedIdentity = {
            name: dbHit.name || dbHit.realName || rawName,
            realName: dbHit.realName || stripGradeSuffix(dbHit.name || rawName),
            playerId: dbHit.playerId || null,
            teamId: null,
          };
        }
      }

      // 3) 구형 registrations 대조
      if (!matchedIdentity) {
        const regHit = (tournament?.registrations || []).find(
          (r) =>
            r.status !== 'rejected' &&
            nameHit(r.name, r.realName) &&
            pinHit([r.pin, extractPhoneLast4(r.phone), fallbackPin])
        );
        if (regHit) {
          matchedIdentity = {
            name: regHit.name || regHit.realName || rawName,
            realName: regHit.realName || stripGradeSuffix(regHit.name || rawName),
            playerId: regHit.playerId || null,
            teamId: null,
          };
        }
      }

      // 4) groupAssignmentsMap 전체 조 대조
      if (!matchedIdentity) {
        Object.values(groupAssignmentsMap || {}).some((assignDoc) =>
          (assignDoc?.groups || []).some((g) =>
            (g.entries || []).some((entry) => {
              if (Array.isArray(entry.members)) {
                const mem = entry.members.find(
                  (m) =>
                    nameHit(m.name, m.realName) &&
                    pinHit([m.pin, entry.captainPin, fallbackPin])
                );
                if (mem) {
                  matchedIdentity = {
                    name: mem.name || mem.realName || rawName,
                    realName: mem.realName || stripGradeSuffix(mem.name || rawName),
                    playerId: mem.playerId || null,
                    teamId: entry.id || null,
                  };
                  return true;
                }
              } else if (
                nameHit(entry.name, entry.realName) &&
                pinHit([entry.pin, fallbackPin])
              ) {
                matchedIdentity = {
                  name: entry.name || entry.realName || rawName,
                  realName: entry.realName || stripGradeSuffix(entry.name || rawName),
                  playerId: entry.playerId || null,
                  teamId: null,
                };
                return true;
              }
              return false;
            })
          )
        );
      }

      // 5) 오픈·단체전 참가신청 원본 서브컬렉션 지연 조회
      if (!matchedIdentity && tournament?.id) {
        const [iSnap, tSnap] = await Promise.all([
          getDocs(collection(db, 'tournaments', tournament.id, 'entries_individual')).catch(() => null),
          getDocs(collection(db, 'tournaments', tournament.id, 'entries_team')).catch(() => null),
        ]);
        if (iSnap) {
          const hit = iSnap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .find((e) => e.status !== 'rejected' && nameHit(e.name, e.realName) && pinHit([e.pin, fallbackPin]));
          if (hit) {
            matchedIdentity = {
              name: hit.name || hit.realName || rawName,
              realName: hit.realName || stripGradeSuffix(hit.name || rawName),
              playerId: hit.playerId || null,
              teamId: null,
            };
          }
        }
        if (!matchedIdentity && tSnap) {
          const teams = tSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          for (const team of teams) {
            if (team.status === 'rejected') continue;
            const mem = (team.members || []).find(
              (m) =>
                nameHit(m.name, m.realName) &&
                pinHit([m.pin, team.captainPin, team.pin, fallbackPin])
            );
            if (mem) {
              matchedIdentity = {
                name: mem.name || mem.realName || rawName,
                realName: mem.realName || stripGradeSuffix(mem.name || rawName),
                playerId: mem.playerId || null,
                teamId: team.id || null,
              };
              break;
            }
          }
        }
      }

      if (!matchedIdentity) {
        showNotice(
          '본인 확인 실패',
          '성명 또는 4자리 PIN 번호가 일치하지 않습니다.\n참가 신청 또는 선수 DB에 등록된 성명과 4자리 PIN을 확인해 주세요.'
        );
        return;
      }

      setVerifiedPlayer(matchedIdentity);
      setVerifyPinInput('');
    } finally {
      setVerifying(false);
    }
  };

  const updateAwardeeById = (id, patch) => {
    if (!id) return;
    setAwardees((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const addManualAwardee = () => {
    const nextSerial =
      awardees.length > 0
        ? Math.max(...awardees.map((a) => Number(a.serialNo) || 0)) + 1
        : Math.max(1, parseInt(config.serialStartNumber, 10) || 1);
    const newId = `manual_${Date.now()}`;
    const nextList = [
      ...awardees,
      {
        id: newId,
        selected: true,
        serialNo: nextSerial,
        eventName: '개인전',
        rank: '장려상',
        club: '',
        teamName: '',
        name: '홍길동',
        rawName: '홍길동',
        grade: '6',
        plusMinus: '',
        isTeam: false,
        isRotatedCopy: false,
        primaryMember: null,
        orderedMembers: [],
        members: [],
        copyIndex: 1,
        copyTotal: 1,
        manualNameEdited: false,
      },
    ];
    setAwardees(nextList);
    setEventFilter('ALL');
    setActiveAwardeeId(newId);
  };

  const runAction = async (fn, successMsg = '') => {
    setBusy(true);
    try {
      const res = await fn();
      if (successMsg && res?.method === 'download') {
        showNotice('저장 완료', successMsg);
      }
    } catch (err) {
      showNotice('출력 오류', err?.message || '상장 출력 중 오류가 발생했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const selectedCount = awardees.filter((a) => a.selected !== false).length;

  const getChipLabel = (item) => {
    if (item.isTeam) {
      const firstP = item.primaryMember?.realName || '';
      const suffix =
        firstP && item.copyTotal > 1
          ? ` · ${firstP} (${item.copyIndex}/${item.copyTotal})`
          : firstP
          ? ` · ${firstP}`
          : '';
      return `[${item.rank}] ${item.teamName || item.name}${suffix}`;
    }
    return `[${item.rank}] ${item.name}`;
  };

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <View style={styles.root}>
        {/* 최상단 헤더 */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>
              {isAdmin ? '📜 수상자 상장 출력 · 관리 (A4)' : '📜 내 수상 상장 저장 (A4 이미지)'}
            </Text>
            <Text style={styles.headerSub}>
              {isAdmin
                ? '운영자 모드 · A4 정사이즈 인쇄 / 다중 PDF / PNG 저장 및 공용 서식 저장·불러오기'
                : verifiedPlayer
                ? `참가 선수 본인 모드 · ${verifiedPlayer.name}님 본인 수상 상장만 이미지 저장 가능`
                : '참가 선수 본인 확인 후 본인 수상 상장을 A4 이미지(PNG)로 저장할 수 있습니다.'}
            </Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>닫기</Text>
          </TouchableOpacity>
        </View>

        {loadingConfig ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#B45309" />
            <Text style={{ marginTop: 10, color: '#64748B', fontSize: 13 }}>상장 서식을 불러오는 중...</Text>
          </View>
        ) : !isAdmin && config.allowPlayerImageSave === false ? (
          <View style={styles.centerBox}>
            <View style={styles.noticeCard}>
              <Text style={styles.noticeTitle}>🔒 참가 선수 상장 저장 비활성화</Text>
              <Text style={styles.noticeDesc}>
                현재 대회 운영자가 참가 선수 본인의 상장 이미지 저장 기능을 비활성화해 두었습니다.{'\n'}
                상장 발급이 필요하시면 대회 운영자에게 문의해 주세요.
              </Text>
            </View>
          </View>
        ) : !isAdmin && !verifiedPlayer ? (
          <ScrollView contentContainerStyle={styles.verifyWrap} keyboardShouldPersistTaps="handled">
            <View style={styles.verifyCard}>
              <Text style={styles.verifyTitle}>🎯 참가 선수 본인 확인</Text>
              <Text style={styles.verifyDesc}>
                개인정보 보호를 위해 본인 성명과 4자리 PIN 번호를 확인한 뒤{'\n'}
                본인이 수상한 상장(4강 이상 · 풀리그 1~3위)만 A4 고화질 이미지(PNG)로 저장할 수 있습니다.{'\n'}
                단체전 수상 시 본인 이름과 부수가 맨 앞에 출력됩니다.
              </Text>

              <Text style={styles.label}>성명</Text>
              <TextInput
                style={[styles.input, { marginBottom: 10 }]}
                placeholder="예: 홍길동"
                value={verifyNameInput}
                onChangeText={setVerifyNameInput}
                returnKeyType="next"
              />

              <Text style={styles.label}>4자리 PIN 번호</Text>
              <TextInput
                style={[styles.input, { marginBottom: 14 }]}
                placeholder="참가 신청 또는 선수 DB의 숫자 4자리"
                keyboardType="number-pad"
                maxLength={4}
                secureTextEntry
                value={verifyPinInput}
                onChangeText={(v) => setVerifyPinInput(v.replace(/[^0-9]/g, '').slice(0, 4))}
                returnKeyType="done"
                onSubmitEditing={handleVerifyParticipant}
              />

              <TouchableOpacity
                disabled={verifying}
                style={styles.verifyBtn}
                onPress={handleVerifyParticipant}
              >
                <Text style={styles.verifyBtnText}>
                  {verifying ? '본인 확인 중...' : '본인 확인 후 내 상장 보기'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        ) : !isAdmin ? (
          <ScrollView contentContainerStyle={styles.body}>
            <View style={styles.section}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>
                  🏆 {verifiedPlayer.name}님 수상 상장 ({visibleAwardees.length}건)
                </Text>
                <TouchableOpacity
                  style={styles.smallBtnGray}
                  onPress={() => {
                    setVerifiedPlayer(null);
                    setVerifyNameInput('');
                    setVerifyPinInput('');
                  }}
                >
                  <Text style={styles.smallBtnText}>다른 선수 인증</Text>
                </TouchableOpacity>
              </View>

              {visibleAwardees.length === 0 ? (
                <Text style={{ fontSize: 13.5, color: '#64748B', paddingVertical: 18, lineHeight: 21 }}>
                  본인 확인은 완료되었으나, 현재 확정된 입상(4강 이상 · 풀리그 1~3위) 결과에서{' '}
                  <Text style={{ fontWeight: '800', color: '#0F172A' }}>{verifiedPlayer.name}</Text>님의 수상 기록을 찾지 못했습니다.{'\n'}
                  경기가 진행 중이거나 성명 표기가 다른 경우 대회 운영자에게 문의해 주세요.
                </Text>
              ) : (
                <>
                  {visibleAwardees.length > 1 && (
                    <View style={[styles.chipWrapGrid, { marginBottom: 10 }]}>
                      {visibleAwardees.map((item) => {
                        const isCur = activeAwardee?.id === item.id;
                        return (
                          <TouchableOpacity
                            key={item.id}
                            onPress={() => setActiveAwardeeId(item.id)}
                            style={[styles.chip, isCur && styles.chipActive]}
                          >
                            <Text style={[styles.chipText, isCur && { color: '#1D4ED8', fontWeight: '800' }]}>
                              [{item.rank}] {item.eventName} · {item.isTeam ? item.teamName : item.name}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}

                  {Platform.OS === 'web' && Boolean(previewDataUrl) && (
                    <View style={styles.previewWrap}>
                      <img
                        src={previewDataUrl}
                        alt="내 상장 A4 미리보기"
                        style={{
                          width: '100%',
                          maxWidth: 460,
                          aspectRatio: '210 / 297',
                          boxShadow: '0 6px 20px rgba(15,23,42,0.18)',
                          borderRadius: 4,
                          display: 'block',
                        }}
                      />
                    </View>
                  )}
                </>
              )}
            </View>
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={styles.body}>
            <View style={isWide ? styles.wideRow : null}>
              <View style={isWide ? styles.wideLeft : null}>
                {/* 1. 수상자 선택 및 개별 수정 */}
                <View style={styles.section}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.sectionTitle}>
                      1. 수상자 목록 ({selectedCount}/{awardees.length}매 선택)
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {eventFilter !== 'ALL' && visibleAwardees.length > 0 && (
                        <TouchableOpacity
                          style={[styles.smallBtn, { backgroundColor: '#0F766E' }]}
                          onPress={() => {
                            const visibleIds = new Set(visibleAwardees.map((a) => a.id));
                            const allVisibleChecked = visibleAwardees.every((a) => a.selected !== false);
                            setAwardees((prev) =>
                              prev.map((a) =>
                                visibleIds.has(a.id) ? { ...a, selected: !allVisibleChecked } : a
                              )
                            );
                          }}
                        >
                          <Text style={styles.smallBtnText}>
                            {visibleAwardees.every((a) => a.selected !== false)
                              ? '현재 종목 해제'
                              : '현재 종목 선택'}
                          </Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={styles.smallBtnGray}
                        onPress={() => {
                          const allChecked = selectedCount === awardees.length;
                          setAwardees((prev) => prev.map((a) => ({ ...a, selected: !allChecked })));
                        }}
                      >
                        <Text style={styles.smallBtnText}>
                          {selectedCount === awardees.length ? '전체 해제' : '전체 선택'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={addManualAwardee} style={styles.smallBtn}>
                        <Text style={styles.smallBtnText}>+ 수동 추가</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <Text style={styles.helperText}>
                    {config.rotateTeamMemberCopies !== false
                      ? '※ 단체전 순서 회전 생성 ON: 팀원 수(2명→2매, 3명→3매)만큼 각 선수 이름이 맨 앞에 오도록 생성됩니다.'
                      : '※ 단체전 팀당 1매 모드: 팀별로 1매만 생성됩니다. (선수 본인 저장 시에는 본인 이름·부수가 맨 앞에 출력)'}
                  </Text>

                  {/* 종목/경기별 선택 탭 (개인전 · 단체전 및 부서별 전환) */}
                  {eventFilterTabs.length > 1 && (
                    <View style={styles.eventFilterRow}>
                      {eventFilterTabs.map((tab) => {
                        const isTabActive = eventFilter === tab.key;
                        return (
                          <TouchableOpacity
                            key={tab.key}
                            onPress={() => setEventFilter(tab.key)}
                            style={[styles.eventFilterPill, isTabActive && styles.eventFilterPillActive]}
                          >
                            <Text
                              style={[
                                styles.eventFilterText,
                                isTabActive && styles.eventFilterTextActive,
                              ]}
                            >
                              {tab.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}

                  {awardees.length === 0 ? (
                    <Text style={{ fontSize: 12.5, color: '#64748B', paddingVertical: 10 }}>
                      확정된 토너먼트 수상자가 아직 없습니다. [+ 수동 추가]로 상장을 직접 작성할 수 있습니다.
                    </Text>
                  ) : (
                    <ScrollView
                      nestedScrollEnabled
                      style={styles.awardeeListScroll}
                      contentContainerStyle={styles.chipWrapGrid}
                    >
                      {visibleAwardees.map((item) => {
                        const isCur = activeAwardee?.id === item.id;
                        return (
                          <TouchableOpacity
                            key={item.id}
                            onPress={() => setActiveAwardeeId(item.id)}
                            style={[styles.chip, isCur && styles.chipActive]}
                          >
                            <TouchableOpacity
                              onPress={() => updateAwardeeById(item.id, { selected: !item.selected })}
                              style={[styles.checkbox, item.selected !== false && styles.checkboxOn]}
                            >
                              <Text style={{ color: '#fff', fontSize: 11 }}>
                                {item.selected !== false ? '✓' : ''}
                              </Text>
                            </TouchableOpacity>
                            <Text style={[styles.chipText, isCur && { color: '#1D4ED8', fontWeight: '800' }]}>
                              {getChipLabel(item)}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  )}

                  {activeAwardee && (
                    <View style={styles.grid2}>
                      <View style={styles.field}>
                        <Text style={styles.label}>호수 번호</Text>
                        <TextInput
                          style={styles.input}
                          value={String(activeAwardee.serialNo ?? '')}
                          onChangeText={(v) => updateAwardeeById(activeAwardee.id, { serialNo: v })}
                        />
                      </View>
                      <View style={styles.field}>
                        <Text style={styles.label}>순위</Text>
                        <TextInput
                          style={styles.input}
                          value={activeAwardee.rank}
                          onChangeText={(v) => updateAwardeeById(activeAwardee.id, { rank: v })}
                        />
                      </View>
                      <View style={styles.field}>
                        <Text style={styles.label}>종목</Text>
                        <TextInput
                          style={styles.input}
                          value={activeAwardee.eventName}
                          onChangeText={(v) => updateAwardeeById(activeAwardee.id, { eventName: v })}
                        />
                      </View>
                      {activeAwardee.isTeam ? (
                        <>
                          <View style={styles.field}>
                            <Text style={styles.label}>팀명 (소속 대신 출력)</Text>
                            <TextInput
                              style={styles.input}
                              value={activeAwardee.teamName}
                              onChangeText={(v) => updateAwardeeById(activeAwardee.id, { teamName: v })}
                            />
                          </View>
                          <View style={styles.fieldFull}>
                            <Text style={styles.label}>성명 (순위 아래 줄 출력 · 앞 선수부터 순서대로 표기)</Text>
                            <TextInput
                              style={styles.input}
                              value={activeAwardee.name}
                              onChangeText={(v) =>
                                updateAwardeeById(activeAwardee.id, { name: v, manualNameEdited: true })
                              }
                            />
                          </View>
                        </>
                      ) : (
                        <>
                          <View style={styles.field}>
                            <Text style={styles.label}>소속</Text>
                            <TextInput
                              style={styles.input}
                              value={activeAwardee.club}
                              onChangeText={(v) => updateAwardeeById(activeAwardee.id, { club: v })}
                            />
                          </View>
                          <View style={styles.field}>
                            <Text style={styles.label}>성명</Text>
                            <TextInput
                              style={styles.input}
                              value={activeAwardee.name}
                              onChangeText={(v) => updateAwardeeById(activeAwardee.id, { name: v })}
                            />
                          </View>
                          <View style={styles.field}>
                            <Text style={styles.label}>부수 (괄호 표기용)</Text>
                            <TextInput
                              style={styles.input}
                              value={String(activeAwardee.grade ?? '')}
                              onChangeText={(v) => updateAwardeeById(activeAwardee.id, { grade: v })}
                            />
                          </View>
                        </>
                      )}
                    </View>
                  )}
                </View>

                {/* 2. 저장된 공용 상장 서식 저장 / 불러오기 */}
                <View style={styles.section}>
                  <TouchableOpacity
                    style={styles.rowBetween}
                    onPress={() => setShowTemplatePanel((v) => !v)}
                  >
                    <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>
                      📂 공용 상장 서식 저장 · 불러오기 ({savedTemplates.length}개)
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#2563EB' }}>
                      {showTemplatePanel ? '접기 ▲' : '열기 ▼'}
                    </Text>
                  </TouchableOpacity>

                  {showTemplatePanel && (
                    <View style={{ marginTop: 10 }}>
                      <Text style={styles.helperText}>
                        현재 기관명·직인·로고·테두리·본문 서식을 이름으로 저장해 두면, 향후 다른 대회에서도 바로 불러와 재사용할 수 있습니다.
                      </Text>

                      <View style={{ flexDirection: 'row', gap: 6, marginTop: 8, marginBottom: 10 }}>
                        <TextInput
                          style={[styles.input, { flex: 1 }]}
                          placeholder="서식 이름 입력 (예: 부여군탁구협회 기본 상장)"
                          value={templateNameInput}
                          onChangeText={setTemplateNameInput}
                        />
                        <TouchableOpacity
                          disabled={templateBusy}
                          onPress={handleSaveReusableTemplate}
                          style={[styles.smallBtn, { justifyContent: 'center', backgroundColor: '#1E3A8A' }]}
                        >
                          <Text style={styles.smallBtnText}>
                            {templateBusy ? '처리 중...' : '💾 서식 저장'}
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {savedTemplates.length === 0 ? (
                        <Text style={{ fontSize: 12, color: '#94A3B8', paddingVertical: 6 }}>
                          아직 저장된 공용 서식이 없습니다.
                        </Text>
                      ) : (
                        savedTemplates.map((tpl) => (
                          <View key={tpl.id} style={styles.templateRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.templateName} numberOfLines={1}>
                                {tpl.name}
                              </Text>
                              <Text style={styles.templateMeta} numberOfLines={1}>
                                {tpl.issuerTitle || '기관'} {tpl.issuerName || ''} ·{' '}
                                {tpl.includeBorder ? '금박테두리' : '기성용지'}
                                {tpl.hasWatermark ? ' · 로고' : ''}
                                {tpl.hasSeal ? ' · 직인PNG' : ''}
                                {tpl.savedAt ? ` · ${formatSavedShortDate(tpl.savedAt)}` : ''}
                              </Text>
                            </View>
                            <View style={{ flexDirection: 'row', gap: 6 }}>
                              <TouchableOpacity
                                disabled={templateBusy}
                                onPress={() => handleLoadReusableTemplate(tpl)}
                                style={[styles.smallBtn, { backgroundColor: '#059669' }]}
                              >
                                <Text style={styles.smallBtnText}>불러오기</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                disabled={templateBusy}
                                onPress={() => handleDeleteReusableTemplate(tpl)}
                                style={[styles.smallBtn, { backgroundColor: '#DC2626' }]}
                              >
                                <Text style={styles.smallBtnText}>삭제</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        ))
                      )}
                    </View>
                  )}
                </View>

                {/* 3. A4 상장 서식 · 기관 · 직인 · 권한 설정 */}
                <View style={styles.section}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.sectionTitle}>2. A4 상장 서식 · 기관 · 직인 설정</Text>
                    <TouchableOpacity
                      disabled={savingConfig}
                      onPress={handleSaveConfigToServer}
                      style={[styles.smallBtn, { backgroundColor: '#0F766E' }]}
                    >
                      <Text style={styles.smallBtnText}>
                        {savingConfig ? '저장 중...' : '☁️ 이 대회 적용'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>참가 선수 본인 상장 이미지(PNG) 저장 허용</Text>
                    <Switch
                      value={config.allowPlayerImageSave !== false}
                      onValueChange={(v) => updateConfig({ allowPlayerImageSave: v })}
                    />
                  </View>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>금박 테두리 포함 (OFF 시 기성 상장용지 내용만 인쇄)</Text>
                    <Switch
                      value={config.includeBorder !== false}
                      onValueChange={(v) => updateConfig({ includeBorder: v })}
                    />
                  </View>

                  {config.includeBorder === false && (
                    <View style={styles.grid2}>
                      <View style={styles.field}>
                        <Text style={styles.label}>좌우 위치 보정 (mm, +/-)</Text>
                        <TextInput
                          style={styles.input}
                          keyboardType="numeric"
                          value={String(config.offsetXmm ?? 0)}
                          onChangeText={(v) => updateConfig({ offsetXmm: v })}
                        />
                      </View>
                      <View style={styles.field}>
                        <Text style={styles.label}>상하 위치 보정 (mm, +/-)</Text>
                        <TextInput
                          style={styles.input}
                          keyboardType="numeric"
                          value={String(config.offsetYmm ?? 0)}
                          onChangeText={(v) => updateConfig({ offsetYmm: v })}
                        />
                      </View>
                    </View>
                  )}

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>성명 뒤 부수 괄호 표기 (예: 홍길동(6))</Text>
                    <Switch
                      value={Boolean(config.showGradeInName)}
                      onValueChange={(v) => updateConfig({ showGradeInName: v })}
                    />
                  </View>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>
                      단체전 팀원 수만큼 순서 회전 생성 (ON: 2명→2매·3명→3매 / OFF: 팀당 1매)
                    </Text>
                    <Switch
                      value={config.rotateTeamMemberCopies !== false}
                      onValueChange={(v) => updateConfig({ rotateTeamMemberCopies: v })}
                    />
                  </View>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>붉은 사각 직인 표시</Text>
                    <Switch
                      value={config.showSeal !== false}
                      onValueChange={(v) => updateConfig({ showSeal: v })}
                    />
                  </View>

                  <View style={styles.grid2}>
                    <View style={styles.field}>
                      <Text style={styles.label}>호수 접두사</Text>
                      <TextInput
                        style={styles.input}
                        value={config.serialPrefix}
                        onChangeText={(v) => updateConfig({ serialPrefix: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>시작 번호 (일괄 연번)</Text>
                      <TextInput
                        style={styles.input}
                        keyboardType="numeric"
                        value={String(config.serialStartNumber ?? 1)}
                        onChangeText={handleStartNumberChange}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>수여일자 (YYYY-MM-DD)</Text>
                      <TextInput
                        style={styles.input}
                        value={config.awardDate}
                        onChangeText={(v) => updateConfig({ awardDate: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>글꼴</Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {[
                          { k: 'gungsuh', l: '궁서체' },
                          { k: 'batang', l: '바탕체' },
                        ].map((opt) => (
                          <TouchableOpacity
                            key={opt.k}
                            onPress={() => updateConfig({ fontStyle: opt.k })}
                            style={[styles.fontBtn, config.fontStyle === opt.k && styles.fontBtnActive]}
                          >
                            <Text style={{ fontSize: 12, fontWeight: '700', color: config.fontStyle === opt.k ? '#fff' : '#334155' }}>
                              {opt.l}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>
                  </View>

                  <View style={{ marginTop: 8 }}>
                    <Text style={styles.label}>
                      본문 문구 (어절 줄바꿈 · 양쪽 정렬 자동 적용 / {'{subject}'}, {'{tournamentName}'} 치환)
                    </Text>
                    <TextInput
                      style={[styles.input, { height: 74, textAlignVertical: 'top' }]}
                      multiline
                      value={config.bodyTemplate}
                      onChangeText={(v) => updateConfig({ bodyTemplate: v })}
                    />
                  </View>

                  <View style={styles.grid2}>
                    <View style={styles.field}>
                      <Text style={styles.label}>수여기관 직함</Text>
                      <TextInput
                        style={styles.input}
                        value={config.issuerTitle}
                        onChangeText={(v) => updateConfig({ issuerTitle: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>기관장 성명</Text>
                      <TextInput
                        style={styles.input}
                        value={config.issuerName}
                        onChangeText={(v) => updateConfig({ issuerName: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>영문/부제 (선택)</Text>
                      <TextInput
                        style={styles.input}
                        value={config.issuerSubtitle}
                        onChangeText={(v) => updateConfig({ issuerSubtitle: v })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>자동 사각 직인 문구</Text>
                      <TextInput
                        style={styles.input}
                        value={config.autoSealText}
                        onChangeText={(v) => updateConfig({ autoSealText: v })}
                      />
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                    <TouchableOpacity onPress={() => handleImageUpload('watermarkDataUrl', 520)} style={styles.smallBtn}>
                      <Text style={styles.smallBtnText}>🖼️ 배경 로고 업로드</Text>
                    </TouchableOpacity>
                    {Boolean(config.watermarkDataUrl) && (
                      <TouchableOpacity onPress={() => updateConfig({ watermarkDataUrl: '' })} style={styles.smallBtnGray}>
                        <Text style={styles.smallBtnText}>로고 제거</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity onPress={() => handleImageUpload('sealDataUrl', 360)} style={[styles.smallBtn, { backgroundColor: '#B91C1C' }]}>
                      <Text style={styles.smallBtnText}>🔴 직인 PNG 업로드</Text>
                    </TouchableOpacity>
                    {Boolean(config.sealDataUrl) && (
                      <TouchableOpacity onPress={() => updateConfig({ sealDataUrl: '' })} style={styles.smallBtnGray}>
                        <Text style={styles.smallBtnText}>자동 직인 복원</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  <View style={styles.uploadGuideBox}>
                    <Text style={styles.uploadGuideTitle}>📌 배경 로고 · 직인 이미지 권장 규격 및 제한</Text>
                    <Text style={styles.uploadGuideItem}>
                      • 배경 로고: 권장 해상도 520×520px 이하 (초과 시 자동 축소) · 투명 PNG 권장 (JPG/WebP 가능)
                    </Text>
                    <Text style={styles.uploadGuideItem}>
                      • 직인 로고: 권장 해상도 360×360px 이하 (1:1 정사각형, 초과 시 자동 축소) · 배경 투명 PNG 권장
                    </Text>
                    <Text style={styles.uploadGuideItem}>
                      • 용량 제한: 원본 파일 개당 최대 5MB 이하 / 자동 변환 후 배경 로고 + 직인 합산 약 550KB 이하 (서버 저장 한도 780KB)
                    </Text>
                    {(Boolean(config.watermarkDataUrl) || Boolean(config.sealDataUrl)) && (
                      <Text style={styles.uploadGuideUsage}>
                        현재 등록 용량: 배경 로고 {Math.round((config.watermarkDataUrl?.length || 0) * 0.75 / 1024)}KB · 직인 {Math.round((config.sealDataUrl?.length || 0) * 0.75 / 1024)}KB (합산 {Math.round(((config.watermarkDataUrl?.length || 0) + (config.sealDataUrl?.length || 0)) * 0.75 / 1024)}KB / 약 550KB)
                      </Text>
                    )}
                  </View>
                </View>
              </View>

              {/* 우측/하단: 실시간 A4 미리보기 */}
              {Platform.OS === 'web' && (
                <View style={[styles.section, isWide && styles.wideRight]}>
                  <Text style={styles.sectionTitle}>
                    3. A4 실시간 미리보기{' '}
                    {activeAwardee
                      ? activeAwardee.isTeam
                        ? `(${activeAwardee.teamName} · ${activeAwardee.primaryMember?.realName || ''})`
                        : `(${activeAwardee.name})`
                      : ''}
                  </Text>
                  {previewDataUrl ? (
                    <View style={styles.previewWrap}>
                      <img
                        src={previewDataUrl}
                        alt="상장 A4 미리보기"
                        style={{
                          width: '100%',
                          maxWidth: 440,
                          aspectRatio: '210 / 297',
                          boxShadow: '0 6px 20px rgba(15,23,42,0.18)',
                          borderRadius: 4,
                          display: 'block',
                        }}
                      />
                    </View>
                  ) : (
                    <Text style={{ fontSize: 12.5, color: '#94A3B8', textAlign: 'center', paddingVertical: 40 }}>
                      수상자를 선택하면 A4 미리보기가 표시됩니다.
                    </Text>
                  )}
                </View>
              )}
            </View>
          </ScrollView>
        )}

        {/* 하단 액션 바 (권한별 완전 분리) */}
        {!loadingConfig && (isAdmin || (verifiedPlayer && config.allowPlayerImageSave !== false && activeAwardee)) && (
          <View style={styles.footerBar}>
            {busy ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
                <ActivityIndicator size="small" color="#1D4ED8" />
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#1E293B' }}>
                  A4 고해상도 상장 생성 중...
                </Text>
              </View>
            ) : isAdmin ? (
              <>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#1E3A8A' }]}
                  onPress={() => runAction(() => printCertificatesA4Web(awardees, config, tournamentName))}
                >
                  <Text style={styles.actionBtnText}>🖨️ A4 인쇄 ({selectedCount}매)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#DC2626' }]}
                  onPress={() =>
                    runAction(
                      () => exportCertificatesToA4Pdf(awardees, config, tournamentName),
                      `선택된 ${selectedCount}매의 A4 상장 PDF 파일이 저장되었습니다.`
                    )
                  }
                >
                  <Text style={styles.actionBtnText}>📄 A4 PDF ({selectedCount}매)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#059669' }]}
                  onPress={() =>
                    activeAwardee &&
                    runAction(
                      () => exportCertificatePng(activeAwardee, config, tournamentName),
                      `${
                        activeAwardee.isTeam
                          ? `${activeAwardee.teamName} (${activeAwardee.primaryMember?.realName || ''})`
                          : activeAwardee.name
                      } 상장 이미지(PNG)가 저장되었습니다.`
                    )
                  }
                >
                  <Text style={styles.actionBtnText}>🖼️ 현재 PNG 저장</Text>
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: '#B45309' }]}
                onPress={() =>
                  activeAwardee &&
                  runAction(
                    () => exportCertificatePng(activeAwardee, config, tournamentName),
                    `${verifiedPlayer?.name || activeAwardee.name}님 상장 A4 이미지(PNG)가 저장되었습니다.`
                  )
                }
              >
                <Text style={styles.actionBtnText}>🖼️ 내 상장 A4 이미지(PNG) 저장 · 공유</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F1F5F9' },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#0F172A',
    gap: 10,
  },
  headerTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  headerSub: { color: '#94A3B8', fontSize: 11.5, marginTop: 2 },
  closeBtn: { paddingHorizontal: 13, paddingVertical: 7, backgroundColor: '#334155', borderRadius: 8 },
  closeBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  body: { padding: 12, paddingBottom: 32, width: '100%', maxWidth: 1160, alignSelf: 'center' },
  wideRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  wideLeft: { flex: 1.15 },
  wideRight: { flex: 0.85 },
  section: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  helperText: { fontSize: 11.5, color: '#64748B', lineHeight: 17, marginBottom: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, gap: 8 },
  switchLabel: { flex: 1, fontSize: 12.5, color: '#334155', fontWeight: '600' },
  grid2: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  field: { width: '48%', minWidth: 140, flexGrow: 1 },
  fieldFull: { width: '100%' },
  label: { fontSize: 12, color: '#334155', marginBottom: 4, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
  },
  eventFilterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
    marginBottom: 8,
  },
  eventFilterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  eventFilterPillActive: {
    borderColor: '#0F172A',
    backgroundColor: '#0F172A',
  },
  eventFilterText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  eventFilterTextActive: {
    color: '#FFFFFF',
  },
  awardeeListScroll: {
    maxHeight: 200,
    marginVertical: 6,
    padding: 8,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chipWrapGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  chipActive: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  chipText: { fontSize: 12, color: '#1E293B', marginLeft: 6, fontWeight: '600' },
  checkbox: {
    width: 17,
    height: 17,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  checkboxOn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  smallBtn: { backgroundColor: '#2563EB', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
  smallBtnGray: { backgroundColor: '#64748B', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
  smallBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  fontBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 7, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC' },
  fontBtnActive: { backgroundColor: '#0F172A', borderColor: '#0F172A' },
  templateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    marginBottom: 6,
  },
  templateName: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  templateMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  uploadGuideBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  uploadGuideTitle: { fontSize: 11.5, fontWeight: '800', color: '#334155', marginBottom: 4 },
  uploadGuideItem: { fontSize: 11, color: '#64748B', lineHeight: 17 },
  uploadGuideUsage: { fontSize: 11, fontWeight: '700', color: '#0F766E', marginTop: 4 },
  previewWrap: { alignItems: 'center', paddingVertical: 6 },
  footerBar: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 10,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  actionBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center', maxWidth: 360 },
  actionBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  noticeCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 22,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  noticeTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  noticeDesc: { fontSize: 13.5, color: '#475569', lineHeight: 21 },
  verifyWrap: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 16 },
  verifyCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  verifyTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A', marginBottom: 6 },
  verifyDesc: { fontSize: 12.5, color: '#64748B', lineHeight: 19, marginBottom: 16 },
  verifyBtn: { backgroundColor: '#B45309', paddingVertical: 13, borderRadius: 10, alignItems: 'center' },
  verifyBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
