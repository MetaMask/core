# Setting up your development environment

1. Install [Mise](https://mise.jdx.dev/getting-started.html).
   - Set up [Mise's shims](https://mise.jdx.dev/dev-tools/shims.html), so that editors, Git hooks, and scripts find the right tool versions without an activated shell.
2. Run `mise trust` once, then `mise install` to install the versions of [Node](https://nodejs.org) and [Yarn](https://yarnpkg.com) pinned in `mise.toml`, `mise.lock`, and the `packageManager` field in `package.json`.
   - The Yarn version is read from `packageManager`, so `mise.toml` does not list it.
   - If you have Yarn installed globally via Homebrew or NPM, you may need to uninstall it, so that it does not take precedence over the version managed by Mise.
3. Run `yarn install` to install dependencies and run any required post-install scripts. To install or refresh [MetaMask agent skills](./agent-skills.md), run `yarn skills`.
   - Note: You may encounter peer-dependency warnings while installing dependencies. While care should be taken not to increase the number of warnings, they are generally safe to ignore during development.
4. Run `yarn simple-git-hooks` to add a [Git hook](https://github.com/toplenboren/simple-git-hooks#what-is-a-git-hook) to your local development environment which will ensure that all files pass linting before you push a branch.
