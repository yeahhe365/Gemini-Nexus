# Gemini Nexus interface

The Gemini Nexus mark is Refraction N (B4 Fusion). A blue-to-violet ribbon forms the N. The right stroke curves inward beneath a small amber star. Leave a visible gap between the star and the ribbon at every size.

Use `assets/brand/refraction.svg` on light backgrounds and `assets/brand/refraction-dark.svg` on dark backgrounds. At 16–32 px, use the simplified `assets/icons/nexus.svg` and keep its transparent edges clear of circular crops. The SVG follows the embedding element’s color scheme. The manifest uses the small mark at 16 and 32 px and the full mark at 48 and 128 px. Keep provider symbols separate from the product mark.

Use the local observatory illustration and one question on the welcome screen. Hide the illustration when height is scarce. Keep the chat itself quiet so that user content, code and citations take priority.

## Surfaces and controls

- Use the semantic variables in `css/base.css` for both themes. Reserve indigo for primary actions, active controls and focus. Use amber for fast mode, stars and warnings. Welcome shortcuts use indigo for input, green for capture and orange for browser control.
- Give related controls a shared baseline. Prefer 8–10 px corners on small controls and 16–20 px corners on panels. Use fine borders before adding shadows.
- Keep the first welcome action relevant to the available input. Use page reading for an attached tab. Only offer document examples for Gemini API. Other adapters accept image attachments. Preserve drafts when closing a menu.
- Use existing localized templates and shared icons. Name every icon button in both languages. Expose selection and expanded states programmatically. Keep keyboard focus visible and respect reduced motion.

## Responsive checks

- On wide screens, center the new chat composer and keep conversation history to the side. In active conversations keep the composer at the bottom.
- In the side panel, stack welcome actions and let history open over the chat. Put new chat in the header when the persistent navigation is absent. Keep all capture actions together. Check the shortest viewports for reachable actions and unobstructed menus.
- Verify both themes in English and Chinese. Check the standalone settings page as well as the settings dialog. Use the packaged extension in an isolated Chrome profile to confirm persistence and keyboard navigation.
