window.__ModuleLoader__.load({
	id: "dsh-connect-loomy",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
		// src/client/copy.ts
		/** Card copy, kept in one object so both the page and its empty states agree. */
		const COPY = {
			title: "Loomy",
			subtitle: "把本机登录的 Loomy 模型接入 DSH，并显示只读的积分概览。",
			refresh: "刷新",
			refreshing: "刷新中…",
			account: "账号",
			accountPanel: "账号与凭证",
			points: "积分",
			models: "模型",
			usage: "近 7 日消耗",
			noCredential: "没有找到 Loomy 的登录凭证。先在 Loomy 里登录并发送一条消息，再回到这里刷新。",
			expired: "Loomy 的模型会话已过期。在 Loomy 里随便发一条消息刷新会话，或在本页下方填入新的会话令牌。",
			sourceLocal: "本机安全存储",
			sourceManual: "手动令牌",
			sourcePool: "账号池",
			permanent: "永久积分",
			daily: "每日积分",
			total: "合计",
			checkin: "今日签到",
			checkinClaimed: "已领取",
			checkinPending: "未领取",
			today: "今天",
			yesterday: "昨天",
			context: "上下文",
			multiplier: "倍率",
			reasoning: "思考档",
			noModels: "还没有读到模型目录。",
			pool: "账号池",
			poolHint: "在 Loomy 里切换登录后回来点「登记当前账号」，会话会加密保存在本机。固定某个账号后，请求就一直用它。",
			poolEmpty: "账号池还是空的：点「登记当前账号」把 Loomy 当前登录的账号存进来。",
			poolRecord: "登记当前账号",
			poolRecording: "登记中…",
			poolTest: "测试",
			poolTesting: "测试中…",
			poolUse: "固定使用",
			poolActive: "当前使用",
			poolRemove: "删除",
			poolRemoving: "删除中…",
			poolReady: "可用",
			poolUntested: "未测试",
			poolExpired: "已过期",
			poolBroken: "不可用",
			poolInUse: "正在使用",
			poolPinned: "已固定账号",
			poolRelease: "取消固定",
			checkinSection: "每日签到",
			checkinNow: "立即领取",
			checkinDone: "今日已领取",
			checkinRunning: "领取中…",
			checkinAuto: "自动签到",
			checkinAutoOn: "开启中 · 每天自动领取一次",
			checkinAutoOff: "关闭 · 需要手动领取",
			checkinLocked: "已在插件设置里固定开启",
			checkinInactive: "不在活动范围",
			sourceOk: "已连接",
			sourceNone: "未连接",
			checkinToday: "今日消耗",
			imageOn: "工具已开启",
			imageOff: "工具未开启",
			priceUnknown: "价格未公布",
			imageHintOn: "模型可在你明确要求时调用 loomy_draw_image。每张真实扣积分。",
			imageHintOff: "在设置里打开「允许模型自主生图」后，这个工具才会出现在模型手里。",
			catalogGateway: "目录：网关",
			catalogCache: "目录：本机缓存",
			catalogFallback: "目录：内置兜底",
			checkinHint: "签到奖励每天一次，金额由 Loomy 决定。需要安全验证时插件不会代填验证码，会提示你到 Loomy 主窗口领取。自动签到可在插件设置里打开。",
			on: "已开启",
			off: "未开启",
			loading: "读取中…",
			error: "读取失败"
		};
		// src/client/styles.ts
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
		const LOOMY_CARD_CSS = `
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
`;
		// src/client/ensure-styles.ts
		/**
		* Inject the card's stylesheet once.
		*
		* DSH composes several plugins into one settings page and gives a plugin no
		* stylesheet slot: a `<style>` element is the mechanism `dsh-connect-trae` and
		* `dsh-connect-workbuddy` both use, and the id makes a second mount (the card is
		* rendered in both the plugin page and the side panel) a no-op instead of a
		* duplicate rule set.
		*
		* Guarded for a non-browser evaluation context so the module can be imported by
		* a Node test without a DOM.
		*/
		const STYLE_ID = "dsh-connect-loomy-card-styles";
		function ensureLoomyStyles() {
			if (typeof document === "undefined") return;
			if (document.getElementById(STYLE_ID) !== null) return;
			const element = document.createElement("style");
			element.id = STYLE_ID;
			element.textContent = LOOMY_CARD_CSS;
			document.head.appendChild(element);
		}
		// src/client/LoomyCard.tsx
		/** Mirrors `src/web.ts`; pinned by a test so the two never drift. */
		const STATUS_PATH = "/dsh-connect-loomy/status";
		const REFRESH_PATH = "/dsh-connect-loomy/refresh";
		const POOL_RECORD_PATH = "/dsh-connect-loomy/pool/record";
		const POOL_TEST_PATH = "/dsh-connect-loomy/pool/test";
		const POOL_REMOVE_PATH = "/dsh-connect-loomy/pool/remove";
		const POOL_ACTIVATE_PATH = "/dsh-connect-loomy/pool/activate";
		const CHECKIN_PATH = "/dsh-connect-loomy/checkin";
		const PREFS_PATH = "/dsh-connect-loomy/prefs";
		const SOURCE_TEXT = {
			"local-cache": COPY.sourceLocal,
			manual: COPY.sourceManual,
			pool: COPY.sourcePool
		};
		/** A small monogram so the header reads as a product, not a heading. */
		function Mark() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				width: "22",
				height: "22",
				viewBox: "0 0 22 22",
				"aria-hidden": "true",
				style: { flex: "none" },
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("defs", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("linearGradient", {
						id: "dsm-loomy-mark",
						x1: "0",
						y1: "0",
						x2: "1",
						y2: "1",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("stop", {
							offset: "0%",
							stopColor: "#2e7c6e"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("stop", {
							offset: "100%",
							stopColor: "#56a08a"
						})]
					}) }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
						x: "0",
						y: "0",
						width: "22",
						height: "22",
						rx: "6",
						fill: "url(#dsm-loomy-mark)"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "8.5",
						r: "2.4",
						fill: "#fff",
						fillOpacity: "0.92"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "14",
						cy: "8.5",
						r: "2.4",
						fill: "#fff",
						fillOpacity: "0.92"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
						d: "M6.6 13.4c1.4 1.9 3 2.8 4.4 2.8s3-0.9 4.4-2.8",
						stroke: "#fff",
						strokeOpacity: "0.92",
						strokeWidth: "1.6",
						strokeLinecap: "round",
						fill: "none"
					})
				]
			});
		}
		/** Pin / trash glyphs: three word buttons do not fit the 564px settings column. */
		function PinIcon({ on }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "13",
				height: "13",
				viewBox: "0 0 16 16",
				"aria-hidden": "true",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.4",
				strokeLinecap: "round",
				children: on ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M6 2h4l-.6 3.4L11 7H5l1.6-1.6L6 2Z" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 7v6" })] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M6 2h4l-.6 3.4L11 7H5l1.6-1.6L6 2Z",
					strokeDasharray: "2 1.4"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M8 7v6",
					strokeDasharray: "2 1.4"
				})] })
			});
		}
		function TrashIcon() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "13",
				height: "13",
				viewBox: "0 0 16 16",
				"aria-hidden": "true",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.4",
				strokeLinecap: "round",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.6 8.2h4.8l.6-8.2" })
			});
		}
		function formatDate(value) {
			if (value === void 0 || !Number.isFinite(value) || value <= 0) return "—";
			return new Date(value).toLocaleString("zh-CN", { hour12: false });
		}
		function shortDate(value) {
			if (value === void 0 || !Number.isFinite(value) || value <= 0) return "—";
			return new Date(value).toLocaleDateString("zh-CN", {
				month: "2-digit",
				day: "2-digit"
			});
		}
		function dayLabel(iso) {
			const parts = iso.split("-");
			return parts.length === 3 ? `${parts[1]}/${parts[2]}` : iso;
		}
		function memberState(member) {
			if (member.active) return {
				text: COPY.poolInUse,
				tone: "dsm-loomy-chip-brand"
			};
			if (member.expired) return {
				text: COPY.poolExpired,
				tone: "dsm-loomy-chip-warn"
			};
			if (member.lastCheck === void 0) return {
				text: COPY.poolUntested,
				tone: ""
			};
			if (member.lastCheck.ok) return {
				text: COPY.poolReady,
				tone: "dsm-loomy-chip-ok"
			};
			return {
				text: COPY.poolBroken,
				tone: "dsm-loomy-chip-bad"
			};
		}
		function dotOf(member) {
			if (member.active) return "dsm-loomy-dot dsm-loomy-dot-brand";
			if (member.expired) return "dsm-loomy-dot dsm-loomy-dot-warn";
			if (member.lastCheck === void 0) return "dsm-loomy-dot";
			return member.lastCheck.ok ? "dsm-loomy-dot dsm-loomy-dot-ok" : "dsm-loomy-dot dsm-loomy-dot-bad";
		}
		async function readStatus() {
			const response = await fetch(STATUS_PATH, { credentials: "same-origin" });
			const payload = await response.json();
			if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
			return payload;
		}
		async function postJson(path, body) {
			const response = await fetch(path, {
				method: "POST",
				credentials: "same-origin",
				...body === void 0 ? {} : {
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body)
				}
			});
			const payload = await response.json();
			if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
			return payload;
		}
		function LoomyCardView({ status, error, busy = false, pending, onRefresh, onAction }) {
			const chart = (0, react.useMemo)(() => {
				const days = status?.usage?.usage.days ?? [];
				return {
					days,
					max: Math.max(1, ...days.map((day) => day.points))
				};
			}, [status]);
			if (status === void 0) return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsm-loomy-card",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
					className: "dsm-loomy-head",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsm-loomy-head-copy",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("h2", {
							className: "dsm-loomy-title",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Mark, {}), COPY.title]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dsm-loomy-subtitle",
							children: error === void 0 ? COPY.loading : `${COPY.error}：${error}`
						})]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsm-loomy-head-actions",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dsm-loomy-btn dsm-loomy-btn-sm",
							disabled: busy,
							onClick: onRefresh,
							children: busy ? COPY.refreshing : COPY.refresh
						})
					})]
				}), error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dsm-loomy-alert",
					children: error
				})]
			});
			const { credential, usage, pool, checkin } = status;
			const attempt = checkin.lastAttempt;
			const today = checkin.today;
			const images = status.images;
			const checkinState = today === void 0 ? {
				text: "—",
				tone: ""
			} : today.status === "claimed" ? {
				text: `${COPY.checkinClaimed} · ${today.amount.toLocaleString("zh-CN")} 积分`,
				tone: "dsm-loomy-chip-ok"
			} : today.status === "available" ? {
				text: COPY.checkinPending,
				tone: "dsm-loomy-chip-warn"
			} : {
				text: COPY.checkinInactive,
				tone: ""
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsm-loomy-card",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
						className: "dsm-loomy-head",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsm-loomy-head-copy",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("h2", {
								className: "dsm-loomy-title",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Mark, {}),
									COPY.title,
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: "dsm-loomy-version",
										children: ["v", status.version]
									})
								]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dsm-loomy-subtitle",
								children: COPY.subtitle
							})]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsm-loomy-head-actions",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dsm-loomy-btn dsm-loomy-btn-sm",
								disabled: busy,
								onClick: onRefresh,
								children: busy ? COPY.refreshing : COPY.refresh
							})
						})]
					}),
					error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsm-loomy-alert dsm-loomy-alert-bad",
						children: error
					}),
					status.usageError === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsm-loomy-alert",
						children: ["积分概览读取失败：", status.usageError]
					}),
					status.catalogError === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsm-loomy-alert",
						children: ["模型目录不是最新：", status.catalogError]
					}),
					pool.error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsm-loomy-alert",
						children: ["账号池无法读取：", pool.error]
					}),
					status.provider.registered ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsm-loomy-alert dsm-loomy-alert-bad",
						children: ["provider 未注册，DSH 模型选择器里不会出现 Loomy。", status.provider.error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsm-loomy-mono",
							children: status.provider.error
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dsm-loomy-panel",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-panel-head",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
									className: "dsm-loomy-panel-title",
									children: COPY.accountPanel
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: `dsm-loomy-chip ${credential.available ? "dsm-loomy-chip-ok" : "dsm-loomy-chip-warn"}`,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: `dsm-loomy-dot ${credential.available ? "dsm-loomy-dot-ok" : "dsm-loomy-dot-warn"}` }), credential.available ? COPY.sourceOk : COPY.sourceNone]
								})]
							}),
							credential.available ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsm-loomy-kv",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-kv-k",
										children: "当前账号"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-kv-v",
										children: credential.userId
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsm-loomy-kv",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-kv-k",
										children: "凭证来源"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-kv-v",
										children: SOURCE_TEXT[credential.source ?? ""] ?? credential.source
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsm-loomy-kv",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-kv-k",
										children: "会话到期"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-kv-v",
										children: formatDate(credential.expiresAt)
									})]
								})
							] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-alert",
								children: [credential.expired ? COPY.expired : COPY.noCredential, credential.reason === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsm-loomy-mono",
									children: credential.reason
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-kv",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsm-loomy-kv-k",
									children: "会话文件"
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsm-loomy-mono",
									children: status.paths.session
								})]
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dsm-loomy-panel",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-panel-head",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("h3", {
									className: "dsm-loomy-panel-title",
									children: [
										COPY.pool,
										" · ",
										pool.members.length
									]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dsm-loomy-btn dsm-loomy-btn-sm",
									disabled: pending !== void 0,
									onClick: () => onAction("record", POOL_RECORD_PATH),
									children: pending === "record" ? COPY.poolRecording : COPY.poolRecord
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dsm-loomy-panel-note",
								children: COPY.poolHint
							}),
							pool.members.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsm-loomy-empty",
								children: COPY.poolEmpty
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-table",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsm-loomy-row dsm-loomy-row-head",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "成员" }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "余额" }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: { textAlign: "right" },
											children: "到期"
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											style: { justifySelf: "end" },
											children: "操作"
										})
									]
								}), pool.members.map((member) => {
									const state = memberState(member);
									const key = member.userId;
									return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: `dsm-loomy-row${member.active ? " dsm-loomy-row-on" : ""}`,
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsm-loomy-who",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: dotOf(member) }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: "dsm-loomy-who-copy",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
														className: "dsm-loomy-who-top",
														children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsm-loomy-who-name",
															children: member.label ?? `账号 ····${member.userId.slice(-4)}`
														}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: `dsm-loomy-chip ${state.tone} dsm-loomy-who-chip`,
															children: state.text
														})]
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsm-loomy-who-id",
														children: member.userId
													})]
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: `dsm-loomy-cell dsm-loomy-cell-num${member.lastCheck?.ok === true ? "" : " dsm-loomy-cell-num-off"}`,
												children: member.lastCheck?.ok === true && member.lastCheck.balance !== void 0 ? member.lastCheck.balance.toLocaleString("zh-CN") : "—"
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsm-loomy-cell dsm-loomy-cell-hide-sm dsm-loomy-cell-end",
												children: shortDate(member.expiresAt)
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsm-loomy-row-actions",
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
														type: "button",
														className: "dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-quiet",
														disabled: pending !== void 0,
														onClick: () => onAction(`test:${key}`, POOL_TEST_PATH, { userId: member.userId }),
														children: pending === `test:${key}` ? COPY.poolTesting : COPY.poolTest
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
														type: "button",
														className: `dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-quiet dsm-loomy-icon-btn${member.active ? " dsm-loomy-icon-on" : ""}`,
														title: member.active ? COPY.poolRelease : COPY.poolUse,
														"aria-label": member.active ? COPY.poolRelease : COPY.poolUse,
														"aria-pressed": member.active,
														disabled: pending !== void 0,
														onClick: () => onAction(`activate:${key}`, POOL_ACTIVATE_PATH, { userId: member.active ? "" : member.userId }),
														children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PinIcon, { on: member.active })
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
														type: "button",
														className: "dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-quiet dsm-loomy-btn-danger dsm-loomy-icon-btn",
														title: COPY.poolRemove,
														"aria-label": COPY.poolRemove,
														disabled: pending !== void 0,
														onClick: () => onAction(`remove:${key}`, POOL_REMOVE_PATH, { userId: member.userId }),
														children: pending === `remove:${key}` ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsm-loomy-icon-busy",
															children: "…"
														}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TrashIcon, {})
													})
												]
											})
										]
									}, member.userId);
								})]
							}),
							pool.activeAccountId === "" ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-kv",
								style: { marginTop: 10 },
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsm-loomy-kv-k",
									children: COPY.poolPinned
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: "dsm-loomy-kv-v",
									children: [pool.activeAccountId, /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-quiet",
										style: { marginLeft: 8 },
										disabled: pending !== void 0,
										onClick: () => onAction("release", POOL_ACTIVATE_PATH, { userId: "" }),
										children: COPY.poolRelease
									})]
								})]
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dsm-loomy-panel",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-panel-head",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
									className: "dsm-loomy-panel-title",
									children: COPY.checkinSection
								}), today?.status === "claimed" || today?.status === "inactive" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: `dsm-loomy-chip ${checkinState.tone}`,
									children: checkinState.text
								}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dsm-loomy-btn dsm-loomy-btn-sm dsm-loomy-btn-primary",
									disabled: pending !== void 0,
									onClick: () => onAction("checkin", CHECKIN_PATH),
									children: pending === "checkin" ? COPY.checkinRunning : COPY.checkinNow
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: `dsm-loomy-toggle dsm-loomy-toggle-btn${checkin.auto ? " dsm-loomy-toggle-on" : ""}`,
								role: "switch",
								"aria-checked": checkin.auto,
								disabled: pending !== void 0 || checkin.autoLocked === true,
								title: checkin.autoLocked === true ? COPY.checkinLocked : COPY.checkinAuto,
								onClick: () => onAction("prefs", PREFS_PATH, { autoCheckIn: !checkin.auto }),
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: "dsm-loomy-toggle-track" }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: "dsm-loomy-toggle-copy",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-toggle-label",
										children: COPY.checkinAuto
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-toggle-hint",
										children: checkin.autoLocked === true ? COPY.checkinLocked : checkin.auto ? COPY.checkinAutoOn : COPY.checkinAutoOff
									})]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-kv",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsm-loomy-kv-k",
									children: "最近尝试"
								}), attempt === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsm-loomy-kv-v dsm-loomy-dim",
									children: "还没有自动领取过"
								}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: "dsm-loomy-kv-v",
									children: [formatDate(attempt.at), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsm-loomy-mono",
										children: attempt.outcome === "claimed" ? `已领取 ${attempt.amount ?? 0} 积分` : attempt.outcome === "already" ? "今天已经领取过" : attempt.message ?? attempt.outcome
									})]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dsm-loomy-panel-note",
								style: {
									marginTop: 8,
									marginBottom: 0
								},
								children: COPY.checkinHint
							})
						]
					}),
					usage === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dsm-loomy-panel",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-panel-head",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
									className: "dsm-loomy-panel-title",
									children: COPY.points
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: "dsm-loomy-chip",
									children: [
										COPY.usage,
										" · ",
										usage.usage.total.toLocaleString("zh-CN")
									]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-metrics",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsm-loomy-metric",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsm-loomy-metric-label",
											children: COPY.total
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsm-loomy-metric-value",
											children: usage.balance.total.toLocaleString("zh-CN")
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsm-loomy-metric",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsm-loomy-metric-label",
											children: COPY.permanent
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsm-loomy-metric-value dsm-loomy-metric-value-sm",
											children: usage.balance.permanent.toLocaleString("zh-CN")
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsm-loomy-metric",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsm-loomy-metric-label",
											children: COPY.daily
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsm-loomy-metric-value dsm-loomy-metric-value-sm",
											children: usage.balance.daily.toLocaleString("zh-CN")
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsm-loomy-metric",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsm-loomy-metric-label",
												children: COPY.checkinToday
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsm-loomy-metric-value dsm-loomy-metric-value-sm",
												children: usage.usage.current.toLocaleString("zh-CN")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsm-loomy-metric-sub",
												children: [
													COPY.yesterday,
													" ",
													usage.usage.yesterday
												]
											})
										]
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsm-loomy-chart",
								children: chart.days.map((day) => {
									const height = day.points <= 0 ? 0 : Math.max(4, Math.round(day.points / chart.max * 56));
									const isToday = day.date === usage.usage.today;
									return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsm-loomy-bar",
										title: `${day.date} · ${day.points} 积分`,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsm-loomy-bar-track",
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: `dsm-loomy-bar-fill${isToday ? " dsm-loomy-bar-fill-today" : ""}`,
												style: { height: `${height}px` }
											})
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsm-loomy-bar-label",
											children: dayLabel(day.date)
										})]
									}, day.date);
								})
							})
						]
					}),
					images === void 0 || images.models.length === 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dsm-loomy-panel",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-panel-head",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("h3", {
									className: "dsm-loomy-panel-title",
									children: ["生图 · ", images.models.length]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: `dsm-loomy-chip ${images.enabled ? "dsm-loomy-chip-ok" : ""}`,
									children: images.enabled ? COPY.imageOn : COPY.imageOff
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsm-loomy-list",
								children: images.models.map((model) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsm-loomy-list-row",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-list-name",
										children: model.name
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-list-meta",
										children: model.pointsPerImage === void 0 ? COPY.priceUnknown : `约 ${model.pointsPerImage} 积分/张`
									})]
								}, model.id))
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dsm-loomy-panel-note",
								style: {
									marginTop: 10,
									marginBottom: 0
								},
								children: images.enabled ? COPY.imageHintOn : COPY.imageHintOff
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dsm-loomy-panel",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsm-loomy-panel-head",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("h3", {
								className: "dsm-loomy-panel-title",
								children: [
									COPY.models,
									" · ",
									status.models.length
								]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsm-loomy-chip",
								children: status.catalogSource === "gateway" ? COPY.catalogGateway : status.catalogSource === "cache" ? COPY.catalogCache : COPY.catalogFallback
							})]
						}), status.models.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsm-loomy-empty",
							children: COPY.noModels
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsm-loomy-list",
							children: status.models.map((model) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsm-loomy-list-row",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: "dsm-loomy-list-name",
									children: [model.name, model.inputTypes.includes("image") ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsm-loomy-list-meta",
										children: " · 识图"
									}) : null]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: "dsm-loomy-list-meta",
									children: [
										Math.round(model.contextWindow / 1e3),
										"k",
										model.multiplier === void 0 ? "" : ` · x${Number(model.multiplier.toFixed(2))}`
									]
								})]
							}, model.id))
						})]
					})
				]
			});
		}
		function LoomyCard() {
			const [status, setStatus] = (0, react.useState)();
			const [error, setError] = (0, react.useState)();
			const [busy, setBusy] = (0, react.useState)(false);
			const [pending, setPending] = (0, react.useState)();
			(0, react.useEffect)(() => {
				ensureLoomyStyles();
			}, []);
			const load = (0, react.useCallback)(async (refresh) => {
				setBusy(true);
				setError(void 0);
				try {
					setStatus(refresh ? await postJson(REFRESH_PATH) : await readStatus());
				} catch (cause) {
					setError(cause instanceof Error ? cause.message : String(cause));
				} finally {
					setBusy(false);
				}
			}, []);
			(0, react.useEffect)(() => {
				load(false);
			}, [load]);
			const act = (0, react.useCallback)(async (key, path, body) => {
				setPending(key);
				setError(void 0);
				try {
					setStatus(await postJson(path, body));
				} catch (cause) {
					setError(cause instanceof Error ? cause.message : String(cause));
				} finally {
					setPending(void 0);
				}
			}, []);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LoomyCardView, {
				status,
				error,
				busy,
				pending,
				onRefresh: () => void load(true),
				onAction: (key, path, body) => void act(key, path, body)
			});
		}
		// src/client/index.tsx
		const name = "dsh-connect-loomy-client";
		const inject = ["slots"];
		/** The page's id — the same string the nav row and `openSection(id)` address. */
		const LOOMY_SETTINGS_ID = "dsh-connect-loomy";
		/**
		* Register one slot entry, tolerating a host that does not declare the slot.
		*
		* `slots.inject()` is itself the capability probe: it runs the callback now when
		* the slot exists and subscribes otherwise, and does nothing at all on a host
		* that never declares it. No `typeof` guard is needed — a guard is how a page
		* silently never registers.
		*/
		function registerSlotEntry(ctx, slot, run) {
			try {
				ctx.slots.inject(slot, () => run());
			} catch (error) {
				console.error(`[dsh-connect-loomy] ${slot} 注册失败（其它功能不受影响）：`, error);
			}
		}
		function apply(ctx) {
			registerSlotEntry(ctx, "settings.section", () => {
				const registry = ctx.slots;
				const disposers = [];
				try {
					disposers.push(registry.register({
						name: "settings.section",
						id: LOOMY_SETTINGS_ID,
						order: 31,
						label: () => COPY.title
					}, LoomyCard));
				} catch (error) {
					for (const dispose of disposers) try {
						dispose();
					} catch {}
					throw error;
				}
				return () => {
					for (const dispose of disposers) try {
						dispose();
					} catch {}
				};
			});
		}
		exports.LOOMY_SETTINGS_ID = LOOMY_SETTINGS_ID;
		exports.apply = apply;
		exports.inject = inject;
		exports.name = name;
		return module.exports;
	}
});
