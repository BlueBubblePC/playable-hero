# Optional prototypes

For a new feature with no existing implementation, start by choosing what the visitor supplies, what actually changes, and what they can inspect or take away. Implement that operation and use the project's design system. Initial data should be public and editable. Make reset possible, surface errors next to the input, and keep actions usable by keyboard and touch.

Three reference components are included for closely related interactions.

When copying or adapting a starter, include the [Playable Hero license](../LICENSE) and preserve the restrictions in Section 2. Keep any host or third-party notices alongside it.

- [JSON formatter](../templates/transform/JsonFormatter.tsx) formats and downloads validated input while preserving numeric tokens.
- [Palette explorer](../templates/explore/PaletteExplorer.tsx) supports searching and selecting colors.
- [Reading width](../templates/adjust/ReadingWidth.tsx) exposes a layout value against readable text.

Keep their [shared CSS Module](../templates/PatternDemos.module.css) in the same relative layout if using one. Adapt text and controls to the actual task. Test with at least two distinct inputs, a failure, recovery and restart. A prototype has no upstream parity claim. For an existing product, use [the extraction workflow](../SKILL.md).
