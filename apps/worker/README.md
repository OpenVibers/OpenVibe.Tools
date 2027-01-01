# Run Tools on your own machine

The worker is one outbound process reusing the host's image, PDF and audio job handlers, validation, cancellation and time limits. It advertises installed operations, free slots and load. The Tools gateway uses a signed WebSocket because Link's current machine channel does not yet carry this Tools file-job protocol. No port forwarding, public home address, person token or caller-chosen URL reaches the worker.

URL-fetching jobs (including YouTube, maps and network tools) and SVG inputs stay on the host. ffmpeg and ffprobe accept local file/pipe protocols only. Inputs arrive as bytes and results return over the same channel.

Files over 16 MiB go in 1 MiB pieces, both ways, up to each tool's own upload limit (images 50 MB, PDFs and audio 100 MB). Every piece has a sha256, and so does the whole file. A piece that arrives broken or not at all is asked for again, only that piece. Neither side holds a whole file in memory. A cancel stops the pieces on both sides and the node keeps nothing, also when it arrives while the node is hashing a result or while the gateway is getting ready to take it. If the node goes away, the host finishes the job. The gateway measures the line to each worker from real transfers (bytes a second, both ways) and how long each kind of job takes per MiB on a node; the host's time per MiB and its queue come from the job records. A big file goes to a node only when moving it there and back plus the work is expected to take less time than the host's queue plus its own work. The choice is made on the line of the worker that actually gets the file, on the first try and on a second one. While a worker's line has not been measured yet, big files stay on the host. The owner's `GET /api/v1/owner/workers` shows these numbers under `placement`, with the last choices and why. The gateway retains job ownership and receipts. Worker routing starts **off**.

## Ubuntu setup

Use Ubuntu 22.04 or newer. The installer installs ffmpeg, qpdf and Poppler, and Node 22 if Node 22+ is missing. On either Dell Precision 3620, start with the default two slots; the systemd unit limits work to two CPU cores and 2 GiB RAM. Home upload is the bottleneck: keep URL-fetching traffic on the host.

1. In the owner's Network console, OpenVibe.Tools settings, create a worker labelled for this machine with location `home`. Copy its id and one-time token. Only the token hash remains in the gateway database. The owner API is `POST /api/v1/owner/workers`.
2. Save the token in a private file on the tower (mode 600). Do not put it in a command, shell history, repository or log.
3. Download and inspect the installer, then run it with the id and the **path** to that file:

```sh
curl --fail --proto '=https' https://openvibe.tools/worker/install.sh -o install.sh
sudo bash install.sh --worker-id WORKER_ID --token-file /private/path/worker-token --slots 2
```

The id above is a placeholder, not a credential. The installer copies the credential to `/etc/openvibe-tools-worker/token` (root-only), then systemd supplies it through `LoadCredential`. Remove your temporary token file after installation. The root-only config contains the id, gateway and slots, never the token. A trusted alternative gateway can be selected with `--gateway https://your-gateway.example`.

4. Check `systemctl status openvibe-tools-worker` and confirm the worker appears with free slots in the owner console. Enable routing there when ready. Default order is home, then host. Drain before planned maintenance. A failure that is the person's own (an unreadable file, a bad option) comes back with the tool's code and sentence, as from the host; any other failure (a disconnect, a missing program, a full disk, a crash, a timeout) goes once to another worker and then to the host before anybody sees an error.

## Probes from this place

A node also runs the ping (and the latency test, which is ten pings) beside the server, so the page and the API show one row a place. The gateway only asks a node when the operator gave that worker id place words in the gateway's `TOOLS_PROBE_PLACES`, e.g. `{"wrk_…":"Seattle area"}`; unset, no node probes. `TOOLS_PROBE_HOST_PLACE` names the server's row (default "OpenVibe server"). Rows carry only those words and the numbers: never a worker's id, label, location, address or host name.

Traceroute and MTR run from the nodes too, with `mtr` as on the server (the installer adds `mtr-tiny`; a node installed before that, or without `mtr`, offers only the ping). A node's route starts at its first public router that is not its own: every hop before it, the silent ones too, is cut on the node and again on the gateway, and the rest are numbered from 1. The gateway also hides the address of any later private hop, and no hop carries a host name. It waits for a node only as long as that trace may take.

On the node the name is resolved there, then the same egress guard runs on every answer: private, shared (100.64/10), link-local, loopback, multicast and ULA addresses are refused, and so are the node's own addresses (each interface, the public IPv4 and IPv6 the gateway sees, asked of the My IP tool, and for IPv6 the whole /48 around them) and its default gateways. Until the node knows its public IPv4 it refuses every probe. Only the checked address is dialled, outbound. The person's sign-in rule and limits are checked once on the gateway, for all places together.

## Updates and maintenance

`openvibe-tools-worker-update.timer` checks daily, with a randomized delay. It reads the deployed gateway's `/release.json`, resolves that revision to an immutable commit of OpenVibers/OpenVibe.Tools, installs dependencies in a new release directory and checks the dry channel before switching the `current` symlink. The previous release is retained; a failed service restart restores it. The installer serializes updates with a lock. No git checkout or repository credential is needed.

Run `sudo systemctl start openvibe-tools-worker-update` to check now. Updates can interrupt a running job, which uses the normal retry path. For a quiet maintenance window, drain first. To stop updates: `sudo systemctl disable --now openvibe-tools-worker-update.timer`. To stop work: drain, then `sudo systemctl stop openvibe-tools-worker`. Revoke its credential in the console if retiring the machine. No inbound firewall rule is needed.

## Safe workstation check

With Node 22+ already installed, use a new throwaway directory:

```sh
bash install.sh --dry-run --prefix /tmp/tools-worker-check-new
```

This downloads the deployed release and dependencies, then checks HTTPS plus a dedicated anonymous WebSocket. It never registers a worker, reads a token, installs a service or accepts jobs. Success includes `service_installed=false; accepts_real_jobs=false`. Remove the throwaway directory when finished.

For an already installed checkout: `node apps/worker/server/index.js --dry-run`. Real startup requires `TOOLS_WORKER_ID`, `TOOLS_WORKER_TOKEN_FILE`, and optional `TOOLS_WORKER_SLOTS` (1–8, default 2) and `TOOLS_GATEWAY` (an HTTPS origin). Run from a private writable directory; processing files are temporary. These settings can be supervised outside systemd, but the installer is tested on Ubuntu.

## Routing API

The owner routes need `OWNER_USERNAME` in the gateway's environment; with it unset they are closed. The owner can GET/PUT `/api/v1/owner/worker-routing` with `{ "enabled": false, "order": ["home", "host"] }`; mutations require the owner and same origin. Order entries may name a worker id. Workers within a group rank by free slots, then recent latency. Run requests accept `X-Tools-Prefer: auto|home|host`; `host` stays on the host and `home` respects owner order. Receipts are at `result.data.execution` on success or `error.execution` on failure/cancellation. See [the API guide](https://openvibe.tools/developers#worker-routing).
