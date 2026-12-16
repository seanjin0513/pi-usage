# Pi Usage

Pi extension that shows the balance for the **currently selected model's provider** with `/usage`. It supports New API (`/api/user/self`) and Sub2API (`/v1/usage`), and uses the provider's configured `baseUrl` and API key by default. Press `r` in the panel to refresh; `Esc` closes it.

## Install

Install directly from GitHub:

```bash
pi install https://github.com/seanjin0513/pi-usage
```

Restart Pi or run `/reload`, then use `/usage`.

For manual installation, copy `index.ts` to `~/.pi/agent/extensions/usage/index.ts` and restart Pi.

Providers whose ID or name contains `new-api` / `sub2api` are detected automatically. Otherwise choose the type in `~/.pi/agent/settings.json` under `usageBalances`, keyed by the Pi provider ID:

```json
{
  "usageBalances": {
    "my-relay": { "type": "sub2api" },
    "another-relay": {
      "type": "new-api",
      "accessToken": "your New API access token",
      "userId": 123
    }
  }
}
```

The balance request uses the provider's configured model endpoint. A URL ending in `/v1` is normalized before adding the balance endpoint. Sub2API uses Pi's resolved provider API key unless an optional `apiKey` is set for that provider in `usageBalances`. New API requires its console access token and user ID; these are used only for the read-only account balance query and are not used for model requests.

New API balances use the site's `/api/status` currency and quota-unit settings when available (otherwise quota is treated as USD at 500,000 units per dollar). Sub2API displays the remaining value and unit returned from `/v1/usage`.
