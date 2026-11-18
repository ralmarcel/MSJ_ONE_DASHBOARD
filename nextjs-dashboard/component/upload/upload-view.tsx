'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CrmShell, useCrmToast } from '@/component/layout/crm-shell';
import { DataLoadError } from '@/component/layout/data-load-error';
import { downloadCsvFile, getToday } from '@/lib/crm-data';
import { getClientErrorMessage, safeFetchJson } from '@/lib/client-safe';
import type { UploadHistoryRecord, IntegratedRecord } from '@/lib/definitions';

type UploadTypeOption = {
  value: string;
  label: string;
  buttonLabel: string;
  buttonTone: 'primary' | 'navy' | 'blue';
};

type ActionButtonTone = 'primary' | 'navy' | 'blue' | 'green';

type IntegrationSummary = {
  totalCustomers: number;
  completeCustomers: number;
  incompleteCustomers: number;
};

type UploadResponse = {
  ok?: boolean;
  message?: string;
  totalRows?: number;
  preview?: unknown[];
  importedRows?: number;
  updatedSales?: number;
  warnings?: number;
  duplicateRows?: number;
};

const uploadTypeOptions: UploadTypeOption[] = [
  { value: 'H1', label: 'H1 - Penjualan', buttonLabel: 'Upload', buttonTone: 'primary' },
  { value: 'H2', label: 'H2 - Hasil FU (Service)', buttonLabel: 'Upload FU (H2)', buttonTone: 'navy' },
  { value: 'H3', label: 'H3 - Sparepart', buttonLabel: 'Upload FU (H3)', buttonTone: 'blue' },
  { value: 'H3_ACTIVATE', label: 'H3 Activate - Follow-up', buttonLabel: 'Upload H3 Activate', buttonTone: 'blue' },
  { value: 'LCR', label: 'LCR - Campaign', buttonLabel: 'Upload LCR', buttonTone: 'primary' },
  { value: 'PROSPECT', label: 'DataProspek - Pipeline', buttonLabel: 'Upload Prospek', buttonTone: 'navy' },
  { value: 'BFU', label: 'FU Ulang Tahun (Compare Deal)', buttonLabel: 'Upload BFU', buttonTone: 'navy' },
];

const pageSize = 10;

function formatElapsedTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = String(seconds % 60).padStart(2, '0');
  return `${minutes}:${remainingSeconds}`;
}

function uploadFileWithProgress(
  url: string,
  formData: FormData,
  onProgress: (percentage: number, processing: boolean) => void,
): Promise<{ ok: boolean; payload: UploadResponse }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url);
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)), false);
      }
    });
    request.upload.addEventListener('load', () => onProgress(100, true));
    request.addEventListener('load', () => {
      let payload: UploadResponse;
      try {
        const parsed: unknown = JSON.parse(request.responseText);
        payload = typeof parsed === 'object' && parsed !== null
          ? parsed as UploadResponse
          : { ok: false, message: 'Respons server tidak valid.' };
      } catch {
        payload = { ok: false, message: 'Respons server tidak valid.' };
      }
      resolve({ ok: request.status >= 200 && request.status < 300, payload });
    });
    request.addEventListener('error', () => reject(new Error('Koneksi terputus saat upload data.')));
    request.addEventListener('abort', () => reject(new Error('Upload dibatalkan.')));
    request.send(formData);
  });
}

function getUploadEndpoint(type: string) {
  switch (type) {
    case 'H1':
      return '/api/upload/h1';
    case 'LCR':
      return '/api/upload/lcr';
    case 'H3_ACTIVATE':
      return '/api/upload/h3-activate';
    case 'PROSPECT':
      return '/api/upload/prospect';
    case 'BFU':
      return '/api/upload/bfu';
    case 'H2':
      return '/api/upload/h2-service';
    case 'H3':
    default:
      return '/api/upload/h23';
  }
}

function SummaryStatCard({
  icon,
  value,
  label,
  tone,
}: {
  icon: string;
  value: number;
  label: string;
  tone: 'cyan' | 'purple' | 'orange';
}) {
  return (
    <div className="stat-card" style={{ cursor: 'pointer' }}>
      <div className={`stat-icon ${tone}`}>
        <i className={`fas ${icon}`} aria-hidden="true" />
      </div>
      <div className="stat-info">
        <div className="number">{value}</div>
        <div className="label">{label}</div>
      </div>
    </div>
  );
}

function FileDropZone({
  selectedFile,
  selectedType,
  onFileSelected,
}: {
  selectedFile: File | null;
  selectedType: string;
  onFileSelected: (file: File | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const selectedTypeLabel = uploadTypeOptions.find((option) => option.value === selectedType)?.label ?? selectedType;

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    onFileSelected(file);
  };

  return (
    <div
      className="file-upload-area"
      onClick={() => inputRef.current?.click()}
      role="button"
      tabIndex={0}
      aria-label={`Pilih file untuk ${selectedTypeLabel}`}
      style={{
        marginTop: '16px',
        border: '2px dashed var(--border-strong)',
        borderRadius: '8px',
        padding: '28px',
        textAlign: 'center',
        background: '#FAFAFA',
        cursor: 'pointer',
      }}
    >
      <i className="fas fa-cloud-upload-alt" style={{ fontSize: '36px', color: '#CC0000', marginBottom: '8px' }} aria-hidden="true" />
      <p style={{ fontWeight: 600, margin: '4px 0' }}>Klik atau seret file ke sini</p>
      <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '8px' }}>
        {selectedTypeLabel} · XLSX, XLS, CSV · Maks. 10 MB
      </div>
      <div
        className="file-name"
        style={{
          display: 'inline-block',
          marginTop: '4px',
          padding: selectedFile ? '6px 10px' : 0,
          borderRadius: '5px',
          fontSize: '13px',
          fontWeight: selectedFile ? 700 : 400,
          color: selectedFile ? '#15803D' : 'var(--text-secondary)',
          background: selectedFile ? '#DCFCE7' : 'transparent',
        }}
      >
        {selectedFile ? `File terpilih: ${selectedFile.name}` : 'Belum ada file dipilih'}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        style={{ display: 'none' }}
        onChange={handleChange}
      />
    </div>
  );
}

function UploadTable({
  rows,
  loading,
  error,
  onRetry,
}: {
  rows: UploadHistoryRecord[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Tanggal</th>
            <th>Jenis</th>
            <th>Jumlah</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {loading && rows.length === 0 ? (
            <tr>
              <td colSpan={4} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>
                Memuat riwayat upload...
              </td>
            </tr>
          ) : error && rows.length === 0 ? (
            <tr>
              <td colSpan={4} style={{ textAlign: 'center', padding: '24px' }}>
                <div role="alert" style={{ marginBottom: '12px', color: 'var(--danger)' }}>{error}</div>
                <ActionButton label="Coba lagi" tone="blue" icon="fa-rotate" onClick={onRetry} loading={loading} />
              </td>
            </tr>
          ) : !loading && !error && rows.length === 0 ? (
            <tr>
              <td colSpan={4} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>
                Belum ada riwayat upload.
              </td>
            </tr>
          ) : (
            <>
              {error && (
                <tr>
                  <td colSpan={4} style={{ textAlign: 'center', padding: '12px' }}>
                    <span role="alert" style={{ color: 'var(--danger)', marginRight: '12px' }}>{error}</span>
                    <ActionButton label="Coba lagi" tone="blue" icon="fa-rotate" onClick={onRetry} loading={loading} />
                  </td>
                </tr>
              )}
              {rows.map((row, index) => (
                <tr key={`${row.date}-${row.type}-${index}`}>
                  <td>{row.date}</td>
                  <td><span className="badge info">{row.type}</span></td>
                  <td><strong>{row.count.toLocaleString()}</strong> data</td>
                  <td><span className="badge success">{row.status}</span></td>
                </tr>
              ))}
            </>
          )}
        </tbody>
      </table>
    </div>
  );
}

function ActionButton({
  label,
  tone,
  onClick,
  icon,
  disabled = false,
  loading = false,
}: {
  label: string;
  tone: ActionButtonTone;
  onClick: () => void;
  icon: string;
  disabled?: boolean;
  loading?: boolean;
}) {
  const buttonStyles: Record<ActionButtonTone, { background: string; color: string }> = {
    primary: { background: '#CC0000', color: '#fff' },
    navy: { background: '#0B1E33', color: '#fff' },
    blue: { background: '#1E3A8A', color: '#fff' },
    green: { background: '#15803D', color: '#fff' },
  };

  return (
    <button
      type="button"
      className="btn-submit"
      onClick={onClick}
      disabled={disabled || loading}
      style={{
        ...buttonStyles[tone],
        padding: '10px 18px',
        border: 'none',
        borderRadius: '6px',
        fontWeight: 600,
        cursor: disabled || loading ? 'not-allowed' : 'pointer',
        opacity: disabled || loading ? 0.72 : 1,
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
      }}
    >
      <i className={`fas ${loading ? 'fa-spinner fa-spin' : icon}`} aria-hidden="true" /> {loading ? 'Memproses...' : label}
    </button>
  );
}

function PaginationControls({
  page,
  totalPages,
  totalItems,
  onPrev,
  onNext,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="pagination-controls">
      <span className="page-info">
        Halaman {page} dari {totalPages} ({totalItems} data)
      </span>
      <div style={{ display: 'flex', gap: '4px' }}>
        <button type="button" className="page-btn" disabled={page <= 1} onClick={onPrev}>&laquo;</button>
        <button type="button" className="page-btn active">{page}</button>
        <button type="button" className="page-btn" disabled={page >= totalPages} onClick={onNext}>&raquo;</button>
      </div>
    </div>
  );
}

export function UploadView() {
  const { showToast } = useCrmToast();
  const [history, setHistory] = useState<UploadHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [selectedType, setSelectedType] = useState('H1');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [isServerProcessing, setIsServerProcessing] = useState(false);
  const [uploadElapsedSeconds, setUploadElapsedSeconds] = useState(0);
  const [uploadStatus, setUploadStatus] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const [isRunningIntegration, setIsRunningIntegration] = useState(false);
  const [isDownloadingCsv, setIsDownloadingCsv] = useState(false);
  const [actionStatus, setActionStatus] = useState<{ type: 'success' | 'error' | 'warning' | 'info'; message: string } | null>(null);

  const [integratedData, setIntegratedData] = useState<IntegratedRecord[]>([]);
  const [integrationSummary, setIntegrationSummary] = useState<IntegrationSummary>({
    totalCustomers: 0,
    completeCustomers: 0,
    incompleteCustomers: 0,
  });
  const [integrationError, setIntegrationError] = useState('');
  const [integrationRefreshKey, setIntegrationRefreshKey] = useState(0);
  const [page, setPage] = useState(1);
  const [loadingIntegration, setLoadingIntegration] = useState(true);

  useEffect(() => {
    let active = true;

    const loadIntegration = async () => {
      setLoadingIntegration(true);
      setIntegrationError('');

      try {
        const { data, error } = await safeFetchJson<{ rows: IntegratedRecord[]; summary?: IntegrationSummary }>(
          '/api/integration',
          { cache: 'no-store' },
          { rows: [] }
        );

        if (!active) return;

        if (error) {
          throw new Error(error);
        }

        setIntegratedData(data?.rows ?? []);
        setIntegrationSummary(data?.summary ?? {
          totalCustomers: data?.rows?.length ?? 0,
          completeCustomers: 0,
          incompleteCustomers: data?.rows?.length ?? 0,
        });
      } catch (error) {
        if (active) setIntegrationError(getClientErrorMessage(error, 'Data konsumen terintegrasi gagal dimuat.'));
      } finally {
        if (active) setLoadingIntegration(false);
      }
    };

    loadIntegration();

    return () => {
      active = false;
    };
  }, [integrationRefreshKey]);

  useEffect(() => {
    let active = true;

    const loadHistory = async () => {
      setHistoryLoading(true);
      setHistoryError(null);
      const { data, error } = await safeFetchJson<{ rows: UploadHistoryRecord[] }>(
        '/api/upload/history',
        { cache: 'no-store' },
        { rows: [] },
      );

      if (!active) return;
      if (error) {
        setHistoryError(error);
      } else {
        setHistory(data?.rows ?? []);
      }
      setHistoryLoading(false);
    };

    void loadHistory();
    return () => {
      active = false;
    };
  }, [historyRefreshKey]);

  const handleFileSelection = (file: File | null) => {
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const allowedExtensions = ['csv', 'xls', 'xlsx'];
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';

    if (!allowedExtensions.includes(extension)) {
      setSelectedFile(null);
      showToast('error', 'Format file tidak didukung. Gunakan file CSV/XLS/XLSX.');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setSelectedFile(null);
      showToast('error', 'Ukuran file terlalu besar. Maksimal 10 MB.');
      return;
    }

    setSelectedFile(file);
    setUploadStatus(null);
    showToast('info', `File "${file.name}" (${(file.size / 1024).toFixed(1)} KB) siap diupload.`);
  };

  const processUpload = async (typeOverride?: string) => {
    const type = typeOverride || selectedType;

    if (!selectedFile) {
      showToast('warning', 'Pilih atau seret file Excel/CSV terlebih dahulu.');
      return;
    }

    if (isUploading) {
      return;
    }

    setIsUploading(true);
    setUploadPercent(0);
    setIsServerProcessing(false);
    setUploadElapsedSeconds(0);
    setUploadStatus(null);
    showToast('info', `Upload ${selectedFile.name} sedang diproses. Mohon tunggu.`);
    const startedAt = Date.now();
    const elapsedTimer = window.setInterval(() => {
      setUploadElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);

    const formData = new FormData();
    formData.append('file', selectedFile);

    if (type !== 'H1') {
      formData.append('type', type);
    }

    try {
      const { ok, payload } = await uploadFileWithProgress(
        getUploadEndpoint(type),
        formData,
        (percentage, processing) => {
          setUploadPercent(percentage);
          setIsServerProcessing(processing);
        },
      );

      if (!ok || !payload?.ok) {
        const message = payload?.message || 'Upload data gagal diproses.';
        setUploadStatus({ type: 'error', message });
        showToast('error', message);
        return;
      }

      const count = typeof payload.totalRows === 'number'
        ? payload.totalRows
        : Array.isArray(payload.preview) ? payload.preview.length : 0;
      const importedRows = typeof payload.importedRows === 'number' ? payload.importedRows : count;
      const updatedRows = typeof payload.updatedSales === 'number' ? payload.updatedSales : null;
      const warnings = typeof payload.warnings === 'number' ? payload.warnings : 0;
      const duplicateRows = typeof payload.duplicateRows === 'number' ? payload.duplicateRows : 0;
      const newRecord: UploadHistoryRecord = {
        date: getToday(),
        type,
        count,
        status: warnings > 0 ? 'Selesai dengan warning' : 'Berhasil',
      };

      setHistory((current) => [newRecord, ...current]);
      setHistoryRefreshKey((current) => current + 1);
      setIntegrationRefreshKey((current) => current + 1);
      const completionMessage = warnings > 0
        ? `Data sudah terupload: ${importedRows} baris berhasil diproses dan ${warnings} baris perlu ditinjau.`
        : `Data sudah terupload: ${importedRows} baris berhasil diproses.`;
      setUploadStatus({ type: warnings > 0 ? 'warning' : 'success', message: completionMessage });
      showToast(
        warnings > 0 ? 'warning' : 'success',
        `Upload "${selectedFile.name}" selesai: ${count} baris dibaca, ${importedRows} berhasil diproses${updatedRows === null ? '' : `, ${updatedRows} data diperbarui`}${duplicateRows > 0 ? `, ${duplicateRows} duplikat terdeteksi` : ''}${warnings > 0 ? `, ${warnings} warning` : ''}.`,
      );
      setUploadPercent(100);
      setIsServerProcessing(false);
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      setSelectedFile(null);
    } catch (error) {
      const message = getClientErrorMessage(error, 'Upload data gagal diproses.');
      setUploadStatus({ type: 'error', message });
      showToast('error', message);
    } finally {
      window.clearInterval(elapsedTimer);
      setIsUploading(false);
      setUploadPercent(0);
      setIsServerProcessing(false);
      setUploadElapsedSeconds(0);
    }
  };

  const handleRunIntegration = async () => {
    if (!canRunIntegration) {
      const warningMessage = 'Belum ada data yang bisa diintegrasikan. Silakan upload file terlebih dahulu.';
      setActionStatus({ type: 'warning', message: warningMessage });
      showToast('warning', warningMessage);
      return;
    }

    if (isRunningIntegration) {
      return;
    }

    setIsRunningIntegration(true);
    setIntegrationError('');
    setActionStatus({ type: 'info', message: 'Integrasi data sedang berjalan. Mohon tunggu...' });

    try {
      const { data, error } = await safeFetchJson<{ rows: IntegratedRecord[]; summary?: IntegrationSummary }>(
        '/api/integration',
        { cache: 'no-store' },
        { rows: [] }
      );

      if (error) {
        throw new Error(error);
      }

      const rows = data?.rows ?? [];
      setIntegratedData(rows);
      setIntegrationSummary(data?.summary ?? {
        totalCustomers: rows.length,
        completeCustomers: 0,
        incompleteCustomers: rows.length,
      });
      setIntegrationError('');

      const successMessage = `Integrasi berhasil diselesaikan! ${rows.length} data konsumen terhubung lintas sistem AHASS, H1, H2, dan H3.`;
      setActionStatus({ type: 'success', message: successMessage });
      showToast('success', successMessage);
    } catch (error) {
      const message = getClientErrorMessage(error, 'Integrasi gagal dimuat. Silakan coba lagi.');
      setIntegrationError(message);
      setActionStatus({ type: 'error', message });
      showToast('error', message);
    } finally {
      setIsRunningIntegration(false);
    }
  };

  const totalIntegrated = integrationSummary.totalCustomers;
  const totalComplete = integrationSummary.completeCustomers;
  const totalIncomplete = integrationSummary.incompleteCustomers;

  const totalPages = Math.max(1, Math.ceil(integratedData.length / pageSize));
  const pagedIntegrated = useMemo(() => {
    const start = (page - 1) * pageSize;
    return integratedData.slice(start, start + pageSize);
  }, [integratedData, page]);

  const handleDownloadIntegrated = () => {
    if (integratedData.length === 0) {
      const warningMessage = 'Jalankan integrasi terlebih dahulu untuk menghasilkan data.';
      setActionStatus({ type: 'warning', message: warningMessage });
      showToast('warning', warningMessage);
      return;
    }

    if (isDownloadingCsv) {
      return;
    }

    setIsDownloadingCsv(true);
    const infoMessage = 'Membuat file CSV hasil integrasi...';
    setActionStatus({ type: 'info', message: infoMessage });
    showToast('info', infoMessage);

    try {
      downloadCsvFile(
        'Data_Konsumen_Terintegrasi.csv',
        ['Nama', 'No HP', 'No Mesin', 'Sumber Data', 'Tanggal'],
        integratedData.map((item) => [item.name, item.phone, item.engine, item.source, item.date])
      );

      const successMessage = `${integratedData.length} data konsumen berhasil diunduh ke file CSV.`;
      setActionStatus({ type: 'success', message: successMessage });
      showToast('success', successMessage);
    } catch (error) {
      const message = getClientErrorMessage(error, 'Download CSV gagal. Silakan coba lagi.');
      setActionStatus({ type: 'error', message });
      showToast('error', message);
    } finally {
      setIsDownloadingCsv(false);
    }
  };

  const selectedTypeLabel = uploadTypeOptions.find((option) => option.value === selectedType)?.label ?? selectedType;
  const canRunIntegration = history.length > 0 || integratedData.length > 0;

  return (
    <CrmShell title="Upload & Integrasi" crumb="Data & Integration">
      <div id="upload" className="tab-content" style={{ display: 'block' }}>
        <div className="page-heading">
          <h2>Upload &amp; Integrasi</h2>
          <p>Unggah file Excel/CSV per jenis data, lalu gabungkan menjadi database konsumen terintegrasi.</p>
        </div>

        <div className="card">
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '16px', color: 'var(--text-secondary)', fontSize: '13px' }}>
            <strong style={{ color: 'var(--text-primary)' }}>Langkah 1</strong>
            <span>Pilih jenis data, file, lalu upload.</span>
          </div>

          <div className="form-row-5" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
            <div className="form-group" style={{ flex: '1 1 200px' }}>
              <label htmlFor="uploadType">
                Jenis Data <span className="required" style={{ color: 'var(--danger)' }}>*</span>
              </label>
              <select id="uploadType" value={selectedType} onChange={(event) => setSelectedType(event.target.value)}>
                {uploadTypeOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <ActionButton
                label={`Upload ${selectedTypeLabel}`}
                tone="primary"
                icon="fa-file-upload"
                disabled={isUploading || !selectedFile}
                onClick={() => processUpload()}
              />
            </div>
          </div>

          <FileDropZone
            selectedFile={selectedFile}
            selectedType={selectedType}
            onFileSelected={handleFileSelection}
          />
          {isUploading && (
            <div className="upload-progress" role="status" aria-live="polite">
              <div className="upload-progress-label">
                <span>{isServerProcessing ? 'File diterima; server sedang memproses data...' : 'Mengirim file ke server...'}</span>
                <strong>{isServerProcessing ? formatElapsedTime(uploadElapsedSeconds) : `${uploadPercent}%`}</strong>
              </div>
              <div className="upload-progress-track" aria-hidden="true">
                <div
                  className={`upload-progress-bar${isServerProcessing ? ' upload-progress-bar-indeterminate' : ''}`}
                  style={isServerProcessing ? undefined : { width: `${uploadPercent}%` }}
                />
              </div>
              <p className="upload-progress-hint">
                {isServerProcessing
                  ? 'File besar dapat memerlukan beberapa menit. Jangan tutup halaman sampai proses selesai.'
                  : 'Persentase menunjukkan proses pengiriman file ke server.'}
              </p>
            </div>
          )}
          {uploadStatus && (
            <div className={`alert ${uploadStatus.type}`} role={uploadStatus.type === 'error' ? 'alert' : 'status'} aria-live="polite">
              <i
                className={`fas ${uploadStatus.type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check'}`}
                aria-hidden="true"
              />{' '}
              {uploadStatus.message}
            </div>
          )}

          <h3 style={{ marginTop: '24px' }}>
            <i className="fas fa-clock-rotate-left" aria-hidden="true" /> Riwayat Upload
          </h3>
          <UploadTable
            rows={history}
            loading={historyLoading}
            error={historyError}
            onRetry={() => setHistoryRefreshKey((current) => current + 1)}
          />
        </div>

        <div className="card">
          <h3>
            <i className="fas fa-code-branch" aria-hidden="true" /> Langkah 2: Integrasi Data
          </h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: '13px', marginBottom: '16px' }}>
            Gabungkan semua data dari AHASS, H1, H2, H3 menjadi satu database konsumen terintegrasi.
          </p>

          {integrationError && (
            <DataLoadError
              message={integrationError}
              onRetry={() => setIntegrationRefreshKey((current) => current + 1)}
              loading={loadingIntegration}
            />
          )}

          <div className="stats-grid">
            <SummaryStatCard icon="fa-users" value={totalIntegrated} label="Total Konsumen" tone="cyan" />
            <SummaryStatCard icon="fa-user-check" value={totalComplete} label="Data Lengkap" tone="purple" />
            <SummaryStatCard icon="fa-user-clock" value={totalIncomplete} label="Perlu Dilengkapi" tone="orange" />
          </div>

          <div className="upload-actions" style={{ display: 'flex', gap: '8px', margin: '16px 0', flexWrap: 'wrap' }}>
            <ActionButton
              label="Jalankan Integrasi"
              tone="navy"
              icon="fa-sync-alt"
              disabled={!canRunIntegration}
              loading={isRunningIntegration}
              onClick={handleRunIntegration}
            />
            <ActionButton
              label="Download CSV"
              tone="green"
              icon="fa-download"
              disabled={integratedData.length === 0}
              loading={isDownloadingCsv}
              onClick={handleDownloadIntegrated}
            />
          </div>

          {actionStatus && (
            <div
              role="status"
              aria-live="polite"
              style={{
                marginTop: '12px',
                marginBottom: '12px',
                padding: '10px 12px',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 600,
                border: '1px solid',
                background:
                  actionStatus.type === 'success' ? '#DCFCE7' :
                  actionStatus.type === 'error' ? '#FEE2E2' :
                  actionStatus.type === 'warning' ? '#FEF3C7' : '#DBEAFE',
                borderColor:
                  actionStatus.type === 'success' ? '#22C55E' :
                  actionStatus.type === 'error' ? '#EF4444' :
                  actionStatus.type === 'warning' ? '#F59E0B' : '#3B82F6',
                color:
                  actionStatus.type === 'success' ? '#166534' :
                  actionStatus.type === 'error' ? '#991B1B' :
                  actionStatus.type === 'warning' ? '#92400E' : '#1E3A8A',
              }}
            >
              {actionStatus.message}
            </div>
          )}

          <h4 style={{ fontWeight: 600, fontSize: '14px', margin: '16px 0 12px' }}>
            <i className="fas fa-table" aria-hidden="true" /> Data Terintegrasi{' '}
            <span>{integratedData.length > 0 ? `(${integratedData.length} data)` : ''}</span>
          </h4>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nama</th>
                  <th>No HP</th>
                  <th>No Mesin</th>
                  <th>Sumber</th>
                  <th>Tanggal</th>
                </tr>
              </thead>
              <tbody>
                {loadingIntegration ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>
                      Memuat data terintegrasi dari database...
                    </td>
                  </tr>
                ) : pagedIntegrated.length > 0 ? pagedIntegrated.map((item, index) => (
                  <tr key={`${item.name}-${item.phone}-${index}`}>
                    <td><strong>{item.name}</strong></td>
                    <td>{item.phone}</td>
                    <td><code>{item.engine}</code></td>
                    <td><span className="badge info">{item.source}</span></td>
                    <td>{item.date}</td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>
                      {integrationError
                        ? 'Data terintegrasi tidak dapat dimuat.'
                        : <>Belum ada data terintegrasi. Upload data terlebih dahulu, lalu klik <strong>Jalankan Integrasi</strong>.</>}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {integratedData.length > 0 && (
            <PaginationControls
              page={page}
              totalPages={totalPages}
              totalItems={integratedData.length}
              onPrev={() => setPage((current) => Math.max(1, current - 1))}
              onNext={() => setPage((current) => Math.min(totalPages, current + 1))}
            />
          )}
        </div>
      </div>
    </CrmShell>
  );
}
