# Releasing

One version covers everything: the Mac download, and every Blitz installed from GitHub, which updates to the newest version tag (see [versions and Beta updates](local-server.md#versions-and-beta-updates)). Publishing the Mac app makes the tag, so **publishing releases to everyone**: installs from GitHub within about 15 minutes, and Mac downloads within about four hours or at their next launch. Merging to `main` alone reaches only people with Beta updates on.

## Publishing a version

You need a Mac with a Developer ID Application certificate in its keychain, a notary profile saved with `xcrun notarytool store-credentials`, and the GitHub CLI signed in.

1. Check out the commit to release. It must be on `main` with no local changes, or publishing stops.
2. Build and publish for each processor, with the same version, higher than the last one:

   ```bash
   node scripts/package-mac.mjs --arch arm64 --version 1.2.3 --notary-profile <profile> --publish
   node scripts/package-mac.mjs --arch x64 --version 1.2.3 --notary-profile <profile> --publish
   ```

   The first creates the GitHub Release and its tag. The second adds its files to the same release.
3. Add the version to the top of `site/releases.md`, the website's [Releases page](https://blitz.allenasa.com/releases). Write what changed for the learner, and say so when older versions won't be able to open the data afterwards.
4. Merge that. The site publishes itself, and its Download page finds the newest `.dmg` files on its own.

To withdraw a version, delete its tag. That stops anyone who hasn't installed it yet, but those who have it stay on it. Blitz never goes back to an older version, because that could refuse study data a newer one saved.

## What gets built

| File in `out/mac/` | For |
| --- | --- |
| `Blitz-<version>-<arch>.dmg` | Downloading |
| `Blitz-darwin-<arch>-<version>.zip` | Updating an app that's already installed |

`x64` is Intel and `arm64` is Apple silicon. Without `--arch` it builds for the Mac you're on. To try a build without publishing it, leave out `--publish`. `--no-sign` skips signing, and the result only opens on the Mac that built it. `--identity` picks a certificate, and `--no-codex` leaves out the Codex CLI.

The app holds a production build, its runtime dependencies for that processor and the Codex CLI. It runs Claude Code only if `claude` is installed on the Mac: the copy inside the Claude Agent SDK is used on Windows alone. Its services run on Electron's own Node.js, so the person needs only the app and a signed-in agent. The first launch downloads the Convex backend for that Mac, so it needs the internet once.

[The downloaded Mac app](desktop-app.md#the-downloaded-mac-app) covers how it runs and updates. Its bundle ID, `dev.blitz.app`, must never change, or installed copies stop updating.

## The website's hosting

The [GitHub Pages workflow](../.github/workflows/pages.yml) publishes `site/` from `main`. The repository's **Settings › Pages › Source** is **GitHub Actions**, and `blitz.allenasa.com` is a custom domain set there, whose DNS is a CNAME to `agmada-asa.github.io`. [Development](development.md#the-website) covers previewing it.
