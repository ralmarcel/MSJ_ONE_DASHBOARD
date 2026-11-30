import test from 'node:test';
import assert from 'node:assert/strict';

import { buildLcrHeaderMap, normalizeLcrInvoiceDate, normalizeLcrRow } from './lcr.ts';

test('buildLcrHeaderMap maps LCR fields to canonical names', () => {
  const map = buildLcrHeaderMap([
    'Nomor Mesin',
    'Nomor Rangka',
    'Kode Dealer',
    'Nama Dealer 2',
    'Area Ring',
    'Sudah dilakukan Pengerjaan',
  ]);

  assert.equal(map['nomor mesin'], 'nomor_mesin');
  assert.equal(map['nomor rangka'], 'nomor_rangka');
  assert.equal(map['kode dealer'], 'kode_dealer');
  assert.equal(map['nama dealer 2'], 'nama_dealer_2');
  assert.equal(map['area ring'], 'area_ring');
});

test('normalizeLcrRow retains engine and treatment fields for LCR matching', () => {
  const row = normalizeLcrRow({
    'Nomor Mesin': ' MH1A  1234567 ',
    'Nomor Rangka': ' MHB 7654321 ',
    'Kode Dealer': 'MJS',
    'Nama Dealer 2': 'MJS Manado',
    'Area Ring': 'SULUT',
    'Sudah dilakukan Pengerjaan': 'Sudah LCR',
  });

  assert.equal(row.engineNumber, 'MH1A1234567');
  assert.equal(row.frameNumber, 'MHB7654321');
  assert.equal(row.dealerCode, 'MJS');
  assert.equal(row.operatingDealer, 'MJS Manado');
  assert.equal(row.ring, 'SULUT');
  assert.equal(row.isTreated, true);
  assert.equal(row.treatmentStatus, 'Sudah LCR');
});

test('normalizeLcrRow reads the treatment status from the workbook header', () => {
  const row = normalizeLcrRow({
    'Sudah dilakukan Pengerjaan (Treatment/penggantian)': 'Sudah LCR',
  });

  assert.equal(row.isTreated, true);
  assert.equal(row.treatmentStatus, 'Sudah LCR');
});

test('normalizeLcrRow treats filled work values as done except in-process claim statuses', () => {
  const done = normalizeLcrRow({
    'Sudah dilakukan Pengerjaan (Treatment/penggantian)': 'SUDAH',
    'Hasil Pengecekan': 'LCR TREATMENT SAJA - BEAT',
  });
  assert.equal(done.isTreated, true);
  assert.equal(done.treatmentStatus, 'LCR TREATMENT SAJA - BEAT');

  const typeOnly = normalizeLcrRow({ 'Sudah dilakukan Pengerjaan (Treatment/penggantian)': 'LCR PENGECEKAN & TREATMENT - BEAT' });
  assert.equal(typeOnly.isTreated, true);
  assert.equal(typeOnly.treatmentStatus, 'LCR PENGECEKAN & TREATMENT - BEAT');

  for (const status of ['CREATED', 'APPROVED BY AHM', '']) {
    const pending = normalizeLcrRow({ 'Sudah dilakukan Pengerjaan (Treatment/penggantian)': status });
    assert.equal(pending.isTreated, false, status);
  }
});

test('normalizeLcrInvoiceDate keeps the calendar day of long-form text dates', () => {
  assert.equal(normalizeLcrInvoiceDate('Monday. December 13. 2021')?.toISOString().slice(0, 10), '2021-12-13');
  assert.equal(normalizeLcrInvoiceDate('Wednesday, December 1, 2021')?.toISOString().slice(0, 10), '2021-12-01');
  assert.equal(normalizeLcrInvoiceDate('13/12/2021')?.toISOString().slice(0, 10), '2021-12-13');
});

test('normalizeLcrRow parses the LCR invoice date from Excel values', () => {
  const date = normalizeLcrInvoiceDate('44543');

  assert.equal(date?.toISOString().slice(0, 10), '2021-12-13');
});
