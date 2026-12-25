# Automatic Hostinger deployment

## PostgreSQL backups

The VPS runs `liftnotes-backup.timer` at 03:00 UTC daily, catching up after downtime. The service
backs up `liftnotes_staging` from `liftnotes-pg-staging` and restores the dump into an isolated
PostgreSQL container before rotating the latest 14 successful runs. The verifier uses the source
image, no network, and a 512 MiB temporary data directory. Increase its limits as the database grows.
Failures retain older verified dumps. Review the journal; no external alerting is configured.

Installation or updates (as root from a reviewed checkout):

```bash
install -m 700 deploy/hostinger/backup-postgres.sh /usr/local/sbin/liftnotes-backup
install -m 644 deploy/hostinger/liftnotes-backup.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl start liftnotes-backup.service
systemctl enable --now liftnotes-backup.timer
systemctl list-timers liftnotes-backup.timer
journalctl -u liftnotes-backup.service -n 20 --no-pager
```

`/var/backups/liftnotes/` contains sensitive, unencrypted, root-only database dumps. This does not
protect against VPS loss. Do not commit dumps. For recovery, restore into a **new empty database**
using `pg_restore --exit-on-error` and verify the data before any cutover. The automated test skips
ownership and grants. Cluster roles, credentials and server configuration are not backed up by
`pg_dump`; provision them separately on a replacement host. Revoke restored sessions before serving
traffic. This timer is independent of app deployments.

## Manual candidate setup (not the automatic runtime)

`accounts.compose.yml` is separate from the automatic deployment. It binds its frontend to
`127.0.0.1:18083` for smoke testing and does not change public routing. Run it from a checkout of
the account branch with
`docker compose -p liftnotes-accounts -f deploy/hostinger/accounts.compose.yml up -d --build`. The
API requires the private `liftnotes-db-staging` network and two root-managed mode-600 files:
`/etc/liftnotes/google-oauth.env` and `/etc/liftnotes/account-db.env`. The latter contains
`DATABASE_URL` for the restricted `liftnotes_app` login, using the Docker hostname
`liftnotes-pg-staging` and database `liftnotes_staging`. URL-encode the password if needed. The
OAuth callback must match the configured public HTTPS origin exactly. Do not print resolved Compose
configuration or container environments; they may contain credentials.

Before routing public traffic, verify `curl -i http://127.0.0.1:18083/api/auth/session` returns
`401` with `Cache-Control: no-store`. Verify that the edge proxy does not log OAuth callback query
strings and that the previous frontend routing can be restored. Do not clear browser site data:
existing workouts remain in the local-only store and account import requires an explicit action. The
standard Hostinger and GitHub Pages builds leave the account preview flag off.

## Automatic deployment

PRs targeting `main` run checks without deploying. Both deployment workflows require the reusable
checks workflow (typecheck, application, offline, Hostinger preparation and server tests) on each
push to `main`. GitHub Pages builds with accounts off. Hostinger builds both images from the exact
commit using `git archive`, skips superseded revisions and recreates only the account web and API
services. HTTPS, OAuth redirect status, session rejection and a database read are checked. Failed
startup or health checks trigger restoration and verification of both previous images. PostgreSQL is
external; migrations are not automated. Apply compatible schema changes separately before
deployment.

The target is `https://gym-app.srv2151906.hstgr.cloud/`, using SSH as `jonas` at `2.24.173.56:22`.
Builds run on the VPS, so no container registry or registry credentials are needed.

## 1. Commit and push these files

Commit the new workflow and the `deploy/hostinger` directory along with `.dockerignore` and
`.gitattributes`, then push them to `main`. The first workflow run will fail until the setup below
is complete; that does not change the running app.

## 2. Install the deployment commands on the VPS

These instructions assume an existing `liftnotes-accounts` Compose project with healthy `web` and
`api` containers, a private database network, and a reviewed, server-only Traefik routing override
at `/etc/liftnotes/runtime/accounts-public.override.yml`. Keep that directory root-owned and
mode 700. The deployment command is not a bootstrap script.

In your normal VPS terminal:

```bash
cd /opt/liftnotes/source
# Use a reviewed checkout of the intended release for installation.
sudo install -d -m 700 /etc/liftnotes/runtime
sudo install -m 600 deploy/hostinger/{runtime.compose.yml,nginx.accounts.conf} /etc/liftnotes/runtime/
sudo install -o root -g root -m 755 deploy/hostinger/deploy.sh /usr/local/sbin/liftnotes-deploy
sudo install -o root -g root -m 755 deploy/hostinger/deploy-ssh.sh /usr/local/sbin/liftnotes-deploy-ssh
```

Allow the deployment command to run without an interactive sudo password:

```bash
printf '%s\n' 'jonas ALL=(root) NOPASSWD: /usr/local/sbin/liftnotes-deploy' > /tmp/liftnotes-sudoers
sudo visudo -cf /tmp/liftnotes-sudoers
```

Only if that reports a successful validation:

```bash
sudo install -o root -g root -m 440 /tmp/liftnotes-sudoers /etc/sudoers.d/liftnotes-deploy
rm /tmp/liftnotes-sudoers
```

Confirm `git`, `curl`, Docker Compose, `flock`, and `runuser` are installed:

```bash
command -v git curl flock runuser
sudo docker compose version
```

The source checkout must belong to `jonas`. Deployment fetches `origin main` and archives the
requested commit without modifying the checkout. Runtime Compose and Nginx files are installed
separately so changes to privileged host configuration require explicit review.

## 3. Create a dedicated SSH key on your Windows computer

In **Windows PowerShell**:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.ssh" | Out-Null
ssh-keygen -t ed25519 -C "liftnotes-github-actions" -f "$env:USERPROFILE\.ssh\liftnotes_actions"
```

Press Enter twice for an empty passphrase, which allows unattended deployment. If the file already
exists, do not overwrite it; use the existing deployment key or choose another filename.

Print its **public** key:

```powershell
Get-Content "$env:USERPROFILE\.ssh\liftnotes_actions.pub"
```

On the **VPS**, run:

```bash
mkdir -p ~/.ssh
chmod 700 ~/.ssh
nano ~/.ssh/authorized_keys
```

Append one line, replacing `PASTE_PUBLIC_KEY_HERE` with the complete `ssh-ed25519 ...` public key:

```text
restrict,command="/usr/local/sbin/liftnotes-deploy-ssh" PASTE_PUBLIC_KEY_HERE
```

Save with Ctrl+O, Enter, then exit with Ctrl+X. Preserve any existing key entries. Then run:

```bash
chmod 600 ~/.ssh/authorized_keys
```

This key can request deployments only. It cannot open an interactive shell or forward ports.
Deployment itself can build code from this repository, so keep the private key in GitHub secrets.

## 4. Add three GitHub repository secrets

Open [repository Actions secrets](https://github.com/JonasLechner/gym-app/settings/secrets/actions)
and choose **New repository secret** for each entry:

| Name                    | Value                                                           |
| ----------------------- | --------------------------------------------------------------- |
| `HOSTINGER_HOST`        | `2.24.173.56`                                                   |
| `HOSTINGER_SSH_KEY`     | The entire private key, including BEGIN and END lines           |
| `HOSTINGER_KNOWN_HOSTS` | The host-key line obtained below from your trusted VPS terminal |

To copy the private key to your Windows clipboard without printing it:

```powershell
Get-Content -Raw "$env:USERPROFILE\.ssh\liftnotes_actions" | Set-Clipboard
```

Paste it directly into GitHub's `HOSTINGER_SSH_KEY` secret. Do not commit it or send it in chat.

For `HOSTINGER_KNOWN_HOSTS`, run this in your existing trusted **VPS terminal** and copy its output:

```bash
sudo awk '{print "2.24.173.56 " $1 " " $2}' /etc/ssh/ssh_host_ed25519_key.pub
```

This is the server's public host key, not a private key. Strict host verification stays enabled.

GitHub documents the secret settings in
[Using secrets in GitHub Actions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).

## 5. Run the first deployment

Open [GitHub Actions](https://github.com/JonasLechner/gym-app/actions), select **Deploy to
Hostinger**, then **Run workflow** on `main`. Follow its logs. Subsequent pushes to `main` deploy
automatically.

Verify the release in a browser at:

```text
https://gym-app.srv2151906.hstgr.cloud/deployment.txt
```

It should show the full deployed commit SHA. Open the app online, allow its offline cache to
download, then close all LiftNotes tabs and app windows and reopen them to activate the update.
Synced account workouts remain in PostgreSQL. Pending edits remain in the browser queue.

## Maintenance and troubleshooting

- **Permission denied (publickey):** verify the complete public key was appended for user `jonas`,
  the permissions above, and that GitHub has the matching private key.
- **Host key verification failed:** check the host-key secret against the VPS console, especially
  after rebuilding the VPS. Do not disable verification.
- **sudo requires a password:** validate `/etc/sudoers.d/liftnotes-deploy` with `sudo visudo -cf`.
- **Missing service:** verify `liftnotes-accounts-web-1` and `liftnotes-accounts-api-1` are running.
- **Health check failed:** the script checks the real hostname over local Traefik with certificate
  verification. Check Traefik routing, HTTPS, and the LiftNotes container logs. A failed update is
  reported even after a successful rollback.
- **Disk usage:** commit-tagged images are retained for inspection and rollback. Monitor VPS disk
  usage and remove older unused LiftNotes image tags as needed.
- **Changes to deployment shell scripts:** after reviewing changes, reinstall the two scripts using
  the `sudo install` commands in step 2. Root-owned installed scripts are not self-updated.
- **Manual deployment:** use `sudo /usr/local/sbin/liftnotes-deploy FULL_COMMIT_SHA` on the VPS. For
  manual source maintenance after the first automatic deployment, use `git fetch origin main`
  followed by `git checkout --detach origin/main` instead of plain `git pull`.

The workflow serializes deployments. Recreating the container causes a brief interruption; this
setup does not provide zero-downtime deployment. GitHub Actions must be able to reach VPS port 22.
