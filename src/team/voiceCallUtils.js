// src/team/voiceCallUtils.js
// v13.3.1 전광판 음성 호출 엔진
// - 탁구대 번호 한자어 강제 변환 (1번->일번, 2번->이번, 3번->삼번, 3·4번->삼번, 사번)
// - 호출 안내 문구 선택: '탁구대 출전' / '본부석 호출' / '본부석 + 탁구대 안내'
// - 맑은 2음("딩-동") 차임벨 + 한국어 남/여 목소리 선택 + 호칭('선수'/'님') + FIFO 대기열

import { Platform } from 'react-native';

const STORAGE_KEY = 'tt_voice_call_settings_v1';

export const DEFAULT_VOICE_SETTINGS = {
  chime: true,
  gender: 'female',        // 'female' | 'male' | 'default'
  voiceURI: '',            // ''이면 성별 자동 매칭, 지정 시 해당 시스템 음성 우선 사용
  honorific: '선수',        // '선수' | '님'
  callDestination: 'table',// 'table' (탁구대 출전) | 'hq' (본부석 호출) | 'hq_with_table' (본부석 + 탁구대 안내)
  includeClub: true,       // 개인전: 동호회 + 이름 호출
  includeTeamMembers: true,// 단체전: 팀명 + 선수명 호출
  rate: 0.96,              // 0.85 | 0.96 | 1.12
  repeatCount: 1,          // 1 | 2
  autoRecallMinutes: 0,    // 0(끄기) | 3(3분 미입장 시 1회 자동 재호출)
};

export const loadVoiceSettings = () => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return { ...DEFAULT_VOICE_SETTINGS };
  }
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VOICE_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_VOICE_SETTINGS,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch (_) {
    return { ...DEFAULT_VOICE_SETTINGS };
  }
};

export const saveVoiceSettings = (settings) => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (_) {}
};

export const isSpeechSupported = () =>
  Platform.OS === 'web' &&
  typeof window !== 'undefined' &&
  typeof window.speechSynthesis !== 'undefined' &&
  typeof window.SpeechSynthesisUtterance !== 'undefined';

// =========================================================
// 1. Web Audio API 2음 안내 차임벨 ("딩-동")
// =========================================================
let _audioCtx = null;

export const unlockAudioEngine = () => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!_audioCtx) _audioCtx = new AC();
    if (_audioCtx.state === 'suspended') {
      _audioCtx.resume().catch(() => {});
    }
  } catch (_) {}
};

export const playChimeSound = () => {
  return new Promise((resolve) => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      resolve();
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) {
        resolve();
        return;
      }
      if (!_audioCtx) _audioCtx = new AC();
      if (_audioCtx.state === 'suspended') {
        _audioCtx.resume().catch(() => {});
      }

      const now = _audioCtx.currentTime;
      const playTone = (freq, startOffset, duration, peakGain) => {
        const osc = _audioCtx.createOscillator();
        const gain = _audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);

        const osc2 = _audioCtx.createOscillator();
        const gain2 = _audioCtx.createGain();
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(freq * 2, now + startOffset);

        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

        gain2.gain.setValueAtTime(0.0001, now + startOffset);
        gain2.gain.exponentialRampToValueAtTime(peakGain * 0.22, now + startOffset + 0.02);
        gain2.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration * 0.7);

        osc.connect(gain);
        gain.connect(_audioCtx.destination);
        osc2.connect(gain2);
        gain2.connect(_audioCtx.destination);

        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.03);
        osc2.start(now + startOffset);
        osc2.stop(now + startOffset + duration + 0.03);
      };

      // 딩(E5: 659.25Hz) -> 동(C5: 523.25Hz)
      playTone(659.25, 0.02, 0.34, 0.24);
      playTone(523.25, 0.28, 0.48, 0.26);

      setTimeout(resolve, 680);
    } catch (_) {
      resolve();
    }
  });
};

// =========================================================
// 2. 한국어 음성 탐색 · 성별(여자/남자) 매칭 엔진
// =========================================================
const MALE_VOICE_RE = /injoon|hyunsu|bongjin|gookmin|minsu|male|man|남성|남자|인준|현수|봉진|국민/i;
const FEMALE_VOICE_RE = /sunhi|heami|yuna|sora|seohyeon|jimin|yu-jin|female|woman|여성|여자|선희|해미|유나|소라|서현|지민|google\s*한국/i;

export const getKoreanVoices = () => {
  if (!isSpeechSupported()) return [];
  try {
    const all = window.speechSynthesis.getVoices() || [];
    const ko = all.filter((v) => /^ko/i.test(v.lang || '') || /korean|한국/i.test(v.name || ''));
    return ko.map((v) => {
      const n = `${v.name || ''} ${v.voiceURI || ''}`;
      let detectedGender = 'unknown';
      if (MALE_VOICE_RE.test(n)) detectedGender = 'male';
      else if (FEMALE_VOICE_RE.test(n)) detectedGender = 'female';
      return {
        voice: v,
        name: v.name || '한국어 음성',
        voiceURI: v.voiceURI || v.name || '',
        lang: v.lang || 'ko-KR',
        detectedGender,
      };
    });
  } catch (_) {
    return [];
  }
};

export const resolveKoreanVoiceAndPitch = (settings = DEFAULT_VOICE_SETTINGS) => {
  const koList = getKoreanVoices();
  const gender = settings?.gender || 'female';

  if (settings?.voiceURI) {
    const exact = koList.find((x) => x.voiceURI === settings.voiceURI);
    if (exact) {
      return {
        voice: exact.voice,
        pitch: 1.0,
        rateAdjust: 1.0,
        label: exact.name,
        isPitchSimulatedMale: false,
      };
    }
  }

  if (koList.length === 0) {
    return {
      voice: null,
      pitch: gender === 'male' ? 0.78 : gender === 'female' ? 1.05 : 1.0,
      rateAdjust: gender === 'male' ? 0.96 : 1.0,
      label: '브라우저 기본 한국어',
      isPitchSimulatedMale: gender === 'male',
    };
  }

  if (gender === 'male') {
    const maleVoice = koList.find((x) => x.detectedGender === 'male');
    if (maleVoice) {
      return {
        voice: maleVoice.voice,
        pitch: 0.98,
        rateAdjust: 1.0,
        label: maleVoice.name,
        isPitchSimulatedMale: false,
      };
    }
    return {
      voice: koList[0].voice,
      pitch: 0.78,
      rateAdjust: 0.95,
      label: `${koList[0].name} (남성 저음 보정)`,
      isPitchSimulatedMale: true,
    };
  }

  if (gender === 'female') {
    const femaleVoice = koList.find((x) => x.detectedGender === 'female');
    if (femaleVoice) {
      return {
        voice: femaleVoice.voice,
        pitch: 1.04,
        rateAdjust: 1.0,
        label: femaleVoice.name,
        isPitchSimulatedMale: false,
      };
    }
    return {
      voice: koList[0].voice,
      pitch: 1.08,
      rateAdjust: 1.0,
      label: koList[0].name,
      isPitchSimulatedMale: false,
    };
  }

  return {
    voice: koList[0].voice,
    pitch: 1.0,
    rateAdjust: 1.0,
    label: koList[0].name,
    isPitchSimulatedMale: false,
  };
};

// =========================================================
// 3. 한자어 숫자 발음 변환 (1번->일번, 2번->이번, 3번->삼번, 12팀->십이팀)
//    - TTS가 "1번, 2번, 3번"을 "한번, 두번, 세번"으로 읽는 문제 원천 해결
// =========================================================
const SINO_DIGITS = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];

export const toSinoKorean = (value) => {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 0) return String(value ?? '');
  if (n === 0) return '영';
  if (n >= 1000) return String(n);

  let out = '';
  const hundreds = Math.floor(n / 100);
  const tens = Math.floor((n % 100) / 10);
  const ones = n % 10;

  if (hundreds > 0) {
    out += (hundreds === 1 ? '' : SINO_DIGITS[hundreds]) + '백';
  }
  if (tens > 0) {
    out += (tens === 1 ? '' : SINO_DIGITS[tens]) + '십';
  }
  if (ones > 0) {
    out += SINO_DIGITS[ones];
  }
  return out;
};

const convertNumberCounterToSino = (text, counterWord) =>
  String(text || '').replace(
    new RegExp(`(\\d{1,3})\\s*${counterWord}`, 'g'),
    (_, digits) => `${toSinoKorean(Number(digits))}${counterWord}`
  );

// =========================================================
// 4. 한국어 음성 호출 멘트 자연 정제 생성기
// =========================================================
export const cleanNameForSpeech = (raw) => {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s
    .replace(/\((?:선수부|선|\d{1,2})[+-]?부?[+-]?(?:·[^)]+)?\)/g, '')
    .replace(/\((?:\d+조\s*\d+위|풀리그\s*\d+위|현장)\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};

const cleanTeamNameForSpeech = (raw) => {
  const base = cleanNameForSpeech(raw);
  // "단체1팀", "단체3팀"이 "단체 한팀", "단체 세팀"으로 읽히지 않도록 한자어 보정
  return convertNumberCounterToSino(base, '팀');
};

const cleanClubForSpeech = (rawClub) => {
  const c = String(rawClub || '').trim();
  if (!c || c === '__DEFAULT_CLUB__' || c === '기본동호회' || c === '기본클럽' || c === '현장등록') {
    return '';
  }
  return c;
};

// 탁구대 번호를 한자어("일번 탁구대", "삼번, 사번 탁구대")로 정제
const formatTableForSpeech = (tableLabel, floorName, hasTwoFloors) => {
  const rawLbl = String(tableLabel || '').trim();
  // 1) '3·4번' 또는 '3·4' -> '3번, 4번'
  let normalized = rawLbl
    .replace(/(\d{1,3})\s*[·,~/]\s*(\d{1,3})\s*번/g, '$1번, $2번')
    .replace(/(\d{1,3})\s*[·,~/]\s*(\d{1,3})$/g, '$1번, $2번');

  // 2) 순수 숫자('4') -> '4번'
  if (/^\d{1,3}$/.test(normalized)) {
    normalized = `${normalized}번`;
  }

  // 3) 모든 '숫자+번'을 한자어로 변환 ('1번' -> '일번', '3번, 4번' -> '삼번, 사번')
  const sinoLabel = convertNumberCounterToSino(normalized, '번');

  const shortTablePhrase = sinoLabel.includes('탁구대')
    ? sinoLabel
    : sinoLabel
    ? `${sinoLabel} 탁구대`
    : '배정 탁구대';

  const cleanFloor = String(floorName || '').trim();
  const fullTablePhrase =
    hasTwoFloors && cleanFloor && !shortTablePhrase.startsWith(cleanFloor)
      ? `${cleanFloor} ${shortTablePhrase}`
      : shortTablePhrase;

  return { fullTablePhrase, shortTablePhrase };
};

const PHASE_SPEECH_LABEL = {
  ind_league: '개인 예선',
  ind_knockout: '개인 본선',
  team_league: '단체 예선',
  team_knockout: '단체 본선',
};

/**
 * 호출 객체 -> 자연스러운 한국어 방송 멘트 생성
 * - 탁구대 번호: 일번, 이번, 삼번, 사번... 한자어 발음 보장
 * - 안내 위치(callDestination):
 *   1) 'table'         : "[구장 일번 탁구대], [개인 예선 오조], [선수들], [일번 탁구대]로 출전해 주시기 바랍니다."
 *   2) 'hq'            : "[개인 예선 오조], [선수들], 본부석으로 와주시기 바랍니다."
 *   3) 'hq_with_table' : "[구장 일번 탁구대], [개인 예선 오조], [선수들], 본부석으로 와주시기 바랍니다."
 */
export const buildVoiceAnnouncementText = ({
  call,
  settings = DEFAULT_VOICE_SETTINGS,
  hasTwoFloors = false,
  isRecall = false,
  clubA = '',
  clubB = '',
  membersA = [],
  membersB = [],
}) => {
  if (!call) return '';
  const honorific = settings?.honorific === '님' ? '님' : '선수';
  const destination = call.callDestination || settings?.callDestination || 'table';
  const useClub = settings?.includeClub !== false;
  const useMembers = settings?.includeTeamMembers !== false;

  const isTeam = call.phase === 'team_league' || call.phase === 'team_knockout';
  const { fullTablePhrase, shortTablePhrase } = formatTableForSpeech(
    call.tableLabel || call.tableNo,
    call.floorName,
    hasTwoFloors
  );
  const phasePhrase = PHASE_SPEECH_LABEL[call.phase] || '';
  const rawGroup = String(call.groupName || '').trim();
  const groupPhrase = convertNumberCounterToSino(rawGroup, '조');
  const stagePhrase = [phasePhrase, groupPhrase].filter(Boolean).join(' ');

  let competitorPhrase = '';

  if (isTeam) {
    const nameA = cleanTeamNameForSpeech(call.sideA);
    const nameB = cleanTeamNameForSpeech(call.sideB);
    const cleanMembersA = (membersA || []).map(cleanNameForSpeech).filter(Boolean);
    const cleanMembersB = (membersB || []).map(cleanNameForSpeech).filter(Boolean);

    const sideAText =
      useMembers && cleanMembersA.length > 0
        ? `${nameA}, ${cleanMembersA.join(', ')} ${honorific}`
        : `${nameA}`;
    const sideBText =
      useMembers && cleanMembersB.length > 0
        ? `${nameB}, ${cleanMembersB.join(', ')} ${honorific}`
        : `${nameB}`;

    competitorPhrase = `${sideAText}, 그리고 ${sideBText}`;
  } else {
    const nameA = cleanNameForSpeech(call.sideA);
    const nameB = cleanNameForSpeech(call.sideB);
    const cA = useClub ? cleanClubForSpeech(clubA) : '';
    const cB = useClub ? cleanClubForSpeech(clubB) : '';
    const sideAText = [cA, nameA].filter(Boolean).join(' ') + ` ${honorific}`;
    const sideBText = [cB, nameB].filter(Boolean).join(' ') + ` ${honorific}`;
    competitorPhrase = `${sideAText}, ${sideBText}`;
  }

  const recallPrefix = isRecall || call.isRecall ? '다시 호출합니다. ' : '';
  const middle = stagePhrase ? `${stagePhrase}, ` : '';

  if (destination === 'hq') {
    return `${recallPrefix}${middle}${competitorPhrase}, 본부석으로 와주시기 바랍니다.`;
  }
  if (destination === 'hq_with_table') {
    return `${recallPrefix}${fullTablePhrase}, ${middle}${competitorPhrase}, 본부석으로 와주시기 바랍니다.`;
  }
  // 기본('table'): 탁구대 번호를 한자어(일번·이번·삼번)로 명확히 안내
  return `${recallPrefix}${fullTablePhrase}, ${middle}${competitorPhrase}, ${shortTablePhrase}로 출전해 주시기 바랍니다.`;
};

// =========================================================
// 5. 순차 재생 FIFO 음성 대기열 매니저 (겹침·잘림·크롬 멈춤 방지)
// =========================================================
class VoiceAnnouncementQueue {
  constructor() {
    this.queue = [];
    this.isSpeaking = false;
    this.onStartCallback = null;
    this.onEndCallback = null;
    this._watchdogTimer = null;
  }

  setListeners({ onStart, onEnd } = {}) {
    this.onStartCallback = onStart || null;
    this.onEndCallback = onEnd || null;
  }

  enqueue(item) {
    if (!item || !item.text) return;
    if (item.id && this.queue.some((q) => q.id === item.id)) return;
    this.queue.push(item);
    if (!this.isSpeaking) {
      this._processNext();
    }
  }

  clear() {
    this.queue = [];
    this.isSpeaking = false;
    if (this._watchdogTimer) {
      clearTimeout(this._watchdogTimer);
      this._watchdogTimer = null;
    }
    if (isSpeechSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    }
    if (this.onEndCallback) this.onEndCallback(null);
  }

  async _processNext() {
    if (this.queue.length === 0) {
      this.isSpeaking = false;
      if (this.onEndCallback) this.onEndCallback(null);
      return;
    }

    this.isSpeaking = true;
    const current = this.queue.shift();
    const settings = current.settings || DEFAULT_VOICE_SETTINGS;
    const repeatCount = Math.max(1, Math.min(2, Number(settings.repeatCount || 1)));

    if (this.onStartCallback) this.onStartCallback(current);

    try {
      if (settings.chime !== false) {
        await playChimeSound();
      }

      if (isSpeechSupported()) {
        for (let r = 0; r < repeatCount; r += 1) {
          if (!this.isSpeaking) break;
          await this._speakOnce(current.text, settings);
          if (r + 1 < repeatCount && this.isSpeaking) {
            await new Promise((res) => setTimeout(res, 650));
          }
        }
      } else {
        await new Promise((res) => setTimeout(res, 2500));
      }
    } catch (_) {}

    if (this.isSpeaking) {
      await new Promise((res) => setTimeout(res, 450));
      this._processNext();
    }
  }

  _speakOnce(text, settings) {
    return new Promise((resolve) => {
      if (!isSpeechSupported()) {
        resolve();
        return;
      }
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        if (this._watchdogTimer) {
          clearTimeout(this._watchdogTimer);
          this._watchdogTimer = null;
        }
        resolve();
      };

      try {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        const utter = new window.SpeechSynthesisUtterance(text);
        const resolved = resolveKoreanVoiceAndPitch(settings);
        if (resolved.voice) utter.voice = resolved.voice;
        utter.lang = resolved.voice?.lang || 'ko-KR';
        const baseRate = Number(settings?.rate || 0.96);
        utter.rate = Math.max(0.7, Math.min(1.4, baseRate * (resolved.rateAdjust || 1.0)));
        utter.pitch = resolved.pitch || 1.0;
        utter.volume = 1.0;

        utter.onend = done;
        utter.onerror = done;

        const maxWaitMs = Math.max(7000, Math.min(26000, text.length * 260));
        this._watchdogTimer = setTimeout(() => {
          try {
            window.speechSynthesis.cancel();
          } catch (_) {}
          done();
        }, maxWaitMs);

        window.speechSynthesis.speak(utter);
      } catch (_) {
        done();
      }
    });
  }
}

export const voiceQueue = new VoiceAnnouncementQueue();
