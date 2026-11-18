export type H2ServiceSourceRow = Record<string, string | number | Date | null | undefined>;

export type NormalizedH2ServiceRow = {
  plateNumber: string | null;
  engineNumber: string | null;
  frameNumber: string | null;
  serviceDate: Date | null;
  phone: string | null;
  alternatePhone: string | null;
  customerName: string | null;
  address: string | null;
  village: string | null;
  district: string | null;
  city: string | null;
  serviceType: string | null;
  quantity: number | null;
  visitReason: string | null;
  personBringing: string | null;
  relationshipToOwner: string | null;
  sellerDealerName: string | null;
  email: string | null;
  raw: Record<string, unknown>;
};

const HEADER_ALIASES: Record<string, string> = {
  'no polisi': 'plate_number',
  nopolisi: 'plate_number',
  nomesin: 'engine_number',
  'no mesin': 'engine_number',
  'no rangka': 'frame_number',
  norangka: 'frame_number',
  'tgl service': 'service_date',
  'tgl servis': 'service_date',
  'tanggal service': 'service_date',
  'tanggal servis': 'service_date',
  'no hp': 'phone',
  nohp: 'phone',
  'no telpon': 'alternate_phone',
  notelpon: 'alternate_phone',
  'no telp': 'alternate_phone',
  notelp: 'alternate_phone',
  'no telepon': 'alternate_phone',
  notelepon: 'alternate_phone',
  nama: 'customer_name',
  alamat: 'address',
  kelurahan: 'village',
  kecamatan: 'district',
  kota: 'city',
  'jenis service': 'service_type',
  'jenis servis': 'service_type',
  jumlah: 'quantity',
  'alasan datang service': 'visit_reason',
  'nama pembawa': 'person_bringing',
  'hubungan dengan pemilik': 'relationship_to_owner',
  'dealer penjual': 'seller_dealer_name',
  'nama dealer penjual': 'seller_dealer_name',
  email: 'email',
  tgl: 'source_day',
  bln: 'source_month',
  thn: 'source_year',
  '5left': 'engine_prefix',
  '7right': 'engine_suffix',
  nosin: 'engine_number_compact',
};

function normalizeText(value: string | number | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value instanceof Date ? value.toISOString() : String(value).trim();
  return trimmed || null;
}

function normalizeHeader(value: string | null | undefined): string | null {
  const normalized = normalizeText(value)?.toLowerCase().replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ');
  return normalized || null;
}

function normalizePhone(value: string | number | Date | null | undefined): string | null {
  const text = normalizeText(value);
  if (!text) return null;

  const digits = text.replace(/\D+/g, '');
  if (!digits) return null;
  return digits.startsWith('62') ? `0${digits.slice(2)}` : digits.startsWith('0') ? digits : `0${digits}`;
}

function normalizeIdentifier(value: string | number | Date | null | undefined): string | null {
  const text = normalizeText(value);
  if (!text) return null;
  return text.replace(/\s+/g, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || null;
}

function parseDate(value: string | number | Date | null | undefined): Date | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
  }

  const text = normalizeText(value);
  if (!text) return null;

  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const year = Number(iso?.[1] ?? dmy?.[3]);
  const month = Number(iso?.[2] ?? dmy?.[2]);
  const day = Number(iso?.[3] ?? dmy?.[1]);
  if (!iso && !dmy) return null;
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;

  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : null;
}

function parseQuantity(value: string | number | Date | null | undefined): number | null {
  const text = normalizeText(value);
  if (!text) return null;
  const number = Number(text.replace(/[^0-9.-]/g, ''));
  return Number.isInteger(number) ? number : null;
}

export function buildH2ServiceHeaderMap(headers: Array<string | null | undefined>): Record<string, string> {
  const map: Record<string, string> = {};

  for (const rawHeader of headers) {
    const key = normalizeHeader(rawHeader);
    if (!key) continue;
    map[key] = HEADER_ALIASES[key] || key.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  }

  return map;
}

export function isH2ServiceVisitHeaders(headers: Array<string | null | undefined>): boolean {
  const keys = new Set(headers.map(normalizeHeader).filter((value): value is string => Boolean(value)));
  return (keys.has('nomesin') || keys.has('no mesin'))
    && (keys.has('tgl service') || keys.has('tgl servis') || keys.has('tanggal service') || keys.has('tanggal servis'))
    && keys.has('nama')
    && (keys.has('jenis service') || keys.has('jenis servis'));
}

export function isRepeatedH2ServiceHeader(
  headers: Array<string | null | undefined>,
  cells: Array<string | null | undefined>,
): boolean {
  const headerMap = buildH2ServiceHeaderMap(headers);
  const requiredFields = ['engine_number', 'customer_name', 'service_type'];

  const matchedFields = requiredFields.filter((field) => {
    const index = headers.findIndex((header) => {
      const key = normalizeHeader(header);
      return key !== null && headerMap[key] === field;
    });
    return index >= 0 && normalizeHeader(cells[index]) === normalizeHeader(headers[index]);
  });

  return matchedFields.length >= 2;
}

export function resolveH2ServiceCustomer<T extends { id: string }>(
  vehicleOwner: T | null,
  phoneCustomer: T | null,
): { customer: T | null; identityConflict: boolean } {
  if (vehicleOwner && phoneCustomer && vehicleOwner.id !== phoneCustomer.id) {
    return { customer: null, identityConflict: true };
  }

  return { customer: vehicleOwner ?? phoneCustomer, identityConflict: false };
}

export function normalizeH2ServiceRow(row: H2ServiceSourceRow): NormalizedH2ServiceRow {
  const primaryEngine = normalizeIdentifier(row.engine_number);
  const fallbackEngine = normalizeIdentifier(row.engine_number_compact)
    ?? [normalizeIdentifier(row.engine_prefix), normalizeIdentifier(row.engine_suffix)]
      .filter((value): value is string => Boolean(value))
      .join('');
  const engineNumber = primaryEngine && primaryEngine.length >= 8 && primaryEngine.length <= 17
    ? primaryEngine
    : fallbackEngine && fallbackEngine.length >= 8 && fallbackEngine.length <= 17
      ? fallbackEngine
      : primaryEngine ?? fallbackEngine;

  return {
    plateNumber: normalizeIdentifier(row.plate_number),
    engineNumber,
    frameNumber: normalizeIdentifier(row.frame_number),
    serviceDate: parseDate(row.service_date),
    phone: normalizePhone(row.phone),
    alternatePhone: normalizePhone(row.alternate_phone),
    customerName: normalizeText(row.customer_name),
    address: normalizeText(row.address),
    village: normalizeText(row.village),
    district: normalizeText(row.district),
    city: normalizeText(row.city),
    serviceType: normalizeText(row.service_type),
    quantity: parseQuantity(row.quantity),
    visitReason: normalizeText(row.visit_reason),
    personBringing: normalizeText(row.person_bringing),
    relationshipToOwner: normalizeText(row.relationship_to_owner),
    sellerDealerName: normalizeText(row.seller_dealer_name),
    email: normalizeText(row.email),
    raw: { ...row },
  };
}
