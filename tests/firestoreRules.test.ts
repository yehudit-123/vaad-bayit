import { describe, it, before, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  type RulesTestEnvironment
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where
} from 'firebase/firestore';

/**
 * The REAL firestore.rules, evaluated by the Firestore emulator (@firebase/rules-unit-testing).
 * Replaces the earlier hand-written simulator.
 *
 * - Owners read only their own data; strangers (any Google account) read nothing.
 * - No client writes to financial collections (not even the admin; the server writes them).
 * - Admin-only collections are admin-only; server-only collections are closed to everyone.
 */

const PROJECT_ID = 'demo-vaad-bayit';
const ADMIN = { uid: 'admin-uid', email: 'admin@example.com' };
const OWNER_A = { uid: 'owner-a-uid', email: 'alpha@example.com', account: 'acct-alpha' };
const OWNER_B = { uid: 'owner-b-uid', email: 'bravo@example.com', account: 'acct-bravo' };
const STRANGER = { uid: 'stranger-uid', email: 'stranger@example.com' };

const FINANCIAL = [
  'ledger',
  'owner_summaries',
  'building_summary',
  'receipts',
  'no_debt_certificates',
  'debt_statements',
  'counters',
  'rates',
  'special_charges',
  'expenses',
  'recurring_expenses',
  'bank_mapping_rules',
  'bank_imports',
  'bank_rows'
];

const ADMIN_ONLY_READ = [
  'building_summary',
  'expenses',
  'recurring_expenses',
  'bank_mapping_rules',
  'bank_imports',
  'bank_rows',
  'no_debt_certificates',
  'debt_statements',
  'notification_rules',
  'notification_queue',
  'notification_send_log',
  'sent_notifications',
  'audit_logs'
];

// Stage 11b: the browser writes nothing at all; also the admin goes through the server.
const CLIENT_READ_ONLY = [
  'building',
  'entrances',
  'apartments',
  'owner_accounts',
  'announcements',
  'documents',
  'audit_logs',
  'service_calls',
  'authorized_users',
  'admins'
];

const SERVER_ONLY = ['admin_secrets', 'counters', 'owner_document_limits', 'notification_dedup', 'report_months', 'monthly_reports', 'payment_config', 'payment_intents'];

let env: RulesTestEnvironment;

function db(user: { uid: string; email: string } | null, emailVerified = true) {
  if (!user) return env.unauthenticatedContext().firestore();
  return env.authenticatedContext(user.uid, { email: user.email, email_verified: emailVerified }).firestore();
}

describe('firestore.rules on the emulator', () => {
  before(async () => {
    const [host, port] = String(process.env.FIRESTORE_EMULATOR_HOST).split(':');
    env = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(path.resolve(import.meta.dirname, '..', 'firestore.rules'), 'utf8'),
        host,
        port: Number(port)
      }
    });
    await env.clearFirestore();

    await env.withSecurityRulesDisabled(async (ctx) => {
      const fs_ = ctx.firestore();
      await setDoc(doc(fs_, 'admins', ADMIN.uid), { email: ADMIN.email });
      await setDoc(doc(fs_, 'authorized_users', ADMIN.email), { email: ADMIN.email, role: 'ADMIN' });
      for (const o of [OWNER_A, OWNER_B]) {
        await setDoc(doc(fs_, 'authorized_users', o.email), { email: o.email, role: 'OWNER', ownerAccountId: o.account });
        await setDoc(doc(fs_, 'owner_accounts', o.account), { id: o.account, name: o.account });
        await setDoc(doc(fs_, 'owner_summaries', o.account), { ownerAccountId: o.account });
        await setDoc(doc(fs_, 'ledger', `pay-${o.account}`), { ownerAccountId: o.account, type: 'PAYMENT', amountAgorot: 28000 });
        await setDoc(doc(fs_, 'receipts', `rec-${o.account}`), { ownerAccountId: o.account });
        await setDoc(doc(fs_, 'service_calls', `call-${o.account}`), { openedByEmail: o.email, description: 'x' });
      }
      await setDoc(doc(fs_, 'apartments', 'apt-1'), { number: 1, currentOwnerAccountId: OWNER_A.account });
      await setDoc(doc(fs_, 'rates', 'rate-1'), { amountAgorot: 14000 });
      await setDoc(doc(fs_, 'announcements', 'ann-1'), { title: 'x' });
      await setDoc(doc(fs_, 'audit_logs', 'log-1'), { action: 'X' });
      await setDoc(doc(fs_, 'documents', 'doc-shared'), { title: 'פרוטוקול', sharedWithOwners: true });
      await setDoc(doc(fs_, 'documents', 'doc-private'), { title: 'פוליסה', sharedWithOwners: false });
      await setDoc(doc(fs_, 'apartments', 'apt-1', 'ownership_history', 'own-1'), { ownerAccountId: OWNER_A.account });
      await setDoc(doc(fs_, 'no_debt_certificates', 'cert-a'), { ownerAccountId: OWNER_A.account, verificationTokenId: 't1' });
      await setDoc(doc(fs_, 'debt_statements', 'st-a'), { ownerAccountId: OWNER_A.account, verificationTokenId: 't2' });
      for (const c of [...ADMIN_ONLY_READ, ...SERVER_ONLY]) {
        await setDoc(doc(fs_, c, 'probe'), { probe: true });
      }
    });
  });

  after(async () => {
    await env?.cleanup();
  });

  describe('owners read only their own data', () => {
    it('owner A reads own account, summary, ledger entry and receipt', async () => {
      const a = db(OWNER_A);
      await assertSucceeds(getDoc(doc(a, 'owner_accounts', OWNER_A.account)));
      await assertSucceeds(getDoc(doc(a, 'owner_summaries', OWNER_A.account)));
      await assertSucceeds(getDoc(doc(a, 'ledger', `pay-${OWNER_A.account}`)));
      await assertSucceeds(getDoc(doc(a, 'receipts', `rec-${OWNER_A.account}`)));
      await assertSucceeds(getDocs(query(collection(a, 'ledger'), where('ownerAccountId', '==', OWNER_A.account))));
      await assertSucceeds(getDoc(doc(a, 'authorized_users', OWNER_A.email)));
    });

    it("owner A cannot read owner B's data", async () => {
      const a = db(OWNER_A);
      await assertFails(getDoc(doc(a, 'owner_accounts', OWNER_B.account)));
      await assertFails(getDoc(doc(a, 'owner_summaries', OWNER_B.account)));
      await assertFails(getDoc(doc(a, 'ledger', `pay-${OWNER_B.account}`)));
      await assertFails(getDoc(doc(a, 'receipts', `rec-${OWNER_B.account}`)));
      await assertFails(getDocs(query(collection(a, 'ledger'), where('ownerAccountId', '==', OWNER_B.account))));
      await assertFails(getDocs(collection(a, 'ledger')));
      await assertFails(getDocs(collection(a, 'owner_summaries')));
      await assertFails(getDoc(doc(a, 'authorized_users', OWNER_B.email)));
      await assertFails(getDoc(doc(a, 'service_calls', `call-${OWNER_B.account}`)));
      // Even the opener reads calls only through the API (internal notes are removed there).
      await assertFails(getDoc(doc(a, 'service_calls', `call-${OWNER_A.account}`)));
    });

    it('an unverified email gets nothing, even for its own account', async () => {
      const a = db(OWNER_A, false);
      await assertFails(getDoc(doc(a, 'owner_accounts', OWNER_A.account)));
      await assertFails(getDoc(doc(a, 'ledger', `pay-${OWNER_A.account}`)));
      await assertFails(getDoc(doc(a, 'apartments', 'apt-1')));
    });

    it('building members read shared building data; strangers and anonymous users read nothing', async () => {
      const a = db(OWNER_A);
      await assertSucceeds(getDoc(doc(a, 'apartments', 'apt-1')));
      await assertSucceeds(getDoc(doc(a, 'rates', 'rate-1')));
      await assertSucceeds(getDoc(doc(a, 'announcements', 'ann-1')));
      for (const ctx of [db(STRANGER), db(null)]) {
        await assertFails(getDoc(doc(ctx, 'apartments', 'apt-1')));
        await assertFails(getDoc(doc(ctx, 'rates', 'rate-1')));
        await assertFails(getDoc(doc(ctx, 'announcements', 'ann-1')));
        await assertFails(getDoc(doc(ctx, 'service_calls', `call-${OWNER_A.account}`)));
        await assertFails(getDoc(doc(ctx, 'owner_accounts', OWNER_A.account)));
      }
    });
  });

  describe('no client writes to financial collections', () => {
    for (const c of FINANCIAL) {
      it(`${c}: owner and admin cannot write from the browser`, async () => {
        for (const ctx of [db(OWNER_A), db(ADMIN)]) {
          await assertFails(setDoc(doc(ctx, c, 'client-write'), { ownerAccountId: OWNER_A.account, amountAgorot: 1 }));
        }
      });
    }

    it('no client can create admins or authorized users (no self-promotion)', async () => {
      for (const ctx of [db(OWNER_A), db(STRANGER), db(ADMIN)]) {
        await assertFails(setDoc(doc(ctx, 'admins', 'owner-a-uid'), { email: OWNER_A.email }));
        await assertFails(setDoc(doc(ctx, 'authorized_users', 'stranger@example.com'), { role: 'ADMIN' }));
      }
    });

    it('owners cannot write building structure or service calls directly', async () => {
      const a = db(OWNER_A);
      await assertFails(updateDoc(doc(a, 'apartments', 'apt-1'), { number: 99 }));
      await assertFails(updateDoc(doc(a, 'owner_accounts', OWNER_A.account), { name: 'x' }));
      await assertFails(setDoc(doc(a, 'service_calls', 'new-call'), { openedByEmail: OWNER_A.email }));
    });
  });

  describe('admin-only and server-only collections', () => {
    for (const c of ADMIN_ONLY_READ) {
      it(`${c}: admin reads, owner and stranger cannot`, async () => {
        await assertSucceeds(getDoc(doc(db(ADMIN), c, 'probe')));
        await assertFails(getDoc(doc(db(OWNER_A), c, 'probe')));
        await assertFails(getDoc(doc(db(STRANGER), c, 'probe')));
      });
    }

    for (const c of SERVER_ONLY) {
      it(`${c}: closed to every client, including the admin`, async () => {
        await assertFails(getDoc(doc(db(ADMIN), c, 'probe')));
        await assertFails(setDoc(doc(db(ADMIN), c, 'probe'), { x: 1 }));
      });
    }

    it('admin reads all owner accounts and summaries', async () => {
      const admin = db(ADMIN);
      await assertSucceeds(getDocs(collection(admin, 'owner_summaries')));
      await assertSucceeds(getDoc(doc(admin, 'owner_accounts', OWNER_B.account)));
      await assertSucceeds(getDoc(doc(admin, 'ledger', `pay-${OWNER_B.account}`)));
    });

    it('audit logs are immutable, even for the admin', async () => {
      const admin = db(ADMIN);
      await assertFails(updateDoc(doc(admin, 'audit_logs', 'log-1'), { action: 'CHANGED' }));
      await assertFails(deleteDoc(doc(admin, 'audit_logs', 'log-1')));
      // Created only by the server, inside the transaction of the change it records.
      await assertFails(setDoc(doc(admin, 'audit_logs', 'client-log'), { action: 'FORGED' }));
    });
  });

  describe('Stage 11b: no client writes anywhere', () => {
    for (const c of CLIENT_READ_ONLY) {
      it(`${c}: admin, owner and stranger cannot create, change or delete`, async () => {
        for (const ctx of [db(ADMIN), db(OWNER_A), db(STRANGER), db(null)]) {
          await assertFails(setDoc(doc(ctx, c, 'client-write'), { ownerAccountId: OWNER_A.account, sharedCreditBalanceAgorot: 999999 }));
          await assertFails(deleteDoc(doc(ctx, c, 'client-write')));
        }
      });
    }

    it('the owner link of an apartment and the credit balance cannot be changed from a browser', async () => {
      for (const ctx of [db(ADMIN), db(OWNER_A)]) {
        await assertFails(updateDoc(doc(ctx, 'apartments', 'apt-1'), { currentOwnerAccountId: OWNER_B.account }));
        await assertFails(updateDoc(doc(ctx, 'owner_accounts', OWNER_A.account), { sharedCreditBalanceAgorot: 100000 }));
        await assertFails(setDoc(doc(ctx, 'apartments', 'apt-1', 'ownership_history', 'own-2'), { ownerAccountId: OWNER_A.account }));
        await assertFails(setDoc(doc(ctx, 'apartments', 'apt-1', 'occupancy_history', 'occ-2'), { status: 'EMPTY' }));
      }
    });
  });

  describe('Stage 11b: shared documents and verified documents', () => {
    it('a shared document is readable by building members only', async () => {
      await assertSucceeds(getDoc(doc(db(OWNER_A), 'documents', 'doc-shared')));
      await assertSucceeds(getDoc(doc(db(ADMIN), 'documents', 'doc-private')));
      await assertFails(getDoc(doc(db(OWNER_A), 'documents', 'doc-private')));
      // Any Google account can sign in to Firebase Auth: being signed in alone grants nothing.
      await assertFails(getDoc(doc(db(STRANGER), 'documents', 'doc-shared')));
      await assertFails(getDoc(doc(db(null), 'documents', 'doc-shared')));
    });

    it('certificates, statements and receipts are never readable without signing in (the verify page goes through the server)', async () => {
      for (const ctx of [db(null), db(STRANGER)]) {
        await assertFails(getDoc(doc(ctx, 'no_debt_certificates', 'cert-a')));
        await assertFails(getDoc(doc(ctx, 'debt_statements', 'st-a')));
        await assertFails(getDoc(doc(ctx, 'receipts', `rec-${OWNER_A.account}`)));
        await assertFails(getDocs(query(collection(ctx, 'no_debt_certificates'), where('verificationTokenId', '==', 't1'))));
      }
      // Owners get their own certificates and statements only through the scoped server endpoints.
      await assertFails(getDoc(doc(db(OWNER_A), 'no_debt_certificates', 'cert-a')));
      await assertFails(getDoc(doc(db(OWNER_A), 'debt_statements', 'st-a')));
    });

    it("an owner cannot read another owner's ownership history", async () => {
      await assertSucceeds(getDoc(doc(db(OWNER_A), 'apartments', 'apt-1', 'ownership_history', 'own-1')));
      await assertFails(getDoc(doc(db(OWNER_B), 'apartments', 'apt-1', 'ownership_history', 'own-1')));
    });
  });
});
