window.__ModuleLoader__.load({
	id: "dsh-linux-hud",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		const React = require("react");
		const h = React.createElement;
		const useState = React.useState;
		const useEffect = React.useEffect;

		/** Host route that answers with one host snapshot. */
		const ENDPOINT = "/plugins/linux-hud/stats";
		/** Poll cadence: CPU% and net rate need two samples, so 3s is the floor. */
		const POLL_MS = 3000;
		/** Browser-local open/closed state. */
		const OPEN_KEY = "dsh.linux-hud.dock.open.v1";
		/** Marks our own root for the stylesheet and for tests. */
		const ROOT_ATTR = "data-dsh-linux-hud";

		const zh = {
			title: "Linux 状态",
			cpu: "CPU",
			perCore: "每核",
			mem: "内存",
			disk: "磁盘",
			backup: "备份盘",
			media: "移动盘",
			unmounted: "未挂载",
			absent: "未接",
			temp: "温度",
			load: "负载",
			net: "网络",
			uptime: "运行",
			top: "进程",
			offline: "取不到数据",
			collapse: "收起",
			expand: "展开"
		};

		function bytes(n) {
			if (!Number.isFinite(n) || n <= 0) return "0";
			const units = ["B", "K", "M", "G", "T"];
			let value = n;
			let unit = 0;
			while (value >= 1024 && unit < units.length - 1) {
				value /= 1024;
				unit += 1;
			}
			return (value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)) + units[unit];
		}

		function rate(n) {
			return Number.isFinite(n) ? bytes(n) + "/s" : "—";
		}

		function duration(seconds) {
			const total = Math.max(0, Math.floor(seconds || 0));
			const day = Math.floor(total / 86400);
			const hour = Math.floor((total % 86400) / 3600);
			const minute = Math.floor((total % 3600) / 60);
			if (day > 0) return day + "天" + hour + "时";
			if (hour > 0) return hour + "时" + minute + "分";
			return minute + "分";
		}

		function tone(percent) {
			if (!Number.isFinite(percent)) return "muted";
			if (percent >= 90) return "bad";
			if (percent >= 75) return "warn";
			return "good";
		}

		function toneColor(name) {
			if (name === "bad") return "var(--dsw-alias-state-error-primary, #c4523f)";
			if (name === "warn") return "var(--dsw-alias-state-warning-primary, #b8802a)";
			if (name === "good") return "var(--dsw-alias-state-success-primary, #2f7f5d)";
			return "var(--dsw-alias-label-secondary, #61666b)";
		}

		function installStyle() {
			if (document.getElementById("dsh-linux-hud-style")) return;
			const style = document.createElement("style");
			style.id = "dsh-linux-hud-style";
			// The footer action slot lays its entries in a row and a host entry
			// cannot change that from the inside: flip the parent that directly
			// holds our card, then sort the card above the token meter.
			style.textContent = [
				"div:has(> div > [" + ROOT_ATTR + "]){flex-direction:column}",
				"div:has(> [data-slot=\"sidebar.footer.action\"]){flex-direction:column}",
				"[" + ROOT_ATTR + "]{width:100%;flex:none}",
				"[" + ROOT_ATTR + "] button{font:inherit;line-height:1}"
			].join("");
			document.head.appendChild(style);
		}

		function Bar(props) {
			const width = Math.max(2, Math.min(100, Number.isFinite(props.percent) ? props.percent : 0));
			return h(
				"div",
				{
					style: {
						height: 2,
						marginTop: 3,
						borderRadius: 2,
						background: "color-mix(in srgb, currentColor 12%, transparent)",
						overflow: "hidden"
					}
				},
				h("div", {
					style: {
						width: width + "%",
						height: "100%",
						borderRadius: 2,
						background: props.color,
						transition: "width .4s cubic-bezier(.4,0,.2,1)"
					}
				})
			);
		}

		function Line(props) {
			return h(
				"div",
				{ style: { marginTop: 5 }, title: props.title },
				h(
					"div",
					{ style: { display: "flex", justifyContent: "space-between", gap: 8, lineHeight: "15px" } },
					h(
						"span",
						{
							style: {
								color: "var(--dsw-alias-label-secondary, #61666b)",
								flex: "none",
								maxWidth: 56,
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap"
							}
						},
						props.label
					),
					h(
						"span",
						{
							style: {
								color: props.color ?? "var(--dsw-alias-label-primary, #0f1115)",
								fontVariantNumeric: "tabular-nums",
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap"
							}
						},
						props.value
					)
				),
				props.percent === undefined ? null : h(Bar, { percent: props.percent, color: toneColor(tone(props.percent)) })
			);
		}

		/** Compact per-core sparkline: one thin column per logical CPU. */
		function CoreBars(props) {
			if (!Array.isArray(props.values) || props.values.length === 0) return null;
			return h(
				"div",
				{ style: { display: "flex", alignItems: "flex-end", gap: 8, marginTop: 4 } },
				h(
					"span",
					{
						style: {
							color: "var(--dsw-alias-label-secondary, #61666b)",
							flex: "none",
							maxWidth: 56
						}
					},
					zh.perCore
				),
				h(
					"div",
					{ style: { flex: 1, display: "flex", gap: 3, alignItems: "flex-end", height: 12 } },
					props.values.map((value, index) =>
					h("div", {
						key: index,
						title: "core " + index + " · " + (value == null ? "—" : value + "%"),
						style: {
							flex: 1,
							height: Math.max(2, Math.round(((value || 0) / 100) * 12)) + "px",
							borderRadius: 1,
							background: toneColor(tone(value)),
							opacity: value == null ? 0.35 : 1,
							transition: "height .4s cubic-bezier(.4,0,.2,1)"
						}
					})
				)
				)
			);
		}

		function readOpen() {
			try {
				const raw = localStorage.getItem(OPEN_KEY);
				return raw === null ? true : raw === "1";
			} catch {
				return true;
			}
		}

		function Dock(props) {
			const wide = props?.wide !== false;
			const [open, setOpen] = useState(readOpen);
			const [data, setData] = useState(null);
			const [error, setError] = useState(null);

			useEffect(() => {
				if (!wide) return undefined;
				let alive = true;
				let timer = null;
				const tick = async () => {
					try {
						const response = await fetch(ENDPOINT, { cache: "no-store", credentials: "same-origin" });
						if (!response.ok) throw new Error("HTTP " + response.status);
						const snapshot = await response.json();
						if (!alive) return;
						setData(snapshot);
						setError(null);
					} catch (failure) {
						if (alive) setError(failure instanceof Error ? failure.message : String(failure));
					}
					if (alive) timer = setTimeout(tick, POLL_MS);
				};
				tick();
				return () => {
					alive = false;
					if (timer) clearTimeout(timer);
				};
			}, [wide]);

			if (!wide) return null;

			const toggle = () => {
				setOpen((current) => {
					const next = !current;
					try {
						localStorage.setItem(OPEN_KEY, next ? "1" : "0");
					} catch {}
					return next;
				});
			};

			const services = data?.services ?? {};
			const unhealthy = Boolean(error) || data?.backup?.mounted === false;
			const dot = h("span", {
				style: {
					width: 6,
					height: 6,
					borderRadius: 4,
					flex: "none",
					background: unhealthy ? toneColor("bad") : toneColor("good")
				}
			});
			const chevron = h(
				"button",
				{
					type: "button",
					onClick: toggle,
					title: open ? zh.collapse : zh.expand,
					style: {
						border: "none",
						background: "transparent",
						color: "var(--dsw-alias-label-secondary, #61666b)",
						cursor: "pointer",
						padding: "0 2px",
						flex: "none"
					}
				},
				open ? "▾" : "▸"
			);

			const card = {
				[ROOT_ATTR]: "",
				style: {
					boxSizing: "border-box",
					width: "100%",
					margin: "0 0 4px",
					padding: "7px 9px 8px",
					borderRadius: 10,
					border: "1px solid var(--dsw-alias-border-l3, rgba(0,0,0,.08))",
					color: "var(--dsw-alias-label-primary, #0f1115)",
					fontSize: 11,
					lineHeight: 1.45,
					fontVariantNumeric: "tabular-nums"
				}
			};

			if (!open) {
				const summary = data
					? "CPU " + (data.cpu == null ? "—" : data.cpu + "%") + " · " + (data.temp?.pkg == null ? "—" : data.temp.pkg + "°C") + " · 内存 " + bytes(data.mem.used)
					: error
						? zh.offline
						: "…";
				return h(
					"div",
					card,
					h(
						"div",
						{ style: { display: "flex", alignItems: "center", gap: 6, lineHeight: "16px" } },
						dot,
						h(
							"span",
							{
								style: {
									flex: 1,
									minWidth: 0,
									color: "var(--dsw-alias-label-secondary, #61666b)",
									overflow: "hidden",
									textOverflow: "ellipsis",
									whiteSpace: "nowrap"
								}
							},
							zh.title + " · " + summary
						),
						chevron
					)
				);
			}

			const rows = [];
			rows.push(
				h(Line, {
					key: "cpu",
					label: zh.cpu,
					value: data?.cpu == null ? "—" : data.cpu + "% · " + (data.cores ?? "?") + " 核",
					percent: data?.cpu == null ? undefined : data.cpu
				})
			);
			if (Array.isArray(data?.perCore) && data.perCore.length > 0) {
				rows.push(h(CoreBars, { key: "cores", values: data.perCore }));
			}
			rows.push(
				h(Line, {
					key: "mem",
					label: zh.mem,
					value: data ? bytes(data.mem.used) + " / " + bytes(data.mem.total) : "—",
					percent: data?.mem?.percent ?? undefined
				})
			);
			if (data?.disk) {
				rows.push(
					h(Line, {
						key: "disk",
						label: zh.disk,
						value: bytes(data.disk.used) + " / " + bytes(data.disk.total),
						percent: data.disk.percent
					})
				);
			}
			if (data?.backup) {
				const backup = data.backup;
				rows.push(
					h(Line, {
						key: "backup",
						label: zh.backup,
						value: backup.mounted
							? bytes(backup.used) + " / " + bytes(backup.total)
							: backup.present
								? zh.unmounted
								: zh.absent,
						percent: backup.mounted && Number.isFinite(backup.percent) ? backup.percent : undefined,
						color: backup.mounted ? undefined : toneColor("bad")
					})
				);
			}
			if (data?.media) {
				const media = data.media;
				rows.push(
					h(Line, {
						key: "media",
						label: zh.media,
						value: media.mounted
							? bytes(media.used) + " / " + bytes(media.total)
							: media.present
								? zh.unmounted
								: zh.absent,
						percent: media.mounted && Number.isFinite(media.percent) ? media.percent : undefined,
						color: media.mounted ? undefined : toneColor("bad")
					})
				);
			}
			const rpm = Array.isArray(data?.fan) && data.fan.length > 0 ? data.fan[0].rpm : null;
			const tempValue =
				data?.temp == null
					? "—"
					: (data.temp.pkg == null ? "—" : data.temp.pkg + "°C") +
						(data.temp.core == null ? "" : " / " + data.temp.core + "°C") +
						(rpm == null ? "" : " · " + rpm + "rpm");
			rows.push(h(Line, { key: "temp", label: zh.temp, value: tempValue }));
			rows.push(
				h(Line, {
					key: "load",
					label: zh.load,
					value: data?.load ? data.load.map((n) => n.toFixed(2)).join(" ") : "—"
				})
			);
			rows.push(
				h(Line, {
					key: "net",
					label: zh.net,
					value: data?.net ? "↓" + rate(data.net.rx) + " ↑" + rate(data.net.tx) : "—"
				})
			);
			if (Array.isArray(data?.top) && data.top.length > 0) {
				rows.push(
					h(Line, {
						key: "top",
						label: zh.top,
						value: data.top.map((row) => row.name + " " + row.cpu + "%").join(" · "),
						title: data.top.map((row) => row.name + " (pid " + row.pid + ") " + row.cpu + "%").join("\n")
					})
				);
			}

			const serviceDot = (on) =>
				h("span", {
					style: {
						display: "inline-block",
						width: 5,
						height: 5,
						borderRadius: 3,
						marginRight: 3,
						background: on ? toneColor("good") : toneColor("bad")
					}
				});

			const foot = h(
				"div",
				{
					style: {
						display: "flex",
						justifyContent: "space-between",
						alignItems: "center",
						gap: 6,
						marginTop: 6,
						paddingTop: 5,
						borderTop: "1px solid var(--dsw-alias-border-l3, rgba(0,0,0,.08))",
						color: "var(--dsw-alias-label-secondary, #61666b)",
						fontSize: 10
					}
				},
				h("span", null, zh.uptime + " " + (data ? duration(data.uptime) : "—")),
				h(
					"span",
					{ style: { display: "flex", alignItems: "center", flex: "none" } },
					serviceDot(services.web),
					h("span", { style: { marginRight: 5 } }, "web"),
					serviceDot(services.phone),
					h("span", null, "phone")
				)
			);

			return h(
				"div",
				card,
				h(
					"div",
					{ style: { display: "flex", alignItems: "center", gap: 6, lineHeight: "16px" } },
					dot,
					h(
						"span",
						{
							style: {
								flex: 1,
								minWidth: 0,
								fontWeight: 500,
								color: "var(--dsw-alias-label-primary, #0f1115)",
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap"
							}
						},
						zh.title
					),
					chevron
				),
				error
					? h("div", { style: { marginTop: 6, color: toneColor("bad") } }, zh.offline + " · " + error)
					: rows,
				foot
			);
		}

		const inject = ["slots"];

		function apply(ctx) {
			try {
				installStyle();
				ctx.slots.inject("sidebar.footer.action", () =>
					ctx.slots.register(
						{
							name: "sidebar.footer.action",
							id: "linux-hud",
							order: 10,
							inject: () => ({})
						},
						Dock
					)
				);
			} catch (failure) {
				try {
					console.error("[linux-hud]", failure);
				} catch {}
			}
		}

		exports.apply = apply;
		exports.inject = inject;
		exports.name = "linux-hud";
		return module.exports;
	}
});
