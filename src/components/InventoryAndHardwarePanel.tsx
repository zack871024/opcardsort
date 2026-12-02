import { useMemo } from 'react';
import {
  Activity,
  Cpu,
  Download,
  FileSpreadsheet,
  Home,
  RotateCcw,
  StepForward,
  Trash2,
} from 'lucide-react';
import type {
  CardCondition,
  HardwareConnectionState,
  HardwareTelemetryEvent,
  HardwareTransportKind,
  ScannedSessionEntry,
} from '../types/domain.ts';
import {
  formatUsd,
  getCardDisplayName,
  getProxiedCardImageUrl,
} from '../data/catalogRepository.ts';
import { CARD_CONDITIONS } from '../sorting/index.ts';
import { isWebSerialSupported } from '../hardware/index.ts';

export interface InventoryAndHardwarePanelProps {
  sessionId: string;
  entries: readonly ScannedSessionEntry[];
  showInventorySection: boolean;
  showHardwareSection: boolean;
  hardwareKind: HardwareTransportKind;
  hardwareState: HardwareConnectionState;
  hardwareEndpoint: string;
  telemetry: readonly HardwareTelemetryEvent[];
  onAdjustQuantity: (entryId: string, delta: number) => void;
  onChangeCondition: (entryId: string, condition: CardCondition) => void;
  onExportTcgplayerCsv: () => void;
  onExportManifestCsv: () => void;
  onResetSession: () => void;
  onSelectHardwareKind: (kind: HardwareTransportKind) => void;
  onChangeHardwareEndpoint: (url: string) => void;
  onToggleHardwareConnect: () => Promise<void>;
  onHardwarePing: () => Promise<void>;
  onHardwareHome: () => Promise<void>;
  onHardwareFeed: () => Promise<void>;
}

export function InventoryAndHardwarePanel(props: InventoryAndHardwarePanelProps) {
  const { entries, telemetry } = props;

  const summary = useMemo(() => {
    let totalCards = 0;
    let totalValue = 0;
    for (const e of entries) {
      totalCards += e.quantity;
      totalValue += e.unitPriceUsd * e.quantity;
    }
    return { totalCards, totalValue };
  }, [entries]);

  const newestFirst = useMemo(
    () => [...entries].sort((a, b) => b.scanIndex - a.scanIndex),
    [entries]
  );

  return (
    <div className="workbench-col">
      {props.showInventorySection && (
        <section className="station-panel" aria-label="Session Inventory and CSV Export">
          <div className="panel-header">
            <div className="panel-title-group">
              <h2>Session Inventory</h2>
              <p className="mono">{props.sessionId}</p>
            </div>
            <button
              id="btn-reset-session"
              type="button"
              className="btn btn-sm btn-danger"
              disabled={entries.length === 0}
              onClick={props.onResetSession}
            >
              <Trash2 size={13} />
              Reset
            </button>
          </div>

          <div className="kpi-strip">
            <div className="kpi-box">
              <span>Total Sorted Cards</span>
              <strong id="session-total-cards">{summary.totalCards}</strong>
            </div>
            <div className="kpi-box">
              <span>Session Market Value</span>
              <strong id="session-total-value">{formatUsd(summary.totalValue)}</strong>
            </div>
          </div>

          <div className="export-bar">
            <button
              id="btn-export-tcgplayer-csv"
              type="button"
              className="btn btn-brass btn-grow"
              disabled={entries.length === 0}
              onClick={props.onExportTcgplayerCsv}
            >
              <FileSpreadsheet size={14} />
              TCGplayer CSV
            </button>
            <button
              id="btn-export-manifest-csv"
              type="button"
              className="btn btn-grow"
              disabled={entries.length === 0}
              onClick={props.onExportManifestCsv}
            >
              <Download size={14} />
              Sort Manifest CSV
            </button>
          </div>

          <div id="session-inventory-list" className="inventory-scroll">
            {newestFirst.length === 0 ? (
              <div className="empty-notice">
                No cards scanned yet. Use the phone camera, upload a card photo, or
                click <strong>Test Scan</strong> on the 12-card Sample Deck.
              </div>
            ) : (
              newestFirst.map((entry) => {
                const thumb = getProxiedCardImageUrl(entry.card, entry.language);
                return (
                  <div key={entry.entryId} className="inventory-item">
                    <div className="inv-thumb">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={getCardDisplayName(entry.card, entry.language)}
                          loading="lazy"
                        />
                      ) : (
                        <span>{entry.card.code}</span>
                      )}
                    </div>

                    <div className="inv-details">
                      <strong>{getCardDisplayName(entry.card, entry.language)}</strong>
                      <div
                        className="mono"
                        style={{ fontSize: 11, color: 'var(--text-secondary)' }}
                      >
                        {entry.card.id} · {entry.language} · Bin {entry.binNumber} (
                        {entry.binLabel})
                      </div>
                      <div style={{ marginTop: 2 }}>
                        <select
                          id={`select-condition-${entry.entryId}`}
                          aria-label="Card condition"
                          className="select-control"
                          style={{ height: 25, fontSize: 11, width: 'auto', padding: '0 6px' }}
                          value={entry.condition}
                          onChange={(ev) =>
                            props.onChangeCondition(
                              entry.entryId,
                              ev.target.value as CardCondition
                            )
                          }
                        >
                          {CARD_CONDITIONS.map((cond) => (
                            <option key={cond} value={cond}>
                              {cond}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="inv-actions">
                      <span className="mono" style={{ fontWeight: 700, fontSize: 12.5 }}>
                        {formatUsd(entry.unitPriceUsd * entry.quantity)}
                      </span>
                      <div className="qty-stepper">
                        <button
                          id={`btn-qty-dec-${entry.entryId}`}
                          type="button"
                          aria-label="Decrease quantity"
                          onClick={() => props.onAdjustQuantity(entry.entryId, -1)}
                        >
                          −
                        </button>
                        <span className="mono" style={{ fontSize: 12, minWidth: 16, textAlign: 'center' }}>
                          {entry.quantity}
                        </span>
                        <button
                          id={`btn-qty-inc-${entry.entryId}`}
                          type="button"
                          aria-label="Increase quantity"
                          onClick={() => props.onAdjustQuantity(entry.entryId, 1)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {props.showHardwareSection && (
        <section className="station-panel" aria-label="DIY Sorter Hardware Controller">
          <div className="panel-header">
            <div className="panel-title-group">
              <h2>
                <Cpu
                  size={15}
                  style={{ verticalAlign: 'text-bottom', marginRight: 6 }}
                />
                DIY Sorter Hardware Link
              </h2>
              <p>ESP32 / Arduino USB Serial · Raspberry Pi WS &amp; HTTP Bridge</p>
            </div>
            <span className="status-pill">
              <span
                className={`status-dot ${
                  props.hardwareState === 'connected'
                    ? 'is-ready'
                    : props.hardwareState === 'error'
                      ? 'is-error'
                      : 'is-busy'
                }`}
              />
              {props.hardwareState}
            </span>
          </div>

          <div className="rules-grid">
            <div className="form-field">
              <label htmlFor="select-hardware-transport">Hardware Driver</label>
              <select
                id="select-hardware-transport"
                className="select-control"
                value={props.hardwareKind}
                onChange={(e) =>
                  props.onSelectHardwareKind(
                    e.target.value as HardwareTransportKind
                  )
                }
              >
                <option value="virtual">Virtual Chute Simulator</option>
                <option value="websocket">WebSocket Bridge (/api/hardware/ws)</option>
                <option value="http">HTTP Webhook (/api/hardware/route)</option>
                <option value="webserial" disabled={!isWebSerialSupported()}>
                  USB WebSerial 115200 baud
                  {!isWebSerialSupported() ? ' (Chrome/Edge)' : ''}
                </option>
              </select>
            </div>

            {(props.hardwareKind === 'websocket' ||
              props.hardwareKind === 'http') && (
              <div className="form-field">
                <label htmlFor="input-hardware-endpoint">Bridge Endpoint URL</label>
                <input
                  id="input-hardware-endpoint"
                  type="url"
                  className="input-control mono"
                  value={props.hardwareEndpoint}
                  onChange={(e) => props.onChangeHardwareEndpoint(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="scanner-toolbar">
            <button
              id="btn-hardware-connect"
              type="button"
              className="btn btn-brass"
              onClick={() => void props.onToggleHardwareConnect()}
            >
              <RotateCcw size={14} />
              {props.hardwareState === 'connected' &&
              props.hardwareKind !== 'virtual'
                ? 'Disconnect'
                : 'Connect'}
            </button>

            <button
              id="btn-hardware-ping"
              type="button"
              className="btn btn-sm"
              onClick={() => void props.onHardwarePing()}
            >
              <Activity size={13} />
              PING
            </button>

            <button
              id="btn-hardware-home"
              type="button"
              className="btn btn-sm"
              onClick={() => void props.onHardwareHome()}
            >
              <Home size={13} />
              HOME
            </button>

            <button
              id="btn-hardware-feed"
              type="button"
              className="btn btn-sm"
              onClick={() => void props.onHardwareFeed()}
            >
              <StepForward size={13} />
              FEED
            </button>
          </div>

          <div
            id="hardware-telemetry-log"
            className="telemetry-console"
            aria-live="polite"
          >
            {telemetry.length === 0 ? (
              <span style={{ color: 'var(--text-muted)' }}>
                Awaiting sorter commands (`SORT BIN:&lt;n&gt; ID:&lt;card_id&gt;`)…
              </span>
            ) : (
              telemetry.slice(0, 24).map((evt) => (
                <div
                  key={evt.id}
                  className={`telemetry-line ${
                    evt.type === 'ACK' || evt.type === 'HELLO'
                      ? 't-ack'
                      : evt.type === 'ERROR'
                        ? 't-error'
                        : ''
                  }`}
                >
                  [{new Date(evt.ts).toLocaleTimeString()}] [{evt.transport}]{' '}
                  {evt.message}
                  {evt.latencyMs !== undefined ? ` (${evt.latencyMs}ms)` : ''}
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
}
