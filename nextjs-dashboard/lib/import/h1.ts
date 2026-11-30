export type H1SourceRow = Record<string, string | number | Date | null | undefined>;

export type NormalizedH1Row = {
  no: number | null;
  kode_dealer: string | null;
  tanggal_faktur: Date | null;
  nama_konsumen: string | null;
  no_ktp: string | null;
  tax_identifier: string | null;
  tanggal_lahir: Date | null;
  no_hp: string | null;
  no_telp: string | null;
  email: string | null;
  jenis_bayar: string | null;
  nomor_mesin: string | null;
  nomor_rangka: string | null;
  tipe_dan_warna: string | null;
  kode_leasing: string | null;
  tenor: number | null;
  uang_muka: number | null;
  uang_muka_verifikasi: number | null;
  tenor_verifikasi: number | null;
  cicilan_verifikasi: number | null;
  status_faktur: string | null;
  status_verifikasi: string | null;
  kode_sales_force: string | null;
  sales_force: string | null;
  sales_name: string | null;
  total_diskon: number | null;
  ring: string | null;
  raw: Record<string, unknown>;
};

const HEADER_ALIASES: Record<string, string> = {
  no: 'no',
  'no.': 'no',
  'kode dealer': 'kode_dealer',
  'kode_dealer': 'kode_dealer',
  'tanggal faktur': 'tanggal_faktur',
  'tanggal_faktur': 'tanggal_faktur',
  'nama konsumen': 'nama_konsumen',
  'nama_konsumen': 'nama_konsumen',
  'no ktp': 'no_ktp',
  'no_ktp': 'no_ktp',
  'no ktp / npwp': 'no_ktp_npwp',
  'no ktp npwp': 'no_ktp_npwp',
  'no_ktp_npwp': 'no_ktp_npwp',
  kk: 'kk',
  'no kk': 'kk',
  'nomor kk': 'kk',
  'no. kk': 'kk',
  'kartu keluarga': 'kk',
  'tanggal lahir': 'tanggal_lahir',
  'tanggal_lahir': 'tanggal_lahir',
  'no hp': 'no_hp',
  'no_hp': 'no_hp',
  'no telp': 'no_telp',
  'no_telp': 'no_telp',
  'jenis bayar': 'jenis_bayar',
  'jenis_bayar': 'jenis_bayar',
  'jenis jual': 'jenis_jual',
  'jenis skr': 'jenis_skr',
  'kode leasing': 'kode_leasing',
  'nomor mesin': 'nomor_mesin',
  'nomor_mesin': 'nomor_mesin',
  'nomor rangka': 'nomor_rangka',
  'nomor_rangka': 'nomor_rangka',
  'tipe dan warna': 'tipe_dan_warna',
  'tipe_dan_warna': 'tipe_dan_warna',
  'status faktur': 'status_faktur',
  'status_faktur': 'status_faktur',
  'status verifikasi': 'status_verifikasi',
  'kode sales force': 'kode_sales_force',
  'sales force': 'sales_force',
  'sales name': 'sales_name',
  'sales nama': 'sales_name',
  'uang muka': 'uang_muka',
  'uang muka verifikasi': 'uang_muka_verifikasi',
  'tenor verifikasi': 'tenor_verifikasi',
  'cicilan verifikasi': 'cicilan_verifikasi',
  'total diskon': 'total_diskon',
  ring: 'ring',
};

function normalizeText(value: string | number | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value instanceof Date ? value.toISOString() : String(value).trim();
  return trimmed === '' ? null : trimmed;
}

function normalizePhone(value: string | number | Date | null | undefined): string | null {
  const text = normalizeText(value);
  if (!text) return null;

  const digits = text.replace(/\D+/g, '');
  if (!digits) return null;

  return digits.startsWith('62') ? `0${digits.slice(2)}` : digits.startsWith('0') ? digits : `0${digits}`;
}

function normalizeMachineId(value: string | number | Date | null | undefined): string | null {
  const text = normalizeText(value);
  if (!text) return null;
  // Uppercase like LCR/H23/H2 so the same engine/frame number matches across uploads.
  return text.replace(/\s+/g, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function normalizeNik(value: string | number | Date | null | undefined): string | null {
  const text = normalizeText(value);
  if (!text) return null;

  const digits = text.replace(/\D+/g, '');
  return digits.length === 16 ? digits : null;
}

function parseNumber(value: string | number | Date | null | undefined): number | null {
  const text = normalizeText(value);
  if (!text) return null;

  let numeric = text.replace(/[^0-9,.-]/g, '');
  const comma = numeric.lastIndexOf(',');
  const dot = numeric.lastIndexOf('.');

  if (comma >= 0 && dot >= 0) {
    numeric = comma > dot
      ? numeric.replace(/\./g, '').replace(',', '.')
      : numeric.replace(/,/g, '');
  } else if (comma >= 0) {
    const decimalDigits = numeric.length - comma - 1;
    numeric = decimalDigits === 3 ? numeric.replace(/,/g, '') : numeric.replace(',', '.');
  } else if (dot >= 0 && (numeric.indexOf('.') !== dot || numeric.length - dot - 1 === 3)) {
    numeric = numeric.replace(/\./g, '');
  }

  const result = Number(numeric);
  return Number.isFinite(result) ? result : null;
}

function parseInteger(value: string | number | Date | null | undefined): number | null {
  const result = parseNumber(value);
  return result !== null && Number.isInteger(result) ? result : null;
}

function parseDateValue(value: string | number | Date | null | undefined): Date | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
  }

  const text = normalizeText(value);
  if (!text) return null;

  const cleaned = text.replace(/\s+/g, ' ').trim();
  const monthMap: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
  };

  const dateLike = cleaned.replace(/\./g, '-');

  const makeDate = (yearValue: string, month: number, day: number): Date | null => {
    let year = Number(yearValue);
    if (yearValue.length === 2) year += year < 50 ? 2000 : 1900;
    if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;

    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
      ? date
      : null;
  }

  const namedMonth = dateLike.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{2,4})$/);
  if (namedMonth) {
    const month = monthMap[namedMonth[2].slice(0, 3).toLowerCase()];
    if (month !== undefined) return makeDate(namedMonth[3], month + 1, Number(namedMonth[1]));
  }

  const isoDate = dateLike.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoDate) return makeDate(isoDate[1], Number(isoDate[2]), Number(isoDate[3]));

  const numericDate = dateLike.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (numericDate) {
    return makeDate(numericDate[3], Number(numericDate[2]), Number(numericDate[1]));
  }

  return null;
}

export function normalizeH1Header(value: string | null | undefined): string | null {
  const text = normalizeText(value)?.toLowerCase().replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ');
  return text || null;
}

export function buildH1HeaderMap(headers: Array<string | null | undefined>): Record<string, string> {
  const map: Record<string, string> = {};

  for (const rawHeader of headers) {
    const key = normalizeH1Header(rawHeader);
    if (!key) continue;

    const canonical = HEADER_ALIASES[key] || key.replace(/[^a-z0-9]+/g, '_');
    map[key] = canonical;
  }

  return map;
}

export function normalizeH1Row(row: H1SourceRow): NormalizedH1Row {
  const normalized: NormalizedH1Row = {
    no: parseInteger(row.no),
    kode_dealer: normalizeText(row.kode_dealer),
    tanggal_faktur: parseDateValue(row.tanggal_faktur),
    nama_konsumen: normalizeText(row.nama_konsumen),
    no_ktp: normalizeNik(row.no_ktp ?? row.no_ktp_npwp),
    tax_identifier: normalizeText(row.no_ktp_npwp ?? row.no_ktp)?.replace(/\D+/g, '') || null,
    tanggal_lahir: parseDateValue(row.tanggal_lahir),
    no_hp: normalizePhone(row.no_hp ?? row['no hp'] ?? row['No HP']),
    no_telp: normalizePhone(row.no_telp ?? row['no telp'] ?? row['No Telp']),
    email: normalizeText(row.email),
    jenis_bayar: normalizeText(row.jenis_bayar ?? row['jenis bayar']),
    nomor_mesin: normalizeMachineId(row.nomor_mesin ?? row['nomor mesin']),
    nomor_rangka: normalizeMachineId(row.nomor_rangka ?? row['nomor rangka']),
    tipe_dan_warna: normalizeText(row.tipe_dan_warna ?? row['tipe dan warna']),
    kode_leasing: normalizeText(row.kode_leasing),
    tenor: parseInteger(row.tenor),
    uang_muka: parseNumber(row.uang_muka),
    uang_muka_verifikasi: parseNumber(row.uang_muka_verifikasi),
    tenor_verifikasi: parseInteger(row.tenor_verifikasi),
    cicilan_verifikasi: parseNumber(row.cicilan_verifikasi),
    status_faktur: normalizeText(row.status_faktur ?? row['status faktur']),
    status_verifikasi: normalizeText(row.status_verifikasi),
    kode_sales_force: normalizeText(row.kode_sales_force),
    sales_force: normalizeText(row.sales_force),
    sales_name: normalizeText(row.sales_name),
    total_diskon: parseNumber(row.total_diskon),
    ring: normalizeText(row.ring),
    raw: { ...row },
  };

  return normalized;
}

export function hasH1NumericOverflow(row: NormalizedH1Row): boolean {
  const maximumDecimal = 1_000_000_000_000;
  const isOutOfIntRange = (value: number | null) =>
    value !== null && (value < -2_147_483_648 || value > 2_147_483_647);

  return [
    row.uang_muka,
    row.uang_muka_verifikasi,
    row.cicilan_verifikasi,
    row.total_diskon,
  ].some((value) => value !== null && Math.abs(value) >= maximumDecimal)
    || isOutOfIntRange(row.no)
    || isOutOfIntRange(row.tenor)
    || isOutOfIntRange(row.tenor_verifikasi);
}
