# stavros-giannis.de

Personal site of Stavros Giannis, built with [Astro](https://astro.build) as a fully static site.

- `src/data/site.ts`: all content (intro, highlights, experience, projects, skills). Edit this to update the site.
- `src/pages/`: the homepage, privacy page and 404.
- `src/scripts/keyboard3d.ts` renders the Three.js keyboard on demand. The scene stops rendering after the keys settle.
- `src/scripts/home.ts` connects the keys to the section panels. Use A, E, W, S or C to open a section and Escape to close it. List view switches to a scrolling page. Browsers without WebGL2 and visitors who prefer reduced motion get the scrolling page without downloading Three.js.
- `src/styles/global.css`: styles; light and dark mode follow the system setting.

Use Node.js 22.24.0 (`.nvmrc`). Astro 7.5.2 requires at least 22.23.4.

```sh
npm ci
npm run dev      # local dev server
npm run check    # type-check
npm run build    # static build to dist/
npm start        # serve dist/ with security headers (server.js)
```

Coolify uses Nixpacks to run `npm run build`, then `node server.js`.
When updating Node.js, keep `.nvmrc` and the `nodejs_22` version in the
Nixpkgs revision pinned in `nixpacks.toml` in sync.
