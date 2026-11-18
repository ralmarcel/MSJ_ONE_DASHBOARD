import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeH1Row, buildH1HeaderMap, hasH1NumericOverflow } from './h1.ts';

test('buildH1HeaderMap maps Indonesian header names to canonical fields', () => {
  const map = buildH1HeaderMap([
    'No',
    'Kode Dealer',
    'Tanggal Faktur',
    'Nama Konsumen',
    'No KTP',
    'No KTP / NPWP',
    'No HP',
    'Nomor Mesin',
    'Nomor Rangka',
  ]);

  assert.equal(map['no'], 'no');
  assert.equal(map['kode dealer'], 'kode_dealer');
  assert.equal(map['tanggal faktur'], 'tanggal_faktur');
  assert.equal(map['no ktp'], 'no_ktp');
  assert.equal(map['no ktp / npwp'], 'no_ktp_npwp');
  assert.equal(map['nomor mesin'], 'nomor_mesin');
});

test('normalizeH1Row strips formatting and normalizes critical fields', () => {
  const row = normalizeH1Row({
    no: '1',
    kode_dealer: 'MJS',
    tanggal_faktur: '08-09-2026',
    nama_konsumen: '  Test User  ',
    no_ktp: '3201010101010001',
    tanggal_lahir: '18-09-1990',
    no_hp: '+62 812-3456-7890',
    nomor_mesin: ' MH1A  1234567 ',
    nomor_rangka: ' MHB 7654321 ',
    jenis_bayar: 'CASH',
  });

  assert.equal(row.no, 1);
  assert.equal(row.kode_dealer, 'MJS');
  assert.equal(row.no_ktp, '3201010101010001');
  assert.equal(row.tax_identifier, '3201010101010001');
  assert.equal(row.no_hp, '081234567890');
  assert.equal(row.nomor_mesin, 'MH1A1234567');
  assert.equal(row.nomor_rangka, 'MHB7654321');
  assert.equal(row.tanggal_faktur instanceof Date, true);
  assert.equal(row.tanggal_lahir instanceof Date, true);
});

test('normalizes H1 dates and verified payment fields from workbook headers', () => {
  const row = normalizeH1Row({
    no: '2',
    tanggal_faktur: '14-AUG-24',
    no_ktp_npwp: '12.345.678.9-012.000',
    uang_muka: '8.000.000',
    uang_muka_verifikasi: '8,500,000',
    tenor: '36',
    tenor_verifikasi: '36',
    cicilan_verifikasi: '1.250.000',
  });

  assert.equal(row.tanggal_faktur?.toISOString(), '2024-08-14T00:00:00.000Z');
  assert.equal(row.no_ktp, null);
  assert.equal(row.tax_identifier, '123456789012000');
  assert.equal(row.uang_muka, 8000000);
  assert.equal(row.uang_muka_verifikasi, 8500000);
  assert.equal(row.tenor, 36);
  assert.equal(row.cicilan_verifikasi, 1250000);
});

test('rejects invalid H1 dates instead of rolling them into another month', () => {
  const row = normalizeH1Row({ tanggal_faktur: '31-FEB-24' });
  assert.equal(row.tanggal_faktur, null);
});

test('flags H1 values outside database numeric column ranges', () => {
  assert.equal(hasH1NumericOverflow(normalizeH1Row({ uang_muka_verifikasi: '1000000000000' })), true);
  assert.equal(hasH1NumericOverflow(normalizeH1Row({ tenor_verifikasi: '2147483648' })), true);
  assert.equal(hasH1NumericOverflow(normalizeH1Row({ no: '2147483648' })), true);
  assert.equal(hasH1NumericOverflow(normalizeH1Row({
    uang_muka_verifikasi: '999999999999.99',
    tenor_verifikasi: '2147483647',
  })), false);
});
