import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { buildH1HeaderMap, hasH1NumericOverflow, normalizeH1Header, normalizeH1Row } from '@/lib/import/h1';
import type { NormalizedH1Row } from '@/lib/import/h1';
import { safeRawJson } from '@/lib/upload-safe';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const DB_CHUNK_SIZE = 500;
const ROW_CHUNK_SIZE = 200;

type SourceEntry = {
  rowNumber: number;
  item: NormalizedH1Row;
  repeatedHeader: boolean;
};

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function normalizeDealerCode(value: string | null): string {
  const code = (value || 'DEALER')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();

  return code || 'DEALER';
}

function normalizeCustomerName(value: string | null): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    const nextCharacter = line[index + 1];

    if (character === '"') {
      if (quoted && nextCharacter === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ',' && !quoted) {
      cells.push(current.trim());
      current = '';
    } else {
      current += character;
    }
  }

  cells.push(current.trim());
  return cells;
}

async function readH1Rows(file: File): Promise<string[][]> {
  const isCsv = file.name.toLowerCase().endsWith('.csv') || file.type.includes('csv');

  if (isCsv) {
    const text = await file.text();
    return text
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map(parseCsvLine);
  }

  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  return firstSheet
    ? XLSX.utils.sheet_to_json(firstSheet, { header: 1, raw: false, defval: '' }) as string[][]
    : [];
}

function isBlankRow(cells: string[]): boolean {
  return cells.every((cell) => String(cell ?? '').trim() === '');
}

function isSameSale(first: NormalizedH1Row, second: NormalizedH1Row): boolean {
  return JSON.stringify(first.raw) === JSON.stringify(second.raw);
}

async function updateRows(
  rowIds: string[],
  data: { status: 'IMPORTED' | 'WARNING'; importedEntity?: string },
) {
  for (const rowIdsChunk of chunks(rowIds, DB_CHUNK_SIZE)) {
    await prisma.importRow.updateMany({
      where: { id: { in: rowIdsChunk } },
      data,
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const sourceMonth = String(formData.get('month') ?? '').trim() || null;

    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, message: 'File wajib diunggah.' }, { status: 400 });
    }
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ ok: false, message: 'Ukuran file maksimal 10 MB.' }, { status: 413 });
    }

    const rows = await readH1Rows(file);
    if (rows.length < 2) {
      return NextResponse.json({ ok: false, message: 'File minimal harus berisi header dan satu baris data.' }, { status: 400 });
    }

    const headers = rows[0].map((header) => String(header ?? '').trim());
    const mappedHeaders = buildH1HeaderMap(headers);
    const mappedFields = new Set(Object.values(mappedHeaders));
    const missingHeaders = ['no', 'kode_dealer', 'tanggal_faktur', 'nomor_mesin']
      .filter((header) => !mappedFields.has(header));

    if (missingHeaders.length > 0) {
      return NextResponse.json({
        ok: false,
        message: 'Header file H1 tidak cocok dengan format penjualan.',
        missingHeaders,
      }, { status: 422 });
    }

    const sourceEntries: SourceEntry[] = rows
      .slice(1)
      .flatMap((cells, index) => {
        if (isBlankRow(cells)) return [];
        const row = Object.fromEntries(
          headers.map((header, columnIndex) => [
            mappedHeaders[normalizeH1Header(header) ?? ''] ?? header,
            cells[columnIndex] ?? '',
          ]),
        );
        const repeatedHeader = headers.every((header, columnIndex) =>
          normalizeH1Header(String(cells[columnIndex] ?? '')) === normalizeH1Header(header),
        );
        return [{
          rowNumber: index + 2,
          item: normalizeH1Row(row),
          repeatedHeader,
        }];
      });

    if (sourceEntries.length === 0) {
      return NextResponse.json({ ok: false, message: 'File tidak berisi baris data.' }, { status: 400 });
    }

    const adminUser = await prisma.user.findFirst({
      where: { role: 'ADMIN' },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!adminUser) {
      return NextResponse.json({ ok: false, message: 'Admin account not found. Seed demo users first.' }, { status: 500 });
    }

    const batch = await prisma.importBatch.create({
      data: {
        fileName: file.name,
        fileType: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        status: 'PROCESSING',
        uploadedById: adminUser.id,
      },
    });

    try {
      for (const entryChunk of chunks(sourceEntries, DB_CHUNK_SIZE)) {
        await prisma.importRow.createMany({
          data: entryChunk.map((entry) => ({
            batchId: batch.id,
            sheetName: 'H1',
            rowNumber: entry.rowNumber,
            rawData: safeRawJson({
              row: entry.item.raw,
              headerMap: mappedHeaders,
              sourceMonth,
            }) as Prisma.InputJsonValue,
            status: 'PENDING',
            importedEntity: 'h1-sale',
          })),
        });
      }

      const importRows = await prisma.importRow.findMany({
        where: { batchId: batch.id, sheetName: 'H1' },
        orderBy: { rowNumber: 'asc' },
        select: { id: true, rowNumber: true },
      });
      const rowIdByNumber = new Map(importRows.map((row) => [row.rowNumber, row.id]));

      let importedCustomers = 0;
      let updatedCustomers = 0;
      let importedSales = 0;
      let duplicateRows = 0;
      let warningCount = 0;
      const importedRowIds: string[] = [];
      const seenSales = new Map<string, NormalizedH1Row>();
      const dealerCache = new Map<string, { id: string }>();

      for (const entryChunk of chunks(sourceEntries, ROW_CHUNK_SIZE)) {
        const engineNumbers = [...new Set(entryChunk.map(({ item }) => item.nomor_mesin).filter((value): value is string => Boolean(value)))];
        const nics = [...new Set(entryChunk.map(({ item }) => item.no_ktp).filter((value): value is string => Boolean(value)))];
        const taxIdentifiers = [...new Set(entryChunk.map(({ item }) => item.tax_identifier).filter((value): value is string => Boolean(value)))];
        const phones = [...new Set(entryChunk.flatMap(({ item }) => [item.no_hp, item.no_telp]).filter((value): value is string => Boolean(value)))];

        const vehicles = engineNumbers.length > 0
          ? await prisma.vehicle.findMany({
            where: { engineNumber: { in: engineNumbers } },
            include: { customer: true },
          })
          : [];
        const vehicleByEngine = new Map(vehicles.map((vehicle) => [vehicle.engineNumber, vehicle]));

        const identityFilters = [
          ...(nics.length > 0 ? [{ nik: { in: nics } }] : []),
          ...(taxIdentifiers.length > 0 ? [{ taxIdentifier: { in: taxIdentifiers } }] : []),
          ...(phones.length > 0 ? [{ phone: { in: phones } }] : []),
        ];
        const customers = identityFilters.length > 0
          ? await prisma.customer.findMany({ where: { OR: identityFilters } })
          : [];
        const customerByNik = new Map(customers.flatMap((customer) => customer.nik ? [[customer.nik, customer] as const] : []));
        const customerByTax = new Map(customers.flatMap((customer) => customer.taxIdentifier ? [[customer.taxIdentifier, customer] as const] : []));
        const customerByPhone = new Map(customers.flatMap((customer) => customer.phone ? [[customer.phone, customer] as const] : []));

        for (const entry of entryChunk) {
          const { item, rowNumber, repeatedHeader } = entry;
          const importRowId = rowIdByNumber.get(rowNumber);
          if (!importRowId) throw new Error(`Missing import row for source row ${rowNumber}.`);

          let warning: string | null = null;
          if (repeatedHeader) warning = 'REPEATED_HEADER_ROW';
          else if (item.no === null || !item.tanggal_faktur) warning = 'MISSING_SOURCE_NUMBER_OR_INVOICE_DATE';
          else if (!item.kode_dealer) warning = 'MISSING_DEALER_CODE';
          else if (!item.nomor_mesin) warning = 'MISSING_ENGINE_NUMBER';
          else if (hasH1NumericOverflow(item)) warning = 'NUMERIC_VALUE_OUT_OF_RANGE';
          else if (!item.nama_konsumen && !item.no_ktp && !item.tax_identifier && !item.no_hp && !item.no_telp) {
            warning = 'MISSING_CUSTOMER_IDENTITY';
          }

          if (warning) {
            warningCount += 1;
            await prisma.importRow.update({
              where: { id: importRowId },
              data: { status: 'WARNING', errorMessage: warning },
            });
            continue;
          }

          if (item.no === null || !item.tanggal_faktur || !item.nomor_mesin) {
            throw new Error(`H1 source row ${rowNumber} passed validation without required sale fields.`);
          }

          const saleKey = `${normalizeDealerCode(item.kode_dealer)}:${item.no}:${item.tanggal_faktur.toISOString().slice(0, 10)}`;
          const existingSource = seenSales.get(saleKey);
          if (existingSource) {
            duplicateRows += 1;
            const duplicateWarning = isSameSale(existingSource, item)
              ? 'DUPLICATE_SOURCE_ROW'
              : 'DUPLICATE_H1_SALE_CONFLICT';
            warningCount += 1;
            await prisma.importRow.update({
              where: { id: importRowId },
              data: { status: 'WARNING', errorMessage: duplicateWarning },
            });
            continue;
          }
          seenSales.set(saleKey, item);

          const dealerCode = normalizeDealerCode(item.kode_dealer);
          let dealer = dealerCache.get(dealerCode);
          if (!dealer) {
            dealer = await prisma.dealer.upsert({
              where: { code: dealerCode },
              // Keep the existing dealer name (e.g. "MITRA SEHATI JAYA" set by LCR).
              update: {},
              create: { code: dealerCode, name: item.kode_dealer || 'Dealer' },
              select: { id: true },
            });
            dealerCache.set(dealerCode, dealer);
          }

          let vehicle = item.nomor_mesin ? vehicleByEngine.get(item.nomor_mesin) : undefined;

          const identityMatches = [
            item.no_ktp ? customerByNik.get(item.no_ktp) : undefined,
            item.tax_identifier ? customerByTax.get(item.tax_identifier) : undefined,
            item.no_hp ? customerByPhone.get(item.no_hp) : undefined,
            item.no_telp ? customerByPhone.get(item.no_telp) : undefined,
          ].filter((match): match is NonNullable<typeof match> => Boolean(match));
          const identityCustomerIds = new Set(identityMatches.map((match) => match.id));
          if (identityCustomerIds.size > 1 || (vehicle && identityMatches.some((match) => match.id !== vehicle!.customerId))) {
            warningCount += 1;
            await prisma.importRow.update({
              where: { id: importRowId },
              data: { status: 'WARNING', errorMessage: 'CUSTOMER_VEHICLE_IDENTITY_CONFLICT' },
            });
            continue;
          }

          let customer = identityMatches[0];
          if (!customer && vehicle) customer = vehicle.customer;

          const customerName = item.nama_konsumen?.trim() || 'Unknown Customer';
          const normalizedName = normalizeCustomerName(customerName);
          if (customer) {
            updatedCustomers += 1;
            const canUpdateName = !customer.name.trim()
              || customer.name.toLowerCase() === 'unknown customer'
              || normalizeCustomerName(customer.name) === normalizedName;
            customer = await prisma.customer.update({
              where: { id: customer.id },
              data: {
                name: canUpdateName ? customerName : undefined,
                normalizedName: canUpdateName ? normalizedName : undefined,
                nik: item.no_ktp || undefined,
                taxIdentifier: item.tax_identifier || undefined,
                birthDate: item.tanggal_lahir || undefined,
                phone: item.no_hp || item.no_telp || undefined,
                alternatePhone: item.no_hp && item.no_telp && item.no_hp !== item.no_telp
                  ? item.no_telp
                  : undefined,
                email: item.email || undefined,
              },
            });
          } else {
            customer = await prisma.customer.create({
              data: {
                name: customerName,
                normalizedName,
                nik: item.no_ktp,
                taxIdentifier: item.tax_identifier,
                birthDate: item.tanggal_lahir,
                phone: item.no_hp || item.no_telp,
                alternatePhone: item.no_hp && item.no_telp && item.no_hp !== item.no_telp
                  ? item.no_telp
                  : null,
                email: item.email,
                contactIdentityStatus: item.no_ktp || item.tax_identifier || item.no_hp || item.no_telp
                  ? 'VERIFIED'
                  : 'UNVERIFIED',
              },
            });
            importedCustomers += 1;
          }

          if (customer.nik) customerByNik.set(customer.nik, customer);
          if (customer.taxIdentifier) customerByTax.set(customer.taxIdentifier, customer);
          if (customer.phone) customerByPhone.set(customer.phone, customer);

          const engineNumber = item.nomor_mesin!;
          if (vehicle) {
            vehicle = await prisma.vehicle.update({
              where: { id: vehicle.id },
              data: {
                engineNumber,
                customerId: customer.id,
                frameNumber: item.nomor_rangka || vehicle.frameNumber,
                model: item.tipe_dan_warna || vehicle.model,
              },
              include: { customer: true },
            });
          } else {
            vehicle = await prisma.vehicle.create({
              data: {
                engineNumber,
                frameNumber: item.nomor_rangka || `UNKNOWN-${engineNumber}`,
                customerId: customer.id,
                model: item.tipe_dan_warna,
              },
              include: { customer: true },
            });
          }
          vehicleByEngine.set(vehicle.engineNumber, vehicle);

          await prisma.h1Sale.upsert({
            where: {
              dealerId_sourceNo_invoiceDate: {
                dealerId: dealer.id,
                sourceNo: item.no,
                invoiceDate: item.tanggal_faktur,
              },
            },
            update: {
              customerId: customer.id,
              vehicleId: vehicle.id,
              paymentType: item.jenis_bayar || 'UNKNOWN',
              leasingCode: item.kode_leasing || undefined,
              tenor: item.tenor ?? undefined,
              downPayment: item.uang_muka === null ? undefined : String(item.uang_muka),
              verifiedDownPayment: item.uang_muka_verifikasi === null ? undefined : String(item.uang_muka_verifikasi),
              verifiedTenor: item.tenor_verifikasi ?? undefined,
              verifiedInstallment: item.cicilan_verifikasi === null ? undefined : String(item.cicilan_verifikasi),
              status: item.status_faktur || undefined,
              verificationStatus: item.status_verifikasi || undefined,
              ring: item.ring || undefined,
              salesForceCode: item.kode_sales_force || undefined,
              salesForce: item.sales_force || undefined,
              salesName: item.sales_name || undefined,
              discountAmount: item.total_diskon === null ? undefined : String(item.total_diskon),
              importRowId,
            },
            create: {
              sourceNo: item.no,
              dealerId: dealer.id,
              customerId: customer.id,
              vehicleId: vehicle.id,
              invoiceDate: item.tanggal_faktur,
              paymentType: item.jenis_bayar || 'UNKNOWN',
              leasingCode: item.kode_leasing,
              tenor: item.tenor,
              downPayment: item.uang_muka === null ? null : String(item.uang_muka),
              verifiedDownPayment: item.uang_muka_verifikasi === null ? null : String(item.uang_muka_verifikasi),
              verifiedTenor: item.tenor_verifikasi,
              verifiedInstallment: item.cicilan_verifikasi === null ? null : String(item.cicilan_verifikasi),
              status: item.status_faktur,
              verificationStatus: item.status_verifikasi,
              ring: item.ring,
              salesForceCode: item.kode_sales_force,
              salesForce: item.sales_force,
              salesName: item.sales_name,
              discountAmount: item.total_diskon === null ? null : String(item.total_diskon),
              importRowId,
            },
          });

          importedSales += 1;
          importedRowIds.push(importRowId);
        }
      }

      await updateRows(importedRowIds, { status: 'IMPORTED', importedEntity: 'h1-sale' });
      await prisma.importBatch.update({
        where: { id: batch.id },
        data: { status: warningCount > 0 ? 'COMPLETED_WITH_WARNINGS' : 'COMPLETED' },
      });

      return NextResponse.json({
        ok: true,
        batchId: batch.id,
        headerMap: mappedHeaders,
        totalRows: sourceEntries.length,
        importedRows: importedSales,
        importedCustomers,
        updatedCustomers,
        duplicateRows,
        warningRows: warningCount,
        warnings: warningCount,
        message: `Data H1 berhasil diproses: ${importedSales} penjualan, ${warningCount} baris perlu ditinjau.`,
      });
    } catch (error) {
      console.error(`H1 import batch ${batch.id} failed`, error);
      await prisma.importBatch.update({
        where: { id: batch.id },
        data: { status: 'FAILED' },
      });
      return NextResponse.json({
        ok: false,
        batchId: batch.id,
        message: 'Impor H1 gagal dan batch ditandai gagal. Periksa log server untuk detail.',
      }, { status: 500 });
    }
  } catch (error) {
    console.error('Failed to accept H1 upload', error);
    return NextResponse.json({ ok: false, message: 'File H1 gagal dibaca atau disimpan.' }, { status: 500 });
  }
}
