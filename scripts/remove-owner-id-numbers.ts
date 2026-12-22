// One-time cleanup: delete owner ID numbers stored before the field was removed (SPEC A4).
//   npm run owners:remove-id-numbers                  -> report only (nothing is changed)
//   npm run owners:remove-id-numbers -- --apply       -> delete the fields
// On the live database (no emulator) it also needs --live; run it only when the owner decides to.
// It prints account ids and counts, never the stored values.
import { isLiveDatabase } from '../server/lib/dataMode';
import { removeStoredOwnerIdNumbers } from '../server/lib/ownerIdCleanup';

const apply = process.argv.includes('--apply');
const live = isLiveDatabase();

if (live && apply && !process.argv.includes('--live')) {
  console.error('Refused: this would change the LIVE database. Add --live to confirm.');
  process.exit(1);
}

const result = await removeStoredOwnerIdNumbers(apply);
console.log(`Database: ${live ? 'LIVE' : 'emulators'}`);
console.log(`Owner accounts with a stored ID number: ${result.accountsWithIdNumber.length}`);
if (result.accountsWithIdNumber.length) console.log(`  ${result.accountsWithIdNumber.join(', ')}`);
console.log(apply ? `Deleted from ${result.cleared} account(s).` : 'Report only. Run again with --apply to delete.');
process.exit(0);
