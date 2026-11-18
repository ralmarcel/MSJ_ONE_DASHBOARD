import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { safeRawJson } from '@/lib/upload-safe';
import { aggregateNiguriProspectRows, NIGURI_H1_SOURCE_CHANNELS } from '@/lib/import/niguri-h1';

function normalizeHeader(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else quoted = !quoted;
    } else if (char === ',' && !quoted) {
      cells.push(current.trim());
      current = '';
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

async function readWorkbookRows(file: File) {
  if (file.name.toLowerCase().endsWith('.csv') || file.type.includes('csv')) {
    const lines = (await file.text()).split(/\r?\n/).filter((line) => line.trim());
    return [{ sheetName: 'Niguri H1', rows: lines.map(parseCsvLine) }];
  }
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  return workbook.SheetNames.map((sheetName) => ({
    sheetName,
    rows: XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: false }) as unknown[][],
  }));
}

function parseNonNegativeInteger(value: unknown): number | null {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const parsed = Number(text.replace(/,/g, '').replace(/[^0-9.-]/g, ''));
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function validMonth(value: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(value)) return false;
  const month = Number(value.slice(5));
  return month >= 1 && month <= 12;
}

function getMonthRange(value: string | null) {
  const [year, month] = (value ?? '').split('-').map(Number);
  const start = new Date(year || new Date().getFullYear(), (month || 1) - 1, 1);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  return { start, end };
}

async function importProspectWorkbook(file: File, dealer: { id: string; name: string }, rows: unknown[][], adminUserId: string, previewOnly: boolean) {
  const [headerRow = [], ...dataRows] = rows;
  let aggregation;
  try {
    aggregation = aggregateNiguriProspectRows(headerRow, dataRows);
  } catch (error) {
    return NextResponse.json({
      ok: false,
      message: error instanceof Error ? error.message : 'Header sheet DataProspek tidak valid.',
    }, { status: 422 });
  }

  if (aggregation.aggregates.length === 0) {
    return NextResponse.json({
      ok: false,
      message: 'Tidak ditemukan baris DataProspek valid dari tiga kategori sumber Niguri yang didukung.',
      ignoredChannelRows: aggregation.ignoredChannelRows,
      ignoredContactStatusRows: aggregation.ignoredContactStatusRows,
      invalidRows: aggregation.invalidRows,
    }, { status: 422 });
  }

  const monthCounts = aggregation.aggregates.reduce<Record<string, number>>((counts, item) => {
    counts[item.month] = (counts[item.month] ?? 0) + item.sourceRows;
    return counts;
  }, {});
  const importSummary = {
    dealer: dealer.name,
    sourceDealerCodes: aggregation.dealerCodes,
    importedRows: aggregation.aggregates.reduce((total, item) => total + item.sourceRows, 0),
    snapshotCount: aggregation.aggregates.length,
    months: monthCounts,
    duplicateRows: aggregation.duplicateRows,
    invalidRows: aggregation.invalidRows,
    ignoredChannelRows: aggregation.ignoredChannelRows,
    ignoredContactStatusRows: aggregation.ignoredContactStatusRows,
  };
  if (previewOnly) {
    return NextResponse.json({
      ok: true,
      previewOnly: true,
      ...importSummary,
      message: 'Preview DataProspek siap. Periksa kode dealer sumber sebelum konfirmasi impor.',
    });
  }

  const fileType = file.type || (file.name.toLowerCase().endsWith('.csv')
    ? 'text/csv'
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

  const batchId = await prisma.$transaction(async (tx) => {
    const batch = await tx.importBatch.create({
      data: {
        fileName: file.name,
        fileType,
        status: 'PROCESSING',
        uploadedById: adminUserId,
        dealerId: dealer.id,
      },
    });

    for (const [index, item] of aggregation.aggregates.entries()) {
      const [year, month] = item.month.split('-').map(Number);
      const snapshotMonth = new Date(Date.UTC(year, month - 1, 1));
      const metrics = {
        totalDataSource: item.totalDataSource,
        totalDataAnalysisResult: item.totalDataAnalysisResult,
        totalDataFollowupPhone: item.totalDataFollowupPhone,
        callContacted: item.callContacted,
        callUnreachable: item.callUnreachable,
        callRejected: item.callRejected,
        callWorkload: item.callWorkload,
        totalProspect: item.totalProspect,
        totalCustomerDeal: item.totalCustomerDeal,
        totalUnitSold: item.totalUnitSold,
        totalHotProspect: item.totalHotProspect,
        totalLowProspect: item.totalLowProspect,
        totalNotDeal: item.totalNotDeal,
        statusMetricsAvailable: true,
      };
      const snapshot = await tx.niguriH1Snapshot.upsert({
        where: {
          dealerId_month_sourceCategory: {
            dealerId: dealer.id,
            month: snapshotMonth,
            sourceCategory: item.sourceCategory,
          },
        },
        update: metrics,
        create: {
          dealerId: dealer.id,
          month: snapshotMonth,
          sourceCategory: item.sourceCategory,
          ...metrics,
        },
      });
      await tx.importRow.create({
        data: {
          batchId: batch.id,
          sheetName: 'PROSPEK',
          rowNumber: index + 2,
          rawData: safeRawJson({
            month: item.month,
            sourceCategory: item.sourceCategory,
            sourceRows: item.sourceRows,
            metrics,
          }) as any,
          status: 'IMPORTED',
          importedEntity: 'niguri-h1-snapshot',
          importedEntityId: snapshot.id,
        },
      });
    }

    await tx.importBatch.update({
      where: { id: batch.id },
      data: { status: aggregation.invalidRows > 0 ? 'COMPLETED_WITH_WARNINGS' : 'COMPLETED' },
    });
    return batch.id;
  });

  return NextResponse.json({
    ok: true,
    batchId,
    ...importSummary,
    message: `DataProspek berhasil diolah menjadi ${aggregation.aggregates.length} snapshot Niguri H1.`,
  });
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const dealerName = searchParams.get('dealer');
    const requestedMonth = searchParams.get('month');
    if (requestedMonth && !validMonth(requestedMonth)) {
      return NextResponse.json({ ok: false, message: 'Format bulan harus YYYY-MM.' }, { status: 400 });
    }

    const dealer = dealerName
      ? await prisma.dealer.findFirst({ where: { name: dealerName }, select: { id: true } })
      : null;

    if (!dealer) {
      return NextResponse.json({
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
        statusMetricsAvailable: false,
        sourceBreakdown: [],
        hasSnapshot: false,
      });
    }

    const availableSnapshots = await prisma.niguriH1Snapshot.findMany({
      where: { dealerId: dealer.id },
      select: { month: true },
      distinct: ['month'],
      orderBy: { month: 'desc' },
    });
    const months = availableSnapshots.map((snapshot) => snapshot.month.toISOString().slice(0, 7));
    const month = requestedMonth ?? months[0] ?? null;
    const { start, end } = getMonthRange(month);
    const allSnapshots = await prisma.niguriH1Snapshot.findMany({
      where: { dealerId: dealer.id },
    });
    const snapshots = allSnapshots.filter((snapshot) => snapshot.month >= start && snapshot.month < end);

    return NextResponse.json({
      month,
      months,
      historyBreakdown: allSnapshots.map((snapshot) => ({
        month: snapshot.month.toISOString().slice(0, 7),
        sourceCategory: snapshot.sourceCategory,
        totalProspect: snapshot.totalProspect,
        totalDataSource: snapshot.totalDataSource,
        totalDataAnalysisResult: snapshot.totalDataAnalysisResult,
        callWorkload: snapshot.callWorkload,
      })),
      totalDataSource: snapshots.reduce((total, row) => total + row.totalDataSource, 0),
      totalDataAnalysisResult: snapshots.reduce((total, row) => total + row.totalDataAnalysisResult, 0),
      totalDataFollowupPhone: snapshots.reduce((total, row) => total + row.totalDataFollowupPhone, 0),
      callContacted: snapshots.reduce((total, row) => total + row.callContacted, 0),
      callUnreachable: snapshots.reduce((total, row) => total + row.callUnreachable, 0),
      callRejected: snapshots.reduce((total, row) => total + row.callRejected, 0),
      callWorkload: snapshots.reduce((total, row) => total + row.callWorkload, 0),
      totalProspect: snapshots.reduce((total, row) => total + row.totalProspect, 0),
      totalCustomerDeal: snapshots.reduce((total, row) => total + row.totalCustomerDeal, 0),
      totalUnitSold: snapshots.reduce((total, row) => total + row.totalUnitSold, 0),
      totalHotProspect: snapshots.reduce((total, row) => total + row.totalHotProspect, 0),
      totalLowProspect: snapshots.reduce((total, row) => total + row.totalLowProspect, 0),
      totalNotDeal: snapshots.reduce((total, row) => total + row.totalNotDeal, 0),
      sourceBreakdown: NIGURI_H1_SOURCE_CHANNELS.map((sourceCategory) => {
        const rows = snapshots.filter((row) => row.sourceCategory === sourceCategory);
        return {
          sourceCategory,
          totalDataSource: rows.reduce((total, row) => total + row.totalDataSource, 0),
          totalDataAnalysisResult: rows.reduce((total, row) => total + row.totalDataAnalysisResult, 0),
          totalDataFollowupPhone: rows.reduce((total, row) => total + row.totalDataFollowupPhone, 0),
          callContacted: rows.reduce((total, row) => total + row.callContacted, 0),
          callUnreachable: rows.reduce((total, row) => total + row.callUnreachable, 0),
          callRejected: rows.reduce((total, row) => total + row.callRejected, 0),
          callWorkload: rows.reduce((total, row) => total + row.callWorkload, 0),
          totalProspect: rows.reduce((total, row) => total + row.totalProspect, 0),
          totalCustomerDeal: rows.reduce((total, row) => total + row.totalCustomerDeal, 0),
          totalUnitSold: rows.reduce((total, row) => total + row.totalUnitSold, 0),
          totalHotProspect: rows.reduce((total, row) => total + row.totalHotProspect, 0),
          totalLowProspect: rows.reduce((total, row) => total + row.totalLowProspect, 0),
          totalNotDeal: rows.reduce((total, row) => total + row.totalNotDeal, 0),
          statusMetricsAvailable: rows.some((row) => row.statusMetricsAvailable),
          hasSnapshot: rows.length > 0,
        };
      }),
      hasSnapshot: snapshots.length > 0,
    });
  } catch (error) {
    console.error('Failed to load Niguri H1 data', error);
    return NextResponse.json({ ok: false, message: 'Data Niguri H1 gagal dimuat.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const dealerName = String(formData.get('dealer') ?? '').trim();
    const selectedMonth = String(formData.get('month') ?? '').trim();
    const action = String(formData.get('action') ?? '').trim();

    if (!(file instanceof File)) return NextResponse.json({ ok: false, message: 'File DataProspek atau DMMS wajib dipilih.' }, { status: 400 });
    if (!dealerName) return NextResponse.json({ ok: false, message: 'Dealer wajib dipilih.' }, { status: 400 });
    if (!validMonth(selectedMonth)) return NextResponse.json({ ok: false, message: 'Pilih bulan data yang valid.' }, { status: 400 });
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return NextResponse.json({ ok: false, message: 'Format file harus XLSX, XLS, atau CSV.' }, { status: 400 });

    const dealer = await prisma.dealer.findFirst({ where: { name: dealerName } });
    if (!dealer) return NextResponse.json({ ok: false, message: `Dealer "${dealerName}" belum terdaftar di master dealer.` }, { status: 422 });

    let sheets;
    try {
      sheets = await readWorkbookRows(file);
    } catch (error) {
      console.error('Failed to read Niguri H1 upload file', error);
      return NextResponse.json({ ok: false, message: 'File tidak dapat dibaca. Pastikan file Excel atau CSV tidak rusak.' }, { status: 422 });
    }
    const prospectSheet = sheets.find((item) => item.sheetName.toLowerCase().includes('prospek'));
    const sourceSheet = prospectSheet ?? sheets[0];
    const sourceHeaders = sourceSheet?.rows[0] ?? [];
    const isProspectData = sourceHeaders.some((header) => normalizeHeader(header) === 'channel_penjualan')
      && sourceHeaders.some((header) => normalizeHeader(header) === 'tgl_input_guestbook');
    if (isProspectData && sourceSheet) {
      const adminUser = await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' } });
      if (!adminUser) return NextResponse.json({ ok: false, message: 'Admin account not found. Seed demo users first.' }, { status: 500 });
      return importProspectWorkbook(file, dealer, sourceSheet.rows, adminUser.id, action === 'preview');
    }

    const sheet = sheets.find((item) => item.sheetName.toLowerCase().includes('niguri h1')) ?? sheets[0];
    if (!sheet || sheet.rows.length < 2) return NextResponse.json({ ok: false, message: 'File DMMS kosong atau sheet Niguri H1 tidak ditemukan.' }, { status: 422 });

    const [headerRow, ...dataRows] = sheet.rows;
    const headerIndexes = new Map((headerRow ?? []).map((header, index) => [normalizeHeader(header), index]));
    const columns = {
      sourceCategory: ['data_source_kategori', 'source_category', 'kategori_sumber_data'],
      totalDataSource: ['total_data_source'],
      totalDataAnalysisResult: ['total_data_analysis_result'],
      totalDataFollowupPhone: ['total_data_followup_phone', 'total_data_follow_up_phone'],
      totalProspect: ['total_prospect'],
      totalCustomerDeal: ['total_customer_deal'],
      totalUnitSold: ['total_unit_sold'],
    } as const;
    const missingHeaders = Object.entries(columns)
      .filter(([, aliases]) => !aliases.some((alias) => headerIndexes.has(normalizeHeader(alias))))
      .map(([field]) => field);
    if (missingHeaders.length > 0) {
      return NextResponse.json({
        ok: false,
        message: `Header file belum sesuai kontrak Niguri H1. Kolom belum ditemukan: ${missingHeaders.join(', ')}.`,
      }, { status: 422 });
    }

    const getCell = (row: unknown[], aliases: readonly string[]) => {
      const index = aliases.map(normalizeHeader).map((alias) => headerIndexes.get(alias)).find((candidate) => candidate !== undefined);
      return index === undefined ? undefined : row[index];
    };
    const parsedRows = dataRows.map((row) => ({
      sourceCategory: String(getCell(row, columns.sourceCategory) ?? '').trim(),
      totalDataSource: parseNonNegativeInteger(getCell(row, columns.totalDataSource)),
      totalDataAnalysisResult: parseNonNegativeInteger(getCell(row, columns.totalDataAnalysisResult)),
      totalDataFollowupPhone: parseNonNegativeInteger(getCell(row, columns.totalDataFollowupPhone)),
      totalProspect: parseNonNegativeInteger(getCell(row, columns.totalProspect)),
      totalCustomerDeal: parseNonNegativeInteger(getCell(row, columns.totalCustomerDeal)),
      totalUnitSold: parseNonNegativeInteger(getCell(row, columns.totalUnitSold)),
      raw: row,
    })).filter((row) => row.raw.some((value) => String(value ?? '').trim()));

    const invalidRows = parsedRows.filter((row) => !row.sourceCategory || row.totalDataSource === null || row.totalDataAnalysisResult === null || row.totalDataFollowupPhone === null || row.totalProspect === null || row.totalCustomerDeal === null || row.totalUnitSold === null);
    if (parsedRows.length === 0) return NextResponse.json({ ok: false, message: 'Tidak ada baris kategori Niguri H1 untuk disimpan.' }, { status: 422 });
    if (invalidRows.length > 0) return NextResponse.json({ ok: false, message: `${invalidRows.length} baris DMMS memiliki kategori kosong atau metrik bukan bilangan bulat >= 0.` }, { status: 422 });

    const adminUser = await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' } });
    if (!adminUser) return NextResponse.json({ ok: false, message: 'Admin account not found. Seed demo users first.' }, { status: 500 });

    const [year, month] = selectedMonth.split('-').map(Number);
    const snapshotMonth = new Date(Date.UTC(year, month - 1, 1));
    const batch = await prisma.importBatch.create({
      data: {
        fileName: file.name,
        fileType: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        status: 'PROCESSING',
        uploadedById: adminUser.id,
        rows: {
          create: parsedRows.map((row, index) => ({
            sheetName: sheet.sheetName,
            rowNumber: index + 2,
            rawData: safeRawJson({ row: row.raw, sourceMonth: selectedMonth, sourceCategory: row.sourceCategory }) as any,
            status: 'VALID',
            importedEntity: 'niguri-h1-snapshot',
          })),
        },
      },
    });
    const importRows = await prisma.importRow.findMany({ where: { batchId: batch.id }, orderBy: { rowNumber: 'asc' } });

    for (const [index, row] of parsedRows.entries()) {
      const metrics = {
        totalDataSource: row.totalDataSource!,
        totalDataAnalysisResult: row.totalDataAnalysisResult!,
        totalDataFollowupPhone: row.totalDataFollowupPhone!,
        callContacted: 0,
        callUnreachable: 0,
        callRejected: 0,
        callWorkload: 0,
        totalProspect: row.totalProspect!,
        totalCustomerDeal: row.totalCustomerDeal!,
        totalUnitSold: row.totalUnitSold!,
        totalHotProspect: 0,
        totalLowProspect: 0,
        totalNotDeal: 0,
        statusMetricsAvailable: false,
      };
      const snapshot = await prisma.niguriH1Snapshot.upsert({
        where: {
          dealerId_month_sourceCategory: {
            dealerId: dealer.id,
            month: snapshotMonth,
            sourceCategory: row.sourceCategory,
          },
        },
        update: metrics,
        create: { dealerId: dealer.id, month: snapshotMonth, sourceCategory: row.sourceCategory, ...metrics },
      });
      await prisma.importRow.update({
        where: { id: importRows[index].id },
        data: { status: 'IMPORTED', importedEntityId: snapshot.id },
      });
    }

    await prisma.importBatch.update({ where: { id: batch.id }, data: { status: 'COMPLETED' } });
    return NextResponse.json({ ok: true, batchId: batch.id, importedRows: parsedRows.length, month: selectedMonth, dealer: dealer.name, message: `${parsedRows.length} kategori Niguri H1 berhasil disimpan.` });
  } catch (error) {
    console.error('Failed to import Niguri H1 DMMS', error);
    return NextResponse.json({ ok: false, message: 'Gagal memproses file DMMS Niguri H1.' }, { status: 500 });
  }
}