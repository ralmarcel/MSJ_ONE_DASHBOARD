'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CrmShell, useCrmModal, useCrmToast } from '@/component/layout/crm-shell';
import { DataLoadError } from '@/component/layout/data-load-error';

type LcrSummaryRow = {
  period: string;
  dealer: string;
  areaRing: string;
  motor: string;
  totalRecords: number;
  treatedRecords: number;
  pendingRecords: number;
};

type LcrMonitoringData = {
  months: string[];
  dealers: string[];
  areaRings: string[];
  motors: string[];
  rows: LcrSummaryRow[];
  undatedRecords: number;
};

type LcrCustomerDetail = {
  id: string;
  name: string;
  phone: string;
  dealer: string;
  areaRing: string;
  motor: string;
  status: string;
  treatmentStatus: string;
  date: string;
};

type LcrDetailType = 'total' | 'treated' | 'pending';

const EMPTY_LCR_DATA: LcrMonitoringData = {
  months: [],
  dealers: [],
  areaRings: [],
  motors: [],
  rows: [],
  undatedRecords: 0,
};

function monthLabelFromKey(monthKey: string) {
  if (!monthKey) return 'Periode';
  const [year, month] = monthKey.split('-');
  const date = new Date(Number(year), Number(month) - 1, 1);
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(date);
}

function formatNumber(value: number) {
  return new Intl.NumberFormat('id-ID').format(value);
}

function formatPercent(value: number) {
  return `${Number.isFinite(value) ? value.toFixed(1) : '0.0'}%`;
}

function sumRows(rows: LcrSummaryRow[]) {
  return rows.reduce(
    (sum, row) => ({
      totalRecords: sum.totalRecords + row.totalRecords,
      treatedRecords: sum.treatedRecords + row.treatedRecords,
      pendingRecords: sum.pendingRecords + row.pendingRecords,
    }),
    { totalRecords: 0, treatedRecords: 0, pendingRecords: 0 },
  );
}

function calculateTreatmentRate(totalRecords: number, treatedRecords: number) {
  return totalRecords === 0 ? 0 : (treatedRecords / totalRecords) * 100;
}

function FilterField({
  label,
  id,
  value,
  options,
  onChange,
}: {
  label: string;
  id: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="filter-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </div>
  );
}

export function MonitoringRcrView() {
  return (
    <CrmShell title="Monitoring LCR" crumb="Customer Performance">
      <MonitoringRcrContent />
    </CrmShell>
  );
}

function MonitoringRcrContent() {
  const { openModal } = useCrmModal();
  const { showToast } = useCrmToast();
  const [data, setData] = useState<LcrMonitoringData>(EMPTY_LCR_DATA);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [selectedDealer, setSelectedDealer] = useState('Semua');
  const [selectedAreaRing, setSelectedAreaRing] = useState('Semua');
  const [selectedMotor, setSelectedMotor] = useState('Semua');

  useEffect(() => {
    let active = true;

    const load = async () => {
      setLoading(true);
      setLoadError('');
      try {
        const response = await fetch('/api/rcr/summary', { cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok || payload?.ok === false || !Array.isArray(payload?.rows)) {
          throw new Error(payload?.message || 'Data LCR gagal dimuat.');
        }
        if (!active) return;

        const nextData: LcrMonitoringData = {
          months: payload.months ?? [],
          dealers: payload.dealers ?? [],
          areaRings: payload.areaRings ?? [],
          motors: payload.motors ?? [],
          rows: payload.rows,
          undatedRecords: payload.undatedRecords ?? 0,
        };
        setData(nextData);
        setSelectedMonth((current) => current || nextData.months.at(-1) || '');
      } catch (error) {
        console.error('Failed to load LCR campaign summary', error);
        if (active) setLoadError(error instanceof Error ? error.message : 'Data LCR gagal dimuat.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => { active = false; };
  }, [reloadKey]);

  const monthOptions = data.months;
  const monthKeyValue = selectedMonth || monthOptions.at(-1) || '';
  const currentLabel = monthKeyValue ? monthLabelFromKey(monthKeyValue) : 'Tidak ada data';
  const previousMonth = useMemo(() => {
    const currentIndex = monthOptions.indexOf(monthKeyValue);
    return currentIndex > 0 ? monthOptions[currentIndex - 1] : '';
  }, [monthKeyValue, monthOptions]);

  const filteredRows = useMemo(
    () => data.rows.filter((row) => row.period === monthKeyValue
      && (selectedDealer === 'Semua' || row.dealer === selectedDealer)
      && (selectedAreaRing === 'Semua' || row.areaRing === selectedAreaRing)
      && (selectedMotor === 'Semua' || row.motor === selectedMotor)),
    [data.rows, monthKeyValue, selectedDealer, selectedAreaRing, selectedMotor],
  );
  const currentTotals = sumRows(filteredRows);
  const currentRate = calculateTreatmentRate(currentTotals.totalRecords, currentTotals.treatedRecords);

  const previousRows = useMemo(
    () => data.rows.filter((row) => row.period === previousMonth
      && (selectedDealer === 'Semua' || row.dealer === selectedDealer)
      && (selectedAreaRing === 'Semua' || row.areaRing === selectedAreaRing)
      && (selectedMotor === 'Semua' || row.motor === selectedMotor)),
    [data.rows, previousMonth, selectedDealer, selectedAreaRing, selectedMotor],
  );
  const previousTotals = sumRows(previousRows);
  const previousRate = calculateTreatmentRate(previousTotals.totalRecords, previousTotals.treatedRecords);
  const growthValue = currentRate - previousRate;
  const comparisonText = `${growthValue > 0 ? 'Naik' : growthValue < 0 ? 'Turun' : 'Stabil'} ${Math.abs(growthValue).toFixed(1)} p.p.`;
  const previousLabel = previousMonth ? monthLabelFromKey(previousMonth) : 'Tidak ada periode sebelumnya';
  const monthIndex = monthOptions.indexOf(monthKeyValue);
  const trendMonths = monthIndex < 0 ? [] : monthOptions.slice(Math.max(0, monthIndex - 5), monthIndex + 1);
  const trend = trendMonths.map((month) => {
    const totals = sumRows(data.rows.filter((row) => row.period === month
      && (selectedDealer === 'Semua' || row.dealer === selectedDealer)
      && (selectedAreaRing === 'Semua' || row.areaRing === selectedAreaRing)
      && (selectedMotor === 'Semua' || row.motor === selectedMotor)));
    return {
      key: month,
      label: new Intl.DateTimeFormat('id-ID', { month: 'short' }).format(new Date(`${month}-01T00:00:00`)),
      value: calculateTreatmentRate(totals.totalRecords, totals.treatedRecords),
    };
  });

  const filterOptions = {
    dealer: ['Semua', ...data.dealers],
    areaRing: ['Semua', ...data.areaRings],
    motor: ['Semua', ...data.motors],
  };

  const openLcrDetails = async (type: LcrDetailType) => {
    const title = type === 'total' ? 'Semua Data LCR' : type === 'treated' ? 'Data Sudah LCR' : 'Data Belum LCR';
    const params = new URLSearchParams({
      month: monthKeyValue,
      dealer: selectedDealer,
      ring: selectedAreaRing,
      motor: selectedMotor,
      type,
    });
    openModal(`${title} — ${currentLabel}`, <div role="status">Memuat daftar data LCR...</div>);

    try {
      const response = await fetch(`/api/rcr/customers?${params.toString()}`, { cache: 'no-store' });
      const payload: { ok?: boolean; message?: string; customers?: LcrCustomerDetail[] } = await response.json();
      if (!response.ok || !payload.ok || !Array.isArray(payload.customers)) {
        throw new Error(payload.message || 'Daftar data LCR gagal dimuat.');
      }

      openModal(
        `${title} — ${currentLabel} (${formatNumber(payload.customers.length)} record)`,
        <div className="table-wrap">
          {payload.customers.length === 0 ? (
            <div className="empty-state">Tidak ada data pada filter yang dipilih.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Nama Konsumen</th>
                  <th>No. HP</th>
                  <th>Dealer</th>
                  <th>Area Ring</th>
                  <th>Tipe Motor</th>
                  <th>Status LCR</th>
                  <th>Tanggal Faktur</th>
                </tr>
              </thead>
              <tbody>
                {payload.customers.map((customer) => (
                  <tr key={customer.id}>
                    <td>{customer.name}</td>
                    <td>{customer.phone}</td>
                    <td>{customer.dealer}</td>
                    <td>{customer.areaRing}</td>
                    <td>{customer.motor}</td>
                    <td>{customer.treatmentStatus || customer.status}</td>
                    <td>{customer.date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Daftar data LCR gagal dimuat.';
      openModal(`${title} — ${currentLabel}`, <div className="kpi-hint danger" role="alert">{message}</div>);
      showToast('error', message);
    }
  };

  const handleCardKeyDown = (event: React.KeyboardEvent<HTMLDivElement>, type: LcrDetailType) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      void openLcrDetails(type);
    }
  };

  return (
    <div id="monitoringrcr" className="tab-content" style={{ display: 'block' }}>
      <div className="page-heading">
        <h2>Monitoring LCR</h2>
        <p>Monitoring campaign LCR berdasarkan data faktur, dealer, area ring, tipe motor, dan status pengerjaan yang diimpor.</p>
      </div>

      <div className="kpi-hint">
        <i className="fas fa-circle-info" aria-hidden="true" /> Periode memakai Tanggal Faktur; Area Ring dan Tipe Motor mengikuti kolom pada file LCR. Tingkat penyelesaian dihitung dari Sudah LCR ÷ total data pada filter.
      </div>

      <div className="filter-grid">
        <FilterField
          id="lcrMonth"
          label="Bulan Faktur"
          value={monthKeyValue ? currentLabel : ''}
          options={monthOptions.map(monthLabelFromKey)}
          onChange={(value) => setSelectedMonth(monthOptions.find((month) => monthLabelFromKey(month) === value) ?? '')}
        />
        <FilterField
          id="lcrDealer"
          label="Dealer / AHASS"
          value={selectedDealer}
          options={filterOptions.dealer}
          onChange={setSelectedDealer}
        />
        <FilterField
          id="lcrAreaRing"
          label="Area Ring"
          value={selectedAreaRing}
          options={filterOptions.areaRing}
          onChange={setSelectedAreaRing}
        />
        <FilterField
          id="lcrMotor"
          label="Tipe Motor"
          value={selectedMotor}
          options={filterOptions.motor}
          onChange={setSelectedMotor}
        />
      </div>

      {loading ? (
        <div className="card" style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
          Memuat data campaign LCR...
        </div>
      ) : loadError && data.rows.length === 0 ? (
        <div className="card">
          <DataLoadError message={loadError} onRetry={() => setReloadKey((current) => current + 1)} />
        </div>
      ) : (
        <>
          {loadError && <DataLoadError message={loadError} onRetry={() => setReloadKey((current) => current + 1)} />}
          {data.undatedRecords > 0 && (
            <div className="kpi-hint" role="status">
              {formatNumber(data.undatedRecords)} record tanpa Tanggal Faktur tidak dimasukkan ke ringkasan bulanan.
            </div>
          )}
          <div className="stats-grid">
            <div className="stat-card stat-static stat-primary">
              <div className="stat-icon red"><i className="fas fa-percent" aria-hidden="true" /></div>
              <div className="stat-info">
                <div className="number">{formatPercent(currentRate)}</div>
                <div className="label">Penyelesaian LCR</div>
                <div className="empty-kpi-sub">{currentLabel}</div>
              </div>
            </div>

            <div
              className="stat-card"
              role="button"
              tabIndex={0}
              aria-label={`Lihat semua data LCR untuk ${currentLabel}`}
              onClick={() => { void openLcrDetails('total'); }}
              onKeyDown={(event) => handleCardKeyDown(event, 'total')}
            >
              <div className="stat-icon blue"><i className="fas fa-users" aria-hidden="true" /></div>
              <div className="stat-info">
                <div className="number">{formatNumber(currentTotals.totalRecords)}</div>
                <div className="label">Total Data LCR</div>
                <div className="empty-kpi-sub">{currentLabel}</div>
              </div>
            </div>

            <div
              className="stat-card"
              role="button"
              tabIndex={0}
              aria-label={`Lihat data LCR selesai untuk ${currentLabel}`}
              onClick={() => { void openLcrDetails('treated'); }}
              onKeyDown={(event) => handleCardKeyDown(event, 'treated')}
            >
              <div className="stat-icon green"><i className="fas fa-user-check" aria-hidden="true" /></div>
              <div className="stat-info">
                <div className="number">{formatNumber(currentTotals.treatedRecords)}</div>
                <div className="label">Sudah LCR</div>
                <div className="empty-kpi-sub">{currentLabel}</div>
              </div>
            </div>

            <div
              className="stat-card"
              role="button"
              tabIndex={0}
              aria-label={`Lihat data LCR yang belum selesai untuk ${currentLabel}`}
              onClick={() => { void openLcrDetails('pending'); }}
              onKeyDown={(event) => handleCardKeyDown(event, 'pending')}
            >
              <div className="stat-icon orange"><i className="fas fa-hourglass-half" aria-hidden="true" /></div>
              <div className="stat-info">
                <div className="number">{formatNumber(currentTotals.pendingRecords)}</div>
                <div className="label">Belum LCR</div>
                <div className="empty-kpi-sub">{currentLabel}</div>
              </div>
            </div>
          </div>

          <div className="compare-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', margin: '16px 0' }}>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Periode Saat Ini</div>
              <div style={{ fontSize: '24px', fontWeight: 700, margin: '4px 0' }}>{formatPercent(currentRate)}</div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>→ {comparisonText}</div>
            </div>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Periode Sebelumnya</div>
              <div style={{ fontSize: '24px', fontWeight: 700, margin: '4px 0' }}>{formatPercent(previousRate)}</div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{previousLabel}</div>
            </div>
          </div>

          <div className="card">
            <h3>Tren Penyelesaian LCR</h3>
            {trend.length === 0 ? (
              <div className="empty-state">Belum ada data bertanggal untuk ditampilkan.</div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'end', gap: '12px', minHeight: '180px', paddingTop: '16px' }}>
                {trend.map((point) => (
                  <div key={point.key} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                    <div style={{ width: '100%', display: 'flex', justifyContent: 'center', alignItems: 'end', height: '120px' }}>
                      <div
                        style={{
                          width: '100%',
                          maxWidth: '48px',
                          height: `${Math.max(point.value * 1.2, 8)}px`,
                          background: point.key === monthKeyValue ? '#CC0000' : '#D1D5DB',
                          borderRadius: '8px 8px 0 0',
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'center',
                          color: '#111827',
                          fontSize: '11px',
                          fontWeight: 700,
                          paddingTop: '6px',
                        }}
                      >
                        {point.value.toFixed(0)}%
                      </div>
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{point.label}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card" style={{ marginTop: '16px' }}>
            <h3>Ringkasan Data LCR</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Bulan Faktur</th>
                    <th>Dealer / AHASS</th>
                    <th>Area Ring</th>
                    <th>Tipe Motor</th>
                    <th style={{ textAlign: 'right' }}>Total Data</th>
                    <th style={{ textAlign: 'right' }}>Sudah LCR</th>
                    <th style={{ textAlign: 'right' }}>Belum LCR</th>
                    <th style={{ textAlign: 'right' }}>Penyelesaian</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={8}>
                        <div className="empty-state" style={{ padding: '32px', textAlign: 'center' }}>
                          <div style={{ fontWeight: 600, color: 'var(--text)' }}>Tidak ada data</div>
                          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '4px 0 0' }}>
                            Filter yang dipilih belum memiliki data LCR pada bulan faktur ini.
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => (
                      <tr key={`${row.period}-${row.dealer}-${row.areaRing}-${row.motor}`}>
                        <td>{monthLabelFromKey(row.period)}</td>
                        <td>{row.dealer}</td>
                        <td>{row.areaRing}</td>
                        <td>{row.motor}</td>
                        <td style={{ textAlign: 'right' }}>{formatNumber(row.totalRecords)}</td>
                        <td style={{ textAlign: 'right' }}>{formatNumber(row.treatedRecords)}</td>
                        <td style={{ textAlign: 'right' }}>{formatNumber(row.pendingRecords)}</td>
                        <td style={{ textAlign: 'right' }}>{formatPercent(calculateTreatmentRate(row.totalRecords, row.treatedRecords))}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
