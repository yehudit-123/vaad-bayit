/**
 * Entrance accent colours (docs/DESIGN.md §2.3). Used only as an accent: the entrance heading,
 * a side stripe on the entrance section and on apartment/owner cards, and a small chip on the
 * apartment label. Never as a background behind amounts or statuses, and never the only signal
 * (the heading and label text always name the entrance).
 */
import type { EntranceId } from '../types';
import { entrance as ENTRANCE_PALETTE } from './palette';

export interface EntranceStyle {
  /** Key in the palette ('a' | 'b' | 'c'). */
  key: 'a' | 'b' | 'c';
  /** Side stripe on the reading-start edge (right in RTL). */
  stripe: string;
  /** Heading / label text in the entrance colour (AA on white). */
  text: string;
  /** Small solid chip (the dot on the apartment label). */
  chip: string;
  /** Soft frame for an entrance section. */
  frame: string;
  /** Underline / divider line. */
  line: string;
  /** Hebrew colour name. */
  name: string;
}

const STYLES: Record<'a' | 'b' | 'c', EntranceStyle> = {
  a: { key: 'a', stripe: 'ent-stripe-a', text: 'text-ent-a', chip: 'bg-ent-a', frame: 'border-ent-a-soft', line: 'border-ent-a', name: ENTRANCE_PALETTE.a.name },
  b: { key: 'b', stripe: 'ent-stripe-b', text: 'text-ent-b', chip: 'bg-ent-b', frame: 'border-ent-b-soft', line: 'border-ent-b', name: ENTRANCE_PALETTE.b.name },
  c: { key: 'c', stripe: 'ent-stripe-c', text: 'text-ent-c', chip: 'bg-ent-c', frame: 'border-ent-c-soft', line: 'border-ent-c', name: ENTRANCE_PALETTE.c.name }
};

const KEY_BY_ENTRANCE: Record<EntranceId, 'a' | 'b' | 'c'> = { 'א': 'a', 'ב': 'b', 'ג': 'c' };

/** The accent style of an entrance ('א' / 'ב' / 'ג'); null for an unknown entrance (no accent). */
export function entranceStyle(entrance: EntranceId | string | null | undefined): EntranceStyle | null {
  if (!entrance) return null;
  const key = KEY_BY_ENTRANCE[String(entrance).replace(/[׳']/g, '').trim() as EntranceId];
  return key ? STYLES[key] : null;
}
