import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SETTINGS_KEY = "usageBalances";
const TIMEOUT_MS = 8000;

function normalizeBase(value: string): URL | null {
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    url.hash = "";
    url.search = "";
    url.pathname = url.pathname.replace(/\/+$/, "");
    return url;
  } catch {
    return null;
  }
}

function endpoint(base: URL, path: string): string {
  const root = base.pathname.replace(/\/v1$/i, "");
  return `${base.origin}${root}${path}`;
}

async function json(url: string, headers: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(url, { headers, signal, redirect: "error" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > 128 * 1024) throw new Error("响应过大");
  return JSON.parse(text);
}

function amount(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function query(provider: any, auth: any, config: any) {
  const base = normalizeBase(provider?.baseUrl || provider?.baseURL || "");
  if (!base) throw new Error("提供商没有有效的请求地址");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const type = config?.type || (/sub2api/i.test(`${provider.id} ${provider.name}`) ? "sub2api" : /new[-_ ]?api/i.test(`${provider.id} ${provider.name}`) ? "new-api" : "");
    if (type === "new-api") {
      if (!config?.accessToken || !config?.userId) throw new Error("需在 settings.json 配置 accessToken 和 userId");
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${config.accessToken}`, "New-Api-User": String(config.userId) };
      const [user, status] = await Promise.all([
        json(endpoint(base, "/api/user/self"), headers, controller.signal),
        json(endpoint(base, "/api/status"), {}, controller.signal).catch(() => ({})),
      ]);
      if (!user?.success || !user?.data) throw new Error(user?.message || "New API 返回异常");
      const quota = amount(user.data.quota);
      if (quota === null) throw new Error("响应中没有余额字段");
      const unitCount = amount(status.quota_per_unit) || 500000;
      const display = status.quota_display_type;
      const unit = display === "CNY" ? "CNY" : display === "TOKENS" ? "tokens" : display === "CUSTOM" ? (status.custom_currency_symbol || "CUSTOM") : "USD";
      const rate = display === "CNY" ? (amount(status.usd_exchange_rate) || amount(status.price) || 1) : display === "CUSTOM" ? (amount(status.custom_currency_exchange_rate) || 1) : 1;
      return { remaining: display === "TOKENS" ? quota : quota / unitCount * rate, unit, used: amount(user.data.used_quota) === null ? null : amount(user.data.used_quota)! / unitCount * rate };
    }
    if (type === "sub2api") {
      const apiKey = config?.apiKey || auth?.apiKey;
      if (!apiKey) throw new Error("没有可用的 API Key");
      const data = await json(endpoint(base, "/v1/usage"), { Authorization: `Bearer ${apiKey}`, "User-Agent": "pi-usage/1.0" }, controller.signal);
      if (data?.isValid === false || data?.is_active === false) throw new Error(`查询失败${data.status ? `（${data.status}）` : ""}`);
      const remaining = amount(data.remaining ?? data.quota?.remaining ?? data.balance);
      if (remaining === null || remaining < 0) throw new Error("接口未返回可显示的余额");
      return { remaining, unit: data.unit || data.quota?.unit || "USD", used: amount(data.quota?.used), total: amount(data.quota?.limit), plan: data.planName || data.mode || "" };
    }
    throw new Error("类型未识别；请在 settings.json 指定 type: new-api 或 sub2api");
  } finally {
    clearTimeout(timer);
  }
}

function money(value: number, unit: string) {
  if (unit === "tokens") return `${value.toLocaleString()} tokens`;
  return `${value.toFixed(2)} ${unit}`;
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("usage", {
    description: "查询 New API / Sub2API 提供商余额",
    handler: async (_args, ctx) => {
      const model = ctx.model;
      if (!model) {
        ctx.ui.notify("当前没有选中的模型。", "warning");
        return;
      }
      const id = model.provider;
      const provider = ctx.modelRegistry.getProvider(id);
      const settings = pi.getSettings() as any;
      const configs = settings[SETTINGS_KEY] || {};
      const config = configs[id] || {};
      if (!config.type && !/sub2api|new[-_ ]?api/i.test(`${id} ${provider?.name || ""}`)) {
        ctx.ui.notify(`当前提供商 ${id} 未识别为 New API / Sub2API；请在 settings.json 中指定 usageBalances.${id}.type。`, "warning");
        return;
      }
      const candidates = [[id, provider] as const];
      const load = async () => Promise.all(candidates.map(async ([providerId, providerInfo]) => {
        try {
          const auth = await ctx.modelRegistry.getProviderAuth(providerId);
          const balance = await query({ ...providerInfo, id: providerId }, auth, configs[providerId]);
          return { id: providerId, name: providerInfo?.name || providerId, balance };
        } catch (error) {
          return { id: providerId, name: providerInfo?.name || providerId, error: error instanceof Error ? error.message : String(error) };
        }
      }));
      let rows = await load();
      const format = (theme: any, width: number) => {
        const lines = [theme.fg("accent", "提供商余额"), ""];
        for (const row of rows) {
          lines.push(theme.fg("text", `${row.name} (${row.id})`));
          if (row.balance) {
            const b = row.balance;
            lines.push(`  余额：${money(b.remaining, b.unit)}${b.used === null || b.used === undefined ? "" : `  ·  已用 ${money(b.used, b.unit)}`}${b.plan ? `  ·  ${b.plan}` : ""}`);
            if (b.total !== null && b.total !== undefined) lines.push(`  配额：${money(b.total, b.unit)}`);
          } else lines.push(theme.fg("error", `  查询失败：${row.error}`));
          lines.push("");
        }
        lines.push(theme.fg("dim", "R 刷新 · Esc 关闭"));
        return lines.map((line: string) => line.length > width ? line.slice(0, width) : line);
      };
      if (ctx.mode !== "tui") {
        const text = rows.map((r) => r.balance ? `${r.name}: ${money(r.balance.remaining, r.balance.unit)}` : `${r.name}: ${r.error}`).join("\n");
        if (ctx.hasUI) ctx.ui.notify(text, "info"); else console.log(text);
        return;
      }
      await ctx.ui.custom((_tui, theme, keybindings, done) => ({
        render(width: number) { return format(theme, width); },
        handleInput(data: string) {
          if (keybindings.matches(data, "tui.select.cancel")) done();
          else if (data.toLowerCase() === "r") {
            void load().then((result) => { rows = result; _tui.requestRender(); });
          }
        },
        invalidate() {},
      }));
    },
  });
}
