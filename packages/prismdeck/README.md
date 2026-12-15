# prismdeck

Spatial presentation decks from Markdown, drawn with WebGPU and HTML in Canvas.

![prismdeck moving between three slides with the particles, neon-burn and pixel-disintegrate page moves](https://github.com/user-attachments/assets/1bacf88e-c549-43d6-a9f5-0e07dd298c72)

prismdeck builds a deck from `slides.md` and an optional `deck.config.ts`. The deck places the slide cards in one 3D space and moves between slides with camera flights and GPU effects. The slides stay real HTML, which HTML in Canvas draws into WebGPU textures.

This package holds:

| Entry               | Content                                                          |
| ------------------- | ---------------------------------------------------------------- |
| `prismdeck` (bin)   | The CLI: `prismdeck dev`, `prismdeck build`, `prismdeck preview` |
| `prismdeck`         | `defineConfig`, `ConfigError` and the types of `deck.config.ts`  |
| `prismdeck/vite`    | The Vite plugin that the CLI runs                                |
| `prismdeck/runtime` | The browser runtime that the built deck loads                    |

## Quick start

Create a project with the generator [`create-prismdeck`](https://www.npmjs.com/package/create-prismdeck):

```sh
pnpm create prismdeck
```

| Command                     | Behavior                                                             |
| --------------------------- | -------------------------------------------------------------------- |
| `prismdeck dev [entry]`     | Starts the development server on port 3030                           |
| `prismdeck build [entry]`   | Writes the static site to `dist`                                     |
| `prismdeck preview [entry]` | Builds the deck with the presenter screen and serves it on port 4173 |

`entry` defaults to `slides.md` in the current directory. The built site runs from any path of any static host. `prismdeck build` empties the output directory (`dist`, or the directory of `--out-dir <dir>`) before it writes, also when the directory lies outside the deck's folder, and refuses an output directory that is or contains the deck's folder.

## Requirements

- Node.js 24 or later.
- Vite 8.4.1 or later, a peer dependency.
- A browser that runs HTML in Canvas and WebGPU, such as Chrome 157 or later, to show the deck.

## Documentation

The [repository README](https://github.com/seijikohara/prismdeck#readme) describes the configuration, the slide syntax, the keys, the presenter screen and the browser support.

## License

[MIT](https://github.com/seijikohara/prismdeck/blob/main/LICENSE)
