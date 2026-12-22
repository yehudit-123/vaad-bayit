/**
 * Faithful in-memory Firestore Admin SDK + Cloud Storage harness for automated tests.
 * Allows running real Express routers, summaryService, and verifiedDocsService
 * with ZERO live Firestore reads/writes and ZERO changes to server/lib/firebase.ts.
 */

type WhereOp = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'not-in' | 'array-contains';

interface FilterClause {
  field: string;
  op: WhereOp;
  value: any;
}

interface OrderClause {
  field: string;
  direction: 'asc' | 'desc';
}

function deepClone<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof Date) return new Date(val.getTime()) as unknown as T;
  if (Buffer.isBuffer(val)) return Buffer.from(val) as unknown as T;
  if (Array.isArray(val)) return val.map((item) => deepClone(item)) as unknown as T;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = deepClone(v);
  }
  return out as T;
}

function getFieldValue(obj: Record<string, any>, fieldPath: string): any {
  const parts = fieldPath.split('.');
  let cur: any = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

function setFieldPath(obj: Record<string, any>, fieldPath: string, value: any) {
  const parts = fieldPath.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== 'object') cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
}

function applyFieldTransform(existing: any, incoming: any): any {
  if (!incoming || typeof incoming !== 'object') return deepClone(incoming);
  const ctorName = incoming.constructor?.name || '';
  if (ctorName === 'ArrayUnionTransform' && Array.isArray(incoming.elements)) {
    const base = Array.isArray(existing) ? deepClone(existing) : [];
    for (const el of incoming.elements) {
      if (!base.some((b: any) => JSON.stringify(b) === JSON.stringify(el))) {
        base.push(deepClone(el));
      }
    }
    return base;
  }
  if (ctorName === 'NumericIncrementTransform' && typeof incoming.operand === 'number') {
    return (typeof existing === 'number' ? existing : 0) + incoming.operand;
  }
  if (ctorName === 'ServerTimestampTransform') {
    return new Date().toISOString();
  }
  if (ctorName === 'DeleteTransform') {
    return undefined;
  }
  return deepClone(incoming);
}

function mergeDocData(existing: Record<string, any> | undefined, incoming: Record<string, any>, merge: boolean): Record<string, any> {
  const base = merge && existing ? deepClone(existing) : {};
  for (const [k, v] of Object.entries(incoming)) {
    const nextVal = applyFieldTransform(base[k], v);
    if (nextVal === undefined) {
      delete base[k];
    } else if (k.includes('.')) {
      setFieldPath(base, k, nextVal);
    } else {
      base[k] = nextVal;
    }
  }
  return base;
}

function compareValues(a: any, b: any): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

function matchesFilter(data: Record<string, any>, clause: FilterClause): boolean {
  const val = getFieldValue(data, clause.field);
  switch (clause.op) {
    case '==':
      return val === clause.value;
    case '!=':
      return val !== clause.value;
    case '<':
      return val !== undefined && val !== null && compareValues(val, clause.value) < 0;
    case '<=':
      return val !== undefined && val !== null && compareValues(val, clause.value) <= 0;
    case '>':
      return val !== undefined && val !== null && compareValues(val, clause.value) > 0;
    case '>=':
      return val !== undefined && val !== null && compareValues(val, clause.value) >= 0;
    case 'in':
      return Array.isArray(clause.value) && clause.value.includes(val);
    case 'not-in':
      return Array.isArray(clause.value) && !clause.value.includes(val);
    case 'array-contains':
      return Array.isArray(val) && val.includes(clause.value);
    default:
      return false;
  }
}

export class InMemoryFirestore {
  // collectionPath -> Map<docId, data>
  public collections = new Map<string, Map<string, Record<string, any>>>();
  private autoIdSeq = 0;

  public reset() {
    this.collections.clear();
    this.autoIdSeq = 0;
  }

  private getColMap(colPath: string): Map<string, Record<string, any>> {
    let m = this.collections.get(colPath);
    if (!m) {
      m = new Map();
      this.collections.set(colPath, m);
    }
    return m;
  }

  private readDoc(colPath: string, docId: string): Record<string, any> | undefined {
    const m = this.collections.get(colPath);
    if (!m) return undefined;
    const raw = m.get(docId);
    return raw ? deepClone(raw) : undefined;
  }

  private writeDoc(colPath: string, docId: string, data: Record<string, any>, merge: boolean) {
    const m = this.getColMap(colPath);
    const existing = m.get(docId);
    m.set(docId, mergeDocData(existing, data, merge));
  }

  private deleteDoc(colPath: string, docId: string) {
    const m = this.collections.get(colPath);
    if (m) m.delete(docId);
  }

  public makeDocRef(colPath: string, docId: string): any {
    const self = this;
    const ref: any = {
      id: docId,
      path: `${colPath}/${docId}`,
      _colPath: colPath,
      _docId: docId,
      collection(subName: string) {
        return self.makeCollectionRef(`${colPath}/${docId}/${subName}`);
      },
      async get() {
        const data = self.readDoc(colPath, docId);
        return {
          id: docId,
          ref,
          exists: data !== undefined,
          data: () => (data !== undefined ? deepClone(data) : undefined)
        };
      },
      async set(data: Record<string, any>, opts?: { merge?: boolean }) {
        self.writeDoc(colPath, docId, data, Boolean(opts?.merge));
      },
      async update(data: Record<string, any>) {
        const existing = self.readDoc(colPath, docId);
        if (!existing) {
          throw new Error(`NOT_FOUND: No document to update: ${colPath}/${docId}`);
        }
        self.writeDoc(colPath, docId, data, true);
      },
      async delete() {
        self.deleteDoc(colPath, docId);
      }
    };
    return ref;
  }

  private executeQuery(
    colPath: string,
    filters: FilterClause[],
    orders: OrderClause[],
    limitCount?: number,
    startAfterSnap?: any
  ) {
    const m = this.collections.get(colPath);
    let entries: Array<{ id: string; data: Record<string, any> }> = [];
    if (m) {
      for (const [id, raw] of m.entries()) {
        if (filters.every((f) => matchesFilter(raw, f))) {
          entries.push({ id, data: deepClone(raw) });
        }
      }
    }

    if (orders.length > 0) {
      entries.sort((a, b) => {
        for (const o of orders) {
          const av = o.field === '__name__' ? a.id : getFieldValue(a.data, o.field);
          const bv = o.field === '__name__' ? b.id : getFieldValue(b.data, o.field);
          const cmp = compareValues(av, bv);
          if (cmp !== 0) return o.direction === 'desc' ? -cmp : cmp;
        }
        return a.id.localeCompare(b.id);
      });
    }

    if (startAfterSnap) {
      const idx = entries.findIndex((e) => e.id === startAfterSnap.id);
      if (idx >= 0) {
        entries = entries.slice(idx + 1);
      }
    }

    if (typeof limitCount === 'number' && limitCount >= 0) {
      entries = entries.slice(0, limitCount);
    }

    const docs = entries.map((e) => {
      const ref = this.makeDocRef(colPath, e.id);
      return {
        id: e.id,
        ref,
        exists: true,
        data: () => deepClone(e.data)
      };
    });

    return {
      docs,
      size: docs.length,
      empty: docs.length === 0,
      forEach: (cb: (doc: any) => void) => docs.forEach(cb)
    };
  }

  private makeQuery(
    colPath: string,
    filters: FilterClause[] = [],
    orders: OrderClause[] = [],
    limitCount?: number,
    startAfterSnap?: any
  ): any {
    const self = this;
    return {
      _isQuery: true,
      where(field: string, op: WhereOp, value: any) {
        return self.makeQuery(colPath, [...filters, { field, op, value }], orders, limitCount, startAfterSnap);
      },
      orderBy(field: string, direction: 'asc' | 'desc' = 'asc') {
        return self.makeQuery(colPath, filters, [...orders, { field, direction }], limitCount, startAfterSnap);
      },
      limit(n: number) {
        return self.makeQuery(colPath, filters, orders, n, startAfterSnap);
      },
      startAfter(snap: any) {
        return self.makeQuery(colPath, filters, orders, limitCount, snap);
      },
      async get() {
        return self.executeQuery(colPath, filters, orders, limitCount, startAfterSnap);
      }
    };
  }

  public makeCollectionRef(colPath: string): any {
    const self = this;
    const baseQuery = this.makeQuery(colPath);
    return {
      ...baseQuery,
      id: colPath.split('/').pop(),
      path: colPath,
      doc(docId?: string) {
        const id = docId || `auto_${++self.autoIdSeq}_${Math.random().toString(36).slice(2, 8)}`;
        return self.makeDocRef(colPath, id);
      },
      async add(data: Record<string, any>) {
        const ref = this.doc();
        await ref.set(data);
        return ref;
      }
    };
  }

  public collection(colPath: string) {
    return this.makeCollectionRef(colPath);
  }

  public async getAll(...refs: any[]) {
    return Promise.all(refs.map((r) => r.get()));
  }

  public batch() {
    const self = this;
    const ops: Array<() => void> = [];
    const b: any = {
      set(ref: any, data: Record<string, any>, opts?: { merge?: boolean }) {
        ops.push(() => self.writeDoc(ref._colPath, ref._docId, data, Boolean(opts?.merge)));
        return b;
      },
      update(ref: any, data: Record<string, any>) {
        ops.push(() => {
          const existing = self.readDoc(ref._colPath, ref._docId);
          if (!existing) {
            throw new Error(`NOT_FOUND: No document to update: ${ref.path}`);
          }
          self.writeDoc(ref._colPath, ref._docId, data, true);
        });
        return b;
      },
      delete(ref: any) {
        ops.push(() => self.deleteDoc(ref._colPath, ref._docId));
        return b;
      },
      async commit() {
        for (const op of ops) op();
        ops.length = 0;
      }
    };
    return b;
  }

  public async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    const self = this;
    const pendingOps: Array<() => void> = [];
    const tx: any = {
      async get(refOrQuery: any) {
        return refOrQuery.get();
      },
      set(ref: any, data: Record<string, any>, opts?: { merge?: boolean }) {
        pendingOps.push(() => self.writeDoc(ref._colPath, ref._docId, data, Boolean(opts?.merge)));
        return tx;
      },
      update(ref: any, data: Record<string, any>) {
        pendingOps.push(() => {
          const existing = self.readDoc(ref._colPath, ref._docId);
          if (!existing) {
            throw new Error(`NOT_FOUND: No document to update: ${ref.path}`);
          }
          self.writeDoc(ref._colPath, ref._docId, data, true);
        });
        return tx;
      },
      delete(ref: any) {
        pendingOps.push(() => self.deleteDoc(ref._colPath, ref._docId));
        return tx;
      }
    };

    const result = await fn(tx);
    for (const op of pendingOps) op();
    return result;
  }
}

export class InMemoryStorageBucket {
  public files = new Map<string, Buffer>();

  public reset() {
    this.files.clear();
  }

  public file(filePath: string) {
    const self = this;
    return {
      name: filePath,
      async save(content: Buffer | string) {
        const buf = Buffer.isBuffer(content) ? Buffer.from(content) : Buffer.from(String(content), 'utf8');
        self.files.set(filePath, buf);
      },
      async exists(): Promise<[boolean]> {
        return [self.files.has(filePath)];
      },
      async download(): Promise<[Buffer]> {
        const buf = self.files.get(filePath);
        if (!buf) {
          const err: any = new Error(`No such object: ${filePath}`);
          err.code = 404;
          throw err;
        }
        return [Buffer.from(buf)];
      },
      async delete() {
        self.files.delete(filePath);
      }
    };
  }
}

/**
 * Patches adminDb and storageBucket in-process for automated tests without touching
 * server/lib/firebase.ts or making any live network/Firestore calls.
 */
export function patchFirebaseForTests(adminDbTarget: any, storageBucketTarget: any) {
  const memDb = new InMemoryFirestore();
  const memStorage = new InMemoryStorageBucket();

  const origDbMethods = {
    collection: adminDbTarget.collection,
    batch: adminDbTarget.batch,
    runTransaction: adminDbTarget.runTransaction,
    getAll: adminDbTarget.getAll
  };
  const origBucketFile = storageBucketTarget.file;

  adminDbTarget.collection = (colPath: string) => memDb.collection(colPath);
  adminDbTarget.batch = () => memDb.batch();
  adminDbTarget.runTransaction = <T>(fn: (tx: any) => Promise<T>) => memDb.runTransaction(fn);
  adminDbTarget.getAll = (...refs: any[]) => memDb.getAll(...refs);
  storageBucketTarget.file = (filePath: string) => memStorage.file(filePath);

  return {
    memDb,
    memStorage,
    reset() {
      memDb.reset();
      memStorage.reset();
    },
    restore() {
      adminDbTarget.collection = origDbMethods.collection;
      adminDbTarget.batch = origDbMethods.batch;
      adminDbTarget.runTransaction = origDbMethods.runTransaction;
      adminDbTarget.getAll = origDbMethods.getAll;
      storageBucketTarget.file = origBucketFile;
    }
  };
}
