export default function RecoveryCodes({ codes }) {
  function downloadCsv() {
    const escapeCsv = (value) => `"${value.replace(/"/g, '""')}"`;
    const rows = [['Recovery code'], ...codes.map((code) => [code])];
    const csv = rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = 'enmris-recovery-codes.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return (
    <>
      <div className="mt-6 grid grid-cols-2 gap-3 rounded-2xl bg-slate-50 p-5 font-mono text-sm font-semibold text-ink sm:grid-cols-3">
        {codes.map((code) => <code key={code}>{code}</code>)}
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-600">
        The CSV is downloaded to this device and is not encrypted. Store it securely; these codes will not be shown again.
      </p>
      <button className="button-secondary mt-4" onClick={downloadCsv} type="button">
        Download recovery codes (.csv)
      </button>
    </>
  );
}
