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
  the neutral colors have a slight violet tint. In the dark theme the neutrals are near-black, like
  an IDE, with a barely visible tint. Green and red stay for Working and Blocked.
- Never recolor or deform the logo, and never show the head smaller than 32px.
- Do not rename the product without the maintainer's approval.

## Provider logos

Claude Code and Codex are products of Anthropic and OpenAI, and their names and logos are their
trademarks. Agentango is not made, endorsed or sponsored by either of them. Their logos appear only
to say which product runs an agent: on the agent card and in the provider picker
(`frontend/src/agents/ProviderLogo.tsx`).

Rules for every provider logo:

- **Only to identify the provider**, next to its name or an agent it runs. Never in the Agentango
  logo, the app icon, the menu bar icon, marketing images or anything that suggests a partnership.
  A screenshot or a recording of the interface may show them where the interface does, also when
  the picture zooms in, as long as they stay small. The same goes for a provider's own tool shown
  at work, such as a Claude Code session in a terminal: its logo or mascot may appear as the tool
  shows it, small and only while the tool is on screen. Never add them to the titles, the closing
  card or the cover around it.
- **As published.** Do not change the shape, combine it with other marks or animate it. Use one
  color: the provider's brand color or the current text color.
- **Small and secondary.** The provider logo is never larger or more visible than the Agentango
  brand on the same screen.
- **Known provenance.** Take the drawing from a source whose license allows redistribution, and
  write the source, its version and its license in a comment next to it. The current logos come
  from [Simple Icons](https://simpleicons.org), which is CC0-1.0: Claude from 16.41.0, and OpenAI
  from 15.0.0, because version 16 no longer has it. A free drawing license does not remove the
  trademark: these rules still apply.
- **Follow the owner's terms.** Read the provider's brand or trademark guidelines before adding its
  logo. When they forbid this use, or there are none and no source with a clear license, use the
  generic icon.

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

A new [adapter](adapters.md) gets the generic icon. To give it its logo, add the drawing to
`ProviderLogo.tsx` with its provenance comment, and say in the pull request which brand guidelines
you checked.
