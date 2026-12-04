# RPG mode

Play a story as a game. Type anything you want to try, and a game master answers with what
happens. You can play it two ways:

- **Story**: free-form play with no numbers, the way AI Dungeon works.
- **RPG**: real rules, with character sheets, d20 checks, HP, XP and levels, gear, gold,
  conditions and quests, the way fables.gg works.

Up to six people can share one screen, either taking turns or writing at the same time and
resolving a round together. It works with every text route, AI Horde included. Nothing is
filtered, and a built-in scenario carries its own rating.

The contract is in [SPEC 6.23](SPEC.md). The engine is `app/js/core/rpg.js`, the tables are in
`app/js/data/rpg.js`, and the interface is `app/js/ui/play-rpg.js`.

## Start an adventure

Open Play and choose **New RPG adventure**: it is in the empty screen, on the dice button in the
chats list, and under the `play.rpg` command. You can also open the address
`#/p/<id>/play?new=rpg`, optionally with `&scenario=<id|this>&rules=story|rpg` to fill in the
dialog. The dialog asks four things:

1. **Where it happens**: pick one of six built-in scenarios, or the current story (its card
   carries the story's own title), which uses your own world, characters and places when the
   project has them. A built-in scenario opens as a new project of its own, with its characters,
   places, lore and quest already in the Codex. The current story stays inside its own project.

   | Scenario | Genre | Rating |
   | --- | --- | --- |
   | The Glass Vault Job | cyberpunk heist | Explicit |
   | The Bell Below Hollowmere | dark fantasy dungeon | Unbound |
   | Last Light at Saint Agnes | zombie survival | Unbound |
   | Salvage Rights: The Meridian | space salvage | Mature |
   | The Isles of Red Rum | pirate isles | Explicit |
   | What Sleeps Under Ashgrove | cosmic horror investigation | Unbound |

2. **How it plays**: Story or RPG. You can switch later from the party panel.
3. **Players**: give each player a name, an archetype and who they play as. A player can be their
   own hero or one of the story's characters. The ten archetypes are fighter, rogue, mage,
   healer, ranger, bard, scout, face, tech and brute. Each comes with stats, HP, gold, gear and
   one ability.
4. **Co-op**: **Take turns** (hot seat) or **Rounds** (everyone writes, then the round is
   resolved). This only appears with two or more players.

The game master then opens the scene.

## Playing

Each line has three modes:

- **Do**: an action. With RPG rules a Do action can roll a die.
- **Say**: speech. It never rolls.
- **Story**: you narrate. It never rolls.

**Continue** lets the party wait while the world moves on. **Regenerate**, swipes and **Edit** all
work as they do in chat.

### Checks

With RPG rules each Do action first goes through one small question to the utility model, the
task `rpg.adjudicate`: does this need a roll, which stat, how hard, and is there advantage or
disadvantage? Something easy or safe does not roll.

When a roll is needed, the app rolls the dice itself and the model never does:

- A d20 is rolled, plus the stat modifier ((score - 10) / 2, rounded down), against a DC from 5
  to 25.
- With advantage or disadvantage, two d20 are rolled and the higher or lower one is kept.
- A natural 20 is a critical success and a natural 1 a critical failure.
- The dice are seeded from the session, so a retry after a stop or an error rolls the same number.

The game master receives the result as binding and narrates around it. The roll shows as a chip
under the player's line, giving the die face, stat, modifier, total, DC and outcome.

If the adjudication answer cannot be read, whether it is junk, empty, or the route cannot do JSON,
the action does not roll. It is never an error.

The stats are Might, Agility, Toughness, Wits, Insight and Presence. D&D words also work in every
place that takes a stat: STR, DEX, CON, INT, WIS and CHA.

### The state line

With RPG rules, the game master ends each reply with one line listing what changed:

```
[[hp:Mara -4; xp:+20; gold:+15; item:+Rusty key; item:-Torch; cond:+Poisoned; quest:done Find the bell]]
```

The app reads the line, applies it to the sheets and removes it from the story. What changed shows
as chips under the reply, for example "Mara -4 HP", "+20 XP" or "Mara: Poisoned".

Small models get the line wrong in many ways, so the reader is tolerant:

- It accepts single brackets, a missing closing bracket, a code fence, a "State:" label,
  synonyms (health, exp, coins, credits, loot, status, mission), loose or misspelled names,
  "Mara gains a rope", and quantities written as "x2" or "2 Arrows".
- An entry for someone outside the party is dropped.
- XP with no name goes to the whole party. Other entries with no name go to the acting player.

HP stays between 0 and the maximum. At 0 HP a player gets the **Down** condition: the game never
ends by itself, and healing above 0 brings them back up. Every 100, 250, 450 ... XP is a new level
(up to 10). Each level adds max HP equal to the archetype's growth plus the Toughness modifier,
with a minimum of 1.

When you regenerate the newest reply, the party first goes back to how it was before that reply,
so nothing counts twice. Swiping between versions shows the sheets as each version left them.

### Co-op

- **Take turns**: the banner above the input says whose turn it is, and the input speaks for that
  player. After a reply the turn passes on. **Pass** skips a player, and **Someone else** hands the
  turn to anyone.
- **Rounds**: the input gives way to one line per player. Each player writes their action (Do,
  Say or Story), then **Resolve round** rolls every Do and asks the game master once for the
  whole round. Unfinished lines are kept while you play.

Every player message carries the player's name. The game master addresses the acting players by
name, and the others stay in the scene.

## The party panel

The party panel opens with the people button in the scene bar. At 1200 px and wider it is a side
column, and on smaller screens a drawer. It shows:

- **One card per player**: an HP bar with -1 and +1 buttons, XP towards the next level, gold, the
  six stats with their modifiers, conditions, the archetype ability and the inventory.
  The name or the pencil opens the full sheet, where you can change the name, archetype, who
  they play as, stats, HP and max, level, XP, gold, gear (one item per line, "Rope x2"),
  conditions, abilities and notes. **Remove player** is there too. Every change is yours to make, whatever the game
  master said.
- **Quests**: tick to mark a quest done, add one, or remove one.
- **The mode menu**: switch between Story and RPG, or between turns and rounds, at any time.
- **Add player**: someone can join in the middle of an adventure.

## Prompts

All of these are ordinary tasks under **Presets > Tasks**, and every one is user-editable:

| Task | When |
| --- | --- |
| `rpg.open` | The game master's opening scene |
| `rpg.turn` | A reply with RPG rules: the dice outcome, the sheets, the state line |
| `rpg.story` | A reply in Story play: no dice, no numbers |
| `rpg.adjudicate` | The small JSON call that decides whether an action rolls |

The game master's standing text lives in `RPG_GM` in `app/js/data/rpg.js`: its role, how it
narrates, how it treats checks, co-op and the state line.

## Where it is stored

- `session.rpg`: rules, co-op, party sheets, quests, the turn, pending round actions, the dice
  seed, the roll counter and a roll log.
- `msg.rolls`, `msg.name` and `msg.rpgPlayerId` on player messages.
- `version.rpg.changes` on game master replies, plus the snapshots that let regenerate and swipe
  work (`msg.rpgBefore` and `version.rpg.after`, kept on the newest reply only).
- `project.ext.rpg.scenarioId` on a project made from a built-in scenario.

All of this is plain project data: it travels in exports and the disk library and loads in older
versions unchanged. Keys never appear in it.
