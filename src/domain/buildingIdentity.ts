/**
 * Building identity (pure, no Firebase).
 *
 * The building's name, street address and city live ONLY in the building settings
 * (`building/main`: name, address, city), entered by the admin in "מבנה ואכלוס" → פרטי הבניין.
 * Code never carries a real building name: when the settings are empty, screens, messages and
 * documents use the neutral wording below. The demo seed writes DEMO_BUILDING_IDENTITY.
 */

export interface BuildingIdentity {
  /** Short building name, e.g. "בניין לדוגמה". Empty when not set. */
  name: string;
  /** Street and number. Empty when not set. */
  address: string;
  /** City. Empty when not set. */
  city: string;
}

/** Neutral values of the demo seed and the emulators; real values go only into the live settings. */
export const DEMO_BUILDING_IDENTITY: BuildingIdentity = {
  name: 'בניין לדוגמה',
  address: 'רחוב לדוגמה 1',
  city: 'עיר לדוגמה'
};

export const EMPTY_BUILDING_IDENTITY: BuildingIdentity = { name: '', address: '', city: '' };

const COMMITTEE_PREFIX = 'ועד הבית';

const clean = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 120) : '');

/** Reads the identity fields from a building settings document (missing fields stay empty). */
export function buildingIdentityFrom(raw: any): BuildingIdentity {
  return {
    name: clean(raw?.name ?? raw?.buildingName),
    address: clean(raw?.address),
    city: clean(raw?.city)
  };
}

/** The building as named in text: its name, or "הבניין" when not set. */
export function buildingDisplayName(identity: Partial<BuildingIdentity> | null | undefined): string {
  return clean(identity?.name) || 'הבניין';
}

/** The committee as a sender or document issuer: "ועד הבית <name>", or "ועד הבית" when not set. */
export function committeeDisplayName(identity: Partial<BuildingIdentity> | null | undefined): string {
  const name = clean(identity?.name);
  if (!name) return COMMITTEE_PREFIX;
  return name.startsWith(COMMITTEE_PREFIX) ? name : `${COMMITTEE_PREFIX} ${name}`;
}

/** Street and city on one line ("רחוב לדוגמה 1, עיר לדוגמה"); empty when neither is set. */
export function buildingAddressLine(identity: Partial<BuildingIdentity> | null | undefined): string {
  const address = clean(identity?.address);
  const city = clean(identity?.city);
  if (!address) return city;
  return city && !address.includes(city) ? `${address}, ${city}` : address;
}
