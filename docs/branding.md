# Branding

What the interface may show of the Agentango brand and of the providers, and what to check before
adding a logo.

## Agentango

The name, the logo, the head, the mascot and the wordmark (`frontend/src/brand/`) belong to the
project. The [license](../LICENSE) covers the code but, as its section 6 says, it gives no right to
use them as a trademark: a fork that is distributed under another name must replace them.

In the interface:

- Use the logo, the mascot (only in empty places), the Inter typeface and the colors of the brand
  kit, without exaggeration.
- Tango orange is only for the main action, the selection and the focus. Violet is decoration, and
  the neutral colors have a slight violet tint. Green and red stay for Working and Blocked.
- Never recolor or deform the logo, and never show the head smaller than 32px.
- Do not rename the product without the maintainer's approval.

## Provider logos

Claude Code and Codex are products of Anthropic and OpenAI, and their names and logos are their
trademarks. Agentango is not made, endorsed or sponsored by either of them.

The interface does not show their logos. Every provider gets a generic terminal icon next to its
name, and the Simulator a flask (`frontend/src/agents/ProviderLogo.tsx`). Checked on 2026-12-19:

- [Anthropic's trademark guidelines](https://www.anthropic.com/legal/trademark-guidelines) allow
  its trademarks, logos included, only "as specifically permitted by us and only in materials we
  approve beforehand".
- [OpenAI's brand guidelines](https://openai.com/brand/) say "Don't use the logo without permission
  or outside OpenAI's terms", and ask apps to describe their use of OpenAI "in words rather than
  OpenAI logos".

The names are used only to say which product runs an agent, in plain text and without suggesting a
partnership. A provider logo comes back only with the written permission of its owner, kept by the
maintainer. Then it appears only next to the provider name, as published, small, in one color and
never more visible than the Agentango brand, with the source of the drawing and its license in a
comment.

## BrainBro

BrainBro is the memory service Agentango connects to, made by the same maintainer. Its mascot head
appears only next to its name in Settings (`frontend/src/settings/BrainBroLogo.tsx`), to say which
service that page sets up.

- **Source.** The simplified small app icon of the BrainBro brand kit v1.0
  (`icons/app-icon-dark-small.svg`), in its own colors and without the icon background.
- **License.** The BrainBro name, logo and mascot are copyright Carlos Lugones, all rights
  reserved, as BrainBro's `TRADEMARKS.md` says. Agentango uses them with the owner's permission.
  The drawing in `BrainBroLogo.tsx` is not covered by the Agentango [license](../LICENSE): the
  rest of that file is code, under Apache-2.0.
- **Forks.** The permission is for Agentango. A fork that is distributed under another name must
  replace the drawing with a generic icon, unless the owner agrees, and may still name BrainBro in
  words.

## Adding a provider

A new [adapter](adapters.md) gets the generic icon, like the others.
