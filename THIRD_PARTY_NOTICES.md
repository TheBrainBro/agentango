# Third-party notices

Agentango includes some files made by others. They are not covered by the Apache-2.0 license of
Agentango: each keeps its own license, listed below. Packages installed with npm, pip or Cargo are
not listed here; each one ships its own license.

| What | Version | Where | License |
| --- | --- | --- | --- |
| [Simple Icons](https://simpleicons.org): the Claude logo | 16.41.0 | `frontend/src/agents/ProviderLogo.tsx` | CC0-1.0 |
| [Simple Icons](https://simpleicons.org): the OpenAI logo | 15.0.0 | `frontend/src/agents/ProviderLogo.tsx` | CC0-1.0 |
| [Simple Icons](https://simpleicons.org): the GitHub logo | 16.41.0 | `frontend/src/settings/GitHubLogo.tsx` | CC0-1.0 |
| The BrainBro mascot head, from the BrainBro brand kit | 1.0 | `frontend/src/settings/BrainBroLogo.tsx` | All rights reserved, used with the owner's permission |
| [Contributor Covenant](https://www.contributor-covenant.org/version/3/0/), the code of conduct | 3.0 | `CODE_OF_CONDUCT.md` | CC BY-SA 4.0 |

The first time the user dictates, Agentango downloads these files to `~/.agentango/dictation`. They
are not in this repository or in the app:

| What | Version | License |
| --- | --- | --- |
| [TinyASR](https://github.com/dkaraush/tinyasr), its WebAssembly build | commit `82df8aa` | Apache-2.0 |
| [TinyASR models](https://huggingface.co/TelegramMessenger/TinyASR): English, Russian and Ukrainian | revision `688bb32` | Apache-2.0, trained mostly on [YODAS v3](https://huggingface.co/datasets/espnet/yodas3) by ESPnet (CC BY 3.0) |
| [Silero VAD](https://github.com/snakers4/silero-vad), as shipped with the TinyASR models | revision `688bb32` | MIT |

They are unmodified copies, except the code of conduct, where the reporting contact was filled in
and the editing note at the start of "Addressing and Repairing Harm" was removed. CC0-1.0 is a public domain dedication, so it needs no license text here.

The logos are trademarks of their owners: Claude of Anthropic, OpenAI and Codex of OpenAI, GitHub of GitHub, and
BrainBro of Carlos Lugones. They appear only to identify those products, and Agentango is not made,
endorsed or sponsored by Anthropic or OpenAI. See [docs/branding.md](docs/branding.md).
