import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Badge, Btn, Card, PageHeader, Stat, useAction, useLoad } from '../ui';

/** Self-service sign-in security: two-factor authentication (Spec 9.1) and SSO link status. */
export function Security() {
  const { user, reload } = useAuth();
  const s = useLoad(() => api.get<{ mfaEnabled: boolean; hasSecret: boolean; emailConfigured: boolean }>('/auth/mfa/status'), []);
  const { run, busy } = useAction();
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [code, setCode] = useState('');
  const [emailSent, setEmailSent] = useState(false);
  const [disable, setDisable] = useState({ password: '', code: '' });
  const mfaOn = s.data?.mfaEnabled || user?.mfaEnabled;

  const startSetup = () => run(async () => { setSetup(await api.post('/auth/mfa/setup', {})); }, 'Scan the QR with your authenticator app, then enter the 6-digit code it shows');
  const [devNote, setDevNote] = useState('');
  const sendCode = () => run(async () => {
    const r = await api.post<{ sent: boolean; devCode?: string }>('/auth/mfa/email-code', {});
    setEmailSent(true);
    setDevNote(r.devCode ? `Dev mode (no SMTP): your code is ${r.devCode}` : '');
  }, 'Code sent — check your e-mail');
  const enable = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => { await api.post('/auth/mfa/enable', { code }); setSetup(null); setCode(''); await reload(); s.reload(); }, 'Two-factor authentication is now on');
  };
  const doDisable = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => { await api.post('/auth/mfa/disable', disable); setDisable({ password: '', code: '' }); await reload(); s.reload(); }, 'Two-factor authentication is off');
  };

  return (
    <>
      <PageHeader title="Sign-in & security" sub="Two-factor authentication protects your account even if your password leaks" />
      <div className="grid g3 mb">
        <Stat label="Two-factor authentication" value={mfaOn ? 'On' : 'Off'} tone={mfaOn ? 'good' : 'warn'} />
        <Stat label="Authenticator app" value={s.data?.hasSecret ? 'Paired' : 'Not paired'} />
        <Stat label="E-mail codes" value={s.data?.emailConfigured ? 'Available' : 'SMTP not set up'} tone={s.data?.emailConfigured ? 'good' : 'warn'} />
      </div>
      <div className="grid g-main">
        <Card title="Two-factor authentication (TOTP / e-mail OTP)" actions={<Badge v={mfaOn ? 'ACTIVE' : 'INACTIVE'} text={mfaOn ? 'Enabled' : 'Disabled'} />}>
          {!mfaOn ? (
            <>
              <p className="muted">Add a second step at sign-in: a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…) or sent to your e-mail. You can pair the app now, or rely on e-mail codes.</p>
              <div className="row gap" style={{ margin: '10px 0' }}>
                <Btn kind="primary" onClick={startSetup}>Pair an authenticator app</Btn>
                <Btn onClick={sendCode} busy={busy}>{emailSent ? 'Resend e-mail code' : 'Use e-mail codes instead'}</Btn>
              </div>
              {setup && (
                <div className="alert info">
                  <div className="row gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}>
                      {/* Show QR as a link to an online QR generator — zero extra dependency */}
                      <img
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=148x148&data=${encodeURIComponent(setup.otpauth)}`}
                        alt="Scan with authenticator app"
                        width={148} height={148}
                        style={{ display: 'block', borderRadius: 4 }}
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                      />
                    </div>
                    <div>
                      <p style={{ margin: '0 0 6px' }}>Scan this with your authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…), or enter the key manually:</p>
                      <code style={{ fontSize: 13, wordBreak: 'break-all' }}>{setup.secret}</code>
                      <p style={{ margin: '6px 0 0', fontSize: 12 }} className="muted">No internet? Open your app → Add account → Enter a setup key → paste the code above.</p>
                    </div>
                  </div>
                </div>
              )}
              {emailSent && <p className="muted">A code was e-mailed to you (valid 5 minutes).</p>}
              {devNote && <div className="alert warn">{devNote}</div>}
              {(setup || emailSent) && (
                <form onSubmit={enable} className="row gap" style={{ alignItems: 'end', marginTop: 10 }}>
                  <label className="field"><span>6-digit code to confirm</span><input className="input" inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>
                  <Btn kind="primary" type="submit" busy={busy} disabled={code.length !== 6}>Turn on two-factor</Btn>
                </form>
              )}
            </>
          ) : (
            <>
              <p className="muted">Two-factor is on. To turn it off, confirm your password and a valid code.</p>
              <form onSubmit={doDisable} className="row gap" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
                <label className="field"><span>Password</span><input className="input" type="password" autoComplete="current-password" required value={disable.password} onChange={(e) => setDisable({ ...disable, password: e.target.value })} /></label>
                <label className="field"><span>6-digit code</span><input className="input" inputMode="numeric" pattern="\d{6}" maxLength={6} required value={disable.code} onChange={(e) => setDisable({ ...disable, code: e.target.value.replace(/\D/g, '') })} /></label>
                <Btn kind="danger" type="submit" busy={busy} disabled={disable.code.length !== 6}>Turn off</Btn>
              </form>
            </>
          )}
        </Card>
        <Card title="Single sign-on">
          <p className="muted">{user?.ssoLinked ? `This account is linked to ${user.ssoLinked === 'google' ? 'Google' : 'Microsoft'} — the "Sign in with …" button on the login page works.` : 'If your administrator enables Google or Microsoft sign-in, use the button on the login page. The first successful sign-in links this account automatically.'}</p>
          <p className="muted" style={{ fontSize: 12 }}>Changes to your password or MFA are recorded in the audit log.</p>
        </Card>
      </div>
    </>
  );
}
