import { useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  MapPin,
  MinusCircle,
  Package,
  PackageCheck,
  Search,
  Trash2,
} from 'lucide-react';
import type { ChaoticBagStoreState } from '../types/domain.ts';
import {
  formatUsd,
  getCardDisplayName,
  getProxiedCardImageUrl,
} from '../data/catalogRepository.ts';
import {
  getBagCardCount,
  getBagTotalValueUsd,
  getOpenChaoticBag,
  searchCardsAcrossBags,
} from '../sorting/index.ts';

export interface ChaoticBagsPanelProps {
  bagStore: ChaoticBagStoreState;
  isChaoticModeActive: boolean;
  onActivateChaoticMode: () => void;
  onUpdateOpenBagMeta: (updates: {
    bagId?: string;
    locationNote?: string;
    targetSize?: number;
    bagPrefix?: string;
  }) => void;
  onSealActiveBag: () => void;
  onPickCardFromBag: (bagId: string, itemId: string) => void;
  onDeleteBag: (bagId: string) => void;
  onExportBagsCsv: () => void;
}

export function ChaoticBagsPanel(props: ChaoticBagsPanelProps) {
  const { bagStore, isChaoticModeActive } = props;
  const [finderQuery, setFinderQuery] = useState('');
  const [expandedBagId, setExpandedBagId] = useState<string | null>(null);

  const openBag = useMemo(() => getOpenChaoticBag(bagStore), [bagStore]);
  const openBagCount = getBagCardCount(openBag);
  const openBagValue = getBagTotalValueUsd(openBag);
  const openFillPct = Math.min(
    100,
    Math.round((openBagCount / Math.max(1, openBag.targetSize)) * 100)
  );

  const sealedBags = useMemo(
    () => bagStore.bags.filter((b) => b.status === 'sealed'),
    [bagStore.bags]
  );

  const totalBaggedCards = useMemo(
    () => bagStore.bags.reduce((sum, b) => sum + getBagCardCount(b), 0),
    [bagStore.bags]
  );

  const searchHits = useMemo(
    () => searchCardsAcrossBags(bagStore, finderQuery),
    [bagStore, finderQuery]
  );

  return (
    <section
      id="chaotic-bags-panel"
      className="station-panel"
      aria-label="Chaotic Bag Sort and Card Finder"
    >
      <div className="panel-header">
        <div className="panel-title-group">
          <h2>
            <Package
              size={15}
              style={{ verticalAlign: 'text-bottom', marginRight: 6 }}
            />
            Chaotic Bag Inventory &amp; Finder
          </h2>
          <p>
            {sealedBags.length} sealed bags · {totalBaggedCards} indexed cards
          </p>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          {!isChaoticModeActive && (
            <button
              id="btn-enable-chaotic-mode"
              type="button"
              className="btn btn-sm btn-brass"
              onClick={props.onActivateChaoticMode}
            >
              Start Chaotic Mode
            </button>
          )}
          <button
            id="btn-export-bags-csv"
            type="button"
            className="btn btn-sm"
            disabled={totalBaggedCards === 0}
            onClick={props.onExportBagsCsv}
          >
            <Download size={13} />
            Bags CSV
          </button>
        </div>
      </div>

      {/* 1. Instant Card-to-Bag Lookup Search */}
      <div
        style={{
          padding: 11,
          borderRadius: 10,
          background: 'var(--bg-recessed)',
          border: '1px solid var(--border-strong)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <label
          htmlFor="input-bag-finder"
          style={{ fontSize: 12, fontWeight: 700, color: 'var(--brass)' }}
        >
          Find Card in Bags (search code like OP01-120, name, or bag ID)
        </label>
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Search
            size={14}
            style={{ position: 'absolute', left: 10, color: 'var(--text-muted)' }}
          />
          <input
            id="input-bag-finder"
            type="search"
            className="input-control"
            style={{ paddingLeft: 30, background: 'var(--surface-1)' }}
            placeholder="Search e.g. OP01-120, Shanks, ST01-001, BAG-0001…"
            value={finderQuery}
            onChange={(e) => setFinderQuery(e.target.value)}
          />
        </div>

        {finderQuery.trim().length > 0 && (
          <div
            id="bag-finder-results"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              maxHeight: 260,
              overflowY: 'auto',
            }}
          >
            {searchHits.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 2px' }}>
                No bagged cards matched &quot;{finderQuery}&quot;.
              </div>
            ) : (
              searchHits.map(({ bag, item }) => {
                const thumb = getProxiedCardImageUrl(item.card, item.language);
                return (
                  <div
                    key={`${bag.bagId}-${item.itemId}`}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '38px 1fr auto',
                      gap: 9,
                      alignItems: 'center',
                      padding: '8px 9px',
                      borderRadius: 8,
                      background: 'var(--surface-2)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div className="inv-thumb" style={{ width: 38 }}>
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={getCardDisplayName(item.card, item.language)}
                          loading="lazy"
                        />
                      ) : (
                        <span>{item.card.code}</span>
                      )}
                    </div>

                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                        <span
                          className="mono"
                          style={{
                            padding: '2px 7px',
                            borderRadius: 5,
                            background: 'var(--brass)',
                            color: 'var(--brass-ink)',
                            fontWeight: 800,
                            fontSize: 11.5,
                          }}
                        >
                          {bag.bagId} · Slot #{item.slotNumber}
                        </span>
                        <span className="meta-tag">
                          {bag.status === 'sealed' ? 'SEALED' : 'OPEN BAG'}
                        </span>
                        {bag.locationNote && (
                          <span className="meta-tag">
                            <MapPin size={10} />
                            {bag.locationNote}
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          fontWeight: 700,
                          fontSize: 12.5,
                          marginTop: 3,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {item.card.id} · {getCardDisplayName(item.card, item.language)} (
                        {item.card.variantLabel})
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        Qty {item.quantity} · {item.language} · {item.condition} ·{' '}
                        {formatUsd(item.unitPriceUsd)}
                      </div>
                    </div>

                    <button
                      id={`btn-pick-bag-item-${item.itemId}`}
                      type="button"
                      className="btn btn-sm"
                      title="Pull 1 card from this bag"
                      onClick={() => props.onPickCardFromBag(bag.bagId, item.itemId)}
                    >
                      <MinusCircle size={13} />
                      Pick 1
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* 2. Currently Open Chaotic Bag Workbench */}
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          background: 'var(--surface-2)',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: 9,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div>
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 800,
                letterSpacing: '0.07em',
                color: 'var(--brass)',
              }}
            >
              ACTIVE OPEN BAG
            </span>
            <h3 className="mono" style={{ fontSize: 17, fontWeight: 800 }}>
              {openBag.bagId}
            </h3>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="mono" style={{ fontSize: 15, fontWeight: 800 }}>
              {openBagCount} / {openBag.targetSize} cards
            </div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {formatUsd(openBagValue)}
            </div>
          </div>
        </div>

        <div className="chute-meter" aria-hidden="true">
          <div
            className={`chute-meter-fill${
              openBagCount >= openBag.targetSize ? ' is-full' : ''
            }`}
            style={{ width: `${openFillPct}%` }}
          />
        </div>

        <div className="rules-grid">
          <div className="form-field">
            <label htmlFor="input-open-bag-id">Bag Inventory Label</label>
            <input
              id="input-open-bag-id"
              type="text"
              className="input-control mono"
              value={openBag.bagId}
              onChange={(e) =>
                props.onUpdateOpenBagMeta({ bagId: e.target.value })
              }
            />
          </div>

          <div className="form-field">
            <label htmlFor="input-bag-target-size">Target Cards / Bag (10–20)</label>
            <input
              id="input-bag-target-size"
              type="number"
              min={5}
              max={100}
              className="input-control mono"
              value={openBag.targetSize}
              onChange={(e) =>
                props.onUpdateOpenBagMeta({
                  targetSize: Math.max(5, Math.min(100, Number(e.target.value) || 15)),
                })
              }
            />
          </div>

          <div className="form-field">
            <label htmlFor="input-open-bag-location">
              Box / Shelf Location (optional)
            </label>
            <input
              id="input-open-bag-location"
              type="text"
              className="input-control"
              placeholder="e.g. Box A · Row 1"
              value={openBag.locationNote}
              onChange={(e) =>
                props.onUpdateOpenBagMeta({ locationNote: e.target.value })
              }
            />
          </div>
        </div>

        <button
          id="btn-seal-active-bag"
          type="button"
          className="btn btn-brass"
          disabled={openBagCount === 0}
          onClick={props.onSealActiveBag}
        >
          <PackageCheck size={15} />
          Seal {openBag.bagId} ({openBagCount} cards) &amp; Generate Next Bag ID
        </button>

        {openBag.items.length > 0 && (
          <div
            style={{
              maxHeight: 150,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              paddingTop: 4,
              borderTop: '1px solid var(--border-subtle)',
              fontSize: 12,
            }}
          >
            {[...openBag.items].reverse().map((it) => (
              <div
                key={it.itemId}
                style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <strong className="mono">#{it.slotNumber}</strong> ·{' '}
                  <span className="mono">{it.card.id}</span> ·{' '}
                  {getCardDisplayName(it.card, it.language)}
                </span>
                <span className="mono" style={{ flex: 'none' }}>
                  {formatUsd(it.unitPriceUsd * it.quantity)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Sealed Bags Directory */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div
          style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text-secondary)',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <Archive size={13} />
          Sealed Bags Archive ({sealedBags.length})
        </div>

        {sealedBags.length === 0 ? (
          <div className="empty-notice" style={{ padding: '14px 10px' }}>
            Switch sort mode to <strong>Chaotic</strong>, scan 10–20 cards into{' '}
            <strong className="mono">{openBag.bagId}</strong>, and tap{' '}
            <strong>Seal Bag</strong> to index your first pack.
          </div>
        ) : (
          <div
            style={{
              maxHeight: 240,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            {sealedBags.map((bag) => {
              const count = getBagCardCount(bag);
              const val = getBagTotalValueUsd(bag);
              const isExpanded = expandedBagId === bag.bagId;

              return (
                <div
                  key={bag.bagId}
                  style={{
                    borderRadius: 8,
                    background: 'var(--bg-recessed)',
                    border: '1px solid var(--border-subtle)',
                    padding: '8px 10px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedBagId(isExpanded ? null : bag.bagId)
                      }
                      style={{
                        border: 0,
                        background: 'transparent',
                        padding: 0,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      <CheckCircle2 size={14} style={{ color: 'var(--jade)' }} />
                      <strong className="mono" style={{ fontSize: 13 }}>
                        {bag.bagId}
                      </strong>
                      {bag.locationNote && (
                        <span className="meta-tag">{bag.locationNote}</span>
                      )}
                      {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="mono" style={{ fontSize: 12 }}>
                        {count} cards · <strong>{formatUsd(val)}</strong>
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        aria-label={`Delete ${bag.bagId}`}
                        onClick={() => props.onDeleteBag(bag.bagId)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div
                      style={{
                        borderTop: '1px solid var(--border-subtle)',
                        paddingTop: 6,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        fontSize: 11.5,
                      }}
                    >
                      {bag.items.map((it) => (
                        <div
                          key={it.itemId}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          <span>
                            <strong className="mono">Slot #{it.slotNumber}</strong> ·{' '}
                            <span className="mono">{it.card.id}</span> ·{' '}
                            {getCardDisplayName(it.card, it.language)} ×{it.quantity}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ height: 24, padding: '0 7px', fontSize: 11 }}
                            onClick={() => props.onPickCardFromBag(bag.bagId, it.itemId)}
                          >
                            Pick 1
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
