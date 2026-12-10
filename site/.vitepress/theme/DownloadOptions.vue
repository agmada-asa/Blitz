<script setup lang="ts">
// Renders the download page's Mac buttons and the Windows and Linux source-install cards.
// The Mac buttons point at the latest release's .dmg files, looked up from the GitHub API
// in the browser, and fall back to the latest release page if that lookup fails.
import { computed, onMounted, ref } from "vue";
import { ArrowUpRight, Download, Laptop, Monitor, Terminal } from "@lucide/vue";

const props = defineProps<{
  /** The GitHub repository that publishes releases, as `owner/name`. */
  repo: string;
}>();

/** One Mac build: its button label and where it downloads from. */
interface MacBuild {
  arch: "arm64" | "x64";
  label: string;
  href: string;
  size?: string;
}

/** The subset of a GitHub release asset the page reads. */
interface ReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

const repoUrl = computed(() => `https://github.com/${props.repo}`);
const releasesUrl = computed(() => `${repoUrl.value}/releases/latest`);

const version = ref<string>();
const published = ref<string>();
const assets = ref<ReleaseAsset[]>([]);
// Apple silicon leads unless the browser reports an Intel Mac.
const intelFirst = ref(false);

/** Formats a byte count as whole megabytes, e.g. `118 MB`. */
function formatSize(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

/**
 * Builds a Mac button for one architecture. Uses the matching .dmg from the
 * latest release when it was found, otherwise the latest release page.
 */
function macBuild(arch: MacBuild["arch"], label: string): MacBuild {
  const asset = assets.value.find((a) => a.name.endsWith(`-${arch}.dmg`));
  return asset
    ? { arch, label, href: asset.browser_download_url, size: formatSize(asset.size) }
    : { arch, label, href: releasesUrl.value };
}

const macBuilds = computed<MacBuild[]>(() => {
  const builds = [macBuild("arm64", "Download for Apple silicon"), macBuild("x64", "Download for Intel")];
  return intelFirst.value ? builds.reverse() : builds;
});

const others = computed(() => [
  {
    name: "Windows",
    icon: Monitor,
    details: "No installer yet. Build and install it from source with Node.js and Git.",
    href: `${repoUrl.value}#windows`,
  },
  {
    name: "Linux",
    icon: Terminal,
    details: "No package yet. Build and install it from source with Node.js and Git.",
    href: `${repoUrl.value}#linux`,
  },
]);

/**
 * Loads the latest release's version, date and .dmg links. Any failure (offline,
 * rate limited, no release) leaves the buttons on the release page.
 */
async function loadRelease(): Promise<void> {
  try {
    const response = await fetch(`https://api.github.com/repos/${props.repo}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) return;
    const release = await response.json();
    assets.value = Array.isArray(release.assets) ? release.assets : [];
    version.value = typeof release.tag_name === "string" ? release.tag_name.replace(/^v/, "") : undefined;
    if (release.published_at) {
      published.value = new Date(release.published_at).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    }
  } catch {
    // Keep the release page links.
  }
}

/**
 * Puts the Intel button first when the browser says it runs on x86. Only
 * Chromium browsers report this; Safari and Firefox keep Apple silicon first.
 */
async function detectArchitecture(): Promise<void> {
  const uaData = (navigator as Navigator & {
    userAgentData?: { platform?: string; getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }> };
  }).userAgentData;
  if (uaData?.platform !== "macOS" || !uaData.getHighEntropyValues) return;
  try {
    const { architecture } = await uaData.getHighEntropyValues(["architecture"]);
    intelFirst.value = architecture === "x86";
  } catch {
    // Keep the default order.
  }
}

onMounted(() => {
  void loadRelease();
  void detectArchitecture();
});
</script>

<template>
  <div class="dl">
    <section class="mac" aria-labelledby="dl-mac">
      <div class="head">
        <span class="icon" aria-hidden="true">
          <Laptop :size="22" :stroke-width="1.75" />
        </span>
        <div>
          <h2 id="dl-mac" class="name">Blitz for Mac</h2>
          <p class="meta">
            <template v-if="version">Version {{ version }}<template v-if="published"> · {{ published }}</template></template>
            <template v-else>Latest release</template>
          </p>
        </div>
      </div>

      <div class="buttons">
        <a
          v-for="(build, i) in macBuilds"
          :key="build.arch"
          class="button"
          :class="i === 0 ? 'brand' : 'alt'"
          :href="build.href"
        >
          <Download :size="16" :stroke-width="2" aria-hidden="true" />
          <span>{{ build.label }}</span>
          <span v-if="build.size" class="size">{{ build.size }}</span>
        </a>
      </div>

      <p class="hint">
        Not sure which? Open <strong>Apple menu › About This Mac</strong>. <strong>Chip</strong> means Apple silicon,
        <strong>Processor</strong> means Intel.
      </p>
    </section>

    <div class="others">
      <a v-for="o in others" :key="o.name" class="other" :href="o.href">
        <span class="icon small" aria-hidden="true">
          <component :is="o.icon" :size="18" :stroke-width="1.75" />
        </span>
        <span class="other-text">
          <span class="other-name">{{ o.name }}</span>
          <span class="other-details">{{ o.details }}</span>
          <span class="other-link">Install from source</span>
        </span>
        <ArrowUpRight class="go" :size="18" :stroke-width="1.75" aria-hidden="true" />
      </a>
    </div>
  </div>
</template>

<style scoped>
.dl {
  margin: 32px 0 8px;
}

.mac {
  padding: 28px;
  border: 1px solid var(--ae-rule-soft);
  border-radius: 22px;
  background: var(--ae-panel);
}

.head {
  display: flex;
  align-items: center;
  gap: 16px;
}

.icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--ae-blue-tint);
  color: var(--ae-blue-deep);
}

.icon.small {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--ae-wash);
  color: var(--ae-ink-muted);
}

/* Reset VitePress's h2 rule (top border, large margin) for this card title. */
.vp-doc .name {
  margin: 0;
  padding: 0;
  border: 0;
  font-size: 22px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.03em;
}

.vp-doc .meta {
  margin: 2px 0 0;
  font-size: 14px;
  line-height: 1.4;
  color: var(--ae-ink-subtle);
}

.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 24px;
}

.vp-doc .button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 48px;
  padding: 10px 22px;
  border: 1px solid;
  border-radius: 999px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.01em;
  text-decoration: none;
  transition:
    background-color 0.2s,
    border-color 0.2s,
    color 0.2s;
}

.vp-doc .button.brand {
  border-color: var(--vp-button-brand-border);
  background: var(--vp-button-brand-bg);
  color: var(--vp-button-brand-text);
}

.vp-doc .button.brand:hover {
  border-color: var(--vp-button-brand-hover-border);
  background: var(--vp-button-brand-hover-bg);
  color: var(--vp-button-brand-hover-text);
}

.vp-doc .button.alt {
  border-color: var(--vp-button-alt-border);
  background: var(--vp-button-alt-bg);
  color: var(--vp-button-alt-text);
}

.vp-doc .button.alt:hover {
  border-color: var(--vp-button-alt-hover-border);
  background: var(--vp-button-alt-hover-bg);
  color: var(--vp-button-alt-hover-text);
}

.vp-doc .button:focus-visible {
  outline: 2px solid var(--ae-blue-deep);
  outline-offset: 3px;
  border-radius: 999px;
}

.size {
  font-weight: 450;
  opacity: 0.7;
}

.vp-doc .hint {
  margin: 18px 0 0;
  font-size: 14px;
  line-height: 1.6;
  color: var(--ae-ink-muted);
}

.others {
  display: grid;
  gap: 14px;
  margin-top: 14px;
}

@media (min-width: 640px) {
  .others {
    grid-template-columns: repeat(2, 1fr);
  }
}

.vp-doc .other {
  position: relative;
  display: flex;
  gap: 14px;
  padding: 20px 44px 20px 20px;
  border: 1px solid var(--ae-rule-soft);
  border-radius: 18px;
  color: inherit;
  font-weight: inherit;
  text-decoration: none;
  transition: border-color 0.25s;
}

.vp-doc .other:hover {
  border-color: var(--ae-ink);
}

.other-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.other-name {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--ae-ink);
}

.other-details {
  font-size: 14px;
  line-height: 1.55;
  color: var(--ae-ink-muted);
}

.other-link {
  margin-top: 4px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ae-blue-deep);
}

.go {
  position: absolute;
  top: 20px;
  right: 18px;
  color: var(--ae-ink-subtle);
}

@media (max-width: 639px) {
  .mac {
    padding: 22px 20px;
  }

  .vp-doc .button {
    width: 100%;
  }

  /* The label alone fits a phone-width button on one line. */
  .size {
    display: none;
  }
}
</style>
