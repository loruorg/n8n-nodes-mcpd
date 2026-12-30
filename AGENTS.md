# n8n-nodes-mcpd

n8n community nodes for mcpd: the action node `mcpd` and the webhook node `mcpd Trigger`. They follow n8n's rules for
verified nodes, https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines: no run-time
dependencies, no environment variables or files in the nodes, texts in English, the n8n linter in strict mode.

- `credentials/McpdApi.credentials.ts` picks the key for each request. A key of mcpd has one scope.
- `nodes/Mcpd/`: one file for each resource with its fields and operations. `api.ts` sends each request and explains each
  error. `record.ts`, `render.ts`, `shapes.ts` and `time.ts` have no n8n in them, so the unit tests load them.
- `nodes/McpdTrigger/`: `signature.ts` checks a delivery, `history.ts` finds repeated ones.
- `templates/`: workflows without credentials. The end-to-end test runs each one.
- API: https://mcpd.sh/docs/reference/api. Webhooks: https://mcpd.sh/docs/alerting.

The tokens of a recorded run are on its model step only. On the root too, mcpd would count them twice. A tool call
without a known duration has no length.

## Test

```sh
npm ci
npm run format:check && npm run lint && npm test && npm run build
sh test/run.sh stable
```

`test/run.sh` needs Docker on Linux. CI runs it on the newest release of n8n 1, 2 and 3. `ONLY=testRecord` runs one test.

## Release

Raise `version` in `package.json` and `package-lock.json` (`npm version --no-git-tag-version 1.0.1`), push to `main`, and
push a tag with the same version (`v1.0.1`). `.github/workflows/publish.yml` publishes it with provenance.
