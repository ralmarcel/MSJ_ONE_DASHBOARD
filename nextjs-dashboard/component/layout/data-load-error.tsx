'use client';

export function DataLoadError({
  message,
  onRetry,
  loading = false,
}: {
  message: string;
  onRetry: () => void;
  loading?: boolean;
}) {
  return (
    <div
      className="alert error"
      role="alert"
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}
    >
      <span>{message}</span>
      <button
        type="button"
        className="btn-submit"
        onClick={onRetry}
        disabled={loading}
        style={{ padding: '8px 14px' }}
      >
        {loading ? 'Memuat...' : 'Coba lagi'}
      </button>
    </div>
  );
}
