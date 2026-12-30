/**
 * Builds a self-contained Blitz for macOS as a disk image to share
 * (`node scripts/package-mac.mjs`), for people without Node.js, Git or a
 * terminal. `npm run desktop:install` stays the way to install Blitz from a
 * checkout; this is for handing the app to someone else.
 *
 * 1. Copies this checkout's tracked and unignored files into a scratch
 *    folder, installs every dependency and runs `next build`
 *    for the Convex port the app will use (`BUNDLE_CONVEX_PORTS`).
 * 2. Reinstalls only the runtime dependencies, for the target processor, so
 *    an Intel build made on Apple silicon gets Intel native modules.
 * 3. Adds the Codex CLI for that processor (skip it with `--no-codex`), so a
 *    learner who uses ChatGPT only has to sign in. Compiles the addon that
 *    asks macOS about notifications (`electron/notification-status.mjs`).
 * 4. Packages Electron with `electron/bundle-entry.mjs` as its entry and the
 *    build in `Contents/Resources/blitz`, signs it with a Developer ID for
 *    the hardened runtime, and wraps it in `out/mac/Blitz-<version>-<arch>.dmg`.
 * 5. With `--notary-profile <name>`, a profile saved by
 *    `xcrun notarytool store-credentials`, notarizes the image and staples it
 *    and the app, so both open without a Gatekeeper warning.
 * 6. Zips the app as `out/mac/Blitz-darwin-<arch>-<version>.zip`, the update
 *    the installed app downloads (`electron/bundle-updates.mjs`). With
 *    `--publish`, uploads the image and the zip to the GitHub Release
 *    `v<version>`, creating it if needed, which is what the installed apps
 *    update from. Publishing needs a notarized build, the GitHub CLI, and a
 *    checkout without changes of a commit on `main` that has the version's
 *    What's new tour (`release-tag.mjs`).
 *
 * Options: `--arch x64|arm64` (default: this Mac's), `--version <x.y.z>`
 * (default: `package.json`'s; each release needs a higher one),
 * `--identity <name>` (default: the keychain's first Developer ID Application
 * certificate), `--no-sign`, `--no-codex`, `--notary-profile <name>`,
 * `--publish`.
 *
 * The app checks the GitHub repository that `origin` points at for updates;
 * a build from another remote doesn't check. See `electron/bundle.mjs` for how
 * the app runs.
 */

import { packager } from "@electron/packager"
import { execFileSync, spawnSync } from "node:child_process"
import {
  closeSync,
  copyFileSync,
  existsSync,
  openSync,
  readSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { isAbsolute, join, relative, resolve } from "node:path"
import { BUNDLE_BIN, BUNDLE_CONVEX_PORTS, BUNDLE_MARKER } from "../electron/bundle.mjs"
import { buildMacAddon } from "../electron/notification-status.mjs"
import { SHARED_FILE_ICON, SHARED_FILE_INFO } from "../electron/shared-files.mjs"
import { buildIcns, renderFileIcon } from "./desktop-icons.mjs"
import { publishableCommit, requireTour } from "./release-tag.mjs"

/** Display name, bundle name and executable name. */
const APP_NAME = "Blitz"
/** The URL scheme the app registers; matches `LINK_SCHEME` in `electron/open-links.mjs`. */
const LINK_SCHEME = "blitz"
/** Codex's name for each processor, in its npm packages and vendor folders. */
const CODEX_TARGETS = {
  x64: { pkg: "darwin-x64", triple: "x86_64-apple-darwin" },
  arm64: { pkg: "darwin-arm64", triple: "aarch64-apple-darwin" },
}
/** Folders a learner's copy never needs. */
const DEVELOPMENT_ONLY = ["tests", "evals", ".github"]

const checkout = resolve(import.meta.dirname, "..")

/**
 * Returns the value after a `--name` flag.
 * @param {string} name The flag without dashes.
 */
function option(name) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? undefined : process.argv[index + 1]
}

/**
 * Returns whether a bare `--name` flag was given.
 * @param {string} name The flag without dashes.
 */
function flag(name) {
  return process.argv.includes(`--${name}`)
}

/**
 * Runs a command with its output shown, and throws when it fails.
 * @param {string} command The program.
 * @param {string[]} args Its arguments.
 * @param {import("node:child_process").SpawnSyncOptions} [options] Such as `cwd` and `env`.
 */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options })
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed${result.error ? `: ${result.error.message}` : ""}`)
}

/**
 * Finds the signing identity: the one named, or the keychain's first
 * Developer ID Application certificate.
 * @returns {string} The identity's name.
 * @throws When there is none, with how to build without signing.
 */
function signingIdentity() {
  const named = option("identity")
  if (named) return named
  const identities = execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], {
    encoding: "utf8",
  })
  const match = identities.match(/"(Developer ID Application: [^"]+)"/)
  if (!match)
    throw new Error("No Developer ID Application certificate in the keychain. Pass --identity, or --no-sign for a build only this Mac opens.")
  return match[1]
}

/** The first four bytes of Mach-O files, thin or universal, in either byte order. */
const MACH_O_MAGIC = new Set([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca])

/**
 * Returns whether a file is a Mach-O executable or library, the only kind
 * notarization needs signed.
 * @param {string} file The file.
 */
function isMachO(file) {
  const header = Buffer.alloc(4)
  let descriptor
  try {
    descriptor = openSync(file, "r")
    if (readSync(descriptor, header, 0, 4, 0) < 4) return false
  } catch {
    return false
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
  return MACH_O_MAGIC.has(header.readUInt32BE(0))
}

/**
 * Returns whether a Mach-O file already has a signature notarization
 * accepts: a valid Developer ID signature with the hardened runtime and a
 * secure timestamp, from any team.
 * @param {string} file The file.
 */
function hasNotarizableSignature(file) {
  if (spawnSync("codesign", ["--verify", "--strict", file], { stdio: "ignore" }).status !== 0)
    return false
  const details = spawnSync("codesign", ["-dv", "--verbose=2", file], { encoding: "utf8" }).stderr
  return (
    details.includes("Authority=Developer ID Application:") &&
    /flags=0x[0-9a-f]+\([^)]*runtime[^)]*\)/.test(details) &&
    details.includes("Timestamp=")
  )
}

/**
 * Copies the checkout's tracked and unignored files, the same set Git would
 * commit, so local data, builds and ignored files stay out.
 * @param {string} stage The empty folder to fill.
 */
function copySources(stage) {
  const files = execFileSync("git", ["ls-files", "-z", "-co", "--exclude-standard"], {
    cwd: checkout,
  })
  const archive = spawnSync("tar", ["-c", "--null", "-T", "-", "-f", "-"], {
    cwd: checkout,
    input: files,
    maxBuffer: 1024 * 1024 * 1024,
  })
  if (archive.status !== 0) throw new Error(`tar failed: ${archive.stderr}`)
  const extract = spawnSync("tar", ["-x", "-f", "-", "-C", stage], { input: archive.stdout })
  if (extract.status !== 0) throw new Error(`tar failed: ${extract.stderr}`)
  for (const path of DEVELOPMENT_ONLY) rmSync(join(stage, path), { recursive: true, force: true })
}

/**
 * Makes the links in `.next/node_modules` relative. Turbopack loads each
 * package in `serverExternalPackages` (such as agent-engines) through a link
 * there, written as an absolute path into the build folder, which would
 * point at nothing once the build moves into the app and then onto the
 * learner's Mac.
 * @param {string} stage The built folder.
 */
function relinkExternals(stage) {
  const links = join(stage, ".next", "node_modules")
  if (!existsSync(links)) return
  for (const name of readdirSync(links)) {
    const link = join(links, name)
    if (!lstatSync(link).isSymbolicLink()) continue
    const target = readlinkSync(link)
    if (!isAbsolute(target)) continue
    // Real paths on both sides, since the temporary folder is itself behind
    // a link (`/var` is `/private/var`). The target still exists here: the
    // build's dependencies are only replaced after this.
    const inStage = relative(realpathSync(stage), realpathSync(target))
    if (inStage.startsWith("..") || isAbsolute(inStage))
      throw new Error(`${link} points outside the build, at ${target}.`)
    rmSync(link)
    symlinkSync(relative(links, join(stage, inStage)), link)
  }
}

/**
 * Installs dependencies, builds Next.js for the bundle's Convex address, then
 * replaces the dependencies with the runtime ones for `arch`.
 * @param {string} stage The copied sources.
 * @param {string} arch The target processor.
 * @param {string} convexUrl The address the browser bundle connects to.
 */
function buildStage(stage, arch, convexUrl) {
  // Electron itself is packaged separately; its npm package would only download it again.
  const env = { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: "1" }
  console.log("Installing dependencies to build…")
  run("npm", ["ci", "--no-audit", "--no-fund"], { cwd: stage, env })
  console.log("Building Blitz…")
  run(process.execPath, [join("node_modules", "next", "dist", "bin", "next"), "build"], {
    cwd: stage,
    env: {
      ...env,
      NEXT_PUBLIC_CONVEX_URL: convexUrl,
      NEXT_PUBLIC_CONVEX_SITE_URL: `http://127.0.0.1:${BUNDLE_CONVEX_PORTS.site}`,
      BLITZ_NEXT_DIST_DIR: "",
    },
  })
  rmSync(join(stage, ".next", "cache"), { recursive: true, force: true })
  relinkExternals(stage)
  console.log(`Installing runtime dependencies for ${arch}…`)
  rmSync(join(stage, "node_modules"), { recursive: true, force: true })
  run(
    "npm",
    ["ci", "--omit=dev", "--no-audit", "--no-fund", `--cpu=${arch}`, "--os=darwin"],
    { cwd: stage, env }
  )
}

/**
 * Adds the Codex CLI for `arch` to the build's `bundle-bin`: its native files
 * from the npm package for that processor, and a `codex` command that runs
 * them, the way the npm package's own launcher does.
 * @param {string} stage The build.
 * @param {string} arch The target processor.
 * @param {string} workDirectory A scratch folder for the download.
 */
function addCodex(stage, arch, workDirectory) {
  const target = CODEX_TARGETS[/** @type {keyof typeof CODEX_TARGETS} */ (arch)]
  const version = execFileSync("npm", ["view", "@openai/codex", "version"], { encoding: "utf8" }).trim()
  console.log(`Adding Codex ${version} for ${arch}…`)
  const download = join(workDirectory, "codex")
  mkdirSync(download)
  const tarball = execFileSync(
    "npm",
    ["pack", `@openai/codex@${version}-${target.pkg}`, "--silent", "--pack-destination", download],
    { encoding: "utf8" }
  ).trim()
  run("tar", ["-x", "-f", join(download, tarball), "-C", download])
  const bin = join(stage, BUNDLE_BIN)
  mkdirSync(bin, { recursive: true })
  run("cp", ["-R", join(download, "package", "vendor", target.triple), join(bin, "codex-vendor")])
  writeFileSync(
    join(bin, "codex"),
    `#!/bin/sh\n# Codex ${version}, added by scripts/package-mac.mjs.\nexec "$(dirname "$0")/codex-vendor/bin/codex" "$@"\n`,
    { mode: 0o755 }
  )
}

/**
 * Writes the app's own folder: package metadata and the bundle entry point.
 * @param {string} workDirectory A scratch folder.
 * @returns {string} The folder.
 */
function writeShell(workDirectory) {
  const shell = join(workDirectory, "app")
  mkdirSync(shell)
  writeFileSync(
    join(shell, "package.json"),
    JSON.stringify({
      name: "blitz",
      productName: APP_NAME,
      version: JSON.parse(readFileSync(join(checkout, "package.json"), "utf8")).version,
      type: "module",
      main: "main.mjs",
    })
  )
  copyFileSync(join(checkout, "electron", "bundle-entry.mjs"), join(shell, "main.mjs"))
  return shell
}

/**
 * Wraps the app in a compressed disk image with a link to Applications, and
 * signs it.
 * @param {string} app The packaged `Blitz.app`.
 * @param {string} dmg Where to write the image.
 * @param {string | undefined} identity The signing identity, if signing.
 * @param {string} workDirectory A scratch folder.
 */
function makeDiskImage(app, dmg, identity, workDirectory) {
  console.log("Making the disk image…")
  const root = join(workDirectory, "dmg")
  mkdirSync(root)
  // ditto keeps the app's symlinks, extended attributes and signatures.
  run("ditto", [app, join(root, `${APP_NAME}.app`)])
  symlinkSync("/Applications", join(root, "Applications"))
  rmSync(dmg, { force: true })
  run("hdiutil", ["create", "-volname", APP_NAME, "-srcfolder", root, "-fs", "HFS+", "-format", "ULMO", "-ov", dmg])
  if (identity) run("codesign", ["--sign", identity, "--timestamp", dmg])
}

/**
 * Returns `owner/repo` when `origin` is on GitHub, the repository the
 * installed app updates from.
 * @returns {string | undefined} The repository, or nothing for another host.
 */
function githubRepository() {
  const url = execFileSync("git", ["remote", "get-url", "origin"], { cwd: checkout, encoding: "utf8" }).trim()
  return url.match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/)?.[1]
}

/**
 * Uploads files to the GitHub Release `v<version>`, creating the release if
 * it doesn't exist, so an Intel and an Apple silicon build of one version
 * can be published one after the other. Files already there are replaced.
 *
 * A new release also tags the packaged commit, and every Blitz installed from
 * GitHub updates to that tag once it's on `main` (`release-manager.mjs`).
 * @param {string} repository `owner/repo`.
 * @param {string} version The release's version.
 * @param {string} commit The commit the app was built from, which must be pushed.
 * @param {string[]} files The disk image and the update zip.
 * @throws When the GitHub CLI fails, such as when it isn't signed in.
 */
function publishRelease(repository, version, commit, files) {
  const tag = `v${version}`
  console.log(`Publishing ${tag} to ${repository}…`)
  const exists =
    spawnSync("gh", ["release", "view", tag, "--repo", repository], { stdio: "ignore" }).status === 0
  if (exists) run("gh", ["release", "upload", tag, ...files, "--repo", repository, "--clobber"])
  else
    run("gh", [
      "release",
      "create",
      tag,
      ...files,
      "--repo",
      repository,
      // Without it, GitHub tags the newest commit, which may not be this one.
      "--target",
      commit,
      "--title",
      `Blitz ${version}`,
      "--notes",
      "The Mac app. Download the .dmg for your Mac (x64 for Intel, arm64 for Apple silicon), open it and drag Blitz into Applications. Installed copies update themselves; the .zip is the update they download.",
    ])
}

/** Builds, packages, signs and optionally notarizes and publishes the app. */
async function main() {
  if (process.platform !== "darwin") throw new Error("Build the Mac app on a Mac.")
  const arch = option("arch") ?? process.arch
  if (!(arch in CODEX_TARGETS)) throw new Error(`--arch must be x64 or arm64, not ${arch}.`)
  const identity = flag("no-sign") ? undefined : signingIdentity()
  const notaryProfile = option("notary-profile")
  if (notaryProfile && !identity) throw new Error("Notarizing needs a signed app; drop --no-sign.")
  const version =
    option("version") ?? JSON.parse(readFileSync(join(checkout, "package.json"), "utf8")).version
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`--version must look like 1.2.3, not ${version}.`)
  const repository = githubRepository()
  const publish = flag("publish")
  if (publish && !notaryProfile)
    throw new Error("Only notarized builds are published, since installed apps update to them. Add --notary-profile.")
  if (publish && !repository) throw new Error("origin isn't a GitHub repository, so there is nowhere to publish.")
  if (publish) requireTour(version)
  // Read before the sources are copied, so it names the code that is packaged.
  const commit = publish
    ? publishableCommit(checkout, `v${version}`)
    : execFileSync("git", ["rev-parse", "HEAD"], { cwd: checkout, encoding: "utf8" }).trim()

  const output = join(checkout, "out", "mac", arch)
  rmSync(output, { recursive: true, force: true })
  const workDirectory = await mkdtemp(join(tmpdir(), "blitz-package-"))
  // Built outside the checkout: inside it, Next.js would take the checkout's
  // lockfile as the workspace root.
  const stage = join(workDirectory, "blitz")
  mkdirSync(stage)
  try {
    const convexUrl = `http://127.0.0.1:${BUNDLE_CONVEX_PORTS.cloud}`
    copySources(stage)
    buildStage(stage, arch, convexUrl)
    if (!flag("no-codex")) addCodex(stage, arch, workDirectory)
    // The learner's Mac may not have the tools to compile it there.
    await buildMacAddon(join(stage, "electron", "notification-status.node"), arch)
    const builtAt = new Date().toISOString()
    writeFileSync(
      join(stage, BUNDLE_MARKER),
      JSON.stringify(
        {
          id: `${version}-${commit.slice(0, 7)}-${builtAt.replace(/[^0-9]/g, "").slice(0, 14)}`,
          version,
          commit,
          builtAt,
          arch,
          convexUrl,
          ...(repository ? { updateFeed: `https://update.electronjs.org/${repository}` } : {}),
        },
        null,
        2
      )
    )

    console.log("Packaging and signing the app…")
    const [bundle] = await packager({
      dir: writeShell(workDirectory),
      out: output,
      name: APP_NAME,
      executableName: APP_NAME,
      appVersion: version,
      buildVersion: version,
      platform: "darwin",
      arch,
      electronVersion: JSON.parse(
        readFileSync(join(checkout, "node_modules", "electron", "package.json"), "utf8")
      ).version,
      icon: await buildIcns(join(checkout, "app", "icon.svg"), workDirectory, APP_NAME),
      // Copied by hand rather than as an `extraResource`, which rewrites
      // relative symlinks (such as `node_modules/.bin`) as absolute paths to
      // the scratch folder; codesign refuses a bundle with links leaving it.
      afterCopy: [
        ({ buildPath }) => run("cp", ["-R", stage, join(buildPath, "..", "blitz")]),
      ],
      overwrite: true,
      asar: false,
      prune: false,
      // Not `install-desktop.mjs`'s `dev.blitz.desktop`: Squirrel.Mac waits
      // for every app with the bundle's ID to quit before it installs an
      // update, so sharing it with a checkout's shell on the same Mac would
      // hold updates back. Releases must keep this ID for updates to apply.
      appBundleId: "dev.blitz.app",
      appCategoryType: "public.app-category.education",
      darwinDarkModeSupport: true,
      protocols: [{ name: APP_NAME, schemes: [LINK_SCHEME] }],
      extendInfo: SHARED_FILE_INFO,
      extraResource: [
        await buildIcns(join(checkout, "app", "icon.svg"), workDirectory, SHARED_FILE_ICON, renderFileIcon),
      ],
      usageDescription: {
        Microphone:
          "Blitz listens when you ask the tutor a question with the mic. Recordings stay on this Mac.",
      },
      ...(identity
        ? {
            osxSign: {
              identity,
              // The signer otherwise signs every file in the bundled build that
              // looks binary, such as PDF.js's character maps: tens of
              // thousands of files, each with a request to Apple's timestamp
              // server. Electron's own files, and any nested `.app` or
              // `.framework` folder, are signed as usual.
              // Executables their makers already signed for notarization,
              // such as Claude Code (whose terms require it unmodified) and
              // Codex, keep their own signatures.
              ignore: (file) =>
                file.includes(`/Contents/Resources/blitz/`) &&
                lstatSync(file).isFile() &&
                (!isMachO(file) || hasNotarizableSignature(file)),
              optionsForFile: () => ({
                hardenedRuntime: true,
                entitlements: join(checkout, "electron", "entitlements.mac.plist"),
              }),
            },
          }
        : {}),
    })
    const app = join(bundle, `${APP_NAME}.app`)
    if (identity) run("codesign", ["--verify", "--deep", "--strict", app])

    const dmg = join(checkout, "out", "mac", `${APP_NAME}-${version}-${arch}.dmg`)
    makeDiskImage(app, dmg, identity, workDirectory)
    if (notaryProfile) {
      console.log("Notarizing. Apple usually answers within a few minutes…")
      run("xcrun", ["notarytool", "submit", dmg, "--keychain-profile", notaryProfile, "--wait"])
      // Notarizing the image covers the app inside it, so both can be stapled.
      run("xcrun", ["stapler", "staple", dmg])
      run("xcrun", ["stapler", "staple", app])
      run("spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", "-v", dmg])
      run("spctl", ["--assess", "--type", "execute", "-v", app])
    }
    // The name tells the update service the platform and processor.
    const zip = join(checkout, "out", "mac", `${APP_NAME}-darwin-${arch}-${version}.zip`)
    rmSync(zip, { force: true })
    run("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, zip])
    console.log(
      `Built ${dmg} and ${zip}${notaryProfile ? ", notarized" : identity ? ", signed but not notarized" : ", unsigned"}.`
    )
    if (publish) publishRelease(repository, version, commit, [dmg, zip])
  } finally {
    rmSync(workDirectory, { recursive: true, force: true })
  }
}

await main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
