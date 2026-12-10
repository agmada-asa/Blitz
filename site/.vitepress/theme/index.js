/** Extends the default VitePress layout with the product screenshot, feature cards and download buttons. */
import { h } from "vue";
import DefaultTheme from "vitepress/theme-without-fonts";
import "@fontsource-variable/instrument-sans";
import "./custom.css";
import screenshot from "../../../docs/images/blitz-hero.png";
import HomeHighlights from "./HomeHighlights.vue";
import DownloadOptions from "./DownloadOptions.vue";

/** @type {import("vitepress").Theme} */
const theme = {
  extends: DefaultTheme,
  /** Makes the download page's buttons usable from Markdown. */
  enhanceApp({ app }) {
    app.component("DownloadOptions", DownloadOptions);
  },
  /** Renders the homepage additions in VitePress's existing layout slots. */
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      "home-hero-image": () =>
        h("figure", { class: "product-preview" }, [
          h("img", {
            src: screenshot,
            width: 1760,
            height: 1000,
            alt: "A Teach lesson on hash tables, open on a laptop and a phone",
          }),
          h("figcaption", null, [
            "Sample lesson based on Wikipedia's ",
            h("a", { href: "https://en.wikipedia.org/wiki/Hash_table" }, "Hash table"),
            " article (CC BY-SA 4.0).",
          ]),
        ]),
      "home-features-before": () => h(HomeHighlights),
    }),
};

export default theme;
