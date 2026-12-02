import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';

export default function AuthenticatorEnrollment({ secret, uri, copied, onCopy }) {
  const [method, setMethod] = useState('qr');

  if (!secret || !uri) return null;

  return (
    <div className="mt-4">
      <p className="text-sm font-semibold text-ink">Choose how to set up your authenticator</p>
      <div aria-label="Authenticator setup method" className="mt-3 flex flex-wrap gap-2" role="group">
        <button
          aria-pressed={method === 'qr'}
          className={method === 'qr' ? 'button-primary' : 'button-secondary'}
          onClick={() => setMethod('qr')}
          type="button"
        >
          Scan QR code
        </button>
        <button
          aria-pressed={method === 'manual'}
          className={method === 'manual' ? 'button-primary' : 'button-secondary'}
          onClick={() => setMethod('manual')}
          type="button"
        >
          Enter setup key
        </button>
      </div>
      {method === 'qr' ? (
        <div className="mt-4 w-fit rounded-xl bg-white p-3" role="img" aria-label="Authenticator setup QR code">
          <QRCodeSVG value={uri} size={176} level="M" includeMargin />
        </div>
      ) : (
        <div className="mt-4 rounded-xl bg-white p-4">
          <p className="text-sm leading-6 text-slate-600">
            In your authenticator app, choose to enter a setup key and type this code.
          </p>
          <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Authenticator setup key</p>
          <code className="mt-2 block break-all text-sm font-bold tracking-wider text-ink">{secret}</code>
          <button className="button-secondary mt-3" onClick={onCopy} type="button">
            {copied ? 'Copied' : 'Copy key'}
          </button>
        </div>
      )}
    </div>
  );
}
