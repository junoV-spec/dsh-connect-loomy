/**
 * The Loomy card's stylesheet.
 *
 * Written against the SAME alias tokens as `dsh-connect-trae` and
 * `dsh-connect-workbuddy` (`--dsw-alias-*`), so the card follows the host's
 * light/dark theme and reads as a sibling of the Trae page beside it.
 *
 * Two host facts the palette has to respect:
 *
 *  - `--dsw-alias-bg-layer-1/2/3` are ALL `#fff` in the light theme. Cards are
 *    separated by their border, not by a fill, so anything that needs to sit
 *    "inside" a card uses a translucent grey instead of a lower layer.
 *  - `--dsw-alias-brand-primary` is DSH's CONTRAST colour (`#0f1115` light,
 *    `#f9fafb` dark), not an accent. A primary button is therefore painted with
 *    the contrast colour, and Loomy's own accent is a local variable.
 *
 * Every selector is prefixed `dsm-loomy-`: the card shares a page with other
 * plugins, and an unscoped rule here would restyle someone else's controls.
 */
export const LOOMY_CARD_CSS = `
.dsm-loomy-card{
  --loomy-accent:#2f7d6d;
  --loomy-accent-soft:rgba(47,125,109,.10);
  --loomy-accent-line:rgba(47,125,109,.34);
  --loomy-surface:rgba(127,127,127,.065);
  --loomy-surface-strong:rgba(127,127,127,.12);
  display:flex;flex-direction:column;gap:16px;padding:2px 0 24px;
  color:var(--dsw-alias-label-primary,#0f1115);font-size:13px;line-height:1.6;
}
@media (prefers-color-scheme:dark){
  .dsm-loomy-card{
    --loomy-accent:#5fae95;
    --loomy-accent-soft:rgba(95,174,149,.14);
    --loomy-accent-line:rgba(95,174,149,.42);
    --loomy-surface:rgba(255,255,255,.05);
    --loomy-surface-strong:rgba(255,255,255,.09);
  }
}

/* ---------- header ---------- */
.dsm-loomy-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.dsm-loomy-head-copy{display:flex;flex-direction:column;gap:4px;min-width:0}
.dsm-loomy-title{display:flex;align-items:center;gap:9px;margin:0;font-size:16px;font-weight:600;line-height:1.4}
.dsm-loomy-version{flex:none;padding:0 7px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:999px;font-size:10.5px;line-height:17px;font-weight:500;color:var(--dsw-alias-label-tertiary,#81858c)}
.dsm-loomy-subtitle{margin:0;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#81858c)}
.dsm-loomy-head-actions{display:flex;align-items:center;gap:8px;flex:none}

/* ---------- buttons ---------- */
.dsm-loomy-btn{appearance:none;font:inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;
  border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:8px;padding:4px 12px;font-size:12.5px;line-height:1.55;font-weight:500;
  color:var(--dsw-alias-label-secondary,#61666b);background:transparent;transition:border-color .15s,background .15s,color .15s}
.dsm-loomy-btn:hover:not(:disabled){color:var(--dsw-alias-label-primary,#0f1115);border-color:var(--dsw-alias-label-tertiary,#81858c);background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}
.dsm-loomy-btn:focus-visible{outline:2px solid var(--loomy-accent);outline-offset:1px}
.dsm-loomy-btn:disabled{opacity:.4;cursor:default}
.dsm-loomy-btn-primary{border-color:transparent;background:var(--dsw-alias-label-primary,#0f1115);color:var(--dsw-alias-bg-layer-3,#fff)}
.dsm-loomy-btn-primary:hover:not(:disabled){background:var(--dsw-alias-label-primary,#0f1115);color:var(--dsw-alias-bg-layer-3,#fff);opacity:.88}
.dsm-loomy-btn-sm{padding:2px 10px;font-size:12px;border-radius:7px}
.dsm-loomy-btn-quiet{border-color:transparent;color:var(--dsw-alias-label-tertiary,#81858c);padding:2px 7px}
.dsm-loomy-btn-quiet:hover:not(:disabled){color:var(--dsw-alias-label-primary,#0f1115);background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}
.dsm-loomy-btn-danger:hover:not(:disabled){color:var(--dsw-alias-state-error-primary,#d0342c)}

/* ---------- alerts ---------- */
.dsm-loomy-alert{display:flex;flex-direction:column;gap:4px;padding:9px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-left:3px solid var(--dsw-alias-state-warn-primary,#d97706);
  border-radius:10px;background:var(--loomy-surface);font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#61666b)}
.dsm-loomy-alert-bad{border-left-color:var(--dsw-alias-state-error-primary,#d0342c)}
.dsm-loomy-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary,#81858c);word-break:break-all}

/* ---------- panels ---------- */
.dsm-loomy-panel{padding:14px 16px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:14px;background:var(--dsw-alias-bg-layer-3,#fff)}
.dsm-loomy-panel-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.dsm-loomy-panel-title{margin:0;font-size:13px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-primary,#0f1115);display:flex;align-items:center;gap:8px}
.dsm-loomy-panel-note{margin:0 0 10px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary,#81858c)}

/* ---------- key/value rows ---------- */
.dsm-loomy-kv{display:flex;align-items:baseline;justify-content:space-between;gap:16px;padding:6px 0;font-size:12.5px;line-height:1.7}
.dsm-loomy-kv+.dsm-loomy-kv{border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.04))}
.dsm-loomy-kv-k{flex:none;color:var(--dsw-alias-label-tertiary,#81858c)}
.dsm-loomy-kv-v{min-width:0;text-align:right;color:var(--dsw-alias-label-primary,#0f1115);overflow-wrap:anywhere}

/* ---------- chips & dots ---------- */
.dsm-loomy-chip{display:inline-flex;align-items:center;gap:5px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:999px;
  font-size:11px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary,#61666b);white-space:nowrap}
.dsm-loomy-chip-ok{color:var(--dsw-alias-state-success-primary,#15803d);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#15803d) 34%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#15803d) 9%,transparent)}
.dsm-loomy-chip-warn{color:var(--dsw-alias-state-warn-primary,#b45309);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 34%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b45309) 9%,transparent)}
.dsm-loomy-chip-bad{color:var(--dsw-alias-state-error-primary,#d0342c);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d0342c) 34%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d0342c) 9%,transparent)}
.dsm-loomy-chip-brand{color:var(--loomy-accent);border-color:var(--loomy-accent-line);background:var(--loomy-accent-soft)}
.dsm-loomy-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--dsw-alias-label-dimmed,#e1e5ee)}
.dsm-loomy-dot-ok{background:var(--dsw-alias-state-success-primary,#15803d)}
.dsm-loomy-dot-warn{background:var(--dsw-alias-state-warn-primary,#b45309)}
.dsm-loomy-dot-bad{background:var(--dsw-alias-state-error-primary,#d0342c)}
.dsm-loomy-dot-brand{background:var(--loomy-accent)}

/* ---------- pool table ---------- */
.dsm-loomy-table{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:12px;overflow:hidden;background:transparent}
.dsm-loomy-row{display:grid;grid-template-columns:minmax(0,1fr) 54px 58px auto;gap:10px;align-items:center;padding:9px 12px;font-size:12.5px;color:var(--dsw-alias-label-secondary,#61666b)}
.dsm-loomy-row+.dsm-loomy-row{border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.04))}
.dsm-loomy-row-head{padding:6px 12px;background:transparent;color:var(--dsw-alias-label-tertiary,#81858c);font-size:11px;font-weight:600;letter-spacing:.02em}
.dsm-loomy-row-on{background:var(--loomy-accent-soft);box-shadow:inset 3px 0 0 var(--loomy-accent)}
.dsm-loomy-who{display:flex;align-items:center;gap:8px;min-width:0}
.dsm-loomy-who-chip{flex:none}
.dsm-loomy-who-top{display:flex;align-items:center;gap:7px;min-width:0}
.dsm-loomy-who-top .dsm-loomy-who-name{min-width:0}
.dsm-loomy-who-copy{display:flex;flex-direction:column;gap:0;min-width:0}
.dsm-loomy-who-name{color:var(--dsw-alias-label-primary,#0f1115);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.5}
.dsm-loomy-who-id{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary,#81858c);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsm-loomy-cell{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsm-loomy-cell-num{font-variant-numeric:tabular-nums;text-align:right;color:var(--dsw-alias-label-primary,#0f1115);font-weight:600}
.dsm-loomy-cell-end{text-align:right;font-variant-numeric:tabular-nums}
.dsm-loomy-cell-num-off{color:var(--dsw-alias-label-tertiary,#81858c);font-weight:400}
.dsm-loomy-row-actions{display:flex;align-items:center;gap:2px;justify-content:flex-end;flex:none}
.dsm-loomy-icon-btn{padding:3px 6px;line-height:1;border-radius:6px}
.dsm-loomy-icon-btn svg{display:block;opacity:.8}
.dsm-loomy-icon-btn:hover:not(:disabled) svg{opacity:1}
.dsm-loomy-icon-on{color:var(--loomy-accent);background:var(--loomy-accent-soft)}
.dsm-loomy-icon-on svg{opacity:1}
.dsm-loomy-icon-busy{font-size:11px;line-height:13px}

/* ---------- metrics ---------- */
.dsm-loomy-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.dsm-loomy-metric{padding:9px 11px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.04));border-radius:11px;background:var(--loomy-surface);min-width:0}
.dsm-loomy-metric-label{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#81858c);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsm-loomy-metric-value{margin-top:1px;font-size:19px;line-height:1.25;font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#0f1115)}
.dsm-loomy-metric-value-sm{font-size:15px;line-height:1.45}
.dsm-loomy-metric-sub{margin-top:1px;font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#81858c)}

/* ---------- bar chart ---------- */
.dsm-loomy-chart{display:flex;align-items:flex-end;justify-content:space-between;gap:4px;margin-top:14px;padding:0 2px}
.dsm-loomy-bar{flex:1 1 0;max-width:72px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:5px;min-width:0}
.dsm-loomy-bar-track{width:100%;max-width:26px;display:flex;align-items:flex-end;height:56px;padding:0;border-radius:6px;background:rgba(127,127,127,.055);transition:background .15s}
.dsm-loomy-bar:hover .dsm-loomy-bar-track{background:rgba(127,127,127,.13)}
.dsm-loomy-chart{position:relative}
.dsm-loomy-chart::after{content:"";position:absolute;left:2px;right:2px;bottom:20px;height:1px;background:var(--dsw-alias-border-l2,rgba(0,0,0,.1))}
.dsm-loomy-bar-fill{width:100%;border-radius:5px;background:var(--loomy-accent-line);transition:background .15s,filter .15s}
.dsm-loomy-bar:hover .dsm-loomy-bar-fill{background:var(--loomy-accent)}
.dsm-loomy-bar-fill-today{background:var(--loomy-accent)}
.dsm-loomy-bar-label{font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary,#81858c);white-space:nowrap}

/* ---------- read-only switch ---------- */
.dsm-loomy-toggle{display:inline-flex;align-items:center;gap:9px;font-size:12.5px;color:var(--dsw-alias-label-secondary,#61666b)}
.dsm-loomy-toggle-btn{appearance:none;font:inherit;cursor:pointer;width:100%;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:11px;background:var(--loomy-surface);text-align:left;transition:border-color .15s,background .15s}
.dsm-loomy-toggle-btn:hover:not(:disabled){border-color:var(--dsw-alias-label-tertiary,#81858c)}
.dsm-loomy-toggle-btn:focus-visible{outline:2px solid var(--loomy-accent);outline-offset:1px}
.dsm-loomy-toggle-btn:disabled{cursor:default;opacity:.85}
.dsm-loomy-toggle-copy{display:flex;flex-direction:column;gap:1px;min-width:0}
.dsm-loomy-toggle-label{font-weight:500;color:var(--dsw-alias-label-primary,#0f1115);line-height:1.5}
.dsm-loomy-toggle-hint{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#81858c)}
.dsm-loomy-toggle-track{position:relative;inline-size:32px;block-size:18px;border-radius:999px;background:rgba(120,124,130,.42);flex:none;transition:background .15s}
.dsm-loomy-toggle-track::after{content:"";position:absolute;inset-block-start:2px;inset-inline-start:2px;inline-size:14px;block-size:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .15s}
.dsm-loomy-toggle-on .dsm-loomy-toggle-track{background:var(--loomy-accent)}
.dsm-loomy-toggle-on .dsm-loomy-toggle-track::after{transform:translateX(14px)}

/* ---------- list rows ---------- */
.dsm-loomy-list{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:12px;overflow:hidden}
.dsm-loomy-list-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:8px 12px;font-size:12.5px}
.dsm-loomy-list-row+.dsm-loomy-list-row{border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.04))}
.dsm-loomy-list-name{min-width:0;color:var(--dsw-alias-label-primary,#0f1115);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsm-loomy-list-meta{flex:none;color:var(--dsw-alias-label-tertiary,#81858c);font-variant-numeric:tabular-nums;font-size:11.5px}
.dsm-loomy-empty{padding:12px 2px;font-size:12.5px;color:var(--dsw-alias-label-tertiary,#81858c)}
.dsm-loomy-dim{color:var(--dsw-alias-label-tertiary,#81858c)}

@media (max-width:560px){
  .dsm-loomy-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
  .dsm-loomy-row{grid-template-columns:minmax(0,1fr) auto;row-gap:2px}
  .dsm-loomy-row-head{display:none}
  .dsm-loomy-cell-hide-sm{display:none}
}
`
