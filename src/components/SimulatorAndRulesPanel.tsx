import { useState } from 'react';
import { ArrowRight, Layers, SlidersHorizontal, Trash2 } from 'lucide-react';
import type {
  LanguageRoutingRule,
  MultiColorPolicy,
  ScannedSessionEntry,
  SetSortPreset,
  SortConfig,
  SortMode,
  UnpricedPolicy,
  VirtualBinState,
} from '../types/domain.ts';
import { formatUsd, getCardDisplayName } from '../data/catalogRepository.ts';

export interface SimulatorAndRulesPanelProps {
  sortConfig: SortConfig;
  bins: readonly VirtualBinState[];
  entries: readonly ScannedSessionEntry[];
  currentDiverterBin: number;
  showBinsSection: boolean;
  showRulesSection: boolean;
  onUpdateSortConfig: (patch: Partial<SortConfig>) => void;
  onClearBin: (binNumber: number) => void;
}

export function SimulatorAndRulesPanel(props: SimulatorAndRulesPanelProps) {
  const { sortConfig, bins, entries, currentDiverterBin } = props;
  const [inspectedBin, setInspectedBin] = useState<number | null>(null);
  const [pinnedSetsInput, setPinnedSetsInput] = useState<string>(
    sortConfig.pinnedSets.join(', ')
  );

  const inspectedEntries =
    inspectedBin === null
      ? []
      : entries.filter((e) => e.binNumber === inspectedBin);

  return (
    <div className="workbench-col">
      {props.showBinsSection && (
        <section
          id="virtual-bin-simulator"
          className="station-panel"
          aria-label="Virtual Chute Simulator"
        >
          <div className="panel-header">
            <div className="panel-title-group">
              <h2>
                <Layers
                  size={15}
                  style={{ verticalAlign: 'text-bottom', marginRight: 6 }}
                />
                Virtual Chute Simulator
              </h2>
              <p>
                {bins.length} active chutes · {sortConfig.binCapacity} cards/bin
                capacity
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {(['chaotic', 'rarity', 'set', 'color', 'price'] as const).map((m) => (
                <button
                  key={m}
                  id={`btn-mode-${m}`}
                  type="button"
                  className={`btn btn-sm${sortConfig.mode === m ? ' btn-brass' : ''}`}
                  onClick={() => props.onUpdateSortConfig({ mode: m })}
                >
                  {m === 'chaotic'
                    ? 'Chaotic Bag'
                    : m.charAt(0).toUpperCase() + m.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div
            id="bin-diverter-head"
            data-current-bin={currentDiverterBin}
            className="diverter-track"
          >
            <span>DIVERTER CARRIAGE</span>
            <span className="diverter-carriage">
              <ArrowRight size={13} />
              CHUTE BIN {currentDiverterBin}
            </span>
          </div>

          <div className="chutes-grid">
            {bins.map((bin) => {
              const fillPct = Math.min(
                100,
                Math.round((bin.count / Math.max(1, bin.capacity)) * 100)
              );
              const isFull = bin.count >= bin.capacity;
              const isTargeted = bin.binNumber === currentDiverterBin;
              const isSelected = inspectedBin === bin.binNumber;

              return (
                <button
                  key={bin.binNumber}
                  id={`bin-chute-${bin.binNumber}`}
                  data-bin-number={bin.binNumber}
                  data-bin-count={bin.count}
                  type="button"
                  className={`bin-chute-card${isTargeted ? ' is-targeted' : ''}${
                    isFull ? ' is-full' : ''
                  }`}
                  onClick={() =>
                    setInspectedBin(isSelected ? null : bin.binNumber)
                  }
                >
                  <div className="chute-head">
                    <span className="chute-num">BIN {bin.binNumber}</span>
                    <span className="chute-tag">{bin.shortTag}</span>
                  </div>
                  <div className="chute-label">{bin.label}</div>
                  <div className="chute-meter" aria-hidden="true">
                    <div
                      className={`chute-meter-fill${isFull ? ' is-full' : ''}`}
                      style={{ width: `${fillPct}%` }}
                    />
                  </div>
                  <div className="chute-stats">
                    <span className="chute-count">{bin.count}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {formatUsd(bin.totalValueUsd)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {inspectedBin !== null && (
            <div
              style={{
                padding: 10,
                borderRadius: 10,
                background: 'var(--bg-recessed)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <strong style={{ fontSize: 12.5 }}>
                  Inspecting Bin {inspectedBin} ({inspectedEntries.length} scans)
                </strong>
                <button
                  id={`btn-clear-bin-${inspectedBin}`}
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={inspectedEntries.length === 0}
                  onClick={() => props.onClearBin(inspectedBin)}
                >
                  <Trash2 size={12} />
                  Empty Bin
                </button>
              </div>
              {inspectedEntries.length === 0 ? (
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  No cards currently routed into Bin {inspectedBin}.
                </span>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {inspectedEntries.slice(0, 8).map((e) => (
                    <div
                      key={e.entryId}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 12,
                      }}
                    >
                      <span>
                        <strong className="mono">{e.card.id}</strong> ·{' '}
                        {getCardDisplayName(e.card, e.language)} ×{e.quantity}
                      </span>
                      <span className="mono">
                        {formatUsd(e.unitPriceUsd * e.quantity)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {props.showRulesSection && (
        <section className="station-panel" aria-label="Sorting Rules Configuration">
          <div className="panel-header">
            <div className="panel-title-group">
              <h2>
                <SlidersHorizontal
                  size={15}
                  style={{ verticalAlign: 'text-bottom', marginRight: 6 }}
                />
                Sorting Rules &amp; Chute Mapping
              </h2>
              <p>Configure physical bin count, price tiers, and language rules</p>
            </div>
          </div>

          <div className="rules-grid">
            <div className="form-field">
              <label htmlFor="select-sort-mode">Primary Sort Mode</label>
              <select
                id="select-sort-mode"
                className="select-control"
                value={sortConfig.mode}
                onChange={(e) =>
                  props.onUpdateSortConfig({ mode: e.target.value as SortMode })
                }
              >
                <option value="chaotic">Chaotic Sort (10–20 Card Numbered Bags)</option>
                <option value="rarity">Rarity / Bulk vs. Hits</option>
                <option value="set">Set / Release</option>
                <option value="color">Color (Deck / Box)</option>
                <option value="price">Market Price Tiers</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="input-max-bins">Physical Chute Count (4–16)</label>
              <input
                id="input-max-bins"
                type="number"
                min={4}
                max={16}
                className="input-control mono"
                value={sortConfig.maxBins}
                onChange={(e) => {
                  const val = Math.max(
                    4,
                    Math.min(16, Number(e.target.value) || 8)
                  );
                  props.onUpdateSortConfig({ maxBins: val });
                }}
              />
            </div>

            <div className="form-field">
              <label htmlFor="select-language-rule">Language Routing Policy</label>
              <select
                id="select-language-rule"
                className="select-control"
                value={sortConfig.languageRule}
                onChange={(e) =>
                  props.onUpdateSortConfig({
                    languageRule: e.target.value as LanguageRoutingRule,
                  })
                }
              >
                <option value="both-unified">EN + JP Unified</option>
                <option value="en-only">English Only (Quarantine JP)</option>
                <option value="jp-only">Japanese Only (Quarantine EN)</option>
                <option value="split-by-lang">Split EN / JP Tiers</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="input-bin-capacity">Cards Per Bin Capacity</label>
              <input
                id="input-bin-capacity"
                type="number"
                min={10}
                max={1000}
                className="input-control mono"
                value={sortConfig.binCapacity}
                onChange={(e) =>
                  props.onUpdateSortConfig({
                    binCapacity: Math.max(10, Number(e.target.value) || 100),
                  })
                }
              />
            </div>
          </div>

          {/* Mode-Specific Controls */}
          {sortConfig.mode === 'set' && (
            <div className="rules-grid">
              <div className="form-field">
                <label htmlFor="select-set-preset">Set Assignment Strategy</label>
                <select
                  id="select-set-preset"
                  className="select-control"
                  value={sortConfig.setPreset}
                  onChange={(e) =>
                    props.onUpdateSortConfig({
                      setPreset: e.target.value as SetSortPreset,
                    })
                  }
                >
                  <option value="pinned-sets">Pinned Sets + Overflow Bin</option>
                  <option value="release-era">Release Era / Product Line</option>
                  <option value="dynamic-auto">Dynamic Auto-Assign</option>
                </select>
              </div>

              {sortConfig.setPreset === 'pinned-sets' && (
                <div className="form-field">
                  <label htmlFor="input-pinned-sets">
                    Pinned Set Codes (comma-separated)
                  </label>
                  <input
                    id="input-pinned-sets"
                    type="text"
                    className="input-control mono"
                    value={pinnedSetsInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setPinnedSetsInput(raw);
                      const parsed = raw
                        .split(',')
                        .map((s) => s.trim().toUpperCase())
                        .filter(Boolean);
                      if (parsed.length > 0) {
                        props.onUpdateSortConfig({ pinnedSets: parsed });
                      }
                    }}
                  />
                </div>
              )}

              <label className="checkbox-row" htmlFor="chk-hits-override">
                <span>Divert Parallels &amp; Hits (≥ ${sortConfig.hitsOverrideMinUsd})</span>
                <input
                  id="chk-hits-override"
                  type="checkbox"
                  checked={sortConfig.hitsOverrideInSetMode}
                  onChange={(e) =>
                    props.onUpdateSortConfig({
                      hitsOverrideInSetMode: e.target.checked,
                    })
                  }
                />
              </label>
            </div>
          )}

          {sortConfig.mode === 'rarity' && (
            <label className="checkbox-row" htmlFor="chk-separate-parallels">
              <span>
                Route all Alternate Arts / Parallels to High Hits (even on C/UC/L base)
              </span>
              <input
                id="chk-separate-parallels"
                type="checkbox"
                checked={sortConfig.separateParallelsInRarity}
                onChange={(e) =>
                  props.onUpdateSortConfig({
                    separateParallelsInRarity: e.target.checked,
                  })
                }
              />
            </label>
          )}

          {sortConfig.mode === 'color' && (
            <div className="form-field">
              <label htmlFor="select-multicolor-policy">
                Dual-Color Leader / Character Policy
              </label>
              <select
                id="select-multicolor-policy"
                className="select-control"
                value={sortConfig.multiColorPolicy}
                onChange={(e) =>
                  props.onUpdateSortConfig({
                    multiColorPolicy: e.target.value as MultiColorPolicy,
                  })
                }
              >
                <option value="multi-bin">Dedicated Multi-Color Bin</option>
                <option value="primary-color">Route to Primary (First) Color</option>
              </select>
            </div>
          )}

          {sortConfig.mode === 'price' && (
            <div className="rules-grid">
              <div className="form-field">
                <label htmlFor="input-price-bulk-max">Bulk Max Ceiling ($ USD)</label>
                <input
                  id="input-price-bulk-max"
                  type="number"
                  step="0.25"
                  min="0.05"
                  className="input-control mono"
                  value={sortConfig.priceThresholds.bulkMaxUsd}
                  onChange={(e) => {
                    const bulkMaxUsd = Math.max(0.05, Number(e.target.value) || 1);
                    props.onUpdateSortConfig({
                      priceThresholds: {
                        bulkMaxUsd,
                        midMaxUsd: Math.max(
                          bulkMaxUsd + 0.5,
                          sortConfig.priceThresholds.midMaxUsd
                        ),
                      },
                    });
                  }}
                />
              </div>

              <div className="form-field">
                <label htmlFor="input-price-mid-max">Mid Tier Ceiling ($ USD)</label>
                <input
                  id="input-price-mid-max"
                  type="number"
                  step="1"
                  min="0.5"
                  className="input-control mono"
                  value={sortConfig.priceThresholds.midMaxUsd}
                  onChange={(e) => {
                    const midMaxUsd = Math.max(
                      sortConfig.priceThresholds.bulkMaxUsd + 0.25,
                      Number(e.target.value) || 10
                    );
                    props.onUpdateSortConfig({
                      priceThresholds: {
                        ...sortConfig.priceThresholds,
                        midMaxUsd,
                      },
                    });
                  }}
                />
              </div>

              <div className="form-field">
                <label htmlFor="select-unpriced-policy">
                  Unpriced / Estimated Cards
                </label>
                <select
                  id="select-unpriced-policy"
                  className="select-control"
                  value={sortConfig.unpricedPolicy}
                  onChange={(e) =>
                    props.onUpdateSortConfig({
                      unpricedPolicy: e.target.value as UnpricedPolicy,
                    })
                  }
                >
                  <option value="use-estimate">Use Rarity / JP Estimate</option>
                  <option value="quarantine-bin">Route to Manual Price Check Bin</option>
                </select>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
