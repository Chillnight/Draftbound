# Hunspell 1.6.2 in Draftbound

The application uses the unchanged hunspell-asm 4.0.2 package. Its MIT-licensed JavaScript wrapper loads Hunspell 1.6.2 as WebAssembly. The unmodified engine's source is available under MPL 1.1 in the matching release under `source-jars/hunspell-v1.6.2-source.zip`. See COPYING.MPL in that archive. The wrapper source is `source-jars/hunspell-asm-v4.0.2-source.zip`. These files are also under LICENSES/source-jars in the repository. The other upstream license options remain available.

## Building the wrapper and engine

The npm package uses the engine from [fc6a952-200131](https://github.com/kwonoj/docker-hunspell-wasm/tree/fc6a952fd11ae95f4bce4118c1b41f5bee3d91d1). The six original build files are available directly from the maintainer below. The links use the full commit ID. The hashes describe the original bytes with LF line endings.

- [.circleci/config.yml](https://raw.githubusercontent.com/kwonoj/docker-hunspell-wasm/fc6a952fd11ae95f4bce4118c1b41f5bee3d91d1/.circleci/config.yml) (3182 bytes)  
  SHA-384 `2d32b8eeb118a8115c231fcbf7ad89aa7feaf8f365d191f34a2735a9088bdba34b1bae212d535304046be1114ed2c676`
- [Dockerfile](https://raw.githubusercontent.com/kwonoj/docker-hunspell-wasm/fc6a952fd11ae95f4bce4118c1b41f5bee3d91d1/Dockerfile) (790 bytes)  
  SHA-384 `54ffe93f18c3628f4e2f1205386bf9de67c92a23b266fc14707396ebc9b9ff6493859b62227d08dc995a76fd88592597`
- [README.md](https://raw.githubusercontent.com/kwonoj/docker-hunspell-wasm/fc6a952fd11ae95f4bce4118c1b41f5bee3d91d1/README.md) (419 bytes)  
  SHA-384 `21b81be9dab8e9f75070f6c19293b1bbc31716a355df7a11feb1ea11f5c992aff1b5fe8ed628cd322a3b751427c0f7ef`
- [build/README.md](https://raw.githubusercontent.com/kwonoj/docker-hunspell-wasm/fc6a952fd11ae95f4bce4118c1b41f5bee3d91d1/build/README.md) (152 bytes)  
  SHA-384 `e1e159be13af8144b66f0ff95f3870741efbc7b642d0016577ec8900e87dd4badfd189613dcf930f7212d2a73f31edb7`
- [build/build.sh](https://raw.githubusercontent.com/kwonoj/docker-hunspell-wasm/fc6a952fd11ae95f4bce4118c1b41f5bee3d91d1/build/build.sh) (1159 bytes)  
  SHA-384 `7881ae105361a61fe36442ad015eb323a56daa65e97daf80ad2fba8a6f5bd1b28f7919d7e19909d8b0e9e2a1cbcaf56e`
- [build/preprocessor.js](https://raw.githubusercontent.com/kwonoj/docker-hunspell-wasm/fc6a952fd11ae95f4bce4118c1b41f5bee3d91d1/build/preprocessor.js) (477 bytes)  
  SHA-384 `32cccfa6dd7e07e9c25cba1d948b8f08bcb604863af0be49ef71d303e0a97854d7461b9d85778ce325ad57f0a92dbf21`

1. Use a disposable Linux build environment. Check out the build repository at the commit above with Git line-ending conversion disabled. Check each file against the SHA-384 list. Inspect the Dockerfile and scripts before running them. The original build uses the external image ojkwon/arch-emscripten:05fcce12-base and the Hunspell v1.6.2 tag.
2. Follow the build job in .circleci/config.yml. Use wasm for TARGET and v1.6.2 for BRANCH. The library is built with Autotools and Emscripten. The linkage step exports the Hunspell functions and the filesystem operations used by the wrapper. Produce the node and web variants in separate runs. Use the build job only. There is no need to run an upload job.
3. For wrapper development, unpack the hunspell-asm sources, inspect the pinned bootstrap script and replace its downloaded artifacts with the corresponding local outputs before compiling the TypeScript. The desktop entry uses dist/cjs/lib/node/hunspell.js. Run the package tests with local dictionaries. For the unmodified Draftbound distribution use npm ci from the project root and verify the language manifest.

The upstream build image is external. We checked the six linked source files against the pinned revision. We did not reproduce the original npm binary from that toolchain.
