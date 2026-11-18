import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildH2ServiceHeaderMap,
  isRepeatedH2ServiceHeader,
  isH2ServiceVisitHeaders,
  normalizeH2ServiceRow,
  resolveH2ServiceCustomer,
} from './h2-service.ts';

test('recognizes the service-visit workbook headers', () => {
  const headers = ['No Polisi', 'NoMesin', 'Tgl Service', 'Nama', 'Jenis Service', '5LEFT', '7RIGHT'];
  const map = buildH2ServiceHeaderMap(headers);

  assert.equal(isH2ServiceVisitHeaders(headers), true);
  assert.equal(map['tgl service'], 'service_date');
  assert.equal(map.nomesin, 'engine_number');
});

test('normalizes H2 service visits and falls back to NOSIN or split engine fields', () => {
  const row = normalizeH2ServiceRow({
    plate_number: 'B 1234 XYZ',
    engine_number: 'short',
    engine_number_compact: 'mh1a1234567',
    service_date: '31/01/2025',
    phone: '+62 812-3456-7890',
    customer_name: ' Customer Name ',
    service_type: 'SERVICE',
    quantity: '1',
  });

  assert.equal(row.plateNumber, 'B1234XYZ');
  assert.equal(row.engineNumber, 'MH1A1234567');
  assert.equal(row.serviceDate?.toISOString(), '2025-01-31T00:00:00.000Z');
  assert.equal(row.phone, '081234567890');
  assert.equal(row.customerName, 'Customer Name');
  assert.equal(row.quantity, 1);

  const splitEngineRow = normalizeH2ServiceRow({
    engine_number: 'short',
    engine_prefix: 'mh1a123',
    engine_suffix: '4567',
  });
  assert.equal(splitEngineRow.engineNumber, 'MH1A1234567');
});

test('rejects repeated header rows and invalid H2 service dates', () => {
  const headers = ['NoMesin', 'Tgl Service', 'Nama', 'Jenis Service', 'Alamat', 'Kelurahan'];
  const row = normalizeH2ServiceRow({
    engine_number: 'NoMesin',
    service_date: 'Tgl Service',
    customer_name: 'Nama',
    service_type: 'Jenis Service',
  });

  assert.equal(isH2ServiceVisitHeaders(headers), true);
  assert.equal(row.serviceDate, null);
  assert.equal(isRepeatedH2ServiceHeader(headers, ['NoMesin', 'Tgl Service', 'Nama', 'Jenis Service']), true);
  assert.equal(isRepeatedH2ServiceHeader(headers, ['NoMesin', 'Tgl Service (2)', 'Nama', 'Jenis Service']), true);
  assert.equal(isRepeatedH2ServiceHeader(headers, ['Wrong', 'Tgl Service', 'Nama', 'Jenis Service']), true);
  assert.equal(isRepeatedH2ServiceHeader(headers, ['MH1A1234567', '31/01/2025', 'Customer', 'SERVICE']), false);
});

test('does not resolve H2 visit ownership when phone and vehicle identities conflict', () => {
  const vehicleOwner = { id: 'vehicle-owner' };
  const phoneCustomer = { id: 'phone-owner' };
  assert.deepEqual(resolveH2ServiceCustomer(vehicleOwner, phoneCustomer), {
    customer: null,
    identityConflict: true,
  });
  assert.deepEqual(resolveH2ServiceCustomer(vehicleOwner, null), {
    customer: vehicleOwner,
    identityConflict: false,
  });
});
