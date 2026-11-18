import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { formatLcrAreaRing } from '@/lib/lcr-monitoring';

function isValidMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function formatDateOnly(value: Date | null): string {
  return value?.toISOString().slice(0, 10) ?? '';
}

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ ok: false, message: 'Silakan login untuk melihat detail pelanggan.' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const month = searchParams.get('month') ?? '';
  const type = searchParams.get('type');
  if (!isValidMonth(month) || (type !== 'total' && type !== 'treated' && type !== 'pending')) {
    return NextResponse.json({ ok: false, message: 'Filter periode atau jenis data LCR tidak valid.' }, { status: 400 });
  }

  try {
    const [year, monthNumber] = month.split('-').map(Number);
    const start = new Date(Date.UTC(year, monthNumber - 1, 1));
    const end = new Date(Date.UTC(year, monthNumber, 1));
    const [dealer, areaRing, motor] = [
      searchParams.get('dealer') ?? 'Semua',
      searchParams.get('ring') ?? 'Semua',
      searchParams.get('motor') ?? 'Semua',
    ];

    const records = await prisma.lcrCampaignRecord.findMany({
      where: { invoiceDate: { gte: start, lt: end } },
      select: {
        id: true,
        invoiceDate: true,
        isTreated: true,
        treatmentStatus: true,
        campaignCode: true,
        dealer: { select: { name: true, code: true } },
        vehicle: {
          select: {
            model: true,
            customer: { select: { name: true, phone: true } },
          },
        },
      },
    });

    const customers = records
      .filter((record) => {
        const recordDealer = record.dealer.name || record.dealer.code;
        const recordRing = formatLcrAreaRing(record.campaignCode);
        const recordMotor = record.vehicle.model || 'Tipe motor tidak diketahui';
        return (dealer === 'Semua' || recordDealer === dealer)
          && (areaRing === 'Semua' || recordRing === areaRing)
          && (motor === 'Semua' || recordMotor === motor)
          && (type === 'total' || (type === 'treated' ? record.isTreated : !record.isTreated));
      })
      .map((record) => ({
        id: record.id,
        name: record.vehicle.customer.name,
        phone: record.vehicle.customer.phone ?? '',
        dealer: record.dealer.name || record.dealer.code,
        areaRing: formatLcrAreaRing(record.campaignCode),
        motor: record.vehicle.model || 'Tipe motor tidak diketahui',
        status: record.isTreated ? 'Sudah LCR' : 'Belum LCR',
        treatmentStatus: record.treatmentStatus ?? '',
        date: formatDateOnly(record.invoiceDate),
      }))
      .sort((left, right) => left.name.localeCompare(right.name, 'id'));

    return NextResponse.json({ ok: true, customers });
  } catch (error) {
    console.error('LCR campaign detail load error:', error);
    return NextResponse.json({ ok: false, message: 'Detail data LCR gagal dimuat.' }, { status: 500 });
  }
}
