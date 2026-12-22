/**
 * Settings ▸ AI Providers: connect services, check a connection, and choose what the AI
 * Hub does by default. Key values go straight to the platform; this page only ever sees
 * whether one is set and where it comes from.
 */
import { useEffect, useState } from 'react';
import { Check, KeyRound, LoaderCircle, Server } from 'lucide-react';
import { CREDENTIALS, getProvider, type CredentialSpec } from '@nexus/ai';
import { platform, type SecretStatus } from '../platform';
import { isReady, loadModels, saveCompatible, saveKey, savePrefs, useConnect } from '../services/ai/connect';
import { ui } from '../state/ui';
import { Toggle } from './fields';

const SOURCE: Record<NonNullable<SecretStatus['source']>, string> = { env: 'environment variable', login: 'signed in', keychain: 'saved key', session: 'this session' };

export function AISettings() {
  const prefs = useConnect((s) => s.prefs);
  const [local, setLocal] = useState(platform.kind === 'desktop');
  useEffect(() => void platform.hasLocalKeys().then(setLocal), []);
  return (
    <div className="col ai-settings" style={{ gap: 10 }}>
      <div className="callout">
        <KeyRound size={13} style={{ verticalAlign: -2 }} /> Keys are never saved in projects.{' '}
        {platform.kind === 'desktop'
          ? 'They are encrypted with the keychain of this computer or read from environment variables, and only the main process can use them.'
          : local
            ? 'This page is served from your computer: keys in .env.local or in environment variables stay in that server. A key you type here is kept in memory until the page is closed.'
            : 'A key you type here is kept in memory until this page is closed and is sent only to the service it belongs to.'}
      </div>
      {CREDENTIALS.map((c) => (
        <ProviderCard key={c.provider} spec={c} local={local} />
      ))}
      <div className="card" style={{ padding: 8 }}>
        <div className="row">
          <span className="grow">Use one model for scenes, animation, effects and code</span>
          <Toggle value={prefs.shared} onChange={(shared) => savePrefs({ shared })} />
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <span className="grow">
            Refine visuals
            <div className="hint">Ask for more polished scenes and effects. Answers take longer and use more tokens.</div>
          </span>
          <Toggle value={prefs.polish} onChange={(polish) => savePrefs({ polish })} />
        </div>
      </div>
    </div>
  );
}

function ProviderCard({ spec, local }: { spec: CredentialSpec; local: boolean }) {
  const ready = useConnect((s) => isReady(spec.provider, s));
  const source = useConnect((s) => s.keys[spec.provider]);
  const list = useConnect((s) => s.models[spec.provider]);
  const [draft, setDraft] = useState('');
  const provider = getProvider(spec.provider);
  const compatible = spec.provider === 'compatible';

  const save = async () => {
    if (!draft.trim()) return;
    try {
      await saveKey(spec.provider, draft);
    } catch (err) {
      ui.toast('The key could not be saved', 'error', { detail: (err as Error).message });
      return;
    }
    setDraft('');
    if (platform.kind === 'desktop' && useConnect.getState().keys[spec.provider] === 'session') ui.toast('This computer has no key store', 'warn', { detail: 'The key is kept in memory until you close the app. An environment variable stays.' });
    // a list of models proves that the key works
    if (isReady(spec.provider)) void loadModels(spec.provider, true);
  };
  return (
    <div className="card" style={{ padding: 8 }} data-provider={spec.provider}>
      <div className="row">
        <b>{spec.label}</b>
        <span className={`badge${ready ? ' ok' : ''}`}>{ready ? (source ? SOURCE[source] : 'no key needed') : 'not connected'}</span>
        <span className="grow" />
        {ready ? (
          <button className="btn small ghost" disabled={list?.state === 'loading'} onClick={() => void loadModels(spec.provider, true)} title="Ask the service which models this account can use">
            {list?.state === 'loading' ? <LoaderCircle size={12} className="spin" /> : null} Check
          </button>
        ) : null}
        {source === 'keychain' || source === 'session' ? (
          <button className="btn small ghost" onClick={() => void saveKey(spec.provider, '')}>
            Remove
          </button>
        ) : null}
      </div>
      <div className="hint" style={{ marginTop: 2 }}>{provider?.description}</div>
      {list?.state === 'ready' ? (
        <div className="hint" style={{ color: 'var(--ok)', marginTop: 4 }}>
          <Check size={11} style={{ verticalAlign: -2 }} /> Connected · {list.models.length} models
        </div>
      ) : list?.state === 'error' ? (
        <div className="callout err" style={{ marginTop: 6 }}>
          {list.error}
        </div>
      ) : null}
      {spec.provider === 'anthropic' && !ready && local ? (
        <div className="hint" style={{ marginTop: 6 }}>
          Sign in without a key: run <code className="mono">ant auth login</code> in a terminal, then reopen this page. Or paste an API key:
        </div>
      ) : null}
      {compatible ? <CompatibleForm /> : null}
      <div className="row" style={{ marginTop: 6 }}>
        <input
          className="input grow"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={source === 'env' ? `Using ${spec.envVar}` : source === 'login' ? 'Signed in; a key would be used instead' : compatible ? 'API key, if the server needs one' : 'Paste an API key'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') e.stopPropagation();
            if (e.key === 'Enter') void save();
          }}
          data-testid={`key-${spec.provider}`}
        />
        <button className="btn small" disabled={!draft.trim()} onClick={() => void save()}>
          {ready && source ? 'Replace' : 'Connect'}
        </button>
      </div>
      <div className="faint" style={{ fontSize: 10.5, marginTop: 4 }}>
        {local ? (
          <>
            or set <span className="mono">{spec.envVar}</span>
          </>
        ) : null}
        {spec.keyUrl ? (
          <>
            {local ? ' · ' : ''}
            <a href={spec.keyUrl} target="_blank" rel="noreferrer">
              Get a key
            </a>
          </>
        ) : null}
        {!spec.browser && platform.kind === 'web' && !local ? <> · This service does not answer web pages: use the desktop app or run the studio on this computer.</> : null}
      </div>
    </div>
  );
}

function CompatibleForm() {
  const saved = useConnect((s) => s.compatible);
  const [baseUrl, setBaseUrl] = useState(saved.fromEnv ? '' : saved.baseUrl);
  const [model, setModel] = useState(saved.model);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    const p = await saveCompatible({ baseUrl, model });
    setProblem(p);
    if (!p) {
      ui.toast(baseUrl.trim() ? 'Server saved' : 'Server removed', 'success');
      if (isReady('compatible')) void loadModels('compatible', true);
    }
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape') e.stopPropagation();
    if (e.key === 'Enter') void save();
  };
  return (
    <div className="form-grid wide" style={{ marginTop: 8 }}>
      <label>Address</label>
      <input className="input" placeholder={saved.fromEnv ? saved.baseUrl : 'http://localhost:11434/v1'} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} onKeyDown={keys} data-testid="compatible-url" />
      <label>Model</label>
      <input className="input" placeholder="Name of the model to use" value={model} onChange={(e) => setModel(e.target.value)} onKeyDown={keys} data-testid="compatible-model" />
      <div className="row full">
        <span className="hint grow">
          <Server size={11} style={{ verticalAlign: -2 }} /> An https:// address, or http:// for a server on this computer or your network
        </span>
        <button className="btn small" onClick={() => void save()} data-testid="compatible-save">
          Save server
        </button>
      </div>
      {problem ? <div className="callout err full">{problem}</div> : null}
    </div>
  );
}
