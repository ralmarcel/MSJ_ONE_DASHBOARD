import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { compareH3IdentityToH23, normalizeH3CustomerName, normalizeH3Phone } from '@/lib/import/h3-activate';

function formatDateTimeWita(value: Date | string | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const formatted = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Makassar',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  return `${formatted} WITA`;
}

function getWitaMonthRange(value: string) {
  const [year, month] = value.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1) - 8 * 60 * 60 * 1000);
  const end = new Date(Date.UTC(year, month, 1) - 8 * 60 * 60 * 1000);
  return { start, end };
}

function getWitaMonth(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  return `${parts.find((part) => part.type === 'year')?.value}-${parts.find((part) => part.type === 'month')?.value}`;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const selectedMonth = searchParams.get('month') ?? new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Makassar',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date());
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)) {
      return NextResponse.json({ ok: false, message: 'Format bulan harus YYYY-MM.' }, { status: 400 });
    }
    const { start: monthStart, end: monthEnd } = getWitaMonthRange(selectedMonth);
    const year = selectedMonth.slice(0, 4);
    const { start: priorTwoMonthStart } = getWitaMonthRange(`${Number(year) - 1}-11`);
    const { end: yearEnd } = getWitaMonthRange(`${year}-12`);

    const [leads, partItems, h23InvoiceCount, annualLeads, annualPartItems] = await Promise.all([
      prisma.h3ActivationLead.findMany({
        where: { uploadedAt: { gte: monthStart, lt: monthEnd } },
        include: { customer: true, contactStatusLov: true, notDealReasonLov: true },
        orderBy: { uploadedAt: 'desc' },
      }),
      prisma.h3PartItem.findMany({
        where: { invoice: { invoiceDate: { gte: monthStart, lt: monthEnd } } },
        select: { quantity: true, grossAmount: true, customerId: true, invoice: { select: { customerId: true } } },
      }),
      prisma.h23Invoice.count(),
      prisma.h3ActivationLead.findMany({
        where: { uploadedAt: { gte: priorTwoMonthStart, lt: yearEnd } },
        include: { contactStatusLov: true },
      }),
      prisma.h3PartItem.findMany({
        where: { invoice: { invoiceDate: { gte: priorTwoMonthStart, lt: yearEnd } } },
        select: { quantity: true, grossAmount: true, customerId: true, invoice: { select: { customerId: true, invoiceDate: true } } },
      }),
    ]);

    const phoneNumbers = [...new Set(leads
      .map((lead) => normalizeH3Phone(lead.customer?.phone))
      .filter((phone): phone is string => Boolean(phone)))];
    const customerNames = [...new Set(leads
      .map((lead) => normalizeH3CustomerName(lead.customer?.normalizedName ?? lead.customer?.name))
      .filter((name): name is string => Boolean(name)))];
    const identityFilters = [
      ...(phoneNumbers.length > 0 ? [{ phone: { in: phoneNumbers } }] : []),
      ...(customerNames.length > 0 ? [{ normalizedName: { in: customerNames } }] : []),
    ];
    const h23Customers = h23InvoiceCount > 0 && identityFilters.length > 0
      ? await prisma.customer.findMany({
        where: { h23Invoices: { some: {} }, OR: identityFilters },
        select: { name: true, normalizedName: true, phone: true },
      })
      : [];

    const pipelineKeys = ['h1 to h3', 'h2 to h3'] as const;
    const pipelineData = Object.fromEntries(pipelineKeys.map((key) => [key, { leads: 0, connected: 0, deals: 0, partQuantity: 0, partRevenue: 0 }])) as Record<(typeof pipelineKeys)[number], { leads: number; connected: number; deals: number; partQuantity: number; partRevenue: number }>;
    const customerPipeline = new Map<string, (typeof pipelineKeys)[number]>();

    for (const lead of leads) {
      const source = lead.sourceData.toLowerCase().replace(/\s+/g, ' ').trim();
      const key = pipelineKeys.find((pipeline) => source === pipeline);
      if (!key) continue;
      pipelineData[key].leads += 1;
      if ((lead.contactStatusLov?.value ?? lead.contactLabel ?? '').toLowerCase().includes('terhubung')) pipelineData[key].connected += 1;
      if ((lead.prospectStatus ?? lead.progressStatus ?? '').trim().toLowerCase() === 'deal') pipelineData[key].deals += 1;
      if (lead.customerId) customerPipeline.set(lead.customerId, key);
    }

    for (const item of partItems) {
      const key = item.customerId ? customerPipeline.get(item.customerId) : item.invoice.customerId ? customerPipeline.get(item.invoice.customerId) : undefined;
      if (!key) continue;
      pipelineData[key].partQuantity += item.quantity;
      pipelineData[key].partRevenue += Number(item.grossAmount);
    }

    const monthlyPipelineData = new Map<string, Record<(typeof pipelineKeys)[number], {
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
    }>>();
    const getMonthPipelines = (month: string) => {
      let pipelines = monthlyPipelineData.get(month);
      if (!pipelines) {
        pipelines = Object.fromEntries(pipelineKeys.map((key) => [key, {
          leads: 0, connected: 0, unreachable: 0, rejected: 0, workload: 0,
          deals: 0, hot: 0, low: 0, notDeal: 0, partQuantity: 0, partRevenue: 0,
        }])) as Record<(typeof pipelineKeys)[number], {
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
        }>;
        monthlyPipelineData.set(month, pipelines);
      }
      return pipelines;
    };
    const customerPipelineHistory = new Map<string, Array<{ month: string; pipeline: (typeof pipelineKeys)[number] }>>();
    for (const lead of annualLeads) {
      const month = getWitaMonth(lead.uploadedAt);
      const key = pipelineKeys.find((pipeline) => lead.sourceData.toLowerCase().replace(/\s+/g, ' ').trim() === pipeline);
      if (!key) continue;
      const stats = getMonthPipelines(month)[key];
      const status = (lead.prospectStatus ?? lead.progressStatus ?? '').trim().toLowerCase();
      const contact = (lead.contactStatusLov?.value ?? lead.contactLabel ?? '').trim().toLowerCase();
      stats.leads += 1;
      stats.connected += Number(contact.includes('terhubung'));
      stats.unreachable += Number(contact.includes('unreachable'));
      stats.rejected += Number(contact.includes('rejected'));
      stats.workload += Number(!contact || contact.includes('belum') || contact.includes('(blank'));
      stats.deals += Number(status === 'deal');
      stats.hot += Number(status.includes('hot'));
      stats.low += Number(status.includes('low'));
      stats.notDeal += Number(status === 'no deal' || status.includes('not deal') || Boolean(lead.notDealReasonLovId));
      if (lead.customerId) {
        const history = customerPipelineHistory.get(lead.customerId) ?? [];
        history.push({ month, pipeline: key });
        customerPipelineHistory.set(lead.customerId, history);
      }
    }
    for (const history of customerPipelineHistory.values()) {
      history.sort((left, right) => left.month.localeCompare(right.month));
    }
    for (const item of annualPartItems) {
      const month = getWitaMonth(item.invoice.invoiceDate);
      const customerId = item.customerId ?? item.invoice.customerId;
      const history = customerId ? customerPipelineHistory.get(customerId) : undefined;
      let key: (typeof pipelineKeys)[number] | undefined;
      if (history) {
        for (let index = history.length - 1; index >= 0; index -= 1) {
          if (history[index].month <= month) {
            key = history[index].pipeline;
            break;
          }
        }
      }
      if (!key) continue;
      const stats = getMonthPipelines(month)[key];
      stats.partQuantity += item.quantity;
      stats.partRevenue += Number(item.grossAmount);
    }
    const monthlyPipelines = Array.from({ length: 14 }, (_, index) => {
      const monthDate = new Date(Date.UTC(Number(year), index - 2, 1));
      const month = `${monthDate.getUTCFullYear()}-${String(monthDate.getUTCMonth() + 1).padStart(2, '0')}`;
      const data = getMonthPipelines(month);
      return {
        month,
        h1ToH3: data['h1 to h3'],
        h2ToH3: data['h2 to h3'],
      };
    });

    const rows = leads.map((lead) => {
      const name = lead.customer?.name ?? 'Customer tidak diketahui';
      const phone = lead.customer?.phone ?? '';
      const comparison = h23InvoiceCount === 0
        ? { status: 'not_compared' as const, matchedByPhone: false, matchedByName: false }
        : compareH3IdentityToH23(lead.customer?.normalizedName ?? lead.customer?.name, phone, h23Customers);

      return {
        name,
        phone,
        contact: lead.contactStatusLov?.value ?? lead.contactLabel ?? (lead.hasFollowUp === 'YA' ? 'Follow Up' : 'Belum tersedia'),
        deal: lead.prospectStatus ?? lead.progressStatus ?? lead.notDealReasonLov?.value ?? (lead.hasFollowUp === 'YA' ? 'Follow Up' : 'Belum tersedia'),
        date: formatDateTimeWita(lead.uploadedAt),
        h23Match: comparison.status,
        matchedByPhone: comparison.matchedByPhone,
        matchedByName: comparison.matchedByName,
      };
    });
    const h23MatchCount = rows.filter((row) => row.h23Match !== 'none' && row.h23Match !== 'not_compared').length;

    return NextResponse.json({
      ok: true,
      rows,
      totalAct: rows.length,
      terhubungCount: rows.filter((row) => row.contact.toLowerCase().includes('terhubung')).length,
      dealCount: rows.filter((row) => row.deal.trim().toLowerCase() === 'deal').length,
      h23ComparisonAvailable: h23InvoiceCount > 0,
      h23MatchCount,
      h23PhoneMatchCount: rows.filter((row) => row.matchedByPhone).length,
      h23NameMatchCount: rows.filter((row) => row.matchedByName).length,
      h23NoMatchCount: h23InvoiceCount > 0 ? rows.filter((row) => row.h23Match === 'none').length : 0,
      partQuantity: partItems.reduce((total, item) => total + item.quantity, 0),
      partRevenue: partItems.reduce((total, item) => total + Number(item.grossAmount), 0),
      pipelines: {
        h1ToH3: pipelineData['h1 to h3'],
        h2ToH3: pipelineData['h2 to h3'],
      },
      monthlyPipelines,
    });
  } catch (error) {
    console.error('Failed to load Niguri H3 activation data', error);
    return NextResponse.json({ ok: false, message: 'Data Niguri H3 gagal dimuat.' }, { status: 500 });
  }
}
