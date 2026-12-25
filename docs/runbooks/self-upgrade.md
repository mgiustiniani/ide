# Self-Upgrade Release Pipeline Runbook

> **Appendix G of [arc42](../arc42/arc42-template.adoc).**
> Reproducible Linux AppImage staging, signing, publication, and verified
> replacement using the Magrathea suite (`objectstorage`, `registry`, `pki`).

## Components Used

- **Builder:** `scripts/ubuntu24-appimage.Containerfile` (`podman`) + `scripts/check-linux-package-glibc.mjs`
- **In-IDE check:** **Settings → Updates** invokes the read-only `check_for_ide_update` command against an explicit local manifest path, HTTPS URL, loopback HTTP URL, or (with the explicit private-LAN opt-in checkbox) an RFC 1918 HTTP address such as the default LAN endpoint `http://192.168.5.161/channels/preview.json` (and `stable.json`), displaying digest, `glibcMax`, and signature presence without performing background downloads. Public plaintext HTTP remains blocked.
- **Storage (`magrathea/objectstorage`):** S3-compatible bucket storing immutable versioned AppImage binaries and channel manifests
- **Signing (`magrathea/pki`):** optional external signer hook producing detached manifest signatures
- **Channel pointer (`magrathea/registry` semantics):** atomic `channels/preview.json` and `channels/stable.json` updates
- **Installer (`ide`):** existing `--replace-appimage` command preserving settings and recovery checkpoints

## Publish a Local or S3-Backed Release

```sh
# 1. Stage locally and switch the preview channel atomically:
node scripts/self-upgrade/publish-release.mjs \
  --appimage ./path/to/IDE_0.1.0-alpha_amd64.AppImage \
  --version 0.1.0-alpha.1 \
  --channel preview \
  --glibc-max 2.39 \
  --out-dir ./dist/update-feed

# 2. Optional: upload to Magrathea ObjectStore and sign via external PKI hook:
node scripts/self-upgrade/publish-release.mjs \
  --appimage ./path/to/IDE_0.1.0-alpha_amd64.AppImage \
  --version 0.1.0-alpha.1 \
  --channel preview \
  --glibc-max 2.39 \
  --out-dir ./dist/update-feed \
  --sign-command /path/to/sign-manifest.sh \
  --s3-endpoint http://127.0.0.1:8080 \
  --s3-bucket paranoid-releases
```

## Verify and Apply an Update

```sh
# Check and verify SHA-256 only (safe default):
node scripts/self-upgrade/apply-update.mjs \
  --manifest ./dist/update-feed/channels/preview.json \
  --channel preview

# Close the running IDE first, then apply atomically:
node scripts/self-upgrade/apply-update.mjs \
  --manifest ./dist/update-feed/channels/preview.json \
  --channel preview \
  --apply
```

## Scope Limits

- Verification tests cover local staging, atomic channel pointers, SHA-256 mismatch refusal, channel mismatch refusal, and required-signature gating.
- Live S3 upload to a running Magrathea ObjectStore and automated Magrathea PKI signing require their configured services and are not simulated in offline runs.
- In-IDE UI controls for update checks remain planned follow-up work.
