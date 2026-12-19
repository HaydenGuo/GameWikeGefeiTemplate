# Home component sources

| Component | Pinned upstream | Local adaptation |
|---|---|---|
| Stacked grid | [HyperUI Blog Cards 1](https://github.com/markmead/hyperui/blob/9c22b89476273d5ff5b7a033e3e1a2c2541c34f2/public/examples/marketing/blog-cards/1.html) | Cover, topic, heading, excerpt; local date instead of author profile |
| Horizontal list | [HyperUI Blog Cards 2](https://github.com/markmead/hyperui/blob/9c22b89476273d5ff5b7a033e3e1a2c2541c34f2/public/examples/marketing/blog-cards/2.html) | Side image, padded copy, metadata; compact narrow-container treatment |
| Feature lead | [HyperUI Blog Cards 3](https://github.com/markmead/hyperui/blob/9c22b89476273d5ff5b7a033e3e1a2c2541c34f2/public/examples/marketing/blog-cards/3.html) | Isolated cover, gradient veil, bottom-aligned white headline and metadata |
| Editor sorting | [SortableJS 1.15.7 provenance, hashes and license](vendor/README.md) | Offline editor only; buttons remain usable without JavaScript library |

[ArticleShelf.astro](../src/components/home/ArticleShelf.astro) adapts the three patterns into one Astro renderer with a single tracked link per item, scoped styles, theme tokens, local covers and responsive containers. HyperUI copyright Mark Mead, [MIT notice](licenses/hyperui-MIT.txt). No upstream demos, fonts, images or external scripts included. Keep notices with distributions. To update: diff the linked upstream files and license against a new pinned commit, review the local adaptations, rerun the editor and original/export mobile and desktop comparisons before changing pins.

Selection, offsets, editorial safeguards, compact and timeline modes and game-specific controls are project implementations, not attributed to HyperUI. ArticleCover, routing and export are reused from the existing template.