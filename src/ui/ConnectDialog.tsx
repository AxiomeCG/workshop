import { FolderOpen, Plug, Unplug, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { connectClassCad, parseConnection, type LiveSession } from '../cad/classcadBridge';
import { openLocalBundle, type Assembly } from '../model/loadAssembly';

type Props = {
  initialLink: string;
  session: LiveSession | null;
  onSession: (session: LiveSession | null) => void;
  onShowLive: () => void;
  onAssembly: (assembly: Assembly) => void;
  onClose: () => void;
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function ConnectDialog({ initialLink, session, onSession, onShowLive, onAssembly, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState(initialLink);
  const [busy, setBusy] = useState<'connecting' | 'converting' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const element = dialog.current;
    // jsdom has no showModal; the attribute is enough there.
    if (element?.showModal) element.showModal();
    else element?.setAttribute('open', '');
  }, []);

  // Closing the dialog gives up the connection it is waiting for.
  const connecting = useRef<AbortController>(null);
  useEffect(() => () => connecting.current?.abort(), []);

  const attempt = async (kind: typeof busy, action: () => Promise<void>) => {
    setError(null);
    setBusy(kind);
    try {
      await action();
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(null);
    }
  };

  const connect = (event: FormEvent) => {
    event.preventDefault();
    void attempt('connecting', async () => {
      const connection = parseConnection(link);
      const { signal } = (connecting.current = new AbortController());
      const lost = () => {
        onSession(null);
        setError('The ClassCAD session was closed.');
      };
      const joined = await connectClassCad(connection, lost, signal);
      if (signal.aborted) await joined.disconnect();
      else onSession(joined);
    });
  };

  const disconnect = () =>
    attempt(null, async () => {
      onSession(null);
      await session?.disconnect();
    });

  const openFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    void attempt(null, async () => onAssembly(await openLocalBundle([...list])));
  };

  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-labelledby="connect-title"
      onClose={onClose}
      onCancel={onClose}
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <div className="dialog-body">
        <div className="sheet-head">
          <h2 id="connect-title">Connect ClassCAD</h2>
          <button type="button" className="button icon quiet" aria-label="Close dialog" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>

        <p className={session ? 'connection on' : 'connection'}>
          <span className="dot" aria-hidden="true" />
          {session ? 'Connected' : busy === 'connecting' ? 'Connecting…' : 'Not connected'}
        </p>

        {session ? (
          <>
            <p>
              {session.name}, {session.parts.length} {session.parts.length === 1 ? 'part' : 'parts'}
              <span className="muted address">{session.address}</span>
            </p>
            {session.parts.length === 0 ? (
              <p className="muted">The session is open but holds no part yet.</p>
            ) : (
              <>
                <ul className="live-parts">
                  {session.parts.map((part) => (
                    <li key={part.objectId}>{part.name}</li>
                  ))}
                </ul>
                <div className="button-row">
                  <button type="button" className="button primary" onClick={onShowLive}>
                    Show live scene
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={busy !== null}
                    onClick={() => void attempt('converting', async () => onAssembly(await session.toAssembly()))}
                  >
                    {busy === 'converting' ? 'Converting…' : 'Convert to Workshop'}
                  </button>
                </div>
              </>
            )}
            <button type="button" className="button wide" onClick={() => void disconnect()}>
              <Unplug aria-hidden="true" /> Disconnect
            </button>
          </>
        ) : (
          <form onSubmit={connect} className="stack">
            <label className="field-label" htmlFor="classcad-link">
              Invite link or WebSocket URL
            </label>
            <input
              id="classcad-link"
              className="text-input"
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="http://127.0.0.1:9098/?invite=…"
              value={link}
              onChange={(event) => setLink(event.target.value)}
            />
            <button type="submit" className="button primary wide" disabled={busy !== null}>
              <Plug aria-hidden="true" /> Connect
            </button>
          </form>
        )}

        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}

        <hr />
        <p className="muted">
          Or open a bundle from this computer: select its <code>assembly.json</code> and all its <code>.glb</code> files.
        </p>
        <button type="button" className="button wide" onClick={() => files.current?.click()}>
          <FolderOpen aria-hidden="true" /> Open local bundle
        </button>
        <input
          ref={files}
          type="file"
          multiple
          hidden
          accept=".json,.glb"
          aria-label="Bundle files"
          onChange={(event) => {
            openFiles(event.target.files);
            event.target.value = '';
          }}
        />
      </div>
    </dialog>
  );
}
