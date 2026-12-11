self-hosted social network

<a href="https://social.giorgiovola.casa/altstore"><img src="docs/altstore-badge.png" alt="Add the iOS app's source to AltStore" width="200"></a>

## running with Docker

```
docker compose up -d
```

That's it: the database is created and migrated automatically on every start. The app listens on port `7777` at http://localhost:7777 (only on localhost by default, see `BIND_ADDRESS`). The first account signs up without an invite; everyone after that needs one (see [invites](#invites)).

To customize settings, copy `.env.example` to `.env` (docker compose picks it up automatically) and edit it:

| variable                             | default                           | description                                                                                                                                                                                                            |
| ------------------------------------ | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                               | `7777`                            | port the app listens on                                                                                                                                                                                                |
| `PUBLIC_URL`                         | `http://localhost:PORT`           | public URL of your instance (links, social cards, CSRF check); baked into the image, so rebuild with `docker compose up -d --build` after changing it                                                                  |
| `PUBLIC_SEARCH_PLACEHOLDER`          | `Giorgiocerca qualcosa`           | placeholder text of the search box                                                                                                                                                                                     |
| `PUBLIC_REPLY_PLACEHOLDER`           | `Giorgia un commento`             | placeholder of the reply bar on an open post (touch devices)                                                                                                                                                           |
| `PUBLIC_NO_REPLIES_MESSAGE`          | `Nessuno ha ancora giorgiato qui` | shown under an open post that has no replies yet                                                                                                                                                                       |
| `DISCORD_WEBHOOK_URL`                | empty                             | optional, new posts are announced to this webhook, written out in an embed (text, first image, poll, quote) so it works on a members-only instance                                                                     |
| `MEMBERS_ONLY`                       | `false`                           | `true` gates the whole instance to signed-in users: posts, profiles, images and the API need a session or token; signed-out visitors only see the login and registration pages                                         |
| `ADDRESS_HEADER`                     | empty                             | header with the client IP behind a proxy (enables per-IP rate limits)                                                                                                                                                  |
| `APPLE_APP_IDS`                      | the official app                  | comma-separated `TEAMID.bundle` ids of the iOS apps that may use passkeys and open invite links here (see [accounts and identities](#accounts-and-identities)); empty for none                                         |
| `ANDROID_APP_PACKAGE`                | `casa.giorgiovola.social`         | package of the Android app that may use passkeys here                                                                                                                                                                  |
| `ANDROID_APP_FINGERPRINTS`           | empty                             | comma-separated SHA-256 fingerprints of the Android app's signing certificates; empty turns passkeys and invite links off in the Android app                                                                           |
| `FCM_SERVICE_ACCOUNT`                | empty                             | the JSON (on one line) of a Firebase service account key: push notifications for the Android app, see [push in the mobile app](#accounts-and-identities)                                                               |
| `APNS_KEY`                           | empty                             | the contents of an APNs `.p8` key (`\n` for line breaks on one line): push notifications for the iOS app, see [push in the iOS app](#accounts-and-identities)                                                          |
| `APNS_KEY_ID`                        | empty                             | the Key ID of `APNS_KEY`                                                                                                                                                                                               |
| `S3_BUCKET`                          | empty                             | bucket for avatars and images; empty keeps them on the local disk (see [storing assets in S3 / R2](#storing-assets-in-s3--r2))                                                                                         |
| `S3_ENDPOINT`                        | empty                             | S3 API endpoint, required with `S3_BUCKET` (R2: `https://<account id>.r2.cloudflarestorage.com`)                                                                                                                       |
| `S3_REGION`                          | `auto`                            | bucket region (`auto` for R2)                                                                                                                                                                                          |
| `S3_ACCESS_KEY_ID`                   | empty                             | access key of the API token, required with `S3_BUCKET`                                                                                                                                                                 |
| `S3_SECRET_ACCESS_KEY`               | empty                             | secret of the API token, required with `S3_BUCKET`                                                                                                                                                                     |
| `LINK_PREVIEWS`                      | `local`                           | who downloads linked pages for previews: `local` (this server, shows its IP address to the sites), `remote` (a Cloudflare Worker) or `off`; see [link previews](#link-previews)                                        |
| `LINK_PREVIEWS_URL`                  | empty                             | URL of the link preview worker, required with `LINK_PREVIEWS=remote`                                                                                                                                                   |
| `LINK_PREVIEWS_SECRET`               | empty                             | secret shared with the worker, required with `LINK_PREVIEWS=remote`                                                                                                                                                    |
| `KLIPY_APP_KEY`                      | empty                             | [KLIPY](https://klipy.com) app key that turns on GIFs in posts and messages; empty turns them off (see [GIFs](#gifs)). Public: browsers search KLIPY with it                                                           |
| `KLIPY_CONTENT_FILTER`               | `medium`                          | KLIPY's content safety level for GIF searches: `off`, `low`, `medium` or `high`                                                                                                                                        |
| `MUSIC`                              | `on`                              | songs on posts, messages and profiles (Deezer search, covers and 30 second previews): `on` or `off`; see [songs](#songs)                                                                                               |
| `LYRICS`                             | `on`                              | lyrics excerpts on songs, looked up on [LRCLIB](https://lrclib.net): `on` or `off` (needs `MUSIC`)                                                                                                                     |
| `FFMPEG_PATH`                        | `ffmpeg`                          | the ffmpeg that transcodes voice notes (ffprobe must be next to it, or on `PATH` with a bare `ffmpeg`); `off`, or ffmpeg missing, turns voice notes off (see [voice notes](#voice-notes)). The Docker image ships both |
| `CLOUDFLARE_ZONE_ID`                 | empty                             | only for `scripts/migrate-assets.ts --purge`: the Cloudflare zone to purge old URLs from (not read by the app)                                                                                                         |
| `CLOUDFLARE_API_TOKEN`               | empty                             | only for `scripts/migrate-assets.ts --purge`: an API token with the **Zone > Cache Purge** permission on that zone (not read by the app)                                                                               |
| `SOCIAL_IMAGE`                       | `social-web`                      | image of the app; set by the deploy script to the one it pulled from the registry (see [deploying](#deploying-staging-and-production)), empty to build it from the checkout                                            |
| `GREEN_PORT`                         | `7779`                            | host port of `web-green`, the second colour of the blue-green deploy (see [deploying](#deploying-staging-and-production))                                                                                              |
| `SOCIAL_IMAGE_GREEN`, `SOCIAL_COLOR` | empty                             | set by the deploy script: the image of `web-green` and the colour that is live                                                                                                                                         |
| `BIND_ADDRESS`                       | `127.0.0.1`                       | interface the port is published on                                                                                                                                                                                     |
| `POSTGRES_PASSWORD`                  | `postgres`                        | database password (URL-safe characters only); only applied when the database volume is first created                                                                                                                   |
| `POSTGRES_PORT`                      | `5432`                            | host port of the database in `docker-compose.dev.yaml` (not published in the main compose file)                                                                                                                        |

Data lives in the `postgres-data`, `avatars`, `uploads`, `dm-uploads` and `previews` docker volumes (`previews` holds the images of link preview cards, `uploads` holds the images attached to posts, `dm-uploads` the ones attached to messages, which are only served to the people in the conversation: up to 5 per post or message, 10MB each; PNG, JPEG, GIF, WebP, AVIF, BMP, ICO and SVG, all re-encoded to WebP and scaled down to 2048px; avatars become 512px WebP squares). Avatars and images can be kept in an S3-compatible bucket instead of the volumes, see [storing assets in S3 / R2](#storing-assets-in-s3--r2). You should put the app behind a reverse proxy like [caddy](https://caddyserver.com/docs/quick-starts/caddyfile) or [nginx](https://gist.github.com/journeymanavi/dc7df599dd7618a12528c553ea47b1b1) to add at least https and gzip compression.

## storing assets in S3 / R2

By default avatars and images are files in the `avatars`, `uploads`, `dm-uploads` and `previews` volumes. Set `S3_BUCKET` to keep them in an S3-compatible bucket instead, such as [Cloudflare R2](https://developers.cloudflare.com/r2/). The bucket stays private: the app still serves every file from its own `/avatars/…`, `/uploads/…`, `/dm-uploads/…` and `/previews/…` URLs (so stored links don't change), reading them from the bucket, and a cache in front of the app (such as Cloudflare) keeps most requests for public files from reaching it. Message images are answered with `Cache-Control: private`, so such a cache never keeps them. Images that are picked in the composer but not posted yet stay in a temporary directory on the server.

With Cloudflare R2:

1. In the Cloudflare dashboard, go to R2 and create a bucket. Leave public access off (no public `r2.dev` URL and no custom domain).
2. Under **Manage API tokens**, create an API token with the **Object Read & Write** permission, applied to that bucket only. Note its access key ID and secret access key, and your account's S3 endpoint (`https://<account id>.r2.cloudflarestorage.com`).
3. Set the variables in `.env` and restart with `docker compose up -d`:

```
S3_BUCKET=my-social-assets
S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
S3_REGION=auto
S3_ACCESS_KEY_ID=…
S3_SECRET_ACCESS_KEY=…
```

`S3_BUCKET` needs the endpoint and both keys: the app refuses to start when one of them is missing. Other S3-compatible services (AWS S3, MinIO, Backblaze B2…) work the same way with their endpoint and region; requests use path-style URLs (`<endpoint>/<bucket>/<key>`). Objects are stored under `uploads/`, `avatars/`, `dm/` (message images) and `previews/` (link preview images). Every image is re-encoded to WebP by the app before it is stored.

Files still in the volumes keep being served while the bucket is configured (the app looks there when the bucket doesn't have a file, and deletes both copies), so switching doesn't break existing images; copy them into the bucket with the migration script (see [moving existing assets to the bucket](#moving-existing-assets-to-the-bucket)). `scripts/backup.sh` doesn't include the bucket yet.

## moving existing assets to the bucket

`scripts/migrate-assets.ts` copies the files in the volumes into the bucket and makes images of messages sent before images became private (stored as `/uploads/…`) private too. Run it in the container:

```
docker compose exec web bun scripts/migrate-assets.ts --dry-run
```

It reads the same `S3_*` variables as the app, plus `DATABASE_URL` and `PUBLIC_URL`, and runs these steps, printing a summary of each:

1. **message images**: reads every image path of direct and group messages.
2. **upload**: `uploads` volume files go to `dm/<file>` when they belong to a message and to `uploads/<file>` otherwise, the `avatars` volume to `avatars/<file>` and the `dm-uploads` volume to `dm/<file>`. Objects already in the bucket with the same size are skipped, so it can be stopped and run again.
3. **verify**: every image path of posts and messages and every avatar (`users.avatar` without `?hash=`) must be in the bucket, under the key the app reads. If anything is missing, it prints the list and stops with an error before changing anything else.
4. **rewrite**: message rows with `/uploads/x` paths are rewritten to `/dm-uploads/x`, in one transaction. A second run finds nothing left.
5. **orphans**: objects and local files nothing references (such as images of deleted messages, or avatars in an old format). Only reported, unless `--delete-orphans` is passed, which deletes them from the bucket (and the volume) right away. Anything stored less than an hour ago is left alone, as it may belong to a post or message being sent.
6. **Cloudflare purge**: prints the `${PUBLIC_URL}/uploads/…` URLs of message images and orphans, which a cache in front of the app may still hold from when they were public. With `--purge`, they are purged through Cloudflare's purge-by-URL API (100 URLs per request).

| flag               | effect                                                                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--dry-run`        | report what would happen; nothing is written to the bucket, the database, the volumes or Cloudflare                                                  |
| `--delete-local`   | after a successful verification, delete the local files whose copy in the bucket is confirmed                                                        |
| `--delete-orphans` | delete the orphans (step 5)                                                                                                                          |
| `--purge`          | purge the URLs of step 6 from Cloudflare                                                                                                             |
| `--purge-only`     | only step 6, which works without the `S3_*` variables: prints the URLs, and purges them when `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_API_TOKEN` are set |

Steps 2–5 refuse to run without the `S3_*` variables. Purging needs `CLOUDFLARE_ZONE_ID` (on the zone's overview page in the dashboard) and `CLOUDFLARE_API_TOKEN`, an API token (My Profile > API Tokens > Create Token, custom) with the **Zone > Cache Purge** permission on that zone. The app doesn't read either of them, so pass them to the script only:

```
docker compose exec -e CLOUDFLARE_ZONE_ID=… -e CLOUDFLARE_API_TOKEN=… web bun scripts/migrate-assets.ts --purge
```

Moving an existing instance to the bucket, in order:

1. Update and deploy without the `S3_*` variables. Nothing changes, except that message images are now only served to their conversation.
2. Purge the old message image URLs from Cloudflare, since it may still have public copies: `--purge-only` (no bucket needed yet).
3. Create the bucket and its token ([storing assets in S3 / R2](#storing-assets-in-s3--r2)), set the `S3_*` variables and restart with `docker compose up -d`. Files are read from the bucket, falling back to the volumes.
4. Run the script with `--dry-run`, then without it, then with `--purge`.
5. Run a backup and check it includes the bucket.
6. Run it with `--delete-orphans`, and with `--delete-local` once you're satisfied. Keep a tarball of the volumes for a while.

If step 3 reports missing files that you can't find anymore (in an old volume or a backup), the posts or messages pointing at them show broken images either way; the script won't go further until the paths are fixed or removed from the database.

## backups

`scripts/backup.sh` backs up a docker deployment with [restic](https://restic.net) (0.17 or newer): a dump of the database (snapshot tagged `db`) and the `avatars` and `uploads` volumes, plus `dm-uploads` when the deployment has it (tagged `files`), then it drops old snapshots (7 daily, 4 weekly, 12 monthly by default) and reads back a small sample of the repository to catch damage early. The repository is created on the first run. Run it as root on the server, from the directory the app runs from:

```
cp scripts/backup.env.example /etc/social-backup.env   # set RESTIC_REPOSITORY and the password file
chmod 600 /etc/social-backup.env
openssl rand -base64 32 > /etc/social-backup.password && chmod 600 /etc/social-backup.password
scripts/backup.sh
```

Keep a copy of the password somewhere other than the server: without it the backups can't be read. To run it every night, add a line to root's crontab (`crontab -e`):

```
30 3 * * * /opt/social/scripts/backup.sh >> /var/log/social-backup.log 2>&1
```

Set `HEALTHCHECK_URL` to get an alert from a service like [healthchecks.io](https://healthchecks.io) when a backup fails or stops running.

`scripts/restore.sh` puts a backup back, replacing the current database, avatars and uploads (it asks first, and stops the app while restoring). By default it takes the latest snapshots; pass the ids from `restic snapshots` to pick older ones: `scripts/restore.sh <db snapshot> <files snapshot>`. On a new server, clone the repository, copy `.env` and `/etc/social-backup.env`, run `docker compose up -d` once to create the volumes, then `scripts/restore.sh`. Pending migrations are applied when the app starts again.

### backing up the bucket

When the assets live in an S3 / R2 bucket, set `S3_BUCKET` in `/etc/social-backup.env` too. The backup then copies the bucket into a local mirror (`MIRROR_DIR`, `/var/lib/social-backup/assets` by default, readable by root only) with [rclone](https://rclone.org), and backs up the mirror instead of the volumes, still tagged `files`. restic keeps the versions, encrypts them and applies the retention, so deleted and overwritten objects can be restored for as long as their snapshots are kept. If the copy fails, the backup stops and reports the failure without taking a snapshot of a half-copied mirror.

1. Install rclone on the server (`apt install rclone`, or see [its install page](https://rclone.org/install/)).
2. In the Cloudflare dashboard, R2 → _Manage API tokens_ → _Create API token_: permission **Object Read only**, applied to that one bucket. Read only means that someone who gets into the backup host can't change or delete the assets.
3. Put the token in `/etc/social-backup.env` as an rclone remote, through environment variables (no `rclone.conf` needed; the commented example in `scripts/backup.env.example` has all of them): `S3_BUCKET`, `RCLONE_CONFIG_R2_TYPE=s3`, `RCLONE_CONFIG_R2_PROVIDER=Cloudflare`, `RCLONE_CONFIG_R2_ENDPOINT`, `RCLONE_CONFIG_R2_ACCESS_KEY_ID` and `RCLONE_CONFIG_R2_SECRET_ACCESS_KEY`.
4. Run `scripts/backup.sh` and check that `restic ls latest --tag files` lists the bucket's `uploads/`, `avatars/` and `dm/` objects.

`scripts/restore.sh` then puts the files snapshot back into the bucket with `rclone sync`, which also deletes the objects that aren't in the snapshot. The read-only token can't do that, so it asks for the key pair of a token with **Object Read & Write** on the bucket (the app's token works), or takes it from `RESTORE_ACCESS_KEY_ID` / `RESTORE_SECRET_ACCESS_KEY`. Don't keep that token in the backup config. Pass a files snapshot taken in bucket mode: older snapshots of the volumes go back into the volumes, with `S3_BUCKET` unset.

**Privacy:** message images that were deleted (with their message, or with a deleted profile) stay in the backups until the retention drops every snapshot that holds them: up to 12 months with the default `KEEP_MONTHLY=12`. Lower `KEEP_MONTHLY` (and `KEEP_WEEKLY` / `KEEP_DAILY`) to keep them for less time. The same goes for the volumes, and for deleted posts in the database dumps.

## deploying (staging and production)

`.github/workflows/deploy.yml` deploys to two instances running on the same server with docker compose, each from its own checkout with its own `.env`, database and volumes:

- **staging**: every push to `main` is checked (`bun run check`, `bun run lint`), built and deployed automatically, except pushes that only change `mobile/` (the image doesn't contain the app). An empty staging database is filled with the test accounts of `scripts/seed.ts` (the same data as local development).
- **production**: by hand, from _Actions → deploy → Run workflow_ with environment `production`. Leave _Commit_ empty to deploy the head of `main`, or paste the commit that is on staging. Only commits on `main` can be deployed. Before starting the new version the server dumps the database to `predeploy-dumps/` in the checkout (the last 5 are kept).

`PUBLIC_URL` is compiled into the image, so the workflow builds one image per environment (`ghcr.io/<owner>/<repository>:<environment>-<commit>`) and pushes it to the GitHub container registry. It then joins the server's [Tailscale](https://tailscale.com) network (the server's SSH isn't reachable from the internet) and connects over SSH, where `scripts/deploy.sh` checks out the commit (so the compose file matches) and swaps the running version without downtime (blue-green):

1. The compose file has two copies of the app: `web` (blue, on `PORT`) and `web-green` (green, on `GREEN_PORT`). One of them is live, the other is stopped.
2. The new image starts on the stopped colour, next to the live one. Pending migrations are applied as it starts, while the old version still serves (so a migration has to work with the previous version of the code too).
3. Once the new container answers with the deployed commit, caddy is pointed at it with a graceful reload. Requests in flight finish on the old one.
4. A few seconds later the old colour stops. Open event streams reconnect to the new one.

If the new version doesn't answer, the job fails with its logs and the live version keeps serving. `.env` records the live colour (`SOCIAL_COLOR`) and the image of each colour (`SOCIAL_IMAGE`, `SOCIAL_IMAGE_GREEN`), so the stopped colour keeps the previous version: to roll back, run the workflow again with the previous commit, which switches back without downloading anything. The live service is `web` or `web-green` depending on `SOCIAL_COLOR`: use that name with `docker compose exec` (e.g. for `admin.ts`). Pull requests are checked by `.github/workflows/ci.yml`.

### setting up the server

1. Create a deploy user that can run docker, and give it the production checkout (it has to be a git clone with an `https://` remote, so it can fetch without a key):

   ```
   adduser --disabled-password deploy && usermod -aG docker deploy
   chown -R deploy: /opt/social
   ```

   Being in the `docker` group is as good as root, so the SSH key below is restricted to the deploy script.

2. Clone the staging checkout and give it its own `.env`. `COMPOSE_PROJECT_NAME` keeps its containers and volumes apart from production's. Don't copy production's Discord webhook or bucket:

   ```
   sudo -u deploy git clone https://github.com/afteralllabs/social.giorgiovola.casa.git /opt/social-staging
   ```

   ```
   # /opt/social-staging/.env
   COMPOSE_PROJECT_NAME=social-staging
   PORT=7778
   GREEN_PORT=7780
   PUBLIC_URL=https://staging.social.giorgiovola.casa
   POSTGRES_PASSWORD=<another password>
   ```

   The staging site in caddy is set up like production's (next step), with `X-Robots-Tag: noindex` so search engines don't index it.

3. Let the deploy switch caddy between the colours. Each site's `reverse_proxy` takes its upstream from a file the deploy user rewrites, and the deploy reloads caddy afterwards. Write each file with the port that serves today (`PORT`) and change the Caddyfile once:

   ```
   mkdir -p /etc/caddy/social
   echo 'to 127.0.0.1:7777' > /etc/caddy/social/production.upstream
   echo 'to 127.0.0.1:7778' > /etc/caddy/social/staging.upstream
   chown -R deploy: /etc/caddy/social
   ```

   ```
   social.giorgiovola.casa {
   	reverse_proxy {
   		import /etc/caddy/social/production.upstream
   		# the options you already had (header_up …) stay here
   	}
   }

   staging.social.giorgiovola.casa {
   	header X-Robots-Tag noindex
   	reverse_proxy {
   		import /etc/caddy/social/staging.upstream
   	}
   }
   ```

   Run `systemctl reload caddy` and check that both sites still work. The deploy runs `caddy reload --config /etc/caddy/Caddyfile` as the deploy user, which talks to caddy's admin endpoint on `localhost:2019` (the default). If caddy runs in docker, set `CADDY_RELOAD` and `UPSTREAM_HOST` in `/etc/social-deploy.env` (see the comments there).

4. Install the deploy script and its config:

   ```
   install -m 755 /opt/social/scripts/deploy.sh /usr/local/bin/social-deploy
   install -m 640 -g deploy /opt/social/scripts/deploy.env.example /etc/social-deploy.env
   ```

   In `/etc/social-deploy.env`, check the paths and set `SEED_PASSWORD`, the password of every staging test account (`dev` is an admin there). Reinstall the script when `scripts/deploy.sh` changes: it runs from `/usr/local/bin` so that a deploy never rewrites it while it is running.

5. Make a key pair for GitHub Actions and allow it only to run the deploy script, in `~deploy/.ssh/authorized_keys`:

   ```
   ssh-keygen -t ed25519 -N '' -C github-deploy -f deploy_key
   ```

   ```
   command="/usr/local/bin/social-deploy",restrict ssh-ed25519 AAAA… github-deploy
   ```

   GitHub reaches this SSH server through Tailscale, so it must be the server's own `sshd`, listening on the Tailscale address. If the server runs Tailscale SSH (`tailscale set --ssh`), Tailscale answers port 22 itself and skips `authorized_keys` and its restrictions: turn it off with `tailscale set --ssh=false`, or let `sshd` listen on another port and set `DEPLOY_SSH_PORT`.

6. In the Tailscale admin console, let the GitHub jobs reach that port and nothing else. In _Access controls_, add the tags and a grant (the server gets `tag:social`: `tailscale up --advertise-tags=tag:social`, or _Machines → … → Edit ACL tags_):

   ```
   "tagOwners": {
   	"tag:ci":     ["autogroup:admin"],
   	"tag:social": ["autogroup:admin"]
   },
   "grants": [
   	{ "src": ["tag:ci"], "dst": ["tag:social"], "ip": ["tcp:22"] }
   ]
   ```

   If the policy still has the default "allow all" rule, `tag:ci` can reach every machine of the tailnet: replace that rule with your own grants first. Then create an OAuth client in _Settings → OAuth clients_ with the **Auth Keys: write** scope and the tag `tag:ci`. The jobs join as ephemeral nodes and disappear when they end.

7. The images are private on the registry the first time they are pushed. Either make the package public (_Packages → social.giorgiovola.casa → Package settings → Change visibility_; the images hold no secrets) or log the deploy user in with a token that has only `read:packages`: `sudo -u deploy docker login ghcr.io -u <user>`.

### setting up GitHub

In _Settings → Environments_ create `staging` and `production`, each with a `PUBLIC_URL` variable (the instance's public URL). For `production`, restrict _Deployment branches_ to `main`. Then add these repository secrets (_Settings → Secrets and variables → Actions_):

| secret                   | value                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `TS_OAUTH_CLIENT_ID`     | the Tailscale OAuth client's id                                                                                    |
| `TS_OAUTH_SECRET`        | the Tailscale OAuth client's secret                                                                                |
| `DEPLOY_SSH_HOST`        | the server's Tailscale address (100.x.y.z or its MagicDNS name)                                                    |
| `DEPLOY_SSH_PORT`        | optional, `22` by default                                                                                          |
| `DEPLOY_SSH_USER`        | optional, `deploy` by default                                                                                      |
| `DEPLOY_SSH_KEY`         | the private key, the contents of `deploy_key`                                                                      |
| `DEPLOY_SSH_KNOWN_HOSTS` | the server's host key: the output of `ssh-keyscan <host>`, run from a machine on the tailnet with the same address |

The first production deploy starts the registry's image on green (port `GREEN_PORT`, 7779 by default) while the container you run today (`web`, which counts as blue) keeps serving, then switches over. The data stays: both colours use the same database and volumes, which belong to the compose project. To build on the server again, set `SOCIAL_COLOR=blue`, remove `SOCIAL_IMAGE` from `.env`, run `docker compose up -d --build web` and point the upstream file back at `PORT`.

## notifications

Notifications are created by the app (`src/lib/server/notify.ts`), in the same transaction as what causes them:

- **Replies, quotes and mentions:** a reply notifies the author of the post it answers, a quote the author of the quoted post, and everyone else the post @mentions gets a mention, in replies and quotes too. Someone mentioned in a reply to their own post (or a quote of it) gets only the reply (or quote). Editing a post notifies the people it now mentions that the previous text didn't.
- **Mentions are case-insensitive:** usernames are lowercase, and `@Alice` mentions and links to alice. A mention can sit next to punctuation (`(@alice)`, `@alice,`), but not right after a letter, digit, `_`, `@` or `/`, so emails and post links aren't mentions.
- **Likes, regiorgios, follows and ratios:** a like, regiorgio or follow notifies the post's author or the followed profile. Undoing it (unlike, undo the regiorgio, unfollow) deletes its notification; ratio notifications stay. Redoing it within a day of its push brings the notification back as it was, read if it had been read, without a second push, so toggling a like doesn't ping anyone again (the removed ones are kept in `inbox_removed` for that).
- **Blocks:** no notification is created between two profiles when either blocked the other. Notifications from before the block stay.
- Nobody is notified of their own actions, nor of actions of another profile of the same account (an identity and its owner, or two identities of one owner); bots still notify their owner.
- **Seen means read:** the inbox belongs to the account. A notification is read once what it is about was seen (`POST /api/v1/notifications/seen`: posts on screen, a post's page or people list, the followers list, the invites page), and acting on it reads it too: replying to, quoting, liking or regiorging a post reads the mention, reply, quote and ratio notifications about it, and following someone reads their follow notification. This applies to every profile the account can use (itself, its identities and the ones shared with it), not only the one in use. `POST /api/v1/notifications/stale` tells a client which of its push tags have nothing unread left, so it can clear them from the tray.
- **Pushes:** a notification is also a push to send. Every server process runs a worker that sends the pending ones as soon as the transaction commits (Postgres `LISTEN/NOTIFY`, with a poll every 30 seconds as a fallback), so a push survives a deploy or a crash and is sent by whichever container runs next. A push that reached no device because the push service failed is retried a few times. Likes, regiorgios and follows that arrive together go out as one push ("Alice and 2 others"). A notification read before its push went out, or more than a day old, isn't pushed.

## regiorgios

The arrows button under a post opens a menu with two ways to reshare it:

- **Regiorgio** reshares it as is: it shows up in the _Regiorgios_ tab of your profile (apart from your own posts) and in your followers' _Following_ feed, marked "… regiorged" (or "… and 2 others regiorged" when more of the profiles in that feed did), as of when it was last regiorged. In the _All_ feed every regiorged post says who regiorged it last and how many others did. Open the menu again to undo it.
- **Quote** writes a new post (text and up to 5 images) with the post embedded under it. A quote is a normal post: it shows up wherever your posts do and can be liked, replied to and regiorged itself. If the quoted post is deleted, the quote stays and says so.

The count next to the arrows is regiorgios plus quotes; click it to see who regiorged and who quoted. The author gets a notification for both (a quote that also @mentions them notifies once, as a quote). Muted users can't regiorgio or quote (they can still undo their regiorgios).

## polls

The bars button in the composer adds a poll to a post (or a reply, or a quote): 2 to 4 options of up to 80 characters, open for 1 hour to 7 days. The post's text is the question. Every profile gets one vote, which can be changed until the poll ends; the results show once you have voted or the poll has ended, and update live. Polls can't be edited, only deleted with their post.

## GIFs

With `KLIPY_APP_KEY` set, the composer and the chat input get a GIF button that searches [KLIPY](https://klipy.com). A post has either a GIF or images, not both; in a chat, a picked GIF is sent right away as a message of its own (replying to the message being replied to). GIFs play as short muted looping videos while they are on screen, and stay still for readers who ask for reduced motion (a tap plays them).

KLIPY's [integration requirements](https://docs.klipy.com/integration-requirements) shape how this works: searches go from the reader's browser straight to `api.klipy.com`, and GIFs are loaded straight from KLIPY's media hosts (`static.klipy.com`, `static1.klipy.com`, `static2.klipy.com`), never copied, cached or proxied by the server. A post or message only stores the chosen GIF's KLIPY URLs. As a result:

- **Privacy: KLIPY sees the IP address (and browser) of everyone who searches for GIFs or views a post or message with a GIF**, including GIFs in private conversations. Because of the site's referrer policy KLIPY only learns this instance's address, not which page or conversation the GIF is on, and the app sends KLIPY no user ids. Tell your users if that matters to them, or leave `KLIPY_APP_KEY` empty.
- The app key is public: it is in `/api/v1/instance` and in every search the browsers make.
- When KLIPY removes a GIF, the posts and messages that used it show "This GIF is no longer available".
- Favorite GIFs (the star in the picker, up to 200 per profile) are stored on the server the same way: only their KLIPY URLs.
- GIFs don't appear in social cards (`…/image.png`) or push notifications, which would need the server to download them.

To set it up: create an account on the [KLIPY partner panel](https://partner.klipy.com), create an app key, keep ads turned off (the app doesn't show them) and set any extra content filtering there. A new key is in testing mode, limited to 100 requests an hour for the whole instance; request production access in the partner panel before opening GIFs to everyone. Then set `KLIPY_APP_KEY` (and optionally `KLIPY_CONTENT_FILTER`) in `.env` and restart; no rebuild is needed.

## songs

Posts (replies and quotes too), direct and group messages and profiles can carry a song: a card with the cover, title, artist and album that links to the track on Deezer, with a 30 second preview to play. A song comes with text only: not with images, a GIF, a poll or a voice note. The author can also pick up to 4 lines (300 characters) of the lyrics to show with it. Clients send only the Deezer track id (`{ "song": { "id": "3135556" } }`) and the server builds the song from Deezer's data, so nobody can post a made-up title or cover. Bots may attach songs too. `MUSIC=off` turns it all off, `LYRICS=off` only the lyrics lookup (authors can still type their own lines).

- **Deezer** gives the metadata, covers and previews through its public catalogue API (no key). Browsers can't call it, so search and lookups go through the server (`/api/v1/music/*`, rate limited per profile): readers' browsers only contact Deezer to load covers and play previews (below), and the server asks for at most a few requests at a time. When Deezer is unreachable or over its quota, the endpoints answer 503 with `Retry-After`. Deezer's terms don't allow keeping its content, so there is no table of tracks: lookups are kept in memory only (bounded, tracks for an hour and searches for ten minutes), and a post, message or profile stores just the small snapshot its card needs (track id, title, artist, album, duration, explicit flag, cover URL, Deezer link, ISRC and the lyric excerpt). The lyrics LRCLIB had for a track are the one thing kept in the database (`song_lyrics`), because they don't come from Deezer.
- **Covers are hotlinked**, never copied: a cover is the URL of Deezer's own image CDN (`https://cdn-images.dzcdn.net/images/cover/<md5>/<size>.jpg`), so viewers' browsers load it from Deezer and their IP addresses reach it, like KLIPY's GIFs (the CSP `img-src` allows `cdn-images.dzcdn.net`). Songs attached before this change keep their copy in `/previews/` and still render. Social cards (`…/image.png`) and shareable post images (`GET /api/v1/posts/:id/image`) fetch the cover into memory while drawing the card and never store it.
- **Deezer links:** a post or message with no attached song whose first external link is a Deezer track (`deezer.com/…/track/<id>` or `link.deezer.com/s/…`) renders a song card (`link_song`) instead of a generic link preview, using the same in-memory track cache.
- **Other apps:** each song card has a small "Open in…" link to `song.link/d/<id>` next to Deezer so listeners can open the track in their own music app.
- **Previews** are Deezer MP3s whose signed URLs expire after about 15 minutes, so they are never stored: a client asks `GET /api/v1/music/tracks/:id/preview` when someone presses play and gets a redirect to a fresh one on `cdnt-preview.dzcdn.net` (the only host `media-src` allows for them). There is no full playback.
- **Lyrics** come from LRCLIB (free, no key, community database). They are copyrighted, so they only feed the picker (`GET /api/v1/music/tracks/:id/lyrics`, people only, bots are refused, 20 a minute) and only the author's excerpt is stored with a post. A line of the excerpt counts as from LRCLIB (`source: "lrclib"`) when it is a line of the lyrics the server has for the track, else as typed by the author (`"author"`).
- **Old clients**: without `X-Client-Features: songs` a post or message with a song gets `🎵 Title — Artist <deezer link>` appended to its `content`, in responses and realtime events; push notifications say `🎵 Title — Artist` when there is no text.
- Deezer's [terms of use](https://developers.deezer.com/termsofuse) (non-commercial use, no local copies of its content, no on-demand streaming, no revenue from it) apply to your instance: read them before running songs for other people. To stay inside them the server keeps no copy or database of Deezer's content beyond the snapshot a post needs to draw its card (no cover files, no track table), and previews are never stored. The cards credit Deezer and link to the track.
- The server identifies itself to Deezer and LRCLIB as `social-instance/<version> (+PUBLIC_URL)` and sends them nothing else about its users.

## voice notes

Posts (replies and quotes too) and direct and group messages can be voice notes: a recording of up to an hour, with an optional caption but no images, GIF or poll. Recordings are uploaded first (`POST /api/v1/uploads/audio`, or in chunks while recording for long ones) and transcoded by the server with ffmpeg to mono AAC in M4A (48 kHz, 48 kbps, about 0.35 MB a minute), which every browser and phone plays: metadata is stripped, the loudness evened out, trailing silence trimmed, and a 64-bar waveform stored with the note so players can draw it before loading anything. Long recordings are processed in the background; a post or message sent meanwhile is published as soon as its voice note is ready. Voice notes of posts are public `/uploads/<uuid>.m4a` files, those of messages private `/dm-uploads/<uuid>.m4a` ones (like [message images](#message-images)); both are served with HTTP Range support, which iOS needs to play and seek. In direct messages the sender sees when the recipient has played a note. Bots may send voice notes too.

ffmpeg and ffprobe are in the Docker image (static builds, about 270MB). Running the app outside Docker without them turns voice notes off (`/api/v1/instance` says `"voice_notes": null` and uploads answer 503); set `FFMPEG_PATH` when ffmpeg isn't on `PATH`.

The mobile app records voice notes too: hold the mic in a chat (slide left to cancel, up to lock), or tap the mic in the composer. It asks for the microphone the first time. A locked recording goes on with the screen off or the app in the background, which on Android shows a "Recording audio" notification while it records. Unsent recordings stay on the phone as drafts of their chat or composer until they're sent or deleted.

## link previews

The first link to another site in a post shows a card with the page's title, description and image (its Open Graph tags). Readers' browsers never contact the linked site: the page and its image are downloaded once on the server side and cached for 7 days (1 day when it had no preview). The image (https only, up to 5MB) is re-encoded by the app to a small WebP (at most 1200px, first frame of an animation) and served from `/previews/<hash>.webp`, named after the image's URL so pages sharing one image store it once. A card nobody looked at for 30 days is dropped along with its image. Cards fetched before images were stored show no image until they're refreshed. `LINK_PREVIEWS` picks who downloads them:

- `local` (the default): the app does. Simple, but **every linked site sees your server's IP address**, and anyone can post a link to a site of their own to learn it. That's fine if the server's address isn't secret, and defeats the point if it's hidden behind Cloudflare or another proxy.
- `remote`: a [Cloudflare Worker](https://developers.cloudflare.com/workers/) does, so linked sites see a Cloudflare address. The worker is in `workers/link-preview` and runs on the free plan. It only downloads the image and hands over its bytes; the app decodes and re-encodes it. Redeploy the worker after upgrading: an older one has no `/image` endpoint, so cards just have no image until it's updated.
- `off`: no previews, and the app never contacts linked sites.

To use the worker (needs a Cloudflare account and [Bun](https://bun.sh)):

```sh
cd workers/link-preview
bun install
bunx wrangler login
bun run deploy                              # prints the worker's URL (https://link-preview.<you>.workers.dev)
openssl rand -hex 32                        # a new secret
bunx wrangler secret put LINK_PREVIEWS_SECRET   # paste it
```

Then set these in `.env` and restart with `docker compose up -d`:

```
LINK_PREVIEWS=remote
LINK_PREVIEWS_URL=https://link-preview.<you>.workers.dev
LINK_PREVIEWS_SECRET=<the same secret>
```

The app refuses to start with `LINK_PREVIEWS=remote` and no URL or secret. The worker answers only requests carrying the secret, so it can't be used as an open proxy. When it can't be reached (or refuses the secret), the app logs it, stops calling it for a minute and shows no previews for new links in the meantime; it never falls back to downloading the pages itself. Some sites refuse requests from Cloudflare's addresses, so a few links that have a preview with `local` may not have one with `remote`.

## group chats

_New group_ on the messages page starts a group chat with a name and the people you pick, up to 32 members. Groups show up in the conversation list next to direct messages, with the same unread badges, live updates and push notifications. Messages can have text and up to 5 images, and only their sender can delete them. Message images, in groups and direct messages, are only shown to the people in the conversation: someone who leaves or is removed from a group can't load its images any more (see [message images](#message-images)).

The group's info page (the group name at the top of the chat) lists its members. Anyone in the group can rename it and add people (newcomers see the history, but none of it is unread for them), and anyone can leave. Only the owner, its creator, can remove others; when the owner leaves, the longest standing member takes over, and when the last member leaves the group is deleted with its messages. You can't add someone you blocked or who blocked you. Bots can be added like anyone else: they read and write in the group through the bot API, and can leave it, but can't create groups or add, remove or rename. Muted users can't create, rename or write in groups.

Changes to a group show up in its chat as a line of their own ("Alice added Bob", "Bob renamed the group to …", "Alice left", "Bob is now the owner"). They never count as unread and send no push.

## replies, reactions and mentions in chats

In direct and group chats, swipe a message to the right to reply to it (like WhatsApp), or use the reply button that shows next to it on hover. The reply quotes the message it answers; tapping the quote jumps to it. Long press a message (or the smiley button on hover) for its menu: six quick reactions, reply, copy and delete. A double tap adds a ❤️. Everyone has one reaction per message, picking another replaces it and picking the same one again takes it back (or tap your own in the reactions list). Tapping the reactions under a message lists who reacted with what. Reactions update live and send no push. A reaction to your message marks the chat unread (it counts in the messages badge, and the chat shows the emoji, or a dot, instead of a number) until you open it, but the chat still opens where your unread messages begin, not at the message that got the reaction. The latest reaction you made, or one to your message, also moves the chat to the top of the list with a line like "Alice reacted ❤️ to …".

Typing `@` in a chat suggests people (the group's members in a group), and mentions link to the profile like in posts. In a group, a message that mentions you sends you a push even when you muted the group.

## typing and muting

In direct and group chats you see who is writing ("Alice is typing…", also in the conversation list). It goes only to the other people in the conversation, never to bots, and not between profiles that blocked each other.

_Mute_, at the top of a chat, silences that conversation for you only: no push notifications, and its unread messages stay out of the badge on the messages icon. In the conversation list a muted chat keeps its unread count, greyed out. _Unmute_ undoes it.

## accounts and identities

- **Settings:** `/settings` (avatar menu → _Settings_) has one tab per section, each with its own address: _Profile_ (`/settings/profile`: picture, name, username, bio, website of the profile in use), _Accounts_ (`/settings/accounts`: identities and the other signed in accounts), _Notifications_ (`/settings/notifications`: push for this browser), _Security_ (`/settings/security`: email, password, passkeys, sessions and personal access tokens) and _Developers_ (`/settings/developers`: bots). _Edit profile_ on your own profile opens the first one.
- **Switching accounts:** up to 5 accounts can be signed in on one browser. Use the avatar menu in the header to switch, and _Sign in to another account_ to add one.
- **Identities:** extra profiles that belong to an account and have no email or password (up to 10 per account). Create and delete them at `/settings/accounts` (avatar menu → _+ New identity / manage_; the old `/accounts` address redirects there). They post, like and get notifications on their own, and the owning account is never shown publicly. Deleting an identity also deletes its posts. An identity can be shared with up to 10 other accounts (_Share_ at `/settings/accounts`): they can switch to it and use it like you do, and get its notifications on their devices, but only the owner can delete it or change who it is shared with. They can give it back with _Leave_.
- **Passkeys:** optional. Add them at `/settings/security` (avatar menu → _Settings_ → _Security_) to sign in with a fingerprint, face, screen lock or security key instead of the password, which keeps working either way. Passkeys belong to the account, not its identities, and are bound to the hostname of `PUBLIC_URL`, so changing the domain invalidates them. The mobile app can add them and sign in with them too, see below.
- **Passkeys in the mobile app:** iOS and Android only let an app use a site's passkeys when the site vouches for it. The instance serves `/.well-known/apple-app-site-association` with `APPLE_APP_IDS` (default the official app, `A7DPA4RJ43.casa.giorgiovola.social`) and `/.well-known/assetlinks.json` with `ANDROID_APP_PACKAGE` and the SHA-256 fingerprints in `ANDROID_APP_FINGERPRINTS` (`keytool -list -v -keystore <keystore>`; for a debug build, `mobile/android/app/debug.keystore`). Android signs passkeys with an `android:apk-key-hash:` origin, which the server accepts for those fingerprints only. The app itself must list the domain in `ios.associatedDomains` (`webcredentials:<domain>` in `mobile/app.json`), so an iOS build only has passkeys for the domains it was built with. Apple and Google cache these files for up to a day.
- **Push in the mobile app:** the Android app gets push notifications straight from Firebase Cloud Messaging (FCM), with no other service in between. Set up once: create a Firebase project, add an Android app to it with the package `casa.giorgiovola.social` (or your `android.package`), put its `google-services.json` in `mobile/` (`android.googleServicesFile` in `mobile/app.json`; it only holds public identifiers) and build the app again. Then, under _Project settings → Service accounts_, generate a private key and set `FCM_SERVICE_ACCOUNT` to that JSON, on one line (`jq -c . key.json`). The app registers each signed-in account with `POST /api/v1/push/devices` and gets the same notifications as a browser, in two Android channels (_Messages_ and _Activity_) that can be silenced separately. _Settings → Notifications_ in the app turns push on or off for the phone (unregistering it from every account signed in there), shows whether notifications are allowed and opens each channel's Android settings; logging out also stops them.
- **Push in the iOS app:** the TestFlight (and App Store) build gets push notifications straight from Apple (APNs), with no Firebase. Set up once: in the [Apple Developer portal](https://developer.apple.com/account/resources), turn on **Push Notifications** for the App ID, make the App Store Connect profile again (a profile only has the capabilities the App ID had when it was made) and replace `IOS_PROVISIONING_PROFILE_BASE64` (README: TestFlight); then under _Keys_, create a key with **Apple Push Notifications service (APNs)** (Sandbox & Production), download its `.p8` (only once) and set `APNS_KEY` to its contents (one line with `\n` for the line breaks works too: `awk 'NF {printf "%s\\n", $0}' AuthKey_<id>.p8`) and `APNS_KEY_ID` to its Key ID. The server sends to the first app of `APPLE_APP_IDS` (`TEAMID.bundle.id`, the team the key belongs to). The app asks for the permission once signed in, registers each account like on Android, and _Settings → Notifications_ turns push on or off and opens the app's page in iOS's Settings. The AltStore build (`mobile-ios`, unsigned) has no push: AltStore signs with an Apple ID that can't use it.
- **Invite links in the mobile app:** the same files also let those apps open invite links (`/register?invite=…`): `applinks` for `/register` with an `invite` query in the Apple file, `delegate_permission/common.handle_all_urls` in `assetlinks.json`. The app lists the domain as `applinks:<domain>` in `ios.associatedDomains` and in an `android.intentFilters` entry (`autoVerify`, path prefix `/register`) in `mobile/app.json`, so like passkeys this needs a new native build for another domain, not an update over the air. On Android, app links only open the app with `ANDROID_APP_FINGERPRINTS` set.

## reading offline

Signed in, the web app (and the installed one) keeps what you read so you can open it again without a connection: the home feeds, profiles, posts and their threads, hashtag pages, search results and notifications you have already loaded, with their images and avatars. The service worker (`src/service-worker/index.ts`) does it:

- **API reads** of those pages are network first: a successful answer is saved, and served when the network can't be reached. Only `GET`s of the reading endpoints; never the realtime stream, sign-in, chats or settings. Copies are kept per profile (`X-Act-As`), so switching profiles never shows another one's.
- **Pages** (`/`, `/@user`, `/@user/123`, `/hashtag/…`, `/notifications`, `/search`) are network first too: the last HTML of each is kept, so a reload or a cold start of the installed app shows it offline. Other pages, or one never opened, show `/offline.html`, which links to the saved home page when there is one.
- **Images** from `/uploads/`, `/avatar/`, `/avatars/` and `/previews/` are cache first (they never change at the same address).

At most 400 API answers, 60 pages and 200 images, each for 7 days. Nothing is kept for signed-out visitors, and everything is deleted on logout and when another account signs in on the browser (`src/lib/offline.svelte.ts`, `src/lib/offlineCache.ts`). While offline the status pill says _You're offline. Showing saved posts._, pull to refresh does nothing, and anything that writes (posting, liking, following…) fails at once with _You're offline. Try again when you're back online._

## mobile app builds

GitHub Actions builds the Expo app in `mobile/` for sideloading: run **mobile-ios** or **mobile-android** by hand (Actions → the workflow → _Run workflow_), or push a `mobile-v*` tag (`git tag mobile-v1.0.0 && git push origin mobile-v1.0.0`) to run both and attach their files to that tag's GitHub release. Each run also keeps them as a workflow artifact (on the run's page, under _Artifacts_).

- **iOS:** `SocialGiorgiovolaCasa.ipa`, unsigned (`mobile/generate-ipa.sh`); AltStore signs it with your Apple ID when you install it. Its version comes from the tag, like Android's.
- **Android:** `SocialGiorgiovolaCasa.apk`, for 64-bit ARM (`arm64-v8a`: phones, not old 32-bit ones or x86 emulators), signed with the keystore in the repository secrets `ANDROID_KEYSTORE_BASE64` (`base64 -w0 release.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` (`mobile/plugins/android-release-signing.js` passes them to Gradle). Without them it is signed with the public debug keystore, which is fine for testing but lets anyone sign an update; Android only installs an update signed with the same key, so pick the keystore before handing the app out. The run's summary shows the certificate's SHA-256 fingerprint to put in `ANDROID_APP_FINGERPRINTS` for passkeys.

A tag build also lists its `.ipa` in the [AltStore source](https://faq.altstore.io/developers/make-a-source), `mobile/altstore.json`, which the workflow updates and commits to `main`. People [add the source to AltStore](https://social.giorgiovola.casa/altstore) (AltStore Classic) once, and AltStore then offers every newer version. GitHub drops `altstore://` links, so the README links to `/altstore` on the app, which redirects to `altstore://source?url=…`. Edit the names and descriptions in that file; a release only replaces the version and the permissions, which `mobile/altstore-source.js` reads from the `.ipa`, because AltStore refuses to install an app that doesn't match its source. It lists no entitlements, as the `.ipa` is unsigned: a signed build or one with entitlements would need them listed. A fork changes the repository in `expo.extra.updateRepo` (`mobile/app.json`), the texts and URLs in `mobile/altstore.json`, the source URL in `src/lib/altStore.ts` and the links in the README.

### TestFlight

**mobile-testflight** (by hand, or on a `mobile-v*` tag like the other two) builds the iOS app signed for the App Store and uploads it to App Store Connect, where it shows up in TestFlight once Apple has processed it (5–30 minutes). It uses only Xcode, no EAS or fastlane: `plugins/ios-release-signing.js` switches the Release build to manual signing with the certificate and profile from the secrets, and `xcodebuild -exportArchive` uploads it with an App Store Connect API key. Its version is the tag's (or `app.json`'s when run by hand), its build number the workflow's run number and attempt (`42.1`), so every upload gets a new one.

One-time setup, in the [Apple Developer portal](https://developer.apple.com/account/resources) and [App Store Connect](https://appstoreconnect.apple.com):

1. **Identifiers:** register the App ID `casa.giorgiovola.social` (`expo.ios.bundleIdentifier`) with the **Associated Domains** (passkeys and app links) and **Push Notifications** capabilities. A profile only has the capabilities the App ID had when it was made: after turning one on, make the profile again and replace its secret. The workflow turns push on for the build only when the profile has it, and warns otherwise; the server needs an APNs key too, see [push in the iOS app](#accounts-and-identities).
2. **Certificates:** create an **Apple Distribution** (or the older **iOS Distribution**) certificate (Keychain Access → Certificate Assistant → _Request a Certificate From a Certificate Authority_, saved to disk), download it, open it in Keychain Access and export it with its private key as a `.p12` with a password.
3. **Profiles:** create an **App Store Connect** distribution profile for that App ID and certificate, and download it.
4. **App Store Connect → Apps:** create the app with that bundle ID (any SKU). Under _TestFlight_, add an internal testing group with the testers; with _Automatic distribution_ on, they get every processed build.
5. **Users and Access → Integrations → App Store Connect API:** create a team key with the **App Manager** role and download the `.p8` (only once). Note its Key ID and the Issuer ID above the list.
6. Add the repository secrets:

| secret                            | value                                                           |
| --------------------------------- | --------------------------------------------------------------- |
| `IOS_DIST_CERT_P12_BASE64`        | `base64 -i distribution.p12`                                    |
| `IOS_DIST_CERT_PASSWORD`          | the `.p12`'s password                                           |
| `IOS_PROVISIONING_PROFILE_BASE64` | `base64 -i profile.mobileprovision`                             |
| `ASC_KEY_ID`                      | the API key's Key ID                                            |
| `ASC_ISSUER_ID`                   | the Issuer ID                                                   |
| `ASC_KEY_P8`                      | the contents of `AuthKey_<id>.p8`, with its `BEGIN`/`END` lines |

The certificate and the profile expire after a year: renew both and replace the three `IOS_*` secrets (a new certificate needs a new profile). `app.json` declares `ITSAppUsesNonExemptEncryption: false` (the app only uses HTTPS), so App Store Connect doesn't ask about export compliance for each build. Uploading the same version again is fine for TestFlight; for an App Store release, tag a new version. Passkeys and app links work in the TestFlight build because the server's `APPLE_APP_IDS` (default `A7DPA4RJ43.casa.giorgiovola.social`) matches its team and bundle ID; a fork with its own team changes both that and `expo.ios.appleTeamId`.

The install page (`/install`) links the AltStore source and both files of the latest release (`/releases/latest/download/…`), so mark only `mobile-v*` releases as _latest_.

The Android app updates itself from those releases: when it starts or comes back to the foreground (at most every 6 hours), it looks for the newest `mobile-v*` release on GitHub (`expo.extra.updateRepo` in `mobile/app.json`) with a `SocialGiorgiovolaCasa.apk`, and when that is newer than its own version it offers to download it and opens Android's installer (which asks once to allow installs from the app). The download runs out of the way: a ring around the avatar in the tab bar fills up and the profile menu shows it, and a card asks to install once it is done. _Settings_ shows the installed version and can check for an update right away. A tag build takes its version from the tag (`mobile-v1.2.3` → `1.2.3`, `versionCode` 10203), so tag releases with increasing versions; a build run by hand keeps the version in `app.json` and is offered the latest release. Android only installs an update signed with the same key as the installed app.

The mobile app also reads offline: the home feeds, profiles, posts and their threads, hashtag pages and notifications it has shown are kept on the phone (`mobile/src/lib/offline.ts`: the first 60 items of each list, at most 200 lists, each for 7 days, per account and profile, in the app's cache folder) with the images it has loaded (expo-image's disk cache). When the server can't be reached, those screens show what was kept under an _Offline — showing saved posts_ line, scrolling stops at the end of it, pull to refresh keeps it, and they reload by themselves once the connection (the realtime stream) is back or the app returns to the foreground. Writes aren't queued: they fail with _You're offline_. Signing out of an account deletes what was kept for it, and of the last one also the image cache.

### building the android app locally

You need bun, JDK 17 (what CI uses; newer JDKs such as Android Studio's bundled one may not work with Gradle) and the Android SDK with the NDK (Android Studio installs both). Then, the same steps as `mobile-android.yml`:

```
cd mobile
bun install --frozen-lockfile
bunx expo prebuild --platform android --clean
cd android
# JAVA_HOME = a JDK 17, ANDROID_HOME = the SDK (Windows: %LOCALAPPDATA%\Android\Sdk)
ORG_GRADLE_PROJECT_reactNativeArchitectures=arm64-v8a ./gradlew assembleRelease   # gradlew.bat on Windows
```

The `.apk` is `mobile/android/app/build/outputs/apk/release/app-release.apk` (about 8 minutes the first time). Without the `SGC_RELEASE_*` Gradle properties it is signed with the debug keystore, so a phone that has a release build must uninstall it first, and passkeys only work if its fingerprint (`apksigner verify --print-certs`) is in the server's `ANDROID_APP_FINGERPRINTS`. To sign with the release key, set `ORG_GRADLE_PROJECT_SGC_RELEASE_STORE_FILE`, `…_STORE_PASSWORD`, `…_KEY_ALIAS` and `…_KEY_PASSWORD` like the workflow does.

**Windows:** the native (C++) steps fail with `ninja: error: manifest 'build.ninja' still dirty after 100 tries` or `ninja: error: mkdir(…): No such file or directory` when paths pass 260 characters, which a checkout in a deep folder (such as a worktree under your user folder) does. The ninja bundled with the SDK's CMake (1.10) can't use long paths, even with `LongPathsEnabled` set. Two things fix it, both needed for a deep checkout:

1. Build from a short folder: copy `mobile/` there (with `node_modules`, without `android/`), for example `robocopy mobile C:\sgcb /E /XD %CD%\mobile\android %CD%\mobile\build .cxx`, and run the steps above in it. `subst` doesn't help: Expo's autolinking resolves the real paths.
2. Even then, a codegen folder of the app is longer than Windows allows, so use a ninja that supports long paths (1.12 or later): install a newer CMake (`sdkmanager "cmake;3.31.4"`), replace its `bin\ninja.exe` with [ninja 1.12.1](https://github.com/ninja-build/ninja/releases/tag/v1.12.1) (`ninja-win.zip`), and point the build at it with `cmake.dir=C:/Users/<you>/AppData/Local/Android/Sdk/cmake/3.31.4` in `android/local.properties`. Delete the `.cxx` folders (`android/app/.cxx`, `node_modules/**/android/.cxx`) from a failed build before trying again.

## bots

Create bots at `/settings/developers` (up to 5 per account), or with `POST /api/v1/me/bots`. A bot is a profile with a "bot" badge, driven only through the bot API (or the v1 API with its token): you can't switch to it, and it sends no push notifications to its owner. Its token is shown once when the bot is created. _New token_ replaces it and the old one stops working right away. Bans and mutes follow the owning account, like for identities, and deleting a bot deletes its posts.

A complete guide meant to be handed to an AI agent (or read by a person) is served at `/api.txt`, and the same API is documented for developers at `/developers`. Owners can also edit a bot's picture, name, username, bio and website from _Settings_ → _Developers_ → _Edit_.

Every request sends `Authorization: Bearer <token>` and gets JSON back. Errors come back as `{ "error": "…" }`. A bot can make 120 requests a minute, with lower limits on writes: 20 posts, 70 messages (direct and group), 60 message reactions, 60 likes, 30 poll votes, 30 regiorgios and 30 follows a minute, and 10 profile edits an hour.

| method           | path                                               |                                                                                                                                                                                                                                               |
| ---------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`            | `/api/bot/me`                                      | the bot's profile and follow counts                                                                                                                                                                                                           |
| `PATCH`          | `/api/bot/me`                                      | edit the bot's profile: any of `{ "name", "username", "bio", "website" }`                                                                                                                                                                     |
| `PUT` / `DELETE` | `/api/bot/me/avatar`                               | set the picture (the raw image as the body, with its `Content-Type`) / remove it                                                                                                                                                              |
| `POST`           | `/api/bot/posts`                                   | post `{ "content": "…" }`, reply with `{ "content": "…", "reply_to": 12 }`, or quote with `{ "content": "…", "quote_of": 12 }` (text only, max 2000 characters); add `"poll": { "options": ["a", "b"], "duration_minutes": 1440 }` for a poll |
| `GET` / `DELETE` | `/api/bot/posts/:id`                               | read a post / delete one of the bot's own posts                                                                                                                                                                                               |
| `PUT` / `DELETE` | `/api/bot/posts/:id/like`                          | like / unlike (both are idempotent)                                                                                                                                                                                                           |
| `PUT` / `DELETE` | `/api/bot/posts/:id/regiorg`                       | regiorgio / undo the regiorgio (both are idempotent)                                                                                                                                                                                          |
| `PUT`            | `/api/bot/posts/:id/vote`                          | vote in the post's poll with `{ "option": 0 }` (the index of the option; voting again moves the vote until the poll ends)                                                                                                                     |
| `GET`            | `/api/bot/users/:username`                         | a profile, and whether the bot follows it                                                                                                                                                                                                     |
| `PUT` / `DELETE` | `/api/bot/users/:username/follow`                  | follow / unfollow                                                                                                                                                                                                                             |
| `GET`            | `/api/bot/mentions`                                | posts that mention the bot or reply to its posts                                                                                                                                                                                              |
| `GET`            | `/api/bot/feed`                                    | posts and replies by the profiles the bot follows                                                                                                                                                                                             |
| `GET`            | `/api/bot/stream`                                  | server-sent events: `mention`, `post` (from a followed profile), `message` (a received DM) and `group_message` (in one of its groups), each with the post or message as data; at most 10 open per bot                                         |
| `GET`            | `/api/bot/conversations`                           | the bot's conversations, with a preview and the unread count of each                                                                                                                                                                          |
| `GET`            | `/api/bot/messages`                                | direct messages the bot received, oldest first (`?after=<id>&limit=`)                                                                                                                                                                         |
| `GET` / `POST`   | `/api/bot/messages/:username`                      | the conversation with a user (`?after=<id>&limit=`) / send a message `{ "content": "…", "reply_to": <message id>? }` (text only, max 2000 characters)                                                                                         |
| `POST`           | `/api/bot/messages/:username/read`                 | mark what that user sent as read                                                                                                                                                                                                              |
| `DELETE`         | `/api/bot/message/:id`                             | delete one of the bot's own messages                                                                                                                                                                                                          |
| `PUT` / `DELETE` | `/api/bot/message/:id/reaction`                    | react to a message of one of the bot's conversations `{ "emoji": "👍" }` (one per profile, replaces the previous one) / remove the reaction                                                                                                   |
| `PUT` / `DELETE` | `/api/bot/users/:username/block`                   | block / unblock (no messages either way)                                                                                                                                                                                                      |
| GET              | `/api/bot/groups`                                  | the group chats the bot was added to, with a preview and the unread count of each                                                                                                                                                             |
| GET              | `/api/bot/groups/:id`                              | a group's name, owner and members                                                                                                                                                                                                             |
| GET / POST       | `/api/bot/groups/:id/messages`                     | the group's messages and events (`?after=<id>&limit=`) / send a message `{ "content": "…", "reply_to": <message id>? }`                                                                                                                       |
| DELETE           | `/api/bot/groups/:id/messages/:messageId`          | delete one of the bot's own messages in the group                                                                                                                                                                                             |
| PUT / DELETE     | `/api/bot/groups/:id/messages/:messageId/reaction` | react to a group message `{ "emoji": "👍" }` / remove the reaction                                                                                                                                                                            |
| POST             | `/api/bot/groups/:id/read`                         | mark the group as read                                                                                                                                                                                                                        |
| POST             | `/api/bot/groups/:id/leave`                        | leave the group                                                                                                                                                                                                                               |

`mentions` and `feed` return posts oldest first. `?limit=` is 1–100 (default 20). Without `?after=` you get the most recent ones. Pass the id of the last post you handled as `?after=<id>` to get only newer ones, for example to catch up after the stream disconnects.

```
curl -H "Authorization: Bearer $TOKEN" https://example.com/api/bot/mentions?after=120
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"content":"hello!","reply_to":121}' https://example.com/api/bot/posts
curl -N -H "Authorization: Bearer $TOKEN" https://example.com/api/bot/stream
```

## API (v1)

Everything the web UI does is a documented JSON API under `/api/v1`, and the web UI is itself a client of it, so you can build a mobile app, a CLI or another front end on it. The full reference (bodies, responses, limits, errors, server-sent events and curl examples) is Part 1 of `/api.txt`; `/developers` lists the endpoints too.

- **Auth:** `POST /api/v1/auth/login` with `{ "username", "password" }` answers a bearer token (`sgu_…`, valid until 90 days without use; browser sessions likewise last until 30 days without use). Personal access tokens can be created in `/settings/security` → _Sessions and API tokens_ or with `POST /api/v1/auth/tokens`. Bot tokens (`sgc_…`) work too. Send `Authorization: Bearer <token>`; the web UI uses its session cookie instead, which is ignored on requests from other origins. Only hashes of tokens are stored, and every session and token can be listed and revoked.
- **Identities:** a token acts as one profile at a time; `POST /api/v1/auth/switch` with `{ "username" }` moves it to the account or one of its identities.
- **Conventions:** JSON in and out, errors are `{ "error": "…" }`, lists are `{ "items": [...], "next_cursor": "…" | null }` with `?limit=` and `?cursor=`. Send `Content-Type: application/json` on every write, even without a body, and upload images as the raw request body: SvelteKit refuses body-less and form writes that don't come from the site. CORS is open (`*`, no credentials). `X-Act-As: <username>` makes one request act as another profile of the account (an identity it owns or one shared with it, or the account itself) without switching: 403 `Can't act as @x` for any other, 400 for bot tokens, the session is never changed.
- **Message images:** images of direct and group messages are private. New ones are `/dm-uploads/<uuid>.webp` paths (older messages keep `/uploads/…` paths, protected the same way); fetching one needs the same cookie or `Authorization: Bearer` token (`sgu_…` or `sgc_…`) as reading the conversation, and answers 404 to anyone else (401 when the token is invalid). Post images ignore the token, even an invalid one. See [message images](#message-images).
- **Image sizes:** posts, quoted and linked posts, and direct and group messages carry `image_sizes` next to `images`: `[{ "width", "height" }]` in px, in the same order, so clients can reserve an image's space before it loads. It is `null` for images uploaded before sizes were saved (measure those once loaded); `scripts/backfill-image-sizes.ts` fills it in for them.
- **Client features:** clients send `X-Client-Features: voice-notes` (a comma-separated list; `?features=voice-notes` on event streams, which can't set headers) when they play voice notes. Without it, every post and message with a voice note gets a line in `content` after its caption (`🎤 Voice message (0:42). Update the app to listen: <post link>`; messages without the link), in responses (bot API too) and per stream, so older app builds and clients that predate voice notes don't show an empty post. Nothing is stored, `audio` is still sent, and an edit that sends the line back has it removed. The web UI and the app send the header (the session cookie counts as it too).
- **Compatibility:** v1 only changes additively; the original bot API under `/api/bot` (below) keeps working unchanged.

**Instance and signing in**

| method   | path                            | who       |                                                                                      |
| -------- | ------------------------------- | --------- | ------------------------------------------------------------------------------------ |
| `GET`    | `/api/v1/instance`              | public    | message of the day, whether an invite is needed or members only, limits, GIFs, songs |
| `POST`   | `/api/v1/auth/login`            | public    | `{ username, password, client_name? }` → a `sgu_…` bearer token and `me`             |
| `POST`   | `/api/v1/auth/register`         | public    | `{ invite_code, email, name, username, password }` → a token, like login             |
| `GET`    | `/api/v1/invites/:code`         | public    | whether an invite code works, and who it is from (404 when it doesn't)               |
| `GET`    | `/api/v1/invites/:code/avatar`  | public    | the inviter's picture while the code works, even on a members-only instance          |
| `POST`   | `/api/v1/auth/passkeys/options` | public    | start a passkey sign-in: WebAuthn options and a `challenge_id`                       |
| `POST`   | `/api/v1/auth/passkeys/login`   | public    | `{ challenge_id, response }` → a token, like login                                   |
| `POST`   | `/api/v1/auth/logout`           | signed in | revoke the token in use                                                              |
| `GET`    | `/api/v1/auth/sessions`         | account   | browser sessions, app tokens and personal access tokens                              |
| `DELETE` | `/api/v1/auth/sessions/:id`     | account   | revoke one of them                                                                   |
| `POST`   | `/api/v1/auth/tokens`           | account   | `{ name, current_password, expires_in_days? }` → a personal access token             |
| `GET`    | `/api/v1/auth/accounts`         | account   | the account with its identities and unread counts                                    |
| `POST`   | `/api/v1/auth/switch`           | account   | `{ username }`: act as the account or one of its identities                          |

**You**

| method                    | path                                              | who       |                                                                                                        |
| ------------------------- | ------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------ |
| `GET`                     | `/api/v1/me`                                      | signed in | the profile in use, its account, role, mute state, unread counts and invites                           |
| `PATCH`                   | `/api/v1/me`                                      | signed in | any of `{ name, username, bio, website, email, profile_song }`; new email: `current_password`          |
| `PUT` / `DELETE`          | `/api/v1/me/avatar`                               | signed in | set the picture (raw image body) / remove it                                                           |
| `PUT`                     | `/api/v1/me/password`                             | account   | `{ current_password, password }`; signs out every other session                                        |
| `GET`                     | `/api/v1/me/following`                            | signed in | usernames you follow                                                                                   |
| `GET` / `POST`            | `/api/v1/me/gifs/favorites`                       | signed in | your favorite GIFs, newest first / save one `{ gif }`                                                  |
| `DELETE`                  | `/api/v1/me/gifs/favorites/:slug`                 | signed in | remove a favorite GIF                                                                                  |
| `GET`                     | `/api/v1/me/passkeys`                             | account   | your passkeys                                                                                          |
| `POST`                    | `/api/v1/me/passkeys/options`                     | account   | `{ current_password }`: start registering a passkey                                                    |
| `POST`                    | `/api/v1/me/passkeys`                             | account   | `{ challenge_id, name?, response }`: finish registering it                                             |
| `PATCH` / `DELETE`        | `/api/v1/me/passkeys/:id`                         | account   | rename `{ name }` / delete a passkey                                                                   |
| `GET` / `POST`            | `/api/v1/me/identities`                           | account   | your identities and the ones shared with you / create one `{ name, username }`                         |
| `DELETE`                  | `/api/v1/me/identities/:username`                 | account   | delete an identity with its posts                                                                      |
| `POST`                    | `/api/v1/me/identities/:username/members`         | account   | share it with an account `{ username }`                                                                |
| `DELETE`                  | `/api/v1/me/identities/:username/members/:member` | account   | stop sharing it                                                                                        |
| `POST`                    | `/api/v1/me/identities/:username/leave`           | account   | give back an identity shared with you                                                                  |
| `GET` / `POST`            | `/api/v1/me/bots`                                 | account   | your bots / create one `{ name, username }` (token shown once)                                         |
| `GET` / `POST`            | `/api/v1/me/invites`                              | account   | your invites (held, out, available) and codes / turn one into a code `{ note? }`                       |
| `DELETE`                  | `/api/v1/me/invites/:id`                          | account   | revoke a pending code; the invite comes back                                                           |
| `PATCH` / `DELETE`        | `/api/v1/me/bots/:username`                       | account   | edit a bot `{ name, username, bio, website, profile_song }` / delete it                                |
| `PUT` / `DELETE`          | `/api/v1/me/bots/:username/avatar`                | account   | set / remove a bot's picture                                                                           |
| `POST`                    | `/api/v1/me/bots/:username/token`                 | account   | a new token for the bot, the old one stops working                                                     |
| `GET` / `POST` / `DELETE` | `/api/v1/push`                                    | account   | VAPID key / save `{ endpoint, keys }` / remove `{ endpoint }` a web push subscription                  |
| `POST` / `DELETE`         | `/api/v1/push/devices`                            | account   | register `{ platform: "android" \| "ios", token }` / remove `{ token }` a phone of the app (FCM, APNs) |

**Timeline and posts**

| method                     | path                                           | who                               |                                                                                                                          |
| -------------------------- | ---------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET`                      | `/api/v1/timeline?feed=all\|following`         | public / signed in                | the home timeline (following brings in regiorgs; all says who regiorged)                                                 |
| `GET`                      | `/api/v1/timeline/pinned`                      | public                            | posts staff pinned above the timeline                                                                                    |
| `POST`                     | `/api/v1/posts`                                | not muted                         | `{ content, uploads?, gif?, audio?, song?, reply_to?, quote_of?, poll? }` (202 while its voice note is still processing) |
| `GET` / `PATCH` / `DELETE` | `/api/v1/posts/:id`                            | public / author / author or staff | read / edit the text `{ content }` (new mentions notify) / delete                                                        |
| `GET`                      | `/api/v1/posts/:id/image`                      | public                            | shareable PNG card of the post with the SGC logo and branding (songs and lyric cards included)                           |
| `GET`                      | `/api/v1/posts/:id/replies`                    | public                            | replies, ratioing ones first                                                                                             |
| `GET`                      | `/api/v1/posts/:id/ancestors`                  | public                            | the thread above a reply, root first (`?limit=` up to 50)                                                                |
| `GET`                      | `/api/v1/posts/:id/viewers`                    | account                           | for each of your profiles: liked, regiorged, follows the author (404 when you can't see the post)                        |
| `GET`                      | `/api/v1/posts/:id/likes`                      | public                            | who liked it                                                                                                             |
| `GET`                      | `/api/v1/posts/:id/regiorgs`                   | public                            | who regiorged it                                                                                                         |
| `GET`                      | `/api/v1/posts/:id/quotes`                     | public                            | quotes of it                                                                                                             |
| `PUT` / `DELETE`           | `/api/v1/posts/:id/like`                       | signed in                         | like / unlike                                                                                                            |
| `PUT` / `DELETE`           | `/api/v1/posts/:id/regiorg`                    | signed in                         | regiorgio / undo                                                                                                         |
| `PUT`                      | `/api/v1/posts/:id/vote`                       | signed in                         | vote `{ option }`                                                                                                        |
| `PUT` / `DELETE`           | `/api/v1/posts/:id/pin`                        | author                            | pin to / unpin from your profile                                                                                         |
| `PUT` / `DELETE`           | `/api/v1/posts/:id/timeline-pin`               | staff                             | pin above / unpin from the home timeline                                                                                 |
| `POST`                     | `/api/v1/posts/:id/seen`                       | signed in                         | mark its mention, reply, quote and ratio notifications read                                                              |
| `POST`                     | `/api/v1/uploads`                              | not muted                         | upload an image (raw body) for a post or message → `{ id }`                                                              |
| `DELETE`                   | `/api/v1/uploads/:id`                          | signed in                         | drop an unused upload (an image, a voice note or its session)                                                            |
| `POST`                     | `/api/v1/uploads/audio`                        | not muted (bots too)              | upload a voice note (raw body, up to an hour) → `{ id, status, duration_ms, waveform }`                                  |
| `POST`                     | `/api/v1/uploads/audio/sessions`               | not muted (bots too)              | open a chunked voice note upload                                                                                         |
| `PUT`                      | `/api/v1/uploads/audio/sessions/:id/chunks/:n` | uploader                          | chunk `n` (raw bytes, up to 5 MB), idempotent                                                                            |
| `POST`                     | `/api/v1/uploads/audio/sessions/:id/complete`  | uploader                          | `{ chunks }`: join and process them                                                                                      |
| `GET`                      | `/api/v1/uploads/audio/:id`                    | uploader                          | status: receiving, processing, ready, failed or sent                                                                     |

**People, search and notifications**

| method           | path                                                         | who                |                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`            | `/api/v1/users/:username`                                    | public             | profile, counts, relationship, blocks, pinned post id                                                                                                                                  |
| `GET`            | `/api/v1/users/:username/card`                               | public             | the hover card                                                                                                                                                                         |
| `GET`            | `/api/v1/users/:username/posts?tab=posts\|replies\|regiorgs` | public             | a profile's posts, its replies or the posts it regiorged                                                                                                                               |
| `GET`            | `/api/v1/users/:username/pinned`                             | public             | its pinned post                                                                                                                                                                        |
| `GET`            | `/api/v1/users/:username/followers`                          | public             | followers                                                                                                                                                                              |
| `GET`            | `/api/v1/users/:username/following`                          | public             | who it follows                                                                                                                                                                         |
| `GET`            | `/api/v1/users/:username/followers/known`                    | signed in          | its followers you follow too                                                                                                                                                           |
| `PUT` / `DELETE` | `/api/v1/users/:username/follow`                             | signed in          | follow / unfollow (removes the follow notification)                                                                                                                                    |
| `PUT` / `DELETE` | `/api/v1/users/:username/block`                              | signed in          | block / unblock (no messages or new notifications)                                                                                                                                     |
| `GET`            | `/api/v1/search?q=`                                          | signed in          | users and hashtags                                                                                                                                                                     |
| `GET`            | `/api/v1/search/posts?q=&user=`                              | signed in          | posts and replies containing `q` (3+ characters), newest first; `user` keeps to one profile (60 a minute)                                                                              |
| `GET`            | `/api/v1/search/users?q=`                                    | signed in          | username / name prefix, for mention pickers                                                                                                                                            |
| `GET`            | `/api/v1/hashtags/:tag`                                      | public             | a hashtag and its post count                                                                                                                                                           |
| `GET`            | `/api/v1/hashtags/:tag/posts`                                | public             | posts with it                                                                                                                                                                          |
| `GET`            | `/api/v1/notifications`                                      | signed in          | your notifications (read ones are kept for 6 months)                                                                                                                                   |
| `GET`            | `/api/v1/notifications/grouped`                              | signed in          | your notifications, likes/regiorgs/follows grouped (`?profiles=all`: every profile of your account, merged by post, with `recipients`; `?unread=1`: only groups with something unread) |
| `POST`           | `/api/v1/notifications/groups/:key/read`                     | signed in          | mark a group read (`?profiles=all` takes the keys of that mode)                                                                                                                        |
| `GET`            | `/api/v1/notifications/unread`                               | signed in          | unread notifications, messages and reactions (`?profiles=all` adds `total` and per-profile counts)                                                                                     |
| `POST`           | `/api/v1/notifications/read`                                 | signed in          | mark all read (`?profiles=all`: every profile of your account)                                                                                                                         |
| `POST`           | `/api/v1/notifications/seen`                                 | signed in          | `{ posts, engagement, followers, invites }`: what was seen is read for all the account's profiles → `{ read }`, 120 a minute                                                           |
| `POST`           | `/api/v1/notifications/stale`                                | account (not bots) | `{ tags }`: which push tags have nothing unread left → `{ stale }`, 60 a minute                                                                                                        |
| `POST`           | `/api/v1/notifications/:id/read`                             | signed in          | mark one read                                                                                                                                                                          |

Read notifications are deleted by an hourly sweep once they are 6 months old. Unread ones are kept until they are read.

**Messages and groups**

| method             | path                                                    | who                   |                                                                                                            |
| ------------------ | ------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `GET`              | `/api/v1/conversations`                                 | signed in             | direct conversations and groups, with unread messages and reactions                                        |
| `GET`              | `/api/v1/share-targets`                                 | signed in             | where a post can be shared                                                                                 |
| `GET`              | `/api/v1/conversations/:username`                       | signed in             | peer, blocks, mute state and first unread message                                                          |
| `GET` / `POST`     | `/api/v1/conversations/:username/messages`              | signed in / not muted | messages, oldest first (`cursor` for older) / send `{ content, uploads?, gif?, audio?, song?, reply_to? }` |
| `POST`             | `/api/v1/conversations/:username/messages/:id/played`   | recipient             | mark a voice note you received as played (idempotent)                                                      |
| `PATCH` / `DELETE` | `/api/v1/conversations/:username/messages/:id`          | sender                | edit your message `{ content }` (within an hour) / delete it                                               |
| `PUT` / `DELETE`   | `/api/v1/conversations/:username/messages/:id/reaction` | signed in             | react `{ emoji }` / remove it                                                                              |
| `POST`             | `/api/v1/conversations/:username/read`                  | signed in             | mark messages and reactions to yours read                                                                  |
| `PUT` / `DELETE`   | `/api/v1/conversations/:username/mute`                  | signed in             | mute / unmute                                                                                              |
| `POST`             | `/api/v1/conversations/:username/typing`                | signed in             | typing indicator; `{ action: "recording" }` while recording a voice note                                   |
| `GET` / `POST`     | `/api/v1/groups`                                        | signed in / not muted | your groups / create `{ name, members }`                                                                   |
| `GET` / `PATCH`    | `/api/v1/groups/:id`                                    | member                | name, owner, members, first unread message / rename `{ name }`                                             |
| `GET` / `POST`     | `/api/v1/groups/:id/messages`                           | member                | messages and events / send, like direct messages                                                           |
| `PATCH` / `DELETE` | `/api/v1/groups/:id/messages/:messageId`                | sender                | edit your message `{ content }` (within an hour) / delete it                                               |
| `PUT` / `DELETE`   | `/api/v1/groups/:id/messages/:messageId/reaction`       | member                | react / remove it                                                                                          |
| `POST`             | `/api/v1/groups/:id/read`                               | member                | mark messages and reactions to yours read                                                                  |
| `PUT` / `DELETE`   | `/api/v1/groups/:id/mute`                               | member                | mute / unmute                                                                                              |
| `POST`             | `/api/v1/groups/:id/members`                            | member                | add `{ usernames }`                                                                                        |
| `DELETE`           | `/api/v1/groups/:id/members/:username`                  | owner (or yourself)   | remove someone, or leave                                                                                   |
| `POST`             | `/api/v1/groups/:id/leave`                              | member                | leave                                                                                                      |
| `POST`             | `/api/v1/groups/:id/typing`                             | member                | typing indicator; `{ action: "recording" }` while recording a voice note                                   |
| `GET`              | `/dm-uploads/:file`                                     | in the conversation   | a message image or voice note (private caching, HTTP Range); 404 missing or not yours, 401 invalid token   |
| `GET`              | `/previews/:file`                                       | anyone                | a link preview image (the `image` of a `link_preview`), WebP, immutable                                    |

**Songs**

| method | path                                | who                 |                                                                                                      |
| ------ | ----------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/music/search?q=&limit=`    | signed in           | search Deezer for tracks: `{ items, next_cursor }`, 30 a minute                                      |
| `GET`  | `/api/v1/music/tracks/:id`          | signed in           | one track by Deezer id                                                                               |
| `GET`  | `/api/v1/music/tracks/resolve?url=` | signed in           | the track a deezer.com / link.deezer.com link points to (posts and messages also return `link_song`) |
| `GET`  | `/api/v1/music/tracks/:id/preview`  | anyone who can read | 302 to a fresh 30 second MP3 preview (signed URLs expire in ~15 minutes); 404 when it has none       |
| `GET`  | `/api/v1/music/tracks/:id/lyrics`   | signed in, not bots | the lyrics LRCLIB has, for the picker only: `{ plain, synced }`; 20 a minute                         |

**Moderation and realtime**

| method           | path                                           | who                |                                                                                                                                         |
| ---------------- | ---------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`           | `/api/v1/reports`                              | signed in          | report a post `{ post_id, category, details? }` or a profile `{ username, category, details? }` to the staff; 10 an hour                |
| `GET`            | `/api/v1/admin/overview`                       | staff              | counts: open reports, banned, muted, new accounts…                                                                                      |
| `GET`            | `/api/v1/admin/reports?status=&username=`      | staff              | reports (open by default) with the post, reporter and account                                                                           |
| `PATCH`          | `/api/v1/admin/reports/:id`                    | staff              | resolve / dismiss / reopen `{ status, note?, related? }`                                                                                |
| `GET`            | `/api/v1/admin/users?q=&filter=`               | staff              | accounts (filter: reported, banned, muted, staff) with their identities and what you may do                                             |
| `GET`            | `/api/v1/admin/users/:username`                | staff              | one account: state, identities, counts                                                                                                  |
| `PUT` / `DELETE` | `/api/v1/admin/users/:username/ban`            | staff              | ban `{ reason?, duration? }` (seconds, null for good) / unban                                                                           |
| `PUT` / `DELETE` | `/api/v1/admin/users/:username/mute`           | staff              | mute `{ reason?, duration? }` / unmute                                                                                                  |
| `POST`           | `/api/v1/admin/users/:username/notes`          | staff              | leave a note for the staff `{ note }`                                                                                                   |
| `PUT`            | `/api/v1/admin/users/:username/role`           | admin              | `{ role: "mod" \| "user" }`                                                                                                             |
| `PUT`            | `/api/v1/admin/users/:username/password`       | admin              | `{ password }`, signs them out                                                                                                          |
| `GET`            | `/api/v1/admin/log?username=&actor=&action=`   | staff              | the moderation log, newest first                                                                                                        |
| `GET` / `PUT`    | `/api/v1/admin/motd`                           | admin              | message of the day / set `{ motd }`                                                                                                     |
| `GET` / `PUT`    | `/api/v1/admin/identity-limit`                 | staff / admin      | identities an account may own / set it `{ max_identities }` (admin)                                                                     |
| `GET` / `DELETE` | `/api/v1/admin/groups/:id`                     | admin              | any group chat (name, owner, members, message count) / delete it for everyone `{ reason? }`                                             |
| `GET` / `POST`   | `/api/v1/admin/invites?status=&username=`      | admin              | every invite code / create codes of your own `{ note?, count?, days? }`                                                                 |
| `DELETE`         | `/api/v1/admin/invites/:id`                    | admin              | revoke any pending code                                                                                                                 |
| `GET`            | `/api/v1/admin/invites/summary`                | admin              | invites held, available, out as codes and used, and who holds them                                                                      |
| `POST`           | `/api/v1/admin/invites/grant`                  | admin              | give every account that isn't banned `{ count }` more invites                                                                           |
| `PUT`            | `/api/v1/admin/users/:username/invites`        | admin              | set how many invites an account holds `{ invites }`                                                                                     |
| `PUT`            | `/api/v1/admin/users/:username/identity-limit` | staff              | give an account its own identity limit `{ max_identities }`, null to follow the instance                                                |
| `GET`            | `/api/v1/stream`                               | public / signed in | server-sent events: posts, counts, notifications, messages, typing, `version` on connect, `ping` every 8 s; at most 30 open per account |
| `GET`            | `/api/v1/stream/bot`                           | bot                | the bot stream (same as /api/bot/stream)                                                                                                |

## message images

Images attached to direct and group messages are stored apart from post images (the `dm-uploads` volume, or `dm/` in a bucket) and served from `/dm-uploads/<uuid>.webp`, only to the people in the conversation: the sender and recipient of a direct message, or the current members of a group. Any profile you are signed in as counts (every account on the browser, the identities they can act as, or a bot through its token), so images in an open chat keep loading after switching profiles. Anyone else, signed in or not, gets the same 404 as for a missing file. The responses are `Cache-Control: private, max-age=3600`, so browsers keep them for an hour and shared caches (Cloudflare) not at all. Apps and bots fetch them with their `Authorization: Bearer` token. An invalid (revoked, expired or unknown) token gets a 401 for a message image, like the API; post images under `/uploads/` ignore the header and load whatever token is sent.

Images of messages sent before this keep their `/uploads/…` paths and get the same check. They used to be served publicly and cached as immutable, so purge those URLs from a cache in front of the app (such as Cloudflare) once after upgrading: `scripts/migrate-assets.ts --purge-only` lists and purges them (see [moving existing assets to the bucket](#moving-existing-assets-to-the-bucket)).

This keeps out people who were never in the conversation, or no longer are. Anyone who could see an image can still keep a copy.

The `dm-uploads` volume isn't in `scripts/backup.sh` yet.

## moderation

There are three roles: users, mods and admins.

- **Mods** work from the panel at `/admin`: they handle reports, delete posts and replies, ban and mute users (for an hour up to 30 days, or for good), lift bans and mutes and change how many identities an account may own (from its case page). Banned users are signed out and can't sign in; muted users can't post, reply or send messages. Bans and mutes apply to the whole account, identities included: a muted owner's shared identities are muted for everyone using them, and a banned owner's ones stop working. Temporary ones are lifted by themselves within a minute of their end.
- **Admins** can do everything a mod can, and also reset passwords, make users mods (or remove them), hand out invites, set the message of the day and the identity limit for everyone (10 by default).
- Staff only act on people ranked below them: mods on users, admins on users and mods. Nobody moderates themselves.

The panel has five parts:

- **Reports**: what people reported (from a post's share menu, or the flag button on a profile), newest first. Reports of the same post or profile are counted together and can be resolved or dismissed at once, with a note. Deleting a reported post resolves its reports; the report keeps a copy of the text.
- **Accounts**: every account, searchable (identities and bots find their owner), filtered by reported, banned, muted or staff. Each opens a case page with the account's state, counts, actions, staff notes, history, the reports against it and its identities. Profiles have a short version of it with a link to the case.
- **Log**: everything staff did and every ban or mute that ran out, filterable by account, staff member and action.
- **Invites** (admins): how many invites there are, giving everyone more, links of your own and every code with who made and used it (see [invites](#invites)).
- **Settings** (admins): the message of the day and the identity limit.

The sidebar shows the number of open reports next to Moderation.

Admins are created from the command line, so there is always a way in:

```
bun admin.ts <username>             # make an account an admin
bun admin.ts <username> --revoke    # back to a regular user
bun admin.ts --invite               # print an invite link (a code of no one's, expires in 14 days)
docker compose exec web bun admin.ts <username>
```

## invites

Signing up needs an invite, except for the very first account. Invites are handed out by hand:

- Admins give accounts invites, one person at a time from their case page (Moderation → Accounts → the account), or a number to everyone at once from Moderation → Invites. Banned accounts don't get any. The accounts are told with a notification (and a push) saying how many they got; grants that arrive while it is unread add up in it. `GET /api/v1/me` has the account's invites too.
- People turn an invite into a link (`/register?invite=<code>`) under Settings → Invites, with an optional note of who it is for. A link works once and expires after 14 days.
- Opening a link shows who sent it (picture, name and bio, on a members-only instance too) and when it expires, and offers to follow them on signing up. A code typed or pasted (the whole link works too) is checked as it's entered.
- With the mobile app installed, an invite link opens the app's sign-up screen instead of the browser (iOS universal links, Android app links), for the domains the app was built with. The instance vouches for the app in the same `/.well-known` files as for passkeys, see [passkeys in the mobile app](#accounts-and-identities). The app has the same invite screens too: Settings → Invites, and Moderation → Invites and the invites of a case page for admins.
- An invite is only used up when someone signs up with it: revoking a link, or letting it expire, gives it back. Lowering an account's invites below the links it has out revokes the newest ones. Links of a banned account stop working.
- Admins can also create links of their own (any number, with any expiry) that don't come out of anyone's invites, and `bun admin.ts --invite` prints one from the command line.
- Moderation → Invites shows how many invites are held, still to give, out as links and used, who holds them, and every code with who made and used it. The case page says who invited an account. Changes are in the moderation log.

Wrong codes count against the same limits as the old signup password did (10 per IP and 50 overall every 15 minutes). `SIGNUP_PASSWORD` is gone: when upgrading, remove it from `.env` and give the first invites with `bun admin.ts --invite` or from the panel.

## development

```
bun install
cp .env.example .env # set DATABASE_URL to a postgres instance
bun run db:migrate
bun run dev
```

Voice notes need ffmpeg (with ffprobe) on the machine: `winget install Gyan.FFmpeg` on Windows, `brew install ffmpeg` on macOS, `sudo apt install ffmpeg` on Debian/Ubuntu (or set `FFMPEG_PATH`). Without it the app runs with voice notes off.

`bun scripts/seed.ts` fills an empty database with test accounts (all with the password `dev`, `dev` is an admin), posts, direct messages, group chats and identities; the comment at the top of the script lists the test cases.

## database

The schema lives in `src/lib/server/db/schema.ts` and is managed with [drizzle](https://orm.drizzle.team) migrations (the generated SQL is in `drizzle/`). Pending migrations are applied every time the container starts, or by hand with `bun run db:migrate`. Databases created before migrations were introduced are detected and picked up automatically.

To change the schema, edit `schema.ts`, then run `bun run db:generate` and commit the new files in `drizzle/`. For things drizzle can't model (triggers, functions, data fixes) use `bunx drizzle-kit generate --custom --name <name>` and write the SQL by hand, like `drizzle/0001_notification_triggers.sql`.
