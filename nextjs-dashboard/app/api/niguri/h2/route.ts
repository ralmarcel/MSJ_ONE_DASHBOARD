import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

function formatDateOnly(value: Date | string | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const requestedMonth = searchParams.get('month') ?? '';
    const selectedMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth)
      ? requestedMonth
      : new Date().toISOString().slice(0, 7);
    const [year, month] = selectedMonth.split('-').map(Number);
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const nextMonthStart = new Date(Date.UTC(year, month, 1));

    const [serviceItems, serviceVisits] = await Promise.all([
      prisma.h2ServiceItem.findMany({
      where: {
        invoice: {
          invoiceDate: {
            gte: monthStart,
            lt: nextMonthStart,
          },
        },
      },
      include: {
        customer: true,
        vehicle: true,
        invoice: true,
      },
      orderBy: {
        invoice: {
          invoiceDate: 'desc',
        },
      },
      take: 200,
      }),
      prisma.h2ServiceVisit.findMany({
        where: { serviceDate: { gte: monthStart, lt: nextMonthStart } },
        include: { customer: true, vehicle: true },
        orderBy: { serviceDate: 'desc' },
        take: 200,
      }),
    ]);

    const rows = [
      ...serviceItems.map((row) => ({
        name: row.customer?.name ?? 'Customer tidak diketahui',
        phone: row.customer?.phone ?? '',
        motor: row.vehicle?.model ?? row.vehicle?.engineNumber ?? '-',
        contact: row.customerId ? 'Terhubung' : 'Belum FU',
        progress: row.description || 'Belum Service',
        date: formatDateOnly(row.invoice.invoiceDate),
      })),
      ...serviceVisits.map((visit) => ({
        name: visit.customer?.name ?? visit.customerName ?? 'Customer tidak diketahui',
        phone: visit.customer?.phone ?? visit.phone ?? '',
        motor: visit.vehicle?.model ?? visit.vehicle?.engineNumber ?? visit.engineNumber ?? visit.plateNumber ?? '-',
        contact: visit.customerId ? 'Terhubung' : 'Belum FU',
        progress: visit.serviceType || visit.visitReason || 'Service tercatat',
        date: formatDateOnly(visit.serviceDate),
      })),
    ].sort((left, right) => right.date.localeCompare(left.date)).slice(0, 200);

    return NextResponse.json({ rows });
  } catch (error) {
    console.error('Failed to load Niguri H2 data', error);
    return NextResponse.json(
      { ok: false, message: 'Data Niguri H2 gagal dimuat.' },
      { status: 500 },
    );
  }
}
