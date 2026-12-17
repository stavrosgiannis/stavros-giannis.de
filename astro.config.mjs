import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  site: "https://stavros-giannis.de",
  output: "static",
  trailingSlash: "never",
  build: { format: "file" },
  // Keep the large Three.js modules cacheable across keyboard edits.
  vite: {
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: "three-core", test: /three\.core\.js$/ },
              { name: "three-webgl", test: /three\.module\.js$/ },
            ],
          },
        },
      },
    },
  },
  integrations: [sitemap()],
});
