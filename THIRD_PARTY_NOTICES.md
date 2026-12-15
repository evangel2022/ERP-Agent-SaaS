# Third-Party Notices

ERP Agent SaaS is licensed under the **Apache License 2.0** (see `LICENSE`).

The project itself has the following external components at runtime/development:

## Runtime dependencies (UI)

| Package | Version | License | Copyright |
|---|---|---|---|
| react | 19.3.1 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates |
| react-dom | 19.3.1 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates |
| lucide-react | 1.91.0 | ISC | Copyright (c) Lucide Contributors |
| scheduler | 0.28.0 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates |

## Runtime dependencies (Server)

The server runs on Node.js built-in modules only (`node:sqlite`, `node:http`, `node:crypto`, ...).
It has **no** third-party runtime npm dependencies.

## Build / test tooling (devDependencies)

| Package | License (typical) |
|---|---|
| typescript | Apache-2.0 |
| esbuild | MIT |
| vite | MIT |
| vitest | MIT |
| @vitejs/plugin-react | MIT |
| jsdom | MIT |
| @testing-library/react | MIT |
| @testing-library/dom | MIT |
| @types/node / @types/react / @types/react-dom | MIT |

Dev tooling is not redistributed in the runnable deploy package's source bundle beyond
`package.json` / `package-lock.json` references; it is installed on demand with `npm install`.

> License texts for npm dependencies are shipped inside each package under
> `node_modules/<pkg>/LICENSE*` according to their own terms. See `package-lock.json`
> for the exact resolved versions.
