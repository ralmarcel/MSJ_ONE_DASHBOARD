import { NextResponse } from 'next/server';

import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';

const CONFIRMATION = 'HAPUS DATA LOCAL';

export async function POST(request: Request) {
  const session = await auth();

  if (!session?.user || session.user.role !== 'ADMIN') {
    return NextResponse.json({ ok: false, message: 'Akses ditolak.' }, { status: 403 });
  }

  if (process.env.NODE_ENV !== 'development') {
    return NextResponse.json({ ok: false, message: 'Reset data hanya tersedia di local development.' }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    if (body.confirmation !== CONFIRMATION) {
      return NextResponse.json({ ok: false, message: `Ketik "${CONFIRMATION}" untuk mengonfirmasi.` }, { status: 400 });
    }

    // The LCR campaign data is final master data and must survive a reset:
    // lcr_campaign_records, the vehicles/customers they point to, and dealers are kept.
    // Do not use TRUNCATE ... CASCADE on vehicles/customers/dealers here, it would wipe LCR.
    const deleted = await prisma.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe(`
        TRUNCATE TABLE
          "audit_logs",
          "import_rows",
          "h2_follow_ups",
          "lcr_follow_ups",
          "birthday_follow_ups",
          "event_registrations",
          "repair_orders",
          "h3_activation_leads",
          "prospect_leads",
          "niguri_h1_snapshots",
          "niguri_h3_snapshots",
          "h2_service_items",
          "h2_service_visits",
          "h3_part_items",
          "h1_sales",
          "h23_invoices",
          "import_batches",
          "lov_values"
        RESTART IDENTITY
      `);
      const vehicles = await transaction.$executeRawUnsafe(`
        DELETE FROM "vehicles" v
        WHERE NOT EXISTS (SELECT 1 FROM "lcr_campaign_records" r WHERE r.vehicle_id = v.id)
      `);
      const customers = await transaction.$executeRawUnsafe(`
        DELETE FROM "customers" c
        WHERE NOT EXISTS (SELECT 1 FROM "vehicles" v WHERE v.customer_id = c.id)
      `);

      return { reset: true, vehicles, customers, lcrKept: await transaction.lcrCampaignRecord.count() };
    }, { maxWait: 10000, timeout: 300000 });

    return NextResponse.json({
      ok: true,
      deleted,
      message: `Data bisnis berhasil dihapus. Data LCR (${deleted.lcrKept} record), dealer, dan akun user tetap dipertahankan.`,
    });
  } catch (error) {
    console.error('Failed to reset local business data:', error);
    return NextResponse.json({ ok: false, message: 'Reset gagal. Tidak ada perubahan yang diselesaikan.' }, { status: 500 });
  }
}
