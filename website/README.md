# Yohaku website

A static page with no build step. To look at it, double-click `Open website.cmd` on Windows, or run:

```
node website/serve.mjs --open
```

Opening `index.html` directly also works, but the music then plays without its filter and does not drip ink. That route uses `js/offline.js`, which `bundle.mjs` generates each time the server starts; run `node website/bundle.mjs` if you edit the scripts without starting it.

To publish it, serve this folder. `Open website.cmd`, `serve.mjs`, `bundle.mjs`, `js/offline.js`, `tsconfig.json` and this file are not needed there.

The page's own open questions are declared in [js/decisions.js](js/decisions.js) and checked with the real tool, from the root of the repository:

```
npm run build
node packages/cli/dist/cli.js check -p website
```

`js/vendor/yohaku.js` is a copy of `packages/yohaku/dist/index.js`.

| File | |
|---|---|
| `js/water.js` | The paper, the marbled ink and the spaces in it (WebGL2) |
| `js/sound.js` | Music, autoplay fallback and sound effects |
| `js/seal.js` | Cuts a name into a seal |
| `js/site.js` | Everything else |

## Credits

- Music: "Ishikari Lore" by Kevin MacLeod ([incompetech.com](https://incompetech.com)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Re-encoded with its level raised; filtered while it plays. The credit in the page footer has to stay.
- Fonts: Kaisei Tokumin, Zen Kaku Gothic New and M PLUS 1 Code, under the SIL Open Font License (texts in `fonts/`). Subset to the characters used here, so new kanji need new subsets. `media/glyphs.png` is drawn from Kaisei Tokumin.
- Sound effects are synthesised in the browser.
