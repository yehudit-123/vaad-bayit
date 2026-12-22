import { authApiFetch } from './apiClient';

/**
 * Downloads a server-generated file delivered through the JSON base64 transport
 * ({ fileName, mimeType, base64 }) used for receipts, certificates and reports.
 */
export interface Base64FileResponse {
  success: boolean;
  fileName: string;
  mimeType: string;
  base64: string;
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

export async function downloadServerFile(endpoint: string): Promise<void> {
  const file = await authApiFetch<Base64FileResponse>(endpoint);
  const url = URL.createObjectURL(base64ToBlob(file.base64, file.mimeType));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
