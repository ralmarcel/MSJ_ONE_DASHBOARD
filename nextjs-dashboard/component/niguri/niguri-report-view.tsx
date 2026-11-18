'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { CrmShell, useCrmToast } from '@/component/layout/crm-shell';
import { DataLoadError } from '@/component/layout/data-load-error';
import { copySpreadsheetToClipboard } from '@/lib/crm-data';
import { NIGURI_H1_SOURCE_CHANNELS } from '@/lib/import/niguri-h1';

type DealerOption = { id: string; code: string; name: string };
type NiguriImportPreview = {
  dealer: string;
  sourceDealerCodes: string[];
  importedRows: number;
  snapshotCount: number;
  months: Record<string, number>;
  duplicateRows: number;
  invalidRows: number;
  ignoredChannelRows: number;
  ignoredContactStatusRows: number;
};

type SpreadsheetCell = { value?: string | number; colSpan?: number; rowSpan?: number; className?: string; backgroundColor?: string };

function SpreadsheetGrid({ rows, columnCount, className }: { rows: SpreadsheetCell[][]; columnCount: number; className: string }) {
  return <div className="spreadsheet-scroll"><table className={`niguri-spreadsheet ${className}`}><colgroup>{Array.from({ length: columnCount }, (_, index) => <col key={index} />)}</colgroup><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={`${rowIndex}-${cellIndex}`} colSpan={cell.colSpan} rowSpan={cell.rowSpan} className={cell.className} style={cell.backgroundColor ? { backgroundColor: `#${cell.backgroundColor}`, color: ['000000', '244061', '366092', '76923C'].includes(cell.backgroundColor) ? '#FFF' : undefined } : undefined}>{cell.value}</td>)}</tr>)}</tbody></table></div>;
}

const blank = (colSpan = 1): SpreadsheetCell => ({ colSpan });
const value = (text: string | number, colSpan = 1, className = ''): SpreadsheetCell => ({ value: text, colSpan, className });

function paintRows(rows: SpreadsheetCell[][], colorAt: (row: number, column: number) => string | undefined): SpreadsheetCell[][] {
  return rows.map((row, rowIndex) => {
    let column = 0;
    return row.map((cell) => {
      const painted = { ...cell, backgroundColor: colorAt(rowIndex, column) };
      column += cell.colSpan ?? 1;
      return painted;
    });
  });
}

function spreadsheetRowsToClipboard(rows: SpreadsheetCell[][], columnCount: number): { headers: string[]; rows: (string | number)[][] } {
  const occupied = new Map<string, string | number>();
  const flattened: (string | number)[][] = [];

  rows.forEach((row, rowIndex) => {
    const values: (string | number)[] = Array.from({ length: columnCount }, () => '');
    let column = 0;
    row.forEach((cell) => {
      while (occupied.has(`${rowIndex}:${column}`)) column += 1;
      const cellValue = cell.value ?? '';
      const colSpan = cell.colSpan ?? 1;
      const rowSpan = cell.rowSpan ?? 1;
      for (let rowOffset = 0; rowOffset < rowSpan; rowOffset += 1) {
        for (let columnOffset = 0; columnOffset < colSpan; columnOffset += 1) {
          const targetRow = rowIndex + rowOffset;
          const targetColumn = column + columnOffset;
          occupied.set(`${targetRow}:${targetColumn}`, cellValue);
          if (targetRow === rowIndex && targetColumn < columnCount) values[targetColumn] = cellValue;
        }
      }
      column += colSpan;
    });
    flattened[rowIndex] = values.map((cellValue, index) => cellValue || occupied.get(`${rowIndex}:${index}`) || '');
  });

  const [headers = [], ...body] = flattened;
  return { headers: headers.map(String), rows: body };
}

const h1SourceGroups = ['H1 (HANYA BELI)', '(BELI DAN SERVICE - DEALER SENDIRI)', '(HANYA SERVICE - DEALER LAIN)'];
const h1Month = (month: string): SpreadsheetCell[] => [value('MONTH', 2, 'row-label'), value(month, 24, 'month-title')];
const h1GroupHeader = (): SpreadsheetCell[] => [value('Data Source H2 to H1', 2, 'section-label'), ...h1SourceGroups.map((group) => value(group, 8, 'group-title'))];
const h1MetricRows = (label: string, cells: SpreadsheetCell[] = [], rowSpan = 1, labelAlreadySpanned = false): SpreadsheetCell[] => [
  ...(labelAlreadySpanned ? [] : [{ ...value(label, 2, 'row-label'), rowSpan }]),
  ...cells,
  ...Array.from({ length: 24 - cells.reduce((sum, cell) => sum + (cell.colSpan ?? 1), 0) }, () => blank()),
];

type H1SourceData = {
  sourceCategory: string;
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
  statusMetricsAvailable: boolean;
  hasSnapshot: boolean;
};

type H1ReportData = {
  month: string | null;
  months: string[];
  historyBreakdown: Array<{
    month: string;
    sourceCategory: string;
    totalProspect: number;
    totalDataSource: number;
    totalDataAnalysisResult: number;
    callWorkload: number;
  }>;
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
  sourceBreakdown: H1SourceData[];
  hasSnapshot: boolean;
};

const EMPTY_H1_DATA: H1ReportData = {
  month: null,
  months: [],
  historyBreakdown: [],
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
  sourceBreakdown: [],
  hasSnapshot: false,
};

function buildH1Rows(data: H1ReportData, monthLabel: string): SpreadsheetCell[][] {
  const sourceValues = (key: keyof Omit<H1SourceData, 'sourceCategory' | 'hasSnapshot' | 'statusMetricsAvailable'>) => NIGURI_H1_SOURCE_CHANNELS.map((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    return value(source?.hasSnapshot ? source[key] : data.hasSnapshot ? 0 : '—', 8);
  });
  const unavailableByGroup = NIGURI_H1_SOURCE_CHANNELS.map(() => value('—', 8));
  const historyFor = (sourceCategory: string, offset: number) => {
    const month = monthShift(data.month, offset);
    return month ? data.historyBreakdown.find((item) => item.month === month && item.sourceCategory === sourceCategory) : undefined;
  };
  const periodProspects = (sourceCategory: string, offsets: number[]) => offsets.map((offset) => {
    const previous = historyFor(sourceCategory, offset);
    const current = offset === 0 ? data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory) : undefined;
    return value(previous?.totalProspect ?? (current?.hasSnapshot ? current.totalProspect : '—'), 2);
  });
  const percentage = (amount: number | string, total: number) => (
    typeof amount === 'number' && total > 0 ? `${((amount / total) * 100).toFixed(1)}%` : '—'
  );
  const previousWorkloadCells = NIGURI_H1_SOURCE_CHANNELS.map((sourceCategory) => {
    const previous = historyFor(sourceCategory, -1);
    return value(previous?.callWorkload ?? '—', 8);
  });
  const periodProspectCells = NIGURI_H1_SOURCE_CHANNELS.flatMap((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    const values = periodProspects(sourceCategory, [-2, -1, 0]);
    return [...values, value(source?.hasSnapshot ? Math.max(0, source.totalDataSource - source.totalProspect) : '—', 2)];
  });
  const contactStatusLabels = NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [
    value('Contacted', 2), value('Not Contacted', 6),
  ]);
  const contactStatusSubLabels = NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [
    blank(2), value('Unreach\nable', 2), value('Rejec\nted', 2), value('Work\nload', 2),
  ]);
  const contactStatusValues = NIGURI_H1_SOURCE_CHANNELS.flatMap((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    return (['callContacted', 'callUnreachable', 'callRejected', 'callWorkload'] as const).map((key) => (
      value(source?.hasSnapshot ? source[key] : data.hasSnapshot ? 0 : '—', 2)
    ));
  });
  const contactStatusPercentages = NIGURI_H1_SOURCE_CHANNELS.flatMap((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    const denominator = source?.totalDataSource ?? 0;
    return (['callContacted', 'callUnreachable', 'callRejected', 'callWorkload'] as const).map((key) => (
      value(percentage(source?.hasSnapshot ? source[key] : '—', denominator), 2)
    ));
  });
  const attentionLabels = NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [value('Sent', 4), value('Failed', 4)]);
  const attentionValues = NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [value('—', 4), value('—', 4)]);
  const customerResultLabels = NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [
    value('Deal', 2), value('Hot Prospect', 2), value('Low Prospect', 2), value('Not Deal', 2),
  ]);
  const customerResultValues = NIGURI_H1_SOURCE_CHANNELS.flatMap((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    return [
      value(source?.hasSnapshot ? source.totalCustomerDeal : data.hasSnapshot ? 0 : '—', 2),
      value(source?.statusMetricsAvailable ? source.totalHotProspect : '—', 2),
      value(source?.statusMetricsAvailable ? source.totalLowProspect : '—', 2),
      value(source?.statusMetricsAvailable ? source.totalNotDeal : '—', 2),
    ];
  });
  const customerResultPercentages = NIGURI_H1_SOURCE_CHANNELS.flatMap((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    const total = source ? source.totalCustomerDeal + source.totalHotProspect + source.totalLowProspect + source.totalNotDeal : 0;
    return ([
      source?.hasSnapshot ? source.totalCustomerDeal : '—',
      source?.statusMetricsAvailable ? source.totalHotProspect : '—',
      source?.statusMetricsAvailable ? source.totalLowProspect : '—',
      source?.statusMetricsAvailable ? source.totalNotDeal : '—',
    ]).map((amount) => value(source?.statusMetricsAvailable ? percentage(amount, total) : '—', 2));
  });
  const customerRollups = NIGURI_H1_SOURCE_CHANNELS.flatMap((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    const months = [-2, -1, 0].map((offset) => historyFor(sourceCategory, offset));
    const total = months.some((item) => !item)
      ? '—'
      : months.reduce((sum, item) => sum + (item?.totalProspect ?? 0), 0);
    const notProspect = source?.hasSnapshot ? Math.max(0, source.totalDataSource - source.totalProspect) : '—';
    return [value(total, 6), value(notProspect, 2)];
  });
  const unitSoldLabels = NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [value('Deal', 2), { ...blank(6), className: 'black-cell' }]);
  const unitSoldCounts = NIGURI_H1_SOURCE_CHANNELS.flatMap((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    return [
      value(source?.hasSnapshot ? source.totalUnitSold : data.hasSnapshot ? 0 : '—', 2),
      { ...blank(6), className: 'black-cell' },
    ];
  });
  const unitSoldPercentLabels = NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [value('%', 2), { ...blank(6), className: 'black-cell' }]);
  const unitSoldPercentages = NIGURI_H1_SOURCE_CHANNELS.flatMap((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    const count = source?.hasSnapshot ? source.totalUnitSold : data.hasSnapshot ? 0 : '—';
    return [
      value(percentage(count, source?.totalDataSource ?? 0), 2),
      { ...blank(6), className: 'black-cell' },
    ];
  });
  const trackingPendingLabels = NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [
    value('(M-2)', 2), value('(M-1)', 2), value('(M)', 2), { ...blank(2), className: 'black-cell' },
  ]);
  const trackingPendingValues = NIGURI_H1_SOURCE_CHANNELS.flatMap((sourceCategory) => {
    const source = data.sourceBreakdown.find((item) => item.sourceCategory === sourceCategory);
    const periods = [-2, -1, 0].map((offset) => {
      const history = historyFor(sourceCategory, offset);
      if (history) return Math.max(0, history.totalDataSource - history.totalDataAnalysisResult);
      return offset === 0 && source?.hasSnapshot
        ? Math.max(0, source.totalDataSource - source.totalDataAnalysisResult)
        : '—';
    });
    return [...periods.map((pending) => value(pending, 2)), { ...blank(2), className: 'black-cell' }];
  });
  const rows: SpreadsheetCell[][] = [h1Month(monthLabel), h1GroupHeader()];
  rows.push(h1MetricRows('Total Data Source ', sourceValues('totalDataSource')));
  rows.push(h1MetricRows('Analysis By', NIGURI_H1_SOURCE_CHANNELS.map(() => value('', 8))));
  rows.push(h1MetricRows('Total Data Based On\nAnalysis Result', NIGURI_H1_SOURCE_CHANNELS.map(() => value('', 8))));
  rows.push(h1MetricRows('Attention by SMS', attentionLabels, 3));
  rows.push(h1MetricRows('', attentionValues, 1, true));
  rows.push(h1MetricRows('', unavailableByGroup, 1, true));
  rows.push(h1MetricRows('Workload from (M-1)', previousWorkloadCells));
  rows.push(h1MetricRows('total data that must be followed Up by Phone', sourceValues('totalDataFollowupPhone')));
  rows.push(h1MetricRows('Follow up by Call', contactStatusLabels, 4));
  rows.push(h1MetricRows('', contactStatusSubLabels, 1, true));
  rows.push(h1MetricRows('', contactStatusValues, 1, true));
  rows.push(h1MetricRows('', contactStatusPercentages, 1, true));
  rows.push(h1MetricRows('Total Prospect', [
    ...NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [value('(M-2)', 2), value('(M-1)', 2), value('(M)', 2), value('Not Prospect', 2)]),
  ], 4));
  rows.push(h1MetricRows('', periodProspectCells, 1, true));
  rows.push(h1MetricRows('', NIGURI_H1_SOURCE_CHANNELS.flatMap(() => [value('Total Prospect', 6), value('Not Prospect', 2)]), 1, true));
  rows.push(h1MetricRows('', customerRollups, 1, true));
  rows.push(h1MetricRows('Total Customer Result\nFrom Direct Touch', customerResultLabels, 3));
  rows.push(h1MetricRows('', customerResultValues, 1, true));
  rows.push(h1MetricRows('', customerResultPercentages, 1, true));
  rows.push(h1MetricRows('Total Unit Sold Result\nFrom Direct Touch', unitSoldLabels, 4));
  rows.push(h1MetricRows('', unitSoldCounts, 1, true));
  rows.push(h1MetricRows('', unitSoldPercentLabels, 1, true));
  rows.push(h1MetricRows('', unitSoldPercentages, 1, true));
  rows.push(h1MetricRows('Tracking Data pending', trackingPendingLabels, 2));
  rows.push(h1MetricRows('', trackingPendingValues, 1, true));
  return paintRows(rows, (row, column) => {
    if ([0, 1].includes(row)) return '244061';
    const groupColumn = (column - 2) % 8;
    if ([2, 3, 4, 6, 7, 9, 12, 15, 17, 19, 20, 22, 24, 26].includes(row) && column >= 2) return 'FFFF99';
    if (row === 5 && column >= 2 && groupColumn >= 4) return 'D99594';
    if (row === 10 && column >= 2 && groupColumn >= 2) return 'D99594';
    if ([11, 12, 13].includes(row) && column >= 2 && groupColumn >= 2) return groupColumn >= 6 ? '244061' : 'C6D9F0';
    if ([8, 9].includes(row) && column >= 2) return 'D9EAD3';
    if ([14, 25].includes(row) && column >= 2) {
      return groupColumn === 0 ? 'C6E0B4' : groupColumn === 2 ? 'D9EAF7' : groupColumn === 4 ? 'FFFF99' : 'D99594';
    }
    if (row === 18 && column >= 2) {
      return groupColumn === 0 ? 'FFFF99' : groupColumn === 2 ? '366092' : groupColumn === 4 ? '76923C' : 'D99594';
    }
    if ([21, 22, 23, 24].includes(row) && column >= 2 && groupColumn >= 2) return '000000';
    if ([25, 26].includes(row) && column >= 2 && groupColumn >= 6) return '000000';
    return undefined;
  });
}

function monthShift(month: string | null, offset: number): string | null {
  if (!month) return null;
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value - 1 + offset, 1)).toISOString().slice(0, 7);
}

type H3PipelineData = {
  leads: number;
  connected: number;
  unreachable: number;
  rejected: number;
  workload: number;
  deals: number;
  hot: number;
  low: number;
  notDeal: number;
  partQuantity: number;
  partRevenue: number;
};

type H3ReportData = {
  monthlyPipelines: Array<{ month: string; h1ToH3: H3PipelineData; h2ToH3: H3PipelineData }>;
};

const EMPTY_H3_DATA: H3ReportData = { monthlyPipelines: [] };

function buildH3Rows(dealer: string, selectedMonth: string, data: H3ReportData): SpreadsheetCell[][] {
  const year = selectedMonth.slice(0, 4) || String(new Date().getFullYear());
  const dataByMonth = new Map(data.monthlyPipelines.map((item) => [item.month, item]));
  const getMonth = (month: string, pipeline: 'h1ToH3' | 'h2ToH3') => dataByMonth.get(month)?.[pipeline];
  const monthlyRows = Array.from({ length: 12 }, (_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`;
    return { month, h1: getMonth(month, 'h1ToH3'), h2: getMonth(month, 'h2ToH3') };
  });
  const metricRow = (
    label: string,
    metric: (value: H3PipelineData | undefined, month: string, pipeline: 'h1ToH3' | 'h2ToH3') => { count: number | string; percent?: number | null },
  ) => [
    blank(),
    value(label, 1, 'row-label'),
    ...monthlyRows.flatMap(({ month, h1, h2 }) => {
      return ([
        ['h1ToH3', h1],
        ['h2ToH3', h2],
      ] as const).flatMap(([pipeline, pipelineData]) => {
        const result = metric(pipelineData, month, pipeline);
        const percent = typeof result.percent === 'number' ? `${result.percent.toFixed(1)}%` : '—';
        return [value(result.count), value(percent)];
      });
    }),
  ];
  const count = (selector: (item: H3PipelineData) => number, denominator?: (item: H3PipelineData) => number) => (
    item: H3PipelineData | undefined,
  ) => {
    const result = item ? selector(item) : '—';
    const ratio = item && denominator ? (denominator(item) > 0 ? (Number(result) / denominator(item)) * 100 : null) : undefined;
    return { count: result, percent: ratio };
  };
  const shareOfMonthly = (selector: (item: H3PipelineData) => number) => (
    item: H3PipelineData | undefined,
    month: string,
  ) => {
    const result = item ? selector(item) : '—';
    const monthData = dataByMonth.get(month);
    const total = (monthData?.h1ToH3 ? selector(monthData.h1ToH3) : 0)
      + (monthData?.h2ToH3 ? selector(monthData.h2ToH3) : 0);
    return { count: result, percent: item && total > 0 ? (Number(result) / total) * 100 : undefined };
  };
  const previousCount = (offset: number, selector: (item: H3PipelineData) => number) => (
    _item: H3PipelineData | undefined,
    month: string,
    pipeline: 'h1ToH3' | 'h2ToH3',
  ) => {
    const previousMonth = monthShift(month, offset);
    const previous = previousMonth ? getMonth(previousMonth, pipeline) : undefined;
    return { count: previous ? selector(previous) : '—' };
  };
  const rows: SpreadsheetCell[][] = [
    [value(`Nama Dealer: ${dealer}`, 2, 'row-label'), value('YEAR'), value(year, 47, 'year-title')],
    [blank(), value('MONTH'), ...monthlyRows.map(({ month }) => value(new Date(`${month}-01T00:00:00`).toLocaleDateString('en-US', { month: 'short' }), 4, 'month-title'))],
    [blank(), value('Data Source H2 to H3'), ...Array.from({ length: 12 }, () => [value('H1 to H3', 2, 'group-title'), value('H2 to H3', 2, 'group-title')]).flat()],
  ];
  rows.push(metricRow('Total Penjualan Part (Rp)', (item, month) => {
    const monthData = dataByMonth.get(month);
    const total = (monthData?.h1ToH3.partRevenue ?? 0) + (monthData?.h2ToH3.partRevenue ?? 0);
    return { count: item?.partRevenue ?? '—', percent: total > 0 ? ((item?.partRevenue ?? 0) / total) * 100 : undefined };
  }));
  rows.push(metricRow('Analysis By', () => ({ count: '—' })));
  rows.push(metricRow('Data Filtering', () => ({ count: '—' })));
  rows.push(metricRow('SMS/WA Sent', () => ({ count: '—' })));
  rows.push(metricRow('Interest (M)', shareOfMonthly((item) => item.leads)));
  rows.push(metricRow('Workload from (M-1)', previousCount(-1, (item) => item.workload)));
  rows.push(metricRow('Prospect Customer (M-2)', previousCount(-2, (item) => item.leads)));
  rows.push(metricRow('Prospect Customer (M-1)', previousCount(-1, (item) => item.leads)));
  rows.push(metricRow('Total Data Di Follow Up', count((item) => item.leads)));
  rows.push(metricRow('Contacted by Phone', count((item) => item.connected, (item) => item.leads)));
  rows.push(metricRow('Unreachable', count((item) => item.unreachable, (item) => item.leads)));
  rows.push(metricRow('Rejected', count((item) => item.rejected, (item) => item.leads)));
  rows.push(metricRow('Workload', count((item) => item.workload, (item) => item.leads)));
  rows.push(metricRow('Total Prospect', shareOfMonthly((item) => item.leads)));
  rows.push(metricRow('Deal / Konsumen', count((item) => item.deals, (item) => item.leads)));
  rows.push(metricRow('Hot Prospect', count((item) => item.hot, (item) => item.leads)));
  rows.push(metricRow('Low Prospect', count((item) => item.low, (item) => item.leads)));
  rows.push(metricRow('Not Deal', count((item) => item.notDeal, (item) => item.leads)));
  rows.push(metricRow('Penjualan Part (Item)', count((item) => item.partQuantity)));
  rows.push(metricRow('Penjualan Part / Konsumen (Rp)', (item) => ({
    count: item?.deals ? Math.round(item.partRevenue / item.deals) : '—',
  })));
  rows.push(metricRow('Penjualan Part / Total Penjualan Part (Rp)', (item, month) => {
    const monthData = dataByMonth.get(month);
    const total = (monthData?.h1ToH3.partRevenue ?? 0) + (monthData?.h2ToH3.partRevenue ?? 0);
    return { count: item?.partRevenue ?? '—', percent: total > 0 ? ((item?.partRevenue ?? 0) / total) * 100 : null };
  }));
  return paintRows(rows, (row, column) => {
    if (row <= 2) return '244061';
    if (column === 1) return 'FFF2CC';
    if (row >= 3 && row <= 23 && column >= 2 && (column - 2) % 4 === 0) return 'FFFF99';
    return undefined;
  });
}

export function NiguriReportView({ initialTab = 'h1' }: { initialTab?: 'h1' | 'h2' | 'h3' }) {
  const { showToast } = useCrmToast();
  const [tab, setTab] = useState<'h1' | 'h2' | 'h3'>(initialTab);
  const [dealer, setDealer] = useState('');
  const [dealerLoadError, setDealerLoadError] = useState('');
  const [dealerRefreshKey, setDealerRefreshKey] = useState(0);
  const [h1Data, setH1Data] = useState<H1ReportData>(EMPTY_H1_DATA);
  const [h1LoadError, setH1LoadError] = useState('');
  const [h3Data, setH3Data] = useState<H3ReportData>(EMPTY_H3_DATA);
  const [h3LoadError, setH3LoadError] = useState('');
  const [dmmsFile, setDmmsFile] = useState<File | null>(null);
  const [dmmsPreview, setDmmsPreview] = useState<NiguriImportPreview | null>(null);
  const [uploadingDmms, setUploadingDmms] = useState(false);
  const [dmmsMessage, setDmmsMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [selectedH3Month, setSelectedH3Month] = useState(() => new Date().toISOString().slice(0, 7));
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!dmmsMessage) return;
    const timeout = window.setTimeout(() => setDmmsMessage(null), dmmsMessage.type === 'error' ? 8000 : 4500);
    return () => window.clearTimeout(timeout);
  }, [dmmsMessage]);

  useEffect(() => {
    let active = true;
    fetch('/api/dealers', { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || !payload?.ok) throw new Error(payload?.message || 'Master dealer gagal dimuat.');
        if (!active) return;
        const rows = (payload.dealers ?? []) as DealerOption[];
        setDealerLoadError('');
        setDealer((current) => rows.some((item) => item.name === current) ? current : rows[0]?.name ?? '');
      })
      .catch((error) => {
        if (active) setDealerLoadError(error instanceof Error ? error.message : 'Master dealer gagal dimuat.');
      })
    return () => { active = false; };
  }, [dealerRefreshKey]);

  useEffect(() => {
    let active = true;
    setH1LoadError('');
    if (!dealer) {
      setH1Data(EMPTY_H1_DATA);
      setH1LoadError('');
      return () => { active = false; };
    }

    const monthQuery = selectedMonth ? `&month=${encodeURIComponent(selectedMonth)}` : '';
    fetch(`/api/niguri/h1?dealer=${encodeURIComponent(dealer)}${monthQuery}`, { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.message || 'Data Niguri H1 gagal dimuat.');
        return payload as H1ReportData;
      })
      .then((payload) => {
        if (!active) return;
        setH1Data(payload);
        if (payload.month && payload.month !== selectedMonth) setSelectedMonth(payload.month);
        else if (!payload.month && !selectedMonth) setSelectedMonth(new Date().toISOString().slice(0, 7));
        setH1LoadError('');
      })
      .catch((error) => {
        if (!active) return;
        setH1Data(EMPTY_H1_DATA);
        setH1LoadError(error instanceof Error ? error.message : 'Data Niguri H1 gagal dimuat.');
      });
    return () => { active = false; };
  }, [dealer, refreshKey, selectedMonth]);

  useEffect(() => {
    let active = true;
    if (!selectedH3Month) return () => { active = false; };
    setH3LoadError('');
    fetch(`/api/niguri-h3?month=${encodeURIComponent(selectedH3Month)}`, { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || !payload?.ok) throw new Error(payload?.message || 'Data Niguri H3 gagal dimuat.');
        return payload as H3ReportData;
      })
      .then((payload) => {
        if (active) {
          setH3Data(payload);
          setH3LoadError('');
        }
      })
      .catch((error) => {
        if (active) {
          setH3Data(EMPTY_H3_DATA);
          setH3LoadError(error instanceof Error ? error.message : 'Data Niguri H3 gagal dimuat.');
        }
      });
    return () => { active = false; };
  }, [selectedH3Month, refreshKey]);

  const monthLabel = selectedMonth
    ? new Date(`${selectedMonth}-01T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
    : '—';
  const visibleH1Data = { ...h1Data, month: selectedMonth || h1Data.month };
  const h1Clipboard = () => spreadsheetRowsToClipboard(buildH1Rows(visibleH1Data, monthLabel), 26);
  const h3Clipboard = () => spreadsheetRowsToClipboard(buildH3Rows(dealer, selectedH3Month, h3Data), 50);

  const handleDmmsUpload = async () => {
    if (!dmmsFile) {
      showToast('warning', 'Pilih file DMMS terlebih dahulu.');
      return;
    }
    setUploadingDmms(true);
    setDmmsMessage(null);
    const formData = new FormData();
    formData.append('file', dmmsFile);
    formData.append('dealer', dealer);
    formData.append('month', selectedMonth || new Date().toISOString().slice(0, 7));
    formData.append('action', dmmsPreview ? 'confirm' : 'preview');

    try {
      const response = await fetch('/api/niguri/h1', { method: 'POST', body: formData });
      const payload = await response.json();
      if (!response.ok || !payload?.ok) throw new Error(payload?.message || 'Upload DMMS gagal diproses.');
      if (payload.previewOnly) {
        setDmmsPreview(payload as NiguriImportPreview);
        const sourceCodes = payload.sourceDealerCodes?.join(', ') || 'tidak dicantumkan';
        const months = Object.keys(payload.months ?? {}).sort().join(', ') || 'tidak ada';
        setDmmsMessage({
          type: 'success',
          text: `Preview ${payload.importedRows} prospek untuk ${dealer}; bulan: ${months}; kode dealer di file: ${sourceCodes}. Pastikan pemetaan dealer benar sebelum konfirmasi. Duplikat: ${payload.duplicateRows}; channel di luar filter: ${payload.ignoredChannelRows}; Contact Status di luar filter: ${payload.ignoredContactStatusRows}; baris tidak valid: ${payload.invalidRows}.`,
        });
        return;
      }
      const importDetails = payload.months
        ? ` Bulan dalam file: ${Object.keys(payload.months).sort().join(', ') || 'tidak ada'}; kode dealer sumber: ${payload.sourceDealerCodes?.join(', ') || 'tidak dicantumkan'} dipetakan ke ${dealer}. Baris duplikat: ${payload.duplicateRows ?? 0}; channel di luar filter: ${payload.ignoredChannelRows ?? 0}; Contact Status di luar filter: ${payload.ignoredContactStatusRows ?? 0}; tidak valid: ${payload.invalidRows ?? 0}.`
        : ` Dealer: ${dealer}; bulan: ${selectedMonth}.`;
      const message = `${payload.message}${importDetails}`;
      setDmmsMessage({ type: 'success', text: message });
      setDmmsFile(null);
      setDmmsPreview(null);
      setRefreshKey((current) => current + 1);
      showToast('success', message);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Upload DMMS gagal diproses.';
      setDmmsMessage({ type: 'error', text: message });
      showToast('error', message);
    } finally {
      setUploadingDmms(false);
    }
  };

  const copySheetRows = async (headers: string[], rows: (string | number)[][]) => {
    try {
      await copySpreadsheetToClipboard(headers, rows);
      showToast('success', 'Data berhasil disalin. Silakan paste ke spreadsheet.');
    } catch {
      showToast('error', 'Data gagal disalin ke clipboard.');
    }
  };

  const handleCopyH1 = () => {
    const clipboard = h1Clipboard();
    void copySheetRows(clipboard.headers, clipboard.rows);
  };

  const handleCopyH3 = () => {
    const clipboard = h3Clipboard();
    void copySheetRows(clipboard.headers, clipboard.rows);
  };

  return <CrmShell title="Report Niguri" crumb="Service & Part">
    <div className="tab-content" style={{ display: 'block' }}>
      <div className="page-heading"><h2>Report Niguri</h2><p>Report H1 dan H3 dengan format matriks dealer dan export Excel.</p></div>
      <div className="filter-bar">
        <label htmlFor="niguriDmms">Upload DataProspek / DMMS H1</label>
        <input id="niguriDmms" type="file" accept=".xlsx,.xls,.csv" onChange={(e) => { setDmmsFile(e.target.files?.[0] ?? null); setDmmsPreview(null); }} />
        <button type="button" className="btn-sm primary" onClick={handleDmmsUpload} disabled={!dmmsFile || !dealer || uploadingDmms}>
          <i className={`fas ${uploadingDmms ? 'fa-spinner fa-spin' : dmmsPreview ? 'fa-check' : 'fa-upload'}`} aria-hidden="true" /> {uploadingDmms ? 'Memproses...' : dmmsPreview ? 'Konfirmasi Impor' : 'Preview / Upload'}
        </button>
      </div>
      {dealerLoadError && (
        <DataLoadError
          message={dealerLoadError}
          onRetry={() => setDealerRefreshKey((current) => current + 1)}
        />
      )}
      {h1LoadError && (
        <DataLoadError
          message={h1LoadError}
          onRetry={() => setRefreshKey((current) => current + 1)}
        />
      )}
      {tab === 'h3' && h3LoadError && (
        <DataLoadError
          message={h3LoadError}
          onRetry={() => setRefreshKey((current) => current + 1)}
        />
      )}
      {dmmsPreview && <div className="kpi-hint" role="status">Kode dealer sumber {dmmsPreview.sourceDealerCodes.join(', ') || '(tidak ada)'} akan dipetakan ke dealer {dealer}. Pastikan ini pemetaan yang benar sebelum klik Konfirmasi Impor.</div>}
      {dmmsMessage && <div className={`kpi-hint ${dmmsMessage.type === 'error' ? 'danger' : ''}`} role={dmmsMessage.type === 'error' ? 'alert' : 'status'}>{dmmsMessage.text}</div>}
      <div className="filter-bar"><Link href="/niguri/h1" className={`btn-sm ${tab === 'h1' ? 'primary' : ''}`}>Niguri H1</Link><Link href="/niguri/h3" className={`btn-sm ${tab === 'h3' ? 'primary' : ''}`}>Niguri H3</Link></div>
      {tab === 'h1' && <div className="card niguri-format-card"><div className="filter-bar"><label htmlFor="niguriH1Month">Bulan data</label><select id="niguriH1Month" value={selectedMonth} onChange={(event) => setSelectedMonth(event.target.value)}>{[...new Set([...h1Data.months, selectedMonth].filter(Boolean))].sort((a, b) => b.localeCompare(a)).map((month) => <option key={month} value={month}>{new Date(`${month}-01T00:00:00`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}</option>)}</select></div><h3>Format Niguri H1 <span className="badge info">{dealer}</span><button type="button" className="btn-download" onClick={handleCopyH1} style={{ marginLeft: '12px' }}><i className="fas fa-copy" aria-hidden="true" /> Copy Sheet</button></h3><SpreadsheetGrid rows={buildH1Rows(visibleH1Data, monthLabel)} columnCount={26} className="niguri-h1-sheet" /></div>}
      {tab === 'h3' && <div className="card niguri-format-card"><div className="filter-bar"><label htmlFor="niguriH3Month">Bulan / Tahun</label><input id="niguriH3Month" type="month" value={selectedH3Month} onChange={(event) => setSelectedH3Month(event.target.value)} /></div><h3>Format Niguri H3 - Parts dan Conversion<button type="button" className="btn-download" onClick={handleCopyH3} style={{ marginLeft: '12px' }}><i className="fas fa-copy" aria-hidden="true" /> Copy Sheet</button></h3><SpreadsheetGrid rows={buildH3Rows(dealer, selectedH3Month, h3Data)} columnCount={50} className="niguri-h3-sheet" /></div>}
    </div>
  </CrmShell>;
}
