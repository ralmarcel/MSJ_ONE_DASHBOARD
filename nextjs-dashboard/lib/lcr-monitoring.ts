export type LcrMonitoringSourceRecord = {
  invoiceDate: Date | null;
  isTreated: boolean;
  dealer: string;
  campaignCode: string;
  motor: string | null;
};

export type LcrMonitoringRow = {
  period: string;
  dealer: string;
  areaRing: string;
  motor: string;
  totalRecords: number;
  treatedRecords: number;
  pendingRecords: number;
};

function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export function formatLcrAreaRing(campaignCode: string): string {
  return campaignCode === 'LCR' ? 'Tidak diketahui' : campaignCode.replace(/-/g, ' ');
}

export function buildLcrMonitoringData(records: LcrMonitoringSourceRecord[]) {
  const grouped = new Map<string, LcrMonitoringRow>();
  const months = new Set<string>();
  const dealers = new Set<string>();
  const areaRings = new Set<string>();
  const motors = new Set<string>();
  let undatedRecords = 0;

  for (const record of records) {
    const dealer = record.dealer || 'Dealer tidak diketahui';
    const areaRing = formatLcrAreaRing(record.campaignCode);
    const motor = record.motor || 'Tipe motor tidak diketahui';
    dealers.add(dealer);
    areaRings.add(areaRing);
    motors.add(motor);

    if (!record.invoiceDate) {
      undatedRecords += 1;
      continue;
    }

    const period = monthKey(record.invoiceDate);
    months.add(period);
    const key = JSON.stringify([period, dealer, areaRing, motor]);
    const row = grouped.get(key) ?? {
      period,
      dealer,
      areaRing,
      motor,
      totalRecords: 0,
      treatedRecords: 0,
      pendingRecords: 0,
    };

    row.totalRecords += 1;
    if (record.isTreated) row.treatedRecords += 1;
    else row.pendingRecords += 1;
    grouped.set(key, row);
  }

  return {
    months: Array.from(months).sort(),
    dealers: Array.from(dealers).sort(),
    areaRings: Array.from(areaRings).sort(),
    motors: Array.from(motors).sort(),
    rows: Array.from(grouped.values()).sort((left, right) => (
      right.period.localeCompare(left.period)
      || left.dealer.localeCompare(right.dealer)
      || left.areaRing.localeCompare(right.areaRing)
      || left.motor.localeCompare(right.motor)
    )),
    undatedRecords,
  };
}
