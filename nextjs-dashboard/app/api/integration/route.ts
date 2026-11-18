import { NextResponse } from 'next/server';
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

export async function GET() {
  try {
    const customers = await prisma.customer.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        vehicles: true,
        h1Sales: { orderBy: { invoiceDate: 'desc' }, take: 1 },
        h23Invoices: {
          orderBy: { invoiceDate: 'desc' },
          take: 1,
          include: { serviceItems: true, partItems: true },
        },
        h2ServiceVisits: { orderBy: { serviceDate: 'desc' }, take: 1 },
        eventRegistrations: { orderBy: { eventDate: 'desc' }, take: 1 },
      },
    });

    const rows = customers.map((customer) => {
      const latestSale = customer.h1Sales[0];
      const latestInvoice = customer.h23Invoices[0];
      const latestServiceVisit = customer.h2ServiceVisits[0];
      const latestEvent = customer.eventRegistrations[0];
      const latestTransaction = [
        latestSale && { date: latestSale.invoiceDate, source: 'H1 Penjualan' },
        latestInvoice && {
          date: latestInvoice.invoiceDate,
          source: latestInvoice.serviceItems.length > 0 && latestInvoice.partItems.length > 0
            ? 'H2 Service + H3 Sparepart'
            : latestInvoice.serviceItems.length > 0 ? 'H2 Service' : 'H3 Sparepart',
        },
        latestServiceVisit && { date: latestServiceVisit.serviceDate, source: 'H2 Service' },
        latestEvent && { date: latestEvent.eventDate, source: 'AHASS Event' },
      ].filter((item) => item !== null).sort((left, right) => right.date.getTime() - left.date.getTime())[0];
      const latestDate = latestTransaction?.date ?? customer.createdAt;

      return {
        name: customer.name,
        phone: customer.phone ?? '',
        engine: customer.vehicles[0]?.engineNumber
          ?? latestServiceVisit?.engineNumber
          ?? latestEvent?.engineNumber
          ?? '',
        source: latestTransaction?.source ?? 'Master Customer',
        date: formatDateOnly(latestDate),
      };
    });

    const completeCustomers = rows.filter((row) => row.name && row.phone && row.engine).length;

    return NextResponse.json({
      rows,
      summary: {
        totalCustomers: rows.length,
        completeCustomers,
        incompleteCustomers: rows.length - completeCustomers,
      },
    });
  } catch (error) {
    console.error('Failed to load integrated customer data', error);
    return NextResponse.json(
      { ok: false, message: 'Data konsumen terintegrasi gagal dimuat.' },
      { status: 500 },
    );
  }
}
