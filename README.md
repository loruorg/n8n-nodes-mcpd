# n8n-nodes-mcpd

[n8n](https://n8n.io) community nodes for [mcpd](https://mcpd.sh), an open source record of what AI agents do: each run with its prompts, answers, tool calls, tokens and cost.

- **mcpd** finds and reads runs, records an AI step of your workflow, adds scores and feedback, gets a prompt by its label, and starts or answers a durable workflow. An AI agent can use it as a tool.
- **mcpd Trigger** starts a workflow when a monitor fires or when a workflow run ends.

![A workflow that gets its prompt from mcpd, answers with an AI Agent and records the run](https://raw.githubusercontent.com/loruorg/n8n-nodes-mcpd/main/store/workflow.png)

![The recorded run in mcpd: a model step, a tool step, 900 tokens and the cost](https://raw.githubusercontent.com/loruorg/n8n-nodes-mcpd/main/store/run.png)

n8n can also send its own traces to mcpd, without these nodes. [mcpd.sh/integrations/n8n](https://mcpd.sh/integrations/n8n) has the settings and says what shows up.

## Install

The package is not on npm yet. On a self-hosted n8n, install it from GitHub:

```sh
git clone https://github.com/loruorg/n8n-nodes-mcpd && cd n8n-nodes-mcpd
npm ci && npm run build && npm pack
```

Then install the `.tgz` file in the folder of n8n's community nodes, and restart n8n:

```sh
mkdir -p ~/.n8n/nodes && cd ~/.n8n/nodes
npm install --legacy-peer-deps /path/to/n8n-nodes-mcpd-1.0.0.tgz
```

In Docker, `~/.n8n` is `/home/node/.n8n` in the container.

Tested with n8n 1.123, 2.50 and 3.7, and mcpd 0.2.0.

## Credentials

**Mcpd API**, for the mcpd node:

| Field | Value |
| --- | --- |
| URL | The address of your daemon, `http://localhost:4317` by default, or `https://api.mcpd.sh` for the hosted version |
| Project | The mcpd project |
| Read Key | To find and read runs, prompts and workflow runs |
| Write Key | To add scores and feedback, and to acknowledge alerts |
| Ingest Key | To record a run |
| Execute Key | To start a workflow run and to send a signal |

A key in mcpd has one scope, so fill in the keys for the operations you use. A daemon that runs without keys needs none.

**Mcpd Webhook API**, for the trigger, has one field: a signing secret of 16 characters or more that you choose.

## mcpd node

| Resource | Operation | Result |
| --- | --- | --- |
| Run | Get Many | Runs by text, outcome, model, user, session, tags, cost, duration or score, each with a link |
| Run | Get | One run with its steps, scores and feedback |
| Run | Record | The `trace_id` of the run it stored |
| Score | Create | Adds the number that your check gave a run |
| Feedback | Create | Adds thumbs, a rating, a correction, a tag or a comment from a person |
| Prompt | Get | The version that a label points at, with the variables filled in |
| Workflow Run | Start | A [durable workflow](https://mcpd.sh/docs/workflows) whose steps run in your own worker |
| Workflow Run | Send Signal | Answers a run that waits for an event |
| Workflow Run | Get, Get Many Waiting | A run with its steps, or the runs that wait and what they ask |
| Alert | Acknowledge | Marks an alert as seen |

### Record a run

Put the node after an AI step and map its prompt, answer, model and tokens. For an AI Agent node, turn on **Return Intermediate Steps** and map `intermediateSteps` to **Tool Calls**: each tool call becomes a step with its input and output. n8n does not tell how long a tool took, so these steps show 0 ms. Runs with one **Session ID** are shown as one conversation.

mcpd computes the cost from the model and the tokens. To keep prompts and answers out of mcpd, leave **Input**, **Output**, **System Message** and **Tool Calls** empty.

Set **On Error** to **Continue** in the settings of the node. Your workflow then goes on when mcpd is down.

### Wait for a workflow run

Start the run with **When the Run Ends** set to **Tell a URL** and the URL `{{ $execution.resumeUrl }}`. Add a **Wait** node that resumes on a webhook call with the method POST. It goes on when the run ends.

## mcpd Trigger

1. Add the trigger to a workflow, select the events and add a signing secret.
2. In mcpd, open **Monitors** and add a webhook destination with the production URL of the trigger and the same secret. Your own daemon needs a [`--secret-key`](https://mcpd.sh/docs/alerting) to store it.
3. Choose the destination on your monitors. For the end of a workflow run, choose it in **When the Run Ends** of the mcpd node.
4. Publish the workflow. Select the event **Test** and click **send a test** in mcpd to try it.

mcpd can deliver a notification twice. The trigger remembers the last 500 and starts the workflow one time for each. It answers `401` to a wrong signature and to a request older than five minutes.

## Templates

Import one of these files into n8n:

- [Ask a person when a monitor fires](templates/ask-a-person-when-a-monitor-fires.json): sends a mail with the failed runs of the last hour and two buttons, and acknowledges the alert on yes.
- [Score each new run with your own check](templates/score-new-runs-with-your-own-check.json): finds the runs without a score every 5 minutes and runs your code on each.
- [Answer with a prompt from mcpd](templates/answer-with-a-prompt-from-mcpd.json): gets the prompt with the label `production`, answers a chat message with it, and records the run.

## Privacy

The nodes send requests to the URL in your credential and to no other address. They send no telemetry. mcpd stores a hash of a user ID and an author ID.

## Development

```sh
npm ci
npm run lint
npm test
npm run build
sh test/run.sh latest
```

The last command needs Docker on Linux. It installs the build in a real n8n, next to a real mcpd daemon and a stub model. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request.

Questions go to the [issues](https://github.com/loruorg/n8n-nodes-mcpd/issues) or to hi@mcpd.sh. The source of mcpd is at [loruorg/mcpd](https://github.com/loruorg/mcpd).

## Star History

<a href="https://gitdebt.com/loruorg/n8n-nodes-mcpd?ref=readme">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.gitdebt.com/api/repos/loruorg/n8n-nodes-mcpd/chart.svg?theme=dark&animate=1" />
    <img alt="Cumulative GitHub stars for loruorg/n8n-nodes-mcpd over time" src="https://api.gitdebt.com/api/repos/loruorg/n8n-nodes-mcpd/chart.svg?theme=light&animate=1" />
  </picture>
</a>

## Contributors

<a href="https://gitdebt.com/loruorg/n8n-nodes-mcpd?ref=readme">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.gitdebt.com/api/repos/loruorg/n8n-nodes-mcpd/stats/contributors.svg?theme=dark&animate=1" />
    <img alt="Everyone who has landed commits in loruorg/n8n-nodes-mcpd, ranked by commit count" src="https://api.gitdebt.com/api/repos/loruorg/n8n-nodes-mcpd/stats/contributors.svg?theme=light&animate=1" />
  </picture>
</a>

## License

[MIT](LICENSE)
