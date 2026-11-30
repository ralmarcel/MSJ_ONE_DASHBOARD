import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import type { Customer, Prisma, Vehicle } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  buildH2ServiceHeaderMap,
  isRepeatedH2ServiceHeader,
  isH2ServiceVisitHeaders,
  normalizeH2ServiceRow,
  resolveH2ServiceCustomer,
} from '@/lib/import/h2-service';
import type { NormalizedH2ServiceRow } from '@/lib/import/h2-service';
import { safeRawJson } from '@/lib/upload-safe';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const DB_CHUNK_SIZE = 500;

type VehicleWithCustomer = Vehicle & { customer: Customer };

type SourceEntry = {
  rowNumber: number;
  item: NormalizedH2ServiceRow;
  fingerprint: string;
  repeatedHeader: boolean;
};

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function normalizeText(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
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

function isBlankRow(cells: string[]): boolean {
  return cells.every((cell) => String(cell ?? '').trim() === '');
}

function isUsableEngineNumber(value: string | null): value is string {
  return Boolean(value && value.length >= 8 && value.length <= 17);
}

function createFingerprint(item: NormalizedH2ServiceRow): string {
  const { raw: _raw, ...values } = item;
  const canonical = {
    ...values,
    serviceDate: values.serviceDate?.toISOString().slice(0, 10) ?? null,
  };
  return createHash('sha256').update(JSON.stringify({ canonical, raw: item.raw })).digest('hex');
}

async function readSheets(file: File): Promise<Array<{ sheetName: string; rows: string[][] }>> {
  const isCsv = file.name.toLowerCase().endsWith('.csv') || file.type.includes('csv');
  if (isCsv) {
    const text = await file.text();
    return [{
      sheetName: 'Data',
      rows: text.split(/\r?\n/).filter((line) => line.trim()).map(parseCsvLine),
    }];
  }

  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
  return workbook.SheetNames.map((sheetName) => ({
    sheetName,
    rows: XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
      header: 1,
      raw: false,
      defval: '',
    }) as string[][],
  }));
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

    const sheets = await readSheets(file);
    const targetSheet = sheets
      .map((sheet) => ({
        ...sheet,
        headerIndex: sheet.rows.findIndex((row) => isH2ServiceVisitHeaders(row.map((cell) => String(cell ?? '')))),
      }))
      .find((sheet) => sheet.headerIndex >= 0);

    if (!targetSheet) {
      return NextResponse.json({
        ok: false,
        message: 'Format file H2 tidak dikenali. Pastikan ada kolom NoMesin, Tgl Service, Nama, dan Jenis Service.',
      }, { status: 422 });
    }

    const headers = targetSheet.rows[targetSheet.headerIndex].map((header) => String(header ?? '').trim());
    const mappedHeaders = buildH2ServiceHeaderMap(headers);
    const entries: SourceEntry[] = targetSheet.rows
      .slice(targetSheet.headerIndex + 1)
      .flatMap((cells, index) => {
        const values = cells.map((cell) => String(cell ?? ''));
        if (isBlankRow(values)) return [];

        const source = Object.fromEntries(
          headers.map((header, columnIndex) => [
            mappedHeaders[normalizeText(header)] ?? header,
            values[columnIndex] ?? '',
          ]),
        );
        const item = normalizeH2ServiceRow(source);
        return [{
          rowNumber: targetSheet.headerIndex + index + 2,
          item,
          fingerprint: createFingerprint(item),
          repeatedHeader: isRepeatedH2ServiceHeader(headers, values),
        }];
      });

    if (entries.length === 0) {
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
      for (const entryChunk of chunks(entries, DB_CHUNK_SIZE)) {
        await prisma.importRow.createMany({
          data: entryChunk.map((entry) => ({
            batchId: batch.id,
            sheetName: targetSheet.sheetName,
            rowNumber: entry.rowNumber,
            rawData: safeRawJson({
              row: entry.item.raw,
              headerMap: mappedHeaders,
              sourceMonth,
            }) as Prisma.InputJsonValue,
            status: 'PENDING',
            importedEntity: 'h2-service-visit',
          })),
        });
      }

      const importRows = await prisma.importRow.findMany({
        where: { batchId: batch.id, sheetName: targetSheet.sheetName },
        orderBy: { rowNumber: 'asc' },
        select: { id: true, rowNumber: true },
      });
      const rowIdByNumber = new Map(importRows.map((row) => [row.rowNumber, row.id]));

      const warningByRowNumber = new Map<number, string>();
      const seenFingerprints = new Set<string>();
      const duplicateCandidates: SourceEntry[] = [];
      const visitEntries: SourceEntry[] = [];
      for (const entry of entries) {
        if (entry.repeatedHeader) {
          warningByRowNumber.set(entry.rowNumber, 'REPEATED_HEADER_ROW');
          continue;
        }
        if (!entry.item.serviceDate) {
          warningByRowNumber.set(entry.rowNumber, 'INVALID_SERVICE_DATE');
          continue;
        }
        if (seenFingerprints.has(entry.fingerprint)) {
          warningByRowNumber.set(entry.rowNumber, 'DUPLICATE_SOURCE_ROW');
          duplicateCandidates.push(entry);
          continue;
        }
        seenFingerprints.add(entry.fingerprint);
        visitEntries.push(entry);
      }

      const existingFingerprints = new Set<string>();
      for (const fingerprintChunk of chunks(visitEntries.map((entry) => entry.fingerprint), DB_CHUNK_SIZE)) {
        const existing = await prisma.h2ServiceVisit.findMany({
          where: { sourceFingerprint: { in: fingerprintChunk } },
          select: { sourceFingerprint: true },
        });
        for (const record of existing) existingFingerprints.add(record.sourceFingerprint);
      }

      const newVisits: SourceEntry[] = [];
      for (const entry of visitEntries) {
        if (existingFingerprints.has(entry.fingerprint)) {
          warningByRowNumber.set(entry.rowNumber, 'DUPLICATE_EXISTING_RECORD');
          duplicateCandidates.push(entry);
        } else {
          newVisits.push(entry);
        }
      }

      const customerByPhone = new Map<string, Customer>();
      const customerByEngine = new Map<string, Customer>();
      const vehicleByEngine = new Map<string, VehicleWithCustomer>();
      const persistedVisits: Array<{
        entry: SourceEntry;
        customerId: string | null;
        vehicleId: string | null;
      }> = [];
      let importedCustomers = 0;
      let updatedCustomers = 0;
      let importedVehicles = 0;

      for (const visitChunk of chunks(newVisits, DB_CHUNK_SIZE)) {
        const engineNumbers = [...new Set(visitChunk
          .map(({ item }) => item.engineNumber)
          .filter(isUsableEngineNumber))]
          .filter((value) => !vehicleByEngine.has(value));
        const phones = [...new Set(visitChunk
          .flatMap(({ item }) => [item.phone, item.alternatePhone])
          .filter((value): value is string => Boolean(value)))]
          .filter((value) => !customerByPhone.has(value));

        if (engineNumbers.length > 0) {
          const vehicles = await prisma.vehicle.findMany({
            where: { engineNumber: { in: engineNumbers } },
            include: { customer: true },
          });
          for (const vehicle of vehicles) {
            vehicleByEngine.set(vehicle.engineNumber, vehicle);
            customerByEngine.set(vehicle.engineNumber, vehicle.customer);
            if (vehicle.customer.phone) customerByPhone.set(vehicle.customer.phone, vehicle.customer);
          }
        }

        if (phones.length > 0) {
          const customers = await prisma.customer.findMany({
            where: { phone: { in: phones } },
          });
          for (const customer of customers) customerByPhone.set(customer.phone!, customer);
        }

        for (const entry of visitChunk) {
          const { item } = entry;
          const validEngine = item.engineNumber
          && isUsableEngineNumber(item.engineNumber)
            ? item.engineNumber
            : null;
          let vehicle = validEngine ? vehicleByEngine.get(validEngine) : null;
          const vehicleOwner = validEngine ? customerByEngine.get(validEngine) ?? null : null;
          const phoneCustomer = (item.phone ? customerByPhone.get(item.phone) : null)
            ?? (item.alternatePhone ? customerByPhone.get(item.alternatePhone) : null)
            ?? null;
          const { customer: resolvedCustomer, identityConflict } = resolveH2ServiceCustomer(vehicleOwner, phoneCustomer);
          let customer = resolvedCustomer;
          let linkedVehicle = vehicle;
          if (identityConflict) {
            customer = null;
            linkedVehicle = null;
            warningByRowNumber.set(entry.rowNumber, 'ENGINE_PHONE_IDENTITY_CONFLICT');
          }

          if (!identityConflict && !customer && (validEngine || item.phone || item.alternatePhone)) {
            const name = item.customerName?.trim() || 'Unknown Customer';
            customer = await prisma.customer.create({
              data: {
                name,
                normalizedName: normalizeCustomerName(name),
                phone: item.phone || item.alternatePhone,
                alternatePhone: item.phone && item.alternatePhone && item.phone !== item.alternatePhone
                  ? item.alternatePhone
                  : null,
                email: item.email,
                contactIdentityStatus: item.phone || item.alternatePhone ? 'VERIFIED' : 'UNVERIFIED',
              },
            });
            importedCustomers += 1;
          } else if (!identityConflict && customer) {
            const canUpdateName = !customer.name.trim()
              || customer.name.toLowerCase() === 'unknown customer'
              || normalizeCustomerName(customer.name) === normalizeCustomerName(item.customerName);
            const updateData = {
              name: canUpdateName && item.customerName ? item.customerName : undefined,
              normalizedName: canUpdateName && item.customerName
                ? normalizeCustomerName(item.customerName)
                : undefined,
              phone: !customer.phone ? item.phone || item.alternatePhone || undefined : undefined,
              alternatePhone: !customer.alternatePhone && item.phone && item.alternatePhone
                && item.phone !== item.alternatePhone
                ? item.alternatePhone
                : undefined,
              email: !customer.email ? item.email || undefined : undefined,
            };
            if (Object.values(updateData).some((value) => value !== undefined)) {
              customer = await prisma.customer.update({
                where: { id: customer.id },
                data: updateData,
              });
              updatedCustomers += 1;
            }
          }

          if (customer) {
            if (customer.phone) customerByPhone.set(customer.phone, customer);
            if (item.alternatePhone) customerByPhone.set(item.alternatePhone, customer);
          }

          if (validEngine && customer && !linkedVehicle) {
            linkedVehicle = await prisma.vehicle.create({
              data: {
                engineNumber: validEngine,
                frameNumber: item.frameNumber || `UNKNOWN-${validEngine}`,
                plateNumber: item.plateNumber,
                customerId: customer.id,
              },
              include: { customer: true },
            });
            vehicleByEngine.set(validEngine, linkedVehicle);
            customerByEngine.set(validEngine, linkedVehicle.customer);
            importedVehicles += 1;
          } else if (linkedVehicle && item.plateNumber && !linkedVehicle.plateNumber) {
            linkedVehicle = await prisma.vehicle.update({
              where: { id: linkedVehicle.id },
              data: { plateNumber: item.plateNumber },
              include: { customer: true },
            });
            vehicleByEngine.set(linkedVehicle.engineNumber, linkedVehicle);
          }

          const rowId = rowIdByNumber.get(entry.rowNumber);
          if (!rowId) throw new Error(`Missing import row for source row ${entry.rowNumber}.`);
          persistedVisits.push({
            entry,
            customerId: customer?.id ?? linkedVehicle?.customerId ?? null,
            vehicleId: linkedVehicle?.id ?? null,
          });
        }
      }

      const importedRowIds: string[] = [];
      const unlinkedVisitRowIds: string[] = [];
      let importedVisits = 0;
      for (const persistedChunk of chunks(persistedVisits, DB_CHUNK_SIZE)) {
        const visitRecords = persistedChunk.map(({ entry, customerId, vehicleId }) => ({
          sourceFingerprint: entry.fingerprint,
          importRowId: rowIdByNumber.get(entry.rowNumber)!,
          customerId,
          vehicleId,
          serviceDate: entry.item.serviceDate!,
          plateNumber: entry.item.plateNumber,
          engineNumber: entry.item.engineNumber,
          frameNumber: entry.item.frameNumber,
          customerName: entry.item.customerName,
          phone: entry.item.phone,
          alternatePhone: entry.item.alternatePhone,
          address: entry.item.address,
          village: entry.item.village,
          district: entry.item.district,
          city: entry.item.city,
          serviceType: entry.item.serviceType,
          quantity: entry.item.quantity,
          visitReason: entry.item.visitReason,
          personBringing: entry.item.personBringing,
          relationshipToOwner: entry.item.relationshipToOwner,
          sellerDealerName: entry.item.sellerDealerName,
          email: entry.item.email,
        }));
        await prisma.h2ServiceVisit.createMany({ data: visitRecords });

        for (const { entry } of persistedChunk) {
          const rowId = rowIdByNumber.get(entry.rowNumber)!;
          if (!isUsableEngineNumber(entry.item.engineNumber) && !entry.item.plateNumber) {
            warningByRowNumber.set(entry.rowNumber, 'MISSING_VEHICLE_IDENTIFIER');
            unlinkedVisitRowIds.push(rowId);
          } else {
            importedRowIds.push(rowId);
          }
        }
        importedVisits += persistedChunk.length;
      }

      await updateRows(importedRowIds, { status: 'IMPORTED', importedEntity: 'h2-service-visit' });
      await updateRows(unlinkedVisitRowIds, { status: 'WARNING', importedEntity: 'h2-service-visit' });
      for (const [rowNumber, warning] of warningByRowNumber) {
        const rowId = rowIdByNumber.get(rowNumber);
        if (!rowId) throw new Error(`Missing import row for source row ${rowNumber}.`);
        await prisma.importRow.update({
          where: { id: rowId },
          data: { status: 'WARNING', errorMessage: warning },
        });
      }

      const warningCount = warningByRowNumber.size;
      // Rows whose visit is already stored (re-upload of the same data) are skipped
      // on purpose; they are not problems the user has to review.
      const alreadyStoredRows = [...warningByRowNumber.values()].filter((warning) => warning === 'DUPLICATE_EXISTING_RECORD').length;
      const reviewRows = warningCount - alreadyStoredRows;
      await prisma.importBatch.update({
        where: { id: batch.id },
        data: { status: reviewRows > 0 ? 'COMPLETED_WITH_WARNINGS' : 'COMPLETED' },
      });

      return NextResponse.json({
        ok: true,
        batchId: batch.id,
        importType: 'H2',
        sheetName: targetSheet.sheetName,
        headerMap: mappedHeaders,
        totalRows: entries.length,
        importedRows: importedVisits,
        importedCustomers,
        updatedCustomers,
        importedVehicles,
        duplicateRows: duplicateCandidates.length,
        alreadyStoredRows,
        warningRows: reviewRows,
        warnings: reviewRows,
        message: `Data kunjungan H2 berhasil diproses: ${importedVisits} kunjungan baru`
          + (alreadyStoredRows > 0 ? `, ${alreadyStoredRows} sudah ada sebelumnya (dilewati)` : '')
          + `, ${reviewRows} baris perlu ditinjau.`,
      });
    } catch (error) {
      console.error(`H2 service import batch ${batch.id} failed`, error);
      await prisma.importBatch.update({
        where: { id: batch.id },
        data: { status: 'FAILED' },
      });
      return NextResponse.json({
        ok: false,
        batchId: batch.id,
        message: 'Impor H2 gagal dan batch ditandai gagal. Periksa log server untuk detail.',
      }, { status: 500 });
    }
  } catch (error) {
    console.error('Failed to accept H2 service upload', error);
    return NextResponse.json({ ok: false, message: 'File H2 gagal dibaca atau disimpan.' }, { status: 500 });
  }
}
