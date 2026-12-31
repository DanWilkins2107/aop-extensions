# tailscale

An AOP extension that opens AOP's full web app on your phone, or any device on your tailnet, while `aop serve` runs on this machine.

**Anyone you let in has full control of AOP, including starting agents on this machine.**

## What it adds
- **A "Phone access" link** in the top bar, to a page at `/ext/tailscale`: whether Tailscale is ready, whether AOP is being served, the address to open, who's let in, and **Turn on** and **Turn off**.
- **A proxy** inside `aop serve`, on `127.0.0.1:4320`. `tailscale serve` publishes it over HTTPS, to your tailnet only. It lets in only the logins you list, then forwards to AOP, live updates included.
- **Routes** under `/api/ext/tailscale`: GET `/state`, POST `/on` and POST `/off`. Each answers with the state.

It's off until you turn it on, then comes back whenever AOP restarts.

## Set up
1. Install Tailscale on this machine and your phone, and sign in on both. Turn on MagicDNS and HTTPS certificates on the [DNS page](https://login.tailscale.com/admin/dns) of its admin console. A certificate puts the machine's name in a public log.
2. Clone `aop-extensions` and list this folder in `config.yaml`. The folder's name, `tailscale`, is the extension's name:

   ```yaml
   extensions:
     - ~/aop-extensions/tailscale
   ```

3. List who's let in, by Tailscale login, in `~/.aop/tailscale.yaml` (or in your `AOP_HOME`). Without any, nobody is:

   ```yaml
   allow:
     - you@example.com
   port: 4320  # the proxy's, if you need another
   ```

4. Restart `aop serve`, which type-checks and builds it. Then open **Phone access** and turn it on.

Edits to `allow` apply from the next request, though a page already open keeps its live updates until it reconnects. Edits to `port` apply within a minute.

## Security
- **Block the proxy's port in your agents' sandbox**, `127.0.0.1:4320`, just as you block 4317. The proxy trusts the login header that Tailscale adds, and any program on this machine can call the port and fake it.
- It never uses Tailscale Funnel, which is public. If you turn Funnel on for the same address yourself, the proxy refuses everyone who comes through it.
- It never serves AOP's MCP port, 4319.
- Devices with a Tailscale tag have no login, so they can't be let in.
- Only `tailscale.yaml` says who's let in. The page can't change it.

## Other `tailscale serve` entries
Yours are left alone. AOP goes on HTTPS port 443, or 8443 or 10443 if that's in use, so check the page for the address. Turning it off removes only the entry this extension added.

Turn it off before you remove the extension or rename the machine. Tailscale keeps the entry while AOP is stopped, when the address just shows an error, unless another program takes the proxy's port.

What it added is kept in `AOP_HOME/ext-data/tailscale/state.json`.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
