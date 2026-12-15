# create-prismdeck

Creates a [prismdeck](https://www.npmjs.com/package/prismdeck) project: a deck of spatial slides from Markdown, drawn with WebGPU and HTML in Canvas.

![prismdeck moving between three slides with the particles, neon-burn and pixel-disintegrate page moves](https://github.com/user-attachments/assets/1bacf88e-c549-43d6-a9f5-0e07dd298c72)

## Usage

```sh
pnpm create prismdeck
```

The generator asks for the project directory (default `prismdeck-deck`) and whether to install the dependencies. `create-prismdeck [dir] [--yes]` takes the directory as an argument; `--yes` accepts the defaults without prompts, skips the install and never writes into a non-empty directory. Other package managers run the same generator, for example `npm create prismdeck@latest`.

The project holds:

| Path                        | Content                                               |
| --------------------------- | ----------------------------------------------------- |
| `slides.md`                 | A sample deck                                         |
| `deck.config.ts`            | The deck configuration                                |
| `public/`                   | Static files, copied into the built site as written   |
| `AGENTS.md`, `CLAUDE.md`    | The guide to the deck format for coding agents        |
| `.claude/skills/prismdeck/` | A skill for coding agents that write or edit the deck |

A generated project runs without edits. The install prompt defaults to no; `pnpm install` is needed when the generator did not install the dependencies:

```sh
cd prismdeck-deck
pnpm install
pnpm dev
```

## Requirements

- Node.js 24 or later.
- A browser that runs HTML in Canvas and WebGPU, such as Chrome 157 or later, to show the deck.

## Documentation

The [repository README](https://github.com/seijikohara/prismdeck#readme) describes the configuration, the slide syntax, the keys, the presenter screen and the browser support.

## License

[MIT](https://github.com/seijikohara/prismdeck/blob/main/LICENSE)
