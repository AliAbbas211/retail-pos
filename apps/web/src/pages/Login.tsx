import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SessionError } from '@retail-pos/pos-kit';
import { useApp } from '../lib/app';
import { Icon } from '../lib/icons';
import { useLang } from '../lib/i18n';

export default function Login() {
  const { login } = useApp();
  const { t } = useLang();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(identifier, password);
      navigate('/', { replace: true });
    } catch (e) {
      const code = e instanceof SessionError ? e.code : 'SERVER';
      const key = `login.error.${code}`;
      setError(t(key) !== key ? t(key) : t('login.error.SERVER'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <h1>
          <span className="brand-mark">
            <Icon name="logo" size={19} />
          </span>
          Retail POS — Admin
        </h1>
        <div className="field">
          <label>{t('login.loginLabel')}</label>
          <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoFocus style={{ width: '100%' }} />
        </div>
        <div className="field">
          <label>{t('login.passwordLabel')}</label>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} style={{ width: '100%' }} />
        </div>
        {error ? <div className="msg msg-danger">{error}</div> : null}
        <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: '100%', justifyContent: 'center' }}>
          {busy ? t('common.wait') : t('login.signIn')}
        </button>
      </form>
    </div>
  );
}
