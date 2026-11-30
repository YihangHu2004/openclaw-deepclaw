'use client';

import { useEffect } from 'react';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[DeepClaw UI]', error);
  }, [error]);

  return (
    <html lang="en-US">
      <body style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#030712', color: '#e2e8f0', fontFamily: 'system-ui, sans-serif' }}>
        <main style={{ width: 'min(460px, calc(100% - 48px))', padding: 32, border: '1px solid rgba(148,163,184,.2)', borderRadius: 16, background: 'rgba(15,23,42,.7)' }}>
          <p style={{ margin: '0 0 12px', fontFamily: 'monospace', fontSize: 11, letterSpacing: '.14em', color: '#6ee7b7' }}>DEEPCLAW / RECOVERY</p>
          <h1 style={{ margin: '0 0 12px', fontSize: 28, fontWeight: 500 }}>This workspace hit an unexpected error.</h1>
          <p style={{ margin: '0 0 24px', color: '#94a3b8', lineHeight: 1.6 }}>Your project files and agent session are unchanged. Try recovering the page; if the problem persists, refresh the workspace.</p>
          <button type="button" onClick={reset} style={{ border: '1px solid rgba(110,231,183,.55)', borderRadius: 7, padding: '10px 16px', background: 'rgba(16,185,129,.1)', color: '#a7f3d0', cursor: 'pointer', fontFamily: 'monospace', fontSize: 12 }}>TRY AGAIN</button>
        </main>
      </body>
    </html>
  );
}
