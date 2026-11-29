export const NIGURI_H1_SOURCE_CHANNELS = [
  'CRM Leads H1 - H1 (Hanya Beli)',
  'CRM Leads H2 Own - H1 (Beli & Servis)',
  'CRM Leads H2 Others - H1 (Hanya Servis)',
] as const;

export type NiguriH1SourceChannel = (typeof NIGURI_H1_SOURCE_CHANNELS)[number];

export type NiguriH1Aggregate = {
  month: string;
  sourceCategory: NiguriH1SourceChannel;
  totalDataSource: number;
  totalDataAnalysisResult: number;
  totalDataFollowupPhone: number;
  callContacted: number;
  callUnreachable: number;
  callRejected: number;
  callWorkload: number;
  totalProspect: number;
  totalCustomerDeal: number;
  totalUnitSold: number;
  totalHotProspect: number;
  totalLowProspect: number;
  totalNotDeal: number;
  sourceRows: number;
};

export type NiguriH1AggregationResult = {
  aggregates: NiguriH1Aggregate[];
  inputRows: number;
  duplicateRows: number;
  invalidRows: number;
  ignoredChannelRows: number;
  ignoredContactStatusRows: number;
  dealerCodes: string[];
};

function normalizeHeader(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function asText(value: unknown): string {
  return String(value ?? '').trim();
}

function getMonth(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
  }
  const text = asText(value);
  const isoDate = text.match(/^(\d{4})-(\d{2})-\d{2}/);
  if (isoDate) return `${isoDate[1]}-${isoDate[2]}`;

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`;
}

function getSourceChannel(value: unknown): NiguriH1SourceChannel | null {
  const normalized = asText(value).toLowerCase().replace(/\s+/g, ' ');
  return NIGURI_H1_SOURCE_CHANNELS.find((channel) => channel.toLowerCase().replace(/\s+/g, ' ') === normalized) ?? null;
}

type ContactStatus = 'contacted' | 'unreachable' | 'rejected' | 'blank' | 'unknown';

function getContactStatus(value: unknown): ContactStatus {
  const normalized = asText(value).toLowerCase().replace(/\s+/g, ' ');
  if (!normalized || normalized === '(blanks)') return 'blank';
  if (normalized === 'contacted') return 'contacted';
  if (normalized === 'unreachable') return 'unreachable';
  if (normalized === 'rejected') return 'rejected';
  return 'unknown';
}

function normalizeValue(value: unknown): string {
  return asText(value).toLowerCase().replace(/\s+/g, ' ');
}

export function aggregateNiguriProspectRows(
  headers: unknown[],
  rows: unknown[][],
): NiguriH1AggregationResult {
  const indexes = new Map(headers.map((header, index) => [normalizeHeader(header), index]));
  const required = [
    'tgl_input_guestbook',
    'channel_penjualan',
    'contact_status',
    'status',
  ];
  const missing = required.filter((header) => !indexes.has(header));
  if (!indexes.has('id_guestbook') && !indexes.has('id_leads')) missing.push('id_guestbook atau id_leads');
  if (missing.length > 0) {
    throw new Error(`Kolom wajib DataProspek tidak ditemukan: ${missing.join(', ')}.`);
  }

  const column = (row: unknown[], header: string) => {
    const index = indexes.get(header);
    return index === undefined ? '' : row[index];
  };
  const dealerIndex = indexes.get('dealer');
  const dealerCodes = new Set<string>();
  const uniqueRows = new Map<string, {
    month: string;
    sourceCategory: NiguriH1SourceChannel;
    status: string;
    prospectType: string;
    contactStatus: ContactStatus;
  }>();
  let duplicateRows = 0;
  let invalidRows = 0;
  let ignoredChannelRows = 0;
  // Contact Status values outside CONTACTED/UNREACHABLE/REJECTED/blank. The row
  // still counts toward Total Data Source; it is only reported as a warning.
  let ignoredContactStatusRows = 0;

  for (const row of rows) {
    if (!row.some((cell) => asText(cell))) continue;
    const sourceCategory = getSourceChannel(column(row, 'channel_penjualan'));
    if (!sourceCategory) {
      ignoredChannelRows += 1;
      continue;
    }
    const contactStatus = getContactStatus(column(row, 'contact_status'));
    if (contactStatus === 'unknown') ignoredContactStatusRows += 1;

    const guestbookId = asText(column(row, 'id_guestbook'));
    const leadId = asText(column(row, 'id_leads'));
    const identifier = guestbookId || leadId;
    const month = getMonth(column(row, 'tgl_input_guestbook'));
    if (!identifier || !month) {
      invalidRows += 1;
      continue;
    }

    const dealerCode = dealerIndex === undefined ? '' : asText(row[dealerIndex]);
    if (dealerCode) dealerCodes.add(dealerCode);

    const key = `${sourceCategory}:${identifier}`;
    if (uniqueRows.has(key)) duplicateRows += 1;
    uniqueRows.set(key, {
      month,
      sourceCategory,
      status: asText(column(row, 'status')),
      prospectType: asText(column(row, 'tipe_prospek')),
      contactStatus,
    });
  }

  const aggregates = new Map<string, NiguriH1Aggregate>();
  for (const item of uniqueRows.values()) {
    const key = `${item.month}:${item.sourceCategory}`;
    const aggregate = aggregates.get(key) ?? {
      month: item.month,
      sourceCategory: item.sourceCategory,
      totalDataSource: 0,
      totalDataAnalysisResult: 0,
      totalDataFollowupPhone: 0,
      callContacted: 0,
      callUnreachable: 0,
      callRejected: 0,
      callWorkload: 0,
      totalProspect: 0,
      totalCustomerDeal: 0,
      totalUnitSold: 0,
      totalHotProspect: 0,
      totalLowProspect: 0,
      totalNotDeal: 0,
      sourceRows: 0,
    };
    const status = normalizeValue(item.status);
    const prospectType = normalizeValue(item.prospectType);
    const isContacted = item.contactStatus === 'contacted';
    // Workload = rows whose Status is still "Need FU".
    const isWorkload = status === 'need fu';
    // Deal = "Deal SPK Indent" + "Deal SPK Non Indent" ("Deal (Draft SPK)" excluded).
    const isDeal = status === 'deal spk indent' || status === 'deal spk non indent';
    // Prospect (M) = Status "Overdue"; Not Prospect / Not Deal = Status "No Deal".
    const isProspect = status === 'overdue';
    const isNotDeal = status === 'no deal' || status === 'not deal';
    // Hot/Low come from the Tipe Prospek column, CONTACTED rows only.
    const isHotProspect = isContacted && prospectType === 'hot';
    const isLowProspect = isContacted && prospectType === 'low';
    aggregate.totalDataSource += 1;
    // Total Data Based On Analysis Result mirrors Total Data Source.
    aggregate.totalDataAnalysisResult += 1;
    aggregate.callContacted += Number(isContacted);
    aggregate.callUnreachable += Number(item.contactStatus === 'unreachable');
    aggregate.callRejected += Number(item.contactStatus === 'rejected');
    aggregate.callWorkload += Number(isWorkload);
    aggregate.totalProspect += Number(isProspect);
    aggregate.totalCustomerDeal += Number(isDeal);
    aggregate.totalUnitSold += Number(isDeal);
    aggregate.totalHotProspect += Number(isHotProspect);
    aggregate.totalLowProspect += Number(isLowProspect);
    aggregate.totalNotDeal += Number(isNotDeal);
    aggregate.sourceRows += 1;
    // Total data that must be followed up by phone = Total Data Source - Workload.
    aggregate.totalDataFollowupPhone = aggregate.totalDataSource - aggregate.callWorkload;
    aggregates.set(key, aggregate);
  }

  const months = new Set([...aggregates.values()].map((item) => item.month));
  for (const month of months) {
    for (const sourceCategory of NIGURI_H1_SOURCE_CHANNELS) {
      const key = `${month}:${sourceCategory}`;
      if (!aggregates.has(key)) {
        aggregates.set(key, {
          month,
          sourceCategory,
          totalDataSource: 0,
          totalDataAnalysisResult: 0,
          totalDataFollowupPhone: 0,
          callContacted: 0,
          callUnreachable: 0,
          callRejected: 0,
          callWorkload: 0,
          totalProspect: 0,
          totalCustomerDeal: 0,
          totalUnitSold: 0,
          totalHotProspect: 0,
          totalLowProspect: 0,
          totalNotDeal: 0,
          sourceRows: 0,
        });
      }
    }
  }

  return {
    aggregates: [...aggregates.values()].sort((a, b) => a.month.localeCompare(b.month) || a.sourceCategory.localeCompare(b.sourceCategory)),
    inputRows: rows.filter((row) => row.some((cell) => asText(cell))).length,
    duplicateRows,
    invalidRows,
    ignoredChannelRows,
    ignoredContactStatusRows,
    dealerCodes: [...dealerCodes].sort(),
  };
}
