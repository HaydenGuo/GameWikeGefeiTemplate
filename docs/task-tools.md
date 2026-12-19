# Task tools in MDX

Import only what the article uses, after the frontmatter:

```mdx
import RecipeCalculator from '~/components/mdx/RecipeCalculator.astro';
import TaskChecklist from '~/components/mdx/TaskChecklist.astro';

<RecipeCalculator title="Craft planks" locale="en" yieldPerBatch={2} initialTarget={5}
  ingredients={[{ name: 'Wood', amount: 3, unit: 'logs' }, { name: 'Resin', amount: 1 }]} />

<TaskChecklist title="Before crafting" storageKey="prep-v1"
  items={[{ id: 'wood', label: 'Gather wood' }, { id: 'bench', label: 'Find a workbench' }]} />
```

- **Recipe:** `amount` is per batch. `yieldPerBatch` defaults to 1; `initialTarget` defaults to one batch of output. Counts are integers from 1 through 1,000,000. The example rounds 5 up to 3 batches, yielding 6 planks for 9 logs and 3 resin. Use an optional fixed `unit` suffix. Invalid edits show dashes until corrected. Without JavaScript the initial calculation remains visible and the input is disabled.
- **Checklist:** use stable, unique string IDs (outer whitespace is trimmed). Omit `storageKey` for no application storage. Otherwise use a distinct key per checklist on the same path. Completed IDs are saved in this browser under the path and key, not sent to a server. Removed IDs are ignored; change the key to start a new version. Reset clears only this list. Blocked storage leaves the controls usable. Without JavaScript the native checkboxes still work, without the counter, reset or application persistence.
- Both require a nonblank `title` and nonempty rows with nonblank names or labels. Invalid author data fails rendering. Pass a valid BCP 47 `locale` (defaults to the Astro locale or English). English and simplified Chinese (`zh-*`) controls are built in; other locales use English wording unless overridden. Translate article data and pass `labels` for other languages. Numbers use the locale.

```mdx
<RecipeCalculator title="Planches" locale="fr" ingredients={[{ name: 'Bois', amount: 3 }]}
  labels={{ target: 'Objectif', yield: 'Par lot', batches: 'Lots', output: 'Production', invalid: 'Entier de 1 à 1 000 000 requis.' }} />
<TaskChecklist title="Préparation" locale="fr" items={[{ id: 'wood', label: 'Ramasser du bois' }]}
  labels={{ progress: 'Terminé', reset: 'Réinitialiser', unavailable: 'Sauvegarde impossible.' }} />
```

Focused test: `pnpm exec vitest run tests/task-tools.test.ts`. For browser acceptance, mount two of each, edit only one, reload, reset, deny storage, and repeat at 320px with long labels and JavaScript disabled.