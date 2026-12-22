import { apiFetch } from './apiClient';

export interface SeedProgressCallback {
  (stepText: string, current: number, total: number): void;
}

export interface SeedResult {
  entrancesCount: number;
  apartmentsCount: number;
  unitsCount: number;
  ownersCount: number;
  ledgerEntriesCount: number;
}

interface PrepareResponse {
  success: boolean;
  entrancesCount: number;
  apartmentsCount: number;
  unitsCount: number;
  ownersCount: number;
  totalEntries: number;
  chunkSize: number;
  totalChunks: number;
}

interface ChunkResponse {
  success: boolean;
  chunkIndex: number;
  written: number;
  currentTotal: number;
  totalEntries: number;
}

interface FinalizeResponse {
  success: boolean;
  summary: SeedResult;
}

export async function checkDataExists(): Promise<boolean> {
  try {
    const res = await apiFetch<{
      success: boolean;
      initialized: boolean;
      apartmentsCount?: number;
    }>('/api/system/setup-status');
    return Boolean(res?.initialized || (res?.apartmentsCount || 0) > 0);
  } catch (err) {
    console.warn('checkDataExists note:', err);
    return false;
  }
}

export async function runStepByStepSeed(
  adminEmail: string,
  adminUid: string,
  onProgress?: SeedProgressCallback
): Promise<SeedResult> {
  // Step 1: Initialize building metadata, rates, owners, and apartments
  if (onProgress) {
    onProgress('יוצר כניסות, דירות, יחידות ובעלים...', 0, 1715);
  }

  const prepData = await apiFetch<PrepareResponse>('/api/admin/seed/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminEmail, adminUid })
  });

  const totalChunks = prepData.totalChunks || 10;
  const totalEntries = prepData.totalEntries || 1715;

  // Step 2: Loop chunks sequentially
  for (let i = 0; i < totalChunks; i++) {
    const chunkData = await apiFetch<ChunkResponse>('/api/admin/seed/chunk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chunkIndex: i, adminEmail, adminUid })
    });

    const currentLoaded = chunkData.currentTotal || Math.min((i + 1) * 175, totalEntries);
    if (onProgress) {
      onProgress(
        `נטענות תנועות ${currentLoaded.toLocaleString('he-IL')}/${totalEntries.toLocaleString('he-IL')}...`,
        currentLoaded,
        totalEntries
      );
    }
  }

  // Step 3: Finalize and write audit log
  if (onProgress) {
    onProgress('מסיים כתיבה ורושם ביומן הביקורת...', totalEntries, totalEntries);
  }

  const finData = await apiFetch<FinalizeResponse>('/api/admin/seed/finalize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminEmail, adminUid })
  });

  return finData.summary as SeedResult;
}

export async function seedRealBuildingData(adminEmail: string, adminUid: string) {
  return runStepByStepSeed(adminEmail, adminUid);
}


