import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { buildLcrMonitoringData } from '@/lib/lcr-monitoring';

export async function GET() {
  try {
    const records = await prisma.lcrCampaignRecord.findMany({
      select: {
        invoiceDate: true,
        isTreated: true,
        campaignCode: true,
        dealer: { select: { name: true, code: true } },
        vehicle: { select: { model: true } },
      },
    });

    const data = buildLcrMonitoringData(records.map((record) => ({
      invoiceDate: record.invoiceDate,
      isTreated: record.isTreated,
      campaignCode: record.campaignCode,
      dealer: record.dealer.name || record.dealer.code,
      motor: record.vehicle.model,
    })));

    return NextResponse.json({ ok: true, ...data });
  } catch (error) {
    console.error('LCR campaign monitoring summary load error:', error);
    return NextResponse.json(
      { ok: false, message: 'Data monitoring LCR gagal dimuat.' },
      { status: 500 },
    );
  }
}
