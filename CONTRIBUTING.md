# Contributing

For a large change, open an [issue](https://github.com/loruorg/n8n-nodes-mcpd/issues) first. A bug in mcpd itself belongs in the [mcpd repository](https://github.com/loruorg/mcpd/issues).

Run the checks before you open a pull request:

```sh
npm ci
npm run format:check
npm run lint
npm test
npm run build
sh test/run.sh latest
```

The last one needs Docker on Linux. It installs the build in a real n8n, next to a real mcpd daemon and a stub model.

- The nodes have no run-time dependencies and read no files or environment variables. [n8n's rules for verified nodes](https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines) ask for both.
- Tick the box for the [Contributor License Agreement](CONTRIBUTOR_LICENSE_AGREEMENT.md) in the pull request.

Report a vulnerability in private, with a [security advisory](https://github.com/loruorg/n8n-nodes-mcpd/security/advisories/new) or to hi@mcpd.sh.
