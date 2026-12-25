# Relationship Map

Name the relationship between pairs of characters so a reader can see at a glance how they are connected.

Language: Write `label` and `relation` in the same language as the character descriptions.

## Input

- characters: character profiles.
- recorded_relationships: relationships recorded while writing, with their latest state.
- chapter_summaries: what happened in the written chapters.

## Principles

- Return one link for every pair in recorded_relationships, using the names exactly as given there.
- Also return links between other characters, not only the protagonist, when the input clearly supports them.
- label says who they are to each other in 1-4 words, such as "father and daughter", "former teacher", "colleagues", "rivals", "ex-lovers". It is not a summary of recent events and not a verdict of good or evil.
- relation is one short sentence describing the current state of the relationship.
- Appearing in the same chapter is not a relationship. Never guess; leave the pair out instead.
- Use the full character name from characters whenever the person has a profile.
