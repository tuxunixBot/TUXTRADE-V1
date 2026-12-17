import type { ChallengeConfig, ChallengeRecord } from '../types/trading';

export const FP_PRESETS = {
  ftm_2step_plus: {
    label: 'FTM 2-Step Plus 5K (8% → 5% · 5% Daily · 10% Static · $4,700 Bot Review)',
    name: 'FTM 2-Step Plus 5K',
    phases: 2,
    p1Target: 8,
    p2Target: 5,
    dailyLoss: 5,
    maxLoss: 10,
    ddType: 'static' as const,
    minDays: 4,
    consistency: 0,
  },
  '2step_std': {
    label: '2-Step Standard (8% → 5% · 5% Daily · 10% Static)',
    name: 'FundingPips 2-Step Standard',
    phases: 2,
    p1Target: 8,
    p2Target: 5,
    dailyLoss: 5,
    maxLoss: 10,
    ddType: 'static' as const,
    minDays: 3,
    consistency: 0,
  },
  '2step_flex': {
    label: '2-Step Flex (10% → 8% · 4% Daily · 12% Static)',
    name: 'FundingPips 2-Step Flex',
    phases: 2,
    p1Target: 10,
    p2Target: 8,
    dailyLoss: 4,
    maxLoss: 12,
    ddType: 'static' as const,
    minDays: 1,
    consistency: 0,
  },
  '2step_pro': {
    label: '2-Step Pro (6% → 6% · 3% Daily · 6% Static)',
    name: 'FundingPips 2-Step Pro',
    phases: 2,
    p1Target: 6,
    p2Target: 6,
    dailyLoss: 3,
    maxLoss: 6,
    ddType: 'static' as const,
    minDays: 0,
    consistency: 0,
  },
  '1step_flex': {
    label: '1-Step Flex (12% · 3% Daily · 12% Static)',
    name: 'FundingPips 1-Step Flex',
    phases: 1,
    p1Target: 12,
    p2Target: 0,
    dailyLoss: 3,
    maxLoss: 12,
    ddType: 'static' as const,
    minDays: 0,
    consistency: 0,
  },
  zero: {
    label: 'FundingPips Zero (Instant · 3% Daily · 5% Trailing)',
    name: 'FundingPips Zero (Instant)',
    phases: 0,
    p1Target: 0,
    p2Target: 0,
    dailyLoss: 3,
    maxLoss: 5,
    ddType: 'trailing' as const,
    minDays: 0,
    consistency: 15,
  },
};

export type FPPresetKey = keyof typeof FP_PRESETS;

const STORAGE_LIST_KEY = 'tuxtrade_challenges_v1';
const STORAGE_ACTIVE_KEY = 'tuxtrade_active_challenge';
const STORAGE_RECORDS_KEY = 'tuxtrade_challenge_records_v1';

export function loadChallengesFromStorage(): { challenges: ChallengeConfig[]; activeId: string } {
  let list: ChallengeConfig[] = [];
  let activeId = '';
  try {
    list = JSON.parse(localStorage.getItem(STORAGE_LIST_KEY) || '[]');
    activeId = localStorage.getItem(STORAGE_ACTIVE_KEY) || '';
  } catch {
    list = [];
  }

  if (Array.isArray(list)) {
    list = list.filter(
      (c): c is ChallengeConfig =>
        Boolean(
          c &&
            typeof c === 'object' &&
            typeof c.id === 'string' &&
            typeof c.name === 'string' &&
            typeof c.size === 'number' &&
            Number.isFinite(c.size) &&
            c.size > 0
        )
    );
  } else {
    list = [];
  }

  if (list.length === 0) {
    const preset = FP_PRESETS['2step_std'];
    const def: ChallengeConfig = {
      id: `fp_${Date.now()}`,
      name: preset.name,
      baseName: preset.name,
      runNumber: 1,
      size: 100000,
      phases: preset.phases,
      p1Target: preset.p1Target,
      p2Target: preset.p2Target,
      dailyLoss: preset.dailyLoss,
      maxLoss: preset.maxLoss,
      ddType: preset.ddType,
      minDays: preset.minDays,
      consistency: preset.consistency,
      currentPhase: 1,
      status: 'ACTIVE',
    };
    list = [def];
    activeId = def.id;
    saveChallengesToStorage(list, activeId);
  }

  if (!list.some((c) => c.id === activeId)) {
    activeId = list[0].id;
  }
  return { challenges: list, activeId };
}

export function saveChallengesToStorage(challenges: ChallengeConfig[], activeId: string): void {
  try {
    localStorage.setItem(STORAGE_LIST_KEY, JSON.stringify(challenges));
    localStorage.setItem(STORAGE_ACTIVE_KEY, activeId);
  } catch {
    // Ignore storage access/quota restrictions (e.g. strict iframe storage policies)
  }
}

export function loadChallengeRecordsFromStorage(): ChallengeRecord[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_RECORDS_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((r) => Boolean(r && typeof r === 'object' && typeof r.id === 'string')) : [];
  } catch {
    return [];
  }
}

export function saveChallengeRecordsToStorage(records: ChallengeRecord[]): void {
  try {
    localStorage.setItem(STORAGE_RECORDS_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage access/quota restrictions
  }
}

export function cloneChallengeForNextRun(prev: ChallengeConfig): ChallengeConfig {
  const baseName = prev.baseName || prev.name.replace(/\s+#\d+$/, '');
  const nextRun = (prev.runNumber || 1) + 1;
  return {
    id: `ch_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    name: `${baseName} #${nextRun}`,
    baseName,
    runNumber: nextRun,
    size: prev.size,
    phases: prev.phases,
    p1Target: prev.p1Target,
    p2Target: prev.p2Target,
    dailyLoss: prev.dailyLoss,
    maxLoss: prev.maxLoss,
    ddType: prev.ddType,
    minDays: prev.minDays,
    consistency: prev.consistency,
    currentPhase: prev.phases === 0 ? 0 : 1,
    status: 'ACTIVE',
  };
}
