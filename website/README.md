# Yohaku website

A static page with no build step. To look at it, double-click `Open website.cmd` on Windows, or run:

```
node website/serve.mjs --open
```

Opening `index.html` directly also works. That route uses `js/offline.js`, which `bundle.mjs` generates each time the server starts; run `node website/bundle.mjs` if you edit the scripts without starting it.

To publish it, serve this folder. `Open website.cmd`, `serve.mjs`, `bundle.mjs`, `js/offline.js`, `tsconfig.json` and this file are not needed there.

The page's own open questions are declared in [js/decisions.js](js/decisions.js) and checked with the real tool, from the root of the repository:

```
npm run build
node packages/cli/dist/cli.js check -p website
```

`js/vendor/yohaku.js` is a copy of `packages/yohaku/dist/index.js`.

| File | |
|---|---|
| `js/site.js` | The screens, the approval panel and the page's open questions |
| `js/hand.js` | What answers to a hand: the mist, the brush, the gold leaf and the string that follows the music |
| `js/sound.js` | Music and the autoplay fallback |
| `media/pines-*.webp` | The painting without its mount: lightened for the page, and as photographed |
| `media/screen-*.webp` | Both screens whole, as photographed |

## Credits

- Site and Yohaku: [crz-dev](https://github.com/crz-dev).
- Painting: *Pine Trees* (松林図屏風) by Hasegawa Tōhaku, late 16th century, Tokyo National Museum. Public domain; photographs from Wikimedia Commons ([left](https://commons.wikimedia.org/wiki/File:Hasegawa_Tohaku_-_Pine_Trees_(Sh%C5%8Drin-zu_by%C5%8Dbu)_-_left_hand_screen.jpg), [right](https://commons.wikimedia.org/wiki/File:Hasegawa_Tohaku_-_Pine_Trees_(Sh%C5%8Drin-zu_by%C5%8Dbu)_-_right_hand_screen.jpg)).
- Music: *Iwashimizu* (岩清水, 1904) by Nakao Tozan (1876–1956), [performed by Iburozan](https://archive.org/details/Iwashimizu) in 2010 and released under CC0. Low rumble removed, levels evened and a gentle echo added.
- Fonts: Shippori Mincho, Yuji Syuku, Zen Kaku Gothic New and M PLUS 1 Code, under the SIL Open Font License (texts in `fonts/`). Subset to the characters used here, so new kanji need new subsets.
