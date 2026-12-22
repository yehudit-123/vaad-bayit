import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import {
  apartmentLabel,
  unitLabel,
  unitsLabel,
  unitLetterOf,
  sortApartments,
  groupByEntrance,
  labelForInternalNumber,
  parseApartmentRef,
  parseFullApartmentRef,
  apartmentMatchesQuery,
  textMentionsApartment,
  findApartmentRefsInText,
  findApartmentByRef,
  findNumberingConflict,
  apartmentLabelsText
} from '../src/domain/apartmentLabel';
import { resolveImportApartmentCell, resolveImportApartmentList } from '../src/domain/importApartments';
import { groupOwnersByEntrance, otherEntrancesNote, labelSourcesOf, entranceHeading } from '../src/domain/entranceGroups';
import { buildDebtorsReport } from '../src/domain/reports';
import { toVisualRtl } from '../src/domain/hebrewBidi';
import { getCompleteSeedDataset } from '../server/lib/seedData';
import {
  buildSampleNoDebtCertificateData,
  buildSampleReceiptData,
  renderNoDebtCertificatePdf,
  renderDebtStatementPdf,
  renderReceiptPdf
} from '../server/lib/pdf/documentTemplates';
import adminApartmentDetailsRouter from '../server/routes/adminApartmentDetails';
import { adminDb } from '../server/lib/firebase';
import {
  ADMIN_USER,
  invokeRouter,
  seedSyntheticOwner,
  setupQaHarness,
  teardownQaHarness
} from './helpers/qaHarness';

/** A unit part shown in the wrong order: "1a" instead of "a1". */
const REVERSED_UNIT = /(?<![A-Za-z0-9])\d{1,2}[ab](?![A-Za-z0-9])/;

/**
 * In visual (left-to-right) order a label "ב׳-a3" must be drawn as "a3-׳ב": read right to left
 * that is entrance, hyphen, then "a3". Returns the unit parts that are NOT followed by "-׳<entrance>"
 * (a hyphen that jumped to the edge, or a lost separator).
 */
function misplacedUnitLabels(visual: string): string[] {
  const out: string[] = [];
  for (const m of visual.matchAll(/(?<![A-Za-z0-9])[ab]\d{1,2}(?![A-Za-z0-9])/g)) {
    const after = visual.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 3);
    if (!/^-׳[אבג]$/.test(after)) out.push(`${m[0]}${after}`);
  }
  return out;
}

describe('Apartment numbering per entrance: shared label function', () => {
  it('1. builds "א׳-1" for an apartment and "א׳-a1" / "א׳-b1" for split units', () => {
    assert.equal(apartmentLabel({ entrance: 'א', entranceNumber: 1, apartmentNumber: 1 }), 'א׳-1');
    assert.equal(apartmentLabel({ entrance: 'א', entranceNumber: 1, apartmentNumber: 1 }, 'a'), 'א׳-a1');
    assert.equal(apartmentLabel({ entrance: 'א', entranceNumber: 1, apartmentNumber: 1 }, 'b'), 'א׳-b1');
    const split = { entrance: 'ב' as const, entranceNumber: 3, apartmentNumber: 9, units: [{ id: 'unit-1' }, { id: 'unit-2' }] };
    assert.equal(unitLabel(split, split.units[0], 0), 'ב׳-a3');
    assert.equal(unitLabel(split, split.units[1], 1), 'ב׳-b3');
    assert.equal(unitsLabel(split), 'ב׳-a3, ב׳-b3');
  });

  it('2. unit letters: stored letter first, then unit id, then position', () => {
    assert.equal(unitLetterOf({ letter: 'b', id: 'unit-1' }, 0), 'b');
    assert.equal(unitLetterOf({ id: 'unit-2' }, 0), 'b');
    assert.equal(unitLetterOf({ id: 'x' }, 0), 'a');
    assert.equal(unitLetterOf({ id: 'y' }, 1), 'b');
  });

  it('3. falls back to the original layout when entranceNumber is missing (א 1-6, ב 7-12, ג 13-21)', () => {
    assert.equal(apartmentLabel({ apartmentNumber: 1 }), 'א׳-1');
    assert.equal(apartmentLabel({ apartmentNumber: 7 }), 'ב׳-1');
    assert.equal(apartmentLabel({ apartmentNumber: 9, entrance: 'ב' }), 'ב׳-3');
    assert.equal(apartmentLabel({ apartmentNumber: 13 }), 'ג׳-1');
    assert.equal(labelForInternalNumber(21), 'ג׳-9');
    assert.equal(apartmentLabelsText({ apartmentNumbers: [14, 2] }), 'א׳-2, ג׳-2');
    assert.equal(apartmentLabelsText({ apartmentLabels: ['ב׳-4'], apartmentNumbers: [1] }), 'ב׳-4');
  });

  it('4. sorts by entrance, then number, and groups by entrance', () => {
    const list = [
      { id: 'x', entrance: 'ג' as const, entranceNumber: 2, apartmentNumber: 14 },
      { id: 'y', entrance: 'א' as const, entranceNumber: 10, apartmentNumber: 3 },
      { id: 'z', entrance: 'א' as const, entranceNumber: 2, apartmentNumber: 20 },
      { id: 'w', entrance: 'ב' as const, entranceNumber: 1, apartmentNumber: 1 }
    ];
    assert.deepEqual(sortApartments(list).map((a) => a.id), ['z', 'y', 'w', 'x']);
    const groups = groupByEntrance(list);
    assert.deepEqual(groups.map((g) => g.entrance), ['א', 'ב', 'ג']);
    assert.deepEqual(groups[0].apartments.map((a) => a.id), ['z', 'y']);
  });
});

describe('Apartment numbering per entrance: search and parsing', () => {
  it('5. accepts "א1", "א 1", "א׳ 1", "א\' 1", "א-1", "א׳-1", "כניסה א דירה 1"', () => {
    for (const text of ['א1', 'א 1', 'א׳ 1', "א' 1", 'א-1', 'א׳-1', 'א׳ - 1', 'כניסה א דירה 1', ' א׳1 ']) {
      assert.deepEqual(parseApartmentRef(text), { entrance: 'א', number: 1 }, text);
    }
  });

  it('6. accepts unit letters: "a1", "א-a1", "א׳-a1", "ב׳-b3", the older "1a", and a reversed copy "b3ב"', () => {
    assert.deepEqual(parseApartmentRef('a1'), { number: 1, unitLetter: 'a' });
    assert.deepEqual(parseApartmentRef('A1'), { number: 1, unitLetter: 'a' });
    assert.deepEqual(parseApartmentRef('א-a1'), { entrance: 'א', number: 1, unitLetter: 'a' });
    assert.deepEqual(parseApartmentRef('א׳-a1'), { entrance: 'א', number: 1, unitLetter: 'a' });
    assert.deepEqual(parseApartmentRef('ב׳-b3'), { entrance: 'ב', number: 3, unitLetter: 'b' });
    assert.deepEqual(parseApartmentRef('1a'), { number: 1, unitLetter: 'a' });
    assert.deepEqual(parseApartmentRef('א1a'), { entrance: 'א', number: 1, unitLetter: 'a' });
    assert.deepEqual(parseApartmentRef('b3ב'), { entrance: 'ב', number: 3, unitLetter: 'b' });
  });

  it('7. returns null for text that is not an apartment reference', () => {
    for (const text of ['', 'כהן', 'ד1', '123', '1c', 'c1', 'א1x', 'a1b']) {
      assert.equal(parseApartmentRef(text), null, text);
    }
    assert.equal(parseFullApartmentRef('7'), null, 'a plain number has no entrance');
  });

  it('8. matches apartments in lists; a unit letter matches only split apartments', () => {
    const a1 = { entrance: 'א' as const, entranceNumber: 1, apartmentNumber: 1, isSplit: false };
    const b3 = { entrance: 'ב' as const, entranceNumber: 3, apartmentNumber: 9, isSplit: true };
    assert.equal(apartmentMatchesQuery(a1, 'א1'), true);
    assert.equal(apartmentMatchesQuery(a1, 'ב1'), false);
    assert.equal(apartmentMatchesQuery(a1, '1'), true);
    assert.equal(apartmentMatchesQuery(a1, 'א-1'), true);
    assert.equal(apartmentMatchesQuery(a1, 'a1'), false);
    assert.equal(apartmentMatchesQuery(b3, 'a3'), true);
    assert.equal(apartmentMatchesQuery(b3, 'ב-a3'), true);
    assert.equal(apartmentMatchesQuery(b3, 'כהן'), null);
    assert.equal(findApartmentByRef([a1, b3], parseApartmentRef('ב 3')), b3);
    assert.equal(findApartmentByRef([a1, b3], parseApartmentRef('3')), undefined, 'no entrance, no unique match');
  });

  it('9. finds labels in free text without matching longer numbers', () => {
    assert.equal(textMentionsApartment('קבלה · דירה א׳-1', 'א1'), true);
    assert.equal(textMentionsApartment('דירה א׳-a1', 'א 1'), true);
    assert.equal(textMentionsApartment('דירה א׳-12', 'א1'), false);
    assert.equal(textMentionsApartment('דירה א׳-b1', 'a1'), false);
    assert.equal(textMentionsApartment('דירה א׳-a1', 'א-a1'), true);
    assert.equal(textMentionsApartment('דירה ב׳-1', 'א1'), false);
    assert.equal(textMentionsApartment('כל טקסט', 'כהן'), null);
  });

  it('10. bank descriptions: finds "א׳-1", "א-1", "ב׳-a3", "כניסה ג דירה 8"; ignores a bare "דירה 7" and dates', () => {
    assert.deepEqual(findApartmentRefsInText('העברה ועד בית א׳-1'), [{ entrance: 'א', number: 1 }]);
    assert.deepEqual(findApartmentRefsInText('ועד א-2 לוי'), [{ entrance: 'א', number: 2 }]);
    assert.deepEqual(findApartmentRefsInText('תשלום ב׳-a3 כהן'), [{ entrance: 'ב', number: 3, unitLetter: 'a' }]);
    assert.deepEqual(findApartmentRefsInText('תשלום בb3'), [{ entrance: 'ב', number: 3, unitLetter: 'b' }]);
    assert.deepEqual(findApartmentRefsInText('כניסה ג דירה 8'), [{ entrance: 'ג', number: 8 }]);
    assert.deepEqual(findApartmentRefsInText("ועד א' 4"), [{ entrance: 'א', number: 4 }]);
    assert.deepEqual(findApartmentRefsInText('ועד בית דירה 7'), []);
    assert.deepEqual(findApartmentRefsInText('תשלום ב-12/05/2026'), []);
  });

  it('11. numbers are unique within an entrance', () => {
    const list = [
      { id: 'apt-1', entrance: 'א' as const, entranceNumber: 1, apartmentNumber: 1 },
      { id: 'apt-7', entrance: 'ב' as const, entranceNumber: 1, apartmentNumber: 7 }
    ];
    assert.equal(findNumberingConflict(list, { id: 'apt-7', entrance: 'א', entranceNumber: 1 })?.id, 'apt-1');
    assert.equal(findNumberingConflict(list, { id: 'apt-7', entrance: 'ב', entranceNumber: 1 }), undefined, 'own number');
    assert.equal(findNumberingConflict(list, { id: 'apt-7', entrance: 'א', entranceNumber: 2 }), undefined);
  });

  it('12. Excel import resolves labels to internal apartment numbers and refuses plain numbers', () => {
    assert.deepEqual(resolveImportApartmentCell('א׳-1'), { apartmentNumber: 1, label: 'א׳-1' });
    assert.deepEqual(resolveImportApartmentCell('ב׳-a3'), { apartmentNumber: 9, unitLetter: 'a', label: 'ב׳-a3' });
    assert.deepEqual(resolveImportApartmentCell('ב-b3'), { apartmentNumber: 9, unitLetter: 'b', label: 'ב׳-b3' });
    assert.deepEqual(resolveImportApartmentCell('ג 9'), { apartmentNumber: 21, label: 'ג׳-9' });
    assert.equal(resolveImportApartmentCell('7'), null);
    assert.equal(resolveImportApartmentCell('א׳-7'), null, 'entrance א has 6 apartments');
    const custom = [{ apartmentNumber: 3, entrance: 'ב' as const, entranceNumber: 10 }];
    assert.equal(resolveImportApartmentCell('ב 10', custom)?.apartmentNumber, 3);
    const list = resolveImportApartmentList('א׳-3, ג8, שגוי');
    assert.deepEqual(list.apartments.map((a) => a.apartmentNumber), [3, 20]);
    assert.deepEqual(list.invalid, ['שגוי']);
  });

  it('13. demo seed: א 1-6, ב 1-6, ג 1-9, split apartments with a/b units', () => {
    const { apartments } = getCompleteSeedDataset('admin@example.com');
    const labels = sortApartments(apartments).map((a: any) => apartmentLabel(a));
    assert.equal(apartments.length, 21);
    assert.deepEqual(
      labels,
      [
        ...[1, 2, 3, 4, 5, 6].map((n) => `א׳-${n}`),
        ...[1, 2, 3, 4, 5, 6].map((n) => `ב׳-${n}`),
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `ג׳-${n}`)
      ]
    );
    const splitUnits = apartments
      .filter((a: any) => a.isSplit)
      .map((a: any) => a.units.map((u: any) => `${u.letter}:${u.name}`).join('|'));
    assert.deepEqual(splitUnits.sort(), [
      'a:ב׳-a3|b:ב׳-b3',
      'a:ב׳-a5|b:ב׳-b5',
      'a:ג׳-a2|b:ג׳-b2',
      'a:ג׳-a8|b:ג׳-b8'
    ].sort());
  });
});

describe('Apartment numbering per entrance: separation by entrance', () => {
  const apts = [
    { id: 'apt-1', apartmentNumber: 1, entrance: 'א' as const, entranceNumber: 1 },
    { id: 'apt-2', apartmentNumber: 2, entrance: 'א' as const, entranceNumber: 2 },
    { id: 'apt-9', apartmentNumber: 9, entrance: 'ב' as const, entranceNumber: 3 },
    { id: 'apt-20', apartmentNumber: 20, entrance: 'ג' as const, entranceNumber: 8 }
  ];
  const byId = new Map(apts.map((a) => [a.id, a]));

  it('17. owners are grouped by entrance; an owner in two entrances appears in each, with a note', () => {
    const owners = [
      { id: 'cohen', name: 'כהן', apartmentIds: ['apt-9', 'apt-20'] },
      { id: 'levi', name: 'לוי', apartmentIds: ['apt-2'] },
      { id: 'katz', name: 'כץ', apartmentIds: ['apt-1'] },
      { id: 'new', name: 'חדש', apartmentIds: [] as string[] }
    ];
    const { groups, withoutApartments } = groupOwnersByEntrance(owners, (o) => o.apartmentIds.map((id) => byId.get(id)!));
    assert.deepEqual(
      groups.map((g) => [g.entrance, g.items.map((it) => it.owner.id)]),
      [['א', ['katz', 'levi']], ['ב', ['cohen']], ['ג', ['cohen']]]
    );
    assert.deepEqual(groups[1].items[0].apartments.map((a) => a.id), ['apt-9']);
    assert.equal(otherEntrancesNote(groups[1].items[0].otherEntrances), 'גם בכניסה ג׳');
    assert.equal(otherEntrancesNote(['ב', 'ג']), 'גם בכניסות ב׳, ג׳');
    assert.equal(otherEntrancesNote([]), '');
    assert.deepEqual(withoutApartments.map((o) => o.id), ['new']);
    assert.equal(entranceHeading('א'), 'כניסה א׳');
    assert.deepEqual(labelSourcesOf({ apartmentLabels: ['ב׳-3', 'ג׳-8'] }), [
      { entrance: 'ב', entranceNumber: 3 },
      { entrance: 'ג', entranceNumber: 8 }
    ]);
    assert.deepEqual(labelSourcesOf({ apartmentNumbers: [14] }), [{ apartmentNumber: 14 }]);
  });

  it('18. debtors report: a section per entrance; a two-entrance owner is split by apartment, totals unchanged', () => {
    const summary = (id: string, name: string, parts: Array<[string, number]>) => ({
      ownerAccountId: id,
      ownerName: name,
      apartmentIds: parts.map(([a]) => a),
      apartmentNumbers: parts.map(([a]) => byId.get(a)!.apartmentNumber),
      totalDebtAgorot: parts.reduce((t, [, d]) => t + d, 0),
      pendingStandingOrderDebtAgorot: 0,
      coveredUntilMonth: null,
      apartmentsBreakdown: parts.map(([a, d]) => ({ apartmentId: a, apartmentNumber: byId.get(a)!.apartmentNumber, entrance: byId.get(a)!.entrance, debtAgorot: d, pendingStandingOrderDebtAgorot: 0 })),
      monthStatusesByYear: {}
    }) as any;
    const report = buildDebtorsReport(
      [summary('cohen', 'כהן', [['apt-9', 14000], ['apt-20', 28000]]), summary('levi', 'לוי', [['apt-2', 7000]])],
      apts as any,
      {},
      '2026-12'
    );
    assert.equal(report.totals.arrearsAgorot, 49000);
    assert.deepEqual(
      report.byEntrance.map((g) => [g.entrance, g.arrears.map((r) => [r.ownerAccountId, r.apartmentLabels.join(','), r.arrearsAgorot]), g.totals.arrearsAgorot]),
      [
        ['א', [['levi', 'א׳-2', 7000]], 7000],
        ['ב', [['cohen', 'ב׳-3', 14000]], 14000],
        ['ג', [['cohen', 'ג׳-8', 28000]], 28000]
      ]
    );
    assert.deepEqual(report.byEntrance[1].arrears[0].otherEntrances, ['ג']);
    assert.equal(report.byEntrance.reduce((t, g) => t + g.totals.arrearsAgorot, 0), report.totals.arrearsAgorot);
  });
});

describe('Apartment numbering per entrance: RTL in PDFs', () => {
  it('19. bidi: right to left the label reads entrance, hyphen, then "a1"', () => {
    assert.equal(toVisualRtl('דירה א׳-a1'), 'a1-׳א הריד');
    assert.equal(toVisualRtl('א׳-1'), '1-׳א');
    assert.equal(toVisualRtl('דירות א׳-1, ג׳-8'), '8-׳ג ,1-׳א תוריד');
    const units = toVisualRtl('יחידות ב׳-a3, ב׳-b3 (דירה מפוצלת)');
    assert.ok(units.includes('a3-׳ב') && units.includes('b3-׳ב'), units);
    assert.ok(!REVERSED_UNIT.test(units), units);
    assert.deepEqual(misplacedUnitLabels(units), []);
    assert.deepEqual(misplacedUnitLabels(toVisualRtl('לדירה ג׳-b12 (קומה 3)')), []);
  });

  /** Renders a PDF while recording every string drawn by pdfkit (the visual, already reordered text). */
  async function drawnStrings(render: () => Promise<Buffer>): Promise<string[]> {
    const proto = (PDFDocument as any).prototype;
    const original = proto.text;
    const drawn: string[] = [];
    proto.text = function (this: any, text: unknown, ...rest: unknown[]) {
      if (typeof text === 'string') drawn.push(text);
      return original.call(this, text, ...rest);
    };
    try {
      const buf = await render();
      assert.ok(buf.length > 1000);
    } finally {
      proto.text = original;
    }
    return drawn;
  }

  const building = { buildingName: 'בניין לדוגמה', buildingAddress: 'רחוב לדוגמה 1, עיר לדוגמה', bankName: 'מזרחי טפחות' };

  it('20. no-debt certificate: unit labels drawn as "a3-׳ב" (entrance, hyphen, a3), never "3a"', async () => {
    const data = buildSampleNoDebtCertificateData(building, 'http://localhost:3000');
    const drawn = await drawnStrings(() => renderNoDebtCertificatePdf(data));
    const all = drawn.join('\n');
    assert.ok(all.includes('3-׳ב'), 'apartment label ב׳-3 in visual order');
    assert.ok(all.includes('a3-׳ב') && all.includes('b3-׳ב'), 'unit labels present in visual order');
    assert.ok(!drawn.some((s) => REVERSED_UNIT.test(s)), drawn.filter((s) => REVERSED_UNIT.test(s)).join(' | '));
    assert.deepEqual(drawn.flatMap(misplacedUnitLabels), []);
  });

  it('21. debt statement and receipt: labels with unit letters keep their order', async () => {
    const statement = await drawnStrings(() =>
      renderDebtStatementPdf({
        building,
        statementNumber: 'DEBT-2026-00001',
        issueDateIso: '2026-12-01',
        asOfDateIso: '2026-12-01',
        apartmentNumber: 20,
        entrance: 'ג',
        entranceNumber: 8,
        floor: 4,
        unitsLabel: 'יחידות ג׳-a8, ג׳-b8 (דירה מפוצלת)',
        ownerName: 'משפחת לוי',
        totalDebtAgorot: 28000,
        rows: [
          { month: '2026-11', requiredAgorot: 28000, paidAgorot: 0, remainingAgorot: 28000, specialChargesAgorot: 0, status: 'ARREARS' }
        ],
        bankName: 'מזרחי טפחות',
        onlinePaymentAvailable: false,
        verificationUrl: 'http://localhost:3000/verify/TEST'
      })
    );
    const all = statement.join('\n');
    assert.ok(all.includes('8-׳ג'), 'apartment label ג׳-8');
    assert.ok(all.includes('a8-׳ג') && all.includes('b8-׳ג'));
    assert.ok(!statement.some((s) => REVERSED_UNIT.test(s)));
    assert.deepEqual(statement.flatMap(misplacedUnitLabels), []);

    const receipt = await drawnStrings(() => renderReceiptPdf(buildSampleReceiptData(building, 'http://localhost:3000')));
    assert.ok(receipt.join('\n').includes('a3-׳ב'));
    assert.ok(!receipt.some((s) => REVERSED_UNIT.test(s)), receipt.filter((s) => REVERSED_UNIT.test(s)).join(' | '));
    assert.deepEqual(receipt.flatMap(misplacedUnitLabels), []);
  });
});

describe('Apartment numbering per entrance: editing in the building screen (server)', () => {
  before(setupQaHarness);
  after(teardownQaHarness);

  it('22. refuses a duplicate number within the entrance; a valid change updates units and the owner summary', async () => {
    await seedSyntheticOwner({
      ownerId: 'owner-numbering',
      ownerName: 'בעלים לבדיקת מספור',
      email: 'numbering@example.com',
      apartments: [
        { aptId: 'apt-num-1', aptNum: 1, ownershipStartDate: '2026-01-01' },
        { aptId: 'apt-num-2', aptNum: 2, isSplit: true, ownershipStartDate: '2026-01-01' }
      ]
    });

    const dup = await invokeRouter(adminApartmentDetailsRouter, {
      method: 'POST',
      urlPath: '/admin/apartments/apt-num-2/details',
      body: { entrance: 'א', entranceNumber: 1, floor: 1, notes: '' },
      buildingUser: ADMIN_USER
    });
    assert.equal(dup.status, 409, JSON.stringify(dup.body));
    assert.match(dup.body.error, /בכניסה א׳ כבר יש דירה מספר 1/);

    const bad = await invokeRouter(adminApartmentDetailsRouter, {
      method: 'POST',
      urlPath: '/admin/apartments/apt-num-2/details',
      body: { entrance: 'ד', entranceNumber: 1, floor: 1 },
      buildingUser: ADMIN_USER
    });
    assert.equal(bad.status, 400);

    const ok = await invokeRouter(adminApartmentDetailsRouter, {
      method: 'POST',
      urlPath: '/admin/apartments/apt-num-2/details',
      body: { entrance: 'ב', entranceNumber: 4, floor: 2, notes: 'בדיקה' },
      buildingUser: ADMIN_USER
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.apartment.apartmentNumber, 2, 'internal number unchanged');

    const apt = (await adminDb.collection('apartments').doc('apt-num-2').get()).data() as any;
    assert.equal(apt.entrance, 'ב');
    assert.equal(apt.entranceNumber, 4);
    assert.deepEqual(apt.units.map((u: any) => `${u.letter}:${u.name}`), ['a:ב׳-a4', 'b:ב׳-b4']);

    const summary = (await adminDb.collection('owner_summaries').doc('owner-numbering').get()).data() as any;
    assert.deepEqual(summary.apartmentLabels, ['א׳-1', 'ב׳-4']);

    const audits = await adminDb.collection('audit_logs').where('entityId', '==', 'apt-num-2').get();
    assert.ok(audits.docs.some((d: any) => /א׳-2 ← ב׳-4/.test(d.data().details)));
  });
});
