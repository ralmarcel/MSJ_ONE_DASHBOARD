import test from 'node:test';
import assert from 'node:assert/strict';

import { buildLcrMonitoringData } from './lcr-monitoring.ts';

test('buildLcrMonitoringData groups campaign counts by invoice month and LCR fields', () => {
  const data = buildLcrMonitoringData([
    {
      invoiceDate: new Date('2021-12-13T00:00:00.000Z'),
      isTreated: true,
      dealer: 'Mitra Sejati',
      campaignCode: 'RING-4',
      motor: 'SCOOPY',
    },
    {
      invoiceDate: new Date('2021-12-20T00:00:00.000Z'),
      isTreated: false,
      dealer: 'Mitra Sejati',
      campaignCode: 'RING-4',
      motor: 'SCOOPY',
    },
    {
      invoiceDate: new Date('2022-01-03T00:00:00.000Z'),
      isTreated: false,
      dealer: 'Mitra Sejati',
      campaignCode: 'RING-2',
      motor: 'BEAT',
    },
  ]);

  assert.deepEqual(data.months, ['2021-12', '2022-01']);
  assert.equal(data.rows[1].totalRecords, 2);
  assert.equal(data.rows[1].treatedRecords, 1);
  assert.equal(data.rows[1].pendingRecords, 1);
  assert.deepEqual(data.areaRings, ['RING 2', 'RING 4']);
});

test('buildLcrMonitoringData reports records without invoice dates', () => {
  const data = buildLcrMonitoringData([
    {
      invoiceDate: null,
      isTreated: false,
      dealer: 'Mitra Sejati',
      campaignCode: 'RING-4',
      motor: 'SCOOPY',
    },
  ]);

  assert.equal(data.undatedRecords, 1);
  assert.equal(data.rows.length, 0);
});
