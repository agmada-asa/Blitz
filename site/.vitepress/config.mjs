/**
 * Configures the public landing site, published by GitHub Pages at the root of
 * its custom domain, blitz.allenasa.com.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitepress";

const repository = "https://github.com/agmada-asa/Blitz";
const appIcon = readFileSync(new URL("../../app/icon.svg", import.meta.url), "utf8");
const logo = `data:image/svg+xml,${encodeURIComponent(appIcon)}`;

export default defineConfig({
  title: "Blitz",
  description: "Turn your course material into live lessons, practice questions and mock exams.",
  base: "/",
  appearance: true,
  vite: {
    // Keep the site independent of the app's Tailwind and PostCSS setup.
    css: { postcss: { plugins: [] } },
    server: {
      fs: {
        // Serve the checked-in screenshot in dev without serving the rest of the app.
        allow: [
          fileURLToPath(new URL("../", import.meta.url)),
          fileURLToPath(new URL("../../docs/images/blitz-hero.png", import.meta.url)),
        ],
      },
    },
  },
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: logo }],
    ["meta", { name: "theme-color", media: "(prefers-color-scheme: light)", content: "#f3f0e8" }],
    ["meta", { name: "theme-color", media: "(prefers-color-scheme: dark)", content: "#0d0c0a" }],
  ],
  themeConfig: {
    logo: { src: logo, alt: "" },
    nav: [
      { text: "Download", link: "/download" },
      { text: "Releases", link: "/releases" },
      { text: "Guide", link: `${repository}/blob/main/BLITZ.md` },
    ],
    socialLinks: [{ icon: "github", link: repository }],
    footer: { message: "Released under the MIT Licence." },
  },
});
