# Releasing

One version covers everything: the Mac download, and every Blitz installed from GitHub, which updates to the newest version tag (see [versions and Beta updates](local-server.md#versions-and-beta-updates)). Publishing the Mac app makes the tag, so **publishing releases to everyone**: installs from GitHub within about 15 minutes, and Mac downloads within about four hours or at their next launch. Merging to `main` alone reaches only people with Beta updates on.

## Publishing a version

You need a Mac with a Developer ID Application certificate in its keychain, a notary profile saved with `xcrun notarytool store-credentials`, and the GitHub CLI signed in.

1. Write the version's [What's new tour](#the-whats-new-tour) and merge it. It ships inside the version, so it can't be added afterwards, and publishing stops without it.
2. Check out the commit to release. It must be on `main` with no local changes, or publishing stops.
3. Build and publish for each processor, with the same version, higher than the last one:

   ```bash
   node scripts/package-mac.mjs --arch arm64 --version 1.2.3 --notary-profile <profile> --publish
   node scripts/package-mac.mjs --arch x64 --version 1.2.3 --notary-profile <profile> --publish
   ```

   The first creates the GitHub Release and its tag. The second adds its files to the same release.
4. Add the version to the top of `site/releases.md`, the website's [Releases page](https://blitz.allenasa.com/releases). Write what changed for the learner, and say so when older versions won't be able to open the data afterwards.
5. Merge that. The site publishes itself, and its Download page finds the newest `.dmg` files on its own.

To withdraw a version, delete its tag. That stops anyone who hasn't installed it yet, but those who have it stay on it. Blitz never goes back to an older version, because that could refuse study data a newer one saved.

## The What's new tour

After an update, Blitz opens a short tour of the new version the next time the learner is on the Library. It shows once per installation, covers any versions they skipped, and never opens on a new installation. **Settings › Guide** opens the latest one again. Someone on Beta updates sees a version's tour once that version is published, not while its features are being added.

The tours are in `lib/whats-new.ts`, newest first. For a new version:

- Pick the three or four features most worth trying. The full list belongs in `site/releases.md`.
- Give each a title that says what the learner can do now, and one short sentence.
- Give it a button wherever it can be used straight away. It can open search, a tab of the project they last studied, a project's **Icon and colour**, or a setting. `light` highlights the part of the page marked with that `data-tour`. A choice can work inside the tour with `control`.
- Add a screenshot in both themes as `public/whats-new/<name>-light.webp` and `<name>-dark.webp`. Take them on a [test host](test-host.md) at `--size tour`, and convert them with `cwebp -q 82`.
- For a version that only fixes things, add it with `steps: []`. Nothing opens.

To see it, start a test host with the version set: `BLITZ_RELEASE_VERSION=1.6.0 npm run test:host -- start`. It opens by itself once, and from **Settings › Guide** after that.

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
